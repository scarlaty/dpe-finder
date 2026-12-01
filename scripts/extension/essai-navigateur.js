#!/usr/bin/env node
// Essai réel de l'extension dans Chromium (Playwright), sans visiter les portails : les adresses www.leboncoin.fr et www.seloger.com
// sont interceptées et servies par les fixtures réduites de tests/fixtures/extension/ (aucune requête ne part vers les portails).
// geo.api.gouv.fr et scarlaty.github.io (données publiques) sont interrogés réellement par le service worker, ainsi que
// tabular-api.data.gouv.fr et loyerconforme.com pour la section « Investir » (annonce synthétique à Lille, commune encadrée).
//   PLAYWRIGHT_CORE=<chemin du module playwright-core> [CHROMIUM=<chemin de chrome.exe>] node scripts/extension/essai-navigateur.js [--visible]
// Vérifie : panneau affiché (Shadow DOM fermé lu par CDP), données lues, historique et baisse de prix, navigation interne (SPA),
// contenu hostile inséré comme texte, bouton vers le site, menu (liste, suppression), absence d'erreur dans la console.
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

// Copie de l'extension avec le manifeste Chrome (sans background.scripts ni réglages Firefox).
function copieChrome() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dpef-ext-"));
  fs.cpSync(path.join(RACINE, "extension"), dir, { recursive: true });
  const m = JSON.parse(fs.readFileSync(path.join(dir, "manifest.json"), "utf8"));
  fs.writeFileSync(path.join(dir, "manifest.json"), JSON.stringify(manifestePour("chrome", m), null, 2));
  return dir;
}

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
};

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
async function attendrePanneau(cdp, cond, ms = 15000) {
  const t0 = Date.now();
  let p = null;
  while (Date.now() - t0 < ms) { p = await panneau(cdp); if (p && cond(p)) return p; await pause(300); }
  return p;
}
async function cliquer(cdp, pageObj, backendNodeId) {
  await cdp.send("DOM.scrollIntoViewIfNeeded", { backendNodeId });
  const { model } = await cdp.send("DOM.getBoxModel", { backendNodeId });
  const q = model.content;
  await pageObj.mouse.click((q[0] + q[4]) / 2, (q[1] + q[5]) / 2);
}

(async () => {
  const dirExt = copieChrome();
  const profil = fs.mkdtempSync(path.join(os.tmpdir(), "dpef-profil-"));
  const ctx = await chromium.launchPersistentContext(profil, {
    channel: "chromium", headless: !visible, ...(process.env.CHROMIUM ? { executablePath: process.env.CHROMIUM } : {}), viewport: { width: 1280, height: 900 },
    args: [`--disable-extensions-except=${dirExt}`, `--load-extension=${dirExt}`],
  });
  const erreurs = [], requetesPortails = [];
  try {
    await ctx.route(/^https:\/\/www\.(leboncoin\.fr|seloger\.com)\//, route => {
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
    await sw.evaluate(async () => {
      await chrome.storage.local.set({ historique: { v: 1, annonces: { "lbc:3000000001": { cle: "lbc:3000000001", site: "lbc", id: "3000000001",
        url: "https://www.leboncoin.fr/ad/ventes_immobilieres/3000000001", prem: "2026-10-01", der: "2026-10-01", derTs: Date.parse("2026-10-01T10:00:00Z"),
        prix: [{ j: "2026-10-01", p: 265000 }], type: "appartement", surface: 58, dpe: "D", ges: "B", conso: 182, gesVal: 9, cp: "37210", insee: "37281" } } } });
    });
    const p1 = await ctx.newPage();
    const cdp1 = await ctx.newCDPSession(p1);
    await p1.goto("https://www.leboncoin.fr/ad/ventes_immobilieres/3000000001");
    let pan = await attendrePanneau(cdp1, p => /Prix au m² et ventes de la commune/.test(p.texte) && !/Chargement des ventes/.test(p.texte));
    verifier(!!pan, "panneau affiché sur l'annonce Leboncoin");
    if (pan) {
      verifier(pan.mode === "closed", "Shadow DOM fermé", pan.mode);
      verifier(/249 900 €/.test(pan.texte) && /58 m²/.test(pan.texte) && /D \(182 kWh/.test(pan.texte), "données lues (prix, surface, DPE + kWh de la description)", pan.texte.slice(0, 300));
      verifier(/Baisse de 15 100 €/.test(pan.texte), "baisse de prix depuis la visite précédente", pan.texte);
      verifier(/En ligne depuis \d+ jours/.test(pan.texte) && /26\/04\/2025/.test(pan.texte), "ancienneté (date de 1re publication du portail)");
      verifier(/remontée ou mise à jour le 05\/06\/2026/.test(pan.texte), "remontée signalée (index_date)");
      verifier(/fourchette habituelle|Trop peu de ventes|Pas de données/.test(pan.texte), "comparaison avec la commune (données publiées du site)", pan.texte.match(/Prix au m² et ventes[^]*?Historique/)?.[0]);
      const b = pan.boutons.find(x => /Analyse complète/.test(x.texte));
      verifier(!!b, "bouton « Analyse complète dans DPE Finder »");
      if (b) {
        if (process.env.CAPTURE) { await p1.screenshot({ path: process.env.CAPTURE }); console.log(pan.texte); }
        const nouvelle = ctx.waitForEvent("page", { timeout: 10000 });
        await cliquer(cdp1, p1, b.id);
        const p2 = await nouvelle;
        await p2.waitForLoadState("domcontentloaded").catch(() => {});
        verifier(p2.url().startsWith("https://scarlaty.github.io/dpe-finder/#/dpe?loc=37210"), "nouvel onglet DPE Finder prérempli", p2.url());
        await p2.close();
      }
    }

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
    pan = await attendrePanneau(cdp1, p => /310 000 €/.test(p.texte), 12000);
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
    pan = await attendrePanneau(cdp4, p => /394 400 €/.test(p.texte));
    verifier(!!pan && /89 m²/.test(pan.texte), "SeLoger ancien format lu");

    // 5. Historique et menu de l'extension
    const h = await sw.evaluate(async () => (await chrome.storage.local.get("historique")).historique);
    const cles = Object.keys(h.annonces).sort();
    verifier(cles.includes("lbc:3000000001") && cles.includes("lbc:3999999999") && cles.includes("seloger:26TESTNOUV02") && cles.includes("seloger:26TESTANCN01"), "4 annonces enregistrées", cles.join(", "));
    const json = JSON.stringify(h);
    verifier(!/description|fictif|lat"|lng"/.test(json), "ni description ni coordonnées stockées");
    const pop = await ctx.newPage();
    await pop.goto(`chrome-extension://${extId}/popup/popup.html`);
    await pop.waitForSelector("#liste li");
    const n = await pop.locator("#liste li").count();
    verifier(n === 4, "menu : 4 annonces listées", String(n));
    verifier(await pop.locator("#liste").getByText("−15 100 €").count() === 1, "menu : baisse affichée");
    await pop.locator("#liste li button").first().click();
    await pop.waitForFunction(() => document.querySelectorAll("#liste li").length === 3);
    verifier(true, "menu : suppression d'une annonce");
    verifier(await pop.locator("#autorisation").isHidden(), "autorisations d'hôte accordées");

    // 6. Section « Investir » : annonce synthétique à Lille (commune encadrée), position précise au centre (zone 1 de l'arrêté).
    //    Carte des loyers (tabular-api.data.gouv.fr) et fichiers Loyer Conforme (loyerconforme.com) interrogés réellement.
    const avant = await sw.evaluate(async () => Object.keys(await chrome.storage.local.get(null)));
    verifier(!avant.some(k => /^investir/.test(k)), "section Investir : aucune donnée demandée tant qu'elle n'a pas été ouverte", avant.join(", "));
    const p6 = await ctx.newPage();
    const cdp6 = await ctx.newCDPSession(p6);
    await p6.goto("https://www.leboncoin.fr/ad/ventes_immobilieres/3000000003");
    pan = await attendrePanneau(cdp6, p => /Investir : loyer et rendement/.test(p.texte) && !/Chargement des ventes/.test(p.texte));
    const sommaire = pan && pan.boutons.find(x => /Investir : loyer et rendement/.test(x.texte));
    verifier(!!sommaire && !/Loyer d'annonce estimé/.test(pan.texte), "section Investir présente et repliée par défaut");
    if (sommaire) {
      await cliquer(cdp6, p6, sommaire.id);
      pan = await attendrePanneau(cdp6, p => /Plafond : .* hors charges/.test(p.texte) && /Cash-flow avant impôt/.test(p.texte), 120000);
      const t = pan ? pan.texte : "";
      const extrait = (t.match(/Investir : loyer et rendement[^]*?Ouvrir dans Investir/) || [t])[0];
      if (process.env.CAPTURE_INVESTIR) { await p6.screenshot({ path: process.env.CAPTURE_INVESTIR }); console.log(extrait); }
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
      if (champ) { await cliquer(cdp6, p6, champ); await p6.keyboard.type("50000"); }
      pan = await attendrePanneau(cdp6, p => { const c = (/Cash-flow avant impôt : ([^ ]+ [\d ]*€) par mois/.exec(p.texte) || [])[1]; return c && c !== cf1; }, 5000);
      const cf2 = pan && (/Cash-flow avant impôt : ([^ ]+ [\d ]*€) par mois/.exec(pan.texte) || [])[1];
      verifier(!!champ && !!cf1 && !!cf2 && cf1 !== cf2, "hypothèse modifiée (apport) : cash-flow recalculé", `${cf1} → ${cf2}`);
      // Époque choisie : plafond unique (plus de fourchette d'époques)
      const sel = pan && pan.parId["dpef-inv-ep"];
      if (sel) {
        await cliquer(cdp6, p6, sel);
        await p6.keyboard.press("ArrowDown"); await p6.keyboard.press("Enter");
        pan = await attendrePanneau(cdp6, p => /Plafond : \d[\d ]* € par mois hors charges\./.test(p.texte), 5000);
        verifier(!!pan && /construction avant 1946/.test(pan.texte), "époque choisie : plafond unique pour cette époque", pan && (pan.texte.match(/Plafond[^]*?Territoire/) || [""])[0].slice(0, 300));
      }
      const b6 = pan && pan.boutons.find(x => x.texte === "Ouvrir dans Investir");
      if (b6) {
        const nouvelle = ctx.waitForEvent("page", { timeout: 10000 });
        await cliquer(cdp6, p6, b6.id);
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
  console.log(`\n${ok.length} vérifications réussies, ${ko.length} en échec.`);
  process.exit(ko.length ? 1 : 0);
})();
