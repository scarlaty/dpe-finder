const test = require("node:test");
const assert = require("node:assert/strict");
const I = require("../js/investir.js");
const FM = require("../js/formulaires.js");
Object.assign(globalThis, { formCommuneErreur: FM.formCommuneErreur, formMontantOk: FM.formMontantOk });

const proche = (a, b, eps = 0.01) => assert.ok(Math.abs(a - b) < eps, `${a} ≠ ${b}`);

test("INV_FISCAL : rappel de maintenance (millésime de moins de 18 mois)", () => {
  // Échoue 18 mois après le 1er janvier de l'année des revenus du barème : revoir INV_FISCAL après la loi de finances.
  const debut = new Date(I.INV_FISCAL.millesime, 0, 1), limite = new Date(debut); limite.setMonth(limite.getMonth() + 18);
  assert.ok(new Date() < limite, `INV_FISCAL (revenus ${I.INV_FISCAL.millesime}) a plus de 18 mois : mettre à jour les barèmes et leurs sources.`);
  assert.match(I.INV_FISCAL.verifie_le, /^\d{4}-\d{2}-\d{2}$/);
  assert.ok(I.INV_FISCAL.source.length >= 2 && I.INV_FISCAL.source.every(u => /^https:\/\/www\.(service-public\.gouv|impots\.gouv)\.fr\//.test(u)));
});

test("INV_FISCAL : barèmes des revenus 2026", () => {
  const F = I.INV_FISCAL;
  assert.deepEqual([F.microFoncier.plafond, F.microFoncier.abattement], [15000, 0.3]);
  assert.equal(F.deficitFoncier.plafond, 10700);
  assert.deepEqual([F.microBic.plafond, F.microBic.abattement, F.microBic.abattementMin], [83600, 0.5, 305]);
  assert.deepEqual([F.ps.foncier, F.ps.meuble], [0.172, 0.186]);
});

test("invMensualite : formule, taux nul, rien à emprunter, durée invalide", () => {
  proche(I.invMensualite(200000, 3.5, 20), 1159.92);
  assert.equal(I.invMensualite(120000, 0, 20), 500);
  assert.equal(I.invMensualite(120000, null, 10), 1000); // taux absent : 0
  assert.equal(I.invMensualite(0, 3, 20), 0);
  assert.equal(I.invMensualite(-5, 3, 20), 0);
  assert.equal(I.invMensualite(100000, 3, 0), null);
  // capital restant nul à l'échéance
  const M = I.invMensualite(100000, 4, 15), t = 0.04 / 12;
  let C = 100000; for (let k = 0; k < 180; k++) C = C * (1 + t) - M;
  proche(C, 0, 1e-6);
});

test("invInteretsAn1 et invFinancement", () => {
  proche(I.invInteretsAn1(200000, 3.5, 20), 6887.92);
  assert.equal(I.invInteretsAn1(120000, 0, 20), 0);
  assert.equal(I.invInteretsAn1(0, 3, 20), 0);
  const f = I.invFinancement({ cout: 215000, apport: 15000, taux: 3.5, duree: 20, assur: 0.3 });
  assert.equal(f.capital, 200000);
  proche(f.mensualite, 1159.92);
  proche(f.assurance, 50);
  proche(f.total, 1209.92);
  proche(f.assurance1, 600);
  proche(f.coutInterets, 1159.9194359661835 * 240 - 200000);
  assert.equal(I.invFinancement({ cout: 100000, apport: 150000, taux: 3, duree: 20 }).capital, 0); // apport supérieur au coût
  assert.equal(I.invFinancement({ cout: 100000, apport: 150000, taux: 3, duree: 20 }).total, 0);
  assert.equal(I.invFinancement({ cout: null, taux: 3, duree: 20 }), null);
});

test("invLoyerHC : charges récupérables retirées si connues", () => {
  assert.deepEqual(I.invLoyerHC(1000, 2400, 600), { mensuel: 850, approx: false, chargesNR: 600 });
  assert.deepEqual(I.invLoyerHC(1000, null, 600), { mensuel: 1000, approx: true, chargesNR: 600 });
  assert.deepEqual(I.invLoyerHC(1000, null, null), { mensuel: 1000, approx: true, chargesNR: null });
  assert.deepEqual(I.invLoyerHC(1000, 300, 600), { mensuel: 1000, approx: true, chargesNR: 600 }); // incohérent : pas de correction
  assert.equal(I.invLoyerHC(null, 1, 1), null);
});

test("invCashFlow : vacance, gestion, charges, crédit, impôt, effort d'épargne", () => {
  const cf = I.invCashFlow({ loyer: 1000, vacance: 1, gestion: 7, pno: 120, chargesNR: 600, taxe: 1080, credit: 700, impot: 1200 });
  proche(cf.encaisse, 916.67); proche(cf.gestion, 64.17); assert.equal(cf.chargesAn, 1800);
  proche(cf.avantImpot, 2.5); proche(cf.cashflow, -97.5); proche(cf.effort, 97.5);
  const pos = I.invCashFlow({ loyer: 1000, vacance: 0 });
  assert.equal(pos.cashflow, 1000); assert.equal(pos.effort, 0);
  assert.equal(I.invCashFlow({ loyer: 1000 }).encaisse, 1000 * 11 / 12); // vacance par défaut : 1 mois
  assert.equal(I.invCashFlow({ loyer: null }), null);
});

test("invImpot micro-foncier : seuil de 15 000 € inclus", () => {
  const a = I.invImpot("micro-foncier", { loyers: 15000, tmi: 30 });
  assert.equal(a.applicable, true); assert.equal(a.base, 10500); proche(a.impot, 10500 * 0.472); proche(a.ps, 1806);
  const b = I.invImpot("micro-foncier", { loyers: 15000.01, tmi: 30 });
  assert.equal(b.applicable, false); assert.match(b.raison, /15/);
  assert.equal(I.invImpot("micro-foncier", { loyers: 10000, tmi: 0 }).impot, 7000 * 0.172);
});

test("invImpot micro-BIC : seuil de 83 600 €, abattement minimal de 305 €, prélèvements de 18,6 %", () => {
  const a = I.invImpot("micro-bic", { loyers: 83600, tmi: 11 });
  assert.equal(a.applicable, true); assert.equal(a.base, 41800); proche(a.impot, 41800 * (0.11 + 0.186));
  assert.equal(I.invImpot("micro-bic", { loyers: 83600.01, tmi: 11 }).applicable, false);
  assert.equal(I.invImpot("micro-bic", { loyers: 400, tmi: 30 }).base, 95);
  assert.equal(I.invImpot("micro-bic", { loyers: 200, tmi: 30 }).base, 0);
  assert.equal(I.invImpot("micro-bic", { loyers: 0, tmi: 30 }).impot, 0);
});

test("invImpot réel : bénéfice, déficit plafonné à 10 700 €, part due aux intérêts reportée", () => {
  const b = I.invImpot("reel", { loyers: 10000, charges: 3000, interets: 2000, tmi: 30 });
  assert.equal(b.base, 5000); proche(b.impot, 2360);
  const d = I.invImpot("reel", { loyers: 5000, charges: 20000, interets: 3000, tmi: 30 });
  assert.equal(d.deficitImpute, 10700); assert.equal(d.deficitReporte, 7300); proche(d.impot, -3210); assert.equal(d.ps, 0);
  const i = I.invImpot("reel", { loyers: 1000, charges: 2000, interets: 3000, tmi: 30 });
  assert.equal(i.deficitImpute, 2000); assert.equal(i.deficitReporte, 2000);
  const s = I.invImpot("reel", { loyers: 9000, charges: 1000, interets: 9000, tmi: 41 }); // déficit dû aux seuls intérêts : rien sur le revenu global
  assert.equal(s.deficitImpute, 1000); assert.equal(s.deficitReporte, 0);
  const z = I.invImpot("reel", { loyers: 5000, charges: 0, interets: 9000, tmi: 41 });
  assert.equal(z.deficitImpute, 0); assert.equal(z.deficitReporte, 4000); assert.equal(z.impot === 0 || Object.is(z.impot, -0), true);
  assert.equal(I.invImpot("autre", { loyers: 1 }).applicable, false);
});

test("invRegimes : trois régimes, rendement net-net et cash-flow cohérents", () => {
  const fin = I.invFinancement({ cout: 215000, apport: 15000, taux: 3.5, duree: 20, assur: 0.3 });
  const r = I.invRegimes({ loyerHC: 1000, cout: 215000, vacance: 1, gestion: 0, pno: 150, chargesNR: 600, taxe: 900, fin, tmi: 30 });
  assert.deepEqual(r.map(x => x.cle), ["micro-foncier", "reel", "micro-bic"]);
  for (const x of r) {
    assert.ok(x.impot.applicable);
    proche(x.cf.cashflow, 1000 * 11 / 12 - 1650 / 12 - fin.total - x.impot.impot / 12);
    proche(x.netNet, (11000 - 1650 - x.impot.impot) / 215000 * 100);
  }
  // micro-foncier : 11 000 × 70 % × 47,2 %
  proche(r[0].impot.impot, 11000 * 0.7 * 0.472);
  // au-delà de 15 000 € de loyers : micro-foncier non applicable, cash-flow absent
  const g = I.invRegimes({ loyerHC: 2000, cout: 400000, vacance: 0, fin: null, tmi: 30 });
  assert.equal(g[0].impot.applicable, false); assert.equal(g[0].cf, null); assert.ok(g[2].impot.applicable);
  assert.deepEqual(I.invRegimes({ loyerHC: null }), []);
});

test("invHcsf : repères de 35 % et 25 ans", () => {
  const a = I.invHcsf({ credit: 1050, revenus: 3000, duree: 25 });
  proche(a.effort, 35); assert.equal(a.effortOk, true); assert.equal(a.dureeOk, true);
  const b = I.invHcsf({ credit: 1100, revenus: 3000, duree: 27 });
  assert.equal(b.effortOk, false); assert.equal(b.dureeOk, false);
  assert.equal(I.invHcsf({ credit: 1000, revenus: null, duree: 20 }).effort, null);
});

test("invParseQuery / invBuildQuery : encadrement et financement, aller-retour et valeurs par défaut omises", () => {
  const q = "insee=59350&surf=50&lat=50.6367&lon=3.0635&epoque=avant%201946&meuble=1&zone=2&encl=1&apport=20000&taux=4,1&duree=25&assur=0.25&vac=0.5&gest=7&pno=150&chnr=600&tmi=41&rev=4000";
  const s = I.invParseQuery(q);
  assert.deepEqual([s.lat, s.lon, s.epoque, s.meuble, s.zone, s.encl], [50.6367, 3.0635, "avant 1946", true, "2", true]);
  assert.deepEqual([s.apport, s.taux, s.duree, s.assur, s.vac, s.gest, s.pno, s.chnr, s.tmi, s.rev], [20000, 4.1, 25, 0.25, 0.5, 7, 150, 600, 41, 4000]);
  assert.deepEqual(I.invParseQuery(I.invBuildQuery(s)), s);
  const d = I.invParseQuery("insee=59350&taux=99&duree=0&assur=9&vac=13&tmi=33&lat=95&lon=3");
  assert.deepEqual([d.taux, d.duree, d.assur, d.vac, d.tmi, d.lat, d.lon], [3.5, 20, 0.3, 1, 30, null, null]);
  assert.equal(I.invBuildQuery(I.invParseQuery("insee=59350")), "insee=59350&type=A"); // défauts du financement omis
});

test("invCalcul : plafond de l'encadrement utilisé comme loyer (hors charges)", () => {
  const st = I.invParseQuery("insee=59350&surf=50&prix=200000&frais=0&charges=2400&chnr=600&taxe=900");
  const c = I.invCalcul(st, { loypredm2: 16 }, null, 1195);
  assert.equal(c.loyer.hc, true); assert.equal(c.loyer.mensuel, 1195);
  proche(c.rend.brut, 1195 * 12 / 200000 * 100);
  proche(c.rend.net, (1195 * 12 - 600 - 900) / 200000 * 100); // charges non récupérables seulement
  const sans = I.invCalcul(st, { loypredm2: 16 }, null, null);
  assert.ok(!sans.loyer.hc); assert.equal(sans.loyer.mensuel, 800);
  proche(sans.rend.net, (9600 - 2400 - 900) / 200000 * 100);
});

test("mentions de financement : simulation simplifiée, pas un conseil fiscal, libellés neutres", () => {
  const t = I.INV_FIN_MENTIONS.join(" ");
  assert.match(t, /simulation simplifiée/i); assert.match(t, /hors situation personnelle/i); assert.match(t, /pas un conseil fiscal/i);
  assert.ok(!/(nous conseillons|il faut investir|recommandons|meilleur placement)/i.test(t));
});

test("invErreurs : champs du financement", () => {
  const base = { texte: "Lille", resolue: true, surf: "50" };
  const champs = e => I.invErreurs({ ...base, ...e }).map(x => x.champ);
  assert.deepEqual(champs({ taux: "3,5", duree: "20", assur: "0,3", vac: "1", apport: "20 000" }), []);
  assert.deepEqual(champs({ taux: "25" }), ["invTaux"]);
  assert.deepEqual(champs({ duree: "0" }), ["invDuree"]);
  assert.deepEqual(champs({ vac: "13" }), ["invVac"]);
  assert.deepEqual(champs({ apport: "abc", pno: "x" }), ["invApport", "invPno"]);
});

test("revue : charges non récupérables inconnues → approximation ; pas de −0 sans TMI", () => {
  assert.deepEqual(I.invLoyerHC(1000, 2400, null), { mensuel: 1000, approx: true, chargesNR: 2400 });
  const d = I.invImpot("reel", { loyers: 1000, charges: 5000, interets: 0, tmi: 0 });
  assert.ok(Object.is(d.impot, 0)); assert.equal(d.deficitImpute, 4000);
});

test("revue 2 (3) : charges totales saisies sans les non récupérables → déduites du cash-flow et de l'impôt", () => {
  // loyer CC 900, charges totales 2 400 €/an, pas de crédit, vacance nulle
  const lhc = I.invLoyerHC(900, 2400, null);
  const cf = I.invCashFlow({ loyer: lhc.mensuel, vacance: 0, chargesNR: lhc.chargesNR });
  proche(cf.cashflow, 900 - 200);
  const reel = I.invRegimes({ loyerHC: lhc.mensuel, cout: 200000, vacance: 0, chargesNR: lhc.chargesNR, tmi: 30 })[1];
  proche(reel.impot.base, 10800 - 2400);
  // équivalence : CC − charges totales = HC − non récupérables
  const hc = I.invLoyerHC(900, 2400, 600);
  proche(I.invCashFlow({ loyer: hc.mensuel, vacance: 0, chargesNR: hc.chargesNR }).cashflow, cf.cashflow);
});

test("revue 2 (8) : mentions adaptées au loyer retenu (plafond hors charges)", () => {
  const hc = I.invMentions(true).join(" "), cc = I.invMentions(false).join(" ");
  assert.match(hc, /plafond hors charges moins les charges de copropriété non récupérables/);
  assert.ok(!/loyer charges comprises moins les charges de copropriété totales/.test(hc));
  assert.match(cc, /charges de copropriété totales/);
  assert.deepEqual(I.INV_MENTIONS, I.invMentions(false));
});
