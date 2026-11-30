const test = require("node:test");
const assert = require("node:assert/strict");
const E = require("../js/export.js");

test("cellule CSV : nombres à virgule décimale, nuls vides", () => {
  assert.equal(E.expCsvCell(12.5), "12,5");
  assert.equal(E.expCsvCell(-3), "-3"); // un nombre négatif n'est pas une formule
  assert.equal(E.expCsvCell(0), "0");
  assert.equal(E.expCsvCell(null), "");
  assert.equal(E.expCsvCell(undefined), "");
  assert.equal(E.expCsvCell(NaN), "");
  assert.equal(E.expCsvCell(Infinity), "");
});

test("cellule CSV : échappement des guillemets, séparateurs et retours ligne", () => {
  assert.equal(E.expCsvCell('dit "oui"'), '"dit ""oui"""');
  assert.equal(E.expCsvCell("a;b"), '"a;b"');
  assert.equal(E.expCsvCell("l1\nl2"), '"l1\nl2"');
  assert.equal(E.expCsvCell("l1\r\nl2"), '"l1\r\nl2"');
  assert.equal(E.expCsvCell("a,b"), "a,b"); // la virgule n'est pas un séparateur ici
});

test("cellule CSV : protection contre l'injection de formules", () => {
  for (const s of ["=1+1", "+SUM(A1)", "-2+3", "@cmd", "\tx", "\rx"]) {
    const out = E.expCsvCell(s);
    assert.ok(out.replace(/^"/, "").startsWith("'"), `${JSON.stringify(s)} → ${JSON.stringify(out)}`);
  }
  assert.equal(E.expCsvCell('=HYPERLINK("http://x";"y")'), '"\'=HYPERLINK(""http://x"";""y"")"');
  assert.equal(E.expCsvCell("12 rue Haute"), "12 rue Haute");
});

test("CSV complet : en-tête, lignes CRLF, séparateur ;", () => {
  const cols = [{ h: "N° DPE", get: r => r.n }, { h: "Surface (m²)", get: r => r.s }, { h: "Adresse", get: r => r.a }];
  const csv = E.expBuildCsv(cols, [{ n: "123", s: 32.5, a: "1 rue; Test" }, { n: "456", s: null, a: "=x" }]);
  assert.equal(csv, "N° DPE;Surface (m²);Adresse\r\n123;32,5;\"1 rue; Test\"\r\n456;;'=x\r\n");
  assert.equal(E.EXP_BOM, "﻿");
});

test("profil : nettoyage et stockage", () => {
  const p = E.expCleanProfil({ nom: "  Agence  ", tel: 1, email: "a@b.fr", logo: "javascript:alert(1)" });
  assert.deepEqual(p, { logo: "", nom: "Agence", tel: "", email: "a@b.fr" });
  const logo = "data:image/png;base64,iVBORw0KGgo=";
  assert.equal(E.expCleanProfil({ logo }).logo, logo);
  const mem = {}; const st = { getItem: k => mem[k] ?? null, setItem: (k, v) => { mem[k] = v; } };
  assert.equal(E.expSaveProfil(st, { nom: "X", logo }), true);
  assert.deepEqual(E.expLoadProfil(st), { logo, nom: "X", tel: "", email: "" });
  assert.equal(E.EXP_PROFIL_KEY, "dpef:v1:profil");
});

test("profil : stockage refusé ou corrompu sans exception", () => {
  const plein = { getItem: () => null, setItem: () => { throw new Error("quota"); } };
  assert.equal(E.expSaveProfil(plein, { nom: "X" }), false);
  assert.deepEqual(E.expLoadProfil({ getItem: () => "{pas du json" }), { logo: "", nom: "", tel: "", email: "" });
  assert.deepEqual(E.expLoadProfil({ getItem: () => { throw new Error("refusé"); } }), { logo: "", nom: "", tel: "", email: "" });
});

test("réduction d'image : jamais d'agrandissement, ratio conservé", () => {
  assert.deepEqual(E.expFitSize(1000, 500, 320), { w: 320, h: 160 });
  assert.deepEqual(E.expFitSize(100, 50, 320), { w: 100, h: 50 });
  assert.deepEqual(E.expFitSize(0, 50, 320), { w: 0, h: 0 });
  assert.equal(E.expDataUrlBytes("data:image/png;base64," + "A".repeat(400)), 300);
});

test("en-tête d'impression : échappe les saisies, mentionne la non-expertise", () => {
  const h = E.expPrintHeaderHtml({ nom: "<b>Agence</b>", tel: "01 02", email: "a@b.fr", logo: "" }, "30/11/2026");
  assert.ok(h.includes("&lt;b&gt;Agence&lt;/b&gt;"));
  assert.ok(!h.includes("<b>Agence</b>"));
  assert.ok(h.includes("30/11/2026") && h.includes("pas une expertise") && h.includes("ADEME"));
  assert.ok(!h.includes("<img"));
  const avecLogo = E.expPrintHeaderHtml({ logo: "data:image/png;base64,AAAA" }, "30/11/2026");
  assert.ok(avecLogo.includes('<img class="ph-logo"'));
});

test("cellule CSV : jamais de notation exponentielle, LF en tête neutralisé", () => {
  assert.equal(E.expCsvCell(1e-7), "0,0000001");
  assert.equal(E.expCsvCell(-1.5e-9), "-0,0000000015");
  assert.equal(E.expCsvCell(1e21), "1000000000000000000000");
  assert.equal(E.expCsvCell(123456.789), "123456,789");
  assert.equal(E.expCsvCell("\n=1+1"), "\"'\n=1+1\"");
});
