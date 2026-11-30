// Cas réels ADEME (dpe03existant) relevés le 30/11/2026. La base a été recalculée avec le coefficient électricité 1,9 ;
// js/energie.js reconstruit la valeur d'origine (avant 2026) via rules.js.
const test = require("node:test");
const assert = require("node:assert/strict");
const { recalc2026 } = require("../js/energie.js");

const ELEC_2023 = { numero_dpe: "2369E0958357Q", date_etablissement_dpe: "2023-03-22", date_derniere_modification_dpe: "2025-12-18",
  surface_habitable_logement: 68.8, etiquette_dpe: "B", etiquette_ges: "A", conso_5_usages_par_m2_ep: 101.8,
  conso_5_usages_par_m2_ef: 53, emission_ges_5_usages_par_m2: 3, type_energie_n1: "Électricité" };
const DPE_2026 = { numero_dpe: "2669E0669676Q", date_etablissement_dpe: "2026-03-09", date_derniere_modification_dpe: "2026-03-09",
  surface_habitable_logement: 56, etiquette_dpe: "D", conso_5_usages_par_m2_ep: 215, conso_5_usages_par_m2_ef: 113,
  emission_ges_5_usages_par_m2: 8, type_energie_n1: "Électricité" };
const PETITE = { numero_dpe: "2369E1998929Q", date_etablissement_dpe: "2023-06-15", date_derniere_modification_dpe: "2026-01-07",
  surface_habitable_logement: 35, etiquette_dpe: "G", conso_5_usages_par_m2_ep: 432.2, conso_5_usages_par_m2_ef: 227,
  emission_ges_5_usages_par_m2: 17, type_energie_n1: "Électricité" };
const GAZ_ECS_ELEC = { numero_dpe: "2369E1922209W", date_etablissement_dpe: "2023-06-09", date_derniere_modification_dpe: "2025-12-18",
  surface_habitable_logement: 55, etiquette_dpe: "C", conso_5_usages_par_m2_ep: 125, conso_5_usages_par_m2_ef: 121,
  emission_ges_5_usages_par_m2: 26, type_energie_n1: "Gaz naturel", type_energie_n2: "Électricité" };

test("tout électrique 2023 : valeur d'avant ≈ 123,5, classe B → C", () => {
  const x = recalc2026(ELEC_2023);
  assert.ok(Math.abs(x.avant.ep - 123.5) < 0.1, String(x.avant.ep));
  assert.equal(x.avant.etiq, "C");
  assert.equal(x.apres.ep, 101.8);
  assert.equal(x.apres.etiq, "B"); // étiquette publiée, non recalculée
  assert.equal(x.date, "2025-12-18");
});

test("DPE établi en 2026 : aucune valeur d'avant", () => {
  assert.equal(recalc2026(DPE_2026), null);
});

test("petite surface : EP d'avant reconstruite, classe non calculée", () => {
  const x = recalc2026(PETITE);
  assert.ok(x.avant.ep > 432.2);
  assert.equal(x.avant.etiq, null);
  assert.equal(x.apres.etiq, "G");
});

test("gaz + ECS électrique : écart modeste mais significatif", () => {
  const x = recalc2026(GAZ_ECS_ELEC);
  assert.ok(Math.abs(x.avant.ep - (125 + 4 / 9 * 4)) < 0.1);
  assert.equal(x.avant.etiq, "C");
});

test("données manquantes, ep < ef, écart < 0,5 : null sans exception", () => {
  assert.equal(recalc2026({}), null);
  assert.equal(recalc2026(null), null);
  assert.equal(recalc2026({ ...ELEC_2023, conso_5_usages_par_m2_ef: null }), null);
  assert.equal(recalc2026({ ...ELEC_2023, conso_5_usages_par_m2_ef: 150 }), null);
  assert.equal(recalc2026({ ...GAZ_ECS_ELEC, conso_5_usages_par_m2_ef: 124.9 }), null);
});
