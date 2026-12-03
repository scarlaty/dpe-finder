// Recalcul 2026 (coefficient électricité 2,3 → 1,9) : règles pures + recherche de bout en bout.
// Cas réels ADEME (dpe03existant) relevés le 30/11/2026.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { etiquetteDouble, avant2026, consoCompatible, etiqCompatible, rowMatchesForm, matchInfo, scoreDpe, wideningPlan } = require("../js/rules.js");

const ELEC_2023 = { numero_dpe: "2369E0958357Q", date_etablissement_dpe: "2023-03-22", date_derniere_modification_dpe: "2026-01-12", surface_habitable_logement: 68.8,
  etiquette_dpe: "B", etiquette_ges: "A", conso_5_usages_par_m2_ep: 101.8, conso_5_usages_par_m2_ef: 53, emission_ges_5_usages_par_m2: 3 };
const GAZ_AUX = { numero_dpe: "2369E1837792B", date_etablissement_dpe: "2023-06-03", date_derniere_modification_dpe: "2026-01-12", surface_habitable_logement: 73.8,
  etiquette_dpe: "E", etiquette_ges: "E", conso_5_usages_par_m2_ep: 252.9, conso_5_usages_par_m2_ef: 249, emission_ges_5_usages_par_m2: 55 };
const DPE_2026 = { numero_dpe: "2669E0669676Q", date_etablissement_dpe: "2026-03-09", date_derniere_modification_dpe: "2026-03-09", surface_habitable_logement: 56,
  etiquette_dpe: "D", etiquette_ges: "B", conso_5_usages_par_m2_ep: 215, conso_5_usages_par_m2_ef: 113, emission_ges_5_usages_par_m2: 8 };
const PETITE = { numero_dpe: "2369E1998929Q", date_etablissement_dpe: "2023-06-15", date_derniere_modification_dpe: "2026-01-12", surface_habitable_logement: 35,
  etiquette_dpe: "G", etiquette_ges: "C", conso_5_usages_par_m2_ep: 432.2, conso_5_usages_par_m2_ef: 227, emission_ges_5_usages_par_m2: 17 };

test("etiquetteDouble : bornes exclusives (EP et GES), la pire des deux", () => {
  assert.equal(etiquetteDouble(70, 1, 60), "B");
  assert.equal(etiquetteDouble(69.9, 1, 60), "A");
  assert.equal(etiquetteDouble(109.9, 1, 60), "B");
  assert.equal(etiquetteDouble(110, 1, 60), "C");
  assert.equal(etiquetteDouble(50, 6, 60), "B");
  assert.equal(etiquetteDouble(50, 5.9, 60), "A");
  assert.equal(etiquetteDouble(50, 11, 60), "C");
  assert.equal(etiquetteDouble(50, 30, 60), "D");
  assert.equal(etiquetteDouble(180, 1, 60), "D");
  assert.equal(etiquetteDouble(420, 1, 60), "G");
  assert.equal(etiquetteDouble(300, 5, 60), "E");
  assert.equal(etiquetteDouble(100, 31, 60), "D");
});

test("etiquetteDouble : < 40 m² ou valeur absente → null", () => {
  assert.equal(etiquetteDouble(100, 5, 39.9), null);
  assert.equal(etiquetteDouble(100, 5, 40), "B");
  assert.equal(etiquetteDouble(null, 5, 60), null);
  assert.equal(etiquetteDouble(100, null, 60), null);
});

test("avant2026 : tout électrique 2023, gaz + auxiliaires, 2026, petite surface, garde-fous", () => {
  const e = avant2026(ELEC_2023);
  assert.ok(Math.abs(e.ep - 123.5) < 0.1);
  assert.equal(e.etiq, "C");
  const g = avant2026(GAZ_AUX);
  assert.ok(Math.abs(g.ep - (252.9 + 4 / 9 * 3.9)) < 0.1);
  assert.equal(g.etiq, "E");
  assert.equal(avant2026(DPE_2026), null);
  assert.equal(avant2026(PETITE).etiq, null);
  assert.ok(avant2026(PETITE).ep > 432.2);
  assert.equal(avant2026({ ...ELEC_2023, conso_5_usages_par_m2_ef: 120 }), null);        // ep < ef
  assert.equal(avant2026({ ...ELEC_2023, conso_5_usages_par_m2_ef: null }), null);
  assert.equal(avant2026({ ...ELEC_2023, date_etablissement_dpe: null }), null);
  assert.equal(avant2026({ ...GAZ_AUX, conso_5_usages_par_m2_ef: 252.8 }), null);          // écart < 0,5
});

test("consoCompatible : valeur actuelle ou d'avant 2026 (+ 0,5 d'arrondi)", () => {
  assert.equal(consoCompatible(ELEC_2023, 102, 1), true);        // actuelle
  assert.equal(consoCompatible(ELEC_2023, 123, 1), true);        // d'avant (123,5)
  assert.equal(consoCompatible(ELEC_2023, 150, 1), false);
  assert.equal(consoCompatible(ELEC_2023, 124.9, 1), true);
  assert.equal(consoCompatible(ELEC_2023, 125.2, 1), false);
  // tout électrique (valeur citée par le relecteur) : 126,5 / 66,6 → 153,1 = 66,6 × 2,3
  const tout = { date_etablissement_dpe: "2024-01-10", date_derniere_modification_dpe: "2026-01-12", conso_5_usages_par_m2_ep: 126.5, conso_5_usages_par_m2_ef: 66.6 };
  assert.ok(Math.abs(avant2026(tout).ep - 153.1) < 0.1);
  assert.equal(consoCompatible(DPE_2026, 215, 0), true);
  assert.equal(consoCompatible(DPE_2026, 250, 5), false);        // DPE de 2026 : pas d'ancienne valeur
  assert.equal(consoCompatible({ ...ELEC_2023, conso_5_usages_par_m2_ep: null }, 100, 5), false);
});

test("etiqCompatible : actuelle, d'avant 2026, ou non calculable", () => {
  assert.equal(etiqCompatible(ELEC_2023, "B"), true);
  assert.equal(etiqCompatible(ELEC_2023, "C"), true);
  assert.equal(etiqCompatible(ELEC_2023, "D"), false);
  assert.equal(etiqCompatible(DPE_2026, "E"), false);
  assert.equal(etiqCompatible(PETITE, "F"), true);                                    // < 40 m² : on garde
  assert.equal(etiqCompatible({ ...ELEC_2023, conso_5_usages_par_m2_ef: null }, "G"), true);
  assert.equal(etiqCompatible(ELEC_2023, ""), true);
});

test("matchInfo : actuelle / avant2026 / null", () => {
  assert.equal(matchInfo(ELEC_2023, { conso: "102", consoTol: "1" }).via, "actuelle");
  assert.equal(matchInfo(ELEC_2023, { conso: "123", consoTol: "1" }).via, "avant2026");
  assert.equal(matchInfo(ELEC_2023, { etiq: "C" }).via, "avant2026");
  assert.equal(matchInfo(ELEC_2023, { etiq: "B" }).via, "actuelle");
  assert.equal(matchInfo(ELEC_2023, { surf: "68" }).via, null);
});

test("scoreDpe : meilleur rapprochement entre valeur actuelle et d'avant 2026", () => {
  assert.equal(scoreDpe(ELEC_2023, { conso: "123.5", consoTol: "1" }), 100);
  assert.equal(scoreDpe(ELEC_2023, { conso: "101.8", consoTol: "1" }), 100);
  assert.equal(scoreDpe(ELEC_2023, { etiq: "C" }), 100);
  assert.equal(scoreDpe(ELEC_2023, { etiq: "B" }), 100);
  assert.equal(scoreDpe(DPE_2026, { etiq: "E" }), 50);
});

test("wideningPlan : aucune étape identique à la précédente", () => {
  const plan = wideningPlan({ loc: "69003", conso: "123", consoTol: "1", etiq: "C", surf: "68", surfTol: "1" });
  assert.ok(plan.length >= 2);
  for (let i = 1; i < plan.length; i++) assert.notDeepEqual(plan[i].d, plan[i - 1].d);
});

// --- Bout en bout : buildParams (search.js, extrait sans le DOM) + requête API réelle + filtre client -------------
function loadBuildParams() {
  const core = fs.readFileSync(path.join(__dirname, "../js/core.js"), "utf8");
  const search = fs.readFileSync(path.join(__dirname, "../js/search.js"), "utf8");
  const fields = core.match(/const FIELDS = (\[[\s\S]*?\]);/)[1];
  const code = search.slice(search.indexOf("// Champs nécessaires"), search.indexOf("// ----"));
  const R = require("../js/rules.js");
  return new Function("RULES_LETTRES", "MAX", "num", "rulesNum", "etiquettesIncoherentes", "consoClasseAnnonce", `const FIELDS = ${fields};\n${code}\nreturn { buildParams, consoRange, needsClientFilter };`)(
    "ABCDEFG", 500, v => (v === "" || v == null ? null : Number(v)), R.rulesNum, R.etiquettesIncoherentes, R.consoClasseAnnonce);
}
const API = "https://data.ademe.fr/data-fair/api/v1/datasets/dpe03existant/lines";

test("buildParams : plage de conso et étiquettes (jusqu'à 2 classes meilleures)", () => {
  const { buildParams, consoRange } = loadBuildParams();
  assert.deepEqual(consoRange(123, 1), [100, 124.5]);
  const p = buildParams({ loc: "69003", conso: "123", consoTol: "1", etiq: "C", surf: "", ges: "", etage: "" });
  assert.equal(p.get("conso_5_usages_par_m2_ep_gte"), "100");
  assert.equal(p.get("conso_5_usages_par_m2_ep_lte"), "124.5");
  assert.equal(p.get("etiquette_dpe_in"), "A,B,C");
  assert.equal(buildParams({ loc: "69", etiq: "E", etage: "" }).get("etiquette_dpe_in"), "C,D,E");
  assert.equal(buildParams({ loc: "69", etiq: "A", etage: "" }).get("etiquette_dpe_in"), "A");
  assert.match(p.get("select"), /conso_5_usages_par_m2_ef/);
  assert.match(p.get("select"), /date_derniere_modification_dpe/);
  assert.equal(p.get("etiquette_dpe_eq"), null);
});

test("bout en bout : l'annonce affiche la valeur d'origine, la requête retrouve le DPE réel", async t => {
  const { buildParams } = loadBuildParams();
  // Annonce du DPE 2369E0958357Q (tout électrique, 2023) : valeur d'origine ≈ 123,5 kWh/m², classe C (publié : 101,8, B).
  const origine = Math.round(avant2026(ELEC_2023).ep);
  const d = { loc: "69003", conso: String(origine), consoTol: "1", surf: "68.8", surfTol: "1", etiq: "C", ges: "", etage: "", type: "" };
  const p = buildParams(d);
  let j;
  try {
    const res = await fetch(`${API}?${p}`, { signal: AbortSignal.timeout(20000) });
    if (!res.ok) throw new Error("HTTP " + res.status);
    j = await res.json();
  } catch (e) { return t.skip("API ADEME injoignable : " + e.message); }
  const brut = j.results.find(r => r.numero_dpe === ELEC_2023.numero_dpe);
  assert.ok(brut, "la requête construite doit renvoyer le DPE réel");
  assert.equal(rowMatchesForm(brut, d), true);
  assert.equal(matchInfo(brut, d).via, "avant2026");
  // Sans le recalcul, la recherche conso ± tol sur la valeur publiée l'aurait raté.
  assert.equal(Math.abs(brut.conso_5_usages_par_m2_ep - Number(d.conso)) > 1, true);
});

// --- Altitude > 800 m, garde-fou, marges d'arrondi, date de recalcul, saisie à virgule -----------------------------
// Ligne réelle ADEME (30/11/2026) : 73700, altitude > 800 m. Publiée 355,6 = E ; ancienne 430,4 = F (seuil F < 500 en altitude).
const ALTITUDE = { numero_dpe: "2573E1813681Y", date_etablissement_dpe: "2025-06-03", date_derniere_modification_dpe: "2026-01-19",
  surface_habitable_logement: 51.9, classe_altitude: "supérieur à 800m", etiquette_dpe: "E", etiquette_ges: "C",
  conso_5_usages_par_m2_ep: 355.6, conso_5_usages_par_m2_ef: 187.2, emission_ges_5_usages_par_m2: 14, code_postal_ban: "73700" };

test("etiquetteDouble : seuils altitude > 800 m", () => {
  assert.equal(etiquetteDouble(355.6, 14, 51.9, "supérieur à 800m"), "E");
  assert.equal(etiquetteDouble(355.6, 14, 51.9, "inférieur à 400m"), "F");
  assert.equal(etiquetteDouble(355.6, 14, 51.9), "F");
  assert.equal(etiquetteDouble(389.9, 14, 60, "supérieur à 800m"), "E");
  assert.equal(etiquetteDouble(390, 14, 60, "supérieur à 800m"), "F");
  assert.equal(etiquetteDouble(499.9, 14, 60, "supérieur à 800m"), "F");
  assert.equal(etiquetteDouble(500, 14, 60, "supérieur à 800m"), "G");
  assert.equal(etiquetteDouble(100, 79.9, 60, "supérieur à 800m"), "E");
  assert.equal(etiquetteDouble(100, 80, 60, "supérieur à 800m"), "F");
  assert.equal(etiquetteDouble(100, 110, 60, "supérieur à 800m"), "G");
  assert.equal(etiquetteDouble(300, 5, 60, "400-800m"), "E");
});

test("altitude : annonce « 430, F » retenue pour 2573E1813681Y ; garde-fou si l'actuelle ne concorde pas", () => {
  assert.equal(avant2026(ALTITUDE).etiq, "F");
  assert.equal(avant2026(ALTITUDE).ep, 430.4);
  assert.equal(rowMatchesForm(ALTITUDE, { conso: "430", consoTol: "1", etiq: "F" }), true);
  assert.equal(matchInfo(ALTITUDE, { conso: "430", consoTol: "1", etiq: "F" }).via, "avant2026");
  assert.equal(etiqCompatible(ALTITUDE, "E"), true);
  assert.equal(etiqCompatible(ALTITUDE, "G"), false);
  // Sans classe_altitude exploitable, l'actuelle recalculée (F) ≠ publiée (E) : ancienne étiquette inconnue, ligne gardée.
  const sansAlt = { ...ALTITUDE, classe_altitude: undefined };
  assert.equal(avant2026(sansAlt).etiq, null);
  assert.equal(etiqCompatible(sansAlt, "G"), true);
});

test("consoCompatible : marge d'arrondi 0,5 sur la valeur actuelle aussi", () => {
  assert.equal(consoCompatible(ELEC_2023, 102, 0), true);        // 101,8 publié
  assert.equal(consoCompatible(ELEC_2023, 102.3, 0), true);
  assert.equal(consoCompatible(ELEC_2023, 102.4, 0), false);
});

test("matchInfo : la valeur la plus proche l'emporte après élargissement", () => {
  // tol 5 : 108 est à 6,2 de l'actuelle (101,8)... et à 15,5 de l'ancienne → actuelle ; 120 : ancienne plus proche.
  assert.equal(matchInfo(ELEC_2023, { conso: "102", consoTol: "5" }).via, "actuelle");
  assert.equal(matchInfo(ELEC_2023, { conso: "122", consoTol: "5" }).via, "avant2026");
  assert.equal(matchInfo(ELEC_2023, { conso: "112", consoTol: "12" }).via, "actuelle"); // 10,2 contre 11,5
});

test("avant2026 : exige une modification à partir du 01/12/2025", () => {
  assert.equal(avant2026({ ...ELEC_2023, date_derniere_modification_dpe: "2025-11-30" }), null);
  assert.equal(avant2026({ ...ELEC_2023, date_derniere_modification_dpe: "2025-12-01" }) != null, true);
  assert.equal(avant2026({ ...ELEC_2023, date_derniere_modification_dpe: undefined }), null);
  assert.equal(consoCompatible({ ...ELEC_2023, date_derniere_modification_dpe: "2025-06-01" }, 123, 1), false);
});

test("buildParams : altitude dans le select, virgule décimale, bout en bout altitude", async t => {
  const { buildParams } = loadBuildParams();
  const p = buildParams({ loc: "73700", conso: "430,4", consoTol: "1", surf: "", ges: "14,0", gesTol: "0", etiq: "F", etage: "" });
  assert.match(p.get("select"), /classe_altitude/);
  assert.equal(p.get("emission_ges_5_usages_par_m2_gte"), "14");
  assert.equal(p.get("conso_5_usages_par_m2_ep_lte"), "431.9");
  const d = { loc: "73700", conso: "430", consoTol: "1", surf: "51.9", surfTol: "1", etiq: "F", ges: "", etage: "", type: "" };
  let j;
  try {
    const res = await fetch(`${API}?${buildParams(d)}`, { signal: AbortSignal.timeout(20000) });
    if (!res.ok) throw new Error("HTTP " + res.status);
    j = await res.json();
  } catch (e) { return t.skip("API ADEME injoignable : " + e.message); }
  const brut = j.results.find(r => r.numero_dpe === ALTITUDE.numero_dpe);
  assert.ok(brut, "la requête construite doit renvoyer le DPE d'altitude");
  assert.equal(brut.classe_altitude, "supérieur à 800m");
  assert.equal(rowMatchesForm(brut, d), true);
  assert.equal(matchInfo(brut, d).via, "avant2026");
});
