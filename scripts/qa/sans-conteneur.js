// Émulation d'un navigateur sans requêtes de conteneur (Safari < 16, Firefox < 110) pour les tests d'interface (scripts/qa/ui.js).
// Chromium ne permet plus de les désactiver (--disable-blink-features=CSSContainerQueries sans effet) et CSS.supports ne se
// remplace pas pour le moteur de style : la feuille servie est réécrite comme un tel navigateur la lirait.
//   - blocs @container retirés (règle inconnue : ignorée avec tout son contenu) ;
//   - déclarations container, container-type, container-name retirées (propriétés inconnues : ignorées) ;
//   - @supports not (container-type:inline-size) rendu vrai (@supports (display:block)).
// Les commentaires sont retirés d'abord (« @container » peut y être cité).
"use strict";

function sansRequetesConteneur(css) {
  const s = css.replace(/\/\*[\s\S]*?\*\//g, "");
  let out = "", i = 0;
  for (;;) {
    const j = s.indexOf("@container", i);
    if (j < 0) { out += s.slice(i); break; }
    out += s.slice(i, j);
    let k = s.indexOf("{", j);
    if (k < 0) throw new Error("@container sans bloc");
    let n = 1;
    for (k++; n && k < s.length; k++) { if (s[k] === "{") n++; else if (s[k] === "}") n--; }
    if (n) throw new Error("@container : accolades déséquilibrées");
    i = k;
  }
  return out
    .replace(/@supports\s+not\s*\(\s*container-type\s*:\s*inline-size\s*\)/g, "@supports (display:block)")
    .replace(/([{;\s])container(?:-type|-name)?\s*:[^;}]*;?/g, "$1");
}

module.exports = { sansRequetesConteneur };
