const test = require("node:test");
const assert = require("node:assert/strict");
const { estParseQuery, estBuildHash, estPoids, estQuantilePondere, estCalcul, estLienInvestir, estEnTeteHtml, estDepartement,
  estLirePrix, estMoteur, estGroupeEtiq, estGroupesCommune, estGroupesRayon, estAjustementDpe, estChoisirAjustement, estAppliquerAjustement,
  estErreurType, EST_VV_MIN } = require("../js/estimer.js");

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
  const c = estCalcul([{ poids: 10, m2Now: 3000 }, { poids: 1, m2Now: 3200 }, { poids: 1, m2Now: 3100 }, { poids: 1, m2Now: 2900 }, { poids: 1, m2Now: 3000 }], 40);
  assert.equal(c.n, 5);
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
  const p = { adresse: "12 Rue de la République 69002 Lyon", lat: 45.76511, lon: 4.835769, insee: "69382", type: "M", surf: 62.5, pieces: 3, R: 500, excl: ["2023-1", "2024-9"],
    etiq: "F", prix: 245000, adj: false, vv: "r" };
  const h = estBuildHash(p);
  assert.ok(h.startsWith("#/estimer?"));
  assert.deepEqual(estParseQuery(h.slice("#/estimer?".length)), p);
  assert.deepEqual(estParseQuery(""), { adresse: "", lat: null, lon: null, insee: "", type: "A", surf: null, pieces: null, R: 300, excl: [],
    etiq: "", prix: null, adj: true, vv: "" });
  assert.equal(estParseQuery("vv=c").vv, "c"); assert.equal(estParseQuery("vv=x").vv, "");
});
test("estParseQuery : valeurs invalides rejetées, virgule décimale, doublons", () => {
  const p = estParseQuery("lat=abc&lon=4&insee=xx&type=Z&surf=-3&pieces=2.5&R=777&excl=a,,b,a");
  assert.equal(p.lat, null); assert.equal(p.lon, null); assert.equal(p.insee, "");
  assert.equal(p.type, "A"); assert.equal(p.surf, null); assert.equal(p.pieces, null); assert.equal(p.R, 300);
  assert.deepEqual(p.excl, ["a", "b"]);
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
  assert.deepEqual(m.calc, estCalcul(m.comps, 60));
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

/// ---- Ajustement DPE ----
// Groupes fabriqués : n, médiane, écart interquartile.
const grp = (n, med, iqr = 1000) => ({ n, med, p25: med - iqr / 2, p75: med + iqr / 2 });
const G = { AC: grp(300, 4500), DE: grp(1000, 4100), FG: grp(120, 3700), tous: grp(1420, 4150), actualise: true };
test("estGroupeEtiq", () => {
  assert.equal(estGroupeEtiq("a"), "AC"); assert.equal(estGroupeEtiq("C"), "AC"); assert.equal(estGroupeEtiq(" d "), "DE");
  assert.equal(estGroupeEtiq("G"), "FG"); assert.equal(estGroupeEtiq("H"), null); assert.equal(estGroupeEtiq(""), null); assert.equal(estGroupeEtiq(null), null);
});
test("estAjustementDpe : ratio rapporté à l'ensemble des ventes (pas de double comptage), décision vs D–E", () => {
  const f = estAjustementDpe("F", G, "commune", "c");
  assert.equal(f.statut, "ok"); near(f.ratio, 3700 / 4150); near(f.pct, (3700 / 4150 - 1) * 100);
  // Décision F–G contre D–E (groupes disjoints) : z sans correction ; erreur type du ratio corrigée de l'inclusion de F–G dans l'ensemble.
  near(f.z, 400 / Math.hypot(estErreurType(G.FG).se, estErreurType(G.DE).se), 1e-9);
  const pF = 120 / 1420;
  near(f.seRel, Math.hypot(estErreurType(G.FG).se / 3700, estErreurType(G.tous).se / 4150) * Math.sqrt((1 - pF) / (1 + pF)), 1e-12);
  assert.equal(f.nG, 120); assert.equal(f.nRef, 1000); assert.equal(f.nTous, 1420); assert.ok(f.z >= 1.96); assert.match(f.message, /décote/);
  assert.equal(f.code, "c"); assert.ok(f.seRel > 0 && f.seRel < 0.1);
  const a = estAjustementDpe("b", G);
  assert.equal(a.statut, "ok"); near(a.ratio, 4500 / 4150); assert.match(a.message, /prime/); assert.equal(a.etiq, "B");
  // Quartier riche en passoires : l'ensemble (4 000) est sous D–E (4 100) ; la décote appliquée est plus faible qu'avec D–E.
  assert.ok(estAjustementDpe("G", { ...G, tous: grp(1420, 4000) }).ratio > 3700 / 4100);
});
test("estAjustementDpe : D–E ajusté seulement si l'écart à l'ensemble est significatif", () => {
  const d = estAjustementDpe("E", { ...G, DE: grp(1000, 4140) }); // 4 140 vs 4 150 : non significatif
  assert.equal(d.statut, "reference"); assert.equal(d.ratio, 1); assert.equal(d.pct, 0);
  // Groupe inclus dans l'ensemble (p = 1000 / 1420) : erreur type corrigée de √((1 − p) / (1 + p)), écart de 50 €/m² significatif.
  const d3 = estAjustementDpe("E", G);
  const p = 1000 / 1420, f = Math.sqrt((1 - p) / (1 + p));
  near(d3.z, 50 / (Math.hypot(estErreurType(G.DE).se, estErreurType(G.tous).se) * f), 1e-9);
  assert.equal(d3.statut, "ok");
  const d2 = estAjustementDpe("D", { ...G, tous: grp(3000, 4400, 800) });
  assert.equal(d2.statut, "ok"); near(d2.ratio, 4100 / 4400); assert.match(d2.message, /décote/);
  for (const e of ["", null, "H", "Z"]) { const x = estAjustementDpe(e, G); assert.equal(x.statut, "absent"); assert.equal(x.ratio, null); assert.match(x.message, /non renseignée/); }
});
test("estAjustementDpe : groupe « tous » absent (commune à régénérer) ou prix non actualisés", () => {
  const { tous, ...sansTous } = G;
  const c = estAjustementDpe("F", sansTous, "commune", "c");
  assert.equal(c.statut, "absent"); assert.match(c.message, /régénérer/);
  // « tous » présent mais sans médiane (moins de 5 ventes) : échantillon insuffisant, pas « à régénérer ».
  const peu = estAjustementDpe("F", { ...G, tous: { n: 3, med: null, p25: null, p75: null } }, "commune", "c");
  assert.equal(peu.statut, "absent"); assert.match(peu.message, /insuffisant/); assert.doesNotMatch(peu.message, /régénérer/);
  // Quartiles de l'ensemble manquants : pas d'ajustement (incertitude non calculable), plus d'ignorance silencieuse.
  const sansQ = estAjustementDpe("F", { ...G, tous: { n: 1420, med: 4150, p25: null, p75: null } });
  assert.equal(sansQ.statut, "absent"); assert.match(sansQ.message, /Quartiles de l'ensemble/);
  assert.match(estAjustementDpe("F", { ...G, tous: null }, "rayon", "r").message, /ensemble des ventes/);
  assert.equal(estAjustementDpe("E", sansTous, "", "c").statut, "absent");
  const na = estAjustementDpe("F", { ...G, actualise: false });
  assert.equal(na.statut, "absent"); assert.match(na.message, /non actualisés/);
});
test("estAjustementDpe : seuil de 20 ventes par groupe", () => {
  assert.equal(EST_VV_MIN, 20);
  const x = estAjustementDpe("G", { ...G, FG: grp(19, 3000) });
  assert.equal(x.statut, "absent"); assert.equal(x.ratio, null); assert.match(x.message, /insuffisant/);
  assert.equal(estAjustementDpe("G", { ...G, DE: grp(19, 4100) }).statut, "absent");
  assert.equal(estAjustementDpe("G", { ...G, FG: grp(20, 3000, 600), DE: grp(20, 4100, 600) }).statut, "ok");
  assert.equal(estAjustementDpe("G", { DE: grp(100, 4100), tous: grp(100, 4100) }).statut, "absent"); // groupe manquant
  assert.equal(estAjustementDpe("G", null).statut, "absent");
});
test("estAjustementDpe : signe incohérent = pas d'ajustement (règle des passoires), écart contraire signalé", () => {
  const f = estAjustementDpe("F", { ...G, FG: grp(200, 4100) }); // F–G = D–E
  assert.equal(f.statut, "absent"); assert.match(f.message, /Pas de décote/); assert.equal(f.contraire, false);
  const g = estAjustementDpe("G", { ...G, FG: grp(200, 4500) }); // F–G nettement > D–E
  assert.equal(g.statut, "absent"); assert.equal(g.contraire, true);
  const a = estAjustementDpe("A", { ...G, AC: grp(200, 3900) });
  assert.equal(a.statut, "absent"); assert.match(a.message, /Pas de prime/);
  // Décote vs D–E mais groupe au-dessus de l'ensemble (ensemble très bas) : incohérent, pas d'ajustement.
  assert.equal(estAjustementDpe("F", { ...G, tous: grp(1420, 3500) }).statut, "absent");
});
test("estAjustementDpe : écart non significatif, quartiles manquants ou dispersion nulle", () => {
  const x = estAjustementDpe("F", { ...G, FG: grp(25, 4000, 1500), DE: grp(25, 4100, 1500) });
  assert.equal(x.statut, "absent"); assert.match(x.message, /non significatif/); assert.ok(x.z < 1.96);
  const sansQ = estAjustementDpe("F", { ...G, FG: { n: 200, med: 3000, p25: null, p75: null } });
  assert.equal(sansQ.statut, "absent"); assert.match(sansQ.message, /quartiles manquants/);
  const nulle = estAjustementDpe("F", { ...G, FG: { n: 200, med: 3000, p25: 3000, p75: 3000 } });
  assert.equal(nulle.statut, "absent"); assert.match(nulle.message, /dispersion nulle/);
});
test("estAjustementDpe : médianes nulles, négatives ou NaN", () => {
  for (const med of [0, -1, NaN, null]) assert.equal(estAjustementDpe("F", { ...G, FG: grp(100, med) }).statut, "absent", String(med));
  assert.equal(estAjustementDpe("F", { ...G, DE: grp(100, 0) }).statut, "absent");
  assert.equal(estAjustementDpe("F", { ...G, tous: grp(100, 0) }).statut, "absent");
});
test("estGroupesCommune / estGroupesRayon : normalisation (tous, actualise)", () => {
  const data = { valeurVerte: { A: { groupes: { AC: { n: 936, medNow: 4538, p25: 4049, p75: 4992 }, DE: { n: 1460, medNow: 4130, p25: 3567, p75: 4691 },
    FG: { n: 109, medNow: 3747, p25: 3344, p75: 4555 } } } } };
  const g = estGroupesCommune(data, "A");
  assert.deepEqual(g.FG, { n: 109, med: 3747, p25: 3344, p75: 4555 });
  assert.equal(g.tous, null); assert.equal(g.actualise, true);
  // Fichier actuel de Lyon 3e (sans « tous ») : pas d'ajustement, message de régénération.
  assert.match(estAjustementDpe("G", g, "commune", "c").message, /régénérer/);
  const g2 = estGroupesCommune({ valeurVerte: { A: { actualise: false, groupes: { ...data.valeurVerte.A.groupes, tous: { n: 2505, medNow: 4200, p25: 3700, p75: 4800 } } } } }, "A");
  assert.deepEqual(g2.tous, { n: 2505, med: 4200, p25: 3700, p75: 4800 }); assert.equal(g2.actualise, false);
  assert.equal(estGroupesCommune(data, "M"), null);
  assert.equal(estGroupesCommune(null, "A"), null);
  const r = estGroupesRayon({ actualise: true, groupes: { AC: { n: 5, med: 4000, p25: 3800, p75: 4200 }, DE: { n: 30, med: 3900, p25: 3500, p75: 4300 }, FG: { n: 0, med: null },
    tous: { n: 35, med: 3950, p25: 3600, p75: 4250 } } });
  assert.deepEqual(r.FG, { n: 0, med: null, p25: null, p75: null }); assert.equal(r.tous.n, 35);
  assert.equal(estGroupesRayon(null), null);
});
test("estChoisirAjustement : rayon retenu seulement s'il est probant, sinon commune (avec motif)", () => {
  const commune = { groupes: G, source: "commune" };
  // Rayon suffisant mais non significatif : la commune significative l'emporte.
  const rayonNs = { groupes: { ...G, FG: grp(25, 4000, 1500), DE: grp(25, 4100, 1500), tous: grp(80, 4080, 1500) }, source: "rayon" };
  const a = estChoisirAjustement("F", rayonNs, commune);
  assert.equal(a.statut, "ok"); assert.equal(a.code, "c"); assert.match(a.motif, /commune.*non significatif/);
  // Rayon significatif : retenu.
  const rayonOk = { groupes: { ...G, FG: grp(60, 3400, 600), DE: grp(200, 4100, 600), tous: grp(400, 4000, 600) }, source: "rayon" };
  const b = estChoisirAjustement("F", rayonOk, commune);
  assert.equal(b.code, "r"); near(b.ratio, 3400 / 4000); assert.match(b.motif, /rayon/);
  // Rayon significatif de sens contraire : preuve locale, pas d'ajustement même si la commune en a un.
  const rayonContraire = { groupes: { ...G, FG: grp(60, 4800, 600), DE: grp(200, 4100, 600), tous: grp(400, 4200, 600) }, source: "rayon" };
  const c = estChoisirAjustement("F", rayonContraire, commune);
  assert.equal(c.statut, "absent"); assert.equal(c.code, "r"); assert.match(c.motif, /contraire/);
  // Rayon insuffisant : commune.
  const d = estChoisirAjustement("F", { groupes: { ...G, FG: grp(8, 3000) }, source: "rayon" }, commune);
  assert.equal(d.code, "c"); assert.equal(d.rayonInsuffisant, true); assert.match(d.motif, /insuffisant/);
  assert.equal(estChoisirAjustement("F", null, commune).rayonInsuffisant, false);
  // Rayon non probant et commune sans « tous » : le motif reprend le message de la commune.
  const { tous, ...sansTous } = G;
  const e = estChoisirAjustement("F", rayonNs, { groupes: sansTous, source: "commune" });
  assert.equal(e.statut, "absent"); assert.equal(e.code, "r"); assert.match(e.motif, /Commune : .*régénérer/);
  // Ni l'un ni l'autre.
  assert.equal(estChoisirAjustement("F", rayonNs, null).statut, "absent");
  assert.equal(estChoisirAjustement("F", null, null).statut, "absent");
  assert.equal(estChoisirAjustement("", rayonOk, commune).statut, "absent");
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
  assert.equal(estAppliquerAjustement(c, estAjustementDpe("E", { ...G, DE: grp(1000, 4140) })), null); // D–E non significatif
  assert.equal(estAppliquerAjustement(c, estAjustementDpe("F", null)), null);
  assert.equal(estAppliquerAjustement(null, adj), null);
  assert.equal(estAppliquerAjustement(c, { statut: "ok", ratio: NaN }), null);
  assert.equal(estAppliquerAjustement(c, { statut: "ok", ratio: -1 }), null);
  const vide = estAppliquerAjustement(estCalcul([], 50), adj);
  assert.equal(vide.valeur, null); assert.equal(vide.bas, null);
});
