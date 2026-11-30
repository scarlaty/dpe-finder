const test = require("node:test");
const assert = require("node:assert/strict");
const { indexDpes, groupeEtiq, etiquetteVente, matchDpeVente, valeurVerte } = require("../js/valeurverte.js");

// Vente DVF (objet toSales) : 13 B rue de la République, appartement de 50 m².
const sale = (o = {}) => ({ id: "V", date: "2024-06-15", numero: "13", suffixe: "B", voie: "R DE LA REPUBLIQUE", type: "Appartement",
  surface: 50, surfaceBati: 52, m2: 4000, m2Now: 4400, ...o });
// DPE ADEME (champs de la requête), non recalculé par défaut.
let n = 0;
const dpe = (o = {}) => ({ numero_dpe: "D" + ++n, numero_voie_ban: "13bis", nom_rue_ban: "Rue de la République", type_batiment: "appartement",
  surface_habitable_logement: 50, etiquette_dpe: "D", etiquette_ges: "C", date_etablissement_dpe: "2024-05-01", date_derniere_modification_dpe: "2024-05-01",
  conso_5_usages_par_m2_ep: 200, conso_5_usages_par_m2_ef: 200, emission_ges_5_usages_par_m2: 20, classe_altitude: "inférieur à 400m", ...o });

test("groupeEtiq", () => {
  assert.equal(groupeEtiq("A"), "AC"); assert.equal(groupeEtiq("c"), "AC");
  assert.equal(groupeEtiq("D"), "DE"); assert.equal(groupeEtiq("E"), "DE");
  assert.equal(groupeEtiq("F"), "FG"); assert.equal(groupeEtiq(" g "), "FG");
  for (const v of ["", null, undefined, "AB", "H", "N"]) assert.equal(groupeEtiq(v), null);
});

test("matchDpeVente : adresse « 13bis » (DPE) = « 13 » + suffixe « B » (DVF) = « 13 B »", () => {
  assert.equal(matchDpeVente(sale(), [dpe()]).status, "ok");
  assert.equal(matchDpeVente(sale({ numero: "13", suffixe: null }), [dpe({ numero_voie_ban: "13" })]).status, "ok");
  assert.equal(matchDpeVente(sale(), [dpe({ numero_voie_ban: "13 B" })]).status, "ok");
  assert.equal(matchDpeVente(sale(), [dpe({ numero_voie_ban: "13" })]).status, "aucun");  // 13 ≠ 13B
  assert.equal(matchDpeVente(sale(), [dpe({ numero_voie_ban: "15bis" })]).status, "aucun");
  assert.equal(matchDpeVente(sale({ voie: "AV JEAN JAURES" }), [dpe()]).status, "aucun");
  assert.equal(matchDpeVente(sale({ numero: null }), [dpe()]).status, "aucun"); // adresse incomplète
  // abréviation FANTOIR côté DVF, forme longue côté BAN
  assert.equal(matchDpeVente(sale({ voie: "AV DU GAL LECLERC", numero: "7", suffixe: null }),
    [dpe({ numero_voie_ban: "7", nom_rue_ban: "Avenue du Général Leclerc" })]).status, "ok");
});

test("matchDpeVente : type et surface à ±10 %", () => {
  assert.equal(matchDpeVente(sale(), [dpe({ type_batiment: "maison" })]).status, "aucun");
  assert.equal(matchDpeVente(sale(), [dpe({ surface_habitable_logement: 55 })]).status, "ok");   // +10 %
  assert.equal(matchDpeVente(sale({ surfaceBati: 50 }), [dpe({ surface_habitable_logement: 56 })]).status, "aucun"); // +12 %
  assert.equal(matchDpeVente(sale(), [dpe({ surface_habitable_logement: 45 })]).status, "ok");   // −10 %
  // surface bâtie acceptée si la surface retenue (Carrez) diverge
  assert.equal(matchDpeVente(sale({ surface: 40, surfaceBati: 52 }), [dpe({ surface_habitable_logement: 53 })]).status, "ok");
  assert.equal(matchDpeVente(sale(), [dpe({ surface_habitable_logement: null })]).status, "aucun");
});

test("matchDpeVente : bornes de date (1 mois après, 10 ans avant)", () => {
  const s = sale({ date: "2024-06-15" });
  const at = d => matchDpeVente(s, [dpe({ date_etablissement_dpe: d, date_derniere_modification_dpe: d })]).status;
  assert.equal(at("2024-07-15"), "ok");     // exactement 1 mois après
  assert.equal(at("2024-07-16"), "aucun");  // 1 mois + 1 jour
  assert.equal(at("2024-06-15"), "ok");     // le jour de la vente
  assert.equal(at("2014-06-15"), "ok");     // exactement 10 ans avant
  assert.equal(at("2014-06-14"), "aucun");
  assert.equal(at(null), "aucun");
  assert.equal(matchDpeVente(sale({ date: null }), [dpe()]).status, "aucun");
});

test("matchDpeVente : même logement diagnostiqué plusieurs fois → DPE le plus récent avant la vente", () => {
  const vieux = dpe({ etiquette_dpe: "F", date_etablissement_dpe: "2021-09-01", date_derniere_modification_dpe: "2021-09-01" });
  const recent = dpe({ etiquette_dpe: "D", date_etablissement_dpe: "2024-01-10", date_derniere_modification_dpe: "2024-01-10" });
  const apres = dpe({ etiquette_dpe: "B", date_etablissement_dpe: "2024-07-01", date_derniere_modification_dpe: "2024-07-01" }); // 2 semaines après
  const m = matchDpeVente(sale(), [vieux, apres, recent]);
  assert.equal(m.status, "ok");
  assert.equal(m.dpe, recent);
  assert.equal(m.groupe, "DE");
  // seul un DPE postérieur (≤ 1 mois) : retenu
  assert.equal(matchDpeVente(sale(), [apres]).groupe, "AC");
});

test("matchDpeVente : ambiguïté entre logements voisins d'étiquettes de groupes différents", () => {
  const a = dpe({ surface_habitable_logement: 48, etiquette_dpe: "C" });
  const b = dpe({ surface_habitable_logement: 52, etiquette_dpe: "F" });
  assert.deepEqual(matchDpeVente(sale(), [a, b]), { status: "ambigu", n: 2 });
  // même groupe : rattachée (le plus proche en surface)
  const c = dpe({ surface_habitable_logement: 52, etiquette_dpe: "E" });
  const d = dpe({ surface_habitable_logement: 49, etiquette_dpe: "D" });
  const m = matchDpeVente(sale(), [c, d]);
  assert.equal(m.status, "ok"); assert.equal(m.dpe, d);
  // DPE sans étiquette valide : ignoré, pas d'ambiguïté
  const sans = dpe({ surface_habitable_logement: 51, etiquette_dpe: null });
  assert.equal(matchDpeVente(sale(), [a, sans]).status, "ok");
});

// DPE électrique recalculé : établi en 2024, modifié en 2026. Valeur actuelle C (EP 170), avant le recalcul D (EP ≈ 205,6).
const recalcule = (o = {}) => dpe({ surface_habitable_logement: 60, etiquette_dpe: "C", conso_5_usages_par_m2_ep: 170, conso_5_usages_par_m2_ef: 90,
  emission_ges_5_usages_par_m2: 10, date_etablissement_dpe: "2024-05-01", date_derniere_modification_dpe: "2026-02-26", ...o });

test("etiquetteVente : étiquette d'avant le recalcul 2026, sinon actuelle, avec compte des repli", () => {
  const e = etiquetteVente(recalcule(), "2024-06-15");
  assert.deepEqual(e, { etiq: "D", src: "avant2026", approx: false });
  // vente postérieure à la modification du DPE : l'étiquette actuelle était en vigueur
  assert.deepEqual(etiquetteVente(recalcule(), "2026-03-01"), { etiq: "C", src: "actuelle", approx: false });
  // DPE non recalculé
  assert.deepEqual(etiquetteVente(dpe({ etiquette_dpe: "E" }), "2024-06-15"), { etiq: "E", src: "actuelle", approx: false });
  // recalculé mais ancienne étiquette non reconstituable (moins de 40 m²) : actuelle + approx
  const petit = etiquetteVente(recalcule({ surface_habitable_logement: 30 }), "2024-06-15");
  assert.deepEqual(petit, { etiq: "C", src: "actuelle", approx: true });
  // pas d'étiquette
  assert.equal(etiquetteVente(dpe({ etiquette_dpe: "" })).etiq, null);
});

test("matchDpeVente : utilise l'étiquette de la date de vente (groupe avant recalcul)", () => {
  const m = matchDpeVente(sale({ surface: 60, surfaceBati: 60 }), [recalcule()]);
  assert.equal(m.status, "ok");
  assert.equal(m.etiq, "D"); assert.equal(m.groupe, "DE"); assert.equal(m.src, "avant2026");
});

// Série de ventes fabriquées : chacune a son DPE à une adresse distincte.
function jeu(spec) { // spec : [{ g: "D", m2, n }]
  const sales = [], dpes = [];
  let k = 0;
  for (const { e, m2, n: nb, m2Now } of spec) for (let i = 0; i < nb; i++) {
    k++;
    sales.push(sale({ id: "S" + k, numero: String(k), suffixe: null, voie: "RUE TEST", m2: m2 + i, m2Now: m2Now === undefined ? (m2 + i) * 1.1 : m2Now && m2Now + i }));
    dpes.push(dpe({ numero_voie_ban: String(k), nom_rue_ban: "Rue Test", etiquette_dpe: e }));
  }
  return { sales, dpes };
}

test("valeurVerte : médianes par groupe, écart vs D–E, taux de rapprochement", () => {
  const { sales, dpes } = jeu([{ e: "B", m2: 5000, n: 25 }, { e: "D", m2: 4000, n: 22 }, { e: "G", m2: 3000, n: 20 }]);
  sales.push(sale({ id: "SANS", numero: "999", suffixe: null, voie: "RUE TEST" })); // aucun DPE
  const v = valeurVerte(sales, dpes);
  assert.equal(v.nVentes, 68);
  assert.equal(v.nRattachees, 67);
  assert.equal(v.nUtilisees, 67);
  assert.ok(Math.abs(v.taux - 67 / 68) < 1e-9);
  assert.equal(v.actualise, true);
  assert.equal(v.groupes.AC.n, 25); assert.equal(v.groupes.DE.n, 22); assert.equal(v.groupes.FG.n, 20);
  assert.ok(Math.abs(v.groupes.DE.med - 4010.5 * 1.1) < 1e-6);
  assert.ok(Math.abs(v.groupes.AC.ecart - (5012 / 4010.5 - 1) * 100) < 1e-6);
  assert.ok(v.groupes.FG.ecart < 0);
  assert.equal(v.groupes.DE.ecart, null);
  assert.equal(v.groupes.AC.faible, false); assert.equal(v.groupes.AC.indicatif, false);
  assert.ok(v.groupes.AC.p25 < v.groupes.AC.med && v.groupes.AC.med < v.groupes.AC.p75);
});

test("valeurVerte : < 5 ventes → trop faible (rien d'affiché) ; 5 à 19 → indicatif, sans écart", () => {
  const { sales, dpes } = jeu([{ e: "A", m2: 5000, n: 4 }, { e: "E", m2: 4000, n: 25 }, { e: "F", m2: 3000, n: 19 }]);
  const v = valeurVerte(sales, dpes);
  assert.equal(v.groupes.AC.faible, true); assert.equal(v.groupes.AC.ecart, null); assert.equal(v.groupes.AC.med, null);
  assert.equal(v.groupes.AC.n, 4);
  assert.equal(v.groupes.FG.indicatif, true); assert.equal(v.groupes.FG.faible, false);
  assert.ok(v.groupes.FG.med != null); assert.equal(v.groupes.FG.ecart, null);
  // 20 ventes : écart affiché
  const w = valeurVerte(...Object.values(jeu([{ e: "B", m2: 5000, n: 20 }, { e: "D", m2: 4000, n: 20 }, { e: "G", m2: 3000, n: 5 }])));
  assert.ok(w.groupes.AC.ecart != null); assert.equal(w.groupes.FG.ecart, null);
  // référence D–E insuffisante : aucun écart
  const x = valeurVerte(...Object.values(jeu([{ e: "B", m2: 5000, n: 25 }, { e: "D", m2: 4000, n: 10 }, { e: "G", m2: 3000, n: 25 }])));
  assert.equal(x.groupes.AC.ecart, null); assert.equal(x.groupes.FG.ecart, null);
});

test("valeurVerte : groupe « tous » (ensemble des ventes utilisées, référence de l'ajustement de l'estimation)", () => {
  const v = valeurVerte(...Object.values(jeu([{ e: "B", m2: 5000, n: 10 }, { e: "D", m2: 4000, n: 20 }, { e: "G", m2: 3000, n: 10 }])));
  assert.equal(v.groupes.tous.n, 40);
  assert.ok(Math.abs(v.groupes.tous.med - v.groupes.DE.med) < 50); // médiane de l'ensemble ≈ celle du groupe central D–E
  assert.ok(v.groupes.tous.p25 <= v.groupes.tous.med && v.groupes.tous.med <= v.groupes.tous.p75);
  const peu = valeurVerte(...Object.values(jeu([{ e: "D", m2: 4000, n: 3 }])));
  assert.equal(peu.groupes.tous.n, 3); assert.equal(peu.groupes.tous.med, null);
});

test("valeurVerte : DPE recalculé non reconstituable (< 40 m²) compté mais exclu des médianes", () => {
  const { sales, dpes } = jeu([{ e: "D", m2: 4000, n: 6 }]);
  const s = sale({ id: "PETIT", numero: "800", suffixe: null, voie: "RUE TEST", surface: 30, surfaceBati: 30, m2: 9000, m2Now: 9900 });
  const d = recalcule({ numero_voie_ban: "800", nom_rue_ban: "Rue Test", surface_habitable_logement: 30 });
  const v = valeurVerte([...sales, s], [...dpes, d]);
  assert.equal(v.nRattachees, 7); assert.equal(v.nApprox, 1); assert.equal(v.nUtilisees, 6);
  assert.equal(v.groupes.AC.n, 0);
  assert.equal(v.groupes.DE.n, 6);
});

test("indexDpes + cache : équivalence avec le tableau, résultats mémorisés, rapide en zone dense", () => {
  const { sales, dpes } = jeu([{ e: "C", m2: 5000, n: 30 }, { e: "E", m2: 4000, n: 30 }]);
  // 6 000 DPE d'autres adresses (zone dense)
  for (let i = 0; i < 6000; i++) dpes.push(dpe({ numero_voie_ban: String(1000 + i), nom_rue_ban: "Rue Autre " + (i % 50) }));
  const idx = indexDpes(dpes);
  const cache = new Map();
  const t0 = Date.now();
  const a = valeurVerte(sales, idx, cache);
  const b = valeurVerte(sales, idx, cache); // 2e passage : tout vient du cache
  assert.ok(Date.now() - t0 < 1500);
  assert.deepEqual(a, b);
  assert.deepEqual(valeurVerte(sales, dpes), a);       // tableau brut : même résultat
  assert.equal(cache.size, sales.length);
  assert.equal(indexDpes(dpes).size, idx.size);
  assert.equal(indexDpes([dpe({ numero_voie_ban: null })]).size, 0);
  // un prix modifié (déduction des dépendances) change les médianes, pas le rapprochement
  const cher = sales.map(s => ({ ...s, m2: s.m2 * 2, m2Now: s.m2Now * 2 }));
  const c = valeurVerte(cher, idx, cache);
  assert.equal(c.nRattachees, a.nRattachees);
  assert.ok(Math.abs(c.groupes.DE.med - 2 * a.groupes.DE.med) < 1e-6);
});

test("valeurVerte : prix à la date quand une vente n'a pas de prix actualisé ; ventes ambiguës comptées", () => {
  const { sales, dpes } = jeu([{ e: "C", m2: 5000, n: 5 }, { e: "D", m2: 4000, n: 5 }]);
  sales[0].m2Now = null;
  const v = valeurVerte(sales, dpes);
  assert.equal(v.actualise, false);
  assert.equal(v.groupes.DE.med, 4002);
  // vente ambiguë : deux logements de surfaces voisines, groupes différents
  const amb = sale({ id: "AMB", numero: "500", suffixe: null, voie: "RUE TEST" });
  const extra = [dpe({ numero_voie_ban: "500", nom_rue_ban: "Rue Test", surface_habitable_logement: 48, etiquette_dpe: "A" }),
    dpe({ numero_voie_ban: "500", nom_rue_ban: "Rue Test", surface_habitable_logement: 52, etiquette_dpe: "G" })];
  const w = valeurVerte([...sales, amb], [...dpes, ...extra]);
  assert.equal(w.nAmbigues, 1);
  assert.equal(w.nRattachees, 10);
  assert.equal(w.nVentes, 11);
});

test("valeurVerte : étiquette reconstituée comptée, ventes vides", () => {
  const s = sale({ surface: 30, surfaceBati: 30 });
  const d = recalcule({ surface_habitable_logement: 30 });
  const v = valeurVerte([s], [d]);
  assert.equal(v.nRattachees, 1); assert.equal(v.nApprox, 1);
  const vide = valeurVerte([], []);
  assert.equal(vide.nVentes, 0); assert.equal(vide.taux, 0); assert.equal(vide.groupes.DE.med, null);
  assert.equal(valeurVerte(undefined, undefined).nRattachees, 0);
});
