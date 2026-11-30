#!/usr/bin/env node
// Découpe la liste des départements en N groupes de charge comparable pour la matrice du workflow.
// Usage : node scripts/communes/groupes.js 6   → [{"id":1,"deps":"01,07,…"}, …]
"use strict";
const { tousDepartements } = require("./build.js");

// Poids relatifs approximatifs (volume DVF + DPE ADEME) des gros départements ; les autres valent 1.
const POIDS = { "75": 5, "13": 4, "69": 4, "59": 4, "33": 3, "31": 3, "06": 3, "34": 3, "44": 3, "92": 3, "93": 3, "78": 3, "77": 3, "91": 3,
  "94": 2.5, "95": 2.5, "38": 2.5, "35": 2.5, "76": 2.5, "83": 2.5, "62": 2.5, "74": 2, "67": 2, "29": 2, "30": 2, "37": 2, "45": 2, "49": 2, "56": 2, "57": 2, "64": 2, "17": 2, "974": 2 };

// Répartition gloutonne (les plus lourds d'abord, vers le groupe le moins chargé), puis ordre des départements dans chaque groupe.
function groupes(n, deps = tousDepartements(), poids = POIDS) {
  const w = d => poids[d] || 1;
  const g = Array.from({ length: n }, () => ({ deps: [], charge: 0 }));
  for (const d of [...deps].sort((a, b) => w(b) - w(a) || (a < b ? -1 : 1))) {
    const cible = g.reduce((m, x) => x.charge < m.charge ? x : m);
    cible.deps.push(d); cible.charge += w(d);
  }
  return g.filter(x => x.deps.length).map((x, i) => ({ id: i + 1, deps: x.deps.sort().join(",") }));
}

if (require.main === module) {
  const n = Math.max(1, parseInt(process.argv[2], 10) || 1);
  console.log(JSON.stringify(groupes(n)));
}
module.exports = { groupes, POIDS };
