// Résumé de job du pipeline « Données DVF par commune » (scripts/communes/resume.js, A14). Aucun accès réseau.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const S = require("../scripts/communes/resume.js");

const SCRIPT = path.join(__dirname, "..", "scripts", "communes", "resume.js");
// Horodatage réel des lignes de build.js : fonction hms extraite de son source (même format que le journal du workflow).
const SRC_BUILD = fs.readFileSync(path.join(__dirname, "..", "scripts", "communes", "build.js"), "utf8");
const hms = require("node:vm").runInNewContext(SRC_BUILD.match(/^const hms = (.*);$/m)[1]);
const L = (ms, t) => `[${hms(ms)}] ${t}`;
const JOURNAL = [
  L(1000, "Départements : 3 (59,2A,971)"),
  L(180000, "ATTENTION Département 2A en échec : Error: IGN IRIS 2A : HTTP 503"),
  L(3723000, "== Récapitulatif =="),
  L(3723000, "1 départements traités, 0 sans données DVF, 2 en échec"),
  L(3723000, "ÉCHEC 2A : IGN IRIS 2A : HTTP 503 | <b>x</b>"),
  L(3723000, "ÉCHEC 971 : ADEME : réponse tronquée"),
].join("\n");

test("build.js écrit bien les lignes lues par le résumé (log horodaté, « ÉCHEC <dep> : <erreur> », récapitulatif)", () => {
  assert.equal(hms(3723000), "1h02m03s");
  assert.ok(SRC_BUILD.includes("const log = (...a) => console.log(`[${hms(Date.now() - t0)}]`, ...a);"));
  assert.ok(SRC_BUILD.includes("log(`ÉCHEC ${r.dep} : ${r.erreur}`)"));
  assert.ok(SRC_BUILD.includes('log("== Récapitulatif ==")'));
  assert.deepEqual(S.echecsDuJournal(L(5000, "ÉCHEC 2B : x")), [{ dep: "2B", erreur: "x" }]);
});

test("départements en échec lus dans le récapitulatif de build.js (pas dans les messages intermédiaires)", () => {
  assert.deepEqual(S.echecsDuJournal(JOURNAL), [{ dep: "2A", erreur: "IGN IRIS 2A : HTTP 503 | <b>x</b>" }, { dep: "971", erreur: "ADEME : réponse tronquée" }]);
  assert.deepEqual(S.echecsDuJournal(""), []);
});

test("résumé d'un groupe : durée, issue, échecs ; tableau Markdown échappé", () => {
  const r = S.resumeGroupe({ id: 2, deps: "59,2A,971", debut: 1000, fin: 1000 + 3723, issue: "failure", journal: JOURNAL });
  assert.equal(r.dureeS, 3723);
  assert.deepEqual(r.deps, ["59", "2A", "971"]);
  assert.equal(r.recapitulatif, true);
  const ok = S.resumeGroupe({ id: 1, deps: "01", debut: 0, fin: 75, issue: "success", journal: "[00:01:15] == Récapitulatif ==" });
  const md = S.markdownGroupes([r, ok]);
  assert.match(md, /\| 1 \| 1 \(01\) \| 1 min 15 s \| ✅ success \| aucun \|/);
  assert.match(md, /\| 2 \| 3 \(59, 2A, 971\) \| 1 h 02 min \| ❌ failure \| 2A \(IGN IRIS 2A : HTTP 503 \\\| &lt;b&gt;x&lt;\/b&gt;\) ; 971 /);
  assert.match(md, /\*\*Départements en échec : 2A, 971\*\*/);
  assert.ok(md.indexOf("| 1 |") < md.indexOf("| 2 |"), "groupes triés");
  const sansRecap = S.markdownGroupes([S.resumeGroupe({ id: 3, deps: "75", debut: 0, fin: 10, issue: "cancelled", journal: "" })]);
  assert.match(sansRecap, /inconnu \(pas de récapitulatif/);
  assert.match(sansRecap, /Aucun département en échec signalé/);
});

test("statistiques des données : communes, ventes, part des ventes rattachées à un IRIS, IRIS publiés, versions", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dpef-resume-"));
  try {
    fs.mkdirSync(path.join(dir, "59")); fs.mkdirSync(path.join(dir, "01"));
    fs.writeFileSync(path.join(dir, "meta.json"), JSON.stringify({ v: 4, genere: "2026-12-01", periode: { debut: "2021-01-01", fin: "2025-12-31" }, communes: 3, departements: ["01", "59"] }));
    fs.writeFileSync(path.join(dir, "59", "59350.json"), JSON.stringify({ v: 4, types: { A: { tout: { n: 900 } }, M: { tout: { n: 100 } } }, irisCouverture: { iris: 100, publies: 80, ventes: 1000, hors: 50 } }));
    fs.writeFileSync(path.join(dir, "59", "59009.json"), JSON.stringify({ v: 4, types: { A: { tout: { n: 50 } } }, irisCouverture: { iris: 20, publies: 10, ventes: 50, hors: 0 } }));
    fs.writeFileSync(path.join(dir, "01", "01001.json"), JSON.stringify({ v: 3, types: { M: { tout: { n: 12 } } } }));
    const s = S.statsDonnees(dir);
    assert.equal(s.fichiers, 3);
    assert.equal(s.ventes, 1062);
    assert.equal(s.ventesA, 950);
    assert.equal(s.decoupees, 2);
    assert.equal(s.ventesDecoupees, 1050);
    assert.equal(s.horsIris, 50);
    assert.deepEqual(s.versions, { 3: 1, 4: 2 });
    const md = S.markdownDonnees(s, 4);
    assert.match(md, /\| Version du format \| v4 — fichiers : v3 : 1, v4 : 2 \|/);
    assert.match(md, /\| Ventes retenues \| 1 062 \(appartements 950, maisons 112\) \|/);
    assert.match(md, /\| Ventes rattachées à un IRIS \(communes découpées\) \| 95,2 % de 1 050 \(2 communes découpées\) \|/);
    assert.match(md, /\| IRIS publiés \(≥ 5 ventes\) \| 75,0 % \(90 sur 120\) \|/);
    assert.doesNotMatch(md, /attendue/);
    assert.match(S.markdownDonnees({ ...s, v: 3 }, 4), /v3 \(attendue : v4\)/);
    // Ligne de commande (sortie standard redirigée vers $GITHUB_STEP_SUMMARY par le workflow)
    assert.match(execFileSync(process.execPath, [SCRIPT, "donnees", dir], { encoding: "utf8" }), /### Données publiées/);
    const j = path.join(dir, "journal.txt"), sortie = path.join(dir, "g", "resume-groupe-2.json");
    fs.writeFileSync(j, JOURNAL); fs.mkdirSync(path.dirname(sortie));
    assert.match(execFileSync(process.execPath, [SCRIPT, "groupe", "2", "59,2A,971", "100", "160", "failure", j, sortie], { encoding: "utf8" }), /1 min 00 s/);
    assert.equal(S.lireResumesGroupes(dir).length, 1);
    assert.match(execFileSync(process.execPath, [SCRIPT, "groupes", dir], { encoding: "utf8" }), /Départements en échec : 2A, 971/);
    assert.match(execFileSync(process.execPath, [SCRIPT, "groupes", path.join(dir, "absent")], { encoding: "utf8" }), /Aucun résumé de groupe/);
    // Journal absent : résumé quand même
    assert.match(execFileSync(process.execPath, [SCRIPT, "groupe", "4", "75", "0", "5", "failure", path.join(dir, "rien.txt"), path.join(dir, "g4.json")], { encoding: "utf8" }), /inconnu/);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
