// Pipeline « Données par commune » : fonctions pures d'agrégation (scripts/communes/agregats.js). Aucun accès réseau.
const test = require("node:test");
const assert = require("node:assert/strict");
const A = require("../scripts/communes/agregats.js");

// ---- Jeux de données fabriqués -------------------------------------------------------------------------------------
let seq = 0;
// Ligne DVF d'un appartement vendu (une mutation = une ligne).
const row = (o = {}) => ({ id_mutation: "M" + ++seq, date_mutation: "2024-03-10", nature_mutation: "Vente", valeur_fonciere: "200000",
  adresse_numero: "13", adresse_suffixe: "B", adresse_nom_voie: "R DE LA REPUBLIQUE", code_commune: "69383", nom_commune: "Lyon 3e Arrondissement",
  id_parcelle: "69383000AB0001", lot1_numero: String(seq), lot1_surface_carrez: "", type_local: "Appartement", surface_reelle_bati: "50",
  nombre_pieces_principales: "2", surface_terrain: "", longitude: "4.85", latitude: "45.76", ...o });
const mutations = rows => A.groupMutations(rows);
const ventes = rows => A.salesFromMutations(mutations(rows));
// n ventes d'appartement de 50 m² au prix donné (m² = prix / 50)
const lot = (n, prix, o = {}) => Array.from({ length: n }, () => row({ valeur_fonciere: String(prix * 50), ...o }));
const PERIODE = { debut: "2021-01-01", fin: "2025-12-31" };
const indexFixe = (last = 120) => ({ byQ: { "2022-Q2": 120, "2025-Q2": 100 }, last: { q: "2025-Q4", v: last, p: false } });

// ---- CSV ------------------------------------------------------------------------------------------------------------
test("parseCsvLine : champs simples, vides et entre guillemets avec virgules", () => {
  assert.deepEqual(A.parseCsvLine("a,b,,d"), ["a", "b", "", "d"]);
  assert.deepEqual(A.parseCsvLine('1,"RUE DU PORT, ZONE 2",3'), ["1", "RUE DU PORT, ZONE 2", "3"]);
  assert.deepEqual(A.parseCsvLine('"dit ""oui""",x'), ['dit "oui"', "x"]);
  assert.deepEqual(A.parseCsvLine(""), [""]);
  assert.deepEqual(A.parseCsvLine('a,"",c'), ["a", "", "c"]);
  assert.deepEqual(A.parseCsvLine("a,b,"), ["a", "b", ""]);
});

test("CsvJoiner : un champ entre guillemets peut contenir un saut de ligne", () => {
  const j = new A.CsvJoiner();
  assert.equal(j.push("a,b"), "a,b");
  assert.equal(j.push('c,"ligne 1'), null);
  const rec = j.push('ligne 2",d');
  assert.equal(rec, 'c,"ligne 1\nligne 2",d');
  assert.deepEqual(A.parseCsvLine(rec), ["c", "ligne 1\nligne 2", "d"]);
});

// ---- XML INSEE ------------------------------------------------------------------------------------------------------
test("parseSdmxIndex : observations triées, dernière période et provisoire", () => {
  const xml = `<?xml version='1.0'?><message:StructureSpecificData><message:DataSet><Series IDBANK="010567011" FREQ="T">
    <Obs TIME_PERIOD="2026-Q3" OBS_VALUE="129.7" OBS_STATUS="P" OBS_QUAL="P" OBS_TYPE="A"/>
    <Obs TIME_PERIOD="2025-Q4" OBS_VALUE="133.8" OBS_STATUS="A" OBS_QUAL="DEF" OBS_TYPE="A"/>
    <Obs OBS_VALUE="131.0" TIME_PERIOD="2025-Q3" OBS_STATUS="A"></Obs>
    <Obs TIME_PERIOD="2025-Q2" OBS_VALUE="" OBS_STATUS="A"/>
  </Series></message:DataSet></message:StructureSpecificData>`;
  const idx = A.parseSdmxIndex(xml);
  assert.deepEqual(idx.byQ, { "2025-Q3": 131, "2025-Q4": 133.8, "2026-Q3": 129.7 });
  assert.deepEqual(idx.last, { q: "2026-Q3", v: 129.7, p: true });
  assert.equal(A.parseSdmxIndex("<x/>"), null);
});

// ---- Mutations et ventes -------------------------------------------------------------------------------------------
test("groupMutations : regroupe des lignes non contiguës d'une même mutation", () => {
  const a1 = row({ id_mutation: "X" }), b = row({ id_mutation: "Y" }), a2 = row({ id_mutation: "X", type_local: "Dépendance" });
  const m = A.groupMutations([a1, b, a2]);
  assert.equal(m.get("X").length, 2);
  assert.equal(m.size, 2);
});

test("keepRow : seulement les ventes d'appartement ou de maison", () => {
  assert.equal(A.keepRow(row()), true);
  assert.equal(A.keepRow(row({ type_local: "Dépendance" })), false);
  assert.equal(A.keepRow(row({ nature_mutation: "Vente en l'état futur d'achèvement" })), false);
});

test("salesFromMutations : règle toSales, commune du logement vendu", () => {
  const ok = row({ id_mutation: "OK", code_commune: "69384", nom_commune: "Lyon 4e Arrondissement" });
  const vefa = row({ id_mutation: "V", nature_mutation: "Vente en l'état futur d'achèvement" });
  const dep = row({ id_mutation: "D", type_local: "Dépendance" });
  const deux = [row({ id_mutation: "2", id_parcelle: "P1" }), row({ id_mutation: "2", id_parcelle: "P2" })]; // deux logements : exclue
  const cher = row({ id_mutation: "C", valeur_fonciere: "5000000" }); // > 30 000 €/m²
  const s = A.salesFromMutations(A.groupMutations([ok, vefa, dep, ...deux, cher].filter(A.keepRow)));
  assert.equal(s.length, 1);
  assert.equal(s[0].id, "OK");
  assert.equal(s[0].commune, "69384");
  assert.equal(s[0].nomCommune, "Lyon 4e Arrondissement");
  assert.equal(s[0].m2, 4000);
});

// ---- Dates ---------------------------------------------------------------------------------------------------------
test("quartersBetween, quarter, addMonths", () => {
  const t = A.quartersBetween("2021-01-01", "2025-12-31");
  assert.equal(t.length, 20);
  assert.equal(t[0], "2021-Q1");
  assert.equal(t[19], "2025-Q4");
  assert.deepEqual(A.quartersBetween("2024-11-01", "2025-02-10"), ["2024-Q4", "2025-Q1"]);
  assert.equal(A.quarter("2024-07-01"), "2024-Q3");
  assert.equal(A.addMonths("2025-12-31", -24), "2023-12-31");
  assert.equal(A.addMonths("2025-03-31", -1), "2025-02-28");
});

// ---- Agrégation ----------------------------------------------------------------------------------------------------
test("aggregateCommune : moins de 5 ventes → null (pas de fichier)", () => {
  assert.equal(A.aggregateCommune({ insee: "69383", nom: "x", dep: "69", sales: ventes(lot(4, 4000)), periode: PERIODE, genere: "2026-11-30" }), null);
});

test("aggregateCommune : blocs tout / recent, quantiles, medNow", () => {
  const rows = [
    ...[3000, 4000, 5000, 6000, 7000].map(p => row({ date_mutation: "2022-05-01", valeur_fonciere: String(p * 50) })), // anciennes
    ...[4000, 4000, 4000, 4000, 4000, 5000].map(p => row({ date_mutation: "2025-05-01", valeur_fonciere: String(p * 50) })), // récentes
  ];
  const r = A.aggregateCommune({ insee: "69383", nom: "Lyon 3e Arrondissement", dep: "69", sales: ventes(rows),
    indices: { A: indexFixe(), M: null }, zones: { A: { zone: "agglomération de Lyon" }, M: { zone: "agglomération de Lyon" } }, periode: PERIODE, genere: "2026-11-30" });
  assert.equal(r.v, A.FORMAT_VERSION);
  assert.equal(r.insee, "69383");
  assert.equal(r.nom, "Lyon 3e Arrondissement");
  assert.equal(r.dep, "69");
  assert.deepEqual(r.periode, PERIODE);
  const a = r.types.A;
  assert.equal(a.tout.n, 11);
  assert.equal(a.tout.med, 4000);
  assert.equal(a.tout.p25, 4000);
  assert.equal(a.tout.p75, 5000);
  assert.equal(a.recent.n, 6);           // depuis 2023-12-31
  assert.equal(a.recent.med, 4000);
  assert.equal(a.recent.p75, 4000);
  assert.equal(r.types.M, undefined);    // aucune maison
  // 2022-Q2 : base 120 → ×1 ; 2025-Q2 : base 100 → ×1,2 (indice final 120) ; 11 valeurs triées, la sixième vaut 4800
  assert.equal(a.tout.medNow, 4800);
});

test("aggregateCommune : medNow = prix actualisé par l'indice du trimestre de vente", () => {
  const rows = lot(6, 4000, { date_mutation: "2024-03-10" }); // 2024-Q1 : base 110, dernier 121 → ×1,1
  const r = A.aggregateCommune({ insee: "I", nom: "n", dep: "69", sales: ventes(rows),
    indices: { A: { byQ: { "2024-Q1": 110 }, last: { q: "2026-Q3", v: 121, p: true } }, M: null },
    zones: { A: { zone: "z" }, M: { zone: "z" } }, periode: PERIODE, genere: "g" });
  assert.equal(r.types.A.tout.med, 4000);
  assert.equal(r.types.A.tout.medNow, 4400);
  assert.equal(r.indice.A, "2026-Q3");
  assert.equal(r.indice.M, null);
  assert.equal(r.indice.zone, "z");
  // indice indisponible → medNow null
  const r2 = A.aggregateCommune({ insee: "I", nom: "n", dep: "69", sales: ventes(lot(6, 4000)), indices: {}, zones: {}, periode: PERIODE, genere: "g" });
  assert.equal(r2.types.A.tout.medNow, null);
  assert.equal(r2.types.A.tout.med, 4000);
});

test("quantiles à null sous 5 ventes (n conservé) : type, trimestre, pièces, section", () => {
  const rows = [...lot(5, 4000, { date_mutation: "2024-02-01" }), ...lot(3, 9000, { date_mutation: "2024-05-01", nombre_pieces_principales: "3", id_parcelle: "69383000ZZ0002" })];
  const r = A.aggregateCommune({ insee: "I", nom: "n", dep: "69", sales: ventes(rows), periode: PERIODE, genere: "g" });
  const a = r.types.A;
  const t = Object.fromEntries(a.trimestres.map(x => [x.q, x]));
  assert.deepEqual(t["2024-Q1"], { q: "2024-Q1", n: 5, med: 4000 });
  assert.deepEqual(t["2024-Q2"], { q: "2024-Q2", n: 3, med: null });
  assert.equal(a.recent.n, 8);
  assert.deepEqual(a.pieces["3"], { n: 3, med: null });
  assert.deepEqual(a.pieces["2"], { n: 5, med: 4000 });
  const secs = Object.fromEntries(r.sections.map(x => [x.s, x]));
  assert.deepEqual(secs["000AB"].A, { n: 5, med: 4000 });
  assert.deepEqual(secs["000AB"].M, { n: 0, med: null });
  assert.deepEqual(secs["000ZZ"].A, { n: 3, med: null });
});

test("trimestres : tous ceux de la période, dans l'ordre, y compris vides", () => {
  const r = A.aggregateCommune({ insee: "I", nom: "n", dep: "69", sales: ventes(lot(6, 4000, { date_mutation: "2023-08-01" })), periode: PERIODE, genere: "g" });
  const t = r.types.A.trimestres;
  assert.equal(t.length, 20);
  assert.equal(t[0].q, "2021-Q1");
  assert.deepEqual(t[0], { q: "2021-Q1", n: 0, med: null });
  assert.deepEqual(t.find(x => x.q === "2023-Q3"), { q: "2023-Q3", n: 6, med: 4000 });
});

test("pièces : 1 à 4 puis 5+, inconnu ignoré", () => {
  const rows = [
    ...lot(5, 4000, { nombre_pieces_principales: "1" }), ...lot(5, 4100, { nombre_pieces_principales: "5" }),
    ...lot(2, 4200, { nombre_pieces_principales: "7" }), ...lot(3, 4300, { nombre_pieces_principales: "" }), ...lot(1, 4300, { nombre_pieces_principales: "0" }),
  ];
  const p = A.parPieces(ventes(rows));
  assert.deepEqual(Object.keys(p), ["1", "2", "3", "4", "5+"]);
  assert.deepEqual(p["1"], { n: 5, med: 4000 });
  assert.equal(p["5+"].n, 7);
  assert.equal(p["2"].n, 0);
  assert.equal(Object.values(p).reduce((s, x) => s + x.n, 0), 12); // les 4 ventes sans nombre de pièces sont ignorées
});

test("rues : normVoie regroupe les écritures, libellé le plus fréquent, seuil de 5, tri, 30 au plus", () => {
  const rows = [
    ...lot(3, 4000, { adresse_nom_voie: "AV DU GAL LECLERC" }), ...lot(2, 4200, { adresse_nom_voie: "AVENUE DU GENERAL LECLERC" }),
    ...lot(1, 3000, { adresse_nom_voie: "AVENUE DU GENERAL LECLERC" }), // même voie normalisée : 6 ventes, libellé AVENUE… (3 contre 3 → ordre alphabétique)
    ...lot(8, 5000, { adresse_nom_voie: "RUE DUGUESCLIN" }), ...lot(4, 5000, { adresse_nom_voie: "RUE DU PETIT" }),
  ];
  const rues = A.parRues(ventes(rows));
  assert.equal(rues.length, 2);
  assert.deepEqual(rues[0], { voie: "RUE DUGUESCLIN", n: 8, med: 5000 });
  assert.equal(rues[1].n, 6);
  assert.equal(rues[1].voie, "AV DU GAL LECLERC");
  const beaucoup = [];
  for (let i = 0; i < 40; i++) beaucoup.push(...lot(5, 4000, { adresse_nom_voie: "RUE NUMERO" + String.fromCharCode(65 + (i % 26)) + String.fromCharCode(65 + Math.floor(i / 26)) }));
  assert.equal(A.parRues(ventes(beaucoup)).length, 30);
});

test("années : volume par année civile de la période, zéros inclus", () => {
  const rows = [...lot(2, 4000, { date_mutation: "2021-06-01" }), ...lot(3, 4000, { date_mutation: "2023-06-01" }), ...lot(1, 4000, { date_mutation: "2025-12-31" })];
  const a = A.parAnnee(ventes(rows), "2021-01-01", "2025-12-31");
  assert.deepEqual(a, [{ annee: 2021, n: 2 }, { annee: 2022, n: 0 }, { annee: 2023, n: 3 }, { annee: 2024, n: 0 }, { annee: 2025, n: 1 }]);
});

test("sections : id_parcelle.slice(5, 10), triées, appartements et maisons", () => {
  const rows = [
    ...lot(5, 4000, { id_parcelle: "69383000AB0010" }),
    ...lot(5, 6000, { id_parcelle: "69383000AB0011", type_local: "Maison", surface_reelle_bati: "50" }),
    ...lot(2, 4000, { id_parcelle: "69383000AA0001" }),
  ];
  const s = A.parSection(ventes(rows));
  assert.deepEqual(s.map(x => x.s), ["000AA", "000AB"]);
  assert.deepEqual(s[1].A, { n: 5, med: 4000 });
  assert.deepEqual(s[1].M, { n: 5, med: 6000 });
  assert.deepEqual(s[0].M, { n: 0, med: null });
});

test("types : appartements et maisons séparés, type absent si aucune vente", () => {
  const rows = [...lot(5, 4000), ...lot(5, 3000, { type_local: "Maison" })];
  const r = A.aggregateCommune({ insee: "I", nom: "n", dep: "69", sales: ventes(rows), periode: PERIODE, genere: "g" });
  assert.equal(r.types.A.tout.med, 4000);
  assert.equal(r.types.M.tout.med, 3000);
  assert.equal(r.types.M.rues.length, 1);
});

// ---- Valeur verte ---------------------------------------------------------------------------------------------------
// DPE ADEME fabriqué pour 13 B rue de la République, appartement de 50 m², non recalculé.
let nd = 0;
const dpe = (etiq, o = {}) => ({ numero_voie_ban: "13bis", nom_rue_ban: "Rue de la République", type_batiment: "appartement", surface_habitable_logement: 50,
  etiquette_dpe: etiq, date_etablissement_dpe: "2024-02-01", date_derniere_modification_dpe: "2024-02-01", conso_5_usages_par_m2_ep: 200,
  conso_5_usages_par_m2_ef: 200, emission_ges_5_usages_par_m2: 20, classe_altitude: "inférieur à 400m", ...o, _n: ++nd });

// Une vente rattachée à son DPE : adresse propre à chaque vente (numéro 1..n) pour éviter les ambiguïtés.
function jeuVV(spec) { // spec : [{ etiq, prix, n }]
  const rows = [], dpes = [];
  let num = 0;
  for (const { etiq, prix, n } of spec) for (let i = 0; i < n; i++) {
    num++;
    rows.push(row({ adresse_numero: String(num), adresse_suffixe: "", valeur_fonciere: String(prix * 50), date_mutation: "2024-03-10" }));
    dpes.push(dpe(etiq, { numero_voie_ban: String(num) }));
  }
  return { rows, dpes };
}

test("valeur verte : groupes A–C / D–E / F–G à partir de ventes et de DPE fabriqués", () => {
  const { rows, dpes } = jeuVV([{ etiq: "B", prix: 5000, n: 6 }, { etiq: "D", prix: 4000, n: 7 }, { etiq: "E", prix: 4200, n: 5 }, { etiq: "F", prix: 3000, n: 5 }, { etiq: "G", prix: 2500, n: 2 }]);
  const idx = { byQ: { "2024-Q1": 100 }, last: { q: "2026-Q3", v: 110, p: true } };
  const r = A.aggregateCommune({ insee: "I", nom: "n", dep: "69", sales: ventes(rows), dpes, indices: { A: idx, M: null }, zones: {}, periode: PERIODE, genere: "g" });
  const vv = r.valeurVerte.A;
  assert.equal(vv.nVentes, 25);
  assert.equal(vv.nRattachees, 25);
  assert.equal(vv.nAmbigues, 0);
  assert.equal(vv.nApprox, 0);
  assert.equal(vv.actualise, undefined);
  assert.equal(vv.groupes.AC.n, 6);
  assert.equal(vv.groupes.AC.medNow, 5500);        // 5000 × 110 / 100
  assert.equal(vv.groupes.DE.n, 12);
  assert.equal(vv.groupes.DE.p25, 4400);
  assert.equal(vv.groupes.FG.n, 7);
  assert.equal(vv.groupes.FG.medNow, 3300);
  assert.equal(vv.groupes.tous.n, 25);              // ensemble des ventes utilisées (référence de l'ajustement de l'estimation)
  assert.ok(vv.groupes.tous.medNow >= vv.groupes.FG.medNow && vv.groupes.tous.medNow <= vv.groupes.AC.medNow);
  assert.ok(vv.groupes.tous.p25 <= vv.groupes.tous.medNow && vv.groupes.tous.medNow <= vv.groupes.tous.p75);
  assert.equal(r.valeurVerte.M, undefined);
});

test("valeur verte : groupe à moins de 5 ventes → quantiles null ; sans indice → prix à la date, actualise false", () => {
  const { rows, dpes } = jeuVV([{ etiq: "C", prix: 5000, n: 6 }, { etiq: "G", prix: 2500, n: 3 }]);
  const r = A.aggregateCommune({ insee: "I", nom: "n", dep: "69", sales: ventes(rows), dpes, indices: {}, zones: {}, periode: PERIODE, genere: "g" });
  const vv = r.valeurVerte.A;
  assert.equal(vv.actualise, false);
  assert.deepEqual(vv.groupes.FG, { n: 3, medNow: null, p25: null, p75: null });
  assert.equal(vv.groupes.AC.medNow, 5000);
  assert.deepEqual(vv.groupes.DE, { n: 0, medNow: null, p25: null, p75: null });
});

test("valeur verte : absente sous 5 ventes rattachées, ou sans DPE", () => {
  const { rows, dpes } = jeuVV([{ etiq: "D", prix: 4000, n: 4 }, { etiq: "E", prix: 4000, n: 3 }]);
  // 7 ventes, mais seules les 4 premières ont un DPE
  const r = A.aggregateCommune({ insee: "I", nom: "n", dep: "69", sales: ventes(rows), dpes: dpes.slice(0, 4), periode: PERIODE, genere: "g" });
  assert.equal(r.valeurVerte, undefined);
  const r2 = A.aggregateCommune({ insee: "I", nom: "n", dep: "69", sales: ventes(rows), dpes: null, periode: PERIODE, genere: "g" });
  assert.equal(r2.valeurVerte, undefined);
});

test("valeur verte : DPE ambigu compté, DPE recalculé 2026 non reconstituable compté en approx et exclu", () => {
  const { rows, dpes } = jeuVV([{ etiq: "D", prix: 4000, n: 6 }]);
  // vente 7 : deux logements de même adresse, surfaces voisines dans la tolérance, groupes différents → ambigu
  rows.push(row({ adresse_numero: "99", adresse_suffixe: "", valeur_fonciere: String(4000 * 50) }));
  dpes.push(dpe("B", { numero_voie_ban: "99", surface_habitable_logement: 49 }), dpe("F", { numero_voie_ban: "99", surface_habitable_logement: 52 }));
  // vente 8 : DPE de 30 m² recalculé (EP 2,3 → 1,9 ; GES non utilisable < 40 m²) : étiquette d'origine inconnue
  rows.push(row({ adresse_numero: "98", adresse_suffixe: "", valeur_fonciere: String(4000 * 30), surface_reelle_bati: "30", date_mutation: "2025-06-01" }));
  dpes.push(dpe("D", { numero_voie_ban: "98", surface_habitable_logement: 30, date_etablissement_dpe: "2025-05-01", date_derniere_modification_dpe: "2026-01-10",
    conso_5_usages_par_m2_ep: 200, conso_5_usages_par_m2_ef: 150 }));
  const r = A.aggregateCommune({ insee: "I", nom: "n", dep: "69", sales: ventes(rows), dpes, indices: {}, zones: {}, periode: PERIODE, genere: "g" });
  const vv = r.valeurVerte.A;
  assert.equal(vv.nVentes, 8);
  assert.equal(vv.nAmbigues, 1);
  assert.equal(vv.nApprox, 1);
  assert.equal(vv.nRattachees, 7);
  assert.equal(vv.groupes.DE.n, 6);
});

// ---- DPE ADEME ------------------------------------------------------------------------------------------------------
test("compactDpe : filtre les lignes inutiles au rapprochement, retire les champs superflus", () => {
  const base = { ...dpe("D"), code_insee_ban: "69383", _score: null };
  const c = A.compactDpe(base, "2026-01-31");
  assert.equal(c.etiquette_dpe, "D");
  assert.equal(c.code_insee_ban, undefined);
  assert.equal(A.compactDpe({ ...base, type_batiment: "immeuble" }), null);
  assert.equal(A.compactDpe({ ...base, etiquette_dpe: "" }), null);
  assert.equal(A.compactDpe({ ...base, surface_habitable_logement: 0 }), null);
  assert.equal(A.compactDpe({ ...base, numero_voie_ban: "" }), null);
  assert.equal(A.compactDpe({ ...base, date_etablissement_dpe: "2026-03-01" }, "2026-01-31"), null);
});

// ---- Compléments : nNow, périmètre départemental, lecture ADEME, CSV ---------------------------------------------------
test("nNow : nombre de ventes utilisées pour medNow", () => {
  const r = A.aggregateCommune({ insee: "I", nom: "n", dep: "69", sales: ventes(lot(6, 4000, { date_mutation: "2024-03-10" })),
    indices: { A: { byQ: { "2024-Q1": 110 }, last: { q: "2026-Q3", v: 121, p: true } }, M: null }, zones: {}, periode: PERIODE, genere: "g" });
  assert.equal(r.types.A.tout.nNow, 6);
  assert.equal(r.types.A.recent.nNow, 6); // 2024-03 est dans les 24 derniers mois
  const r2 = A.aggregateCommune({ insee: "I", nom: "n", dep: "69", sales: ventes(lot(6, 4000)), indices: {}, zones: {}, periode: PERIODE, genere: "g" });
  assert.equal(r2.types.A.tout.nNow, 0);
  assert.equal(r2.types.A.tout.medNow, null);
});

test("communeDansDep et dpeComplet", () => {
  assert.equal(A.communeDansDep("69383", "69"), true);
  assert.equal(A.communeDansDep("01001", "69"), false);
  assert.equal(A.communeDansDep("2A004", "2A"), true);
  assert.equal(A.communeDansDep("2B033", "2A"), false);
  assert.equal(A.communeDansDep("97101", "971"), true);
  assert.equal(A.communeDansDep("97201", "971"), false);
  assert.equal(A.communeDansDep("", "69"), false);
  assert.equal(A.dpeComplet(522456, 522456), true);
  assert.equal(A.dpeComplet(522000, 522456), true);   // dans la tolérance de 0,1 %
  assert.equal(A.dpeComplet(500000, 522456), false);
  assert.equal(A.dpeComplet(0, 0), true);
});

test("CsvJoiner : erreur au-delà du nombre de lignes en tampon", () => {
  const j = new A.CsvJoiner(3);
  assert.equal(j.push('a,"ouvert'), null);
  assert.equal(j.push("l2"), null);
  assert.equal(j.push("l3"), null);
  assert.throws(() => j.push("l4"), /guillemet/);
});

// ---- Pipeline : arguments, groupes, meta, fusion, garde-fous (aucun réseau : `reseau` est simulé) --------------------------
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const B = require("../scripts/communes/build.js");
const { groupes } = require("../scripts/communes/groupes.js");
const { fusion } = require("../scripts/communes/fusion.js");
const { verifierBaisse } = require("../scripts/communes/garde.js");
const { signatureDvf, memeSource } = require("../scripts/communes/source.js");
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "communes-test-"));
const ecrire = (f, o) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, typeof o === "string" ? o : JSON.stringify(o)); };

test("parseArgs", () => {
  assert.deepEqual(B.parseArgs([]), { deps: null, out: "data/communes", dpe: true, tolererDpe: false, years: null });
  const o = B.parseArgs(["--deps", "69, 2a,971", "--out", "x", "--no-dpe", "--tolerer-dpe", "--years", "2024,2025"]);
  assert.deepEqual(o, { deps: ["69", "2A", "971"], out: "x", dpe: false, tolererDpe: true, years: [2024, 2025] });
  assert.throws(() => B.parseArgs(["--deps", "99"]), /invalide/);
  assert.throws(() => B.parseArgs(["--deps", "20"]), /invalide/);
  assert.throws(() => B.parseArgs(["--bidon"]), /inconnu/);
  assert.throws(() => B.parseArgs(["--out"]), /--out/);
});

test("tousDepartements : 01…95, 2A/2B, 971–974 ; sans Alsace-Moselle ni Mayotte", () => {
  const d = B.tousDepartements();
  assert.equal(d.length, 97); // 94 (01…95 sans 20) + 2A, 2B − 57, 67, 68 + 971…974
  for (const x of ["01", "2A", "2B", "95", "971", "974"]) assert.ok(d.includes(x), x);
  for (const x of ["20", "57", "67", "68", "976"]) assert.ok(!d.includes(x), x);
});

test("groupes : chaque département une fois, charges équilibrées, gros départements répartis", () => {
  const g = groupes(6);
  assert.equal(g.length, 6);
  const tous = g.flatMap(x => x.deps.split(","));
  assert.equal(tous.length, B.tousDepartements().length);
  assert.equal(new Set(tous).size, tous.length);
  const poids = { "75": 5, "13": 4, "69": 4 };
  const parGroupe = ["75", "13", "69"].map(d => g.findIndex(x => x.deps.split(",").includes(d)));
  assert.equal(new Set(parGroupe).size, 3); // les trois plus gros dans des groupes différents
  const charge = x => x.deps.split(",").reduce((s, d) => s + (require("../scripts/communes/groupes.js").POIDS[d] || 1), 0);
  const c = g.map(charge);
  assert.ok(Math.max(...c) - Math.min(...c) <= 5, c.join(","));
  assert.deepEqual(groupes(1, ["69", "01"], poids), [{ id: 1, deps: "01,69" }]);
  assert.deepEqual(groupes(5, ["69", "01"], poids).length, 2);
});

test("ecrireMeta : recompte les fichiers, fusionne la période, conserve ou remplace la source", () => {
  const out = tmp();
  ecrire(path.join(out, "69", "69001.json"), "{}"); ecrire(path.join(out, "69", "69002.json"), "{}"); ecrire(path.join(out, "01", "01001.json"), "{}");
  ecrire(path.join(out, "vide", "x.txt"), "x");
  const src1 = { annees: [2025], fichiers: { "2025/69": "a" } }, src2 = { annees: [2025], fichiers: { "2025/69": "b" } };
  let r = B.ecrireMeta(out, "2026-11-30", [{ debut: "2021-01-03", fin: "2025-12-30" }], src1);
  assert.deepEqual(r, { communes: 3, departements: 2 });
  let m = JSON.parse(fs.readFileSync(path.join(out, "meta.json"), "utf8"));
  assert.deepEqual(m, { v: A.FORMAT_VERSION, genere: "2026-11-30", periode: { debut: "2021-01-03", fin: "2025-12-30" }, communes: 3, departements: ["01", "69"], source: src1 });
  B.ecrireMeta(out, "2026-12-01", [{ debut: "2020-12-01", fin: "2025-12-31" }], src2, { garderSource: true });
  m = JSON.parse(fs.readFileSync(path.join(out, "meta.json"), "utf8"));
  assert.deepEqual(m.periode, { debut: "2020-12-01", fin: "2025-12-31" });
  assert.deepEqual(m.source, src1);                         // exécution partielle : signature précédente conservée
  B.ecrireMeta(out, "2026-12-01", [], src2);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(out, "meta.json"), "utf8")).source, src2); // exécution complète : remplacée
  B.ecrireMeta(out, "2026-12-01", [], null);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(out, "meta.json"), "utf8")).source, src2); // sans source : conservée
});

test("fusion : un département d'une partie remplace l'ancien (pas de mélange), meta recalculé", () => {
  const racine = tmp();
  const meta = (periode, source) => ({ v: 1, genere: "2026-01-01", periode, communes: 0, departements: [], source });
  ecrire(path.join(racine, "ancien", "communes", "69", "69001.json"), "{}");
  ecrire(path.join(racine, "ancien", "communes", "69", "69002.json"), "{}");   // disparue dans la nouvelle version
  ecrire(path.join(racine, "ancien", "communes", "01", "01001.json"), "{}");
  ecrire(path.join(racine, "ancien", "communes", "meta.json"), meta({ debut: "2021-01-01", fin: "2025-06-30" }, { v: "ancienne" }));
  ecrire(path.join(racine, "nouveau", "communes", "69", "69001.json"), '{"n":1}');
  ecrire(path.join(racine, "nouveau", "communes", "meta.json"), meta({ debut: "2021-01-01", fin: "2025-12-31" }, { v: "nouvelle" }));
  const out = path.join(tmp(), "communes");
  const r = fusion(racine, out);
  assert.deepEqual(r, { communes: 2, departements: 2 });
  assert.deepEqual(fs.readdirSync(path.join(out, "69")), ["69001.json"]);
  assert.equal(fs.readFileSync(path.join(out, "69", "69001.json"), "utf8"), '{"n":1}');
  const m = JSON.parse(fs.readFileSync(path.join(out, "meta.json"), "utf8"));
  assert.deepEqual(m.periode, { debut: "2021-01-01", fin: "2025-12-31" });
  assert.deepEqual(m.source, { v: "ancienne" }); // première source rencontrée (l'ancienne archive pour une exécution partielle)
  assert.deepEqual(m.departements, ["01", "69"]);
});

test("version du format : v2 (groupe « tous »), reconstruction complète si elle change, partiel refusé", () => {
  const { decider } = require("../scripts/communes/verifier-maj.js");
  assert.equal(A.FORMAT_VERSION, 2);
  const sig = { annees: [2025], fichiers: { "2025/69": "a" } };
  assert.deepEqual(decider({ v: A.FORMAT_VERSION, source: sig }, sig), { changed: false, raison: "inchangé" });
  const ancien = decider({ v: 1, source: sig }, sig);
  assert.equal(ancien.changed, true); assert.match(ancien.raison, /format/);
  assert.equal(decider({ source: sig }, sig).changed, true);                       // meta sans version
  assert.equal(decider(null, sig).changed, true);
  assert.equal(decider({ v: A.FORMAT_VERSION }, sig).changed, true);               // sans signature
  assert.equal(decider({ v: A.FORMAT_VERSION, source: { annees: [2025], fichiers: { "2025/69": "b" } } }, sig).changed, true);
  // Exécution partielle : refusée si le format change (même avec forcer), acceptée sinon.
  assert.equal(verifierBaisse({ v: 2, communes: 31500 }, { v: 1, communes: 31500 }, { partiel: true }).ok, false);
  assert.equal(verifierBaisse({ v: 2, communes: 31500 }, { v: 1, communes: 31500 }, { partiel: true, forcer: true }).ok, false);
  assert.equal(verifierBaisse({ v: 2, communes: 31500 }, { v: 2, communes: 31500 }, { partiel: true }).ok, true);
  assert.equal(verifierBaisse({ v: 2, communes: 31500 }, { v: 1, communes: 31500 }).ok, true); // complète : acceptée
  // Archive précédente présente mais meta illisible : partiel refusé (même forcé), complet accepté.
  assert.equal(verifierBaisse({ v: 2, communes: 31500 }, null, { partiel: true, ancienAttendu: true }).ok, false);
  assert.equal(verifierBaisse({ v: 2, communes: 31500 }, null, { partiel: true, ancienAttendu: true, forcer: true }).ok, false);
  assert.equal(verifierBaisse({ v: 2, communes: 31500 }, null, { ancienAttendu: true }).ok, true);
  assert.equal(verifierBaisse({ v: 2, communes: 31500 }, { v: 2, communes: 31500 }, { partiel: true, ancienAttendu: true }).ok, true);
  // CLI : 2e chemin illisible → partiel refusé (code 1), complet accepté (code 0).
  const { spawnSync } = require("node:child_process");
  const dir = fs.mkdtempSync(path.join(require("node:os").tmpdir(), "garde-"));
  const nouveau = path.join(dir, "meta.json");
  fs.writeFileSync(nouveau, JSON.stringify({ v: 2, communes: 31500 }));
  const cli = args => spawnSync(process.execPath, [path.join(__dirname, "..", "scripts", "communes", "garde.js"), nouveau, path.join(dir, "absent.json"), ...args]).status;
  assert.equal(cli(["--partiel"]), 1);
  assert.equal(cli([]), 0);
});

test("verifierBaisse : baisse de plus de 10 % refusée sauf forcer", () => {
  assert.equal(verifierBaisse({ communes: 31000 }, { communes: 31500 }).ok, true);
  assert.equal(verifierBaisse({ communes: 273 }, { communes: 31500 }).ok, false);
  assert.equal(verifierBaisse({ communes: 273 }, { communes: 31500 }, { forcer: true }).ok, true);
  assert.equal(verifierBaisse({ communes: 40000 }, { communes: 31500 }).ok, true);
  assert.equal(verifierBaisse({ communes: 10 }, null).ok, true);
  assert.equal(verifierBaisse({ communes: 0 }, null).ok, false);
  assert.equal(verifierBaisse({ communes: 0 }, { communes: 0 }).ok, false);
});

test("signatureDvf et memeSource : détecte une modification de fichier source", async () => {
  const h = { etag: '"a"', lastModified: "lundi", length: "10" };
  const head = async url => url.includes("/2025/") && url.includes("69") ? h : { etag: '"x"', lastModified: "m", length: "1" };
  const s1 = await signatureDvf([2024, 2025], head, "https://x/");
  const s2 = await signatureDvf([2024, 2025], head, "https://x/");
  assert.ok(memeSource(s1, s2));
  assert.equal(Object.keys(s1.fichiers).length, 6);
  const s3 = await signatureDvf([2024, 2025], async u => u.includes("/2025/") && u.includes("69") ? { ...h, etag: '"b"' } : head(u), "https://x/");
  assert.ok(!memeSource(s1, s3));
  const s4 = await signatureDvf([2024, 2025, 2026], async u => u.includes("2026") ? null : head(u), "https://x/");
  assert.ok(!memeSource(s1, s4));
  assert.equal(s4.fichiers["2026/01"], "absent");
  assert.ok(!memeSource(null, s1));
});

// Simulation du réseau pour traiterDepartement / lireDpe.
async function avecReseau(stubs, fn) {
  const sauve = { ...B.reseau };
  const log = console.log, warn = console.warn;
  Object.assign(B.reseau, { delaiAdeme: 0 }, stubs);
  console.log = () => {}; console.warn = () => {};
  try { return await fn(); }
  finally { Object.assign(B.reseau, sauve); console.log = log; console.warn = warn; }
}
const dvfAn = (rows, dateMin, dateMax) => async () => ({ mutations: A.groupMutations(rows.filter(A.keepRow)), lignes: rows.length, dateMin, dateMax });
const stubOk = (extra = {}) => ({
  anneesDvf: async () => [2024, 2025],
  lireDvf: dvfAn(lot(6, 4000, { date_mutation: "2024-02-14" }), "2024-01-02", "2025-12-30"),
  regionDe: async () => "84",
  indexInsee: async () => indexFixe(),
  lireDpe: async () => new Map(),
  ...extra,
});
const optsTest = (out, o = {}) => ({ out, dpe: true, tolererDpe: false, ...o });

test("traiterDepartement : nominal (période réelle, commune hors département ignorée)", async () => {
  const out = tmp();
  const hors = lot(6, 4000, { code_commune: "01001", nom_commune: "Ailleurs" }); // mutation à cheval : autre département
  const r = await avecReseau(stubOk({ lireDvf: dvfAn([...lot(6, 4000, { date_mutation: "2024-02-14" }), ...hors], "2024-01-02", "2025-12-30") }),
    () => B.traiterDepartement("69", optsTest(out), [2024, 2025], "2026-11-30"));
  assert.equal(r.ok, true);
  assert.equal(r.communes, 1);
  assert.deepEqual(fs.readdirSync(path.join(out, "69")), ["69383.json"]);
  const j = JSON.parse(fs.readFileSync(path.join(out, "69", "69383.json"), "utf8"));
  assert.deepEqual(j.periode, { debut: "2024-01-02", fin: "2025-12-30" });
  assert.equal(j.types.A.trimestres[0].q, "2024-Q1");
  assert.equal(j.types.A.trimestres.length, 8);
  assert.deepEqual(j.types.A.annees.map(a => a.annee), [2024, 2025]);
});

test("traiterDepartement : une année DVF manquante (ou toutes) est une erreur", async () => {
  const out = tmp();
  await avecReseau(stubOk({ lireDvf: async (dep, an) => an === 2024 ? null : dvfAn(lot(6, 4000), "2025-01-02", "2025-12-30")() }), async () => {
    await assert.rejects(B.traiterDepartement("69", optsTest(out), [2024, 2025], "g"), /absents pour 2024/);
  });
  await avecReseau(stubOk({ lireDvf: async () => null }), async () => {
    await assert.rejects(B.traiterDepartement("69", optsTest(out), [2024, 2025], "g"), /absents pour 2024, 2025/);
    // Alsace-Moselle / Mayotte demandés explicitement : pas de données, pas d'erreur
    const r = await B.traiterDepartement("67", optsTest(out), [2024, 2025], "g");
    assert.equal(r.vide, true);
  });
});

test("traiterDepartement : échec geo.api, INSEE ou ADEME → département en échec ; --tolerer-dpe accepte l'absence de DPE", async () => {
  const out = tmp();
  const essai = (stubs, o) => avecReseau(stubOk(stubs), () => B.traiterDepartement("69", optsTest(out, o), [2024, 2025], "g"));
  await assert.rejects(essai({ regionDe: async () => { throw new Error("geo.api HTTP 500"); } }), /geo\.api/);
  await assert.rejects(essai({ indexInsee: async () => { throw new Error("INSEE HTTP 500"); } }), /INSEE/);
  await assert.rejects(essai({ lireDpe: async () => { throw new Error("ADEME HTTP 502"); } }), /ADEME/);
  assert.equal(fs.existsSync(path.join(out, "69")), false); // rien d'écrit sur échec
  const r = await essai({ lireDpe: async () => { throw new Error("ADEME HTTP 502"); } }, { tolererDpe: true });
  assert.equal(r.communes, 1);
  assert.equal(JSON.parse(fs.readFileSync(path.join(out, "69", "69383.json"), "utf8")).valeurVerte, undefined);
});

test("fetchRetry : 3 essais par défaut, 5 pour l'INSEE", async () => {
  const fetchOrig = globalThis.fetch;
  let appels = 0;
  globalThis.fetch = async () => { appels++; throw new Error("fetch failed"); };
  try {
    await avecReseau({ attentesMs: [0, 0, 0, 0] }, async () => {
      await assert.rejects(B.reseau.fetchRetry("https://x/", { label: "X" }), /X : fetch failed/);
      assert.equal(appels, 3);
      appels = 0;
      await assert.rejects(B.reseau.indexInsee("010567063"), /INSEE 010567063 : fetch failed/);
      assert.equal(appels, 5);
      appels = 0;
      globalThis.fetch = async () => { appels++; if (appels < 4) throw new Error("fetch failed"); return { ok: true, status: 200 }; };
      const res = await B.reseau.fetchRetry("https://x/", { essais: 5 });
      assert.equal(res.status, 200);
      assert.equal(appels, 4);
      appels = 0;
      globalThis.fetch = async () => { appels++; throw new Error("fetch failed"); };
      await assert.rejects(B.reseau.fetchRetry("https://x/", { essais: 99 }));
      assert.equal(appels, 5); // plafonné à attentesMs.length + 1
    });
  } finally { globalThis.fetch = fetchOrig; }
});

test("traiterDepartement : cache INSEE partagé entre départements (succès seulement)", async () => {
  const out = tmp();
  const cacheInsee = new Map();
  let appels = 0, panne = true;
  const indexInsee = async () => { appels++; if (panne) throw new Error("INSEE HTTP 503"); return indexFixe(); };
  await avecReseau(stubOk({ indexInsee }), async () => {
    await assert.rejects(B.traiterDepartement("69", optsTest(out, { cacheInsee }), [2024, 2025], "g"), /INSEE/);
    assert.equal(cacheInsee.size, 0); // échec non mis en cache
    panne = false; appels = 0;
    await B.traiterDepartement("69", optsTest(out, { cacheInsee }), [2024, 2025], "g");
    const premiers = appels;
    assert.ok(premiers >= 1);
    assert.equal(cacheInsee.size, premiers);
    await B.traiterDepartement("69", optsTest(out, { cacheInsee }), [2024, 2025], "g");
    assert.equal(appels, premiers); // séries reprises du cache
  });
});

test("reseau.regionDe / indexInsee / lireDpe : réponses dégradées → erreur", async () => {
  const rep = j => ({ json: async () => j, text: async () => String(j) });
  await avecReseau({ fetchRetry: async () => null }, async () => {
    await assert.rejects(B.reseau.regionDe("69"), /région/);
    await assert.rejects(B.reseau.indexInsee("010567011"), /indisponible/);
  });
  await avecReseau({ fetchRetry: async () => rep({ nom: "x" }) }, async () => {
    await assert.rejects(B.reseau.regionDe("69"), /région/);
  });
  await avecReseau({ fetchRetry: async () => ({ text: async () => "<x/>" }) }, async () => {
    await assert.rejects(B.reseau.indexInsee("010567011"), /vide/);
  });
  const ligne = (o = {}) => ({ code_insee_ban: "69383", ...dpe("D"), ...o });
  const pages = (total, n) => async url => rep(url.includes("page=2")
    ? { total, results: [], next: null }
    : { total, results: Array.from({ length: n }, () => ligne()), next: "https://x/lines?page=2" });
  // complète : 10 lignes lues sur 10
  await avecReseau({ fetchRetry: pages(10, 10) }, async () => {
    const m = await B.reseau.lireDpe("69", new Set(["69383"]), "2026-01-31");
    assert.equal(m.get("69383").length, 10);
  });
  // tronquée : 10 lignes lues sur 1000
  await avecReseau({ fetchRetry: pages(1000, 10) }, async () => {
    await assert.rejects(B.reseau.lireDpe("69", new Set(["69383"]), "2026-01-31"), /tronquée/);
  });
});

test("main : un département en échec donne un code de sortie non nul, les autres sont traités", async () => {
  const out = path.join(tmp(), "c");
  const code = await avecReseau(stubOk({
    signatureDvf: async () => ({ annees: [2024, 2025], fichiers: {} }),
    lireDvf: async (dep) => { if (dep === "01") throw new Error("DVF 2024/01 : HTTP 500"); return dvfAn(lot(6, 4000, { date_mutation: "2024-02-14" }), "2024-01-02", "2025-12-30")(); },
  }), () => B.main(["--deps", "69,01", "--out", out, "--no-dpe"]));
  assert.equal(code, 1);
  assert.ok(fs.existsSync(path.join(out, "69", "69383.json")));
  const m = JSON.parse(fs.readFileSync(path.join(out, "meta.json"), "utf8"));
  assert.deepEqual(m.departements, ["69"]);
  assert.ok(m.source);
  const ok = await avecReseau(stubOk({ signatureDvf: async () => ({ annees: [], fichiers: {} }) }), () => B.main(["--deps", "69", "--out", out, "--no-dpe"]));
  assert.equal(ok, 0);
});
