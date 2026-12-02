#!/usr/bin/env node
// Fusionne les parties produites par la matrice du workflow : <parties>/<n>/communes/<dep>/*.json → <out>/<dep>/*.json + meta.json.
// Un département apporté par une partie remplace entièrement celui déjà présent dans <out> (les parties sont lues dans l'ordre alphabétique :
// pour une mise à jour partielle, « ancien » avant « nouveau »).
// Usage : node scripts/communes/fusion.js <dossier des parties extraites> <out> [--base <partie>]
//
// Signature des sources (`source` de meta.json, comparée par verifier-maj.js au contrôle mensuel) :
//  - sans --base (exécution complète : groupes de la matrice, construits en même temps) : celle de la première partie qui en a une ;
//  - avec --base <partie> (exécution partielle : --base ancien, l'archive précédente) : celle de cette partie, TELLE QUELLE, même
//    absente. Les départements non reconstruits viennent de l'archive précédente : la signature des parties nouvelles ferait croire
//    au contrôle suivant que tout est à jour (geo-dvf modifié entre les deux → départements anciens jamais reconstruits). Archive
//    précédente sans signature (ou meta illisible) : pas de signature, la reconstruction complète aura lieu au contrôle suivant.
"use strict";
const fs = require("node:fs");
const path = require("node:path");
const { ecrireMeta } = require("./build.js");

function fusion(parties, out, { base = null } = {}) {
  const noms = fs.readdirSync(parties).sort();
  if (base != null && !noms.includes(base)) throw new Error(`partie de base absente : ${base}`);
  fs.mkdirSync(out, { recursive: true });
  const periodes = [];
  let genere = new Date().toISOString().slice(0, 10), source = null, sansIris = false;
  for (const p of noms) {
    const dir = path.join(parties, p, "communes");
    if (!fs.existsSync(dir)) { console.warn("partie sans dossier communes : " + p); continue; }
    try {
      const m = JSON.parse(fs.readFileSync(path.join(dir, "meta.json"), "utf8"));
      if (m.periode) periodes.push(m.periode);
      if (m.genere) genere = m.genere;
      if (base == null ? m.source && !source : p === base) source = m.source || null;
      if (m.sansIris) sansIris = true; // une partie produite sans IRIS marque tout l'ensemble (publication refusée par garde.js)
    } catch { console.warn("partie sans meta.json lisible : " + p); }
    for (const d of fs.readdirSync(dir, { withFileTypes: true })) {
      if (!d.isDirectory()) continue;
      const cible = path.join(out, d.name);
      fs.rmSync(cible, { recursive: true, force: true }); // remplace le département, ne le mélange pas
      fs.cpSync(path.join(dir, d.name), cible, { recursive: true });
    }
  }
  // Avec --base, aucune autre signature (pas même celle d'un meta.json déjà présent dans <out>).
  return ecrireMeta(out, genere, periodes, source, { sansIris, sourceImposee: base != null });
}

if (require.main === module) {
  const args = process.argv.slice(2);
  const i = args.indexOf("--base");
  const base = i >= 0 ? args[i + 1] : null;
  const [parties, out] = i >= 0 ? args.filter((_, k) => k !== i && k !== i + 1) : args;
  if (!parties || !out || (i >= 0 && !base)) { console.error("usage : fusion.js <parties> <out> [--base <partie>]"); process.exit(2); }
  let r;
  try { r = fusion(parties, out, { base }); }
  catch (e) { console.error(`::error::fusion : ${e.message}`); process.exit(1); }
  console.log(`${r.communes} communes dans ${r.departements} départements`);
  if (!r.communes) process.exit(1);
}
module.exports = { fusion };
