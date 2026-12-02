#!/usr/bin/env node
// Pipeline « Données par commune » (lot 5) : DVF géolocalisé + DPE ADEME + indice INSEE-Notaires → data/communes/<dep>/<insee>.json
// Usage : node scripts/communes/build.js [--deps 69,01] [--out data/communes] [--no-dpe] [--tolerer-dpe] [--no-iris] [--years 2021,2022]
// Node 20+, aucune dépendance. Format de sortie : scripts/communes/FORMAT.md.
// Une source dégradée (ADEME, INSEE, geo.api, contours IRIS de l'IGN, fichier DVF absent ou tronqué) met le département en échec (code de sortie 1) :
// on ne publie jamais en silence des données incomplètes.
"use strict";
const fs = require("node:fs");
const path = require("node:path");
const zlib = require("node:zlib");
const readline = require("node:readline");
const { Readable } = require("node:stream");

const { pickIndex } = require("../../js/indices.js");
const A = require("./agregats.js");
const { signatureDvf } = require("./source.js");

const DVF_BASE = "https://files.data.gouv.fr/geo-dvf/latest/csv/";
const ADEME_URL = "https://data.ademe.fr/data-fair/api/v1/datasets/dpe03existant/lines";
const INSEE_URL = "https://bdm.insee.fr/series/sdmx/data/SERIES_BDM/";
const GEO_URL = "https://geo.api.gouv.fr/departements/";
const ESSAIS = 3;
const ATTENTE_MS = [5000, 20000, 60000, 120000];
const ESSAIS_INSEE = 5; // l'API BDM de l'INSEE a des coupures de quelques minutes : 5 essais ≈ 3 min 25 s d'attente cumulée
// Contours IRIS de l'IGN (Licence Ouverte 2.0), WFS de la Géoplateforme, GeoJSON en longitude / latitude (WGS 84), paginé et trié.
const IGN_WFS = "https://data.geopf.fr/wfs/ows";
const IGN_COUCHE = "STATISTICALUNITS.IRIS:contours_iris";
const IGN_PAGE = 5000;
const ESSAIS_IGN = 5;   // comme l'INSEE : une coupure de quelques minutes ne doit pas faire échouer le département
const IGN_REPRISES = 3; // reprises d'une page entière (requête + lecture du corps + validation)
const IRIS_MAX_REJETES = 0.01; // part maximale de contours hors type Z inexploitables (code, géométrie, doublon)

// Départements : 01…95 (2A, 2B), 971–974. Alsace-Moselle (57, 67, 68) et Mayotte (976) n'ont pas de fichiers DVF.
const SANS_DVF = new Set(["57", "67", "68", "976"]);
function tousDepartements() {
  const l = [];
  for (let i = 1; i <= 95; i++) {
    if (i === 20) { l.push("2A", "2B"); continue; }
    l.push(String(i).padStart(2, "0"));
  }
  l.push("971", "972", "973", "974");
  return l.filter(d => !SANS_DVF.has(d));
}

// ---- Journal -------------------------------------------------------------------------------------------------------------
const t0 = Date.now();
let rssMax = 0;
const sampleMem = () => { rssMax = Math.max(rssMax, process.memoryUsage().rss); };
const memTimer = setInterval(sampleMem, 1000);
memTimer.unref();
const hms = ms => { const s = Math.round(ms / 1000); return `${Math.floor(s / 3600)}h${String(Math.floor(s / 60) % 60).padStart(2, "0")}m${String(s % 60).padStart(2, "0")}s`; };
const log = (...a) => console.log(`[${hms(Date.now() - t0)}]`, ...a);
const warn = (...a) => console.warn(`[${hms(Date.now() - t0)}] ATTENTION`, ...a);
const mo = n => (n / 1048576).toFixed(1) + " Mo";
const sleep = ms => new Promise(r => setTimeout(r, ms));

// ---- Arguments -----------------------------------------------------------------------------------------------------------
function parseArgs(argv) {
  const o = { deps: null, out: "data/communes", dpe: true, tolererDpe: false, years: null, iris: true };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--deps") o.deps = String(argv[++i] || "").split(",").map(s => s.trim().toUpperCase()).filter(Boolean);
    else if (a === "--out") { o.out = argv[++i]; if (!o.out) throw new Error("--out sans valeur"); }
    else if (a === "--no-dpe") o.dpe = false;
    else if (a === "--tolerer-dpe") o.tolererDpe = true;
    else if (a === "--no-iris") o.iris = false; // développement local : meta.json marqué sansIris, publication refusée par garde.js
    else if (a === "--years") o.years = String(argv[++i] || "").split(",").map(Number).filter(Boolean);
    else if (a === "-h" || a === "--help") o.aide = true;
    else throw new Error("Argument inconnu : " + a);
  }
  if (o.deps) for (const d of o.deps) if (!/^(0[1-9]|1\d|2[1-9]|[3-8]\d|9[0-5]|2[AB]|97[1-6])$/.test(d)) throw new Error("Département invalide : " + d);
  return o;
}

// ---- Réseau (objet `reseau` : les tests y substituent des simulations) ----------------------------------------------------
const reseau = {
  delaiAdeme: 500, // pause entre deux pages ADEME
  attentesMs: ATTENTE_MS, // pauses entre deux essais de fetchRetry (les tests les mettent à 0)
  ignEnPanne: null,       // message du premier échec du WFS IGN dans l'exécution (les départements suivants échouent aussitôt)

  // fetch avec reprises (3 essais par défaut, attente croissante). 404 → null. Les autres erreurs sont relancées après les essais.
  async fetchRetry(url, { timeout = 120000, label = url, method = "GET", essais = ESSAIS } = {}) {
    let derniere;
    essais = Math.min(essais, reseau.attentesMs.length + 1);
    for (let k = 0; k < essais; k++) {
      try {
        const res = await fetch(url, { method, signal: AbortSignal.timeout(timeout), headers: { "User-Agent": "dpe-finder-build" } });
        if (res.status === 404) return null;
        if (!res.ok) throw new Error("HTTP " + res.status);
        return res;
      } catch (e) {
        derniere = e;
        if (k < essais - 1) { warn(`${label} : ${e.message}, nouvel essai dans ${reseau.attentesMs[k] / 1000} s`); await sleep(reseau.attentesMs[k]); }
      }
    }
    throw new Error(`${label} : ${derniere && derniere.message}`);
  },

  async head(url) {
    const res = await reseau.fetchRetry(url, { method: "HEAD", label: "HEAD " + url });
    return res ? { etag: res.headers.get("etag"), lastModified: res.headers.get("last-modified"), length: res.headers.get("content-length") } : null;
  },

  async anneesDvf(imposees) {
    if (imposees && imposees.length) return [...imposees].sort();
    const res = await reseau.fetchRetry(DVF_BASE, { label: "index DVF" });
    const html = res ? await res.text() : "";
    const uniq = [...new Set([...html.matchAll(/href="[^"]*?\/(\d{4})\/"/g)].map(m => Number(m[1])))].sort();
    if (!uniq.length) throw new Error("aucune année DVF dans l'index " + DVF_BASE);
    return uniq;
  },

  signatureDvf(annees) { return signatureDvf(annees, reseau.head, DVF_BASE); },

  // Région du département (geo.api.gouv.fr) : sans elle, mauvaise zone d'indice → erreur.
  async regionDe(dep) {
    const res = await reseau.fetchRetry(GEO_URL + dep, { label: "geo.api " + dep });
    const reg = res ? String((await res.json()).codeRegion || "") : "";
    if (!reg) throw new Error("région du département " + dep + " introuvable (geo.api.gouv.fr)");
    return reg;
  },

  // Indice INSEE-Notaires : série vide ou indisponible → erreur (pas de medNow null silencieux).
  async indexInsee(idbank) {
    const res = await reseau.fetchRetry(`${INSEE_URL}${idbank}?startPeriod=2018-Q1`, { label: "INSEE " + idbank, essais: ESSAIS_INSEE });
    const idx = res ? A.parseSdmxIndex(await res.text()) : null;
    if (!idx) throw new Error("indice INSEE " + idbank + " indisponible ou vide");
    return idx;
  },

  // Lit en flux le CSV d'un département et d'une année → { mutations, lignes, dateMin, dateMax } ; null si le fichier n'existe pas (404).
  async lireDvf(dep, annee) {
    const url = `${DVF_BASE}${annee}/departements/${dep}.csv.gz`;
    let derniere;
    for (let k = 0; k < ESSAIS; k++) {
      try {
        const res = await reseau.fetchRetry(url, { timeout: 600000, label: `DVF ${annee}/${dep}` });
        if (!res) return null;
        const rl = readline.createInterface({ input: Readable.fromWeb(res.body).pipe(zlib.createGunzip()), crlfDelay: Infinity });
        const join = new A.CsvJoiner();
        let idx = null, lignes = 0, dateMin = "9999", dateMax = "";
        const mutations = new Map();
        for await (const raw of rl) {
          const line = join.push(raw);
          if (line == null || line === "") continue;
          const f = A.parseCsvLine(line);
          if (!idx) { const h = new Map(f.map((c, i) => [c, i])); idx = A.DVF_COLS.map(c => [c, h.get(c)]); if (idx.some(([, i]) => i == null)) throw new Error("colonnes DVF inattendues"); continue; }
          lignes++;
          const d = f[idx[1][1]];
          if (d > dateMax) dateMax = d;
          if (d && d < dateMin) dateMin = d;
          const r = {};
          for (const [c, i] of idx) r[c] = f[i];
          if (A.keepRow(r)) A.groupMutations([r], mutations);
        }
        if (!lignes) throw new Error("fichier DVF vide");
        return { mutations, lignes, dateMin, dateMax };
      } catch (e) {
        derniere = e;
        if (k < ESSAIS - 1) { warn(`DVF ${annee}/${dep} : ${e.message}, nouvel essai dans ${reseau.attentesMs[k] / 1000} s`); await sleep(reseau.attentesMs[k]); }
      }
    }
    throw new Error(`DVF ${annee}/${dep} : ${derniere && derniere.message}`);
  },

  // Contours IRIS du département (WFS IGN, pages de IGN_PAGE triées par code_iris). → [features GeoJSON].
  // Réponse invalide, vide, ou nombre de contours lus différent de numberMatched (lecture tronquée, données modifiées
  // pendant la pagination) → erreur : le département échoue plutôt que de publier des fichiers sans quartiers.
  async contoursIris(dep) {
    // Une page : requête (fetchRetry, ESSAIS_IGN essais) ET lecture du corps (coupure pendant la lecture, exception XML servie
    // en 200…) reprises ensemble jusqu'à IGN_REPRISES fois : un incident passager ne doit pas faire échouer le département.
    // IGN déjà en échec plus tôt dans cette exécution : échec immédiat (sinon ≈ 3 × 5 essais par département et un groupe
    // de la matrice dépasserait la limite de durée du job, journal perdu ; rien ne serait publié de toute façon).
    if (reseau.ignEnPanne) throw new Error(`IGN IRIS ${dep} : non interrogé, WFS en échec plus tôt dans cette exécution (${reseau.ignEnPanne})`);
    const page = async start => {
      const q = new URLSearchParams({ SERVICE: "WFS", VERSION: "2.0.0", REQUEST: "GetFeature", TYPENAMES: IGN_COUCHE,
        outputFormat: "application/json", propertyName: "code_insee,code_iris,nom_iris,type_iris,geometrie", sortBy: "code_iris",
        count: String(IGN_PAGE), startIndex: String(start), CQL_FILTER: `code_insee LIKE '${dep}%'` });
      let derniere;
      for (let k = 0; k < IGN_REPRISES; k++) {
        try {
          // délai de 90 s par requête : une page fait au plus ≈ 3 Mo et arrive d'ordinaire en moins d'une seconde
          const res = await reseau.fetchRetry(`${IGN_WFS}?${q}`, { timeout: 90000, label: `IGN IRIS ${dep} (${start})`, essais: ESSAIS_IGN });
          if (!res) throw new Error(`IGN IRIS ${dep} : réponse 404`);
          let j;
          try { j = await res.json(); } catch { throw new Error(`IGN IRIS ${dep} : réponse illisible`); }
          if (!j || !Array.isArray(j.features)) throw new Error(`IGN IRIS ${dep} : réponse sans contours`);
          const nm = Number(j.numberMatched);
          if (j.numberMatched == null || j.numberMatched === "" || !Number.isInteger(nm) || nm < 0) throw new Error(`IGN IRIS ${dep} : nombre total de contours absent (numberMatched)`);
          return { features: j.features, total: nm };
        } catch (e) {
          derniere = e;
          if (k < IGN_REPRISES - 1) { warn(`${e.message}, nouvel essai dans ${reseau.attentesMs[k] / 1000} s`); await sleep(reseau.attentesMs[k]); }
        }
      }
      reseau.ignEnPanne = derniere && derniere.message || "erreur";
      throw derniere;
    };
    // Pagination sur le total annoncé (numberMatched obligatoire) en avançant du nombre de contours reçus : un plafond de page
    // du serveur inférieur à IGN_PAGE ne tronque pas la lecture.
    const feats = [];
    let total = null;
    for (;;) {
      const r = await page(feats.length);
      if (total == null) total = r.total;
      else if (r.total !== total) throw new Error(`IGN IRIS ${dep} : nombre de contours modifié pendant la lecture (${total} → ${r.total})`);
      for (const f of r.features) feats.push(f);
      if (feats.length >= total) break;
      if (!r.features.length) throw new Error(`IGN IRIS ${dep} : lecture tronquée (${feats.length} contours sur ${total})`);
    }
    if (!feats.length) throw new Error(`IGN IRIS ${dep} : aucun contour`);
    if (feats.length !== total) throw new Error(`IGN IRIS ${dep} : lecture incohérente (${feats.length} contours pour ${total} annoncés)`);
    return feats;
  },

  // DPE du département, filtrés et regroupés par commune (seulement celles de `communes`). → Map insee → [dpe compact].
  // Lecture tronquée (moins de lignes que `total`) → erreur.
  async lireDpe(dep, communes, dateMax) {
    const q = new URLSearchParams({ code_departement_ban_eq: dep, size: "10000", select: A.ADEME_CHAMPS.join(",") });
    let url = `${ADEME_URL}?${q}`;
    const parCommune = new Map();
    let lues = 0, gardees = 0, total = 0, page = 0;
    while (url) {
      const res = await reseau.fetchRetry(url, { timeout: 180000, label: `ADEME ${dep} page ${page + 1}` });
      if (!res) throw new Error("ADEME : réponse 404");
      const j = await res.json();
      total = j.total || total;
      const rows = j.results || [];
      for (const r of rows) {
        lues++;
        if (!communes.has(r.code_insee_ban)) continue;
        const c = A.compactDpe(r, dateMax);
        if (!c) continue;
        gardees++;
        const a = parCommune.get(r.code_insee_ban);
        if (a) a.push(c); else parCommune.set(r.code_insee_ban, [c]);
      }
      page++;
      if (page % 5 === 0) log(`  ADEME ${dep} : ${lues.toLocaleString("fr-FR")} / ${total.toLocaleString("fr-FR")} lignes, ${gardees.toLocaleString("fr-FR")} utiles`);
      url = rows.length ? j.next : null;
      if (url && reseau.delaiAdeme) await sleep(reseau.delaiAdeme);
    }
    log(`  ADEME ${dep} : ${lues.toLocaleString("fr-FR")} / ${total.toLocaleString("fr-FR")} lignes lues, ${gardees.toLocaleString("fr-FR")} DPE utiles`);
    if (!A.dpeComplet(lues, total)) throw new Error(`ADEME ${dep} : lecture tronquée (${lues} lignes lues sur ${total})`);
    return parCommune;
  },
};

// ---- Département ---------------------------------------------------------------------------------------------------------
async function traiterDepartement(dep, o, annees, genere) {
  const t = Date.now();
  log(`== Département ${dep} ==`);
  // 1. ventes DVF de toutes les années (une année en mémoire à la fois, puis ventes toSales)
  const sales = [];
  let dateMin = "9999", dateMax = "";
  const manquantes = [];
  for (const an of annees) {
    const r = await reseau.lireDvf(dep, an);
    if (!r) { manquantes.push(an); log(`  DVF ${an}/${dep} : pas de fichier`); continue; }
    const s = A.salesFromMutations(r.mutations).filter(x => A.communeDansDep(x.commune, dep)); // écarte les mutations à cheval
    log(`  DVF ${an}/${dep} : ${r.lignes.toLocaleString("fr-FR")} lignes, ${r.mutations.size.toLocaleString("fr-FR")} mutations de logements, ${s.length.toLocaleString("fr-FR")} ventes retenues`);
    for (const x of s) sales.push(x);
    if (r.dateMax > dateMax) dateMax = r.dateMax;
    if (r.dateMin < dateMin) dateMin = r.dateMin;
    sampleMem();
  }
  if (manquantes.length === annees.length && SANS_DVF.has(dep)) return { dep, ok: true, vide: true, communes: 0, ventes: 0, octets: 0 };
  if (manquantes.length) throw new Error(`fichiers DVF absents pour ${manquantes.join(", ")}`);
  const periode = { debut: dateMin, fin: dateMax };

  // 2. regroupement par commune ; seules celles de 5 ventes ou plus donnent un fichier
  const parCommune = new Map();
  for (const s of sales) {
    let e = parCommune.get(s.commune);
    if (!e) parCommune.set(s.commune, e = { nom: s.nomCommune, sales: [] });
    e.sales.push(s);
  }
  const retenues = new Set([...parCommune].filter(([, e]) => e.sales.length >= A.MIN_N).map(([c]) => c));
  log(`  ${sales.length.toLocaleString("fr-FR")} ventes, ${parCommune.size} communes, ${retenues.size} avec au moins ${A.MIN_N} ventes`);

  // 3. région et indices INSEE (échec : le département échoue, avant les téléchargements ADEME)
  const region = await reseau.regionDe(dep);
  const zonesCommune = new Map(), indices = new Map();
  for (const insee of retenues) {
    const r = { code_insee_ban: insee, code_departement_ban: dep, code_region_ban: region };
    const z = { A: pickIndex(r, "A"), M: pickIndex(r, "M") };
    zonesCommune.set(insee, z);
    for (const ty of ["A", "M"]) {
      const id = z[ty].idbank;
      if (indices.has(id)) continue;
      // o.cacheInsee (créé par main) : une série déjà téléchargée pour un autre département de la même région n'est pas redemandée.
      // Seuls les succès sont mis en cache.
      let idx = o.cacheInsee && o.cacheInsee.get(id);
      if (!idx) { idx = await reseau.indexInsee(id); if (o.cacheInsee) o.cacheInsee.set(id, idx); }
      indices.set(id, idx);
    }
  }

  // 3 bis. contours IRIS (échec : le département échoue, avant les téléchargements ADEME ; --no-iris : développement local seulement)
  let indexIris = new Map(), irisMs = 0;
  if (o.iris !== false && retenues.size) {
    const ti = Date.now();
    const feats = await reseau.contoursIris(dep);
    const st = {};
    indexIris = A.indexIris(feats, st);
    irisMs = Date.now() - ti;
    // Contours anormaux (format modifié, géométries absentes, aucun IRIS découpé) : échec plutôt que des fichiers v3 « sans quartiers »
    // que le contrôle mensuel ne régénérerait plus (même version). Tout département compte au moins une commune découpée (préfecture).
    if (!st.nonZ || !indexIris.size) throw new Error(`IGN IRIS ${dep} : aucun IRIS découpé exploitable (${st.contours} contours, ${st.nonZ} hors type Z, ${st.rejetes} rejetés)`);
    if (st.rejetes > Math.max(2, st.nonZ * IRIS_MAX_REJETES)) throw new Error(`IGN IRIS ${dep} : ${st.rejetes} contours inexploitables sur ${st.nonZ} (code, géométrie ou doublon)`);
    log(`  IRIS ${dep} : ${feats.length} contours, ${indexIris.size} communes découpées (${hms(irisMs)})`);
    sampleMem();
  }

  // 4. DPE ADEME du département (une seule fois), aux dates utiles : DPE établis au plus tard 1 mois après la dernière vente
  let dpes = new Map();
  if (o.dpe && retenues.size) {
    try { dpes = await reseau.lireDpe(dep, retenues, A.addMonths(dateMax, 1)); }
    catch (e) {
      if (!o.tolererDpe) throw e;
      warn(`DPE du ${dep} non lus (${e.message}) : fichiers générés sans valeur verte (--tolerer-dpe)`);
      dpes = new Map();
    }
    sampleMem();
  }

  // 5. agrégation (en mémoire), contrôle de l'affectation aux IRIS, puis écriture : rien n'est écrit si le contrôle échoue
  const ta = Date.now();
  const aggs = [];
  let nbVV = 0, nbIris = 0, irisPublies = 0, irisVentes = 0, irisHors = 0, octetsIris = 0;
  for (const [insee, e] of [...parCommune].sort()) {
    if (!retenues.has(insee)) continue;
    const z = zonesCommune.get(insee);
    const agg = A.aggregateCommune({ insee, nom: e.nom, dep, sales: e.sales, dpes: dpes.get(insee) || null,
      indices: { A: indices.get(z.A.idbank), M: indices.get(z.M.idbank) }, zones: z, periode, genere, iris: indexIris.get(insee) || null });
    if (!agg) continue;
    if (agg.valeurVerte) nbVV++;
    if (agg.irisCouverture) {
      const cv = agg.irisCouverture;
      nbIris++; irisPublies += cv.publies; irisVentes += cv.ventes; irisHors += cv.hors;
      // commune mal couverte (code de commune DVF ≠ millésime IGN, commune nouvelle…) : signalée, le contrôle global reste départemental
      if (cv.ventes >= 50 && cv.hors / cv.ventes > 1 - A.IRIS_MIN_AFFECTATION) warn(`IRIS ${insee} : ${cv.hors} ventes hors contours sur ${cv.ventes}`);
      octetsIris += Buffer.byteLength(JSON.stringify(agg.iris));
    }
    aggs.push([insee, agg]);
  }
  const affectation = irisVentes ? 1 - irisHors / irisVentes : 1;
  if (irisVentes >= 100 && affectation < A.IRIS_MIN_AFFECTATION)
    throw new Error(`IRIS ${dep} : ${(affectation * 100).toFixed(1)} % seulement des ventes des communes découpées affectées à un IRIS (minimum ${A.IRIS_MIN_AFFECTATION * 100} %) : contours incohérents`);
  const dir = path.join(o.out, dep);
  fs.mkdirSync(dir, { recursive: true });
  let nbFichiers = 0, octets = 0;
  for (const [insee, agg] of aggs) {
    const json = JSON.stringify(agg);
    fs.writeFileSync(path.join(dir, insee + ".json"), json);
    nbFichiers++; octets += Buffer.byteLength(json);
  }
  if (o.iris !== false) log(`  IRIS ${dep} : ${nbIris} communes, ${irisPublies} IRIS publiés, ${(affectation * 100).toFixed(1)} % des ventes affectées (${irisHors} hors contours), ${mo(octetsIris)} de champ iris`);
  log(`  ${dep} : ${nbFichiers} fichiers (${mo(octets)}), ${nbVV} avec valeur verte, agrégation ${hms(Date.now() - ta)}, total ${hms(Date.now() - t)}`);
  return { dep, ok: true, communes: nbFichiers, ventes: sales.length, octets, periode,
    iris: { communes: nbIris, publies: irisPublies, ventes: irisVentes, hors: irisHors, octets: octetsIris, ms: irisMs } };
}

// ---- meta.json -----------------------------------------------------------------------------------------------------------
// Recalculé en scannant le dossier de sortie. source : signature DVF ; null → on garde celle du meta existant ;
// garderSource : on garde celle du meta existant même si `source` est fourni (exécution partielle locale).
// sansIris : données produites avec --no-iris (développement) ; marqué dans meta.json, garde.js en refuse la publication.
// sourceImposee : `source` telle quelle, même null (fusion --base : signature de l'archive précédente, sinon aucune).
function ecrireMeta(out, genere, periodes, source = null, { garderSource = false, sansIris = false, sourceImposee = false } = {}) {
  const deps = fs.existsSync(out) ? fs.readdirSync(out, { withFileTypes: true }).filter(d => d.isDirectory()).map(d => d.name).sort() : [];
  let communes = 0;
  const reels = [];
  for (const d of deps) {
    const n = fs.readdirSync(path.join(out, d)).filter(f => f.endsWith(".json")).length;
    if (n) { communes += n; reels.push(d); }
  }
  const fichierMeta = path.join(out, "meta.json");
  let prev = {};
  try { prev = JSON.parse(fs.readFileSync(fichierMeta, "utf8")); } catch { /* pas de meta précédent */ }
  if (prev.periode) periodes = [...periodes, prev.periode];
  const periode = periodes.length ? { debut: periodes.map(p => p.debut).sort()[0], fin: periodes.map(p => p.fin).sort().pop() } : null;
  const src = sourceImposee ? source || null : (garderSource && prev.source) || source || prev.source || null;
  fs.mkdirSync(out, { recursive: true });
  const meta = { v: A.FORMAT_VERSION, genere, periode, communes, departements: reels };
  if (src) meta.source = src;
  if (sansIris || (prev.sansIris && garderSource)) meta.sansIris = true; // un partiel local fusionné avec un dossier sans IRIS le reste
  fs.writeFileSync(fichierMeta, JSON.stringify(meta));
  return { communes, departements: reels.length };
}

// ---- Programme -----------------------------------------------------------------------------------------------------------
async function main(argv = process.argv.slice(2)) {
  const o = parseArgs(argv);
  o.cacheInsee = new Map();
  if (o.aide) { console.log("node scripts/communes/build.js [--deps 69,01] [--out data/communes] [--no-dpe] [--tolerer-dpe] [--no-iris] [--years 2021,2022]"); return 0; }
  const deps = o.deps && o.deps.length ? o.deps : tousDepartements();
  const genere = new Date().toISOString().slice(0, 10);
  log(`Départements : ${deps.length} (${deps.join(",")}) ; sortie : ${o.out} ; DPE : ${o.dpe ? (o.tolererDpe ? "oui (tolérés absents)" : "oui") : "non"}`);
  const annees = await reseau.anneesDvf(o.years);
  log(`Années DVF : ${annees.join(", ")}`);
  let source = null;
  try { source = await reseau.signatureDvf(annees); } catch (e) { warn("signature des sources DVF indisponible : " + e.message); }

  const resultats = [];
  for (const dep of deps) {
    try { resultats.push(await traiterDepartement(dep, o, annees, genere)); }
    catch (e) { warn(`Département ${dep} en échec : ${e.stack || e.message}`); resultats.push({ dep, ok: false, erreur: e.message, communes: 0, ventes: 0, octets: 0 }); }
  }

  const echecs = resultats.filter(r => !r.ok);
  const vides = resultats.filter(r => r.vide);
  const total = resultats.reduce((s, r) => s + r.communes, 0);
  const octets = resultats.reduce((s, r) => s + r.octets, 0);
  const meta = ecrireMeta(o.out, genere, resultats.filter(r => r.periode).map(r => r.periode), source, { garderSource: !!o.deps, sansIris: o.iris === false });
  sampleMem();
  log("== Récapitulatif ==");
  log(`${resultats.length - echecs.length - vides.length} départements traités, ${vides.length} sans données DVF, ${echecs.length} en échec`);
  log(`${total} fichiers écrits cette fois (${mo(octets)}) ; meta.json : ${meta.communes} communes dans ${meta.departements} départements`);
  log(`Durée ${hms(Date.now() - t0)} ; mémoire maximale (RSS) ${mo(rssMax)}`);
  for (const r of echecs) log(`ÉCHEC ${r.dep} : ${r.erreur}`);
  let code = echecs.length ? 1 : 0;
  // Aucun fichier du tout alors que des départements étaient demandés : URL ou format changés, il ne faut pas publier du vide.
  if (!total && resultats.length && !echecs.length) { warn("aucune commune produite"); code = 1; }
  return code;
}

if (require.main === module) main().then(c => { process.exitCode = c; }, e => { console.error(e); process.exitCode = 1; });
module.exports = { tousDepartements, parseArgs, ecrireMeta, traiterDepartement, reseau, main, SANS_DVF };
