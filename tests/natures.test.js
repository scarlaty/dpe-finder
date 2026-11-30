const test = require("node:test");
const assert = require("node:assert/strict");
const { analyseNatures, analyseVefa, analyseAdjudications, analyseTerrains, analyseCommerces, natQuantile, natDist } = require("../js/natures.js");
const { toSales, prepSales } = require("../js/market.js");

const LL = [45.76, 4.84];
let seq = 0;
// Ligne DVF minimale (valeurs au format de l'API : chaînes, « nan » / « None » pour l'absence).
const row = (o = {}) => ({ id_mutation: "M" + (o.m ?? ++seq), date_mutation: "2025-03-10", nature_mutation: "Vente", valeur_fonciere: "200000.0",
  id_parcelle: "69383000AL0001", type_local: "Appartement", surface_reelle_bati: "50.0", surface_terrain: "nan", lot1_numero: "1",
  lot1_surface_carrez: "nan", lot2_surface_carrez: "nan", lot3_surface_carrez: "nan", lot4_surface_carrez: "nan", lot5_surface_carrez: "nan",
  latitude: "45.7601", longitude: "4.8401", nombre_pieces_principales: "2.0", adresse_numero: "1.0", adresse_nom_voie: "RUE X", ...o });
const VEFA = "Vente en l'état futur d'achèvement";
const comps = (n, m2 = 4000, date = "2025-01-15") => {
  const rows = Array.from({ length: n }, (_, i) => row({ m: "C" + i, date_mutation: date, valeur_fonciere: String(m2 * 50 + i * 500), lot1_numero: String(i) }));
  return prepSales(toSales(rows));
};

test("natQuantile et natDist", () => {
  assert.equal(natQuantile([1, 2, 3, 4], .5), 2.5);
  assert.equal(natQuantile([], .5), null);
  assert.ok(Math.abs(natDist([45, 4], [45.001, 4]) - 111.32) < 0.5);
});

test("VEFA : programmes regroupés par parcelle, ventes multi-logements exclues", () => {
  const rows = [
    row({ m: 1, nature_mutation: VEFA, id_parcelle: "P1", valeur_fonciere: "300000.0", date_mutation: "2024-06-01" }),
    row({ m: 2, nature_mutation: VEFA, id_parcelle: "P1", valeur_fonciere: "350000.0", date_mutation: "2024-09-01" }),
    row({ m: 3, nature_mutation: VEFA, id_parcelle: "P2", valeur_fonciere: "400000.0" }),
    // deux logements dans la même mutation : exclue
    row({ m: 4, nature_mutation: VEFA, valeur_fonciere: "500000.0" }), row({ m: 4, nature_mutation: VEFA, valeur_fonciere: "500000.0", lot1_numero: "2" }),
    // classique : ignorée par le bloc VEFA
    row({ m: 5, valeur_fonciere: "100000.0" }),
  ];
  const v = analyseVefa(rows, { ll: LL, R: 300, comps: [], typeLabel: "Appartement" });
  assert.equal(v.n, 3);
  assert.equal(v.programmes.length, 2);
  assert.equal(v.programmes[0].parcelle, "P1");
  assert.equal(v.programmes[0].n, 2);
  assert.equal(v.programmes[0].med, (6000 + 7000) / 2);
  assert.deepEqual(v.programmes[0].periode, ["2024-06-01", "2024-09-01"]);
  assert.equal(v.faible, true);
  assert.equal(v.ecart, null); // pas de comparables
});

test("VEFA : écart neuf / ancien, prix à la date sans indice, actualisés avec indice", () => {
  const rows = [row({ m: 1, nature_mutation: VEFA, valeur_fonciere: "300000.0" })]; // 6 000 €/m²
  const v = analyseVefa(rows, { ll: LL, R: 300, comps: comps(5, 4000), typeLabel: "Appartement" });
  assert.equal(v.mode, "à la date");
  assert.ok(Math.abs(v.ecart - 50) < 2); // 6000 / ~4000
  // indice : même facteur pour neuf et ancien (ventes du même trimestre) : écart inchangé
  const index = { byQ: { "2025-Q1": 100 }, last: { q: "2025-Q4", v: 110 } };
  const c = prepSales(comps(5, 4000), { index });
  const w = analyseVefa(rows, { ll: LL, R: 300, comps: c, typeLabel: "Appartement", index });
  assert.equal(w.mode, "actualisé");
  assert.ok(Math.abs(w.ecart - v.ecart) < 1e-6);
  // ancien sans m2Now pour la plupart : repli à la date
  const partiel = c.map((s, i) => (i < 3 ? { ...s, m2Now: null } : s));
  assert.equal(analyseVefa(rows, { ll: LL, R: 300, comps: partiel, typeLabel: "Appartement", index }).mode, "à la date");
  // type différent : les maisons ne servent pas de comparables à un appartement neuf
  const mais = comps(5, 3000).map(s => ({ ...s, type: "Maison" }));
  assert.equal(analyseVefa(rows, { ll: LL, R: 300, comps: mais, typeLabel: "Appartement" }).ecart, null);
});

test("limite au rayon R et filtre des valeurs aberrantes", () => {
  const far = row({ m: 1, nature_mutation: VEFA, latitude: "45.77", longitude: "4.85" }); // ~1,4 km
  const aberr = row({ m: 2, nature_mutation: VEFA, valeur_fonciere: "1000.0" }); // 20 €/m²
  assert.equal(analyseVefa([far, aberr], { ll: LL, R: 300, comps: [], typeLabel: "Appartement" }), null);
  assert.equal(analyseVefa([far], { ll: LL, R: 3000, comps: [], typeLabel: "Appartement" }).n, 1);
});

test("adjudications : décote actualisée et par année", () => {
  const adj = [row({ m: 1, nature_mutation: "Adjudication", valeur_fonciere: "100000.0" }), // 2 000 €/m² vs ~4 000
    row({ m: 2, nature_mutation: "Adjudication", valeur_fonciere: "120000.0" })];
  const c = comps(5, 4000);
  const a = analyseAdjudications(adj, { ll: LL, R: 300, comps: c, typeLabel: "Appartement" });
  assert.equal(a.n, 2);
  assert.equal(a.mode, "à la date");
  assert.ok(a.decote < -35 && a.decote > -55, String(a.decote));
  assert.equal(a.nComparees, 2);
  assert.equal(a.faible, true);
  // année sans assez de références : pas de décote
  const b = analyseAdjudications(adj.map(x => ({ ...x, date_mutation: "2023-05-05" })), { ll: LL, R: 300, comps: c, typeLabel: "Appartement" });
  assert.equal(b.decote, null);
  assert.equal(b.n, 2);
  // avec indice
  const index = { byQ: { "2025-Q1": 100 }, last: { q: "2025-Q4", v: 120 } };
  const d = analyseAdjudications(adj, { ll: LL, R: 300, comps: prepSales(comps(5, 4000), { index }), typeLabel: "Appartement", index });
  assert.equal(d.mode, "actualisé");
  assert.ok(Math.abs(d.decote - a.decote) < 1e-6);
  // adjudication d'un autre type : ignorée
  assert.equal(analyseAdjudications(adj.map(x => ({ ...x, type_local: "Maison" })), { ll: LL, R: 300, comps: c, typeLabel: "Appartement" }), null);
  assert.equal(analyseAdjudications([row({ m: 9 })], { ll: LL, R: 300, comps: c, typeLabel: "Appartement" }), null);
});

test("terrains à bâtir : surface des parcelles distinctes, fourchette, aberrants", () => {
  const T = (m, extra) => row({ m, nature_mutation: "Vente terrain à bâtir", type_local: "None", surface_reelle_bati: "nan", lot1_numero: "None", ...extra });
  const rows = [
    // mutation 1 : deux parcelles (400 + 200 m²), la première répétée sur deux lignes (même nature de culture) → 600 m²
    T(1, { valeur_fonciere: "300000.0", id_parcelle: "A", surface_terrain: "400.0", nature_culture: "sols" }),
    T(1, { valeur_fonciere: "300000.0", id_parcelle: "A", surface_terrain: "400.0", nature_culture: "sols" }),
    T(1, { valeur_fonciere: "300000.0", id_parcelle: "B", surface_terrain: "200.0", nature_culture: "sols" }),
    T(2, { valeur_fonciere: "150000.0", id_parcelle: "C", surface_terrain: "500.0" }),            // 300 €/m²
    T(3, { valeur_fonciere: "1000.0", id_parcelle: "D", surface_terrain: "500.0" }),              // 2 €/m² : aberrant
    T(4, { valeur_fonciere: "100000.0", id_parcelle: "E", surface_terrain: "20.0" }),             // 20 m² : trop petit
    T(5, { valeur_fonciere: "100000.0", id_parcelle: "F", surface_terrain: "300.0", latitude: "46.5" }), // hors rayon
    T(6, { valeur_fonciere: "250000.0", id_parcelle: "G", surface_terrain: "250.0", type_local: "Maison" }), // contient un logement
  ];
  const t = analyseTerrains(rows, { ll: LL, R: 300 });
  assert.equal(t.n, 2);
  assert.equal(t.med, 400); // (500 + 300) / 2
  assert.equal(t.min, 300); assert.equal(t.max, 500);
  assert.equal(t.p25, 350); assert.equal(t.p75, 450);
  assert.equal(t.faible, true);
  assert.equal(analyseTerrains([], { ll: LL, R: 300 }), null);
});

test("locaux commerciaux : seuls les locaux commerciaux (dépendances tolérées), prix au m² bâti", () => {
  const C = (m, extra) => row({ m, type_local: "Local industriel. commercial ou assimilé", ...extra });
  const rows = [
    C(1, { valeur_fonciere: "250000.0", surface_reelle_bati: "100.0" }),                                            // 2 500
    C(1, { valeur_fonciere: "250000.0", id_parcelle: "X", type_local: "Dépendance", surface_reelle_bati: "0.0" }),  // dépendance : tolérée
    C(2, { valeur_fonciere: "300000.0", surface_reelle_bati: "100.0" }), C(2, { valeur_fonciere: "300000.0", type_local: "Appartement" }), // mixte : exclu
    C(3, { valeur_fonciere: "60000.0", surface_reelle_bati: "5.0" }),                                               // 5 m² : trop petit
    C(4, { valeur_fonciere: "100.0", surface_reelle_bati: "100.0" }),                                               // 1 €/m² : aberrant
    C(5, { valeur_fonciere: "400000.0", surface_reelle_bati: "100.0", nature_mutation: "Adjudication" }),           // autre nature
    C(6, { valeur_fonciere: "180000.0", surface_reelle_bati: "60.0", lot1_numero: "1" }),
    C(6, { valeur_fonciere: "180000.0", surface_reelle_bati: "60.0", lot1_numero: "1" }),                           // ligne répétée : comptée une fois → 3 000
  ];
  const c = analyseCommerces(rows, { ll: LL, R: 300 });
  assert.equal(c.n, 2);
  assert.equal(c.med, 2750);
  assert.equal(c.min, 2500); assert.equal(c.max, 3000);
});

test("analyseNatures : blocs sans données à null ; valeurs manquantes tolérées", () => {
  const a = analyseNatures([row({ m: 1 })], { ll: LL, R: 300, comps: comps(5), typeLabel: "Appartement" });
  assert.deepEqual(a, { vefa: null, adjudications: null, terrains: null, commerces: null });
  assert.equal(analyseNatures([], { ll: LL, R: 300, comps: [], typeLabel: "Maison" }).vefa, null);
  const x = row({ m: 7, nature_mutation: VEFA, latitude: "None", valeur_fonciere: "nan" });
  assert.doesNotThrow(() => analyseNatures([x], { ll: LL, R: 300, comps: [], typeLabel: "Appartement" }));
});

test("comparaison neuf / ancien sur une base homogène : dépendances déduites ignorées, filtre de surface appliqué aux deux séries", () => {
  const rows = [row({ m: 1, nature_mutation: VEFA, valeur_fonciere: "300000.0" })]; // 6 000 €/m², 50 m²
  const base = comps(5, 4000);
  // comparables dont m2 a été réduit par la déduction des dépendances (m2Brut conservé) : l'écart ne doit pas bouger
  const deduits = base.map(s => ({ ...s, m2: s.m2 * 0.8 }));
  const a = analyseVefa(rows, { ll: LL, R: 300, comps: base, typeLabel: "Appartement" });
  const b = analyseVefa(rows, { ll: LL, R: 300, comps: deduits, typeLabel: "Appartement" });
  assert.ok(Math.abs(a.ecart - b.ecart) < 1e-9);
  // filtre de surface : un neuf de 50 m² est écarté si le bien fait 100 m² (±30 %)
  assert.equal(analyseVefa(rows, { ll: LL, R: 300, comps: base, typeLabel: "Appartement", surf: 100 }).ecart, null);
  assert.equal(analyseVefa(rows, { ll: LL, R: 300, comps: base, typeLabel: "Appartement", surf: 55 }).surfFiltre, true);
  const adj = [row({ m: 2, nature_mutation: "Adjudication", valeur_fonciere: "100000.0" })];
  assert.equal(analyseAdjudications(adj, { ll: LL, R: 300, comps: base, typeLabel: "Appartement", surf: 100 }).decote, null);
  assert.ok(analyseAdjudications(adj, { ll: LL, R: 300, comps: base, typeLabel: "Appartement", surf: 50 }).decote < -40);
});
