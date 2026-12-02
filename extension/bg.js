// ---------------------------------------------------------------------------
// Service worker (Chrome) / script d'arrière-plan (Firefox) de l'extension DPE Finder.
//  - Seul à écrire l'historique (storage.local) : écritures sérialisées, pas de perte entre deux onglets.
//  - Seul à appeler le réseau : geo.api.gouv.fr (code postal → code INSEE) et les agrégats par commune publiés avec le site
//    (scarlaty.github.io/dpe-finder/). Les scripts de contenu de Chrome subissent le CORS de la page : ils passent par ici. Aucune
//    requête vers les portails. Hôtes FACULTATIFS (optional_host_permissions, accordés dans le menu, vérifiés avant chaque requête) :
//    section « Investir » (bg-investir.js) : tabular-api.data.gouv.fr (Carte des loyers) et loyerconforme.com (encadrement des
//    loyers) ; quartier IRIS : data.geopf.fr (WFS de l'IGN, position arrondie) ; recherche de la vente : apicarto.ign.fr et
//    app.dvf.etalab.gouv.fr (avec, en plus, la case du menu, décochée par défaut) ; DPE officiels probables de l'annonce (bg-dpe.js) :
//    data.ademe.fr (base « DPE Logements existants », critères de l'annonce seulement).
//  - Navigation interne des portails (SPA) : tabs.onUpdated (changeInfo.url) prévient le script de contenu de l'onglet.
// ---------------------------------------------------------------------------
//  - Écart annonce / vente DVF (core/dvf.js) : apicarto.ign.fr (sections cadastrales autour de la position arrondie d'une annonce
//    suivie) puis app.dvf.etalab.gouv.fr (ventes de ces sections), comme le site ; au plus une fois par semaine et par annonce, par lots
//    de 3 annonces espacés d'au moins 6 heures, déclenchés à l'ouverture du menu ou au démarrage du navigateur.
if (typeof importScripts === "function" && typeof stEnregistrer === "undefined") importScripts("core/annonce.js", "core/marche.js", "core/dvf.js", "lib/dvf.js", "store.js", "lib/investir.js", "lib/encadrement.js", "bg-investir.js", "lib/recherche.js", "core/dpe.js", "bg-dpe.js");

const api = globalThis.browser ?? globalThis.chrome;
const BG_GEO = "https://geo.api.gouv.fr/communes";
const BG_DATA = "https://scarlaty.github.io/dpe-finder/data/communes/";
const BG_CACHE_CLE = "communes";
const BG_CACHE_MAX = 40;                  // communes gardées en cache (extraits de quelques Ko)
const BG_CACHE_DUREE = 7 * 864e5;         // 7 jours (les agrégats changent au plus une fois par mois)
const BG_TIMEOUT = 15000;
const BG_PORTAILS = /^https:\/\/(?:www\.)?(?:leboncoin\.fr|seloger\.com|pap\.fr)\//;

// ---- Historique (écritures sérialisées) ----
let bgFile = Promise.resolve();
let bgEtat = null; // copie en mémoire tant que le service worker vit
function bgSerie(fn) {
  const p = bgFile.then(fn);
  bgFile = p.catch(() => {});
  return p;
}
async function bgCharger() {
  if (!bgEtat) { const r = await api.storage.local.get(ST_CLE); bgEtat = stDepuisStockage(r[ST_CLE]); }
  return bgEtat;
}
async function bgSauver(etat) {
  bgEtat = etat;
  try { await api.storage.local.set({ [ST_CLE]: etat }); }
  catch (e) { bgEtat = null; throw e; } // quota dépassé… : l'état en mémoire n'est plus fiable
}

// ---- Autorisations facultatives (optional_host_permissions) ----
// Accordées dans le menu de l'extension (geste de l'utilisateur), retirables à tout moment (menu ou navigateur). Vérifiées avant
// chaque requête vers ces hôtes : sans elles, aucune requête ne part.
const BG_OPT = {
  investir: ["https://tabular-api.data.gouv.fr/*", "https://loyerconforme.com/*"], // section « Investir »
  iris: ["https://data.geopf.fr/wfs/*"],                                             // quartier IRIS de l'annonce
  dvf: ["https://apicarto.ign.fr/*", "https://app.dvf.etalab.gouv.fr/*"],            // recherche de la vente (avec la case du menu)
  dpe: ["https://data.ademe.fr/data-fair/api/v1/datasets/dpe03existant/*"],          // DPE officiels probables de l'annonce (bg-dpe.js)
};
const BG_OPTIONNELLES = Object.values(BG_OPT).flat();
// URL vers un hôte facultatif : autorisation accordée ? (URL vers un autre hôte : true)
async function bgAccesOptionnel(url) {
  const o = BG_OPTIONNELLES.find(p => String(url).startsWith(p.slice(0, -1)));
  if (!o) return true;
  try { return await api.permissions.contains({ origins: [o] }); } catch { return false; }
}
async function bgAutoriseOpt(quoi) {
  try { return await api.permissions.contains({ origins: BG_OPT[quoi] }); } catch { return false; }
}

// ---- Réseau ----
async function bgFetchJson(url) {
  if (!(await bgAccesOptionnel(url))) throw new Error("autorisation non accordée");
  const ctl = new AbortController(), t = setTimeout(() => ctl.abort(), BG_TIMEOUT);
  try {
    const r = await fetch(url, { signal: ctl.signal, credentials: "omit", referrerPolicy: "no-referrer", cache: "default" });
    if (r.status === 404) return null;
    if (!r.ok) throw new Error("HTTP " + r.status);
    return await r.json();
  } finally { clearTimeout(t); }
}
async function bgCommune({ cp, ville, insee }) {
  const c = extCp(cp);
  if (!c) return { erreur: "commune", message: "Code postal non lu : commune non identifiée." };
  let choix = extChoisirCommune([], { cp: c, ville }); // arrondissements de Paris, Lyon, Marseille
  if (!choix) {
    const liste = await bgGeoListe(c);
    choix = extChoisirCommune(liste, { cp: c, ville, indice: insee });
  }
  if (!choix) return { erreur: "commune", message: "Commune non identifiée avec certitude (code postal partagé par plusieurs communes, ou inconnu de l'API Géo)." };
  return { insee: choix.insee, nom: choix.nom, data: await bgAgregats(choix.insee) };
}
// Cache des communes sans les entrées de plus de 7 jours (ou invalides) ; la purge est écrite aussitôt.
async function bgCache() {
  const r = await api.storage.local.get(BG_CACHE_CLE);
  const cache = r[BG_CACHE_CLE] && typeof r[BG_CACHE_CLE] === "object" ? r[BG_CACHE_CLE] : {};
  let purge = false;
  for (const k of Object.keys(cache)) if (!(cache[k] && Date.now() - cache[k].t < BG_CACHE_DUREE)) { delete cache[k]; purge = true; }
  if (purge) await api.storage.local.set({ [BG_CACHE_CLE]: cache });
  return cache;
}
bgCache().catch(() => {}); // à chaque démarrage du service worker
async function bgAgregats(insee) {
  const cache = await bgCache();
  const h = cache[insee];
  if (h && (h.d === null || (h.d && h.d.fx === MK_EXTRAIT_V))) return h.d; // extrait d'une version précédente (sans quartiers) : relu
  const dep = insee.startsWith("97") ? insee.slice(0, 3) : insee.slice(0, 2);
  const data = mkExtrait(await bgFetchJson(`${BG_DATA}${dep}/${insee}.json`));
  // Écriture sérialisée, cache relu juste avant : des requêtes parallèles (badges des pages de résultats) ne s'écrasent pas.
  await bgSerieCache(async () => {
    const c = await bgCache();
    c[insee] = { t: Date.now(), d: data };
    const cles = Object.keys(c).sort((a, b) => c[b].t - c[a].t);
    for (const k of cles.slice(BG_CACHE_MAX)) delete c[k];
    await api.storage.local.set({ [BG_CACHE_CLE]: c });
  });
  return data;
}
let bgFileCache = Promise.resolve();
function bgSerieCache(fn) { const p = bgFileCache.then(fn); bgFileCache = p.catch(() => {}); return p; }
// Réponses de geo.api.gouv.fr (code postal → communes) gardées en mémoire tant que le service worker vit (une heure au plus,
// 200 codes postaux au plus) : une même commune n'est pas redemandée à chaque page de résultats.
const bgGeo = new Map();
async function bgGeoListe(cp) {
  const h = bgGeo.get(cp);
  if (h && Date.now() - h.t < 36e5) return h.p;
  const p = bgFetchJson(`${BG_GEO}?codePostal=${encodeURIComponent(cp)}&fields=nom,code&format=json`);
  bgGeo.set(cp, { t: Date.now(), p });
  p.catch(() => { if (bgGeo.get(cp) && bgGeo.get(cp).p === p) bgGeo.delete(cp); });
  while (bgGeo.size > 200) bgGeo.delete(bgGeo.keys().next().value);
  return p;
}

// Autorisations d'accès obligatoires (Firefox : l'utilisateur peut retirer les autorisations d'hôte).
const BG_ORIGINES = ["https://geo.api.gouv.fr/*", "https://scarlaty.github.io/dpe-finder/*"];
async function bgAutorise() {
  try { return await api.permissions.contains({ origins: BG_ORIGINES }); } catch { return true; }
}

// ---- Quartier IRIS de l'annonce (Géoplateforme de l'IGN, service WFS public, Licence Ouverte 2.0) ----
// Une requête par annonce affichée placée à la rue près (et seulement si la commune a des prix par quartier) : position arrondie à
// 3 décimales (≈ 100 m) → code et nom de l'IRIS qui la contient (aucune géométrie demandée). Réponses gardées en mémoire tant que le
// service worker vit (une heure au plus, 200 positions au plus). Autorisation facultative « iris ».
const BG_IRIS = "https://data.geopf.fr/wfs/ows";
const BG_IRIS_COUCHE = "STATISTICALUNITS.IRIS:contours_iris";
const bgIrisCache = new Map();
function bgIrisUrl(lat, lng) {
  const q = new URLSearchParams({ SERVICE: "WFS", VERSION: "2.0.0", REQUEST: "GetFeature", TYPENAMES: BG_IRIS_COUCHE, outputFormat: "application/json",
    propertyName: "code_insee,code_iris,nom_iris,type_iris", count: "2", CQL_FILTER: `INTERSECTS(geometrie,POINT(${lat} ${lng}))` }); // EPSG:4326 : latitude puis longitude
  return `${BG_IRIS}?${q}`;
}
// Réponse du WFS → { code, nom, insee, t } ou { erreur: "aucun", message } (point hors IRIS, réponse inattendue).
function bgIrisLire(j) {
  const f = j && Array.isArray(j.features) ? j.features.map(x => x && x.properties).filter(p => p && typeof p === "object") : [];
  const codes = [...new Set(f.map(p => String(p.code_iris || "")))];
  if (codes.length !== 1) return { erreur: "aucun", message: codes.length ? "Quartier IRIS ambigu à cette position : comparaison avec la commune." : "Aucun quartier IRIS à cette position : comparaison avec la commune." };
  const p = f[0], code = codes[0], insee = String(p.code_insee || "");
  if (!/^[0-9][0-9AB][0-9]{7}$/.test(code) || !/^[0-9][0-9AB][0-9]{3}$/.test(insee) || !code.startsWith(insee))
    return { erreur: "aucun", message: "Réponse inattendue du service des quartiers IRIS : comparaison avec la commune." };
  return { code, insee, nom: String(p.nom_iris || "").slice(0, 120), t: String(p.type_iris || "").slice(0, 1) };
}
async function bgIris(pos) {
  const ok = v => typeof v === "number" && Number.isFinite(v);
  if (!pos || !ok(pos.lat) || !ok(pos.lng) || Math.abs(pos.lat) > 90 || Math.abs(pos.lng) > 180) return { erreur: "position", message: "Position de l'annonce invalide." };
  if (!(await bgAutoriseOpt("iris"))) return { erreur: "autorisation" };
  const lat = Math.round(pos.lat * 1000) / 1000, lng = Math.round(pos.lng * 1000) / 1000, k = `${lat},${lng}`;
  const h = bgIrisCache.get(k);
  if (h && Date.now() - h.t < 36e5) return h.p;
  const p = bgFetchJson(bgIrisUrl(lat, lng)).then(bgIrisLire);
  bgIrisCache.set(k, { t: Date.now(), p });
  p.catch(() => { if (bgIrisCache.get(k) && bgIrisCache.get(k).p === p) bgIrisCache.delete(k); });
  while (bgIrisCache.size > 200) bgIrisCache.delete(bgIrisCache.keys().next().value);
  try { return await p; } catch { return { erreur: "reseau", message: "Quartier IRIS : service de l'IGN indisponible, comparaison avec la commune." }; }
}

// ---- Lectures partielles (adaptateur dégradé) : compteur local par portail, jamais envoyé ----
const BG_LECTURES = "lecturesPartielles"; // { <site>: { n, der: "AAAA-MM-JJ", cles: [20 dernières clés] } }
async function bgCompterLecture(site, cle) {
  if (!EXT_SITES[site] || typeof cle !== "string") return;
  return bgSerieCache(async () => {
    const r = await api.storage.local.get(BG_LECTURES);
    const o = r[BG_LECTURES] && typeof r[BG_LECTURES] === "object" ? r[BG_LECTURES] : {};
    const s = o[site] && typeof o[site] === "object" ? o[site] : { n: 0, cles: [] };
    const cles = Array.isArray(s.cles) ? s.cles : [];
    if (cles.includes(cle)) return; // même annonce relue : comptée une fois
    o[site] = { n: (Number(s.n) || 0) + 1, der: extJourParis(Date.now()), cles: [...cles, cle].slice(-20) };
    await api.storage.local.set({ [BG_LECTURES]: o });
  });
}

// ---- Écart annonce / vente DVF (core/dvf.js) ----
const BG_CADASTRE = "https://apicarto.ign.fr/api/cadastre/feuille";
const BG_DVF = "https://app.dvf.etalab.gouv.fr/api/mutations3/";
const BG_DVF_ORIGINES = ["https://geo.api.gouv.fr/*", ...BG_OPT.dvf];
async function bgDvfAutorise() {
  try { return await api.permissions.contains({ origins: BG_DVF_ORIGINES }); } catch { return false; }
}
// Recherche de la vente active : case du menu cochée ET autorisations accordées.
async function bgDvfActif() {
  const r = await api.storage.local.get("prefs");
  return !!(r.prefs && r.prefs.dvf === true) && await bgDvfAutorise();
}
const BG_DVF_LOT = "dvfLot";              // { t : début du dernier lot de vérifications }
const BG_DVF_PAUSE = 1500;                // ms entre deux requêtes DVF (jamais en rafale)
const bgPause = ms => new Promise(r => setTimeout(r, ms));
let bgDvfEnCours = null;

// Commune de l'annonce : code INSEE gardé (validé lors de l'affichage du panneau), sinon code postal (+ ville) → geo.api.gouv.fr.
async function bgInseeDe(e) {
  if (e.insee) return e.insee;
  const cp = extCp(e.cp);
  if (!cp) return null;
  let choix = extChoisirCommune([], { cp, ville: e.ville });
  if (!choix) choix = extChoisirCommune(await bgGeoListe(cp), { cp, ville: e.ville });
  return choix ? choix.insee : null;
}
// Recherche pour une entrée : sections cadastrales de la commune à moins de 250 m de la position arrondie (apicarto, une requête),
// puis ventes de ces sections (DVF, quatre requêtes au plus). → { insee, res : { s, n, v } }.
async function bgDvfRecherche(e) {
  // Alsace-Moselle, Mayotte : pas de DVF, aucune requête (préfixe du code postal, puis du code INSEE)
  const cp = extCp(e.cp) || "";
  if (dvfIndisponible(null, cp)) return { insee: null, res: { s: "indisponible", n: 0 } };
  const insee = await bgInseeDe(e);
  if (!insee || dvfIndisponible(null, insee)) return { insee, res: { s: "indisponible", n: 0 } };
  const ll = [e.pos.lat, e.pos.lng];
  const [s, w, n, est] = bboxCadastre(ll, DVF_RAYON);
  const geom = JSON.stringify({ type: "Polygon", coordinates: [[[w, s], [est, s], [est, n], [w, n], [w, s]]] });
  const j = await bgFetchJson(`${BG_CADASTRE}?geom=${encodeURIComponent(geom)}`);
  const sections = sectionsFromFeatures((j && Array.isArray(j.features)) ? j.features : [], ll)
    .filter(x => x.commune === insee && x.dist <= DVF_RAYON && /^[0-9A-Z]{5}$/.test(x.prefix)).slice(0, DVF_SECTIONS_MAX);
  // Lignes de toutes les sections réunies avant toSales : une mutation à cheval sur deux sections est vue en entier (sinon une
  // vente de plusieurs lots pourrait passer pour celle d'un seul logement, au prix global).
  const lignes = [], vues = new Set();
  for (const sec of sections) {
    await bgPause(BG_DVF_PAUSE);
    const d = await bgFetchJson(`${BG_DVF}${encodeURIComponent(sec.commune)}/${encodeURIComponent(sec.prefix)}`);
    for (const x of d && Array.isArray(d.mutations) ? d.mutations : []) {
      if (!x || typeof x !== "object") continue;
      const k = JSON.stringify([x.id_mutation, x.id_parcelle, x.lot1_numero, x.type_local, x.surface_reelle_bati, x.numero_disposition]);
      if (!vues.has(k)) { vues.add(k); lignes.push(x); } // même ligne renvoyée par deux sections : gardée une fois
    }
  }
  const ventes = toSales(lignes).map(v => ({ ...v, commune: insee })); // sections de la commune seulement
  return { insee, res: dvfApparier(e, ventes, insee) };
}
// Lot de vérifications (au plus DVF_PAR_LOT annonces dues, au moins 6 heures après le précédent). Un seul lot à la fois.
function bgDvfLot() {
  if (bgDvfEnCours) return bgDvfEnCours;
  bgDvfEnCours = (async () => {
    const r = await api.storage.local.get(["prefs", BG_DVF_LOT]);
    if (!(r.prefs && r.prefs.dvf === true)) return { fait: 0, raison: "desactive" }; // activation volontaire (case du menu), jamais par défaut
    if (!(await bgDvfAutorise())) return { fait: 0, raison: "autorisation" };
    if (!dvfLotPermis(r[BG_DVF_LOT] && r[BG_DVF_LOT].t)) return { fait: 0, raison: "attente" };
    const etat = await bgSerie(bgCharger);
    const choix = dvfPlanifier(Object.values(etat.annonces)).map(e => JSON.parse(JSON.stringify(e)));
    if (!choix.length) return { fait: 0 };
    await api.storage.local.set({ [BG_DVF_LOT]: { t: Date.now() } });
    // État provisoire « erreur » horodaté pour toutes les annonces du lot AVANT toute requête : si le service worker est arrêté en
    // cours de lot, aucune n'est réinterrogée avant une semaine.
    await bgSerie(async () => {
      const et = await bgCharger();
      let change = false;
      for (const e of choix) change = stDvfEnregistrer(et, e.cle, { s: "erreur", n: 0 }) || change;
      if (change) await bgSauver(et);
    });
    let fait = 0;
    for (const e of choix) {
      const p = await api.storage.local.get("prefs");
      if (!(p.prefs && p.prefs.dvf === true) || !(await bgDvfAutorise())) break; // option décochée ou autorisation retirée pendant le lot
      let x;
      try { x = await bgDvfRecherche(e); } catch { x = { insee: null, res: { s: "erreur", n: 0 } }; } // nouvel essai la semaine suivante
      await bgSerie(async () => {
        const et = await bgCharger();
        let change = stDvfEnregistrer(et, e.cle, x.res);
        if (x.insee) change = stFixerInsee(et, e.cle, x.insee, e.cp) || change;
        if (change) await bgSauver(et);
      });
      fait++;
      await bgPause(BG_DVF_PAUSE);
    }
    return { fait };
  })().finally(() => { bgDvfEnCours = null; });
  return bgDvfEnCours;
}
if (api.runtime.onStartup) api.runtime.onStartup.addListener(() => { bgDvfLot().catch(() => {}); }); // démarrage du navigateur

// ---- Messages ----
function bgReponse(fn) {
  return (msg, sender, repondre) => {
    if (!sender || sender.id !== api.runtime.id) return false; // messages de l'extension seulement
    Promise.resolve().then(() => fn(msg || {}, sender)).then(r => repondre(r), e => repondre({ erreur: String(e && e.message || e) }));
    return true; // réponse asynchrone
  };
}
// Page de l'extension (menu, ou menu ouvert dans un onglet pour l'import sous Firefox).
const bgPopup = sender => typeof sender.url === "string" && sender.url.startsWith(api.runtime.getURL("popup/"));
const bgContenu = sender => !!sender.tab && typeof sender.url === "string" && BG_PORTAILS.test(sender.url);
api.runtime.onMessage.addListener(bgReponse(async (msg, sender) => {
  switch (msg.t) {
    case "vu": {
      if (!bgContenu(sender)) return { erreur: "contexte" };
      const a = msg.annonce || {};
      const dvfActif = await bgDvfActif(); // recherche de la vente DVF activée (textes du panneau)
      if (msg.degrade === true) await bgCompterLecture(a.site, `${a.site}:${a.id}`).catch(() => {});
      return bgSerie(async () => {
        const etat = await bgCharger();
        const { entree } = stEnregistrer(etat, a);
        await bgSauver(etat);
        return { entree, resume: stResume(entree), rapproche: stRapprocher(etat, entree), dvfActif };
      });
    }
    case "marche": {
      if (!bgContenu(sender)) return { erreur: "contexte" };
      if (!(await bgAutorise())) return { erreur: "autorisation", message: "Accès à geo.api.gouv.fr et scarlaty.github.io non autorisé : ouvrez le menu de l'extension pour l'accorder." };
      let r;
      try { r = await bgCommune(msg.annonce || {}); }
      catch (e) { return { erreur: "reseau", message: "Données de la commune indisponibles (réseau)." }; }
      // Code INSEE validé gardé dans l'entrée vue (commune de la recherche de la vente DVF)
      if (r && r.insee && typeof msg.cle === "string") await bgSerie(async () => { const etat = await bgCharger(); if (stFixerInsee(etat, msg.cle, r.insee, extCp((msg.annonce || {}).cp))) await bgSauver(etat); }).catch(() => {});
      return r;
    }
    case "histoListe": { // badges d'une page de résultats : annonces déjà vues (lecture seule, rien n'est enregistré)
      if (!bgContenu(sender)) return { erreur: "contexte" };
      return bgSerie(async () => ({ annonces: stListe(await bgCharger(), Array.isArray(msg.items) ? msg.items : []) }));
    }
    case "dpe": { // DPE officiels probables de l'annonce affichée (autorisation facultative « dpe », bg-dpe.js)
      if (!bgContenu(sender)) return { erreur: "contexte" };
      return bgDpe(msg);
    }
    case "iris": { // quartier IRIS de la position arrondie de l'annonce affichée (autorisation facultative « iris »)
      if (!bgContenu(sender)) return { erreur: "contexte" };
      return bgIris(msg.pos);
    }
    case "autoriser": { // le panneau ne peut pas demander d'autorisation : réglages de l'extension ouverts dans un nouvel onglet
      if (!bgContenu(sender) || !Object.prototype.hasOwnProperty.call(BG_OPT, msg.quoi)) return { erreur: "contexte" };
      await api.tabs.create({ url: api.runtime.getURL(`popup/popup.html?onglet=1&demande=${msg.quoi}`), ...(sender.tab ? { index: sender.tab.index + 1 } : {}) });
      return { ok: true };
    }
    case "ouvrir": {
      if (!extLienAutorise(msg.url)) return { erreur: "lien refusé" };
      await api.tabs.create({ url: msg.url, ...(sender.tab ? { index: sender.tab.index + 1 } : {}) });
      return { ok: true };
    }
    case "prefs": return bgSerieCache(async () => { // sérialisé : le menu et le panneau n'écrasent pas la préférence de l'autre
      const r = await api.storage.local.get("prefs");
      const p = r.prefs && typeof r.prefs === "object" ? r.prefs : {};
      if (msg.set && typeof msg.set === "object" && typeof msg.set.replie === "boolean") { p.replie = msg.set.replie; await api.storage.local.set({ prefs: p }); }
      if (msg.set && typeof msg.set === "object" && typeof msg.set.badges === "boolean") {
        p.badges = msg.set.badges;
        await api.storage.local.set({ prefs: p });
        bgPrevenirBadges(p.badges);
      }
      if (msg.set && typeof msg.set === "object" && typeof msg.set.investir === "boolean") { p.investir = msg.set.investir; await api.storage.local.set({ prefs: p }); } // section « Investir » ouverte
      return { replie: !!p.replie, badges: p.badges !== false, investir: !!p.investir }; // badges des pages de résultats : activés par défaut
    });
    // Section « Investir » du panneau (bg-investir.js) : loyer d'annonce estimé, encadrement des loyers
    case "loyer": case "encadrement": {
      if (!bgContenu(sender)) return { erreur: "contexte" };
      return bgInvestir(msg);
    }
    // Popup seulement
    case "dvf": {
      if (!bgPopup(sender)) return { erreur: "contexte" };
      return bgDvfLot();
    }
    case "dvfPref": {
      if (!bgPopup(sender)) return { erreur: "contexte" };
      return bgSerieCache(async () => { // sérialisé avec « prefs » (panneau replié, badges)
        const r = await api.storage.local.get("prefs");
        const p = r.prefs && typeof r.prefs === "object" ? r.prefs : {};
        if (typeof msg.actif === "boolean") { p.dvf = msg.actif; await api.storage.local.set({ prefs: p }); }
        return { actif: p.dvf === true, autorise: await bgDvfAutorise() }; // désactivée par défaut
      });
    }
    case "lectures": { // compteur local des lectures partielles (menu)
      if (!bgPopup(sender)) return { erreur: "contexte" };
      const r = await api.storage.local.get(BG_LECTURES);
      const o = r[BG_LECTURES] && typeof r[BG_LECTURES] === "object" ? r[BG_LECTURES] : {};
      return { lectures: Object.fromEntries(Object.keys(EXT_SITES).filter(s => o[s] && o[s].n > 0).map(s => [s, { n: Number(o[s].n) || 0, der: String(o[s].der || "") }])) };
    }
    case "liste": case "suppr": case "effacer": case "exporter": case "importer": {
      if (!bgPopup(sender)) return { erreur: "contexte" };
      return bgSerie(async () => {
        const etat = await bgCharger();
        if (msg.t === "liste") {
          return { annonces: Object.values(etat.annonces).sort((a, b) => b.derTs - a.derTs)
            .map(e => ({ ...e, resume: stResume(e), libelle: extLibelle(e) })), max: ST_MAX };
        }
        if (msg.t === "suppr") { delete etat.annonces[String(msg.cle)]; await bgSauver(etat); return { ok: true }; }
        if (msg.t === "effacer") { await bgSauver(stEtatVide()); await api.storage.local.remove([BG_CACHE_CLE, BG_LECTURES]); await bgiEffacer(); await bgdEffacer(); bgIrisCache.clear(); return { ok: true }; }
        if (msg.t === "exporter") return { donnees: stExporter(etat) };
        const r = stImporter(etat, msg.donnees);
        await bgSauver(r.etat);
        return { ajoutees: r.ajoutees, fusionnees: r.fusionnees, rejetees: r.rejetees };
      });
    }
  }
  return { erreur: "message inconnu" };
}));

// Option « badges » modifiée dans le menu : les onglets des portails ouverts l'appliquent sans rechargement (les autorisations
// d'hôte suffisent pour filtrer par URL ; aucune donnée d'historique n'est transmise).
function bgPrevenirBadges(badges) {
  Promise.resolve(api.tabs.query({ url: ["https://www.leboncoin.fr/*", "https://www.seloger.com/*"] })).then(onglets => {
    for (const o of onglets || []) Promise.resolve(api.tabs.sendMessage(o.id, { t: "prefs", badges })).catch(() => {});
  }).catch(() => {});
}

// Autorisation facultative accordée ou retirée (menu de l'extension, ou réglages du navigateur) : les onglets des portails reprennent
// ce qui en dépend (quartier IRIS, section « Investir ») sans rechargement. Retrait des hôtes de la recherche de la vente : la case du
// menu est décochée (une nouvelle autorisation ne la réactive pas en silence).
function bgPrevenirAutorisations() {
  Promise.resolve(api.tabs.query({ url: ["https://www.leboncoin.fr/*", "https://www.seloger.com/*", "https://www.pap.fr/*"] })).then(onglets => {
    for (const o of onglets || []) Promise.resolve(api.tabs.sendMessage(o.id, { t: "autorisations" })).catch(() => {});
  }).catch(() => {});
}
if (api.permissions && api.permissions.onAdded) api.permissions.onAdded.addListener(() => bgPrevenirAutorisations());
// Mise à jour depuis une version où ces hôtes étaient obligatoires (< 0.10.0) : le navigateur garde les autorisations déjà accordées ;
// elles sont retirées (aucun geste requis pour retirer), pour que chaque fonction facultative ne s'active que cochée dans le menu.
function bgVersionAvant(v, ref) {
  const a = String(v || "0").split(".").map(Number), b = ref.split(".").map(Number);
  for (let i = 0; i < Math.max(a.length, b.length); i++) { const x = a[i] || 0, y = b[i] || 0; if (x !== y) return x < y; }
  return false;
}
async function bgMiseAJour(details) {
  if (!details || details.reason !== "update" || !bgVersionAvant(details.previousVersion, "0.10.0")) return;
  try { await api.permissions.remove({ origins: BG_OPTIONNELLES }); } catch { /* déjà retirées */ }
}
if (api.runtime.onInstalled) api.runtime.onInstalled.addListener(d => { bgMiseAJour(d).catch(() => {}); });
if (api.permissions && api.permissions.onRemoved) api.permissions.onRemoved.addListener(p => {
  const retirees = (p && Array.isArray(p.origins)) ? p.origins : [];
  if (retirees.some(o => BG_OPT.dvf.includes(o))) bgSerieCache(async () => {
    const r = await api.storage.local.get("prefs");
    const pr = r.prefs && typeof r.prefs === "object" ? r.prefs : {};
    if (pr.dvf === true) { pr.dvf = false; await api.storage.local.set({ prefs: pr }); }
  }).catch(() => {});
  // DPE probables désactivés : leur cache (critères des annonces consultées) est effacé
  if (retirees.some(o => BG_OPT.dpe.includes(o))) bgdEffacer().catch(() => {});
  bgPrevenirAutorisations();
});

// Navigation interne d'un portail : l'URL change sans rechargement ; on prévient le script de contenu de l'onglet.
// (Sans autorisation « tabs » : changeInfo.url n'est fourni que pour les onglets des sites autorisés, filtrés ici aussi.)
api.tabs.onUpdated.addListener((tabId, changeInfo) => {
  if (!changeInfo || typeof changeInfo.url !== "string" || !BG_PORTAILS.test(changeInfo.url)) return;
  Promise.resolve(api.tabs.sendMessage(tabId, { t: "url", url: changeInfo.url })).catch(() => { /* script de contenu absent */ });
});
