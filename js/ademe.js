// Requête ADEME partagée (jeu dpe03existant) : tous les DPE d'une même adresse BAN, mise en cache par adresse.
// Utilisée par immeuble.js et historique.js (une seule requête par fiche au lieu de deux). Chargé après core.js.
// Résolution : { rows (du plus récent au plus ancien), total, tronque } ; null si l'adresse n'est pas identifiable.

const ADEME_LIGNES = "https://data.ademe.fr/data-fair/api/v1/datasets/dpe03existant/lines";
// Taille : la plupart des adresses comptent < 200 DPE ; quelques très grandes résidences dépassent 3 000 (62186_0145 : 8 113).
// 1 000 lignes (~300 Ko) couvrent l'immense majorité des immeubles ; au-delà, `tronque` permet d'avertir l'utilisateur.
const ADEME_SIZE = 1000;
const ADEME_TIMEOUT = 20000;
// Union des champs utiles à immeuble.js et historique.js.
const ADEME_SELECT = ["numero_dpe", "adresse_ban", "identifiant_ban", "complement_adresse_logement", "complement_adresse_batiment",
  "numero_etage_appartement", "surface_habitable_logement", "etiquette_dpe", "etiquette_ges", "conso_5_usages_par_m2_ep",
  "emission_ges_5_usages_par_m2", "date_etablissement_dpe", "type_batiment", "numero_immatriculation_copropriete"].join(",");

// Champs techniques de la fiche (technique.js), lus par numéro de DPE : une seule ligne, donc hors de ADEME_SELECT (qui est
// demandé pour jusqu'à 1 000 lignes par adresse) et hors de SEARCH_SELECT (liste de résultats).
const ADEME_TECH_SELECT = ["numero_dpe", "methode_application_dpe", "type_installation_chauffage", "type_energie_principale_chauffage",
  "type_generateur_chauffage_principal", "type_installation_ecs", "type_energie_principale_ecs", "type_generateur_chauffage_principal_ecs",
  "type_ventilation", "qualite_isolation_enveloppe", "qualite_isolation_murs", "qualite_isolation_plancher_haut_comble_amenage",
  "qualite_isolation_plancher_haut_comble_perdu", "qualite_isolation_plancher_haut_toit_terrasse", "qualite_isolation_plancher_bas",
  "qualite_isolation_menuiseries", "deperditions_murs", "deperditions_planchers_hauts", "deperditions_planchers_bas", "deperditions_portes",
  "deperditions_baies_vitrees", "deperditions_ponts_thermiques", "deperditions_renouvellement_air",
  "classe_altitude", "surface_habitable_logement", "conso_5_usages_par_m2_ep", "emission_ges_5_usages_par_m2"].join(",");

const ademeCache = new Map();
const ademeTechCache = new Map();

// Clé de cache + filtre exact : identifiant BAN (numéro de voie), à défaut adresse BAN.
function ademeCle(r) {
  if (r && r.identifiant_ban) return { cle: "id:" + r.identifiant_ban, filtre: { identifiant_ban_eq: r.identifiant_ban } };
  if (r && r.adresse_ban) return { cle: "adr:" + r.adresse_ban, filtre: { adresse_ban_eq: r.adresse_ban } };
  return null;
}

async function ademeJson(url) {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), ADEME_TIMEOUT);
  try {
    const res = await fetch(url, { signal: ctl.signal });
    if (!res.ok) throw new Error("HTTP " + res.status);
    return await res.json();
  } finally { clearTimeout(t); }
}

// Promesse mise en cache ; l'entrée est purgée en cas d'erreur (le bouton « Réessayer » refait la requête).
function ademeDpeAdresse(r) {
  const k = ademeCle(r);
  if (!k) return Promise.resolve(null);
  let p = ademeCache.get(k.cle);
  if (!p) {
    const q = new URLSearchParams({ ...k.filtre, size: ADEME_SIZE, sort: "-date_etablissement_dpe", select: ADEME_SELECT });
    p = ademeJson(`${ADEME_LIGNES}?${q}`).then(j => {
      const rows = j.results || [], total = j.total ?? rows.length;
      return { rows, total, tronque: total > rows.length };
    });
    ademeCache.set(k.cle, p);
    p.catch(() => { if (ademeCache.get(k.cle) === p) ademeCache.delete(k.cle); });
  }
  return p;
}

// Champs techniques d'un DPE (ADEME_TECH_SELECT) → objet, ou {} si le numéro est introuvable. Promesse en cache, purgée en cas d'erreur.
function ademeTechnique(numero) {
  if (!numero) return Promise.resolve({});
  let p = ademeTechCache.get(numero);
  if (!p) {
    const q = new URLSearchParams({ numero_dpe_eq: numero, size: 1, select: ADEME_TECH_SELECT });
    p = ademeJson(`${ADEME_LIGNES}?${q}`).then(j => (j.results || [])[0] || {});
    ademeTechCache.set(numero, p);
    p.catch(() => { if (ademeTechCache.get(numero) === p) ademeTechCache.delete(numero); });
  }
  return p;
}

const ademeViderCache = () => { ademeCache.clear(); ademeTechCache.clear(); };

if (typeof module !== "undefined") module.exports = { ademeTechnique, ADEME_TECH_SELECT, ademeDpeAdresse, ademeCle, ademeViderCache, ADEME_SIZE, ADEME_SELECT };
