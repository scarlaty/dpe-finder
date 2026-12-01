#!/usr/bin/env node
// Extraits d'encadrement des loyers publiés avec le site (recommandation A8, étape de .github/workflows/publier-site.yml) :
//   node scripts/encadrement/extraits.js <dossier de sortie> [--source <dossier local>] [--date AAAA-MM-JJ]
// Sans --source, les fichiers sont téléchargés chez Loyer Conforme (https://loyerconforme.com/open-data/encadrement-des-loyers).
//
// Le navigateur n'a plus à télécharger loyers-reference.csv (6 Mo) ni zonages.geojson (1,6 Mo) : pour chaque territoire, un fichier
// <territoire>.json réunit les lignes de loyers (colonnes ENC_COLS de js/encadrement.js) des millésimes utiles et les unités des
// zonages correspondants, filtrées par les MÊMES fonctions que le navigateur (encFiltrerLoyers, encFiltrerZonage). index.json liste
// les territoires, leurs millésimes et une empreinte de contenu (paramètre ?v= des requêtes). NOTICE.txt : licence ODbL.
// Millésimes retenus : celui que le navigateur choisirait aujourd'hui (encArrete : actif, sinon dernier échu, sinon à venir) et tous ceux
// qui ne sont pas terminés (en vigueur ou à venir), pour couvrir le changement d'arrêté entre deux publications. Un millésime absent de
// l'extrait (ou sans loyers) est lu à la source par le navigateur (repli de js/encadrement.js).
//
// Garde-fous (échec explicite, code 1) : en-têtes des CSV différents de ceux attendus, GeoJSON sans les propriétés utiles, nombre de
// territoires hors bornes, territoire d'arrêté inconnu de communes.csv, fichier produit trop gros.
// Code 3 : source injoignable (réseau, HTTP) — le workflow publie alors le site sans extraits (le navigateur lit la source).
"use strict";
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const E = require("../../js/encadrement.js");

const SOURCE = "https://loyerconforme.com/open-data/encadrement-des-loyers/";
const PAGE_SOURCE = "https://loyerconforme.com/open-data/encadrement-des-loyers";
const FORMAT = 1;
// En-têtes attendus (ordre compris) : toute évolution de la source doit être relue avant de republier un extrait.
const ENTETES = {
  "communes.csv": "code_insee,nom,type,commune_parente,departement,departement_nom,epci,epci_nom,territoire,territoire_nom,date_entree_vigueur,perimetre,zones",
  "arretes.csv": "territoire,territoire_nom,millesime,date_debut,date_fin,arrete_date,arrete_numero,source_url,source_precision,zonage,nb_zones,types_logement,epoques_construction,nb_loyers",
  "loyers-reference.csv": "territoire,territoire_nom,millesime,date_debut,date_fin,zonage,zone,zone_nom,quartier_code,quartier_nom,type_logement,nombre_pieces,nombre_pieces_libelle,epoque_construction,annee_construction_min,annee_construction_max,meuble,loyer_reference,loyer_reference_majore,loyer_reference_minore,arrete_date,arrete_numero,source_url",
};
const PROPRIETES_ZONAGE = ["territoire", "zonage", "zone", "unite", "unite_code", "unite_nom"];
const LIMITES = { territoiresMin: 3, territoiresMax: 40, octetsParFichier: 2.5 * 1024 * 1024, octetsTotal: 10 * 1024 * 1024 };

class GardeFou extends Error {}
class SourceInjoignable extends Error {}

const premiereLigne = t => String(t || "").replace(/^﻿/, "").split(/\r?\n/, 1)[0].trim();
// En-tête d'un CSV identique à celui attendu, sinon erreur explicite (colonnes ajoutées, retirées, renommées ou déplacées).
function verifierEntete(nom, texte) {
  const vu = premiereLigne(texte), attendu = ENTETES[nom];
  if (vu !== attendu) throw new GardeFou(`${nom} : en-tête modifié à la source.\n  attendu : ${attendu}\n  reçu    : ${vu.slice(0, 600)}`);
}
function verifierZonages(g) {
  if (!g || g.type !== "FeatureCollection" || !Array.isArray(g.features) || !g.features.length) throw new GardeFou("zonages.geojson : FeatureCollection vide ou invalide");
  for (const f of g.features) {
    const p = f && f.properties;
    const manque = PROPRIETES_ZONAGE.filter(k => !p || !(k in p));
    if (manque.length) throw new GardeFou(`zonages.geojson : propriétés manquantes (${manque.join(", ")})`);
    if (!f.geometry || !/^(Multi)?Polygon$/.test(f.geometry.type)) throw new GardeFou(`zonages.geojson : géométrie inattendue (${f.geometry && f.geometry.type})`);
  }
}

// Arrêtés retenus pour un territoire à une date : celui que choisirait le navigateur, puis ceux qui ne sont pas terminés.
function arretesRetenus(arretes, territoire, date) {
  const d = E.encIso(date);
  const sel = E.encArrete(arretes, territoire, d);
  const out = [];
  const ajouter = a => { if (a && !out.some(x => String(x.millesime) === String(a.millesime))) out.push(a); };
  if (sel) ajouter(sel.arrete);
  for (const a of arretes) if (a.territoire === territoire && a.date_debut && (!a.date_fin || a.date_fin >= d)) ajouter(a);
  return out.sort((a, b) => String(a.millesime).localeCompare(String(b.millesime)));
}

const empreinte = s => crypto.createHash("sha256").update(s).digest("hex").slice(0, 12);

// Construction (pure) des extraits. textes : { "communes.csv", "arretes.csv", "loyers-reference.csv", "zonages.geojson" } (texte brut).
// → { index, fichiers: { "<territoire>.json": texte } }.
function construire(textes, { date = new Date(), genereLe = new Date().toISOString(), limites = LIMITES } = {}) {
  for (const nom of Object.keys(ENTETES)) verifierEntete(nom, textes[nom]);
  const communes = E.encParseCsv(textes["communes.csv"]);
  const arretes = E.encParseCsv(textes["arretes.csv"]);
  const loyers = E.encParseCsv(textes["loyers-reference.csv"]);
  let geo;
  try { geo = JSON.parse(textes["zonages.geojson"]); } catch (e) { throw new GardeFou("zonages.geojson illisible : " + e.message); }
  verifierZonages(geo);
  const territoires = [...new Set(arretes.map(a => a.territoire).filter(Boolean))].sort();
  if (territoires.length < limites.territoiresMin || territoires.length > limites.territoiresMax)
    throw new GardeFou(`arretes.csv : ${territoires.length} territoires (attendu entre ${limites.territoiresMin} et ${limites.territoiresMax})`);
  const connus = new Set(communes.map(c => c.territoire));
  const inconnus = territoires.filter(t => !connus.has(t));
  if (inconnus.length) throw new GardeFou(`arretes.csv : territoires absents de communes.csv (${inconnus.join(", ")})`);
  const index = { format: FORMAT, genere_le: genereLe, date_reference: E.encIso(date), source: PAGE_SOURCE, attribution: E.ENC_ATTRIBUTION,
    licence: "ODbL-1.0", licence_url: "https://opendatacommons.org/licenses/odbl/1-0/", notice: "NOTICE.txt", territoires: {} };
  const fichiers = {};
  let total = 0;
  for (const t of territoires) {
    if (!/^[a-z0-9-]+$/.test(t)) throw new GardeFou(`identifiant de territoire inattendu : ${t}`);
    const retenus = arretesRetenus(arretes, t, date);
    const doc = { format: FORMAT, territoire: t, territoire_nom: retenus[0] ? retenus[0].territoire_nom : "", genere_le: genereLe, source: PAGE_SOURCE,
      attribution: E.ENC_ATTRIBUTION, licence: "ODbL-1.0", notice: "NOTICE.txt", colonnes: E.ENC_COLS, loyers: {}, zonages: {} };
    const millesimes = [];
    for (const a of retenus) {
      const lignes = E.encFiltrerLoyers(loyers, t, a.millesime);
      if (!lignes.length) continue; // millésime annoncé mais loyers pas encore publiés : le navigateur interrogera la source
      doc.loyers[a.millesime] = lignes.map(r => E.ENC_COLS.map(k => r[k]));
      millesimes.push(String(a.millesime));
      if (a.zonage && !(a.zonage in doc.zonages)) doc.zonages[a.zonage] = E.encFiltrerZonage(geo, t, a.zonage);
    }
    if (!millesimes.length) continue;
    const texte = JSON.stringify(doc);
    const octets = Buffer.byteLength(texte);
    if (octets > limites.octetsParFichier) throw new GardeFou(`${t}.json : ${(octets / 1048576).toFixed(2)} Mo (limite ${limites.octetsParFichier / 1048576} Mo)`);
    total += octets;
    fichiers[`${t}.json`] = texte;
    index.territoires[t] = { fichier: `${t}.json`, empreinte: empreinte(texte), octets, millesimes,
      zonages: Object.fromEntries(Object.entries(doc.zonages).map(([z, f]) => [z, f.length])) };
  }
  if (total > limites.octetsTotal) throw new GardeFou(`extraits : ${(total / 1048576).toFixed(2)} Mo au total (limite ${limites.octetsTotal / 1048576} Mo)`);
  if (Object.keys(index.territoires).length < limites.territoiresMin) throw new GardeFou(`extraits : ${Object.keys(index.territoires).length} territoires avec des loyers (minimum ${limites.territoiresMin})`);
  return { index, fichiers };
}

function notice(index) {
  return `Extraits « encadrement des loyers » publiés avec DPE Finder
=========================================================

Base de données dérivée de « Encadrement des loyers » de Loyer Conforme
(${PAGE_SOURCE}), elle-même agrégée à partir des arrêtés préfectoraux.

Licence : Open Database License (ODbL) 1.0 — https://opendatacommons.org/licenses/odbl/1-0/
Ces extraits sont mis à disposition sous la même licence (partage à l'identique). Toute réutilisation
doit mentionner : « ${E.ENC_ATTRIBUTION} » (et, pour ces extraits, « extraits DPE Finder »).
Les contenus individuels (valeurs des arrêtés) relèvent de leurs auteurs ; seul l'arrêté préfectoral fait foi.

Transformation appliquée (aucune valeur modifiée) :
- loyers-reference.csv : lignes du territoire et des millésimes retenus, colonnes ${E.ENC_COLS.join(", ")} ;
- zonages.geojson : unités (propriétés et géométries inchangées) des zonages des arrêtés retenus ;
- millésimes retenus : l'arrêté applicable au ${index.date_reference} et ceux qui ne sont pas terminés.
Code de la transformation : scripts/encadrement/extraits.js du dépôt https://github.com/scarlaty/dpe-finder
(fonctions encFiltrerLoyers et encFiltrerZonage de js/encadrement.js).

Généré le ${index.genere_le}. Fichiers : index.json (liste), <territoire>.json (extrait par territoire).
`;
}

function ecrire(sortie, { index, fichiers }) {
  fs.mkdirSync(sortie, { recursive: true });
  for (const [nom, texte] of Object.entries(fichiers)) fs.writeFileSync(path.join(sortie, nom), texte);
  fs.writeFileSync(path.join(sortie, "index.json"), JSON.stringify(index, null, 1));
  fs.writeFileSync(path.join(sortie, "NOTICE.txt"), notice(index));
}

async function telecharger(nom) {
  let r;
  try { r = await fetch(SOURCE + nom, { signal: AbortSignal.timeout(120000) }); }
  catch (e) { throw new SourceInjoignable(`${nom} : ${e.message}`); }
  if (!r.ok) throw new SourceInjoignable(`${nom} : HTTP ${r.status}`);
  return r.text();
}

async function principal(argv) {
  const sortie = argv[0];
  if (!sortie) throw new Error("usage : node scripts/encadrement/extraits.js <sortie> [--source <dossier>] [--date AAAA-MM-JJ]");
  const opt = k => { const i = argv.indexOf(k); return i > 0 ? argv[i + 1] : null; };
  const dossier = opt("--source"), date = opt("--date") || E.encIso(new Date());
  const noms = [...Object.keys(ENTETES), "zonages.geojson"];
  const textes = {};
  for (const n of noms) textes[n] = dossier ? fs.readFileSync(path.join(dossier, n), "utf8") : await telecharger(n);
  const res = construire(textes, { date });
  ecrire(path.resolve(sortie), res);
  const lignes = Object.entries(res.index.territoires).map(([t, e]) => `${t} : ${e.millesimes.join(", ")} (${(e.octets / 1024).toFixed(0)} Ko)`);
  const total = Object.values(res.index.territoires).reduce((s, e) => s + e.octets, 0);
  console.log(`Extraits d'encadrement : ${lignes.length} territoires, ${(total / 1024).toFixed(0)} Ko\n  ${lignes.join("\n  ")}`);
  if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY,
    `### Extraits d'encadrement des loyers\n\n${lignes.length} territoires, ${(total / 1024).toFixed(0)} Ko (Loyer Conforme, ODbL)\n\n${lignes.map(l => "- " + l).join("\n")}\n`);
  return res;
}

if (require.main === module) {
  principal(process.argv.slice(2)).catch(e => {
    if (e instanceof SourceInjoignable) { console.error(`::warning::Loyer Conforme injoignable (${e.message})`); process.exit(3); }
    console.error(`::error::extraits d'encadrement : ${e.message}`);
    process.exit(1);
  });
}

module.exports = { ENTETES, LIMITES, FORMAT, verifierEntete, verifierZonages, arretesRetenus, construire, notice, ecrire, principal, GardeFou, SourceInjoignable };
