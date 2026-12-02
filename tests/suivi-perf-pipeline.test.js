// Lot « fix/perf-pipeline » (docs/lots/suivi-perf-pipeline.md) : formulaire inerte avant l'exécution des scripts defer, zonage
// sans unité déclaré dans les extraits d'encadrement, date de référence des extraits en Europe/Paris, lecture unique de meta.json.
// (verifie.js marquer : tests/communes-verifie.test.js ; fusion --base : tests/communes-build.test.js.)
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { spawnSync } = require("node:child_process");
const E = require("../js/encadrement.js");
const X = require("../scripts/encadrement/extraits.js");
const F = require("../js/fraicheur.js");
const R = require("../js/rules.js");

const RACINE = path.join(__dirname, "..");
const lire = f => fs.readFileSync(path.join(RACINE, f), "utf8");
const FX = f => fs.readFileSync(path.join(__dirname, "fixtures", "encadrement", f), "utf8");

// ---- 1. Formulaires utilisables avant l'exécution des scripts defer ----------------------------------------------------------

// Bouton par défaut d'un formulaire (premier bouton de soumission dans l'ordre du document) : <button> sans type ou type=submit,
// <input type=submit|image>.
const boutonsSoumission = html => [...html.matchAll(/<(button|input)\b([^>]*)>/gi)]
  .filter(([, tag, attrs]) => tag.toLowerCase() === "button" ? !/\btype\s*=\s*"?(button|reset)\b/i.test(attrs) : /\btype\s*=\s*"?(submit|image)\b/i.test(attrs))
  .map(m => m[0]);

test("pages HTML : tout formulaire écrit dans la page a son bouton par défaut désactivé (Entrée ne recharge pas la page avant les scripts)", () => {
  const pages = fs.readdirSync(RACINE).filter(f => f.endsWith(".html"));
  assert.ok(pages.includes("index.html") && pages.length >= 5, pages.join(" "));
  let formulaires = 0;
  for (const p of pages) {
    for (const [, corps] of lire(p).matchAll(/<form\b[^>]*>([\s\S]*?)<\/form>/gi)) {
      formulaires++;
      const b = boutonsSoumission(corps);
      assert.ok(b.length, `${p} : formulaire sans bouton de soumission (soumission implicite possible)`);
      assert.match(b[0], /\sdisabled\b/, `${p} : bouton par défaut actif avant les scripts : ${b[0]}`);
    }
  }
  assert.ok(formulaires >= 1);
  // Formulaire de recherche : bouton désactivé, réactivé par search.js juste après le branchement de la soumission
  assert.match(lire("index.html"), /<button type="submit" id="go" disabled>Rechercher<\/button>/);
  const s = lire("js/search.js");
  const branche = s.indexOf('form.addEventListener("submit"'), active = s.indexOf('$("#go").disabled = false;');
  assert.ok(branche > 0 && active > branche, "réactivation après le branchement du gestionnaire de soumission");
  assert.equal(s.split('$("#go").disabled = false;').length, 2, "une seule réactivation");
  // Parcours guidé (glossaire.js, chargé avant search.js) : pas de requestSubmit tant que search.js n'a pas branché la soumission
  const g = lire("js/glossaire.js");
  assert.ok(g.indexOf('typeof srchErreurs !== "function"') > 0 && g.indexOf('typeof srchErreurs !== "function"') < g.indexOf("form.requestSubmit()"));
  assert.match(s, /^function srchErreurs\(/m);
  // Aucun lien direct « ?loc= » à préserver : l'état de recherche passe par le hash (#/dpe?loc=…), jamais par location.search
  for (const f of fs.readdirSync(path.join(RACINE, "js"))) assert.doesNotMatch(lire("js/" + f), /location\.search/, f);
});

test("formulaires créés par script (Estimer, Prospection) : soumission interceptée dès leur création", () => {
  for (const [f, form] of [["js/estimer.js", "estForm"], ["js/prospection.js", "proForm"]]) {
    const s = lire(f);
    assert.ok(!lire("index.html").includes(`id="${form}"`), `${form} absent du HTML statique`);
    assert.match(s, new RegExp(`${form}"\\)\\.addEventListener\\("submit"`), f);
  }
});

// ---- 2. Zonage sans unité à la source (Grenoble) : déclaré dans l'extrait ------------------------------------------------------

const ARRETES = () => FX("arretes.csv").replace(/^(paris,Paris,2026,.*),2560(\r?)$/m, "$1,14$2");
// Source où le zonage de Lille n'a aucune unité (cas de Grenoble) ; Plaine Commune garde les siennes.
const zonagesSansLille = () => JSON.stringify({ type: "FeatureCollection", features: JSON.parse(FX("zonage-plaine-commune.geojson")).features });
const TEXTES = geo => ({ "communes.csv": FX("communes.csv"), "arretes.csv": ARRETES(), "loyers-reference.csv": FX("loyers-reference.csv"), "zonages.geojson": geo });
const OPT = { date: "2026-12-01", genereLe: new Date().toISOString(), limites: { ...X.LIMITES, territoiresMin: 2 } };
const LC = "https://loyerconforme.com/open-data/encadrement-des-loyers/";

test("construire : zonage sans unité à la source déclaré dans zonages_absents (zonages présents : champ absent, empreinte inchangée)", () => {
  const { index, fichiers } = X.construire(TEXTES(zonagesSansLille()), OPT);
  const lille = JSON.parse(fichiers["lille.json"]);
  assert.deepEqual(lille.zonages, { "lille-2024": [] });
  assert.deepEqual(lille.zonages_absents, ["lille-2024"]);
  assert.deepEqual(index.territoires.lille.zonages, { "lille-2024": 0 });
  assert.deepEqual(E.encExtraitZonage(lille, "lille-2024"), []);
  assert.match(X.notice(index), /zonages_absents/);
  // Zonage avec des unités : pas de champ (fichier, donc empreinte, identique à celui d'avant ce lot)
  const geoComplet = JSON.stringify({ type: "FeatureCollection",
    features: [...JSON.parse(FX("zonage-lille.geojson")).features, ...JSON.parse(FX("zonage-plaine-commune.geojson")).features] });
  const complet = X.construire(TEXTES(geoComplet), OPT);
  assert.ok(!("zonages_absents" in JSON.parse(complet.fichiers["lille.json"])));
  assert.equal(JSON.parse(complet.fichiers["lille.json"]).zonages["lille-2024"].length, 2);
});

test("encExtraitZonage : vide déclaré → [] ; vide non déclaré (extrait antérieur) ou déclaration incohérente → null (source)", () => {
  const doc = { zonages: { g: [], h: [{ type: "Feature" }] }, zonages_absents: ["g"] };
  assert.deepEqual(E.encExtraitZonage(doc, "g"), []);
  assert.equal(E.encExtraitZonage(doc, "h").length, 1);                          // unités présentes : la déclaration n'y change rien
  assert.equal(E.encExtraitZonage({ zonages: { g: [] } }, "g"), null);           // extrait antérieur : relu à la source
  assert.equal(E.encExtraitZonage({ zonages: {}, zonages_absents: ["g"] }, "g"), null); // zonage pas dans l'extrait
  assert.equal(E.encExtraitZonage({ zonages: { g: [] }, zonages_absents: "g" }, "g"), null);
  assert.equal(E.encExtraitZonage(null, "g"), null);
});

test("encZonage : zonage déclaré sans unité lu dans l'extrait, sans télécharger zonages.geojson (1,6 Mo)", async () => {
  const { index, fichiers } = X.construire(TEXTES(zonagesSansLille()), OPT);
  const appels = [], g = globalThis, sauve = { fetch: g.fetch, location: g.location };
  g.location = { protocol: "https:" };
  g.fetch = async url => {
    const u = String(url); appels.push(u);
    const r = u === LC + "arretes.csv" ? ARRETES() : u === "data/encadrement/index.json" ? JSON.stringify(index)
      : u.startsWith("data/encadrement/lille.json") ? fichiers["lille.json"] : u === LC + "zonages.geojson" ? zonagesSansLille() : null;
    if (r == null) return { ok: false, status: 404, json: async () => { throw new Error("404"); }, text: async () => "" };
    return { ok: true, status: 200, json: async () => JSON.parse(r), text: async () => r };
  };
  E.encMem.clear();
  try {
    assert.deepEqual(await E.encZonage("lille", "lille-2024"), []);
    assert.ok(!appels.includes(LC + "zonages.geojson"), appels.join(" "));
    // Extrait antérieur (sans zonages_absents) : comportement d'avant, relu à la source
    E.encMem.clear(); appels.length = 0;
    const ancien = JSON.parse(fichiers["lille.json"]); delete ancien.zonages_absents;
    fichiers["lille.json"] = JSON.stringify(ancien);
    assert.deepEqual(await E.encZonage("lille", "lille-2024"), []);
    assert.ok(appels.includes(LC + "zonages.geojson"));
    // Commune partielle (Grenoble) : contexte calculé à l'identique, hors zonage → pas de zone automatique, zonage indisponible
    const ctx = await E.encContexteAvec({ communes: async () => E.encParseCsv(FX("communes.csv")), arretes: async () => E.encParseCsv(ARRETES()),
      loyers: async () => [], zonage: async () => E.encExtraitZonage({ zonages: { grenoble: [] }, zonages_absents: ["grenoble"] }, "grenoble") },
    { insee: "38185", lat: 45.19, lon: 5.72, date: "2026-12-01" });
    assert.equal(ctx.zonageDispo, false);
    assert.equal(ctx.zoneAuto, null);
  } finally { g.fetch = sauve.fetch; if (sauve.location === undefined) delete g.location; else g.location = sauve.location; E.encMem.clear(); }
});

// ---- 3. Date de référence des extraits : jour civil à Paris, quel que soit le fuseau du poste ---------------------------------

test("jourParis : jour civil Europe/Paris (heure d'hiver et d'été), déterministe", () => {
  assert.equal(X.jourParis(new Date("2026-12-01T22:59:59Z")), "2026-12-01");
  assert.equal(X.jourParis(new Date("2026-12-01T23:00:00Z")), "2026-12-02"); // minuit à Paris (UTC+1)
  assert.equal(X.jourParis(new Date("2026-06-30T21:59:59Z")), "2026-06-30");
  assert.equal(X.jourParis(new Date("2026-06-30T22:00:00Z")), "2026-07-01"); // minuit à Paris (UTC+2)
  assert.equal(X.jourParis(new Date("2026-12-31T23:30:00Z")), "2027-01-01");
});

test("construire : un instant est ramené au jour civil à Paris ; une chaîne AAAA-MM-JJ est gardée telle quelle", () => {
  const geo = zonagesSansLille();
  assert.equal(X.construire(TEXTES(geo), { ...OPT, date: new Date("2026-12-01T23:30:00Z") }).index.date_reference, "2026-12-02");
  assert.equal(X.construire(TEXTES(geo), { ...OPT, date: "2026-12-01" }).index.date_reference, "2026-12-01");
  // --date mal formé ou instant invalide : erreur, pas de repli silencieux sur l'horloge du poste
  for (const d of ["01/12/2026", "2026-12-1", "", new Date("x")])
    assert.throws(() => X.construire(TEXTES(geo), { ...OPT, date: d }), /date de référence invalide/);
});

test("extraits.js sans --date : même date de référence sous n'importe quel fuseau du poste", () => {
  // Fonction appelée dans des processus aux fuseaux différents, au même instant : même jour.
  const code = `const X = require(${JSON.stringify(path.join(RACINE, "scripts/encadrement/extraits.js"))});`
    + `process.stdout.write(X.jourParis(new Date("2026-12-01T23:30:00Z")) + "|" + new Date("2026-12-01T23:30:00Z").getDate());`;
  const res = ["UTC", "America/Los_Angeles", "Pacific/Kiritimati", "Europe/Paris"].map(TZ =>
    spawnSync(process.execPath, ["-e", code], { encoding: "utf8", env: { ...process.env, TZ } }).stdout);
  assert.deepEqual(res.map(r => r.split("|")[0]), ["2026-12-02", "2026-12-02", "2026-12-02", "2026-12-02"]);
  // Contrôle du montage : l'horloge locale, elle, diffère selon le fuseau (ce que l'ancien code utilisait)
  assert.ok(new Set(res.map(r => r.split("|")[1])).size > 1, res.join(" "));
  assert.match(lire("scripts/encadrement/extraits.js"), /opt\("--date"\) \|\| jourParis\(new Date\(\)\)/);
});

// ---- 6. meta.json lu une seule fois par page (pied de page et sonde de fraîcheur) ---------------------------------------------

function chargerRouteur(fetch) {
  const el = { addEventListener() {}, textContent: "", dataset: {} };
  const piedMaj = { textContent: "" };
  const ctx = { console, URLSearchParams, URL, fetch, history: { replaceState() {} }, location: { hash: "" }, periodeTexte: R.periodeTexte,
    esc: s => String(s ?? ""),
    document: { title: "", addEventListener() {}, getElementById: id => id === "piedMaj" ? piedMaj : null, body: { dataset: {}, classList: { remove() {}, add() {} } } },
    window: { addEventListener() {} }, $: () => el, $$: () => [], module: { exports: {} } };
  vm.createContext(ctx);
  vm.runInContext(lire("js/router.js"), ctx);
  return { R: ctx.module.exports, piedMaj };
}

test("metaCommunes : une seule requête partagée par piedInit et fraicheurInit ; absente ou illisible → null", async () => {
  let n = 0;
  const meta = { v: F.FRAICHEUR_VERSION_ATTENDUE, genere: "2026-11-30", periode: { debut: "2021-01-01", fin: "2025-12-31" } };
  const { R: RT, piedMaj } = chargerRouteur(async (url, opts) => { n++; assert.equal(url, "data/communes/meta.json"); assert.equal(opts.cache, "no-cache"); return { ok: true, json: async () => meta }; });
  const pied = { dataset: {}, firstChild: null, insertBefore() {} };
  global.document = { getElementById: id => id === "pied" ? pied : null, createElement: () => ({ setAttribute() {} }) };
  global.metaCommunes = RT.metaCommunes;
  try {
    await Promise.all([RT.piedInit(), F.fraicheurInit(undefined, new Date("2026-12-01T12:00:00Z"))]);
    assert.equal(n, 1, "une seule lecture de meta.json");
    assert.match(piedMaj.textContent, /mis à jour le 30\/11\/2026/);
    assert.equal(pied.dataset.fraicheur, "ok");
    await RT.piedInit(); await RT.metaCommunes();
    assert.equal(n, 1, "promesse mémorisée");
  } finally { delete global.document; delete global.metaCommunes; }
  // Échecs : null, sans exception (pied vide, sonde silencieuse)
  for (const f of [async () => ({ ok: false, status: 404 }), async () => { throw new TypeError("Failed to fetch"); },
    async () => ({ ok: true, json: async () => { throw new SyntaxError("JSON"); } })]) {
    const { R: RT2, piedMaj: p2 } = chargerRouteur(f);
    assert.equal(await RT2.metaCommunes(), null);
    await RT2.piedInit();
    assert.equal(p2.textContent, "");
  }
});

test("fraicheurInit : fetch injecté (essais) prioritaire ; sans metaCommunes ni fetch : rien", async () => {
  global.metaCommunes = async () => { throw new Error("ne doit pas être appelée"); };
  try {
    assert.deepEqual(await F.fraicheurMeta(async () => ({ ok: true, json: async () => ({ v: 1 }) })), { v: 1 });
  } finally { delete global.metaCommunes; }
  const sauve = global.fetch;
  global.fetch = undefined;
  try { assert.equal(await F.fraicheurMeta(), undefined); } finally { global.fetch = sauve; }
  // js/router.js est chargé avant js/fraicheur.js (metaCommunes défini quand la sonde démarre)
  const scripts = [...lire("index.html").matchAll(/<script\s+src="(js\/[^"]+\.js)"/g)].map(m => m[1]);
  assert.ok(scripts.indexOf("js/router.js") < scripts.indexOf("js/fraicheur.js"));
  assert.equal((lire("js/router.js").match(/data\/communes\/meta\.json"/g) || []).length, 1);
});
