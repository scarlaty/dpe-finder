// FICHIER GÉNÉRÉ par scripts/extension/sync.js à partir de js/parse.js : ne pas modifier à la main.
// Extraction des critères DPE depuis le texte d'une annonce immobilière copiée-collée.
// Logique pure : aucune dépendance DOM.

// Nombre FR : « 1 230 », « 64,5 », « 245 » (espaces déjà normalisés en espaces simples).
const PARSE_N = "\\d{1,3}(?: \\d{3})+(?:[.,]\\d+)?|\\d+(?:[.,]\\d+)?";
const PARSE_M2 = "(?:m\\s?[²2]|㎡|m[èe]tres?\\s+carr[ée]s?)";
const PARSE_PARC = /(terrain|jardin|parcelle|terrasse|balcon|cave|garage|sous-sol|grenier|combles|v[ée]randa|d[ée]pendance)/i;
// Surface d'une pièce (et non du logement) : « séjour de 30 m² », « séjour 30 m² » ; « 3 chambres 92 m² » reste valide.
const PARSE_PIECE_DE = /(?:s[ée]jour|chambres?|pi[èe]ce\s+de\s+vie|cuisine|salon|salle\s+de\s+bains?|bureau|entr[ée]e)\s*(?:de\s+|d'|:\s*)$/i;
const PARSE_PIECE_SEUL = /(?<!\d\s?)(?:s[ée]jour|chambres?|pi[èe]ce\s+de\s+vie|cuisine|salon|salle\s+de\s+bains?|bureau|entr[ée]e)\s*$/i;

// « 1 230,5 » -> 1230.5
function parseNum(s) {
  const n = parseFloat(String(s).replace(/ /g, "").replace(",", "."));
  return Number.isFinite(n) ? n : null;
}

// Normalise espaces insécables / fins, retours chariot.
function parseNormalize(text) {
  return String(text == null ? "" : text)
    .replace(/[\u00a0\u202f\u2009\u2007\u2002\u2003]/g, " ")
    .replace(/\r/g, "")
    .replace(/[ \t]+/g, " ");
}

// Unités d'une consommation (« kWh/m²/an », « kWhEP/m².an », « kWh ») et d'émissions (« kg CO2/m²/an », « kgéqCO2/m² »),
// éventuellement répétées sur la borne basse d'une fourchette (« 181 kWh/m² à 250 kWh/m² »).
const PARSE_U_KWH = "kwh\\s*(?:ep|ef)?\\s*(?:(?:/|\\.)?\\s*" + PARSE_M2 + ")?(?:\\s*(?:/|\\.|par)\\s*an\\b)?";
const PARSE_U_KG = "kg\\s*(?:[ée]q\\.?\\s*)?(?:co\\s*[2₂]?\\s*(?:[ée]q\\.?)?)?\\s*(?:(?:/|\\.)?\\s*" + PARSE_M2 + ")?(?:\\s*(?:/|\\.|par)\\s*an\\b)?";
// Séparateur d'une fourchette « X à Y », « X - Y », « X – Y » (« entre X et Y » à part ; « X/Y » n'en est pas une).
const PARSE_FOURCH_SEP = "(?:à|a(?![A-Za-zÀ-ÿ])|-|–|—)";

// Le nombre v, écrit en t[debut, fin) (fin : après son unité), est-il une borne de fourchette (« entre 181 et 250 kWh/m²/an »,
// « 181 à 250 kWh », « 181-250 kWh », « 181 kWh/m² à 250 kWh/m² ») plutôt qu'une valeur exacte ? Borne haute : un nombre X juste
// avant le séparateur (seules l'unité et une parenthèse fermante peuvent s'intercaler : « D (181) à 250 kWh »). Borne basse : un
// nombre Y juste après le séparateur, suivi de l'unité uniteY (motif ; "" : aucune exigée). Plausibilité : X < Y et, hors
// « entre X et/à Y », X nul ou au moins le quart de Y et non précédé d'un libellé d'autre chose (lot, surface, étage, réf.,
// pièces…) : « T3 - 230 kWh », « 2 - 230 kWh », « Surface 120 - 230 kWh » restent des valeurs exactes. Deux valeurs pleines
// séparées par « à » ou un tiret (« 120 kWh/m²/an à 200 kWh/m²/an ») sont prises pour une fourchette. unite : motif de l'unité
// répétée sur la borne basse.
const PARSE_FOURCH_LIBELLE = /(?:\blot|surface|superficie|[ée]tage|\br[ée]f\.?|r[ée]f[ée]rence|n°|num[ée]ro|pi[èe]ces?|chambres?)\s*:?\s*$/i;
function parseBorneFourchette(t, debut, fin, v, unite, uniteY) {
  const plausible = (x, y, entre) => x != null && y != null && x >= 0 && x < y && (entre || x === 0 || x * 4 >= y);
  const avant = t.slice(Math.max(0, debut - 80), debut);
  const sep = "(?:" + unite + ")?\\s*[)\\]]?\\s*";
  const reA = new RegExp("(?:\\bentre\\s+(" + PARSE_N + ")\\s*" + sep + "(?:et|" + PARSE_FOURCH_SEP + ")|(?<![A-Za-zÀ-ÿ\\d.,])(" + PARSE_N + ")\\s*" + sep + PARSE_FOURCH_SEP + ")\\s*$", "i");
  const mA = reA.exec(avant);
  if (mA) {
    const entreA = mA[1] != null, x = parseNum(entreA ? mA[1] : mA[2]);
    if (plausible(x, v, entreA) && (entreA || !PARSE_FOURCH_LIBELLE.test(avant.slice(0, mA.index)))) return true;
  }
  const entre = /\bentre\s+$/i.test(t.slice(Math.max(0, debut - 20), debut));
  if (!entre && PARSE_FOURCH_LIBELLE.test(avant)) return false;
  const reP = new RegExp("^(?:\\s*(?:/|\\.|par)\\s*an\\b)?\\s*[)\\]]?\\s*" + (entre ? "(?:et|" + PARSE_FOURCH_SEP + ")" : PARSE_FOURCH_SEP) + "\\s*(" + PARSE_N + ")(?![\\d.,])" + (uniteY ? "\\s*(?:" + uniteY + ")" : ""), "i");
  const mP = reP.exec(t.slice(fin, fin + 80));
  return !!(mP && plausible(v, parseNum(mP[1]), entre));
}

// Classe A-G (majuscule) après un mot-clé, éventuellement suivie d'une valeur entre parenthèses. Une borne de fourchette
// (« D (181 à 250 kWh) », « D (181-250) ») n'est pas une valeur : val null.
function parseLetter(t, keywords) {
  const re = new RegExp("(?:" + keywords + ")\\s*[:=\\-–]?\\s*(?:classe\\s*)?[(\\[]?\\s*([A-G])(?![\\w'’])(?:\\s*[)\\]]?\\s*[(\\[]\\s*(" + PARSE_N + "))?", "gi");
  let m;
  while ((m = re.exec(t))) {
    if (!/^[A-G]$/.test(m[1])) continue;
    let val = m[2] ? parseNum(m[2]) : null;
    if (val != null) {
      const fin = m.index + m[0].length, u = PARSE_U_KWH + "|" + PARSE_U_KG;
      const mU = new RegExp("^\\s*(?:" + u + ")", "i").exec(t.slice(fin));
      if (parseBorneFourchette(t, fin - m[2].length, fin + (mU ? mU[0].length : 0), val, u, "")) val = null;
    }
    return { letter: m[1], val };
  }
  return null;
}

// ---- Prix de vente ----
// Nombre d'un prix : milliers séparés par une espace, un point ou une apostrophe (« 1 250 000 », « 245.000 », « 1'250'000 »),
// sinon nombre simple avec décimale éventuelle (« 245000 », « 1,25 » devant M€, « 245.5 » devant k€).
const PARSE_PRIX_N = "\\d{1,3}(?:[ .'’]\\d{3})+(?:,\\d+)?|\\d+(?:[.,]\\d+)?";
const PARSE_PRIX_MIN = 10000, PARSE_PRIX_MAX = 30000000; // bornes d'un prix de logement plausible (en €)
// Annonce dont le prix n'est pas celui d'un bien libre en pleine propriété : aucun prix lu.
const PARSE_PRIX_HORS = /\bviager\b|\bbouquet\b[^.]{0,80}\brente\b|\brente\b[^.]{0,80}\bbouquet\b|nue[- ]propri[ée]t[ée]|\busufruit\b|mise\s+[àa]\s+prix|\bench[èe]res?\b/i;
// Offre de location : mot de location dans l'en-tête (avant le premier montant) et aucun mot de vente dans l'annonce. Ailleurs, « location
// saisonnière autorisée » ou « actuellement en location » n'annulent pas le prix (les loyers sont écartés montant par montant).
const PARSE_PRIX_LOUER = /(?<!\p{L})[àa]\s+louer(?!\p{L})|(?<!\p{L})location(?![- ]vente)(?!\p{L})/iu;
const PARSE_PRIX_VENTE = /(?<!\p{L})(?:[àa]\s+vendre|vente|vendu|prix|fai|hai|honoraires|net\s+vendeur)(?!\p{L})/iu;
// Contexte (même membre de phrase, avant le montant) d'un montant qui n'est pas le prix : loyer, charges, taxe, honoraires seuls…
const PARSE_PRIX_AVANT_KO = /(?:loyer|charges?|taxe|fonci[èe]re|honoraires|commission|frais|d[ée]penses?|[ée]nergie|consommation|co[ûu]t|budget|d[ée]p[ôo]t|caution|garantie|revenus?|rentabilit|provision|mensualit|cr[ée]dit|apport|fourchette|\bentre\b|\bdont\b|ancien\s+prix|prix\s+initial|avant\s+baisse|[ée]conomi|au\s+m(?:\s?[²2]|[èe]tre)|\/\s*m\s?[²2]|r[ée]nov|mobilier|\bPTZ\b|\bpr[êe]ts?\b|\bvaleur\b|subvention|\baides?\b|acqu[ée]rir\s+(?:le|la|les|un|une)\s+(?:garage|parking|box|cave|place))/i;
// Mots qui n'écartent le montant que s'ils le précèdent immédiatement (« parking : 15 000 € », mais « avec cave et parking » plus loin
// dans la phrase reste possible) : dépendance vendue à part, travaux, baisse, estimation. Plusieurs qualificatifs possibles (« parking en
// sus : »). Une dépendance comprise dans le prix (« appartement + parking 260 000 € », « avec garage ») n'écarte pas le montant.
const PARSE_PRIX_JUSTE_AVANT_KO = /(?<![+&]\s*|avec\s+|et\s+)(?:parking|garage|box|cave|place|travaux(?:\s+[àa]\s+pr[ée]voir)?|baisse(?:\s+de)?|estimation|estim[ée]e?)(?:\s*(?:[:=–-]|en\s+sus|en\s+option|de|d'environ|d'|à|a|seule?|environ))*\s*$/i;
// Juste après le montant : périodicité (loyer, charges), prix au m², montant accessoire.
const PARSE_PRIX_APRES_KO = /^\s*(?:ht\b\s*)?(?:\/|par\b|le\b|du\b|de\s+l'|chaque\b)\s*(?:mois|m\s?[²2]|m[èe]tre|an\b|ann[ée]e|trimestre|semaine|nuit|jour)|^\s*(?:hc|cc|c\.c\.|charges?|mensuel|annuel|de\s+charges|de\s+taxe|de\s+frais|d'honoraires|de\s+travaux|en\s+sus|en\s+plus|en\s+option|suppl)/i;
// Prix « frais d'agence inclus » (affiché au public), à préférer à un prix net vendeur cité à côté.
const PARSE_PRIX_FAI = /\b(?:FAI|HAI|TTC\s+FAI)\b|honoraires?\s+(?:d'agence\s+)?inclus|frais\s+d'agence\s+inclus|charge\s+acqu[ée]reur\s+incluse?/i;
const PARSE_PRIX_NET = /net\s+vendeur|hors\s+honoraires|honoraires\s+exclus|\bHH\b/i;

// « 1 250 000 » -> 1250000 ; « 245.000 » -> 245000 ; « 1,25 » -> 1.25 ; « 245.5 » -> 245.5.
function parsePrixNum(s) {
  const t = String(s).trim();
  const m = /^\d{1,3}((?:[ .'’]\d{3})+)(?:,(\d+))?$/.exec(t);
  const n = m ? Number(t.replace(/,\d+$/, "").replace(/[ .'’]/g, "") + (m[2] ? "." + m[2] : "")) : Number(t.replace(",", "."));
  return Number.isFinite(n) ? n : null;
}

// Prix de vente d'une annonce (texte normalisé par parseNormalize) → nombre en € (entier) ou null (voir parsePrixDetail).
function parsePrix(t) { return parsePrixDetail(t).prix; }

// Prix de vente d'une annonce → { prix, net } (entiers en €, ou null).
// Formats : « 245 000 € », « 245000€ », « 245 000 euros », « Prix : 1 250 000 € », « 245 k€ », « 1,25 M€ », « Prix : 89000 FAI ».
// Écartés : loyers et charges (« €/mois », « CC »), taxe foncière, prix au m², honoraires seuls, fourchettes « entre … et … »,
// annonces en viager, nue-propriété, enchères ou location. Montant hors 10 000 – 30 000 000 € ignoré.
// Plusieurs prix : celui « FAI / honoraires inclus » d'abord, puis celui introduit par « prix », puis le plus grand ; un prix net vendeur
// (hors honoraires) n'est retenu comme prix qu'à défaut d'autre. net : prix net vendeur explicitement cité (plus proche des prix DVF,
// qui excluent en général les honoraires à la charge de l'acquéreur), seulement s'il est inférieur au prix retenu. Plusieurs lots
// (« Lot 1 : … Lot 2 : … ») : aucun prix.
function parsePrixDetail(t) {
  t = String(t == null ? "" : t);
  const rien = { prix: null, net: null };
  if (!t.trim() || PARSE_PRIX_HORS.test(t)) return rien;
  const iMontant = t.search(/\d\s*(?:k|M)?\s*(?:€|euros?\b)/i); // en-tête : avant le premier montant, 60 caractères au plus
  if (PARSE_PRIX_LOUER.test(t.slice(0, Math.min(60, iMontant < 0 ? 60 : iMontant))) && !PARSE_PRIX_VENTE.test(t)) return rien;
  if ((t.match(/\blot\s*(?:n°\s*)?\d+\s*:/gi) || []).length >= 2) return rien;
  const cands = [];
  const add = (m, num, mult, idxNum) => {
    let v = parsePrixNum(num);
    if (v == null) return;
    v *= mult;
    if (!(v >= PARSE_PRIX_MIN && v <= PARSE_PRIX_MAX)) return;
    const fin = m.index + m[0].length;
    // Membre de phrase avant le montant (coupé aux fins de ligne, puces, points-virgules et points suivis d'une espace).
    const avant = t.slice(Math.max(0, idxNum - 60), idxNum).split(/\n|[;|•·,()]|\.\s|\s[–—-]\s|!|\?|\bsoit\b/i).pop();
    const apres = t.slice(fin, fin + 40), apresProche = apres.split(/\n|[;|•·,]|\.\s|\d/)[0];
    // Qualificatif du montant : celui qui le suit immédiatement, sinon le plus proche avant lui (« 336 000 € FAI (320 000 € hors honoraires) »).
    const dernier = (re, s) => { let i = -1; for (const x of s.matchAll(new RegExp(re.source, "gi"))) i = x.index; return i; };
    const fA = PARSE_PRIX_FAI.test(apresProche), nA = PARSE_PRIX_NET.test(apresProche);
    const lf = dernier(PARSE_PRIX_FAI, avant), ln = dernier(PARSE_PRIX_NET, avant);
    const fai = fA || nA ? fA : lf > ln, net = fA || nA ? nA && !fA : ln > lf;
    // Les mentions d'honoraires qui qualifient le prix (« honoraires inclus », « hors honoraires ») ne l'écartent pas.
    const avantNeutre = avant.replace(/honoraires?\s+(?:d'agence\s+)?(?:inclus|exclus)|hors\s+honoraires|frais\s+d'agence\s+inclus|charge\s+(?:de\s+l'|des?\s+)?acqu[ée]reurs?\s+incluse?|net\s+vendeur/gi, " ");
    if (PARSE_PRIX_AVANT_KO.test(avantNeutre) || PARSE_PRIX_JUSTE_AVANT_KO.test(avantNeutre) || PARSE_PRIX_APRES_KO.test(apres)) return;
    const kw = /\bprix\b|\bvendu\b|[àa]\s+vendre|\bvente\b/i.test(avant);
    if (!cands.some(c => c.idx === idxNum)) cands.push({ v: Math.round(v), idx: idxNum, fai, net: net && !fai, kw });
  };
  const mult = u => /^m/i.test(u) ? 1e6 : /^k/i.test(u) ? 1e3 : 1;
  // Montant suivi d'une devise : « 245 000 € », « 245 k€ », « 1,25 M€ », « 245 000 euros », « 1,2 million d'euros ».
  const reDev = new RegExp("(?<![\\d.,'’])(" + PARSE_PRIX_N + ")\\s*(k|M|millions?(?:\\s+d')?|mds?)?\\s*(?:€|euros?\\b|eur\\b)", "gi");
  for (const m of t.matchAll(reDev)) {
    if (/^mds?$/i.test(m[2] || "")) continue; // milliards : pas un logement
    add(m, m[1], mult(m[2] || ""), m.index);
  }
  // « Prix : 89000 FAI », « Prix de vente 245 000 » (sans devise) : nombre introduit par « prix », sans unité de surface ni %.
  const reKw = new RegExp("\\bprix(?:\\s+de\\s+vente)?(?:\\s+(?:FAI|HAI|net\\s+vendeur|honoraires\\s+inclus))?\\s*[:=]?\\s*(" + PARSE_PRIX_N + ")(?!\\s*(?:[kKM]\\s*€|millions?|€|euros?\\b|eur\\b|%|m\\s?[²2]|m[èe]tres?|kwh|kg|[\\d.,]))", "gi");
  for (const m of t.matchAll(reKw)) add(m, m[1], 1, m.index + m[0].lastIndexOf(m[1]));
  if (!cands.length) return rien;
  // Sans mot-clé ni mention FAI (rang 2), le plus grand montant l'emporte : un montant accessoire cité avant le prix (travaux réalisés,
  // terrain seul, dépendance) est en général plus petit que le prix du logement.
  const rang = c => c.net ? 3 : c.fai ? 0 : c.kw ? 1 : 2;
  cands.sort((a, b) => rang(a) - rang(b) || (rang(a) === 2 ? b.v - a.v : 0) || a.idx - b.idx);
  const prix = cands[0].v, net = cands.find(c => c.net && c.v < prix);
  return { prix, net: net ? net.v : null };
}

function parseAnnonce(text) {
  const values = {};
  try {
    const t = parseNormalize(text);
    if (!t.trim()) return { values: {}, found: [] };

    // N° de DPE ADEME (13 caractères)
    const mNum = t.match(/\b(\d{4}[A-Z]\d{7}[A-Z])\b/i);
    if (mNum) values.numero = mNum[1].toUpperCase();

    // Consommation : valeur avec unité kWh/m². Une borne de fourchette (« entre 181 et 250 kWh/m²/an », recopiée de l'échelle du
    // DPE) n'est pas la valeur du DPE : ignorée (la classe donne la plage) ; une valeur exacte écrite ailleurs reste lue.
    let conso = null;
    const reC = new RegExp("(?<![\\d.,])(" + PARSE_N + ")\\s*kwh\\s*(ep|ef)?\\s*(?:/|\\.)?\\s*" + PARSE_M2, "ig");
    let cFallback = null, cEp = null;
    for (const m of t.matchAll(reC)) {
      const suffix = (m[2] || "").toLowerCase();
      const before = t.slice(Math.max(0, m.index - 30), m.index);
      if (suffix === "ef" || /finale/i.test(before)) continue; // énergie finale : pas la valeur du DPE
      if (parseBorneFourchette(t, m.index, m.index + m[0].length, parseNum(m[1]), PARSE_U_KWH, "kwh")) continue;
      if (suffix === "ep") { cEp = parseNum(m[1]); break; }
      if (cFallback == null) cFallback = parseNum(m[1]);
    }
    conso = cEp != null ? cEp : cFallback;
    // Émissions : kg CO2 / m² (bornes de fourchette ignorées, comme pour la consommation)
    let ges = null;
    const reG = new RegExp("(?<![\\d.,])(" + PARSE_N + ")\\s*kg\\s*(?:[ée]q\\.?\\s*)?co\\s*[2₂]?\\s*(?:[ée]q\\.?)?\\s*(?:/|\\.)?\\s*" + PARSE_M2, "ig");
    for (const m of t.matchAll(reG)) {
      if (parseBorneFourchette(t, m.index, m.index + m[0].length, parseNum(m[1]), PARSE_U_KG, "kg")) continue;
      ges = parseNum(m[1]); break;
    }

    // Étiquettes (la valeur entre parenthèses sert de repli)
    const dpe = parseLetter(t, "\\bDPE\\b|classe\\s+[ée]nergie|[ée]tiquette\\s+[ée]nergie|consommation\\s+[ée]nerg[ée]tique|performance\\s+[ée]nerg[ée]tique");
    const gesL = parseLetter(t, "\\bGES\\b|gaz\\s+[àa]\\s+effet\\s+de\\s+serre");
    if (dpe) { values.etiq = dpe.letter; if (conso == null && dpe.val != null) conso = dpe.val; }
    if (gesL) { values.etiqGes = gesL.letter; if (ges == null && gesL.val != null) ges = gesL.val; }
    if (conso != null && conso > 0 && conso < 2000) values.conso = String(conso);
    if (ges != null && ges > 0 && ges < 600) values.ges = String(ges);

    // Coût annuel : fourchette avec contexte énergie / par an
    const reCout = [
      new RegExp("entre\\s+(" + PARSE_N + ")\\s*(?:€|euros?)?\\s+et\\s+(" + PARSE_N + ")\\s*(?:€|euros?)", "ig"),
      new RegExp("(?<![\\d.,])(" + PARSE_N + ")\\s*(?:€|euros?)?\\s*(?:-|–|à)\\s*(" + PARSE_N + ")\\s*(?:€|euros?)\\s*(?:/|par)\\s*an", "ig"),
    ];
    for (const re of reCout) {
      let m;
      while ((m = re.exec(t))) {
        const ctx = t.slice(Math.max(0, m.index - 200), m.index + m[0].length + 30);
        if (!/d[ée]penses?|[ée]nergie|consommation/i.test(ctx)) continue;
        if (/charges|taxe|copropri|fonci[èe]re/i.test(t.slice(Math.max(0, m.index - 40), m.index))) continue;
        const a = Math.round(parseNum(m[1])), b = Math.round(parseNum(m[2]));
        if (a > 0 && b >= a && b < 20000) { values.coutMin = String(a); values.coutMax = String(b); break; }
      }
      if (values.coutMin) break;
    }

    // Surface habitable : libellé explicite, sinon première surface plausible hors terrain/jardin…
    let surf = null;
    const mS = t.match(new RegExp("surface\\s+(?:habitable|loi\\s+carrez|carrez)[^\\d]{0,25}?(" + PARSE_N + ")", "i"))
      || t.match(new RegExp("(?<![\\d.,/])(" + PARSE_N + ")\\s*" + PARSE_M2 + "\\s+(?:habitables?|loi\\s+carrez|carrez)", "i"))
      || t.match(new RegExp("habitable[^\\d]{0,15}?(" + PARSE_N + ")\\s*" + PARSE_M2, "i"))
      || t.match(new RegExp("(?<!\\w)surface\\s*:?\\s*(" + PARSE_N + ")\\s*" + PARSE_M2, "i"));
    if (mS) surf = parseNum(mS[1]);
    if (surf == null || surf >= 1000 || surf < 5) {
      surf = null;
      const re = new RegExp("(?<![\\d.,/])(" + PARSE_N + ")\\s*" + PARSE_M2 + "(?![\\w²])", "ig");
      let m;
      while ((m = re.exec(t))) {
        const v = parseNum(m[1]);
        if (v == null || v >= 1000 || v < 8) continue;
        const before = t.slice(Math.max(0, m.index - 30), m.index).split(/[\n;|•·,]|m\s?[²2]/i).pop();
        const after = t.slice(m.index + m[0].length, m.index + m[0].length + 20);
        if (PARSE_PARC.test(before) || PARSE_PIECE_DE.test(before) || PARSE_PIECE_SEUL.test(before) || /^\s*(?:de\s+|d')?(terrain|jardin|parcelle|terrasse|balcon|cave|garage)/i.test(after)) continue;
        surf = v; break;
      }
    }
    if (surf != null) values.surf = String(surf);

    // Codes postaux : ceux entre parenthèses d'abord, sinon les 5 chiffres plausibles
    const okCp = s => /^((0[1-9]|[1-8]\d|9[0-5]|2[AB])\d{3}|97[1-6]\d{2})$/i.test(s);
    let cps = [...t.matchAll(/\((\d{5})\)/g)].map(m => m[1]).filter(okCp);
    if (!cps.length) {
      for (const m of t.matchAll(/(?<![\w€.,])(\d{5})(?![\w.,]?\d)/g)) {
        const before = t.slice(Math.max(0, m.index - 20), m.index);
        const after = t.slice(m.index + 5, m.index + 12);
        if (/(?:r[ée]f(?:[ée]rence)?|mandat|lot|prix|n°|annonce)\W{0,4}[\w-]{0,12}\W{0,3}$/i.test(before) || /€\s*$/.test(before)) continue;
        if (/^\s*(?:€|euros?\b|m(?:[2²]|(?!\p{L}))|kwh|kg)/iu.test(after)) continue;
        if (okCp(m[1])) cps.push(m[1]);
      }
    }
    cps = [...new Set(cps)].slice(0, 5);
    if (cps.length) values.loc = cps.join(", ");

    // Type de bien : le mot-clé apparaissant en premier l'emporte
    const iApp = t.search(/\b(appartement|studio|duplex|triplex|loft)\b|\b[TF][1-7]\b/i);
    const iMai = t.search(/\b(maison|villa|pavillon|long[èe]re)\b/i);
    if (iApp >= 0 || iMai >= 0) {
      values.type = (iMai < 0 || (iApp >= 0 && iApp < iMai)) ? "appartement" : "maison";
    }

    // Prix de vente (sert au verdict d'annonce ; reste dans le navigateur)
    const px = parsePrixDetail(t);
    if (px.prix != null) values.prix = String(px.prix);
    if (px.net != null) values.prixNet = String(px.net);

  } catch (e) {
    // Jamais d'exception : on renvoie ce qui a été trouvé.
  }
  return { values, found: Object.keys(values) };
}

if (typeof module !== "undefined") module.exports = { parseAnnonce, parsePrix, parsePrixDetail, parsePrixNum };
