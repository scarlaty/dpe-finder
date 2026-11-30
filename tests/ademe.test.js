const test = require("node:test");
const assert = require("node:assert/strict");
const { ademeDpeAdresse, ademeCle, ademeViderCache, ADEME_SIZE } = require("../js/ademe.js");

const rep = (results, total) => ({ ok: true, json: async () => ({ results, total }) });

test("ademeCle : identifiant BAN, à défaut adresse BAN, sinon null", () => {
  assert.equal(ademeCle({ identifiant_ban: "69383_2615_00003", adresse_ban: "x" }).cle, "id:69383_2615_00003");
  assert.equal(ademeCle({ adresse_ban: "3 rue X 69003 Lyon" }).filtre.adresse_ban_eq, "3 rue X 69003 Lyon");
  assert.equal(ademeCle({}), null);
});

test("ademeDpeAdresse : une seule requête par adresse (cache), purge en cas d'erreur, troncature signalée", async () => {
  const urls = [];
  let mode = "ok";
  global.fetch = async url => { urls.push(String(url)); if (mode === "ko") return { ok: false, status: 503 }; return rep([{ numero_dpe: "A" }], 3 * ADEME_SIZE); };
  ademeViderCache();
  const r = { identifiant_ban: "62186_0145_00001" };
  const [a, b] = await Promise.all([ademeDpeAdresse(r), ademeDpeAdresse({ ...r, adresse_ban: "autre" })]);
  assert.equal(urls.length, 1);
  assert.equal(a, b);
  assert.equal(a.tronque, true);
  assert.match(urls[0], /identifiant_ban_eq=62186_0145_00001/);
  assert.match(urls[0], new RegExp("size=" + ADEME_SIZE));
  assert.equal(await ademeDpeAdresse({}), null);
  // erreur → purge → un nouvel appel refait la requête
  ademeViderCache(); mode = "ko";
  await assert.rejects(ademeDpeAdresse(r), /HTTP 503/);
  mode = "ok";
  assert.equal((await ademeDpeAdresse(r)).rows.length, 1);
  assert.equal(urls.length, 3);
});
