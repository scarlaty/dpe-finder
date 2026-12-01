const test = require("node:test");
const assert = require("node:assert/strict");
const I = require("../js/investir.js");
const FM = require("../js/formulaires.js");
const { peremption } = require("./_peremption");
Object.assign(globalThis, { formCommuneErreur: FM.formCommuneErreur, formMontantOk: FM.formMontantOk });

const proche = (a, b, eps = 0.01) => assert.ok(Math.abs(a - b) < eps, `${a} ≠ ${b}`);

test("INV_FISCAL : rappel de maintenance (millésime de moins de 18 mois)", t => {
  // Échoue 18 mois après le 1er janvier de l'année des revenus du barème : revoir INV_FISCAL après la loi de finances.
  const debut = new Date(I.INV_FISCAL.millesime, 0, 1), limite = new Date(debut); limite.setMonth(limite.getMonth() + 18);
  peremption(t, new Date() < limite, `INV_FISCAL (revenus ${I.INV_FISCAL.millesime}) a plus de 18 mois : mettre à jour les barèmes et leurs sources.`);
  assert.match(I.INV_FISCAL.verifie_le, /^\d{4}-\d{2}-\d{2}$/);
  assert.ok(I.INV_FISCAL.source.length >= 3 && I.INV_FISCAL.source.every(s => /^https:\/\/www\.(service-public\.gouv|impots\.gouv|legifrance\.gouv|assemblee-nationale)\.fr\//.test(s.url) && s.lib));
});

test("INV_FISCAL : barèmes des revenus 2026", () => {
  const F = I.INV_FISCAL;
  assert.deepEqual([F.microFoncier.plafond, F.microFoncier.abattement], [15000, 0.3]);
  assert.deepEqual([F.deficitFoncier.plafond, F.deficitFoncier.plafondRenovation, F.deficitFoncier.renovationJusquAu], [10700, 21400, "2027-12-31"]);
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

test("invLoyerHC : charges récupérables saisies, estimées (part par défaut 70 %) ou inconnues (charges comprises)", () => {
  assert.deepEqual(I.invLoyerHC(1000, 2400, 600), { mensuel: 850, approx: false, chargesNR: 600, recupAn: 1800, base: "saisies" });
  assert.deepEqual(I.invLoyerHC(1000, null, 600), { mensuel: 1000, approx: true, chargesNR: 600, recupAn: null, base: "cc" });
  assert.deepEqual(I.invLoyerHC(1000, null, null), { mensuel: 1000, approx: true, chargesNR: null, recupAn: null, base: "cc" });
  assert.deepEqual(I.invLoyerHC(1000, 300, 600), { mensuel: 1000, approx: true, chargesNR: 600, recupAn: null, base: "cc" }); // incohérent : pas de correction
  const p = I.invLoyerHC(1000, 2400, null); // 70 % de 2 400 = 1 680 récupérables, 720 non récupérables
  proche(p.mensuel, 1000 - 140); proche(p.chargesNR, 720); proche(p.recupAn, 1680); assert.equal(p.base, "part"); assert.equal(p.approx, true);
  proche(I.invLoyerHC(1000, 2400, null, 50).mensuel, 900); // part éditable
  proche(I.invLoyerHC(1000, 2400, null, 0).mensuel, 1000); proche(I.invLoyerHC(1000, 2400, null, 100).chargesNR, 0); // bornes
  proche(I.invLoyerHC(1000, 2400, null, 150).chargesNR, 0); // part bornée à 100 %
  assert.equal(I.invLoyerHC(null, 1, 1), null);
  assert.equal(I.INV_PART_RECUP.defaut, 70); assert.match(I.INV_PART_RECUP.source, /^https:\/\//);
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

test("invRegimes : quatre régimes, rendement net-net et cash-flow cohérents", () => {
  const fin = I.invFinancement({ cout: 215000, apport: 15000, taux: 3.5, duree: 20, assur: 0.3 });
  const r = I.invRegimes({ loyerHC: 1000, cout: 215000, vacance: 1, gestion: 0, pno: 150, chargesNR: 600, taxe: 900, fin, tmi: 30 });
  assert.deepEqual(r.map(x => x.cle), ["micro-foncier", "reel", "micro-bic", "lmnp-reel"]);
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
  const q = "insee=59350&surf=50&lat=50.6367&lon=3.0635&epoque=avant%201946&meuble=1&zone=2&ignenc=1&precup=60&terrain=10&mobilier=4000&apport=20000&taux=4,1&duree=25&assur=0.25&vac=0.5&gest=7&pno=150&chnr=600&tmi=41&rev=4000";
  const s = I.invParseQuery(q);
  assert.deepEqual([s.lat, s.lon, s.epoque, s.meuble, s.zone, s.ignenc, s.precup, s.terrain, s.mobilier], [50.6367, 3.0635, "avant 1946", true, "2", true, 60, 10, 4000]);
  assert.deepEqual([s.apport, s.taux, s.duree, s.assur, s.vac, s.gest, s.pno, s.chnr, s.tmi, s.rev], [20000, 4.1, 25, 0.25, 0.5, 7, 150, 600, 41, 4000]);
  assert.deepEqual(I.invParseQuery(I.invBuildQuery(s)), s);
  const d = I.invParseQuery("insee=59350&taux=99&duree=0&assur=9&vac=13&tmi=33&lat=95&lon=3&precup=120&terrain=95");
  assert.deepEqual([d.taux, d.duree, d.assur, d.vac, d.tmi, d.lat, d.lon, d.precup, d.terrain], [3.5, 20, 0.3, 1, 30, null, null, 70, null]);
  assert.equal(I.invBuildQuery(I.invParseQuery("insee=59350")), "insee=59350&type=A"); // défauts du financement omis
});

test("invCalcul : loyer retenu = min(loyer estimé hors charges, plafond) en territoire encadré", () => {
  // CC 50 × 16 = 800 ; charges 2 400 dont 600 non récupérables → HC 800 − 150 = 650
  const st = I.invParseQuery("insee=59350&surf=50&prix=200000&frais=0&charges=2400&chnr=600&taxe=900");
  const sous = I.invCalcul(st, { loypredm2: 16 }, null, 700); // plafond au-dessus : loyer estimé gardé
  assert.equal(sous.loyer.source, "estime"); proche(sous.loyer.mensuel, 650); assert.equal(sous.enc.depassement, 0); assert.equal(sous.loyer.hc, true);
  const c = I.invCalcul(st, { loypredm2: 16 }, null, 600); // plafond en dessous : loyer ramené au plafond
  assert.equal(c.loyer.source, "plafond"); assert.equal(c.loyer.mensuel, 600); proche(c.enc.depassement, 50); assert.equal(c.enc.ignore, false);
  proche(c.rend.brut, 600 * 12 / 200000 * 100);
  proche(c.rend.net, (600 * 12 - 600 - 900) / 200000 * 100); // charges non récupérables seulement
  const sans = I.invCalcul(st, { loypredm2: 16 }, null, null); // hors territoire
  assert.equal(sans.enc, null); proche(sans.loyer.mensuel, 650);
  proche(sans.rend.net, (650 * 12 - 600 - 900) / 200000 * 100);
  proche(sans.rend.net, (9600 - 2400 - 900) / 200000 * 100); // ≡ CC − charges totales − taxe
});

test("I1 : reproduction Lille (plafond 668 € HC, annonce 706 € CC, charges 900 €/an, non récupérables inconnues)", () => {
  const S = I.invParseQuery("insee=59350&adresse=20+rue+Gantois+Lille&type=A&surf=40&pieces=2&prix=140000&charges=900&taxe=700&epoque=1946-1970");
  const row = { loypredm2: 706 / 40 };
  const c = I.invCalcul(S, row, null, 668);
  proche(c.loyerCC.mensuel, 706);
  proche(c.loyer.estimeHC, 706 - 900 * 0.7 / 12); // 653,50 € HC : sous le plafond
  assert.equal(c.loyer.source, "estime"); assert.equal(c.enc.depassement, 0);
  // Sans charges saisies : loyer charges comprises (706) > plafond → loyer ramené à 668, dépassement 38 € signalé
  const nc = I.invCalcul({ ...S, charges: null }, row, null, 668);
  assert.equal(nc.loyer.source, "plafond"); assert.equal(nc.loyer.mensuel, 668); proche(nc.enc.depassement, 38); assert.equal(nc.loyer.base, "cc");
  assert.equal(nc.loyer.hc, true); // le plafond est hors charges
  // Lien ancien encl=1 : accepté, le plafond s'applique (défaut), rien n'est ignoré
  const old = I.invParseQuery("insee=59350&surf=40&prix=140000&encl=1");
  assert.equal(old.ignenc, false); assert.ok(!("encl" in old));
  assert.equal(I.invCalcul(old, row, null, 668).loyer.mensuel, 668);
  assert.doesNotMatch(I.invBuildQuery(old), /encl/);
});

test("invCalcul : fourchette de plafond (zone inconnue) → bas retenu par prudence ; ignorer l'encadrement", () => {
  const st = I.invParseQuery("insee=59350&surf=50&prix=200000&frais=0"); // aucune charge : loyer CC 800
  const f = I.invCalcul(st, { loypredm2: 16, "lwr.IPm2": 12, "upr.IPm2": 20 }, null, { plafond: null, plafondBas: 700, plafondHaut: 900 });
  assert.equal(f.enc.plafondRef, 700); assert.equal(f.enc.fourchette, true); assert.equal(f.loyer.mensuel, 700); proche(f.enc.depassement, 100);
  assert.equal(f.loyer.bas, 600); assert.equal(f.loyer.haut, 700); // fourchette du loyer plafonnée elle aussi
  assert.equal(I.invPlafondRef({ plafond: 650, plafondBas: 1, plafondHaut: 2 }), 650);
  assert.equal(I.invPlafondRef({ plafond: null, plafondBas: null }), null);
  assert.equal(I.invPlafondRef(0), null);
  const ig = I.invCalcul({ ...st, ignenc: true }, { loypredm2: 16 }, null, 700);
  assert.equal(ig.loyer.mensuel, 800); assert.equal(ig.enc.ignore, true); proche(ig.enc.depassement, 100);
  assert.equal(ig.loyer.hc, false); // charges inconnues : loyer charges comprises (approximation)
  // Ignorer hors territoire : sans effet
  const h = I.invCalcul({ ...st, ignenc: true }, { loypredm2: 16 }, null, null);
  assert.equal(h.enc, null); assert.equal(h.loyer.mensuel, 800);
  // Pas de loyer d'annonce : plafond seul (signalé) ; ignoré → aucun loyer
  assert.equal(I.invCalcul(st, null, null, 700).loyer.source, "plafond-seul");
  assert.equal(I.invCalcul({ ...st, ignenc: true }, null, null, 700).loyer, null);
  assert.equal(I.invBuildQuery({ insee: "59350", ignenc: true }), "insee=59350&ignenc=1");
});

test("I2 : assiette fiscale hors charges (part récupérable estimée) ; cash-flow inchangé", () => {
  const st = I.invParseQuery("insee=69383&surf=50&prix=200000&frais=0&charges=2400&vac=0");
  const c = I.invCalcul(st, { loypredm2: 18 }, null, null); // CC 900
  proche(c.loyer.mensuel, 900 - 140); proche(c.loyer.chargesNR, 720);
  const reel = I.invRegimes({ loyerHC: c.loyer.mensuel, cout: 200000, vacance: 0, chargesNR: c.loyer.chargesNR, tmi: 30 });
  proche(reel[1].impot.base, 760 * 12 - 720); // base du réel : loyer HC − non récupérables
  proche(reel[0].impot.base, 760 * 12 * 0.7); // micro-foncier : 70 % du loyer HC, pas du loyer CC
  proche(reel[0].cf.avantImpot, 900 - 200); // CC − charges totales / 12
});

test("invAmortissements et LMNP au réel : amortissement sans déficit, report, bornes", () => {
  const a = I.invAmortissements({ prix: 200000, fraisEur: 15000, travaux: 5000, terrainPct: null, mobilier: 7000, type: "A" });
  // part du terrain sur le prix et les frais d'acquisition ; travaux entièrement sur le bâti
  assert.equal(a.terrainPct, 15); proche(a.baseBati, 215000 * 0.85 + 5000); proche(a.bati, (215000 * 0.85 + 5000) / 30); proche(a.mobilier, 1000);
  assert.equal(I.invAmortissements({ prix: 100000, type: "M" }).terrainPct, 20);
  assert.equal(I.invAmortissements({ prix: 100000, terrainPct: 200 }).terrainPct, 90); // borne
  assert.equal(I.invAmortissements({ prix: 100000, terrainPct: 0 }).bati, 100000 / 30);
  // Résultat avant amortissement 5 000 €, amortissement 7 233 € → base 0, 2 233 € reportés, aucun déficit
  const r = I.invImpot("lmnp-reel", { loyers: 12000, charges: 4000, interets: 3000, amortissement: 7233, tmi: 30 });
  assert.equal(r.base, 0); assert.equal(r.impot, 0); assert.equal(r.amortUtilise, 5000); assert.equal(r.amortReporte, 2233); assert.equal(r.deficitReporte, 0);
  // Amortissement inférieur au résultat : base imposable au TMI et aux prélèvements sociaux de 18,6 %
  const b = I.invImpot("lmnp-reel", { loyers: 12000, charges: 4000, interets: 3000, amortissement: 2000, tmi: 30 });
  assert.equal(b.base, 3000); proche(b.impot, 3000 * (0.30 + 0.186)); assert.equal(b.amortReporte, 0);
  // Borne : résultat avant amortissement nul → rien d'utilisé, tout reporté
  const z = I.invImpot("lmnp-reel", { loyers: 7000, charges: 4000, interets: 3000, amortissement: 500, tmi: 41 });
  assert.equal(z.impot, 0); assert.equal(z.amortUtilise, 0); assert.equal(z.amortReporte, 500); assert.equal(z.deficitReporte, 0);
  // Déficit dû aux charges et intérêts : reportable sur les revenus de location meublée, jamais d'économie sur le revenu global
  const d = I.invImpot("lmnp-reel", { loyers: 5000, charges: 4000, interets: 3000, amortissement: 6000, tmi: 41 });
  assert.equal(d.impot, 0); assert.equal(d.deficitReporte, 2000); assert.equal(d.deficitImpute, 0); assert.equal(d.amortReporte, 6000);
  // Sans amortissement : même base que le réel foncier, prélèvements sociaux meublés
  const s = I.invImpot("lmnp-reel", { loyers: 10000, charges: 3000, interets: 2000, tmi: 11 });
  assert.equal(s.base, 5000); proche(s.ps, 5000 * 0.186);
  // Dans le tableau : coût du mobilier ajouté au dénominateur des seules locations meublées
  const g = I.invRegimes({ loyerHC: 1000, cout: 200000, vacance: 0, fin: null, tmi: 30, amort: a, mobilier: 7000 });
  const lm = g.find(x => x.cle === "lmnp-reel"), nu = g.find(x => x.cle === "reel");
  proche(lm.netNet, (12000 - lm.impot.impot) / 207000 * 100); proche(nu.netNet, (12000 - nu.impot.impot) / 200000 * 100);
  assert.ok(lm.impot.impot < g.find(x => x.cle === "micro-bic").impot.impot); // l'amortissement réduit l'impôt
  const t = I.INV_FIN_MENTIONS.join(" ");
  assert.match(t, /39 C/); assert.match(t, /loi de finances pour 2025/); assert.match(t, /15 février 2025/);
  assert.match(I.invBaremesTexte(), /83\s600 €/); assert.match(I.invBaremesTexte(), /21\s400 €/); assert.match(I.invBaremesTexte(), /31\/12\/2027/);
});

test("I4 : repère communal DVF (agrégats du site, comme l'onglet Commune) et repli data.gouv", () => {
  const data = { periode: { debut: "2021-07-02", fin: "2026-06-30" }, indice: { zone: "Nord-Pas-de-Calais", A: "2026-Q2" },
    types: { A: { tout: { n: 20000, med: 3600, p25: 3000, p75: 4300, medNow: 3700 }, recent: { n: 7000, med: 3739, p25: 3034, p75: 4640, medNow: 3810, nNow: 7000 } } } };
  const r = I.invRepereDvf(data, "A");
  assert.equal(r.m2, 3810); assert.equal(r.nature, "actualise"); assert.equal(r.med, 3739); assert.equal(r.n, 7000);
  assert.equal(I.invRepereDvf(data, "M"), null);
  assert.equal(I.invRepereDvf({ types: { A: { recent: { n: 3, med: null }, tout: { n: 9, med: 3500 } } } }, "A").nature, "periode");
  assert.equal(I.invRepereDvf(null, "A"), null);
  assert.equal(I.invPrixRepere(40, r, "A"), 40 * 3810);
  assert.equal(I.invPrixRepere(40, { prix_m2_appartement: 3695 }, "A"), 40 * 3695); // repli data.gouv
  assert.equal(I.invPrixRepere(40, { prix_m2_appartement: 3695 }, "M"), null);
  const S = I.invParseQuery("insee=59350&surf=40");
  const h = I.invRepereHtml(S, { m2: 17.65 }, r, {});
  assert.match(h, /3\s739 €\/m²/); assert.match(h, /3\s810 €\/m²/); assert.match(h, /T2 2026/); assert.match(h, /onglet <a href="#\/commune\?insee=59350&amp;type=A">Commune/);
  assert.doesNotMatch(h, /3\s695/);
  const repli = I.invRepereHtml(S, null, null, { repere: { prix_m2_appartement: 3695, ventes_appartement: 11434, rendement_brut_pct: 5.12, millesime_loyer: 2025, etiquette_prix: "mesure" } });
  assert.match(repli, /Pillr/); assert.match(repli, /2022 au 1er semestre 2026/); assert.match(repli, /non comparable/);
  assert.match(I.invRepereHtml(S, null, null, { dvfErr: "HTTP 500" }), /indisponibles \(HTTP 500\)/);
});

test("mentions de financement : simulation simplifiée, pas un conseil fiscal, libellés neutres", () => {
  const t = I.INV_FIN_MENTIONS.join(" ");
  assert.match(t, /simulation simplifiée/i); assert.match(t, /hors situation personnelle/i); assert.match(t, /pas un conseil fiscal/i);
  assert.ok(!/(nous conseillons|il faut investir|recommandons|meilleur placement)/i.test(t));
});

test("invErreurs : charges non récupérables supérieures aux charges totales signalées", () => {
  const e = I.invErreurs({ texte: "Lille", resolue: true, surf: "40", charges: "500", chnr: "800" }).map(x => x.champ);
  assert.deepEqual(e, ["invChnr"]);
  assert.deepEqual(I.invErreurs({ texte: "Lille", resolue: true, surf: "40", charges: "900", chnr: "300" }), []);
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
  assert.equal(I.invLoyerHC(1000, 2400, null).approx, true);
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

test("m4 : recettes de location meublée charges récupérables comprises (micro-BIC, LMNP réel) ; location nue hors charges", () => {
  // Loyer HC 653 €, charges récupérables 636 €/an (53 €/mois), non récupérables 264 €/an, vacance 1 mois, TMI 30 %.
  const d = { loyerHC: 653, cout: 200000, vacance: 1, gestion: 0, pno: 0, chargesNR: 264, taxe: 0, fin: null, tmi: 30, recup: 636 };
  const r = I.invRegimes(d), sans = I.invRegimes({ ...d, recup: null });
  const encHC = 653 * 11, recupEnc = 636 * 11 / 12;
  // micro-BIC : abattement de 50 % sur loyers + charges récupérables encaissés
  proche(r[2].impot.base, (encHC + recupEnc) * 0.5);
  proche(r[2].impot.impot - sans[2].impot.impot, recupEnc * 0.5 * (0.30 + 0.186)); // ≈ 141 €/an de plus (cas de Lille)
  // LMNP réel : les charges récupérables sont aussi déduites (charges réellement supportées) → résultat inchangé
  const a = I.invAmortissements({ prix: 150000, fraisEur: 12000, travaux: 0, terrainPct: 15, mobilier: 0, type: "A" });
  // (la part non remboursée pendant la vacance, 53 €, reste une charge déductible, comme avant)
  proche(I.invRegimes({ ...d, amort: a })[3].impot.base, encHC - 264 - 636 / 12 - a.total);
  // Location nue : assiette hors charges, inchangée ; cash-flow et rendement net-net inchangés pour tous les régimes (seul l'impôt bouge)
  proche(r[0].impot.base, sans[0].impot.base); proche(r[1].impot.base, sans[1].impot.base - 636 / 12);
  for (const k of [0, 1, 3]) proche(r[k].cf.avantImpot, I.invCashFlow({ loyer: 653, vacance: 1, chargesNR: 264, recup: 636 }).avantImpot);
  // plafond du micro-BIC apprécié charges comprises
  const pres = I.invRegimes({ loyerHC: 6900, cout: 900000, vacance: 0, fin: null, tmi: 30, recup: 1200 });
  assert.equal(pres[2].impot.applicable, false); // 82 800 + 1 200 > 83 600
  assert.equal(I.invRegimes({ loyerHC: 6900, cout: 900000, vacance: 0, fin: null, tmi: 30 })[2].impot.applicable, true);
});

test("revue 2 (8) : mentions adaptées au loyer retenu (plafond hors charges)", () => {
  const hc = I.invMentions(true).join(" "), cc = I.invMentions(false).join(" ");
  assert.match(hc, /loyer retenu hors charges moins les charges de copropriété non récupérables/);
  assert.ok(!/loyer charges comprises/.test(hc));
  assert.match(cc, /charges comprises \(approximation\)/);
  assert.deepEqual(I.INV_MENTIONS, I.invMentions(false));
});
