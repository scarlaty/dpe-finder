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

// ---- Paramètres du hash : #/estimer?adresse=&lat=&lon=&insee=&type=A|M&surf=&pieces=&R=300&excl=id1,id2&incl=id3&etiq=A..G&prix=&adj=0 ----
// incl : ventes au prix au m² atypique recochées à la main (écartées par défaut, voir estMoteur).
// etiq : étiquette DPE du bien (ajustement par la valeur verte) ; prix : prix de l'annonce (verdict ; reste dans le navigateur, jamais
// transmis à un tiers) ; adj=0 : ajustement DPE désactivé ; vv : source de la valeur verte (r : calculer celle du rayon, c : commune
// seulement ; absent : rayon s'il est déjà en cache, sinon commune). Les anciens liens (sans ces paramètres) restent valides.
// etiqGes : classe GES de l'annonce (liens de l'extension) : l'étiquette est normalisée à la lecture (estEtiqAnnonce) ; si l'annonce
// affiche une étiquette énergie meilleure que sa classe GES, etiq = étiquette réelle et etiqAff = lettre affichée.
const EST_PRIX_MIN = 1000, EST_PRIX_MAX = 100000000; // prix saisi accepté (en €) ; au-delà : faute de frappe probable
// Étiquette d'une annonce normalisée (etiquetteAnnonce, js/rules.js) → { etiq, affichee, ges, corrigee, libelle, note }.
// Sans la fonction (rules.js non chargé) : lettre lue telle quelle.
function estEtiqAnnonce(etiq, etiqGes) {
  let f = typeof etiquetteAnnonce === "function" ? etiquetteAnnonce : null;
  if (!f && typeof module !== "undefined" && typeof require === "function") f = require("./rules.js").etiquetteAnnonce;
  if (f) return f(etiq, etiqGes);
  const e = String(etiq ?? "").trim().toUpperCase(), l = /^[A-G]$/.test(e) ? e : "";
  return { etiq: l, affichee: l, ges: "", corrigee: false, libelle: "", note: "" };
}
function estParseQuery(query) {
  const q = new URLSearchParams(String(query || "").replace(/^[#?]/, ""));
  const nb = k => { const s = (q.get(k) ?? "").trim().replace(",", "."); return s === "" || !Number.isFinite(Number(s)) ? null : Number(s); };
  let lat = nb("lat"), lon = nb("lon");
  if (lat == null || lon == null || Math.abs(lat) > 90 || Math.abs(lon) > 180) { lat = null; lon = null; }
  const surf = nb("surf"), pieces = nb("pieces"), R = nb("R");
  const insee = /^[0-9AB]{5}$/i.test((q.get("insee") || "").trim()) ? q.get("insee").trim().toUpperCase() : "";
  const et = estEtiqAnnonce(q.get("etiq"), q.get("etiqGes"));
  return {
    adresse: (q.get("adresse") || "").trim().slice(0, 200),
    lat, lon, insee,
    type: q.get("type") === "M" ? "M" : "A",
    surf: surf != null && surf >= 9 && surf <= 5000 ? surf : null,
    pieces: pieces != null && Number.isInteger(pieces) && pieces >= 1 && pieces <= 20 ? pieces : null,
    R: EST_RAYONS.includes(R) ? R : 300,
    excl: [...new Set((q.get("excl") || "").split(",").map(s => s.trim()).filter(Boolean))].slice(0, 500),
    incl: [...new Set((q.get("incl") || "").split(",").map(s => s.trim()).filter(Boolean))].slice(0, 500),
    etiq: et.etiq,
    prix: estLirePrix(q.get("prix")),
    adj: q.get("adj") !== "0",
    vv: ["r", "c"].includes(q.get("vv")) ? q.get("vv") : "",
    ...(et.corrigee ? { etiqAff: et.affichee, etiqGes: et.ges } : {}), // étiquette corrigée : lettre affichée et classe GES gardées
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
// Correction de l'étiquette d'annonce encore valable pour p (p.etiq = étiquette réelle de p.etiqAff / p.etiqGes) → estEtiqAnnonce ou null.
function estEtiqCorrection(p) {
  const et = p && p.etiqAff && p.etiqGes ? estEtiqAnnonce(p.etiqAff, p.etiqGes) : null;
  return et && et.corrigee && et.etiq === p.etiq ? et : null;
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
  if (p.incl && p.incl.length) q.set("incl", p.incl.join(","));
  const corr = estEtiqCorrection(p);
  if (corr) { q.set("etiq", corr.affichee); q.set("etiqGes", corr.ges); } // relues et normalisées par estParseQuery
  else if (p.etiq && /^[A-G]$/.test(p.etiq)) q.set("etiq", p.etiq);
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

// ---- Comparables atypiques et plafond de poids (recommandation A3 du 01/12/2026) ----
// Une vente au prix au m² aberrant (erreur de surface, vente entre proches, lot occupé…) pouvait porter près de la moitié du poids
// (exemple relevé : 625 €/m², poids 43 %). Deux garde-fous :
//  - atypique : prix au m² (actualisé, à défaut à la date) hors des barrières de Tukey [Q1 − 1,5 × IQR ; Q3 + 1,5 × IQR] du logarithme
//    des prix des ventes pondérées du jeu (quartiles non pondérés, à partir de EST_ATYP_MIN ventes, au moins ±15 % autour de la médiane). La vente est signalée et écartée du calcul ; l'utilisateur
//    peut la recocher (vue Estimer : paramètre « incl » du hash).
//  - plafond : aucune vente ne porte plus de max(EST_POIDS_MAX, 2 / n) du poids total (poids écrêtés, les autres inchangés) : 20 % dès
//    10 comparables, 25 % à 8, 33 % à 6, 50 % à 4. La part maximale décroît avec n, sans seuil d'activation (donc sans saut).
const EST_POIDS_MAX = 0.2;
const estPartMax = n => Math.max(EST_POIDS_MAX, n > 0 ? 2 / n : 1);
const EST_IQR_K = 1.5;
const EST_ATYP_MIN = 8;
// Quantile non pondéré (interpolation linéaire, comme quantile de js/market.js) d'un tableau trié.
const estQuantileTrie = (s, q) => { const i = (s.length - 1) * q, lo = Math.floor(i); return s[lo] + (s[Math.ceil(i)] - s[lo]) * (i - lo); };
// Valeurs (> 0) → { bas, haut, q1, q3 } ou null (moins de EST_ATYP_MIN valeurs). Barrières de Tukey sur le logarithme du prix au m²
// (distribution des prix étirée vers le haut : en échelle linéaire, les prix élevés seraient plus souvent écartés que les bas),
// élargies au besoin à ±EST_ATYP_MARGE autour de la médiane (jeu très homogène : une vente à +3 % n'est pas atypique).
const EST_ATYP_MARGE = 0.15;
function estBornesAtypiques(valeurs) {
  const s = (valeurs || []).filter(v => Number.isFinite(v) && v > 0).map(Math.log).sort((a, b) => a - b);
  if (s.length < EST_ATYP_MIN) return null;
  const q1 = estQuantileTrie(s, 0.25), q3 = estQuantileTrie(s, 0.75), iqr = q3 - q1, med = Math.exp(estQuantileTrie(s, 0.5));
  return { bas: Math.min(Math.exp(q1 - EST_IQR_K * iqr), med * (1 - EST_ATYP_MARGE)), haut: Math.max(Math.exp(q3 + EST_IQR_K * iqr), med * (1 + EST_ATYP_MARGE)),
    q1: Math.exp(q1), q3: Math.exp(q3) };
}
// Poids écrêtés pour qu'aucun ne dépasse la part « part » du total (par défaut estPartMax(n)) : w'_i = min(w_i, T), T tel que
// T = part × Σ w' (solution exacte, les plus gros poids étant écrêtés un à un). Sans effet si n × part ≤ 1 (seule solution : poids
// égaux). → nouveau tableau.
function estPlafonnerPoids(w, part = estPartMax(w.length)) {
  const n = w.length;
  if (!n || n * part <= 1 + 1e-9) return [...w];
  const ord = [...w].sort((a, b) => b - a);
  const suffixe = Array(n + 1).fill(0); // somme des poids de rang ≥ k (pas de soustractions successives : pas de dérive d'arrondi)
  for (let k = n - 1; k >= 0; k--) suffixe[k] = suffixe[k + 1] + ord[k];
  if (ord[0] <= part * suffixe[0] * (1 + 1e-12)) return [...w]; // rien à écrêter
  let T = null;
  for (let k = 1; k < n; k++) {
    const t = part * suffixe[k] / (1 - part * k); // les k plus gros poids écrêtés à t, les autres intacts
    if (ord[k] <= t * (1 + 1e-12)) { T = t; break; }
  }
  if (T == null) return [...w]; // impossible avec n > 1 / part ; garde-fou
  return w.map(v => Math.min(v, T));
}

// ---- Estimation ----
// comparables : [{ poids, m2 (prix/m² à la date), m2Now (prix/m² actualisé ou null) }], surf : surface du bien.
// Prix/m² retenu = m2Now, à défaut m2 (compté dans nSansIndice). Poids plafonnés à EST_POIDS_MAX du total (estPlafonnerPoids), puis
// médiane et fourchette 25–75 % pondérées. Nombre effectif = (Σw)² / Σw² (= n si tous les poids sont égaux), poids plafonnés.
// → { n, nEff, nSansIndice, plafonnes (nombre de poids écrêtés), parts ([{ id, part }] : part du poids total retenu, après plafond), m2Med, m2Bas, m2Haut, valeur, bas, haut, avertissements }
function estCalcul(comparables, surf) {
  const lignes = (comparables || []).filter(c => c && c.poids > 0 && Number.isFinite(c.m2Now ?? c.m2));
  const vals = lignes.map(c => c.m2Now ?? c.m2), w0 = lignes.map(c => c.poids), w = estPlafonnerPoids(w0);
  const plafonnes = w.filter((v, i) => v < w0[i]).length, total = w.reduce((t, v) => t + v, 0);
  const n = lignes.length;
  const somme = w.reduce((s, x) => s + x, 0), carres = w.reduce((s, x) => s + x * x, 0);
  const nEff = n ? somme * somme / carres : 0;
  const nSansIndice = lignes.filter(c => !Number.isFinite(c.m2Now)).length;
  const m2Med = estQuantilePondere(vals, w, 0.5), m2Bas = estQuantilePondere(vals, w, 0.25), m2Haut = estQuantilePondere(vals, w, 0.75);
  const avertissements = [];
  if (!n) avertissements.push("Aucun comparable retenu : estimation impossible. Élargissez le rayon ou recochez des ventes.");
  else {
    if (n < 5) avertissements.push(`Seulement ${n} comparable${n > 1 ? "s" : ""} retenu${n > 1 ? "s" : ""} (moins de 5) : estimation peu fiable. Élargissez le rayon.`);
    if (plafonnes) avertissements.push(`Poids ${plafonnes === 1 ? "d'une vente plafonné" : `de ${plafonnes} ventes plafonnés`} à ${Math.round(estPartMax(n) * 100)} % du total : une seule vente ne peut pas déterminer l'estimation.`);
    if (nEff < 3) avertissements.push(`Nombre effectif de comparables faible (${nEff.toLocaleString("fr-FR", { maximumFractionDigits: 1 })}) : quelques ventes dominent le résultat.`);
    if (nSansIndice) avertissements.push(nSansIndice === n
      ? "Indice INSEE indisponible : prix au m² non actualisés (valeurs à la date de chaque vente)."
      : `${nSansIndice} vente${nSansIndice > 1 ? "s" : ""} sans actualisation (trimestre hors de l'indice) : prix à la date de la vente.`);
  }
  const k = surf > 0 && m2Med != null ? surf : null;
  return { n, nEff, nSansIndice, plafonnes, parts: lignes.map((c, i) => ({ id: c.id, part: total > 0 ? w[i] / total : 0 })), m2Med, m2Bas, m2Haut,
    valeur: k ? m2Med * k : null, bas: k ? m2Bas * k : null, haut: k ? m2Haut * k : null, avertissements };
}

// ---- Moteur unique d'estimation (vue Estimer ET onglet Marché de la fiche) ----
// ventes : ventes du rayon, du type du bien, préparées par prepSales sans déduction des dépendances (m2, m2Now), avec dist (m),
// surface, date, pieces, id ; cible : { surf, pieces, R } ; opts.excl : Set ou tableau d'id écartés à la main ; opts.incl : id de ventes
// atypiques recochées à la main ; opts.aujourdHui.
// → { comps (ventes de poids > 0, par poids décroissant puis date récente, avec atypique : true | false), bornes (estBornesAtypiques des
//     comps, ou null), calc (estCalcul des ventes non écartées et non atypiques, sauf recochées ; calc.atypiques : nombre d'atypiques
//     écartées, calc.bornes) }. Les bornes portent sur toutes les ventes pondérées (pas seulement celles retenues) : décocher une
//     vente ne déplace pas les barrières.
function estMoteur(ventes, cible, opts = {}) {
  const excl = opts.excl instanceof Set ? opts.excl : new Set(opts.excl || []);
  const incl = opts.incl instanceof Set ? opts.incl : new Set(opts.incl || []);
  const now = opts.aujourdHui ?? new Date();
  const comps = (ventes || []).filter(Boolean).map(s => ({ ...s, poids: estPoids(s, cible, now) })).filter(s => s.poids > 0)
    .sort((a, b) => (b.poids - a.poids) || String(b.date || "").localeCompare(String(a.date || "")));
  const val = s => s.m2Now ?? s.m2;
  const bornes = estBornesAtypiques(comps.map(val));
  for (const s of comps) s.atypique = !!bornes && Number.isFinite(val(s)) && (val(s) < bornes.bas || val(s) > bornes.haut);
  const ecartees = comps.filter(s => s.atypique && !incl.has(s.id) && !excl.has(s.id));
  const calc = estCalcul(comps.filter(s => !excl.has(s.id) && (!s.atypique || incl.has(s.id))), cible && cible.surf);
  calc.atypiques = ecartees.length;
  calc.bornes = bornes;
  if (ecartees.length) {
    const fr = v => Math.round(v).toLocaleString("fr-FR");
    calc.avertissements.push(`${ecartees.length} vente${ecartees.length > 1 ? "s" : ""} au prix au m² atypique (hors de ${fr(Math.max(0, bornes.bas))} – ${fr(bornes.haut)} €/m², soit plus de 1,5 écart interquartile au-delà des quartiles des comparables) écartée${ecartees.length > 1 ? "s" : ""} du calcul : erreur de surface, vente entre proches ou bien hors norme possibles.`);
  }
  return { comps, bornes, calc };
}

// ---- Ajustement selon l'étiquette DPE (valeur verte) ----
// Aucun coefficient forfaitaire : tout vient de ventes rapprochées de leur DPE, soit dans le rayon (js/valeurverte.js), soit dans les
// agrégats de la commune (data/communes/…, scripts/communes/agregats.js).
//  - Typologie comparable (recommandation I5 du 01/12/2026) : les groupes A–C / D–E / F–G n'ont pas la même composition (surface,
//    quartier) ; le rapport de leurs médianes brutes mêlait l'effet de l'étiquette à celui de la surface et de l'emplacement. L'écart
//    vient désormais du modèle vvModele (js/valeurverte.js) : ln(prix au m²) = zone + β ln(surface) + γ_AC [A–C] + γ_FG [F–G], zone =
//    quartier IRIS dans les agrégats de la commune (format v4, champ valeurVerte.<type>.modele), une seule zone dans le rayon. Un fichier
//    de commune sans modèle (format v3 ou antérieur) n'autorise plus d'ajustement depuis la commune (« données à régénérer »).
//  - Ratio appliqué = exp(γ_g − (p_AC γ_AC + p_FG γ_FG)), p = parts des groupes dans l'échantillon : écart avec la composition moyenne
//    des ventes, car l'estimation de base mélange toutes les étiquettes (la rapporter au seul groupe D–E compterait deux fois la décote
//    dans un secteur riche en F–G). Les étiquettes D–E reçoivent donc aussi un ratio, s'il est significatif.
//  - Décision (garde-fous inchangés) : pas d'ajustement si moins de EST_VV_MIN ventes (seuil VV_MIN_N de js/valeurverte.js) dans le
//    groupe du bien ou dans D–E ; signe incohérent (pas de décote si γ_FG ≥ 0, règle des passoires ; pas de prime si γ_AC ≤ 0) ; écart
//    non significatif (|γ_g| < 1,96 × erreur type HC1 ; pour D–E : écart à la composition moyenne) ; prix non actualisés.
//  - Incertitude : erreur type du log-ratio s = √(c' V c), c = indicatrice du groupe − p, V = covariance de (γ_AC, γ_FG) ; la
//    demi-largeur ajustée combine en quadrature celle de la base et celle du ratio : √(h² + (1,96 × s × centre)²).
//  - Limite : les parts p sont celles des ventes de la source (rayon ou commune) rattachées à un DPE, pas celles des comparables de
//    l'estimation de base ; si ces comparables ont une autre composition (quartier plus ou moins riche en passoires), l'ajustement est
//    approché (erreur sur le log-ratio = −Δp_AC γ_AC − Δp_FG γ_FG : ≈ 1,5 % pour 10 points d'écart de parts à Lille, appartements,
//    dans la marge d'incertitude). Non corrigé : l'étiquette des comparables n'est connue que pour ceux rapprochés d'un DPE (30 % des
//    ventes d'appartements à Lille), et ni l'extension ni Passoires n'ont les comparables. Garde-fou supplémentaire : au moins EST_ADR_MIN adresses distinctes dans le groupe du bien et dans D–E.
//  - Corrélation observée, pas un effet causal : l'état, l'étage, l'époque de construction et les travaux restent confondus avec
//    l'étiquette. L'étiquette du bien est l'étiquette actuelle (après le recalcul ADEME de 2026) ; les ventes sont classées selon
//    l'étiquette en vigueur à leur date.
const EST_VV_MIN = typeof VV_MIN_N !== "undefined" ? VV_MIN_N : 20;
const EST_GROUPES = { AC: "A–C", DE: "D–E", FG: "F–G" };
const EST_Z95 = 1.96;
const EST_ADR_MIN = 10; // adresses distinctes minimales dans le groupe du bien et dans D–E (erreurs types regroupées par adresse)
const EST_NOTE_ETIQ = "L'étiquette du bien est l'étiquette actuelle (après le recalcul 2026) ; les groupes de ventes sont classés selon l'étiquette en vigueur à la date de la vente.";
const EST_RESERVE_CAUSALE = "Corrélation observée, pas un effet causal : l'écart peut aussi refléter l'état, l'étage, l'époque de construction ou les travaux des logements.";
function estGroupeEtiq(e) {
  const l = String(e || "").trim().toUpperCase();
  return /^[A-C]$/.test(l) ? "AC" : /^[DE]$/.test(l) ? "DE" : /^[FG]$/.test(l) ? "FG" : null;
}
// Étiquette d'annonce corrigée (etiquetteAnnonce, js/rules.js) qui change le groupe de l'ajustement (A–C, D–E, F–G) : phrase à placer
// devant le message de l'ajustement ; "" sinon (pas de correction, ou correction sans effet sur l'ajustement : D affichée, E réelle).
function estCorrectionAjustement(et) {
  if (!et || !et.corrigee || !et.libelle || estGroupeEtiq(et.affichee) === estGroupeEtiq(et.etiq)) return "";
  return `Étiquette corrigée (${et.libelle}) : ajustement calculé pour ${et.etiq}, pas pour ${et.affichee}.`;
}
const estNb = v => v == null || v === "" || !Number.isFinite(Number(v)) ? null : Number(v);
// Modèle publié ou calculé (vvModele) → forme normalisée, ou null s'il est absent ou sans vente. inutilisable : motif de
// vvModeleDiagnostic (js/valeurverte.js ; "" si exploitable), incoherent : fichier altéré (refusé avant les seuils d'échantillon).
// Un modèle inutilisable est gardé (la source a bien le format v4 : Passoires ne retombe pas sur les médianes brutes) mais
// estAjustementDpe le refuse explicitement. opts.rayon : modèle des ventes du rayon (pas de critère bS, voir vvModeleDiagnostic).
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
// Valeur verte d'une commune (valeurVerte.<A|M>) → { AC, DE, FG, tous (null si absent du fichier), actualise, modele (null avant v4) } ou null.
function estGroupesCommune(data, type) {
  const vv = data && data.valeurVerte && data.valeurVerte[type === "M" ? "M" : "A"];
  return vv && vv.groupes ? estGroupesDe(vv.groupes, x => x.medNow ?? x.med, vv.actualise, vv.modele) : null;
}
// Résultat de valeurVerte (js/valeurverte.js, ventes du rayon) → même forme, ou null.
function estGroupesRayon(vv) {
  return vv && vv.groupes ? estGroupesDe(vv.groupes, x => x.med, vv.actualise, vv.modele, { rayon: true }) : null;
}
const estPct = v => Math.abs(v) < 0.05 ? "0 %" : (v >= 0 ? "+" : "−") + Math.abs(v).toLocaleString("fr-FR", { maximumFractionDigits: 1 }) + " %";
// Log-écart du groupe g avec la composition moyenne (c · γ) et son erreur type √(c' V c), c = indicatrice de g − parts p.
// m : estModeleDe. → { l, se } ou null (coefficient ou variance du groupe g manquant). Un AUTRE groupe non identifié (γ null : ses
// ventes sont seules dans leurs zones) compte pour γ = 0 (approximation : son écart n'est pas mesurable à zone égale).
function estContraste(m, g) {
  if ((g === "AC" && (m.bAC == null || m.vAC == null)) || (g === "FG" && (m.bFG == null || m.vFG == null))) return null;
  const idA = m.bAC != null && m.vAC != null, idF = m.bFG != null && m.vFG != null;
  const c = [idA ? (g === "AC" ? 1 : 0) - m.pAC : 0, idF ? (g === "FG" ? 1 : 0) - m.pFG : 0];
  const b = [idA ? m.bAC : 0, idF ? m.bFG : 0];
  const v = c[0] * c[0] * (m.vAC || 0) + c[1] * c[1] * (m.vFG || 0) + 2 * c[0] * c[1] * (idA && idF ? m.cAF : 0);
  return { l: c[0] * b[0] + c[1] * b[1], se: Math.sqrt(Math.max(0, v)) };
}
// etiq : lettre A–G ; groupes : estGroupesCommune / estGroupesRayon ; source : libellé ; code : "r" (rayon) | "c" (commune).
// → { statut: "ok" | "reference" | "absent", etiq, groupe, ratio, pct, pctBrut, seRel, nG, nRef, nTous, medG, medRef, medTous, z,
//     contraire, zone, source, code, message }. ratio : multiplicateur (null hors « ok ») ; pct = (ratio − 1) × 100 ; pctBrut : écart
//     des médianes brutes (groupe / ensemble), pour information ; contraire : écart significatif de signe opposé (preuve locale
//     d'absence de décote / prime) ; zone : "iris" si le modèle compare à quartier IRIS égal.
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
// Source de l'ajustement. Le rayon (plus local) est retenu seulement s'il est probant : ajustement significatif, ou écart significatif
// de signe contraire (preuve locale d'absence de décote / prime). Sinon, la commune (échantillon plus grand) ; un rayon peu fourni ou
// non significatif n'écrase donc pas une commune significative. rayon / commune : { groupes, source } ou null.
// → résultat d'estAjustementDpe + motif (phrase indiquant la source retenue et pourquoi).
function estChoisirAjustement(etiq, rayon, commune) {
  const g = estGroupeEtiq(etiq);
  if (!g) return { ...estAjustementDpe(etiq, null), motif: "" };
  const aR = rayon && rayon.groupes ? estAjustementDpe(etiq, rayon.groupes, rayon.source, "r") : null;
  const aC = commune && commune.groupes ? estAjustementDpe(etiq, commune.groupes, commune.source, "c") : null;
  const pourquoiR = a => /non exploitable \(/.test(a.message) ? a.message.replace(/^Écart selon l'étiquette /, "modèle ").replace(/ : pas d'ajustement\.$/, "")
    : a.nG != null && !(a.nG >= EST_VV_MIN && a.nRef >= EST_VV_MIN) ? "échantillon insuffisant"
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

// Carte « Estimation du bien » (mode simple / détaillé, js/glossaire.js, comme la carte de l'onglet Marché de la fiche) : une seule
// fourchette visible, celle de l'estimation retenue (ajustée selon l'étiquette si l'ajustement est appliqué, sinon la base) ;
// estimation de base, prix au m² et sa fourchette 25–75 %, nombre effectif et indice repliés dans « Détails de l'estimation »
// (ouverts d'office en mode détaillé). c : estCalcul ; aj : estAppliquerAjustement ou null ; o : { R, etiq, idxTxt (texte brut) }.
// Formats eur / eurK de js/market.js ; mdetHtml absent : détails affichés tels quels.
function estCarteHtml(c, aj, o = {}) {
  const fe = v => typeof eur === "function" ? eur(v) : `${estNum(v)} €`, fk = v => typeof eurK === "function" ? eurK(v) : fe(v);
  const det = (k, r, h) => typeof mdetHtml === "function" ? mdetHtml(k, r, h) : h;
  const R = estEsc(String(o.R ?? "")), n = c ? c.n : 0;
  const nEff = c && Number.isFinite(c.nEff) ? c.nEff.toLocaleString("fr-FR", { maximumFractionDigits: 1 }) : "–";
  const pied = `${n} comparable${n > 1 ? "s" : ""} retenu${n > 1 ? "s" : ""} dans le calcul (nombre effectif ${nEff}) · rayon ${R} m${o.idxTxt ? `<br>${estEsc(o.idxTxt)}` : ""}`;
  if (!c || c.valeur == null)
    return `<div class="kpis kpis-1"><div class="kpi est" id="estKpi"><div class="k">Estimation du bien</div><div class="v">–</div>
      <div class="s">Estimation impossible.</div>${det("est-estim", "Détails de l'estimation", `<div class="s">${pied}</div>`)}</div></div>`;
  const v = aj && aj.valeur != null ? aj : c, ajustee = v !== c;
  // Fourchette élargie seulement si l'ajustement porte une incertitude (sinon simple homothétie de la fourchette de base)
  const elargie = ajustee && c.valeur > 0 && v.bas != null && v.haut != null && c.bas != null && c.haut != null
    && (v.haut - v.bas) > (c.haut - c.bas) * v.valeur / c.valeur + 1;
  const base = ajustee ? `Estimation de base, avant ajustement selon l'étiquette : ≈ ${fk(c.valeur)} (fourchette ${fk(c.bas)} – ${fk(c.haut)}).<br>` : "";
  const m2 = c.m2Med != null ? `Prix au m² estimé : ${fe(c.m2Med)} (fourchette 25–75 % : ${fe(c.m2Bas)} – ${fe(c.m2Haut)}).<br>` : "";
  return `<div class="kpis kpis-1"><div class="kpi est" id="estKpi"><div class="k">Estimation du bien${ajustee ? `, ajustée selon l'étiquette ${estEsc(o.etiq || "")}` : ""}</div>
    <div class="v">≈ ${fk(v.valeur)}</div>
    <div class="s">Fourchette : ${fk(v.bas)} – ${fk(v.haut)} · ${fe(v.m2Med)}/m²${elargie ? " (élargie de l'incertitude de l'ajustement)" : ""}<br>D'après ${n} vente${n > 1 ? "s" : ""} voisine${n > 1 ? "s" : ""} (rayon ${R} m).${n < 5 ? " <b>Peu de ventes : estimation fragile.</b>" : ""}</div>
    ${det("est-estim", "Détails de l'estimation", `<div class="s">${base}${m2}${pied}</div>`)}</div></div>`;
}

// ---------------------------------------------------------------------------
// Partie navigateur
// ---------------------------------------------------------------------------
const EstS = { token: 0, sugToken: 0, p: null, sel: null, data: null, comps: [], shown: [], excl: new Set(), incl: new Set(), map: null, layer: null, calc: null,
  sugg: [], active: -1, timer: null, opened: [], titleBefore: null, adjRes: null, adjTok: 0, adjKey: null,
  etiqCorr: null }; // étiquette de l'annonce corrigée à la lecture du lien (estEtiqCorrection), tant que le champ n'est pas changé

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
        <div><label for="estEtiq">Étiquette DPE (facultatif)</label><select id="estEtiq" aria-describedby="estEtiqNote"><option value="">Inconnue</option>${"ABCDEFG".split("").map(l => `<option value="${l}">${l}</option>`).join("")}</select>
          <p class="hint" id="estEtiqNote" hidden></p></div>
        <div class="estprixf"><label for="estPrix">Prix de l'annonce (facultatif)</label><input id="estPrix" type="text" inputmode="decimal" autocomplete="off" placeholder="ex. 245 000 €" aria-describedby="estPrixAide"></div>
      </div>
      <p class="hint" id="estPrixAide">Le prix sert seulement au verdict d'annonce ; il reste dans votre navigateur (il figure toutefois dans l'adresse de la page si vous la partagez).</p>
      <p class="estbtns"><button type="submit" id="estGo">Estimer</button></p>
    </form>
    <div id="estMsg" class="estnp" role="status"></div>
    <div id="estOut" hidden>
      <div id="estPrintHead" class="estprint"></div>
      <div class="mkmode estnp"><button type="button" class="sec mdet-bascule" aria-pressed="false" aria-describedby="estModeAide">Mode détaillé</button>
        <span id="estModeAide" class="hint">Déplie tous les détails statistiques (choix mémorisé).</span></div>
      <div id="estSummary" role="status" aria-live="polite"></div>
      <div id="estAdj" class="vdadj"></div>
      <section id="estReperes" class="vdcard vdreperes" aria-label="Prix du quartier et de la commune" hidden></section>
      <section id="estVerdict" class="vdcard estnp" aria-labelledby="estVdTitle"><h3 id="estVdTitle">Verdict d'annonce</h3><div id="estVdRes" aria-live="polite"></div></section>
      <div id="estMap" class="estnp" role="region" aria-label="Carte des ventes comparables"></div>
      <h3>Comparables</h3>
      <p class="hint estnp">Décochez une vente pour l'écarter, cochez une vente atypique (⚠) pour la reprendre : l'estimation se recalcule aussitôt. Les ${EST_MAX_COMPARABLES} ventes de plus fort poids sont listées, ainsi que les ventes atypiques plus lointaines ; les autres ventes pondérées comptent dans le calcul.</p>
      <div class="estctl estnp"><button type="button" class="sec" id="estAll">Rétablir la sélection par défaut</button></div>
      <div class="tbl"><table id="estTable"><caption class="sr">Ventes comparables, à cocher pour les retenir dans l'estimation</caption>
        <thead><tr><th class="estcol-chk"><span class="sr">Retenir</span></th><th>Date</th><th>Adresse</th><th class="num">Surface</th><th class="num">Pièces</th><th class="num">Prix</th>
        <th class="num">€/m² à la date</th><th class="num">€/m² actualisé</th><th class="num">Distance</th><th>Part du poids</th></tr></thead><tbody></tbody></table></div>
      <p class="estbtns estnp"><button type="button" id="estPrint">Imprimer l'avis de valeur</button>
        <button type="button" class="sec" id="estCsv">Exporter les comparables (CSV)</button>
        <a class="btnlink" id="estInvest" href="#/investir">Analyser comme investissement</a></p>
      <details class="method" id="estMethod"><summary>Méthode et limites</summary>
        <p><b>Données</b> : ventes de logements publiées dans DVF (DGFiP, 5 dernières années), une seule vente de logement par mutation, dans le rayon choisi et du même type que le bien. Alsace-Moselle (57, 67, 68) et Mayotte (976) ne figurent pas dans DVF.</p>
        <p><b>Pondération</b> : chaque vente reçoit un poids égal au produit de quatre facteurs entre 0 et 1 : la distance (0,5 à la moitié du rayon, 0,2 au bord), l'écart de surface (nul au-delà de ±50 %), l'ancienneté (demi-vie de 2 ans) et l'écart de nombre de pièces (neutre si inconnu).</p>
        <p><b>Actualisation</b> : le prix au m² de chaque vente est ramené au dernier trimestre publié avec l'indice INSEE-Notaires de la zone (agglomération, département ou région selon la disponibilité).</p>
        <p><b>Estimation</b> : médiane pondérée des prix au m² actualisés × surface ; fourchette = quantiles pondérés 25 % et 75 %. Le nombre effectif est (Σ poids)² / Σ poids² : il mesure sur combien de ventes l'estimation repose réellement.</p>
        <p><b>Ventes atypiques</b> : une vente dont le prix au m² sort de 1,5 écart interquartile au-delà des quartiles des comparables est signalée (⚠) et écartée du calcul ; cochez-la pour la reprendre. Aucune vente ne peut peser plus de ${EST_POIDS_MAX * 100} % du poids total (davantage avec moins de 10 comparables : 2 / nombre de comparables).</p>
        <p><b>Étiquette DPE</b> : l'estimation de base mélange toutes les étiquettes. Si l'étiquette du bien est connue, un ajustement est proposé séparément : écart de prix au m² entre les ventes de son groupe (A–C, D–E ou F–G) et l'ensemble des ventes rattachées à un DPE, <b>à surface comparable</b> (et à quartier IRIS égal pour les agrégats de la commune), estimé par un modèle sur le logarithme du prix au m² (ventes atypiques exclues, erreurs types regroupées par adresse). Les médianes brutes des groupes ne sont plus comparées directement : les passoires sont plus souvent de petites surfaces, plus chères au m², ou dans d'autres quartiers. L'écart est mesuré sur les ventes du rayon quand il y est significatif, sinon sur les agrégats de la commune. Il n'est appliqué que si le groupe du bien et le groupe D–E comptent chacun au moins ${EST_VV_MIN} ventes, si l'écart avec les ventes D–E est statistiquement significatif (95 %) et de signe cohérent (décote pour F–G, prime pour A–C), et si les prix sont actualisés ; aucun coefficient forfaitaire n'est utilisé. Il faut aussi au moins ${EST_ADR_MIN} adresses distinctes par groupe (les logements d'un même immeuble ne sont pas indépendants). La fourchette ajustée combine celle de l'estimation et l'incertitude de cet écart (1,96 erreur type, en quadrature). L'écart est rapporté à la composition des étiquettes de la source (rayon ou commune) : si les comparables ont une autre composition (quartier plus ou moins riche en passoires), l'ajustement est approché. ${EST_RESERVE_CAUSALE} ${EST_NOTE_ETIQ}</p>
        <p><b>Limites</b> : l'indice reflète une tendance de zone, pas le quartier. L'état du bien, l'étage, l'exposition, l'extérieur, les travaux et les dépendances ne sont pas pris en compte. Ce n'est <u>pas une expertise</u>.</p>
      </details>
      <p class="estmention"><b>Avis de valeur indicatif fondé sur les ventes DVF ; ce n'est pas une expertise.</b></p>
    </div>`;
  if (typeof modeDetailleAppliquer === "function") modeDetailleAppliquer(); // bouton « Mode détaillé » créé après DOMContentLoaded
  const $e = id => document.getElementById(id);
  $e("estForm").addEventListener("submit", estSubmit);
  $e("estAdr").addEventListener("input", estOnInput);
  $e("estAdr").addEventListener("keydown", estOnKey);
  $e("estAdr").addEventListener("blur", () => setTimeout(estCloseList, 150));
  $e("estList").addEventListener("mousedown", e => { // mousedown : avant la perte de focus du champ
    const li = e.target.closest("li[data-i]");
    if (li) { e.preventDefault(); estPick(Number(li.dataset.i)); }
  });
  $e("estAll").addEventListener("click", () => { // sélection par défaut : ventes décochées recochées, ventes atypiques de nouveau écartées
    EstS.excl.clear(); EstS.incl.clear();
    document.querySelectorAll("#estTable .estchk").forEach(c => { c.checked = c.dataset.atyp !== "1"; });
    estRefresh();
  });
  $e("estTable").addEventListener("change", e => {
    const c = e.target.closest(".estchk");
    if (!c) return;
    const id = c.dataset.id;
    if (c.dataset.atyp === "1") { EstS.excl.delete(id); if (c.checked) EstS.incl.add(id); else EstS.incl.delete(id); }
    else if (c.checked) EstS.excl.delete(id); else EstS.excl.add(id);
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
  EstS.etiqCorr = estEtiqCorrection(p);
  estEtiqNoteMaj();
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
// Phrase sous le champ « Étiquette DPE » : lettre affichée par l'annonce et étiquette réelle (étiquette corrigée à la lecture du lien).
function estEtiqNoteMaj() {
  const n = document.getElementById("estEtiqNote"), c = EstS.etiqCorr;
  if (!n) return;
  n.textContent = c ? `Annonce : ${c.libelle}. Depuis juillet 2021, l'étiquette du DPE est la plus mauvaise des classes énergie et GES.` : "";
  n.hidden = !c;
}
function estOnEtiq() {
  const v = document.getElementById("estEtiq").value;
  if (EstS.etiqCorr && EstS.etiqCorr.etiq !== v) { EstS.etiqCorr = null; estEtiqNoteMaj(); } // étiquette choisie à la main
  if (!EstS.p || !EstS.data) return;
  EstS.p.etiq = v;
  if (!EstS.etiqCorr) { delete EstS.p.etiqAff; delete EstS.p.etiqGes; }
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
    surf, pieces, R: Number(document.getElementById("estR").value), excl: same ? [...EstS.excl] : [], incl: same ? [...EstS.incl] : [],
    etiq: document.getElementById("estEtiq").value, prix, adj: EstS.p ? EstS.p.adj !== false : true,
    vv: EstS.p && same ? EstS.p.vv || "" : "" }; // même bien : source de la valeur verte conservée dans le hash
  const corr = EstS.etiqCorr; // étiquette de l'annonce corrigée, champ inchangé : lettre affichée et classe GES gardées dans le hash
  if (corr && corr.etiq === p.etiq) { p.etiqAff = corr.affichee; p.etiqGes = corr.ges; }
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
  EstS.p = p; EstS.excl = new Set(p.excl); EstS.incl = new Set(p.incl || []);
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
    if (typeof mdetChoix !== "undefined") mdetChoix.clear(); // nouveau bien : blocs « Détails » selon le mode (simple ou détaillé)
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
// Les ventes atypiques (estMoteur) sont marquées sur les comparables ; le calcul (estRefresh) repasse par estMoteur avec les choix courants.
function estPondere(p, data) {
  EstS.comps = estMoteur(data.sales, { surf: p.surf, pieces: p.pieces, R: p.R }, { aujourdHui: new Date() }).comps;
  EstS.shown = estLignesAffichees(EstS.comps);
}
// Lignes du tableau : les EST_MAX_COMPARABLES ventes de plus fort poids, puis les ventes atypiques de rang plus lointain (sinon une
// vente atypique hors des premières lignes ne pourrait pas être recochée). comps : par poids décroissant (estMoteur).
const EST_ATYP_LIGNES_MAX = 20; // ventes atypiques lointaines ajoutées au tableau, au plus (les plus fort poids)
function estLignesAffichees(comps, max = EST_MAX_COMPARABLES, maxAtyp = EST_ATYP_LIGNES_MAX) {
  const l = comps || [], top = l.slice(0, max);
  return top.concat(l.slice(max).filter(s => s.atypique).slice(0, maxAtyp));
}
// Motif d'une vente hors du calcul : "décochée" (choix de l'utilisateur), "atypique" (écartée par défaut), "" (retenue).
function estMotifEcart(s, excl, incl) {
  if (excl.has(s.id)) return "décochée";
  return s.atypique && !incl.has(s.id) ? "atypique" : "";
}
// Vente retenue dans le calcul : non décochée et, si atypique, recochée à la main.
const estRetenue = s => !estMotifEcart(s, EstS.excl, EstS.incl);
const estLibEcart = s => ({ "décochée": "décochée", atypique: "écartée (atypique)" })[estMotifEcart(s, EstS.excl, EstS.incl)] || "écartée";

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
  const tb = document.querySelector("#estTable tbody");
  tb.innerHTML = EstS.shown.map((s, i) => {
    const lib = `${fmtDate(s.date)}, ${estAddr(s)}`;
    return `<tr data-id="${estEsc(s.id)}">
      <td class="estcol-chk" data-label="Retenir"><input type="checkbox" class="estchk" data-id="${estEsc(s.id)}"${s.atypique ? ` data-atyp="1"` : ""} aria-label="Retenir la vente du ${estEsc(lib)} dans l'estimation${s.atypique ? " (prix au m² atypique, écartée par défaut)" : ""}"></td>
      <td data-label="Date">${fmtDate(s.date)}</td>
      <td data-label="Adresse">${estEsc(estAddr(s))}</td>
      <td class="num" data-label="Surface">${estNum(s.surface)} m²</td>
      <td class="num" data-label="Pièces">${s.pieces ?? "–"}</td>
      <td class="num" data-label="Prix">${eur(s.prix)}</td>
      <td class="num" data-label="€/m² à la date">${eur(s.m2)}</td>
      <td class="num" data-label="€/m² actualisé">${s.m2Now ? eur(s.m2Now) : "–"}${s.atypique ? ` <span class="tag estatyp" title="Prix au m² hors de la plage habituelle des comparables (1,5 écart interquartile au-delà des quartiles) : écartée du calcul sauf si vous la cochez">⚠ atypique</span>` : ""}</td>
      <td class="num" data-label="Distance">${Math.round(s.dist)} m</td>
      <td data-label="Part du poids" class="estpoids"></td></tr>`;
  }).join("") || `<tr><td colspan="10">Aucune vente comparable dans ce rayon (même type, surface à ±50 %).</td></tr>`;
  const parId = new Map(EstS.shown.map(s => [String(s.id), s]));
  tb.querySelectorAll(".estchk").forEach(c => { const s = parId.get(c.dataset.id); c.checked = s ? estRetenue(s) : !EstS.excl.has(c.dataset.id); });
  const rep = document.getElementById("estReperes"), tk = EstS.token;
  if (rep && typeof verdictReperes === "function")
    verdictReperes({ insee: p.insee, ll: [p.lat, p.lon], type: p.type, el: rep, actif: () => tk === EstS.token && EstS.data === data, replier: true })
      .catch(err => { console.error("#estReperes", err); rep.innerHTML = ""; rep.hidden = true; });
  if (!EstS.map) estMapInit(); // avant estRefresh : il dessine les ventes sur la carte (sinon carte vide au premier rendu)
  estRefresh();
  setTimeout(() => { if (EstS.map) { EstS.map.invalidateSize(); EstS.map.fitBounds(L.latLng(p.lat, p.lon).toBounds(p.R * 2.2)); } }, 0);
}

// Recalcul en direct : résumé, lien Investir, hash, lignes et carte.
function estRefresh() {
  const p = EstS.p, data = EstS.data;
  if (!p || !data || !estActive()) return;
  const c = EstS.calc = estMoteur(data.sales, { surf: p.surf, pieces: p.pieces, R: p.R }, { aujourdHui: new Date(), excl: EstS.excl, incl: EstS.incl }).calc;
  const idxTxt = data.index
    ? `indice INSEE-Notaires ${p.type === "M" ? "maisons" : "appartements"}, ${data.idx.zone}${data.idx.national ? " (région non déterminée : indice national)" : ""}, valeurs au ${fmtQ(data.index.last.q)}${data.index.last.p ? " (provisoire)" : ""}${data.idx.note ? `. ${data.idx.note}` : ""}`
    : `indice INSEE indisponible (${estEsc(data.idxErr?.message || "?")})`;
  const warns = [...c.avertissements];
  if (data.failed) warns.push(`${data.failed} section${data.failed > 1 ? "s" : ""} cadastrale${data.failed > 1 ? "s" : ""} sur ${data.total} non lue${data.failed > 1 ? "s" : ""} dans DVF : résultats partiels.`);
  if (data.truncated) warns.push(`Zone très dense : seules les ${MAX_SECTIONS} sections cadastrales les plus proches ont été lues (ventes les plus éloignées absentes).`);
  if (data.regErr) warns.push(`Région de la commune indisponible (geo.api.gouv.fr) : indice choisi d'après le code INSEE seul (${data.idx.zone}).`);
  // Ajustement d'abord : la carte principale affiche l'estimation retenue (ajustée ou de base), comme l'onglet Marché de la fiche.
  const ajuste = estRefreshAdj();
  document.getElementById("estSummary").innerHTML = `
    ${warns.length ? `<div class="note orange estwarn">${warns.map(estEsc).join("<br>")}</div>` : ""}
    ${estCarteHtml(c, ajuste, { R: p.R, etiq: p.etiq, idxTxt })}
    <p class="hint estcount">Le tableau montre les ${Math.min(EstS.comps.length, EST_MAX_COMPARABLES)} comparables de plus fort poids sur ${EstS.comps.length} pondérés${EstS.shown.length > Math.min(EstS.comps.length, EST_MAX_COMPARABLES) ? `, plus ${EstS.shown.length - EST_MAX_COMPARABLES} vente${EstS.shown.length - EST_MAX_COMPARABLES > 1 ? "s" : ""} atypique${EstS.shown.length - EST_MAX_COMPARABLES > 1 ? "s" : ""} de rang plus lointain (à recocher au besoin ; ${EST_ATYP_LIGNES_MAX} au plus)` : ""} (${c.n} retenus dans le calcul) ; l'export CSV les contient tous.</p>`;
  estRefreshVerdict(ajuste);
  document.getElementById("estInvest").href = estLienInvestir(p, (ajuste || c).valeur);
  const parId = new Map(EstS.comps.map(s => [String(s.id), s]));
  // Part du poids total retenue dans le calcul (après plafond ; « écartée » sinon), barre relative à la plus forte part.
  const parts = new Map((c.parts || []).map(x => [String(x.id), x.part])), pmax = Math.max(1e-12, ...parts.values());
  document.querySelectorAll("#estTable tbody tr[data-id] td.estpoids").forEach(td => {
    const pt = parts.get(td.parentElement.dataset.id) || 0, sv = parId.get(td.parentElement.dataset.id);
    td.innerHTML = `<span class="estbar" aria-hidden="true"><i style="width:${Math.round(pt / pmax * 100)}%"></i></span> <span>${pt ? (pt * 100).toLocaleString("fr-FR", { maximumFractionDigits: 1 }) + " %" : sv ? estLibEcart(sv) : "écartée"}</span>`;
  });
  document.querySelectorAll("#estTable tbody tr[data-id]").forEach(tr => { const s = parId.get(tr.dataset.id); tr.classList.toggle("exc", s ? !estRetenue(s) : EstS.excl.has(tr.dataset.id)); });
  history.replaceState(null, "", estBuildHash({ ...p, excl: [...EstS.excl], incl: [...EstS.incl] }));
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
  let adj = a.adj.groupe ? a.adj : { ...a.adj, message: a.adj.message + " Choisissez l'étiquette dans le formulaire pour en tenir compte." };
  const corr = estCorrectionAjustement(estEtiqCorrection(p)); // étiquette de l'annonce corrigée qui change l'ajustement : signalée
  if (corr && adj.statut === "ok" && p.adj !== false) adj = { ...adj, message: `${corr} ${adj.message}` }; // ajustement appliqué seulement
  box.innerHTML = verdictAjustementHtml(adj, c, { appliquer: p.adj !== false, idChk: "estAdjChk",
    boutonRayon: !!a.rayonDispo && !!adj.groupe, replier: true }); // estimation ajustée reprise par la carte principale (estCarteHtml)
  if (focus) document.getElementById("estAdjChk")?.focus();
  return p.adj !== false ? estAppliquerAjustement(c, adj) : null;
}
// Verdict d'annonce : prix saisi comparé à l'estimation retenue (ajustée si l'ajustement est appliqué).
function estRefreshVerdict(ajuste) {
  const p = EstS.p, c = EstS.calc, box = document.getElementById("estVdRes");
  if (!box || !p || typeof verdictResultatHtml !== "function") return;
  const signaux = verdictSignaux({ etiq: p.etiq, dep: estDepartement(p.insee), correction: estEtiqCorrection(p) });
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
    const exc = !estRetenue(s), top = shown.has(s.id);
    L.circleMarker(s.pos, { radius: top ? 6 : 4, weight: 1, color: "#fff", fillColor: exc ? "#9aa4b2" : top ? "#eb8235" : "#f4c79a", fillOpacity: .9 })
      .bindTooltip(`${fmtDate(s.date)} · ${estEsc(estAddr(s))} · ${s.surface} m² · ${eur(s.prix)} (${eur(s.m2Now || s.m2)}/m²)${exc ? " · " + estLibEcart(s) : ""}`).addTo(EstS.layer);
  }
  L.circleMarker([p.lat, p.lon], { radius: 9, weight: 2, color: "#fff", fillColor: cssVar("--carte", "#1f6feb"), fillOpacity: 1 }).bindTooltip(estEsc(p.adresse || "Bien à estimer")).addTo(EstS.layer);
}

// ---- Export CSV et impression ----
function estCsv() {
  if (typeof downloadCsv !== "function") return;
  const parts = new Map(((EstS.calc && EstS.calc.parts) || []).map(x => [String(x.id), x.part]));
  downloadCsv("comparables-estimation.csv", [
    { h: "Exclue", get: s => estRetenue(s) ? "non" : s.atypique && !EstS.excl.has(s.id) ? "oui (atypique)" : "oui" }, { h: "Date de vente", get: s => s.date },
    { h: "Numéro", get: s => s.numero || "" }, { h: "Voie", get: s => s.voie || "" }, { h: "Type", get: s => s.type },
    { h: "Surface (m²)", get: s => s.surface }, { h: "Pièces", get: s => s.pieces ?? "" }, { h: "Prix de vente (€)", get: s => Math.round(s.prix) },
    { h: "€/m² à la date", get: s => Math.round(s.m2) }, { h: "€/m² actualisé", get: s => s.m2Now ? Math.round(s.m2Now) : "" },
    { h: "Distance (m)", get: s => Math.round(s.dist) }, { h: "Part du poids retenu (%)", get: s => Math.round((parts.get(String(s.id)) || 0) * 1000) / 10 },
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

if (typeof module !== "undefined") module.exports = { estParseQuery, estBuildHash, estEtiqAnnonce, estEtiqCorrection, estCorrectionAjustement, estPoids, estQuantilePondere, estCalcul, estLienInvestir,
  estArrondiMille, estEnTeteHtml, estCarteHtml, estDepartement, estLirePrix, estMoteur, estGroupeEtiq, estGroupesCommune, estGroupesRayon, estAjustementDpe,
  estChoisirAjustement, estAppliquerAjustement, estModeleDe, estContraste, estErreurs, estPlafonnerPoids, estPartMax, estBornesAtypiques, estLignesAffichees, estMotifEcart, EST_POIDS_MAX, EST_ATYP_MIN, EST_RAYONS, EST_MAX_COMPARABLES, EST_VV_MIN, EST_NOTE_ETIQ,
  EST_RESERVE_CAUSALE };
