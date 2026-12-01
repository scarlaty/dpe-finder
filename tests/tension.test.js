// Tension locative (js/tension.js) : zone tendue (zonage TLV, API tabulaire data.gouv) et recensement INSEE (API Melodi).
// Fixtures : réponses réelles réduites (tests/fixtures/tension) : Melodi (recensements 2012, 2017, 2023) et zonage TLV.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const T = require("../js/tension.js");

const racine = path.join(__dirname, "..");
const fx = insee => JSON.parse(fs.readFileSync(path.join(__dirname, "fixtures", "tension", `melodi-${insee}.json`), "utf8"));
const proche = (a, b, eps = 0.01) => assert.ok(Math.abs(a - b) < eps, `${a} ≉ ${b}`);
const charger = insee => { const f = fx(insee); return { geos: T.tenGeos(insee), serie: T.tenParseObs(f.serie, "serie"), logement: T.tenParseObs(f.logement, "logement") }; };

// ---- Territoires et URL ----------------------------------------------------------------------------------------------------
test("tenGeos : commune, département, France ; codes invalides", () => {
  assert.deepEqual(T.tenGeos("59350").map(g => g.cle), ["COM-59350", "DEP-59", "FRANCE-F"]);
  assert.deepEqual(T.tenGeos("2a004").map(g => g.cle), ["COM-2A004", "DEP-2A", "FRANCE-F"]);
  assert.deepEqual(T.tenGeos("97101").map(g => g.cle), ["COM-97101", "DEP-971", "FRANCE-F"]);
  assert.deepEqual(T.tenGeos("75056").map(g => g.cle), ["COM-75056", "FRANCE-F"]); // Paris : département = commune
  assert.deepEqual(T.tenGeos(""), []);
  assert.deepEqual(T.tenGeos("5935"), []);
  assert.deepEqual(T.tenGeos("2C004"), []);
});

test("tenGeos : arrondissements PLM (arrondissement, ville, département sauf Paris)", () => {
  assert.deepEqual(T.tenGeos("75111").map(g => [g.cle, g.role]), [["ARM-75111", "cible"], ["COM-75056", "ville"], ["FRANCE-F", "france"]]);
  assert.deepEqual(T.tenGeos("69383").map(g => g.cle), ["ARM-69383", "COM-69123", "DEP-69", "FRANCE-F"]);
  assert.deepEqual(T.tenGeos("13216").map(g => g.cle), ["ARM-13216", "COM-13055", "DEP-13", "FRANCE-F"]);
  assert.deepEqual(T.tenGeos("13217").map(g => g.cle), ["COM-13217", "DEP-13", "FRANCE-F"]); // hors plage : commune ordinaire
  assert.equal(T.tenParent("75120").code, "75056");
  assert.equal(T.tenParent("75100"), null);
  assert.equal(T.tenParent("69123"), null);
});

test("tenMelodiUrl : GEO répété, filtres du jeu, sans millésime géographique", () => {
  const geos = T.tenGeos("69383");
  const u = T.tenMelodiUrl("DS_RP_SERIE_HISTORIQUE", geos);
  assert.match(u, /^https:\/\/api\.insee\.fr\/melodi\/data\/DS_RP_SERIE_HISTORIQUE\?GEO=ARM-69383&GEO=COM-69123&GEO=DEP-69&GEO=FRANCE-F&/);
  assert.match(u, /RP_MEASURE=POP&RP_MEASURE=DWELLINGS/);
  const l = T.tenMelodiUrl("DS_RP_LOGEMENT_PRINC", geos);
  assert.match(l, /OCS=DW_MAIN&TDW=_T/);
  assert.doesNotMatch(l, /TSH=/); // tous les statuts d'occupation
  assert.match(l, /maxResult=1000$/);
});

test("tenGeoCle : millésime géographique retiré", () => {
  assert.deepEqual(T.tenGeoCle("2026-COM-59350"), { cle: "COM-59350", geoAn: 2026 });
  assert.deepEqual(T.tenGeoCle("FRANCE-F"), { cle: "FRANCE-F", geoAn: null });
});

// ---- Analyse des réponses Melodi ----------------------------------------------------------------------------------------------
test("tenParseObs : série historique et statut d'occupation (Lille, réponse réelle)", () => {
  const { serie, logement } = charger("59350");
  assert.equal(serie.geoAn, 2026);
  const l23 = serie.par["COM-59350"][2023];
  proche(l23.log, 146030.98); proche(l23.vac, 11721.33); proche(l23.rs, 4951.14); proche(l23.rp, 129358.51);
  assert.equal(l23.pop, 238246);
  const o23 = logement.par["COM-59350"][2023];
  proche(o23.loc, 90769.07); proche(o23.hlm, 25456.39); proche(o23.prive, 47891.12); proche(o23.meuble, 17421.56); proche(o23.rp, 129358.51);
  proche(o23.loc, o23.prive + o23.meuble + o23.hlm, 0.1); // locataires = privé vide + meublé + HLM
  assert.ok(serie.par["DEP-59"] && serie.par["FRANCE-F"]);
});

test("tenParseObs : observation ventilée par une autre dimension ignorée ; réponse invalide refusée", () => {
  const obs = (dims, v) => ({ dimensions: { GEO: "2026-COM-01001", FREQ: "A", TIME_PERIOD: "2023", RP_MEASURE: "DWELLINGS", OCS: "DW_MAIN", ...dims }, measures: { OBS_VALUE_NIVEAU: { value: v } } });
  const r = T.tenParseObs({ observations: [obs({ TSH: "200", TDW: "_T" }, 50), obs({ TSH: "200", TDW: "1" }, 30), obs({ TSH: "_T" }, 100), obs({ TSH: "999" }, 7), obs({ TSH: "221" }, "x")] }, "logement");
  assert.deepEqual(r.par["COM-01001"][2023], { loc: 50, rp: 100 });
  assert.throws(() => T.tenParseObs({}, "serie"), /inattendue/);
  assert.throws(() => T.tenParseObs(null, "serie"), /inattendue/);
  assert.deepEqual(T.tenParseObs({ observations: [] }, "serie"), { geoAn: null, par: {} });
});

// ---- Indicateurs --------------------------------------------------------------------------------------------------------------
test("tenIndicateurs : Lille 2023, évolution 2017→2023 (et non 2012), parts en %", () => {
  const { serie, logement } = charger("59350");
  const c = T.tenIndicateurs(serie, logement, "COM-59350");
  assert.equal(c.an, 2023); assert.equal(c.anLog, 2023);
  proche(c.vac, 8.027); proche(c.rs, 3.390); proche(c.loc, 70.168); proche(c.hlm, 19.679);
  assert.equal(c.anPrec, 2017); proche(c.vacPrec, 9.287);
  assert.equal(c.pop.an0, 2017); assert.equal(c.pop.an1, 2023);
  assert.equal(c.pop.p0, 232787); assert.equal(c.pop.p1, 238246);
  proche(c.pop.evo, 2.345); proche(c.pop.evoAn, 0.387);
  const f = T.tenIndicateurs(serie, logement, "FRANCE-F");
  proche(f.vac, 7.8, 0.1); proche(f.loc, 40.3, 0.1);
});

test("tenIndicateurs : Paris 11e (arrondissement) et Paris ville", () => {
  const { serie, logement } = charger("75111");
  const a = T.tenIndicateurs(serie, logement, "ARM-75111"), p = T.tenIndicateurs(serie, logement, "COM-75056");
  proche(a.vac, 12.1, 0.1); proche(p.vac, 9.9, 0.1);
  assert.ok(a.pop.evoAn < 0 && p.pop.evoAn < 0);
  assert.ok(a.log < p.log);
});

test("tenIndicateurs : territoire sans données (Mayotte), statut d'occupation absent, dénominateur nul", () => {
  const { serie, logement } = charger("97611");
  const m = T.tenIndicateurs(serie, logement, "COM-97611");
  assert.equal(m.an, null); assert.equal(m.vac, null); assert.equal(m.loc, null); assert.equal(m.pop, null);
  const l = charger("59350");
  const sansLog = T.tenIndicateurs(l.serie, null, "COM-59350");
  assert.equal(sansLog.loc, null); assert.equal(sansLog.hlm, null); proche(sansLog.vac, 8.027);
  assert.equal(T.tenPart(5, 0), null); assert.equal(T.tenPart(null, 10), null); assert.equal(T.tenPart(1, 4), 25);
  // une seule année : pas d'évolution
  const s1 = { par: { X: { 2023: { log: 10, vac: 1, pop: 20 } } } };
  const i1 = T.tenIndicateurs(s1, null, "X");
  assert.equal(i1.pop.an0, null); assert.equal(i1.pop.evoAn, null); assert.equal(i1.anPrec, null);
});

test("tenAnRef : année la plus récente au moins 5 ans avant", () => {
  const p = { 2012: { pop: 1 }, 2017: { pop: 1 }, 2019: { pop: 1 }, 2023: { pop: 1 } };
  assert.equal(T.tenAnRef(p, "pop", 2023), 2017);
  assert.equal(T.tenAnRef(p, "pop", 2016), null);
  assert.equal(T.tenDerniere(p, "pop"), 2023);
  assert.equal(T.tenDerniere({}, "pop"), null);
});

// ---- Formats, comparaisons, lecture -------------------------------------------------------------------------------------------
test("tenPct : virgule décimale, signe, absent", () => {
  assert.equal(T.tenPct(8.0266), "8,0 %");
  assert.equal(T.tenPct(0.387, { signe: true }), "+0,4 %");
  assert.equal(T.tenPct(-1.02, { signe: true }), "−1,0 %");
  assert.equal(T.tenPct(-0.01, { signe: true }), "0,0 %");
  assert.equal(T.tenPct(null), "–");
  assert.equal(T.tenPct(NaN), "–");
});

test("tenComparer : seuils sur les valeurs affichées (arrondies)", () => {
  assert.equal(T.tenComparer(8.04, 7.55, 0.5), "proche");     // 8,0 contre 7,6 : 0,4 point
  assert.equal(T.tenComparer(8.04, 7.54, 0.5), "plus");       // 8,0 contre 7,5 : 0,5 point
  assert.equal(T.tenComparer(3, 9, 1), "moins");
  assert.equal(T.tenComparer(null, 9, 1), null);
});

test("tenLecture : phrases neutres comparées au département, puis à la ville pour un arrondissement", () => {
  const l = charger("59350");
  const inds = l.geos.map(g => T.tenIndicateurs(l.serie, l.logement, g.cle));
  const ref = T.tenRef(l.geos, inds);
  assert.equal(ref.court, "département (59)");
  const ph = T.tenLecture(inds[0], ref);
  assert.equal(ph.length, 4);
  assert.match(ph[0], /^La part de logements vacants est supérieure à celle du département \(59\) \(8,0 % contre 7,1 %, \+0,9 point\)\.$/);
  assert.match(ph[2], /résidences principales louées est supérieure .*\+25,8 points/);
  assert.equal(ph[3], "Entre 2017 et 2023, la population a augmenté de 0,4 % par an en moyenne (département (59) : +0,1 % par an).");
  const p = charger("75111");
  const ip = p.geos.map(g => T.tenIndicateurs(p.serie, p.logement, g.cle));
  const rp = T.tenRef(p.geos, ip);
  assert.equal(rp.court, "Paris");
  assert.match(T.tenLecture(ip[0], rp)[0], /celle de Paris \(ville entière\)/);
  assert.deepEqual(T.tenLecture(null, rp), []);
  // aucun mot de jugement (« attractif », « tendu », « bon »…)
  for (const t of ph) assert.doesNotMatch(t, /attracti|bon |mauvais|risqu|tendu|investi/i);
});

test("tenLignes : libellés et unités explicites, millésime du statut d'occupation signalé s'il diffère", () => {
  const ind = { an: 2023, anLog: 2017, vac: 1, rs: 2, loc: 3, hlm: 4, pop: { an0: 2017, an1: 2023, evoAn: 0.5 } };
  const L = T.tenLignes([ind, { ...ind, vac: 9 }]);
  assert.deepEqual(L.map(x => x.k), ["vac", "rs", "loc", "hlm", "pop"]);
  assert.equal(L[0].unite, "% des logements");
  assert.equal(L[2].unite, "% des résidences principales");
  assert.match(L[2].lib, /\(recensement 2017\)/);
  assert.equal(L[4].lib, "Évolution de la population 2017–2023");
  assert.deepEqual(L[0].val, [1, 9]);
});

test("tenErreurInsee : territoire inconnu (code fusionné) et autres erreurs", () => {
  assert.match(T.tenErreurInsee(400, "Aucun territoire trouvé pour COM-69152-2026"), /fusion/);
  assert.equal(T.tenErreurInsee(503, ""), "INSEE HTTP 503");
});

// ---- Rotation -----------------------------------------------------------------------------------------------------------------
test("tenRotation : années complètes (tolérance de 15 jours aux bornes), appartements + maisons", () => {
  const data = { periode: { debut: "2021-02-01", fin: "2024-06-30" },
    types: { A: { annees: [{ annee: 2021, n: 999 }, { annee: 2022, n: 100 }, { annee: 2023, n: 120 }, { annee: 2024, n: 50 }] }, M: { annees: [{ annee: 2022, n: 20 }, { annee: 2023, n: 0 }] } } };
  const r = T.tenRotation(data, 12000, 2023);
  assert.equal(r.an0, 2022); assert.equal(r.an1, 2023); assert.equal(r.nAnnees, 2);
  assert.equal(r.ventesAn, 120); proche(r.taux, 1);
  assert.equal(r.anLog, 2023);
  // première vente le 4 janvier, dernière le 30 décembre (jours fériés) : années complètes
  const ferie = T.tenRotation({ ...data, periode: { debut: "2021-01-04", fin: "2024-12-30" } }, 12000);
  assert.equal(ferie.an0, 2021); assert.equal(ferie.an1, 2024); assert.equal(ferie.nAnnees, 4);
  assert.equal(T.tenRotation({ ...data, periode: { debut: "2021-01-16", fin: "2024-12-15" } }, 12000).an0, 2022);
  assert.equal(T.tenRotation({ ...data, periode: { debut: "2023-02-01", fin: "2023-11-30" } }, 12000), null);
  assert.equal(T.tenRotation(data, 0), null);
  assert.equal(T.tenRotation(null, 100), null);
  assert.equal(T.tenRotation({ periode: { debut: "x", fin: "y" }, types: {} }, 100), null);
});

// ---- Zones tendues (zonage « TLV » du ministère, API tabulaire data.gouv) ------------------------------------------------------
const ZTF = JSON.parse(fs.readFileSync(path.join(__dirname, "fixtures", "tension", "zonage-tlv.json"), "utf8"));

test("tenZtRessource : CSV « Zonage TLV » le plus récent du jeu (le PDF du décret est ignoré)", () => {
  assert.deepEqual(T.tenZtRessource(ZTF.jeu), { id: "efe71da1-15f8-4526-bcb8-5b9a9419c58c", maj: "2025-12-30", perime: false });
  const plusRecent = { resources: [...ZTF.jeu.resources, { id: "neuf", format: "csv", title: "Zonage TLV 2027", last_modified: "2027-01-05T00:00:00" }] };
  assert.equal(T.tenZtRessource(plusRecent).id, "neuf");
  assert.equal(T.tenZtRessource({ resources: [{ id: "x", format: "pdf", title: "Zonage TLV" }] }), null);
  assert.equal(T.tenZtRessource(null), null);
});

test("tenZtColonnes : code commune et zonage le plus récent (dernière colonne « Zonage TLV »)", () => {
  assert.deepEqual(T.tenZtColonnes(ZTF.header), { code: "CODGEO25", zone: "Zonage TLV post décret 22/12/2025" });
  assert.deepEqual(T.tenZtColonnes(["CODGEO26", "Zonage TLV 2023", "Zonage TLV 2027"]), { code: "CODGEO26", zone: "Zonage TLV 2027" });
  assert.equal(T.tenZtColonnes(["INSEE", "Zonage TLV 2023"]), null);
  assert.equal(T.tenZtColonnes(null), null);
});

test("tenZtCategorie / tenZtLigne : catégories du fichier réel, valeur inconnue non interprétée", () => {
  const cols = T.tenZtColonnes(ZTF.header);
  const cat = c => T.tenZtLigne(ZTF.lignes[c], cols).cat;
  assert.equal(cat("75056"), "agglo");        // Paris
  assert.equal(cat("59350"), "agglo");        // Lille
  assert.equal(cat("01045"), "touristique");  // Birieux
  assert.equal(cat("26274"), null);           // Rochefourchat
  assert.equal(cat("74037"), null);           // Boëge : retirée par le décret du 22/12/2025 (zone tendue en 2023)
  assert.equal(ZTF.lignes["74037"]["Zonage TLV 2023"], "1. Zone tendue");
  assert.equal(T.tenZtLigne(null, cols), null);
  assert.equal(T.tenZtCategorie("4. Autre"), undefined);
  assert.equal(T.tenZtCategorie(""), undefined);
  assert.deepEqual(ZTF.absent.data, []); // code disparu (69152) : aucune ligne
});

test("tenZtCode : arrondissement → ville", () => {
  assert.equal(T.tenZtCode("75111"), "75056");
  assert.equal(T.tenZtCode("69383"), "69123");
  assert.equal(T.tenZtCode("13216"), "13055");
  assert.equal(T.tenZtCode("2a004"), "2A004");
});

test("tenRelocActif : encadrement de l'évolution des loyers daté (décret annuel)", () => {
  assert.equal(T.tenRelocActif(new Date(2026, 11, 1)), true);
  assert.equal(T.tenRelocActif(new Date(2027, 6, 31)), true);
  assert.equal(T.tenRelocActif(new Date(2027, 7, 1)), false);
  assert.match(T.TEN_RELOC.fin, /^\d{4}-\d{2}-\d{2}$/);
});

test("tenZoneHtml : textes par catégorie, arrondissement, commune absente, valeur inconnue, échappement", () => {
  const base = { colonne: "Zonage TLV post décret 22/12/2025", maj: "2025-12-30", absent: false };
  const a = T.tenZoneHtml({ ...base, cat: "agglo", valeur: "1. Zone tendue" }, "75111");
  assert.match(a, /Zone tendue<\/span> \(statut de Paris, publié pour la ville entière\)/);
  assert.match(a, /préavis d'un mois/);
  assert.match(a, /fichier du 30\/12\/2025/);
  const t = T.tenZoneHtml({ ...base, cat: "touristique", valeur: "2." }, "01045");
  assert.match(t, /ni le préavis réduit/);
  assert.doesNotMatch(t, /statut de/);
  assert.match(T.tenZoneHtml({ ...base, cat: null, valeur: "3." }, "26274"), /Hors zone tendue.*trois mois/);
  assert.match(T.tenZoneHtml({ ...base, cat: undefined, absent: true, valeur: "" }, "69152"), /absente du fichier de zonage \(code INSEE 69152/);
  assert.match(T.tenZoneHtml({ ...base, cat: undefined, valeur: "<b>?" }, "59350"), /« &lt;b&gt;\? » non reconnue/);
  assert.equal(T.tenZoneHtml(null, "59350"), "");
});

test("tension.js est chargé par index.html, avant investir.js et commune.js", () => {
  const html = fs.readFileSync(path.join(racine, "index.html"), "utf8");
  const s = [...html.matchAll(/<script\s+src="(js\/[^"]+\.js)"/g)].map(m => m[1]);
  assert.ok(s.indexOf("js/tension.js") > -1);
  assert.ok(s.indexOf("js/tension.js") < s.indexOf("js/investir.js"));
  assert.ok(s.indexOf("js/tension.js") < s.indexOf("js/commune.js"));
  assert.match(html, /href="css\/tension\.css"/);
});

test("tenRef : repère sans données ignoré (ville → département → France)", () => {
  const geos = T.tenGeos("69383");
  const vide = { an: null }, plein = { an: 2023 };
  assert.equal(T.tenRef(geos, [plein, vide, plein, plein]).court, "département (69)");
  assert.equal(T.tenRef(geos, [plein, vide, vide, plein]).court, "France");
  assert.equal(T.tenRef(geos, [plein, vide, vide, vide]), null);
});

test("tenDerniere ignore les valeurs nulles (années non recensées)", () => {
  assert.equal(T.tenDerniere({ 1968: { log: 0 }, 2023: { log: 10 } }, "log"), 2023);
  assert.equal(T.tenAnRef({ 1968: { pop: 0 }, 2023: { pop: 10 } }, "pop", 2023), null);
});

// ---- Réseau (fetch et cache simulés) ------------------------------------------------------------------------------------------
// tension.js lit fetch, cacheGet, cacheSet, cacheKey sur l'objet global (scripts classiques) : on les remplace le temps d'un test.
async function avecReseau(repondre, fn) {
  const sauve = { fetch: globalThis.fetch, cacheGet: globalThis.cacheGet, cacheSet: globalThis.cacheSet };
  const appels = [], cache = new Map(), ecritures = [];
  globalThis.fetch = async u => {
    appels.push(String(u));
    const r = await repondre(String(u));
    if (r instanceof Error) throw r;
    const status = r && r.status || 200, corps = r && "corps" in r ? r.corps : r;
    return { ok: status < 400, status, json: async () => corps, text: async () => typeof corps === "string" ? corps : JSON.stringify(corps) };
  };
  globalThis.cacheGet = async k => cache.get(k);
  globalThis.cacheSet = async (k, v, ttl) => { ecritures.push({ k, ttl }); cache.set(k, v); return true; };
  try { return await fn({ appels, cache, ecritures }); }
  finally { Object.assign(globalThis, sauve); for (const [k, v] of Object.entries(sauve)) if (v === undefined) delete globalThis[k]; }
}
const obsN = n => Array.from({ length: n }, () => ({ dimensions: { GEO: "2026-COM-01001", TIME_PERIOD: "2023", RP_MEASURE: "POP", OCS: "_T" }, measures: { OBS_VALUE_NIVEAU: { value: 1 } } }));

test("tenMelodi : une page pleine déclenche la page suivante ; au-delà de 5 pages, erreur ; 400 lisible", async () => {
  await avecReseau(u => ({ observations: obsN(/page=2/.test(u) ? 3 : 1000) }), async ({ appels }) => {
    const r = await T.tenMelodi("https://api.insee.fr/melodi/data/X?GEO=COM-01001&maxResult=1000");
    assert.equal(r.observations.length, 1003);
    assert.equal(appels.length, 2); assert.match(appels[1], /&page=2$/);
  });
  await avecReseau(() => ({ observations: obsN(1000) }), async ({ appels }) => {
    await assert.rejects(T.tenMelodi("https://x/?a=1"), /trop volumineuse/);
    assert.equal(appels.length, 5);
  });
  await avecReseau(() => ({ status: 400, corps: "Aucun territoire trouvé pour COM-69152-2026" }), async () => {
    await assert.rejects(T.tenMelodi("https://x/?a=1"), /fusion/);
  });
});

test("tenChargerInsee : résultat partiel ni mémorisé ni mis en cache ; complet mis en cache puis relu", async () => {
  const f = fx("59350");
  let logementKo = true;
  await avecReseau(u => /LOGEMENT_PRINC/.test(u) ? (logementKo ? new TypeError("Failed to fetch") : f.logement) : f.serie, async ({ appels, ecritures }) => {
    const a = await T.tenChargerInsee("59350");
    assert.equal(a.logement, null); assert.equal(a.logementErr, "Failed to fetch");
    proche(T.tenIndicateurs(a.serie, a.logement, "COM-59350").vac, 8.027);
    assert.equal(ecritures.length, 0);
    logementKo = false;
    const b = await T.tenChargerInsee("59350");      // nouvel essai : nouvelles requêtes (pas de mémoire du partiel)
    assert.equal(appels.length, 4); assert.ok(b.logement); assert.equal(b.logementErr, "");
    assert.equal(ecritures.length, 1); assert.match(ecritures[0].k, /ten\|v1\|rp\|COM-59350,DEP-59,FRANCE-F/);
    T.tenMem.clear();
    const c = await T.tenChargerInsee("59350");      // relu dans le cache : aucune requête
    assert.equal(appels.length, 4); assert.ok(c.logement);
  });
  T.tenMem.clear();
});

test("tenZtSource / tenChargerZone : ressource du jeu, repli non mis en cache, commune absente, format inattendu", async () => {
  const tab = u => {
    if (/\/profile\/$/.test(u)) return { profile: { header: ZTF.header } };
    const m = /CODGEO25__exact=([0-9AB]+)/.exec(u);
    if (m) return { data: ZTF.lignes[m[1]] ? [ZTF.lignes[m[1]]] : [] };
    throw new Error("URL inattendue " + u);
  };
  T.tenMem.clear();
  await avecReseau(u => /datasets/.test(u) ? ZTF.jeu : tab(u), async ({ ecritures }) => {
    const z = await T.tenChargerZone("75111");      // arrondissement → Paris
    assert.equal(z.cat, "agglo"); assert.equal(z.maj, "2025-12-30"); assert.equal(z.doute, false);
    const a = await T.tenChargerZone("69152");
    assert.equal(a.absent, true); assert.equal(a.cat, undefined);
    assert.ok(ecritures.some(e => /zt-source/.test(e.k)));
  });
  T.tenMem.clear();
  await avecReseau(u => /datasets/.test(u) ? new TypeError("Failed to fetch") : tab(u), async ({ appels, ecritures }) => {
    const z = await T.tenChargerZone("59350");
    assert.equal(z.cat, "agglo"); assert.equal(z.doute, true);            // repli : signalé…
    assert.ok(appels.some(u => u.includes(T.TEN_ZT_RES)));
    assert.equal(ecritures.length, 0);                                     // …et jamais figé dans le cache
  });
  T.tenMem.clear();
  await avecReseau(u => /datasets/.test(u) ? ZTF.jeu : { profile: { header: ["INSEE", "Zone"] } }, async () => {
    await assert.rejects(T.tenChargerZone("01045"), /format du fichier de zonage inattendu/);
  });
  T.tenMem.clear();
});

test("tenZtRessource : jeu modifié après le fichier retenu → source douteuse", () => {
  const r = T.tenZtRessource({ ...ZTF.jeu, last_update: "2027-01-10T00:00:00" });
  assert.equal(r.perime, true);
  assert.equal(T.tenZtRessource({ ...ZTF.jeu, last_update: "2025-12-30T09:48:00" }).perime, false);
  assert.equal(T.tenZtRessource({ resources: [{ id: "t", format: "csv", title: "Zonage TVLH 2027", last_modified: "2027-01-02" }] }).id, "t");
  assert.match(T.tenZoneHtml({ cat: "agglo", valeur: "1.", colonne: "c", maj: "", doute: true }, "59350"), /Source peut-être dépassée/);
});
