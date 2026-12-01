// Tension locative d'une commune (Investir, à côté du zonage A/B/C, et onglet Commune) : zone tendue, logements vacants, résidences
// secondaires, résidences principales louées (dont HLM), évolution de la population, et (onglet Commune) rotation des ventes DVF.
// Aucun indice synthétique : chaque indicateur est affiché avec son millésime, sa source et un repère (ville, département, France).
//
// Sources :
// - Zone tendue : « Liste des communes selon le zonage TLV » du ministère de la Transition écologique (data.gouv.fr, jeu
//   657c88da2947e13be0597058, Licence Ouverte 2.0), à jour du décret n° 2025-1267 du 22/12/2025 ; API tabulaire data.gouv (CORS « * »),
//   interrogée commune par commune comme le zonage A/B/C (js/encadrement.js). La ressource la plus récente du jeu est retrouvée par l'API
//   des jeux de données, et les colonnes (code commune, zonage le plus récent) par le profil de la ressource : un nouveau fichier publié
//   par le ministère (autre identifiant, colonne « CODGEO26 », nouvelle colonne de zonage) est pris sans modifier le code.
//   (La liste du simulateur DILA, sans CORS, est en retard : elle ignore le décret de décembre 2025.)
// - INSEE, recensement de la population (API Melodi, sans clé, CORS : l'origine est renvoyée, y compris « null » en file://), Licence
//   Ouverte : DS_RP_SERIE_HISTORIQUE (population, logements par catégorie) et DS_RP_LOGEMENT_PRINC (statut d'occupation des résidences
//   principales). Codes géographiques sans millésime (« COM-59350 ») : l'API répond dans la géographie la plus récente (« 2026-COM-… »),
//   tous millésimes du recensement ramenés à cette géographie (communes fusionnées comprises). Arrondissements : « ARM-75111 ».
// - Rotation : ventes DVF par année du fichier de la commune (data/communes, onglet Commune seulement) rapportées au parc de logements.
// Fonctions pures préfixées ten… exportées pour les tests (tests/tension.test.js) ; réseau et DOM protégés.

const TEN_MELODI = "https://api.insee.fr/melodi/data/";
const TEN_ZT_JEU = "https://www.data.gouv.fr/api/1/datasets/657c88da2947e13be0597058/";
const TEN_ZT_RES = "efe71da1-15f8-4526-bcb8-5b9a9419c58c"; // « Zonage TLV » (décret du 22/12/2025) : repli si l'API des jeux échoue
const TEN_ZT_PAGE = "https://www.data.gouv.fr/datasets/liste-des-communes-selon-le-zonage-tlv-1";
const TEN_TABULAR = "https://tabular-api.data.gouv.fr/api/resources/";
const TEN_TTL = 30 * 864e5;      // recensement : publication annuelle
const TEN_TTL_ZT = 7 * 864e5;    // zonage : quelques révisions par décennie, mais vérifié chaque semaine
// Encadrement de l'évolution des loyers à la relocation (loi du 6 juillet 1989, art. 18 ; décret n° 2017-1198 prorogé chaque année,
// en dernier lieu par le décret n° 2026-644 du 20/07/2026) : communes « zone tendue » d'agglomération seulement. À revoir chaque été.
const TEN_RELOC = { fin: "2027-07-31", decret: "décret n° 2026-644 du 20 juillet 2026", source: "https://www.anil.org/analyse-juridique-encadrement-evolution-loyers-zones-tendues/" };
const TEN_TIMEOUT = 20000;
const TEN_PETIT_PARC = 50;       // en dessous : pourcentages très sensibles à quelques logements
// Écart (en points) en deçà duquel une valeur est dite « proche » du repère, par indicateur (affiché dans la méthode).
const TEN_SEUILS = { vac: 0.5, rs: 1, loc: 2 };
const TEN_SP_URL = "https://www.service-public.fr/particuliers/vosdroits/R49131"; // simulateur officiel « zone tendue »
const TEN_PLM = [[75101, 75120, "75056", "Paris"], [69381, 69389, "69123", "Lyon"], [13201, 13216, "13055", "Marseille"]];
// Statut d'occupation (TSH) des résidences principales, DS_RP_LOGEMENT_PRINC.
const TEN_TSH = { "100": "prop", "200": "loc", "211": "prive", "212_222": "meuble", "221": "hlm", "300": "gratuit", "_T": "rp" };
const TEN_OCS = { _T: "log", DW_MAIN: "rp", DW_SEC_DW_OCC: "rs", DW_VAC: "vac" };

// ---------- Pures ----------

const tenEsc = s => String(s ?? "").replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const tenValide = c => /^([0-9]{5}|2[AB][0-9]{3})$/.test(String(c || ""));
// Pourcentage affiché : « 8,0 % » ; signe facultatif (« +0,4 % ») ; « – » si absent.
function tenPct(v, { dec = 1, signe = false } = {}) {
  if (v == null || !Number.isFinite(v)) return "–";
  const r = Math.round(v * 10 ** dec) / 10 ** dec;
  const t = Math.abs(r).toLocaleString("fr-FR", { minimumFractionDigits: dec, maximumFractionDigits: dec }) + " %";
  return (signe ? (r > 0 ? "+" : r < 0 ? "−" : "") : r < 0 ? "−" : "") + t;
}
const tenNb = v => v == null || !Number.isFinite(v) ? "–" : Math.round(v).toLocaleString("fr-FR");
// Part en % (null si le dénominateur est nul ou absent).
const tenPart = (a, b) => Number.isFinite(a) && Number.isFinite(b) && b > 0 ? 100 * a / b : null;

// Département d'un code INSEE (2A/2B conservés, 3 caractères pour 97x).
const tenDep = insee => { const c = String(insee || ""); return c.startsWith("97") ? c.slice(0, 3) : c.slice(0, 2); };
// Arrondissement de Paris, Lyon ou Marseille → { code, nom } de la ville ; sinon null.
function tenParent(insee) {
  if (!/^\d{5}$/.test(String(insee || ""))) return null;
  const n = Number(insee);
  for (const [a, b, code, nom] of TEN_PLM) if (n >= a && n <= b) return { code, nom };
  return null;
}
// Territoires interrogés, dans l'ordre d'affichage : { cle, role, lib }. Le département est omis quand il se confond avec la ville
// (Paris) ; Mayotte est interrogée comme les autres (l'API ne renvoie rien : « non couvert »).
function tenGeos(insee) {
  const c = String(insee || "").toUpperCase();
  if (!tenValide(c)) return [];
  const p = tenParent(c), dep = tenDep(c), out = [];
  if (p) {
    out.push({ cle: "ARM-" + c, role: "cible", lib: "Arrondissement" });
    out.push({ cle: "COM-" + p.code, role: "ville", lib: p.nom });
    if (p.code !== "75056") out.push({ cle: "DEP-" + dep, role: "dep", lib: `Département (${dep})` });
  } else {
    out.push({ cle: "COM-" + c, role: "cible", lib: "Commune" });
    if (c !== "75056") out.push({ cle: "DEP-" + dep, role: "dep", lib: `Département (${dep})` });
  }
  out.push({ cle: "FRANCE-F", role: "france", lib: "France" });
  return out;
}
// URL Melodi d'un jeu pour plusieurs territoires (paramètre GEO répété), avec filtres fixes.
function tenMelodiUrl(ds, geos) {
  const g = geos.map(x => "GEO=" + encodeURIComponent(x.cle || x)).join("&");
  const f = ds === "DS_RP_SERIE_HISTORIQUE" ? "RP_MEASURE=POP&RP_MEASURE=DWELLINGS"
    : "RP_MEASURE=DWELLINGS&OCS=DW_MAIN&TDW=_T&CARS=_T&BUILD_END=_T&NRG_SRC=_T&CARPARK=_T&NOR=_T&L_STAY=_T";
  return `${TEN_MELODI}${ds}?${g}&${f}&maxResult=1000`;
}
// « 2026-COM-59350 » → { cle: "COM-59350", geoAn: 2026 }.
function tenGeoCle(g) {
  const m = /^(?:(\d{4})-)?(.+)$/.exec(String(g || ""));
  return { cle: m ? m[2] : "", geoAn: m && m[1] ? Number(m[1]) : null };
}
// Observations Melodi → { geoAn, par: { cle: { annee: { champ: valeur } } } }. Une observation dont une dimension autre que celles
// attendues n'est pas « _T » est ignorée (robuste à l'ajout d'une ventilation). kind : "serie" | "logement".
function tenParseObs(json, kind) {
  const obs = json && Array.isArray(json.observations) ? json.observations : null;
  if (!obs) throw new Error("réponse INSEE inattendue");
  const cles = kind === "serie" ? ["GEO", "FREQ", "TIME_PERIOD", "RP_MEASURE", "OCS"] : ["GEO", "FREQ", "TIME_PERIOD", "RP_MEASURE", "OCS", "TSH"];
  const par = {};
  let geoAn = null;
  for (const o of obs) {
    const d = o && o.dimensions, m = o && o.measures;
    if (!d || !m) continue;
    if (Object.keys(d).some(k => !cles.includes(k) && d[k] !== "_T")) continue;
    const mesure = m.OBS_VALUE_NIVEAU || Object.values(m)[0];
    const v = mesure && Number(mesure.value);
    if (!Number.isFinite(v)) continue;
    let champ = null;
    if (kind === "serie") {
      if (d.RP_MEASURE === "POP" && (d.OCS === "_T" || d.OCS == null)) champ = "pop";
      else if (d.RP_MEASURE === "DWELLINGS") champ = TEN_OCS[d.OCS] || null;
    } else if (d.RP_MEASURE === "DWELLINGS" && d.OCS === "DW_MAIN") champ = TEN_TSH[d.TSH] || null;
    if (!champ) continue;
    const g = tenGeoCle(d.GEO), an = Number(d.TIME_PERIOD);
    if (!g.cle || !Number.isInteger(an)) continue;
    if (g.geoAn) geoAn = Math.max(geoAn || 0, g.geoAn);
    ((par[g.cle] = par[g.cle] || {})[an] = par[g.cle][an] || {})[champ] = v;
  }
  return { geoAn, par };
}
// Dernière année où `champ` est renseigné ; et l'année de référence d'une évolution : la plus récente au moins 5 ans avant
// (l'INSEE ne compare les recensements depuis 2006 que sur des périodes d'au moins 5 ans).
// Une valeur nulle (0) est ignorée : Melodi renvoie 0 pour des années où l'arrondissement n'était pas recensé (ex. 1968).
function tenDerniere(parAn, champ) {
  const ans = Object.keys(parAn || {}).map(Number).filter(a => parAn[a][champ] > 0).sort((a, b) => b - a);
  return ans.length ? ans[0] : null;
}
function tenAnRef(parAn, champ, an1) {
  const ans = Object.keys(parAn || {}).map(Number).filter(a => a <= an1 - 5 && parAn[a][champ] > 0).sort((a, b) => b - a);
  return ans.length ? ans[0] : null;
}
// Indicateurs d'un territoire. serie / logement : résultats de tenParseObs (logement peut manquer). Valeurs en % (non arrondies).
function tenIndicateurs(serie, logement, cle) {
  const s = (serie && serie.par && serie.par[cle]) || {}, l = (logement && logement.par && logement.par[cle]) || {};
  const out = { an: null, log: null, vac: null, rs: null, anPrec: null, vacPrec: null, anLog: null, rp: null, loc: null, hlm: null, pop: null };
  const an = tenDerniere(s, "log");
  if (an != null) {
    const x = s[an];
    Object.assign(out, { an, log: x.log, vac: tenPart(x.vac, x.log), rs: tenPart(x.rs, x.log) });
    const a0 = tenAnRef(s, "log", an);
    if (a0 != null) { out.anPrec = a0; out.vacPrec = tenPart(s[a0].vac, s[a0].log); }
  }
  const anL = tenDerniere(l, "rp");
  if (anL != null) {
    const x = l[anL];
    Object.assign(out, { anLog: anL, rp: x.rp, loc: tenPart(x.loc, x.rp), hlm: tenPart(x.hlm, x.rp) });
  }
  const a1 = tenDerniere(s, "pop");
  if (a1 != null) {
    const a0 = tenAnRef(s, "pop", a1);
    const p1 = s[a1].pop, p0 = a0 != null ? s[a0].pop : null;
    out.pop = { an1: a1, p1, an0: a0, p0, evo: null, evoAn: null };
    if (p0 > 0 && p1 > 0) {
      out.pop.evo = 100 * (p1 / p0 - 1);
      out.pop.evoAn = 100 * (Math.pow(p1 / p0, 1 / (a1 - a0)) - 1);
    }
  }
  return out;
}
const tenArr1 = v => Math.round(v * 10) / 10;
// Comparaison neutre de deux valeurs, sur les valeurs AFFICHÉES (arrondies au dixième) : "proche" | "plus" | "moins" | null.
function tenComparer(v, ref, seuil) {
  if (v == null || ref == null || !Number.isFinite(v) || !Number.isFinite(ref)) return null;
  const d = tenArr1(tenArr1(v) - tenArr1(ref));
  return Math.abs(d) < seuil ? "proche" : d > 0 ? "plus" : "moins";
}
// Écart en points entre deux valeurs affichées : « +2,4 points », « −1,1 point ».
function tenPoints(v, ref) {
  const d = tenArr1(tenArr1(v) - tenArr1(ref)), a = Math.abs(d);
  return `${d > 0 ? "+" : d < 0 ? "−" : ""}${a.toLocaleString("fr-FR", { minimumFractionDigits: 1, maximumFractionDigits: 1 })} point${a >= 2 ? "s" : ""}`;
}
// Phrases de lecture neutres : comparaison de chaque indicateur au repère (ville, sinon département, sinon France).
// ind : indicateurs de la cible ; ref : { ind, lib, court } du repère (lib : « du département (59) » ; court : « département (59) »).
function tenLecture(ind, ref) {
  if (!ind) return [];
  const out = [], r = ref && ref.ind;
  const cmp = (nom, k) => {
    const v = ind[k], rv = r[k], c = tenComparer(v, rv, TEN_SEUILS[k]);
    if (!c) return;
    if (c === "proche") out.push(`${nom} est proche de celle ${ref.lib} (${tenPct(v)} contre ${tenPct(rv)}).`);
    else out.push(`${nom} est ${c === "plus" ? "supérieure" : "inférieure"} à celle ${ref.lib} (${tenPct(v)} contre ${tenPct(rv)}, ${tenPoints(v, rv)}).`);
  };
  if (r) {
    cmp("La part de logements vacants", "vac");
    cmp("La part de résidences secondaires", "rs");
    cmp("La part de résidences principales louées", "loc");
  }
  const p = ind.pop;
  if (p && p.evoAn != null) {
    const stable = tenArr1(p.evoAn) === 0;
    let t = `Entre ${p.an0} et ${p.an1}, la population ${stable ? "est restée stable" : p.evoAn > 0 ? "a augmenté" : "a diminué"}${stable ? "" : ` de ${tenPct(Math.abs(p.evoAn))} par an en moyenne`}`;
    const rp = r && r.pop && r.pop.evoAn != null && r.pop.an0 === p.an0 && r.pop.an1 === p.an1 ? r.pop.evoAn : null;
    if (rp != null) t += ` (${ref.court} : ${tenPct(rp, { signe: true })} par an)`;
    out.push(t + ".");
  }
  return out;
}
// Code interrogé pour le zonage : la ville pour un arrondissement (le zonage est publié par commune).
const tenZtCode = insee => { const p = tenParent(insee); return p ? p.code : String(insee || "").toUpperCase(); };
// Ressource du zonage la plus récente d'après l'API du jeu : CSV dont le titre contient « zonage TLV » (ou « TVLH »).
// → { id, maj, perime } ou null ; perime : le jeu a été modifié après ce fichier.
function tenZtRessource(jeu) {
  const l = (jeu && Array.isArray(jeu.resources) ? jeu.resources : [])
    .filter(r => r && r.id && /csv/i.test(String(r.format || "")) && /zonage\s*(tlv|tvlh)/i.test(String(r.title || ""))) // TVLH : nom de la taxe réformée en 2027
    .sort((a, b) => String(b.last_modified || "").localeCompare(String(a.last_modified || "")));
  if (!l.length) return null;
  const maj = String(l[0].last_modified || "").slice(0, 10), jeuMaj = String(jeu.last_update || "").slice(0, 10);
  return { id: l[0].id, maj, perime: !!(maj && jeuMaj && jeuMaj > maj) }; // jeu modifié après ce fichier : nouvelle ressource non reconnue ?
}
// Colonnes utiles d'après l'en-tête du fichier : code commune (« CODGEO25 »…) et zonage le plus récent (dernière colonne « Zonage TLV… »,
// les millésimes étant ajoutés à droite). → { code, zone } ou null.
function tenZtColonnes(header) {
  const h = Array.isArray(header) ? header.map(String) : [];
  const code = h.find(c => /^CODGEO/i.test(c));
  const zones = h.filter(c => /^Zonage (TLV|TVLH)/i.test(c));
  return code && zones.length ? { code, zone: zones[zones.length - 1] } : null;
}
// Valeur du zonage → "agglo" (« 1. Zone tendue »), "touristique" (« 2. Zone touristique et tendue »), null (« 3. Non tendue »),
// undefined si la valeur n'est pas reconnue (format changé : rien n'est affirmé).
function tenZtCategorie(v) {
  const t = String(v ?? "").trim();
  if (/^1\b/.test(t) || /^zone tendue$/i.test(t)) return "agglo";
  if (/^2\b/.test(t) || /touristique/i.test(t)) return "touristique";
  if (/^3\b/.test(t) || /non tendue/i.test(t)) return null;
  return undefined;
}
// Ligne de la ressource → { cat, valeur, colonne } ; null si la commune est absente du fichier.
function tenZtLigne(row, cols) {
  if (!row || !cols) return null;
  const valeur = row[cols.zone];
  return { cat: tenZtCategorie(valeur), valeur: String(valeur ?? ""), colonne: cols.zone };
}
// Encadrement de l'évolution des loyers à la relocation en vigueur à la date `auj` (décret annuel) ?
const tenRelocActif = (auj = new Date()) => {
  const d = auj instanceof Date ? auj : new Date(auj);
  const iso = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  return iso <= TEN_RELOC.fin;
};
// Rotation : ventes DVF moyennes par année COMPLÈTE de la période du fichier (appartements + maisons) / logements du recensement.
// data : fichier de la commune (FORMAT.md : periode, types.A|M.annees[{ annee, n }]) ; logements : parc total ; anLog : millésime.
// → null ou { taux (%), ventesAn, an0, an1, nAnnees, logements, anLog }.
function tenRotation(data, logements, anLog) {
  if (!data || !data.periode || !data.types || !(logements > 0)) return null;
  const { debut, fin } = data.periode;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(debut)) || !/^\d{4}-\d{2}-\d{2}$/.test(String(fin))) return null;
  const parAn = new Map();
  for (const t of ["A", "M"]) for (const a of (data.types[t] && data.types[t].annees) || []) {
    const y = Number(a && a.annee), n = Number(a && a.n);
    if (!Number.isInteger(y) || !Number.isFinite(n)) continue;
    parAn.set(y, (parAn.get(y) || 0) + n);
  }
  // periode.debut / fin sont les dates de mutation extrêmes du département (FORMAT.md) : une année commencée le 4 janvier ou finie le
  // 30 décembre est complète (pas d'acte les jours fériés). Tolérance : 15 jours en janvier, 7 jours en décembre (période chargée en actes).
  const completes = [...parAn.keys()].filter(y => debut <= `${y}-01-15` && fin >= `${y}-12-24`).sort((a, b) => a - b);
  if (!completes.length) return null;
  const total = completes.reduce((s, y) => s + parAn.get(y), 0);
  const ventesAn = total / completes.length;
  return { taux: 100 * ventesAn / logements, ventesAn, an0: completes[0], an1: completes[completes.length - 1], nAnnees: completes.length, logements, anLog: anLog ?? null };
}
// Message d'erreur Melodi lisible.
function tenErreurInsee(status, texte) {
  if (status === 400 && /aucun territoire/i.test(String(texte || ""))) return "commune absente du recensement (code INSEE modifié par une fusion ?)";
  return "INSEE HTTP " + status;
}

// Modèle des lignes du tableau : [{ lib, unite, val: [valeurs par territoire], fmt }].
function tenLignes(inds) {
  const c = inds[0] || {};
  const suff = an => an != null && c.an != null && an !== c.an ? ` (recensement ${an})` : "";
  return [
    { k: "vac", lib: "Logements vacants", unite: "% des logements", val: inds.map(i => i.vac) },
    { k: "rs", lib: "Résidences secondaires et logements occasionnels", unite: "% des logements", val: inds.map(i => i.rs) },
    { k: "loc", lib: "Résidences principales louées" + suff(c.anLog), unite: "% des résidences principales", val: inds.map(i => i.loc) },
    { k: "hlm", lib: "dont logements sociaux (HLM) loués vides" + suff(c.anLog), unite: "% des résidences principales", val: inds.map(i => i.hlm) },
    { k: "pop", lib: c.pop && c.pop.an0 != null ? `Évolution de la population ${c.pop.an0}–${c.pop.an1}` : "Évolution de la population", unite: "% par an en moyenne", val: inds.map(i => i.pop && i.pop.evoAn), signe: true },
  ];
}

// Repère de comparaison : la ville (arrondissement), sinon le département, sinon la France. geos / inds : mêmes indices.
function tenRef(geos, inds) {
  for (const role of ["ville", "dep", "france"]) {
    const i = (geos || []).findIndex(g => g.role === role);
    if (i < 0 || !inds[i] || inds[i].an == null) continue; // repère sans données : on passe au suivant
    const g = geos[i];
    if (role === "ville") return { ind: inds[i], lib: `de ${g.lib} (ville entière)`, court: g.lib };
    if (role === "dep") { const court = g.lib.replace(/^Département/, "département"); return { ind: inds[i], lib: "du " + court, court }; }
    return { ind: inds[i], lib: "de la France", court: "France" };
  }
  return null;
}

// ---------- Réseau (au mieux : cache local de js/cache.js s'il est présent) ----------

const tenMem = new Map();
// Promesse mémorisée ; retirée en cas d'échec (le bouton « Réessayer » relance).
function tenMemo(cle, fn) {
  if (!tenMem.has(cle)) { const p = fn(); tenMem.set(cle, p); p.catch(() => tenMem.delete(cle)); }
  return tenMem.get(cle);
}
// JSON avec délai ; erreur lisible.
async function tenJson(url, erreur = s => "HTTP " + s) {
  const ctl = new AbortController(), t = setTimeout(() => ctl.abort(), TEN_TIMEOUT);
  try {
    const r = await fetch(url, { signal: ctl.signal });
    if (!r.ok) { const txt = await r.text().catch(() => ""); throw new Error(erreur(r.status, txt)); }
    return await r.json();
  } catch (e) {
    throw new Error(e && e.name === "AbortError" ? "délai dépassé" : (e && e.message) || "erreur réseau");
  } finally { clearTimeout(t); }
}
const tenCle = (...p) => typeof cacheKey === "function" ? cacheKey("ten", "v1", ...p) : ["ten", "v1", ...p].join("|");
async function tenCacheLire(cle) { return typeof cacheGet === "function" ? cacheGet(cle) : undefined; }
function tenCacheEcrire(cle, v, ttl) { if (typeof cacheSet === "function") cacheSet(cle, v, ttl).catch(() => {}); }

// Ressource et colonnes du zonage : API du jeu (ressource la plus récente), repli sur l'identifiant connu ; profil (en-tête).
function tenZtSource() {
  return tenMemo("zt-source", async () => {
    const ck = tenCle("zt-source");
    const hit = await tenCacheLire(ck);
    if (hit && hit.id && hit.cols) return hit;
    let res = null;
    try { res = tenZtRessource(await tenJson(TEN_ZT_JEU)); } catch { /* repli ci-dessous */ }
    if (!res) res = { id: TEN_ZT_RES, maj: "", repli: true };
    const prof = await tenJson(`${TEN_TABULAR}${res.id}/profile/`, s => "zonage HTTP " + s);
    const cols = tenZtColonnes(prof && prof.profile && prof.profile.header);
    if (!cols) throw new Error("format du fichier de zonage inattendu");
    const v = { ...res, cols };
    if (!res.repli) tenCacheEcrire(ck, v, TEN_TTL_ZT); // repli : pas figé, l API du jeu sera réinterrogée
    return v;
  });
}
// Zonage d'une commune → { cat, valeur, colonne, maj, absent }.
function tenChargerZone(insee) {
  const code = tenZtCode(insee);
  return tenMemo("zt|" + code, async () => {
    const src = await tenZtSource();
    const ck = tenCle("zt", src.id, code);
    const hit = await tenCacheLire(ck);
    if (hit && "cat" in hit) return hit;
    const j = await tenJson(`${TEN_TABULAR}${src.id}/data/?${encodeURIComponent(src.cols.code)}__exact=${encodeURIComponent(code)}&page_size=1`, s => "zonage HTTP " + s);
    const l = tenZtLigne(j && Array.isArray(j.data) ? j.data[0] : null, src.cols);
    const doute = !!(src.repli || src.perime);
    const v = l ? { ...l, maj: src.maj, doute, absent: false } : { cat: undefined, valeur: "", colonne: src.cols.zone, maj: src.maj, doute, absent: true };
    if (!src.repli) tenCacheEcrire(ck, v, TEN_TTL_ZT);
    return v;
  });
}
// Une requête Melodi → observations. La page 1 ne porte pas toujours `paging.next` : une page pleine (maxResult) déclenche la
// lecture de la suivante (5 pages au plus ; au-delà, erreur plutôt qu'un résultat tronqué en silence).
const TEN_MAX = 1000;
async function tenMelodi(url) {
  const obs = [];
  for (let page = 1; page <= 5; page++) {
    const j = await tenJson(page === 1 ? url : `${url}&page=${page}`, tenErreurInsee);
    if (!j || !Array.isArray(j.observations)) throw new Error("réponse INSEE inattendue");
    obs.push(...j.observations);
    if (j.observations.length < TEN_MAX) return { observations: obs };
  }
  throw new Error("réponse INSEE trop volumineuse");
}
// Recensement des territoires d'une commune → { geos, serie, logement, logementErr } (analysé, mis en cache 30 jours).
// La série historique est indispensable ; le statut d'occupation est facultatif (son échec est signalé à part, avec « Réessayer »).
function tenChargerInsee(insee) {
  const geos = tenGeos(insee);
  const cle = geos.map(g => g.cle).join(",");
  const p = tenMemo("insee|" + cle, async () => {
    const ck = tenCle("rp", cle);
    const hit = await tenCacheLire(ck);
    if (hit && hit.serie && hit.logement) return { geos, ...hit, logementErr: "" };
    const [a, b] = await Promise.allSettled([tenMelodi(tenMelodiUrl("DS_RP_SERIE_HISTORIQUE", geos)), tenMelodi(tenMelodiUrl("DS_RP_LOGEMENT_PRINC", geos))]);
    if (a.status === "rejected") throw a.reason;
    const serie = tenParseObs(a.value, "serie");
    const logement = b.status === "fulfilled" ? tenParseObs(b.value, "logement") : null;
    // Complet seulement : mis en cache 30 jours. Partiel : ni cache, ni mémoire de session (un nouvel essai relance les requêtes).
    if (logement) tenCacheEcrire(ck, { serie, logement }, TEN_TTL);
    else tenMem.delete("insee|" + cle);
    return { geos, serie, logement, logementErr: b.status === "rejected" ? b.reason.message : "" };
  });
  return p;
}

// ---------- Rendu ----------

const TEN_ZT_TEXTE = {
  agglo: {
    badge: "Zone tendue",
    texte: "Commune d'une agglomération de plus de 50 000 habitants où la demande de logements dépasse nettement l'offre. Pour un logement loué vide, le locataire peut donner congé avec un préavis d'un mois. Les logements vacants y sont taxés et la commune peut majorer la taxe d'habitation des résidences secondaires.",
  },
  touristique: {
    badge: "Zone touristique et tendue",
    texte: "Commune hors des grandes agglomérations où le déséquilibre entre l'offre et la demande de logements est particulièrement marqué, souvent en raison des résidences secondaires (catégorie créée en 2023). Les logements vacants y sont taxés et la commune peut majorer la taxe d'habitation des résidences secondaires ; ni le préavis réduit à un mois ni l'encadrement de l'évolution des loyers ne s'y appliquent.",
  },
  non: {
    badge: "Hors zone tendue",
    texte: "La commune n'est pas classée en zone tendue : préavis de droit commun (trois mois pour un logement loué vide, sauf cas particuliers) ; la commune peut toutefois taxer les logements vacants sur délibération.",
  },
};
const tenSeuilTxt = s => `${String(s).replace(".", ",")} point${s >= 2 ? "s" : ""}`;
const tenDateFr = iso => /^\d{4}-\d{2}-\d{2}$/.test(String(iso || "")) ? iso.split("-").reverse().join("/") : "";

function tenZoneHtml(z, insee) {
  if (!z) return "";
  const src = `Zonage « TLV » du ministère de la Transition écologique (<a href="${TEN_ZT_PAGE}" target="_blank" rel="noopener">data.gouv.fr</a>, Licence Ouverte), colonne « ${tenEsc(z.colonne)} »${z.maj ? `, fichier du ${tenEsc(tenDateFr(z.maj))}` : ""}.${z.doute ? " <b>Source peut-être dépassée</b> (fichier de zonage le plus récent non identifié)." : ""} Seule la liste annexée au décret fait foi : <a href="${TEN_SP_URL}" target="_blank" rel="noopener">vérifier sur service-public.fr</a>.`;
  if (z.absent) return `<p class="hint ten-zt">Zone tendue : commune absente du fichier de zonage (code INSEE ${tenEsc(tenZtCode(insee))} créé ou supprimé par une fusion de communes récente ?). ${src}</p>`;
  if (z.cat === undefined) return `<p class="hint ten-zt">Zone tendue : valeur « ${tenEsc(z.valeur)} » non reconnue. ${src}</p>`;
  const t = TEN_ZT_TEXTE[z.cat || "non"];
  let txt = t.texte;
  if (z.cat === "agglo") txt += tenRelocActif()
    ? ` À la relocation, le loyer ne peut pas dépasser celui du précédent locataire (sauf exceptions, aucune pour un logement classé F ou G : ${TEN_RELOC.decret}, baux signés jusqu'au ${tenDateFr(TEN_RELOC.fin)}).`
    : " L'évolution des loyers à la relocation y est en principe encadrée par un décret annuel : vérifiez qu'il a été reconduit.";
  const arr = tenParent(insee) ? ` (statut de ${tenEsc(tenParent(insee).nom)}, publié pour la ville entière)` : "";
  return `<p class="ten-zt"><span class="ten-badge ${z.cat ? "on" : "off"}">${tenEsc(t.badge)}</span>${arr} <span class="hint">${tenEsc(txt)}</span></p><p class="hint">${src}</p>`;
}

function tenTableHtml(r, rotation) {
  const inds = r.geos.map(g => tenIndicateurs(r.serie, r.logement, g.cle));
  const c = inds[0];
  if (!c || c.an == null) return { html: `<p class="hint">Pas de données du recensement pour ce territoire (par exemple Mayotte, absente de ces séries).</p>`, inds, lecture: [] };
  const lignes = tenLignes(inds);
  const geoAn = r.serie.geoAn;
  const cols = r.geos.map(g => `<th scope="col">${tenEsc(g.lib)}</th>`).join("");
  const body = lignes.map(l => `<tr><th scope="row">${tenEsc(l.lib)}<br><span class="hint">${tenEsc(l.unite)}</span></th>${l.val.map((v, i) =>
    `<td data-label="${tenEsc(r.geos[i].lib)}">${i === 0 ? "<b>" : ""}${tenEsc(tenPct(v, { signe: !!l.signe }))}${i === 0 ? "</b>" : ""}</td>`).join("")}</tr>`).join("");
  let h = `<div class="tbl"><table class="ten-tbl"><caption>Recensement de la population ${tenEsc(c.an)} (INSEE)${geoAn ? `, territoires au 1er janvier ${tenEsc(geoAn)}` : ""}</caption>
    <thead><tr><th scope="col">Indicateur</th>${cols}</tr></thead><tbody>${body}</tbody></table></div>`;
  const notes = [];
  notes.push(`${tenEsc(r.geos[0].lib)} : ${tenNb(c.log)} logements en ${tenEsc(c.an)}${c.rp != null ? `, dont ${tenNb(c.rp)} résidences principales` : ""}${c.pop ? ` ; ${tenNb(c.pop.p1)} habitants (population municipale ${tenEsc(c.pop.an1)})` : ""}${c.pop && c.pop.p0 != null ? `, ${tenNb(c.pop.p0)} en ${tenEsc(c.pop.an0)} (${tenEsc(tenPct(c.pop.evo, { signe: true }))} sur la période)` : ""}.`);
  if (c.vacPrec != null) notes.push(`Logements vacants en ${tenEsc(c.anPrec)} : ${tenEsc(tenPct(c.vacPrec))}.`);
  if (c.log != null && c.log < TEN_PETIT_PARC) notes.push(`Moins de ${TEN_PETIT_PARC} logements : quelques logements suffisent à faire varier ces parts de plusieurs points.`);
  if (rotation) notes.push(`<b>Rotation</b> : environ ${tenEsc(tenPct(rotation.taux))} du parc de logements vendu chaque année (${tenNb(rotation.ventesAn)} ventes par an en moyenne ${rotation.nAnnees > 1 ? `de ${rotation.an0} à ${rotation.an1}` : `en ${rotation.an0}`}, rapportées aux ${tenNb(rotation.logements)} logements de ${tenEsc(rotation.anLog)}). Sous-estimée : seules les ventes d'un seul logement sont comptées (DVF, hors ventes en l'état futur d'achèvement et ventes en bloc), et le parc comprend les logements sociaux, rarement vendus ; après une fusion de communes récente, le parc couvre la commune fusionnée.`);
  h += `<ul class="hint ten-notes">${notes.map(n => `<li>${n}</li>`).join("")}</ul>`;
  // Très petit parc : pas de phrases de comparaison (un ou deux logements font l'écart) ; le tableau et l'avertissement suffisent.
  return { html: h, inds, lecture: c.log >= TEN_PETIT_PARC ? tenLecture(c, tenRef(r.geos, inds)) : [] };
}

// Monte le bloc « Tension locative » dans el. opts : { insee, data (fichier commune, pour la rotation), compact (Investir) }.
// La région d'annonce (role="status") est hors du <details> replié : un contenu replié n'est pas rendu, donc pas annoncé.
function tensionRender(el, opts = {}) {
  if (!el || typeof document === "undefined") return;
  const my = (el._tenTok = (el._tenTok || 0) + 1);
  const insee = String(opts.insee || "").toUpperCase();
  if (!tenValide(insee)) { el.innerHTML = ""; return; }
  const uid = "ten" + Math.random().toString(36).slice(2, 7);
  const corps = `<div class="ten-corps" id="${uid}-c" tabindex="-1"><p class="hint">Chargement des indicateurs de tension locative…</p></div>`;
  const statut = `<p class="sr" role="status" aria-live="polite" id="${uid}-s"></p>`;
  el.innerHTML = opts.compact
    ? `<details class="ten ten-compact"><summary>Tension locative de la commune <span class="hint" id="${uid}-r"></span></summary>${corps}</details>${statut}`
    : `<section class="ten" aria-labelledby="${uid}-t"><h3 id="${uid}-t">Tension locative</h3>${corps}</section>${statut}`;
  const $ = s => el.querySelector("#" + uid + s);
  const actif = () => el._tenTok === my && el.isConnected;
  const charger = (relance = false) => {
    $("-c").innerHTML = `<p class="hint">Chargement des indicateurs de tension locative…</p>`;
    Promise.allSettled([tenChargerZone(insee), tenChargerInsee(insee)]).then(([zr, ir]) => {
      if (!actif()) return;
      let h = "";
      const resume = [], erreurs = [];
      if (zr.status === "fulfilled") {
        const z = zr.value;
        h += tenZoneHtml(z, insee);
        if (!z.absent && z.cat !== undefined) resume.push(TEN_ZT_TEXTE[z.cat || "non"].badge);
      } else erreurs.push("zone tendue : " + zr.reason.message);
      if (ir.status === "fulfilled") {
        const r = ir.value;
        if (r.logementErr) erreurs.push("statut d'occupation : " + r.logementErr);
        const c0 = tenIndicateurs(r.serie, r.logement, r.geos[0].cle);
        const rot = opts.data ? tenRotation(opts.data, c0.log, c0.an) : null;
        const t = tenTableHtml(r, rot);
        if (t.lecture.length) h += `<p class="ten-lecture"><b>Lecture</b> : ${t.lecture.map(tenEsc).join(" ")}</p>`;
        h += t.html;
        if (c0.vac != null) resume.push(`vacance ${tenPct(c0.vac)}`);
        h += `<p class="hint ten-src">Indicateurs descriptifs, sans score : ils renseignent sur le parc et la population, pas sur les loyers ni sur le délai de relocation. « Proche » : écart de moins de ${tenSeuilTxt(TEN_SEUILS.vac)} (vacance), ${tenSeuilTxt(TEN_SEUILS.rs)} (résidences secondaires) ou ${tenSeuilTxt(TEN_SEUILS.loc)} (résidences louées) avec le repère. Évolution de la population : taux annuel moyen entre deux recensements distants d'au moins cinq ans. Sources : INSEE, recensement de la population (séries historiques et logement, <a href="https://catalogue-donnees.insee.fr/fr/catalogue/recherche/DS_RP_SERIE_HISTORIQUE" target="_blank" rel="noopener">API Melodi</a>), Licence Ouverte${rot ? " ; DVF (DGFiP, Etalab)" : ""}.</p>`;
      } else erreurs.push("recensement INSEE : " + ir.reason.message);
      if (erreurs.length) h += `<p class="hint ten-err">Indisponible — ${erreurs.map(tenEsc).join(" ; ")}.</p>`;
      $("-c").innerHTML = h;
      if (erreurs.length) {
        const b = document.createElement("button");
        b.type = "button"; b.className = "sec ten-retry"; b.textContent = "Réessayer";
        b.addEventListener("click", () => { $("-s").textContent = "Nouvel essai…"; charger(true); });
        $("-c").appendChild(b);
      }
      if (relance) $("-c").focus({ preventScroll: true }); // le bouton a disparu : le focus reste dans le bloc
      const rr = $("-r"); if (rr) rr.textContent = "· " + [...resume, ...(erreurs.length ? ["en partie indisponible"] : [])].join(" · ");
      $("-s").textContent = erreurs.length ? "Tension locative : données en partie indisponibles." : "Tension locative chargée" + (resume.length ? " : " + resume.join(", ") + "." : ".");
    });
  };
  charger();
}

if (typeof module !== "undefined") {
  module.exports = {
    tenRef, TEN_ZT_TEXTE, TEN_RELOC, TEN_PETIT_PARC, TEN_SEUILS, tenEsc, tenPct, tenNb, tenPart, tenDep, tenParent, tenGeos, tenMelodiUrl,
    tenGeoCle, tenParseObs, tenDerniere, tenAnRef, tenIndicateurs, tenComparer, tenLecture, tenZtCode, tenZtRessource, tenZtColonnes,
    tenZtCategorie, tenZtLigne, tenRelocActif, tenRotation, tenErreurInsee, tenLignes, tenZoneHtml,
    tenMem, tenMelodi, tenChargerInsee, tenZtSource, tenChargerZone, TEN_ZT_RES,
  };
}
