// FICHIER GÉNÉRÉ par scripts/extension/sync.js : ne pas modifier à la main.
// Fonctions pures du site DPE Finder recopiées à l'identique (sections cadastrales autour d'un point, ventes DVF d'un seul logement).

// ---- js/market.js
function bboxCadastre(ll, R, pas = 0.0005) {
  const dLat = R / 111320, dLon = R / (111320 * Math.cos(ll[0] * Math.PI / 180));
  const lo = v => Number((Math.floor(v / pas + 1e-9) * pas).toFixed(6)), hi = v => Number((Math.ceil(v / pas - 1e-9) * pas).toFixed(6));
  return [lo(ll[0] - dLat), lo(ll[1] - dLon), hi(ll[0] + dLat), hi(ll[1] + dLon)];
}
function geomBbox(g) {
  let b = null;
  const walk = c => {
    if (typeof c[0] === "number") {
      if (!b) b = [c[1], c[0], c[1], c[0]];
      else { b[0] = Math.min(b[0], c[1]); b[1] = Math.min(b[1], c[0]); b[2] = Math.max(b[2], c[1]); b[3] = Math.max(b[3], c[0]); }
    } else for (const x of c) walk(x);
  };
  if (g && g.coordinates) walk(g.coordinates);
  return b;
}
function distToBbox(ll, b) {
  const k = 111320, dLat = Math.max(b[0] - ll[0], 0, ll[0] - b[2]) * k;
  const dLon = Math.max(b[1] - ll[1], 0, ll[1] - b[3]) * k * Math.cos(ll[0] * Math.PI / 180);
  return Math.hypot(dLat, dLon);
}
function sectionsFromFeatures(features, ll) {
  const out = new Map();
  for (const f of features) {
    const p = f.properties || {};
    const commune = p.code_arr && p.code_arr !== "000" ? p.code_dep + p.code_arr : p.code_insee;
    const prefix = p.com_abs + p.section;
    const b = geomBbox(f.geometry), dist = b ? distToBbox(ll, b) : Infinity;
    const k = `${commune}/${prefix}`;
    if (!out.has(k) || dist < out.get(k).dist) out.set(k, { commune, prefix, dist });
  }
  return [...out.values()].sort((a, b) => a.dist - b.dist);
}
const DVF_ABSENT = { "57":"Moselle", "67":"Bas-Rhin", "68":"Haut-Rhin", "976":"Mayotte" };
function dvfIndisponible(codeDep, codeInsee) {
  let d = String(codeDep ?? "").trim().toUpperCase();
  if (!d) { const c = String(codeInsee ?? "").trim(); d = c.startsWith("97") ? c.slice(0, 3) : c.slice(0, 2); }
  if (!Object.prototype.hasOwnProperty.call(DVF_ABSENT, d)) return null;
  return { zone:DVF_ABSENT[d], message:"Pas de données DVF : en Alsace-Moselle, la publicité foncière relève du livre foncier (droit local) ; à Mayotte, DVF n'est pas publié." };
}
const dv = v => v == null || v === "None" || v === "nan" || v === "" ? null : v;
const dn = v => dv(v) == null ? null : Number(v);
function toSales(rows) {
  const byMut = new Map();
  for (const x of rows) {
    if (!byMut.has(x.id_mutation)) byMut.set(x.id_mutation, []);
    byMut.get(x.id_mutation).push(x);
  }
  const sales = [];
  for (const [id, rs] of byMut) {
    const m = rs[0];
    if (m.nature_mutation !== "Vente") continue;
    const locals = new Map();
    for (const x of rs) if (x.type_local === "Appartement" || x.type_local === "Maison")
      locals.set(`${x.id_parcelle}|${x.type_local}|${x.surface_reelle_bati}|${dv(x.lot1_numero)}`, x);
    if (locals.size !== 1) continue;
    const l = [...locals.values()][0];
    const bati = dn(l.surface_reelle_bati), prix = dn(m.valeur_fonciere);
    const carrez = l.type_local === "Appartement" ? carrezOf(l) : null;
    const useCarrez = !!carrez && (!bati || (carrez / bati >= 0.6 && carrez / bati <= 1.5));
    const surface = useCarrez ? carrez : bati;
    const lat = dn(l.latitude), lon = dn(l.longitude);
    if (!surface || surface < 9 || !prix || lat == null) continue;
    const m2 = prix / surface;
    if (m2 < 300 || m2 > 30000) continue;
    const nbDep = rs.filter(x => x.type_local === "Dépendance").length;
    sales.push({ id, date:m.date_mutation, prix, surface, surfaceBati:bati, carrez:useCarrez ? carrez : null,
      surfaceSrc:useCarrez ? "Carrez" : "bâtie", m2, m2Brut:m2, type:l.type_local, pieces:dn(l.nombre_pieces_principales),
      terrain:rs.reduce((s, x) => s + (dn(x.surface_terrain) || 0), 0) || null,
      numero:dv(l.adresse_numero)?.replace(/\.0$/, ""), suffixe:dv(l.adresse_suffixe), voie:dv(l.adresse_nom_voie), parcelle:l.id_parcelle, pos:[lat, lon],
      dependances:nbDep > 0, nbDep });
  }
  return sales;
}
function carrezOf(x) {
  let sum = 0, n = 0;
  for (let i = 1; i <= 5; i++) { const c = dn(x[`lot${i}_surface_carrez`]); if (c > 0) { sum += c; n++; } }
  return n ? Math.round(sum * 100) / 100 : null;
}

if (typeof module !== "undefined") module.exports = { bboxCadastre, geomBbox, distToBbox, sectionsFromFeatures, DVF_ABSENT, dvfIndisponible, dv, dn, toSales, carrezOf };
