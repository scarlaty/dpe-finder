// ---------------------------------------------------------------------------
// Écart annonce / vente DVF : pour une annonce suivie (historique local) dont le portail donne la position à la rue près, recherche
// dans les ventes DVF publiques (même source que le site : app.dvf.etalab.gouv.fr, sections cadastrales d'apicarto.ign.fr) d'une
// vente correspondante publiée après la 1re publication de l'annonce. Logique pure (planification, appariement, textes) : chargée par
// le service worker (qui fait les requêtes), le menu, le panneau et les tests Node.
//
// État gardé dans l'entrée d'historique (store.js) : dvf = { t (ms, dernière vérification), s (statut), n (nombre de ventes
//   compatibles), v (vente retenue : { date, prix, surf, src, type, pieces, dist, conf, lat, lng }) }.
// Statuts : "trouvee" (une seule vente compatible), "ambigu" (plusieurs : lots identiques d'un immeuble…), "aucune", "indisponible"
//   (Alsace-Moselle, Mayotte : pas de DVF ; commune non identifiée), "erreur" (réseau : nouvel essai à la prochaine échéance).
// ---------------------------------------------------------------------------

const dvfDeps = typeof module !== "undefined" && typeof require === "function" ? require("./annonce.js") : null;
const DVF_SITE = dvfDeps ? dvfDeps.EXT_SITE_URL : EXT_SITE_URL;
const dvfJours = (a, b) => dvfDeps ? dvfDeps.extJours(a, b) : extJours(a, b);
const dvfJourParis = t => dvfDeps ? dvfDeps.extJourParis(t) : extJourParis(t);
const dvfDateFr = j => dvfDeps ? dvfDeps.extDateFr(j) : extDateFr(j);
const dvfEur = v => dvfDeps ? dvfDeps.extEur(v) : extEur(v);

const DVF_INTERVALLE = 7 * 864e5;   // au plus une vérification par semaine et par annonce (après une erreur réseau)
// Intervalle selon le dernier résultat : DVF n'est mis à jour que deux fois par an, une recherche sans résultat n'est refaite qu'au
// bout de 30 jours ; une commune sans DVF (Alsace-Moselle, Mayotte) ou non identifiée, au bout de 180 jours.
const DVF_INTERVALLES = { erreur: DVF_INTERVALLE, aucune: 30 * 864e5, ambigu: 30 * 864e5, indisponible: 180 * 864e5 };
const DVF_DELAI_MIN_J = 120;        // pas de vérification avant 4 mois après la 1re publication (vente + délai de publication DVF)
const DVF_DUREE_MAX_J = 540;        // plus de vérification 18 mois après la dernière visite
const DVF_VENTE_MAX_J = 365;        // vente retenue au plus 12 mois après la dernière visite (au-delà : sans doute un autre bien)
const DVF_PAR_LOT = 3;              // annonces vérifiées au plus par déclenchement (ouverture du menu, démarrage du navigateur)
const DVF_LOT_ECART = 6 * 3600e3;   // au moins 6 heures entre deux lots
const DVF_RAYON = 250;              // m : position « rue » arrondie (≈ 100 m) + longueur d'une rue ou d'une résidence
const DVF_SECTIONS_MAX = 4;         // sections cadastrales lues au plus par annonce
const DVF_SURFACE_TOL = 0.05;       // surface à ±5 %
const DVF_RATIO_MIN = 0.6, DVF_RATIO_MAX = 1.2; // prix de vente / dernier prix affiché plausible
const DVF_STATUTS = ["trouvee", "ambigu", "aucune", "indisponible", "erreur"];
const DVF_DELAI_TEXTE = "Les ventes sont publiées dans DVF environ 6 mois après la signature chez le notaire, par mises à jour semestrielles : une vente récente n'y figure pas encore.";

// Début de la période où une vente peut correspondre : 1re publication (portail) ou, à défaut ou si plus ancienne, 1re visite.
function dvfDebut(e) {
  const d = [e && e.datePub, e && e.prem].filter(x => typeof x === "string" && /^\d{4}-\d{2}-\d{2}$/.test(x)).sort();
  return d[0] || null;
}
const dvfDernierPrix = e => e && Array.isArray(e.prix) && e.prix.length ? e.prix[e.prix.length - 1].p : null;

// L'annonce se prête-t-elle à la recherche ? (position à la rue près, type, surface, date, prix connus)
function dvfEligible(e) {
  return !!(e && e.pos && e.pos.prec === "rue" && Number.isFinite(e.pos.lat) && Number.isFinite(e.pos.lng)
    && (e.type === "appartement" || e.type === "maison") && e.surface > 0 && dvfDebut(e) && dvfDernierPrix(e) && e.cp);
}
// Date (jour) à partir de laquelle la première vérification aura lieu.
function dvfPremiereVerif(e) {
  const d = dvfDebut(e);
  if (!d) return null;
  const t = Date.parse(d + "T12:00:00Z") + DVF_DELAI_MIN_J * 864e5;
  return new Date(t).toISOString().slice(0, 10);
}
// À vérifier maintenant ? Une vente trouvée n'est plus recherchée ; sinon au plus une fois par semaine (30 jours après « aucune » ou
// « ambigu », 180 jours après « indisponible »), entre 4 mois après la publication et 18 mois après la dernière visite.
function dvfAVerifier(e, maintenant = Date.now()) {
  if (!dvfEligible(e)) return false;
  if (e.dvf && e.dvf.s === "trouvee") return false;
  if (e.dvf && Number.isFinite(e.dvf.t) && maintenant - e.dvf.t < Math.max(DVF_INTERVALLE, DVF_INTERVALLES[e.dvf.s] || 0)) return false;
  const auj = dvfJourParis(maintenant);
  if (dvfJours(dvfDebut(e), auj) < DVF_DELAI_MIN_J) return false;
  if (e.der && dvfJours(e.der, auj) > DVF_DUREE_MAX_J) return false;
  return true;
}
// Annonces à vérifier pour un lot : les moins récemment vérifiées d'abord, max au plus.
function dvfPlanifier(entrees, maintenant = Date.now(), max = DVF_PAR_LOT) {
  return (entrees || []).filter(e => dvfAVerifier(e, maintenant))
    .sort((a, b) => ((a.dvf && a.dvf.t) || 0) - ((b.dvf && b.dvf.t) || 0) || (b.derTs || 0) - (a.derTs || 0))
    .slice(0, Math.max(0, max));
}
// Un lot peut-il partir ? (dernier lot il y a plus de 6 heures)
const dvfLotPermis = (dernierLot, maintenant = Date.now()) => !(Number.isFinite(dernierLot) && maintenant - dernierLot < DVF_LOT_ECART && dernierLot <= maintenant);

// Distance en mètres entre deux points [lat, lng] (approximation équirectangulaire, suffisante à quelques centaines de mètres).
function dvfDistance(a, b) {
  const k = 111320, dLat = (a[0] - b[0]) * k, dLng = (a[1] - b[1]) * k * Math.cos((a[0] + b[0]) / 2 * Math.PI / 180);
  return Math.hypot(dLat, dLng);
}

// e : entrée d'historique ; ventes : sorties de toSales (js/market.js, ventes d'un seul logement) complétées de commune (code INSEE
// de la section cadastrale lue) ; insee : commune de l'annonce. → { s, n, v } (sans t).
// Critères : même commune, même type, surface à ±5 % (surface Carrez ou bâtie), vente postérieure à la 1re publication et pas plus
// de 30 jours avant la dernière visite (annonce encore en ligne après la vente : autre bien) ni plus de 12 mois après elle (bien
// retiré sans vente puis voisin vendu plus tard), à moins de 250 m de la position de l'annonce, prix de vente entre 60 % et 120 % du
// dernier prix affiché.
const dvfDecaler = (j, n) => new Date(Date.parse(j + "T12:00:00Z") + n * 864e5).toISOString().slice(0, 10);
function dvfApparier(e, ventes, insee) {
  if (!dvfEligible(e) || !insee) return { s: "indisponible", n: 0 };
  const debut = dvfDebut(e), prix = dvfDernierPrix(e), S = e.surface, pos = [e.pos.lat, e.pos.lng];
  const typeDvf = e.type === "maison" ? "Maison" : "Appartement";
  const der = e.der || debut;
  const limiteVue = dvfDecaler(der, -30), limiteVente = dvfDecaler(der, DVF_VENTE_MAX_J);
  const vues = new Set(), cand = [];
  for (const v of Array.isArray(ventes) ? ventes : []) {
    if (!v || vues.has(v.id)) continue;
    vues.add(v.id);
    if (v.commune !== insee || v.type !== typeDvf || typeof v.date !== "string") continue;
    if (!(v.date > debut) || v.date < limiteVue || v.date > limiteVente) continue;
    const surf = [v.surface, v.surfaceBati].find(s => s > 0 && Math.abs(s - S) / S <= DVF_SURFACE_TOL);
    if (!surf) continue;
    if (!Array.isArray(v.pos) || !Number.isFinite(v.pos[0]) || !Number.isFinite(v.pos[1])) continue;
    const dist = dvfDistance(pos, v.pos);
    if (dist > DVF_RAYON) continue;
    const ratio = v.prix / prix;
    if (!(ratio >= DVF_RATIO_MIN && ratio <= DVF_RATIO_MAX)) continue;
    cand.push({ v, surf, dist, ratio });
  }
  if (!cand.length) return { s: "aucune", n: 0 };
  if (cand.length > 1) return { s: "ambigu", n: cand.length };
  const { v, surf, dist, ratio } = cand[0];
  let score = 0;
  if (Math.abs(surf - S) / S <= 0.02) score++;
  if (dist <= 120) score++;
  if (ratio >= 0.85 && ratio <= 1.05) score++;
  if (e.pieces && v.pieces) score += e.pieces === v.pieces ? 1 : -2;
  if (v.date > dvfDecaler(der, 180)) score--; // vente plus de 6 mois après la dernière visite : lien plus incertain
  const conf = score >= 3 ? "elevee" : score >= 1 ? "moyenne" : "faible";
  return { s: "trouvee", n: 1, v: { date: v.date, prix: Math.round(v.prix), surf: Math.round(surf * 100) / 100, src: v.carrez && surf === v.carrez ? "Carrez" : "bâtie",
    type: e.type, pieces: v.pieces || null, dist: Math.round(dist), conf, lat: Math.round(v.pos[0] * 1e6) / 1e6, lng: Math.round(v.pos[1] * 1e6) / 1e6 } };
}

// État dvf relu (stockage, import) : champs connus, types contrôlés ; null si inutilisable.
function dvfNettoyer(d, maintenant = Date.now()) {
  if (!d || typeof d !== "object" || !DVF_STATUTS.includes(d.s) || !Number.isFinite(d.t) || d.t <= 0 || d.t > maintenant) return null;
  const out = { t: d.t, s: d.s, n: Number.isInteger(d.n) && d.n >= 0 && d.n < 1000 ? d.n : 0 };
  if (d.s === "trouvee") {
    const v = d.v || {};
    const jour = typeof v.date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v.date) ? v.date : null;
    const ok = jour && Number.isFinite(v.prix) && v.prix >= 1000 && v.prix <= 1e8 && Number.isFinite(v.surf) && v.surf > 0 && v.surf < 5000
      && Number.isFinite(v.lat) && Math.abs(v.lat) <= 90 && Number.isFinite(v.lng) && Math.abs(v.lng) <= 180;
    if (!ok) return null;
    out.v = { date: jour, prix: Math.round(v.prix), surf: v.surf, src: v.src === "Carrez" ? "Carrez" : "bâtie", type: v.type === "maison" ? "maison" : "appartement",
      pieces: Number.isInteger(v.pieces) && v.pieces > 0 && v.pieces < 50 ? v.pieces : null, dist: Number.isFinite(v.dist) ? Math.max(0, Math.round(v.dist)) : null,
      conf: ["elevee", "moyenne", "faible"].includes(v.conf) ? v.conf : "faible", lat: v.lat, lng: v.lng };
  }
  return out;
}

// Lien vers le site : onglet Estimer centré sur la vente (les ventes DVF à 150 m, dont celle-ci, y sont listées).
function dvfLien(v, e) {
  if (!v || !Number.isFinite(v.lat) || !Number.isFinite(v.lng)) return null;
  const q = new URLSearchParams();
  q.set("lat", String(v.lat)); q.set("lon", String(v.lng));
  q.set("type", (v.type || (e && e.type)) === "maison" ? "M" : "A");
  if (v.surf >= 9 && v.surf <= 5000) q.set("surf", String(v.surf));
  q.set("R", "150");
  return DVF_SITE + "#/estimer?" + q.toString();
}

const DVF_CONF = { elevee: "élevée", moyenne: "moyenne", faible: "faible" };
const dvfPct = v => (v >= 0 ? "+" : "−") + Math.abs(v).toLocaleString("fr-FR", { maximumFractionDigits: 1 }) + " %";
// Textes affichés (menu et panneau). → { titre, details: [..], classe ("vert" | "orange" | "" ), lien } ou null si rien à dire.
// actif : recherche activée dans le menu (sinon, seuls les résultats déjà obtenus sont affichés).
function dvfTexte(e, maintenant = Date.now(), actif = true) {
  if (!e) return null;
  const d = e.dvf;
  if (d && d.s === "trouvee" && d.v) {
    const v = d.v, prix = dvfDernierPrix(e), ecart = prix ? (v.prix / prix - 1) * 100 : null;
    const ec = ecart != null ? ` (${dvfPct(ecart)} par rapport au dernier prix affiché, ${dvfEur(prix)})` : "";
    return { classe: "orange", lien: dvfLien(v, e),
      titre: v.conf === "faible" // confiance faible : formulation encore plus prudente
        ? `Vente compatible trouvée dans DVF le ${dvfDateFr(v.date)} à ${dvfEur(v.prix)}${ec}, peut-être un autre bien.`
        : `Vendue probablement le ${dvfDateFr(v.date)} à ${dvfEur(v.prix)}${ec}.`,
      details: [`Correspondance probable, confiance ${DVF_CONF[v.conf] || "faible"} : vente DVF d'un${v.type === "maison" ? "e maison" : " appartement"} de ${String(v.surf).replace(".", ",")} m² (surface ${v.src}${v.pieces ? `, ${v.pieces} pièce${v.pieces > 1 ? "s" : ""}` : ""}) dans la même commune, à ${v.dist != null ? `${v.dist} m environ` : "faible distance"} de la position de l'annonce, après sa 1re publication. Ce peut être un autre bien semblable.`,
        "Le prix DVF s'entend en général hors honoraires d'agence et peut inclure une cave ou un parking : l'écart n'est pas une négociation mesurée.",
        DVF_DELAI_TEXTE] };
  }
  if (d && d.s === "ambigu") return { classe: "", lien: null, titre: `Plusieurs ventes DVF compatibles (${d.n}) après la publication : impossible de dire laquelle correspond (lots semblables d'un même immeuble, par exemple).`, details: [DVF_DELAI_TEXTE] };
  if (!dvfEligible(e) || !actif) return null;
  if (d && d.s === "aucune") return { classe: "", lien: null, titre: `Aucune vente correspondante publiée dans DVF à ce jour (vérifié le ${dvfDateFr(dvfJourParis(d.t))}).`, details: [DVF_DELAI_TEXTE] };
  if (d && d.s === "indisponible") return { classe: "", lien: null, titre: "Recherche de la vente DVF impossible pour cette commune (pas de données DVF, ou commune non identifiée).", details: [] };
  const prem = dvfPremiereVerif(e);
  const auj = dvfJourParis(maintenant);
  return { classe: "", lien: null, titre: prem && prem > auj
    ? `Recherche de la vente dans DVF à partir du ${dvfDateFr(prem)}, puis une fois par semaine au plus (à l'ouverture du menu de l'extension ou du navigateur).`
    : "Recherche de la vente dans DVF prévue (une fois par semaine au plus, à l'ouverture du menu de l'extension ou du navigateur).", details: [DVF_DELAI_TEXTE] };
}

// Résultat à enregistrer, revu avec l'entrée telle qu'elle est maintenant (une visite a pu avoir lieu pendant la recherche) : vente
// antérieure de plus de 30 jours à la dernière visite → « aucune ».
function dvfConfronter(e, res) {
  if (res && res.s === "trouvee" && res.v && e && e.der && res.v.date < dvfDecaler(e.der, -30)) return { s: "aucune", n: 0 };
  return res;
}

if (typeof module !== "undefined") module.exports = { DVF_INTERVALLE, DVF_INTERVALLES, DVF_VENTE_MAX_J, DVF_DELAI_MIN_J, DVF_DUREE_MAX_J, dvfConfronter, DVF_PAR_LOT, DVF_LOT_ECART, DVF_RAYON,
  DVF_SECTIONS_MAX, DVF_DELAI_TEXTE, dvfDebut, dvfEligible, dvfPremiereVerif, dvfAVerifier, dvfPlanifier, dvfLotPermis, dvfDistance, dvfApparier,
  dvfNettoyer, dvfLien, dvfTexte };
