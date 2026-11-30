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
  vm.runInContext(read("rules.js") + "\n" + search.slice(0, cut) + "\nthis.api = { buildParams, needsClientFilter, srchGeoClean, srchGeoParam, "
    + "srchLocSplit, srchWantsCommune, srchCommunesUrl, srchCommunes, srchCommuneLabel, srchApplyCommune, srchGeoLabel };", ctx);
  return ctx.api;
}
const api = loadSearch();
const { buildParams } = api;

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

test("adresse + rayon : normalisation, geo_distance lon,lat,rayon, cumul avec loc", () => {
  const g = api.srchGeoClean({ loc: "", adr: " 12 rue X, Lyon ", lat: "45,7597", lon: "4.8467123456", rayon: "500", conso: "100" });
  assert.deepEqual({ ...g }, { loc: "", conso: "100", adr: "12 rue X, Lyon", lat: "45.7597", lon: "4.846712", rayon: "500" });
  assert.equal(api.srchGeoClean({ lat: "45.7", lon: "4.8", rayon: "777" }).rayon, "300"); // rayon hors liste → défaut
  // coordonnées absentes ou invalides : les 4 champs disparaissent (hash d'une recherche sans adresse inchangé)
  for (const d of [{ adr: "x", rayon: "300" }, { adr: "x", lat: "abc", lon: "4" }, { lat: "95", lon: "4" }, { lat: "45", lon: "" }])
    assert.deepEqual(Object.keys(api.srchGeoClean(d)), []);
  assert.equal(api.srchGeoParam({ lat: "45.7597", lon: "4.8467", rayon: "300" }), "4.8467,45.7597,300");
  assert.equal(api.srchGeoParam({ loc: "69003" }), null);
  const seul = buildParams({ adr: "x", lat: "45.7597", lon: "4.8467", rayon: "1000" });
  assert.equal(seul.get("geo_distance"), "4.8467,45.7597,1000");
  assert.equal(seul.has("code_postal_ban_in"), false);
  const both = buildParams({ loc: "69003", lat: "45.7597", lon: "4.8467" });
  assert.deepEqual([both.get("geo_distance"), both.get("code_postal_ban_in")], ["4.8467,45.7597,300", "69003"]);
  assert.throws(() => buildParams({ adr: "12 rue X" }), /code postal|adresse/i); // adresse non géocodée : pas de localisation
  assert.equal(api.srchGeoLabel({ adr: "12 rue X", lat: "45", lon: "4", rayon: "200" }), "12 rue X · 200 m");
  assert.equal(api.srchGeoLabel({ loc: "69003" }), null);
});

test("commune : dernier élément saisi, réponse geo.api, libellé, ajout des codes postaux", () => {
  assert.deepEqual({ ...api.srchLocSplit("69003, Villeur") }, { head: "69003,", token: "Villeur" });
  assert.deepEqual({ ...api.srchLocSplit("Lyon") }, { head: "", token: "Lyon" });
  assert.equal(api.srchWantsCommune("Villeur"), true);
  assert.equal(api.srchWantsCommune("Évry"), true);
  for (const t of ["69003", "2A", "69", "", null]) assert.equal(api.srchWantsCommune(t), false, String(t));
  const u = new URL(api.srchCommunesUrl(" Saint-Étienne "));
  assert.equal(u.origin + u.pathname, "https://geo.api.gouv.fr/communes");
  assert.deepEqual([u.searchParams.get("nom"), u.searchParams.get("fields"), u.searchParams.get("boost"), u.searchParams.get("limit")],
    ["Saint-Étienne", "nom,code,codesPostaux,centre", "population", "8"]);
  const cs = api.srchCommunes([{ nom: "Lyon", code: "69123", codesPostaux: ["69009", "69001", "69002", "69003", "69001"] },
    { nom: "Sans code", code: "99999", codesPostaux: [] }, null, { nom: "Villeurbanne", code: "69266", codesPostaux: ["69100"] }]);
  assert.deepEqual(cs.map(c => c.nom), ["Lyon", "Villeurbanne"]);
  assert.deepEqual([...cs[0].codesPostaux], ["69001", "69002", "69003", "69009"]);
  assert.deepEqual(api.srchCommunes({ erreur: 1 }).length, 0);
  assert.equal(api.srchCommuneLabel(cs[1]), "Villeurbanne (69100)");
  assert.equal(api.srchCommuneLabel(cs[0]), "Lyon (69001 à 69009, 4 codes postaux)");
  assert.equal(api.srchApplyCommune("Villeur", cs[1]), "69100");
  assert.equal(api.srchApplyCommune("69003, 69100; villeur", cs[1]), "69003, 69100");
  assert.equal(api.srchApplyCommune("69100, Lyon", cs[0]), "69100, 69001, 69002, 69003, 69009");
  // le résultat est une localisation valide pour buildParams
  assert.equal(buildParams({ loc: api.srchApplyCommune("69100, Lyon", cs[0]) }).get("code_postal_ban_in"), "69100,69001,69002,69003,69009");
});

test("recherche enregistrée autour d'une adresse : conservée, nommée, sans coordonnées invalides", () => {
  const s = F.favCleanSearch({ id: "s2", hash: "#/dpe?adr=x&lat=45.7&lon=4.8&rayon=500", d: { adr: "12 rue X, Lyon", lat: "45.7", lon: "4.8", rayon: "500", conso: "" } });
  assert.deepEqual(s.d, { adr: "12 rue X, Lyon", lat: "45.7", lon: "4.8", rayon: "500" });
  assert.equal(s.name, "12 rue X, Lyon (500 m)");
  assert.equal(buildParams(s.d).get("geo_distance"), "4.8,45.7,500");
  assert.equal(F.favCleanSearch({ id: "s3", d: { adr: "12 rue X", lat: "abc", lon: "4.8" } }), null); // ni loc, ni numéro, ni coordonnées
  const m = F.favCleanSearch({ id: "s4", d: { loc: "69003", adr: "12 rue X", lat: "", lon: "4.8", rayon: "300" } });
  assert.deepEqual(m.d, { loc: "69003" });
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
