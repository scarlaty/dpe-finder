// Garde-fou avant remplacement de l'archive : refuse une baisse brutale du nombre de communes.
"use strict";

// nouveau, ancien : meta.json. → { ok, message }. Pas d'ancien meta : ok. `forcer` : ok avec avertissement.
function verifierBaisse(nouveau, ancien, { forcer = false, seuil = 0.10 } = {}) {
  const n = Number(nouveau && nouveau.communes) || 0;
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
  const forcer = args.includes("--forcer");
  const [fn, fa] = args.filter(a => !a.startsWith("--"));
  const lire = f => { try { return JSON.parse(fs.readFileSync(f, "utf8")); } catch { return null; } };
  const r = verifierBaisse(lire(fn), fa ? lire(fa) : null, { forcer });
  console.log((r.ok ? "OK : " : "ÉCHEC : ") + r.message);
  process.exit(r.ok ? 0 : 1);
}
module.exports = { verifierBaisse };
