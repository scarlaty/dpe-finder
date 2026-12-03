// Étiquette d'une annonce normalisée UNE fois à la lecture (etiquetteAnnonce, js/rules.js) : depuis juillet 2021, l'étiquette du DPE
// est la plus mauvaise des classes énergie et GES. Annonce « énergie D, GES E » → étiquette réelle E, lettre affichée D gardée et
// montrée. Extension : extNettoyer / extFusionner (core/annonce.js), historique, badges, comparaison au marché, lien Investir ; site :
// paramètres etiq / etiqGes des vues Estimer et Investir, alerte de location, ajustement selon l'étiquette, signaux du verdict.
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const R = require("../js/rules.js");
const E = require("../js/estimer.js");
const I = require("../js/investir.js");
const V = require("../js/verdict.js");
const A = require("../extension/core/annonce.js");
const S = require("../extension/store.js");
const L = require("../extension/content/liste.js");
const RT = require("../extension/core/renta.js");
const LI = require("../extension/lib/investir.js");
const SITE = require("../extension/lib/site.js");
const { mkExtrait, mkVerdict, mkCorrectionEtiq } = require("../extension/core/marche.js");

const RACINE = path.join(__dirname, "..");
const lire = f => fs.readFileSync(path.join(RACINE, f), "utf8");
const AUJ = new Date(2026, 11, 3); // 03/12/2026

test("etiquetteAnnonce : D/E → E (libellé), E/D et égalité inchangés, A/G → G, lettres manquantes ou invalides inchangées", () => {
  assert.deepEqual(R.etiquetteAnnonce("D", "E"), { etiq: "E", affichee: "D", ges: "E", corrigee: true, incompatible: false, libelle: "D affichée, E réelle (GES E)",
    note: "Étiquette de l'annonce corrigée : D affichée, E réelle (GES E) ; depuis juillet 2021, l'étiquette du DPE est la plus mauvaise des classes énergie et GES." });
  assert.deepEqual(R.etiquetteAnnonce("E", "D"), { etiq: "E", affichee: "E", ges: "D", corrigee: false, incompatible: false, libelle: "", note: "" });
  assert.equal(R.etiquetteAnnonce("E", "E").corrigee, false);
  assert.equal(R.etiquetteAnnonce("A", "C").etiq, "C"); assert.equal(R.etiquetteAnnonce("E", "G").etiq, "G"); // écart de 2 classes : possible
  // Écart de plus de 2 classes (GES ≤ ≈ 0,39 × EP) : annonce erronée, rien n'est corrigé, avertissement
  for (const [e, g] of [["A", "G"], ["A", "D"], ["B", "E"], ["C", "F"], ["D", "G"]]) {
    const n = R.etiquetteAnnonce(e, g);
    assert.equal(n.etiq, e, `${e}/${g}`); assert.equal(n.corrigee, false); assert.equal(n.incompatible, true); assert.equal(n.libelle, "");
    assert.match(n.note, new RegExp(`^Annonce probablement erronée : énergie ${e} et GES ${g} incompatibles`));
  }
  assert.equal(R.etiquetteAnnonce(" d ", "e").etiq, "E"); // casse et espaces
  for (const [e, g, attendu] of [["D", "", "D"], ["D", null, "D"], ["", "E", ""], [undefined, "E", ""], ["H", "E", ""], ["D", "Z", "D"], ["DE", "F", ""]]) {
    const n = R.etiquetteAnnonce(e, g);
    assert.equal(n.etiq, attendu, `${e}/${g}`); assert.equal(n.corrigee, false); assert.equal(n.libelle, "");
  }
  // Même fonction recopiée dans l'extension (scripts de contenu : lib/site.js ; arrière-plan : lib/recherche.js)
  assert.deepEqual(SITE.etiquetteAnnonce("D", "E"), R.etiquetteAnnonce("D", "E"));
  assert.deepEqual(require("../extension/lib/recherche.js").etiquetteAnnonce("C", "F"), R.etiquetteAnnonce("C", "F"));
});

test("extension, modèle commun : normalisé dans extNettoyer (idempotent), après fusion de sources, lettres affichées gardées", () => {
  const n = A.extNettoyer({ dpe: "d", ges: "E", surface: 47 });
  assert.equal(n.dpe, "E"); assert.equal(n.dpeAnnonce, "D"); assert.equal(n.ges, "E");
  assert.deepEqual(A.extNettoyer(n), n); // relu (historique, messages) : inchangé
  assert.equal(A.extEtiqLibelle(n), "D affichée, E réelle (GES E)");
  for (const v of [{ dpe: "E", ges: "D" }, { dpe: "E", ges: "E" }, { dpe: "D" }, { ges: "E" }, { dpe: "D", ges: "<b>" }]) {
    const x = A.extNettoyer(v);
    assert.equal(x.dpe, v.dpe, JSON.stringify(v)); assert.equal(x.dpeAnnonce, undefined); assert.equal(A.extEtiqLibelle(x), "");
  }
  assert.equal(A.extNettoyer({ dpe: "C", ges: "E" }).dpe, "E");
  assert.equal(A.extNettoyer({ dpe: "A", ges: "G" }).dpe, "A"); // incompatible : non corrigé
  assert.equal(A.extNettoyer({ dpe: "A", ges: "G" }).dpeAnnonce, undefined);
  // dpeAnnonce périmé (dpe changé, ou GES absent) : ignoré, dpe gardé
  assert.equal(A.extNettoyer({ dpe: "F", dpeAnnonce: "D", ges: "E" }).dpe, "F");
  assert.equal(A.extNettoyer({ dpe: "E", dpeAnnonce: "D" }).dpe, "E");
  assert.equal(A.extNettoyer({ dpeAnnonce: "<b>", dpe: "D", ges: "E" }).dpeAnnonce, "D"); // dpeAnnonce invalide ignoré
  // Étiquette et GES lus par des sources différentes : normalisés sur les valeurs retenues
  const f = A.extFusionner({ site: "pap", id: "1" }, [{ source: "json", valeurs: { dpe: "D", prix: 150000 } }, { source: "dom", valeurs: { dpe: "C", ges: "E" } }]);
  assert.equal(f.dpe, "E"); assert.equal(f.dpeAnnonce, "D"); assert.equal(f.sources.dpe, "json"); assert.equal(f.sources.ges, "dom");
  const g = A.extFusionner({ site: "pap", id: "1" }, [{ source: "json", valeurs: { dpe: "E", ges: "D" } }]);
  assert.equal(g.dpe, "E"); assert.equal(g.dpeAnnonce, undefined);
  // Texte de l'annonce (parseAnnonce)
  const t = A.extDepuisTexte("Appartement 47 m², DPE D (230 kWh/m²/an), GES E (55 kg CO2/m²/an), 59000 Lille, 150 000 €");
  assert.equal(t.dpe, "E"); assert.equal(t.dpeAnnonce, "D"); assert.equal(t.ges, "E");
});

test("extension : recherche du DPE, empreintes et historique gardent la lettre affichée ; lien Estimer : etiq + etiqGes", () => {
  const a = { ...A.extNettoyer({ dpe: "D", ges: "E", conso: 230, gesVal: 55, surface: 47, cp: "59000", type: "appartement", prix: 150000 }), ville: "Lille", insee: "59350" };
  const c = A.extCriteresRecherche(a);
  assert.equal(c.etiq, "D"); assert.equal(c.etiqGes, "E"); // la recherche applique le double seuil et signale l'incohérence
  assert.equal(A.extEmpreinteForte(a), "F|DE|230|55|47|59000");
  assert.equal(A.extEmpreinteFaible(a), "f|D|appartement|59000");
  // Même empreinte qu'une entrée de l'historique enregistrée avant la normalisation (lettre affichée)
  const e = S.stEnregistrer(S.stEtatVide(), { site: "pap", id: "42", url: "https://www.pap.fr/annonces/x-r42", ...a }).entree;
  assert.equal(e.dpe, "D"); assert.equal(e.dpeAnnonce, undefined); assert.equal(e.fF, "F|DE|230|55|47|59000");
  assert.equal(S.stNettoyerEntree({ ...e }).dpe, "D");
  const u = new URL(A.extLienEstimer(a).replace("#/estimer?", "?"));
  assert.equal(u.searchParams.get("etiq"), "D"); assert.equal(u.searchParams.get("etiqGes"), "E");
  const p = E.estParseQuery(A.extLienEstimer(a).split("#/estimer?")[1]);
  assert.equal(p.etiq, "E"); assert.equal(p.etiqAff, "D"); assert.equal(p.etiqGes, "E");
  // Cohérent : lien inchangé (pas de etiqGes)
  assert.ok(!A.extLienEstimer(A.extNettoyer({ dpe: "E", ges: "D", surface: 47 })).includes("etiqGes"));
});

// Agrégats d'une commune (format v4), comme tests/extension-liste.test.js : décote F–G significative.
function commune() {
  const g = (n, med) => ({ n, medNow: med, p25: Math.round(med * 0.85), p75: Math.round(med * 1.15) });
  return mkExtrait({ v: 4, insee: "37261", nom: "Tours", periode: { debut: "2021-01-01", fin: "2025-12-31" },
    types: { A: { tout: { n: 6000, med: 4400, p25: 3900, p75: 5100 }, recent: { n: 2300, med: 4300, p25: 3800, p75: 4900 } } },
    valeurVerte: { A: { groupes: { AC: g(300, 4700), DE: g(500, 4400), FG: g(300, 3870), tous: g(900, 4400) },
      modele: { n: 1100, nAC: 300, nDE: 500, nFG: 300, bAC: 0.06, bFG: Math.log(3870 / 4400), vAC: 0.0004, vFG: 0.0004, cAF: 0.0001,
        pAC: 300 / 1100, pFG: 300 / 1100, zone: "iris" } } } });
}

test("extension, comparaison au marché et badges : ajustement sur l'étiquette réelle, correction signalée si elle change le groupe", () => {
  const c = commune(), base = { type: "appartement", surface: 50, prix: 240000 };
  // E affichée, GES F → F réelle : décote F–G appliquée, signalée
  const ef = A.extNettoyer({ ...base, dpe: "E", ges: "F" });
  const r = mkVerdict(ef, c), f = mkVerdict({ ...base, dpe: "F" }, c), e = mkVerdict({ ...base, dpe: "E" }, c);
  assert.equal(r.adj.groupe, "FG"); assert.ok(r.ajuste); assert.equal(r.verdict.position, f.verdict.position);
  assert.notEqual(r.verdict.position, e.verdict.position);
  assert.match(r.adj.message, /^Étiquette corrigée \(E affichée, F réelle \(GES F\)\) : ajustement calculé pour F, pas pour E\. Étiquette F \(groupe F–G\)/);
  assert.equal(f.adj.message.includes("corrigée"), false);
  // D affichée, GES E → E : même groupe D–E, rien à signaler dans l'ajustement
  const de = mkVerdict(A.extNettoyer({ ...base, dpe: "D", ges: "E" }), c);
  assert.equal(de.adj.groupe, "DE"); assert.equal(de.adj.message.includes("corrigée"), false);
  assert.equal(mkCorrectionEtiq(A.extNettoyer({ dpe: "C", ges: "D" })), "Étiquette corrigée (C affichée, D réelle (GES D)) : ajustement calculé pour D, pas pour C.");
  assert.equal(mkCorrectionEtiq({ dpe: "F" }), "");
  // Correction sans ajustement appliqué (valeur verte indisponible) : pas de « ajustement calculé pour F »
  const sansVv = mkVerdict(ef, { ...c, valeurVerte: {} });
  assert.ok(sansVv.adj == null || !/corrigée/.test(sansVv.adj.message || "")); assert.equal(mkCorrectionEtiq(null), "");
  // Badge des listes : étiquette réelle et lettre affichée dans l'infobulle
  const b = L.lsBadgeMarche({ resultat: r, dpe: ef.dpe, etiqLib: A.extEtiqLibelle(ef) });
  assert.match(b.aide, /médiane ajustée selon l'étiquette DPE E affichée, F réelle \(GES F\) lue dans la liste/);
  assert.equal(b.cls, f.verdict.position);
  assert.doesNotMatch(L.lsBadgeMarche({ resultat: f, dpe: "F" }).aide, /affichée/);
});

test("extension → Investir : lien avec lettre affichée et classe GES, relu en étiquette réelle ; alerte de location signalée", () => {
  const a = { ...A.extNettoyer({ dpe: "D", ges: "E", surface: 47, type: "appartement", prix: 150000 }), insee: "59350" };
  const lien = RT.rtLienInvestir(a, {}, null);
  const q = new URLSearchParams(lien.split("#/investir?")[1]);
  assert.equal(q.get("etiq"), "D"); assert.equal(q.get("etiqGes"), "E");
  const s = I.invParseQuery(lien.split("#/investir?")[1]);
  assert.equal(s.etiq, "E"); assert.equal(s.etiqAff, "D"); assert.equal(s.etiqGes, "E");
  assert.deepEqual(I.invParseQuery(I.invBuildQuery(s)), s); // aller-retour
  assert.equal(LI.invBuildQuery(s), I.invBuildQuery(s)); // copie de l'extension (lib/investir.js)
  // Alerte : D affichée n'en donne aucune, E réelle « interdite en 2034 » → correction indiquée
  assert.equal(I.invAlerteLocation("D", "59350", AUJ), null);
  const al = I.invAlerteLocation(s.etiq, s.insee, AUJ, s);
  assert.equal(al.etiquette, "E"); assert.match(al.detail, /01\/01\/2034/); assert.equal(al.correction, "D affichée, E réelle (GES E)");
  assert.equal(I.invAlerteLocation("E", "59350", AUJ).correction, undefined);
  assert.equal(I.invAlerteLocation("E", "59350", AUJ, { etiqAff: "E", etiqGes: "D" }).correction, undefined); // cohérent
  assert.equal(I.invAlerteLocation("F", "59350", AUJ, { etiqAff: "E", etiqGes: "F" }).correction, "E affichée, F réelle (GES F)");
  assert.equal(I.invAlerteLocation("C", "59350", AUJ, { etiqAff: "A", etiqGes: "C" }), null); // pas d'alerte
  assert.match(I.invEtiqNote(s), /^Annonce : D affichée, E réelle \(GES E\)\./);
  assert.equal(I.invEtiqNote({ etiq: "F", etiqAff: "D", etiqGes: "E" }), ""); // étiquette changée : correction caduque
  // Étiquette choisie à la main (etiqAff retiré) ou incohérente avec etiqAff : un seul paramètre etiq
  assert.equal(I.invBuildQuery({ insee: "59350", etiq: "F", etiqAff: "D", etiqGes: "E" }), "insee=59350&etiq=F");
  // Liens cohérents : inchangés
  const ok = RT.rtLienInvestir({ ...A.extNettoyer({ dpe: "E", ges: "D", surface: 47 }), insee: "59350" }, {}, null);
  assert.ok(!ok.includes("etiqGes")); assert.equal(I.invParseQuery(ok.split("?")[1]).etiqAff, undefined);
  for (const [qs, etiq] of [["etiq=D", "D"], ["etiqGes=E", ""], ["etiq=E&etiqGes=D", "E"], ["etiq=A&etiqGes=C", "C"], ["etiq=A&etiqGes=G", "A"], ["etiq=d&etiqGes=e", "E"]]) // A/G : incompatible, non corrigé
    assert.equal(I.invParseQuery(qs).etiq, etiq, qs);
});

test("site, Estimer : etiq/etiqGes normalisés à la lecture, aller-retour du hash, ajustement et signaux du verdict annotés", () => {
  const p = E.estParseQuery("adresse=Lille&type=A&surf=47&etiq=D&etiqGes=E");
  assert.equal(p.etiq, "E"); assert.equal(p.etiqAff, "D"); assert.equal(p.etiqGes, "E");
  const h = E.estBuildHash(p);
  assert.match(h, /etiq=D&etiqGes=E/);
  assert.deepEqual(E.estParseQuery(h.split("?")[1]), p);
  assert.equal(E.estEtiqCorrection(p).libelle, "D affichée, E réelle (GES E)");
  assert.equal(E.estEtiqCorrection({ ...p, etiq: "B" }), null); // étiquette changée à la main
  assert.match(E.estBuildHash({ ...p, etiq: "B" }), /etiq=B(&|$)/); assert.doesNotMatch(E.estBuildHash({ ...p, etiq: "B" }), /etiqGes/);
  for (const [qs, etiq] of [["etiq=E&etiqGes=D", "E"], ["etiq=D", "D"], ["etiqGes=E", ""], ["etiq=Z&etiqGes=E", ""]]) {
    const x = E.estParseQuery(qs);
    assert.equal(x.etiq, etiq, qs); assert.equal(x.etiqAff, undefined, qs); assert.equal(x.etiqGes, undefined, qs);
  }
  // Ajustement : signalé seulement si la correction change de groupe (C/D : A–C → D–E ; D/E : D–E des deux côtés)
  assert.equal(E.estCorrectionAjustement(R.etiquetteAnnonce("D", "E")), "");
  assert.equal(E.estCorrectionAjustement(R.etiquetteAnnonce("C", "D")), "Étiquette corrigée (C affichée, D réelle (GES D)) : ajustement calculé pour D, pas pour C.");
  assert.equal(E.estCorrectionAjustement(R.etiquetteAnnonce("E", "D")), "");
  assert.equal(SITE.estCorrectionAjustement(R.etiquetteAnnonce("E", "G")), E.estCorrectionAjustement(R.etiquetteAnnonce("E", "G")));
  // Signaux de location : F réelle (interdite en 2028) au lieu de E affichée (rien avant 2034) → correction indiquée
  const corr = R.etiquetteAnnonce("E", "F");
  const sig = V.verdictSignaux({ etiq: "F", dep: "59", today: AUJ, correction: corr });
  assert.ok(sig.length >= 2);
  for (const x of sig) assert.match(x.texte, /Étiquette de l'annonce corrigée : E affichée, F réelle \(GES F\)\.$/);
  assert.deepEqual(V.verdictSignaux({ etiq: "F", dep: "59", today: AUJ }).map(x => x.texte), sig.map(x => x.texte.replace(/ Étiquette de l'annonce corrigée.*$/, "")));
  // D/E : E sans signal avant 2034 (plus de 3 ans) ; F/G : les deux lettres ont des signaux différents (2028 / interdite)
  assert.deepEqual(V.verdictSignaux({ etiq: "E", dep: "59", today: AUJ, correction: R.etiquetteAnnonce("D", "E") }), []);
  assert.match(V.verdictSignaux({ etiq: "G", dep: "59", today: AUJ, correction: R.etiquetteAnnonce("F", "G") })[0].texte, /interdite depuis 2025.*F affichée, G réelle/);
  // Correction qui ne mène pas à l'étiquette retenue : ignorée
  assert.doesNotMatch(V.verdictSignaux({ etiq: "G", dep: "59", today: AUJ, correction: R.etiquetteAnnonce("E", "F") })[0].texte, /corrigée/);
});

test("recalcul 2026 : la correction ne retient que la classe GES (jamais abaissée par le recalcul), recherche inchangée", () => {
  // Annonce affichant l'ancienne étiquette énergie (avant recalcul, électricité 2,3) plus mauvaise que la GES : cohérente, inchangée
  // (la recherche gère l'élargissement du recalcul) ; énergie recalculée meilleure que GES : étiquette = GES, avant comme après.
  assert.equal(A.extNettoyer({ dpe: "F", ges: "B" }).dpe, "F");
  assert.equal(A.extNettoyer({ dpe: "C", ges: "D" }).dpe, "D");
  // Critères de recherche (lettre affichée) : même requête qu'avant la normalisation, sur le site comme dans l'extension
  const ctx = vm.createContext({ URL, URLSearchParams, Intl, console, Date, Math, JSON });
  for (const f of ["extension/lib/recherche.js", "extension/core/annonce.js", "extension/core/dpe.js"]) vm.runInContext(lire(f), ctx, { filename: f });
  const a = vm.runInContext(`extNettoyer({ dpe: "D", ges: "E", surface: 47, cp: "59000", type: "appartement" })`, ctx);
  assert.equal(a.dpe, "E"); assert.equal(a.dpeAnnonce, "D"); // arrière-plan : etiquetteAnnonce de lib/recherche.js
  const d = vm.runInContext("dpeCriteres", ctx)({ ...a, dpe: a.dpeAnnonce || a.dpe });
  assert.equal(d.etiq, "D"); assert.equal(d.etiqGes, "E");
  assert.equal(vm.runInContext("buildParams", ctx)(d).get("etiquette_dpe_in"), "E");
  assert.match(vm.runInContext("dpeClasser", ctx)([], d).incoherence, /recherche en E/);
  // Le modèle normalisé lui-même donne les mêmes critères (extCriteresRecherche lit la lettre affichée)
  assert.equal(vm.runInContext("dpeCriteres", ctx)(a).etiq, "D");
});

test("recherche, annonce incohérente sans consommation chiffrée : plage de la classe énergie affichée (site et extension)", () => {
  const b = { loc: "59000", type: "appartement", surf: "47", surfTol: "2", etiq: "D", etiqGes: "E" };
  assert.deepEqual(R.consoClasseAnnonce(b), { classe: "D", gte: 148, lte: 250 }); // 180 × 1,9/2,3 = 148,7 (recalcul 2026), < 250
  assert.deepEqual(R.consoClasseAnnonce({ ...b, etiq: "A", etiqGes: "C" }), { classe: "A", gte: null, lte: 70 });
  assert.deepEqual(R.consoClasseAnnonce({ ...b, etiq: "C", etiqGes: "E" }), { classe: "C", gte: 90, lte: 180 });
  assert.deepEqual(R.consoClasseAnnonce({ ...b, etiq: "E", etiqGes: "F" }), { classe: "E", gte: 206, lte: 390 }); // altitude > 800 m : E < 390
  assert.deepEqual(R.consoClasseAnnonce({ ...b, etiq: "F", etiqGes: "G" }), { classe: "F", gte: 272, lte: 500 }); // F < 420, altitude < 500
  for (const [e, g] of [["A", "G"], ["D", "G"], ["C", "F"]]) assert.equal(R.consoClasseAnnonce({ ...b, etiq: e, etiqGes: g }), null, `${e}/${g}`); // incompatible
  // Rien : cohérent, lettre manquante, consommation chiffrée (elle prime), surface inconnue ou pouvant être < 40 m² (seuils ajustés)
  for (const d of [{ ...b, etiq: "E", etiqGes: "D" }, { ...b, etiq: "E" }, { ...b, etiqGes: "" }, { ...b, conso: "230" }, { ...b, conso: "0" },
    { ...b, surf: "" }, { ...b, surf: "38" }, { ...b, surf: "41" }, { ...b, surf: "45", surfTol: "10" }])
    assert.equal(R.consoClasseAnnonce(d), null, JSON.stringify(d));
  assert.deepEqual(R.consoClasseAnnonce({ ...b, surf: "42" }), { classe: "D", gte: 148, lte: 250 }); // 42 − 2 = 40 : seuils standard
  // Requête : site (js/search.js) et extension (lib/recherche.js) identiques
  const ctx = vm.createContext({ URL, URLSearchParams, Intl, console, Date, Math, JSON });
  for (const f of ["extension/lib/recherche.js"]) vm.runInContext(lire(f), ctx, { filename: f });
  const search = lire("js/search.js"), cut = search.indexOf("// Formulaire : champs");
  const sctx = vm.createContext({ URLSearchParams, Math, Number, String, Set, Array, Error, FIELDS: ["numero_dpe"], MAX: 500 });
  vm.runInContext(lire("js/rules.js") + "\n" + search.slice(0, cut) + "\nthis.api = { buildParams };", sctx);
  const q = (api, d) => { const o = Object.fromEntries(api(d)); delete o.select; delete o.size; return o; };
  for (const d of [b, { ...b, conso: "230" }, { ...b, etiq: "E", etiqGes: "D" }, { ...b, surf: "38" }, { ...b, etiq: "E", etiqGes: "F" }]) {
    const site = q(sctx.api.buildParams, d), ext = q(vm.runInContext("buildParams", ctx), d);
    assert.deepEqual(ext, site, JSON.stringify(d));
  }
  const p = sctx.api.buildParams(b);
  assert.equal(p.get("conso_5_usages_par_m2_ep_gte"), "148"); assert.equal(p.get("conso_5_usages_par_m2_ep_lte"), "250");
  assert.equal(p.get("etiquette_dpe_in"), "E");
  const c = sctx.api.buildParams({ ...b, conso: "230" }); // conso chiffrée : plage du recalcul 2026 autour de la valeur
  assert.equal(c.get("conso_5_usages_par_m2_ep_gte"), String(Math.floor((230 - 0.5) * 1.9 / 2.3))); // consoTol absent → 0
  assert.equal(sctx.api.buildParams({ ...b, etiq: "E", etiqGes: "D" }).get("conso_5_usages_par_m2_ep_gte"), null);
  assert.equal(sctx.api.buildParams({ ...b, surf: "38" }).get("conso_5_usages_par_m2_ep_lte"), null);
  assert.equal(sctx.api.buildParams({ ...b, etiq: "A", etiqGes: "C" }).get("conso_5_usages_par_m2_ep_gte"), null); // classe A : pas de borne basse
  // Message : la restriction est annoncée
  assert.match(R.etiqIncoherenceMessage(b), /recherche limitée à 148 – 250 kWh\/m²\/an \(classe D/);
  assert.equal(R.etiqIncoherenceMessage({ ...b, conso: "230" }), R.etiquettesIncoherentes("D", "E").message);
  assert.equal(R.etiqIncoherenceMessage({ ...b, etiq: "A", etiqGes: "C" }).includes("moins de 70 kWh"), true);
  assert.equal(R.etiqIncoherenceMessage({ ...b, etiqGes: "C" }), "");
  // Élargissement : surface à ±10 m² (47 − 10 < 40) ou étiquettes retirées → plus de restriction de consommation
  const plan = R.wideningPlan(b);
  assert.ok(plan.some(s => R.consoClasseAnnonce(s.d) === null));
});

test("câblage : etiquetteAnnonce chargée avant core/annonce.js (scripts de contenu) et dans l'arrière-plan", () => {
  const m = JSON.parse(lire("extension/manifest.json"));
  const js = m.content_scripts[0].js;
  assert.ok(js.indexOf("lib/site.js") < js.indexOf("core/annonce.js"));
  assert.match(lire("extension/lib/site.js"), /^function etiquetteAnnonce\(/m);
  assert.match(lire("extension/lib/recherche.js"), /^function etiquetteAnnonce\(/m);
  assert.ok(m.background.scripts.includes("lib/recherche.js"));
  assert.match(lire("extension/bg.js"), /importScripts\([^)]*"lib\/recherche\.js"/);
  // Panneau : lettre affichée et étiquette réelle visibles
  assert.match(lire("extension/content/panel.js"), /extEtiqLibelle\(a\)/);
});
