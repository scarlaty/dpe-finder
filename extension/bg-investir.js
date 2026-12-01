// ---------------------------------------------------------------------------
// Arrière-plan de la section « Investir » du panneau (appelé par bg.js : messages « loyer » et « encadrement »). Seul code réseau
// de la section ; jamais de requête vers les portails. Hôtes facultatifs (BGI_ORIGINES) : rien n'est demandé sans l'autorisation
// accordée dans le menu de l'extension, vérifiée à chaque message et avant chaque téléchargement.
//  - Loyer d'annonce : Carte des loyers (ANIL) via l'API tabulaire de data.gouv.fr ; le code INSEE de la commune est envoyé dans
//    l'adresse de la requête (comme sur le site). Ligne réduite gardée 7 jours (40 au plus).
//  - Encadrement des loyers (fichiers Loyer Conforme, ODbL) : communes.csv et arretes.csv (quelques Ko, gardés 7 jours, colonnes
//    utiles) ; les gros fichiers (loyers-reference.csv ≈ 6 Mo, zonages.geojson ≈ 1,6 Mo) ne sont téléchargés que si la commune figure
//    dans communes.csv, et seul l'extrait du territoire (filtrat) est gardé, 7 jours (1 jour pour « aucune géométrie »), quelques
//    territoires au plus. Le texte brut n'est jamais stocké. La position de l'annonce sert au calcul de la zone ici même : elle ne
//    quitte pas le navigateur.
// Fonctions et constantes du site recopiées dans lib/investir.js et lib/encadrement.js (encContexteAvec, filtrats, invUrlLignes…).
// ---------------------------------------------------------------------------

const BGI_LOYERS_CLE = "investirLoyers";     // { "<ressource>|<insee>": { t, d: ligne réduite | null } }
const BGI_PETITS_CLE = "investirEncadrement"; // { communes: { t, d }, arretes: { t, d } }
const BGI_FILTRATS_CLE = "investirFiltrats"; // { "loyers|<territoire>|<millésime>" | "zonage|<territoire>|<zonage>": { t, ttl, d } }
const BGI_CLES = [BGI_LOYERS_CLE, BGI_PETITS_CLE, BGI_FILTRATS_CLE];
const BGI_LOYERS_MAX = 40;
const BGI_FILTRATS_MAX = 6;                  // 3 territoires (loyers + zonage) : quelques centaines de Ko chacun au plus (Paris ≈ 0,7 Mo)
const BGI_TAILLE_MAX = 30e6;                 // garde-fou : fichier source anormalement gros refusé
const BGI_ORIGINES = ["https://tabular-api.data.gouv.fr/*", "https://loyerconforme.com/*"];
const BGI_COLS_LOYER = ["INSEE_C", "LIBGEO", "DEP", "loypredm2", "lwr.IPm2", "upr.IPm2", "TYPPRED", "nbobs_com", "nbobs_mail", "R2_adj"];
const BGI_COLS_COMMUNE = ["code_insee", "nom", "type", "commune_parente", "territoire", "territoire_nom", "perimetre", "zones"];
const BGI_COLS_ARRETE = ["territoire", "territoire_nom", "millesime", "date_debut", "date_fin", "arrete_date", "source_url", "zonage",
  "types_logement", "epoques_construction"];

const bgiApi = globalThis.browser ?? globalThis.chrome;
const bgiChoisir = (o, cols) => Object.fromEntries(cols.filter(k => o && o[k] != null).map(k => [k, typeof o[k] === "number" ? o[k] : String(o[k]).slice(0, 300)]));

// ---- Cache (storage.local) : lectures purgées des entrées expirées ; écritures sérialisées (pas de perte entre deux onglets) ----
let bgiFile = Promise.resolve();
let bgiGeneration = 0; // incrémentée par « Tout effacer » : les écritures de chargements commencés avant sont abandonnées
function bgiSerie(fn) { const p = bgiFile.then(fn); bgiFile = p.catch(() => {}); return p; }
async function bgiLire(cle) {
  const r = await bgiApi.storage.local.get(cle);
  const o = r[cle] && typeof r[cle] === "object" ? r[cle] : {};
  for (const k of Object.keys(o)) if (!(o[k] && typeof o[k].t === "number" && Date.now() - o[k].t < (o[k].ttl || ENC_TTL))) delete o[k];
  return o;
}
// Ajoute une entrée (au plus max entrées, les plus anciennes retirées). Quota dépassé : le cache de cette clé est vidé, sans erreur.
function bgiEcrire(cle, k, d, ttl, max, gen = bgiGeneration) {
  return bgiSerie(async () => {
    if (gen !== bgiGeneration) return;
    const o = await bgiLire(cle);
    o[k] = { t: Date.now(), ttl, d };
    for (const x of Object.keys(o).sort((a, b) => o[b].t - o[a].t).slice(max)) delete o[x];
    try { await bgiApi.storage.local.set({ [cle]: o }); }
    catch { try { await bgiApi.storage.local.remove(cle); } catch { /* stockage indisponible */ } }
  });
}
// Purge au démarrage du service worker : entrées expirées retirées.
async function bgiPurger() {
  for (const cle of BGI_CLES) await bgiSerie(async () => {
    const r = await bgiApi.storage.local.get(cle);
    if (!r[cle]) return;
    const o = await bgiLire(cle);
    if (Object.keys(o).length !== Object.keys(r[cle]).length) await bgiApi.storage.local.set({ [cle]: o });
  });
}
bgiPurger().catch(() => {});
// « Tout effacer » (menu) : caches de la section retirés après les écritures en cours ; chargements en vol oubliés.
function bgiEffacer() {
  bgiGeneration++;
  bgiEnCours.clear();
  return bgiSerie(() => bgiApi.storage.local.remove(BGI_CLES));
}

// Promesses en cours mémorisées (deux onglets ne téléchargent pas deux fois le même fichier) ; oubliées une fois réglées.
const bgiEnCours = new Map();
function bgiUnique(cle, fn) {
  if (!bgiEnCours.has(cle)) { const p = fn(); bgiEnCours.set(cle, p); p.then(() => bgiEnCours.delete(cle), () => bgiEnCours.delete(cle)); }
  return bgiEnCours.get(cle);
}

// ---- Réseau ----
// Délai pour les en-têtes, puis délai plus long pour le corps (6 Mo en connexion lente), comme le site.
async function bgiTexte(url) {
  if (!(await bgiAutorise())) throw new Error("autorisation retirée"); // hôtes facultatifs : vérifiés avant chaque requête
  const ctl = new AbortController();
  let t = setTimeout(() => ctl.abort(), ENC_TIMEOUT);
  try {
    const r = await fetch(url, { signal: ctl.signal, credentials: "omit", referrerPolicy: "no-referrer", cache: "default" });
    if (!r.ok) throw new Error("HTTP " + r.status);
    if (Number(r.headers.get("content-length")) > BGI_TAILLE_MAX) throw new Error("fichier trop volumineux");
    clearTimeout(t); t = setTimeout(() => ctl.abort(), ENC_TIMEOUT_CORPS);
    const texte = await r.text();
    if (texte.length > BGI_TAILLE_MAX) throw new Error("fichier trop volumineux");
    return texte;
  } catch (e) {
    throw new Error(e && e.name === "AbortError" ? "délai dépassé" : (e && e.message) || "erreur réseau");
  } finally { clearTimeout(t); }
}

// ---- Loyer d'annonce (Carte des loyers) ----
// → { res: { key, label }, row } (row : ligne réduite, null si la commune est absente du jeu).
async function bgiLoyer({ insee, type, pieces }) {
  const code = extInsee(insee);
  if (!code) return { erreur: "commune", message: "Commune non identifiée : loyer non estimé." };
  const res = invResource(type === "maison" ? "M" : "A", pieces);
  const k = res.id + "|" + code;
  const cache = await bgiLire(BGI_LOYERS_CLE);
  let row;
  if (k in cache) row = cache[k].d;
  else {
    const gen = bgiGeneration;
    row = await bgiUnique("loyer|" + k, async () => {
      const j = await bgFetchJson(invUrlLignes(res.id, "INSEE_C", code));
      const brut = j && Array.isArray(j.data) ? j.data.find(x => x && String(x.INSEE_C) === code) : null;
      const d = brut ? bgiChoisir(brut, BGI_COLS_LOYER) : null;
      await bgiEcrire(BGI_LOYERS_CLE, k, d, ENC_TTL, BGI_LOYERS_MAX, gen);
      return d;
    });
  }
  return { res: { key: res.key, label: res.label }, row };
}

// ---- Encadrement des loyers ----
// Petit fichier (communes.csv, arretes.csv) → lignes réduites aux colonnes utiles, gardées 7 jours.
async function bgiPetit(nom, fichier, cols) {
  const cache = await bgiLire(BGI_PETITS_CLE);
  if (cache[nom] && Array.isArray(cache[nom].d)) return cache[nom].d;
  const gen = bgiGeneration;
  return bgiUnique("petit|" + nom, async () => {
    const d = encParseCsv(encValiderCsv(await bgiTexte(ENC_BASE + fichier))).map(r => bgiChoisir(r, cols));
    await bgiEcrire(BGI_PETITS_CLE, nom, d, ENC_TTL, 2, gen);
    return d;
  });
}
// Filtrat d'un territoire (lignes de loyers ou unités du zonage) : cache, sinon téléchargement du gros fichier, analyse, filtrage ;
// le texte et l'analyse complète sont abandonnés, seul le filtrat est gardé. ttlVide : durée de cache d'un filtrat vide (0 : jamais).
async function bgiFiltrat(k, charger, ttlVide) {
  const cache = await bgiLire(BGI_FILTRATS_CLE);
  if (cache[k] && Array.isArray(cache[k].d)) return cache[k].d;
  const gen = bgiGeneration;
  return bgiUnique("filtrat|" + k, async () => {
    const d = await charger();
    const ttl = d.length ? ENC_TTL : ttlVide;
    if (ttl > 0) await bgiEcrire(BGI_FILTRATS_CLE, k, d, ttl, BGI_FILTRATS_MAX, gen);
    return d;
  });
}
const BGI_SOURCES = {
  communes: () => bgiPetit("communes", "communes.csv", BGI_COLS_COMMUNE),
  arretes: () => bgiPetit("arretes", "arretes.csv", BGI_COLS_ARRETE),
  loyers: (territoire, millesime) => bgiFiltrat(`loyers|${territoire}|${millesime}`,
    async () => encFiltrerLoyers(encParseCsv(encValiderCsv(await bgiTexte(ENC_BASE + "loyers-reference.csv"))), territoire, millesime),
    ENC_TTL_VIDE), // aucune valeur encore publiée pour l'arrêté : gardé un jour (6 Mo non retéléchargés à chaque annonce)
  zonage: (territoire, zonage) => bgiFiltrat(`zonage|${territoire}|${zonage}`,
    async () => encFiltrerZonage(JSON.parse(await bgiTexte(ENC_BASE + "zonages.geojson")), territoire, zonage), ENC_TTL_VIDE),
};

// Contexte d'encadrement réduit à ce que le panneau affiche : lignes des seules zones de la commune, ni géométrie ni fichier brut.
function bgiReduire(ctx) {
  const commune = ctx.commune ? bgiChoisir(ctx.commune, ["code_insee", "nom", "territoire", "territoire_nom", "perimetre"]) : null;
  const arrete = ctx.arrete ? bgiChoisir(ctx.arrete, BGI_COLS_ARRETE) : null;
  if (ctx.hors) return { hors: true, horsPerimetre: !!ctx.horsPerimetre, sansArrete: !!ctx.sansArrete, commune, arrete, etat: ctx.etat || null };
  const zones = (ctx.zones || []).map(String);
  return { commune, arrete, etat: ctx.etat, zones, rows: (ctx.rows || []).filter(r => zones.includes(String(r.zone))),
    zoneAuto: ctx.zoneAuto ? { zone: String(ctx.zoneAuto.zone), unite_nom: String(ctx.zoneAuto.unite_nom || "").slice(0, 120),
      source: "adresse", quartier: ctx.zoneAuto.quartier == null ? null : String(ctx.zoneAuto.quartier) } : null,
    zonageErr: ctx.zonageErr ? String(ctx.zonageErr).slice(0, 200) : "", horsZonage: !!ctx.horsZonage, partielle: !!ctx.partielle,
    zonageDispo: !!ctx.zonageDispo };
}
// → { ctx } ; lat / lng : position précise de l'annonce (rue ou adresse), sinon absentes (zone en fourchette).
async function bgiEncadrement({ insee, lat, lng }) {
  const code = extInsee(insee);
  if (!code) return { erreur: "commune", message: "Commune non identifiée : encadrement non vérifié." };
  const ok = typeof lat === "number" && typeof lng === "number" && Math.abs(lat) <= 90 && Math.abs(lng) <= 180;
  const ctx = await encContexteAvec(BGI_SOURCES, { insee: code, lat: ok ? lat : null, lon: ok ? lng : null, date: new Date() });
  return { ctx: bgiReduire(ctx) };
}

// Hôtes facultatifs (optional_host_permissions) : accordés dans le menu de l'extension, retirables à tout moment.
async function bgiAutorise() {
  try { return await bgiApi.permissions.contains({ origins: BGI_ORIGINES }); } catch { return false; }
}
// Point d'entrée (bg.js, messages d'un script de contenu d'un portail).
async function bgInvestir(msg) {
  if (!(await bgiAutorise())) return { erreur: "autorisation", message: "Section « Investir » : accès à tabular-api.data.gouv.fr et loyerconforme.com non accordé (facultatif, dans les réglages de l'extension)." };
  try {
    if (msg.t === "loyer") return await bgiLoyer(msg);
    return await bgiEncadrement(msg);
  } catch (e) {
    return { erreur: "reseau", message: `${msg.t === "loyer" ? "Loyers de la commune" : "Encadrement des loyers"} : données indisponibles (${String(e && e.message || e).slice(0, 80)}).` };
  }
}

if (typeof module !== "undefined") module.exports = { BGI_CLES, BGI_ORIGINES, bgiReduire, bgiChoisir, bgiEffacer };
