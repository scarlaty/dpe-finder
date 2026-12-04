// P1.3 — Historique des DPE d'un logement : frise chronologique et alerte « DPE rapprochés ».
// Sources : ADEME dpe03existant (depuis juillet 2021, filtre identifiant_ban / adresse_ban) et dpe-france (avant juillet 2021,
// filtre geo_adresse). Partie pure (rapprochement, alerte) sans DOM, exportée pour les tests ; rendu via esc/lbl/fmtDate (core.js).

const HIST_BASE = "https://data.ademe.fr/data-fair/api/v1/datasets/";
const HIST_URL_OLD = HIST_BASE + "dpe-france/lines";
const HIST_OBS = "https://observatoire-dpe-audit.ademe.fr/afficher-dpe/";
const HIST_SIZE = 1000;
const HIST_SELECT_OLD = ["numero_dpe", "date_etablissement_dpe", "classe_consommation_energie", "consommation_energie",
  "classe_estimation_ges", "estimation_ges", "surface_thermique_lot", "tr002_type_batiment_description", "geo_adresse"].join(",");

// ---------- Fonctions pures ----------

const histNum = v => (v === "" || v == null || !Number.isFinite(Number(v))) ? null : Number(v);

// Date « AAAA-MM-JJ… » → ms UTC ; null si invalide.
function histMs(s) {
  const m = String(s ?? "").match(/^(\d{4})-(\d{2})-(\d{2})/);
  return m ? Date.UTC(+m[1], +m[2] - 1, +m[3]) : null;
}

const HIST_ORD = { premier: 1, premiere: 1, deuxieme: 2, second: 2, seconde: 2, troisieme: 3, quatrieme: 4, cinquieme: 5,
  sixieme: 6, septieme: 7, huitieme: 8, neuvieme: 9, dixieme: 10 };
const HIST_STOP = new Set(["de", "du", "la", "le", "les", "des", "etage", "appartement", "appt", "apt", "logement", "porte", "n", "no",
  "numero", "lot", "escalier", "esc", "batiment", "bat", "niveau", "et"]);

// Clé comparable d'un complément d'adresse : minuscules, sans accents ni ponctuation, ordinaux ramenés à un chiffre,
// mots génériques retirés, jetons triés. « Etage : 3ème 19 » et « 3e étage, porte 19 » donnent la même clé.
function histComplementKey(s) {
  if (s == null) return "";
  let t = String(s).normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
  t = t.replace(/\brez de chaussee\b/g, "rdc");
  const toks = t.split(" ").filter(Boolean).map(w => {
    if (HIST_ORD[w]) return String(HIST_ORD[w]);
    const m = w.match(/^(\d+)(er|ere|e|eme|ieme|nd|nde|d)$/);
    return m ? m[1] : w;
  }).filter(w => !HIST_STOP.has(w));
  return toks.sort().join(" ");
}

// Complément « faible » : un seul jeton numérique court ou « rdc » (ex. « Etage 2 ») — commun à de nombreux logements d'un même immeuble.
const histFaible = k => /^([0-9]{1,2}|rdc)$/.test(k);

// Tolérance de surface : ±5 m² pour une maison, ±3 m² sinon.
function histTolSurface(cur) {
  return String(cur?.type_batiment ?? "").toLowerCase() === "maison" ? 5 : 3;
}

// Même logement que cur ? → { ok, raison } ; raison ∈ 'complement' | 'etage+surface' | 'surface-maison' | 'complement-different'
// | 'etage-different' | 'surface' | 'donnees'.
//  - maison : surface ±5 uniquement (le complément est rarement renseigné de façon homogène) ;
//  - complément renseigné des deux côtés : il doit correspondre (clé normalisée identique) ; s'il est discriminant (pas un simple « Etage 2 »), cela suffit ;
//  - sinon : même étage (seulement si les deux sont > 0, la valeur 0 étant la valeur par défaut de la base) et surface ±3.
function histMemeLogement(cur, cand) {
  const sc = histNum(cur?.surface_habitable_logement), sd = histNum(cand?.surface_habitable_logement);
  const tol = histTolSurface(cur);
  const proche = sc != null && sd != null && Math.abs(sc - sd) <= tol + 1e-9;
  if (String(cur?.type_batiment ?? "").toLowerCase() === "maison") {
    if (sc == null || sd == null) return { ok: false, raison: "donnees" };
    return proche ? { ok: true, raison: "surface-maison" } : { ok: false, raison: "surface" };
  }
  const kc = histComplementKey(cur?.complement_adresse_logement), kd = histComplementKey(cand?.complement_adresse_logement);
  if (kc && kd && kc !== kd) return { ok: false, raison: "complement-different" };
  if (kc && kd && !histFaible(kc)) return { ok: true, raison: "complement" };   // complément discriminant identique : suffit
  const ec = histNum(cur?.numero_etage_appartement), ed = histNum(cand?.numero_etage_appartement);
  if (ec > 0 && ed > 0 && ec !== ed) return { ok: false, raison: "etage-different" };
  if (sc == null || sd == null) return { ok: false, raison: "donnees" };
  return proche ? { ok: true, raison: "etage+surface" } : { ok: false, raison: "surface" };   // inclut le complément faible identique
}

// Plafond de rapprochements « faibles » (étage + surface, ou complément générique) : au-delà, la même adresse héberge
// manifestement plusieurs logements similaires (résidence étudiante, immeuble de studios) et on ne retient que les « forts ».
const HIST_MAX_FAIBLES = 3;

// Sépare les lignes ADEME de la même adresse : { memes: [{...ligne, raison}], autres, ambigus }. Le DPE courant est exclu.
//  - autres : écartés car clairement un autre logement ; ambigus : rapprochements faibles non retenus (trop nombreux).
function histFiltrer(cur, rows) {
  const forts = [], faibles = []; let autres = 0;
  for (const r of rows || []) {
    if (!r || r.numero_dpe === cur?.numero_dpe) continue;
    const m = histMemeLogement(cur, r);
    if (!m.ok) autres++;
    else (m.raison === "complement" ? forts : faibles).push({ ...r, raison: m.raison });
  }
  const garde = faibles.length <= HIST_MAX_FAIBLES;
  return { memes: garde ? [...forts, ...faibles] : forts, autres, ambigus: garde ? 0 : faibles.length };
}

const histIdx = e => "ABCDEFG".indexOf(String(e ?? "").toUpperCase());

function histAddMonths(ms, n) {
  const d = new Date(ms);
  d.setUTCMonth(d.getUTCMonth() + n);
  return d.getTime();
}

// Alerte sur des DPE du même logement : [{ numero_dpe, date_etablissement_dpe, etiquette_dpe }, ...] (courant inclus).
// Deux motifs (neutres, pas d'accusation) :
//  - « amelioration » : deux DPE à ≤ 12 mois d'écart, étiquette améliorée d'au moins 2 classes ;
//  - « refait » : deux DPE à ≤ 3 mois d'écart avec une étiquette différente.
// Entrée : d.cur (DPE affiché) ou d.raison (cf. histMemeLogement) servent à juger la fiabilité du rapprochement :
// fiable = complément discriminant identique, maison, ou DPE affiché ; sinon « étage + surface » (peut concerner des logements voisins).
// → { alert, motifs: [{ type, de, vers, du, au, mois, fiable }], resume }
function histAlerte(dpes) {
  const l = (dpes || []).map(d => ({ n: d.numero_dpe, f: !!d.cur || d.raison === "complement" || d.raison === "surface-maison", t: histMs(d.date_etablissement_dpe), e: String(d.etiquette_dpe ?? "").toUpperCase(), i: histIdx(d.etiquette_dpe) }))
    .filter(d => d.t != null && d.i >= 0).sort((a, b) => a.t - b.t);
  const motifs = [];
  for (let a = 0; a < l.length; a++) for (let b = a + 1; b < l.length; b++) {
    const x = l[a], y = l[b];
    const dans = m => y.t <= histAddMonths(x.t, m);
    if (dans(12) && x.i - y.i >= 2) motifs.push({ type: "amelioration", de: x.e, vers: y.e, du: x.n, au: y.n, fiable: x.f && y.f, mois: dans(3) ? 3 : dans(6) ? 6 : 12 });
    else if (dans(3) && x.e !== y.e) motifs.push({ type: "refait", de: x.e, vers: y.e, du: x.n, au: y.n, fiable: x.f && y.f, mois: 3 });
  }
  // Résumé des DPE impliqués : { n, du, au (dates ISO), de, vers (étiquettes du plus ancien et du plus récent) }.
  const imp = l.filter(d => motifs.some(m => m.du === d.n || m.au === d.n));
  const iso = t => new Date(t).toISOString().slice(0, 10);
  const resume = imp.length ? { n: imp.length, du: iso(imp[0].t), au: iso(imp[imp.length - 1].t), de: imp[0].e, vers: imp[imp.length - 1].e } : null;
  return { alert: motifs.length > 0, motifs, resume };
}

// ---------- Réseau ----------

async function histJson(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error("HTTP " + res.status);
  return res.json();
}

function histUrl(base, params) {
  return base + "?" + new URLSearchParams(params).toString();
}

// DPE depuis 2021 à la même adresse (BAN), via la requête ADEME partagée (ademe.js). Renvoie { rows, tronque } ; null si l'adresse n'est pas identifiable.
async function histFetchRecent(r) {
  const res = await ademeDpeAdresse(r);
  if (!res) return null;
  const s = histNum(r.surface_habitable_logement);
  if (res.tronque && s != null) {   // très grand immeuble (> ADEME_SIZE DPE) : on restreint à la surface plausible
    const t = histTolSurface(r), cle = ademeCle(r);
    const p = { ...cle.filtre, select: ADEME_SELECT, size: HIST_SIZE, sort: "-date_etablissement_dpe", surface_habitable_logement_gte: s - t, surface_habitable_logement_lte: s + t };
    const j = await histJson(histUrl(ADEME_LIGNES, p));
    return { rows: j.results || [], tronque: true };
  }
  return { rows: res.rows, tronque: false };
}

// DPE avant juillet 2021 : même adresse géocodée (geo_adresse). Pas d'étage ni de complément dans ce jeu : logement non confirmé.
async function histFetchOld(r) {
  if (!r.adresse_ban) return [];
  const j = await histJson(histUrl(HIST_URL_OLD, { geo_adresse_eq: r.adresse_ban, select: HIST_SELECT_OLD, size: 200, sort: "-date_etablissement_dpe" }));
  return j.results || [];
}

// ---------- Rendu ----------

let histStyleDone = false;
function histStyle() {
  if (histStyleDone || typeof document === "undefined") return;
  histStyleDone = true;
  const st = document.createElement("style");
  st.id = "hist-style";
  st.textContent = ".hist-line { list-style:none; margin:8px 0; padding:0 0 0 14px; border-left:2px solid var(--line); }"
    + ".hist-item { position:relative; padding:4px 0 10px 8px; }"
    + ".hist-item:before { content:''; position:absolute; left:-21px; top:9px; width:10px; height:10px; border-radius:50%; background:var(--card); border:2px solid var(--muted); }"
    + ".hist-item.cur:before { background:var(--accent); border-color:var(--accent); }"
    + ".hist-item .d { font-weight:600; }"
    + ".hist-item .m { color:var(--muted); font-size:14px; }"
    + ".hist-alert { border:2px solid #eb8235; background:#fff7ed; border-radius:8px; padding:10px 12px; margin:0 0 10px; }"
    + ".hist-alert b { display:block; margin-bottom:2px; }"
    + ".hist-h { margin:12px 0 4px; font-size:13px; color:var(--muted); font-weight:600; }"
    + ".hist-retry { width:auto; padding:5px 12px; margin-top:6px; }";
  document.head.appendChild(st);
}

const histLien = n => `<a target="_blank" rel="noopener" href="${HIST_OBS}${encodeURIComponent(n)}">${esc(n)}</a>`;
const histF = v => histNum(v) == null ? "?" : String(Math.round(histNum(v) * 10) / 10).replace(".", ",");

function histItem(d, cur) {
  const meta = [`${histF(d.ep)} kWh/m²/an`, `${histF(d.ges)} kg CO₂/m²/an`, `${histF(d.surface)} m²`].join(" · ");
  const extra = [d.complement && esc(d.complement), d.tag].filter(Boolean).join(" · ");
  return `<li class="hist-item${cur ? " cur" : ""}"><span class="d">${esc(fmtDate(d.date))}</span> ${lbl(d.etiq)} <span class="m">DPE</span> ${lbl(d.ges_etiq)} <span class="m">GES</span>`
    + `${cur ? ` <span class="tag estim">DPE affiché</span>` : ""}<br><span class="m">${meta}${extra ? " · " + extra : ""}</span><br>`
    + `<span class="m">N° ${d.lien ? histLien(d.numero) : esc(d.numero)}</span></li>`;
}

const histNorm = r => ({ numero: r.numero_dpe, date: r.date_etablissement_dpe, etiq: r.etiquette_dpe, ges_etiq: r.etiquette_ges,
  ep: r.conso_5_usages_par_m2_ep, ges: r.emission_ges_5_usages_par_m2, surface: r.surface_habitable_logement,
  complement: r.complement_adresse_logement, lien: true });

function histRender(ctx, el, recent, old, oldErreur, retry) {
  const cur = ctx.r;
  const confirmes = [...recent.memes].sort((a, b) => (histMs(b.date_etablissement_dpe) ?? 0) - (histMs(a.date_etablissement_dpe) ?? 0));
  const frise = [{ ...histNorm(cur), cur: true }, ...confirmes.map(histNorm)]
    .sort((a, b) => (histMs(b.date) ?? 0) - (histMs(a.date) ?? 0));
  const al = histAlerte([{ ...cur, cur: true }, ...confirmes]);
  let h = "";
  if (al.alert) {
    h += `<div class="hist-alert"><b>Plusieurs DPE rapprochés pour ce logement</b>`
      + `Plusieurs DPE ont été établis à des dates proches avec des étiquettes différentes : vérifier lequel est valable et demander le dernier en date. `
      + (al.motifs.some(m => !m.fiable) ? `Rapprochement par étage et surface : à confirmer, il peut concerner des logements voisins. ` : "")
      + `<span class="hint">(${al.resume.n} DPE du ${esc(fmtDate(al.resume.du))} au ${esc(fmtDate(al.resume.au))}, de ${esc(al.resume.de)} à ${esc(al.resume.vers)})</span></div>`;
  }
  h += `<h4 class="hist-h">DPE de ce logement depuis juillet 2021</h4>`;
  h += `<ul class="hist-line">${frise.map(d => histItem(d, d.cur)).join("")}</ul>`;
  if (!confirmes.length) h += `<p class="hint">Aucun autre DPE retrouvé pour ce logement depuis 2021.</p>`;
  const notes = [];
  if (recent.autres) notes.push(`${recent.autres} autre(s) DPE à la même adresse écarté(s) (autre complément, autre étage ou surface différente de plus de ${histTolSurface(cur)} m²).`);
  if (recent.ambigus) notes.push(`${recent.ambigus} autre(s) DPE ressemblent à ce logement (même étage et surface proche) mais l'adresse compte beaucoup de logements similaires : non retenus pour ne pas mélanger des logements différents.`);
  if (recent.tronque) notes.push("Grand immeuble : la recherche a été restreinte aux surfaces proches.");
  if (notes.length) h += `<p class="hint">${notes.map(esc).join(" ")}</p>`;

  if (oldErreur) {
    h += `<p class="hint">DPE d'avant juillet 2021 indisponibles pour le moment. <button type="button" class="hist-retry" data-retry="1">Réessayer</button></p>`;
  } else {
    const s = histNum(cur.surface_habitable_logement), tol = histTolSurface(cur);
    const anc = old.map(o => ({ numero: o.numero_dpe, date: o.date_etablissement_dpe, etiq: o.classe_consommation_energie,
      ges_etiq: o.classe_estimation_ges, ep: o.consommation_energie, ges: o.estimation_ges, surface: o.surface_thermique_lot, lien: false, tag: "méthode antérieure",
      proche: s != null && histNum(o.surface_thermique_lot) != null && Math.abs(histNum(o.surface_thermique_lot) - s) <= tol }));
    const proches = anc.filter(a => a.proche), autres = anc.filter(a => !a.proche);
    h += `<h4 class="hist-h">DPE anciens à la même adresse (logement non confirmé)</h4>`;
    if (!anc.length) h += `<p class="hint">Aucun DPE d'avant juillet 2021 trouvé à cette adresse.</p>`;
    else {
      h += `<p class="hint">Ces DPE (jeu « avant juillet 2021 ») n'indiquent ni étage ni complément d'adresse : on ne peut pas confirmer qu'il s'agit du même logement. Méthode antérieure (DPE avant juillet 2021) : étiquettes et consommations non comparables à celles des DPE récents.</p>`;
      if (proches.length) h += `<ul class="hist-line">${proches.map(a => histItem({ ...a, tag: "surface proche · méthode antérieure" }, false)).join("")}</ul>`;
      else h += `<p class="hint">Aucun avec une surface proche (±${tol} m²).</p>`;
      if (autres.length) h += `<details><summary class="hint">${autres.length} autre(s) à cette adresse, surface différente</summary><ul class="hist-line">${autres.map(a => histItem(a, false)).join("")}</ul></details>`;
    }
  }
  el.innerHTML = h;
  const b = el.querySelector("[data-retry]");
  if (b) b.addEventListener("click", retry);
  return al;
}

// Remplit el ; retourne { alert }. N'écrit dans el que si ctx.isCurrent().
async function loadHistorique(ctx, el) {
  histStyle();
  const retry = () => loadHistorique(ctx, el);
  if (!ctx.isCurrent()) return { alert: false };
  el.innerHTML = `<p class="hint">Chargement de l'historique des DPE…</p>`;
  let recent;
  try {
    recent = await histFetchRecent(ctx.r);
  } catch (e) {
    if (!ctx.isCurrent()) return { alert: false };
    el.innerHTML = `<p class="hint">Impossible de charger l'historique (${esc(e.message)}). <button type="button" class="hist-retry">Réessayer</button></p>`;
    el.querySelector("button").addEventListener("click", retry);
    return { alert: false };
  }
  if (!ctx.isCurrent()) return { alert: false };
  if (!recent) {
    el.innerHTML = `<p class="hint">Adresse non identifiée dans ce DPE : historique indisponible.</p>`;
    return { alert: false };
  }
  let old = [], oldErreur = false;
  try { old = await histFetchOld(ctx.r); } catch (e) { oldErreur = true; }
  if (!ctx.isCurrent()) return { alert: false };
  const res = histRender(ctx, el, histFiltrer(ctx.r, recent.rows), old, oldErreur, retry);
  // « Réessayer » rappelle loadHistorique directement : on met aussi à jour la pastille de l'onglet ici.
  if (typeof markAlert === "function") markAlert("historique", res.alert);
  return { alert: res.alert };
}

if (typeof module !== "undefined") module.exports = { HIST_MAX_FAIBLES, histComplementKey, histMemeLogement, histFiltrer, histAlerte };
