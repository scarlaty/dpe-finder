const test = require("node:test");
const assert = require("node:assert/strict");
const { rentalStatus, dpeValidity, scoreDpe, confidence, countCriteria, smallSurfaceNotice, wideningPlan } = require("../js/rules.js");

const D = (y, m, d) => new Date(y, m - 1, d);

test("rentalStatus : G métropole interdit depuis 2025 + gel", () => {
  const s = rentalStatus("G", "69", D(2026, 5, 1));
  assert.equal(s.level, "interdit");
  assert.equal(s.label, "Location interdite depuis 2025");
  assert.match(s.detail, /24\/08\/2022/);
});

test("rentalStatus : bornes pile au 1/1/2028 (F)", () => {
  assert.equal(rentalStatus("F", "75", D(2027, 12, 31)).level, "bientot");
  const s = rentalStatus("F", "75", D(2028, 1, 1));
  assert.equal(s.level, "interdit");
  assert.equal(s.label, "Location interdite depuis 2028");
});

test("rentalStatus : fenêtre de 3 ans", () => {
  assert.equal(rentalStatus("F", "75", D(2025, 1, 1)).level, "bientot");   // exactement 3 ans
  assert.equal(rentalStatus("F", "75", D(2024, 12, 31)).level, "ok");       // 3 ans + 1 jour
  const b = rentalStatus("F", "75", D(2026, 6, 1));
  assert.equal(b.label, "Location interdite en 2028");
  assert.equal(rentalStatus("E", "75", D(2031, 1, 1)).level, "bientot");
  assert.equal(rentalStatus("E", "75", D(2030, 12, 31)).level, "ok");
  assert.equal(rentalStatus("E", "75", D(2034, 1, 1)).level, "interdit");
});

test("rentalStatus : A-D autorisés, E sans gel", () => {
  for (const e of ["A", "B", "C", "D"]) assert.equal(rentalStatus(e, "75", D(2040, 1, 1)).level, "ok");
  const e = rentalStatus("e", "75", D(2026, 1, 1));
  assert.equal(e.level, "ok");
  assert.equal(e.label, "Location autorisée");
  assert.doesNotMatch(e.detail, /gelés/);
});

test("rentalStatus : outre-mer", () => {
  assert.equal(rentalStatus("G", "974", D(2027, 12, 31)).level, "bientot");
  assert.equal(rentalStatus("G", "974", D(2028, 1, 1)).level, "interdit");
  assert.equal(rentalStatus("F", "971", D(2028, 6, 1)).level, "bientot");
  assert.equal(rentalStatus("F", "976", D(2031, 1, 1)).level, "interdit");
  const e = rentalStatus("E", "972", D(2040, 1, 1));
  assert.equal(e.level, "ok");
  assert.match(rentalStatus("G", "973", D(2026, 1, 1)).detail, /01\/07\/2024/);
});

test("rentalStatus : inconnu", () => {
  for (const x of [null, undefined, "", "H", "NC"]) assert.equal(rentalStatus(x, "75").level, "inconnu");
});

test("dpeValidity : date de fin fournie", () => {
  const v = dpeValidity({ date_fin_validite_dpe: "2033-03-12" }, D(2026, 1, 1));
  assert.equal(v.valid, true);
  assert.equal(v.label, "Valide jusqu'au 12/03/2033");
  assert.equal(v.until.getFullYear(), 2033);
});

test("dpeValidity : borne et expiré", () => {
  assert.equal(dpeValidity({ date_fin_validite_dpe: "2026-11-30" }, new Date(2026, 10, 30, 18, 0)).valid, true);
  const v = dpeValidity({ date_fin_validite_dpe: "2026-11-29" }, D(2026, 11, 30));
  assert.equal(v.valid, false);
  assert.equal(v.label, "Expiré depuis le 29/11/2026");
});

test("dpeValidity : repli établissement + 10 ans, et inconnu", () => {
  const v = dpeValidity({ date_etablissement_dpe: "2015-06-01" }, D(2026, 1, 1));
  assert.equal(v.valid, false);
  assert.equal(v.label, "Expiré depuis le 01/06/2025");
  assert.deepEqual(dpeValidity({}, D(2026, 1, 1)), { valid: null, until: null, label: "Validité inconnue" });
  assert.equal(dpeValidity(null).valid, null);
  assert.equal(dpeValidity({ date_fin_validite_dpe: "n'importe quoi" }).valid, null);
});

test("scoreDpe : correspondance exacte, partielle, aucun critère", () => {
  const r = { conso_5_usages_par_m2_ep: 245, emission_ges_5_usages_par_m2: 52, surface_habitable_logement: 64 };
  assert.equal(scoreDpe(r, { conso: "245", consoTol: "2", ges: "52", gesTol: "1", surf: "64", surfTol: "1" }), 100);
  assert.equal(scoreDpe(r, { conso: "247", consoTol: "2" }), 50);
  assert.equal(scoreDpe(r, { conso: "", ges: "", surf: "" }), null);
  assert.equal(scoreDpe({}, { conso: "245", consoTol: "2" }), null);
});

test("scoreDpe : étiquettes (égale, adjacente, éloignée)", () => {
  const r = { etiquette_dpe: "E", etiquette_ges: "D" };
  assert.equal(scoreDpe(r, { etiq: "E" }), 100);
  assert.equal(scoreDpe(r, { etiq: "F" }), 50);
  assert.equal(scoreDpe(r, { etiq: "D" }), 50);
  assert.equal(scoreDpe(r, { etiq: "G" }), 0);
  assert.equal(scoreDpe(r, { etiq: "E", etiqGes: "B" }), 50); // DPE égal (1), GES D vs B éloigné (0)
  assert.equal(scoreDpe(r, { etiq: "E", etiqGes: "F" }), 25); // incohérent : DPE recherché F (0,5), GES D vs F (0)
  assert.equal(scoreDpe(r, { etiq: "E", etiqGes: "E" }), 75); // 1 et 0,5
});

test("scoreDpe : coût annuel", () => {
  const r = { cout_total_5_usages: 1500 };
  assert.equal(scoreDpe(r, { coutMin: "1230", coutMax: "1710" }), 100);
  assert.equal(scoreDpe(r, { coutMin: "1230", coutMax: "1500" }), 100);
  assert.equal(scoreDpe({ cout_total_5_usages: 1710 * 1.15 }, { coutMin: "1230", coutMax: "1710" }), 50);
  assert.equal(scoreDpe({ cout_total_5_usages: 1710 * 1.3 }, { coutMin: "1230", coutMax: "1710" }), 0);
  assert.equal(scoreDpe({ cout_total_5_usages: 5000 }, { coutMin: "1230", coutMax: "1710" }), 0);
  assert.equal(scoreDpe({ cout_total_5_usages: 1000 }, { coutMin: "1230", coutMax: "" }), 0 + Math.round(100 * (1 - 230 / (0.3 * 1230))));
});

test("confidence : seuils et null (n >= 2)", () => {
  assert.deepEqual(confidence(100, 2), { level: "tres-probable", label: "Très probable" });
  assert.equal(confidence(90, 3).level, "tres-probable");
  assert.equal(confidence(89, 2).level, "probable");
  assert.equal(confidence(70, 2).label, "Probable");
  assert.deepEqual(confidence(69, 2), { level: "faible", label: "Peu probable" });
  assert.deepEqual(confidence(0, 2), { level: "faible", label: "Peu probable" });
  assert.deepEqual(confidence(null, 2), { level: null, label: "–" });
});

test("confidence : un seul critère plafonné à probable, aucun critère -> –", () => {
  assert.deepEqual(confidence(100, 1), { level: "probable", label: "Probable" });
  assert.equal(confidence(95, 1).level, "probable");
  assert.equal(confidence(50, 1).level, "faible");
  assert.deepEqual(confidence(100, 0), { level: null, label: "–" });
  assert.deepEqual(confidence(100), { level: null, label: "–" });
});

test("countCriteria : conso, ges, surf non vides", () => {
  assert.equal(countCriteria({ conso: "245", ges: "", surf: "64" }), 2);
  assert.equal(countCriteria({ conso: "", ges: " ", surf: "", etiq: "E" }), 0);
  assert.equal(countCriteria({ conso: "1,5", ges: "3", surf: "4" }), 3);
  assert.equal(countCriteria(null), 0);
});

test("smallSurfaceNotice : < 40 m² et DPE avant le 01/07/2024", () => {
  const n = smallSurfaceNotice({ surface_habitable_logement: 25, date_etablissement_dpe: "2023-05-10" });
  assert.equal(n.label, "Classe peut-être révisable");
  assert.match(n.detail, /1er juillet 2024/);
  assert.match(n.detail, /ADEME/);
  assert.ok(smallSurfaceNotice({ surface_habitable_logement: 39.9, date_etablissement_dpe: "2024-06-30" }));
  assert.equal(smallSurfaceNotice({ surface_habitable_logement: 25, date_etablissement_dpe: "2024-07-01" }), null);
  assert.equal(smallSurfaceNotice({ surface_habitable_logement: 40, date_etablissement_dpe: "2020-01-01" }), null);
  assert.equal(smallSurfaceNotice({ surface_habitable_logement: 25 }), null);
  assert.equal(smallSurfaceNotice(null), null);
});

const base = {
  numero: "", loc: "69003", conso: "245", consoTol: "1", ges: "52", gesTol: "1", etiq: "E", etiqGes: "D",
  coutMin: "1230", coutMax: "1710", surf: "64", surfTol: "1", type: "appartement", etage: "3",
  anMin: "1975", anMax: "1975", dateMin: "2020-01-01", dateMax: "2024-01-01",
};

test("wideningPlan : 4 paliers cumulatifs, loc conservé, entrée intacte", () => {
  const copie = JSON.stringify(base);
  const plan = wideningPlan(base);
  assert.equal(JSON.stringify(base), copie);
  assert.equal(plan.length, 4);
  assert.deepEqual([plan[0].d.consoTol, plan[0].d.gesTol, plan[0].d.surfTol], ["3", "3", "5"]);
  assert.deepEqual([plan[1].d.consoTol, plan[1].d.gesTol, plan[1].d.surfTol], ["5", "5", "10"]);
  assert.equal(plan[1].d.etiq, "E");
  assert.deepEqual([plan[2].d.etage, plan[2].d.etiq, plan[2].d.etiqGes, plan[2].d.coutMin, plan[2].d.coutMax], ["", "", "", "", ""]);
  assert.equal(plan[2].d.anMin, "1975");
  assert.deepEqual([plan[3].d.anMin, plan[3].d.anMax, plan[3].d.dateMin, plan[3].d.dateMax], ["", "", "", ""]);
  assert.equal(plan[3].d.consoTol, "5");
  for (const s of plan) { assert.equal(s.d.loc, "69003"); assert.ok(s.desc.length > 5); }
});

test("wideningPlan : numéro renseigné, ou rien à élargir", () => {
  assert.deepEqual(wideningPlan({ ...base, numero: "2169E0622408L" }), []);
  assert.deepEqual(wideningPlan({ loc: "69003", conso: "", ges: "", surf: "", etiq: "", etiqGes: "", etage: "", coutMin: "", coutMax: "", anMin: "", anMax: "", dateMin: "", dateMax: "" }), []);
});

test("wideningPlan : pas d'étape identique, pas de rétrécissement", () => {
  const d = { ...base, consoTol: "10", gesTol: "10", surfTol: "20" };
  const plan = wideningPlan(d);
  assert.equal(plan.length, 2);
  assert.equal(plan[0].d.consoTol, "10");
  assert.equal(plan[0].d.etiq, "");
  const seul = wideningPlan({ loc: "69", conso: "200", consoTol: "1", ges: "", gesTol: "1", surf: "", surfTol: "1" });
  assert.equal(seul.length, 2);
  assert.equal(seul[0].d.gesTol, "1"); // GES non saisi : tolérance inchangée
});
