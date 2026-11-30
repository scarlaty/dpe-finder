// Fixtures : valeurs réelles du jeu ADEME dpe03existant (relevées le 30/11/2026), sauf mention « synthétique ».
const test = require("node:test");
const assert = require("node:assert/strict");
const T = require("../js/technique.js");

// Appartement réel : réseau de chaleur, isolation murs/menuiseries insuffisante (déperditions en W/K).
const REEL = { methode_application_dpe: "dpe appartement individuel", type_installation_chauffage: "collectif", type_energie_principale_chauffage: "Réseau de Chauffage urbain",
  type_generateur_chauffage_principal: "Réseau de chaleur isolé", type_installation_ecs: "collectif", type_energie_principale_ecs: "Réseau de Chauffage urbain",
  type_generateur_chauffage_principal_ecs: "Réseau de chaleur isolé", qualite_isolation_murs: "insuffisante", qualite_isolation_menuiseries: "insuffisante",
  qualite_isolation_plancher_bas: "très bonne", qualite_isolation_plancher_haut_comble_perdu: "très bonne",
  deperditions_murs: 8.8, deperditions_baies_vitrees: 9.7, deperditions_ponts_thermiques: 2.1, deperditions_renouvellement_air: 4.6,
  deperditions_planchers_hauts: 0, deperditions_planchers_bas: 0, deperditions_portes: 0 };

test("techTxt : vide et « Non affecté » masqués", () => {
  assert.equal(T.techTxt(" Gaz naturel "), "Gaz naturel");
  for (const v of [null, undefined, "", "  ", "Non affecté"]) assert.equal(T.techTxt(v), null);
});

test("techClasseFragile : seuil à moins de 5 %, au-dessus comme en dessous", () => {
  const r = { surface_habitable_logement: 60, conso_5_usages_par_m2_ep: 108, emission_ges_5_usages_par_m2: 3 };
  const f = T.techClasseFragile(r);
  assert.equal(f.length, 1);
  assert.deepEqual([f[0].indicateur, f[0].seuil, f[0].au_dessus, f[0].classe_basse, f[0].classe_haute], ["conso", 110, false, "B", "C"]);
  const g = T.techClasseFragile({ ...r, conso_5_usages_par_m2_ep: 112, emission_ges_5_usages_par_m2: 11.3 });
  assert.deepEqual(g.map(x => [x.indicateur, x.seuil, x.au_dessus]), [["conso", 110, true], ["ges", 11, true]]);   // même rang (C) : les deux comptent
});

test("techClasseFragile : 5 % exclus, surface < 40 m², données absentes, altitude", () => {
  const base = { surface_habitable_logement: 60, conso_5_usages_par_m2_ep: 100, emission_ges_5_usages_par_m2: 3 };
  assert.equal(T.techClasseFragile({ ...base, conso_5_usages_par_m2_ep: 104 }), null);
  assert.notEqual(T.techClasseFragile({ ...base, conso_5_usages_par_m2_ep: 105 }), null);
  assert.equal(T.techClasseFragile({ ...base, surface_habitable_logement: 30, conso_5_usages_par_m2_ep: 109 }), null);
  assert.equal(T.techClasseFragile({}), null);
  assert.equal(T.techClasseFragile({ surface_habitable_logement: 60, conso_5_usages_par_m2_ep: "abc" }), null);
  // Altitude > 800 m : seuil E/F à 390 (et non 330)
  const alt = { ...base, conso_5_usages_par_m2_ep: 385, classe_altitude: "supérieur à 800m" };
  assert.equal(T.techClasseFragile(alt)[0].seuil, 390);
  assert.equal(T.techClasseFragile({ ...alt, classe_altitude: "inférieur à 400m" }), null);
});

test("techClasseFragile : seul l'indicateur déterminant compte (pire rang)", () => {
  // EP 400 = F (rang 5), GES 5,9 = A (rang 0) : le GES, bien que proche de 6, ne détermine pas l'étiquette
  const f = T.techClasseFragile({ surface_habitable_logement: 60, conso_5_usages_par_m2_ep: 400, emission_ges_5_usages_par_m2: 5.9 });
  assert.deepEqual(f.map(x => x.indicateur), ["conso"]);                      // 400 est à 4,8 % du seuil F/G (420)
  assert.equal(T.techClasseFragile({ surface_habitable_logement: 60, conso_5_usages_par_m2_ep: 380, emission_ges_5_usages_par_m2: 5.9 }), null);
  // GES déterminant (D) et conso A proche de 70 : seul le GES compte
  const g = T.techClasseFragile({ surface_habitable_logement: 60, conso_5_usages_par_m2_ep: 69, emission_ges_5_usages_par_m2: 31 });
  assert.deepEqual(g.map(x => x.indicateur), ["ges"]);
});

test("techMethode : valeurs réelles du jeu", () => {
  assert.equal(T.techMethode("dpe appartement généré à partir des données DPE immeuble").immeuble, true);
  assert.equal(T.techMethode("dpe immeuble collectif").immeuble, true);
  assert.equal(T.techMethode("dpe appartement individuel").immeuble, false);
  assert.equal(T.techMethode("dpe maison individuelle").immeuble, false);
  assert.equal(T.techMethode("dpe issu d'une étude thermique réglementaire RT2012 bâtiment : immeuble").immeuble, true);
  assert.equal(T.techMethode("dpe issu d'une étude thermique réglementaire RT2012 bâtiment : appartement").immeuble, false);
  assert.equal(T.techMethode(null), null);
  assert.equal(T.techMethode("  "), null);
});

const AUTRE = (n, d, s, raison = "complement") => ({ numero_dpe: n, date_etablissement_dpe: d, surface_habitable_logement: s, raison });

test("techEcartSurface : DPE antérieur le plus récent, seuils 2 m² et 5 %", () => {
  const cur = { surface_habitable_logement: 52, date_etablissement_dpe: "2025-03-01" };
  const e = T.techEcartSurface(cur, [AUTRE("A", "2021-01-01", 40), AUTRE("B", "2023-06-01", 48), AUTRE("C", "2026-01-01", 30)]);
  assert.deepEqual([e.precedent.numero, e.ecart, e.pct], ["B", 4, 8.3]);   // C est postérieur : ignoré
  assert.equal(T.techEcartSurface(cur, [AUTRE("B", "2023-06-01", 51)]), null);      // 1 m²
  assert.equal(T.techEcartSurface({ ...cur, surface_habitable_logement: 150 }, [AUTRE("B", "2023-06-01", 148)]), null); // 2 m² mais 1,4 %
  assert.equal(T.techEcartSurface(cur, [AUTRE("B", "2023-06-01", 40, "etage+surface")]), null); // rapprochement faible écarté
  assert.equal(T.techEcartSurface({ ...cur, type_batiment: "maison" }, [AUTRE("B", "2023-06-01", 47, "surface-maison")]), null); // maison : jamais d'alerte
  assert.equal(T.techEcartSurface(cur, []), null);
  assert.equal(T.techEcartSurface({}, [AUTRE("B", "2023-06-01", 40)]), null);
  assert.equal(T.techEcartSurface({ ...cur, surface_habitable_logement: 40 }, [AUTRE("B", "2023-06-01", 52)]).ecart, -12);
});

test("techAlertes : formulation factuelle, une alerte par motif, aucune sans motif", () => {
  const r = { surface_habitable_logement: 52, conso_5_usages_par_m2_ep: 109, emission_ges_5_usages_par_m2: 8, date_etablissement_dpe: "2025-03-01" };
  const a = T.techAlertes(r, { methode_application_dpe: "dpe appartement généré à partir des données DPE immeuble" }, [AUTRE("B", "2023-06-01", 45)]);
  assert.deepEqual(a.map(x => x.type), ["fragile", "immeuble", "surface"]);
  assert.match(a[0].texte, /classe énergie \(consommation 109 kWh\/m²\/an\) est déterminée par une valeur juste en dessous du seuil B\/C \(110/);
  assert.match(a[2].texte, /52 m² dans ce DPE, contre 45 m² dans le DPE du .* \(\+7 m², 15,6 %\)/);
  for (const x of a) assert.doesNotMatch(x.texte, /undefined|null|NaN|fraude|mensong/i);
  assert.deepEqual(T.techAlertes({ surface_habitable_logement: 52, conso_5_usages_par_m2_ep: 150 }, REEL, []), []);
  assert.deepEqual(T.techAlertes({}, null, null), []);
});

test("techDeperditions : parts en % triées, postes nuls omis, vide si rien", () => {
  const d = T.techDeperditions(REEL);
  assert.deepEqual(d.map(x => x.cle), ["deperditions_baies_vitrees", "deperditions_murs", "deperditions_renouvellement_air", "deperditions_ponts_thermiques"]);
    assert.equal(d[0].pct, 38.5);
  assert.equal(Math.round(d.reduce((s, x) => s + x.pct * 10, 0)), 1000);   // plus fort reste : somme exacte 100,0
  const e = T.techDeperditions({ deperditions_murs: 1, deperditions_portes: 1, deperditions_planchers_bas: 1 });
  assert.equal(Math.round(e.reduce((s, x) => s + x.pct * 10, 0)), 1000);   // 9,7 / 25,2 = 38,5
  assert.deepEqual(T.techDeperditions({}), []);
  assert.deepEqual(T.techDeperditions({ deperditions_murs: 0, deperditions_portes: null }), []);
});

test("techIsolation et techGroupes : lignes vides masquées", () => {
  const i = T.techIsolation(REEL);
  assert.deepEqual(i.map(x => [x.label, x.niveau]), [["Murs", 0], ["Toiture (combles perdus)", 3], ["Plancher bas", 3], ["Menuiseries", 0]]);
  const g = T.techGroupes({ type_energie_principale_chauffage: "Gaz naturel", type_installation_ecs: "Non affecté", type_ventilation: "VMC Basse pression Hygro B" });
  assert.deepEqual(g.map(x => x.titre), ["Chauffage", "Ventilation"]);
  assert.deepEqual(g[0].lignes, [["Énergie", "Gaz naturel"]]);
  assert.deepEqual(T.techGroupes({}), []);
});

test("techHtml : section vide si rien, jamais « undefined », échappement", () => {
  assert.equal(T.techHtml({}, {}, []), "");
  assert.equal(T.techHtml({}, null, null), "");
  const h = T.techHtml({ surface_habitable_logement: 60 }, REEL, []);
  assert.match(h, /Caractéristiques techniques/);
  assert.match(h, /Réseau de chaleur isolé/);
  assert.match(h, /38,5 %/);
  assert.doesNotMatch(h, /undefined|null|NaN/);
  assert.doesNotMatch(T.techHtml({}, { type_ventilation: "<img src=x>" }, []), /<img/);
});

// ---------- Partie asynchrone (fetch simulé) ----------
const A = require("../js/ademe.js");
const reponse = (results, total = results.length) => ({ ok: true, json: async () => ({ results, total }) });

test("ademeTechnique : cache, purge sur erreur, numéro vide, ademeViderCache", async () => {
  const urls = [];
  let ko = false;
  global.fetch = async url => { urls.push(String(url)); return ko ? { ok: false, status: 503 } : reponse([{ numero_dpe: "N1", type_ventilation: "VMC" }]); };
  A.ademeViderCache();
  const [a, b] = await Promise.all([A.ademeTechnique("N1"), A.ademeTechnique("N1")]);
  assert.equal(urls.length, 1);
  assert.match(urls[0], /numero_dpe_eq=N1/);
  assert.match(urls[0], /select=numero_dpe%2Cmethode_application_dpe/);
  assert.equal(a, b);
  assert.deepEqual(await A.ademeTechnique(""), {});
  assert.deepEqual(await A.ademeTechnique(null), {});
  assert.equal(urls.length, 1);
  A.ademeViderCache();                                   // purge aussi le cache technique
  await A.ademeTechnique("N1");
  assert.equal(urls.length, 2);
  ko = true;
  await assert.rejects(A.ademeTechnique("N2"));          // erreur : non mise en cache
  assert.equal(urls.length, 3);
  ko = false;
  await A.ademeTechnique("N2");
  assert.equal(urls.length, 4);
  A.ademeViderCache();
});

test("renderTechnique : isCurrent faux après l'await = rien écrit ; échec de l'adresse absorbé", async () => {
  const r = { numero_dpe: "N1", identifiant_ban: "X_1", surface_habitable_logement: 60, conso_5_usages_par_m2_ep: 150, emission_ges_5_usages_par_m2: 20 };
  const mode = { adresse: "ok" };
  global.fetch = async url => {
    if (/identifiant_ban_eq/.test(String(url))) return mode.adresse === "ok" ? reponse([{ numero_dpe: "N0", date_etablissement_dpe: "2020-01-01", surface_habitable_logement: 40, complement_adresse_logement: "Lot : 024951 - Porte : 6 - Etage : 2" }]) : { ok: false, status: 500 };
    return reponse([{ numero_dpe: "N1", type_ventilation: "VMC Hygro B", methode_application_dpe: "dpe appartement individuel" }]);
  };
  A.ademeViderCache();
  const el = { innerHTML: "intact" };
  await T.renderTechnique({ r, isCurrent: () => false }, el);
  assert.equal(el.innerHTML, "intact");
  A.ademeViderCache();
  mode.adresse = "ko";
  const el2 = { innerHTML: "" };
  await T.renderTechnique({ r, isCurrent: () => true }, el2);
  assert.match(el2.innerHTML, /VMC Hygro B/);
  assert.doesNotMatch(el2.innerHTML, /tech-surface|undefined/);
  A.ademeViderCache();
});

test("techBase : complète les champs manquants de la ligne par les champs techniques", () => {
  const b = T.techBase({ numero_dpe: "X", surface_habitable_logement: 50 }, { surface_habitable_logement: 99, classe_altitude: "inférieur à 400m", conso_5_usages_par_m2_ep: 120 });
  assert.deepEqual([b.surface_habitable_logement, b.classe_altitude, b.conso_5_usages_par_m2_ep], [50, "inférieur à 400m", 120]);
  assert.deepEqual(T.techBase(null, null), {});
});
