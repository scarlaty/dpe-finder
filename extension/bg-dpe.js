// ---------------------------------------------------------------------------
// Arrière-plan des DPE officiels probables du panneau (appelé par bg.js : message « dpe » d'un script de contenu d'un portail).
// Seul code réseau de cette fonction ; jamais de requête vers les portails. Hôte facultatif (BG_OPT.dpe, data.ademe.fr) : rien n'est
// demandé sans l'autorisation accordée dans le menu de l'extension, vérifiée à chaque message et avant chaque requête (bgFetchJson).
//  - Requête du site (core/dpe.js, lib/recherche.js) : critères de l'annonce seulement (code postal, type, surface, consommation,
//    émissions, étiquettes), en GET sans en-tête ajouté, sans cookie ni Referer (requête « simple », pas de preflight CORS).
//  - Pages comme le site (fetchRows), au plus DPE_PAGES_MAX par recherche ; requêtes vers l'ADEME sérialisées et espacées d'au moins BGD_ESPACEMENT ;
//    une même recherche en cours n'est pas lancée deux fois (deux onglets).
//  - Résultat réduit (3 DPE au plus, champs affichés) gardé 24 heures dans storage.local (50 recherches au plus), effacé par
//    « Tout effacer » ou le retrait de l'autorisation ; la clé est faite des critères envoyés, jamais de l'adresse ni de l'identifiant de l'annonce.
// ---------------------------------------------------------------------------

const BGD_CLE = "dpeProbables";        // { "<critères>": { t, d: résultat réduit } }
const BGD_TTL = 864e5;                 // 24 heures (la base ADEME est mise à jour chaque semaine environ)
const BGD_MAX = 50;
const BGD_ESPACEMENT = 1000;           // ms entre deux requêtes vers l'ADEME (jamais en rafale)
const bgdApi = globalThis.browser ?? globalThis.chrome;

let bgdFile = Promise.resolve(), bgdDerniere = 0, bgdGeneration = 0;
const bgdEnCours = new Map();
const bgdPause = ms => new Promise(r => setTimeout(r, ms));
function bgdSerie(fn) { const p = bgdFile.then(fn); bgdFile = p.catch(() => {}); return p; }

// Requête vers l'ADEME : une à la fois, espacées d'au moins BGD_ESPACEMENT (autorisation vérifiée par bgFetchJson).
function bgdRequete(url) {
  return bgdSerie(async () => {
    const attente = bgdDerniere + BGD_ESPACEMENT - Date.now();
    if (attente > 0) await bgdPause(attente);
    bgdDerniere = Date.now();
    try { return await bgFetchJson(url); } finally { bgdDerniere = Date.now(); }
  });
}

// Clé de cache : version des règles de recherche (BGD_REGLES), puis critères envoyés, triés (même recherche → même clé, quelle que
// soit l'annonce). BGD_REGLES augmente quand la requête ou le classement change : les résultats gardés de l'ancienne règle sont
// ignorés (puis purgés à expiration). 2 : énergie meilleure que GES → recherche sur la classe GES (etiquettesIncoherentes).
// 3 : en plus, sans consommation chiffrée, consommation limitée à la plage de la classe énergie affichée (consoClasseAnnonce).
const BGD_REGLES = 3;
const bgdCleDe = d => JSON.stringify([BGD_REGLES, ...Object.keys(d).sort().map(k => [k, d[k]])]);

async function bgdLire() {
  const r = await bgdApi.storage.local.get(BGD_CLE);
  const o = r[BGD_CLE] && typeof r[BGD_CLE] === "object" ? r[BGD_CLE] : {};
  for (const k of Object.keys(o)) if (!(o[k] && typeof o[k].t === "number" && Date.now() - o[k].t < BGD_TTL && o[k].d && typeof o[k].d === "object")) delete o[k];
  return o;
}
function bgdEcrire(k, d, gen) {
  return bgdSerieCache(async () => {
    if (gen !== bgdGeneration) return; // « Tout effacer » entre-temps : rien n'est réécrit
    const o = await bgdLire();
    o[k] = { t: Date.now(), d };
    for (const x of Object.keys(o).sort((a, b) => o[b].t - o[a].t).slice(BGD_MAX)) delete o[x];
    try { await bgdApi.storage.local.set({ [BGD_CLE]: o }); } catch { /* quota : résultat non gardé */ }
  });
}
let bgdFileCache = Promise.resolve();
function bgdSerieCache(fn) { const p = bgdFileCache.then(fn); bgdFileCache = p.catch(() => {}); return p; }
// Purge au démarrage du service worker : entrées expirées retirées.
bgdSerieCache(async () => {
  const r = await bgdApi.storage.local.get(BGD_CLE);
  if (!r[BGD_CLE]) return;
  const o = await bgdLire();
  if (Object.keys(o).length !== Object.keys(r[BGD_CLE]).length) await bgdApi.storage.local.set({ [BGD_CLE]: o });
}).catch(() => {});
// « Tout effacer » (menu) : cache retiré après les écritures en cours ; recherches en vol oubliées.
function bgdEffacer() {
  bgdGeneration++;
  bgdEnCours.clear();
  return bgdSerieCache(() => bgdApi.storage.local.remove(BGD_CLE));
}

// Recherche comme fetchRows (js/search.js) : pages de MAX lignes, page suivante seulement si le filtre côté client en garde moins de
// DPE_MIN_GARDES (au plus DPE_PAGES_MAX pages) → résultat réduit de dpeClasser, plus total (API), lus, tronque (DPE non lus),
// filtre (filtre côté client appliqué) ; n = DPE compatibles (sans filtre côté client : total de l'API).
async function bgdChercher(d) {
  const base = dpeUrl(d), filtre = needsClientFilter(d), lignes = [];
  let url = base, total = null, gardes = 0, suite = null;
  for (let page = 0; page < DPE_PAGES_MAX && url; page++) {
    const j = await bgdRequete(url);
    if (!j || typeof j !== "object" || !Array.isArray(j.results)) throw new Error("réponse inattendue de l'ADEME");
    if (page === 0 && Number.isFinite(j.total)) total = j.total;
    const res = j.results.slice(0, DPE_TAILLE);
    lignes.push(...res);
    gardes += filtre ? res.filter(r => r && typeof r === "object" && rowMatchesForm(r, d)).length : res.length;
    suite = res.length ? dpeSuivante(j.next, base) : null;
    url = filtre && gardes < DPE_MIN_GARDES ? suite : null;
  }
  const tronque = !!suite || (total != null && total > lignes.length);
  const r = dpeClasser(lignes, d, { tronque });
  return { ...r, n: filtre || total == null ? r.n : total, total, lus: lignes.length, tronque, filtre };
}

// Point d'entrée (bg.js). msg.annonce : critères lus sur la page (cp, type, surface, conso, gesVal, dpe, ges) ; tout autre champ
// est ignoré (dpeCriteres ne retient que les critères de recherche).
async function bgDpe(msg) {
  const a = msg && msg.annonce && typeof msg.annonce === "object" ? msg.annonce : {};
  const d = dpeCriteres({ cp: a.cp, type: a.type, surface: a.surface, conso: a.conso, gesVal: a.gesVal, dpe: a.dpe, ges: a.ges });
  if (!d) return { erreur: "criteres", message: "Code postal ou surface (ou consommation) non lus : DPE probables non recherchés." };
  if (!(await bgAutoriseOpt("dpe"))) return { erreur: "autorisation" };
  const k = bgdCleDe(d);
  const cache = await bgdLire();
  if (cache[k]) return { ...cache[k].d, cache: true };
  try {
    if (!bgdEnCours.has(k)) {
      const gen = bgdGeneration;
      const p = bgdChercher(d).then(async r => { await bgdEcrire(k, r, gen); return r; });
      bgdEnCours.set(k, p);
      const oublier = () => { if (bgdEnCours.get(k) === p) bgdEnCours.delete(k); }; // pas une recherche relancée après « Tout effacer »
      p.then(oublier, oublier);
    }
    return await bgdEnCours.get(k);
  } catch (e) {
    const m = String(e && e.message || e);
    if (/autorisation/.test(m)) return { erreur: "autorisation" }; // retirée pendant la recherche
    return { erreur: "reseau", message: `Base ADEME indisponible pour le moment (${m.slice(0, 60)}).` };
  }
}

if (typeof module !== "undefined") module.exports = { BGD_CLE, BGD_TTL, BGD_MAX, BGD_ESPACEMENT };
