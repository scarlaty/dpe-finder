const test = require("node:test");
const assert = require("node:assert/strict");
const { estParseQuery, estBuildHash, estPoids, estQuantilePondere, estCalcul, estLienInvestir, estEnTeteHtml, estDepartement } = require("../js/estimer.js");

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
  const p = { adresse: "12 Rue de la République 69002 Lyon", lat: 45.76511, lon: 4.835769, insee: "69382", type: "M", surf: 62.5, pieces: 3, R: 500, excl: ["2023-1", "2024-9"] };
  const h = estBuildHash(p);
  assert.ok(h.startsWith("#/estimer?"));
  assert.deepEqual(estParseQuery(h.slice("#/estimer?".length)), p);
  assert.deepEqual(estParseQuery(""), { adresse: "", lat: null, lon: null, insee: "", type: "A", surf: null, pieces: null, R: 300, excl: [] });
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
