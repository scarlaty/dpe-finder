// Onglet « Commune » (P3.1 et P3.2) : marché de la commune (prix au m², évolution trimestrielle, pièces, rues, carte par section
// cadastrale) et valeur verte (DVF × DPE) à partir des fichiers précalculés data/communes/<dep>/<insee>.json
// (format : scripts/communes/FORMAT.md). La vue appelle renderPassoires (js/passoires.js) en bas de page.
// Fonctions pures préfixées com… exportées pour les tests ; DOM protégé par typeof document ; graphiques en SVG écrit à la main.

const COM_GEO = "https://geo.api.gouv.fr/communes";
const COM_CADASTRE = "https://cadastre.data.gouv.fr/bundler/cadastre-etalab/communes/";
const COM_TIMEOUT = 20000;
const COM_MIN_N = 5;          // en dessous : statistique non publiée (cohérent avec le pipeline)
const COM_MIN_ECART = 20;     // écart de valeur verte affiché seulement si les deux groupes ont au moins 20 ventes
const COM_PLM = { "75056": "Paris", "69123": "Lyon", "13055": "Marseille" };
const COM_COULEURS = ["#eff3ff", "#bdd7e7", "#6baed6", "#3182bd", "#08519c"]; // ColorBrewer « Blues », 5 classes
const COM_GRIS = "#d3d7de";
// Couleurs des graphiques SVG : classes (css/commune.css) qui reprennent les variables CSS du site (--carte, --muted, --line…).
const COM_LIGNE = "var(--carte)"; // repli des barres sans couleur de groupe (attribut style, les attributs SVG ignorent var())
const COM_GROUPES = [
  { k: "AC", label: "A à C", court: "A–C" },
  { k: "DE", label: "D à E", court: "D–E" },
  { k: "FG", label: "F à G", court: "F–G" },
];
const COM_GROUPE_COULEUR = { AC: "#2f8f5b", DE: "#d9a400", FG: "#d7221f" };

// ---------- Pures : texte et formats ----------

const comEsc = s => String(s ?? "").replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const comNf = v => v == null || !Number.isFinite(Number(v)) ? "–" : Math.round(Number(v)).toLocaleString("fr-FR");
const comEur = v => v == null || !Number.isFinite(Number(v)) ? "–" : comNf(v) + " €";
const comEurM2 = v => v == null || !Number.isFinite(Number(v)) ? "–" : comNf(v) + " €/m²";
const comPctSigne = v => v == null || !Number.isFinite(v) ? "–" : (v >= 0 ? "+" : "−") + Math.abs(v).toLocaleString("fr-FR", { maximumFractionDigits: 1 }) + " %";
const comPct = v => v == null || !Number.isFinite(v) ? "–" : v.toLocaleString("fr-FR", { maximumFractionDigits: 0 }) + " %";
// « 2021-Q3 » → « T3 2021 »
const comFmtQ = q => /^\d{4}-Q[1-4]$/.test(String(q)) ? `T${q.slice(-1)} ${q.slice(0, 4)}` : String(q ?? "");
const comFmtDate = s => /^\d{4}-\d{2}-\d{2}$/.test(String(s)) ? s.slice(8, 10) + "/" + s.slice(5, 7) + "/" + s.slice(0, 4) : String(s ?? "");

// ---------- Pures : chemins, URL, hash ----------

// Département d'un code INSEE : 2 caractères (2A/2B conservés), 3 pour 97x.
function comDepartement(insee) {
  const c = String(insee || "");
  return c.startsWith("97") ? c.slice(0, 3) : c.slice(0, 2);
}
const comValidInsee = c => /^([0-9]{5}|2[AB][0-9]{3})$/.test(String(c || ""));
// Chemin du fichier de la commune, relatif au site ; "" si le code est invalide.
function comDataPath(insee) {
  const c = String(insee || "").trim().toUpperCase();
  return comValidInsee(c) ? `data/communes/${comDepartement(c)}/${c}.json` : "";
}
const comIsArrondissement = c => /^(751(0[1-9]|1[0-9]|20)|6938[1-9]|132(0[1-9]|1[0-6]))$/.test(String(c || ""));

function comParseQuery(query) {
  const p = new URLSearchParams(String(query || "").replace(/^[#?]/, ""));
  const insee = (p.get("insee") || "").trim().toUpperCase();
  return { insee: comValidInsee(insee) ? insee : "", type: String(p.get("type") || "A").toUpperCase() === "M" ? "M" : "A" };
}
function comBuildQuery(s) {
  s = s || {};
  if (!comValidInsee(s.insee)) return s.type === "M" ? "type=M" : ""; // type conservé tant que la commune n'est pas choisie
  return "insee=" + s.insee + "&type=" + (s.type === "M" ? "M" : "A");
}
function comHash(s) { const q = comBuildQuery(s); return "#/commune" + (q ? "?" + q : ""); }

// ---------- Pures : statistiques et échelles ----------

// Quantile par interpolation linéaire (même définition que `quantile` de market.js).
function comQuantile(arr, q) {
  const s = arr.filter(Number.isFinite).sort((a, b) => a - b);
  if (!s.length) return null;
  const i = (s.length - 1) * q, lo = Math.floor(i);
  return s[lo] + (s[Math.ceil(i)] - s[lo]) * (i - lo);
}
// Bornes intérieures de k classes par quantiles (k - 1 seuils) ; k réduit s'il y a moins de valeurs que de classes.
function comClassBreaks(values, k = 5) {
  const v = (values || []).filter(Number.isFinite);
  const n = Math.min(k, v.length);
  if (n < 1) return [];
  const b = [];
  for (let i = 1; i < n; i++) b.push(comQuantile(v, i / n));
  const mx = Math.max(...v);
  return b.filter((x, i) => x < mx && (i === 0 || x > b[i - 1])); // seuils confondus ou au maximum : pas de classe vide
}
// Classe d'une valeur : nombre de seuils strictement inférieurs (0 à seuils.length) ; -1 si valeur absente.
function comClassOf(v, breaks) {
  if (v == null || !Number.isFinite(v)) return -1;
  let i = 0;
  while (i < breaks.length && v > breaks[i]) i++;
  return i;
}
// Légende : intervalles [lo, hi] de chaque classe, avec le nombre de sections.
function comLegend(values, breaks) {
  const v = (values || []).filter(Number.isFinite);
  if (!v.length) return [];
  const mn = Math.min(...v), mx = Math.max(...v), out = [];
  for (let i = 0; i <= breaks.length; i++) {
    const lo = i === 0 ? mn : breaks[i - 1], hi = i === breaks.length ? mx : breaks[i];
    out.push({ classe: i, lo, hi, n: v.filter(x => comClassOf(x, breaks) === i).length });
  }
  return out;
}
// Couleur de la classe i parmi `total` classes (palette de 5 ; échelonnée si moins de classes).
function comColorFor(i, total) {
  if (i < 0) return COM_GRIS;
  if (total <= 1) return COM_COULEURS[2];
  return COM_COULEURS[Math.round(i * (COM_COULEURS.length - 1) / (total - 1))];
}

// Échelle « lisible » : bornes arrondies et graduations (pas 1, 2, 5 × 10^n) englobant [min, max].
function comNiceScale(min, max, count = 4) {
  if (!Number.isFinite(min) || !Number.isFinite(max)) return null;
  if (max < min) [min, max] = [max, min];
  if (max === min) { const d = Math.max(1, Math.abs(min) * 0.05); min -= d; max += d; }
  const raw = (max - min) / Math.max(1, count), mag = Math.pow(10, Math.floor(Math.log10(raw))), norm = raw / mag;
  const step = (norm <= 1 ? 1 : norm <= 2 ? 2 : norm <= 5 ? 5 : 10) * mag;
  const lo = Math.floor(min / step + 1e-9) * step, hi = Math.ceil(max / step - 1e-9) * step, ticks = [];
  for (let v = lo; v <= hi + step / 2; v += step) ticks.push(Math.round(v * 1e6) / 1e6);
  return { min: lo, max: hi, step, ticks };
}
// Chemin SVG d'une courbe : les points sans y (null) interrompent le tracé ; un point isolé n'a pas de segment.
function comLinePath(points) {
  let d = "", open = false;
  for (const p of points || []) {
    if (!p || p.y == null || !Number.isFinite(p.y) || !Number.isFinite(p.x)) { open = false; continue; }
    d += (open ? "L" : "M") + (Math.round(p.x * 10) / 10) + " " + (Math.round(p.y * 10) / 10);
    open = true;
  }
  return d;
}
// Modèle géométrique du graphique d'évolution : courbe des médianes (points masqués si n < 5) et barres de volume.
function comEvolutionModel(trimestres, opt = {}) {
  const tr = Array.isArray(trimestres) ? trimestres : [];
  const W = Math.max(280, opt.width || 640), H = Math.max(220, opt.height || 320);
  const left = 54, right = 12, top = 26, bottomLabels = 34, gap = 40; // marges hautes : libellés d'axe au-dessus des graduations
  const usable = H - top - bottomLabels - gap;
  const ph = Math.round(usable * 0.65), vh = usable - ph, vTop = top + ph + gap;
  const n = tr.length, plotW = W - left - right, step = n ? plotW / n : plotW;
  const x = i => left + step * (i + 0.5);
  const meds = tr.map(t => t && t.n >= COM_MIN_N && Number.isFinite(t.med) ? t.med : null);
  const valid = meds.filter(v => v != null);
  const yScale = valid.length ? comNiceScale(Math.min(...valid), Math.max(...valid), 4) : null;
  const y = v => yScale ? top + ph * (1 - (v - yScale.min) / (yScale.max - yScale.min)) : null;
  const points = tr.map((t, i) => ({ q: t.q, n: t.n, med: meds[i], x: x(i), y: meds[i] == null ? null : y(meds[i]) }));
  const vmax = Math.max(0, ...tr.map(t => Number.isFinite(t.n) ? t.n : 0));
  const vScale = vmax > 0 ? comNiceScale(0, vmax, 2) : null;
  const bw = Math.max(1, Math.min(24, step * 0.7));
  const bars = tr.map((t, i) => {
    const h = vScale && Number.isFinite(t.n) ? vh * t.n / vScale.max : 0;
    return { q: t.q, n: t.n, x: x(i) - bw / 2, w: bw, y: vTop + vh - h, h };
  });
  const years = tr.filter(t => /-Q1$/.test(String(t.q)));
  const every = years.length > 8 ? 2 : 1;
  const xLabels = [];
  tr.forEach((t, i) => {
    const q = String(t.q || "");
    if (/-Q1$/.test(q) && (years.indexOf(t) % every === 0)) xLabels.push({ x: x(i), label: q.slice(0, 4) });
  });
  if (!xLabels.length && n) xLabels.push({ x: x(0), label: comFmtQ(tr[0].q) });
  return {
    width: W, height: H, left, right, top, ph, vTop, vh, points, path: comLinePath(points), bars, xLabels, yScale, vScale,
    yTicks: yScale ? yScale.ticks.map(v => ({ v, y: y(v) })) : [],
    vTicks: vScale ? vScale.ticks.map(v => ({ v, y: vTop + vh - vh * v / vScale.max })) : [],
    baseY: H - bottomLabels + 4,
  };
}
// Modèle d'un petit diagramme en barres verticales (valeur verte) : valeurs null ignorées (barre absente).
function comBarsModel(values, opt = {}) {
  const W = Math.max(240, opt.width || 420), H = opt.height || 220, left = 54, right = 10, top = 14, bottom = 34;
  const vals = (values || []).map(v => v == null || !Number.isFinite(v) ? null : v);
  const real = vals.filter(v => v != null);
  const scale = real.length ? comNiceScale(Math.min(0, ...real), Math.max(...real), 4) : null;
  const ph = H - top - bottom, slot = (W - left - right) / Math.max(1, vals.length), bw = Math.min(70, slot * 0.6);
  const y = v => top + ph * (1 - (v - scale.min) / (scale.max - scale.min));
  const bars = vals.map((v, i) => v == null || !scale ? null : { i, v, x: left + slot * (i + 0.5) - bw / 2, w: bw, y: y(Math.max(v, 0)), h: Math.abs(y(v) - y(0)) });
  return { width: W, height: H, left, right, top, ph, scale, bars, cx: vals.map((_, i) => left + slot * (i + 0.5)), baseY: H - bottom + 18,
    yTicks: scale ? scale.ticks.map(v => ({ v, y: y(v) })) : [] };
}

// ---------- Pures : tris, jointures, valeur verte ----------

// Tri des rues par clé ("n", "med", "voie") et sens ("asc"/"desc") ; valeurs absentes en fin ; ne modifie pas l'entrée.
function comSortRues(rues, key = "n", dir = "desc") {
  const sgn = dir === "asc" ? 1 : -1;
  const k = ["n", "med", "voie"].includes(key) ? key : "n";
  return (rues || []).map((r, i) => ({ r, i })).sort((a, b) => {
    const va = a.r[k], vb = b.r[k];
    const na = va == null || va === "", nb = vb == null || vb === "";
    if (na && nb) return a.i - b.i;
    if (na) return 1;
    if (nb) return -1;
    const c = k === "voie" ? String(va).localeCompare(String(vb), "fr") : va - vb;
    return c ? c * sgn : a.i - b.i;
  }).map(x => x.r);
}
// Clé de jointure d'un contour cadastral : préfixe + code (« 000AB »), sinon fin de l'identifiant (insee + préfixe + code).
function comFeatureKey(f) {
  const p = (f && f.properties) || {};
  if (p.id) return String(p.id).slice(5); // insee (5) + préfixe (3) + code (2), y compris pour les sections à une lettre (« 0000A »)
  if (p.prefixe != null && p.code != null) return String(p.prefixe).padStart(3, "0") + String(p.code).padStart(2, "0");
  return "";
}
// Jointure sections (fichier commune) ↔ contours cadastraux, pour un type de bien.
// Retourne { items:[{key, feature, n, med, ok}], orphelines:[sections sans contour], values:[médianes des sections n ≥ 5] }.
function comJoinSections(sections, features, type) {
  const t = type === "M" ? "M" : "A";
  const byKey = new Map();
  for (const s of sections || []) if (s && s.s != null) byKey.set(String(s.s), s[t] || {});
  const seen = new Set(), items = [];
  for (const f of features || []) {
    const key = comFeatureKey(f), st = byKey.get(key) || {};
    const n = Number.isFinite(st.n) ? st.n : 0;
    const ok = n >= COM_MIN_N && Number.isFinite(st.med);
    seen.add(key);
    items.push({ key, feature: f, n, med: Number.isFinite(st.med) ? st.med : null, ok });
  }
  const orphelines = [...byKey.keys()].filter(k => !seen.has(k) && (byKey.get(k).n || 0) > 0);
  return { items, orphelines, values: items.filter(i => i.ok).map(i => i.med) };
}
// Écart en % d'un groupe par rapport à la référence ; null si un groupe a moins de `min` ventes ou si une médiane manque.
function comEcart(groupe, ref, min = COM_MIN_ECART) {
  if (!groupe || !ref || !(groupe.n >= min) || !(ref.n >= min)) return null;
  if (!Number.isFinite(groupe.medNow) || !Number.isFinite(ref.medNow) || ref.medNow <= 0) return null;
  return (groupe.medNow / ref.medNow - 1) * 100;
}
// Lignes du tableau de valeur verte pour un type : groupes, écart vs D–E, taux de rapprochement ; null si absent.
function comValeurVerteRows(vv) {
  if (!vv || !vv.groupes) return null;
  const ref = vv.groupes.DE;
  const rows = COM_GROUPES.map(g => {
    const x = vv.groupes[g.k] || {};
    return { k: g.k, label: g.label, court: g.court, n: x.n || 0, medNow: x.medNow ?? null, p25: x.p25 ?? null, p75: x.p75 ?? null,
      ecart: g.k === "DE" ? null : comEcart(x, ref) };
  });
  const taux = vv.nVentes > 0 && Number.isFinite(vv.nRattachees) ? vv.nRattachees / vv.nVentes * 100 : null;
  return { rows, taux, nVentes: vv.nVentes || 0, nRattachees: vv.nRattachees || 0, nAmbigues: vv.nAmbigues || 0, nApprox: vv.nApprox || 0 };
}
// Zone de l'indice INSEE : zoneM pour les maisons si elle existe, sinon zone.
const comZone = (data, type) => (data && data.indice && ((type === "M" && data.indice.zoneM) || data.indice.zone)) || "";
const comAnneesPeriode = p => p && p.debut && p.fin ? `${String(p.debut).slice(0, 4)} à ${String(p.fin).slice(0, 4)}` : "";
// Période exacte du fichier (« du 02/07/2021 au 31/12/2025 ») : mêmes dates que la méthode et le pied de page, lues dans les
// données plutôt qu'écrites en dur (la période des agrégats diffère de celle de l'API DVF de l'onglet Marché d'une fiche).
// Période : fonction unique periodeTexte (js/rules.js, chargé avant ce fichier ; lu par require sous Node). comFmtDate ne sert
// plus qu'aux dates isolées (génération des données).
const comPeriodeDates = typeof periodeTexte === "function" ? periodeTexte
  : typeof require === "function" ? require("./rules.js").periodeTexte : () => "";

// ---------- Pures : rendu HTML / SVG ----------

// Graphique d'évolution : courbe + barres de volume, avec titre et description accessibles.
function comEvolutionSvg(model, id = "comEvo") {
  const m = model, f = v => Math.round(v * 10) / 10;
  let s = `<svg class="comsvg" viewBox="0 0 ${m.width} ${m.height}" width="${m.width}" height="${m.height}" role="img" aria-labelledby="${id}T ${id}D" xmlns="http://www.w3.org/2000/svg">`;
  s += `<title id="${id}T">Évolution trimestrielle du prix médian au m² et du nombre de ventes</title>`;
  s += `<desc id="${id}D">Courbe des prix médians par trimestre ; trimestres de moins de ${COM_MIN_N} ventes non tracés. Barres : ventes par trimestre. Les valeurs figurent dans le tableau placé sous le graphique.</desc>`;
  for (const t of m.yTicks) s += `<line x1="${m.left}" x2="${m.width - m.right}" y1="${f(t.y)}" y2="${f(t.y)}" class="grille"/><text class="ax" x="${m.left - 6}" y="${f(t.y) + 4}" text-anchor="end" font-size="12">${comEsc(comNf(t.v))}</text>`;
  s += `<text class="ax" x="4" y="${m.top - 12}" font-size="11">€/m²</text>`;
  if (m.path) s += `<path class="courbe" d="${m.path}" fill="none" stroke-width="2.5" stroke-linejoin="round"/>`;
  for (const p of m.points) if (p.y != null) s += `<circle cx="${f(p.x)}" cy="${f(p.y)}" r="3.5" class="pt" stroke-width="2"><title>${comEsc(comFmtQ(p.q))} : ${comEsc(comEurM2(p.med))}, ${comEsc(comNf(p.n))} ventes</title></circle>`;
  for (const b of m.bars) if (b.h > 0) s += `<rect x="${f(b.x)}" y="${f(b.y)}" width="${f(b.w)}" height="${f(b.h)}" class="barre"><title>${comEsc(comFmtQ(b.q))} : ${comEsc(comNf(b.n))} ventes</title></rect>`;
  s += `<line x1="${m.left}" x2="${m.width - m.right}" y1="${f(m.vTop + m.vh)}" y2="${f(m.vTop + m.vh)}" class="base"/>`;
  for (const t of m.vTicks) if (t.v > 0) s += `<text x="${m.left - 6}" y="${f(t.y) + 4}" text-anchor="end" font-size="12" class="ax">${comEsc(comNf(t.v))}</text>`;
  s += `<text class="ax" x="4" y="${f(m.vTop - 14)}" font-size="11">ventes</text>`;
  for (const l of m.xLabels) s += `<text x="${f(l.x)}" y="${f(m.baseY + 12)}" text-anchor="middle" font-size="12" class="ax">${comEsc(l.label)}</text>`;
  return s + `</svg>`;
}
// Diagramme en barres (valeur verte) : labels[i] sous la barre, couleurs[i], valeur actualisée au m².
function comBarsSvg(model, labels, couleurs, id = "comVvG") {
  const m = model, f = v => Math.round(v * 10) / 10;
  let s = `<svg class="comsvg" viewBox="0 0 ${m.width} ${m.height}" width="${m.width}" height="${m.height}" role="img" aria-labelledby="${id}T ${id}D" xmlns="http://www.w3.org/2000/svg">`;
  s += `<title id="${id}T">Prix médian actualisé au m² selon le groupe d'étiquettes DPE</title>`;
  s += `<desc id="${id}D">Une barre par groupe d'étiquettes (A à C, D à E, F à G). Les valeurs figurent dans le tableau de valeur verte.</desc>`;
  for (const t of m.yTicks) s += `<line x1="${m.left}" x2="${m.width - m.right}" y1="${f(t.y)}" y2="${f(t.y)}" class="grille"/><text class="ax" x="${m.left - 6}" y="${f(t.y) + 4}" text-anchor="end" font-size="12">${comEsc(comNf(t.v))}</text>`;
  for (const b of m.bars) if (b) s += `<rect x="${f(b.x)}" y="${f(b.y)}" width="${f(b.w)}" height="${f(Math.max(b.h, 0.5))}" style="fill:${comEsc(couleurs[b.i] || COM_LIGNE)}"><title>${comEsc(labels[b.i])} : ${comEsc(comEurM2(b.v))}</title></rect><text x="${f(b.x + b.w / 2)}" y="${f(b.y - 4)}" text-anchor="middle" font-size="12" class="val">${comEsc(comNf(b.v))}</text>`;
  m.cx.forEach((x, i) => { s += `<text x="${f(x)}" y="${f(m.baseY + 6)}" text-anchor="middle" font-size="12" class="ax">${comEsc(labels[i])}</text>`; });
  return s + `</svg>`;
}
// Tableau de données équivalent du graphique d'évolution.
function comEvolutionTable(trimestres) {
  const rows = (trimestres || []).map(t => `<tr><td data-label="Trimestre">${comEsc(comFmtQ(t.q))}</td><td data-label="Ventes">${comEsc(comNf(t.n))}</td><td data-label="Prix médian">${t.n >= COM_MIN_N && Number.isFinite(t.med) ? comEsc(comEurM2(t.med)) : `<span class="hint">moins de ${COM_MIN_N} ventes</span>`}</td></tr>`).join("");
  return `<table class="comtbl"><caption class="sr">Prix médian et ventes par trimestre</caption><thead><tr><th scope="col">Trimestre</th><th scope="col">Ventes</th><th scope="col">Prix médian au m²</th></tr></thead><tbody>${rows}</tbody></table>`;
}
// Tableau des rues (tri par prix ou par nombre de ventes), 30 rues au plus.
function comRuesTable(rues, key = "n", dir = "desc") {
  const sorted = comSortRues((rues || []).slice(0, 30), key, dir);
  const aria = k => key === k ? (dir === "asc" ? "ascending" : "descending") : "none";
  const th = (k, lab) => `<th scope="col" aria-sort="${aria(k)}"><button type="button" class="comsort" data-sort="${k}">${lab}<span aria-hidden="true">${key === k ? (dir === "asc" ? " ▲" : " ▼") : ""}</span></button></th>`;
  const body = sorted.map(r => `<tr><td data-label="Rue">${comEsc(r.voie)}</td><td data-label="Ventes">${comEsc(comNf(r.n))}</td><td data-label="Prix médian">${comEsc(comEurM2(r.med))}</td></tr>`).join("");
  return `<table class="comtbl" id="comRuesTbl"><caption class="sr">Classement des rues, triable par prix médian ou par nombre de ventes</caption><thead><tr><th scope="col">Rue</th>${th("n", "Ventes")}${th("med", "Prix médian au m²")}</tr></thead><tbody>${body}</tbody></table>`;
}
const comVvDeps = typeof module !== "undefined" && typeof require === "function" ? require("./valeurverte.js") : null;
const comEcartEnsemble = (m, g) => (comVvDeps ? comVvDeps.vvEcartEnsemble : vvEcartEnsemble)(
  { bAC: Number.isFinite(Number(m.bAC)) && m.bAC != null ? Number(m.bAC) : null, bFG: Number.isFinite(Number(m.bFG)) && m.bFG != null ? Number(m.bFG) : null,
    pAC: Number(m.pAC) || 0, pFG: Number(m.pFG) || 0 }, g) ?? 0;

// ---------- Pure : écart selon l'étiquette à typologie comparable (format v4, valeurVerte.<type>.modele) ----------
// Les médianes brutes par groupe mêlent l'effet de l'étiquette à celui de la surface et du quartier (recommandation I5) : le modèle
// publié (vvModele, js/valeurverte.js) compare à surface et quartier IRIS égaux. Écart affiché à partir de COM_MIN_ECART ventes dans le
// groupe et dans D–E ; « non significatif » sous 1,96 erreur type. "" sans modèle (fichier antérieur au format v4).
function comVvModeleHtml(m) {
  if (!m || !(m.n > 0)) return "";
  const z = m.zone === "iris" ? "à surface et quartier IRIS comparables" : "à surface comparable";
  // Modèle inutilisable (vvModeleMotif de js/valeurverte.js, mêmes critères que l'ajustement des estimations) : pas d'écart affiché.
  const motif = (comVvDeps ? comVvDeps.vvModeleMotif : vvModeleMotif)(m);
  if (motif) return `<p>Écart ${z} : modèle non exploitable (${comEsc(motif)}) ; les estimations ne sont pas ajustées selon l'étiquette depuis la commune.</p>`;
  const part = (g, nom) => {
    const b = Number(m["b" + g]), v = Number(m["v" + g]), n = Number(m["n" + g]) || 0;
    if (!(n >= COM_MIN_ECART) || !(Number(m.nDE) >= COM_MIN_ECART) || !Number.isFinite(b) || !(v > 0))
      return `${nom} : non calculé (moins de ${COM_MIN_ECART} ventes)`;
    const pct = (Math.exp(b) - 1) * 100, sig = Math.abs(b) / Math.sqrt(v) >= 1.96;
    // Écart appliqué aux estimations : vs la composition moyenne des ventes (vvEcartEnsemble de js/valeurverte.js, même règle que
    // estContraste de js/estimer.js ; un groupe non identifié compte pour 0).
    const ens = comEcartEnsemble(m, g);
    return `${nom} : <b>${comEsc(comPctSigne(pct))}</b> vs D–E${sig ? "" : " (non significatif)"}, soit ${comEsc(comPctSigne(ens))} vs l'ensemble`;
  };
  return `<p>Écart ${z} (modèle sur ${comEsc(comNf(m.n))} ventes${m.nExclus ? `, ${comEsc(comNf(m.nExclus))} atypiques exclues` : ""}) : ${part("AC", "A–C")} ; ${part("FG", "F–G")}. Les estimations sont ajustées de l'écart <b>vs l'ensemble</b> des ventes (l'estimation de base mélange les étiquettes), et non de celui des médianes brutes. Corrélation observée, pas un effet causal.</p>`;
}

// ---------- Pures : prix par quartier (IRIS, format v3) ----------

const COM_IRIS_TYPES = { H: "habitat", A: "activité", D: "divers" };
// État du niveau quartier d'un fichier : "ok" (champ iris présent, format v3), "non-decoupee" (v3 sans iris : commune non découpée
// en IRIS, en pratique moins de 5 000 habitants environ), "a-regenerer" (fichier v2 publié avant le lot 9 bis : pas encore de quartiers).
function comIrisEtat(data) {
  if (data && Array.isArray(data.iris)) return "ok";
  return data && Number(data.v) >= 3 ? "non-decoupee" : "a-regenerer";
}
// Fiabilité d'une médiane selon le nombre de ventes (mêmes seuils que le comparateur de communes).
function comIrisFiab(n) {
  if (!(n >= COM_MIN_N)) return { k: "nulle", rang: 0, label: "Données insuffisantes" };
  if (n < 30) return { k: "faible", rang: 1, label: "Faible" };
  if (n < 100) return { k: "moyenne", rang: 2, label: "Moyenne" };
  return { k: "bonne", rang: 3, label: "Bonne" };
}
const comNbOuNull = v => v == null || !Number.isFinite(Number(v)) ? null : Number(v);
// Lignes IRIS d'un type (A / M) : IRIS publiés ayant au moins une vente du type. Valeurs non numériques ramenées à null.
function comIrisLignes(data, type) {
  const t = type === "M" ? "M" : "A";
  const out = [];
  for (const z of (data && Array.isArray(data.iris) ? data.iris : [])) {
    const s = z && z[t];
    if (!s || !(Number(s.n) > 0)) continue;
    const n = Number(s.n), r = s.recent || {};
    out.push({ c: String(z.c || ""), nom: String(z.nom || z.c || ""), t: String(z.t || ""), n, med: comNbOuNull(s.med), p25: comNbOuNull(s.p25),
      p75: comNbOuNull(s.p75), medNow: comNbOuNull(s.medNow), nRecent: Number(r.n) || 0, medRecent: comNbOuNull(r.med), fiab: comIrisFiab(n) });
  }
  return out;
}
// Tri des IRIS : "nom", "n", "med", "medNow", "fiab" ; valeurs absentes en fin ; pour les prix, quartiers de moins de 30 ventes après
// les autres (sinon un quartier de 11 ventes occuperait la tête du classement) ; stable ; ne modifie pas l'entrée.
function comSortIris(rows, key = "med", dir = "desc") {
  const k = ["nom", "n", "med", "medNow", "fiab"].includes(key) ? key : "med", sgn = dir === "asc" ? 1 : -1;
  const val = r => k === "fiab" ? r.fiab.rang * 1e7 + r.n : r[k];
  return (rows || []).map((r, i) => ({ r, i })).sort((a, b) => {
    const va = val(a.r), vb = val(b.r), na = va == null || va === "", nb = vb == null || vb === "";
    if (na !== nb) return na ? 1 : -1;
    if (na) return a.i - b.i;
    if (k === "med" || k === "medNow") { const fa = a.r.fiab.rang <= 1, fb = b.r.fiab.rang <= 1; if (fa !== fb) return fa ? 1 : -1; }
    const c = k === "nom" ? String(va).localeCompare(String(vb), "fr", { numeric: true }) : va - vb;
    return c ? c * sgn : a.i - b.i;
  }).map(x => x.r);
}
// Tableau des IRIS (en-têtes triables, aria-sort ; lignes peu fiables grisées). id : identifiant du tableau.
function comIrisTable(rows, key = "med", dir = "desc", id = "comIrisTbl") {
  const aria = k => key === k ? (dir === "asc" ? "ascending" : "descending") : "none";
  const th = (k, lab) => `<th scope="col" aria-sort="${aria(k)}"><button type="button" class="comsort" data-sort="${k}">${lab}<span aria-hidden="true">${key === k ? (dir === "asc" ? " ▲" : " ▼") : ""}</span></button></th>`;
  const body = comSortIris(rows, key, dir).map(r => `<tr${r.fiab.rang <= 1 ? ` class="comfaible"` : ""}><th scope="row" data-label="Quartier (IRIS)">${comEsc(r.nom)}${r.t && r.t !== "H" && COM_IRIS_TYPES[r.t] ? ` <span class="hint">(${comEsc(COM_IRIS_TYPES[r.t])})</span>` : ""}</th>
    <td data-label="Ventes">${comEsc(comNf(r.n))}</td>
    <td data-label="Prix médian">${r.med != null ? comEsc(comEurM2(r.med)) : `<span class="hint">moins de ${COM_MIN_N} ventes</span>`}</td>
    <td data-label="Fourchette 25–75 %">${r.p25 != null && r.p75 != null ? `${comEsc(comNf(r.p25))} à ${comEsc(comNf(r.p75))}` : "–"}</td>
    <td data-label="Prix actualisé">${comEsc(comEurM2(r.medNow))}</td>
    <td data-label="Fiabilité">${comEsc(r.fiab.label)}</td></tr>`).join("");
  return `<table class="comtbl" id="${comEsc(id)}"><caption class="sr">Prix médian au m² par quartier IRIS, toute la période ; les en-têtes de colonne sont des boutons de tri</caption><thead><tr>${th("nom", "Quartier (IRIS)")}${th("n", "Ventes")}${th("med", "Prix médian au m²")}<th scope="col">Fourchette 25–75 %</th>${th("medNow", "Prix actualisé")}${th("fiab", "Fiabilité")}</tr></thead><tbody>${body}</tbody></table>`;
}
// Phrase de couverture : IRIS publiés et ventes hors contours.
function comIrisCouverture(data) {
  const c = data && data.irisCouverture;
  if (!c || !(c.iris > 0)) return "";
  const pct = c.ventes > 0 ? Math.round((1 - c.hors / c.ventes) * 1000) / 10 : null;
  return `${comNf(c.publies)} quartier${c.publies > 1 ? "s" : ""} IRIS publié${c.publies > 1 ? "s" : ""} sur ${comNf(c.iris)} (au moins ${COM_MIN_N} ventes)${pct != null ? ` ; ${pct.toLocaleString("fr-FR")} % des ventes situées dans un IRIS` : ""}.`;
}

// Lecture du hash d'un lien « Estimer / Investir / Prospection » depuis la commune.
const comLiensHash = (insee, type, codesPostaux) => ({
  estimer: "#/estimer",
  investir: "#/investir?insee=" + encodeURIComponent(insee) + "&type=" + (type === "M" ? "M" : "A"),
  prospection: "#/prospection" + (codesPostaux && codesPostaux.length ? "?loc=" + codesPostaux.join(",") : ""),
});

if (typeof module !== "undefined") {
  module.exports = {
    COM_MIN_N, COM_MIN_ECART, COM_COULEURS, COM_GRIS, COM_GROUPES, comZone, comEsc, comNf, comEur, comEurM2, comPctSigne, comPct, comFmtQ, comFmtDate,
    comDepartement, comValidInsee, comDataPath, comIsArrondissement, comParseQuery, comBuildQuery, comHash, comQuantile, comClassBreaks,
    comClassOf, comLegend, comColorFor, comNiceScale, comLinePath, comEvolutionModel, comBarsModel, comSortRues, comFeatureKey,
    comJoinSections, comEcart, comValeurVerteRows, comAnneesPeriode, comPeriodeDates, comEvolutionSvg, comBarsSvg, comEvolutionTable, comRuesTable, comLiensHash,
    comVvModeleHtml, COM_IRIS_TYPES, comIrisEtat, comIrisFiab, comIrisLignes, comSortIris, comIrisTable, comIrisCouverture,
  };
}

// ---------------------------------------------------------------------------
// Interface (navigateur uniquement)
// ---------------------------------------------------------------------------
if (typeof document !== "undefined") {
  let comRouteTok = 0;          // jeton de la vue : invalidé à chaque nouvelle route
  let comLoadTok = 0, comGeoTok = 0;
  let comMap = null;            // carte Leaflet propre à la vue (recréée à chaque rendu des résultats)
  let comResize = null;         // écouteur de redimensionnement courant
  const comCache = new Map();   // insee → promesse { statut:"ok"|"absent", data }
  const comGeoCache = new Map();
  const comGeomCache = new Map();
  let comMetaP = null;
  let comKeep = null;           // { host, insee, type } de la vue entièrement rendue : conservée au retour d'une fiche (liste des passoires)

  const comVueActive = () => document.body.dataset.view === "commune" && String(location.hash).startsWith("#/commune");

  async function comFetchJson(url, opt) {
    const ctl = new AbortController(), t = setTimeout(() => ctl.abort(), COM_TIMEOUT);
    try {
      const r = await fetch(url, { signal: ctl.signal });
      if (opt && opt.ok404 && r.status === 404) return null;
      if (!r.ok) throw new Error("HTTP " + r.status);
      return await r.json();
    } catch (e) {
      throw new Error(e && e.name === "AbortError" ? "délai dépassé" : (e && e.message) || "erreur réseau");
    } finally { clearTimeout(t); }
  }
  // Fichier de la commune : { statut:"ok", data } ou { statut:"absent" } (404) ; autre échec : exception, non mémorisée.
  function comFetchCommune(insee) {
    if (!comCache.has(insee)) {
      const p = comFetchJson(comDataPath(insee), { ok404: true }).then(j => {
        if (j == null) return { statut: "absent" };
        if (!j || typeof j !== "object" || !j.types) throw new Error("fichier de données invalide");
        return { statut: "ok", data: j };
      });
      comCache.set(insee, p);
      p.catch(() => comCache.delete(insee));
    }
    return comCache.get(insee);
  }
  function comFetchMeta() {
    if (!comMetaP) comMetaP = comFetchJson("data/communes/meta.json", { ok404: true }).catch(() => null);
    return comMetaP;
  }
  async function comGeoSearch(texte) {
    const t = String(texte || "").trim();
    if (t.length < 2) return [];
    const f = "&fields=nom,code,codesPostaux,codeDepartement";
    if (/^\d{5}$/.test(t)) {
      const [a, b] = await Promise.all([
        comFetchJson(`${COM_GEO}?codePostal=${t}${f}&limit=10`).catch(() => []),
        comFetchJson(`${COM_GEO}?codePostal=${t}&type=arrondissement-municipal${f}&limit=10`).catch(() => []),
      ]);
      return Array.isArray(b) && b.length ? b : Array.isArray(a) ? a : [];
    }
    const j = await comFetchJson(`${COM_GEO}?nom=${encodeURIComponent(t)}${f}&boost=population&limit=8`);
    return Array.isArray(j) ? j : [];
  }
  const comArrCache = new Map();
  function comArrondissements(parent) {
    if (!comArrCache.has(parent)) {
      const p = comFetchJson(`${COM_GEO}?type=arrondissement-municipal&codeParent=${encodeURIComponent(parent)}&fields=nom,code,codesPostaux,codeParent`)
        .then(j => (Array.isArray(j) ? j : []).sort((x, y) => x.code.localeCompare(y.code)));
      comArrCache.set(parent, p);
      p.catch(() => comArrCache.delete(parent));
    }
    return comArrCache.get(parent);
  }
  // Nom et codes postaux d'une commune ou d'un arrondissement (mémorisé ; null si introuvable).
  function comLookup(insee) {
    if (!comGeoCache.has(insee)) {
      const url = `${COM_GEO}?code=${encodeURIComponent(insee)}${comIsArrondissement(insee) ? "&type=arrondissement-municipal" : ""}&fields=nom,codesPostaux,codeDepartement`;
      const p = comFetchJson(url).then(j => (Array.isArray(j) && j[0]) || null);
      comGeoCache.set(insee, p);
      p.catch(() => comGeoCache.delete(insee));
    }
    return comGeoCache.get(insee);
  }
  function comFetchSections(insee) {
    if (!comGeomCache.has(insee)) {
      const p = comFetchJson(COM_CADASTRE + encodeURIComponent(insee) + "/geojson/sections").then(j => {
        if (!j || !Array.isArray(j.features)) throw new Error("contours invalides");
        return j;
      });
      comGeomCache.set(insee, p);
      p.catch(() => comGeomCache.delete(insee));
    }
    return comGeomCache.get(insee);
  }
  function comRetry(host, fn) {
    const b = document.createElement("button");
    b.type = "button"; b.className = "sec comretry"; b.textContent = "Réessayer";
    b.addEventListener("click", fn);
    host.appendChild(b);
  }

  // ---------- Sections de la page ----------

  const comRange = (a, b) => a != null && b != null ? `${comEur(a)} à ${comEur(b)}` : "–";

  function comKeyFigures(t, data, type) {
    const r = t.recent || {}, a = t.tout || {};
    const per = comPeriodeDates(data.periode) || comAnneesPeriode(data.periode);
    const now = r.medNow != null ? r : a;
    const q = data.indice && data.indice[type];
    const nonPub = `<div class="s">Moins de ${COM_MIN_N} ventes : non publié.</div>`;
    const gl = k => typeof glossBtn === "function" ? " " + glossBtn(k) : ""; // info-bulle « ? » (js/glossaire.js)
    return `<div class="kpis comkpis">
      <div class="kpi est"><div class="k">Prix médian récent (24 mois)${gl("mediane")}</div><div class="v">${comEsc(comEurM2(r.med))}</div>
        ${r.med != null ? `<div class="s">Fourchette 25–75 %${gl("fourchette")} : ${comEsc(comRange(r.p25, r.p75))}<br>${comEsc(comNf(r.n))} ventes</div>` : nonPub}</div>
      <div class="kpi"><div class="k">Prix médian sur la période${per ? ` (${comEsc(per)})` : ""}</div><div class="v">${comEsc(comEurM2(a.med))}</div>
        ${a.med != null ? `<div class="s">Fourchette 25–75 % : ${comEsc(comRange(a.p25, a.p75))}<br>${comEsc(comNf(a.n))} ventes</div>` : nonPub}</div>
      <div class="kpi"><div class="k">Prix actualisé${gl("actualisee")}</div><div class="v">${comEsc(comEurM2(now.medNow))}</div>
        <div class="s">${now.medNow != null && q ? `Prix ramenés au ${comEsc(comFmtQ(q))} par l'indice INSEE-Notaires (${comEsc(comZone(data, type) || "zone")}), ${now === r ? "ventes des 24 derniers mois" : "toute la période"}.` : "Indice INSEE indisponible ou moins de 5 ventes."}</div></div>
    </div>`;
  }

  function comPiecesTable(pieces) {
    const keys = ["1", "2", "3", "4", "5+"];
    const mx = Math.max(0, ...keys.map(k => pieces && pieces[k] && pieces[k].med || 0));
    const body = keys.map(k => {
      const p = (pieces && pieces[k]) || {};
      const pub = p.med != null;
      return `<tr><td data-label="Pièces">${k === "5+" ? "5 ou plus" : k}</td><td data-label="Ventes">${comEsc(comNf(p.n || 0))}</td><td data-label="Prix médian">${pub ? comEsc(comEurM2(p.med)) : `<span class="hint">moins de ${COM_MIN_N} ventes</span>`}</td>
        <td data-label="Repère" class="combarcell">${pub && mx ? `<span class="combar" aria-hidden="true"><i style="width:${Math.round(p.med / mx * 100)}%"></i></span>` : ""}</td></tr>`;
    }).join("");
    return `<table class="comtbl"><caption class="sr">Prix médian au m² selon le nombre de pièces</caption><thead><tr><th scope="col">Pièces</th><th scope="col">Ventes</th><th scope="col">Prix médian au m²</th><th scope="col"><span class="sr">Repère visuel</span></th></tr></thead><tbody>${body}</tbody></table>`;
  }

  function comValeurVerteHtml(data, type) {
    const vv = data.valeurVerte && data.valeurVerte[type];
    const v = comValeurVerteRows(vv);
    let h = `<h3 id="comVvTitre">Valeur verte de la commune${typeof glossBtn === "function" ? " " + glossBtn("valeurVerte") : ""}</h3>`;
    if (!v) {
      return h + `<p class="hint">Pas assez de ventes rattachées à un DPE dans cette commune (moins de ${COM_MIN_N}) pour comparer les prix selon l'étiquette énergie.</p>${comVvPrudence()}`;
    }
    const rows = v.rows.map(r => `<tr><td data-label="Étiquettes"><span class="lbl ${r.k[0] === "A" ? "B" : r.k[0] === "D" ? "D" : "F"}">${comEsc(r.court)}</span></td><td data-label="Ventes">${comEsc(comNf(r.n))}</td>
      <td data-label="Prix médian actualisé">${r.medNow != null ? comEsc(comEurM2(r.medNow)) : `<span class="hint">moins de ${COM_MIN_N} ventes</span>`}</td>
      <td data-label="Fourchette 25–75 %">${comEsc(comRange(r.p25, r.p75))}</td>
      <td data-label="Écart vs D–E">${r.k === "DE" ? `<span class="hint">référence</span>` : r.ecart != null ? `<b>${comEsc(comPctSigne(r.ecart))}</b>` : `<span class="hint">non calculé (moins de ${COM_MIN_ECART} ventes dans un des groupes)</span>`}</td></tr>`).join("");
    h += `<p>${v.taux != null ? `Sur ${comEsc(comNf(v.nVentes))} ventes ${type === "M" ? "de maisons" : "d'appartements"} de la commune, <b>${comEsc(comNf(v.nRattachees))}</b> (${comEsc(comPct(v.taux))}) ont pu être rapprochées d'un DPE` : `Rapprochement vente / DPE`}${v.nAmbigues ? ` ; ${comEsc(comNf(v.nAmbigues))} rapprochements ambigus écartés` : ""}.</p>`;
    h += `<table class="comtbl"><caption class="sr">Prix médian actualisé au m² selon le groupe d'étiquettes DPE</caption><thead><tr><th scope="col">Étiquettes</th><th scope="col">Ventes</th><th scope="col">Prix médian actualisé</th><th scope="col">Fourchette 25–75 %</th><th scope="col">Écart vs D–E</th></tr></thead><tbody>${rows}</tbody></table>`;
    h += comVvModeleHtml(vv.modele);
    if (vv.actualise === false) h += `<p class="hint">Indice INSEE indisponible : prix à la date de vente, non actualisés.</p>`;
    if (v.nApprox) h += `<p class="hint">${comEsc(comNf(v.nApprox))} DPE de moins de 40 m² recalculés en 2026 : exclus des médianes (étiquette approximative).</p>`;
    h += `<div id="comVvChart"></div>`;
    h += `<details class="comdet"><summary>Données du graphique (tableau)</summary><table class="comtbl"><thead><tr><th scope="col">Étiquettes</th><th scope="col">Prix médian actualisé au m²</th></tr></thead><tbody>${v.rows.map(r => `<tr><td data-label="Étiquettes">${comEsc(r.court)}</td><td data-label="Prix médian actualisé">${comEsc(comEurM2(r.medNow))}</td></tr>`).join("")}</tbody></table></details>`;
    return h + comVvPrudence();
  }
  const comVvPrudence = () => `<p class="hint comwarn" role="note">Prudence : ces écarts sont des corrélations, pas des causalités. Un logement mal classé diffère aussi par son âge, son emplacement, son étage ou son état. Seuls les DPE établis depuis juillet 2021 sont pris en compte, et seules les ventes rapprochées d'un DPE sont comptées. Information indicative, pas une expertise.</p>`;

  function comMethodHtml(data, meta, type) {
    const per = comPeriodeDates(data.periode);
    return `<details class="comdet" id="comMethode"><summary>Méthode et sources</summary><ul class="hint">
      <li>Ventes : Demandes de valeurs foncières (DVF, DGFiP, via Etalab)${per ? `, période ${comEsc(per)}` : ""}. Ventes retenues : mutations de type « Vente » portant un seul logement (appartement ou maison), surface Carrez si plausible sinon surface bâtie, prix entre 300 et 30 000 €/m². Ventes en l'état futur d'achèvement, adjudications et ventes de plusieurs logements exclues.</li>
      <li>Médianes et fourchette 25–75 % calculées sur les prix au m² à la date de vente ; aucune statistique n'est publiée sous ${COM_MIN_N} ventes. « Récent » : les 24 derniers mois de la période.</li>
      <li>Prix actualisé : prix ramenés au dernier trimestre de l'indice INSEE-Notaires des prix des logements anciens de la zone la plus locale disponible (${comEsc(comZone(data, type) || "zone non précisée")}).${typeof idxNote === "function" && data.insee ? (n => n ? " " + comEsc(n) : "")(idxNote(data.insee, type, comZone(data, type))) : ""}</li>
      <li>Valeur verte : rapprochement des ventes et des DPE (ADEME, base « DPE Logements existants », depuis juillet 2021) par adresse et date ; groupes d'étiquettes A–C, D–E, F–G ; écart affiché seulement avec ${COM_MIN_ECART} ventes ou plus dans chaque groupe comparé.</li>
      <li>Carte : contours des sections cadastrales (cadastre Etalab) ; une section de moins de ${COM_MIN_N} ventes est en gris (données insuffisantes).</li>
      <li>Quartiers : IRIS de l'INSEE (contours IGN « Contours… IRIS », Licence Ouverte 2.0) ; chaque vente est rattachée au quartier qui contient sa parcelle (position geo-dvf). Contours généralisés : une vente proche d'une limite peut être rattachée au quartier voisin. Un quartier n'est publié qu'à partir de ${COM_MIN_N} ventes ; seules les communes découpées en IRIS (en général 5 000 habitants et plus) en ont.</li>
      <li>Tension locative : zone tendue (zonage « TLV » du ministère, data.gouv), recensement de l'INSEE (API Melodi) et rotation, c'est-à-dire ventes retenues par année complète rapportées au parc de logements du recensement (voir le bloc « Tension locative »).</li>
      <li>Données générées ${meta && meta.genere ? `le ${comEsc(comFmtDate(meta.genere))}` : data.genere ? `le ${comEsc(comFmtDate(data.genere))}` : "automatiquement"}, mises à jour par une action GitHub planifiée. Statistiques indicatives, pas une expertise.</li></ul></details>`;
  }

  // ---------- Prix par quartier (IRIS) ----------

  function comIrisHtml(data, type, tri) {
    let h = `<h3 id="comIrisTitre">Prix par quartier (IRIS)${typeof glossBtn === "function" ? " " + glossBtn("iris") : ""}</h3>`;
    const etat = comIrisEtat(data);
    if (etat === "a-regenerer") return h + `<p class="hint" role="note">Prix par quartier pas encore disponibles pour cette commune : les données publiées datent d'avant leur ajout et seront régénérées à la prochaine mise à jour.</p>`;
    if (etat === "non-decoupee") return h + `<p class="hint" role="note">Commune non découpée en quartiers IRIS par l'INSEE (en général moins de 5 000 habitants) : le niveau quartier est la commune elle-même.</p>`;
    const rows = comIrisLignes(data, type);
    const cv = comIrisCouverture(data);
    if (!rows.length) return h + `<p class="hint">Aucun quartier publié n'a de vente de ${type === "M" ? "maisons" : "appartements"} sur la période.${cv ? " " + comEsc(cv) : ""}</p>`;
    return h + `<div id="comIris">${comIrisTable(rows, tri.key, tri.dir)}</div>
      <p class="hint">Ventes de toute la période${comPeriodeDates(data.periode) ? ` (${comEsc(comPeriodeDates(data.periode))})` : ""}, affectées au quartier IRIS (INSEE, contours IGN) par la position de la parcelle. Quartiers d'au moins ${COM_MIN_N} ventes (tous types) ; médiane non publiée sous ${COM_MIN_N} ventes du type ; lignes grisées sous 30 ventes, classées après les autres dans les tris par prix. ${comEsc(cv)}</p>`;
  }

  // ---------- Carte par section ----------

  function comDestroyMap() { if (comMap) { try { comMap.remove(); } catch { /* déjà retirée */ } comMap = null; } }

  function comMapSectionHtml() {
    return `<h3 id="comMapTitre">Prix au m² par section cadastrale</h3>
      <p class="hint" id="comMapMsg" role="status">Chargement de la carte…</p>
      <div id="comMap" role="region" aria-label="Carte du prix médian au m² par section cadastrale (le tableau équivalent figure sous la carte)"></div>
      <div id="comLegend" class="comlegend"></div>
      <div id="comSecTable"></div>`;
  }

  async function comDrawMap(host, data, type, actif) {
    const msg = host.querySelector("#comMapMsg"), el = host.querySelector("#comMap"), leg = host.querySelector("#comLegend");
    if (!msg || !el) return;
    if (typeof L === "undefined") { msg.textContent = "Carte indisponible (Leaflet non chargé)."; el.hidden = true; return; }
    const draw = async () => {
      msg.textContent = "Chargement de la carte…"; el.hidden = false;
      let geo;
      try { geo = await comFetchSections(data.insee); }
      catch (e) {
        if (!actif()) return;
        msg.textContent = "Contours cadastraux indisponibles (" + e.message + ").";
        comRetry(msg, draw);
        return;
      }
      if (!actif() || !host.contains(el)) return;
      const j = comJoinSections(data.sections, geo.features, type);
      const breaks = comClassBreaks(j.values, 5), nCl = breaks.length + 1;
      const colorOf = it => it.ok ? comColorFor(comClassOf(it.med, breaks), nCl) : COM_GRIS;
      comDestroyMap();
      comMap = L.map(el, { scrollWheelZoom: false });
      L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", { maxZoom: 19, attribution: typeof ATTR_OSM !== "undefined" ? ATTR_OSM : "© les contributeurs d'OpenStreetMap" }).addTo(comMap);
      const byFeature = new Map(j.items.map(it => [it.feature, it]));
      const gj = L.geoJSON({ type: "FeatureCollection", features: j.items.map(i => i.feature) }, {
        style: f => { const it = byFeature.get(f); return { color: "#475467", weight: 1, fillColor: colorOf(it), fillOpacity: it.ok ? 0.75 : 0.45, dashArray: it.ok ? null : "4 3" }; },
        onEachFeature: (f, layer) => {
          const it = byFeature.get(f);
          layer.bindTooltip(`<b>Section ${comEsc(it.key)}</b><br>${it.ok ? comEsc(comEurM2(it.med)) : "Données insuffisantes"}<br>${comEsc(comNf(it.n))} vente${it.n > 1 ? "s" : ""}`, { sticky: true });
        },
      }).addTo(comMap);
      try { comMap.fitBounds(gj.getBounds(), { padding: [10, 10] }); } catch { comMap.setView([46.6, 2.5], 6); }
      setTimeout(() => { if (comMap) comMap.invalidateSize(); }, 0);
      setTimeout(() => { if (comMap) comMap.invalidateSize(); }, 300);
      const legend = comLegend(j.values, breaks);
      msg.textContent = j.values.length ? `${j.values.length} section${j.values.length > 1 ? "s" : ""} avec au moins ${COM_MIN_N} ventes sur ${j.items.length}.` : `Aucune section n'atteint ${COM_MIN_N} ventes : pas de carte des prix.`;
      leg.innerHTML = `<ul class="comleg" aria-label="Légende de la carte">${legend.map(c => `<li><i style="background:${comColorFor(c.classe, nCl)}"></i>${Math.round(c.lo) === Math.round(c.hi) ? comEsc(comNf(c.lo)) : `${comEsc(comNf(c.lo))} à ${comEsc(comNf(c.hi))}`} €/m² <span class="hint">(${c.n} section${c.n > 1 ? "s" : ""})</span></li>`).join("")}<li><i class="comgris"></i>Données insuffisantes (moins de ${COM_MIN_N} ventes)</li></ul>`;
      const orph = j.orphelines.map(k => { const st = ((data.sections || []).find(x => String(x.s) === k) || {})[type] || {}; return { key: k, n: st.n || 0, med: Number.isFinite(st.med) ? st.med : null, ok: Number.isFinite(st.med) && st.n >= COM_MIN_N, orph: true }; });
      const rows = j.items.filter(i => i.n > 0).concat(orph).sort((a, b) => (b.med ?? -1) - (a.med ?? -1) || b.n - a.n);
      host.querySelector("#comSecTable").innerHTML = `<details class="comdet"><summary>Données de la carte (tableau par section)</summary><table class="comtbl"><thead><tr><th scope="col">Section</th><th scope="col">Ventes</th><th scope="col">Prix médian au m²</th></tr></thead><tbody>${rows.map(i => `<tr><td data-label="Section">${comEsc(i.key)}${i.orph ? ` <span class="hint">(contour introuvable, hors carte)</span>` : ""}</td><td data-label="Ventes">${comEsc(comNf(i.n))}</td><td data-label="Prix médian">${i.ok ? comEsc(comEurM2(i.med)) : `<span class="hint">moins de ${COM_MIN_N} ventes</span>`}</td></tr>`).join("")}</tbody></table></details>`;
    };
    await draw();
  }

  // ---------- Vue ----------

  // Bloc « Outils pro : passoires » ouvert, amené à l'écran, focus sur son résumé.
  function comVoirPassoires(host) {
    const d = host.querySelector("#comPassoiresDet");
    if (!d) return;
    d.open = true;
    const s = d.querySelector("summary");
    s.scrollIntoView({ block: "start" });
    s.focus({ preventScroll: true });
  }
  function routeCommune(query) {
    const host = document.getElementById("comView");
    if (!host) return;
    const S = comParseQuery(query);
    let ouvrirPas = new URLSearchParams(String(query || "")).get("passoires") === "1"; // menu « Outils pro → Passoires »
    // Retour sur la même commune et le même type (ex. depuis une fiche ouverte via les passoires) : on garde le DOM existant.
    if (S.insee && comKeep && comKeep.host === host && comKeep.insee === S.insee && comKeep.type === S.type && host.querySelector("#comOut #comPassoires")) {
      if (comMap) setTimeout(() => { if (comMap) comMap.invalidateSize(); }, 0);
      if (ouvrirPas) { comVoirPassoires(host); try { history.replaceState(null, "", comHash(S)); } catch { /* sans historique */ } return; }
      const t0 = host.querySelector("#comTitle"); if (t0) t0.focus({ preventScroll: false });
      return;
    }
    comKeep = null;
    const rt = ++comRouteTok;
    ++comLoadTok;
    const actif = () => rt === comRouteTok && comVueActive();
    comDestroyMap();
    if (comResize) { window.removeEventListener("resize", comResize); comResize = null; }
    let nom = "", plm = "", cur = null;   // nom saisi, parent PLM en attente d'arrondissement, { data } courant
    let ruesSort = { key: "n", dir: "desc" };
    let irisSort = { key: "med", dir: "desc" };

    host.innerHTML = `
      <h2 id="comTitle" tabindex="-1">Marché de la commune</h2>
      <p class="hint">Prix au m², évolution, rues, carte par section et valeur verte (écart de prix selon l'étiquette DPE), à partir des ventes DVF. Le lien de la page conserve la commune choisie. <a href="#/communes">Comparer plusieurs communes</a></p>
      <div class="comform">
        <label for="comCom">Commune ou code postal</label>
        <div class="comac">
          <input id="comCom" type="text" role="combobox" aria-autocomplete="list" aria-expanded="false" aria-controls="comList" aria-describedby="comMsg" autocomplete="off" inputmode="search" value="">
          <ul id="comList" role="listbox" aria-label="Communes proposées" hidden></ul>
        </div>
        <div id="comArr" hidden><label for="comArrSel">Arrondissement</label><select id="comArrSel"></select></div>
        <div class="comtype" role="group" aria-label="Type de bien">
          <button type="button" class="sec" data-type="A" aria-pressed="${S.type === "A"}">Appartements</button>
          <button type="button" class="sec" data-type="M" aria-pressed="${S.type === "M"}">Maisons</button>
        </div>
        <p class="hint" id="comMsg" role="status"></p>
      </div>
      <div id="comOut"></div>`;
    const $c = id => host.querySelector("#" + id);
    const out = $c("comOut"), com = $c("comCom"), list = $c("comList"), msg = $c("comMsg"), arrBox = $c("comArr"), arrSel = $c("comArrSel");
    const sync = () => { if (!actif()) return; try { history.replaceState(null, "", comHash({ insee: S.insee || plm, type: S.type })); } catch { /* sans historique */ } };
    const typeBtns = () => host.querySelectorAll(".comtype button");

    // --- rendu des résultats (type courant) ---
    function drawCharts() {
      if (!cur || !actif()) return;
      const t = cur.data.types[S.type];
      const evo = $c("comEvo");
      if (evo && t) evo.innerHTML = comEvolutionSvg(comEvolutionModel(t.trimestres, { width: Math.min(760, Math.max(300, Math.round(evo.clientWidth || 640))), height: 320 }));
      const vvc = $c("comVvChart"), vv = cur.data.valeurVerte && cur.data.valeurVerte[S.type];
      if (vvc && vv && vv.groupes) {
        const vals = COM_GROUPES.map(g => vv.groupes[g.k] && vv.groupes[g.k].medNow != null ? vv.groupes[g.k].medNow : null);
        if (vals.some(v => v != null)) vvc.innerHTML = comBarsSvg(comBarsModel(vals, { width: Math.min(520, Math.max(260, Math.round(vvc.clientWidth || 420))), height: 220 }),
          COM_GROUPES.map(g => g.court), COM_GROUPES.map(g => COM_GROUP_COLOR(g.k)));
      }
    }
    const COM_GROUP_COLOR = k => COM_GROUPE_COULEUR[k];

    let renderTok = 0;
    async function renderResult() {
      comDestroyMap();
      if (!cur) return;
      const my = ++renderTok;
      const data = cur.data, t = data.types[S.type], meta = await comFetchMeta();
      if (my !== renderTok || !actif() || !cur || cur.data !== data) return;
      const typeLib = S.type === "M" ? "maisons" : "appartements";
      let h = `<h3 class="comnom">${comEsc(data.nom || data.insee)} <span class="hint">· ${typeLib}${comPeriodeDates(data.periode) ? ` · ventes ${comEsc(comPeriodeDates(data.periode))}` : ""}</span></h3>`;
      if (typeof setPageTitle === "function") setPageTitle(data.nom || data.insee, "Commune");
      if (!t) {
        h += `<p class="hint" role="note">Aucune vente de ${typeLib} retenue dans cette commune sur la période (moins de ${COM_MIN_N} ventes). ${data.types[S.type === "A" ? "M" : "A"] ? `Essayez l'autre type de bien.` : ""}</p>`;
      } else {
        h += comKeyFigures(t, data, S.type);
        h += `<h3>Évolution trimestrielle</h3><div id="comEvo" class="comchart"></div>
          <p class="hint">Courbe : prix médian au m² par trimestre (non tracé sous ${COM_MIN_N} ventes). Barres : nombre de ventes.</p>
          <details class="comdet"><summary>Données du graphique (tableau)</summary>${comEvolutionTable(t.trimestres)}</details>`;
        h += `<h3>Prix par nombre de pièces</h3>${comPiecesTable(t.pieces)}`;
        h += `<h3>Classement des rues</h3>${t.rues && t.rues.length ? `<div id="comRues">${comRuesTable(t.rues, ruesSort.key, ruesSort.dir)}</div><p class="hint">Rues d'au moins ${COM_MIN_N} ventes, 30 au plus ; cliquez sur un en-tête pour trier.</p>` : `<p class="hint">Aucune rue n'atteint ${COM_MIN_N} ventes.</p>`}`;
        h += comIrisHtml(data, S.type, irisSort);
        h += comMapSectionHtml();
        h += comValeurVerteHtml(data, S.type);
      }
      const lk = comLiensHash(data.insee, S.type, null);
      h += `<p class="comlinks"><a class="btnlink" href="${comEsc(lk.estimer)}">Estimer un bien dans cette commune</a> <a class="btnlink" href="${comEsc(lk.investir)}">Loyers et rendement</a> <a class="btnlink" id="comLkPro" href="${comEsc(lk.prospection)}">DPE récents</a> <a class="btnlink" href="#/communes?insee=${encodeURIComponent(data.insee)}&amp;type=${S.type === "M" ? "M" : "A"}">Comparer avec d'autres communes</a></p>`;
      // Passoires : outil professionnel (liste de logements identifiables, RGPD), replié derrière « Outils pro » ; ouvert par le menu
      // « Outils pro → Passoires » (#/commune?…&passoires=1).
      h += `<div id="comTension"></div><details class="pro-outil" id="comPassoiresDet"${ouvrirPas ? " open" : ""}><summary>Outils pro : passoires F et G de la commune (prospection)</summary>`
        + `<p class="hint">Liste de logements classés F ou G, identifiables par leur adresse : réservée à un usage professionnel, dans le respect du RGPD (information des personnes, droit d'opposition).</p><div id="comPassoires"></div></details>`;
      h += comMethodHtml(data, meta, S.type);
      const pasOuvert = !!out.querySelector("#comPassoiresDet")?.open; // changement de type : bloc laissé ouvert par le lecteur
      out.innerHTML = h;
      if (pasOuvert) { const d = out.querySelector("#comPassoiresDet"); if (d) d.open = true; }
      drawCharts();
      if (typeof tensionRender === "function") tensionRender($c("comTension"), { insee: data.insee, data }); // zone tendue, recensement, rotation
      if (t) {
        $c("comRues") && $c("comRues").addEventListener("click", e => {
          const b = e.target.closest("button[data-sort]");
          if (!b) return;
          const k = b.dataset.sort;
          ruesSort = { key: k, dir: ruesSort.key === k && ruesSort.dir === "desc" ? "asc" : "desc" };
          $c("comRues").innerHTML = comRuesTable(cur.data.types[S.type].rues, ruesSort.key, ruesSort.dir);
          const nb = $c("comRues").querySelector(`button[data-sort="${k}"]`); if (nb) nb.focus();
        });
        $c("comIris") && $c("comIris").addEventListener("click", e => {
          const b = e.target.closest("button[data-sort]");
          if (!b) return;
          const k = b.dataset.sort;
          irisSort = { key: k, dir: irisSort.key === k ? (irisSort.dir === "desc" ? "asc" : "desc") : (k === "nom" ? "asc" : "desc") };
          $c("comIris").innerHTML = comIrisTable(comIrisLignes(cur.data, S.type), irisSort.key, irisSort.dir);
          const nb = $c("comIris").querySelector(`button[data-sort="${k}"]`); if (nb) nb.focus();
        });
        comDrawMap(out, data, S.type, () => actif() && cur && cur.data === data);
      }
      comLookup(data.insee).then(g => {
        if (!actif() || !cur || cur.data !== data || !g) return;
        const a = $c("comLkPro"); if (a) a.setAttribute("href", comLiensHash(data.insee, S.type, g.codesPostaux).prospection);
      }).catch(() => { /* lien départemental conservé */ });
      if (typeof renderPassoires === "function") {
        try { renderPassoires({ insee: data.insee, data, type: S.type, el: $c("comPassoires") }); } catch { /* module tiers : n'empêche pas la vue */ }
      }
      comKeep = { host, insee: data.insee, type: S.type };
      if (ouvrirPas) { // passoires=1 consommé : retiré de l'URL (sinon l'onglet Commune rouvrirait le bloc, et le menu serait sans effet)
        ouvrirPas = false; comVoirPassoires(host);
        if (actif()) try { history.replaceState(null, "", comHash(S)); } catch { /* sans historique */ }
      }
      if (comResize) window.removeEventListener("resize", comResize);
      comResize = (() => {
        let w = (document.getElementById("comEvo") || {}).clientWidth, tm = null;
        return () => { clearTimeout(tm); tm = setTimeout(() => { const e = $c("comEvo"); if (!actif() || !e || Math.abs(e.clientWidth - w) < 30) return; w = e.clientWidth; drawCharts(); }, 200); };
      })();
      window.addEventListener("resize", comResize);
    }

    // --- chargement ---
    function load() {
      const my = ++comLoadTok;
      cur = null; comKeep = null; comDestroyMap();
      if (comResize) { window.removeEventListener("resize", comResize); comResize = null; }
      if (!S.insee) { out.innerHTML = `<p class="hint">${plm ? "Choisissez un arrondissement." : ouvrirPas ? "Choisissez une commune pour afficher son marché et la liste de ses passoires F et G (outil pro)." : "Choisissez une commune pour afficher son marché."}</p>`; return; }
      const indispo = typeof dvfIndisponible === "function" ? dvfIndisponible(null, S.insee) : null;
      if (indispo) {
        out.innerHTML = `<div class="comabsent" role="note"><p><b>Pas de données DVF pour ${comEsc(nom || "la commune " + S.insee)}.</b></p><p>${comEsc(indispo.message)}</p><p><a class="btnlink" href="#/investir?insee=${encodeURIComponent(S.insee)}">Loyers et rendement de la commune</a></p></div><div id="comTension"></div>`; // Estimer repose aussi sur DVF : inutile ici
        if (typeof tensionRender === "function") tensionRender($c("comTension"), { insee: S.insee });
        return;
      }
      out.innerHTML = `<p class="hint" role="status">Chargement des données de la commune…</p>`;
      comFetchCommune(S.insee).then(async r => {
        if (my !== comLoadTok || !actif()) return;
        if (r.statut === "absent") {
          if (!nom) { try { const g = await comLookup(S.insee); if (g && my === comLoadTok && actif()) { nom = g.nom; com.value = g.nom; } } catch { /* nom facultatif */ } }
          if (my !== comLoadTok || !actif()) return;
          out.innerHTML = `<div class="comabsent" role="note"><p><b>Pas de données pour ${comEsc(nom || "la commune " + S.insee)}.</b></p>
            <p>Causes possibles : moins de ${COM_MIN_N} ventes de logements retenues sur la période, commune d'Alsace-Moselle (57, 67, 68) ou Mayotte (pas de DVF), ou données par commune pas encore générées (en local : voir le README, section « Données par commune »).</p>
            <p><a class="btnlink" href="#/estimer">Estimer un bien avec l'onglet Estimer</a></p></div><div id="comTension"></div>`;
          if (typeof tensionRender === "function") tensionRender($c("comTension"), { insee: S.insee });
          return;
        }
        cur = { data: r.data };
        if (!nom && r.data.nom) { nom = r.data.nom; com.value = nom; }
        await renderResult();
      }).catch(e => {
        if (my !== comLoadTok || !actif()) return;
        if (location.protocol === "file:") { out.innerHTML = `<p class="hint" role="status">Les données par commune ne peuvent pas être lues depuis un fichier local : servez le site avec un serveur local (voir le README, section « Données par commune »).</p><div id="comTension"></div>`;
          if (typeof tensionRender === "function") tensionRender($c("comTension"), { insee: S.insee }); // sans fichier commune : pas de rotation
          return;
        }
        out.innerHTML = `<p class="hint" role="status">Impossible de charger les données (${comEsc(e.message)}).</p>`;
        comRetry(out, load);
      });
    }

    // --- type de bien ---
    typeBtns().forEach(b => b.addEventListener("click", () => {
      const ty = b.dataset.type === "M" ? "M" : "A";
      if (ty === S.type) return;
      S.type = ty;
      typeBtns().forEach(x => x.setAttribute("aria-pressed", String(x.dataset.type === ty)));
      sync();
      if (cur) renderResult();
    }));

    // --- commune : autocomplétion accessible (combobox + listbox) ---
    let opts = [], active = -1, timer = null;
    const closeList = () => { list.hidden = true; list.innerHTML = ""; com.setAttribute("aria-expanded", "false"); com.removeAttribute("aria-activedescendant"); opts = []; active = -1; };
    const setActive = i => {
      active = i;
      [...list.children].forEach((li, k) => li.setAttribute("aria-selected", k === i ? "true" : "false"));
      if (i >= 0) { com.setAttribute("aria-activedescendant", "comOpt" + i); const li = list.children[i]; if (li && li.scrollIntoView) li.scrollIntoView({ block: "nearest" }); }
      else com.removeAttribute("aria-activedescendant");
    };
    async function choisir(c) {
      closeList(); formErreurChamp(com, null);
      nom = c.nom; com.value = c.nom; S.insee = c.code; plm = ""; arrBox.hidden = true;
      if (COM_PLM[c.code]) {
        S.insee = ""; plm = c.code; msg.textContent = "Chargement des arrondissements…";
        try {
          const arr = await comArrondissements(c.code);
          if (!actif() || com.value !== c.nom) return;
          arrSel.innerHTML = `<option value="">Choisir un arrondissement</option>` + arr.map(a => `<option value="${comEsc(a.code)}">${comEsc(a.nom)}</option>`).join("");
          arrBox.hidden = false; msg.textContent = ""; arrSel.focus();
        } catch (e) {
          if (!actif()) return;
          msg.textContent = "Arrondissements indisponibles (" + e.message + ").";
          comRetry(msg, () => choisir(c));
        }
        sync(); load(); return;
      }
      msg.textContent = ""; sync(); load();
    }
    arrSel.addEventListener("change", () => {
      const o = arrSel.selectedOptions[0];
      S.insee = arrSel.value; nom = arrSel.value ? o.textContent : ""; if (nom) com.value = nom;
      sync(); load();
    });
    async function suggere() {
      const my = ++comGeoTok, t = com.value.trim();
      if (t.length < 2) { closeList(); return; }
      let res;
      try { res = await comGeoSearch(t); } catch (e) { if (my === comGeoTok && actif()) msg.textContent = "Recherche de commune indisponible (" + e.message + ")."; return; }
      if (my !== comGeoTok || !actif() || document.activeElement !== com) return;
      msg.textContent = res.length ? `${res.length} commune${res.length > 1 ? "s" : ""} proposée${res.length > 1 ? "s" : ""}.` : "Aucune commune trouvée.";
      opts = res;
      list.innerHTML = res.map((c, i) => `<li id="comOpt${i}" role="option" aria-selected="false" data-i="${i}">${comEsc(c.nom)} <span class="hint">${comEsc((c.codesPostaux || [])[0] || "")} · ${comEsc(c.codeDepartement || comDepartement(c.code))}</span></li>`).join("");
      list.hidden = !res.length; com.setAttribute("aria-expanded", res.length ? "true" : "false"); active = -1;
    }
    com.addEventListener("input", () => {
      if ((S.insee || plm) && com.value !== nom) { S.insee = ""; plm = ""; nom = ""; arrBox.hidden = true; sync(); load(); }
      clearTimeout(timer); timer = setTimeout(suggere, 250);
    });
    com.addEventListener("keydown", e => {
      if (e.key === "ArrowDown" && opts.length) { e.preventDefault(); setActive((active + 1) % opts.length); }
      else if (e.key === "ArrowUp" && opts.length) { e.preventDefault(); setActive((active - 1 + opts.length) % opts.length); }
      else if (e.key === "Enter" && opts.length) { e.preventDefault(); choisir(opts[active >= 0 ? active : 0]); }
      else if (e.key === "Escape") closeList();
    });
    com.addEventListener("blur", () => { clearTimeout(timer); ++comGeoTok; setTimeout(closeList, 150); });
    // Commune saisie sans choix dans les propositions : message inline au blur (pas pendant la frappe), effacé dès la correction.
    let comTouche = false;
    com.addEventListener("input", () => { comTouche = true; });
    com.addEventListener("blur", () => setTimeout(() => {
      if (!actif()) return;
      formErreurChamp(com, formCommuneErreur({ texte: com.value, resolue: !!S.insee, enAttente: !!plm, touche: comTouche }) || null);
    }, 200));
    list.addEventListener("mousedown", e => {
      const li = e.target.closest("li[data-i]");
      if (li) { e.preventDefault(); choisir(opts[Number(li.dataset.i)]); }
    });

    // --- état initial (hash) ---
    if (COM_PLM[S.insee]) {
      const parent = S.insee; nom = COM_PLM[parent]; com.value = nom;
      choisir({ code: parent, nom });
    } else {
      if (S.insee) com.value = S.insee; // le nom arrive avec les données
      load();
    }
    const titre = $c("comTitle");
    if (titre) titre.focus({ preventScroll: false });
  }
  window.routeCommune = routeCommune;
  window.comFetchCommune = comFetchCommune; // cache des fichiers partagé avec le comparateur (js/comparateur-communes.js)
}
