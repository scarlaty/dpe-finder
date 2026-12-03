// ---------------------------------------------------------------------------
// DPE officiels probables de l'annonce : critères, requête à la base ADEME « DPE Logements existants (depuis juillet 2021) » (la
// même que le site) et classement des correspondances. Logique pure (ni réseau ni stockage), chargée par le service worker
// (bg-dpe.js) et les tests. Requête et classement sont ceux du site, recopiés à l'identique dans lib/recherche.js :
//  - critères : extCriteresRecherche (core/annonce.js), les mêmes que le lien « voir tous les résultats » (#/dpe?…), avec les
//    tolérances par défaut du formulaire du site (DPE_TOLERANCES, vérifiées par un test contre index.html) ;
//  - requête : buildParams (js/search.js), seuls la taille des pages et les champs demandés changent (DPE_TAILLE, DPE_SELECT) ;
//  - filtre côté client (rowMatchesForm : consommation et étiquette actuelles ou d'avant le recalcul 2026), score et confiance
//    (prep : scoreDpe, confidence), meilleure correspondance (srchMeilleur), tri du site par confiance (plus récent d'abord à
//    score égal, ordre de l'API).
// Données envoyées à l'ADEME : code postal, type, plages de surface, de consommation et d'émissions, étiquettes. Jamais l'adresse de
// l'annonce sur le portail, son identifiant, son prix, sa position, ni rien sur le visiteur.
// ---------------------------------------------------------------------------

// Tolérances par défaut du formulaire du site (index.html : f-consoTol, f-gesTol, f-surfTol)
const DPE_TOLERANCES = { consoTol: "1", gesTol: "1", surfTol: "2" };
// Pages : comme fetchRows (js/search.js) : pages de MAX lignes, page suivante seulement si le filtre côté client a gardé moins de
// DPE_MIN_GARDES lignes ; au plus DPE_PAGES_MAX pages (le site va jusqu'à 6 : le panneau, automatique, se limite à 3).
const DPE_TAILLE = MAX;
const DPE_MIN_GARDES = 20;   // = MIN_KEPT du site
const DPE_PAGES_MAX = 3;
const DPE_AFFICHES = 3;      // DPE affichés dans le panneau
// Champs demandés : sous-ensemble de SEARCH_SELECT (js/search.js) utile au filtre, au score et à l'affichage
const DPE_SELECT = ["numero_dpe", "adresse_ban", "complement_adresse_logement", "complement_adresse_batiment", "nom_residence",
  "numero_etage_appartement", "type_batiment", "surface_habitable_logement", "etiquette_dpe", "etiquette_ges", "conso_5_usages_par_m2_ep",
  "conso_5_usages_par_m2_ef", "emission_ges_5_usages_par_m2", "cout_total_5_usages", "date_etablissement_dpe", "date_fin_validite_dpe",
  "date_derniere_modification_dpe", "classe_altitude", "code_departement_ban"];
const DPE_NUMERO = /^[0-9A-Z]{8,20}$/;

// Annonce → critères du formulaire du site (tolérances par défaut comprises), ou null si la recherche n'a pas de sens : code postal
// manquant, ou aucun critère chiffré (surface, consommation, émissions : countCriteria), qui renverrait des milliers de DPE.
function dpeCriteres(a) {
  const c = extCriteresRecherche(a);
  if (!c) return null;
  const d = { ...c, ...DPE_TOLERANCES };
  return countCriteria(d) >= 1 ? d : null;
}

// Adresse de la 1re page : requête du site (buildParams), pages plus petites, champs utiles seulement.
function dpeUrl(d) {
  const p = buildParams(d);
  p.set("size", String(DPE_TAILLE));
  p.set("select", DPE_SELECT.join(","));
  return `${API}?${p}`;
}
// Page suivante. Le champ next de data-fair désigne le jeu par son identifiant interne (…/datasets/<id>/lines?…&after=…), hors de
// l'adresse autorisée (CSP, autorisation facultative) : seul son curseur « after » est repris, sur l'adresse de la 1re page (base),
// et seulement si next a la forme attendue (data.ademe.fr, …/datasets/<id>/lines). Sinon null.
function dpeSuivante(next, base) {
  if (typeof next !== "string" || next.length > 4000 || typeof base !== "string" || !base.startsWith(API + "?")) return null;
  let u;
  try { u = new URL(next); } catch { return null; }
  if (u.origin !== "https://data.ademe.fr" || !/^\/data-fair\/api\/v1\/datasets\/[\w-]{1,80}\/lines$/.test(u.pathname)) return null;
  const after = u.searchParams.get("after");
  if (!after || after.length > 500) return null;
  const p = new URL(base);
  p.searchParams.set("after", after);
  return p.toString();
}

const dpeNb = v => { const n = typeof v === "number" ? v : rulesNum(v); return Number.isFinite(n) ? n : null; };
const dpeJour = v => { const m = /^(\d{4}-\d{2}-\d{2})/.exec(String(v ?? "")); return m ? m[1] : null; };
const dpeLettre = v => { const s = String(v ?? "").trim().toUpperCase(); return /^[A-G]$/.test(s) ? s : null; };
const dpeTxt = (v, max) => { const s = String(v ?? "").replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim(); return s ? s.slice(0, max) : null; };

// Ligne préparée (prep) → ce que le panneau affiche (valeurs vérifiées ; le complément d'adresse est nettoyé par complementParts
// comme sur le site : ni nom de personne ni référence de dossier).
function dpeReduire(r, meilleur) {
  const val = r._val || {};
  return {
    numero: String(r.numero_dpe).toUpperCase(),
    adresse: dpeTxt(r.adresse_ban, 160),
    compl: dpeTxt(complementParts(r).map(x => x.v).join(" · "), 160),
    type: ["appartement", "maison", "immeuble"].includes(r.type_batiment) ? r.type_batiment : null,
    surface: dpeNb(r.surface_habitable_logement),
    etiq: dpeLettre(r.etiquette_dpe), etiqGes: dpeLettre(r.etiquette_ges),
    conso: dpeNb(r.conso_5_usages_par_m2_ep), ges: dpeNb(r.emission_ges_5_usages_par_m2),
    date: dpeJour(r.date_etablissement_dpe),
    valide: val.valid === true ? true : val.valid === false ? false : null, validite: dpeTxt(val.label, 60),
    score: Number.isFinite(r._s) ? r._s : null,
    conf: r._conf && r._conf.level ? { level: r._conf.level, label: r._conf.label } : null,
    avant: r._avant ? { ep: dpeNb(r._avant.ep), etiq: dpeLettre(r._avant.etiq) } : null, // valeur de l'annonce = avant recalcul 2026
    petite: !!r._small, // < 40 m², DPE d'avant juillet 2024 : classe peut-être révisable
    meilleur: !!meilleur && r.numero_dpe === meilleur,
  };
}

// Lignes de l'API (toutes pages lues) → { n : DPE compatibles lus, ecartes : lignes écartées par le filtre du site, meilleur : numéro
// de la meilleure correspondance unique (ou null), exAequo : nombre de DPE au meilleur score s'ils sont plusieurs (0 sinon),
// trop : critères insuffisants pour désigner un DPE (candidats alors vides), candidats : les DPE_AFFICHES premiers dans l'ordre du
// site }. Lignes sans numéro valide ou en double ignorées.
// tronque : d'autres DPE n'ont pas été lus (les plus anciens) → pas de « meilleure correspondance » affirmée.
// trop : plus de DPE ex aequo que de DPE affichés, ou un seul critère chiffré (surface…) avec des ex aequo ou une lecture tronquée :
// trois adresses voisines prises au hasard de leur date ne seraient pas des « DPE probables ».
// incoherence : message quand l'étiquette énergie de l'annonce est meilleure que sa classe GES (recherche faite sur la classe GES :
// etiquettesIncoherentes, js/rules.js), sinon null.
function dpeClasser(lignes, d, { tronque = false } = {}) {
  const r = dpeClasserLignes(lignes, d);
  r.incoherence = etiqIncoherenceMessage(d) || null; // avec la plage de consommation de la classe affichée (consoClasseAnnonce)
  if (tronque) { r.meilleur = null; r.candidats.forEach(c => { c.meilleur = false; }); }
  r.trop = r.n > 0 && (r.exAequo > DPE_AFFICHES || (countCriteria(d) < 2 && (r.exAequo >= 2 || tronque))); // aucun DPE retenu : pas « trop »
  if (r.trop) r.candidats = [];
  return r;
}
function dpeClasserLignes(lignes, d) {
  const filtre = needsClientFilter(d), vus = new Set(), gardes = [];
  let ecartes = 0;
  for (const r of Array.isArray(lignes) ? lignes : []) {
    if (!r || typeof r !== "object" || !DPE_NUMERO.test(String(r.numero_dpe ?? "").toUpperCase())) continue;
    const k = String(r.numero_dpe).toUpperCase();
    if (vus.has(k)) continue;
    vus.add(k);
    if (filtre && !rowMatchesForm(r, d)) { ecartes++; continue; }
    gardes.push({ ...r }); // copie : prep ajoute ses champs (_s, _conf…)
  }
  prep(gardes, d);
  const meilleur = srchMeilleur(gardes);
  // Tri « Confiance » du site (sortedRows, js/search.js) : score décroissant, scores absents à la fin, ordre de l'API à score égal.
  const tri = gardes.slice().sort((a, b) => {
    const x = a._s, y = b._s;
    if (x == null) return y == null ? 0 : 1;
    if (y == null) return -1;
    return y - x;
  });
  const haut = tri.length ? tri[0]._s : null;
  const nHaut = haut == null ? 0 : tri.filter(r => r._s === haut).length;
  return { n: gardes.length, ecartes, meilleur, exAequo: nHaut >= 2 ? nHaut : 0, candidats: tri.slice(0, DPE_AFFICHES).map(r => dpeReduire(r, meilleur)) };
}

if (typeof module !== "undefined") module.exports = { DPE_TOLERANCES, DPE_TAILLE, DPE_MIN_GARDES, DPE_PAGES_MAX, DPE_AFFICHES, DPE_SELECT, dpeCriteres, dpeUrl,
  dpeSuivante, dpeReduire, dpeClasser };
