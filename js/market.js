// ---------------------------------------------------------------------------
// Marché : ventes DVF autour du bien + actualisation par l'indice INSEE-Notaires
// ---------------------------------------------------------------------------
const DVF = "https://app.dvf.etalab.gouv.fr/api/mutations3";
const APICARTO = "https://apicarto.ign.fr/api/cadastre";
const INSEE = "https://bdm.insee.fr/series/sdmx/data/SERIES_BDM";
const MAX_SECTIONS = 30;

// IDX et pickIndex(r, t) → { key, zone, idbank } viennent de js/indices.js (chargé avant ce fichier).

// Durées de validité du cache IndexedDB (js/cache.js) : DVF n'est mis à jour que deux fois par an, l'indice INSEE est trimestriel,
// le cadastre change très rarement.
const JOUR_MS = 864e5, TTL_DVF = 7 * JOUR_MS, TTL_INDICE = JOUR_MS, TTL_CADASTRE = 30 * JOUR_MS;

// XML SDMX de l'INSEE → { byQ, last } ; lève si aucune observation exploitable.
function parseIndexXml(text) {
  const xml = new DOMParser().parseFromString(text, "application/xml");
  const obs = [...xml.getElementsByTagName("Obs")].map(o => ({
    q:o.getAttribute("TIME_PERIOD"), v:Number(o.getAttribute("OBS_VALUE")), p:o.getAttribute("OBS_STATUS") === "P" }))
    .filter(o => o.v).sort((a, b) => a.q.localeCompare(b.q));
  if (!obs.length) throw new Error("indice INSEE vide");
  return { byQ:Object.fromEntries(obs.map(o => [o.q, o.v])), last:obs[obs.length - 1] };
}
const idxCache = new Map();
async function loadIndex(idbank) {
  if (!idxCache.has(idbank)) idxCache.set(idbank, (async () => {
    const text = await cacheFetchText(`${INSEE}/${idbank}?startPeriod=2018-Q1`, TTL_INDICE, { nom:"INSEE", valider:parseIndexXml });
    return parseIndexXml(text);
  })().catch(e => { idxCache.delete(idbank); throw e; }));
  return idxCache.get(idbank);
}
const quarter = d => `${d.slice(0, 4)}-Q${Math.floor((Number(d.slice(5, 7)) - 1) / 3) + 1}`;
const fmtQ = q => `T${q.slice(-1)} ${q.slice(0, 4)}`;

// Boîte [sud, ouest, nord, est] du disque de rayon R autour du point, élargie à une grille de `pas` degrés (≈ 55 m en latitude) :
// deux biens voisins partagent ainsi la même requête cadastre, donc la même entrée de cache. Les sections ajoutées en bordure
// sont triées par distance au bien (sectionsFromFeatures) et les ventes sont filtrées par distance : le résultat ne change pas.
function bboxCadastre(ll, R, pas = 0.0005) {
  const dLat = R / 111320, dLon = R / (111320 * Math.cos(ll[0] * Math.PI / 180));
  const lo = v => Number((Math.floor(v / pas + 1e-9) * pas).toFixed(6)), hi = v => Number((Math.ceil(v / pas - 1e-9) * pas).toFixed(6));
  return [lo(ll[0] - dLat), lo(ll[1] - dLon), hi(ll[0] + dLat), hi(ll[1] + dLon)];
}
// Sections cadastrales qui recoupent le disque de rayon R autour du point (réponse IGN en cache 30 jours).
async function sectionsAround(ll, R) {
  const [s, w, n, e] = bboxCadastre(ll, R);
  const geom = JSON.stringify({ type:"Polygon", coordinates:[[[w,s],[e,s],[e,n],[w,n],[w,s]]] });
  const j = await cacheFetchJson(`${APICARTO}/feuille?geom=${encodeURIComponent(geom)}`, TTL_CADASTRE, { nom:"cadastre IGN" });
  return sectionsFromFeatures(j.features || [], ll);
}

// Boîte englobante [minLat, minLon, maxLat, maxLon] d'une géométrie GeoJSON (coordonnées [lon, lat], imbrication quelconque) ; null si vide.
function geomBbox(g) {
  let b = null;
  const walk = c => {
    if (typeof c[0] === "number") {
      if (!b) b = [c[1], c[0], c[1], c[0]];
      else { b[0] = Math.min(b[0], c[1]); b[1] = Math.min(b[1], c[0]); b[2] = Math.max(b[2], c[1]); b[3] = Math.max(b[3], c[0]); }
    } else for (const x of c) walk(x);
  };
  if (g && g.coordinates) walk(g.coordinates);
  return b;
}
// Distance en mètres d'un point [lat, lon] à une boîte englobante (0 si le point est dedans).
function distToBbox(ll, b) {
  const k = 111320, dLat = Math.max(b[0] - ll[0], 0, ll[0] - b[2]) * k;
  const dLon = Math.max(b[1] - ll[1], 0, ll[1] - b[3]) * k * Math.cos(ll[0] * Math.PI / 180);
  return Math.hypot(dLat, dLon);
}
// Entités de la couche cadastre « feuille » → sections { commune, prefix, dist } dédoublonnées, triées de la plus proche à la plus éloignée
// du point (distance à la boîte englobante de la feuille) : une troncature à MAX_SECTIONS garde donc les sections les plus proches.
function sectionsFromFeatures(features, ll) {
  const out = new Map();
  for (const f of features) {
    const p = f.properties || {};
    const commune = p.code_arr && p.code_arr !== "000" ? p.code_dep + p.code_arr : p.code_insee;
    const prefix = p.com_abs + p.section;
    const b = geomBbox(f.geometry), dist = b ? distToBbox(ll, b) : Infinity;
    const k = `${commune}/${prefix}`;
    if (!out.has(k) || dist < out.get(k).dist) out.set(k, { commune, prefix, dist });
  }
  return [...out.values()].sort((a, b) => a.dist - b.dist);
}

// Parcelle cadastrale sous le point BAN (souvent celle du bâtiment).
// Résultat mis en cache par position (6 décimales ≈ 0,1 m) : market.js et parcelle.js l'appellent pour le même bien.
// → IDU, ou null si aucune parcelle à cet endroit (résultat mis en cache) ; lève une exception en cas d'erreur réseau / HTTP / JSON
// (non mise en cache : un nouvel essai relance la requête).
const parcelCache = new Map();
function parcelAt(ll) {
  const k = `${Number(ll[0]).toFixed(6)},${Number(ll[1]).toFixed(6)}`;
  if (!parcelCache.has(k)) parcelCache.set(k, (async () => {
    const geom = JSON.stringify({ type:"Point", coordinates:[ll[1], ll[0]] });
    const j = await cacheFetchJson(`${APICARTO}/parcelle?geom=${encodeURIComponent(geom)}`, TTL_CADASTRE, { nom:"cadastre IGN" });
    const f = j.features?.[0]?.properties;
    return f ? f.idu : null;
  })().catch(e => { parcelCache.delete(k); throw e; }));
  return parcelCache.get(k);
}

const dvfCache = new Map();
function loadSection({ commune, prefix }) {
  const k = `${commune}/${prefix}`;
  // 404 = section sans vente (mis en cache comme une réponse vide) ; les autres erreurs ne sont jamais mises en cache.
  if (!dvfCache.has(k)) dvfCache.set(k, cacheFetchJson(`${DVF}/${k}`, TTL_DVF, { nom:"DVF", si404:'{"mutations":[]}' })
    .then(j => j.mutations || [])
    .catch(e => { dvfCache.delete(k); throw e; })); // pas de mise en cache d'un échec : « Réessayer » relance la requête
  return dvfCache.get(k);
}

// Départements sans données DVF : Alsace-Moselle (57, 67, 68 : livre foncier, droit local) et Mayotte (976).
// Entrée : code_departement_ban (repli : préfixe du code INSEE). → { zone, message } ou null.
const DVF_ABSENT = { "57":"Moselle", "67":"Bas-Rhin", "68":"Haut-Rhin", "976":"Mayotte" };
function dvfIndisponible(codeDep, codeInsee) {
  let d = String(codeDep ?? "").trim().toUpperCase();
  if (!d) { const c = String(codeInsee ?? "").trim(); d = c.startsWith("97") ? c.slice(0, 3) : c.slice(0, 2); }
  if (!Object.prototype.hasOwnProperty.call(DVF_ABSENT, d)) return null;
  return { zone:DVF_ABSENT[d], message:"Pas de données DVF : en Alsace-Moselle, la publicité foncière relève du livre foncier (droit local) ; à Mayotte, DVF n'est pas publié." };
}
// Lien vers la vue Commune (js/commune.js) pour un code INSEE et un type de bien (A = appartement, M = maison) ; "" sans code INSEE.
function communeHash(insee, t) {
  const c = String(insee ?? "").trim();
  return c ? `#/commune?insee=${encodeURIComponent(c)}&type=${t === "M" ? "M" : "A"}` : "";
}

const dv = v => v == null || v === "None" || v === "nan" || v === "" ? null : v;
const dn = v => dv(v) == null ? null : Number(v);

// ---- Normalisation d'adresse : DVF (abréviations FANTOIR : « AV », « BD », « CRS »…, suffixe séparé « B ») ↔ BAN/DPE (« Avenue »,
// « 13bis »). Types de voie relevés dans DVF (Lyon, Paris, Nice, Rennes, Lille, Bordeaux, Montpellier) puis complétés des abréviations FANTOIR courantes.
const VOIE_TYPES = { AV:"AVENUE", AVE:"AVENUE", BD:"BOULEVARD", BVD:"BOULEVARD", CRS:"COURS", PL:"PLACE", R:"RUE", CHE:"CHEMIN", CHEM:"CHEMIN",
  IMP:"IMPASSE", ALL:"ALLEE", RTE:"ROUTE", SQ:"SQUARE", PAS:"PASSAGE", PASS:"PASSAGE", RLE:"RUELLE", SEN:"SENTIER", SENT:"SENTIER", TRA:"TRAVERSE",
  MTE:"MONTEE", CAR:"CARREFOUR", ESP:"ESPLANADE", FG:"FAUBOURG", FBG:"FAUBOURG", RPT:"ROND POINT", VLA:"VILLA", HAM:"HAMEAU", PTE:"PORTE",
  PROM:"PROMENADE", CTRE:"CENTRE", LOT:"LOTISSEMENT", PRV:"PARVIS", CLOS:"CLOS", QUAI:"QUAI", PARC:"PARC", CITE:"CITE" };
const VOIE_TITRES = { ST:"SAINT", STE:"SAINTE", GAL:"GENERAL", GEN:"GENERAL", MAL:"MARECHAL", PDT:"PRESIDENT", CDT:"COMMANDANT", LT:"LIEUTENANT",
  DR:"DOCTEUR", PR:"PROFESSEUR", CAP:"CAPITAINE", COL:"COLONEL" };
// Libellé de voie → chaîne sans accents ni ponctuation, type de voie et titres développés (« AV DU GAL LECLERC » = « Avenue du Général Leclerc »).
function normVoie(s) {
  const t = String(s ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toUpperCase().replace(/[^A-Z0-9]+/g, " ").trim().split(" ").filter(Boolean);
  return t.map((w, i) => (i === 0 && t.length > 1 ? VOIE_TYPES[w] : null) || VOIE_TITRES[w] || w).join("").replace(/ /g, "");
}
// Numéro + suffixe → « 13B » : bis/b → B, ter/t → T, quater/q → Q (« 13bis », « 13 B », « 13 » + suffixe « B » concordent ; « 13 » ≠ « 13B »).
const NUM_SUFFIXES = { BIS:"B", TER:"T", QUATER:"Q" };
function normNumero(numero, suffixe) {
  const m = /^(\d+)\s*([A-Z]*)$/.exec(`${dv(numero) ?? ""} ${dv(suffixe) ?? ""}`.trim().toUpperCase().replace(/\.0\b/, "").replace(/\s+/g, ""));
  return m ? m[1] + (NUM_SUFFIXES[m[2]] || m[2]) : null;
}
// Clé d'adresse comparable (« 13BAVENUEJEANJAURES ») ; "" si numéro ou voie manquant.
function addrKey(numero, voie, suffixe) {
  const n = normNumero(numero, suffixe), v = normVoie(voie);
  return n && v ? n + v : "";
}

// DVF a une ligne par local et par parcelle : on regroupe par mutation et on ne garde
// que les ventes d'un seul logement (appartement ou maison) pour que le prix au m² ait un sens.
function toSales(rows) {
  const byMut = new Map();
  for (const x of rows) {
    if (!byMut.has(x.id_mutation)) byMut.set(x.id_mutation, []);
    byMut.get(x.id_mutation).push(x);
  }
  const sales = [];
  for (const [id, rs] of byMut) {
    const m = rs[0];
    if (m.nature_mutation !== "Vente") continue;
    const locals = new Map();
    for (const x of rs) if (x.type_local === "Appartement" || x.type_local === "Maison")
      locals.set(`${x.id_parcelle}|${x.type_local}|${x.surface_reelle_bati}|${dv(x.lot1_numero)}`, x);
    if (locals.size !== 1) continue;
    const l = [...locals.values()][0];
    const bati = dn(l.surface_reelle_bati), prix = dn(m.valeur_fonciere);
    const carrez = l.type_local === "Appartement" ? carrezOf(l) : null;
    const useCarrez = !!carrez && (!bati || (carrez / bati >= 0.6 && carrez / bati <= 1.5));
    const surface = useCarrez ? carrez : bati;
    const lat = dn(l.latitude), lon = dn(l.longitude);
    if (!surface || surface < 9 || !prix || lat == null) continue;
    const m2 = prix / surface;
    if (m2 < 300 || m2 > 30000) continue;
    const nbDep = rs.filter(x => x.type_local === "Dépendance").length;
    sales.push({ id, date:m.date_mutation, prix, surface, surfaceBati:bati, carrez:useCarrez ? carrez : null,
      surfaceSrc:useCarrez ? "Carrez" : "bâtie", m2, m2Brut:m2, type:l.type_local, pieces:dn(l.nombre_pieces_principales),
      terrain:rs.reduce((s, x) => s + (dn(x.surface_terrain) || 0), 0) || null,
      numero:dv(l.adresse_numero)?.replace(/\.0$/, ""), suffixe:dv(l.adresse_suffixe), voie:dv(l.adresse_nom_voie), parcelle:l.id_parcelle, pos:[lat, lon],
      dependances:nbDep > 0, nbDep });
  }
  return sales;
}

// Surface Carrez d'une ligne DVF d'appartement : somme des lot*_surface_carrez renseignés (« nan » = absent).
function carrezOf(x) {
  let sum = 0, n = 0;
  for (let i = 1; i <= 5; i++) { const c = dn(x[`lot${i}_surface_carrez`]); if (c > 0) { sum += c; n++; } }
  return n ? Math.round(sum * 100) / 100 : null;
}

// Ventes qui ne portent que sur des dépendances (parking, cave, box…), sans logement, local ni terrain :
// → [{ id, date, prix, nbDep, unit (prix par dépendance), pos }]. Prix par dépendance hors 2 000 – 150 000 € ignorés
// (ventes groupées, prix symboliques).
function toDependanceSales(rows) {
  const byMut = new Map();
  for (const x of rows) {
    if (!byMut.has(x.id_mutation)) byMut.set(x.id_mutation, []);
    byMut.get(x.id_mutation).push(x);
  }
  const out = [];
  for (const [id, rs] of byMut) {
    const m = rs[0];
    if (m.nature_mutation !== "Vente") continue;
    const typed = rs.filter(x => dv(x.type_local) != null);
    if (!typed.length || typed.some(x => x.type_local !== "Dépendance")) continue;
    if (rs.some(x => (dn(x.surface_terrain) || 0) > 0)) continue;
    const prix = dn(m.valeur_fonciere), lat = dn(typed[0].latitude), lon = dn(typed[0].longitude);
    if (!prix || lat == null || lon == null) continue;
    const unit = prix / typed.length;
    if (unit < 2000 || unit > 150000) continue;
    out.push({ id, date:m.date_mutation, prix, nbDep:typed.length, unit, pos:[lat, lon] });
  }
  return out;
}

// Vente probable du bien : même parcelle OU même adresse normalisée (numéro + suffixe + voie, voir addrKey ; la proximité seule ne suffit pas : un voisin vendu à 10 m),
// même type, surface à ±10 % (surface retenue ou surface bâtie).
function isVenteBien(s, { addrDpe, parcel, typeLabel, surf }) {
  const sameAddr = !!addrDpe && addrKey(s.numero, s.voie, s.suffixe) === addrDpe;
  const sameParcel = !!parcel && s.parcelle === parcel;
  if (!(sameAddr || sameParcel) || s.type !== typeLabel || !surf) return false;
  return [s.surface, s.surfaceBati].some(v => v && Math.abs(v - surf) / surf <= 0.10);
}

// Prix au m² retenu et actualisation (index = { byQ, last } ou null). Option « déduire les dépendances » :
// retire depUnit × nbDep du prix, sauf si la déduction dépasse 40 % du prix (valeur aberrante).
function prepSales(all, { index = null, depUnit = null, deduct = false } = {}) {
  for (const s of all) {
    const ded = deduct && depUnit && s.nbDep ? depUnit * s.nbDep : 0;
    s.deduit = ded > 0 && ded <= s.prix * 0.4 ? ded : 0;
    s.m2 = (s.prix - s.deduit) / s.surface;
    const base = index?.byQ[quarter(s.date)];
    s.m2Now = base ? s.m2 * index.last.v / base : null;
    s.prixNow = s.m2Now ? s.m2Now * s.surface : null;
  }
  return all;
}

// Bouton « Réessayer » inséré dans un bloc d'erreur.
function retryButton(host, fn) {
  const b = document.createElement("button");
  b.type = "button"; b.className = "sec"; b.textContent = "Réessayer";
  b.addEventListener("click", fn);
  host.appendChild(b);
}

const quantile = (arr, q) => {
  const s = [...arr].sort((a, b) => a - b), i = (s.length - 1) * q, lo = Math.floor(i);
  return s[lo] + (s[Math.ceil(i)] - s[lo]) * (i - lo);
};
const eur = v => v == null ? "–" : Math.round(v).toLocaleString("fr-FR") + " €";
const eurK = v => v == null ? "–" : v >= 1e6 ? (v / 1e6).toLocaleString("fr-FR", { maximumFractionDigits:2 }) + " M€"
  : Math.round(v / 1000).toLocaleString("fr-FR") + " k€";
const pct = v => (v >= 0 ? "+" : "") + v.toLocaleString("fr-FR", { maximumFractionDigits:1 }) + " %";

let marketToken = 0;
async function loadMarket(r, ll) {
  const token = ++marketToken;
  const body = $("#mkBody");
  for (const id of ["#dRendement", "#dAutresVentes", "#dValeurVerte"]) { const e = $(id); if (e) e.innerHTML = ""; }
  if (typeof resetRendementFiche === "function") try { resetRendementFiche($("#dRendement")); } catch (e) { console.error(e); }
  if (typeof resetValeurVerte === "function") resetValeurVerte();
  const absent = dvfIndisponible(r.code_departement_ban, r.code_insee_ban);
  if (absent) { // aucune requête DVF : les données n'existent pas
    $("#mkType").textContent = "";
    body.innerHTML = `<p class="note orange" role="status">${esc(absent.message)} (département : ${esc(absent.zone)}).</p>`;
    salesLayer.clearLayers();
    const est = $("#dEstim"); if (est) est.textContent = "";
    // Le rendement locatif se calcule sans estimation (loyer seul) : on le laisse s'afficher.
    const el = $("#dRendement");
    if (el && typeof renderRendementFiche === "function") try { renderRendementFiche({ r, surf:r.surface_habitable_logement, estimation:null, el }); }
    catch (err) { console.error("#dRendement", err); el.innerHTML = `<p class="hint">Ce bloc n'a pas pu être affiché.</p>`; }
    return;
  }
  const R = Number($("#mkRadius").value);
  const t = r.type_batiment === "maison" ? "M" : "A";
  const typeLabel = t === "M" ? "Maison" : "Appartement";
  $("#mkType").textContent = `Type comparé : ${typeLabel.toLowerCase()}s`;
  body.innerHTML = `<p class="hint">Recherche des ventes DVF dans un rayon de ${R} m…</p>`;
  salesLayer.clearLayers();

  const idx = pickIndex(r, t);
  let sections, index, parcel, idxErr = null;
  try {
    [sections, index, parcel] = await Promise.all([
      sectionsAround(ll, R),
      loadIndex(idx.idbank).catch(e => { idxErr = e; return null; }),
      parcelAt(ll).catch(() => null)]); // parcelle inconnue : la règle « même adresse » reste utilisable
  } catch (err) {
    if (token === marketToken) {
      body.innerHTML = `<p class="hint">Impossible de charger le cadastre (${esc(err.message)}).</p>`;
      retryButton(body, () => loadMarket(r, ll));
    }
    return;
  }
  if (token !== marketToken) return;
  const truncated = sections.length > MAX_SECTIONS;
  const settled = await Promise.allSettled(sections.slice(0, MAX_SECTIONS).map(loadSection));
  if (token !== marketToken) return;
  const failed = settled.filter(x => x.status === "rejected");
  const rows = settled.flatMap(x => x.status === "fulfilled" ? x.value : []);
  if (failed.length && failed.length === settled.length) { // aucune section lue : pas de résultat exploitable
    body.innerHTML = `<p class="hint">Impossible de charger les ventes DVF (${esc(failed[0].reason?.message || "erreur réseau")}).</p>`;
    retryButton(body, () => loadMarket(r, ll));
    return;
  }

  const surf = r.surface_habitable_logement;
  const near = s => ({ ...s, dist:distBearing(ll, s.pos).dist });
  const all = toSales(rows).map(near).filter(s => s.dist <= R);
  const depSales = toDependanceSales(rows).map(near).filter(s => s.dist <= R);
  const dates = rows.map(x => x.date_mutation).filter(Boolean).sort();

  // Vente probable du bien : même parcelle ou même adresse (jamais la distance seule), même type, surface à ±10 %.
  const addrDpe = addrKey(r.numero_voie_ban, r.nom_rue_ban);
  for (const s of all) s.prob = isVenteBien(s, { addrDpe, parcel, typeLabel, surf });

  mkState = { token, r, ll, R, rows, typeLabel, idx, index, idxErr, all, depSales, surf, truncated, failed:failed.length, total:settled.length,
    span:dates.length ? [dates[0], dates[dates.length - 1]] : null, retry:() => loadMarket(r, ll) };
  finishMarket(mkState);
}

// Estimation du bien par le moteur unique de la vue Estimer (estMoteur, js/estimer.js) : ventes du type du bien dans le rayon,
// prix au m² SANS déduction des dépendances (comme Estimer), actualisés ; pièces inconnues (le DPE ne les donne pas) ; aucune vente
// écartée. Avec le même rayon, le chiffre est donc celui de #/estimer ouvert par « Estimer ce bien ». Indépendante du filtre ±30 %.
// → { ventes, comps, calc } ou null (moteur absent).
function mkEstimationUnifiee({ all, typeLabel, index, surf, R }) {
  if (typeof estMoteur !== "function") return null;
  const ventes = prepSales((all || []).filter(s => s.type === typeLabel).map(s => ({ ...s })), { index });
  const { comps, calc } = estMoteur(ventes, { surf, pieces: null, R }, { aujourdHui: new Date() });
  return { ventes, comps, calc };
}

let mkState = null, mkDeduct = false;
// Prix au m² (avec ou sans déduction des dépendances), actualisation, échantillon, puis affichage.
// Rappelée par la case « Déduire les dépendances » sans recharger les données.
function finishMarket(st, refit = true) {
  if (st.token !== marketToken) return;
  const medDep = st.depSales.length ? quantile(st.depSales.map(d => d.unit), .5) : null;
  const canDeduct = st.depSales.length >= 3 && st.all.some(s => s.nbDep);
  prepSales(st.all, { index:st.index, depUnit:medDep, deduct:mkDeduct && canDeduct });
  const comps = st.all.filter(s => s.type === st.typeLabel && (!$("#mkSurf").checked || !st.surf || Math.abs(s.surface - st.surf) / st.surf <= 0.30));
  renderMarket({ ...st, comps, medDep, canDeduct, deduct:mkDeduct && canDeduct, refit });
}

// Le DPE est obligatoire pour vendre : un DPE établi peu avant la vente renforce la correspondance.
function dpeGap(dpeDate, saleDate) {
  if (!dpeDate) return "";
  const months = Math.round((new Date(saleDate) - new Date(dpeDate)) / (30.44 * 864e5));
  if (months >= 0 && months <= 12) return `<b>DPE établi ${months ? `${months} mois` : "quelques jours"} avant la vente</b> (indice fort). `;
  return months < 0 ? `DPE établi ${-months} mois après la vente (probablement pour une revente ou une location). `
    : `DPE établi ${months} mois avant la vente. `;
}

// Colonnes de l'export CSV des ventes (voir downloadCsv dans js/export.js).
const MK_CSV_COLS = [
  { h:"Date de vente", get:s => s.date }, { h:"Numéro", get:s => s.numero || "" }, { h:"Voie", get:s => s.voie || "" },
  { h:"Type", get:s => s.type }, { h:"Surface retenue (m²)", get:s => s.surface }, { h:"Source de la surface", get:s => s.surfaceSrc },
  { h:"Surface Carrez (m²)", get:s => s.carrez ?? "" }, { h:"Surface bâtie (m²)", get:s => s.surfaceBati ?? "" },
  { h:"Pièces", get:s => s.pieces ?? "" }, { h:"Prix de vente (€)", get:s => Math.round(s.prix) },
  { h:"€/m² à la date", get:s => Math.round(s.m2) }, { h:"€/m² estimé aujourd'hui", get:s => s.m2Now ? Math.round(s.m2Now) : "" },
  { h:"Dépendances (nombre)", get:s => s.nbDep || 0 }, { h:"Dépendances déduites (€)", get:s => s.deduit ? Math.round(s.deduit) : "" },
  { h:"Distance (m)", get:s => Math.round(s.dist) }, { h:"Vente du bien (probable)", get:s => s.prob ? "oui" : "" },
];

function renderMarket({ token, r, ll, R, typeLabel, idx, index, idxErr, all, comps, rows = [], surf, truncated, failed = 0, total = 0, retry,
  depSales = [], medDep = null, canDeduct = false, deduct = false, span = null, refit = true }) {
  const body = $("#mkBody");
  const lastQ = index ? `${fmtQ(index.last.q)}${index.last.p ? " (provisoire)" : ""}` : null;
  const idxTxt = index ? `indice INSEE-Notaires des prix des logements anciens — ${typeLabel.toLowerCase()}s, ${idx.zone}, dernier trimestre publié : ${lastQ}${idx.note ? ` (${esc(idx.note)})` : ""}`
    : `indice INSEE indisponible (${esc(idxErr?.message || "?")}) : pas d'actualisation possible`;
  let html = "";
  // Données partielles : le bloc reste utile mais signale ce qui manque, avec un moyen de relancer.
  const warns = [];
  if (failed) warns.push(`${failed} section${failed > 1 ? "s" : ""} cadastrale${failed > 1 ? "s" : ""} sur ${total} n'ont pas pu être lues dans DVF : résultats partiels.`);
  if (!index) warns.push(`Indice INSEE indisponible (${esc(idxErr?.message || "?")}) : pas d'actualisation des prix.`);
  if (warns.length) html += `<div class="note orange mkwarn" role="alert">${warns.join("<br>")} <button type="button" class="sec mkretry">Réessayer</button></div>`;

  const gapM = d => r.date_etablissement_dpe ? (new Date(d) - new Date(r.date_etablissement_dpe)) / (30.44 * 864e5) : null;
  for (const s of all) { const g = gapM(s.date); s.strong = s.prob && g != null && g >= 0 && g <= 12.5; }
  const probs = all.filter(s => s.prob).sort((a, b) => (b.strong - a.strong) || b.date.localeCompare(a.date));
  for (const s of probs) {
    const evo = s.m2Now ? (s.m2Now / s.m2 - 1) * 100 : null;
    html += `<div class="sale${s.strong ? "" : " weak"}">
      <div><b>${s.strong ? `✔ Ce bien a probablement été vendu le ${fmtDate(s.date)}` : `Vente possible de ce bien (ou d'un lot similaire) le ${fmtDate(s.date)}`}</b></div>
      <div>${s.numero ? esc(s.numero) + " " : ""}${esc(s.voie)} · ${s.type} de ${s.surface} m² (${s.surfaceSrc})${s.pieces ? `, ${s.pieces} pièces` : ""} (DPE : ${surf} m²)${s.dependances ? " · avec dépendance(s)" : ""}</div>
      <div style="margin-top:4px"><span class="tag date">PRIX DE VENTE (${s.date.slice(0, 4)})</span> <b>${eur(s.prix)}</b> soit ${eur(s.m2)}/m²${s.deduit ? " (dépendances déduites)" : ""} au ${fmtDate(s.date)}</div>
      ${s.prixNow ? `<div style="margin-top:2px"><span class="tag estim">VALEUR ESTIMÉE AUJOURD'HUI</span> <b>≈ ${eurK(s.prixNow)}</b> soit ≈ ${eur(s.m2Now)}/m² (${pct(evo)} depuis la vente, selon l'indice)</div>` : ""}
      <div class="hint" style="margin-top:4px">${dpeGap(r.date_etablissement_dpe, s.date)}Correspondance : même adresse ou même parcelle, même type, surface à ±10 % (Carrez ou bâtie). À confirmer (un autre lot de surface proche est possible dans une copropriété).</div>
    </div>`;
  }
  if (!probs.length)
    html += `<p class="hint">Aucune vente de ce bien trouvée dans DVF (${span ? `ventes du ${fmtDate(span[0])} au ${fmtDate(span[1])}` : "5 dernières années"}). Il n'a peut-être pas été vendu sur cette période, ou la vente est trop récente pour être publiée.</p>`;

  const u = mkEstimationUnifiee({ all, typeLabel, index, surf, R }), uc = u && u.calc;
  if (comps.length) {
    const m2 = comps.map(s => s.m2), now = comps.map(s => s.m2Now).filter(Boolean);
    const dates = comps.map(s => s.date).sort();
    const medNow = now.length ? quantile(now, .5) : null;
    // Mode simple (js/glossaire.js) : une seule estimation visible (celle du moteur, ajustée selon l'étiquette une fois le verdict
    // chargé) ; les deux médianes au m² du secteur et leurs fourchettes 25–75 % sont repliées dans « Détails ».
    html += `<div class="kpis kpis-1">${mkKpiEstimation(uc, surf, R)}</div>
    ${mkDet("mk-secteur", "Détails : prix au m² du secteur (médianes et fourchettes 25–75 %)", `<div class="kpis kpis-2">
      <div class="kpi"><div class="k">Prix au m² constaté</div>
        <div class="v">${eur(quantile(m2, .5))}</div>
        <div class="s">Médiane des <b>prix réellement payés</b>, chacun à sa date de vente (${fmtDate(dates[0])} → ${fmtDate(dates[dates.length - 1])}).<br>Fourchette 25–75 % : ${eur(quantile(m2, .25))} – ${eur(quantile(m2, .75))}</div></div>
      <div class="kpi"><div class="k">Prix au m² actualisé du secteur</div>
        <div class="v">${medNow ? eur(medNow) : "–"}</div>
        <div class="s">Médiane simple des mêmes ventes, <b>ramenées à la valeur du ${lastQ || "?"}</b> avec l'indice des prix.${now.length ? `<br>Fourchette 25–75 % : ${eur(quantile(now, .25))} – ${eur(quantile(now, .75))}` : ""}</div></div>
    </div>`)}
    <details class="method"><summary>Comment ces prix sont calculés</summary>
      <p><b>Prix constaté</b> : prix de vente réels publiés par la DGFiP (base DVF, 5 dernières années${span ? `, ventes du ${fmtDate(span[0])} au ${fmtDate(span[1])}` : ""}), divisés par la surface : <b>surface Carrez du lot</b> pour un appartement quand elle est renseignée, sinon surface réelle bâtie (indiquée dans le tableau). Ce sont des prix <u>à la date de chaque vente</u>, non corrigés.</p>
      <p><b>Prix estimé aujourd'hui</b> : chaque prix constaté est multiplié par l'évolution de l'${idxTxt}. Exemple : une vente de 2022 est corrigée de la hausse ou de la baisse du marché entre son trimestre de vente et le ${lastQ || "dernier trimestre"}.</p>
      <p><b>Limites</b> : l'indice mesure une tendance sur une zone large, pas celle d'un quartier ni l'état du logement (travaux, étage, extérieur…). Le prix DVF inclut les dépendances (cave, parking) vendues avec le logement${deduct ? " : ici, le prix médian d'une dépendance du secteur a été déduit" : ""}. Ce n'est <u>pas une expertise</u>.</p>
      <p>Échantillon : ${comps.length} vente${comps.length > 1 ? "s" : ""} d'un seul logement (${typeLabel.toLowerCase()}) à moins de ${R} m${$("#mkSurf").checked && surf ? `, surface entre ${Math.round(surf * .7)} et ${Math.round(surf * 1.3)} m²` : ""}.${comps.length < 5 ? " <b>Échantillon faible : élargissez le rayon ou décochez le filtre de surface.</b>" : ""}${truncated ? ` Zone très dense : les sections les plus éloignées n'ont pas été lues (les ${MAX_SECTIONS} plus proches du bien le sont).` : ""}</p>
    </details>`;
  } else {
    html += `<p class="hint">Aucune vente comparable dans ce rayon. Élargissez le rayon ou décochez le filtre de surface.</p>`;
    if (uc && uc.valeur != null) html += `<div class="kpis kpis-1">${mkKpiEstimation(uc, surf, R)}</div>`;
  }
  if (uc && uc.valeur != null && surf) html += `<section id="mkVerdict" class="vdcard" aria-labelledby="mkVdTitle"></section>`;
  html += `<section id="mkReperes" class="vdcard vdreperes" aria-label="Prix du quartier et de la commune" hidden></section>`;

  if (depSales.length) {
    const n = depSales.length;
    html += `<p class="hint mkdep">Parking / cave dans le secteur : <b>≈ ${eur(medDep ?? quantile(depSales.map(d => d.unit), .5))}</b> (${n} vente${n > 1 ? "s" : ""} de dépendances seules${n < 3 ? ", échantillon faible" : ""}).
      <label><input type="checkbox" id="mkDep"${deduct ? " checked" : ""}${canDeduct ? "" : " disabled"}> Déduire les dépendances</label>${canDeduct ? "" : " <span>(indisponible : moins de 3 ventes de dépendances ou aucune vente avec dépendance)</span>"}</p>`;
  }

  const list = [...comps, ...all.filter(s => s.prob && !comps.includes(s))]
    .sort((a, b) => (b.prob - a.prob) || b.date.localeCompare(a.date));
  // Ventes au prix au m² atypique dans l'estimation unifiée (estMoteur, recommandation A3) : signalées dans le tableau.
  const atyp = new Set(u && u.comps ? u.comps.filter(s => s.atypique).map(s => s.id) : []);
  if (list.length) {
    html += mkDet("mk-ventes", `Détails : les ${list.length} vente${list.length > 1 ? "s" : ""} du secteur (tableau, carte)`, `<div class="tbl"><table id="mkTable"><thead><tr>
      <th>Date de vente</th><th>Adresse</th><th>Bien</th><th class="num">Prix de vente</th>
      <th class="num">€/m² à la date</th><th class="num">€/m² estimé aujourd'hui</th><th class="num">Distance</th></tr></thead><tbody>
      ${list.map((s, i) => `<tr data-i="${i}" tabindex="0" class="${s.prob ? "prob" : ""}">
        <td data-label="Date de vente">${fmtDate(s.date)}</td>
        <td data-label="Adresse">${s.numero ? esc(s.numero) + " " : ""}${esc(s.voie)}${s.strong ? " <b>← ce bien (probable)</b>" : s.prob ? " <b>← ce bien ?</b>" : ""}</td>
        <td data-label="Bien">${s.type} ${s.surface} m² <small>(${s.surfaceSrc})</small>${s.pieces ? ` · ${s.pieces} p.` : ""}${s.terrain && s.type === "Maison" ? ` · terrain ${s.terrain} m²` : ""}</td>
        <td class="num" data-label="Prix de vente">${eur(s.prix)}</td>
        <td class="num" data-label="€/m² à la date">${eur(s.m2)}${s.deduit ? " <small>(hors dép.)</small>" : ""}</td>
        <td class="num" data-label="€/m² estimé aujourd'hui">${s.m2Now ? eur(s.m2Now) : "–"}${atyp.has(s.id) ? ` <span class="tag estatyp" title="Prix au m² hors de la plage habituelle des ventes du rayon (1,5 écart interquartile au-delà des quartiles) : écartée de l'estimation">⚠ atypique</span>` : ""}</td>
        <td class="num" data-label="Distance">${Math.round(s.dist)} m</td></tr>`).join("")}
    </tbody></table></div>
    <p><button type="button" class="sec" id="mkCsv"${typeof downloadCsv === "function" ? "" : " disabled"}>Exporter les ventes (CSV)</button></p>`);
  }
  const lienCommune = communeHash(r.code_insee_ban, r.type_batiment === "maison" ? "M" : "A");
  if (lienCommune) html += `<p class="mklien"><a href="${esc(lienCommune)}">Marché de la commune →</a></p>`;
  const garder = !refit && typeof mdetGarder === "function" ? mdetGarder(body) : null; // même fiche : blocs ouverts et focus conservés
  mkEst = { token, uc, surf, R };
  body.innerHTML = html;
  if (garder) garder();
  body.querySelector(".mkretry")?.addEventListener("click", retry);
  body.querySelector("#mkDep")?.addEventListener("change", e => { mkDeduct = e.target.checked; if (mkState) finishMarket(mkState, false); });
  body.querySelector("#mkCsv")?.addEventListener("click", () => { if (typeof downloadCsv === "function") downloadCsv("ventes-dvf.csv", MK_CSV_COLS, list); });
  // Estimation dans le bandeau de la fiche : moteur unique (le même chiffre que l'onglet Estimer).
  const est = $("#dEstim");
  if (est) est.textContent = uc && uc.valeur != null ? `estimation ≈ ${eurK(uc.valeur)}` : "";

  salesLayer.clearLayers();
  L.circle(ll, { radius:R, weight:1, color:"#eb8235", fill:false, dashArray:"5 5" }).addTo(salesLayer);
  const markers = list.map(s => L.circleMarker(s.pos, { radius:s.prob ? 8 : 5, weight:1, color:"#fff",
      fillColor:s.prob ? "#2da44e" : "#eb8235", fillOpacity:.9 })
    .bindTooltip(`${fmtDate(s.date)} · ${s.type} ${s.surface} m² · ${eur(s.prix)} (${eur(s.m2)}/m² à la date${s.m2Now ? `, ≈ ${eur(s.m2Now)}/m² aujourd'hui` : ""})`)
    .addTo(salesLayer));
  if (refit) map.fitBounds(L.latLng(ll).toBounds(R * 2.2));
  body.querySelectorAll("#mkTable tbody tr").forEach(tr => {
    const m = markers[tr.dataset.i];
    tr.addEventListener("mouseenter", () => m.setStyle({ radius:10 }).bringToFront());
    tr.addEventListener("mouseleave", () => m.setStyle({ radius:list[tr.dataset.i].prob ? 8 : 5 }));
    const focusSale = () => { map.setView(m.getLatLng(), 19); m.openTooltip(); $("#map").scrollIntoView({ behavior:matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" }); };
    tr.addEventListener("click", focusSale);
    tr.addEventListener("keydown", e => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); focusSale(); } });
  });

  // Modules complémentaires, après les écouteurs du tableau ; sans nouvelle requête DVF (rappelés aussi par « Déduire les dépendances »).
  // Une erreur dans l'un ne doit ni bloquer les autres ni l'onglet : console + message discret dans son conteneur.
  const estimation = uc && uc.valeur != null ? uc.valeur : null;
  const surfFilter = $("#mkSurf").checked && surf ? surf : null;
  const annexe = (sel, fn, args) => {
    const el = $(sel);
    if (typeof fn !== "function" || !el) return;
    try { fn({ ...args, el }); }
    catch (err) { console.error(sel, err); el.innerHTML = `<p class="hint">Ce bloc n'a pas pu être affiché.</p>`; }
  };
  annexe("#dRendement", typeof renderRendementFiche === "function" ? renderRendementFiche : null, { r, surf, estimation });
  annexe("#dAutresVentes", typeof renderAutresVentes === "function" ? renderAutresVentes : null, { rows, ll, R, comps, typeLabel, index, surf:surfFilter });
  // Mêmes ventes que l'ajustement du verdict (estimation unifiée : prix sans déduction des dépendances) : même modèle, même écart.
  annexe("#dValeurVerte", typeof renderValeurVerte === "function" ? renderValeurVerte : null, { r, ll, R, sales:u && u.ventes ? u.ventes : all, typeLabel, index });
  // Prix du quartier IRIS du bien et de la commune (agrégats publiés ; IRIS du point demandé à l'IGN, js/verdict.js).
  const rep = $("#mkReperes");
  if (rep && typeof verdictReperes === "function")
    verdictReperes({ insee: r.code_insee_ban, ll, type: typeLabel === "Maison" ? "M" : "A", el: rep, replier: true, actif: () => token === marketToken && rep.isConnected })
      .catch(err => { console.error("#mkReperes", err); rep.innerHTML = ""; rep.hidden = true; });
  if (uc && uc.valeur != null && surf)
    annexe("#mkVerdict", typeof verdictFicheMarche === "function" ? verdictFicheMarche : null, { r, ll, R, ventes:u.ventes, calc:uc, numero:r.numero_dpe });
}

// Carte « Estimation du bien » de l'onglet Marché : résultat du moteur unique, avec renvoi vers la vue Estimer. aj : estimation
// ajustée selon l'étiquette (estAppliquerAjustement) quand le verdict l'applique, sinon null ; etiq : étiquette du bien.
// Une seule fourchette visible (celle de l'estimation retenue) ; méthode, nombre effectif et ventes écartées repliés (« Détails »).
function mkKpiEstimation(c, surf, R, aj = null, etiq = "") {
  if (!c || c.valeur == null) return `<div class="kpi est" id="mkEstKpi"><div class="k">Estimation du bien aujourd'hui</div><div class="v">–</div>
    <div class="s">${!c ? "Module d'estimation indisponible : rechargez la page." : surf ? "Aucune vente assez proche en surface (±50 %) dans ce rayon." : "Surface du DPE inconnue."}</div></div>`;
  const v = aj && aj.valeur != null ? aj : c;
  const base = v === c ? "" : `Estimation de base, avant ajustement selon l'étiquette : ≈ ${eurK(c.valeur)} (fourchette ${eurK(c.bas)} – ${eurK(c.haut)} · ${eur(c.m2Med)}/m²).<br>`;
  const det = `<div class="s">${base}Même calcul que l'onglet Estimer : médiane pondérée (distance, surface, ancienneté) des prix actualisés, ${c.n} vente${c.n > 1 ? "s" : ""} dans ${R} m (nombre effectif ${c.nEff.toLocaleString("fr-FR", { maximumFractionDigits:1 })}).${c.atypiques ? `<br><b>${c.atypiques} vente${c.atypiques > 1 ? "s" : ""} au prix au m² atypique écartée${c.atypiques > 1 ? "s" : ""}</b> (hors de ${eur(Math.max(0, c.bornes.bas))} – ${eur(c.bornes.haut)}/m², signalée${c.atypiques > 1 ? "s" : ""} ⚠ dans le tableau).` : ""}${c.plafonnes ? `<br>Poids d'une vente plafonné à ${Math.round((typeof estPartMax === "function" ? estPartMax(c.n) : 0.2) * 100)} % du total.` : ""}<br>Estimation de base non affectée par le filtre de surface ±30 % ni par « Déduire les dépendances » ; ajustement selon l'étiquette dans le verdict ci-dessous.</div>`;
  return `<div class="kpi est" id="mkEstKpi"><div class="k">Estimation du bien aujourd'hui${v === c ? "" : `, ajustée selon l'étiquette ${esc(etiq)}`}</div>
    <div class="v">≈ ${eurK(v.valeur)}</div>
    <div class="s">Fourchette : ${eurK(v.bas)} – ${eurK(v.haut)} · ${eur(v.m2Med)}/m²${v === c ? "" : " (élargie de l'incertitude de l'ajustement)"}<br>D'après ${c.n} vente${c.n > 1 ? "s" : ""} voisine${c.n > 1 ? "s" : ""} (rayon ${R} m).${c.n < 5 ? " <b>Peu de ventes : estimation fragile.</b>" : ""}</div>
    ${mkDet("mk-estim", "Détails de l'estimation", det)}</div>`;
}
// Estimation retenue publiée par le verdict (js/verdict.js) : la carte principale affiche la valeur ajustée, ou revient à la base.
let mkEst = null; // { token, uc, surf, R } du dernier rendu de l'onglet Marché
function mkMajEstimation(aj, etiq) {
  const el = typeof document !== "undefined" && document.getElementById("mkEstKpi");
  if (!el || !mkEst || mkEst.token !== marketToken) return;
  const html = mkKpiEstimation(mkEst.uc, mkEst.surf, mkEst.R, aj, etiq);
  if (el.dataset.src === html) return; // inchangée (ex. frappe dans le prix de l'annonce)
  el.outerHTML = html;
  const n = document.getElementById("mkEstKpi"); if (n) n.dataset.src = html;
}
// Bloc repliable « Détails… » (js/glossaire.js) ; module absent : contenu affiché tel quel.
const mkDet = (k, resume, contenu) => typeof mdetHtml === "function" ? mdetHtml(k, resume, contenu) : contenu;

const reloadMarket = () => { if (current) loadMarket(current.r, current.ll); };
if (typeof document !== "undefined" && typeof $ === "function") {
  $("#mkRadius").addEventListener("change", reloadMarket);
  $("#mkSurf").addEventListener("change", reloadMarket);
}

if (typeof module !== "undefined") module.exports = { mkKpiEstimation, mkEstimationUnifiee, dvfIndisponible, communeHash, bboxCadastre, toSales, toDependanceSales, carrezOf, isVenteBien, prepSales, quantile, sectionsFromFeatures, geomBbox, distToBbox, normVoie, normNumero, addrKey };
