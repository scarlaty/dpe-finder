#!/usr/bin/env node
// Tests d'interface du site (A13) : Chromium piloté par playwright-core, site servi en HTTP local, AUCUNE requête vers le réseau.
// Toute requête sortant de 127.0.0.1 est interceptée : réponses enregistrées et réduites (tests/fixtures/ui/reseau.json et corps/,
// scripts/qa/reseau.js), données par commune servies depuis tests/fixtures/ui/communes/, tuiles et photos remplacées par une image
// de 1 pixel. Une requête externe sans réponse enregistrée fait échouer la suite (fixtures à compléter avec --enregistrer).
//
//   PLAYWRIGHT_CORE=<module playwright-core> [CHROMIUM=<exécutable>] node scripts/qa/ui.js [--visible] [--enregistrer]
//   UI_CAPTURES=<dossier> : captures d'écran des parcours en échec.
//   --enregistrer : interroge réellement les API (ADEME, Géoplateforme, DVF, geo.api, INSEE, Loyer Conforme, data.gouv.fr…) et
//                   le site publié (data/communes), puis réécrit les fixtures. À relancer quand un parcours ou une API change.
//
// Parcours vérifiés : accueil (sonde de fraîcheur, zone de collage et « Retrouver le DPE », saisie à la main et retour « ← Retour
// à l'accueil », exemple de résultat, bandeau « J'ai une annonce », menu Outils pro), liens directs sans affichage furtif de
// l'accueil (réseau lent simulé, état relevé à chaque trame), menu replié « Menu » en 390 px, recherche autour d'une adresse,
// résultats (bloc « Meilleure correspondance » cohérent avec la ligne, absent sans confiance, en-têtes sur une ligne, cartes en 390 px
// avec libellés complets et étoile dans l'ordre de tabulation, aucun défilement horizontal de 768 à 1366 px, pastilles du bloc sur deux
// lignes au plus, cartes deux par rangée aux rangées d'actions alignées, repli des navigateurs sans requêtes de conteneur émulé
// (scripts/qa/sans-conteneur.js), recherche suivante en cours puis en échec sans rien de la précédente),
// fiche et ses 7 onglets (mode simple / détaillé), Estimer (et, en 390 px, sa bascule « Mode détaillé »), Investir à Lille (extrait d'encadrement du site, puis repli sur Loyer
// Conforme quand l'extrait est absent), Commune (Outils pro → Passoires), comparateur de communes, comparateur de biens, mobile
// 390 × 844 ; sur chaque page : console sans erreur (hors erreur explicitement attendue), aucune violation de la politique de
// sécurité du contenu (CSP), aucune requête externe inconnue ; en fin de suite, aucune requête CORS non « simple » (preflight
// OPTIONS) vers un domaine tiers hors de R.PREFLIGHTS_PREVUS, relevée par les en-têtes des requêtes et par CDP (sonde). Extraits d'encadrement : générés à la volée par
// scripts/encadrement/extraits.js depuis les fixtures Loyer Conforme (réduites au territoire de Lille).
"use strict";
const fs = require("node:fs");
const http = require("node:http");
const path = require("node:path");
const R = require("./reseau.js");
const { sansRequetesConteneur } = require("./sans-conteneur.js");

const { chromium } = require(process.env.PLAYWRIGHT_CORE || "playwright-core");
const RACINE = path.join(__dirname, "..", "..");
const FX = path.join(RACINE, "tests", "fixtures", "ui");
const SITE_PUBLIE = "https://scarlaty.github.io/dpe-finder/"; // source des données par commune en mode --enregistrer
const ENREGISTRER = process.argv.includes("--enregistrer");
const VISIBLE = process.argv.includes("--visible");
const CAPTURES = process.env.UI_CAPTURES || "";
const INDEX_HTML = fs.readFileSync(path.join(RACINE, "index.html"), "utf8");
const DELAI = ENREGISTRER ? 60000 : 20000; // attente maximale d'un état de la page (jamais de pause fixe pour « laisser charger »)

// Adresse et biens de référence (Lille : commune encadrée, données DVF et IRIS publiées).
const ADRESSE = "40 rue de Béthune Lille";
const LILLE = { insee: "59350", lat: 50.6345, lon: 3.0614 };

const ok = [], ko = [];
function verifier(cond, quoi, detail = "") {
  const ligne = `${cond ? "OK " : "KO "} ${quoi}${cond || !detail ? "" : ` — ${String(detail).slice(0, 600)}`}`;
  (cond ? ok : ko).push(ligne);
  console.log(ligne);
  return !!cond;
}

// ---------- Serveur HTTP local (fichiers du dépôt ; data/communes depuis les fixtures) ----------
const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8", ".svg": "image/svg+xml", ".png": "image/png", ".ico": "image/x-icon", ".csv": "text/csv; charset=utf-8",
  ".webmanifest": "application/manifest+json", ".txt": "text/plain; charset=utf-8", ".woff2": "font/woff2" };
function fichierLocal(chemin) {
  const rel = decodeURIComponent(chemin.split("?")[0]).replace(/^\/+/, "") || "index.html";
  const base = rel.startsWith("data/communes/") ? path.join(FX, "communes") : RACINE;
  const relBase = rel.startsWith("data/communes/") ? rel.slice("data/communes/".length) : rel;
  const f = path.resolve(base, relBase);
  if (!f.startsWith(path.resolve(base) + path.sep)) return null; // pas de sortie du dossier servi
  return f;
}
function demarrerServeur() {
  const srv = http.createServer((req, res) => {
    let f = null;
    try { f = fichierLocal(new URL(req.url, "http://x").pathname); } catch { f = null; }
    if (!f || !fs.existsSync(f) || !fs.statSync(f).isFile()) { res.writeHead(404, { "content-type": "text/plain" }); res.end("absent"); return; }
    res.writeHead(200, { "content-type": TYPES[path.extname(f).toLowerCase()] || "application/octet-stream", "cache-control": "no-store" });
    fs.createReadStream(f).on("error", () => res.destroy()).pipe(res);
  });
  return new Promise(r => srv.listen(0, "127.0.0.1", () => r(srv)));
}

// ---------- Réseau simulé ----------
const magasin = ENREGISTRER ? { enregistre: null, entrees: [] } : R.lireMagasin(FX);
const inconnues = new Set();   // requêtes externes sans réponse enregistrée (mode rejeu)
const approchees = new Set();  // requêtes servies par une réponse voisine (paramètres différents) : échec en fin de suite
const sansCors = new Set();    // fetch / XHR dont la réponse enregistrée n'avait pas d'en-tête CORS : échec en fin de suite
const CORS = { "access-control-allow-origin": "*" }; // images simulées seulement ; les réponses rejouent l'en-tête CORS enregistré
// Requêtes CORS non « simples » (preflight OPTIONS) vers un domaine tiers : Playwright répond lui-même au preflight des requêtes
// interceptées, sans que la page ni la route ne le voient ; en production, la plupart des API publiques appelées n'y répondent pas.
// Deux relevés indépendants : la méthode et les en-têtes de chaque requête externe (R.raisonsPreflight, dans gererRequete), et les
// preflights émis par Chromium (événements CDP Network.requestWillBeSent de type « Preflight », dans surveiller). Hors de
// R.PREFLIGHTS_PREVUS (vide) : échec en fin de suite. Une sonde vérifie que les deux relevés détectent bien une requête non simple.
const nonSimples = new Map();     // « MÉTHODE url » → raisons, requêtes non simples imprévues
const preflights = new Set();     // preflights OPTIONS observés par CDP, imprévus
const prevusVus = new Set();      // entrées de R.PREFLIGHTS_PREVUS effectivement observées
const SONDE = "https://preflight.sonde.invalid/"; // hôte fictif de la sonde (jamais résolu : servi par la route)
const sonde = { raisons: [], preflight: false };
const courte = url => { const u = new URL(url); return u.host + u.pathname; }; // URL sans paramètres (messages d'échec lisibles)
function classerNonSimple(methode, url, raisons) {
  if (url.startsWith(SONDE)) { sonde.raisons.push(...raisons); return; }
  const imprevues = raisons.filter(r => { const p = R.preflightPrevu(url, r); if (p) prevusVus.add(p); return !p; });
  if (imprevues.length) nonSimples.set(`${methode} ${courte(url)}`, imprevues.join(", "));
}

// Extraits d'encadrement des loyers (data/encadrement/index.json, <territoire>.json, NOTICE.txt) construits par
// scripts/encadrement/extraits.js (construire, mêmes fonctions que la publication) à partir des réponses Loyer Conforme des fixtures
// (réduites au territoire de Lille, d'où un minimum d'un territoire), datés du jour : l'index n'est jamais « trop vieux » (45 jours).
// Mode --enregistrer : fichiers source téléchargés et ajoutés aux fixtures s'ils n'y sont pas encore.
const SOURCE_ENC = "https://loyerconforme.com/open-data/encadrement-des-loyers/";
let extraitsP = null;
function extraitsEncadrement() {
  if (!extraitsP) extraitsP = (async () => {
    const X = require("../encadrement/extraits.js");
    const textes = {};
    for (const nom of [...Object.keys(X.ENTETES), "zonages.geojson"]) {
      const u = SOURCE_ENC + nom;
      let t = R.chercher(magasin.entrees, "GET", u);
      if ((!t || !t.exacte) && ENREGISTRER) {
        const r = await fetch(u);
        if (!r.ok) throw new Error(`Loyer Conforme : HTTP ${r.status} pour ${nom}`);
        R.ajouterEntree(FX, magasin, { m: "GET", u, s: r.status, t: r.headers.get("content-type") || "text/plain", acao: r.headers.get("access-control-allow-origin") || undefined,
          corps: Buffer.from(await r.arrayBuffer()) });
        t = R.chercher(magasin.entrees, "GET", u);
      }
      if (!t || !t.exacte) throw new Error(`fixture Loyer Conforme absente : ${nom} (node scripts/qa/ui.js --enregistrer)`);
      textes[nom] = R.corpsEntree(FX, t.entree).toString("utf8");
    }
    // Date de référence : instant ramené au jour civil à Paris, comme le navigateur de la suite (contextes en timezoneId Europe/Paris).
    const { index, fichiers } = X.construire(textes, { date: new Date(), genereLe: new Date().toISOString(), limites: { ...X.LIMITES, territoiresMin: 1 } });
    return { ...fichiers, "index.json": JSON.stringify(index), "NOTICE.txt": X.notice(index) };
  })();
  return extraitsP;
}

async function gererRequete(route, base, opts = {}) {
  const req = route.request(), url = req.url(), origine = base.replace(/\/$/, "");
  if (opts.vues) opts.vues.add(url.startsWith(base) ? new URL(url).pathname : url.split("?")[0]);
  if (url.startsWith(base)) {
    // Extraits d'encadrement (publiés avec le site par publier-site.yml) : générés à la volée depuis les fixtures Loyer Conforme ;
    // absents (404) dans le contexte « repli sur la source ».
    const ex = new URL(url).pathname.match(/^\/data\/encadrement\/([^/]+)$/);
    if (ex) {
      if (opts.sansExtraits) return route.fulfill({ status: 404, contentType: "text/plain", body: "absent" });
      const fichiers = await extraitsEncadrement();
      if (!Object.hasOwn(fichiers, ex[1])) return route.fulfill({ status: 404, contentType: "text/plain", body: "absent" });
      return route.fulfill({ status: 200, contentType: /\.json$/.test(ex[1]) ? "application/json; charset=utf-8" : "text/plain; charset=utf-8", body: fichiers[ex[1]] });
    }
    // Données par commune : enregistrées depuis le site publié (mode --enregistrer), sinon servies par le serveur local.
    const m = ENREGISTRER && new URL(url).pathname.match(/^\/data\/communes\/(.+\.json)$/);
    if (!m) return route.continue();
    const dest = path.join(FX, "communes", m[1]);
    if (!fs.existsSync(dest)) {
      const r = await fetch(SITE_PUBLIE + "data/communes/" + m[1]);
      if (r.status === 404) return route.fulfill({ status: 404, body: "" });
      if (!r.ok) throw new Error(`site publié : HTTP ${r.status} pour ${m[1]}`);
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      fs.writeFileSync(dest, Buffer.from(await r.arrayBuffer()));
    }
    return route.continue();
  }
  if (!/^https?:/.test(url)) return route.continue(); // data:, blob:
  // Méthode et en-têtes posés par la page (en-têtes provisoires de la requête : ceux du script, sans les en-têtes réseau ajoutés
  // ensuite). Les navigations (document) ne sont jamais précédées d'un preflight.
  const entetes = req.headers();
  if (req.resourceType() !== "document") {
    const raisons = R.raisonsPreflight(req.method(), entetes);
    if (raisons.length) classerNonSimple(req.method(), url, raisons);
  }
  if (url.startsWith(SONDE)) return route.fulfill({ status: 200, contentType: "application/json", headers: CORS, body: "{}" });
  if (R.estImageSimulee(url, req.resourceType())) return route.fulfill({ status: 200, contentType: "image/png", headers: CORS, body: R.PNG_1PX });
  if (ENREGISTRER) {
    let rep;
    try { rep = await route.fetch({ timeout: 60000 }); } catch (e) { console.log(`   (réseau) échec ${url} : ${e.message}`); return route.abort(); }
    const t = rep.headers()["content-type"] || "application/octet-stream";
    const acao = rep.headers()["access-control-allow-origin"];
    // Requête avec Origin : sa réponse prime sur celle d'une requête sans Origin à la même URL. Les en-têtes provisoires de la route
    // ne portent pas toujours Origin : fetch / XHR / EventSource et polices (toujours en mode CORS) comptés d'office ; un script ou
    // une feuille du CDN avec crossorigin peut être compté « sans Origin » (chaque URL du CDN n'est demandée qu'une fois, ACAO *).
    const avecOrigine = !!entetes.origin || ["fetch", "xhr", "eventsource", "font"].includes(req.resourceType());
    R.ajouterEntree(FX, magasin, { m: req.method(), u: url, s: rep.status(), t, acao: acao === origine ? R.ORIGINE : acao, corps: await rep.body(), avecOrigine });
    const e = R.chercher(magasin.entrees, req.method(), url).entree;
    return route.fulfill({ status: e.s, contentType: e.t, headers: R.entetesEntree(e, origine), body: R.corpsEntree(FX, e) });
  }
  const trouve = R.chercher(magasin.entrees, req.method(), url);
  if (!trouve) { inconnues.add(`${req.method()} ${url}`); return route.fulfill({ status: 404, headers: CORS, contentType: "text/plain", body: "" }); }
  if (!trouve.exacte) approchees.add(`${req.method()} ${url}`);
  const e = trouve.entree;
  // CORS : Chromium ne refuse pas une réponse simulée sans en-tête Access-Control-Allow-Origin (Playwright le complète) ; une
  // requête fetch / XHR vers un service qui ne l'envoyait pas à l'enregistrement échouerait en production : signalée ici.
  if (["fetch", "xhr"].includes(req.resourceType()) && !e.acao) sansCors.add(`${req.method()} ${url}`);
  // En-tête CORS tel qu'enregistré.
  return route.fulfill({ status: e.s, contentType: e.t, headers: R.entetesEntree(e, origine), body: R.corpsEntree(FX, e) });
}

// ---------- Console, erreurs de page et CSP ----------
function surveiller(page, journal) {
  page.on("console", msg => {
    if (msg.type() !== "error" && !/Content Security Policy/i.test(msg.text())) return;
    journal.push(`console : ${msg.text()}${msg.location() && msg.location().url ? ` (${msg.location().url})` : ""}`);
  });
  page.on("pageerror", err => journal.push(`exception : ${err.message}`));
  // Requêtes en vol (réseau au repos : voir auRepos) et position de lecture du journal (aucune entrée perdue entre deux parcours).
  journal.enVol = 0; journal.lu = 0;
  page.on("request", () => { journal.enVol++; });
  const fin = () => { journal.enVol = Math.max(0, journal.enVol - 1); };
  page.on("requestfinished", fin);
  page.on("requestfailed", fin);
  // Preflights émis par Chromium (invisibles pour la route et les événements de page de Playwright) : session CDP de la page.
  return page.context().newCDPSession(page).then(async cdp => {
    cdp.on("Network.requestWillBeSent", ev => {
      if (ev.type !== "Preflight" && !(ev.initiator && ev.initiator.type === "preflight")) return;
      const url = ev.request.url;
      if (url.startsWith(SONDE)) { sonde.preflight = true; return; }
      const methode = (ev.request.headers || {})["Access-Control-Request-Method"] || (ev.request.headers || {})["access-control-request-method"] || "?";
      const p = R.preflightPrevu(url, `méthode ${methode}`) || R.PREFLIGHTS_PREVUS.find(x => x.hote.test(new URL(url).host));
      if (p) prevusVus.add(p); else preflights.add(`OPTIONS ${courte(url)} (pour ${methode})`);
    });
    await cdp.send("Network.enable");
  });
}
async function violationsCsp(page) {
  try { return await page.evaluate(() => window.__csp || []); } catch { return []; }
}

// Attente d'une condition évaluée dans la page (fonction sans argument ou avec un argument sérialisable).
const attendre = (page, fn, arg, ms = DELAI) => page.waitForFunction(fn, arg, { timeout: ms, polling: 200 });

async function capture(page, nom) {
  if (!CAPTURES) return;
  fs.mkdirSync(CAPTURES, { recursive: true });
  try { await page.screenshot({ path: path.join(CAPTURES, `${nom}.png`), fullPage: true }); } catch { /* page fermée */ }
}

// Réseau au repos : aucune requête en vol pendant 500 ms (compteur de surveiller ; plafond 10 s). waitForLoadState("networkidle")
// ne convient pas : il rend la main aussitôt après une navigation qui ne change que le hash. Les erreurs tardives d'un parcours
// lui sont ainsi imputées, pas au suivant.
async function auRepos(journal) {
  const t0 = Date.now();
  let calme = 0;
  while (Date.now() - t0 < 10000) {
    calme = journal.enVol === 0 ? calme + 100 : 0;
    if (calme >= 500) return;
    await new Promise(r => setTimeout(r, 100));
  }
}

// Exécute un parcours : exception → KO ; puis console et CSP de la page. Capture d'écran dès qu'une vérification a échoué.
// tolerer : erreurs de console attendues (expressions régulières), par exemple la 404 d'un extrait volontairement absent.
async function parcours(nom, page, journal, fn, { tolerer = [] } = {}) {
  const avant = journal.lu, koAvant = ko.length; // depuis la dernière lecture : rien ne se perd entre deux parcours
  try { await fn(); }
  catch (e) { verifier(false, `${nom} : déroulement`, e.message.split("\n")[0]); }
  await auRepos(journal);
  const csp = await violationsCsp(page);
  const toutes = journal.slice(avant), erreurs = toutes.filter(x => !tolerer.some(re => re.test(x)));
  journal.lu = journal.length;
  if (tolerer.length) verifier(toutes.length > erreurs.length, `${nom} : erreur attendue bien produite (${tolerer.join(", ")})`);
  verifier(!erreurs.length, `${nom} : console sans erreur${tolerer.length ? " (hors erreur attendue)" : ""}`, erreurs.join(" | "));
  verifier(!csp.length, `${nom} : aucune violation CSP`, csp.join(" | "));
  if (ko.length > koAvant) await capture(page, nom.replace(/[^\w-]+/g, "_"));
  await page.evaluate(() => { window.__csp = []; }).catch(() => {});
}
// Avant la fermeture d'un contexte : erreurs arrivées après la fin de son dernier parcours.
async function finContexte(nom, page, journal) {
  await auRepos(journal);
  const tardives = journal.slice(journal.lu);
  verifier(!tardives.length, `${nom} : aucune erreur tardive avant fermeture`, tardives.join(" | "));
}

// opts : { sansExtraits (data/encadrement/* en 404), vues (Set des URL demandées, sans paramètres) }.
async function nouveauContexte(browser, base, options = {}, opts = {}) {
  const ctx = await browser.newContext({ locale: "fr-FR", timezoneId: "Europe/Paris", serviceWorkers: "block", ...options });
  await ctx.addInitScript(() => {
    window.__csp = [];
    document.addEventListener("securitypolicyviolation", e => window.__csp.push(`${e.violatedDirective} ${e.blockedURI}`));
  });
  await ctx.route("**/*", route => gererRequete(route, base, opts).catch(e => { console.log(`   (route) ${e.message}`); return route.abort().catch(() => {}); }));
  return ctx;
}

// Dans la page : éléments les plus profonds qui dépassent le bord droit de la fenêtre (hors conteneurs à défilement local), pour
// nommer la cause d'un défilement horizontal.
function debordants() {
  const W = document.documentElement.clientWidth, out = [];
  const defileLocal = el => { for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) { const o = getComputedStyle(p).overflowX; if (o === "auto" || o === "scroll" || o === "hidden") return true; } return false; };
  for (const el of document.body.querySelectorAll("*")) {
    const r = el.getBoundingClientRect();
    if (!r.width || r.right <= W + 1 || defileLocal(el)) continue;
    if ([...el.children].some(c => c.getBoundingClientRect().right > W + 1)) continue; // un enfant déborde aussi : on garde le plus profond
    out.push(`${el.tagName.toLowerCase()}${el.id ? "#" + el.id : ""}${el.classList.length ? "." + [...el.classList].join(".") : ""} (+${Math.round(r.right - W)} px)`);
  }
  return out.slice(0, 8).join(", ");
}

// Dans la page : nombre de lignes de texte des pastilles Location / Validité du bloc « Meilleure correspondance » (hauteur intérieure
// divisée par la hauteur de ligne) et largeur du bloc. longs : pire cas mesuré avec les libellés les plus longs que produit
// js/rules.js (« Expiré depuis le 30 septembre 2024 »), texte des pastilles remplacé le temps de la mesure puis rétabli.
function lignesPastilles(longs) {
  const v = document.getElementById("verdict"), pils = [...v.querySelectorAll(".vrd-dl .vrd-pil")], avant = pils.map(p => p.innerHTML);
  if (longs) pils.forEach((p, i) => { [...p.childNodes].filter(n => !(n.nodeType === 1 && n.matches("svg, .vrd-ic"))).forEach(n => n.remove());
    p.append(["Location interdite depuis 2025", "Expiré depuis le 30 septembre 2024"][i] || ""); });
  const r = { bloc: Math.round(v.getBoundingClientRect().width), pil: pils.map(p => {
    const cs = getComputedStyle(p);
    return Math.round((p.getBoundingClientRect().height - parseFloat(cs.paddingTop) - parseFloat(cs.paddingBottom)) / parseFloat(cs.lineHeight));
  }) };
  if (longs) pils.forEach((p, i) => { p.innerHTML = avant[i]; });
  return r;
}
// Dans la page : cartes des résultats groupées par rangée (même haut) ; pour chaque rangée d'au moins deux cartes, écarts entre les
// cartes (haut, bas, haut de la rangée d'actions = cellule Favori, bas des liens).
function rangeesCartes() {
  const par = new Map();
  for (const tr of document.querySelectorAll("#res tbody tr[data-num]")) {
    const y = Math.round(tr.getBoundingClientRect().top);
    if (!par.has(y)) par.set(y, []);
    par.get(y).push(tr);
  }
  const ecart = xs => Math.round(Math.max(...xs) - Math.min(...xs));
  return [...par.values()].filter(r => r.length > 1).map(r => {
    const b = r.map(tr => ({ carte: tr.getBoundingClientRect(), fav: tr.querySelector('td[data-label="Favori"]').getBoundingClientRect(), liens: tr.querySelector('td[data-label="Liens"]').getBoundingClientRect() }));
    return { n: r.length, bas: ecart(b.map(x => x.carte.bottom)), actions: ecart(b.map(x => x.fav.top)), liens: ecart(b.map(x => x.liens.top)),
      pied: ecart(b.map(x => x.carte.bottom - x.liens.bottom)) };
  });
}

const texte = (page, sel) => page.$eval(sel, el => el.innerText.replace(/\s+/g, " ").trim()).catch(() => "");

(async () => {
  const srv = await demarrerServeur();
  const base = `http://127.0.0.1:${srv.address().port}/`;
  const browser = await chromium.launch({ headless: !VISIBLE, ...(process.env.CHROMIUM ? { executablePath: process.env.CHROMIUM } : {}) });
  let numero = "", numero2 = "", hashExemple = "", hashAdresse = "";
  try {
    const vues = new Set();
    const ctx = await nouveauContexte(browser, base, { viewport: { width: 1280, height: 900 } }, { vues });
    const page = await ctx.newPage();
    const journal = [];
    await surveiller(page, journal);

    // 1. Recherche autour d'une adresse (suggestion du géocodeur choisie dans la liste), puis tableau de résultats.
    await parcours("recherche par adresse", page, journal, async () => {
      await page.goto(base + "index.html#/dpe");
      await page.waitForSelector("#tabs a, #tabs button");
      verifier(await page.title() === "Retrouver un DPE — DPE Finder", "accueil : titre de la page", await page.title());
      await attendre(page, () => /mis à jour le \d\d\/\d\d\/\d{4}/.test(document.getElementById("piedMaj")?.textContent || ""));
      verifier(true, "pied de page : date des agrégats par commune (meta.json)");
      // Sonde de fraîcheur (js/fraicheur.js) : avertissement attendu selon meta.json (calculé avec la même fonction, même horloge).
      verifier(/<script src="js\/fraicheur\.js" defer><\/script>/.test(INDEX_HTML), "index.html charge js/fraicheur.js");
      {
        const { fraicheurDiagnostic } = require("../../js/fraicheur.js");
        const meta = JSON.parse(fs.readFileSync(path.join(FX, "communes", "meta.json"), "utf8"));
        const diag = fraicheurDiagnostic(meta, new Date()), attendu = diag.alertes.length > 0;
        // Fin du diagnostic de la page (data-fraicheur posé par fraicheurInit), puis présence ou absence de l'avertissement.
        await attendre(page, () => !!document.getElementById("pied")?.dataset.fraicheur);
        const etatPage = await page.$eval("#pied", p => p.dataset.fraicheur);
        const affiche = await page.$("#fraicheur") !== null;
        verifier(affiche === attendu && etatPage === diag.etat, `sonde de fraîcheur : avertissement ${attendu ? "affiché" : "absent"} (meta.json v${meta.v}, ${meta.genere}${meta.verifie ? `, contrôlé ${meta.verifie}` : ""})`);
      }
      // Accueil (sans critère) : promesse, zone de collage et exemple de résultat ; formulaire complet, carte et bandeau du parcours
      // masqués. « Retrouver le DPE » sans localisation lisible : formulaire rendu visible, erreur sous la localisation (aucune requête).
      await attendre(page, () => document.body.dataset.accueil === "1");
      verifier(await page.isVisible("#accTitre") && await page.isVisible("#annonce") && await page.isVisible("#accGo") && await page.isVisible("#accExBtn"),
        "accueil : promesse, zone de collage, « Retrouver le DPE » et exemple de résultat visibles");
      verifier(await page.isHidden("#map") && await page.isHidden("#go") && await page.isHidden("#f-loc") && await page.isHidden("#parcours"),
        "accueil : carte, formulaire complet et bandeau du parcours masqués");
      verifier(await page.$eval("#accGo", b => !b.disabled), "accueil : « Retrouver le DPE » actif une fois js/search.js exécuté");
      verifier((await page.$$eval("h1", hs => hs.length)) === 1, "accueil : un seul titre de niveau 1");
      verifier(!!(await page.$('#accExtension a[href^="extension.html"]')) &&!(await page.$('#accExtension a[href*="chrome.google"], #accExtension a[href*="addons.mozilla"]')),
        "accueil : bandeau de l'extension vers extension.html (aucun lien de magasin)");
      await page.fill("#annonce", "Appartement de 45 m², DPE D (210 kWh/m²/an), GES 30 kg");
      await page.click("#accGo");
      await attendre(page, () => document.body.dataset.accueil !== "1" && document.getElementById("f-loc").getAttribute("aria-invalid") === "true");
      verifier(await page.isVisible("#f-loc") && await page.isVisible("#map") && await page.inputValue("#f-conso") === "210",
        "accueil : « Retrouver le DPE » sans commune → formulaire rempli, erreur sous la localisation");
      await page.goto(base + "index.html#/"); // hash inconnu → #/dpe sans critère : retour à l'accueil
      await attendre(page, () => document.body.dataset.accueil === "1");
      await page.fill("#annonce", "");
      await page.click("#accManuel");
      await attendre(page, () => document.body.dataset.accueil !== "1");
      verifier(await page.isVisible("#f-loc") && await page.isVisible("#go") && await page.isVisible("#map") && await page.isHidden("#accTitre")
        && await page.evaluate(() => document.activeElement && document.activeElement.id === "f-loc"),
        "accueil : « Saisir les critères à la main » → formulaire complet et carte, focus sur la localisation");
      // « ← Retour à l'accueil » en tête du formulaire (aucune recherche lancée) : retour à l'accueil, focus sur la zone de collage,
      // adresse inchangée (#/dpe, aucune entrée d'historique).
      const histAvant = await page.evaluate(() => history.length);
      verifier(await page.isVisible("#accRetour"), "saisie à la main : « ← Retour à l'accueil » affiché en tête du formulaire");
      await page.click("#accRetour");
      await attendre(page, () => document.body.dataset.accueil === "1");
      verifier(await page.isVisible("#accTitre") && await page.isHidden("#f-loc") && await page.isHidden("#accRetour")
        && await page.evaluate(() => document.activeElement && document.activeElement.id === "annonce"),
        "« ← Retour à l'accueil » → accueil rétabli, focus sur la zone de collage");
      verifier(await page.evaluate(() => location.hash) === "#/dpe" && await page.evaluate(() => history.length) === histAvant,
        "« ← Retour à l'accueil » : adresse #/dpe inchangée, aucune entrée d'historique ajoutée");
      await page.click("#accManuel");
      await attendre(page, () => document.body.dataset.accueil !== "1");
      // Bandeau du parcours « J'ai une annonce » : étape 1, puis bouton « trouver le DPE » une fois l'annonce collée.
      await attendre(page, () => { const b = document.getElementById("parcours"); return b && !b.hidden && b.offsetParent !== null && /étape 1 sur 4/.test(b.innerText); });
      verifier(/Coller une annonce/.test(await texte(page, "#parcours")), "bandeau de parcours : étape 1, invitation à coller une annonce");
      await page.fill("#annonce", "Appartement T2 de 45 m² à Lille, DPE D, 210 000 €");
      await attendre(page, () => /Étape suivante : trouver le DPE/.test(document.getElementById("parcours")?.innerText || ""));
      verifier(true, "bandeau de parcours : annonce collée → « trouver le DPE »");
      await page.fill("#annonce", "");
      await attendre(page, () => /Coller une annonce/.test(document.getElementById("parcours")?.innerText || ""));
      // Grand écran : onglets sur une ligne, bouton « Menu » (mobile) absent.
      const navB = await page.evaluate(() => ({ lignes: new Set([...document.querySelectorAll("#tabs > a, #tabs > .tabpro")].map(e => Math.round(e.getBoundingClientRect().top))).size,
        bouton: document.getElementById("navBtn").offsetParent !== null }));
      verifier(navB.lignes === 1 && !navB.bouton, "grand écran : onglets sur une ligne, sans bouton « Menu »", JSON.stringify(navB));
      // Menu « Outils pro » : bouton de divulgation, Prospection et Passoires.
      verifier(await page.getAttribute("#proMenuBtn", "aria-expanded") === "false" && await page.isHidden("#proMenu"), "Outils pro : menu fermé par défaut");
      await page.click("#proMenuBtn");
      const menu = await texte(page, "#proMenu");
      verifier(await page.getAttribute("#proMenuBtn", "aria-expanded") === "true" && await page.isVisible("#proMenu") && /Prospection/.test(menu) && /Passoires/.test(menu),
        "Outils pro : menu ouvert (Prospection, Passoires), aria-expanded", menu.slice(0, 200));
      await page.click("#proMenuBtn");
      verifier(await page.isHidden("#proMenu"), "Outils pro : menu refermé");
      await page.click("#f-geo summary");
      await page.fill("#f-adr", ADRESSE);
      await page.waitForSelector("#f-adrList li[role=option]", { timeout: DELAI });
      await page.click("#f-adrList li[data-i='0']");
      verifier(await page.inputValue("#f-lat") !== "" && await page.inputValue("#f-lon") !== "", "suggestion d'adresse choisie : coordonnées retenues");
      verifier(await page.$eval("#go", b => !b.disabled), "bouton « Rechercher » actif une fois js/search.js exécuté (n4)");
      await page.click("#go");
      await page.waitForSelector("#res tbody tr[data-num]", { timeout: DELAI });
      const n = await page.$$eval("#res tbody tr[data-num]", trs => trs.length);
      verifier(n > 0, `résultats autour de l'adresse (${n} lignes)`);
      verifier(await page.isHidden("#accTitre") && await page.isVisible("#map"), "résultats : accueil masqué, carte affichée");
      verifier(await page.isHidden("#accRetour"), "résultats : « ← Retour à l'accueil » retiré une fois la recherche lancée");
      verifier(new URL(page.url()).search === "", "recherche sans rechargement de la page (pas de ?loc=…)", page.url());
      verifier(/^#\/dpe\?.*adr=.*lat=.*lon=/.test(new URL(page.url()).hash), "recherche inscrite dans le lien (adresse, coordonnées)", page.url());
      // Sans valeur à comparer (adresse seule) : aucune meilleure correspondance, donc pas de bloc qui l'affirmerait.
      verifier(await page.$eval("#verdict", b => b.hidden && !b.innerHTML.trim()) && !(await page.$("#res tbody tr.best")),
        "recherche par adresse : pas de bloc « Meilleure correspondance » sans confiance");
      const nums = await page.$$eval("#res tbody tr[data-num]", trs => trs.map(t => t.dataset.num));
      numero = nums[0]; numero2 = nums[1] || "";
      hashAdresse = new URL(page.url()).hash; // rejouée en « recherche suivante » (7 sexies)
    });

    // 2. Fiche : ouverture depuis le tableau, puis chacun des onglets.
    await parcours("fiche", page, journal, async () => {
      if (!numero) throw new Error("aucun résultat de recherche : fiche non testée");
      await page.click(`#res tbody tr[data-num="${numero}"] td:nth-child(2)`);
      await attendre(page, n => location.hash === "#/bien/" + encodeURIComponent(n) && !document.getElementById("detail").hidden
        && document.getElementById("dTitle").textContent.trim() !== "", numero);
      verifier(true, `fiche ouverte (${numero})`);
      verifier(/Fiche DPE|—/.test(await page.title()), "fiche : titre de la page", await page.title());
      const onglets = await page.$$eval("#dTabs button[data-tab]", bs => bs.map(b => b.dataset.tab));
      verifier(onglets.length === 7, `7 onglets (${onglets.join(", ")})`);
      for (const o of onglets) {
        await page.click(`#dt-${o}`);
        try {
          await attendre(page, o => {
            const b = document.getElementById("dt-" + o), p = document.getElementById("dp-" + o);
            if (!b || b.getAttribute("aria-selected") !== "true" || !p || p.hidden) return false;
            const t = p.innerText.replace(/\s+/g, " ").trim();
            return t.length > 40 && !/Chargement|chargement en cours|Recherche en cours/.test(t);
          }, o);
          verifier(true, `onglet « ${o} » affiché et chargé`);
        } catch (e) {
          verifier(false, `onglet « ${o} » affiché et chargé`, (await texte(page, `#dp-${o}`)).slice(0, 300) || e.message);
        }
      }
      // Mode simple (défaut) / détaillé, onglet Marché : blocs « Détails » repliés, puis tous dépliés, puis repliés de nouveau.
      await page.click("#dt-marche");
      await attendre(page, () => document.querySelectorAll("#dp-marche details.mdet").length > 0);
      const etat = () => page.evaluate(() => ({ detail: document.body.dataset.detail || "", presse: document.querySelector("#dp-marche .mdet-bascule")?.getAttribute("aria-pressed"),
        ouverts: [...document.querySelectorAll("#dp-marche details.mdet")].filter(d => d.open).length, total: document.querySelectorAll("#dp-marche details.mdet").length }));
      const e0 = await etat();
      verifier(e0.detail === "" && e0.presse === "false" && e0.ouverts === 0, "mode simple par défaut : blocs « Détails » repliés", JSON.stringify(e0));
      await page.click("#dp-marche .mdet-bascule");
      const e1 = await etat();
      verifier(e1.detail === "1" && e1.presse === "true" && e1.ouverts === e1.total, `mode détaillé : ${e1.total} blocs dépliés, bouton pressé`, JSON.stringify(e1));
      await page.click("#dp-marche .mdet-bascule");
      const e2 = await etat();
      verifier(e2.detail === "" && e2.presse === "false" && e2.ouverts === 0, "retour au mode simple", JSON.stringify(e2));
    });

    // 3. Comparateur de biens (2 fiches rechargées par numéro).
    await parcours("comparateur de biens", page, journal, async () => {
      if (!numero2) throw new Error("moins de 2 résultats : comparateur non testé");
      await page.goto(base + `index.html#/comparer?ids=${encodeURIComponent(numero)},${encodeURIComponent(numero2)}`);
      await attendre(page, ([a, b]) => { const t = document.getElementById("favView").innerText; return t.includes(a) && t.includes(b); }, [numero, numero2]);
      verifier(true, "comparateur : les 2 biens affichés");
    });

    // 4. Estimer : adresse à Lille, appartement de 45 m².
    await parcours("Estimer", page, journal, async () => {
      const q = new URLSearchParams({ adresse: "40 Rue de Béthune 59800 Lille", lat: LILLE.lat, lon: LILLE.lon, insee: LILLE.insee, type: "A", surf: "45" });
      await page.goto(base + "index.html#/estimer?" + q);
      await attendre(page, () => { const o = document.getElementById("estOut"); return o && !o.hidden && /\d[\d  ]* €/.test(o.innerText); });
      const t = await texte(page, "#estOut");
      verifier(/€\/m²|€ ?\/ ?m²/.test(t), "Estimer : prix au m² et estimation affichés", t.slice(0, 300));
      // Lien de l'extension, annonce « énergie D, GES E » : étiquette réelle E retenue, lettre affichée rappelée sous le champ
      q.set("etiq", "D"); q.set("etiqGes", "E");
      await page.goto(base + "index.html#/estimer?" + q);
      await attendre(page, () => document.getElementById("estEtiq")?.value === "E" && !document.getElementById("estEtiqNote").hidden);
      const note = await texte(page, "#estEtiqNote");
      verifier(/^Annonce : D affichée, E réelle \(GES E\)\./.test(note), "Estimer : étiquette D/E normalisée en E, lettre affichée visible", note);
      await attendre(page, () => /etiq=D&etiqGes=E/.test(location.hash) || !document.getElementById("estOut").hidden);
      await page.selectOption("#estEtiq", "B");
      await attendre(page, () => document.getElementById("estEtiqNote").hidden);
      verifier(await page.isHidden("#estEtiqNote"), "Estimer : étiquette choisie à la main, correction de l'annonce retirée");
    });

    // 5. Investir à Lille : encadrement des loyers (plafond, zone d'après la position) et rendement.
    await parcours("Investir (Lille, encadrement)", page, journal, async () => {
      const q = new URLSearchParams({ insee: LILLE.insee, surf: "45", prix: "210000", lat: LILLE.lat, lon: LILLE.lon });
      await page.goto(base + "index.html#/investir?" + q);
      await attendre(page, () => /Plafond/.test(document.getElementById("invEnc")?.innerText || "") && /[Rr]endement/.test(document.getElementById("invOut")?.innerText || ""));
      const enc = await texte(page, "#invEnc"), out = await texte(page, "#invOut");
      verifier(/Plafond/.test(enc) && /Zone|zone/.test(enc), "Investir : plafond d'encadrement et zone", enc.slice(0, 400));
      verifier(/[Rr]endement brut/.test(out) && /€/.test(out), "Investir : loyer et rendement", out.slice(0, 400));
      // Extrait d'encadrement publié avec le site lu en priorité : ni loyers-reference.csv (6 Mo) ni zonages.geojson à la source.
      verifier(vues.has("/data/encadrement/index.json") && vues.has("/data/encadrement/lille.json"), "Investir : extrait d'encadrement du site lu (index.json, lille.json)");
      verifier(![...vues].some(u => /loyers-reference\.csv|zonages\.geojson/.test(u)), "Investir : gros fichiers de Loyer Conforme non téléchargés",
        [...vues].filter(u => /loyerconforme/.test(u)).join(" | "));
      // Lien de l'extension, annonce « énergie D, GES E » : étiquette E, alerte de location (2034) avec la correction signalée
      q.set("etiq", "D"); q.set("etiqGes", "E");
      await page.goto(base + "index.html#/investir?" + q);
      await attendre(page, () => /Étiquette E/.test(document.getElementById("invOut")?.innerText || ""));
      const al = await texte(page, "#invOut .inv-alert"), note = await texte(page, "#invEtiqNote");
      verifier(await page.$eval("#invEtiq", e => e.value) === "E" && /^Annonce : D affichée, E réelle \(GES E\)/.test(note), "Investir : étiquette D/E normalisée en E, lettre affichée visible", note);
      verifier(/^Étiquette E \(D affichée, E réelle \(GES E\)\) :/.test(al) && /2034/.test(al), "Investir : alerte de location sur E (2034), correction signalée", al);
      verifier(/etiq=D&etiqGes=E/.test(await page.evaluate(() => location.hash)), "Investir : lettre affichée et classe GES gardées dans l'adresse");
    });

    // 6. Commune : Lille.
    await parcours("Commune", page, journal, async () => {
      await page.goto(base + `index.html#/commune?insee=${LILLE.insee}&type=A`);
      await attendre(page, () => { const t = document.getElementById("comView")?.innerText || ""; return /Lille/.test(t) && /Prix médian/i.test(t) && /€ ?\/ ?m²/.test(t); });
      const t = await texte(page, "#comView");
      verifier(/Valeur verte/i.test(t), "Commune : valeur verte affichée", t.slice(0, 300));
      verifier(/Prix au m² par section cadastrale|section cadastrale/i.test(t), "Commune : carte par section cadastrale", t.slice(0, 300));
      verifier(/Lille — DPE Finder|Lille/.test(await page.title()), "Commune : nom dans le titre de la page", await page.title());
      verifier(true, "Commune : marché de Lille affiché");
      // Outils pro → Passoires : bloc replié de la vue Commune ouvert et amené à l'écran.
      verifier(!(await page.$eval("#comPassoiresDet", d => d.open)), "Commune : bloc « Outils pro : passoires » replié par défaut");
      await page.click("#proMenuBtn");
      await page.click("#proMenu a[data-pro='passoires']");
      await attendre(page, () => document.getElementById("comPassoiresDet")?.open === true && /Lille/.test(document.getElementById("comView")?.innerText || ""));
      verifier(await page.isHidden("#proMenu"), "Outils pro → Passoires : bloc ouvert dans la vue Commune, menu refermé");
    });

    // 7. Comparateur de communes : Lille et Villeneuve-d'Ascq.
    await parcours("comparateur de communes", page, journal, async () => {
      await page.goto(base + "index.html#/communes?insee=59350,59009");
      await attendre(page, () => { const t = document.getElementById("ccmView").innerText; return /Lille/.test(t) && /Villeneuve/.test(t) && /€/.test(t); });
      verifier(true, "comparateur : Lille et Villeneuve-d'Ascq comparées");
    });

    // 7 bis. Prospection : boutons d'étiquettes (sans recherche, donc sans réseau).
    await parcours("Prospection : étiquettes", page, journal, async () => {
      await page.goto(base + "index.html#/prospection");
      await attendre(page, () => document.querySelectorAll("#proForm input[name=etiq]").length === 7);
      const cochees = () => page.evaluate(() => [...document.querySelectorAll("#proForm input[name=etiq]:checked")].map(c => c.value).join(""));
      verifier(await cochees() === "ABCDEFG", "Prospection : toutes les étiquettes cochées par défaut", await cochees());
      await page.click("#proPass");
      verifier(await cochees() === "FG", "Prospection : « Passoires F et G » coche F et G", await cochees());
      await page.click("#proAll");
      verifier(await cochees() === "ABCDEFG", "Prospection : « Toutes les étiquettes » coche les 7 cases", await cochees());
    });
    // 7 ter. Recherche : étiquettes énergie / GES incohérentes (énergie D meilleure que GES E) signalées sous les étiquettes, sans
    //        recherche (donc sans réseau) ; avertissement retiré pour un couple cohérent.
    await parcours("Recherche : étiquettes incohérentes", page, journal, async () => {
      await page.goto(base + "index.html#/dpe");
      await page.click("#accManuel"); // accueil (sans critère) : formulaire complet affiché à la demande
      await page.waitForSelector(".seg[data-mode=expert]");
      await page.click(".seg[data-mode=expert]"); // étiquettes : champs du mode expert
      await page.waitForSelector("#f-etiq");
      await page.selectOption("#f-etiq", "D");
      await page.selectOption("#f-etiqGes", "E");
      await attendre(page, () => !document.getElementById("f-etiqWarn").hidden);
      const msg = await texte(page, "#f-etiqWarn");
      verifier(await page.isVisible("#f-etiqWarn") && msg === "Annonce incohérente : énergie D meilleure que GES E ; depuis juillet 2021 l'étiquette du DPE est la plus mauvaise des deux : recherche en E (si c'est le GES de l'annonce qui est faux, le DPE du bien peut manquer).",
        "recherche : énergie D / GES E signalé (recherche en E)", msg);
      await page.selectOption("#f-etiq", "E");
      await page.selectOption("#f-etiqGes", "D");
      await attendre(page, () => document.getElementById("f-etiqWarn").hidden);
      verifier(await page.isHidden("#f-etiqWarn"), "recherche : énergie E / GES D cohérent, pas d'avertissement");
      await page.selectOption("#f-etiq", ""); await page.selectOption("#f-etiqGes", "");
    });
    // 7 quater. Accueil : la carte « Exemple de résultat » charge l'exemple intégré (Lyon 3e) ; l'accueil laisse place au formulaire,
    //           à la carte (mesurée une fois visible) et aux résultats.
    await parcours("Accueil : exemple de résultat", page, journal, async () => {
      await page.goto(base + "index.html#/favoris");
      await page.goto(base + "index.html#/dpe");
      await attendre(page, () => document.body.dataset.accueil === "1");
      await page.click("#accExBtn");
      await page.waitForSelector("#res tbody tr[data-num]", { timeout: DELAI });
      const etat = await page.evaluate(() => ({ accueil: document.body.dataset.accueil, hash: location.hash, carte: document.getElementById("map").getBoundingClientRect().width,
        taille: map.getSize().x, adr: document.querySelector("#res tbody tr[data-num]").innerText }));
      hashExemple = etat.hash; // recherche dont les réponses sont enregistrées : rejouée en lien direct (8 bis)
      verifier(etat.accueil !== "1" && /loc=69003/.test(etat.hash) && /conso=531/.test(etat.hash), "exemple : recherche inscrite dans le lien, accueil retiré", JSON.stringify(etat));
      verifier(etat.carte > 0 && Math.abs(etat.taille - etat.carte) <= 2, "exemple : carte Leaflet mesurée à sa taille visible", JSON.stringify(etat));
      verifier(/Deruelle/.test(etat.adr) && /Très probable/.test(etat.adr), "exemple : 3 boulevard Eugène Deruelle, « Très probable » (valeurs de la carte d'accueil)", etat.adr.slice(0, 200));
      verifier(await page.isHidden("#accExBtn") && await page.isVisible("#go"), "exemple : formulaire complet affiché, exemple de l'accueil masqué");
      verifier(await page.evaluate(() => document.activeElement && document.activeElement.id === "example"), "exemple : focus conservé sur un bouton visible (« Essayer avec un exemple »)");
      // Bloc « Meilleure correspondance » (js/search.js, renderVerdict) : mêmes valeurs que la ligne marquée du tableau.
      const v = await page.evaluate(() => {
        const box = document.getElementById("verdict"), tr = document.querySelector("#res tbody tr.best");
        const cell = l => tr && tr.querySelector(`td[data-label="${l}"]`).innerText.replace(/\s+/g, " ").trim();
        return { visible: !!box && !box.hidden && box.offsetParent !== null, titre: box && box.querySelector("h2")?.textContent || "",
          section: box && box.tagName === "SECTION" && box.getAttribute("aria-labelledby") === "vrdSur vrdTitre",
          echelle: box && box.querySelector(".vrd-echelle")?.getAttribute("aria-label") || "", on: box && box.querySelector(".vrd-barre.on")?.textContent || "",
          texte: box ? box.innerText.replace(/\s+/g, " ") : "", num: tr && tr.dataset.num, conso: cell("Conso"), ges: cell("GES"), date: cell("Établi le"),
          ecartes: document.getElementById("resEcartes")?.innerText.replace(/\s+/g, " ").trim() || "", statut: document.getElementById("status").textContent };
      });
      verifier(v.visible && v.section && /Deruelle/.test(v.titre), "exemple : bloc « Meilleure correspondance » (section titrée) avec l'adresse", JSON.stringify(v).slice(0, 400));
      verifier(/^Étiquette énergie G, 531 kWh\/m²\/an$/.test(v.echelle) && /^G · 531 kWh\/m²\/an$/.test(v.on.trim()) && /Très probable/.test(v.texte),
        "exemple : classe G et 531 kWh/m²/an en texte sur l'échelle A → G, confiance « Très probable »", `${v.echelle} | ${v.on}`);
      verifier(v.num && v.texte.includes(v.num) && v.conso.startsWith("531") && /\b21 kg CO₂\/m²\/an/.test(v.texte) && v.ges.includes("21") && v.texte.includes(v.date),
        "exemple : bloc et ligne du tableau cohérents (n° ADEME, conso, GES, date)", JSON.stringify({ num: v.num, conso: v.conso, ges: v.ges, date: v.date }));
      verifier(/^5 autres DPE écartés/.test(v.ecartes) && /5 autres écartés/.test(v.statut), "exemple : DPE écartés annoncés dans le statut et détaillés dans un bloc", `${v.statut} | ${v.ecartes}`);
      // En-têtes affichés seulement : à 1280 px (liste d'environ 830 px), tableau allégé sans Construit ni Établi le (css/resultats.css).
      const entetes = await page.evaluate(() => ({ h: [...document.querySelectorAll("#res thead th")].filter(th => th.offsetParent !== null).map(th => Math.round(th.getBoundingClientRect().height)),
        // Nombre de lignes du libellé visible (texte hors .sr) : bas distincts des fragments de texte ; 1 = une seule ligne
        lignes: [...document.querySelectorAll("#res thead th")].filter(th => th.offsetParent !== null).map(th => {
          const bas = new Set(), w = document.createTreeWalker(th, NodeFilter.SHOW_TEXT);
          for (let n = w.nextNode(); n; n = w.nextNode()) {
            if (!n.textContent.trim() || n.parentElement.closest(".sr")) continue;
            const r = document.createRange(); r.selectNodeContents(n);
            for (const x of r.getClientRects()) bas.add(Math.round(x.bottom));
          }
          return bas.size; }),
        defile: document.querySelector(".tbl").scrollWidth - document.querySelector(".tbl").clientWidth,
        tri: [...document.querySelectorAll("#res th .sortbtn")].filter(b => b.offsetParent !== null).map(b => Math.round(b.getBoundingClientRect().height)) }));
      verifier(entetes.lignes.every(n => n === 1) && Math.max(...entetes.h) <= 56 && entetes.defile <= 1 && entetes.tri.every(h => h >= 24),
        "tableau : en-têtes sur une ligne, boutons de tri ≥ 24 px, pas de défilement horizontal à 1280 px", JSON.stringify(entetes));
      // Favori depuis le bloc : bouton de la ligne synchronisé (favRefreshButtons), libellé visible mis à jour ; état rétabli ensuite.
      await page.click("#verdict .vrd-fav");
      const fav = await page.evaluate(() => ({ bloc: document.querySelector("#verdict .vrd-fav").getAttribute("aria-pressed"), tx: document.querySelector("#verdict .vrd-fav .tx").textContent,
        ligne: document.querySelector("#res tbody tr.best button[data-fav]").getAttribute("aria-pressed") }));
      await page.click("#verdict .vrd-fav");
      verifier(fav.bloc === "true" && fav.ligne === "true" && fav.tx === "Retirer des favoris", "exemple : « Ajouter aux favoris » du bloc coche aussi la ligne", JSON.stringify(fav));
      const est = await page.getAttribute("#verdict a.vrd-estimer", "href");
      verifier(/^#\/estimer\?/.test(est || "") && /surf=32\.5/.test(est) && /etiq=G/.test(est), "exemple : « Estimer le prix de ce bien » ouvre Estimer prérempli (surface, étiquette)", est);
      // Tableau : pastilles courtes Location / Validité, libellé complet en title et pour les lecteurs d'écran ; pastilles longues des cartes masquées.
      const pil = await page.evaluate(() => {
        const td = l => document.querySelector(`#res tbody tr.best td[data-label="${l}"]`);
        const court = l => td(l).querySelector(".pil-court .bdg"), long = l => td(l).querySelector(".vrd-pil.m");
        const visible = el => [...el.childNodes].filter(n => !(n.classList && n.classList.contains("sr"))).map(n => n.textContent).join("").trim(); // hors .sr
        return ["Location", "Validité"].map(l => ({ l, vu: visible(court(l)), title: court(l)?.getAttribute("title") || "", sr: court(l)?.querySelector(".sr")?.textContent || "",
          long: !!long(l) && long(l).offsetParent === null }));
      });
      verifier(pil.every(p => /^(Interdit|Bientôt|Autorisé|Valide|Expiré|\?)$/.test(p.vu) && p.title && p.sr.includes(p.title.split(" — ")[0]) && p.long),
        "tableau : pastilles Location / Validité courtes, libellé complet en title et pour les lecteurs d'écran", JSON.stringify(pil));
    });
    // 7 quinquies. Largeurs intermédiaires (formulaire à gauche, colonne des résultats étroite jusqu'à environ 1350 px) : jamais de
    //              défilement horizontal du tableau ni de la page ; cartes, tableau allégé ou complet selon la largeur de la liste.
    await parcours("Résultats : largeurs intermédiaires", page, journal, async () => {
      // 814, 1190, 1350 : liste d'environ 740 et 900 px (seuils) ; 1256, 1310 : bloc d'environ 806 et 860 px (seuil « vrd »)
      for (const w of [768, 814, 900, 1024, 1100, 1190, 1256, 1280, 1310, 1350, 1366]) {
        await page.setViewportSize({ width: w, height: 900 });
        const m = await attendre(page, w0 => innerWidth === w0, w).then(() => page.evaluate(() => {
          const t = document.querySelector(".res-liste > .tbl"), vis = s => [...document.querySelectorAll(s)].filter(e => e.offsetParent !== null).length;
          return { tbl: t.scrollWidth - t.clientWidth, page: document.documentElement.scrollWidth - document.documentElement.clientWidth, liste: t.clientWidth,
            mode: getComputedStyle(document.querySelector("#res tbody tr")).display, th: vis("#res thead th"), tri: document.querySelector(".sortbar").offsetParent !== null };
        }));
        const attendu = m.liste < 740 ? "grid" : "table-row";
        verifier(m.tbl <= 1 && m.page <= 1 && m.mode === attendu && (m.mode === "grid" || m.th === (m.liste < 900 ? 10 : 12)) && m.tri === m.liste < 900,
          `${w} px : liste de ${m.liste} px sans défilement horizontal (${m.mode === "grid" ? "cartes" : m.th === 12 ? "tableau complet" : "tableau allégé, menu « Trier par »"})`, JSON.stringify(m));
        // Bloc « Meilleure correspondance » (conteneur de requêtes « vrd », css/resultats.css) : pastilles Location / Validité sur
        // deux lignes au plus, quelle que soit la largeur de la colonne des résultats.
        const v = await page.evaluate(lignesPastilles), vl = await page.evaluate(lignesPastilles, true);
        verifier(v.pil.length === 2 && [...v.pil, ...vl.pil].every(n => n >= 1 && n <= 2), `${w} px : bloc de ${v.bloc} px, pastilles Location / Validité sur deux lignes au plus (libellés de l'exemple et les plus longs)`,
          JSON.stringify({ ...v, longs: vl.pil }));
      }
      await page.setViewportSize({ width: 1280, height: 900 });
    });
    // 7 sexies. Recherche suivante : pendant la requête, rien de la recherche précédente n'est présenté comme son résultat (bloc
    //           « Meilleure correspondance », DPE écartés, export masqués ; tableau estompé, aria-busy) ; en échec, la liste est vidée.
    await parcours("Recherche suivante : en cours puis échec", page, journal, async () => {
      if (!hashAdresse || !hashExemple) throw new Error("recherches de référence absentes : parcours non testé");
      verifier(await page.isVisible("#verdict") && await page.isVisible("#resEcartes"), "exemple affiché avant la recherche suivante (bloc, DPE écartés)");
      let lacher, mode = "retenir";
      const verrou = new Promise(r => { lacher = r; });
      const ademe = /^https:\/\/data\.ademe\.fr\//;
      await page.route(ademe, async route => {
        if (mode === "echec") return route.fulfill({ status: 503, headers: { "access-control-allow-origin": "*" }, contentType: "text/plain", body: "" });
        await verrou; return route.fallback(); // réponse enregistrée (route du contexte), une fois l'état « en cours » relevé
      });
      try {
        await page.evaluate(h => { location.hash = h; }, hashAdresse);
        await attendre(page, () => /en cours/.test(document.getElementById("status").textContent));
        await attendre(page, () => Number(getComputedStyle(document.getElementById("res")).opacity) < 1, undefined, 2000).catch(() => {}); // fondu de 0,2 s
        const enCours = await page.evaluate(() => ({ verdict: !document.getElementById("verdict").hidden, ecartes: !document.getElementById("resEcartes").hidden,
          resBar: !document.getElementById("resBar").hidden, busy: document.getElementById("res").getAttribute("aria-busy"), estompe: Number(getComputedStyle(document.getElementById("res")).opacity) < 1,
          best: [...document.querySelectorAll("#res .bdg.best")].some(b => b.offsetParent !== null), statut: document.getElementById("status").textContent }));
        verifier(!enCours.verdict && !enCours.ecartes && !enCours.resBar && !enCours.best && enCours.busy === "true" && enCours.estompe,
          "recherche en cours : bloc, DPE écartés, export et pastille « Meilleure correspondance » de la précédente masqués, tableau estompé (aria-busy)", JSON.stringify(enCours));
        // Recherche abandonnée (retour arrière vers la liste chargée, js/router.js) : la liste précédente revient entière.
        await page.evaluate(() => history.back());
        await attendre(page, () => !document.getElementById("res").hasAttribute("aria-busy") && !document.getElementById("verdict").hidden);
        const retour = await page.evaluate(() => ({ ecartes: !document.getElementById("resEcartes").hidden, resBar: !document.getElementById("resBar").hidden,
          estompe: document.getElementById("res").classList.contains("attente"), statut: document.getElementById("status").textContent }));
        verifier(retour.ecartes && retour.resBar && !retour.estompe && /écartés/.test(retour.statut), "recherche abandonnée : liste précédente rétablie (bloc, DPE écartés, export)", JSON.stringify(retour));
        lacher(); // la réponse périmée arrive : ignorée (jeton)
        await page.evaluate(h => { location.hash = h; }, hashAdresse);
        // Recherche par adresse : sans meilleure correspondance, donc sans bloc (le bloc affiché est encore celui de l'exemple)
        await attendre(page, () => !document.getElementById("res").hasAttribute("aria-busy") && document.getElementById("verdict").hidden
          && document.querySelectorAll("#res tbody tr[data-num]").length > 1);
        const apres = await page.evaluate(() => ({ verdict: !document.getElementById("verdict").hidden, estompe: document.getElementById("res").classList.contains("attente"),
          resBar: !document.getElementById("resBar").hidden }));
        verifier(!apres.verdict && !apres.estompe && apres.resBar, "nouveaux résultats : tableau rétabli, pas de bloc sans meilleure correspondance", JSON.stringify(apres));
        // Échec de la recherche suivante (API indisponible) : ni bloc, ni lignes de la recherche précédente sous le message d'erreur.
        mode = "echec";
        await page.evaluate(h => { location.hash = h; }, hashExemple);
        await attendre(page, () => /^Erreur/.test(document.getElementById("status").textContent));
        const echec = await page.evaluate(() => ({ verdict: !document.getElementById("verdict").hidden, ecartes: !document.getElementById("resEcartes").hidden,
          table: !document.getElementById("res").hidden, lignes: document.querySelectorAll("#res tbody tr").length, busy: document.getElementById("res").hasAttribute("aria-busy"),
          reessayer: [...document.querySelectorAll("#actions button")].some(b => b.textContent === "Réessayer"), statut: document.getElementById("status").textContent }));
        verifier(!echec.verdict && !echec.ecartes && !echec.table && !echec.lignes && !echec.busy && echec.reessayer,
          "recherche en échec : liste précédente retirée, message d'erreur et « Réessayer »", JSON.stringify(echec));
      } finally { lacher(); await page.unroute(ademe); }
      await page.click("#actions button");
      await attendre(page, () => !document.getElementById("verdict").hidden && document.querySelectorAll("#res tbody tr[data-num]").length > 0);
      verifier(await page.isVisible("#resEcartes"), "« Réessayer » : exemple rechargé (bloc et DPE écartés)");
    }, { tolerer: [/503/] });
    // 7 septies. Cartes en deux colonnes (liste de 612 à 739 px) : cartes d'une rangée de même hauteur, rangées d'actions (étoile,
    //            Fiche, DPE officiel, Carte) alignées en bas des cartes ; recherche autour de l'adresse (plusieurs résultats).
    await parcours("Cartes : rangées d'actions alignées", page, journal, async () => {
      if (!hashAdresse) throw new Error("recherche par adresse absente : parcours non testé");
      await page.evaluate(h => { location.hash = h; }, hashAdresse);
      // Recherche par adresse : sans meilleure correspondance, donc sans bloc (celui de l'exemple affiché avant disparaît)
      await attendre(page, h => location.hash === h && document.getElementById("verdict").hidden && !document.getElementById("res").hasAttribute("aria-busy")
        && document.querySelectorAll("#res tbody tr[data-num]").length > 3, hashAdresse);
      for (const w of [768, 1100]) { // listes de 694 et 650 px
        await page.setViewportSize({ width: w, height: 900 });
        await attendre(page, w0 => innerWidth === w0, w);
        const r = await page.evaluate(rangeesCartes);
        const ko = r.filter(x => x.n !== 2 || x.bas > 1 || x.actions > 1 || x.liens > 1 || x.pied > 1);
        verifier(r.length >= 2 && !ko.length, `${w} px : cartes deux par rangée (${r.length} rangées), même hauteur, rangées d'actions alignées en bas`,
          JSON.stringify(ko.length ? ko.slice(0, 4) : r.slice(0, 2)));
      }
      await page.setViewportSize({ width: 1280, height: 900 });
    });
    // 7 octies. Navigateur sans requêtes de conteneur (Safari < 16, Firefox < 110), émulé : css/resultats.css servie telle qu'il la lit
    //           (scripts/qa/sans-conteneur.js : blocs @container et déclarations container retirés, @supports not rendu vrai).
    //           Cartes jusqu'à 700 px d'écran, au-delà tableau complet défilant dans sa boîte (jamais la page) ; pastilles du bloc
    //           sur deux lignes au plus.
    await parcours("Repli sans requêtes de conteneur", page, journal, async () => {
      if (!hashExemple) throw new Error("exemple absent : parcours non testé");
      const feuille = /\/css\/resultats\.css(\?.*)?$/;
      await page.route(feuille, async route => { const r = await route.fetch(); return route.fulfill({ response: r, body: sansRequetesConteneur(await r.text()) }); });
      try {
        await page.evaluate(h => { location.hash = h; }, hashExemple);
        await page.reload();
        await page.waitForSelector("#res tbody tr[data-num]", { timeout: DELAI });
        await attendre(page, () => !document.getElementById("verdict").hidden);
        const regles = await page.evaluate(() => [...document.styleSheets].filter(s => /\/css\/resultats\.css/.test(s.href || "")).map(s => {
          let n = 0, cartes = 0;
          const tour = rs => { for (const r of rs) { if (r.constructor.name === "CSSContainerRule") n++; if (r.constructor.name === "CSSStyleRule" && /^#res tr \{ display: grid;/.test(r.cssText)) cartes++; if (r.cssRules) tour(r.cssRules); } };
          tour(s.cssRules); return { conteneur: n, cartes }; }));
        verifier(regles.length === 1 && regles[0].conteneur === 0 && regles[0].cartes === 1, "repli : feuille des résultats sans aucune règle @container (émulation), cartes dans le seul repli", JSON.stringify(regles));
        for (const w of [390, 700, 701, 1024, 1100, 1256, 1330, 1350]) { // 1330 / 1350 : de part et d'autre de la borne du repli (1339 px)
          await page.setViewportSize({ width: w, height: 900 });
          await attendre(page, w0 => innerWidth === w0, w);
          const m = await page.evaluate(() => { const t = document.querySelector(".res-liste > .tbl");
            return { mode: getComputedStyle(document.querySelector("#res tbody tr")).display, page: document.documentElement.scrollWidth - document.documentElement.clientWidth,
              tbl: t.scrollWidth - t.clientWidth }; });
          const v = await page.evaluate(lignesPastilles, true); // libellés les plus longs
          const cartes = w <= 700;
          verifier(m.mode === (cartes ? "grid" : "table-row") && m.page <= 1 && (!cartes || m.tbl <= 1) && v.pil.every(n => n >= 1 && n <= 2),
            `repli ${w} px : ${cartes ? "cartes" : "tableau défilant dans sa boîte"}, page sans défilement horizontal, pastilles du bloc (libellés les plus longs) sur deux lignes au plus`, JSON.stringify({ ...m, ...v }));
        }
      } finally { await page.unroute(feuille); }
      await page.setViewportSize({ width: 1280, height: 900 });
      await page.reload();
      await page.waitForSelector("#res tbody tr[data-num]", { timeout: DELAI });
    });
    await finContexte("bureau", page, journal);
    await ctx.close();

    // 8. Mobile 390 × 844 : fiche ouverte par lien direct en haut de l'écran, sans défilement horizontal.
    const ctxM = await nouveauContexte(browser, base, { viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true });
    const pm = await ctxM.newPage();
    const journalM = [];
    await surveiller(pm, journalM);
    await parcours("mobile 390×844", pm, journalM, async () => {
      await pm.goto(base + "index.html#/dpe");
      await pm.waitForSelector("#f");
      const deb = await pm.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      verifier(deb <= 1, "mobile : accueil sans défilement horizontal", `${deb} px de trop : ${await pm.evaluate(debordants)}`);
      // Zone de collage et bouton principal dans le premier écran ; boutons de l'accueil d'au moins 44 px de haut.
      const bas = await pm.$eval("#accGo", b => b.getBoundingClientRect().bottom);
      verifier(await pm.isVisible("#annonce") && bas <= 844, "mobile : zone de collage et « Retrouver le DPE » dans le premier écran", `bouton à ${Math.round(bas)} px`);
      const petits = await pm.$$eval("#accGo, #example, #accManuel, #accExBtn, #accOutils a, #accExtension a", els => els.filter(e => e.offsetParent !== null)
        .filter(e => { const r = (e.closest("li") || e).getBoundingClientRect(); return r.height < 44; }).map(e => e.id || e.textContent.trim()));
      verifier(!petits.length, "mobile : cibles de l'accueil d'au moins 44 px", petits.join(", "));
      // En-tête d'une seule ligne : logo et bouton « Menu » (divulgation), onglets repliés ; zone de collage haut dans l'écran.
      const ent = await pm.evaluate(() => ({ haut: Math.round(document.querySelector("header").getBoundingClientRect().height), tabs: document.getElementById("tabs").offsetParent !== null,
        bouton: document.getElementById("navBtn").offsetParent !== null, exp: document.getElementById("navBtn").getAttribute("aria-expanded"),
        ctl: document.getElementById("navBtn").getAttribute("aria-controls"), collage: Math.round(document.getElementById("annonce").getBoundingClientRect().top) }));
      verifier(ent.bouton && !ent.tabs && ent.exp === "false" && ent.ctl === "tabs" && ent.haut <= 80 && ent.collage <= 420,
        "mobile : en-tête sur une ligne (bouton « Menu » replié), zone de collage haut dans l'écran", JSON.stringify(ent));
      await pm.click("#navBtn");
      const ouvert = await pm.evaluate(() => { const els = [...document.querySelectorAll("#tabs > a, #tabs > .tabpro > button")];
        return { exp: document.getElementById("navBtn").getAttribute("aria-expanded"), n: els.length, visibles: els.filter(e => e.offsetParent !== null).length,
          petits: els.filter(e => e.getBoundingClientRect().height < 44).map(e => e.textContent.trim()), large: Math.max(...els.map(e => e.getBoundingClientRect().right)) <= innerWidth };
      });
      verifier(ouvert.exp === "true" && ouvert.n === 7 && ouvert.visibles === 7 && !ouvert.petits.length && ouvert.large,
        "mobile : « Menu » déplie les 7 entrées (cibles ≥ 44 px, dans la largeur), aria-expanded", JSON.stringify(ouvert));
      await pm.click("#proMenuBtn");
      const pro = await pm.evaluate(() => { const r = document.getElementById("proMenu").getBoundingClientRect();
        const dessus = [[r.left + 8, r.top + 8], [r.right - 8, r.top + 8], [r.left + 8, r.bottom - 8], [r.right - 8, r.bottom - 8]]
          .map(([x, y]) => { const e = document.elementFromPoint(x, y); return !!(e && e.closest("#proMenu")); });
        return { r: [r.left, r.top, r.right, r.bottom].map(Math.round), W: innerWidth, H: innerHeight, dessus };
      });
      verifier(pro.r[0] >= 0 && pro.r[2] <= pro.W && pro.r[3] <= pro.H && pro.dessus.every(Boolean),
        "mobile : « Outils pro » ouvert entièrement visible (ni rogné ni recouvert)", JSON.stringify(pro));
      await pm.keyboard.press("Escape");
      verifier(await pm.isHidden("#proMenu") && await pm.getAttribute("#navBtn", "aria-expanded") === "true", "mobile : Échap referme d'abord « Outils pro »");
      await pm.keyboard.press("Escape");
      verifier(await pm.getAttribute("#navBtn", "aria-expanded") === "false" && await pm.isHidden("#tabs")
        && await pm.evaluate(() => document.activeElement && document.activeElement.id === "navBtn"), "mobile : Échap referme le menu, focus rendu au bouton « Menu »");
      await pm.click("#navBtn");
      await pm.click('#tabs a[data-tab="estimer"]');
      await attendre(pm, () => location.hash.startsWith("#/estimer") && document.body.dataset.view === "estimer");
      verifier(await pm.getAttribute("#navBtn", "aria-expanded") === "false" && await pm.isHidden("#tabs"), "mobile : lien du menu suivi, menu refermé");
      // Retour à l'accueil (le menu a mené à Estimer) pour les résultats de l'exemple.
      await pm.goto(base + "index.html#/dpe");
      await pm.waitForSelector("#accExBtn", { state: "visible", timeout: DELAI });
      // Résultats de l'exemple en 390 px : lignes du tableau en cartes, sans défilement horizontal, actions d'au moins 44 px.
      await pm.click("#accExBtn");
      await pm.waitForSelector("#res tbody tr[data-num]", { timeout: DELAI });
      const res = await pm.evaluate(() => {
        const tr = document.querySelector("#res tbody tr[data-num]"), carre = tr.querySelector(".dpe-e .lbl").getBoundingClientRect();
        const cibles = [...document.querySelectorAll("#res tbody a, #res tbody button, #verdict a, #verdict button")].filter(e => e.offsetParent !== null && !e.closest("dd")) // « voir le DPE officiel » du bloc : lien dans le texte (exception WCAG 2.5.8)
          .map(e => { const r = e.getBoundingClientRect(); return { t: e.textContent.trim().slice(0, 20), w: Math.round(r.width), h: Math.round(r.height) }; });
        return { deb: document.documentElement.scrollWidth - document.documentElement.clientWidth, entete: getComputedStyle(document.querySelector("#res thead")).display,
          carte: getComputedStyle(tr).display, carre: Math.round(carre.width), verdict: !document.getElementById("verdict").hidden, petits: cibles.filter(c => c.h < 44 || c.w < 44) };
      });
      verifier(res.deb <= 1, "mobile : résultats sans défilement horizontal", `${res.deb} px de trop : ${await pm.evaluate(debordants)}`);
      verifier(res.entete === "none" && res.carte === "grid" && res.carre >= 56 && res.verdict, "mobile : résultats en cartes (grande classe énergie), bloc « Meilleure correspondance » affiché", JSON.stringify(res));
      verifier(!res.petits.length, "mobile : actions des résultats et du bloc d'au moins 44 × 44 px", JSON.stringify(res.petits));
      // Carte : ordre de tabulation (balisage) = ordre visuel (WCAG 2.4.3, 1.3.2) : l'étoile vient après les données, avant les liens
      // sur la même rangée ; chaque élément focalisable est plus bas, ou sur la même rangée et plus à droite, que le précédent.
      const ordre = await pm.evaluate(() => {
        const tr = document.querySelector("#res tbody tr.best") || document.querySelector("#res tbody tr[data-num]");
        const pos = e => { const r = e.getBoundingClientRect(); return { t: (e.getAttribute("aria-label") || e.textContent).trim().slice(0, 18), x: Math.round(r.left), y: Math.round(r.top) }; };
        const foc = [...tr.querySelectorAll("a, button")].filter(e => e.offsetParent !== null).map(pos);
        const donnees = Math.max(...[...tr.querySelectorAll("td:not([data-label='Favori']):not([data-label='Liens'])")].map(td => td.getBoundingClientRect().bottom));
        const etoile = tr.querySelector("button[data-fav]").getBoundingClientRect();
        return { foc, apresDonnees: etoile.top >= donnees, premier: !!foc[0] && /favori/.test(foc[0].t),
          croissant: foc.every((f, i) => !i || f.y > foc[i - 1].y + 2 || (Math.abs(f.y - foc[i - 1].y) <= 2 && f.x > foc[i - 1].x)) };
      });
      verifier(ordre.premier && ordre.apresDonnees && ordre.croissant, "mobile : étoile des favoris à sa place dans l'ordre de tabulation (après les données, avant les liens)", JSON.stringify(ordre));
      // Cartes : Location et Validité au libellé complet visible (celui du bloc), pastille courte masquée, sans débordement à 390 px.
      const lib = await pm.evaluate(() => {
        const tr = document.querySelector("#res tbody tr.best"), carte = tr.getBoundingClientRect();
        const td = l => tr.querySelector(`td[data-label="${l}"]`);
        const bloc = [...document.querySelectorAll("#verdict .vrd-pil")].map(p => p.textContent.trim());
        return ["Location", "Validité"].map(l => { const p = td(l).querySelector(".vrd-pil.m"), r = p.getBoundingClientRect();
          return { l, vu: td(l).innerText.replace(/\s+/g, " ").trim(), court: td(l).querySelector(".pil-court").offsetParent !== null, bloc: bloc.includes(p.textContent.trim()),
            dedans: r.left >= carte.left && r.right <= carte.right + 0.5 }; });
      });
      verifier(lib.every(x => !x.court && x.bloc && x.dedans) && /^Location interdite depuis 2025$/.test(lib[0].vu) && /^Valide jusqu'au \d\d\/\d\d\/\d{4}$/.test(lib[1].vu),
        "mobile : cartes avec libellés complets « Location interdite depuis 2025 », « Valide jusqu'au … » (ceux du bloc), dans la largeur", JSON.stringify(lib));
      if (!numero) throw new Error("aucun numéro de DPE (recherche en échec)");
      await pm.goto(base + "index.html#/bien/" + encodeURIComponent(numero));
      await attendre(pm, () => !document.getElementById("detail").hidden && document.getElementById("dTitle").textContent.trim() !== "");
      const haut = await pm.$eval("#dTitle", el => el.getBoundingClientRect().top);
      verifier(haut >= 0 && haut < 844 / 2, "mobile : fiche ouverte par lien direct visible en haut de l'écran", `titre à ${Math.round(haut)} px`);
      const deb2 = await pm.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      verifier(deb2 <= 1, "mobile : fiche sans défilement horizontal", `${deb2} px de trop`);
    });
    // Estimer en 390 px : aucun défilement horizontal de la page (tableau des comparables en cartes, repères du quartier et de la
    // commune à défilement local), en mode simple puis détaillé ; bascule « Mode détaillé » (une seule fourchette visible en simple).
    await parcours("mobile 390×844 : Estimer", pm, journalM, async () => {
      const q = new URLSearchParams({ adresse: "40 Rue de Béthune 59800 Lille", lat: LILLE.lat, lon: LILLE.lon, insee: LILLE.insee, type: "A", surf: "45", prix: "180000" });
      await pm.goto(base + "index.html#/estimer?" + q);
      await attendre(pm, () => { const o = document.getElementById("estOut"); return o && !o.hidden && /\d[\d  ]* €/.test(o.innerText)
        && !document.getElementById("estReperes").hidden && document.querySelectorAll("#estView details.mdet").length >= 2; });
      await auRepos(journalM);
      const debord = async quoi => {
        const deb = await pm.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
        verifier(deb <= 1, `mobile : Estimer sans défilement horizontal (${quoi})`, `${deb} px de trop ; ${await pm.evaluate(debordants)}`);
      };
      const etat = () => pm.evaluate(() => ({ detail: document.body.dataset.detail || "", presse: document.querySelector("#estOut .mdet-bascule")?.getAttribute("aria-pressed"),
        ouverts: [...document.querySelectorAll("#estView details.mdet")].filter(d => d.open).length, total: document.querySelectorAll("#estView details.mdet").length,
        fourchettes: (document.getElementById("estSummary").innerText.match(/fourchette/gi) || []).length }));
      const e0 = await etat();
      verifier(e0.detail === "" && e0.presse === "false" && e0.ouverts === 0 && e0.fourchettes === 1,
        "Estimer : mode simple par défaut (blocs « Détails » repliés, une seule fourchette visible)", JSON.stringify(e0));
      await debord("mode simple");
      await pm.click("#estOut .mdet-bascule");
      const e1 = await etat();
      verifier(e1.detail === "1" && e1.presse === "true" && e1.ouverts === e1.total && e1.fourchettes > 1,
        `Estimer : mode détaillé (${e1.total} blocs dépliés, bouton pressé)`, JSON.stringify(e1));
      await debord("mode détaillé");
      // Choix conservé au recalcul (comparable décoché puis recoché) et au retour au mode simple
      await pm.click("#estTable tbody tr[data-id] .estchk");
      await pm.click("#estTable tbody tr[data-id] .estchk");
      const e2 = await etat();
      verifier(e2.ouverts === e2.total, "Estimer : blocs dépliés gardés au recalcul", JSON.stringify(e2));
      await pm.click("#estOut .mdet-bascule");
      const e3 = await etat();
      verifier(e3.detail === "" && e3.presse === "false" && e3.ouverts === 0 && e3.fourchettes === 1, "Estimer : retour au mode simple", JSON.stringify(e3));
    });
    await finContexte("mobile", pm, journalM);
    await ctxM.close();

    // 8 bis. Lien direct sans affichage furtif de l'accueil (js/amorce.js, css/accueil.css body:not([data-route-pret])). Réseau lent
    //        simulé : js/router.js retardé de 800 ms (les scripts defer suivants l'attendent), pour que le navigateur peigne avant le
    //        routeur ; total bien en deçà du filet de sécurité CSS (8 s), qui fausserait sinon le relevé.
    //        Un script d'initialisation relève l'état de la page à chaque requestAnimationFrame (juste avant chaque rendu) : sur un
    //        lien direct, aucune trame ne doit montrer l'accueil ; sur l'accueil, il doit être visible dès la première trame.
    const ctxA = await nouveauContexte(browser, base, { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
    await ctxA.route(/\/js\/router\.js/, async route => { await new Promise(r => setTimeout(r, 800)); return route.fallback(); });
    await ctxA.addInitScript(() => {
      window.__trames = [];
      const vis = el => { if (!el) return false; const s = getComputedStyle(el), r = el.getBoundingClientRect(); return s.display !== "none" && s.visibility === "visible" && r.height > 0; };
      const releve = () => {
        if (document.body) window.__trames.push({ t: Math.round(performance.now()), heros: vis(document.getElementById("accTitre")) || vis(document.getElementById("annonce")) && document.body.dataset.accueil === "1",
          form: vis(document.getElementById("f-loc")), pret: document.body.dataset.routePret || "" });
        if (performance.now() < 8000) requestAnimationFrame(releve);
      };
      requestAnimationFrame(releve);
    });
    const pa = await ctxA.newPage();
    const journalA = [];
    await surveiller(pa, journalA);
    await parcours("lien direct sans accueil furtif", pa, journalA, async () => {
      const liens = ["#/estimer?insee=59350&type=A&surf=45", "#/commune?insee=59350&type=A", "#/favoris"];
      if (hashExemple) liens.push(hashExemple);
      if (numero) liens.push("#/bien/" + encodeURIComponent(numero));
      for (const h of liens) {
        await pa.goto("about:blank");
        await pa.goto(base + "index.html" + h);
        await attendre(pa, () => document.body.dataset.routePret === "1" && document.readyState === "complete");
        const tr = await pa.evaluate(() => window.__trames);
        const heros = tr.filter(t => t.heros), avantRoute = tr.filter(t => !t.pret);
        verifier(tr.length > 0 && !heros.length, `lien direct ${h.slice(0, 22)} : accueil jamais affiché (${tr.length} trames, dont ${avantRoute.length} avant le routeur)`,
          JSON.stringify(heros.slice(0, 3)));
        verifier(!avantRoute.some(t => t.form), `lien direct ${h.slice(0, 22)} : formulaire non affiché avant le routeur`);
        // Focus posé par la vue sur son titre : contenu rendu visible AVANT la vue (un élément masqué ne prend pas le focus).
        if (h === "#/favoris") verifier(await pa.evaluate(() => document.activeElement && document.activeElement.id === "favTitle"),
          "lien direct #/favoris : focus sur le titre de la vue", await pa.evaluate(() => document.activeElement && (document.activeElement.id || document.activeElement.tagName)));
      }
      await pa.goto("about:blank");
      await pa.goto(base + "index.html");
      await attendre(pa, () => document.readyState === "complete");
      // Premier rendu (Paint Timing) : l'accueil y est déjà (relevé rAF de la même trame, à 3 trames près : une trame d'en-tête seul peut précéder l'amorce), bien avant la fin des
      // scripts (DOMContentLoaded) ; il ne disparaît plus ensuite.
      const tr = await pa.evaluate(() => window.__trames), mes = await pa.evaluate(() => ({ dcl: performance.getEntriesByType("navigation")[0].domContentLoadedEventEnd,
        fcp: (performance.getEntriesByName("first-contentful-paint")[0] || {}).startTime }));
      const i = tr.findIndex(t => t.heros);
      verifier(i >= 0 && mes.fcp && tr[i].t <= mes.fcp + 50 && tr[i].t < mes.dcl && tr.slice(i).every(t => t.heros),
        "accueil : visible dès le premier rendu, avant l'exécution des scripts (DOMContentLoaded)", JSON.stringify({ premier: tr[i], fcp: Math.round(mes.fcp || 0), dcl: Math.round(mes.dcl) }));
    });
    await finContexte("lien direct", pa, journalA);
    await ctxA.close();

    // 9. Extrait d'encadrement absent (site publié sans extraits : source injoignable à la publication) → repli sur Loyer Conforme.
    //    La 404 de data/encadrement/index.json est attendue et seule tolérée.
    const vuesR = new Set();
    const ctxR = await nouveauContexte(browser, base, { viewport: { width: 1280, height: 900 } }, { sansExtraits: true, vues: vuesR });
    const pr = await ctxR.newPage();
    const journalR = [];
    await surveiller(pr, journalR);
    await parcours("Investir sans extrait (repli sur la source)", pr, journalR, async () => {
      const q = new URLSearchParams({ insee: LILLE.insee, surf: "45", prix: "210000", lat: LILLE.lat, lon: LILLE.lon });
      await pr.goto(base + "index.html#/investir?" + q);
      await attendre(pr, () => /Plafond/.test(document.getElementById("invEnc")?.innerText || "") && /[Rr]endement/.test(document.getElementById("invOut")?.innerText || ""));
      const enc = await texte(pr, "#invEnc");
      verifier(/Plafond/.test(enc) && /Zone|zone/.test(enc), "repli : plafond d'encadrement et zone lus à la source", enc.slice(0, 300));
      verifier([...vuesR].some(u => /loyers-reference\.csv$/.test(u)) && !vuesR.has("/data/encadrement/lille.json"),
        "repli : loyers-reference.csv de Loyer Conforme téléchargé, aucun extrait lu", [...vuesR].filter(u => /encadrement/.test(u)).join(" | "));
    }, { tolerer: [/Failed to load resource: the server responded with a status of 404 .*\/data\/encadrement\/index\.json/] });
    await finContexte("repli", pr, journalR);

    // 10. Sonde du contrôle des preflights : une requête non simple (en-tête X-Sonde) vers un hôte fictif doit être relevée par les
    //     deux relevés (route et CDP). Page sans CSP (fichier SVG du dépôt) : la politique du site bloquerait l'hôte fictif.
    const ps = await ctxR.newPage();
    await surveiller(ps, []);
    await ps.goto(base + "favicon.svg");
    const rep = await ps.evaluate(u => fetch(u, { headers: { "X-Sonde": "1" } }).then(r => r.status, e => String(e)), SONDE + "x");
    const t0 = Date.now();
    while (!sonde.preflight && Date.now() - t0 < 5000) await new Promise(r => setTimeout(r, 100));
    verifier(rep === 200 && sonde.raisons.includes("en-tête x-sonde") && sonde.preflight,
      "sonde : une requête non simple (en-tête X-Sonde) est bien relevée (en-têtes de la requête et preflight CDP)",
      `réponse ${rep}, raisons [${sonde.raisons.join(", ")}], preflight ${sonde.preflight}`);
    await ctxR.close();

    // 10. Formulaire avant l'exécution de js/search.js (scripts defer, n4) : bouton par défaut désactivé, Entrée ne recharge pas la
    //     page avec ?loc=… . search.js est bloqué pour figer la page dans cet état (erreurs console attendues : non surveillées ici).
    const ctxF = await nouveauContexte(browser, base, { viewport: { width: 1280, height: 900 } });
    await ctxF.route("**/js/search.js*", route => route.abort()); // déclarée après : prioritaire sur la route générale
    const pf = await ctxF.newPage();
    let navigations = 0;
    pf.on("framenavigated", f => { if (f === pf.mainFrame()) navigations++; });
    await pf.goto(base + "index.html", { waitUntil: "load" });
    const n0 = navigations;
    await pf.fill("#f-loc", "69003");
    await pf.press("#f-loc", "Enter");
    await pf.waitForTimeout(500);
    verifier(navigations === n0 && new URL(pf.url()).search === "" && await pf.$eval("#go", b => b.disabled),
      "formulaire avant js/search.js : bouton désactivé, Entrée ne recharge pas la page (n4)", `${pf.url()} ; ${navigations - n0} navigation(s)`);
    const resume = await texte(pf, "#f-resume");
    verifier(/n'a pas pu se charger complètement ; rechargez la page/.test(resume) && await pf.getAttribute("#f-resume", "role") === "alert",
      "js/search.js en échec : explication affichée près du bouton (role=alert)", resume);
    await ctxF.close();
  } finally {
    await browser.close();
    srv.close();
  }

  if (ENREGISTRER) {
    magasin.enregistre = new Date().toISOString().slice(0, 10);
    R.ecrireMagasin(FX, magasin);
    console.log(`\nFixtures écrites : ${magasin.entrees.length} réponses (${path.relative(RACINE, FX)}).`);
  } else {
    verifier(!inconnues.size, "aucune requête externe sans réponse enregistrée (sinon : node scripts/qa/ui.js --enregistrer)", [...inconnues].join(" | "));
    // Paramètres différents de l'enregistrement (autre bien, autre commune, autre date…) : la réponse voisine masquerait une régression.
    verifier(!approchees.size, "aucune requête servie par une réponse voisine (paramètres différents de l'enregistrement)", [...approchees].join(" | "));
    verifier(!sansCors.size, "toutes les API appelées par fetch / XHR autorisent CORS (en-tête enregistré)", [...sansCors].join(" | "));
  }
  // CORS « simple » : aucune méthode ni aucun en-tête déclenchant un preflight vers un domaine tiers, hors R.PREFLIGHTS_PREVUS
  // (vérifié aussi à l'enregistrement : le réseau réel ne dit rien, Playwright répondant lui-même aux preflights interceptés).
  verifier(!nonSimples.size, "requêtes externes « simples » : aucune méthode ni aucun en-tête qui déclencherait un preflight CORS",
    [...nonSimples].map(([k, v]) => `${v} : ${k}`).join(" | "));
  verifier(!preflights.size, "aucun preflight CORS (OPTIONS) émis par Chromium vers un domaine tiers", [...preflights].join(" | "));
  const nonVus = R.PREFLIGHTS_PREVUS.filter(p => !prevusVus.has(p));
  verifier(!nonVus.length, "preflights prévus (R.PREFLIGHTS_PREVUS) tous observés", nonVus.map(p => p.pourquoi || String(p.hote)).join(" | "));
  console.log(`\n${ok.length} vérifications réussies, ${ko.length} en échec.`);
  process.exit(ko.length ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
