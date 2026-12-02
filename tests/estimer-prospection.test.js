// Lot « fix/estimer-prospection » : bascule « Mode détaillé » dans la vue Estimer (carte « estimation retenue », une seule fourchette
// visible en mode simple), tableau des repères sans débordement en 390 px, liste de choix des communes homonymes à la validation
// de Prospection (combobox de js/search.js réutilisée).
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const RACINE = path.join(__dirname, "..");
const lire = f => fs.readFileSync(path.join(RACINE, f), "utf8");
const G = require("../js/glossaire.js");
const P = require("../js/prospection.js");

// estimer.js évalué avec les formats de la page (eur, eurK de js/market.js) et le module glossaire (mdetHtml, mode lu au stockage).
function chargerEstimer(detaille) {
  const ctx = { console, URLSearchParams, module: { exports: {} }, document: undefined,
    localStorage: { getItem: k => k === G.MODE_DETAIL_CLE && detaille ? "1" : null, setItem() {} },
    eur: v => v == null ? "–" : Math.round(v) + " €", eurK: v => v == null ? "–" : Math.round(v / 1000) + " k€" };
  vm.createContext(ctx);
  vm.runInContext(lire("js/glossaire.js") + "\n;globalThis.mdetHtml = mdetHtml;", ctx);
  ctx.module = { exports: {} };
  vm.runInContext(lire("js/estimer.js"), ctx);
  return ctx.module.exports;
}
const C = { valeur: 250000, bas: 230000, haut: 270000, m2Med: 4000, m2Bas: 3700, m2Haut: 4300, n: 12, nEff: 8.4 };
const AJ = { valeur: 240000, bas: 215000, haut: 265000, m2Med: 3870 };

test("Estimer : une seule fourchette visible en mode simple, détails repliés (ouverts d'office en mode détaillé)", () => {
  for (const detaille of [false, true]) {
    const E = chargerEstimer(detaille);
    const h = E.estCarteHtml(C, null, { R: 300, etiq: "", idxTxt: "indice INSEE-Notaires appartements, Lille" });
    const [vis, det] = h.split("<details");
    assert.equal((vis.match(/Fourchette/g) || []).length, 1, "une seule fourchette visible");
    assert.match(vis, /id="estKpi"/);
    assert.match(vis, /≈ 250 k€/);
    assert.match(vis, /Fourchette : 230 k€ – 270 k€ · 4000 €\/m²/);
    assert.ok(!/25–75 %|nombre effectif|INSEE/.test(vis), "prix au m² 25–75 %, nombre effectif et indice repliés");
    assert.match(h, /<details class="mdet" data-k="est-estim"( open)?><summary>Détails de l'estimation<\/summary>/);
    assert.equal(/<details[^>]* open>/.test(h), detaille);
    assert.match(det, /Prix au m² estimé : 4000 € \(fourchette 25–75 % : 3700 € – 4300 €\)/);
    assert.match(det, /12 comparables retenus dans le calcul \(nombre effectif 8,4\) · rayon 300 m<br>indice INSEE-Notaires appartements, Lille/);
  }
});

test("Estimer : la carte affiche l'estimation retenue (ajustée), la base passe dans les détails", () => {
  const E = chargerEstimer(false);
  const h = E.estCarteHtml(C, AJ, { R: 300, etiq: "F" });
  const [vis, det] = h.split("<details");
  assert.match(vis, /Estimation du bien, ajustée selon l'étiquette F/);
  assert.match(vis, /≈ 240 k€/);
  assert.match(vis, /Fourchette : 215 k€ – 265 k€ · 3870 €\/m² \(élargie de l'incertitude de l'ajustement\)/);
  // Sans incertitude d'ajustement (fourchette simplement proportionnelle) : pas de mention « élargie »
  const r = 0.96, prop = E.estCarteHtml(C, { valeur: C.valeur * r, bas: C.bas * r, haut: C.haut * r, m2Med: C.m2Med * r }, { R: 300, etiq: "F" });
  assert.ok(!/élargie/.test(prop));
  assert.ok(!/230 k€|250 k€/.test(vis), "estimation de base repliée");
  assert.match(det, /Estimation de base, avant ajustement selon l'étiquette : ≈ 250 k€ \(fourchette 230 k€ – 270 k€\)/);
  // Ajustement non applicable (valeur nulle) : retour à la base
  assert.match(E.estCarteHtml(C, { valeur: null }, { R: 300, etiq: "F" }).split("<details")[0], /Estimation du bien<\/div>\s*<div class="v">≈ 250 k€/);
  // Peu de ventes, estimation impossible, échappement
  assert.match(E.estCarteHtml({ ...C, n: 3 }, null, { R: 150 }), /Peu de ventes : estimation fragile/);
  const vide = E.estCarteHtml({ valeur: null, n: 0, nEff: 0 }, null, { R: 300, idxTxt: "<b>x</b>" });
  assert.match(vide, /Estimation impossible\./);
  assert.ok(!/Fourchette/.test(vide));
  assert.match(vide, /&lt;b&gt;x&lt;\/b&gt;/);
  assert.match(E.estCarteHtml(C, AJ, { R: 300, etiq: "<F>" }), /étiquette &lt;F&gt;/);
});

test("Estimer : bascule « Mode détaillé » du mécanisme commun, ajustement et repères repliés, sans débordement en 390 px", () => {
  const src = lire("js/estimer.js");
  // Bouton du mécanisme commun (clic géré par js/glossaire.js), dans la vue, hors impression ; état appliqué à la création
  assert.match(src, /<button type="button" class="sec mdet-bascule" aria-pressed="false" aria-describedby="estModeAide">Mode détaillé<\/button>/);
  assert.match(src, /class="mkmode estnp"/);
  assert.match(src, /modeDetailleAppliquer\(\)/);
  assert.match(src, /estCarteHtml\(c, ajuste, \{ R: p\.R, etiq: p\.etiq, idxTxt \}\)/);
  assert.match(src, /boutonRayon: !!a\.rayonDispo && !!adj\.groupe, replier: true/);
  assert.match(src, /EstS\.data === data, replier: true \}\)/);
  assert.match(src, /mdetChoix\.clear\(\)/);
  // L'ajustement est calculé avant la carte (qui l'affiche), une seule fois par rendu
  const refresh = src.slice(src.indexOf("function estRefresh()"), src.indexOf("function estRefreshAdj()"));
  assert.equal((refresh.match(/estRefreshAdj\(\)/g) || []).length, 1);
  assert.ok(refresh.indexOf("const ajuste = estRefreshAdj();") < refresh.indexOf("estCarteHtml(c, ajuste"));
  // Un seul nom global nouveau, préfixé
  assert.match(src, /^function estCarteHtml\(/m);
  // 390 px : seul le tableau des comparables devient cartes ; les autres tableaux (repères) gardent leur défilement local (.tbl)
  const css = lire("css/estimer.css");
  assert.match(css, /#estView \.tbl:has\(> #estTable\) \{ overflow-x:visible; \}/);
  assert.ok(!/#estView \.tbl \{/.test(css), "plus de .tbl rendu débordant pour toute la vue");
  assert.match(lire("css/app.css"), /^\.tbl \{ overflow-x:auto; \}/m);
});

test("Prospection : nom porté par plusieurs communes → choix demandé (index de l'élément, communes de même nom)", async () => {
  const base = {
    "saint-denis": [{ nom: "Saint-Denis", code: "97411", codesPostaux: ["97400", "97490"] }, { nom: "Saint-Denis", code: "93066", codesPostaux: ["93200", "93210"] },
      { nom: "Saint-Denis-lès-Bourg", code: "01344", codesPostaux: ["01000"] }, { nom: "saint-denis", code: "11339", codesPostaux: ["11310"] }],
    "valence": [{ nom: "Valence", code: "26362", codesPostaux: ["26000"] }, { nom: "Valence", code: "16392", codesPostaux: ["16460"] }],
    "roubaix": [{ nom: "Roubaix", code: "59512", codesPostaux: ["59100"] }],
  };
  const chercher = async n => base[n.toLowerCase()] || [];
  const r = await P.proResoudreLoc("Roubaix, Saint-Denis ; 69003, Valence", chercher);
  assert.equal(r.ambigus.length, 2);
  assert.deepEqual(r.ambigus.map(a => [a.index, a.nom, a.choix.map(c => c.code)]),
    [[1, "Saint-Denis", ["97411", "93066", "11339"]], [3, "Valence", ["26362", "16392"]]]); // même nom à la casse près ; pas « lès-Bourg »
  assert.deepEqual(r.homonymes, ["Saint-Denis", "Valence"]);
  // Code postal saisi avec le nom : déjà départagé, pas de choix demandé
  const r2 = await P.proResoudreLoc("93200 Saint-Denis", chercher);
  assert.deepEqual(r2.ambigus, []);
  assert.equal(r2.loc, "93200");
  assert.deepEqual((await P.proResoudreLoc("Roubaix", chercher)).ambigus, []);
  // Homonyme sans code postal exploitable : pas proposé
  const r3 = await P.proResoudreLoc("Valence", async () => [{ nom: "Valence", codesPostaux: ["26000"] }, { nom: "Valence", codesPostaux: [] }]);
  assert.deepEqual(r3.ambigus, []);
  assert.match(P.proMessageHomonyme(r.ambigus[0]), /^Plusieurs communes s'appellent « Saint-Denis » \(3 dans la liste\) : choisissez la bonne dans la liste, ou saisissez son code postal\.$/);
  // Réponse de geo.api au plafond (8) : liste peut-être incomplète, et c'est dit
  const huit = async () => Array.from({ length: 8 }, (_, i) => ({ nom: "Sainte-Colombe", codesPostaux: [String(10000 + i)] }));
  const r4 = await P.proResoudreLoc("Sainte-Colombe", huit);
  assert.equal(r4.ambigus[0].incomplet, true);
  assert.equal(r.ambigus[0].incomplet, false);
  assert.match(P.proMessageHomonyme(r4.ambigus[0]), /\(8 dans la liste, peut-être d'autres\).*« Sainte-Colombe 12345 »/);
});

test("Prospection : la commune choisie remplace le seul élément ambigu par ses codes postaux", () => {
  const raw = "Roubaix, Saint-Denis ; 69003, Valence";
  assert.deepEqual(P.proElementsLoc(raw), ["Roubaix", "Saint-Denis", "69003", "Valence"]);
  assert.equal(P.proChoisirHomonyme(raw, 1, { nom: "Saint-Denis", codesPostaux: ["93200", "93210"] }), "Roubaix, 93200, 93210, 69003, Valence");
  assert.equal(P.proChoisirHomonyme(raw, 3, { nom: "Valence", codesPostaux: ["26000"] }), "Roubaix, Saint-Denis, 69003, 26000");
  assert.equal(P.proChoisirHomonyme("69003, Valence", 1, { codesPostaux: ["69003"] }), "69003", "sans doublon");
  // Index hors saisie (champ modifié entre-temps) ou commune sans code : saisie inchangée (normalisée)
  assert.equal(P.proChoisirHomonyme(raw, 9, { codesPostaux: ["26000"] }), "Roubaix, Saint-Denis, 69003, Valence");
  assert.equal(P.proChoisirHomonyme(raw, 1, { codesPostaux: ["abc"] }), "Roubaix, Saint-Denis, 69003, Valence");
  assert.equal(P.proChoisirHomonyme(raw, 1, null), "Roubaix, Saint-Denis, 69003, Valence");
  // Branchement : validation arrêtée, liste ouverte par la combobox commune (pas de composant nouveau)
  const src = lire("js/prospection.js");
  assert.match(src, /if \(r\.ambigus\.length\) \{ proStatus\(""\); proProposerHomonymes\(r\.ambigus\[0\]\); return; \}/);
  assert.match(src, /PRO\.combo = srchCombo\(/);
  assert.match(src, /PRO\.combo\.ouvrir\(a\.choix, c => \{\s*if \(champ\.value !== avant\) return;/);
  assert.match(src, /<input id="proLoc" name="loc" maxlength="200" /);
});

// srchCombo (js/search.js) extrait et évalué avec un DOM minimal : ouvrir() affiche des choix fournis, le choix appelle le pick propre
// à cette liste (pas celui des suggestions), une frappe revient aux suggestions ordinaires.
function chargerCombo() {
  const src = lire("js/search.js").replace(/\r\n/g, "\n"), i = src.indexOf("function srchCombo(o) {"), j = src.indexOf("\n}\n", i);
  assert.ok(i > 0 && j > i);
  const ecouteurs = el => { el._h = {}; el.addEventListener = (t, f) => { el._h[t] = f; }; el.setAttribute = (k, v) => { el.attrs[k] = String(v); }; el.removeAttribute = k => { delete el.attrs[k]; }; el.attrs = {}; return el; };
  const input = ecouteurs({ value: "" }), status = { textContent: "" };
  const list = ecouteurs({ id: "proLocList", hidden: true, _html: "", children: [] });
  Object.defineProperty(list, "innerHTML", { get() { return this._html; }, set(v) { this._html = v; } });
  const ctx = { esc: s => String(s), document: { activeElement: input }, setTimeout, clearTimeout, $: () => null };
  vm.createContext(ctx);
  vm.runInContext(src.slice(i, j + 2) + ";globalThis.srchCombo = srchCombo;", ctx);
  return { ctx, input, list, status };
}

test("srchCombo : ouvrir(choix, pick) — liste de choix fournie, pick propre à la liste, champ refocalisé gardé ouvert", async () => {
  const { ctx, input, list, status } = chargerCombo();
  const pris = [], prisOuvrir = [];
  const combo = ctx.srchCombo({ input, list, status, query: () => "", fetch: async () => [], label: c => `${c.nom} (${c.cp})`, pick: c => pris.push(c) });
  assert.equal(typeof combo.ouvrir, "function");
  assert.equal(typeof combo.fermer, "function");
  const choix = [{ nom: "Saint-Denis", cp: "97400" }, { nom: "Saint-Denis", cp: "93200" }];
  combo.ouvrir(choix, c => prisOuvrir.push(c), "Plusieurs communes s'appellent « Saint-Denis ».");
  assert.equal(list.hidden, false);
  assert.match(list.innerHTML, /<li role="option" id="proLocList-1" data-i="1" aria-selected="false">Saint-Denis \(93200\)<\/li>/);
  assert.equal(input.attrs["aria-expanded"], "true");
  assert.equal(status.textContent, "Plusieurs communes s'appellent « Saint-Denis ».");
  // Perte du focus puis retour (focus remis par la validation) : la liste reste ouverte
  input._h.blur();
  await new Promise(r => setTimeout(r, 200));
  assert.equal(list.hidden, false, "champ de nouveau actif : liste gardée");
  // Choix à la souris : pick de la liste ouverte, pas celui des suggestions
  list._h.mousedown({ target: { closest: () => ({ dataset: { i: "1" } }) }, preventDefault() {} });
  assert.deepEqual(prisOuvrir, [choix[1]]);
  assert.deepEqual(pris, []);
  assert.equal(list.hidden, true);
  // Après fermeture, une liste ordinaire revient au pick des suggestions
  combo.ouvrir(choix);
  list._h.mousedown({ target: { closest: () => ({ dataset: { i: "0" } }) }, preventDefault() {} });
  assert.deepEqual(pris, [choix[0]]);
  // Frappe pendant une liste de choix fournie : liste fermée (ses choix ne valent plus pour la saisie modifiée)
  combo.ouvrir(choix, c => prisOuvrir.push(c));
  input._h.input();
  assert.equal(list.hidden, true);
  assert.equal(prisOuvrir.length, 1);
  // Liste vide : rien d'ouvert ; perte réelle du focus : liste fermée
  combo.ouvrir([], () => {});
  assert.equal(list.hidden, true);
  combo.ouvrir(choix, () => {});
  ctx.document.activeElement = null;
  input._h.blur();
  await new Promise(r => setTimeout(r, 200));
  assert.equal(list.hidden, true);
});
