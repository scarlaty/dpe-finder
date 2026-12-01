// ---------------------------------------------------------------------------
// Service worker (Chrome) / script d'arrière-plan (Firefox) de l'extension DPE Finder.
//  - Seul à écrire l'historique (storage.local) : écritures sérialisées, pas de perte entre deux onglets.
//  - Seul à appeler le réseau : geo.api.gouv.fr (code postal → code INSEE) et les agrégats par commune publiés avec le site
//    (scarlaty.github.io). Les scripts de contenu de Chrome subissent le CORS de la page : ils passent par ici. Aucune requête vers
//    les portails. Section « Investir » (bg-investir.js) : tabular-api.data.gouv.fr (Carte des loyers) et loyerconforme.com
//    (encadrement des loyers).
//  - Navigation interne des portails (SPA) : tabs.onUpdated (changeInfo.url) prévient le script de contenu de l'onglet.
// ---------------------------------------------------------------------------
//  - Écart annonce / vente DVF (core/dvf.js) : apicarto.ign.fr (sections cadastrales autour de la position arrondie d'une annonce
//    suivie) puis app.dvf.etalab.gouv.fr (ventes de ces sections), comme le site ; au plus une fois par semaine et par annonce, par lots
//    de 3 annonces espacés d'au moins 6 heures, déclenchés à l'ouverture du menu ou au démarrage du navigateur.
if (typeof importScripts === "function" && typeof stEnregistrer === "undefined") importScripts("core/annonce.js", "core/marche.js", "core/dvf.js", "lib/dvf.js", "store.js", "lib/investir.js", "lib/encadrement.js", "bg-investir.js");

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

// ---- Réseau ----
async function bgFetchJson(url) {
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
  if (h) return h.d;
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

// Autorisations d'accès (Firefox : l'utilisateur peut retirer les autorisations d'hôte).
const BG_ORIGINES = ["https://geo.api.gouv.fr/*", "https://scarlaty.github.io/*"];
async function bgAutorise() {
  try { return await api.permissions.contains({ origins: BG_ORIGINES }); } catch { return true; }
}

// ---- Écart annonce / vente DVF (core/dvf.js) ----
const BG_CADASTRE = "https://apicarto.ign.fr/api/cadastre/feuille";
const BG_DVF = "https://app.dvf.etalab.gouv.fr/api/mutations3/";
const BG_DVF_ORIGINES = ["https://geo.api.gouv.fr/*", "https://apicarto.ign.fr/*", "https://app.dvf.etalab.gouv.fr/*"];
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
    if (r.prefs && r.prefs.dvf === false) return { fait: 0, raison: "desactive" };
    let ok = true;
    try { ok = await api.permissions.contains({ origins: BG_DVF_ORIGINES }); } catch { /* API absente */ }
    if (!ok) return { fait: 0, raison: "autorisation" };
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
      if (p.prefs && p.prefs.dvf === false) break; // option décochée pendant le lot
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
      const pr = await api.storage.local.get("prefs");
      const dvfActif = !(pr.prefs && pr.prefs.dvf === false); // recherche de la vente DVF activée (textes du panneau)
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
        return { actif: p.dvf !== false };
      });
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
        if (msg.t === "effacer") { await bgSauver(stEtatVide()); await api.storage.local.remove(BG_CACHE_CLE); await bgiEffacer(); return { ok: true }; }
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

// Navigation interne d'un portail : l'URL change sans rechargement ; on prévient le script de contenu de l'onglet.
// (Sans autorisation « tabs » : changeInfo.url n'est fourni que pour les onglets des sites autorisés, filtrés ici aussi.)
api.tabs.onUpdated.addListener((tabId, changeInfo) => {
  if (!changeInfo || typeof changeInfo.url !== "string" || !BG_PORTAILS.test(changeInfo.url)) return;
  Promise.resolve(api.tabs.sendMessage(tabId, { t: "url", url: changeInfo.url })).catch(() => { /* script de contenu absent */ });
});
