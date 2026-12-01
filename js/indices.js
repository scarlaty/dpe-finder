// ---------------------------------------------------------------------------
// Indices INSEE-Notaires des prix des logements anciens : zones publiées et choix de la zone la plus locale
// ---------------------------------------------------------------------------
// Source : BDM INSEE, dataflow SDMX « IPLA-IPLNA-2015 » (séries IPLA_A / IPLA_M, FREQ=T, BASIND=2015,
// CORRECTION=CVS). Liste exhaustive obtenue par `GET https://bdm.insee.fr/series/sdmx/data/IPLA-IPLNA-2015`
// (attribut IDBANK de chaque <Series>). Toutes les séries ci-dessous répondent, sont trimestrielles, CVS,
// base 100 = moyenne annuelle 2015, et vont jusqu'à 2026-T3 (provisoire). Vérifié le 30/11/2026, puis le 01/12/2026 (recommandation
// A12 : la liste complète des séries CVS du dataflow ne contient pour l'agglomération de Lille que la série « Maisons » 010567009,
// pour Lyon et Marseille que « Appartements » ; il n'existe pas de série Lille appartements, ni Lyon / Marseille maisons). À Lille, les
// appartements sont donc actualisés avec l'indice Nord-Pas-de-Calais et les maisons avec celui de l'agglomération : ce n'est pas une
// incohérence mais la zone la plus fine publiée pour chaque type ; idxNote l'explique à l'affichage.
// Les idbank CVS sont impairs ; le pair qui précède est la série brute (non utilisée).
//
// Zones publiées par l'INSEE (et non ici omises) : seules Paris, les 7 départements d'Île-de-France hors Paris,
// 3 agglomérations (Lyon A, Marseille A, Lille M), 6 régions (R11, R32, R84, R93 et les anciennes R31 Nord-Pas-de-Calais
// et R82 Rhône-Alpes, toujours mises à jour), Province, France (hors Mayotte), France métropolitaine.
// Non retenues : séries « Ensemble » (IPLA_E, ni A ni M), zonage ABC (010760745-749, Ensemble seulement, zonage
// par commune non dérivable de l'ADEME), Province par taille d'agglomération (010567065-071, A seulement, même
// raison), Petite/Grande couronne (redondantes avec les départements), France métropolitaine (010567057/061,
// doublon de Province + Île-de-France).
const IDX = {
  // Agglomérations / villes (type publié seulement : Lyon A, Marseille A, Lille M)
  LYON:{ zone:"agglomération de Lyon", A:"010567011" },
  MARS:{ zone:"agglomération de Marseille", A:"010567007" },
  LILLE:{ zone:"agglomération de Lille", M:"010567009" },
  // Départements (Île-de-France ; Paris : appartements seulement)
  D75:{ zone:"Paris", A:"010567013" },
  D77:{ zone:"Seine-et-Marne", A:"010567015", M:"010567019" },
  D78:{ zone:"Yvelines", A:"010567021", M:"010567025" },
  D91:{ zone:"Essonne", A:"010567027", M:"010567031" },
  D92:{ zone:"Hauts-de-Seine", A:"010567033", M:"010567037" },
  D93:{ zone:"Seine-Saint-Denis", A:"010567039", M:"010567043" },
  D94:{ zone:"Val-de-Marne", A:"010567045", M:"010567049" },
  D95:{ zone:"Val-d'Oise", A:"010567051", M:"010567055" },
  // Régions (R31 et R82 : anciennes régions, plus fines que R32 / R84 pour leurs départements)
  R11:{ zone:"Île-de-France", A:"010567077", M:"010567091" },
  R31:{ zone:"Nord-Pas-de-Calais", A:"010567099", M:"010567103" },
  R32:{ zone:"Hauts-de-France", A:"010567123", M:"010567127" },
  R82:{ zone:"Rhône-Alpes", A:"010567105", M:"010567109" },
  R84:{ zone:"Auvergne-Rhône-Alpes", A:"010567129", M:"010567133" },
  R93:{ zone:"Provence-Alpes-Côte d'Azur", A:"010567111", M:"010567115" },
  // Repli national
  PR:{ zone:"Province", A:"010567063", M:"010567075" },
  FR:{ zone:"France (hors Mayotte)", A:"010567117", M:"010567121" },
};

// Départements des anciennes régions publiées (code région ADEME = nouvelle région, trop large).
const IDX_DEP_REGION = {
  59:"R31", 62:"R31",
  "01":"R82", "07":"R82", 26:"R82", 38:"R82", 42:"R82", 69:"R82", 73:"R82", 74:"R82",
};

// Agglomérations : limitées à la ville-centre et ses arrondissements (la définition INSEE par unité urbaine
// couvre des dizaines de communes dont la liste n'est pas embarquée). Villeurbanne est rattachée à Lyon.
function idxAgglo(insee) {
  if (/^6938[1-9]$/.test(insee) || insee === "69123" || insee === "69266") return "LYON";
  if (/^132(0[1-9]|1[0-6])$/.test(insee) || insee === "13055") return "MARS";
  if (insee === "59350") return "LILLE";
  return null;
}

// Explication quand l'agglomération de la commune a un indice pour l'autre type seulement ("" sinon). insee : code commune ;
// t : "A" | "M" ; key : zone retenue (clé de IDX ou libellé de zone, ex. pickIndex(…).key ou indice.zone des agrégats).
function idxNote(insee, t, key) {
  const ag = idxAgglo(String(insee || ""));
  const k = IDX[key] ? key : Object.keys(IDX).find(x => IDX[x].zone === key); // clé ou libellé de zone
  if (!ag || !k || k === ag) return "";
  const lib = x => x === "M" ? "maisons" : "appartements";
  return `L'INSEE ne publie l'indice de l'${IDX[ag].zone} que pour les ${lib(IDX[ag].A ? "A" : "M")} : ${t === "M" ? "maisons actualisées" : "appartements actualisés"} avec l'indice ${IDX[k].zone}, zone la plus fine publiée.`;
}

// Choisit l'indice le plus local disponible pour la commune et le type de logement (A ou M) :
// agglomération/ville, département (Île-de-France), région (ancienne région si publiée), Province / Île-de-France, France.
// r : ligne ADEME { code_insee_ban, code_departement_ban, code_region_ban } ; t : "A" ou "M".
function pickIndex(r, t) {
  r = r || {};
  const insee = String(r.code_insee_ban || "");
  const dep = String(r.code_departement_ban || (insee.startsWith("97") ? insee.slice(0, 3) : insee.slice(0, 2)));
  const reg = String(r.code_region_ban || "");
  const outreMer = dep.startsWith("97") || /^0?[1-6]$/.test(reg);
  const cands = [];
  if (outreMer) cands.push("FR");
  else {
    const ag = idxAgglo(insee);
    if (ag) cands.push(ag);
    if (IDX["D" + dep]) cands.push("D" + dep);
    if (IDX_DEP_REGION[dep]) cands.push(IDX_DEP_REGION[dep]);
    if (["11", "32", "84", "93"].includes(reg)) cands.push("R" + reg);
    cands.push(reg === "11" ? "R11" : "PR");
  }
  cands.push("FR");
  const key = cands.find(k => IDX[k][t]) || "FR";
  return { key, zone:IDX[key].zone, idbank:IDX[key][t] || IDX[key].A, note:idxNote(insee, t, key) };
}

if (typeof module !== "undefined") module.exports = { IDX, pickIndex, idxNote };
