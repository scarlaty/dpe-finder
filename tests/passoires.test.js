const test = require("node:test");
const assert = require("node:assert/strict");
const P = require("../js/passoires.js");

const row = (o = {}) => ({ numero_dpe: "D" + Math.random(), adresse_ban: "3 Rue A 69003 Lyon", surface_habitable_logement: 40.2, numero_etage_appartement: 2,
  etiquette_dpe: "F", date_etablissement_dpe: "2026-01-10", code_departement_ban: "69", ...o });

const data = (o = {}) => ({
  types: { A: { tout: { n: 100, med: 4000, medNow: 4100 }, recent: { n: 50, med: 4200, medNow: 4300 } } },
  valeurVerte: { A: { groupes: { DE: { n: 30, medNow: 4500 }, FG: { n: 25, medNow: 4000 } } } }, ...o });

test("déduplication : le plus récent par logement, regroupés comptés", () => {
  const a1 = row({ numero_dpe: "old", date_etablissement_dpe: "2024-01-01" });
  const a2 = row({ numero_dpe: "new", date_etablissement_dpe: "2026-05-01", surface_habitable_logement: 39.6, adresse_ban: "3  rue a 69003 LYON" });
  const b = row({ numero_dpe: "b", complement_adresse_logement: "Apt 4", date_etablissement_dpe: "2025-01-01" });
  const c = row({ numero_dpe: "c", numero_etage_appartement: 3, date_etablissement_dpe: "2025-06-01" });
  const d = P.pasDedup([a1, b, a2, c]);
  assert.equal(d.regroupes, 1);
  assert.deepEqual(d.rows.map(r => r.numero_dpe), ["new", "c", "b"]);
});

test("déduplication : sans adresse BAN, aucun regroupement hasardeux", () => {
  const d = P.pasDedup([row({ adresse_ban: "", numero_dpe: "x" }), row({ adresse_ban: "", numero_dpe: "y" })]);
  assert.equal(d.rows.length, 2); assert.equal(d.regroupes, 0);
  assert.deepEqual(P.pasDedup(null), { rows: [], regroupes: 0 });
});

test("prix de référence : ordre recent.medNow, recent.med, tout.medNow, tout.med", () => {
  const d = data();
  assert.equal(P.pasRefPrice(d, "A").source, "recent.medNow");
  d.types.A.recent.medNow = null; assert.deepEqual([P.pasRefPrice(d, "A").source, P.pasRefPrice(d, "A").prix], ["recent.med", 4200]);
  d.types.A.recent.med = null; assert.equal(P.pasRefPrice(d, "A").source, "tout.medNow");
  d.types.A.tout.medNow = null; assert.equal(P.pasRefPrice(d, "A").source, "tout.med");
  d.types.A.tout.med = null; assert.equal(P.pasRefPrice(d, "A"), null);
  assert.equal(P.pasRefPrice(null, "A"), null);
  assert.equal(P.pasRefPrice(data(), "M"), null);
  assert.equal(P.pasRefPrice(data(), "appartement").prix, 4300);
});

test("décote et gain : conditionnés à 20 ventes dans chaque groupe", () => {
  let c = P.pasContext(data(), "A");
  assert.ok(Math.abs(c.gainM2 - 4300 * (1 - 4000 / 4500)) < 1e-9);
  assert.ok(Math.abs(c.decote.ratio - 4000 / 4500) < 1e-9);
  assert.equal(c.decote.pct, 11.1);
  const d = data(); d.valeurVerte.A.groupes.FG.n = 19;
  c = P.pasContext(d, "A");
  assert.equal(c.decote, null); assert.equal(c.gainM2, null); assert.ok(c.ref);
  const e = data(); e.valeurVerte.A.groupes.DE.n = 20; assert.ok(P.pasContext(e, "A").gainM2 > 0);
  const f = data(); delete f.valeurVerte; assert.equal(P.pasContext(f, "A").decote, null);
  const g = P.pasContext(null, "A"); assert.deepEqual([g.ref, g.decote, g.gainM2], [null, null, null]);
});

test("enrichissement : valeur, valeur décotée, gain ; null sans surface ou sans contexte", () => {
  const ctx = P.pasContext(data(), "A");
  const r = P.pasEnrich(row({ surface_habitable_logement: 50 }), ctx);
  assert.equal(r._valeur, 215000);
  assert.equal(r._valeurDecote, Math.round(50 * 4300 * 4000 / 4500));
  assert.equal(r._valeurRetenue, r._valeurDecote);
  assert.equal(r._gain, 215000 - r._valeurDecote);
  const s = P.pasEnrich(row({ surface_habitable_logement: "" }), ctx);
  assert.deepEqual([s._valeur, s._gain], [null, null]);
  const n = P.pasEnrich(row({ surface_habitable_logement: 50 }), P.pasContext(null, "A"));
  assert.deepEqual([n._valeur, n._valeurDecote, n._valeurRetenue, n._gain], [null, null, null, null]);
});

test("synthèse et tri", () => {
  const ctx = P.pasContext(data(), "A");
  const rows = [row({ etiquette_dpe: "G", surface_habitable_logement: 20, date_etablissement_dpe: "2026-03-01", numero_dpe: "1" }),
    row({ etiquette_dpe: "F", surface_habitable_logement: 80, date_etablissement_dpe: "2026-02-01", numero_dpe: "2" }),
    row({ etiquette_dpe: "F", surface_habitable_logement: null, date_etablissement_dpe: "2026-04-01", numero_dpe: "3" })].map(r => P.pasEnrich(r, ctx));
  const s = P.pasSummary(rows);
  assert.deepEqual([s.nF, s.nG, s.n, s.surface, s.nValeur], [2, 1, 3, 100, 2]);
  assert.equal(s.gain, rows[0]._gain + rows[1]._gain);
  assert.deepEqual(P.pasSortRows(rows, "date").map(r => r.numero_dpe), ["3", "1", "2"]);
  assert.deepEqual(P.pasSortRows(rows, "valeur").map(r => r.numero_dpe), ["2", "1", "3"]);
});

test("paramètres de requête", () => {
  const p = P.pasBuildParams("69383", "A");
  assert.equal(p.get("code_insee_ban_eq"), "69383");
  assert.equal(p.get("etiquette_dpe_in"), "F,G");
  assert.equal(p.get("type_batiment_eq"), "appartement");
  assert.equal(p.get("sort"), "-date_etablissement_dpe");
  assert.equal(p.get("size"), String(P.PAS_PAGE));
  assert.ok(p.get("select").split(",").includes("code_departement_ban"));
  assert.equal(P.pasBuildParams("2A004", "maison").get("type_batiment_eq"), "maison");
  assert.throws(() => P.pasBuildParams("6938", "A"));
  assert.throws(() => P.pasBuildParams("69383", "X"));
});

test("pagination : suit next, plafonne, détecte la péremption", async () => {
  const pages = { u1: { total: 5, results: [1, 2], next: "u2" }, u2: { total: 5, results: [3, 4], next: "u3" }, u3: { total: 5, results: [5] } };
  const f = async u => pages[u];
  assert.deepEqual(await P.pasFetchPages(f, "u1", 10), { rows: [1, 2, 3, 4, 5], total: 5, truncated: false });
  assert.deepEqual(await P.pasFetchPages(f, "u1", 3), { rows: [1, 2, 3], total: 5, truncated: true });
  assert.equal(await P.pasFetchPages(f, "u1", 10, () => true), null);
});

test("colonnes CSV", () => {
  const ctx = P.pasContext(data(), "A");
  const r = P.pasEnrich(row({ numero_dpe: "N1", etiquette_ges: "E", conso_5_usages_par_m2_ep: 410.5 }), ctx);
  const cols = P.pasCsvColumns(() => ({ label: "Location interdite en 2028" }));
  assert.deepEqual(cols.map(c => c.h), ["Adresse", "Complément", "Surface (m²)", "Étiquette DPE", "Étiquette GES", "Consommation (kWh/m²/an)",
    "Date d'établissement", "Statut location", "Valeur estimée (€)", "Valeur avec décote passoire (€)", "Gain potentiel D–E (€)", "N° DPE"]);
  const v = cols.map(c => c.get(r));
  assert.equal(v[0], "3 Rue A 69003 Lyon"); assert.equal(v[1], "étage 2"); assert.equal(v[2], 40.2);
  assert.equal(v[6], "10/01/2026"); assert.equal(v[7], "Location interdite en 2028"); assert.equal(v[11], "N1");
  assert.equal(v[8], Math.round(40.2 * 4300)); assert.equal(v[10], v[8] - v[9]);
  const nul = cols.map(c => c.get(P.pasEnrich(row(), P.pasContext(null, "A"))));
  assert.deepEqual([nul[8], nul[9], nul[10]], [null, null, null]);
});

test("médiane F–G >= D–E : ni décote ni gain", () => {
  const d = data(); d.valeurVerte.A.groupes.FG.medNow = 4500;
  let c = P.pasContext(d, "A");
  assert.equal(c.decote, null); assert.equal(c.gainM2, null); assert.equal(c.pasDeDecote, true); assert.ok(c.ref);
  d.valeurVerte.A.groupes.FG.medNow = 5000; c = P.pasContext(d, "A");
  const r = P.pasEnrich(row({ surface_habitable_logement: 50 }), c);
  assert.deepEqual([r._valeurDecote, r._gain, r._valeurRetenue], [null, null, r._valeur]);
  assert.equal(P.pasContext(data(), "A").pasDeDecote, false);
});

test("gain = valeur de référence − valeur avec décote (même base)", () => {
  const r = P.pasEnrich(row({ surface_habitable_logement: 50 }), P.pasContext(data(), "A"));
  assert.equal(r._gain, r._valeur - r._valeurDecote);
});

test("complément : étage seulement s'il est > 0 et absent du texte", () => {
  assert.equal(P.pasComplement(row({ numero_etage_appartement: 0 })), "");
  assert.equal(P.pasComplement(row({ numero_etage_appartement: 3 })), "étage 3");
  assert.equal(P.pasComplement(row({ complement_adresse_logement: "Etage 5", numero_etage_appartement: 0 })), "Etage 5");
  assert.equal(P.pasComplement(row({ complement_adresse_logement: "Etage 5", numero_etage_appartement: 5 })), "Etage 5");
  const a = row({ numero_etage_appartement: 0, numero_dpe: "a" }), b = row({ numero_etage_appartement: 1, numero_dpe: "b" });
  assert.equal(P.pasDedup([a, b]).rows.length, 2);
});
