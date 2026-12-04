#!/usr/bin/env node
// Essai réel de l'extension dans Chromium (Playwright), sans visiter les portails : les adresses www.leboncoin.fr, www.seloger.com et
// www.pap.fr sont interceptées et servies par les fixtures réduites de tests/fixtures/extension/ (aucune requête ne part vers les
// portails). geo.api.gouv.fr et scarlaty.github.io (données publiques) sont interrogés réellement par le service worker, ainsi que
// tabular-api.data.gouv.fr et loyerconforme.com pour la section « Investir » (annonce synthétique à Lille, commune encadrée), et
// apicarto.ign.fr et app.dvf.etalab.gouv.fr (recherche de la vente DVF d'une annonce suivie fictive : quelques requêtes).
//   PLAYWRIGHT_CORE=<chemin du module playwright-core> [CHROMIUM=<chemin de chrome.exe>] node scripts/extension/essai-navigateur.js [--visible]
// Vérifie : panneau affiché (Shadow DOM fermé lu par CDP), données lues, historique et baisse de prix, navigation interne (SPA),
// contenu hostile inséré comme texte, bouton « Retrouver le DPE de ce bien » (visible sans défiler, et dans l'en-tête du panneau
// replié ; CAPTURE, CAPTURE_REPLIE : captures d'écran), menu (liste, suppression), absence d'erreur dans la console ; pages de
// résultats (Leboncoin, SeLoger) : badges marché et historique, carte ajoutée (défilement), carte réutilisée, option désactivée.
// Autorisations facultatives (optional_host_permissions) accordées d'avance dans la copie de l'extension (voir copieChrome) : quartier
// IRIS de l'annonce PAP (data.geopf.fr interrogé réellement), section « Investir », recherche de la vente ; adaptateur dégradé (page
// sans __NEXT_DATA__) signalé et compté. Puis 2e lancement avec le manifeste réel (aucune autorisation facultative) : rien n'est
// demandé à ces hôtes, le panneau propose l'accès et ouvre les réglages de l'extension sur la fonction demandée.
// DPE officiels probables : l'API de l'ADEME (data.ademe.fr) est simulée dans la copie de l'extension (réponse figée
// tests/fixtures/extension/ademe-dpe.json, journal des requêtes : adresse et options de fetch) ; une recherche sur le réseau réel est
// faite à la fin, à titre d'information (non bloquante).
// Service worker figé (Windows 11, mode « efficacité ») : réponses aux messages retardées dans la copie de l'extension (GEL_SIMULE,
// étape 7 ter) ; le panneau doit afficher l'annonce lue (prix au m²) en moins de 3 s, puis l'historique à la réponse tardive.
"use strict";
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { manifestePour } = require("./pack.js");

const { chromium } = require(process.env.PLAYWRIGHT_CORE || "playwright-core");
const RACINE = path.join(__dirname, "..", "..");
const FX = path.join(RACINE, "tests", "fixtures", "extension");
const visible = process.argv.includes("--visible");

const ok = [], ko = [];
const verifier = (cond, quoi, detail = "") => { (cond ? ok : ko).push(quoi + (cond || !detail ? "" : ` — ${detail}`)); console.log(`${cond ? "OK " : "KO "} ${quoi}${cond || !detail ? "" : ` — ${detail}`}`); };
const pause = ms => new Promise(r => setTimeout(r, ms));
// Plafonds d'attente (rendus dès que la condition est remplie). Observé sur un poste lent : service worker figé une dizaine de
// secondes (stockage, réponses aux messages), message du panneau reçu plus d'une seconde après le clic, onglet ouvert par le
// service worker (tabs.create) plus de 6 s après le clic.
const ATTENTE = 30000;        // panneau, badges
const ATTENTE_ONGLET = 30000; // nouvel onglet ouvert par le service worker
// Windows 11 : le processus de l'extension (sans fenêtre, donc en arrière-plan) passe en mode « efficacité » (EcoQoS) ; sur ce
// poste, son service worker était alors figé 8 à 11 s, une fois sur deux environ (minuterie de 100 ms relevée dans le service worker :
// 3 essais sur 5 avec un gel, aucun sur 5 sans EcoQoS). Panneau resté sur « Lecture de l'annonce… », onglet non ouvert à temps.
// Ce gel peut aussi toucher un utilisateur de Windows 11 (lecture retardée d'autant) ; ECOQOS=1 lance l'essai sans ce réglage.
const ARGS_CHROMIUM = process.env.ECOQOS === "1" ? [] : ["--disable-features=UseEcoQoSForBackgroundProcess"];

// Copie de l'extension avec le manifeste Chrome (sans background.scripts ni réglages Firefox). accorder : les autorisations
// facultatives (optional_host_permissions) sont accordées d'avance en les passant dans host_permissions — Chromium automatisé ne
// permet pas de valider la boîte de dialogue de permissions.request ; le code les vérifie de la même façon (permissions.contains).
function copieChrome({ accorder = true } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dpef-ext-"));
  fs.cpSync(path.join(RACINE, "extension"), dir, { recursive: true });
  const m = manifestePour("chrome", JSON.parse(fs.readFileSync(path.join(dir, "manifest.json"), "utf8")));
  if (accorder) { m.host_permissions = [...m.host_permissions, ...m.optional_host_permissions]; delete m.optional_host_permissions; }
  fs.writeFileSync(path.join(dir, "manifest.json"), JSON.stringify(m, null, 2));
  // ADEME simulée dans le service worker de la copie (aucune modification de l'extension livrée)
  const bg = path.join(dir, "bg.js");
  fs.writeFileSync(bg, ADEME_SIMULEE(JSON.parse(fs.readFileSync(path.join(FX, "ademe-dpe.json"), "utf8"))) + GEL_SIMULE + fs.readFileSync(bg, "utf8"));
  return dir;
}
// Code ajouté en tête du service worker de la copie (aucune modification de l'extension livrée) : tant que __dpefGel vaut n > 0,
// chaque message reçu n'est traité qu'après n ms (service worker figé par le mode « efficacité » de Windows 11) ; types des
// messages reçus relevés dans __dpefMessages (un seul « vu » par annonce affichée).
const GEL_SIMULE = `// ESSAI : service worker figé simulé (scripts/extension/essai-navigateur.js)
(() => {
  const ev = chrome.runtime.onMessage, ajouter = ev.addListener.bind(ev);
  globalThis.__dpefGel = 0; globalThis.__dpefMessages = [];
  ev.addListener = f => ajouter((msg, sender, repondre) => {
    globalThis.__dpefMessages.push({ t: msg && msg.t, url: sender && sender.url });
    const gel = globalThis.__dpefGel;
    if (!gel) return f(msg, sender, repondre);
    setTimeout(() => { if (f(msg, sender, repondre) !== true) repondre(undefined); }, gel);
    return true;
  });
})();
`;
// Code ajouté en tête du service worker de la copie : toute requête vers data.ademe.fr reçoit la fixture (sauf pendant la
// vérification sur le réseau réel, __dpefAdemeReel) ; adresse et options de fetch relevées dans __dpefAdeme.
const ADEME_SIMULEE = fx => `// ESSAI : API de l'ADEME simulée (scripts/extension/essai-navigateur.js)
(() => {
  const vrai = globalThis.fetch.bind(globalThis), FX = ${JSON.stringify(fx)};
  globalThis.__dpefAdeme = [];
  globalThis.fetch = async (u, o) => {
    const s = String(u);
    if (s.startsWith("https://data.ademe.fr/") && !globalThis.__dpefAdemeReel) {
      globalThis.__dpefAdeme.push({ url: s, headers: o && o.headers !== undefined ? JSON.stringify(o.headers) : null, method: (o && o.method) || "GET",
        credentials: o && o.credentials, referrerPolicy: o && o.referrerPolicy });
      return new Response(JSON.stringify(FX), { status: 200, headers: { "content-type": "application/json" } });
    }
    return vrai(u, o);
  };
})();
`;

// Pages servies à la place des portails. Variante « hostile » : ville piégée (balise et gestionnaire d'événement).
function page(fichier, modif) {
  let h = fs.readFileSync(path.join(FX, fichier), "utf8");
  if (modif) h = modif(h);
  return h;
}
const HOSTILE = "<img src=x onerror=window.__xss=1>Paris"; // sans guillemets : reste un JSON valide dans le littéral de la page
const PAGES = {
  "/ad/ventes_immobilieres/3000000001": () => page("lbc-annonce.html"),
  "/ad/ventes_immobilieres/3000000002": () => page("lbc-annonce-neuf.html"),
  "/annonce/achat/ile-de-france/paris/paris-15eme-75015/26TESTNOUV02": () => page("sl-annonce-nouveau.html",
    h => h.replace('\\"city\\":\\"Paris 15ème arrondissement\\"', `\\"city\\":\\"${HOSTILE}\\"`)),
  "/annonces/achat/appartement/saint-denis-974/270000001.htm": () => page("sl-annonce-ancien.html"),
  "/ad/ventes_immobilieres/3000000003": () => page("lbc-annonce-lille.html"), // synthétique : Lille, commune encadrée
  // Format changé (adaptateur dégradé) : même page sans __NEXT_DATA__, lue dans l'affichage
  "/ad/ventes_immobilieres/3000000004": () => page("lbc-annonce.html", h => h.replace(/<script id="__NEXT_DATA__"[\s\S]*?<\/script>/, "")),
  // Pages de résultats de recherche (badges)
  "/recherche": () => page("lbc-recherche.html"),
  "/classified-search": () => page("sl-recherche.html"),
  "/recherche/achat/immobilier/ile-de-france/paris-75015/ad08fr00001": () => page("sl-recherche.html"), // adresse des résultats depuis déc. 2026
  "/annonces/appartement-montreuil-93100-r400000001": () => page("pap-annonce.html"),
  "/annonces/appartement-lille-59000-r400000002": () => page("pap-annonce-incoherente.html"), // énergie D, GES E (incohérent)
};
// Page lente simulée (paramètre « essai-lent » de l'adresse, essai 7 bis) : ressources /__lent/… servies après LENT_MS.
// « script » : feuille de style et script différé (retardent DOMContentLoaded ; la feuille, attendue 1,5 s au plus par detect.js avant
// la première lecture) et image (retarde load) ; « image » : image seulement.
const LENT_MS = 8000;
const GIF = Buffer.from("R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7", "base64");
function avecLent(h, mode) {
  if (!mode) return h;
  if (mode === "script") h = h.replace("</head>", '<link rel="stylesheet" href="/__lent/style.css"><script defer src="/__lent/script.js"></script></head>');
  return h.replace("</body>", '<img src="/__lent/image.gif" alt=""></body>');
}
// Annonce suivie fictive à Gentilly (position arrondie, 1re publication il y a plus de 4 mois) : la recherche de sa vente interroge
// réellement apicarto.ign.fr et app.dvf.etalab.gouv.fr (données publiques ; résultat selon les ventes publiées).
const SUIVIE_DVF = { cle: "pap:400000077", site: "pap", id: "400000077", url: "https://www.pap.fr/annonces/appartement-gentilly-94250-r400000077",
  prem: "2026-02-01", der: "2026-03-01", derTs: Date.parse("2026-03-01T10:00:00Z"), prix: [{ j: "2026-02-01", p: 139000 }], type: "appartement",
  surface: 26, pieces: 1, cp: "94250", ville: "Gentilly", insee: "94037", datePub: "2026-02-01", pos: { lat: 48.814, lng: 2.342, prec: "rue" } };

// Badges des pages de résultats (Shadow DOM fermé, lus par CDP) : pour chacun, premier lien et id de la carte qui le contient.
async function badgesListe(cdp) {
  const { root } = await cdp.send("DOM.getDocument", { depth: -1, pierce: true });
  const attr = (n, k) => { const a = (n && n.attributes) || []; for (let i = 0; i < a.length; i += 2) if (a[i] === k) return a[i + 1]; return null; };
  const enfants = n => [...(n.children || []), ...(n.shadowRoots || [])];
  const premierLien = n => { if (!n) return null; if (n.nodeName === "A" && attr(n, "href")) return attr(n, "href"); for (const c of n.children || []) { const h = premierLien(c); if (h) return h; } return null; };
  const out = [];
  let panneau = false;
  const parcourir = (n, parent) => {
    if (n.nodeName === "DPE-FINDER-PANNEAU") panneau = true;
    if (n.nodeName === "DPE-FINDER-BADGES") {
      const textes = [], balises = new Set();
      const p = x => { if (x.nodeType === 3) textes.push(x.nodeValue); if (x.nodeType === 1) { balises.add(x.nodeName); if (attr(x, "title")) textes.push(` [${attr(x, "title")}] `); } enfants(x).forEach(p); };
      p(n);
      out.push({ href: premierLien(parent), idCarte: attr(parent, "id"), texte: textes.join("").replace(/\s+/g, " "), balises,
        mode: (n.shadowRoots || [])[0] && n.shadowRoots[0].shadowRootType });
      return;
    }
    for (const c of enfants(n)) parcourir(c, n);
  };
  parcourir(root, null);
  return { badges: out, panneau };
}
async function attendreBadges(cdp, cond, ms = ATTENTE) {
  const t0 = Date.now();
  let r = null;
  while (Date.now() - t0 < ms) { r = await badgesListe(cdp); if (cond(r.badges)) return r; await pause(300); }
  return r;
}
const pourId = (badges, id) => badges.filter(b => b.href && b.href.includes(id));

// Texte et boutons du panneau (Shadow DOM fermé : lu par CDP, DOM.getDocument avec pierce).
async function panneau(cdp) {
  const { root } = await cdp.send("DOM.getDocument", { depth: -1, pierce: true });
  let hote = null;
  const chercher = n => { if (hote || !n) return; if (n.nodeName === "DPE-FINDER-PANNEAU") { hote = n; return; } for (const c of [...(n.children || []), ...(n.shadowRoots || [])]) chercher(c); };
  chercher(root);
  if (!hote) return null;
  const textes = [], boutons = [], balises = new Set(), parId = {};
  const parcourir = n => {
    if (n.nodeType === 3 && !["STYLE"].includes(n.parentNodeName)) textes.push(n.nodeValue);
    if (n.nodeType === 1) balises.add(n.nodeName);
    if (n.nodeName === "BUTTON" || n.nodeName === "SUMMARY") boutons.push(n);
    const at = n.attributes || [], i = at.indexOf("id");
    if (i >= 0 && i % 2 === 0) parId[at[i + 1]] = n.backendNodeId;
    for (const c of n.children || []) c.parentNodeName = n.nodeName;
    for (const c of [...(n.children || []), ...(n.shadowRoots || [])]) parcourir(c);
  };
  parcourir(hote);
  const texteBouton = b => { const t = []; const p = n => { if (n.nodeType === 3) t.push(n.nodeValue); (n.children || []).forEach(p); }; p(b); return t.join(""); };
  return { texte: textes.join(" ").replace(/\s+/g, " "), boutons: boutons.map(b => ({ id: b.backendNodeId, texte: texteBouton(b) })), balises, parId,
    mode: (hote.shadowRoots || [])[0] && hote.shadowRoots[0].shadowRootType };
}
async function attendrePanneau(cdp, cond, ms = ATTENTE) {
  const t0 = Date.now();
  let p = null;
  while (Date.now() - t0 < ms) { p = await panneau(cdp); if (p && cond(p)) return p; await pause(300); }
  return p;
}
// Préférence lue dans le stockage jusqu'à la valeur attendue. Le panneau l'écrit par un message « prefs » au service worker, sans
// attendre la réponse (file bgSerieCache) : le message peut arriver bien après le clic, une lecture immédiate est donc prématurée.
async function attendrePref(sw, cle, valeur, ms = ATTENTE) {
  const t0 = Date.now();
  let v;
  while (Date.now() - t0 < ms) {
    v = await sw.evaluate(async k => { const { prefs } = await chrome.storage.local.get("prefs"); return prefs && typeof prefs === "object" ? prefs[k] : undefined; }, cle);
    if (v === valeur) return v;
    await pause(300);
  }
  return v;
}
// Comparaison avec la commune terminée (réponse « marche » reçue, donc code INSEE déjà écrit dans l'historique par le service worker).
const marcheFini = p => /Prix au m² et ventes DVF/.test(p.texte) && !/Chargement des ventes/.test(p.texte);
// Historique affiché (réponse « vu » reçue : vue enregistrée par le service worker). Le panneau montre l'annonce dès sa lecture, avant.
const histoFini = p => /Historique \(vu sur cet ordinateur\)/.test(p.texte) && !/Chargement de l'historique/.test(p.texte);
// Le nœud « touche » (désigné par CDP) est-il le nœud « cible » ou l'un de ses descendants (traversée des racines fantômes) ?
async function contient(cdp, cible, touche) {
  if (cible === touche) return true;
  const objectGroup = "dpef-clic";
  try {
    const [a, b] = await Promise.all([cible, touche].map(backendNodeId => cdp.send("DOM.resolveNode", { backendNodeId, objectGroup })));
    const r = await cdp.send("Runtime.callFunctionOn", { objectId: a.object.objectId, arguments: [{ objectId: b.object.objectId }], returnByValue: true,
      functionDeclaration: "function (n) { for (; n; n = n.parentNode || n.host) if (n === this) return true; return false; }" });
    return r.result.value === true;
  } finally { await cdp.send("Runtime.releaseObjectGroup", { objectGroup }).catch(() => {}); }
}
// Clic souris réel au centre d'un nœud du panneau (Shadow DOM fermé : nœud désigné par CDP). m5 : le panneau peut être redessiné
// (données arrivées entre-temps) entre la lecture de la position et le clic, qui tomberait alors à côté. Le point visé est donc
// vérifié juste avant le clic (DOM.getNodeForLocation : la cible ou l'un de ses descendants ; reste une fenêtre de quelques
// millisecondes entre cette vérification et le clic), sinon « cible déplacée ». Sur nœud
// détaché, position introuvable ou cible déplacée : jusqu'à 3 essais, la cible étant redésignée par trouver(panneau relu) si fourni.
async function cliquer(cdp, pageObj, backendNodeId, trouver = null) {
  for (let essai = 0, id = backendNodeId; ; essai++) {
    try {
      await cdp.send("DOM.scrollIntoViewIfNeeded", { backendNodeId: id });
      // Points candidats : centre de la boîte de contenu, puis centre de chaque fragment (texte sur deux lignes, recouvrement partiel).
      const { model } = await cdp.send("DOM.getBoxModel", { backendNodeId: id });
      const centre = q => [(q[0] + q[4]) / 2, (q[1] + q[5]) / 2];
      const { quads = [] } = await cdp.send("DOM.getContentQuads", { backendNodeId: id }).catch(() => ({}));
      let touche = null;
      for (const [x, y] of [centre(model.content), ...quads.map(centre)]) {
        const vise = await cdp.send("DOM.getNodeForLocation", { x: Math.round(x), y: Math.round(y), includeUserAgentShadowDOM: false, ignorePointerEventsNone: true });
        if (await contient(cdp, id, vise.backendNodeId)) { await pageObj.mouse.click(x, y); return; }
        touche = touche || vise.backendNodeId;
      }
      const d = touche && await cdp.send("DOM.describeNode", { backendNodeId: touche }).catch(() => null);
      throw new Error(`cible déplacée (panneau redessiné avant le clic ; nœud sous le pointeur : ${d ? d.node.nodeName : "?"})`);
    } catch (e) {
      if (essai >= 2 || !/detached|No node|Could not compute box model|cible déplacée/i.test(e.message)) throw e;
      await pause(300);
      if (trouver) { const p = await panneau(cdp); id = p && trouver(p); if (!id) throw e; }
    }
  }
}

(async () => {
  const dirExt = copieChrome();
  const profil = fs.mkdtempSync(path.join(os.tmpdir(), "dpef-profil-"));
  const ctx = await chromium.launchPersistentContext(profil, {
    channel: "chromium", headless: !visible, ...(process.env.CHROMIUM ? { executablePath: process.env.CHROMIUM } : {}), viewport: { width: 1280, height: 900 },
    args: [`--disable-extensions-except=${dirExt}`, `--load-extension=${dirExt}`, ...ARGS_CHROMIUM],
  });
  const erreurs = [], requetesPortails = [];
  try {
    await ctx.route(/^https:\/\/(www\.)?(leboncoin\.fr|seloger\.com|pap\.fr)\//, route => {
      const u = new URL(route.request().url());
      const f = PAGES[u.pathname];
      requetesPortails.push(u.pathname);
      if (f && route.request().resourceType() === "document") return route.fulfill({ status: 200, contentType: "text/html; charset=utf-8", body: f() });
      return route.fulfill({ status: 404, body: "" }); // jamais de requête réelle vers un portail
    });
    let [sw] = ctx.serviceWorkers();
    if (!sw) sw = await ctx.waitForEvent("serviceworker", { timeout: 10000 });
    const extId = new URL(sw.url()).host;
    verifier(!!extId, "service worker de l'extension démarré");
    ctx.on("page", p => {
      p.on("console", m => { if (m.type() === "error") erreurs.push(`${p.url()} : ${m.text()}`); });
      p.on("pageerror", e => erreurs.push(`${p.url()} : ${e.message}`));
    });

    // 1. Leboncoin : 1re visite (prix 249 900 €) après une visite simulée à 265 000 € (historique importé par le service worker)
    //    (+ l'annonce suivie de Gentilly, pour la recherche DVF de l'étape 5)
    await sw.evaluate(async suivie => {
      await chrome.storage.local.set({ historique: { v: 1, annonces: { "lbc:3000000001": { cle: "lbc:3000000001", site: "lbc", id: "3000000001",
        url: "https://www.leboncoin.fr/ad/ventes_immobilieres/3000000001", prem: "2026-10-01", der: "2026-10-01", derTs: Date.parse("2026-10-01T10:00:00Z"),
        prix: [{ j: "2026-10-01", p: 265000 }], type: "appartement", surface: 58, dpe: "D", ges: "B", conso: 182, gesVal: 9, cp: "37210", insee: "37281" },
        [suivie.cle]: suivie } }, prefs: { dvf: false } }); // recherche DVF désactivée jusqu'à l'étape 4 ter (historique inchangé pendant les badges)
    }, SUIVIE_DVF);
    const p1 = await ctx.newPage();
    const cdp1 = await ctx.newCDPSession(p1);
    await p1.goto("https://www.leboncoin.fr/ad/ventes_immobilieres/3000000001");
    let pan = await attendrePanneau(cdp1, marcheFini);
    verifier(!!pan, "panneau affiché sur l'annonce Leboncoin");
    if (pan) {
      verifier(pan.mode === "closed", "Shadow DOM fermé", pan.mode);
      verifier(/249 900 €/.test(pan.texte) && /58 m²/.test(pan.texte) && /D \(182 kWh/.test(pan.texte), "données lues (prix, surface, DPE + kWh de la description)", pan.texte.slice(0, 300));
      verifier(/Baisse de 15 100 €/.test(pan.texte), "baisse de prix depuis la visite précédente", pan.texte);
      verifier(/En ligne depuis \d+ jours/.test(pan.texte) && /26\/04\/2025/.test(pan.texte), "ancienneté (date de 1re publication du portail)");
      verifier(/remontée ou mise à jour le 05\/06\/2026/.test(pan.texte), "remontée signalée (index_date)");
      verifier((/[−+]?\d+ % vs médiane commune \(toute la commune de /.test(pan.texte) && /25 % à 75 % : /.test(pan.texte)) || /Trop peu de ventes|Pas de données/.test(pan.texte),
        "comparaison avec la commune : écart nommé « vs médiane commune » et moitié centrale des ventes", pan.texte.match(/Prix au m² et ventes[^]*?Historique/)?.[0]);
      const b = pan.boutons.find(x => x.texte === "Retrouver le DPE de ce bien");
      verifier(!!b, "bouton « Retrouver le DPE de ce bien »");
      if (b) {
        // Visible sans défiler : boîte du bouton comprise dans la zone visible du contenu du panneau (non défilé) et dans la fenêtre
        const yMinMax = async id => { const { model } = await cdp1.send("DOM.getBoxModel", { backendNodeId: id }); const ys = model.border.filter((_, i) => i % 2); return [Math.min(...ys), Math.max(...ys)]; };
        const vis = await Promise.all([yMinMax(b.id), yMinMax(pan.parId["dpef-c"])]).catch(e => e);
        verifier(Array.isArray(vis) && vis[0][0] >= vis[1][0] && vis[0][1] <= vis[1][1] && vis[0][1] <= 900,
          "bouton « Retrouver le DPE de ce bien » visible sans défiler le panneau", JSON.stringify(vis && vis.message || vis));
        if (process.env.CAPTURE) { await p1.screenshot({ path: process.env.CAPTURE }); console.log(pan.texte); }
        const nouvelle = ctx.waitForEvent("page", { timeout: ATTENTE_ONGLET });
        await cliquer(cdp1, p1, b.id, p => p.boutons.find(x => x.texte === "Retrouver le DPE de ce bien")?.id);
        const p2 = await nouvelle;
        await p2.waitForLoadState("domcontentloaded").catch(() => {});
        verifier(p2.url().startsWith("https://scarlaty.github.io/dpe-finder/#/dpe?loc=37210"), "nouvel onglet DPE Finder prérempli", p2.url());
        await p2.close();
        // Panneau replié (préférence mémorisée) : le bouton reste dans l'en-tête ; puis redéplié pour la suite de l'essai.
        // Chaque clic envoie un message « prefs » au service worker sans attendre la réponse : la préférence est relue jusqu'à la
        // valeur attendue (repli enregistré avant le dépli, puis dépli enregistré), jamais écrite par l'essai pendant que ces
        // messages sont en route (écriture directe concurrente : relue « true », message du repli arrivé après elle).
        let depliEnregistre = false;
        try {
          const repl = (await panneau(cdp1)).boutons.find(x => x.texte === "▾");
          if (repl) await cliquer(cdp1, p1, repl.id, p => p.boutons.find(x => x.texte === "▾")?.id);
          const panR = await attendrePanneau(cdp1, p => p.boutons.some(x => x.texte === "▴"), 5000);
          verifier(!!panR && !/Annonce lue/.test(panR.texte) && panR.boutons.some(x => x.texte === "Retrouver le DPE de ce bien"),
            "panneau replié : bouton « Retrouver le DPE de ce bien » dans l'en-tête", panR && panR.boutons.map(x => x.texte).join(" | "));
          const vR = repl ? await attendrePref(sw, "replie", true) : undefined;
          verifier(vR === true, "repli enregistré (préférence « replié » à true)", String(vR));
          if (process.env.CAPTURE_REPLIE) await p1.screenshot({ path: process.env.CAPTURE_REPLIE });
          const depl = panR && panR.boutons.find(x => x.texte === "▴");
          // Bouton relu au besoin (panneau redessiné pendant l'attente de la préférence : DPE probables, comparaison avec la commune)
          if (depl) await cliquer(cdp1, p1, depl.id, p => p.boutons.find(x => x.texte === "▴")?.id);
          verifier(!!await attendrePanneau(cdp1, p => /Annonce lue/.test(p.texte), 5000), "panneau redéplié");
          const vD = depl ? await attendrePref(sw, "replie", false) : undefined;
          depliEnregistre = vD === false;
          verifier(depliEnregistre, "dépli enregistré (préférence « replié » remise à false)", String(vD));
        } finally {
          // Étape interrompue : préférence remise à false dans la file du service worker (sérialisée avec les messages « prefs »
          // déjà reçus ; un message encore en route après 30 s pourrait la réécrire, cas d'un essai déjà en échec), puis annonce
          // rechargée (panneau replié en mémoire sinon), pour que les étapes suivantes ne dépendent pas de celle-ci.
          if (!depliEnregistre) {
            const v = await sw.evaluate(() => (typeof bgSerieCache === "function" ? bgSerieCache : f => f())(async () => {
              const { prefs } = await chrome.storage.local.get("prefs");
              await chrome.storage.local.set({ prefs: { ...(prefs && typeof prefs === "object" ? prefs : {}), replie: false } });
            })).then(() => attendrePref(sw, "replie", false, 5000)).catch(e => String(e));
            verifier(v === false, "préférence « replié » remise à false pour la suite de l'essai", String(v));
            await p1.reload().catch(e => console.log(`    (rechargement de l'annonce : ${e.message})`));
          }
        }
      }
    }

    // 1 bis. DPE officiels probables (ADEME simulée : fixture) : bloc sous l'annonce lue, confiance, lien vers la fiche et vers tous les résultats
    pan = await attendrePanneau(cdp1, p => /DPE officiels probables/.test(p.texte) && /Très probable/.test(p.texte), 20000);
    const blocDpe = pan ? (pan.texte.match(/DPE officiels probables[^]*?Prix au m² et ventes DVF/) || [""])[0] : "";
    if (process.env.DETAIL) console.log(blocDpe);
    verifier(!!pan && /Annonce lue[^]*DPE officiels probables[^]*Prix au m² et ventes DVF/.test(pan.texte), "DPE probables : bloc placé sous l'annonce lue", pan && pan.texte.slice(0, 200));
    verifier(/Très probable · meilleure correspondance \(score 100\/100\) 1 Rue Fictive 37210 Vouvray \(Appartement\) Etage 2 porte 21 DPE du 10\/05\/2024 · énergie D, GES B · 58 m² · 182 kWh\/m²\/an · 9 kg CO₂\/m²\/an/.test(blocDpe),
      "DPE probables : meilleure correspondance (adresse, complément nettoyé, date, étiquettes, surface, consommation, émissions)", blocDpe.slice(0, 400));
    verifier(!/Dupont/.test(blocDpe) && !/5 Rue Fictive/.test(blocDpe), "DPE probables : nom retiré du complément, DPE incompatible écarté");
    verifier(/Très probable \(score 93\/100\) 7 Rue Fictive[^]*avant le recalcul 2026 \(181,8 kWh\/m²\/an, classe D\)[^]*Probable \(score 85\/100\) 3 Rue Fictive/.test(blocDpe),
      "DPE probables : 2e et 3e candidats (scores du site), DPE d'avant le recalcul 2026 signalé", blocDpe);
    verifier(/3 DPE compatibles dans la base ADEME ; 1 écarté/.test(blocDpe) && /pas une certitude/.test(blocDpe), "DPE probables : nombre de DPE compatibles et réserve", blocDpe.slice(-400));
    verifier(!!pan && /critères de l'annonce \(code postal, type, surface, consommation, émissions, étiquettes\) à l'ADEME/.test(pan.texte), "DPE probables : envoi à l'ADEME déclaré au pied du panneau");
    const jAdeme = await sw.evaluate(() => globalThis.__dpefAdeme || []);
    const q0 = jAdeme[0] ? new URL(jAdeme[0].url) : null;
    verifier(jAdeme.length === 1 && q0 && q0.origin + q0.pathname === "https://data.ademe.fr/data-fair/api/v1/datasets/dpe03existant/lines"
      && q0.searchParams.get("code_postal_ban_in") === "37210" && q0.searchParams.get("conso_5_usages_par_m2_ep_lte") === "183.5" && q0.searchParams.get("surface_habitable_logement_gte") === "56",
      "DPE probables : une requête à l'ADEME avec les critères de l'annonce", JSON.stringify(jAdeme));
    verifier(!!jAdeme[0] && jAdeme[0].headers === null && jAdeme[0].method === "GET" && jAdeme[0].credentials === "omit" && jAdeme[0].referrerPolicy === "no-referrer"
      && !/leboncoin|3000000001|249900|Vouvray/.test(decodeURIComponent(jAdeme[0].url)), "DPE probables : requête simple (GET sans en-tête, sans cookie ni Referer), ni adresse ni identifiant ni prix de l'annonce", JSON.stringify(jAdeme[0]));
    const bFiche = pan && pan.boutons.find(x => x.texte === "Voir la fiche");
    if (bFiche) {
      const nouvelle = ctx.waitForEvent("page", { timeout: ATTENTE_ONGLET });
      await cliquer(cdp1, p1, bFiche.id, p => p.boutons.find(x => x.texte === "Voir la fiche")?.id);
      const pf = await nouvelle;
      await pf.waitForLoadState("domcontentloaded").catch(() => {});
      verifier(pf.url() === "https://scarlaty.github.io/dpe-finder/#/bien/2337E0000001A", "DPE probables : « Voir la fiche » ouvre la fiche du site (#/bien/<n°>)", pf.url());
      await pf.close();
    } else verifier(false, "DPE probables : bouton « Voir la fiche »");
    const bTous = pan && pan.boutons.find(x => x.texte === "Voir tous les résultats");
    if (bTous) {
      const nouvelle = ctx.waitForEvent("page", { timeout: ATTENTE_ONGLET });
      await cliquer(cdp1, p1, bTous.id, p => p.boutons.find(x => x.texte === "Voir tous les résultats")?.id);
      const pt = await nouvelle;
      await pt.waitForLoadState("domcontentloaded").catch(() => {});
      verifier(pt.url().startsWith("https://scarlaty.github.io/dpe-finder/#/dpe?loc=37210") && /conso=182/.test(pt.url()), "DPE probables : « Voir tous les résultats » ouvre la recherche du site", pt.url());
      await pt.close();
    } else verifier(false, "DPE probables : bouton « Voir tous les résultats »");
    // Même annonce rechargée : résultat en cache, aucune nouvelle requête
    await p1.reload();
    pan = await attendrePanneau(cdp1, p => /Très probable/.test(p.texte));
    verifier(!!pan && (await sw.evaluate(() => (globalThis.__dpefAdeme || []).length)) <= 1, "DPE probables : annonce rouverte → cache, pas de nouvelle requête");

    // 2. Navigation interne (SPA) : URL d'une autre annonce, __NEXT_DATA__ inchangé (périmé) ; l'affichage de la nouvelle annonce
    //    n'arrive que 2,5 s après le changement d'URL : l'ancienne annonce ne doit pas être lue sous le nouvel id.
    await p1.evaluate(() => history.pushState({}, "", "/ad/ventes_immobilieres/3999999999"));
    await pause(2500);
    await p1.evaluate(() => {
      document.title = "Maison 5 pièces 120 m² | Leboncoin";
      document.querySelector('[data-qa-id="adview_price"]').textContent = "310 000 €";
      document.querySelector('[data-qa-id="criteria_item_square"]').textContent = "Surface habitable 120 m²";
      document.querySelector('[data-qa-id="criteria_item_real_estate_type"]').textContent = "Type de bien Maison";
    });
    // Plafond d'attente (rendu dès que la condition est remplie) : le script de contenu relit l'affichage jusqu'à 11,2 s après le
    // début de l'analyse (ETAPES de content/detect.js), qui commence jusqu'à 1,4 s après le changement d'URL ; l'historique attend
    // ensuite la réponse « vu » du service worker (avant décembre 2026, « prefs » était aussi attendue avant même la lecture, et
    // l'annonce n'était affichée qu'après « vu »). Avec 12 s comptées depuis le changement d'affichage, une
    // lecture faite à la 4e étape (affichage retardé par la charge) ne laissait qu'environ 8 s à ces réponses : panneau resté sur
    // « Lecture de l'annonce… », historique pas encore écrit. Atténuation seulement : sur un poste très chargé, des réponses du
    // service worker retardées de plusieurs secondes, et une fois d'environ 60 s (5 navigateurs en parallèle), ont été observées.
    // Annonce affichée dès sa lecture, avant la réponse à « vu » : historique attendu (réponse reçue, donc écrit) avant de le relire
    pan = await attendrePanneau(cdp1, p => /310 000 €/.test(p.texte) && histoFini(p), 30000);
    verifier(!!pan && /310 000 €/.test(pan.texte) && /120 m²/.test(pan.texte) && /affichage/.test(pan.texte), "SPA : panneau refait pour la nouvelle annonce, lu dans l'affichage", pan && pan.texte.slice(0, 300));
    verifier(!!pan && !/remontée/.test(pan.texte) && !/26\/04\/2025/.test(pan.texte), "SPA : aucune donnée du JSON périmé (dates de l'annonce précédente)");
    const spa = await sw.evaluate(async () => (await chrome.storage.local.get("historique")).historique.annonces["lbc:3999999999"]);
    verifier(!!spa && spa.prix.length === 1 && spa.prix[0].p === 310000 && spa.surface === 120,
      "SPA : historique de la nouvelle annonce sans les données de la précédente", JSON.stringify(spa && { prix: spa.prix, surface: spa.surface }));

    // 3. SeLoger (nouveau format) avec une ville piégée : texte inerte, aucune balise injectée
    const p3 = await ctx.newPage();
    const cdp3 = await ctx.newCDPSession(p3);
    await p3.goto("https://www.seloger.com/annonce/achat/ile-de-france/paris/paris-15eme-75015/26TESTNOUV02");
    pan = await attendrePanneau(cdp3, p => /1 820 000 €/.test(p.texte));
    verifier(!!pan && /D \(191 kWh/.test(pan.texte) && /C \(29 kg/.test(pan.texte), "SeLoger : DPE et GES lus", pan && pan.texte.slice(0, 300));
    verifier(!!pan && pan.texte.includes("<img src=x") && !pan.balises.has("IMG"), "contenu hostile affiché comme texte (pas de balise)");
    verifier(await p3.evaluate(() => window.__xss === undefined), "aucun script de la page piégée exécuté");

    // 4. SeLoger ancien format
    const p4 = await ctx.newPage();
    const cdp4 = await ctx.newCDPSession(p4);
    await p4.goto("https://www.seloger.com/annonces/achat/appartement/saint-denis-974/270000001.htm");
    pan = await attendrePanneau(cdp4, p => /394 400 €/.test(p.texte) && /89 m²/.test(p.texte));
    verifier(!!pan && /394 400 €/.test(pan.texte) && /89 m²/.test(pan.texte), "SeLoger ancien format lu", pan && pan.texte.slice(0, 300));

    // 4 bis. Pages de résultats : badges « position vs marché » et historique, sans écriture dans l'historique
    // Avant la capture : comparaison avec la commune terminée sur les annonces ouvertes. Le service worker répond à « marche » après
    // avoir écrit dans l'historique le code INSEE validé (réseau réel : geo.api.gouv.fr) ; sans cette attente, cette écriture des
    // étapes 2 à 4 pouvait arriver après la capture et passer pour une écriture des pages de résultats.
    for (const [cdp, quoi] of [[cdp1, "Leboncoin (SPA)"], [cdp3, "SeLoger nouveau format"], [cdp4, "SeLoger ancien format"]]) {
      const p = await attendrePanneau(cdp, marcheFini, 30000);
      verifier(!!p && marcheFini(p), `${quoi} : comparaison avec la commune terminée avant les pages de résultats`, p && p.texte.slice(0, 300));
    }
    // SeLoger ancien format : code INSEE validé gardé sous la clé de l'entrée (référence du JSON), pas sous l'id de l'URL
    const slAncien = await sw.evaluate(async () => (await chrome.storage.local.get("historique")).historique.annonces["seloger:26TESTANCN01"]);
    verifier(!!slAncien && slAncien.insee === "97411", "SeLoger ancien format : code INSEE validé gardé dans l'historique", JSON.stringify(slAncien && slAncien.insee));
    const histoAvant = JSON.stringify(await sw.evaluate(async () => (await chrome.storage.local.get("historique")).historique));
    const p5 = await ctx.newPage();
    const cdp5 = await ctx.newCDPSession(p5);
    await p5.goto("https://www.leboncoin.fr/recherche?category=9&locations=Tours");
    const finis = b => b.length >= 7 && b.every(x => !/comparaison…/.test(x.texte));
    let lb = await attendreBadges(cdp5, finis);
    verifier(lb.badges.length === 7, "Leboncoin, résultats : 7 cartes annotées (parking, carte ambiguë et location ignorés)", lb.badges.map(b => b.href).join(", "));
    verifier(lb.badges.every(b => b.mode === "closed"), "badges en Shadow DOM fermé");
    verifier(!lb.panneau, "pas de panneau d'annonce sur une page de résultats");
    const b001 = pourId(lb.badges, "3000000001")[0];
    verifier(!!b001 && /baisse −15 100 € depuis le 01\/10\/2026/.test(b001.texte), "badge historique : baisse depuis la 1re visite", b001 && b001.texte);
    verifier(!!b001 && /([−+]?\d+ % vs médiane commune|données insuffisantes)/.test(b001.texte) && /pas une expertise/.test(b001.texte)
      && (/données insuffisantes/.test(b001.texte) || /25 % à 75 % : \d/.test(b001.texte)),
      "badge marché « vs médiane commune » avec dispersion et explication (commune entière, pas une expertise)", b001 && b001.texte);
    const b105 = pourId(lb.badges, "3000000105")[0], b106 = pourId(lb.badges, "3000000106")[0];
    verifier(!!b105 && (/sans ajustement selon le DPE/.test(b105.texte) || /données insuffisantes/.test(b105.texte)) && !/(surface|prix) non lue?/.test(b105.texte),
      "carte absente des données intégrées : lue dans l'affichage, sans ajustement DPE", b105 && b105.texte);
    verifier(!!b106 && /données insuffisantes/.test(b106.texte) && /surface non lue/.test(b106.texte), "surface absente : « données insuffisantes »", b106 && b106.texte);
    verifier(lb.badges.every(b => !b.balises.has("IMG")) && await p5.evaluate(() => window.__xss === undefined), "page de résultats piégée : aucun contenu interprété");
    // Défilement : une carte ajoutée après coup est annotée ; carte réutilisée pour une autre annonce : badge refait pour celle-ci
    await p5.evaluate(() => {
      const li = document.createElement("li");
      li.innerHTML = '<article aria-label="Appartement, 3 pièces, 70 mètres carrés."><div data-qa-id="aditem_container"><a href="/ad/ventes_immobilieres/3000000110"></a>'
        + '<p class="sr-only">Prix: 210 000 €.</p><p aria-label="Appartement, 3 pièces, 70 mètres carrés.">Appartement · 3 pièces · 70m²</p><p class="sr-only">Située à Tours 37000.</p></div></article>';
      document.getElementById("resultats").append(li);
    });
    lb = await attendreBadges(cdp5, b => b.length === 8 && pourId(b, "3000000110").length === 1 && b.every(x => !/comparaison…/.test(x.texte)));
    verifier(lb.badges.length === 8 && pourId(lb.badges, "3000000110").length === 1, "défilement : carte ajoutée annotée (MutationObserver)", String(lb.badges.length));
    // Carte réutilisée sur place : seul l'attribut href change (aucun nœud ajouté ni retiré)
    await p5.evaluate(() => document.querySelector('a[href="/ad/ventes_immobilieres/3000000105"]').setAttribute("href", "/ad/ventes_immobilieres/3000000101"));
    lb = await attendreBadges(cdp5, b => b.length === 8 && pourId(b, "3000000101").length === 2 && pourId(b, "3000000101").every(x => /3 098 €\/m²|données insuffisantes/.test(x.texte)));
    const recyclees = pourId(lb.badges, "3000000101");
    verifier(recyclees.length === 2 && recyclees.every(b => /3 098 €\/m²|données insuffisantes/.test(b.texte)), "carte réutilisée : badge refait avec les données de sa nouvelle annonce", recyclees.map(b => b.texte).join(" | "));
    // Option du menu : désactivée → badges retirés sans rechargement ; réactivée → badges revenus
    const menu = await ctx.newPage();
    await menu.goto(`chrome-extension://${extId}/popup/popup.html`);
    await menu.waitForFunction(() => document.querySelector("#badges").checked === true);
    await menu.locator("#badges").uncheck();
    lb = await attendreBadges(cdp5, b => b.length === 0); // message du service worker (bgPrevenirBadges)
    verifier(lb.badges.length === 0, "option désactivée dans le menu : badges retirés sans rechargement", String(lb.badges.length));
    await menu.locator("#badges").check();
    await menu.close();
    lb = await attendreBadges(cdp5, b => b.length === 8);
    verifier(lb.badges.length === 8, "option réactivée : badges revenus", String(lb.badges.length));
    // SeLoger
    const p6 = await ctx.newPage();
    const cdp6 = await ctx.newCDPSession(p6);
    await p6.goto("https://www.seloger.com/recherche/achat/immobilier/ile-de-france/paris-75015/ad08fr00001"); // ancienne adresse : tests unitaires
    const sb = await attendreBadges(cdp6, b => b.length >= 4 && b.every(x => !/comparaison…/.test(x.texte)));
    verifier(sb.badges.length === 4 && sb.badges.every(b => b.idCarte !== "classified-card-26TESTLIST04"), "SeLoger, résultats : 4 cartes annotées (identifiants contradictoires et location ignorés)",
      sb.badges.map(b => b.idCarte + " " + b.href).join(", "));
    verifier(sb.badges.some(b => b.idCarte === "classified-card-26TESTLIST03" && /270000003\.htm/.test(b.href)), "SeLoger : lien ancien format rattaché par legacyId");
    const histoApres = JSON.stringify(await sw.evaluate(async () => (await chrome.storage.local.get("historique")).historique));
    // En cas d'écart : annonces ajoutées, retirées ou modifiées (diagnostic)
    const ecartHisto = () => {
      const a = JSON.parse(histoAvant).annonces, b = JSON.parse(histoApres).annonces, diff = (x, y) => JSON.stringify(x) !== JSON.stringify(y);
      const champs = k => Object.fromEntries(Object.keys({ ...a[k], ...b[k] }).filter(c => diff(a[k][c], b[k][c])).map(c => [c, [a[k][c], b[k][c]]]));
      return [...new Set([...Object.keys(a), ...Object.keys(b)])].filter(k => diff(a[k], b[k]))
        .map(k => `${k} : ${!a[k] ? "ajoutée" : !b[k] ? "retirée" : JSON.stringify(champs(k))}`).join(" ; ");
    };
    verifier(histoApres === histoAvant, "pages de résultats : historique inchangé (lecture seule)", histoApres === histoAvant ? "" : ecartHisto());
    if (process.env.CAPTURE_LISTE) await p5.screenshot({ path: process.env.CAPTURE_LISTE });
    await p5.close(); await p6.close();

    // 4 bis bis. PAP, étiquettes incohérentes (« énergie D, GES E », sans valeurs) : DPE probables recherchés en E (étiquette = la plus
    // mauvaise des deux depuis juillet 2021), incohérence signalée dans le bloc ; ADEME simulée (fixture de Vouvray : aucun DPE en E).
    const nAdemeAvant = await sw.evaluate(() => (globalThis.__dpefAdeme || []).length);
    const pInc = await ctx.newPage();
    const cdpInc = await ctx.newCDPSession(pInc);
    await pInc.goto("https://www.pap.fr/annonces/appartement-lille-59000-r400000002");
    pan = await attendrePanneau(cdpInc, p => /DPE officiels probables/.test(p.texte) && /Annonce incohérente|Aucun DPE|DPE compatible/.test(p.texte));
    const blocInc = pan ? (pan.texte.match(/DPE officiels probables[^]*?Prix au m² et ventes DVF/) || [""])[0] : "";
    if (process.env.DETAIL) console.log(blocInc);
    verifier(/Annonce incohérente : énergie D meilleure que GES E ; depuis juillet 2021 l'étiquette du DPE est la plus mauvaise des deux : recherche en E \(si c.est le GES de l.annonce qui est faux, le DPE du bien peut manquer\)\./.test(blocInc),
      "DPE probables : étiquettes incohérentes de l'annonce signalées (recherche en E)", blocInc.slice(0, 400));
    verifier(/Aucun DPE de la base ADEME ne correspond/.test(blocInc) && !/semblables/.test(blocInc), "DPE probables : aucun DPE en E dans la réponse simulée → « aucun », pas « trop de semblables »", blocInc.slice(0, 600));
    const jInc = (await sw.evaluate(() => globalThis.__dpefAdeme || [])).slice(nAdemeAvant).map(x => new URL(x.url));
    verifier(jInc.length === 1 && jInc[0].searchParams.get("etiquette_dpe_in") === "E" && jInc[0].searchParams.get("etiquette_ges_eq") === "E"
      && jInc[0].searchParams.get("code_postal_ban_in") === "59000", "DPE probables : requête ADEME en étiquette E (et GES E), pas B,C,D", jInc.map(u => u.search).join(" | "));
    // Sans consommation chiffrée : D = classe de consommation, plage 148 – 250 kWh/m²/an (recalcul 2026 compris), annoncée dans le bloc
    verifier(jInc.length === 1 && jInc[0].searchParams.get("conso_5_usages_par_m2_ep_gte") === "148" && jInc[0].searchParams.get("conso_5_usages_par_m2_ep_lte") === "250"
      && /recherche limitée à 148 – 250 kWh\/m²\/an \(classe D/.test(blocInc), "DPE probables : consommation limitée à la plage de la classe D affichée", jInc.map(u => u.search).join(" | "));
    // Annonce lue : étiquette normalisée à la lecture (E réelle), lettre affichée par l'annonce visible
    verifier(pan && /D affichée, E réelle \(GES E\)/.test(pan.texte) && /soit E\./.test(pan.texte), "panneau : « D affichée, E réelle (GES E) » dans l'annonce lue", pan ? pan.texte.slice(0, 500) : "");
    await pInc.close();
    // Annonce retirée de l'historique : les étapes suivantes comptent les annonces enregistrées (menu : 6 annonces)
    // (écriture sérialisée du service worker, copie en mémoire comprise : bgSerie, bgCharger, bgSauver)
    const retiree = await sw.evaluate(() => bgSerie(async () => {
      const etat = await bgCharger(), cles = Object.keys(etat.annonces || {}).filter(k => /400000002/.test(k));
      for (const k of cles) delete etat.annonces[k];
      await bgSauver(etat);
      return cles;
    }));
    verifier(retiree.length === 1, "annonce incohérente retirée de l'historique (essai)", JSON.stringify(retiree));

    // 4 ter. PAP : JSON-LD, étiquettes affichées, plan (position à la rue près → recherche de la vente DVF annoncée)
    await sw.evaluate(async () => { const r = await chrome.storage.local.get("prefs"); await chrome.storage.local.set({ prefs: { ...(r.prefs || {}), dvf: true } }); });
    const pPap = await ctx.newPage();
    const cdpPap = await ctx.newCDPSession(pPap);
    await pPap.goto("https://www.pap.fr/annonces/appartement-montreuil-93100-r400000001");
    pan = await attendrePanneau(cdpPap, p => /389 000 €/.test(p.texte) && marcheFini(p));
    verifier(!!pan && /61 m²/.test(pan.texte) && /C \(132 kWh/.test(pan.texte) && /A \(4 kg/.test(pan.texte) && /Montreuil \(93100\)/.test(pan.texte), "PAP : annonce lue (prix, surface, DPE et GES)", pan && pan.texte.slice(0, 400));
    verifier(!!pan && !/480 kWh|classe G/.test(pan.texte), "PAP : bloc « annonces similaires » ignoré");
    verifier(!!pan && /Recherche de la vente dans DVF/.test(pan.texte) && /6 mois/.test(pan.texte), "PAP : recherche de la vente DVF annoncée, délai de publication expliqué", pan && pan.texte.match(/Historique[^]*$/)?.[0]);
    // Quartier IRIS (position à la rue près, Montreuil : fichier v3 avec quartiers) : WFS de la Géoplateforme interrogé réellement
    pan = await attendrePanneau(cdpPap, p => !/Recherche du quartier IRIS/.test(p.texte) && /vs médiane quartier|quartier IRIS|Quartier IRIS|Prix par quartier/.test(p.texte), 30000);
    const blocPrix = pan ? (pan.texte.match(/Prix au m² et ventes DVF[^]*?(?:Investir|Historique)/) || [""])[0] : "";
    if (process.env.DETAIL) console.log(blocPrix);
    verifier(!!pan && (/[−+]?\d+ % vs médiane quartier \(quartier IRIS « [^»]+ »\)/.test(blocPrix) && /[−+]?\d+ % vs médiane commune/.test(blocPrix)
      || /(Quartier IRIS|quartier IRIS)[^.]*: comparaison avec la commune/.test(blocPrix)), "PAP : comparaison au quartier IRIS (ou repli commune expliqué), commune rappelée", blocPrix.slice(0, 700));
    verifier(!!pan && (!/vs médiane quartier/.test(blocPrix) || /position arrondie de l'annonce \(≈ 100 m\) à la Géoplateforme/.test(pan.texte)), "PAP : envoi de la position arrondie à l'IGN signalé quand le quartier est utilisé");

    // 5. Historique et menu de l'extension (recherche DVF déclenchée à l'ouverture du menu, pour l'annonce suivie de Gentilly)
    const hDvf = await sw.evaluate(async () => (await chrome.storage.local.get("historique")).historique);
    const clesHisto = Object.keys(hDvf.annonces).sort();
    verifier(["lbc:3000000001", "lbc:3999999999", "seloger:26TESTNOUV02", "seloger:26TESTANCN01", "pap:400000001"].every(c => clesHisto.includes(c)), "annonces enregistrées (Leboncoin, SeLoger, PAP)", clesHisto.join(", "));
    const posPap = hDvf.annonces["pap:400000001"] && hDvf.annonces["pap:400000001"].pos;
    verifier(!!posPap && posPap.lat === 48.861 && posPap.lng === 2.443 && posPap.prec === "rue", "PAP : position arrondie (≈ 100 m) seule conservée", JSON.stringify(posPap));
    const jsonHisto = JSON.stringify(Object.values(hDvf.annonces).map(({ pos, ...x }) => x));
    verifier(!/description|fictif|lat"|lng"/.test(jsonHisto) && !/48\.8612|2\.4431/.test(JSON.stringify(hDvf)), "ni description ni coordonnées précises stockées");
    const pop = await ctx.newPage();
    await pop.goto(`chrome-extension://${extId}/popup/popup.html`);
    await pop.waitForSelector("#liste li");
    const n = await pop.locator("#liste li").count();
    verifier(n === 6, "menu : 6 annonces listées", String(n));
    // Recherche DVF : un lot part à l'ouverture du menu ; on attend l'état enregistré (réseau réel vers l'IGN et DVF)
    let dvfEtat = null;
    // (état provisoire « erreur » écrit avant les requêtes du lot, remplacé par le résultat)
    for (let i = 0; i < 150 && !(dvfEtat && dvfEtat.s !== "erreur"); i++) { await pause(500); dvfEtat = await sw.evaluate(async c => ((await chrome.storage.local.get("historique")).historique.annonces[c] || {}).dvf || null, SUIVIE_DVF.cle); }
    verifier(!!dvfEtat && ["trouvee", "ambigu", "aucune"].includes(dvfEtat.s), "DVF : recherche faite à l'ouverture du menu (IGN + DVF)", JSON.stringify(dvfEtat));
    const lot = await sw.evaluate(async () => (await chrome.storage.local.get("dvfLot")).dvfLot);
    verifier(!!lot && Date.now() - lot.t < 120000, "DVF : lot horodaté (prochain lot au plus tôt dans 6 heures)");
    if (dvfEtat && dvfEtat.s !== "aucune") {
      await pop.reload(); await pop.waitForSelector("#liste li");
      const t = await pop.locator("#liste").innerText();
      verifier(dvfEtat.s === "trouvee" ? /Vendue probablement le \d\d\/\d\d\/\d{4} à .* €/.test(t) && /Correspondance probable/.test(t) : /Plusieurs ventes DVF compatibles/.test(t), "menu : vente DVF probable affichée", t.slice(0, 600));
    }
    await pop.reload(); await pop.waitForSelector("#liste li");
    verifier(await pop.locator("#liste").getByText("−15 100 €").count() === 1, "menu : baisse affichée");
    await pop.locator("#liste li button").first().click();
    await pop.waitForFunction(() => document.querySelectorAll("#liste li").length === 5);
    verifier(true, "menu : suppression d'une annonce");
    // Fonctions facultatives : autorisations accordées pour l'essai, recherche de la vente activée à l'étape 4 ter
    const coches = await pop.evaluate(() => ["#optDpe", "#optIris", "#optInvestir", "#dvfActif"].map(s => document.querySelector(s).checked));
    verifier(coches.every(Boolean), "menu : fonctions facultatives cochées (autorisations accordées, recherche de la vente activée)", JSON.stringify(coches));
    verifier(await pop.locator("#lectures").isHidden(), "menu : aucune lecture partielle comptée pour les pages normales");

    // 5 bis. Adaptateur dégradé : annonce Leboncoin chargée sans __NEXT_DATA__ → lue dans l'affichage, signalée, comptée localement
    const pDeg = await ctx.newPage();
    const cdpDeg = await ctx.newCDPSession(pDeg);
    await pDeg.goto("https://www.leboncoin.fr/ad/ventes_immobilieres/3000000004");
    pan = await attendrePanneau(cdpDeg, p => /249 900 €/.test(p.texte) && /Lecture partielle/.test(p.texte) && histoFini(p)); // « vu » reçu : lecture comptée
    verifier(!!pan && /Lecture partielle : le site a peut-être changé de format \(données structurées « __NEXT_DATA__/.test(pan.texte) && /affichage/.test(pan.texte),
      "adaptateur dégradé : « lecture partielle » signalée dans le panneau", pan ? pan.texte.slice(0, 500) : "panneau absent");
    await pDeg.reload();
    pan = await attendrePanneau(cdpDeg, p => /Lecture partielle/.test(p.texte) && histoFini(p));
    await pop.reload(); await pop.waitForSelector("#liste li");
    // Le menu affiche le compteur à la réponse « lectures » du service worker : plafond large (rendu dès l'affichage), un poste chargé
    // pouvant retarder cette réponse de plusieurs secondes.
    await pop.waitForFunction(() => !document.querySelector("#lectures").hidden, null, { timeout: 20000 }).catch(() => {});
    const lect = await pop.locator("#lectures-texte").innerText().catch(() => "");
    const okLect = /Lectures partielles .*: Leboncoin 1 \(dernière le \d\d\/\d\d\/\d{4}\)\. Compteur local, rien n'est envoyé\./.test(lect);
    verifier(okLect, "menu : compteur local des lectures partielles (une fois par annonce)",
      okLect ? "" : `menu : « ${lect} » ; stocké : ${await sw.evaluate(async () => JSON.stringify((await chrome.storage.local.get("lecturesPartielles")).lecturesPartielles)).catch(e => "illisible : " + e.message)}`);
    await pDeg.close();
    verifier(await pop.locator("#autorisation").isHidden(), "autorisations d'hôte accordées");

    // 6. Section « Investir » : annonce synthétique à Lille (commune encadrée), position précise au centre (zone 1 de l'arrêté).
    //    Carte des loyers (tabular-api.data.gouv.fr) et fichiers Loyer Conforme (loyerconforme.com) interrogés réellement.
    const avant = await sw.evaluate(async () => Object.keys(await chrome.storage.local.get(null)));
    verifier(!avant.some(k => /^investir/.test(k)), "section Investir : aucune donnée demandée tant qu'elle n'a pas été ouverte", avant.join(", "));
    const pInv = await ctx.newPage();
    const cdpInv = await ctx.newCDPSession(pInv);
    await pInv.goto("https://www.leboncoin.fr/ad/ventes_immobilieres/3000000003");
    pan = await attendrePanneau(cdpInv, p => /Investir : loyer et rendement/.test(p.texte) && !/Chargement des ventes/.test(p.texte));
    const sommaire = pan && pan.boutons.find(x => /Investir : loyer et rendement/.test(x.texte));
    verifier(!!sommaire && !/Loyer d'annonce estimé/.test(pan.texte), "section Investir présente et repliée par défaut");
    if (sommaire) {
      // Le panneau peut être redessiné entre sa lecture et le clic (données arrivées entre-temps) : cible vérifiée sous le pointeur,
      // sinon relecture du panneau et nouvel essai (cliquer).
      await cliquer(cdpInv, pInv, sommaire.id, p => p.boutons.find(x => /Investir : loyer et rendement/.test(x.texte))?.id);
      pan = await attendrePanneau(cdpInv, p => /Plafond : .* hors charges/.test(p.texte) && /Cash-flow avant impôt/.test(p.texte), 120000);
      const t = pan ? pan.texte : "";
      const extrait = (t.match(/Investir : loyer et rendement[^]*?Ouvrir dans Investir/) || [t])[0];
      if (process.env.CAPTURE_INVESTIR) { await pInv.screenshot({ path: process.env.CAPTURE_INVESTIR }); console.log(extrait); }
      verifier(/Loyer d'annonce estimé [^]*?\d[\d ]* € par mois charges comprises/.test(t), "loyer d'annonce estimé (Carte des loyers, charges comprises)", extrait.slice(0, 400));
      verifier(/Plafond : \d[\d ]* €(?: à \d[\d ]* €)? par mois hors charges/.test(t) && /Zone déterminée d'après la position communiquée par l'annonce : Zone 1/.test(t),
        "encadrement : plafond hors charges, zone trouvée par la position précise", extrait.slice(0, 600));
      verifier(/Toutes \(fourchette\)/.test(t) && /fourchette : époque de construction inconnue/.test(t), "encadrement : époque inconnue → fourchette et choix proposé");
      verifier(/en vigueur du \d\d\/\d\d\/\d{4} au \d\d\/\d\d\/\d{4}|dernier arrêté échu/.test(t) && /Loyer Conforme, ODbL/.test(t) && /seul l'arrêté préfectoral fait foi/.test(t)
        && /vérifié le 01\/12\/2026/.test(t), "encadrement : arrêté daté, statut juridique daté, attribution et mention « seul l'arrêté fait foi »");
      verifier(/Rendement brut : \d+,\d+ %/.test(t) && /Rendement net : renseignez/.test(t) && /Simulation simplifiée, pas un conseil/.test(t), "rendement brut, net à compléter, mention « pas un conseil »");
      const cf1 = (/Cash-flow avant impôt : ([^ ]+ [\d ]*€) par mois/.exec(t) || [])[1];
      // Hypothèse éditée : apport de 50 000 € → cash-flow recalculé sans recharger
      const champ = pan.parId["dpef-inv-apport"];
      if (champ) { await cliquer(cdpInv, pInv, champ, p => p.parId["dpef-inv-apport"]); await pInv.keyboard.type("50000"); }
      pan = await attendrePanneau(cdpInv, p => { const c = (/Cash-flow avant impôt : ([^ ]+ [\d ]*€) par mois/.exec(p.texte) || [])[1]; return c && c !== cf1; }, 5000);
      const cf2 = pan && (/Cash-flow avant impôt : ([^ ]+ [\d ]*€) par mois/.exec(pan.texte) || [])[1];
      verifier(!!champ && !!cf1 && !!cf2 && cf1 !== cf2, "hypothèse modifiée (apport) : cash-flow recalculé", `${cf1} → ${cf2}`);
      // Époque choisie : plafond unique (plus de fourchette d'époques)
      const sel = pan && pan.parId["dpef-inv-ep"];
      if (sel) {
        await cliquer(cdpInv, pInv, sel, p => p.parId["dpef-inv-ep"]);
        await pInv.keyboard.press("ArrowDown"); await pInv.keyboard.press("Enter");
        pan = await attendrePanneau(cdpInv, p => /Plafond : \d[\d ]* € par mois hors charges\./.test(p.texte), 5000);
        verifier(!!pan && /construction avant 1946/.test(pan.texte), "époque choisie : plafond unique pour cette époque", pan && (pan.texte.match(/Plafond[^]*?Territoire/) || [""])[0].slice(0, 300));
      }
      const b6 = pan && pan.boutons.find(x => x.texte === "Ouvrir dans Investir");
      if (b6) {
        const nouvelle = ctx.waitForEvent("page", { timeout: ATTENTE_ONGLET });
        await cliquer(cdpInv, pInv, b6.id, p => p.boutons.find(x => x.texte === "Ouvrir dans Investir")?.id);
        const p7 = await nouvelle;
        await p7.waitForLoadState("domcontentloaded").catch(() => {});
        const u = p7.url();
        verifier(u.startsWith("https://scarlaty.github.io/dpe-finder/#/investir?insee=59350") && /surf=45/.test(u) && /prix=210000/.test(u) && /lat=50\.6366/.test(u)
          && /apport=50000/.test(u) && /epoque=avant\+1946/.test(u), "« Ouvrir dans Investir » : onglet du site prérempli (hash)", u);
        await p7.close();
      } else verifier(false, "bouton « Ouvrir dans Investir »");
      // Stockage : filtrat du seul territoire de Lille, petits fichiers réduits, jamais le texte brut ni de géométrie hors Lille
      const s = await sw.evaluate(async () => chrome.storage.local.get(["investirLoyers", "investirEncadrement", "investirFiltrats", "prefs", "historique"]));
      const cles = Object.keys(s.investirFiltrats || {}).sort();
      verifier(cles.length === 2 && cles[0].startsWith("loyers|lille|") && cles[1].startsWith("zonage|lille|"), "stockage : filtrats du territoire de Lille seulement", cles.join(", "));
      const json = JSON.stringify(s.investirFiltrats || {}) + JSON.stringify(s.investirEncadrement || {});
      verifier(!/territoire,territoire_nom|FeatureCollection|"epci"/.test(json) && json.length < 400000, "stockage : ni fichier brut ni colonnes inutiles", `${json.length} caractères`);
      verifier(Object.keys(s.investirLoyers || {}).length === 1 && s.prefs && s.prefs.investir === true, "loyer en cache (1 commune) ; préférence « section ouverte » gardée");
      verifier(!/50\.6366|"annee"|geoPrecis/.test(JSON.stringify(s.historique)), "historique : ni position ni année de construction stockées");
      // Section restée ouverte : annonce hors territoire encadré (Vouvray) → aucun gros fichier supplémentaire
      await p1.goto("https://www.leboncoin.fr/ad/ventes_immobilieres/3000000001");
      pan = await attendrePanneau(cdp1, p => /Commune hors des territoires d'encadrement/.test(p.texte) && /Rendement brut|Loyer non estimé|Aucun loyer/.test(p.texte), 60000);
      verifier(!!pan, "commune hors encadrement : signalé, sans plafond", pan ? "" : "texte absent");
      const cles2 = Object.keys((await sw.evaluate(async () => chrome.storage.local.get("investirFiltrats"))).investirFiltrats || {}).sort();
      verifier(cles2.join() === cles.join(), "commune hors encadrement : aucun filtrat téléchargé", cles2.join(", "));
    }

    // DPE probables sur le réseau réel (information, non bloquant) : exemple du site (Lyon 3e, 1 DPE réel vérifié sur l'API), même
    // requête et même classement que le panneau, sans cache.
    const reel = await Promise.race([sw.evaluate(async () => {
      globalThis.__dpefAdemeReel = true;
      try {
        const r = await bgdChercher(dpeCriteres({ cp: "69003", type: "appartement", surface: 32.5, conso: 531, gesVal: 21 }));
        // Critères pauvres (surface + étiquette, Paris 15e) : pages suivantes (curseur de next) et « trop de DPE semblables »
        const p = await bgdChercher(dpeCriteres({ cp: "75015", type: "appartement", surface: 30, dpe: "D" }));
        // Annonce PAP du 03/12/2026 (Lille, 47 m², « énergie D, GES E ») : recherche en E (0 DPE en B,C,D avant la correction)
        const l = await bgdChercher(dpeCriteres({ cp: "59000", type: "appartement", surface: 47, dpe: "D", ges: "E" }));
        return { incoherente: { n: l.n, total: l.total, lus: l.lus, tronque: l.tronque, trop: l.trop, exAequo: l.exAequo, candidats: l.candidats.length, incoherence: !!l.incoherence }, n: r.n, total: r.total, lus: r.lus, candidats: r.candidats.map(c => `${c.numero} ${c.conf ? c.conf.label : "–"} ${c.score} ${c.adresse}`),
          pauvre: { n: p.n, total: p.total, lus: p.lus, tronque: p.tronque, trop: p.trop, exAequo: p.exAequo, candidats: p.candidats.length } };
      } catch (e) { return { erreur: String(e && e.message || e) }; } finally { globalThis.__dpefAdemeReel = false; }
    }), pause(30000).then(() => ({ erreur: "délai de 30 s dépassé" }))]).catch(e => ({ erreur: String(e && e.message || e) }));
    console.log(`INFO (non bloquant) DPE probables sur le réseau réel (API ADEME) : ${JSON.stringify(reel)}`);

    // L'interception (route.fulfill) répond à toute requête vers un portail : aucune ne sort sur le réseau.
    verifier(requetesPortails.length >= 3 && requetesPortails.every(p => p in PAGES), `requêtes vers les portails : uniquement les pages de fixtures, servies localement (${requetesPortails.length})`, requetesPortails.join(", "));
    verifier(erreurs.length === 0, "console sans erreur", erreurs.join(" | "));
  } catch (e) {
    verifier(false, "déroulement de l'essai", e.stack || String(e));
  } finally {
    await ctx.close();
    fs.rmSync(profil, { recursive: true, force: true });
    fs.rmSync(dirExt, { recursive: true, force: true });
  }
  await essaiSansAutorisations();
  console.log(`\n${ok.length} vérifications réussies, ${ko.length} en échec.`);
  process.exit(ko.length ? 1 : 0);
})();

// 7. Manifeste réel : autorisations facultatives NON accordées (état d'une installation neuve). Aucune requête vers ces hôtes ; le
//    panneau propose de les accorder et ouvre les réglages de l'extension sur la fonction demandée ; recherche de la vente décochée.
async function essaiSansAutorisations() {
  const dirExt = copieChrome({ accorder: false });
  const profil = fs.mkdtempSync(path.join(os.tmpdir(), "dpef-profil-"));
  const ctx = await chromium.launchPersistentContext(profil, {
    channel: "chromium", headless: !visible, ...(process.env.CHROMIUM ? { executablePath: process.env.CHROMIUM } : {}), viewport: { width: 1280, height: 900 },
    args: [`--disable-extensions-except=${dirExt}`, `--load-extension=${dirExt}`, ...ARGS_CHROMIUM],
  });
  const erreurs = [];
  try {
    await ctx.route(/^https:\/\/(www\.)?(leboncoin\.fr|seloger\.com|pap\.fr)\//, route => {
      const u = new URL(route.request().url());
      if (u.pathname.startsWith("/__lent/")) return pause(LENT_MS).then(() => route.fulfill(u.pathname.endsWith(".js") ? { status: 200, contentType: "text/javascript", body: "" }
        : u.pathname.endsWith(".css") ? { status: 200, contentType: "text/css", body: "" } : { status: 200, contentType: "image/gif", body: GIF })).catch(() => {}); // page fermée entre-temps
      const f = PAGES[u.pathname];
      if (f && route.request().resourceType() === "document") return route.fulfill({ status: 200, contentType: "text/html; charset=utf-8", body: avecLent(f(), u.searchParams.get("essai-lent")) });
      return route.fulfill({ status: 404, body: "" });
    });
    let [sw] = ctx.serviceWorkers();
    if (!sw) sw = await ctx.waitForEvent("serviceworker", { timeout: 10000 });
    const extId = new URL(sw.url()).host;
    ctx.on("page", p => {
      p.on("console", m => { if (m.type() === "error") erreurs.push(`${p.url()} : ${m.text()}`); });
      p.on("pageerror", e => erreurs.push(`${p.url()} : ${e.message}`));
    });
    const perms = await sw.evaluate(async () => {
      const opt = chrome.runtime.getManifest().optional_host_permissions;
      return { opt, accordees: await Promise.all(opt.map(o => chrome.permissions.contains({ origins: [o] }))),
        obligatoires: await chrome.permissions.contains({ origins: chrome.runtime.getManifest().host_permissions }) };
    });
    verifier(perms.opt.length === 6 && perms.accordees.every(x => !x) && perms.obligatoires, "installation neuve : hôtes obligatoires accordés, 6 hôtes facultatifs non accordés", JSON.stringify(perms));
    // Section « Investir » laissée ouverte : elle propose l'autorisation au lieu de charger
    await sw.evaluate(async () => chrome.storage.local.set({ prefs: { investir: true } }));
    const p = await ctx.newPage();
    const cdp = await ctx.newCDPSession(p);
    await p.goto("https://www.leboncoin.fr/ad/ventes_immobilieres/3000000003");
    let pan = await attendrePanneau(cdp, x => /Autoriser la section Investir/.test(x.texte), 2 * ATTENTE); // après la comparaison avec la commune (réseau réel)
    verifier(!!pan && /accès est facultatif/.test(pan.texte) && /vs médiane commune|Trop peu de ventes|Pas de données/.test(pan.texte),
      "sans autorisation : section Investir propose l'accès, comparaison commune intacte", pan && pan.texte.slice(0, 600));
    const b = pan && pan.boutons.find(x => /Autoriser la section Investir/.test(x.texte));
    if (b) {
      const nouvelle = ctx.waitForEvent("page", { timeout: ATTENTE_ONGLET });
      await cliquer(cdp, p, b.id, x => x.boutons.find(y => /Autoriser la section Investir/.test(y.texte))?.id);
      const reg = await nouvelle;
      await reg.waitForLoadState("domcontentloaded").catch(() => {});
      await reg.waitForFunction(() => document.querySelector("#fac-investir").classList.contains("demande"), null, { timeout: 5000 }).catch(() => {});
      const etat = await reg.evaluate(() => ({ demande: document.querySelector("#fac-investir").classList.contains("demande"),
        coches: ["#optDpe", "#optIris", "#optInvestir", "#dvfActif"].map(s => document.querySelector(s).checked), msg: document.querySelector("#msg").textContent }));
      verifier(reg.url() === `chrome-extension://${extId}/popup/popup.html?onglet=1&demande=investir` && etat.demande && etat.coches.every(c => !c),
        "« Autoriser… » : réglages ouverts sur la fonction demandée, fonctions facultatives décochées", `${reg.url()} ${JSON.stringify(etat)}`);
      await reg.close();
    } else verifier(false, "bouton « Autoriser la section Investir… »");
    // DPE probables non autorisés : le bloc propose l'accès (réglages ouverts sur la fonction) et « Voir tous les résultats » ; aucune requête
    pan = await attendrePanneau(cdp, x => /Afficher les DPE probables/.test(x.texte));
    verifier(!!pan && /DPE officiels probables/.test(pan.texte) && /jamais l'annonce elle-même/.test(pan.texte)
      && !/à l'ADEME \(DPE probables\)/.test(pan.texte), "sans autorisation : DPE probables proposés (bouton), rien d'envoyé à l'ADEME", pan && (pan.texte.match(/DPE officiels probables[^]*?Prix au m²/) || [""])[0]);
    const bDpe = pan && pan.boutons.find(x => /Afficher les DPE probables/.test(x.texte));
    if (bDpe) {
      const nouvelle = ctx.waitForEvent("page", { timeout: ATTENTE_ONGLET });
      await cliquer(cdp, p, bDpe.id, x => x.boutons.find(y => /Afficher les DPE probables/.test(y.texte))?.id);
      const reg = await nouvelle;
      await reg.waitForLoadState("domcontentloaded").catch(() => {});
      await reg.waitForFunction(() => document.querySelector("#fac-dpe").classList.contains("demande"), null, { timeout: 5000 }).catch(() => {});
      const etat = await reg.evaluate(() => ({ demande: document.querySelector("#fac-dpe").classList.contains("demande"), coche: document.querySelector("#optDpe").checked }));
      verifier(reg.url() === `chrome-extension://${extId}/popup/popup.html?onglet=1&demande=dpe` && etat.demande && !etat.coche,
        "« Afficher les DPE probables… » : réglages ouverts sur la fonction, case décochée", `${reg.url()} ${JSON.stringify(etat)}`);
      await reg.close();
    } else verifier(false, "bouton « Afficher les DPE probables… »");
    verifier((await sw.evaluate(() => (globalThis.__dpefAdeme || []).length)) === 0, "sans autorisation : aucune requête vers l'ADEME");
    // PAP placée à la rue près : comparaison au quartier proposée, pas faite
    await p.goto("https://www.pap.fr/annonces/appartement-montreuil-93100-r400000001");
    pan = await attendrePanneau(cdp, x => /389 000 €/.test(x.texte) && /vs médiane commune|Trop peu de ventes/.test(x.texte) && !/Recherche du quartier/.test(x.texte), 30000);
    const quartierPropose = !!pan && pan.boutons.some(x => /Comparer au quartier/.test(x.texte));
    verifier(!!pan && !/vs médiane quartier/.test(pan.texte) && (quartierPropose || !/Prix par quartier/.test(pan.texte)) && !/Recherche de la vente dans DVF/.test(pan.texte)
      && !/Géoplateforme \(quartier/.test(pan.texte), "sans autorisation : quartier proposé (pas de requête), recherche de la vente non annoncée", pan && pan.texte.slice(0, 900));
    const s = await sw.evaluate(async () => chrome.storage.local.get(null));
    verifier(!Object.keys(s).some(k => /^investir/.test(k)) && !s.dvfLot, "sans autorisation : ni cache Investir ni lot DVF", Object.keys(s).join(", "));
    // 7 bis. Page lente (connexion lente, publicités) : scripts injectés à « document_start », lecture dès la fin de l'analyse HTML.
    //  - annonce : feuille de style et script différé lents (DOMContentLoaded retardé de LENT_MS ; lecture après 1,5 s d'attente
    //    de la feuille) et image lente (load retardé) → panneau affiché et annonce
    //    lue avant DOMContentLoaded (à « document_idle » comme à « document_end », Chrome attend DOMContentLoaded) ;
    //    résultats : image lente seulement (load retardé) → badges insérés avant load (2 s après DOMContentLoaded, un temps mort et 1 s sans mutation).
    const pl = await ctx.newPage();
    const cdpl = await ctx.newCDPSession(pl);
    let t0 = Date.now();
    await pl.goto("https://www.leboncoin.fr/ad/ventes_immobilieres/3000000001?essai-lent=script", { waitUntil: "commit" });
    const lue = x => !!x && /249 900 €/.test(x.texte) && /58 m²/.test(x.texte);
    pan = await attendrePanneau(cdpl, lue, LENT_MS - 2000);
    let dt = Date.now() - t0;
    const okPan = lue(pan); // attendrePanneau rend le dernier panneau lu, même si la condition n'est pas remplie
    let etat = await pl.evaluate(() => ({ etat: document.readyState, dcl: performance.getEntriesByType("navigation")[0].domContentLoadedEventStart }));
    verifier(okPan && etat.etat === "interactive" && etat.dcl === 0, "page lente : panneau affiché et annonce lue avant DOMContentLoaded et load",
      `${dt} ms, ${JSON.stringify(etat)}${okPan ? "" : ` (panneau : ${pan ? pan.texte.slice(0, 200) : "absent"})`}`);
    if (okPan) console.log(`    (annonce lue ${dt} ms après le début de la navigation ; ressources lentes : ${LENT_MS} ms)`);
    t0 = Date.now();
    await pl.goto("https://www.leboncoin.fr/recherche?category=9&locations=Tours&essai-lent=image", { waitUntil: "commit" });
    const lbl = await attendreBadges(cdpl, x => x.length >= 7, LENT_MS - 2000);
    dt = Date.now() - t0;
    etat = await pl.evaluate(() => document.readyState);
    verifier(lbl.badges.length === 7 && etat !== "complete", "page lente : badges des résultats insérés avant load", `${dt} ms, ${lbl.badges.length} badges, ${etat}`);
    if (lbl.badges.length) console.log(`    (badges insérés ${dt} ms après le début de la navigation)`);
    await pl.close();
    // 7 ter. Service worker figé (Windows 11, mode « efficacité » : gels de 8 à 11 s observés) : réponses aux messages retardées de
    //  GEL_MS dans la copie (GEL_SIMULE). Annonce lue (prix au m²) affichée en moins de DELAI_AFFICHAGE ms, sans attendre le
    //  service worker (préférences lues dans le stockage) ; historique « en attente » puis « lent » (3 s), puis affiché à la réponse
    //  tardive ; « vu » reçu une seule fois.
    const GEL_MS = 9000, DELAI_AFFICHAGE = 3000;
    await sw.evaluate(ms => { globalThis.__dpefGel = ms; globalThis.__dpefMessages = []; }, GEL_MS);
    try {
      const pg = await ctx.newPage();
      const cdpg = await ctx.newCDPSession(pg);
      t0 = Date.now();
      await pg.goto("https://www.leboncoin.fr/ad/ventes_immobilieres/3000000002", { waitUntil: "commit" });
      const m2 = x => !!x && /Annonce lue/.test(x.texte) && /Prix au m² \d[\d ]* €\/m²/.test(x.texte);
      pan = await attendrePanneau(cdpg, m2, DELAI_AFFICHAGE + 2000);
      dt = Date.now() - t0;
      verifier(m2(pan) && dt < DELAI_AFFICHAGE, `service worker figé : annonce lue (prix au m²) affichée en moins de ${DELAI_AFFICHAGE / 1000} s`,
        `${dt} ms ; ${pan ? pan.texte.slice(0, 300) : "panneau absent"}`);
      if (m2(pan)) console.log(`    (annonce affichée ${dt} ms après le début de la navigation, service worker figé ${GEL_MS} ms)`);
      verifier(!!pan && /Chargement de l'historique/.test(pan.texte) && /Chargement des ventes DVF/.test(pan.texte) && !histoFini(pan),
        "service worker figé : historique et commune « en attente »", pan && pan.texte.slice(0, 600));
      pan = await attendrePanneau(cdpg, x => /tarde à répondre/.test(x.texte) || histoFini(x), GEL_MS);
      verifier(!!pan && /Chargement de l'historique… L'extension tarde à répondre/.test(pan.texte), "service worker figé : historique signalé « lent » après 3 s", pan && pan.texte.slice(0, 600));
      pan = await attendrePanneau(cdpg, histoFini, GEL_MS + ATTENTE);
      verifier(!!pan && histoFini(pan) && /Première visite/.test(pan.texte), "service worker figé : réponse tardive à « vu » affichée (historique)", pan && pan.texte.slice(0, 600));
      const recus = await sw.evaluate(() => globalThis.__dpefMessages.filter(m => /3000000002/.test(m.url || "")).map(m => m.t));
      const vuEnr = await sw.evaluate(async () => ((await chrome.storage.local.get("historique")).historique.annonces["lbc:3000000002"] || {}).prix);
      verifier(recus.filter(t => t === "vu").length === 1 && !recus.includes("prefs") && Array.isArray(vuEnr) && vuEnr.length === 1,
        "service worker figé : « vu » reçu une seule fois, aucune lecture de préférence par message, vue enregistrée", `${JSON.stringify(recus)} ${JSON.stringify(vuEnr)}`);
      await pg.close();
    } finally {
      await sw.evaluate(() => { globalThis.__dpefGel = 0; }).catch(() => {});
    }
    verifier(erreurs.length === 0, "console sans erreur (sans autorisations)", erreurs.join(" | "));
  } catch (e) {
    verifier(false, "déroulement de l'essai sans autorisations", e.stack || String(e));
  } finally {
    await ctx.close();
    fs.rmSync(profil, { recursive: true, force: true });
    fs.rmSync(dirExt, { recursive: true, force: true });
  }
}
