// ---------------------------------------------------------------------------
// Service worker (Chrome) / script d'arrière-plan (Firefox) de l'extension DPE Finder.
//  - Seul à écrire l'historique (storage.local) : écritures sérialisées, pas de perte entre deux onglets.
//  - Seul à appeler le réseau : geo.api.gouv.fr (code postal → code INSEE) et les agrégats par commune publiés avec le site
//    (scarlaty.github.io). Les scripts de contenu de Chrome subissent le CORS de la page : ils passent par ici. Aucune requête vers
//    les portails. Section « Investir » (bg-investir.js) : tabular-api.data.gouv.fr (Carte des loyers) et loyerconforme.com
//    (encadrement des loyers).
//  - Navigation interne des portails (SPA) : tabs.onUpdated (changeInfo.url) prévient le script de contenu de l'onglet.
// ---------------------------------------------------------------------------
if (typeof importScripts === "function" && typeof stEnregistrer === "undefined") importScripts("core/annonce.js", "core/marche.js", "store.js", "lib/investir.js", "lib/encadrement.js", "bg-investir.js");

const api = globalThis.browser ?? globalThis.chrome;
const BG_GEO = "https://geo.api.gouv.fr/communes";
const BG_DATA = "https://scarlaty.github.io/dpe-finder/data/communes/";
const BG_CACHE_CLE = "communes";
const BG_CACHE_MAX = 40;                  // communes gardées en cache (extraits de quelques Ko)
const BG_CACHE_DUREE = 7 * 864e5;         // 7 jours (les agrégats changent au plus une fois par mois)
const BG_TIMEOUT = 15000;
const BG_PORTAILS = /^https:\/\/(?:www\.)?(?:leboncoin\.fr|seloger\.com)\//;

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
      return bgSerie(async () => {
        const etat = await bgCharger();
        const { entree } = stEnregistrer(etat, a);
        await bgSauver(etat);
        return { entree, resume: stResume(entree), rapproche: stRapprocher(etat, entree) };
      });
    }
    case "marche": {
      if (!bgContenu(sender)) return { erreur: "contexte" };
      if (!(await bgAutorise())) return { erreur: "autorisation", message: "Accès à geo.api.gouv.fr et scarlaty.github.io non autorisé : ouvrez le menu de l'extension pour l'accorder." };
      try { return await bgCommune(msg.annonce || {}); }
      catch (e) { return { erreur: "reseau", message: "Données de la commune indisponibles (réseau)." }; }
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
