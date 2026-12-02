// Extension navigateur : section « Investir » du panneau (loyer estimé, encadrement des loyers, rendements, cash-flow, lien vers le
// site), copies synchronisées de js/investir.js et js/encadrement.js, arrière-plan (bg-investir.js : réseau simulé, cache, quota),
// manifeste (hôtes réellement appelés, CSP), fonctions pures extraites du site.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const RACINE = path.join(__dirname, "..");
const EXT = path.join(RACINE, "extension");
const FXE = f => fs.readFileSync(path.join(__dirname, "fixtures", "encadrement", f), "utf8");
const I = require("../js/investir.js");
const E = require("../js/encadrement.js");
const LI = require("../extension/lib/investir.js");
const LE = require("../extension/lib/encadrement.js");
const R = require("../extension/core/renta.js");
const A = require("../extension/core/annonce.js");
const { extLire } = require("../extension/content/lire.js");
const sync = require("../scripts/extension/sync.js");
const manifest = JSON.parse(fs.readFileSync(path.join(EXT, "manifest.json"), "utf8"));

// Fixtures Loyer Conforme (ODbL) réduites : communes, arrêtés, loyers (Lille et Paris 2026), zonage de Lille (2 IRIS).
const COMMUNES = E.encParseCsv(FXE("communes.csv"));
const ARRETES = E.encParseCsv(FXE("arretes.csv"));
const LOYERS = E.encParseCsv(FXE("loyers-reference.csv"));
const ZONAGE_LILLE = JSON.parse(FXE("zonage-lille.geojson"));
const LILLE = { lat: 50.6366, lng: 3.0635 }; // centre de Lille : IRIS « Centre », zone 1
const DATE = "2026-12-01";
const sources = (appels = []) => ({
  communes: async () => { appels.push("communes"); return COMMUNES; },
  arretes: async () => { appels.push("arretes"); return ARRETES; },
  loyers: async (t, m) => { appels.push("loyers"); return E.encFiltrerLoyers(LOYERS, t, m); },
  zonage: async (t, z) => { appels.push("zonage"); return E.encFiltrerZonage(ZONAGE_LILLE, t, z); },
});
// Contexte tel que le service worker le transmet (lignes réduites aux zones de la commune, sans géométrie).
const { bgiReduire } = require("../extension/bg-investir.js");
const ctxLille = async (pos = {}, date = DATE) => bgiReduire(await E.encContexteAvec(sources(), { insee: "59350", lat: pos.lat, lon: pos.lng, date }));

// Ligne de la Carte des loyers (forme de l'API tabulaire) : Lille, appartements 1-2 pièces.
const ROW = { INSEE_C: "59350", LIBGEO: "Lille", DEP: "59", loypredm2: 16.2, "lwr.IPm2": 11.9, "upr.IPm2": 22.1, TYPPRED: "commune", nbobs_com: 9800, nbobs_mail: 9900, R2_adj: 0.7 };
const ANNONCE = { site: "lbc", id: "3000000003", insee: "59350", cp: "59000", ville: "Lille", type: "appartement", surface: 45, pieces: 2, prix: 210000, dpe: "D",
  lat: LILLE.lat, lng: LILLE.lng, geoPrecis: true };
const proche = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) <= eps, `${a} ≠ ${b}`);

// ---------------------------------------------------------------------------
test("site : fonctions pures extraites (filtrats, contexte à sources injectées, URL tabulaire) sans changement de comportement", async () => {
  const f = E.encFiltrerLoyers(LOYERS, "lille", "2026");
  assert.equal(f.length, LOYERS.filter(r => r.territoire === "lille" && r.millesime === "2026").length);
  assert.deepEqual(Object.keys(f[0]), E.ENC_COLS); // colonnes utiles seulement (ni territoire, ni source…)
  assert.deepEqual(E.encFiltrerLoyers(null, "lille", "2026"), []);
  const z = E.encFiltrerZonage(ZONAGE_LILLE, "lille", "lille-2024");
  assert.equal(z.length, 2); assert.deepEqual(Object.keys(z[0]), ["type", "properties", "geometry"]);
  assert.deepEqual(E.encFiltrerZonage({ features: [null, { properties: null }] }, "lille", "lille-2024"), []);
  // Contexte : zone trouvée par la position ; hors territoire : ni loyers ni zonage chargés (gros fichiers évités)
  const appels = [];
  const c = await E.encContexteAvec(sources(appels), { insee: "59350", lat: LILLE.lat, lon: LILLE.lng, date: DATE });
  assert.equal(c.etat, "actif"); assert.equal(c.arrete.millesime, "2026"); assert.equal(c.zoneAuto.zone, "1"); assert.equal(c.zoneAuto.unite_nom, "Centre");
  assert.ok(appels.includes("loyers") && appels.includes("zonage"));
  const appels2 = [];
  assert.deepEqual(await E.encContexteAvec(sources(appels2), { insee: "37281", date: DATE }), { hors: true });
  assert.deepEqual(appels2, ["communes"]);
  // sans position : pas de zonage chargé
  const appels3 = [];
  const c3 = await E.encContexteAvec(sources(appels3), { insee: "59350", date: DATE });
  assert.equal(c3.zoneAuto, null); assert.ok(!appels3.includes("zonage"));
  assert.equal(I.invUrlLignes("abc", "INSEE_C", "59350"), "https://tabular-api.data.gouv.fr/api/resources/abc/data/?INSEE_C__exact=59350&page_size=5");
  assert.equal(I.invUrlLignes("abc", "INSEE_C", "2A004&x=1"), "https://tabular-api.data.gouv.fr/api/resources/abc/data/?INSEE_C__exact=2A004%26x%3D1&page_size=5");
});

test("copies synchronisées : lib/investir.js et lib/encadrement.js identiques au site, sans DOM ni réseau", () => {
  assert.deepEqual(sync.copiesPerimees(), []);
  assert.deepEqual(Object.keys(sync.COPIES).sort(), ["dvf.js", "encadrement.js", "investir.js", "recherche.js"]); // dvf.js : écart annonce / vente DVF ; recherche.js : DPE probables
  for (const nom of Object.keys(sync.COPIES)) {
    const s = fs.readFileSync(path.join(EXT, "lib", nom), "utf8");
    assert.match(s, /^\/\/ FICHIER GÉNÉRÉ par scripts\/extension\/sync\.js/);
    assert.doesNotMatch(s, /\bfetch\(|document\.|innerHTML|localStorage|XMLHttpRequest/, nom);
  }
  // Chaque nom recopié est une déclaration de premier niveau du site, recopiée à l'identique
  for (const [nom, c] of Object.entries(sync.COPIES)) for (const [src, noms] of c.extraits) {
    const s = fs.readFileSync(path.join(RACINE, src), "utf8"), copie = fs.readFileSync(path.join(EXT, "lib", nom), "utf8").replace(/\r\n/g, "\n");
    for (const n of noms) assert.ok(copie.includes(sync.extraireDeclaration(s, n, src)), n);
  }
  const st = { surf: 45, prix: 210000, frais: 7.5, charges: 1200, taxe: 900, type: "A" };
  assert.deepEqual(LI.invRendements({ ...st, loyer: 700 }), I.invRendements({ ...st, loyer: 700 }));
  assert.deepEqual(LI.invFinancement({ cout: 225750, apport: 20000, taux: 3.5, duree: 20, assur: 0.3 }), I.invFinancement({ cout: 225750, apport: 20000, taux: 3.5, duree: 20, assur: 0.3 }));
  assert.equal(LI.invBuildQuery({ insee: "59350", surf: 45, taux: 4 }), I.invBuildQuery({ insee: "59350", surf: 45, taux: 4 }));
  const ctx = { arrete: ARRETES.find(a => a.territoire === "lille" && a.millesime === "2026"), rows: E.encFiltrerLoyers(LOYERS, "lille", "2026"), zones: ["1", "2"], zoneAuto: null };
  const p = { surf: 45, type: "A", pieces: 2, epoque: "avant 1946", meuble: false, zone: "" };
  assert.deepEqual(LE.encCalcul(ctx, p), E.encCalcul(ctx, p));
  assert.deepEqual(LE.encArrete(ARRETES, "lille", "2027-06-01"), E.encArrete(ARRETES, "lille", "2027-06-01"));
});

test("hypothèses : défauts datés du site, virgule décimale, valeurs illisibles ou hors bornes signalées", () => {
  const h = R.rtHypotheses({});
  assert.equal(h.taux, I.INV_FIN_DEFAUT.taux); assert.equal(h.duree, I.INV_FIN_DEFAUT.duree); assert.equal(h.apport, 0);
  assert.equal(h.frais, I.INV_FRAIS_DEFAUT); assert.equal(h.assur, I.INV_FIN_DEFAUT.assur); assert.equal(h.vac, I.INV_FIN_DEFAUT.vac);
  assert.equal(h.charges, null); assert.equal(h.taxe, null); assert.deepEqual(h.invalides, []);
  const h2 = R.rtHypotheses({ taux: "3,9", duree: " 25 ", apport: "20 000", charges: "1 200", taxe: "abc" });
  assert.equal(h2.taux, 3.9); assert.equal(h2.duree, 25); assert.equal(h2.apport, 20000); assert.equal(h2.charges, 1200); assert.equal(h2.taxe, null);
  assert.deepEqual(h2.invalides, ["taxe"]);
  const h3 = R.rtHypotheses({ taux: "25", duree: "0", apport: "-5" });
  assert.equal(h3.taux, I.INV_FIN_DEFAUT.taux); assert.equal(h3.duree, I.INV_FIN_DEFAUT.duree); assert.equal(h3.apport, 0);
  assert.deepEqual(h3.invalides.sort(), ["apport", "duree", "taux"]);
  assert.deepEqual(R.rtHypotheses(null).invalides, []);
});

test("loyer et rendements : loyer charges comprises = surface × €/m², brut et net sur coût total avec frais de notaire (annuel / mensuel)", () => {
  const c = R.rtCalcul(ANNONCE, ROW, {});
  proche(c.loyer.mensuel, 45 * 16.2); proche(c.loyer.bas, 45 * 11.9); proche(c.loyer.haut, 45 * 22.1);
  const cout = 210000 * 1.075;
  proche(c.rend.cout, cout); proche(c.rend.fraisEur, 210000 * 0.075); proche(c.rend.annuel, 45 * 16.2 * 12);
  proche(c.rend.brut, 45 * 16.2 * 12 / cout * 100);
  assert.ok(c.rend.brut > 3 && c.rend.brut < 5); // ordre de grandeur : un loyer mensuel annualisé (×12), pas mensuel
  assert.equal(c.rend.net, null); // charges et taxe inconnues : pas de net inventé
  proche(c.rendBas.brut, 45 * 11.9 * 12 / cout * 100); proche(c.rendHaut.brut, 45 * 22.1 * 12 / cout * 100);
  const n = R.rtCalcul(ANNONCE, ROW, { charges: "1200", taxe: "900" });
  proche(n.rend.net, (45 * 16.2 * 12 - 1200 - 900) / cout * 100);
  assert.ok(n.rend.net < n.rend.brut);
  // Ligne déjà normalisée acceptée ; sans ligne, sans surface ou sans prix : rien d'inventé
  proche(R.rtCalcul(ANNONCE, I.invNormLoyer(ROW), {}).rend.brut, c.rend.brut);
  assert.equal(R.rtCalcul(ANNONCE, null, {}).loyer, null);
  assert.equal(R.rtCalcul({ ...ANNONCE, surface: undefined }, ROW, {}).loyer, null);
  const sansPrix = R.rtCalcul({ ...ANNONCE, prix: undefined }, ROW, {});
  assert.ok(sansPrix.loyer); assert.equal(sansPrix.rend, null); assert.equal(sansPrix.cf, null);
  assert.deepEqual(R.rtCalcul(ANNONCE, { ...ROW, TYPPRED: "maille", nbobs_com: 12 }, {}).fiabilite.length, 2);
});

test("cash-flow : mensualité du site (capital = coût total − apport), vacance d'un mois, avant impôt ; mêmes chiffres que l'onglet Investir", () => {
  const c = R.rtCalcul(ANNONCE, ROW, { apport: "20000" });
  const cout = 210000 * 1.075, capital = cout - 20000;
  const t = 3.5 / 100 / 12, n = 240;
  const mens = capital * t / (1 - Math.pow(1 + t, -n)), assur = capital * 0.003 / 12;
  proche(c.fin.capital, capital); proche(c.fin.mensualite, mens, 1e-6); proche(c.fin.total, mens + assur, 1e-6);
  proche(c.cf.encaisse, 45 * 16.2 * 11 / 12);
  proche(c.cf.avantImpot, 45 * 16.2 * 11 / 12 - mens - assur, 1e-6);
  assert.ok(c.cf.avantImpot < 0); // 100 % financé ou presque à 3,5 % : effort d'épargne
  // Avec charges et taxe : loyer CC − charges totales (approximation du site), taxe / 12
  const d = R.rtCalcul(ANNONCE, ROW, { apport: "20000", charges: "1200", taxe: "900" });
  proche(d.cf.avantImpot, 45 * 16.2 * 11 / 12 - (1200 + 900) / 12 - mens - assur, 1e-6);
  assert.equal(d.lhc.approx, true);
  // Parité : le lien « Ouvrir dans Investir » relu par le site donne le même cash-flow avant impôt (invCalcul + renderFin)
  const lien = R.rtLienInvestir(ANNONCE, { apport: "20000", charges: "1200", taxe: "900", taux: "3,9", duree: "25" }, null);
  const S = I.invParseQuery(lien.split("#/investir?")[1]);
  const calc = I.invCalcul(S, I.invNormLoyer(ROW), null, null);
  const fin = I.invFinancement({ cout: calc.rend.cout, apport: S.apport, taux: S.taux, duree: S.duree, assur: S.assur });
  const L = calc.loyer; // loyer retenu hors charges (charges récupérables estimées) : celui de renderFin
  const site = I.invCashFlow({ loyer: L.mensuel, vacance: S.vac, gestion: S.gest, pno: S.pno, chargesNR: L.chargesNR, taxe: S.taxe, credit: fin.total, recup: L.recupAn });
  const ext = R.rtCalcul(ANNONCE, ROW, { apport: "20000", charges: "1200", taxe: "900", taux: "3,9", duree: "25" });
  proche(ext.cf.avantImpot, site.avantImpot, 1e-9); proche(ext.rend.brut, calc.rend.brut); proche(ext.rend.net, calc.rend.net);
});

test("I1 parité réelle : le site relisant « Ouvrir dans Investir » calcule le même plafond (encCalculLarge) que le panneau", async () => {
  // Position imprécise (zone inconnue), pièces lues, époque inconnue : fourchette des zones et des époques des deux côtés
  const a = { ...ANNONCE, geoPrecis: false, annee: undefined };
  const ctx = await ctxLille({});
  const enc = R.rtEncadrement(ctx, a, {});
  assert.equal(enc.statut, "ok"); assert.equal(enc.epoqueSource, "fourchette"); assert.ok(enc.plafondBas < enc.plafondHaut);
  const S = I.invParseQuery(R.rtLienInvestir(a, { charges: "1200" }, enc).split("#/investir?")[1]);
  assert.equal(S.epoque, ""); assert.equal(S.pieces, 2);
  const site = E.encCalculLarge(ctx, { surf: S.surf, type: S.type, pieces: S.pieces, epoque: S.epoque, meuble: S.meuble, zone: S.zone });
  assert.equal(site.epoqueFourchette, true);
  proche(site.plafondBas, enc.plafondBas, 1e-6); proche(site.plafondHaut, enc.plafondHaut, 1e-6);
  const cs = I.invCalcul(S, I.invNormLoyer(ROW), null, site), ce = R.rtCalcul(a, ROW, { charges: "1200" }, { enc });
  proche(cs.loyer.mensuel, ce.loyer.mensuel, 1e-6); proche(cs.rend.brut, ce.rend.brut, 1e-9); proche(cs.rend.net, ce.rend.net, 1e-9);
  // Pièces non lues : le site les estime d'après la surface, comme le panneau
  const sansP = { ...a, pieces: undefined };
  const encP = R.rtEncadrement(ctx, sansP, {});
  const SP = I.invParseQuery(R.rtLienInvestir(sansP, {}, encP).split("#/investir?")[1]);
  const siteP = E.encCalculLarge(ctx, { surf: SP.surf, type: SP.type, pieces: SP.pieces, epoque: SP.epoque, meuble: false, zone: "" });
  assert.equal(siteP.piecesEstimees, true); proche(siteP.plafondBas, encP.plafondBas, 1e-6);
  // Époque choisie : plafond de cette seule époque (identique à encCalcul)
  const un = E.encCalculLarge(ctx, { surf: 45, type: "A", pieces: 2, epoque: "avant 1946", meuble: false, zone: "1" });
  assert.equal(un.epoqueFourchette, false);
  assert.equal(un.plafond, E.encCalcul(ctx, { surf: 45, type: "A", pieces: 2, epoque: "avant 1946", meuble: false, zone: "1" }).plafond);
  assert.deepEqual(E.encCalculLarge(ctx, { surf: null, pieces: null }), { manque: ["pieces"] });
  // Fiche : fourchette limitée aux époques compatibles avec le DPE (au moins deux), sinon toutes les époques
  const epoques = E.encListe(ctx.arrete.epoques_construction), deux = epoques.slice(0, 2);
  const p0 = { surf: 45, type: "A", pieces: 2, epoque: "", meuble: false, zone: "1" };
  const res = E.encCalculLarge(ctx, { ...p0, epoquesPossibles: deux });
  assert.deepEqual(res.epoquesRestreintes, deux); assert.equal(res.epoqueFourchette, true);
  const parEp = deux.map(e => E.encCalcul(ctx, { ...p0, epoque: e }).plafond);
  proche(res.plafond ?? res.plafondBas, Math.min(...parEp), 1e-9); proche(res.plafond ?? res.plafondHaut, Math.max(...parEp), 1e-9);
  const toutes = E.encCalculLarge(ctx, p0);
  assert.equal(toutes.epoquesRestreintes, null);
  assert.ok(toutes.plafondBas <= (res.plafond ?? res.plafondBas) && toutes.plafondHaut >= (res.plafond ?? res.plafondHaut));
  assert.equal(E.encCalculLarge(ctx, { ...p0, epoquesPossibles: ["inconnue", deux[0]] }).epoquesRestreintes, null); // une seule valide
});

test("I1 extension : loyer retenu plafonné (bas de la fourchette), « ignorer l'encadrement », parité avec le site", () => {
  // ANNONCE : 45 m², 16,2 €/m² charges comprises → 729 € CC ; charges de 1 200 €/an saisies → loyer hors charges estimé
  const enc = { statut: "ok", plafond: null, plafondBas: 600, plafondHaut: 800, epoqueSource: "fourchette", zoneChoisie: "", meuble: false };
  const c = R.rtCalcul(ANNONCE, ROW, { charges: "1200" }, { enc });
  // 729 − 1 200 × 70 % / 12 = 659 € HC > 600 (bas de la fourchette, retenu par prudence)
  proche(c.loyer.estimeHC, 45 * 16.2 - 70); assert.equal(c.loyer.mensuel, 600); assert.equal(c.loyer.source, "plafond");
  proche(c.enc.depassement, 45 * 16.2 - 70 - 600); assert.equal(c.enc.fourchette, true);
  proche(c.rend.brut, 600 * 12 / (210000 * 1.075) * 100);
  // Même calcul que le site relisant le lien (plafond fourni par son propre bloc d'encadrement)
  const S = I.invParseQuery(R.rtLienInvestir(ANNONCE, { charges: "1200" }, enc).split("#/investir?")[1]);
  const site = I.invCalcul(S, I.invNormLoyer(ROW), null, { plafond: null, plafondBas: 600, plafondHaut: 800 });
  proche(site.loyer.mensuel, c.loyer.mensuel); proche(site.rend.brut, c.rend.brut); proche(site.rend.net ?? 0, c.rend.net ?? 0);
  // Ignorer l'encadrement : loyer estimé gardé, dépassement signalé, lien ignenc=1
  const ig = R.rtCalcul(ANNONCE, ROW, { charges: "1200" }, { enc, ignorer: true });
  proche(ig.loyer.mensuel, 45 * 16.2 - 70); assert.equal(ig.enc.ignore, true);
  const lien = R.rtLienInvestir(ANNONCE, {}, enc, true);
  assert.match(lien, /ignenc=1/); assert.equal(I.invParseQuery(lien.split("?")[1]).ignenc, true);
  // Hors territoire ou encadrement non calculé : loyer non plafonné
  assert.equal(R.rtCalcul(ANNONCE, ROW, {}, { enc: { statut: "hors" } }).loyer.mensuel, 45 * 16.2);
  assert.equal(R.rtCalcul(ANNONCE, ROW, {}, { enc: { statut: "manque" } }).enc, null);
  // Vacance : les charges récupérables du mois vacant restent au propriétaire (cash-flow identique à loyer CC − charges totales)
  const v = R.rtCalcul(ANNONCE, ROW, { charges: "1200" });
  proche(v.cf.avantImpot + v.fin.total, 45 * 16.2 * 11 / 12 - 1200 / 12, 1e-6);
});

test("n6 : sans loyer d'annonce, l'extension retient le plafond seul comme le site (sauf encadrement ignoré)", () => {
  const enc = { statut: "ok", plafond: null, plafondBas: 600, plafondHaut: 800, epoqueSource: "fourchette", zoneChoisie: "", meuble: false };
  const c = R.rtCalcul(ANNONCE, null, { charges: "1200" }, { enc, sansLoyer: true });
  // Loyers en cours de chargement ou en erreur (absence non établie) : pas de plafond seul (revue M1)
  assert.equal(R.rtCalcul(ANNONCE, null, { charges: "1200" }, { enc }).loyer, null);
  assert.equal(c.loyer.source, "plafond-seul"); assert.equal(c.loyer.mensuel, 600); assert.deepEqual(c.fiabilite, []);
  proche(c.rend.brut, 600 * 12 / (210000 * 1.075) * 100);
  assert.ok(c.cf && c.fin);
  const site = I.invCalcul({ surf: 45, prix: 210000, frais: I.INV_FRAIS_DEFAUT, charges: 1200, chnr: null, precup: I.INV_PART_RECUP.defaut, type: "A" },
    null, null, { plafond: null, plafondBas: 600, plafondHaut: 800 });
  proche(site.loyer.mensuel, c.loyer.mensuel); proche(site.rend.brut, c.rend.brut); proche(site.rend.net ?? 0, c.rend.net ?? 0);
  assert.equal(R.rtCalcul(ANNONCE, null, {}, { enc, ignorer: true, sansLoyer: true }).loyer, null);
  assert.equal(R.rtCalcul(ANNONCE, null, {}, { enc: { statut: "manque" }, sansLoyer: true }).loyer, null);
  assert.equal(R.rtCalcul(ANNONCE, null, {}).loyer, null);
});

test("lien « Ouvrir dans Investir » : hash relu par invParseQuery, coordonnées seulement si précises, lien autorisé", () => {
  const enc = { statut: "ok", epoque: "avant 1946", epoqueSource: "annonce", zoneChoisie: "", meuble: false };
  const lien = R.rtLienInvestir(ANNONCE, { apport: "15000", taux: "4", duree: "25" }, enc);
  assert.ok(lien.startsWith("https://scarlaty.github.io/dpe-finder/#/investir?")); assert.ok(A.extLienAutorise(lien));
  const S = I.invParseQuery(lien.split("#/investir?")[1]);
  assert.equal(S.insee, "59350"); assert.equal(S.type, "A"); assert.equal(S.surf, 45); assert.equal(S.pieces, 2); assert.equal(S.prix, 210000);
  assert.equal(S.etiq, "D"); assert.equal(S.lat, LILLE.lat); assert.equal(S.lon, LILLE.lng); assert.equal(S.epoque, "avant 1946");
  assert.equal(S.apport, 15000); assert.equal(S.taux, 4); assert.equal(S.duree, 25); assert.equal(S.frais, I.INV_FRAIS_DEFAUT); assert.equal(S.ignenc, false);
  assert.doesNotMatch(lien, /frais=|assur=|vac=/); // défauts omis comme sur le site
  // Position imprécise (centre de commune, centroïde SeLoger) : pas de coordonnées ; époque en fourchette : pas d'époque
  const S2 = I.invParseQuery(R.rtLienInvestir({ ...ANNONCE, geoPrecis: undefined }, {}, { ...enc, epoqueSource: "fourchette" }).split("?")[1]);
  assert.equal(S2.lat, null); assert.equal(S2.lon, null); assert.equal(S2.epoque, "");
  assert.equal(R.rtLienInvestir({ ...ANNONCE, insee: undefined }, {}, null), null);
  const S3 = I.invParseQuery(R.rtLienInvestir({ ...ANNONCE, type: "maison", pieces: 30 }, {}, { ...enc, zoneChoisie: "3", meuble: true }).split("?")[1]);
  assert.equal(S3.type, "M"); assert.equal(S3.pieces, null); assert.equal(S3.zone, "3"); assert.equal(S3.meuble, true);
});

test("encadrement : zone par la position précise, époque déduite de l'année, plafond mensuel hors charges = majoré × surface", async () => {
  const ctx = await ctxLille(LILLE);
  assert.equal(ctx.zoneAuto.zone, "1");
  assert.ok(ctx.rows.every(r => ctx.zones.includes(r.zone))); assert.ok(!JSON.stringify(ctx).includes("coordinates"));
  const e = R.rtEncadrement(ctx, { ...ANNONCE, annee: 1972 }, {});
  assert.equal(e.statut, "ok"); assert.equal(e.etat, "actif"); assert.equal(e.zoneSource, "adresse"); assert.equal(e.zone, "1");
  assert.equal(e.epoque, "1971-1990"); assert.equal(e.epoqueSource, "annonce"); assert.equal(e.pieces, 2);
  const ligne = LOYERS.find(r => r.territoire === "lille" && r.millesime === "2026" && r.zone === "1" && r.nombre_pieces === "2"
    && r.epoque_construction === "1971-1990" && r.meuble === "false");
  proche(e.majore, Number(ligne.loyer_reference_majore)); proche(e.plafond, Number(ligne.loyer_reference_majore) * 45);
  proche(e.ref, Number(ligne.loyer_reference));
  assert.equal(e.fourchette, false); assert.match(e.zoneTexte, /position communiquée par l'annonce : Zone 1 \(Centre\).*approximative/);
  // Position approximative : la zone peut être corrigée (choix prioritaire) ; le lien ne transmet alors plus la position
  const zc = R.rtEncadrement(ctx, { ...ANNONCE, annee: 1972 }, { zone: "3" });
  assert.equal(zc.zoneSource, "manuel"); assert.equal(zc.zone, "3"); assert.equal(zc.fourchette, false);
  const l3 = LOYERS.find(r => r.territoire === "lille" && r.millesime === "2026" && r.zone === "3" && r.nombre_pieces === "2" && r.epoque_construction === "1971-1990" && r.meuble === "false");
  proche(zc.plafond, Number(l3.loyer_reference_majore) * 45);
  const Sz = I.invParseQuery(R.rtLienInvestir(ANNONCE, {}, zc).split("?")[1]);
  assert.equal(Sz.zone, "3"); assert.equal(Sz.lat, null);
  // Année lue mais « Toutes (fourchette) » choisi : fourchette forcée
  const tt = R.rtEncadrement(ctx, { ...ANNONCE, annee: 1972 }, { epoque: R.RT_TOUTES });
  assert.equal(tt.epoqueSource, "fourchette"); assert.equal(tt.epoque, ""); assert.equal(tt.fourchette, true);
  // Position précise mais délimitation des zones non publiée : texte exact
  const sansZonage = bgiReduire(await E.encContexteAvec({ ...sources(), zonage: async () => [] }, { insee: "59350", lat: LILLE.lat, lon: LILLE.lng, date: DATE }));
  assert.match(R.rtEncadrement(sansZonage, { ...ANNONCE, annee: 1972 }, {}).zoneTexte, /délimitation des zones non publiée/);
  // Même résultat que le calcul du site (encCalcul) pour ces critères
  const site = E.encCalcul(ctx, { surf: 45, type: "A", pieces: 2, epoque: "1971-1990", meuble: false, zone: "" });
  proche(e.plafond, site.plafond);
  // Meublé : autre ligne de l'arrêté
  const m = R.rtEncadrement(ctx, { ...ANNONCE, annee: 1972 }, { meuble: true });
  const lm = LOYERS.find(r => r.territoire === "lille" && r.millesime === "2026" && r.zone === "1" && r.nombre_pieces === "2" && r.epoque_construction === "1971-1990" && r.meuble === "true");
  proche(m.plafond, Number(lm.loyer_reference_majore) * 45);
});

test("encadrement : sans époque → fourchette des époques ; sans position précise → fourchette des zones ou zone choisie", async () => {
  const ctx = await ctxLille(LILLE);
  const e = R.rtEncadrement(ctx, ANNONCE, {});
  assert.equal(e.epoqueSource, "fourchette"); assert.equal(e.epoque, ""); assert.equal(e.fourchette, true); assert.equal(e.plafond, null);
  const vals = LOYERS.filter(r => r.territoire === "lille" && r.millesime === "2026" && r.zone === "1" && r.nombre_pieces === "2" && r.meuble === "false")
    .map(r => Number(r.loyer_reference_majore));
  proche(e.plafondBas, Math.min(...vals) * 45); proche(e.plafondHaut, Math.max(...vals) * 45);
  // Époque choisie dans le panneau : prioritaire sur l'année de l'annonce ; époque inconnue de l'arrêté : ignorée
  assert.equal(R.rtEncadrement(ctx, { ...ANNONCE, annee: 1972 }, { epoque: "avant 1946" }).epoque, "avant 1946");
  assert.equal(R.rtEncadrement(ctx, { ...ANNONCE, annee: 1972 }, { epoque: "<script>" }).epoque, "1971-1990");
  // Position imprécise : non transmise par le panneau → toutes les zones de Lille
  const ctxSans = await ctxLille({});
  const f = R.rtEncadrement(ctxSans, { ...ANNONCE, geoPrecis: undefined, annee: 1972 }, {});
  assert.equal(f.zoneSource, "fourchette"); assert.equal(f.fourchette, true); assert.match(f.zoneTexte, /trop imprécise/);
  const toutes = LOYERS.filter(r => r.territoire === "lille" && r.millesime === "2026" && ctxSans.zones.includes(r.zone) && r.nombre_pieces === "2"
    && r.epoque_construction === "1971-1990" && r.meuble === "false").map(r => Number(r.loyer_reference_majore));
  proche(f.plafondBas, Math.min(...toutes) * 45); proche(f.plafondHaut, Math.max(...toutes) * 45);
  const z = R.rtEncadrement(ctxSans, { ...ANNONCE, annee: 1972 }, { zone: "3" });
  assert.equal(z.zoneSource, "manuel"); assert.equal(z.fourchette, false);
  assert.equal(R.rtEncadrement(ctxSans, { ...ANNONCE, annee: 1972 }, { zone: "99" }).zoneSource, "fourchette"); // zone hors liste ignorée
  // Pièces inconnues : estimées d'après la surface (signalé) ; ni pièces ni surface : rien de calculé
  const p = R.rtEncadrement(ctx, { ...ANNONCE, pieces: undefined, annee: 1972 }, {});
  assert.equal(p.pieces, 2); assert.equal(p.piecesEstimees, true); assert.ok(p.avertissements.some(t => /estimé d'après la surface/.test(t)));
  assert.equal(R.rtEncadrement(ctx, { type: "appartement" }, {}).statut, "manque");
  // Surface inconnue mais pièces connues : €/m² seulement
  const s = R.rtEncadrement(ctx, { ...ANNONCE, surface: undefined, annee: 1972 }, {});
  assert.equal(s.statut, "ok"); assert.equal(s.plafondBas, null); assert.ok(s.majore > 0);
});

test("encadrement : arrêté échu signalé, hors territoire, hors périmètre, contexte absent", async () => {
  // Après le 31/03/2027, aucun arrêté lillois plus récent dans la source : le dernier est « échu », valeurs indicatives
  const ctx = await ctxLille(LILLE, "2027-06-01");
  assert.equal(ctx.etat, "echu");
  const e = R.rtEncadrement(ctx, { ...ANNONCE, annee: 1972 }, {});
  assert.equal(e.statut, "ok"); assert.equal(e.etat, "echu");
  assert.ok(e.avertissements.some(t => /échu le 31\/03\/2027/.test(t) && /indicatif/.test(t)));
  // Bordeaux, arrêté 2026 échu le 24/11/2026 (fin de l'expérimentation dans la source)
  const b = bgiReduire(await E.encContexteAvec({ ...sources(), loyers: async () => [] }, { insee: "33063", date: DATE }));
  assert.equal(b.hors, undefined); assert.equal(b.etat, "echu"); assert.equal(R.rtEncadrement(b, ANNONCE, {}).statut, "vide");
  // Hors territoire
  const h = bgiReduire(await E.encContexteAvec(sources(), { insee: "37281", date: DATE }));
  assert.deepEqual(R.rtEncadrement(h, ANNONCE, {}).statut, "hors");
  assert.equal(R.rtEncadrement({ hors: true, horsPerimetre: true, arrete: { territoire_nom: "Grenoble", source_url: "javascript:alert(1)" } }, ANNONCE, {}).statut, "horsPerimetre");
  assert.equal(R.rtEncadrement({ hors: true, horsPerimetre: true, arrete: { source_url: "javascript:alert(1)" } }, ANNONCE, {}).source, "");
  assert.equal(R.rtEncadrement(null, ANNONCE, {}), null);
  // Maison dans un arrêté « appartement » seulement : avertissement du site
  const ctxApp = { ...ctx, arrete: { ...ctx.arrete, types_logement: "appartement" } };
  assert.ok(R.rtEncadrement(ctxApp, { ...ANNONCE, type: "maison" }, {}).avertissements.some(t => /une maison/.test(t)));
});

test("adaptateurs : précision de la position (Leboncoin « street » / « address ») et année de construction (SeLoger)", () => {
  const lire = (fichier, url) => {
    const h = fs.readFileSync(path.join(__dirname, "fixtures", "extension", fichier), "utf8");
    const scripts = [...h.matchAll(/<script([^>]*)>([\s\S]*?)<\/script>/g)].map(m => {
      const id = (/\bid="([^"]*)"/.exec(m[1]) || [])[1] || "";
      return { id, type: id === "__NEXT_DATA__" ? "application/json" : "", texte: m[2] };
    });
    return extLire({ url, scripts, criteres: {}, prixTexte: "", titre: "", texteVisible: "" }).annonce;
  };
  const l = lire("lbc-annonce-lille.html", "https://www.leboncoin.fr/ad/ventes_immobilieres/3000000003");
  assert.equal(l.geoPrecis, true); assert.equal(l.lat, LILLE.lat); assert.equal(l.lng, LILLE.lng);
  assert.equal(l.surface, 45); assert.equal(l.pieces, 2); assert.equal(l.prix, 210000); assert.equal(l.cp, "59000"); assert.equal(l.inseeIndice, "59350");
  const s = lire("sl-annonce-nouveau.html", "https://www.seloger.com/annonce/achat/ile-de-france/paris/paris-15eme-75015/26TESTNOUV02");
  assert.equal(s.annee, 1972); assert.equal(s.geoPrecis, undefined);
  // Nettoyage : précision sans coordonnées, année hors bornes ou non entière écartées
  assert.equal(A.extNettoyer({ geoPrecis: true }).geoPrecis, undefined);
  assert.equal(A.extNettoyer({ lat: 50, lng: 3, geoPrecis: "true" }).geoPrecis, undefined);
  assert.equal(A.extNettoyer({ annee: "1890" }).annee, 1890);
  for (const v of ["999", "2200", "1972.5", "<b>"]) assert.equal(A.extNettoyer({ annee: v }).annee, undefined, v);
  // Précision d'une autre source que les coordonnées : écartée
  const f = A.extFusionner({ site: "lbc", id: "1" }, [{ source: "jsonld", valeurs: { lat: 50, lng: 3 } }, { source: "dom", valeurs: { lat: 49, lng: 2, geoPrecis: true } }]);
  assert.equal(f.lat, 50); assert.equal(f.geoPrecis, undefined);
  // Ni année ni précision dans l'historique stocké
  const champs = /const ST_CHAMPS = (\[[^\]]*\])/.exec(fs.readFileSync(path.join(EXT, "store.js"), "utf8"))[1];
  assert.doesNotMatch(champs, /annee|geoPrecis|"lat"|"lng"/);
});

// ---- Arrière-plan : réseau et stockage simulés ----
function arriere({ quota = Infinity } = {}) {
  const donnees = {}, appels = [];
  const stockage = {
    async get(k) { const ks = Array.isArray(k) ? k : [k]; return Object.fromEntries(ks.filter(x => x in donnees).map(x => [x, structuredClone(donnees[x])])); },
    async set(o) {
      for (const [k, v] of Object.entries(o)) {
        if (JSON.stringify(v).length > quota) throw new Error("QUOTA_BYTES quota exceeded");
        donnees[k] = structuredClone(v);
      }
    },
    async remove(k) { for (const x of Array.isArray(k) ? k : [k]) delete donnees[x]; },
  };
  const zonages = JSON.stringify({ type: "FeatureCollection", features: [...ZONAGE_LILLE.features, { type: "Feature", properties: { territoire: "autre", zonage: "z" }, geometry: null }] });
  const reponses = {
    "communes.csv": FXE("communes.csv"), "arretes.csv": FXE("arretes.csv"), "loyers-reference.csv": FXE("loyers-reference.csv"), "zonages.geojson": zonages,
  };
  const fetch = async (url, opts) => {
    appels.push(url);
    assert.equal(opts.credentials, "omit"); assert.equal(opts.referrerPolicy, "no-referrer");
    const u = new URL(url);
    if (u.hostname === "loyerconforme.com") {
      const nom = u.pathname.split("/").pop();
      if (!(nom in reponses)) return { ok: false, status: 404, headers: new Map() };
      return { ok: true, status: 200, headers: new Map([["content-length", String(reponses[nom].length)]]), text: async () => reponses[nom] };
    }
    if (u.hostname === "tabular-api.data.gouv.fr") {
      const insee = u.searchParams.get("INSEE_C__exact");
      return { ok: true, status: 200, json: async () => ({ data: insee === "59350" ? [{ ...ROW, __id: 1, EPCI: "x", texteHostile: "<img>" }] : [] }) };
    }
    throw new Error("hôte inattendu " + url);
  };
  const ctx = vm.createContext({ URL, URLSearchParams, Intl, console, AbortController, setTimeout, clearTimeout, structuredClone, Date, fetch,
    chrome: { storage: { local: stockage }, permissions: { contains: async () => true }, runtime: {} } });
  for (const f of ["core/annonce.js", "lib/investir.js", "lib/encadrement.js", "bg-investir.js"])
    vm.runInContext(fs.readFileSync(path.join(EXT, f), "utf8"), ctx, { filename: f });
  // bgFetchJson de bg.js (réduit) : le service worker complet n'est pas chargé
  vm.runInContext(`async function bgFetchJson(url) { const r = await fetch(url, { credentials: "omit", referrerPolicy: "no-referrer" }); if (!r.ok) throw new Error("HTTP " + r.status); return r.json(); }`, ctx);
  return { ctx, donnees, appels, appel: msg => vm.runInContext("bgInvestir", ctx)(msg) };
}

test("arrière-plan : loyer via l'API tabulaire (code INSEE seul), ligne réduite et mise en cache 7 jours", async () => {
  const b = arriere();
  const r = await b.appel({ t: "loyer", insee: "59350", type: "appartement", pieces: 2 });
  assert.equal(r.res.key, "t12"); assert.equal(r.row.loypredm2, 16.2); assert.equal(r.row.texteHostile, undefined); assert.equal(r.row.__id, undefined);
  assert.equal(b.appels.length, 1); assert.match(b.appels[0], /^https:\/\/tabular-api\.data\.gouv\.fr\/api\/resources\/89956da9-5b9b-41d7-8703-18dbec4d54a2\/data\/\?INSEE_C__exact=59350&page_size=5$/);
  await b.appel({ t: "loyer", insee: "59350", type: "appartement", pieces: 2 });
  assert.equal(b.appels.length, 1); // cache
  const m = await b.appel({ t: "loyer", insee: "59350", type: "maison", pieces: 5 });
  assert.equal(m.res.key, "maison"); assert.equal(b.appels.length, 2);
  assert.equal((await b.appel({ t: "loyer", insee: "37281", type: "appartement" })).row, null); // commune absente du jeu
  assert.equal((await b.appel({ t: "loyer", insee: "x' OR 1" })).erreur, "commune"); assert.equal(b.appels.length, 3);
  // Entrée expirée : redemandée
  for (const v of Object.values(b.donnees.investirLoyers)) v.t -= 8 * 864e5;
  await b.appel({ t: "loyer", insee: "59350", type: "appartement", pieces: 1 });
  assert.equal(b.appels.length, 4);
  assert.ok(Object.keys(b.donnees.investirLoyers).length <= 40);
});

test("arrière-plan : encadrement — gros fichiers seulement pour une commune encadrée, filtrat du territoire gardé, jamais le brut", async () => {
  const b = arriere();
  const h = await b.appel({ t: "encadrement", insee: "37281" });
  assert.equal(h.ctx.hors, true);
  assert.deepEqual(b.appels.map(u => u.split("/").pop()), ["communes.csv"]); // ni arrêtés, ni loyers, ni zonage
  const r = await b.appel({ t: "encadrement", insee: "59350", lat: LILLE.lat, lng: LILLE.lng });
  assert.equal(r.ctx.zoneAuto.zone, "1"); assert.ok(["actif", "echu"].includes(r.ctx.etat)); // date du jour réelle
  assert.deepEqual(b.appels.map(u => u.split("/").pop()).sort(), ["arretes.csv", "communes.csv", "loyers-reference.csv", "zonages.geojson"]);
  // Stockage : filtrats du territoire (colonnes utiles), petits fichiers réduits ; aucun texte brut ni autre territoire
  const f = b.donnees.investirFiltrats;
  assert.deepEqual(Object.keys(f).sort(), ["loyers|lille|2026", "zonage|lille|lille-2024"]);
  assert.ok(f["loyers|lille|2026"].d.every(x => Object.keys(x).length === 11 && !("territoire" in x)));
  assert.equal(f["zonage|lille|lille-2024"].d.length, 2);
  const tout = JSON.stringify(b.donnees);
  assert.ok(!tout.includes("territoire,territoire_nom") && !tout.includes("FeatureCollection"));
  assert.ok(b.donnees.investirEncadrement.communes.d.every(c => !("epci" in c)));
  // Position non transmise par le panneau : pas de zonage, fourchette ; déjà en cache : aucun nouveau téléchargement
  const n = b.appels.length;
  const s = await b.appel({ t: "encadrement", insee: "59350" });
  assert.equal(s.ctx.zoneAuto, null); assert.equal(b.appels.length, n);
  await b.appel({ t: "encadrement", insee: "59350", lat: LILLE.lat, lng: LILLE.lng });
  assert.equal(b.appels.length, n);
  // Coordonnées invalides ignorées (pas d'erreur)
  assert.equal((await b.appel({ t: "encadrement", insee: "59350", lat: "50", lng: 3 })).ctx.zoneAuto, null);
  assert.equal((await b.appel({ t: "encadrement", insee: "" })).erreur, "commune");
});

test("arrière-plan : « Tout effacer » sérialisé (écriture en vol abandonnée), filtrat vide gardé un jour (6 Mo non retéléchargés)", async () => {
  const b = arriere();
  await b.appel({ t: "encadrement", insee: "59350", lat: LILLE.lat, lng: LILLE.lng });
  assert.ok(b.donnees.investirFiltrats && b.donnees.investirEncadrement);
  // Effacement pendant un chargement : l'écriture du chargement commencé avant est abandonnée
  let liberer, fetchAtteint;
  const atteint = new Promise(r => { fetchAtteint = r; });
  b.ctx.retenir = new Promise(r => { liberer = r; });
  b.ctx.signaler = fetchAtteint;
  vm.runInContext(`{ const f = fetch; fetch = async (u, o) => { signaler(); await retenir; return f(u, o); }; }`, b.ctx);
  const enVol = b.appel({ t: "loyer", insee: "59350", type: "appartement", pieces: 2 });
  await atteint; // requête partie : chargement commencé avant l'effacement
  await vm.runInContext("bgiEffacer", b.ctx)();
  liberer();
  assert.equal((await enVol).row.loypredm2, 16.2); // le résultat est rendu, mais pas mis en cache
  await vm.runInContext("bgiFile", b.ctx);
  for (const k of ["investirFiltrats", "investirEncadrement", "investirLoyers"]) assert.equal(b.donnees[k], undefined, k);
  // Arrêté dont les valeurs ne sont pas encore publiées (filtrat vide) : gardé un jour, pas de nouveau téléchargement
  const c = arriere();
  vm.runInContext(`{ const f = fetch; fetch = async (u, o) => { const r = await f(u, o); return /loyers-reference/.test(u) ? { ...r, text: async () => "territoire,millesime,zone\\n" } : r; }; }`, c.ctx);
  await c.appel({ t: "encadrement", insee: "59350" });
  const n = c.appels.filter(u => /loyers-reference/.test(u)).length;
  await c.appel({ t: "encadrement", insee: "59350" });
  assert.equal(c.appels.filter(u => /loyers-reference/.test(u)).length, n);
  const v = c.donnees.investirFiltrats["loyers|lille|2026"];
  assert.deepEqual(v.d, []); assert.equal(v.ttl, 864e5);
});

test("arrière-plan : quota de stockage dépassé → résultat rendu sans cache ; erreurs réseau signalées", async () => {
  const b = arriere({ quota: 20000 }); // assez pour les petits fichiers réduits, pas pour le filtrat de Lille
  const r = await b.appel({ t: "encadrement", insee: "59350", lat: LILLE.lat, lng: LILLE.lng });
  assert.equal(r.ctx.zoneAuto.zone, "1");
  assert.ok(!b.donnees.investirFiltrats || !b.donnees.investirFiltrats["loyers|lille|2026"]);
  // Réseau en échec : message d'erreur, rien en cache
  const c = arriere();
  vm.runInContext(`fetch = async () => { throw new Error("Failed to fetch"); }`, c.ctx);
  const e = await c.appel({ t: "encadrement", insee: "59350" });
  assert.equal(e.erreur, "reseau"); assert.match(e.message, /Encadrement des loyers : données indisponibles/);
  assert.equal(c.donnees.investirEncadrement, undefined);
  const l = await c.appel({ t: "loyer", insee: "59350" });
  assert.equal(l.erreur, "reseau");
  // Page HTML renvoyée avec un code 200 à la place d'un CSV : refusée
  const d = arriere();
  vm.runInContext(`{ const f = fetch; fetch = async (u, o) => { const r = await f(u, o); return { ...r, text: async () => "<!doctype html><p>erreur</p>" }; }; }`, d.ctx);
  assert.equal((await d.appel({ t: "encadrement", insee: "59350" })).erreur, "reseau");
});

test("manifeste : hôtes ajoutés réellement appelés, CSP connect-src à jour, scripts chargés, menu et déclaration Firefox cohérents", () => {
  const portails = ["https://www.leboncoin.fr/*", "https://www.seloger.com/*", "https://www.pap.fr/*"];
  const api = [...manifest.host_permissions, ...manifest.optional_host_permissions].filter(h => !portails.includes(h));
  const csp = manifest.content_security_policy.extension_pages;
  const connect = /connect-src ([^;]+)/.exec(csp)[1].trim().split(/\s+/);
  assert.deepEqual(connect.sort(), api.map(h => h.replace(/\*$/, "")).sort()); // CSP = API appelées (chemins compris), ni plus ni moins
  // Chaque hôte d'API est réellement appelé par l'arrière-plan
  const code = ["bg.js", "bg-investir.js", "lib/investir.js", "lib/encadrement.js"].map(f => fs.readFileSync(path.join(EXT, f), "utf8")).join("\n");
  for (const h of api) assert.ok(code.includes(h.replace(/\/\*$/, "")), h);
  // Menu : demande d'accès (Firefox) pour les hôtes obligatoires, demande à l'usage pour chaque hôte facultatif
  const pop = fs.readFileSync(path.join(EXT, "popup", "popup.js"), "utf8");
  for (const h of [...manifest.host_permissions, ...manifest.optional_host_permissions]) assert.ok(pop.includes(`"${h}"`), h);
  const { BGI_ORIGINES } = require("../extension/bg-investir.js");
  for (const o of BGI_ORIGINES) assert.ok(manifest.optional_host_permissions.includes(o), o);
  // Service worker : la même liste d'hôtes facultatifs que le manifeste
  const bgSrc = fs.readFileSync(path.join(EXT, "bg.js"), "utf8");
  for (const o of manifest.optional_host_permissions) assert.ok(bgSrc.includes(`"${o}"`), o);
  // Scripts : bibliothèques avant leurs utilisateurs (contenu et arrière-plan)
  const js = manifest.content_scripts[0].js;
  assert.ok(js.indexOf("lib/investir.js") < js.indexOf("core/renta.js") && js.indexOf("lib/encadrement.js") < js.indexOf("core/renta.js"));
  assert.ok(js.indexOf("core/annonce.js") < js.indexOf("core/renta.js"));
  assert.ok(js.indexOf("content/panel.js") < js.indexOf("content/investir.js") && js.indexOf("content/investir.js") < js.indexOf("content/detect.js"));
  const bg = manifest.background.scripts;
  assert.ok(bg.indexOf("lib/encadrement.js") < bg.indexOf("bg-investir.js") && bg.indexOf("bg-investir.js") < bg.indexOf("bg.js"));
  assert.deepEqual(manifest.browser_specific_settings.gecko.data_collection_permissions, { required: ["websiteContent"] });
  // Le script de contenu ne transmet la position qu'au service worker, et seulement si elle est précise
  const inv = fs.readFileSync(path.join(EXT, "content", "investir.js"), "utf8");
  assert.match(inv, /geoPrecis === true/);
  assert.doesNotMatch(inv, /\bfetch\(|innerHTML|insertAdjacentHTML|target=|href/);
  // Politique de confidentialité à jour
  for (const f of [path.join(EXT, "PRIVACY.md"), path.join(RACINE, "confidentialite.html")]) {
    const t = fs.readFileSync(f, "utf8");
    assert.match(t, /tabular-api\.data\.gouv\.fr/, f); assert.match(t, /loyerconforme\.com/, f);
  }
});

test("scripts de contenu sans module (comme dans le navigateur) : renta.js utilise les copies du site chargées avant lui", async () => {
  const ctx = vm.createContext({ URL, URLSearchParams, Intl, console });
  for (const f of manifest.content_scripts[0].js.filter(f => f.startsWith("lib/") || f.startsWith("core/")))
    vm.runInContext(fs.readFileSync(path.join(EXT, f), "utf8"), ctx, { filename: f });
  ctx.a = ANNONCE; ctx.row = ROW;
  const brut = vm.runInContext("rtCalcul(a, row, { taux: '3,5' }).rend.brut", ctx);
  proche(brut, R.rtCalcul(ANNONCE, ROW, {}).rend.brut);
  ctx.c = await ctxLille(LILLE);
  assert.equal(vm.runInContext("rtEncadrement(c, { ...a, annee: 1972 }, {}).epoque", ctx), "1971-1990");
  assert.match(vm.runInContext("rtLienInvestir(a, {}, null)", ctx), /^https:\/\/scarlaty\.github\.io\/dpe-finder\/#\/investir\?insee=59350/);
});
