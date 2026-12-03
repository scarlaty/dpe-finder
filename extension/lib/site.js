// FICHIER GÉNÉRÉ par scripts/extension/sync.js : ne pas modifier à la main.
// Fonctions pures du site DPE Finder recopiées à l'identique (valeur verte de la commune, ajustement selon l'étiquette DPE, verdict, étiquette d'annonce normalisée).

// ---- js/valeurverte.js
const VV_MIN_N = 20;         // au moins 20 ventes dans chaque groupe pour afficher un écart en %
const VV_MOD_BS_MAX = 1;
function vvModeleDiagnostic(m, opts = {}) {
  const inc = motif => ({ motif, incoherent: true }), inex = motif => ({ motif, incoherent: false });
  if (!m || typeof m !== "object") return inc("modèle absent");
  const x = k => m[k] == null || m[k] === "" || !Number.isFinite(Number(m[k])) ? null : Number(m[k]);
  const n = x("n");
  if (!(n > 0)) return inc("aucune vente utilisée");
  if (["nAC", "nDE", "nFG"].some(k => x(k) != null && (x(k) < 0 || x(k) > n))) return inc("nombres de ventes incohérents");
  const pA = x("pAC") ?? 0, pF = x("pFG") ?? 0;
  if (pA < 0 || pA > 1 || pF < 0 || pF > 1 || pA + pF > 1.001) return inc("parts des groupes incohérentes");
  const bA = x("bAC"), bF = x("bFG"), vA = x("vAC"), vF = x("vFG"), c = x("cAF");
  if ((vA != null && vA < 0) || (vF != null && vF < 0)) return inc("variance négative");
  const idA = bA != null && vA > 0, idF = bF != null && vF > 0;
  if (idA && idF && c != null && c * c > vA * vF * 1.001) return inc("covariance incohérente");
  const z = x("nZones");
  if (z != null && (z < 1 || n - z < 6)) return inc("nombre de quartiers incohérent avec le nombre de ventes");
  if (!idA && !idF) return inex("aucun écart identifié entre groupes d'étiquettes");
  const s = x("bS");
  if (!opts.rayon && s != null && Math.abs(s) > VV_MOD_BS_MAX)
    return inex(`élasticité du prix au m² à la surface invraisemblable (${s < 0 ? "−" : ""}${Math.abs(s).toLocaleString("fr-FR", { maximumFractionDigits: 2 })})`);
  if (m.utilisable === false) return inex("signalé non exploitable à la génération des données");
  return { motif: "", incoherent: false };
}
function vvModeleMotif(m, opts = {}) {
  return vvModeleDiagnostic(m, opts).motif;
}

// ---- js/estimer.js
const EST_VV_MIN = typeof VV_MIN_N !== "undefined" ? VV_MIN_N : 20;
const EST_GROUPES = { AC: "A–C", DE: "D–E", FG: "F–G" };
const EST_Z95 = 1.96;
const EST_ADR_MIN = 10; // adresses distinctes minimales dans le groupe du bien et dans D–E (erreurs types regroupées par adresse)
const EST_RESERVE_CAUSALE = "Corrélation observée, pas un effet causal : l'écart peut aussi refléter l'état, l'étage, l'époque de construction ou les travaux des logements.";
function estGroupeEtiq(e) {
  const l = String(e || "").trim().toUpperCase();
  return /^[A-C]$/.test(l) ? "AC" : /^[DE]$/.test(l) ? "DE" : /^[FG]$/.test(l) ? "FG" : null;
}
const estNb = v => v == null || v === "" || !Number.isFinite(Number(v)) ? null : Number(v);
function estModeleDe(m, opts = {}) {
  if (!m || typeof m !== "object") return null;
  const o = { n: estNb(m.n) || 0, nAC: estNb(m.nAC) || 0, nDE: estNb(m.nDE) || 0, nFG: estNb(m.nFG) || 0,
    nAdrAC: estNb(m.nAdrAC), nAdrDE: estNb(m.nAdrDE), nAdrFG: estNb(m.nAdrFG), bAC: estNb(m.bAC), bFG: estNb(m.bFG),
    vAC: estNb(m.vAC), vFG: estNb(m.vFG), cAF: estNb(m.cAF) || 0, pAC: estNb(m.pAC) || 0, pFG: estNb(m.pFG) || 0,
    bS: estNb(m.bS), nZones: estNb(m.nZones), zone: String(m.zone || "") };
  if (!(o.n > 0)) return null;
  // Navigateur et extension : vvModeleDiagnostic global (js/valeurverte.js, extension/lib/site.js) ; Node (tests) : module du site.
  const diag = typeof vvModeleDiagnostic === "function" ? vvModeleDiagnostic
    : typeof module !== "undefined" && typeof require === "function" ? require("./valeurverte.js").vvModeleDiagnostic : null;
  if (!diag && typeof console !== "undefined") console.warn("estModeleDe : vvModeleDiagnostic absent (js/valeurverte.js non chargé) : modèle non contrôlé.");
  const d = diag ? diag({ ...o, utilisable: m.utilisable }, { rayon: !!opts.rayon }) : { motif: "", incoherent: false };
  o.inutilisable = d.motif; o.incoherent = !!(d.motif && d.incoherent);
  return o;
}
function estGroupesDe(src, champMed, actualise, modele, opts = {}) {
  const out = { actualise: actualise !== false, modele: estModeleDe(modele, opts) };
  for (const g of [...Object.keys(EST_GROUPES), "tous"]) {
    const x = src && src[g];
    out[g] = x ? { n: estNb(x.n) || 0, med: estNb(champMed(x)), p25: estNb(x.p25), p75: estNb(x.p75) } : (g === "tous" ? null : { n: 0, med: null, p25: null, p75: null });
  }
  return out;
}
function estGroupesCommune(data, type) {
  const vv = data && data.valeurVerte && data.valeurVerte[type === "M" ? "M" : "A"];
  return vv && vv.groupes ? estGroupesDe(vv.groupes, x => x.medNow ?? x.med, vv.actualise, vv.modele) : null;
}
const estPct = v => Math.abs(v) < 0.05 ? "0 %" : (v >= 0 ? "+" : "−") + Math.abs(v).toLocaleString("fr-FR", { maximumFractionDigits: 1 }) + " %";
function estContraste(m, g) {
  if ((g === "AC" && (m.bAC == null || m.vAC == null)) || (g === "FG" && (m.bFG == null || m.vFG == null))) return null;
  const idA = m.bAC != null && m.vAC != null, idF = m.bFG != null && m.vFG != null;
  const c = [idA ? (g === "AC" ? 1 : 0) - m.pAC : 0, idF ? (g === "FG" ? 1 : 0) - m.pFG : 0];
  const b = [idA ? m.bAC : 0, idF ? m.bFG : 0];
  const v = c[0] * c[0] * (m.vAC || 0) + c[1] * c[1] * (m.vFG || 0) + 2 * c[0] * c[1] * (idA && idF ? m.cAF : 0);
  return { l: c[0] * b[0] + c[1] * b[1], se: Math.sqrt(Math.max(0, v)) };
}
function estAjustementDpe(etiq, groupes, source = "", code = "") {
  const e = String(etiq || "").trim().toUpperCase(), g = estGroupeEtiq(e);
  const r = { statut: "absent", etiq: g ? e : null, groupe: g, ratio: null, pct: null, pctBrut: null, seRel: null, nG: null, nRef: null, nTous: null,
    medG: null, medRef: null, medTous: null, z: null, contraire: false, zone: "", source, code, message: "" };
  if (!g) return { ...r, message: "Étiquette DPE non renseignée : pas d'ajustement." };
  if (!groupes || !groupes[g] || !groupes.DE) return { ...r, message: "Valeur verte indisponible pour ce secteur : pas d'ajustement." };
  if (groupes.actualise === false)
    return { ...r, message: "Valeur verte calculée sur des prix non actualisés (indice INSEE indisponible) : pas d'ajustement." };
  const G = groupes[g], D = groupes.DE, T = groupes.tous, m = groupes.modele, nom = EST_GROUPES[g], nb = n => n.toLocaleString("fr-FR");
  Object.assign(r, { medG: G.med, medRef: D.med, medTous: T ? T.med : null, nTous: T ? T.n || 0 : null });
  if (G.med > 0 && T && T.med > 0) r.pctBrut = (G.med / T.med - 1) * 100;
  if (!m)
    return { ...r, nG: G.n || 0, nRef: D.n || 0, message: code === "c"
      ? "Données de la commune à régénérer (écart à surface et quartier comparables pas encore publié) : pas d'ajustement depuis la commune."
      : "Écart à surface comparable non calculable (trop peu de ventes exploitables) : pas d'ajustement." };
  const nG = m["n" + g], nRef = m.nDE;
  Object.assign(r, { nG, nRef, nTous: m.n, zone: m.zone });
  // Modèle inutilisable : incohérent (fichier altéré) → refus immédiat ; sinon (aucun écart identifié, bS, utilisable: false) après
  // les seuils d'échantillon, dont le motif (« échantillon insuffisant », « trop peu d'immeubles ») est plus parlant.
  const refusModele = () => ({ ...r, message: `Écart selon l'étiquette non exploitable (${m.inutilisable}) : pas d'ajustement.` });
  if (m.inutilisable && m.incoherent) return refusModele();
  const typo = m.zone === "iris" ? "à surface et quartier IRIS comparables" : "à surface comparable";
  // Adresses distinctes (fichiers sans ce champ : non vérifiable, seuil de ventes seul).
  const aG = m["nAdr" + g], aRef = m.nAdrDE;
  if (nG >= EST_VV_MIN && nRef >= EST_VV_MIN && ((aG != null && aG < EST_ADR_MIN) || (aRef != null && aRef < EST_ADR_MIN)))
    return { ...r, message: `Ventes concentrées dans trop peu d'immeubles (${nb(aG ?? 0)} adresse${(aG ?? 0) > 1 ? "s" : ""} ${nom}${g === "DE" ? "" : ` et ${nb(aRef ?? 0)} D–E`}, il en faut ${EST_ADR_MIN}) : écart non mesurable de façon fiable, pas d'ajustement.` };
  if (!(nG >= EST_VV_MIN && nRef >= EST_VV_MIN))
    return { ...r, message: g === "DE"
      ? `Échantillon insuffisant (${nb(nRef)} vente${nRef > 1 ? "s" : ""} D–E rattachées à un DPE, il en faut ${EST_VV_MIN}) : pas d'ajustement.`
      : `Échantillon insuffisant (${nb(nG)} vente${nG > 1 ? "s" : ""} ${nom} et ${nb(nRef)} vente${nRef > 1 ? "s" : ""} D–E rattachées à un DPE, il en faut ${EST_VV_MIN} par groupe) : pas d'ajustement.` };
  if (m.inutilisable) return refusModele();
  // Décision : A–C ou F–G contre D–E (coefficient γ du groupe) ; D–E contre la composition moyenne des ventes.
  const bG = g === "AC" ? m.bAC : g === "FG" ? m.bFG : null, vG = g === "AC" ? m.vAC : g === "FG" ? m.vFG : null;
  const cDE = g === "DE" ? estContraste(m, "DE") : null;
  const dec = g === "DE" ? cDE : bG != null && vG != null ? { l: bG, se: Math.sqrt(Math.max(0, vG)) } : null;
  if (!dec) return { ...r, message: "Écart de la valeur verte non calculable (coefficient manquant) : pas d'ajustement." };
  const ecart = (Math.exp(dec.l) - 1) * 100, nomC = g === "DE" ? "l'ensemble des ventes" : "D–E";
  if (!(dec.se > 0)) return { ...r, pct: ecart, message: `Écart de ${estPct(ecart)} entre ${nom} et ${nomC}, mais sa significativité n'est pas vérifiable (dispersion nulle) : pas d'ajustement.` };
  const z = Math.abs(dec.l) / dec.se;
  r.z = z;
  const sens = g === "FG" ? -1 : g === "AC" ? 1 : 0; // sens attendu : décote pour F–G, prime pour A–C
  if (sens && Math.sign(dec.l) !== sens) {
    r.contraire = z >= EST_Z95 && dec.l !== 0;
    return { ...r, pct: ecart, message: g === "FG"
      ? `Pas de décote constatée : ${typo}, les ventes F–G ne sont pas moins chères que les ventes D–E (${estPct(ecart)}${r.contraire ? ", écart significatif" : ""}) : pas d'ajustement.`
      : `Pas de prime constatée : ${typo}, les ventes A–C ne sont pas plus chères que les ventes D–E (${estPct(ecart)}${r.contraire ? ", écart significatif" : ""}) : pas d'ajustement.` };
  }
  if (!(z >= EST_Z95)) {
    if (g === "DE") return { ...r, statut: "reference", ratio: 1, pct: 0,
      message: `Étiquette ${e} (groupe D–E) : ${typo}, prix au m² proche de l'ensemble des ventes (${estPct(ecart)}, écart non significatif) : pas d'ajustement.` };
    return { ...r, pct: ecart, message: `Écart de ${estPct(ecart)} entre ${nom} et D–E ${typo}, non significatif (ventes trop dispersées pour la taille de l'échantillon) : pas d'ajustement.` };
  }
  const c = g === "DE" ? cDE : estContraste(m, g);
  if (!c) return { ...r, pct: ecart, message: "Écart avec l'ensemble des ventes non calculable (coefficient manquant) : pas d'ajustement." };
  const ratio = Math.exp(c.l), pct = (ratio - 1) * 100;
  if (!Number.isFinite(ratio) || (sens && Math.sign(ratio - 1) !== sens))
    return { ...r, pct: ecart, message: `Écart incohérent avec l'ensemble des ventes rattachées (${nom} : ${estPct(pct)} par rapport à l'ensemble) : pas d'ajustement.` };
  const quoi = g === "DE" ? (ratio < 1 ? "décote" : "prime") : g === "FG" ? "décote" : "prime";
  return { ...r, statut: "ok", ratio, pct, seRel: c.se, z,
    message: `Étiquette ${e} (groupe ${nom}) : ${quoi} de ${Math.abs(pct).toLocaleString("fr-FR", { maximumFractionDigits: 1 })} % par rapport à l'ensemble des ventes rattachées à un DPE, ${typo} (${g === "DE" ? `${nb(nRef)} ventes D–E sur ${nb(m.n)}` : `écart ${nom} / D–E : ${estPct((Math.exp(bG) - 1) * 100)}, ${nb(nG)} et ${nb(nRef)} ventes`}${source ? ", " + source : ""}).` };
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
function estCorrectionAjustement(et) {
  if (!et || !et.corrigee || !et.libelle || estGroupeEtiq(et.affichee) === estGroupeEtiq(et.etiq)) return "";
  return `Étiquette corrigée (${et.libelle}) : ajustement calculé pour ${et.etiq}, pas pour ${et.affichee}.`;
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

// ---- js/rules.js
const RULES_LETTRES = "ABCDEFG";
function etiquettesIncoherentes(etiq, etiqGes) {
  const e = String(etiq ?? "").trim().toUpperCase(), g = String(etiqGes ?? "").trim().toUpperCase();
  if (!/^[A-G]$/.test(e) || !/^[A-G]$/.test(g) || RULES_LETTRES.indexOf(e) >= RULES_LETTRES.indexOf(g)) return null;
  return { energie: e, ges: g, etiq: g,
    message: `Annonce incohérente : énergie ${e} meilleure que GES ${g} ; depuis juillet 2021 l'étiquette du DPE est la plus mauvaise des deux : recherche en ${g} (si c'est le GES de l'annonce qui est faux, le DPE du bien peut manquer).` };
}
function rulesEtiqPlausible(energie, ges) {
  return RULES_LETTRES.indexOf(String(ges).toUpperCase()) - RULES_LETTRES.indexOf(String(energie).toUpperCase()) <= 2;
}
function etiquetteAnnonce(etiq, etiqGes) {
  const l = v => { const s = String(v ?? "").trim().toUpperCase(); return /^[A-G]$/.test(s) ? s : ""; };
  const affichee = l(etiq), ges = l(etiqGes), inc = etiquettesIncoherentes(affichee, ges);
  if (!inc) return { etiq: affichee, affichee, ges, corrigee: false, incompatible: false, libelle: "", note: "" };
  if (!rulesEtiqPlausible(affichee, ges))
    return { etiq: affichee, affichee, ges, corrigee: false, incompatible: true, libelle: "",
      note: `Annonce probablement erronée : énergie ${affichee} et GES ${ges} incompatibles (écart de plus de 2 classes) ; étiquette non corrigée, à vérifier sur le DPE.` };
  const libelle = `${affichee} affichée, ${inc.etiq} réelle (GES ${ges})`;
  return { etiq: inc.etiq, affichee, ges, corrigee: true, incompatible: false, libelle,
    note: `Étiquette de l'annonce corrigée : ${libelle} ; depuis juillet 2021, l'étiquette du DPE est la plus mauvaise des classes énergie et GES.` };
}

if (typeof module !== "undefined") module.exports = { VV_MIN_N, VV_MOD_BS_MAX, vvModeleDiagnostic, vvModeleMotif, EST_VV_MIN, EST_GROUPES, EST_Z95, EST_ADR_MIN, EST_RESERVE_CAUSALE, estGroupeEtiq, estNb, estModeleDe, estGroupesDe, estGroupesCommune, estPct, estContraste, estAjustementDpe, estAppliquerAjustement, estCorrectionAjustement, VD_M2_MIN, vdEur, vdPct, verdictCalcul, RULES_LETTRES, etiquettesIncoherentes, rulesEtiqPlausible, etiquetteAnnonce };
