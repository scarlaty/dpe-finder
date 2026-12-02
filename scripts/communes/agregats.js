// Fonctions pures du pipeline « Données par commune » (lot 5) : parsing CSV / XML, agrégation par commune.
// Aucune entrée-sortie ni réseau : testable avec `node --test`. Les règles métier viennent du site (js/*.js).
"use strict";
const { toSales, quantile, normVoie, prepSales } = require("../../js/market.js");
const { valeurVerte, vvModeleMotif } = require("../../js/valeurverte.js");
const { encPip } = require("../../js/encadrement.js"); // point-dans-polygone du site (zonage de l'encadrement des loyers)

// Version du format des fichiers (meta.json et <insee>.json, voir FORMAT.md). À incrémenter à chaque champ ajouté ou modifié :
// le contrôle mensuel (verifier-maj.js) reconstruit alors tout, même si les fichiers geo-dvf n'ont pas changé.
// v2 (lot 6) : valeurVerte.<type>.groupes.tous. v3 (lot 9 bis) : iris et irisCouverture (prix par quartier IRIS).
// v4 (recommandation I5) : valeurVerte.<type>.modele (écart selon l'étiquette à surface et quartier IRIS comparables).
// Exception : un champ FACULTATIF que le client sait recalculer à partir des champs déjà publiés n'incrémente pas la version
// (ex. valeurVerte.<type>.modele.utilisable, recalculé par vvModeleDiagnostic à la lecture) : les fichiers qui ne l'ont pas encore
// restent lus correctement, une reconstruction complète serait inutile.
const FORMAT_VERSION = 4;
const MIN_N = 5;          // sous 5 ventes : médiane et quantiles à null
const MAX_RUES = 30;
const RECENT_MOIS = 24;
const TYPES = ["A", "M"];
const TYPE_LOCAL = { A: "Appartement", M: "Maison" };
const GROUPES = ["AC", "DE", "FG"];

// ---- CSV -------------------------------------------------------------------------------------------------------------
// Une ligne CSV (RFC 4180 simplifié) : champs entre guillemets, virgules et guillemets doublés ("") dans les champs.
function parseCsvLine(line) {
  const out = [];
  let i = 0;
  const n = line.length;
  for (;;) {
    if (line[i] === '"') {
      let v = "";
      i++;
      for (;;) {
        const j = line.indexOf('"', i);
        if (j < 0) { v += line.slice(i); i = n; break; }
        v += line.slice(i, j);
        if (line[j + 1] === '"') { v += '"'; i = j + 2; continue; }
        i = j + 1;
        break;
      }
      out.push(v);
      const k = line.indexOf(",", i);
      if (k < 0) break;
      i = k + 1;
    } else {
      const k = line.indexOf(",", i);
      if (k < 0) { out.push(line.slice(i)); break; }
      out.push(line.slice(i, k));
      i = k + 1;
    }
  }
  return out;
}

// Nombre de guillemets d'une ligne : impair = champ entre guillemets qui continue à la ligne suivante.
const quoteCount = s => { let c = 0, i = -1; while ((i = s.indexOf('"', i + 1)) >= 0) c++; return c; };

// Assemble les lignes physiques en enregistrements logiques (champ entre guillemets contenant un saut de ligne).
// Utilisation : const j = new CsvJoiner(); pour chaque ligne : const rec = j.push(ligne) → ligne complète ou null.
const CSV_MAX_LIGNES = 50; // au-delà : guillemet ouvert non fermé, fichier corrompu
class CsvJoiner {
  constructor(max = CSV_MAX_LIGNES) { this.buf = null; this.n = 0; this.max = max; }
  push(line) {
    if (this.buf != null) {
      if (++this.n > this.max) throw new Error(`enregistrement CSV de plus de ${this.max} lignes (guillemet non fermé ?)`);
      this.buf += "\n" + line;
      if (quoteCount(this.buf) % 2 === 0) { const r = this.buf; this.buf = null; return r; }
      return null;
    }
    if (quoteCount(line) % 2 === 1) { this.buf = line; this.n = 1; return null; }
    return line;
  }
}

// ---- DVF -------------------------------------------------------------------------------------------------------------
// Colonnes DVF réellement lues par toSales et par l'agrégation.
const DVF_COLS = ["id_mutation", "date_mutation", "nature_mutation", "valeur_fonciere", "adresse_numero", "adresse_suffixe",
  "adresse_nom_voie", "code_commune", "nom_commune", "id_parcelle", "lot1_numero", "lot1_surface_carrez", "lot2_surface_carrez",
  "lot3_surface_carrez", "lot4_surface_carrez", "lot5_surface_carrez", "type_local", "surface_reelle_bati",
  "nombre_pieces_principales", "surface_terrain", "longitude", "latitude"];

// Ligne à conserver pour toSales : vente d'un logement. Les autres lignes de la mutation (dépendances, terrains) n'influent pas sur
// les ventes retenues (toSales n'utilise que les lignes Appartement / Maison, et la valeur foncière commune à la mutation).
const keepRow = r => r.nature_mutation === "Vente" && (r.type_local === "Appartement" || r.type_local === "Maison");

// Regroupe les lignes par id_mutation (les lignes d'une mutation ne sont pas forcément contiguës).
function groupMutations(rows, into = new Map()) {
  for (const r of rows) {
    const a = into.get(r.id_mutation);
    if (a) a.push(r); else into.set(r.id_mutation, [r]);
  }
  return into;
}

// Mutations (Map id → lignes) → ventes toSales avec code et nom de la commune du logement vendu.
// → [{ ...sale, commune, nomCommune }]
function salesFromMutations(mutations) {
  const out = [];
  for (const rows of mutations.values()) {
    for (const s of toSales(rows)) {
      const l = rows.find(x => x.id_parcelle === s.parcelle && x.type_local === s.type) || rows[0];
      s.commune = l.code_commune;
      s.nomCommune = l.nom_commune;
      out.push(s);
    }
  }
  return out;
}

// ---- Indice INSEE (SDMX) ----------------------------------------------------------------------------------------------
// XML SDMX → { byQ: { "2026-Q3": 129.7, … }, last: { q, v, p } } comme loadIndex du site ; null si aucune observation.
function parseSdmxIndex(xml) {
  const obs = [];
  const re = /<Obs\b([^>]*?)\/?>/g;
  let m;
  const attr = (s, k) => { const x = new RegExp(`\\b${k}="([^"]*)"`).exec(s); return x ? x[1] : null; };
  while ((m = re.exec(String(xml)))) {
    const q = attr(m[1], "TIME_PERIOD"), v = Number(attr(m[1], "OBS_VALUE"));
    if (q && v) obs.push({ q, v, p: attr(m[1], "OBS_STATUS") === "P" });
  }
  obs.sort((a, b) => a.q.localeCompare(b.q));
  if (!obs.length) return null;
  return { byQ: Object.fromEntries(obs.map(o => [o.q, o.v])), last: obs[obs.length - 1] };
}

// La commune (code INSEE) appartient-elle au département traité ? Écarte les lignes de mutations à cheval sur deux départements.
function communeDansDep(code, dep) {
  code = String(code || "");
  return code.startsWith(dep) && code.length === 5;
}

// Lecture ADEME complète : au moins total moins une tolérance de 0,1 % des lignes (les données bougent pendant la pagination).
function dpeComplet(lues, total) { return !(total > 0) || lues >= total - Math.floor(total * 0.001); }

// ---- Dates -----------------------------------------------------------------------------------------------------------
const quarter = d => `${d.slice(0, 4)}-Q${Math.floor((Number(d.slice(5, 7)) - 1) / 3) + 1}`;

function addMonths(d, n) { // "AAAA-MM-JJ" → "AAAA-MM-JJ" (jour ramené à la fin du mois cible si besoin)
  const t = new Date(Date.UTC(+d.slice(0, 4), +d.slice(5, 7) - 1 + n, 1));
  const last = new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth() + 1, 0)).getUTCDate();
  t.setUTCDate(Math.min(+d.slice(8, 10), last));
  return t.toISOString().slice(0, 10);
}

// Tous les trimestres de debut à fin (AAAA-MM-JJ), dans l'ordre.
function quartersBetween(debut, fin) {
  const out = [];
  let y = +debut.slice(0, 4), q = Math.floor((+debut.slice(5, 7) - 1) / 3) + 1;
  const qf = quarter(fin);
  for (;;) {
    const k = `${y}-Q${q}`;
    out.push(k);
    if (k >= qf) break;
    if (++q > 4) { q = 1; y++; }
  }
  return out;
}

// ---- Statistiques ----------------------------------------------------------------------------------------------------
const r0 = v => Math.round(v);
// Quantiles sur au moins MIN_N valeurs, sinon null.
const q = (vals, p) => vals.length >= MIN_N ? r0(quantile(vals, p)) : null;

function bloc(sales) {
  const m2 = sales.map(s => s.m2);
  const now = sales.map(s => s.m2Now).filter(v => v != null && isFinite(v));
  return { n: sales.length, med: q(m2, .5), p25: q(m2, .25), p75: q(m2, .75), medNow: q(now, .5), nNow: now.length };
}
const simple = sales => ({ n: sales.length, med: q(sales.map(s => s.m2), .5) });

function parTrimestre(sales, trimestres) {
  const by = new Map(trimestres.map(t => [t, []]));
  for (const s of sales) { const a = by.get(quarter(s.date)); if (a) a.push(s); }
  return trimestres.map(t => ({ q: t, ...simple(by.get(t)) }));
}

function parPieces(sales) {
  const by = { "1": [], "2": [], "3": [], "4": [], "5+": [] };
  for (const s of sales) {
    const p = s.pieces;
    if (!(p >= 1)) continue; // inconnu (null, 0) ignoré
    by[p >= 5 ? "5+" : String(Math.floor(p))].push(s);
  }
  return Object.fromEntries(Object.entries(by).map(([k, v]) => [k, simple(v)]));
}

function parRues(sales) {
  const by = new Map();
  for (const s of sales) {
    const k = normVoie(s.voie);
    if (!k) continue;
    let e = by.get(k);
    if (!e) by.set(k, e = { sales: [], labels: new Map() });
    e.sales.push(s);
    e.labels.set(s.voie, (e.labels.get(s.voie) || 0) + 1);
  }
  const out = [];
  for (const e of by.values()) {
    if (e.sales.length < MIN_N) continue;
    let voie = null, best = 0;
    for (const [l, c] of e.labels) if (c > best || (c === best && l < voie)) { voie = l; best = c; }
    out.push({ voie, ...simple(e.sales) });
  }
  out.sort((a, b) => b.n - a.n || (a.voie < b.voie ? -1 : 1));
  return out.slice(0, MAX_RUES);
}

function parAnnee(sales, debut, fin) {
  const by = new Map();
  for (let y = +debut.slice(0, 4); y <= +fin.slice(0, 4); y++) by.set(y, 0);
  for (const s of sales) { const y = +s.date.slice(0, 4); if (by.has(y)) by.set(y, by.get(y) + 1); }
  return [...by].map(([annee, n]) => ({ annee, n }));
}

// Sections cadastrales (id_parcelle.slice(5, 10)), toutes périodes, au moins 1 vente.
function parSection(sales) {
  const by = new Map();
  for (const s of sales) {
    const k = String(s.parcelle || "").slice(5, 10);
    if (!k) continue;
    let e = by.get(k);
    if (!e) by.set(k, e = { A: [], M: [] });
    (s.type === TYPE_LOCAL.A ? e.A : e.M).push(s);
  }
  return [...by].sort((a, b) => a[0] < b[0] ? -1 : 1).map(([s, e]) => ({ s, A: simple(e.A), M: simple(e.M) }));
}

// Valeur verte d'un type : null si moins de 5 ventes rattachées. Médianes en prix actualisés (à défaut à la date : actualise = false).
// irisDeVente (facultatif) : Map vente → code IRIS (commune découpée) ; zone du modèle à typologie comparable (vvModele).
function valeurVerteType(sales, dpes, irisDeVente = null) {
  if (!sales.length || !dpes.length) return null;
  const v = valeurVerte(sales, dpes, null, irisDeVente ? { zone: s => irisDeVente.get(s) ?? null, typeZone: "iris" } : {});
  if (v.nRattachees < MIN_N) return null;
  const groupes = {};
  for (const g of GROUPES) {
    const x = v.groupes[g];
    groupes[g] = { n: x.n, medNow: x.med == null ? null : r0(x.med), p25: x.p25 == null ? null : r0(x.p25), p75: x.p75 == null ? null : r0(x.p75) };
  }
  // Ensemble des ventes utilisées (tous groupes) : référence de l'ajustement de l'estimation selon l'étiquette (js/estimer.js).
  const t = v.groupes.tous;
  if (t) groupes.tous = { n: t.n, medNow: t.med == null ? null : r0(t.med), p25: t.p25 == null ? null : r0(t.p25), p75: t.p75 == null ? null : r0(t.p75) };
  const o = { nVentes: v.nVentes, nRattachees: v.nRattachees, nAmbigues: v.nAmbigues, nApprox: v.nApprox, groupes };
  if (!v.actualise) o.actualise = false;
  const md = modeleCompact(v.modele);
  if (md) o.modele = md;
  return o;
}

// Modèle vvModele → champs publiés (coefficients et variances arrondis à 6 chiffres significatifs, parts à 4 décimales) ; null sans modèle.
// Modèle inutilisable (vvModeleMotif de js/valeurverte.js : aucun écart identifié, champs incohérents, élasticité à la surface
// invraisemblable) : publié quand même, marqué « utilisable: false », pour que le site sache que le fichier est au format v4 (Passoires
// ne retombe pas sur le rapport brut des médianes) et refuse l'ajustement avec un motif explicite.
function modeleCompact(m) {
  if (!m) return null;
  const sig = v => v == null || !Number.isFinite(v) ? null : Number(v.toPrecision(6));
  const o = { n: m.n, nAC: m.nAC, nDE: m.nDE, nFG: m.nFG, nAdrAC: m.nAdrAC, nAdrDE: m.nAdrDE, nAdrFG: m.nAdrFG, bAC: sig(m.bAC), bFG: sig(m.bFG), vAC: sig(m.vAC), vFG: sig(m.vFG), cAF: sig(m.cAF),
    pAC: Number(m.pAC.toFixed(4)), pFG: Number(m.pFG.toFixed(4)), bS: sig(m.bS), nZones: m.nZones, nAdresses: m.nAdresses, nExclus: m.nExclus, zone: m.zone };
  if (vvModeleMotif(m)) o.utilisable = false;
  return o;
}

// ---- IRIS (quartiers INSEE, contours IGN) ----------------------------------------------------------------------------------
// Un IRIS n'est publié qu'avec au moins IRIS_MIN_VENTES ventes (tous types) ; sous 5 ventes d'un type, n seul (quantiles null), comme partout.
const IRIS_MIN_VENTES = 5;
// Part minimale des ventes des communes découpées affectées à un IRIS dans un département : en dessous, contours incohérents
// (axes inversés, autre système de coordonnées, contours d'un autre millésime) → le département échoue (build.js).
const IRIS_MIN_AFFECTATION = 0.8;

// Boîte englobante [minLon, minLat, maxLon, maxLat] d'un Polygon / MultiPolygon (anneaux extérieurs).
function bboxGeom(g) {
  let a = Infinity, b = Infinity, c = -Infinity, d = -Infinity;
  const polys = g.type === "Polygon" ? [g.coordinates] : g.type === "MultiPolygon" ? g.coordinates : [];
  for (const p of polys) for (const pt of (p && p[0]) || []) {
    const x = pt[0], y = pt[1];
    if (x < a) a = x;
    if (y < b) b = y;
    if (x > c) c = x;
    if (y > d) d = y;
  }
  return [a, b, c, d];
}

// Contours IRIS (features GeoJSON du WFS IGN, propriétés code_insee, code_iris, nom_iris, type_iris) → Map insee → [{ c, nom, t, geom, bb }],
// triés par code. Seules les communes découpées (au moins 2 IRIS, type ≠ Z) sont retenues : ailleurs IRIS = commune, rien à ajouter.
// stats (facultatif, rempli) : { contours, z, nonZ, retenus, rejetes } — rejetes : contours hors type Z inexploitables (code ou géométrie
// invalide, doublon) ; build.js s'en sert pour refuser des contours anormaux au lieu de publier des communes « sans quartiers ».
function indexIris(features, stats = {}) {
  const by = new Map(), vus = new Set();
  Object.assign(stats, { contours: 0, z: 0, nonZ: 0, retenus: 0, rejetes: 0 });
  for (const f of features || []) {
    stats.contours++;
    const p = (f && f.properties) || {}, g = f && f.geometry;
    if (p.type_iris === "Z") { stats.z++; continue; }
    stats.nonZ++;
    const insee = String(p.code_insee || "").toUpperCase(), c = String(p.code_iris || "").toUpperCase();
    if (!/^([0-9]{5}|2[AB][0-9]{3})$/.test(insee) || !/^([0-9]{5}|2[AB][0-9]{3})[0-9]{4}$/.test(c) || !c.startsWith(insee) || vus.has(c)) { stats.rejetes++; continue; }
    if (!g || (g.type !== "Polygon" && g.type !== "MultiPolygon")) { stats.rejetes++; continue; }
    const bb = bboxGeom(g);
    if (!bb.every(Number.isFinite)) { stats.rejetes++; continue; }
    vus.add(c);
    stats.retenus++;
    let l = by.get(insee);
    if (!l) by.set(insee, l = []);
    l.push({ c, nom: String(p.nom_iris || c).slice(0, 120), t: String(p.type_iris || "").slice(0, 1), geom: g, bb });
  }
  for (const [k, l] of [...by]) { if (l.length < 2) by.delete(k); else l.sort((x, y) => x.c < y.c ? -1 : 1); }
  return by;
}

// IRIS contenant le point (lon, lat) parmi ceux d'une commune ; null si aucun (point hors des contours).
function irisDe(liste, lon, lat) {
  if (!Number.isFinite(lon) || !Number.isFinite(lat)) return null;
  for (const z of liste || []) {
    const bb = z.bb;
    if (lon < bb[0] || lon > bb[2] || lat < bb[1] || lat > bb[3]) continue;
    if (encPip(lon, lat, z.geom)) return z;
  }
  return null;
}

// Agrégats par IRIS d'une commune découpée. sales : ventes toSales préparées (m2Now), pos = [lat, lon] (parcelle, geo-dvf).
// → { iris: [{ c, nom, t, A?: { ...bloc, recent }, M?: … }], couverture: { iris, publies, ventes, hors } }
// irisDeVente (facultatif) : Map vente → code IRIS déjà calculée (irisDesVentes).
function parIris(sales, liste, recentDe, irisDeVente = null) {
  const by = new Map(liste.map(z => [z.c, { z, A: [], M: [] }]));
  let hors = 0;
  for (const s of sales) {
    const pos = s.pos || [];
    const z = irisDeVente ? (irisDeVente.has(s) ? by.get(irisDeVente.get(s))?.z || null : null) : irisDe(liste, Number(pos[1]), Number(pos[0]));
    if (!z) { hors++; continue; }
    by.get(z.c)[s.type === TYPE_LOCAL.A ? "A" : "M"].push(s);
  }
  const iris = [];
  for (const { z, A: a, M: m } of by.values()) {
    if (a.length + m.length < IRIS_MIN_VENTES) continue;
    const o = { c: z.c, nom: z.nom, t: z.t };
    for (const [t, l] of [["A", a], ["M", m]]) if (l.length) o[t] = { ...bloc(l), recent: simple(l.filter(s => s.date > recentDe)) };
    iris.push(o);
  }
  return { iris, couverture: { iris: liste.length, publies: iris.length, ventes: sales.length, hors } };
}

// Code IRIS de chaque vente (position de la parcelle) → Map vente → code ; ventes hors contours absentes de la Map.
function irisDesVentes(sales, liste) {
  const m = new Map();
  for (const s of sales) { const pos = s.pos || [], z = irisDe(liste, Number(pos[1]), Number(pos[0])); if (z) m.set(s, z.c); }
  return m;
}

// ---- Agrégation d'une commune -----------------------------------------------------------------------------------------
// entrée : { insee, nom, dep, sales (toSales, m2 non actualisés), dpes (lignes ADEME de la commune, ou null), indices: { A, M } (parseSdmxIndex ou null),
//   zones: { A:{zone,idbank}, M:{…} } (pickIndex), periode: { debut, fin }, genere, iris (liste indexIris de la commune ; null : non découpée) }
// Les ventes sont modifiées (m2Now par prepSales). → objet FORMAT.md, ou null si moins de 5 ventes.
function aggregateCommune({ insee, nom, dep, sales, dpes = null, indices = {}, zones = {}, periode, genere, iris = null }) {
  if (!sales || sales.length < MIN_N) return null;
  const trimestres = quartersBetween(periode.debut, periode.fin);
  const recentDe = addMonths(periode.fin, -RECENT_MOIS);
  const types = {}, valeurVerte = {};
  const sectionsSales = [];
  const irisDeVente = iris && iris.length >= 2 ? irisDesVentes(sales, iris) : null;
  for (const t of TYPES) {
    const ventes = sales.filter(s => s.type === TYPE_LOCAL[t]);
    if (!ventes.length) continue;
    prepSales(ventes, { index: indices[t] || null });
    sectionsSales.push(...ventes);
    const recent = ventes.filter(s => s.date > recentDe);
    types[t] = { tout: bloc(ventes), recent: bloc(recent), trimestres: parTrimestre(ventes, trimestres), pieces: parPieces(ventes),
      rues: parRues(ventes), annees: parAnnee(ventes, periode.debut, periode.fin) };
    if (dpes && dpes.length) { const vv = valeurVerteType(ventes, dpes, irisDeVente); if (vv) valeurVerte[t] = vv; }
  }
  const indice = {};
  const zA = zones.A, zM = zones.M;
  indice.zone = (zA || zM || {}).zone || null;
  if (zA && zM && zA.zone !== zM.zone) indice.zoneM = zM.zone; // ajout facultatif : zone propre aux maisons si elle diffère
  for (const t of TYPES) indice[t] = indices[t] ? indices[t].last.q : null;
  const o = { v: FORMAT_VERSION, insee, nom, dep, genere, periode: { debut: periode.debut, fin: periode.fin }, indice, types, sections: parSection(sectionsSales) };
  if (Object.keys(valeurVerte).length) o.valeurVerte = valeurVerte;
  if (iris && iris.length >= 2) {
    const r = parIris(sectionsSales, iris, recentDe, irisDeVente);
    o.iris = r.iris;
    o.irisCouverture = r.couverture;
  }
  return o;
}

// ---- DPE ADEME -------------------------------------------------------------------------------------------------------
const ADEME_CHAMPS = ["numero_voie_ban", "nom_rue_ban", "type_batiment", "surface_habitable_logement", "etiquette_dpe",
  "date_etablissement_dpe", "date_derniere_modification_dpe", "conso_5_usages_par_m2_ep", "conso_5_usages_par_m2_ef",
  "emission_ges_5_usages_par_m2", "classe_altitude", "code_insee_ban"];

// Ligne ADEME utile au rapprochement (logement A–G, appartement ou maison, établi au plus tard à dateMax) → ligne compacte, sinon null.
function compactDpe(r, dateMax) {
  const tb = String(r.type_batiment || "").toLowerCase();
  if (tb !== "appartement" && tb !== "maison") return null;
  if (!/^[A-G]$/i.test(String(r.etiquette_dpe || ""))) return null;
  if (!(Number(r.surface_habitable_logement) > 0) || !r.numero_voie_ban || !r.nom_rue_ban) return null;
  if (dateMax && String(r.date_etablissement_dpe || "") > dateMax) return null;
  return { numero_voie_ban: r.numero_voie_ban, nom_rue_ban: r.nom_rue_ban, type_batiment: r.type_batiment,
    surface_habitable_logement: r.surface_habitable_logement, etiquette_dpe: r.etiquette_dpe, date_etablissement_dpe: r.date_etablissement_dpe,
    date_derniere_modification_dpe: r.date_derniere_modification_dpe, conso_5_usages_par_m2_ep: r.conso_5_usages_par_m2_ep,
    conso_5_usages_par_m2_ef: r.conso_5_usages_par_m2_ef, emission_ges_5_usages_par_m2: r.emission_ges_5_usages_par_m2,
    classe_altitude: r.classe_altitude };
}

module.exports = { FORMAT_VERSION, modeleCompact, irisDesVentes, parseCsvLine, CsvJoiner, DVF_COLS, keepRow, groupMutations, salesFromMutations, parseSdmxIndex, quarter, addMonths,
  quartersBetween, bloc, parTrimestre, parPieces, parRues, parAnnee, parSection, valeurVerteType, aggregateCommune, ADEME_CHAMPS, compactDpe, MIN_N, communeDansDep, dpeComplet,
  IRIS_MIN_VENTES, IRIS_MIN_AFFECTATION, bboxGeom, indexIris, irisDe, parIris };
