#!/usr/bin/env node
// Empreintes de version (cache-busting) du site publié (recommandation A8, étape de .github/workflows/publier-site.yml) :
//   node scripts/site/empreintes.js _site
// GitHub Pages sert les fichiers avec « Cache-Control: max-age=600 » : après une publication, un navigateur peut garder pendant
// 10 minutes d'anciens js/*.js ou css/*.css avec un index.html neuf (scripts globaux incohérents entre eux). Chaque référence locale
// src="js/….js" / href="css/….css" des pages HTML à la racine du site reçoit « ?v=<empreinte du contenu> » (SHA-256, 10 caractères
// hexadécimaux) : un fichier modifié change d'URL, un fichier inchangé garde la sienne (et reste en cache).
// Limite : Pages ignore la requête ; un index.html ANCIEN encore en cache (10 min) qui demande ?v=ancien reçoit le contenu NOUVEAU
// (déjà le cas sans empreintes). Seul le cas « index.html neuf + js/css anciens en cache » est supprimé.
// Seuls les fichiers du dossier donné sont réécrits (jamais le dépôt). Les références externes (cdnjs, avec SRI), la CSP et l'ordre
// des balises ne changent pas. Une référence vers un fichier absent est une erreur (code de sortie 1).
"use strict";
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");

// Attribut src/href d'une balise vers js/… ou css/… (chemin relatif, sans requête ni ancre déjà présente).
const RE_REF = /(\s(?:src|href)=")((?:js|css)\/[A-Za-z0-9._\/-]+\.(?:js|css))(")/g;

const empreinte = buf => crypto.createHash("sha256").update(buf).digest("hex").slice(0, 10);

// Réécrit une page. lire(chemin relatif) → Buffer du fichier ou null s'il est absent. → { html, refs: [chemin], absents: [chemin] }.
function versionner(html, lire) {
  const refs = [], absents = [];
  const out = html.replace(RE_REF, (tout, a, ref, b) => {
    const buf = lire(ref);
    if (!buf) { absents.push(ref); return tout; }
    refs.push(ref);
    return `${a}${ref}?v=${empreinte(buf)}${b}`;
  });
  return { html: out, refs, absents };
}

// Toutes les pages *.html à la racine du site. → [{ page, refs }] ; erreur si une référence vise un fichier absent.
function versionnerSite(site) {
  const racine = path.resolve(site);
  const lire = ref => {
    const f = path.join(racine, ref);
    if (!f.startsWith(racine + path.sep) || !fs.existsSync(f) || !fs.statSync(f).isFile()) return null;
    return fs.readFileSync(f);
  };
  const res = [];
  for (const page of fs.readdirSync(racine).filter(f => f.endsWith(".html")).sort()) {
    const f = path.join(racine, page);
    const { html, refs, absents } = versionner(fs.readFileSync(f, "utf8"), lire);
    if (absents.length) throw new Error(`${page} : fichiers référencés absents du site (${absents.join(", ")})`);
    if (refs.length) fs.writeFileSync(f, html);
    res.push({ page, refs });
  }
  return res;
}

if (require.main === module) {
  const site = process.argv[2];
  if (!site) { console.error("usage : node scripts/site/empreintes.js <dossier du site>"); process.exit(1); }
  try {
    const res = versionnerSite(site);
    for (const { page, refs } of res) console.log(`${page} : ${refs.length} référence(s) versionnée(s)`);
    // Contrôle final (idempotent : un second passage trouve des références déjà versionnées)
    const idx = path.join(path.resolve(site), "index.html");
    if (!fs.existsSync(idx) || !/\s(?:src|href)="(?:js|css)\/[^"?]+\?v=[0-9a-f]{10}"/.test(fs.readFileSync(idx, "utf8")))
      throw new Error("index.html : aucune référence js/ ou css/ versionnée");
  } catch (e) { console.error(`::error::empreintes : ${e.message}`); process.exit(1); }
}

module.exports = { versionner, versionnerSite, empreinte, RE_REF };
