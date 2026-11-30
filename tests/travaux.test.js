// Fixture réelle : audit A23000074278T (jeu ADEME ync2epx48x9azbdnggbygqp0, relevé le 30/11/2026), DPE 2269E1088365X, maison de 52 m².
const test = require("node:test");
const assert = require("node:assert/strict");
const { travObligation, travGrouper, travRangEtape, travRangScenario, travEvolution, travGain, travLienTexte } = require("../js/travaux.js");

const AUDIT = [
 {
  "n_audit": "A23000074278T",
  "numero_dpe": "2269E1088365X",
  "date_etablissement_audit": "2023-09-02",
  "date_fin_validite_audit": "2028-09-01",
  "categorie_scenario": "scénario multi étapes \"principal\"",
  "etape_travaux": "étape finale",
  "travaux_realises": "Remplacement du système de chauffage, Remplacement du système de production d’eau chaude sanitaire",
  "classe_bilan_dpe": "A",
  "cout_travaux": 17250,
  "couts_cumules_travaux": 32300,
  "cout_5_usages": 307.905389871908,
  "ep_conso_5_usages_m2": 41.2779644254867,
  "gain_conso_5_usages_m2_ep": -165.556119849939,
  "gain_relatif_conso_5_usages_m2_ep": -0.800429583112038,
  "gains_cumules_conso_5_usages_m2_ep": -355.615980481826,
  "gains_relatifs_cumules_conso_5_usages_m2_ep": -0.895997495161771
 },
 {
  "n_audit": "A23000074278T",
  "numero_dpe": "2269E1088365X",
  "date_etablissement_audit": "2023-09-02",
  "date_fin_validite_audit": "2028-09-01",
  "categorie_scenario": "état initial",
  "etape_travaux": "état initial",
  "classe_bilan_dpe": "F",
  "cout_5_usages": 1803.19244001085,
  "ep_conso_5_usages_m2": 396.893944907313
 },
 {
  "n_audit": "A23000074278T",
  "numero_dpe": "2269E1088365X",
  "date_etablissement_audit": "2023-09-02",
  "date_fin_validite_audit": "2028-09-01",
  "categorie_scenario": "scénario en une étape \"principal\"",
  "etape_travaux": "étape finale",
  "travaux_realises": "Remplacement du système de chauffage, Isolation des planchers bas, Remplacement du système de production d’eau chaude sanitaire, Isolation de la toiture, Remplacement des menuiseries extérieures",
  "classe_bilan_dpe": "A",
  "cout_travaux": 34010,
  "couts_cumules_travaux": 34010,
  "cout_5_usages": 373.009239785919,
  "ep_conso_5_usages_m2": 58.1896274148856,
  "gain_conso_5_usages_m2_ep": -338.704317492428
 },
 {
  "n_audit": "A23000074278T",
  "numero_dpe": "2269E1088365X",
  "date_etablissement_audit": "2023-09-02",
  "date_fin_validite_audit": "2028-09-01",
  "categorie_scenario": "scénario multi étapes \"principal\"",
  "etape_travaux": "étape première",
  "travaux_realises": "Isolation de la toiture, Isolation des planchers bas, Remplacement du système de chauffage",
  "classe_bilan_dpe": "D",
  "cout_travaux": 12320,
  "couts_cumules_travaux": 12320,
  "cout_5_usages": 1055.22091046293,
  "ep_conso_5_usages_m2": 223.206439573657,
  "gain_conso_5_usages_m2_ep": -173.687505333657
 },
 {
  "n_audit": "A23000074278T",
  "numero_dpe": "2269E1088365X",
  "date_etablissement_audit": "2023-09-02",
  "date_fin_validite_audit": "2028-09-01",
  "categorie_scenario": "scénario multi étapes \"principal\"",
  "etape_travaux": "étape intermédiaire 1",
  "travaux_realises": "Remplacement des menuiseries extérieures",
  "classe_bilan_dpe": "D",
  "cout_travaux": 2730,
  "couts_cumules_travaux": 15050,
  "cout_5_usages": 984.714654925469,
  "ep_conso_5_usages_m2": 206.834084275426,
  "gain_conso_5_usages_m2_ep": -16.3723552982303
 }
];

const D = (y, m, d) => new Date(y, m - 1, d);

test("travGrouper : audit réel, état initial et scénarios triés (principal multi-étapes, puis une étape)", () => {
  const g = travGrouper(AUDIT);
  assert.equal(g.audit.numero, "A23000074278T");
  assert.equal(g.audit.date, "2023-09-02");
  assert.equal(g.audit.autres, 0);
  assert.equal(g.initial.classe, "F");
  assert.ok(Math.abs(g.initial.facture - 1803) < 1);
  assert.equal(g.scenarios.length, 2);
  assert.match(g.scenarios[0].categorie, /multi/);
  assert.deepEqual(g.scenarios[0].etapes.map(e => e.etape_travaux), ["étape première", "étape intermédiaire 1", "étape finale"]);
  assert.deepEqual(g.scenarios[0].etapes.map(e => e.classe_bilan_dpe), ["D", "D", "A"]);
  assert.deepEqual(g.scenarios[0].etapes.map(e => e.couts_cumules_travaux), [12320, 15050, 32300]);
  assert.match(g.scenarios[1].categorie, /une étape/);
});

test("travGrouper : plusieurs audits pour un même DPE → le plus récent, les autres comptés", () => {
  const vieux = AUDIT.map(r => ({ ...r, n_audit: "A22000000001Z", date_etablissement_audit: "2023-01-05" }));
  const g = travGrouper([...vieux, ...AUDIT]);
  assert.equal(g.audit.numero, "A23000074278T");
  assert.equal(g.audit.autres, 1);
  assert.equal(g.scenarios[0].etapes.length, 3);   // pas de mélange d'étapes entre audits
});

test("travGrouper : vide, null, lignes sans n_audit", () => {
  assert.equal(travGrouper([]), null);
  assert.equal(travGrouper(null), null);
  assert.equal(travGrouper([{ etape_travaux: "état initial" }]), null);
});

test("travGrouper : audit sans état initial ni scénario", () => {
  const g = travGrouper([{ n_audit: "A1", etape_travaux: "état initial", categorie_scenario: "état initial", classe_bilan_dpe: "G", date_etablissement_audit: "2024-01-01" }]);
  assert.equal(g.initial.classe, "G");
  assert.equal(g.scenarios.length, 0);
});

test("ordres des étapes et des scénarios", () => {
  assert.ok(travRangEtape("étape première") < travRangEtape("étape intermédiaire 1"));
  assert.ok(travRangEtape("étape intermédiaire 2") < travRangEtape("étape finale"));
  assert.ok(travRangScenario('scénario multi étapes "principal"') < travRangScenario("scénario complémentaire 1"));
  assert.ok(travRangScenario("scénario complémentaire 1") < travRangScenario("scénario complémentaire 2"));
});

test("travObligation : F/G depuis le 01/04/2023, E depuis le 01/01/2025, D en 2034", () => {
  assert.deepEqual(travObligation("G", "maison", D(2026, 11, 30)), { statut: "obligatoire", depuis: "01/04/2023", appartement: false });
  assert.equal(travObligation("F", "maison", D(2023, 3, 31)).statut, "a-venir");
  assert.equal(travObligation("F", "maison", D(2023, 4, 1)).statut, "obligatoire");
  assert.equal(travObligation("E", "maison", D(2024, 12, 31)).statut, "a-venir");
  assert.equal(travObligation("E", "maison", D(2025, 1, 1)).statut, "obligatoire");
  assert.deepEqual(travObligation("D", "immeuble", D(2026, 11, 30)), { statut: "a-venir", depuis: "01/01/2034", appartement: false });
  assert.equal(travObligation("D", "immeuble", D(2034, 1, 1)).statut, "obligatoire");
  assert.equal(travObligation("C", "maison", D(2026, 1, 1)).statut, "non");
  assert.equal(travObligation(null, "maison").statut, "inconnu");
  assert.equal(travObligation("Z", "maison").statut, "inconnu");
  assert.equal(travObligation("G", "appartement", D(2026, 1, 1)).appartement, true);
});

test("travEvolution / travGain : baisse cumulée depuis l'état initial (audit réel A23000074278T), vrai signe moins", () => {
  const g = travGrouper(AUDIT), fin = g.scenarios[0].etapes[2];
  const v = travEvolution(fin, g.initial);
  assert.equal(v.ref, "initial");
  assert.ok(Math.abs(v.abs + 355.6) < 0.1);
  const t = travGain(fin, g.initial);
  assert.equal(t.txt.replace(/[  ]/g, " "), "−356 kWh/m²/an, −90 %");
  assert.match(t.ref, /état initial/);
});

test("travEvolution : cumul incohérent ou absent → gain de l'étape, relatif à l'étape précédente", () => {
  const g = travGrouper(AUDIT), fin = g.scenarios[0].etapes[2];
  const faux = { ...fin, gains_cumules_conso_5_usages_m2_ep: -10 };
  const v = travEvolution(faux, g.initial);
  assert.equal(v.ref, "precedente");
  assert.ok(Math.abs(v.abs + 165.6) < 0.1);
  assert.equal(travGain(g.scenarios[0].etapes[1], g.initial).ref, "par rapport à l'étape précédente");   // pas de cumul dans la ligne
  assert.equal(travGain({}, g.initial).txt, "—");
  assert.match(travGain({ gain_conso_5_usages_m2_ep: 12 }, null).txt, /^[+]12 kWh/);
});

test("travLienTexte : repli par adresse avec ou sans numéro de DPE sur l'audit", () => {
  assert.match(travLienTexte("D1", "D2"), /rattaché au DPE D2/);
  const t = travLienTexte("D1", "");
  assert.doesNotMatch(t, /DPE  [(]/);
  assert.match(t, /non rattaché à un DPE, à vérifier/);
  assert.match(travLienTexte("D1", null), /non rattaché à un DPE/);
});
