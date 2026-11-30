// ---------------------------------------------------------------------------
// Onglet « Estimer » : estimation d'un bien sans DPE à partir des ventes DVF voisines, pondérées puis actualisées.
// Partie « pure » (hash, poids, quantiles, estimation, en-tête d'impression) testable sous Node (tests/estimer.test.js) ;
// la partie DOM n'est activée que dans un navigateur. Noms préfixés est / Est / EST : portée globale partagée.
// Dépend de : core.js ($, L, baseLayers, fmtDate), indices.js (pickIndex, IDX), export.js (downloadCsv, expLoadProfil…),
// detail.js (distBearing), market.js (sectionsAround, loadSection, toSales, prepSales, loadIndex, fmtQ, eur, eurK, retryButton, MAX_SECTIONS).
// ---------------------------------------------------------------------------

const EST_RAYONS = [150, 300, 500, 1000];
const EST_MAX_COMPARABLES = 40; // lignes du tableau (les 40 meilleurs poids)
const EST_HORS_DVF = ["57", "67", "68", "976"]; // Alsace-Moselle (droit local) et Mayotte : absents de DVF
const EST_GEO = "https://geo.api.gouv.fr/communes";
const EST_GEOCODE = "https://data.geopf.fr/geocodage/search";

// ---- Paramètres du hash : #/estimer?adresse=&lat=&lon=&insee=&type=A|M&surf=&pieces=&R=300&excl=id1,id2&etiq=A..G&prix=&adj=0 ----
// etiq : étiquette DPE du bien (ajustement par la valeur verte) ; prix : prix de l'annonce (verdict ; reste dans le navigateur, jamais
// transmis à un tiers) ; adj=0 : ajustement DPE désactivé ; vv : source de la valeur verte (r : calculer celle du rayon, c : commune
// seulement ; absent : rayon s'il est déjà en cache, sinon commune). Les anciens liens (sans ces paramètres) restent valides.
const EST_PRIX_MIN = 1000, EST_PRIX_MAX = 100000000; // prix saisi accepté (en €) ; au-delà : faute de frappe probable
function estParseQuery(query) {
  const q = new URLSearchParams(String(query || "").replace(/^[#?]/, ""));
  const nb = k => { const s = (q.get(k) ?? "").trim().replace(",", "."); return s === "" || !Number.isFinite(Number(s)) ? null : Number(s); };
  let lat = nb("lat"), lon = nb("lon");
  if (lat == null || lon == null || Math.abs(lat) > 90 || Math.abs(lon) > 180) { lat = null; lon = null; }
  const surf = nb("surf"), pieces = nb("pieces"), R = nb("R");
  const insee = /^[0-9AB]{5}$/i.test((q.get("insee") || "").trim()) ? q.get("insee").trim().toUpperCase() : "";
  return {
    adresse: (q.get("adresse") || "").trim().slice(0, 200),
    lat, lon, insee,
    type: q.get("type") === "M" ? "M" : "A",
    surf: surf != null && surf >= 9 && surf <= 5000 ? surf : null,
    pieces: pieces != null && Number.isInteger(pieces) && pieces >= 1 && pieces <= 20 ? pieces : null,
    R: EST_RAYONS.includes(R) ? R : 300,
    excl: [...new Set((q.get("excl") || "").split(",").map(s => s.trim()).filter(Boolean))].slice(0, 500),
    etiq: /^[A-G]$/i.test((q.get("etiq") || "").trim()) ? q.get("etiq").trim().toUpperCase() : "",
    prix: estLirePrix(q.get("prix")),
    adj: q.get("adj") !== "0",
    vv: ["r", "c"].includes(q.get("vv")) ? q.get("vv") : "",
  };
}
// Prix saisi (« 245 000 », « 245000 € », « 245.000 », « 245 k€ », « 1,25 M€ ») → entier en €, ou null si vide, illisible ou hors
// 1 000 – 100 000 000 €.
function estLirePrix(s) {
  const t = String(s ?? "").replace(/\s+/g, "").toLowerCase().replace(/(?:fai|hai|ttc|netvendeur|honorairesinclus)+$/, "")
    .replace(/(?:€|euros?|eur)$/, "");
  const m = /^(\d{1,3}(?:[.'’]\d{3})+(?:,\d{1,2})?|\d+(?:[.,]\d+)?)(k|m)?$/.exec(t);
  if (!m) return null;
  const g = /^(\d{1,3}(?:[.'’]\d{3})+)(?:,(\d{1,2}))?$/.exec(m[1]); // milliers séparés, centimes éventuels (« 245.000,00 »)
  const n = (g ? Number(g[1].replace(/[.'’]/g, "") + (g[2] ? "." + g[2] : "")) : Number(m[1].replace(",", ".")))
    * (m[2] === "m" ? 1e6 : m[2] === "k" ? 1e3 : 1);
  return Number.isFinite(n) && n >= EST_PRIX_MIN && n <= EST_PRIX_MAX ? Math.round(n) : null;
}
// Paramètres → hash « #/estimer?… » (champs vides omis).
function estBuildHash(p) {
  const q = new URLSearchParams();
  if (p.adresse) q.set("adresse", p.adresse);
  if (p.lat != null && p.lon != null) { q.set("lat", Number(p.lat).toFixed(6)); q.set("lon", Number(p.lon).toFixed(6)); }
  if (p.insee) q.set("insee", p.insee);
  q.set("type", p.type === "M" ? "M" : "A");
  if (p.surf) q.set("surf", String(p.surf));
  if (p.pieces) q.set("pieces", String(p.pieces));
  q.set("R", String(p.R || 300));
  if (p.excl && p.excl.length) q.set("excl", p.excl.join(","));
  if (p.etiq && /^[A-G]$/.test(p.etiq)) q.set("etiq", p.etiq);
  if (p.prix) q.set("prix", String(p.prix));
  if (p.adj === false) q.set("adj", "0");
  if (p.vv === "r" || p.vv === "c") q.set("vv", p.vv);
  return "#/estimer?" + q.toString();
}
const estDepartement = insee => { const s = String(insee || ""); return s.startsWith("97") ? s.slice(0, 3) : s.slice(0, 2); };

// ---- Pondération d'un comparable ----
// poids = fD × fS × fT × fP, chaque facteur borné dans [0 ; 1] :
//  fD (distance)  = 1 / (1 + (d / (R/2))²), plancher 0,05 ; vaut 0,5 à R/2 et 0,2 à R (R = rayon choisi, 300 m par défaut) ;
//  fS (surface)   = 1 − (e / 0,5)², e = |S − S_cible| / S_cible ; vaut 0,75 à ±25 %, et 0 à ±50 % ou au-delà (vente exclue) ;
//  fT (ancienneté)= 0,5^(mois / 24), borné à [0,15 ; 1] : demi-vie de 2 ans, date inconnue ou invalide = 0,5 ;
//  fP (pièces)    = max(0,25 ; 1 − 0,25 × |écart de pièces|) ; pièces inconnues (vente ou cible) : 1 (neutre).
// vente : { dist (m), surface (m²), date ("AAAA-MM-JJ"), pieces } ; cible : { surf, pieces, R } ; aujourdHui : Date, nombre ou texte.
function estPoids(vente, cible, aujourdHui) {
  const { surf, pieces = null, R = 300 } = cible || {};
  if (!vente || !(vente.surface > 0) || !(surf > 0)) return 0;
  const e = Math.abs(vente.surface - surf) / surf;
  if (e >= 0.5) return 0;
  const fS = Math.min(1, Math.max(0, 1 - (e / 0.5) ** 2));
  const d = Math.max(0, Number(vente.dist) || 0), rr = R > 0 ? R : 300;
  const fD = Math.min(1, Math.max(0.05, 1 / (1 + (d / (rr / 2)) ** 2)));
  const t = new Date(vente.date).getTime(), now = new Date(aujourdHui ?? Date.now()).getTime();
  const mois = (now - t) / (30.44 * 864e5);
  const fT = Number.isFinite(mois) ? Math.min(1, Math.max(0.15, mois <= 0 ? 1 : 0.5 ** (mois / 24))) : 0.5;
  const pv = Number(vente.pieces), pc = Number(pieces);
  const fP = pv > 0 && pc > 0 ? Math.max(0.25, 1 - 0.25 * Math.abs(pv - pc)) : 1;
  return fS * fD * fT * fP;
}

// ---- Quantile pondéré ----
// Valeurs triées ; chaque valeur est placée au centre de sa part de poids : c_i = (Σ_{j<i} w_j + w_i / 2) / Σw ;
// le quantile q est interpolé linéairement entre les deux valeurs dont les c encadrent q (borné aux extrêmes).
// Poids nuls, négatifs ou non finis ignorés ; aucun poids utile → null ; un seul élément → cet élément.
function estQuantilePondere(valeurs, poids, q) {
  const it = [];
  for (let i = 0; i < valeurs.length; i++) {
    const v = valeurs[i], w = poids[i];
    if (Number.isFinite(v) && Number.isFinite(w) && w > 0) it.push([v, w]);
  }
  if (!it.length) return null;
  if (it.length === 1) return it[0][0];
  it.sort((a, b) => a[0] - b[0]);
  const W = it.reduce((s, x) => s + x[1], 0);
  const qq = Math.min(1, Math.max(0, q));
  let cum = 0, prevC = null, prevV = null;
  for (const [v, w] of it) {
    const c = (cum + w / 2) / W;
    if (qq <= c) return prevC == null ? v : prevV + (v - prevV) * (c === prevC ? 0 : (qq - prevC) / (c - prevC));
    prevC = c; prevV = v; cum += w;
  }
  return prevV;
}

// ---- Estimation ----
// comparables : [{ poids, m2 (prix/m² à la date), m2Now (prix/m² actualisé ou null) }], surf : surface du bien.
// Prix/m² retenu = m2Now, à défaut m2 (compté dans nSansIndice). Médiane et fourchette 25–75 % pondérées.
// Nombre effectif = (Σw)² / Σw² (= n si tous les poids sont égaux).
function estCalcul(comparables, surf) {
  const lignes = (comparables || []).filter(c => c && c.poids > 0 && Number.isFinite(c.m2Now ?? c.m2));
  const vals = lignes.map(c => c.m2Now ?? c.m2), w = lignes.map(c => c.poids);
  const n = lignes.length;
  const somme = w.reduce((s, x) => s + x, 0), carres = w.reduce((s, x) => s + x * x, 0);
  const nEff = n ? somme * somme / carres : 0;
  const nSansIndice = lignes.filter(c => !Number.isFinite(c.m2Now)).length;
  const m2Med = estQuantilePondere(vals, w, 0.5), m2Bas = estQuantilePondere(vals, w, 0.25), m2Haut = estQuantilePondere(vals, w, 0.75);
  const avertissements = [];
  if (!n) avertissements.push("Aucun comparable retenu : estimation impossible. Élargissez le rayon ou recochez des ventes.");
  else {
    if (n < 5) avertissements.push(`Seulement ${n} comparable${n > 1 ? "s" : ""} retenu${n > 1 ? "s" : ""} (moins de 5) : estimation peu fiable. Élargissez le rayon.`);
    if (nEff < 3) avertissements.push(`Nombre effectif de comparables faible (${nEff.toLocaleString("fr-FR", { maximumFractionDigits: 1 })}) : quelques ventes dominent le résultat.`);
    if (nSansIndice) avertissements.push(nSansIndice === n
      ? "Indice INSEE indisponible : prix au m² non actualisés (valeurs à la date de chaque vente)."
      : `${nSansIndice} vente${nSansIndice > 1 ? "s" : ""} sans actualisation (trimestre hors de l'indice) : prix à la date de la vente.`);
  }
  const k = surf > 0 && m2Med != null ? surf : null;
  return { n, nEff, nSansIndice, m2Med, m2Bas, m2Haut,
    valeur: k ? m2Med * k : null, bas: k ? m2Bas * k : null, haut: k ? m2Haut * k : null, avertissements };
}

// ---- Moteur unique d'estimation (vue Estimer ET onglet Marché de la fiche) ----
// ventes : ventes du rayon, du type du bien, préparées par prepSales sans déduction des dépendances (m2, m2Now), avec dist (m),
// surface, date, pieces, id ; cible : { surf, pieces, R } ; opts.excl : Set ou tableau d'id écartés à la main ; opts.aujourdHui.
// → { comps (ventes de poids > 0, par poids décroissant puis date récente), calc (estCalcul des ventes non écartées) }.
function estMoteur(ventes, cible, opts = {}) {
  const excl = opts.excl instanceof Set ? opts.excl : new Set(opts.excl || []);
  const now = opts.aujourdHui ?? new Date();
  const comps = (ventes || []).filter(Boolean).map(s => ({ ...s, poids: estPoids(s, cible, now) })).filter(s => s.poids > 0)
    .sort((a, b) => (b.poids - a.poids) || String(b.date || "").localeCompare(String(a.date || "")));
  return { comps, calc: estCalcul(comps.filter(s => !excl.has(s.id)), cible && cible.surf) };
}

// ---- Ajustement selon l'étiquette DPE (valeur verte) ----
// Aucun coefficient forfaitaire : tout vient de la valeur verte constatée (ventes rapprochées de leur DPE), soit dans le rayon
// (js/valeurverte.js), soit dans les agrégats de la commune (data/communes/…, scripts/communes/agregats.js).
//  - Ratio appliqué = médiane du groupe d'étiquettes du bien / médiane de TOUTES les ventes rattachées de la même source (groupe
//    « tous »). L'estimation de base mélange en effet toutes les étiquettes : la rapporter à la seule médiane D–E compterait deux fois
//    la décote dans un secteur riche en F–G (biais d'environ −3 % pour une répartition A–C / D–E / F–G de 10 / 50 / 40 %).
//    Les étiquettes D–E reçoivent donc aussi un ratio (médiane D–E / médiane de toutes), s'il est significatif.
//  - Décision (inchangée) : groupe du bien comparé au groupe D–E, référence de l'onglet Marché, de la vue Commune et des passoires.
//    Pas d'ajustement (avec un message) si : moins de EST_VV_MIN ventes dans l'un des groupes (seuil VV_MIN_N de js/valeurverte.js) ;
//    signe incohérent (pas de décote si F–G ≥ D–E, règle des passoires ; pas de prime si A–C ≤ D–E) ; écart non significatif
//    (|médiane groupe − médiane D–E| < 1,96 × erreur type ; erreur type d'une médiane ≈ 1,2533 × σ / √n, σ ≈ (p75 − p25) / 1,349,
//    approximation normale, seuil de 95 %) ; prix non actualisés (`actualise: false`) ; médiane « tous » absente (fichier de commune
//    antérieur à ce champ : à régénérer).
//  - Incertitude : erreur type relative du ratio (méthode delta) s = √((e_g / m_g)² + (e_t / m_t)²) × √((1 − p) / (1 + p)), où
//    p = n_g / n_tous : le groupe fait partie de l'ensemble, les deux médianes sont corrélées (sans ce facteur, l'erreur serait
//    surestimée de √((1 + p) / (1 − p))). Même correction pour la décision D–E contre l'ensemble. La décision A–C ou F–G contre D–E
//    (groupes disjoints) garde √(e_g² + e_D²). La demi-largeur ajustée combine en quadrature celle de la base et celle du ratio :
//    √(h² + (1,96 × s × centre)²).
//  - Limite : le ratio est mesuré sur la composition A–C / D–E / F–G de la source (rayon ou commune) ; si les comparables de
//    l'estimation ont une autre composition (quartier plus ou moins riche en passoires que la commune), l'ajustement est approché.
//  - L'étiquette du bien est l'étiquette actuelle (après le recalcul ADEME de 2026) ; les groupes utilisent l'étiquette en vigueur à la
//    date de chaque vente.
const EST_VV_MIN = typeof VV_MIN_N !== "undefined" ? VV_MIN_N : 20;
const EST_GROUPES = { AC: "A–C", DE: "D–E", FG: "F–G" };
const EST_Z95 = 1.96;
const EST_NOTE_ETIQ = "L'étiquette du bien est l'étiquette actuelle (après le recalcul 2026) ; les groupes de ventes sont classés selon l'étiquette en vigueur à la date de la vente.";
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
// Valeur verte d'une commune (valeurVerte.<A|M>) → { AC, DE, FG, tous (null si absent du fichier), actualise } ou null.
function estGroupesCommune(data, type) {
  const vv = data && data.valeurVerte && data.valeurVerte[type === "M" ? "M" : "A"];
  return vv && vv.groupes ? estGroupesDe(vv.groupes, x => x.medNow ?? x.med, vv.actualise) : null;
}
// Résultat de valeurVerte (js/valeurverte.js, ventes du rayon) → même forme, ou null.
function estGroupesRayon(vv) {
  return vv && vv.groupes ? estGroupesDe(vv.groupes, x => x.med, vv.actualise) : null;
}
const estPct = v => Math.abs(v) < 0.05 ? "0 %" : (v >= 0 ? "+" : "−") + Math.abs(v).toLocaleString("fr-FR", { maximumFractionDigits: 1 }) + " %";
// Facteur de corrélation d'un groupe inclus dans l'ensemble : √((1 − p) / (1 + p)), p = n_groupe / n_ensemble (borné à [0 ; 1]).
const estFacteurInclus = (nG, nT) => { const p = nT > 0 ? Math.min(1, Math.max(0, nG / nT)) : 0; return Math.sqrt((1 - p) / (1 + p)); };
// Erreur type d'une médiane : { se } ; { manque } sans quartiles ; { nulle } si p75 = p25 (dispersion nulle : non vérifiable).
function estErreurType(x) {
  if (!x || !Number.isFinite(x.p25) || !Number.isFinite(x.p75) || !(x.n > 0)) return { manque: true };
  const iqr = x.p75 - x.p25;
  if (!(iqr > 0)) return { nulle: true };
  return { se: 1.2533 * (iqr / 1.349) / Math.sqrt(x.n) };
}
// etiq : lettre A–G ; groupes : estGroupesCommune / estGroupesRayon ; source : libellé ; code : "r" (rayon) | "c" (commune).
// → { statut: "ok" | "reference" | "absent", etiq, groupe, ratio, pct, seRel, nG, nRef, nTous, medG, medRef, medTous, z, contraire,
//     source, code, message }. ratio : multiplicateur (null hors « ok ») ; pct = (ratio − 1) × 100 ; contraire : écart significatif de
//     signe opposé (preuve locale d'absence de décote / prime).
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
// Source de l'ajustement. Le rayon (plus local) est retenu seulement s'il est probant : ajustement significatif, ou écart significatif
// de signe contraire (preuve locale d'absence de décote / prime). Sinon, la commune (échantillon plus grand) ; un rayon peu fourni ou
// non significatif n'écrase donc pas une commune significative. rayon / commune : { groupes, source } ou null.
// → résultat d'estAjustementDpe + motif (phrase indiquant la source retenue et pourquoi).
function estChoisirAjustement(etiq, rayon, commune) {
  const g = estGroupeEtiq(etiq);
  if (!g) return { ...estAjustementDpe(etiq, null), motif: "" };
  const aR = rayon && rayon.groupes ? estAjustementDpe(etiq, rayon.groupes, rayon.source, "r") : null;
  const aC = commune && commune.groupes ? estAjustementDpe(etiq, commune.groupes, commune.source, "c") : null;
  const pourquoiR = a => a.nG != null && !(a.nG >= EST_VV_MIN && a.nRef >= EST_VV_MIN) ? "échantillon insuffisant"
    : a.z != null && a.z < EST_Z95 ? "écart non significatif" : "écart non exploitable";
  if (aR && (aR.statut === "ok" || aR.contraire))
    return { ...aR, motif: `Source : ventes du rayon (écart significatif${aR.contraire ? " de sens contraire" : ""}).` };
  if (aC && (aC.statut === "ok" || !aR))
    return { ...aC, rayonInsuffisant: !!aR, motif: `Source : agrégats de la commune${aR ? ` (rayon : ${pourquoiR(aR)})` : ""}.` };
  if (aR) return { ...aR, motif: `Source : ventes du rayon.${aC ? ` Commune : ${aC.message}` : ""}` };
  return { ...estAjustementDpe(etiq, null), motif: "" };
}
// Estimation ajustée { valeur, bas, haut, m2Med, m2Bas, m2Haut } : centre = base × ratio ; chaque demi-largeur = √(h² + (1,96 s c)²),
// h = demi-largeur de la base × ratio, s = erreur type relative du ratio, c = centre (bas ≤ centre ≤ haut garanti, bas ≥ 0) ;
// null si l'ajustement n'est pas « ok ».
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

// Arrondi au millier (lien vers Investir).
const estArrondiMille = v => Number.isFinite(v) ? Math.round(v / 1000) * 1000 : null;

// Lien vers l'onglet Investir.
function estLienInvestir(p, valeur) {
  const q = new URLSearchParams();
  if (p.insee) q.set("insee", p.insee);
  if (p.adresse) q.set("adresse", p.adresse);
  q.set("type", p.type === "M" ? "M" : "A");
  if (p.surf) q.set("surf", String(p.surf));
  if (p.pieces) q.set("pieces", String(p.pieces));
  const prix = estArrondiMille(valeur);
  if (prix) q.set("prix", String(prix));
  return "#/investir?" + q.toString();
}

const estEsc = s => String(s ?? "").replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const estNum = v => v == null ? "–" : Math.round(v).toLocaleString("fr-FR");

// En-tête d'impression de l'avis de valeur : logo, nom, coordonnées (profil d'agence), date et bien estimé.
function estEnTeteHtml(profil, dateStr, p) {
  const pr = profil && typeof profil === "object" ? profil : {};
  const logo = typeof pr.logo === "string" && /^data:image\/(png|jpeg|gif|webp|svg\+xml);base64,[A-Za-z0-9+/=]+$/.test(pr.logo) ? pr.logo : "";
  const coord = [pr.nom && `<b>${estEsc(pr.nom)}</b>`, pr.tel && estEsc(pr.tel), pr.email && estEsc(pr.email)].filter(Boolean).join(" · ");
  return `<div class="ph-top">${logo ? `<img class="ph-logo" src="${estEsc(logo)}" alt="Logo">` : ""}<div class="ph-id">${coord}</div></div>
    <h2 class="estprinttitle">Avis de valeur</h2>
    <dl class="kv estcarac">
      <dt>Date</dt><dd>${estEsc(dateStr)}</dd>
      <dt>Adresse</dt><dd>${estEsc(p.adresse || "–")}</dd>
      <dt>Bien</dt><dd>${p.type === "M" ? "Maison" : "Appartement"}${p.surf ? `, ${estEsc(String(p.surf))} m²` : ""}${p.pieces ? `, ${estEsc(String(p.pieces))} pièces` : ""}</dd>
      <dt>Rayon de recherche</dt><dd>${estEsc(String(p.R))} m</dd>
    </dl>`;
}

// ---------------------------------------------------------------------------
// Partie navigateur
// ---------------------------------------------------------------------------
const EstS = { token: 0, sugToken: 0, p: null, sel: null, data: null, comps: [], shown: [], excl: new Set(), map: null, layer: null, calc: null,
  sugg: [], active: -1, timer: null, opened: [], titleBefore: null, adjRes: null, adjTok: 0, adjKey: null };

const estProfil = () => {
  try { const raw = JSON.parse(localStorage.getItem("dpef:v1:profil")); return typeof expCleanProfil === "function" ? expCleanProfil(raw) : raw; }
  catch { return {}; }
};

function estSkeleton() {
  const host = document.getElementById("estView");
  if (!host || host.dataset.ready) return;
  host.dataset.ready = "1";
  host.innerHTML = `<h2 id="estTitle" tabindex="-1">Estimer un bien</h2>
    <p class="hint estnp">Estimation d'un bien sans DPE, à partir des ventes DVF voisines (5 dernières années), pondérées puis actualisées avec l'indice INSEE-Notaires.</p>
    <form id="estForm" class="estform estnp" novalidate>
      <div class="estcombo">
        <label for="estAdr">Adresse du bien</label>
        <input id="estAdr" type="text" role="combobox" aria-autocomplete="list" aria-expanded="false" aria-controls="estList" autocomplete="off" required placeholder="12 rue de la République, Lyon">
        <ul id="estList" role="listbox" aria-label="Suggestions d'adresse" hidden></ul>
        <div id="estSugStatus" class="sr" role="status"></div>
      </div>
      <div class="estgrid">
        <div><label for="estType">Type de bien</label><select id="estType"><option value="A">Appartement</option><option value="M">Maison</option></select></div>
        <div><label for="estSurf">Surface habitable (m²)</label><input id="estSurf" type="text" inputmode="decimal" required></div>
        <div><label for="estPieces">Pièces (facultatif)</label><input id="estPieces" type="text" inputmode="numeric"></div>
        <div><label for="estR">Rayon de recherche</label><select id="estR">${EST_RAYONS.map(r => `<option value="${r}">${r} m</option>`).join("")}</select></div>
        <div><label for="estEtiq">Étiquette DPE (facultatif)</label><select id="estEtiq"><option value="">Inconnue</option>${"ABCDEFG".split("").map(l => `<option value="${l}">${l}</option>`).join("")}</select></div>
        <div class="estprixf"><label for="estPrix">Prix de l'annonce (facultatif)</label><input id="estPrix" type="text" inputmode="decimal" autocomplete="off" placeholder="ex. 245 000 €" aria-describedby="estPrixAide"></div>
      </div>
      <p class="hint" id="estPrixAide">Le prix sert seulement au verdict d'annonce ; il reste dans votre navigateur (il figure toutefois dans l'adresse de la page si vous la partagez).</p>
      <p class="estbtns"><button type="submit" id="estGo">Estimer</button></p>
    </form>
    <div id="estMsg" class="estnp" role="status"></div>
    <div id="estOut" hidden>
      <div id="estPrintHead" class="estprint"></div>
      <div id="estSummary" role="status" aria-live="polite"></div>
      <div id="estAdj" class="vdadj"></div>
      <section id="estVerdict" class="vdcard estnp" aria-labelledby="estVdTitle"><h3 id="estVdTitle">Verdict d'annonce</h3><div id="estVdRes" aria-live="polite"></div></section>
      <div id="estMap" class="estnp" role="region" aria-label="Carte des ventes comparables"></div>
      <h3>Comparables</h3>
      <p class="hint estnp">Décochez une vente pour l'écarter : l'estimation se recalcule aussitôt. Les ${EST_MAX_COMPARABLES} ventes de plus fort poids sont listées ; les autres ventes pondérées comptent dans le calcul.</p>
      <div class="estctl estnp"><button type="button" class="sec" id="estAll">Tout recocher</button></div>
      <div class="tbl"><table id="estTable"><caption class="sr">Ventes comparables, à cocher pour les retenir dans l'estimation</caption>
        <thead><tr><th class="estcol-chk"><span class="sr">Retenir</span></th><th>Date</th><th>Adresse</th><th class="num">Surface</th><th class="num">Pièces</th><th class="num">Prix</th>
        <th class="num">€/m² à la date</th><th class="num">€/m² actualisé</th><th class="num">Distance</th><th>Poids</th></tr></thead><tbody></tbody></table></div>
      <p class="estbtns estnp"><button type="button" id="estPrint">Imprimer l'avis de valeur</button>
        <button type="button" class="sec" id="estCsv">Exporter les comparables (CSV)</button>
        <a class="btnlink" id="estInvest" href="#/investir">Analyser comme investissement</a></p>
      <details class="method" id="estMethod"><summary>Méthode et limites</summary>
        <p><b>Données</b> : ventes de logements publiées dans DVF (DGFiP, 5 dernières années), une seule vente de logement par mutation, dans le rayon choisi et du même type que le bien. Alsace-Moselle (57, 67, 68) et Mayotte (976) ne figurent pas dans DVF.</p>
        <p><b>Pondération</b> : chaque vente reçoit un poids égal au produit de quatre facteurs entre 0 et 1 : la distance (0,5 à la moitié du rayon, 0,2 au bord), l'écart de surface (nul au-delà de ±50 %), l'ancienneté (demi-vie de 2 ans) et l'écart de nombre de pièces (neutre si inconnu).</p>
        <p><b>Actualisation</b> : le prix au m² de chaque vente est ramené au dernier trimestre publié avec l'indice INSEE-Notaires de la zone (agglomération, département ou région selon la disponibilité).</p>
        <p><b>Estimation</b> : médiane pondérée des prix au m² actualisés × surface ; fourchette = quantiles pondérés 25 % et 75 %. Le nombre effectif est (Σ poids)² / Σ poids² : il mesure sur combien de ventes l'estimation repose réellement.</p>
        <p><b>Étiquette DPE</b> : l'estimation de base mélange toutes les étiquettes. Si l'étiquette du bien est connue, un ajustement est proposé séparément : rapport entre la médiane des ventes de son groupe (A–C, D–E ou F–G) et celle de l'ensemble des ventes rattachées à un DPE, mesuré sur les ventes du rayon quand l'écart y est significatif, sinon sur les agrégats de la commune. Il n'est appliqué que si chaque groupe compte au moins ${EST_VV_MIN} ventes, si l'écart avec les ventes D–E est statistiquement significatif (95 %) et de signe cohérent (décote pour F–G, prime pour A–C), et si les prix sont actualisés ; aucun coefficient forfaitaire n'est utilisé. La fourchette ajustée combine celle de l'estimation et l'incertitude de ce rapport (1,96 erreur type, en quadrature). Le rapport est mesuré sur la composition des étiquettes de la source : si les comparables ont une autre composition (quartier plus ou moins riche en passoires que la commune), l'ajustement est approché. ${EST_NOTE_ETIQ}</p>
        <p><b>Limites</b> : l'indice reflète une tendance de zone, pas le quartier. L'état du bien, l'étage, l'exposition, l'extérieur, les travaux et les dépendances ne sont pas pris en compte. Ce n'est <u>pas une expertise</u>.</p>
      </details>
      <p class="estmention"><b>Avis de valeur indicatif fondé sur les ventes DVF ; ce n'est pas une expertise.</b></p>
    </div>`;
  const $e = id => document.getElementById(id);
  $e("estForm").addEventListener("submit", estSubmit);
  $e("estAdr").addEventListener("input", estOnInput);
  $e("estAdr").addEventListener("keydown", estOnKey);
  $e("estAdr").addEventListener("blur", () => setTimeout(estCloseList, 150));
  $e("estList").addEventListener("mousedown", e => { // mousedown : avant la perte de focus du champ
    const li = e.target.closest("li[data-i]");
    if (li) { e.preventDefault(); estPick(Number(li.dataset.i)); }
  });
  $e("estAll").addEventListener("click", () => { EstS.excl.clear(); document.querySelectorAll("#estTable .estchk").forEach(c => { c.checked = true; }); estRefresh(); });
  $e("estTable").addEventListener("change", e => {
    const c = e.target.closest(".estchk");
    if (!c) return;
    if (c.checked) EstS.excl.delete(c.dataset.id); else EstS.excl.add(c.dataset.id);
    estRefresh();
  });
  $e("estPrix").addEventListener("input", estOnPrix);
  $e("estPrix").addEventListener("blur", estOnPrixBlur);
  $e("estEtiq").addEventListener("change", estOnEtiq);
  $e("estAdj").addEventListener("change", e => {
    if (e.target.id !== "estAdjChk" || !EstS.p) return;
    EstS.p.adj = e.target.checked;
    estRefresh();
  });
  $e("estAdj").addEventListener("click", e => { if (e.target.closest(".vdrayon") && EstS.p && EstS.data) estChargerAdj(EstS.p, EstS.data, true); });
  $e("estPrint").addEventListener("click", () => window.print());
  $e("estCsv").addEventListener("click", estCsv);
  window.addEventListener("beforeprint", estBeforePrint);
  window.addEventListener("afterprint", estAfterPrint);
}

// ---- Combobox adresse (géocodeur IGN) ----
const estActive = () => document.body.dataset.view === "estimer" && location.hash.startsWith("#/estimer");
// Réponse périmée (nouvelle requête) ou vue quittée pendant le chargement : on invalide le jeton et on ne rend rien.
const estStale = t => { if (t !== EstS.token) return true; if (!estActive()) { ++EstS.token; return true; } return false; };
const estSetMsg = (html, alert) => { const m = document.getElementById("estMsg"); if (m) { m.setAttribute("role", alert ? "alert" : "status"); m.innerHTML = html; } };
function estCloseList() {
  const l = document.getElementById("estList"), i = document.getElementById("estAdr");
  if (!l) return;
  l.hidden = true; l.innerHTML = ""; EstS.sugg = []; EstS.active = -1;
  i.setAttribute("aria-expanded", "false"); i.removeAttribute("aria-activedescendant");
}
function estOnInput() {
  EstS.sel = null; // le texte a changé : coordonnées à redéterminer
  clearTimeout(EstS.timer);
  const q = document.getElementById("estAdr").value.trim();
  if (q.length < 3) { ++EstS.sugToken; estCloseList(); return; }
  EstS.timer = setTimeout(async () => {
    const tk = ++EstS.sugToken;
    try {
      const f = await estGeocode(q, 6);
      if (tk !== EstS.sugToken || document.activeElement !== document.getElementById("estAdr")) return; // pas de réouverture après perte du focus
      estShowList(f);
    } catch { if (tk === EstS.sugToken) estCloseList(); }
  }, 250);
}
async function estGeocode(q, limit) {
  const res = await fetch(`${EST_GEOCODE}?q=${encodeURIComponent(q)}&limit=${limit}&autocomplete=${limit > 1 ? 1 : 0}&index=address`);
  if (!res.ok) throw new Error(`géocodeur HTTP ${res.status}`);
  return ((await res.json()).features || []).map(f => ({ adresse: f.properties.label, insee: f.properties.citycode,
    ctx: [f.properties.postcode, f.properties.context].filter(Boolean).join(" · "), lat: f.geometry.coordinates[1], lon: f.geometry.coordinates[0] }))
    .filter(s => s.adresse && s.insee && Number.isFinite(s.lat) && Number.isFinite(s.lon));
}
function estShowList(items) {
  const l = document.getElementById("estList"), i = document.getElementById("estAdr");
  EstS.sugg = items; EstS.active = -1;
  l.innerHTML = items.map((s, k) => `<li role="option" id="estOpt${k}" data-i="${k}" aria-selected="false">${estEsc(s.adresse)}</li>`).join("");
  l.hidden = !items.length;
  i.setAttribute("aria-expanded", items.length ? "true" : "false"); i.removeAttribute("aria-activedescendant");
  document.getElementById("estSugStatus").textContent = items.length ? `${items.length} suggestion${items.length > 1 ? "s" : ""}, flèches pour choisir` : "Aucune suggestion";
}
function estSetActive(k) {
  const opts = [...document.querySelectorAll("#estList li")], i = document.getElementById("estAdr");
  if (!opts.length) return;
  EstS.active = (k + opts.length) % opts.length;
  opts.forEach((o, j) => o.setAttribute("aria-selected", j === EstS.active ? "true" : "false"));
  i.setAttribute("aria-activedescendant", opts[EstS.active].id);
  opts[EstS.active].scrollIntoView({ block: "nearest" });
}
function estOnKey(e) {
  const open = !document.getElementById("estList").hidden;
  if (e.key === "ArrowDown") { e.preventDefault(); if (open) estSetActive(EstS.active + 1); else estOnInput(); }
  else if (e.key === "ArrowUp" && open) { e.preventDefault(); estSetActive(EstS.active - 1); }
  else if (e.key === "Enter" && open && EstS.active >= 0) { e.preventDefault(); estPick(EstS.active); }
  else if (e.key === "Escape" && open) { e.preventDefault(); estCloseList(); }
}
function estPick(k) {
  const s = EstS.sugg[k];
  if (!s) return;
  EstS.sel = { adresse: s.adresse, insee: s.insee, lat: s.lat, lon: s.lon };
  document.getElementById("estAdr").value = s.adresse;
  formErreurChamp("estAdr", null);
  estCloseList();
  document.getElementById("estSurf").focus();
}

// ---- Formulaire ----
function estFill(p) {
  document.getElementById("estAdr").value = p.adresse;
  EstS.sel = p.lat != null && p.insee ? { adresse: p.adresse, insee: p.insee, lat: p.lat, lon: p.lon } : null;
  document.getElementById("estType").value = p.type;
  document.getElementById("estSurf").value = p.surf ?? "";
  document.getElementById("estPieces").value = p.pieces ?? "";
  document.getElementById("estR").value = String(p.R);
  document.getElementById("estEtiq").value = p.etiq || "";
  const pr = document.getElementById("estPrix");
  if (estLirePrix(pr.value) !== p.prix || (!p.prix && pr.value)) pr.value = p.prix ? p.prix.toLocaleString("fr-FR") + " €" : ""; // saisie équivalente conservée
  pr.removeAttribute("aria-invalid");
}
// Prix et étiquette modifiés après une estimation : verdict et ajustement mis à jour sans recharger les ventes.
function estOnPrix() {
  // aria-invalid : posé seulement à la sortie du champ (estOnPrixBlur) ; l'effacement à la correction relève de js/formulaires.js.
  if (!EstS.p || !EstS.data) return;
  clearTimeout(EstS.prixTimer); // frappe en cours : un seul recalcul (carte, hash) après une courte pause
  EstS.prixTimer = setTimeout(() => {
    if (!EstS.p || !EstS.data || !estActive()) return;
    EstS.p.prix = estLirePrix(document.getElementById("estPrix").value);
    estRefresh();
  }, 300);
}
function estOnPrixBlur() {
  const champ = document.getElementById("estPrix"), v = champ.value.trim();
  if (v && estLirePrix(v) == null) champ.setAttribute("aria-invalid", "true");
  else if (champ.getAttribute("aria-invalid") === "true" && !champ.getAttribute("aria-describedby")?.includes("err")) champ.removeAttribute("aria-invalid");
}
function estOnEtiq() {
  if (!EstS.p || !EstS.data) return;
  EstS.p.etiq = document.getElementById("estEtiq").value;
  estChargerAdj(EstS.p, EstS.data, false);
  estRefresh();
}
// Erreurs de saisie du formulaire : [{ champ (id), message }], dans l'ordre de l'écran. v : { adresse, surf, pieces, prix } (textes saisis).
function estErreurs(v) {
  const out = [], adr = String(v.adresse ?? "").trim(), surfTxt = String(v.surf ?? "").trim(), pcs = String(v.pieces ?? "").trim(), prixTxt = String(v.prix ?? "").trim();
  if (adr.length < 3) out.push({ champ: "estAdr", message: "Saisissez l'adresse du bien." });
  const surf = Number(surfTxt.replace(",", "."));
  if (!surfTxt) out.push({ champ: "estSurf", message: "Saisissez la surface habitable (de 9 à 5 000 m²)." });
  else if (!(surf >= 9 && surf <= 5000)) out.push({ champ: "estSurf", message: "Saisissez une surface habitable valide (de 9 à 5 000 m²)." });
  const pieces = pcs === "" ? null : Number(pcs);
  if (pieces != null && !(Number.isInteger(pieces) && pieces >= 1 && pieces <= 20)) out.push({ champ: "estPieces", message: "Nombre de pièces invalide (entier de 1 à 20, ou vide)." });
  if (prixTxt && estLirePrix(prixTxt) == null) out.push({ champ: "estPrix", message: "Prix de l'annonce illisible ou hors de 1 000 à 100 000 000 € (exemples : 245 000, 245 k€, 1,2 M€) ; laissez le champ vide si inconnu." });
  return out;
}
async function estSubmit(e) {
  e.preventDefault();
  const form = document.getElementById("estForm");
  formEffacerErreurs(form);
  const txt = document.getElementById("estAdr").value.trim();
  const errs = estErreurs({ adresse: txt, surf: document.getElementById("estSurf").value, pieces: document.getElementById("estPieces").value, prix: document.getElementById("estPrix").value });
  if (errs.length) { formErreurs(form, errs, { resume: "estMsg" }); return; }
  const surf = Number(document.getElementById("estSurf").value.trim().replace(",", "."));
  const pcs = document.getElementById("estPieces").value.trim();
  const pieces = pcs === "" ? null : Number(pcs);
  const prixTxt = document.getElementById("estPrix").value.trim(), prix = prixTxt ? estLirePrix(prixTxt) : null;
  let sel = EstS.sel;
  if (!sel) { // adresse tapée sans choisir de suggestion : on retient la meilleure
    estSetMsg("Recherche de l'adresse…");
    try { sel = (await estGeocode(txt, 1))[0]; }
    catch (err) { estSetMsg(`Adresse introuvable pour l'instant (${estEsc(err.message)}). <span id="estRetryHost"></span>`, true); retryButton(document.getElementById("estRetryHost"), () => document.getElementById("estForm").requestSubmit()); return; }
    if (!sel) { formErreurs(form, [{ champ: "estAdr", message: "Adresse introuvable : précisez le numéro, la rue et la commune." }], { resume: "estMsg" }); return; }
    EstS.sel = sel; document.getElementById("estAdr").value = sel.adresse;
  }
  const same = EstS.p && Math.abs(EstS.p.lat - sel.lat) < 1e-6 && Math.abs(EstS.p.lon - sel.lon) < 1e-6;
  const p = { adresse: sel.adresse, lat: sel.lat, lon: sel.lon, insee: sel.insee, type: document.getElementById("estType").value,
    surf, pieces, R: Number(document.getElementById("estR").value), excl: same ? [...EstS.excl] : [],
    etiq: document.getElementById("estEtiq").value, prix, adj: EstS.p ? EstS.p.adj !== false : true,
    vv: EstS.p && same ? EstS.p.vv || "" : "" }; // même bien : source de la valeur verte conservée dans le hash
  const h = estBuildHash(p);
  if (location.hash === h) estRun(p); else location.hash = h;
}

// ---- Chargement ----
// Région/département d'une commune (indice INSEE le plus local) : { codeRegion, codeDepartement }.
async function estRegion(insee) {
  const res = await fetch(`${EST_GEO}/${encodeURIComponent(insee)}?fields=codeRegion,codeDepartement`);
  if (!res.ok) throw new Error(`geo.api HTTP ${res.status}`);
  return res.json();
}
function estChoisirIndice(region, p) {
  const t = p.type;
  // Région inconnue (geo.api indisponible) : indice déduit du seul code INSEE (agglomération, département), comme l'onglet Marché.
  if (!region) return { ...pickIndex({ code_insee_ban: p.insee }, t), national: false, approx: true };
  return { ...pickIndex({ code_insee_ban: p.insee, code_departement_ban: region.codeDepartement, code_region_ban: region.codeRegion }, t), national: false };
}

async function estRun(p) {
  const token = ++EstS.token;
  const out = document.getElementById("estOut");
  EstS.p = p; EstS.excl = new Set(p.excl);
  if (p.lat == null || !p.insee) { out.hidden = true; estSetMsg("Renseignez l'adresse (choisissez une suggestion) et la surface, puis cliquez sur « Estimer »."); return; }
  const dep = estDepartement(p.insee);
  if (EST_HORS_DVF.includes(dep)) {
    out.hidden = true;
    estSetMsg(`Les ventes DVF ne couvrent pas ${dep === "976" ? "Mayotte" : "l'Alsace-Moselle (droit local : Bas-Rhin, Haut-Rhin, Moselle)"} : estimation impossible à partir de cette base.`, true);
    return;
  }
  const key = [p.lat.toFixed(5), p.lon.toFixed(5), p.R, p.type, p.insee].join("|");
  let data = EstS.data && EstS.data.key === key ? EstS.data : null;
  if (!data) {
    out.hidden = true;
    estSetMsg(`Recherche des ventes DVF dans un rayon de ${p.R} m…`);
    const ll = [p.lat, p.lon], typeLabel = p.type === "M" ? "Maison" : "Appartement";
    let sections, ind;
    try {
      const indP = estRegion(p.insee).then(r => ({ r, e: null }), e => ({ r: null, e })).then(async ({ r, e }) => {
        const idx = estChoisirIndice(r, p);
        let index = null, idxErr = null;
        try { index = await loadIndex(idx.idbank); } catch (err) { idxErr = err; }
        return { idx, index, idxErr, regErr: e };
      });
      [sections, ind] = await Promise.all([sectionsAround(ll, p.R), indP]);
    } catch (err) {
      if (!estStale(token)) { estSetMsg(`Impossible de charger le cadastre (${estEsc(err.message)}). <span id="estRetryHost"></span>`, true); retryButton(document.getElementById("estRetryHost"), () => estRun(p)); }
      return;
    }
    if (estStale(token)) return;
    const settled = await Promise.allSettled(sections.slice(0, MAX_SECTIONS).map(loadSection));
    if (estStale(token)) return;
    const failed = settled.filter(x => x.status === "rejected");
    if (settled.length && failed.length === settled.length) {
      estSetMsg(`Impossible de charger les ventes DVF (${estEsc(failed[0].reason?.message || "erreur réseau")}). <span id="estRetryHost"></span>`, true);
      retryButton(document.getElementById("estRetryHost"), () => estRun(p));
      return;
    }
    const rows = settled.flatMap(x => x.status === "fulfilled" ? x.value : []);
    const sales = prepSales(toSales(rows).map(s => ({ ...s, dist: distBearing(ll, s.pos).dist }))
      .filter(s => s.type === typeLabel && s.dist <= p.R), { index: ind.index });
    data = { key, sales, ...ind, failed: failed.length, total: settled.length, truncated: sections.length > MAX_SECTIONS };
    EstS.data = data;
  }
  estPondere(p, data);
  if (EstS.adjKey !== [data.key, p.etiq, p.vv].join("|")) estChargerAdj(p, data, false); // même bien, étiquette et source : ajustement conservé
  estRender(p, data);
}

// Pondération par le moteur commun (estMoteur, partagé avec l'onglet Marché de la fiche).
function estPondere(p, data) {
  EstS.comps = estMoteur(data.sales, { surf: p.surf, pieces: p.pieces, R: p.R }, { aujourdHui: new Date() }).comps;
  EstS.shown = EstS.comps.slice(0, EST_MAX_COMPARABLES);
}

// Ajustement DPE (js/verdict.js) : valeur verte du rayon si déjà calculée ou demandée, sinon agrégats de la commune.
async function estChargerAdj(p, data, rayonForce) {
  const tk = ++EstS.adjTok;
  if (rayonForce) p.vv = "r"; // valeur verte du rayon demandée : reportée dans le hash (même source au rechargement)
  EstS.adjKey = [data.key, p.etiq, p.vv].join("|");
  if (typeof verdictChargerAjustement !== "function") { EstS.adjRes = null; return; }
  EstS.adjRes = { chargement: true };
  estRefreshAdj();
  let x;
  try { x = await verdictChargerAjustement({ insee: p.insee, type: p.type, ll: [p.lat, p.lon], R: p.R, ventes: data.sales, etiq: p.etiq, mode: p.vv }); }
  catch (err) { console.error("ajustement DPE", err); x = { adj: null, erreur: true }; }
  if (tk !== EstS.adjTok) return; // demande plus récente en cours
  // Données remplacées : rien à afficher, l'ajustement sera recalculé. Vue quittée : résultat conservé pour le retour (sinon le
  // message de chargement resterait affiché, estRun ne relançant pas une clé déjà demandée). Erreur : nouvel essai au prochain rendu.
  if (EstS.data !== data || x.erreur) EstS.adjKey = null;
  if (EstS.data !== data) { EstS.adjRes = null; return; }
  EstS.adjRes = x;
  if (estActive()) estRefresh();
}

// ---- Affichage ----
const estAddr = s => [s.numero, s.voie].filter(Boolean).join(" ") || `parcelle ${s.parcelle || "?"}`;

function estRender(p, data) {
  const out = document.getElementById("estOut");
  estSetMsg("");
  out.hidden = false;
  const max = EstS.shown.length ? EstS.shown[0].poids : 1;
  const tb = document.querySelector("#estTable tbody");
  tb.innerHTML = EstS.shown.map((s, i) => {
    const lib = `${fmtDate(s.date)}, ${estAddr(s)}`;
    return `<tr data-id="${estEsc(s.id)}">
      <td class="estcol-chk" data-label="Retenir"><input type="checkbox" class="estchk" data-id="${estEsc(s.id)}" aria-label="Retenir la vente du ${estEsc(lib)} dans l'estimation"></td>
      <td data-label="Date">${fmtDate(s.date)}</td>
      <td data-label="Adresse">${estEsc(estAddr(s))}</td>
      <td class="num" data-label="Surface">${estNum(s.surface)} m²</td>
      <td class="num" data-label="Pièces">${s.pieces ?? "–"}</td>
      <td class="num" data-label="Prix">${eur(s.prix)}</td>
      <td class="num" data-label="€/m² à la date">${eur(s.m2)}</td>
      <td class="num" data-label="€/m² actualisé">${s.m2Now ? eur(s.m2Now) : "–"}</td>
      <td class="num" data-label="Distance">${Math.round(s.dist)} m</td>
      <td data-label="Poids"><span class="estbar" aria-hidden="true"><i style="width:${Math.round(s.poids / max * 100)}%"></i></span> <span>${Math.round(s.poids / max * 100)} %</span></td></tr>`;
  }).join("") || `<tr><td colspan="10">Aucune vente comparable dans ce rayon (même type, surface à ±50 %).</td></tr>`;
  tb.querySelectorAll(".estchk").forEach(c => { c.checked = !EstS.excl.has(c.dataset.id); });
  if (!EstS.map) estMapInit(); // avant estRefresh : il dessine les ventes sur la carte (sinon carte vide au premier rendu)
  estRefresh();
  setTimeout(() => { if (EstS.map) { EstS.map.invalidateSize(); EstS.map.fitBounds(L.latLng(p.lat, p.lon).toBounds(p.R * 2.2)); } }, 0);
}

// Recalcul en direct : résumé, lien Investir, hash, lignes et carte.
function estRefresh() {
  const p = EstS.p, data = EstS.data;
  if (!p || !data || !estActive()) return;
  const retenus = EstS.comps.filter(s => !EstS.excl.has(s.id));
  const c = EstS.calc = estCalcul(retenus, p.surf);
  const idxTxt = data.index
    ? `indice INSEE-Notaires ${p.type === "M" ? "maisons" : "appartements"}, ${data.idx.zone}${data.idx.national ? " (région non déterminée : indice national)" : ""}, valeurs au ${fmtQ(data.index.last.q)}${data.index.last.p ? " (provisoire)" : ""}`
    : `indice INSEE indisponible (${estEsc(data.idxErr?.message || "?")})`;
  const warns = [...c.avertissements];
  if (data.failed) warns.push(`${data.failed} section${data.failed > 1 ? "s" : ""} cadastrale${data.failed > 1 ? "s" : ""} sur ${data.total} non lue${data.failed > 1 ? "s" : ""} dans DVF : résultats partiels.`);
  if (data.truncated) warns.push(`Zone très dense : seules les ${MAX_SECTIONS} sections cadastrales les plus proches ont été lues (ventes les plus éloignées absentes).`);
  if (data.regErr) warns.push(`Région de la commune indisponible (geo.api.gouv.fr) : indice choisi d'après le code INSEE seul (${data.idx.zone}).`);
  document.getElementById("estSummary").innerHTML = `
    ${warns.length ? `<div class="note orange estwarn">${warns.map(estEsc).join("<br>")}</div>` : ""}
    <div class="kpis">
      <div class="kpi est"><div class="k">Estimation du bien</div><div class="v">${c.valeur != null ? "≈ " + eurK(c.valeur) : "–"}</div>
        <div class="s">${c.valeur != null ? `Fourchette : ${eurK(c.bas)} – ${eurK(c.haut)}` : "Estimation impossible."}</div></div>
      <div class="kpi"><div class="k">Prix au m² estimé</div><div class="v">${c.m2Med != null ? eur(c.m2Med) : "–"}</div>
        <div class="s">${c.m2Med != null ? `Fourchette 25–75 % : ${eur(c.m2Bas)} – ${eur(c.m2Haut)}` : ""}</div></div>
      <div class="kpi"><div class="k">Comparables retenus</div><div class="v">${c.n}</div>
        <div class="s">Nombre effectif : ${c.nEff.toLocaleString("fr-FR", { maximumFractionDigits: 1 })} · rayon ${p.R} m<br>${estEsc(idxTxt)}</div></div>
    </div>
    <p class="hint estcount">Le tableau montre les ${Math.min(EstS.comps.length, EST_MAX_COMPARABLES)} comparables de plus fort poids sur ${EstS.comps.length} pondérés (${c.n} retenus dans le calcul) ; l'export CSV les contient tous.</p>`;
  const ajuste = estRefreshAdj();
  estRefreshVerdict(ajuste);
  document.getElementById("estInvest").href = estLienInvestir(p, (ajuste || c).valeur);
  document.querySelectorAll("#estTable tbody tr[data-id]").forEach(tr => tr.classList.toggle("exc", EstS.excl.has(tr.dataset.id)));
  history.replaceState(null, "", estBuildHash({ ...p, excl: [...EstS.excl] }));
  estMapDraw();
  estPrintHead();
}

// Bloc « Ajustement selon l'étiquette DPE » ; → estimation ajustée appliquée (estAppliquerAjustement) ou null.
function estRefreshAdj() {
  const p = EstS.p, c = EstS.calc, box = document.getElementById("estAdj"), a = EstS.adjRes;
  if (!box || !p) return null;
  if (typeof verdictAjustementHtml !== "function" || !c || c.valeur == null) { box.innerHTML = ""; return null; }
  if (a && a.chargement) { box.innerHTML = verdictAjustementHtml(null, c, { etat: "chargement" }); return null; }
  if (!a || !a.adj) {
    box.innerHTML = a && a.erreur ? `<h4>Ajustement selon l'étiquette DPE</h4><p class="hint">Valeur verte indisponible pour l'instant : pas d'ajustement.</p>` : "";
    return null;
  }
  const focus = document.activeElement && document.activeElement.id === "estAdjChk";
  const adj = a.adj.groupe ? a.adj : { ...a.adj, message: a.adj.message + " Choisissez l'étiquette dans le formulaire pour en tenir compte." };
  box.innerHTML = verdictAjustementHtml(adj, c, { appliquer: p.adj !== false, idChk: "estAdjChk",
    boutonRayon: !!a.rayonDispo && !!adj.groupe });
  if (focus) document.getElementById("estAdjChk")?.focus();
  return p.adj !== false ? estAppliquerAjustement(c, adj) : null;
}
// Verdict d'annonce : prix saisi comparé à l'estimation retenue (ajustée si l'ajustement est appliqué).
function estRefreshVerdict(ajuste) {
  const p = EstS.p, c = EstS.calc, box = document.getElementById("estVdRes");
  if (!box || !p || typeof verdictResultatHtml !== "function") return;
  const signaux = verdictSignaux({ etiq: p.etiq, dep: estDepartement(p.insee) });
  box.innerHTML = p.prix
    ? verdictResultatHtml(verdictCalcul(p.prix, p.surf, ajuste || c), { source: "saisi", ajuste: !!ajuste, signaux })
    : `<p class="hint">Renseignez le prix de l'annonce dans le formulaire pour le situer par rapport à la fourchette de l'estimation.</p>`;
}

function estMapInit() {
  if (typeof L === "undefined") return;
  const b = typeof baseLayers === "function" ? baseLayers("Plan") : null;
  EstS.map = L.map("estMap", b ? { layers: [b.def] } : {}).setView([EstS.p.lat, EstS.p.lon], 15);
  if (b) L.control.layers(b.layers).addTo(EstS.map);
  EstS.layer = L.layerGroup().addTo(EstS.map);
}
function estMapDraw() {
  if (!EstS.map) return;
  const p = EstS.p, shown = new Set(EstS.shown.map(s => s.id));
  EstS.layer.clearLayers();
  L.circle([p.lat, p.lon], { radius: p.R, weight: 1, color: "#eb8235", fill: false, dashArray: "5 5" }).addTo(EstS.layer);
  for (const s of EstS.comps) {
    const exc = EstS.excl.has(s.id), top = shown.has(s.id);
    L.circleMarker(s.pos, { radius: top ? 6 : 4, weight: 1, color: "#fff", fillColor: exc ? "#9aa4b2" : top ? "#eb8235" : "#f4c79a", fillOpacity: .9 })
      .bindTooltip(`${fmtDate(s.date)} · ${estEsc(estAddr(s))} · ${s.surface} m² · ${eur(s.prix)} (${eur(s.m2Now || s.m2)}/m²)${exc ? " · écartée" : ""}`).addTo(EstS.layer);
  }
  L.circleMarker([p.lat, p.lon], { radius: 9, weight: 2, color: "#fff", fillColor: "#1f6feb", fillOpacity: 1 }).bindTooltip(estEsc(p.adresse || "Bien à estimer")).addTo(EstS.layer);
}

// ---- Export CSV et impression ----
function estCsv() {
  if (typeof downloadCsv !== "function") return;
  const max = EstS.comps.length ? EstS.comps[0].poids : 1;
  downloadCsv("comparables-estimation.csv", [
    { h: "Exclue", get: s => EstS.excl.has(s.id) ? "oui" : "non" }, { h: "Date de vente", get: s => s.date },
    { h: "Numéro", get: s => s.numero || "" }, { h: "Voie", get: s => s.voie || "" }, { h: "Type", get: s => s.type },
    { h: "Surface (m²)", get: s => s.surface }, { h: "Pièces", get: s => s.pieces ?? "" }, { h: "Prix de vente (€)", get: s => Math.round(s.prix) },
    { h: "€/m² à la date", get: s => Math.round(s.m2) }, { h: "€/m² actualisé", get: s => s.m2Now ? Math.round(s.m2Now) : "" },
    { h: "Distance (m)", get: s => Math.round(s.dist) }, { h: "Poids relatif (%)", get: s => Math.round(s.poids / max * 100) },
  ], EstS.comps);
}
function estPrintHead() {
  const h = document.getElementById("estPrintHead");
  if (h && EstS.p) h.innerHTML = estEnTeteHtml(estProfil(), new Date().toLocaleDateString("fr-FR"), EstS.p);
}
function estBeforePrint() {
  if (document.body.dataset.view !== "estimer") return;
  estPrintHead();
  if (EstS.titleBefore == null) EstS.titleBefore = document.title;
  if (EstS.p) document.title = "Avis de valeur - " + EstS.p.adresse;
  document.querySelectorAll("#estView details:not([open])").forEach(d => { d.open = true; EstS.opened.push(d); });
}
function estAfterPrint() {
  EstS.opened.forEach(d => { d.open = false; });
  EstS.opened = [];
  if (EstS.titleBefore != null) document.title = EstS.titleBefore;
  EstS.titleBefore = null;
}

// Point d'entrée appelé par le routeur (#/estimer?…).
function routeEstimer(query) {
  estSkeleton();
  formEffacerErreurs(document.getElementById("estForm")); // squelette persistant : erreurs de la saisie précédente périmées
  const p = estParseQuery(query);
  estFill(p);
  window.scrollTo(0, 0);
  if (!document.getElementById("estView").contains(document.activeElement)) document.getElementById("estTitle").focus({ preventScroll: true });
  if (p.lat != null && p.insee && p.surf) return estRun(p);
  ++EstS.token;
  EstS.p = null;
  document.getElementById("estOut").hidden = true;
  estSetMsg(p.adresse || p.surf ? "Complétez l'adresse (choisissez une suggestion) et la surface, puis cliquez sur « Estimer »." : "");
}

if (typeof module !== "undefined") module.exports = { estParseQuery, estBuildHash, estPoids, estQuantilePondere, estCalcul, estLienInvestir,
  estArrondiMille, estEnTeteHtml, estDepartement, estLirePrix, estMoteur, estGroupeEtiq, estGroupesCommune, estGroupesRayon, estAjustementDpe,
  estChoisirAjustement, estAppliquerAjustement, estErreurType, estErreurs, EST_RAYONS, EST_MAX_COMPARABLES, EST_VV_MIN, EST_NOTE_ETIQ };
