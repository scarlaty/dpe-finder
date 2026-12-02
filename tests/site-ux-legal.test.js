// Lot « fix/site-ux-legal » : libellés (élargissement, complément, GES), attributions Panoramax, glossaire, code INSEE du comparateur,
// communes en Prospection, TRI, titres et périodes, pages statiques (mentions, glossaire, favicon), SRI et CSP d'index.html.
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const RACINE = path.join(__dirname, "..");
const lire = f => fs.readFileSync(path.join(RACINE, f), "utf8");
const R = require("../js/rules.js");
const A = require("../js/attribution.js");
const G = require("../js/glossaire.js");
const CCM = require("../js/comparateur-communes.js");
const P = require("../js/prospection.js");
const RQ = require("../js/risques.js");
const COM = require("../js/commune.js");
const D = require("./fixtures/commune-69383.json");

// router.js : script de navigateur ; évalué avec des bouchons DOM minimaux pour tester ses fonctions pures.
function chargerRouteur() {
  const el = { addEventListener() {}, textContent: "", dataset: {} };
  const ctx = { console, URLSearchParams, URL, history: { replaceState() {} }, location: { hash: "" }, periodeTexte: R.periodeTexte,
    esc: s => String(s ?? "").replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c])),
    document: { title: "", addEventListener() {}, getElementById: () => null, body: { dataset: {}, classList: { remove() {}, add() {} } } },
    window: { addEventListener() {} }, $: () => el, $$: () => [], module: { exports: {} } };
  ctx.module.exports = {};
  vm.createContext(ctx);
  vm.runInContext(lire("js/router.js"), ctx);
  return ctx.module.exports;
}

test("wideningNote : une phrase lisible avant le compte des résultats", () => {
  assert.equal(R.wideningNote({ desc: "Tolérances élargies : consommation et GES à ±3, surface à ±5 m²" }),
    "Recherche élargie (tolérances élargies : consommation et GES à ±3, surface à ±5 m²). ");
  assert.equal(R.wideningNote({ desc: "Sans l'étage, les étiquettes DPE/GES ni le coût annuel" }), "Recherche élargie (sans l'étage, les étiquettes DPE/GES ni le coût annuel). ");
  assert.equal(R.wideningNote(null), "Recherche élargie. ");
  for (const s of R.wideningPlan({ loc: "69003", conso: "250", ges: "40", surf: "50", etiq: "E", anMin: "1950" })) {
    const t = R.wideningNote(s);
    assert.ok(!/ : .* : .* : /.test(t.replace(/\(.*\)/, "()")), t); // plus de « … élargissant : Tolérances élargies : … »
    assert.match(t, /^Recherche élargie \([a-zé]/);
  }
});

test("gesClasseIncoherente : seuils DPE 2021, tolérance d'arrondi, altitude et petites surfaces", () => {
  assert.equal(R.gesClasseIncoherente(21, "C", 50), null);         // 11 ≤ 21 < 30 : C
  assert.equal(R.gesClasseIncoherente(5.9, "A", 50), null);
  const b = R.gesClasseIncoherente(21, "B", 50);
  assert.deepEqual(b.attendues, ["C"]);
  assert.match(b.message, /Classe GES B incohérente avec 21 kg CO₂\/m²\/an \(classe C attendue/);
  assert.equal(R.gesClasseIncoherente(11, "B", 50), null);         // 10,5 arrondi à 11 : B ou C
  assert.equal(R.gesClasseIncoherente(75, "E", 50), null);         // altitude > 800 m : E jusqu'à 80
  assert.equal(R.gesClasseIncoherente(75, "F", 50), null);
  assert.deepEqual(R.gesClasseIncoherente(5, "D", 50).attendues, ["A"]);
  assert.deepEqual(R.gesClasseIncoherente(120, "C", 60).attendues, ["G"]);
  assert.equal(R.gesClasseIncoherente(21, "B", 30), null);         // < 40 m² : classe meilleure possible (seuils 2024)
  assert.equal(R.gesClasseIncoherente(21, "B", ""), null);         // surface inconnue : idem
  assert.ok(R.gesClasseIncoherente(21, "E", 30));                  // mais pas pire
  assert.equal(R.gesClasseIncoherente("21,4", "C", "50"), null);   // virgule décimale
  for (const v of [["", "C"], [21, ""], [21, "H"], [21, "CD"], [-1, "A"], ["abc", "A"]]) assert.equal(R.gesClasseIncoherente(v[0], v[1], 50), null, String(v));
});

test("complementParts : références de dossier et noms de client écartés, doublons retirés", () => {
  const c = (l, b, n, e) => R.complementParts({ complement_adresse_logement: l, complement_adresse_batiment: b, nom_residence: n, numero_etage_appartement: e });
  assert.deepEqual(c("Etage 4; Porte 39", "260104", null, 0), [{ k: "logement", v: "Etage 4; Porte 39" }]);
  assert.deepEqual(c("Etage : 2ème 822", "BRICE LOT 822 120122", null, 0), [{ k: "logement", v: "Etage : 2ème 822" }]);
  assert.deepEqual(c("NC", "26/GDE/2041", null, 0), []);
  assert.deepEqual(c("1--24-DPE-4190-PP-701668-20260105", null, null, 0), []);
  assert.deepEqual(c("1-Résidence 7 rue Gosselet-1-LogZone", null, null, null), []);
  assert.deepEqual(c("Droite", "Bâtiment B", null, 1), [{ k: "logement", v: "Droite" }, { k: "batiment", v: "Bâtiment B" }, { k: "etage", v: "étage 1" }]);
  assert.deepEqual(c("Apt 12", "Apt 12", "  Les   Lilas ", 2), [{ k: "logement", v: "Apt 12" }, { k: "residence", v: "Les Lilas" }, { k: "etage", v: "étage 2" }]);
  assert.deepEqual(c("ETG 3", null, null, 3), [{ k: "logement", v: "ETG 3" }]);   // étage déjà dit
  // Revue : vraies informations conservées
  assert.deepEqual(c("3/4", "B", null, 0), [{ k: "logement", v: "3/4" }, { k: "batiment", v: "B" }]);
  assert.deepEqual(c("5/7", "A2", null, 0), [{ k: "logement", v: "5/7" }, { k: "batiment", v: "A2" }]);
  assert.deepEqual(c("Esc 12 apt 3", "Esc 1", null, 0), [{ k: "logement", v: "Esc 12 apt 3" }, { k: "batiment", v: "Esc 1" }]); // mots entiers
  assert.deepEqual(c("Esc 1 apt 3", "Esc 1", null, 0), [{ k: "logement", v: "Esc 1 apt 3" }]);
  assert.deepEqual(c("Apt 2", "DEBAERE 080125", null, 0), [{ k: "logement", v: "Apt 2" }]);           // nom de client écarté
  assert.deepEqual(c("Apt 2", "59/2024/04/1944", null, 0), [{ k: "logement", v: "Apt 2" }]);
  // Contre-revue : valeurs nominatives ou de dossier contenant un mot d'adresse, saisies vides
  for (const b of ["M. et Mme MORVAN 111 BLD DE MENILMONTANT BAT B R+6 DROITE", "25_04752_SCI PORTAL_Appt 8", "9886-SAS MADERAY-060126 APPT3",
    "Diagperformance0872 - MFOUSSIE (Appt 2)", "D2511029-TRANSACTIONS ET PATRIMONE Appt 1"])
    assert.deepEqual(c("Apt 2", b, null, 0), [{ k: "logement", v: "Apt 2" }], b);
  for (const v of ["Sans objet", "Etage :", "Bat. N/A", "Ce bien ne fait pas partie d'une copropriété"]) assert.deepEqual(c(v, null, null, 0), [], v);
  for (const v of ["Bâtiment", "Immeuble", "0022"]) assert.deepEqual(c(null, null, v, 0), [], v);
  assert.deepEqual(c("321", null, "Résidence Les Tilleuls", 0), [{ k: "logement", v: "321" }, { k: "residence", v: "Résidence Les Tilleuls" }]);
  assert.deepEqual(R.complementParts(null), []);
  // Prospection : même nettoyage quand rules.js est chargé (navigateur) ; repli brut sous Node seul.
  assert.equal(P.proComplement({ complement_adresse_logement: "Apt 3", numero_etage_appartement: "2" }), "Apt 3 · étage 2");
});

test("pxAttribution / pxCredit : auteur et licence propres à chaque photo Panoramax", () => {
  const ign = { properties: { license: "etalab-2.0", "geovisio:producer": "métropole européenne de lille" },
    providers: [{ name: "métropole européenne de lille", roles: ["producer"] }],
    links: [{ rel: "license", href: "https://alliance.numerique.gouv.fr/licence-ouverte-open-licence/" }] };
  assert.deepEqual(A.pxAttribution(ign), { auteur: "métropole européenne de lille", licence: "Licence Ouverte 2.0", url: "https://www.etalab.gouv.fr/licence-ouverte-open-licence/" });
  const osm = { properties: { license: "CC-BY-SA-4.0", "geovisio:producer": "motocultrice" },
    providers: [{ name: "motocultrice", roles: ["producer"] }, { name: "overflorian", roles: ["producer"] }, { name: "hôte", roles: ["host"] }] };
  const a = A.pxAttribution(osm);
  assert.equal(a.auteur, "motocultrice, overflorian");
  assert.equal(a.licence, "CC BY-SA 4.0");
  assert.equal(A.pxCredit(a), "© motocultrice, overflorian · CC BY-SA 4.0");
  // Licence inconnue : identifiant brut et lien rel=license s'il est http(s) ; jamais de javascript:
  assert.deepEqual(A.pxAttribution({ properties: { license: "LicenceX", "geovisio:producer": "Bob" }, links: [{ rel: "license", href: "https://ex.org/l" }] }),
    { auteur: "Bob", licence: "LicenceX", url: "https://ex.org/l" });
  assert.equal(A.pxAttribution({ properties: { license: "X" }, links: [{ rel: "license", href: "javascript:alert(1)" }] }).url, "");
  assert.equal(A.pxCredit(A.pxAttribution({})), "© auteur non précisé · licence non précisée");
});

test("glossaire : chaque terme a son ancre dans glossaire.html ; bouton « ? » accessible et échappé", () => {
  const html = lire("glossaire.html");
  for (const k of Object.keys(G.GLOSSAIRE)) assert.match(html, new RegExp(`<dt id="${k}">`), k);
  const b = G.glossBtn("fourchette");
  assert.match(b, /<button type="button" class="gl-q" aria-expanded="false" aria-controls="(gl-fourchette-\d+)" aria-label="Définition : Fourchette 25–75 %">\?<\/button>/);
  const id = b.match(/aria-controls="([^"]+)"/)[1];
  assert.match(b, new RegExp(`<span class="gl-pop" id="${id}" role="note" hidden>`));
  assert.match(b, /href="glossaire\.html#fourchette"/);
  assert.notEqual(G.glossBtn("fourchette").match(/aria-controls="([^"]+)"/)[1], id); // identifiants uniques
  assert.equal(G.glossBtn("inconnu"), "");
  assert.match(G.GLOSSAIRE.actualisee.def, /Province/); // indice souvent non local (js/indices.js)
  assert.match(html, /Province/);
  // Textes RGPD : pas d'affirmation « ne contiennent pas de nom » (les compléments libres en contiennent parfois)
  for (const f of ["mentions.html", "js/prospection.js"]) assert.ok(!/ne contiennent (?:aucun|pas de) nom/.test(lire(f)), f);
});

test("comparateur : le code INSEE n'est plus présenté comme un code postal (« INSEE 69383 »)", () => {
  const rows = CCM.ccmLignes([{ code: "69383", statut: "ok", data: D }], "A");
  const h = CCM.ccmTableHtml(rows, "med", "asc");
  assert.match(h, /<abbr title="[^"]*INSEE[^"]*">INSEE<\/abbr> 69383/);
  assert.ok(!/<span class="hint">69383<\/span>/.test(h));
  assert.equal(CCM.ccmInseeLib("<x>"), `<abbr title="Code officiel géographique de la commune (INSEE), différent du code postal">INSEE</abbr> &lt;x&gt;`);
});

test("proResoudreLoc : noms de commune remplacés par leurs codes postaux, erreurs lisibles", async () => {
  const base = { roubaix: { nom: "Roubaix", codesPostaux: ["59100"] }, lille: { nom: "Lille", codesPostaux: ["59000", "59160", "59260"] } };
  const appels = [];
  const chercher = async n => { appels.push(n); const c = base[n.toLowerCase()]; return c ? [c] : []; };
  assert.deepEqual(await P.proResoudreLoc("Roubaix", chercher), { loc: "59100", communes: ["Roubaix"], homonymes: [], ambigus: [] });
  assert.deepEqual(await P.proResoudreLoc("Lille, 59100 ; 59100", chercher), { loc: "59000,59160,59260,59100", communes: ["Lille"], homonymes: [], ambigus: [] });
  assert.deepEqual(await P.proResoudreLoc("59100 Roubaix", chercher), { loc: "59100", communes: ["Roubaix"], homonymes: [], ambigus: [] }); // code saisi gardé
  assert.deepEqual(await P.proResoudreLoc("69003 69006", chercher), { loc: "69003,69006", communes: [], homonymes: [], ambigus: [] });
  // Homonymes : signalés comme ambigus (liste de choix à la validation, voir tests/estimer-prospection.test.js)
  const sd = async () => [{ nom: "Saint-Denis", codesPostaux: ["97400"] }, { nom: "Saint-Denis", codesPostaux: ["93200"] }, { nom: "Saint-Denis-lès-Bourg", codesPostaux: ["01000"] }];
  const r = await P.proResoudreLoc("Saint-Denis", sd);
  assert.equal(r.loc, "97400");
  assert.deepEqual(r.homonymes, ["Saint-Denis"]);
  assert.equal(r.ambigus.length, 1);
  const msg = P.proMessageResolution(await P.proResoudreLoc("Roubaix", chercher), "59100");
  assert.match(msg, /Codes postaux retenus pour Roubaix : 59100\./);
  assert.match(msg, /Un code postal peut couvrir plusieurs communes/);
  assert.equal(P.proMessageResolution({ communes: [], homonymes: [] }, ""), "");
  await assert.rejects(P.proResoudreLoc("Roubaixx", chercher), /Commune « Roubaixx » introuvable/);
  assert.equal(P.proValidateLoc(P.proNormLoc((await P.proResoudreLoc("Roubaix, Lille", chercher)).loc)), "");
  assert.ok(P.proVeutCommune("Roubaix") && P.proVeutCommune("59100 Roubaix") && !P.proVeutCommune("2A") && !P.proVeutCommune("69003"));
  assert.match(P.proValidateLoc("Roubaix"), /choisissez une commune/);
});

test("risqInondation : pas de « TRI TRI Lille » (libellé de l'API déjà préfixé)", () => {
  const tri = { data: [{ libelle_tri: "TRI Lille" }, { libelle_tri: "Lyon" }] };
  assert.deepEqual(RQ.risqInondation(null, { data: [] }, tri).sources, ["TRI Lille", "TRI Lyon"]);
});

test("périodes lues dans les données : dates exactes (commune, pied de page)", () => {
  assert.equal(COM.comPeriodeDates({ debut: "2021-07-02", fin: "2025-12-31" }), "du 02/07/2021 au 31/12/2025");
  assert.equal(COM.comPeriodeDates({ debut: "2021", fin: "2025-12-31" }), "");
  assert.equal(COM.comPeriodeDates(null), "");
  const RT = chargerRouteur();
  assert.equal(R.periodeTexte({ debut: "2021-01-01", fin: "2025-12-31" }), "du 01/01/2021 au 31/12/2025");
  assert.equal(COM.comPeriodeDates, R.periodeTexte); // une seule fonction de période (js/rules.js)
  const pied = RT.piedDateMaj({ genere: "2026-12-01", periode: { debut: "2021-01-01", fin: "2025-12-31" } });
  assert.match(pied, /mis à jour le 01\/12\/2026 \(ventes du 01\/01\/2021 au 31\/12\/2025\)\./);
  assert.match(pied, /onglet Marché/);
  assert.equal(RT.piedDateMaj({}), "");
});

test("titres de page et menu : vue précise, « Comparer les communes » dans le menu", () => {
  const RT = chargerRouteur();
  assert.equal(RT.pageTitle("12 rue X 69003 Lyon", "Fiche DPE"), "12 rue X 69003 Lyon — Fiche DPE — DPE Finder");
  assert.equal(RT.pageTitle("", null), "DPE Finder");
  const t = RT.TABS.find(x => x.id === "communes");
  assert.ok(t && t.visible && t.hash === "#/communes" && /Comparer les communes/.test(t.label));
  const r = RT.ROUTES.find(x => x.re.test("#/communes?insee=59350"));
  assert.equal(r.tab, "communes");
});

test("pages statiques : mentions légales, glossaire, liens et favicon", () => {
  const m = lire("mentions.html");
  assert.match(m, /GitHub, Inc\./);
  assert.match(m, /88 Colin P\. Kelly Jr\. St\., San Francisco, CA 94107/);
  assert.match(m, /github\.com\/scarlaty\/dpe-finder\/issues/);
  assert.match(m, /tous droits réservés/);
  assert.ok(!/à définir/i.test(m), "licence du code tranchée par le propriétaire");
  assert.match(m, /Aucun cookie/);
  for (const h of ["data.ademe.fr", "geo.api.gouv.fr", "data.geopf.fr", "tile.openstreetmap.org", "server.arcgisonline.com", "cdnjs.cloudflare.com",
    "app.dvf.etalab.gouv.fr", "apicarto.ign.fr", "api.panoramax.xyz", "georisques.gouv.fr", "loyerconforme.com", "tabular-api.data.gouv.fr", "api.insee.fr"])
    assert.ok(m.includes(`<code>${h}</code>`), `service tiers non décrit : ${h}`);
  // Liens internes : fichiers existants et ancres présentes
  const pages = ["index.html", "mentions.html", "glossaire.html", "confidentialite.html", "extension.html"];
  for (const p of pages) {
    const html = lire(p), ids = new Set([...html.matchAll(/\sid="([^"]+)"/g)].map(x => x[1]));
    for (const [, href] of html.matchAll(/<a\s[^>]*href="([^"]+)"/g)) {
      if (/^(https?:|mailto:|#\/|\.\/#\/)/.test(href) || href.startsWith("telechargements/")) continue;
      if (href === "./") continue;
      const [f, ancre] = href.split("#");
      if (f) assert.ok(fs.existsSync(path.join(RACINE, f)), `${p} : lien cassé ${href}`);
      if (ancre) {
        const cible = f ? new Set([...lire(f).matchAll(/\sid="([^"]+)"/g)].map(x => x[1])) : ids;
        assert.ok(cible.has(ancre), `${p} : ancre absente ${href}`);
      }
    }
    assert.match(html, /<link rel="icon" href="favicon\.svg" type="image\/svg\+xml">/, `${p} : favicon`);
  }
  assert.ok(fs.existsSync(path.join(RACINE, "favicon.svg")));
  assert.match(lire("index.html"), /<a href="mentions\.html">Mentions légales et confidentialité du site<\/a>/);
  assert.match(lire("confidentialite.html"), /href="mentions\.html"/);
});

test("index.html : SRI sur cdnjs, lien d'évitement, scripts du lot avant leurs utilisateurs", () => {
  const html = lire("index.html");
  const cdn = [...html.matchAll(/<(script|link)\s[^>]*(?:src|href)="https:\/\/cdnjs[^"]+"[^>]*>/g)].map(x => x[0]);
  assert.equal(cdn.length, 3);
  for (const t of cdn) {
    assert.match(t, /integrity="sha384-[A-Za-z0-9+/]{64}"/, t);
    assert.match(t, /crossorigin="anonymous"/, t);
  }
  assert.match(html, /<a class="skip" href="#contenu">/);
  assert.match(html, /<main id="contenu">/);
  const scripts = [...html.matchAll(/<script src="(js\/[^"]+)"/g)].map(x => x[1]);
  const i = f => scripts.indexOf(f);
  assert.ok(i("js/attribution.js") > -1 && i("js/attribution.js") < i("js/detail.js"));
  assert.ok(i("js/glossaire.js") > -1 && i("js/glossaire.js") < i("js/commune.js"));
  assert.ok(i("js/rules.js") < i("js/search.js") && i("js/rules.js") < i("js/prospection.js"));
  assert.ok(i("js/search.js") < i("js/prospection.js")); // combobox et recherche de commune réutilisées
  assert.match(html, /<p id="status" role="status" aria-live="polite"><\/p>/); // pas de message d'erreur avant validation
});

test("index.html : la CSP autorise chaque service appelé par le code (et rien d'inline)", () => {
  const html = lire("index.html");
  const csp = html.match(/<meta http-equiv="Content-Security-Policy" content="([^"]+)">/)[1];
  const dir = Object.fromEntries(csp.split(";").map(s => s.trim().split(/\s+/)).map(([k, ...v]) => [k, v]));
  assert.deepEqual(dir["script-src"], ["'self'", "https://cdnjs.cloudflare.com"]); // ni 'unsafe-inline' ni 'unsafe-eval'
  assert.ok(dir["object-src"].includes("'none'"));
  assert.ok(dir["img-src"].includes("https:"));
  // Hôtes interrogés par fetch : constantes d'URL de base des modules (les liens ouverts au clic ne sont pas concernés).
  const liens = new Set(["observatoire-dpe-audit.ademe.fr", "www.google.com", "www.geoportail.gouv.fr", "www.service-public.gouv.fr", "www.service-public.fr",
    "www.impots.gouv.fr", "www.anil.org", "lcp.fr", "france-renov.gouv.fr", "errial.georisques.gouv.fr", "www.w3.org", "www.insee.fr", "geoservices.ign.fr",
    "github.com", "catalogue-donnees.insee.fr", "www.openstreetmap.org", "www.esri.com", "www.etalab.gouv.fr", "creativecommons.org", "www.cnil.fr",
    "tile.openstreetmap.org", "server.arcgisonline.com", "cdnjs.cloudflare.com", "www.dalloz-actualite.fr", "www.legifrance.gouv.fr",
    "www.assemblee-nationale.fr"]);
  const hotes = new Set();
  for (const f of fs.readdirSync(path.join(RACINE, "js")).filter(f => f.endsWith(".js"))) {
    for (const [, h] of lire("js/" + f).matchAll(/["'`]https:\/\/([a-z0-9.-]+)/g)) if (!liens.has(h)) hotes.add(h);
  }
  const connect = dir["connect-src"];
  for (const h of hotes) assert.ok(connect.includes("https://" + h), `connect-src sans https://${h}`);
  for (const h of ["https://data.geopf.fr", "https://api.panoramax.xyz", "https://loyerconforme.com", "https://tabular-api.data.gouv.fr"]) assert.ok(connect.includes(h), h);
  // Aucun attribut on…= ni <script> inline dans la page (bloqués par la CSP)
  assert.ok(!/<script>(?!<\/script>)/.test(html) && !/\son[a-z]+="/.test(html));
});
