// Encadrement des loyers (lot 7) : loyers de référence, majorés et minorés d'un bien situé dans un territoire encadré, et plafond
// mensuel hors charges = loyer de référence majoré × surface. Bloc commun à la vue Investir et à la fiche (onglet Marché).
// Repère de tension : zonage A/B/C du ministère (API tabulaire data.gouv).
//
// Données : Loyer Conforme, jeu « Encadrement des loyers » (https://loyerconforme.com/open-data/encadrement-des-loyers),
// licence ODbL (attribution « Loyer Conforme, ODbL » obligatoire), CORS « * ». Producteur privé qui agrège les arrêtés préfectoraux :
// seul l'arrêté préfectoral fait foi. Fichiers :
// - communes.csv (14 Ko) : code_insee, nom, type, commune_parente, territoire, zones (« 1|2|3 »)… → chargé d'abord ;
// - arretes.csv (11 Ko) : territoire, millesime, date_debut, date_fin, arrete_date, source_url, zonage, types_logement, epoques_construction ;
// - loyers-reference.csv (6 Mo) : valeurs en €/m² HORS CHARGES par territoire, millésime, zone (et quartier à Paris), type, pièces,
//   époque de construction et meublé → téléchargé une seule fois, filtré au territoire et au millésime utiles, seul le filtrat est gardé ;
// - zonages.geojson (1,6 Mo) : unités géographiques (IRIS, quartiers…) avec leur zone → filtré au zonage de l'arrêté.
// Fonctions pures préfixées enc… exportées pour les tests (tests/encadrement.test.js) ; réseau et DOM protégés.

const ENC_BASE = "https://loyerconforme.com/open-data/encadrement-des-loyers/";
const ENC_SOURCE_PAGE = "https://loyerconforme.com/open-data/encadrement-des-loyers";
const ENC_ATTRIBUTION = "Loyer Conforme, ODbL";
const ENC_TTL = 7 * 864e5;        // cache local des petits fichiers et des filtrats (les arrêtés changent au plus une fois par an et par territoire)
const ENC_TIMEOUT = 30000;        // délai d'arrivée des en-têtes
const ENC_TIMEOUT_CORPS = 120000; // délai de lecture du corps : le CSV de 6 Mo peut être lent sur mobile
const ENC_TTL_VIDE = 864e5;       // « aucune géométrie » (ex. Grenoble) : marqueur gardé un jour
const ENC_ABC_RES = "13f7282b-8a25-43ab-9713-8bb4e476df55"; // « Liste ensemble des communes - Zonage ABC en vigueur 26 juin 2026 »
const ENC_ABC_JEU = "656715871172d08f8f680063";
const ENC_ABC_TABULAR = "https://tabular-api.data.gouv.fr/api/resources";

// Statut juridique du dispositif (à revoir à chaque évolution législative).
// Revérifié le 01/12/2026 dans le Journal officiel : loi n° 2026-1072 du 21 novembre 2026 (NOR VLOX2535066L), JO n° 273 du
// 22 novembre 2026, texte 1 ; article 1er : durée de l'expérimentation de l'article 140 de la loi ELAN portée de huit à dix ans.
// Un test (tests/encadrement.test.js) échoue 30 jours après verifie_le : revérifier alors le statut juridique.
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
// Âge maximal (jours) de la vérification du statut avant que le test de péremption n'échoue.
const ENC_STATUT_MAX_JOURS = 30;
// Jours écoulés depuis la vérification du statut (date locale du jour par défaut).
function encStatutAge(today, S = ENC_STATUT) {
  const d = Date.parse(encIso(today) + "T00:00:00Z") - Date.parse(S.verifie_le + "T00:00:00Z");
  return Math.round(d / 864e5);
}
// Statut juridique replié (details/summary) : résumé visible, texte complet et source à la demande.
function encStatutHtml(S = ENC_STATUT) {
  return `<details class="enc-statut-det"><summary>Statut juridique : ${encEsc(S.resume)}</summary><p class="hint">${encEsc(S.texte)} Vérifié le ${encDateFr(S.verifie_le)} (<a href="${encEsc(S.source)}" target="_blank" rel="noopener">Journal officiel sur Légifrance</a>).</p></details>`;
}

// Communes à arrondissements : le zonage A/B/C est publié pour la commune entière.
const ENC_ARR_PARENT = [[75101, 75120, "75056"], [69381, 69389, "69123"], [13201, 13216, "13055"]];

// ---------- Pures ----------

const encEsc = s => String(s ?? "").replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const encM2 = v => v == null ? "–" : v.toLocaleString("fr-FR", { minimumFractionDigits: 1, maximumFractionDigits: 2 }) + " €/m²";
const encEur = v => v == null ? "–" : Math.round(v).toLocaleString("fr-FR") + " €";
const encDateFr = iso => { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso || "")); return m ? `${m[3]}/${m[2]}/${m[1]}` : ""; };
// Date locale → « AAAA-MM-JJ » (comparaisons de chaînes ISO, sans fuseau).
function encIso(d) {
  if (typeof d === "string" && /^\d{4}-\d{2}-\d{2}/.test(d)) return d.slice(0, 10);
  const x = d instanceof Date ? d : new Date();
  return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, "0")}-${String(x.getDate()).padStart(2, "0")}`;
}

// Analyse CSV (RFC 4180) : séparateur virgule, champs entre guillemets pouvant contenir virgules, guillemets doublés et sauts de ligne,
// fins de ligne CRLF ou LF, BOM toléré. → tableau d'objets indexés par l'en-tête ; lignes vides ignorées.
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

// Commune encadrée (ligne de communes.csv) ou null.
function encCommune(communes, insee) {
  const c = String(insee || "");
  return (communes || []).find(x => x.code_insee === c) || null;
}

// Commune couverte seulement en partie par l'encadrement (colonne perimetre ≠ « commune entière »).
const encPartielle = c => !!c && !!c.perimetre && !/^commune enti/i.test(c.perimetre);
// URL de source affichable : http(s) seulement (les données tierces ne doivent pas injecter de lien javascript:).
function encUrlSure(u) {
  try { const x = new URL(String(u || "")); return x.protocol === "https:" || x.protocol === "http:" ? x.href : ""; } catch { return ""; }
}

// Arrêté applicable à une date pour un territoire :
// { arrete, etat: "actif" } si date_debut ≤ date ≤ date_fin ; sinon le dernier arrêté commencé { etat: "echu" } ;
// sinon le prochain { etat: "a-venir" } ; null si le territoire n'a aucun arrêté.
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

// Intervalle d'années d'un libellé d'époque : « avant 1946 » → [-∞, 1945] ; « 1946-1970 » → [1946, 1970] ; « après 1990 » → [1991, +∞].
// Sert aussi pour les périodes ADEME (« avant 1948 », « 1948-1974 », « après 2021 »). null si illisible.
function encIntervalle(lib) {
  const t = String(lib || "").toLowerCase().trim();
  let m = /^avant\s+(\d{4})$/.exec(t); if (m) return [-Infinity, Number(m[1]) - 1];
  m = /^(?:après|apres)\s+(\d{4})$/.exec(t); if (m) return [Number(m[1]) + 1, Infinity];
  m = /^(\d{4})\s*-\s*(\d{4})$/.exec(t); if (m) return [Number(m[1]), Number(m[2])];
  m = /^(\d{4})$/.exec(t); if (m) return [Number(m[1]), Number(m[1])];
  return null;
}

// Intervalle de construction d'un DPE ADEME (année exacte, sinon période) ou null.
function encConstructionDpe(r) {
  const a = encNum(r && r.annee_construction);
  if (a && a > 1000) return [a, a];
  return encIntervalle(r && r.periode_construction);
}

// Époques de l'arrêté compatibles avec un intervalle de construction [min, max] (liste ordonnée des libellés).
// Une seule → époque déduite ; plusieurs → à choisir (ex. période ADEME « 1989-2000 » contre « 1971-1990 | après 1990 »).
function encEpoquesPossibles(intervalle, epoques) {
  if (!intervalle) return [];
  const [a, b] = intervalle;
  return (epoques || []).filter(e => { const iv = encIntervalle(e); return iv && iv[0] <= b && a <= iv[1]; });
}

// Nombre de pièces → clé du référentiel (1 à 4 ; « 4 pièces et plus »). null si inconnu.
function encPiecesCle(p) {
  const n = encNum(p);
  return n == null || n < 1 ? null : Math.min(4, Math.round(n));
}
// Pièces estimées d'après la surface (repère affiché comme tel, modifiable) : ≤ 30 m² → 1, ≤ 45 → 2, ≤ 70 → 3, au-delà 4.
function encPiecesSurface(surf) {
  const s = encNum(surf);
  if (s == null || s <= 0) return null;
  return s <= 30 ? 1 : s <= 45 ? 2 : s <= 70 ? 3 : 4;
}

// Type de logement du référentiel : « tous » si l'arrêté ne distingue pas, sinon appartement / maison.
function encTypeCle(typesLogement, type) {
  const l = encListe(typesLogement);
  if (!l.length || l.includes("tous")) return "tous";
  const t = String(type || "").toUpperCase() === "M" ? "maison" : "appartement";
  return l.includes(t) ? t : l[0];
}

// Point dans un anneau (lancer de rayon ; coordonnées [lon, lat]).
function encDansAnneau(x, y, ring) {
  let dedans = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const xi = ring[i][0], yi = ring[i][1], xj = ring[j][0], yj = ring[j][1];
    if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) dedans = !dedans;
  }
  return dedans;
}
// Point dans un polygone GeoJSON (anneau extérieur, trous exclus).
function encDansPolygone(x, y, rings) {
  if (!rings || !rings.length || !encDansAnneau(x, y, rings[0])) return false;
  for (let k = 1; k < rings.length; k++) if (encDansAnneau(x, y, rings[k])) return false;
  return true;
}
// Point (lon, lat) dans une géométrie Polygon ou MultiPolygon.
function encPip(lon, lat, geom) {
  if (!geom || !Number.isFinite(lon) || !Number.isFinite(lat)) return false;
  if (geom.type === "Polygon") return encDansPolygone(lon, lat, geom.coordinates);
  if (geom.type === "MultiPolygon") return geom.coordinates.some(p => encDansPolygone(lon, lat, p));
  return false;
}
// Boîte englobante d'une géométrie (pré-filtre rapide) : [minX, minY, maxX, maxY].
function encBbox(geom) {
  let a = Infinity, b = Infinity, c = -Infinity, d = -Infinity;
  const polys = geom.type === "Polygon" ? [geom.coordinates] : geom.type === "MultiPolygon" ? geom.coordinates : [];
  for (const p of polys) for (const [x, y] of (p[0] || [])) { if (x < a) a = x; if (y < b) b = y; if (x > c) c = x; if (y > d) d = y; }
  return [a, b, c, d];
}
// Unité du zonage contenant le point : propriétés { zone, unite, unite_code, unite_nom, … } ou null.
function encZoneAuPoint(features, lon, lat) {
  for (const f of features || []) {
    if (!f || !f.geometry) continue;
    const bb = f._bb || (f._bb = encBbox(f.geometry));
    if (lon < bb[0] || lon > bb[2] || lat < bb[1] || lat > bb[3]) continue;
    if (encPip(lon, lat, f.geometry)) return f.properties || {};
  }
  return null;
}

// Zones admissibles d'une commune : les siennes et celles des communes qui lui sont rattachées (ancienne commune fusionnée,
// commune associée : ex. Saint-Denis 93066 et l'ex-Pierrefitte 93059, secteur 317). Ordre : la commune, puis les communes rattachées, sans doublon.
function encZonesAdmissibles(communes, insee) {
  const c = String(insee || ""), out = [];
  const ajouter = x => { for (const z of encListe(x.zones)) if (!out.includes(z)) out.push(z); };
  for (const x of communes || []) if (x.code_insee === c) ajouter(x);       // la commune d'abord
  for (const x of communes || []) if (x.commune_parente === c) ajouter(x);  // puis les communes rattachées
  return out;
}
// Zone trouvée par point-dans-polygone : acceptée si elle fait partie des zones admissibles ou si l'arrêté publie des loyers pour
// elle (unité du même territoire). → { zone, unite_nom, source, quartier } ou null.
function encZoneAuto(features, lon, lat, zones, rows) {
  const p = encZoneAuPoint(features, lon, lat);
  if (!p || p.zone == null) return null;
  const z = String(p.zone);
  if (!(zones || []).includes(z) && !(rows || []).some(r => r.zone === z)) return null;
  return { zone: z, unite_nom: p.unite_nom || "", source: "adresse",
    quartier: /quartier/i.test(p.unite || "") && (rows || []).some(r => r.quartier_code) ? String(p.unite_code) : null };
}
// Avertissement : maison dans un arrêté qui ne publie que des loyers d'appartements (ou l'inverse).
function encTypeAvertissement(typesLogement, type) {
  const l = encListe(typesLogement);
  if (!l.length || l.includes("tous")) return "";
  const t = String(type || "").toUpperCase() === "M" ? "maison" : "appartement";
  return l.includes(t) ? "" : `L'arrêté ne publie des loyers de référence que pour : ${l.join(", ")}. Les valeurs affichées sont indicatives pour ${t === "maison" ? "une maison" : "un appartement"}.`;
}
// Paramètres du bloc après une mise à jour : une zone choisie à la main ne survit pas à un changement de commune.
function encParamsMaj(P, np) {
  const out = { ...P, ...np };
  if (np && "insee" in np && String(np.insee || "") !== String(P.insee || "")) out.zone = "";
  return out;
}

// Lignes de loyers correspondant aux critères. crit : { zone, quartier, type (clé), pieces (1-4), epoque, meuble (bool) }.
function encLignes(rows, crit) {
  const m = crit.meuble ? "true" : "false";
  return (rows || []).filter(r => (crit.zone == null || r.zone === String(crit.zone))
    && (crit.quartier == null || !r.quartier_code || r.quartier_code === String(crit.quartier))
    && r.type_logement === crit.type && Number(r.nombre_pieces) === crit.pieces
    && r.epoque_construction === crit.epoque && String(r.meuble).toLowerCase() === m);
}

// Valeurs de référence d'un jeu de lignes : { ref, majore, minore } si toutes les lignes concordent (ex. quartiers d'un même
// secteur parisien), sinon les bornes { ref: [min, max], … } avec fourchette: true. null si aucune ligne.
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

// Plafond mensuel hors charges = loyer de référence majoré (€/m²) × surface (m²) ; null si incalculable.
function encPlafond(majore, surface) {
  const m = encNum(majore), s = encNum(surface);
  return m == null || s == null || s <= 0 ? null : m * s;
}

// Calcul complet (pur) à partir du contexte chargé et des paramètres du bien.
// ctx : { commune, arrete, etat, rows, zoneAuto: { zone, quartier, unite_nom } | null, zones: [codes] }
// p : { surf, type ("A"|"M"), pieces, epoque, meuble, zone (choix manuel, "" = toutes) }
// → { manque: [..] } (paramètres à compléter) ou { valeurs, plafond, plafondBas, plafondHaut, zone, zoneSource, crit }.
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

// Calcul élargi du bloc du site, même règle que le panneau de l'extension (rtEncadrement) : pièces inconnues → estimées d'après la
// surface (signalé) ; époque inconnue → fourchette de toutes les époques de l'arrêté (le bas sert au calcul, par prudence).
// → résultat d'encCalcul + { piecesEstimees, epoqueFourchette } ; { manque: ["pieces"] } si ni pièces ni surface.
function encCalculLarge(ctx, p) {
  let pieces = encPiecesCle(p.pieces), piecesEstimees = false;
  if (!pieces) { pieces = encPiecesSurface(p.surf); piecesEstimees = pieces != null; }
  if (!pieces) return { manque: ["pieces"] };
  const epoques = encListe(ctx.arrete.epoques_construction);
  if (p.epoque && epoques.includes(p.epoque)) return { ...encCalcul(ctx, { ...p, pieces }), piecesEstimees, epoqueFourchette: false };
  if (!epoques.length) return { manque: ["epoque"] };
  // Époques compatibles avec la date de construction du DPE (fiche) : la fourchette se limite à celles-ci (au moins deux, sinon
  // l'époque est déjà fixée par l'appelant) ; à défaut, toutes les époques de l'arrêté.
  const possibles = Array.isArray(p.epoquesPossibles) ? epoques.filter(e => p.epoquesPossibles.includes(e)) : [];
  const parmi = possibles.length > 1 ? possibles : epoques, epoquesRestreintes = parmi !== epoques ? parmi : null;
  const tous = parmi.map(e => encCalcul(ctx, { ...p, pieces, epoque: e })), rs = tous.filter(r => r.valeurs);
  if (!rs.length) return { manque: [], vide: true, zone: tous[0].zone, zoneSource: tous[0].zoneSource, crit: tous[0].crit, piecesEstimees, epoqueFourchette: true, epoquesRestreintes };
  const bornes = (f, g) => { const a = rs.map(f).filter(Number.isFinite), b = rs.map(g).filter(Number.isFinite); return a.length && b.length ? [Math.min(...a), Math.max(...b)] : [null, null]; };
  const bas = x => Array.isArray(x) ? x[0] : x, haut = x => Array.isArray(x) ? x[1] : x;
  const val = k => { const [l, h] = bornes(r => bas(r.valeurs[k]), r => haut(r.valeurs[k])); return l != null && l === h ? l : [l, h]; };
  const valeurs = { ref: val("ref"), majore: val("majore"), minore: val("minore"), zoneNom: "" };
  valeurs.fourchette = Array.isArray(valeurs.majore) || Array.isArray(valeurs.ref);
  const [pb, ph] = bornes(r => r.plafond ?? r.plafondBas, r => r.plafond ?? r.plafondHaut);
  const unique = pb != null && Math.abs(pb - ph) < 0.005;
  return { valeurs, zone: rs[0].zone, zoneSource: rs[0].zoneSource, crit: { ...rs[0].crit, epoque: "" },
    plafond: unique ? pb : null, plafondBas: unique ? null : pb, plafondHaut: unique ? null : ph, piecesEstimees, epoqueFourchette: true, epoquesRestreintes };
}

// Zonage A/B/C : libellé normalisé (« Abis » → « A bis »), ou "" si inconnu.
function encAbcLibelle(v) {
  const t = String(v || "").replace(/\s+/g, "").toUpperCase();
  return { ABIS: "A bis", A: "A", B1: "B1", B2: "B2", C: "C" }[t] || "";
}
// Valeur de la colonne « Zonage ABC… » d'une ligne de la ressource tabulaire (le nom de colonne porte la date d'effet).
function encAbcLigne(row) {
  if (!row) return null;
  const col = Object.keys(row).find(k => /^Zonage ABC/i.test(k));
  return col ? { zone: encAbcLibelle(row[col]), colonne: col } : null;
}
// Code INSEE interrogé pour le zonage A/B/C (arrondissement → commune).
function encAbcInsee(insee) {
  const n = Number(insee);
  for (const [a, b, p] of ENC_ARR_PARENT) if (n >= a && n <= b) return p;
  return String(insee || "");
}
const ENC_ABC_TEXTE = {
  "A bis": "zone la plus tendue : la demande de logements dépasse très nettement l'offre (Paris et une partie de l'Île-de-France, quelques communes frontalières ou touristiques).",
  A: "zone tendue : forte demande de logements par rapport à l'offre (grandes agglomérations).",
  B1: "zone intermédiaire haute : demande soutenue (grandes villes et leur périphérie, villes chères).",
  B2: "zone intermédiaire : demande modérée (villes moyennes).",
  C: "zone détendue : la demande de logements est plutôt faible au regard de l'offre.",
};

// ---------- Réseau (au mieux : cache local de js/cache.js s'il est présent, sinon réseau) ----------

// Délai propre aux en-têtes (ENC_TIMEOUT), puis délai plus long pour le corps (6 Mo en connexion lente).
async function encFetchText(url, delaiCorps = ENC_TIMEOUT_CORPS) {
  const ctl = new AbortController();
  let t = setTimeout(() => ctl.abort(), ENC_TIMEOUT);
  try {
    const r = await fetch(url, { signal: ctl.signal });
    if (!r.ok) throw new Error("HTTP " + r.status);
    clearTimeout(t); t = setTimeout(() => ctl.abort(), delaiCorps);
    return await r.text();
  } catch (e) {
    throw new Error(e && e.name === "AbortError" ? "délai dépassé" : (e && e.message) || "erreur réseau");
  } finally { clearTimeout(t); }
}
// Un fichier CSV de la source commence par une ligne d'en-tête (sinon : page d'erreur HTML renvoyée avec un code 200, etc.).
function encValiderCsv(t) {
  if (!/^﻿?[a-z_]+(,[a-z_]+)+\r?\n/.test(String(t || "").slice(0, 2000))) throw new Error("contenu inattendu");
  return t;
}
// Petit fichier CSV via le cache local (7 jours).
async function encPetitCsv(nom) {
  const url = ENC_BASE + nom;
  let timer;
  const texte = typeof cacheFetchText === "function"
    ? await Promise.race([cacheFetchText(url, ENC_TTL, { nom: "Loyer Conforme", valider: encValiderCsv }),
      new Promise((_, ko) => { timer = setTimeout(() => ko(new Error("délai dépassé")), ENC_TIMEOUT); })]).finally(() => clearTimeout(timer))
    : encValiderCsv(await encFetchText(url));
  return encParseCsv(texte);
}
const encMem = new Map();
// Promesse mémorisée ; retirée en cas d'échec (le bouton « Réessayer » relance).
function encMemo(cle, fn) {
  if (!encMem.has(cle)) { const p = fn(); encMem.set(cle, p); p.catch(() => encMem.delete(cle)); }
  return encMem.get(cle);
}
const encCommunes = () => encMemo("communes", () => encPetitCsv("communes.csv"));
const encArretes = () => encMemo("arretes", () => encPetitCsv("arretes.csv"));
// Gros fichiers : téléchargés une fois par session au plus, et seulement s'ils ne sont pas déjà filtrés dans le cache local.
// Le TEXTE brut reste en mémoire pour la session (≈ 6 + 1,6 Mo : un second territoire ne re-télécharge rien) ; les objets
// analysés (27 000 lignes, géométries) ne vivent que le temps du filtrage.
const encGrosLoyers = () => encMemo("loyers-texte", () => encFetchText(ENC_BASE + "loyers-reference.csv").then(encValiderCsv));
const encGrosZonages = () => encMemo("zonages-texte", () => encFetchText(ENC_BASE + "zonages.geojson"));
const encCacheCle = (...p) => typeof cacheKey === "function" ? cacheKey("enc", ...p) : ["enc", ...p].join("|");
// ttlVide : durée de cache d'un résultat vide (0 : jamais, ex. loyers d'un millésime pas encore publié par la source).
async function encFiltrat(cle, charger, ttlVide = 0) {
  if (typeof cacheGet === "function") { const hit = await cacheGet(cle); if (hit !== undefined) return hit; }
  const v = await charger();
  const ttl = Array.isArray(v) && v.length ? ENC_TTL : ttlVide;
  if (typeof cacheSet === "function" && ttl > 0) cacheSet(cle, v, ttl).catch(() => {});
  return v;
}
const ENC_COLS = ["zone", "zone_nom", "quartier_code", "quartier_nom", "type_logement", "nombre_pieces", "epoque_construction", "meuble",
  "loyer_reference", "loyer_reference_majore", "loyer_reference_minore"];
// Filtrat (pur) des lignes de loyers analysées : territoire et millésime, colonnes utiles seulement (réutilisé par l'extension).
function encFiltrerLoyers(all, territoire, millesime) {
  return (all || []).filter(r => r.territoire === territoire && String(r.millesime) === String(millesime))
    .map(r => Object.fromEntries(ENC_COLS.map(k => [k, r[k]])));
}
// Filtrat (pur) des unités du zonage (géométries) d'un territoire, à partir du GeoJSON analysé (réutilisé par l'extension).
function encFiltrerZonage(g, territoire, zonage) {
  return ((g && g.features) || []).filter(f => f && f.properties && f.properties.territoire === territoire && f.properties.zonage === zonage)
    .map(f => ({ type: "Feature", properties: f.properties, geometry: f.geometry }));
}
// Extraits précalculés publiés avec le site (scripts/encadrement/extraits.js, workflow de publication ; même origine, CSP « self ») :
// data/encadrement/index.json + <territoire>.json (lignes de loyers des millésimes utiles, unités des zonages ; ODbL, NOTICE.txt).
// Lus en priorité : le navigateur évite loyers-reference.csv (6 Mo) et zonages.geojson (1,6 Mo). Repli sur la source Loyer Conforme
// si l'extrait est absent (file://, site servi sans données, millésime non précalculé), illisible, trop vieux (plus de 45 jours :
// rafraîchissement mensuel arrêté) ou incohérent avec la source (nombre de lignes ≠ nb_loyers d'arretes.csv, lu en direct : millésime
// complété ou republié depuis la génération). Un zonage sans unité à la source (Grenoble) est déclaré dans `zonages_absents` de
// l'extrait : tenu pour vide sans relire zonages.geojson ; vide sans être déclaré (extrait antérieur) : relu à la source, comme avant.
const ENC_LOCAL = "data/encadrement/";
const ENC_LOCAL_FORMAT = 1;
const ENC_LOCAL_DELAI_INDEX = 5000;
const ENC_LOCAL_DELAI = 15000;
const ENC_LOCAL_AGE_MAX = 45; // jours
// Extrait de territoire valide (pur) : format connu, bon territoire, colonnes identiques à ENC_COLS.
function encExtraitValide(doc, territoire) {
  return !!doc && doc.format === ENC_LOCAL_FORMAT && doc.territoire === territoire && Array.isArray(doc.colonnes)
    && doc.colonnes.join(",") === ENC_COLS.join(",") && !!doc.loyers && typeof doc.loyers === "object" && !!doc.zonages && typeof doc.zonages === "object";
}
const encPropre = (o, k) => !!o && typeof o === "object" && Object.prototype.hasOwnProperty.call(o, k);
// Lignes d'un millésime d'un extrait (objets indexés par ENC_COLS, comme encFiltrerLoyers) ; null si le millésime n'y est pas ou si
// leur nombre diffère de nbLoyers (colonne nb_loyers de l'arrêté, lue à la source ; inconnue → null, par prudence).
function encExtraitLoyers(doc, millesime, nbLoyers) {
  const l = doc && encPropre(doc.loyers, String(millesime)) ? doc.loyers[String(millesime)] : null;
  if (!Array.isArray(l) || !l.length || !l.every(r => Array.isArray(r) && r.length === ENC_COLS.length)) return null;
  if (encNum(nbLoyers) !== l.length) return null;
  return l.map(r => Object.fromEntries(ENC_COLS.map((k, i) => [k, r[i] == null ? "" : String(r[i])])));
}
// Unités d'un zonage d'un extrait ; [] si l'extrait le déclare sans unité à la source (zonages_absents) ; null s'il n'y est pas, ou
// s'il est vide sans être déclaré (extrait antérieur : relu à la source). Compromis accepté : des géométries publiées par la source
// après la génération ne sont vues qu'à la génération suivante (mensuelle ou à la publication du site), comme pour un zonage non vide.
function encExtraitZonage(doc, zonage) {
  const z = doc && encPropre(doc.zonages, String(zonage)) ? doc.zonages[String(zonage)] : null;
  if (!Array.isArray(z)) return null;
  if (z.length) return z;
  return Array.isArray(doc.zonages_absents) && doc.zonages_absents.includes(String(zonage)) ? [] : null;
}
// URL (relative à la page) de l'extrait d'un territoire d'après l'index ; null si absent, suspect ou index de plus de 45 jours.
function encExtraitUrl(index, territoire, today) {
  const e = index && index.format === ENC_LOCAL_FORMAT && encPropre(index.territoires, territoire) ? index.territoires[territoire] : null;
  if (!e || !/^[a-z0-9-]+\.json$/.test(String(e.fichier || ""))) return null;
  const gen = /^\d{4}-\d{2}-\d{2}/.test(String(index.genere_le || "")) ? Date.parse(String(index.genere_le).slice(0, 10) + "T00:00:00Z") : NaN;
  const age = (Date.parse(encIso(today) + "T00:00:00Z") - gen) / 864e5;
  if (!(age <= ENC_LOCAL_AGE_MAX)) return null;
  return ENC_LOCAL + e.fichier + (/^[0-9a-f]{6,64}$/.test(String(e.empreinte || "")) ? "?v=" + e.empreinte : "");
}
// JSON de même origine : null en file:// (fetch interdit), hors navigateur, sur une réponse HTTP d'erreur ou un contenu illisible
// (réponse définitive, mémorisée) ; rejette sur une erreur réseau ou un délai dépassé (non mémorisé : nouvel essai au prochain bien).
async function encLocalJson(url, delai) {
  if (typeof location === "undefined" || !/^https?:$/.test(location.protocol) || typeof fetch !== "function") return null;
  const ctl = new AbortController(), t = setTimeout(() => ctl.abort(), delai);
  try {
    const r = await fetch(url, { signal: ctl.signal });
    if (!r.ok) return null;
    try { return await r.json(); } catch (e) { if (e && e.name === "AbortError") throw e; return null; }
  } finally { clearTimeout(t); }
}
// Index et extraits mémorisés pour la session (au plus une requête 404 si le site est publié sans extraits).
const encLocalIndex = () => encMemo("extrait-index", () => encLocalJson(ENC_LOCAL + "index.json", ENC_LOCAL_DELAI_INDEX));
const encLocalTerritoire = territoire => encMemo("extrait-territoire|" + territoire, async () => {
  const url = encExtraitUrl(await encLocalIndex(), territoire);
  const doc = url ? await encLocalJson(url, ENC_LOCAL_DELAI) : null;
  return encExtraitValide(doc, territoire) ? doc : null;
});
const encLocalOuNull = territoire => encLocalTerritoire(territoire).catch(() => null);
// nb_loyers de l'arrêté d'un territoire et d'un millésime (arretes.csv, déjà chargé par encContexteAvec) ; null si inconnu.
const encNbLoyers = async (territoire, millesime) => {
  const a = (await encArretes().catch(() => [])).find(x => x.territoire === territoire && String(x.millesime) === String(millesime));
  return a ? a.nb_loyers : null;
};
// Lignes de loyers d'un territoire et d'un millésime (colonnes utiles seulement) : extrait publié avec le site, sinon la source.
const encLoyers = (territoire, millesime) => encMemo(`loyers|${territoire}|${millesime}`, () => encFiltrat(encCacheCle("loyers", territoire, millesime), async () =>
  encExtraitLoyers(await encLocalOuNull(territoire), millesime, await encNbLoyers(territoire, millesime))
  || encFiltrerLoyers(encParseCsv(await encGrosLoyers()), territoire, millesime))); // analysé puis abandonné : seul le filtrat est conservé
// Unités du zonage (géométries) d'un territoire : extrait publié avec le site, sinon la source.
const encZonage = (territoire, zonage) => encMemo(`zonage|${territoire}|${zonage}`, () => encFiltrat(encCacheCle("zonage", territoire, zonage), async () =>
  encExtraitZonage(await encLocalOuNull(territoire), zonage)
  || encFiltrerZonage(JSON.parse(await encGrosZonages()), territoire, zonage), ENC_TTL_VIDE)); // aucune géométrie (Grenoble ; extrait déclarant le zonage absent, ou source) : marqueur d'un jour

// Contexte d'encadrement d'une commune : { hors: true } hors territoire encadré, sinon
// { commune, arrete, etat, rows, zones, zoneAuto, zonageErr }. lon/lat facultatifs (point-dans-polygone).
const encContexte = args => encContexteAvec({ communes: encCommunes, arretes: encArretes, loyers: encLoyers, zonage: encZonage }, args);
// Même calcul avec des sources injectées (sans réseau ni DOM : réutilisé par l'extension, qui charge les fichiers par son service worker).
// src : { communes(), arretes(), loyers(territoire, millesime), zonage(territoire, zonage) } → promesses des lignes / unités.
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

// Zonage A/B/C d'une commune : { zone, colonne } ou null (commune absente) ; mémorisé.
async function encAbc(insee) {
  const code = encAbcInsee(insee);
  return encMemo("abc|" + code, async () => {
    const url = `${ENC_ABC_TABULAR}/${ENC_ABC_RES}/data/?CODGEO__exact=${encodeURIComponent(code)}&page_size=1`;
    const ctl = new AbortController(), t = setTimeout(() => ctl.abort(), 15000);
    try {
      const r = await fetch(url, { signal: ctl.signal });
      if (!r.ok) throw new Error("HTTP " + r.status);
      const j = await r.json();
      return encAbcLigne(j && Array.isArray(j.data) ? j.data[0] : null);
    } catch (e) {
      throw new Error(e && e.name === "AbortError" ? "délai dépassé" : (e && e.message) || "erreur réseau");
    } finally { clearTimeout(t); }
  });
}

// ---------- Bloc d'encadrement (Investir et fiche) ----------


// Monte le bloc dans el et renvoie { maj(params), contexte() }.
// params : { insee, lat, lon, surf, type, pieces, piecesEstimees, epoque, epoquesPossibles (indices), meuble, zone,
//            titre, compact (fiche), avecOption (case « ignorer l'encadrement »), ignorer (bool), lien(res) → URL }.
// onChange(etat) : { plafond|null, plafondBas, plafondHaut, ignorer, epoque, meuble, zone, pieces, actif } ou null hors territoire.
function encBloc(el, params, onChange) {
  if (!el) return { maj() {}, contexte: () => null };
  const P = { ...params };
  let ctx = null, cleCtx = "", tok = 0, err = "", liveTimer = null, motif = "";
  const uid = "enc" + Math.random().toString(36).slice(2, 7);
  const notifier = v => { if (typeof onChange === "function") try { onChange(v); } catch (e) { console.error(e); } };
  const titre = P.titre || "Encadrement des loyers";
  const h3 = `<h3>${encEsc(titre)}</h3>`;
  // Squelette stable : seul le corps est réécrit, la région live (résumé court, avec anti-rebond) n'est jamais recréée.
  const corps = () => {
    let c = el.querySelector(":scope > .enc-bloc > .enc-corps");
    if (!c) {
      el.innerHTML = `<div class="enc-bloc">${h3}<div class="enc-corps"></div><p class="sr enc-live" role="status" aria-live="polite"></p></div>`;
      c = el.querySelector(".enc-corps");
    }
    return c;
  };
  const annonce = txt => {
    clearTimeout(liveTimer);
    liveTimer = setTimeout(() => { const l = el.querySelector(".enc-live"); if (l && l.textContent !== txt) l.textContent = txt; }, 700);
  };

  function charger() {
    const my = ++tok;
    cleCtx = [P.insee, P.lat, P.lon].join("|"); ctx = null; err = "";
    if (!P.insee) { el.innerHTML = ""; notifier(null); return; }
    corps().innerHTML = `<p class="hint">Vérification de l'encadrement des loyers…</p>`;
    annonce("Vérification de l'encadrement des loyers.");
    notifier(etatSortie(null, true)); // l'ancien plafond n'est plus valable pendant le chargement
    encContexte({ insee: P.insee, lat: P.lat, lon: P.lon }).then(c => {
      if (my !== tok) return;
      ctx = c; rendre();
    }).catch(e => {
      if (my !== tok) return;
      err = e.message || "erreur réseau";
      const c = corps();
      c.innerHTML = `<p class="hint">Encadrement des loyers : données indisponibles (${encEsc(err)}).</p>`;
      annonce(`Encadrement des loyers : données indisponibles.`);
      const b = document.createElement("button");
      b.type = "button"; b.className = "sec inv-retry"; b.textContent = "Réessayer";
      b.addEventListener("click", charger);
      c.firstChild.appendChild(b);
      notifier({ ...etatSortie(null, true), erreur: true }); // erreur réseau : zone et option conservées (lien partagé intact)
    });
  }

  function rendre() {
    if (!ctx) return;
    if (ctx.hors) {
      clearTimeout(liveTimer);
      if (ctx.horsPerimetre) {
        const src = encUrlSure(ctx.arrete && ctx.arrete.source_url);
        el.innerHTML = `<p class="hint enc-hors">Encadrement des loyers : la commune n'est encadrée qu'en partie et l'adresse est hors du périmètre (${encEsc(ctx.commune.territoire_nom)}).${src ? ` <a href="${encEsc(src)}" target="_blank" rel="noopener">Arrêté et source officielle</a>.` : ""} Source : ${encEsc(ENC_ATTRIBUTION)}.</p>`;
      } else el.innerHTML = P.compact ? "" : `<p class="hint enc-hors">Commune hors des territoires d'encadrement des loyers (source : ${encEsc(ENC_ATTRIBUTION)}).</p>`;
      P.ignorer = false;
      notifier(null);
      return;
    }
    const focus = el.contains(document.activeElement) && document.activeElement.id ? document.activeElement.id : null;
    const a = ctx.arrete, epoques = encListe(a.epoques_construction);
    const zonesNoms = new Map();
    for (const r of ctx.rows) if (!zonesNoms.has(r.zone)) zonesNoms.set(r.zone, r.zone_nom || "Zone " + r.zone);
    if (P.epoque && !epoques.includes(P.epoque)) P.epoque = "";
    // Une seule époque possible parmi celles de l'arrêté (liste transmise filtrée : libellés d'un autre arrêté ignorés) : déduite.
    const possiblesArrete = (P.epoquesPossibles || []).filter(e => epoques.includes(e));
    if (!P.epoque && possiblesArrete.length === 1) P.epoque = possiblesArrete[0];
    if (ctx.zoneAuto) P.zone = ""; // zone trouvée par l'adresse : pas de choix manuel conservé
    const res = encCalculLarge(ctx, P);
    // --- contrôles : époque, meublé, pièces (fiche), zone (si non déterminée) ---
    const opt = (v, lib, sel) => `<option value="${encEsc(v)}"${sel ? " selected" : ""}>${encEsc(lib)}</option>`;
    const possibles = (P.epoquesPossibles || []).filter(e => epoques.includes(e));
    let ctl = `<div class="enc-ctl">`;
    ctl += `<div><label for="${uid}-ep">Époque de construction</label><select id="${uid}-ep">${opt("", "À choisir", !P.epoque)}${epoques.map(e => opt(e, e, e === P.epoque)).join("")}</select>`
      + (possibles.length > 1 ? `<span class="hint">${P.compact ? "D'après le DPE" : "D'après la date de construction transmise"} : ${possibles.map(encEsc).join(" ou ")}.</span>`
        : possibles.length === 1 ? `<span class="hint">${P.compact ? "Déduite du DPE." : "Déduite de la date de construction transmise."}</span>` : "") + `</div>`;
    ctl += `<div><label for="${uid}-mb">Location</label><select id="${uid}-mb">${opt("0", "Non meublée", !P.meuble)}${opt("1", "Meublée", !!P.meuble)}</select></div>`;
    if (P.compact) ctl += `<div><label for="${uid}-pc">Pièces</label><select id="${uid}-pc">${opt("", "À choisir", !encPiecesCle(P.pieces))}${[1, 2, 3, 4].map(n => opt(n, n === 4 ? "4 et plus" : String(n), encPiecesCle(P.pieces) === n)).join("")}</select>`
      + (P.piecesEstimees ? `<span class="hint">Estimé d'après la surface : à corriger.</span>` : "") + `</div>`;
    const zoneManuelle = !ctx.zoneAuto && ctx.zones.length > 1;
    if (zoneManuelle) ctl += `<div><label for="${uid}-zn">Zone de l'arrêté</label><select id="${uid}-zn">${opt("", "Toutes (fourchette)", !P.zone)}${ctx.zones.map(z => opt(z, zonesNoms.get(z) || "Zone " + z, String(P.zone) === z)).join("")}</select></div>`;
    ctl += `</div>`;

    // --- statut de l'arrêté ---
    const url = encUrlSure(a.source_url);
    const src = url ? ` <a href="${encEsc(url)}" target="_blank" rel="noopener">arrêté et source officielle</a>` : "";
    let statut;
    if (ctx.etat === "actif") statut = `<p>Territoire : <b>${encEsc(a.territoire_nom)}</b> · arrêté ${a.arrete_date ? `du ${encDateFr(a.arrete_date)}, ` : ""}en vigueur du ${encDateFr(a.date_debut)} au ${encDateFr(a.date_fin)}.${src}</p>`;
    else if (ctx.etat === "echu") statut = `<p class="inv-warn" role="note">Territoire : <b>${encEsc(a.territoire_nom)}</b> · dernier arrêté échu le ${encDateFr(a.date_fin)}, nouvel arrêté non publié par la source : valeurs de cet arrêté à titre indicatif.${src}</p>`;
    else statut = `<p class="inv-warn" role="note">Territoire : <b>${encEsc(a.territoire_nom)}</b> · premier arrêté applicable à partir du ${encDateFr(a.date_debut)}.${src}</p>`;
    const avType = encTypeAvertissement(a.types_logement, P.type);
    if (avType) statut += `<p class="inv-warn" role="note">${encEsc(avType)}</p>`;
    if (ctx.partielle && !ctx.zoneAuto) statut += `<p class="inv-warn" role="note">La commune n'est encadrée qu'en partie : vérifiez dans l'arrêté que l'adresse est dans le périmètre${ctx.zonageDispo ? "" : " (délimitation non disponible dans les données)"}.</p>`;

    // --- zone ---
    let zoneTxt = "";
    if (ctx.zoneAuto) {
      const zn = zonesNoms.get(ctx.zoneAuto.zone) || "Zone " + ctx.zoneAuto.zone, un = ctx.zoneAuto.unite_nom;
      zoneTxt = `Zone déterminée d'après l'adresse : <b>${encEsc(zn)}</b>${un && !zn.includes(un) ? ` (${encEsc(un)})` : ""}.`;
    }
    else if (ctx.zones.length === 1) zoneTxt = `Une seule zone dans la commune : <b>${encEsc(zonesNoms.get(ctx.zones[0]) || "Zone " + ctx.zones[0])}</b>.`;
    else if (P.zone) zoneTxt = `Zone choisie manuellement.`;
    else zoneTxt = `Zone non déterminée${ctx.zonageErr ? ` (zonage indisponible : ${encEsc(ctx.zonageErr)})` : ctx.horsZonage ? " (adresse hors des unités du zonage)" : Number.isFinite(P.lat) ? "" : " (adresse non localisée)"} : <b>fourchette de toutes les zones de la commune</b>, ou choisissez la zone ci-dessous.`;

    // --- résultat ---
    let out = "", etat = null, resume = "";
    motif = "";
    if (res.manque && res.manque.length) {
      motif = "manque";
      const lib = { pieces: P.compact ? "le nombre de pièces" : "la surface ou le nombre de pièces (champ « Pièces » du formulaire)", epoque: "l'époque de construction" };
      out = `<p class="hint">Indiquez ${res.manque.map(k => lib[k]).join(" et ")} pour obtenir les loyers de référence.</p>`;
      resume = "Encadrement des loyers : critères à compléter.";
    } else if (res.vide) {
      motif = "vide";
      out = `<p class="hint">Aucune valeur de référence pour ces critères dans l'arrêté.</p>`;
      resume = "Encadrement des loyers : aucune valeur de référence pour ces critères.";
    } else {
      const v = res.valeurs, rg = x => Array.isArray(x) ? `${encM2(x[0])} à ${encM2(x[1])}` : encM2(x);
      const surfOk = encNum(P.surf) > 0;
      const zoneFourchette = res.zone == null && (ctx.zones || []).length > 1;
      const selon = res.epoqueFourchette && zoneFourchette ? "la zone et l'époque" : res.epoqueFourchette ? "l'époque de construction" : "la zone";
      out = `<ul class="enc-val">
        <li>Loyer de référence : <b>${rg(v.ref)}</b></li>
        <li>Loyer de référence majoré (plafond) : <b>${rg(v.majore)}</b></li>
        <li>Loyer de référence minoré : ${rg(v.minore)}</li></ul>`;
      if (surfOk) {
        out += res.plafond != null
          ? `<p class="enc-plafond">Plafond mensuel hors charges : <b>${encEur(res.plafond)}</b> <span class="hint">(${encM2(v.majore)} × ${encEsc(String(P.surf).replace(".", ","))} m²)</span></p>`
          : `<p class="enc-plafond">Plafond mensuel hors charges : <b>${encEur(res.plafondBas)} à ${encEur(res.plafondHaut)}</b> <span class="hint">selon ${selon}</span></p>`;
        resume = res.plafond != null ? `Plafond de l'encadrement : ${encEur(res.plafond)} hors charges par mois.` : `Plafond de l'encadrement : de ${encEur(res.plafondBas)} à ${encEur(res.plafondHaut)} hors charges par mois selon ${selon}.`;
      } else { out += `<p class="hint">Saisissez la surface pour calculer le plafond mensuel.</p>`; resume = `Loyer de référence majoré : ${rg(v.majore)}.`; }
      out += `<p class="hint">Valeurs en €/m² de surface habitable, <b>hors charges</b>, ${res.crit.meuble ? "location meublée" : "location non meublée"}, ${res.crit.pieces === 4 ? "4 pièces et plus" : res.crit.pieces + " pièce" + (res.crit.pieces > 1 ? "s" : "")}${res.piecesEstimees && !P.compact ? " (estimé d'après la surface : précisez le champ « Pièces »)" : ""}, ${res.epoqueFourchette ? (res.epoquesRestreintes ? `construction ${res.epoquesRestreintes.map(encEsc).join(" ou ")} (époques possibles d'après le DPE ; choisissez l'époque pour une valeur unique)` : "toutes époques de construction (choisissez l'époque pour une valeur unique)") : `construction ${encEsc(res.crit.epoque)}`}${res.crit.type !== "tous" ? `, ${encEsc(res.crit.type)}` : ""}. Un complément de loyer peut s'ajouter au plafond pour des caractéristiques exceptionnelles de localisation ou de confort (justifiées dans le bail, contestables par le locataire).</p>`;
      etat = { plafond: res.plafond, plafondBas: res.plafondBas, plafondHaut: res.plafondHaut, majore: v.majore, etat: ctx.etat, partielle: !!ctx.partielle && !ctx.zoneAuto,
        epoqueFourchette: !!res.epoqueFourchette, piecesEstimees: !!res.piecesEstimees && !P.compact };
    }
    const plafondCalc = etat && (etat.plafond != null || etat.plafondBas != null);
    const option = P.avecOption && plafondCalc
      ? `<p class="hint enc-applique">${P.ignorer ? "Encadrement ignoré dans le calcul du rendement et du cash-flow, à votre demande : le loyer estimé est retenu même s'il dépasse le plafond légal."
          : `Le calcul du rendement et du cash-flow retient le loyer estimé hors charges, plafonné à ${etat.plafond != null ? encEur(etat.plafond) : `${encEur(etat.plafondBas)}, bas de la fourchette (par prudence, tant que la zone ou l'époque n'est pas connue)`}.`}</p>
        <label class="chk enc-opt"><input type="checkbox" id="${uid}-use"${P.ignorer ? " checked" : ""}> Ignorer l'encadrement dans le calcul (loyer estimé, même au-dessus du plafond légal)</label>`
      : "";
    const lien = typeof P.lien === "function" ? P.lien({ ...P, plafond: etat && etat.plafond }) : "";
    corps().innerHTML = `${statut}<p>${zoneTxt}</p>${ctl}<div class="enc-res">${out}</div>${option}
      ${lien ? `<p><a href="${encEsc(lien)}">${plafondCalc ? "Simuler l'investissement (loyer plafonné)" : "Simuler l'investissement"}</a></p>` : ""}
      <p class="hint enc-statut">Indicatif : seul l'arrêté préfectoral fait foi. Données : <a href="${ENC_SOURCE_PAGE}" target="_blank" rel="noopener">${encEsc(ENC_ATTRIBUTION)}</a>.</p>
      ${encStatutHtml()}`;
    annonce(resume);
    const $c = id => el.querySelector("#" + uid + "-" + id);
    const lier = (id, fn) => { const x = $c(id); if (x) x.addEventListener("change", () => { fn(x); rendre(); }); };
    lier("ep", x => { P.epoque = x.value; });
    lier("mb", x => { P.meuble = x.value === "1"; });
    lier("pc", x => { P.pieces = x.value ? Number(x.value) : null; P.piecesEstimees = false; });
    lier("zn", x => { P.zone = x.value; });
    const use = $c("use");
    if (use) use.addEventListener("change", () => { P.ignorer = use.checked; rendre(); });
    if (focus) { const f = document.getElementById(focus); if (f && el.contains(f)) try { f.focus({ preventScroll: true }); } catch { /* non focalisable */ } }
    notifier(etatSortie(etat));
  }
  // État publié : chargement = true tant que le contexte n'est pas connu (aucun plafond utilisable).
  const etatSortie = (etat, chargement = false) => ({ ...(etat || { plafond: null }), chargement, ignorer: !!P.ignorer, epoque: P.epoque || "",
    meuble: !!P.meuble, zone: ctx && ctx.zoneAuto ? "" : P.zone || "", pieces: P.pieces, actif: !!etat, territoire: ctx && ctx.arrete ? ctx.arrete.territoire_nom : "", motif });

  charger();
  return {
    maj(np) {
      Object.assign(P, encParamsMaj(P, np));
      if ([P.insee, P.lat, P.lon].join("|") !== cleCtx) charger(); // autre lieu (après une erreur : bouton « Réessayer »)
      else if (ctx) rendre();                                      // sinon : chargement en cours, P sera lu à l'arrivée
    },
    contexte: () => ctx,
  };
}

// Badge du zonage A/B/C dans el (Investir) : « Zone A · phrase neutre » ; discret en cas d'échec.
function encRenderAbc(el, insee) {
  if (!el) return;
  const my = (el._encTok = (el._encTok || 0) + 1);
  if (!insee) { el.innerHTML = ""; return; }
  el.innerHTML = `<span class="hint">Zonage A/B/C…</span>`;
  encAbc(insee).then(r => {
    if (el._encTok !== my) return;
    if (!r || !r.zone) { el.innerHTML = `<span class="hint">Zonage A/B/C : commune non trouvée dans la liste du ministère.</span>`; return; }
    const date = (/depuis le (.+)$/i.exec(r.colonne) || [])[1];
    el.innerHTML = `<span class="enc-abc">Zone ${encEsc(r.zone)}</span> <span class="hint">Zonage A/B/C${date ? ` en vigueur depuis le ${encEsc(date)}` : ""} : ${encEsc(ENC_ABC_TEXTE[r.zone] || "")} Repère de tension du marché utilisé par certains dispositifs (prêt à taux zéro, plafonds de loyers des dispositifs fiscaux).</span>`;
  }).catch(e => {
    if (el._encTok !== my) return;
    el.innerHTML = `<span class="hint">Zonage A/B/C indisponible (${encEsc(e.message)}).</span>`;
  });
}

// Fiche (onglet Marché) : bloc d'encadrement du DPE affiché ; rien hors territoire encadré.
function encResetFiche(el) { if (el) { el._encTok = (el._encTok || 0) + 1; el.innerHTML = ""; } }
function encRenderFiche({ r, ll, el } = {}) {
  if (!el || !r) return;
  encResetFiche(el);
  const tb = String(r.type_batiment || "").toLowerCase();
  if (tb !== "appartement" && tb !== "maison") return;
  const insee = String(r.code_insee_ban || "");
  if (!insee) return;
  let lat = ll ? ll[0] : null, lon = ll ? ll[1] : null;
  if (!(Number.isFinite(lat) && Number.isFinite(lon)) && typeof proj4 !== "undefined" && r.coordonnee_cartographique_x_ban) {
    try { [lon, lat] = proj4("EPSG:2154", "EPSG:4326", [Number(r.coordonnee_cartographique_x_ban), Number(r.coordonnee_cartographique_y_ban)]); } catch { lat = lon = null; }
  }
  const surf = encNum(r.surface_habitable_logement);
  const type = tb === "maison" ? "M" : "A";
  const host = document.createElement("div");
  el.appendChild(host);
  const my = el._encTok;
  // Liste des époques connue après chargement de l'arrêté : on la calcule dans le bloc via epoquesPossibles.
  encCommunes().then(cs => {
    if (el._encTok !== my || !encCommune(cs, insee)) return; // hors territoire : rien
    return encArretes().then(as => {
      if (el._encTok !== my) return;
      const c = encCommune(cs, insee), sel = encArrete(as, c.territoire, new Date());
      const possibles = sel ? encEpoquesPossibles(encConstructionDpe(r), encListe(sel.arrete.epoques_construction)) : [];
      const pieces = encPiecesSurface(surf);
      encBloc(host, {
        insee, lat, lon, surf, type, pieces, piecesEstimees: pieces != null, epoquesPossibles: possibles, meuble: false, compact: true,
        lien: p => typeof invHash === "function" ? invHash({
          insee, adresse: r.adresse_ban || "", type, surf, pieces: p.piecesEstimees ? null : encPiecesCle(p.pieces), etiq: /^[A-G]$/.test(String(r.etiquette_dpe || "")) ? r.etiquette_dpe : "",
          lat: Number.isFinite(lat) ? lat : null, lon: Number.isFinite(lon) ? lon : null, epoque: p.epoque || "", meuble: !!p.meuble, zone: p.zone || "",
          // époque non choisie : époques compatibles avec la date de construction du DPE (Investir borne la fourchette comme la fiche)
          epoques: p.epoque ? [] : possibles,
        }) : "",
      });
    });
  }).catch(() => { if (el._encTok === my) el.innerHTML = ""; }); // erreur réseau : le bloc reste discret sur la fiche (Investir propose de réessayer)
}

if (typeof module !== "undefined") {
  module.exports = {
    ENC_STATUT, ENC_STATUT_MAX_JOURS, encStatutAge, encStatutHtml, ENC_ATTRIBUTION, ENC_ABC_TEXTE, encIso, encParseCsv, encCommune, encArrete, encIntervalle, encConstructionDpe, encEpoquesPossibles,
    encPartielle, encUrlSure, encZonesAdmissibles, encZoneAuto, encTypeAvertissement, encParamsMaj, encPiecesCle, encPiecesSurface, encTypeCle, encDansAnneau, encPip, encZoneAuPoint, encLignes, encValeurs, encPlafond, encCalcul,
    encAbcLibelle, encAbcLigne, encAbcInsee, encListe,
    encCalculLarge, ENC_COLS, encValiderCsv, encFiltrerLoyers, encFiltrerZonage, encContexteAvec,
    ENC_LOCAL, encExtraitValide, encExtraitLoyers, encExtraitZonage, encExtraitUrl, encLoyers, encZonage, encMem,
  };
}
