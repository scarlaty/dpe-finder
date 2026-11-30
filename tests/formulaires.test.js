// Parties pures de la validation des formulaires : liste des erreurs selon les données saisies (js/formulaires.js, search.js,
// estimer.js, prospection.js, investir.js). L'affichage (champs, résumé, focus) est vérifié dans le navigateur.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const path = require("node:path");
const FM = require("../js/formulaires.js");
Object.assign(globalThis, { formCommuneErreur: FM.formCommuneErreur, formMontantOk: FM.formMontantOk });
const EST = require("../js/estimer.js");
const INV = require("../js/investir.js");

function loadSearch() {
  const read = f => fs.readFileSync(path.join(__dirname, "..", "js", f), "utf8");
  const search = read("search.js"), cut = search.indexOf("// Formulaire : champs");
  const ctx = vm.createContext({ URLSearchParams, Math, Number, String, Set, Array, Error, FIELDS: ["numero_dpe"], MAX: 500 });
  vm.runInContext(read("rules.js") + "\n" + search.slice(0, cut) + "\nthis.api = { srchErreurs, buildParams };", ctx);
  return ctx.api;
}
const api = loadSearch(), buildParams = api.buildParams;
const srchErreurs = (d, o) => JSON.parse(JSON.stringify(api.srchErreurs(d, o))); // sorties du contexte vm : copie dans ce royaume
const champs = l => l.map(e => e.champ);

test("formResumeTexte : une erreur = son message, sinon la liste des libellés", () => {
  assert.equal(FM.formResumeTexte([]), "");
  assert.equal(FM.formResumeTexte([{ champ: "a", message: "Saisissez a." }]), "Saisissez a.");
  assert.equal(FM.formResumeTexte([{ message: "m1", libelle: "Adresse" }, { message: "m2", libelle: "Surface" }]), "2 champs à corriger : Adresse ; Surface.");
});

test("formMontantOk : nombres lisibles uniquement", () => {
  assert.equal(FM.formMontantOk("245 000"), 245000);
  assert.equal(FM.formMontantOk("7,5"), 7.5);
  assert.equal(FM.formMontantOk("245 000 €"), 245000);
  assert.equal(FM.formMontantOk("12abc"), null);
  assert.equal(FM.formMontantOk("-5"), null);
  assert.equal(FM.formMontantOk(""), null);
});

test("formCommuneErreur : rien si commune choisie ou arrondissement en attente", () => {
  assert.equal(FM.formCommuneErreur({ texte: "Lyo", resolue: true }), "");
  assert.equal(FM.formCommuneErreur({ texte: "Lyon", enAttente: true }), "");
  assert.match(FM.formCommuneErreur({ texte: "Lyo" }), /Choisissez une commune/);
  assert.equal(FM.formCommuneErreur({ texte: "", touche: false }), "");
  assert.match(FM.formCommuneErreur({ texte: " ", touche: true }), /Indiquez une commune/);
});

test("recherche : formulaire vide → localisation manquante", () => {
  assert.deepEqual(champs(srchErreurs({})), ["f-loc"]);
  assert.deepEqual(champs(srchErreurs({ loc: " , ", numero: "", adr: "  " })), ["f-loc"]);
  assert.match(srchErreurs({})[0].message, /au moins une localisation/);
});
test("recherche : numéro, localisation ou adresse suffisent", () => {
  assert.deepEqual(srchErreurs({ numero: "2169E0622408L" }), []);
  assert.deepEqual(srchErreurs({ numero: "X", loc: "n'importe quoi 1" }, { resolu: true }), []);
  assert.deepEqual(srchErreurs({ loc: "69003" }), []);
  assert.deepEqual(srchErreurs({ loc: "Villeurbanne" }), []); // nom de commune : résolu ensuite
  assert.deepEqual(srchErreurs({ adr: "12 rue de la République, Lyon" }), []);
  assert.deepEqual(srchErreurs({ lat: "45.7", lon: "4.8", rayon: "300" }), []);
});
test("recherche : forme de la localisation contrôlée après résolution, comme buildParams", () => {
  for (const loc of ["69003, 69006", "69", "2A", "971"]) { assert.deepEqual(srchErreurs({ loc }, { resolu: true }), [], loc); assert.doesNotThrow(() => buildParams({ loc })); }
  for (const loc of ["6900", "69, 75", "Lyon", "690033"]) {
    assert.deepEqual(champs(srchErreurs({ loc }, { resolu: true })), ["f-loc"], loc);
    assert.throws(() => buildParams({ loc }), e => e.message === srchErreurs({ loc }, { resolu: true })[0].message);
  }
});

test("estimer : formulaire vide → adresse et surface", () => {
  assert.deepEqual(champs(EST.estErreurs({ adresse: "", surf: "", pieces: "", prix: "" })), ["estAdr", "estSurf"]);
});
test("estimer : un seul champ manquant", () => {
  assert.deepEqual(champs(EST.estErreurs({ adresse: "12 rue de la République", surf: "", pieces: "", prix: "" })), ["estSurf"]);
  assert.deepEqual(champs(EST.estErreurs({ adresse: "", surf: "65", pieces: "", prix: "" })), ["estAdr"]);
  assert.deepEqual(champs(EST.estErreurs({ adresse: "ab", surf: "65", pieces: "", prix: "" })), ["estAdr"]);
});
test("estimer : surface hors bornes ou illisible, pièces, prix illisible", () => {
  const ok = { adresse: "12 rue X, Lyon", surf: "65,5", pieces: "3", prix: "245 000 €" };
  assert.deepEqual(EST.estErreurs(ok), []);
  assert.deepEqual(champs(EST.estErreurs({ ...ok, surf: "8" })), ["estSurf"]);
  assert.deepEqual(champs(EST.estErreurs({ ...ok, surf: "abc" })), ["estSurf"]);
  assert.deepEqual(champs(EST.estErreurs({ ...ok, surf: "6000" })), ["estSurf"]);
  assert.deepEqual(champs(EST.estErreurs({ ...ok, pieces: "2,5" })), ["estPieces"]);
  assert.deepEqual(champs(EST.estErreurs({ ...ok, prix: "beaucoup" })), ["estPrix"]);
  assert.deepEqual(champs(EST.estErreurs({ ...ok, prix: "500" })), ["estPrix"]);
  assert.deepEqual(champs(EST.estErreurs({ adresse: "", surf: "", pieces: "99", prix: "x" })), ["estAdr", "estSurf", "estPieces", "estPrix"]);
});

test("investir : valeurs vides, commune non choisie, montants illisibles", () => {
  const base = { texte: "", resolue: false, enAttente: false, touche: false, surf: "45", prix: "", frais: "", travaux: "", charges: "", taxe: "" };
  assert.deepEqual(INV.invErreurs(base), []);
  assert.deepEqual(champs(INV.invErreurs({ ...base, surf: "" })), ["invSurf"]);
  assert.deepEqual(champs(INV.invErreurs({ ...base, surf: "0" })), ["invSurf"]);
  assert.deepEqual(champs(INV.invErreurs({ ...base, texte: "Lyo" })), ["invCom"]);
  assert.deepEqual(INV.invErreurs({ ...base, texte: "Lyon", resolue: true }), []);
  assert.deepEqual(champs(INV.invErreurs({ ...base, texte: "", touche: true })), ["invCom"]);
  assert.deepEqual(champs(INV.invErreurs({ ...base, prix: "cher", travaux: "-3", charges: "1 200", taxe: "12abc" })), ["invPrix", "invTrav", "invTaxe"]);
  assert.deepEqual(champs(INV.invErreurs({ ...base, frais: "45" })), ["invFrais"]);
  assert.deepEqual(INV.invErreurs({ ...base, frais: "7,5", prix: "245 000" }), []);
});

test("formMontantOk : unités tolérées, suffixe alphabétique résiduel refusé", () => {
  for (const s of ["45 m²", "45m2", "245 000 euros", "245000 €", "7,5 %"]) assert.notEqual(FM.formMontantOk(s), null, s);
  for (const s of ["245k", "12abc", "45 mètres"]) assert.equal(FM.formMontantOk(s), null, s);
});

// Faux DOM léger (jsdom absent) : juste ce qu'utilisent formErreurs / formEffacerErreurs.
function fauxDom() {
  const ids = new Map();
  class El {
    constructor(id, tag = "input") { this.id = id; this.tag = tag; this.attrs = {}; this.dataset = {}; this.ecouteurs = []; this.textContent = ""; this.enfants = []; this.cls = new Set();
      this.classList = { add: c => this.cls.add(c), remove: c => this.cls.delete(c) }; if (id) ids.set(id, this); }
    set className(v) { this.cls = new Set(v.split(/\s+/)); }
    setAttribute(k, v) { this.attrs[k] = String(v); }
    getAttribute(k) { return k in this.attrs ? this.attrs[k] : null; }
    removeAttribute(k) { delete this.attrs[k]; }
    closest(sel) { return String(sel).includes("form") ? racine : null; }
    addEventListener(t, f, c) { this.ecouteurs.push([t, f, c]); }
    focus() { fauxDom.focus = this.id; }
    scrollIntoView() {}
    getBoundingClientRect() { return { top: 10, bottom: 20 }; }
    insertAdjacentElement(_, m) { this.suivant = m; racine.msgs.push(m); return m; }
    remove() { ids.delete(this.id); racine.msgs = racine.msgs.filter(x => x !== this); }
  }
  const racine = new El("", "form"); racine.msgs = [];
  racine.querySelectorAll = sel => sel === ".champ-err-msg" ? [...racine.msgs] : [];
  racine.querySelector = () => null;
  globalThis.document = { createElement: () => new El(""), getElementById: id => ids.get(id) || null, querySelector: () => null };
  globalThis.window = { innerHeight: 600 };
  // createElement sans id : l'id est posé ensuite, on l'enregistre à la volée
  const creer = () => { const e = new El(""); Object.defineProperty(e, "id", { get() { return this._id; }, set(v) { this._id = v; ids.set(v, this); } }); return e; };
  globalThis.document.createElement = creer;
  return { El, racine, ids };
}
test("formErreurs / formEffacerErreurs : describedby conservé puis restauré, écouteur posé une seule fois, role du résumé restauré", () => {
  const { El, racine } = fauxDom();
  const champ = new El("c1"); champ.setAttribute("aria-describedby", "aide");
  const resume = new El("r1", "p"); resume.setAttribute("role", "status");
  FM.formErreurs(racine, [{ champ, message: "Obligatoire." }], { resume });
  assert.equal(champ.getAttribute("aria-invalid"), "true");
  assert.equal(champ.getAttribute("aria-describedby"), "aide c1-err");
  assert.equal(resume.textContent, "Obligatoire."); assert.equal(resume.getAttribute("role"), "alert"); assert.ok(resume.cls.has("form-resume"));
  assert.equal(globalThis.document.getElementById("c1-err").textContent, "Obligatoire.");
  FM.formErreurs(racine, [{ champ, message: "Encore." }], { resume }); // 2e appel : un seul message, un seul jeu d'écouteurs
  assert.equal(racine.msgs.length, 1);
  assert.equal(champ.ecouteurs.length, 2); // input + change, une fois
  assert.equal(champ.getAttribute("aria-describedby"), "aide c1-err");
  FM.formEffacerErreurs(racine);
  assert.equal(champ.getAttribute("aria-invalid"), null);
  assert.equal(champ.getAttribute("aria-describedby"), "aide");
  assert.equal(globalThis.document.getElementById("c1-err"), null);
  assert.equal(resume.textContent, ""); assert.equal(resume.getAttribute("role"), "status"); assert.ok(!resume.cls.has("form-resume"));
});
test("formErreurs : la correction d'un champ efface son erreur et met le résumé à jour", () => {
  const { El, racine } = fauxDom();
  const a = new El("a"), b = new El("b"), resume = new El("r", "p");
  FM.formErreurs(racine, [{ champ: a, message: "ma", libelle: "A" }, { champ: b, message: "mb", libelle: "B" }], { resume });
  assert.equal(resume.textContent, "2 champs à corriger : A ; B.");
  a.ecouteurs.find(e => e[0] === "input")[1]();
  assert.equal(a.getAttribute("aria-invalid"), null); assert.equal(resume.textContent, "mb");
  b.ecouteurs.find(e => e[0] === "change")[1]();
  assert.equal(resume.textContent, ""); assert.equal(resume.getAttribute("role"), null);
});
