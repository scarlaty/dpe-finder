const test = require("node:test");
const assert = require("node:assert/strict");
const I = require("../js/investir.js");

const LIGNE = { INSEE_C: "69383", LIBGEO: "Lyon 3e Arrondissement", DEP: "69", loypredm2: 16, "lwr.IPm2": 12, "upr.IPm2": 20, TYPPRED: "commune", nbobs_com: 34042, nbobs_mail: 34042, R2_adj: 0.86 };

test("invResource : maison, pièces, inconnu", () => {
  assert.equal(I.invResource("M", 3).key, "maison");
  assert.equal(I.invResource("A", 1).key, "t12");
  assert.equal(I.invResource("A", 2).key, "t12");
  assert.equal(I.invResource("A", 3).key, "t3p");
  assert.equal(I.invResource("A", 6).key, "t3p");
  assert.equal(I.invResource("A", null).key, "tous");
  assert.equal(I.invResource("a", "").key, "tous");
  assert.equal(I.invResource("A", 3).id, "b7f5522e-d7a9-4861-8b52-f0ed4c088944");
});

test("invDepartement : métropole, outre-mer, Corse", () => {
  assert.equal(I.invDepartement("69383"), "69");
  assert.equal(I.invDepartement("97411"), "974");
  assert.equal(I.invDepartement("2A004"), "2A");
});

test("invParseQuery : lecture et validation", () => {
  const s = I.invParseQuery("insee=69383&adresse=1%20rue%20X&type=m&surf=45,5&pieces=3&prix=200000&frais=2.5&travaux=10000&charges=1200&taxe=900&etiq=g");
  assert.deepEqual(s, { insee: "69383", adresse: "1 rue X", type: "M", surf: 45.5, pieces: 3, prix: 200000, frais: 2.5, travaux: 10000, charges: 1200, taxe: 900, etiq: "G",
    // lot 7 : encadrement et financement (valeurs par défaut)
    lat: null, lon: null, epoque: "", epoques: [], meuble: false, zone: "", ignenc: false, precup: 70, terrain: null, mobilier: null,
    apport: null, taux: 3.5, duree: 20, assur: 0.3, vac: 1, gest: 0, pno: null, chnr: null, tmi: 30, rev: null });
  const v = I.invParseQuery("insee=abc&type=Z&surf=-3&pieces=99&prix=0&frais=80&etiq=Z");
  assert.equal(v.insee, ""); assert.equal(v.type, "A"); assert.equal(v.surf, null); assert.equal(v.pieces, null);
  assert.equal(v.prix, null); assert.equal(v.frais, 7.5); assert.equal(v.etiq, "");
  assert.equal(I.invParseQuery("").frais, 7.5);
  assert.equal(I.invParseQuery("#?insee=2A004").insee, "2A004");
});

test("invBuildQuery : aller-retour, champs vides et frais par défaut omis", () => {
  const s = I.invParseQuery("insee=69383&type=A&surf=40&prix=150000&etiq=F");
  assert.equal(I.invBuildQuery(s), "insee=69383&type=A&surf=40&prix=150000&etiq=F");
  assert.deepEqual(I.invParseQuery(I.invBuildQuery(s)), s);
  const t = I.invParseQuery("insee=75101&adresse=a%26b%3Dc&frais=3&travaux=0&charges=500");
  assert.deepEqual(I.invParseQuery(I.invBuildQuery(t)), t);
  assert.ok(I.invBuildQuery(t).includes("frais=3"));
  assert.equal(I.invHash({}), "#/investir");
  assert.equal(I.invHash({ insee: "69383" }), "#/investir?insee=69383");
});

test("invNormLoyer et invLoyer : loyer et fourchette", () => {
  const l = I.invNormLoyer(LIGNE);
  assert.equal(l.m2, 16); assert.equal(l.typpred, "commune");
  const r = I.invLoyer(50, l);
  assert.equal(r.mensuel, 800); assert.equal(r.bas, 600); assert.equal(r.haut, 1000);
  assert.equal(I.invLoyer(50, LIGNE).mensuel, 800); // ligne brute acceptée
  assert.equal(I.invLoyer(0, l), null);
  assert.equal(I.invLoyer(50, null), null);
  assert.equal(I.invNormLoyer({ loypredm2: null }), null);
  assert.equal(I.invLoyer(50, I.invNormLoyer({ loypredm2: 10 })).bas, null);
});

test("invFiabilite : maille et peu d'annonces", () => {
  assert.deepEqual(I.invFiabilite(LIGNE), []);
  assert.equal(I.invFiabilite({ ...LIGNE, TYPPRED: "maille" }).length, 1);
  assert.equal(I.invFiabilite({ ...LIGNE, nbobs_com: 12 }).length, 1);
  assert.equal(I.invFiabilite({ ...LIGNE, TYPPRED: "maille", nbobs_com: 3 }).length, 2);
  assert.deepEqual(I.invFiabilite(null), []);
});

test("invRendements : brut, net, frais et travaux", () => {
  // coût = 200 000 + 7,5 % (15 000) + 10 000 = 225 000 ; loyer 1 000 → 12 000 par an
  const r = I.invRendements({ loyer: 1000, prix: 200000, frais: 7.5, travaux: 10000, charges: 1000, taxe: 800 });
  assert.equal(r.fraisEur, 15000); assert.equal(r.cout, 225000);
  assert.ok(Math.abs(r.brut - 12000 / 225000 * 100) < 1e-9);
  assert.ok(Math.abs(r.net - 10200 / 225000 * 100) < 1e-9);
  const b = I.invRendements({ loyer: 1000, prix: 200000 });
  assert.equal(b.net, null); assert.equal(b.cout, 215000);
  assert.equal(I.invRendements({ loyer: 1000, prix: 200000, charges: 0 }).net, b.brut);
  assert.equal(I.invRendements({ loyer: 1000, prix: 0 }), null);
  assert.equal(I.invRendements({ loyer: null, prix: 1000 }), null);
});

test("invRendementSurPrix", () => {
  assert.equal(I.invRendementSurPrix(500, 120000), 5);
  assert.equal(I.invRendementSurPrix(500, 0), null);
  assert.equal(I.invRendementSurPrix(null, 100), null);
});

test("invPrixRepere : appartements seulement", () => {
  assert.equal(I.invPrixRepere(50, { prix_m2_appartement: 3000 }, "A"), 150000);
  assert.equal(I.invPrixRepere(50, { prix_m2_appartement: 3000 }, "M"), null);
  assert.equal(I.invPrixRepere(50, null, "A"), null);
});

test("invCalcul : prix saisi, prix repère, fourchette", () => {
  const st = I.invParseQuery("insee=69383&surf=50&prix=200000&frais=0");
  const c = I.invCalcul(st, LIGNE, null);
  assert.equal(c.source, "saisi");
  assert.equal(c.rend.brut, 9600 / 200000 * 100);
  assert.ok(c.rendBas.brut < c.rend.brut && c.rend.brut < c.rendHaut.brut);
  const sans = I.invCalcul({ ...st, prix: null }, LIGNE, { prix_m2_appartement: 4000 });
  assert.equal(sans.source, "repere"); assert.equal(sans.prix, 200000);
  const rien = I.invCalcul({ ...st, prix: null }, LIGNE, null);
  assert.equal(rien.source, null); assert.equal(rien.rend, null); assert.ok(rien.loyer);
  assert.equal(I.invCalcul({ ...st, surf: null }, LIGNE, null).loyer, null);
});

test("invAlerteLocation : E, F, G via rules.js ; autres étiquettes null", () => {
  const today = new Date(2026, 5, 1);
  assert.equal(I.invAlerteLocation("D", "69383", today), null);
  assert.equal(I.invAlerteLocation("", "69383", today), null);
  const g = I.invAlerteLocation("G", "69383", today);
  assert.equal(g.level, "interdit"); assert.ok(g.grave); assert.match(g.detail, /gelés/);
  const f = I.invAlerteLocation("F", "69383", today);
  assert.equal(f.level, "bientot");
  const fom = I.invAlerteLocation("F", "97411", today);
  assert.equal(fom.level, "ok"); // outre-mer : F interdit en 2031
  const e = I.invAlerteLocation("E", "69383", today);
  assert.equal(e.level, "ok"); assert.ok(!/gelés/.test(e.detail));
});

test("mentions : encadrement, annonce, conseil", () => {
  const t = I.INV_MENTIONS.join(" ");
  assert.match(t, /encadrement/i); assert.match(t, /annonce/i); assert.match(t, /conseil en investissement/i);
});

test("rendement net : charges de copropriété totales et taxe retirées du loyer charges comprises", () => {
  // 1 000 €/mois CC = 12 000 ; charges totales 2 400 + taxe 800 → 8 800 sur 200 000 (frais 0)
  const r = I.invRendements({ loyer: 1000, prix: 200000, frais: 0, charges: 2400, taxe: 800 });
  assert.ok(Math.abs(r.net - 4.4) < 1e-9);
  assert.ok(Math.abs(r.brut - 6) < 1e-9);
  assert.ok(r.net < r.brut);
});

test("mentions : brut sur loyer charges comprises (approximation) ou hors charges, pas de consigne inversée", () => {
  const t = I.INV_MENTIONS.join(" ");
  assert.match(t, /brut calculé sur le loyer charges comprises \(approximation\)/i);
  assert.match(I.invMentions(true).join(" "), /loyer retenu hors charges/);
  assert.ok(!/retirer celles que vous ne récupérez pas/.test(t));
});

test("invVueActive : faux hors navigateur", () => {
  assert.equal(I.invVueActive(), false);
});
