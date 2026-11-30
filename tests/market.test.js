// Fixtures réelles (API DVF mutations3, Lyon 3e, relevées le 30/11/2026), partagées avec parcelle.test.js :
//  - appDep : 3 appartements vendus avec 2 dépendances chacun, lot*_surface_carrez renseigné ;
//  - dependances : ventes de dépendances seules (section 000AL) ;
//  - revente : parcelle 69383000AL0101 (lots 11, 13, 17… avec Carrez parfois > surface bâtie).
const test = require("node:test");
const assert = require("node:assert/strict");
const F = require("./parcelle.fixture.json");
const { toSales, toDependanceSales, carrezOf, isVenteBien, prepSales } = require("../js/market.js");

test("toSales : surface Carrez du lot pour un appartement", () => {
  const s = toSales(F.appDep);
  assert.equal(s.length, 3);
  const a = s.find(x => x.id === "2026-418942");
  assert.equal(a.carrez, 117.14);
  assert.equal(a.surface, 117.14);
  assert.equal(a.surfaceBati, 110);
  assert.equal(a.surfaceSrc, "Carrez");
  assert.ok(Math.abs(a.m2 - 415000 / 117.14) < 1e-6);
  assert.equal(a.nbDep, 2);
  assert.equal(a.dependances, true);
});

test("toSales : surface bâtie quand la Carrez est absente ou incohérente", () => {
  const x = { id_mutation: "M", nature_mutation: "Vente", date_mutation: "2025-01-01", valeur_fonciere: "200000", type_local: "Appartement",
    surface_reelle_bati: "50.0", lot1_numero: "1", lot1_surface_carrez: "nan", latitude: "45.7", longitude: "4.8", id_parcelle: "P" };
  assert.equal(toSales([x])[0].surfaceSrc, "bâtie");
  assert.equal(toSales([x])[0].surface, 50);
  assert.equal(toSales([x])[0].carrez, null);
  // Carrez 3 fois supérieure à la surface bâtie : valeur écartée
  const y = toSales([{ ...x, lot1_surface_carrez: "150.0" }])[0];
  assert.equal(y.surfaceSrc, "bâtie");
  // une maison n'utilise jamais la Carrez
  const z = toSales([{ ...x, type_local: "Maison", lot1_surface_carrez: "48.0" }])[0];
  assert.equal(z.surfaceSrc, "bâtie");
  // Carrez seule (surface bâtie nulle)
  assert.equal(toSales([{ ...x, surface_reelle_bati: "0.0", lot1_surface_carrez: "48.0" }])[0].surface, 48);
});

test("carrezOf : somme des lots renseignés", () => {
  assert.equal(carrezOf({ lot1_surface_carrez: "30.5", lot2_surface_carrez: "12.25", lot3_surface_carrez: "nan" }), 42.75);
  assert.equal(carrezOf({ lot1_surface_carrez: "nan" }), null);
});

test("toSales : une vente multi-logements reste exclue", () => {
  const rows = F.decoupe.filter(r => r.id_mutation === "2026-413904");
  assert.equal(toSales(rows).length, 0);
});

test("toDependanceSales : ventes de dépendances seules, prix unitaire", () => {
  const d = toDependanceSales(F.dependances);
  const ids = d.map(x => x.id);
  assert.ok(ids.includes("2026-412893"));
  assert.equal(d.find(x => x.id === "2026-412893").unit, 20000);
  assert.ok(!ids.includes("2025-944148")); // 1 000 € : prix non significatif
  assert.ok(!ids.includes("2025-934197")); // 3 000 € pour 3 dépendances : 1 000 € chacune
  assert.deepEqual(toDependanceSales(F.appDep), []); // logement + dépendances : pas une vente de dépendances seules
  // plusieurs dépendances : prix divisé
  const base = { nature_mutation: "Vente", type_local: "Dépendance", valeur_fonciere: "30000", latitude: "1", longitude: "1", surface_terrain: "nan" };
  const u = toDependanceSales([{ ...base, id_mutation: "X" }, { ...base, id_mutation: "X" }]);
  assert.equal(u[0].nbDep, 2); assert.equal(u[0].unit, 15000);
  // avec terrain : écartée
  assert.equal(toDependanceSales([{ ...base, id_mutation: "Y", surface_terrain: "200" }]).length, 0);
});

test("prepSales : déduction des dépendances, bornée à 40 % du prix", () => {
  const all = toSales(F.appDep);
  prepSales(all, { depUnit: 20000, deduct: false });
  const a = all.find(x => x.id === "2026-418942");
  assert.equal(a.deduit, 0);
  assert.ok(Math.abs(a.m2 - 415000 / 117.14) < 1e-6);
  prepSales(all, { depUnit: 20000, deduct: true });
  assert.equal(a.deduit, 40000);
  assert.ok(Math.abs(a.m2 - 375000 / 117.14) < 1e-6);
  // 152 000 € avec 2 dépendances à 40 000 € : 80 000 > 40 % du prix, pas de déduction
  prepSales(all, { depUnit: 40000, deduct: true });
  assert.equal(all.find(x => x.id === "2026-417181").deduit, 0);
  // retour au prix brut quand l'option est décochée
  prepSales(all, { depUnit: 40000, deduct: false });
  assert.equal(a.deduit, 0);
});

test("prepSales : actualisation par l'indice", () => {
  const all = toSales(F.appDep);
  prepSales(all, { index: { byQ: { "2026-Q2": 100 }, last: { q: "2026-Q4", v: 110 } } });
  const a = all.find(x => x.id === "2026-418942");
  assert.ok(Math.abs(a.m2Now - a.m2 * 1.1) < 1e-6);
  assert.ok(Math.abs(a.prixNow - a.m2Now * a.surface) < 1e-6);
  prepSales(all, {});
  assert.equal(a.m2Now, null);
});

test("isVenteBien : la distance seule ne désigne plus la vente du bien", () => {
  const s = { numero: "10", voie: "RUE DE LA PAIX", parcelle: "69383000AB0001", type: "Appartement", surface: 50, surfaceBati: 48, dist: 5 };
  const bien = { addrDpe: "12RUEDELAPAIX", parcel: "69383000AB0002", typeLabel: "Appartement", surf: 50 };
  assert.equal(isVenteBien(s, bien), false);                                              // voisin à 5 m : autre adresse, autre parcelle
  assert.equal(isVenteBien(s, { ...bien, parcel: "69383000AB0001" }), true);              // même parcelle
  assert.equal(isVenteBien(s, { ...bien, addrDpe: "10RUEDELAPAIX" }), true);              // même adresse
  assert.equal(isVenteBien(s, { ...bien, parcel: null, addrDpe: "" }), false);            // aucune information de lieu
  assert.equal(isVenteBien(s, { ...bien, parcel: "69383000AB0001", typeLabel: "Maison" }), false);
  assert.equal(isVenteBien(s, { ...bien, parcel: "69383000AB0001", surf: 60 }), false);   // surface hors ±10 %
  assert.equal(isVenteBien(s, { ...bien, parcel: "69383000AB0001", surf: 52 }), true);    // 48 bâtie à ±10 % de 52 (ou 50)
  assert.equal(isVenteBien(s, { ...bien, parcel: "69383000AB0001", surf: null }), false);
});

const { normVoie, normNumero, addrKey } = require("../js/market.js");

test("normVoie : abréviations DVF ↔ libellés BAN", () => {
  const pairs = [["AV JEAN JAURES", "Avenue Jean Jaurès"], ["BD DES BELGES", "Boulevard des Belges"], ["CRS LAFAYETTE", "Cours Lafayette"],
    ["PL BELLECOUR", "Place Bellecour"], ["R DE LA PAIX", "Rue de la Paix"], ["CHE DES VIGNES", "Chemin des Vignes"], ["IMP DU PORT", "Impasse du Port"],
    ["ALL DES ROSES", "Allée des Roses"], ["RTE DE LYON", "Route de Lyon"], ["SQ DU PARC", "Square du Parc"], ["RUE DE L EPEE", "Rue de l'Épée"],
    ["AV DU GAL LECLERC", "Avenue du Général Leclerc"], ["RUE ST JEAN", "Rue Saint-Jean"], ["PAS DU MAIL", "Passage du Mail"]];
  for (const [dvf, ban] of pairs) assert.equal(normVoie(dvf), normVoie(ban), `${dvf} / ${ban}`);
  assert.notEqual(normVoie("AV DE LA PAIX"), normVoie("Rue de la Paix"));
  assert.equal(normVoie("QUAI CLAUDE BERNARD"), normVoie("Quai Claude Bernard"));
});

test("normNumero / addrKey : bis, ter, quater et suffixe DVF", () => {
  assert.equal(normNumero("13bis"), "13B");
  assert.equal(normNumero("13 B"), "13B");
  assert.equal(normNumero("13", "B"), "13B");
  assert.equal(normNumero("13.0", "None"), "13");
  assert.equal(normNumero("5 ter"), "5T");
  assert.equal(normNumero("5", "T"), "5T");
  assert.equal(normNumero("7quater"), "7Q");
  assert.equal(normNumero(null), null);
  assert.equal(addrKey("13", "AV JEAN JAURES", "B"), addrKey("13bis", "Avenue Jean Jaurès"));
  assert.equal(addrKey(null, "AV JEAN JAURES"), "");
});

test("isVenteBien : adresse BAN vs DVF abrégée, le suffixe discrimine", () => {
  const s = { numero: "13", suffixe: "B", voie: "AV JEAN JAURES", parcelle: "X", type: "Appartement", surface: 50, surfaceBati: 50 };
  const bien = { addrDpe: addrKey("13bis", "Avenue Jean Jaurès"), parcel: null, typeLabel: "Appartement", surf: 50 };
  assert.equal(isVenteBien(s, bien), true);                                                       // 13bis BAN = 13 + B DVF
  assert.equal(isVenteBien({ ...s, suffixe: null }, bien), false);                                // « 13 » ≠ « 13bis »
  assert.equal(isVenteBien(s, { ...bien, addrDpe: addrKey("13", "Avenue Jean Jaurès") }), false); // « 13 » côté bien ≠ « 13 B » voisin
  assert.equal(isVenteBien({ ...s, suffixe: null }, { ...bien, addrDpe: addrKey("13", "Avenue Jean Jaurès") }), true);
});

test("sectionsFromFeatures : triées par distance au point, dédoublonnées, géométries imbriquées", () => {
  const { sectionsFromFeatures, geomBbox, distToBbox } = require("../js/market.js");
  const sq = (lat, lon, d = 0.001) => ({ type: "Polygon", coordinates: [[[lon, lat], [lon + d, lat], [lon + d, lat + d], [lon, lat + d], [lon, lat]]] });
  const P = (sec, geometry, extra = {}) => ({ properties: { code_insee: "69383", code_arr: "000", code_dep: "69", com_abs: "000", section: sec, ...extra }, geometry });
  const ll = [45.7605, 4.8405];
  const feats = [P("ZZ", sq(45.80, 4.90)), P("LO", sq(45.78, 4.84)), P("AA", sq(45.76, 4.84)), // AA contient le point
    P("LO", sq(45.779, 4.84)), // doublon plus proche : retenu
    P("MP", { type: "MultiPolygon", coordinates: [sq(45.77, 4.85).coordinates, sq(45.7607, 4.8408).coordinates] }), P("VIDE", null)];
  const s = sectionsFromFeatures(feats, ll);
  assert.deepEqual(s.map(x => x.prefix), ["000AA", "000MP", "000LO", "000ZZ", "000VIDE"]);
  assert.equal(s[0].dist, 0);
  assert.ok(s[2].dist < 2100 && s[2].dist > 1500);
  assert.equal(s[4].dist, Infinity);
  assert.deepEqual(geomBbox(sq(1, 2, 0.5)), [1, 2, 1.5, 2.5]);
  assert.equal(geomBbox({ coordinates: [] }), null);
  assert.ok(Math.abs(distToBbox([0, 0], [0.001, 0, 0.002, 0.001]) - 111.32) < 0.1);
  // arrondissement : commune = département + arrondissement
  assert.equal(sectionsFromFeatures([P("AB", sq(45.76, 4.84), { code_arr: "003" })], ll)[0].commune, "69003");
});

const { dvfIndisponible, communeHash, bboxCadastre } = require("../js/market.js");

test("dvfIndisponible : Alsace-Moselle (57, 67, 68) et Mayotte (976)", () => {
  for (const [dep, zone] of [["57", "Moselle"], ["67", "Bas-Rhin"], ["68", "Haut-Rhin"], ["976", "Mayotte"], [67, "Bas-Rhin"], [" 57 ", "Moselle"]]) {
    const r = dvfIndisponible(dep, "00000");
    assert.equal(r.zone, zone);
    assert.match(r.message, /Pas de données DVF/);
    assert.match(r.message, /livre foncier/);
    assert.match(r.message, /Mayotte/);
  }
});

test("dvfIndisponible : autres départements (Corse, outre-mer, voisins) et repli sur le code INSEE", () => {
  for (const dep of ["69", "75", "2A", "2B", "56", "66", "971", "974", "977", "6", "5"]) assert.equal(dvfIndisponible(dep, "69123"), null, dep);
  assert.equal(dvfIndisponible("", "67482").zone, "Bas-Rhin");   // département absent : préfixe du code INSEE
  assert.equal(dvfIndisponible(undefined, "97611").zone, "Mayotte");
  assert.equal(dvfIndisponible(null, "97411"), null);            // La Réunion : DVF publié
  assert.equal(dvfIndisponible("", ""), null);
  assert.equal(dvfIndisponible(undefined, undefined), null);
});

test("communeHash : lien vers la vue Commune, type A ou M", () => {
  assert.equal(communeHash("69383", "A"), "#/commune?insee=69383&type=A");
  assert.equal(communeHash("69383", "M"), "#/commune?insee=69383&type=M");
  assert.equal(communeHash(" 2A004 ", "autre"), "#/commune?insee=2A004&type=A");
  assert.equal(communeHash("", "A"), "");
  assert.equal(communeHash(undefined, "M"), "");
});

test("bboxCadastre : grille de 0,0005°, contient toujours le disque, identique pour deux biens voisins", () => {
  const ll = [45.7578, 4.8320], R = 300;
  const [s, w, n, e] = bboxCadastre(ll, R);
  const dLat = R / 111320, dLon = R / (111320 * Math.cos(ll[0] * Math.PI / 180));
  assert.ok(s <= ll[0] - dLat && n >= ll[0] + dLat && w <= ll[1] - dLon && e >= ll[1] + dLon);
  assert.ok(n - s - 2 * dLat <= 0.0011 && e - w - 2 * dLon <= 0.0011);
  for (const v of [s, w, n, e]) assert.ok(Math.abs(Math.round(v / 0.0005) * 0.0005 - v) < 1e-9);
  assert.deepEqual(bboxCadastre([45.75775, 4.83203], R), [s, w, n, e]);
  assert.notDeepEqual(bboxCadastre([45.7678, 4.8320], R), [s, w, n, e]);
});
