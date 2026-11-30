const test = require("node:test");
const assert = require("node:assert/strict");
const F = require("../js/favoris.js");

const memStorage = (init = {}) => { const m = { ...init }; return { m, getItem: k => m[k] ?? null, setItem: (k, v) => { m[k] = String(v); } }; };
const ROW = { numero_dpe: "2169E0622408L", adresse_ban: "12 Rue Test 69003 Lyon", surface_habitable_logement: 32.5, etiquette_dpe: "D", etiquette_ges: "B",
  conso_5_usages_par_m2_ep: 231, emission_ges_5_usages_par_m2: 21, date_etablissement_dpe: "2024-05-02" };
const NOW = new Date(2026, 10, 30);

test("favori : données minimales, clé versionnée", () => {
  const st = memStorage(), s = F.favCreateStore(st);
  assert.equal(F.FAV_KEY, "dpef:v1:favoris");
  assert.deepEqual(s.add(ROW, NOW, "≈ 250 000 €"), { ok: true, full: false });
  const f = s.list()[0];
  assert.deepEqual(f, { numero: "2169E0622408L", adresse: "12 Rue Test 69003 Lyon", surface: 32.5, etiq: "D", ges: "B", conso: 231, gesVal: 21,
    date: "2024-05-02", note: "", estim: "≈ 250 000 €", ajoute: "2026-11-30" });
  assert.ok(st.m[F.FAV_KEY].includes("2169E0622408L"));
  assert.ok(s.has("2169E0622408L"));
});

test("favori : doublon ignoré, note éditable, suppression, rechargement", () => {
  const st = memStorage(), s = F.favCreateStore(st);
  s.add(ROW, NOW); s.add(ROW, NOW);
  assert.equal(s.list().length, 1);
  s.setNote("2169E0622408L", "  à revoir  ");
  const s2 = F.favCreateStore(st); // nouvelle session : relu depuis le stockage
  assert.equal(s2.get("2169E0622408L").note, "à revoir");
  s2.remove("2169E0622408L");
  assert.equal(F.favCreateStore(st).list().length, 0);
});

test("favori : stockage absent, corrompu, plein ou refusé → pas d'exception", () => {
  const sans = F.favCreateStore(null);
  assert.equal(sans.persistent, false);
  sans.add(ROW, NOW);
  assert.equal(sans.list().length, 1); // conservé en mémoire pour la session
  assert.equal(F.favCreateStore(memStorage({ [F.FAV_KEY]: "{pas du json" })).list().length, 0);
  assert.equal(F.favCreateStore(memStorage({ [F.FAV_KEY]: '{"a":1}' })).list().length, 0);
  const plein = { getItem: () => null, setItem: () => { throw new Error("quota"); } };
  const p = F.favCreateStore(plein);
  assert.equal(p.persistent, true);
  p.add(ROW, NOW);
  assert.equal(p.persistent, false); // l'échec d'écriture est signalé
  const refuse = { getItem: () => { throw new Error("refusé"); }, setItem: () => {} };
  assert.equal(F.favCreateStore(refuse).list().length, 0);
});

test("favori : enregistrements invalides écartés à la lecture", () => {
  const raw = JSON.stringify([{ numero: "2169E0622408L", adresse: 5, surface: "abc", note: "x".repeat(999) }, { numero: "<script>" }, null, "x"]);
  const l = F.favCreateStore(memStorage({ [F.FAV_KEY]: raw })).list();
  assert.equal(l.length, 1);
  assert.equal(l[0].surface, null);
  assert.equal(l[0].note.length, 300);
});

test("favori : limite", () => {
  const s = F.favCreateStore(memStorage());
  for (let i = 0; i < F.FAV_MAX; i++) s.add({ ...ROW, numero_dpe: "N" + String(i).padStart(8, "0") }, NOW);
  assert.deepEqual(s.add({ ...ROW, numero_dpe: "ZZZZZZZZ" }, NOW), { ok: false, full: true });
});

test("nom par défaut d'une recherche", () => {
  assert.equal(F.favSearchName({ loc: "69003, 69006", type: "appartement", surf: "32.5", conso: "531", ges: "21" }),
    "69003, 69006 · appartement · 32,5 m² · 531 kWh/m²/an · 21 kg CO₂/m²/an");
  assert.equal(F.favSearchName({ numero: "2169e0622408l" }), "DPE n° 2169E0622408L");
  assert.equal(F.favSearchName({ loc: "69" }), "69");
});

test("recherches sauvegardées : ajout, doublon, limite de 10, consultation", () => {
  const st = memStorage(), s = F.favCreateSearchStore(st);
  const r = s.add({ loc: "69003", conso: "250" }, "#/dpe?loc=69003&conso=250", "", new Date(2026, 10, 1));
  assert.equal(r.ok, true);
  const rec = s.get(r.id);
  assert.equal(rec.seen, "2026-11-01");
  assert.equal(rec.name, "69003 · 250 kWh/m²/an");
  assert.equal(s.add({ loc: "69003", conso: "250" }, "#/dpe?loc=69003&conso=250").reason, "doublon");
  assert.equal(s.add({ conso: "250" }, "#/dpe?conso=250").reason, "vide");
  s.markSeen(r.id, new Date(2026, 10, 20));
  assert.equal(F.favCreateSearchStore(st).get(r.id).seen, "2026-11-20");
  for (let i = 0; i < 9; i++) assert.equal(s.add({ loc: "6900" + i }, "#/dpe?loc=6900" + i).ok, true);
  assert.equal(s.list().length, 10);
  assert.equal(s.add({ loc: "75001" }, "#/dpe?loc=75001").reason, "limite");
  s.remove(r.id);
  assert.equal(s.list().length, 9);
});

test("recherches sauvegardées : stockage corrompu ou absent", () => {
  assert.equal(F.favCreateSearchStore(memStorage({ [F.FAV_SEARCH_KEY]: "[[" })).list().length, 0);
  const sans = F.favCreateSearchStore(null);
  assert.equal(sans.persistent, false);
  assert.equal(sans.add({ loc: "69003" }, "#/dpe?loc=69003").ok, true);
});

test("normalisation du hash : l'étape d'élargissement est retirée", () => {
  assert.equal(F.favNormHash("#/dpe?loc=69003&elargi=2"), "#/dpe?loc=69003");
  assert.equal(F.favNormHash("#/dpe?elargi=1"), "#/dpe");
  assert.equal(F.favNormHash("#/dpe?loc=69003"), "#/dpe?loc=69003");
});

test("comptage des nouveaux DPE : fenêtre glissante sur la date de réception, plus récents d'abord", () => {
  const base = new URLSearchParams({ size: "500", select: "a,b", sort: "-date_etablissement_dpe", code_postal_ban_in: "69003" });
  const p = F.favNewParams(base, "2026-11-30", false);
  assert.equal(p.get("size"), "200");
  assert.equal(p.get("select"), "numero_dpe,date_reception_dpe");
  assert.equal(p.get("sort"), "-date_reception_dpe");
  assert.equal(p.get("date_reception_dpe_gte"), "2026-10-31"); // 30 jours avant la consultation
  assert.equal(p.has("date_etablissement_dpe_gte"), false);
  assert.equal(p.get("code_postal_ban_in"), "69003");
  assert.equal(base.get("size"), "500"); // paramètres d'origine non modifiés
  assert.equal(F.favNewParams(base, "2027-01-10", false).get("date_reception_dpe_gte"), "2026-12-11");
  const rows = F.favNewParams(base, "2026-11-30", true);
  assert.equal(rows.get("select"), "a,b,numero_dpe,date_reception_dpe");
});

test("comptage : un DPE établi avant la visite mais publié après est compté, un DPE déjà vu non", () => {
  // consultation le 30/11 : la base contient A (reçu le 25/11) ; B est établi le 24/11 mais publié le 02/12 (reçu le 25/11 : date passée)
  const s = { seen: "2026-11-30", known: ["AAAAAA01"] };
  const rows = [{ numero_dpe: "BBBBBB02", date_reception_dpe: "2026-11-25" }, { numero_dpe: "AAAAAA01", date_reception_dpe: "2026-11-25" },
    { numero_dpe: "CCCCCC03", date_reception_dpe: "2026-12-02" }];
  assert.deepEqual(F.favNewRows(rows, s).map(r => r.numero_dpe), ["BBBBBB02", "CCCCCC03"]);
  // recherche enregistrée avant cette version (pas de relevé) : seulement les reçus après le jour de consultation
  assert.deepEqual(F.favNewRows(rows, { seen: "2026-11-30" }).map(r => r.numero_dpe), ["CCCCCC03"]);
});

test("recherche enregistrée : relevé des numéros vus, borné et nettoyé", () => {
  const st = memStorage(), s = F.favCreateSearchStore(st);
  const r = s.add({ loc: "69003" }, "#/dpe?loc=69003");
  assert.equal(s.get(r.id).known, undefined);
  s.markSeen(r.id, new Date(2026, 10, 30), ["AAAAAA01", "<x>", 5, "BBBBBB02"]);
  assert.deepEqual(F.favCreateSearchStore(st).get(r.id).known, ["AAAAAA01", "BBBBBB02"]);
  s.markSeen(r.id, new Date(2026, 11, 1)); // sans relevé : l'ancien est conservé
  assert.deepEqual(s.get(r.id).known, ["AAAAAA01", "BBBBBB02"]);
  s.setKnown(r.id, Array.from({ length: 500 }, (_, i) => "N" + String(i).padStart(8, "0")));
  assert.equal(s.get(r.id).known.length, 200);
});

test("deux onglets : les écritures sont fusionnées, pas écrasées", () => {
  const st = memStorage(), a = F.favCreateStore(st), b = F.favCreateStore(st);
  a.add(ROW, NOW);
  b.add({ ...ROW, numero_dpe: "9999E0000000A" }, NOW); // b ne connaît pas encore le favori de a
  assert.deepEqual(F.favCreateStore(st).list().map(f => f.numero).sort(), ["2169E0622408L", "9999E0000000A"]);
  a.setNote("9999E0000000A", "vu par a");
  b.remove("2169E0622408L");
  const fin = F.favCreateStore(st).list();
  assert.deepEqual(fin.map(f => f.numero), ["9999E0000000A"]);
  assert.equal(fin[0].note, "vu par a");
  assert.equal(a.reload() && a.list().length, 1); // événement « storage »
  const sa = F.favCreateSearchStore(st), sb = F.favCreateSearchStore(st);
  sa.add({ loc: "69003" }, "#/dpe?loc=69003"); sb.add({ loc: "75001" }, "#/dpe?loc=75001");
  assert.equal(F.favCreateSearchStore(st).list().length, 2);
  assert.equal(sb.add({ loc: "69003" }, "#/dpe?loc=69003").reason, "doublon"); // doublon vu dans l'autre onglet
});

test("comparateur : ids valides, dédoublonnés, 4 au plus", () => {
  assert.deepEqual(F.favParseIds("A1B2C3D4,A1B2C3D4,x,E5F6G7H8"), ["A1B2C3D4", "E5F6G7H8"]);
  assert.deepEqual(F.favParseIds("AAAAAA1,BBBBBB2,CCCCCC3,DDDDDD4,EEEEEE5"), ["AAAAAA1", "BBBBBB2", "CCCCCC3", "DDDDDD4"]);
  assert.deepEqual(F.favParseIds(null), []);
  assert.deepEqual(F.favParseIds("<img src=x>,a b"), []);
  assert.equal(F.favCompareHash(["AAAAAA1", "BBBBBB2"]), "#/comparer?ids=AAAAAA1,BBBBBB2");
});

test("comparateur : tableau (conso avant recalcul 2026, validité, location, estimation)", () => {
  const a = { ...ROW, code_departement_ban: "69", date_derniere_modification_dpe: "2026-01-07", conso_5_usages_par_m2_ef: 150, annee_construction: 1975,
    cout_total_5_usages: 1234.6, type_batiment: "appartement", date_fin_validite_dpe: "2034-05-01" };
  const b = { numero_dpe: "9999E0000000A", adresse_ban: "5 Rue Autre", surface_habitable_logement: 60, etiquette_dpe: "G", code_departement_ban: "75",
    date_etablissement_dpe: "2024-01-01" };
  const m = F.favCompareModel([a, b], { [a.numero_dpe]: "≈ 250 000 €" }, NOW);
  assert.deepEqual(m.head.map(h => h.titre), ["12 Rue Test 69003 Lyon", "5 Rue Autre"]);
  const row = l => m.rows.find(r => r.label === l);
  assert.equal(row("Surface habitable").cells[0].t, "32,5 m²");
  assert.equal(row("Étiquette DPE").cells[1].e, "G");
  assert.equal(row("Étiquette GES").cells[1].t, "—");
  assert.match(row("Conso avant recalcul 2026").cells[0].t, /kWh\/m²\/an/);
  assert.equal(row("Conso avant recalcul 2026").cells[1].t, "inchangée ou non calculable");
  assert.equal(row("Coût annuel estimé").cells[1].t, "—");
  assert.match(row("Validité").cells[0].t, /Valide jusqu'au/);
  assert.equal(row("Estimation (si connue)").cells[0].t, "≈ 250 000 €");
  assert.equal(row("Estimation (si connue)").cells[1].t, "non connue");
  assert.ok(row("Location").cells[1].t.length > 3);
  assert.equal(m.rows.every(r => r.cells.length === 2), true);
});

test("export CSV des favoris : colonnes cohérentes", () => {
  const s = F.favCreateStore(memStorage()); s.add(ROW, NOW);
  const f = s.list()[0];
  assert.equal(F.FAV_CSV_COLUMNS.find(c => c.h === "Surface (m²)").get(f), 32.5);
  assert.match(F.FAV_CSV_COLUMNS.at(-1).get(f), /afficher-dpe\/2169E0622408L$/);
});
