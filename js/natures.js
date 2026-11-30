// ---------------------------------------------------------------------------
// Autres natures de vente DVF (P2.4) : VEFA, adjudications, terrains à bâtir, locaux commerciaux.
// Fonctions pures (analyseNatures et ses sous-fonctions) + rendu (renderAutresVentes). Chargé après market.js.
// Aucune requête réseau : on exploite les lignes DVF déjà lues par market.js (mkState.rows).
// ---------------------------------------------------------------------------

// Sous Node (tests), on récupère les fonctions de market.js ; dans le navigateur, ce sont des globales.
const natDeps = typeof module !== "undefined" ? require("./market.js") : null;

const NAT_MIN_N = 5; // en dessous : « échantillon faible »
const NAT_VEFA = "Vente en l'état futur d'achèvement";
const NAT_ADJ = "Adjudication";
const NAT_TERRAIN = "Vente terrain à bâtir";
const NAT_COMMERCE = "Local industriel. commercial ou assimilé";
// Bornes de plausibilité (valeurs aberrantes écartées : prix symboliques, ventes groupées, erreurs de saisie).
// Logements VEFA et adjudications : mêmes bornes que toSales (300 – 30 000 €/m², surface ≥ 9 m²).
const NAT_TERRAIN_M2 = [5, 3000];     // €/m² de terrain
const NAT_TERRAIN_SURF = [50, 50000]; // m² de terrain
const NAT_COMMERCE_M2 = [100, 30000]; // €/m² bâti
const NAT_COMMERCE_SURF = [10, 5000]; // m² bâtis

const natMissing = v => v == null || v === "None" || v === "nan" || v === "";
const natNum = v => natMissing(v) ? null : (Number.isFinite(Number(v)) ? Number(v) : null);
const natStr = v => natMissing(v) ? "" : String(v);

function natQuantile(arr, q) {
  if (!arr.length) return null;
  const s = [...arr].sort((a, b) => a - b), i = (s.length - 1) * q, lo = Math.floor(i);
  return s[lo] + (s[Math.ceil(i)] - s[lo]) * (i - lo);
}
const natMedian = arr => natQuantile(arr, .5);

// Distance en mètres (approximation équirectangulaire, suffisante à l'échelle de quelques centaines de mètres).
function natDist(a, b) {
  const k = 111320, dLat = (b[0] - a[0]) * k, dLon = (b[1] - a[1]) * k * Math.cos((a[0] + b[0]) / 2 * Math.PI / 180);
  return Math.hypot(dLat, dLon);
}

// DVF a une ligne par local et par parcelle : regroupement par mutation.
function natGroupBy(rows) {
  const by = new Map();
  for (const x of rows || []) {
    if (!by.has(x.id_mutation)) by.set(x.id_mutation, []);
    by.get(x.id_mutation).push(x);
  }
  return by;
}
// Position de la mutation : première ligne géolocalisée.
function natPos(rs) {
  for (const x of rs) { const lat = natNum(x.latitude), lon = natNum(x.longitude); if (lat != null && lon != null) return [lat, lon]; }
  return null;
}
const natToSales = rows => (natDeps ? natDeps.toSales : toSales)(rows);
const natPrep = (sales, opts) => (natDeps ? natDeps.prepSales : prepSales)(sales, opts);

// Ventes d'un seul logement d'une nature donnée : on réutilise toSales (surface Carrez/bâtie, bornes de prix) en
// présentant la nature comme une « Vente ». → ventes avec dist, limitées au rayon R.
function natLogements(rows, nature, ll, R, index) {
  const sub = (rows || []).filter(x => x.nature_mutation === nature).map(x => ({ ...x, nature_mutation: "Vente" }));
  const sales = natToSales(sub).map(s => ({ ...s, dist: natDist(ll, s.pos) })).filter(s => s.dist <= R);
  return natPrep(sales, { index });
}

const natPeriod = dates => { const d = dates.filter(Boolean).sort(); return d.length ? [d[0], d[d.length - 1]] : null; };

// Comparables de market.js ramenés à une base brute : prepSales(deduct) peut avoir retiré le prix des dépendances de m2 / m2Now,
// ce que les ventes VEFA / adjudications ne subissent pas. On revient au prix brut (m2Brut) et on conserve le rapport d'actualisation.
const natBrut = arr => arr.map(s => ({ ...s, m2Now: s.m2Now && s.m2 ? s.m2Now * (s.m2Brut ?? s.m2) / s.m2 : s.m2Now, m2: s.m2Brut ?? s.m2 }));
// Même filtre de surface que market.js (±30 % de la surface du bien) quand la case « surfaces comparables » est cochée ; surf null : pas de filtre.
const natInRange = (s, surf) => !surf || Math.abs(s.surface - surf) / surf <= 0.30;

// Compare deux séries de ventes de façon cohérente : en prix actualisés (m2Now) si toutes les ventes en ont et qu'il y a au moins
// 3 références actualisées, sinon en prix à la date de vente. → { mode: "actualisé" | "à la date", get }
function natMode(sales, refs) {
  const ok = sales.length && sales.every(s => s.m2Now) && refs.filter(s => s.m2Now).length >= 3;
  return ok ? { mode: "actualisé", get: s => s.m2Now } : { mode: "à la date", get: s => s.m2 };
}

// VEFA : programmes neufs = ventes VEFA d'un seul logement regroupées par parcelle.
// Écart du prix neuf médian avec l'ancien : comparables `comps` du même type que le bien (déjà filtrés par market.js).
// → null s'il n'y a aucune VEFA dans le rayon.
function analyseVefa(rows, { ll, R, comps = [], typeLabel, index = null, surf = null }) {
  const all = natLogements(rows, NAT_VEFA, ll, R, index);
  if (!all.length) return null;
  const byP = new Map();
  for (const s of all) { if (!byP.has(s.parcelle)) byP.set(s.parcelle, []); byP.get(s.parcelle).push(s); }
  const programmes = [...byP].map(([parcelle, ss]) => ({ parcelle, n: ss.length, med: natMedian(ss.map(s => s.m2)),
    periode: natPeriod(ss.map(s => s.date)), dist: Math.min(...ss.map(s => s.dist)) }))
    .sort((a, b) => b.n - a.n || a.dist - b.dist);
  const neufs = all.filter(s => (!typeLabel || s.type === typeLabel) && natInRange(s, surf));
  const anciens = natBrut(comps.filter(s => !typeLabel || s.type === typeLabel));
  let ecart = null, mode = null, medNeuf = null, medAncien = null;
  if (neufs.length && anciens.length) {
    const m = natMode(neufs, anciens);
    mode = m.mode;
    medNeuf = natMedian(neufs.map(m.get)); medAncien = natMedian(anciens.map(m.get).filter(Boolean));
    if (medAncien) ecart = (medNeuf / medAncien - 1) * 100;
  }
  return { n: all.length, programmes, periode: natPeriod(all.map(s => s.date)), med: natMedian(all.map(s => s.m2)),
    nNeufsType: neufs.length, nAnciens: anciens.length, medNeuf, medAncien, ecart, mode, surfFiltre: !!surf, faible: all.length < NAT_MIN_N };
}

// Adjudications : ventes aux enchères d'un seul logement du même type que le bien. Décote médiane par rapport aux ventes classiques
// du même type : en prix actualisés si possible (référence = médiane des comparables), sinon par rapport à la médiane des comparables
// de la même année (au moins 3 par année). → null s'il n'y a aucune adjudication.
function analyseAdjudications(rows, { ll, R, comps = [], typeLabel, index = null, surf = null }) {
  const adj = natLogements(rows, NAT_ADJ, ll, R, index).filter(s => !typeLabel || s.type === typeLabel);
  if (!adj.length) return null;
  const refs = natBrut(comps.filter(s => !typeLabel || s.type === typeLabel));
  const cmp = adj.filter(s => natInRange(s, surf));
  const m = natMode(cmp, refs);
  const ratios = [];
  if (m.mode === "actualisé") {
    const ref = natMedian(refs.map(s => s.m2Now).filter(Boolean));
    for (const s of cmp) ratios.push(s.m2Now / ref - 1);
  } else {
    for (const s of cmp) {
      const same = refs.filter(c => c.date.slice(0, 4) === s.date.slice(0, 4)).map(c => c.m2);
      if (same.length >= 3) ratios.push(s.m2 / natMedian(same) - 1);
    }
  }
  const decote = ratios.length ? natMedian(ratios) * 100 : null; // négatif = décote
  return { n: adj.length, med: natMedian(adj.map(s => s.m2)), periode: natPeriod(adj.map(s => s.date)),
    decote, nComparees: ratios.length, nRef: refs.length, mode: ratios.length ? m.mode : null, surfFiltre: !!surf, faible: adj.length < NAT_MIN_N };
}

// Terrains à bâtir : prix au m² de terrain = prix / somme des surfaces des parcelles distinctes (une ligne DVF par parcelle et
// nature de culture ; les lignes répétées par local ne sont comptées qu'une fois). Les mutations qui contiennent un logement sont écartées.
function analyseTerrains(rows, { ll, R }) {
  const out = [];
  for (const [id, rs] of natGroupBy(rows)) {
    if (rs[0].nature_mutation !== NAT_TERRAIN) continue;
    if (rs.some(x => x.type_local === "Appartement" || x.type_local === "Maison")) continue;
    const pos = natPos(rs), prix = natNum(rs[0].valeur_fonciere);
    if (!pos || !prix || natDist(ll, pos) > R) continue;
    const seen = new Map();
    for (const x of rs) { const sf = natNum(x.surface_terrain); if (sf > 0) seen.set(`${x.id_parcelle}|${natStr(x.nature_culture)}|${sf}`, sf); }
    const surface = [...seen.values()].reduce((a, b) => a + b, 0);
    if (surface < NAT_TERRAIN_SURF[0] || surface > NAT_TERRAIN_SURF[1]) continue;
    const m2 = prix / surface;
    if (m2 < NAT_TERRAIN_M2[0] || m2 > NAT_TERRAIN_M2[1]) continue;
    out.push({ id, date: rs[0].date_mutation, prix, surface, m2, dist: natDist(ll, pos) });
  }
  return natStats(out);
}

// Locaux commerciaux : mutations (nature « Vente ») dont les locaux sont uniquement des locaux commerciaux, avec dépendances tolérées ;
// prix au m² bâti (somme des surfaces des locaux distincts : même parcelle / surface / lot comptés une fois).
function analyseCommerces(rows, { ll, R }) {
  const out = [];
  for (const [id, rs] of natGroupBy(rows)) {
    if (rs[0].nature_mutation !== "Vente") continue;
    const typed = rs.filter(x => !natMissing(x.type_local));
    const shops = typed.filter(x => x.type_local === NAT_COMMERCE);
    if (!shops.length || typed.some(x => x.type_local !== NAT_COMMERCE && x.type_local !== "Dépendance")) continue;
    const pos = natPos(shops), prix = natNum(rs[0].valeur_fonciere);
    if (!pos || !prix || natDist(ll, pos) > R) continue;
    const locals = new Map();
    for (const x of shops) locals.set(`${x.id_parcelle}|${x.surface_reelle_bati}|${natStr(x.lot1_numero)}`, natNum(x.surface_reelle_bati) || 0);
    const surface = [...locals.values()].reduce((a, b) => a + b, 0);
    if (surface < NAT_COMMERCE_SURF[0] || surface > NAT_COMMERCE_SURF[1]) continue;
    const m2 = prix / surface;
    if (m2 < NAT_COMMERCE_M2[0] || m2 > NAT_COMMERCE_M2[1]) continue;
    out.push({ id, date: rs[0].date_mutation, prix, surface, m2, dist: natDist(ll, pos) });
  }
  return natStats(out);
}

function natStats(list) {
  if (!list.length) return null;
  const m2 = list.map(x => x.m2);
  return { n: list.length, med: natMedian(m2), p25: natQuantile(m2, .25), p75: natQuantile(m2, .75), min: Math.min(...m2), max: Math.max(...m2),
    periode: natPeriod(list.map(x => x.date)), faible: list.length < NAT_MIN_N, ventes: list };
}

// Point d'entrée pur : { vefa, adjudications, terrains, commerces } (chaque bloc null s'il n'a aucune donnée).
function analyseNatures(rows, { ll, R, comps = [], typeLabel, index = null, surf = null }) {
  const o = { ll, R, comps, typeLabel, index, surf };
  return { vefa: analyseVefa(rows, o), adjudications: analyseAdjudications(rows, o), terrains: analyseTerrains(rows, o), commerces: analyseCommerces(rows, o) };
}

// ---- Rendu -----------------------------------------------------------------
let natToken = 0;
function renderAutresVentes({ rows, ll, R, comps, typeLabel, index, surf = null, el }) {
  if (!el) return;
  const token = ++natToken;
  const wasOpen = !!el.querySelector("details")?.open; // conservé quand market.js rappelle le rendu (dépendances déduites)
  if (!rows || !rows.length) { el.innerHTML = ""; return; }
  const a = analyseNatures(rows, { ll, R, comps, typeLabel, index, surf });
  if (token !== natToken) return;
  const blocks = [];
  const per = p => p ? (p[0] === p[1] ? fmtDate(p[0]) : `${fmtDate(p[0])} → ${fmtDate(p[1])}`) : "";
  const weak = n => n < NAT_MIN_N ? ` <span class="note orange">Échantillon faible (${n} vente${n > 1 ? "s" : ""}) : à prendre avec prudence.</span>` : "";
  const sn = n => `${n} vente${n > 1 ? "s" : ""}`;
  const tl = esc(String(typeLabel || "bien").toLowerCase());

  if (a.vefa) {
    const v = a.vefa;
    const cmp = v.ecart != null
      ? `<p>Prix neuf médian ${eur(v.medNeuf)}/m² (${sn(v.nNeufsType)} de ${tl}) contre ${eur(v.medAncien)}/m² pour l'ancien (${sn(v.nAnciens)} comparables) :
        <b>${pct(v.ecart)}</b> pour le neuf${v.surfFiltre ? " (surfaces comparables, ±30 %, des deux côtés)" : ""}. Comparaison en prix ${v.mode === "actualisé" ? "actualisés avec l'indice INSEE-Notaires (neuf et ancien ramenés à la même date)" : "à la date de chaque vente (non actualisés, les dates peuvent différer)"}.</p>`
      : `<p class="hint">Écart neuf / ancien non calculable (pas de ${tl} neuf ou ancien comparable).</p>`;
    blocks.push(`<h4>Logements neufs (VEFA)</h4>
      <p><b>${sn(v.n)}</b> en l'état futur d'achèvement, ${v.programmes.length} programme${v.programmes.length > 1 ? "s" : ""} (par parcelle), médiane ${eur(v.med)}/m² à la date de vente, du ${per(v.periode)}.${weak(v.n)}</p>
      <div class="tbl"><table class="nat-table"><thead><tr><th>Parcelle</th><th class="num">Ventes</th><th class="num">Médiane €/m²</th><th>Période</th></tr></thead><tbody>
      ${v.programmes.slice(0, 8).map(p => `<tr><td data-label="Parcelle">${esc(p.parcelle)}</td><td class="num" data-label="Ventes">${p.n}</td>
        <td class="num" data-label="Médiane €/m²">${eur(p.med)}</td><td data-label="Période">${per(p.periode)}</td></tr>`).join("")}</tbody></table></div>${cmp}`);
  }
  if (a.adjudications) {
    const j = a.adjudications;
    const dec = j.decote != null
      ? `<p>Décote médiane : <b>${pct(j.decote)}</b> par rapport aux ventes classiques de ${tl}${j.surfFiltre ? " de surface comparable" : ""}, dépendances non déduites (${j.nComparees} adjudication${j.nComparees > 1 ? "s" : ""} comparée${j.nComparees > 1 ? "s" : ""}, ${j.nRef} ventes de référence ; prix ${j.mode === "actualisé" ? "actualisés" : "à la date, par rapport à la médiane de la même année"}).</p>`
      : `<p class="hint">Décote non calculable (moins de 3 ventes classiques de référence).</p>`;
    blocks.push(`<h4>Ventes aux enchères (adjudications)</h4>
      <p><b>${sn(j.n)}</b> de ${tl} (un seul logement), médiane ${eur(j.med)}/m² à la date de vente, du ${per(j.periode)}.${weak(j.n)}</p>${dec}`);
  }
  const stat = (titre, s, unite, extra) => { if (s) blocks.push(`<h4>${titre}</h4>
      <p><b>${sn(s.n)}</b>, médiane <b>${eur(s.med)}/${unite}</b> (fourchette 25–75 % : ${eur(s.p25)} – ${eur(s.p75)} ; extrêmes ${eur(s.min)} – ${eur(s.max)}), du ${per(s.periode)}.${weak(s.n)}</p>
      <p class="hint">${extra}</p>`); };
  stat("Terrains à bâtir", a.terrains, "m² de terrain", `Prix divisé par la surface cumulée des parcelles distinctes de la vente ; ventes entre ${NAT_TERRAIN_M2[0]} et ${NAT_TERRAIN_M2[1].toLocaleString("fr-FR")} €/m² retenues.`);
  stat("Locaux commerciaux", a.commerces, "m² bâti", `Ventes de locaux commerciaux seuls (dépendances tolérées), prix par m² bâti ; ventes entre ${NAT_COMMERCE_M2[0]} et ${NAT_COMMERCE_M2[1].toLocaleString("fr-FR")} €/m² retenues.`);

  if (!blocks.length) {
    el.innerHTML = `<p class="hint">Aucune autre nature de vente (VEFA, adjudication, terrain à bâtir, local commercial) dans ce rayon.</p>`;
    return;
  }
  el.innerHTML = `<details class="method nat"${wasOpen ? " open" : ""}><summary>Autres marchés du secteur</summary>${blocks.join("")}
    <p class="hint">Méthode : lignes DVF du rayon de ${R} m, regroupées par mutation ; valeurs aberrantes écartées (bornes ci-dessus). Chiffres indicatifs, ce n'est <u>pas une expertise</u>.</p></details>`;
}

if (typeof module !== "undefined") module.exports = { analyseNatures, analyseVefa, analyseAdjudications, analyseTerrains, analyseCommerces, natQuantile, natMedian, natDist, NAT_MIN_N };
