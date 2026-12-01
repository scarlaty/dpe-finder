// Cache IndexedDB : logique pure (clé, péremption, éviction) et comportement avec un magasin en mémoire ou sans magasin (repli).
const test = require("node:test");
const assert = require("node:assert/strict");
const C = require("../js/cache.js");

// Magasin en mémoire respectant l'interface de cacheIdbBackend.
function memBackend() {
  const d = new Map(), m = new Map();
  return {
    d, m,
    async get(k) { const x = d.get(k); return x ? { ...x, t:m.get(k)?.t } : undefined; },
    async touch(k, t) { const x = m.get(k); if (x) x.t = t; },
    async put(k, rec) { d.set(k, { v:rec.v, exp:rec.exp }); m.set(k, { k, t:rec.t, exp:rec.exp, size:rec.size }); },
    async metas() { return [...m.values()]; },
    async del(keys) { for (const k of keys) { d.delete(k); m.delete(k); } },
  };
}
const withFetch = (impl, fn) => async () => {
  const old = globalThis.fetch; globalThis.fetch = impl;
  try { await fn(); } finally { globalThis.fetch = old; }
};
const resp = (status, body = "") => ({ status, ok:status >= 200 && status < 300, text: async () => body });

test("cacheKey : version du format et parties jointes", () => {
  assert.equal(C.cacheKey("a", 1, null), "v1|a|1|");
  assert.notEqual(C.cacheKey("https://x/y?a=1"), C.cacheKey("https://x/y?a=2"));
});

test("cacheExpired : borne, date absente ou invalide", () => {
  assert.equal(C.cacheExpired({ exp:1000 }, 999), false);
  assert.equal(C.cacheExpired({ exp:1000 }, 1000), true);
  assert.equal(C.cacheExpired({ exp:1000 }, 1001), true);
  assert.equal(C.cacheExpired({}, 0), true);
  assert.equal(C.cacheExpired({ exp:"x" }, 0), true);
  assert.equal(C.cacheExpired(undefined, 0), true);
});

test("cacheTaille : texte, objet, valeur non sérialisable", () => {
  assert.equal(C.cacheTaille("abcd"), 4);
  assert.equal(C.cacheTaille({ a:1 }), 7);
  const c = {}; c.c = c;
  assert.equal(C.cacheTaille(c), Infinity);
});

test("cachePlanEviction : périmées d'abord, puis les plus anciennes au-delà du nombre maximal", () => {
  const now = 1000;
  const metas = [
    { k:"vieux", t:1, exp:5000, size:1 }, { k:"perime", t:2, exp:900, size:1 },
    { k:"milieu", t:5, exp:5000, size:1 }, { k:"recent", t:9, exp:5000, size:1 }];
  assert.deepEqual(C.cachePlanEviction(metas, { now, maxEntries:10 }), ["perime"]);
  assert.deepEqual(C.cachePlanEviction(metas, { now, maxEntries:2 }), ["perime", "vieux"]);
  assert.deepEqual(C.cachePlanEviction(metas, { now, maxEntries:0 }), ["perime", "vieux", "milieu", "recent"]);
  assert.deepEqual(C.cachePlanEviction([], { now }), []);
  assert.deepEqual(C.cachePlanEviction(null, { now }), []);
});

test("cachePlanEviction : borne de taille cumulée, on retire les plus anciennes jusqu'à passer sous la borne", () => {
  const metas = [{ k:"a", t:1, exp:9e9, size:600 }, { k:"b", t:2, exp:9e9, size:600 }, { k:"c", t:3, exp:9e9, size:600 }];
  assert.deepEqual(C.cachePlanEviction(metas, { now:0, maxBytes:1200 }), ["a"]);
  assert.deepEqual(C.cachePlanEviction(metas, { now:0, maxBytes:700 }), ["a", "b"]);
  assert.deepEqual(C.cachePlanEviction(metas, { now:0, maxBytes:5000 }), []);
});

test("cacheSet / cacheGet : aller-retour, péremption, purge paresseuse", async () => {
  const b = memBackend(); C.cacheSetBackend(b);
  assert.equal(await C.cacheGet("k"), undefined);
  assert.equal(await C.cacheSet("k", { a:1 }, 60000), true);
  assert.deepEqual(await C.cacheGet("k"), { a:1 });
  assert.equal(await C.cacheSet("nul", null, 60000), true);
  assert.equal(await C.cacheGet("nul"), null); // une valeur null se distingue d'une absence
  b.d.get("k").exp = Date.now() - 1; // expirée
  assert.equal(await C.cacheGet("k"), undefined);
  await new Promise(r => setImmediate(r));
  assert.equal(b.d.has("k"), false);
});

test("cacheSet : refuse durée nulle, valeur undefined et valeur trop grosse", async () => {
  const b = memBackend(); C.cacheSetBackend(b);
  assert.equal(await C.cacheSet("a", 1, 0), false);
  assert.equal(await C.cacheSet("a", undefined, 1000), false);
  assert.equal(await C.cacheSet("a", "x".repeat(6e6), 1000), false);
  assert.equal(b.d.size, 0);
});

test("cacheEntretien : supprime les périmées et évince les plus anciennes", async () => {
  const b = memBackend(); C.cacheSetBackend(b);
  const now = Date.now();
  for (const [k, t, exp] of [["p", 1, now - 5], ["a", 2, now + 1e6], ["b", 3, now + 1e6], ["c", 4, now + 1e6]]) {
    b.d.set(k, { v:k, exp }); b.m.set(k, { k, t, exp, size:1 });
  }
  assert.equal(await C.cacheEntretien({ maxEntries:2 }), 2);
  assert.deepEqual([...b.d.keys()].sort(), ["b", "c"]);
});

test("repli : sans IndexedDB, get/set sont silencieux et la requête réseau se fait", withFetch(async () => resp(200, '{"x":1}'), async () => {
  C.cacheSetBackend(null);
  assert.equal(await C.cacheGet("k"), undefined);
  assert.equal(await C.cacheSet("k", "v", 1000), false);
  assert.equal(await C.cacheEntretien(), 0);
  assert.deepEqual(await C.cacheFetchJson("https://x/a", 1000), { x:1 });
}));

test("repli : un magasin qui échoue (quota, base fermée) n'empêche ni la lecture ni la requête", withFetch(async () => resp(200, "texte"), async () => {
  const boom = async () => { throw new Error("QuotaExceededError"); };
  C.cacheSetBackend({ get:boom, put:boom, metas:boom, del:boom });
  assert.equal(await C.cacheGet("k"), undefined);
  assert.equal(await C.cacheSet("k", "v", 1000), false);
  assert.equal(await C.cacheFetchText("https://x/b", 1000), "texte");
}));

test("cacheFetchText : deuxième appel servi par le cache, sans requête", async () => {
  const b = memBackend(); C.cacheSetBackend(b);
  let n = 0;
  await withFetch(async () => { n++; return resp(200, "abc"); }, async () => {
    assert.equal(await C.cacheFetchText("https://x/c", 60000), "abc");
    assert.equal(await C.cacheFetchText("https://x/c", 60000), "abc");
  })();
  assert.equal(n, 1);
});

test("cacheFetchText : ttlSelon fixe la durée selon le contenu (réponse IRIS vide gardée un jour, n7)", async () => {
  const V = require("../js/verdict.js");
  const b = memBackend(); C.cacheSetBackend(b);
  const vide = JSON.stringify({ features: [] }), un = JSON.stringify({ features: [{ properties: { code_iris: "593500101" } }] });
  const t0 = Date.now();
  await withFetch(async u => resp(200, u.endsWith("vide") ? vide : un), async () => {
    await C.cacheFetchText("https://x/iris-vide", V.VD_IRIS_TTL, { ttlSelon: V.verdictIrisTtl });
    await C.cacheFetchText("https://x/iris-un", V.VD_IRIS_TTL, { ttlSelon: V.verdictIrisTtl });
    await C.cacheFetchText("https://x/sans", 5000, { ttlSelon: () => NaN }); // durée invalide : ttlMs
  })();
  const exp = k => b.m.get(C.cacheKey(k)).exp - t0;
  assert.ok(exp("https://x/iris-vide") <= V.VD_IRIS_TTL_VIDE + 1000 && exp("https://x/iris-vide") > V.VD_IRIS_TTL_VIDE - 60000);
  assert.ok(exp("https://x/iris-un") > V.VD_IRIS_TTL - 60000);
  assert.ok(exp("https://x/sans") <= 6000);
  assert.equal(V.verdictIrisTtl("pas du json"), V.VD_IRIS_TTL_VIDE);
  assert.equal(V.verdictIrisTtl(JSON.stringify({ features: [{}, {}] })), V.VD_IRIS_TTL_VIDE);
});

test("cacheFetchText : une erreur HTTP n'est jamais mise en cache et porte le nom de la source", async () => {
  const b = memBackend(); C.cacheSetBackend(b);
  await withFetch(async () => resp(500), async () => {
    await assert.rejects(C.cacheFetchText("https://x/d", 1000, { nom:"DVF" }), /DVF HTTP 500/);
    await assert.rejects(C.cacheFetchText("https://x/d", 1000), /^Error: HTTP 500$/);
  })();
  assert.equal(b.d.size, 0);
  await withFetch(async () => resp(404), async () => {
    await assert.rejects(C.cacheFetchText("https://x/e", 1000), /HTTP 404/);
  })();
  assert.equal(b.d.size, 0);
});

test("cacheFetchText : si404 est mis en cache ; une erreur réseau ne l'est pas", async () => {
  const b = memBackend(); C.cacheSetBackend(b);
  await withFetch(async () => resp(404), async () => {
    assert.deepEqual(await C.cacheFetchJson("https://x/f", 1000, { si404:'{"mutations":[]}' }), { mutations:[] });
  })();
  assert.equal(b.d.size, 1);
  await withFetch(async () => { throw new TypeError("Failed to fetch"); }, async () => {
    await assert.rejects(C.cacheFetchText("https://x/g", 1000), /Failed to fetch/);
  })();
  assert.equal(b.d.size, 1);
});

test("cacheFetchJson / valider : un contenu inutilisable n'est pas mis en cache", async () => {
  const b = memBackend(); C.cacheSetBackend(b);
  await withFetch(async () => resp(200, "<html>erreur</html>"), async () => {
    await assert.rejects(C.cacheFetchJson("https://x/h", 1000));
    await assert.rejects(C.cacheFetchText("https://x/h", 1000, { valider: () => { throw new Error("vide"); } }), /vide/);
  })();
  assert.equal(b.d.size, 0);
});

test("délai : un magasin qui ne répond jamais ne bloque ni cacheGet, ni cacheSet, ni la requête réseau", withFetch(async () => resp(200, "reseau"), async () => {
  const jamais = () => new Promise(() => {});
  C.cacheSetBackend({ get:jamais, put:jamais, metas:jamais, del:jamais });
  C.cacheSetDelai(30);
  // Le minuteur du délai est « unref » (sans effet dans un navigateur) : sous Node 22, une boucle d'événements sans autre
  // minuteur se termine avant son échéance et le test échoue. Un intervalle normal garde la boucle active pendant le test.
  const garde = setInterval(() => {}, 1000);
  try {
    assert.equal(await C.cacheGet("k"), undefined);
    assert.equal(await C.cacheSet("k", "v", 1000), false);
    assert.equal(await C.cacheEntretien(), 0);
    assert.equal(await C.cacheFetchText("https://x/i", 1000), "reseau");
  } finally { clearInterval(garde); C.cacheSetDelai(2000); }
}));

test("LRU : une lecture met à jour la date d'accès, l'éviction retire donc l'entrée la moins récemment lue", async () => {
  const b = memBackend(); C.cacheSetBackend(b);
  const now = Date.now(), vieux = now - 5 * 36e5;
  for (const [k, t] of [["a", vieux], ["b", vieux + 1000], ["c", vieux + 2000]]) {
    b.d.set(k, { v:k, exp:now + 1e6 }); b.m.set(k, { k, t, exp:now + 1e6, size:1 });
  }
  assert.equal(await C.cacheGet("a"), "a"); // « a », la plus ancienne, vient d'être lue
  await new Promise(r => setImmediate(r));
  assert.ok(b.m.get("a").t >= now);
  assert.equal(await C.cacheEntretien({ maxEntries:2 }), 1);
  assert.deepEqual([...b.d.keys()].sort(), ["a", "c"]);
});

test("LRU : pas de réécriture si l'accès est récent", async () => {
  const b = memBackend(); C.cacheSetBackend(b);
  await C.cacheSet("k", "v", 1e6);
  const t0 = b.m.get("k").t;
  let touched = 0; const touch = b.touch; b.touch = async (...a) => { touched++; return touch(...a); };
  await C.cacheGet("k");
  assert.equal(touched, 0);
  assert.equal(b.m.get("k").t, t0);
});
