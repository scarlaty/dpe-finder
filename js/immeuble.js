// P1.6 Copropriété (RNIC) + DPE de l'immeuble pour la fiche d'un DPE.
// Fonctions pures (déduplication, répartition, normalisation RNIC, recherche par adresse) exportées pour les tests ;
// le rendu utilise les helpers globaux de core.js ($ inutile ici, esc, fmtDate).
//
// Sources RNIC (API tabulaire data.gouv, jeu 62da71c068871f4c54258c7c), essayées dans cet ordre :
//  1. « RNIC - Actualisation quotidienne » : mise à jour chaque jour, colonnes normalisées (numero_immatriculation…).
//  2. « Registre T3 2025 - nouveau format de colonnes » : instantané, repli si la ressource quotidienne est indisponible
//     (colonnes différentes : numero_d_immatriculation…). Les ids sont des constantes : si data.gouv les remplace,
//     consulter https://www.data.gouv.fr/api/1/datasets/62da71c068871f4c54258c7c/ et mettre à jour IMM_RNIC.

const IMM_TABULAR = "https://tabular-api.data.gouv.fr/api/resources";
const IMM_RNIC = [
  { id: "3ea8e2c3-0038-464a-b17e-cd5c91f65ce2", name: "RNIC quotidien", num: "numero_immatriculation", cp: "code_postal_adresse", adr: "adresse_reference", lat: "latitude", lon: "longitude" },
  { id: "cc062fa7-4a80-449c-ab73-d2856b455ec9", name: "RNIC T3 2025", num: "numero_d_immatriculation", cp: "code_postal_adresse_de_reference", adr: "adresse_de_reference", lat: "lat", lon: "long" },
];
const IMM_OBS = "https://observatoire-dpe-audit.ademe.fr/afficher-dpe/";
const IMM_TIMEOUT = 20000;
const IMM_LETTRES = "ABCDEFG";
// Repli RNIC par adresse : rayon max entre le point BAN du DPE et la position de la copropriété, et pagination maximale.
const IMM_DIST_MAX = 25;
const IMM_PAGES_MAX = 10;

// ---------- Pures ----------

const immNorm = s => String(s ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
const immNum = v => { if (v == null || v === "") return null; const n = Number(String(v).replace(",", ".")); return Number.isFinite(n) ? n : null; };

// Précision de l'identifiant BAN : « 69383_2615_00003 » = numéro de voie ; « 69383_2615 » = rue entière (immeuble non identifiable).
function immIdKind(id) {
  const p = String(id || "").split("_");
  return p.length >= 3 && p[2] ? "numero" : p.length === 2 && p[1] ? "rue" : "inconnu";
}

// Clé de logement : complément (sans mots d'étage ni ponctuation) + étage + surface arrondie au dixième.
const IMM_NOISE = new Set(["etage", "eme", "er", "ere", "e", "de", "du", "la", "le", "l", "appartement", "appt", "apt", "logement", "lot", "n", "no"]);
function immKey(r) {
  const compl = immNorm(r.complement_adresse_logement).split(/[^a-z0-9]+/).filter(t => t && !IMM_NOISE.has(t)).join(" ");
  const etage = immNum(r.numero_etage_appartement);
  const s = immNum(r.surface_habitable_logement);
  return `${compl}|${etage == null ? "" : etage}|${s == null ? "" : s.toFixed(1)}`;
}

// Un DPE par logement (le plus récent) ; résultat trié du plus récent au plus ancien.
function immDedup(rows) {
  const date = r => String(r.date_etablissement_dpe || "");
  const best = new Map();
  for (const r of rows || []) {
    const k = immKey(r), cur = best.get(k);
    if (!cur || date(r) > date(cur)) best.set(k, r);
  }
  return [...best.values()].sort((a, b) => date(b).localeCompare(date(a)));
}

// Répartition des étiquettes A→G : { counts, total (étiquettes valides), passoires (F+G), partPassoires (% ou null), sansEtiquette }
function immRepartition(rows) {
  const counts = Object.fromEntries([...IMM_LETTRES].map(l => [l, 0]));
  let sans = 0;
  for (const r of rows || []) {
    const e = String(r.etiquette_dpe || "").trim().toUpperCase();
    if (e in counts) counts[e]++; else sans++;
  }
  const total = Object.values(counts).reduce((a, b) => a + b, 0);
  const passoires = counts.F + counts.G;
  return { counts, total, passoires, partPassoires: total ? Math.round(passoires / total * 100) : null, sansEtiquette: sans };
}

// Position du logement courant dans l'immeuble (rows déjà dédupliquées).
// Retourne null si introuvable ; `remplace` = DPE plus récent du même logement si le DPE courant a été écarté.
function immPosition(rows, current) {
  if (!current) return null;
  const k = immKey(current);
  const own = (rows || []).find(r => r.numero_dpe === current.numero_dpe) || (rows || []).find(r => immKey(r) === k);
  if (!own) return null;
  const idx = e => IMM_LETTRES.indexOf(String(e || "").trim().toUpperCase());
  const me = idx(own.etiquette_dpe);
  if (me < 0) return null;
  const others = rows.filter(r => r !== own && idx(r.etiquette_dpe) >= 0);
  const better = others.filter(r => idx(r.etiquette_dpe) < me).length;
  const worse = others.filter(r => idx(r.etiquette_dpe) > me).length;
  return {
    lettre: IMM_LETTRES[me], mieux: better, pareil: others.length - better - worse, moins: worse, autres: others.length,
    remplace: own.numero_dpe !== current.numero_dpe ? own : null,
  };
}

// Numéro de copropriété le plus fréquent parmi les DPE de l'immeuble (repli si le DPE courant n'en porte pas).
function immSiblingCopro(rows) {
  const n = new Map();
  for (const r of rows || []) { const c = String(r.numero_immatriculation_copropriete || "").trim(); if (c) n.set(c, (n.get(c) || 0) + 1); }
  return [...n.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] || null;
}

const immUnknown = v => v == null || v === "" || /^\s*non\s+(connu|renseign)/i.test(String(v));
const immText = (...vals) => { for (const v of vals) if (!immUnknown(v)) return String(v).trim(); return null; };
function immBool(v) {
  if (v === true || /^(oui|true|vrai)$/i.test(String(v))) return true;
  if (v === false || /^(non|false|faux)$/i.test(String(v))) return false;
  return null;
}
function immPick(row, names) { for (const n of names) if (row[n] !== undefined && row[n] !== null) return row[n]; return undefined; }

// Période de construction : « AVANT_1949 » / « Avant 1949 » / « DE_1949_A_1960 » → « Avant 1949 », « De 1949 à 1960 ».
function immPeriode(v) {
  if (immUnknown(v)) return null;
  const s = String(v).replace(/_A_/g, " à ").replace(/_/g, " ").trim().toLowerCase();
  return s.charAt(0).toUpperCase() + s.slice(1);
}

function immSyndicType(v) {
  const s = immNorm(v);
  if (s.includes("benevol")) return "bénévole";
  if (s.includes("profess")) return "professionnel";
  if (s.includes("coop")) return "coopératif";
  return null;
}

// Ligne RNIC (deux formats de colonnes) → objet normalisé ; null si pas de numéro.
function immRnic(row) {
  if (!row) return null;
  const g = (...n) => immPick(row, n);
  const numero = immText(g("numero_immatriculation", "numero_d_immatriculation"));
  if (!numero) return null;
  const lotsTotal = immNum(g("nombre_total_lots", "nombre_total_de_lots"));
  const lotsHab = immNum(g("nombre_lots_habitation", "nombre_de_lots_a_usage_d_habitation"));
  const lotsStat = immNum(g("nombre_lots_stationnement", "nombre_de_lots_de_stationnement"));
  return {
    numero,
    nom: immText(g("nom_usage_copropriete", "nom_d_usage_de_la_copropriete")),
    adresse: immText(g("adresse_reference", "adresse_de_reference")),
    lotsTotal, lotsHabitation: lotsHab, lotsStationnement: lotsStat,
    syndic: immSyndicType(g("type_syndic", "type_de_syndic_benevole_professionnel_non_connu")),
    syndicNom: immText(g("raison_sociale_representant_legal", "raison_sociale_du_representant_legal")),
    mandat: immText(g("mandat_en_cours", "mandat_en_cours_dans_la_copropriete")),
    dateImmatriculation: immText(g("date_immatriculation", "date_d_immatriculation")),
    dateMaj: immText(g("date_derniere_maj", "date_de_la_derniere_maj")),
    periode: immPeriode(g("periode_construction", "periode_de_construction")),
    residenceService: immBool(g("residence_service")),
    aidee: immBool(g("copro_aidee")),
    commune: immText(g("nom_officiel_commune", "commune_adresse", "commune_adresse_de_reference")),
  };
}

// Numéro de voie en tête d'adresse, avec indice : « 235 r de vaugirard » → « 235 », « 235B Rue… » / « 235 bis Rue… » → « 235b ».
// Seuls b / t / q collés au numéro sont des indices : « 35r » (= 35 rue) et « 235 r » n'en sont pas.
function immLeadNum(s) {
  const m = String(s || "").trim().match(/^(\d+)(?:\s*(bis|ter|quater)\b|([btq])\b)?/i);
  if (!m) return null;
  const suf = (m[2] || m[3] || "").toLowerCase()[0] || "";
  return m[1].replace(/^0+(?=\d)/, "") + suf;
}

// Éléments de recherche par adresse (repli quand le DPE ne porte pas de numéro d'immatriculation).
function immAddressQuery(r) {
  const adr = String(r.adresse_ban || "");
  const cp = (adr.match(/\b(\d{5})\b(?!.*\b\d{5}\b)/) || [])[1] || null;
  const numero = immLeadNum(adr) || immLeadNum(r.numero_voie_ban);
  return { cp, numero };
}

// Distance (m) entre deux points [lat, lon] (haversine).
function immDist(a, b) {
  const R = 6371000, rad = Math.PI / 180;
  const dLat = (b[0] - a[0]) * rad, dLon = (b[1] - a[1]) * rad;
  const x = Math.sin(dLat / 2) ** 2 + Math.cos(a[0] * rad) * Math.cos(b[0] * rad) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(x));
}

// Boîte englobante (± metres) autour de ll : filtre numérique côté API (colonnes latitude/longitude du RNIC).
function immBbox(ll, metres) {
  const dLat = metres / 111320, dLon = metres / (111320 * Math.cos(ll[0] * Math.PI / 180));
  return { latMin: ll[0] - dLat, latMax: ll[0] + dLat, lonMin: ll[1] - dLon, lonMax: ll[1] + dLon };
}

// Candidats RNIC pour l'adresse du DPE : même numéro de voie (avec indice) ET à moins de IMM_DIST_MAX m du point BAN ll = [lat, lon].
// La position départage les homonymes de rue (Rue / Boulevard…) et les adresses abrégées (« 235 r de vaugirard ») ; dédoublonné par numéro.
function immAddressCandidates(rows, q, ll, src) {
  if (!q || !q.numero || !ll) return [];
  const vu = new Set(), out = [];
  for (const row of rows || []) {
    const lat = immNum(row[src.lat]), lon = immNum(row[src.lon]), n = row[src.num];
    if (lat == null || lon == null || !n || vu.has(n)) continue;
    if (immLeadNum(row[src.adr]) !== q.numero || immDist(ll, [lat, lon]) > IMM_DIST_MAX) continue;
    vu.add(n); out.push(row);
  }
  return out;
}

// ---------- Réseau ----------

async function immJson(url) {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), IMM_TIMEOUT);
  try {
    const res = await fetch(url, { signal: ctl.signal });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.json();
  } finally { clearTimeout(t); }
}

// Essaie chaque ressource RNIC dans l'ordre ; { row, cols, source } ou null si aucune ligne.
async function immFetchRnic(numero) {
  let lastErr = null;
  for (const src of IMM_RNIC) {
    try {
      const j = await immJson(`${IMM_TABULAR}/${src.id}/data/?${new URLSearchParams({ [`${src.num}__exact`]: numero, page_size: 1 })}`);
      if (j.data && j.data.length) return { row: j.data[0], source: src };
    } catch (e) { lastErr = e; }
  }
  if (lastErr) throw lastErr;
  return null;
}

// Repli par adresse : candidats = code postal + boîte de ±40 m autour du point BAN (filtres numériques de l'API tabulaire), pagination
// complète (jusqu'à IMM_PAGES_MAX pages), puis numéro + distance < IMM_DIST_MAX m. → { candidates: [{ row, source }] }.
async function immFindRnicByAddress(r, ll) {
  const q = immAddressQuery(r);
  if (!q.cp || !q.numero || !ll || !Number.isFinite(ll[0]) || !Number.isFinite(ll[1])) return { candidates: [] };
  const bb = immBbox(ll, 40);
  let lastErr = null;
  for (const src of IMM_RNIC) {
    try {
      const rows = [];
      for (let page = 1; page <= IMM_PAGES_MAX; page++) {
        const j = await immJson(`${IMM_TABULAR}/${src.id}/data/?${new URLSearchParams({
          [`${src.cp}__exact`]: q.cp, [`${src.lat}__greater`]: bb.latMin, [`${src.lat}__less`]: bb.latMax,
          [`${src.lon}__greater`]: bb.lonMin, [`${src.lon}__less`]: bb.lonMax, page_size: 50, page })}`);
        rows.push(...(j.data || []));
        if (!(j.links && j.links.next) || !(j.data || []).length) break;
      }
      return { candidates: immAddressCandidates(rows, q, ll, src).map(row => ({ row, source: src })) };
    } catch (e) { lastErr = e; }
  }
  throw lastErr || new Error("RNIC indisponible");
}

// ---------- Rendu ----------

function immStyle() {
  if (typeof document === "undefined" || document.getElementById("imm-style")) return;
  const s = document.createElement("style");
  s.id = "imm-style";
  s.textContent = `
.imm h3 { margin:14px 0 6px; font-size:14px; }
.imm h3:first-child { margin-top:0; }
.imm-grid { display:grid; grid-template-columns:repeat(auto-fit,minmax(170px,1fr)); gap:10px; margin:8px 0; }
.imm-grid .kpi .v { font-size:18px; }
.imm-bars { display:grid; grid-template-columns:auto 1fr auto; gap:4px 8px; align-items:center; margin:8px 0; }
.imm-track { background:var(--bg); border-radius:4px; height:18px; overflow:hidden; border:1px solid var(--line); }
.imm-bar { height:100%; min-width:0; }
.imm-n { font-variant-numeric:tabular-nums; font-size:14px; color:var(--muted); min-width:64px; }
.imm-bars .me { outline:2px solid var(--accent); border-radius:4px; }
.imm tr.imm-cur td { background:var(--accent-soft, #eaf0fb); }
.imm details { margin:6px 0; border:1px solid var(--line); border-radius:8px; padding:6px 10px; }
.imm summary { cursor:pointer; font-weight:600; }
.imm .imm-retry { width:auto; padding:4px 12px; margin-left:8px; }
.imm .imm-err { color:#8a4b00; }
`;
  document.head.appendChild(s);
}

const immTokens = new WeakMap();
const immRetryBtn = () => `<button type="button" class="imm-retry" data-imm-retry>Réessayer</button>`;
const immKpi = (k, v, s) => `<div class="kpi"><div class="k">${esc(k)}</div><div class="v">${esc(v)}</div><div class="s">${esc(s || "")}</div></div>`;
const immPlural = (n, one, many) => `${n} ${n > 1 ? many : one}`;

const IMM_VIA = {
  adresse: "Le DPE ne mentionne pas de copropriété : celle-ci a été retrouvée par sa position à l'adresse du DPE. À vérifier.",
  immeuble: "Numéro relevé sur d'autres DPE de l'immeuble — à vérifier.",
};

function immRenderRnic(c, via, source) {
  const yn = v => v === true ? "Oui" : v === false ? "Non" : "Non renseigné";
  const syndic = c.syndic ? c.syndic.charAt(0).toUpperCase() + c.syndic.slice(1) : "Non renseigné";
  let h = `<h3>Copropriété (RNIC) <span class="hint">${esc(c.numero)}${c.nom ? ` · ${esc(c.nom)}` : ""}</span></h3>`;
  if (IMM_VIA[via]) h += `<p class="hint warn">${esc(IMM_VIA[via])}${via === "adresse" && c.adresse ? ` (${esc(c.adresse)})` : ""}</p>`;
  h += `<div class="imm-grid">`
    + immKpi("Lots", c.lotsTotal != null ? String(c.lotsTotal) : "?",
      [c.lotsHabitation != null ? immPlural(c.lotsHabitation, "lot d'habitation", "lots d'habitation") : "", c.lotsStationnement ? `${c.lotsStationnement} stationnement` : ""].filter(Boolean).join(" · "))
    + immKpi("Syndic", syndic, [c.syndicNom, c.mandat].filter(Boolean).join(" · "))
    + immKpi("Construction", c.periode || "Non renseignée", "")
    + immKpi("Immatriculée le", c.dateImmatriculation ? fmtDate(c.dateImmatriculation) : "?", c.dateMaj ? `Mise à jour : ${fmtDate(c.dateMaj)}` : "")
    + immKpi("Résidence de services", yn(c.residenceService), "")
    + `</div>`;
  h += `<p class="hint">Source : Registre national d'immatriculation des copropriétés (${esc(source)}), déclaratif.</p>`;
  return h;
}

function immRenderBars(rep, me) {
  const max = Math.max(1, ...Object.values(rep.counts));
  return `<div class="imm-bars" role="img" aria-label="Répartition des étiquettes DPE de l'immeuble">${[...IMM_LETTRES].map(l => {
    const n = rep.counts[l], w = n ? Math.max(2, Math.round(n / max * 100)) : 0;
    return `<span class="lbl ${l}${me === l ? " me" : ""}">${l}</span><div class="imm-track"><div class="imm-bar ${l}" style="width:${w}%"></div></div><span class="imm-n">${n}${rep.total ? ` · ${Math.round(n / rep.total * 100)} %` : ""}</span>`;
  }).join("")}</div>`;
}

function immRenderDpes(all, uniq, total, current) {
  const rep = immRepartition(uniq), pos = immPosition(uniq, current);
  let h = `<h3>DPE de l'immeuble <span class="hint">${esc(current.adresse_ban || "")}</span></h3>`;
  h += `<div class="imm-grid">`
    + immKpi("Logements avec DPE", String(uniq.length), all.length > uniq.length ? `${all.length} DPE, doublons et anciens écartés` : "")
    + immKpi("Passoires thermiques (F/G)", rep.partPassoires == null ? "?" : `${rep.passoires} (${rep.partPassoires} %)`, "sur les étiquettes connues")
    + (pos ? immKpi("Ce logement", pos.lettre, `${pos.mieux} mieux classé${pos.mieux > 1 ? "s" : ""} · ${pos.pareil} identique${pos.pareil > 1 ? "s" : ""} · ${pos.moins} moins bien`) : "")
    + `</div>`;
  if (pos && pos.remplace) h += `<p class="hint warn">Un DPE plus récent existe pour ce logement : <a target="_blank" rel="noopener" href="${IMM_OBS}${encodeURIComponent(pos.remplace.numero_dpe)}">${esc(pos.remplace.numero_dpe)}</a> (${esc(pos.remplace.etiquette_dpe || "?")}, ${fmtDate(pos.remplace.date_etablissement_dpe)}).</p>`;
  h += immRenderBars(rep, pos && pos.lettre);
  if (total > all.length) h += `<p class="hint warn">Seuls les ${all.length} DPE les plus récents sur ${total} ont été chargés.</p>`;
  const sorted = [...uniq].sort((a, b) => IMM_LETTRES.indexOf(a.etiquette_dpe) - IMM_LETTRES.indexOf(b.etiquette_dpe) || (immNum(a.surface_habitable_logement) ?? 0) - (immNum(b.surface_habitable_logement) ?? 0));
  h += `<details><summary>Détail des ${uniq.length} logements</summary><div class="tbl"><table><thead><tr><th>Étiquette</th><th>Logement</th><th>Surface</th><th>Date</th><th>DPE</th></tr></thead><tbody>${sorted.map(r => {
    const s = immNum(r.surface_habitable_logement);
    return `<tr${r.numero_dpe === current.numero_dpe || (pos && pos.remplace && r === pos.remplace) ? ' class="imm-cur"' : ""}><td>${lbl(r.etiquette_dpe)}</td><td>${esc(r.complement_adresse_logement || "")}</td><td>${s == null ? "?" : esc(s + " m²")}</td><td>${fmtDate(r.date_etablissement_dpe)}</td><td><a target="_blank" rel="noopener" href="${IMM_OBS}${encodeURIComponent(r.numero_dpe)}">${esc(r.numero_dpe)}</a></td></tr>`;
  }).join("")}</tbody></table></div></details>`;
  h += `<p class="hint">Source : base ADEME des DPE (logements de même adresse BAN). Les logements sans DPE ou aux DPE antérieurs à juillet 2021 n'apparaissent pas.</p>`;
  return h;
}

async function loadImmeuble(ctx, el) {
  const { r } = ctx;
  // Jeton local : un « Réessayer » pendant qu'une ancienne tâche est en vol ne doit pas laisser celle-ci écrire.
  const tok = (immTokens.get(el) || 0) + 1;
  immTokens.set(el, tok);
  const isCurrent = () => ctx.isCurrent() && immTokens.get(el) === tok;
  immStyle();
  el.classList.add("imm");
  if (r.type_batiment === "maison") { el.innerHTML = `<p class="hint">Sans objet pour une maison.</p>`; return; }
  el.innerHTML = `<div data-imm="rnic"><p class="hint" role="status">Chargement de la copropriété (RNIC)…</p></div><div data-imm="dpe"><p class="hint" role="status">Chargement des DPE de l'immeuble…</p></div>`;
  const box = k => el.querySelector(`[data-imm="${k}"]`);
  const fail = (k, msg) => {
    const b = box(k);
    b.innerHTML = `<p class="hint imm-err" role="alert">${esc(msg)} ${immRetryBtn()}</p>`;
    b.querySelector("[data-imm-retry]").onclick = () => loadImmeuble(ctx, el);
  };

  const idBan = r.identifiant_ban || "";
  const kind = immIdKind(idBan);
  let numero = String(r.numero_immatriculation_copropriete || "").trim() || null;

  // DPE de l'immeuble : indépendant du RNIC quand le DPE porte déjà le numéro de copropriété.
  const dpeTask = (async () => {
    if (kind !== "numero") { if (isCurrent()) box("dpe").innerHTML = `<h3>DPE de l'immeuble</h3><p class="hint">Adresse BAN sans numéro de voie : l'immeuble ne peut pas être isolé.</p>`; return null; }
    try {
      const { rows, total } = await ademeDpeAdresse(r);
      if (!isCurrent()) return null;
      if (!rows.length) { box("dpe").innerHTML = `<h3>DPE de l'immeuble</h3><p class="hint">Aucun DPE trouvé pour cette adresse.</p>`; return rows; }
      box("dpe").innerHTML = immRenderDpes(rows, immDedup(rows), total, r);
      return rows;
    } catch (e) { if (isCurrent()) fail("dpe", "DPE de l'immeuble indisponibles."); return null; }
  })();

  const rnicTask = (async () => {
    let via = "dpe";
    try {
      if (!numero) {
        // 1) un autre DPE du même immeuble porte peut-être le numéro ; 2) sinon recherche par adresse.
        const rows = await dpeTask;
        if (!isCurrent()) return;
        numero = immSiblingCopro(rows);
        if (numero) via = "immeuble";
      }
      let hit = numero ? await immFetchRnic(numero) : null;
      if (!hit && !numero) {
        const f = await immFindRnicByAddress(r, ctx.ll);
        if (!isCurrent()) return;
        if (f.candidates.length === 1) { hit = f.candidates[0]; via = "adresse"; }
        else if (f.candidates.length > 1) {
          const li = f.candidates.map(({ row }) => { const c = immRnic(row); return c ? `<li>${esc(c.numero)}${c.nom ? ` · ${esc(c.nom)}` : ""}${c.adresse ? ` <span class="hint">(${esc(c.adresse)})</span>` : ""}</li>` : ""; }).join("");
          box("rnic").innerHTML = `<h3>Copropriété (RNIC)</h3><p class="hint">Copropriété non renseignée dans le DPE : plusieurs copropriétés à cette adresse, impossible de savoir laquelle est la bonne.</p><ul>${li}</ul>`;
          return;
        }
      }
      if (!isCurrent()) return;
      if (!hit) {
        box("rnic").innerHTML = `<h3>Copropriété (RNIC)</h3><p class="hint">${numero ? `Copropriété ${esc(numero)} introuvable dans le RNIC.` : "Copropriété non identifiée : non renseignée dans le DPE et aucune copropriété retrouvée à cette adresse."}</p>`;
        return;
      }
      const c = immRnic(hit.row);
      if (!c) { box("rnic").innerHTML = `<h3>Copropriété (RNIC)</h3><p class="hint">Données RNIC inexploitables.</p>`; return; }
      box("rnic").innerHTML = immRenderRnic(c, via, hit.source.name);
    } catch (e) { if (isCurrent()) fail("rnic", "Registre des copropriétés (RNIC) indisponible."); }
  })();

  await Promise.all([dpeTask, rnicTask]);
}

if (typeof module !== "undefined") module.exports = {
  immIdKind, immKey, immDedup, immRepartition, immPosition, immSiblingCopro, immRnic, immPeriode, immLeadNum, immAddressQuery, immDist, immBbox, immAddressCandidates, IMM_RNIC,
};
