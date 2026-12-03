// FICHIER GÉNÉRÉ par scripts/extension/sync.js : ne pas modifier à la main.
// Fonctions pures du site DPE Finder recopiées à l'identique (requête de la base ADEME des DPE (buildParams), filtre et score des correspondances, confiance, meilleure correspondance).

// ---- js/core.js
const API = "https://data.ademe.fr/data-fair/api/v1/datasets/dpe03existant/lines";
const FIELDS = ["numero_dpe","adresse_ban","complement_adresse_logement","complement_adresse_batiment","nom_residence",
  "numero_etage_appartement","type_batiment","surface_habitable_logement","etiquette_dpe","etiquette_ges",
  "conso_5_usages_par_m2_ep","emission_ges_5_usages_par_m2","cout_total_5_usages","annee_construction",
  "periode_construction","date_etablissement_dpe","date_fin_validite_dpe",
  "numero_voie_ban","nom_rue_ban","code_insee_ban","code_departement_ban","code_region_ban",
  "coordonnee_cartographique_x_ban","coordonnee_cartographique_y_ban",
  "identifiant_ban","numero_immatriculation_copropriete","conso_5_usages_ef",
  "type_energie_n1","type_energie_n2","type_energie_n3",
  "conso_5_usages_ef_energie_n1","conso_5_usages_ef_energie_n2","conso_5_usages_ef_energie_n3"];
const MAX = 500;

// ---- js/rules.js
const RULES_OUTREMER = ["971", "972", "973", "974", "976"];
const RULES_LETTRES = "ABCDEFG";
function rulesFmtDate(d) {
  const p = n => String(n).padStart(2, "0");
  return `${p(d.getDate())}/${p(d.getMonth() + 1)}/${d.getFullYear()}`;
}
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
function rulesEpAvant(r) {
  r = r || {};
  const ep = rulesNum(r.conso_5_usages_par_m2_ep), ef = rulesNum(r.conso_5_usages_par_m2_ef);
  if (ep == null || ef == null || ep < ef) return null;
  return ep + (4 / 9) * (ep - ef);
}
const rulesPre2026 = r => {
  r = r || {};
  const d = rulesParseDate(r.date_etablissement_dpe), m = rulesParseDate(r.date_derniere_modification_dpe);
  return !!d && d < new Date(2026, 0, 1) && !!m && m >= new Date(2025, 11, 1);
};
function rulesEtiqAvant(r, raw) {
  const surf = r.surface_habitable_logement, ges = r.emission_ges_5_usages_par_m2, alt = r.classe_altitude;
  const actuelle = etiquetteDouble(r.conso_5_usages_par_m2_ep, ges, surf, alt);
  if (actuelle != null && r.etiquette_dpe && String(r.etiquette_dpe).toUpperCase() !== actuelle) return null;
  return etiquetteDouble(raw, ges, surf, alt);
}
function avant2026(r) {
  if (!rulesPre2026(r)) return null;
  const raw = rulesEpAvant(r);
  if (raw == null || raw - rulesNum(r.conso_5_usages_par_m2_ep) < 0.5) return null;
  return { ep: Math.round(raw * 10) / 10, etiq: rulesEtiqAvant(r, raw) };
}
function consoCompatible(r, conso, tol) {
  const c = rulesNum(conso), t = Math.abs(rulesNum(tol) ?? 0), eps = 1e-9;
  const ep = rulesNum((r || {}).conso_5_usages_par_m2_ep);
  if (c == null) return true;
  if (ep == null) return false;
  if (Math.abs(ep - c) <= t + 0.5 + eps) return true;
  const raw = rulesPre2026(r) ? rulesEpAvant(r) : null;
  return raw != null && Math.abs(raw - c) <= t + 0.5 + eps;
}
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
function etiquettesIncoherentes(etiq, etiqGes) {
  const e = String(etiq ?? "").trim().toUpperCase(), g = String(etiqGes ?? "").trim().toUpperCase();
  if (!/^[A-G]$/.test(e) || !/^[A-G]$/.test(g) || RULES_LETTRES.indexOf(e) >= RULES_LETTRES.indexOf(g)) return null;
  return { energie: e, ges: g, etiq: g,
    message: `Annonce incohérente : énergie ${e} meilleure que GES ${g} ; depuis juillet 2021 l'étiquette du DPE est la plus mauvaise des deux : recherche en ${g} (si c'est le GES de l'annonce qui est faux, le DPE du bien peut manquer).` };
}
function rulesEtiqPlausible(energie, ges) {
  return RULES_LETTRES.indexOf(String(ges).toUpperCase()) - RULES_LETTRES.indexOf(String(energie).toUpperCase()) <= 2;
}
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
function etiqIncoherenceMessage(d) {
  d = d || {};
  const inc = etiquettesIncoherentes(d.etiq, d.etiqGes);
  if (!inc) return "";
  const c = consoClasseAnnonce(d), nb = v => String(v).replace(".", ",");
  return c ? `${inc.message} Consommation non chiffrée dans l'annonce : ${c.classe} y est sans doute la classe de consommation seule, recherche limitée à ${c.gte != null ? `${nb(c.gte)} – ` : "moins de "}${nb(c.lte)} kWh/m²/an (classe ${c.classe}, avec la marge du recalcul 2026).` : inc.message;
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
function etiqRecherche(d) {
  d = d || {};
  const inc = etiquettesIncoherentes(d.etiq, d.etiqGes);
  return inc ? inc.etiq : d.etiq;
}
function rowMatchesForm(r, d) {
  d = d || {};
  if (rulesNum(d.conso) != null && !consoCompatible(r, d.conso, d.consoTol)) return false;
  return etiqCompatible(r, etiqRecherche(d));
}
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
function countCriteria(d) {
  d = d || {};
  return [d.conso, d.ges, d.surf].filter(v => rulesNum(v) != null).length;
}
function confidence(score, nCriteres) {
  const n = Number.isFinite(nCriteres) ? nCriteres : 0;
  if (score == null || !Number.isFinite(score) || n < 1) return { level: null, label: "–" };
  if (score >= 90 && n >= 2) return { level: "tres-probable", label: "Très probable" };
  if (score >= 70) return { level: "probable", label: "Probable" };
  return { level: "faible", label: "Peu probable" };
}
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
const RULES_COMPL_VIDE = /^(?:nc|n\/?a|nr|néant|neant|sans|sans objet|aucun|inconnu|non renseign[ée]e?|[-_./0\s]*|[\p{L} ]{2,20}\s*:\s*|(?:b[aâ]t(?:iment)?\.?|immeuble|r[ée]sidence|appartement|maison|logement|app?t?\.?|logt\.?|lgt\.?|esc(?:alier)?\.?|porte|lot|entr[ée]e|[ée]tage|etg|niv(?:eau)?|n°?|num[ée]ro)\s*(?:n\/?a)?|ce bien ne fait pas partie d.une copropri[ée]t[ée]\.?)$/iu;
const RULES_COMPL_NOM = /(?:^|[^\p{L}])(?:m\.|mme|mlle|mr|monsieur|madame|sci|sas|sasu|sarl|eurl|snc|indivision|succession|consorts|chez|famille|client|propri[ée]taire|proprio|locataire|dossier|r[ée]f|vendeur|acqu[ée]reur|bailleur)(?:$|[^\p{L}])|^\d{3,}[-_]|^[A-Z]\d{5,}|_\d{4,}_|diag\p{L}*\s?\d/iu;
const RULES_MOTS_ADRESSE = new Set(("bat batiment bt esc escalier entree tour residence res bloc aile immeuble villa cour porte etage etg niveau appt apt app "
  + "appartement logement lot hall droite gauche face fond milieu centre cote rdc rez chaussee sous sol soussol entresol mezzanine combles comble grenier "
  + "duplex triplex studio chambre pavillon maison jardin rue avenue av bd boulevard allee impasse chemin place quai square route nord sud est ouest "
  + "haut bas avant arriere dernier premier deuxieme troisieme etage pignon terrasse box cave parking garage local atelier loft penthouse attique "
  + "gardien loge annexe dependance batisse corps logis bis ter quater cage numero num no n palier couloir angle "
  + "pg pd ga dr rdj mezz sdc gche drte logt lgt log type niv piece pieces second seconde appartements etages mitoyen mitoyenne "
  + "intermediaire extension mansarde souplex gite grange longere chalet ferme bureau "
  + "batiments escaliers entrees portes lots niveaux chambres studios maisons logements dte dt gch").split(" "));
const RULES_MARQUEURS_LIEU = new Set(("residence residences res domaine clos parc jardins hameau cite castel chateau val mas terrasses quartier hauts "
  + "coteaux pres prairie verger bois forum carre square galerie passage plaza park garden house village ilot ensemble programme lotissement "
  + "rue avenue av bd boulevard allee impasse chemin place quai route cours").split(" "));
const RULES_NOMS_LIEUX = new Set(("tilleuls tilleul acacias lilas platanes marronniers peupliers chenes pins cedres erables bouleaux charmes ormes "
  + "saules sapins cypres oliviers orangers lauriers palmiers sequoias eucalyptus mimosas glycines hortensias magnolias camelias jonquilles "
  + "violettes bleuets coquelicots iris roses rosiers lavandes genets bruyeres fougeres jasmins myosotis pervenches capucines marguerites tamaris "
  + "roseraie orangerie ermitage bellevue belvedere beausejour beausoleil belair bellerive belvue montplaisir panorama horizon horizons soleil "
  + "levant couchant zenith oasis florida riviera majestic palace pergola pinede chenaie clairiere garenne pepiniere tuileries sablons "
  + "faubourg esplanade trianon floralies arcades remparts capucins cordeliers ursulines carmes chartreux abbaye prieure cloitre manoir "
  + "collines colline cascade cascades rivage rives bords dunes mouettes goelands alcyons hirondelles alouettes cigales pleiades etoile etoiles "
  + "aurore hesperides sources source vignes vergers jardin jardins allees lac plage bocage bosquet paradis concorde mediterranee port ocean mer "
  + "oustal bastide").split(" "));
const RULES_MOTS_COURANTS = new Set(("individuel individuelle individuels collectif collective principal principale secondaire independant "
  + "independante dessus dessous ancien ancienne neuf neuve ascenseur coursive balcon loggia patio veranda cellier buanderie jardinet "
  + "avec sans par pour vers dans entre a un une deux trois quatre cinq six sept huit dix quatrieme cinquieme sixieme septieme "
  + "huitieme neuvieme dixieme derniere standing meuble meublee renove renovee traversant traversante lumineux interieur interieure exterieur "
  + "exterieure service ville fonction bonne toits jumelee jumelle jumeles amenage amenagee grand grande large petite").split(" "));
const RULES_ARTICLES = new Set("le la les l du des de d au aux sur sous en et".split(" "));
const RULES_PARTICULES = new Set("le la l de d du des van von der den da di del della dos das mac mc ben".split(" "));
const rulesSansAccent = s => String(s).normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
const RULES_COUPURE = /[,;:()[\]|/]|\s[-–]|[-–]\s/;
const RULES_NUM_INDICATION = /^(?:[tf]\d{1,2}|\d{1,2}(?:er|ere|e|eme|em|me))$/;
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
const RULES_COMPL_REF = /DPE-\d|^\d+--|-LogZone$|^\d{6,}$|^(?=\S{6,}$)[^\s/]*\d[^\s/]*\/\S*\d+$/i;
const RULES_COMPL_BAT = /^[A-Z]\d{0,2}$|(?:^|[^\p{L}])(?:b[aâ]t(?:iment)?|bt|esc(?:alier)?|entr[ée]e|tour|r[ée]s(?:idence)?|bloc|aile|immeuble|villa|cour|porte|[ée]tage|appt?|appartement|hall)(?:$|[^\p{L}])/iu;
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

// ---- js/search.js
const SEARCH_SELECT = [...new Set([...FIELDS, "conso_5_usages_par_m2_ef", "date_derniere_modification_dpe", "classe_altitude", "zone_climatique"])];
const numFr = v => rulesNum(v);
function consoRange(conso, tol) {
  const t = Math.abs(tol ?? 0);
  return [Math.floor((conso - t - 0.5) * 1.9 / 2.3), Math.round((conso + t + 0.5) * 100) / 100];
}
const needsClientFilter = d => !d.numero && (numFr(d.conso) != null || !!d.etiq);
const SRCH_MSG_LOC = "Localisation : choisissez une commune dans la liste, ou saisissez des codes postaux à 5 chiffres ou un numéro de département.";
function buildParams(d) {
  const p = new URLSearchParams({ size: MAX, select: SEARCH_SELECT.join(","), sort: "-date_etablissement_dpe" });
  // Champs optionnels : une recherche enregistrée (favCleanSearch) n'a que les champs non vides → undefined, jamais "".
  const has = v => v != null && v !== "";
  if (has(d.numero)) { p.set("numero_dpe_eq", String(d.numero).trim().toUpperCase()); return p; }

  // Adresse + rayon (P0.4) : filtre géographique de l'API (data-fair geo_distance=lon,lat,rayon en mètres), cumulable avec loc.
  const geo = srchGeoParam(d);
  if (geo) p.set("geo_distance", geo);
  const loc = String(d.loc ?? "").split(/[,;\s]+/).filter(Boolean);
  if (!loc.length && !geo) throw new Error("Indiquez une commune, un code postal, un département ou une adresse.");
  if (!loc.length) { /* adresse + rayon seule */ }
  else if (loc.every(x => /^\d{5}$/.test(x))) p.set("code_postal_ban_in", loc.join(","));
  else if (loc.length === 1 && /^(\d{2,3}|2[AB])$/i.test(loc[0])) p.set("code_departement_ban_eq", loc[0].toUpperCase());
  else throw new Error(SRCH_MSG_LOC);

  const range = (field, v, tol) => {
    if (v == null) return;
    const t = Math.abs(tol ?? 0);
    p.set(field + "_gte", v - t); p.set(field + "_lte", v + t);
  };
  if (numFr(d.conso) != null) {
    const [lo, hi] = consoRange(numFr(d.conso), numFr(d.consoTol));
    p.set("conso_5_usages_par_m2_ep_gte", lo); p.set("conso_5_usages_par_m2_ep_lte", hi);
  } else { // annonce « énergie D, GES E » sans consommation chiffrée : D = classe de consommation (consoClasseAnnonce, js/rules.js)
    const cc = consoClasseAnnonce(d);
    if (cc) { if (cc.gte != null) p.set("conso_5_usages_par_m2_ep_gte", cc.gte); p.set("conso_5_usages_par_m2_ep_lte", cc.lte); }
  }
  range("emission_ges_5_usages_par_m2", numFr(d.ges), numFr(d.gesTol));
  range("surface_habitable_logement", numFr(d.surf), numFr(d.surfTol));
  if (has(d.etiq)) { // l'étiquette actuelle peut être jusqu'à 2 classes meilleures que celle de l'annonce (avant recalcul 2026)
    // Énergie meilleure que GES (annonce incohérente) : étiquette = classe GES, que le recalcul 2026 ne change pas → pas d'élargissement.
    const inc = etiquettesIncoherentes(d.etiq, d.etiqGes);
    const i = RULES_LETTRES.indexOf(String(inc ? inc.etiq : d.etiq).toUpperCase());
    if (i >= 0) p.set("etiquette_dpe_in", RULES_LETTRES.slice(inc ? i : Math.max(0, i - 2), i + 1).split("").join(","));
  }
  if (has(d.etiqGes)) p.set("etiquette_ges_eq", String(d.etiqGes).trim().toUpperCase());
  if (has(d.type)) p.set("type_batiment_eq", d.type);
  if (has(d.etage)) p.set("numero_etage_appartement_eq", d.etage);
  if (has(d.anMin)) p.set("annee_construction_gte", d.anMin);
  if (has(d.anMax)) p.set("annee_construction_lte", d.anMax);
  if (has(d.coutMin)) p.set("cout_total_5_usages_gte", d.coutMin);
  if (has(d.coutMax)) p.set("cout_total_5_usages_lte", d.coutMax);
  if (has(d.dateMin)) p.set("date_etablissement_dpe_gte", d.dateMin);
  if (has(d.dateMax)) p.set("date_etablissement_dpe_lte", d.dateMax);
  return p;
}
const SRCH_RAYONS = [100, 200, 300, 500, 1000, 2000]; // rayons proposés (m)
const SRCH_RAYON_DEF = 300;
const SRCH_GEO_KEYS = ["adr", "lat", "lon", "rayon"];
const srchCoord = (v, max) => { const n = numFr(v); return n != null && Math.abs(n) <= max ? Math.round(n * 1e6) / 1e6 : null; };
function srchGeoClean(d) {
  const out = { ...(d || {}) };
  for (const k of SRCH_GEO_KEYS) delete out[k];
  const lat = srchCoord(d && d.lat, 90), lon = srchCoord(d && d.lon, 180);
  if (lat == null || lon == null) return out;
  const adr = String((d && d.adr) ?? "").trim().slice(0, 200), r = Number(d && d.rayon);
  if (adr) out.adr = adr;
  Object.assign(out, { lat: String(lat), lon: String(lon), rayon: String(SRCH_RAYONS.includes(r) ? r : SRCH_RAYON_DEF) });
  return out;
}
function srchGeoParam(d) {
  const g = srchGeoClean(d);
  return g.lat ? `${g.lon},${g.lat},${g.rayon}` : null;
}
function prep(rows, d) {
  const n = countCriteria(d);
  for (const r of rows) {
    r._s = scoreDpe(r, d);
    r._conf = confidence(r._s, n);
    r._small = smallSurfaceNotice(r);
    r._loc = rentalStatus(r.etiquette_dpe, r.code_departement_ban);
    r._val = dpeValidity(r);
    r._via = matchInfo(r, d).via;
    r._avant = r._via === "avant2026" ? avant2026(r) : null;
  }
}
function srchMeilleur(rows) {
  const top = rows.reduce((b, r) => (r._s ?? -1) > (b?._s ?? -1) ? r : b, null);
  const sc = rows.map(r => r._s ?? -1).sort((a, b) => b - a);
  const unique = sc.length < 2 || sc[0] > sc[1];
  return top && unique && ["probable", "tres-probable"].includes(top._conf.level) ? top.numero_dpe : null;
}

if (typeof module !== "undefined") module.exports = { API, FIELDS, MAX, RULES_OUTREMER, RULES_LETTRES, rulesFmtDate, rulesParseDate, rulesNum, rentalStatus, dpeValidity, RULES_EP_SEUILS, RULES_GES_SEUILS, RULES_EP_SEUILS_ALT, RULES_GES_SEUILS_ALT, rulesAltitude, etiquetteDouble, rulesEpAvant, rulesPre2026, rulesEtiqAvant, avant2026, consoCompatible, etiqCompatible, etiquettesIncoherentes, rulesEtiqPlausible, consoClasseAnnonce, etiqIncoherenceMessage, etiquetteAnnonce, etiqRecherche, rowMatchesForm, matchInfo, scoreDpe, countCriteria, confidence, smallSurfaceNotice, RULES_COMPL_VIDE, RULES_COMPL_NOM, RULES_MOTS_ADRESSE, RULES_MARQUEURS_LIEU, RULES_NOMS_LIEUX, RULES_MOTS_COURANTS, RULES_ARTICLES, RULES_PARTICULES, rulesSansAccent, RULES_COUPURE, RULES_NUM_INDICATION, rulesComplNettoye, RULES_COMPL_REF, RULES_COMPL_BAT, rulesMots, complementParts, SEARCH_SELECT, numFr, consoRange, needsClientFilter, SRCH_MSG_LOC, buildParams, SRCH_RAYONS, SRCH_RAYON_DEF, SRCH_GEO_KEYS, srchCoord, srchGeoClean, srchGeoParam, prep, srchMeilleur };
