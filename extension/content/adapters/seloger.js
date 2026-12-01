// ---------------------------------------------------------------------------
// Adaptateur SeLoger. URL : ancienne /annonces/achat/<type>/<ville>/<id>.htm, nouvelle (oct. 2026)
// /annonce/achat/<region>/<dep>/<ville-cp>/<REF>. Lecture du script inline
//   window["__UFRN_LIFECYCLE_SERVERREQUEST__"]=JSON.parse("…")
// par double JSON.parse du littéral (le script de contenu vit dans un monde isolé et ne voit pas les variables de la page : on lit le
// texte du <script>, sans l'exécuter) → app_cldp.data.classified. Dernier repli : JSON-LD (adapters/generic.js) et texte visible.
// Aucune requête vers le portail. Fonctions pures sur des chaînes : testables sous Node.
// ---------------------------------------------------------------------------

// → { id, format: "ancien" | "nouveau" } ou null si l'URL n'est pas une annonce d'achat.
function slIdDepuisUrl(url) {
  let u;
  try { u = new URL(url); } catch { return null; }
  if (!/(^|\.)seloger\.com$/.test(u.hostname)) return null;
  let m = /^\/annonces\/achat(?:-de-prestige)?\/[^/]+\/[^/]+(?:\/[^/]+)*\/(\d{5,15})\.htm$/.exec(u.pathname);
  if (m) return { id: m[1], format: "ancien" };
  m = /^\/annonce\/achat\/(?:[^/]+\/){1,4}((?=[A-Za-z0-9]*\d)[A-Za-z0-9]{6,20})\/?$/.exec(u.pathname); // au moins un chiffre
  if (m) return { id: m[1].toUpperCase(), format: "nouveau" };
  return null;
}

// Texte d'un <script> → objet classified, ou null. Le littéral est extrait sans exécution : chaîne JSON entre guillemets.
function slClassified(texteScript) {
  const s = String(texteScript || "");
  const i = s.indexOf("__UFRN_LIFECYCLE_SERVERREQUEST__");
  if (i < 0) return null;
  const j = s.indexOf("JSON.parse(", i);
  if (j < 0) return null;
  const m = /^\s*("(?:[^"\\]|\\.)*")\s*\)/.exec(s.slice(j + 11));
  if (!m) return null;
  try {
    const etat = JSON.parse(JSON.parse(m[1]));
    const c = etat && etat.app_cldp && etat.app_cldp.data && etat.app_cldp.data.classified;
    return c && typeof c === "object" ? c : null;
  } catch { return null; }
}

// « 191 kWh/m².an » → 191 ; « 29 kg CO₂/m².an » → 29.
const slValeur = (values, re) => {
  for (const v of Array.isArray(values) ? values : []) {
    const t = String(v && v.value || "");
    if (re.test(t)) { const m = /(\d+(?:[.,]\d+)?)/.exec(t.replace(/\s/g, "")); if (m) return m[1]; }
  }
  return null;
};

// Centroïde approximatif d'une géométrie GeoJSON (moyenne des sommets du premier anneau du premier polygone) → [lat, lng] ou null.
function slCentroide(g) {
  try {
    const anneau = g.type === "MultiPolygon" ? g.coordinates[0][0] : g.type === "Polygon" ? g.coordinates[0] : g.type === "Point" ? [g.coordinates] : null;
    if (!Array.isArray(anneau) || !anneau.length) return null;
    let x = 0, y = 0, n = 0;
    for (const p of anneau) if (Array.isArray(p) && Number.isFinite(p[0]) && Number.isFinite(p[1])) { x += p[0]; y += p[1]; n++; }
    return n ? [y / n, x / n] : null;
  } catch { return null; }
}

// Textes des <script> de la page + URL → { valeurs, idJson, perime } (source json).
function slDepuisScripts(textes, url) {
  const ref = slIdDepuisUrl(url);
  let c = null;
  for (const t of textes || []) { c = slClassified(t); if (c) break; }
  if (!c) return { valeurs: null, idJson: null, perime: !!ref }; // annonce sans état (navigation interne) : affichage incertain
  const meta = c.metadata || {};
  const ids = [c.id, meta.legacyId].filter(x => x != null).map(x => String(x).toUpperCase());
  const idJson = ids[0] || null;
  if (!ref || !ids.includes(ref.id)) return { valeurs: null, idJson, perime: true };
  const p = (c.legacyTracking && Array.isArray(c.legacyTracking.products) && c.legacyTracking.products[0]) || {};
  const sec = c.sections || {}, adr = (sec.location && sec.location.address) || {};
  const raw = c.rawData || {};
  let dpe = null, ges = null, conso = null, gesVal = null;
  for (const cert of (sec.energy && Array.isArray(sec.energy.certificates) ? sec.energy.certificates : [])) {
    for (const sc of Array.isArray(cert && cert.scales) ? cert.scales : []) {
      const type = String(sc && sc.type || ""), r = sc && sc.efficiencyClass && sc.efficiencyClass.rating;
      if (/^FR_ENERGY/.test(type)) { dpe = dpe || r; conso = conso || slValeur(sc.values, /kwh/i); gesVal = gesVal || slValeur(sc.values, /co/i); }
      else if (/^FR_GHG/.test(type)) { ges = ges || r; gesVal = gesVal || slValeur(sc.values, /co/i); }
    }
  }
  const ll = sec.location && sec.location.geometry ? slCentroide(sec.location.geometry) : null;
  // Année de construction : caractéristiques de la section énergie (« yearOfConstruction »), sinon suivi (year_of_construction).
  const an = (sec.energy && Array.isArray(sec.energy.features) ? sec.energy.features : []).find(f => f && f.type === "yearOfConstruction");
  const typeRaw = String(raw.propertyType || "").toUpperCase();
  const valeurs = {
    prix: p.price,
    surface: p.space,
    pieces: p.nb_rooms,
    type: typeRaw === "HOUSE" ? "maison" : typeRaw === "APARTMENT" ? "appartement" : raw.propertyTypeLabel || null,
    dpe, ges, conso, gesVal,
    cp: adr.zipCode || p.estate_postalcode,
    ville: adr.city,
    lat: ll ? ll[0] : null, lng: ll ? ll[1] : null, // centroïde du quartier : approximatif (geoPrecis absent), jamais stocké
    precPos: ll ? "quartier" : null,
    annee: an && /^\s*\d{4}\s*$/.test(String(an.value)) ? String(an.value).trim() : p.year_of_construction,
    datePub: meta.creationDate,
    dateMaj: meta.updateDate,
    description: sec.description && typeof sec.description.description === "string" ? sec.description.description : "",
  };
  return { valeurs, idJson, perime: false };
}

if (typeof module !== "undefined") module.exports = { slIdDepuisUrl, slClassified, slDepuisScripts, slCentroide };
