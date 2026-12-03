const test = require("node:test");
const assert = require("node:assert/strict");
const { verdictCalcul, verdictPrixAnnonce, verdictSignaux, verdictLienEstimer, verdictAjustementHtml, verdictResultatHtml } = require("../js/verdict.js");
const est = require("../js/estimer.js");
const market = require("../js/market.js");

const near = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) < eps, `${a} différent de ${b}`);
const EST = { valeur: 250000, bas: 230000, haut: 270000 };

test("verdictCalcul : positionnement sous / dans / au-dessus de la fourchette", () => {
  const d = verdictCalcul(250000, 50, EST);
  assert.equal(d.statut, "ok"); assert.equal(d.position, "dans"); near(d.ecart, 0); assert.equal(d.m2, 5000); assert.equal(d.ecartBorne, 0);
  assert.equal(verdictCalcul(230000, 50, EST).position, "dans"); // bornes incluses
  assert.equal(verdictCalcul(270000, 50, EST).position, "dans");
  const s = verdictCalcul(200000, 50, EST);
  assert.equal(s.position, "sous"); near(s.ecart, -20); near(s.ecartBorne, (200000 / 230000 - 1) * 100);
  const h = verdictCalcul(300000, 50, EST);
  assert.equal(h.position, "dessus"); near(h.ecart, 20); near(h.ecartBorne, (300000 / 270000 - 1) * 100);
});
test("verdictCalcul : entrées invalides et prix aberrants", () => {
  for (const p of [null, 0, -5, NaN, Infinity, "abc"]) assert.equal(verdictCalcul(p, 50, EST).statut, "impossible", String(p));
  for (const s of [null, 0, -1, NaN]) assert.equal(verdictCalcul(250000, s, EST).statut, "impossible", String(s));
  assert.equal(verdictCalcul(250000, 50, null).statut, "impossible");
  assert.equal(verdictCalcul(250000, 50, { valeur: null }).statut, "impossible");
  assert.equal(verdictCalcul(250000, 50, { valeur: NaN, bas: 1, haut: 2 }).statut, "impossible");
  const loyer = verdictCalcul(850 * 12, 50, EST); // prix au m² < 300 € : sans doute un loyer
  assert.equal(loyer.statut, "aberrant"); assert.equal(loyer.position, undefined);
  assert.equal(verdictCalcul(2000000, 50, EST).statut, "aberrant"); // 40 000 €/m²
  assert.equal(verdictCalcul(15000, 50, EST).statut, "ok"); // 300 €/m² : borne incluse
});
test("verdictCalcul : fourchette incomplète ou inversée", () => {
  const v = verdictCalcul(260000, 50, { valeur: 250000, bas: null, haut: undefined });
  assert.equal(v.position, "dessus"); assert.equal(v.bas, 250000); assert.equal(v.haut, 250000);
  const inv = verdictCalcul(250000, 50, { valeur: 250000, bas: 260000, haut: 240000 }); // bornes incohérentes : ramenées autour de la valeur
  assert.ok(inv.bas <= inv.valeur && inv.valeur <= inv.haut); assert.equal(inv.position, "dans");
});

const R0 = { type_batiment: "appartement", surface_habitable_logement: 64, etiquette_dpe: "D", code_departement_ban: "69" };
test("verdictPrixAnnonce : prix lu si l'annonce ne contredit pas la fiche", () => {
  const ok = verdictPrixAnnonce("Appartement T3 de 63 m² - DPE D - Prix : 245 000 € FAI", R0);
  assert.equal(ok.prix, 245000); assert.equal(ok.coherent, true); assert.deepEqual(ok.raisons, []);
  const sansInfos = verdictPrixAnnonce("Prix : 245 000 €", R0);
  assert.equal(sansInfos.coherent, true);
  const maison = verdictPrixAnnonce("Maison 64 m², 245 000 €", R0);
  assert.equal(maison.coherent, false); assert.match(maison.raisons[0], /maison/);
  const surf = verdictPrixAnnonce("Appartement 90 m², 245 000 €", R0);
  assert.equal(surf.coherent, false); assert.match(surf.raisons[0], /surface/);
  const etiq = verdictPrixAnnonce("Appartement 64 m², DPE G, 245 000 €", R0);
  assert.equal(etiq.coherent, false); assert.match(etiq.raisons[0], /étiquette G/);
  // Étiquette d'avant le recalcul 2026 (trouvée par la recherche) : pas une contradiction.
  assert.equal(verdictPrixAnnonce("Appartement 64 m², DPE E, 245 000 €", { ...R0, _avant: { etiq: "E" } }).coherent, true);
  // Annonce « énergie D, GES E » (incohérente) : l'étiquette du DPE est E, un DPE en E ne la contredit pas ; « D, GES B » face à un DPE en E, si
  const RE = { ...R0, etiquette_dpe: "E" };
  assert.equal(verdictPrixAnnonce("Appartement 64 m², DPE D, GES E, 245 000 €", RE).coherent, true);
  assert.equal(verdictPrixAnnonce("Appartement 64 m², DPE D, GES B, 245 000 €", RE).coherent, false);
});
test("verdictPrixAnnonce : pas de prix, texte vide, fiche absente", () => {
  const vide = { prix: null, net: null, compare: null, coherent: false, raisons: [] };
  assert.deepEqual(verdictPrixAnnonce("", R0), vide);
  assert.deepEqual(verdictPrixAnnonce(null, R0), vide);
  assert.equal(verdictPrixAnnonce("Loyer 850 €/mois", R0).prix, null);
  assert.equal(verdictPrixAnnonce("Prix 245 000 €", null).coherent, true);
});
test("verdictPrixAnnonce : net vendeur comparé aux ventes DVF quand il est cité avec le prix FAI", () => {
  const x = verdictPrixAnnonce("Appartement 64 m², 320 000 € net vendeur, soit 336 000 € FAI", R0);
  assert.equal(x.prix, 336000); assert.equal(x.net, 320000); assert.equal(x.compare, 320000); assert.equal(x.coherent, true);
  const seul = verdictPrixAnnonce("Appartement 64 m², 336 000 € FAI", R0);
  assert.equal(seul.net, null); assert.equal(seul.compare, 336000);
  const h = verdictResultatHtml(verdictCalcul(320000, 64, { valeur: 300000, bas: 280000, haut: 330000 }), { source: "net vendeur lu dans l'annonce", prixAffiche: 336000 });
  assert.match(h, /Prix net vendeur/); assert.match(h, /336/); assert.match(h, /honoraires inclus/);
});

test("verdictSignaux : location interdite, passoire, DPE expiré", () => {
  const today = new Date(2026, 10, 30);
  const g = verdictSignaux({ etiq: "G", dep: "69", today });
  assert.ok(g.some(s => s.niveau === "red" && /interdite/.test(s.texte)));
  assert.ok(g.some(s => /Passoire/.test(s.texte)));
  const f = verdictSignaux({ etiq: "F", dep: "69", today });
  assert.ok(f.some(s => s.niveau === "orange" && /2028/.test(s.texte)));
  assert.deepEqual(verdictSignaux({ etiq: "C", dep: "69", today }), []);
  assert.deepEqual(verdictSignaux({ etiq: "", dep: "69", today }), []);
  assert.deepEqual(verdictSignaux(), []);
  const expire = verdictSignaux({ r: { etiquette_dpe: "C", date_etablissement_dpe: "2015-01-01" }, today });
  assert.ok(expire.some(s => /nouveau diagnostic/.test(s.texte)));
});

test("verdictLienEstimer : hash prérempli et relu à l'identique par Estimer", () => {
  const r = { adresse_ban: "12 Rue Paul Bert 69003 Lyon", code_insee_ban: "69383", type_batiment: "appartement", surface_habitable_logement: 64.5, etiquette_dpe: "F" };
  const h = verdictLienEstimer(r, [45.7578, 4.8432], { R: 500, prix: 245000 });
  assert.ok(h.startsWith("#/estimer?"));
  const p = est.estParseQuery(h.slice("#/estimer?".length));
  assert.equal(p.adresse, r.adresse_ban); assert.equal(p.insee, "69383"); assert.equal(p.type, "A"); assert.equal(p.surf, 64.5);
  assert.equal(p.R, 500); assert.equal(p.etiq, "F"); assert.equal(p.prix, 245000); assert.equal(p.adj, true);
  near(p.lat, 45.7578, 1e-6); near(p.lon, 4.8432, 1e-6);
  const m = est.estParseQuery(verdictLienEstimer({ ...r, type_batiment: "maison", etiquette_dpe: "X", surface_habitable_logement: 4 }, null, { R: 777, adj: false }).split("?")[1]);
  assert.equal(m.type, "M"); assert.equal(m.etiq, ""); assert.equal(m.surf, null); assert.equal(m.R, 300); assert.equal(m.lat, null); assert.equal(m.prix, null); assert.equal(m.adj, false);
  assert.equal(p.vv, "");
  for (const vv of ["r", "c"]) assert.equal(est.estParseQuery(verdictLienEstimer(r, null, { vv }).split("?")[1]).vv, vv); // même source qu'en fiche
  assert.equal(est.estParseQuery(verdictLienEstimer(r, null, { vv: "x" }).split("?")[1]).vv, "");
  assert.ok(verdictLienEstimer({}, null).startsWith("#/estimer?"));
});

test("verdictAjustementHtml / verdictResultatHtml : textes échappés, mention prudente", () => {
  const calc = est.estCalcul([1, 2, 3, 4, 5].map(i => ({ poids: 1, m2Now: 3000 + 100 * i })), 60);
  const G = { AC: { n: 100, med: 4500, p25: 4000, p75: 5000 }, DE: { n: 500, med: 4100, p25: 3600, p75: 4600 }, FG: { n: 80, med: 3700, p25: 3200, p75: 4200 },
    tous: { n: 680, med: 4150, p25: 3650, p75: 4650 }, modele: { n: 680, nAC: 100, nDE: 500, nFG: 80, bAC: 0.08, bFG: -0.1, vAC: 0.0004, vFG: 0.0009,
      cAF: 0.0001, pAC: 100 / 680, pFG: 80 / 680, zone: "iris" } };
  const adj = est.estChoisirAjustement("F", null, { groupes: G, source: "<script>" });
  const h = verdictAjustementHtml(adj, calc, { appliquer: true, idChk: "x" });
  assert.ok(!h.includes("<script>")); assert.ok(h.includes('id="x"')); assert.ok(h.includes("checked"));
  assert.match(h, /Source : &lt;script&gt;/); assert.match(h, /Source : agrégats de la commune/); assert.match(h, /recalcul 2026/);
  assert.match(h, /Corrélation observée, pas un effet causal/); assert.match(h, /à surface comparable/);
  assert.match(h, /écart brut des médianes \(F–G \/ ensemble/); // médianes brutes : information seulement
  assert.ok(!verdictAjustementHtml(adj, calc, { appliquer: false }).includes("checked"));
  assert.ok(verdictAjustementHtml(est.estAjustementDpe("F", null), calc).includes("indisponible"));
  assert.equal(verdictAjustementHtml(null, calc), "");
  const v = verdictResultatHtml(verdictCalcul(300000, 60, calc), { source: "<b>", signaux: [{ niveau: "red", texte: "<i>" }] });
  assert.ok(!v.includes("<b>(") && !v.includes("<i>")); assert.match(v, /pas une expertise/); assert.match(v, /Au-dessus/);
  assert.match(verdictResultatHtml(verdictCalcul(1000, 60, calc)), /hors des bornes/);
  assert.match(verdictResultatHtml(null), /Saisissez le prix/);
});

// ---- Unification : l'onglet Marché et la vue Estimer donnent le même chiffre ----
test("moteur unique : mkEstimationUnifiee (onglet Marché) = chemin de la vue Estimer", () => {
  globalThis.estMoteur = est.estMoteur; // dans le navigateur, estMoteur est une globale de js/estimer.js
  try {
    const index = { byQ: { "2024-Q1": 100, "2025-Q2": 104, "2026-Q2": 110 }, last: { q: "2026-Q2", v: 110 } };
    const mk = (id, type, surface, prix, date, dist, nbDep = 0) => ({ id, type, surface, prix, date, dist, pieces: 3, nbDep, m2: prix / surface });
    const all = [mk("1", "Appartement", 60, 240000, "2024-02-10", 40, 1), mk("2", "Appartement", 66, 280000, "2025-05-02", 150),
      mk("3", "Maison", 60, 400000, "2025-05-02", 20), mk("4", "Appartement", 58, 230000, "2026-04-01", 280, 2), mk("5", "Appartement", 200, 900000, "2026-04-01", 10)];
    // Onglet Marché : « Déduire les dépendances » activé ; ne doit pas changer l'estimation unifiée.
    market.prepSales(all, { index, depUnit: 15000, deduct: true });
    const u = market.mkEstimationUnifiee({ all, typeLabel: "Appartement", index, surf: 60, R: 300 });
    // Vue Estimer : ventes du type dans le rayon, préparées sans déduction.
    const ventesEst = market.prepSales(all.filter(s => s.type === "Appartement").map(s => ({ ...s, deduit: 0 })), { index });
    const e = est.estMoteur(ventesEst, { surf: 60, pieces: null, R: 300 });
    assert.ok(u.calc.valeur > 0);
    near(u.calc.valeur, e.calc.valeur, 1e-6); near(u.calc.bas, e.calc.bas, 1e-6); near(u.calc.haut, e.calc.haut, 1e-6);
    assert.equal(u.calc.n, 3); // maison et 200 m² exclues
    assert.ok(all[0].deduit > 0); // l'état de l'onglet Marché n'est pas modifié
    assert.equal(market.mkEstimationUnifiee({ all: [], typeLabel: "Appartement", index, surf: 60, R: 300 }).calc.valeur, null);
    assert.equal(market.mkEstimationUnifiee({ all, typeLabel: "Appartement", index, surf: null, R: 300 }).calc.valeur, null);
  } finally { delete globalThis.estMoteur; }
});
