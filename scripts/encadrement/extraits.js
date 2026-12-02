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
// Garde-fous (échec explicite, code 4) : en-têtes des CSV différents de ceux attendus, GeoJSON sans les propriétés utiles, nombre de
// territoires hors bornes, territoire d'arrêté inconnu de communes.csv, identifiants inattendus, fichier produit trop gros. Le workflow
// fait alors échouer l'exécution mensuelle (schedule) ; sur un push, il publie le site SANS extraits avec une annotation ::error::
// (un correctif du site n'est pas bloqué par un tiers, et le navigateur se replie sur la source).
// Code 3 : source injoignable (réseau, HTTP, corps interrompu) — site publié sans extraits. Code 1 : autre erreur (bogue du script).
// Un millésime dont le nombre de lignes diffère de nb_loyers (arretes.csv) n'est pas précalculé (le navigateur fait la même vérification).
// Zonage sans aucune unité dans zonages.geojson (Grenoble) : listé dans `zonages_absents` du fichier de territoire ; le navigateur le
// tient alors pour vide sans relire zonages.geojson (1,6 Mo) à la source. Des géométries publiées depuis par la source sont prises
// en compte à la génération suivante (mensuelle, ou à chaque publication du site), comme toute correction de valeurs.
// Date de référence (choix des millésimes) : jour civil à Paris (Europe/Paris), indépendant du fuseau du poste ; genere_le en UTC.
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

// Même lecture qu'encNum (js/encadrement.js, non exportée) : virgule décimale tolérée, null si illisible.
const nombre = v => { if (v == null || v === "") return null; const x = Number(String(v).replace(",", ".")); return Number.isFinite(x) ? x : null; };
const empreinte = s => crypto.createHash("sha256").update(s).digest("hex").slice(0, 12);
// Jour civil à Paris (AAAA-MM-JJ) d'un instant, quel que soit le fuseau du poste (runner en UTC, poste de développement…).
const FORMAT_PARIS = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Paris", year: "numeric", month: "2-digit", day: "2-digit" });
function jourParis(instant = new Date()) {
  const p = Object.fromEntries(FORMAT_PARIS.formatToParts(instant).map(x => [x.type, x.value]));
  return `${p.year}-${p.month}-${p.day}`;
}
// Date de référence : chaîne AAAA-MM-JJ telle quelle, instant (Date) ramené au jour civil à Paris ; autre valeur → erreur (pas de
// repli silencieux sur l'horloge du poste).
function jourReference(date) {
  if (date instanceof Date && Number.isFinite(date.getTime())) return jourParis(date);
  const m = typeof date === "string" ? date.match(/^(\d{4})-(\d{2})-(\d{2})$/) : null;
  if (m) { // jour qui existe (2026-02-31 refusé)
    const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
    if (d.getUTCFullYear() === +m[1] && d.getUTCMonth() === +m[2] - 1 && d.getUTCDate() === +m[3]) return date;
  }
  throw new Error(`date de référence invalide : ${date} (attendu AAAA-MM-JJ)`);
}

// Construction (pure) des extraits. textes : { "communes.csv", "arretes.csv", "loyers-reference.csv", "zonages.geojson" } (texte brut).
// date : AAAA-MM-JJ ou instant (jour civil à Paris). → { index, fichiers: { "<territoire>.json": texte } }.
function construire(textes, { date = new Date(), genereLe = new Date().toISOString(), limites = LIMITES } = {}) {
  date = jourReference(date);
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
  const index = { format: FORMAT, genere_le: genereLe, date_reference: date, source: PAGE_SOURCE, attribution: E.ENC_ATTRIBUTION,
    licence: "ODbL-1.0", licence_url: "https://opendatacommons.org/licenses/odbl/1-0/", notice: "NOTICE.txt", territoires: {} };
  const fichiers = {};
  let total = 0;
  for (const t of territoires) {
    if (!/^[a-z0-9-]+$/.test(t)) throw new GardeFou(`identifiant de territoire inattendu : ${t}`);
    const retenus = arretesRetenus(arretes, t, date);
    // Pas de date de génération dans le fichier de territoire : son empreinte (?v=) ne change que si les données changent.
    const doc = { format: FORMAT, territoire: t, territoire_nom: retenus[0] ? retenus[0].territoire_nom : "", source: PAGE_SOURCE,
      attribution: E.ENC_ATTRIBUTION, licence: "ODbL-1.0", notice: "NOTICE.txt", colonnes: E.ENC_COLS, loyers: {}, zonages: {} };
    const millesimes = [];
    for (const a of retenus) {
      const m = String(a.millesime);
      if (!/^\d{4}$/.test(m)) throw new GardeFou(`${t} : millésime inattendu (${m})`);
      if (a.zonage && !/^[a-z0-9-]+$/.test(a.zonage)) throw new GardeFou(`${t} : identifiant de zonage inattendu (${a.zonage})`);
      const lignes = E.encFiltrerLoyers(loyers, t, m);
      if (!lignes.length) continue; // millésime annoncé mais loyers pas encore publiés : le navigateur interrogera la source
      // Le navigateur n'utilise l'extrait que si son nombre de lignes égale nb_loyers de arretes.csv (lu en direct) : un extrait
      // incohérent dès la génération serait toujours ignoré, inutile de le publier.
      if (nombre(a.nb_loyers) !== lignes.length) { // même comparaison numérique que le navigateur (encExtraitLoyers)
        console.warn(`::warning::${t} ${m} : ${lignes.length} lignes de loyers pour nb_loyers=${a.nb_loyers} : millésime non précalculé`);
        continue;
      }
      doc.loyers[m] = lignes.map(r => E.ENC_COLS.map(k => r[k]));
      millesimes.push(m);
      if (a.zonage && !Object.hasOwn(doc.zonages, a.zonage)) doc.zonages[a.zonage] = E.encFiltrerZonage(geo, t, a.zonage);
    }
    if (!millesimes.length) continue;
    // Zonages sans unité à la source : déclarés comme tels (le navigateur ne relit pas zonages.geojson pour les trouver vides).
    const absents = Object.keys(doc.zonages).filter(z => !doc.zonages[z].length).sort();
    if (absents.length) doc.zonages_absents = absents;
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
- millésimes retenus : l'arrêté applicable au ${index.date_reference} (jour civil à Paris) et ceux qui ne sont pas terminés ;
- zonage sans aucune unité dans zonages.geojson : liste vide, déclarée dans « zonages_absents ».
Code de la transformation : scripts/encadrement/extraits.js du dépôt https://github.com/scarlaty/dpe-finder
(fonctions encFiltrerLoyers et encFiltrerZonage de js/encadrement.js).

Généré le ${index.genere_le} (UTC). Fichiers : index.json (liste), <territoire>.json (extrait par territoire).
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
  try { return await r.text(); } // coupure ou délai pendant la lecture du corps : source injoignable aussi
  catch (e) { throw new SourceInjoignable(`${nom} : ${e.message}`); }
}

async function principal(argv) {
  const sortie = argv[0];
  if (!sortie) throw new Error("usage : node scripts/encadrement/extraits.js <sortie> [--source <dossier>] [--date AAAA-MM-JJ]");
  // Option présente sans valeur (fin de ligne ou option suivante) : erreur, pas de valeur par défaut silencieuse.
  const opt = k => {
    const i = argv.indexOf(k);
    if (i <= 0) return null;
    const v = argv[i + 1];
    if (v == null || v === "" || v.startsWith("--")) throw new Error(`${k} sans valeur`);
    return v;
  };
  const dossier = opt("--source"), d = opt("--date"), date = d == null ? jourParis(new Date()) : jourReference(d);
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
    process.exit(e instanceof GardeFou ? 4 : 1);
  });
}

module.exports = { ENTETES, LIMITES, FORMAT, jourParis, verifierEntete, verifierZonages, arretesRetenus, construire, notice, ecrire, principal, GardeFou, SourceInjoignable };
