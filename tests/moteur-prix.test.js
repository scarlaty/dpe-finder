// Moteur de prix (recommandations I5, A3, A12 et quartier IRIS du bien, 01/12/2026) : valeur verte à typologie comparable (vvModele),
// agrégats de commune v4, indices INSEE à Lille, IRIS du point (WFS IGN simulé) et bloc « Prix du quartier et de la commune ».
const test = require("node:test");
const assert = require("node:assert/strict");
const { vvModele, valeurVerte, vvEcartEnsemble, VV_MOD_K } = require("../js/valeurverte.js");
const est = require("../js/estimer.js");
const A = require("../scripts/communes/agregats.js");
const { pickIndex, idxNote, IDX } = require("../js/indices.js");
const vd = require("../js/verdict.js");
const C = require("../js/commune.js");

const near = (a, b, eps) => assert.ok(Math.abs(a - b) <= eps, `${a} différent de ${b} (±${eps})`);
// Générateur pseudo-aléatoire reproductible (Park-Miller) et loi normale (Box-Muller).
function alea(graine = 7) {
  let s = graine;
  const u = () => { s = (s * 16807) % 2147483647; return s / 2147483647; };
  return { u, n: () => Math.sqrt(-2 * Math.log(u())) * Math.cos(2 * Math.PI * u()) };
}
// Ventes simulées : ln(prix/m²) = 8,3 + zone − 0,3 ln(surface) + γ ; effets vrais γ_AC = +5 %, γ_FG = −8 %.
function simuler({ n = 3000, zones = 10, bruit = 0.12, graine = 7, fgPetits = false, fgZoneChere = false, adresses = 0 } = {}) {
  const r = alea(graine), out = [];
  for (let i = 0; i < n; i++) {
    const x = r.u(), g = x < 0.2 ? "AC" : x < 0.75 ? "DE" : "FG";
    // Composition : F–G plus petites (plus chères au m²) et / ou concentrées dans la zone la plus chère.
    const s = fgPetits && g === "FG" ? 15 + r.u() * 25 : 30 + r.u() * 70;
    const z = fgZoneChere && g === "FG" ? zones - 1 : Math.floor(r.u() * zones);
    const y = Math.exp(8.3 + z * 0.04 - 0.3 * Math.log(s) + (g === "AC" ? Math.log(1.05) : g === "FG" ? Math.log(0.92) : 0) + bruit * r.n());
    out.push({ g, y, s, z: "Z" + z, a: adresses ? "A" + (i % adresses) : null });
  }
  return out;
}
const pctDe = b => (Math.exp(b) - 1) * 100;
const med = a => { const s = [...a].sort((x, y) => x - y), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };

// ---- I5 : modèle à typologie comparable ----
test("vvModele : retrouve les écarts simulés (+5 % A–C, −8 % F–G) et l'élasticité à la surface", () => {
  const m = vvModele(simuler(), { zone: "iris" });
  near(pctDe(m.bAC), 5, 1.2); near(pctDe(m.bFG), -8, 1.2); near(m.bS, -0.3, 0.03);
  assert.equal(m.n, m.nAC + m.nDE + m.nFG); assert.equal(m.zone, "iris"); assert.equal(m.nZones, 10);
  near(m.pAC, m.nAC / m.n, 1e-12); near(m.pFG, m.nFG / m.n, 1e-12);
  assert.ok(m.vAC > 0 && m.vFG > 0 && Number.isFinite(m.cAF));
  // Ordre de grandeur de l'erreur type : bruit / √n_groupe.
  near(Math.sqrt(m.vFG), 0.12 / Math.sqrt(m.nFG), 0.004);
});
test("vvModele : corrige le biais de composition que les médianes brutes subissent", () => {
  // F–G plus petites (plus chères au m²) : les médianes brutes ne voient pas de décote, le modèle retrouve −8 %.
  const petits = simuler({ fgPetits: true });
  const brutFG = med(petits.filter(x => x.g === "FG").map(x => x.y)) / med(petits.filter(x => x.g === "DE").map(x => x.y)) - 1;
  assert.ok(brutFG > 0, `écart brut ${brutFG}`);
  near(pctDe(vvModele(petits).bFG), -8, 1.5);
  // F–G concentrées dans le quartier le plus cher : biais corrigé seulement avec l'effet fixe de quartier.
  const chere = simuler({ fgZoneChere: true });
  const sansZone = vvModele(chere.map(x => ({ ...x, z: null }))), avecZone = vvModele(chere, { zone: "iris" });
  assert.ok(pctDe(sansZone.bFG) > -6, `sans zone ${pctDe(sansZone.bFG)}`);
  near(pctDe(avecZone.bFG), -8, 1.5);
});
test("vvModele : ventes atypiques exclues (résidu > 3,5 écarts robustes) sans fausser l'écart", () => {
  const base = simuler({ n: 800 });
  const pollue = [...base, ...Array.from({ length: 6 }, (_, i) => ({ g: "FG", y: 300 + i, s: 50, z: "Z1" }))]; // 300 €/m² : erreurs de saisie
  const m0 = vvModele(base), m = vvModele(pollue);
  assert.equal(VV_MOD_K, 3.5);
  assert.ok(m.nExclus >= 6); assert.equal(m.n, pollue.length - m.nExclus);
  near(m.bFG, m0.bFG, 0.01);
});
test("vvModele : erreurs types regroupées par adresse (logements d'un même immeuble non indépendants)", () => {
  // Chaque immeuble répété 4 fois à l'identique : l'information réelle est 4 fois moindre.
  const imm = simuler({ n: 400 }).map((x, i) => ({ ...x, a: "I" + i }));
  const rep = imm.flatMap(x => [x, x, x, x]);
  const sans = vvModele(rep.map(x => ({ ...x, a: null }))), avec = vvModele(rep);
  near(sans.bFG, avec.bFG, 1e-12);
  assert.ok(Math.sqrt(avec.vFG) > 1.7 * Math.sqrt(sans.vFG), `${avec.vFG} vs ${sans.vFG}`);
  assert.equal(avec.nAdresses, 400);
});
test("vvModele : comptes informatifs et adresses distinctes par groupe (garde-fous de l'ajustement)", () => {
  // F–G : 30 ventes réparties dans 3 immeubles ; zone Z9 entièrement A–C (ventes non informatives pour A–C).
  const r = alea(9), items = [];
  for (let i = 0; i < 300; i++) items.push({ g: i % 3 ? "DE" : "AC", y: 4000 * Math.exp(0.1 * r.n()), s: 30 + (i % 50), z: "Z" + (i % 4), a: "D" + i });
  for (let i = 0; i < 30; i++) items.push({ g: "FG", y: 3600 * Math.exp(0.1 * r.n()), s: 40, z: "Z" + (i % 4), a: "F" + (i % 3) });
  for (let i = 0; i < 12; i++) items.push({ g: "AC", y: 5000 * Math.exp(0.1 * r.n()), s: 50, z: "Z9", a: "C" + i });
  const m = vvModele(items, { zone: "iris" });
  assert.equal(m.nAdrFG, 3); assert.ok(m.nFG >= 28);
  assert.ok(m.nAC <= 100 && m.pAC > m.nAC / m.n); // les 12 ventes A–C de Z9 comptent dans la part mais pas dans nAC
  assert.ok(m.nAdrDE >= 190);
  const g = est.estGroupesRayon({ actualise: true, groupes: { AC: { n: 100 }, DE: { n: 200 }, FG: { n: 30 }, tous: { n: 330, med: 4000 } }, modele: m });
  assert.match(est.estAjustementDpe("F", g, "", "r").message, /trop peu d'immeubles/);
});
test("vvModele : seconde estimation impossible après exclusion → première estimation conservée", () => {
  // 12 ventes dont 1 aberrante dans une zone de 2 ventes : après exclusion, df < 5 ; le modèle de la 1re estimation est gardé.
  const r = alea(4), items = [];
  for (let i = 0; i < 10; i++) items.push({ g: i % 2 ? "DE" : "FG", y: 4000 * Math.exp(0.02 * r.n()), s: 30 + i * 5, z: "A" });
  items.push({ g: "DE", y: 4000, s: 50, z: "B" }, { g: "FG", y: 400, s: 50, z: "B" });
  const m = vvModele(items, { zone: "iris" });
  assert.ok(m); assert.equal(m.nExclus, 0);
});
test("vvEcartEnsemble : écart appliqué (vs composition moyenne), groupe non identifié = 0", () => {
  const m = { bAC: 0.1, bFG: -0.05, pAC: 0.2, pFG: 0.1 };
  near(vvEcartEnsemble(m, "FG"), (Math.exp(-0.2 * 0.1 + 0.9 * -0.05) - 1) * 100, 1e-9);
  near(vvEcartEnsemble(m, "DE"), (Math.exp(-0.2 * 0.1 + 0.1 * 0.05) - 1) * 100, 1e-9);
  assert.equal(vvEcartEnsemble({ ...m, bAC: null }, "AC"), null);
  near(vvEcartEnsemble({ ...m, bAC: null }, "FG"), (Math.exp(0.9 * -0.05) - 1) * 100, 1e-9);
  // Cohérence avec estAjustementDpe (même chiffre affiché et appliqué)
  const M = { ...m, n: 500, nAC: 100, nDE: 350, nFG: 50, vAC: 0.0001, vFG: 0.0001, cAF: 0, zone: "iris" };
  const a = est.estAjustementDpe("F", { AC: { n: 1 }, DE: { n: 1 }, FG: { n: 1 }, tous: { n: 1 }, actualise: true, modele: M });
  near(a.pct, vvEcartEnsemble(M, "FG"), 1e-9);
});
test("vvModele : cas dégénérés (trop peu de ventes, groupe absent, entrées invalides)", () => {
  assert.equal(vvModele([]), null); assert.equal(vvModele(null), null);
  assert.equal(vvModele(simuler({ n: 9 })), null); // moins de 10 observations utiles
  const sansAC = vvModele(simuler({ n: 300 }).filter(x => x.g !== "AC"));
  assert.equal(sansAC.bAC, null); assert.equal(sansAC.vAC, null); assert.equal(sansAC.nAC, 0); assert.ok(sansAC.bFG < 0);
  const m = vvModele([...simuler({ n: 200 }), { g: "XX", y: 3000, s: 50 }, { g: "DE", y: -1, s: 50 }, { g: "DE", y: 3000, s: 0 }, { g: "FG", y: NaN, s: 40 }, null]);
  assert.equal(m.n + m.nExclus, 200);
  // Zones d'une seule vente : ignorées (aucune comparaison possible dans la zone).
  const iso = vvModele(simuler({ n: 200 }).map((x, i) => ({ ...x, z: i < 20 ? "seul" + i : "Z" })));
  assert.equal(iso.nZones, 1); assert.ok(iso.n <= 180);
});
test("valeurVerte : modèle des ventes rattachées (rayon : zone unique ; option zone pour les agrégats)", () => {
  const dpes = [], sales = [];
  const r = alea(3);
  for (let i = 0; i < 120; i++) {
    const e = "BDFDE"[i % 5], s = 30 + (i % 40), m2 = 4000 * (e === "B" ? 1.06 : e === "F" ? 0.9 : 1) * Math.exp(0.05 * r.n());
    sales.push({ id: "S" + i, date: "2024-06-15", numero: String(i + 1), voie: "RUE A", type: "Appartement", surface: s, m2, m2Now: m2 * 1.02 });
    dpes.push({ numero_voie_ban: String(i + 1), nom_rue_ban: "Rue A", type_batiment: "appartement", surface_habitable_logement: s, etiquette_dpe: e,
      date_etablissement_dpe: "2023-01-10" });
  }
  const v = valeurVerte(sales, dpes);
  assert.ok(v.modele); assert.equal(v.modele.zone, ""); assert.equal(v.modele.nZones, 1);
  near(pctDe(v.modele.bFG), -10, 3); near(pctDe(v.modele.bAC), 6, 3);
  const z = valeurVerte(sales, dpes, null, { zone: s => (Number(s.numero) % 2 ? "I1" : "I2"), typeZone: "iris" });
  assert.equal(z.modele.zone, "iris"); assert.equal(z.modele.nZones, 2);
  // Ajustement de l'estimation à partir du rayon : même normalisation que la commune.
  const g = est.estGroupesRayon(v);
  assert.equal(g.modele.zone, ""); assert.equal(est.estAjustementDpe("F", g, "rayon", "r").statut, "ok");
});
test("agrégats v4 : valeurVerte.<type>.modele compact, zone IRIS des ventes", () => {
  assert.equal(A.FORMAT_VERSION, 4);
  const m = vvModele(simuler({ n: 500 }), { zone: "iris" });
  const c = A.modeleCompact(m);
  assert.deepEqual(Object.keys(c), ["n", "nAC", "nDE", "nFG", "nAdrAC", "nAdrDE", "nAdrFG", "bAC", "bFG", "vAC", "vFG", "cAF", "pAC", "pFG", "bS", "nZones", "nAdresses", "nExclus", "zone"]);
  assert.equal(c.bFG, Number(m.bFG.toPrecision(6))); assert.equal(c.pAC, Number(m.pAC.toFixed(4)));
  assert.equal(A.modeleCompact(null), null);
  // Le modèle publié donne le même ajustement que le modèle complet (arrondis négligeables).
  const G = { AC: { n: 1, med: 1 }, DE: { n: 1, med: 1 }, FG: { n: 1, med: 1 }, tous: { n: 1, med: 1 }, actualise: true };
  const a1 = est.estAjustementDpe("F", { ...G, modele: m }), a2 = est.estAjustementDpe("F", { ...G, modele: c });
  near(a1.ratio, a2.ratio, 1e-4);
  // irisDesVentes : code IRIS de la parcelle de chaque vente (hors contours : absente).
  const carre = (x0, y0) => ({ type: "Polygon", coordinates: [[[x0, y0], [x0 + 1, y0], [x0 + 1, y0 + 1], [x0, y0 + 1], [x0, y0]]] });
  const liste = [{ c: "693830101", geom: carre(0, 0), bb: [0, 0, 1, 1] }, { c: "693830102", geom: carre(1, 0), bb: [1, 0, 2, 1] }];
  const v1 = { pos: [0.5, 0.5] }, v2 = { pos: [0.5, 1.5] }, v3 = { pos: [5, 5] };
  const map = A.irisDesVentes([v1, v2, v3], liste);
  assert.equal(map.get(v1), "693830101"); assert.equal(map.get(v2), "693830102"); assert.equal(map.has(v3), false);
});

// ---- A12 : indices INSEE (Lille : appartements Nord-Pas-de-Calais, maisons agglomération) ----
test("pickIndex : zone la plus fine publiée par type, note explicative quand l'agglomération n'a que l'autre type", () => {
  const r = (i, d, g) => ({ code_insee_ban: i, code_departement_ban: d, code_region_ban: g });
  const la = pickIndex(r("59350", "59", "32"), "A"), lm = pickIndex(r("59350", "59", "32"), "M");
  assert.equal(la.key, "R31"); assert.equal(lm.key, "LILLE"); assert.equal(IDX.LILLE.A, undefined); // aucune série Lille appartements
  assert.match(la.note, /agglomération de Lille que pour les maisons/); assert.match(la.note, /Nord-Pas-de-Calais/); assert.equal(lm.note, "");
  assert.match(pickIndex(r("69383", "69", "84"), "M").note, /Lyon que pour les appartements.*maisons actualisées.*Rhône-Alpes/);
  assert.match(pickIndex(r("13205", "13", "93"), "M").note, /Marseille/);
  assert.equal(pickIndex(r("69383", "69", "84"), "A").note, "");
  assert.equal(pickIndex(r("59599", "59", "32"), "A").note, ""); // Roubaix : hors liste d'agglomération embarquée
  assert.equal(pickIndex(r("75111", "75", "11"), "M").note, "");
  // Par libellé de zone (agrégats de commune : indice.zone / zoneM)
  assert.equal(idxNote("59350", "A", "Nord-Pas-de-Calais"), la.note);
  assert.equal(idxNote("59350", "M", "agglomération de Lille"), "");
  assert.equal(idxNote("59350", "A", "zone inconnue"), "");
});

// ---- Quartier IRIS du bien ----
const LILLE = [50.6365, 3.0635];
const reponse = (props) => ({ type: "FeatureCollection", features: props.map(p => ({ type: "Feature", geometry: null, properties: p })) });
test("verdictIrisUrl / verdictIrisLire : requête par point (CQL lat lon), réponse validée", () => {
  const u = new URL(vd.verdictIrisUrl(LILLE));
  assert.equal(u.origin + u.pathname, "https://data.geopf.fr/wfs/ows");
  assert.equal(u.searchParams.get("TYPENAMES"), "STATISTICALUNITS.IRIS:contours_iris");
  assert.equal(u.searchParams.get("CQL_FILTER"), "INTERSECTS(geometrie,POINT(50.636500 3.063500))");
  assert.ok(!u.searchParams.get("PROPERTYNAME").includes("geometrie")); // pas de géométrie téléchargée
  const ok = { code_iris: "593500109", nom_iris: "Lille Centre 9", code_insee: "59350", type_iris: "A" };
  assert.deepEqual(vd.verdictIrisLire(reponse([ok]), "59350"), { c: "593500109", nom: "Lille Centre 9", insee: "59350", t: "A" });
  assert.equal(vd.verdictIrisLire(reponse([ok]), "59599"), null);               // autre commune que le DPE
  assert.equal(vd.verdictIrisLire(reponse([ok, ok]), "59350"), null);           // point sur une limite : ambigu
  assert.equal(vd.verdictIrisLire(reponse([]), "59350"), null);
  assert.equal(vd.verdictIrisLire(reponse([{ ...ok, code_iris: "59350<b>" }]), ""), null);
  assert.equal(vd.verdictIrisLire(reponse([{ ...ok, code_iris: "693830101" }]), ""), null); // code ≠ commune annoncée
  assert.equal(vd.verdictIrisLire(null), null); assert.equal(vd.verdictIrisLire({ features: "x" }), null);
});
test("verdictIrisDuPoint : une requête par position (mémorisée), erreur non mémorisée, sans position : null", async () => {
  const avant = globalThis.fetch;
  let appels = 0, panne = true;
  globalThis.fetch = async url => {
    appels++;
    assert.match(String(url), /^https:\/\/data\.geopf\.fr\/wfs\/ows\?/);
    if (panne) throw new Error("réseau");
    return { ok: true, status: 200, json: async () => reponse([{ code_iris: "593500109", nom_iris: "Lille Centre 9", code_insee: "59350", type_iris: "A" }]) };
  };
  try {
    vd.VdS.iris.clear();
    await assert.rejects(vd.verdictIrisDuPoint(LILLE, "59350"), /réseau/);
    panne = false;
    const a = await vd.verdictIrisDuPoint(LILLE, "59350"), b = await vd.verdictIrisDuPoint([50.6365000001, 3.0635], "59350");
    assert.equal(a.c, "593500109"); assert.equal(b, a); assert.equal(appels, 2); // l'échec a été retenté, le succès mémorisé
    assert.equal(await vd.verdictIrisDuPoint(null, "59350"), null);
    assert.equal(await vd.verdictIrisDuPoint([NaN, 3], "59350"), null);
    assert.equal(appels, 2);
  } finally { globalThis.fetch = avant; vd.VdS.iris.clear(); }
});
// Agrégats de commune v3 (extrait) : Lille, deux IRIS publiés.
const DATA = { v: 3, insee: "59350", nom: "Lille", periode: { debut: "2021-01-02", fin: "2025-12-31" },
  types: { A: { tout: { n: 13766, med: 3700, p25: 3034, p75: 4640, medNow: 3739 } }, M: { tout: { n: 4940, med: 2700, p25: 2200, p75: 3300, medNow: 2690 } } },
  iris: [{ c: "593500104", nom: "Lille Centre 4", t: "H", A: { n: 306, med: 4772, p25: 4189, p75: 5344, medNow: 4810 }, M: { n: 3, med: null, p25: null, p75: null, medNow: null } },
    { c: "593500109", nom: "Lille Centre 9", t: "A", A: { n: 120, med: 4600, p25: 4100, p75: 5100, medNow: 4650 } }] };
test("verdictReperesHtml : quartier IRIS du bien à côté de la commune (n, médiane, 25–75 %, actualisée)", () => {
  const h = vd.verdictReperesHtml({ data: DATA, type: "A", iris: { c: "593500104", nom: "Lille Centre 4" } });
  assert.match(h, /Quartier « Lille Centre 4 »/); assert.match(h, /IRIS 593500104/);
  for (const t of ["306", "4 772 €", "4 189 € – 5 344 €", "4 810 €", "Commune Lille", "13 766", "3 034 € – 4 640 €", "Licence Ouverte"]) assert.ok(h.replace(/[\u202f\u00a0]/g, " ").includes(t), t);
  assert.ok(h.indexOf("Lille Centre 4") < h.indexOf("Commune Lille")); // quartier d'abord
  // Type sous le seuil de diffusion dans l'IRIS ; IRIS non publié (moins de 5 ventes) ; aucune vente du type.
  assert.match(vd.verdictReperesHtml({ data: DATA, type: "M", iris: { c: "593500104", nom: "Lille Centre 4" } }), /moins de 5 ventes : pas de prix publié/);
  assert.match(vd.verdictReperesHtml({ data: DATA, type: "A", iris: { c: "593500199", nom: "Vauban" } }), /moins de 5 ventes dans le quartier/);
  assert.match(vd.verdictReperesHtml({ data: DATA, type: "M", iris: { c: "593500109", nom: "Lille Centre 9" } }), /aucune vente de maisons/);
  // États : recherche, service indisponible, point hors contours, commune non découpée (v3) ou fichier à régénérer (v2).
  assert.match(vd.verdictReperesHtml({ data: DATA, type: "A", chargement: true }), /Recherche du quartier/);
  assert.match(vd.verdictReperesHtml({ data: DATA, type: "A", irisErr: true }), /service IGN indisponible/);
  assert.match(vd.verdictReperesHtml({ data: DATA, type: "A", iris: null }), /non déterminé/);
  const { iris, ...v3 } = DATA;
  assert.match(vd.verdictReperesHtml({ data: v3, type: "A" }), /non découpée/);
  assert.match(vd.verdictReperesHtml({ data: { ...v3, v: 2 }, type: "A" }), /pas encore publiés/);
  assert.equal(vd.verdictReperesHtml({ data: null, type: "A" }), "");
  // Échappement
  const x = vd.verdictReperesHtml({ data: { ...DATA, nom: "<img>" }, type: "A", iris: { c: "593500104", nom: "<script>" } });
  assert.ok(!x.includes("<script>") && !x.includes("<img>"));
});
test("verdictReperes : agrégats + IRIS du point, rien sans agrégats, pas de requête IGN pour une commune non découpée", async () => {
  const avant = globalThis.fetch;
  const urls = [];
  let fichier = DATA;
  globalThis.fetch = async url => {
    urls.push(String(url));
    if (String(url).startsWith("data/communes/")) return fichier ? { ok: true, status: 200, json: async () => fichier } : { ok: false, status: 404 };
    return { ok: true, status: 200, json: async () => reponse([{ code_iris: "593500104", nom_iris: "Lille Centre 4", code_insee: "59350", type_iris: "H" }]) };
  };
  try {
    vd.VdS.iris.clear(); vd.VdS.communes.clear();
    const el = { innerHTML: "" };
    await vd.verdictReperes({ insee: "59350", ll: LILLE, type: "A", el });
    assert.match(el.innerHTML, /Lille Centre 4/); assert.deepEqual(urls.map(u => u.slice(0, 14)), ["data/communes/", "https://data.g"]);
    // Résultat abandonné si la fiche a changé entre-temps.
    const el2 = { innerHTML: "avant" };
    await vd.verdictReperes({ insee: "59350", ll: LILLE, type: "A", el: el2, actif: () => false });
    assert.equal(el2.innerHTML, "avant");
    // Commune non découpée : pas de requête IGN.
    vd.VdS.communes.clear(); urls.length = 0;
    const { iris, ...v3 } = DATA; fichier = { ...v3, insee: "01001" };
    const el3 = { innerHTML: "" };
    await vd.verdictReperes({ insee: "01001", ll: [46, 5], type: "A", el: el3 });
    assert.match(el3.innerHTML, /non découpée/); assert.equal(urls.length, 1);
    // Pas d'agrégats : bloc vide.
    vd.VdS.communes.clear(); fichier = null;
    const el4 = { innerHTML: "x" };
    await vd.verdictReperes({ insee: "01002", ll: [46, 5], type: "A", el: el4 });
    assert.equal(el4.innerHTML, "");
  } finally { globalThis.fetch = avant; vd.VdS.iris.clear(); vd.VdS.communes.clear(); }
});

// ---- Vue Commune : écart à typologie comparable ----
test("comVvModeleHtml : écarts A–C et F–G à surface et quartier comparables, significativité, réserve", () => {
  const m = { n: 2627, nAC: 596, nDE: 1879, nFG: 152, bAC: Math.log(1.106), vAC: 0.011 ** 2, bFG: Math.log(0.948), vFG: 0.018 ** 2, zone: "iris", nExclus: 43,
    pAC: 596 / 2627, pFG: 152 / 2627 };
  const h = C.comVvModeleHtml(m);
  assert.match(h, /\+8,4 % vs l'ensemble/); assert.match(h, /−7,1 % vs l'ensemble/); // chiffres appliqués aux estimations (Lille)
  assert.match(h, /surface et quartier IRIS comparables/); assert.match(h, /\+10,6 %/); assert.match(h, /−5,2 %/);
  assert.match(h, /vs l'ensemble/); // l'écart appliqué aux estimations est aussi affiché
  assert.match(h, /43 atypiques exclues/); assert.match(h, /pas un effet causal/); assert.doesNotMatch(h, /non significatif/);
  assert.match(C.comVvModeleHtml({ ...m, bFG: Math.log(0.98) }), /−2 %<\/b> vs D–E \(non significatif\)/);
  assert.match(C.comVvModeleHtml({ ...m, nFG: 12 }), /F–G : non calculé/);
  assert.match(C.comVvModeleHtml({ ...m, zone: "" }), /à surface comparable/);
  assert.equal(C.comVvModeleHtml(null), ""); assert.equal(C.comVvModeleHtml({ n: 0 }), "");
});
