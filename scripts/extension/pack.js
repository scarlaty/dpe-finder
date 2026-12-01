#!/usr/bin/env node
// Paquets de l'extension : dist/extension-chrome.zip et dist/extension-firefox.zip (dossier ignoré par git).
//   node scripts/extension/pack.js
// Aucune dépendance : archive ZIP écrite à la main (méthode « deflate » de zlib, CRC-32), un manifeste par navigateur :
//  - Chrome : sans background.scripts ni browser_specific_settings (clés inconnues de Chrome : avertissements) ;
//  - Firefox : sans background.service_worker (Firefox utilise background.scripts).
// Vérifie d'abord que extension/lib/ est à jour (scripts/extension/sync.js). Pour une vérification AMO : `npx web-ext lint -s extension`.
"use strict";
const fs = require("node:fs");
const path = require("node:path");
const zlib = require("node:zlib");
const { copiesPerimees } = require("./sync.js");

const RACINE = path.join(__dirname, "..", "..");
const EXT = path.join(RACINE, "extension");
const DIST = path.join(RACINE, "dist");
const EXCLUS = /(^|\/)(README\.md|PRIVACY\.md|STORE\.md|\.DS_Store|Thumbs\.db)$/;

const TABLE = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
function crc32(buf) { let c = 0xffffffff; for (let i = 0; i < buf.length; i++) c = TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; }

// Date et heure DOS fixes (2026-01-01 00:00) : archives reproductibles.
const DOS_DATE = ((2026 - 1980) << 9) | (1 << 5) | 1, DOS_HEURE = 0;

// fichiers : [{ nom (chemin avec « / »), donnees (Buffer) }] → Buffer de l'archive ZIP.
function zip(fichiers) {
  const locaux = [], centraux = [];
  let decalage = 0;
  for (const { nom, donnees } of fichiers) {
    const n = Buffer.from(nom, "utf8"), comp = zlib.deflateRawSync(donnees, { level: 9 }), crc = crc32(donnees);
    const l = Buffer.alloc(30);
    l.writeUInt32LE(0x04034b50, 0); l.writeUInt16LE(20, 4); l.writeUInt16LE(0x0800, 6); l.writeUInt16LE(8, 8);
    l.writeUInt16LE(DOS_HEURE, 10); l.writeUInt16LE(DOS_DATE, 12); l.writeUInt32LE(crc, 14);
    l.writeUInt32LE(comp.length, 18); l.writeUInt32LE(donnees.length, 22); l.writeUInt16LE(n.length, 26); l.writeUInt16LE(0, 28);
    const c = Buffer.alloc(46);
    c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(20, 4); c.writeUInt16LE(20, 6); c.writeUInt16LE(0x0800, 8); c.writeUInt16LE(8, 10);
    c.writeUInt16LE(DOS_HEURE, 12); c.writeUInt16LE(DOS_DATE, 14); c.writeUInt32LE(crc, 16); c.writeUInt32LE(comp.length, 20);
    c.writeUInt32LE(donnees.length, 24); c.writeUInt16LE(n.length, 28); c.writeUInt32LE(decalage, 42);
    locaux.push(l, n, comp); centraux.push(c, n);
    decalage += 30 + n.length + comp.length;
  }
  const central = Buffer.concat(centraux);
  const fin = Buffer.alloc(22);
  fin.writeUInt32LE(0x06054b50, 0); fin.writeUInt16LE(fichiers.length, 8); fin.writeUInt16LE(fichiers.length, 10);
  fin.writeUInt32LE(central.length, 12); fin.writeUInt32LE(decalage, 16);
  return Buffer.concat([...locaux, central, fin]);
}

function lister(dir, base = "") {
  const out = [];
  for (const f of fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    const rel = base ? `${base}/${f.name}` : f.name;
    if (f.isDirectory()) out.push(...lister(path.join(dir, f.name), rel));
    else if (!EXCLUS.test(rel)) out.push(rel);
  }
  return out;
}

// Manifeste adapté au navigateur cible ("chrome" | "firefox").
function manifestePour(cible, m) {
  const x = JSON.parse(JSON.stringify(m));
  if (cible === "chrome") { delete x.background.scripts; delete x.browser_specific_settings; }
  else delete x.background.service_worker;
  return x;
}

function paquets() {
  const fichiers = lister(EXT);
  const manifeste = JSON.parse(fs.readFileSync(path.join(EXT, "manifest.json"), "utf8"));
  const out = {};
  for (const cible of ["chrome", "firefox"]) {
    out[cible] = zip(fichiers.map(nom => ({ nom, donnees: nom === "manifest.json"
      ? Buffer.from(JSON.stringify(manifestePour(cible, manifeste), null, 2) + "\n")
      : fs.readFileSync(path.join(EXT, ...nom.split("/"))) })));
  }
  return { fichiers, out };
}

if (require.main === module) {
  const p = copiesPerimees();
  if (p.length) { console.error(`extension/lib/ périmé (${p.join(", ")}) : lancez d'abord node scripts/extension/sync.js`); process.exit(1); }
  const { fichiers, out } = paquets();
  fs.mkdirSync(DIST, { recursive: true });
  for (const [cible, buf] of Object.entries(out)) {
    const f = path.join(DIST, `extension-${cible}.zip`);
    fs.writeFileSync(f, buf);
    console.log(`${path.relative(RACINE, f)} : ${fichiers.length} fichiers, ${(buf.length / 1024).toFixed(1)} Ko`);
  }
}

module.exports = { zip, crc32, manifestePour, lister, paquets };
