// Bloc « Gisement de passoires » (P3.3) de la vue Commune : les DPE F et G d'une commune, dédoublonnés par logement,
// avec une valeur estimée (surface × prix au m² de la commune) et l'écart de valeur brut avec les biens D–E (hors travaux).
// Cet écart n'est pas un gain : le coût des travaux n'est déduit que si l'utilisateur en saisit un (€/m², aucun barème inventé).
// Partie « pure » testable sous Node (tests/passoires.test.js) ; l'interface (DOM) n'est activée que dans un navigateur.
// Noms préfixés pas / PAS_ : les scripts classiques partagent la même portée globale.
//
// Point d'entrée : renderPassoires({ insee, data, type, el })
//   insee : code INSEE de la commune ou de l'arrondissement (69383, 75111…) ; vérifié : `code_insee_ban` de l'ADEME vaut bien
//           le code d'arrondissement pour Lyon, Paris et Marseille, ce qui correspond au fichier data/communes/<dep>/<insee>.json.
//   data  : objet JSON de la commune (scripts/communes/FORMAT.md) ou null (liste seule, sans valeur).
//   type  : "A" | "M" (ou "appartement" | "maison").
//   el    : conteneur DOM rempli par le bloc.

const PAS_PAGE = 500;         // lignes par page demandée à l'ADEME
const PAS_CAP = 2000;         // plafond de lignes chargées (le total ADEME reste affiché)
const PAS_SEUIL = 20;         // ventes minimales par groupe (F–G, D–E) pour la décote et l'écart de valeur
const PAS_COUT_MAX = 10000;   // coût de travaux saisi plafonné (€/m²) : au-delà, saisie jugée erronée
const PAS_SELECT = ["numero_dpe", "adresse_ban", "complement_adresse_logement", "complement_adresse_batiment", "nom_residence",
  "numero_etage_appartement", "type_batiment", "surface_habitable_logement", "etiquette_dpe", "etiquette_ges",
  "conso_5_usages_par_m2_ep", "date_etablissement_dpe", "code_departement_ban", "code_insee_ban"];

// --- Type -----------------------------------------------------------------
// "A" | "appartement" → "A" ; "M" | "maison" → "M" ; sinon null.
function pasNormType(type) {
  const t = String(type == null ? "" : type).trim().toLowerCase();
  if (t === "a" || t === "appartement") return "A";
  if (t === "m" || t === "maison") return "M";
  return null;
}
const pasTypeBatiment = type => ({ A: "appartement", M: "maison" })[pasNormType(type)] || null;
const pasTypeLabel = type => ({ A: "appartements", M: "maisons" })[pasNormType(type)] || "";

// --- Requête --------------------------------------------------------------
// Passoires F et G de la commune, pour un type, les plus récentes d'abord. Lève une Error si insee ou type est invalide.
function pasBuildParams(insee, type) {
  const code = String(insee == null ? "" : insee).trim().toUpperCase();
  if (!/^(\d{5}|2[AB]\d{3})$/.test(code)) throw new Error("Code INSEE invalide.");
  const tb = pasTypeBatiment(type);
  if (!tb) throw new Error("Type de bien non pris en charge.");
  const p = new URLSearchParams();
  p.set("code_insee_ban_eq", code);
  p.set("etiquette_dpe_in", "F,G");
  p.set("type_batiment_eq", tb);
  p.set("sort", "-date_etablissement_dpe");
  p.set("size", String(PAS_PAGE));
  p.set("select", PAS_SELECT.join(","));
  return p;
}

// Lecture paginée (suivi de `next`). fetchJson(url) → { total, results, next } ; isStale() → true : une autre demande a pris le relais
// (retourne alors null). Retour : { rows, total, truncated }.
async function pasFetchPages(fetchJson, url, cap = PAS_CAP, isStale = () => false) {
  let rows = [], total = 0;
  while (url) {
    const j = await fetchJson(url);
    if (isStale()) return null;
    total = Number.isFinite(j.total) ? j.total : total;
    const res = Array.isArray(j.results) ? j.results : [];
    rows = rows.concat(res);
    if (rows.length >= cap) { rows = rows.slice(0, cap); break; }
    url = res.length ? j.next || null : null;
  }
  return { rows, total: Math.max(total, rows.length), truncated: total > rows.length };
}

// --- Dates, nombres ---------------------------------------------------------
function pasFrDate(s) {
  const m = String(s || "").match(/^(\d{4})-(\d{2})-(\d{2})/);
  return m ? `${m[3]}/${m[2]}/${m[1]}` : "";
}
const pasNum = v => v == null || v === "" || !Number.isFinite(Number(v)) ? null : Number(v);
const pasSurface = r => { const s = pasNum(r && r.surface_habitable_logement); return s != null && s > 0 ? s : null; };
const pasEtiq = r => String((r && r.etiquette_dpe) || "").trim().toUpperCase();
// Complément affiché et exporté : nettoyé par complementParts (js/rules.js, chargé avant ce fichier ; lu par require sous Node) :
// noms de clients, références de dossier et saisies vides écartés ; étage ajouté s'il est > 0 et absent du complément saisi.
// (La clé de déduplication pasKey garde les valeurs brutes : elle n'est jamais affichée.)
const pasComplementParts = typeof complementParts === "function" ? complementParts
  : typeof require === "function" ? require("./rules.js").complementParts : () => [];
function pasComplement(r) {
  return pasComplementParts(r || {}).map(x => x.v).join(" · ");
}

// --- Déduplication ----------------------------------------------------------
// Clé d'un logement : adresse BAN (minuscules, espaces réduits) | complément du logement, du bâtiment et résidence (idem)
// | surface arrondie à l'entier | étage. Sans adresse BAN, la clé est le numéro de DPE : on ne regroupe rien au hasard.
const pasNorm = v => String(v == null ? "" : v).trim().toLowerCase().replace(/\s+/g, " ");
function pasKey(r) {
  const adr = pasNorm(r.adresse_ban);
  if (!adr) return "dpe:" + pasNorm(r.numero_dpe);
  const s = pasNum(r.surface_habitable_logement);
  return [adr, pasNorm([r.complement_adresse_logement, r.complement_adresse_batiment, r.nom_residence].filter(Boolean).join(" ")),
    s == null ? "" : Math.round(s), pasNorm(r.numero_etage_appartement)].join("|");
}
// Un DPE par logement : le plus récent (date d'établissement ; à égalité, le premier rencontré). Résultat trié du plus récent
// au plus ancien. { rows, regroupes } : regroupes = nombre de DPE écartés car plus anciens pour le même logement.
function pasDedup(rows) {
  const d = r => String(r.date_etablissement_dpe || "");
  const best = new Map();
  const list = Array.isArray(rows) ? rows : [];
  for (const r of list) {
    const k = pasKey(r), cur = best.get(k);
    if (!cur || d(r) > d(cur)) best.set(k, r);
  }
  const out = [...best.values()].map((r, i) => [r, i])
    .sort((a, b) => d(b[0]).localeCompare(d(a[0])) || a[1] - b[1]).map(x => x[0]);
  return { rows: out, regroupes: list.length - out.length };
}

// --- Prix de référence, décote, gain --------------------------------------
// Prix au m² de référence de la commune pour le type : recent.medNow, à défaut recent.med, tout.medNow, tout.med.
// { prix, source: "recent.medNow"…, label, n } ou null (n : ventes de la médiane retenue, null si inconnu).
function pasRefPrice(data, type) {
  const t = pasNormType(type), st = data && data.types && t ? data.types[t] : null;
  if (!st) return null;
  const cands = [["recent", "medNow", "médiane récente actualisée (24 derniers mois)"], ["recent", "med", "médiane récente (24 derniers mois)"],
    ["tout", "medNow", "médiane actualisée (toute la période)"], ["tout", "med", "médiane (toute la période)"]];
  for (const [g, f, label] of cands) {
    const v = pasNum(st[g] && st[g][f]);
    if (v != null && v > 0) return { prix: v, source: `${g}.${f}`, label, n: pasNum(st[g][f === "medNow" && st[g].nNow != null ? "nNow" : "n"]) };
  }
  return null;
}
// Groupes F–G et D–E de la valeur verte, avec au moins PAS_SEUIL ventes chacun : { fg, de, nFG, nDE } (prix au m²) ou null.
function pasGroupes(data, type) {
  const t = pasNormType(type), g = data && data.valeurVerte && t && data.valeurVerte[t] ? data.valeurVerte[t].groupes : null;
  if (!g || !g.FG || !g.DE) return null;
  const nFG = pasNum(g.FG.n), nDE = pasNum(g.DE.n);
  if (nFG == null || nDE == null || nFG < PAS_SEUIL || nDE < PAS_SEUIL) return null;
  const fg = pasNum(g.FG.medNow != null ? g.FG.medNow : g.FG.med), de = pasNum(g.DE.medNow != null ? g.DE.medNow : g.DE.med);
  if (fg == null || de == null || fg <= 0 || de <= 0) return null;
  return { fg, de, nFG, nDE };
}
// Modèle de la valeur verte (js/estimer.js : estGroupesCommune, estAjustementDpe, estModeleDe) : require sous Node, portée
// globale dans le navigateur (estimer.js est chargé avant passoires.js).
const pasDeps = typeof module !== "undefined" ? require("./estimer.js") : null;
const pasFn = name => pasDeps ? pasDeps[name] : (typeof globalThis[name] === "function" ? globalThis[name] : null);
// Contexte de valorisation d'une commune pour un type :
// { ref: {prix, source, label, n} | null, decote | null, gainM2 | null, groupes: {fg, de, nFG, nDE} | null, pasDeDecote, methode, motif }
// decote : { ratio, pct, ratioDE, pctDE, nFG, nDE, methode, zone, fg?, de? } ; ratio = multiplicateur appliqué au prix de référence
//   (médiane de toutes les étiquettes) pour un bien F–G ; ratioDE = celui d'un bien D–E ; pctDE = écart F–G / D–E (%).
// methode :
//  - "modele" (données v4, valeurVerte.<type>.modele) : même calcul que la fiche et Estimer (estAjustementDpe sur l'étiquette F,
//    source « commune ») : écart à surface et quartier IRIS comparables, mêmes garde-fous (20 ventes et 10 adresses par groupe,
//    significativité à 95 %, signe). ratio = exp(γ_FG − p_AC γ_AC − p_FG γ_FG) (écart à l'ensemble, comme la fiche : Lille
//    appartements −7 %) ; ratioDE = ratio que la fiche applique à un bien D ou E (estAjustementDpe("D") : Lille −2 %), 1 si elle
//    n'ajuste pas (écart non significatif). Si l'ajustement F de la fiche est refusé, pas de décote (motif = son message).
//  - "medianes" (repli explicite, données antérieures au format v4 sans modèle) : ratio brut médiane F–G / médiane D–E de la
//    commune si les deux groupes ont ≥ PAS_SEUIL ventes (biaisé par la composition des groupes : surface, quartier) ; ratioDE = 1.
//    La fiche, elle, n'applique alors aucun ajustement depuis la commune : le texte le signale.
// gainM2 : prix de référence × (ratioDE − ratio) (€/m²) ; l'« écart de valeur brut (hors travaux) » d'un bien = valeur au niveau
//   D–E − valeur avec décote ; null (« non calculable ») sans décote. Ce n'est pas un gain : travaux, frais et délai non déduits.
// pasDeDecote : les F–G ne se vendent pas moins cher que les D–E (modèle : γ_FG ≥ 0 sur un échantillon suffisant ; médianes : F–G ≥ D–E).
function pasContext(data, type) {
  const ref = pasRefPrice(data, type), g = pasGroupes(data, type), t = pasNormType(type);
  const vv = data && data.valeurVerte && t ? data.valeurVerte[t] : null;
  const modeleDe = pasFn("estModeleDe"), groupesDe = pasFn("estGroupesCommune"), ajuster = pasFn("estAjustementDpe");
  const m = vv && modeleDe ? modeleDe(vv.modele) : null;
  const out = { ref, decote: null, gainM2: null, groupes: g, pasDeDecote: false, methode: null, motif: "" };
  if (m && groupesDe && ajuster) {
    out.methode = "modele";
    const a = ajuster("F", groupesDe(data, t), "agrégats de la commune", "c");
    out.motif = a.message || "";
    if (a.statut === "ok" && a.ratio > 0 && a.ratio < 1 && m.bFG != null && m.bFG < 0) {
      // Niveau D–E : ratio que la fiche applique à un bien D ou E (1 si elle n'ajuste pas : écart D–E non significatif).
      const d = ajuster("D", groupesDe(data, t), "agrégats de la commune", "c");
      const ratioDE = d.statut === "ok" && d.ratio > a.ratio ? d.ratio : 1;
      out.decote = { ratio: a.ratio, pct: Math.round((1 - a.ratio) * 1000) / 10, ratioDE, pctDE: Math.round((1 - Math.exp(m.bFG)) * 1000) / 10,
        nFG: a.nG, nDE: a.nRef, methode: "modele", zone: m.zone || "" };
      out.gainM2 = ref ? ref.prix * (ratioDE - a.ratio) : null;
    } else out.pasDeDecote = a.z != null && a.pct != null && a.pct >= 0;
    if (!ref) out.decote = null;
    return out;
  }
  out.methode = g ? "medianes" : null;
  if (ref && g && g.fg < g.de) {
    out.decote = { ratio: g.fg / g.de, pct: Math.round((1 - g.fg / g.de) * 1000) / 10, ratioDE: 1, pctDE: Math.round((1 - g.fg / g.de) * 1000) / 10,
      fg: g.fg, de: g.de, nFG: g.nFG, nDE: g.nDE, methode: "medianes", zone: "" };
    out.gainM2 = ref.prix * (1 - g.fg / g.de);
  }
  out.pasDeDecote = !!(g && g.fg >= g.de);
  return out;
}
// Note « écart de valeur brut » de la méthode "modele" (texte sans balise, nombres seuls). Écart appliqué au prix de référence :
// ratioDE − ratio. Si la fiche ajuste aussi un bien D–E (ratioDE ≠ 1), il vaut l'écart F–G / D–E du modèle (ratio / ratioDE =
// exp(γ_FG)) ; sinon (ratioDE = 1, référence sans ajustement) c'est la décote de F–G par rapport à l'ensemble des ventes (pct), et
// non l'écart F–G / D–E du modèle (pctDE), qui n'est alors pas celui appliqué.
function pasEcartModeleTexte(ctx) {
  const d = ctx && ctx.decote, nf = n => Number(n).toLocaleString("fr-FR");
  if (!d || d.methode !== "modele" || ctx.gainM2 == null) return "";
  const sansDE = d.ratioDE === 1, typo = d.zone === "iris" ? "à surface et quartier IRIS comparables" : "à surface comparable";
  return `valeur d'un bien D–E comparable (prix de référence ${sansDE ? "sans ajustement : la fiche n'ajuste pas un bien D ou E ici"
    : `${d.ratioDE < 1 ? "−" : "+"}${nf(Math.round(Math.abs(1 - d.ratioDE) * 1000) / 10)} %, comme la fiche d'un bien D ou E`}) − valeur avec décote = surface × ${nf(Math.round(ctx.gainM2))} €/m² `
    + `(${sansDE ? `décote F–G de ${nf(d.pct)} % par rapport à l'ensemble des ventes, mesurée` : `écart F–G / D–E de ${nf(d.pctDE)} % mesuré`} ${typo} sur les ventes de la commune rattachées à un DPE, `
    + `${nf(d.nFG)} F–G et ${nf(d.nDE)} D–E).`;
}
// Coût de travaux saisi par l'utilisateur (€/m²) : « 350 », « 1 200,5 » → nombre ; vide, négatif, non numérique ou > PAS_COUT_MAX → null.
function pasParseCout(v) {
  const t = String(v == null ? "" : v).replace(/[\s\u00a0\u202f]/g, "").replace(",", ".");
  if (!t || !/^\d+(\.\d+)?$/.test(t)) return null;
  const n = Number(t);
  return Number.isFinite(n) && n >= 0 && n <= PAS_COUT_MAX ? n : null;
}
// Ajoute à une ligne : surface, valeur (référence, sans décote), valeurDecote (si décote), valeurRetenue (la plus prudente
// affichée : décotée si disponible, sinon référence), gain (écart de valeur brut, hors travaux) et, si un coût de travaux (€/m²)
// est saisi : coutTravaux (surface × coût) et net (écart brut − coût). Chaque champ vaut null si non calculable.
function pasEnrich(r, ctx, coutM2) {
  const s = pasSurface(r), round = v => Math.round(v);
  const valeur = s != null && ctx && ctx.ref ? round(s * ctx.ref.prix) : null;
  const valeurDecote = s != null && ctx && ctx.ref && ctx.decote ? round(s * ctx.ref.prix * ctx.decote.ratio) : null;
  const ratioDE = ctx && ctx.decote && ctx.decote.ratioDE > 0 ? ctx.decote.ratioDE : 1;
  const gain = valeur != null && valeurDecote != null ? round(s * ctx.ref.prix * ratioDE) - valeurDecote : null;
  const c = pasParseCout(coutM2);
  const coutTravaux = gain != null && c != null ? round(s * c) : null;
  return Object.assign({}, r, {
    _surface: s, _valeur: valeur, _valeurDecote: valeurDecote,
    _valeurRetenue: valeurDecote != null ? valeurDecote : valeur,
    _gain: gain, _coutTravaux: coutTravaux, _net: coutTravaux != null ? gain - coutTravaux : null,
  });
}
// Synthèse : { nF, nG, n, surface, valeur, nValeur, gain, nGain, cout, net, nNet } (valeur : somme des valeurs retenues ;
// nValeur : biens concernés ; gain : écart brut cumulé ; net : écart brut − coût des travaux saisi, cumulé).
function pasSummary(rows) {
  const out = { nF: 0, nG: 0, n: 0, surface: 0, valeur: 0, nValeur: 0, gain: 0, nGain: 0, cout: 0, net: 0, nNet: 0 };
  for (const r of rows || []) {
    out.n++;
    const e = pasEtiq(r);
    if (e === "F") out.nF++; else if (e === "G") out.nG++;
    const s = r._surface !== undefined ? r._surface : pasSurface(r);
    if (s != null) out.surface += s;
    if (r._valeurRetenue != null) { out.valeur += r._valeurRetenue; out.nValeur++; }
    if (r._gain != null) { out.gain += r._gain; out.nGain++; }
    if (r._net != null) { out.cout += r._coutTravaux; out.net += r._net; out.nNet++; }
  }
  out.surface = Math.round(out.surface * 10) / 10;
  return out;
}
// Tri : "date" (récent d'abord, par défaut) ou "valeur" (décroissante, biens sans valeur à la fin, puis par date). Stable, sans mutation.
function pasSortRows(rows, mode) {
  const d = r => String(r.date_etablissement_dpe || "");
  const v = r => r._valeurRetenue == null ? -Infinity : r._valeurRetenue;
  return (rows || []).map((r, i) => [r, i]).sort((a, b) => {
    if (mode === "valeur" && v(a[0]) !== v(b[0])) return v(b[0]) > v(a[0]) ? 1 : -1;
    return d(b[0]).localeCompare(d(a[0])) || a[1] - b[1];
  }).map(x => x[0]);
}

// --- CSV --------------------------------------------------------------------
// Colonnes du CSV (lignes enrichies par pasEnrich). rental(etiquette, département) → { label } (rentalStatus de rules.js), injecté.
// avecCout : un coût de travaux a été saisi → colonnes « coût des travaux » et « écart net » en plus.
function pasCsvColumns(rental, avecCout) {
  const cols = [
    { h: "Adresse", get: r => r.adresse_ban || "" },
    { h: "Complément", get: r => pasComplement(r) },
    { h: "Surface (m²)", get: r => pasSurface(r) },
    { h: "Étiquette DPE", get: r => r.etiquette_dpe || "" },
    { h: "Étiquette GES", get: r => r.etiquette_ges || "" },
    { h: "Consommation (kWh/m²/an)", get: r => pasNum(r.conso_5_usages_par_m2_ep) },
    { h: "Date d'établissement", get: r => pasFrDate(r.date_etablissement_dpe) },
    { h: "Statut location", get: r => rental(r.etiquette_dpe, r.code_departement_ban).label },
    { h: "Valeur estimée (€)", get: r => r._valeur == null ? null : r._valeur },
    { h: "Valeur avec décote passoire (€)", get: r => r._valeurDecote == null ? null : r._valeurDecote },
    { h: "Écart de valeur brut avec D–E, hors travaux (€)", get: r => r._gain == null ? null : r._gain },
  ];
  if (avecCout) cols.push({ h: "Coût des travaux saisi (€)", get: r => r._coutTravaux == null ? null : r._coutTravaux },
    { h: "Écart net après travaux (€)", get: r => r._net == null ? null : r._net });
  cols.push({ h: "N° DPE", get: r => r.numero_dpe || "" });
  return cols;
}

if (typeof module !== "undefined") module.exports = { PAS_PAGE, PAS_CAP, PAS_SEUIL, PAS_COUT_MAX, PAS_SELECT, pasParseCout, pasNormType, pasTypeBatiment, pasBuildParams,
  pasFetchPages, pasFrDate, pasComplement, pasKey, pasDedup, pasRefPrice, pasGroupes, pasContext, pasEcartModeleTexte, pasEnrich, pasSummary, pasSortRows, pasCsvColumns };

// ---------------------------------------------------------------------------
// Interface (navigateur uniquement)
// ---------------------------------------------------------------------------
const PAS = { token: 0, cout: "" }; // cout : saisie du coût de travaux (€/m²), conservée d'une commune à l'autre pendant la session

if (typeof document !== "undefined") {
  const pasNf = n => Number(n).toLocaleString("fr-FR");
  const pasEur = n => n == null ? "" : `${pasNf(Math.round(n))} €`;
  const PAS_TIMEOUT = 20000, PAS_LOT = 100; // délai par requête (ms) ; lignes affichées par lot
  const pasJson = async url => {
    const ctl = new AbortController(), timer = setTimeout(() => ctl.abort(), PAS_TIMEOUT);
    try {
      const res = await fetch(url, { signal: ctl.signal });
      if (!res.ok) throw new Error(`API ADEME : HTTP ${res.status}`);
      return await res.json();
    } catch (err) {
      if (err && err.name === "AbortError") throw new Error(`l'API ADEME n'a pas répondu en ${PAS_TIMEOUT / 1000} s`);
      throw err;
    } finally { clearTimeout(timer); }
  };

  // Styles minimaux, injectés une seule fois (pas de fichier CSS propre : réutilise .tbl, .lbl, .note, .hint, .sr, .sec).
  function pasInjectStyle() {
    if (document.getElementById("pasStyle")) return;
    const st = document.createElement("style");
    st.id = "pasStyle";
    st.textContent = `
.pasbloc .pasctl { display:flex; flex-wrap:wrap; align-items:center; gap:8px; margin:8px 0; }
.pasbloc .pasctl select { width:auto; }
.pasbloc .passum { list-style:none; margin:8px 0; padding:0; display:flex; flex-wrap:wrap; gap:8px; }
.pasbloc .passum li { padding:4px 10px; border:1px solid var(--line); border-radius:16px; background:var(--card); }
.pasbloc table td { overflow-wrap:anywhere; }
@media screen and (min-width:701px) {
  .pasbloc table td:not([data-label="Adresse"]):not([data-label="Complément"]):not([data-label="Location"]) { overflow-wrap:normal; white-space:nowrap; }
}
.pasbloc .pasnotes { margin-top:12px; padding-top:10px; border-top:1px solid var(--line); font-size:12px; color:var(--muted); }
.pasbloc .pasnotes p { margin:4px 0; }
.pasbloc .pascout { margin:10px 0; padding:8px 10px; border:1px solid var(--line); border-radius:8px; background:var(--card); max-width:640px; }
.pasbloc .pascout input { max-width:180px; }
.pasbloc .pascout p { margin:4px 0; }
@media screen and (max-width:700px) {
  .pasbloc .tbl { overflow-x:visible; }
  .pasbloc table, .pasbloc tbody, .pasbloc tr, .pasbloc td { display:block; width:100%; }
  .pasbloc thead { display:none; }
  .pasbloc tr { border:1px solid var(--line); border-radius:8px; margin-bottom:10px; padding:6px 10px; background:var(--card); }
  .pasbloc td { display:flex; justify-content:space-between; gap:12px; border:0; padding:4px 0; text-align:right; }
  .pasbloc td::before { content:attr(data-label); color:var(--muted); font-size:12px; font-weight:600; text-align:left; flex:none; }
  .pasbloc td:empty { display:none; }
  .pasbloc td[data-label="Adresse"] { display:block; text-align:left; font-weight:600; }
  .pasbloc td[data-label="Adresse"]::before, .pasbloc td[data-label="Fiche"]::before { display:none; }
  .pasbloc td a { display:inline-block; padding:12px 6px; min-height:44px; }
  .pasbloc .pasctl button, .pasbloc .pasctl select { min-height:44px; }
}
@media (pointer:coarse) { .pasbloc .pasctl button, .pasbloc .pasctl select { min-height:44px; } }
@media print { .pasbloc .pasctl { display:none !important; } .pasbloc a { text-decoration:none; color:#000; } .pasbloc tr { break-inside:avoid; } }`;
    document.head.appendChild(st);
  }

  function renderPassoires(opts) {
    const { insee, data, type, el } = opts || {};
    if (!el) return;
    const token = ++PAS.token;
    pasInjectStyle();
    const t = pasNormType(type), ctx = pasContext(data || null, t);
    const stale = () => token !== PAS.token || !el.isConnected;
    const q = s => el.querySelector(s);
    let cur = null; // { rows (enrichies, dédoublonnées), total, truncated, regroupes }
    let sort = "date", shown = PAS_LOT;

    el.innerHTML = `<div class="pasbloc">
      <h3 id="pasTitle">Gisement de passoires</h3>
      <p class="hint">DPE F et G de la commune (${esc(pasTypeLabel(t) || "type inconnu")}), un par logement, avec une valeur estimée et l'écart de valeur brut avec les biens D–E (hors travaux).</p>
      <div class="pasctl"><button type="button" id="pasGo">Lister les passoires F et G de la commune</button></div>
      <p id="pasStatus" class="hint" role="status"></p>
      <div id="pasActions" class="inline"></div>
      <div id="pasCoutBox" class="pascout" hidden>
        <label for="pasCout">Coût des travaux à déduire (€/m², facultatif)</label>
        <input id="pasCout" type="text" inputmode="decimal" autocomplete="off" placeholder="ex. 400" aria-describedby="pasCoutHint pasCoutMsg">
        <p id="pasCoutHint" class="hint">Votre propre estimation (devis, audit énergétique) : l'application ne propose aucun barème. Écart net = écart brut − coût × surface. Le coût réel d'un audit ADEME, quand il existe, figure dans l'onglet Travaux de la fiche du bien.</p>
        <p id="pasCoutMsg" class="hint" role="status"></p>
      </div>
      <div id="pasResults" hidden></div>
      <div class="pasnotes">
        <p><b>Rappel RGPD.</b> Vous pouvez distribuer des courriers dans les boîtes aux lettres ; le démarchage nominatif à partir de ces données est interdit. Les DPE ne contiennent aucun nom de propriétaire.</p>
        <p>Valeurs indicatives, pas une expertise : elles reposent sur des médianes de commune, sans tenir compte de l'état, de l'étage ni de la rue.</p>
        <p>Les étiquettes affichées sont celles d'après le recalcul ADEME de 2026 : pour les logements chauffés à l'électricité, l'étiquette est parfois améliorée, et certains logements ont pu sortir de F ou G.</p>
      </div></div>`;

    const status = (text, retry) => {
      q("#pasStatus").textContent = text;
      const box = q("#pasActions"); box.innerHTML = "";
      if (retry) {
        const b = document.createElement("button");
        b.type = "button"; b.className = "sec"; b.textContent = "Réessayer";
        b.addEventListener("click", retry); box.appendChild(b);
      }
    };
    const go = q("#pasGo"), coutIn = q("#pasCout");
    coutIn.value = PAS.cout;
    const coutM2 = () => pasParseCout(PAS.cout); // null : rien de saisi (ou saisie invalide)

    function valueNote() {
      if (!data) return "Données de marché de la commune indisponibles : liste seule, sans valeur estimée.";
      if (!ctx.ref) return `Aucun prix de référence pour ${pasTypeLabel(t) || "ce type"} dans cette commune : liste seule, sans valeur estimée.`;
      let s = `Valeur estimée = surface × ${pasNf(ctx.ref.prix)} €/m² (${ctx.ref.label}${ctx.ref.n ? `, ${pasNf(ctx.ref.n)} ventes` : ""}).`;
      const typo = ctx.decote && ctx.decote.zone === "iris" ? "à surface et quartier IRIS comparables" : "à surface comparable";
      if (ctx.decote && ctx.decote.methode === "modele") {
        s += ` Décote passoire constatée dans la commune : −${pasNf(ctx.decote.pct)} % par rapport à l'ensemble des ventes, ${typo} (écart F–G / D–E : −${pasNf(ctx.decote.pctDE)} %, `
          + `${pasNf(ctx.decote.nFG)} et ${pasNf(ctx.decote.nDE)} ventes rattachées à un DPE) : même ajustement que la fiche d'un bien F ou G lorsqu'elle s'appuie sur les agrégats de la commune ; la valeur avec décote l'applique au prix de référence. `
          + (typeof EST_RESERVE_CAUSALE === "string" ? EST_RESERVE_CAUSALE : "Corrélation observée, pas un effet causal.");
      } else if (ctx.decote) {
        s += ` Décote passoire (repli, données de la commune à régénérer au format v4) : −${pasNf(ctx.decote.pct)} %, rapport brut des médianes F–G ${pasNf(Math.round(ctx.decote.fg))} €/m² et D–E ${pasNf(Math.round(ctx.decote.de))} €/m² `
          + `(${pasNf(ctx.decote.nFG)} et ${pasNf(ctx.decote.nDE)} ventes), non corrigé de la surface ni du quartier ; la fiche n'applique pas d'ajustement depuis la commune tant que ces données ne sont pas régénérées.`;
      } else if (ctx.pasDeDecote) s += " Pas de décote constatée dans la commune (les passoires F–G s'y vendent au moins aussi cher que les D–E" + (ctx.methode === "modele" ? (/quartier IRIS/.test(ctx.motif) ? ", à surface et quartier IRIS comparables" : ", à surface comparable") : "") + ") : une seule valeur, sans décote.";
      else if (ctx.methode === "modele") s += ` Pas de décote appliquée (même règle que la fiche) : ${ctx.motif}`;
      else s += ` Pas de décote appliquée : il faut au moins ${PAS_SEUIL} ventes rapprochées de DPE F–G et D–E dans la commune.`;
      return s;
    }

    function draw() {
      const box = q("#pasResults"), c = cur;
      box.hidden = false;
      const rows = pasSortRows(c.rows, sort), sum = pasSummary(rows);
      const hasVal = !!ctx.ref, hasDec = !!ctx.decote, hasGain = ctx.gainM2 != null, cm2 = hasGain ? coutM2() : null, hasNet = cm2 != null;
      let head = c.total ? `<p><b>${pasNf(c.loaded)}</b> DPE chargé${c.loaded > 1 ? "s" : ""}${c.truncated ? ` sur ${pasNf(c.total)}` : ""} → <b>${pasNf(rows.length)}</b> logement${rows.length > 1 ? "s" : ""} après regroupement`
        + (c.regroupes ? ` (${pasNf(c.regroupes)} DPE plus ancien${c.regroupes > 1 ? "s" : ""} du même logement regroupé${c.regroupes > 1 ? "s" : ""})` : "")
        + `.</p>` : `<p>Aucune passoire F ou G trouvée pour ${esc(pasTypeLabel(t))} dans cette commune.</p>`;
      if (c.truncated) head += `<p class="note orange" role="note">Affichage limité aux ${pasNf(PAS_CAP)} DPE les plus récents sur ${pasNf(c.total)} : la liste et les totaux sont partiels.</p>`;
      const chips = [`<li>${lbl("F")} <b>${pasNf(sum.nF)}</b></li>`, `<li>${lbl("G")} <b>${pasNf(sum.nG)}</b></li>`,
        `<li>Surface totale <b>${pasNf(sum.surface)} m²</b></li>`];
      if (hasVal) chips.push(`<li>Valeur cumulée indicative <b>${pasEur(sum.valeur)}</b>${hasDec ? " <span class=\"hint\">(avec décote)</span>" : ""}</li>`);
      if (hasGain) chips.push(`<li>Écart de valeur brut cumulé <span class="hint">(hors travaux)</span> <b>${pasEur(sum.gain)}</b></li>`);
      if (hasNet) chips.push(`<li>Écart net après ${pasNf(cm2)} €/m² de travaux <b>${pasEur(sum.net)}</b> <span class="hint">(${pasNf(sum.nNet)} logement${sum.nNet > 1 ? "s" : ""})</span></li>`);
      let notes = `<p class="hint">${esc(valueNote())}</p>`;
      notes += hasGain
        ? (ctx.decote.methode === "modele"
          ? `<p class="hint"><b>Écart de valeur brut (hors travaux)</b> = ${pasEcartModeleTexte(ctx)} `
          : `<p class="hint"><b>Écart de valeur brut (hors travaux)</b> = valeur au prix de référence − valeur avec décote = surface × ${pasNf(Math.round(ctx.ref.prix))} €/m² × ${pasNf(ctx.decote.pct)} %. `
            + `Base (repli) : médianes de toute la commune, F–G ${pasNf(Math.round(ctx.decote.fg))} €/m² (${pasNf(ctx.decote.nFG)} ventes) contre D–E ${pasNf(Math.round(ctx.decote.de))} €/m² (${pasNf(ctx.decote.nDE)} ventes), ventes rapprochées d'un DPE. `)
          + `<b>Ce n'est pas un gain</b> : ni le coût des travaux, ni les frais, ni le délai ne sont déduits, et un bien rénové n'atteint pas forcément ${ctx.decote.methode === "modele" ? "le niveau D–E du modèle" : "la médiane D–E"} (l'écart reflète aussi d'autres différences entre ces biens : emplacement, état, taille).`
          + (hasNet ? ` Écart net = écart brut − ${pasNf(cm2)} €/m² × surface (coût saisi par vous).` : " Saisissez un coût de travaux ci-dessus pour obtenir un écart net.") + `</p>`
        : `<p class="hint">Écart de valeur avec les biens D–E : non calculable (${ctx.pasDeDecote ? "aucune décote constatée dans la commune : des travaux n'y seraient pas compensés par un écart de prix observé" : ctx.methode === "modele" ? "décote non établie, voir ci-dessus" : `au moins ${PAS_SEUIL} ventes F–G et D–E requises`}).</p>`;
      let body = "";
      if (rows.length) {
        const th = ["Adresse", "Complément", "Surface", "DPE / GES", "Conso", "Établi le", "Location"];
        if (hasVal) th.push(hasDec ? "Valeur (réf. / avec décote)" : "Valeur estimée");
        if (hasGain) th.push("Écart brut (hors travaux)");
        if (hasNet) th.push("Écart net après travaux");
        body = `<div class="tbl"><table><caption class="sr">Passoires F et G, triées par ${sort === "valeur" ? "valeur décroissante" : "date du DPE, du plus récent au plus ancien"}</caption>
          <thead><tr>${th.map(h => `<th scope="col">${esc(h)}</th>`).join("")}<th scope="col"><span class="sr">Fiche</span></th></tr></thead><tbody>${rows.slice(0, shown).map(r => {
          const adr = esc(r.adresse_ban || "(adresse inconnue)");
          const conso = pasNum(r.conso_5_usages_par_m2_ep);
          const rent = typeof rentalStatus === "function" ? rentalStatus(r.etiquette_dpe, r.code_departement_ban).label : "";
          let tr = `<tr><td data-label="Adresse">${adr}</td><td data-label="Complément">${esc(pasComplement(r))}</td>`
            + `<td data-label="Surface">${r._surface != null ? esc(pasNf(r._surface)) + " m²" : ""}</td>`
            + `<td data-label="DPE / GES">${lbl(r.etiquette_dpe)} ${lbl(r.etiquette_ges)}</td>`
            + `<td data-label="Conso">${conso != null ? esc(pasNf(Math.round(conso))) + " kWh/m²/an" : ""}</td>`
            + `<td data-label="Établi le">${esc(pasFrDate(r.date_etablissement_dpe))}</td><td data-label="Location">${esc(rent)}</td>`;
          if (hasVal) tr += `<td data-label="Valeur">${r._valeur == null ? "" : esc(pasEur(r._valeur)) + (hasDec ? ` / <b>${esc(pasEur(r._valeurDecote))}</b>` : "")}</td>`;
          if (hasGain) tr += `<td data-label="Écart brut (hors travaux)">${r._gain == null ? "" : esc(pasEur(r._gain))}</td>`;
          if (hasNet) tr += `<td data-label="Écart net après travaux">${r._net == null ? "" : esc(pasEur(r._net))}</td>`;
          return tr + `<td data-label="Fiche"><a href="${esc(Router.ficheHash(r.numero_dpe))}">Voir la fiche<span class="sr"> : ${adr}</span></a></td></tr>`;
        }).join("")}</tbody></table></div>`
          + (rows.length > shown ? `<p class="pasctl"><span class="hint">${pasNf(shown)} logements affichés sur ${pasNf(rows.length)} (le tri et le CSV portent sur tous).</span> <button type="button" class="sec" id="pasMore">Afficher ${PAS_LOT} de plus</button></p>` : "");
      }
      box.innerHTML = head + `<ul class="passum" aria-label="Synthèse">${chips.join("")}</ul>` + notes
        + (rows.length ? `<div class="pasctl"><label for="pasSort">Trier par</label><select id="pasSort"><option value="date">Date du DPE (récent d'abord)</option>`
          + (hasVal ? `<option value="valeur">Valeur estimée (décroissante)</option>` : "") + `</select>`
          + `<button type="button" class="sec" id="pasCsv">Exporter en CSV</button></div>` : "") + body;
      const sel = box.querySelector("#pasSort");
      if (sel) {
        sel.value = sort;
        sel.addEventListener("change", () => { sort = sel.value === "valeur" ? "valeur" : "date"; shown = PAS_LOT; draw(); const s2 = q("#pasSort"); if (s2) s2.focus(); });
      }
      const more = box.querySelector("#pasMore");
      if (more) more.addEventListener("click", () => {
        const first = shown; shown += PAS_LOT; draw();
        const a = q("tbody").children[first]; const l = a && a.querySelector("a"); if (l) l.focus();
      });
      const csv = box.querySelector("#pasCsv");
      if (csv) csv.addEventListener("click", () => {
        if (typeof downloadCsv !== "function") return;
        downloadCsv(`passoires-${String(insee).replace(/[^0-9A-Z]/gi, "")}-${t}-${typeof expDay === "function" ? expDay() : ""}.csv`,
          pasCsvColumns(rentalStatus, hasNet), pasSortRows(cur.rows, sort));
      });
    }

    // Coût de travaux saisi : recalcul des lignes (même base) puis nouveau rendu, sans toucher au champ (focus conservé).
    let coutTimer = null;
    const coutMsg = () => {
      const m = q("#pasCoutMsg");
      if (m) m.textContent = PAS.cout.trim() && coutM2() == null ? `Saisie ignorée : indiquez un nombre entre 0 et ${pasNf(PAS_COUT_MAX)} €/m².` : "";
    };
    coutIn.addEventListener("input", () => {
      PAS.cout = coutIn.value;
      clearTimeout(coutTimer);
      coutTimer = setTimeout(() => {
        if (stale()) return;
        coutMsg();
        if (!cur) return;
        cur.rows = cur.base.map(x => pasEnrich(x, ctx, coutM2()));
        draw();
      }, 300);
    });

    async function run() {
      let params;
      try { params = pasBuildParams(insee, t); } catch (err) { status(err.message); return; }
      go.disabled = true; status("Chargement des passoires en cours…");
      q("#pasResults").hidden = true; shown = PAS_LOT;
      try {
        const r = await pasFetchPages(pasJson, `${API}?${params}`, PAS_CAP, stale);
        if (!r || stale()) return;
        const d = pasDedup(r.rows);
        cur = { base: d.rows, rows: d.rows.map(x => pasEnrich(x, ctx, coutM2())), total: r.total, loaded: r.rows.length, truncated: r.truncated, regroupes: d.regroupes };
        q("#pasCoutBox").hidden = !(ctx.gainM2 != null && cur.rows.length); // coût utile seulement s'il y a un écart à corriger
        coutMsg();
        status(cur.rows.length ? `${pasNf(cur.rows.length)} logement${cur.rows.length > 1 ? "s" : ""} classé${cur.rows.length > 1 ? "s" : ""} F ou G.` : "Aucune passoire trouvée.");
        draw();
      } catch (err) {
        if (!stale()) status("Erreur : " + err.message, run);
      } finally { if (!stale()) go.disabled = false; }
    }
    go.addEventListener("click", run);
  }
  window.renderPassoires = renderPassoires;
}
