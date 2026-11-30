// buildParams (js/search.js) appliqué à une recherche ENREGISTRÉE (champs vides absents → undefined) : aucun « undefined » / « NaN »
// dans la requête. Le test réseau (API ADEME réelle) est ignoré si le réseau est indisponible.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const path = require("node:path");
const F = require("../js/favoris.js");

// search.js est un script de navigateur (DOM au chargement) : on n'évalue que sa partie « requête » (avant le formulaire).
function loadSearch() {
  const read = f => fs.readFileSync(path.join(__dirname, "..", "js", f), "utf8");
  const search = read("search.js"), cut = search.indexOf("// Formulaire : champs");
  assert.ok(cut > 0, "marqueur de coupe introuvable dans search.js");
  const ctx = vm.createContext({ URLSearchParams, Math, Number, String, Set, Array, Error,
    FIELDS: ["numero_dpe", "adresse_ban", "date_etablissement_dpe"], MAX: 500 });
  vm.runInContext(read("rules.js") + "\n" + search.slice(0, cut) + "\nthis.api = { buildParams, needsClientFilter };", ctx);
  return ctx.api;
}
const { buildParams } = loadSearch();

// Recherche enregistrée réaliste : favCleanSearch ne garde que les champs non vides.
const saved = F.favCleanSearch({ id: "s1", hash: "#/dpe?loc=69003&conso=531", d: { loc: "69003", conso: "531", consoTol: "", ges: "21", etage: "", anMin: "", type: "appartement", etiq: "" } });

test("buildParams : recherche enregistrée (champs vides absents) sans undefined ni NaN", () => {
  assert.equal(saved.d.etage, undefined);
  const q = buildParams(saved.d).toString();
  assert.ok(!/undefined|NaN|null/.test(q), q);
  assert.equal(buildParams(saved.d).has("numero_etage_appartement_eq"), false);
  const n = F.favNewParams(buildParams(saved.d), "2026-11-30", true).toString();
  assert.ok(!/undefined|NaN|null/.test(n), n);
});

test("buildParams : chaînes vides du formulaire et champs renseignés", () => {
  assert.equal(buildParams({ loc: "69003", etage: "" }).has("numero_etage_appartement_eq"), false);
  const p = buildParams({ loc: "69003", etage: "0", anMin: "1970", coutMax: "1200", dateMin: "2024-01-01", etiqGes: "B", type: "appartement" });
  assert.equal(p.get("numero_etage_appartement_eq"), "0");
  assert.equal(p.get("annee_construction_gte"), "1970");
  assert.equal(p.get("cout_total_5_usages_lte"), "1200");
  assert.equal(p.get("date_etablissement_dpe_gte"), "2024-01-01");
  assert.throws(() => buildParams({}), /localisation|code postal/i);
});

test("API ADEME : la requête de comptage d'une recherche enregistrée répond HTTP 200", async t => {
  const API = "https://data.ademe.fr/data-fair/api/v1/datasets/dpe03existant/lines";
  const url = `${API}?${F.favNewParams(buildParams(saved.d), "2026-11-30", false)}`;
  let res;
  try { res = await fetch(url, { signal: AbortSignal.timeout(20000) }); } catch { return t.skip("réseau indisponible"); }
  assert.equal(res.status, 200, url);
  const j = await res.json();
  assert.ok(Array.isArray(j.results));
  const rows = await fetch(`${API}?${F.favNewParams(buildParams(saved.d), "2026-11-30", true)}`, { signal: AbortSignal.timeout(20000) });
  assert.equal(rows.status, 200);
});
