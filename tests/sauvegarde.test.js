// Export et import des données locales (js/sauvegarde.js) : inventaire, validation stricte, fusion ou remplacement.
const test = require("node:test");
const assert = require("node:assert/strict");
const S = require("../js/sauvegarde.js");
const F = require("../js/favoris.js");
const P = require("../js/prospection.js");
const E = require("../js/export.js");

// Storage en mémoire (API localStorage) ; quota : nombre d'écritures refusées au-delà.
function mem(init = {}, refuse = []) {
  const m = new Map(Object.entries(init));
  return { getItem: k => m.has(k) ? m.get(k) : null, setItem: (k, v) => { if (refuse.includes(k)) throw new Error("quota"); m.set(k, String(v)); },
    removeItem: k => m.delete(k), dump: () => Object.fromEntries(m) };
}
const fav = (n, o = {}) => ({ numero: n, adresse: "1 rue A", surface: 40, etiq: "F", ges: "C", conso: 300, gesVal: 10, date: "2025-01-02", note: "", estim: "", ajoute: "2026-01-01", ...o });
const srch = (id, loc) => ({ id, name: "R " + id, hash: "#/dpe?loc=" + loc, d: { loc }, seen: "2026-01-01", created: "2026-01-01" });
const pro = (id, loc) => ({ id, name: "", d: { loc, jours: 30 }, seen: "2026-01-01", created: "2026-01-01" });
const LOGO = "data:image/png;base64,iVBORw0KGgo=";
const fichier = (donnees, o = {}) => JSON.stringify({ format: S.SAV_FORMAT, version: 1, exporte: "2026-11-30T10:00:00.000Z", donnees, ...o });

test("inventaire : les clés exportées sont celles des modules propriétaires (pas le cache réseau)", () => {
  assert.deepEqual(S.savSections().map(s => s.key), [F.FAV_KEY, F.FAV_SEARCH_KEY, P.PRO_KEY, E.EXP_PROFIL_KEY, "dpe-finder-mode"]);
  assert.ok(!S.savSections().some(s => /cache/i.test(s.key)));
});

test("export : données nettoyées, sections vides omises, enveloppe versionnée", () => {
  const st = mem({ [F.FAV_KEY]: JSON.stringify([fav("2169E0622408L"), { numero: "x" }, fav("2169E0622408M", { inconnu: 1 })]),
    [F.FAV_SEARCH_KEY]: "[]", [P.PRO_KEY]: "{corrompu", [E.EXP_PROFIL_KEY]: JSON.stringify({ nom: "Agence", logo: LOGO }), "dpe-finder-mode": "expert",
    "autre-cle": "ignorée" });
  const x = S.savExport(st, new Date("2026-11-30T10:00:00Z"));
  assert.equal(x.format, S.SAV_FORMAT); assert.equal(x.version, S.SAV_VERSION); assert.equal(x.exporte, "2026-11-30T10:00:00.000Z");
  assert.deepEqual(Object.keys(x.donnees), ["favoris", "profil", "mode"]);
  assert.deepEqual(x.donnees.favoris.map(f => f.numero), ["2169E0622408L", "2169E0622408M"]);
  assert.equal("inconnu" in x.donnees.favoris[1], false);
  assert.deepEqual(x.donnees.profil, { logo: LOGO, nom: "Agence", tel: "", email: "" });
  assert.equal(x.donnees.mode, "expert");
  // aller-retour : le fichier exporté se relit à l'identique
  const r = S.savParse(JSON.stringify(x));
  assert.equal(r.ok, true); assert.deepEqual(r.donnees, x.donnees); assert.equal(r.ignores, 0); assert.equal(r.exporte, "2026-11-30");
  assert.match(S.savFileName(new Date(2026, 10, 3)), /^dpe-finder-donnees-2026-11-03\.json$/);
});

test("import : refus des fichiers invalides (format, version, types, taille)", () => {
  const ko = t => { const r = S.savParse(t); assert.equal(r.ok, false, t && t.slice ? t.slice(0, 80) : String(t)); return r.erreur; };
  ko(""); ko(null); ko("pas du json"); ko("[]"); ko("{}");
  assert.match(ko(JSON.stringify({ format: "autre", version: 1, donnees: {} })), /pas une sauvegarde/);
  assert.match(ko(fichier({ favoris: [] }, { version: 2 })), /plus récente/);
  ko(fichier({ favoris: [] }, { version: "1" })); ko(fichier({ favoris: [] }, { version: 0 })); ko(fichier({ favoris: [] }, { version: 1.5 }));
  ko(fichier(null)); ko(fichier([]));
  assert.match(ko(fichier({ favoris: { a: 1 } })), /liste attendue/);
  assert.match(ko(fichier({ profil: "x" })), /objet attendu/);
  assert.match(ko(fichier({ mode: 3 })), /texte attendu/);
  assert.match(ko(fichier({ favoris: Array.from({ length: S.SAV_MAX_LIGNES + 1 }, () => ({})) })), /anormalement longue/);
  assert.match(ko("x".repeat(S.SAV_MAX_OCTETS + 1)), /volumineux/);
  assert.match(ko(fichier({ favoris: [{ numero: "?" }], inconnue: [1] })), /Aucune donnée exploitable/);
});

test("import : éléments invalides ou en double écartés et comptés, plafonds respectés, logo non image refusé", () => {
  const favs = [fav("AAAAAA1"), { numero: "<script>" }, fav("AAAAAA1"), fav("BBBBBB2")];
  const r = S.savParse(fichier({ favoris: favs, recherches: Array.from({ length: 15 }, (_, i) => srch("s" + i, "690" + String(i).padStart(2, "0"))),
    profil: { nom: "A", logo: "javascript:alert(1)" }, mode: "turbo" }));
  assert.equal(r.ok, true);
  assert.deepEqual(r.donnees.favoris.map(f => f.numero), ["AAAAAA1", "BBBBBB2"]);
  assert.deepEqual(r.stats.favoris, { lus: 4, retenus: 2 });
  assert.equal(r.donnees.recherches.length, F.FAV_SEARCH_MAX);
  assert.equal(r.donnees.profil.logo, ""); assert.equal(r.donnees.profil.nom, "A");
  assert.equal("mode" in r.donnees, false);
  assert.equal(r.ignores, 2 + (15 - F.FAV_SEARCH_MAX) + 1 + 1); // 2 favoris, 5 recherches au-delà du plafond, logo, mode
});

test("fusion : éléments actuels prioritaires, nouveaux ajoutés, doublons par numéro / id / hash", () => {
  const cur = { favoris: [fav("AAAAAA1", { note: "ma note" })], recherches: [srch("s1", "69003")], profil: { logo: "", nom: "Moi", tel: "", email: "" }, mode: "simple" };
  const imp = { favoris: [fav("AAAAAA1", { note: "autre" }), fav("BBBBBB2")], recherches: [srch("s2", "69003"), srch("s3", "69006")],
    prospections: [P.proCleanSaved(pro("p1", "69003"))], profil: { logo: LOGO, nom: "Autre", tel: "01", email: "" }, mode: "expert" };
  const m = S.savMerge(cur, imp, "fusionner");
  assert.deepEqual(m.donnees.favoris.map(f => [f.numero, f.note]), [["AAAAAA1", "ma note"], ["BBBBBB2", ""]]);
  assert.deepEqual(m.donnees.recherches.map(s => s.id), ["s1", "s3"]); // s2 : même recherche (hash) que s1
  assert.equal(m.donnees.prospections.length, 1);
  assert.deepEqual(m.donnees.profil, { logo: LOGO, nom: "Moi", tel: "01", email: "" });
  assert.equal(m.donnees.mode, "simple");
  assert.deepEqual(m.stats.favoris, { avant: 1, apres: 2, ajoutes: 1, ecartes: 1 });
  assert.match(S.savResumeImport(m.stats, "fusionner"), /favoris : 1 ajouté \(1 déjà présent/);
  // plafond : la fusion ne dépasse pas FAV_MAX
  const plein = { favoris: Array.from({ length: F.FAV_MAX }, (_, i) => fav("C" + String(i).padStart(6, "0"))) };
  assert.equal(S.savMerge(plein, { favoris: [fav("DDDDDD1")] }, "fusionner").donnees.favoris.length, F.FAV_MAX);
});

test("remplacement : seules les sections présentes dans le fichier sont remplacées", () => {
  const cur = { favoris: [fav("AAAAAA1")], recherches: [srch("s1", "69003")], mode: "expert" };
  const m = S.savMerge(cur, { favoris: [fav("BBBBBB2")], mode: "simple" }, "remplacer");
  assert.deepEqual(Object.keys(m.donnees), ["favoris", "mode"]);
  assert.deepEqual(m.donnees.favoris.map(f => f.numero), ["BBBBBB2"]);
  assert.equal(m.donnees.mode, "simple");
  assert.equal(m.stats.favoris.apres, 1);
});

test("écriture : sections écrites relisibles par les modules, échecs signalés", () => {
  const st = mem({ [F.FAV_SEARCH_KEY]: JSON.stringify([srch("s1", "69003")]) });
  const imp = S.savParse(fichier({ favoris: [fav("AAAAAA1")], prospections: [pro("p1", "69003")], mode: "expert" })).donnees;
  const m = S.savMerge(S.savCollect(st), imp, "fusionner");
  assert.deepEqual(S.savWrite(st, m.donnees), { ok: true, echecs: [] });
  assert.deepEqual(F.favCreateStore(st).list().map(f => f.numero), ["AAAAAA1"]);
  assert.equal(F.favCreateSearchStore(st).list().length, 1); // section absente du fichier : intacte
  assert.equal(P.proCreateStore(st).list().length, 1);
  assert.equal(st.getItem("dpe-finder-mode"), "expert");
  const plein = mem({}, [F.FAV_KEY]);
  assert.deepEqual(S.savWrite(plein, { favoris: [fav("AAAAAA1")], mode: "simple" }), { ok: false, echecs: ["favoris"] });
  // tout ou rien : un échec en cours d'écriture restaure les clés déjà écrites
  const avant = JSON.stringify([fav("ZZZZZZ9")]);
  const st2 = mem({ [F.FAV_KEY]: avant }, [E.EXP_PROFIL_KEY]);
  const r = S.savWrite(st2, { favoris: [fav("AAAAAA1")], recherches: [srch("s1", "69003")], profil: { logo: "", nom: "X", tel: "", email: "" } });
  assert.deepEqual(r, { ok: false, echecs: ["profil"] });
  assert.equal(st2.getItem(F.FAV_KEY), avant);
  assert.equal(st2.getItem(F.FAV_SEARCH_KEY), null);
});

test("import : logo plus lourd que la limite de l'interface (200 Ko) refusé", () => {
  const gros = "data:image/png;base64," + "A".repeat(Math.ceil(210 * 1024 * 4 / 3));
  const r = S.savParse(fichier({ profil: { nom: "A", logo: gros } }));
  assert.equal(r.ok, true); assert.equal(r.donnees.profil.logo, ""); assert.equal(r.ignores, 1);
  assert.equal(S.savParse(fichier({ profil: { nom: "A", logo: LOGO } })).donnees.profil.logo, LOGO);
});

test("résumé lisible", () => {
  assert.equal(S.savResume({ favoris: [fav("AAAAAA1"), fav("BBBBBB2")], recherches: [srch("s1", "69003")], profil: {} }),
    "2 favoris, 1 recherche enregistrée, profil d'impression");
  assert.equal(S.savResume({}), "aucune donnée");
});
