// ---------------------------------------------------------------------------
// Cache IndexedDB avec durée de validité (base « dpef-cache », un seul magasin).
// Disposition : deux enregistrements par entrée — « d:<clé> » { v, exp } (valeur) et « m:<clé> » { k, t, exp, size } (métadonnées
// légères, seules lues par l'entretien pour ne pas charger les valeurs). Tout est « au mieux » : si IndexedDB est indisponible
// (navigation privée, file://, quota dépassé, base bloquée), cacheGet renvoie undefined, cacheSet renvoie false et
// cacheFetchText / cacheFetchJson font simplement la requête réseau. Une erreur n'est jamais mise en cache.
// La logique pure (clé, péremption, choix des entrées à évincer) est testée sans IndexedDB (tests/cache.test.js).
// ---------------------------------------------------------------------------
const CACHE_DB = "dpef-cache", CACHE_STORE = "entries", CACHE_VERSION = "v1";
const CACHE_MAX_ENTREES = 300;   // nombre d'entrées conservées au maximum
const CACHE_MAX_OCTETS = 20e6;   // taille cumulée approximative (caractères) conservée au maximum
const CACHE_MAX_ENTREE = 5e6;    // une valeur plus grosse n'est pas mise en cache
const CACHE_JOUR = 864e5;
const CACHE_DELAI = 2000;        // au-delà, une opération IndexedDB est abandonnée (repli sur le réseau)
const CACHE_LRU_PAS = 36e5;      // la date d'accès n'est réécrite qu'au plus une fois par heure et par entrée

// Clé de cache : version du format + parties jointes (changer CACHE_VERSION invalide tout l'existant).
function cacheKey(...parts) { return [CACHE_VERSION, ...parts.map(p => String(p ?? ""))].join("|"); }

// Entrée périmée ? (exp = date d'expiration en ms ; une entrée sans date valide est considérée comme périmée.)
function cacheExpired(rec, now = Date.now()) { return !rec || !(Number(rec.exp) > now); }

// Taille approximative d'une valeur (nombre de caractères du texte ou du JSON).
function cacheTaille(v) {
  if (typeof v === "string") return v.length;
  try { return JSON.stringify(v)?.length ?? 0; } catch { return Infinity; }
}

// Clés à supprimer à partir des métadonnées [{ k, t, exp, size }] : d'abord les entrées périmées, puis les moins récemment utilisées (t = dernier accès)
// tant que le nombre d'entrées ou la taille cumulée dépasse les bornes.
function cachePlanEviction(metas, { now = Date.now(), maxEntries = CACHE_MAX_ENTREES, maxBytes = CACHE_MAX_OCTETS } = {}) {
  const out = [], keep = [];
  for (const m of metas || []) (cacheExpired(m, now) ? out : keep).push(m);
  keep.sort((a, b) => (a.t || 0) - (b.t || 0));
  let n = keep.length, bytes = keep.reduce((s, m) => s + (Number(m.size) || 0), 0);
  for (const m of keep) {
    if (n <= maxEntries && bytes <= maxBytes) break;
    out.push(m); n--; bytes -= Number(m.size) || 0;
  }
  return out.map(m => m.k);
}

// ---- Accès IndexedDB (interface minimale, remplaçable dans les tests) : { get(k), put(k, rec), metas(), del(keys) } ----
const idbReq = r => new Promise((ok, ko) => { r.onsuccess = () => ok(r.result); r.onerror = () => ko(r.error); });
const idbDone = tx => new Promise((ok, ko) => { tx.oncomplete = () => ok(); tx.onerror = tx.onabort = () => ko(tx.error); });

function cacheIdbBackend(db) {
  const store = mode => { const tx = db.transaction(CACHE_STORE, mode); return [tx, tx.objectStore(CACHE_STORE)]; };
  return {
    async get(k) { // { v, exp, t } ou undefined ; t (dernier accès) vient des métadonnées
      const [, s] = store("readonly");
      const [d, m] = await Promise.all([idbReq(s.get("d:" + k)), idbReq(s.get("m:" + k))]);
      return d ? { ...d, t:m?.t } : undefined;
    },
    async touch(k, t) { // met à jour la date d'accès (métadonnées seules : la valeur n'est pas réécrite)
      const [tx, s] = store("readwrite");
      const m = await idbReq(s.get("m:" + k));
      if (m) s.put({ ...m, t }, "m:" + k);
      return idbDone(tx);
    },
    async put(k, rec) {
      const [tx, s] = store("readwrite");
      s.put({ v:rec.v, exp:rec.exp }, "d:" + k);
      s.put({ k, t:rec.t, exp:rec.exp, size:rec.size }, "m:" + k);
      return idbDone(tx);
    },
    async metas() { const [, s] = store("readonly"); return idbReq(s.getAll(IDBKeyRange.bound("m:", "m;"))); },
    async del(keys) {
      if (!keys.length) return;
      const [tx, s] = store("readwrite");
      for (const k of keys) { s.delete("d:" + k); s.delete("m:" + k); }
      return idbDone(tx);
    },
  };
}

function cacheOpenIdb() {
  return new Promise(resolve => {
    try {
      if (typeof indexedDB === "undefined" || !indexedDB) return resolve(null);
      const req = indexedDB.open(CACHE_DB, 1);
      req.onupgradeneeded = () => { try { req.result.createObjectStore(CACHE_STORE); } catch {} };
      req.onsuccess = () => {
        const db = req.result;
        db.onversionchange = () => { db.close(); cacheBackendP = null; };
        resolve(cacheIdbBackend(db));
      };
      req.onerror = e => { try { e.preventDefault(); } catch {} resolve(null); };
      req.onblocked = () => resolve(null);
    } catch { resolve(null); }
  });
}

let cacheBackendP = null;
// Abandonne une opération qui ne répond pas (ouverture bloquée, Safari…) : le rejet fait retomber sur le réseau.
let cacheDelaiMs = CACHE_DELAI;
function cacheDelai(p) {
  let t;
  return Promise.race([p, new Promise((_, ko) => { t = setTimeout(() => ko(new Error("cache : délai dépassé")), cacheDelaiMs); t.unref?.(); })])
    .finally(() => clearTimeout(t));
}
function cacheSetDelai(ms) { cacheDelaiMs = ms; }
// Ouverture bornée : sans réponse dans le délai, le cache est désactivé pour la session (null).
const cacheBackend = () => cacheBackendP || (cacheBackendP = cacheDelai(cacheOpenIdb()).catch(() => null));
// Pour les tests : impose une implémentation (ou null pour simuler « IndexedDB indisponible »).
function cacheSetBackend(b) { cacheBackendP = Promise.resolve(b); }

// Valeur en cache, ou undefined (absente, périmée, ou cache indisponible). Ne lève jamais.
async function cacheGet(cle) {
  try {
    const b = await cacheBackend(); if (!b) return undefined;
    const rec = await cacheDelai(b.get(cle));
    if (!rec) return undefined;
    if (cacheExpired(rec)) { b.del([cle]).catch(() => {}); return undefined; }
    // LRU : l'éviction retire les entrées les moins récemment lues (écriture de la date d'accès limitée, sans attendre).
    const now = Date.now();
    if (b.touch && !(now - (rec.t || 0) < CACHE_LRU_PAS)) b.touch(cle, now).catch(() => {});
    return rec.v;
  } catch { return undefined; }
}

// Enregistre une valeur pour ttlMs millisecondes (taille optionnelle : sinon estimée). → true si enregistrée ; ne lève jamais.
async function cacheSet(cle, valeur, ttlMs, taille) {
  try {
    if (valeur === undefined || !(ttlMs > 0)) return false;
    const b = await cacheBackend(); if (!b) return false;
    const size = taille ?? cacheTaille(valeur);
    if (!(size <= CACHE_MAX_ENTREE)) return false;
    const now = Date.now();
    await cacheDelai(b.put(cle, { v:valeur, t:now, exp:now + ttlMs, size }));
    cachePlanifier();
    return true;
  } catch { return false; }
}

// Entretien : supprime les entrées périmées puis les plus anciennes au-delà des bornes. Ne lève jamais.
async function cacheEntretien(opts) {
  try {
    const b = await cacheBackend(); if (!b) return 0;
    const keys = cachePlanEviction(await cacheDelai(b.metas()), opts);
    await cacheDelai(b.del(keys));
    return keys.length;
  } catch { return 0; }
}
let cacheTimer = 0;
function cachePlanifier(delai = 5000) {
  if (cacheTimer || typeof setTimeout !== "function") return;
  cacheTimer = setTimeout(() => { cacheTimer = 0; cacheEntretien(); }, delai);
  cacheTimer.unref?.();
}

// Texte d'une URL, via le cache. opts : nom (préfixe du message d'erreur : « nom HTTP 500 »), si404 (texte à retenir et à mettre en cache
// pour un 404 ; sinon le 404 est une erreur), valider(texte) (lève pour refuser un contenu inutilisable : il n'est alors pas mis en cache),
// cle (clé personnalisée), init (options de fetch), ttlSelon(texte) (durée de conservation selon le contenu, en ms, à la place de
// ttlMs : réponse vide gardée moins longtemps, par exemple). Les erreurs réseau / HTTP / de validation ne sont jamais mises en cache.
async function cacheFetchText(url, ttlMs, opts = {}) {
  const cle = opts.cle || cacheKey(url);
  const hit = await cacheGet(cle);
  if (typeof hit === "string") return hit;
  const res = await fetch(url, opts.init);
  let text;
  if (res.status === 404 && opts.si404 !== undefined) text = opts.si404;
  else {
    if (!res.ok) throw new Error(`${opts.nom ? opts.nom + " " : ""}HTTP ${res.status}`);
    text = await res.text();
  }
  if (opts.valider) opts.valider(text);
  const ttl = typeof opts.ttlSelon === "function" ? opts.ttlSelon(text) : ttlMs;
  await cacheSet(cle, text, Number.isFinite(ttl) && ttl > 0 ? ttl : ttlMs, text.length);
  return text;
}
// Idem, avec analyse JSON (un contenu non JSON n'est pas mis en cache).
async function cacheFetchJson(url, ttlMs, opts = {}) {
  return JSON.parse(await cacheFetchText(url, ttlMs, { ...opts, valider: t => { JSON.parse(t); opts.valider?.(t); } }));
}

// Purge au démarrage, sans bloquer le chargement de la page.
if (typeof window !== "undefined" && typeof indexedDB !== "undefined") cachePlanifier(3000);

if (typeof module !== "undefined") module.exports = { cacheKey, cacheExpired, cacheTaille, cachePlanEviction, cacheGet, cacheSet, cacheEntretien,
  cacheFetchText, cacheFetchJson, cacheSetBackend, cacheSetDelai, CACHE_MAX_ENTREES, CACHE_MAX_OCTETS, CACHE_JOUR };
