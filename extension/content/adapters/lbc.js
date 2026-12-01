// ---------------------------------------------------------------------------
// Adaptateur Leboncoin (pages /ad/ventes_immobilieres/<id>, Next.js « pages router »).
// Lit seulement ce que la page affichée contient déjà : <script id="__NEXT_DATA__"> → props.pageProps.ad ; repli DOM (critères
// [data-qa-id^="criteria_item_"], prix) et texte visible. Aucune requête vers le portail.
// Navigation interne (SPA) : __NEXT_DATA__ n'est pas mis à jour ; son list_id est comparé à l'id de l'URL et, s'il diffère, le JSON
// est ignoré (il décrit l'annonce précédente).
// Fonctions pures sur des chaînes : testables sous Node (tests/extension.test.js).
// ---------------------------------------------------------------------------

// Id d'annonce de l'URL, ou null si l'URL n'est pas une annonce de vente immobilière.
function lbcIdDepuisUrl(url) {
  let u;
  try { u = new URL(url); } catch { return null; }
  if (!/(^|\.)leboncoin\.fr$/.test(u.hostname)) return null;
  const m = /^\/ad\/ventes_immobilieres\/(\d{5,15})\/?$/.exec(u.pathname) || /^\/ventes_immobilieres\/(\d{5,15})\.htm\/?$/.exec(u.pathname);
  return m ? m[1] : null;
}

// Texte JSON de __NEXT_DATA__ + URL de la page → { valeurs, idJson, perime } ; valeurs : objet partiel du modèle (source json).
// perime : le JSON décrit une autre annonce que l'URL (navigation interne) : valeurs vides.
function lbcDepuisNextData(texteJson, url) {
  const idUrl = lbcIdDepuisUrl(url);
  let ad = null;
  try { const d = JSON.parse(texteJson); ad = d && d.props && d.props.pageProps && d.props.pageProps.ad; } catch { ad = null; }
  // Page d'annonce sans annonce dans __NEXT_DATA__ (arrivée par navigation interne depuis une recherche) : données intégrées
  // inutilisables, l'affichage peut encore être celui de la page précédente → traité comme périmé.
  if (!ad || typeof ad !== "object") return { valeurs: null, idJson: null, perime: !!idUrl };
  const idJson = ad.list_id != null ? String(ad.list_id) : null;
  if (!idUrl || idJson !== idUrl) return { valeurs: null, idJson, perime: true };
  if (ad.category_id != null && String(ad.category_id) !== "9") return { valeurs: null, idJson, perime: false }; // pas une vente immobilière
  const attr = {};
  for (const a of Array.isArray(ad.attributes) ? ad.attributes : []) if (a && typeof a.key === "string") attr[a.key] = a;
  const val = k => attr[k] ? attr[k].value : null;
  const loc = ad.location && typeof ad.location === "object" ? ad.location : {};
  const ret = val("real_estate_type");
  const valeurs = {
    prix: Array.isArray(ad.price) ? ad.price[0] : ad.price,
    surface: val("square"),
    pieces: val("rooms"),
    type: ret === "1" ? "maison" : ret === "2" ? "appartement" : null,
    dpe: val("energy_rate"),
    ges: val("ges"),
    cp: loc.zipcode,
    ville: loc.city,
    inseeIndice: val("district_id"), // probablement le code INSEE, non garanti : seulement un indice pour geo.api.gouv.fr, jamais stocké
    lat: typeof loc.lat === "number" ? loc.lat : null,
    lng: typeof loc.lng === "number" ? loc.lng : null,
    // Position à la rue près si l'annonceur a donné une adresse (location.source « address », type « street » / « address » /
    // « housenumber ») ; sinon centre de la commune (recherche de la vente DVF : core/dvf.js).
    precPos: loc.source === "address" && /^(street|address|housenumber)$/.test(String(loc.type || "")) ? "rue" : "commune",
    geoPrecis: loc.type === "street" || loc.type === "address", // sinon (« city »…) : centre de la commune, trop imprécis pour une zone d'encadrement
    datePub: ad.first_publication_date,
    dateMaj: ad.index_date,
    oldPrice: val("old_price"),
    description: typeof ad.body === "string" ? ad.body : "",
  };
  return { valeurs, idJson, perime: false };
}

// Repli DOM : textes des critères (data-qa-id → texte) et prix affiché → objet partiel (source dom).
// criteres : { "criteria_item_square": "Surface habitable 58 m²", … } ; prixTexte : texte de [data-qa-id="adview_price"].
function lbcDepuisDom(criteres, prixTexte) {
  const c = criteres || {};
  const nombre = k => { const m = /(\d[\d\s  ]*(?:[.,]\d+)?)/.exec(String(c[k] || "").replace(/m²|m2/g, " ")); return m ? m[1] : null; };
  // Étiquette : retenue seulement si le texte du critère n'en contient qu'une (l'échelle complète A…G affichée est ignorée).
  const lettre = k => { const l = String(c[k] || "").match(/(?<![\p{L}\d])[A-G](?![\p{L}\d])/gu); return l && l.length === 1 ? l[0] : null; };
  const typeTxt = String(c.criteria_item_real_estate_type || "");
  // Prix affiché (montants « €/m² », « €/mois » exclus ; deux montants au plus) : après une baisse, Leboncoin montre l'ancien prix barré à côté du nouveau → le plus bas est le prix, l'autre l'ancien.
  const montants = [...String(prixTexte || "").matchAll(/(\d[\d\s.]*)\s*€(?!\s*\/)/g)].slice(0, 2)
    .map(m => Number(m[1].replace(/[\s.]/g, ""))).filter(n => Number.isFinite(n) && n > 0);
  const prix = montants.length ? Math.min(...montants) : null, ancien = montants.length > 1 ? Math.max(...montants) : null;
  return {
    prix,
    oldPrice: ancien && ancien > prix ? ancien : null,
    surface: nombre("criteria_item_square"),
    pieces: nombre("criteria_item_rooms"),
    type: /maison/i.test(typeTxt) ? "maison" : /appartement/i.test(typeTxt) ? "appartement" : null,
    dpe: lettre("criteria_item_energy_rate"),
    ges: lettre("criteria_item_ges"),
  };
}

if (typeof module !== "undefined") module.exports = { lbcIdDepuisUrl, lbcDepuisNextData, lbcDepuisDom };
