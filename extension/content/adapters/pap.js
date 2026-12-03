// ---------------------------------------------------------------------------
// Adaptateur PAP (www.pap.fr, pages /annonces/<type>-<ville>[-<cp>]-r<id>, rendues côté serveur, sans navigation interne).
// Structure relevée sur une page publique le 1er décembre 2026 (voir docs/lots/ext-portails-dvf.md) :
//  - JSON-LD schema.org « Product » : sku « vente-<id> » (ou « location-<id> »), offers.price, additionalProperty (« Surface »,
//    « Nombre de pièces », « Type de bien »), address (postalCode, addressLocality, streetAddress = rue sans numéro) ;
//  - étiquettes DPE et GES affichées : .energy-indice li.active, .ges-indice li.active. Aucune valeur kWh / kg dans la page (ni
//    JSON-LD, ni affichage) : seulement l'infobulle .item-title span.tooltip[title] de chaque échelle (« … comprise entre 181 et
//    250 kWh/m²/an. », « … entre 51 et 70 kgéqCO2/m²/an. » sur une page de Lille relevée le 3 décembre 2026), qui donne les
//    bornes de la classe affichée (seuils 2021, métropole, à une unité près) : déductible de la lettre, rien de plus. Volontairement
//    non lue : elle n'apporte rien que la lettre ne donne ; prise comme plage de valeurs, elle exclurait à tort des DPE (bornes
//    décalées d'une unité, double seuil de l'étiquette, petites surfaces, altitude, recalcul 2026 des valeurs) et entrerait dans
//    l'empreinte forte. Consommation et émissions chiffrées : seulement si l'annonceur les écrit dans la description (lib/parse.js ;
//    limite connue : une fourchette recopiée dans la description, « entre 181 et 250 kWh/m²/an », y est lue comme sa borne haute) ;
//  - date : .item-date « Réf. : … / Publié le 01 janvier 2027 » ;
//  - plan : #carte_mappy[data-thunderforest] = {"center":["48.81…","2.34…"],"zoom":15} (point de la rue indiquée par l'annonceur).
// Lit seulement la page affichée (textes des <script type="application/ld+json"> et de quelques éléments, jamais exécutés).
// Aucune requête vers le portail. Fonctions pures sur des chaînes (sauf papInstantane) : testables sous Node.
// ---------------------------------------------------------------------------

// Id d'annonce de l'URL, ou null si l'URL n'est pas une annonce PAP.
function papIdDepuisUrl(url) {
  let u;
  try { u = new URL(url); } catch { return null; }
  if (u.protocol !== "https:" || !/^(www\.)?pap\.fr$/.test(u.hostname)) return null;
  const m = /^\/annonces\/[a-z0-9-]{3,150}-r(\d{6,12})\/?$/.exec(u.pathname);
  return m ? m[1] : null;
}

// Éléments propres à l'annonce lus dans la page (script de contenu). Texte uniquement ; null hors de pap.fr.
function papInstantane(doc, url) {
  if (!papIdDepuisUrl(url)) return null;
  const txt = (sel, max = 300) => { const el = doc.querySelector(sel); return el ? String(el.textContent || "").slice(0, max) : ""; };
  const carte = doc.querySelector("#carte_mappy[data-thunderforest]");
  // Bloc de l'annonce seulement (titre, prix, pièces, surface, description) : jamais les annonces similaires du reste de la page.
  const blocs = [...doc.querySelectorAll(".details-item .item-title-container, .details-item .item-description")]
    .map(el => String(el.innerText || el.textContent || "").slice(0, 12000)).join("\n").slice(0, 25000);
  return { carte: carte ? String(carte.getAttribute("data-thunderforest") || "").slice(0, 300) : "",
    dpe: txt(".energy-indice li.active", 10), ges: txt(".ges-indice li.active", 10), date: txt(".item-date", 200), texte: blocs };
}

const PAP_MOIS = { janvier: 1, fevrier: 2, mars: 3, avril: 4, mai: 5, juin: 6, juillet: 7, aout: 8, septembre: 9, octobre: 10, novembre: 11, decembre: 12 };
// « Publié le 01 janvier 2027 » / « Publié le 1er mars 2026 » → « 2027-01-01 », sinon null.
function papDate(texte) {
  const s = String(texte || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
  const m = /publiee?\s+le\s+(\d{1,2})(?:er)?\s+([a-z]+)\s+(\d{4})/.exec(s);
  if (!m || !PAP_MOIS[m[2]]) return null;
  return `${m[3]}-${String(PAP_MOIS[m[2]]).padStart(2, "0")}-${String(+m[1]).padStart(2, "0")}`;
}

// Centre du plan → [lat, lng] ou null.
function papCentre(attr) {
  try {
    const c = JSON.parse(String(attr || "")).center;
    const lat = Number(c[0]), lng = Number(c[1]);
    return Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180 && (lat || lng) ? [lat, lng] : null;
  } catch { return null; }
}

// Textes JSON-LD + éléments lus (papInstantane) + URL → { valeurs (JSON-LD), dom (éléments affichés), idJson, perime, vente }.
// perime : le JSON-LD décrit une autre annonce que l'URL (ne devrait pas arriver : pages rendues côté serveur) ; valeurs vides.
// vente : false pour une location (valeurs vides, page ignorée).
function papDepuisPage(textesLd, el, url) {
  const idUrl = papIdDepuisUrl(url);
  const objets = [];
  for (const t of textesLd || []) {
    try { const o = JSON.parse(t); for (const x of [].concat(o)) if (x && typeof x === "object") objets.push(x, ...[].concat(x["@graph"] || [])); } catch { /* ignoré */ }
  }
  const prod = objets.find(o => o && /^(vente|location)-\d{6,12}$/.test(String(o.sku || "")));
  const lettre = s => { const l = String(s || "").trim(); return /^[A-G]$/.test(l) ? l : null; };
  const e = el || {};
  const centre = papCentre(e.carte);
  // Pages rendues côté serveur : sans JSON-LD, les éléments affichés sont ceux de l'annonce de l'URL (position : commune seulement,
  // la rue n'est pas connue).
  if (!prod) return { valeurs: null, dom: idUrl ? { dpe: lettre(e.dpe), ges: lettre(e.ges), datePub: papDate(e.date),
    lat: centre ? centre[0] : null, lng: centre ? centre[1] : null, precPos: centre ? "commune" : null } : null, idJson: null, perime: false, vente: true };
  const [nature, idJson] = String(prod.sku).split("-");
  if (!idUrl || idJson !== idUrl) return { valeurs: null, idJson, perime: true, vente: true };
  if (nature !== "vente") return { valeurs: null, idJson, perime: false, vente: false };
  const props = Object.create(null);
  for (const p of [].concat(prod.additionalProperty || [])) if (p && typeof p.name === "string") props[p.name.toLowerCase()] = p.value;
  const offre = [].concat(prod.offers || []).find(o => o && typeof o === "object") || {};
  const adr = prod.address && typeof prod.address === "object" ? prod.address : {};
  const cp = String(adr.postalCode || ""), ville = String(adr.addressLocality || "");
  // Rue indiquée (« Rue de Freiberg, 94250 Gentilly ») : le plan est centré sur elle ; sans rue, position de la commune seulement.
  const rue = String(adr.streetAddress || "").replace(cp, "").replace(ville, "").replace(/[\s,]+/g, " ").trim();
  const valeurs = { // JSON-LD (source « jsonld »)
    prix: offre.price,
    surface: props["surface"],
    pieces: props["nombre de pièces"],
    type: props["type de bien"],
    cp, ville,
    description: typeof prod.description === "string" ? prod.description : "",
  };
  const dom = { // éléments de l'annonce affichée (source « dom »)
    dpe: lettre(e.dpe),
    ges: lettre(e.ges),
    lat: centre ? centre[0] : null, lng: centre ? centre[1] : null,
    precPos: centre ? (rue.length >= 3 ? "rue" : "commune") : null,
    geoPrecis: !!centre && rue.length >= 3, // section « Investir » : point de la rue, assez précis pour une zone d'encadrement
    datePub: papDate(e.date),
  };
  return { valeurs, dom, idJson, perime: false, vente: true };
}

if (typeof module !== "undefined") module.exports = { papIdDepuisUrl, papInstantane, papDate, papCentre, papDepuisPage };
