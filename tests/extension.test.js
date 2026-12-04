// Extension navigateur (lot 8) : adaptateurs sur fixtures réduites, page périmée (SPA), empreintes, historique, verdict de la commune,
// liens vers le site, manifeste, copies synchronisées de lib/, noms globaux des scripts de contenu.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const RACINE = path.join(__dirname, "..");
const EXT = path.join(RACINE, "extension");
const FX = path.join(__dirname, "fixtures", "extension");
const A = require("../extension/core/annonce.js");
const { extLire, extIdentifier } = require("../extension/content/lire.js");
const { lbcIdDepuisUrl, lbcDepuisDom } = require("../extension/content/adapters/lbc.js");
const { slIdDepuisUrl, slCentroide } = require("../extension/content/adapters/seloger.js");
const { genDepuisJsonLd } = require("../extension/content/adapters/generic.js");
const S = require("../extension/store.js");
const M = require("../extension/core/marche.js");
const { mkExtrait, mkVerdict } = M;
const proche = (a, b, eps = 1e-6) => assert.ok(Math.abs(a - b) < eps, `${a} ≠ ${b}`);
const sync = require("../scripts/extension/sync.js");

// Instantané d'une page de fixture, comme le construit content/detect.js (scripts lus comme texte, critères, prix, titre et blocs
// propres à l'annonce : titre, description, localisation, critères — jamais le reste de la page).
function instantane(fichier, url) {
  const h = fs.readFileSync(path.join(FX, fichier), "utf8");
  const scripts = [...h.matchAll(/<script([^>]*)>([\s\S]*?)<\/script>/g)].map(m => {
    const id = (/\bid="([^"]*)"/.exec(m[1]) || [])[1] || "", type = ((/\btype="([^"]*)"/.exec(m[1]) || [])[1] || "").toLowerCase();
    return { id, type: id === "__NEXT_DATA__" ? type : type === "application/ld+json" ? type : "", texte: m[2] };
  });
  const criteres = Object.fromEntries([...h.matchAll(/data-qa-id="(criteria_item_[a-z_]+)">([^<]*)</g)].map(m => [m[1], m[2]]));
  const prix = (/data-qa-id="adview_price">([^<]*)</.exec(h) || [])[1] || "";
  const blocs = [...h.matchAll(/data-(?:qa-id|testid)="(adview_title|adview_description_container|adview_location_informations|criteria_item_[a-z_]+|cdp-[a-z-]+)">([\s\S]*?)<\/(?:p|h1|div|section)>/g)]
    .map(m => m[2].replace(/<br>/g, "\n").replace(/<[^>]+>/g, " ")).join("\n");
  return { url, scripts, criteres, prixTexte: prix, titre: (/<title>([^<]*)/.exec(h) || [])[1] || "", texteVisible: blocs };
}
const LBC_URL = "https://www.leboncoin.fr/ad/ventes_immobilieres/3000000001";
const SL_ANCIEN = "https://www.seloger.com/annonces/achat/appartement/saint-denis-974/centre-ville/270000001.htm";
const SL_NOUVEAU = "https://www.seloger.com/annonce/achat/ile-de-france/paris/paris-15eme-75015/26TESTNOUV02";

// ---------------------------------------------------------------------------
test("identification des URL d'annonce (et refus des autres pages)", () => {
  assert.equal(lbcIdDepuisUrl(LBC_URL), "3000000001");
  assert.equal(lbcIdDepuisUrl("https://www.leboncoin.fr/ad/ventes_immobilieres/3000000001?utm=x#photos"), "3000000001");
  assert.equal(lbcIdDepuisUrl("https://www.leboncoin.fr/ad/locations/3000000001"), null);
  assert.equal(lbcIdDepuisUrl("https://www.leboncoin.fr/recherche?category=9"), null);
  assert.equal(lbcIdDepuisUrl("https://www.leboncoin.fr.evil.com/ad/ventes_immobilieres/3000000001"), null);
  assert.deepEqual(slIdDepuisUrl(SL_ANCIEN), { id: "270000001", format: "ancien" });
  assert.deepEqual(slIdDepuisUrl(SL_NOUVEAU), { id: "26TESTNOUV02", format: "nouveau" });
  assert.equal(slIdDepuisUrl("https://www.seloger.com/annonce/achat/provence-alpes-cote-d-azur/13/marseille"), null); // segment sans chiffre
  assert.equal(slIdDepuisUrl("https://www.seloger.com/annonces/locations/appartement/paris/123456.htm"), null);
  assert.equal(slIdDepuisUrl("https://www.seloger.com/list.htm?projects=2"), null);
  assert.equal(extIdentifier("https://example.com/ad/ventes_immobilieres/3000000001"), null);
});

test("Leboncoin : lecture de __NEXT_DATA__, valeurs DPE complétées par la description", () => {
  const r = extLire(instantane("lbc-annonce.html", LBC_URL));
  assert.equal(r.perime, false);
  const a = r.annonce;
  assert.equal(a.site, "lbc"); assert.equal(a.id, "3000000001");
  assert.equal(a.prix, 249900); assert.equal(a.surface, 58); assert.equal(a.pieces, 3); assert.equal(a.type, "appartement");
  assert.equal(a.dpe, "D"); assert.equal(a.ges, "B"); assert.equal(a.conso, 182); assert.equal(a.gesVal, 9);
  assert.equal(a.cp, "37210"); assert.equal(a.ville, "Vouvray");
  assert.equal(a.inseeIndice, "37281"); assert.equal(a.insee, undefined); // district_id : indice non garanti, validé par geo.api.gouv.fr
  assert.equal(a.datePub, "2025-04-26"); assert.equal(a.dateMaj, "2026-06-05"); assert.equal(a.oldPrice, 251000);
  assert.equal(a.source, "json"); assert.equal(a.confiance, "haute");
  assert.equal(a.sources.prix, "json"); assert.equal(a.sources.conso, "texte"); assert.equal(a.sources.dpe, "json");
  assert.ok(a.description.includes("fictif"));
});

test("Leboncoin : navigation interne (id de l'URL ≠ list_id du JSON) → JSON ignoré, repli DOM et texte", () => {
  const url = "https://www.leboncoin.fr/ad/ventes_immobilieres/3999999999";
  const r = extLire(instantane("lbc-annonce.html", url));
  assert.equal(r.perime, true);
  assert.ok(r.raison);
  const a = r.annonce;
  assert.equal(a.id, "3999999999");
  assert.equal(a.source, "dom"); assert.equal(a.confiance, "moyenne");
  assert.equal(a.prix, 249900); assert.equal(a.surface, 58); assert.equal(a.dpe, "D"); assert.equal(a.ges, "B"); assert.equal(a.cp, "37210");
  // Rien ne vient du JSON périmé : ni dates, ni ancien prix, ni INSEE, ni coordonnées ; ni kWh / kg lus dans l'affichage (empreinte
  // forte), ni DPE du bloc « annonces similaires » (C, 95 kWh) de la page
  for (const k of ["datePub", "dateMaj", "oldPrice", "insee", "inseeIndice", "lat", "lng", "conso", "gesVal"]) assert.equal(a[k], undefined, k);
  assert.equal(A.extEmpreinteForte(a), null);
  assert.equal(a.sources.datePub, undefined);
});

test("Leboncoin : programme sans DPE et repli DOM (échelle complète ignorée)", () => {
  const a = extLire(instantane("lbc-annonce-neuf.html", "https://www.leboncoin.fr/ad/ventes_immobilieres/3000000002")).annonce;
  assert.equal(a.prix, 249900); assert.equal(a.dpe, undefined); assert.equal(a.conso, undefined);
  // Prix barré après une baisse : le plus bas est le prix, l'autre l'ancien prix
  const d = lbcDepuisDom({ criteria_item_energy_rate: "Classe énergie A B C D E F G", criteria_item_square: "Surface habitable 1 058,5 m²" }, "251 000 € 249 900 €");
  assert.equal(d.dpe, null);
  assert.equal(A.extNettoyer(d).surface, 1058.5);
  assert.equal(d.prix, 249900); assert.equal(d.oldPrice, 251000);
  assert.deepEqual([lbcDepuisDom({}, "249 900 €").prix, lbcDepuisDom({}, "249 900 €").oldPrice], [249900, null]);
});

test("Leboncoin : page d'annonce sans annonce dans __NEXT_DATA__ (arrivée depuis une recherche) → traitée comme périmée", () => {
  const { lbcDepuisNextData } = require("../extension/content/adapters/lbc.js");
  const r = lbcDepuisNextData(JSON.stringify({ props: { pageProps: { searchData: {} } } }), LBC_URL);
  assert.deepEqual([r.valeurs, r.perime], [null, true]);
  assert.equal(lbcDepuisNextData("{invalide", LBC_URL).perime, true);
});

test("SeLoger, ancien format : état __UFRN_ (double JSON.parse), clé = référence de l'annonce, date ISO → jour à Paris", () => {
  const r = extLire(instantane("sl-annonce-ancien.html", SL_ANCIEN));
  assert.equal(r.perime, false);
  const a = r.annonce;
  assert.equal(a.site, "seloger"); assert.equal(a.id, "26TESTANCN01"); // même clé que la nouvelle URL de la même annonce
  assert.equal(a.prix, 394400); assert.equal(a.surface, 89); assert.equal(a.pieces, 4); assert.equal(a.type, "appartement");
  assert.equal(a.cp, "97400"); assert.equal(a.ville, "Saint-Denis");
  assert.equal(a.datePub, "2026-06-05"); assert.equal(a.dateMaj, "2026-06-05");
  assert.equal(a.dpe, undefined); // « certificat énergétique non nécessaire »
  assert.equal(a.source, "json"); assert.equal(a.confiance, "haute");
  assert.ok(Math.abs(a.lat - -20.879) < 0.01 && Math.abs(a.lng - 55.448) < 0.01); // centroïde approximatif du quartier
});

test("SeLoger, nouveau format (URL /annonce/…/REF) : étiquettes et valeurs DPE / GES", () => {
  const a = extLire(instantane("sl-annonce-nouveau.html", SL_NOUVEAU)).annonce;
  assert.equal(a.id, "26TESTNOUV02");
  assert.equal(a.prix, 1820000); assert.equal(a.surface, 171); assert.equal(a.pieces, 6);
  assert.equal(a.dpe, "D"); assert.equal(a.conso, 191); assert.equal(a.ges, "C"); assert.equal(a.gesVal, 29);
  assert.equal(a.cp, "75015"); assert.equal(a.datePub, "2026-10-19");
});

test("SeLoger : état d'une autre annonce (navigation interne) → ignoré", () => {
  const r = extLire(instantane("sl-annonce-nouveau.html", "https://www.seloger.com/annonce/achat/ile-de-france/paris/paris-15eme-75015/26AAAAAAAAA1"));
  assert.equal(r.perime, true);
  assert.notEqual(r.annonce.source, "json");
  assert.equal(r.annonce.datePub, undefined);
  assert.equal(r.annonce.conso, undefined); // valeurs lues dans l'affichage : hors empreinte forte
});

test("JSON-LD générique et centroïde", () => {
  const ld = genDepuisJsonLd([JSON.stringify({ "@context": "https://schema.org", "@graph": [{ "@type": "RealEstateListing", name: "T2 45 m²",
    offers: { "@type": "Offer", price: 180000 }, about: { "@type": "Apartment", floorSize: { value: 45 }, numberOfRooms: 2,
      address: { postalCode: "69003", addressLocality: "Lyon" } } }] }), "{invalide"]);
  assert.equal(ld.valeurs.prix, 180000); assert.equal(ld.valeurs.surface, 45); assert.equal(ld.valeurs.cp, "69003"); assert.equal(ld.valeurs.type, "appartement");
  assert.equal(genDepuisJsonLd(["[]"]), null);
  assert.deepEqual(slCentroide({ type: "Polygon", coordinates: [[[0, 0], [2, 0], [2, 2], [0, 2]]] }), [1, 1]);
  assert.equal(slCentroide({ type: "Polygon", coordinates: "x" }), null);
});

test("nettoyage : bornes, types, champs inconnus et valeurs hostiles écartés", () => {
  const n = A.extNettoyer({ prix: "249 900", surface: 0, pieces: "3", dpe: "<b>", ges: "z", cp: "99999", ville: "<img src=x onerror=alert(1)>\u0000",
    lat: "45", lng: 4, datePub: "2025-02-30", inconnu: 1, conso: 5000 });
  assert.equal(n.prix, 249900); assert.equal(n.pieces, 3);
  for (const k of ["surface", "dpe", "ges", "cp", "lat", "lng", "datePub", "inconnu", "conso"]) assert.equal(n[k], undefined, k);
  assert.equal(n.ville, "<img src=x onerror=alert(1)>"); // texte brut : le panneau l'insère par textContent
  assert.equal(A.extDate("2026-06-05T23:30:00Z"), "2026-06-06"); // jour civil à Paris
  assert.equal(A.extDate("2025-04-26 04:20:57"), "2025-04-26");
  assert.equal(A.extDate("n'importe quoi"), null);
  assert.equal(A.extJours("2026-11-01", "2026-12-01"), 30);
});

test("commune : arrondissements, code INSEE du portail validé, homonymes", () => {
  assert.deepEqual(A.extChoisirCommune(null, { cp: "75015", ville: "Paris" }), { insee: "75115", nom: "Paris" });
  assert.equal(A.extArrondissement("69003"), "69383"); assert.equal(A.extArrondissement("13016"), "13216"); assert.equal(A.extArrondissement("75116"), "75116");
  assert.equal(A.extArrondissement("75000"), null); assert.equal(A.extArrondissement("37210"), null);
  const liste = [{ nom: "Chançay", code: "37052" }, { nom: "Vouvray", code: "37281" }, { nom: "Noizay", code: "37171" }];
  assert.deepEqual(A.extChoisirCommune(liste, { cp: "37210", ville: "Vouvray" }), { insee: "37281", nom: "Vouvray" });
  assert.deepEqual(A.extChoisirCommune(liste, { cp: "37210", ville: "?", indice: "37052" }), { insee: "37052", nom: "Chançay" });
  assert.equal(A.extChoisirCommune(liste, { cp: "37210", ville: "Tours", indice: "99999" }), null); // indice hors liste, ville inconnue
  assert.deepEqual(A.extChoisirCommune([{ nom: "Saint-Denis", code: "97411" }], { cp: "97400", ville: "St Denis" }), { insee: "97411", nom: "Saint-Denis" });
});

// ---------------------------------------------------------------------------
test("empreintes : forte (arrondis, inter-portails), faible, absentes si incomplètes", () => {
  const b = { dpe: "D", ges: "B", conso: 182.4, gesVal: 9, surface: 58.3, cp: "37210", type: "appartement" };
  assert.equal(A.extEmpreinteForte(b), "F|DB|182|9|58|37210");
  assert.equal(A.extEmpreinteForte({ ...b, conso: 181.6, surface: 57.8 }), A.extEmpreinteForte(b));
  assert.equal(A.extEmpreinteForte({ ...b, insee: "37281" }), A.extEmpreinteForte(b)); // INSEE connu ou non : même empreinte
  assert.equal(A.extEmpreinteForte({ ...b, conso: undefined }), null);
  assert.equal(A.extEmpreinteForte({ ...b, cp: undefined }), null);
  assert.equal(A.extEmpreinteForte({ ...b, cp: undefined, insee: "37281" }), "F|DB|182|9|58|i37281");
  assert.equal(A.extEmpreinteFaible({ dpe: "D", surface: 58, cp: "37210", type: "appartement" }), "f|D|appartement|37210");
  assert.equal(A.extEmpreinteFaible({ dpe: "D", surface: 58 }), null);
});

const J = j => Date.parse(j + "T10:00:00Z");
const annonceLbc = (id, prix, extra = {}) => ({ site: "lbc", id, url: `https://www.leboncoin.fr/ad/ventes_immobilieres/${id}`, prix, surface: 58,
  type: "appartement", dpe: "D", ges: "B", conso: 182, gesVal: 9, cp: "37210", ville: "Vouvray", insee: "37281", datePub: "2026-09-01",
  description: "texte long à ne pas stocker", lat: 47.4, lng: 0.8, ...extra });

test("historique : baisses de prix, ancienneté, remontée, rien de superflu stocké", () => {
  let etat = S.stEtatVide();
  let r = S.stEnregistrer(etat, annonceLbc("3000000001", 260000, { dateMaj: "2026-11-20" }), J("2026-10-01"));
  assert.equal(r.nouveau, true);
  r = S.stEnregistrer(etat, annonceLbc("3000000001", 260000), J("2026-10-15")); // même prix : pas de nouvelle ligne
  r = S.stEnregistrer(etat, annonceLbc("3000000001", 249900), J("2026-11-25"));
  const e = r.entree;
  assert.deepEqual(e.prix, [{ j: "2026-10-01", p: 260000 }, { j: "2026-11-25", p: 249900 }]);
  assert.equal(e.prem, "2026-10-01"); assert.equal(e.der, "2026-11-25");
  assert.equal(e.dateMaj, "2026-11-20"); // valeur connue non effacée par une lecture sans dateMaj
  for (const k of ["description", "lat", "lng", "titre", "photos"]) assert.equal(e[k], undefined, k);
  const s = S.stResume(e, J("2026-12-01"));
  assert.equal(s.baisse, 10100); assert.ok(Math.abs(s.baissePct - 3.8846) < 0.001);
  assert.equal(s.enLigneJours, 91); assert.equal(s.origine, "portail"); assert.equal(s.depuis, "2026-09-01");
  assert.deepEqual(s.remontee, { maj: "2026-11-20", pub: "2026-09-01" });
  // Sans date de publication du portail : ancienneté depuis la 1re vue
  const e2 = S.stEnregistrer(etat, { ...annonceLbc("3000000009", 100000), datePub: undefined }, J("2026-11-21")).entree;
  assert.deepEqual([S.stResume(e2, J("2026-12-01")).origine, S.stResume(e2, J("2026-12-01")).enLigneJours], ["vue", 10]);
  // URL hostile non conservée
  const e3 = S.stEnregistrer(etat, { ...annonceLbc("3000000010", 100000), url: "javascript:alert(1)" }, J("2026-11-21")).entree;
  assert.equal(e3.url, "");
  assert.throws(() => S.stEnregistrer(etat, { site: "autre", id: "1" }));
});

test("historique : purge des annonces les moins récemment vues, l'annonce courante gardée", () => {
  const etat = S.stEtatVide();
  for (let i = 0; i < 5; i++) S.stEnregistrer(etat, annonceLbc("300000000" + i, 100000 + i), J("2026-11-0" + (i + 1)));
  assert.equal(S.stPurger(etat, 3), 2);
  assert.deepEqual(Object.keys(etat.annonces).sort(), ["lbc:3000000002", "lbc:3000000003", "lbc:3000000004"]);
  assert.equal(S.ST_MAX, 2000);
  // Plafond des changements de prix : le premier est toujours gardé
  let e;
  for (let i = 0; i < S.ST_PRIX_MAX + 10; i++) e = S.stEnregistrer(etat, annonceLbc("3000000004", 200000 - i * 100), J("2026-11-10") + i * 1000).entree;
  assert.equal(e.prix.length, S.ST_PRIX_MAX); assert.equal(e.prix[0].p, 100004); // 1er prix vu, gardé
  assert.equal(e.prix.at(-1).p, 200000 - (S.ST_PRIX_MAX + 9) * 100);
});

test("republication : même bien sous une autre annonce (forte), bien similaire (faible, prudent)", () => {
  const etat = S.stEtatVide();
  S.stEnregistrer(etat, annonceLbc("3000000001", 265000, { datePub: "2026-05-02" }), J("2026-06-01"));
  S.stEnregistrer(etat, { ...annonceLbc("3000000077", 240000), conso: undefined, gesVal: undefined, surface: 58.6 }, J("2026-06-03")); // faible seulement
  S.stEnregistrer(etat, { ...annonceLbc("3000000088", 199000), conso: 250, gesVal: 40, surface: 58.4 }, J("2026-06-03")); // kWh différents : autre bien
  const cur = S.stEnregistrer(etat, annonceLbc("3000000555", 249900, { datePub: "2026-11-20" }), J("2026-11-25")).entree;
  const r = S.stRapprocher(etat, cur);
  assert.deepEqual(r.fortes.map(x => [x.id, x.prix, x.prem, x.datePub]), [["3000000001", 265000, "2026-06-01", "2026-05-02"]]);
  assert.deepEqual(r.faibles.map(x => x.id), ["3000000077"]);
  // Inter-portails, avec les sorties réelles des adaptateurs : Leboncoin (indice INSEE) et SeLoger (code postal seulement)
  const etat2 = S.stEtatVide();
  const lbc = extLire(instantane("lbc-annonce.html", LBC_URL)).annonce;
  S.stEnregistrer(etat2, lbc, J("2026-11-20"));
  const slLu = extLire(instantane("sl-annonce-nouveau.html", SL_NOUVEAU)).annonce;
  assert.equal(slLu.insee, undefined); assert.equal(slLu.inseeIndice, undefined);
  const sl = S.stEnregistrer(etat2, { ...slLu, dpe: "D", ges: "B", conso: 182, gesVal: 9, surface: 58, cp: "37210", ville: "Vouvray" }, J("2026-11-26")).entree;
  assert.deepEqual(S.stRapprocher(etat2, sl).fortes.map(x => x.cle), ["lbc:3000000001"]);
  assert.equal(etat2.annonces["lbc:3000000001"].insee, undefined); // indice du portail jamais stocké
  // Annonce sans DPE : aucune empreinte, aucun rapprochement
  const sans = S.stEnregistrer(etat, { site: "lbc", id: "3000000999", prix: 100000, surface: 40, cp: "37210" }, J("2026-11-26")).entree;
  assert.deepEqual(S.stRapprocher(etat, sans), { fortes: [], faibles: [] });
});

test("export / import : aller-retour, fusion des prix, fichier invalide refusé, entrées hostiles ignorées", () => {
  const etat = S.stEtatVide();
  S.stEnregistrer(etat, annonceLbc("3000000001", 260000), J("2026-10-01"));
  S.stEnregistrer(etat, annonceLbc("3000000001", 250000), J("2026-11-01"));
  const exp = JSON.parse(JSON.stringify(S.stExporter(etat, J("2026-12-01"))));
  assert.equal(exp.format, S.ST_FORMAT); assert.equal(exp.annonces.length, 1); assert.equal(exp.annonces[0].fF, undefined);
  const autre = S.stEtatVide();
  S.stEnregistrer(autre, annonceLbc("3000000001", 245000), J("2026-11-20"));
  exp.annonces.push({ site: "lbc", id: "<script>", prem: "2026-01-01" }, { site: "lbc", id: "3000000002", prem: "2026-01-01", url: "https://evil.example/x",
    ville: "x".repeat(500), prix: [{ j: "2026-01-01", p: 120000 }, { j: "bad", p: 1 }], __proto__x: 1 }, null, "texte");
  const r = S.stImporter(autre, exp);
  assert.deepEqual([r.ajoutees, r.fusionnees, r.rejetees], [1, 1, 3]);
  assert.deepEqual(autre.annonces["lbc:3000000001"].prix.map(x => x.p), [260000, 250000, 245000]);
  assert.equal(autre.annonces["lbc:3000000001"].prem, "2026-10-01");
  const e2 = autre.annonces["lbc:3000000002"];
  assert.equal(e2.url, ""); assert.equal(e2.ville.length, 80); assert.deepEqual(e2.prix, [{ j: "2026-01-01", p: 120000 }]);
  assert.throws(() => S.stImporter(autre, { format: "autre", annonces: [] }), /non reconnu/);
  // Dates futures (import hostile) : entrée refusée, dernière vue bornée à aujourd'hui
  assert.equal(S.stNettoyerEntree({ site: "lbc", id: "1", prem: "2099-01-01" }), null);
  const fut = S.stNettoyerEntree({ site: "lbc", id: "1", prem: "2026-01-01", der: "2099-01-01", derTs: 4e12 });
  assert.ok(fut.der <= A.extJourParis(Date.now()) && fut.derTs <= Date.now());
  assert.deepEqual(S.stDepuisStockage("n'importe quoi"), S.stEtatVide());
});

// ---------------------------------------------------------------------------
// Agrégats d'une commune au format v4 (scripts/communes/FORMAT.md), valeurs fictives ; modele = false : format v2 (sans modèle de
// valeur verte à typologie comparable, donc sans ajustement selon l'étiquette).
function commune({ vv = true, tousN = 900, ecartFG = -0.12, modele = true } = {}) {
  const g = (n, med) => ({ n, medNow: med, p25: Math.round(med * 0.85), p75: Math.round(med * 1.15) });
  const md = { n: 1100, nAC: 300, nDE: 500, nFG: 300, bAC: 0.06, bFG: Math.log(1 + ecartFG), vAC: 0.0004, vFG: 0.0004, cAF: 0.0001,
    pAC: 300 / 1100, pFG: 300 / 1100, bS: -0.1, nZones: 30, nAdresses: 800, nExclus: 5, zone: "iris" };
  return { v: modele ? 4 : 2, insee: "69383", nom: "Lyon 3e Arrondissement", genere: "2026-11-30", periode: { debut: "2021-01-01", fin: "2025-12-31" },
    types: { A: { tout: { n: 6000, med: 4400, p25: 3900, p75: 5100, medNow: 4380 }, recent: { n: 2300, med: 4300, p25: 3800, p75: 4900, medNow: 4290 },
      trimestres: [], pieces: {}, rues: [] } },
    ...(vv ? { valeurVerte: { A: { groupes: { AC: g(300, 4700), DE: g(500, 4400), FG: g(300, Math.round(4400 * (1 + ecartFG))), tous: g(tousN, 4400) },
      ...(modele ? { modele: md } : {}) } } } : {}) };
}

test("verdict commune : référence « tous », ajustement DPE du site, positions sous / dans / au-dessus", () => {
  const c = mkExtrait(commune());
  assert.equal(c.types.A.recent.n, 2300); assert.equal(c.types.A.trimestres, undefined); // extrait réduit
  const base = { type: "appartement", surface: 50, dpe: "D" };
  let r = mkVerdict({ ...base, prix: 220000 }, c); // 4 400 €/m²
  assert.equal(r.statut, "ok"); assert.equal(r.ref.code, "tous"); assert.equal(r.verdict.position, "dans");
  assert.equal(mkVerdict({ ...base, prix: 150000 }, c).verdict.position, "sous");
  assert.equal(mkVerdict({ ...base, prix: 300000 }, c).verdict.position, "dessus");
  // F–G : décote significative → ajustement appliqué (médiane plus basse)
  r = mkVerdict({ ...base, dpe: "G", prix: 200000 }, c);
  assert.equal(r.adj.statut, "ok"); assert.ok(r.ajuste.m2Med < 4400 && r.ajuste.m2Med > 3800, String(r.ajuste.m2Med));
  assert.match(r.adj.message, /surface et quartier IRIS comparables/);
  assert.ok(r.mentions.some(m => /Corrélation observée, pas un effet causal/.test(m))); // réserve affichée avec l'ajustement
  assert.equal(c.valeurVerte.A.modele.zone, "iris"); assert.equal(c.valeurVerte.A.modele.nExclus, undefined); // extrait réduit
  // Seuil d'adresses distinctes transmis à l'extension : même refus que le site (F–G dans 5 immeubles).
  const brut = commune(); brut.valeurVerte.A.modele = { ...brut.valeurVerte.A.modele, nAdrFG: 5, nAdrDE: 400, nAdrAC: 200 };
  const concentre = mkVerdict({ ...base, dpe: "G", prix: 200000 }, mkExtrait(brut));
  assert.equal(mkExtrait(brut).valeurVerte.A.modele.nAdrFG, 5);
  assert.equal(concentre.adj.statut, "absent"); assert.match(concentre.adj.message, /trop peu d'immeubles/); assert.equal(concentre.ajuste, null);
  // Fichier v2 / v3 (sans modèle) : pas d'ajustement depuis la commune, message de régénération.
  const ancien = mkVerdict({ ...base, dpe: "G", prix: 200000 }, mkExtrait(commune({ modele: false })));
  assert.equal(ancien.adj.statut, "absent"); assert.match(ancien.adj.message, /régénérer/); assert.equal(ancien.ajuste, null);
  // Pas de DPE : pas d'ajustement
  r = mkVerdict({ ...base, dpe: undefined, prix: 200000 }, c);
  assert.equal(r.adj, null); assert.equal(r.ajuste, null);
  assert.ok(r.mentions.some(m => /pas une expertise/.test(m)));
  assert.ok(!r.mentions.some(m => /effet causal/.test(m)));
});

test("verdict commune : repli sur les ventes récentes, cas impossibles et prix aberrant", () => {
  const sansVv = mkExtrait(commune({ vv: false }));
  const r = mkVerdict({ type: "appartement", surface: 50, prix: 220000, dpe: "G" }, sansVv);
  assert.equal(r.ref.code, "recent"); assert.equal(r.ajuste, null); assert.match(r.ref.libelle, /non actualisés/);
  assert.equal(mkVerdict({ type: "maison", surface: 100, prix: 300000 }, sansVv).statut, "impossible"); // pas de maisons
  assert.equal(mkVerdict({ surface: 50, prix: 200000 }, sansVv).statut, "impossible"); // type inconnu
  assert.equal(mkVerdict({ type: "appartement", surface: 50, prix: 200000 }, null).statut, "impossible");
  assert.equal(mkVerdict({ type: "appartement", surface: 50 }, sansVv).statut, "impossible"); // prix inconnu
  assert.equal(mkVerdict({ type: "appartement", surface: 5000, prix: 200000 }, sansVv).statut, "aberrant");
  assert.ok(mkVerdict({ type: "appartement", surface: 50, prix: 220000 }, mkExtrait(commune({ tousN: 12 }))).mentions[0].includes("fragile"));
  assert.equal(mkExtrait({ nimporte: "quoi" }), null);
});

test("agrégats au format v3 (quartiers IRIS, lot 9 bis) : même verdict commune qu'en v2, quartiers réduits conservés", () => {
  const v2 = commune({ modele: false });
  const v3 = { ...v2, v: 3, iris: [{ c: "693830101", nom: "Part-Dieu 1", t: "H", A: { n: 120, med: 9999, p25: 9000, p75: 11000, medNow: 9999, nNow: 120, recent: { n: 40, med: 9999 } } },
    { c: "<img>", nom: "hostile" }, null], irisCouverture: { iris: 25, publies: 1, ventes: 6000, hors: 3 } };
  const e2 = mkExtrait(v2), e3 = mkExtrait(v3);
  const { iris, ...reste } = e3;
  assert.deepEqual(reste, e2);
  assert.equal(e2.iris, undefined); // v2 : pas de quartiers
  assert.deepEqual(iris, [{ c: "693830101", nom: "Part-Dieu 1", t: "H", A: { n: 120, med: 9999, p25: 9000, p75: 11000, medNow: 9999 } }]); // recent, nNow non gardés
  assert.equal(e3.irisCouverture, undefined); assert.equal(e3.fx, M.MK_EXTRAIT_V);
  const a = { type: "appartement", surface: 50, dpe: "G", prix: 210000 };
  assert.deepEqual(mkVerdict(a, e3), mkVerdict(a, e2));
  assert.deepEqual(mkExtrait({ ...v2, v: 3, iris: [] }).iris, []); // commune découpée sans quartier publié
});

test("quartier IRIS : verdict au quartier (médiane actualisée, fourchette ramenée), repli commune, libellés « vs médiane »", () => {
  const z = (c, A, M) => ({ c, nom: "Quartier " + c.slice(-2), t: "H", ...(A ? { A } : {}), ...(M ? { M } : {}) });
  const c = mkExtrait({ ...commune(), v: 3, iris: [
    z("693830101", { n: 120, med: 5000, p25: 4500, p75: 5500, medNow: 5200, nNow: 120 }),
    z("693830102", { n: 12, med: 3000, p25: 2800, p75: 3300, medNow: null, nNow: 0 }),
    z("693830103", { n: 3, med: null, p25: null, p75: null, medNow: null, nNow: 3 }) ] });
  const a = { type: "appartement", surface: 50, prix: 220000 }; // 4 400 €/m²
  const base = mkVerdict(a, c);
  assert.equal(base.verdict.position, "dans"); // commune : médiane 4 400
  let q = M.mkVerdictIris(a, c, "693830101", "69383", base);
  assert.equal(q.statut, "ok"); assert.equal(q.iris.nom, "Quartier 01");
  assert.equal(q.ref.m2Med, 5200); proche(q.ref.m2Bas, 4500 * 5200 / 5000); proche(q.ref.m2Haut, 5500 * 5200 / 5000);
  assert.equal(q.verdict.position, "sous"); proche(q.verdict.ecart, (4400 / 5200 - 1) * 100);
  assert.equal(M.mkEcartTexte(q.verdict.ecart, "quartier"), "−15 % vs médiane quartier");
  assert.equal(M.mkEcartTexte(base.verdict.ecart), "0 % vs médiane commune");
  assert.equal(M.mkEcartTexte(8.4), "+8 % vs médiane commune");
  // Sans médiane actualisée : prix de la période, signalés non actualisés ; moins de 30 ventes : référence fragile
  q = M.mkVerdictIris(a, c, "693830102", "69383", base);
  assert.equal(q.ref.m2Med, 3000); assert.equal(q.ref.actualise, false); assert.match(q.ref.libelle, /non actualisés/);
  assert.equal(q.verdict.position, "dessus"); assert.match(q.mentions[0], /fragile : 12 ventes/);
  // Ajustement DPE de la commune appliqué au quartier
  const aG = { ...a, dpe: "G" }, baseG = mkVerdict(aG, c);
  assert.equal(baseG.adj.statut, "ok");
  q = M.mkVerdictIris(aG, c, "693830101", "69383", baseG);
  proche(q.ajuste.m2Med, 5200 * baseG.adj.ratio);
  // Repli sur la commune : quartier non publié, trop peu de ventes du type, autre commune, code invalide, v2, maison absente
  for (const [code, insee, ann, com] of [["693830199", "69383", a, c], ["693830103", "69383", a, c], ["693810101", "69381", a, c],
    ["<img>", "69383", a, c], ["693830101", "69383", a, mkExtrait(commune())], ["693830101", "69383", { ...a, type: "maison" }, c], ["693830101", null, a, c]]) {
    const r = M.mkVerdictIris(ann, com, code, insee, base);
    assert.equal(r.statut, "impossible", code + " " + insee); assert.ok(r.message.length > 10);
  }
});

test("lecture : adaptateur dégradé signalé seulement sur une page chargée directement sans sa source structurée", () => {
  // Leboncoin sans __NEXT_DATA__ : lu dans l'affichage, dégradé si la page a été chargée directement
  const inst = { url: "https://www.leboncoin.fr/ad/ventes_immobilieres/3000000001", scripts: [], criteres: { criteria_item_square: "Surface habitable 58 m²",
    criteria_item_real_estate_type: "Type de bien Appartement" }, prixTexte: "249 900 €", titre: "Appartement 58 m²", texteVisible: "" };
  let r = extLire({ ...inst, initial: true });
  assert.equal(r.annonce.prix, 249900); assert.deepEqual(r.degrade, { site: "lbc", attendu: "__NEXT_DATA__ (props.pageProps.ad)", present: false });
  assert.equal(extLire({ ...inst, initial: false }).degrade, null); // navigation interne : attendu
  // __NEXT_DATA__ présent mais sans annonce (format changé) : dégradé, source « inattendue »
  r = extLire({ ...inst, initial: true, scripts: [{ id: "__NEXT_DATA__", type: "application/json", texte: '{"props":{"pageProps":{}}}' }] });
  assert.equal(r.degrade.present, true);
  // Page normale : pas de signal
  assert.equal(extLire({ ...instantane("lbc-annonce.html", LBC_URL), initial: true }).degrade, null);
  assert.equal(extLire({ ...instantane("sl-annonce-nouveau.html", SL_NOUVEAU), initial: true }).degrade, null);
  // SeLoger sans état __UFRN_ sur une page chargée directement
  r = extLire({ url: "https://www.seloger.com/annonces/achat/appartement/paris-15eme-75/270000009.htm", initial: true, scripts: [], criteres: {}, prixTexte: "",
    titre: "Appartement 3 pièces 60 m² 450 000 €", texteVisible: "Prix 450 000 € 60 m² 75015 Paris" });
  assert.equal(r.degrade.site, "seloger"); assert.equal(r.raison, "");
});

// ---------------------------------------------------------------------------
test("liens vers le site : #/estimer relu par estParseQuery, #/dpe avec les champs du formulaire", () => {
  const { estParseQuery } = require("../js/estimer.js");
  const a = { type: "maison", surface: 102.5, pieces: 5, dpe: "E", prix: 315000, cp: "37210", ville: "Vouvray", insee: "37281", conso: 250.4, gesVal: 40, ges: "C" };
  const est = A.extLienEstimer(a);
  assert.ok(est.startsWith("https://scarlaty.github.io/dpe-finder/#/estimer?"));
  const p = estParseQuery(est.split("#/estimer?")[1]);
  assert.deepEqual([p.adresse, p.insee, p.type, p.surf, p.pieces, p.etiq, p.prix, p.R], ["Vouvray 37210", "37281", "M", 102.5, 5, "E", 315000, 300]);
  const rech = A.extLienRecherche(a);
  const q = Object.fromEntries(new URLSearchParams(rech.split("#/dpe?")[1]));
  assert.deepEqual(q, { loc: "37210", type: "maison", surf: "102.5", conso: "250", ges: "40", etiq: "E", etiqGes: "C" });
  const html = fs.readFileSync(path.join(RACINE, "index.html"), "utf8");
  for (const k of Object.keys(q)) assert.match(html, new RegExp(`name="${k}"`), k);
  assert.equal(A.extLienRecherche({ ...a, cp: undefined }), null);
  assert.equal(A.extLienAutorise(rech), true);
  assert.equal(A.extLienAutorise("https://scarlaty.github.io.evil.com/"), false);
  assert.equal(A.extLienAutorise("javascript:alert(1)"), false);
});

// Panneau (content/panel.js) rendu dans un DOM minimal : « Retrouver le DPE de ce bien » juste après « Annonce lue », désactivé avec
// la raison sans code postal, et dans l'en-tête du panneau replié.
function panneauFactice() {
  class Node { constructor() { this.parentNode = null; } get textContent() { return ""; } }
  class Txt extends Node { constructor(t) { super(); this.t = t; } get textContent() { return this.t; } }
  class El extends Node {
    constructor(tag) { super(); this.tagName = tag.toUpperCase(); this.enfants = []; this.attrs = {}; this.ecouteurs = {}; this.classes = new Set(); }
    setAttribute(k, v) { this.attrs[k] = String(v); if (k === "class") this.classes = new Set(String(v).split(/\s+/)); }
    getAttribute(k) { return k in this.attrs ? this.attrs[k] : null; }
    hasAttribute(k) { return k in this.attrs; }
    append(...n) { for (const x of n) { x.parentNode = this; this.enfants.push(x); } }
    replaceChildren(...n) { this.enfants = []; this.append(...n); }
    get childElementCount() { return this.enfants.filter(x => x instanceof El).length; }
    get classList() { const c = this.classes; return { toggle: (k, f) => (f ? c.add(k) : c.delete(k)), contains: k => c.has(k) }; }
    addEventListener(t, f) { (this.ecouteurs[t] = this.ecouteurs[t] || []).push(f); }
    click() { if (!this.hasAttribute("disabled")) for (const f of this.ecouteurs.click || []) f(); }
    get textContent() { return this.enfants.map(x => x.textContent).join(""); }
    attachShadow() { return new El("#shadow"); }
    // Seul sélecteur du panneau : « .t button[aria-controls] » (focus après repli / dépli)
    querySelector(sel) {
      assert.equal(sel, ".t button[aria-controls]");
      return this.tous(x => x.classes.has("t")).flatMap(t => t.tous(x => x.tagName === "BUTTON" && x.hasAttribute("aria-controls")))[0] || null;
    }
    focus() { panneau.focusee = this; }
    remove() {}
    get isConnected() { return true; }
    tous(pred, out = []) { for (const x of this.enfants) if (x instanceof El) { if (pred(x)) out.push(x); x.tous(pred, out); } return out; }
  }
  const document = { createElement: t => new El(t), createTextNode: t => new Txt(t), documentElement: new El("html") };
  const ctx = vm.createContext({ document, Node, CSSStyleSheet: class { constructor() { throw new Error("absent"); } }, URLSearchParams, Intl, Date, console });
  for (const f of ["core/annonce.js", "content/panel.js"]) vm.runInContext(fs.readFileSync(path.join(EXT, f), "utf8"), ctx, { filename: f });
  const panneau = vm.runInContext("ExtPanneau", ctx);
  return panneau;
}
test("panneau : bouton « Retrouver le DPE de ce bien » en haut, désactivé sans code postal, dans l'en-tête replié", () => {
  const P = panneauFactice();
  const ouverts = [];
  const actions = { ouvrir: u => ouverts.push(u), replier() {}, fermer() {}, relire() {}, autoriser() {} };
  const a = { site: "lbc", id: "1", prix: 249900, surface: 58, type: "appartement", dpe: "D", conso: 182, ges: "B", gesVal: 9, cp: "37210", ville: "Vouvray", confiance: "bonne", sources: {} };
  const libelle = "Retrouver le DPE de ce bien";
  const bouton = () => P.boite.tous(x => x.tagName === "BUTTON" && x.textContent === libelle);
  // Déplié : bouton principal juste après le bloc « Annonce lue », avant « Prix au m² et ventes DVF » ; « Estimer » à côté
  P.replie = false;
  P.rendre({ annonce: a }, actions);
  let [b] = bouton();
  assert.ok(b, "bouton présent");
  assert.equal(bouton().length, 1);
  const ordre = P.boite.enfants[1].enfants;
  const iBtns = ordre.indexOf(b.parentNode), iMarche = ordre.findIndex(x => x.tagName === "H3" && /Prix au m²/.test(x.textContent));
  assert.equal(ordre[0].textContent, "Annonce lue");
  assert.ok(iBtns > 0 && iBtns < iMarche, "après « Annonce lue », avant le marché");
  assert.ok(ordre.slice(1, iBtns).every(x => x.tagName !== "H3"), "aucune autre section avant le bouton");
  assert.deepEqual(b.parentNode.enfants.map(x => x.textContent), [libelle, "Estimer"]);
  assert.ok(b.classes.has("prim") && !b.hasAttribute("disabled"));
  assert.match(b.getAttribute("title"), /nouvel onglet/); assert.match(b.getAttribute("title"), /ADEME/);
  b.click();
  assert.deepEqual(ouverts, [A.extLienRecherche(a)]);
  assert.ok(ouverts[0].includes("#/dpe?loc=37210"));
  assert.ok(!P.boite.tous(x => /Analyse complète/.test(x.textContent)).length, "ancien libellé retiré");
  // Sans code postal : bouton désactivé, raison visible et reliée au bouton ; aucun lien ouvert au clic
  P.rendre({ annonce: { ...a, cp: undefined } }, actions);
  [b] = bouton();
  assert.ok(b && b.hasAttribute("disabled"), "désactivé");
  const raison = P.boite.tous(x => x.getAttribute("id") === b.getAttribute("aria-describedby"));
  assert.equal(raison.length, 1);
  assert.match(raison[0].textContent, /Code postal non lu/);
  assert.equal(b.getAttribute("title"), raison[0].textContent);
  b.click();
  assert.equal(ouverts.length, 1);
  // Replié : bouton dans l'en-tête, avant les boutons Déplier et Masquer ; contenu non rendu
  P.replie = true;
  P.rendre({ annonce: a }, actions);
  [b] = bouton();
  const t = P.boite.enfants[0];
  assert.ok(b && b.parentNode === t, "dans l'en-tête");
  assert.deepEqual(t.enfants.map(x => x.textContent), ["DPE Finder", libelle, "▴", "×"]);
  assert.equal(P.boite.enfants[1].enfants.length, 0);
  b.click();
  assert.equal(ouverts.length, 2);
  // Repli / dépli au clic : le focus revient sur le bouton Déplier / Replier (pas sur « Retrouver », premier bouton de l'en-tête)
  const btnRepli = () => P.boite.enfants[0].enfants.find(x => x.getAttribute("aria-controls") === "dpef-c");
  btnRepli().click();
  assert.equal(P.replie, false);
  assert.equal(P.focusee && P.focusee.textContent, "▾");
  btnRepli().click();
  assert.equal(P.replie, true);
  assert.equal(P.focusee && P.focusee.textContent, "▴");
  // Replié sans code postal : rien d'inactif dans l'en-tête (la raison est donnée panneau déplié)
  P.rendre({ annonce: { ...a, cp: undefined } }, actions);
  assert.equal(bouton().length, 0);
  assert.deepEqual(P.boite.enfants[0].enfants.map(x => x.textContent), ["DPE Finder", "▴", "×"]);
  // Annonce pas encore lue : pas de bouton (replié ou déplié)
  P.rendre({ annonce: null }, actions);
  assert.equal(bouton().length, 0);
  P.replie = false;
  P.rendre({ annonce: null, message: "Lecture de l'annonce…" }, actions);
  assert.equal(bouton().length, 0);
});

// ---------------------------------------------------------------------------
const manifest = JSON.parse(fs.readFileSync(path.join(EXT, "manifest.json"), "utf8"));

test("manifeste MV3 valide : champs requis, fichiers présents, Chrome et Firefox", () => {
  assert.equal(manifest.manifest_version, 3);
  assert.match(manifest.version, /^\d+\.\d+\.\d+$/);
  const loc = JSON.parse(fs.readFileSync(path.join(EXT, "_locales", manifest.default_locale, "messages.json"), "utf8"));
  const msg = s => s.replace(/^__MSG_(\w+)__$/, (_, k) => loc[k].message);
  assert.ok(msg(manifest.name).length <= 75); assert.ok(msg(manifest.description).length <= 132);
  assert.equal(manifest.background.service_worker, "bg.js");
  assert.equal(manifest.background.scripts.at(-1), "bg.js");
  const g = manifest.browser_specific_settings.gecko;
  assert.match(g.id, /@/); assert.equal(g.strict_min_version, "140.0");
  assert.deepEqual(g.data_collection_permissions.required, ["websiteContent"]);
  // Firefox pour Android ne lit data_collection_permissions qu'à partir de la 142 (avertissement de web-ext lint sinon)
  assert.equal(manifest.browser_specific_settings.gecko_android.strict_min_version, "142.0");
  const fichiers = [manifest.background.service_worker, ...manifest.background.scripts, ...manifest.content_scripts.flatMap(c => c.js),
    manifest.action.default_popup, ...Object.values(manifest.icons), ...Object.values(manifest.action.default_icon)];
  for (const f of fichiers) assert.ok(fs.existsSync(path.join(EXT, f)), f);
  // importScripts du service worker (Chrome) = scripts d'arrière-plan de Firefox
  const bg = fs.readFileSync(path.join(EXT, "bg.js"), "utf8");
  const imp = JSON.parse("[" + /importScripts\(([^)]*)\)/.exec(bg)[1] + "]");
  assert.deepEqual(imp, manifest.background.scripts.slice(0, -1));
  // Fichiers référencés par le menu
  const pop = fs.readFileSync(path.join(EXT, "popup", "popup.html"), "utf8");
  for (const m of pop.matchAll(/(?:src|href)="(\.\.\/[^"]+|[a-z]+\.(?:js|css))"/g)) assert.ok(fs.existsSync(path.join(EXT, "popup", m[1])), m[1]);
});

test("manifeste : permissions minimales, pas de code distant", () => {
  assert.deepEqual(manifest.permissions, ["storage"]);
  for (const p of ["tabs", "webNavigation", "scripting", "cookies", "webRequest", "history", "<all_urls>", "activeTab", "downloads"])
    assert.ok(!manifest.permissions.includes(p), p);
  // Obligatoires : les portails lus, l'API Géo et les données du seul site DPE Finder (chemin restreint)
  assert.deepEqual([...manifest.host_permissions].sort(), ["https://geo.api.gouv.fr/*", "https://scarlaty.github.io/dpe-finder/*",
    "https://www.leboncoin.fr/*", "https://www.pap.fr/*", "https://www.seloger.com/*"]);
  // Facultatives, demandées à l'usage (menu de l'extension) : Investir, quartier IRIS, recherche de la vente, DPE probables (ADEME)
  assert.deepEqual([...manifest.optional_host_permissions].sort(), ["https://apicarto.ign.fr/*", "https://app.dvf.etalab.gouv.fr/*",
    "https://data.ademe.fr/data-fair/api/v1/datasets/dpe03existant/*", "https://data.geopf.fr/wfs/*", "https://loyerconforme.com/*",
    "https://tabular-api.data.gouv.fr/*"]);
  assert.equal(manifest.optional_permissions, undefined);
  assert.ok(!JSON.stringify(manifest).includes('"https://scarlaty.github.io/*"'));
  assert.equal(manifest.web_accessible_resources, undefined); // rien d'exposé aux pages
  for (const c of manifest.content_scripts) for (const m of c.matches) assert.ok(manifest.host_permissions.includes(m), m);
  const csp = manifest.content_security_policy.extension_pages;
  assert.match(csp, /script-src 'self'/); assert.doesNotMatch(csp, /unsafe|http:|\*/);
  // Aucun code distant ni évaluation dynamique dans l'extension
  const tous = [];
  const parcourir = d => { for (const f of fs.readdirSync(d, { withFileTypes: true })) f.isDirectory() ? parcourir(path.join(d, f.name)) : tous.push(path.join(d, f.name)); };
  parcourir(EXT);
  for (const f of tous.filter(f => /\.(js|html)$/.test(f))) {
    const s = fs.readFileSync(f, "utf8");
    assert.doesNotMatch(s, /\beval\(|new Function\(|<script[^>]+src="https?:/, f);
    if (!f.includes(`${path.sep}lib${path.sep}`)) assert.doesNotMatch(s, /\.innerHTML\s*=|insertAdjacentHTML|outerHTML\s*=/, f);
  }
  // Le script de contenu n'appelle pas le réseau (tout passe par le service worker, jamais vers les portails)
  for (const f of manifest.content_scripts[0].js.filter(f => !f.startsWith("lib/")))
    assert.doesNotMatch(fs.readFileSync(path.join(EXT, f), "utf8"), /\bfetch\(|XMLHttpRequest|sendBeacon/, f);
  assert.doesNotMatch(fs.readFileSync(path.join(EXT, "bg.js"), "utf8"), /fetch\([^)]*(leboncoin|seloger)/);
});

test("copies synchronisées : extension/lib/ à jour avec js/ (sinon : node scripts/extension/sync.js)", () => {
  assert.deepEqual(sync.copiesPerimees(), []);
  const site = require("../extension/lib/site.js"), est = require("../js/estimer.js"), vd = require("../js/verdict.js");
  const groupes = est.estGroupesCommune(commune(), "A");
  assert.deepEqual(site.estAjustementDpe("G", groupes, "x", "c"), est.estAjustementDpe("G", groupes, "x", "c"));
  assert.deepEqual(site.verdictCalcul(200000, 50, { valeur: 210000, bas: 190000, haut: 230000 }), vd.verdictCalcul(200000, 50, { valeur: 210000, bas: 190000, haut: 230000 }));
  assert.throws(() => sync.extraireDeclaration("const a = 1;\n", "absente", "x.js"), /introuvable/);
  assert.equal(sync.extraireDeclaration("// c\nfunction f(x) {\n  return x;\n}\n\nconst g = 2;\n", "f"), "function f(x) {\n  return x;\n}");
});

test("noms globaux : scripts de contenu, arrière-plan et menu compilés ensemble sans redéclaration", () => {
  const lots = {
    contenu: manifest.content_scripts[0].js,
    arriere: manifest.background.scripts,
    menu: ["core/annonce.js", "popup/popup.js"],
  };
  for (const [nom, fichiers] of Object.entries(lots)) {
    const code = fichiers.map(f => `// ---- ${f}\n` + fs.readFileSync(path.join(EXT, f), "utf8")).join("\n;\n");
    assert.doesNotThrow(() => new vm.Script(code, { filename: nom + ".js" }), nom);
    const vus = new Map(), doublons = [];
    for (const f of fichiers) for (const m of fs.readFileSync(path.join(EXT, f), "utf8").matchAll(/^(?:async\s+)?(?:function\*?|const|let|var|class)\s+([A-Za-z_$][\w$]*)/gm)) {
      if (vus.has(m[1]) && vus.get(m[1]) !== f) doublons.push(`${m[1]} (${vus.get(m[1])} et ${f})`); else vus.set(m[1], f);
    }
    assert.deepEqual(doublons, [], nom);
  }
});

test("scripts de contenu exécutés dans un contexte sans module (comme dans le navigateur) : lecture d'une fixture", () => {
  // Les scripts de contenu sont chargés dans l'ordre du manifeste dans un contexte vm sans `module` ni `require`.
  const ctx = vm.createContext({ URL, URLSearchParams, Intl, console });
  for (const f of manifest.content_scripts[0].js.filter(f => f !== "content/detect.js" && f !== "content/panel.js"))
    vm.runInContext(fs.readFileSync(path.join(EXT, f), "utf8"), ctx, { filename: f });
  ctx.inst = instantane("sl-annonce-nouveau.html", SL_NOUVEAU);
  const a = vm.runInContext("extLire(inst).annonce", ctx);
  assert.equal(a.id, "26TESTNOUV02");
  assert.equal(a.dpe, "D"); assert.equal(a.conso, 191); assert.equal(a.prix, 1820000);
  ctx.c = mkExtrait(commune());
  const v = vm.runInContext("mkVerdict({ type: 'appartement', surface: 50, prix: 300000, dpe: 'G' }, c)", ctx);
  assert.equal(v.verdict.position, "dessus"); assert.equal(v.adj.statut, "ok");
});

test("paquets : archive ZIP lisible, manifeste adapté à chaque navigateur, sources non publiées", () => {
  const pack = require("../scripts/extension/pack.js");
  assert.equal(pack.crc32(Buffer.from("123456789")).toString(16), "cbf43926");
  const z = pack.zip([{ nom: "a.txt", donnees: Buffer.from("bonjour bonjour bonjour") }]);
  assert.equal(z.readUInt32LE(0), 0x04034b50);
  assert.equal(z.readUInt32LE(z.length - 22), 0x06054b50);
  const zlib = require("node:zlib");
  const nomL = z.readUInt16LE(26), taille = z.readUInt32LE(18);
  assert.equal(zlib.inflateRawSync(z.subarray(30 + nomL, 30 + nomL + taille)).toString(), "bonjour bonjour bonjour");
  const ch = pack.manifestePour("chrome", manifest), ff = pack.manifestePour("firefox", manifest);
  assert.deepEqual(ch.background, { service_worker: "bg.js" }); assert.equal(ch.browser_specific_settings, undefined);
  assert.equal(ff.background.service_worker, undefined); assert.ok(ff.background.scripts.includes("bg.js")); assert.ok(ff.browser_specific_settings.gecko);
  const liste = pack.lister(EXT);
  assert.ok(liste.includes("manifest.json") && liste.includes("lib/parse.js"));
  assert.ok(!liste.some(f => /\.md$/.test(f)));
  // Politique de confidentialité publiée avec le site (les .md ne le sont pas) ; le dossier de l'extension et dist/ ne le sont pas
  const wf = fs.readFileSync(path.join(RACINE, ".github", "workflows", "publier-site.yml"), "utf8");
  assert.ok(fs.existsSync(path.join(RACINE, "confidentialite.html")));
  assert.match(wf, /--exclude '\/extension'/); assert.match(wf, /--exclude '\/dist'/);
  assert.match(fs.readFileSync(path.join(RACINE, ".gitignore"), "utf8"), /^dist\/$/m);
  assert.match(fs.readFileSync(path.join(EXT, "popup", "popup.html"), "utf8"), /confidentialite\.html/);
});

test("navigation interne : affichage déjà observé sous une autre annonce refusé (lu, abandonné ou relu)", () => {
  const { extAffichageAncien, extMemoriser } = require("../extension/content/lire.js");
  const vus = new Map();
  // A lue (chargement complet), puis B : tant que l'affichage est celui de A, il n'est pas lu sous l'id de B
  assert.equal(extAffichageAncien(vus, "sigA", "lbc:A"), false); extMemoriser(vus, "sigA", "lbc:A");
  assert.equal(extAffichageAncien(vus, "sigA", "lbc:B"), true);
  // B affichée mais lecture abandonnée (l'utilisateur repart), puis C pendant que l'affichage est encore B : refusé aussi
  assert.equal(extAffichageAncien(vus, "sigB", "lbc:B"), false); extMemoriser(vus, "sigB", "lbc:B");
  assert.equal(extAffichageAncien(vus, "sigB", "lbc:C"), true);
  // Nouvelle lecture de B avec le même affichage : acceptée
  assert.equal(extAffichageAncien(vus, "sigB", "lbc:B"), false);
  // La première clé observée fait foi ; mémoire bornée
  extMemoriser(vus, "sigB", "lbc:C"); assert.equal(vus.get("sigB"), "lbc:B");
  for (let i = 0; i < 100; i++) extMemoriser(vus, "s" + i, "k" + i);
  assert.ok(vus.size <= 30);
  // detect.js applique cette décision à chaque instantané (y compris ceux d'une lecture abandonnée)
  const det = fs.readFileSync(path.join(EXT, "content", "detect.js"), "utf8");
  assert.match(det, /extAffichageAncien\(vus, sig, cle\)/); assert.match(det, /extMemoriser\(vus, sig, cle\)/);
  assert.match(det, /insee: inseeIndice/); // l'indice INSEE du portail sert seulement à geo.api.gouv.fr
  // Code INSEE validé rattaché à la clé de l'entrée enregistrée (réponse « vu »), pas à celle de l'URL
  assert.match(det, /cleHisto = vue\.histo && vue\.histo\.entree && typeof vue\.histo\.entree\.cle === "string" \? vue\.histo\.entree\.cle/);
  assert.match(det, /t: "marche", [^\n]*cle: cleHisto \}/);
});

test("SeLoger ancien format : code INSEE validé gardé sous la clé enregistrée (référence du JSON), pas sous l'id de l'URL", () => {
  const a = extLire(instantane("sl-annonce-ancien.html", SL_ANCIEN)).annonce;
  const cleUrl = `seloger:${slIdDepuisUrl(SL_ANCIEN).id}`;
  const etat = S.stEtatVide();
  const { entree } = S.stEnregistrer(etat, { ...a, description: undefined });
  assert.notEqual(entree.cle, cleUrl); // seloger:26TESTANCN01 ≠ seloger:270000001
  assert.equal(S.stFixerInsee(etat, cleUrl, "97411", a.cp), false); // ancienne clé envoyée par detect.js : rien n'était gardé
  assert.equal(S.stFixerInsee(etat, entree.cle, "97411", a.cp), true);
  assert.equal(etat.annonces[entree.cle].insee, "97411");
});

test("prix affiché : montants au m² ou mensuels écartés ; SeLoger sans état → périmé", () => {
  assert.deepEqual([lbcDepuisDom({}, "249 900 € 4 309 €/m²").prix, lbcDepuisDom({}, "249 900 € 4 309 €/m²").oldPrice], [249900, null]);
  assert.equal(lbcDepuisDom({}, "1 250 € / mois 249 900 €").prix, 249900);
  const { slDepuisScripts } = require("../extension/content/adapters/seloger.js");
  assert.equal(slDepuisScripts(["var x = 1;"], SL_NOUVEAU).perime, true);
  assert.equal(slDepuisScripts(["var x = 1;"], "https://www.seloger.com/").perime, false);
});

test("historique : GES différents → pas de « bien similaire » ; dates futures d'un import écartées", () => {
  const etat = S.stEtatVide();
  S.stEnregistrer(etat, { ...annonceLbc("3000000011", 200000), conso: undefined, gesVal: undefined, ges: "E" }, J("2026-11-01"));
  const cur = S.stEnregistrer(etat, { ...annonceLbc("3000000012", 200000), conso: undefined, gesVal: undefined, ges: "B" }, J("2026-11-02")).entree;
  assert.deepEqual(S.stRapprocher(etat, cur), { fortes: [], faibles: [] });
  const e = S.stNettoyerEntree({ site: "lbc", id: "1", prem: "2026-01-01", datePub: "2099-01-01", dateMaj: "2099-01-01",
    prix: [{ j: "2026-01-01", p: 300000 }, { j: "2099-01-01", p: 100000 }] });
  assert.deepEqual(e.prix, [{ j: "2026-01-01", p: 300000 }]);
  assert.equal(e.datePub, undefined); assert.equal(e.dateMaj, undefined);
});

// Scripts de contenu chargés dans un document factice encore en cours d'analyse HTML (readyState « loading ») : tout accès au DOM
// ou à window autre que l'état et les écouteurs est relevé (le document serait incomplet : données intégrées absentes).
function contenuPendantAnalyse(href) {
  const ecouteurs = {}, envois = [], acces = [], stockage = [];
  const etat = { readyState: "loading", visibilityState: "visible" };
  const ecoute = { addEventListener: (t, f) => { (ecouteurs[t] = ecouteurs[t] || []).push(f); },
    removeEventListener: (t, f) => { ecouteurs[t] = (ecouteurs[t] || []).filter(g => g !== f); } };
  const piege = (nom, permis) => new Proxy({}, { get: (_, k) => {
    if (k in permis) return permis[k];
    if (etat.readyState === "loading") { acces.push(`${nom}.${String(k)}`); return undefined; }
    return k === "querySelectorAll" || k === "getElementsByTagName" ? () => [] : k === "querySelector" || k === "getElementById" ? () => null : undefined;
  } });
  const doc = piege("document", new Proxy(ecoute, { has: (o, k) => k in o || k in etat, get: (o, k) => k in etat ? etat[k] : o[k] }));
  const ctx = vm.createContext({
    URL, URLSearchParams, Intl, console, document: doc, location: { href }, window: piege("window", { addEventListener() {} }),
    performance: { getEntriesByType: () => [] }, setInterval: () => 0, setTimeout: () => 0, clearTimeout() {},
    chrome: { runtime: { sendMessage: m => { envois.push(m && m.t); return new Promise(() => {}); }, onMessage: { addListener() {} } },
      storage: { local: { get: k => { stockage.push(k); return new Promise(() => {}); } } } },
  });
  for (const f of manifest.content_scripts[0].js) vm.runInContext(fs.readFileSync(path.join(EXT, f), "utf8"), ctx, { filename: f });
  const declencher = t => { for (const f of [...(ecouteurs[t] || [])]) f(); };
  return { ctx, etat, envois, acces, stockage, declencher };
}

test("injection à document_start : rien n'est lu ni affiché avant la fin de l'analyse HTML, départ à readyState « interactive »", () => {
  assert.equal(manifest.content_scripts[0].run_at, "document_start");
  const { ctx, etat, envois, acces, stockage, declencher } = contenuPendantAnalyse("https://www.leboncoin.fr/ad/ventes_immobilieres/3000000001");
  // Pendant l'analyse HTML : aucun accès au DOM ; seule la préférence de la section « Investir » est lue (content/investir.js), dans
  // le stockage (aucun message au service worker, qui peut être figé)
  assert.deepEqual(acces, []); assert.deepEqual(envois, []); assert.deepEqual(stockage, ["prefs"]);
  etat.readyState = "interactive"; declencher("readystatechange");
  assert.deepEqual(stockage, ["prefs", "prefs"]); // analyse de l'annonce lancée (préférences lues avant le panneau « Lecture de l'annonce… »)
  declencher("DOMContentLoaded"); etat.readyState = "complete"; declencher("readystatechange");
  assert.deepEqual(stockage, ["prefs", "prefs"]); assert.deepEqual(envois, []); // une seule fois
  // Injection tardive (document déjà analysé) : départ immédiat
  let n = 0;
  vm.runInContext("extDomPret", ctx)(() => n++);
  assert.equal(n, 1);
});

test("injection à document_start, page de résultats : badges sans accès au DOM avant la fin de l'analyse HTML", () => {
  const { etat, envois, acces, stockage, declencher } = contenuPendantAnalyse("https://www.leboncoin.fr/recherche?category=9&locations=Tours");
  assert.deepEqual(acces, []); assert.deepEqual(envois, []); assert.deepEqual(stockage, ["prefs"]); // préférence « Investir » seulement (stockage)
  etat.readyState = "interactive"; declencher("readystatechange");
  // Préférence des badges lue une fois le HTML analysé, au service worker (badges.js ne lit pas le stockage : tout leur contenu vient
  // de toute façon du service worker)
  assert.deepEqual(acces, []); assert.deepEqual(envois, ["prefs"]); assert.deepEqual(stockage, ["prefs"]);
});
