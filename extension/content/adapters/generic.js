// ---------------------------------------------------------------------------
// Adaptateur générique : JSON-LD (schema.org) de la page, en dernier repli avant le texte visible.
// Les portails pris en charge publient un JSON-LD quasi vide (SeLoger : nom et description = titre de la page) ; on en tire ce qui
// s'y trouve (prix d'une offre, surface, pièces, adresse) et le titre est passé à parseAnnonce (lib/parse.js).
// Fonctions pures sur des chaînes : testables sous Node.
// ---------------------------------------------------------------------------

// Textes des <script type="application/ld+json"> → objet partiel du modèle (source jsonld), ou null.
function genDepuisJsonLd(textes) {
  const objets = [];
  const ajouter = o => {
    if (!o || typeof o !== "object" || objets.length > 50) return;
    if (Array.isArray(o)) { o.forEach(ajouter); return; }
    objets.push(o);
    if (Array.isArray(o["@graph"])) o["@graph"].forEach(ajouter);
  };
  for (const t of textes || []) { try { ajouter(JSON.parse(t)); } catch { /* JSON-LD invalide : ignoré */ } }
  const types = o => [].concat(o["@type"] || []).map(String);
  const annonce = objets.find(o => types(o).some(t => /RealEstateListing|Offer|Product|Apartment|House|SingleFamilyResidence|Residence/.test(t)));
  if (!annonce) return null;
  const v = {};
  const offre = [].concat(annonce.offers || []).find(o => o && typeof o === "object");
  if (offre && offre.price != null) v.prix = offre.price;
  const bien = annonce.about || annonce.itemOffered || annonce;
  const surf = bien && bien.floorSize;
  if (surf && typeof surf === "object" && surf.value != null) v.surface = surf.value;
  if (bien && bien.numberOfRooms != null) v.pieces = bien.numberOfRooms;
  const adr = bien && bien.address && typeof bien.address === "object" ? bien.address : null;
  if (adr) { v.cp = adr.postalCode; v.ville = adr.addressLocality; }
  if (types(bien || {}).some(t => /House|SingleFamily/.test(t))) v.type = "maison";
  else if (types(bien || {}).some(t => /Apartment/.test(t))) v.type = "appartement";
  if (annonce.datePosted) v.datePub = annonce.datePosted;
  const texte = [annonce.name, annonce.description].filter(x => typeof x === "string").join("\n");
  return { valeurs: v, texte };
}

if (typeof module !== "undefined") module.exports = { genDepuisJsonLd };
