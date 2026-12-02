// Restes du suivi Investir (docs/lots/suivi-investir.md, section « Suite ») : modèle de valeur verte inutilisable (n4), époques
// possibles bornant la fourchette de l'encadrement (extension, lien fiche → Investir), note de Passoires (écart appliqué).
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const VV = require("../js/valeurverte.js");
const ES = require("../js/estimer.js");
const P = require("../js/passoires.js");
const C = require("../js/commune.js");
const I = require("../js/investir.js");
const E = require("../js/encadrement.js");
const R = require("../extension/core/renta.js");
const MK = require("../extension/core/marche.js");
const { modeleCompact } = require("../scripts/communes/agregats.js");

const LILLE = JSON.parse(fs.readFileSync(path.join(__dirname, "fixtures", "ui", "communes", "59", "59350.json"), "utf8"));
const VILLE2 = JSON.parse(fs.readFileSync(path.join(__dirname, "fixtures", "ui", "communes", "59", "59009.json"), "utf8"));
const MOD = LILLE.valeurVerte.A.modele;

// ---- n4 : modèle inutilisable ----

test("vvModeleMotif : modèles publiés (Lille, Villeneuve-d'Ascq, appartements et maisons) exploitables", () => {
  for (const d of [LILLE, VILLE2]) for (const t of ["A", "M"]) assert.equal(VV.vvModeleMotif(d.valeurVerte[t].modele), "", `${d.insee || ""} ${t}`);
});

test("vvModeleMotif : chaque critère d'inutilisabilité, motif explicite", () => {
  const cas = [
    [{ n: 0 }, /aucune vente/],
    [{ nDE: MOD.n + 1 }, /nombres de ventes/],
    [{ nFG: -1 }, /nombres de ventes/],
    [{ pAC: 1.2 }, /parts/],
    [{ pAC: 0.7, pFG: 0.4 }, /parts/],
    [{ vFG: -0.001 }, /variance négative/],
    [{ bAC: null, bFG: null }, /aucun écart identifié/],
    [{ vAC: 0, vFG: null }, /aucun écart identifié/],
    [{ cAF: 0.001 }, /covariance/], // |cAF| > √(vAC vFG) ≈ 0,0002
    [{ nZones: 0 }, /quartiers/],
    [{ nZones: MOD.n - 3 }, /quartiers/], // moins de 5 degrés de liberté
    [{ bS: -1.4 }, /élasticité.*−1,4/],
    [{ bS: 1.2 }, /élasticité/],
    [{ utilisable: false }, /génération/],
  ];
  for (const [o, re] of cas) assert.match(VV.vvModeleMotif({ ...MOD, ...o }), re, JSON.stringify(o));
  // Limites : groupe non identifié mais l'autre l'est ; bS null (surface constante) ; nZones absent (non vérifiable) ; bS = ±1 accepté.
  assert.equal(VV.vvModeleMotif({ ...MOD, bAC: null, vAC: null, cAF: null }), "");
  assert.equal(VV.vvModeleMotif({ ...MOD, bS: null, nZones: null }), "");
  assert.equal(VV.vvModeleMotif({ ...MOD, bS: -1 }), "");
  assert.equal(VV.vvModeleMotif(null), "modèle absent");
});

test("estAjustementDpe : modèle inutilisable refusé pour toutes les étiquettes ; modèle exploitable inchangé", () => {
  const avec = m => ({ ...LILLE, valeurVerte: { ...LILLE.valeurVerte, A: { ...LILLE.valeurVerte.A, modele: m } } });
  const ok = ES.estGroupesCommune(LILLE, "A");
  assert.equal(ok.modele.inutilisable, "");
  const ref = ES.estAjustementDpe("F", ok, "", "c");
  assert.equal(ref.statut, "ok");
  // Ratio inchangé par le contrôle : exp(γ_FG − p_AC γ_AC − p_FG γ_FG)
  assert.ok(Math.abs(ref.ratio - Math.exp(MOD.bFG - MOD.pAC * MOD.bAC - MOD.pFG * MOD.bFG)) < 1e-12);
  for (const o of [{ bS: -2 }, { utilisable: false }, { bAC: null, bFG: null }, { nZones: 0 }, { pAC: 0.9, pFG: 0.2 }]) {
    const g = ES.estGroupesCommune(avec({ ...MOD, ...o }), "A");
    assert.ok(g.modele, "le modèle reste présent (format v4)");
    assert.ok(g.modele.inutilisable);
    for (const e of ["A", "D", "F", "G"]) {
      const a = ES.estAjustementDpe(e, g, "commune", "c");
      assert.equal(a.statut, "absent"); assert.equal(a.ratio, null);
      assert.match(a.message, /non exploitable/);
      assert.doesNotMatch(a.message, /régénérer/);
    }
  }
  // Rayon (vvModele calculé dans le navigateur) : même contrôle sauf bS ; la commune exploitable reprend la main.
  const vvRayon = m => ({ actualise: true, groupes: { AC: { n: 40, med: 3600 }, DE: { n: 120, med: 3500 }, FG: { n: 40, med: 3300 }, tous: { n: 200, med: 3480 } }, modele: m });
  const gR = ES.estGroupesRayon(vvRayon({ ...MOD, zone: "", nZones: 1 }));
  assert.equal(gR.modele.inutilisable, "");
  const rayon = { groupes: ES.estGroupesRayon(vvRayon({ ...MOD, zone: "", nZones: 1, bAC: null, bFG: null })), source: "rayon" };
  const ch = ES.estChoisirAjustement("F", rayon, { groupes: ok, source: "commune" });
  assert.equal(ch.statut, "ok"); assert.equal(ch.code, "c");
  assert.match(ch.motif, /rayon : modèle non exploitable \(aucun écart/); // motif du rayon repris (revue, NIT 6)
});

test("revue 2 : critère bS non appliqué au modèle du rayon (studios homogènes), appliqué à la commune", () => {
  // Rayon de studios : surfaces voisines, bS mal déterminé (−1,6) mais γ_FG significatif : l'ajustement du rayon est retenu.
  const vv = { actualise: true, groupes: { AC: { n: 40, med: 3600 }, DE: { n: 120, med: 3500 }, FG: { n: 40, med: 3300 }, tous: { n: 200, med: 3480 } },
    modele: { ...MOD, zone: "", nZones: 1, bS: -1.6 } };
  const gR = ES.estGroupesRayon(vv);
  assert.equal(gR.modele.inutilisable, "");
  assert.equal(ES.estAjustementDpe("F", gR, "rayon", "r").statut, "ok");
  assert.equal(VV.vvModeleMotif(vv.modele, { rayon: true }), "");
  assert.doesNotMatch(VV.vvModeleHtml(vv.modele), /non exploitable/); // onglet Marché (modèle du rayon)
  // Même bS dans les agrégats de la commune : refusé.
  const gC = ES.estGroupesCommune({ valeurVerte: { A: { ...LILLE.valeurVerte.A, modele: { ...MOD, bS: -1.6 } } } }, "A");
  assert.match(ES.estAjustementDpe("F", gC, "commune", "c").message, /non exploitable \(élasticité/);
  // Les incohérences restent appliquées au rayon.
  assert.match(VV.vvModeleMotif({ ...vv.modele, pAC: 1.5 }, { rayon: true }), /parts/);
});

test("revue 2 : seuils d'échantillon avant un modèle inexploitable ; incohérence d'abord", () => {
  const avec = m => ({ ...LILLE, valeurVerte: { ...LILLE.valeurVerte, A: { ...LILLE.valeurVerte.A, modele: m } } });
  // Aucun écart identifié et 12 ventes F–G : le motif d'échantillon prime.
  const peu = ES.estGroupesCommune(avec({ ...MOD, nFG: 12, bAC: null, bFG: null }), "A");
  assert.equal(peu.modele.incoherent, false); assert.ok(peu.modele.inutilisable);
  assert.match(ES.estAjustementDpe("F", peu, "", "c").message, /Échantillon insuffisant/);
  const peuAdr = ES.estGroupesCommune(avec({ ...MOD, nAdrFG: 4, bS: 2 }), "A");
  assert.match(ES.estAjustementDpe("F", peuAdr, "", "c").message, /trop peu d'immeubles/);
  // Échantillon suffisant : refus du modèle.
  assert.match(ES.estAjustementDpe("F", ES.estGroupesCommune(avec({ ...MOD, bS: 2 }), "A"), "", "c").message, /non exploitable/);
  // Fichier incohérent : refus immédiat, même avec un échantillon insuffisant.
  const inc = ES.estGroupesCommune(avec({ ...MOD, nFG: 12, nZones: 0 }), "A");
  assert.equal(inc.modele.incoherent, true);
  assert.match(ES.estAjustementDpe("F", inc, "", "c").message, /non exploitable \(nombre de quartiers/);
  // Diagnostic exposé
  assert.deepEqual(VV.vvModeleDiagnostic({ ...MOD, cAF: 1 }), { motif: "covariance incohérente", incoherent: true });
  assert.deepEqual(VV.vvModeleDiagnostic(MOD), { motif: "", incoherent: false });
});

test("revue 2 : Investir vide les époques possibles quand l'adresse change", () => {
  const ep = ["1971-1990", "après 1990"];
  assert.deepEqual(I.invEpoquesApresAdresse(ep, "1 rue A", "1 rue A "), ep);
  assert.deepEqual(I.invEpoquesApresAdresse(ep, "1 rue A", "2 rue B"), []);
  assert.deepEqual(I.invEpoquesApresAdresse(ep, "", "1 rue A"), []);
  assert.deepEqual(I.invEpoquesApresAdresse(undefined, "x", "x"), []);
  assert.match(fs.readFileSync(path.join(__dirname, "..", "js", "investir.js"), "utf8"), /bind\("invAdr", v => \{ const a = v\.trim\(\); S\.epoques = invEpoquesApresAdresse/);
});

test("Passoires : modèle inutilisable → pas de décote, motif de la fiche, pas de repli sur les médianes brutes", () => {
  const d = { ...LILLE, valeurVerte: { ...LILLE.valeurVerte, A: { ...LILLE.valeurVerte.A, modele: { ...MOD, utilisable: false } } } };
  const c = P.pasContext(d, "A");
  assert.deepEqual([c.methode, c.decote, c.gainM2, c.pasDeDecote], ["modele", null, null, false]);
  assert.match(c.motif, /non exploitable/);
  assert.ok(P.pasContext(LILLE, "A").decote, "Lille exploitable : décote appliquée");
});

test("Affichage (commune, fiche) : modèle inutilisable signalé, coefficients non affichés", () => {
  const bad = { ...MOD, bAC: null, bFG: null };
  assert.match(C.comVvModeleHtml(bad), /non exploitable \(aucun écart identifié/);
  assert.doesNotMatch(C.comVvModeleHtml(bad), /vs D–E/);
  assert.match(C.comVvModeleHtml(MOD), /vs D–E/);
  assert.match(VV.vvModeleHtml({ ...MOD, nZones: 0 }), /non exploitable \(nombre de quartiers/); // rayon : pas de critère bS
  assert.match(VV.vvModeleHtml(MOD), /vs l'ensemble/);
});

test("génération : modeleCompact marque utilisable: false un modèle inutilisable, rien sinon", () => {
  // Chaque quartier ne contient qu'un groupe d'étiquettes : aucun écart identifiable à quartier égal.
  const items = [];
  for (let z = 0; z < 6; z++) for (let i = 0; i < 8; i++) items.push({ g: ["AC", "DE", "FG"][z % 3], y: 3000 + 37 * i + 11 * z, s: 30 + 5 * i, z: "Z" + z, a: `a${z}-${i}` });
  const m = VV.vvModele(items, { zone: "iris" });
  assert.ok(m); assert.equal(m.bAC, null); assert.equal(m.bFG, null);
  const pub = modeleCompact(m);
  assert.equal(pub.utilisable, false);
  assert.match(VV.vvModeleMotif(pub), /aucun écart identifié/);
  // Quartiers mêlant les groupes : modèle exploitable, pas de champ utilisable.
  const mix = items.map((x, i) => ({ ...x, g: ["AC", "DE", "DE", "FG"][i % 4], y: x.y * (i % 4 === 3 ? 0.92 : 1) }));
  const ok = modeleCompact(VV.vvModele(mix, { zone: "iris" }));
  assert.equal("utilisable" in ok, false); assert.equal(VV.vvModeleMotif(ok), "");
  assert.equal(modeleCompact(null), null);
});

test("extension : l'extrait de commune garde bS, nZones et utilisable: false (contrôle du modèle)", () => {
  const ex = MK.mkExtrait(LILLE);
  assert.equal(ex.valeurVerte.A.modele.bS, MOD.bS); assert.equal(ex.valeurVerte.A.modele.nZones, MOD.nZones);
  assert.equal("utilisable" in ex.valeurVerte.A.modele, false);
  const marque = MK.mkExtrait({ ...LILLE, valeurVerte: { ...LILLE.valeurVerte, A: { ...LILLE.valeurVerte.A, modele: { ...MOD, utilisable: false } } } });
  assert.equal(marque.valeurVerte.A.modele.utilisable, false);
  // Copie de l'extension (extension/lib/site.js) : même contrôle que le site.
  const src = fs.readFileSync(path.join(__dirname, "..", "extension", "lib", "site.js"), "utf8");
  assert.match(src, /function vvModeleMotif\(/);
});

// ---- NIT Passoires : écart appliqué quand la fiche n'ajuste pas un bien D ----

test("Passoires : la note cite la décote F–G vs l'ensemble quand la fiche n'ajuste pas un bien D, l'écart F–G / D–E sinon", () => {
  const base = { ...LILLE.valeurVerte.A, modele: MOD };
  const avec = m => ({ ...LILLE, valeurVerte: { ...LILLE.valeurVerte, A: { ...base, modele: m } } });
  const c = P.pasContext(avec(MOD), "A");
  assert.notEqual(c.decote.ratioDE, 1);
  const t = P.pasEcartModeleTexte(c);
  assert.match(t, new RegExp(`écart F–G / D–E de ${String(c.decote.pctDE).replace(".", ",")} %`));
  assert.ok(Math.abs((c.decote.ratio / c.decote.ratioDE) - Math.exp(MOD.bFG)) < 1e-12); // écart appliqué = F–G / D–E du modèle
  const sansD = P.pasContext(avec({ ...MOD, vAC: 0.01 }), "A"); // contraste D–E non significatif : la fiche n'ajuste pas un bien D
  assert.equal(sansD.decote.ratioDE, 1);
  const t2 = P.pasEcartModeleTexte(sansD);
  assert.match(t2, new RegExp(`décote F–G de ${String(sansD.decote.pct).replace(".", ",")} % par rapport à l'ensemble des ventes`));
  assert.doesNotMatch(t2, /écart F–G \/ D–E/);
  assert.ok(Math.abs(sansD.gainM2 - sansD.ref.prix * (1 - sansD.decote.ratio)) < 1e-9); // écart appliqué = décote vs l'ensemble (pct)
  assert.equal(P.pasEcartModeleTexte(P.pasContext({ types: LILLE.types, valeurVerte: { A: { groupes: { DE: { n: 30, medNow: 4500 }, FG: { n: 25, medNow: 4000 } } } } }, "A")), "");
});

// ---- Époques possibles : extension (année de l'annonce) et lien fiche → Investir ----

const FXE = f => fs.readFileSync(path.join(__dirname, "fixtures", "encadrement", f), "utf8");
const COMMUNES = E.encParseCsv(FXE("communes.csv")), ARRETES = E.encParseCsv(FXE("arretes.csv")), LOYERS = E.encParseCsv(FXE("loyers-reference.csv"));
const sources = {
  communes: async () => COMMUNES, arretes: async () => ARRETES,
  loyers: async (t, m) => E.encFiltrerLoyers(LOYERS, t, m), zonage: async () => { throw new Error("hors ligne"); },
};
// Arrêté de Lille dont deux libellés d'époque se chevauchent (« 1946-1970 » et « 1970-1990 ») : l'année 1970 est sur les deux.
async function ctxChevauche() {
  const ctx = await E.encContexteAvec(sources, { insee: "59350", date: "2026-12-01" });
  const ren = s => String(s).replace("1971-1990", "1970-1990");
  return { ...ctx, arrete: { ...ctx.arrete, epoques_construction: ren(ctx.arrete.epoques_construction) },
    rows: ctx.rows.map(r => ({ ...r, epoque_construction: ren(r.epoque_construction) })) };
}
const ANNONCE = { site: "lbc", id: "1", insee: "59350", type: "appartement", surface: 45, pieces: 2, prix: 210000, annee: 1970 };

test("extension : année à cheval sur deux époques → fourchette de ces deux époques seulement (comme la fiche)", async () => {
  const ctx = await ctxChevauche();
  const toutes = E.encListe(ctx.arrete.epoques_construction);
  assert.deepEqual(E.encEpoquesPossibles([1970, 1970], toutes), ["1946-1970", "1970-1990"]);
  const enc = R.rtEncadrement(ctx, ANNONCE, {});
  assert.equal(enc.statut, "ok"); assert.equal(enc.epoqueSource, "fourchette");
  assert.deepEqual(enc.epoquesRestreintes, ["1946-1970", "1970-1990"]);
  // Bornes = min / max des plafonds des deux époques (zone non déterminée : fourchette des zones aussi)
  const site = E.encCalculLarge(ctx, { surf: 45, type: "A", pieces: 2, meuble: false, zone: "", epoquesPossibles: enc.epoquesRestreintes });
  assert.deepEqual(site.epoquesRestreintes, enc.epoquesRestreintes);
  assert.ok(Math.abs(site.plafondBas - enc.plafondBas) < 1e-6); assert.ok(Math.abs(site.plafondHaut - enc.plafondHaut) < 1e-6);
  const large = R.rtEncadrement(ctx, ANNONCE, { epoque: R.RT_TOUTES }); // « Toutes (fourchette) » choisi : toutes les époques
  assert.equal(large.epoquesRestreintes, null);
  assert.ok(large.plafondBas <= enc.plafondBas && large.plafondHaut >= enc.plafondHaut);
  assert.ok(large.plafondBas < enc.plafondBas || large.plafondHaut > enc.plafondHaut, "fourchette resserrée");
  // Une seule époque compatible : époque déduite (inchangé) ; année inconnue : toutes les époques (inchangé).
  assert.equal(R.rtEncadrement(ctx, { ...ANNONCE, annee: 1980 }, {}).epoque, "1970-1990");
  assert.equal(R.rtEncadrement(ctx, { ...ANNONCE, annee: undefined }, {}).epoquesRestreintes, null);
  // Époque choisie : prioritaire.
  assert.equal(R.rtEncadrement(ctx, ANNONCE, { epoque: "avant 1946" }).epoquesRestreintes, null);
});

test("extension → Investir : les époques possibles sont transmises et bornent la fourchette du site", async () => {
  const ctx = await ctxChevauche();
  const enc = R.rtEncadrement(ctx, ANNONCE, {});
  const lien = R.rtLienInvestir(ANNONCE, {}, enc);
  const S = I.invParseQuery(lien.split("#/investir?")[1]);
  assert.equal(S.epoque, ""); assert.deepEqual(S.epoques, ["1946-1970", "1970-1990"]);
  const site = E.encCalculLarge(ctx, { surf: S.surf, type: S.type, pieces: S.pieces, epoque: S.epoque, epoquesPossibles: S.epoques, meuble: S.meuble, zone: S.zone });
  assert.ok(Math.abs(site.plafondBas - enc.plafondBas) < 1e-6); assert.ok(Math.abs(site.plafondHaut - enc.plafondHaut) < 1e-6);
  // Fourchette de toutes les époques choisie, ou époque déduite : pas d'époques transmises.
  assert.equal(I.invParseQuery(R.rtLienInvestir(ANNONCE, {}, R.rtEncadrement(ctx, ANNONCE, { epoque: R.RT_TOUTES })).split("?")[1]).epoques.length, 0);
  assert.equal(I.invParseQuery(R.rtLienInvestir(ANNONCE, {}, R.rtEncadrement(ctx, { ...ANNONCE, annee: 1980 }, {})).split("?")[1]).epoques.length, 0);
});

test("Investir : paramètre epoques (lecture validée, aller-retour) ; fiche → Investir avec les époques du DPE", () => {
  const S = I.invParseQuery("insee=59350&epoques=" + encodeURIComponent("1971-1990|après 1990|1971-1990| "));
  assert.deepEqual(S.epoques, ["1971-1990", "après 1990"]); // doublons et vides retirés
  assert.deepEqual(I.invParseQuery(I.invBuildQuery(S)), S);
  assert.match(I.invBuildQuery(S), /epoques=1971-1990%7Capr%C3%A8s\+1990/);
  assert.deepEqual(I.invParseQuery("epoques=1971-1990").epoques, []); // une seule : sans objet (l'époque est alors transmise)
  assert.equal(I.invParseQuery("epoques=" + Array.from({ length: 15 }, (_, i) => "e" + i).join("|")).epoques.length, 10);
  assert.equal(I.invParseQuery("epoques=" + "x".repeat(50) + "|b").epoques[0].length, 30);
  assert.equal(I.invBuildQuery({ insee: "59350", epoques: [] }), "insee=59350");
  // Fiche : la période ADEME « 1989-2000 » donne deux époques à Lille ; la fourchette d'Investir s'y limite comme celle de la fiche.
  const ep = E.encListe("avant 1946|1946-1970|1971-1990|après 1990");
  const possibles = E.encEpoquesPossibles(E.encConstructionDpe({ periode_construction: "1989-2000" }), ep);
  const lien = I.invHash({ insee: "59350", type: "A", surf: 40, epoque: "", epoques: possibles });
  assert.deepEqual(I.invParseQuery(lien.split("?")[1]).epoques, ["1971-1990", "après 1990"]);
  // encRenderFiche transmet ces époques au lien « Simuler l'investissement » tant qu'aucune époque n'est choisie.
  const src = fs.readFileSync(path.join(__dirname, "..", "js", "encadrement.js"), "utf8");
  assert.match(src, /epoques: p\.epoque \? \[\] : possibles/);
  assert.match(fs.readFileSync(path.join(__dirname, "..", "js", "investir.js"), "utf8"), /epoquesPossibles: S\.epoques \|\| \[\]/);
});
