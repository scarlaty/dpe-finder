// DPE officiels probables du panneau de l'extension : critères envoyés à l'ADEME, requête (buildParams du site), classement (filtre,
// score, confiance, meilleure correspondance du site), service worker simulé (autorisation facultative, cache, pages, débit,
// requête « simple »), câblage du panneau et du menu, documentation.
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const RACINE = path.join(__dirname, "..");
const EXT = path.join(RACINE, "extension");
const manifest = JSON.parse(fs.readFileSync(path.join(EXT, "manifest.json"), "utf8"));
const A = require("../extension/core/annonce.js");
const R = require("../js/rules.js");
const lire = f => fs.readFileSync(path.join(EXT, f), "utf8");
const json = v => JSON.parse(JSON.stringify(v)); // valeurs d'un autre contexte vm → objets ordinaires
const API = "https://data.ademe.fr/data-fair/api/v1/datasets/dpe03existant/lines";
const ORIGINE_DPE = "https://data.ademe.fr/data-fair/api/v1/datasets/dpe03existant/*";

// Copies du site, modèle commun et core/dpe.js dans un même contexte, comme dans le service worker (importScripts).
function charger() {
  const ctx = vm.createContext({ URL, URLSearchParams, Intl, console, Date, Math, JSON });
  for (const f of ["lib/recherche.js", "core/annonce.js", "core/dpe.js"]) vm.runInContext(lire(f), ctx, { filename: f });
  return ctx;
}
const D = charger();
const appel = (nom, ...args) => json(D[nom] ? D[nom](...args) : vm.runInContext(nom, D)(...args));

// buildParams du site (js/search.js, partie « requête », comme tests/search-api.test.js)
function buildParamsSite() {
  const search = fs.readFileSync(path.join(RACINE, "js", "search.js"), "utf8"), cut = search.indexOf("// Formulaire : champs");
  const core = fs.readFileSync(path.join(RACINE, "js", "core.js"), "utf8");
  const FIELDS = new Function(core.slice(core.indexOf("const FIELDS"), core.indexOf("const MAX")) + "return FIELDS;")();
  const ctx = vm.createContext({ URLSearchParams, Math, Number, String, Set, Array, Error, FIELDS, MAX: 500 });
  vm.runInContext(fs.readFileSync(path.join(RACINE, "js", "rules.js"), "utf8") + "\n" + search.slice(0, cut) + "\nthis.api = { buildParams, SEARCH_SELECT };", ctx);
  return ctx.api;
}

const ANNONCE = { site: "lbc", id: "3000000001", url: "https://www.leboncoin.fr/ad/ventes_immobilieres/3000000001", prix: 249900, cp: "37210",
  ville: "Vouvray", type: "appartement", surface: 58, dpe: "D", ges: "B", conso: 182, lat: 47.41, lng: 0.8, description: "texte" };
// Ligne ADEME (champs de DPE_SELECT)
const ligne = (o = {}) => ({ numero_dpe: "2337E0000001A", adresse_ban: "1 Rue Fictive 37210 Vouvray", type_batiment: "appartement",
  surface_habitable_logement: 58, etiquette_dpe: "D", etiquette_ges: "B", conso_5_usages_par_m2_ep: 182, conso_5_usages_par_m2_ef: 150,
  emission_ges_5_usages_par_m2: 9, date_etablissement_dpe: "2024-05-10", date_derniere_modification_dpe: "2024-05-10",
  date_fin_validite_dpe: "2034-05-09", code_departement_ban: "37", ...o });
// DPE établi avant 2026, recalculé en décembre 2025 (électricité 2,3 → 1,9) : valeur d'origine ≈ 181,8 kWh/m²/an, classe D
const ANCIEN = ligne({ numero_dpe: "2337E0000004D", surface_habitable_logement: 57, etiquette_dpe: "C", etiquette_ges: "A",
  conso_5_usages_par_m2_ep: 152, conso_5_usages_par_m2_ef: 85, emission_ges_5_usages_par_m2: 5, date_etablissement_dpe: "2023-01-10",
  date_derniere_modification_dpe: "2025-12-20", date_fin_validite_dpe: "2033-01-09" });

// ---------------------------------------------------------------------------
test("critères : ceux du lien « voir tous les résultats », tolérances par défaut du formulaire du site ; rien d'autre de l'annonce", () => {
  const d = appel("dpeCriteres", ANNONCE);
  const lien = Object.fromEntries(new URLSearchParams(A.extLienRecherche(ANNONCE).split("#/dpe?")[1]));
  assert.deepEqual(d, { ...lien, consoTol: "1", gesTol: "1", surfTol: "2" });
  assert.deepEqual(d, { loc: "37210", type: "appartement", surf: "58", conso: "182", etiq: "D", etiqGes: "B", consoTol: "1", gesTol: "1", surfTol: "2" });
  // Tolérances = valeurs par défaut des champs du formulaire (index.html)
  const html = fs.readFileSync(path.join(RACINE, "index.html"), "utf8");
  for (const [k, v] of Object.entries(json(vm.runInContext("DPE_TOLERANCES", D))))
    assert.equal(new RegExp(`name="${k}"[^>]*value="([^"]+)"`).exec(html)[1], v, k);
  // Ni l'adresse, ni l'identifiant, ni le prix, ni la position de l'annonce
  assert.doesNotMatch(JSON.stringify(d), /leboncoin|3000000001|249900|47\.41|Vouvray|texte/);
  // Recherche impossible ou sans intérêt : pas de code postal (ou code non postal), aucun critère chiffré
  assert.equal(appel("dpeCriteres", { ...ANNONCE, cp: undefined }), null);
  assert.equal(appel("dpeCriteres", { ...ANNONCE, cp: "2A004" }), null);
  assert.equal(appel("dpeCriteres", { cp: "37210", dpe: "D", type: "maison" }), null);
  assert.deepEqual(appel("dpeCriteres", { cp: "37210", surface: 102.456 }), { loc: "37210", surf: "102.46", consoTol: "1", gesTol: "1", surfTol: "2" });
  // Valeurs hostiles ou hors bornes écartées
  assert.deepEqual(appel("dpeCriteres", { cp: "37210&x=1", surface: 50 }), null);
  assert.deepEqual(appel("dpeCriteres", { cp: "37210", surface: 50, dpe: "Z", type: "<b>", conso: -3 }), { loc: "37210", surf: "50", consoTol: "1", gesTol: "1", surfTol: "2" });
});

test("requête : buildParams du site (mêmes filtres), pages de 100 lignes, champs utiles seulement, API ADEME du site", () => {
  const site = buildParamsSite();
  for (const a of [ANNONCE, { ...ANNONCE, conso: undefined }, { ...ANNONCE, gesVal: 9.4, dpe: undefined, ges: undefined, type: "maison" }]) {
    const d = appel("dpeCriteres", a), u = new URL(appel("dpeUrl", d));
    assert.equal(u.origin + u.pathname, API);
    const attendu = Object.fromEntries(site.buildParams(d)), obtenu = Object.fromEntries(u.searchParams);
    delete attendu.select; delete obtenu.select;
    assert.deepEqual(obtenu, attendu, "mêmes filtres et même taille de page que le site");
    assert.equal(u.searchParams.get("size"), "500");
    // Seuls les critères de l'annonce : code postal, type, plages de surface, consommation, émissions, étiquettes
    for (const k of u.searchParams.keys()) assert.match(k, /^(size|select|sort|code_postal_ban_in|type_batiment_eq|surface_habitable_logement_(gte|lte)|conso_5_usages_par_m2_ep_(gte|lte)|emission_ges_5_usages_par_m2_(gte|lte)|etiquette_dpe_in|etiquette_ges_eq)$/, k);
  }
  const sel = new URL(appel("dpeUrl", appel("dpeCriteres", ANNONCE))).searchParams.get("select").split(",");
  for (const c of sel) assert.ok(site.SEARCH_SELECT.includes(c), c); // sous-ensemble des champs demandés par le site
  const p = new URL(appel("dpeUrl", appel("dpeCriteres", ANNONCE))).searchParams;
  assert.equal(p.get("code_postal_ban_in"), "37210"); assert.equal(p.get("etiquette_dpe_in"), "B,C,D"); assert.equal(p.get("etiquette_ges_eq"), "B");
  assert.equal(p.get("conso_5_usages_par_m2_ep_gte"), "149"); assert.equal(p.get("conso_5_usages_par_m2_ep_lte"), "183.5"); // avant recalcul 2026 compris
  assert.equal(p.get("surface_habitable_logement_gte"), "56"); assert.equal(p.get("surface_habitable_logement_lte"), "60");
  // Page suivante : data-fair désigne le jeu par son identifiant interne dans « next » (forme réelle relevée le 02/12/2026) ; seul
  // le curseur « after » est repris, sur l'adresse de la 1re page (API autorisée par la CSP et l'autorisation facultative)
  const base = appel("dpeUrl", appel("dpeCriteres", ANNONCE));
  const reel = "https://data.ademe.fr/data-fair/api/v1/datasets/meg-83tjwtg8dyz4vv7h1dqe/lines?size=500&select=numero_dpe&after=1733961600000%2C%222337E0000001A%22";
  const suite = new URL(appel("dpeSuivante", reel, base));
  assert.equal(suite.origin + suite.pathname, API);
  assert.equal(suite.searchParams.get("after"), '1733961600000,"2337E0000001A"');
  for (const k of new URL(base).searchParams.keys()) assert.equal(suite.searchParams.get(k), new URL(base).searchParams.get(k), k); // mêmes critères
  for (const n of ["https://data.ademe.fr.evil.example/data-fair/api/v1/datasets/x/lines?after=1", "https://evil.example/data-fair/api/v1/datasets/x/lines?after=1",
    "https://data.ademe.fr/data-fair/api/v1/datasets/x/autre?after=1", "https://data.ademe.fr/data-fair/api/v1/datasets/x/lines?size=500", null, 42, "javascript:alert(1)"])
    assert.equal(appel("dpeSuivante", n, base), null, String(n));
  assert.equal(appel("dpeSuivante", reel, "https://evil.example/?x"), null);
});

test("classement : critères trop pauvres ou trop d'ex aequo → aucun DPE mis en avant ; lecture tronquée → pas de « meilleure correspondance »", () => {
  const lots = n => Array.from({ length: n }, (_, i) => ligne({ numero_dpe: `2337E00002${String(i).padStart(2, "0")}A` }));
  // Surface seule (annonce sans consommation ni étiquette) : 2 ex aequo suffisent
  const pauvre = appel("dpeCriteres", { cp: "75015", type: "appartement", surface: 58 });
  let r = appel("dpeClasser", lots(2), pauvre);
  assert.equal(r.trop, true); assert.deepEqual(r.candidats, []); assert.equal(r.exAequo, 2);
  // Surface seule, un DPE seul au meilleur score, lecture complète : affiché (« Probable » au plus) ; lecture tronquée : trop
  r = appel("dpeClasser", [ligne(), ligne({ numero_dpe: "2337E0000301A", surface_habitable_logement: 59 })], pauvre);
  assert.equal(r.trop, false); assert.equal(r.candidats[0].conf.level, "probable");
  assert.equal(appel("dpeClasser", [ligne()], pauvre, { tronque: true }).trop, true);
  // Critères riches : 4 ex aequo (plus que les 3 affichés) → trop ; 3 ex aequo → affichés, signalés
  const riche = appel("dpeCriteres", ANNONCE);
  assert.equal(appel("dpeClasser", lots(4), riche).trop, true);
  r = appel("dpeClasser", lots(3), riche);
  assert.equal(r.trop, false); assert.equal(r.exAequo, 3); assert.equal(r.candidats.length, 3);
  // Lecture tronquée : candidats gardés, aucune « meilleure correspondance »
  r = appel("dpeClasser", [ligne()], riche, { tronque: true });
  assert.equal(r.meilleur, null); assert.equal(r.candidats[0].meilleur, false); assert.equal(r.candidats[0].conf.level, "tres-probable");
});

test("classement : aucun résultat ; correspondance unique très probable ; score et confiance identiques au site", () => {
  const d = appel("dpeCriteres", ANNONCE);
  assert.deepEqual(appel("dpeClasser", [], d), { n: 0, ecartes: 0, meilleur: null, exAequo: 0, candidats: [], incoherence: null, trop: false });
  assert.deepEqual(appel("dpeClasser", null, d).candidats, []);
  const proche = ligne({ numero_dpe: "2337E0000002B", surface_habitable_logement: 59, conso_5_usages_par_m2_ep: 181, date_etablissement_dpe: "2023-03-01" });
  const loin = ligne({ numero_dpe: "2337E0000003C", conso_5_usages_par_m2_ep: 220 }); // consommation incompatible (même avant 2026) : écarté
  // Ordre de l'API : du plus récent au plus ancien ; le moins bon d'abord pour vérifier le tri
  const r = appel("dpeClasser", [proche, loin, ligne(), ANCIEN], d);
  assert.equal(r.n, 3); assert.equal(r.ecartes, 1);
  assert.equal(r.meilleur, "2337E0000001A"); assert.equal(r.exAequo, 0);
  assert.deepEqual(r.candidats.map(c => c.numero), ["2337E0000001A", "2337E0000002B", "2337E0000004D"]);
  const [c1, c2, c3] = r.candidats;
  assert.deepEqual(c1.conf, { level: "tres-probable", label: "Très probable" }); assert.equal(c1.score, 100); assert.equal(c1.meilleur, true);
  assert.deepEqual([c1.adresse, c1.type, c1.surface, c1.etiq, c1.etiqGes, c1.conso, c1.ges, c1.date, c1.valide], ["1 Rue Fictive 37210 Vouvray", "appartement", 58, "D", "B", 182, 9, "2024-05-10", true]);
  // Scores et confiance = fonctions du site (js/rules.js)
  for (const [c, row] of [[c1, ligne()], [c2, proche], [c3, ANCIEN]]) {
    assert.equal(c.score, R.scoreDpe(row, d), c.numero);
    assert.equal(c.conf.level, R.confidence(R.scoreDpe(row, d), R.countCriteria(d)).level, c.numero);
  }
  assert.equal(c2.conf.level, "probable"); assert.equal(c2.meilleur, false);
});

test("classement : plusieurs DPE ex aequo (lots identiques) → aucune « meilleure correspondance », ordre de l'API gardé", () => {
  const d = appel("dpeCriteres", ANNONCE);
  const a = ligne({ numero_dpe: "2337E0000011A", date_etablissement_dpe: "2025-02-01" }), b = ligne({ numero_dpe: "2337E0000012B", complement_adresse_logement: "Appt 12 Martin" });
  const r = appel("dpeClasser", [a, b, ligne({ numero_dpe: "2337E0000013C", surface_habitable_logement: 60 })], d);
  assert.equal(r.meilleur, null); assert.equal(r.exAequo, 2);
  assert.deepEqual(r.candidats.map(c => c.numero), ["2337E0000011A", "2337E0000012B", "2337E0000013C"]);
  assert.ok(r.candidats.every(c => !c.meilleur));
  assert.equal(r.candidats[1].compl, "Appt 12"); // complément nettoyé comme sur le site : nom de personne retiré
  // Doublons (même DPE renvoyé par deux pages) et lignes invalides ignorés
  const r2 = appel("dpeClasser", [a, { ...a }, null, "x", { numero_dpe: "<img>" }, { ...b, numero_dpe: "" }], d);
  assert.equal(r2.n, 1); assert.equal(r2.exAequo, 0); assert.equal(r2.meilleur, "2337E0000011A");
});

test("classement : annonce sans consommation → filtre par étiquette, confiance plafonnée à « probable » (un seul critère chiffré)", () => {
  const d = appel("dpeCriteres", { ...ANNONCE, conso: undefined });
  assert.equal(d.conso, undefined);
  const autreEtiquette = ligne({ numero_dpe: "2337E0000021A", etiquette_dpe: "B" }); // étiquette B ≠ D (DPE de 2024) : écarté
  const r = appel("dpeClasser", [autreEtiquette, ligne()], d);
  assert.equal(r.ecartes, 1); assert.equal(r.n, 1);
  assert.equal(r.candidats[0].score, 100);
  assert.deepEqual(r.candidats[0].conf, { level: "probable", label: "Probable" }); // countCriteria = 1 : jamais « très probable »
  assert.equal(r.meilleur, "2337E0000001A");
  // Sans consommation ni étiquette : aucun filtre côté client, score sur la surface seule
  const d2 = appel("dpeCriteres", { cp: "37210", surface: 58 });
  assert.equal(appel("dpeClasser", [autreEtiquette, ligne()], d2).n, 2);
});

test("classement : DPE ancien format (établi avant le recalcul 2026) retrouvé par sa valeur d'origine, signalé", () => {
  const d = appel("dpeCriteres", ANNONCE);
  const r = appel("dpeClasser", [ANCIEN], d);
  assert.equal(r.n, 1);
  const c = r.candidats[0];
  assert.deepEqual(c.avant, { ep: 181.8, etiq: "D" }); // valeur de l'annonce = avant recalcul 2026
  assert.equal(c.conso, 152); assert.equal(c.etiq, "C");
  assert.equal(c.score, R.scoreDpe(ANCIEN, d));
  // Même DPE non recalculé (modifié avant décembre 2025) : valeur d'origine inconnue → écarté
  assert.equal(appel("dpeClasser", [{ ...ANCIEN, date_derniere_modification_dpe: "2024-01-01" }], d).ecartes, 1);
  // Petite surface d'avant juillet 2024 : classe peut-être révisable
  const p = appel("dpeClasser", [ligne({ surface_habitable_logement: 35, date_etablissement_dpe: "2023-06-01" })], appel("dpeCriteres", { cp: "37210", surface: 35 }));
  assert.equal(p.candidats[0].petite, true);
});

// ---------------------------------------------------------------------------
// PAP : seules les lettres des classes sont affichées ; l'infobulle de chaque échelle donne les bornes de la classe (constat du
// 03/12/2026, tests/fixtures/extension/README.md). Instantané : tests/_pap-instantane.js (lecture de papInstantane).
const { extLire } = require("../extension/content/lire.js");
const P = require("../extension/content/adapters/pap.js");
const { FX, instantanePap } = require("./_pap-instantane.js");
const PAP_LILLE = "https://www.pap.fr/annonces/appartement-lille-59000-r400000002";
// Une variante de fixture doit changer la page (sinon elle ne vérifierait rien)
const modifiee = (modif, nom) => h => { const m = modif(h); assert.notEqual(m, h, `variante sans effet : ${nom}`); return m; };
const pagePap = (fichier, url, modif, nom = "") => instantanePap(fichier, url, modif && modifiee(modif, nom), { initial: true });
// Infobulles d'une fixture → bornes de la phrase type (« comprise entre X et Y » ou « inférieure ou égale à X »)
const infobulles = h => [...h.matchAll(/class="(energy|ges)-indice">[\s\S]*?class="tooltip" title="([^"]*)"[\s\S]*?class="active">([A-G])</g)]
  .map(m => { const b = /entre (\d+) et (\d+)|égale à (\d+)/.exec(m[2]) || [];
    return { echelle: m[1], texte: m[2], lettre: m[3], bornes: b[3] ? [+b[3]] : b[1] ? [+b[1], +b[2]] : [] }; });
// Annonce lue → champs comparables (sans l'URL ni la description)
const champs = a => Object.fromEntries(Object.entries(a).filter(([k]) => !["url", "description"].includes(k)));

test("PAP : infobulles des classes = bornes de la lettre affichée (seuils 2021) → constatées, jamais lues ni envoyées à l'ADEME", () => {
  const EP = json(vm.runInContext("RULES_EP_SEUILS", D)), GES = json(vm.runInContext("RULES_GES_SEUILS", D)), L = "ABCDEFG";
  // Bornes de l'infobulle = [seuil bas + 1, seuil haut] de la classe : rien de plus que la lettre. Phrases vérifiées sur une page
  // réelle : énergie D et GES E (pap-annonce-incoherente.html). Celles de pap-annonce.html (énergie C, GES A « inférieure ou égale
  // à 5 ») ont la même forme mais n'ont pas été revérifiées : la convention de la classe A n'est pas confirmée.
  for (const f of ["pap-annonce-incoherente.html", "pap-annonce.html"]) {
    const ib = infobulles(fs.readFileSync(path.join(FX, f), "utf8"));
    assert.equal(ib.length, 2, f);
    for (const { echelle, texte, lettre, bornes } of ib) {
      const s = echelle === "energy" ? EP : GES, i = L.indexOf(lettre);
      assert.deepEqual(bornes, i === 0 ? [s[0] - 1] : [s[i - 1] + 1, s[i]], `${f} ${echelle} ${lettre} : ${texte}`);
    }
  }
  // Script de contenu : papInstantane ne demande au document aucune infobulle (ni .tooltip, ni .item-title, ni attribut title)
  const demandes = [];
  const doc = { querySelector: sel => { demandes.push(sel); return null; }, querySelectorAll: sel => { demandes.push(sel); return []; } };
  assert.ok(P.papInstantane(doc, PAP_LILLE));
  assert.ok(demandes.length >= 4, demandes.join(" ; "));
  for (const sel of demandes) assert.doesNotMatch(sel, /tooltip|title\]|\.item-title(?!-container)/, sel);
  const code = fs.readFileSync(path.join(EXT, "content", "adapters", "pap.js"), "utf8").replace(/\/\/.*$/gm, "");
  assert.doesNotMatch(code, /tooltip|getAttribute\(\s*["']title/); // ni ailleurs dans l'adaptateur (commentaires exclus)
  // Cas de Lille (énergie D, GES E, sans valeur chiffrée) : ni consommation ni émissions lues dans les infobulles
  const lu = extLire(pagePap("pap-annonce-incoherente.html", PAP_LILLE)).annonce;
  // Étiquette normalisée à la lecture (D affichée, E réelle : fix/etiquette-normalisee) ; la lettre affichée reste dans dpeAnnonce
  assert.deepEqual([lu.dpe, lu.dpeAnnonce, lu.ges, lu.conso, lu.gesVal, lu.surface, lu.cp], ["E", "D", "E", undefined, undefined, 47, "59000"]);
  const d = appel("dpeCriteres", lu);
  assert.deepEqual(d, { loc: "59000", type: "appartement", surf: "47", etiq: "D", etiqGes: "E", consoTol: "1", gesTol: "1", surfTol: "2" });
  const p = new URL(appel("dpeUrl", d)).searchParams;
  assert.equal(p.get("etiquette_dpe_in"), "E"); assert.equal(p.get("etiquette_ges_eq"), "E"); // incohérente : recherche sur la classe GES
  // Aucune valeur lue dans les infobulles : seule la plage de la classe affichée (D, consoClasseAnnonce) restreint la consommation
  for (const k of p.keys()) assert.doesNotMatch(k, /^emission_ges/, k);
  assert.deepEqual([p.get("conso_5_usages_par_m2_ep_gte"), p.get("conso_5_usages_par_m2_ep_lte")].map(Number), [148, 250]);
  // Infobulles absentes, ou incohérentes avec la lettre (bornes d'une autre classe, valeurs aberrantes) : même annonce, mêmes critères
  const variantes = {
    absentes: h => h.replace(/<span class="tooltip"[^>]*><\/span>/g, ""),
    incoherentes: h => h.replace("entre 181 et 250 kWh", "entre 1 et 2 kWh").replace("entre 51 et 70 kg", "entre 900 et 950 kg"),
    chiffre: h => h.replace(/title="Logement avec une consommation[^"]*"/, 'title="Consommation : 216 kWh/m²/an."'),
  };
  for (const [nom, modif] of Object.entries(variantes)) {
    const v = extLire(pagePap("pap-annonce-incoherente.html", PAP_LILLE, modif, nom)).annonce;
    assert.deepEqual(champs(v), champs(lu), nom);
    assert.deepEqual(appel("dpeCriteres", v), d, nom);
  }
  // Repli sans JSON-LD : même si une infobulle se retrouvait dans le texte lu, les valeurs de l'affichage ne sont pas retenues
  const inst = pagePap("pap-annonce-incoherente.html", PAP_LILLE, h => h.replace(/<script type="application\/ld\+json">[\s\S]*?<\/script>/g, ""), "sans JSON-LD");
  // (la phrase de l'infobulle, une fourchette, n'est plus lue comme une valeur par l'analyseur : valeur exacte pour l'essai)
  assert.equal(A.extDepuisTexte("Logement avec une consommation annuelle d'énergie comprise entre 181 et 250 kWh/m²/an.").conso, undefined);
  inst.pap.texte += "\nConsommation : 216 kWh/m²/an.";
  assert.equal(A.extDepuisTexte(inst.pap.texte).conso > 0, true); // l'analyseur y lirait une valeur…
  const sans = extLire(inst).annonce;
  assert.deepEqual([sans.dpe, sans.ges, sans.conso, sans.gesVal], ["E", "E", undefined, undefined]); // … qui n'est pas gardée
});

test("PAP : consommation et émissions écrites dans la description (texte libre) → critères et requête ADEME, comme le site", () => {
  const site = buildParamsSite();
  const avecDescription = phrase => h => h.replace("Appartement fictif de test, 2 pièces, 47 m².\\n", `Appartement fictif de test, 2 pièces, 47 m².\\n${phrase}\\n`);
  const lire1 = phrase => extLire(pagePap("pap-annonce-incoherente.html", PAP_LILLE, avecDescription(phrase), phrase)).annonce;
  // Forme courante des annonces (« 216 kWh/m².an ») : consommation et émissions lues (source « texte »), étiquettes de l'affichage
  const a = lire1("DPE : D (216 kWh/m².an), GES : E (52 kg CO2/m².an).");
  assert.deepEqual([a.dpe, a.dpeAnnonce, a.ges, a.conso, a.gesVal, a.sources.conso, a.sources.gesVal, a.sources.dpe], ["E", "D", "E", 216, 52, "texte", "texte", "dom"]);
  const d = appel("dpeCriteres", a);
  assert.deepEqual(d, { loc: "59000", type: "appartement", surf: "47", conso: "216", ges: "52", etiq: "D", etiqGes: "E", consoTol: "1", gesTol: "1", surfTol: "2" });
  const u = new URL(appel("dpeUrl", d)), attendu = Object.fromEntries(site.buildParams(d)), obtenu = Object.fromEntries(u.searchParams);
  delete attendu.select; delete obtenu.select;
  assert.deepEqual(obtenu, attendu, "même requête que le site");
  // Plage de consommation du site (tolérance 1, valeur d'avant le recalcul 2026 comprise) et d'émissions : 177–217,5 ; 51–53
  assert.deepEqual([obtenu.conso_5_usages_par_m2_ep_gte, obtenu.conso_5_usages_par_m2_ep_lte, obtenu.emission_ges_5_usages_par_m2_gte,
    obtenu.emission_ges_5_usages_par_m2_lte], ["177", "217.5", "51", "53"]);
  // Le lien « Voir tous les résultats » porte les mêmes critères
  assert.deepEqual(Object.fromEntries(new URLSearchParams(A.extLienRecherche(a).split("#/dpe?")[1])),
    { loc: "59000", type: "appartement", surf: "47", conso: "216", ges: "52", etiq: "D", etiqGes: "E" });
  // Autres formulations de la description
  assert.deepEqual([lire1("Consommation énergétique : 216 kWh/m²/an. Émissions : 52 kgCO2/m²/an").conso, lire1("consommation : 216 kWh EP/m².an").conso], [216, 216]);
  // Valeur aberrante (hors 0–2000 kWh/m²/an) : écartée, recherche par étiquettes comme sans description
  const ab = lire1("Consommation : 5000 kWh/m²/an.");
  assert.equal(ab.conso, undefined);
  assert.equal(appel("dpeCriteres", ab).conso, undefined);
  // Consommation incompatible avec la lettre affichée (D avec 450 kWh) : transmise telle quelle, comme le site avec ces critères
  // (le choix entre la lettre et la valeur relève de la normalisation des étiquettes, pas de l'adaptateur)
  const inc = lire1("Consommation : 450 kWh/m²/an.");
  assert.equal(inc.conso, 450);
  const di = appel("dpeCriteres", inc), oi = Object.fromEntries(new URL(appel("dpeUrl", di)).searchParams), ai = Object.fromEntries(site.buildParams(di));
  delete oi.select; delete ai.select;
  assert.deepEqual(oi, ai);
  // Fourchette recopiée dans la description (« entre 181 et 250 kWh/m²/an », « 181 à 250 kWh/m².an ») : pas une valeur
  // (parseAnnonce, lib/parse.js, copie du site) ; recherche sur la plage de la classe affichée (D : 148–250), comme sans description
  const sansValeur = { loc: "59000", type: "appartement", surf: "47", etiq: "D", etiqGes: "E", consoTol: "1", gesTol: "1", surfTol: "2" };
  for (const phrase of ["Classe énergie D (entre 181 et 250 kWh/m²/an).", "DPE : D (181 à 250 kWh/m².an).", "DPE : D, 181-250 kWh/m²/an.",
    "GES : E (entre 51 et 70 kgéqCO2/m²/an)."]) {
    const f = lire1(phrase);
    assert.deepEqual([f.conso, f.gesVal], [undefined, undefined], phrase);
    const df = appel("dpeCriteres", f);
    assert.deepEqual(df, sansValeur, phrase);
    const pf = new URL(appel("dpeUrl", df)).searchParams;
    assert.deepEqual([pf.get("conso_5_usages_par_m2_ep_gte"), pf.get("conso_5_usages_par_m2_ep_lte")].map(Number), [148, 250], phrase);
  }
  // Fourchette et valeur exacte dans la même description : la valeur exacte est lue
  const fx = lire1("Classe énergie D (entre 181 et 250 kWh/m²/an), consommation : 216 kWh/m²/an ; GES entre 51 et 70 kgéqCO2/m²/an, 52 kg CO2/m²/an.");
  assert.deepEqual([fx.conso, fx.gesVal, fx.sources.conso], [216, 52, "texte"]);
});

test("liens : fiche du DPE au format du site (#/bien/<n°>), numéro vérifié", () => {
  assert.equal(A.extLienFiche("2337e0000001a"), "https://scarlaty.github.io/dpe-finder/#/bien/2337E0000001A");
  for (const n of ["", "../x", "2337E0000001A/photos", "<img>", null, "A".repeat(30)]) assert.equal(A.extLienFiche(n), null, String(n));
  assert.ok(A.extLienAutorise(A.extLienFiche("2337E0000001A")));
  const route = /^#\/bien\/([^/?]+)(?:\/([^/?]+))?$/; // js/router.js
  assert.match(A.extLienFiche("2337E0000001A").split("dpe-finder/")[1], route);
});

// ---------------------------------------------------------------------------
// Service worker simulé : navigateur (stockage en mémoire, autorisations), réseau (journal des adresses et des options de fetch),
// minuteries (délais demandés relevés, exécutés aussitôt).
function sw({ accordee = true, reponses } = {}) {
  const stock = {}, journal = [], delais = [], ecouteurs = {}, onglets = [];
  const ev = nom => ({ addListener: f => { ecouteurs[nom] = f; } });
  const facultatives = new Set(accordee ? manifest.optional_host_permissions : []);
  const chrome = {
    runtime: { id: "ext", getURL: p => "chrome-extension://ext/" + p, onMessage: ev("message"), onStartup: ev("startup"), onInstalled: ev("installe") },
    tabs: { onUpdated: ev("tabs"), create: async o => { onglets.push(o); }, sendMessage: async () => {}, query: async () => [] },
    permissions: { contains: async ({ origins }) => origins.every(o => manifest.host_permissions.includes(o) || facultatives.has(o)),
      remove: async () => true, onAdded: ev("permAjout"), onRemoved: ev("permRetrait") },
    storage: { local: {
      get: async k => { const out = {}; for (const c of [].concat(k)) if (c in stock) out[c] = JSON.parse(JSON.stringify(stock[c])); return out; },
      set: async o => { for (const [c, v] of Object.entries(o)) stock[c] = JSON.parse(JSON.stringify(v)); },
      remove: async c => { for (const k of [].concat(c)) delete stock[k]; },
    } },
  };
  const fetch = async (url, init) => {
    journal.push({ url: String(url), init: { ...init, signal: undefined } });
    const r = reponses ? reponses(String(url)) : { total: 0, results: [] };
    if (r instanceof Error) throw r;
    return { status: r ? 200 : 500, ok: !!r, json: async () => r };
  };
  const ctx = vm.createContext({ chrome, fetch, URL, URLSearchParams, Intl, console, AbortController, JSON, Math, Number, String, Object, Array,
    Promise, Set, Map, Date, setTimeout: (f, ms) => { delais.push(ms); setImmediate(f); }, clearTimeout: () => {} });
  for (const f of manifest.background.scripts) vm.runInContext(lire(f), ctx, { filename: f });
  const envoyer = (msg, url = "https://www.leboncoin.fr/ad/ventes_immobilieres/3000000001", tab = { id: 3, index: 0 }) =>
    new Promise(res => ecouteurs.message(msg, { id: "ext", url, ...(tab ? { tab } : {}) }, r => res(JSON.parse(JSON.stringify(r ?? null)))));
  const ademe = () => journal.filter(x => x.url.startsWith("https://data.ademe.fr/"));
  return { stock, journal, delais, envoyer, ademe, onglets, facultatives, ecouteurs };
}
const MSG = { t: "dpe", annonce: { cp: "37210", type: "appartement", surface: 58, conso: 182, dpe: "D", ges: "B" } };

test("service worker : sans l'autorisation facultative, aucune requête ; critères insuffisants ou mauvais contexte, aucune requête", async () => {
  const s = sw({ accordee: false });
  assert.deepEqual(await s.envoyer(MSG), { erreur: "autorisation" });
  const s2 = sw();
  assert.equal((await s2.envoyer({ t: "dpe", annonce: { cp: "37210", dpe: "D" } })).erreur, "criteres");
  assert.equal((await s2.envoyer({ t: "dpe" })).erreur, "criteres");
  assert.deepEqual(await s2.envoyer(MSG, "chrome-extension://ext/popup/popup.html", null), { erreur: "contexte" }); // menu : refusé
  assert.deepEqual(await s2.envoyer(MSG, "https://evil.example/", { id: 1, index: 0 }), { erreur: "contexte" });
  assert.equal(s.journal.length + s2.journal.length, 0);
  // Le panneau peut ouvrir les réglages sur cette fonction
  assert.deepEqual(await s2.envoyer({ t: "autoriser", quoi: "dpe" }), { ok: true });
  assert.match(s2.onglets[0].url, /popup\/popup\.html\?onglet=1&demande=dpe$/);
});

test("service worker : une requête simple (GET, sans en-tête, sans cookie ni Referer) avec les seuls critères ; résultat en cache 24 h", async () => {
  const s = sw({ reponses: () => ({ total: 2, results: [ligne(), ANCIEN] }) });
  // Champs en trop (adresse, identifiant, prix, position) : jamais transmis
  const r = await s.envoyer({ t: "dpe", annonce: { ...MSG.annonce, url: ANNONCE.url, id: "3000000001", prix: 249900, lat: 47.41, lng: 0.8, ville: "Vouvray" } });
  assert.equal(r.n, 2); assert.equal(r.meilleur, "2337E0000001A"); assert.equal(r.total, 2); assert.equal(r.tronque, false);
  assert.equal(r.candidats.length, 2);
  const [q] = s.ademe();
  assert.equal(s.journal.length, 1);
  assert.ok(q.url.startsWith(API + "?"));
  assert.doesNotMatch(decodeURIComponent(q.url), /leboncoin|3000000001|249900|47\.41|Vouvray/);
  assert.equal(q.init.headers, undefined); assert.equal(q.init.method, undefined); assert.equal(q.init.body, undefined); // requête simple : pas de preflight
  assert.equal(q.init.credentials, "omit"); assert.equal(q.init.referrerPolicy, "no-referrer");
  // 2e annonce aux mêmes critères (ou même annonce rouverte) : cache, aucune requête
  const r2 = await s.envoyer(MSG, "https://www.pap.fr/annonces/x-r400000001");
  assert.equal(r2.cache, true); assert.equal(r2.meilleur, "2337E0000001A");
  assert.equal(s.journal.length, 1);
  // Cache : critères seulement, jamais l'annonce ; effacé par « Tout effacer »
  assert.ok(s.stock.dpeProbables);
  assert.doesNotMatch(JSON.stringify(s.stock.dpeProbables), /leboncoin|3000000001|pap|249900/);
  assert.deepEqual(await s.envoyer({ t: "effacer" }, "chrome-extension://ext/popup/popup.html", null), { ok: true });
  assert.equal(s.stock.dpeProbables, undefined);
  // Retrait de l'autorisation (menu ou navigateur) : cache effacé aussi
  await s.envoyer(MSG, "https://www.pap.fr/annonces/x-r400000001");
  assert.ok(s.stock.dpeProbables);
  s.ecouteurs.permRetrait({ origins: [ORIGINE_DPE] });
  await new Promise(r => setTimeout(r, 20));
  assert.equal(s.stock.dpeProbables, undefined);
});

// « next » réel de data-fair : identifiant interne du jeu, curseur after
const NEXT = k => `https://data.ademe.fr/data-fair/api/v1/datasets/meg-83tjwtg8dyz4vv7h1dqe/lines?size=500&select=numero_dpe&after=${k}`;

test("service worker : pages comme le site (suivante si moins de 20 DPE gardés, 3 au plus), curseur repris sur l'API autorisée, espacées d'au moins 1 s", async () => {
  let n = 0;
  const s = sw({ reponses: () => {
    const k = ++n;
    return { total: 1000, results: [ligne({ numero_dpe: `2337E000010${k}A`, surface_habitable_logement: 57 + k / 10 })], next: NEXT(k) };
  } });
  const r = await s.envoyer({ ...MSG, annonce: { ...MSG.annonce, surface: 57.5 } });
  const urls = s.ademe().map(x => new URL(x.url));
  assert.equal(urls.length, 3); assert.equal(r.tronque, true); assert.equal(r.lus, 3); assert.equal(r.total, 1000);
  assert.ok(urls.every(u => u.origin + u.pathname === API), "toujours l'adresse autorisée (CSP, autorisation), jamais celle de next");
  assert.deepEqual(urls.map(u => u.searchParams.get("after")), [null, "1", "2"]);
  assert.ok(urls.every(u => u.searchParams.get("code_postal_ban_in") === "37210" && u.searchParams.get("size") === "500"));
  assert.ok(s.delais.filter(ms => ms >= 900 && ms < 15000).length >= 2, JSON.stringify(s.delais)); // pause avant chaque page suivante
  assert.equal(r.meilleur, null); assert.match(JSON.stringify(r.candidats), /"meilleur":false/); // lecture tronquée : rien d'affirmé
  // 20 DPE gardés dès la 1re page : pas de page suivante (fetchRows : MIN_KEPT)
  const vingt = Array.from({ length: 20 }, (_, i) => ligne({ numero_dpe: `2337E00003${String(i).padStart(2, "0")}A`, surface_habitable_logement: 56 + i / 10 }));
  const s1 = sw({ reponses: () => ({ total: 900, results: vingt, next: NEXT(1) }) });
  const r1 = await s1.envoyer(MSG);
  assert.equal(s1.ademe().length, 1); assert.equal(r1.tronque, true); assert.equal(r1.n, 20); assert.equal(r1.filtre, true);
  // Sans filtre côté client (ni consommation ni étiquette) : une seule page, nombre = total de l'API ; surface seule et ex aequo → trop
  const s5 = sw({ reponses: () => ({ total: 7974, results: [ligne(), ligne({ numero_dpe: "2337E0000009Z" })], next: NEXT(1) }) });
  const r5 = await s5.envoyer({ t: "dpe", annonce: { cp: "75015", type: "appartement", surface: 58 } });
  assert.equal(s5.ademe().length, 1); assert.equal(r5.n, 7974); assert.equal(r5.filtre, false); assert.equal(r5.trop, true); assert.deepEqual(r5.candidats, []);
  // « next » vers un autre hôte : ignoré (total > lus : lecture tronquée signalée)
  const s2 = sw({ reponses: () => ({ total: 5, results: [ligne()], next: "https://evil.example/data-fair/api/v1/datasets/x/lines?after=1" }) });
  const r2 = await s2.envoyer(MSG);
  assert.equal(s2.journal.length, 1); assert.equal(r2.tronque, true);
  // Erreur réseau : message, rien en cache, nouvel essai possible
  let panne = true;
  const s3 = sw({ reponses: () => panne ? new Error("Failed to fetch") : { total: 1, results: [ligne()] } });
  const e = await s3.envoyer(MSG);
  assert.equal(e.erreur, "reseau"); assert.match(e.message, /Base ADEME indisponible/);
  assert.equal(s3.stock.dpeProbables, undefined);
  panne = false;
  assert.equal((await s3.envoyer(MSG)).meilleur, "2337E0000001A");
  // Réponse inattendue (pas de liste de résultats) : erreur
  const s4 = sw({ reponses: () => ({ message: "quota" }) });
  assert.equal((await s4.envoyer(MSG)).erreur, "reseau");
});

test("service worker : deux onglets, même recherche en même temps → une seule requête", async () => {
  const s = sw({ reponses: () => ({ total: 1, results: [ligne()] }) });
  const [a, b] = await Promise.all([s.envoyer(MSG), s.envoyer(MSG, "https://www.seloger.com/annonces/achat/x/1.htm")]);
  assert.equal(a.meilleur, b.meilleur);
  assert.equal(s.ademe().length, 1);
});

// ---------------------------------------------------------------------------
test("câblage : manifeste, scripts, panneau, menu ; le script de contenu n'appelle pas le réseau ; documentation à jour", () => {
  assert.ok(manifest.optional_host_permissions.includes(ORIGINE_DPE));
  assert.ok(!manifest.host_permissions.some(h => h.includes("ademe"))); // facultative, jamais à l'installation
  assert.match(manifest.content_security_policy.extension_pages, /connect-src [^;]*https:\/\/data\.ademe\.fr\/data-fair\/api\/v1\/datasets\/dpe03existant\//);
  const bg = manifest.background.scripts;
  assert.ok(bg.indexOf("core/annonce.js") < bg.indexOf("core/dpe.js") && bg.indexOf("lib/recherche.js") < bg.indexOf("core/dpe.js")
    && bg.indexOf("core/dpe.js") < bg.indexOf("bg-dpe.js") && bg.indexOf("bg-dpe.js") < bg.indexOf("bg.js"));
  const js = manifest.content_scripts[0].js;
  assert.ok(!js.includes("lib/recherche.js") && !js.includes("core/dpe.js")); // classement : arrière-plan seulement
  assert.ok(js.indexOf("content/panel.js") < js.indexOf("content/dpe.js") && js.indexOf("content/dpe.js") < js.indexOf("content/detect.js"));
  const contenu = lire("content/dpe.js");
  assert.doesNotMatch(contenu, /\bfetch\(|XMLHttpRequest|innerHTML|insertAdjacentHTML|href|target=/);
  // Seuls les critères sont transmis au service worker
  assert.match(contenu, /criteres\(a\) \{\r?\n\s+return \{ cp: a\.cp, type: a\.type, surface: a\.surface, conso: a\.conso, gesVal: a\.gesVal, dpe: a\.dpeAnnonce \|\| a\.dpe, ges: a\.ges \};/); // lettre affichée : la recherche applique le double seuil
  assert.match(lire("content/panel.js"), /blocDpeProbables\(vue, actions\)/);
  assert.match(lire("content/detect.js"), /ExtDpe\.demarrer\(vue/); assert.match(lire("content/detect.js"), /ExtDpe\.relancer\(vue\)/);
  // bg-dpe.js : autorisation vérifiée, requêtes par bgFetchJson (contrôle de l'autorisation, sans cookie ni Referer) seulement
  const bgd = lire("bg-dpe.js");
  assert.match(bgd, /bgAutoriseOpt\("dpe"\)/); assert.doesNotMatch(bgd, /\bfetch\(|headers/);
  assert.match(lire("bg.js"), /bgdEffacer\(\)/);
  // Menu : case dédiée, décochée tant que l'accès n'est pas accordé
  const pop = lire("popup/popup.js"), html = lire("popup/popup.html");
  assert.match(html, /id="fac-dpe"/); assert.match(html, /id="optDpe"/); assert.doesNotMatch(html, /id="optDpe"[^>]*checked/);
  assert.ok(pop.includes(`dpe: ["${ORIGINE_DPE}"]`)); assert.match(pop, /\["dpe", "#optDpe"\]/);
  // Documentation : hôte, données envoyées, justification
  for (const f of [path.join(EXT, "PRIVACY.md"), path.join(RACINE, "confidentialite.html"), path.join(EXT, "STORE.md"), path.join(EXT, "README.md"), path.join(RACINE, "extension.html")]) {
    const t = fs.readFileSync(f, "utf8");
    assert.match(t, /data\.ademe\.fr/, f);
  }
  for (const f of [path.join(EXT, "PRIVACY.md"), path.join(RACINE, "confidentialite.html")])
    assert.match(fs.readFileSync(f, "utf8"), /DPE probables[^]*code postal[^]*surface[^]*consommation[^]*émissions[^]*étiquettes/, f);
});
