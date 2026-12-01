// Onglet « Investir » (P1.8) : loyer d'annonce estimé, rendement brut et net d'un bien à partir de la Carte des loyers 2024
// et du jeu « Rendement locatif brut par commune » (API tabulaire data.gouv). Fournit aussi le bloc rendement de la fiche
// (renderRendementFiche, appelé par market.js). Fonctions pures préfixées inv… exportées pour les tests ; DOM protégé.
//
// Loyers de la Carte des loyers : loyers d'ANNONCE, CHARGES COMPRISES (note méthodologique ANIL / data.gouv), hors encadrement.
// Colonnes : INSEE_C, LIBGEO, DEP, loypredm2, "lwr.IPm2", "upr.IPm2" (intervalle de prédiction), TYPPRED ("commune" | "maille"),
// nbobs_com, nbobs_mail, R2_adj. Paris, Lyon et Marseille : une ligne par arrondissement (codes 75101…, 69381…, 13201…).

const INV_TABULAR = "https://tabular-api.data.gouv.fr/api/resources";
const INV_GEO = "https://geo.api.gouv.fr/communes";
const INV_RES = {
  tous: { id: "64c6e452-783a-4d71-95e6-22b1cdf96d37", label: "appartements, tous types" },
  t12: { id: "89956da9-5b9b-41d7-8703-18dbec4d54a2", label: "appartements 1-2 pièces" },
  t3p: { id: "b7f5522e-d7a9-4861-8b52-f0ed4c088944", label: "appartements 3 pièces ou plus" },
  maison: { id: "b3ec6ed0-1cb7-477e-bfd4-2aa370333994", label: "maisons" },
};
const INV_RENDEMENT_RES = "4b9e4cc7-2565-496e-92a7-745b63bb506a";
const INV_TIMEOUT = 20000;
const INV_FRAIS_DEFAUT = 7.5;      // frais de notaire dans l'ancien, en % du prix
const INV_PEU_ANNONCES = 30;       // en dessous : prédiction peu fiable
const INV_PLM = ["75056", "69123", "13055"]; // communes à arrondissements : l'arrondissement est obligatoire
const INV_ETIQ = "ABCDEFG";
const INV_CP_RE = /(^|[^0-9])[0-9]{5}([^0-9]|$)/; // code postal présent dans une adresse

// Barèmes fiscaux (table unique, datée) : revenus 2026, déclarés au printemps 2027. À revoir à chaque loi de finances
// (un test échoue 18 mois après le 1er janvier du millésime : tests/investir-fin.test.js).
const INV_FISCAL = {
  millesime: 2026,                 // année des revenus
  verifie_le: "2026-12-01",
  source: [
    "https://www.service-public.gouv.fr/particuliers/vosdroits/F1991",   // micro-foncier, déficit foncier, prélèvements sociaux 17,2 % (vérifié le 15/04/2026)
    "https://www.service-public.gouv.fr/particuliers/vosdroits/F32744",  // micro-BIC location meublée : 77 700 € (revenus 2025), 83 600 € (revenus 2026)
    "https://www.impots.gouv.fr/particulier/questions/je-donne-un-bien-en-location-dois-je-payer-des-prelevements-sociaux", // 17,2 % nu, 18,6 % meublé
  ],
  microFoncier: { plafond: 15000, abattement: 0.30 },
  deficitFoncier: { plafond: 10700, plafondRenovation: 21400, renovationJusquAu: "2027-12-31" },
  microBic: { plafond: 83600, abattement: 0.50, abattementMin: 305 }, // location meublée de longue durée (hors tourisme)
  ps: { foncier: 0.172, meuble: 0.186 },                               // CSG 10,6 % sur les revenus de location meublée depuis la LFSS 2026
  tmi: [0, 11, 30, 41, 45],
};
// Repères du Haut Conseil de stabilité financière (décision D-HCSF-2021-7) : affichés comme repères, jamais comme refus.
const INV_HCSF = { effortMax: 35, dureeMax: 25 };
// Valeurs par défaut du financement. Taux : Observatoire Crédit Logement/CSA, octobre 2026 (3,54 % sur 20 ans), arrondi.
const INV_FIN_DEFAUT = { taux: 3.5, duree: 20, assur: 0.30, vac: 1, gest: 0, tmi: 30, tauxSource: "taux moyen Crédit Logement/CSA d'octobre 2026 (20 ans)" };

// ---------- Pures ----------

function invNum(v) {
  if (v == null || v === "") return null;
  const n = typeof v === "number" ? v : parseFloat(String(v).replace(/[\s  ]/g, "").replace(",", "."));
  return Number.isFinite(n) ? n : null;
}
const invPos = v => { const n = invNum(v); return n != null && n >= 0 ? n : null; };
const invEsc = s => String(s ?? "").replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const invEur = v => v == null ? "–" : Math.round(v).toLocaleString("fr-FR") + " €";
const invPct = v => v == null ? "–" : v.toLocaleString("fr-FR", { minimumFractionDigits: 1, maximumFractionDigits: 2 }) + " %";

// Ressource de loyer : maison → maison ; appartement selon le nombre de pièces ; pièces inconnues → tous types.
function invResource(type, pieces) {
  if (String(type).toUpperCase() === "M") return { key: "maison", ...INV_RES.maison };
  const p = invNum(pieces);
  const key = p == null || p < 1 ? "tous" : p <= 2 ? "t12" : "t3p";
  return { key, ...INV_RES[key] };
}

// Département depuis un code INSEE (97x : trois caractères ; 2A/2B conservés).
function invDepartement(insee) {
  const c = String(insee || "");
  return c.startsWith("97") ? c.slice(0, 3) : c.slice(0, 2);
}

// Paramètres d'URL → état normalisé (valeurs invalides ignorées).
function invParseQuery(query) {
  const p = new URLSearchParams(String(query || "").replace(/^[#?]/, ""));
  const s = {};
  const insee = (p.get("insee") || "").trim().toUpperCase();
  s.insee = /^([0-9]{5}|2[AB][0-9]{3})$/.test(insee) ? insee : "";
  s.adresse = (p.get("adresse") || "").trim().slice(0, 200);
  s.type = String(p.get("type") || "A").toUpperCase() === "M" ? "M" : "A";
  s.surf = invPos(p.get("surf")); if (s.surf === 0) s.surf = null;
  const pc = invNum(p.get("pieces")); s.pieces = pc != null && pc >= 1 && pc <= 20 ? Math.round(pc) : null;
  s.prix = invPos(p.get("prix")); if (s.prix === 0) s.prix = null;
  const fr = invPos(p.get("frais")); s.frais = fr != null && fr <= 30 ? fr : INV_FRAIS_DEFAUT;
  s.travaux = invPos(p.get("travaux"));
  s.charges = invPos(p.get("charges"));
  s.taxe = invPos(p.get("taxe"));
  const e = (p.get("etiq") || "").trim().toUpperCase();
  s.etiq = e.length === 1 && INV_ETIQ.includes(e) ? e : "";
  // Encadrement : coordonnées de l'adresse, époque, meublé, zone choisie, plafond utilisé comme loyer.
  const la = invNum(p.get("lat")), lo = invNum(p.get("lon"));
  const coordOk = la != null && lo != null && la >= -90 && la <= 90 && lo >= -180 && lo <= 180;
  s.lat = coordOk ? la : null; s.lon = coordOk ? lo : null;
  s.epoque = (p.get("epoque") || "").trim().slice(0, 30);
  s.meuble = p.get("meuble") === "1";
  s.zone = (p.get("zone") || "").trim().slice(0, 12);
  s.encl = p.get("encl") === "1";
  // Financement et fiscalité
  const borne = (k, min, max, def) => { const n = invNum(p.get(k)); return n != null && n >= min && n <= max ? n : def; };
  s.apport = invPos(p.get("apport"));
  s.taux = borne("taux", 0, 20, INV_FIN_DEFAUT.taux);
  s.duree = borne("duree", 1, 40, INV_FIN_DEFAUT.duree);
  s.assur = borne("assur", 0, 3, INV_FIN_DEFAUT.assur);
  s.vac = borne("vac", 0, 12, INV_FIN_DEFAUT.vac);
  s.gest = borne("gest", 0, 30, INV_FIN_DEFAUT.gest);
  s.pno = invPos(p.get("pno"));
  s.chnr = invPos(p.get("chnr"));
  const tmi = invNum(p.get("tmi")); s.tmi = INV_FISCAL.tmi.includes(tmi) ? tmi : INV_FIN_DEFAUT.tmi;
  s.rev = invPos(p.get("rev")); if (s.rev === 0) s.rev = null;
  return s;
}

// État → chaîne de requête (champs vides omis, frais omis s'ils valent le défaut).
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

// Ligne brute de la Carte des loyers → { m2, bas, haut, typpred, nbCom, nbMaille, r2, libelle, dep } ; null si inexploitable.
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

// Loyer mensuel estimé = surface × loyer au m², avec fourchette (bornes de l'intervalle de prédiction).
function invLoyer(surf, loyerRow) {
  const s = invNum(surf), l = loyerRow && loyerRow.m2 != null ? loyerRow : invNormLoyer(loyerRow);
  if (s == null || s <= 0 || !l) return null;
  return { m2: l.m2, mensuel: s * l.m2, bas: l.bas != null ? s * l.bas : null, haut: l.haut != null ? s * l.haut : null };
}

// Avertissements de fiabilité (liste de textes).
function invFiabilite(loyerRow) {
  const l = loyerRow && loyerRow.m2 != null ? loyerRow : invNormLoyer(loyerRow);
  if (!l) return [];
  const w = [];
  if (l.typpred === "maille") w.push("Prédiction faite à la maille : la commune compte trop peu d'annonces pour une estimation propre, le loyer est extrapolé des communes voisines.");
  if (l.nbCom != null && l.nbCom < INV_PEU_ANNONCES) w.push(`Peu d'annonces dans la commune (${Math.round(l.nbCom)}) : estimation peu fiable.`);
  return w;
}

// Coût total, rendements brut et net (avant impôt et vacance) pour un loyer mensuel donné.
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

// Rendement sur un prix unique (bloc de la fiche : loyer × 12 / estimation, sans frais).
function invRendementSurPrix(loyerMensuel, prix) {
  const l = invNum(loyerMensuel), p = invNum(prix);
  return l == null || p == null || p <= 0 ? null : l * 12 / p * 100;
}

// Prix repère = prix au m² communal (jeu « Rendement locatif », appartements) × surface.
function invPrixRepere(surf, repereRow, type) {
  if (String(type).toUpperCase() === "M") return null;
  const s = invNum(surf), m2 = repereRow ? invNum(repereRow.prix_m2_appartement) : null;
  return s != null && s > 0 && m2 != null && m2 > 0 ? s * m2 : null;
}

// Calcul complet de l'onglet : loyer, prix utilisé (saisi ou repère), rendements central / bas / haut.
// plafondHC (facultatif) : plafond de l'encadrement utilisé comme loyer (hors charges) ; le rendement net retire alors les seules
// charges non récupérables (le locataire rembourse les autres en plus du loyer hors charges).
function invCalcul(state, loyerRow, repereRow, plafondHC) {
  const s = invNum(state.surf), pl = invNum(plafondHC);
  const hc = pl != null && pl > 0 && s != null && s > 0;
  const loyer = hc ? { m2: pl / s, mensuel: pl, bas: null, haut: null, hc: true } : invLoyer(state.surf, loyerRow);
  let prix = state.prix, source = prix != null ? "saisi" : null;
  if (prix == null) { prix = invPrixRepere(state.surf, repereRow, state.type); if (prix != null) source = "repere"; }
  const out = { loyer, prix, source, rend: null, rendBas: null, rendHaut: null };
  if (!loyer || prix == null) return out;
  const base = { prix, frais: state.frais, travaux: state.travaux, charges: hc ? state.chnr : state.charges, taxe: state.taxe };
  out.rend = invRendements({ ...base, loyer: loyer.mensuel });
  if (loyer.bas != null) out.rendBas = invRendements({ ...base, loyer: loyer.bas });
  if (loyer.haut != null) out.rendHaut = invRendements({ ...base, loyer: loyer.haut });
  return out;
}

// Rappel location (interdiction de louer, gel des loyers) pour E, F, G ; null sinon. Utilise rules.js.
function invAlerteLocation(etiq, insee, today) {
  const e = String(etiq || "").toUpperCase();
  if (!["E", "F", "G"].includes(e)) return null;
  const fn = typeof rentalStatus === "function" ? rentalStatus : require("./rules.js").rentalStatus;
  const st = fn(e, invDepartement(insee), today || new Date());
  return { ...st, etiquette: e, grave: st.level === "interdit" || st.level === "bientot" };
}

// ---------- Financement et fiscalité (pures) ----------

// Mensualité hors assurance d'un prêt amortissable : M = C·t / (1 − (1 + t)^−n), t taux mensuel ; taux nul : C / n.
// null si la durée est invalide ; 0 si rien n'est emprunté.
function invMensualite(capital, tauxAnnuelPct, dureeAns) {
  const C = invNum(capital), ta = invNum(tauxAnnuelPct) ?? 0, d = invNum(dureeAns);
  if (C == null || C <= 0) return 0;
  const n = d == null ? 0 : Math.round(d * 12);
  if (n <= 0) return null;
  const t = ta / 100 / 12;
  return t === 0 ? C / n : C * t / (1 - Math.pow(1 + t, -n));
}

// Intérêts payés pendant les 12 premiers mois (première année du tableau d'amortissement).
function invInteretsAn1(capital, tauxAnnuelPct, dureeAns) {
  const M = invMensualite(capital, tauxAnnuelPct, dureeAns);
  let C = invNum(capital);
  if (!M || C == null || C <= 0) return 0;
  const t = (invNum(tauxAnnuelPct) ?? 0) / 100 / 12, n = Math.min(12, Math.round(invNum(dureeAns) * 12));
  let total = 0;
  for (let k = 0; k < n && C > 0; k++) { const i = C * t; total += i; C -= M - i; }
  return total;
}

// Prêt : capital = coût total − apport ; assurance emprunteur en % du capital initial par an.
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

// Loyer hors charges à partir du loyer charges comprises de la Carte des loyers : on retire les charges récupérables
// (charges de copropriété totales − non récupérables) si elles sont connues ; sinon le loyer est gardé tel quel (approximation signalée).
// → { mensuel, approx, chargesNR } : chargesNR = charges annuelles à déduire du loyer retenu (cash-flow, régime réel).
// Charges non récupérables inconnues mais charges totales connues : on garde le loyer charges comprises et on déduit les charges
// totales (loyer CC − charges totales ≡ loyer HC − charges non récupérables) ; approximation signalée.
function invLoyerHC(loyerCC, chargesTotalesAn, chargesNRAn) {
  const l = invNum(loyerCC), ct = invNum(chargesTotalesAn), nr = invNum(chargesNRAn);
  if (l == null) return null;
  if (ct == null) return { mensuel: l, approx: true, chargesNR: nr };
  if (nr == null) return { mensuel: l, approx: true, chargesNR: ct };
  if (ct < nr) return { mensuel: l, approx: true, chargesNR: nr };
  return { mensuel: Math.max(0, l - (ct - nr) / 12), approx: false, chargesNR: nr };
}

// Cash-flow mensuel moyen = loyer × (1 − vacance) − gestion − assurance PNO − charges non récupérables − taxe foncière / 12
// − crédit (mensualité + assurance) − impôt / 12. Effort d'épargne = −cash-flow s'il est négatif.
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

// Impôt annuel estimé (impôt sur le revenu au taux marginal + prélèvements sociaux) d'un régime.
// regime : "micro-foncier" | "reel" | "micro-bic". d : { loyers (annuels encaissés), charges (annuelles hors intérêts : gestion, PNO,
// charges non récupérables, taxe foncière), interets (intérêts et assurance emprunteur de l'année), tmi (%) }.
// → { applicable, raison, base, ir, ps, impot, deficitImpute, deficitReporte } ; impot < 0 = économie d'impôt (déficit foncier).
function invImpot(regime, d, F = INV_FISCAL) {
  const L = Math.max(0, invNum(d.loyers) || 0), ch = Math.max(0, invNum(d.charges) || 0), it = Math.max(0, invNum(d.interets) || 0);
  const tmi = (invNum(d.tmi) || 0) / 100;
  const res = (base, ps) => ({ applicable: true, raison: "", base, ir: base * tmi, ps: base * ps, impot: base * (tmi + ps), deficitImpute: 0, deficitReporte: 0 });
  if (regime === "micro-foncier") {
    if (L > F.microFoncier.plafond) return { applicable: false, raison: `loyers supérieurs à ${F.microFoncier.plafond.toLocaleString("fr-FR")} € par an` };
    return res(L * (1 - F.microFoncier.abattement), F.ps.foncier);
  }
  if (regime === "micro-bic") {
    if (L > F.microBic.plafond) return { applicable: false, raison: `recettes supérieures à ${F.microBic.plafond.toLocaleString("fr-FR")} € par an` };
    const abat = L > 0 ? Math.min(L, Math.max(F.microBic.abattementMin, L * F.microBic.abattement)) : 0;
    return res(L - abat, F.ps.meuble);
  }
  if (regime === "reel") {
    const r = L - ch - it;
    if (r >= 0) return res(r, F.ps.foncier);
    // Déficit : la part due aux intérêts ne s'impute que sur les revenus fonciers futurs ; le reste, sur le revenu global dans la limite du plafond.
    const deficit = -r, impute = Math.min(ch, deficit, F.deficitFoncier.plafond);
    const eco = impute * tmi > 0 ? -impute * tmi : 0;
    return { applicable: true, raison: "", base: 0, ir: eco, ps: 0, impot: eco, deficitImpute: impute, deficitReporte: deficit - impute };
  }
  return { applicable: false, raison: "régime inconnu" };
}

const INV_REGIMES = [
  { cle: "micro-foncier", lib: "Location nue, micro-foncier", note: "abattement forfaitaire de 30 %" },
  { cle: "reel", lib: "Location nue, régime réel", note: "charges, intérêts et assurance emprunteur déduits" },
  { cle: "micro-bic", lib: "Location meublée, micro-BIC", note: "abattement forfaitaire de 50 %" },
];

// Tableau des trois régimes. d : { loyerHC (mensuel), cout, vacance, gestion, pno, chargesNR, taxe, fin (invFinancement), tmi }.
// → [{ cle, lib, note, impot (objet invImpot), cf (invCashFlow), netNet (%) }].
function invRegimes(d) {
  const sansImpot = invCashFlow({ loyer: d.loyerHC, vacance: d.vacance, gestion: d.gestion, pno: d.pno, chargesNR: d.chargesNR, taxe: d.taxe, credit: d.fin ? d.fin.total : 0 });
  if (!sansImpot) return [];
  const interets = d.fin ? d.fin.interets1 + d.fin.assurance1 : 0;
  const cout = invNum(d.cout);
  return INV_REGIMES.map(R => {
    const impot = invImpot(R.cle, { loyers: sansImpot.encaisseAn, charges: sansImpot.gestionAn + sansImpot.chargesAn, interets, tmi: d.tmi });
    if (!impot.applicable) return { ...R, impot, cf: null, netNet: null };
    const cf = invCashFlow({ loyer: d.loyerHC, vacance: d.vacance, gestion: d.gestion, pno: d.pno, chargesNR: d.chargesNR, taxe: d.taxe,
      credit: d.fin ? d.fin.total : 0, impot: impot.impot });
    const netNet = cout > 0 ? (sansImpot.encaisseAn - sansImpot.gestionAn - sansImpot.chargesAn - impot.impot) / cout * 100 : null;
    return { ...R, impot, cf, netNet };
  });
}

// Repères HCSF : taux d'effort = (mensualité + assurance) / revenus nets mensuels (sans les autres crédits ni les loyers perçus).
function invHcsf({ credit, revenus, duree }) {
  const c = invNum(credit), r = invNum(revenus), d = invNum(duree);
  const effort = c != null && r != null && r > 0 ? c / r * 100 : null;
  return { effort, effortOk: effort == null ? null : effort <= INV_HCSF.effortMax, dureeOk: d == null ? null : d <= INV_HCSF.dureeMax };
}

// Mentions de l'onglet ; hc : le loyer retenu est le plafond de l'encadrement (hors charges).
function invMentions(hc) {
  return [
    "Loyers d'annonce (charges comprises) estimés par modèle statistique, pas des loyers signés ; ils ne tiennent pas compte de l'état réel du bien.",
    "Encadrement des loyers : dans les communes concernées (Paris, Lyon, Villeurbanne, Lille, Montpellier, Bordeaux, Grenoble…), le bloc dédié donne le loyer de référence majoré, hors charges ; seul l'arrêté préfectoral fait foi.",
    hc ? "Rendement brut calculé sur le plafond de l'encadrement, hors charges : un loyer maximal, pas un loyer constaté."
      : "Rendement brut calculé sur le loyer charges comprises : il est un peu surestimé, car les provisions de charges récupérables sont reversées au syndic.",
    hc ? "Rendement net : plafond hors charges moins les charges de copropriété non récupérables et la taxe foncière, avant impôt, vacance locative et gestion."
      : "Rendement net : loyer charges comprises moins les charges de copropriété totales (récupérables et non récupérables) et la taxe foncière, avant impôt, vacance locative et gestion.",
    "Information indicative : ce n'est pas un conseil en investissement.",
  ];
}
const INV_MENTIONS = invMentions(false);
const INV_FIN_MENTIONS = [
  "Simulation simplifiée, hors situation personnelle : ce n'est pas un conseil fiscal. L'impôt est estimé au taux marginal d'imposition saisi, sans calcul du foyer (quotient familial, autres revenus, décote) ni déduction de la CSG.",
  "Première année d'exploitation : intérêts et assurance emprunteur de la première année ; travaux, frais d'acquisition et frais de garantie non déduits. La taxe foncière saisie est déduite en entier (la taxe d'enlèvement des ordures ménagères, refacturable au locataire, n'est pas isolée).",
  "Régime réel : le déficit foncier hors intérêts s'impute sur le revenu global dans la limite de 10 700 € par an (21 400 € pour certains travaux de rénovation énergétique, non simulé) ; le reste est reportable sur les revenus fonciers des 10 années suivantes, sous condition de louer jusqu'au 31 décembre de la 3e année suivant l'imputation.",
  "Location meublée : même loyer que la location nue dans ce tableau ; le régime réel de location meublée (amortissements) n'est pas simulé. Au-delà de 23 000 € de recettes annuelles, des cotisations sociales peuvent s'appliquer.",
  "Repères HCSF : taux d'effort de 35 % au plus (assurance comprise) et durée de 25 ans au plus ; des dérogations existent et les banques appliquent leurs propres règles.",
];

// ---------- Réseau (cache par ressource et commune) ----------

const invCache = new Map();
// Erreurs de saisie signalées sous les champs (affichées au blur, jamais pendant la frappe) : [{ champ (id), message }].
// r : { texte, resolue, enAttente, touche, surf, prix, frais, travaux, charges, taxe } (textes saisis). Les montants facultatifs vides sont valides.
// Les validateurs formCommuneErreur et formMontantOk viennent de js/formulaires.js.
function invErreurs(r) {
  const out = [], t = v => String(v ?? "").trim();
  const com = formCommuneErreur({ texte: r.texte, resolue: r.resolue, enAttente: r.enAttente, touche: r.touche });
  if (com) out.push({ champ: "invCom", message: com });
  if (!t(r.surf)) out.push({ champ: "invSurf", message: "Saisissez la surface du bien (en m²)." });
  else { const n = formMontantOk(r.surf); if (n == null || n <= 0) out.push({ champ: "invSurf", message: "Surface illisible : saisissez un nombre de m² supérieur à 0 (ex. 45)." }); }
  const montant = (champ, v) => { if (t(v) && formMontantOk(v) == null) out.push({ champ, message: "Montant illisible : saisissez un nombre positif en euros (ex. 245 000)." }); };
  montant("invPrix", r.prix);
  if (t(r.frais)) { const n = formMontantOk(r.frais); if (n == null || n > 30) out.push({ champ: "invFrais", message: `Frais de notaire : saisissez un pourcentage de 0 à 30 (${String(INV_FRAIS_DEFAUT).replace(".", ",")} % utilisé à défaut).` }); }
  montant("invTrav", r.travaux); montant("invChg", r.charges); montant("invTaxe", r.taxe);
  montant("invApport", r.apport); montant("invPno", r.pno); montant("invChnr", r.chnr); montant("invRev", r.rev);
  const borne = (champ, v, min, max, msg) => { if (t(v)) { const n = formMontantOk(v); if (n == null || n < min || n > max) out.push({ champ, message: msg }); } };
  borne("invTaux", r.taux, 0, 20, "Taux du crédit : saisissez un pourcentage de 0 à 20 (ex. 3,5).");
  borne("invDuree", r.duree, 1, 40, "Durée du crédit : saisissez un nombre d'années de 1 à 40.");
  borne("invAssur", r.assur, 0, 3, "Assurance emprunteur : saisissez un pourcentage annuel du capital de 0 à 3 (ex. 0,3).");
  borne("invVac", r.vac, 0, 12, "Vacance locative : saisissez un nombre de mois par an de 0 à 12.");
  return out;
}

async function invFetchJson(url) {
  const ctl = new AbortController(), t = setTimeout(() => ctl.abort(), INV_TIMEOUT);
  try {
    const r = await fetch(url, { signal: ctl.signal });
    if (!r.ok) throw new Error("HTTP " + r.status);
    return await r.json();
  } catch (e) {
    throw new Error(e && e.name === "AbortError" ? "délai dépassé" : (e && e.message) || "erreur réseau");
  } finally { clearTimeout(t); }
}
// URL (pure) de l'API tabulaire : lignes d'une ressource dont la colonne col vaut exactement val (réutilisée par l'extension).
const invUrlLignes = (resId, col, val) => `${INV_TABULAR}/${resId}/data/?${encodeURIComponent(col + "__exact")}=${encodeURIComponent(val)}&page_size=5`;
// Première ligne (ou null) d'une ressource tabulaire pour une valeur exacte ; mémorisée, retirée du cache en cas d'échec.
function invFetchRow(resId, col, val) {
  const key = resId + "|" + val;
  if (!invCache.has(key)) {
    const p = invFetchJson(invUrlLignes(resId, col, val))
      .then(j => (j && Array.isArray(j.data) && j.data[0]) || null);
    invCache.set(key, p);
    p.catch(() => invCache.delete(key));
  }
  return invCache.get(key);
}
const invFetchLoyer = (resId, insee) => invFetchRow(resId, "INSEE_C", insee);
const invFetchRepere = insee => invFetchRow(INV_RENDEMENT_RES, "code_insee", insee);

function invRetry(host, fn) {
  const b = document.createElement("button");
  b.type = "button"; b.className = "sec inv-retry"; b.textContent = "Réessayer";
  b.addEventListener("click", fn);
  host.appendChild(b);
}

// ---------- Bloc rendement de la fiche ----------

// Vide le bloc et invalide toute réponse en vol (à appeler quand la fiche change).
function resetRendementFiche(el) {
  if (!el) return;
  el._invTok = (el._invTok || 0) + 1;
  el.innerHTML = "";
}

function renderRendementFiche({ r, surf, estimation, el } = {}) {
  if (!el) return;
  const tok = (el._invTok = (el._invTok || 0) + 1);
  const vivant = () => el._invTok === tok;
  r = r || {};
  const tb = String(r.type_batiment || "").toLowerCase();
  const type = tb === "appartement" ? "A" : tb === "maison" ? "M" : null;
  if (!type) {
    el.innerHTML = tb === "immeuble" ? `<p class="hint">Rendement locatif : non calculé pour un immeuble entier.</p>` : "";
    return;
  }
  const s = invPos(surf != null ? surf : r.surface_habitable_logement);
  const insee = String(r.code_insee_ban || "");
  if (!s || !insee) { el.innerHTML = ""; return; }
  const est = invPos(estimation) || null;
  const res = invResource(type, null);
  const etat = {
    insee, adresse: r.adresse_ban || "", type, surf: s, pieces: null, prix: est ? Math.round(est) : null,
    frais: INV_FRAIS_DEFAUT, etiq: INV_ETIQ.includes(String(r.etiquette_dpe || "").toUpperCase()) ? String(r.etiquette_dpe).toUpperCase() : "",
  };
  const lien = `<a href="${invEsc(invHash(etat))}">Simuler l'investissement</a>`;
  el.innerHTML = `<div class="inv-fiche"><h3>Rendement locatif</h3><p class="hint" role="status">Chargement du loyer…</p></div>`;
  invFetchLoyer(res.id, insee).then(row => {
    if (!vivant()) return;
    const l = invNormLoyer(row), loyer = invLoyer(s, l);
    if (!loyer) {
      el.innerHTML = `<div class="inv-fiche"><h3>Rendement locatif</h3><p class="hint">Pas de loyer de référence pour cette commune. ${lien}</p></div>`;
      return;
    }
    const fourch = loyer.bas != null && loyer.haut != null ? ` (fourchette ${invEur(loyer.bas)} à ${invEur(loyer.haut)})` : "";
    let h = `<p><b>Loyer mensuel estimé : ${invEur(loyer.mensuel)}</b>${fourch}<br><span class="hint">${invEsc(loyer.m2.toLocaleString("fr-FR", { maximumFractionDigits: 1 }))} €/m² charges comprises, loyers d'annonce (${invEsc(res.label)}).</span></p>`;
    const brut = est ? invRendementSurPrix(loyer.mensuel, est) : null;
    if (brut != null) {
      const bb = loyer.bas != null ? invRendementSurPrix(loyer.bas, est) : null, bh = loyer.haut != null ? invRendementSurPrix(loyer.haut, est) : null;
      h += `<p>Rendement brut sur l'estimation (${invEur(est)}) : <b>${invPct(brut)}</b>${bb != null && bh != null ? ` (de ${invPct(bb)} à ${invPct(bh)})` : ""}<br><span class="hint">Brut, sur loyer charges comprises (un peu surestimé), hors frais de notaire et travaux.</span></p>`;
    }
    const fia = invFiabilite(l);
    if (fia.length) h += `<p class="inv-warn">${invEsc(fia[0])}</p>`;
    const al = invAlerteLocation(etat.etiq, insee);
    if (al) h += `<p class="inv-alert ${invEsc(al.level)}" role="note"><b>Étiquette ${invEsc(al.etiquette)} : ${invEsc(al.label)}</b> — ${invEsc(al.detail)}</p>`;
    h += `<p>${lien} <span class="hint">· loyers d'annonce, indicatif, pas un conseil en investissement.</span></p>`;
    el.innerHTML = `<div class="inv-fiche"><h3>Rendement locatif</h3>${h}</div>`;
  }).catch(e => {
    if (!vivant()) return;
    el.innerHTML = `<div class="inv-fiche"><h3>Rendement locatif</h3><p class="hint" role="status">Loyer indisponible (${invEsc(e.message)}).</p></div>`;
    invRetry(el.firstChild, () => renderRendementFiche({ r, surf, estimation, el }));
  });
}

// ---------- Vue Investir ----------

let invTok = 0;           // jeton anti-réponse périmée (chargement des loyers)
let invGeoTok = 0;        // jeton de l'autocomplétion
let invRouteTok = 0;      // jeton de la vue : invalidé à chaque nouvelle route
const invVueActive = () => typeof document !== "undefined" && document.body.dataset.view === "investir" && String(location.hash).startsWith("#/investir");
const invLibPrix = { mesure: "mesuré", "mesuré": "mesuré", estime: "estimé", "estimé": "estimé" };
const invArrCache = new Map();

async function invGeoSearch(texte) {
  const t = String(texte || "").trim();
  if (t.length < 2) return [];
  const f = "&fields=nom,code,codesPostaux,codeDepartement";
  if (/^\d{5}$/.test(t)) {
    const [a, b] = await Promise.all([
      invFetchJson(`${INV_GEO}?codePostal=${t}${f}&limit=10`).catch(() => []),
      invFetchJson(`${INV_GEO}?codePostal=${t}&type=arrondissement-municipal${f}&limit=10`).catch(() => []),
    ]);
    const arr = Array.isArray(b) ? b : [], com = Array.isArray(a) ? a : [];
    return arr.length ? arr : com;
  }
  const j = await invFetchJson(`${INV_GEO}?nom=${encodeURIComponent(t)}${f}&boost=population&limit=8`);
  return Array.isArray(j) ? j : [];
}
async function invArrondissements(parent) {
  if (!invArrCache.has(parent)) {
    const p = invFetchJson(`${INV_GEO}?type=arrondissement-municipal&codeParent=${encodeURIComponent(parent)}&fields=nom,code,codeParent`)
      .then(j => (Array.isArray(j) ? j : []).sort((x, y) => x.code.localeCompare(y.code)));
    invArrCache.set(parent, p);
    p.catch(() => invArrCache.delete(parent));
  }
  return invArrCache.get(parent);
}

function routeInvestir(query) {
  const host = document.getElementById("invView");
  if (!host) return;
  const S = invParseQuery(query);
  let nom = "";                 // libellé de la commune choisie (mémoire seulement)
  let data = null;              // { loyer, repere, repereErr, res } pour la commune et la ressource courantes
  let loadState = "idle";       // idle | loading | error | ok
  let loadErr = "";
  let encEtat = null;           // dernier état du bloc d'encadrement (plafond, époque, meublé, zone) ; null hors territoire
  ++invTok;
  const rt = ++invRouteTok;
  const actif = () => rt === invRouteTok && invVueActive();

  const val = v => v == null ? "" : String(v);
  host.innerHTML = `
    <h2 id="invTitle" tabindex="-1">Investir : loyer et rendement</h2>
    <p class="hint">Estimez le loyer et le rendement locatif d'un bien à partir des loyers d'annonce de la commune. Le lien de la page conserve votre saisie.</p>
    <div class="inv-form">
      <fieldset><legend>Localisation</legend>
        <label for="invCom">Commune ou code postal</label>
        <div class="inv-ac">
          <input id="invCom" type="text" role="combobox" aria-autocomplete="list" aria-expanded="false" aria-controls="invComList" autocomplete="off" inputmode="search" value="${invEsc(S.insee)}">
          <ul id="invComList" role="listbox" aria-label="Communes proposées" hidden></ul>
        </div>
        <div id="invArr" hidden><label for="invArrSel">Arrondissement (les loyers sont publiés par arrondissement)</label><select id="invArrSel"></select></div>
        <p class="hint" id="invComMsg" role="status"></p>
        <label for="invAdr">Adresse (facultative : situe le bien dans la zone d'encadrement des loyers)</label>
        <input id="invAdr" type="text" autocomplete="off" aria-describedby="invAdrMsg" value="${invEsc(S.adresse)}">
        <p class="hint" id="invAdrMsg" role="status"></p>
        <p id="invAbc" class="inv-abc"></p>
        <div id="invTension"></div>
      </fieldset>
      <fieldset><legend>Bien</legend>
        <div class="row">
          <div><label for="invType">Type</label><select id="invType"><option value="A">Appartement</option><option value="M">Maison</option></select></div>
          <div><label for="invSurf">Surface (m²)</label><input id="invSurf" type="text" inputmode="decimal" value="${invEsc(val(S.surf))}"></div>
        </div>
        <div class="row">
          <div><label for="invPieces">Pièces</label><select id="invPieces"><option value="">Inconnu</option><option value="1">1</option><option value="2">2</option><option value="3">3</option><option value="4">4</option><option value="5">5 ou plus</option></select></div>
          <div><label for="invEtiq">Étiquette DPE (facultative)</label><select id="invEtiq"><option value="">Non renseignée</option>${[...INV_ETIQ].map(e => `<option value="${e}">${e}</option>`).join("")}</select></div>
        </div>
      </fieldset>
      <fieldset><legend>Achat et exploitation</legend>
        <div class="row">
          <div><label for="invPrix">Prix d'achat (€)</label><input id="invPrix" type="text" inputmode="numeric" value="${invEsc(val(S.prix))}"></div>
          <div><label for="invFrais">Frais de notaire (%)</label><input id="invFrais" type="text" inputmode="decimal" value="${invEsc(val(S.frais).replace(".", ","))}"></div>
        </div>
        <div class="row">
          <div><label for="invTrav">Travaux (€)</label><input id="invTrav" type="text" inputmode="numeric" value="${invEsc(val(S.travaux))}"></div>
          <div><label for="invChg">Charges de copropriété annuelles totales, récupérables ou non (€)</label><input id="invChg" type="text" inputmode="numeric" value="${invEsc(val(S.charges))}"></div>
        </div>
        <div class="row">
          <div><label for="invTaxe">Taxe foncière annuelle (€)</label><input id="invTaxe" type="text" inputmode="numeric" value="${invEsc(val(S.taxe))}"></div>
          <div></div>
        </div>
      </fieldset>
    </div>
    <div id="invEnc" class="inv-enc"></div>
    <div id="invLive" class="sr" role="status" aria-live="polite"></div>
    <div id="invOut"></div>
    <details id="invFin" class="inv-fin"${S.apport != null || S.pno != null || S.chnr != null || S.rev != null || ["taux", "duree", "assur", "vac", "gest", "tmi"].some(k => S[k] !== INV_FIN_DEFAUT[k]) ? " open" : ""}>
      <summary>Financement et fiscalité</summary>
      <div class="inv-fin-form">
        <fieldset><legend>Crédit</legend>
          <div class="row">
            <div><label for="invApport">Apport (€)</label><input id="invApport" type="text" inputmode="numeric" value="${invEsc(val(S.apport))}"></div>
            <div><label for="invTaux">Taux du crédit (% par an)</label><input id="invTaux" type="text" inputmode="decimal" aria-describedby="invTauxAide" value="${invEsc(val(S.taux).replace(".", ","))}"></div>
          </div>
          <p class="hint" id="invTauxAide">Par défaut ${String(INV_FIN_DEFAUT.taux).replace(".", ",")} % : ${invEsc(INV_FIN_DEFAUT.tauxSource)}, à remplacer par l'offre de votre banque.</p>
          <div class="row">
            <div><label for="invDuree">Durée (années)</label><input id="invDuree" type="text" inputmode="numeric" value="${invEsc(val(S.duree))}"></div>
            <div><label for="invAssur">Assurance emprunteur (% du capital par an)</label><input id="invAssur" type="text" inputmode="decimal" value="${invEsc(val(S.assur).replace(".", ","))}"></div>
          </div>
          <div class="row">
            <div><label for="invRev">Revenus nets mensuels du foyer (€, facultatif)</label><input id="invRev" type="text" inputmode="numeric" aria-describedby="invRevAide" value="${invEsc(val(S.rev))}"></div>
            <div></div>
          </div>
          <p class="hint" id="invRevAide">Sert seulement au repère de taux d'effort ; rien n'est envoyé.</p>
        </fieldset>
        <fieldset><legend>Exploitation et fiscalité</legend>
          <div class="row">
            <div><label for="invVac">Vacance locative (mois par an)</label><input id="invVac" type="text" inputmode="decimal" value="${invEsc(val(S.vac).replace(".", ","))}"></div>
            <div><label for="invGest">Gestion locative</label><select id="invGest"><option value="0">En direct (0 %)</option><option value="7">Par une agence (7 % des loyers)</option></select></div>
          </div>
          <div class="row">
            <div><label for="invPno">Assurance propriétaire non occupant (€ par an)</label><input id="invPno" type="text" inputmode="numeric" value="${invEsc(val(S.pno))}"></div>
            <div><label for="invChnr">Charges de copropriété non récupérables (€ par an)</label><input id="invChnr" type="text" inputmode="numeric" value="${invEsc(val(S.chnr))}"></div>
          </div>
          <div class="row">
            <div><label for="invTmi">Taux marginal d'imposition</label><select id="invTmi">${INV_FISCAL.tmi.map(t => `<option value="${t}">${t} %</option>`).join("")}</select></div>
            <div></div>
          </div>
          <p class="hint">La taxe foncière est celle saisie plus haut.</p>
        </fieldset>
      </div>
      <div id="invFinOut"></div>
    </details>`;
  const $i = id => host.querySelector("#" + id);
  $i("invType").value = S.type;
  if (![0, 7].includes(S.gest)) $i("invGest").insertAdjacentHTML("beforeend", `<option value="${invEsc(String(S.gest))}">${invEsc(String(S.gest).replace(".", ","))} % des loyers</option>`);
  $i("invGest").value = String(S.gest);
  $i("invTmi").value = String(S.tmi);
  $i("invPieces").value = S.pieces == null ? "" : String(Math.min(S.pieces, 5));
  $i("invEtiq").value = S.etiq;
  const out = $i("invOut");

  const sync = () => { if (!actif()) return; try { history.replaceState(null, "", invHash(S)); } catch { /* sans historique */ } };
  // Résumé court annoncé aux lecteurs d'écran, avec anti-rebond (le détail reste hors région live).
  const live = $i("invLive");
  let liveTimer = null;
  const annonce = txt => { clearTimeout(liveTimer); liveTimer = setTimeout(() => { if (actif()) live.textContent = txt; }, 700); };

  // --- rendu des résultats (synchrone, à partir de S et de data) ---
  const finOut = $i("invFinOut");
  function render() {
    if (loadState === "idle") {
      out.innerHTML = `<p class="hint">${INV_PLM.includes(S.insee) ? "Choisissez un arrondissement." : "Choisissez une commune pour obtenir les loyers."}</p>`;
      renderFin(null);
      return;
    }
    if (loadState === "loading") { out.innerHTML = `<p class="hint">Chargement des loyers…</p>`; renderFin(null); return; }
    if (loadState === "error") {
      out.innerHTML = `<p class="hint">Impossible de charger les loyers (${invEsc(loadErr)}).</p>`;
      invRetry(out, () => load());
      renderFin(null);
      return;
    }
    const l = invNormLoyer(data.loyer), repere = data.repere;
    const plafond = encEtat && encEtat.plafond != null ? encEtat.plafond : null;
    const plafondRetenu = S.encl && plafond != null ? plafond : null;
    let h = "", calc = null;
    if (!l && plafondRetenu == null) {
      h += `<p class="hint">Aucun loyer disponible pour cette commune dans le jeu « ${invEsc(data.res.label)} ».</p>`;
    } else if (!S.surf) {
      h += l ? `<p class="hint">Saisissez la surface pour calculer le loyer (${invEsc(l.m2.toLocaleString("fr-FR", { maximumFractionDigits: 1 }))} €/m² charges comprises dans ${invEsc(l.libelle || "la commune")}).</p>`
        : `<p class="hint">Saisissez la surface pour calculer le loyer.</p>`;
    } else {
      const c = calc = invCalcul(S, l, repere, plafondRetenu);
      const L = c.loyer;
      const annonceCC = l ? invLoyer(S.surf, l) : null;
      if (L.hc) {
        h += `<div class="kpis">
          <div class="kpi est"><div class="k">Loyer retenu : plafond de l'encadrement</div><div class="v">${invEur(L.mensuel)}</div>
            <div class="s">Hors charges · loyer de référence majoré ${invEsc(L.m2.toLocaleString("fr-FR", { maximumFractionDigits: 2 }))} €/m²${annonceCC ? `<br>Loyer d'annonce estimé (Carte des loyers) : ${invEur(annonceCC.mensuel)} charges comprises, non directement comparable` : ""}</div></div>`;
      } else {
        h += `<div class="kpis">
          <div class="kpi est"><div class="k">Loyer mensuel estimé</div><div class="v">${invEur(L.mensuel)}</div>
            <div class="s">${L.bas != null && L.haut != null ? `Fourchette : ${invEur(L.bas)} à ${invEur(L.haut)}<br>` : ""}${invEsc(L.m2.toLocaleString("fr-FR", { maximumFractionDigits: 2 }))} €/m², charges comprises (${invEsc(data.res.label)})${plafond != null ? `<br>Plafond de l'encadrement : ${invEur(plafond)} hors charges, non directement comparable` : ""}</div></div>`;
      }
      if (c.rend) {
        const rg = (k) => c.rendBas && c.rendHaut && c.rendBas[k] != null && c.rendHaut[k] != null ? `Fourchette : ${invPct(c.rendBas[k])} à ${invPct(c.rendHaut[k])}<br>` : "";
        h += `<div class="kpi"><div class="k">Rendement brut</div><div class="v">${invPct(c.rend.brut)}</div>
          <div class="s">${rg("brut")}${L.hc ? "Sur loyer hors charges" : "Sur loyer charges comprises (un peu surestimé)"}<br>Coût total ${invEur(c.rend.cout)} (${c.source === "repere" ? "prix repère" : "prix"} ${invEur(c.prix)} + frais ${invEur(c.rend.fraisEur)}${S.travaux ? ` + travaux ${invEur(S.travaux)}` : ""})</div></div>`;
        if (c.rend.net != null) h += `<div class="kpi"><div class="k">Rendement net de charges</div><div class="v">${invPct(c.rend.net)}</div><div class="s">${rg("net")}${L.hc ? (S.chnr == null ? "Après taxe foncière (charges non récupérables non saisies)" : "Après charges non récupérables et taxe foncière") : "Après charges de copropriété et taxe foncière"}, avant impôt et vacance</div></div>`;
        h += `</div>`;
        if (c.source === "repere") h += `<p class="inv-warn">Prix d'achat non saisi : le calcul utilise un prix repère (prix moyen au m² des appartements de la commune × surface, ${invEur(c.prix)}), à remplacer par le prix réel.</p>`;
      } else {
        h += `</div><p class="hint">Saisissez un prix d'achat pour calculer le rendement.</p>`;
      }
      if (S.encl && plafond == null) h += encEtat && encEtat.erreur
        ? `<p class="inv-warn" role="note">Encadrement des loyers indisponible (erreur réseau) : le loyer d'annonce estimé est utilisé.</p>`
        : encEtat && encEtat.chargement
        ? `<p class="hint">Plafond de l'encadrement en cours de chargement : le loyer d'annonce estimé est utilisé en attendant.</p>`
        : `<p class="inv-warn" role="note">Plafond de l'encadrement non disponible pour ces critères : le loyer d'annonce estimé est utilisé.</p>`;
      if (L.hc && encEtat && encEtat.etat === "echu") h += `<p class="inv-warn" role="note">Plafond issu du dernier arrêté connu, échu : nouvel arrêté non publié par la source, valeur indicative.</p>`;
      if (L.hc && encEtat && encEtat.etat === "a-venir") h += `<p class="inv-warn" role="note">Plafond d'un arrêté qui n'est pas encore en vigueur.</p>`;
      if (L.hc && encEtat && encEtat.partielle) h += `<p class="inv-warn" role="note">Commune encadrée en partie seulement : vérifiez que l'adresse est dans le périmètre de l'arrêté.</p>`;
      if (plafond != null) h += `<p class="hint">Loyer d'annonce (Carte des loyers) : charges comprises ; plafond de l'encadrement : hors charges. Pour les comparer, retirez du premier les charges récupérables auprès du locataire.</p>`;
      annonce(`${L.hc ? "Loyer retenu, plafond de l'encadrement" : "Loyer mensuel estimé"} ${invEur(L.mensuel)}${c.rend ? `, rendement brut ${invPct(c.rend.brut)}${c.rend.net != null ? `, net ${invPct(c.rend.net)}` : ""}` : ""}.`);
      if (l && !L.hc) {
        const fia = invFiabilite(l);
        for (const w of fia) h += `<p class="inv-warn" role="note">${invEsc(w)}</p>`;
      }
      if (l) h += `<p class="hint">Carte des loyers : ${l.typpred === "maille" ? "prédiction à la maille" : "prédiction communale"}${l.nbCom != null ? ` · ${Math.round(l.nbCom).toLocaleString("fr-FR")} annonces dans la commune` : ""}${l.r2 != null ? ` · R² ajusté ${l.r2.toLocaleString("fr-FR", { maximumFractionDigits: 2 })}` : ""}.</p>`;
    }
    renderFin(calc);
    // Repère communal (jeu « Rendement locatif », appartements)
    h += `<h3>Repère communal (appartements)</h3>`;
    if (data.repereErr) {
      h += `<p class="hint">Repère indisponible (${invEsc(data.repereErr)}).</p>`;
    } else if (!repere) {
      h += `<p class="hint">Commune absente du jeu « Rendement locatif brut par commune » (4 236 communes couvertes).</p>`;
    } else {
      const rn = invNum(repere.rendement_brut_pct), px = invNum(repere.prix_m2_appartement);
      const pxInfo = [repere.millesime_prix ? `ventes ${repere.millesime_prix}` : "", repere.ventes_appartement != null ? `${repere.ventes_appartement} ventes` : "", invLibPrix[String(repere.etiquette_prix || "").toLowerCase()] || ""].filter(Boolean);
      h += `<ul class="inv-repere">
        <li>Rendement brut communal : <b>${invPct(rn)}</b>${repere.millesime_loyer ? ` (loyers ${invEsc(repere.millesime_loyer)})` : ""}</li>
        <li>Prix au m² : <b>${px != null ? invEur(px) : "–"}</b>${pxInfo.length ? ` (${pxInfo.map(invEsc).join(", ")})` : ""}</li>
        <li>Loyer au m² : ${invEur(invNum(repere.loyer_m2_mensuel))}${invNum(repere.loyer_m2_min_95) != null ? ` (de ${invEur(invNum(repere.loyer_m2_min_95))} à ${invEur(invNum(repere.loyer_m2_max_95))})` : ""}</li></ul>`;
    }
    const al = invAlerteLocation(S.etiq, S.insee);
    if (al) h += `<div class="inv-alert ${invEsc(al.level)}" role="note"><b>Étiquette ${invEsc(al.etiquette)} : ${invEsc(al.label)}</b><br>${invEsc(al.detail)}</div>`;
    h += `<ul class="inv-mentions hint">${invMentions(!!(calc && calc.loyer && calc.loyer.hc)).map(m => `<li>${invEsc(m)}</li>`).join("")}</ul>`;
    out.innerHTML = h;
    if (data.repereErr) invRetry(out, () => load());
  }

  // --- financement, cash-flow et fiscalité (bloc repliable) ---
  function renderFin(c) {
    if (!c || !c.rend || !c.loyer) {
      finOut.innerHTML = `<p class="hint">Choisissez une commune et saisissez la surface (et de préférence le prix d'achat) pour simuler le financement.</p>`;
      return;
    }
    const cout = c.rend.cout;
    const fin = invFinancement({ cout, apport: S.apport, taux: S.taux, duree: S.duree, assur: S.assur });
    if (!fin) { finOut.innerHTML = `<p class="hint">Paramètres du crédit incomplets.</p>`; return; }
    const lhc = c.loyer.hc ? { mensuel: c.loyer.mensuel, approx: false, chargesNR: S.chnr } : invLoyerHC(c.loyer.mensuel, S.charges, S.chnr);
    const base = { loyer: lhc.mensuel, vacance: S.vac, gestion: S.gest, pno: S.pno, chargesNR: lhc.chargesNR, taxe: S.taxe, credit: fin.total };
    const avant = invCashFlow(base);
    const regs = invRegimes({ loyerHC: lhc.mensuel, cout, vacance: S.vac, gestion: S.gest, pno: S.pno, chargesNR: lhc.chargesNR, taxe: S.taxe, fin, tmi: S.tmi });
    const hc = invHcsf({ credit: fin.total, revenus: S.rev, duree: S.duree });
    const eurM = v => v == null ? "–" : invEur(v) + " par mois";
    const signe = v => { if (v == null) return "–"; const r = Math.round(v); return (r > 0 ? "+" : r < 0 ? "−" : "") + invEur(Math.abs(r)); };
    let h = `<div class="kpis">
      <div class="kpi"><div class="k">Mensualité du crédit</div><div class="v">${invEur(fin.total)}</div>
        <div class="s">Capital emprunté ${invEur(fin.capital)} sur ${invEsc(String(S.duree).replace(".", ","))} ans à ${invEsc(String(S.taux).replace(".", ","))} %<br>dont assurance ${invEur(fin.assurance)} · intérêts sur la durée ${invEur(fin.coutInterets)}</div></div>
      <div class="kpi"><div class="k">Cash-flow avant impôt</div><div class="v">${signe(avant.avantImpot)}</div>
        <div class="s">par mois, en moyenne sur l'année : loyer encaissé ${invEur(avant.encaisse)} (vacance ${invEsc(String(S.vac).replace(".", ","))} mois par an)${avant.gestion ? `, gestion ${invEur(avant.gestion)}` : ""}, charges et taxe ${invEur(avant.chargesAn / 12)}, crédit ${invEur(fin.total)}</div></div>
    </div>`;
    h += `<p class="inv-hcsf"><b>Repères HCSF</b> : durée ${invEsc(String(S.duree).replace(".", ","))} ans (repère : ${INV_HCSF.dureeMax} ans au plus) ${hc.dureeOk ? "· dans le repère" : "· au-delà du repère"} ; `
      + (hc.effort != null ? `taux d'effort ${invPct(hc.effort)} des revenus saisis (repère : ${INV_HCSF.effortMax} % au plus, assurance comprise) ${hc.effortOk ? "· dans le repère" : "· au-delà du repère"}.` : `taux d'effort : saisissez les revenus du foyer pour le calculer (repère : ${INV_HCSF.effortMax} % au plus).`) + `</p>`;
    h += `<div class="tbl"><table class="inv-regimes"><caption>Estimation annuelle par régime fiscal (barèmes des revenus ${INV_FISCAL.millesime}, TMI ${S.tmi} %)</caption>
      <thead><tr><th scope="col">Régime</th><th scope="col">Impôt annuel estimé</th><th scope="col">Rendement net-net</th><th scope="col">Cash-flow mensuel après impôt</th><th scope="col">Effort d'épargne mensuel</th></tr></thead><tbody>`;
    for (const R of regs) {
      const lib = `<th scope="row">${invEsc(R.lib)}<br><span class="hint">${invEsc(R.note)}</span></th>`;
      if (!R.impot.applicable) { h += `<tr>${lib}<td colspan="4">Non applicable : ${invEsc(R.impot.raison)}.</td></tr>`; continue; }
      const deficit = R.impot.deficitImpute > 0 || R.impot.deficitReporte > 0;
      const imp = R.impot.impot < -0.5 ? `économie ${invEur(-R.impot.impot)}` : invEur(Math.max(0, R.impot.impot));
      const det = !deficit ? `<br><span class="hint">dont prélèvements sociaux ${invEur(R.impot.ps)}</span>`
        : `<br><span class="hint">déficit imputé sur le revenu global ${invEur(R.impot.deficitImpute)}${R.impot.deficitReporte ? `, reportable ${invEur(R.impot.deficitReporte)}` : ""}</span>`;
      h += `<tr>${lib}<td>${imp}${det}</td><td>${invPct(R.netNet)}</td><td>${signe(R.cf.cashflow)}</td><td>${R.cf.effort ? invEur(R.cf.effort) : "aucun"}</td></tr>`;
    }
    h += `</tbody></table></div>`;
    h += `<p class="hint">Loyer pris en compte pour les trois régimes : ${eurM(lhc.mensuel)} hors charges${c.loyer.hc ? ` (plafond de l'encadrement, location ${S.meuble ? "meublée" : "non meublée"} : le plafond de l'autre type de location diffère)`
      : lhc.approx && S.charges != null && S.chnr == null ? " — approximation : loyer d'annonce charges comprises, dont on déduit les charges de copropriété totales ; renseignez les charges non récupérables pour un calcul plus juste" : lhc.approx ? " — approximation : loyer d'annonce charges comprises, faute de connaître les charges récupérables (renseignez les charges de copropriété totales et non récupérables)" : " (loyer d'annonce moins les charges récupérables)"}. Rendement net-net : loyers encaissés moins gestion, charges, taxe foncière et impôt, rapportés au coût total ${invEur(cout)}.</p>`;
    h += `<ul class="inv-mentions hint">${INV_FIN_MENTIONS.map(m => `<li>${invEsc(m)}</li>`).join("")}
      <li>Barèmes des revenus ${INV_FISCAL.millesime} vérifiés le ${invEsc(INV_FISCAL.verifie_le.split("-").reverse().join("/"))} : micro-foncier ${INV_FISCAL.microFoncier.plafond.toLocaleString("fr-FR")} € et 30 %, micro-BIC ${INV_FISCAL.microBic.plafond.toLocaleString("fr-FR")} € et 50 %, prélèvements sociaux ${String(Math.round(INV_FISCAL.ps.foncier * 1000) / 10).replace(".", ",")} % (location nue) et ${String(Math.round(INV_FISCAL.ps.meuble * 1000) / 10).replace(".", ",")} % (location meublée). Sources : ${INV_FISCAL.source.map((u, k) => `<a href="${invEsc(u)}" target="_blank" rel="noopener">${k < 2 ? "service-public.gouv.fr" : "impots.gouv.fr"}</a>`).join(", ")}.</li></ul>`;
    finOut.innerHTML = h;
  }

  // --- chargement des données (loyers + repère communal), jeton et cache ---
  let abcInsee = null;
  function load() {
    const my = ++invTok;
    const insee = S.insee;
    encSync();
    const okInsee = insee && !INV_PLM.includes(insee) ? insee : "";
    if (okInsee !== abcInsee) {
      abcInsee = okInsee;
      if (typeof encRenderAbc === "function") encRenderAbc($i("invAbc"), okInsee);
      if (typeof tensionRender === "function") tensionRender($i("invTension"), { insee: okInsee, compact: true }); // zone tendue, recensement
    }
    if (!okInsee) { loadState = "idle"; data = null; render(); return; }
    const res = invResource(S.type, S.pieces);
    loadState = "loading"; render();
    Promise.allSettled([invFetchLoyer(res.id, insee), invFetchRepere(insee)]).then(([a, b]) => {
      if (my !== invTok || !actif()) return; // réponse périmée ou vue quittée
      if (a.status === "rejected") { loadState = "error"; loadErr = a.reason.message; render(); return; }
      data = { loyer: a.value, res, repere: b.status === "fulfilled" ? b.value : null, repereErr: b.status === "rejected" ? b.reason.message : "" };
      loadState = "ok";
      if (!nom) {
        const lib = a.value && a.value.LIBGEO;
        if (lib) { nom = lib; $i("invCom").value = lib; }
      }
      render();
      if (!S.surf && !surfSignalee) { surfSignalee = true; verifie("invSurf"); } // premier calcul impossible : surface manquante
    });
  }

  // --- champs ---
  const bind = (id, fn, evt = "input") => $i(id).addEventListener(evt, () => { fn($i(id).value); sync(); });
  const refresh = () => { if (loadState === "ok") render(); };
  bind("invAdr", v => { S.adresse = v.trim(); });
  $i("invAdr").addEventListener("change", () => { S.lat = S.lon = null; sync(); localiser(); });
  bind("invSurf", v => { const n = invPos(v); S.surf = n || null; encSync(); if (!(enc && enc.contexte())) refresh(); }); // sinon : rendu via onChange du bloc
  bind("invPrix", v => { const n = invPos(v); S.prix = n || null; refresh(); });
  bind("invFrais", v => { const n = invPos(v); S.frais = n != null && n <= 30 ? n : INV_FRAIS_DEFAUT; refresh(); });
  bind("invTrav", v => { S.travaux = invPos(v); refresh(); });
  bind("invChg", v => { S.charges = invPos(v); refresh(); });
  bind("invTaxe", v => { S.taxe = invPos(v); refresh(); });
  bind("invEtiq", v => { S.etiq = v; refresh(); }, "change");
  bind("invType", v => { S.type = v === "M" ? "M" : "A"; load(); }, "change");
  bind("invPieces", v => { S.pieces = v ? Number(v) : null; load(); }, "change");
  // Financement et fiscalité : champs vides → valeurs par défaut (sauf montants facultatifs).
  const borne = (v, min, max, def) => { const n = invNum(v); return n != null && n >= min && n <= max ? n : def; };
  bind("invApport", v => { S.apport = invPos(v); refresh(); });
  bind("invTaux", v => { S.taux = borne(v, 0, 20, INV_FIN_DEFAUT.taux); refresh(); });
  bind("invDuree", v => { S.duree = borne(v, 1, 40, INV_FIN_DEFAUT.duree); refresh(); });
  bind("invAssur", v => { S.assur = borne(v, 0, 3, INV_FIN_DEFAUT.assur); refresh(); });
  bind("invRev", v => { const n = invPos(v); S.rev = n || null; refresh(); });
  bind("invVac", v => { S.vac = borne(v, 0, 12, INV_FIN_DEFAUT.vac); refresh(); });
  bind("invGest", v => { S.gest = borne(v, 0, 30, 0); refresh(); }, "change");
  bind("invPno", v => { S.pno = invPos(v); refresh(); });
  bind("invChnr", v => { S.chnr = invPos(v); refresh(); });
  bind("invTmi", v => { S.tmi = Number(v); refresh(); }, "change");

  // --- encadrement des loyers (js/encadrement.js) : bloc dédié, plafond utilisable comme loyer ---
  const enc = typeof encBloc === "function" ? encBloc($i("invEnc"), {
    insee: INV_PLM.includes(S.insee) ? "" : S.insee, lat: S.lat, lon: S.lon, surf: S.surf, type: S.type, pieces: S.pieces,
    epoque: S.epoque, meuble: S.meuble, zone: S.zone, avecOption: true, utiliser: S.encl,
  }, st => {
    if (!actif()) return;
    encEtat = st;
    if (!st) { S.zone = ""; if (S.insee && !INV_PLM.includes(S.insee)) S.encl = false; } // commune hors encadrement (pas pendant la saisie d'une autre commune)
    else if (!st.chargement) { S.epoque = st.epoque; S.meuble = st.meuble; S.zone = st.zone; S.encl = st.utiliser; }
    sync(); refresh();
  }) : null;
  function encSync() {
    if (enc) enc.maj({ insee: INV_PLM.includes(S.insee) ? "" : S.insee, lat: S.lat, lon: S.lon, surf: S.surf, type: S.type, pieces: S.pieces });
  }
  // Adresse saisie → coordonnées (géocodeur IGN de la vue Estimer), seulement dans une commune encadrée : sert à trouver la zone.
  let geoTok = 0;
  async function localiser() {
    const my = ++geoTok, adrMsg = $i("invAdrMsg"), adr = S.adresse;
    adrMsg.textContent = "";
    const geocode = typeof srchGeocode === "function" ? srchGeocode : typeof estGeocode === "function" ? estGeocode : null;
    if (!adr || !S.insee || INV_PLM.includes(S.insee) || !geocode || typeof encCommunes !== "function") { encSync(); return; }
    let cs;
    try { cs = await encCommunes(); } catch { encSync(); return; } // l'erreur est affichée par le bloc d'encadrement
    const c = encCommune(cs, S.insee);
    if (my !== geoTok || !actif()) return;
    if (!c) { encSync(); return; }
    adrMsg.textContent = "Localisation de l'adresse…";
    const lc = adr.toLowerCase(), n = (nom || c.nom).toLowerCase();
    const q = INV_CP_RE.test(adr) || lc.includes(n.split(" ")[0]) ? adr : `${adr} ${nom || c.nom}`;
    try {
      const [g] = await geocode(q, 1);
      if (my !== geoTok || !actif()) return;
      const cg = g && encCommune(cs, g.insee);
      if (g && (g.insee === S.insee || (cg && cg.territoire === c.territoire))) {
        S.lat = g.lat; S.lon = g.lon;
        adrMsg.textContent = `Adresse localisée : ${g.adresse}.`;
      } else {
        S.lat = S.lon = null;
        adrMsg.textContent = "Adresse non trouvée dans cette commune : choisissez la zone d'encadrement dans le bloc dédié.";
      }
    } catch (e) {
      if (my !== geoTok || !actif()) return;
      S.lat = S.lon = null;
      adrMsg.textContent = `Localisation de l'adresse impossible (${e.message || "erreur réseau"}).`;
      invRetry(adrMsg, localiser);
    }
    sync(); encSync();
  }

  // --- erreurs inline : au blur seulement (pas de message pendant la frappe), effacées dès la correction (js/formulaires.js) ---
  let comTouche = false, surfSignalee = false;
  const brut = () => ({ texte: $i("invCom").value, resolue: !!S.insee, enAttente: !!nom && !S.insee, touche: comTouche, surf: $i("invSurf").value,
    prix: $i("invPrix").value, frais: $i("invFrais").value, travaux: $i("invTrav").value, charges: $i("invChg").value, taxe: $i("invTaxe").value,
    apport: $i("invApport").value, taux: $i("invTaux").value, duree: $i("invDuree").value, assur: $i("invAssur").value, rev: $i("invRev").value,
    vac: $i("invVac").value, pno: $i("invPno").value, chnr: $i("invChnr").value });
  const verifie = id => { const e = invErreurs(brut()).find(x => x.champ === id); formErreurChamp($i(id), e ? e.message : null); };
  ["invSurf", "invPrix", "invFrais", "invTrav", "invChg", "invTaxe", "invApport", "invTaux", "invDuree", "invAssur", "invRev", "invVac", "invPno", "invChnr"].forEach(id => $i(id).addEventListener("blur", () => verifie(id)));
  $i("invCom").addEventListener("input", () => { comTouche = true; });
  $i("invCom").addEventListener("blur", () => setTimeout(() => { if (actif()) verifie("invCom"); }, 200)); // après le choix éventuel d'une proposition

  // --- commune : autocomplétion accessible (combobox + listbox) ---
  const com = $i("invCom"), list = $i("invComList"), msg = $i("invComMsg"), arrBox = $i("invArr"), arrSel = $i("invArrSel");
  let opts = [], active = -1, timer = null;
  const closeList = () => { list.hidden = true; list.innerHTML = ""; com.setAttribute("aria-expanded", "false"); com.removeAttribute("aria-activedescendant"); opts = []; active = -1; };
  const setActive = i => {
    active = i;
    [...list.children].forEach((li, k) => li.setAttribute("aria-selected", k === i ? "true" : "false"));
    if (i >= 0) {
      com.setAttribute("aria-activedescendant", "invOpt" + i);
      const li = list.children[i]; if (li && li.scrollIntoView) li.scrollIntoView({ block: "nearest" });
    } else com.removeAttribute("aria-activedescendant");
  };
  async function choisir(c) {
    closeList(); formErreurChamp(com, null);
    nom = c.nom; com.value = c.nom; S.insee = c.code; arrBox.hidden = true; S.lat = S.lon = null; ++geoTok;
    if (INV_PLM.includes(c.code)) {
      S.insee = ""; msg.textContent = "Chargement des arrondissements…";
      try {
        const arr = await invArrondissements(c.code);
        if (!actif() || com.value !== c.nom) return; // vue quittée ou choix modifié : rien à écrire ni à focaliser
        arrSel.innerHTML = `<option value="">Choisir un arrondissement</option>` + arr.map(a => `<option value="${invEsc(a.code)}">${invEsc(a.nom)}</option>`).join("");
        arrBox.hidden = false; msg.textContent = ""; arrSel.focus();
      } catch (e) {
        if (!actif()) return;
        msg.textContent = "Arrondissements indisponibles (" + e.message + ").";
        invRetry(msg, () => choisir(c));
      }
      sync(); load(); return;
    }
    msg.textContent = ""; sync(); load(); localiser();
  }
  arrSel.addEventListener("change", () => {
    const o = arrSel.selectedOptions[0];
    S.insee = arrSel.value; nom = arrSel.value ? o.textContent : ""; if (nom) com.value = nom; S.lat = S.lon = null;
    sync(); load(); localiser();
  });
  async function suggere() {
    const my = ++invGeoTok, t = com.value.trim();
    if (t.length < 2) { closeList(); return; }
    let res;
    try { res = await invGeoSearch(t); } catch (e) { if (my === invGeoTok) { msg.textContent = "Recherche de commune indisponible (" + e.message + ")."; } return; }
    if (my !== invGeoTok || !actif() || document.activeElement !== com) return; // périmé, vue quittée ou champ quitté
    msg.textContent = res.length ? `${res.length} commune${res.length > 1 ? "s" : ""} proposée${res.length > 1 ? "s" : ""}.` : "Aucune commune trouvée.";
    opts = res;
    list.innerHTML = res.map((c, i) => `<li id="invOpt${i}" role="option" aria-selected="false" data-i="${i}">${invEsc(c.nom)} <span class="hint">${invEsc((c.codesPostaux || [])[0] || "")} · ${invEsc(c.codeDepartement || invDepartement(c.code))}</span></li>`).join("");
    list.hidden = !res.length; com.setAttribute("aria-expanded", res.length ? "true" : "false"); active = -1;
  }
  com.addEventListener("input", () => {
    // Texte modifié : la commune précédente n'est plus valide tant qu'une proposition n'est pas choisie.
    if (S.insee && com.value !== nom) { S.insee = ""; nom = ""; data = null; loadState = "idle"; arrBox.hidden = true; S.lat = S.lon = null; ++geoTok; $i("invAdrMsg").textContent = ""; sync(); render(); encSync(); }
    clearTimeout(timer); timer = setTimeout(suggere, 250);
  });
  com.addEventListener("keydown", e => {
    if (e.key === "ArrowDown" && opts.length) { e.preventDefault(); setActive((active + 1) % opts.length); }
    else if (e.key === "ArrowUp" && opts.length) { e.preventDefault(); setActive((active - 1 + opts.length) % opts.length); }
    else if (e.key === "Enter" && opts.length) { e.preventDefault(); choisir(opts[active >= 0 ? active : 0]); }
    else if (e.key === "Escape") closeList();
  });
  com.addEventListener("blur", () => { clearTimeout(timer); ++invGeoTok; setTimeout(closeList, 150); });
  list.addEventListener("mousedown", e => { // mousedown : avant le blur du champ
    const li = e.target.closest("li[data-i]");
    if (li) { e.preventDefault(); choisir(opts[Number(li.dataset.i)]); }
  });

  // État initial : commune pré-remplie par l'URL (le libellé arrive avec les loyers), arrondissement à choisir pour PLM.
  if (INV_PLM.includes(S.insee)) {
    const parent = S.insee; S.insee = "";
    const nomParent = { "75056": "Paris", "69123": "Lyon", "13055": "Marseille" }[parent];
    com.value = nomParent; nom = nomParent;
    choisir({ code: parent, nom: nomParent });
  } else {
    render();
    if (S.insee) { load(); if (S.adresse && S.lat == null) localiser(); }
  }
  com.setAttribute("aria-describedby", "invComMsg");
  const titre = $i("invTitle");
  if (titre) titre.focus({ preventScroll: false });
}

if (typeof module !== "undefined") {
  module.exports = {
    INV_RES, INV_FRAIS_DEFAUT, invVueActive, INV_MENTIONS, invNum, invResource, invDepartement, invParseQuery, invBuildQuery, invHash,
    invNormLoyer, invLoyer, invFiabilite, invRendements, invRendementSurPrix, invPrixRepere, invCalcul, invAlerteLocation, invErreurs,
    invMentions, INV_FISCAL, INV_HCSF, INV_FIN_DEFAUT, INV_FIN_MENTIONS, invMensualite, invInteretsAn1, invFinancement, invLoyerHC, invCashFlow, invImpot, invRegimes, invHcsf,
    invUrlLignes, INV_TABULAR, INV_PEU_ANNONCES,
  };
}
