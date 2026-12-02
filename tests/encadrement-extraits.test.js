// Recommandation A8 : extraits d'encadrement précalculés (scripts/encadrement/extraits.js) et lecture prioritaire par js/encadrement.js,
// avec repli sur la source Loyer Conforme (fichier absent, file://, millésime non précalculé, extrait invalide, périmé ou incohérent).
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
// Fixture partielle pour Paris 2026 (14 lignes sur 2560) : nb_loyers ramené aux lignes présentes, comme dans une source cohérente.
const ARRETES = () => FX("arretes.csv").replace(/^(paris,Paris,2026,.*),2560(\r?)$/m, "$1,14$2");
const TEXTES = () => ({ "communes.csv": FX("communes.csv"), "arretes.csv": ARRETES(), "loyers-reference.csv": FX("loyers-reference.csv"), "zonages.geojson": zonages() });
const LIM = { ...X.LIMITES, territoiresMin: 2 };
const OPT = { date: "2026-12-01", genereLe: "2026-12-01T00:00:00.000Z", limites: LIM };
const LOYERS = () => E.encParseCsv(FX("loyers-reference.csv"));
const LC = "https://loyerconforme.com/open-data/encadrement-des-loyers/";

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
  assert.equal(index.genere_le, OPT.genereLe);
  const loyers = LOYERS(), geo = JSON.parse(zonages());
  for (const [t, e] of Object.entries(index.territoires)) {
    const doc = JSON.parse(fichiers[e.fichier]);
    assert.ok(E.encExtraitValide(doc, t), t);
    assert.equal(doc.attribution, "Loyer Conforme, ODbL");
    assert.equal(doc.genere_le, undefined); // empreinte stable tant que les données ne changent pas
    assert.match(E.encExtraitUrl(index, t, "2026-12-02"), new RegExp(`^data/encadrement/${t}\\.json\\?v=[0-9a-f]{12}$`));
    for (const m of e.millesimes) {
      const attendu = E.encFiltrerLoyers(loyers, t, m);
      assert.deepEqual(E.encExtraitLoyers(doc, m, String(attendu.length)), attendu, `${t} ${m}`);
    }
    for (const [z, n] of Object.entries(e.zonages)) {
      const f = E.encFiltrerZonage(geo, t, z);
      assert.equal(n, f.length);
      assert.deepEqual(E.encExtraitZonage(doc, z), f); // zonage sans unité à la source : déclaré (zonages_absents) → [] sans relire la source
      assert.equal((doc.zonages_absents || []).includes(z), !f.length);
    }
  }
  assert.deepEqual(index.territoires.lille.millesimes, ["2026"]);
  assert.deepEqual(index.territoires.lille.zonages, { "lille-2024": 2 });
  // Millésime sans loyers (Lyon, Bordeaux… dans les fixtures) : pas d'extrait, le navigateur ira à la source
  assert.equal(index.territoires.lyon, undefined);
  // Même données, autre date de génération : même empreinte
  assert.equal(X.construire(TEXTES(), { ...OPT, genereLe: "2027-01-02T00:00:00.000Z" }).index.territoires.lille.empreinte, index.territoires.lille.empreinte);
  const n = X.notice(index);
  assert.match(n, /Open Database License \(ODbL\) 1\.0/);
  assert.match(n, /même licence \(partage à l'identique\)/);
  assert.match(n, /Loyer Conforme, ODbL/);
});

test("construire : millésime dont le nombre de lignes diffère de nb_loyers non précalculé", () => {
  const T = { ...TEXTES(), "arretes.csv": FX("arretes.csv") }; // Paris 2026 : 14 lignes pour nb_loyers=2560
  const { index } = X.construire(T, { ...OPT, limites: { ...LIM, territoiresMin: 1 } });
  assert.deepEqual(Object.keys(index.territoires), ["lille"]);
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
  assert.throws(() => X.construire(avec("arretes.csv", T["arretes.csv"].replace(/^(lille,"[^"]*"),2026,/m, "$1,__proto__,")), OPT), /millésime inattendu/);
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

test("lecture côté navigateur (pures) : extrait invalide, incomplet, incohérent ou périmé → null (repli sur la source)", () => {
  const { index, fichiers } = X.construire(TEXTES(), OPT);
  const doc = JSON.parse(fichiers["lille.json"]);
  assert.equal(E.encExtraitValide(doc, "paris"), false);
  assert.equal(E.encExtraitValide({ ...doc, format: 2 }, "lille"), false);
  assert.equal(E.encExtraitValide({ ...doc, colonnes: doc.colonnes.slice(1) }, "lille"), false);
  assert.equal(E.encExtraitValide(null, "lille"), false);
  assert.equal(E.encExtraitLoyers(doc, "2026", "160").length, 160);
  assert.equal(E.encExtraitLoyers(doc, "2026", "200"), null);         // millésime complété à la source depuis la génération
  assert.equal(E.encExtraitLoyers(doc, "2026", ""), null);            // nb_loyers inconnu : prudence
  assert.equal(E.encExtraitLoyers(doc, "2026"), null);
  assert.equal(E.encExtraitLoyers(doc, "2025", "160"), null);         // millésime non précalculé
  assert.equal(E.encExtraitLoyers({ ...doc, loyers: { 2026: [] } }, "2026", "0"), null);
  assert.equal(E.encExtraitLoyers({ ...doc, loyers: { 2026: [["1"]] } }, "2026", "1"), null);
  assert.equal(E.encExtraitLoyers(doc, "constructor", "160"), null);  // pas de clé héritée
  assert.equal(E.encExtraitZonage(doc, "lille-2020"), null);
  assert.equal(E.encExtraitZonage({ ...doc, zonages: { grenoble: [] } }, "grenoble"), null); // zonage vide non déclaré (extrait antérieur) : relu à la source
  assert.equal(E.encExtraitUrl(index, "lyon", "2026-12-02"), null);
  assert.equal(E.encExtraitUrl({ ...index, territoires: { x: { fichier: "../x.json" } } }, "x", "2026-12-02"), null);
  assert.equal(E.encExtraitUrl({ ...index, territoires: { x: { fichier: "x.json", empreinte: "zz" } } }, "x", "2026-12-02"), "data/encadrement/x.json");
  assert.equal(E.encExtraitUrl({ ...index, format: 9 }, "lille", "2026-12-02"), null);
  assert.equal(E.encExtraitUrl(index, "__proto__", "2026-12-02"), null);
  // Âge de l'index : 45 jours au plus (rafraîchissement mensuel arrêté → source)
  assert.ok(E.encExtraitUrl(index, "lille", "2027-01-15"));
  assert.equal(E.encExtraitUrl(index, "lille", "2027-01-16"), null);
  assert.equal(E.encExtraitUrl({ ...index, genere_le: "" }, "lille", "2026-12-02"), null);
});

// encLoyers / encZonage avec un fetch simulé : extrait de même origine d'abord, source Loyer Conforme sinon.
// reponses(url) : texte, null (404) ou une Error (erreur réseau).
async function avecFetch(protocole, reponses, fn) {
  const appels = [], g = globalThis, sauve = { fetch: g.fetch, location: g.location };
  g.location = { protocol: protocole };
  g.fetch = async url => {
    appels.push(String(url));
    const r = String(url) === LC + "arretes.csv" ? ARRETES() : reponses(String(url));
    if (r instanceof Error) throw r;
    if (r == null) return { ok: false, status: 404, json: async () => { throw new Error("404"); }, text: async () => "" };
    return { ok: true, status: 200, json: async () => JSON.parse(r), text: async () => r };
  };
  E.encMem.clear();
  try { await fn(appels.filter.bind(appels), appels); }
  finally { g.fetch = sauve.fetch; if (sauve.location === undefined) delete g.location; else g.location = sauve.location; E.encMem.clear(); }
}
const sansArretes = appels => appels.filter(u => u !== LC + "arretes.csv");
const source = u => u === LC + "loyers-reference.csv" ? FX("loyers-reference.csv") : u === LC + "zonages.geojson" ? zonages() : null;
const genereRecent = () => new Date().toISOString(); // l'âge est jugé à la date du jour du navigateur

test("encLoyers / encZonage : extrait publié lu en priorité, sans télécharger les gros fichiers de la source", async () => {
  const { index, fichiers } = X.construire(TEXTES(), { ...OPT, genereLe: genereRecent() });
  const site = u => u === "data/encadrement/index.json" ? JSON.stringify(index) : u.startsWith("data/encadrement/lille.json?v=") ? fichiers["lille.json"] : null;
  await avecFetch("https:", site, async (_, appels) => {
    const rows = await E.encLoyers("lille", "2026");
    assert.deepEqual(rows, E.encFiltrerLoyers(LOYERS(), "lille", "2026"));
    const z = await E.encZonage("lille", "lille-2024");
    assert.equal(z.length, 2);
    const a = sansArretes(appels);
    assert.ok(a.every(u => u.startsWith("data/encadrement/")), a.join(" "));
    assert.equal(a.filter(u => u.endsWith("index.json")).length, 1); // index et extrait mémorisés
    assert.equal(a.length, 2);
  });
});

test("encLoyers / encZonage : repli sur Loyer Conforme (sans extraits, millésime absent ou complété, périmé, corrompu, file://)", async () => {
  const { index, fichiers } = X.construire(TEXTES(), { ...OPT, genereLe: genereRecent() });
  const attendu = E.encFiltrerLoyers(LOYERS(), "lille", "2026");
  const avecExtrait = (idx = index, lille = fichiers["lille.json"]) => u => u === "data/encadrement/index.json" ? JSON.stringify(idx) : u.startsWith("data/encadrement/lille.json") ? lille : source(u);
  // Site publié sans extraits : une seule requête 404 sur l'index, puis la source
  await avecFetch("https:", source, async (_, appels) => {
    assert.deepEqual(await E.encLoyers("lille", "2026"), attendu);
    assert.equal((await E.encZonage("lille", "lille-2024")).length, 2);
    assert.deepEqual(appels.filter(u => u.startsWith("data/")), ["data/encadrement/index.json"]);
    assert.ok(appels.includes(LC + "loyers-reference.csv") && appels.includes(LC + "zonages.geojson"));
  });
  // Millésime non précalculé : source
  await avecFetch("https:", avecExtrait(), async (_, appels) => {
    assert.deepEqual(await E.encLoyers("lille", "2025"), E.encFiltrerLoyers(LOYERS(), "lille", "2025"));
    assert.ok(appels.includes(LC + "loyers-reference.csv"));
  });
  // Extrait corrompu ; index périmé (plus de 45 jours) : source
  for (const reps of [avecExtrait(index, "{\"format\":1}"), avecExtrait({ ...index, genere_le: "2020-01-01T00:00:00Z" })])
    await avecFetch("https:", reps, async (_, appels) => {
      assert.deepEqual(await E.encLoyers("lille", "2026"), attendu);
      assert.ok(appels.includes(LC + "loyers-reference.csv"));
    });
  // Millésime complété à la source depuis la génération (extrait de 159 lignes pour nb_loyers=160) : source
  const doc = JSON.parse(fichiers["lille.json"]); doc.loyers["2026"].pop();
  await avecFetch("https:", avecExtrait(index, JSON.stringify(doc)), async (_, appels) => {
    assert.deepEqual(await E.encLoyers("lille", "2026"), attendu);
    assert.ok(appels.includes(LC + "loyers-reference.csv"));
  });
  // Erreur réseau passagère sur l'index : repli, et l'échec n'est pas mémorisé (nouvel essai au bien suivant)
  let panne = true;
  await avecFetch("https:", u => u === "data/encadrement/index.json" && panne ? new Error("réseau") : avecExtrait()(u), async (_, appels) => {
    assert.deepEqual(await E.encLoyers("lille", "2026"), attendu);
    panne = false;
    assert.equal((await E.encZonage("lille", "lille-2024")).length, 2);
    assert.equal(appels.filter(u => u === "data/encadrement/index.json").length, 2);
    assert.ok(!appels.includes(LC + "zonages.geojson"), "zonage lu dans l'extrait après rétablissement");
  });
  // file:// : aucune requête locale (fetch de fichiers interdit), source directement
  await avecFetch("file:", source, async (_, appels) => {
    assert.deepEqual(await E.encLoyers("lille", "2026"), attendu);
    assert.ok(!appels.some(u => u.startsWith("data/")), appels.join(" "));
  });
});
