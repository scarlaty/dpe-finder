const test = require("node:test");
const assert = require("node:assert/strict");
const { estParseQuery, estBuildHash, estPoids, estQuantilePondere, estCalcul, estLienInvestir, estEnTeteHtml, estDepartement,
  estLirePrix, estMoteur, estGroupeEtiq, estGroupesCommune, estGroupesRayon, estAjustementDpe, estChoisirAjustement, estAppliquerAjustement,
  estPlafonnerPoids, estPartMax, estBornesAtypiques, EST_POIDS_MAX, EST_ATYP_MIN, EST_VV_MIN } = require("../js/estimer.js");

const NOW = "2026-11-30";
const cible = { surf: 60, pieces: 3, R: 300 };
const base = { dist: 0, surface: 60, date: "2026-11-30", pieces: 3 };
const near = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) < eps, `${a} différent de ${b}`);

test("estPoids : vente idéale = 1, bornes dans [0 ; 1]", () => {
  near(estPoids(base, cible, NOW), 1);
  for (const v of [{ ...base, dist: 5000 }, { ...base, date: "2000-01-01" }, { ...base, date: "2030-01-01" }, { ...base, surface: 80 }]) {
    const w = estPoids(v, cible, NOW);
    assert.ok(w >= 0 && w <= 1);
  }
});
test("estPoids : nul au-delà de ±50 % de surface, décroît avec l'écart", () => {
  assert.equal(estPoids({ ...base, surface: 90 }, cible, NOW), 0);
  assert.equal(estPoids({ ...base, surface: 30 }, cible, NOW), 0);
  assert.equal(estPoids({ ...base, surface: 100 }, cible, NOW), 0);
  assert.ok(estPoids({ ...base, surface: 66 }, cible, NOW) > estPoids({ ...base, surface: 75 }, cible, NOW));
  assert.ok(estPoids({ ...base, surface: 75 }, cible, NOW) > 0);
  near(estPoids({ ...base, surface: 75 }, cible, NOW), 0.75); // +25 %
});
test("estPoids : distance (0,2 au bord du rayon) et ancienneté (demi-vie 2 ans)", () => {
  near(estPoids({ ...base, dist: 150 }, cible, NOW), 0.5);
  near(estPoids({ ...base, dist: 300 }, cible, NOW), 0.2);
  assert.ok(estPoids({ ...base, dist: 100 }, cible, NOW) > estPoids({ ...base, dist: 200 }, cible, NOW));
  const w = estPoids({ ...base, date: "2024-11-30" }, cible, NOW);
  assert.ok(Math.abs(w - 0.5) < 0.01);
  assert.ok(estPoids({ ...base, date: "2026-01-01" }, cible, NOW) > estPoids({ ...base, date: "2023-01-01" }, cible, NOW));
  near(estPoids({ ...base, date: "2010-01-01" }, cible, NOW), 0.15); // plancher
  near(estPoids({ ...base, date: "2027-06-01" }, cible, NOW), 1); // date future : pas d'ancienneté
});
test("estPoids : pièces (écart pénalisé, inconnues neutres) et entrées invalides", () => {
  near(estPoids({ ...base, pieces: 4 }, cible, NOW), 0.75);
  near(estPoids({ ...base, pieces: 9 }, cible, NOW), 0.25);
  near(estPoids({ ...base, pieces: null }, cible, NOW), 1);
  near(estPoids(base, { surf: 60, R: 300 }, NOW), 1);
  assert.equal(estPoids(null, cible, NOW), 0);
  assert.equal(estPoids(base, { R: 300 }, NOW), 0);
  assert.equal(estPoids({ ...base, surface: 0 }, cible, NOW), 0);
  near(estPoids({ ...base, date: "pas une date" }, cible, NOW), 0.5);
});

test("estQuantilePondere : cas limites", () => {
  assert.equal(estQuantilePondere([], [], 0.5), null);
  assert.equal(estQuantilePondere([5], [2], 0.25), 5);
  assert.equal(estQuantilePondere([1, 2, 3], [0, 0, 0], 0.5), null);
  assert.equal(estQuantilePondere([1, 2, 3], [0, 4, 0], 0.5), 2); // un seul poids utile
  assert.equal(estQuantilePondere([7, 7, 7], [1, 2, 3], 0.9), 7); // égalités
  assert.equal(estQuantilePondere([1, 2], [NaN, 3], 0.5), 2);
  assert.equal(estQuantilePondere([10, 20], [1, 1], 0), 10);
  assert.equal(estQuantilePondere([10, 20], [1, 1], 1), 20);
  assert.equal(estQuantilePondere([10, 20], [1, 1], 0.5), 15);
});
test("estQuantilePondere : poids égaux = médiane classique, poids lourd attire la médiane", () => {
  assert.equal(estQuantilePondere([1, 2, 3, 4, 5], [1, 1, 1, 1, 1], 0.5), 3);
  assert.equal(estQuantilePondere([5, 1, 3, 2, 4], [1, 1, 1, 1, 1], 0.5), 3); // ordre indifférent
  assert.ok(estQuantilePondere([100, 200, 300], [1, 1, 10], 0.5) > 250);
  const q = [0.1, 0.25, 0.5, 0.75, 0.9].map(x => estQuantilePondere([1, 2, 3, 4, 5, 6], [1, 2, 1, 3, 1, 2], x));
  for (let i = 1; i < q.length; i++) assert.ok(q[i] >= q[i - 1]);
});

test("estCalcul : médiane pondérée, fourchette, surface, nombre effectif", () => {
  const comps = [100, 200, 300, 400, 500].map(m => ({ poids: 1, m2: m * 0.9, m2Now: m }));
  const c = estCalcul(comps, 50);
  assert.equal(c.n, 5);
  near(c.nEff, 5);
  assert.equal(c.m2Med, 300);
  assert.equal(c.valeur, 15000);
  assert.ok(c.bas < c.valeur && c.valeur < c.haut);
  assert.equal(c.nSansIndice, 0);
  assert.deepEqual(c.avertissements, []);
});
test("estCalcul : nombre effectif < n quand les poids sont inégaux", () => {
  const c = estCalcul([{ poids: 10, m2Now: 3000 }, { poids: 1, m2Now: 3200 }, { poids: 1, m2Now: 3100 }], 40);
  assert.equal(c.n, 3); assert.equal(c.plafonnes, 1); // 3 comparables : poids plafonné à 2 / 3 du total (10 → 4), nombre effectif 2
  assert.ok(c.avertissements.some(a => /plafonné à 67 %/.test(a)));
  assert.ok(c.nEff < 3);
  assert.ok(c.avertissements.some(a => /effectif/.test(a)));
});
test("estCalcul : avertissements (moins de 5, aucun, sans indice) et poids nuls ignorés", () => {
  const c3 = estCalcul([1, 2, 3].map(i => ({ poids: 1, m2Now: 1000 * i })), 50);
  assert.ok(c3.avertissements.some(a => /moins de 5/.test(a)));
  const c0 = estCalcul([{ poids: 0, m2Now: 1000 }], 50);
  assert.equal(c0.n, 0); assert.equal(c0.valeur, null); assert.equal(c0.nEff, 0);
  assert.ok(c0.avertissements[0]);
  assert.equal(estCalcul([], 50).n, 0);
  const cs = estCalcul(Array.from({ length: 6 }, () => ({ poids: 1, m2: 2000, m2Now: null })), 30);
  assert.equal(cs.m2Med, 2000); assert.equal(cs.nSansIndice, 6);
  assert.ok(cs.avertissements.some(a => /indisponible|actualis/.test(a)));
  assert.equal(estCalcul([{ poids: 1, m2Now: 2000 }], 0).valeur, null); // pas de surface
});

test("estParseQuery / estBuildHash : aller-retour et valeurs par défaut", () => {
  const p = { adresse: "12 Rue de la République 69002 Lyon", lat: 45.76511, lon: 4.835769, insee: "69382", type: "M", surf: 62.5, pieces: 3, R: 500, excl: ["2023-1", "2024-9"], incl: ["2022-7"],
    etiq: "F", prix: 245000, adj: false, vv: "r" };
  const h = estBuildHash(p);
  assert.ok(h.startsWith("#/estimer?"));
  assert.deepEqual(estParseQuery(h.slice("#/estimer?".length)), p);
  assert.deepEqual(estParseQuery(""), { adresse: "", lat: null, lon: null, insee: "", type: "A", surf: null, pieces: null, R: 300, excl: [], incl: [],
    etiq: "", prix: null, adj: true, vv: "" });
  assert.equal(estParseQuery("vv=c").vv, "c"); assert.equal(estParseQuery("vv=x").vv, "");
});
test("estParseQuery : valeurs invalides rejetées, virgule décimale, doublons", () => {
  const p = estParseQuery("lat=abc&lon=4&insee=xx&type=Z&surf=-3&pieces=2.5&R=777&excl=a,,b,a");
  assert.equal(p.lat, null); assert.equal(p.lon, null); assert.equal(p.insee, "");
  assert.equal(p.type, "A"); assert.equal(p.surf, null); assert.equal(p.pieces, null); assert.equal(p.R, 300);
  assert.deepEqual(p.excl, ["a", "b"]);
  assert.deepEqual(estParseQuery("incl=x,,y,x").incl, ["x", "y"]);
  assert.equal(estParseQuery("surf=45,5").surf, 45.5);
  assert.equal(estParseQuery("insee=2a004").insee, "2A004");
  assert.equal(estParseQuery("lat=95&lon=1").lat, null);
  assert.equal(estParseQuery("#?surf=40").surf, 40);
});
test("estBuildHash : champs vides omis", () => {
  assert.equal(estBuildHash({ adresse: "", lat: null, lon: null, insee: "", type: "A", surf: null, pieces: null, R: 300, excl: [] }), "#/estimer?type=A&R=300");
});

test("estLienInvestir : prix arrondi au millier, paramètres encodés", () => {
  const u = new URLSearchParams(estLienInvestir({ insee: "69382", adresse: "1 rue & co", type: "A", surf: 50, pieces: 2 }, 251499).split("?")[1]);
  assert.equal(u.get("prix"), "251000"); assert.equal(u.get("adresse"), "1 rue & co"); assert.equal(u.get("insee"), "69382"); assert.equal(u.get("surf"), "50");
  assert.equal(new URLSearchParams(estLienInvestir({ type: "M" }, null).split("?")[1]).has("prix"), false);
});
test("estEnTeteHtml : échappe le profil, refuse un logo non data:image", () => {
  const h = estEnTeteHtml({ nom: "<b>X</b>&Co", tel: "01", logo: "javascript:alert(1)" }, "30/11/2026", { adresse: "<img>", type: "M", surf: 80, pieces: null, R: 300 });
  assert.ok(!h.includes("<img>")); assert.ok(!h.includes("javascript:")); assert.ok(h.includes("&lt;b&gt;X&lt;/b&gt;&amp;Co")); assert.ok(h.includes("Maison, 80 m²"));
  assert.ok(estEnTeteHtml({ logo: "data:image/png;base64,AAAA" }, "d", { type: "A", R: 300 }).includes('class="ph-logo"'));
});
test("estDepartement", () => {
  assert.equal(estDepartement("69382"), "69"); assert.equal(estDepartement("97611"), "976"); assert.equal(estDepartement("2A004"), "2A");
});
test("estParseQuery : surface < 9 m² et pièces > 20 ignorées", () => {
  assert.equal(estParseQuery("surf=8").surf, null);
  assert.equal(estParseQuery("surf=9").surf, 9);
  assert.equal(estParseQuery("pieces=21").pieces, null);
  assert.equal(estParseQuery("pieces=20").pieces, 20);
});

// ---- Nouveaux paramètres du hash (étiquette, prix, ajustement) ----
test("estParseQuery : etiq, prix, adj validés ; anciens liens inchangés", () => {
  const p = estParseQuery("etiq=f&prix=245%20000&adj=0");
  assert.equal(p.etiq, "F"); assert.equal(p.prix, 245000); assert.equal(p.adj, false);
  for (const q of ["etiq=H", "etiq=AB", "etiq="]) assert.equal(estParseQuery(q).etiq, "", q);
  for (const q of ["prix=abc", "prix=-5", "prix=999", "prix=200000000", "prix=NaN", "prix=Infinity"]) assert.equal(estParseQuery(q).prix, null, q);
  assert.equal(estParseQuery("adj=1").adj, true);
  const ancien = estParseQuery("adresse=X&lat=45.7&lon=4.8&insee=69383&type=A&surf=60&R=300");
  assert.equal(ancien.etiq, ""); assert.equal(ancien.prix, null); assert.equal(ancien.adj, true);
  // Construction : paramètres vides ou par défaut omis (hash des anciens liens identique).
  assert.equal(estBuildHash({ ...ancien, excl: [] }), "#/estimer?adresse=X&lat=45.700000&lon=4.800000&insee=69383&type=A&surf=60&R=300");
});
test("estLirePrix : formats saisis et bornes", () => {
  for (const [s, v] of [["245000", 245000], ["245 000", 245000], ["245 000 €", 245000], ["245.000", 245000], ["245k", 245000], ["245 k€", 245000],
    ["1,25 M€", 1250000], ["1.5m", 1500000], ["245000,50", 245001], ["1 000", 1000], ["100000000", 100000000],
    ["245 000 € FAI", 245000], ["245.000,00 €", 245000], ["245 000 HAI", 245000], ["1'250'000", 1250000]]) assert.equal(estLirePrix(s), v, s);
  for (const s of ["", null, undefined, "abc", "12-000", "999", "100000001", "0", "-245000", "2 4 5", "1e9"]) assert.equal(estLirePrix(s), null, String(s));
});

// ---- Moteur unique ----
test("estMoteur : poids, tri, exclusions et calcul identique à estCalcul", () => {
  const ventes = [
    { id: "a", dist: 10, surface: 60, date: "2026-06-01", pieces: 3, m2: 3000, m2Now: 3100 },
    { id: "b", dist: 200, surface: 70, date: "2024-01-01", pieces: null, m2: 2800, m2Now: 3000 },
    { id: "c", dist: 50, surface: 200, date: "2026-01-01", pieces: 3, m2: 9000, m2Now: 9000 }, // surface hors ±50 % : poids nul
    { id: "d", dist: 120, surface: 55, date: "2025-03-01", pieces: 2, m2: 3300, m2Now: 3400 },
  ];
  const cible = { surf: 60, pieces: 3, R: 300 };
  const m = estMoteur(ventes, cible, { aujourdHui: NOW });
  assert.deepEqual(m.comps.map(s => s.id), ["a", "d", "b"]);
  assert.ok(m.comps.every((s, i) => i === 0 || s.poids <= m.comps[i - 1].poids));
  assert.deepEqual(m.calc, { ...estCalcul(m.comps, 60), atypiques: 0, bornes: null }); // moins de 8 ventes : pas de détection
  const sansA = estMoteur(ventes, cible, { aujourdHui: NOW, excl: ["a"] });
  assert.equal(sansA.calc.n, 2); assert.equal(sansA.comps.length, 3);
  assert.deepEqual(estMoteur(ventes, cible, { aujourdHui: NOW, excl: new Set(["a"]) }).calc, sansA.calc);
  assert.equal(ventes[0].poids, undefined); // entrées non modifiées
});
test("estMoteur : entrées vides ou invalides", () => {
  assert.equal(estMoteur(null, { surf: 60, R: 300 }).calc.n, 0);
  assert.equal(estMoteur([], { surf: 60, R: 300 }).calc.valeur, null);
  assert.equal(estMoteur([null, { id: "x", surface: 60, m2: NaN, m2Now: null, dist: 0, date: "2026-01-01" }], { surf: 60, R: 300 }).calc.n, 0);
  assert.equal(estMoteur([{ id: "x", surface: 60, m2: 3000, dist: 0, date: "2026-01-01" }], { surf: 0, R: 300 }).calc.n, 0); // surface nulle : poids nuls
  assert.equal(estMoteur([{ id: "x", surface: 60, m2: 3000, dist: 0, date: "2026-01-01" }], null).calc.valeur, null);
});

/// ---- Ajustement DPE (modèle à typologie comparable, recommandation I5) ----
// Groupes fabriqués : n, médiane, écart interquartile (médianes brutes : affichage seulement).
const grp = (n, med, iqr = 1000) => ({ n, med, p25: med - iqr / 2, p75: med + iqr / 2 });
// Modèle publié (vvModele) : log-écarts γ vs D–E, variances, covariance, parts des groupes.
const MOD = (o = {}) => ({ n: 1420, nAC: 300, nDE: 1000, nFG: 120, bAC: 0.08, bFG: -0.10, vAC: 0.0004, vFG: 0.0009, cAF: 0.0001,
  pAC: 300 / 1420, pFG: 120 / 1420, zone: "iris", ...o });
const G = { AC: grp(300, 4500), DE: grp(1000, 4100), FG: grp(120, 4000), tous: grp(1420, 4150), actualise: true, modele: MOD() };
const contraste = (m, g) => {
  const c = [(g === "AC" ? 1 : 0) - m.pAC, (g === "FG" ? 1 : 0) - m.pFG];
  return { l: c[0] * m.bAC + c[1] * m.bFG, se: Math.sqrt(c[0] ** 2 * m.vAC + c[1] ** 2 * m.vFG + 2 * c[0] * c[1] * m.cAF) };
};
test("estGroupeEtiq", () => {
  assert.equal(estGroupeEtiq("a"), "AC"); assert.equal(estGroupeEtiq("C"), "AC"); assert.equal(estGroupeEtiq(" d "), "DE");
  assert.equal(estGroupeEtiq("G"), "FG"); assert.equal(estGroupeEtiq("H"), null); assert.equal(estGroupeEtiq(""), null); assert.equal(estGroupeEtiq(null), null);
});
test("estAjustementDpe : écart du modèle rapporté à la composition moyenne (pas aux médianes brutes), décision vs D–E", () => {
  const f = estAjustementDpe("F", G, "commune", "c"), cf = contraste(G.modele, "FG");
  assert.equal(f.statut, "ok"); near(f.ratio, Math.exp(cf.l)); near(f.pct, (Math.exp(cf.l) - 1) * 100); near(f.seRel, cf.se, 1e-12);
  near(f.z, 0.10 / Math.sqrt(0.0009), 1e-9); // décision : γ_FG contre son erreur type
  assert.equal(f.nG, 120); assert.equal(f.nRef, 1000); assert.equal(f.nTous, 1420); assert.equal(f.code, "c"); assert.equal(f.zone, "iris");
  assert.match(f.message, /décote/); assert.match(f.message, /surface et quartier IRIS comparables/);
  near(f.pctBrut, (4000 / 4150 - 1) * 100); // écart brut : information seulement, différent de l'écart appliqué
  assert.ok(Math.abs(f.pct - f.pctBrut) > 1);
  const a = estAjustementDpe("b", G), ca = contraste(G.modele, "AC");
  assert.equal(a.statut, "ok"); near(a.ratio, Math.exp(ca.l)); assert.match(a.message, /prime/); assert.equal(a.etiq, "B");
  // Rayon (zone unique) : libellé « à surface comparable ».
  assert.match(estAjustementDpe("F", { ...G, modele: MOD({ zone: "" }) }, "rayon", "r").message, /à surface comparable/);
  // Secteur riche en passoires (p_FG élevé) : la décote appliquée par rapport à l'ensemble est plus faible que γ_FG.
  const riche = estAjustementDpe("G", { ...G, modele: MOD({ pFG: 0.5, pAC: 0.1 }) });
  assert.ok(riche.ratio > Math.exp(-0.10) && riche.ratio < 1);
});
test("estAjustementDpe : D–E ajusté seulement si l'écart à la composition moyenne est significatif", () => {
  const d = estAjustementDpe("E", G); // −p_AC γ_AC − p_FG γ_FG ≈ −0,8 % : non significatif
  assert.equal(d.statut, "reference"); assert.equal(d.ratio, 1); assert.equal(d.pct, 0); assert.ok(d.z < 1.96);
  const m = MOD({ pAC: 0.4, pFG: 0.05, bAC: 0.12, vAC: 0.0001 }), d2 = estAjustementDpe("D", { ...G, modele: m }), c = contraste(m, "DE");
  assert.equal(d2.statut, "ok"); near(d2.ratio, Math.exp(c.l)); near(d2.z, Math.abs(c.l) / c.se, 1e-9); assert.match(d2.message, /décote/);
  for (const e of ["", null, "H", "Z"]) { const x = estAjustementDpe(e, G); assert.equal(x.statut, "absent"); assert.equal(x.ratio, null); assert.match(x.message, /non renseignée/); }
});
test("estAjustementDpe : sans modèle (fichier de commune v3 ou antérieur) ou prix non actualisés : pas d'ajustement", () => {
  const { modele, ...sansModele } = G;
  const c = estAjustementDpe("F", sansModele, "commune", "c");
  assert.equal(c.statut, "absent"); assert.match(c.message, /régénérer/); assert.equal(c.ratio, null);
  near(c.pctBrut, (4000 / 4150 - 1) * 100); // l'écart brut reste affichable
  assert.match(estAjustementDpe("F", sansModele, "rayon", "r").message, /non calculable/);
  assert.equal(estAjustementDpe("E", { ...G, modele: null }, "", "c").statut, "absent");
  const na = estAjustementDpe("F", { ...G, actualise: false });
  assert.equal(na.statut, "absent"); assert.match(na.message, /non actualisés/);
  assert.equal(estAjustementDpe("G", null).statut, "absent");
  assert.equal(estAjustementDpe("G", { DE: grp(100, 4100), tous: grp(100, 4100), modele: MOD() }).statut, "absent"); // groupe absent
});
test("estAjustementDpe : seuil de 20 ventes (groupe du bien et D–E, comptées dans le modèle)", () => {
  assert.equal(EST_VV_MIN, 20);
  const x = estAjustementDpe("G", { ...G, modele: MOD({ nFG: 19 }) });
  assert.equal(x.statut, "absent"); assert.equal(x.ratio, null); assert.match(x.message, /insuffisant/);
  assert.equal(estAjustementDpe("G", { ...G, modele: MOD({ nDE: 19 }) }).statut, "absent");
  assert.equal(estAjustementDpe("G", { ...G, modele: MOD({ nFG: 20, nDE: 20 }) }).statut, "ok");
  assert.match(estAjustementDpe("E", { ...G, modele: MOD({ nDE: 5 }) }).message, /D–E rattachées/);
});
test("estAjustementDpe : signe incohérent = pas d'ajustement (règle des passoires), écart contraire signalé", () => {
  const f = estAjustementDpe("F", { ...G, modele: MOD({ bFG: 0.01 }) }); // F–G ≥ D–E, non significatif
  assert.equal(f.statut, "absent"); assert.match(f.message, /Pas de décote/); assert.equal(f.contraire, false);
  const g = estAjustementDpe("G", { ...G, modele: MOD({ bFG: 0.08 }) }); // F–G nettement > D–E
  assert.equal(g.statut, "absent"); assert.equal(g.contraire, true);
  const a = estAjustementDpe("A", { ...G, modele: MOD({ bAC: -0.05 }) });
  assert.equal(a.statut, "absent"); assert.match(a.message, /Pas de prime/); assert.equal(a.contraire, true);
});
test("estAjustementDpe : écart non significatif, coefficient manquant ou dispersion nulle", () => {
  const x = estAjustementDpe("F", { ...G, modele: MOD({ bFG: -0.02, vFG: 0.0004 }) });
  assert.equal(x.statut, "absent"); assert.match(x.message, /non significatif/); near(x.z, 1, 1e-9);
  assert.match(estAjustementDpe("F", { ...G, modele: MOD({ bFG: null }) }).message, /coefficient manquant/);
  assert.match(estAjustementDpe("F", { ...G, modele: MOD({ vFG: 0 }) }).message, /dispersion nulle/);
  // A–C absent du modèle (aucune vente) : F–G reste ajustable (p_AC = 0)
  assert.equal(estAjustementDpe("F", { ...G, modele: MOD({ nAC: 0, pAC: 0, bAC: null, vAC: null, cAF: 0 }) }).statut, "ok");
});
test("estGroupesCommune / estGroupesRayon : normalisation (tous, actualise, modele)", () => {
  const data = { valeurVerte: { A: { groupes: { AC: { n: 936, medNow: 4538, p25: 4049, p75: 4992 }, DE: { n: 1460, medNow: 4130, p25: 3567, p75: 4691 },
    FG: { n: 109, medNow: 3747, p25: 3344, p75: 4555 }, tous: { n: 2505, medNow: 4290, p25: 3716, p75: 4818 } } } } };
  const g = estGroupesCommune(data, "A");
  assert.deepEqual(g.FG, { n: 109, med: 3747, p25: 3344, p75: 4555 });
  assert.equal(g.tous.n, 2505); assert.equal(g.actualise, true); assert.equal(g.modele, null);
  // Fichier v3 publié (sans modèle) : pas d'ajustement depuis la commune, message de régénération.
  assert.match(estAjustementDpe("G", g, "commune", "c").message, /régénérer/);
  const v4 = { valeurVerte: { A: { ...data.valeurVerte.A, modele: { ...MOD(), bS: -0.1, nZones: 30, nExclus: 4, nAdresses: 900 } } } };
  const g4 = estGroupesCommune(v4, "A");
  assert.deepEqual(Object.keys(g4.modele).sort(), ["bAC", "bFG", "bS", "cAF", "incoherent", "inutilisable", "n", "nAC", "nAdrAC", "nAdrDE", "nAdrFG", "nDE", "nFG", "nZones", "pAC", "pFG", "vAC", "vFG", "zone"]);
  assert.equal(g4.modele.inutilisable, ""); assert.equal(g4.modele.bS, -0.1); assert.equal(g4.modele.nZones, 30);
  assert.equal(estAjustementDpe("G", g4, "commune", "c").statut, "ok");
  assert.equal(estGroupesCommune({ valeurVerte: { A: { ...data.valeurVerte.A, modele: { n: 0 } } } }, "A").modele, null);
  const g2 = estGroupesCommune({ valeurVerte: { A: { actualise: false, groupes: data.valeurVerte.A.groupes } } }, "A");
  assert.equal(g2.actualise, false);
  assert.equal(estGroupesCommune(data, "M"), null);
  assert.equal(estGroupesCommune(null, "A"), null);
  const r = estGroupesRayon({ actualise: true, groupes: { AC: { n: 5, med: 4000, p25: 3800, p75: 4200 }, DE: { n: 30, med: 3900, p25: 3500, p75: 4300 }, FG: { n: 0, med: null },
    tous: { n: 35, med: 3950, p25: 3600, p75: 4250 } }, modele: MOD({ zone: "" }) });
  assert.deepEqual(r.FG, { n: 0, med: null, p25: null, p75: null }); assert.equal(r.tous.n, 35); assert.equal(r.modele.zone, "");
  assert.equal(estGroupesRayon(null), null);
});
test("estChoisirAjustement : rayon retenu seulement s'il est probant, sinon commune (avec motif)", () => {
  const commune = { groupes: G, source: "commune" };
  const rayon = o => ({ groupes: { ...G, modele: MOD({ zone: "", ...o }) }, source: "rayon" });
  // Rayon suffisant mais non significatif : la commune significative l'emporte.
  const a = estChoisirAjustement("F", rayon({ nFG: 25, nDE: 25, bFG: -0.02, vFG: 0.0025 }), commune);
  assert.equal(a.statut, "ok"); assert.equal(a.code, "c"); assert.match(a.motif, /commune.*non significatif/);
  // Rayon significatif : retenu.
  const b = estChoisirAjustement("F", rayon({ bFG: -0.15 }), commune);
  assert.equal(b.code, "r"); assert.equal(b.statut, "ok"); assert.match(b.motif, /rayon/);
  // Rayon significatif de sens contraire : preuve locale, pas d'ajustement même si la commune en a un.
  const c = estChoisirAjustement("F", rayon({ bFG: 0.1 }), commune);
  assert.equal(c.statut, "absent"); assert.equal(c.code, "r"); assert.match(c.motif, /contraire/);
  // Rayon insuffisant : commune.
  const d = estChoisirAjustement("F", rayon({ nFG: 8 }), commune);
  assert.equal(d.code, "c"); assert.equal(d.rayonInsuffisant, true); assert.match(d.motif, /insuffisant/);
  assert.equal(estChoisirAjustement("F", null, commune).rayonInsuffisant, false);
  // Rayon non probant et commune sans modèle (v3) : le motif reprend le message de la commune.
  const { modele, ...sansModele } = G;
  const e = estChoisirAjustement("F", rayon({ nFG: 25, nDE: 25, bFG: -0.02, vFG: 0.0025 }), { groupes: sansModele, source: "commune" });
  assert.equal(e.statut, "absent"); assert.equal(e.code, "r"); assert.match(e.motif, /Commune : .*régénérer/);
  // Ni l'un ni l'autre.
  assert.equal(estChoisirAjustement("F", rayon({ nFG: 8 }), null).statut, "absent");
  assert.equal(estChoisirAjustement("F", null, null).statut, "absent");
  assert.equal(estChoisirAjustement("", rayon({}), commune).statut, "absent");
});
test("estAppliquerAjustement : centre × ratio, fourchette élargie de l'incertitude, bas ≤ centre ≤ haut", () => {
  const c = estCalcul([100, 200, 300, 400, 500].map(m => ({ poids: 1, m2Now: m * 10 })), 50);
  const adj = estAjustementDpe("F", G);
  const x = estAppliquerAjustement(c, adj);
  near(x.valeur, c.valeur * adj.ratio, 1e-6); near(x.m2Med, c.m2Med * adj.ratio, 1e-6);
  // Demi-largeurs en quadrature : √(h² + (1,96 s c)²).
  const cen = c.valeur * adj.ratio, r = 1.96 * adj.seRel * cen;
  near(x.bas, cen - Math.hypot(cen - c.bas * adj.ratio, r), 1e-6); near(x.haut, cen + Math.hypot(c.haut * adj.ratio - cen, r), 1e-6);
  assert.ok(x.bas <= x.valeur && x.valeur <= x.haut && x.m2Bas <= x.m2Med && x.m2Med <= x.m2Haut);
  assert.ok(x.bas < c.bas * adj.ratio && x.haut > c.haut * adj.ratio);
  assert.ok(cen - x.bas < (cen - c.bas * adj.ratio) + r); // plus étroit que la somme linéaire
  const y = estAppliquerAjustement({ valeur: 100, bas: 120, haut: 80, m2Med: 2, m2Bas: 2, m2Haut: 2 }, { statut: "ok", ratio: 0.9, seRel: 0 });
  assert.ok(y.bas <= y.valeur && y.valeur <= y.haut);
  const z = estAppliquerAjustement({ valeur: 100, bas: 10, haut: 200, m2Med: 2, m2Bas: 1, m2Haut: 3 }, { statut: "ok", ratio: 0.5, seRel: 0.6 });
  assert.ok(z.bas >= 0); // borne basse jamais négative
  assert.equal(estAppliquerAjustement(c, estAjustementDpe("E", G)), null); // D–E non significatif
  assert.equal(estAppliquerAjustement(c, estAjustementDpe("F", null)), null);
  assert.equal(estAppliquerAjustement(null, adj), null);
  assert.equal(estAppliquerAjustement(c, { statut: "ok", ratio: NaN }), null);
  assert.equal(estAppliquerAjustement(c, { statut: "ok", ratio: -1 }), null);
  const vide = estAppliquerAjustement(estCalcul([], 50), adj);
  assert.equal(vide.valeur, null); assert.equal(vide.bas, null);
});

// ---- Comparables atypiques et plafond de poids (recommandation A3) ----
test("estPlafonnerPoids : aucune vente au-delà de max(20 %, 2 / n) du total, autres poids inchangés", () => {
  assert.equal(estPartMax(10), 0.2); assert.equal(estPartMax(20), 0.2); assert.equal(estPartMax(8), 0.25); assert.equal(estPartMax(4), 0.5);
  const w = estPlafonnerPoids([10, 1, 1, 1, 1, 1, 1, 1, 1, 1]);
  const S = w.reduce((s, v) => s + v, 0);
  near(Math.max(...w) / S, EST_POIDS_MAX, 1e-12); assert.deepEqual(w.slice(1), Array(9).fill(1));
  // Deux poids lourds : tous deux écrêtés au même niveau.
  const w2 = estPlafonnerPoids([10, 8, 1, 1, 1, 1, 1, 1]), S2 = w2.reduce((s, v) => s + v, 0);
  near(w2[0], w2[1]); near(Math.max(...w2) / S2, 0.25, 1e-12); // 8 poids : 25 %
  assert.deepEqual(estPlafonnerPoids([1, 1, 1, 1, 1, 1]), [1, 1, 1, 1, 1, 1]); // rien à écrêter
  near(Math.max(...estPlafonnerPoids([10, 1, 1, 1])) / 6, 0.5, 1e-12); // 4 poids : 50 % (10 → 3)
  assert.deepEqual(estPlafonnerPoids([1]), [1]); assert.deepEqual(estPlafonnerPoids([3, 1]), [3, 1]); // n × part ≤ 1 : sans effet
  assert.deepEqual(estPlafonnerPoids([]), []);
  assert.deepEqual(estPlafonnerPoids([10, 1, 1, 1, 1], 0.2), [10, 1, 1, 1, 1]); // part explicite, n × part = 1 : sans effet
  // Pas de saut : en ajoutant des ventes de poids faible, la part maximale décroît progressivement, l'ordre des poids est conservé.
  const base = [0.9, 0.3, 0.05, 0.01, 0.002];
  for (let n = 5; n <= 12; n++) {
    const w = [...base, ...Array(n - 5).fill(0.001)], c = estPlafonnerPoids(w);
    for (let j = 1; j < c.length; j++) assert.ok(c[j - 1] >= c[j] - 1e-15, `n = ${n}`);
    near(Math.max(...c) / c.reduce((t, v) => t + v, 0), estPartMax(n), 1e-9);
  }
  // Poids réalistes très inégaux (6 à 12 ventes, 0,002 à 1) : le plafond est toujours respecté (pas d'échec d'arrondi).
  let g = 5; const u = () => { g = (g * 16807) % 2147483647; return g / 2147483647; };
  for (let i = 0; i < 5000; i++) {
    const n = 6 + Math.floor(u() * 7), w = Array.from({ length: n }, () => (u() < 0.3 ? 0.002 + u() * 0.05 : 0.05 + u() * 0.95));
    const c = estPlafonnerPoids(w), S = c.reduce((t, v) => t + v, 0);
    assert.ok(Math.max(...c) / S <= estPartMax(n) + 1e-9, JSON.stringify(w));
    assert.ok(c.every((v, j) => v <= w[j] + 1e-15 && (v === w[j] || Math.abs(v - Math.max(...c)) < 1e-12)));
  }
});
test("estBornesAtypiques : barrières de Tukey sur le log du prix au m², au moins ±15 % autour de la médiane, au moins 8 valeurs", () => {
  const v = [3000, 3100, 3200, 3300, 3400, 3500, 3600, 3700, 625];
  const b = estBornesAtypiques(v), l = x => Math.log(x), q1 = l(3100), q3 = l(3500);
  near(b.q1, 3100, 1e-6); near(b.q3, 3500, 1e-6);
  near(b.bas, Math.exp(q1 - 1.5 * (q3 - q1)), 1e-6); near(b.haut, Math.exp(q3 + 1.5 * (q3 - q1)), 1e-6);
  assert.ok(625 < b.bas && 3700 < b.haut);
  // Échelle log : barrières asymétriques en euros (plus larges vers le haut).
  assert.ok(b.haut - 3300 > 3300 - b.bas);
  // Jeu très homogène : une vente à +3 % n'est pas atypique (demi-largeur minimale de 15 %), une à 9 000 l'est.
  const h = estBornesAtypiques([3000, 3000, 3000, 3000, 3000, 3000, 3100, 9000]);
  assert.ok(h.bas <= 3000 * 0.85 + 1e-9 && h.haut >= 3000 * 1.15 - 1e-9 && h.haut < 9000);
  assert.ok(estBornesAtypiques(Array(10).fill(3000)).haut >= 3450 - 1e-9); // dispersion nulle : marge seule
  assert.equal(estBornesAtypiques([1, 2, 3, 4, 5, 6, 7]), null); // moins de EST_ATYP_MIN
  assert.equal(EST_ATYP_MIN, 8);
  assert.equal(estBornesAtypiques([NaN, null, 1, 2, -5, 0]), null);
});
test("estCalcul : parts du poids retenu (après plafond), somme 1", () => {
  const c = estCalcul([{ id: "a", poids: 10, m2Now: 3000 }, ...[1, 2, 3, 4, 5, 6].map(i => ({ id: "v" + i, poids: 1, m2Now: 3000 + i }))], 50);
  near(c.parts.reduce((t, x) => t + x.part, 0), 1, 1e-12); near(c.parts[0].part, estPartMax(7), 1e-12); assert.equal(c.parts[0].id, "a");
});
test("estAjustementDpe : au moins 10 adresses distinctes dans le groupe du bien et dans D–E ; groupe non identifié = 0", () => {
  const peu = estAjustementDpe("F", { ...G, modele: MOD({ nAdrFG: 3, nAdrDE: 400 }) });
  assert.equal(peu.statut, "absent"); assert.match(peu.message, /trop peu d'immeubles/); assert.match(peu.message, /3 adresses F–G/);
  assert.equal(estAjustementDpe("F", { ...G, modele: MOD({ nAdrFG: 10, nAdrDE: 9 }) }).statut, "absent");
  assert.equal(estAjustementDpe("F", { ...G, modele: MOD({ nAdrFG: 10, nAdrDE: 10 }) }).statut, "ok");
  assert.equal(estAjustementDpe("E", { ...G, modele: MOD({ pAC: 0.4, pFG: 0.05, bAC: 0.12, vAC: 0.0001, nAdrDE: 5 }) }).statut, "absent");
  // A–C présent mais non identifié à zone égale (γ_AC null, p_AC > 0) : F–G reste ajustable, A–C compte pour 0.
  const m = MOD({ bAC: null, vAC: null }), f = estAjustementDpe("F", { ...G, modele: m });
  assert.equal(f.statut, "ok"); near(f.ratio, Math.exp((1 - m.pFG) * m.bFG));
  assert.equal(estAjustementDpe("B", { ...G, modele: m }).statut, "absent");
});
test("estMoteur : vente atypique (625 €/m²) signalée, écartée du calcul, recochable ; poids plafonné", () => {
  const v = (id, m2, dist = 100) => ({ id, dist, surface: 60, date: "2026-06-01", pieces: 3, m2, m2Now: m2 });
  const ventes = [v("x", 625, 0), ...[3000, 3100, 3200, 3300, 3400, 3500, 3600, 3700, 3800].map((m, i) => v("v" + i, m, 280))]; // « x » au pied du bien : un tiers du poids total
  const m = estMoteur(ventes, cible, { aujourdHui: NOW });
  assert.equal(m.comps[0].id, "x"); // la plus proche : le plus gros poids
  assert.equal(m.comps.find(s => s.id === "x").atypique, true); assert.equal(m.comps.filter(s => s.atypique).length, 1);
  assert.equal(m.calc.atypiques, 1); assert.equal(m.calc.n, 9); assert.ok(m.calc.m2Bas > 3000);
  assert.ok(m.calc.avertissements.some(a => /atypique/.test(a) && /écartée/.test(a)));
  // Recochée à la main (incl) : reprise, mais son poids est plafonné à 20 %.
  const r = estMoteur(ventes, cible, { aujourdHui: NOW, incl: ["x"] });
  assert.equal(r.calc.n, 10); assert.equal(r.calc.atypiques, 0); assert.equal(r.calc.plafonnes, 1);
  assert.ok(r.calc.avertissements.some(a => /plafonné/.test(a)));
  assert.ok(r.calc.m2Med > 3000); // une seule vente ne détermine plus la médiane
  // Décochée (excl) : ni retenue ni comptée comme atypique écartée.
  assert.equal(estMoteur(ventes, cible, { aujourdHui: NOW, excl: ["x"], incl: ["x"] }).calc.n, 9);
  assert.equal(estMoteur(ventes, cible, { aujourdHui: NOW, excl: new Set(["x"]) }).calc.atypiques, 0);
  // Bornes calculées sur toutes les ventes pondérées : décocher une vente ne déplace pas les barrières.
  assert.deepEqual(estMoteur(ventes, cible, { aujourdHui: NOW, excl: ["v8"] }).bornes, m.bornes);
});

test("tableau d'Estimer : ventes atypiques au-delà des 40 premières lignes ajoutées (recochables) ; motif d'exclusion distinct", () => {
  const { estLignesAffichees, estMotifEcart } = require("../js/estimer.js");
  const comps = Array.from({ length: 50 }, (_, i) => ({ id: "s" + i, atypique: i === 3 || i === 45 || i === 47 }));
  const l = estLignesAffichees(comps);
  assert.equal(l.length, 42);
  assert.deepEqual(l.slice(40).map(s => s.id), ["s45", "s47"]);
  assert.deepEqual(estLignesAffichees(comps.slice(0, 10)).map(s => s.id), comps.slice(0, 10).map(s => s.id));
  assert.deepEqual(estLignesAffichees(null), []);
  // au plus 20 atypiques lointaines (les plus fort poids), pour borner le tableau
  const beaucoup = Array.from({ length: 300 }, (_, i) => ({ id: "b" + i, atypique: i >= 40 && i % 3 === 0 }));
  const lb = estLignesAffichees(beaucoup);
  assert.equal(lb.length, 60); assert.equal(lb[40].id, "b42"); assert.ok(lb.slice(40).every(s => s.atypique));
  const excl = new Set(["s1", "s3"]), incl = new Set(["s45"]);
  assert.equal(estMotifEcart(comps[1], excl, incl), "décochée");
  assert.equal(estMotifEcart(comps[3], excl, incl), "décochée"); // atypique et décochée : choix de l'utilisateur
  assert.equal(estMotifEcart(comps[47], excl, incl), "atypique");
  assert.equal(estMotifEcart(comps[45], excl, incl), ""); // atypique recochée
  assert.equal(estMotifEcart(comps[0], excl, incl), "");
});
