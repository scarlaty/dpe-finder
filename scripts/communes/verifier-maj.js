#!/usr/bin/env node
// Les fichiers geo-dvf ont-ils changé depuis la dernière archive ? Compare leur signature (ETag / date / taille) à `source` de meta.json.
// Usage : node scripts/communes/verifier-maj.js [meta.json précédent]   → écrit changed=true|false dans $GITHUB_OUTPUT (et sur la sortie standard)
// Reconstruit aussi tout si la version du format (meta.json, champ v) diffère de FORMAT_VERSION (scripts/communes/agregats.js) :
// un champ ajouté au format doit être publié sans attendre la prochaine mise à jour de geo-dvf.
// Échoue (code 1) si les sources sont injoignables : un contrôle impossible ne doit pas passer pour « rien de neuf ».
"use strict";
const fs = require("node:fs");
const { reseau } = require("./build.js");
const { memeSource } = require("./source.js");
const { FORMAT_VERSION } = require("./agregats.js");

// Décision (pure) : prev = meta.json précédent ou null ; sig = signature actuelle des fichiers geo-dvf (null : non consultée).
function decider(prev, sig, version = FORMAT_VERSION) {
  if (!prev) return { changed: true, raison: "pas de meta précédent" };
  if (prev.v !== version) return { changed: true, raison: `format des données modifié (v${prev.v ?? "?"} → v${version})` };
  if (!prev.source) return { changed: true, raison: "meta sans signature" };
  const changed = !memeSource(prev.source, sig);
  return { changed, raison: changed ? "fichiers geo-dvf modifiés" : "inchangé" };
}

async function verifier(fichierMeta) {
  let prev = null;
  try { prev = JSON.parse(fs.readFileSync(fichierMeta, "utf8")); } catch { /* pas d'archive précédente */ }
  const annees = await reseau.anneesDvf(null);
  const sig = await reseau.signatureDvf(annees);
  return decider(prev, sig);
}

if (require.main === module) {
  verifier(process.argv[2]).then(r => {
    console.log(`changed=${r.changed} (${r.raison})`);
    if (process.env.GITHUB_OUTPUT) fs.appendFileSync(process.env.GITHUB_OUTPUT, `changed=${r.changed}\n`);
  }, e => { console.error(e); process.exit(1); });
}
module.exports = { verifier, decider };
