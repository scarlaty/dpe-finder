// ---------------------------------------------------------------------------
// Section « Investir » du panneau : loyer d'annonce estimé (Carte des loyers ANIL, charges comprises), plafond de l'encadrement des
// loyers (hors charges), rendements brut et net, cash-flow avant impôt, lien prérempli vers l'onglet Investir du site.
// Logique pure (aucun accès au DOM, au réseau ni au stockage) : chargée par les scripts de contenu et les tests Node. Les calculs
// sont ceux du site, recopiés dans lib/investir.js et lib/encadrement.js (scripts/extension/sync.js) : rien n'est réécrit ici.
// Préfixe rt / RT (portée globale partagée par les scripts de contenu).
// ---------------------------------------------------------------------------

const rtLib = typeof module !== "undefined" && typeof require === "function"
  ? { ...require("../lib/investir.js"), ...require("../lib/encadrement.js"), ...require("./annonce.js") }
  : null;
// Navigateur : déclarations globales des scripts chargés avant celui-ci (lib/investir.js, lib/encadrement.js, core/annonce.js).
const RT = rtLib || {
  INV_FRAIS_DEFAUT, INV_FIN_DEFAUT, INV_PART_RECUP, invNum, invNormLoyer, invLoyer, invFiabilite, invRendements, invFinancement, invLoyerHC, invCashFlow, invCalcul,
  invHash, encListe, encPiecesCle, encPiecesSurface, encEpoquesPossibles, encCalcul, encTypeAvertissement, encUrlSure, EXT_SITE_URL, extDateFr, extEtiqLibelle,
};

// Bornes des hypothèses éditables (celles du formulaire du site : invParseQuery, invErreurs).
const RT_TOUTES = "*"; // choix « toutes les époques » (fourchette), même si l'annonce donne l'année de construction
const RT_BORNES = { apport: [0, 1e8], taux: [0, 20], duree: [1, 40], charges: [0, 1e6], taxe: [0, 1e6] };

const RT_MENTIONS = [
  "Simulation simplifiée, pas un conseil en investissement ni un conseil fiscal.",
  "Loyer d'annonce charges comprises estimé par modèle statistique (Carte des loyers), pas un loyer signé ; état du bien non pris en compte. Loyer retenu : hors charges si les charges de copropriété sont saisies (part récupérable estimée), charges comprises sinon, plafonné par l'encadrement s'il y a lieu ; sans loyer d'annonce pour la commune, plafond de l'encadrement retenu seul (loyer maximal légal, pas un loyer de marché).",
  "Prix d'achat : prix affiché par l'annonce (souvent honoraires d'agence inclus), plus les frais de notaire.",
];

// Hypothèses saisies (textes ou nombres) → valeurs retenues, défauts datés du site (INV_FIN_DEFAUT, INV_FRAIS_DEFAUT).
// → { apport, taux, duree, charges, taxe, frais, assur, vac, gest, invalides: [clés saisies mais illisibles ou hors bornes] }.
function rtHypotheses(h) {
  const src = h && typeof h === "object" ? h : {};
  const D = RT.INV_FIN_DEFAUT;
  const defauts = { apport: 0, taux: D.taux, duree: D.duree, charges: null, taxe: null };
  const out = { frais: RT.INV_FRAIS_DEFAUT, assur: D.assur, vac: D.vac, gest: 0, invalides: [] };
  for (const k of Object.keys(RT_BORNES)) {
    const brut = src[k];
    if (brut == null || String(brut).trim() === "") { out[k] = defauts[k]; continue; }
    const n = RT.invNum(brut), [min, max] = RT_BORNES[k];
    if (n != null && n >= min && n <= max) out[k] = n;
    else { out[k] = defauts[k]; out.invalides.push(k); }
  }
  return out;
}

// Calcul principal. annonce : modèle (prix, surface) ; loyerRow : ligne de la Carte des loyers (brute ou normalisée) ou null ;
// hyp : hypothèses saisies ; opts : { enc (résultat de rtEncadrement), ignorer (bool : « ignorer l'encadrement »), sansLoyer (bool : loyers
// de la commune chargés sans erreur et sans ligne : plafond seul possible) }.
// Même fonction que l'onglet Investir du site (invCalcul : loyer charges comprises → hors charges → plafonné par l'encadrement,
// le bas de la fourchette si la zone ou l'époque est inconnue), puis financement et cash-flow avant impôt de renderFin, sans travaux,
// assurance PNO, charges non récupérables saisies ni gestion (part récupérable des charges : défaut du site).
// → { hyp, loyerRef, loyerCC, loyer (retenu, hors charges sauf approximation), enc, fiabilite, rend, rendBas, rendHaut, fin, lhc, cf }.
function rtCalcul(annonce, loyerRow, hyp, opts) {
  const a = annonce || {}, h = rtHypotheses(hyp), o = opts && typeof opts === "object" ? opts : {};
  const l = loyerRow && loyerRow.m2 != null ? loyerRow : RT.invNormLoyer(loyerRow);
  const e = o.enc && o.enc.statut === "ok" && o.enc.plafondBas != null ? { plafond: o.enc.plafond, plafondBas: o.enc.plafondBas, plafondHaut: o.enc.plafondHaut } : null;
  const out = { hyp: h, loyerRef: l || null, loyerCC: null, loyer: null, enc: null, fiabilite: [], rend: null, rendBas: null, rendHaut: null, fin: null, lhc: null, cf: null };
  // Sans loyer d'annonce : comme le site, invCalcul retient le plafond de l'encadrement seul (source « plafond-seul ») s'il existe
  // et n'est pas ignoré, à condition que l'absence de loyer soit établie (o.sansLoyer : loyers de la commune chargés sans erreur,
  // aucune ligne) ; pendant le chargement ou après une erreur, aucun loyer.
  if (!l && !(e && o.sansLoyer)) return out;
  out.fiabilite = l ? RT.invFiabilite(l) : [];
  const S = { surf: RT.invNum(a.surface), prix: RT.invNum(a.prix) > 0 ? RT.invNum(a.prix) : null, frais: h.frais, travaux: null, charges: h.charges, chnr: null,
    taxe: h.taxe, precup: RT.INV_PART_RECUP.defaut, ignenc: !!o.ignorer, type: a.type === "maison" ? "M" : "A" };
  const c = RT.invCalcul(S, l, null, e);
  Object.assign(out, { loyerCC: c.loyerCC, loyer: c.loyer, enc: c.enc });
  if (!c.loyer || S.prix == null) return out;
  Object.assign(out, { rend: c.rend, rendBas: c.rendBas, rendHaut: c.rendHaut });
  if (!out.rend) return out;
  out.fin = RT.invFinancement({ cout: out.rend.cout, apport: h.apport, taux: h.taux, duree: h.duree, assur: h.assur });
  out.lhc = { mensuel: c.loyer.mensuel, chargesNR: c.loyer.chargesNR, approx: c.loyer.approx, base: c.loyer.base, recup: c.loyer.hc ? c.loyer.recupAn : null };
  if (out.fin) out.cf = RT.invCashFlow({ loyer: out.lhc.mensuel, vacance: h.vac, gestion: h.gest, pno: null, chargesNR: out.lhc.chargesNR,
    taxe: h.taxe, credit: out.fin.total, recup: out.lhc.recup });
  return out;
}

// Plafond de l'encadrement. ctx : contexte renvoyé par le service worker (encContexteAvec du site, lignes réduites aux zones de la
// commune) ; a : annonce (surface, type, pieces, annee) ; choix : { epoque, zone, meuble } saisis dans le panneau.
// Époque : choisie (RT_TOUTES : fourchette de toutes les époques, forcée), sinon déduite de l'année de construction de l'annonce
// (une seule époque compatible) ; si l'année est compatible avec plusieurs époques (libellés de l'arrêté qui se chevauchent, ex.
// « 1946-1970 » et « 1970-1990 » pour 1970), fourchette de ces seules époques (epoquesRestreintes, comme la fiche du site :
// encCalculLarge) ; sinon fourchette de toutes les époques de l'arrêté.
// Zone : choisie (prioritaire : la position communiquée par l'annonce peut être approximative), sinon trouvée par la position
// (précise) de l'annonce, sinon unique dans la commune, sinon fourchette des zones.
// → null (pas de contexte) | { statut: "hors" | "horsPerimetre", … } | { statut: "manque" | "vide" | "ok", … }.
function rtEncadrement(ctx, a, choix) {
  if (!ctx || typeof ctx !== "object") return null;
  const an = a || {}, ch = choix && typeof choix === "object" ? choix : {};
  const territoire = (ctx.arrete && ctx.arrete.territoire_nom) || (ctx.commune && ctx.commune.territoire_nom) || "";
  if (ctx.hors) return { statut: ctx.horsPerimetre ? "horsPerimetre" : "hors", territoire, arrete: ctx.arrete || null,
    source: ctx.arrete ? RT.encUrlSure(ctx.arrete.source_url) : "" };
  const arr = ctx.arrete, zones = Array.isArray(ctx.zones) ? ctx.zones : [], rows = Array.isArray(ctx.rows) ? ctx.rows : [];
  const epoques = RT.encListe(arr.epoques_construction);
  const type = an.type === "maison" ? "M" : "A";
  let pieces = RT.encPiecesCle(an.pieces), piecesEstimees = false;
  if (!pieces) { pieces = RT.encPiecesSurface(an.surface); piecesEstimees = pieces != null; }
  const possibles = Number.isFinite(an.annee) ? RT.encEpoquesPossibles([an.annee, an.annee], epoques) : [];
  let epoque = "", epoqueSource = "fourchette";
  if (ch.epoque && epoques.includes(ch.epoque)) { epoque = ch.epoque; epoqueSource = "choix"; }
  else if (ch.epoque !== RT_TOUTES && possibles.length === 1) { epoque = possibles[0]; epoqueSource = "annonce"; }
  const epoquesRestreintes = !epoque && ch.epoque !== RT_TOUTES && possibles.length > 1 ? possibles : null;
  const zoneChoisie = ch.zone && zones.includes(String(ch.zone)) ? String(ch.zone) : "";
  const ctxCalc = zoneChoisie && ctx.zoneAuto ? { ...ctx, zoneAuto: null } : ctx;
  const meuble = !!ch.meuble;
  const zonesNoms = {};
  for (const r of rows) if (r && r.zone != null && !(r.zone in zonesNoms)) zonesNoms[r.zone] = r.zone_nom || "Zone " + r.zone;
  const base = { statut: "ok", etat: ctx.etat, territoire, arrete: arr, source: RT.encUrlSure(arr.source_url), epoques, epoque, epoqueSource, epoquesRestreintes,
    zones, zonesNoms, zoneChoisie, meuble, pieces, piecesEstimees, type, avertissements: [] };
  const av = base.avertissements;
  if (ctx.etat === "echu") av.push(`Dernier arrêté échu le ${RT.extDateFr(arr.date_fin)}, nouvel arrêté non publié par la source : valeurs de cet arrêté à titre indicatif.`);
  else if (ctx.etat === "a-venir") av.push(`Arrêté pas encore en vigueur : applicable à partir du ${RT.extDateFr(arr.date_debut)}.`);
  const avType = RT.encTypeAvertissement(arr.types_logement, type);
  if (avType) av.push(avType);
  if (ctx.partielle && !ctx.zoneAuto) av.push("La commune n'est encadrée qu'en partie : vérifiez dans l'arrêté que le bien est dans le périmètre.");
  if (piecesEstimees) av.push(`Nombre de pièces non lu : ${pieces === 4 ? "4 et plus" : pieces} estimé d'après la surface.`);
  if (!pieces) return { ...base, statut: "manque" };
  const calculs = [];
  for (const e of epoque ? [epoque] : epoquesRestreintes || epoques) {
    const r = RT.encCalcul(ctxCalc, { surf: an.surface, type, pieces, epoque: e, meuble, zone: zoneChoisie });
    if (r && r.valeurs) calculs.push({ epoque: e, r });
  }
  if (!calculs.length) return { ...base, statut: "vide" };
  const r0 = calculs[0].r;
  const bornes = (lo, hi) => {
    const l = calculs.map(lo).filter(Number.isFinite), h = calculs.map(hi).filter(Number.isFinite);
    return l.length && h.length ? [Math.min(...l), Math.max(...h)] : [null, null];
  };
  const bas = x => Array.isArray(x) ? x[0] : x, haut = x => Array.isArray(x) ? x[1] : x;
  const [plafondBas, plafondHaut] = bornes(c => c.r.plafond ?? c.r.plafondBas, c => c.r.plafond ?? c.r.plafondHaut);
  const [majoreBas, majoreHaut] = bornes(c => bas(c.r.valeurs.majore), c => haut(c.r.valeurs.majore));
  const [refBas, refHaut] = bornes(c => bas(c.r.valeurs.ref), c => haut(c.r.valeurs.ref));
  const egal = (x, y) => x != null && y != null && Math.abs(x - y) < 0.005;
  const zoneSource = r0.zoneSource, zone = r0.zone;
  let zoneTexte;
  if (zoneSource === "adresse") zoneTexte = `Zone déterminée d'après la position communiquée par l'annonce : ${zonesNoms[zone] || "zone " + zone}${ctx.zoneAuto.unite_nom ? ` (${ctx.zoneAuto.unite_nom})` : ""} ; cette position peut être approximative : vérifiez l'adresse ou choisissez la zone.`;
  else if (zoneSource === "commune") zoneTexte = `Une seule zone dans la commune : ${zonesNoms[zone] || "zone " + zone}.`;
  else if (zoneSource === "manuel") zoneTexte = `Zone choisie : ${zonesNoms[zone] || "zone " + zone}.`;
  else zoneTexte = `Zone non déterminée (${ctx.zonageErr ? "délimitation des zones indisponible" : ctx.horsZonage ? "position de l'annonce hors des unités du zonage"
    : an.geoPrecis && Number.isFinite(an.lat) && zones.length > 1 && !ctx.zonageDispo ? "délimitation des zones non publiée par la source"
    : !an.geoPrecis && Number.isFinite(an.lat) ? "position de l'annonce trop imprécise : centre de la commune ou du quartier" : "position de l'annonce inconnue"}) : fourchette de toutes les zones de la commune${zones.length > 1 ? ", ou choisissez la zone" : ""}.`;
  return { ...base, zone, zoneSource, zoneTexte,
    plafond: egal(plafondBas, plafondHaut) ? plafondBas : null, plafondBas, plafondHaut,
    majore: egal(majoreBas, majoreHaut) ? majoreBas : null, majoreBas, majoreHaut,
    ref: egal(refBas, refHaut) ? refBas : null, refBas, refHaut,
    fourchette: !egal(plafondBas, plafondHaut) || !egal(majoreBas, majoreHaut) };
}

// Lien vers l'onglet Investir du site, prérempli (invHash du site, relu par invParseQuery). Coordonnées transmises seulement si
// elles sont précises (rue ou adresse) ; elles restent dans le fragment de l'URL (après #), jamais envoyé à un serveur.
function rtLienInvestir(annonce, hyp, enc, ignorer) {
  const a = annonce || {}, h = rtHypotheses(hyp), e = enc && enc.statut === "ok" ? enc : null;
  if (!a.insee) return null;
  const corr = !!RT.extEtiqLibelle(a); // étiquette corrigée à la lecture : lettre affichée et classe GES transmises (invParseQuery les relit)
  const s = {
    insee: a.insee, type: a.type === "maison" ? "M" : "A",
    surf: a.surface > 0 ? Math.round(a.surface * 100) / 100 : null,
    pieces: a.pieces >= 1 && a.pieces <= 20 ? Math.round(a.pieces) : null,
    prix: a.prix > 0 ? a.prix : null, frais: h.frais, etiq: a.dpe || "",
    etiqAff: corr ? a.dpeAnnonce : "", etiqGes: corr ? a.ges : "",
    // zone choisie dans le panneau : la position n'est pas transmise (le site retiendrait sinon la zone trouvée par la position)
    lat: a.geoPrecis && Number.isFinite(a.lat) && !(e && e.zoneChoisie) ? a.lat : null, lon: a.geoPrecis && Number.isFinite(a.lng) && !(e && e.zoneChoisie) ? a.lng : null,
    epoque: e && e.epoqueSource !== "fourchette" ? e.epoque : "", epoques: e && e.epoqueSource === "fourchette" && e.epoquesRestreintes ? e.epoquesRestreintes : [], zone: e ? e.zoneChoisie : "", meuble: !!(e && e.meuble), ignenc: !!ignorer,
    apport: h.apport > 0 ? h.apport : null, taux: h.taux, duree: h.duree, charges: h.charges, taxe: h.taxe,
  };
  return RT.EXT_SITE_URL + RT.invHash(s);
}

if (typeof module !== "undefined") module.exports = { RT_TOUTES, RT_MENTIONS, RT_BORNES, rtHypotheses, rtCalcul, rtEncadrement, rtLienInvestir };
