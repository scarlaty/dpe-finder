#!/usr/bin/env node
// Copies synchronisées des modules purs du site dans l'extension (extension/lib/).
// L'extension ne peut pas charger de code distant (CSP MV3) et n'a pas de bundler : les fonctions du site qu'elle réutilise sont
// recopiées ici, à l'identique, depuis js/. Ne modifiez jamais extension/lib/ à la main : modifiez js/ puis relancez
//   node scripts/extension/sync.js           (écrit les copies)
//   node scripts/extension/sync.js --check   (code de sortie 1 si une copie est périmée ; utilisé par tests/extension.test.js)
//
// - lib/parse.js : copie intégrale de js/parse.js (lecture du texte d'une annonce).
// - lib/site.js  : déclarations de premier niveau extraites par leur nom (valeur verte de la commune, ajustement DPE, verdict).
//   Une déclaration s'étend de sa première ligne à la ligne qui précède la prochaine ligne non vide commençant en colonne 0 par
//   autre chose que « } », « ) » ou « ] » (convention de style du dépôt : le corps est indenté).
// - lib/dvf.js   : même principe, extraits de js/market.js (sections cadastrales, ventes DVF), chargés par l'arrière-plan seulement.
"use strict";
const fs = require("node:fs");
const path = require("node:path");

const RACINE = path.join(__dirname, "..", "..");
const LIB = path.join(RACINE, "extension", "lib");

// Fichier source → noms des déclarations de premier niveau à recopier, dans l'ordre.
const EXTRAITS = [
  ["js/valeurverte.js", ["VV_MIN_N"]],
  ["js/estimer.js", ["EST_VV_MIN", "EST_GROUPES", "EST_Z95", "estGroupeEtiq", "estNb", "estGroupesDe", "estGroupesCommune", "estPct",
    "estFacteurInclus", "estErreurType", "estAjustementDpe", "estAppliquerAjustement"]],
  ["js/verdict.js", ["VD_M2_MIN", "vdEur", "vdPct", "verdictCalcul"]],
];
// lib/dvf.js (arrière-plan seulement) : sections cadastrales autour d'un point et ventes DVF d'un seul logement (js/market.js),
// pour l'écart annonce / vente DVF (core/dvf.js).
const EXTRAITS_DVF = [
  ["js/market.js", ["bboxCadastre", "geomBbox", "distToBbox", "sectionsFromFeatures", "DVF_ABSENT", "dvfIndisponible", "dv", "dn", "toSales", "carrezOf"]],
];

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

// Contenu attendu de chaque copie : { "parse.js": texte, "site.js": texte, "dvf.js": texte }.
function copiesAttendues() {
  const lire = f => fs.readFileSync(path.join(RACINE, f), "utf8").replace(/\r\n/g, "\n");
  const out = {};
  out["parse.js"] = ENTETE("js/parse.js") + lire("js/parse.js");
  let site = `// FICHIER GÉNÉRÉ par scripts/extension/sync.js : ne pas modifier à la main.\n`
    + `// Fonctions pures du site DPE Finder recopiées à l'identique (valeur verte de la commune, ajustement selon l'étiquette DPE, verdict).\n`;
  const noms = [];
  for (const [f, liste] of EXTRAITS) {
    const src = lire(f);
    site += `\n// ---- ${f}\n`;
    for (const nom of liste) { site += extraireDeclaration(src, nom, f) + "\n"; noms.push(nom); }
  }
  site += `\nif (typeof module !== "undefined") module.exports = { ${noms.join(", ")} };\n`;
  out["site.js"] = site;
  let dvf = `// FICHIER GÉNÉRÉ par scripts/extension/sync.js : ne pas modifier à la main.\n`
    + `// Fonctions pures du site DPE Finder recopiées à l'identique (sections cadastrales autour d'un point, ventes DVF d'un seul logement).\n`;
  const nomsDvf = [];
  for (const [f, liste] of EXTRAITS_DVF) {
    const src = lire(f);
    dvf += `\n// ---- ${f}\n`;
    for (const nom of liste) { dvf += extraireDeclaration(src, nom, f) + "\n"; nomsDvf.push(nom); }
  }
  dvf += `\nif (typeof module !== "undefined") module.exports = { ${nomsDvf.join(", ")} };\n`;
  out["dvf.js"] = dvf;
  return out;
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

module.exports = { extraireDeclaration, copiesAttendues, copiesPerimees, EXTRAITS, EXTRAITS_DVF };
