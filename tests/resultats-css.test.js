// css/resultats.css : les règles des cartes (et de l'empilement du bloc « Meilleure correspondance ») existent deux fois, sous une
// requête de conteneur et dans le repli @supports not (container-type:inline-size) des navigateurs sans requêtes de conteneur, CSS
// n'ayant ni mixin ni condition « ou » entre @container et @media. Ce test vérifie que chaque paire reste identique.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const css = fs.readFileSync(path.join(__dirname, "..", "css", "resultats.css"), "utf8");

// Blocs @… { … } (récursif, commentaires retirés) : { prelude, corps, parents } ; prelude et corps aux blancs normalisés.
function blocs(source) {
  const s = source.replace(/\/\*[\s\S]*?\*\//g, "");
  const out = [], pile = [];
  let debutPrelude = 0;
  for (let i = 0; i < s.length; i++) {
    if (s[i] === "{") {
      pile.push({ prelude: s.slice(debutPrelude, i).trim().replace(/\s+/g, " "), debut: i + 1 });
      debutPrelude = i + 1;
    } else if (s[i] === "}") {
      const b = pile.pop();
      if (b.prelude.startsWith("@")) out.push({ prelude: b.prelude, corps: s.slice(b.debut, i).replace(/\s+/g, " ").trim(), parents: pile.map(p => p.prelude) });
      debutPrelude = i + 1;
    } else if (s[i] === ";" && !pile.length) debutPrelude = i + 1;
  }
  assert.equal(pile.length, 0, "accolades équilibrées");
  return out;
}
const tous = blocs(css);
const un = (prelude, parent) => {
  const t = tous.filter(b => b.prelude === prelude && (!parent || b.parents.at(-1) === parent));
  assert.equal(t.length, 1, `un seul bloc « ${prelude} »${parent ? ` dans « ${parent} »` : ""}`);
  return t[0];
};
const REPLI = "@supports not (container-type:inline-size)";

test("cartes : règles du conteneur et du repli sans requêtes de conteneur identiques", () => {
  const cq = un("@container resliste (max-width:739px)", "@media screen");
  const repli = un("@media screen and (max-width:700px)", REPLI);
  assert.ok(cq.corps.length > 2000 && /#res tr \{ display:grid;/.test(cq.corps), "bloc des cartes complet");
  assert.equal(repli.corps, cq.corps, "copier à l'identique toute modification du bloc @container resliste (max-width:739px) dans le repli");
  assert.ok(!/:has\(/.test(cq.corps), "pas de :has (absent de Firefox < 121, cible du repli)");
});

test("bloc « Meilleure correspondance » : empilement par requête de conteneur et repli identiques", () => {
  const cq = un("@container vrd (max-width:859px)", "@media screen");
  const repli = un("@media screen and (min-width:701px) and (max-width:1339px)", REPLI);
  assert.ok(/\.vrd-energie, \.vrd-dl \{ flex-basis:100%; \}/.test(cq.corps));
  assert.equal(repli.corps, cq.corps);
  assert.match(css, /\.vrd \{[^}]*container:vrd \/ inline-size;/);
});

test("repli : au niveau racine, réservé à l'écran (impression inchangée)", () => {
  const sup = tous.filter(b => b.prelude === REPLI);
  assert.equal(sup.length, 1);
  assert.deepEqual(sup[0].parents, []);
  for (const b of tous.filter(b => b.parents.includes(REPLI))) assert.match(b.prelude, /^@media screen and /);
  for (const b of tous.filter(b => b.prelude.startsWith("@container"))) assert.ok(b.parents.includes("@media screen"), `${b.prelude} réservé à l'écran`);
});

test("émulation sans requêtes de conteneur (scripts/qa/sans-conteneur.js, suite d'interface) : feuille telle qu'un ancien navigateur la lit", () => {
  const { sansRequetesConteneur } = require("../scripts/qa/sans-conteneur.js");
  const r = sansRequetesConteneur(css);
  assert.doesNotMatch(r, /@container|container(-type|-name)?\s*:/);
  assert.match(r, /@supports \(display:block\) \{\s*@media screen and \(max-width:700px\)/);
  assert.equal(blocs(r).filter(b => b.prelude.startsWith("@container")).length, 0);
  assert.ok(r.includes("#res tr { display:grid;"), "règles des cartes conservées dans le repli");
  assert.ok(r.includes(".vrd-sur {"), "règles hors requêtes conservées");
  assert.equal(sansRequetesConteneur("a{b:c}@container x (max-width:1px){a{d:e}@media print{f{g:h}}}i{container:x / inline-size;j:k}"), "a{b:c}i{j:k}");
});
