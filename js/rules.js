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

// Filtre côté client d'une ligne ADEME selon le formulaire (conso et étiquette DPE, valeurs actuelle ou d'avant 2026).
function rowMatchesForm(r, d) {
  d = d || {};
  if (rulesNum(d.conso) != null && !consoCompatible(r, d.conso, d.consoTol)) return false;
  return etiqCompatible(r, d.etiq);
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
  const l = String(d.etiq || "").toUpperCase();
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
  lettre(d.etiq, [r.etiquette_dpe, av?.etiq]);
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
// d'adresse reconnu (bâtiment, escalier, entrée, tour, résidence…), souvent un nom de client ou une référence. Doublons retirés.
const RULES_COMPL_VIDE = /^(?:nc|n\/?a|nr|néant|neant|sans|sans objet|aucun|inconnu|non renseign[ée]e?|[-_./0\s]*|[\p{L} ]{2,20}\s*:\s*|(?:b[aâ]t(?:iment)?\.?|immeuble|r[ée]sidence|appartement|maison|logement)\s*(?:n\/?a)?|ce bien ne fait pas partie d.une copropri[ée]t[ée]\.?)$/iu;
// Valeur nominative ou de dossier, écartée quel que soit le champ : civilité, forme de société, préfixe de dossier (« 25_04752_ »,
// « 9886-SAS… », « D2511029-… »), mention d'un cabinet de diagnostic.
const RULES_COMPL_NOM = /(?:^|[^\p{L}])(?:m\.|mme|mlle|mr|monsieur|madame|sci|sas|sasu|sarl|eurl|snc|indivision|succession|consorts|chez|famille|client|propri[ée]taire|proprio|locataire|dossier|r[ée]f|vendeur|acqu[ée]reur|bailleur)(?:$|[^\p{L}])|^\d{3,}[-_]|^[A-Z]\d{5,}|_\d{4,}_|diag\p{L}*\s?\d/iu;
// Mots d'adresse (sans accents, minuscules) : position dans l'immeuble, désignation du logement, voie. Un complément dont aucun mot
// n'est de cette liste ni un article, et dont tous les mots sont en capitales initiales (« DUPONT », « Jean Martin »), est pris
// pour un nom propre seul (souvent le client du diagnostiqueur) et écarté : en cas de doute, on masque.
const RULES_MOTS_ADRESSE = new Set(("bat batiment bt esc escalier entree tour residence res bloc aile immeuble villa cour porte etage etg niveau appt apt app "
  + "appartement logement lot hall droite gauche face fond milieu centre cote rdc rez chaussee sous sol soussol entresol mezzanine combles comble grenier "
  + "duplex triplex studio chambre pavillon maison jardin rue avenue av bd boulevard allee impasse chemin place quai square route nord sud est ouest "
  + "haut bas avant arriere dernier premier deuxieme troisieme etage pignon terrasse box cave parking garage local atelier loft penthouse attique "
  + "gardien loge annexe dependance batisse corps logis bis ter quater cage numero num no n palier couloir angle "
  + "pg pd ga dr rdj mezz sdc gche drte logt lgt log type niv piece pieces second seconde appartements etages mitoyen mitoyenne "
  + "intermediaire extension mansarde souplex gite grange longere chalet ferme bureau").split(" "));
// Articles et mots de nom de résidence (« Les Tilleuls », « Le Clos Fleuri », « Domaine des Pins ») : un nom de lieu, pas de personne.
const RULES_MOTS_LIEU = new Set(("le la les l du des de d au aux sur sous en et "
  + "domaine clos parc jardins hameau cite castel chateau val mas terrasses quartier hauts coteaux pres prairie verger bois forum "
  + "carre square cour cours galerie passage plaza park garden house village ilot ensemble programme").split(" "));
const rulesSansAccent = s => String(s).normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
// Nom propre seul ? Aucun mot d'adresse ni article, et mots de lettres (2 lettres au moins) tous à capitale initiale ou en capitales
// (ou un seul mot, quelle que soit la casse) ;
// les jetons avec chiffres (« 822 », « B12 ») ne comptent ni pour ni contre. « Droite », « RDC », « Les Lilas » : non.
function rulesNomPropreSeul(t) {
  const mots = String(t).split(/[^\p{L}\p{N}'’]+/u).flatMap(m => m.split(/['’]/)).filter(Boolean);
  const lettres = mots.filter(m => /^\p{L}{2,}$/u.test(m));
  if (!lettres.length) return false;
  // Jetons d'une lettre (initiales « D. », « N. ») ignorés ; « l' » et « d' » (élision) comptent comme articles.
  if (/(?:^|[^\p{L}])[ld]['’]\p{L}/iu.test(t)) return false; // apostrophe droite ou typographique
  if (mots.some(m => m.length >= 2 && (RULES_MOTS_ADRESSE.has(rulesSansAccent(m)) || RULES_MOTS_LIEU.has(rulesSansAccent(m))))) return false;
  return lettres.length === 1 || lettres.every(m => /^\p{Lu}/u.test(m)); // un mot inconnu seul (« dupont ») : masqué aussi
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
    const t = String(v ?? "").replace(/\s+/g, " ").trim();
    if (!t || RULES_COMPL_VIDE.test(t) || RULES_COMPL_REF.test(t) || RULES_COMPL_NOM.test(t) || rulesNomPropreSeul(t) || (filtre && !filtre.test(t))) return;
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

if (typeof module !== "undefined") module.exports = { RULES_EP_SEUILS, RULES_GES_SEUILS, RULES_EP_SEUILS_ALT, RULES_GES_SEUILS_ALT, rulesAltitude, rulesNum, rentalStatus, dpeValidity, etiquetteDouble, avant2026, consoCompatible, etiqCompatible, rowMatchesForm, matchInfo, scoreDpe, confidence, countCriteria, smallSurfaceNotice, wideningPlan,
  wideningNote, gesClasseIncoherente, complementParts, rulesNomPropreSeul, periodeTexte };
