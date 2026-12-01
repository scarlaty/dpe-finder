#!/usr/bin/env node
// Fusionne les parties produites par la matrice du workflow : <parties>/<n>/communes/<dep>/*.json → <out>/<dep>/*.json + meta.json.
// Un département apporté par une partie remplace entièrement celui déjà présent dans <out> (les parties sont lues dans l'ordre alphabétique :
// pour une mise à jour partielle, « ancien » avant « nouveau »).
// Usage : node scripts/communes/fusion.js <dossier des parties extraites> <out>
"use strict";
const fs = require("node:fs");
const path = require("node:path");
const { ecrireMeta } = require("./build.js");

function fusion(parties, out) {
  fs.mkdirSync(out, { recursive: true });
  const periodes = [];
  let genere = new Date().toISOString().slice(0, 10), source = null, sansIris = false;
  for (const p of fs.readdirSync(parties).sort()) {
    const dir = path.join(parties, p, "communes");
    if (!fs.existsSync(dir)) { console.warn("partie sans dossier communes : " + p); continue; }
    try {
      const m = JSON.parse(fs.readFileSync(path.join(dir, "meta.json"), "utf8"));
      if (m.periode) periodes.push(m.periode);
      if (m.genere) genere = m.genere;
      if (m.source && !source) source = m.source;
      if (m.sansIris) sansIris = true; // une partie produite sans IRIS marque tout l'ensemble (publication refusée par garde.js)
    } catch { console.warn("partie sans meta.json lisible : " + p); }
    for (const d of fs.readdirSync(dir, { withFileTypes: true })) {
      if (!d.isDirectory()) continue;
      const cible = path.join(out, d.name);
      fs.rmSync(cible, { recursive: true, force: true }); // remplace le département, ne le mélange pas
      fs.cpSync(path.join(dir, d.name), cible, { recursive: true });
    }
  }
  return ecrireMeta(out, genere, periodes, source, { sansIris });
}

if (require.main === module) {
  const [parties, out] = process.argv.slice(2);
  if (!parties || !out) { console.error("usage : fusion.js <parties> <out>"); process.exit(2); }
  const r = fusion(parties, out);
  console.log(`${r.communes} communes dans ${r.departements} départements`);
  if (!r.communes) process.exit(1);
}
module.exports = { fusion };
