// Extension : badges des pages de résultats de recherche (Leboncoin, SeLoger) — extraction de la liste (données intégrées et
// cartes), rattachement carte ↔ annonce, données périmées, calcul des badges, historique en lecture seule, option du menu.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const RACINE = path.join(__dirname, "..");
const EXT = path.join(RACINE, "extension");
const FX = path.join(__dirname, "fixtures", "extension");
const L = require("../extension/content/liste.js");
const S = require("../extension/store.js");
const A = require("../extension/core/annonce.js");
const { mkExtrait, mkVerdict } = require("../extension/core/marche.js");

const LBC_LISTE = "https://www.leboncoin.fr/recherche?category=9&locations=Tours";
const SL_LISTE = "https://www.seloger.com/classified-search?distributionTypes=Buy&estateTypes=Apartment";
const lire = f => fs.readFileSync(path.join(FX, f), "utf8");
const deshtml = s => String(s).replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&amp;/g, "&");

// Instantanés des cartes d'une fixture, comme les construit content/badges.js (liens, textes bornés).
function cartesLbc(h) {
  return [...h.matchAll(/<li>([\s\S]*?)<\/li>/g)].map(([, c]) => ({
    hrefs: [...c.matchAll(/href="([^"]*)"/g)].map(m => deshtml(m[1])),
    prixTexte: deshtml((/<p class="sr-only">(Prix:[^<]*)<\/p>/.exec(c) || [])[1] || ""),
    lieu: deshtml((/<p class="sr-only">(Située à[^<]*)<\/p>/.exec(c) || [])[1] || ""),
    libelles: [...c.matchAll(/<(?!a\b)[a-z]+ [^>]*aria-label="([^"]*)"/g)].map(m => deshtml(m[1])),
  }));
}
function cartesSl(h) {
  return h.split('<div data-testid="serp-core-classified-card-testid"').slice(1).map(c => ({
    idDom: (/^ id="([^"]*)"/.exec(c) || [])[1] || "",
    hrefs: [...c.matchAll(/href="([^"]*)"/g)].map(m => deshtml(m[1])),
    titre: deshtml((/title="([^"]*)"/.exec(c) || [])[1] || ""),
    prixTexte: deshtml((/cardmfe-price-testid" aria-label="([^"]*)"/.exec(c) || [])[1] || ""),
    faits: deshtml(((/cardmfe-keyfacts-testid">([\s\S]*?)<\/div><\/div>/.exec(c) || [])[1] || "").replace(/<[^>]+>/g, " ")),
    adresse: deshtml((/address">([^<]*)</.exec(c) || [])[1] || ""),
  }));
}
const nextData = h => /<script id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/.exec(h)[1];
const scriptSl = h => /<script>(window\["__UFRN_FETCHER__"\][\s\S]*?)<\/script>/.exec(h)[1];

// ---------------------------------------------------------------------------
test("pages de résultats reconnues ; pages d'annonce, autres pages et faux domaines refusés", () => {
  assert.equal(L.lsPageListe(LBC_LISTE), "lbc");
  assert.equal(L.lsPageListe("https://www.leboncoin.fr/cl/ventes_immobilieres/cp_tours_37000"), "lbc");
  assert.equal(L.lsPageListe("https://www.leboncoin.fr/c/ventes_immobilieres"), "lbc");
  assert.equal(L.lsPageListe("https://www.leboncoin.fr/ad/ventes_immobilieres/3000000001"), null); // annonce : panneau
  assert.equal(L.lsPageListe("https://www.leboncoin.fr/"), null);
  assert.equal(L.lsPageListe("https://www.leboncoin.fr/recherche?category=2"), null); // voitures : aucune surveillance
  assert.equal(L.lsPageListe("https://www.leboncoin.fr/c/voitures"), null);
  assert.equal(L.lsPageListe("https://www.leboncoin.fr/recherche?text=maison"), "lbc");
  assert.equal(L.lsLbcDom({ libelles: ["Maison, 8 pièces, 1 200 mètres carrés."], prixTexte: "Prix: 2 000 000 €.", lieu: "Tours 37000" }).surface, "1200");
  assert.equal(L.lsLbcDom({ libelles: ["Appartement, 2 pièces, 45,5 m²"] }).surface, "45.5");
  assert.equal(L.lsPageListe("https://www.leboncoin.fr/compte/favoris"), null);
  assert.equal(L.lsPageListe("https://www.leboncoin.fr.evil.example/recherche"), null);
  assert.equal(L.lsPageListe("http://www.leboncoin.fr/recherche"), null);
  assert.equal(L.lsPageListe(SL_LISTE), "seloger");
  assert.equal(L.lsPageListe("https://www.seloger.com/list.htm?projects=2"), "seloger");
  // Adresse des résultats depuis déc. 2026 (redirection de /immobilier/achat/immo-lille-59/) ; la location reste exclue.
  assert.equal(L.lsPageListe("https://www.seloger.com/recherche/achat/immobilier/hauts-de-france/lille-59000/ad08fr23619"), "seloger");
  assert.equal(L.lsPageListe("https://www.seloger.com/recherche/location/immobilier/hauts-de-france/lille-59000/ad08fr23619"), null);
  assert.equal(L.lsPageListe("https://www.seloger.com/annonce/achat/ile-de-france/paris/paris-15eme-75015/26TESTNOUV02"), null);
  assert.equal(L.lsPageListe("https://www.seloger.com/"), null);
  assert.equal(L.lsPageListe("pas une url"), null);
});

test("Leboncoin : annonces de la liste lues dans __NEXT_DATA__ (searchData.ads), parking et incohérences écartés", () => {
  const m = L.lsLbcAnnonces(nextData(lire("lbc-recherche.html")));
  assert.equal(m.size, 7);
  const a = m.get("3000000001").valeurs;
  assert.deepEqual([a.prix, a.surface, a.type, a.dpe, a.ges, a.cp, a.ville, a.inseeIndice], [249900, "58", "appartement", "d", "b", "37210", "Vouvray", "37281"]);
  assert.equal(m.get("3000000103").valeurs.autreType, true); // parking
  assert.equal(m.get("3000000102").valeurs.type, "maison");
  // Ancien chemin (initialProps), JSON illisible, page sans liste
  const ad = { list_id: 3000000201, category_id: "9", price: [100000], attributes: [], location: { zipcode: "37000" } };
  assert.equal(L.lsLbcAnnonces(JSON.stringify({ props: { pageProps: { initialProps: { searchData: { ads: [ad] } } } } })).size, 1);
  assert.equal(L.lsLbcAnnonces("{invalide"), null);
  assert.equal(L.lsLbcAnnonces(JSON.stringify({ props: { pageProps: { ad } } })), null); // page d'annonce
  // Autre catégorie, URL incohérente avec l'id, id en double : ignorés
  const ads = [{ ...ad, category_id: "10" }, { ...ad, list_id: 3000000202, url: "https://www.leboncoin.fr/ad/ventes_immobilieres/3000000999" },
    { ...ad, list_id: 3000000203 }, { ...ad, list_id: 3000000203, price: [1] }];
  assert.deepEqual([...L.lsLbcAnnonces(JSON.stringify({ props: { pageProps: { searchData: { ads } } } })).keys()], []);
});

test("Leboncoin : rattachement carte ↔ annonce par l'id du lien ; repli sur l'affichage ; cartes ambiguës ou de location ignorées", () => {
  const h = lire("lbc-recherche.html");
  const json = L.lsLbcAnnonces(nextData(h));
  const r = cartesLbc(h).map(c => L.lsRattacher("lbc", c, json, LBC_LISTE));
  const parId = Object.fromEntries(r.filter(Boolean).map(x => [x.id, x]));
  assert.deepEqual(Object.keys(parId).sort(), ["3000000001", "3000000101", "3000000102", "3000000103", "3000000104", "3000000105", "3000000106", "3000000107"]);
  assert.equal(r.filter(x => !x).length, 2); // carte à deux annonces (carrousel) et location
  const a = parId["3000000001"];
  assert.deepEqual([a.cle, a.source, a.valeurs.prix, a.valeurs.surface, a.valeurs.dpe, a.valeurs.cp], ["lbc:3000000001", "json", 249900, 58, "D", "37210"]);
  // Absente des données intégrées (défilement, page suivante) : lue dans la carte
  const d = parId["3000000105"];
  assert.deepEqual([d.source, d.valeurs.prix, d.valeurs.surface, d.valeurs.type, d.valeurs.cp, d.valeurs.ville, d.valeurs.dpe],
    ["dom", 150000, 45, "appartement", "37000", "Tours", undefined]);
  assert.equal(L.lsManque(d.valeurs), null);
  assert.match(L.lsManque(parId["3000000106"].valeurs), /surface/); // pas de surface affichée : données insuffisantes
  assert.match(L.lsManque(parId["3000000103"].valeurs), /terrain, parking/);
  // Maison : surface habitable, jamais celle du terrain qui suit
  assert.equal(parId["3000000102"].valeurs.surface, 120);
  // Contenu hostile : texte brut (inséré par textContent), jamais interprété
  assert.equal(L.lsLbcDom(cartesLbc(h)[5]).ville, "<img src=x onerror=window.__xss=1>Tours");
});

test("données intégrées périmées (navigation interne) : jamais rattachées à une carte d'une autre annonce", () => {
  const h = lire("lbc-recherche.html");
  // __NEXT_DATA__ du premier chargement : ne contient que 3000000101 ; la carte affichée est 3000000105
  const perime = L.lsLbcAnnonces(JSON.stringify({ props: { pageProps: { searchData: { ads: [JSON.parse(nextData(h)).props.pageProps.searchData.ads[1]] } } } }));
  assert.deepEqual([...perime.keys()], ["3000000101"]);
  const carte = cartesLbc(h).find(c => c.hrefs.includes("/ad/ventes_immobilieres/3000000105"));
  const r = L.lsRattacher("lbc", carte, perime, LBC_LISTE);
  assert.deepEqual([r.id, r.source, r.valeurs.prix, r.valeurs.surface], ["3000000105", "dom", 150000, 45]);
  // Carte réutilisée pour une autre annonce (liste virtualisée) : nouvel id, nouvelles données
  const recyclee = { ...carte, hrefs: ["/ad/ventes_immobilieres/3000000101"] };
  const r2 = L.lsRattacher("lbc", recyclee, perime, LBC_LISTE);
  assert.deepEqual([r2.cle, r2.source, r2.valeurs.prix], ["lbc:3000000101", "json", 189000]);
  // Sans données intégrées : affichage seulement
  assert.equal(L.lsRattacher("lbc", carte, null, LBC_LISTE).source, "dom");
  // Lien relatif résolu sur la page ; lien vers un autre domaine ignoré
  assert.equal(L.lsRattacher("lbc", { hrefs: ["https://evil.example/ad/ventes_immobilieres/3000000105"] }, null, LBC_LISTE), null);
});

test("SeLoger : état __UFRN_FETCHER__ (double JSON.parse), id et legacyId, location écartée, identifiants contradictoires refusés", () => {
  const h = lire("sl-recherche.html");
  const json = L.lsSlAnnonces(scriptSl(h));
  assert.deepEqual([...json.keys()].sort(), ["26TESTLIST01", "26TESTLIST02", "26TESTLIST03", "270000003"]);
  const cartes = cartesSl(h);
  const r = cartes.map(c => L.lsRattacher("seloger", c, json, SL_LISTE));
  assert.deepEqual([r[0].cle, r[0].source, r[0].valeurs.prix, r[0].valeurs.surface, r[0].valeurs.dpe, r[0].valeurs.cp],
    ["seloger:26TESTLIST01", "json", 1820000, 171, "D", "75015"]);
  assert.equal(r[1].valeurs.type, "maison");
  assert.equal(r[2].cle, "seloger:26TESTLIST03"); // lien ancien format (legacyId) + id de la carte : même annonce
  assert.equal(r[3], null); // carte 26TESTLIST01, lien vers 26TESTLIST02 : contradictoire
  assert.deepEqual([r[4].source, r[4].valeurs.prix, r[4].valeurs.surface, r[4].valeurs.type, r[4].valeurs.cp], ["dom", 230000, 45, "appartement", "69003"]);
  assert.equal(r[5], null); // location
  // Même rattachement sur l'adresse des résultats depuis déc. 2026 (structure des cartes relevée sur la page réelle le 02/12/2026)
  const SL_RECH = "https://www.seloger.com/recherche/achat/immobilier/ile-de-france/paris-75015/ad08fr00001";
  assert.deepEqual(cartes.map(c => L.lsRattacher("seloger", c, json, SL_RECH)).map(x => x && x.cle), r.map(x => x && x.cle));
  // Id partagé par deux annonces (données incohérentes) : ignoré ; forme compressée (chaîne) : non lue
  const lit = o => `window["__UFRN_FETCHER__"]=JSON.parse(${JSON.stringify(JSON.stringify(o))});`;
  const deux = L.lsSlAnnonces(lit({ data: { "classified-serp-data": { classifiedsData: {
    AAAAA1: { id: "AAAAA1", metadata: { legacyId: "123456" }, rawData: { price: 1 } }, BBBBB2: { id: "BBBBB2", metadata: { legacyId: "123456" }, rawData: { price: 2 } } } } } }));
  assert.equal(deux.has("123456"), false); assert.equal(deux.has("AAAAA1"), true);
  assert.equal(L.lsSlAnnonces(lit({ data: { "classified-serp-init-data": "N4Ig…" } })), null);
  assert.equal(L.lsSlAnnonces("var x = 1;"), null);
  assert.equal(L.lsSlAnnonces('window["__UFRN_FETCHER__"]=JSON.parse("{invalide")'), null);
});

// ---------------------------------------------------------------------------
// Agrégats d'une commune (format v4), valeurs fictives : médiane 4 400 €/m², moitié centrale 3 740 – 5 060 €/m².
function commune() {
  const g = (n, med) => ({ n, medNow: med, p25: Math.round(med * 0.85), p75: Math.round(med * 1.15) });
  return mkExtrait({ v: 4, insee: "37261", nom: "Tours", periode: { debut: "2021-01-01", fin: "2025-12-31" },
    types: { A: { tout: { n: 6000, med: 4400, p25: 3900, p75: 5100 }, recent: { n: 2300, med: 4300, p25: 3800, p75: 4900 } } },
    valeurVerte: { A: { groupes: { AC: g(300, 4700), DE: g(500, 4400), FG: g(300, 3870), tous: g(900, 4400) },
      modele: { n: 1100, nAC: 300, nDE: 500, nFG: 300, bAC: 0.06, bFG: Math.log(3870 / 4400), vAC: 0.0004, vFG: 0.0004, cAF: 0.0001,
        pAC: 300 / 1100, pFG: 300 / 1100, zone: "iris" } } } });
}

test("badge marché : même verdict que le panneau (mkVerdict), écart à la médiane, explication accessible", () => {
  const c = commune();
  const badge = (v, dpe) => L.lsBadgeMarche({ resultat: mkVerdict({ type: "appartement", surface: 50, ...v }, c), dpe });
  let b = badge({ prix: 150000 }); // 3 000 €/m²
  assert.deepEqual([b.cls, b.texte], ["sous", "−32 % vs médiane commune"]);
  assert.match(b.aide, /^DPE Finder : −32 % vs médiane commune\./);
  assert.match(b.aide, /3 000 €\/m² contre une médiane DVF de 4 400 €\/m² pour toute la commune de Tours/);
  assert.match(b.aide, /sous la moitié centrale des ventes de la commune \(25 % à 75 % : 3 740 à 5 060 €\/m²/); // dispersion rappelée
  assert.match(b.aide, /toute la commune/); assert.match(b.aide, /pas une expertise/); assert.match(b.aide, /sans ajustement selon le DPE/);
  assert.match(b.court, /^sous la moitié centrale des ventes de la commune \(3 740 à 5 060 €\/m²\) ; pas une expertise/); // lecteur d'écran (écart déjà lu)
  b = badge({ prix: 220000 });
  assert.deepEqual([b.cls, b.texte], ["dans", "0 % vs médiane commune"]);
  b = badge({ prix: 230000 });
  assert.deepEqual([b.cls, b.texte], ["dans", "+5 % vs médiane commune"]); // dans la fourchette : écart nommé quand même
  assert.match(b.aide, /dans la moitié centrale des ventes de la commune/);
  b = badge({ prix: 300000 });
  assert.deepEqual([b.cls, b.texte], ["dessus", "+36 % vs médiane commune"]);
  // Étiquette DPE lue dans la liste : ajustement comme le panneau (G : médiane plus basse → écart plus grand)
  const sans = badge({ prix: 240000 }), avecG = badge({ prix: 240000, dpe: "G" }, "G");
  assert.equal(sans.cls, "dans"); assert.equal(avecG.cls, "dessus");
  assert.match(avecG.aide, /ajustée selon l'étiquette DPE G/);
  // Données insuffisantes
  for (const m of [null, { erreur: "commune", message: "Commune non identifiée." }, { manque: "surface non lue" },
    { resultat: mkVerdict({ type: "appartement", surface: 50, prix: 200000 }, null) }, { resultat: mkVerdict({ type: "appartement", surface: 5000, prix: 200000 }, c) }]) {
    const x = L.lsBadgeMarche(m);
    assert.deepEqual([x.cls, x.texte], ["nd", "données insuffisantes"]);
    assert.match(x.aide, /pas une expertise/);
  }
});

test("badge historique : suivie, baisse depuis la 1re visite, vue sous une autre annonce ; historique lu sans écriture", () => {
  const etat = S.stEtatVide();
  const J = j => Date.parse(j + "T10:00:00Z");
  const base = { site: "lbc", url: "https://www.leboncoin.fr/ad/ventes_immobilieres/3000000001", type: "appartement", surface: 58, dpe: "D", ges: "B", conso: 182, gesVal: 9, cp: "37210" };
  S.stEnregistrer(etat, { ...base, id: "3000000001", prix: 265000 }, J("2026-10-01"));
  S.stEnregistrer(etat, { ...base, id: "3000000001", prix: 260000 }, J("2026-10-20"));
  S.stEnregistrer(etat, { ...base, id: "3000000002", prix: 199000, surface: 40, conso: 120 }, J("2026-10-02"));
  const avant = JSON.stringify(etat);
  const fF = A.extEmpreinteForte({ ...base, surface: 58 });
  const r = S.stListe(etat, [{ cle: "lbc:3000000001" }, { cle: "lbc:3000000002" }, { cle: "seloger:26TESTLIST01", fF }, { cle: "lbc:3000000555" },
    { cle: "<script>" }, null, { cle: "__proto__" }, { cle: "lbc:constructor" }]);
  assert.equal(JSON.stringify(etat), avant); // lecture seule
  assert.deepEqual(Object.keys(r).sort(), ["lbc:3000000001", "lbc:3000000002", "seloger:26TESTLIST01"]);
  assert.deepEqual(r["lbc:3000000001"].suivie, { prem: "2026-10-01", der: "2026-10-20", premierPrix: 265000, premierJour: "2026-10-01", prixActuel: 260000 });
  assert.deepEqual(r["seloger:26TESTLIST01"].autre, { site: "lbc", id: "3000000001", prem: "2026-10-01" });
  // Textes
  let b = L.lsBadgeHisto(r["lbc:3000000001"], 249900);
  assert.equal(b.texte, "baisse −15 100 € depuis le 01/10/2026"); assert.match(b.aide, /Historique local/);
  b = L.lsBadgeHisto(r["lbc:3000000002"], 199000);
  assert.equal(b.texte, "suivie");
  assert.equal(L.lsBadgeHisto(r["lbc:3000000002"], 205000).texte, "suivie"); // hausse : suivie (hausse expliquée)
  assert.match(L.lsBadgeHisto(r["lbc:3000000002"], 205000).aide, /hausse de 6 000 €/);
  b = L.lsBadgeHisto(r["seloger:26TESTLIST01"], 249900);
  assert.equal(b.texte, "vue sous une autre annonce"); assert.match(b.aide, /Leboncoin n° 3000000001/);
  assert.equal(L.lsBadgeHisto(undefined, 1), null);
  assert.equal(S.stListe(null, []).constructor, Object); assert.deepEqual(S.stListe(etat, "x"), {});
});

// ---------------------------------------------------------------------------
// Service worker chargé dans un contexte vm avec une API d'extension simulée : préférence « badges » et message « histoListe ».
function serviceWorker() {
  const stockage = {}, requetes = [], messages = [];
  let ecouteur = null;
  const api = {
    runtime: { id: "ext", onMessage: { addListener: f => { ecouteur = f; } }, getURL: p => "chrome-extension://ext/" + p },
    storage: { local: { get: async k => (typeof k === "string" ? { [k]: stockage[k] } : { ...stockage }), set: async o => { Object.assign(stockage, JSON.parse(JSON.stringify(o))); }, remove: async k => { delete stockage[k]; } } },
    tabs: { onUpdated: { addListener() {} }, create: async () => ({}), query: async q => { requetes.push(q); return [{ id: 7 }]; },
      sendMessage: async (id, m) => { messages.push([id, m]); } },
    permissions: { contains: async () => true },
  };
  const ctx = vm.createContext({ chrome: api, URL, URLSearchParams, Intl, console, AbortController, setTimeout, clearTimeout,
    fetch: async () => { throw new Error("réseau interdit dans le test"); } });
  for (const f of ["core/annonce.js", "core/marche.js", "store.js", "bg.js"]) vm.runInContext(fs.readFileSync(path.join(EXT, f), "utf8"), ctx, { filename: f });
  const envoyer = (msg, sender) => new Promise(res => { assert.equal(ecouteur(msg, { id: "ext", ...sender }, res), true); });
  return { envoyer, stockage, requetes, messages };
}

test("option du menu : badges activés par défaut, désactivables ; histoListe réservé aux pages des portails", async () => {
  const { envoyer, stockage, requetes, messages } = serviceWorker();
  const contenu = { tab: { id: 1, index: 0 }, url: LBC_LISTE };
  assert.equal((await envoyer({ t: "prefs" }, {})).badges, true);
  assert.equal((await envoyer({ t: "prefs", set: { badges: false } }, {})).badges, false);
  assert.equal(stockage.prefs.badges, false);
  // Onglets des portails prévenus (sans écoute de storage.onChanged dans les pages) : seulement la préférence
  await new Promise(r => setTimeout(r, 0));
  assert.deepEqual(JSON.parse(JSON.stringify(requetes)), [{ url: ["https://www.leboncoin.fr/*", "https://www.seloger.com/*"] }]);
  assert.deepEqual(JSON.parse(JSON.stringify(messages)), [[7, { t: "prefs", badges: false }]]);
  // Préférences écrites en même temps (menu et panneau) : aucune perdue
  await Promise.all([envoyer({ t: "prefs", set: { replie: true } }, {}), envoyer({ t: "prefs", set: { badges: false } }, {})]);
  assert.deepEqual([stockage.prefs.replie, stockage.prefs.badges], [true, false]);
  assert.equal((await envoyer({ t: "prefs", set: { replie: false } }, {})).badges, false);
  assert.equal((await envoyer({ t: "prefs", set: { replie: true } }, {})).badges, false); // autre préférence : option conservée
  assert.equal((await envoyer({ t: "prefs", set: { badges: "non" } }, {})).badges, false); // valeur invalide ignorée
  assert.equal((await envoyer({ t: "prefs", set: { badges: true } }, {})).badges, true);
  // histoListe : lecture seule de l'historique
  stockage.historique = { v: 1, annonces: { "lbc:3000000001": { cle: "lbc:3000000001", site: "lbc", id: "3000000001", prem: "2026-10-01", der: "2026-10-01",
    derTs: Date.parse("2026-10-01T10:00:00Z"), prix: [{ j: "2026-10-01", p: 265000 }] } } };
  const avant = JSON.stringify(stockage.historique);
  const r = await envoyer({ t: "histoListe", items: [{ cle: "lbc:3000000001" }, { cle: "lbc:3000000101" }] }, contenu);
  assert.deepEqual(Object.keys(r.annonces), ["lbc:3000000001"]);
  assert.equal(r.annonces["lbc:3000000001"].suivie.premierPrix, 265000);
  assert.equal(JSON.stringify(stockage.historique), avant);
  assert.equal((await envoyer({ t: "histoListe", items: [] }, { tab: { id: 1 }, url: "https://evil.example/" })).erreur, "contexte");
  assert.equal((await envoyer({ t: "histoListe", items: [] }, { url: "chrome-extension://ext/popup/popup.html" })).erreur, "contexte");
});

test("badges : scripts de contenu, menu et garde-fous (textContent, pas de réseau, matches inchangés)", () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(EXT, "manifest.json"), "utf8"));
  const js = manifest.content_scripts[0].js;
  assert.ok(js.indexOf("content/liste.js") > js.indexOf("content/panel.js") && js.indexOf("content/badges.js") < js.indexOf("content/detect.js"));
  assert.deepEqual(manifest.content_scripts[0].matches, ["https://www.leboncoin.fr/*", "https://www.seloger.com/*", "https://www.pap.fr/*"]); // PAP : pages d'annonce seulement
  const badges = fs.readFileSync(path.join(EXT, "content", "badges.js"), "utf8");
  assert.doesNotMatch(badges, /innerHTML|insertAdjacentHTML|outerHTML|\bfetch\(|XMLHttpRequest|eval\(/);
  assert.doesNotMatch(badges, /storage\.onChanged|storage\.local/); // l'historique ne transite jamais par la page
  assert.match(badges, /attributeFilter: \["href", "id"\]/); assert.match(badges, /characterData: true/); // carte réutilisée sur place
  assert.match(badges, /attachShadow\(\{ mode: "closed" \}\)/);
  assert.match(badges, /LS_MAX_COMMUNES/); assert.match(badges, /LS_PARALLELE/);
  assert.equal(L.LS_PARALLELE, 4); assert.ok(L.LS_MAX_COMMUNES <= 12);
  const pop = fs.readFileSync(path.join(EXT, "popup", "popup.html"), "utf8");
  assert.match(pop, /id="badges" checked/);
  // Scripts de contenu exécutés sans DOM (vm) : badges.js ne fait rien hors navigateur, liste.js fonctionne avec les globales
  const ctx = vm.createContext({ URL, URLSearchParams, Intl, console });
  for (const f of js.filter(f => f !== "content/detect.js" && f !== "content/panel.js")) vm.runInContext(fs.readFileSync(path.join(EXT, f), "utf8"), ctx, { filename: f });
  ctx.h = lire("lbc-recherche.html");
  assert.equal(vm.runInContext(`lsRattacher("lbc", { hrefs: ["/ad/ventes_immobilieres/3000000105"], prixTexte: "Prix: 150 000 €.", lieu: "Située à Tours 37000.", libelles: ["Appartement, 2 pièces, 45 mètres carrés."] }, null, "${LBC_LISTE}").valeurs.surface`, ctx), 45);
});
