// P1.7 — Audit énergétique et scénarios de travaux (jeu ADEME « Audits énergétiques logement existants »).
// Lien : champ numero_dpe de l'audit (DPE rattaché) = numéro du DPE affiché. Aucun chiffre n'est calculé ni inventé :
// on restitue ce que l'auditeur a saisi (coûts = estimations de l'auditeur). Partie pure exportée pour les tests ; rendu via esc/lbl/fmtDate.

const TRAV_URL = "https://data.ademe.fr/data-fair/api/v1/datasets/ync2epx48x9azbdnggbygqp0/lines";
const TRAV_RENOV = "https://france-renov.gouv.fr/";
const TRAV_SELECT = ["n_audit", "numero_dpe", "date_etablissement_audit", "date_fin_validite_audit", "categorie_scenario", "etape_travaux",
  "travaux_realises", "classe_bilan_dpe", "cout_travaux", "couts_cumules_travaux", "cout_5_usages", "ep_conso_5_usages_m2",
  "gain_conso_5_usages_m2_ep", "gain_relatif_conso_5_usages_m2_ep", "gains_cumules_conso_5_usages_m2_ep",
  "gains_relatifs_cumules_conso_5_usages_m2_ep", "adresse_ban", "surface_habitable_logement"].join(",");

// ---------- Fonctions pures ----------

const travNum = v => (v === "" || v == null || !Number.isFinite(Number(v))) ? null : Number(v);

// Obligation d'audit à la vente d'une maison ou d'un immeuble en monopropriété (loi Climat et Résilience ; calendrier repris de la
// description du jeu ADEME) : F et G depuis le 1er avril 2023, E depuis le 1er janvier 2025, D à partir du 1er janvier 2034.
// → { statut: 'obligatoire' | 'a-venir' | 'non' | 'inconnu', depuis: 'JJ/MM/AAAA' | null, appartement: boolean }
function travObligation(etiquette, typeBatiment, today = new Date()) {
  const e = String(etiquette ?? "").toUpperCase();
  const appartement = String(typeBatiment ?? "").toLowerCase() === "appartement";
  const cal = { G: [2023, 4, 1], F: [2023, 4, 1], E: [2025, 1, 1], D: [2034, 1, 1] }[e];
  if (!"ABCDEFG".includes(e) || !e) return { statut: "inconnu", depuis: null, appartement };
  if (!cal) return { statut: "non", depuis: null, appartement };
  const d = new Date(cal[0], cal[1] - 1, cal[2]);
  const p = n => String(n).padStart(2, "0");
  return { statut: today >= d ? "obligatoire" : "a-venir", depuis: `${p(cal[2])}/${p(cal[1])}/${cal[0]}`, appartement };
}

// Ordre des étapes : première < intermédiaire 1..n < finale.
function travRangEtape(e) {
  const s = String(e ?? "").toLowerCase();
  if (s.includes("initial")) return 0;
  if (s.includes("premi")) return 1;
  const m = s.match(/interm[ée]diaire\s*(\d+)/);
  if (m) return 1 + Number(m[1]);
  if (s.includes("final")) return 99;
  return 50;
}

// Ordre des scénarios : « principal » (en une étape ou multi-étapes) puis « complémentaire n ».
function travRangScenario(c) {
  const s = String(c ?? "").toLowerCase();
  const m = s.match(/compl[ée]mentaire\s*(\d+)/);
  if (m) return 10 + Number(m[1]);
  if (s.includes("principal")) return s.includes("multi") ? 1 : 2;
  return 50;
}

// Regroupe les lignes (une par étape) d'un DPE : retient l'audit le plus récent.
// → null si aucune ligne ; sinon { audit: { numero, date, validite, autres }, initial: {classe, ep, facture}|null,
//   scenarios: [{ categorie, etapes: [ligne…] }] }
function travGrouper(rows) {
  const l = (rows || []).filter(r => r && r.n_audit);
  if (!l.length) return null;
  const parAudit = new Map();
  for (const r of l) (parAudit.get(r.n_audit) || parAudit.set(r.n_audit, []).get(r.n_audit)).push(r);
  const audits = [...parAudit.entries()].map(([n, rs]) => ({ n, rs, d: String(rs[0].date_etablissement_audit ?? "") }))
    .sort((a, b) => (a.d < b.d ? 1 : a.d > b.d ? -1 : a.n < b.n ? 1 : -1));
  const best = audits[0];
  const ini = best.rs.find(r => travRangEtape(r.etape_travaux) === 0);
  const sc = new Map();
  for (const r of best.rs) {
    if (travRangEtape(r.etape_travaux) === 0) continue;
    (sc.get(r.categorie_scenario) || sc.set(r.categorie_scenario, []).get(r.categorie_scenario)).push(r);
  }
  const scenarios = [...sc.entries()].map(([categorie, etapes]) => ({ categorie, etapes: etapes.sort((a, b) => travRangEtape(a.etape_travaux) - travRangEtape(b.etape_travaux)) }))
    .sort((a, b) => travRangScenario(a.categorie) - travRangScenario(b.categorie));
  return {
    audit: { numero: best.n, date: best.rs[0].date_etablissement_audit, validite: best.rs[0].date_fin_validite_audit, autres: audits.length - 1 },
    initial: ini ? { classe: ini.classe_bilan_dpe, ep: travNum(ini.ep_conso_5_usages_m2), facture: travNum(ini.cout_5_usages) } : null,
    scenarios,
  };
}

// ---------- Réseau ----------

async function travJson(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error("HTTP " + res.status);
  return res.json();
}

const travUrl = p => TRAV_URL + "?" + new URLSearchParams(p).toString();

async function travFetch(r) {
  const base = { select: TRAV_SELECT, size: 500, sort: "-date_etablissement_audit" };
  let j = await travJson(travUrl({ ...base, numero_dpe_eq: r.numero_dpe }));
  if (j.results?.length) return { rows: j.results, lien: "dpe" };
  // Repli (maison uniquement) : audit rattaché à un autre DPE de la même adresse, surface voisine (±5 m²).
  const s = travNum(r.surface_habitable_logement);
  if (String(r.type_batiment ?? "").toLowerCase() === "maison" && r.identifiant_ban && s != null) {
    const c = await travJson(travUrl({ select: "n_audit,numero_dpe,surface_habitable_logement,date_etablissement_audit", size: 50, sort: "-date_etablissement_audit",
      identifiant_ban_eq: r.identifiant_ban, etape_travaux_eq: "état initial", surface_habitable_logement_gte: s - 5, surface_habitable_logement_lte: s + 5 }));
    const best = (c.results || []).find(x => x.n_audit);
    if (best) {
      j = await travJson(travUrl({ ...base, n_audit_eq: best.n_audit }));
      if (j.results?.length) return { rows: j.results, lien: "adresse", numeroDpeAudit: best.numero_dpe };
    }
  }
  return { rows: [], lien: null };
}

// ---------- Rendu ----------

let travStyleDone = false;
function travStyle() {
  if (travStyleDone || typeof document === "undefined") return;
  travStyleDone = true;
  const st = document.createElement("style");
  st.id = "trav-style";
  st.textContent = ".trav-sc { margin:12px 0 4px; font-size:13px; font-weight:600; }"
    + ".trav-box { border:1px solid var(--line); border-radius:8px; padding:10px 12px; margin:0 0 10px; }"
    + ".trav-box.warn { border-color:#eb8235; background:#fff7ed; }"
    + ".trav-n { text-align:right; white-space:nowrap; font-variant-numeric:tabular-nums; }"
    + ".trav-retry { width:auto; padding:5px 12px; margin-top:6px; }";
  document.head.appendChild(st);
}

const travEur = v => travNum(v) == null ? "—" : Math.round(travNum(v)).toLocaleString("fr-FR") + " €";
const travEp = v => travNum(v) == null ? "—" : Math.round(travNum(v)).toLocaleString("fr-FR") + " kWh/m²/an";
// Valeur signée avec vrai signe moins : une baisse de conso. est un gain négatif dans le jeu ADEME (-354 = 354 de moins).
const travSigne = (v, unite, k = 1) => { const n = Math.round(travNum(v) * k); return `${n < 0 ? "−" : n > 0 ? "+" : ""}${Math.abs(n).toLocaleString("fr-FR")}${unite}`; };

// Évolution de la consommation (énergie primaire) d'une étape : on préfère le cumul depuis l'état initial (gains_cumules_*) s'il est
// cohérent avec ep_conso_5_usages_m2 (initial − étape ≈ −cumul, à 1 kWh/m²/an près) ; sinon le gain de l'étape, relatif à l'étape précédente.
// → { abs, rel (kWh/m²/an et fraction, négatifs = baisse), ref: 'initial' | 'precedente' } ou null
function travEvolution(e, ini) {
  const cum = travNum(e.gains_cumules_conso_5_usages_m2_ep), cumRel = travNum(e.gains_relatifs_cumules_conso_5_usages_m2_ep);
  const ep = travNum(e.ep_conso_5_usages_m2), ep0 = ini ? travNum(ini.ep) : null;
  if (cum != null && (ep == null || ep0 == null || Math.abs((ep0 - ep) + cum) <= 1)) return { abs: cum, rel: cumRel, ref: "initial" };
  const g = travNum(e.gain_conso_5_usages_m2_ep);
  return g == null ? null : { abs: g, rel: travNum(e.gain_relatif_conso_5_usages_m2_ep), ref: "precedente" };
}

function travGain(e, ini) {
  const v = travEvolution(e, ini);
  if (!v) return { txt: "—", ref: "" };
  return { txt: travSigne(v.abs, " kWh/m²/an") + (v.rel == null ? "" : ", " + travSigne(v.rel, " %", 100)),
    ref: v.ref === "initial" ? "par rapport à l'état initial" : "par rapport à l'étape précédente" };
}

// Texte du bandeau quand l'audit n'est pas lié au DPE affiché (repli par adresse, maison).
function travLienTexte(numeroDpe, numeroDpeAudit) {
  return numeroDpeAudit
    ? `Aucun audit n'est lié au DPE ${numeroDpe} ; celui-ci est rattaché au DPE ${numeroDpeAudit} (maison de surface voisine, même adresse). Logement à confirmer.`
    : `Aucun audit n'est lié au DPE ${numeroDpe} ; audit trouvé à cette adresse pour une surface proche — non rattaché à un DPE, à vérifier.`;
}

function travRenderAudit(data, ctx, lien, numeroDpeAudit) {
  const g = travGrouper(data), a = g.audit, ini = g.initial;
  let h = "";
  if (lien === "adresse") {
    h += `<div class="trav-box warn"><b>Audit rattaché à un autre DPE de la même adresse</b><br><span class="hint">${esc(travLienTexte(ctx.r.numero_dpe, numeroDpeAudit))}</span></div>`;
  }
  h += `<p>Audit énergétique n° ${esc(a.numero)} établi le ${esc(fmtDate(a.date))}`
    + `${a.validite ? `, valable jusqu'au ${esc(fmtDate(a.validite))}` : ""}.`
    + `${a.autres ? ` <span class="hint">${a.autres} autre(s) audit(s) plus ancien(s) rattaché(s) à ce DPE, non affiché(s).</span>` : ""}</p>`;
  if (ini) h += `<p>État initial : ${lbl(ini.classe)} ${esc(travEp(ini.ep))}${ini.facture != null ? ` · facture annuelle estimée ${esc(travEur(ini.facture))}` : ""}</p>`;
  if (!g.scenarios.length) h += `<p class="hint">Cet audit ne contient aucun scénario de travaux exploitable.</p>`;
  for (const sc of g.scenarios) {
    h += `<div class="trav-sc">${esc(sc.categorie)}</div><div class="tbl"><table><thead><tr><th>Étape</th><th>Travaux</th><th>Classe visée</th>`
      + `<th class="trav-n">Coût de l'étape</th><th class="trav-n">Coût cumulé</th><th class="trav-n">Facture annuelle estimée</th><th class="trav-n">Baisse de conso. (énergie primaire)</th></tr></thead><tbody>`;
    for (const e of sc.etapes) {
      const gn = travGain(e, ini);
      h += `<tr><td>${esc(e.etape_travaux)}</td><td>${esc(e.travaux_realises || "—")}</td><td>${lbl(e.classe_bilan_dpe)}</td>`
        + `<td class="trav-n">${esc(travEur(e.cout_travaux))}</td><td class="trav-n">${esc(travEur(e.couts_cumules_travaux))}</td>`
        + `<td class="trav-n">${esc(travEur(e.cout_5_usages))}${ini && ini.facture != null && travNum(e.cout_5_usages) != null ? `<br><span class="hint">${esc(travSigne(travNum(e.cout_5_usages) - ini.facture, " €"))} /an vs initial</span>` : ""}</td>`
        + `<td class="trav-n">${esc(gn.txt)}${gn.ref ? `<br><span class="hint">${esc(gn.ref)}</span>` : ""}</td></tr>`;
    }
    h += `</tbody></table></div>`;
  }
  h += `<p class="hint">Chiffres saisis par l'auditeur (estimations, hors aides), source ADEME — Observatoire DPE-Audit. Ne valent pas devis. `
    + `Pour s'informer sur les aides : <a target="_blank" rel="noopener" href="${TRAV_RENOV}">France Rénov'</a>.</p>`;
  return h;
}

function travRenderAucun(ctx) {
  const o = travObligation(ctx.r.etiquette_dpe, ctx.r.type_batiment);
  let h = `<p>Aucun audit énergétique publié pour ce DPE.</p>`;
  h += `<p class="hint">Obligatoire pour la vente d'une maison ou d'un immeuble en monopropriété classé F ou G (E depuis 2025).</p>`;
  const classe = ctx.r.etiquette_dpe ? lbl(ctx.r.etiquette_dpe) : "";
  if (o.statut === "obligatoire" && !o.appartement) h += `<p>Ce bien est classé ${classe} : audit obligatoire à la vente depuis le ${esc(o.depuis)} (s'il s'agit d'une maison ou d'un immeuble en monopropriété).</p>`;
  else if (o.statut === "obligatoire") h += `<p class="hint">Bien classé ${classe} : l'obligation vise les maisons et immeubles en monopropriété, pas un appartement en copropriété.</p>`;
  else if (o.statut === "a-venir" && !o.appartement) h += `<p class="hint">Classé ${classe} : audit obligatoire à la vente à partir du ${esc(o.depuis)}.</p>`;
  h += `<p class="hint">Les audits réalisés entre avril et août 2023 ne figurent pas dans les données ouvertes, et tous les biens n'en ont pas : l'absence ici ne prouve pas qu'il n'existe pas.</p>`;
  h += `<p><a target="_blank" rel="noopener" href="${TRAV_RENOV}">France Rénov' : conseils, aides et accompagnement pour la rénovation</a></p>`;
  return h;
}

// Remplit el. N'écrit dans el que si ctx.isCurrent().
async function loadTravaux(ctx, el) {
  travStyle();
  if (!ctx.isCurrent()) return;
  if (!ctx.r?.numero_dpe) { el.innerHTML = `<p class="hint">Numéro de DPE manquant : recherche d'audit impossible.</p>`; return; }
  el.innerHTML = `<p class="hint">Recherche d'un audit énergétique…</p>`;
  let res;
  try {
    res = await travFetch(ctx.r);
  } catch (e) {
    if (!ctx.isCurrent()) return;
    el.innerHTML = `<p class="hint">Impossible de charger l'audit énergétique (${esc(e.message)}). <button type="button" class="trav-retry">Réessayer</button></p>`;
    el.querySelector("button").addEventListener("click", () => loadTravaux(ctx, el));
    return;
  }
  if (!ctx.isCurrent()) return;
  el.innerHTML = res.rows.length ? travRenderAudit(res.rows, ctx, res.lien, res.numeroDpeAudit) : travRenderAucun(ctx);
}

if (typeof module !== "undefined") module.exports = { travObligation, travGrouper, travRangEtape, travRangScenario, travEvolution, travGain, travLienTexte };
