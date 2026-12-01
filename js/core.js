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

proj4.defs("EPSG:2154","+proj=lcc +lat_0=46.5 +lon_0=3 +lat_1=49 +lat_2=44 +x_0=700000 +y_0=6600000 +ellps=GRS80 +towgs84=0,0,0,0,0,0,0 +units=m +no_defs");
// Attributions des fonds de carte (aussi imprimées : css/app.css garde le contrôle d'attribution à l'impression).
// OSM : « © les contributeurs d'OpenStreetMap » avec lien vers la page de droits (politique d'usage des tuiles OSMF).
// Esri World Imagery : « Powered by Esri » + crédits du service (champ copyrightText de World_Imagery/MapServer, relu le
// 01/12/2026 : « Source: Esri, Vantor, Earthstar Geographics, and the GIS User Community »). À relire si Esri change ses crédits.
const ATTR_OSM = '© <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">les contributeurs d\'OpenStreetMap</a>';
const ATTR_IGN = '© <a href="https://geoservices.ign.fr/" target="_blank" rel="noopener">IGN</a> – Géoplateforme, Licence Ouverte 2.0';
const ATTR_ESRI = 'Powered by <a href="https://www.esri.com/" target="_blank" rel="noopener">Esri</a> | Source: Esri, Vantor, Earthstar Geographics, and the GIS User Community';
const BASES = {
  "Plan": () => L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png",
    { maxZoom:20, maxNativeZoom:19, attribution:ATTR_OSM }),
  "Satellite IGN": () => L.tileLayer("https://data.geopf.fr/wmts?SERVICE=WMTS&REQUEST=GetTile&VERSION=1.0.0&LAYER=ORTHOIMAGERY.ORTHOPHOTOS&STYLE=normal&TILEMATRIXSET=PM&FORMAT=image/jpeg&TILEMATRIX={z}&TILEROW={y}&TILECOL={x}",
    { maxZoom:21, maxNativeZoom:19, attribution:ATTR_IGN }),
  "Satellite Esri": () => L.tileLayer("https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}",
    { maxZoom:21, maxNativeZoom:19, attribution:ATTR_ESRI }),
};
function baseLayers(defaultName) {
  const layers = Object.fromEntries(Object.entries(BASES).map(([k, f]) => [k, f()]));
  return { layers, def: layers[defaultName] };
}

const main = baseLayers("Plan");
const map = L.map("map", { layers:[main.def] }).setView([46.6, 2.5], 5);
L.control.layers(main.layers).addTo(map);
const layer = L.layerGroup().addTo(map);
const salesLayer = L.layerGroup().addTo(map);
let current = null; // DPE affiché dans le panneau de détail : { r, ll }

const sat = baseLayers("Satellite IGN");
let satmap = null, satLayer = null;
function initSatmap() {
  if (satmap) return;
  satmap = L.map("satmap", { layers:[sat.def] });
  L.control.layers(sat.layers).addTo(satmap);
  satLayer = L.layerGroup().addTo(satmap);
}

const $ = s => document.querySelector(s);
const $$ = s => [...document.querySelectorAll(s)];
const num = v => v === "" || v == null ? null : Number(v);
const esc = s => String(s ?? "").replace(/[&<>"]/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;"}[c]));
const lbl = v => v ? `<span class="lbl ${esc(v)}">${esc(v)}</span>` : "";
const fmtDate = s => s ? new Date(s).toLocaleDateString("fr-FR") : "";
// Couleur d'une variable CSS de :root (css/app.css) pour Leaflet, qui attend une couleur littérale ; repli si absente.
const cssVar = (nom, repli) => { try { return getComputedStyle(document.documentElement).getPropertyValue(nom).trim() || repli; } catch { return repli; } };
