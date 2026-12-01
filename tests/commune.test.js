const test = require("node:test");
const assert = require("node:assert/strict");
const C = require("../js/commune.js");
const D = require("./fixtures/commune-69383.json");

const FEATURES = ["000AB", "000AC", "000AD", "000AE", "000AH", "000AK", "000AL", "000AM"].map(k => ({
  type: "Feature", geometry: null, properties: { id: "69383" + k, commune: "69383", prefixe: k.slice(0, 3), code: k.slice(3) },
}));

test("comDepartement et comDataPath : métropole, Corse, outre-mer, invalide", () => {
  assert.equal(C.comDepartement("69383"), "69");
  assert.equal(C.comDepartement("2A004"), "2A");
  assert.equal(C.comDepartement("97411"), "974");
  assert.equal(C.comDataPath("69383"), "data/communes/69/69383.json");
  assert.equal(C.comDataPath("2b033"), "data/communes/2B/2B033.json");
  assert.equal(C.comDataPath("97411"), "data/communes/974/97411.json");
  assert.equal(C.comDataPath("../x"), "");
  assert.equal(C.comDataPath(""), "");
});

test("comParseQuery / comBuildQuery / comHash : aller-retour et valeurs invalides", () => {
  assert.deepEqual(C.comParseQuery("insee=69383&type=m"), { insee: "69383", type: "M" });
  assert.deepEqual(C.comParseQuery("?insee=abc&type=Z"), { insee: "", type: "A" });
  assert.deepEqual(C.comParseQuery(""), { insee: "", type: "A" });
  assert.equal(C.comBuildQuery({ insee: "69383", type: "M" }), "insee=69383&type=M");
  assert.equal(C.comBuildQuery({ insee: "", type: "M" }), "type=M");
  assert.equal(C.comBuildQuery({ insee: "", type: "A" }), "");
  assert.equal(C.comBuildQuery({ insee: "69123", type: "M" }), "insee=69123&type=M");
  assert.equal(C.comHash({ insee: "2A004", type: "A" }), "#/commune?insee=2A004&type=A");
  assert.equal(C.comHash({}), "#/commune");
  const s = C.comParseQuery(C.comHash({ insee: "69383", type: "M" }).split("?")[1]);
  assert.deepEqual(s, { insee: "69383", type: "M" });
});

test("comIsArrondissement", () => {
  for (const c of ["75101", "75120", "69381", "69389", "13201", "13216"]) assert.ok(C.comIsArrondissement(c), c);
  for (const c of ["75056", "69123", "69390", "13217", "75121", "33063"]) assert.ok(!C.comIsArrondissement(c), c);
});

test("comQuantile et comClassBreaks : 5 classes par quantiles", () => {
  assert.equal(C.comQuantile([1, 2, 3, 4], 0.5), 2.5);
  assert.equal(C.comQuantile([], 0.5), null);
  const v = Array.from({ length: 10 }, (_, i) => (i + 1) * 100);
  const b = C.comClassBreaks(v, 5);
  assert.equal(b.length, 4);
  assert.deepEqual(b.map(x => Math.round(x)), [280, 460, 640, 820]);
  const counts = [0, 0, 0, 0, 0];
  for (const x of v) counts[C.comClassOf(x, b)]++;
  assert.deepEqual(counts, [2, 2, 2, 2, 2]);
  assert.equal(C.comClassOf(null, b), -1);
  assert.equal(C.comClassBreaks([], 5).length, 0);
  assert.equal(C.comClassBreaks([100, 200], 5).length, 1); // moins de valeurs que de classes
});

test("comClassBreaks : seuils confondus dédoublonnés", () => {
  const b = C.comClassBreaks([5000, 5000, 5000, 5000, 5000, 5000, 5000, 5000, 5000, 4000], 5);
  assert.deepEqual(b, [...new Set(b)]);
  const leg = C.comLegend([5000, 5000, 5000, 5000, 5000, 5000, 5000, 5000, 5000, 4000], b);
  assert.ok(leg.every(c => c.n > 0 || c.lo !== c.hi));
});

test("comZone : zoneM pour les maisons si présente", () => {
  const d = { indice: { zone: "Z", zoneM: "ZM" } };
  assert.equal(C.comZone(d, "M"), "ZM"); assert.equal(C.comZone(d, "A"), "Z");
  assert.equal(C.comZone({ indice: { zone: "Z" } }, "M"), "Z"); assert.equal(C.comZone({}, "A"), "");
});

test("comLegend et comColorFor", () => {
  const v = [100, 200, 300, 400, 500];
  const b = C.comClassBreaks(v, 5);
  const leg = C.comLegend(v, b);
  assert.equal(leg.length, 5);
  assert.equal(leg[0].lo, 100); assert.equal(leg[4].hi, 500);
  assert.equal(leg.reduce((a, c) => a + c.n, 0), 5);
  assert.equal(C.comColorFor(0, 5), C.COM_COULEURS[0]);
  assert.equal(C.comColorFor(4, 5), C.COM_COULEURS[4]);
  assert.equal(C.comColorFor(-1, 5), C.COM_GRIS);
  assert.ok(C.COM_COULEURS.includes(C.comColorFor(1, 2)));
});

test("comNiceScale : bornes englobantes et graduations régulières", () => {
  const s = C.comNiceScale(4123, 4876, 4);
  assert.ok(s.min <= 4123 && s.max >= 4876);
  assert.ok(s.ticks.length >= 2);
  const d = s.ticks[1] - s.ticks[0];
  s.ticks.forEach((t, i) => i && assert.ok(Math.abs(t - s.ticks[i - 1] - d) < 1e-6));
  const z = C.comNiceScale(5, 5);
  assert.ok(z.min < 5 && z.max > 5);
  assert.equal(C.comNiceScale(NaN, 3), null);
  assert.equal(C.comNiceScale(0, 1234, 2).min, 0);
});

test("comLinePath : points null interrompent la courbe", () => {
  assert.equal(C.comLinePath([{ x: 0, y: 10 }, { x: 5, y: 20 }, { x: 10, y: null }, { x: 15, y: 30 }, { x: 20, y: 40 }]), "M0 10L5 20M15 30L20 40");
  assert.equal(C.comLinePath([{ x: 1, y: null }]), "");
  assert.equal(C.comLinePath([{ x: 1, y: NaN }, { x: 2, y: 3 }]), "M2 3");
  assert.equal(C.comLinePath([]), "");
});

test("comEvolutionModel sur la fixture : points masqués sous 5 ventes, bornes dans le cadre", () => {
  const tr = D.types.A.trimestres;
  const m = C.comEvolutionModel(tr, { width: 640, height: 320 });
  assert.equal(m.points.length, 20);
  tr.forEach((t, i) => assert.equal(m.points[i].y === null, t.n < 5, t.q));
  assert.ok(tr.filter(t => t.n < 5).length >= 2);
  for (const p of m.points) if (p.y != null) {
    assert.ok(p.y >= m.top - 1e-6 && p.y <= m.top + m.ph + 1e-6, "y dans le panneau des prix");
    assert.ok(p.x > m.left && p.x < m.width - m.right);
  }
  assert.ok(m.yScale.min <= Math.min(...tr.filter(t => t.med).map(t => t.med)));
  assert.ok(m.yScale.max >= Math.max(...tr.filter(t => t.med).map(t => t.med)));
  assert.ok(m.path.startsWith("M") && m.path.indexOf("M", 1) > 0); // au moins deux segments (trous)
  for (const b of m.bars) { assert.ok(b.h >= 0 && b.y + b.h <= m.vTop + m.vh + 1e-6); assert.ok(b.x >= m.left - 1e-6); }
  assert.deepEqual(m.xLabels.map(l => l.label), ["2021", "2022", "2023", "2024", "2025"]);
});

test("comEvolutionModel : aucun trimestre exploitable ou liste vide", () => {
  const m = C.comEvolutionModel(D.types.M.trimestres);
  assert.equal(m.path, ""); assert.equal(m.yScale, null); assert.deepEqual(m.yTicks, []);
  const e = C.comEvolutionModel([]);
  assert.equal(e.points.length, 0); assert.equal(e.path, "");
});

test("comEvolutionSvg et comBarsSvg : titre, description, pas de NaN", () => {
  const svg = C.comEvolutionSvg(C.comEvolutionModel(D.types.A.trimestres));
  assert.match(svg, /<svg[^>]+role="img"[^>]+aria-labelledby="comEvoT comEvoD"/);
  assert.match(svg, /<title id="comEvoT">/); assert.match(svg, /<desc id="comEvoD">/);
  assert.ok(!/NaN|undefined|Infinity/.test(svg));
  const vals = ["AC", "DE", "FG"].map(k => D.valeurVerte.A.groupes[k].medNow);
  const bm = C.comBarsModel(vals);
  const bs = C.comBarsSvg(bm, ["A–C", "D–E", "F–G"], ["#1", "#2", "#3"]);
  assert.ok(!/NaN|undefined|Infinity/.test(bs)); assert.match(bs, /role="img"/);
  assert.equal(bm.bars.filter(Boolean).length, 3);
  assert.equal(C.comBarsModel([null, null]).bars.filter(Boolean).length, 0);
});

test("comSortRues : tri par prix / ventes / nom, nulls en fin, entrée intacte", () => {
  const r = D.types.A.rues, copie = JSON.stringify(r);
  assert.deepEqual(C.comSortRues(r, "n", "desc").map(x => x.n), [120, 85, 60, 60, 45, 12]);
  assert.deepEqual(C.comSortRues(r, "med", "desc").map(x => x.med), [4900, 4700, 4600, 4500, 4200, null]);
  assert.deepEqual(C.comSortRues(r, "med", "asc").map(x => x.med), [4200, 4500, 4600, 4700, 4900, null]);
  assert.equal(C.comSortRues(r, "n", "desc")[2].voie, "RUE DE BONNEL"); // égalité : ordre d'origine
  assert.equal(C.comSortRues(r, "voie", "asc")[0].voie, "AVENUE MAURICE BERTEAUX");
  assert.deepEqual(C.comSortRues(r, "zzz", "desc"), C.comSortRues(r, "n", "desc"));
  assert.equal(JSON.stringify(r), copie);
  assert.deepEqual(C.comSortRues(null), []);
});

test("comFeatureKey et comJoinSections : jointure préfixe + code", () => {
  assert.equal(C.comFeatureKey(FEATURES[0]), "000AB");
  assert.equal(C.comFeatureKey({ properties: { id: "69383000AC" } }), "000AC");
  assert.equal(C.comFeatureKey({}), "");
  // section à une lettre : id = insee + « 000 » + « A » → clé « 0000A » (comme DVF)
  assert.equal(C.comFeatureKey({ properties: { id: "690010000A", prefixe: "000", code: "A" } }), "0000A");
  assert.equal(C.comFeatureKey({ properties: { prefixe: "000", code: "A" } }), "0000A");
  assert.equal(C.comFeatureKey({ properties: { prefixe: "0", code: "AB" } }), "000AB");
  const j1 = C.comJoinSections([{ s: "0000A", A: { n: 12, med: 3000 } }], [{ properties: { id: "690010000A", prefixe: "000", code: "A" } }], "A");
  assert.ok(j1.items[0].ok && j1.orphelines.length === 0);
  const j = C.comJoinSections(D.sections, FEATURES, "A");
  assert.equal(j.items.length, 8);
  const by = k => j.items.find(i => i.key === k);
  assert.ok(by("000AB").ok && by("000AB").med === 4600);
  assert.ok(!by("000AK").ok && by("000AK").n === 3 && by("000AK").med === null); // < 5 ventes
  assert.ok(!by("000AM").ok && by("000AM").n === 0);                             // contour sans vente
  assert.deepEqual(j.orphelines, ["000ZZ"]);                                       // vente sans contour
  assert.deepEqual([...j.values].sort((a, b) => a - b), [3900, 4200, 4400, 4500, 4600, 5000]);
  const m = C.comJoinSections(D.sections, FEATURES, "M");
  assert.deepEqual(m.values, [5200]);
  assert.equal(C.comJoinSections(null, null, "A").items.length, 0);
});

test("comEcart : seuil de 20 ventes dans les deux groupes", () => {
  const g = D.valeurVerte.A.groupes;
  assert.ok(Math.abs(C.comEcart(g.AC, g.DE) - (4700 / 4450 - 1) * 100) < 1e-9);
  assert.ok(C.comEcart(g.FG, g.DE) < 0);
  assert.equal(C.comEcart({ n: 19, medNow: 5000 }, g.DE), null);
  assert.equal(C.comEcart(g.AC, { n: 19, medNow: 4000 }), null);
  assert.equal(C.comEcart({ n: 20, medNow: 5000 }, { n: 20, medNow: 4000 }), 25);
  assert.equal(C.comEcart({ n: 50, medNow: null }, g.DE), null);
  assert.equal(C.comEcart(null, g.DE), null);
});

test("comValeurVerteRows : lignes, taux de rapprochement, type absent", () => {
  const v = C.comValeurVerteRows(D.valeurVerte.A);
  assert.deepEqual(v.rows.map(r => r.k), ["AC", "DE", "FG"]);
  assert.equal(v.rows[1].ecart, null);                       // référence
  assert.ok(v.rows[0].ecart > 0 && v.rows[2].ecart < 0);
  assert.ok(Math.abs(v.taux - 2500 / 6096 * 100) < 1e-9);
  assert.equal(C.comValeurVerteRows(D.valeurVerte.M), null);
  const peu = C.comValeurVerteRows({ nVentes: 100, nRattachees: 30, groupes: { AC: { n: 5, medNow: null }, DE: { n: 20, medNow: 4000 }, FG: { n: 5, medNow: null } } });
  assert.equal(peu.rows[0].ecart, null); assert.equal(peu.rows[2].ecart, null);
});

test("formats : comFmtQ, comPctSigne, comEsc, comAnneesPeriode", () => {
  assert.equal(C.comFmtQ("2021-Q3"), "T3 2021");
  assert.equal(C.comFmtQ("x"), "x");
  assert.equal(C.comPctSigne(5.26).replace(/\s/g, ""), "+5,3%");
  assert.ok(C.comPctSigne(-3).startsWith("−"));
  assert.equal(C.comPctSigne(null), "–");
  assert.equal(C.comEsc('<a href="x">&'), "&lt;a href=&quot;x&quot;&gt;&amp;");
  assert.equal(C.comAnneesPeriode(D.periode), "2021 à 2025");
  assert.equal(C.comFmtDate("2026-11-30"), "30/11/2026");
});

test("comEvolutionTable et comRuesTable : échappement, tri annoncé, 30 rues au plus", () => {
  const t = C.comEvolutionTable(D.types.A.trimestres);
  assert.equal((t.match(/<tr>/g) || []).length, 21);
  assert.match(t, /moins de 5 ventes/);
  const piege = [{ voie: "<img src=x onerror=1>", n: 9, med: 1000 }];
  assert.ok(!C.comRuesTable(piege).includes("<img"));
  const h = C.comRuesTable(D.types.A.rues, "med", "asc");
  assert.match(h, /aria-sort="ascending"[^>]*><button[^>]*data-sort="med"/);
  assert.match(h, /aria-sort="none"[^>]*><button[^>]*data-sort="n"/);
  const beaucoup = Array.from({ length: 40 }, (_, i) => ({ voie: "R" + i, n: 100 - i, med: 3000 }));
  assert.equal((C.comRuesTable(beaucoup).match(/<tr>/g) || []).length, 31); // 30 rues + l'en-tête
});

test("comLiensHash : Estimer, Investir, Prospection", () => {
  const l = C.comLiensHash("69383", "M", ["69003"]);
  assert.equal(l.estimer, "#/estimer");
  assert.equal(l.investir, "#/investir?insee=69383&type=M");
  assert.equal(l.prospection, "#/prospection?loc=69003");
  assert.equal(C.comLiensHash("13201", "A", ["13001", "13002"]).prospection, "#/prospection?loc=13001,13002");
  assert.equal(C.comLiensHash("13201", "A", null).prospection, "#/prospection");
});

test("la fixture respecte FORMAT.md", () => {
  assert.equal(D.v, 1);
  assert.equal(C.comDataPath(D.insee), `data/communes/${D.dep}/${D.insee}.json`);
  for (const ty of ["A", "M"]) {
    const t = D.types[ty];
    assert.equal(t.trimestres.length, 20);
    for (const q of t.trimestres) if (q.n < 5) assert.equal(q.med, null);
    assert.deepEqual(Object.keys(t.pieces), ["1", "2", "3", "4", "5+"]);
  }
  assert.ok(D.types.A.rues.length <= 30);
});

// ---- Prix par quartier (IRIS, format v3) : le site lit v2 (publié avant le lot 9 bis) et v3 ----
const V3 = { ...D, v: 3, iris: [
  { c: "693830101", nom: "Part-Dieu <1>", t: "H", A: { n: 120, med: 4800, p25: 4200, p75: 5300, medNow: 4700, nNow: 120, recent: { n: 40, med: 4600 } } },
  { c: "693830102", nom: "Gare", t: "A", A: { n: 12, med: 4100, p25: 3900, p75: 4500, medNow: null, nNow: 0, recent: { n: 2, med: null } },
    M: { n: 3, med: null, p25: null, p75: null, medNow: null, nNow: 3, recent: { n: 0, med: null } } },
  { c: "693830103", nom: "Montchat", t: "H", M: { n: 8, med: "x", p25: 1, p75: 2 } },
], irisCouverture: { iris: 25, publies: 3, ventes: 2000, hors: 7 } };

test("comIrisEtat : v3 avec iris, v3 sans iris (non découpée), v2 (à régénérer)", () => {
  assert.equal(C.comIrisEtat(V3), "ok");
  assert.equal(C.comIrisEtat({ ...D, v: 3 }), "non-decoupee");
  assert.equal(C.comIrisEtat(D), "a-regenerer");
  assert.equal(C.comIrisEtat(null), "a-regenerer");
});

test("comIrisLignes / comSortIris / comIrisFiab : type, valeurs non numériques, tri, fiabilité", () => {
  const a = C.comIrisLignes(V3, "A");
  assert.deepEqual(a.map(r => r.c), ["693830101", "693830102"]);
  assert.equal(a[0].fiab.k, "bonne"); assert.equal(a[1].fiab.k, "faible");
  assert.equal(a[0].nRecent, 40); assert.equal(a[1].medNow, null);
  const m = C.comIrisLignes(V3, "M");
  assert.deepEqual(m.map(r => [r.c, r.med]), [["693830102", null], ["693830103", null]]); // "x" → null
  assert.equal(m[0].fiab.k, "nulle");
  assert.deepEqual(C.comIrisLignes(D, "A"), []);
  // prix : quartiers de moins de 30 ventes (Gare, 12 ventes, 4 100 €/m²) après les autres, dans les deux sens ; par ventes : ordre brut
  assert.deepEqual(C.comSortIris(a, "med", "asc").map(r => r.c), ["693830101", "693830102"]);
  assert.deepEqual(C.comSortIris(a, "med", "desc").map(r => r.c), ["693830101", "693830102"]);
  assert.deepEqual(C.comSortIris(a, "n", "asc").map(r => r.c), ["693830102", "693830101"]);
  const deuxFiables = [{ ...a[0] }, { ...a[0], c: "x", med: 9000 }];
  assert.deepEqual(C.comSortIris(deuxFiables, "med", "asc").map(r => r.c), ["693830101", "x"]);
  assert.deepEqual(C.comSortIris(a, "nom", "asc").map(r => r.nom), ["Gare", "Part-Dieu <1>"]);
  assert.deepEqual(C.comSortIris(a, "medNow", "asc").map(r => r.c), ["693830101", "693830102"]); // absente en fin
  assert.deepEqual(C.comSortIris(m, "med", "desc").map(r => r.c), ["693830102", "693830103"]);
  assert.equal(C.comIrisFiab(30).k, "moyenne"); assert.equal(C.comIrisFiab(4).k, "nulle");
});

test("comIrisTable et comIrisCouverture : en-têtes triables, aria-sort, échappement, lignes peu fiables", () => {
  const h = C.comIrisTable(C.comIrisLignes(V3, "A"), "med", "desc");
  assert.match(h, /aria-sort="descending"><button type="button" class="comsort" data-sort="med">/);
  assert.match(h, /Part-Dieu &lt;1&gt;/);
  assert.ok(!h.includes("<1>"));
  assert.match(h, /<tr class="comfaible"><th scope="row" data-label="Quartier \(IRIS\)">Gare <span class="hint">\(activité\)<\/span>/);
  assert.ok(h.indexOf("Part-Dieu") < h.indexOf("Gare"));
  assert.equal(C.comIrisCouverture(V3), "3 quartiers IRIS publiés sur 25 (au moins 5 ventes) ; 99,7 % des ventes situées dans un IRIS.");
  assert.equal(C.comIrisCouverture(D), "");
});
