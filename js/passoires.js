// Bloc « Gisement de passoires » (P3.3) de la vue Commune : les DPE F et G d'une commune, dédoublonnés par logement,
// avec une valeur estimée (surface × prix au m² de la commune) et le gain potentiel après rénovation.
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
const PAS_SEUIL = 20;         // ventes minimales par groupe (F–G, D–E) pour la décote et le gain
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
// Étage affiché seulement s'il est > 0 (0 est souvent une valeur par défaut) et absent du complément saisi.
function pasComplement(r) {
  const parts = [r.complement_adresse_logement, r.complement_adresse_batiment, r.nom_residence].filter(Boolean);
  const e = pasNum(r.numero_etage_appartement);
  if (e != null && e > 0 && !/[eé]tage/i.test(parts.join(" "))) parts.push(`étage ${e}`);
  return parts.join(" · ");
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
// { prix, source: "recent.medNow"…, label } ou null.
function pasRefPrice(data, type) {
  const t = pasNormType(type), st = data && data.types && t ? data.types[t] : null;
  if (!st) return null;
  const cands = [["recent", "medNow", "médiane récente actualisée (24 derniers mois)"], ["recent", "med", "médiane récente (24 derniers mois)"],
    ["tout", "medNow", "médiane actualisée (toute la période)"], ["tout", "med", "médiane (toute la période)"]];
  for (const [g, f, label] of cands) {
    const v = pasNum(st[g] && st[g][f]);
    if (v != null && v > 0) return { prix: v, source: `${g}.${f}`, label };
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
// Contexte de valorisation d'une commune pour un type :
// { ref: {prix, source, label} | null, decote: {ratio, pct, fg, de, nFG, nDE} | null, gainM2: (DE − FG) | null, groupes: {fg, de, nFG, nDE} | null }
// - decote (« décote passoire constatée ») : ratio = médiane F–G / médiane D–E de la commune, si les deux groupes ont ≥ 20 ventes ;
//   appliquée en plus au prix de référence (valeur décotée = surface × prix de référence × ratio).
// - Si la médiane F–G est supérieure ou égale à la médiane D–E : aucune décote constatée (decote et gainM2 null, pasDeDecote true).
// - gainM2 : prix de référence × (1 − ratio) (€/m²) ; le gain d'un bien = valeur de référence − valeur avec décote (même base) ;
//   null (« non calculable ») sans décote.
function pasContext(data, type) {
  const ref = pasRefPrice(data, type), g = pasGroupes(data, type);
  return {
    ref,
    decote: ref && g && g.fg < g.de ? { ratio: g.fg / g.de, pct: Math.round((1 - g.fg / g.de) * 1000) / 10, fg: g.fg, de: g.de, nFG: g.nFG, nDE: g.nDE } : null,
    gainM2: ref && g && g.fg < g.de ? ref.prix * (1 - g.fg / g.de) : null,
    groupes: g,
    pasDeDecote: !!(g && g.fg >= g.de),
  };
}
// Ajoute à une ligne : surface, valeur (référence, sans décote), valeurDecote (si décote), valeurRetenue (la plus prudente
// affichée : décotée si disponible, sinon référence), gain. Chaque champ vaut null si non calculable (surface absente, etc.).
function pasEnrich(r, ctx) {
  const s = pasSurface(r), round = v => Math.round(v);
  const valeur = s != null && ctx && ctx.ref ? round(s * ctx.ref.prix) : null;
  const valeurDecote = s != null && ctx && ctx.ref && ctx.decote ? round(s * ctx.ref.prix * ctx.decote.ratio) : null;
  return Object.assign({}, r, {
    _surface: s, _valeur: valeur, _valeurDecote: valeurDecote,
    _valeurRetenue: valeurDecote != null ? valeurDecote : valeur,
    _gain: valeur != null && valeurDecote != null ? valeur - valeurDecote : null,
  });
}
// Synthèse : { nF, nG, n, surface, valeur, nValeur, gain, nGain } (valeur : somme des valeurs retenues ; nValeur : biens concernés).
function pasSummary(rows) {
  const out = { nF: 0, nG: 0, n: 0, surface: 0, valeur: 0, nValeur: 0, gain: 0, nGain: 0 };
  for (const r of rows || []) {
    out.n++;
    const e = pasEtiq(r);
    if (e === "F") out.nF++; else if (e === "G") out.nG++;
    const s = r._surface !== undefined ? r._surface : pasSurface(r);
    if (s != null) out.surface += s;
    if (r._valeurRetenue != null) { out.valeur += r._valeurRetenue; out.nValeur++; }
    if (r._gain != null) { out.gain += r._gain; out.nGain++; }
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
function pasCsvColumns(rental) {
  return [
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
    { h: "Gain potentiel D–E (€)", get: r => r._gain == null ? null : r._gain },
    { h: "N° DPE", get: r => r.numero_dpe || "" },
  ];
}

if (typeof module !== "undefined") module.exports = { PAS_PAGE, PAS_CAP, PAS_SEUIL, PAS_SELECT, pasNormType, pasTypeBatiment, pasBuildParams,
  pasFetchPages, pasFrDate, pasComplement, pasKey, pasDedup, pasRefPrice, pasGroupes, pasContext, pasEnrich, pasSummary, pasSortRows, pasCsvColumns };

// ---------------------------------------------------------------------------
// Interface (navigateur uniquement)
// ---------------------------------------------------------------------------
const PAS = { token: 0 };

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
      <p class="hint">DPE F et G de la commune (${esc(pasTypeLabel(t) || "type inconnu")}), un par logement, avec une valeur estimée et le gain potentiel d'une rénovation.</p>
      <div class="pasctl"><button type="button" id="pasGo">Lister les passoires F et G de la commune</button></div>
      <p id="pasStatus" class="hint" role="status"></p>
      <div id="pasActions" class="inline"></div>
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
    const go = q("#pasGo");

    function valueNote() {
      if (!data) return "Données de marché de la commune indisponibles : liste seule, sans valeur estimée.";
      if (!ctx.ref) return `Aucun prix de référence pour ${pasTypeLabel(t) || "ce type"} dans cette commune : liste seule, sans valeur estimée.`;
      let s = `Valeur estimée = surface × ${pasNf(ctx.ref.prix)} €/m² (${ctx.ref.label}).`;
      if (ctx.decote) {
        s += ` Décote passoire constatée dans la commune : −${pasNf(ctx.decote.pct)} % (F–G ${pasNf(Math.round(ctx.decote.fg))} €/m² contre D–E ${pasNf(Math.round(ctx.decote.de))} €/m², `
          + `${pasNf(ctx.decote.nFG)} et ${pasNf(ctx.decote.nDE)} ventes) : la valeur avec décote applique ce ratio au prix de référence.`;
      } else if (ctx.pasDeDecote) s += " Pas de décote constatée dans la commune (les passoires F–G s'y vendent au moins aussi cher que les D–E) : une seule valeur, sans décote.";
      else s += ` Pas de décote appliquée : il faut au moins ${PAS_SEUIL} ventes rapprochées de DPE F–G et D–E dans la commune.`;
      return s;
    }

    function draw() {
      const box = q("#pasResults"), c = cur;
      box.hidden = false;
      const rows = pasSortRows(c.rows, sort), sum = pasSummary(rows);
      const hasVal = !!ctx.ref, hasDec = !!ctx.decote, hasGain = ctx.gainM2 != null;
      let head = c.total ? `<p><b>${pasNf(c.loaded)}</b> DPE chargé${c.loaded > 1 ? "s" : ""}${c.truncated ? ` sur ${pasNf(c.total)}` : ""} → <b>${pasNf(rows.length)}</b> logement${rows.length > 1 ? "s" : ""} après regroupement`
        + (c.regroupes ? ` (${pasNf(c.regroupes)} DPE plus ancien${c.regroupes > 1 ? "s" : ""} du même logement regroupé${c.regroupes > 1 ? "s" : ""})` : "")
        + `.</p>` : `<p>Aucune passoire F ou G trouvée pour ${esc(pasTypeLabel(t))} dans cette commune.</p>`;
      if (c.truncated) head += `<p class="note orange" role="note">Affichage limité aux ${pasNf(PAS_CAP)} DPE les plus récents sur ${pasNf(c.total)} : la liste et les totaux sont partiels.</p>`;
      const chips = [`<li>${lbl("F")} <b>${pasNf(sum.nF)}</b></li>`, `<li>${lbl("G")} <b>${pasNf(sum.nG)}</b></li>`,
        `<li>Surface totale <b>${pasNf(sum.surface)} m²</b></li>`];
      if (hasVal) chips.push(`<li>Valeur cumulée indicative <b>${pasEur(sum.valeur)}</b>${hasDec ? " <span class=\"hint\">(avec décote)</span>" : ""}</li>`);
      if (hasGain) chips.push(`<li>Gain potentiel cumulé <b>${pasEur(sum.gain)}</b></li>`);
      let notes = `<p class="hint">${esc(valueNote())}</p>`;
      notes += hasGain
        ? `<p class="hint">Gain potentiel si le bien rejoint le prix médian D–E = valeur de référence − valeur avec décote = surface × ${pasNf(Math.round(ctx.ref.prix))} €/m² × ${pasNf(ctx.decote.pct)} %.</p>`
        : `<p class="hint">Gain potentiel si le bien rejoint le prix médian D–E : non calculable (${ctx.pasDeDecote ? "aucune décote constatée dans la commune" : `au moins ${PAS_SEUIL} ventes F–G et D–E requises`}).</p>`;
      let body = "";
      if (rows.length) {
        const th = ["Adresse", "Complément", "Surface", "DPE / GES", "Conso", "Établi le", "Location"];
        if (hasVal) th.push(hasDec ? "Valeur (réf. / avec décote)" : "Valeur estimée");
        if (hasGain) th.push("Gain potentiel");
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
          if (hasGain) tr += `<td data-label="Gain potentiel">${r._gain == null ? "" : esc(pasEur(r._gain))}</td>`;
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
          pasCsvColumns(rentalStatus), pasSortRows(cur.rows, sort));
      });
    }

    async function run() {
      let params;
      try { params = pasBuildParams(insee, t); } catch (err) { status(err.message); return; }
      go.disabled = true; status("Chargement des passoires en cours…");
      q("#pasResults").hidden = true; shown = PAS_LOT;
      try {
        const r = await pasFetchPages(pasJson, `${API}?${params}`, PAS_CAP, stale);
        if (!r || stale()) return;
        const d = pasDedup(r.rows);
        cur = { rows: d.rows.map(x => pasEnrich(x, ctx)), total: r.total, loaded: r.rows.length, truncated: r.truncated, regroupes: d.regroupes };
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
