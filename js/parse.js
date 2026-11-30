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

// Classe A-G (majuscule) après un mot-clé, éventuellement suivie d'une valeur entre parenthèses.
function parseLetter(t, keywords) {
  const re = new RegExp("(?:" + keywords + ")\\s*[:=\\-–]?\\s*(?:classe\\s*)?[(\\[]?\\s*([A-G])(?![\\w'’])(?:\\s*[)\\]]?\\s*[(\\[]\\s*(" + PARSE_N + "))?", "gi");
  let m;
  while ((m = re.exec(t))) {
    if (/^[A-G]$/.test(m[1])) return { letter: m[1], val: m[2] ? parseNum(m[2]) : null };
  }
  return null;
}

function parseAnnonce(text) {
  const values = {};
  try {
    const t = parseNormalize(text);
    if (!t.trim()) return { values: {}, found: [] };

    // N° de DPE ADEME (13 caractères)
    const mNum = t.match(/\b(\d{4}[A-Z]\d{7}[A-Z])\b/i);
    if (mNum) values.numero = mNum[1].toUpperCase();

    // Consommation : valeur avec unité kWh/m²
    let conso = null;
    const reC = new RegExp("(?<![\\d.,])(" + PARSE_N + ")\\s*kwh\\s*(ep|ef)?\\s*(?:/|\\.)?\\s*" + PARSE_M2, "ig");
    let cFallback = null, cEp = null;
    for (const m of t.matchAll(reC)) {
      const suffix = (m[2] || "").toLowerCase();
      const before = t.slice(Math.max(0, m.index - 30), m.index);
      if (suffix === "ef" || /finale/i.test(before)) continue; // énergie finale : pas la valeur du DPE
      if (suffix === "ep") { cEp = parseNum(m[1]); break; }
      if (cFallback == null) cFallback = parseNum(m[1]);
    }
    conso = cEp != null ? cEp : cFallback;
    // Émissions : kg CO2 / m²
    let ges = null;
    const mG = t.match(new RegExp("(?<![\\d.,])(" + PARSE_N + ")\\s*kg\\s*(?:[ée]q\\.?\\s*)?co\\s*[2₂]?\\s*(?:[ée]q\\.?)?\\s*(?:/|\\.)?\\s*" + PARSE_M2, "i"));
    if (mG) ges = parseNum(mG[1]);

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

  } catch (e) {
    // Jamais d'exception : on renvoie ce qui a été trouvé.
  }
  return { values, found: Object.keys(values) };
}

if (typeof module !== "undefined") module.exports = { parseAnnonce };
