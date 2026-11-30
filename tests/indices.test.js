const test = require("node:test");
const assert = require("node:assert/strict");
const { IDX, pickIndex } = require("../js/indices.js");

const row = (insee, dep, reg) => ({ code_insee_ban:insee, code_departement_ban:dep, code_region_ban:reg });

test("agglomération : Lyon (arrondissement), Marseille (arrondissement), Lille (maisons)", () => {
  assert.equal(pickIndex(row("69383", "69", "84"), "A").key, "LYON");
  assert.equal(pickIndex(row("13205", "13", "93"), "A").key, "MARS");
  assert.equal(pickIndex(row("59350", "59", "32"), "M").key, "LILLE");
});

test("agglomération sans le type demandé : repli sur la région (ancienne région publiée)", () => {
  assert.equal(pickIndex(row("69383", "69", "84"), "M").key, "R82");
  assert.equal(pickIndex(row("59350", "59", "32"), "A").key, "R31");
  assert.equal(pickIndex(row("13055", "13", "93"), "M").key, "R93");
});

test("département : Île-de-France, Paris maisons -> région IDF", () => {
  assert.equal(pickIndex(row("92050", "92", "11"), "A").key, "D92");
  assert.equal(pickIndex(row("75111", "75", "11"), "A").key, "D75");
  const m = pickIndex(row("75111", "75", "11"), "M");
  assert.equal(m.key, "R11");
  assert.equal(m.idbank, IDX.R11.M);
});

test("région : code région ADEME", () => {
  assert.equal(pickIndex(row("06088", "06", "93"), "A").key, "R93");
  assert.equal(pickIndex(row("80021", "80", "32"), "M").key, "R32");
  assert.equal(pickIndex(row("63113", "63", "84"), "A").key, "R84");
  assert.equal(pickIndex(row("62041", "62", "32"), "A").key, "R31");
  assert.equal(pickIndex(row("38185", "38", "84"), "M").key, "R82");
});

test("Province : région non publiée, Corse, département manquant", () => {
  const p = pickIndex(row("33063", "33", "75"), "A");
  assert.equal(p.key, "PR");
  assert.equal(p.idbank, IDX.PR.A);
  assert.equal(pickIndex(row("2A004", "2A", "94"), "M").key, "PR");
  assert.equal(pickIndex(row("44109", "", ""), "A").key, "PR");
});

test("outre-mer : France", () => {
  assert.equal(pickIndex(row("97411", "974", "04"), "A").key, "FR");
  assert.equal(pickIndex(row("97105", "", "01"), "M").key, "FR");
});

test("type absent ou entrée vide : repli sans exception", () => {
  assert.equal(pickIndex(row("75111", "75", "11"), "X").key, "FR");
  assert.equal(pickIndex({}, "A").key, "PR");
  assert.equal(pickIndex(null, "M").key, "PR");
});

test("table : idbank à 9 chiffres, impairs (CVS), uniques par type", () => {
  const seen = new Set();
  for (const [k, z] of Object.entries(IDX)) {
    assert.ok(z.zone, k);
    for (const t of ["A", "M"]) if (z[t]) {
      assert.match(z[t], /^0105\d{5}$/, `${k}.${t}`);
      assert.equal(Number(z[t]) % 2, 1, `${k}.${t} doit être CVS (impair)`);
      assert.ok(!seen.has(z[t]), `doublon ${z[t]}`);
      seen.add(z[t]);
    }
  }
});

// Réseau : un échantillon d'idbank répond, trimestriel, base 2015, CVS, récent. Ignoré hors ligne.
test("réseau : l'échantillon d'idbank répond (BDM INSEE)", async t => {
  const ids = [IDX.LYON.A, IDX.LILLE.M, IDX.D92.M, IDX.R31.A, IDX.R82.M, IDX.PR.A, IDX.FR.M];
  let resp;
  try {
    resp = await Promise.all(ids.map(async id => {
      const res = await fetch(`https://bdm.insee.fr/series/sdmx/data/SERIES_BDM/${id}?startPeriod=2024-Q1`, { signal:AbortSignal.timeout(15000) });
      return { id, ok:res.ok, xml:await res.text() };
    }));
  } catch (e) { return t.skip(`réseau indisponible : ${e.message}`); }
  for (const { id, ok, xml } of resp) {
    assert.ok(ok, id);
    assert.match(xml, /FREQ="T"/, id);
    assert.match(xml, /Série CVS/, id);
    assert.match(xml, /annuelle 2015/, id);
    const qs = [...xml.matchAll(/TIME_PERIOD="(\d{4}-Q\d)"/g)].map(m => m[1]).sort();
    assert.ok(qs.length && qs[qs.length - 1] >= "2025-Q1", `${id} obsolète : ${qs.pop()}`);
  }
});
