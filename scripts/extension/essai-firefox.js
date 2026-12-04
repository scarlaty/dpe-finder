#!/usr/bin/env node
// Essai réel de l'extension dans Firefox (WebDriver BiDi natif de Firefox, sans Playwright ni geckodriver : Node 22 ou plus, WebSocket
// global), sans visiter les portails : les adresses www.leboncoin.fr, www.seloger.com et www.pap.fr sont interceptées
// (network.addIntercept) et servies par les fixtures de tests/fixtures/extension/ (aucune requête ne part vers les portails).
// geo.api.gouv.fr et scarlaty.github.io (données publiques) sont interrogés réellement par la page de fond ; l'API de l'ADEME est
// simulée dans la copie de l'extension (comme scripts/extension/essai-navigateur.js, essai Chromium plus complet).
//   [FIREFOX=<chemin de firefox.exe>] node scripts/extension/essai-firefox.js [--visible]
// Copie de l'extension : manifeste Firefox de pack.js (background.scripts), plus, dans la copie seulement (rien dans l'extension
// livrée) : autorisations facultatives accordées d'avance, script d'essai en tête de la page de fond (ADEME simulée, erreurs
// relevées dans storage.session, ouverture de la page d'essai), script de contenu d'essai en tête des scripts de contenu (lecture du
// Shadow DOM fermé par Element.openOrClosedShadowRoot, propre aux scripts de contenu de Firefox ; erreurs relevées), script d'essai en
// tête du menu (essai/pages.js : erreurs relevées, réponses de permissions.contains comptées) et page vide essai/page.html (stockage
// et autorisations lus depuis une page de l'extension). Les pages moz-extension:// exigent MOZ_REMOTE_ALLOW_SYSTEM_ACCESS=1 (positionné
// pour le Firefox lancé) et ne sont pas navigables par BiDi : ouvertes par l'extension (tabs.create).
// Vérifie : page de fond chargée, hôtes obligatoires accordés à l'installation, panneau (Leboncoin, SeLoger, PAP) et données lues,
// historique (visite précédente reconnue, baisse de prix), DPE probables (ADEME simulée), badges des pages de résultats (Leboncoin,
// SeLoger), menu (annonces listées, aucune demande d'accès), console sans erreur. Puis 2e lancement : paquet zip de la copie d'essai
// avec les autorisations du manifeste réel (aucune autorisation facultative ajoutée), installé comme module temporaire : hôtes
// obligatoires accordés, facultatifs non accordés, panneau affiché, page de fond suspendue (délai d'inactivité ramené à 3 s) puis
// relancée par une annonce, accès à Leboncoin retiré → « Accorder l'accès » dans le menu, plus de script de contenu sur Leboncoin.
// Processus : Firefox lancé avec un profil temporaire, fermé (browser.close) puis, au besoin, arrêté de force (processus dont la ligne
// de commande contient ce profil) ; profil et copie supprimés, même en cas d'échec ou d'interruption (Ctrl+C, SIGTERM, SIGHUP).
"use strict";
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const net = require("node:net");
const { spawn, spawnSync } = require("node:child_process");
const { manifestePour, zip, lister } = require("./pack.js");

const RACINE = path.join(__dirname, "..", "..");
const FX = path.join(RACINE, "tests", "fixtures", "extension");
const FIREFOX = process.env.FIREFOX || (process.platform === "win32" ? "C:/Program Files/Mozilla Firefox/firefox.exe" : "firefox");
const visible = process.argv.includes("--visible");
const ID_EXT = "dpe-finder@scarlaty.github.io";
const UUID = "7c0f3c55-5b1e-4a52-9d55-0e55a1d0e5f1"; // UUID interne fixé (préférence extensions.webextensions.uuids) : moz-extension://<UUID>/
const BASE_EXT = `moz-extension://${UUID}/`;

const ok = [], ko = [];
const verifier = (cond, quoi, detail = "") => { (cond ? ok : ko).push(quoi); console.log(`${cond ? "OK " : "KO "} ${quoi}${cond || !detail ? "" : ` — ${detail}`}`); };
const pause = ms => new Promise(r => setTimeout(r, ms));
const ATTENTE = 30000; // plafond d'attente (rendu dès que la condition est remplie) : panneau, badges, onglet

// ---------------------------------------------------------------------------------------------------------------------------------
// Copie de l'extension (essai seulement)

// Script d'essai ajouté en tête de la page de fond : API de l'ADEME simulée (fixture), erreurs relevées. Journal dans storage.session :
// la page de fond de Firefox (MV3, non persistante) est suspendue après 30 s d'inactivité, ce qui viderait des variables globales.
const BG_ESSAI = fx => `// ESSAI (scripts/extension/essai-firefox.js) : copie d'essai seulement
(() => {
  const api = globalThis.browser;
  let file = Promise.resolve();
  const noter = (cle, v) => { file = file.then(async () => { const o = (await api.storage.session.get(cle))[cle] || []; o.push(v); await api.storage.session.set({ [cle]: o }); }).catch(() => {}); };
  const err = console.error.bind(console);
  console.error = (...a) => { noter("essaiErreurs", a.map(x => (x && x.stack) || String(x)).join(" ")); err(...a); };
  addEventListener("error", e => noter("essaiErreurs", "erreur : " + e.message + " (" + e.filename + ":" + e.lineno + ")"));
  addEventListener("unhandledrejection", e => noter("essaiErreurs", "promesse rejetée : " + ((e.reason && e.reason.stack) || e.reason)));
  noter("essaiDemarrages", Date.now());
  // WebDriver BiDi refuse de naviguer vers une page moz-extension:// : la page d'essai est ouverte par l'extension elle-même
  api.runtime.onInstalled.addListener(() => { api.tabs.create({ url: api.runtime.getURL("essai/page.html") }); });
  const vrai = globalThis.fetch.bind(globalThis), FX = ${JSON.stringify(fx)};
  globalThis.fetch = async (u, o) => {
    const s = String(u);
    if (s.startsWith("https://data.ademe.fr/")) {
      noter("essaiAdeme", { url: s, headers: o && o.headers !== undefined ? JSON.stringify(o.headers) : null, method: (o && o.method) || "GET",
        credentials: o && o.credentials, referrerPolicy: o && o.referrerPolicy });
      return new Response(JSON.stringify(FX), { status: 200, headers: { "content-type": "application/json" } });
    }
    return vrai(u, o);
  };
})();
`;
// Script d'essai ajouté en tête du menu (popup/popup.html) de la copie : erreurs relevées dans storage.session (WebDriver BiDi n'émet
// pas log.entryAdded pour les pages de l'extension).
const PAGES_ESSAI = `// ESSAI (scripts/extension/essai-firefox.js) : copie d'essai seulement
(() => {
  const api = globalThis.browser;
  let file = Promise.resolve();
  const noter = v => { file = file.then(async () => { const o = (await api.storage.session.get("essaiErreursPages")).essaiErreursPages || []; o.push(location.pathname + " : " + v); await api.storage.session.set({ essaiErreursPages: o }); }).catch(() => {}); };
  const err = console.error.bind(console);
  console.error = (...a) => { noter(a.map(x => (x && x.stack) || String(x)).join(" ")); err(...a); };
  addEventListener("error", e => noter("erreur : " + e.message + " (" + e.filename + ":" + e.lineno + ")"));
  addEventListener("unhandledrejection", e => noter("promesse rejetée : " + ((e.reason && e.reason.stack) || e.reason)));
  // Réponses de permissions.contains comptées (window.__essaiContains), une fois traitées par le menu (« Accorder l'accès »)
  globalThis.__essaiContains = 0;
  const contient = api.permissions.contains.bind(api.permissions);
  api.permissions.contains = (...a) => contient(...a).finally(() => setTimeout(() => { globalThis.__essaiContains++; }, 0));
})();
`;
// Script de contenu d'essai (en tête) : sur l'événement « dpef-essai » envoyé par la page (BiDi), lit le panneau et les badges (Shadow
// DOM fermé : openOrClosedShadowRoot, propre aux scripts de contenu de Firefox) ou clique un bouton du panneau ; réponse dans
// window.__dpefEssai de la page (wrappedJSObject, chaîne JSON). Erreurs (console.error) relevées.
const CS_ESSAI = `// ESSAI (scripts/extension/essai-firefox.js) : copie d'essai seulement
(() => {
  const erreurs = [];
  const err = console.error.bind(console);
  console.error = (...a) => { erreurs.push(a.map(x => (x && x.stack) || String(x)).join(" ")); err(...a); };
  const attr = (n, k) => (n && n.getAttribute ? n.getAttribute(k) : null);
  function panneau() {
    const h = document.querySelector("dpe-finder-panneau");
    if (!h) return null;
    const r = h.openOrClosedShadowRoot;
    if (!r) return { mode: "illisible", texte: "", boutons: [], balises: [] };
    const textes = [], boutons = [], balises = new Set();
    const p = n => {
      if (n.nodeType === 3 && (!n.parentNode || n.parentNode.nodeName !== "STYLE")) textes.push(n.nodeValue);
      if (n.nodeType === 1) { balises.add(n.nodeName); if (n.nodeName === "BUTTON" || n.nodeName === "SUMMARY") boutons.push(n.textContent); }
      for (const c of n.childNodes) p(c);
    };
    p(r);
    return { mode: h.shadowRoot === null ? "closed" : "open", texte: textes.join(" ").replace(/\\s+/g, " "), boutons, balises: [...balises] };
  }
  function badges() {
    return [...document.querySelectorAll("dpe-finder-badges")].map(h => {
      const parent = h.parentElement, r = h.openOrClosedShadowRoot, textes = [], balises = new Set();
      const p = n => { if (n.nodeType === 3) textes.push(n.nodeValue); if (n.nodeType === 1) { balises.add(n.nodeName); if (attr(n, "title")) textes.push(" [" + attr(n, "title") + "] "); } for (const c of n.childNodes) p(c); };
      if (r) p(r);
      const lien = parent && parent.querySelector("a[href]");
      return { href: lien ? lien.getAttribute("href") : null, idCarte: attr(parent, "id"), texte: textes.join("").replace(/\\s+/g, " "),
        balises: [...balises], mode: r ? (h.shadowRoot === null ? "closed" : "open") : "illisible" };
    });
  }
  document.addEventListener("dpef-essai", ev => {
    let rep;
    try {
      const q = JSON.parse(String(ev.detail));
      if (q.t === "lire") rep = { panneau: panneau(), badges: badges(), erreurs, xss: window.wrappedJSObject.__xss !== undefined };
      else if (q.t === "cliquer") {
        const h = document.querySelector("dpe-finder-panneau"), r = h && h.openOrClosedShadowRoot;
        const b = r && [...r.querySelectorAll("button")].find(x => x.textContent === q.texte);
        if (b) b.click();
        rep = { clique: !!b };
      }
    } catch (e) { rep = { erreur: String(e) }; }
    window.wrappedJSObject.__dpefEssai = JSON.stringify(rep);
  });
})();
`;

// accorder : autorisations facultatives passées dans host_permissions (Firefox automatisé ne permet pas de valider la boîte de
// dialogue de permissions.request ; le code les vérifie de la même façon, permissions.contains).
function copieFirefox({ accorder = true } = {}) {
  arreterSiInterrompu();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dpef-ff-ext-"));
  fs.cpSync(path.join(RACINE, "extension"), dir, { recursive: true });
  const m = manifestePour("firefox", JSON.parse(fs.readFileSync(path.join(dir, "manifest.json"), "utf8")));
  if (accorder) { m.host_permissions = [...m.host_permissions, ...m.optional_host_permissions]; delete m.optional_host_permissions; }
  fs.mkdirSync(path.join(dir, "essai"));
  fs.writeFileSync(path.join(dir, "essai", "bg.js"), BG_ESSAI(JSON.parse(fs.readFileSync(path.join(FX, "ademe-dpe.json"), "utf8"))));
  fs.writeFileSync(path.join(dir, "essai", "cs.js"), CS_ESSAI);
  fs.writeFileSync(path.join(dir, "essai", "page.html"), '<!doctype html><meta charset="utf-8"><title>Essai</title>');
  fs.writeFileSync(path.join(dir, "essai", "pages.js"), PAGES_ESSAI);
  const pop = path.join(dir, "popup", "popup.html"), h = fs.readFileSync(pop, "utf8");
  if (!h.includes('<script src="../core/annonce.js">')) throw new Error("popup.html : premier script introuvable (copie d'essai)");
  fs.writeFileSync(pop, h.replace('<script src="../core/annonce.js">', '<script src="../essai/pages.js"></script>\n<script src="../core/annonce.js">'));
  m.background.scripts = ["essai/bg.js", ...m.background.scripts];
  m.content_scripts[0].js = ["essai/cs.js", ...m.content_scripts[0].js];
  fs.writeFileSync(path.join(dir, "manifest.json"), JSON.stringify(m, null, 2));
  return dir;
}

// Pages servies à la place des portails. Variante « hostile » : ville piégée (balise et gestionnaire d'événement).
const page = (fichier, modif) => { const h = fs.readFileSync(path.join(FX, fichier), "utf8"); return modif ? modif(h) : h; };
const HOSTILE = "<img src=x onerror=window.__xss=1>Paris";
const PAGES = {
  "/ad/ventes_immobilieres/3000000001": () => page("lbc-annonce.html"),
  "/annonce/achat/ile-de-france/paris/paris-15eme-75015/26TESTNOUV02": () => page("sl-annonce-nouveau.html",
    h => h.replace('\\"city\\":\\"Paris 15ème arrondissement\\"', `\\"city\\":\\"${HOSTILE}\\"`)),
  "/annonces/achat/appartement/saint-denis-974/270000001.htm": () => page("sl-annonce-ancien.html"),
  "/recherche": () => page("lbc-recherche.html"),
  "/recherche/achat/immobilier/ile-de-france/paris-75015/ad08fr00001": () => page("sl-recherche.html"),
  "/annonces/appartement-montreuil-93100-r400000001": () => page("pap-annonce.html"),
};

// ---------------------------------------------------------------------------------------------------------------------------------
// Firefox et WebDriver BiDi

const PREFS = {
  "app.update.auto": false, "app.update.enabled": false, "app.update.checkInstallTime": false, "browser.shell.checkDefaultBrowser": false,
  "browser.aboutwelcome.enabled": false, "browser.startup.homepage_override.mstone": "ignore", "browser.startup.page": 0,
  "startup.homepage_welcome_url": "about:blank", "browser.newtabpage.enabled": false, "browser.tabs.warnOnClose": false,
  "datareporting.policy.dataSubmissionEnabled": false, "datareporting.healthreport.uploadEnabled": false, "toolkit.telemetry.enabled": false,
  "toolkit.telemetry.unified": false, "browser.ping-centre.telemetry": false, "app.normandy.enabled": false, "browser.discovery.enabled": false,
  "extensions.update.enabled": false, "extensions.getAddons.cache.enabled": false, "browser.safebrowsing.malware.enabled": false,
  "browser.safebrowsing.phishing.enabled": false, "browser.safebrowsing.downloads.enabled": false, "network.captive-portal-service.enabled": false,
  "network.connectivity-service.enabled": false, "browser.region.update.enabled": false, "browser.search.update": false,
  "extensions.webextensions.uuids": JSON.stringify({ [ID_EXT]: UUID }),
};
const portLibre = () => new Promise((r, j) => { const s = net.createServer(); s.listen(0, "127.0.0.1", () => { const { port } = s.address(); s.close(() => r(port)); }); s.on("error", j); });
const supprimer = d => { try { fs.rmSync(d, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 }); } catch (e) { console.log(`    (suppression de ${d} : ${e.message})`); } };

// Processus Firefox dont la ligne de commande contient le profil temporaire (ceux de l'essai seulement, jamais ceux de l'utilisateur).
function processusDuProfil(profil) {
  if (!profil) return [];
  const marque = path.basename(profil);
  if (process.platform === "win32") {
    // Marque passée par l'environnement (pas d'interpolation dans la commande)
    const r = spawnSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command",
      "Get-CimInstance Win32_Process -Filter \"Name='firefox.exe'\" | Where-Object { $_.CommandLine -and $_.CommandLine.Contains($env:DPEF_MARQUE) } | ForEach-Object { $_.ProcessId }"],
      { encoding: "utf8", env: { ...process.env, DPEF_MARQUE: marque } });
    return (r.stdout || "").split(/\s+/).filter(Boolean).map(Number);
  }
  const r = spawnSync("pgrep", ["-f", marque], { encoding: "utf8" });
  return (r.stdout || "").split(/\s+/).filter(Boolean).map(Number);
}
function tuer(pids) { for (const pid of pids) { try { process.kill(pid, "SIGKILL"); } catch { /* déjà arrêté */ } } }

class Firefox {
  // suivi.f est renseigné avant le lancement : Firefox fermé par nettoyer() même si le lancement échoue ensuite.
  // extension : { type: "path", path } (dossier) ou { type: "archivePath", path } (paquet zip) ; prefs : préférences ajoutées.
  static async lancer(suivi, extension, prefs = {}) {
    arreterSiInterrompu();
    const f = suivi.f = new Firefox();
    f.profil = fs.mkdtempSync(path.join(os.tmpdir(), "dpef-ff-profil-"));
    fs.writeFileSync(path.join(f.profil, "user.js"), Object.entries({ ...PREFS, ...prefs }).map(([k, v]) => `user_pref(${JSON.stringify(k)}, ${JSON.stringify(v)});`).join("\n") + "\n");
    const port = await portLibre();
    arreterSiInterrompu(); // Ctrl+C pendant l'attente : pas de lancement
    f.sortie = "";
    // -wait-for-browser : sous Windows, le processus lancé (« launcher ») attend la fin du navigateur au lieu de rendre la main
    f.proc = spawn(FIREFOX, [...(visible ? [] : ["-headless"]), "-no-remote", "-wait-for-browser", "-profile", f.profil, `--remote-debugging-port=${port}`, "about:blank"],
      { stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, MOZ_CRASHREPORTER_DISABLE: "1", MOZ_REMOTE_ALLOW_SYSTEM_ACCESS: "1" } });
    f.proc.stdout.on("data", d => { f.sortie += d; }); f.proc.stderr.on("data", d => { f.sortie += d; });
    let echec = null;
    f.proc.on("error", e => { echec = `lancement impossible (${FIREFOX}) : ${e.message}`; });
    f.proc.on("exit", c => { echec = echec || `Firefox arrêté au démarrage (code ${c})`; });
    const t0 = Date.now();
    while (!/WebDriver BiDi listening/.test(f.sortie)) {
      if (echec) throw new Error(`${echec} ${f.sortie.slice(-500)}`);
      if (Date.now() - t0 > 30000) throw new Error(`Firefox ne répond pas (BiDi) : ${f.sortie.slice(-500)}`);
      await pause(200);
      arreterSiInterrompu();
    }
    f.ws = new WebSocket(`ws://127.0.0.1:${port}/session`);
    await new Promise((r, j) => { f.ws.onopen = r; f.ws.onerror = () => j(new Error("connexion BiDi impossible")); });
    f.n = 0; f.attente = new Map(); f.ecouteurs = [];
    f.ws.onmessage = m => {
      const d = JSON.parse(m.data);
      if (d.id !== undefined && f.attente.has(d.id)) { const { r, j } = f.attente.get(d.id); f.attente.delete(d.id); d.type === "error" ? j(new Error(`${d.error} : ${d.message}`)) : r(d.result); }
      else if (d.type === "event") for (const e of f.ecouteurs) { try { e(d.method, d.params); } catch (x) { console.log(`    (écouteur : ${x.message})`); } }
    };
    f.ws.onclose = () => { for (const { j } of f.attente.values()) j(new Error("connexion BiDi fermée")); f.attente.clear(); };
    const s = await f.envoyer("session.new", { capabilities: { alwaysMatch: { acceptInsecureCerts: false } } });
    f.version = s.capabilities.browserVersion;
    await f.envoyer("webExtension.install", { extensionData: extension });
    return f;
  }
  envoyer(method, params = {}, ms = 60000) {
    return new Promise((r, j) => {
      const id = ++this.n;
      const t = setTimeout(() => { if (this.attente.delete(id)) j(new Error(`${method} : pas de réponse en ${ms} ms`)); }, ms);
      this.attente.set(id, { r: v => { clearTimeout(t); r(v); }, j: e => { clearTimeout(t); j(e); } });
      try { this.ws.send(JSON.stringify({ id, method, params })); } catch (e) { this.attente.delete(id); clearTimeout(t); j(e); }
    });
  }
  // Expression évaluée dans le contexte (page ou page de l'extension) : résultat sérialisé en JSON (chaîne) puis relu.
  async evaluer(ctx, fn, ...args) {
    const r = await this.envoyer("script.evaluate", { target: { context: ctx }, awaitPromise: true,
      expression: `(async () => JSON.stringify(await (${fn})(...${JSON.stringify(args)})))()` });
    if (r.type === "exception") throw new Error(`évaluation : ${r.exceptionDetails.text}`);
    return r.result.value === undefined ? undefined : JSON.parse(r.result.value);
  }
  async onglet(url) {
    const { context } = await this.envoyer("browsingContext.create", { type: "tab" });
    if (url) await this.aller(context, url);
    return context;
  }
  aller(ctx, url) { return this.envoyer("browsingContext.navigate", { context: ctx, url, wait: "complete" }); }
  async fermer() {
    if (!this.profil) return; // lancement interrompu avant la création du profil
    try { if (this.ws && this.ws.readyState === 1) await this.envoyer("browser.close", {}, 10000); } catch { /* déjà fermé */ }
    try { this.ws && this.ws.close(); } catch { /* idem */ }
    // Fin du processus lancé (-wait-for-browser : celle du navigateur sous Windows), puis processus restants du profil
    if (this.proc && this.proc.exitCode === null && this.proc.signalCode === null) await Promise.race([new Promise(r => this.proc.once("exit", r)), pause(10000)]);
    const t0 = Date.now();
    while (Date.now() - t0 < 5000 && processusDuProfil(this.profil).length) await pause(300);
    const restants = processusDuProfil(this.profil);
    if (restants.length) { console.log(`    (${restants.length} processus Firefox de l'essai arrêtés de force)`); tuer(restants); await pause(1000); }
    try { this.proc.kill(); } catch { /* déjà arrêté */ }
    supprimer(this.profil);
  }
}

// Lecture du panneau et des badges par le script de contenu d'essai (événement « dpef-essai »).
const essaiCS = (f, ctx, q) => f.evaluer(ctx, q => {
  delete window.__dpefEssai;
  document.dispatchEvent(new CustomEvent("dpef-essai", { detail: JSON.stringify(q) }));
  const v = window.__dpefEssai; delete window.__dpefEssai;
  return v ? JSON.parse(v) : null;
}, q);
async function attendre(f, ctx, cond, ms = ATTENTE) {
  const t0 = Date.now();
  let r = null;
  while (Date.now() - t0 < ms) {
    r = await essaiCS(f, ctx, { t: "lire" }).catch(() => null);
    if (r && cond(r)) return r;
    await pause(300);
  }
  return r;
}
const pan = r => (r && r.panneau) || null;
const histoFini = p => /Historique \(vu sur cet ordinateur\)/.test(p.texte) && !/Chargement de l'historique/.test(p.texte);
const marcheFini = p => /Prix au m² et ventes DVF/.test(p.texte) && !/Chargement des ventes/.test(p.texte);
const pourId = (badges, id) => badges.filter(b => b.href && b.href.includes(id));

// Interception des portails : pages de fixtures pour les documents, 404 pour le reste ; aucune requête ne part.
async function intercepterPortails(f, requetes) {
  await f.envoyer("session.subscribe", { events: ["network.beforeRequestSent", "log.entryAdded"] });
  await f.envoyer("network.addIntercept", { phases: ["beforeRequestSent"],
    urlPatterns: ["www.leboncoin.fr", "www.seloger.com", "www.pap.fr", "leboncoin.fr", "seloger.com", "pap.fr"].map(hostname => ({ type: "pattern", protocol: "https", hostname })) });
  f.ecouteurs.push((m, p) => {
    if (m !== "network.beforeRequestSent" || !p.isBlocked) return;
    const u = new URL(p.request.url), fn = PAGES[u.pathname], doc = p.request.destination === "document" || p.navigation;
    requetes.push(u.pathname);
    const corps = fn && doc ? fn() : "";
    f.envoyer("network.provideResponse", { request: p.request.request, statusCode: corps ? 200 : 404, reasonPhrase: corps ? "OK" : "Not Found",
      headers: [{ name: "Content-Type", value: { type: "string", value: "text/html; charset=utf-8" } }], body: { type: "string", value: corps } })
      .catch(e => console.log(`    (réponse simulée ${u.pathname} : ${e.message})`));
  });
}
// Erreurs de la console (BiDi log.entryAdded, niveau « error ») des onglets suivis.
function suivreErreurs(f, erreurs, suivis) {
  f.ecouteurs.push((m, p) => {
    if (m !== "log.entryAdded" || p.level !== "error") return;
    const ctx = p.source && p.source.context;
    if (ctx && !suivis.has(ctx)) return;
    erreurs.push(`${p.type}${ctx ? "" : " (hors onglet)"} : ${p.text}${p.stackTrace && p.stackTrace.callFrames && p.stackTrace.callFrames[0] ? ` (${p.stackTrace.callFrames[0].url}:${p.stackTrace.callFrames[0].lineNumber})` : ""}`);
  });
}
// Onglets ouverts (contextes de premier niveau) : identifiant → adresse.
const onglets = async f => new Map((await f.envoyer("browsingContext.getTree", { maxDepth: 0 })).contexts.map(c => [c.context, c.url]));
// Nouvel onglet ouvert par l'extension (tabs.create), absent de avant (Map), une fois son adresse connue (≠ about:blank).
async function nouvelOnglet(f, avant, ms = ATTENTE) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    for (const [context, url] of await onglets(f)) if (!avant.has(context) && url && url !== "about:blank") return { context, url };
    await pause(200);
  }
  return null;
}
// « Accorder l'accès » du menu (#autorisation, masqué au départ, affiché selon la réponse de permissions.contains) : état lu une fois
// la liste affichée et cette réponse traitée (compteur de essai/pages.js) ; null si l'un ou l'autre manque après 10 s.
async function autorisationMenu(f, pop) {
  for (let i = 0; i < 50; i++) {
    const v = await f.evaluer(pop, () => document.querySelector("#liste li") && window.__essaiContains > 0 ? document.querySelector("#autorisation").hidden : null).catch(() => null);
    if (v !== null) return v;
    await pause(200);
  }
  return null;
}
// Page de l'extension (essai/page.html) : stockage, autorisations, journaux de la copie d'essai.
const dansExtension = (f, ctxExt, fn, ...args) => f.evaluer(ctxExt, fn, ...args);
// Onglet dont l'adresse est url (pages de l'extension : ouvertes par l'extension, BiDi refusant d'y naviguer).
async function ongletOuvert(f, url, ms = ATTENTE) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    const { contexts } = await f.envoyer("browsingContext.getTree", { maxDepth: 0 });
    const c = contexts.find(x => x.url === url);
    if (c) return c.context;
    await pause(200);
  }
  throw new Error(`onglet ${url} non ouvert`);
}
async function ongletExtension(f, ext, chemin) {
  await dansExtension(f, ext, u => browser.tabs.create({ url: u }).then(() => true), BASE_EXT + chemin);
  return ongletOuvert(f, BASE_EXT + chemin);
}

// ---------------------------------------------------------------------------------------------------------------------------------

// Nettoyage : Firefox fermés, copies, paquets et profils supprimés. Appels mis en file (un Ctrl+C pendant le nettoyage de fin d'étape
// attend celui-ci) ; chaque entrée nettoyée même si une autre échoue.
const enCours = []; // { f, dirExt, paquet } à nettoyer (y compris sur Ctrl+C)
let fileNettoyage = Promise.resolve();
function nettoyer() {
  fileNettoyage = fileNettoyage.then(async () => {
    for (const { f, dirExt, paquet } of enCours.splice(0)) {
      try { if (f) await f.fermer(); } catch (e) { console.log(`    (fermeture de Firefox : ${e.message})`); }
      if (dirExt) supprimer(dirExt);
      if (paquet) supprimer(paquet);
    }
  });
  return fileNettoyage;
}
// Interruption (Ctrl+C, fermeture de la console) : plus aucun lancement ni copie (arreterSiInterrompu), nettoyage attendu puis sortie.
let interrompu = false;
class Interruption extends Error {}
function arreterSiInterrompu() { if (interrompu) throw new Interruption("essai interrompu"); }
for (const sig of ["SIGINT", "SIGTERM", "SIGHUP"]) {
  process.on(sig, () => {
    if (interrompu) return console.log("    (nettoyage en cours…)");
    interrompu = true;
    console.log(`\n${sig} : fermeture de Firefox et nettoyage…`);
    nettoyer().finally(() => process.exit(130));
  });
}

async function essaiPrincipal() {
  const dirExt = copieFirefox();
  const suivi = { f: null, dirExt };
  enCours.push(suivi);
  const erreurs = [], requetes = [], suivis = new Set();
  try {
    const f = await Firefox.lancer(suivi, { type: "path", path: dirExt });
    console.log(`Firefox ${f.version}`);
    await intercepterPortails(f, requetes);
    suivreErreurs(f, erreurs, suivis);

    // 1. Page de fond (background.scripts) chargée, autorisations
    const ext = await ongletOuvert(f, `${BASE_EXT}essai/page.html`);
    let etat = null;
    for (let i = 0; i < 50 && !(etat && etat.fond); i++) {
      etat = await dansExtension(f, ext, async () => {
        const bg = await browser.runtime.getBackgroundPage().catch(() => null);
        const m = browser.runtime.getManifest();
        return { fond: !!bg && typeof bg.bgSerieCache === "function", sw: !!m.background.service_worker, scripts: m.background.scripts.length,
          hotes: await browser.permissions.contains({ origins: m.host_permissions }), tout: (await browser.permissions.getAll()).origins };
      }).catch(e => ({ erreur: e.message }));
      if (!(etat && etat.fond)) await pause(200);
    }
    verifier(!!etat && etat.fond && !etat.sw && etat.scripts > 10, "page de fond (background.scripts) chargée", JSON.stringify(etat));
    verifier(!!etat && etat.hotes === true, "hôtes de host_permissions accordés à l'installation (module temporaire)", JSON.stringify(etat && etat.tout));
    // Historique : visite précédente simulée à 265 000 € (comme l'essai Chromium) ; recherche DVF désactivée (aucune annonce suivie)
    await dansExtension(f, ext, () => browser.storage.local.set({ historique: { v: 1, annonces: { "lbc:3000000001": { cle: "lbc:3000000001", site: "lbc", id: "3000000001",
      url: "https://www.leboncoin.fr/ad/ventes_immobilieres/3000000001", prem: "2026-10-01", der: "2026-10-01", derTs: Date.parse("2026-10-01T10:00:00Z"),
      prix: [{ j: "2026-10-01", p: 265000 }], type: "appartement", surface: 58, dpe: "D", ges: "B", conso: 182, gesVal: 9, cp: "37210", insee: "37281" } } }, prefs: { dvf: false } }));

    // 2. Leboncoin : panneau, données lues, historique (2e visite, baisse de prix), comparaison avec la commune
    const p1 = await f.onglet();
    suivis.add(p1);
    await f.aller(p1, "https://www.leboncoin.fr/ad/ventes_immobilieres/3000000001");
    // Témoin : une erreur écrite dans la console de l'onglet est bien relevée (BiDi log.entryAdded), puis oubliée. Les pages de
    // l'extension (« portée privilégiée ») n'émettent pas ces événements : leurs erreurs sont relevées par essai/pages.js.
    await f.evaluer(p1, () => { console.error("témoin de l'essai"); return true; });
    for (let i = 0; i < 25 && !erreurs.some(x => /témoin de l'essai/.test(x)); i++) await pause(200);
    verifier(erreurs.some(x => /témoin de l'essai/.test(x)), "témoin : erreur de console d'un onglet relevée par l'essai", erreurs.join(" | "));
    erreurs.splice(0, erreurs.length, ...erreurs.filter(x => !/témoin de l'essai/.test(x)));
    let r = await attendre(f, p1, x => pan(x) && marcheFini(pan(x)) && histoFini(pan(x)));
    let p = pan(r);
    verifier(!!p, "Leboncoin : panneau affiché");
    verifier(!!p && p.mode === "closed", "Shadow DOM fermé", p && p.mode);
    verifier(!!p && /249 900 €/.test(p.texte) && /58 m²/.test(p.texte) && /D \(182 kWh/.test(p.texte), "Leboncoin : données lues (prix, surface, DPE + kWh)", p && p.texte.slice(0, 300));
    verifier(!!p && /\d[\d ]* €\/m²/.test(p.texte), "Leboncoin : prix au m² affiché", p && p.texte.slice(0, 300));
    verifier(!!p && /Baisse de 15 100 €/.test(p.texte), "historique : visite précédente reconnue, baisse de prix", p && p.texte);
    verifier(!!p && (/vs médiane commune/.test(p.texte) || /Trop peu de ventes|Pas de données/.test(p.texte)), "Leboncoin : comparaison avec la commune (geo.api.gouv.fr, données du site)", p && p.texte.match(/Prix au m² et ventes[^]*?Historique/)?.[0]);
    if (p && !/vs médiane commune/.test(p.texte)) console.log("    (comparaison avec la commune : pas de données — réseau, ou trop peu de ventes)");
    verifier(!!p && p.boutons.includes("Retrouver le DPE de ce bien"), "bouton « Retrouver le DPE de ce bien »");
    const h1 = await dansExtension(f, ext, async () => (await browser.storage.local.get("historique")).historique.annonces["lbc:3000000001"]);
    verifier(!!h1 && h1.prix.length === 2 && h1.prix[1].p === 249900 && h1.der !== "2026-10-01", "stockage : 2e visite enregistrée (deux prix)", JSON.stringify(h1 && h1.prix));

    // 3. DPE officiels probables (ADEME simulée)
    r = await attendre(f, p1, x => pan(x) && /DPE officiels probables/.test(pan(x).texte) && /Très probable/.test(pan(x).texte), 20000);
    p = pan(r);
    const blocDpe = p ? (p.texte.match(/DPE officiels probables[^]*?Prix au m² et ventes DVF/) || [""])[0] : "";
    verifier(/Très probable · meilleure correspondance \(score 100\/100\) 1 Rue Fictive 37210 Vouvray \(Appartement\) Etage 2 porte 21 DPE du 10\/05\/2024 · énergie D, GES B · 58 m² · 182 kWh\/m²\/an · 9 kg CO₂\/m²\/an/.test(blocDpe),
      "DPE probables : meilleure correspondance (ADEME simulée)", blocDpe.slice(0, 400));
    verifier(/3 DPE compatibles dans la base ADEME ; 1 écarté/.test(blocDpe), "DPE probables : nombre de DPE compatibles", blocDpe.slice(-300));
    const jAdeme = await dansExtension(f, ext, async () => (await browser.storage.session.get("essaiAdeme")).essaiAdeme || []);
    const q0 = jAdeme[0] ? new URL(jAdeme[0].url) : null;
    verifier(jAdeme.length === 1 && !!q0 && q0.searchParams.get("code_postal_ban_in") === "37210" && jAdeme[0].credentials === "omit" && jAdeme[0].referrerPolicy === "no-referrer",
      "DPE probables : une requête à l'ADEME (critères de l'annonce, sans cookie ni Referer)", JSON.stringify(jAdeme));

    // 3 bis. « Retrouver le DPE de ce bien » : nouvel onglet (tabs.create par la page de fond) prérempli
    const avant = await onglets(f);
    const c = await essaiCS(f, p1, { t: "cliquer", texte: "Retrouver le DPE de ce bien" });
    const o = c && c.clique ? await nouvelOnglet(f, avant) : null;
    verifier(!!o && o.url.startsWith("https://scarlaty.github.io/dpe-finder/#/dpe?loc=37210"), "« Retrouver le DPE de ce bien » : onglet DPE Finder prérempli", `${JSON.stringify(c)} ${o && o.url}`);
    if (o) await f.envoyer("browsingContext.close", { context: o.context }).catch(() => {});

    // 4. SeLoger (nouveau format, ville piégée ; ancien format) et PAP
    const p3 = await f.onglet(); suivis.add(p3);
    await f.aller(p3, "https://www.seloger.com/annonce/achat/ile-de-france/paris/paris-15eme-75015/26TESTNOUV02");
    r = await attendre(f, p3, x => pan(x) && /1 820 000 €/.test(pan(x).texte) && histoFini(pan(x)));
    p = pan(r);
    verifier(!!p && /1 820 000 €/.test(p.texte) && /D \(191 kWh/.test(p.texte) && /C \(29 kg/.test(p.texte), "SeLoger (nouveau format) : panneau, prix, DPE et GES lus", p && p.texte.slice(0, 300));
    verifier(!!p && p.texte.includes("<img src=x") && !p.balises.includes("IMG") && r && !r.xss, "SeLoger : contenu hostile affiché comme texte, aucun script exécuté");
    const p4 = await f.onglet(); suivis.add(p4);
    await f.aller(p4, "https://www.seloger.com/annonces/achat/appartement/saint-denis-974/270000001.htm");
    r = await attendre(f, p4, x => pan(x) && /394 400 €/.test(pan(x).texte) && histoFini(pan(x)));
    p = pan(r);
    verifier(!!p && /394 400 €/.test(p.texte) && /89 m²/.test(p.texte), "SeLoger (ancien format) : panneau, prix et surface lus", p && p.texte.slice(0, 300));
    const pPap = await f.onglet(); suivis.add(pPap);
    await f.aller(pPap, "https://www.pap.fr/annonces/appartement-montreuil-93100-r400000001");
    r = await attendre(f, pPap, x => pan(x) && /61 m²/.test(pan(x).texte) && histoFini(pan(x)));
    p = pan(r);
    verifier(!!p && /61 m²/.test(p.texte) && /C \(132 kWh/.test(p.texte) && /A \(4 kg/.test(p.texte) && /Montreuil \(93100\)/.test(p.texte), "PAP : panneau, surface, DPE, GES et commune lus", p && p.texte.slice(0, 400));
    verifier(!!p && /Première visite/.test(p.texte), "PAP : 1re visite signalée", p && p.texte.match(/Historique[^]*$/)?.[0]);
    verifier(!!p && !/480 kWh|classe G/.test(p.texte), "PAP : bloc « annonces similaires » ignoré");
    // Comparaison avec la commune terminée sur les annonces ouvertes avant les pages de résultats (écriture du code INSEE)
    for (const [ctx, quoi] of [[p1, "Leboncoin"], [p3, "SeLoger nouveau format"], [p4, "SeLoger ancien format"], [pPap, "PAP"]]) {
      const x = pan(await attendre(f, ctx, y => pan(y) && marcheFini(pan(y))));
      verifier(!!x && marcheFini(x), `${quoi} : comparaison avec la commune terminée`, x && x.texte.slice(0, 200));
    }
    const hAnn = await dansExtension(f, ext, async () => (await browser.storage.local.get("historique")).historique.annonces);
    const cles = Object.keys(hAnn).sort();
    verifier(["lbc:3000000001", "seloger:26TESTNOUV02", "seloger:26TESTANCN01", "pap:400000001"].every(k => cles.includes(k)), "stockage : annonces enregistrées (Leboncoin, SeLoger, PAP)", cles.join(", "));

    // 5. Pages de résultats : badges (Leboncoin, SeLoger), historique inchangé
    const histoAvant = JSON.stringify(hAnn);
    const p5 = await f.onglet(); suivis.add(p5);
    await f.aller(p5, "https://www.leboncoin.fr/recherche?category=9&locations=Tours");
    r = await attendre(f, p5, x => x.badges.length >= 7 && x.badges.every(b => !/comparaison…/.test(b.texte)));
    verifier(!!r && r.badges.length === 7, "Leboncoin, résultats : 7 cartes annotées", r && r.badges.map(b => b.href).join(", "));
    verifier(!!r && r.badges.length > 0 && r.badges.every(b => b.mode === "closed"), "badges en Shadow DOM fermé");
    verifier(!!r && !r.panneau, "pas de panneau sur une page de résultats");
    const b001 = r && pourId(r.badges, "3000000001")[0];
    verifier(!!b001 && /baisse −15 100 € depuis le 01\/10\/2026/.test(b001.texte), "badge historique : baisse depuis la 1re visite", b001 && b001.texte);
    verifier(!!r && r.badges.every(b => !b.balises.includes("IMG")) && !r.xss, "page de résultats piégée : aucun contenu interprété");
    const p6 = await f.onglet(); suivis.add(p6);
    await f.aller(p6, "https://www.seloger.com/recherche/achat/immobilier/ile-de-france/paris-75015/ad08fr00001");
    r = await attendre(f, p6, x => x.badges.length >= 4 && x.badges.every(b => !/comparaison…/.test(b.texte)));
    verifier(!!r && r.badges.length === 4 && r.badges.every(b => b.idCarte !== "classified-card-26TESTLIST04"), "SeLoger, résultats : 4 cartes annotées",
      r && r.badges.map(b => `${b.idCarte} ${b.href}`).join(", "));
    const histoApres = JSON.stringify(await dansExtension(f, ext, async () => (await browser.storage.local.get("historique")).historique.annonces));
    verifier(histoApres === histoAvant, "pages de résultats : historique inchangé (lecture seule)");

    // 6. Menu (popup/popup.html ouvert comme page de l'extension) : annonces listées, aucune demande d'accès, baisse affichée
    const pop = await ongletExtension(f, ext, "popup/popup.html"); suivis.add(pop);
    let menu = null;
    for (let i = 0; i < 100 && !(menu && menu.n >= 4); i++) {
      menu = await f.evaluer(pop, () => ({ n: document.querySelectorAll("#liste li").length, texte: document.querySelector("#liste").innerText,
        autorisation: document.querySelector("#autorisation").hidden })).catch(e => ({ erreur: e.message }));
      if (!(menu && menu.n >= 4)) await pause(200);
    }
    verifier(!!menu && menu.n === 4, "menu : 4 annonces listées", JSON.stringify(menu).slice(0, 300));
    verifier(!!menu && /−15 100 €/.test(menu.texte || ""), "menu : baisse affichée");
    const autorisation = await autorisationMenu(f, pop);
    verifier(autorisation === true, "menu : aucune demande d'accès (« Accorder l'accès » masqué)");

    // 7. Erreurs : console des onglets (BiDi), scripts de contenu, page de fond et menu (journaux de la copie d'essai)
    await f.evaluer(pop, () => { console.error("témoin de l'essai"); return true; });
    const errCS = [];
    for (const ctx of [p1, p3, p4, pPap, p5, p6]) { const x = await essaiCS(f, ctx, { t: "lire" }).catch(() => null); if (x) errCS.push(...x.erreurs); }
    await pause(500);
    const bg = await dansExtension(f, ext, async () => browser.storage.session.get(["essaiErreurs", "essaiErreursPages", "essaiDemarrages"]));
    const errPages = bg.essaiErreursPages || [];
    verifier(errPages.some(x => /témoin de l'essai/.test(x)), "témoin : erreur de console du menu relevée par l'essai", errPages.join(" | "));
    const errMenu = errPages.filter(x => !/témoin de l'essai/.test(x));
    verifier(errMenu.length === 0, "menu : aucune erreur", errMenu.join(" | "));
    console.log(`    (page de fond démarrée ${(bg.essaiDemarrages || []).length} fois : suspendue puis relancée si plus d'une)`);
    verifier(requetes.length >= 6 && requetes.every(x => x in PAGES || x === "/favicon.ico"), `requêtes vers les portails : uniquement les fixtures, servies localement (${requetes.length})`, requetes.join(", "));
    verifier(errCS.length === 0, "scripts de contenu : aucune erreur", errCS.join(" | "));
    verifier(!(bg.essaiErreurs || []).length, "page de fond : aucune erreur", (bg.essaiErreurs || []).join(" | "));
    verifier(erreurs.length === 0, "console des onglets sans erreur", erreurs.join(" | "));
  } catch (e) {
    verifier(false, "déroulement de l'essai", e.stack || String(e));
  } finally {
    await nettoyer();
  }
}

// 2e lancement : manifeste Firefox réel (aucune autorisation facultative ajoutée), paquet zip installé comme module temporaire (comme
// un utilisateur depuis about:debugging, guide de extension.html). Hôtes obligatoires accordés sans action ? Panneau affiché ? Menu ?
// Page de fond suspendue (délai d'inactivité ramené de 30 s à 3 s) puis réveillée par le message d'une annonce. Enfin, accès à
// Leboncoin retiré (comme depuis about:addons → Permissions) : le menu propose « Accorder l'accès », plus de panneau sur Leboncoin.
const DELAI_INACTIVITE = 3000;
async function essaiManifesteReel() {
  const dirExt = copieFirefox({ accorder: false });
  const paquet = path.join(dirExt, "..", `${path.basename(dirExt)}.zip`);
  const suivi = { f: null, dirExt, paquet };
  enCours.push(suivi);
  try {
    fs.writeFileSync(paquet, zip(lister(dirExt).map(nom => ({ nom, donnees: fs.readFileSync(path.join(dirExt, ...nom.split("/"))) }))));
    const f = await Firefox.lancer(suivi, { type: "archivePath", path: paquet }, { "extensions.background.idle.timeout": DELAI_INACTIVITE });
    await intercepterPortails(f, []);
    const ext = await ongletOuvert(f, `${BASE_EXT}essai/page.html`);
    const perms = await dansExtension(f, ext, async () => {
      const m = browser.runtime.getManifest();
      return { obligatoires: await Promise.all(m.host_permissions.map(o => browser.permissions.contains({ origins: [o] }))),
        facultatives: await Promise.all(m.optional_host_permissions.map(o => browser.permissions.contains({ origins: [o] }))), n: m.optional_host_permissions.length };
    });
    verifier(perms.obligatoires.every(Boolean), "paquet zip, manifeste réel : hôtes obligatoires accordés à l'installation, sans action", JSON.stringify(perms.obligatoires));
    verifier(perms.n === 6 && perms.facultatives.every(x => !x), "manifeste réel : 6 hôtes facultatifs non accordés", JSON.stringify(perms.facultatives));
    const p = await f.onglet();
    await f.aller(p, "https://www.leboncoin.fr/ad/ventes_immobilieres/3000000001");
    let r = await attendre(f, p, x => pan(x) && /249 900 €/.test(pan(x).texte) && /Afficher les DPE probables/.test(pan(x).texte) && histoFini(pan(x)));
    verifier(!!pan(r) && /249 900 €/.test(pan(r).texte), "manifeste réel : panneau affiché sans action de l'utilisateur", pan(r) && pan(r).texte.slice(0, 200));
    verifier(!!pan(r) && /Afficher les DPE probables/.test(pan(r).texte), "manifeste réel : DPE probables non autorisés, accès proposé", pan(r) && pan(r).texte.slice(0, 600));
    const nAdeme = await dansExtension(f, ext, async () => ((await browser.storage.session.get("essaiAdeme")).essaiAdeme || []).length);
    verifier(nAdeme === 0, "manifeste réel : aucune requête vers l'ADEME sans autorisation");
    // Page de fond suspendue puis réveillée : annonce rechargée après le délai d'inactivité, historique reçu (2e visite du jour)
    // (runtime.onSuspend ne peut rien écrire de façon fiable : la suspension est déduite d'un redémarrage survenu après la navigation,
    // aucun n'ayant eu lieu pendant l'inactivité qui la précède)
    const demarrages = async () => (await dansExtension(f, ext, async () => (await browser.storage.session.get("essaiDemarrages")).essaiDemarrages)) || [];
    const d0 = (await demarrages()).length;
    await pause(DELAI_INACTIVITE + 4000);
    const d0bis = (await demarrages()).length;
    const tNav = Date.now();
    await f.aller(p, "https://www.leboncoin.fr/ad/ventes_immobilieres/3000000001");
    r = await attendre(f, p, x => pan(x) && /249 900 €/.test(pan(x).texte) && histoFini(pan(x)) && marcheFini(pan(x)));
    const d1 = await demarrages();
    verifier(d0bis === d0 && d1.length > d0 && d1[d1.length - 1] >= tNav && !!pan(r) && histoFini(pan(r)) && marcheFini(pan(r)),
      "page de fond suspendue, relancée par l'annonce : historique et comparaison affichés",
      `démarrages ${d0} → ${d0bis} → ${d1.length} (dernier ${d1[d1.length - 1] - tNav} ms après la navigation) ; ${pan(r) && pan(r).texte.slice(0, 300)}`);
    const pop = await ongletExtension(f, ext, "popup/popup.html");
    verifier(await autorisationMenu(f, pop) === true, "manifeste réel : menu sans « Accorder l'accès »");
    // Accès à Leboncoin retiré par l'utilisateur : menu « Accorder l'accès », plus de script de contenu sur Leboncoin
    const retire = await dansExtension(f, ext, () => browser.permissions.remove({ origins: ["https://www.leboncoin.fr/*"] }));
    await f.envoyer("browsingContext.reload", { context: pop, wait: "complete" });
    verifier(retire === true && await autorisationMenu(f, pop) === false, "accès à Leboncoin retiré : le menu propose « Accorder l'accès »");
    await f.aller(p, "https://www.leboncoin.fr/ad/ventes_immobilieres/3000000001");
    await pause(3000);
    // Page bien servie (fixture), sans hôte du panneau, et aucun script de contenu de l'extension (essai/cs.js ne répond pas)
    const etatPage = await f.evaluer(p, () => ({ titre: document.title, hote: !!document.querySelector("dpe-finder-panneau") }));
    const repCS = await essaiCS(f, p, { t: "lire" });
    verifier(/58 m² Vouvray/.test(etatPage.titre) && !etatPage.hote && repCS === null, "accès à Leboncoin retiré : pas de panneau (script de contenu non injecté)",
      `${JSON.stringify(etatPage)} ${JSON.stringify(repCS)}`);
  } catch (e) {
    verifier(false, "déroulement de l'essai (manifeste réel)", e.stack || String(e));
  } finally {
    await nettoyer();
  }
}

(async () => {
  if (typeof WebSocket !== "function") { console.error("WebSocket global absent : Node 22 ou plus requis."); process.exit(1); }
  try {
    await essaiPrincipal();
    arreterSiInterrompu();
    await essaiManifesteReel();
    arreterSiInterrompu();
  } catch (e) {
    if (e instanceof Interruption) return; // sortie par le gestionnaire du signal, une fois le nettoyage terminé
    throw e;
  }
  console.log(`\n${ok.length} vérifications réussies, ${ko.length} en échec.`);
  process.exit(ko.length ? 1 : 0);
})();
