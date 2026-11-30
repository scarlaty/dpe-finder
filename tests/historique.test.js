// Fixtures : lignes réelles ADEME (dpe03existant) relevées le 30/11/2026, sauf mention « synthétique ».
const test = require("node:test");
const assert = require("node:assert/strict");
const { histComplementKey, histMemeLogement, histFiltrer, histAlerte, HIST_MAX_FAIBLES } = require("../js/historique.js");

const L = (numero_dpe, date, etiq, surf, compl, extra = {}) => ({ numero_dpe, date_etablissement_dpe: date, etiquette_dpe: etiq,
  surface_habitable_logement: surf, complement_adresse_logement: compl ?? null, numero_etage_appartement: 0, type_batiment: "appartement", ...extra });

// Lot 024951, 29 m² : 6 DPE en 3 mois, D puis C (réel, 69003 Lyon)
const LOT = "Lot : 024951 - Porte : 6 - Etage : 2 - Adresse : 321 rue Paul Bert";
const LYON = [L("2469E0684311L", "2024-02-25", "C", 29, LOT), L("2469E0057034K", "2024-01-08", "C", 29, LOT), L("2469E0012011T", "2024-01-03", "C", 29, LOT),
  L("2369E4194850D", "2023-12-06", "D", 29, LOT), L("2369E4030353I", "2023-11-26", "D", 29, LOT), L("2369E4029994N", "2023-11-25", "D", 29, LOT)];

test("histComplementKey : variantes d'écriture du même complément", () => {
  assert.equal(histComplementKey("Etage : 3ème 19"), histComplementKey("3e étage, porte 19"));
  assert.equal(histComplementKey("Appt 14, 1er étage"), histComplementKey("Appartement 14 - premier étage"));
  assert.equal(histComplementKey("Rez de chaussée"), "rdc");
  assert.equal(histComplementKey(null), "");
  assert.equal(histComplementKey("  "), "");
  assert.notEqual(histComplementKey("Etage : 1"), histComplementKey("Etage : 3ème 19"));
});

test("histMemeLogement : complément discriminant identique suffit, même si la surface diffère", () => {
  const m = histMemeLogement(LYON[0], { ...LYON[1], surface_habitable_logement: 35 });
  assert.deepEqual(m, { ok: true, raison: "complement" });
});

test("histMemeLogement : compléments différents → autre logement", () => {
  const m = histMemeLogement(L("a", "2025-06-10", "C", 41.7, "Etage : 3ème 19"), L("b", "2024-12-13", "C", 42.7, "Etage : 1"));
  assert.equal(m.ok, false);
  assert.equal(m.raison, "complement-different");
});

test("histMemeLogement : sans complément, étage puis surface ±3", () => {
  const cur = L("a", "2025-01-01", "D", 50, null, { numero_etage_appartement: 3 });
  assert.equal(histMemeLogement(cur, L("b", "2024-01-01", "D", 52.9, null, { numero_etage_appartement: 3 })).ok, true);
  assert.equal(histMemeLogement(cur, L("b", "2024-01-01", "D", 53.5, null, { numero_etage_appartement: 3 })).raison, "surface");
  assert.equal(histMemeLogement(cur, L("b", "2024-01-01", "D", 50, null, { numero_etage_appartement: 4 })).raison, "etage-different");
  // étage 0 = valeur par défaut de la base : ne discrimine pas
  assert.equal(histMemeLogement(cur, L("b", "2024-01-01", "D", 50, null, { numero_etage_appartement: 0 })).ok, true);
  assert.equal(histMemeLogement(cur, L("b", "2024-01-01", "D", null, null)).raison, "donnees");
});

test("histMemeLogement : maison, surface ±5 m²", () => {
  const cur = L("a", "2025-01-01", "D", 100, null, { type_batiment: "maison" });
  assert.equal(histMemeLogement(cur, L("b", "2024-01-01", "D", 104.9, null, { type_batiment: "maison" })).ok, true);
  assert.equal(histMemeLogement(cur, L("b", "2024-01-01", "D", 105.5, null, { type_batiment: "maison" })).ok, false);
});

test("histFiltrer : exclut le DPE courant, compte les autres logements (Carcassonne, réel)", () => {
  const rows = [L("2511E1895822V", "2025-06-10", "C", 41.7, "Etage : 3ème 19"), L("2411E4430155D", "2024-12-13", "C", 42.7, "Etage : 1"),
    L("2411E2552523N", "2024-07-15", "C", 47.5, "Appartement 24, 4e étage"), L("2211E0423356K", "2022-03-02", "C", 48.8, "4° ETAGE")];
  const f = histFiltrer(rows[0], rows);
  assert.equal(f.memes.length, 0);
  assert.equal(f.autres, 3);
  assert.equal(f.ambigus, 0);
  assert.equal(histAlerte([rows[0]]).alert, false);
});

test("histFiltrer + histAlerte : 6 DPE d'un même lot en 3 mois, de D à C (réel)", () => {
  const f = histFiltrer(LYON[0], LYON);
  assert.equal(f.memes.length, 5);
  assert.ok(f.memes.every(m => m.raison === "complement"));
  const a = histAlerte([{ ...LYON[0], cur: true }, ...f.memes]);
  assert.equal(a.alert, true);
  assert.ok(a.motifs.every(m => m.type === "refait" && m.fiable));
  assert.deepEqual(a.resume, { n: 6, du: "2023-11-25", au: "2024-02-25", de: "D", vers: "C" });
});

test("histFiltrer : résidence de studios « Etage 2 » → rapprochements faibles trop nombreux, non retenus (réel)", () => {
  const rows = [L("2469E4469598K", "2024-12-17", "C", 21.6, "Etage 2"), L("2469E2818912M", "2024-08-06", "C", 19.9, "2° étage"),
    L("2369E0224974P", "2023-01-24", "C", 20.2, "Etage 2"), L("2369E0202942F", "2023-01-23", "C", 19.9, "Etage 2"),
    L("2369E0205769Y", "2023-01-23", "C", 20.2, "Etage 2"), L("2369E0212686Z", "2023-01-23", "C", 19.9, "Etage 2")];
  const f = histFiltrer(rows[0], rows);
  assert.equal(f.memes.length, 0);
  assert.equal(f.ambigus, 5);
  assert.ok(f.ambigus > HIST_MAX_FAIBLES);
});

test("histFiltrer : peu de rapprochements faibles → retenus, alerte marquée non fiable (réel : 3 studios, 3 jours)", () => {
  const rows = [L("2369E0042621A", "2023-01-06", "C", 29.6, "Etage 2"), L("2369E0030681U", "2023-01-05", "C", 27.4, "Etage 2"),
    L("2369E0020181Y", "2023-01-04", "B", 29.3, "Etage 2")];
  const f = histFiltrer(rows[0], rows);
  assert.equal(f.memes.length, 2);
  const a = histAlerte([{ ...rows[0], cur: true }, ...f.memes]);
  assert.equal(a.alert, true);
  assert.ok(a.motifs.some(m => !m.fiable));
});

test("histAlerte : amélioration de 2 classes en moins de 12 mois (synthétique, cas G → D de la feuille de route)", () => {
  const a = histAlerte([L("x1", "2025-01-10", "G"), L("x2", "2025-03-01", "E"), L("x3", "2025-05-02", "D")].map(d => ({ ...d, cur: true })));
  assert.equal(a.alert, true);
  assert.ok(a.motifs.some(m => m.type === "amelioration" && m.de === "G" && m.vers === "D"));
  assert.equal(a.resume.n, 3);
  assert.equal(a.resume.de, "G");
  assert.equal(a.resume.vers, "D");
});

test("histAlerte : pas d'alerte au-delà de 12 mois, avec +1 classe seulement, ou à étiquette identique", () => {
  const c = d => ({ ...d, cur: true });
  assert.equal(histAlerte([c(L("a", "2024-01-01", "G")), c(L("b", "2025-03-01", "D"))]).alert, false);   // 14 mois, mais ≥ 3 mois → pas « refait »
  assert.equal(histAlerte([c(L("a", "2025-01-01", "G")), c(L("b", "2025-08-01", "F"))]).alert, false);   // +1 classe, > 3 mois
  assert.equal(histAlerte([c(L("a", "2025-01-01", "D")), c(L("b", "2025-01-20", "D"))]).alert, false);   // doublon à l'identique
  assert.equal(histAlerte([]).alert, false);
  assert.equal(histAlerte(null).alert, false);
});

test("histAlerte : DPE refait en moins de 3 mois avec une étiquette différente (+1 classe suffit)", () => {
  const a = histAlerte([L("a", "2025-01-01", "F"), L("b", "2025-03-30", "E")]);
  assert.equal(a.alert, true);
  assert.equal(a.motifs[0].type, "refait");
  assert.equal(histAlerte([L("a", "2025-01-01", "F"), L("b", "2025-04-02", "E")]).alert, false);       // 3 mois + 1 jour
});

test("histAlerte : ignore les dates ou étiquettes invalides", () => {
  assert.equal(histAlerte([L("a", null, "F"), L("b", "2025-01-01", "A"), L("c", "2025-01-02", "?")]).alert, false);
});
