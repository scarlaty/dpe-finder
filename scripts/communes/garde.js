// Garde-fou avant remplacement de l'archive : refuse une baisse brutale du nombre de communes.
"use strict";

// nouveau, ancien : meta.json. → { ok, message }. Pas d'ancien meta : ok. `forcer` : ok avec avertissement.
// partiel : exécution limitée à quelques départements, fusionnée avec l'archive précédente ; refusée si la version du format a changé
// (l'archive mélangerait des fichiers des deux formats ; `forcer` ne lève pas ce refus : relancer sans départements).
// ancienAttendu : une archive précédente existe ; si son meta.json est illisible (ancien null), un partiel est refusé aussi,
// faute de pouvoir vérifier la version des fichiers avec lesquels il serait fusionné.
function verifierBaisse(nouveau, ancien, { forcer = false, seuil = 0.10, partiel = false, ancienAttendu = false } = {}) {
  const n = Number(nouveau && nouveau.communes) || 0;
  // Données produites avec --no-iris (développement local) : jamais publiées, même forcées (les fichiers v3 n'auraient pas de quartiers).
  if (nouveau && nouveau.sansIris)
    return { ok: false, message: "données produites sans les contours IRIS (--no-iris) : publication refusée ; relancez sans --no-iris" };
  if (partiel && ancienAttendu && !ancien)
    return { ok: false, message: "exécution partielle refusée : meta.json de l'archive précédente absent ou illisible ; relancez sans départements (reconstruction complète)" };
  // Aucun meta précédent fourni (pas d'archive précédente) : rien à fusionner ; l'archive ne contiendrait que ces départements,
  // signés comme complets (source des parties nouvelles) : le contrôle mensuel suivant ne reconstruirait jamais les autres.
  // `forcer` : accepté, mais publié SANS signature (retirerSource) → reconstruction complète au contrôle suivant.
  if (partiel && !ancien) {
    const msg = "exécution partielle sans meta.json précédent (aucune archive précédente fournie) : rien avec quoi fusionner";
    return forcer
      ? { ok: n > 0, retirerSource: true, message: msg + " ; accepté (forcer), publié sans signature des sources : reconstruction complète au prochain contrôle mensuel" }
      : { ok: false, message: msg + " ; relancez sans départements (reconstruction complète), ou avec « forcer »" };
  }
  if (partiel && ancien && nouveau && ancien.v !== nouveau.v)
    return { ok: false, message: `exécution partielle refusée : format v${ancien.v ?? "?"} dans l'archive, v${nouveau.v ?? "?"} produit ; relancez sans départements (reconstruction complète)` };
  if (!ancien || !(Number(ancien.communes) > 0)) return { ok: n > 0, message: n > 0 ? "pas d'archive précédente exploitable" : "aucune commune produite" };
  const a = Number(ancien.communes);
  const baisse = (a - n) / a;
  if (baisse > seuil) {
    const msg = `communes : ${a} → ${n} (${(baisse * 100).toFixed(1)} % de baisse, seuil ${seuil * 100} %)`;
    return forcer ? { ok: true, message: msg + " ; accepté (forcer)" } : { ok: false, message: msg };
  }
  return { ok: n > 0, message: `communes : ${a} → ${n}` };
}

if (require.main === module) {
  const fs = require("node:fs");
  const args = process.argv.slice(2);
  const forcer = args.includes("--forcer"), partiel = args.includes("--partiel");
  const [fn, fa] = args.filter(a => !a.startsWith("--"));
  const lire = f => { try { return JSON.parse(fs.readFileSync(f, "utf8")); } catch { return null; } };
  const nouveau = lire(fn);
  const r = verifierBaisse(nouveau, fa ? lire(fa) : null, { forcer, partiel, ancienAttendu: !!fa });
  if (r.ok && r.retirerSource && nouveau) { // meta.json publié sans signature : verifier-maj.js décidera une reconstruction complète
    delete nouveau.source;
    fs.writeFileSync(fn, JSON.stringify(nouveau));
  }
  console.log((r.ok ? "OK : " : "ÉCHEC : ") + r.message);
  process.exit(r.ok ? 0 : 1);
}
module.exports = { verifierBaisse };
