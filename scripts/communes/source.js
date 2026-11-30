// Signature des fichiers DVF source (ETag / date de modification / taille de fichiers de référence) : sert à ne reconstruire
// les données que si geo-dvf a changé depuis la dernière archive (le dernier build la stocke dans meta.json, champ `source`).
"use strict";

const DEPS_REFERENCE = ["01", "69", "75"];

// head(url) → { etag, lastModified, length } ou null (fichier absent). → { annees: [...], fichiers: { "2025/69": "…" } }
async function signatureDvf(annees, head, base) {
  const fichiers = {};
  for (const an of annees) for (const d of DEPS_REFERENCE) {
    const h = await head(`${base}${an}/departements/${d}.csv.gz`);
    fichiers[`${an}/${d}`] = h ? [h.etag || "", h.lastModified || "", h.length || ""].join("|") : "absent";
  }
  return { annees: [...annees], fichiers };
}

// Même signature ? Sans signature précédente (ancienne archive) : considérée comme différente.
function memeSource(a, b) {
  return !!a && !!b && JSON.stringify(a) === JSON.stringify(b);
}

module.exports = { signatureDvf, memeSource, DEPS_REFERENCE };
