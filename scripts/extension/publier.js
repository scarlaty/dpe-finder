#!/usr/bin/env node
// Téléchargements de l'extension publiés avec le site (étape du workflow .github/workflows/publier-site.yml) :
//   node scripts/extension/pack.js && node scripts/extension/publier.js _site
// Copie dist/extension-<navigateur>.zip dans <site>/telechargements/ sous deux noms :
//   dpe-finder-extension-<navigateur>-<version>.zip (version du manifeste) et dpe-finder-extension-<navigateur>.zip (lien permanent).
// Le paquet Chrome sert aussi à Edge (même moteur Chromium, même manifeste MV3 avec service worker) : pas de variante Edge.
// Vérifie que extension.html annonce la version du manifeste et que ses liens de téléchargement la visent, et y inscrit la date de génération des paquets.
// Code de sortie 1 (le workflow échoue) si un paquet manque, si la version est invalide ou si la page n'est pas à jour.
"use strict";
const fs = require("node:fs");
const path = require("node:path");

const RACINE = path.join(__dirname, "..", "..");
const NAVIGATEURS = ["chrome", "firefox"];
const DOSSIER = "telechargements";
const MOIS = ["janvier", "février", "mars", "avril", "mai", "juin", "juillet", "août", "septembre", "octobre", "novembre", "décembre"];

// Noms publiés pour une version : { chrome: { versionne, stable }, firefox: {...} } (chemins relatifs au site).
function nomsPaquets(version) {
  const out = {};
  for (const nav of NAVIGATEURS) out[nav] = {
    versionne: `${DOSSIER}/dpe-finder-extension-${nav}-${version}.zip`,
    stable: `${DOSSIER}/dpe-finder-extension-${nav}.zip`,
  };
  return out;
}

// Version lue dans la page : élément marqué data-version-extension (texte = version).
function versionDeLaPage(html) {
  const m = /data-version-extension[^>]*>([^<]*)</.exec(html);
  return m ? m[1].trim() : null;
}

// Liens de téléchargement de la page (href commençant par telechargements/).
function liensTelechargement(html) {
  return [...html.matchAll(/\shref="(telechargements\/[^"]*)"/g)].map(m => m[1]);
}

function dateFr(d) {
  const j = d.getUTCDate();
  return `${j === 1 ? "1er" : j} ${MOIS[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
}

// Remplace le contenu de l'élément <time data-date-paquets> par la date donnée. Erreur si l'élément manque.
function inscrireDate(html, d) {
  const iso = d.toISOString().slice(0, 10);
  const re = /<time data-date-paquets[^>]*>[^<]*<\/time>/;
  if (!re.test(html)) throw new Error("extension.html : élément <time data-date-paquets> introuvable");
  return html.replace(re, `<time data-date-paquets datetime="${iso}">${dateFr(d)}</time>`);
}

function publier(site, { dist = path.join(RACINE, "dist"), manifeste = path.join(RACINE, "extension", "manifest.json"), date = new Date() } = {}) {
  const version = JSON.parse(fs.readFileSync(manifeste, "utf8")).version;
  if (!/^\d+(\.\d+){0,3}$/.test(String(version))) throw new Error(`version du manifeste invalide : ${version}`);
  const page = path.join(site, "extension.html");
  if (!fs.existsSync(page)) throw new Error(`${page} absent : la page de téléchargement doit être publiée avec le site`);
  let html = fs.readFileSync(page, "utf8");
  const vPage = versionDeLaPage(html);
  if (vPage !== version) throw new Error(`extension.html annonce la version ${vPage}, le manifeste ${version} : mettez la page à jour`);
  const noms = nomsPaquets(version);
  const connus = new Set(Object.values(noms).flatMap(n => [n.versionne, n.stable]));
  const liens = liensTelechargement(html);
  const inconnus = liens.filter(l => !connus.has(l));
  if (!liens.length || inconnus.length) throw new Error(`extension.html : liens de téléchargement à mettre à jour pour la version ${version} (${inconnus.join(", ") || "aucun lien"})`);
  fs.mkdirSync(path.join(site, DOSSIER), { recursive: true });
  for (const nav of NAVIGATEURS) {
    const src = path.join(dist, `extension-${nav}.zip`);
    if (!fs.existsSync(src)) throw new Error(`${src} absent : lancez d'abord node scripts/extension/pack.js`);
    const buf = fs.readFileSync(src);
    if (buf.length < 22 || buf.readUInt32LE(0) !== 0x04034b50) throw new Error(`${src} n'est pas une archive ZIP`);
    for (const nom of [noms[nav].versionne, noms[nav].stable]) fs.writeFileSync(path.join(site, nom), buf);
    console.log(`${noms[nav].versionne} (+ ${path.basename(noms[nav].stable)}) : ${(buf.length / 1024).toFixed(1)} Ko`);
  }
  html = inscrireDate(html, date);
  fs.writeFileSync(page, html);
  return { version, noms };
}

if (require.main === module) {
  const site = process.argv[2];
  if (!site) { console.error("usage : node scripts/extension/publier.js <dossier du site>"); process.exit(1); }
  try { publier(path.resolve(site)); }
  catch (e) { console.error(`::error::${e.message}`); process.exit(1); }
}

module.exports = { nomsPaquets, versionDeLaPage, liensTelechargement, inscrireDate, dateFr, publier, NAVIGATEURS };
