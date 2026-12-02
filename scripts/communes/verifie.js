#!/usr/bin/env node
// Date du dernier contrôle réussi des données par commune (champ `verifie` de meta.json, lu par la sonde de fraîcheur js/fraicheur.js).
// `genere` ne change qu'à une reconstruction (fichiers geo-dvf modifiés, environ deux fois par an) ; `verifie` avance à chaque
// contrôle mensuel réussi, même sans reconstruction : le site peut alors signaler un contrôle manqué au bout de 45 jours.
//   node scripts/communes/verifie.js marquer <meta.json> [AAAA-MM-JJ]
//        donnees-communes.yml : job verifier (rien de neuf : meta.json de la release) et job publier (nouvelle archive).
//   node scripts/communes/verifie.js reporter <meta.json du site> <meta.json de la release>
//        publier-site.yml : reporte `verifie` de la release dans le meta.json publié, si les deux décrivent la même génération.
// Aucun accès réseau. reporter ne fait jamais échouer la publication (fichier absent ou illisible : rien n'est changé).
"use strict";
const fs = require("node:fs");

const jourValide = s => {
  const m = typeof s === "string" ? s.match(/^(\d{4})-(\d{2})-(\d{2})$/) : null;
  if (!m) return false;
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  return d.getUTCFullYear() === +m[1] && d.getUTCMonth() === +m[2] - 1 && d.getUTCDate() === +m[3];
};
const aujourdhui = () => new Date().toISOString().slice(0, 10);

// meta + date du contrôle → nouvelle meta (pure). Date invalide : erreur (le workflow doit le voir).
function marquer(meta, date = aujourdhui()) {
  if (!meta || typeof meta !== "object") throw new Error("meta.json illisible");
  if (!jourValide(date)) throw new Error(`date de contrôle invalide : ${date}`);
  return { ...meta, verifie: date };
}

// meta publiée avec le site (archive) + meta de la release → meta à publier (pure). `verifie` n'est reporté que si les deux
// décrivent la même génération (même genere, même version) et si la date est plausible (jour valide, pas avant genere) ;
// sinon la meta du site est rendue inchangée.
function reporter(site, release) {
  if (!site || typeof site !== "object" || !release || typeof release !== "object") return site;
  if (release.genere !== site.genere || release.v !== site.v || !jourValide(release.verifie)) return site;
  if (typeof site.genere === "string" && release.verifie < site.genere.slice(0, 10)) return site;
  if (site.verifie && jourValide(site.verifie) && site.verifie >= release.verifie) return site;
  return { ...site, verifie: release.verifie };
}

const lire = f => { try { return JSON.parse(fs.readFileSync(f, "utf8")); } catch { return null; } };

if (require.main === module) {
  const [cmd, a, b] = process.argv.slice(2);
  if (cmd === "marquer" && a) {
    // Fichier absent ou illisible, date invalide, écriture impossible : message d'une ligne (annotation ::error:: dans Actions)
    // et code 1, sans pile d'exception ; l'étape du workflow échoue.
    try {
      const meta = lire(a);
      if (!meta) throw new Error(`${a} absent ou illisible`);
      const m = marquer(meta, b || aujourdhui());
      fs.writeFileSync(a, JSON.stringify(m));
      console.log(`meta.json : verifie = ${m.verifie} (genere ${m.genere})`);
    } catch (e) {
      console.error(`::error::verifie.js marquer : ${e.message}`);
      process.exitCode = 1;
    }
  } else if (cmd === "reporter" && a && b) {
    const site = lire(a), m = reporter(site, lire(b));
    if (m && site && m !== site) { fs.writeFileSync(a, JSON.stringify(m)); console.log(`meta.json du site : verifie = ${m.verifie}`); }
    else console.log("meta.json du site inchangé (pas de date de contrôle reportable)");
  } else {
    console.error("usage : verifie.js marquer <meta.json> [AAAA-MM-JJ] | reporter <meta du site> <meta de la release>");
    process.exitCode = 2;
  }
}
module.exports = { marquer, reporter, jourValide };
