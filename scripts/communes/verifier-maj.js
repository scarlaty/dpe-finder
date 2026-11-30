#!/usr/bin/env node
// Les fichiers geo-dvf ont-ils changé depuis la dernière archive ? Compare leur signature (ETag / date / taille) à `source` de meta.json.
// Usage : node scripts/communes/verifier-maj.js [meta.json précédent]   → écrit changed=true|false dans $GITHUB_OUTPUT (et sur la sortie standard)
// Échoue (code 1) si les sources sont injoignables : un contrôle impossible ne doit pas passer pour « rien de neuf ».
"use strict";
const fs = require("node:fs");
const { reseau } = require("./build.js");
const { memeSource } = require("./source.js");

async function verifier(fichierMeta) {
  let prev = null;
  try { prev = JSON.parse(fs.readFileSync(fichierMeta, "utf8")); } catch { /* pas d'archive précédente */ }
  const annees = await reseau.anneesDvf(null);
  const sig = await reseau.signatureDvf(annees);
  const changed = !(prev && memeSource(prev.source, sig));
  return { changed, raison: !prev ? "pas de meta précédent" : !prev.source ? "meta sans signature" : changed ? "fichiers geo-dvf modifiés" : "inchangé" };
}

if (require.main === module) {
  verifier(process.argv[2]).then(r => {
    console.log(`changed=${r.changed} (${r.raison})`);
    if (process.env.GITHUB_OUTPUT) fs.appendFileSync(process.env.GITHUB_OUTPUT, `changed=${r.changed}\n`);
  }, e => { console.error(e); process.exit(1); });
}
module.exports = { verifier };
