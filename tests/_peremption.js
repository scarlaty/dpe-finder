// Tests de péremption (rappels de maintenance : barèmes fiscaux, statut juridique de l'encadrement…).
// Stricts par défaut (PR, poste local). Avec PEREMPTION=avertir (workflow de publication), une donnée à revérifier
// produit un avertissement au lieu d'un échec : la publication mensuelle des données n'est pas bloquée.
// L'avertissement est écrit dans le résumé du job GitHub (GITHUB_STEP_SUMMARY, fiable depuis un sous-processus de
// node --test) et, en plus, comme annotation ::warning (rendue seulement si le rapporteur ne préfixe pas la ligne).
const assert = require("node:assert/strict");
const fs = require("node:fs");

const echapper = s => String(s).replace(/%/g, "%25").replace(/\r/g, "%0D").replace(/\n/g, "%0A");

function peremption(t, ok, message) {
  if (ok) return;
  if (process.env.PEREMPTION === "avertir") {
    console.log(`::warning title=Péremption::${echapper(message)}`);
    if (process.env.GITHUB_STEP_SUMMARY) {
      try { fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, `- ⚠️ **Péremption** : ${message}\n`); } catch { /* résumé indisponible */ }
    }
    if (t && typeof t.diagnostic === "function") t.diagnostic(`AVERTISSEMENT : ${message}`);
    return;
  }
  assert.fail(message);
}

module.exports = { peremption, echapper };
