// Fixtures réelles : API DVF mutations3 (https://app.dvf.etalab.gouv.fr/api/mutations3/69383/<section>), Lyon 3e, relevées le 30/11/2026.
//  - revente : parcelle 69383000AL0101 (2 rue de l'Épée), lot 11 acheté 195 000 € le 05/10/2021, revendu 255 000 € le 01/12/2021 ;
//  - decoupe : parcelle 69383000AT0059, 3 logements vendus ensemble le 30/01/2026 (420 000 €), puis 5 ventes de logements isolés ;
//  - bloc    : parcelle 69383000AB0015, 11 logements vendus en bloc le 31/01/2024 (5 M€), lots non renseignés, aucune vente ultérieure.
const test = require("node:test");
const assert = require("node:assert/strict");
const F = require("./parcelle.fixture.json");
const { parcZoneNonCouverte, parcSection, parcCarrez, parcLocal, parcMutations, parcCleLot, parcDuree, parcChaines, parcSignaux,
  parcVenteBien, parcAnalyse, parcJours } = require("../js/parcelle.js");

const AL = "69383000AL0101", AT = "69383000AT0059", AB = "69383000AB0015";

test("zones non couvertes par DVF", () => {
  assert.match(parcZoneNonCouverte("67"), /Alsace-Moselle/);
  assert.match(parcZoneNonCouverte("57123"), /Alsace-Moselle/);
  assert.match(parcZoneNonCouverte("68224"), /Alsace-Moselle/);
  assert.match(parcZoneNonCouverte("976"), /Mayotte/);
  assert.match(parcZoneNonCouverte("97611"), /Mayotte/);
  assert.equal(parcZoneNonCouverte("69"), null);
  assert.equal(parcZoneNonCouverte("974"), null);
  assert.equal(parcZoneNonCouverte(undefined), null);
});

test("parcSection : IDU → commune et préfixe de section", () => {
  assert.deepEqual(parcSection("69383000AL0101"), { commune: "69383", prefix: "000AL" });
  assert.deepEqual(parcSection("75103000AB0001"), { commune: "75103", prefix: "000AB" });
  assert.equal(parcSection(null), null);
});

test("parcLocal / parcCarrez : lots, Carrez, lot principal", () => {
  const x = { type_local: "Appartement", surface_reelle_bati: "110.0", nombre_pieces_principales: "4", lot1_numero: "12", lot1_surface_carrez: "117.14",
    lot2_numero: "13", lot2_surface_carrez: "nan", lot3_numero: "None", lot3_surface_carrez: "nan" };
  assert.equal(parcCarrez(x), 117.14);
  assert.deepEqual(parcLocal(x), { type: "Appartement", surface: 110, carrez: 117.14, pieces: 4, lots: ["12", "13"], lot: "12" });
  // le lot principal est celui qui porte la Carrez, même s'il n'est pas le premier
  const y = { type_local: "Appartement", surface_reelle_bati: "44.0", lot1_numero: "39", lot1_surface_carrez: "nan", lot2_numero: "13", lot2_surface_carrez: "44.01" };
  assert.equal(parcLocal(y).lot, "13");
  assert.equal(parcCleLot({ type: "Dépendance", lot: "5" }), null);
  assert.equal(parcCleLot({ type: "Maison", lot: null }), "MAISON");
  assert.equal(parcCleLot({ type: "Appartement", lot: null }), null);
});

test("parcMutations : toutes les mutations de la parcelle, par date, avec locaux et lots", () => {
  const ms = parcMutations(F.revente, AL);
  assert.equal(ms.length, 10);
  assert.deepEqual(ms.map(m => m.date).slice(0, 3), ["2021-07-12", "2021-10-05", "2021-12-01"]);
  const m = ms.find(x => x.id === "2021-618444");
  assert.equal(m.prix, 255000);
  assert.equal(m.nbLogements, 1);
  assert.equal(m.locaux[0].carrez, 55.35);
  assert.equal(m.locaux[0].surface, 49);
  assert.match(m.adresse, /EPEE/);
  // une mutation « terrain » (aucun local) est conservée
  const t = parcMutations(F.decoupe, AT).find(x => x.id === "2025-944392");
  assert.ok(t); assert.equal(t.locaux.length, 0);
  // les lignes d'une autre parcelle sont ignorées
  assert.equal(parcMutations(F.revente, "69383000ZZ9999").length, 0);
});

test("vente multi-lots avec locaux commerciaux conservée, sans filtre type toSales", () => {
  const m = parcMutations(F.decoupe, AT).find(x => x.id === "2026-415069");
  assert.equal(m.nbPrincipaux, 1); // 1 local commercial + 1 dépendance
  assert.equal(m.nbLogements, 0);
  assert.equal(m.nbDep, 1);
});

test("revente du même lot : plus-value (€ et %) et durée de détention", () => {
  const chaines = parcChaines(parcMutations(F.revente, AL));
  const c = chaines.find(x => x.cle === "L11");
  assert.equal(c.evenements.length, 2);
  const p = c.paires[0];
  assert.equal(p.achat.prix, 195000);
  assert.equal(p.vente.prix, 255000);
  assert.equal(p.gain, 60000);
  assert.ok(Math.abs(p.pct - 30.769) < 0.01);
  assert.equal(p.jours, 57);
  assert.equal(p.estime, false);
  assert.equal(parcJours("2021-10-05", "2021-12-01"), 57);
});

test("signal revente rapide : < 2 ans et > 20 %", () => {
  const a = parcAnalyse(F.revente, AL, {});
  const s = a.signaux.find(x => x.type === "revente-rapide" && x.lot === "11");
  assert.ok(s);
  assert.equal(s.jours, 57);
  assert.equal(s.gain, 60000);
  // même lot revendu, mais plus de 2 ans après : pas de signal (fabriqué à partir de la fixture)
  const lent = F.revente.map(r => r.id_mutation === "2021-618444" ? { ...r, date_mutation: "2024-01-01" } : r);
  assert.ok(!parcAnalyse(lent, AL, {}).signaux.some(x => x.lot === "11"));
  // plus-value de 10 % seulement : pas de signal
  const faible = F.revente.map(r => r.id_mutation === "2021-618444" ? { ...r, valeur_fonciere: "210000.0" } : r);
  assert.ok(!parcAnalyse(faible, AL, {}).signaux.some(x => x.lot === "11"));
});

test("prix ventilé au prorata des surfaces pour un achat multi-logements, marqué estimé", () => {
  const base = { nature_mutation: "Vente", id_parcelle: "P", type_local: "Appartement", nombre_lots: "1", latitude: "1", longitude: "1" };
  const rows = [
    { ...base, id_mutation: "A", date_mutation: "2025-01-10", valeur_fonciere: "300000", lot1_numero: "1", surface_reelle_bati: "60" },
    { ...base, id_mutation: "A", date_mutation: "2025-01-10", valeur_fonciere: "300000", lot1_numero: "2", surface_reelle_bati: "40" },
    { ...base, id_mutation: "B", date_mutation: "2025-06-10", valeur_fonciere: "240000", lot1_numero: "1", surface_reelle_bati: "60" },
  ];
  const ch = parcChaines(parcMutations(rows, "P")).find(c => c.cle === "L1");
  assert.equal(ch.paires[0].achat.prix, 180000);
  assert.equal(ch.paires[0].achat.estime, true);
  assert.equal(ch.paires[0].gain, 60000);
  assert.equal(ch.paires[0].estime, true);
  assert.equal(parcChaines(parcMutations(rows, "P")).find(c => c.cle === "L2").paires.length, 0);
});

test("lots de surfaces incompatibles : pas de chaînage", () => {
  const base = { nature_mutation: "Vente", id_parcelle: "P", type_local: "Appartement", nombre_lots: "1", lot1_numero: "7", valeur_fonciere: "100000" };
  const rows = [{ ...base, id_mutation: "A", date_mutation: "2024-01-01", surface_reelle_bati: "30" },
    { ...base, id_mutation: "B", date_mutation: "2024-06-01", surface_reelle_bati: "80", valeur_fonciere: "200000" }];
  assert.equal(parcChaines(parcMutations(rows, "P")).filter(c => c.paires.length).length, 0);
});

test("signal découpe : 3 logements en bloc puis ventes de logements isolés (lots du bloc inconnus)", () => {
  // la vraie mutation 2026-413904 porte les lots 16-18, aucun revendu ensuite : avec les lots, pas de signal (voir test suivant) ;
  // sans numéros de lots (DVF ne les renseigne pas toujours), on retombe sur le comptage de toutes les ventes de logements isolés
  const sansLots = F.decoupe.map(r => ({ ...r, lot1_numero: "None", lot2_numero: "None", lot3_numero: "None", lot4_numero: "None", lot5_numero: "None" }));
  const a = parcAnalyse(sansLots, AT, {});
  const d = a.signaux.find(x => x.type === "decoupe");
  assert.ok(d);
  assert.equal(d.lotsConnus, false);
  assert.equal(d.mutation, "2026-413904");
  assert.equal(d.nbLogements, 3);
  assert.equal(d.prix, 420000);
  assert.equal(d.ventesLot, 5);
  assert.equal(d.premiere, "2026-02-05");
  assert.equal(d.derniere, "2026-05-12");
  assert.equal(d.totalRevente, 160000 + 149000 + 195000 + 195000 + 185000);
});

test("signal découpe : lots du bloc connus et jamais revendus (AT0059) : pas de signal", () => {
  assert.ok(!parcAnalyse(F.decoupe, AT, {}).signaux.some(x => x.type === "decoupe"));
});

test("vente en bloc sans vente ultérieure : ni découpe ni chaînage", () => {
  const a = parcAnalyse(F.bloc, AB, {});
  assert.equal(a.mutations.length, 1);
  assert.equal(a.mutations[0].nbLogements, 11);
  assert.equal(a.signaux.length, 0);
  assert.equal(a.chaines.length, 0); // lots non renseignés : pas de chaînage possible
});

test("vente du bien : même type, surface à ±10 % (Carrez ou bâtie)", () => {
  const ms = parcMutations(F.revente, AL);
  const ids = parcVenteBien(ms, { typeLabel: "Appartement", surf: 49 }).map(v => v.mutation);
  assert.ok(ids.includes("2021-615973") && ids.includes("2021-618444"));
  assert.ok(!ids.includes("2021-611097")); // 90 m²
  // Carrez 55,35 : un DPE de 55 m² correspond aussi
  assert.ok(parcVenteBien(ms, { typeLabel: "Appartement", surf: 55 }).some(v => v.mutation === "2021-618444"));
  assert.deepEqual(parcVenteBien(ms, { typeLabel: "Maison", surf: 49 }), []);
  assert.deepEqual(parcVenteBien(ms, { typeLabel: "Appartement", surf: null }), []);
});

test("parcDuree", () => {
  assert.equal(parcDuree(1), "1 jour");
  assert.equal(parcDuree(57), "57 jours");
  assert.equal(parcDuree(300), "10 mois");
  assert.equal(parcDuree(900), "2 ans et 6 mois");
  assert.equal(parcDuree(730), "2 ans");
});

test("signaux : aucune donnée", () => {
  assert.deepEqual(parcSignaux([], []), []);
  assert.deepEqual(parcAnalyse([], AL, {}).mutations, []);
});

const AT61 = "69383000AT0061";

test("vente en bloc de 16 logements (AT0061) : jamais « ce bien », même à surface égale", () => {
  const ms = parcMutations(F.bloc61, AT61);
  assert.equal(ms.length, 1);
  assert.equal(ms[0].nbLogementsTotal, 16);
  assert.equal(ms[0].prix, 3400000);
  assert.deepEqual(parcVenteBien(ms, { typeLabel: "Appartement", surf: 70 }), []);
  assert.deepEqual(parcAnalyse(F.bloc61, AT61, { typeLabel: "Appartement", surf: 83 }).ventesBien, []);
});

test("vente du bien : « probable » seulement si candidat unique sur la parcelle", () => {
  const base = { nature_mutation: "Vente", id_parcelle: "P", type_local: "Appartement", nombre_lots: "1", surface_reelle_bati: "70", valeur_fonciere: "300000" };
  const one = [{ ...base, id_mutation: "A", date_mutation: "2024-01-10", lot1_numero: "1" }];
  const two = [...one, { ...base, id_mutation: "B", date_mutation: "2025-03-10", lot1_numero: "2" }];
  const bien = { typeLabel: "Appartement", surf: 70 };
  assert.deepEqual(parcVenteBien(parcMutations(one, "P"), bien).map(v => v.unique), [true]);
  assert.deepEqual(parcVenteBien(parcMutations(two, "P"), bien).map(v => v.unique), [false, false]);
  // le bloc AT0061 ne devient pas candidat quand de vraies ventes unitaires existent sur la parcelle
  const mixte = [...F.bloc61, ...two.map(x => ({ ...x, id_parcelle: AT61 }))];
  const v = parcAnalyse(mixte, AT61, bien).ventesBien;
  assert.equal(v.length, 2);
  assert.ok(v.every(x => x.mutation !== "2025-944806" && !x.unique));
});

test("mutation à cheval sur une autre section : prix global, ni plus-value ni vente du bien", () => {
  const base = { nature_mutation: "Vente", id_parcelle: "P", type_local: "Appartement", nombre_lots: "1", lot1_numero: "7", surface_reelle_bati: "50" };
  const rows = [{ ...base, id_mutation: "A", date_mutation: "2024-01-01", valeur_fonciere: "100000" },
    { ...base, id_mutation: "B", date_mutation: "2024-09-01", valeur_fonciere: "400000" }];
  assert.equal(parcChaines(parcMutations(rows, "P"))[0].paires[0].gain, 300000); // sans détection : plus-value calculée
  const ms = parcMutations(rows, "P", new Set(["B"]));
  assert.equal(ms.find(m => m.id === "B").autresSections, true);
  assert.equal(ms.find(m => m.id === "B").autresParcelles, true);
  assert.equal(parcChaines(ms)[0].paires[0].gain, null);
  assert.deepEqual(parcVenteBien(ms, { typeLabel: "Appartement", surf: 50 }).map(v => v.mutation), ["A"]);
});

test("même liste de lots répétée sur plusieurs locaux (mutation 2022-1156314) : pas de chaînage", () => {
  const AL22 = "69383000AL0022";
  const ms = parcMutations(F.lotsPartages, AL22);
  assert.equal(ms.length, 1);
  assert.equal(ms[0].nbPrincipaux, 4); // 18, 18, 18, 40 m², tous avec les lots 21 et 23
  const tous = [...F.lotsPartages, { ...F.lotsPartages[0], id_mutation: "X-1", date_mutation: "2030-06-01", valeur_fonciere: "150000", surface_reelle_bati: "18.0" }];
  assert.equal(parcChaines(parcMutations(tous, AL22)).filter(c => c.paires.length).length, 0);
});

test("découpe : seules les ventes ultérieures des lots de la vente en bloc comptent", () => {
  const base = { nature_mutation: "Vente", id_parcelle: "P", type_local: "Appartement", nombre_lots: "1" };
  const ap = (id, date, lot, prix) => ({ ...base, id_mutation: id, date_mutation: date, valeur_fonciere: String(prix), lot1_numero: lot, surface_reelle_bati: "40" });
  const bloc = ["1", "2", "3"].map(l => ap("BLOC", "2024-01-01", l, 600000));
  const etrangers = [ap("U1", "2024-05-01", "90", 150000), ap("U2", "2024-06-01", "91", 150000), ap("U3", "2024-07-01", "1", 190000)];
  assert.ok(!parcAnalyse([...bloc, ...etrangers], "P", {}).signaux.some(x => x.type === "decoupe")); // une seule vente d'un lot du bloc (lot 1)
  const d = parcAnalyse([...bloc, ...etrangers, ap("U4", "2024-08-01", "2", 190000)], "P", {}).signaux.find(x => x.type === "decoupe");
  assert.ok(d); assert.equal(d.lotsConnus, true); assert.equal(d.ventesLot, 2);
});

test("prix ventilé : on sait si c'est l'achat ou la revente qui l'est", () => {
  const base = { nature_mutation: "Vente", id_parcelle: "P", type_local: "Appartement", nombre_lots: "1" };
  const rows = [
    { ...base, id_mutation: "A", date_mutation: "2025-01-10", valeur_fonciere: "100000", lot1_numero: "1", surface_reelle_bati: "60" },
    { ...base, id_mutation: "B", date_mutation: "2025-06-10", valeur_fonciere: "400000", lot1_numero: "1", surface_reelle_bati: "60" },
    { ...base, id_mutation: "B", date_mutation: "2025-06-10", valeur_fonciere: "400000", lot1_numero: "2", surface_reelle_bati: "60" }];
  const p = parcChaines(parcMutations(rows, "P")).find(c => c.cle === "L1").paires[0];
  assert.equal(p.achat.estime, false);
  assert.equal(p.vente.estime, true); // c'est la REVENTE qui est ventilée, pas l'achat
  assert.equal(p.estime, true);
});
