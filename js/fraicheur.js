// Sonde « fraîcheur » des agrégats par commune (A14) : lit data/communes/meta.json (publié avec le site par « Publier le site ») et
// avertit si la génération date de plus de FRAICHEUR_MAX_JOURS jours (contrôle mensuel du 1er en échec, publication bloquée…) ou
// si la version du format publiée n'est pas celle qu'attend le code du site (données v3 encore en ligne alors que le code lit la v4).
// Fichier absent ou illisible (développement, file://, hors ligne) : aucun avertissement (le pied de page n'affiche rien non plus).
// Fonctions pures préfixées fraicheur… (tests/fraicheur.test.js) ; partie DOM protégée par typeof document.
// Intégration : <script src="js/fraicheur.js"></script> après js/router.js dans index.html (voir docs/lots/qa-tests-ui-pipeline.md).

// Version du format attendue : doit rester égale à FORMAT_VERSION de scripts/communes/agregats.js (vérifié par le test).
const FRAICHEUR_VERSION_ATTENDUE = 4;
// Contrôle mensuel le 1er (donnees-communes.yml) : 45 jours laissent un cycle de marge avant d'avertir.
const FRAICHEUR_MAX_JOURS = 45;

// meta : contenu de meta.json (objet) ou null ; maintenant : Date. → { etat, ageJours, alertes:[{ code, message }] }
//   etat : "inconnu" (meta absent : rien à signaler), "ok", "alerte".
function fraicheurDiagnostic(meta, maintenant, opts) {
  const o = opts || {};
  const versionAttendue = o.versionAttendue ?? FRAICHEUR_VERSION_ATTENDUE, maxJours = o.maxJours ?? FRAICHEUR_MAX_JOURS;
  if (meta == null) return { etat: "inconnu", ageJours: null, alertes: [] };
  const alertes = [];
  const m = typeof meta.genere === "string" ? meta.genere.match(/^(\d{4})-(\d{2})-(\d{2})/) : null;
  const genere = m ? Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : NaN;
  const d = new Date(genere); // date réelle (pas de 31/02 ramené au 03/03)
  const valide = m && Number.isFinite(genere) && d.getUTCFullYear() === Number(m[1]) && d.getUTCMonth() === Number(m[2]) - 1 && d.getUTCDate() === Number(m[3]);
  const t = maintenant instanceof Date ? maintenant.getTime() : Number(maintenant);
  let ageJours = null;
  if (!valide) {
    alertes.push({ code: "illisible", message: "Date de génération des agrégats par commune illisible : fraîcheur inconnue." });
  } else if (Number.isFinite(t)) {
    // Jours entiers écoulés depuis le jour de génération (UTC), jamais négatif (horloge du poste en avance ou en retard).
    ageJours = Math.max(0, Math.floor((t - genere) / 86400000));
    if (ageJours > maxJours) {
      alertes.push({ code: "perime", message: `Agrégats par commune générés il y a ${ageJours} jours (le ${m[3]}/${m[2]}/${m[1]}) : `
        + `la mise à jour mensuelle n'a pas abouti, les chiffres de l'onglet Commune peuvent dater.` });
    }
  }
  if (meta.v !== versionAttendue) {
    alertes.push({ code: "version", message: `Format des agrégats publié : v${meta.v ?? "?"}, attendu : v${versionAttendue}. `
      + `Certaines fonctions (ajustement selon l'étiquette DPE, quartiers) restent indisponibles jusqu'à la prochaine publication des données.` });
  }
  return { etat: alertes.length ? "alerte" : "ok", ageJours, alertes };
}

// Texte de l'avertissement ("" s'il n'y a rien à signaler).
function fraicheurTexte(diag) {
  return diag && diag.alertes && diag.alertes.length ? diag.alertes.map(a => a.message).join(" ") : "";
}

// DOM : avertissement affiché en tête du pied de page (#pied), une seule fois. fetchFn injectable pour les essais.
async function fraicheurInit(fetchFn, maintenant) {
  if (typeof document === "undefined") return null;
  const f = fetchFn || (typeof fetch === "function" ? fetch : null);
  if (!f) return null;
  let meta = null;
  try {
    const res = await f("data/communes/meta.json", { cache: "no-cache" });
    if (res && res.ok) meta = await res.json();
  } catch { meta = null; /* hors ligne, file:// ou fichier absent */ }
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
  return diag;
}

if (typeof document !== "undefined" && typeof window !== "undefined") {
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", () => { fraicheurInit(); });
  else fraicheurInit();
}
if (typeof module !== "undefined") module.exports = { fraicheurDiagnostic, fraicheurTexte, fraicheurInit, FRAICHEUR_VERSION_ATTENDUE, FRAICHEUR_MAX_JOURS };
