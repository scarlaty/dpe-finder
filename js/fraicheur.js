// Sonde « fraîcheur » des agrégats par commune (A14) : lit data/communes/meta.json (publié avec le site par « Publier le site ») et
// avertit si les données ne sont plus suivies, ou si la version du format publiée n'est pas celle qu'attend le code du site
// (données v3 encore en ligne alors que le code lit la v4).
// Fraîcheur : la reconstruction n'a lieu que si les fichiers geo-dvf changent (environ deux fois par an) ou si le format change ;
// `genere` peut donc légitimement dater de plusieurs mois. Deux références :
//  - `verifie` (date du dernier contrôle mensuel réussi, quand le pipeline la publie) : alerte au-delà de FRAICHEUR_MAX_JOURS
//    (45 jours : un contrôle du 1er manqué) ;
//  - à défaut, `genere` : alerte au-delà de FRAICHEUR_MAX_JOURS_GENERE (240 jours : cadence semestrielle de geo-dvf, contrôle
//    mensuel et marge), pour ne pas annoncer une panne alors que le contrôle mensuel a réussi sans rien trouver de neuf.
// Fichier absent ou illisible (développement, file://, hors ligne) : aucun avertissement (le pied de page n'affiche rien non plus).
// Fonctions pures préfixées fraicheur… (tests/fraicheur.test.js) ; partie DOM protégée par typeof document.
// Chargé par index.html (defer, après js/router.js) ; `verifie` est écrit par scripts/communes/verifie.js (donnees-communes.yml, publier-site.yml).

// Version du format attendue : doit rester égale à FORMAT_VERSION de scripts/communes/agregats.js (vérifié par le test).
const FRAICHEUR_VERSION_ATTENDUE = 4;
// Contrôle mensuel le 1er (donnees-communes.yml) : 45 jours laissent un cycle de marge avant d'avertir.
const FRAICHEUR_MAX_JOURS = 45;
// Sans date de contrôle publiée : geo-dvf est mis à jour environ tous les 6 mois ; 240 jours = 6 mois + un contrôle + marge.
const FRAICHEUR_MAX_JOURS_GENERE = 240;

// "AAAA-MM-JJ…" → horodatage UTC du jour, ou NaN (date absente ou impossible, ex. 31/02).
function fraicheurJour(s) {
  const m = typeof s === "string" ? s.match(/^(\d{4})-(\d{2})-(\d{2})/) : null;
  if (!m) return NaN;
  const t = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])), d = new Date(t);
  return d.getUTCFullYear() === Number(m[1]) && d.getUTCMonth() === Number(m[2]) - 1 && d.getUTCDate() === Number(m[3]) ? t : NaN;
}
function fraicheurDateFr(t) {
  const d = new Date(t);
  return `${String(d.getUTCDate()).padStart(2, "0")}/${String(d.getUTCMonth() + 1).padStart(2, "0")}/${d.getUTCFullYear()}`;
}

// meta : contenu de meta.json (objet) ou null ; maintenant : Date ; opts : { versionAttendue, maxJours, maxJoursGenere }.
// → { etat: "inconnu" (meta absent : rien à signaler) | "ok" | "alerte", reference: "verifie" | "genere" | null, ageJours, alertes:[{ code, message }] }
function fraicheurDiagnostic(meta, maintenant, opts) {
  const o = opts || {};
  const versionAttendue = o.versionAttendue ?? FRAICHEUR_VERSION_ATTENDUE;
  if (meta == null) return { etat: "inconnu", reference: null, ageJours: null, alertes: [] };
  const alertes = [];
  const verifie = fraicheurJour(meta.verifie), genere = fraicheurJour(meta.genere);
  const reference = Number.isFinite(verifie) ? "verifie" : Number.isFinite(genere) ? "genere" : null;
  const t = maintenant instanceof Date ? maintenant.getTime() : Number(maintenant);
  let ageJours = null;
  if (!reference) {
    alertes.push({ code: "illisible", message: "Date de génération des agrégats par commune illisible : fraîcheur inconnue." });
  } else if (Number.isFinite(t)) {
    const ref = reference === "verifie" ? verifie : genere;
    const max = reference === "verifie" ? (o.maxJours ?? FRAICHEUR_MAX_JOURS) : (o.maxJoursGenere ?? FRAICHEUR_MAX_JOURS_GENERE);
    // Jours entiers écoulés depuis le jour de référence (UTC), jamais négatif (horloge du poste en avance ou en retard).
    ageJours = Math.max(0, Math.floor((t - ref) / 86400000));
    if (ageJours > max) {
      alertes.push({ code: "perime", message: reference === "verifie"
        ? `Agrégats par commune contrôlés pour la dernière fois il y a ${ageJours} jours (le ${fraicheurDateFr(ref)}) : `
          + "le contrôle mensuel n'a pas abouti depuis, des ventes plus récentes peuvent manquer à l'onglet Commune."
        : `Agrégats par commune générés il y a ${ageJours} jours (le ${fraicheurDateFr(ref)}) : `
          + "aucune mise à jour depuis, des ventes plus récentes peuvent manquer à l'onglet Commune." });
    }
  }
  if (meta.v !== versionAttendue) {
    alertes.push({ code: "version", message: `Format des agrégats publié : v${meta.v ?? "?"}, attendu : v${versionAttendue}. `
      + "Certaines fonctions (ajustement selon l'étiquette DPE, quartiers) restent indisponibles jusqu'à la prochaine publication des données." });
  }
  return { etat: alertes.length ? "alerte" : "ok", reference, ageJours, alertes };
}

// Texte de l'avertissement ("" s'il n'y a rien à signaler).
function fraicheurTexte(diag) {
  return diag && diag.alertes && diag.alertes.length ? diag.alertes.map(a => a.message).join(" ") : "";
}

// meta.json : lecture partagée avec le pied de page (metaCommunes, js/router.js, chargé avant : une seule requête par page) ;
// fetchFn (essais) ou fetch direct à défaut de metaCommunes.
async function fraicheurMeta(fetchFn) {
  if (!fetchFn && typeof metaCommunes === "function") return metaCommunes();
  const f = fetchFn || (typeof fetch === "function" ? fetch : null);
  if (!f) return undefined;
  try {
    const res = await f("data/communes/meta.json", { cache: "no-cache" });
    return res && res.ok ? await res.json() : null;
  } catch { return null; /* hors ligne, file:// ou fichier absent */ }
}

// DOM : avertissement affiché en tête du pied de page (#pied), une seule fois. fetchFn injectable pour les essais.
async function fraicheurInit(fetchFn, maintenant) {
  if (typeof document === "undefined") return null;
  const meta = await fraicheurMeta(fetchFn);
  if (meta === undefined) return null; // ni metaCommunes ni fetch
  const diag = fraicheurDiagnostic(meta, maintenant || new Date());
  const txt = fraicheurTexte(diag);
  const pied = document.getElementById("pied");
  if (txt && pied && !document.getElementById("fraicheur")) {
    const p = document.createElement("p");
    p.id = "fraicheur";
    p.className = "hint warn";
    p.setAttribute("role", "status");
    p.textContent = txt;
    pied.insertBefore(p, pied.firstChild);
  }
  if (pied && pied.dataset) pied.dataset.fraicheur = diag.etat; // diagnostic terminé (inconnu, ok, alerte) : lu par les tests d'interface
  return diag;
}

if (typeof document !== "undefined" && typeof window !== "undefined") {
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", () => { fraicheurInit(); });
  else fraicheurInit();
}
if (typeof module !== "undefined") module.exports = { fraicheurDiagnostic, fraicheurTexte, fraicheurInit, fraicheurMeta, fraicheurJour,
  FRAICHEUR_VERSION_ATTENDUE, FRAICHEUR_MAX_JOURS, FRAICHEUR_MAX_JOURS_GENERE };
