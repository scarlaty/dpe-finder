const test = require("node:test");
const assert = require("node:assert/strict");
const P = require("../js/prospection.js");

const NOW = new Date(2026, 10, 30, 15, 0, 0); // 30/11/2026

// Faux localStorage (Map) ; fail : setItem lève (quota, navigation privée).
function fakeStorage(init = {}, { fail = false } = {}) {
  const m = new Map(Object.entries(init));
  return { m, getItem: k => m.has(k) ? m.get(k) : null, setItem(k, v) { if (fail) throw new Error("quota"); m.set(k, String(v)); } };
}

test("dates : ajout de jours et format français", () => {
  assert.equal(P.proAddDays("2026-11-30", -30), "2026-10-31");
  assert.equal(P.proAddDays("2026-03-01", -1), "2026-02-28");
  assert.equal(P.proAddDays("2026-12-31", 1), "2027-01-01");
  assert.equal(P.proFrDate("2026-11-24"), "24/11/2026");
  assert.equal(P.proFrDate("2026-11-24T10:00:00"), "24/11/2026");
  assert.equal(P.proFrDate(""), "");
  assert.equal(P.proFrDate(null), "");
});

test("hash : lecture avec valeurs par défaut et valeurs invalides écartées", () => {
  assert.deepEqual(P.proParseQuery("loc=69003&jours=30&type=appartement&etiq=F,G"),
    { loc: "69003", jours: 30, type: "appartement", etiq: ["F", "G"] });
  assert.deepEqual(P.proParseQuery(""), { loc: "", jours: 30, type: "", etiq: [] });
  assert.deepEqual(P.proParseQuery("?loc=69003,%2069006&jours=45&type=chateau&etiq=g,x,f,F"),
    { loc: "69003,69006", jours: 30, type: "", etiq: ["F", "G"] });
  // Les 7 étiquettes cochées = aucun filtre : même état (et même hash) que « aucune case cochée ».
  assert.deepEqual(P.proParseQuery("loc=69003&etiq=A,B,C,D,E,F,G").etiq, []);
  assert.equal(P.proBuildHash(P.proNormState({ loc: "69003", etiq: [..."ABCDEFG"] })), P.proBuildHash(P.proNormState({ loc: "69003" })));
  assert.equal(P.proParseQuery("loc=2a&jours=7").loc, "2A");
  assert.equal(P.proParseQuery("jours=90").jours, 90);
});

test("hash : écriture canonique et aller-retour", () => {
  const st = { loc: "69003, 69006", jours: 15, type: "maison", etiq: ["G", "F"] };
  const h = P.proBuildHash(st);
  assert.equal(h, "#/prospection?loc=69003,69006&jours=15&type=maison&etiq=F,G");
  assert.deepEqual(P.proParseQuery(h.split("?")[1]), P.proNormState(st));
  assert.equal(P.proBuildHash({ loc: "69" }), "#/prospection?loc=69&jours=30");
});

test("localisation : validation", () => {
  assert.equal(P.proValidateLoc("69003, 69006"), "");
  assert.equal(P.proValidateLoc("69"), "");
  assert.equal(P.proValidateLoc("2B"), "");
  assert.equal(P.proValidateLoc("971"), "");
  assert.match(P.proValidateLoc(""), /Indiquez/);
  assert.match(P.proValidateLoc("Lyon"), /Localisation/);
  assert.match(P.proValidateLoc("69003 69"), /Localisation/);
});

test("requête : codes postaux, date de début, tri et champs", () => {
  const p = P.proBuildParams({ loc: "69003,69006", jours: 30 }, NOW);
  assert.equal(p.get("code_postal_ban_in"), "69003,69006");
  assert.equal(p.get("code_departement_ban_eq"), null);
  assert.equal(p.get("date_etablissement_dpe_gte"), "2026-10-31");
  assert.equal(p.get("sort"), "-date_etablissement_dpe");
  assert.equal(p.get("size"), String(P.PRO_PAGE));
  assert.equal(p.get("type_batiment_eq"), null);
  assert.equal(p.get("etiquette_dpe_in"), null);
  const sel = p.get("select").split(",");
  for (const f of ["numero_dpe", "adresse_ban", "date_reception_dpe", "etiquette_dpe", "coordonnee_cartographique_x_ban"]) assert.ok(sel.includes(f), f);
});

test("requête : département, type et étiquettes", () => {
  const p = P.proBuildParams({ loc: "2a", jours: 7, type: "maison", etiq: ["F", "G"] }, NOW);
  assert.equal(p.get("code_departement_ban_eq"), "2A");
  assert.equal(p.get("code_postal_ban_in"), null);
  assert.equal(p.get("date_etablissement_dpe_gte"), "2026-11-23");
  assert.equal(p.get("type_batiment_eq"), "maison");
  assert.equal(p.get("etiquette_dpe_in"), "F,G");
  // sept classes = pas de filtre
  assert.equal(P.proBuildParams({ loc: "69", etiq: [..."ABCDEFG"] }, NOW).get("etiquette_dpe_in"), null);
});

test("requête : localisation invalide ou absente → erreur", () => {
  assert.throws(() => P.proBuildParams({ loc: "" }, NOW), /Indiquez/);
  assert.throws(() => P.proBuildParams({ loc: "69003,69" }, NOW), /Localisation/);
});

test("requête de comptage : size=0, date de réception, mêmes filtres", () => {
  const p = P.proCountParams({ loc: "69003", type: "appartement", etiq: ["G"] }, "2026-10-31");
  assert.equal(p.get("size"), "0");
  assert.equal(p.get("date_reception_dpe_gte"), "2026-10-31");
  assert.equal(p.get("code_postal_ban_in"), "69003");
  assert.equal(p.get("etiquette_dpe_in"), "G");
  assert.equal(p.get("select"), null);
});

test("comptage par étiquette", () => {
  const c = P.proCountByLabel([{ etiquette_dpe: "F" }, { etiquette_dpe: "f" }, { etiquette_dpe: "A" }, { etiquette_dpe: "" }, {}, { etiquette_dpe: "Z" }, { etiquette_dpe: "FG" }]);
  assert.deepEqual(c, { "?": 4, A: 1, B: 0, C: 0, D: 0, E: 0, F: 2, G: 0 });
  assert.equal(P.proCountByLabel(null)["?"], 0);
});

test("tri du plus récent au plus ancien, stable", () => {
  const rows = [
    { numero_dpe: "a", date_etablissement_dpe: "2026-11-01", date_reception_dpe: "2026-11-02" },
    { numero_dpe: "b", date_etablissement_dpe: "2026-11-20", date_reception_dpe: "2026-11-21" },
    { numero_dpe: "c", date_etablissement_dpe: "2026-11-20", date_reception_dpe: "2026-11-25" },
    { numero_dpe: "d", date_etablissement_dpe: "2026-11-20", date_reception_dpe: "2026-11-25" },
  ];
  assert.deepEqual(P.proSortRows(rows).map(r => r.numero_dpe), ["c", "d", "b", "a"]);
  assert.equal(rows[0].numero_dpe, "a");
});

test("pagination : suit next, plafonne et signale la troncature", async () => {
  const pages = {
    p1: { total: 5, results: [{ n: 1 }, { n: 2 }], next: "p2" },
    p2: { total: 5, results: [{ n: 3 }, { n: 4 }], next: "p3" },
    p3: { total: 5, results: [{ n: 5 }] },
  };
  const calls = [];
  const fetchJson = async u => { calls.push(u); return pages[u]; };
  let r = await P.proFetchPages(fetchJson, "p1", 100);
  assert.equal(r.rows.length, 5); assert.equal(r.truncated, false); assert.equal(r.total, 5);
  calls.length = 0;
  r = await P.proFetchPages(fetchJson, "p1", 3);
  assert.equal(r.rows.length, 3); assert.equal(r.truncated, true); assert.equal(r.total, 5);
  assert.deepEqual(calls, ["p1", "p2"]);
  r = await P.proFetchPages(fetchJson, "p1", 4);
  assert.equal(r.rows.length, 4); assert.equal(r.truncated, true);
});

test("pagination : réponse périmée → null ; erreur propagée ; page vide arrête", async () => {
  let stale = false;
  const f = async () => { stale = true; return { total: 1, results: [{}], next: "x" }; };
  assert.equal(await P.proFetchPages(f, "u", 10, () => stale), null);
  await assert.rejects(P.proFetchPages(async () => { throw new Error("HTTP 500"); }, "u"), /HTTP 500/);
  const r = await P.proFetchPages(async () => ({ total: 9, results: [], next: "loop" }), "u");
  assert.equal(r.rows.length, 0);
});

test("colonnes CSV : statut de location et dates françaises", () => {
  const cols = P.proCsvColumns((e, dep) => ({ label: `loc ${e}/${dep}` }));
  const r = { adresse_ban: "1 rue A 69003 Lyon", complement_adresse_logement: "Apt 3", numero_etage_appartement: "2", type_batiment: "appartement",
    surface_habitable_logement: 32.5, etiquette_dpe: "F", etiquette_ges: "E", conso_5_usages_par_m2_ep: 301, date_etablissement_dpe: "2026-11-24",
    date_reception_dpe: "2026-11-25", code_departement_ban: "69", numero_dpe: "ABC123" };
  const out = Object.fromEntries(cols.map(c => [c.h, c.get(r)]));
  assert.equal(out["Statut location"], "loc F/69");
  assert.equal(out["Complément"], "Apt 3 · étage 2");
  assert.equal(out["Surface (m²)"], 32.5);
  assert.equal(out["Date d'établissement"], "24/11/2026");
  assert.equal(out["Date de réception"], "25/11/2026");
  assert.equal(cols.find(c => c.h === "Surface (m²)").get({}), null);
  assert.equal(cols.length, new Set(cols.map(c => c.h)).size);
});

test("compteur de nouveaux DPE", () => {
  assert.equal(P.proNewCount(130, 120), 10);
  assert.equal(P.proNewCount(120, 120), 0);
  assert.equal(P.proNewCount(110, 120), 0); // suppression côté ADEME : jamais négatif
  assert.equal(P.proNewCount(5, null), null);
  assert.equal(P.proNewCount(NaN, 5), null);
});

test("nom par défaut", () => {
  assert.equal(P.proDefaultName({ loc: "69003,69006", jours: 30, type: "maison", etiq: ["F", "G"] }), "69003, 69006 · 30 jours · maison · classe F, G");
  assert.equal(P.proDefaultName({ loc: "69" }), "69 · 30 jours");
});

test("stockage : entrées anciennes « A…G » et « sans filtre » dédoublonnées à la lecture (même hash)", () => {
  const st = fakeStorage();
  st.setItem(P.PRO_KEY, JSON.stringify([
    { id: "p1", name: "Toutes", d: { loc: "69003", jours: 30, etiq: [..."ABCDEFG"] }, seen: "2026-11-01" },
    { id: "p2", name: "Sans filtre", d: { loc: "69003", jours: 30 }, seen: "2026-11-02" },
    { id: "p3", name: "Passoires", d: { loc: "69003", jours: 30, etiq: ["F", "G"] }, seen: "2026-11-02" }]));
  assert.deepEqual(P.proCreateStore(st).list().map(s => s.id), ["p1", "p3"]);
});

test("stockage : ajout, doublon, renommage, consultation, suppression", () => {
  const st = fakeStorage();
  const s = P.proCreateStore(st);
  assert.equal(s.persistent, true);
  const a = s.add({ loc: "69003", jours: 30, etiq: ["F", "G"] }, NOW);
  assert.equal(a.ok, true);
  const raw = JSON.parse(st.m.get(P.PRO_KEY));
  assert.equal(raw.length, 1);
  assert.equal(raw[0].hash, "#/prospection?loc=69003&jours=30&etiq=F,G");
  assert.equal(raw[0].since, "2026-10-31");
  assert.equal(raw[0].baseline, null);
  assert.deepEqual(s.add({ loc: "69003", jours: 30, etiq: ["G", "F"] }, NOW), { ok: false, reason: "doublon", id: a.id });
  assert.equal(s.add({ loc: "Lyon" }, NOW).reason, "invalide");
  s.rename(a.id, "  Mes passoires  ");
  assert.equal(s.get(a.id).name, "Mes passoires");
  s.rename(a.id, "");
  assert.equal(s.get(a.id).name, "69003 · 30 jours · classe F, G");
  s.markSeen(a.id, new Date(2026, 11, 10), 42);
  const m = JSON.parse(st.m.get(P.PRO_KEY))[0];
  assert.equal(m.seen, "2026-12-10"); assert.equal(m.since, "2026-11-10"); assert.equal(m.baseline, 42);
  s.remove(a.id);
  assert.equal(s.list().length, 0);
  assert.deepEqual(JSON.parse(st.m.get(P.PRO_KEY)), []);
});

test("stockage : limite de prospections", () => {
  const s = P.proCreateStore(fakeStorage());
  for (let i = 0; i < P.PRO_SAVED_MAX; i++) assert.equal(s.add({ loc: String(10000 + i) }, NOW).ok, true);
  assert.equal(s.add({ loc: "99999" }, NOW).reason, "limite");
});

test("stockage : relit les données d'un autre onglet et ignore les enregistrements corrompus", () => {
  const good = { id: "x1", name: "Lyon", d: { loc: "69003", jours: 60 }, seen: "2026-11-01", since: "2026-10-02", baseline: 7, created: "2026-11-01" };
  const st = fakeStorage({ [P.PRO_KEY]: JSON.stringify([good, { id: "bad", d: { loc: "xx" } }, null, "texte", { d: {} }]) });
  const s = P.proCreateStore(st);
  assert.equal(s.list().length, 1);
  assert.equal(s.get("x1").hash, "#/prospection?loc=69003&jours=60");
  const other = [...JSON.parse(st.m.get(P.PRO_KEY)), { ...good, id: "x2", d: { loc: "69006", jours: 7 } }];
  st.m.set(P.PRO_KEY, JSON.stringify(other));
  assert.equal(s.list().length, 2);
  s.remove("x1");
  assert.deepEqual(JSON.parse(st.m.get(P.PRO_KEY)).map(x => x.id), ["x2"]);
});

test("stockage : JSON illisible → liste vide sans exception", () => {
  const s = P.proCreateStore(fakeStorage({ [P.PRO_KEY]: "{pas du json" }));
  assert.deepEqual(s.list(), []);
  assert.equal(s.add({ loc: "69" }, NOW).ok, true);
});

test("stockage indisponible ou en échec : repli en mémoire", () => {
  const sNull = P.proCreateStore(null);
  assert.equal(sNull.persistent, false);
  assert.equal(sNull.add({ loc: "69" }, NOW).ok, true);
  assert.equal(sNull.list().length, 1);

  const sFail = P.proCreateStore(fakeStorage({}, { fail: true }));
  assert.equal(sFail.persistent, true);
  sFail.add({ loc: "69" }, NOW);
  assert.equal(sFail.persistent, false); // l'écriture a échoué
  assert.equal(sFail.list().length, 1); // la mémoire fait foi
  sFail.add({ loc: "13" }, NOW);
  assert.equal(sFail.list().length, 2);

  const throwing = { getItem() { throw new Error("denied"); }, setItem() { throw new Error("denied"); } };
  const sThrow = P.proCreateStore(throwing);
  assert.equal(sThrow.add({ loc: "69" }, NOW).ok, true);
  assert.equal(sThrow.list().length, 1);
});
