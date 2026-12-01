// FICHIER GÉNÉRÉ par scripts/extension/sync.js : ne pas modifier à la main.
// Fonctions pures du site DPE Finder recopiées à l'identique (encadrement des loyers : arrêté applicable, zone au point, plafond, filtrats des fichiers Loyer Conforme sous licence ODbL).

// ---- js/encadrement.js
const ENC_BASE = "https://loyerconforme.com/open-data/encadrement-des-loyers/";
const ENC_SOURCE_PAGE = "https://loyerconforme.com/open-data/encadrement-des-loyers";
const ENC_ATTRIBUTION = "Loyer Conforme, ODbL";
const ENC_TTL = 7 * 864e5;        // cache local des petits fichiers et des filtrats (les arrêtés changent au plus une fois par an et par territoire)
const ENC_TIMEOUT = 30000;        // délai d'arrivée des en-têtes
const ENC_TIMEOUT_CORPS = 120000; // délai de lecture du corps : le CSV de 6 Mo peut être lent sur mobile
const ENC_TTL_VIDE = 864e5;       // « aucune géométrie » (ex. Grenoble) : marqueur gardé un jour
const ENC_STATUT = {
  verifie_le: "2026-12-01",
  resume: "Expérimentation prolongée jusqu'en novembre 2028 (loi n° 2026-1072 du 21 novembre 2026)",
  texte: "L'expérimentation de l'encadrement des loyers (article 140 de la loi ELAN du 23 novembre 2018) devait prendre fin en novembre 2026. "
    + "La loi n° 2026-1072 du 21 novembre 2026 pour retrouver la confiance et l'équilibre dans les rapports locatifs (Journal officiel du 22 novembre 2026) "
    + "porte sa durée de huit à dix ans, soit jusqu'en novembre 2028, sans étendre la liste des territoires ; elle permet aussi à une commune ou à "
    + "son intercommunalité de demander la fin anticipée du dispositif et porte à un an le délai de contestation du complément de loyer.",
  // Légifrance, JORF n° 0273 du 22/11/2026, texte 1 (NOR VLOX2535066L), art. 1er : « huit » → « dix » ; relu le 01/12/2026.
  source: "https://www.legifrance.gouv.fr/jorf/id/JORFTEXT000055119241",
};
const ENC_STATUT_MAX_JOURS = 30;
function encStatutAge(today, S = ENC_STATUT) {
  const d = Date.parse(encIso(today) + "T00:00:00Z") - Date.parse(S.verifie_le + "T00:00:00Z");
  return Math.round(d / 864e5);
}
function encIso(d) {
  if (typeof d === "string" && /^\d{4}-\d{2}-\d{2}/.test(d)) return d.slice(0, 10);
  const x = d instanceof Date ? d : new Date();
  return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, "0")}-${String(x.getDate()).padStart(2, "0")}`;
}
function encParseCsv(text) {
  const s = String(text || "").replace(/^﻿/, "");
  const rows = [];
  let row = [], f = "", i = 0, q = false;
  const n = s.length;
  while (i < n) {
    const c = s[i];
    if (q) {
      if (c === '"') { if (s[i + 1] === '"') { f += '"'; i += 2; continue; } q = false; i++; continue; }
      f += c; i++; continue;
    }
    if (c === '"' && f === "") { q = true; i++; continue; }
    if (c === ",") { row.push(f); f = ""; i++; continue; }
    if (c === "\r" || c === "\n") {
      row.push(f); f = "";
      if (row.length > 1 || row[0] !== "") rows.push(row);
      row = [];
      i += c === "\r" && s[i + 1] === "\n" ? 2 : 1;
      continue;
    }
    f += c; i++;
  }
  if (f !== "" || row.length) { row.push(f); if (row.length > 1 || row[0] !== "") rows.push(row); }
  if (!rows.length) return [];
  const head = rows[0].map(h => h.trim());
  return rows.slice(1).map(r => Object.fromEntries(head.map((h, k) => [h, r[k] ?? ""])));
}
const encNum = v => { if (v == null || v === "") return null; const x = Number(String(v).replace(",", ".")); return Number.isFinite(x) ? x : null; };
const encListe = v => String(v || "").split("|").map(x => x.trim()).filter(Boolean);
function encCommune(communes, insee) {
  const c = String(insee || "");
  return (communes || []).find(x => x.code_insee === c) || null;
}
const encPartielle = c => !!c && !!c.perimetre && !/^commune enti/i.test(c.perimetre);
function encUrlSure(u) {
  try { const x = new URL(String(u || "")); return x.protocol === "https:" || x.protocol === "http:" ? x.href : ""; } catch { return ""; }
}
function encArrete(arretes, territoire, date) {
  const d = encIso(date);
  const l = (arretes || []).filter(a => a.territoire === territoire && a.date_debut);
  if (!l.length) return null;
  const actifs = l.filter(a => a.date_debut <= d && (!a.date_fin || d <= a.date_fin)).sort((a, b) => b.date_debut.localeCompare(a.date_debut));
  if (actifs.length) return { arrete: actifs[0], etat: "actif" };
  const passes = l.filter(a => a.date_debut <= d).sort((a, b) => (b.date_fin || "").localeCompare(a.date_fin || "") || b.date_debut.localeCompare(a.date_debut));
  if (passes.length) return { arrete: passes[0], etat: "echu" };
  const futurs = l.sort((a, b) => a.date_debut.localeCompare(b.date_debut));
  return { arrete: futurs[0], etat: "a-venir" };
}
function encIntervalle(lib) {
  const t = String(lib || "").toLowerCase().trim();
  let m = /^avant\s+(\d{4})$/.exec(t); if (m) return [-Infinity, Number(m[1]) - 1];
  m = /^(?:après|apres)\s+(\d{4})$/.exec(t); if (m) return [Number(m[1]) + 1, Infinity];
  m = /^(\d{4})\s*-\s*(\d{4})$/.exec(t); if (m) return [Number(m[1]), Number(m[2])];
  m = /^(\d{4})$/.exec(t); if (m) return [Number(m[1]), Number(m[1])];
  return null;
}
function encEpoquesPossibles(intervalle, epoques) {
  if (!intervalle) return [];
  const [a, b] = intervalle;
  return (epoques || []).filter(e => { const iv = encIntervalle(e); return iv && iv[0] <= b && a <= iv[1]; });
}
function encPiecesCle(p) {
  const n = encNum(p);
  return n == null || n < 1 ? null : Math.min(4, Math.round(n));
}
function encPiecesSurface(surf) {
  const s = encNum(surf);
  if (s == null || s <= 0) return null;
  return s <= 30 ? 1 : s <= 45 ? 2 : s <= 70 ? 3 : 4;
}
function encTypeCle(typesLogement, type) {
  const l = encListe(typesLogement);
  if (!l.length || l.includes("tous")) return "tous";
  const t = String(type || "").toUpperCase() === "M" ? "maison" : "appartement";
  return l.includes(t) ? t : l[0];
}
function encDansAnneau(x, y, ring) {
  let dedans = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const xi = ring[i][0], yi = ring[i][1], xj = ring[j][0], yj = ring[j][1];
    if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) dedans = !dedans;
  }
  return dedans;
}
function encDansPolygone(x, y, rings) {
  if (!rings || !rings.length || !encDansAnneau(x, y, rings[0])) return false;
  for (let k = 1; k < rings.length; k++) if (encDansAnneau(x, y, rings[k])) return false;
  return true;
}
function encPip(lon, lat, geom) {
  if (!geom || !Number.isFinite(lon) || !Number.isFinite(lat)) return false;
  if (geom.type === "Polygon") return encDansPolygone(lon, lat, geom.coordinates);
  if (geom.type === "MultiPolygon") return geom.coordinates.some(p => encDansPolygone(lon, lat, p));
  return false;
}
function encBbox(geom) {
  let a = Infinity, b = Infinity, c = -Infinity, d = -Infinity;
  const polys = geom.type === "Polygon" ? [geom.coordinates] : geom.type === "MultiPolygon" ? geom.coordinates : [];
  for (const p of polys) for (const [x, y] of (p[0] || [])) { if (x < a) a = x; if (y < b) b = y; if (x > c) c = x; if (y > d) d = y; }
  return [a, b, c, d];
}
function encZoneAuPoint(features, lon, lat) {
  for (const f of features || []) {
    if (!f || !f.geometry) continue;
    const bb = f._bb || (f._bb = encBbox(f.geometry));
    if (lon < bb[0] || lon > bb[2] || lat < bb[1] || lat > bb[3]) continue;
    if (encPip(lon, lat, f.geometry)) return f.properties || {};
  }
  return null;
}
function encZonesAdmissibles(communes, insee) {
  const c = String(insee || ""), out = [];
  const ajouter = x => { for (const z of encListe(x.zones)) if (!out.includes(z)) out.push(z); };
  for (const x of communes || []) if (x.code_insee === c) ajouter(x);       // la commune d'abord
  for (const x of communes || []) if (x.commune_parente === c) ajouter(x);  // puis les communes rattachées
  return out;
}
function encZoneAuto(features, lon, lat, zones, rows) {
  const p = encZoneAuPoint(features, lon, lat);
  if (!p || p.zone == null) return null;
  const z = String(p.zone);
  if (!(zones || []).includes(z) && !(rows || []).some(r => r.zone === z)) return null;
  return { zone: z, unite_nom: p.unite_nom || "", source: "adresse",
    quartier: /quartier/i.test(p.unite || "") && (rows || []).some(r => r.quartier_code) ? String(p.unite_code) : null };
}
function encTypeAvertissement(typesLogement, type) {
  const l = encListe(typesLogement);
  if (!l.length || l.includes("tous")) return "";
  const t = String(type || "").toUpperCase() === "M" ? "maison" : "appartement";
  return l.includes(t) ? "" : `L'arrêté ne publie des loyers de référence que pour : ${l.join(", ")}. Les valeurs affichées sont indicatives pour ${t === "maison" ? "une maison" : "un appartement"}.`;
}
function encLignes(rows, crit) {
  const m = crit.meuble ? "true" : "false";
  return (rows || []).filter(r => (crit.zone == null || r.zone === String(crit.zone))
    && (crit.quartier == null || !r.quartier_code || r.quartier_code === String(crit.quartier))
    && r.type_logement === crit.type && Number(r.nombre_pieces) === crit.pieces
    && r.epoque_construction === crit.epoque && String(r.meuble).toLowerCase() === m);
}
function encValeurs(lignes) {
  if (!lignes || !lignes.length) return null;
  const v = k => lignes.map(r => encNum(r[k])).filter(x => x != null);
  const ref = v("loyer_reference"), maj = v("loyer_reference_majore"), min = v("loyer_reference_minore");
  if (!maj.length) return null;
  const lo = a => a.length ? Math.min(...a) : null, hi = a => a.length ? Math.max(...a) : null;
  const fourchette = lo(maj) !== hi(maj) || lo(ref) !== hi(ref);
  if (!fourchette) return { ref: lo(ref), majore: lo(maj), minore: lo(min), fourchette: false, zoneNom: lignes[0].zone_nom || "" };
  return { ref: [lo(ref), hi(ref)], majore: [lo(maj), hi(maj)], minore: [lo(min), hi(min)], fourchette: true, zoneNom: "" };
}
function encPlafond(majore, surface) {
  const m = encNum(majore), s = encNum(surface);
  return m == null || s == null || s <= 0 ? null : m * s;
}
function encCalcul(ctx, p) {
  const manque = [];
  const pieces = encPiecesCle(p.pieces);
  if (!pieces) manque.push("pieces");
  const epoques = encListe(ctx.arrete.epoques_construction);
  if (!p.epoque || !epoques.includes(p.epoque)) manque.push("epoque");
  if (manque.length) return { manque };
  const type = encTypeCle(ctx.arrete.types_logement, p.type);
  let zone = null, quartier = null, zoneSource = "fourchette";
  if (ctx.zoneAuto) { zone = ctx.zoneAuto.zone; quartier = ctx.zoneAuto.quartier ?? null; zoneSource = ctx.zoneAuto.source || "adresse"; }
  else if (ctx.zones && ctx.zones.length === 1) { zone = ctx.zones[0]; zoneSource = "commune"; }
  else if (p.zone && (ctx.zones || []).includes(String(p.zone))) { zone = String(p.zone); zoneSource = "manuel"; }
  const crit = { type, pieces, epoque: p.epoque, meuble: !!p.meuble };
  let lignes;
  if (zone != null) lignes = encLignes(ctx.rows, { ...crit, zone, quartier });
  else lignes = (ctx.zones || []).flatMap(z => encLignes(ctx.rows, { ...crit, zone: z }));
  const valeurs = encValeurs(lignes);
  if (!valeurs) return { manque: [], vide: true, zone, zoneSource, crit };
  const surf = encNum(p.surf);
  const out = { valeurs, zone, zoneSource, crit, plafond: null, plafondBas: null, plafondHaut: null };
  if (valeurs.fourchette) { out.plafondBas = encPlafond(valeurs.majore[0], surf); out.plafondHaut = encPlafond(valeurs.majore[1], surf); }
  else out.plafond = encPlafond(valeurs.majore, surf);
  return out;
}
function encValiderCsv(t) {
  if (!/^﻿?[a-z_]+(,[a-z_]+)+\r?\n/.test(String(t || "").slice(0, 2000))) throw new Error("contenu inattendu");
  return t;
}
const ENC_COLS = ["zone", "zone_nom", "quartier_code", "quartier_nom", "type_logement", "nombre_pieces", "epoque_construction", "meuble",
  "loyer_reference", "loyer_reference_majore", "loyer_reference_minore"];
function encFiltrerLoyers(all, territoire, millesime) {
  return (all || []).filter(r => r.territoire === territoire && String(r.millesime) === String(millesime))
    .map(r => Object.fromEntries(ENC_COLS.map(k => [k, r[k]])));
}
function encFiltrerZonage(g, territoire, zonage) {
  return ((g && g.features) || []).filter(f => f && f.properties && f.properties.territoire === territoire && f.properties.zonage === zonage)
    .map(f => ({ type: "Feature", properties: f.properties, geometry: f.geometry }));
}
async function encContexteAvec(src, { insee, lat, lon, date }) {
  const commune = encCommune(await src.communes(), insee);
  if (!commune) return { hors: true };
  const sel = encArrete(await src.arretes(), commune.territoire, date || new Date());
  if (!sel) return { hors: true, sansArrete: true, commune };
  const { arrete, etat } = sel;
  const rows = await src.loyers(arrete.territoire, arrete.millesime);
  const zones = encZonesAdmissibles(await src.communes(), insee);
  // Commune encadrée seulement en partie (ex. Grenoble) : le point doit être dans une unité du zonage, sinon le bien est hors périmètre.
  const partielle = encPartielle(commune);
  let zoneAuto = null, zonageErr = "", horsZonage = false, zonageDispo = false;
  if ((zones.length > 1 || partielle) && Number.isFinite(lat) && Number.isFinite(lon) && arrete.zonage) {
    try {
      const feats = await src.zonage(arrete.territoire, arrete.zonage);
      zonageDispo = feats.length > 0;
      if (feats.length) {
        zoneAuto = encZoneAuto(feats, lon, lat, zones, rows);
        if (zoneAuto && !zones.includes(zoneAuto.zone)) zones.push(zoneAuto.zone);
        if (!zoneAuto) horsZonage = true;
      }
    } catch (e) { zonageErr = e.message; }
  }
  if (partielle && horsZonage) return { hors: true, horsPerimetre: true, commune, arrete, etat };
  return { commune, arrete, etat, rows, zones, zoneAuto, zonageErr, horsZonage, partielle, zonageDispo };
}

if (typeof module !== "undefined") module.exports = { ENC_BASE, ENC_SOURCE_PAGE, ENC_ATTRIBUTION, ENC_TTL, ENC_TIMEOUT, ENC_TIMEOUT_CORPS, ENC_TTL_VIDE, ENC_STATUT, ENC_STATUT_MAX_JOURS, encStatutAge, encIso, encParseCsv, encNum, encListe, encCommune, encPartielle, encUrlSure, encArrete, encIntervalle, encEpoquesPossibles, encPiecesCle, encPiecesSurface, encTypeCle, encDansAnneau, encDansPolygone, encPip, encBbox, encZoneAuPoint, encZonesAdmissibles, encZoneAuto, encTypeAvertissement, encLignes, encValeurs, encPlafond, encCalcul, encValiderCsv, ENC_COLS, encFiltrerLoyers, encFiltrerZonage, encContexteAvec };
