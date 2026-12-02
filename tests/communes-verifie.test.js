// Date du dernier contrôle réussi des données par commune (scripts/communes/verifie.js) et sa lecture par la sonde de fraîcheur.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { execFileSync, spawnSync } = require("node:child_process");
const V = require("../scripts/communes/verifie.js");
const F = require("../js/fraicheur.js");

const SCRIPT = path.join(__dirname, "..", "scripts", "communes", "verifie.js");
const RACINE = path.join(__dirname, "..");

test("marquer : verifie ajouté ou avancé, autres champs intacts ; date invalide refusée", () => {
  const m = { v: 4, genere: "2026-06-01", communes: 3, source: { a: 1 } };
  assert.deepEqual(V.marquer(m, "2026-12-01"), { ...m, verifie: "2026-12-01" });
  assert.deepEqual(m.verifie, undefined, "pas de mutation");
  assert.throws(() => V.marquer(m, "2026-02-30"), /invalide/);
  assert.throws(() => V.marquer(null, "2026-12-01"), /illisible/);
});

test("reporter : seulement pour la même génération (genere, v), date plausible et plus récente", () => {
  const site = { v: 4, genere: "2026-06-01", verifie: "2026-06-01" };
  assert.equal(V.reporter(site, { v: 4, genere: "2026-06-01", verifie: "2026-12-01" }).verifie, "2026-12-01");
  assert.equal(V.reporter(site, { v: 4, genere: "2026-11-01", verifie: "2026-12-01" }), site, "autre génération");
  assert.equal(V.reporter(site, { v: 3, genere: "2026-06-01", verifie: "2026-12-01" }), site, "autre version");
  assert.equal(V.reporter(site, { v: 4, genere: "2026-06-01", verifie: "2026-05-01" }), site, "avant la génération");
  assert.equal(V.reporter(site, { v: 4, genere: "2026-06-01", verifie: "demain" }), site);
  assert.equal(V.reporter(site, { v: 4, genere: "2026-06-01" }), site);
  assert.equal(V.reporter(site, null), site);
  assert.equal(V.reporter(null, { v: 4 }), null);
});

test("ligne de commande : marquer puis reporter ; fichiers absents ou illisibles : publication jamais bloquée", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dpef-verifie-"));
  try {
    const rel = path.join(dir, "release.json"), site = path.join(dir, "site.json");
    fs.writeFileSync(rel, JSON.stringify({ v: 4, genere: "2026-06-01" }));
    fs.writeFileSync(site, JSON.stringify({ v: 4, genere: "2026-06-01" }));
    execFileSync(process.execPath, [SCRIPT, "marquer", rel, "2026-12-01"]);
    execFileSync(process.execPath, [SCRIPT, "reporter", site, rel]);
    assert.equal(JSON.parse(fs.readFileSync(site, "utf8")).verifie, "2026-12-01");
    assert.match(execFileSync(process.execPath, [SCRIPT, "reporter", site, path.join(dir, "absent.json")], { encoding: "utf8" }), /inchangé/);
    // La sonde du site lit cette date : contrôle du 01/12 → silencieuse le 15/01, avertit le 16/01 (45 jours).
    const meta = JSON.parse(fs.readFileSync(site, "utf8"));
    assert.equal(F.fraicheurDiagnostic(meta, new Date("2027-01-15T12:00:00Z")).etat, "ok");
    assert.equal(F.fraicheurDiagnostic(meta, new Date("2027-01-16T12:00:00Z")).alertes[0].code, "perime");
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test("ligne de commande : marquer sur un fichier absent, illisible ou avec une date invalide → message d'une ligne, code 1, sans pile", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dpef-verifie-"));
  try {
    const illisible = path.join(dir, "illisible.json"), ok = path.join(dir, "ok.json");
    fs.writeFileSync(illisible, "<html>");
    fs.writeFileSync(ok, JSON.stringify({ v: 4, genere: "2026-06-01" }));
    for (const [args, motif] of [[[path.join(dir, "absent.json")], /absent ou illisible/], [[illisible], /absent ou illisible/],
      [[ok, "2026-02-30"], /date de contrôle invalide/]]) {
      const r = spawnSync(process.execPath, [SCRIPT, "marquer", ...args], { encoding: "utf8" });
      assert.equal(r.status, 1, r.stderr);
      assert.match(r.stderr, /^::error::verifie\.js marquer : /);
      assert.match(r.stderr, motif);
      assert.equal(r.stderr.trim().split("\n").length, 1, "une seule ligne, pas de pile : " + r.stderr);
      assert.doesNotMatch(r.stderr, /\s+at\s/);
    }
    assert.equal(fs.readFileSync(illisible, "utf8"), "<html>", "fichier illisible laissé tel quel");
    assert.equal(JSON.parse(fs.readFileSync(ok, "utf8")).verifie, undefined, "date invalide : rien d'écrit");
    assert.equal(fs.existsSync(path.join(dir, "absent.json")), false, "fichier absent : pas créé");
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test("workflows : verifie marqué au contrôle mensuel (rien de neuf) et à la publication, reporté par « Publier le site »", () => {
  const d = fs.readFileSync(path.join(RACINE, ".github/workflows/donnees-communes.yml"), "utf8").replace(/\r\n/g, "\n"); // fins de ligne CRLF (core.autocrlf)
  assert.match(d, /\n  marquer:\n[\s\S]*?if: needs\.verifier\.outputs\.changed == 'false'[\s\S]*?contents: write[\s\S]*?persist-credentials: false[\s\S]*?verifie\.js marquer precedent\/meta\.json[\s\S]*?for essai in 1 2 3[\s\S]*?gh release upload donnees-communes precedent\/meta\.json --clobber/);
  // Le job verifier (réponses externes) reste en lecture seule ; l'alerte couvre aussi le job marquer.
  const verifier = d.slice(d.indexOf("\n  verifier:\n"), d.indexOf("\n  marquer:\n")).replace(/^\s*#.*$/gm, ""); // sans commentaires
  assert.doesNotMatch(verifier, /contents: write/);
  assert.match(d, /needs\.marquer\.result/);
  assert.match(d, /verifie\.js marquer data\/communes\/meta\.json/);
  const p = fs.readFileSync(path.join(RACINE, ".github/workflows/publier-site.yml"), "utf8");
  assert.match(p, /archive\.sh meta meta-release[\s\S]*?verifie\.js reporter _site\/data\/communes\/meta\.json meta-release\/meta\.json/);
});
