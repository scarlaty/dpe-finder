// ---------------------------------------------------------------------------
// Prix au m² de l'annonce comparé aux ventes DVF de la commune (agrégats publiés avec le site DPE Finder, format v2 à v4 :
// scripts/communes/FORMAT.md). Pur : testable sous Node.
// Référence : valeurVerte.<A|M>.groupes.tous (médiane actualisée medNow et quartiles p25 – p75 des ventes rattachées à un DPE, prix
// actualisés) ; à défaut types.<A|M>.recent (24 derniers mois, prix à la date de la vente). Ajustement selon l'étiquette DPE :
// estAjustementDpe + estAppliquerAjustement du site (copiés dans lib/site.js), seulement sur la référence « tous » (même population
// que le ratio). Verdict : verdictCalcul du site (sous / dans / au-dessus de la fourchette ; prix au m² aberrant écarté).
// ---------------------------------------------------------------------------

const mkDeps = typeof module !== "undefined" && typeof require === "function" ? require("../lib/site.js") : null;
function mkF(nom) {
  if (mkDeps) return mkDeps[nom];
  switch (nom) {
    case "estAjustementDpe": return estAjustementDpe;
    case "estGroupesCommune": return estGroupesCommune;
    case "estAppliquerAjustement": return estAppliquerAjustement;
    case "verdictCalcul": return verdictCalcul;
    case "EST_RESERVE_CAUSALE": return typeof EST_RESERVE_CAUSALE !== "undefined" ? EST_RESERVE_CAUSALE : null;
  }
  return null;
}
const MK_N_FAIBLE = 20; // moins de 20 ventes : référence signalée comme fragile

// Extrait des agrégats d'une commune ce dont l'extension a besoin (le reste du fichier n'est pas conservé).
function mkExtrait(data) {
  if (!data || typeof data !== "object" || !data.types) return null;
  const out = { insee: String(data.insee || ""), nom: String(data.nom || "").slice(0, 80), genere: String(data.genere || "").slice(0, 10),
    periode: data.periode && typeof data.periode === "object" ? { debut: String(data.periode.debut || "").slice(0, 10), fin: String(data.periode.fin || "").slice(0, 10) } : null,
    types: {}, valeurVerte: {} };
  const stat = s => s && typeof s === "object" ? { n: Number(s.n) || 0, med: mkNb(s.med), p25: mkNb(s.p25), p75: mkNb(s.p75), medNow: mkNb(s.medNow) } : null;
  for (const t of ["A", "M"]) {
    const ty = data.types[t];
    if (ty) out.types[t] = { tout: stat(ty.tout), recent: stat(ty.recent) };
    const vv = data.valeurVerte && data.valeurVerte[t];
    if (vv && vv.groupes) {
      const g = {};
      for (const k of ["AC", "DE", "FG", "tous"]) if (vv.groupes[k]) g[k] = stat(vv.groupes[k]);
      // modele (format v4) : écart selon l'étiquette à surface et quartier IRIS comparables ; sans lui, pas d'ajustement (estAjustementDpe).
      const md = vv.modele && typeof vv.modele === "object" ? Object.fromEntries(["n", "nAC", "nDE", "nFG", "nAdrAC", "nAdrDE", "nAdrFG", "bAC", "bFG", "vAC", "vFG", "cAF", "pAC", "pFG"]
        .map(k => [k, mkNb(vv.modele[k])]).concat([["zone", String(vv.modele.zone || "").slice(0, 10)]])) : null;
      out.valeurVerte[t] = { groupes: g, ...(vv.actualise === false ? { actualise: false } : {}), ...(md ? { modele: md } : {}) };
    }
  }
  return out;
}
const mkNb = v => v == null || v === "" || !Number.isFinite(Number(v)) ? null : Number(v);

// annonce : modèle ; commune : mkExtrait. → { statut: "ok" | "aberrant" | "impossible", message, ref, ajuste, adj, verdict, mentions }
function mkVerdict(annonce, commune) {
  const mentions = [
    "Comparaison avec les ventes DVF de toute la commune, pas du quartier : ce n'est pas une expertise.",
    "Les prix DVF s'entendent en général hors honoraires à la charge de l'acquéreur ; un prix affiché honoraires inclus paraît plus élevé.",
    "État, étage, extérieur et dépendances ne sont pas pris en compte.",
  ];
  const a = annonce || {};
  if (!commune) return { statut: "impossible", message: "Pas de données de ventes pour cette commune.", mentions };
  if (!a.type) return { statut: "impossible", message: "Type de bien (appartement ou maison) inconnu : pas de comparaison.", mentions };
  const T = a.type === "maison" ? "M" : "A", libT = T === "M" ? "maisons" : "appartements";
  const vv = commune.valeurVerte && commune.valeurVerte[T];
  const tous = vv && vv.actualise !== false && vv.groupes && vv.groupes.tous;
  let ref = null;
  if (tous && tous.medNow > 0 && tous.p25 > 0 && tous.p75 > 0 && tous.n >= 5)
    ref = { m2Med: tous.medNow, m2Bas: tous.p25, m2Haut: tous.p75, n: tous.n, code: "tous",
      libelle: `${libT} vendus rattachés à un DPE, prix actualisés` };
  else {
    const r = commune.types && commune.types[T] && commune.types[T].recent;
    if (r && r.med > 0 && r.p25 > 0 && r.p75 > 0 && r.n >= 5)
      ref = { m2Med: r.med, m2Bas: r.p25, m2Haut: r.p75, n: r.n, code: "recent", libelle: `${libT} vendus ces 24 derniers mois (prix à la date de la vente, non actualisés)` };
  }
  if (!ref) return { statut: "impossible", message: `Trop peu de ventes de ${libT} dans la commune pour comparer.`, mentions };
  if (ref.n < MK_N_FAIBLE) mentions.unshift(`Référence fragile : ${ref.n} ventes seulement.`);
  let ajuste = null, adj = null;
  if (ref.code === "tous" && a.dpe) {
    adj = mkF("estAjustementDpe")(a.dpe, mkF("estGroupesCommune")(commune, T), "agrégats de la commune", "c");
    if (adj.statut === "ok") mentions.push(`Ajustement selon l'étiquette : ${mkF("EST_RESERVE_CAUSALE") || "corrélation observée, pas un effet causal."}`);
    if (adj.statut === "ok") ajuste = mkF("estAppliquerAjustement")({ m2Med: ref.m2Med, m2Bas: ref.m2Bas, m2Haut: ref.m2Haut, valeur: null, bas: null, haut: null }, adj);
  }
  const m = ajuste && ajuste.m2Med > 0 ? ajuste : ref;
  const s = a.surface;
  const verdict = mkF("verdictCalcul")(a.prix, s, s > 0 ? { valeur: m.m2Med * s, bas: m.m2Bas * s, haut: m.m2Haut * s } : null);
  return { statut: verdict.statut, message: verdict.message || "", ref, ajuste: ajuste && ajuste.m2Med > 0 ? ajuste : null, adj, verdict, mentions,
    commune: { insee: commune.insee, nom: commune.nom, periode: commune.periode } };
}

if (typeof module !== "undefined") module.exports = { mkExtrait, mkVerdict, MK_N_FAIBLE };
