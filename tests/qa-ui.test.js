// Réseau simulé des tests d'interface (scripts/qa/reseau.js) et cohérence des fixtures tests/fixtures/ui/ avec index.html.
// (La suite d'interface elle-même, scripts/qa/ui.js, demande Chromium : workflow tests-ui.yml.)
const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const R = require("../scripts/qa/reseau.js");

const racine = path.join(__dirname, "..");
const FX = path.join(racine, "tests", "fixtures", "ui");

test("chercher : clé exacte (ordre des paramètres indifférent), sinon réponse voisine de même chemin et mêmes noms de paramètres", () => {
  const E = [
    { m: "GET", u: "https://a.fr/api/x?b=2&a=1", s: 200 },
    { m: "GET", u: "https://a.fr/api/x?a=9&b=2", s: 201 },
    { m: "GET", u: "https://a.fr/api/y?a=1", s: 202 },
    { m: "POST", u: "https://a.fr/api/x?a=1&b=2", s: 203 },
  ];
  assert.deepEqual(R.chercher(E, "GET", "https://a.fr/api/x?a=1&b=2"), { entree: E[0], exacte: true });
  assert.deepEqual(R.chercher(E, "GET", "https://a.fr/api/x?a=9&b=3"), { entree: E[1], exacte: false }); // a=9 en commun
  assert.equal(R.chercher(E, "GET", "https://a.fr/api/x?a=1"), null);           // noms de paramètres différents
  assert.equal(R.chercher(E, "GET", "https://b.fr/api/x?a=1&b=2"), null);       // autre hôte
  assert.equal(R.chercher(E, "PUT", "https://a.fr/api/x?a=1&b=2"), null);       // autre méthode
  assert.equal(R.chercher(E, "post", "https://a.fr/api/x?b=2&a=1").entree, E[3]);
});

test("reduire : résultats, objets GeoJSON et mutations DVF tronqués ; lien de page suivante retiré ; JSON servi en text/html lu", () => {
  const res = { total: 900, next: "https://x/page2", results: Array.from({ length: 100 }, (_, i) => ({ i })) };
  const r = JSON.parse(R.reduire("https://data.ademe.fr/x", "application/json", JSON.stringify(res)));
  assert.equal(r.results.length, R.MAX_RESULTATS);
  assert.equal(r.next, undefined);
  assert.equal(r.total, 900);
  const dvf = JSON.parse(R.reduire("https://app.dvf.etalab.gouv.fr/api/mutations3/59350/000HR", "text/html; charset=utf-8",
    JSON.stringify({ mutations: Array.from({ length: 200 }, (_, i) => ({ i })) })));
  assert.equal(dvf.mutations.length, R.MAX_MUTATIONS);
  const pano = JSON.parse(R.reduire("https://api.panoramax.xyz/api/search?bbox=1", "application/geo+json",
    JSON.stringify({ type: "FeatureCollection", features: Array.from({ length: 50 }, () => ({ properties: {} })) })));
  assert.ok(pano.features.length < R.MAX_RESULTATS);
  const petit = JSON.stringify({ results: [1, 2] });
  assert.equal(R.reduire("https://x", "application/json", petit), petit); // inchangé, octet pour octet
  assert.equal(R.reduire("https://x", "text/html", "<html>"), "<html>");
  assert.equal(R.reduire("https://x", "application/json", "{illisible"), "{illisible");
});

test("reduire : encadrement (Loyer Conforme) limité au territoire de Lille, CSV à champs multilignes compris", () => {
  const csv = 'territoire,territoire_nom,zone\nparis,Paris,1\nlille,"Lille\nHellemmes, Lomme",1\nlille,"Lille",2\nbordeaux,Bordeaux,3\n';
  assert.equal(R.reduire("https://loyerconforme.com/f.csv", "text/csv", csv), 'territoire,territoire_nom,zone\nlille,"Lille\nHellemmes, Lomme",1\nlille,"Lille",2\n');
  assert.deepEqual(R.enregistrementsCsv('a,b\r\n"x\ny",2\r\n').map(e => e.premier), ["a", "x\ny"]);
  const gj = { type: "FeatureCollection", features: [{ properties: { territoire: "paris" } }, { properties: { territoire: "lille" } }] };
  assert.deepEqual(JSON.parse(R.reduire("https://loyerconforme.com/z.geojson", "application/geo+json", JSON.stringify(gj))).features,
    [{ properties: { territoire: "lille" } }]);
  assert.equal(R.reduire("https://x/autre.csv", "text/csv", "a,b\n1,2\n"), "a,b\n1,2\n"); // CSV sans colonne territoire : inchangé
});

test("en-tête CORS rejoué tel qu'enregistré (origine de la page remplacée par celle de l'exécution, absent : aucun)", () => {
  assert.deepEqual(R.entetesEntree({ acao: "*" }, "http://127.0.0.1:1"), { "access-control-allow-origin": "*" });
  assert.deepEqual(R.entetesEntree({ acao: R.ORIGINE }, "http://127.0.0.1:2"), { "access-control-allow-origin": "http://127.0.0.1:2" });
  assert.deepEqual(R.entetesEntree({}, "http://127.0.0.1:3"), {});
  // Fixtures : aucune origine locale figée (port de l'enregistrement)
  for (const e of R.lireMagasin(FX).entrees) assert.ok(!/127\.0\.0\.1|localhost/.test(e.acao || ""), e.u);
});

test("images simulées : tuiles et photos oui, images du CDN (contrôles Leaflet) non", () => {
  assert.ok(R.estImageSimulee("https://tile.openstreetmap.org/1/2/3.png", "image"));
  assert.ok(!R.estImageSimulee("https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/images/layers.png", "image"));
  assert.ok(!R.estImageSimulee("https://data.ademe.fr/x", "fetch"));
  assert.equal(R.PNG_1PX.subarray(1, 4).toString(), "PNG");
});

test("fixtures : enregistrées, corps présents, aucun corps orphelin, URL en https", () => {
  const m = R.lireMagasin(FX);
  assert.ok(m.enregistre && m.entrees.length > 20, "lancer node scripts/qa/ui.js --enregistrer");
  const utiles = new Set();
  for (const e of m.entrees) {
    assert.match(e.u, /^https:\/\//, e.u);
    if (e.f) { utiles.add(e.f); assert.ok(fs.existsSync(path.join(FX, "corps", e.f)), e.f); }
  }
  for (const f of fs.readdirSync(path.join(FX, "corps"))) assert.ok(utiles.has(f), `corps orphelin : ${f}`);
  for (const f of ["meta.json", "59/59350.json", "59/59009.json"]) assert.ok(fs.existsSync(path.join(FX, "communes", f)), f);
});

test("fixtures : scripts et styles du CDN conformes à l'empreinte SRI d'index.html (sinon : réenregistrer)", () => {
  const html = fs.readFileSync(path.join(racine, "index.html"), "utf8");
  const m = R.lireMagasin(FX);
  const cdn = [...html.matchAll(/<(?:script|link)[^>]+(?:src|href)="(https:\/\/cdnjs\.cloudflare\.com\/[^"]+)"[^>]*integrity="(sha384-[^"]+)"/g)];
  assert.ok(cdn.length >= 3);
  for (const [, url, sri] of cdn) {
    const t = R.chercher(m.entrees, "GET", url);
    assert.ok(t && t.exacte, `fixture absente : ${url}`);
    const h = "sha384-" + crypto.createHash("sha384").update(R.corpsEntree(FX, t.entree)).digest("base64");
    assert.equal(h, sri, url);
  }
});

test("ajouterEntree : la réponse à une requête avec Origin n'est jamais remplacée par celle d'une requête sans Origin (même URL)", () => {
  const dir = fs.mkdtempSync(path.join(require("node:os").tmpdir(), "qa-ui-"));
  try {
    const u = "https://api.exemple.fr/x?a=1", base = { m: "GET", u, s: 200, t: "application/json", corps: Buffer.from("{}") };
    // Sans Origin puis avec : la seconde (avec en-tête CORS) l'emporte.
    const m1 = { entrees: [] };
    R.ajouterEntree(dir, m1, { ...base });
    R.ajouterEntree(dir, m1, { ...base, acao: "*", avecOrigine: true });
    assert.equal(m1.entrees.length, 1);
    assert.equal(m1.entrees[0].acao, "*");
    // Avec Origin puis sans : la première est gardée (avant correction, la dernière réponse l'emportait et l'acao était perdu).
    const m2 = { entrees: [] };
    R.ajouterEntree(dir, m2, { ...base, acao: R.ORIGINE, avecOrigine: true });
    const e = R.ajouterEntree(dir, m2, { ...base, corps: Buffer.from('{"autre":1}') });
    assert.equal(m2.entrees.length, 1);
    assert.equal(m2.entrees[0].acao, R.ORIGINE);
    assert.equal(m2.entrees[0].b, "{}");
    assert.equal(e, m2.entrees[0]);
    // Deux requêtes avec Origin, ou deux sans : la dernière l'emporte.
    R.ajouterEntree(dir, m2, { ...base, acao: "*", avecOrigine: true });
    assert.equal(m2.entrees[0].acao, "*");
    const m3 = { entrees: [] };
    R.ajouterEntree(dir, m3, { ...base, acao: "*" });
    R.ajouterEntree(dir, m3, { ...base });
    assert.equal(m3.entrees[0].acao, undefined);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test("raisonsPreflight : requêtes CORS simples (Fetch) acceptées, méthodes et en-têtes non simples relevés", () => {
  // En-têtes posés par le navigateur (Chromium, requête fetch interceptée) : ignorés.
  assert.deepEqual(R.raisonsPreflight("GET", { accept: "*/*", referer: "http://127.0.0.1:1/", "user-agent": "Mozilla/5.0",
    "sec-ch-ua": '"Chromium";v="140"', "sec-ch-ua-mobile": "?0", "sec-ch-ua-platform": '"Windows"', origin: "http://127.0.0.1:1" }), []);
  assert.deepEqual(R.raisonsPreflight("post", { "content-type": "text/plain;charset=UTF-8" }), []);
  assert.deepEqual(R.raisonsPreflight("HEAD", { "Accept-Language": "fr-FR,fr;q=0.9", range: "bytes=0-99" }), []);
  assert.deepEqual(R.raisonsPreflight("PUT", {}), ["méthode PUT"]);
  assert.deepEqual(R.raisonsPreflight("GET", { "X-Requested-With": "XMLHttpRequest" }), ["en-tête x-requested-with"]);
  assert.deepEqual(R.raisonsPreflight("GET", { Authorization: "Bearer x" }), ["en-tête authorization"]);
  assert.deepEqual(R.raisonsPreflight("POST", { "content-type": "application/json" }), ["en-tête content-type: application/json"]);
  assert.deepEqual(R.raisonsPreflight("GET", { accept: "application/json(" }), ["en-tête accept: application/json("]);
  assert.deepEqual(R.raisonsPreflight("GET", { range: "bytes=0-1,5-6" }), ["en-tête range: bytes=0-1,5-6"]);
  assert.equal(R.raisonsPreflight("GET", { accept: "a".repeat(129) }).length, 1);
  assert.deepEqual(R.raisonsPreflight("GET", { priority: "u=1" }), ["en-tête priority"]);
  const long = { accept: "a".repeat(128), "accept-language": "b".repeat(128), "content-language": "c".repeat(128) };
  assert.deepEqual(R.raisonsPreflight("GET", long), []);
  // Même nom répété sous plusieurs casses (valeurs combinées par le navigateur) : 9 × 128 octets > 1024.
  const casses = ["accept", "Accept", "ACCEPT", "aCcept", "acCept", "accEpt", "accePt", "accepT", "ACcept"];
  assert.deepEqual(R.raisonsPreflight("GET", Object.fromEntries(casses.map(c => [c, "a".repeat(128)]))), ["en-têtes « safelisted » de 1152 octets (> 1024)"]);
  assert.deepEqual(R.PREFLIGHTS_PREVUS, [], "preflight prévu : le documenter ici et dans scripts/qa/reseau.js");
  const prevus = [{ hote: /^api\.x\.fr$/, raison: /^en-tête authorization$/, pourquoi: "test" }];
  assert.equal(R.preflightPrevu("https://api.x.fr/a", "en-tête authorization", prevus), prevus[0]);
  assert.equal(R.preflightPrevu("https://api.y.fr/a", "en-tête authorization", prevus), null);
});
