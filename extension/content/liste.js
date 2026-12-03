// ---------------------------------------------------------------------------
// Pages de RÉSULTATS de recherche (Leboncoin, SeLoger) : lecture des annonces de la liste affichée et rattachement de chaque carte
// à son annonce, pour les badges « position vs marché » (content/badges.js). Logique pure (aucun accès au DOM) : testable sous Node.
// Aucune requête vers les portails : seules les données déjà présentes dans la page (données intégrées, cartes affichées) sont lues.
//
// Sources (formats vérifiés dans des parseurs open source récents, voir tests/fixtures/extension/README.md) :
//  - Leboncoin : <script id="__NEXT_DATA__"> → props.pageProps.searchData.ads[] (repli : props.pageProps.initialProps.searchData.ads),
//    mêmes champs que l'annonce (list_id, price, attributes, location). Cartes : [data-qa-id="aditem_container"], lien /ad/<cat>/<id>,
//    phrase « Prix: 249 000 €. » (lecteur d'écran), aria-label « Maison, 5 pièces, 128 mètres carrés. », « Située à Quimper 29000. ».
//  - SeLoger (classified-search) : script window["__UFRN_FETCHER__"]=JSON.parse("…") → data["classified-serp-data"].classifiedsData
//    ou data["classified-serp-init-data"].pageProps.classifiedsData, objet indexé par l'id de l'annonce (rawData, location.address,
//    metadata.legacyId…). Cartes : [data-testid="serp-core-classified-card-testid"] (id « classified-card-<id> »), lien
//    [data-testid="card-mfe-covering-link-testid"], prix [data-testid*="cardmfe-price"], [data-testid*="keyfacts"], [data-testid*="address"].
//    Format SeLoger moins documenté : une carte n'est jamais complétée par des données dont l'identifiant ne concorde pas exactement.
// Navigation interne (défilement, page suivante sans rechargement) : les données intégrées ne décrivent que les annonces du
// chargement initial ; une carte absente de ces données est lue dans son affichage (prix, surface, type, code postal exigés).
// ---------------------------------------------------------------------------

const lsDeps = typeof module !== "undefined" && typeof require === "function"
  ? { ...require("./adapters/lbc.js"), ...require("./adapters/seloger.js"), ...require("../core/annonce.js") }
  : null;
function lsF(nom) {
  if (lsDeps) return lsDeps[nom];
  switch (nom) {
    case "lbcIdDepuisUrl": return lbcIdDepuisUrl;
    case "lbcDepuisDom": return lbcDepuisDom;
    case "slIdDepuisUrl": return slIdDepuisUrl;
    case "extNettoyer": return extNettoyer;
    case "extType": return extType;
  }
  return null;
}

const LS_MAX_CARTES = 300;     // cartes traitées au plus par page (listes très longues)
const LS_MAX_COMMUNES = 12;    // communes résolues au plus par page de résultats (geo.api.gouv.fr + agrégats)
const LS_PARALLELE = 4;        // requêtes (via le service worker) en parallèle au plus

// Page de résultats d'un portail pris en charge → "lbc" | "seloger" | null. Les pages d'annonce sont exclues (panneau).
function lsPageListe(url) {
  let u;
  try { u = new URL(url); } catch { return null; }
  if (u.protocol !== "https:") return null;
  if (/(^|\.)leboncoin\.fr$/.test(u.hostname)) {
    if (lsF("lbcIdDepuisUrl")(url)) return null;
    // Recherche immobilière seulement : /c/ventes_immobilieres…, /cl/ventes_immobilieres…, /recherche sans catégorie ou catégorie 9
    if (/^\/(?:c|cl)\/ventes_immobilieres(?:\/|$)/.test(u.pathname) || /^\/ventes_immobilieres\/?$/.test(u.pathname)) return "lbc";
    if (/^\/recherche\/?$/.test(u.pathname)) { const cat = u.searchParams.get("category"); return !cat || cat === "9" ? "lbc" : null; }
    return null;
  }
  if (/(^|\.)seloger\.com$/.test(u.hostname)) {
    if (lsF("slIdDepuisUrl")(url)) return null;
    // /recherche/achat/… : adresse des résultats depuis déc. 2026 (redirection depuis /immobilier/achat/…).
    return /^\/(?:classified-search\/?$|list\.htm$|immobilier\/achat\/|recherche\/achat\/)/.test(u.pathname) ? "seloger" : null;
  }
  return null;
}

// ---- Données intégrées ----
// Leboncoin : annonce de __NEXT_DATA__ (liste) → valeurs partielles du modèle, ou null (pas une vente immobilière).
function lsLbcValeurs(ad) {
  if (!ad || typeof ad !== "object" || ad.list_id == null) return null;
  if (ad.category_id != null && String(ad.category_id) !== "9") return null;
  const attr = {};
  for (const x of Array.isArray(ad.attributes) ? ad.attributes : []) if (x && typeof x.key === "string") attr[x.key] = x.value;
  const loc = ad.location && typeof ad.location === "object" ? ad.location : {};
  const ret = attr.real_estate_type == null ? null : String(attr.real_estate_type);
  return {
    prix: Array.isArray(ad.price) ? ad.price[0] : ad.price,
    surface: attr.square, pieces: attr.rooms,
    type: ret === "1" ? "maison" : ret === "2" ? "appartement" : null,
    autreType: ret != null && ret !== "1" && ret !== "2", // terrain, parking, autre : pas de comparaison
    dpe: attr.energy_rate, ges: attr.ges,
    cp: loc.zipcode, ville: loc.city, inseeIndice: attr.district_id,
  };
}
// Texte de __NEXT_DATA__ → Map(id → { valeurs }) ; null si illisible ou sans liste.
function lsLbcAnnonces(texteJson) {
  let pp = null;
  try { const d = JSON.parse(texteJson); pp = d && d.props && d.props.pageProps; } catch { return null; }
  if (!pp || typeof pp !== "object") return null;
  const sd = (pp.searchData && Array.isArray(pp.searchData.ads) && pp.searchData)
    || (pp.initialProps && pp.initialProps.searchData && Array.isArray(pp.initialProps.searchData.ads) && pp.initialProps.searchData);
  if (!sd) return null;
  const out = new Map();
  for (const ad of sd.ads.slice(0, 500)) {
    const v = lsLbcValeurs(ad);
    if (!v) continue;
    const id = String(ad.list_id);
    if (!/^\d{5,15}$/.test(id)) continue;
    // URL de l'annonce incohérente avec son id : données douteuses, ignorées
    if (typeof ad.url === "string" && ad.url && lsF("lbcIdDepuisUrl")(ad.url) !== id) continue;
    if (out.has(id)) { out.set(id, null); continue; } // id en double : ambigu
    out.set(id, { ids: [id], ref: id, valeurs: v });
  }
  for (const [k, v] of out) if (!v) out.delete(k);
  return out;
}

// SeLoger : texte d'un <script> contenant window["__UFRN_FETCHER__"]=JSON.parse("…") → Map(id ou legacyId → { ids, ref, valeurs }).
function lsSlAnnonces(texteScript) {
  const s = String(texteScript || "");
  const i = s.indexOf("__UFRN_FETCHER__");
  if (i < 0) return null;
  const j = s.indexOf("JSON.parse(", i);
  if (j < 0) return null;
  const m = /^\s*("(?:[^"\\]|\\.)*")\s*\)/.exec(s.slice(j + 11));
  if (!m) return null;
  let data;
  try { const etat = JSON.parse(JSON.parse(m[1])); data = etat && etat.data; } catch { return null; }
  if (!data || typeof data !== "object") return null;
  const brut = data["classified-serp-data"] || data["classified-serp-init-data"];
  if (!brut || typeof brut !== "object") return null; // ancienne forme compressée (LZ-string) : non lue
  const cd = brut.classifiedsData || (brut.pageProps && brut.pageProps.classifiedsData);
  if (!cd || typeof cd !== "object") return null;
  const out = new Map(), doublons = new Set();
  for (const [cle, it] of Object.entries(cd).slice(0, 500)) {
    if (!it || typeof it !== "object") continue;
    const raw = it.rawData && typeof it.rawData === "object" ? it.rawData : {};
    const dist = String(raw.distributionType || raw.transactionType || "");
    if (dist && !/buy|achat|sale|vente/i.test(dist)) continue; // location : jamais comparée aux ventes
    const ref = String(it.id != null ? it.id : cle).toUpperCase();
    const ids = [...new Set([cle, it.id, it.metadata && it.metadata.legacyId].filter(x => x != null && x !== "").map(x => String(x).toUpperCase()))];
    if (!ids.every(x => /^[A-Z0-9]{5,20}$/.test(x))) continue;
    const adr = it.location && it.location.address && typeof it.location.address === "object" ? it.location.address : {};
    const surf = raw.surface && typeof raw.surface === "object" ? raw.surface.main : raw.surface;
    const faits = it.hardFacts && Array.isArray(it.hardFacts.facts) ? it.hardFacts.facts : [];
    const fSurf = faits.find(f => f && f.type === "livingSpace");
    const typeRaw = String(raw.propertyType || "").toUpperCase();
    const type = typeRaw === "HOUSE" ? "maison" : typeRaw === "APARTMENT" ? "appartement" : lsF("extType")(raw.propertyTypeLabel);
    const valeurs = {
      prix: raw.price, surface: surf != null ? surf : fSurf && fSurf.splitValue, pieces: raw.nbroom,
      type, autreType: !type && !!(typeRaw || raw.propertyTypeLabel),
      dpe: it.energyClass || raw.energyClass, ges: it.gesClass || raw.gesClass,
      cp: adr.zipCode, ville: adr.city,
    };
    const e = { ids, ref, valeurs };
    for (const x of ids) { if (out.has(x) && out.get(x) !== e) doublons.add(x); out.set(x, e); }
  }
  for (const x of doublons) out.delete(x); // identifiant partagé par deux annonces : ambigu, ignoré
  return out;
}

// ---- Cartes affichées ----
// Instantané d'une carte (construit par content/badges.js) : { hrefs: [href…], idDom (SeLoger : id « classified-card-<id> »),
//   prixTexte, libelles: [aria-label…], lieu, faits, adresse, titre } (textes bornés).
// → identifiants d'annonce distincts présents dans la carte (liens de vente seulement ; SeLoger : en majuscules).
function lsIdsCarte(site, snap, base) {
  const ids = new Set();
  for (const h of (snap && Array.isArray(snap.hrefs) ? snap.hrefs : []).slice(0, 40)) {
    let url;
    try { url = new URL(String(h), base).href; } catch { continue; }
    if (site === "lbc") { const id = lsF("lbcIdDepuisUrl")(url); if (id) ids.add(id); }
    else { const r = lsF("slIdDepuisUrl")(url); if (r) ids.add(r.id.toUpperCase()); }
  }
  // SeLoger : id de la carte (« classified-card-<id> ») ajouté seulement si la carte a un lien d'achat (une carte de location n'est
  // jamais annotée) ; il doit alors concorder avec l'annonce des données intégrées (lsRattacher).
  if (site === "seloger" && ids.size && snap && typeof snap.idDom === "string") {
    const m = /^classified-card-([A-Za-z0-9]{5,20})$/.exec(snap.idDom);
    if (m) ids.add(m[1].toUpperCase());
  }
  return [...ids];
}

const lsTexte = v => String(v == null ? "" : v).replace(/[\s  ]+/g, " ").trim();
// Prix : premier montant en euros (pas €/m² ni €/mois) ; deux montants (prix barré) → le plus bas (comme lbcDepuisDom).
const lsPrix = t => lsF("lbcDepuisDom")({}, t).prix;
// Code postal et ville d'un texte « Située à Quimper 29000. », « Quimper 29000 », « Paris 15ème (75015) » : un seul code postal.
function lsLieu(t) {
  const s = lsTexte(t).replace(/^située? à\s*/i, "").replace(/\.$/, "");
  const cps = s.match(/\b\d{5}\b/g);
  if (!cps || new Set(cps).size !== 1) return { cp: null, ville: null };
  const ville = s.slice(0, s.indexOf(cps[0])).replace(/[(\s,–-]+$/, "").trim();
  return { cp: cps[0], ville: ville || null };
}
const lsSurface = t => { const m = /(?<![\d,.])(\d{1,3}(?: \d{3})?(?:[,.]\d{1,2})?|\d{4}(?:[,.]\d{1,2})?)\s*(?:mètres? carrés|m²|m2)(?![\p{L}\d])/iu.exec(lsTexte(t)); return m ? m[1].replace(/ /g, "").replace(",", ".") : null; };
const lsPieces = t => { const m = /(\d{1,2})\s*pièces?\b/i.exec(lsTexte(t)); return m ? m[1] : null; };

// Leboncoin, repli sur l'affichage de la carte → valeurs partielles. Le type et la surface viennent du libellé qui commence par
// « Maison » ou « Appartement » (la surface du terrain, qui suit, n'est pas prise).
function lsLbcDom(snap) {
  const s = snap || {};
  const lib = (Array.isArray(s.libelles) ? s.libelles : []).map(lsTexte).find(l => /^(maison|appartement)\b/i.test(l)) || "";
  const autre = !lib && (Array.isArray(s.libelles) ? s.libelles : []).map(lsTexte).some(l => /^(terrain|parking|box|garage|autre)\b/i.test(l));
  const prixTxt = (/^\s*prix\s*:/i.test(s.prixTexte || "") ? s.prixTexte : "") || "";
  return { prix: prixTxt ? lsPrix(prixTxt) : null, surface: lib ? lsSurface(lib) : null, pieces: lib ? lsPieces(lib) : null,
    type: /^maison/i.test(lib) ? "maison" : /^appartement/i.test(lib) ? "appartement" : null, autreType: autre, ...lsLieu(s.lieu) };
}
// SeLoger, repli sur l'affichage de la carte.
function lsSlDom(snap) {
  const s = snap || {};
  const t = lsTexte(s.titre), f = lsTexte(s.faits);
  const type = /^(maison|villa)\b/i.test(t) ? "maison" : /^appartement\b/i.test(t) ? "appartement" : null;
  return { prix: lsPrix(s.prixTexte), surface: lsSurface(f), pieces: lsPieces(f), type, autreType: !type && /^(terrain|parking|immeuble|local|bureau)/i.test(t), ...lsLieu(s.adresse) };
}

// Carte → { cle, site, id, valeurs (nettoyées : modèle de core/annonce.js), source ("json" | "dom") } ou null (aucune annonce de vente,
// ou identifiants contradictoires : la carte n'est alors pas annotée, jamais rattachée à une autre annonce).
function lsRattacher(site, snap, annonces, base) {
  const ids = lsIdsCarte(site, snap, base);
  if (!ids.length) return null;
  const nettoyer = v => ({ ...lsF("extNettoyer")(v), autreType: !!(v && v.autreType) });
  if (site === "lbc") {
    if (ids.length !== 1) return null; // plusieurs annonces dans une même carte (carrousel) : ambigu
    const id = ids[0], j = annonces && annonces.get(id);
    return { cle: "lbc:" + id, site, id, valeurs: nettoyer(j ? j.valeurs : lsLbcDom(snap)), source: j ? "json" : "dom" };
  }
  // SeLoger : l'annonce des données intégrées doit porter TOUS les identifiants de la carte (lien, id de la carte).
  const trouvees = new Set(ids.map(x => annonces && annonces.get(x)).filter(Boolean));
  if (trouvees.size > 1) return null;
  if (trouvees.size === 1) {
    const j = [...trouvees][0];
    if (!ids.every(x => j.ids.includes(x))) return null;
    return { cle: "seloger:" + j.ref, site, id: j.ref, valeurs: nettoyer(j.valeurs), source: "json" };
  }
  if (ids.length !== 1) return null;
  return { cle: "seloger:" + ids[0], site, id: ids[0], valeurs: nettoyer(lsSlDom(snap)), source: "dom" };
}

// Valeurs suffisantes pour comparer avec la commune ? → null si oui, sinon la raison.
function lsManque(v) {
  if (!v) return "annonce non lue";
  if (v.autreType) return "type de bien non comparé (terrain, parking…)";
  if (!v.type) return "type de bien (appartement ou maison) non lu";
  if (!v.prix) return "prix non lu";
  if (!v.surface) return "surface non lue";
  if (!v.cp) return "code postal non lu";
  return null;
}
// Clé de mutualisation d'une commune (même code postal et même ville → une seule résolution).
const lsCleCommune = v => `${v.cp}|${lsTexte(v.ville).toLowerCase()}`;

// ---- Textes des badges ----
const lsNb = v => Math.round(v).toLocaleString("fr-FR").replace(/[  ]/g, " ");
const lsEur = v => Number.isFinite(v) ? lsNb(v) + " €" : "–";
const lsJour = j => { const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(j || "")); return m ? `${m[3]}/${m[2]}/${m[1]}` : ""; };
const LS_BASE = "Comparaison avec les ventes DVF de toute la commune (quartiers chers et moins chers mêlés), pas du quartier de l'annonce : ce n'est pas une expertise.";
const LS_POSITIONS = { sous: "sous la moitié centrale des ventes de la commune", dans: "dans la moitié centrale des ventes de la commune",
  dessus: "au-dessus de la moitié centrale des ventes de la commune" };

// Badge « position vs marché », toujours nommé par rapport à la commune entière (les cartes des listes ne donnent pas de position
// précise : pas de quartier IRIS). m : { erreur, message } (service worker), { resultat: mkVerdict(…), dpe (étiquette lue, normalisée par
// extNettoyer), etiqLib (« D affichée, E réelle (GES E) » si elle a été corrigée, extEtiqLibelle) } ou
// { manque }. → { cls: "sous" | "dans" | "dessus" | "nd", texte (« −12 % vs médiane commune »), aide (infobulle), court (lecteur d'écran) }
function lsBadgeMarche(m) {
  const nd = raison => ({ cls: "nd", texte: "données insuffisantes", aide: `DPE Finder : ${raison} ${LS_BASE}`,
    court: "comparaison avec la commune impossible ; détail dans l'infobulle" });
  if (!m) return nd("données de la commune indisponibles.");
  if (m.manque) return nd(`${m.manque} : pas de comparaison.`);
  if (m.erreur) return nd(m.message ? String(m.message).slice(0, 200) : "données de la commune indisponibles.");
  const r = m.resultat;
  if (!r || r.statut !== "ok" || !r.verdict || !r.verdict.position) return nd(r && r.message ? String(r.message).slice(0, 300) : "comparaison impossible.");
  const v = r.verdict, ref = r.ajuste || r.ref, pct = Math.round(Math.abs(v.ecart));
  const ecart = `${pct === 0 ? "" : v.ecart < 0 ? "−" : "+"}${pct} %`;
  const texte = `${ecart} vs médiane commune`;
  const nom = (r.commune && r.commune.nom) || "la commune";
  const etiq = m.dpe && m.etiqLib ? m.etiqLib : m.dpe || ""; // étiquette corrigée à la lecture : « D affichée, E réelle (GES E) »
  const dpe = r.ajuste ? `médiane ajustée selon l'étiquette DPE ${etiq} lue dans la liste`
    : m.dpe ? `étiquette DPE ${etiq} lue dans la liste, sans ajustement (${r.adj && r.adj.message ? String(r.adj.message).replace(/\.$/, "") : "écart non significatif"})`
      : "sans ajustement selon le DPE : étiquette non lue dans la liste";
  const fourchette = `${lsNb(ref.m2Bas)} à ${lsEur(ref.m2Haut)}/m²`;
  const aide = `DPE Finder : ${ecart} vs médiane commune. ${lsEur(v.m2)}/m² contre une médiane DVF de ${lsEur(ref.m2Med)}/m² pour toute la commune de ${nom}, `
    + `${LS_POSITIONS[v.position]} (25 % à 75 % : ${fourchette} ; ${lsNb(r.ref.n)} ventes ; ${dpe}). ${LS_BASE}`
    + (r.ref.n < 20 ? " Référence fragile (moins de 20 ventes)." : "");
  // Lu après le texte visible (qui donne déjà l'écart) : la position et la fourchette seulement
  const court = `${LS_POSITIONS[v.position]} (${fourchette}) ; pas une expertise, détail dans l'infobulle`;
  return { cls: v.position, texte, aide, court };
}

// Badge d'historique. h : réponse du service worker pour la clé ({ suivie: { prem, der, premierPrix, premierJour }, autre: { site, id, prem } })
// prixCourant : prix lu dans la liste. → { texte, aide } ou null.
function lsBadgeHisto(h, prixCourant) {
  if (!h || typeof h !== "object") return null;
  const s = h.suivie;
  if (s && typeof s === "object") {
    const prix = Number.isFinite(prixCourant) ? prixCourant : s.prixActuel;
    const baisse = s.premierPrix && prix ? s.premierPrix - prix : 0;
    const visites = `1re visite le ${lsJour(s.prem)}${s.der && s.der !== s.prem ? `, dernière le ${lsJour(s.der)}` : ""}`;
    if (baisse > 0 && s.premierJour)
      return { texte: `baisse −${lsEur(baisse)} depuis le ${lsJour(s.premierJour)}`,
        aide: `DPE Finder : annonce déjà consultée sur cet ordinateur (${visites}) à ${lsEur(s.premierPrix)} ; affichée aujourd'hui à ${lsEur(prix)}. Historique local uniquement.` };
    return { texte: "suivie", aide: `DPE Finder : annonce déjà consultée sur cet ordinateur (${visites})${baisse < 0 ? ` ; prix en hausse de ${lsEur(-baisse)}` : ""}. Historique local uniquement.` };
  }
  const o = h.autre;
  if (o && typeof o === "object")
    return { texte: "vue sous une autre annonce", aide: `DPE Finder : même DPE détaillé (étiquettes, consommation, émissions), même surface et même code postal qu'une annonce ${o.site === "lbc" ? "Leboncoin" : o.site === "seloger" ? "SeLoger" : ""} n° ${o.id} consultée le ${lsJour(o.prem)} : probablement le même bien (des lots identiques d'un immeuble neuf peuvent avoir le même DPE).` };
  return null;
}

if (typeof module !== "undefined") module.exports = { LS_MAX_CARTES, LS_MAX_COMMUNES, LS_PARALLELE, lsPageListe, lsLbcValeurs, lsLbcAnnonces,
  lsSlAnnonces, lsIdsCarte, lsLbcDom, lsSlDom, lsLieu, lsRattacher, lsManque, lsCleCommune, lsBadgeMarche, lsBadgeHisto };
