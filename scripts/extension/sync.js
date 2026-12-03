#!/usr/bin/env node
// Copies synchronisées des modules purs du site dans l'extension (extension/lib/).
// L'extension ne peut pas charger de code distant (CSP MV3) et n'a pas de bundler : les fonctions du site qu'elle réutilise sont
// recopiées ici, à l'identique, depuis js/. Ne modifiez jamais extension/lib/ à la main : modifiez js/ puis relancez
//   node scripts/extension/sync.js           (écrit les copies)
//   node scripts/extension/sync.js --check   (code de sortie 1 si une copie est périmée ; utilisé par tests/extension.test.js)
//
// - lib/parse.js : copie intégrale de js/parse.js (lecture du texte d'une annonce).
// - lib/site.js  : déclarations de premier niveau extraites par leur nom (valeur verte de la commune, ajustement DPE, verdict,
//   étiquette d'annonce normalisée).
//   Une déclaration s'étend de sa première ligne à la ligne qui précède la prochaine ligne non vide commençant en colonne 0 par
//   autre chose que « } », « ) » ou « ] » (convention de style du dépôt : le corps est indenté).
// - lib/investir.js, lib/encadrement.js : extraits de même nature depuis js/investir.js et js/encadrement.js (section « Investir »
//   du panneau : loyer estimé, rendements, cash-flow, encadrement des loyers).
// - lib/dvf.js   : même principe, extraits de js/market.js (sections cadastrales, ventes DVF), chargés par l'arrière-plan seulement.
// - lib/recherche.js : extraits de js/core.js, js/rules.js et js/search.js (requête ADEME, filtre, score et confiance des DPE),
//   chargés par l'arrière-plan seulement (DPE officiels probables du panneau).
"use strict";
const fs = require("node:fs");
const path = require("node:path");

const RACINE = path.join(__dirname, "..", "..");
const LIB = path.join(RACINE, "extension", "lib");

// Fichier source → noms des déclarations de premier niveau à recopier, dans l'ordre.
const EXTRAITS = [
  ["js/valeurverte.js", ["VV_MIN_N", "VV_MOD_BS_MAX", "vvModeleDiagnostic", "vvModeleMotif"]],
  ["js/estimer.js", ["EST_VV_MIN", "EST_GROUPES", "EST_Z95", "EST_ADR_MIN", "EST_RESERVE_CAUSALE", "estGroupeEtiq", "estNb", "estModeleDe", "estGroupesDe",
    "estGroupesCommune", "estPct", "estContraste", "estAjustementDpe", "estAppliquerAjustement", "estCorrectionAjustement"]],
  ["js/verdict.js", ["VD_M2_MIN", "vdEur", "vdPct", "verdictCalcul"]],
  // Étiquette de l'annonce normalisée à la lecture (extNettoyer, core/annonce.js) ; l'arrière-plan a la même règle dans lib/recherche.js
  ["js/rules.js", ["RULES_LETTRES", "etiquettesIncoherentes", "rulesEtiqPlausible", "etiquetteAnnonce"]],
];
// Autres copies par extraits (section « Investir » du panneau) : fichier de lib/ → { description, extraits: [[source, [noms]]] }.
const COPIES = {
  "investir.js": {
    description: "loyer d'annonce estimé de la Carte des loyers, rendements, crédit, cash-flow, lien vers l'onglet Investir",
    extraits: [["js/investir.js", ["INV_TABULAR", "INV_RES", "INV_FRAIS_DEFAUT", "INV_PEU_ANNONCES", "INV_FIN_DEFAUT", "INV_PART_RECUP", "INV_ETIQ", "invEtiqAnnonce", "invNum", "invPos",
      "invResource", "invBuildQuery", "invHash", "invUrlLignes", "invNormLoyer", "invLoyer", "invFiabilite", "invRendements", "invMensualite",
      "invInteretsAn1", "invFinancement", "invLoyerHC", "invCashFlow", "invPrixRepere", "invPlafondRef", "invCalcul"]]],
  },
  "encadrement.js": {
    description: "encadrement des loyers : arrêté applicable, zone au point, plafond, filtrats des fichiers Loyer Conforme sous licence ODbL",
    extraits: [["js/encadrement.js", ["ENC_BASE", "ENC_SOURCE_PAGE", "ENC_ATTRIBUTION", "ENC_TTL", "ENC_TIMEOUT", "ENC_TIMEOUT_CORPS", "ENC_TTL_VIDE",
      "ENC_STATUT", "ENC_STATUT_MAX_JOURS", "encStatutAge", "encIso", "encParseCsv", "encNum", "encListe", "encCommune", "encPartielle", "encUrlSure", "encArrete", "encIntervalle",
      "encEpoquesPossibles", "encPiecesCle", "encPiecesSurface", "encTypeCle", "encDansAnneau", "encDansPolygone", "encPip", "encBbox",
      "encZoneAuPoint", "encZonesAdmissibles", "encZoneAuto", "encTypeAvertissement", "encLignes", "encValeurs", "encPlafond", "encCalcul",
      "encValiderCsv", "ENC_COLS", "encFiltrerLoyers", "encFiltrerZonage", "encContexteAvec"]]],
  },
  // Arrière-plan seulement : écart annonce / vente DVF (core/dvf.js)
  "dvf.js": {
    description: "sections cadastrales autour d'un point, ventes DVF d'un seul logement",
    extraits: [["js/market.js", ["bboxCadastre", "geomBbox", "distToBbox", "sectionsFromFeatures", "DVF_ABSENT", "dvfIndisponible", "dv", "dn", "toSales", "carrezOf"]]],
  },
  // Arrière-plan seulement : DPE officiels probables de l'annonce (core/dpe.js, bg-dpe.js) — requête ADEME et classement du site
  "recherche.js": {
    description: "requête de la base ADEME des DPE (buildParams), filtre et score des correspondances, confiance, meilleure correspondance",
    extraits: [
      ["js/core.js", ["API", "FIELDS", "MAX"]],
      ["js/rules.js", ["RULES_OUTREMER", "RULES_LETTRES", "rulesFmtDate", "rulesParseDate", "rulesNum", "rentalStatus", "dpeValidity",
        "RULES_EP_SEUILS", "RULES_GES_SEUILS", "RULES_EP_SEUILS_ALT", "RULES_GES_SEUILS_ALT", "rulesAltitude", "etiquetteDouble", "rulesEpAvant",
        "rulesPre2026", "rulesEtiqAvant", "avant2026", "consoCompatible", "etiqCompatible", "etiquettesIncoherentes", "rulesEtiqPlausible", "consoClasseAnnonce", "etiqIncoherenceMessage", "etiquetteAnnonce", "etiqRecherche", "rowMatchesForm", "matchInfo", "scoreDpe",
        "countCriteria", "confidence", "smallSurfaceNotice", "RULES_COMPL_VIDE", "RULES_COMPL_NOM", "RULES_MOTS_ADRESSE", "RULES_MARQUEURS_LIEU",
        "RULES_NOMS_LIEUX", "RULES_MOTS_COURANTS", "RULES_ARTICLES", "RULES_PARTICULES", "rulesSansAccent", "RULES_COUPURE", "RULES_NUM_INDICATION",
        "rulesComplNettoye", "RULES_COMPL_REF", "RULES_COMPL_BAT", "rulesMots", "complementParts"]],
      ["js/search.js", ["SEARCH_SELECT", "numFr", "consoRange", "needsClientFilter", "SRCH_MSG_LOC", "buildParams", "SRCH_RAYONS", "SRCH_RAYON_DEF",
        "SRCH_GEO_KEYS", "srchCoord", "srchGeoClean", "srchGeoParam", "prep", "srchMeilleur"]],
    ],
  },
};

const ENTETE = src => `// FICHIER GÉNÉRÉ par scripts/extension/sync.js à partir de ${src} : ne pas modifier à la main.\n`;

// Extrait la déclaration de premier niveau « nom » (function, const, let) d'un source. Erreur si absente.
function extraireDeclaration(source, nom, fichier = "") {
  const lignes = source.split(/\r?\n/);
  const re = new RegExp(`^(?:async\\s+)?(?:function\\*?\\s+${nom}\\s*\\(|(?:const|let|var)\\s+${nom}\\s*=)`);
  const debut = lignes.findIndex(l => re.test(l));
  if (debut < 0) throw new Error(`Déclaration « ${nom} » introuvable dans ${fichier}`);
  let fin = debut + 1;
  while (fin < lignes.length && !(lignes[fin] !== "" && /^[^\s})\]]/.test(lignes[fin]))) fin++;
  while (fin > debut + 1 && lignes[fin - 1].trim() === "") fin--; // lignes vides finales retirées
  return lignes.slice(debut, fin).join("\n");
}

// Contenu attendu de chaque copie : { "parse.js": texte, "site.js": texte, "investir.js": texte, "encadrement.js": texte, "dvf.js": texte }.
function copiesAttendues() {
  const lire = f => fs.readFileSync(path.join(RACINE, f), "utf8").replace(/\r\n/g, "\n");
  const out = {};
  out["parse.js"] = ENTETE("js/parse.js") + lire("js/parse.js");
  out["site.js"] = assembler(`// FICHIER GÉNÉRÉ par scripts/extension/sync.js : ne pas modifier à la main.\n`
    + `// Fonctions pures du site DPE Finder recopiées à l'identique (valeur verte de la commune, ajustement selon l'étiquette DPE, verdict, étiquette d'annonce normalisée).\n`, EXTRAITS, lire);
  for (const [nom, c] of Object.entries(COPIES))
    out[nom] = assembler(`// FICHIER GÉNÉRÉ par scripts/extension/sync.js : ne pas modifier à la main.\n`
      + `// Fonctions pures du site DPE Finder recopiées à l'identique (${c.description}).\n`, c.extraits, lire);
  return out;
}

// Texte d'une copie par extraits (lire : chemin relatif → contenu).
function assembler(entete, extraits, lire) {
  let out = entete;
  const noms = [];
  for (const [f, liste] of extraits) {
    const src = lire(f);
    out += `\n// ---- ${f}\n`;
    for (const nom of liste) { out += extraireDeclaration(src, nom, f) + "\n"; noms.push(nom); }
  }
  return out + `\nif (typeof module !== "undefined") module.exports = { ${noms.join(", ")} };\n`;
}

// → [noms des copies absentes ou différentes]
function copiesPerimees() {
  const att = copiesAttendues(), perimees = [];
  for (const [nom, texte] of Object.entries(att)) {
    const p = path.join(LIB, nom);
    const actuel = fs.existsSync(p) ? fs.readFileSync(p, "utf8").replace(/\r\n/g, "\n") : null;
    if (actuel !== texte) perimees.push(nom);
  }
  return perimees;
}

function ecrire() {
  fs.mkdirSync(LIB, { recursive: true });
  for (const [nom, texte] of Object.entries(copiesAttendues())) fs.writeFileSync(path.join(LIB, nom), texte);
}

if (require.main === module) {
  if (process.argv.includes("--check")) {
    const p = copiesPerimees();
    if (p.length) { console.error(`Copies périmées dans extension/lib/ : ${p.join(", ")}. Lancez : node scripts/extension/sync.js`); process.exit(1); }
    console.log("extension/lib/ à jour.");
  } else {
    ecrire();
    console.log("extension/lib/ écrit :", Object.keys(copiesAttendues()).join(", "));
  }
}

module.exports = { extraireDeclaration, copiesAttendues, copiesPerimees, EXTRAITS, COPIES };
