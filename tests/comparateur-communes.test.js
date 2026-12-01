const test = require("node:test");
const assert = require("node:assert/strict");
const C = require("../js/comparateur-communes.js");
const D = require("./fixtures/commune-69383.json");

// Série trimestrielle 2021-Q1 → 2025-Q4 : prix linéaires, n constant.
const serie = (f, n = 50, debut = 2021, fin = 2025) => {
  const out = [];
  for (let a = debut; a <= fin; a++) for (let q = 1; q <= 4; q++) out.push({ q: `${a}-Q${q}`, n, med: f(a, q) });
  return out;
};

test("ccmParseQuery / ccmBuildQuery : aller-retour, défauts omis, valeurs invalides filtrées", () => {
  const s = C.ccmParseQuery("epci=200093201,abc,200093201&insee=59350,2a004,xx,59350&type=m&tri=evo1&sens=asc&detail=59350&fiables=1");
  assert.deepEqual(s, { epci: ["200093201"], insee: ["59350", "2A004"], type: "M", tri: "evo1", sens: "asc", detail: "59350", fiables: true });
  assert.equal(C.ccmBuildQuery(s), "epci=200093201&insee=59350,2A004&type=M&tri=evo1&sens=asc&detail=59350&fiables=1");
  assert.deepEqual(C.ccmParseQuery(C.ccmBuildQuery(s)), s);
  const d = C.ccmParseQuery("");
  assert.deepEqual(d, { epci: [], insee: [], type: "AM", tri: "med", sens: "desc", detail: "", fiables: false });
  assert.equal(C.ccmBuildQuery(d), "");
  assert.equal(C.ccmHash(d), "#/communes");
  assert.equal(C.ccmParseQuery("tri=nom").sens, "asc");          // tri texte : croissant par défaut
  assert.equal(C.ccmParseQuery("tri=zzz&sens=up").tri, "med");
  assert.equal(C.ccmBuildQuery({ tri: "nom", sens: "asc" }), "tri=nom&sens=asc");
  assert.equal(C.ccmBuildQuery({ tri: "med", sens: "desc", type: "AM" }), "");
  assert.equal(C.ccmParseQuery("?insee=69383").insee[0], "69383"); // préfixe « ? » toléré
  // plafonds
  const beaucoup = Array.from({ length: 400 }, (_, i) => String(10000 + i)).join(",");
  assert.equal(C.ccmParseQuery("insee=" + beaucoup).insee.length, C.CCM_MAX_COMMUNES);
  assert.equal(C.ccmParseQuery("epci=111111111,222222222,333333333,444444444").epci.length, 3);
});

test("ccmArrondissements et ccmMembresEpci : PLM remplacés par leurs arrondissements", () => {
  const p = C.ccmArrondissements("75056");
  assert.equal(p.length, 20);
  assert.deepEqual(p[0], { code: "75101", nom: "Paris 1er arrondissement" });
  assert.equal(p[19].code, "75120");
  assert.equal(C.ccmArrondissements("69123").map(x => x.code).join(","), "69381,69382,69383,69384,69385,69386,69387,69388,69389");
  assert.equal(C.ccmArrondissements("13055").length, 16);
  assert.deepEqual(C.ccmArrondissements("59350"), []);
  const m = C.ccmMembresEpci([{ code: "69003", nom: "Albigny" }, { code: "69123", nom: "Lyon" }, { code: "bad" }, null]);
  assert.equal(m.length, 10);
  assert.equal(m[0].code, "69003");
  assert.equal(m[1].code, "69381");
  assert.deepEqual(C.ccmMembresEpci({ erreur: 1 }), []);
});

test("ccmEclaterPlm : codes de l'URL, Paris / Lyon / Marseille éclatés, sans doublon", () => {
  const l = C.ccmEclaterPlm(["59350", "75056", "75101", "69123"]);
  assert.equal(l.length, 1 + 20 + 9);
  assert.deepEqual(l[0], { code: "59350", nom: "" });
  assert.equal(l[1].code, "75101");
  assert.equal(l.filter(x => x.code === "75101").length, 1);
  assert.deepEqual(C.ccmEclaterPlm(null), []);
});

test("ccmCommunes : union sans doublon, ordre, sources, plafond", () => {
  const r = C.ccmCommunes([{ code: "59350", nom: "Lille" }, { code: "62041", nom: "Arras" }],
    [{ code: "200093201", membres: [{ code: "59009", nom: "Villeneuve-d'Ascq" }, { code: "59350", nom: "Lille" }] }, { code: "999999999", membres: null }]);
  assert.deepEqual(r.liste.map(x => x.code), ["59350", "62041", "59009"]);
  assert.deepEqual(r.liste[0].sources, ["manuel", "epci:200093201"]);
  assert.equal(r.tronque, 0);
  const t = C.ccmCommunes(Array.from({ length: 10 }, (_, i) => ({ code: String(10000 + i) })), [], 4);
  assert.equal(t.liste.length, 4);
  assert.equal(t.tronque, 6);
});

test("ccmQIndex et ccmFenetre : moyenne pondérée des trimestres publiés", () => {
  assert.equal(C.ccmQIndex("2024-Q1") + 3, C.ccmQIndex("2024-Q4"));
  assert.equal(C.ccmQIndex("2024-Q4") + 1, C.ccmQIndex("2025-Q1"));
  assert.equal(C.ccmQIndex("2024-T1"), null);
  const tr = [{ q: "2025-Q1", n: 10, med: 3000 }, { q: "2025-Q2", n: 30, med: 4000 }, { q: "2025-Q3", n: 4, med: 9000 }, { q: "2025-Q4", n: 0, med: null }, { q: "2024-Q4", n: 100, med: 1 }];
  const f = C.ccmFenetre(tr, C.ccmQIndex("2025-Q4"));
  assert.equal(f.n, 40);        // n < 5 et hors fenêtre ignorés
  assert.equal(f.nq, 2);
  assert.equal(f.med, 3750);    // (10×3000 + 30×4000) / 40
  assert.deepEqual(C.ccmFenetre([], 100), { med: null, n: 0, nq: 0 });
});

test("ccmEvolution : 1 an et 3 ans, série trop courte, fenêtres insuffisantes, fiabilité", () => {
  const tr = serie(a => 3000 + (a - 2021) * 100);            // 2021 : 3000 … 2025 : 3400
  const e1 = C.ccmEvolution(tr, 1);
  assert.ok(Math.abs(e1.pct - (3400 / 3300 - 1) * 100) < 1e-9);
  assert.equal(e1.n0, 200); assert.equal(e1.n1, 200); assert.equal(e1.fiable, true);
  const e3 = C.ccmEvolution(tr, 3);
  assert.ok(Math.abs(e3.pct - (3400 / 3100 - 1) * 100) < 1e-9);
  assert.equal(C.ccmEvolution(tr, 5), null);                 // la fenêtre de référence sortirait de la série
  assert.equal(C.ccmEvolution(tr.slice(-6), 1), null);       // 6 trimestres : pas d'année complète de référence
  // ordre quelconque : l'index de trimestre fait foi
  assert.ok(Math.abs(C.ccmEvolution(tr.slice().reverse(), 1).pct - e1.pct) < 1e-9);
  // petite commune : trimestres non publiés → null ; peu de ventes → non fiable
  const petite = serie(() => 2000, 3);
  assert.equal(C.ccmEvolution(petite, 1), null);
  const faible = serie(a => 2000 + a, 6);
  const ef = C.ccmEvolution(faible, 1);
  assert.equal(ef.fiable, false);
  assert.equal(ef.n1, 24);
  // trimestres absents de la liste (pas seulement n < 5) : seuls les trimestres présents de chaque fenêtre comptent
  const trous = tr.filter(t => !["2025-Q2", "2025-Q3", "2024-Q1"].includes(t.q));
  const et = C.ccmEvolution(trous, 1);
  assert.equal(et.n1, 100); assert.equal(et.n0, 150);
  assert.equal(et.fiable, false);   // 2 trimestres publiés seulement dans la fenêtre récente
  assert.ok(Math.abs(et.pct - (3400 / 3300 - 1) * 100) < 1e-9);
  // période de 4 ans (2022-Q1 → 2025-Q4) : 3 ans calculable ; 3 ans et 1 trimestre (2022-Q2 → 2025-Q4) : non
  const q4 = serie(a => 3000 + a, 50, 2022, 2025);
  assert.ok(C.ccmEvolution(q4, 3));
  assert.equal(C.ccmEvolution(q4.slice(1), 3), null);
  // premier trimestre partiel (peu de ventes) : ignoré s'il est sous 5 ventes
  const partiel = serie(() => 3000, 50, 2021, 2024); partiel[0] = { q: "2021-Q1", n: 2, med: 99999 };
  assert.equal(C.ccmEvolution(partiel, 3).n0, 150);
  assert.equal(C.ccmEvolution(partiel, 3).pct, 0);
  assert.equal(C.ccmEvolution(null, 1), null);
  assert.equal(C.ccmEvolution(tr, 0), null);
});

test("ccmFiabilite : seuils 5 / 30 / 100", () => {
  assert.equal(C.ccmFiabilite(0).k, "nulle");
  assert.equal(C.ccmFiabilite(4).k, "nulle");
  assert.equal(C.ccmFiabilite(5).k, "faible");
  assert.equal(C.ccmFiabilite(29).k, "faible");
  assert.equal(C.ccmFiabilite(30).k, "moyenne");
  assert.equal(C.ccmFiabilite(100).k, "bonne");
  assert.equal(C.ccmFiabilite(undefined).k, "nulle");
});

test("ccmLignes : une ligne par type, fichier absent ou en erreur, médiane récente, écart à la médiane", () => {
  const sansMaison = JSON.parse(JSON.stringify(D)); delete sansMaison.types.M;
  sansMaison.insee = "69384"; sansMaison.nom = "Autre";
  const rows = C.ccmLignes([
    { code: "69383", statut: "ok", data: D },
    { code: "69384", statut: "ok", data: sansMaison },
    { code: "57463", nom: "Metz", statut: "absent" },
    { code: "59350", nom: "Lille", statut: "erreur", erreur: "HTTP 500" },
  ], "AM");
  assert.equal(rows.length, 6);
  const a = rows[0];
  assert.equal(a.insee, "69383"); assert.equal(a.type, "A"); assert.equal(a.statut, "ok");
  assert.equal(a.med, D.types.A.recent.med); assert.equal(a.n, D.types.A.recent.n);
  assert.equal(a.p25, D.types.A.recent.p25); assert.equal(a.medNow, D.types.A.recent.medNow);
  assert.equal(a.nom, D.nom);
  // valeurs de la fixture (Lyon 3e, 2021-Q1 → 2025-Q4) : fenêtres de 4 trimestres pondérées par n
  assert.ok(Math.abs(a.evo1.pct - 1.4008) < 1e-3); assert.equal(a.evo1.n0, 1459); assert.equal(a.evo1.n1, 1404); assert.equal(a.evo1.fiable, true);
  assert.ok(Math.abs(a.evo3.pct - 5.6990) < 1e-3); assert.equal(a.evo3.n0, 1455);
  assert.equal(rows[1].type, "M"); assert.equal(rows[1].evo1, null); // maisons : trimestres de moins de 5 ventes
  const m2 = rows.find(r => r.insee === "69384" && r.type === "M");
  assert.equal(m2.statut, "sans"); assert.equal(m2.med, null); assert.equal(m2.ecart, null);
  const metz = rows.find(r => r.insee === "57463");
  assert.equal(metz.type, null); assert.equal(metz.statut, "absent"); assert.equal(metz.nom, "Metz");
  assert.equal(rows.find(r => r.insee === "59350").erreur, "HTTP 500");
  // deux communes d'appartements de même médiane : écart nul
  const ra = rows.filter(r => r.type === "A");
  assert.equal(rows.ref.A, D.types.A.recent.med);
  for (const r of ra) assert.equal(r.ecart, 0);
  assert.equal(C.ccmLignes([{ code: "69383", statut: "ok", data: D }], "M").map(r => r.type).join(), "M");
});

test("ccmLignes : médiane non publiée sous 5 ventes", () => {
  const d = { nom: "Mini", types: { A: { recent: { n: 3, med: 1000, p25: 900, p75: 1100 }, tout: { n: 3 }, trimestres: [] } } };
  const [r] = C.ccmLignes([{ code: "01001", statut: "ok", data: d }], "A");
  assert.equal(r.med, null); assert.equal(r.p25, null); assert.equal(r.fiab.k, "nulle");
});

test("ccmFiltrer : lignes peu fiables, absentes ou sans type masquées", () => {
  const rows = [{ type: "A", med: 1, n: 30 }, { type: "A", med: 1, n: 29 }, { type: "M", med: null, n: 50 }, { type: null, statut: "absent" }];
  assert.equal(C.ccmFiltrer(rows, false).length, 4);
  assert.deepEqual(C.ccmFiltrer(rows, true), [rows[0]]);
});

test("ccmEcarts : référence = médiane des communes d'au moins 30 ventes (si au moins deux)", () => {
  const rows = C.ccmEcarts([
    { type: "A", med: 2000, n: 100 }, { type: "A", med: 4000, n: 100 }, { type: "A", med: 10000, n: 6 }, { type: "M", med: 3000, n: 50 },
  ]);
  assert.equal(rows.ref.A, 3000);
  assert.ok(Math.abs(rows[0].ecart - (-100 / 3)) < 1e-9);
  assert.equal(rows.ref.M, null);       // une seule commune : pas de référence
  assert.equal(rows[3].ecart, null);
});

test("ccmTrier : numérique, texte, absents en fin, stabilité, sans modifier l'entrée", () => {
  const rows = [
    { insee: "1", nom: "Béthune", type: "A", med: 2000, n: 50, fiab: C.ccmFiabilite(50), evo1: { pct: 5 } },
    { insee: "2", nom: "arras", type: "A", med: null, n: 2, fiab: C.ccmFiabilite(2), evo1: null },
    { insee: "3", nom: "Lille", type: "M", med: 3500, n: 500, fiab: C.ccmFiabilite(500), evo1: { pct: -2 } },
    { insee: "4", nom: "Lille", type: "A", med: 3500, n: 400, fiab: C.ccmFiabilite(400), evo1: { pct: 1 } },
    { insee: "5", nom: "Zz", type: null, statut: "absent", fiab: C.ccmFiabilite(0) },
  ];
  const copie = rows.slice();
  assert.deepEqual(C.ccmTrier(rows, "med", "desc").map(r => r.insee), ["4", "3", "1", "2", "5"]); // égalité : nom puis type (A < M)
  assert.deepEqual(C.ccmTrier(rows, "med", "asc").map(r => r.insee), ["1", "4", "3", "2", "5"]);
  assert.deepEqual(C.ccmTrier(rows, "nom", "asc").map(r => r.insee), ["2", "1", "4", "3", "5"]); // insensible à la casse et aux accents
  assert.deepEqual(C.ccmTrier(rows, "evo1", "desc").map(r => r.insee), ["1", "4", "3", "2", "5"]);
  // évolutions et écarts indicatifs classés après les fiables, quel que soit le sens
  const ev = [
    { insee: "a", nom: "A", type: "A", n: 20, ecart: -30, evo1: { pct: 80, fiable: false }, fiab: C.ccmFiabilite(20) },
    { insee: "b", nom: "B", type: "A", n: 200, ecart: -10, evo1: { pct: 5, fiable: true }, fiab: C.ccmFiabilite(200) },
    { insee: "c", nom: "C", type: "A", n: 300, ecart: 10, evo1: { pct: -3, fiable: true }, fiab: C.ccmFiabilite(300) },
  ];
  assert.deepEqual(C.ccmTrier(ev, "evo1", "desc").map(r => r.insee), ["b", "c", "a"]);
  assert.deepEqual(C.ccmTrier(ev, "evo1", "asc").map(r => r.insee), ["c", "b", "a"]);
  assert.deepEqual(C.ccmTrier(ev, "ecart", "asc").map(r => r.insee), ["b", "c", "a"]);
  assert.deepEqual(C.ccmTrier(ev, "med", "asc").map(r => r.insee), ["a", "b", "c"]); // med absent partout : nom
  assert.deepEqual(C.ccmTrier(rows, "fiab", "desc").map(r => r.insee), ["3", "4", "1", "2", "5"]);
  assert.deepEqual(C.ccmTrier(rows, "type", "asc").map(r => r.insee)[4], "5");
  assert.deepEqual(C.ccmTrier(rows, "inconnu").map(r => r.insee), C.ccmTrier(rows, "med", "desc").map(r => r.insee));
  assert.deepEqual(rows, copie);
});

test("ccmTrierListe et ccmInfra : sections et rues d'une commune", () => {
  const inf = C.ccmInfra(D, "A");
  assert.ok(inf.sections.length > 0);
  assert.ok(inf.sections.every(s => s.n > 0));
  assert.ok(inf.sections.every(s => s.med == null || s.n >= 5));
  assert.equal(inf.rues.length, D.types.A.rues.length);
  const t = C.ccmTrierListe([{ s: "B", med: 2 }, { s: "A", med: null }, { s: "C", med: 3 }], "med", "desc");
  assert.deepEqual(t.map(x => x.s), ["C", "B", "A"]);
  assert.deepEqual(C.ccmTrierListe([{ s: "000AB" }, { s: "000A" }, { s: "000AA" }], "s", "asc").map(x => x.s), ["000A", "000AA", "000AB"]);
  assert.deepEqual(C.ccmInfra(null, "M"), { iris: [], irisEtat: "a-regenerer", sections: [], rues: [] });
});

test("ccmInfra : quartiers IRIS (v3), commune non découpée (v3 sans iris), fichier v2 à régénérer", () => {
  assert.ok(D.v < 3 && !D.iris); // fixture au format d'avant le lot 9 bis
  const v2 = C.ccmInfra(D, "A");
  assert.equal(v2.irisEtat, "a-regenerer"); assert.deepEqual(v2.iris, []);
  const v3 = { ...D, v: 3, iris: [
    { c: "693830101", nom: "Part-Dieu 1", t: "H", A: { n: 40, med: 4800, p25: 4200, p75: 5300, medNow: 4700, nNow: 40, recent: { n: 12, med: 4600 } }, M: { n: 2, med: null, p25: null, p75: null, medNow: null, nNow: 2, recent: { n: 0, med: null } } },
    { c: "693830102", nom: "Part-Dieu 2", t: "A", M: { n: 6, med: 5100, p25: 5000, p75: 5300, medNow: 5000, nNow: 6, recent: { n: 1, med: null } } },
    { c: "693830103", nom: "Bizarre", A: { n: 3, med: 999 } },               // incohérent (n < 5 avec médiane) : médiane masquée
  ], irisCouverture: { iris: 30, publies: 3, ventes: 100, hors: 1 } };
  const a = C.ccmInfra(v3, "A");
  assert.equal(a.irisEtat, "ok");
  assert.deepEqual(a.iris.map(z => z.c), ["693830101", "693830103"]);
  assert.deepEqual(a.iris[0], { c: "693830101", nom: "Part-Dieu 1", n: 40, med: 4800, medNow: 4700 });
  assert.equal(a.iris[1].med, null);
  assert.deepEqual(C.ccmInfra(v3, "M").iris.map(z => z.n), [2, 6]);
  assert.equal(C.ccmInfra({ ...D, v: 3 }, "A").irisEtat, "non-decoupee");
  // les sections et les rues ne changent pas entre v2 et v3
  assert.deepEqual(a.sections, v2.sections); assert.deepEqual(a.rues, v2.rues);
  // le tableau principal lit v3 comme v2 (champs additionnels ignorés)
  assert.deepEqual(C.ccmLignes([{ code: "69383", statut: "ok", data: v3 }], "AM").map(r => [r.med, r.n, r.evo1 && r.evo1.pct]),
    C.ccmLignes([{ code: "69383", statut: "ok", data: D }], "AM").map(r => [r.med, r.n, r.evo1 && r.evo1.pct]));
  // tableau du détail : prix actualisé formaté, lignes sous 30 ventes grisées
  const h = C.ccmPetitTableHtml("ccmIrisTbl", a.iris, [{ k: "nom", lab: "Quartier (IRIS)" }, { k: "n", lab: "Ventes" }, { k: "med", lab: "Prix" }, { k: "medNow", lab: "Actualisé" }], "med", "desc", "x");
  assert.match(h, /4\s700 €\/m²/);
  assert.match(h, /<tr class="ccmfaible"><th scope="row" data-label="Quartier \(IRIS\)">Bizarre/);
  assert.match(h, /<tr><th scope="row" data-label="Quartier \(IRIS\)">Part-Dieu 1/);
  // tri par prix : moins de 30 ventes après les autres ; par ventes : ordre brut
  const l = [{ nom: "petit", n: 11, med: 9000 }, { nom: "gros", n: 300, med: 4000 }, { nom: "moyen", n: 40, med: 5000 }];
  assert.deepEqual(C.ccmTrierListe(l, "med", "desc").map(x => x.nom), ["moyen", "gros", "petit"]);
  assert.deepEqual(C.ccmTrierListe(l, "med", "asc").map(x => x.nom), ["gros", "moyen", "petit"]);
  assert.deepEqual(C.ccmTrierListe(l, "n", "asc").map(x => x.nom), ["petit", "moyen", "gros"]);
});

test("ccmCsv : en-têtes, virgule décimale, statuts, injection de formule neutralisée", () => {
  const rows = C.ccmLignes([{ code: "69383", statut: "ok", data: D }, { code: "57463", nom: "=Metz", statut: "absent" }], "A");
  const csv = C.ccmCsv(rows);
  const l = csv.trim().split("\r\n");
  assert.equal(l.length, 3);
  assert.ok(l[0].startsWith("Code INSEE;Commune;Type;Statut;Médiane 24 mois (€/m²)"));
  assert.ok(l[1].startsWith(`69383;${D.nom};Appartement;;${D.types.A.recent.med};`));
  assert.ok(l[2].startsWith("57463;'=Metz;;pas de données;"));
  const e = C.ccmCsvColonnes().find(c => c.h === "Évolution 1 an (%)");
  assert.equal(e.get({ evo1: { pct: 3.14159 } }), 3.1);
  assert.equal(e.get({ evo1: null }), null);
});

test("ccmFile : concurrence bornée, ordre des résultats, erreurs isolées, arrêt", async () => {
  let enCours = 0, max = 0;
  const vus = [];
  const res = await C.ccmFile([1, 2, 3, 4, 5, 6, 7, 8, 9, 10], async x => {
    enCours++; max = Math.max(max, enCours);
    await new Promise(r => setTimeout(r, (11 - x) * 2));
    enCours--;
    if (x === 3) throw new Error("boom");
    return x * 10;
  }, { concurrence: 3, surResultat: (it, r, faits, total) => vus.push([it, faits, total]) });
  assert.equal(max, 3);
  assert.equal(res.length, 10);
  assert.deepEqual(res[0], { ok: true, valeur: 10 });
  assert.equal(res[2].ok, false); assert.equal(res[2].erreur.message, "boom");
  assert.equal(res[9].valeur, 100);
  assert.equal(vus.length, 10);
  assert.deepEqual(vus.map(v => v[1]), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
  assert.ok(vus.every(v => v[2] === 10));
  // arrêt : plus rien n'est lancé
  let lances = 0, actif = true;
  const r2 = await C.ccmFile([1, 2, 3, 4, 5, 6], async () => { lances++; if (lances === 2) actif = false; }, { concurrence: 1, actif: () => actif });
  assert.equal(lances, 2);
  assert.equal(r2[5], undefined);
  assert.deepEqual(await C.ccmFile([], async () => 1), []);
  // surResultat qui lève : la file continue
  const r3 = await C.ccmFile([1, 2], async x => x, { surResultat: () => { throw new Error("rendu"); } });
  assert.deepEqual(r3.map(r => r.valeur), [1, 2]);
});

test("ccmTableHtml : en-têtes triables, aria-sort, lignes grisées, échappement, lien vers l'onglet Commune", () => {
  const rows = C.ccmLignes([{ code: "69383", statut: "ok", data: D }, { code: "57463", nom: "<b>Metz</b>", statut: "absent" }], "A");
  const h = C.ccmTableHtml(rows, "med", "asc");
  assert.match(h, /<th scope="col" aria-sort="ascending"><button type="button" class="ccmsort" data-sort="med">/);
  assert.equal((h.match(/aria-sort="none"/g) || []).length, 9);
  assert.match(h, /href="#\/commune\?insee=69383&amp;type=A"/);
  assert.match(h, /&lt;b&gt;Metz&lt;\/b&gt;/);
  assert.ok(!h.includes("<b>Metz</b>"));
  assert.match(h, /class="ccmfaible ccm-absent"/);
  assert.match(h, /<th scope="row"/);
  const p = C.ccmPetitTableHtml("t", [{ s: "000AB", n: 3, med: null }, { s: "000AC", n: 40, med: 4000 }], [{ k: "s", lab: "Section" }, { k: "n", lab: "Ventes" }, { k: "med", lab: "Prix" }], "med", "desc", "x");
  assert.ok(p.indexOf("000AC") < p.indexOf("000AB"));
  assert.match(p, /<tr class="ccmfaible"><th scope="row" data-label="Section">000AB/);
});

test("ccmPct : signe et décimale", () => {
  assert.equal(C.ccmPct(3.14), "+3,1 %");
  assert.equal(C.ccmPct(-0.04), "0,0 %");
  assert.equal(C.ccmPct(-2.06), "−2,1 %");
  assert.equal(C.ccmPct(-0.05), "−0,1 %"); // arrondi symétrique
  assert.equal(C.ccmPct(0.05), "+0,1 %");
  assert.equal(C.ccmPct(null), "–");
});
