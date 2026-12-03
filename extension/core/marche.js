// ---------------------------------------------------------------------------
// Prix au m² de l'annonce comparé aux ventes DVF de la commune (agrégats publiés avec le site DPE Finder, formats v2 à v4 :
// scripts/communes/FORMAT.md) et, si la position de l'annonce est précise et le fichier en v3, à celles de son quartier IRIS.
// Pur : testable sous Node.
// Référence commune : valeurVerte.<A|M>.groupes.tous (médiane actualisée medNow et quartiles p25 – p75 des ventes rattachées à un
// DPE, prix actualisés) ; à défaut types.<A|M>.recent (24 derniers mois, prix à la date de la vente). Ajustement selon l'étiquette
// DPE : estAjustementDpe + estAppliquerAjustement du site (copiés dans lib/site.js), seulement sur la référence « tous » (même
// population que le ratio) ; il s'appuie sur valeurVerte.<type>.modele (format v4 : écart à surface et quartier IRIS comparables, avec
// les comptes d'adresses) et n'est pas appliqué sans lui (fichiers v2 / v3). Verdict : verdictCalcul du site (sous / dans / au-dessus de la moitié centrale des ventes ; prix au m²
// aberrant écarté). L'écart affiché est toujours nommé : « −12 % vs médiane commune » (ou « quartier »).
// ---------------------------------------------------------------------------

const mkDeps = typeof module !== "undefined" && typeof require === "function" ? require("../lib/site.js") : null;
function mkF(nom) {
  if (mkDeps) return mkDeps[nom];
  switch (nom) {
    case "estAjustementDpe": return estAjustementDpe;
    case "estGroupesCommune": return estGroupesCommune;
    case "estAppliquerAjustement": return estAppliquerAjustement;
    case "verdictCalcul": return verdictCalcul;
    case "estCorrectionAjustement": return estCorrectionAjustement;
    case "etiquetteAnnonce": return typeof etiquetteAnnonce === "function" ? etiquetteAnnonce : null;
    case "EST_RESERVE_CAUSALE": return typeof EST_RESERVE_CAUSALE !== "undefined" ? EST_RESERVE_CAUSALE : null;
  }
  return null;
}
const MK_N_FAIBLE = 20;    // moins de 20 ventes : référence signalée comme fragile
const MK_IRIS_FAIBLE = 30; // quartier de moins de 30 ventes du type : référence signalée comme fragile (seuil du site)
const MK_EXTRAIT_V = 3;    // version de l'extrait mis en cache (2 : avec les quartiers IRIS ; 3 : avec le modèle de valeur verte v4) ; un extrait d'une autre version est relu
const MK_CODE_IRIS = /^[0-9][0-9AB][0-9]{7}$/; // code IRIS : code INSEE de la commune (Corse : 2A, 2B) + 4 chiffres

// Extrait des agrégats d'une commune ce dont l'extension a besoin (le reste du fichier n'est pas conservé).
function mkExtrait(data) {
  if (!data || typeof data !== "object" || !data.types) return null;
  const out = { fx: MK_EXTRAIT_V, insee: String(data.insee || ""), nom: String(data.nom || "").slice(0, 80), genere: String(data.genere || "").slice(0, 10),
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
      // bS, nZones et utilisable servent au contrôle du modèle inutilisable (vvModeleMotif, même règle que le site).
      const md = vv.modele && typeof vv.modele === "object" ? Object.fromEntries(["n", "nAC", "nDE", "nFG", "nAdrAC", "nAdrDE", "nAdrFG", "bAC", "bFG", "vAC", "vFG", "cAF", "pAC", "pFG", "bS", "nZones"]
        .map(k => [k, mkNb(vv.modele[k])]).concat([["zone", String(vv.modele.zone || "").slice(0, 10)]], vv.modele.utilisable === false ? [["utilisable", false]] : [])) : null;
      out.valeurVerte[t] = { groupes: g, ...(vv.actualise === false ? { actualise: false } : {}), ...(md ? { modele: md } : {}) };
    }
  }
  // v3 : quartiers IRIS (code, nom, type IGN ; par type de bien : nombre de ventes, médiane et quartiles de la période, médiane
  // actualisée). Absent en v2 et pour une commune non découpée en IRIS : la comparaison reste alors à l'échelle de la commune.
  if (Array.isArray(data.iris)) {
    out.iris = [];
    for (const z of data.iris.slice(0, 2000)) {
      if (!z || typeof z !== "object" || !MK_CODE_IRIS.test(String(z.c || ""))) continue;
      const o = { c: String(z.c), nom: String(z.nom || "").slice(0, 120), t: String(z.t || "").slice(0, 1) };
      for (const t of ["A", "M"]) if (z[t] && typeof z[t] === "object") o[t] = stat(z[t]);
      out.iris.push(o);
    }
  }
  return out;
}
// Étiquette corrigée à la lecture de l'annonce (extNettoyer : « D affichée, E réelle (GES E) ») qui change le groupe de l'ajustement
// (A–C, D–E, F–G) : phrase à placer devant le message de l'ajustement ; "" sinon (correction sans effet sur l'ajustement).
// Même phrase que l'onglet Estimer du site (estCorrectionAjustement).
function mkCorrectionEtiq(a) {
  if (!a || !a.dpeAnnonce || !a.dpe || a.dpeAnnonce === a.dpe) return "";
  const f = mkF("etiquetteAnnonce"), et = typeof f === "function" ? f(a.dpeAnnonce, a.ges) : null;
  return et && et.etiq === a.dpe ? mkF("estCorrectionAjustement")(et) : "";
}
const mkNb = v => v == null || v === "" || !Number.isFinite(Number(v)) ? null : Number(v);

// annonce : modèle ; commune : mkExtrait. → { statut: "ok" | "aberrant" | "impossible", message, ref, ajuste, adj, verdict, mentions }
function mkVerdict(annonce, commune) {
  const mentions = [
    "Comparaison avec les ventes DVF de toute la commune, quartiers chers et moins chers mêlés : ce n'est pas une expertise.",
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
    const corr = mkCorrectionEtiq(a);
    if (corr && adj.statut === "ok") adj = { ...adj, correction: corr, message: `${corr} ${adj.message}` }; // ajustement appliqué seulement
  }
  const m = ajuste && ajuste.m2Med > 0 ? ajuste : ref;
  const s = a.surface;
  const verdict = mkF("verdictCalcul")(a.prix, s, s > 0 ? { valeur: m.m2Med * s, bas: m.m2Bas * s, haut: m.m2Haut * s } : null);
  return { statut: verdict.statut, message: verdict.message || "", ref, ajuste: ajuste && ajuste.m2Med > 0 ? ajuste : null, adj, verdict, mentions,
    commune: { insee: commune.insee, nom: commune.nom, periode: commune.periode } };
}

// Écart à une médiane, nommé : « −12 % vs médiane commune », « +8 % vs médiane quartier ». ecart : en % (verdictCalcul).
function mkEcartTexte(ecart, niveau = "commune") {
  const e = Number(ecart) || 0, p = Math.round(Math.abs(e));
  return `${p === 0 ? "" : e < 0 ? "−" : "+"}${p} % vs médiane ${niveau}`;
}
// Position du prix au m² par rapport à la moitié centrale des ventes (25 % – 75 %), en toutes lettres.
const MK_POSITIONS = { sous: "sous la moitié centrale des ventes", dans: "dans la moitié centrale des ventes", dessus: "au-dessus de la moitié centrale des ventes" };

// Quartier IRIS de l'annonce. base : résultat de mkVerdict pour la même annonce (ajustement DPE de la commune) ; code : code IRIS
// du point (Géoplateforme de l'IGN) ; codeInsee : commune de ce quartier selon l'IGN.
// → { statut: "ok", iris: { c, nom, t }, ref, ajuste, verdict, mentions } ou { statut: "impossible", message } : la comparaison
// reste alors celle de la commune (quartier non publié, trop peu de ventes du type, quartier d'une autre commune…).
// Référence : médiane actualisée du quartier (medNow) ; quartiles de la période (prix à la date de la vente) ramenés au niveau
// actualisé par le rapport medNow / med (approximation : même évolution pour toutes les ventes du quartier). Sans medNow : prix non
// actualisés de la période. L'ajustement DPE de la commune (écart du modèle v4, à surface et quartier IRIS
// comparables, rapporté à la composition moyenne des ventes) est appliqué tel quel au quartier.
function mkVerdictIris(annonce, commune, code, codeInsee, base) {
  const a = annonce || {};
  const non = message => ({ statut: "impossible", message });
  if (!commune || !Array.isArray(commune.iris)) return non("Prix par quartier non publiés pour cette commune.");
  if (!MK_CODE_IRIS.test(String(code || ""))) return non("Quartier IRIS de l'annonce non trouvé : comparaison avec la commune.");
  if (!codeInsee || String(codeInsee) !== String(commune.insee))
    return non("Quartier IRIS trouvé dans une autre commune que celle de l'annonce (position en limite) : comparaison avec la commune.");
  const z = commune.iris.find(x => x.c === code);
  if (!z) return non("Quartier IRIS de l'annonce non publié (moins de 5 ventes) : comparaison avec la commune.");
  if (!a.type) return non("Type de bien inconnu.");
  const T = a.type === "maison" ? "M" : "A", libT = T === "M" ? "maisons" : "appartements";
  const s = z[T];
  if (!s || !(s.n >= 5) || !(s.p25 > 0) || !(s.p75 > 0) || !(s.med > 0))
    return non(`Trop peu de ventes de ${libT} dans le quartier ${z.nom || code} (${s ? s.n : 0}) : comparaison avec la commune.`);
  const k = s.medNow > 0 ? s.medNow / s.med : 1;
  const ref = { m2Med: s.medNow > 0 ? s.medNow : s.med, m2Bas: s.p25 * k, m2Haut: s.p75 * k, n: s.n, actualise: s.medNow > 0,
    libelle: s.medNow > 0 ? `${libT} vendus dans le quartier sur la période, prix actualisés (fourchette ramenée au niveau actualisé)`
      : `${libT} vendus dans le quartier sur la période, prix à la date de la vente (non actualisés)` };
  let ajuste = null;
  if (base && base.ajuste && base.adj && base.adj.statut === "ok") {
    ajuste = mkF("estAppliquerAjustement")({ m2Med: ref.m2Med, m2Bas: ref.m2Bas, m2Haut: ref.m2Haut, valeur: null, bas: null, haut: null }, base.adj);
    if (!(ajuste && ajuste.m2Med > 0)) ajuste = null;
  }
  const m = ajuste || ref, sf = a.surface;
  const verdict = mkF("verdictCalcul")(a.prix, sf, sf > 0 ? { valeur: m.m2Med * sf, bas: m.m2Bas * sf, haut: m.m2Haut * sf } : null);
  if (verdict.statut !== "ok") return non(verdict.message || "Comparaison impossible.");
  const mentions = ["Quartier IRIS (INSEE) trouvé d'après la position de l'annonce arrondie à environ 100 m : près d'une limite, ce peut être le quartier voisin."];
  if (s.n < MK_IRIS_FAIBLE) mentions.unshift(`Référence fragile : ${s.n} ventes seulement dans le quartier.`);
  return { statut: "ok", iris: { c: z.c, nom: z.nom, t: z.t }, ref, ajuste, verdict, mentions };
}

if (typeof module !== "undefined") module.exports = { mkCorrectionEtiq, mkExtrait, mkVerdict, mkVerdictIris, mkEcartTexte, MK_POSITIONS, MK_N_FAIBLE, MK_IRIS_FAIBLE,
  MK_EXTRAIT_V, MK_CODE_IRIS };
