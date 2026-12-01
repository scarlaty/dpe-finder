#!/usr/bin/env node
// Tests d'interface du site (A13) : Chromium piloté par playwright-core, site servi en HTTP local, AUCUNE requête vers le réseau.
// Toute requête sortant de 127.0.0.1 est interceptée : réponses enregistrées et réduites (tests/fixtures/ui/reseau.json et corps/,
// scripts/qa/reseau.js), données par commune servies depuis tests/fixtures/ui/communes/, tuiles et photos remplacées par une image
// de 1 pixel. Une requête externe sans réponse enregistrée fait échouer la suite (fixtures à compléter avec --enregistrer).
//
//   PLAYWRIGHT_CORE=<module playwright-core> [CHROMIUM=<exécutable>] node scripts/qa/ui.js [--visible] [--enregistrer]
//   UI_CAPTURES=<dossier> : captures d'écran des parcours en échec.
//   UI_AVEC_FRAICHEUR=1 : index.html servi avec js/fraicheur.js (essai de la sonde de fraîcheur avant son ajout à index.html).
//   --enregistrer : interroge réellement les API (ADEME, Géoplateforme, DVF, geo.api, INSEE, Loyer Conforme, data.gouv.fr…) et
//                   le site publié (data/communes), puis réécrit les fixtures. À relancer quand un parcours ou une API change.
//
// Parcours vérifiés : recherche autour d'une adresse, fiche et ses 7 onglets, Estimer, Investir à Lille (encadrement des loyers),
// Commune, comparateur de communes, comparateur de biens, mobile 390 × 844 ; sur chaque page : console sans erreur, aucune violation
// de la politique de sécurité du contenu (CSP), aucune requête externe inconnue.
"use strict";
const fs = require("node:fs");
const http = require("node:http");
const path = require("node:path");
const R = require("./reseau.js");

const { chromium } = require(process.env.PLAYWRIGHT_CORE || "playwright-core");
const RACINE = path.join(__dirname, "..", "..");
const FX = path.join(RACINE, "tests", "fixtures", "ui");
const SITE_PUBLIE = "https://scarlaty.github.io/dpe-finder/"; // source des données par commune en mode --enregistrer
const ENREGISTRER = process.argv.includes("--enregistrer");
const VISIBLE = process.argv.includes("--visible");
const CAPTURES = process.env.UI_CAPTURES || "";
const AVEC_FRAICHEUR = process.env.UI_AVEC_FRAICHEUR === "1";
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
  ".webmanifest": "application/manifest+json", ".txt": "text/plain; charset=utf-8" };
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

async function gererRequete(route, base) {
  const req = route.request(), url = req.url(), origine = base.replace(/\/$/, "");
  if (url.startsWith(base)) {
    // UI_AVEC_FRAICHEUR=1 : index.html servi avec js/fraicheur.js (essai de l'intégration avant modification du fichier).
    if (AVEC_FRAICHEUR && /^\/(index\.html)?$/.test(new URL(url).pathname) && !INDEX_HTML.includes('src="js/fraicheur.js"')) {
      return route.fulfill({ status: 200, contentType: "text/html; charset=utf-8",
        body: INDEX_HTML.replace('<script src="js/router.js"></script>', '<script src="js/router.js"></script>\n<script src="js/fraicheur.js"></script>') });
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
  if (R.estImageSimulee(url, req.resourceType())) return route.fulfill({ status: 200, contentType: "image/png", headers: CORS, body: R.PNG_1PX });
  if (ENREGISTRER) {
    let rep;
    try { rep = await route.fetch({ timeout: 60000 }); } catch (e) { console.log(`   (réseau) échec ${url} : ${e.message}`); return route.abort(); }
    const t = rep.headers()["content-type"] || "application/octet-stream";
    const acao = rep.headers()["access-control-allow-origin"];
    R.ajouterEntree(FX, magasin, { m: req.method(), u: url, s: rep.status(), t, acao: acao === origine ? R.ORIGINE : acao, corps: await rep.body() });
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
async function parcours(nom, page, journal, fn) {
  const avant = journal.lu, koAvant = ko.length; // depuis la dernière lecture : rien ne se perd entre deux parcours
  try { await fn(); }
  catch (e) { verifier(false, `${nom} : déroulement`, e.message.split("\n")[0]); }
  await auRepos(journal);
  const csp = await violationsCsp(page);
  const erreurs = journal.slice(avant);
  journal.lu = journal.length;
  verifier(!erreurs.length, `${nom} : console sans erreur`, erreurs.join(" | "));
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

async function nouveauContexte(browser, base, options = {}) {
  const ctx = await browser.newContext({ locale: "fr-FR", timezoneId: "Europe/Paris", serviceWorkers: "block", ...options });
  await ctx.addInitScript(() => {
    window.__csp = [];
    document.addEventListener("securitypolicyviolation", e => window.__csp.push(`${e.violatedDirective} ${e.blockedURI}`));
  });
  await ctx.route("**/*", route => gererRequete(route, base).catch(e => { console.log(`   (route) ${e.message}`); return route.abort().catch(() => {}); }));
  return ctx;
}

const texte = (page, sel) => page.$eval(sel, el => el.innerText.replace(/\s+/g, " ").trim()).catch(() => "");

(async () => {
  const srv = await demarrerServeur();
  const base = `http://127.0.0.1:${srv.address().port}/`;
  const browser = await chromium.launch({ headless: !VISIBLE, ...(process.env.CHROMIUM ? { executablePath: process.env.CHROMIUM } : {}) });
  let numero = "", numero2 = "";
  try {
    const ctx = await nouveauContexte(browser, base, { viewport: { width: 1280, height: 900 } });
    const page = await ctx.newPage();
    const journal = [];
    surveiller(page, journal);

    // 1. Recherche autour d'une adresse (suggestion du géocodeur choisie dans la liste), puis tableau de résultats.
    await parcours("recherche par adresse", page, journal, async () => {
      await page.goto(base + "index.html#/dpe");
      await page.waitForSelector("#tabs a, #tabs button");
      verifier(await page.title() === "Retrouver un DPE — DPE Finder", "accueil : titre de la page", await page.title());
      await attendre(page, () => /mis à jour le \d\d\/\d\d\/\d{4}/.test(document.getElementById("piedMaj")?.textContent || ""));
      verifier(true, "pied de page : date des agrégats par commune (meta.json)");
      // Sonde de fraîcheur (js/fraicheur.js), vérifiée dès qu'elle est chargée par index.html : avertissement attendu selon meta.json.
      if (AVEC_FRAICHEUR || INDEX_HTML.includes('src="js/fraicheur.js"')) {
        const { fraicheurDiagnostic } = require("../../js/fraicheur.js");
        const meta = JSON.parse(fs.readFileSync(path.join(FX, "communes", "meta.json"), "utf8"));
        const attendu = fraicheurDiagnostic(meta, new Date()).alertes.length > 0;
        if (attendu) await page.waitForSelector("#fraicheur", { timeout: DELAI });
        const affiche = await page.$("#fraicheur") !== null;
        verifier(affiche === attendu, `sonde de fraîcheur : avertissement ${attendu ? "affiché" : "absent"} (meta.json v${meta.v}, ${meta.genere})`);
      }
      await page.click("#f-geo summary");
      await page.fill("#f-adr", ADRESSE);
      await page.waitForSelector("#f-adrList li[role=option]", { timeout: DELAI });
      await page.click("#f-adrList li[data-i='0']");
      verifier(await page.inputValue("#f-lat") !== "" && await page.inputValue("#f-lon") !== "", "suggestion d'adresse choisie : coordonnées retenues");
      await page.click("#go");
      await page.waitForSelector("#res tbody tr[data-num]", { timeout: DELAI });
      const n = await page.$$eval("#res tbody tr[data-num]", trs => trs.length);
      verifier(n > 0, `résultats autour de l'adresse (${n} lignes)`);
      verifier(/^#\/dpe\?.*adr=.*lat=.*lon=/.test(new URL(page.url()).hash), "recherche inscrite dans le lien (adresse, coordonnées)", page.url());
      const nums = await page.$$eval("#res tbody tr[data-num]", trs => trs.map(t => t.dataset.num));
      numero = nums[0]; numero2 = nums[1] || "";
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
    });

    // 5. Investir à Lille : encadrement des loyers (plafond, zone d'après la position) et rendement.
    await parcours("Investir (Lille, encadrement)", page, journal, async () => {
      const q = new URLSearchParams({ insee: LILLE.insee, surf: "45", prix: "210000", lat: LILLE.lat, lon: LILLE.lon });
      await page.goto(base + "index.html#/investir?" + q);
      await attendre(page, () => /Plafond/.test(document.getElementById("invEnc")?.innerText || "") && /[Rr]endement/.test(document.getElementById("invOut")?.innerText || ""));
      const enc = await texte(page, "#invEnc"), out = await texte(page, "#invOut");
      verifier(/Plafond/.test(enc) && /Zone|zone/.test(enc), "Investir : plafond d'encadrement et zone", enc.slice(0, 400));
      verifier(/[Rr]endement brut/.test(out) && /€/.test(out), "Investir : loyer et rendement", out.slice(0, 400));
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
    });

    // 7. Comparateur de communes : Lille et Villeneuve-d'Ascq.
    await parcours("comparateur de communes", page, journal, async () => {
      await page.goto(base + "index.html#/communes?insee=59350,59009");
      await attendre(page, () => { const t = document.getElementById("ccmView").innerText; return /Lille/.test(t) && /Villeneuve/.test(t) && /€/.test(t); });
      verifier(true, "comparateur : Lille et Villeneuve-d'Ascq comparées");
    });
    await finContexte("bureau", page, journal);
    await ctx.close();

    // 8. Mobile 390 × 844 : fiche ouverte par lien direct en haut de l'écran, sans défilement horizontal.
    const ctxM = await nouveauContexte(browser, base, { viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true });
    const pm = await ctxM.newPage();
    const journalM = [];
    surveiller(pm, journalM);
    await parcours("mobile 390×844", pm, journalM, async () => {
      await pm.goto(base + "index.html#/dpe");
      await pm.waitForSelector("#f");
      const deb = await pm.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      verifier(deb <= 1, "mobile : accueil sans défilement horizontal", `${deb} px de trop`);
      if (!numero) throw new Error("aucun numéro de DPE (recherche en échec)");
      await pm.goto(base + "index.html#/bien/" + encodeURIComponent(numero));
      await attendre(pm, () => !document.getElementById("detail").hidden && document.getElementById("dTitle").textContent.trim() !== "");
      const haut = await pm.$eval("#dTitle", el => el.getBoundingClientRect().top);
      verifier(haut >= 0 && haut < 844 / 2, "mobile : fiche ouverte par lien direct visible en haut de l'écran", `titre à ${Math.round(haut)} px`);
      const deb2 = await pm.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      verifier(deb2 <= 1, "mobile : fiche sans défilement horizontal", `${deb2} px de trop`);
    });
    await finContexte("mobile", pm, journalM);
    await ctxM.close();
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
  console.log(`\n${ok.length} vérifications réussies, ${ko.length} en échec.`);
  process.exit(ko.length ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
