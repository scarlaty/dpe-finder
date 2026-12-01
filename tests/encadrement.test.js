const test = require("node:test");
const assert = require("node:assert/strict");
const { peremption } = require("./_peremption");
const fs = require("node:fs");
const path = require("node:path");
const E = require("../js/encadrement.js");

// Petites fixtures extraites des fichiers Loyer Conforme (ODbL) du 30/11/2026.
const FX = f => fs.readFileSync(path.join(__dirname, "fixtures", "encadrement", f), "utf8");
const COMMUNES = E.encParseCsv(FX("communes.csv"));
const ARRETES = E.encParseCsv(FX("arretes.csv"));
const LOYERS = E.encParseCsv(FX("loyers-reference.csv"));
const ZONAGE = JSON.parse(FX("zonage-lille.geojson")).features;
const LILLE_2026 = LOYERS.filter(r => r.territoire === "lille" && r.millesime === "2026");

test("encParseCsv : guillemets, virgules, guillemets doublés, CRLF, BOM, lignes vides", () => {
  const t = "﻿a,b,c\r\n1,\"x, y\",\"il dit \"\"oui\"\"\"\r\n\r\n2,,\"multi\nligne\"\n3,z";
  const r = E.encParseCsv(t);
  assert.equal(r.length, 3);
  assert.deepEqual(r[0], { a: "1", b: "x, y", c: 'il dit "oui"' });
  assert.deepEqual(r[1], { a: "2", b: "", c: "multi\nligne" });
  assert.deepEqual(r[2], { a: "3", b: "z", c: "" });
  assert.deepEqual(E.encParseCsv(""), []);
});

test("encParseCsv : fichiers réels (territoire « Lille, Hellemmes & Lomme » entre guillemets)", () => {
  const lille = E.encCommune(COMMUNES, "59350");
  assert.equal(lille.territoire, "lille");
  assert.equal(lille.territoire_nom, "Lille, Hellemmes & Lomme");
  assert.deepEqual(E.encListe(lille.zones), ["1", "2", "3", "4", "5"]);
  assert.equal(E.encCommune(COMMUNES, "59355").territoire, "lille"); // Lomme
  assert.equal(E.encCommune(COMMUNES, "23001"), null);
  assert.equal(LILLE_2026.length, 160);
  assert.equal(LILLE_2026[0].territoire_nom, "Lille, Hellemmes & Lomme");
});

test("encArrete : arrêté actif selon la date, bornes incluses", () => {
  const a = E.encArrete(ARRETES, "lille", "2026-12-01");
  assert.equal(a.etat, "actif"); assert.equal(a.arrete.millesime, "2026"); assert.equal(a.arrete.zonage, "lille-2024");
  assert.equal(E.encArrete(ARRETES, "lille", "2026-04-01").arrete.millesime, "2026");
  assert.equal(E.encArrete(ARRETES, "lille", "2026-03-31").arrete.millesime, "2025");
  assert.equal(E.encArrete(ARRETES, "lille", new Date(2026, 11, 1)).etat, "actif");
  assert.equal(E.encArrete(ARRETES, "lyon", "2026-12-01").arrete.date_fin, "2027-10-31");
});

test("encArrete : arrêté échu (nouvel arrêté non publié), à venir, territoire inconnu", () => {
  const b = E.encArrete(ARRETES, "bordeaux", "2026-12-01");
  assert.equal(b.etat, "echu"); assert.equal(b.arrete.date_fin, "2026-11-24");
  const g = E.encArrete(ARRETES, "grenoble", "2026-12-01");
  assert.equal(g.etat, "echu"); assert.equal(g.arrete.millesime, "2026");
  assert.equal(E.encArrete(ARRETES, "lille", "2019-01-01").etat, "a-venir");
  assert.equal(E.encArrete(ARRETES, "inconnu", "2026-12-01"), null);
});

test("encIntervalle et encEpoquesPossibles : époque déduite ou ambiguë", () => {
  assert.deepEqual(E.encIntervalle("avant 1946"), [-Infinity, 1945]);
  assert.deepEqual(E.encIntervalle("1946-1970"), [1946, 1970]);
  assert.deepEqual(E.encIntervalle("après 1990"), [1991, Infinity]);
  assert.equal(E.encIntervalle("n'importe quoi"), null);
  const ep = ["avant 1946", "1946-1970", "1971-1990", "après 1990"];
  assert.deepEqual(E.encEpoquesPossibles([1930, 1930], ep), ["avant 1946"]);
  assert.deepEqual(E.encEpoquesPossibles([1990, 1990], ep), ["1971-1990"]);
  assert.deepEqual(E.encEpoquesPossibles([1991, 1991], ep), ["après 1990"]);
  // périodes ADEME
  assert.deepEqual(E.encEpoquesPossibles(E.encConstructionDpe({ periode_construction: "avant 1948" }), ep), ["avant 1946", "1946-1970"]);
  assert.deepEqual(E.encEpoquesPossibles(E.encConstructionDpe({ periode_construction: "1989-2000" }), ep), ["1971-1990", "après 1990"]);
  assert.deepEqual(E.encEpoquesPossibles(E.encConstructionDpe({ periode_construction: "après 2021" }), ep), ["après 1990"]);
  assert.deepEqual(E.encEpoquesPossibles(E.encConstructionDpe({ annee_construction: "1965", periode_construction: "1948-1974" }), ep), ["1946-1970"]);
  assert.deepEqual(E.encEpoquesPossibles(E.encConstructionDpe({}), ep), []);
  // Lyon : cinq époques
  assert.deepEqual(E.encEpoquesPossibles([2010, 2010], ["avant 1946", "1946-1970", "1971-1990", "1991-2005", "après 2005"]), ["après 2005"]);
});

test("encPiecesCle, encPiecesSurface, encTypeCle", () => {
  assert.equal(E.encPiecesCle(1), 1); assert.equal(E.encPiecesCle(4), 4); assert.equal(E.encPiecesCle(7), 4);
  assert.equal(E.encPiecesCle(null), null); assert.equal(E.encPiecesCle(0), null);
  assert.equal(E.encPiecesSurface(25), 1); assert.equal(E.encPiecesSurface(45), 2); assert.equal(E.encPiecesSurface(60), 3); assert.equal(E.encPiecesSurface(90), 4);
  assert.equal(E.encPiecesSurface(null), null);
  assert.equal(E.encTypeCle("tous", "M"), "tous");
  assert.equal(E.encTypeCle("appartement|maison", "M"), "maison");
  assert.equal(E.encTypeCle("appartement|maison", "A"), "appartement");
  assert.equal(E.encTypeCle("appartement", "M"), "appartement"); // seul type publié
});

test("encPip : Polygon, MultiPolygon, trou, bords", () => {
  const carre = [[0, 0], [10, 0], [10, 10], [0, 10], [0, 0]];
  const trou = [[4, 4], [6, 4], [6, 6], [4, 6], [4, 4]];
  const poly = { type: "Polygon", coordinates: [carre, trou] };
  assert.equal(E.encPip(2, 2, poly), true);
  assert.equal(E.encPip(5, 5, poly), false);      // dans le trou
  assert.equal(E.encPip(11, 5, poly), false);     // dehors
  assert.equal(E.encPip(-0.0001, 5, poly), false);
  const multi = { type: "MultiPolygon", coordinates: [[carre, trou], [[[20, 20], [30, 20], [30, 30], [20, 30], [20, 20]]]] };
  assert.equal(E.encPip(25, 25, multi), true);
  assert.equal(E.encPip(5, 5, multi), false);
  assert.equal(E.encPip(15, 15, multi), false);
  assert.equal(E.encPip(NaN, 1, poly), false);
  assert.equal(E.encPip(1, 1, { type: "Point", coordinates: [1, 1] }), false);
  // polygone concave (en U)
  const u = { type: "Polygon", coordinates: [[[0, 0], [9, 0], [9, 9], [6, 9], [6, 3], [3, 3], [3, 9], [0, 9], [0, 0]]] };
  assert.equal(E.encPip(4.5, 6, u), false); assert.equal(E.encPip(1, 6, u), true);
});

test("encZoneAuPoint : place du Général-de-Gaulle à Lille → zone 1 (IRIS Centre) ; hors zonage → null", () => {
  const p = E.encZoneAuPoint(ZONAGE, 3.0635, 50.6367);
  assert.equal(p.zone, "1"); assert.equal(p.unite_nom, "Centre");
  assert.equal(E.encZoneAuPoint(ZONAGE, 2.35, 48.85), null);
  assert.equal(E.encZoneAuPoint([], 3.06, 50.63), null);
});

test("encLignes et encValeurs : zone, pièces, époque, meublé", () => {
  const l = E.encLignes(LILLE_2026, { zone: "1", type: "tous", pieces: 1, epoque: "avant 1946", meuble: false });
  assert.equal(l.length, 1);
  const v = E.encValeurs(l);
  assert.deepEqual([v.ref, v.majore, v.minore, v.fourchette], [19.9, 23.9, 13.9, false]);
  const m = E.encValeurs(E.encLignes(LILLE_2026, { zone: "1", type: "tous", pieces: 1, epoque: "avant 1946", meuble: true }));
  assert.ok(m.majore > v.majore); // meublé plus cher
  assert.equal(E.encValeurs([]), null);
  // Paris : plusieurs quartiers d'un même secteur, quartier précisé
  const paris = LOYERS.filter(r => r.territoire === "paris");
  const q = E.encLignes(paris, { zone: "2", quartier: "1", type: "tous", pieces: 1, epoque: "avant 1946", meuble: false });
  assert.equal(q.length, 1);
});

test("encValeurs : fourchette quand les lignes diffèrent", () => {
  const rows = [1, 2, 3, 4, 5].flatMap(z => E.encLignes(LILLE_2026, { zone: String(z), type: "tous", pieces: 2, epoque: "1971-1990", meuble: false }));
  assert.equal(rows.length, 5);
  const v = E.encValeurs(rows);
  assert.equal(v.fourchette, true);
  assert.ok(v.majore[0] < v.majore[1]);
});

test("encPlafond : majoré × surface", () => {
  assert.equal(E.encPlafond(23.9, 50), 1195);
  assert.equal(E.encPlafond(23.9, 0), null);
  assert.equal(E.encPlafond(null, 50), null);
});

test("encCalcul : zone par l'adresse, zone unique, choix manuel, fourchette, paramètres manquants", () => {
  const arrete = E.encArrete(ARRETES, "lille", "2026-12-01").arrete;
  const ctx = { arrete, rows: LILLE_2026, zones: ["1", "2", "3", "4", "5"], zoneAuto: { zone: "1", source: "adresse" } };
  const p = { surf: 50, type: "A", pieces: 1, epoque: "avant 1946", meuble: false };
  const r = E.encCalcul(ctx, p);
  assert.equal(r.zoneSource, "adresse"); assert.equal(r.valeurs.majore, 23.9); assert.equal(r.plafond, 1195);
  const unique = E.encCalcul({ ...ctx, zoneAuto: null, zones: ["3"] }, p);
  assert.equal(unique.zoneSource, "commune"); assert.equal(unique.zone, "3");
  const man = E.encCalcul({ ...ctx, zoneAuto: null }, { ...p, zone: "2" });
  assert.equal(man.zoneSource, "manuel"); assert.equal(man.zone, "2");
  const four = E.encCalcul({ ...ctx, zoneAuto: null }, p);
  assert.equal(four.zoneSource, "fourchette"); assert.equal(four.plafond, null);
  assert.ok(four.plafondBas < four.plafondHaut);
  assert.ok(four.plafondBas <= 1195 && 1195 <= four.plafondHaut);
  assert.deepEqual(E.encCalcul(ctx, { ...p, pieces: null, epoque: "" }).manque, ["pieces", "epoque"]);
  assert.deepEqual(E.encCalcul(ctx, { ...p, epoque: "1991-2005" }).manque, ["epoque"]); // époque d'un autre territoire
  assert.equal(E.encCalcul(ctx, { ...p, pieces: 6 }).crit.pieces, 4);
  assert.equal(E.encCalcul(ctx, { ...p, surf: null }).plafond, null);
});

test("zonage A/B/C : libellé, colonne datée, arrondissements", () => {
  assert.equal(E.encAbcLibelle("Abis"), "A bis"); assert.equal(E.encAbcLibelle("b1"), "B1"); assert.equal(E.encAbcLibelle("Z"), "");
  assert.deepEqual(E.encAbcLigne({ CODGEO: "59350", "Zonage ABC en vigueur depuis le 26 juin 2026": "A" }), { zone: "A", colonne: "Zonage ABC en vigueur depuis le 26 juin 2026" });
  assert.equal(E.encAbcLigne(null), null);
  assert.equal(E.encAbcLigne({ CODGEO: "1" }), null);
  assert.equal(E.encAbcInsee("69383"), "69123"); assert.equal(E.encAbcInsee("75106"), "75056"); assert.equal(E.encAbcInsee("13210"), "13055");
  assert.equal(E.encAbcInsee("59350"), "59350");
  for (const z of ["A bis", "A", "B1", "B2", "C"]) assert.ok(E.ENC_ABC_TEXTE[z]);
});

test("ENC_STATUT : statut juridique daté, sourcé, prolongation mentionnée", () => {
  assert.match(E.ENC_STATUT.verifie_le, /^\d{4}-\d{2}-\d{2}$/);
  assert.match(E.ENC_STATUT.texte, /loi n° 2026-1072 du 21 novembre 2026/);
  assert.match(E.ENC_STATUT.texte, /2028/);
  assert.match(E.ENC_STATUT.resume, /2028/);
  assert.match(E.ENC_STATUT.source, /^https:\/\//);
  assert.equal(E.ENC_ATTRIBUTION, "Loyer Conforme, ODbL");
});

test("ENC_STATUT : péremption — revérifier le statut juridique de l'encadrement tous les 30 jours", t => {
  const age = E.encStatutAge(new Date());
  assert.ok(age >= 0, `ENC_STATUT.verifie_le (${E.ENC_STATUT.verifie_le}) est dans le futur.`);
  peremption(t, age <= E.ENC_STATUT_MAX_JOURS, `ENC_STATUT vérifié il y a ${age} jours (plus de ${E.ENC_STATUT_MAX_JOURS}) : revérifier le statut juridique de l'encadrement des loyers (Légifrance, Journal officiel), puis mettre à jour ENC_STATUT (texte, résumé, source, verifie_le) dans js/encadrement.js et relancer node scripts/extension/sync.js.`);
});

test("encStatutAge : bornes du test de péremption ; encStatutHtml replié", () => {
  const S = { ...E.ENC_STATUT, verifie_le: "2026-12-01" };
  assert.equal(E.encStatutAge("2026-12-01", S), 0);
  assert.equal(E.encStatutAge("2026-12-31", S), 30); // encore valide (≤ 30 jours)
  assert.equal(E.encStatutAge("2027-01-01", S), 31); // périmé
  assert.equal(E.encStatutAge("2027-03-31", { verifie_le: "2027-03-01" }), 30); // changement d'heure sans effet
  const h = E.encStatutHtml(S);
  assert.match(h, /^<details class="enc-statut-det"><summary>Statut juridique : /);
  assert.match(h, /<\/details>$/);
  assert.match(h, /href="https:\/\//);
});

test("revue : URL de source limitée à http(s), communes encadrées en partie", () => {
  assert.equal(E.encUrlSure("https://www.rhone.gouv.fr/a.pdf"), "https://www.rhone.gouv.fr/a.pdf");
  assert.equal(E.encUrlSure("javascript:alert(1)"), "");
  assert.equal(E.encUrlSure("data:text/html,x"), "");
  assert.equal(E.encUrlSure(""), "");
  assert.equal(E.encPartielle(E.encCommune(COMMUNES, "38185")), true);  // Grenoble : partie de la commune
  assert.equal(E.encPartielle(E.encCommune(COMMUNES, "59350")), false);
  assert.equal(E.encPartielle(null), false);
});

test("revue 2 (1) : Saint-Denis 93066 fusionnée avec Pierrefitte → secteur 317 trouvé par l'adresse et proposé au choix", () => {
  assert.deepEqual(E.encZonesAdmissibles(COMMUNES, "93066"), ["311", "312", "317"]);
  assert.deepEqual(E.encZonesAdmissibles(COMMUNES, "59350"), ["1", "2", "3", "4", "5"]); // Hellemmes et Lomme rattachées : zones déjà incluses
  assert.deepEqual(E.encZonesAdmissibles(COMMUNES, "00000"), []);
  const feats = JSON.parse(FX("zonage-plaine-commune.geojson")).features;
  // « 1 avenue Lénine 93380 » : le géocodeur IGN renvoie citycode 93066
  const z = E.encZoneAuto(feats, 2.359647, 48.962804, E.encZonesAdmissibles(COMMUNES, "93066"), []);
  assert.equal(z.zone, "317"); assert.equal(z.unite_nom, "Pierrefitte-sur-Seine");
  // zone absente de la liste de la commune mais publiée dans les loyers du territoire : acceptée
  assert.equal(E.encZoneAuto(feats, 2.359647, 48.962804, ["311", "312"], [{ zone: "317" }]).zone, "317");
  // ni admissible ni publiée : refusée
  assert.equal(E.encZoneAuto(feats, 2.359647, 48.962804, ["311", "312"], [{ zone: "311" }]), null);
  assert.equal(E.encZoneAuto(feats, 2.0, 48.0, ["317"], []), null);
});

test("revue 2 (2) : une zone choisie à la main ne survit pas à un changement de commune", () => {
  const P = { insee: "59350", zone: "3", surf: 50 };
  assert.equal(E.encParamsMaj(P, { insee: "69383", lat: null }).zone, "");
  assert.equal(E.encParamsMaj(P, { insee: "59350", surf: 60 }).zone, "3");  // même commune : conservée
  assert.equal(E.encParamsMaj(P, { surf: 60 }).zone, "3");                  // INSEE non transmis : conservée
  assert.equal(E.encParamsMaj(P, { insee: "69383" }).surf, 50);
});

test("revue 2 (9) : maison dans un arrêté qui ne publie que des appartements", () => {
  assert.match(E.encTypeAvertissement("appartement", "M"), /appartement.*une maison/);
  assert.equal(E.encTypeAvertissement("appartement", "A"), "");
  assert.equal(E.encTypeAvertissement("appartement|maison", "M"), "");
  assert.equal(E.encTypeAvertissement("tous", "M"), "");
});
