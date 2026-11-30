const test = require("node:test");
const assert = require("node:assert/strict");
const R = require("../js/risques.js");

// Réponses réelles réduites de l'API Géorisques v1 (Lyon 3e, lon 4.8508 / lat 45.7603).
const LL = [45.7603, 4.8508];
const GASPAR = { results: 1, data: [{ risques_detail: [
  { num_risque: "11", libelle_risque_long: "Inondation", zone_sismicite: null },
  { num_risque: "112", libelle_risque_long: "Par une crue à débordement lent de cours d'eau", zone_sismicite: null },
  { num_risque: "13", libelle_risque_long: "Séisme", zone_sismicite: null },
  { num_risque: "18", libelle_risque_long: "Radon", zone_sismicite: null },
  { num_risque: "21", libelle_risque_long: "Risque industriel", zone_sismicite: null },
  { num_risque: "211", libelle_risque_long: "Effet thermique", zone_sismicite: null },
], code_insee: "69123", libelle_commune: "LYON" }] };
const RGA = { codeExposition: "2", exposition: "Exposition moyenne" };
const SISMIQUE = { results: 2, data: [
  { code_insee: "69382", libelle_commune: "LYON 2E ARRONDISSEMENT", code_zone: "2", zone_sismicite: "2 - FAIBLE" },
  { code_insee: "69382", libelle_commune: "LYON 2E ARRONDISSEMENT", code_zone: "2", zone_sismicite: "2 - FAIBLE" }] };
const RADON = { results: 1, data: [{ classe_potentiel: "1", code_insee: "69383", libelle_commune: null }] };
const EMPTY = { results: 0, page: 1, total_pages: 0, data: [] };
const AZI = { data: [{ code_national_azi: "21DREAL20060009", libelle_azi: "AZI SAONE", code_insee: "69123" }] };
const TRI = { data: [{ code_national_tri: "01DREAL20160001", libelle_tri: "Lyon", code_insee: "69123" }] };
const CASIAS = { results: 886, data: [
  { identifiant_ssp: "SSP4061759", nom_etablissement: "Garage avec desserte de carburant", adresse: "271 rue Duguesclin", statut: "Indéterminé", fiche_risque: "https://fiches-risques.brgm.fr/georisques/casias/SSP4061759", geom: { type: "Point", coordinates: [4.849888, 45.756245] } },
  { identifiant_ssp: "SSP4061762", nom_etablissement: "Garage ATLAS", adresse: "67 avenue Saxe (de)", statut: "Indéterminé", fiche_risque: "javascript:alert(1)", geom: { type: "Point", coordinates: [4.845853, 45.761952] } }] };
// Polygone SIS (réduit) à proximité : le point LL est à l'extérieur.
const SIS = { results: 1, data: [{ identifiant_ssp: "SSP00006190101", id_sis: "69SIS02116", nom: "ESSO SAF Les Halles", adresse: "156 RUE GARIBALDI", statut_classification: "Secteurs d'information sur les sols (SIS)",
  fiche_risque: "https://fiches-risques.brgm.fr/georisques/infosols/classification/SSP00006190101",
  geom: { type: "MultiPolygon", coordinates: [[[[4.851433, 45.762152], [4.850993, 45.76212], [4.851, 45.7615], [4.8517, 45.7615], [4.851433, 45.762152]]]] } }] };
const ICPE = { results: 3, data: [
  { raisonSociale: "APICIL PART DIEU", adresse1: "45 Boulevard Marius Vivier-Merle", codePostal: "69003", commune: "Lyon", longitude: 4.858625, latitude: 45.759019, statutSeveso: null, regime: "Autres régimes", etatActivite: null },
  { raisonSociale: "GCC", adresse1: "17 rue du Docteur Bouchut", codePostal: "69003", commune: "Lyon", longitude: 4.849751, latitude: 45.760335, statutSeveso: null, regime: "Non ICPE", etatActivite: null },
  { raisonSociale: "DEPOT X", adresse1: "1 rue Test", codePostal: "69003", commune: "Lyon", longitude: 4.8512, latitude: 45.7608, statutSeveso: "Seveso seuil haut", regime: "Autorisation", etatActivite: null }] };
const MVT = { results: 5, data: [{ type: "Effondrement / Affaissement", lieu: "collège Raoul Blanchard", date_debut: "2005-05-30", longitude: 6.12582, latitude: 45.90445 }] };
const CAV = { results: 14, data: [{ type: "ouvrage civil", nom: "Abri anti-aérien (couvent des Capucins)", longitude: 6.1198187, latitude: 45.904476 }] };

test("risqDistance / risqFmtDist", () => {
  const d = R.risqDistance([45.7603, 4.8508], [45.7603 + 0.001, 4.8508]);
  assert.ok(Math.abs(d - 111.3) < 1);
  assert.equal(R.risqDistance(LL, LL), 0);
  assert.equal(R.risqFmtDist(95), "100 m");
  assert.equal(R.risqFmtDist(1250), "1,3 km");
  assert.equal(R.risqFmtDist(null), "");
});

test("risqRga : exposition 1-3, absence de donnée", () => {
  assert.deepEqual(R.risqRga(RGA), { niveau: 2, libelle: "Moyen" });
  assert.equal(R.risqRga({ codeExposition: "3" }).libelle, "Fort");
  assert.equal(R.risqRga({ codeExposition: "1" }).libelle, "Faible");
  assert.equal(R.risqRga({}).niveau, null);
  assert.equal(R.risqRga(null).niveau, null);
  assert.equal(R.risqRga({ codeExposition: "9" }).niveau, null);
});

test("risqSismique : zone de la commune, sinon la plus forte", () => {
  assert.deepEqual(R.risqSismique(SISMIQUE, "69383"), { zone: 2, libelle: "Faible" });
  const mixte = { data: [{ code_insee: "A", code_zone: "2" }, { code_insee: "B", code_zone: "4" }] };
  assert.equal(R.risqSismique(mixte, "A").zone, 2);
  assert.equal(R.risqSismique(mixte, "Z").zone, 4);
  assert.deepEqual(R.risqSismique(EMPTY, "69383"), { zone: null, libelle: null });
});

test("risqRadon", () => {
  assert.deepEqual(R.risqRadon(RADON), { classe: 1, libelle: "Faible" });
  assert.equal(R.risqRadon({ data: [{ classe_potentiel: "3" }] }).libelle, "Élevé");
  assert.equal(R.risqRadon(EMPTY).classe, null);
  assert.equal(R.risqRadon({ results: 0, data: null }).classe, null);
});

test("risqGaspar : catégories, sous-types, inondation", () => {
  const g = R.risqGaspar(GASPAR);
  assert.equal(g.insee, "69123");
  assert.equal(g.commune, "LYON");
  assert.equal(g.inondation, true);
  assert.deepEqual(g.groupes.map(x => x.num), ["11", "13", "18", "21"]);
  assert.deepEqual(g.groupes[0].sous, ["Par une crue à débordement lent de cours d'eau"]);
  assert.deepEqual(g.groupes[3].sous, ["Effet thermique"]);
  assert.equal(R.risqGaspar(EMPTY), null);
  assert.equal(R.risqGaspar({ data: [{ risques_detail: [{ num_risque: "13", libelle_risque_long: "Séisme" }] }] }).inondation, false);
});

test("risqInondation : GASPAR, AZI, TRI, aucune source", () => {
  const g = R.risqGaspar(GASPAR);
  assert.deepEqual(R.risqInondation(g, AZI, TRI), { oui: true, sources: ["TRI Lyon", "AZI SAONE"] });
  assert.equal(R.risqInondation(null, EMPTY, EMPTY), null);   // GASPAR en échec + rien en AZI/TRI : absence non prouvée
  assert.equal(R.risqInondation(g, EMPTY, EMPTY).oui, true);
  assert.equal(R.risqInondation({ inondation: false }, EMPTY, EMPTY).oui, false);
  assert.equal(R.risqInondation(null, AZI, undefined).oui, true);
  assert.equal(R.risqInondation(null, undefined, undefined), null);
  assert.equal(R.risqInondation({ inondation: true }, EMPTY, EMPTY).oui, true);
});

test("risqGeomDist : point, dans le polygone, hors polygone", () => {
  const pt = { type: "Point", coordinates: [4.849888, 45.756245] };
  assert.ok(Math.abs(R.risqGeomDist(pt, LL) - 450) < 40);
  const poly = { type: "Polygon", coordinates: [[[4.85, 45.76], [4.852, 45.76], [4.852, 45.762], [4.85, 45.762], [4.85, 45.76]]] };
  assert.equal(R.risqGeomDist(poly, [45.761, 4.851]), 0);
  assert.ok(R.risqGeomDist(poly, [45.7603 - 0.01, 4.851]) > 1000);
  assert.equal(R.risqGeomDist(null, LL), null);
  assert.equal(R.risqGeomDist(pt, null), null);
});

test("risqIcpe : écarte « Non ICPE », trie par distance, détecte Seveso", () => {
  const i = R.risqIcpe(ICPE, LL);
  assert.deepEqual(i.items.map(x => x.nom), ["DEPOT X", "APICIL PART DIEU"]);
  assert.equal(i.seveso, 1);
  assert.equal(i.items[0].seveso, true);
  assert.ok(i.items[0].dist < 100);
  assert.ok(i.items[1].dist > 500 && i.items[1].dist < 800);
  assert.equal(i.items[1].adresse, "45 Boulevard Marius Vivier-Merle 69003 Lyon");
  assert.equal(R.risqIcpe(EMPTY, LL).items.length, 0);
  assert.equal(R.risqIcpe(null, null).items.length, 0);
});

test("risqSols : CASIAS (points) et SIS (polygones), liens https uniquement", () => {
  const c = R.risqSols(CASIAS, LL, "casias");
  assert.equal(c.total, 886);
  assert.equal(c.items[0].nom, "Garage ATLAS");
  assert.equal(c.items[0].url, null);
  assert.ok(c.items[1].url.startsWith("https://"));
  const s = R.risqSols(SIS, LL, "sis");
  assert.equal(s.items[0].kind, "sis");
  assert.equal(s.items[0].nom, "ESSO SAF Les Halles");
  assert.ok(s.items[0].dist > 0 && s.items[0].dist < 300);
  assert.match(s.items[0].statut, /SIS/);
});

test("risqPoints : mouvements de terrain et cavités", () => {
  const ll = [45.8992, 6.1294];
  const m = R.risqPoints(MVT, ll, "mvt");
  assert.equal(m.total, 5);
  assert.equal(m.items[0].nom, "Effondrement / Affaissement · collège Raoul Blanchard");
  assert.equal(m.items[0].date, "2005-05-30");
  assert.ok(m.items[0].dist < 800);
  assert.equal(R.risqPoints(CAV, ll, "cavites").items[0].nom, "ouvrage civil · Abri anti-aérien (couvent des Capucins)");
  assert.equal(R.risqPoints(EMPTY, ll, "mvt").items.length, 0);
});

const donnees = () => ({
  gaspar: R.risqGaspar(GASPAR), rga: R.risqRga(RGA), sismique: R.risqSismique(SISMIQUE, "69383"), radon: R.risqRadon(RADON),
  inondation: R.risqInondation(R.risqGaspar(GASPAR), AZI, TRI), icpe: R.risqIcpe(ICPE, LL),
  casias: R.risqSols(CASIAS, LL, "casias"), sis: R.risqSols(SIS, LL, "sis"), cavites: R.risqPoints(EMPTY, LL, "cavites"), mvt: R.risqPoints(EMPTY, LL, "mvt"),
});

test("risqSynthese : niveaux et mise en avant des argiles pour une maison", () => {
  const p = Object.fromEntries(R.risqSynthese(donnees(), false).map(x => [x.key, x]));
  assert.equal(p.rga.level, "warn");
  assert.equal(p.rga.star, false);
  assert.equal(p.sismique.level, "ok");
  assert.equal(p.sismique.v, "2 / 5");
  assert.equal(p.radon.level, "ok");
  assert.equal(p.inondation.level, "warn");
  assert.equal(p.inondation.v, "Recensée");
  assert.match(p.inondation.k, /commune . secteur/);
  assert.match(p.inondation.s, /pas une exposition/);
  assert.equal(R.risqSynthese({ ...donnees(), inondation: { oui: false, sources: [] } }, false).find(x => x.key === "inondation").v, "Non recensée");
  assert.equal(p.icpe.level, "high"); // une Seveso
  assert.equal(p.sols.level, "high"); // un SIS
  assert.equal(p.terrain.level, "ok");
  const m = Object.fromEntries(R.risqSynthese(donnees(), true).map(x => [x.key, x]));
  assert.equal(m.rga.star, true);
  assert.match(m.rga.s, /fondations/);
});

test("risqSynthese : sources absentes -> « Non disponible », pas d'exception", () => {
  const p = Object.fromEntries(R.risqSynthese({}, true).map(x => [x.key, x]));
  assert.deepEqual(Object.keys(p), ["rga", "sismique", "radon", "inondation"]);
  for (const k of Object.keys(p)) { assert.equal(p[k].level, "na"); assert.equal(p[k].v, "Non disponible"); }
  const fort = R.risqSynthese({ rga: { niveau: 3, libelle: "Fort" }, sismique: { zone: 4, libelle: "Moyenne" }, radon: { classe: 3, libelle: "Élevé" } }, false);
  assert.deepEqual(fort.slice(0, 3).map(x => x.level), ["high", "high", "high"]);
});
