// Sonde « fraîcheur » des agrégats par commune (js/fraicheur.js, A14).
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const F = require("../js/fraicheur.js");
const { FORMAT_VERSION } = require("../scripts/communes/agregats.js");

const racine = path.join(__dirname, "..");
const J = (s) => new Date(s + "T12:00:00Z");

test("version attendue par le site = FORMAT_VERSION du pipeline (scripts/communes/agregats.js)", () => {
  assert.equal(F.FRAICHEUR_VERSION_ATTENDUE, FORMAT_VERSION);
  assert.equal(F.FRAICHEUR_MAX_JOURS, 45);
  assert.equal(F.FRAICHEUR_MAX_JOURS_GENERE, 240);
});

test("meta.json absent (développement, file://, hors ligne) : rien à signaler", () => {
  const d = F.fraicheurDiagnostic(null, J("2026-12-01"));
  assert.deepEqual(d, { etat: "inconnu", reference: null, ageJours: null, alertes: [] });
  assert.equal(F.fraicheurTexte(d), "");
});

test("données du jour et version attendue : aucune alerte", () => {
  const d = F.fraicheurDiagnostic({ v: FORMAT_VERSION, genere: "2026-12-01" }, J("2026-12-01"));
  assert.equal(d.etat, "ok");
  assert.equal(d.reference, "genere");
  assert.equal(d.ageJours, 0);
  assert.equal(F.fraicheurTexte(d), "");
});

test("date du dernier contrôle (verifie) : seuil de 45 jours, 45 accepté, 46 signalé, quel que soit l'âge de genere", () => {
  const meta = { v: FORMAT_VERSION, genere: "2026-03-01", verifie: "2026-10-17" };
  assert.equal(F.fraicheurDiagnostic(meta, J("2026-12-01")).reference, "verifie");
  assert.equal(F.fraicheurDiagnostic(meta, J("2026-12-01")).ageJours, 45);
  assert.equal(F.fraicheurDiagnostic(meta, J("2026-12-01")).etat, "ok");
  const d = F.fraicheurDiagnostic(meta, J("2026-12-02"));
  assert.deepEqual(d.alertes.map(a => a.code), ["perime"]);
  assert.match(F.fraicheurTexte(d), /contrôlés pour la dernière fois il y a 46 jours \(le 17\/10\/2026\) : le contrôle mensuel n'a pas abouti/);
});

test("sans date de contrôle : genere jugé sur 240 jours (DVF semestriel, pas de fausse alerte entre deux mises à jour)", () => {
  const meta = { v: FORMAT_VERSION, genere: "2026-04-05" };
  // 3 mois sans nouvelle donnée DVF, contrôle mensuel réussi : rien à signaler
  assert.equal(F.fraicheurDiagnostic(meta, J("2026-07-05")).etat, "ok");
  assert.equal(F.fraicheurDiagnostic(meta, J("2026-12-01")).ageJours, 240);
  assert.equal(F.fraicheurDiagnostic(meta, J("2026-12-01")).etat, "ok");
  const d = F.fraicheurDiagnostic(meta, J("2026-12-02"));
  assert.deepEqual(d.alertes.map(a => a.code), ["perime"]);
  assert.match(F.fraicheurTexte(d), /générés il y a 241 jours \(le 05\/04\/2026\) : aucune mise à jour depuis/);
  // verifie illisible : repli sur genere
  assert.equal(F.fraicheurDiagnostic({ ...meta, verifie: "2026-02-30" }, J("2026-12-01")).reference, "genere");
});

test("version publiée différente de la version attendue : signalée (v3 en ligne, code v4)", () => {
  const d = F.fraicheurDiagnostic({ v: 3, genere: "2026-12-01" }, J("2026-12-01"));
  assert.deepEqual(d.alertes.map(a => a.code), ["version"]);
  assert.match(F.fraicheurTexte(d), /publié : v3, attendu : v4/);
  // Version absente
  assert.match(F.fraicheurTexte(F.fraicheurDiagnostic({ genere: "2026-12-01" }, J("2026-12-01"))), /publié : v\?/);
  // Périmée et ancienne version : deux alertes
  assert.deepEqual(F.fraicheurDiagnostic({ v: 3, genere: "2025-12-01" }, J("2026-12-01")).alertes.map(a => a.code), ["perime", "version"]);
});

test("date illisible ou impossible : signalée ; horloge en retard : âge 0, pas d'alerte", () => {
  for (const genere of [undefined, "", "hier", "2026-02-31", "2026-13-01", 20261201]) {
    const d = F.fraicheurDiagnostic({ v: FORMAT_VERSION, genere }, J("2026-12-01"));
    assert.deepEqual(d.alertes.map(a => a.code), ["illisible"], String(genere));
  }
  const d = F.fraicheurDiagnostic({ v: FORMAT_VERSION, genere: "2026-12-05T04:12:00Z" }, J("2026-12-01"));
  assert.equal(d.ageJours, 0);
  assert.equal(d.etat, "ok");
});

test("seuils et version paramétrables", () => {
  const d = F.fraicheurDiagnostic({ v: 9, genere: "2026-11-20" }, J("2026-12-01"), { versionAttendue: 9, maxJoursGenere: 10 });
  assert.deepEqual(d.alertes.map(a => a.code), ["perime"]);
  const v = F.fraicheurDiagnostic({ v: 9, genere: "2026-11-20", verifie: "2026-11-25" }, J("2026-12-01"), { versionAttendue: 9, maxJours: 5 });
  assert.deepEqual(v.alertes.map(a => a.code), ["perime"]);
});

// DOM minimal : pied de page et création du paragraphe d'avertissement.
function domFactice() {
  const enfants = [];
  const pied = { dataset: {}, firstChild: null, insertBefore(n) { enfants.unshift(n); this.firstChild = n; } };
  const doc = {
    getElementById: id => id === "pied" ? pied : enfants.find(n => n.id === id) || null,
    createElement: () => ({ attrs: {}, setAttribute(k, v) { this.attrs[k] = v; } }),
  };
  return { doc, enfants };
}

test("fraicheurInit : avertissement inséré une seule fois en tête du pied de page ; fichier absent ou réseau en échec : rien", async () => {
  const { doc, enfants } = domFactice();
  global.document = doc;
  try {
    const rep = meta => async () => ({ ok: true, json: async () => meta });
    const d = await F.fraicheurInit(rep({ v: 3, genere: "2026-01-01" }), J("2026-12-01"));
    assert.equal(d.etat, "alerte");
    assert.equal(enfants.length, 1);
    assert.equal(enfants[0].id, "fraicheur");
    assert.equal(enfants[0].attrs.role, "status");
    assert.equal(doc.getElementById("pied").dataset.fraicheur, "alerte", "fin du diagnostic signalée sur #pied");
    assert.match(enfants[0].textContent, /il y a 334 jours/);
    await F.fraicheurInit(rep({ v: 3, genere: "2026-01-01" }), J("2026-12-01"));
    assert.equal(enfants.length, 1, "pas de doublon");

    const vide = domFactice(); global.document = vide.doc;
    assert.equal((await F.fraicheurInit(async () => ({ ok: false, status: 404 }), J("2026-12-01"))).etat, "inconnu");
    assert.equal((await F.fraicheurInit(async () => { throw new TypeError("Failed to fetch"); }, J("2026-12-01"))).etat, "inconnu");
    assert.equal((await F.fraicheurInit(rep({ v: FORMAT_VERSION, genere: "2026-11-30" }), J("2026-12-01"))).etat, "ok");
    assert.equal(vide.enfants.length, 0);
  } finally { delete global.document; }
});

test("ajouté à index.html, js/fraicheur.js ne redéclare aucun nom global des autres scripts", () => {
  const html = fs.readFileSync(path.join(racine, "index.html"), "utf8");
  const scripts = [...html.matchAll(/<script\s+src="(js\/[^"]+\.js)"/g)].map(m => m[1]).filter(s => s !== "js/fraicheur.js");
  const code = [...scripts, "js/fraicheur.js"].map(s => fs.readFileSync(path.join(racine, s), "utf8")).join("\n;\n");
  assert.doesNotThrow(() => new vm.Script(code, { filename: "index-concat-fraicheur.js" }));
  const noms = new Set();
  for (const s of scripts) for (const m of fs.readFileSync(path.join(racine, s), "utf8").matchAll(/^(?:async\s+)?(?:function\*?|const|let|var|class)\s+([A-Za-z_$][\w$]*)/gm)) noms.add(m[1]);
  const propres = [...fs.readFileSync(path.join(racine, "js/fraicheur.js"), "utf8").matchAll(/^(?:async\s+)?(?:function\*?|const|let|var|class)\s+([A-Za-z_$][\w$]*)/gm)].map(m => m[1]);
  assert.ok(propres.length >= 5);
  assert.deepEqual(propres.filter(n => noms.has(n)), []);
});
