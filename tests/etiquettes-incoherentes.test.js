// Étiquettes énergie / GES incohérentes (énergie meilleure que GES) : depuis juillet 2021, l'étiquette du DPE est la plus mauvaise
// des deux classes ; la recherche se fait sur la classe GES, sur le site (buildParams, filtre, score) comme dans l'extension
// (lib/recherche.js, core/dpe.js, panneau). Cas réel du 03/12/2026 : annonce PAP Lille 59000, 47 m², « énergie D, GES E ».
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const R = require("../js/rules.js");

const RACINE = path.join(__dirname, "..");
const lire = f => fs.readFileSync(path.join(RACINE, f), "utf8");

// buildParams du site (partie « requête » de js/search.js, avec js/rules.js), comme tests/search-api.test.js
function siteApi() {
  const search = lire("js/search.js"), cut = search.indexOf("// Formulaire : champs");
  const ctx = vm.createContext({ URLSearchParams, Math, Number, String, Set, Array, Error, FIELDS: ["numero_dpe"], MAX: 500 });
  vm.runInContext(lire("js/rules.js") + "\n" + search.slice(0, cut) + "\nthis.api = { buildParams };", ctx);
  return ctx.api;
}
// Copies de l'extension (service worker) : lib/recherche.js + core/annonce.js + core/dpe.js
function extension() {
  const ctx = vm.createContext({ URL, URLSearchParams, Intl, console, Date, Math, JSON });
  for (const f of ["extension/lib/recherche.js", "extension/core/annonce.js", "extension/core/dpe.js"]) vm.runInContext(lire(f), ctx, { filename: f });
  return ctx;
}
const S = siteApi(), X = extension();
const json = v => JSON.parse(JSON.stringify(v));
const etiqIn = (d, api = S) => api.buildParams(d).get("etiquette_dpe_in");

// Annonce sans consommation chiffrée, 47 ± 2 m² : consommation limitée à la plage de la classe D (consoClasseAnnonce)
const MSG_DE_CONSO = () => MSG_DE + " Consommation non chiffrée dans l'annonce : D y est sans doute la classe de consommation seule, recherche limitée à 148 – 250 kWh/m²/an (classe D, avec la marge du recalcul 2026).";
const MSG_DE = "Annonce incohérente : énergie D meilleure que GES E ; depuis juillet 2021 l'étiquette du DPE est la plus mauvaise des deux : recherche en E (si c'est le GES de l'annonce qui est faux, le DPE du bien peut manquer).";

test("etiquettesIncoherentes : D/E incohérent (recherche en E), E/D et égalité cohérents, A/G, lettres absentes ou invalides", () => {
  assert.deepEqual(R.etiquettesIncoherentes("D", "E"), { energie: "D", ges: "E", etiq: "E", message: MSG_DE });
  assert.equal(R.etiquettesIncoherentes("E", "D"), null);
  assert.equal(R.etiquettesIncoherentes("E", "E"), null);
  assert.equal(R.etiquettesIncoherentes("A", "G").etiq, "G");
  assert.equal(R.etiquettesIncoherentes("G", "A"), null);
  assert.equal(R.etiquettesIncoherentes(" d ", "e").etiq, "E"); // casse et espaces
  for (const [e, g] of [["D", ""], ["", "E"], [undefined, "E"], ["D", null], ["H", "E"], ["D", "Z"], ["DE", "F"], ["D", "EF"]])
    assert.equal(R.etiquettesIncoherentes(e, g), null, `${e}/${g}`);
  assert.equal(R.etiqRecherche({ etiq: "D", etiqGes: "E" }), "E");
  assert.equal(R.etiqRecherche({ etiq: "E", etiqGes: "D" }), "E");
  assert.equal(R.etiqRecherche({ etiq: "D" }), "D");
  assert.equal(R.etiqRecherche({ etiqGes: "E" }), undefined);
  assert.equal(R.etiqRecherche(null), undefined);
});

test("buildParams : incohérent → étiquette = classe GES, sans élargissement ; cohérent → élargissement du recalcul 2026 inchangé", () => {
  // Cas PAP du 03/12/2026 : avant, etiquette_dpe_in=B,C,D & etiquette_ges_eq=E (aucun DPE possible)
  const pap = { loc: "59000", type: "appartement", surf: "47", surfTol: "2", etiq: "D", etiqGes: "E" };
  const p = S.buildParams(pap);
  assert.equal(p.get("etiquette_dpe_in"), "E");
  assert.equal(p.get("etiquette_ges_eq"), "E");
  assert.equal(p.get("code_postal_ban_in"), "59000");
  assert.equal(p.get("surface_habitable_logement_gte"), "45");
  assert.equal(p.get("surface_habitable_logement_lte"), "49");
  assert.equal(etiqIn({ loc: "69", etiq: "A", etiqGes: "G" }), "G");
  assert.equal(etiqIn({ loc: "69", etiq: "F", etiqGes: "G" }), "G");
  // Cohérent (énergie ≥ GES) : jusqu'à 2 classes meilleures que l'annonce (recalcul 2026), comme avant
  assert.equal(etiqIn({ loc: "69", etiq: "E", etiqGes: "D" }), "C,D,E");
  assert.equal(etiqIn({ loc: "69", etiq: "E", etiqGes: "E" }), "C,D,E");
  assert.equal(etiqIn({ loc: "69", etiq: "G", etiqGes: "A" }), "E,F,G");
  assert.equal(etiqIn({ loc: "69", etiq: "D" }), "B,C,D");                                   // GES absent
  assert.equal(etiqIn({ loc: "69", etiqGes: "E" }), null);                                   // étiquette DPE absente : rien d'ajouté
  assert.equal(S.buildParams({ loc: "69", etiqGes: "E" }).get("etiquette_ges_eq"), "E");
  assert.equal(etiqIn({ loc: "69", etiq: "D", etiqGes: "X" }), "B,C,D");                     // GES invalide : ignoré
});

test("filtre, score et origine : la ligne en E est retenue et notée comme une correspondance d'étiquette exacte", () => {
  const d = { loc: "59000", surf: "47", surfTol: "2", etiq: "D", etiqGes: "E" };
  const e = { numero_dpe: "2459E0000001A", surface_habitable_logement: 47, etiquette_dpe: "E", etiquette_ges: "E", date_etablissement_dpe: "2024-03-01",
    date_derniere_modification_dpe: "2024-03-01", conso_5_usages_par_m2_ep: 240, conso_5_usages_par_m2_ef: 230, emission_ges_5_usages_par_m2: 55 };
  assert.equal(R.rowMatchesForm(e, d), true);
  assert.equal(R.rowMatchesForm(e, { ...d, etiqGes: "" }), false);                            // sans la règle : écartée (D attendu)
  assert.equal(R.scoreDpe(e, d), 100);                                                         // surface, DPE E = E, GES E = E
  assert.equal(R.matchInfo(e, d).via, "actuelle");
  // Cohérent E/D : inchangé (l'étiquette D de la ligne reste à une classe)
  assert.equal(R.scoreDpe({ ...e, etiquette_dpe: "D", etiquette_ges: "D" }, { etiq: "E", etiqGes: "D" }), 75);
});

test("recalcul 2026 : l'étiquette reste au moins égale à la classe GES (il n'abaisse que l'EP) ; un DPE recalculé est retrouvé", () => {
  // Pour toute EP / GES (surface ≥ 40 m², seuils ordinaires et altitude) : étiquette ≥ classe GES, et l'EP d'avant (plus haute) ne
  // donne jamais une étiquette meilleure que l'EP recalculée.
  const rang = (v, seuils) => { const i = seuils.findIndex(t => v < t); return i < 0 ? 6 : i; };
  for (const alt of [undefined, "supérieur à 800m"]) {
    const gs = alt ? R.RULES_GES_SEUILS_ALT : R.RULES_GES_SEUILS;
    for (let ep = 0; ep <= 600; ep += 7) for (let ges = 0; ges <= 130; ges += 3) {
      const l = "ABCDEFG".indexOf(R.etiquetteDouble(ep, ges, 60, alt)), lAvant = "ABCDEFG".indexOf(R.etiquetteDouble(ep * 2.3 / 1.9, ges, 60, alt));
      assert.ok(l >= rang(ges, gs), `${ep}/${ges}/${alt}`);
      assert.ok(lAvant >= l, `${ep}/${ges}/${alt}`);
    }
  }
  // DPE tout électrique de 2023 recalculé (B, GES A ; C avant) : annonce cohérente « C, GES A » → C,B,A cherchés, ligne retenue
  const ELEC = { numero_dpe: "2369E0958357Q", date_etablissement_dpe: "2023-03-22", date_derniere_modification_dpe: "2026-01-12", surface_habitable_logement: 68.8,
    etiquette_dpe: "B", etiquette_ges: "A", conso_5_usages_par_m2_ep: 101.8, conso_5_usages_par_m2_ef: 53, emission_ges_5_usages_par_m2: 3 };
  const d = { loc: "69003", etiq: "C", etiqGes: "A" };
  assert.equal(R.etiquettesIncoherentes(d.etiq, d.etiqGes), null);
  assert.equal(etiqIn(d), "A,B,C");
  assert.equal(R.rowMatchesForm(ELEC, d), true);
  assert.equal(R.matchInfo(ELEC, d).via, "avant2026");
  // Annonce électrique affichant l'EP recalculée « B » et un GES « C » (classe énergie seule) : étiquette = C, cherchée en C seul
  assert.equal(etiqIn({ loc: "69003", etiq: "B", etiqGes: "C" }), "C");
});

test("extension : même requête que le site (lib/recherche.js), incohérence transmise au panneau, pas de « trop » sans DPE retenu", () => {
  const a = { cp: "59000", type: "appartement", surface: 47, dpe: "D", ges: "E" }; // annonce PAP lue (sans consommation ni émissions)
  const d = json(X.dpeCriteres(a));
  assert.deepEqual(d, { loc: "59000", type: "appartement", surf: "47", etiq: "D", etiqGes: "E", consoTol: "1", gesTol: "1", surfTol: "2" });
  const u = new URL(X.dpeUrl(d));
  assert.equal(u.searchParams.get("etiquette_dpe_in"), "E");
  assert.equal(u.searchParams.get("etiquette_ges_eq"), "E");
  assert.equal(u.searchParams.get("conso_5_usages_par_m2_ep_gte"), "148"); // classe D (180 × 1,9/2,3, recalcul 2026) …
  assert.equal(u.searchParams.get("conso_5_usages_par_m2_ep_lte"), "250"); // … jusqu'à 250 kWh/m²/an
  const site = Object.fromEntries(S.buildParams(d)), ext = Object.fromEntries(u.searchParams);
  for (const k of ["select", "size"]) { delete site[k]; delete ext[k]; }
  assert.deepEqual(ext, site);
  // Lien « Voir tous les résultats » : les étiquettes lues sont transmises telles quelles (le site signale l'incohérence)
  assert.match(X.extLienRecherche(a), /etiq=D&etiqGes=E/);
  // Classement : aucune ligne → « aucun », incohérence signalée ; lecture tronquée sans DPE retenu → pas « trop »
  const vide = json(X.dpeClasser([], d));
  assert.equal(vide.incoherence, MSG_DE_CONSO()); assert.equal(vide.trop, false); assert.equal(vide.n, 0);
  const autre = { numero_dpe: "2459E0000009Z", surface_habitable_logement: 47, etiquette_dpe: "D", etiquette_ges: "B", date_etablissement_dpe: "2024-03-01",
    date_derniere_modification_dpe: "2024-03-01" };
  const tronque = json(X.dpeClasser([autre], d, { tronque: true }));
  assert.equal(tronque.n, 0); assert.equal(tronque.ecartes, 1); assert.equal(tronque.trop, false);
  // Plusieurs DPE en E semblables (surface seule) : « trop de semblables », incohérence toujours signalée
  const lots = [1, 2, 3].map(i => ({ ...autre, numero_dpe: `2459E000001${i}A`, etiquette_dpe: "E", etiquette_ges: "E" }));
  const trop = json(X.dpeClasser(lots, d));
  assert.equal(trop.trop, true); assert.equal(trop.n, 3); assert.equal(trop.incoherence, MSG_DE_CONSO());
  // Annonce cohérente : pas de message
  assert.equal(json(X.dpeClasser([], X.dpeCriteres({ ...a, dpe: "E", ges: "D" }))).incoherence, null);
});

test("panneau : note d'incohérence, textes « trop de DPE semblables » et « aucun parmi les plus récents lus »", () => {
  const src = lire("extension/content/dpe.js");
  assert.match(src, /res\.incoherence[^\n]*note orange/);
  assert.match(src, /Trop de DPE semblables pour en désigner un/);
  assert.match(src, /res\.trop && nb > 0/);
  assert.match(src, /Aucun DPE compatible parmi les/);
  // Cache du service worker : version des règles dans la clé (anciens résultats, calculés en B,C,D, ignorés)
  assert.match(lire("extension/bg-dpe.js"), /const BGD_REGLES = 3;[^]*JSON\.stringify\(\[BGD_REGLES,/);
});

test("site : avertissement sous les étiquettes du formulaire et message dans le statut des résultats", () => {
  const html = lire("index.html"), js = lire("js/search.js");
  assert.match(html, /<p id="f-etiqWarn" class="hint warn" role="status" hidden><\/p>/);
  assert.match(js, /etiqIncoherenceMessage\(\{ etiq: e\.etiq\.value, etiqGes: e\.etiqGes\.value, conso: e\.conso\.value, surf: e\.surf\.value/);
  assert.match(js, /for \(const k of \["ges", "etiq", "etiqGes", "surf", "conso", "surfTol"\]\)/);
  assert.match(js, /setStatus\(S\.note \+ \(inc \? inc \+ " " : ""\) \+ text, actions\)/);
});

test("réseau réel (facultatif) : la requête corrigée du cas PAP Lille renvoie des DPE", async t => {
  const p = S.buildParams({ loc: "59000", type: "appartement", surf: "47", surfTol: "2", etiq: "D", etiqGes: "E" });
  p.set("size", "1"); p.set("select", "numero_dpe,etiquette_dpe,etiquette_ges");
  let j;
  try {
    const res = await fetch(`https://data.ademe.fr/data-fair/api/v1/datasets/dpe03existant/lines?${p}`, { signal: AbortSignal.timeout(20000) });
    if (!res.ok) throw new Error("HTTP " + res.status);
    j = await res.json();
  } catch (e) { return t.skip("API ADEME injoignable : " + e.message); }
  assert.ok(j.total > 0, `total ${j.total}`);
  assert.ok(j.results.every(r => r.etiquette_dpe === "E" && r.etiquette_ges === "E"));
});
