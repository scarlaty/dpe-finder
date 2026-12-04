// Panneau de l'annonce et service worker lent ou figé (Windows 11 : mode « efficacité », EcoQoS, gels de 8 à 11 s) : préférences
// lues dans le stockage sans message, annonce rendue avant la réponse à « vu », état « lent » au-delà de 3 s, réponse tardive prise
// en compte, « vu » envoyé une seule fois. Scripts de contenu du manifeste exécutés dans un contexte vm (DOM minimal, minuteries
// simulées, messages en attente résolus par le test) ; lecture de la page (extLire) et rendu du panneau (ExtPanneau.rendre) remplacés.
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const EXT = path.join(__dirname, "..", "extension");
const manifest = JSON.parse(fs.readFileSync(path.join(EXT, "manifest.json"), "utf8"));
const URL_LBC = "https://www.leboncoin.fr/ad/ventes_immobilieres/3000000001";
const ANNONCE = { site: "lbc", id: "3000000001", source: "json", prix: 249900, surface: 58, type: "appartement", dpe: "D", cp: "37210", ville: "Vouvray", confiance: "bonne", sources: {} };
const vider = () => new Promise(r => setImmediate(r)); // microtâches du contexte vm (file commune) et réponses déjà résolues

function contenu({ prefs, stockageMuet = false } = {}) {
  const messages = [], lecturesStockage = [], rendus = [], ecoutes = [];
  let maintenant = 0;
  const minuteries = [];
  const setTimeout = (f, ms = 0) => { const m = { f, t: maintenant + ms, actif: true }; minuteries.push(m); return m; };
  const clearTimeout = m => { if (m) m.actif = false; };
  const avancer = ms => {
    const fin = maintenant + ms;
    for (;;) {
      const m = minuteries.filter(x => x.actif && x.t <= fin).sort((a, b) => a.t - b.t)[0];
      if (!m) break;
      m.actif = false; maintenant = m.t; m.f();
    }
    maintenant = fin;
  };
  const location = { href: URL_LBC };
  const document = { readyState: "interactive", title: "", addEventListener() {}, removeEventListener() {},
    querySelector: () => null, querySelectorAll: () => [], getElementById: () => null, getElementsByTagName: () => [] };
  const chrome = {
    runtime: {
      // Réponse laissée en attente : le test la donne (repondre), comme un service worker figé puis réveillé
      sendMessage: msg => new Promise(res => messages.push({ msg: JSON.parse(JSON.stringify(msg)), repondre: res })),
      onMessage: { addListener: f => ecoutes.push(f) },
    },
    storage: { local: { get: k => { lecturesStockage.push(k); return stockageMuet ? new Promise(() => {}) : Promise.resolve(prefs === undefined ? {} : { prefs }); } } },
  };
  const ctx = vm.createContext({ URL, URLSearchParams, Intl, console, Date, Math, JSON, document, location, chrome, setTimeout, clearTimeout,
    setInterval: () => 0, window: { addEventListener() {} }, performance: { getEntriesByType: () => [] } });
  const js = manifest.content_scripts[0].js;
  for (const f of js.filter(f => f !== "content/detect.js")) vm.runInContext(fs.readFileSync(path.join(EXT, f), "utf8"), ctx, { filename: f });
  ctx.extLire = () => ({ annonce: { ...ANNONCE }, degrade: null });
  ctx.__rendu = (vue, replie) => rendus.push({ replie, vue: JSON.parse(JSON.stringify(vue)) });
  vm.runInContext("ExtPanneau.rendre = function (vue) { this.hote = { isConnected: true }; __rendu(vue, this.replie); }; ExtPanneau.retirer = function () { this.hote = null; };", ctx);
  vm.runInContext(fs.readFileSync(path.join(EXT, "content/detect.js"), "utf8"), ctx, { filename: "content/detect.js" }); // départ immédiat (interactive)
  const envoyes = t => messages.filter(m => m.msg.t === t);
  // Navigation interne : message « url » du service worker (tabs.onUpdated), puis anti-rebond de 400 ms
  const naviguer = async href => { location.href = href; for (const f of ecoutes) f({ t: "url" }); avancer(400); await vider(); };
  // Actions du panneau (boutons), relevées à chaque rendu
  const actions = () => vm.runInContext("ExtPanneau.__actions", ctx);
  vm.runInContext("{ const r = ExtPanneau.rendre; ExtPanneau.rendre = function (vue, a) { this.__actions = a; return r.call(this, vue, a); }; }", ctx);
  return { ctx, messages, envoyes, lecturesStockage, rendus, avancer, location, naviguer, actions };
}

test("panneau : préférence « replié » lue dans le stockage, sans message au service worker", async () => {
  const c = contenu({ prefs: { replie: true, investir: false } });
  await vider();
  assert.ok(c.lecturesStockage.filter(k => k === "prefs").length >= 2, "stockage lu (panneau, section Investir)");
  assert.deepEqual(c.envoyes("prefs"), []); // aucune lecture de préférence par message
  assert.ok(c.rendus.length >= 2 && c.rendus.every(r => r.replie === true), JSON.stringify(c.rendus.map(r => r.replie)));
  // Valeurs par défaut identiques à bg.js (message « prefs ») : sans préférence enregistrée, panneau déplié
  const d = contenu();
  await vider();
  assert.ok(d.rendus.length && d.rendus.every(r => r.replie === false));
  assert.deepEqual(d.envoyes("prefs"), []);
});

test("panneau : stockage muet → préférences par défaut après 1 s au plus, annonce quand même affichée", async () => {
  const c = contenu({ stockageMuet: true });
  await vider();
  assert.equal(c.rendus.length, 0);
  c.avancer(1000); await vider();
  assert.ok(c.rendus.some(r => r.vue.annonce && r.vue.annonce.prix === 249900) && c.rendus.every(r => r.replie === false));
});

test("panneau : annonce rendue avant la réponse à « vu », historique « en attente »", async () => {
  const c = contenu();
  await vider();
  assert.equal(c.envoyes("vu").length, 1);
  const r = c.rendus.find(x => x.vue.annonce);
  assert.ok(r, "annonce rendue sans réponse du service worker");
  assert.equal(r.vue.annonce.prix, 249900); assert.equal(r.vue.annonce.surface, 58);
  assert.deepEqual(r.vue.histo, { attente: true });
  assert.equal(r.vue.marche, undefined);
  assert.deepEqual(c.envoyes("marche"), []); // « marche » attend la clé de l'entrée enregistrée (réponse à « vu »)
  // Ordre des rendus : « Lecture de l'annonce… » puis l'annonce
  assert.equal(c.rendus[0].vue.annonce, null);
});

test("panneau : réponse à « vu » après 3 s → état « lent », puis réponse tardive prise en compte, « vu » envoyé une seule fois", async () => {
  const c = contenu();
  await vider();
  c.avancer(2999); await vider();
  assert.ok(!c.rendus.some(x => x.vue.histo && x.vue.histo.lent));
  c.avancer(1); await vider();
  const lent = c.rendus[c.rendus.length - 1];
  assert.deepEqual(lent.vue.histo, { attente: true, lent: true });
  assert.equal(lent.vue.annonce.prix, 249900); // l'annonce reste affichée
  c.avancer(8000); await vider(); // service worker figé 11 s en tout
  assert.equal(c.envoyes("vu").length, 1); // jamais renvoyé (pas de double enregistrement de la vue)
  const entree = { cle: "lbc:3000000001", prix: [{ j: "2026-12-04", p: 249900 }], prem: "2026-12-04", der: "2026-12-04" };
  c.envoyes("vu")[0].repondre({ entree, resume: { baisse: 0 }, rapproche: { fortes: [], faibles: [] }, dvfActif: false });
  await vider();
  const apres = c.rendus[c.rendus.length - 1];
  assert.equal(apres.vue.histo.entree.cle, "lbc:3000000001");
  assert.equal(c.envoyes("vu").length, 1);
  const m = c.envoyes("marche");
  assert.equal(m.length, 1); assert.equal(m[0].msg.cle, "lbc:3000000001");
  // « marche » lent à son tour : état « lent » de la comparaison, puis réponse tardive affichée
  c.avancer(3000); await vider();
  assert.deepEqual(c.rendus[c.rendus.length - 1].vue.marche, { attente: true, lent: true });
  m[0].repondre({ erreur: "reseau", message: "Données de la commune indisponibles (réseau)." });
  await vider();
  assert.equal(c.rendus[c.rendus.length - 1].vue.marche.erreur, "reseau");
  assert.equal(c.envoyes("marche").length, 1);
});

test("panneau : réponse à « vu » rapide → pas d'état « lent » (minuterie annulée)", async () => {
  const c = contenu();
  await vider();
  c.envoyes("vu")[0].repondre({ entree: { cle: "lbc:3000000001", prix: [] }, resume: {}, rapproche: { fortes: [], faibles: [] } });
  await vider();
  c.avancer(10000); await vider();
  assert.ok(!c.rendus.some(x => (x.vue.histo && x.vue.histo.lent)), "aucun rendu « lent » après la réponse");
  assert.ok(c.rendus.some(x => x.vue.marche && x.vue.marche.lent), "seule « marche », restée sans réponse, passe à « lent »");
});

test("panneau : réponse tardive à « vu » après navigation vers une autre annonce → ignorée", async () => {
  const c = contenu();
  await vider();
  c.location.href = "https://www.leboncoin.fr/ad/ventes_immobilieres/3000000002";
  c.avancer(3000); await vider();
  const n = c.rendus.length;
  assert.ok(!c.rendus.some(x => x.vue.histo && x.vue.histo.lent), "pas d'état « lent » pour une annonce quittée");
  c.envoyes("vu")[0].repondre({ entree: { cle: "lbc:3000000001", prix: [] }, resume: {}, rapproche: { fortes: [], faibles: [] } });
  await vider();
  assert.equal(c.rendus.length, n); assert.deepEqual(c.envoyes("marche"), []);
});

test("panneau masqué (×) pendant l'attente de « vu » : il ne réapparaît pas à la réponse", async () => {
  const c = contenu();
  await vider();
  // Actions du panneau (bouton ×) relevées au rendu suivant
  let actions = null;
  c.ctx.__actions = a => { actions = a; };
  vm.runInContext("ExtPanneau.rendre = function (vue, a) { this.hote = { isConnected: true }; __actions(a); __rendu(vue, this.replie); };", c.ctx);
  c.avancer(3000); await vider(); // rendu « lent » : actions capturées
  assert.ok(actions);
  actions.fermer();
  const n = c.rendus.length;
  c.envoyes("vu")[0].repondre({ entree: { cle: "lbc:3000000001", prix: [] }, resume: {}, rapproche: { fortes: [], faibles: [] } });
  await vider();
  assert.equal(c.rendus.length, n);
});

test("panneau masqué (×) pendant la lecture, lecture échouée : « Annonce non lue » ne le fait pas réapparaître", async () => {
  const c = contenu({ stockageMuet: true });
  c.ctx.extLire = () => null; // lecture impossible
  await vider();
  c.avancer(1000); await vider(); // préférences par défaut : « Lecture de l'annonce… » rendu, puis lectures successives (ETAPES)
  assert.equal(c.rendus.length, 1);
  c.actions().fermer();
  c.avancer(20000); await vider();
  assert.equal(c.rendus.length, 1);
});

test("panneau : « vu » lent → historique ET commune signalés « lents » ; « vu » reçu → commune de nouveau en simple attente", async () => {
  const c = contenu();
  await vider();
  c.avancer(3000); await vider();
  const lent = c.rendus[c.rendus.length - 1].vue;
  assert.deepEqual(lent.histo, { attente: true, lent: true }); assert.deepEqual(lent.marche, { attente: true, lent: true });
  c.envoyes("vu")[0].repondre({ entree: { cle: "lbc:3000000001", prix: [] }, resume: {}, rapproche: { fortes: [], faibles: [] } });
  await vider();
  assert.equal(c.rendus[c.rendus.length - 1].vue.marche, undefined);
  c.avancer(3000); await vider();
  assert.deepEqual(c.rendus[c.rendus.length - 1].vue.marche, { attente: true, lent: true });
});

test("panneau : repli choisi sur la page gardé à l'annonce suivante tant que le service worker ne l'a pas enregistré", async () => {
  const c = contenu({ prefs: { replie: false } });
  await vider();
  vm.runInContext("ExtPanneau.replie = true", c.ctx); c.actions().replier(true); // bouton ▾ (panel.js : bascule, puis action)
  const pref = c.envoyes("prefs");
  assert.equal(pref.length, 1); assert.deepEqual(pref[0].msg, { t: "prefs", set: { replie: true } });
  // Stockage encore à « déplié » (service worker figé) : l'annonce suivante reste repliée
  await c.naviguer("https://www.leboncoin.fr/ad/ventes_immobilieres/3000000002");
  const r2 = c.rendus.filter(r => r.vue.annonce === null);
  assert.equal(r2.length, 2); assert.equal(r2[1].replie, true);
  // Réponse en erreur (écriture échouée) : le choix local est gardé
  pref[0].repondre({ erreur: "quota" });
  await c.naviguer("https://www.leboncoin.fr/ad/ventes_immobilieres/3000000003");
  assert.equal(c.rendus.filter(r => r.vue.annonce === null)[2].replie, true);
  // Nouvelle préférence enregistrée (réponse conforme) : le stockage fait foi de nouveau
  vm.runInContext("ExtPanneau.replie = false", c.ctx); c.actions().replier(false);
  c.envoyes("prefs")[1].repondre({ replie: false, badges: true, investir: false });
  await vider();
  await c.naviguer("https://www.leboncoin.fr/ad/ventes_immobilieres/3000000004");
  assert.equal(c.rendus.filter(r => r.vue.annonce === null)[3].replie, false);
});
