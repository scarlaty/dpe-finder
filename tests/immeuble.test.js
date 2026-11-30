const test = require("node:test");
const assert = require("node:assert/strict");
const { immIdKind, immKey, immDedup, immRepartition, immPosition, immSiblingCopro, immRnic, immPeriode, immLeadNum, immAddressQuery, immDist, immBbox, immAddressCandidates, IMM_RNIC } = require("../js/immeuble.js");

// Réponse réelle réduite : DPE du 3 Bd Eugène Deruelle, Lyon 3e (identifiant_ban 69383_2615_00003), triés par date décroissante.
const D = (numero_dpe, complement_adresse_logement, surface, etiquette_dpe, date, etage = 0) =>
  ({ numero_dpe, complement_adresse_logement, numero_etage_appartement: etage, surface_habitable_logement: surface, etiquette_dpe, date_etablissement_dpe: date });
const DERUELLE = [
  D("2669E2971944K", "Etage 5", 32.5, "G", "2026-11-24"),
  D("2669E0910745N", "3ème ETAGE", 33.4, "E", "2026-03-31"),
  D("2669E0664173Z", "Etage : 5ème étage", 29.9, "D", "2026-03-09"),
  D("2669E0663523Z", "2ème étage", 32.3, "E", "2026-03-09"),
  D("2569E2484524L", "3ème ETAGE", 33.4, "E", "2025-07-29"),
  D("2569E1024241S", "Etage : 1er", 30.1, "E", "2025-03-25"),
  D("2569E1023686J", "Etage : 1er", 32.9, "D", "2025-03-25"),
  D("2569E0801702N", "Gauche", 33.3, "E", "2025-03-10", 4),
  { numero_dpe: "2269E1353321N", surface_habitable_logement: 29.8, etiquette_dpe: "D", date_etablissement_dpe: "2022-06-17" },
  D("2269E0228533L", "Etage 2; Porte Droite", 32.8, "F", "2022-02-05"),
  D("2169E0816951W", "2ème étage", 34.2, "F", "2021-12-01"),
];

test("immIdKind : numéro de voie, rue entière, inconnu", () => {
  assert.equal(immIdKind("69383_2615_00003"), "numero");
  assert.equal(immIdKind("69383_2615"), "rue");
  assert.equal(immIdKind(""), "inconnu");
  assert.equal(immIdKind(undefined), "inconnu");
});

test("immKey : insensible à la casse, aux accents, aux mots d'étage", () => {
  assert.equal(immKey(DERUELLE[1]), immKey(DERUELLE[4]));
  assert.equal(immKey(D("x", "Étage : 5ème", 30, "D", "2024-01-01")), immKey(D("y", "5eme etage", 30.04, "D", "2024-02-01")));
  assert.notEqual(immKey(DERUELLE[5]), immKey(DERUELLE[6])); // même étage, surfaces différentes
  assert.doesNotThrow(() => immKey({}));
});

test("immDedup : garde le plus récent par logement, trié par date décroissante", () => {
  const u = immDedup(DERUELLE);
  assert.equal(u.length, 10);
  assert.ok(u.some(r => r.numero_dpe === "2669E0910745N"));
  assert.ok(!u.some(r => r.numero_dpe === "2569E2484524L"));
  const dates = u.map(r => r.date_etablissement_dpe);
  assert.deepEqual(dates, [...dates].sort().reverse());
  // indépendant de l'ordre d'entrée
  assert.equal(immDedup([...DERUELLE].reverse()).length, 10);
  assert.ok(immDedup([...DERUELLE].reverse()).some(r => r.numero_dpe === "2669E0910745N"));
  assert.deepEqual(immDedup(null), []);
});

test("immRepartition : comptes, passoires F/G, étiquettes absentes", () => {
  const rep = immRepartition(immDedup(DERUELLE));
  assert.deepEqual(rep.counts, { A: 0, B: 0, C: 0, D: 3, E: 4, F: 2, G: 1 });
  assert.equal(rep.total, 10);
  assert.equal(rep.passoires, 3);
  assert.equal(rep.partPassoires, 30);
  const v = immRepartition([{ etiquette_dpe: "c" }, { etiquette_dpe: "" }, {}, { etiquette_dpe: "Z" }]);
  assert.equal(v.total, 1);
  assert.equal(v.counts.C, 1);
  assert.equal(v.sansEtiquette, 3);
  assert.equal(immRepartition([]).partPassoires, null);
});

test("immPosition : rang du logement courant, DPE remplacé", () => {
  const u = immDedup(DERUELLE);
  const p = immPosition(u, DERUELLE[2]); // D, 29.9 m²
  assert.equal(p.lettre, "D");
  assert.equal(p.mieux, 0);
  assert.equal(p.pareil, 2);
  assert.equal(p.moins, 7);
  assert.equal(p.autres, 9);
  assert.equal(p.remplace, null);
  const old = immPosition(u, DERUELLE[4]); // ancien DPE du 3ème étage, remplacé par 2669E0910745N
  assert.equal(old.remplace.numero_dpe, "2669E0910745N");
  assert.equal(old.lettre, "E");
  assert.equal(immPosition(u, { numero_dpe: "inconnu", complement_adresse_logement: "Z", surface_habitable_logement: 1 }), null);
  assert.equal(immPosition(u, null), null);
});

test("immSiblingCopro : numéro le plus fréquent des DPE voisins", () => {
  assert.equal(immSiblingCopro([{ numero_immatriculation_copropriete: "AA1" }, { numero_immatriculation_copropriete: "AB2" }, { numero_immatriculation_copropriete: "AB2" }, {}]), "AB2");
  assert.equal(immSiblingCopro(DERUELLE), null);
});

// Réponses réelles réduites du RNIC pour AC0109595 (1 rue des Tuiliers, Lyon 3e) : ressource quotidienne puis T3 2025.
const RNIC_DAILY = { numero_immatriculation: "AC0109595", date_immatriculation: "2018-01-22", date_derniere_maj: "2026-10-03", type_syndic: "professionnel", raison_sociale_representant_legal: "GALYO", mandat_en_cours: "Mandat en cours", nom_usage_copropriete: "SDC 1, RUE DES TUILIERS", adresse_reference: "1 Rue des Tuiliers 69003 Lyon", nombre_total_lots: 31, nombre_lots_habitation: 28, nombre_lots_stationnement: 0, periode_construction: "Avant 1949", residence_service: false, syndicat_principal_ou_secondaire: true, copro_aidee: false, nom_officiel_commune: "Lyon" };
const RNIC_T3 = { numero_d_immatriculation: "AC0109595", date_d_immatriculation: "2018-01-22", date_de_la_derniere_maj: "2025-08-23", type_de_syndic_benevole_professionnel_non_connu: "non connu", raison_sociale_du_representant_legal: "non connu", mandat_en_cours_dans_la_copropriete: "Pas de mandat en cours", nom_d_usage_de_la_copropriete: "SDC 1, rue des Tuiliers", adresse_de_reference: "1 r des tuiliers 69003 LYON", nombre_total_de_lots: 27, nombre_de_lots_a_usage_d_habitation: 27, nombre_de_lots_de_stationnement: 0, periode_de_construction: "AVANT_1949", residence_service: "non", syndicat_principal_ou_syndicat_secondaire: "oui", copro_aidee: false, nom_officiel_commune: "LYON" };

test("immRnic : format quotidien", () => {
  const c = immRnic(RNIC_DAILY);
  assert.equal(c.numero, "AC0109595");
  assert.equal(c.lotsTotal, 31);
  assert.equal(c.lotsHabitation, 28);
  assert.equal(c.lotsStationnement, 0);
  assert.equal(c.syndic, "professionnel");
  assert.equal(c.syndicNom, "GALYO");
  assert.equal(c.dateMaj, "2026-10-03");
  assert.equal(c.periode, "Avant 1949");
  assert.equal(c.residenceService, false);
});

test("immRnic : format T3 2025, « non connu » devient null", () => {
  const c = immRnic(RNIC_T3);
  assert.equal(c.lotsTotal, 27);
  assert.equal(c.lotsHabitation, 27);
  assert.equal(c.syndic, null);
  assert.equal(c.syndicNom, null);
  assert.equal(c.periode, "Avant 1949");
  assert.equal(c.residenceService, false);
  assert.equal(c.dateImmatriculation, "2018-01-22");
});

test("immRnic : ligne vide ou sans numéro", () => {
  assert.equal(immRnic(null), null);
  assert.equal(immRnic({ nombre_total_lots: 3 }), null);
  assert.equal(immRnic({ numero_immatriculation: "AA1", type_syndic: "Bénévole", residence_service: "oui" }).syndic, "bénévole");
  assert.equal(immRnic({ numero_immatriculation: "AA1", residence_service: "oui" }).residenceService, true);
  assert.equal(immRnic({ numero_immatriculation: "AA1" }).residenceService, null);
});

test("immPeriode", () => {
  assert.equal(immPeriode("AVANT_1949"), "Avant 1949");
  assert.equal(immPeriode("DE_1949_A_1960"), "De 1949 à 1960");
  assert.equal(immPeriode("non connu"), null);
  assert.equal(immPeriode(null), null);
});

test("immLeadNum : numéro de voie avec indice, lettre isolée ignorée", () => {
  assert.equal(immLeadNum("235 r de vaugirard 75015 Paris"), "235");
  assert.equal(immLeadNum("235B r de vaugirard 75015 PARIS"), "235b");
  assert.equal(immLeadNum("235 bis Rue de Vaugirard"), "235b");
  assert.equal(immLeadNum("12 ter rue X"), "12t");
  assert.equal(immLeadNum("Boulevard Eugène Deruelle"), null);
  assert.equal(immLeadNum("035 rue X"), "35");
  assert.equal(immLeadNum(null), null);
});

test("immAddressQuery : code postal et numéro", () => {
  assert.deepEqual(immAddressQuery({ adresse_ban: "3 Boulevard Eugène Deruelle 69003 Lyon", numero_voie_ban: "3" }), { cp: "69003", numero: "3" });
  assert.deepEqual(immAddressQuery({ adresse_ban: "35r de la republique 69002 Lyon" }), { cp: "69002", numero: "35" });
  assert.equal(immAddressQuery({ adresse_ban: "Boulevard Eugène Deruelle 69003 Lyon" }).numero, null);
  assert.equal(immAddressQuery({ adresse_ban: "235 Rue de Vaugirard 75015 Paris" }).cp, "75015");
});

// Lignes réelles du RNIC quotidien (boîte de ±40 m autour de 235 rue de Vaugirard, Paris 15e), réduites aux colonnes utiles ;
// point BAN du DPE : 48.841137, 2.307081. Deux copropriétés immatriculées au 235 (même position), plus des voisines.
const SRC = IMM_RNIC[0];
const VAUG = [
  { numero_immatriculation: "AA0764142", adresse_reference: "235 r de vaugirard 75015 Paris", latitude: 48.841132, longitude: 2.307063, code_postal_adresse: "75015" },
  { numero_immatriculation: "AB3243011", adresse_reference: "235 Rue de la Convention 75015 Paris", latitude: 48.835793, longitude: 2.301796, code_postal_adresse: "75015" },
  { numero_immatriculation: "AB7263981", adresse_reference: "233 Rue de Vaugirard 75015 Paris", latitude: 48.841208, longitude: 2.307327, code_postal_adresse: "75015" },
  { numero_immatriculation: "AD4170973", adresse_reference: "235 r de vaugirard 75015 PARIS", latitude: 48.841132, longitude: 2.307063, code_postal_adresse: "75015" },
  { numero_immatriculation: "AA5545272", adresse_reference: "235B r de vaugirard 75015 PARIS", latitude: 48.841093, longitude: 2.306866, code_postal_adresse: "75015" },
  { numero_immatriculation: "AE3266525", adresse_reference: "237 r de vaugirard 75015 Paris", latitude: 48.840984, longitude: 2.306481, code_postal_adresse: "75015" },
];
const BAN_VAUG = [48.841137, 2.307081];

test("immAddressCandidates : 235 rue de Vaugirard → deux copropriétés (jamais « unique »), ni 235B ni la Convention", () => {
  const c = immAddressCandidates(VAUG, { cp: "75015", numero: "235" }, BAN_VAUG, SRC);
  assert.deepEqual(c.map(x => x.numero_immatriculation).sort(), ["AA0764142", "AD4170973"]);
});

test("immAddressCandidates : l'indice B est distinct, la distance écarte l'homonyme éloigné, les doublons sont fusionnés", () => {
  assert.deepEqual(immAddressCandidates(VAUG, { numero: "235b" }, BAN_VAUG, SRC).map(x => x.numero_immatriculation), ["AA5545272"]);
  // même numéro mais autre rue à 700 m (Rue de la Convention) : écartée par la distance
  assert.deepEqual(immAddressCandidates(VAUG.slice(1, 2), { numero: "235" }, BAN_VAUG, SRC), []);
  assert.equal(immAddressCandidates([VAUG[0], VAUG[0]], { numero: "235" }, BAN_VAUG, SRC).length, 1);
  assert.deepEqual(immAddressCandidates(VAUG, { numero: "235" }, null, SRC), []);
  assert.deepEqual(immAddressCandidates(VAUG, { numero: null }, BAN_VAUG, SRC), []);
  // aucune candidate : numéro inexistant
  assert.deepEqual(immAddressCandidates(VAUG, { numero: "99" }, BAN_VAUG, SRC), []);
});

test("immAddressCandidates : format T3 (colonnes lat / long)", () => {
  const t3 = IMM_RNIC[1];
  const rows = [{ numero_d_immatriculation: "AA1", adresse_de_reference: "1 r des tuiliers 69003 LYON", lat: 45.7529, long: 4.8527 }];
  assert.equal(immAddressCandidates(rows, { numero: "1" }, [45.75292, 4.85272], t3).length, 1);
  assert.equal(immAddressCandidates(rows, { numero: "1" }, [45.7540, 4.8527], t3).length, 0);   // ~120 m
});

test("immDist et immBbox", () => {
  assert.ok(Math.abs(immDist([48.841132, 2.307063], BAN_VAUG) - 1.5) < 1);
  assert.ok(Math.abs(immDist([48.0, 2.0], [48.001, 2.0]) - 111.2) < 1);
  const b = immBbox(BAN_VAUG, 40);
  assert.ok(b.latMin < 48.841137 && b.latMax > 48.841137 && b.lonMin < 2.307081 && b.lonMax > 2.307081);
  assert.ok(Math.abs((b.latMax - b.latMin) * 111320 - 80) < 0.1);
});
