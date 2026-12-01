// Comparateur de communes (vue #/communes, rattachée à l'onglet « Commune ») : prix médian au m² par commune et par type de bien,
// fourchette 25–75 %, volume, évolution sur 1 et 3 ans, fiabilité, écart à la médiane des communes comparées, export CSV, détail
// infra-communal (sections cadastrales, rues ; arrondissements pour Paris, Lyon, Marseille). Sources : fichiers précalculés
// data/communes/<dep>/<insee>.json (scripts/communes/FORMAT.md, lus avec le cache de js/commune.js) et geo.api.gouv.fr (communes, EPCI).
//   #/communes?epci=200093201&insee=59350,62041&type=A&tri=med&sens=desc&detail=59350
// Fonctions pures préfixées ccm… exportées pour les tests (tests/comparateur-communes.test.js) ; DOM protégé par typeof document.

const CCM_GEO = "https://geo.api.gouv.fr";
const CCM_MIN_N = 5;            // statistique non publiée en dessous (pipeline)
const CCM_N_MOYEN = 30;         // en dessous : fiabilité faible (ligne grisée)
const CCM_N_BON = 100;          // à partir de : fiabilité bonne
const CCM_MAX_COMMUNES = 250;   // communes comparées au plus (EPCI compris)
const CCM_MAX_EPCI = 3;
const CCM_CONCURRENCE = 4;      // fichiers chargés en parallèle au plus (pas de rafale)
const CCM_TTL_GEO = 30 * 864e5; // listes de communes d'un EPCI : 30 jours dans le cache IndexedDB
const CCM_TRIS = ["nom", "type", "med", "p25", "medNow", "n", "evo1", "evo3", "ecart", "fiab"];
const CCM_PLM = { "75056": ["Paris", 75101, 20], "69123": ["Lyon", 69381, 9], "13055": ["Marseille", 13201, 16] };
const CCM_TYPES = { A: "Appartement", M: "Maison" };

// ---------- Pures : formats ----------

const ccmEsc = s => String(s ?? "").replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const ccmNf = v => v == null || !Number.isFinite(Number(v)) ? "–" : Math.round(Number(v)).toLocaleString("fr-FR");
const ccmEurM2 = v => v == null || !Number.isFinite(Number(v)) ? "–" : ccmNf(v) + " €/m²";
const ccmPct = v => v == null || !Number.isFinite(v) ? "–" : Math.round(Math.abs(v) * 10) === 0 ? "0,0 %" : (v >= 0 ? "+" : "−") + Math.abs(v).toLocaleString("fr-FR", { minimumFractionDigits: 1, maximumFractionDigits: 1 }) + " %";
const ccmValidInsee = c => /^([0-9]{5}|2[AB][0-9]{3})$/.test(String(c || ""));
const ccmValidEpci = c => /^\d{9}$/.test(String(c || ""));
function ccmDep(insee) { const c = String(insee || ""); return c.startsWith("97") ? c.slice(0, 3) : c.slice(0, 2); }
function ccmDataPath(insee) {
  const c = String(insee || "").trim().toUpperCase();
  return ccmValidInsee(c) ? `data/communes/${ccmDep(c)}/${c}.json` : "";
}

// ---------- Pures : état ↔ URL ----------

const ccmListe = (v, ok, max) => {
  const out = [];
  for (const x of String(v || "").split(",")) {
    const c = x.trim().toUpperCase();
    if (ok(c) && !out.includes(c)) out.push(c);
    if (out.length >= max) break;
  }
  return out;
};
// → { epci:[codes], insee:[codes], type:"AM"|"A"|"M", tri, sens:"asc"|"desc", detail:insee|"" }
function ccmParseQuery(query) {
  const p = new URLSearchParams(String(query || "").replace(/^[#?]/, ""));
  const t = String(p.get("type") || "").toUpperCase();
  const tri = String(p.get("tri") || "");
  const sens = String(p.get("sens") || "");
  const detail = String(p.get("detail") || "").trim().toUpperCase();
  return {
    epci: ccmListe(p.get("epci"), ccmValidEpci, CCM_MAX_EPCI),
    insee: ccmListe(p.get("insee"), ccmValidInsee, CCM_MAX_COMMUNES),
    type: t === "A" || t === "M" ? t : "AM",
    tri: CCM_TRIS.includes(tri) ? tri : "med",
    sens: sens === "asc" ? "asc" : sens === "desc" ? "desc" : (tri === "nom" || tri === "type" ? "asc" : "desc"),
    detail: ccmValidInsee(detail) ? detail : "",
    fiables: p.get("fiables") === "1",
  };
}
// Paramètres par défaut omis (type AM, tri med desc) ; ordre fixe pour des liens stables.
function ccmBuildQuery(s) {
  s = s || {};
  const p = [];
  const ep = (s.epci || []).filter(ccmValidEpci), co = (s.insee || []).filter(ccmValidInsee);
  if (ep.length) p.push("epci=" + ep.join(","));
  if (co.length) p.push("insee=" + co.join(","));
  if (s.type === "A" || s.type === "M") p.push("type=" + s.type);
  const tri = CCM_TRIS.includes(s.tri) ? s.tri : "med";
  const defSens = tri === "nom" || tri === "type" ? "asc" : "desc";
  const sens = s.sens === "asc" || s.sens === "desc" ? s.sens : defSens;
  if (tri !== "med" || sens !== "desc") p.push("tri=" + tri, "sens=" + sens);
  if (ccmValidInsee(s.detail)) p.push("detail=" + s.detail);
  if (s.fiables) p.push("fiables=1");
  return p.join("&");
}
// Lignes affichées : avec « fiables », seulement les médianes d'au moins 30 ventes (les évolutions bruitées des petites communes
// ne remontent plus en tête des tris).
function ccmFiltrer(rows, fiables) {
  if (!fiables) return rows || [];
  return (rows || []).filter(r => r.type && r.med != null && r.n >= CCM_N_MOYEN);
}
function ccmHash(s) { const q = ccmBuildQuery(s); return "#/communes" + (q ? "?" + q : ""); }

// ---------- Pures : communes à charger ----------

// Arrondissements de Paris, Lyon, Marseille (les fichiers DVF sont par arrondissement) ; [] pour une autre commune.
function ccmArrondissements(code) {
  const p = CCM_PLM[code];
  if (!p) return [];
  const [ville, debut, nb] = p, out = [];
  for (let i = 0; i < nb; i++) out.push({ code: String(debut + i), nom: `${ville} ${i + 1}${i ? "e" : "er"} arrondissement` });
  return out;
}
// Codes ajoutés un à un (URL comprise) → [{code, nom}], Paris / Lyon / Marseille remplacés par leurs arrondissements, sans doublon.
function ccmEclaterPlm(codes) {
  const out = [];
  for (const c of codes || []) {
    const arr = ccmArrondissements(c);
    for (const x of arr.length ? arr : [{ code: c, nom: "" }]) if (!out.some(o => o.code === x.code)) out.push(x);
  }
  return out;
}
// Liste geo.api /epcis/{code}/communes → [{code, nom}], communes PLM remplacées par leurs arrondissements.
function ccmMembresEpci(json) {
  const out = [];
  for (const c of Array.isArray(json) ? json : []) {
    const code = String(c && c.code || "").toUpperCase();
    if (!ccmValidInsee(code)) continue;
    const arr = ccmArrondissements(code);
    if (arr.length) out.push(...arr); else out.push({ code, nom: String(c.nom || code) });
  }
  return out;
}
// Communes comparées : communes ajoutées une à une puis membres des EPCI (dans l'ordre), sans doublon, plafonnées.
// manuelles : [{code, nom}] ; epcis : [{code, nom, membres:[{code, nom}] | null}] → { liste:[{code, nom, sources:[…]}], tronque }
function ccmCommunes(manuelles, epcis, max = CCM_MAX_COMMUNES) {
  const m = new Map();
  const add = (c, src) => {
    if (!c || !ccmValidInsee(c.code)) return;
    const e = m.get(c.code);
    if (e) { if (!e.sources.includes(src)) e.sources.push(src); if (!e.nom && c.nom) e.nom = c.nom; return; }
    m.set(c.code, { code: c.code, nom: c.nom || "", sources: [src] });
  };
  for (const c of manuelles || []) add(c, "manuel");
  for (const e of epcis || []) for (const c of e.membres || []) add(c, "epci:" + e.code);
  const liste = [...m.values()];
  return { liste: liste.slice(0, max), tronque: Math.max(0, liste.length - max) };
}

// ---------- Pures : statistiques ----------

// « 2024-Q3 » → index de trimestre (année × 4 + trimestre − 1) ; null si illisible.
function ccmQIndex(q) {
  const m = /^(\d{4})-Q([1-4])$/.exec(String(q || ""));
  return m ? Number(m[1]) * 4 + Number(m[2]) - 1 : null;
}
// Fenêtre de `nb` trimestres finissant au trimestre d'index `fin` (inclus) : moyenne des médianes trimestrielles pondérée par
// le nombre de ventes (trimestres publiés seulement : n ≥ 5 et médiane présente). → { med, n, nq } ; med null si aucun trimestre.
function ccmFenetre(trimestres, fin, nb = 4) {
  let s = 0, n = 0, nq = 0;
  for (const t of trimestres || []) {
    const i = ccmQIndex(t && t.q);
    if (i == null || i > fin || i <= fin - nb) continue;
    if (!(t.n >= CCM_MIN_N) || !Number.isFinite(t.med)) continue;
    s += t.med * t.n; n += t.n; nq++;
  }
  return { med: n ? s / n : null, n, nq };
}
// Évolution sur `ans` années : 4 derniers trimestres de la série vs les 4 trimestres finissant `ans` ans plus tôt.
// → { pct, med0, med1, n0, n1, fiable } ; null si la série est trop courte ou si une fenêtre a moins de 5 ventes publiées.
// fiable : au moins 30 ventes et 3 trimestres publiés dans chaque fenêtre.
function ccmEvolution(trimestres, ans) {
  const idx = (trimestres || []).map(t => ccmQIndex(t && t.q)).filter(i => i != null);
  if (!idx.length || !(ans > 0)) return null;
  const fin = Math.max(...idx), debut = Math.min(...idx), fin0 = fin - 4 * ans;
  if (fin0 - 3 < debut) return null; // la fenêtre de référence sortirait de la série
  const a = ccmFenetre(trimestres, fin0), b = ccmFenetre(trimestres, fin);
  if (a.med == null || b.med == null || a.n < CCM_MIN_N || b.n < CCM_MIN_N || a.med <= 0) return null;
  return { pct: (b.med / a.med - 1) * 100, med0: a.med, med1: b.med, n0: a.n, n1: b.n,
    fiable: a.n >= CCM_N_MOYEN && b.n >= CCM_N_MOYEN && a.nq >= 3 && b.nq >= 3 };
}
// Niveau de fiabilité selon le nombre de ventes de la médiane affichée.
function ccmFiabilite(n) {
  if (!(n >= CCM_MIN_N)) return { k: "nulle", rang: 0, label: "Données insuffisantes" };
  if (n < CCM_N_MOYEN) return { k: "faible", rang: 1, label: "Faible" };
  if (n < CCM_N_BON) return { k: "moyenne", rang: 2, label: "Moyenne" };
  return { k: "bonne", rang: 3, label: "Bonne" };
}
function ccmMediane(vals) {
  const s = (vals || []).filter(Number.isFinite).sort((a, b) => a - b);
  if (!s.length) return null;
  const i = (s.length - 1) / 2;
  return (s[Math.floor(i)] + s[Math.ceil(i)]) / 2;
}

// Lignes du tableau. entrees : [{code, nom, statut:"attente"|"ok"|"absent"|"erreur", data, erreur}] ; type : "AM" | "A" | "M".
// Une ligne par commune et par type ; commune sans fichier ou en erreur : une seule ligne (type null).
// Médiane « actuelle » : ventes des 24 derniers mois de la période (`recent`) ; medNow : la même, actualisée par l'indice INSEE-Notaires.
function ccmLignes(entrees, type = "AM") {
  const types = type === "A" || type === "M" ? [type] : ["A", "M"];
  const rows = [];
  for (const e of entrees || []) {
    const nom = (e.data && e.data.nom) || e.nom || e.code;
    if (e.statut !== "ok" || !e.data || !e.data.types) { rows.push({ insee: e.code, nom, type: null, statut: e.statut || "attente", erreur: e.erreur || "", n: null, fiab: ccmFiabilite(0) }); continue; }
    for (const ty of types) {
      const t = e.data.types[ty];
      if (!t) { rows.push({ insee: e.code, nom, type: ty, statut: "sans", n: 0, med: null, p25: null, p75: null, medNow: null, evo1: null, evo3: null, fiab: ccmFiabilite(0) }); continue; }
      const r = t.recent || {};
      const pub = r.n >= CCM_MIN_N && Number.isFinite(r.med);
      rows.push({
        insee: e.code, nom, type: ty, statut: "ok", n: Number.isFinite(r.n) ? r.n : 0,
        med: pub ? r.med : null, p25: pub ? r.p25 ?? null : null, p75: pub ? r.p75 ?? null : null,
        medNow: Number.isFinite(r.medNow) ? r.medNow : null,
        nTout: (t.tout && t.tout.n) || 0, medTout: t.tout && Number.isFinite(t.tout.med) ? t.tout.med : null,
        evo1: ccmEvolution(t.trimestres, 1), evo3: ccmEvolution(t.trimestres, 3),
        fiab: ccmFiabilite(r.n), periode: e.data.periode || null,
      });
    }
  }
  return ccmEcarts(rows);
}
// Écart de chaque ligne à la médiane des médianes du même type (communes de fiabilité au moins moyenne ; à défaut, toutes).
function ccmEcarts(rows) {
  const ref = {};
  for (const ty of ["A", "M"]) {
    const ok = rows.filter(r => r.type === ty && r.med != null);
    const solides = ok.filter(r => r.n >= CCM_N_MOYEN);
    ref[ty] = ok.length >= 2 ? ccmMediane((solides.length >= 2 ? solides : ok).map(r => r.med)) : null;
  }
  for (const r of rows) r.ecart = r.med != null && ref[r.type] ? (r.med / ref[r.type] - 1) * 100 : null;
  rows.ref = ref;
  return rows;
}

// Valeur de tri d'une ligne ; null = absente (toujours en fin de liste).
function ccmCle(r, k) {
  switch (k) {
    case "nom": return r.nom || r.insee;
    case "type": return r.type ? CCM_TYPES[r.type] : null;
    case "evo1": return r.evo1 ? r.evo1.pct : null;
    case "evo3": return r.evo3 ? r.evo3.pct : null;
    case "fiab": return r.type ? r.fiab.rang * 1e7 + (r.n || 0) : null;
    default: return r[k] ?? null;
  }
}
// Valeur indicative (peu de ventes) ? Pour les tris par évolution et par écart, elles passent après les valeurs fiables, sinon les
// petites communes (+40 % sur 20 ventes) occuperaient la tête du classement.
function ccmIndicatif(r, k) {
  if (k === "evo1" || k === "evo3") return !!(r[k] && !r[k].fiable);
  if (k === "ecart") return !(r.n >= CCM_N_MOYEN);
  return false;
}
// Tri stable ; valeurs absentes en fin quel que soit le sens ; pour evo1, evo3 et ecart, valeurs indicatives après les fiables ;
// égalité départagée par nom puis type. Ne modifie pas l'entrée.
function ccmTrier(rows, key = "med", sens = "desc") {
  const k = CCM_TRIS.includes(key) ? key : "med", sgn = sens === "asc" ? 1 : -1;
  const txt = (a, b) => String(a).localeCompare(String(b), "fr", { sensitivity: "base", numeric: true });
  return (rows || []).map((r, i) => ({ r, i })).sort((a, b) => {
    const va = ccmCle(a.r, k), vb = ccmCle(b.r, k);
    const na = va == null || va === "", nb = vb == null || vb === "";
    if (na !== nb) return na ? 1 : -1;
    if (!na) { const ia = ccmIndicatif(a.r, k), ib = ccmIndicatif(b.r, k); if (ia !== ib) return ia ? 1 : -1; }
    if (!na) {
      const c = typeof va === "number" && typeof vb === "number" ? va - vb : txt(va, vb);
      if (c) return c * sgn;
    }
    return txt(a.r.nom || "", b.r.nom || "") || String(a.r.type || "").localeCompare(String(b.r.type || "")) || a.i - b.i;
  }).map(x => x.r);
}
// Tri générique d'une petite liste (quartiers, sections, rues) par clé numérique ou texte ; absentes en fin ; pour les prix (med,
// medNow), éléments de moins de 30 ventes (n connu) après les autres, comme dans le tableau principal.
function ccmTrierListe(list, key, sens = "desc") {
  const sgn = sens === "asc" ? 1 : -1;
  const peu = r => (key === "med" || key === "medNow") && Number.isFinite(r.n) && r.n < CCM_N_MOYEN;
  return (list || []).map((r, i) => ({ r, i })).sort((a, b) => {
    const va = a.r[key], vb = b.r[key];
    const na = va == null || va === "", nb = vb == null || vb === "";
    if (na !== nb) return na ? 1 : -1;
    if (na) return a.i - b.i;
    const pa = peu(a.r), pb = peu(b.r);
    if (pa !== pb) return pa ? 1 : -1;
    const c = typeof va === "number" && typeof vb === "number" ? va - vb : String(va).localeCompare(String(vb), "fr", { numeric: true });
    return c ? c * sgn : a.i - b.i;
  }).map(x => x.r);
}

// Détail infra-communal d'une commune pour un type : quartiers IRIS (format v3), sections cadastrales et rues
// → { iris:[{c, nom, n, med, medNow}], irisEtat:"ok"|"non-decoupee"|"a-regenerer", sections:[{s, n, med}], rues:[{voie, n, med}] }.
// irisEtat : "a-regenerer" pour un fichier v2 (publié avant le lot 9 bis), "non-decoupee" pour une commune v3 sans IRIS.
function ccmInfra(data, type) {
  const ty0 = type === "M" ? "M" : "A";
  const nb = v => v == null || !Number.isFinite(Number(v)) ? null : Number(v);
  const iris = (data && Array.isArray(data.iris) ? data.iris : []).filter(z => z && z[ty0] && Number(z[ty0].n) > 0).map(z => {
    const s = z[ty0], n = Number(s.n);
    return { c: String(z.c || ""), nom: String(z.nom || z.c || ""), n, med: n >= CCM_MIN_N ? nb(s.med) : null, medNow: n >= CCM_MIN_N ? nb(s.medNow) : null };
  });
  const irisEtat = data && Array.isArray(data.iris) ? "ok" : data && Number(data.v) >= 3 ? "non-decoupee" : "a-regenerer";
  return { iris, irisEtat, ...ccmInfraCadastre(data, type) };
}
function ccmInfraCadastre(data, type) {
  const ty = type === "M" ? "M" : "A";
  const sections = ((data && data.sections) || []).map(x => {
    const st = (x && x[ty]) || {};
    const n = Number.isFinite(st.n) ? st.n : 0;
    return { s: String(x.s), n, med: n >= CCM_MIN_N && Number.isFinite(st.med) ? st.med : null };
  }).filter(x => x.n > 0);
  const t = data && data.types && data.types[ty];
  const rues = ((t && t.rues) || []).map(r => ({ voie: String(r.voie || ""), n: r.n || 0, med: Number.isFinite(r.med) ? r.med : null }));
  return { sections, rues };
}

// ---------- Pures : export CSV ----------

const ccmArr = v => v == null || !Number.isFinite(v) ? null : Math.round(v * 10) / 10;
function ccmCsvColonnes() {
  return [
    { h: "Code INSEE", get: r => r.insee },
    { h: "Commune", get: r => r.nom },
    { h: "Type", get: r => r.type ? CCM_TYPES[r.type] : "" },
    { h: "Statut", get: r => ({ ok: "", sans: "aucune vente de ce type", absent: "pas de données", erreur: "erreur de chargement", attente: "non chargé" })[r.statut] ?? "" },
    { h: "Médiane 24 mois (€/m²)", get: r => r.med ?? null },
    { h: "P25 (€/m²)", get: r => r.p25 ?? null },
    { h: "P75 (€/m²)", get: r => r.p75 ?? null },
    { h: "Médiane actualisée (€/m²)", get: r => r.medNow ?? null },
    { h: "Ventes 24 mois", get: r => r.type ? r.n : null },
    { h: "Évolution 1 an (%)", get: r => ccmArr(r.evo1 && r.evo1.pct) },
    { h: "Évolution 1 an fiable", get: r => r.evo1 ? (r.evo1.fiable ? "oui" : "non") : "" },
    { h: "Évolution 3 ans (%)", get: r => ccmArr(r.evo3 && r.evo3.pct) },
    { h: "Évolution 3 ans fiable", get: r => r.evo3 ? (r.evo3.fiable ? "oui" : "non") : "" },
    { h: "Écart à la médiane des communes (%)", get: r => ccmArr(r.ecart) },
    { h: "Fiabilité", get: r => r.type ? r.fiab.label : "" },
  ];
}
function ccmCsv(rows) {
  const build = typeof expBuildCsv === "function" ? expBuildCsv : require("./export.js").expBuildCsv;
  return build(ccmCsvColonnes(), rows || []);
}

// ---------- Pures : file de chargement limitée ----------

// Exécute worker(item) pour chaque élément, `concurrence` à la fois au plus, dans l'ordre. Ne lance plus rien dès que actif()
// renvoie false. surResultat(item, {ok, valeur|erreur}, faits, total) après chaque élément. → Promise de [{ok, valeur|erreur}]
// (undefined pour les éléments non lancés). Une erreur d'un élément n'interrompt pas les autres.
function ccmFile(items, worker, { concurrence = CCM_CONCURRENCE, actif = () => true, surResultat = null } = {}) {
  const list = Array.from(items || []), res = new Array(list.length);
  let suivant = 0, faits = 0;
  const lane = async () => {
    while (suivant < list.length && actif()) {
      const i = suivant++;
      try { res[i] = { ok: true, valeur: await worker(list[i], i) }; }
      catch (e) { res[i] = { ok: false, erreur: e }; }
      faits++;
      if (surResultat && actif()) { try { surResultat(list[i], res[i], faits, list.length); } catch { /* rendu : n'interrompt pas la file */ } }
    }
  };
  const n = Math.max(1, Math.min(concurrence | 0 || 1, list.length));
  return Promise.all(Array.from({ length: list.length ? n : 0 }, lane)).then(() => res);
}

// ---------- Pures : rendu du tableau ----------

const CCM_COLS = [
  { k: "nom", lab: "Commune" },
  { k: "type", lab: "Type" },
  { k: "med", lab: "Médiane 24 mois" },
  { k: "p25", lab: "Fourchette 25–75 %", tri: "premier quartile de la fourchette" },
  { k: "medNow", lab: "Médiane actualisée" },
  { k: "n", lab: "Ventes (24 mois)" },
  { k: "evo1", lab: "Évolution 1 an" },
  { k: "evo3", lab: "Évolution 3 ans" },
  { k: "ecart", lab: "Écart à la médiane" },
  { k: "fiab", lab: "Fiabilité" },
];
const ccmEvoCell = e => !e ? `<span class="hint" title="Moins de ${CCM_MIN_N} ventes dans une des périodes comparées">–</span>`
  : `<span class="${e.fiable ? "" : "ccmpeu"}" title="${ccmEsc(`${ccmNf(e.med0)} → ${ccmNf(e.med1)} €/m² (${ccmNf(e.n0)} puis ${ccmNf(e.n1)} ventes)${e.fiable ? "" : " ; peu de ventes : indicatif"}`)}">${ccmEsc(ccmPct(e.pct))}${e.fiable ? "" : "<sup aria-hidden=\"true\">*</sup><span class=\"sr\"> (peu de ventes, indicatif)</span>"}</span>`;
// « INSEE 59350 » : un code commune INSEE ressemble à un code postal (Lille : INSEE 59350, codes postaux 59000 à 59800).
const ccmInseeLib = insee => `<abbr title="Code officiel géographique de la commune (INSEE), différent du code postal">INSEE</abbr> ${ccmEsc(insee)}`;
function ccmTableHtml(rows, tri, sens) {
  const aria = k => tri === k ? (sens === "asc" ? "ascending" : "descending") : "none";
  const gl = { p25: "fourchette", medNow: "actualisee", med: "mediane" }; // info-bulles « ? » (js/glossaire.js), hors du bouton de tri
  const th = c => `<th scope="col" aria-sort="${aria(c.k)}"><button type="button" class="ccmsort" data-sort="${c.k}">${c.lab}<span aria-hidden="true">${tri === c.k ? (sens === "asc" ? " ▲" : " ▼") : ""}</span></button>${gl[c.k] && typeof glossBtn === "function" ? glossBtn(gl[c.k]) : ""}</th>`;
  const body = rows.map(r => {
    // Code INSEE (pas un code postal : « Lille 59350 » prêtait à confusion), libellé explicite.
    const lien = `<a href="#/commune?insee=${encodeURIComponent(r.insee)}&amp;type=${r.type === "M" ? "M" : "A"}" title="Ouvrir le marché de la commune">${ccmEsc(r.nom)}</a>${r.nom !== r.insee ? ` <span class="hint">${ccmInseeLib(r.insee)}</span>` : ""}`;
    if (!r.type) {
      const msg = { absent: "Pas de données (moins de 5 ventes, Alsace-Moselle ou Mayotte)", erreur: "Erreur de chargement" + (r.erreur ? ` (${ccmEsc(r.erreur)})` : ""), attente: "Chargement…" }[r.statut] || "–";
      return `<tr class="ccmfaible ccm-${ccmEsc(r.statut)}"><th scope="row" data-label="Commune">${lien}</th><td data-label="État" colspan="${CCM_COLS.length - 1}">${msg}</td></tr>`;
    }
    const cls = r.fiab.rang <= 1 ? ` class="ccmfaible"` : "";
    const fiab = `${ccmEsc(r.fiab.label)}${r.fiab.rang <= 1 && r.n > 0 ? ` <span class="hint">(${ccmNf(r.n)} vente${r.n > 1 ? "s" : ""})</span>` : ""}`;
    return `<tr${cls}><th scope="row" data-label="Commune">${lien}</th>
      <td data-label="Type">${ccmEsc(CCM_TYPES[r.type])}</td>
      <td data-label="Médiane 24 mois" class="ccmnum">${r.med != null ? `<b>${ccmEsc(ccmEurM2(r.med))}</b>` : `<span class="hint">${r.statut === "sans" ? "aucune vente" : `moins de ${CCM_MIN_N} ventes`}</span>`}</td>
      <td data-label="Fourchette 25–75 %" class="ccmnum">${r.p25 != null && r.p75 != null ? `${ccmEsc(ccmNf(r.p25))} à ${ccmEsc(ccmNf(r.p75))}` : "–"}</td>
      <td data-label="Médiane actualisée" class="ccmnum">${ccmEsc(ccmEurM2(r.medNow))}</td>
      <td data-label="Ventes (24 mois)" class="ccmnum">${ccmEsc(ccmNf(r.n))}</td>
      <td data-label="Évolution 1 an" class="ccmnum">${ccmEvoCell(r.evo1)}</td>
      <td data-label="Évolution 3 ans" class="ccmnum">${ccmEvoCell(r.evo3)}</td>
      <td data-label="Écart à la médiane" class="ccmnum">${ccmEsc(ccmPct(r.ecart))}</td>
      <td data-label="Fiabilité">${fiab}</td></tr>`;
  }).join("");
  return `<table class="comtbl ccmtbl" id="ccmTbl"><caption class="sr">Comparaison des prix au m² par commune et type de bien ; les en-têtes de colonne sont des boutons de tri</caption>
    <thead><tr>${CCM_COLS.map(th).join("")}</tr></thead><tbody>${body}</tbody></table>`;
}
function ccmPetitTableHtml(id, list, cols, tri, sens, caption) {
  const aria = k => tri === k ? (sens === "asc" ? "ascending" : "descending") : "none";
  const th = c => c.sort === false ? `<th scope="col">${c.lab}</th>` : `<th scope="col" aria-sort="${aria(c.k)}"><button type="button" class="ccmsort" data-sort="${c.k}">${c.lab}<span aria-hidden="true">${tri === c.k ? (sens === "asc" ? " ▲" : " ▼") : ""}</span></button></th>`;
  // lignes grisées : médiane non publiée, ou moins de 30 ventes (fiabilité faible, comme le tableau principal)
  const body = ccmTrierListe(list, tri, sens).map(r => `<tr${r.med == null || r.n < CCM_N_MOYEN ? ` class="ccmfaible"` : ""}>${cols.map((c, i) => {
    const v = c.k === "med" ? (r.med != null ? ccmEsc(ccmEurM2(r.med)) : `<span class="hint">moins de ${CCM_MIN_N} ventes</span>`) : c.k === "n" ? ccmEsc(ccmNf(r.n))
      : c.k === "medNow" ? ccmEsc(ccmEurM2(r.medNow)) : ccmEsc(r[c.k]);
    return i === 0 ? `<th scope="row" data-label="${ccmEsc(c.lab)}">${v}</th>` : `<td data-label="${ccmEsc(c.lab)}"${c.k !== cols[0].k ? ` class="ccmnum"` : ""}>${v}</td>`;
  }).join("")}</tr>`).join("");
  return `<table class="comtbl ccmtbl" id="${id}"><caption class="sr">${ccmEsc(caption)}</caption><thead><tr>${cols.map(th).join("")}</tr></thead><tbody>${body}</tbody></table>`;
}

if (typeof module !== "undefined") {
  module.exports = {
    CCM_MIN_N, CCM_N_MOYEN, CCM_N_BON, CCM_MAX_COMMUNES, CCM_CONCURRENCE, CCM_TRIS, ccmPct, ccmValidInsee, ccmValidEpci, ccmDataPath,
    ccmParseQuery, ccmBuildQuery, ccmHash, ccmArrondissements, ccmEclaterPlm, ccmMembresEpci, ccmCommunes, ccmQIndex, ccmFenetre, ccmEvolution,
    ccmFiabilite, ccmMediane, ccmLignes, ccmFiltrer, ccmEcarts, ccmTrier, ccmTrierListe, ccmInfra, ccmCsvColonnes, ccmCsv, ccmFile, ccmTableHtml,
    ccmPetitTableHtml, ccmInseeLib,
  };
}

// ---------------------------------------------------------------------------
// Interface (navigateur uniquement)
// ---------------------------------------------------------------------------
if (typeof document !== "undefined") {
  let ccmRouteTok = 0;
  const ccmFichiers = new Map();   // repli si js/commune.js n'expose pas son cache : insee → promesse
  const ccmEpciCache = new Map();  // code EPCI → promesse { code, nom, membres }
  let ccmRendu = null;             // { host, query } de la vue rendue : conservée au retour depuis l'onglet Commune

  const ccmVueActive = () => document.body.dataset.view === "communes" && String(location.hash).startsWith("#/communes");

  async function ccmFetchJson(url) {
    const ctl = new AbortController(), t = setTimeout(() => ctl.abort(), 20000);
    try {
      const r = await fetch(url, { signal: ctl.signal });
      if (r.status === 404) return null;
      if (!r.ok) throw new Error("HTTP " + r.status);
      return await r.json();
    } catch (e) {
      throw new Error(e && e.name === "AbortError" ? "délai dépassé" : (e && e.message) || "erreur réseau");
    } finally { clearTimeout(t); }
  }
  // Fichier d'une commune : cache partagé avec l'onglet Commune (window.comFetchCommune) ; sinon cache local équivalent.
  function ccmFichier(insee) {
    if (typeof window.comFetchCommune === "function") return window.comFetchCommune(insee);
    if (!ccmFichiers.has(insee)) {
      const p = ccmFetchJson(ccmDataPath(insee)).then(j => {
        if (j == null) return { statut: "absent" };
        if (typeof j !== "object" || !j.types) throw new Error("fichier de données invalide");
        return { statut: "ok", data: j };
      });
      ccmFichiers.set(insee, p);
      p.catch(() => ccmFichiers.delete(insee));
    }
    return ccmFichiers.get(insee);
  }
  // Données geo.api : cache IndexedDB (js/cache.js) si disponible.
  function ccmGeoJson(url) {
    if (typeof cacheFetchJson === "function") return cacheFetchJson(url, CCM_TTL_GEO, { nom: "geo.api", init: { signal: AbortSignal.timeout(20000) } });
    return ccmFetchJson(url).then(j => { if (j == null) throw new Error("HTTP 404"); return j; });
  }
  function ccmEpci(code) {
    if (!ccmEpciCache.has(code)) {
      const p = Promise.all([
        ccmGeoJson(`${CCM_GEO}/epcis/${code}?fields=nom,code`),
        ccmGeoJson(`${CCM_GEO}/epcis/${code}/communes?fields=nom,code`),
      ]).then(([e, l]) => {
        const membres = ccmMembresEpci(l);
        if (!membres.length) throw new Error("aucune commune");
        return { code, nom: (e && e.nom) || "EPCI " + code, membres };
      });
      ccmEpciCache.set(code, p);
      p.catch(() => ccmEpciCache.delete(code));
    }
    return ccmEpciCache.get(code);
  }
  async function ccmSuggereCommunes(t) {
    const f = "&fields=nom,code,codesPostaux,codeDepartement";
    if (/^\d{5}$/.test(t)) {
      const [a, b] = await Promise.all([
        ccmFetchJson(`${CCM_GEO}/communes?codePostal=${t}${f}&limit=10`).catch(() => []),
        ccmFetchJson(`${CCM_GEO}/communes?codePostal=${t}&type=arrondissement-municipal${f}&limit=10`).catch(() => []),
      ]);
      return Array.isArray(b) && b.length ? b : Array.isArray(a) ? a : [];
    }
    const j = await ccmFetchJson(`${CCM_GEO}/communes?nom=${encodeURIComponent(t)}${f}&boost=population&limit=8`);
    return Array.isArray(j) ? j : [];
  }
  async function ccmSuggereEpci(t) {
    if (/^\d{9}$/.test(t)) { const j = await ccmFetchJson(`${CCM_GEO}/epcis/${t}?fields=nom,code`); return j ? [j] : []; }
    const j = await ccmFetchJson(`${CCM_GEO}/epcis?nom=${encodeURIComponent(t)}&fields=nom,code&limit=8`);
    return Array.isArray(j) ? j : [];
  }
  function ccmBoutonReessayer(host, fn, texte = "Réessayer") {
    const b = document.createElement("button");
    b.type = "button"; b.className = "sec comretry"; b.textContent = texte;
    b.addEventListener("click", fn);
    host.appendChild(b);
    return b;
  }

  // Combobox accessible (input + listbox) : chercher(texte) → [{…}], libelle(o) → HTML, choisir(o).
  function ccmCombobox(input, list, msg, { chercher, libelle, choisir }) {
    let opts = [], active = -1, timer = null, tok = 0;
    const fermer = () => { list.hidden = true; list.innerHTML = ""; input.setAttribute("aria-expanded", "false"); input.removeAttribute("aria-activedescendant"); opts = []; active = -1; };
    const activer = i => {
      active = i;
      [...list.children].forEach((li, k) => li.setAttribute("aria-selected", k === i ? "true" : "false"));
      if (i >= 0) { input.setAttribute("aria-activedescendant", list.id + "-" + i); const li = list.children[i]; if (li && li.scrollIntoView) li.scrollIntoView({ block: "nearest" }); }
      else input.removeAttribute("aria-activedescendant");
    };
    const pick = o => { fermer(); clearTimeout(timer); ++tok; choisir(o); };
    async function suggere() {
      const my = ++tok, t = input.value.trim();
      if (t.length < 2) { fermer(); return; }
      let res;
      try { res = await chercher(t); }
      catch (e) { if (my === tok && ccmVueActive()) msg.textContent = "Recherche indisponible (" + e.message + "). Réessayez dans un instant."; return; }
      if (my !== tok || !ccmVueActive() || document.activeElement !== input) return;
      msg.textContent = res.length ? `${res.length} proposition${res.length > 1 ? "s" : ""}.` : "Aucun résultat.";
      opts = res;
      list.innerHTML = res.map((o, i) => `<li id="${list.id}-${i}" role="option" aria-selected="false" data-i="${i}">${libelle(o)}</li>`).join("");
      list.hidden = !res.length; input.setAttribute("aria-expanded", res.length ? "true" : "false"); active = -1;
    }
    // Toute frappe périme les propositions affichées : Entrée ne choisit jamais une proposition d'une saisie précédente.
    input.addEventListener("input", () => { clearTimeout(timer); ++tok; fermer(); timer = setTimeout(suggere, 250); });
    input.addEventListener("keydown", async e => {
      if (e.key === "ArrowDown" && opts.length) { e.preventDefault(); activer((active + 1) % opts.length); }
      else if (e.key === "ArrowUp" && opts.length) { e.preventDefault(); activer((active - 1 + opts.length) % opts.length); }
      else if (e.key === "Enter") {
        e.preventDefault();
        if (opts.length) { pick(opts[active >= 0 ? active : 0]); return; }
        const t = input.value.trim();
        if (t.length < 2) { if (t) formErreurChamp(input, "Choisissez une proposition dans la liste."); return; }
        // Entrée avant l'arrivée des propositions : recherche immédiate, première proposition retenue
        clearTimeout(timer);
        const my = ++tok;
        let res = [];
        try { res = await chercher(t); } catch (err) { if (my === tok && ccmVueActive()) msg.textContent = "Recherche indisponible (" + err.message + "). Réessayez dans un instant."; return; }
        if (my !== tok || !ccmVueActive() || input.value.trim() !== t) return;
        if (res.length) pick(res[0]); else formErreurChamp(input, "Aucune proposition pour cette saisie.");
      }
      else if (e.key === "Escape") fermer();
    });
    input.addEventListener("blur", () => {
      clearTimeout(timer); ++tok; setTimeout(fermer, 150);
      // texte saisi sans choisir de proposition : message inline (effacé dès la correction, js/formulaires.js)
      setTimeout(() => { if (ccmVueActive() && document.activeElement !== input && input.value.trim()) formErreurChamp(input, "Choisissez une proposition dans la liste, ou videz le champ."); }, 250);
    });
    list.addEventListener("mousedown", e => {
      const li = e.target.closest("li[data-i]");
      if (li) { e.preventDefault(); pick(opts[Number(li.dataset.i)]); }
    });
  }

  function routeComparateurCommunes(query) {
    const host = document.getElementById("ccmView");
    if (!host) return;
    // Retour (Précédent) sur le même état : la vue rendue est conservée (pas de nouveau chargement).
    if (ccmRendu && ccmRendu.host === host && ccmRendu.query === query && host.querySelector("#ccmOut")) {
      if (ccmRendu.reprendre) ccmRendu.reprendre(); // chargements interrompus en quittant la vue
      const t0 = host.querySelector("#ccmTitle"); if (t0) t0.focus({ preventScroll: true });
      return;
    }
    const rt = ++ccmRouteTok;
    const actif = () => rt === ccmRouteTok && ccmVueActive();
    const S = ccmParseQuery(query);
    const manuelles = ccmEclaterPlm(S.insee); // insee=75056 (lien saisi à la main) : les 20 arrondissements
    const epcis = S.epci.map(code => ({ code, nom: "", membres: null, erreur: "" }));
    const entrees = new Map();     // insee → { code, nom, statut, data, erreur }
    let detailTri = { iris: { k: "med", s: "desc" }, sections: { k: "med", s: "desc" }, rues: { k: "med", s: "desc" } }, detailType = S.type === "M" ? "M" : "A";

    host.innerHTML = `
      <h2 id="ccmTitle" tabindex="-1">Comparer des communes</h2>
      <p class="hint">Prix médian au m² des ventes des 24 derniers mois (DVF), fourchette, volume et évolution, commune par commune et par type de bien. Ajoutez des communes une à une ou toutes celles d'une intercommunalité. Le lien de la page conserve la sélection. <a href="#/commune">Marché détaillé d'une commune</a></p>
      <div class="ccmform">
        <div class="ccmchamp">
          <label for="ccmCom">Ajouter une commune (nom ou code postal)</label>
          <div class="comac"><input id="ccmCom" type="text" role="combobox" aria-autocomplete="list" aria-expanded="false" aria-controls="ccmComList" aria-describedby="ccmMsg" autocomplete="off" inputmode="search"><ul id="ccmComList" class="ccmlist" role="listbox" aria-label="Communes proposées" hidden></ul></div>
        </div>
        <div class="ccmchamp">
          <label for="ccmEpci">Ajouter toutes les communes d'une intercommunalité (EPCI)</label>
          <div class="comac"><input id="ccmEpci" type="text" role="combobox" aria-autocomplete="list" aria-expanded="false" aria-controls="ccmEpciList" aria-describedby="ccmMsg" autocomplete="off" inputmode="search" placeholder="Ex. Métropole Européenne de Lille"><ul id="ccmEpciList" class="ccmlist" role="listbox" aria-label="Intercommunalités proposées" hidden></ul></div>
        </div>
        <p class="hint" id="ccmMsg" role="status"></p>
        <div id="ccmSel"></div>
        <div class="comtype" role="group" aria-label="Type de bien">
          <button type="button" class="sec" data-type="AM" aria-pressed="${S.type === "AM"}">Appartements et maisons</button>
          <button type="button" class="sec" data-type="A" aria-pressed="${S.type === "A"}">Appartements</button>
          <button type="button" class="sec" data-type="M" aria-pressed="${S.type === "M"}">Maisons</button>
        </div>
        <label class="chk ccmchk"><input type="checkbox" id="ccmFiables"${S.fiables ? " checked" : ""}> Masquer les lignes de moins de ${CCM_N_MOYEN} ventes (fiabilité faible)</label>
      </div>
      <p id="ccmProg" class="hint" aria-live="off"></p>
      <p id="ccmAnnonce" class="sr" role="status"></p>
      <div id="ccmErr"></div>
      <div id="ccmOut"></div>
      <div id="ccmDetail"></div>
      <details class="comdet"><summary>Méthode et limites</summary><ul class="hint">
        <li>Médiane, fourchette 25–75 % et ventes : ventes DVF des 24 derniers mois de la période couverte (mêmes règles que l'onglet Commune : un seul logement, hors VEFA et adjudications). Aucune médiane sous ${CCM_MIN_N} ventes. Médiane actualisée : prix ramenés au dernier trimestre de l'indice INSEE-Notaires.</li>
        <li>Évolution : moyenne des médianes trimestrielles (pondérée par le nombre de ventes) des 4 derniers trimestres, comparée à celle des 4 mêmes trimestres 1 an ou 3 ans plus tôt. Trimestres de moins de ${CCM_MIN_N} ventes ignorés ; astérisque : moins de ${CCM_N_MOYEN} ventes ou de 3 trimestres publiés dans une des deux périodes (indicatif). Un effet de composition (plus de petites surfaces vendues, par exemple) peut peser autant que l'évolution des prix.</li>
        <li>Écart à la médiane : écart de la commune à la médiane des médianes des communes comparées (même type de bien ; communes d'au moins ${CCM_N_MOYEN} ventes si possible). Une commune nettement sous la médiane n'est pas forcément une « bonne affaire » : état, typologie et environnement diffèrent.</li>
        <li>Fiabilité : bonne à partir de ${CCM_N_BON} ventes sur 24 mois, moyenne de ${CCM_N_MOYEN} à ${CCM_N_BON - 1}, faible en dessous (ligne grisée).</li>
        <li>Niveau infra-communal (toute la période) : quartiers IRIS de l'INSEE (contours IGN, ventes rattachées par la position de la parcelle ; quartiers d'au moins ${CCM_MIN_N} ventes, communes découpées en IRIS seulement), sections cadastrales et rues ; Paris, Lyon et Marseille sont comparés par arrondissement.</li>
        <li>Statistiques indicatives, pas une expertise.</li></ul></details>`;
    const $c = id => host.querySelector("#" + id);
    const out = $c("ccmOut"), errBox = $c("ccmErr"), msg = $c("ccmMsg"), sel = $c("ccmSel"), prog = $c("ccmProg"), annonce = $c("ccmAnnonce"), det = $c("ccmDetail");
    const comInput = $c("ccmCom"), epciInput = $c("ccmEpci");

    const etat = () => ({ epci: epcis.map(e => e.code), insee: manuelles.map(c => c.code), type: S.type, tri: S.tri, sens: S.sens, detail: S.detail, fiables: S.fiables });
    const sync = () => {
      if (!actif()) return;
      const h = ccmHash(etat());
      try { history.replaceState(null, "", h); } catch { /* sans historique */ }
      ccmRendu = { host, query: h.replace(/^#\/communes\??/, ""), reprendre };
    };
    const reprendre = () => {
      for (const ep of epcis) if (!ep.membres && !ep.erreur) chargerEpci(ep);
      charger();
    };
    const liste = () => ccmCommunes(manuelles, epcis);

    // --- sélection (puces) ---
    function dessinerSelection() {
      const l = liste();
      // bouton focalisé dans les puces : retrouvé après le rendu (même EPCI ou commune ; « Réessayer » → bouton de retrait)
      const fa = document.activeElement && sel.contains(document.activeElement) ? document.activeElement : null;
      const cible = fa && (fa.dataset.epci ? `.ccmx[data-epci="${fa.dataset.epci}"]` : fa.dataset.insee ? `.ccmx[data-insee="${fa.dataset.insee}"]` : fa.classList.contains("ccmvider") ? ".ccmvider" : null);
      const puces = [
        ...epcis.map(e => `<li class="ccmchip"><span>${ccmEsc(e.nom || "EPCI " + e.code)}${e.membres ? ` <span class="hint">(${e.membres.length} communes)</span>` : e.erreur ? ` <span class="hint">(liste indisponible)</span>` : ` <span class="hint">(chargement…)</span>`}</span>${e.erreur ? `<button type="button" class="sec ccmretryepci" data-epci="${ccmEsc(e.code)}">Réessayer</button>` : ""}<button type="button" class="ccmx" data-epci="${ccmEsc(e.code)}" aria-label="Retirer ${ccmEsc(e.nom || "l'EPCI " + e.code)}">×</button></li>`),
        ...manuelles.map(c => { const e = entrees.get(c.code); const nom = (e && e.data && e.data.nom) || c.nom || (e && e.nom) || c.code; return `<li class="ccmchip"><span>${ccmEsc(nom)}</span><button type="button" class="ccmx" data-insee="${ccmEsc(c.code)}" aria-label="Retirer ${ccmEsc(nom)}">×</button></li>`; }),
      ];
      sel.innerHTML = puces.length ? `<ul class="ccmchips" aria-label="Sélection comparée">${puces.join("")}</ul>${puces.length > 1 ? `<button type="button" class="sec ccmvider">Tout retirer</button>` : ""}${l.tronque ? `<p class="hint" role="note">${l.tronque} commune(s) au-delà de ${CCM_MAX_COMMUNES} ne sont pas comparées.</p>` : ""}` : "";
      if (cible) { const b = sel.querySelector(cible); if (b) b.focus(); else comInput.focus(); }
    }
    sel.addEventListener("click", e => {
      const b = e.target.closest("button");
      if (!b) return;
      if (b.classList.contains("ccmretryepci")) { const ep = epcis.find(x => x.code === b.dataset.epci); if (ep) { ep.erreur = ""; dessinerSelection(); chargerEpci(ep); } return; } // focus : bouton de retrait de la puce
      if (b.classList.contains("ccmvider")) { manuelles.length = 0; epcis.length = 0; S.detail = ""; }
      else if (b.dataset.epci) { const i = epcis.findIndex(x => x.code === b.dataset.epci); if (i >= 0) epcis.splice(i, 1); }
      else if (b.dataset.insee) { const i = manuelles.findIndex(x => x.code === b.dataset.insee); if (i >= 0) manuelles.splice(i, 1); }
      else return;
      sync(); dessinerSelection(); charger();
      comInput.focus();
    });

    // --- ajouts ---
    function ajouterCommune(c) {
      formErreurChamp(comInput, null);
      const arr = ccmArrondissements(c.code);
      const deja = new Set(liste().liste.map(x => x.code));
      const aj = (arr.length ? arr : [{ code: String(c.code).toUpperCase(), nom: c.nom }]).filter(x => ccmValidInsee(x.code) && !deja.has(x.code));
      if (deja.size + aj.length > CCM_MAX_COMMUNES) { msg.textContent = `Pas plus de ${CCM_MAX_COMMUNES} communes à la fois.`; return; }
      manuelles.push(...aj);
      comInput.value = "";
      msg.textContent = aj.length ? (arr.length ? `${c.nom} : ${arr.length} arrondissements ajoutés.` : `${c.nom} ajoutée.`) : `${c.nom} est déjà comparée.`;
      sync(); dessinerSelection(); charger();
    }
    function ajouterEpci(o) {
      formErreurChamp(epciInput, null);
      epciInput.value = "";
      if (epcis.some(e => e.code === o.code)) { msg.textContent = `${o.nom} est déjà comparée.`; return; }
      if (epcis.length >= CCM_MAX_EPCI) { msg.textContent = `Pas plus de ${CCM_MAX_EPCI} intercommunalités à la fois.`; return; }
      const ep = { code: o.code, nom: o.nom, membres: null, erreur: "" };
      epcis.push(ep);
      msg.textContent = `${o.nom} : chargement de la liste des communes…`;
      sync(); dessinerSelection(); chargerEpci(ep);
    }
    function chargerEpci(ep) {
      ccmEpci(ep.code).then(r => {
        if (!actif() || !epcis.includes(ep)) return;
        ep.nom = r.nom; ep.membres = r.membres; ep.erreur = "";
        msg.textContent = `${r.nom} : ${r.membres.length} communes.`;
        dessinerSelection(); charger();
      }).catch(e => {
        if (!actif() || !epcis.includes(ep)) return;
        ep.erreur = e.message || "erreur réseau";
        msg.textContent = `Liste des communes de l'intercommunalité indisponible (${ep.erreur}).`;
        dessinerSelection(); charger();
      });
    }
    ccmCombobox(comInput, $c("ccmComList"), msg, {
      chercher: ccmSuggereCommunes,
      libelle: c => `${ccmEsc(c.nom)} <span class="hint">${ccmEsc((c.codesPostaux || [])[0] || "")} · ${ccmEsc(c.codeDepartement || ccmDep(c.code))}</span>`,
      choisir: ajouterCommune,
    });
    ccmCombobox(epciInput, $c("ccmEpciList"), msg, {
      chercher: ccmSuggereEpci,
      libelle: o => `${ccmEsc(o.nom)} <span class="hint">${ccmEsc(o.code)}</span>`,
      choisir: ajouterEpci,
    });

    // --- type de bien ---
    host.querySelectorAll(".comtype button").forEach(b => b.addEventListener("click", () => {
      S.type = b.dataset.type;
      host.querySelectorAll(".comtype button").forEach(x => x.setAttribute("aria-pressed", String(x === b)));
      if (S.type !== "AM") detailType = S.type;
      sync(); dessinerTableau(); dessinerDetail();
    }));
    $c("ccmFiables").addEventListener("change", e => { S.fiables = e.target.checked; sync(); dessinerTableau(); });

    // --- chargement des fichiers (file limitée) ---
    let chargeTok = 0, dessinPrevu = null;
    // rendus espacés pendant le chargement (le focus et le défilement sont restaurés, mais moins de rendus = moins de perturbations)
    const planifierDessin = () => { if (!dessinPrevu) dessinPrevu = setTimeout(() => { dessinPrevu = null; if (actif()) { dessinerTableau(); dessinerDetail(true); } }, 600); };
    function charger() {
      const my = ++chargeTok;
      const l = liste().liste;
      for (const c of l) {
        const e = entrees.get(c.code);
        if (!e) entrees.set(c.code, { code: c.code, nom: c.nom, statut: "attente" });
        else if (!e.nom && c.nom) e.nom = c.nom;
      }
      const aCharger = l.map(c => entrees.get(c.code)).filter(e => e.statut === "attente");
      dessinerTableau(); dessinerDetail();
      if (!aCharger.length) { prog.textContent = ""; return; }
      const total = aCharger.length;
      prog.textContent = `Chargement des données : 0 / ${total} commune${total > 1 ? "s" : ""}…`;
      const indispo = typeof dvfIndisponible === "function" ? dvfIndisponible : () => null;
      const aNommer = [];
      ccmFile(aCharger, e => indispo(null, e.code) ? Promise.resolve({ statut: "absent" }) : ccmFichier(e.code), {
        concurrence: CCM_CONCURRENCE,
        actif: () => my === chargeTok && actif(),
        surResultat: (e, r, faits) => {
          if (r.ok) { e.statut = r.valeur.statut; e.data = r.valeur.data || null; e.erreur = ""; }
          else { e.statut = "erreur"; e.erreur = (r.erreur && r.erreur.message) || "erreur réseau"; }
          if (e.statut !== "ok" && !e.nom) aNommer.push(e);
          prog.textContent = faits < total ? `Chargement des données : ${faits} / ${total} commune${total > 1 ? "s" : ""}…` : "";
          planifierDessin();
        },
      }).then(() => {
        if (my !== chargeTok || !actif()) return;
        clearTimeout(dessinPrevu); dessinPrevu = null;
        dessinerTableau(); dessinerDetail(); dessinerSelection();
        const l2 = liste().liste.map(c => entrees.get(c.code)).filter(Boolean);
        const err = l2.filter(e => e.statut === "erreur").length, abs = l2.filter(e => e.statut === "absent").length;
        annonce.textContent = `${l2.length - err - abs} commune${l2.length - err - abs > 1 ? "s" : ""} chargée${l2.length - err - abs > 1 ? "s" : ""}${abs ? `, ${abs} sans données` : ""}${err ? `, ${err} en erreur` : ""}.`;
        nommer(aNommer.filter(e => !e.nom));
      });
    }

    // Noms des communes sans fichier (codes venus de l'URL) : geo.api, au mieux, par la même file limitée (2 requêtes à la fois),
    // une fois la file principale terminée ; rien en file:// (hors ligne probable) ni après un échec (le code reste affiché).
    const nomsTentes = new Set();
    function nommer(liste) {
      const l = (liste || []).filter(e => !nomsTentes.has(e.code));
      if (!l.length || location.protocol === "file:") return;
      for (const e of l) nomsTentes.add(e.code);
      ccmFile(l, e => {
        const arr = /^(751|6938|132)/.test(e.code) ? "&type=arrondissement-municipal" : "";
        return ccmGeoJson(`${CCM_GEO}/communes?code=${encodeURIComponent(e.code)}${arr}&fields=nom`);
      }, {
        concurrence: 2, actif,
        surResultat: (e, r) => {
          const nom = r.ok && Array.isArray(r.valeur) && r.valeur[0] && r.valeur[0].nom;
          if (!nom) return;
          e.nom = nom;
          const m = manuelles.find(c => c.code === e.code); if (m && !m.nom) m.nom = nom;
          planifierDessin();
        },
      }).then(() => { if (actif()) dessinerSelection(); });
    }

    // --- tableau ---
    function lignes() { return ccmLignes(liste().liste.map(c => entrees.get(c.code)).filter(Boolean), S.type); }
    function dessinerTableau() {
      if (!actif()) return;
      const l = liste().liste;
      if (!l.length) {
        out.innerHTML = `<p class="hint">${epcis.some(e => !e.membres && !e.erreur) ? "Chargement de la liste des communes…" : "Ajoutez au moins une commune ou une intercommunalité pour comparer les prix."}</p>`;
        dessinerErreurs(0);
        return;
      }
      // élément focalisé dans le tableau ou sa barre (bouton de tri, lien de commune, export) et défilement horizontal : restaurés après le rendu
      const fa = document.activeElement && out.contains(document.activeElement) ? document.activeElement : null;
      const focusSel = !fa ? null : fa.dataset && fa.dataset.sort ? `#ccmTbl button[data-sort="${fa.dataset.sort}"]` : fa.id === "ccmCsv" ? "#ccmCsv"
        : fa.matches(".ccmbar p") ? ".ccmbar p" : fa.tagName === "A" && fa.closest("tr") ? `#ccmTbl a[href="${CSS.escape(fa.getAttribute("href"))}"]` : null;
      const sc = out.querySelector(".ccmscroll"), scrollX = sc ? sc.scrollLeft : 0;
      const rows = lignes(), tries = ccmTrier(ccmFiltrer(rows, S.fiables), S.tri, S.sens);
      const masquees = rows.length - tries.length;
      const err = l.map(c => entrees.get(c.code)).filter(e => e && e.statut === "erreur").length;
      dessinerErreurs(err);
      const ref = rows.ref || {};
      const refTxt = ["A", "M"].filter(t => ref[t] && (S.type === "AM" || S.type === t)).map(t => `${t === "A" ? "appartements" : "maisons"} ${ccmEurM2(ref[t])}`).join(", ");
      out.innerHTML = `
        <div class="ccmbar">
          <p class="hint" tabindex="-1">${l.length} commune${l.length > 1 ? "s" : ""}${masquees ? ` (${masquees} ligne${masquees > 1 ? "s" : ""} masquée${masquees > 1 ? "s" : ""} : moins de ${CCM_N_MOYEN} ventes ou pas de données)` : ""}${refTxt ? ` · médiane des communes comparées : ${ccmEsc(refTxt)}` : ""}. Cliquez sur un nom pour ouvrir le marché détaillé de la commune.</p>
          <button type="button" class="sec" id="ccmCsv">Exporter en CSV</button>
        </div>
        <div class="ccmscroll">${ccmTableHtml(tries, S.tri, S.sens)}</div>
        <p class="hint"><sup>*</sup> évolution indicative (peu de ventes), classée après les valeurs fiables dans les tris par évolution et par écart. Lignes grisées : moins de ${CCM_N_MOYEN} ventes sur 24 mois.</p>`;
      const sc2 = out.querySelector(".ccmscroll"); if (sc2 && scrollX) sc2.scrollLeft = scrollX;
      if (focusSel) { const el = out.querySelector(focusSel); if (el) el.focus({ preventScroll: true }); }
    }
    // Message d'erreur de chargement : conteneur persistant hors du tableau, réécrit seulement quand le texte change
    // (role="alert" n'est donc annoncé qu'une fois, et non à chaque tri ou rendu de la file).
    let errTexte = "";
    function dessinerErreurs(err) {
      const local = err && location.protocol === "file:";
      const t = !err ? "" : local ? "Les données par commune ne peuvent pas être lues depuis un fichier local : servez le site avec un serveur local (voir le README, section « Données par commune »)."
        : `${err} commune${err > 1 ? "s" : ""} n'${err > 1 ? "ont" : "a"} pas pu être chargée${err > 1 ? "s" : ""}.`;
      if (t === errTexte) return;
      errTexte = t;
      if (!t) { errBox.innerHTML = ""; return; }
      errBox.innerHTML = `<p class="hint ccmerr" role="alert"><span></span> </p>`;
      errBox.querySelector("span").textContent = t;
      if (!local) ccmBoutonReessayer(errBox.querySelector("p"), () => {
        for (const e of entrees.values()) if (e.statut === "erreur") e.statut = "attente";
        charger();
        const p = out.querySelector(".ccmbar p"); if (p) p.focus(); // le bouton disparaît : le focus reste dans la vue
      }, "Réessayer");
    }
    out.addEventListener("click", e => {
      const b = e.target.closest("button");
      if (!b) return;
      if (b.id === "ccmCsv") {
        const rows = ccmTrier(ccmFiltrer(lignes(), S.fiables), S.tri, S.sens).filter(r => r.statut !== "attente");
        const nom = epcis.length === 1 && !manuelles.length ? "epci-" + epcis[0].code : "communes";
        if (typeof downloadCsv === "function") downloadCsv(`comparateur-${nom}-${typeof expDay === "function" ? expDay() : "export"}.csv`, ccmCsvColonnes(), rows);
        return;
      }
      if (b.dataset.sort && b.closest("#ccmTbl")) {
        const k = b.dataset.sort;
        S.sens = S.tri === k ? (S.sens === "asc" ? "desc" : "asc") : (k === "nom" || k === "type" ? "asc" : "desc");
        S.tri = k;
        sync(); dessinerTableau();
        const nb = out.querySelector(`#ccmTbl button[data-sort="${k}"]`); if (nb) nb.focus();
        const col = CCM_COLS.find(c => c.k === k);
        annonce.textContent = `Tableau trié par ${(col.tri || col.lab).toLowerCase()}${k === "evo1" || k === "evo3" || k === "ecart" ? " (valeurs indicatives en fin de liste)" : ""}, ordre ${S.sens === "asc" ? "croissant" : "décroissant"}.`;
      }
    });

    // --- détail infra-communal ---
    let detailSig = null;
    // auto : rendu déclenché par la file de chargement ; reporté si l'utilisateur est dans le bloc (liste déroulante ouverte…),
    // le rendu final de fin de chargement le rattrape.
    function dessinerDetail(auto) {
      if (!actif()) return;
      if (auto && det.contains(document.activeElement)) return;
      const ok = liste().liste.map(c => entrees.get(c.code)).filter(e => e && e.statut === "ok" && e.data);
      // pas de nouveau rendu si rien n'a changé (la file de chargement redessine souvent : la liste déroulante ouverte resterait stable)
      const sig = JSON.stringify([ok.map(e => e.code), S.detail, detailType, detailTri]);
      if (sig === detailSig) return;
      detailSig = sig;
      if (!ok.length) { det.innerHTML = ""; return; }
      const nomDe = e => e.data.nom || e.nom || e.code;
      const trie = ok.slice().sort((a, b) => nomDe(a).localeCompare(nomDe(b), "fr", { numeric: true }));
      const cur = trie.find(e => e.code === S.detail) || null;
      const focusId = document.activeElement && det.contains(document.activeElement) ? (document.activeElement.id || (document.activeElement.dataset && document.activeElement.dataset.sort && "sort:" + document.activeElement.closest("table").id + ":" + document.activeElement.dataset.sort)) : null;
      let h = `<h3 id="ccmDetTitre">Détail infra-communal</h3>
        <div class="ccmdetform"><div><label for="ccmDetSel">Commune</label><select id="ccmDetSel"><option value="">Choisir une commune</option>${trie.map(e => `<option value="${ccmEsc(e.code)}"${cur === e ? " selected" : ""}>${ccmEsc(nomDe(e))}</option>`).join("")}</select></div>
        <div><label for="ccmDetType">Type de bien</label><select id="ccmDetType"><option value="A"${detailType === "A" ? " selected" : ""}>Appartements</option><option value="M"${detailType === "M" ? " selected" : ""}>Maisons</option></select></div></div>`;
      if (cur) {
        const inf = ccmInfra(cur.data, detailType);
        const pd = typeof periodeTexte === "function" ? periodeTexte(cur.data.periode) : ""; // dates exactes (js/router.js)
        const per = pd ? ` (ventes ${pd})` : cur.data.periode ? ` (ventes ${String(cur.data.periode.debut).slice(0, 4)} à ${String(cur.data.periode.fin).slice(0, 4)})` : "";
        h += `<p class="hint">Quartiers IRIS, sections cadastrales et rues de ${ccmEsc(nomDe(cur))}${ccmEsc(per)}. <a href="#/commune?insee=${encodeURIComponent(cur.code)}&amp;type=${detailType}">Voir la carte des sections</a></p>`;
        h += `<h4>Quartiers (IRIS)</h4>` + (inf.irisEtat === "a-regenerer" ? `<p class="hint">Prix par quartier pas encore disponibles (données publiées avant leur ajout, régénérées à la prochaine mise à jour).</p>`
          : inf.irisEtat === "non-decoupee" ? `<p class="hint">Commune non découpée en quartiers IRIS (en général moins de 5 000 habitants).</p>`
          : inf.iris.length ? `<div class="ccmscroll ccmdet">${ccmPetitTableHtml("ccmIrisTbl", inf.iris, [{ k: "nom", lab: "Quartier (IRIS)" }, { k: "n", lab: "Ventes" }, { k: "med", lab: "Prix médian au m²" }, { k: "medNow", lab: "Prix actualisé" }], detailTri.iris.k, detailTri.iris.s, "Prix médian au m² par quartier IRIS, toute la période")}</div><p class="hint">Toute la période ; quartiers d'au moins ${CCM_MIN_N} ventes ; lignes grisées sous ${CCM_N_MOYEN} ventes.</p>`
          : `<p class="hint">Aucun quartier n'a de vente de ce type publiée.</p>`);
        h += `<h4>Sections cadastrales</h4>` + (inf.sections.length ? `<div class="ccmscroll ccmdet">${ccmPetitTableHtml("ccmSecTbl", inf.sections, [{ k: "s", lab: "Section" }, { k: "n", lab: "Ventes" }, { k: "med", lab: "Prix médian au m²" }], detailTri.sections.k, detailTri.sections.s, "Prix médian au m² par section cadastrale")}</div><p class="hint">Lignes grisées : moins de ${CCM_N_MOYEN} ventes (classées après les autres dans les tris par prix).</p>` : `<p class="hint">Aucune vente de ce type.</p>`);
        h += `<h4>Rues</h4>` + (inf.rues.length ? `<div class="ccmscroll ccmdet">${ccmPetitTableHtml("ccmRueTbl", inf.rues, [{ k: "voie", lab: "Rue" }, { k: "n", lab: "Ventes" }, { k: "med", lab: "Prix médian au m²" }], detailTri.rues.k, detailTri.rues.s, "Prix médian au m² par rue")}</div><p class="hint">Lignes grisées : moins de ${CCM_N_MOYEN} ventes (classées après les autres dans les tris par prix).</p>` : `<p class="hint">Aucune rue d'au moins ${CCM_MIN_N} ventes.</p>`);
      }
      det.innerHTML = h;
      if (focusId) {
        let el = null;
        if (focusId.startsWith("sort:")) { const [, t, k] = focusId.split(":"); el = det.querySelector(`#${t} button[data-sort="${k}"]`); }
        else el = det.querySelector("#" + focusId);
        if (el) el.focus();
      }
    }
    det.addEventListener("change", e => {
      if (e.target.id === "ccmDetSel") { S.detail = e.target.value; sync(); dessinerDetail(); }
      else if (e.target.id === "ccmDetType") { detailType = e.target.value === "M" ? "M" : "A"; dessinerDetail(); }
    });
    det.addEventListener("click", e => {
      const b = e.target.closest("button[data-sort]");
      if (!b) return;
      const id = b.closest("table").id, t = id === "ccmSecTbl" ? "sections" : id === "ccmIrisTbl" ? "iris" : "rues", k = b.dataset.sort, cur = detailTri[t];
      detailTri[t] = { k, s: cur.k === k ? (cur.s === "asc" ? "desc" : "asc") : (k === "s" || k === "voie" || k === "nom" ? "asc" : "desc") };
      dessinerDetail();
    });

    // --- état initial ---
    sync();
    dessinerSelection();
    for (const ep of epcis) chargerEpci(ep);
    charger();
    const titre = $c("ccmTitle");
    if (titre) titre.focus({ preventScroll: false });
  }
  window.routeComparateurCommunes = routeComparateurCommunes;
}
