const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { peremption, echapper } = require("./_peremption");

test("peremption : strict par défaut, avertissement (annotation, résumé, diagnostic) avec PEREMPTION=avertir", t => {
  const avant = { p: process.env.PEREMPTION, s: process.env.GITHUB_STEP_SUMMARY };
  const resume = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "peremption-")), "resume.md");
  try {
    delete process.env.PEREMPTION;
    peremption(t, true, "à jour");
    assert.throws(() => peremption(t, false, "barème à revoir"), /barème à revoir/);
    process.env.PEREMPTION = "avertir";
    process.env.GITHUB_STEP_SUMMARY = resume;
    const log = console.log, lignes = [], diags = [];
    console.log = s => lignes.push(s);
    try { peremption({ diagnostic: d => diags.push(d) }, false, "barème à revoir"); } finally { console.log = log; }
    assert.deepEqual(lignes, ["::warning title=Péremption::barème à revoir"]);
    assert.deepEqual(diags, ["AVERTISSEMENT : barème à revoir"]);
    assert.equal(fs.readFileSync(resume, "utf8"), "- ⚠️ **Péremption** : barème à revoir\n");
  } finally {
    for (const [k, v] of [["PEREMPTION", avant.p], ["GITHUB_STEP_SUMMARY", avant.s]]) if (v === undefined) delete process.env[k]; else process.env[k] = v;
    fs.rmSync(path.dirname(resume), { recursive: true, force: true });
  }
});

test("echapper : caractères spéciaux des annotations GitHub", () => {
  assert.equal(echapper("50 %\r\nfin"), "50 %25%0D%0Afin");
});
