// FICHIER GÉNÉRÉ par scripts/extension/sync.js : ne pas modifier à la main.
// Fonctions pures du site DPE Finder recopiées à l'identique (valeur verte de la commune, ajustement selon l'étiquette DPE, verdict).

// ---- js/valeurverte.js
const VV_MIN_N = 20;         // au moins 20 ventes dans chaque groupe pour afficher un écart en %

// ---- js/estimer.js
const EST_VV_MIN = typeof VV_MIN_N !== "undefined" ? VV_MIN_N : 20;
const EST_GROUPES = { AC: "A–C", DE: "D–E", FG: "F–G" };
const EST_Z95 = 1.96;
function estGroupeEtiq(e) {
  const l = String(e || "").trim().toUpperCase();
  return /^[A-C]$/.test(l) ? "AC" : /^[DE]$/.test(l) ? "DE" : /^[FG]$/.test(l) ? "FG" : null;
}
const estNb = v => v == null || v === "" || !Number.isFinite(Number(v)) ? null : Number(v);
function estGroupesDe(src, champMed, actualise) {
  const out = { actualise: actualise !== false };
  for (const g of [...Object.keys(EST_GROUPES), "tous"]) {
    const x = src && src[g];
    out[g] = x ? { n: estNb(x.n) || 0, med: estNb(champMed(x)), p25: estNb(x.p25), p75: estNb(x.p75) } : (g === "tous" ? null : { n: 0, med: null, p25: null, p75: null });
  }
  return out;
}
function estGroupesCommune(data, type) {
  const vv = data && data.valeurVerte && data.valeurVerte[type === "M" ? "M" : "A"];
  return vv && vv.groupes ? estGroupesDe(vv.groupes, x => x.medNow ?? x.med, vv.actualise) : null;
}
const estPct = v => Math.abs(v) < 0.05 ? "0 %" : (v >= 0 ? "+" : "−") + Math.abs(v).toLocaleString("fr-FR", { maximumFractionDigits: 1 }) + " %";
const estFacteurInclus = (nG, nT) => { const p = nT > 0 ? Math.min(1, Math.max(0, nG / nT)) : 0; return Math.sqrt((1 - p) / (1 + p)); };
function estErreurType(x) {
  if (!x || !Number.isFinite(x.p25) || !Number.isFinite(x.p75) || !(x.n > 0)) return { manque: true };
  const iqr = x.p75 - x.p25;
  if (!(iqr > 0)) return { nulle: true };
  return { se: 1.2533 * (iqr / 1.349) / Math.sqrt(x.n) };
}
function estAjustementDpe(etiq, groupes, source = "", code = "") {
  const e = String(etiq || "").trim().toUpperCase(), g = estGroupeEtiq(e);
  const r = { statut: "absent", etiq: g ? e : null, groupe: g, ratio: null, pct: null, seRel: null, nG: null, nRef: null, nTous: null,
    medG: null, medRef: null, medTous: null, z: null, contraire: false, source, code, message: "" };
  if (!g) return { ...r, message: "Étiquette DPE non renseignée : pas d'ajustement." };
  if (!groupes || !groupes[g] || !groupes.DE) return { ...r, message: "Valeur verte indisponible pour ce secteur : pas d'ajustement." };
  if (groupes.actualise === false)
    return { ...r, message: "Valeur verte calculée sur des prix non actualisés (indice INSEE indisponible) : pas d'ajustement." };
  const G = groupes[g], D = groupes.DE, T = groupes.tous, nom = EST_GROUPES[g], nb = n => n.toLocaleString("fr-FR");
  Object.assign(r, { nG: G.n || 0, nRef: D.n || 0, medG: G.med, medRef: D.med, nTous: T ? T.n || 0 : null, medTous: T ? T.med : null });
  if (!T)
    return { ...r, message: code === "c"
      ? "Données de la commune à régénérer (médiane de l'ensemble des ventes rattachées absente) : pas d'ajustement."
      : "Médiane de l'ensemble des ventes rattachées indisponible : pas d'ajustement." };
  if (!(T.med > 0))
    return { ...r, message: `Échantillon insuffisant pour la médiane de l'ensemble des ventes rattachées (${nb(T.n || 0)} vente${(T.n || 0) > 1 ? "s" : ""}) : pas d'ajustement.` };
  if (!(r.nG >= EST_VV_MIN && r.nRef >= EST_VV_MIN))
    return { ...r, message: g === "DE"
      ? `Échantillon insuffisant (${nb(r.nRef)} vente${r.nRef > 1 ? "s" : ""} D–E rattachées à un DPE, il en faut ${EST_VV_MIN}) : pas d'ajustement.`
      : `Échantillon insuffisant (${nb(r.nG)} vente${r.nG > 1 ? "s" : ""} ${nom} et ${nb(r.nRef)} vente${r.nRef > 1 ? "s" : ""} D–E rattachées à un DPE, il en faut ${EST_VV_MIN} par groupe) : pas d'ajustement.` };
  if (!(G.med > 0) || !(D.med > 0)) return { ...r, message: "Médianes de la valeur verte manquantes : pas d'ajustement." };
  // Groupe de comparaison pour la décision : D–E pour A–C et F–G ; l'ensemble des ventes pour D–E (comparaison prudente :
  // les deux échantillons se recouvrent, leur écart réel est donc mieux mesuré que ne le suppose le calcul).
  const C = g === "DE" ? T : D, nomC = g === "DE" ? "l'ensemble des ventes" : "D–E";
  const ecart = (G.med / C.med - 1) * 100;
  const eG = estErreurType(G), eC = estErreurType(C), eT = estErreurType(T);
  if (eG.manque || eC.manque)
    return { ...r, pct: ecart, message: `Écart de ${estPct(ecart)} entre ${nom} et ${nomC}, mais sa significativité n'est pas vérifiable (quartiles manquants) : pas d'ajustement.` };
  if (eG.nulle || eC.nulle)
    return { ...r, pct: ecart, message: `Écart de ${estPct(ecart)} entre ${nom} et ${nomC}, mais sa significativité n'est pas vérifiable (dispersion nulle : quartiles égaux) : pas d'ajustement.` };
  if (eT.manque || eT.nulle)
    return { ...r, pct: ecart, message: `Quartiles de l'ensemble des ventes rattachées ${eT.manque ? "manquants" : "égaux"} : incertitude de l'ajustement non calculable, pas d'ajustement.` };
  const fInclus = estFacteurInclus(G.n, T.n); // D–E contre l'ensemble : groupe inclus ; A–C ou F–G contre D–E : groupes disjoints
  const z = Math.abs(G.med - C.med) / (Math.hypot(eG.se, eC.se) * (g === "DE" ? fInclus : 1));
  r.z = z;
  const sens = g === "FG" ? -1 : g === "AC" ? 1 : 0; // sens attendu de l'écart : décote pour F–G, prime pour A–C
  if (sens && Math.sign(G.med - C.med) !== sens) {
    r.contraire = z >= EST_Z95 && G.med !== C.med;
    return { ...r, pct: ecart, message: g === "FG"
      ? `Pas de décote constatée : les ventes F–G ne sont pas moins chères que les ventes D–E (${estPct(ecart)}${r.contraire ? ", écart significatif" : ""}) : pas d'ajustement.`
      : `Pas de prime constatée : les ventes A–C ne sont pas plus chères que les ventes D–E (${estPct(ecart)}${r.contraire ? ", écart significatif" : ""}) : pas d'ajustement.` };
  }
  if (!(z >= EST_Z95)) {
    if (g === "DE") return { ...r, statut: "reference", ratio: 1, pct: 0,
      message: `Étiquette ${e} (groupe D–E) : prix au m² proche de l'ensemble des ventes (${estPct(ecart)}, écart non significatif) : pas d'ajustement.` };
    return { ...r, pct: ecart, message: `Écart de ${estPct(ecart)} entre ${nom} et D–E non significatif (ventes trop dispersées pour la taille de l'échantillon) : pas d'ajustement.` };
  }
  const ratio = G.med / T.med, pct = (ratio - 1) * 100;
  if (!Number.isFinite(ratio) || (sens && Math.sign(ratio - 1) !== sens))
    return { ...r, pct: ecart, message: `Écart incohérent avec l'ensemble des ventes rattachées (${nom} : ${estPct(pct)} par rapport à l'ensemble) : pas d'ajustement.` };
  const seRel = Math.hypot(eG.se / G.med, eT.se / T.med) * fInclus;
  const quoi = g === "DE" ? (ratio < 1 ? "décote" : "prime") : g === "FG" ? "décote" : "prime";
  return { ...r, statut: "ok", ratio, pct, seRel, z,
    message: `Étiquette ${e} (groupe ${nom}) : ${quoi} de ${Math.abs(pct).toLocaleString("fr-FR", { maximumFractionDigits: 1 })} % par rapport à l'ensemble des ventes rattachées à un DPE (écart ${nom} / D–E : ${estPct((G.med / D.med - 1) * 100)}, ${nb(r.nG)} et ${nb(r.nRef)} ventes${source ? ", " + source : ""}).` };
}
function estAppliquerAjustement(calc, adj) {
  if (!calc || !adj || adj.statut !== "ok" || !(adj.ratio > 0) || !Number.isFinite(adj.ratio)) return null;
  const s = Number.isFinite(adj.seRel) && adj.seRel > 0 ? EST_Z95 * adj.seRel : 0;
  const k = v => v == null || !Number.isFinite(v) ? null : v * adj.ratio;
  const out = {};
  for (const [b, c, h] of [["bas", "valeur", "haut"], ["m2Bas", "m2Med", "m2Haut"]]) {
    const centre = k(calc[c]), lo = k(calc[b]), hi = k(calc[h]);
    out[c] = centre;
    if (centre == null) { out[b] = lo; out[h] = hi; continue; }
    const r = s * centre;
    out[b] = lo == null ? null : Math.max(0, centre - Math.hypot(Math.max(0, centre - lo), r));
    out[h] = hi == null ? null : centre + Math.hypot(Math.max(0, hi - centre), r);
  }
  return out;
}

// ---- js/verdict.js
const VD_M2_MIN = 300, VD_M2_MAX = 30000; // bornes du prix au m² des ventes DVF retenues (toSales, js/market.js)
const vdEur = v => v == null || !Number.isFinite(v) ? "–" : Math.round(v).toLocaleString("fr-FR") + " €";
const vdPct = v => Math.abs(v) < 0.05 ? "0 %" : (v >= 0 ? "+" : "−") + Math.abs(v).toLocaleString("fr-FR", { maximumFractionDigits: 1 }) + " %";
function verdictCalcul(prix, surf, est) {
  const p = Number(prix), s = Number(surf);
  if (!(p > 0) || !Number.isFinite(p)) return { statut: "impossible", message: "Prix de l'annonce inconnu." };
  if (!(s > 0) || !Number.isFinite(s)) return { statut: "impossible", prix: p, message: "Surface du bien inconnue : prix au m² incalculable." };
  const m2 = p / s;
  if (m2 < VD_M2_MIN || m2 > VD_M2_MAX)
    return { statut: "aberrant", prix: p, m2, message: `Prix au m² de l'annonce (${vdEur(m2)}/m²) hors des bornes des ventes DVF retenues (${vdEur(VD_M2_MIN)} à ${vdEur(VD_M2_MAX)}/m²) : vérifiez le prix et la surface.` };
  const v = est && Number(est.valeur), b = est && Number(est.bas), h = est && Number(est.haut);
  if (!(v > 0) || !Number.isFinite(v)) return { statut: "impossible", prix: p, m2, message: "Estimation indisponible : pas de comparaison possible." };
  const bas = Number.isFinite(b) && b > 0 ? Math.min(b, v) : v, haut = Number.isFinite(h) && h > 0 ? Math.max(h, v) : v;
  const ecart = (p / v - 1) * 100;
  const position = p < bas ? "sous" : p > haut ? "dessus" : "dans";
  return { statut: "ok", prix: p, m2, ecart, position, bas, haut, valeur: v,
    ecartBorne: position === "sous" ? (p / bas - 1) * 100 : position === "dessus" ? (p / haut - 1) * 100 : 0, message: "" };
}

if (typeof module !== "undefined") module.exports = { VV_MIN_N, EST_VV_MIN, EST_GROUPES, EST_Z95, estGroupeEtiq, estNb, estGroupesDe, estGroupesCommune, estPct, estFacteurInclus, estErreurType, estAjustementDpe, estAppliquerAjustement, VD_M2_MIN, vdEur, vdPct, verdictCalcul };
