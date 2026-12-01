// FICHIER GÉNÉRÉ par scripts/extension/sync.js : ne pas modifier à la main.
// Fonctions pures du site DPE Finder recopiées à l'identique (loyer d'annonce estimé de la Carte des loyers, rendements, crédit, cash-flow, lien vers l'onglet Investir).

// ---- js/investir.js
const INV_TABULAR = "https://tabular-api.data.gouv.fr/api/resources";
const INV_RES = {
  tous: { id: "64c6e452-783a-4d71-95e6-22b1cdf96d37", label: "appartements, tous types" },
  t12: { id: "89956da9-5b9b-41d7-8703-18dbec4d54a2", label: "appartements 1-2 pièces" },
  t3p: { id: "b7f5522e-d7a9-4861-8b52-f0ed4c088944", label: "appartements 3 pièces ou plus" },
  maison: { id: "b3ec6ed0-1cb7-477e-bfd4-2aa370333994", label: "maisons" },
};
const INV_FRAIS_DEFAUT = 7.5;      // frais de notaire dans l'ancien, en % du prix
const INV_PEU_ANNONCES = 30;       // en dessous : prédiction peu fiable
const INV_FIN_DEFAUT = { taux: 3.5, duree: 20, assur: 0.30, vac: 1, gest: 0, tmi: 30, tauxSource: "taux moyen Crédit Logement/CSA d'octobre 2026 (20 ans)" };
function invNum(v) {
  if (v == null || v === "") return null;
  const n = typeof v === "number" ? v : parseFloat(String(v).replace(/[\s  ]/g, "").replace(",", "."));
  return Number.isFinite(n) ? n : null;
}
const invPos = v => { const n = invNum(v); return n != null && n >= 0 ? n : null; };
function invResource(type, pieces) {
  if (String(type).toUpperCase() === "M") return { key: "maison", ...INV_RES.maison };
  const p = invNum(pieces);
  const key = p == null || p < 1 ? "tous" : p <= 2 ? "t12" : "t3p";
  return { key, ...INV_RES[key] };
}
function invBuildQuery(s) {
  s = s || {};
  const p = new URLSearchParams();
  const put = (k, v) => { if (v != null && v !== "" && !(typeof v === "number" && !Number.isFinite(v))) p.set(k, String(v)); };
  put("insee", s.insee);
  put("adresse", s.adresse);
  put("type", s.type === "M" ? "M" : s.type === "A" ? "A" : "");
  put("surf", s.surf);
  put("pieces", s.pieces);
  put("prix", s.prix != null ? Math.round(s.prix) : null);
  if (s.frais != null && s.frais !== INV_FRAIS_DEFAUT) put("frais", s.frais);
  put("travaux", s.travaux);
  put("charges", s.charges);
  put("taxe", s.taxe);
  put("etiq", s.etiq);
  if (Number.isFinite(s.lat) && Number.isFinite(s.lon)) { put("lat", Math.round(s.lat * 1e6) / 1e6); put("lon", Math.round(s.lon * 1e6) / 1e6); }
  put("epoque", s.epoque);
  if (s.meuble) put("meuble", 1);
  put("zone", s.zone);
  if (s.encl) put("encl", 1);
  const horsDefaut = (k, v) => { if (v != null && v !== INV_FIN_DEFAUT[k]) put(k, v); };
  put("apport", s.apport);
  horsDefaut("taux", s.taux); horsDefaut("duree", s.duree); horsDefaut("assur", s.assur); horsDefaut("vac", s.vac); horsDefaut("gest", s.gest);
  put("pno", s.pno); put("chnr", s.chnr);
  horsDefaut("tmi", s.tmi);
  put("rev", s.rev);
  return p.toString();
}
const invHash = s => { const q = invBuildQuery(s); return "#/investir" + (q ? "?" + q : ""); };
const invUrlLignes = (resId, col, val) => `${INV_TABULAR}/${resId}/data/?${encodeURIComponent(col + "__exact")}=${encodeURIComponent(val)}&page_size=5`;
function invNormLoyer(row) {
  if (!row) return null;
  const m2 = invNum(row.loypredm2);
  if (m2 == null || m2 <= 0) return null;
  return {
    m2, bas: invNum(row["lwr.IPm2"]), haut: invNum(row["upr.IPm2"]),
    typpred: String(row.TYPPRED || "").toLowerCase(), nbCom: invNum(row.nbobs_com), nbMaille: invNum(row.nbobs_mail),
    r2: invNum(row.R2_adj), libelle: row.LIBGEO || "", dep: row.DEP || "",
  };
}
function invLoyer(surf, loyerRow) {
  const s = invNum(surf), l = loyerRow && loyerRow.m2 != null ? loyerRow : invNormLoyer(loyerRow);
  if (s == null || s <= 0 || !l) return null;
  return { m2: l.m2, mensuel: s * l.m2, bas: l.bas != null ? s * l.bas : null, haut: l.haut != null ? s * l.haut : null };
}
function invFiabilite(loyerRow) {
  const l = loyerRow && loyerRow.m2 != null ? loyerRow : invNormLoyer(loyerRow);
  if (!l) return [];
  const w = [];
  if (l.typpred === "maille") w.push("Prédiction faite à la maille : la commune compte trop peu d'annonces pour une estimation propre, le loyer est extrapolé des communes voisines.");
  if (l.nbCom != null && l.nbCom < INV_PEU_ANNONCES) w.push(`Peu d'annonces dans la commune (${Math.round(l.nbCom)}) : estimation peu fiable.`);
  return w;
}
function invRendements({ loyer, prix, frais, travaux, charges, taxe }) {
  const lo = invNum(loyer), px = invNum(prix);
  if (lo == null || px == null || px <= 0) return null;
  const fr = invNum(frais) ?? INV_FRAIS_DEFAUT, tr = invNum(travaux) || 0;
  const fraisEur = px * fr / 100, cout = px + fraisEur + tr;
  const annuel = lo * 12;
  const ch = invNum(charges), tx = invNum(taxe);
  const net = ch == null && tx == null ? null : (annuel - (ch || 0) - (tx || 0)) / cout * 100;
  return { fraisEur, cout, annuel, brut: annuel / cout * 100, net };
}
function invMensualite(capital, tauxAnnuelPct, dureeAns) {
  const C = invNum(capital), ta = invNum(tauxAnnuelPct) ?? 0, d = invNum(dureeAns);
  if (C == null || C <= 0) return 0;
  const n = d == null ? 0 : Math.round(d * 12);
  if (n <= 0) return null;
  const t = ta / 100 / 12;
  return t === 0 ? C / n : C * t / (1 - Math.pow(1 + t, -n));
}
function invInteretsAn1(capital, tauxAnnuelPct, dureeAns) {
  const M = invMensualite(capital, tauxAnnuelPct, dureeAns);
  let C = invNum(capital);
  if (!M || C == null || C <= 0) return 0;
  const t = (invNum(tauxAnnuelPct) ?? 0) / 100 / 12, n = Math.min(12, Math.round(invNum(dureeAns) * 12));
  let total = 0;
  for (let k = 0; k < n && C > 0; k++) { const i = C * t; total += i; C -= M - i; }
  return total;
}
function invFinancement({ cout, apport, taux, duree, assur }) {
  const c = invNum(cout);
  if (c == null || c <= 0) return null;
  const capital = Math.max(0, c - (invNum(apport) || 0));
  const mensualite = invMensualite(capital, taux, duree);
  if (mensualite == null) return null;
  const assurance = capital * (invNum(assur) || 0) / 100 / 12;
  const n = Math.round(invNum(duree) * 12);
  return { capital, mensualite, assurance, total: mensualite + assurance, interets1: invInteretsAn1(capital, taux, duree),
    assurance1: assurance * Math.min(12, n), coutInterets: capital > 0 ? mensualite * n - capital : 0 };
}
function invLoyerHC(loyerCC, chargesTotalesAn, chargesNRAn) {
  const l = invNum(loyerCC), ct = invNum(chargesTotalesAn), nr = invNum(chargesNRAn);
  if (l == null) return null;
  if (ct == null) return { mensuel: l, approx: true, chargesNR: nr };
  if (nr == null) return { mensuel: l, approx: true, chargesNR: ct };
  if (ct < nr) return { mensuel: l, approx: true, chargesNR: nr };
  return { mensuel: Math.max(0, l - (ct - nr) / 12), approx: false, chargesNR: nr };
}
function invCashFlow({ loyer, vacance, gestion, pno, chargesNR, taxe, credit, impot }) {
  const l = invNum(loyer);
  if (l == null) return null;
  const vac = Math.min(12, Math.max(0, invNum(vacance) ?? INV_FIN_DEFAUT.vac));
  const encaisse = l * (12 - vac) / 12;
  const gest = encaisse * (invNum(gestion) || 0) / 100;
  const chargesAn = (invNum(pno) || 0) + (invNum(chargesNR) || 0) + (invNum(taxe) || 0);
  const avantImpot = encaisse - gest - chargesAn / 12 - (invNum(credit) || 0);
  const cashflow = avantImpot - (invNum(impot) || 0) / 12;
  return { encaisse, encaisseAn: encaisse * 12, gestion: gest, gestionAn: gest * 12, chargesAn, avantImpot, cashflow, effort: cashflow < 0 ? -cashflow : 0 };
}

if (typeof module !== "undefined") module.exports = { INV_TABULAR, INV_RES, INV_FRAIS_DEFAUT, INV_PEU_ANNONCES, INV_FIN_DEFAUT, invNum, invPos, invResource, invBuildQuery, invHash, invUrlLignes, invNormLoyer, invLoyer, invFiabilite, invRendements, invMensualite, invInteretsAn1, invFinancement, invLoyerHC, invCashFlow };
