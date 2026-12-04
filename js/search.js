// Champs nécessaires au recalcul 2026 (ajoutés à FIELDS à l'exécution si core.js ne les contient pas).
const SEARCH_SELECT = [...new Set([...FIELDS, "conso_5_usages_par_m2_ef", "date_derniere_modification_dpe", "classe_altitude", "zone_climatique"])];

// num() de core.js ne gère pas la virgule décimale (« 123,5 » dans un hash) : rulesNum la normalise (et renvoie null si NaN).
const numFr = v => rulesNum(v);

// Coefficient électricité 2,3 → 1,9 : l'API publie l'EP recalculée ; l'annonce peut afficher l'ancienne valeur (≥ EP actuelle,
// jusqu'à 2,3/1,9 fois). Plage de requête : [(conso − tol − 0,5) × 1,9/2,3 ; conso + tol + 0,5], filtrée ensuite par rowMatchesForm.
function consoRange(conso, tol) {
  const t = Math.abs(tol ?? 0);
  return [Math.floor((conso - t - 0.5) * 1.9 / 2.3), Math.round((conso + t + 0.5) * 100) / 100];
}
// Faut-il filtrer côté client les lignes renvoyées par l'API ?
const needsClientFilter = d => !d.numero && (numFr(d.conso) != null || !!d.etiq);

const SRCH_MSG_LOC = "Localisation : choisissez une commune dans la liste, ou saisissez des codes postaux à 5 chiffres ou un numéro de département.";
const SRCH_MSG_VIDE = "Renseignez au moins une localisation (commune, code postal, département ou adresse) ou un numéro de DPE.";
function buildParams(d) {
  const p = new URLSearchParams({ size: MAX, select: SEARCH_SELECT.join(","), sort: "-date_etablissement_dpe" });
  // Champs optionnels : une recherche enregistrée (favCleanSearch) n'a que les champs non vides → undefined, jamais "".
  const has = v => v != null && v !== "";
  if (has(d.numero)) { p.set("numero_dpe_eq", String(d.numero).trim().toUpperCase()); return p; }

  // Adresse + rayon (P0.4) : filtre géographique de l'API (data-fair geo_distance=lon,lat,rayon en mètres), cumulable avec loc.
  const geo = srchGeoParam(d);
  if (geo) p.set("geo_distance", geo);
  const loc = String(d.loc ?? "").split(/[,;\s]+/).filter(Boolean);
  if (!loc.length && !geo) throw new Error("Indiquez une commune, un code postal, un département ou une adresse.");
  if (!loc.length) { /* adresse + rayon seule */ }
  else if (loc.every(x => /^\d{5}$/.test(x))) p.set("code_postal_ban_in", loc.join(","));
  else if (loc.length === 1 && /^(\d{2,3}|2[AB])$/i.test(loc[0])) p.set("code_departement_ban_eq", loc[0].toUpperCase());
  else throw new Error(SRCH_MSG_LOC);

  const range = (field, v, tol) => {
    if (v == null) return;
    const t = Math.abs(tol ?? 0);
    p.set(field + "_gte", v - t); p.set(field + "_lte", v + t);
  };
  if (numFr(d.conso) != null) {
    const [lo, hi] = consoRange(numFr(d.conso), numFr(d.consoTol));
    p.set("conso_5_usages_par_m2_ep_gte", lo); p.set("conso_5_usages_par_m2_ep_lte", hi);
  } else { // annonce « énergie D, GES E » sans consommation chiffrée : D = classe de consommation (consoClasseAnnonce, js/rules.js)
    const cc = consoClasseAnnonce(d);
    if (cc) { if (cc.gte != null) p.set("conso_5_usages_par_m2_ep_gte", cc.gte); p.set("conso_5_usages_par_m2_ep_lte", cc.lte); }
  }
  range("emission_ges_5_usages_par_m2", numFr(d.ges), numFr(d.gesTol));
  range("surface_habitable_logement", numFr(d.surf), numFr(d.surfTol));
  if (has(d.etiq)) { // l'étiquette actuelle peut être jusqu'à 2 classes meilleures que celle de l'annonce (avant recalcul 2026)
    // Énergie meilleure que GES (annonce incohérente) : étiquette = classe GES, que le recalcul 2026 ne change pas → pas d'élargissement.
    const inc = etiquettesIncoherentes(d.etiq, d.etiqGes);
    const i = RULES_LETTRES.indexOf(String(inc ? inc.etiq : d.etiq).toUpperCase());
    if (i >= 0) p.set("etiquette_dpe_in", RULES_LETTRES.slice(inc ? i : Math.max(0, i - 2), i + 1).split("").join(","));
  }
  if (has(d.etiqGes)) p.set("etiquette_ges_eq", String(d.etiqGes).trim().toUpperCase());
  if (has(d.type)) p.set("type_batiment_eq", d.type);
  if (has(d.etage)) p.set("numero_etage_appartement_eq", d.etage);
  if (has(d.anMin)) p.set("annee_construction_gte", d.anMin);
  if (has(d.anMax)) p.set("annee_construction_lte", d.anMax);
  if (has(d.coutMin)) p.set("cout_total_5_usages_gte", d.coutMin);
  if (has(d.coutMax)) p.set("cout_total_5_usages_lte", d.coutMax);
  if (has(d.dateMin)) p.set("date_etablissement_dpe_gte", d.dateMin);
  if (has(d.dateMax)) p.set("date_etablissement_dpe_lte", d.dateMax);
  return p;
}

// === Localisation souple (P0.4) : commune (geo.api.gouv.fr) → codes postaux ; adresse (géocodeur IGN) + rayon → geo_distance.
// Fonctions pures (testées dans tests/search-api.test.js). Le hash reste compatible : loc garde des codes postaux ou un
// département ; l'adresse ajoute adr, lat, lon et rayon (ignorés tant que lat/lon ne sont pas valides).
// (Pas de ligne de tirets ici : tests/recalcul2026.test.js extrait le haut du fichier jusqu'à la première.)
const SRCH_RAYONS = [100, 200, 300, 500, 1000, 2000]; // rayons proposés (m)
const SRCH_RAYON_DEF = 300;
const SRCH_COMMUNES = "https://geo.api.gouv.fr/communes";
const SRCH_GEO_KEYS = ["adr", "lat", "lon", "rayon"];
// Coordonnée WGS84 (|v| ≤ max) arrondie à 6 décimales (~10 cm), ou null.
const srchCoord = (v, max) => { const n = numFr(v); return n != null && Math.abs(n) <= max ? Math.round(n * 1e6) / 1e6 : null; };
// Critères normalisés : avec lat et lon valides, adr (200 car.), lat, lon et rayon (hors liste → 300 m) ; sinon ces 4 champs sont retirés.
function srchGeoClean(d) {
  const out = { ...(d || {}) };
  for (const k of SRCH_GEO_KEYS) delete out[k];
  const lat = srchCoord(d && d.lat, 90), lon = srchCoord(d && d.lon, 180);
  if (lat == null || lon == null) return out;
  const adr = String((d && d.adr) ?? "").trim().slice(0, 200), r = Number(d && d.rayon);
  if (adr) out.adr = adr;
  Object.assign(out, { lat: String(lat), lon: String(lon), rayon: String(SRCH_RAYONS.includes(r) ? r : SRCH_RAYON_DEF) });
  return out;
}
// Valeur du paramètre ADEME geo_distance (« lon,lat,rayon ») ou null.
function srchGeoParam(d) {
  const g = srchGeoClean(d);
  return g.lat ? `${g.lon},${g.lat},${g.rayon}` : null;
}
// Dernier élément de la saisie de localisation (après la dernière virgule ou le dernier point-virgule) : { head, token }.
function srchLocSplit(v) {
  const s = String(v ?? ""), i = Math.max(s.lastIndexOf(","), s.lastIndexOf(";"));
  return { head: i >= 0 ? s.slice(0, i + 1) : "", token: s.slice(i + 1).trim() };
}
// Éléments de la saisie de localisation (séparés par virgules ou points-virgules), sans vide.
const srchLocTokens = v => String(v ?? "").split(/[,;]+/).map(x => x.trim()).filter(Boolean);
// Un élément contenant au moins deux lettres est un nom de commune à chercher (« 2A » reste un département).
const srchWantsCommune = t => /\p{L}.*\p{L}/u.test(String(t ?? ""));
const srchCommunesUrl = q => `${SRCH_COMMUNES}?nom=${encodeURIComponent(String(q).trim())}&fields=nom,code,codesPostaux,centre&boost=population&limit=8`;
// Réponse de geo.api.gouv.fr/communes → [{ nom, code, codesPostaux }] (codes à 5 chiffres, triés, sans doublon ; communes sans code écartées).
function srchCommunes(json) {
  return (Array.isArray(json) ? json : []).map(c => {
    const cps = c && Array.isArray(c.codesPostaux) ? [...new Set(c.codesPostaux.map(String).filter(x => /^\d{5}$/.test(x)))].sort() : [];
    return c && typeof c.nom === "string" && cps.length ? { nom: c.nom, code: String(c.code || ""), codesPostaux: cps } : null;
  }).filter(Boolean);
}
// Libellé d'une suggestion : « Villeurbanne (69100) », « Lyon (69001 à 69009, 9 codes postaux) ».
function srchCommuneLabel(c) {
  const cp = c.codesPostaux;
  return `${c.nom} (${cp.length > 3 ? `${cp[0]} à ${cp[cp.length - 1]}, ${cp.length} codes postaux` : cp.join(", ")})`;
}
// Remplace le dernier élément de la saisie par les codes postaux de la commune, sans doublon avec ceux déjà saisis.
function srchApplyCommune(v, c) {
  const all = srchLocSplit(v).head.split(/[,;]+/).map(x => x.trim()).filter(Boolean);
  for (const cp of c.codesPostaux) if (!all.includes(cp)) all.push(cp);
  return all.join(", ");
}
// Libellé lisible d'une recherche autour d'une adresse : « 12 rue X, Lyon · 300 m » (null sans coordonnées).
function srchGeoLabel(d) {
  const g = srchGeoClean(d);
  return g.lat ? `${g.adr || "point " + g.lat + ", " + g.lon} · ${g.rayon} m` : null;
}

// Erreurs de saisie du formulaire de recherche : [{ champ (id du champ), message }], dans l'ordre de l'écran. d : valeurs brutes du formulaire
// (l'adresse saisie compte même sans coordonnées : elle est géocodée à la validation). resolu : les noms de commune ont déjà été remplacés
// par leurs codes postaux, la forme de la localisation est alors contrôlée comme le fait buildParams. Un numéro de DPE suffit seul.
function srchErreurs(d, { resolu = false } = {}) {
  d = d || {};
  if (String(d.numero ?? "").trim()) return [];
  const loc = String(d.loc ?? "").split(/[,;\s]+/).filter(Boolean);
  const adr = !!String(d.adr ?? "").trim() || !!srchGeoParam(d);
  if (!loc.length) return adr ? [] : [{ champ: "f-loc", message: SRCH_MSG_VIDE }];
  if (!resolu) return [];
  const ok = loc.every(x => /^\d{5}$/.test(x)) || (loc.length === 1 && /^(\d{2,3}|2[AB])$/i.test(loc[0]));
  return ok ? [] : [{ champ: "f-loc", message: SRCH_MSG_LOC }];
}

// ---------------------------------------------------------------------------
// Formulaire : champs, mode simple / expert, remplissage depuis une annonce
// ---------------------------------------------------------------------------
const form = $("#f");
const MODE_KEY = "dpe-finder-mode";
const ADV_KEYS = ["numero", "etiq", "etiqGes", "coutMin", "coutMax", "etage", "anMin", "anMax", "dateMin", "dateMax"];
const TOL_KEYS = ["consoTol", "gesTol", "surfTol"];
const FIELD_LABELS = { numero:"n° de DPE", loc:"localisation", conso:"consommation", ges:"GES", surf:"surface", type:"type de bien",
  etiq:"étiquette DPE", etiqGes:"étiquette GES", coutMin:"coût min", coutMax:"coût max", anMin:"année min", anMax:"année max" };
const EXAMPLE = { loc:"69003", conso:"531", ges:"21", surf:"32.5", type:"appartement" }; // 1 DPE réel (Lyon 3e), vérifié sur l'API

// Champs adresse + rayon normalisés (retirés sans coordonnées) : le hash d'une recherche sans adresse ne change pas.
const formData = () => srchGeoClean(Object.fromEntries(new FormData(form)));

function fillForm(values) {
  formEffacerErreurs(form); // remplissage programmatique : erreurs de la saisie précédente périmées
  const annonce = $("#annonce").value;
  form.reset();
  $("#annonce").value = annonce;
  for (const [k, v] of Object.entries(values)) if (form.elements[k] && v != null) form.elements[k].value = v;
  syncMode();
  srchSyncGeo();
  srchVerifGes();
}
// Bloc « autour d'une adresse » : ouvert dès qu'une adresse est saisie ou retenue.
function srchSyncGeo() {
  const box = $("#f-geo");
  if (box && (form.elements.adr.value.trim() || form.elements.lat.value)) box.open = true;
}

function advancedActive() {
  const d = formData();
  return ADV_KEYS.some(k => d[k]) || TOL_KEYS.some(k => d[k] !== form.elements[k].defaultValue);
}
let prefMode = "simple"; // préférence de l'utilisateur ; le mode affiché peut être forcé par l'URL
function setMode(mode, persist = true, forced = false) {
  if (!forced) prefMode = mode;
  document.body.dataset.mode = mode;
  $$(".seg").forEach(b => b.setAttribute("aria-pressed", String(b.dataset.mode === mode)));
  if (persist) try { localStorage.setItem(MODE_KEY, mode); } catch {}
  $("#advNote").hidden = !(mode === "simple" && advancedActive());
}
// Un critère avancé renseigné (URL, annonce) force l'affichage expert, sans changer la préférence mémorisée.
const syncMode = () => advancedActive() ? setMode("expert", false, true) : setMode(prefMode, false);

function initMode() {
  let m = "simple";
  try { m = localStorage.getItem(MODE_KEY) === "expert" ? "expert" : "simple"; } catch {}
  setMode(m, false);
  $$(".seg").forEach(b => b.addEventListener("click", () => setMode(b.dataset.mode)));
}

function highlight(el) {
  el.classList.add("filled");
  setTimeout(() => el.classList.remove("filled"), 2500);
}
function fillFromAnnonce() {
  const text = $("#annonce").value.trim(), msg = $("#annonceMsg");
  if (!text) { msg.textContent = "Collez d'abord le texte de l'annonce."; return 0; }
  const { values, found } = parseAnnonce(text);
  const keys = found.filter(k => form.elements[k]);
  // Repartir de zéro : les critères d'une annonce précédente ne doivent pas rester appliqués.
  formEffacerErreurs(form);
  const oldLoc = form.elements.loc.value, keepLoc = !keys.includes("loc") && oldLoc;
  for (const k of ["conso", "ges", "surf", "loc", "type", "etiq", "etiqGes", "coutMin", "coutMax", "numero", "anMin", "anMax", "adr", "lat", "lon"])
    if (form.elements[k]) form.elements[k].value = "";
  for (const k of TOL_KEYS) form.elements[k].value = form.elements[k].defaultValue;
  if (form.elements.rayon) form.elements.rayon.value = String(SRCH_RAYON_DEF); // adresse + rayon d'une recherche précédente : retirés aussi
  if (keepLoc) form.elements.loc.value = oldLoc;
  keys.forEach(k => { form.elements[k].value = values[k]; highlight(form.elements[k]); });
  syncMode();
  srchVerifGes();
  const s = keys.length > 1 ? "s" : "";
  // Accueil (js/accueil.js) : formulaire masqué, la suite est le bouton « Retrouver le DPE » plutôt que la vérification des champs.
  const suite = document.body.dataset.accueil === "1" ? " : lancez « Retrouver le DPE »." : " — vérifiez.";
  msg.textContent = keys.length
    ? `${keys.length} champ${s} détecté${s} : ${keys.map(k => FIELD_LABELS[k] || k).join(", ")}${suite}${keepLoc ? ` Localisation conservée (${oldLoc}) : l'annonce n'en indique pas.` : ""}`
    : "Aucune information reconnue dans ce texte. Saisissez les valeurs à la main.";
  return keys.length; // nombre de champs remplis (bouton « Retrouver le DPE » de l'accueil)
}

// ---------------------------------------------------------------------------
// État de la recherche et requêtes
// ---------------------------------------------------------------------------
const S = { d:null, rows:[], total:0, next:null, dropped:0, filtered:false, listHash:null, note:"", sort:{ key:"conf", dir:-1 }, sel:null, best:null, token:0, dScore:null, attente:false, ecartesN:0 };

async function fetchJson(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`API ADEME : HTTP ${res.status}`);
  return res.json();
}
function setStatus(text, actions = []) {
  $("#status").textContent = text;
  const box = $("#actions"); box.innerHTML = "";
  for (const [label, fn] of actions) {
    const b = document.createElement("button");
    b.type = "button"; b.className = "sec"; b.textContent = label; b.addEventListener("click", fn);
    box.appendChild(b);
  }
}
// nouvelle : la requête remplace la liste affichée (recherche, élargissement) → état « recherche en cours » (srchAttente) ; busy(false)
// le lève toujours. Résolution d'adresse ou de commune (srchResolve) : déjà une nouvelle recherche. « Charger plus » : même recherche,
// liste laissée telle quelle.
const busy = (on, nouvelle = false) => { $("#go").disabled = on; if (!on || nouvelle) srchAttente(on); };
const busyNow = () => $("#go").disabled;

// Données dérivées (score, confiance, location, validité) calculées une fois par ligne.
// d : formulaire d'origine saisi par l'utilisateur (pas le formulaire élargi), pour que étiquette/coût comptent.
function prep(rows, d) {
  const n = countCriteria(d);
  for (const r of rows) {
    r._s = scoreDpe(r, d);
    r._conf = confidence(r._s, n);
    r._small = smallSurfaceNotice(r);
    r._loc = rentalStatus(r.etiquette_dpe, r.code_departement_ban);
    r._val = dpeValidity(r);
    r._via = matchInfo(r, d).via;
    r._avant = r._via === "avant2026" ? avant2026(r) : null;
  }
}
// Meilleure correspondance de lignes préparées par prep (_s, _conf) : numéro du DPE au score le plus haut, s'il est seul à ce score
// et de confiance « probable » ou « très probable » ; sinon null. Fonction pure, recopiée dans l'extension (lib/recherche.js).
function srchMeilleur(rows) {
  const top = rows.reduce((b, r) => (r._s ?? -1) > (b?._s ?? -1) ? r : b, null);
  const sc = rows.map(r => r._s ?? -1).sort((a, b) => b - a);
  const unique = sc.length < 2 || sc[0] > sc[1];
  return top && unique && ["probable", "tres-probable"].includes(top._conf.level) ? top.numero_dpe : null;
}
function pickBest() { S.best = srchMeilleur(S.rows); }

// Mention « valeur de l'annonce = avant recalcul 2026 » quand le match vient de l'ancienne valeur (html ; "" sinon).
function avantNote(r) {
  const a = r._avant; if (!a) return "";
  return `valeur de l'annonce = avant recalcul 2026 (${a.ep} kWh/m²/an${a.etiq ? ", classe " + a.etiq : ""})`;
}

// Lit une page de l'API, filtre côté client (conso / étiquette d'avant 2026) et enchaîne les pages tant que la
// sélection retenue est maigre (≤ 6 pages). Retourne { results, total (API), next, dropped }, ou null si périmée.
const MIN_KEPT = 20, MAX_PAGES = 6;
async function fetchRows(url, d, token) {
  const filt = needsClientFilter(d), kept = [];
  let total = 0, next = null, dropped = 0;
  for (let page = 0; page < MAX_PAGES; page++) {
    const j = await fetchJson(url);
    if (token !== S.token) return null;
    total = j.total;
    for (const r of j.results) (filt && !rowMatchesForm(r, d) ? dropped++ : kept.push(r));
    next = j.results.length ? j.next || null : null;
    if (!filt || !next || kept.length >= MIN_KEPT) break;
    url = next;
  }
  return { results: kept, total, next, dropped };
}

function loadResults(j, d, listHash, note = "", dScore = d) {
  Object.assign(S, { d, dScore, rows:j.results, total:j.total, next:j.next, dropped:j.dropped, filtered:needsClientFilter(d),
    listHash, note, sel:null });
  prep(S.rows, dScore);
  pickBest();
  closeDetail(false);
  renderAll(true);
  if (typeof favSearchViewed === "function") favSearchViewed(listHash); // recherche enregistrée consultée : compteur remis à zéro
}

const widenNote = step => wideningNote(step); // js/rules.js

// opts : { dScore, note } — critères d'origine pour le score et message d'élargissement (rechargement d'une recherche élargie).
async function runSearch(d, listHash, opts = {}) {
  const token = ++S.token;
  let params;
  try { params = buildParams(d); } catch (err) { srchVider(); busy(false); setStatus("Recherche impossible : corrigez la localisation."); formErreurs(form, [{ champ: "f-loc", message: err.message }], { resume: "f-resume", focus: false }); return; } // ++S.token ci-dessus : une requête en vol est périmée
  busy(true, true); setStatus("Recherche en cours…");
  try {
    const j = await fetchRows(`${API}?${params}`, d, token);
    if (j && token === S.token) loadResults(j, d, listHash, opts.note || "", opts.dScore || d);
  } catch (err) {
    // Échec : la liste précédente est retirée (elle laisserait croire à des résultats de cette recherche).
    if (token === S.token) { srchVider(); setStatus("Erreur : " + err.message, [["Réessayer", () => runSearch(d, listHash, opts)]]); }
  } finally { if (token === S.token) busy(false); }
}

async function widen() {
  const dScore = S.dScore || S.d, plan = wideningPlan(dScore), token = ++S.token;
  busy(true, true);
  try {
    for (const [i, step] of plan.entries()) {
      setStatus(`Élargissement… étape ${i + 1}/${plan.length} : ${step.desc}`);
      const j = await fetchRows(`${API}?${buildParams(step.d)}`, step.d, token);
      if (!j) return;
      if (!j.results.length && !j.next) continue;
      const hash = Router.hashFor(dScore, { elargi: i + 1 }); // critères d'origine + étape : un rechargement score sur l'origine
      fillForm(step.d);
      history.replaceState(null, "", hash);
      loadResults(j, step.d, hash, widenNote(step), dScore);
      return;
    }
    setStatus("Aucun résultat, même après élargissement maximal. Vérifiez la localisation ou retirez des critères.");
  } catch (err) {
    if (token === S.token) setStatus("Erreur : " + err.message, [["Réessayer", widen]]);
  } finally { if (token === S.token) busy(false); }
}

async function loadMore() {
  const token = ++S.token;
  busy(true); setStatus("Chargement de résultats supplémentaires…");
  try {
    const j = await fetchRows(S.next, S.d, token);
    if (!j) return;
    prep(j.results, S.dScore || S.d);
    S.rows = S.rows.concat(j.results);
    S.next = j.next; S.dropped += j.dropped;
    pickBest();
    renderAll(false);
  } catch (err) {
    if (token === S.token) setStatus("Erreur : " + err.message, [["Réessayer", loadMore]]);
  } finally { if (token === S.token) busy(false); }
}

// ---------------------------------------------------------------------------
// Rendu : colonnes (en-têtes triables, cartes sur mobile), carte, statut
// ---------------------------------------------------------------------------
const rowLL = r => {
  if (!(r.coordonnee_cartographique_x_ban && r.coordonnee_cartographique_y_ban)) return null;
  const [lon, lat] = proj4("EPSG:2154", "EPSG:4326", [r.coordonnee_cartographique_x_ban, r.coordonnee_cartographique_y_ban]);
  return [lat, lon];
};
// Complément d'adresse nettoyé (références de dossier et saisies vides écartées : complementParts, js/rules.js).
const complOf = r => complementParts(r).map(x => x.v).join(" · ");

const LOC_SHORT = { interdit:"Interdit", bientot:"Bientôt", ok:"Autorisé", inconnu:"?" };
const LOC_COLOR = { interdit:"red", bientot:"orange", ok:"green", inconnu:"grey" };
const LOC_RANK = { interdit:0, bientot:1, ok:2, inconnu:3 };
const locBadge = (r, full) => {
  const l = r._loc, c = LOC_COLOR[l.level] || "grey";
  return full ? `<div class="note ${c}"><b>${esc(l.label)}</b>${l.detail ? ` — ${esc(l.detail)}` : ""}</div>`
    : `<span class="bdg ${c}" title="${esc(l.label)}${l.detail ? " — " + esc(l.detail) : ""}">${LOC_SHORT[l.level] || "?"}<span class="sr"> : ${esc(l.label)}</span></span>`;
};
const smallBadge = (r, full) => {
  const n = r._small; if (!n) return "";
  return full ? `<div class="note orange"><b>${esc(n.label)}</b>${n.detail ? ` — ${esc(n.detail)}` : ""}</div>`
    : `<span class="bdg orange" title="${esc(n.label)}${n.detail ? " — " + esc(n.detail) : ""}">Révisable<span class="sr"> : ${esc(n.label)}</span></span>`;
};
const valBadge = (r, full) => {
  const v = r._val, c = v.valid === true ? "green" : v.valid === false ? "red" : "grey";
  return full ? `<div class="note ${c}"><b>${esc(v.label)}</b></div>`
    : `<span class="bdg ${c}" title="${esc(v.label)}">${v.valid === true ? "Valide" : v.valid === false ? "Expiré" : "?"}<span class="sr"> : ${esc(v.label)}</span></span>`;
};
const CONF_CLASS = { "tres-probable":"green", probable:"blue", faible:"orange" };
const confBadge = r => r._conf.level
  ? `<span class="bdg ${CONF_CLASS[r._conf.level]}" title="Score ${r._s}/100">${esc(r._conf.label)}<span class="sr"> (score ${r._s} sur 100)</span></span>`
  : `<span class="hint" title="Aucune valeur saisie à comparer">–</span>`;

// Année numérique de construction : année exacte, sinon 1re année de la période (« avant 1948 » → 1947).
function builtYear(r) {
  if (r.annee_construction) return Number(r.annee_construction) || null;
  const p = String(r.periode_construction || "");
  const y = p.match(/\d{4}/);
  if (!y) return null;
  return /avant/i.test(p) ? Number(y[0]) - 1 : Number(y[0]);
}
// Lien du DPE officiel (observatoire ADEME) : même adresse dans le tableau, le bloc « meilleure correspondance » et l'export CSV (RESULT_CSV).
const urlDpeOfficiel = r => "https://observatoire-dpe-audit.ademe.fr/afficher-dpe/" + encodeURIComponent(r.numero_dpe);
// Mini-échelle A → G (décorative : la classe est donnée en texte à côté), classe du DPE marquée. Affichée sur mobile (css/resultats.css).
const miniEchelle = e => `<span class="mini-echelle" aria-hidden="true">${RULES_LETTRES.split("").map(x => `<i class="${x}${x === e ? " on" : ""}"></i>`).join("")}</span>`;
// Colonnes du tableau. hc : libellé court de l'en-tête (une seule ligne), h restant le nom complet (lecteurs d'écran, tri sur mobile,
// libellés data-label des cartes mobiles). Les éléments .m (unité, mini-échelle, classe GES, lien « Fiche ») ne s'affichent que sur
// mobile, où chaque ligne devient une carte ; ceux qui portent du texte sont masqués par display:none ailleurs (pas de double lecture).
const COLS = [
  { k:"conf", h:"Confiance", get:r => r._s, cell:confBadge },
  { k:"adr", h:"Adresse", get:r => r.adresse_ban || "",
    cell:r => `${esc(r.adresse_ban)}${r.numero_dpe === S.best ? ` <span class="bdg best">Meilleure correspondance</span>` : ""}<br><span class="hint">${esc([r.type_batiment, r.numero_dpe, complOf(r),
      Number.isFinite(r._geo_distance) ? `à ${Math.round(r._geo_distance)} m` : ""].filter(Boolean).join(" · "))}</span>` },
  { k:"surf", h:"Surface", get:r => r.surface_habitable_logement, cell:r => r.surface_habitable_logement != null && r.surface_habitable_logement !== "" && Number.isFinite(Number(r.surface_habitable_logement)) ? `${esc(r.surface_habitable_logement)} m²` : `<span class="hint" title="Surface non renseignée">–</span>` },
  { k:"dpe", h:"DPE / GES", hc:"DPE·GES", get:r => r.etiquette_dpe || null,
    cell:r => `<span class="dpe-e"><span class="sr">Étiquette énergie </span>${lbl(r.etiquette_dpe) || "–"}</span><span class="dpe-g"><span class="sr">, étiquette GES </span>${lbl(r.etiquette_ges) || "–"}</span>` },
  { k:"conso", h:"Conso", get:r => r.conso_5_usages_par_m2_ep,
    cell:r => `<span class="conso-v">${r.conso_5_usages_par_m2_ep ?? ""}<span class="m unite"> kWh/m²/an</span></span>${miniEchelle(String(r.etiquette_dpe || "").toUpperCase())}${r._avant ? `<br><span class="hint">${esc(avantNote(r))}</span>` : ""}` },
  { k:"ges", h:"GES", get:r => r.emission_ges_5_usages_par_m2,
    cell:r => `${r.etiquette_ges ? `<span class="m ges-cl">${lbl(r.etiquette_ges)} </span>` : ""}${r.emission_ges_5_usages_par_m2 ?? ""}<span class="m unite"> kg CO₂/m²/an</span>` },
  // Location, Validité : pastille courte dans le tableau (libellé complet en title et pour les lecteurs d'écran) ; dans les cartes, la
  // pastille au libellé complet du bloc « Meilleure correspondance » (vrdPilLoc, vrdPilVal) la remplace (css/resultats.css).
  { k:"loc", h:"Location", get:r => LOC_RANK[r._loc.level],
    cell:r => `<span class="pil-court">${locBadge(r, false)}</span>${vrdPilLoc(r, "m")}` + (r._small ? " " + smallBadge(r, false) : "") },
  { k:"val", h:"Validité", get:r => r._val.until?.getTime() ?? null, cell:r => `<span class="pil-court">${valBadge(r, false)}</span>${vrdPilVal(r, "m")}` },
  { k:"an", h:"Construit", get:builtYear, cell:r => esc(r.annee_construction || r.periode_construction) },
  { k:"date", h:"Établi le", get:r => r.date_etablissement_dpe || null, cell:r => fmtDate(r.date_etablissement_dpe) },
  { k:"fav", h:"Favori", cell:r => favBtnHtml(r) },
  { k:"liens", h:"Liens", cell:r => { const ctx = `<span class="sr"> : ${esc(r.adresse_ban || r.numero_dpe)}</span>`; // libellés identiques d'une ligne à l'autre : adresse pour les lecteurs d'écran
    return `<span class="liens"><a class="lien m lien-fiche" href="${esc(Router.ficheHash(r.numero_dpe))}">Fiche${ctx}</a><a class="lien" target="_blank" rel="noopener" href="${urlDpeOfficiel(r)}"><span class="lien-ic" aria-hidden="true">↗</span>DPE<span class="m"> officiel</span>${ctx}<span class="sr"> (nouvel onglet)</span></a><a class="lien" target="_blank" rel="noopener" href="https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(r.adresse_ban || "")}"><span class="lien-ic" aria-hidden="true">↗</span>Carte${ctx}<span class="sr"> (nouvel onglet)</span></a></span>`; } },
];

function buildHead() {
  $("#res thead tr").innerHTML = COLS.map(c => {
    const t = c.hc ? `<span aria-hidden="true">${c.hc}</span><span class="sr">${c.h}</span>` : c.h;
    return c.get
      ? `<th scope="col" data-k="${c.k}" aria-sort="none"><button type="button" class="sortbtn">${t}<span class="arr" aria-hidden="true"></span></button></th>`
      : `<th scope="col">${t}</th>`;
  }).join("");
  $("#sortSel").innerHTML = COLS.filter(c => c.get).map(c => `<option value="${c.k}">${c.h}</option>`).join("");
  $("#res thead").addEventListener("click", e => {
    const th = e.target.closest("th[data-k]"); if (th) setSort(th.dataset.k);
  });
  $("#sortSel").addEventListener("change", e => setSort(e.target.value, true));
}
function setSort(key, fresh) {
  const s = S.sort;
  S.sort = key === s.key && !fresh ? { key, dir:-s.dir } : { key, dir:key === "conf" ? -1 : 1 };
  renderTable();
}
function sortedRows() {
  const { key, dir } = S.sort, get = COLS.find(c => c.k === key).get;
  return [...S.rows].sort((a, b) => {
    const x = get(a), y = get(b);
    if (x == null || x === "") return y == null || y === "" ? 0 : 1; // valeurs absentes toujours en fin
    if (y == null || y === "") return -1;
    return dir * (typeof x === "number" && typeof y === "number" ? x - y : String(x).localeCompare(String(y), "fr", { numeric:true }));
  });
}

function renderTable() {
  const tb = $("#res tbody"); tb.innerHTML = "";
  for (const r of sortedRows()) {
    const tr = document.createElement("tr");
    tr.tabIndex = 0;
    tr.dataset.num = r.numero_dpe;
    tr.className = (r.numero_dpe === S.sel ? "sel " : "") + (r.numero_dpe === S.best ? "best" : "");
    tr.innerHTML = COLS.map(c => `<td data-label="${c.h}"${c.h === "Confiance" && !r._conf?.level ? ' class="conf-vide"' : ""}>${c.cell(r)}</td>`).join(""); // conf-vide : cellule masquée sur les cartes (pas de tiret ni d'écart orphelin)
    tr.addEventListener("click", e => {
      if (e.target.closest("button[data-fav]")) { favToggleRow(r); return; }
      if (!e.target.closest("a")) Router.openBien(r.numero_dpe);
    });
    tr.addEventListener("keydown", e => {
      if ((e.key === "Enter" || e.key === " ") && e.target === tr) { e.preventDefault(); Router.openBien(r.numero_dpe); }
    });
    tb.appendChild(tr);
  }
  $$("#res th[data-k]").forEach(th => th.setAttribute("aria-sort",
    th.dataset.k === S.sort.key ? (S.sort.dir > 0 ? "ascending" : "descending") : "none"));
  $("#sortSel").value = S.sort.key;
  $("#res").hidden = !S.rows.length;
  $(".sortbar").hidden = !S.rows.length;
  $("#resBar").hidden = !S.rows.length || S.attente; // export et enregistrement : jamais ceux d'une recherche remplacée
  try { renderVerdict(); } catch (err) { console.error("bloc meilleure correspondance", err); $("#verdict").hidden = true; } // jamais bloquant pour la liste
  favRefreshButtons();
}

// ---------------------------------------------------------------------------
// Bloc « Meilleure correspondance » (#verdict) au-dessus du tableau : affiché seulement quand srchMeilleur désigne un DPE (seul au
// meilleur score, confiance « probable » ou « très probable ») ; sinon absent, le tableau seul départage. Mêmes valeurs et mêmes
// fonctions que la ligne du tableau (confBadge, _loc, _val, avantNote…) : aucune affirmation de plus que la ligne.
// ---------------------------------------------------------------------------
const VRD_IC = { // icônes décoratives des pastilles (le libellé est toujours écrit à côté)
  ok: '<path d="m5 12 5 5 9-10"/>', non: '<circle cx="12" cy="12" r="9"/><path d="M5.6 5.6l12.8 12.8"/>',
  alerte: '<path d="M12 3 2 21h20z"/><path d="M12 10v5M12 18v.5"/>', inconnu: '<circle cx="12" cy="12" r="9"/><path d="M9.5 9.5a2.5 2.5 0 1 1 3.5 2.3c-.6.3-1 .8-1 1.5v.7M12 17v.5"/>',
};
const vrdIc = k => `<svg class="vrd-ic" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${VRD_IC[k]}</svg>`;
const VRD_LOC_IC = { interdit:"non", bientot:"alerte", ok:"ok", inconnu:"inconnu" };
// Pastilles Location / Validité au libellé complet (icône décorative + texte, jamais la couleur seule) : bloc et cartes des résultats.
// cls : classe ajoutée ("m" : élément des seules cartes, js/search.js COLS).
const vrdPilLoc = (r, cls = "") => {
  const l = r._loc;
  return `<span class="vrd-pil ${LOC_COLOR[l.level] || "grey"}${cls ? " " + cls : ""}"${l.detail ? ` title="${esc(l.detail)}"` : ""}>${vrdIc(VRD_LOC_IC[l.level] || "inconnu")}${esc(l.label)}</span>`;
};
const vrdPilVal = (r, cls = "") => {
  const v = r._val, c = v.valid === true ? "green" : v.valid === false ? "red" : "grey";
  return `<span class="vrd-pil ${c}${cls ? " " + cls : ""}">${vrdIc(v.valid === true ? "ok" : v.valid === false ? "non" : "inconnu")}${esc(v.label)}</span>`;
};
const vrdRow = () => S.best ? S.rows.find(r => r.numero_dpe === S.best) || null : null;

// Lien « Estimer le prix de ce bien » : #/estimer prérempli comme le bouton « Estimer ce bien » de la fiche (verdictFicheBien,
// js/verdict.js) : rayon de l'onglet Marché, prix saisi ou lu dans l'annonce collée, choix d'ajustement. Sans js/verdict.js : la fiche.
function vrdLienEstimer(r) {
  if (typeof verdictLienEstimer !== "function") return Router.ficheHash(r.numero_dpe);
  const vd = typeof VdS !== "undefined" ? VdS : null, num = r.numero_dpe;
  const lu = typeof verdictPrixAnnonce === "function" ? verdictPrixAnnonce($("#annonce")?.value, r) : null;
  const m = vd && vd.marche && vd.marche.numero === num ? vd.marche : null;
  return verdictLienEstimer(r, rowLL(r), { R: Number($("#mkRadius")?.value) || 300,
    prix: vd && vd.prix.has(num) ? vd.prix.get(num) : lu && lu.coherent ? lu.compare : null,
    adj: !(vd && vd.adjOff && vd.adjOff.has(num)), vv: m ? m.vv() : "" });
}

// Échelle A → G de l'étiquette énergie, classe du DPE agrandie avec sa consommation (texte : la couleur n'est jamais seule).
function vrdEchelle(r) {
  const e = String(r.etiquette_dpe || "").trim().toUpperCase(), ok = RULES_LETTRES.includes(e) && e.length === 1;
  const c = r.conso_5_usages_par_m2_ep, aC = c != null && c !== ""; // consommation affichée comme dans la ligne, même sans étiquette
  const nom = ok ? `Étiquette énergie ${e}${aC ? `, ${c} kWh/m²/an` : ""}` : "Étiquette énergie non renseignée";
  return `<div class="vrd-echelle" role="img" aria-label="${esc(nom)}">${RULES_LETTRES.split("").map((x, i) =>
    `<span class="vrd-barre ${x}${x === e ? " on" : ""}" style="--i:${i}">${x}${x === e && aC ? `<span class="vrd-val"> · ${esc(c)} kWh/m²/an</span>` : ""}</span>`).join("")}</div>`
    + (ok ? "" : `<p class="hint">Étiquette énergie non renseignée${aC ? ` ; consommation : ${esc(c)} kWh/m²/an` : ""}.</p>`);
}

function renderVerdict() {
  const box = $("#verdict"); if (!box) return;
  const r = S.attente ? null : vrdRow(); // recherche en cours : aucun bloc de la recherche précédente
  if (!r) { box.hidden = true; box.innerHTML = ""; return; }
  const num = r.numero_dpe;
  const sous = [r.type_batiment ? r.type_batiment[0].toUpperCase() + r.type_batiment.slice(1) : "",
    r.surface_habitable_logement != null ? `${r.surface_habitable_logement} m²` : "", complOf(r),
    Number.isFinite(r._geo_distance) ? `à ${Math.round(r._geo_distance)} m` : ""].filter(Boolean).join(" · ");
  const avant = avantNote(r), on = favHas(num), adr = r.adresse_ban || num;
  box.innerHTML = `
    <div class="vrd-tete">
      <div class="vrd-titres">
        <p class="vrd-sur" id="vrdSur">Meilleure correspondance</p>
        <h2 id="vrdTitre">${esc(r.adresse_ban || "(adresse inconnue)")}</h2>
        ${sous ? `<p class="vrd-sous">${esc(sous)}</p>` : ""}
      </div>
      <p class="vrd-conf"><span class="sr">Confiance : </span>${confBadge(r)}</p>
    </div>
    <div class="vrd-corps">
      <div class="vrd-energie">
        <p class="vrd-lib" aria-hidden="true">Étiquette énergie</p>
        ${vrdEchelle(r)}
        ${avant ? `<p class="hint vrd-avant">${esc(avant[0].toUpperCase() + avant.slice(1))}</p>` : ""}
      </div>
      <dl class="vrd-dl">
        <div><dt>Location</dt><dd>${vrdPilLoc(r)}${r._small ? " " + smallBadge(r, false) : ""}</dd></div>
        <div><dt>Validité</dt><dd>${vrdPilVal(r)}</dd></div>
        <div><dt>Émissions (GES)</dt><dd class="vrd-fort">${r.etiquette_ges ? `<span class="sr">classe </span>${lbl(r.etiquette_ges)} ` : ""}${esc(r.emission_ges_5_usages_par_m2 ?? "–")} <span class="vrd-unite">kg CO₂/m²/an</span></dd></div>
        <div><dt>Établi le</dt><dd class="vrd-fort">${esc(fmtDate(r.date_etablissement_dpe)) || "–"}</dd></div>
        <div><dt>Construit</dt><dd class="vrd-fort">${esc(r.annee_construction || r.periode_construction) || "–"}</dd></div>
        <div><dt>N° ADEME</dt><dd><span class="vrd-num">${esc(num)}</span> · <a target="_blank" rel="noopener" href="${urlDpeOfficiel(r)}">voir le DPE officiel<span class="sr"> (nouvel onglet)</span></a></dd></div>
      </dl>
    </div>
    <div class="vrd-actions">
      <a class="vrd-estimer" href="${esc(vrdLienEstimer(r))}">Estimer le prix de ce bien</a>
      <button type="button" class="vrd-sec" data-vrd-fiche>Ouvrir la fiche</button>
      <button type="button" class="favbtn vrd-sec vrd-fav" data-fav="${esc(num)}" data-adr="${esc(adr)}" aria-pressed="${on}" aria-label="${on ? "Retirer des favoris" : "Ajouter aux favoris"} : ${esc(adr)}"><span class="ic" aria-hidden="true">${on ? "★" : "☆"}</span><span class="tx">${on ? "Retirer des favoris" : "Ajouter aux favoris"}</span></button>
    </div>`;
  box.hidden = false;
}
// Délégation : favori, fiche ; lien Estimer recalculé avant usage (prix ou rayon changés depuis l'affichage) : clic, et ci-dessous
// clic milieu, pointeur posé (menu « Copier le lien ») ou focus clavier.
$("#verdict")?.addEventListener("click", e => {
  const r = vrdRow(); if (!r) return;
  if (e.target.closest("button[data-fav]")) { favToggleRow(r); return; }
  if (e.target.closest("[data-vrd-fiche]")) { Router.openBien(r.numero_dpe); return; }
  const a = e.target.closest("a.vrd-estimer");
  if (a) a.href = vrdLienEstimer(r);
});
for (const ev of ["auxclick", "pointerdown", "focusin"]) $("#verdict")?.addEventListener(ev, e => {
  const a = e.target.closest && e.target.closest("a.vrd-estimer"), r = a && vrdRow();
  if (r) a.href = vrdLienEstimer(r);
});

// Export CSV des résultats affichés (ordre du tri courant).
const csvNum = v => v == null || v === "" ? "" : v;
const RESULT_CSV = [
  { h:"N° DPE", get:r => r.numero_dpe }, { h:"Adresse", get:r => r.adresse_ban }, { h:"Complément", get:complOf },
  { h:"Surface (m²)", get:r => csvNum(r.surface_habitable_logement) }, { h:"Étiquette DPE", get:r => r.etiquette_dpe }, { h:"Étiquette GES", get:r => r.etiquette_ges },
  { h:"Conso (kWh/m²/an)", get:r => csvNum(r.conso_5_usages_par_m2_ep) }, { h:"GES (kg CO₂/m²/an)", get:r => csvNum(r.emission_ges_5_usages_par_m2) },
  { h:"Coût annuel (€)", get:r => r.cout_total_5_usages ? Math.round(r.cout_total_5_usages) : "" },
  { h:"Construction", get:r => r.annee_construction || r.periode_construction || "" }, { h:"DPE établi le", get:r => fmtDate(r.date_etablissement_dpe) },
  { h:"Validité", get:r => r._val?.label || "" }, { h:"Confiance", get:r => r._conf?.level ? `${r._conf.label} (${r._s}/100)` : "" },
  { h:"Avant recalcul 2026", get:r => avantNote(r) },
  { h:"Lien observatoire", get:urlDpeOfficiel },
];
function exportResults() { if (S.rows.length) downloadCsv(`dpe-resultats-${expDay()}.csv`, RESULT_CSV, sortedRows()); }

let resultPts = [];
function renderMap(fit) {
  layer.clearLayers();
  if (!S.sel) salesLayer.clearLayers(); // fiche ouverte : conserver les ventes DVF affichées
  resultPts = [];
  for (const r of S.rows) {
    const ll = rowLL(r); if (!ll) continue;
    resultPts.push(ll);
    L.circleMarker(ll, { radius:6, weight:1, fillOpacity:.8, color:cssVar("--carte", "#1f6feb") })
      .bindTooltip(`${esc(r.adresse_ban)} · ${r.surface_habitable_logement ?? "?"} m² · ${esc(r.etiquette_dpe)} ${r.conso_5_usages_par_m2_ep}`)
      .on("click", () => Router.openBien(r.numero_dpe)).addTo(layer);
  }
  // Recherche autour d'une adresse : cercle du rayon (affiché même sans résultat, pour voir la zone couverte).
  const g = S.d ? srchGeoClean(S.d) : {};
  if (g.lat) {
    const c = L.circle([Number(g.lat), Number(g.lon)], { radius:Number(g.rayon), weight:1, color:cssVar("--carte", "#1f6feb"), fillOpacity:.06, interactive:false }).addTo(layer);
    if (fit && !resultPts.length) map.fitBounds(c.getBounds(), { padding:[20,20] });
  }
  if (fit) fitResults();
}
const fitResults = () => { if (resultPts.length) map.fitBounds(resultPts, { padding:[20,20], maxZoom:17 }); };

function updateStatus() {
  const shown = S.rows.length, actions = [];
  const n = S.filtered ? shown : S.total; // filtre client : le total API n'est plus le total retenu
  let text, ecartes = 0;
  if (S.filtered && S.next) {
    text = shown ? `Au moins ${shown} DPE correspondent — d'autres résultats sont à charger.` : "Aucun DPE retenu parmi les premiers résultats — d'autres sont à charger.";
    actions.push(["Charger plus", loadMore]);
  } else if (!n && S.d?.numero) text = "Numéro de DPE introuvable dans la base ADEME (DPE depuis juillet 2021 uniquement).";
  else if (!n) { text = "Aucun DPE trouvé : élargissez les tolérances ou retirez des critères."; actions.push(["Élargir automatiquement", widen]); }
  else if (S.filtered) { // DPE écartés par le filtre : nombre annoncé dans le statut, motif dans le bloc #resEcartes
    ecartes = S.dropped;
    text = `${n} DPE trouvé${n > 1 ? "s" : ""}${ecartes ? `, ${ecartes} autre${ecartes > 1 ? "s" : ""} écarté${ecartes > 1 ? "s" : ""}` : ""}.`;
  }
  else if (n > shown) {
    text = `${n} DPE correspondent — ${shown} affichés. Ajoutez des critères pour affiner.`;
    if (S.next) actions.push([`Charger plus (${n - shown} restants)`, loadMore]);
  } else text = `${n} DPE trouvé${n > 1 ? "s" : ""}.`;
  const inc = S.d && !S.d.numero ? etiqIncoherenceMessage(S.d) : ""; // recherche faite sur la classe GES (et la plage de conso)
  setStatus(S.note + (inc ? inc + " " : "") + text, actions);
  renderEcartes(ecartes);
  if (typeof parcoursMaj === "function") parcoursMaj(); // parcours « J'ai une annonce » : DPE trouvés ou non
}
// Bloc d'information « N autres DPE écartés » (motif du filtre côté client, rowMatchesForm) ; masqué si aucun.
// n retenu (S.ecartesN) : masqué pendant une recherche en cours, le bloc revient tel quel si elle est abandonnée (srchAttente).
function renderEcartes(n) {
  S.ecartesN = n;
  const box = $("#resEcartes"); if (!box) return;
  if (S.attente) n = 0;
  box.hidden = !n;
  box.innerHTML = n ? `<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true" focusable="false"><circle cx="12" cy="12" r="9"/><path d="M12 8v5M12 16.5v.5"/></svg>
    <p><strong>${n} autre${n > 1 ? "s" : ""} DPE écarté${n > 1 ? "s" : ""}</strong> <span>Consommation ou étiquette incompatible, même après le recalcul 2026.</span></p>` : "";
}
function renderAll(fit) { renderTable(); renderMap(fit); updateStatus(); }

// Liste vidée, aucune recherche affichée : formulaire vide, ou recherche en échec (rien de la précédente ne reste à l'écran).
function srchVider() {
  Object.assign(S, { d:null, dScore:null, rows:[], total:0, next:null, dropped:0, filtered:false, listHash:null, note:"", sel:null, best:null });
  closeDetail(false); renderTable(); renderMap(false); renderEcartes(0);
  if (typeof parcoursMaj === "function") parcoursMaj();
}
// Recherche en cours (busy(true, true)) : bloc « Meilleure correspondance », DPE écartés, export et enregistrement de la recherche
// précédente retirés ; son tableau reste visible, estompé et marqué aria-busy (css/resultats.css) jusqu'aux nouveaux résultats.
// Levé par busy(false) : résultats chargés, échec (liste déjà vidée par srchVider) ou recherche abandonnée (liste précédente rétablie).
function srchAttente(on) {
  on = !!on;
  if (S.attente === on) return;
  S.attente = on;
  const t = $("#res");
  if (t) { t.classList.toggle("attente", on); if (on) t.setAttribute("aria-busy", "true"); else t.removeAttribute("aria-busy"); }
  if ($("#resBar")) $("#resBar").hidden = on || !S.rows.length;
  try { renderVerdict(); } catch (err) { console.error("bloc meilleure correspondance", err); $("#verdict").hidden = true; }
  renderEcartes(S.ecartesN);
}

function resetResults() {
  ++S.token;
  srchVider(); busy(false);
  formEffacerErreurs(form);
  setStatus(""); // pas de message d'erreur avant validation du formulaire (srchErreurs l'affiche alors sous le champ)
}

// ---------------------------------------------------------------------------
// Branchements
// ---------------------------------------------------------------------------
// Erreurs affichées sous les champs concernés, résumé près du bouton, focus sur le premier champ (js/formulaires.js).
function srchMontrerErreurs(erreurs, opts) { return formErreurs(form, erreurs, { resume: "f-resume", ...opts }); }
form.addEventListener("submit", async e => {
  e.preventDefault();
  formEffacerErreurs(form);
  const brut = () => Object.fromEntries(new FormData(form));
  let errs = srchErreurs(brut());
  if (errs.length) { srchMontrerErreurs(errs); return; }
  try { await srchResolve(); }
  catch (err) {
    setStatus("Recherche impossible : corrigez la saisie."); // détail dans le résumé (role=alert) : pas de double annonce
    if (err.champ) srchMontrerErreurs([{ champ: err.champ, message: err.message }]);
    else formResume(form, err.message, "f-resume"); // réseau : le message du statut est hors écran depuis le bas du formulaire
    return;
  }
  errs = srchErreurs(brut(), { resolu: true });
  if (errs.length) { setStatus("Recherche impossible : corrigez la localisation."); srchMontrerErreurs(errs); return; }
  Router.navigate(Router.hashFor(formData()), true);
});
// Soumission désormais interceptée : le bouton, désactivé dans index.html jusqu'ici (Entrée rechargeait la page avec ?loc=… avant
// l'exécution des scripts defer, n4), devient utilisable. Aucune recherche n'est en vol à ce stade (busyNow lit cet état).
// window.srchPret : soumission branchée (lu par js/glossaire.js : parcours guidé et message de chargement incomplet).
$("#go").disabled = false;
window.srchPret = true;
if ($("#accGo")) $("#accGo").disabled = false; // « Retrouver le DPE » de l'accueil (js/accueil.js) : même règle que #go
$("#resCsv").addEventListener("click", exportResults);
$("#resSave").addEventListener("click", favSaveSearch);
$("#fill").addEventListener("click", fillFromAnnonce);
$("#annonce").addEventListener("paste", () => setTimeout(fillFromAnnonce, 0));
$("#example").addEventListener("click", () => {
  fillForm(EXAMPLE);
  $("#annonceMsg").textContent = "Exemple chargé : un bien réel à Lyon 3e.";
  Router.navigate(Router.hashFor(EXAMPLE), true);
});
form.addEventListener("input", () => { if (document.body.dataset.mode === "simple") $("#advNote").hidden = !advancedActive(); });
// Alerte non bloquante : classe GES saisie incompatible avec la valeur en kg (gesClasseIncoherente, js/rules.js).
function srchVerifGes() {
  const el = $("#f-gesWarn"); if (!el) return;
  const e = form.elements, inc = gesClasseIncoherente(e.ges.value, e.etiqGes.value, e.surf.value), txt = inc ? inc.message : "";
  if (el.textContent !== txt) el.textContent = txt;
  el.hidden = !txt;
  // Étiquette énergie meilleure que la classe GES : la recherche se fait sur la classe GES (etiquettesIncoherentes, js/rules.js).
  const ew = $("#f-etiqWarn"); if (!ew) return;
  const et = etiqIncoherenceMessage({ etiq: e.etiq.value, etiqGes: e.etiqGes.value, conso: e.conso.value, surf: e.surf.value, surfTol: e.surfTol && e.surfTol.value });
  if (ew.textContent !== et) ew.textContent = et;
  ew.hidden = !et;
}
for (const k of ["ges", "etiq", "etiqGes", "surf", "conso", "surfTol"]) if (form.elements[k]) for (const ev of ["input", "change"]) form.elements[k].addEventListener(ev, srchVerifGes);

// ---------------------------------------------------------------------------
// Suggestions accessibles (combobox ARIA, liste déroulante) : commune (#f-loc) et adresse (#f-adr)
// ---------------------------------------------------------------------------
const srchStatus = t => { const s = $("#f-sugStatus"); if (s) s.textContent = t; };
async function srchFetchCommunes(q) {
  const ctl = new AbortController(), timer = setTimeout(() => ctl.abort(), 8000);
  try {
    const res = await fetch(srchCommunesUrl(q), { signal:ctl.signal });
    if (!res.ok) throw new Error(`geo.api.gouv.fr : HTTP ${res.status}`);
    return srchCommunes(await res.json());
  } finally { clearTimeout(timer); }
}
// Géocodeur IGN de la vue Estimer (estGeocode, js/estimer.js) : { adresse, insee, lat, lon }[], abandonné après 8 s.
function srchGeocode(q, limit) {
  if (typeof estGeocode !== "function") return Promise.reject(new Error("Géocodeur indisponible : rechargez la page."));
  let timer;
  const delai = new Promise((_, rej) => { timer = setTimeout(() => rej(new Error("le géocodeur IGN n'a pas répondu en 8 s")), 8000); });
  return Promise.race([estGeocode(q, limit), delai]).finally(() => clearTimeout(timer));
}
// o : { input, list, query() → texte à chercher ("" : rien), fetch(q) → Promise<items>, label(item), pick(item), onInput?(),
//       status? (zone d'annonce aux lecteurs d'écran ; #f-sugStatus par défaut) }. Réutilisée par la Prospection.
// → { ouvrir(items, pick?, annonce?) : ouvre la liste avec des choix fournis (homonymes à la validation), pick propre à cette liste ;
//     fermer() }.
function srchCombo(o) {
  const srchStatus = t => { const s = o.status || $("#f-sugStatus"); if (s) s.textContent = t; };
  let items = [], active = -1, timer = null, tk = 0, pickListe = null; // pickListe : choix de la liste ouverte par ouvrir()
  const close = () => {
    ++tk; clearTimeout(timer); // une réponse encore en vol ne rouvre pas la liste
    o.list.hidden = true; o.list.innerHTML = ""; items = []; active = -1; pickListe = null;
    o.input.setAttribute("aria-expanded", "false"); o.input.removeAttribute("aria-activedescendant");
  };
  const show = arr => {
    items = arr; active = -1;
    o.list.innerHTML = arr.map((it, k) => `<li role="option" id="${o.list.id}-${k}" data-i="${k}" aria-selected="false">${esc(o.label(it))}</li>`).join("");
    o.list.hidden = !arr.length;
    o.input.setAttribute("aria-expanded", String(!!arr.length)); o.input.removeAttribute("aria-activedescendant");
    srchStatus(arr.length ? `${arr.length} suggestion${arr.length > 1 ? "s" : ""} : flèches haut et bas pour choisir, Entrée pour valider.` : "Aucune suggestion.");
  };
  const setActive = k => {
    const opts = [...o.list.children];
    if (!opts.length) return;
    active = (k + opts.length) % opts.length;
    opts.forEach((li, j) => li.setAttribute("aria-selected", String(j === active)));
    o.input.setAttribute("aria-activedescendant", opts[active].id);
    opts[active].scrollIntoView({ block:"nearest" });
  };
  const choose = k => { const it = items[k]; if (!it) return; const pick = pickListe || o.pick; close(); pick(it); };
  const lookup = () => {
    clearTimeout(timer);
    if (pickListe) close(); // frappe pendant une liste de choix fournie : ces choix ne valent plus pour la saisie modifiée
    const q = o.query();
    const t = ++tk; // toute réponse antérieure est périmée dès la frappe
    if (!q) { close(); return; }
    timer = setTimeout(async () => {
      if (t !== tk) return;
      try {
        const arr = await o.fetch(q);
        if (t === tk && document.activeElement === o.input) show(arr); // pas de réouverture après la perte du focus
      } catch { if (t === tk) { close(); srchStatus("Suggestions indisponibles pour le moment."); } }
    }, 250);
  };
  o.input.addEventListener("input", () => { if (o.onInput) o.onInput(); lookup(); });
  o.input.addEventListener("keydown", e => {
    const open = !o.list.hidden;
    if (e.key === "ArrowDown") { e.preventDefault(); if (open) setActive(active + 1); else lookup(); }
    else if (e.key === "ArrowUp" && open) { e.preventDefault(); setActive(active <= 0 ? -1 : active - 1); } // sans sélection : dernier élément
    else if (e.key === "Enter" && open && active >= 0) { e.preventDefault(); choose(active); }
    else if (e.key === "Escape" && open) { e.preventDefault(); close(); }
  });
  // Fermeture différée après la perte du focus, sauf si le champ l'a retrouvé entre-temps (liste rouverte par ouvrir() après validation).
  o.input.addEventListener("blur", () => setTimeout(() => { if (document.activeElement !== o.input) close(); }, 150));
  o.list.addEventListener("mousedown", e => { // mousedown : avant la perte du focus du champ
    const li = e.target.closest("li[data-i]");
    if (li) { e.preventDefault(); choose(Number(li.dataset.i)); }
  });
  return {
    ouvrir(arr, pick, annonce) {
      ++tk; clearTimeout(timer); // une recherche de suggestions en vol ne remplace pas ces choix
      show(Array.isArray(arr) ? arr : []);
      pickListe = typeof pick === "function" && items.length ? pick : null;
      if (annonce && items.length) srchStatus(annonce);
    },
    fermer: close,
  };
}
// Saisie non choisie dans les listes : l'adresse est géocodée (1er résultat) et le nom de commune remplacé par ses codes postaux
// (commune la plus peuplée de ce nom), avant de construire le hash. Lève une Error lisible en cas d'échec.
async function srchResolve() {
  const el = form.elements, adr = el.adr.value.trim();
  if (String(el.numero.value).trim()) return; // un numéro de DPE suffit : pas de résolution (un échec ne doit pas bloquer)
  const toResolve = srchLocTokens(el.loc.value).some(srchWantsCommune);
  if (!(adr && !(el.lat.value && el.lon.value)) && !toResolve) return;
  ++S.token; busy(true, true); // pas de double soumission pendant la résolution ; une recherche en vol est périmée ; liste « en cours »
  try {
    if (adr && !(el.lat.value && el.lon.value)) {
      setStatus("Recherche de l'adresse…");
      const [g] = await srchGeocode(adr, 1);
      if (!g) throw Object.assign(new Error("Adresse introuvable : choisissez-la dans la liste des suggestions."), { champ: "f-adr" });
      el.adr.value = g.adresse; el.lat.value = g.lat; el.lon.value = g.lon; // libellé retenu visible dans le champ
    }
    // Chaque nom de commune saisi (pas seulement le dernier) est remplacé par ses codes postaux.
    const out = [];
    for (const t of srchLocTokens(el.loc.value)) {
      if (!srchWantsCommune(t)) { if (!out.includes(t)) out.push(t); continue; }
      setStatus(`Recherche de la commune « ${t} »…`);
      const [c] = await srchFetchCommunes(t);
      if (!c) throw Object.assign(new Error(`Commune « ${t} » introuvable : vérifiez l'orthographe ou saisissez son code postal.`), { champ: "f-loc" });
      for (const cp of c.codesPostaux) if (!out.includes(cp)) out.push(cp);
    }
    el.loc.value = out.join(", ");
  } finally { busy(false); }
}
function initLocCombos() {
  const loc = form.elements.loc, adr = form.elements.adr;
  if ($("#f-locList")) srchCombo({ input:loc, list:$("#f-locList"),
    query:() => { const t = srchLocSplit(loc.value).token; return srchWantsCommune(t) ? t : ""; },
    fetch:srchFetchCommunes, label:srchCommuneLabel,
    pick:c => { loc.value = srchApplyCommune(loc.value, c); formErreurChamp(loc, null); srchStatus(`${c.nom} : code${c.codesPostaux.length > 1 ? "s" : ""} postal${c.codesPostaux.length > 1 ? "aux" : ""} ${c.codesPostaux.join(", ")} retenu${c.codesPostaux.length > 1 ? "s" : ""}.`); } });
  if (adr && $("#f-adrList")) srchCombo({ input:adr, list:$("#f-adrList"),
    query:() => adr.value.trim().length >= 3 ? adr.value.trim() : "",
    fetch:q => srchGeocode(q, 6), label:s => s.adresse,
    onInput:() => { form.elements.lat.value = ""; form.elements.lon.value = ""; }, // texte modifié : coordonnées à redéterminer
    pick:s => { adr.value = s.adresse; formErreurChamp(adr, null); form.elements.lat.value = s.lat; form.elements.lon.value = s.lon; srchStatus(`Adresse retenue : ${s.adresse}.`); } });
}

buildHead();
initMode();
initLocCombos();
