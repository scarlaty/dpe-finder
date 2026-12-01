// Recommandation A8 : extraits d'encadrement précalculés (scripts/encadrement/extraits.js) et lecture prioritaire par js/encadrement.js,
// avec repli sur la source Loyer Conforme (fichier absent, file://, millésime non précalculé, extrait invalide).
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const E = require("../js/encadrement.js");
const X = require("../scripts/encadrement/extraits.js");

const FX = f => fs.readFileSync(path.join(__dirname, "fixtures", "encadrement", f), "utf8");
const zonages = () => JSON.stringify({ type: "FeatureCollection",
  features: [...JSON.parse(FX("zonage-lille.geojson")).features, ...JSON.parse(FX("zonage-plaine-commune.geojson")).features] });
const TEXTES = () => ({ "communes.csv": FX("communes.csv"), "arretes.csv": FX("arretes.csv"), "loyers-reference.csv": FX("loyers-reference.csv"), "zonages.geojson": zonages() });
const LIM = { ...X.LIMITES, territoiresMin: 2 };
const OPT = { date: "2026-12-01", genereLe: "2026-12-01T00:00:00.000Z", limites: LIM };

test("arretesRetenus : arrêté choisi par le navigateur (actif, échu, à venir) puis ceux qui ne sont pas terminés", () => {
  const A = (m, d, f) => ({ territoire: "t", millesime: m, date_debut: d, date_fin: f });
  const l = [A("2024", "2024-04-01", "2025-03-31"), A("2025", "2025-04-01", "2026-03-31"), A("2026", "2026-04-01", "2027-03-31"), A("2027", "2027-04-01", "2028-03-31")];
  assert.deepEqual(X.arretesRetenus(l, "t", "2026-12-01").map(a => a.millesime), ["2026", "2027"]);
  // Aucun actif : le dernier échu (comme encArrete), sans les plus anciens
  const echus = [A("2025", "2025-07-15", "2026-07-14"), A("2026", "2026-07-15", "2026-11-24")];
  assert.deepEqual(X.arretesRetenus(echus, "t", "2026-12-01").map(a => a.millesime), ["2026"]);
  assert.deepEqual(X.arretesRetenus([A("2027", "2027-01-01", "")], "t", "2026-12-01").map(a => a.millesime), ["2027"]);
  assert.deepEqual(X.arretesRetenus(l, "autre", "2026-12-01"), []);
});

test("construire : extraits identiques aux filtrats du navigateur, index avec empreintes, licence ODbL", () => {
  const { index, fichiers } = X.construire(TEXTES(), OPT);
  assert.deepEqual(Object.keys(index.territoires).sort(), ["lille", "paris"]); // seuls territoires avec des loyers dans les fixtures
  assert.equal(index.licence, "ODbL-1.0");
  assert.equal(index.attribution, "Loyer Conforme, ODbL");
  const loyers = E.encParseCsv(FX("loyers-reference.csv"));
  const geo = JSON.parse(zonages());
  for (const [t, e] of Object.entries(index.territoires)) {
    const doc = JSON.parse(fichiers[e.fichier]);
    assert.ok(E.encExtraitValide(doc, t), t);
    assert.equal(doc.attribution, "Loyer Conforme, ODbL");
    assert.match(E.encExtraitUrl(index, t), new RegExp(`^data/encadrement/${t}\\.json\\?v=[0-9a-f]{12}$`));
    for (const m of e.millesimes) assert.deepEqual(E.encExtraitLoyers(doc, m), E.encFiltrerLoyers(loyers, t, m), `${t} ${m}`);
    for (const [z, n] of Object.entries(e.zonages)) {
      assert.deepEqual(E.encExtraitZonage(doc, z), E.encFiltrerZonage(geo, t, z));
      assert.equal(n, E.encExtraitZonage(doc, z).length);
    }
  }
  assert.deepEqual(index.territoires.lille.millesimes, ["2026"]);
  assert.deepEqual(index.territoires.lille.zonages, { "lille-2024": 2 });
  // Millésime sans loyers (Lyon, Bordeaux… dans les fixtures) : pas d'extrait, le navigateur ira à la source
  assert.equal(index.territoires.lyon, undefined);
  const n = X.notice(index);
  assert.match(n, /Open Database License \(ODbL\) 1\.0/);
  assert.match(n, /même licence \(partage à l'identique\)/);
  assert.match(n, /Loyer Conforme, ODbL/);
});

test("construire : garde-fous (en-têtes modifiés, GeoJSON, nombre de territoires, taille, territoire inconnu)", () => {
  const T = TEXTES();
  const avec = (k, v) => ({ ...T, [k]: v });
  assert.throws(() => X.construire(avec("loyers-reference.csv", T["loyers-reference.csv"].replace("loyer_reference_majore", "loyer_majore")), OPT),
    e => e instanceof X.GardeFou && /loyers-reference\.csv : en-tête modifié/.test(e.message));
  assert.throws(() => X.construire(avec("arretes.csv", T["arretes.csv"].replace("nb_loyers", "nb_loyers,nouvelle")), OPT), /arretes\.csv : en-tête modifié/);
  assert.throws(() => X.construire(avec("communes.csv", "<html>erreur</html>"), OPT), /communes\.csv : en-tête modifié/);
  assert.throws(() => X.construire(avec("zonages.geojson", "{}"), OPT), /FeatureCollection vide/);
  assert.throws(() => X.construire(avec("zonages.geojson", "<html>"), OPT), /zonages\.geojson illisible/);
  const g = JSON.parse(zonages()); delete g.features[0].properties.zone;
  assert.throws(() => X.construire(avec("zonages.geojson", JSON.stringify(g)), OPT), /propriétés manquantes \(zone\)/);
  assert.throws(() => X.construire(T, { ...OPT, limites: { ...LIM, territoiresMax: 3 } }), /territoires \(attendu entre/);
  assert.throws(() => X.construire(T, { ...OPT, limites: { ...LIM, territoiresMin: 3 } }), /territoires avec des loyers/);
  assert.throws(() => X.construire(T, { ...OPT, limites: { ...LIM, octetsParFichier: 1000 } }), /\.json : .* Mo \(limite/);
  assert.throws(() => X.construire(T, { ...OPT, limites: { ...LIM, octetsTotal: 1000 } }), /au total/);
  const sansParis = T["communes.csv"].split("\n").filter(l => !/,paris,/.test(l)).join("\n");
  assert.throws(() => X.construire(avec("communes.csv", sansParis), OPT), /territoires absents de communes\.csv \(paris\)/);
  // Limites de production cohérentes avec la source actuelle (9 territoires, ~2 Mo)
  assert.ok(X.LIMITES.territoiresMin <= 9 && X.LIMITES.territoiresMax >= 9);
});

test("ecrire + principal : fichiers, index, NOTICE.txt ; --source local", async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "dpe-enc-"));
  try {
    const { index, fichiers } = X.construire(TEXTES(), OPT);
    X.ecrire(tmp, { index, fichiers });
    assert.deepEqual(fs.readdirSync(tmp).sort(), ["NOTICE.txt", "index.json", "lille.json", "paris.json"]);
    assert.deepEqual(JSON.parse(fs.readFileSync(path.join(tmp, "index.json"), "utf8")), index);
    // Source locale à 2 territoires : la limite de production (3) s'applique → garde-fou
    const src = path.join(tmp, "src"); fs.mkdirSync(src);
    for (const [k, v] of Object.entries(TEXTES())) fs.writeFileSync(path.join(src, k), v);
    await assert.rejects(X.principal([path.join(tmp, "out"), "--source", src, "--date", "2026-12-01"]), e => e instanceof X.GardeFou);
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
});

test("lecture côté navigateur (pures) : extrait invalide ou incomplet → null (repli sur la source)", () => {
  const { index, fichiers } = X.construire(TEXTES(), OPT);
  const doc = JSON.parse(fichiers["lille.json"]);
  assert.equal(E.encExtraitValide(doc, "paris"), false);
  assert.equal(E.encExtraitValide({ ...doc, format: 2 }, "lille"), false);
  assert.equal(E.encExtraitValide({ ...doc, colonnes: doc.colonnes.slice(1) }, "lille"), false);
  assert.equal(E.encExtraitValide(null, "lille"), false);
  assert.equal(E.encExtraitLoyers(doc, "2025"), null);                 // millésime non précalculé
  assert.equal(E.encExtraitLoyers({ ...doc, loyers: { 2026: [] } }, "2026"), null);
  assert.equal(E.encExtraitLoyers({ ...doc, loyers: { 2026: [["1"]] } }, "2026"), null);
  assert.equal(E.encExtraitLoyers(doc, "constructor"), null);          // pas de clé héritée
  assert.equal(E.encExtraitZonage(doc, "lille-2020"), null);
  assert.deepEqual(E.encExtraitZonage({ ...doc, zonages: { grenoble: [] } }, "grenoble"), []); // zonage sans géométrie : vide, pas de repli
  assert.equal(E.encExtraitUrl(index, "lyon"), null);
  assert.equal(E.encExtraitUrl({ ...index, territoires: { x: { fichier: "../x.json" } } }, "x"), null);
  assert.equal(E.encExtraitUrl({ ...index, territoires: { x: { fichier: "x.json", empreinte: "zz" } } }, "x"), "data/encadrement/x.json");
  assert.equal(E.encExtraitUrl({ ...index, format: 9 }, "lille"), null);
  assert.equal(E.encExtraitUrl(index, "__proto__"), null);
});

// encLoyers / encZonage avec un fetch simulé : extrait de même origine d'abord, source Loyer Conforme sinon.
async function avecFetch(protocole, reponses, fn) {
  const appels = [], g = globalThis, sauve = { fetch: g.fetch, location: g.location };
  g.location = { protocol: protocole };
  g.fetch = async url => {
    appels.push(String(url));
    const r = reponses(String(url));
    if (r == null) return { ok: false, status: 404, json: async () => { throw new Error("404"); }, text: async () => "" };
    return { ok: true, status: 200, json: async () => JSON.parse(r), text: async () => r };
  };
  E.encMem.clear();
  try { await fn(appels); } finally { g.fetch = sauve.fetch; if (sauve.location === undefined) delete g.location; else g.location = sauve.location; E.encMem.clear(); }
}

test("encLoyers / encZonage : extrait publié lu en priorité, sans télécharger les gros fichiers de la source", async () => {
  const { index, fichiers } = X.construire(TEXTES(), OPT);
  const site = u => u === "data/encadrement/index.json" ? JSON.stringify(index) : u.startsWith("data/encadrement/lille.json?v=") ? fichiers["lille.json"] : null;
  await avecFetch("https:", site, async appels => {
    const rows = await E.encLoyers("lille", "2026");
    assert.deepEqual(rows, E.encFiltrerLoyers(E.encParseCsv(FX("loyers-reference.csv")), "lille", "2026"));
    const z = await E.encZonage("lille", "lille-2024");
    assert.equal(z.length, 2);
    assert.ok(appels.every(u => u.startsWith("data/encadrement/")), appels.join(" "));
    assert.equal(appels.filter(u => u.endsWith("index.json")).length, 1); // index et extrait mémorisés
    assert.equal(appels.length, 2);
  });
});

test("encLoyers / encZonage : repli sur Loyer Conforme (site sans extraits, millésime absent, file://)", async () => {
  const { index, fichiers } = X.construire(TEXTES(), OPT);
  const LC = "https://loyerconforme.com/open-data/encadrement-des-loyers/";
  const source = u => u === LC + "loyers-reference.csv" ? FX("loyers-reference.csv") : u === LC + "zonages.geojson" ? zonages() : null;
  const attendu = E.encFiltrerLoyers(E.encParseCsv(FX("loyers-reference.csv")), "lille", "2026");
  // Site publié sans extraits : une seule requête 404 sur l'index, puis la source
  await avecFetch("https:", source, async appels => {
    assert.deepEqual(await E.encLoyers("lille", "2026"), attendu);
    assert.equal((await E.encZonage("lille", "lille-2024")).length, 2);
    assert.deepEqual(appels.filter(u => u.startsWith("data/")), ["data/encadrement/index.json"]);
    assert.ok(appels.includes(LC + "loyers-reference.csv") && appels.includes(LC + "zonages.geojson"));
  });
  // Millésime non précalculé : source
  await avecFetch("https:", u => u === "data/encadrement/index.json" ? JSON.stringify(index) : u.startsWith("data/encadrement/lille.json") ? fichiers["lille.json"] : source(u), async appels => {
    assert.deepEqual(await E.encLoyers("lille", "2025"), E.encFiltrerLoyers(E.encParseCsv(FX("loyers-reference.csv")), "lille", "2025"));
    assert.ok(appels.includes(LC + "loyers-reference.csv"));
  });
  // Extrait corrompu : source
  await avecFetch("https:", u => u === "data/encadrement/index.json" ? JSON.stringify(index) : u.startsWith("data/encadrement/lille.json") ? "{\"format\":1}" : source(u), async () => {
    assert.deepEqual(await E.encLoyers("lille", "2026"), attendu);
  });
  // file:// : aucune requête locale (fetch de fichiers interdit), source directement
  await avecFetch("file:", source, async appels => {
    assert.deepEqual(await E.encLoyers("lille", "2026"), attendu);
    assert.ok(!appels.some(u => u.startsWith("data/")), appels.join(" "));
  });
});
