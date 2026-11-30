// ---------------------------------------------------------------------------
// Valeur verte dans le rayon (P2.6) : prix au m² médian des ventes DVF par groupe d'étiquettes DPE (A–C, D–E, F–G).
// Chaque vente est rapprochée de son DPE (même adresse, même type, surface à ±10 %, DPE daté autour de la vente).
// Fonctions pures + requête ADEME à la demande (lourde : bouton). Chargé après market.js.
// ---------------------------------------------------------------------------

// Sous Node (tests), on récupère les fonctions de market.js et rules.js ; dans le navigateur, ce sont des globales.
const vvDeps = typeof module !== "undefined" ? { ...require("./market.js"), ...require("./rules.js") } : null;

const VV_MIN_N = 20;         // au moins 20 ventes dans chaque groupe pour afficher un écart en %
const VV_MIN_AFF = 5;        // 5 à 19 ventes : médiane « indicative » sans écart ; moins de 5 : « échantillon trop faible », rien d'affiché
const VV_CACHE_MAX = 4;      // entrées conservées (LRU) : une réponse ADEME peut peser plusieurs Mo
const VV_MAX_LIGNES = 10000; // plafond de DPE téléchargés (zone très dense : troncature signalée)
const VV_PAGE = 1000;
const VV_TIMEOUT = 25000;
const VV_SURF_TOL = 0.10;
const VV_APRES_MOIS = 1;     // DPE établi au plus tard 1 mois après la vente
const VV_AVANT_ANS = 10;     // et au plus tôt 10 ans avant
const VV_GROUPES = [["AC", "A–C"], ["DE", "D–E"], ["FG", "F–G"]];
const VV_SELECT = ["numero_dpe", "numero_voie_ban", "nom_rue_ban", "type_batiment", "surface_habitable_logement", "etiquette_dpe", "etiquette_ges",
  "date_etablissement_dpe", "date_derniere_modification_dpe", "conso_5_usages_par_m2_ep", "conso_5_usages_par_m2_ef",
  "emission_ges_5_usages_par_m2", "classe_altitude"].join(",");

function vvFn(name) {
  if (vvDeps) return vvDeps[name];
  return name === "addrKey" ? addrKey : avant2026;
}

// Groupe d'étiquettes : "AC", "DE", "FG" ; null si l'étiquette n'est pas A–G.
function groupeEtiq(e) {
  const l = String(e || "").trim().toUpperCase();
  if (/^[A-C]$/.test(l)) return "AC";
  if (/^[D-E]$/.test(l)) return "DE";
  if (/^[F-G]$/.test(l)) return "FG";
  return null;
}

// Étiquette en vigueur à la vente : celle d'origine d'un DPE antérieur au recalcul ADEME de 2026 (avant2026), sinon l'actuelle.
// Si l'ancienne étiquette n'est pas reconstructible (DPE recalculé mais etiq null) : actuelle avec approx = true.
// saleDate (AAAA-MM-JJ, facultatif) : si la vente a eu lieu après la dernière modification du DPE (recalcul), l'étiquette actuelle était déjà en vigueur.
// → { etiq, src: "avant2026" | "actuelle", approx } ; etiq null si aucune étiquette valide.
function etiquetteVente(dpe, saleDate) {
  const actuelle = String(dpe?.etiquette_dpe || "").trim().toUpperCase();
  const tm = vvDay(dpe?.date_derniere_modification_dpe), ts = vvDay(saleDate);
  const av = ts != null && tm != null && tm <= ts ? null : vvFn("avant2026")(dpe || {});
  if (av && av.etiq) return { etiq: av.etiq, src: "avant2026", approx: false };
  return { etiq: groupeEtiq(actuelle) ? actuelle : null, src: "actuelle", approx: !!av }; // av sans etiq : reconstruction impossible
}

const vvDay = s => { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(s || "")); return m ? Date.UTC(+m[1], +m[2] - 1, +m[3]) : null; };
function vvAddMonths(t, n) { const d = new Date(t); d.setUTCMonth(d.getUTCMonth() + n); return d.getTime(); }

// Rapprochement d'une vente DVF (objet toSales : numero, suffixe, voie, type, surface, surfaceBati, date) avec les DPE du rayon.
// Critères : même adresse normalisée (addrKey : « 13bis » du DPE = « 13 » + suffixe « B » de DVF), même type, surface DPE à ±10 % de
// la surface retenue ou bâtie, DPE établi entre 10 ans avant et 1 mois après la vente.
// Un même logement diagnostiqué plusieurs fois (même surface) : on garde le DPE le plus récent avant la vente (à défaut le plus ancien
// des DPE tolérés après la vente). Si les logements candidats restants (surfaces différentes) donnent des groupes d'étiquette
// différents → ambigu, non rattaché.
// → { status: "ok", dpe, etiq, groupe, src, approx } | { status: "ambigu", n } | { status: "aucun" }
function matchDpeVente(sale, dpes) {
  const idx = dpes instanceof Map ? dpes : indexDpes(dpes);
  const key = vvFn("addrKey")(sale.numero, sale.voie, sale.suffixe);
  const t = vvDay(sale.date);
  if (!key || t == null) return { status: "aucun" };
  const fin = vvAddMonths(t, VV_APRES_MOIS), debut = vvAddMonths(t, -12 * VV_AVANT_ANS);
  const type = String(sale.type || "").toLowerCase();
  const cands = [];
  for (const d of idx.get(key) || []) {
    if (String(d.type_batiment || "").toLowerCase() !== type) continue;
    const sd = Number(d.surface_habitable_logement);
    if (!(sd > 0) || ![sale.surface, sale.surfaceBati].some(v => v && Math.abs(sd - v) / v <= VV_SURF_TOL)) continue;
    const td = vvDay(d.date_etablissement_dpe);
    if (td == null || td > fin || td < debut) continue;
    const e = etiquetteVente(d, sale.date);
    if (!groupeEtiq(e.etiq)) continue;
    cands.push({ d, td, sd, e });
  }
  if (!cands.length) return { status: "aucun" };
  // Un logement = une surface (arrondie au 0,1 m²) ; on retient son DPE le plus récent avant la vente, sinon le plus ancien après.
  const byLog = new Map();
  for (const c of cands) {
    const k = Math.round(c.sd * 10);
    (byLog.get(k) || byLog.set(k, []).get(k)).push(c);
  }
  const reps = [...byLog.values()].map(list => {
    const avant = list.filter(c => c.td <= t).sort((a, b) => b.td - a.td);
    return avant.length ? avant[0] : list.sort((a, b) => a.td - b.td)[0];
  });
  const groupes = new Set(reps.map(c => groupeEtiq(c.e.etiq)));
  if (groupes.size > 1) return { status: "ambigu", n: reps.length };
  // Même groupe : on garde le plus proche de la surface de la vente.
  const ref = sale.surface || sale.surfaceBati;
  reps.sort((a, b) => Math.abs(a.sd - ref) - Math.abs(b.sd - ref));
  const c = reps[0];
  return { status: "ok", dpe: c.d, etiq: c.e.etiq, groupe: groupeEtiq(c.e.etiq), src: c.e.src, approx: c.e.approx };
}

// Index des DPE par adresse normalisée (addrKey), construit une fois par réponse ADEME : le rapprochement devient un accès direct
// au lieu d'un parcours de tous les DPE pour chaque vente. → Map addrKey → [dpe].
function indexDpes(dpes) {
  const f = vvFn("addrKey"), idx = new Map();
  for (const d of dpes || []) {
    const k = f(d.numero_voie_ban, d.nom_rue_ban);
    if (!k) continue;
    if (!idx.has(k)) idx.set(k, []);
    idx.get(k).push(d);
  }
  return idx;
}

// Valeur verte : sales = ventes du rayon (même type que le bien, avec m2 et éventuellement m2Now), dpes = lignes ADEME du rayon.
// Prix au m² : actualisé (m2Now) si toutes les ventes rattachées en ont, sinon à la date (actualise = false pour tout le monde).
// Les ventes rattachées avec une étiquette non reconstituée (DPE recalculé en 2026, ancienne étiquette inconnue) sont comptées
// (nApprox) mais exclues des médianes. Écart en % vs groupe D–E seulement si les deux groupes ont au moins VV_MIN_N ventes ;
// de VV_MIN_AFF à VV_MIN_N - 1 : médiane « indicative » ; en dessous : « faible », médiane non affichée.
// dpes : tableau ou index (indexDpes) ; cache : Map facultative id de vente → résultat du rapprochement (indépendant du prix, donc
// réutilisable quand la déduction des dépendances change les prix).
// → { nVentes, nRattachees, nUtilisees, nAmbigues, nApprox, taux, actualise, groupes: { AC, DE, FG, tous: { n, med, p25, p75, faible, indicatif, ecart } } }
function valeurVerte(sales, dpes, cache = null) {
  const idx = dpes instanceof Map ? dpes : indexDpes(dpes);
  const matched = [];
  let ambigu = 0;
  for (const s of sales || []) {
    let m = cache && s.id != null ? cache.get(s.id) : undefined;
    if (!m) { m = matchDpeVente(s, idx); if (cache && s.id != null) cache.set(s.id, m); }
    if (m.status === "ok") matched.push({ s, m });
    else if (m.status === "ambigu") ambigu++;
  }
  const used = matched.filter(x => !x.m.approx);
  const actualise = used.length > 0 && used.every(x => x.s.m2Now);
  const val = s => actualise ? s.m2Now : s.m2;
  const groupes = {};
  for (const [g] of VV_GROUPES) {
    const v = used.filter(x => x.m.groupe === g).map(x => val(x.s));
    const ok = v.length >= VV_MIN_AFF;
    groupes[g] = { n: v.length, med: ok ? vvQuantile(v, .5) : null, p25: ok ? vvQuantile(v, .25) : null, p75: ok ? vvQuantile(v, .75) : null,
      faible: !ok, indicatif: ok && v.length < VV_MIN_N, ecart: null };
  }
  // « tous » : ensemble des ventes utilisées (tous groupes), même règle d'affichage ; sert à l'ajustement de l'estimation (js/estimer.js).
  const vTous = used.filter(x => VV_GROUPES.some(([g]) => g === x.m.groupe)).map(x => val(x.s)), okTous = vTous.length >= VV_MIN_AFF; // ventes classées A–G
  groupes.tous = { n: vTous.length, med: okTous ? vvQuantile(vTous, .5) : null, p25: okTous ? vvQuantile(vTous, .25) : null,
    p75: okTous ? vvQuantile(vTous, .75) : null, faible: !okTous, indicatif: okTous && vTous.length < VV_MIN_N, ecart: null };
  const ref = groupes.DE, solide = g => groupes[g].n >= VV_MIN_N;
  if (solide("DE")) for (const g of ["AC", "FG"]) if (solide(g)) groupes[g].ecart = (groupes[g].med / ref.med - 1) * 100;
  const nVentes = (sales || []).length;
  return { nVentes, nRattachees: matched.length, nUtilisees: used.length, nAmbigues: ambigu, nApprox: matched.filter(x => x.m.approx).length,
    taux: nVentes ? matched.length / nVentes : 0, actualise, groupes };
}

function vvQuantile(arr, q) {
  const s = [...arr].sort((a, b) => a - b), i = (s.length - 1) * q, lo = Math.floor(i);
  return s[lo] + (s[Math.ceil(i)] - s[lo]) * (i - lo);
}

// ---- Requête ADEME (pagination par `next`, plafond VV_MAX_LIGNES) ---------------
const vvCache = new Map();
async function vvJson(url) {
  const ctl = new AbortController(), t = setTimeout(() => ctl.abort(), VV_TIMEOUT);
  try {
    const res = await fetch(url, { signal: ctl.signal });
    if (!res.ok) throw new Error("ADEME HTTP " + res.status);
    return await res.json();
  } finally { clearTimeout(t); }
}
const vvKey = (ll, R) => `${Number(ll[0]).toFixed(6)},${Number(ll[1]).toFixed(6)},${R}`;
// → Promise { rows, total, tronque } ; mise en cache par position et rayon, purgée en cas d'erreur.
function fetchDpeRayon(ll, R) {
  const k = vvKey(ll, R);
  if (vvCache.has(k)) { const p = vvCache.get(k); vvCache.delete(k); vvCache.set(k, p); } // LRU : l'entrée consultée devient la plus récente
  else {
    const p = (async () => {
      const q = new URLSearchParams({ geo_distance: `${ll[1]},${ll[0]},${R}`, size: VV_PAGE, select: VV_SELECT });
      let url = `https://data.ademe.fr/data-fair/api/v1/datasets/dpe03existant/lines?${q}`, rows = [], total = 0;
      while (url && rows.length < VV_MAX_LIGNES) {
        const j = await vvJson(url);
        total = j.total ?? total;
        const r = j.results || [];
        rows = rows.concat(r);
        url = r.length ? j.next : null;
      }
      rows = rows.slice(0, VV_MAX_LIGNES);
      return { rows, total: Math.max(total, rows.length), tronque: total > rows.length, index: indexDpes(rows), matches: new Map() };
    })();
    // Prévient les autres blocs (verdict d'annonce, js/verdict.js) que la valeur verte de ce rayon est disponible.
    p.then(() => { if (typeof document !== "undefined") document.dispatchEvent(new CustomEvent("dpef:valeurverte", { detail: { cle: k } })); }, () => {});
    vvCache.set(k, p);
    while (vvCache.size > VV_CACHE_MAX) vvCache.delete(vvCache.keys().next().value);
    p.catch(() => { if (vvCache.get(k) === p) vvCache.delete(k); });
  }
  return vvCache.get(k);
}

// ---- Rendu -----------------------------------------------------------------
let vvToken = 0, vvRequested = null;
// Appelée au début de loadMarket (nouvelle fiche, rayon ou filtre) : annule un calcul en cours et oublie la demande.
function resetValeurVerte() { vvToken++; vvRequested = null; } // clé (position + rayon) pour laquelle l'utilisateur a lancé le calcul
function renderValeurVerte({ r, ll, R, sales, typeLabel, index, el }) {
  if (!el) return;
  const token = ++vvToken;
  const key = vvKey(ll, R);
  const mine = (sales || []).filter(s => !typeLabel || s.type === typeLabel);
  const tl = typeLabel === "Appartement" ? "d'appartements" : typeLabel === "Maison" ? "de maisons" : "de biens"; // « ventes d'appartements »
  const head = `<h3>Effet de l'étiquette sur les prix</h3>`;
  if (!mine.length) { el.innerHTML = `${head}<p class="hint">Aucune vente ${tl} dans le rayon : calcul impossible.</p>`; return; }

  const run = async () => {
    const t = ++vvToken;
    vvRequested = key;
    el.innerHTML = `${head}<p class="hint" role="status">Recherche des DPE dans un rayon de ${R} m (jusqu'à ${VV_MAX_LIGNES.toLocaleString("fr-FR")} lignes), puis rapprochement avec ${mine.length} ventes…</p>`;
    let res;
    try { res = await fetchDpeRayon(ll, R); }
    catch (err) {
      if (t !== vvToken) return;
      el.innerHTML = `${head}<p class="hint" role="alert">Impossible de charger les DPE (${esc(err.message || "erreur réseau")}). Le reste de l'onglet n'est pas affecté.</p>`;
      retryButton(el, run);
      return;
    }
    if (t !== vvToken) return; // l'utilisateur a changé de fiche ou de rayon
    el.innerHTML = head + vvHtml(valeurVerte(mine, res.index, res.matches), res, { R, tl, actualisable: !!index });
  };

  if (vvRequested === key) { run(); return; } // nouveau rendu de la même fiche (ex. dépendances déduites) : on recalcule depuis le cache
  el.innerHTML = `${head}<p class="hint">Compare les prix au m² des ventes du rayon selon l'étiquette DPE du bien vendu (requête volumineuse à l'ADEME, à la demande).</p>
    <p><button type="button" class="sec vvgo">Calculer l'effet de l'étiquette sur les prix</button></p>`;
  el.querySelector(".vvgo").addEventListener("click", () => { if (token === vvToken) run(); });
}

function vvHtml(v, res, { R, tl, actualisable }) {
  const pctTxt = x => (x >= 0 ? "+" : "") + x.toLocaleString("fr-FR", { maximumFractionDigits: 1 }) + " %";
  const taux = Math.round(v.taux * 100);
  const warns = [];
  if (res.tronque) warns.push(`Zone très dense : seuls ${res.rows.length.toLocaleString("fr-FR")} DPE sur ${res.total.toLocaleString("fr-FR")} ont été lus (les plus proches du bien) ; le rapprochement est partiel.`);
  if (v.nRattachees < 15) warns.push(`Seulement ${v.nRattachees} vente${v.nRattachees > 1 ? "s" : ""} rattachée${v.nRattachees > 1 ? "s" : ""} à un DPE : résultats fragiles.`);
  const rows = VV_GROUPES.map(([g, nom]) => {
    const x = v.groupes[g];
    const ecart = g === "DE" ? "référence" : x.ecart != null ? `<b>${pctTxt(x.ecart)}</b>` : "–";
    const tag = x.faible ? ` <span class="note orange">échantillon trop faible</span>` : x.indicatif ? ` <span class="note orange">indicatif (moins de ${VV_MIN_N} ventes)</span>` : "";
    return `<tr><td data-label="Étiquettes">${nom}</td><td class="num" data-label="Ventes">${x.n}${tag}</td>
      <td class="num" data-label="Prix médian au m²">${x.med != null ? eur(x.med) : "–"}</td>
      <td class="num" data-label="Fourchette 25–75 %">${x.med != null ? `${eur(x.p25)} – ${eur(x.p75)}` : "–"}</td><td class="num" data-label="Écart vs D–E">${ecart}</td></tr>`;
  }).join("");
  return `${warns.map(w => `<div class="note orange" role="alert">${w}</div>`).join("")}
    <div class="tbl"><table class="vv-table"><thead><tr><th>Étiquettes</th><th class="num">Ventes</th><th class="num">Prix médian au m²</th><th class="num">Fourchette 25–75 %</th><th class="num">Écart vs D–E</th></tr></thead><tbody>${rows}</tbody></table></div>
    <p class="hint">${v.nRattachees} vente${v.nRattachees > 1 ? "s" : ""} ${tl} rattachée${v.nRattachees > 1 ? "s" : ""} à un DPE sur ${v.nVentes} dans le rayon de ${R} m (${taux} %)${v.nAmbigues ? `, ${v.nAmbigues} écartée${v.nAmbigues > 1 ? "s" : ""} car ambiguë${v.nAmbigues > 1 ? "s" : ""}` : ""}.
      Prix ${v.actualise ? "actualisés à aujourd'hui avec l'indice INSEE-Notaires" : actualisable ? "à la date de vente (actualisation incomplète)" : "à la date de vente (indice INSEE indisponible)"}.
      ${v.nApprox ? `${v.nApprox} vente${v.nApprox > 1 ? "s" : ""} rattachée${v.nApprox > 1 ? "s" : ""} à un DPE recalculé en 2026 dont l'étiquette d'origine n'est pas reconstituable (surtout les logements de moins de 40 m²) : exclue${v.nApprox > 1 ? "s" : ""} des médianes.` : ""} Écart en % affiché à partir de ${VV_MIN_N} ventes par groupe.</p>
    <details class="method"><summary>Méthode et limites</summary>
      <p>Chaque vente est rapprochée d'un DPE de la même adresse, du même type et d'une surface à ±10 %, établi au plus tard 1 mois après la vente et au plus tôt 10 ans avant. L'étiquette retenue est celle <u>en vigueur à la vente</u> (avant le recalcul ADEME de 2026 quand elle a changé).</p>
      <p><b>Corrélation, pas causalité</b> : l'écart reflète aussi le quartier, la surface, l'étage, l'état et l'époque du bien. Les DPE d'avant juillet 2021 relèvent d'une autre base et ne sont pas cherchés : les ventes anciennes sont moins souvent rattachées. Ce n'est <u>pas une expertise</u>.</p></details>`;
}

if (typeof module !== "undefined") module.exports = { indexDpes, resetValeurVerte, groupeEtiq, etiquetteVente, matchDpeVente, valeurVerte, VV_MIN_N };
