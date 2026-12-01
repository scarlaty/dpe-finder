// Extension : adaptateur PAP (fixture synthétique), précision des positions, écart annonce / vente DVF (appariement, planification
// hebdomadaire, lots limités, purge, textes, lien vers le site), service worker exécuté avec un navigateur et un réseau simulés.
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const RACINE = path.join(__dirname, "..");
const EXT = path.join(RACINE, "extension");
const FX = path.join(__dirname, "fixtures", "extension");
const A = require("../extension/core/annonce.js");
const D = require("../extension/core/dvf.js");
const S = require("../extension/store.js");
const L = require("../extension/lib/dvf.js");
const { extLire, extIdentifier } = require("../extension/content/lire.js");
const P = require("../extension/content/adapters/pap.js");
const { lbcDepuisNextData } = require("../extension/content/adapters/lbc.js");

const PAP_URL = "https://www.pap.fr/annonces/appartement-montreuil-93100-r400000001";
const J = j => Date.parse(j + "T10:00:00Z");

// Instantané d'une page PAP comme le construit content/detect.js (papInstantane) : JSON-LD lus comme texte, étiquettes actives, date,
// attribut du plan, blocs de l'annonce (titre, description) ; jamais le bloc « annonces similaires ».
function instantanePap(fichier, url, modif) {
  let h = fs.readFileSync(path.join(FX, fichier), "utf8");
  if (modif) h = modif(h);
  const ent = s => s.replace(/&quot;/g, '"').replace(/&nbsp;/g, " ").replace(/&euro;/g, "€");
  const scripts = [...h.matchAll(/<script([^>]*)>([\s\S]*?)<\/script>/g)].map(m => ({ id: "", type: ((/\btype="([^"]*)"/.exec(m[1]) || [])[1] || ""), texte: m[2] }));
  const bloc = h.slice(h.indexOf('<div class="item-title-container">'), h.indexOf('<div class="row">'));
  const pap = { carte: ent((/data-thunderforest="([^"]*)"/.exec(h) || [])[1] || ""), dpe: (/energy-indice[\s\S]*?class="active">([^<]*)/.exec(h) || [])[1] || "",
    ges: (/ges-indice[\s\S]*?class="active">([^<]*)/.exec(h) || [])[1] || "", date: (/class="item-date">([^<]*)/.exec(h) || [])[1] || "",
    texte: ent(bloc.replace(/<br\s*\/?>/g, "\n").replace(/<[^>]+>/g, " ")) };
  return { url, scripts, criteres: {}, prixTexte: "", titre: (/<title>([^<]*)/.exec(h) || [])[1] || "", texteVisible: "", pap };
}

// ---------------------------------------------------------------------------
test("PAP : URL d'annonce reconnue, autres pages et autres hôtes refusés", () => {
  assert.equal(P.papIdDepuisUrl(PAP_URL), "400000001");
  assert.equal(P.papIdDepuisUrl("https://pap.fr/annonces/maison-vouvray-37210-r400000002?utm=x#photos"), "400000002");
  assert.equal(P.papIdDepuisUrl("https://www.pap.fr/annonce/vente-appartements-montreuil-93100-g43308"), null); // liste de résultats
  assert.equal(P.papIdDepuisUrl("https://www.pap.fr/annonces/appartement-r12"), null);
  assert.equal(P.papIdDepuisUrl("https://www.pap.fr.evil.com/annonces/appartement-montreuil-93100-r400000001"), null);
  assert.equal(P.papIdDepuisUrl("http://www.pap.fr/annonces/appartement-montreuil-93100-r400000001"), null);
  assert.deepEqual(extIdentifier(PAP_URL), { site: "pap", id: "400000001" });
});

test("PAP : JSON-LD Product + étiquettes et date affichées + plan, valeurs DPE de la description, annonces similaires ignorées", () => {
  const r = extLire(instantanePap("pap-annonce.html", PAP_URL));
  assert.equal(r.perime, false);
  const a = r.annonce;
  assert.deepEqual([a.site, a.id, a.prix, a.surface, a.pieces, a.type], ["pap", "400000001", 389000, 61, 3, "appartement"]);
  assert.deepEqual([a.dpe, a.ges, a.conso, a.gesVal], ["C", "A", 132, 4]); // pas le G / 480 kWh du bloc « annonces similaires »
  assert.deepEqual([a.cp, a.ville, a.datePub], ["93100", "Montreuil", "2026-03-12"]);
  assert.deepEqual([a.lat, a.lng, a.precPos], [48.8612, 2.4431, "rue"]);
  assert.deepEqual([a.source, a.confiance, a.sources.prix, a.sources.dpe, a.sources.conso], ["jsonld", "haute", "jsonld", "dom", "texte"]);
  assert.deepEqual(A.extPosApprox(a), { lat: 48.861, lng: 2.443, prec: "rue" });
  assert.equal(A.extEmpreinteForte(a), "F|CA|132|4|61|93100");
});

test("PAP : location ignorée, JSON-LD d'une autre annonce (garde), page sans JSON-LD (repli sur le bloc de l'annonce)", () => {
  const loc = extLire(instantanePap("pap-annonce.html", PAP_URL, h => h.replace('"sku":"vente-400000001"', '"sku":"location-400000001"')));
  assert.deepEqual([loc.annonce, loc.horsVente], [null, true]);
  // id de l'URL ≠ sku : données de la page ignorées (aucune date, aucune position, aucune étiquette)
  const autre = extLire(instantanePap("pap-annonce.html", "https://www.pap.fr/annonces/appartement-montreuil-93100-r400000077"));
  assert.equal(autre.perime, true);
  for (const k of ["prix", "surface", "datePub", "lat", "lng", "precPos", "dpe", "conso", "gesVal"]) assert.equal(autre.annonce[k], undefined, k);
  assert.equal(autre.annonce.id, "400000077");
  // Sans JSON-LD : prix, surface et code postal lus dans le titre et le bloc de l'annonce ; position de la commune seulement
  const sans = extLire(instantanePap("pap-annonce.html", PAP_URL, h => h.replace(/<script type="application\/ld\+json">[\s\S]*?<\/script>/g, "")));
  const a = sans.annonce;
  assert.deepEqual([a.prix, a.surface, a.cp, a.dpe, a.datePub, a.precPos], [389000, 61, "93100", "C", "2026-03-12", "commune"]);
  assert.equal(a.conso, undefined); // valeurs lues dans l'affichage : hors empreinte forte
  assert.equal(A.extPosApprox(a), null);
  assert.equal(a.confiance, "faible");
  // Sans JSON-LD et sans « vente » dans le titre : nature inconnue (les locations ont la même forme d'URL) → ignorée
  const loc2 = extLire(instantanePap("pap-annonce.html", PAP_URL, h => h.replace(/<script type="application\/ld\+json">[\s\S]*?<\/script>/g, "")
    .replace(/Vente appartement/g, "Location appartement")));
  assert.equal(loc2.horsVente, true);
  // JSON-LD invalide : aucune exception
  assert.doesNotThrow(() => P.papDepuisPage(["{invalide", "null", "[1,2]"], {}, PAP_URL));
});

test("PAP : dates et plan", () => {
  assert.equal(P.papDate("Réf. : E28/0635 / Publié le 01 janvier 2027"), "2027-01-01");
  assert.equal(P.papDate("Publié le 1er août 2026"), "2026-08-01");
  assert.equal(P.papDate("Publié le 12 brumaire 2026"), null);
  assert.equal(A.extDate(P.papDate("Publié le 31 février 2026")), null); // date impossible écartée au nettoyage
  assert.deepEqual(P.papCentre('{"center":["48.815857","2.345952"],"zoom":15}'), [48.815857, 2.345952]);
  assert.equal(P.papCentre('{"center":["0","0"]}'), null);
  assert.equal(P.papCentre("<img>"), null);
});

test("précision des positions : Leboncoin (adresse ou commune), SeLoger (quartier), seule la rue est transmise et arrondie", () => {
  const h = fs.readFileSync(path.join(FX, "lbc-annonce.html"), "utf8");
  const nd = /<script id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/.exec(h)[1];
  const url = "https://www.leboncoin.fr/ad/ventes_immobilieres/3000000001";
  assert.equal(lbcDepuisNextData(nd, url).valeurs.precPos, "rue"); // location.source « address », type « street »
  const ville = nd.replace('"source":"address"', '"source":"city"').replace('"type":"street"', '"type":"city"');
  assert.equal(lbcDepuisNextData(ville, url).valeurs.precPos, "commune");
  const sl = require("../extension/content/adapters/seloger.js");
  const hs = fs.readFileSync(path.join(FX, "sl-annonce-ancien.html"), "utf8");
  const textes = [...hs.matchAll(/<script(?![^>]*ld\+json)[^>]*>([\s\S]*?)<\/script>/g)].map(m => m[1]);
  const v = sl.slDepuisScripts(textes, "https://www.seloger.com/annonces/achat/appartement/saint-denis-974/centre-ville/270000001.htm").valeurs;
  assert.equal(v.precPos, "quartier");
  assert.equal(A.extPosApprox(A.extNettoyer(v)), null);
  // Fusion : la précision suit la source de la position
  const f = A.extFusionner({ site: "pap", id: "1" }, [{ source: "json", valeurs: { lat: 48.1, lng: 2.1 } }, { source: "dom", valeurs: { lat: 48.2, lng: 2.2, precPos: "rue" } }]);
  assert.equal(f.lat, 48.1); assert.equal(f.precPos, undefined);
  assert.equal(A.extNettoyer({ precPos: "<b>" }).precPos, undefined);
  assert.equal(A.extPosApprox({ precPos: "rue", lat: 48.86123, lng: NaN }), null);
});

// ---------------------------------------------------------------------------
// Historique : annonce PAP suivie, position arrondie, état DVF validé
const annoncePap = (extra = {}) => ({ site: "pap", id: "400000001", url: PAP_URL, prix: 389000, surface: 61, pieces: 3, type: "appartement",
  dpe: "C", ges: "A", cp: "93100", ville: "Montreuil", datePub: "2026-03-12", pos: { lat: 48.8612, lng: 2.4431, prec: "rue" },
  lat: 48.8612345, lng: 2.4431234, description: "à ne pas stocker", ...extra });

test("historique : PAP accepté, position arrondie seule conservée, coordonnées précises jamais stockées", () => {
  const etat = S.stEtatVide();
  const e = S.stEnregistrer(etat, annoncePap(), J("2026-03-20")).entree;
  assert.equal(e.cle, "pap:400000001"); assert.equal(e.url, PAP_URL);
  assert.deepEqual(e.pos, { lat: 48.861, lng: 2.443, prec: "rue" });
  for (const k of ["lat", "lng", "description"]) assert.equal(e[k], undefined, k);
  assert.equal(S.stEnregistrer(etat, annoncePap({ id: "400000002", url: "https://www.pap.fr.evil.com/x" }), J("2026-03-20")).entree.url, "");
  assert.equal(S.stEnregistrer(etat, annoncePap({ id: "400000003", pos: { lat: 48.8, lng: 2.4, prec: "quartier" } }), J("2026-03-20")).entree.pos, undefined);
  // Lecture sans position (affichage) : la position connue est gardée
  assert.deepEqual(S.stEnregistrer(etat, annoncePap({ pos: undefined }), J("2026-03-21")).entree.pos, { lat: 48.861, lng: 2.443, prec: "rue" });
  // Relecture du stockage : position et état DVF validés, valeurs hostiles retirées
  const brut = JSON.parse(JSON.stringify(etat));
  brut.annonces["pap:400000001"].dvf = { t: J("2026-09-01"), s: "trouvee", n: 1, v: { date: "2026-08-01", prix: 360000, surf: 61, lat: 48.861, lng: 2.443, conf: "<b>", src: "x", type: "x" } };
  brut.annonces["pap:400000003"] = { ...brut.annonces["pap:400000003"], pos: { lat: "48", lng: 2, prec: "rue" }, dvf: { t: 1, s: "trouvee" } };
  const relu = S.stDepuisStockage(brut);
  assert.deepEqual(relu.annonces["pap:400000001"].dvf.v.conf, "faible");
  assert.equal(relu.annonces["pap:400000001"].dvf.v.type, "appartement");
  assert.equal(relu.annonces["pap:400000003"].pos, undefined);
  assert.equal(relu.annonces["pap:400000003"].dvf, undefined);
  assert.equal(D.dvfNettoyer({ t: Date.now() + 864e5, s: "aucune" }), null); // date future
  assert.equal(D.dvfNettoyer({ t: 5, s: "inconnu" }), null);
  // Code INSEE validé : seulement pour l'entrée de même code postal ; clés héritées refusées
  assert.equal(S.stFixerInsee(etat, "pap:400000001", "93048", "75001"), false);
  assert.equal(S.stFixerInsee(etat, "pap:400000001", "93048", "93100"), true);
  assert.equal(etat.annonces["pap:400000001"].insee, "93048");
  assert.equal(S.stFixerInsee(etat, "__proto__", "93048", "93100"), false);
  assert.equal(S.stFixerInsee(etat, "pap:400000001", "<x>", "93100"), false);
});

// ---------------------------------------------------------------------------
// Ventes DVF synthétiques (lignes au format de l'API mutations3, transformées par toSales du site, copié dans lib/dvf.js)
let nMut = 0;
function ligne({ date = "2026-09-15", prix = 372000, type = "Appartement", surf = 61, carrez = "61.2", pieces = "3.0", lat = 48.8614, lng = 2.4436,
  parcelle = "930480000AB0012", lot = "12", nature = "Vente", id } = {}) {
  return { id_mutation: id || `2026-${++nMut}`, date_mutation: date, nature_mutation: nature, valeur_fonciere: String(prix), adresse_numero: "5",
    adresse_suffixe: "None", adresse_nom_voie: "RUE DES ESSAIS", code_commune: "93048", id_parcelle: parcelle, lot1_numero: lot,
    lot1_surface_carrez: type === "Appartement" ? carrez : "nan", type_local: type, surface_reelle_bati: String(surf),
    nombre_pieces_principales: pieces, surface_terrain: "nan", longitude: String(lng), latitude: String(lat) };
}
const ventes = (lignes, commune = "93048") => L.toSales(lignes).map(v => ({ ...v, commune }));
const suivie = (extra = {}) => ({ cle: "pap:400000001", site: "pap", id: "400000001", type: "appartement", surface: 61, pieces: 3, cp: "93100",
  ville: "Montreuil", insee: "93048", datePub: "2026-03-12", prem: "2026-03-20", der: "2026-05-02", derTs: J("2026-05-02"),
  prix: [{ j: "2026-03-20", p: 389000 }, { j: "2026-04-15", p: 379000 }], pos: { lat: 48.861, lng: 2.443, prec: "rue" }, ...extra });

test("appariement DVF : vrai positif (une seule vente compatible), confiance, écart au dernier prix affiché", () => {
  const r = D.dvfApparier(suivie(), ventes([ligne()]), "93048");
  assert.equal(r.s, "trouvee"); assert.equal(r.n, 1);
  assert.deepEqual([r.v.date, r.v.prix, r.v.surf, r.v.src, r.v.pieces, r.v.conf], ["2026-09-15", 372000, 61.2, "Carrez", 3, "elevee"]);
  assert.ok(r.v.dist > 0 && r.v.dist < 120, String(r.v.dist));
  const t = D.dvfTexte({ ...suivie(), dvf: { t: J("2026-11-01"), ...r } });
  assert.equal(t.titre, "Vendue probablement le 15/09/2026 à 372 000 € (−1,8 % par rapport au dernier prix affiché, 379 000 €).");
  assert.match(t.details[0], /Correspondance probable, confiance élevée/);
  assert.match(t.details.join(" "), /6 mois/);
  // Lien vers le site : onglet Estimer centré sur la vente, relu par le site
  assert.ok(A.extLienAutorise(t.lien));
  const { estParseQuery } = require("../js/estimer.js");
  const q = estParseQuery(t.lien.split("#/estimer?")[1]);
  assert.deepEqual([q.lat, q.lon, q.type, q.surf, q.R], [48.8614, 2.4436, "A", 61.2, 150]);
  // Pièces différentes, prix éloigné, 200 m : correspondance plus fragile
  const r2 = D.dvfApparier(suivie(), ventes([ligne({ pieces: "2.0", prix: 300000, lat: 48.8625, lng: 2.4445 })]), "93048");
  assert.equal(r2.s, "trouvee"); assert.equal(r2.v.conf, "faible");
  // Confiance faible : formulation plus prudente
  assert.match(D.dvfTexte({ ...suivie(), dvf: { t: J("2026-11-01"), ...r2 } }).titre, /^Vente compatible trouvée dans DVF le .*, peut-être un autre bien\.$/);
  // Vente plus de 6 mois après la dernière visite : confiance abaissée ; plus de 12 mois : écartée (bien retiré, voisin vendu)
  assert.equal(D.dvfApparier(suivie(), ventes([ligne({ lat: 48.8622 })]), "93048").v.conf, "elevee");
  assert.equal(D.dvfApparier(suivie(), ventes([ligne({ lat: 48.8622, date: "2027-01-15" })]), "93048").v.conf, "moyenne");
  assert.equal(D.dvfApparier(suivie(), ventes([ligne({ date: "2027-05-10" })]), "93048").s, "aucune");
});

test("appariement DVF : faux positifs écartés (lots identiques, autre type, vente antérieure, loin, autre commune, prix, annonce encore en ligne)", () => {
  // Deux lots identiques d'un même immeuble neuf vendus après la publication : ambigu, aucune vente affirmée
  const deux = D.dvfApparier(suivie(), ventes([ligne({ lot: "12" }), ligne({ lot: "14", date: "2026-10-02", prix: 375000 })]), "93048");
  assert.deepEqual([deux.s, deux.n, deux.v], ["ambigu", 2, undefined]);
  assert.match(D.dvfTexte({ ...suivie(), dvf: { t: J("2026-11-01"), ...deux } }).titre, /Plusieurs ventes DVF compatibles \(2\)/);
  // Surface proche mais maison
  assert.equal(D.dvfApparier(suivie(), ventes([ligne({ type: "Maison", surf: 61 })]), "93048").s, "aucune");
  // Vente antérieure à la 1re publication (ancienne vente du même bien)
  assert.equal(D.dvfApparier(suivie(), ventes([ligne({ date: "2025-06-01" })]), "93048").s, "aucune");
  assert.equal(D.dvfApparier(suivie(), ventes([ligne({ date: "2026-03-12" })]), "93048").s, "aucune"); // le jour même : non postérieure
  // Surface hors ±5 %
  assert.equal(D.dvfApparier(suivie(), ventes([ligne({ surf: 66, carrez: "65.5" })]), "93048").s, "aucune");
  // À plus de 250 m
  assert.equal(D.dvfApparier(suivie(), ventes([ligne({ lat: 48.8650 })]), "93048").s, "aucune");
  // Autre commune (section limitrophe)
  assert.equal(D.dvfApparier(suivie(), ventes([ligne()], "93006"), "93048").s, "aucune");
  // Prix invraisemblable (vente en bloc, prix symbolique)
  assert.equal(D.dvfApparier(suivie(), ventes([ligne({ prix: 1200000 })]), "93048").s, "aucune");
  assert.equal(D.dvfApparier(suivie(), ventes([ligne({ prix: 150000 })]), "93048").s, "aucune");
  // Annonce encore vue en ligne plus de 30 jours après cette vente : autre bien
  assert.equal(D.dvfApparier(suivie({ der: "2026-12-01" }), ventes([ligne({ date: "2026-09-15" })]), "93048").s, "aucune");
  // VEFA (vente en l'état futur d'achèvement) : hors toSales, comme sur le site
  assert.equal(D.dvfApparier(suivie(), ventes([ligne({ nature: "Vente en l'état futur d'achèvement" })]), "93048").s, "aucune");
  // Même mutation lue dans deux sections voisines : une seule vente
  const m = ligne({ id: "2026-dup" });
  assert.equal(D.dvfApparier(suivie(), [...ventes([m]), ...ventes([m])], "93048").s, "trouvee");
  // Sans position à la rue près ou sans commune : pas de recherche
  assert.equal(D.dvfApparier(suivie({ pos: undefined }), ventes([ligne()]), "93048").s, "indisponible");
  assert.equal(D.dvfApparier(suivie(), ventes([ligne()]), null).s, "indisponible");
});

test("planification : pas avant 4 mois, au plus une fois par semaine, arrêt après une vente trouvée ou 30 mois sans visite, lots de 3", () => {
  const e = suivie();
  assert.equal(D.dvfAVerifier(e, J("2026-06-01")), false); // moins de 120 jours après la publication
  assert.equal(D.dvfPremiereVerif(e), "2026-07-10");
  assert.equal(D.dvfAVerifier(e, J("2026-07-10")), true);
  // Après une erreur : une semaine ; après « aucune » ou « ambigu » : 30 jours (DVF n'est mis à jour que deux fois par an) ;
  // après « indisponible » : 180 jours ; vente trouvée : plus jamais
  const apres = (s, j) => D.dvfAVerifier({ ...e, dvf: { t: J("2026-07-10"), s, n: 0 } }, J(j));
  assert.deepEqual([apres("erreur", "2026-07-16"), apres("erreur", "2026-07-17")], [false, true]);
  assert.deepEqual([apres("aucune", "2026-07-17"), apres("aucune", "2026-08-08"), apres("aucune", "2026-08-09")], [false, false, true]);
  assert.deepEqual([apres("ambigu", "2026-08-08"), apres("ambigu", "2026-08-09")], [false, true]);
  assert.deepEqual([apres("indisponible", "2026-12-31"), apres("indisponible", "2027-01-06")], [false, true]);
  assert.equal(apres("trouvee", "2027-07-10"), false);
  assert.equal(D.dvfAVerifier(e, J("2027-10-20")), true);
  assert.equal(D.dvfAVerifier(e, J("2027-10-30")), false); // plus de 540 jours (18 mois) après la dernière visite
  for (const k of ["pos", "type", "surface", "cp", "prix"]) assert.equal(D.dvfAVerifier({ ...e, [k]: undefined }, J("2026-08-01")), false, k);
  assert.equal(D.dvfAVerifier({ ...e, pos: { lat: 48.8, lng: 2.4, prec: "quartier" } }, J("2026-08-01")), false);
  // Lot : 3 au plus, les jamais vérifiées puis les moins récemment vérifiées
  const dvf = { 1: { t: J("2026-07-20"), s: "aucune", n: 0 }, 2: { t: J("2026-07-01"), s: "aucune", n: 0 }, 3: { t: J("2026-07-10"), s: "ambigu", n: 2 } };
  const liste = [1, 2, 3, 4, 5].map(i => suivie({ cle: "pap:" + i, dvf: dvf[i] }));
  assert.deepEqual(D.dvfPlanifier(liste, J("2026-08-01")).map(x => x.cle), ["pap:4", "pap:5", "pap:2"]); // pap:1, pap:3 : moins de 30 jours
  assert.deepEqual(D.dvfPlanifier(liste, J("2026-08-25"), 10).map(x => x.cle), ["pap:4", "pap:5", "pap:2", "pap:3", "pap:1"]);
  assert.deepEqual(D.dvfPlanifier(liste, J("2026-08-25"), 3).map(x => x.cle), ["pap:4", "pap:5", "pap:2"]);
  // Un lot toutes les 6 heures au plus
  assert.equal(D.dvfLotPermis(undefined), true);
  assert.equal(D.dvfLotPermis(J("2026-08-01"), J("2026-08-01") + 5 * 3600e3), false);
  assert.equal(D.dvfLotPermis(J("2026-08-01"), J("2026-08-01") + 6 * 3600e3), true);
  assert.equal(D.dvfLotPermis(J("2027-01-01"), J("2026-08-01")), true); // horodatage futur (horloge changée) : pas de blocage
});

test("purge et invalidation : état DVF borné à l'entrée, retiré avec elle ; vente oubliée si l'annonce reste en ligne", () => {
  const etat = S.stEtatVide();
  S.stEnregistrer(etat, annoncePap(), J("2026-03-20"));
  const r = D.dvfApparier({ ...etat.annonces["pap:400000001"], insee: "93048" }, ventes([ligne({ date: "2026-04-10", prix: 380000 })]), "93048");
  assert.equal(r.s, "trouvee");
  assert.equal(S.stDvfEnregistrer(etat, "pap:400000001", r, J("2026-11-01")), true);
  assert.equal(S.stDvfEnregistrer(etat, "pap:absente", r, J("2026-11-01")), false);
  const taille = JSON.stringify(etat.annonces["pap:400000001"].dvf).length;
  assert.ok(taille < 400, String(taille));
  // Résultat invalide (prix hors bornes…) : « erreur » horodatée, pas de nouvelle recherche avant une semaine
  const etat2 = JSON.parse(JSON.stringify(etat));
  assert.equal(S.stDvfEnregistrer(etat2, "pap:400000001", { s: "trouvee", n: 1, v: { ...r.v, prix: 5e9 } }, J("2026-11-01")), true);
  assert.deepEqual(etat2.annonces["pap:400000001"].dvf, { t: J("2026-11-01"), s: "erreur", n: 0 });
  // Visite pendant la recherche : le résultat est revu avec la dernière visite actuelle
  const etat3 = JSON.parse(JSON.stringify(etat));
  etat3.annonces["pap:400000001"].der = "2026-06-01";
  S.stDvfEnregistrer(etat3, "pap:400000001", r, J("2026-11-01"));
  assert.equal(etat3.annonces["pap:400000001"].dvf.s, "aucune");
  // Revue en ligne plus de 30 jours après la date de cette vente : la correspondance est abandonnée (nouvelle recherche plus tard)
  const e = S.stEnregistrer(etat, annoncePap(), J("2026-06-01")).entree;
  assert.equal(e.dvf, undefined);
  // Purge : l'état DVF disparaît avec l'annonce
  for (let i = 0; i < 5; i++) S.stEnregistrer(etat, annoncePap({ id: "40000001" + i }), J("2026-06-0" + (i + 2)));
  S.stPurger(etat, 3);
  assert.equal(etat.annonces["pap:400000001"], undefined);
  // Export / import : position et état DVF repris et validés
  const exp = JSON.parse(JSON.stringify(S.stExporter(etat)));
  exp.annonces[0].dvf = { t: J("2026-11-01"), s: "aucune", n: 0 };
  const autre = S.stImporter(S.stEtatVide(), exp).etat;
  const x = Object.values(autre.annonces).find(y => y.dvf);
  assert.deepEqual([x.dvf.s, x.pos.prec], ["aucune", "rue"]);
});

test("textes DVF : en attente, aucune vente, indisponible ; rien pour une annonce sans position précise", () => {
  const e = suivie();
  assert.match(D.dvfTexte(e, J("2026-05-01")).titre, /à partir du 10\/07\/2026/);
  assert.match(D.dvfTexte({ ...e, dvf: { t: J("2026-08-01"), s: "aucune", n: 0 } }).titre, /Aucune vente correspondante publiée dans DVF à ce jour \(vérifié le 01\/08\/2026\)/);
  assert.match(D.dvfTexte({ ...e, dvf: { t: J("2026-08-01"), s: "indisponible", n: 0 } }).titre, /impossible/);
  assert.equal(D.dvfTexte({ ...e, pos: undefined }), null);
  // Recherche désactivée dans le menu : rien d'annoncé, mais un résultat déjà obtenu reste affiché
  assert.equal(D.dvfTexte(e, J("2026-05-01"), false), null);
  assert.equal(D.dvfTexte({ ...e, dvf: { t: J("2026-08-01"), s: "aucune", n: 0 } }, J("2026-09-01"), false), null);
  assert.ok(D.dvfTexte({ ...e, dvf: { t: J("2026-08-01"), s: "ambigu", n: 2 } }, J("2026-09-01"), false));
  assert.equal(D.dvfLien({ lat: NaN, lng: 2 }), null);
});

// ---------------------------------------------------------------------------
// Manifeste et service worker
const manifest = JSON.parse(fs.readFileSync(path.join(EXT, "manifest.json"), "utf8"));

test("manifeste : PAP lu par les scripts de contenu, nouvelles API dans la CSP, ordre de chargement, aucune requête vers les portails", () => {
  const cs = manifest.content_scripts[0];
  assert.ok(cs.matches.includes("https://www.pap.fr/*"));
  const js = cs.js;
  assert.ok(js.indexOf("content/adapters/pap.js") < js.indexOf("content/lire.js"));
  assert.ok(js.indexOf("core/annonce.js") < js.indexOf("core/dvf.js") && js.indexOf("core/dvf.js") < js.indexOf("content/panel.js"));
  assert.ok(!js.includes("lib/dvf.js")); // ventes DVF : arrière-plan seulement
  const bgs = manifest.background.scripts;
  assert.ok(bgs.indexOf("core/dvf.js") < bgs.indexOf("store.js") && bgs.indexOf("lib/dvf.js") < bgs.indexOf("bg.js"));
  const csp = manifest.content_security_policy.extension_pages;
  for (const o of ["https://apicarto.ign.fr", "https://app.dvf.etalab.gouv.fr"]) assert.ok(csp.includes(o), o);
  const bg = fs.readFileSync(path.join(EXT, "bg.js"), "utf8");
  assert.doesNotMatch(bg, /fetch\([^)]*(leboncoin|seloger|pap\.fr)/);
  assert.doesNotMatch(fs.readFileSync(path.join(EXT, "content", "adapters", "pap.js"), "utf8"), /\bfetch\(|XMLHttpRequest|innerHTML/);
  // Le menu demande les mêmes origines que le manifeste
  const pop = fs.readFileSync(path.join(EXT, "popup", "popup.js"), "utf8");
  for (const o of [...manifest.host_permissions, ...manifest.optional_host_permissions]) assert.ok(pop.includes(`"${o}"`), o);
});

// Service worker chargé dans un contexte vm avec un navigateur simulé (stockage en mémoire) et un réseau simulé (journal des URL).
// accordees : origines facultatives accordées (par défaut toutes) ; les origines obligatoires le sont toujours.
function swSimule({ reponses, maintenant, accordees = null, dvf = true }) {
  const stock = {}, journal = [], ecouteurs = {}, onglets = [], messagesOnglets = [];
  const ev = nom => ({ addListener: f => { ecouteurs[nom] = f; } });
  const facultatives = new Set(accordees || manifest.optional_host_permissions);
  if (dvf) stock.prefs = { dvf: true }; // recherche de la vente activée (désactivée par défaut)
  const chrome = {
    runtime: { id: "ext", getURL: p => "chrome-extension://ext/" + p, onMessage: ev("message"), onStartup: ev("startup"), onInstalled: ev("installe") },
    tabs: { onUpdated: ev("tabs"), create: async o => { onglets.push(o); }, sendMessage: async (id, m) => { messagesOnglets.push([id, m]); }, query: async () => [{ id: 7 }] },
    permissions: { contains: async ({ origins }) => origins.every(o => manifest.host_permissions.includes(o) || facultatives.has(o)),
      remove: async ({ origins }) => { for (const o of origins) facultatives.delete(o); return true; },
      onAdded: ev("permAjout"), onRemoved: ev("permRetrait") },
    storage: { local: {
      get: async k => { const out = {}; for (const c of [].concat(k)) if (c in stock) out[c] = JSON.parse(JSON.stringify(stock[c])); return out; },
      set: async o => { for (const [c, v] of Object.entries(o)) stock[c] = JSON.parse(JSON.stringify(v)); },
      remove: async c => { for (const k of [].concat(c)) delete stock[k]; },
    } },
  };
  const fetch = async url => {
    journal.push(url);
    const r = reponses(url);
    return { status: r ? 200 : 404, ok: !!r, json: async () => r };
  };
  const RealDate = Date;
  class FausseDate extends RealDate { constructor(...a) { super(...(a.length ? a : [maintenant])); } static now() { return maintenant; } }
  const ctx = vm.createContext({ chrome, fetch, URL, URLSearchParams, Intl, console, AbortController, JSON, Math, Number, String, Object, Array,
    Promise, Set, Map, Date: FausseDate, setTimeout: (f) => setImmediate(f), clearTimeout: () => {} });
  for (const f of manifest.background.scripts) vm.runInContext(fs.readFileSync(path.join(EXT, f), "utf8"), ctx, { filename: f });
  // Réponses recopiées hors du contexte vm (comparaisons deepEqual entre « mondes » différents)
  const envoyer = (msg, url = "chrome-extension://ext/popup/popup.html", tab) => new Promise(res => ecouteurs.message(msg, { id: "ext", url, ...(tab ? { tab } : {}) }, r => res(JSON.parse(JSON.stringify(r ?? null)))));
  return { stock, journal, envoyer, ecouteurs, facultatives, onglets, messagesOnglets };
}

test("service worker : lot DVF limité (3 annonces, 1 + 4 requêtes chacune au plus), puis rien avant 6 heures ; résultat dans la liste", async () => {
  const maintenant = J("2026-11-01");
  const lignes = [ligne({ date: "2026-09-15" })];
  const feuille = (section, lat, lng, commune = "048") => ({ type: "Feature", properties: { code_dep: "93", code_com: commune, code_arr: "000", com_abs: "000",
    section, code_insee: "93" + commune }, geometry: { type: "Polygon", coordinates: [[[lng - 0.001, lat - 0.001], [lng + 0.001, lat - 0.001], [lng + 0.001, lat + 0.001], [lng - 0.001, lat + 0.001]]] } });
  const reponses = url => {
    if (url.startsWith("https://apicarto.ign.fr/api/cadastre/feuille?geom=")) return { features: [feuille("AB", 48.861, 2.443), feuille("AC", 48.862, 2.444),
      feuille("AD", 48.860, 2.442), feuille("AE", 48.861, 2.444), feuille("AF", 48.861, 2.442), feuille("0A", 48.861, 2.443, "006")] };
    if (url === "https://app.dvf.etalab.gouv.fr/api/mutations3/93048/000AB") return { mutations: lignes };
    if (url.startsWith("https://app.dvf.etalab.gouv.fr/api/mutations3/")) return { mutations: [] };
    if (url.startsWith("https://geo.api.gouv.fr/communes?codePostal=93100")) return [{ nom: "Montreuil", code: "93048" }];
    return null;
  };
  const sw = swSimule({ reponses, maintenant });
  const annonces = {};
  for (let i = 1; i <= 5; i++) {
    const e = suivie({ cle: "pap:40000000" + i, id: "40000000" + i, url: "https://www.pap.fr/annonces/appartement-montreuil-93100-r40000000" + i, insee: i === 1 ? undefined : "93048" });
    annonces[e.cle] = e;
  }
  annonces["seloger:QUARTIER1"] = { ...suivie({ cle: "seloger:QUARTIER1", site: "seloger", id: "QUARTIER1" }), pos: { lat: 48.86, lng: 2.44, prec: "quartier" } };
  sw.stock.historique = { v: 1, annonces }; // avant tout message : le service worker garde l'état lu en mémoire
  // Contexte : seul le menu peut déclencher un lot
  assert.deepEqual(await sw.envoyer({ t: "dvf" }, "https://www.pap.fr/annonces/x-r400000001"), { erreur: "contexte" });
  const r = await sw.envoyer({ t: "dvf" });
  assert.equal(r.fait, 3);
  const cad = sw.journal.filter(u => u.includes("apicarto")), dvf = sw.journal.filter(u => u.includes("mutations3")), geo = sw.journal.filter(u => u.includes("geo.api"));
  assert.equal(cad.length, 3);
  assert.ok(dvf.length <= 3 * D.DVF_SECTIONS_MAX, String(dvf.length));
  assert.ok(dvf.every(u => /\/93048\/000A[B-F]$/.test(u)), dvf.join(" ")); // sections de la commune seulement (pas la 93006)
  assert.ok(geo.length <= 1); // commune inconnue d'une seule annonce
  assert.ok(sw.journal.every(u => /^https:\/\/(apicarto\.ign\.fr|app\.dvf\.etalab\.gouv\.fr|geo\.api\.gouv\.fr)\//.test(u)), sw.journal.join(" "));
  // Données envoyées : bbox de la position arrondie (pas de prix, pas d'identifiant d'annonce)
  assert.ok(cad.every(u => !/389000|400000|pap/.test(decodeURIComponent(u))));
  const h = sw.stock.historique.annonces;
  const verifiees = Object.values(h).filter(e => e.dvf);
  assert.equal(verifiees.length, 3);
  assert.ok(verifiees.every(e => e.dvf.s === "trouvee" && e.dvf.v.prix === 372000), JSON.stringify(verifiees.map(e => e.dvf)));
  assert.equal(h["seloger:QUARTIER1"].dvf, undefined);
  assert.equal(h["pap:400000001"].insee, "93048"); // commune trouvée gardée
  // Nouveau déclenchement aussitôt : rien (6 heures entre deux lots)
  const n = sw.journal.length;
  assert.equal((await sw.envoyer({ t: "dvf" })).raison, "attente");
  assert.equal(sw.journal.length, n);
  // Liste du menu : état DVF transmis ; préférence désactivable
  const liste = await sw.envoyer({ t: "liste" });
  assert.equal(liste.annonces.filter(e => e.dvf && e.dvf.s === "trouvee").length, 3);
  assert.deepEqual(await sw.envoyer({ t: "dvfPref", actif: false }), { actif: false, autorise: true });
  delete sw.stock.dvfLot;
  assert.equal((await sw.envoyer({ t: "dvfPref" })).actif, false);
  assert.equal((await sw.envoyer({ t: "dvf" })).raison, "desactive");
  assert.equal(sw.journal.length, n);
  // Panneau : la vue d'une annonce transmet l'état DVF ; la position arrondie est enregistrée, jamais les coordonnées précises
  const vu = await sw.envoyer({ t: "vu", annonce: { ...annoncePap({ id: "400000009" }), lat: undefined, lng: undefined, description: undefined } },
    "https://www.pap.fr/annonces/appartement-montreuil-93100-r400000009");
  // (sender.tab absent : refusé comme un message hors onglet)
  assert.deepEqual(vu, { erreur: "contexte" });
});

test("service worker : Alsace-Moselle sans requête ; mutation à cheval sur deux sections vue en entier", async () => {
  const maintenant = J("2026-11-01");
  // Mutation de deux appartements : un lot dans la section AB, l'autre dans la section AC (prix global) → pas une vente d'un logement
  const a = ligne({ id: "2026-deux", lot: "12" }), b = ligne({ id: "2026-deux", lot: "30", parcelle: "930480000AC0040", surf: 45, carrez: "45" });
  const feuille = section => ({ properties: { code_dep: "93", code_com: "048", code_arr: "000", com_abs: "000", section, code_insee: "93048" },
    geometry: { type: "Polygon", coordinates: [[[2.442, 48.860], [2.444, 48.860], [2.444, 48.862], [2.442, 48.862]]] } });
  const reponses = url => url.includes("apicarto") ? { features: [feuille("AB"), feuille("AC")] }
    : url.endsWith("/000AB") ? { mutations: [a] } : url.endsWith("/000AC") ? { mutations: [b] } : null;
  const sw = swSimule({ reponses, maintenant });
  sw.stock.historique = { v: 1, annonces: { "pap:400000001": suivie(), "pap:400000002": suivie({ cle: "pap:400000002", id: "400000002", cp: "67000", ville: "Strasbourg", insee: undefined }) } };
  assert.equal((await sw.envoyer({ t: "dvf" })).fait, 2);
  const h = sw.stock.historique.annonces;
  assert.equal(h["pap:400000001"].dvf.s, "aucune"); // la vente groupée n'est pas prise pour celle de l'annonce
  assert.equal(h["pap:400000002"].dvf.s, "indisponible");
  assert.ok(sw.journal.every(u => !/geo\.api/.test(u)), sw.journal.join(" ")); // Strasbourg : aucune requête
  assert.equal(sw.journal.filter(u => u.includes("apicarto")).length, 1);
  // Seule, la ligne de la section AB passerait pour une vente d'un logement (piège évité en réunissant les sections)
  assert.equal(D.dvfApparier(suivie(), ventes([a]), "93048").s, "trouvee");
});

test("service worker : erreur réseau enregistrée sans exception, nouvel essai la semaine suivante", async () => {
  const maintenant = J("2026-11-01");
  const sw = swSimule({ reponses: url => { if (url.includes("apicarto")) throw new Error("réseau"); return null; }, maintenant });
  sw.stock.historique = { v: 1, annonces: { "pap:400000001": suivie() } };
  const r = await sw.envoyer({ t: "dvf" });
  assert.equal(r.fait, 1);
  const e = sw.stock.historique.annonces["pap:400000001"];
  assert.equal(e.dvf.s, "erreur");
  assert.equal(D.dvfAVerifier(e, maintenant + 864e5), false);
  assert.equal(D.dvfAVerifier(e, maintenant + 7 * 864e5), true);
});

test("service worker : recherche DVF désactivée par défaut, autorisations facultatives vérifiées avant toute requête, retrait", async () => {
  const maintenant = J("2026-11-01");
  const reponses = url => url.includes("apicarto") ? { features: [] } : null;
  const PAP = "https://www.pap.fr/annonces/appartement-montreuil-93100-r400000009", tab = { id: 3, index: 0 };
  const a = annoncePap({ id: "400000009", lat: undefined, lng: undefined, description: undefined });
  // Préférence jamais cochée : aucun lot, aucune requête (même avec les autorisations)
  let sw = swSimule({ reponses, maintenant, dvf: false });
  sw.stock.historique = { v: 1, annonces: { "pap:400000001": suivie() } };
  assert.equal((await sw.envoyer({ t: "dvf" })).raison, "desactive");
  assert.deepEqual(await sw.envoyer({ t: "dvfPref" }), { actif: false, autorise: true });
  assert.equal((await sw.envoyer({ t: "vu", annonce: a }, PAP, tab)).dvfActif, false);
  assert.equal(sw.journal.length, 0);
  // Case cochée mais hôtes facultatifs non accordés : aucun lot, aucune requête Investir ni IRIS
  sw = swSimule({ reponses, maintenant, accordees: [] });
  sw.stock.historique = { v: 1, annonces: { "pap:400000001": suivie() } };
  assert.equal((await sw.envoyer({ t: "dvf" })).raison, "autorisation");
  assert.deepEqual(await sw.envoyer({ t: "dvfPref" }), { actif: true, autorise: false });
  assert.equal((await sw.envoyer({ t: "vu", annonce: a }, PAP, tab)).dvfActif, false);
  assert.equal((await sw.envoyer({ t: "loyer", insee: "93048" }, PAP, tab)).erreur, "autorisation");
  assert.equal((await sw.envoyer({ t: "encadrement", insee: "93048" }, PAP, tab)).erreur, "autorisation");
  assert.equal((await sw.envoyer({ t: "iris", pos: { lat: 48.861, lng: 2.443 } }, PAP, tab)).erreur, "autorisation");
  assert.equal(sw.journal.length, 0);
  // Retrait des hôtes DVF dans le navigateur : case décochée, onglets des portails prévenus
  sw = swSimule({ reponses, maintenant });
  sw.ecouteurs.permRetrait({ origins: ["https://apicarto.ign.fr/*"] });
  for (let i = 0; i < 5; i++) await new Promise(r => setImmediate(r));
  assert.equal(sw.stock.prefs.dvf, false);
  assert.ok(sw.messagesOnglets.some(([, m]) => m.t === "autorisations"));
});

test("service worker : mise à jour depuis 0.9.0 (hôtes alors obligatoires) → autorisations facultatives retirées, pas ensuite", async () => {
  const attendre = async () => { for (let i = 0; i < 5; i++) await new Promise(r => setImmediate(r)); };
  for (const [details, retirees] of [[{ reason: "update", previousVersion: "0.9.0" }, true], [{ reason: "update", previousVersion: "0.9.12" }, true],
    [{ reason: "update", previousVersion: "0.10.0" }, false], [{ reason: "update", previousVersion: "0.11.2" }, false], [{ reason: "install" }, false]]) {
    const sw = swSimule({ reponses: () => null, maintenant: J("2026-11-01") });
    sw.ecouteurs.installe(details);
    await attendre();
    assert.equal(sw.facultatives.size, retirees ? 0 : manifest.optional_host_permissions.length, JSON.stringify(details));
  }
});

test("service worker : quartier IRIS (WFS de l'IGN) par position arrondie, sans géométrie, mis en cache ; ouverture des réglages", async () => {
  const maintenant = J("2026-11-01");
  const reponses = url => {
    if (!url.startsWith("https://data.geopf.fr/wfs/ows?")) return null;
    const f = new URL(url).searchParams.get("CQL_FILTER");
    if (/POINT\(48\.861 2\.443\)/.test(f)) return { type: "FeatureCollection", features: [{ geometry: null, properties: { code_insee: "93048", code_iris: "930480105", nom_iris: "Croix de Chavaux", type_iris: "H" } }] };
    if (/POINT\(48\.9 2\.4\)/.test(f)) return { features: [{ properties: { code_insee: "93048", code_iris: "<img>" } }] };
    return { features: [] };
  };
  const sw = swSimule({ reponses, maintenant });
  const PAP = "https://www.pap.fr/annonces/appartement-montreuil-93100-r400000009", tab = { id: 3, index: 4 };
  // Position reçue : arrondie à 3 décimales avant l'envoi
  const r = await sw.envoyer({ t: "iris", pos: { lat: 48.86123, lng: 2.44312 } }, PAP, tab);
  assert.deepEqual(r, { code: "930480105", insee: "93048", nom: "Croix de Chavaux", t: "H" });
  assert.equal(sw.journal.length, 1);
  const q = new URL(sw.journal[0]).searchParams;
  assert.equal(q.get("CQL_FILTER"), "INTERSECTS(geometrie,POINT(48.861 2.443))");
  assert.equal(q.get("propertyName"), "code_insee,code_iris,nom_iris,type_iris"); // aucune géométrie demandée
  assert.ok(!/2\.44312|48\.86123/.test(sw.journal[0]));
  await sw.envoyer({ t: "iris", pos: { lat: 48.8611, lng: 2.4429 } }, PAP, tab); // même position arrondie : cache
  assert.equal(sw.journal.length, 1);
  assert.equal((await sw.envoyer({ t: "iris", pos: { lat: 48.9, lng: 2.4 } }, PAP, tab)).erreur, "aucun"); // réponse inattendue
  assert.equal((await sw.envoyer({ t: "iris", pos: { lat: 10, lng: 10 } }, PAP, tab)).erreur, "aucun"); // hors IRIS
  assert.equal((await sw.envoyer({ t: "iris", pos: { lat: "x", lng: 2 } }, PAP, tab)).erreur, "position");
  assert.equal((await sw.envoyer({ t: "iris", pos: { lat: 48.861, lng: 2.443 } })).erreur, "contexte"); // hors onglet de portail
  // « Autoriser… » depuis le panneau : réglages de l'extension ouverts à côté de l'onglet, fonctions connues seulement
  assert.deepEqual(await sw.envoyer({ t: "autoriser", quoi: "iris" }, PAP, tab), { ok: true });
  assert.deepEqual(JSON.parse(JSON.stringify(sw.onglets[0])), { url: "chrome-extension://ext/popup/popup.html?onglet=1&demande=iris", index: 5 });
  assert.equal((await sw.envoyer({ t: "autoriser", quoi: "__proto__" }, PAP, tab)).erreur, "contexte");
  assert.equal((await sw.envoyer({ t: "autoriser", quoi: "iris" })).erreur, "contexte");
});

test("service worker : lectures partielles comptées localement (une fois par annonce), lues par le menu, effacées avec l'historique", async () => {
  const sw = swSimule({ reponses: () => null, maintenant: J("2026-11-01") });
  const PAP = "https://www.pap.fr/annonces/appartement-montreuil-93100-r400000009", tab = { id: 3, index: 0 };
  const a = annoncePap({ id: "400000009", lat: undefined, lng: undefined, description: undefined });
  for (let i = 0; i < 2; i++) await sw.envoyer({ t: "vu", annonce: a, degrade: true }, PAP, tab);
  await sw.envoyer({ t: "vu", annonce: { ...a, id: "400000010" } }, PAP, tab); // lecture normale : non comptée
  assert.deepEqual(await sw.envoyer({ t: "lectures" }), { lectures: { pap: { n: 1, der: "2026-11-01" } } });
  assert.equal((await sw.envoyer({ t: "lectures" }, PAP, tab)).erreur, "contexte");
  assert.equal(sw.journal.length, 0); // rien n'est envoyé
  await sw.envoyer({ t: "effacer" });
  assert.deepEqual(await sw.envoyer({ t: "lectures" }), { lectures: {} });
});
