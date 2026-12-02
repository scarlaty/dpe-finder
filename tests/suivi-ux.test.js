// Lot « fix/suivi-ux » : mode simple / détaillé (A5), menu « Outils pro », parcours « J'ai une annonce », filtrage des compléments
// d'adresse (noms propres seuls), période unique, couleurs en variables CSS, empreintes SRI (vérification en ligne sur demande).
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const crypto = require("node:crypto");

const RACINE = path.join(__dirname, "..");
const lire = f => fs.readFileSync(path.join(RACINE, f), "utf8");
const R = require("../js/rules.js");
const G = require("../js/glossaire.js");
const COM = require("../js/commune.js");
const VD = require("../js/verdict.js");
const EST = require("../js/estimer.js");

function chargerRouteur() {
  const el = { addEventListener() {}, textContent: "", dataset: {} };
  const ctx = { console, URLSearchParams, URL, history: { replaceState() {} }, location: { hash: "" }, periodeTexte: R.periodeTexte,
    esc: s => String(s ?? "").replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c])),
    document: { title: "", addEventListener() {}, getElementById: () => null, body: { dataset: {}, classList: { remove() {}, add() {} } } },
    window: { addEventListener() {} }, $: () => el, $$: () => [], module: { exports: {} } };
  vm.createContext(ctx);
  vm.runInContext(lire("js/router.js"), ctx);
  return ctx.module.exports;
}
// market.js : fonctions de rendu évaluées avec les formats de la page (eur, eurK, esc) et le module glossaire (mdetHtml).
function chargerMarche(detaille) {
  const ctx = { console, URLSearchParams, module: { exports: {} }, document: undefined,
    localStorage: { getItem: k => k === G.MODE_DETAIL_CLE && detaille ? "1" : null, setItem() {} },
    eur: v => Math.round(v) + " €", eurK: v => Math.round(v / 1000) + " k€", esc: s => String(s ?? "").replace(/[&<>"]/g, c => `&#${c.charCodeAt(0)};`) };
  vm.createContext(ctx);
  vm.runInContext(lire("js/glossaire.js") + "\n;globalThis.mdetHtml = mdetHtml;", ctx);
  ctx.module = { exports: {} };
  vm.runInContext(lire("js/market.js"), ctx);
  return ctx.module.exports;
}

test("compléments d'adresse : noms propres seuls écartés (faux négatifs), indications d'adresse gardées (faux positifs)", () => {
  const c = (l, b, n) => R.complementParts({ complement_adresse_logement: l, complement_adresse_batiment: b, nom_residence: n, numero_etage_appartement: 0 });
  // Noms seuls (capitales initiales, aucun mot d'adresse) : écartés dans le logement et la résidence
  for (const v of ["DUPONT", "Jean Martin", "MARTIN Pierre", "Martin-Durand", "O'Neil", "DUPONT 080125", "dupont",
    "Chez Martin", "Famille Leroy", "D. Dupont", "L. Martin", "N. Petit", "J. Dupont", "Client Bernard", "Propriétaire : Durand", "Réf 1234", "Dossier 22", "Locataire Petit"]) {
    assert.deepEqual(c(v, null, null), [], `logement : ${v}`);
    assert.deepEqual(c(null, null, v), [], `résidence : ${v}`);
  }
  // Vraies indications : gardées
  for (const v of ["Droite", "Gauche", "RDC", "Rez-de-chaussée", "Fond de cour", "Porte 39", "Apt 12", "3/4", "321", "Etage : 2ème 822", "PG",
    "Duplex", "Studio", "Côté jardin", "Sous-sol", "Lot B", "T3", "1er étage gauche", "Bâtiment B escalier 2", "Logt 3", "Lgt 12", "Type 2",
    "Niv 2", "Pièce 2", "Second", "Mansarde", "Souplex", "Longère", "Chalet", "N° 12", "L'Orangerie"])
    assert.deepEqual(c(v, null, null), [{ k: "logement", v }], v);
  for (const v of ["L’Ermitage", "L'Orangerie", "Les Tilleuls", "Le Clos Fleuri", "Résidence Les Tilleuls", "Domaine des Pins", "Parc Monceau", "La Roseraie"])
    assert.deepEqual(c(null, null, v), [{ k: "residence", v }], v);
  // « Belvédère » : nom de résidence connu, gardé depuis fix/complements-adresse (masqué auparavant, faute de dictionnaire).
  assert.deepEqual(c(null, null, "Belvédère"), [{ k: "residence", v: "Belvédère" }]);
  // Nom accompagné d'un mot d'adresse : le nom est retiré ; « Apt » seul n'apporte rien et est écarté (fix/complements-adresse).
  assert.deepEqual(c("Apt Dupont", null, null), []);
  assert.equal(R.rulesNomPropreSeul("B12"), false);
  assert.equal(R.rulesNomPropreSeul(""), false);
});

// Lot fix/complements-adresse : filtre mot à mot (particules, élisions, minuscules, nom accolé à un mot d'adresse, noms de résidence
// d'un seul mot). Voir docs/lots/suivi-complements.md.
test("compléments d'adresse : filtre mot à mot (particules, élisions, nom accolé à une indication, noms de résidence)", () => {
  const c = (l, b, n) => R.complementParts({ complement_adresse_logement: l, complement_adresse_batiment: b, nom_residence: n, numero_etage_appartement: 0 });
  // 1) Noms de personne entièrement masqués, dans le logement comme dans la résidence
  const masques = ["Le Gall", "LE GALL", "De Souza", "Van Damme", "Du Pont", "Van der Berg", "Mac Gregor", "Da Silva", "Dos Santos", "Del Rio",
    "D'Amico", "L'Hermite", "D’Alembert", "dupont jean", "jean dupont", "le gall", "Les Dupont", "Jean-Pierre Martin", "MARTIN Jean-Paul",
    "M DUPONT", "J. Dupont 080125", "Martin 3", "Apt Dupont", "Appt DURAND", "Logt Martin", "Porte Leroy", "Lot Bernard"];
  for (const v of masques) {
    assert.deepEqual(c(v, null, null), [], `logement : ${v}`);
    assert.deepEqual(c(null, null, v), [], `résidence : ${v}`);
    assert.equal(R.rulesComplNettoye(v), v.match(/^(?:Apt|Appt|Logt|Porte|Lot) /) ? v.split(" ")[0] : "", v);
  }
  // 2) Indication gardée, nom retiré
  const nettoyes = [["Appt 12 Martin", "Appt 12"], ["Apt 3 J. Dupont", "Apt 3"], ["DUPONT Jean Apt 4", "Apt 4"], ["Bat B Martin", "Bat B"],
    ["Lot 12 Dupont", "Lot 12"], ["Apt 2 - Martin", "Apt 2"], ["Etage 2 ; Porte 3 (Dupont)", "Etage 2 ; Porte 3"],
    ["Bat A - Esc 2 - M DUPONT", "Bat A - Esc 2"], ["Bâtiment B escalier 2 Durand", "Bâtiment B escalier 2"], ["2ème étage Le Gall", "2ème étage"],
    ["Porte droite D'Amico", "Porte droite"], ["RDC dupont jean", "RDC"], ["Les Tilleuls Dupont", "Les Tilleuls"], ["Apt 5, De Souza", "Apt 5"]];
  for (const [v, attendu] of nettoyes) assert.deepEqual(c(v, null, null), [{ k: "logement", v: attendu }], v);
  // 3) Faux positifs à éviter : indications et noms de lieu gardés tels quels
  const gardesLogement = ["Le Clos", "La Roseraie", "Bat A", "Esc 2", "RDC", "3ème étage", "Porte gauche", "Résidence Le Parc", "Porte de gauche",
    "Apt 3 et 4", "Maison individuelle", "Appartement de standing", "Bellevue", "Les Tilleuls", "Aux Trois Pins", "Les Rives du Lac",
    "Résidence Jean Moulin", "3 rue Victor Hugo", "Florida Résidence", "Résidence Bellevue Bat C", "Esc A porte 12", "Dernier étage droite",
    "Entrée 2 escalier B", "Les Jardins de la Cité", "Le Hameau du Lac", "Allée des Érables", "Cour intérieure côté rue"];
  for (const v of gardesLogement) assert.deepEqual(c(v, null, null), [{ k: "logement", v }], v);
  for (const v of ["Bellevue", "Belvédère", "Beauséjour", "Les Tilleuls", "Le Clos", "La Roseraie", "Résidence Le Parc", "Les Acacias", "Le Panorama",
    "Domaine de la Garenne", "Les Hauts de Bellevue", "Florida Résidence", "L'Ermitage", "Parc de la Tour"])
    assert.deepEqual(c(null, null, v), [{ k: "residence", v }], v);
  // Bâtiment : nom retiré puis filtre des mots de bâtiment (« Bat B Martin » → « Bat B »)
  assert.deepEqual(c(null, "Bat B Martin", null), [{ k: "batiment", v: "Bat B" }]);
  assert.deepEqual(c(null, "Le Gall", null), []);
  // 4) Mots seuls sans indication après retrait : écartés (« Apt », « Porte », « N° »)
  for (const v of ["Apt", "Appt.", "Porte", "Lot", "Escalier", "Étage", "N°"]) assert.deepEqual(c(v, null, null), [], v);
  // 5) rulesNomPropreSeul : vrai seulement si tout est retiré
  for (const v of ["Le Gall", "dupont jean", "D'Amico"]) assert.equal(R.rulesNomPropreSeul(v), true, v);
  for (const v of ["Appt 12 Martin", "Bellevue", "Le Clos", "B12"]) assert.equal(R.rulesNomPropreSeul(v), false, v);
});

// Revue du lot fix/complements-adresse : liaisons après un nom de lieu, pluriels de noms de famille, zone de résidence, marqueur
// final, indications courantes, initiales et désignations.
test("compléments d'adresse : non-régression de la revue (zones, pluriels, initiales, indications courantes)", () => {
  const n = R.rulesComplNettoye;
  const attendus = [
    // M1 : liaison après un nom de lieu suivie d'un nom
    ["Les Tilleuls Le Gall", "Les Tilleuls"], ["Les Tilleuls de Martin", "Les Tilleuls"], ["Les Tilleuls et Dupont", "Les Tilleuls"],
    ["Aux Tilleuls de Dupont", "Aux Tilleuls"],
    // M2 : noms de famille terminés par s, x, z après « Les »
    ["Les Dubois", ""], ["LES DUBOIS", ""], ["Les Thomas", ""], ["Les Roux", ""], ["Les Lopez", ""], ["Apt 4 Les Dubois", "Apt 4"],
    // M3 : nom ajouté après un nom de résidence complet
    ["Résidence Le Parc Dupont", "Résidence Le Parc"], ["Résidence Les Pins Dupont Jean", "Résidence Les Pins"],
    ["Résidence Bellevue Martin", "Résidence Bellevue"],
    // M4 : marqueur final sans effet sur un nom qui le précède
    ["DUPONT Résidence", "Résidence"], ["Le Gall Résidence", "Résidence"], ["Apt 4 Dupont Res", "Apt 4 Res"],
    // m1, m2, m3 : initiale après le nom, désignation après un numéro, indication chiffrée seule
    ["Apt 4 - DUPONT J.", "Apt 4"], ["Apt 4 DUPONT J", "Apt 4"], ["Apt 12 B Dupont", "Apt 12 B"], ["Apt 12-B Dupont", "Apt 12-B"],
    ["Bat A B Dupont", "Bat A B"], ["T3 Dupont", "T3"], ["2ème Dupont", "2ème"],
  ];
  for (const [v, a] of attendus) assert.equal(n(v), a, v);
  // M5 : indications et noms de résidence courants gardés tels quels
  for (const v of ["Escalier de service", "Maison de ville", "Logement de fonction", "Maison jumelée", "Sous les toits", "Chambre de bonne",
    "Chambre de service 7ème", "Grange aménagée", "Le Lac", "La Plage", "La Source", "Le Grand Large", "Le Bocage", "Le Bosquet", "L'Oustal",
    "Rue de la République", "Domaine de la Garenne"])
    assert.equal(n(v), v, v);
  // Dans complementParts, « Résidence » resté seul est écarté.
  assert.deepEqual(R.complementParts({ nom_residence: "DUPONT Résidence" }), []);
});

test("compléments : Passoires (tableau et export CSV) nettoyées par complementParts", () => {
  const P = require("../js/passoires.js");
  const r = { complement_adresse_logement: "Apt 2", complement_adresse_batiment: "DEBAERE 080125", nom_residence: "DUPONT", numero_etage_appartement: 3 };
  assert.equal(P.pasComplement(r), "Apt 2 · étage 3");
  assert.equal(P.pasComplement({ complement_adresse_logement: "M. et Mme MARTIN", numero_etage_appartement: 0 }), "");
  const col = P.pasCsvColumns().find(c => c.h === "Complément");
  assert.equal(col.get(r), "Apt 2 · étage 3");
});

test("compléments : favoris (tableau comparatif) nettoyés comme la fiche quand rules.js est chargé", () => {
  const src = lire("js/favoris.js");
  assert.match(src, /typeof complementParts === "function" \? complementParts\(r\)/);
});

test("période : une seule fonction (js/rules.js) pour le pied de page et la vue Commune", () => {
  assert.equal(COM.comPeriodeDates, R.periodeTexte);
  assert.equal(R.periodeTexte({ debut: "2021-07-02", fin: "2025-12-31T00:00:00" }), "du 02/07/2021 au 31/12/2025");
  assert.equal(R.periodeTexte({ debut: "2021", fin: "2025-12-31" }), "");
  assert.equal(R.periodeTexte(null), "");
  assert.ok(!/function periodeTexte/.test(lire("js/router.js")));
  assert.ok(!/du \$\{comFmtDate\(/.test(lire("js/commune.js")));
});

test("couleurs : plus de #1f6feb / #667085 en dur dans les graphiques et marqueurs (variables CSS)", () => {
  // Repli littéral toléré seulement dans cssVar("--…", "#…") (variable CSS absente, ex. page sans feuille de style).
  for (const f of ["js/commune.js", "js/detail.js", "js/search.js", "js/estimer.js", "css/technique.css"])
    assert.ok(!/#1f6feb|#667085/i.test(lire(f).replace(/cssVar\("--[a-z-]+", "#[0-9a-f]{6}"\)/gi, "")), f);
  assert.ok(!/#1f6feb/i.test(lire("css/app.css").replace(/\/\*[\s\S]*?\*\//g, "").replace(/--carte:#1f6feb;/, "")), "app.css hors définition de --carte");
  assert.match(lire("css/app.css"), /--carte:#1f6feb;/);
  const svg = COM.comEvolutionSvg(COM.comEvolutionModel([{ q: "2024-T1", n: 12, med: 3000 }, { q: "2024-T2", n: 15, med: 3100 }], { width: 400, height: 200 }));
  assert.ok(!/fill="#|stroke="#/.test(svg), "SVG sans couleur littérale");
  assert.match(svg, /class="ax"/);
  for (const k of [".ax", ".courbe", ".grille", ".barre"]) assert.ok(lire("css/commune.css").includes(`.comsvg ${k}`), k);
});

test("mode simple / détaillé : préférence lue avec prudence, blocs « Détails » repliés par défaut", () => {
  assert.equal(G.modeDetailleLire({ getItem: () => "1" }), true);
  assert.equal(G.modeDetailleLire({ getItem: () => "0" }), false);
  assert.equal(G.modeDetailleLire({ getItem: () => null }), false);
  assert.equal(G.modeDetailleLire({ getItem: () => { throw new Error("SecurityError"); } }), false); // stockage bloqué : mode simple
  const h = G.mdetHtml("k<1", "Détails : <b>", "<p>x</p>");
  assert.equal(h, `<details class="mdet" data-k="k&lt;1"><summary>Détails : &lt;b&gt;</summary><p>x</p></details>`);
});

test("onglet Marché : une seule fourchette visible en mode simple, les autres repliées et nommées", () => {
  const c = { valeur: 250000, bas: 230000, haut: 270000, m2Med: 4000, n: 12, nEff: 8.4, atypiques: 1, bornes: { bas: 2000, haut: 6000 }, plafonnes: 0 };
  for (const detaille of [false, true]) {
    const M = chargerMarche(detaille);
    const h = M.mkKpiEstimation(c, 62, 300);
    assert.equal((h.match(/Fourchette/g) || []).length, 1);
    assert.match(h, /id="mkEstKpi"/);
    assert.match(h, /<details class="mdet" data-k="mk-estim"( open)?><summary>Détails de l'estimation<\/summary>/);
    assert.equal(/<details[^>]* open>/.test(h), detaille); // ouvert d'office en mode détaillé
    const avant = h.split("<details")[0];
    assert.ok(!/nombre effectif/.test(avant), "nombre effectif replié");
    assert.match(avant, /≈ 250 k€/);
    // Estimation ajustée : carte principale = estimation retenue, base dans les détails
    const a = M.mkKpiEstimation(c, 62, 300, { valeur: 240000, bas: 215000, haut: 265000, m2Med: 3870 }, "F");
    const vis = a.split("<details")[0];
    assert.match(vis, /ajustée selon l'étiquette F/);
    assert.match(vis, /≈ 240 k€/);
    assert.match(vis, /Fourchette : 215 k€ – 265 k€/);
    assert.ok(!/230 k€/.test(vis), "fourchette de base repliée");
    assert.match(a.split("<details")[1], /Estimation de base, avant ajustement selon l'étiquette : ≈ 250 k€ \(fourchette 230 k€ – 270 k€/);
  }
  // Les autres fourchettes de la fiche : repliées et nommées (prix au m² du secteur, tableau des ventes, repères, valeur verte, ajustement)
  const src = lire("js/market.js");
  assert.match(src, /mkDet\("mk-secteur", "Détails : prix au m² du secteur \(médianes et fourchettes 25–75 %\)"/);
  assert.match(src, /mkDet\("mk-ventes", `Détails : les \$\{list\.length\} vente/);
  assert.match(src, /replier: true/);
  assert.match(lire("js/valeurverte.js"), /mdetHtml\("vv-table", "Détails : prix par groupe d'étiquettes/);
  assert.match(lire("js/verdict.js"), /mkMajEstimation\(/);
});

test("verdict : ajustement et repères repliés seulement sur demande (option replier : fiche et vue Estimer)", () => {
  const calc = EST.estCalcul([1, 2, 3, 4, 5].map(i => ({ poids: 1, m2Now: 3000 + 100 * i })), 60);
  const GR = { AC: { n: 100, med: 4500, p25: 4000, p75: 5000 }, DE: { n: 500, med: 4100, p25: 3600, p75: 4600 }, FG: { n: 80, med: 3700, p25: 3200, p75: 4200 },
    tous: { n: 680, med: 4150, p25: 3650, p75: 4650 }, modele: { n: 680, nAC: 100, nDE: 500, nFG: 80, bAC: 0.08, bFG: -0.1, vAC: 0.0004, vFG: 0.0009,
      cAF: 0.0001, pAC: 100 / 680, pFG: 80 / 680, zone: "iris" } };
  const adj = EST.estChoisirAjustement("F", null, { groupes: GR, source: "agrégats" });
  assert.equal(adj.statut, "ok");
  const plat = VD.verdictAjustementHtml(adj, calc, { appliquer: true, idChk: "x" });
  // Sans replier : ordre d'origine (source, case, estimation ajustée, écart brut, méthode)
  assert.ok(plat.indexOf("vdsrc") < plat.indexOf('id="x"') && plat.indexOf('id="x"') < plat.indexOf("vdadjkpi") && plat.indexOf("vdadjkpi") < plat.indexOf("vdbrut"));
  assert.ok(!/<details/.test(plat), "sans replier : rien de replié");
  // Sous Node, mdetHtml n'est pas global : replier sans module retombe sur l'affichage complet
  assert.equal(VD.verdictAjustementHtml(adj, calc, { appliquer: true, idChk: "x", replier: true }), plat);
  globalThis.mdetHtml = G.mdetHtml;
  try {
    const rep = VD.verdictAjustementHtml(adj, calc, { appliquer: true, idChk: "x", replier: true });
    assert.ok(rep.indexOf('id="x"') > 0 && rep.indexOf('id="x"') < rep.indexOf("<details"), "case « Appliquer » visible avant les détails");
    assert.ok(rep.indexOf("vdadjkpi") > rep.indexOf("<details"), "estimation ajustée repliée (reprise par la carte principale)");
    assert.match(rep, /<summary>Détails de l'ajustement \(source, estimation ajustée, méthode\)<\/summary>/);
    assert.ok(/vdreserve[^]*Corrélation observée/.test(rep.split("<details")[0]), "réserve « corrélation » visible en mode simple");
    assert.ok(/<details[\s\S]*Écart de prix au m²/.test(rep));
    const D = { nom: "Lille", v: 3, types: { A: { tout: { n: 100, med: 4000, p25: 3500, p75: 4600, medNow: 4100 } } }, iris: null, periode: { debut: "2021-01-01", fin: "2025-12-31" } };
    const r1 = VD.verdictReperesHtml({ data: D, type: "A", replier: true });
    assert.match(r1, /^<h4>Prix du quartier et de la commune<\/h4><details class="mdet" data-k="vd-reperes">/);
    assert.ok(!/<details/.test(VD.verdictReperesHtml({ data: D, type: "A" })));
  } finally { delete globalThis.mdetHtml; }
});

test("menu « Outils pro » : Prospection et Passoires regroupés, routes inchangées", () => {
  const RT = chargerRouteur();
  const h = RT.tabsHtml();
  // Prospection n'est plus un onglet de premier niveau, mais reste dans le menu (même route, même data-tab)
  const horsMenu = h.replace(/<div class="tabpro">[\s\S]*?<\/div>/, "");
  assert.ok(!/data-tab="prospection"/.test(horsMenu));
  assert.match(h, /<button type="button" id="proMenuBtn" aria-expanded="false" aria-controls="proMenu">Outils pro/);
  assert.match(h, /<ul id="proMenu" class="promenu" hidden><li><a href="#\/prospection" data-tab="prospection">Prospection/);
  assert.match(h, /data-pro="passoires">Passoires/);
  assert.match(h, /RGPD/);
  assert.ok(h.indexOf("proMenuBtn") < h.indexOf('data-tab="favoris"'), "menu avant Favoris");
  for (const id of ["dpe", "estimer", "investir", "commune", "communes", "favoris"]) assert.match(h, new RegExp(`data-tab="${id}"`), id);
  assert.ok(RT.ROUTES.some(r => r.tab === "prospection" && r.re.test("#/prospection?loc=59100")));
  assert.equal(RT.lienPassoires(""), "#/commune?passoires=1");
  assert.equal(RT.lienPassoires("#/commune?insee=59350&type=M"), "#/commune?insee=59350&type=M&passoires=1");
  assert.equal(RT.lienPassoires("#/investir?x=1"), "#/commune?passoires=1");
  // Vue Commune : passoires repliées derrière « Outils pro », ouvertes par passoires=1
  const src = lire("js/commune.js");
  assert.match(src, /<details class="pro-outil" id="comPassoiresDet"\$\{ouvrirPas \? " open" : ""\}><summary>Outils pro : passoires F et G/);
  assert.match(src, /get\("passoires"\) === "1"/);
});

test("parcours « J'ai une annonce » : étapes et bouton « étape suivante »", () => {
  const E = G.parcoursEtat;
  assert.equal(E({ vue: "dpe" }).etape, 1);
  assert.equal(E({ vue: "dpe" }).action.type, "coller");
  assert.equal(E({ vue: "dpe", masque: true }), null);                       // invitation masquée
  assert.equal(E({ vue: "dpe", masque: true, annonce: true }).action.type, "rechercher");
  assert.equal(E({ vue: "dpe", recherche: true }), null);                    // recherche sans annonce : pas de parcours
  assert.deepEqual(E({ vue: "dpe", recherche: true, annonce: true, nbRes: 3 }).action.type, "ouvrir");
  const vide = E({ vue: "dpe", recherche: true, annonce: true, nbRes: 0 });
  assert.equal(vide.etape, 2); assert.equal(vide.action, null); assert.match(vide.message, /élargissez/);
  assert.equal(E({ vue: "dpe", recherche: true, annonce: true, nbRes: 3, fiche: "X", onglet: "bien" }).action.type, "marche");
  const m = E({ vue: "dpe", annonce: true, fiche: "X", onglet: "marche" });
  assert.equal(m.etape, 3); assert.equal(m.action.type, "investir");
  assert.equal(E({ vue: "dpe", fiche: "X", onglet: "marche" }), null);
  assert.equal(E({ vue: "investir", annonce: true, ficheParcours: "X" }).etape, 4);
  assert.equal(E({ vue: "investir", annonce: true }), null);
  assert.equal(E({ vue: "estimer", annonce: true }), null);
  const h = G.parcoursHtml(m, {});
  assert.match(h, /<nav class="parcours" aria-label="Parcours guidé : j'ai une annonce">/);
  assert.match(h, /<li class="cur" aria-current="step"><span class="pc-n" aria-hidden="true">3<\/span> Prix et verdict<\/li>/);
  assert.match(h, /<li class="fait"><span class="pc-n" aria-hidden="true">✓<\/span> Coller l'annonce<span class="sr"> \(fait\)<\/span><\/li>/);
  assert.match(h, /<a class="btnlink pc-suite" data-pc="investir" href="#\/investir">Étape suivante : rentabilité →<\/a>/);
  assert.match(G.parcoursHtml(E({ vue: "dpe" })), /pc-masquer/);
  assert.ok(!/pc-act/.test(G.parcoursHtml(vide)));
  assert.equal(G.parcoursHtml(null), "");
  // Lien vers Investir : celui du bloc rendement, prix de l'annonce à la place de l'estimation
  assert.equal(G.parcoursLienInvestir("#/investir?insee=59350&type=A&surf=62&prix=250000", 239000), "#/investir?insee=59350&type=A&surf=62&prix=239000");
  assert.equal(G.parcoursLienInvestir("#/investir?insee=59350&prix=250000", null), "#/investir?insee=59350&prix=250000");
  assert.equal(G.parcoursLienInvestir("javascript:alert(1)", 1000), "#/investir?prix=1000");
  assert.equal(G.parcoursLienInvestir("", 0), "#/investir");
});

test("index.html : bandeau du parcours et bascule « Mode détaillé » (bouton à état, sans script inline)", () => {
  const html = lire("index.html");
  assert.match(html, /<nav id="tabs" aria-label="Sections"><\/nav>\s*<div id="parcours" hidden><\/div>\s*<\/header>/);
  assert.match(html, /<button type="button" class="sec mdet-bascule" aria-pressed="false" aria-describedby="mkModeAide">Mode détaillé<\/button>/);
  assert.match(html, /id="mkModeAide"/);
});

// Exactitude des empreintes SRI : impossible hors réseau sans copie locale des fichiers du CDN (non versionnés). Vérification en
// ligne sur demande : DPEF_VERIF_SRI=1 node --test tests/suivi-ux.test.js (téléchargement des 3 fichiers cdnjs, SHA-384 recalculée).
test("index.html : empreintes SRI exactes (en ligne, DPEF_VERIF_SRI=1)", { skip: process.env.DPEF_VERIF_SRI !== "1" && "vérification en ligne non demandée (DPEF_VERIF_SRI=1)" }, async () => {
  const html = lire("index.html");
  const tags = [...html.matchAll(/<(?:script|link)\s[^>]*(?:src|href)="(https:\/\/cdnjs[^"]+)"[^>]*integrity="(sha384-[^"]+)"/g)];
  assert.equal(tags.length, 3);
  for (const [, url, sri] of tags) {
    const res = await fetch(url, { signal: AbortSignal.timeout(15000) });
    assert.equal(res.status, 200, url);
    const h = "sha384-" + crypto.createHash("sha384").update(Buffer.from(await res.arrayBuffer())).digest("base64");
    assert.equal(h, sri, url);
  }
});
