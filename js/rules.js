// Règles métier DPE : interdiction de location, validité, score, confiance, élargissement.
// Logique pure : aucune dépendance DOM.

const RULES_OUTREMER = ["971", "972", "973", "974", "976"];
const RULES_LETTRES = "ABCDEFG";

function rulesFmtDate(d) {
  const p = n => String(n).padStart(2, "0");
  return `${p(d.getDate())}/${p(d.getMonth() + 1)}/${d.getFullYear()}`;
}

// Date locale depuis « AAAA-MM-JJ[...] » ou toute chaîne/Date ; null si invalide.
function rulesParseDate(s) {
  if (!s) return null;
  if (s instanceof Date) return isNaN(s) ? null : s;
  const m = String(s).match(/^(\d{4})-(\d{2})-(\d{2})/);
  const d = m ? new Date(+m[1], +m[2] - 1, +m[3]) : new Date(s);
  return isNaN(d) ? null : d;
}

function rulesNum(v) {
  if (v == null || v === "") return null;
  const n = parseFloat(String(v).replace(",", "."));
  return Number.isFinite(n) ? n : null;
}

// Interdiction de louer (loi Climat et Résilience) + gel des loyers F/G.
function rentalStatus(etiquette, codeDepartement, today = new Date()) {
  const e = String(etiquette || "").trim().toUpperCase();
  if (!/^[A-G]$/.test(e)) {
    return { level: "inconnu", label: "Étiquette inconnue", detail: "Sans étiquette DPE valide, les règles de location ne peuvent pas être évaluées." };
  }
  const om = RULES_OUTREMER.includes(String(codeDepartement || "").trim());
  const echeances = om
    ? { G: new Date(2028, 0, 1), F: new Date(2031, 0, 1) }
    : { G: new Date(2025, 0, 1), F: new Date(2028, 0, 1), E: new Date(2034, 0, 1) };
  const gel = (e === "F" || e === "G")
    ? ` Les loyers sont gelés (pas de hausse à la relocation ni au renouvellement) depuis le ${om ? "01/07/2024" : "24/08/2022"}.`
    : "";
  const portee = " S'applique aux nouveaux baux et aux renouvellements.";
  const dl = echeances[e];
  if (!dl) return { level: "ok", label: "Location autorisée", detail: "Aucune interdiction de location liée à cette étiquette." + gel };
  const an = dl.getFullYear();
  if (today >= dl) {
    return { level: "interdit", label: `Location interdite depuis ${an}`, detail: `Un logement classé ${e} est considéré comme indécent depuis le ${rulesFmtDate(dl)}.${portee}${gel}` };
  }
  const limite = new Date(today.getTime()); limite.setFullYear(limite.getFullYear() + 3);
  const level = dl <= limite ? "bientot" : "ok";
  return {
    level,
    label: level === "bientot" ? `Location interdite en ${an}` : "Location autorisée",
    detail: `Un logement classé ${e} sera interdit à la location à partir du ${rulesFmtDate(dl)}.${portee}${gel}`,
  };
}

// Validité du DPE (10 ans ; date de fin ADEME, sinon établissement + 10 ans).
function dpeValidity(r, today = new Date()) {
  r = r || {};
  let until = rulesParseDate(r.date_fin_validite_dpe);
  if (!until) {
    const etab = rulesParseDate(r.date_etablissement_dpe);
    if (etab) { until = new Date(etab.getTime()); until.setFullYear(until.getFullYear() + 10); }
  }
  if (!until) return { valid: null, until: null, label: "Validité inconnue" };
  const jour = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  const valid = jour <= until;
  return { valid, until, label: valid ? `Valide jusqu'au ${rulesFmtDate(until)}` : `Expiré depuis le ${rulesFmtDate(until)}` };
}

// Étiquette DPE = la pire des classes EP et GES. Bornes EXCLUSIVES (110 → C, 109,9 → B), vérifiées sur l'API ADEME.
// Logements en altitude > 800 m (classe_altitude « supérieur à 800m ») : E < 390 EP / < 80 GES, F < 500 / < 110.
// Surfaces < 40 m² : seuils spécifiques non reproduits → null. null aussi si une valeur manque.
const RULES_EP_SEUILS = [70, 110, 180, 250, 330, 420];
const RULES_GES_SEUILS = [6, 11, 30, 50, 70, 100];
const RULES_EP_SEUILS_ALT = [70, 110, 180, 250, 390, 500];
const RULES_GES_SEUILS_ALT = [6, 11, 30, 50, 80, 110];
const rulesAltitude = a => /sup[ée]rieur.*800/i.test(String(a || ""));
function etiquetteDouble(ep, ges, surface, altitude) {
  const e = rulesNum(ep), g = rulesNum(ges), s = rulesNum(surface);
  if (e == null || g == null || (s != null && s < 40)) return null;
  const alt = rulesAltitude(altitude);
  const rang = (v, seuils) => { const i = seuils.findIndex(t => v < t); return i < 0 ? 6 : i; };
  return RULES_LETTRES[Math.max(rang(e, alt ? RULES_EP_SEUILS_ALT : RULES_EP_SEUILS), rang(g, alt ? RULES_GES_SEUILS_ALT : RULES_GES_SEUILS))];
}

// Recalcul ADEME de janvier 2026 : coefficient d'énergie primaire de l'électricité 2,3 → 1,9 (autres énergies : 1).
// EF_elec = (ep − ef) / 0,9 ; epAvant = ep + 0,4 × EF_elec. null si donnée manquante ou ep < ef (incohérent).
// Ne tient pas compte de la date : voir avant2026.
function rulesEpAvant(r) {
  r = r || {};
  const ep = rulesNum(r.conso_5_usages_par_m2_ep), ef = rulesNum(r.conso_5_usages_par_m2_ef);
  if (ep == null || ef == null || ep < ef) return null;
  return ep + (4 / 9) * (ep - ef);
}
// DPE établi avant 2026 ET modifié à partir du 01/12/2025 (recalcul massif : 18/12/2025 → début 2026) : sinon ses
// valeurs publiées peuvent être encore celles d'origine (certains DPE 100 % électriques ont encore EP/EF = 2,3).
const rulesPre2026 = r => {
  r = r || {};
  const d = rulesParseDate(r.date_etablissement_dpe), m = rulesParseDate(r.date_derniere_modification_dpe);
  return !!d && d < new Date(2026, 0, 1) && !!m && m >= new Date(2025, 11, 1);
};

// Ancienne étiquette d'une valeur raw ; null si non calculable, ou si l'étiquette actuelle recalculée ne retombe pas
// sur celle publiée (seuils non maîtrisés : l'ancienne étiquette est alors inconnue).
function rulesEtiqAvant(r, raw) {
  const surf = r.surface_habitable_logement, ges = r.emission_ges_5_usages_par_m2, alt = r.classe_altitude;
  const actuelle = etiquetteDouble(r.conso_5_usages_par_m2_ep, ges, surf, alt);
  if (actuelle != null && r.etiquette_dpe && String(r.etiquette_dpe).toUpperCase() !== actuelle) return null;
  return etiquetteDouble(raw, ges, surf, alt);
}

// Valeur d'origine d'un DPE établi avant 2026 : { ep, etiq } (etiq null si < 40 m², GES absent ou étiquette
// incohérente) ; null si DPE de 2026 / non recalculé, données insuffisantes ou écart non significatif (< 0,5 kWh/m²).
function avant2026(r) {
  if (!rulesPre2026(r)) return null;
  const raw = rulesEpAvant(r);
  if (raw == null || raw - rulesNum(r.conso_5_usages_par_m2_ep) < 0.5) return null;
  return { ep: Math.round(raw * 10) / 10, etiq: rulesEtiqAvant(r, raw) };
}

// La conso de l'annonce peut être la valeur actuelle ou celle d'avant 2026 (marge d'arrondi +0,5 sur les deux).
function consoCompatible(r, conso, tol) {
  const c = rulesNum(conso), t = Math.abs(rulesNum(tol) ?? 0), eps = 1e-9;
  const ep = rulesNum((r || {}).conso_5_usages_par_m2_ep);
  if (c == null) return true;
  if (ep == null) return false;
  if (Math.abs(ep - c) <= t + 0.5 + eps) return true;
  const raw = rulesPre2026(r) ? rulesEpAvant(r) : null;
  return raw != null && Math.abs(raw - c) <= t + 0.5 + eps;
}

// L'étiquette saisie correspond-elle à l'étiquette actuelle ou à celle d'avant 2026 ? Non calculable (< 40 m²,
// GES ou EF absent) pour un DPE d'avant 2026 : on garde la ligne.
function etiqCompatible(r, lettre) {
  const l = String(lettre || "").toUpperCase();
  if (!/^[A-G]$/.test(l)) return true;
  r = r || {};
  if (String(r.etiquette_dpe || "").toUpperCase() === l) return true;
  if (!rulesPre2026(r)) return false;
  const raw = rulesEpAvant(r);
  if (raw == null) return true;
  const e = rulesEtiqAvant(r, raw);
  return e == null || e === l;
}

// Étiquettes énergie et GES incohérentes (annonce ou saisie) ? Depuis la méthode du 1er juillet 2021 (arrêté du 31/03/2021,
// « double seuil »), l'étiquette du DPE est la plus mauvaise des classes énergie (EP) et climat (GES) : elle n'est jamais meilleure
// que la classe GES. Une annonce « énergie D, GES E » affiche en fait la classe de consommation seule (erreur fréquente) : l'étiquette
// du DPE est E. Le recalcul 2026 (électricité 2,3 → 1,9) n'abaisse que l'EP, jamais les émissions : l'étiquette publiée reste au moins
// égale à la classe GES, avant comme après. Les DPE d'avant juillet 2021 (étiquettes indépendantes) ne sont pas dans la base et ne
// sont plus valides (au plus tard le 31/12/2024). Renvoie null (cohérent, ou lettre absente ou invalide) ou
// { energie, ges, etiq : étiquette DPE à rechercher (= ges), message }.
function etiquettesIncoherentes(etiq, etiqGes) {
  const e = String(etiq ?? "").trim().toUpperCase(), g = String(etiqGes ?? "").trim().toUpperCase();
  if (!/^[A-G]$/.test(e) || !/^[A-G]$/.test(g) || RULES_LETTRES.indexOf(e) >= RULES_LETTRES.indexOf(g)) return null;
  return { energie: e, ges: g, etiq: g,
    message: `Annonce incohérente : énergie ${e} meilleure que GES ${g} ; depuis juillet 2021 l'étiquette du DPE est la plus mauvaise des deux : recherche en ${g} (si c'est le GES de l'annonce qui est faux, le DPE du bien peut manquer).` };
}
// Plage de consommation (kWh EP/m²/an) de la classe énergie affichée par une annonce incohérente (etiquettesIncoherentes) : la lettre
// énergie y est très probablement la classe de CONSOMMATION seule (la classe GES a fixé l'étiquette). Bornes de la méthode 2021, en
// métropole comme en altitude > 800 m (la plus large des deux : classes E et F), borne basse élargie du recalcul 2026 (électricité
// 2,3 → 1,9 : l'EP publiée peut être jusqu'à 1,9/2,3 fois celle de l'annonce, jamais plus haute). Seulement si la consommation chiffrée
// est absente (elle prime) et la surface connue d'au moins 40 m² sur toute la tolérance (seuils des petites surfaces, juillet 2024,
// non reproduits : etiquetteDouble). Pas de restriction pour un écart de plus de 2 classes (rulesEtiqPlausible : annonce erronée).
// Exclusion assumée : un DPE resté à ses valeurs d'avant 2026 (non recalculé, rulesPre2026) alors que l'annonce affiche la classe
// recalculée peut dépasser la borne haute ; l'élargissement automatique (étiquettes retirées) le retrouve.
// → { classe, gte (null pour A), lte } ou null.
function consoClasseAnnonce(d) {
  d = d || {};
  if (rulesNum(d.conso) != null) return null;
  const inc = etiquettesIncoherentes(d.etiq, d.etiqGes);
  if (!inc || !rulesEtiqPlausible(inc.energie, inc.ges)) return null;
  const s = rulesNum(d.surf), t = Math.abs(rulesNum(d.surfTol) ?? 0);
  if (s == null || s - t < 40) return null;
  const i = RULES_LETTRES.indexOf(inc.energie); // énergie meilleure que GES : jamais G
  const bas = i > 0 ? Math.min(RULES_EP_SEUILS[i - 1], RULES_EP_SEUILS_ALT[i - 1]) : null;
  return { classe: inc.energie, gte: bas == null ? null : Math.floor(bas * 1.9 / 2.3), lte: Math.max(RULES_EP_SEUILS[i], RULES_EP_SEUILS_ALT[i]) };
}
// Écart entre classe énergie et classe GES physiquement possible ? Les émissions (5 usages) restent sous ≈ 0,39 × l'énergie primaire
// (charbon 0,385, fioul 0,324 kg CO2/kWh) : A (< 70 kWh) donne au plus C, B au plus D, C au plus E, D au plus F. Un GES plus de 2
// classes au-dessus de l'énergie signale une annonce erronée (lettres inversées, faute de saisie) : pas de correction.
function rulesEtiqPlausible(energie, ges) {
  return RULES_LETTRES.indexOf(String(ges).toUpperCase()) - RULES_LETTRES.indexOf(String(energie).toUpperCase()) <= 2;
}
// Message d'incohérence de la recherche d (formulaire) : celui d'etiquettesIncoherentes, complété de la plage de consommation
// (consoClasseAnnonce) quand elle s'applique ; "" si les étiquettes sont cohérentes.
function etiqIncoherenceMessage(d) {
  d = d || {};
  const inc = etiquettesIncoherentes(d.etiq, d.etiqGes);
  if (!inc) return "";
  const c = consoClasseAnnonce(d), nb = v => String(v).replace(".", ",");
  return c ? `${inc.message} Consommation non chiffrée dans l'annonce : ${c.classe} y est sans doute la classe de consommation seule, recherche limitée à ${c.gte != null ? `${nb(c.gte)} – ` : "moins de "}${nb(c.lte)} kWh/m²/an (classe ${c.classe}, avec la marge du recalcul 2026).` : inc.message;
}
// Étiquette DPE d'une annonce, normalisée UNE fois à la lecture (extension : extNettoyer de core/annonce.js ; site : paramètres
// etiq / etiqGes des vues Estimer et Investir) : la plus mauvaise des classes énergie et GES quand l'annonce affiche une étiquette
// énergie meilleure que sa classe GES (etiquettesIncoherentes). Le recalcul 2026 n'abaisse que l'énergie primaire : l'étiquette réelle
// reste au moins égale à la classe GES, avant comme après. Rien ne change si les deux lettres sont cohérentes ou si l'une manque.
// Écart de plus de 2 classes (rulesEtiqPlausible : « énergie A, GES G ») : annonce probablement erronée, rien n'est corrigé
// (incompatible: true, note d'avertissement).
// → { etiq : étiquette retenue (réelle si corrigée, sinon la lettre lue, "" si absente ou invalide), affichee : lettre énergie lue
//     (""), ges : classe GES lue (""), corrigee, incompatible, libelle (« D affichée, E réelle (GES E) », "" sans correction),
//     note (phrase, "") }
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
// Étiquette DPE recherchée : celle saisie, ou la classe GES quand elle est plus mauvaise (etiquettesIncoherentes).
function etiqRecherche(d) {
  d = d || {};
  const inc = etiquettesIncoherentes(d.etiq, d.etiqGes);
  return inc ? inc.etiq : d.etiq;
}

// Filtre côté client d'une ligne ADEME selon le formulaire (conso et étiquette DPE, valeurs actuelle ou d'avant 2026).
function rowMatchesForm(r, d) {
  d = d || {};
  if (rulesNum(d.conso) != null && !consoCompatible(r, d.conso, d.consoTol)) return false;
  return etiqCompatible(r, etiqRecherche(d));
}

// Quelle valeur a matché la saisie : { via: "actuelle" | "avant2026" | null } (null : ni conso ni étiquette saisie).
// Priorité à la conso ; "avant2026" si l'ancienne valeur est compatible et plus proche de la saisie que l'actuelle.
function matchInfo(r, d) {
  r = r || {}; d = d || {};
  const c = rulesNum(d.conso), ep = rulesNum(r.conso_5_usages_par_m2_ep), av = avant2026(r);
  if (c != null && ep != null) {
    const t = Math.abs(rulesNum(d.consoTol) ?? 0), eps = 1e-9;
    if (av && Math.abs(av.ep - c) < Math.abs(ep - c) - eps && Math.abs(av.ep - c) <= t + 0.5 + eps) return { via: "avant2026" };
    return { via: "actuelle" };
  }
  const l = String(etiqRecherche(d) || "").toUpperCase();
  if (/^[A-G]$/.test(l)) {
    if (String(r.etiquette_dpe || "").toUpperCase() !== l && av && av.etiq === l) return { via: "avant2026" };
    return { via: "actuelle" };
  }
  return { via: null };
}

// Score 0-100 de ressemblance entre une ligne ADEME et le formulaire ; null si aucun critère.
// Conso et étiquette DPE : meilleur rapprochement entre la valeur actuelle et celle d'avant 2026.
function scoreDpe(r, d) {
  const parts = [];
  const sim = (val, target, tol) => Math.max(0, 1 - Math.abs(val - target) / Math.max(tol || 1, 0.5) / 2);
  const add = (vals, target, tol) => {
    const sc = vals.filter(v => v != null).map(v => sim(v, target, tol));
    if (target != null && sc.length) parts.push(Math.max(...sc));
  };
  const av = avant2026(r);
  add([r.conso_5_usages_par_m2_ep, av?.ep], rulesNum(d.conso), rulesNum(d.consoTol));
  add([r.emission_ges_5_usages_par_m2], rulesNum(d.ges), rulesNum(d.gesTol));
  add([r.surface_habitable_logement], rulesNum(d.surf), rulesNum(d.surfTol));
  const lettre = (saisie, vals) => {
    if (!/^[A-G]$/i.test(String(saisie || ""))) return;
    const a = RULES_LETTRES.indexOf(String(saisie).toUpperCase());
    const ok = vals.filter(v => /^[A-G]$/i.test(String(v || "")));
    if (!ok.length) return;
    const diff = Math.min(...ok.map(v => Math.abs(a - RULES_LETTRES.indexOf(String(v).toUpperCase()))));
    parts.push(diff === 0 ? 1 : diff === 1 ? 0.5 : 0);
  };
  lettre(etiqRecherche(d), [r.etiquette_dpe, av?.etiq]); // étiquette incohérente de l'annonce : classe GES (etiquettesIncoherentes)
  lettre(d.etiqGes, [r.etiquette_ges]);
  const cout = rulesNum(r.cout_total_5_usages);
  const cMin = rulesNum(d.coutMin), cMax = rulesNum(d.coutMax);
  if (cout != null && (cMin != null || cMax != null)) {
    let dist = 0, ref = 0;
    if (cMin != null && cout < cMin) { dist = cMin - cout; ref = cMin; }
    else if (cMax != null && cout > cMax) { dist = cout - cMax; ref = cMax; }
    parts.push(dist === 0 ? 1 : ref > 0 ? Math.max(0, 1 - dist / (0.3 * ref)) : 0);
  }
  return parts.length ? Math.round(100 * parts.reduce((a, b) => a + b) / parts.length) : null;
}

// Nombre de critères numériques discriminants saisis (consommation, GES, surface).
function countCriteria(d) {
  d = d || {};
  return [d.conso, d.ges, d.surf].filter(v => rulesNum(v) != null).length;
}

// Confiance : avec un seul critère numérique, jamais mieux que « probable » ; sans critère, rien.
function confidence(score, nCriteres) {
  const n = Number.isFinite(nCriteres) ? nCriteres : 0;
  if (score == null || !Number.isFinite(score) || n < 1) return { level: null, label: "–" };
  if (score >= 90 && n >= 2) return { level: "tres-probable", label: "Très probable" };
  if (score >= 70) return { level: "probable", label: "Probable" };
  return { level: "faible", label: "Peu probable" };
}

// Réforme petites surfaces (arrêté du 25/03/2024, en vigueur le 01/07/2024) : DPE antérieurs de moins de 40 m².
function smallSurfaceNotice(r) {
  r = r || {};
  const surf = rulesNum(r.surface_habitable_logement);
  const etab = rulesParseDate(r.date_etablissement_dpe);
  if (surf == null || surf >= 40 || !etab || etab >= new Date(2024, 6, 1)) return null;
  return {
    label: "Classe peut-être révisable",
    detail: "Ce logement fait moins de 40 m² et son DPE date d'avant le 1er juillet 2024 : son étiquette a pu s'améliorer avec les seuils adaptés aux petites surfaces en vigueur depuis cette date. Une attestation de classe révisée peut être téléchargée sur l'observatoire DPE de l'ADEME.",
  };
}

// Étapes cumulatives d'élargissement quand une recherche est vide.
function wideningPlan(d) {
  if (!d || (d.numero && String(d.numero).trim())) return [];
  const steps = [];
  let cur = { ...d };
  const push = (next, desc) => {
    if (JSON.stringify(next) === JSON.stringify(cur)) return;
    cur = next;
    steps.push({ d: { ...next }, desc });
  };
  const tol = (conso, surf, desc) => {
    const n = { ...cur };
    const set = (val, key, t) => {
      if (rulesNum(n[val]) == null) return;
      const actuel = rulesNum(n[key]);
      if (actuel == null || actuel < t) n[key] = String(t);
    };
    set("conso", "consoTol", conso); set("ges", "gesTol", conso); set("surf", "surfTol", surf);
    push(n, desc);
  };
  tol(3, 5, "Tolérances élargies : consommation et GES à ±3, surface à ±5 m²");
  tol(5, 10, "Tolérances élargies : consommation et GES à ±5, surface à ±10 m²");
  const n3 = { ...cur };
  for (const k of ["etage", "etiq", "etiqGes", "coutMin", "coutMax"]) if (k in n3) n3[k] = "";
  push(n3, "Sans l'étage, les étiquettes DPE/GES ni le coût annuel");
  const n4 = { ...cur };
  for (const k of ["anMin", "anMax", "dateMin", "dateMax"]) if (k in n4) n4[k] = "";
  push(n4, "Sans l'année de construction ni les dates du DPE");
  return steps;
}

// Message d'élargissement placé avant le compte des résultats : « Recherche élargie (tolérances élargies : …). 3 DPE trouvés. »
function wideningNote(step) {
  const d = String((step && step.desc) || "").trim();
  return d ? `Recherche élargie (${d[0].toLowerCase()}${d.slice(1)}). ` : "Recherche élargie. ";
}

// Classe GES saisie (annonce) incompatible avec la valeur en kg CO₂/m²/an ? Seuils de l'arrêté du 31/03/2021 (RULES_GES_SEUILS,
// bornes exclusives), variante altitude > 800 m acceptée. Tolérance ±0,5 kg (valeurs arrondies dans les annonces). Surface < 40 m²
// ou inconnue : les seuils « petites surfaces » (arrêté du 25/03/2024) étant plus favorables, seule une classe PIRE que la classe
// attendue est signalée. Renvoie null (cohérent ou non vérifiable) ou { attendues:[lettres], message }.
function gesClasseIncoherente(ges, classe, surface) {
  const g = rulesNum(ges), c = String(classe ?? "").trim().toUpperCase(), s = rulesNum(surface);
  if (g == null || g < 0 || c.length !== 1 || RULES_LETTRES.indexOf(c) < 0) return null;
  const rang = (v, seuils) => { const i = seuils.findIndex(t => v < t); return i < 0 ? 6 : i; };
  const ok = new Set();
  for (const v of [Math.max(0, g - 0.5), g, g + 0.5])
    for (const seuils of [RULES_GES_SEUILS, RULES_GES_SEUILS_ALT]) ok.add(rang(v, seuils));
  const ic = RULES_LETTRES.indexOf(c);
  if (ok.has(ic)) return null;
  if ((s == null || s < 40) && ic < Math.max(...ok)) return null; // petites surfaces : une classe meilleure est possible
  const attendues = [...ok].sort((a, b) => a - b).map(i => RULES_LETTRES[i]);
  const fmt = attendues.length > 1 ? `${attendues.slice(0, -1).join(", ")} ou ${attendues[attendues.length - 1]}` : attendues[0];
  return { attendues, message: `Classe GES ${c} incohérente avec ${String(g).replace(".", ",")} kg CO₂/m²/an (classe ${fmt} attendue d'après les seuils du DPE) : vérifiez l'annonce.` };
}

// Complément d'adresse affichable : parties « logement », « résidence » et « bâtiment » nettoyées. Les saisies des diagnostiqueurs
// mêlent références internes (n° de dossier, nom du client, « 1--24-DPE-4190-PP-… ») et vraies indications (« Etage 2 ; Porte 39 »).
// Sont écartés : valeurs vides ou de remplissage (NC, -, 0…), références de dossier et, pour le bâtiment, toute valeur sans mot
// d'adresse reconnu (bâtiment, escalier, entrée, tour, résidence…), souvent un nom de client ou une référence. Les noms de personne
// sont retirés mot à mot (rulesComplNettoye : « Appt 12 Martin » → « Appt 12 ») ; un mot d'adresse resté seul (« Apt ») est écarté.
// Doublons retirés.
const RULES_COMPL_VIDE = /^(?:nc|n\/?a|nr|néant|neant|sans|sans objet|aucun|inconnu|non renseign[ée]e?|[-_./0\s]*|[\p{L} ]{2,20}\s*:\s*|(?:b[aâ]t(?:iment)?\.?|immeuble|r[ée]sidence|appartement|maison|logement|app?t?\.?|logt\.?|lgt\.?|esc(?:alier)?\.?|porte|lot|entr[ée]e|[ée]tage|etg|niv(?:eau)?|n°?|num[ée]ro)\s*(?:n\/?a)?|ce bien ne fait pas partie d.une copropri[ée]t[ée]\.?)$/iu;
// Valeur nominative ou de dossier, écartée quel que soit le champ : civilité, forme de société, préfixe de dossier (« 25_04752_ »,
// « 9886-SAS… », « D2511029-… »), mention d'un cabinet de diagnostic.
const RULES_COMPL_NOM = /(?:^|[^\p{L}])(?:m\.|mme|mlle|mr|monsieur|madame|sci|sas|sasu|sarl|eurl|snc|indivision|succession|consorts|chez|famille|client|propri[ée]taire|proprio|locataire|dossier|r[ée]f|vendeur|acqu[ée]reur|bailleur)(?:$|[^\p{L}])|^\d{3,}[-_]|^[A-Z]\d{5,}|_\d{4,}_|diag\p{L}*\s?\d/iu;
// Filtre des noms de personne, mot à mot (voir docs/lots/suivi-complements.md). Chaque mot (sans accents, minuscules) est classé :
// chiffre (« 12 », « 2ème », « R+6 »), mot d'adresse, marqueur de lieu, nom de lieu connu, mot courant, article ou particule, ou
// mot inconnu. Un mot inconnu est pris pour un nom de personne et retiré (en cas de doute, on masque), sauf dans un nom de lieu :
// juste après un marqueur (« Résidence Jean Moulin », « 3 rue Victor Hugo », « Rue de la République »). Une particule ou un article
// suivi d'un mot inconnu (« Le Gall », « De Souza », « Van Damme », « D'Amico », « Les Dubois ») est retiré avec lui ; suivi d'un
// mot connu (« Le Clos », « La Roseraie », « L'Orangerie », « Les Tilleuls », « Fond de cour »), il reste.
// Mots d'adresse : position dans l'immeuble, désignation du logement, voie.
const RULES_MOTS_ADRESSE = new Set(("bat batiment bt esc escalier entree tour residence res bloc aile immeuble villa cour porte etage etg niveau appt apt app "
  + "appartement logement lot hall droite gauche face fond milieu centre cote rdc rez chaussee sous sol soussol entresol mezzanine combles comble grenier "
  + "duplex triplex studio chambre pavillon maison jardin rue avenue av bd boulevard allee impasse chemin place quai square route nord sud est ouest "
  + "haut bas avant arriere dernier premier deuxieme troisieme etage pignon terrasse box cave parking garage local atelier loft penthouse attique "
  + "gardien loge annexe dependance batisse corps logis bis ter quater cage numero num no n palier couloir angle "
  + "pg pd ga dr rdj mezz sdc gche drte logt lgt log type niv piece pieces second seconde appartements etages mitoyen mitoyenne "
  + "intermediaire extension mansarde souplex gite grange longere chalet ferme bureau "
  + "batiments escaliers entrees portes lots niveaux chambres studios maisons logements dte dt gch").split(" "));
// Marqueurs de lieu : ils ouvrent une zone de nom de résidence ou de voie (5 mots au plus, jusqu'à une ponctuation, un chiffre ou un
// mot d'adresse ; non réarmée par un second marqueur). Un mot inconnu y est gardé s'il suit le marqueur, une liaison ou un autre mot
// inconnu gardé (« Résidence Jean Moulin », « Rue de la République ») ; après un mot connu, il ferme la zone et est retiré
// (« Résidence Le Parc Dupont » → « Résidence Le Parc »).
const RULES_MARQUEURS_LIEU = new Set(("residence residences res domaine clos parc jardins hameau cite castel chateau val mas terrasses quartier hauts "
  + "coteaux pres prairie verger bois forum carre square galerie passage plaza park garden house village ilot ensemble programme lotissement "
  + "rue avenue av bd boulevard allee impasse chemin place quai route cours").split(" "));
// Noms de résidence fréquents, d'un seul mot (arbres, fleurs, vues, lieux-dits) : gardés seuls (« Bellevue », « La Roseraie »).
// Choisis pour ne pas être des noms de famille courants : ni « Fontaine », ni « Moulin », ni « Pont », ni « Petit ».
const RULES_NOMS_LIEUX = new Set(("tilleuls tilleul acacias lilas platanes marronniers peupliers chenes pins cedres erables bouleaux charmes ormes "
  + "saules sapins cypres oliviers orangers lauriers palmiers sequoias eucalyptus mimosas glycines hortensias magnolias camelias jonquilles "
  + "violettes bleuets coquelicots iris roses rosiers lavandes genets bruyeres fougeres jasmins myosotis pervenches capucines marguerites tamaris "
  + "roseraie orangerie ermitage bellevue belvedere beausejour beausoleil belair bellerive belvue montplaisir panorama horizon horizons soleil "
  + "levant couchant zenith oasis florida riviera majestic palace pergola pinede chenaie clairiere garenne pepiniere tuileries sablons "
  + "faubourg esplanade trianon floralies arcades remparts capucins cordeliers ursulines carmes chartreux abbaye prieure cloitre manoir "
  + "collines colline cascade cascades rivage rives bords dunes mouettes goelands alcyons hirondelles alouettes cigales pleiades etoile etoiles "
  + "aurore hesperides sources source vignes vergers jardin jardins allees lac plage bocage bosquet paradis concorde mediterranee port ocean mer "
  + "oustal bastide").split(" "));
// Mots courants d'un complément (pas des noms) : gardés, mais ne suffisent pas à garder un complément dont un nom a été retiré.
// Ni « petit » ni « blanc » (noms de famille fréquents).
const RULES_MOTS_COURANTS = new Set(("individuel individuelle individuels collectif collective principal principale secondaire independant "
  + "independante dessus dessous ancien ancienne neuf neuve ascenseur coursive balcon loggia patio veranda cellier buanderie jardinet "
  + "avec sans par pour vers dans entre a un une deux trois quatre cinq six sept huit dix quatrieme cinquieme sixieme septieme "
  + "huitieme neuvieme dixieme derniere standing meuble meublee renove renovee traversant traversante lumineux interieur interieure exterieur "
  + "exterieure service ville fonction bonne toits jumelee jumelle jumeles amenage amenagee grand grande large petite").split(" "));
// Articles et liaisons (« Fond de cour », « Apt 3 et 4 ») et particules de nom de famille (« Le Gall », « Van Damme », « D'Amico »,
// « Les Dupont ») : suivis d'un mot inconnu, ils sont retirés avec lui ; suivis d'un mot connu, gardés.
const RULES_ARTICLES = new Set("le la les l du des de d au aux sur sous en et".split(" "));
const RULES_PARTICULES = new Set("le la l de d du des van von der den da di del della dos das mac mc ben".split(" "));
const rulesSansAccent = s => String(s).normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
// Ponctuation qui sépare deux groupes (« Etage 2 ; Porte 3 », « Apt 2 (Dupont) », « Bat A - Esc 2 ») ; le trait d'union collé
// (« Rez-de-chaussée », « Martin-Durand ») et l'apostrophe n'en séparent pas.
const RULES_COUPURE = /[,;:()[\]|/]|\s[-–]|[-–]\s/;
// Jeton chiffré qui est une indication à lui seul : « T3 », « F2 », « 2ème », « 1er ».
const RULES_NUM_INDICATION = /^(?:[tf]\d{1,2}|\d{1,2}(?:er|ere|e|eme|em|me))$/;
// Complément nettoyé : la valeur d'origine si aucun mot n'est retiré ; sinon les mots gardés (ponctuation simplifiée), ou "" si
// ne restent que des chiffres, des lettres seules, des articles ou des mots courants (« DUPONT 080125 », « Martin 3 ») : un reste
// sans mot d'adresse ni de lieu, accolé à un nom, est souvent une référence.
function rulesComplNettoye(v) {
  const t = String(v ?? "").replace(/\s+/g, " ").trim();
  const p = t.split(/([\p{L}\p{N}]+)/u); // indices impairs : mots ; pairs : séparateurs
  const m = [];
  for (let i = 1; i < p.length; i += 2) m.push({ brut: p[i], w: rulesSansAccent(p[i]), avant: p[i - 1], apres: p[i + 1], coupe: RULES_COUPURE.test(p[i - 1]) });
  const lettre = k => /^\p{L}$/u.test(k.w);
  const chiffre = k => /\p{N}/u.test(k.w);
  const liaison = k => RULES_ARTICLES.has(k.w) || RULES_PARTICULES.has(k.w);
  const connu = k => chiffre(k) || lettre(k) || liaison(k) || RULES_MOTS_ADRESSE.has(k.w) || RULES_MARQUEURS_LIEU.has(k.w)
    || RULES_NOMS_LIEUX.has(k.w) || RULES_MOTS_COURANTS.has(k.w);
  let zone = 0, ouvreur = -1;
  for (let i = 0; i < m.length; i++) {
    const k = m[i], prec = i > 0 && !k.coupe ? m[i - 1] : null;
    if (k.coupe) zone = 0;
    if (chiffre(k)) { k.type = "num"; zone = 0; continue; }
    if (RULES_MARQUEURS_LIEU.has(k.w)) { k.type = "lieu"; if (zone > 0) zone--; else { zone = 5; ouvreur = i; } continue; }
    if (RULES_MOTS_ADRESSE.has(k.w) && !liaison(k)) { k.type = "adr"; zone = 0; continue; }
    if (zone > 0 && !connu(k)) { // mot inconnu dans la zone : gardé après le marqueur, une liaison ou un inconnu gardé
      if (prec && (i - 1 === ouvreur || prec.type === "art" || prec.type === "zone")) { k.type = "zone"; zone--; continue; }
      zone = 0; // sinon : fin de la zone, mot traité comme hors zone (retiré)
    }
    if (zone > 0) zone--;
    if (liaison(k)) {
      if (zone > 0) { k.type = "art"; continue; } // « Domaine de la Garenne », « Rue de la République »
      let j = i + 1;
      while (j < m.length && !m[j].coupe && liaison(m[j])) j++;
      if (j < m.length && !m[j].coupe && !connu(m[j])) { for (let x = i; x <= j; x++) m[x].type = "nom"; i = j; continue; }
      k.type = "art"; continue;
    }
    if (RULES_NOMS_LIEUX.has(k.w)) { k.type = "dico"; continue; }
    if (RULES_MOTS_COURANTS.has(k.w)) { k.type = "courant"; continue; }
    if (lettre(k)) { k.type = "lettre"; continue; }
    k.type = "nom";
  }
  // Lettre seule voisine d'un nom retiré : initiale (« J. Dupont », « M DUPONT », « DUPONT J. ») ou élision (« O'Neil »), retirée.
  // Gardée si c'est une désignation sans point après un mot d'adresse, un numéro ou une autre désignation (« Bat B Martin »,
  // « Apt 12 B Dupont », « Apt 12-B Dupont »).
  for (let i = m.length - 1; i >= 0; i--) {
    const k = m[i];
    if (k.w.length !== 1 || chiffre(k) || k.type === "nom") continue;
    const apres = i + 1 < m.length && !m[i + 1].coupe && m[i + 1].type === "nom";
    const avant = i > 0 && !k.coupe && m[i - 1].type === "nom";
    if (!apres && !avant) continue;
    const designation = !/^\s*[.'’]/.test(k.apres || "") && i > 0 && !k.coupe
      && (["adr", "num"].includes(m[i - 1].type) || (m[i - 1].type !== "nom" && m[i - 1].w.length === 1 && i > 1 && m[i - 2].type === "adr")
        || /^[-–]$/.test(k.avant));
    if (!designation) k.type = "nom";
  }
  if (!m.some(k => k.type === "nom")) return t;
  const garde = m.filter(k => k.type !== "nom");
  while (garde.length && garde[garde.length - 1].type === "art") garde.pop();
  const indication = k => k.w.length >= 2 && (["adr", "lieu", "dico", "zone"].includes(k.type) || (k.type === "num" && RULES_NUM_INDICATION.test(k.w)));
  if (!garde.some(indication)) return "";
  // Recomposition : séparateur d'origine entre deux mots gardés voisins ; sinon, la première ponctuation rencontrée, simplifiée.
  const gardes = new Set(garde);
  let out = "", iPrec = -1;
  for (let i = 0; i < m.length; i++) {
    if (!gardes.has(m[i])) continue;
    if (iPrec >= 0) {
      if (iPrec === i - 1) out += m[i].avant;
      else {
        const c = /[,;:|/–-]/.exec(m.slice(iPrec + 1, i + 1).filter(k => k.coupe).map(k => k.avant).join(""));
        out += !c ? " " : c[0] === "," || c[0] === ";" || c[0] === ":" ? `${c[0]} ` : ` ${c[0]} `;
      }
    }
    out += m[i].brut;
    iPrec = i;
  }
  if ((out.match(/\(/g) || []).length !== (out.match(/\)/g) || []).length) out = out.replace(/[()]/g, "");
  return out.replace(/\(\s*\)/g, "").replace(/\s+/g, " ").replace(/^[\s,;:|/.–-]+|[\s,;:|/–-]+$/g, "").trim();
}
// Nom de personne seul ? Vrai si le filtre retire tout le complément (« DUPONT », « Jean Martin », « Le Gall », « dupont jean »).
function rulesNomPropreSeul(t) {
  return /\p{L}{2}/u.test(String(t ?? "")) && rulesComplNettoye(t) === "";
}
// Référence de dossier : « 26/GDE/2041 », « 59/2024/04/1944 » (6 caractères au moins : « 3/4 », « 5/7 » restent des numéros de logement).
const RULES_COMPL_REF = /DPE-\d|^\d+--|-LogZone$|^\d{6,}$|^(?=\S{6,}$)[^\s/]*\d[^\s/]*\/\S*\d+$/i;
// Bâtiment : mot d'adresse reconnu, ou désignation courte (« B », « A2 », « C12 »).
const RULES_COMPL_BAT = /^[A-Z]\d{0,2}$|(?:^|[^\p{L}])(?:b[aâ]t(?:iment)?|bt|esc(?:alier)?|entr[ée]e|tour|r[ée]s(?:idence)?|bloc|aile|immeuble|villa|cour|porte|[ée]tage|appt?|appartement|hall)(?:$|[^\p{L}])/iu;
// Mots normalisés (minuscules, séparés par une espace, bornés) : « Esc 1 » n'est pas contenu dans « Esc 12 apt 3 ».
const rulesMots = s => ` ${String(s).toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean).join(" ")} `;
function complementParts(r) {
  r = r || {};
  const out = [], vus = [];
  const add = (k, v, filtre) => {
    const brut = String(v ?? "").replace(/\s+/g, " ").trim();
    if (!brut || RULES_COMPL_VIDE.test(brut) || RULES_COMPL_REF.test(brut) || RULES_COMPL_NOM.test(brut)) return;
    const t = rulesComplNettoye(brut); // noms de personne retirés mot à mot (« Appt 12 Martin » → « Appt 12 ») ; "" si tout est retiré
    if (!t || RULES_COMPL_VIDE.test(t) || RULES_COMPL_REF.test(t) || (filtre && !filtre.test(t))) return;
    const cle = rulesMots(t);
    if (cle.trim() && vus.some(x => x.includes(cle))) return; // déjà dit par une partie précédente (mots entiers)
    const i = vus.findIndex(x => x.trim().length >= 3 && cle.includes(x)); // partie précédente plus courte reprise ici : remplacée
    if (i >= 0) { vus[i] = cle; out[i] = { k: out[i].k, v: t }; return; }
    vus.push(cle); out.push({ k, v: t });
  };
  add("logement", r.complement_adresse_logement);
  add("residence", r.nom_residence, /\p{L}{2}/u); // « 0022 » : pas un nom de résidence
  add("batiment", r.complement_adresse_batiment, RULES_COMPL_BAT);
  const e = rulesNum(r.numero_etage_appartement);
  if (e != null && e > 0 && !out.some(x => /[ée]tage|\betg\b|\bR\+\d/i.test(x.v))) out.push({ k: "etage", v: `étage ${e}` });
  return out;
}

// Période DVF lue dans les données (meta.json, fichier de commune) : « du 01/01/2021 au 31/12/2025 » ; "" si illisible. Fonction
// unique du site (pied de page : js/router.js ; vue Commune : js/commune.js). Dates exactes plutôt qu'années : la période des
// agrégats et celle de l'API DVF en direct (onglet Marché) ne coïncident pas.
function periodeTexte(p) {
  const d = s => { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(s ?? "")); return m ? `${m[3]}/${m[2]}/${m[1]}` : ""; };
  return p && d(p.debut) && d(p.fin) ? `du ${d(p.debut)} au ${d(p.fin)}` : "";
}

if (typeof module !== "undefined") module.exports = { RULES_EP_SEUILS, RULES_GES_SEUILS, RULES_EP_SEUILS_ALT, RULES_GES_SEUILS_ALT, rulesAltitude, rulesNum, rentalStatus, dpeValidity, etiquetteDouble, avant2026, consoCompatible, etiqCompatible, etiquettesIncoherentes, rulesEtiqPlausible, consoClasseAnnonce, etiqIncoherenceMessage, etiquetteAnnonce, etiqRecherche, rowMatchesForm, matchInfo, scoreDpe, confidence, countCriteria, smallSurfaceNotice, wideningPlan,
  wideningNote, gesClasseIncoherente, complementParts, rulesComplNettoye, rulesNomPropreSeul, periodeTexte };
