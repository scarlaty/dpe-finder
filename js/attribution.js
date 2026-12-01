// Attributions affichées avec les contenus tiers : photos Panoramax (auteur et licence propres à chaque photo, lus dans la réponse
// de l'API /api/search : properties.license, providers[] de rôle « producer » ou properties["geovisio:producer"], lien rel=license).
// Les photos Panoramax sont publiées sous des licences différentes selon l'instance et le contributeur (Licence Ouverte 2.0 pour
// l'IGN, CC BY-SA 4.0 pour l'instance OpenStreetMap France…) : l'auteur et la licence doivent être cités pour chaque photo.
// Logique pure, testée dans tests/attribution.test.js.

const PX_LICENCES = {
  "etalab-2.0": { nom: "Licence Ouverte 2.0", url: "https://www.etalab.gouv.fr/licence-ouverte-open-licence/" },
  "CC-BY-SA-4.0": { nom: "CC BY-SA 4.0", url: "https://creativecommons.org/licenses/by-sa/4.0/deed.fr" },
  "CC-BY-4.0": { nom: "CC BY 4.0", url: "https://creativecommons.org/licenses/by/4.0/deed.fr" },
  "CC0-1.0": { nom: "CC0 1.0", url: "https://creativecommons.org/publicdomain/zero/1.0/deed.fr" },
};
const pxUrlSure = u => /^https?:\/\/[^\s"'<>]+$/i.test(String(u || "")) ? String(u) : "";

// Feature GeoJSON de l'API Panoramax → { auteur, licence, url } (chaînes, "" si inconnu).
function pxAttribution(f) {
  f = f || {};
  const p = f.properties || {};
  const prod = (Array.isArray(f.providers) ? f.providers : [])
    .filter(x => x && typeof x.name === "string" && x.name.trim() && (!Array.isArray(x.roles) || x.roles.includes("producer")))
    .map(x => x.name.trim());
  const auteurs = [...new Set(prod.length ? prod : [p["geovisio:producer"]].filter(x => typeof x === "string" && x.trim()).map(x => x.trim()))];
  const id = typeof p.license === "string" ? p.license.trim() : "";
  const connue = PX_LICENCES[id] || Object.entries(PX_LICENCES).find(([k]) => k.toLowerCase() === id.toLowerCase())?.[1];
  const lien = (Array.isArray(f.links) ? f.links : []).find(l => l && l.rel === "license");
  return {
    auteur: auteurs.join(", "),
    licence: connue ? connue.nom : id,
    url: connue ? connue.url : pxUrlSure(lien && lien.href),
  };
}
// Mention courte : « © auteur · licence » ; parties inconnues signalées comme telles.
function pxCredit(a) {
  a = a || {};
  return `© ${a.auteur || "auteur non précisé"} · ${a.licence || "licence non précisée"}`;
}

if (typeof module !== "undefined") module.exports = { PX_LICENCES, pxAttribution, pxCredit };
