const test = require("node:test");
const assert = require("node:assert/strict");
const { parseAnnonce, parsePrixDetail } = require("../js/parse.js");

const has = (text, expected) => {
  const { values, found } = parseAnnonce(text);
  for (const [k, v] of Object.entries(expected)) assert.equal(values[k], v, `${k} dans ${JSON.stringify(values)}`);
  assert.deepEqual(found.sort(), Object.keys(values).sort());
  return values;
};

test("vide / invalide : jamais d'exception", () => {
  assert.deepEqual(parseAnnonce(""), { values: {}, found: [] });
  assert.deepEqual(parseAnnonce("   \n "), { values: {}, found: [] });
  assert.deepEqual(parseAnnonce(null), { values: {}, found: [] });
  assert.deepEqual(parseAnnonce(undefined), { values: {}, found: [] });
  assert.doesNotThrow(() => parseAnnonce(12345));
  assert.deepEqual(parseAnnonce("Bel espace lumineux, proche commerces.").found, []);
});

test("SeLoger : libellés complets", () => {
  has(`Appartement à vendre Lyon 3e (69003)
Surface habitable 64,5 m²
T3 / 3 pièces
Consommation énergétique 245 kWh/m²/an
Émissions de GES 52 kg CO2/m²/an
Classe énergie : E  GES : D`, {
    type: "appartement", loc: "69003", surf: "64.5", conso: "245", ges: "52", etiq: "E", etiqGes: "D",
  });
});

test("DPE : E (245) et GES : F", () => {
  const v = has("DPE : E (245) - GES : F (62)", { etiq: "E", conso: "245", etiqGes: "F", ges: "62" });
  assert.equal(v.surf, undefined);
});

test("kWhEP/m².an avec espaces insécables", () => {
  has("Consommation : 245 kWhEP/m².an\nÉmissions : 52 kg éqCO2/m².an", { conso: "245", ges: "52" });
});

test("coût annuel avec séparateur de milliers", () => {
  has("Montant estimé des dépenses annuelles d'énergie pour un usage standard : entre 1 230 € et 1 710 € par an",
    { coutMin: "1230", coutMax: "1710" });
  has("Dépenses énergie : entre 980 € et 1 350 € par an (prix 2021)", { coutMin: "980", coutMax: "1350" });
});

test("piège : prix de vente et fourchette de prix ne sont pas le coût énergie", () => {
  const v = has("Maison à vendre 450 000 € - 120 m² - fourchette entre 430 000 € et 470 000 €", { surf: "120", type: "maison" });
  assert.equal(v.coutMin, undefined);
});

test("piège : terrain avant surface habitable", () => {
  has("Maison 5 pièces, terrain de 850 m², surface habitable 112 m². Prix 389 000 €", { surf: "112", type: "maison" });
  has("Villa avec jardin 600 m² et maison de 95 m2 (31000)", { surf: "95", type: "maison", loc: "31000" });
  has("Maison 1 200 m² de terrain, 130 m2 habitables", { surf: "130" });
});

test("piège : prix au m² et charges", () => {
  const v = has("Studio 22 m2, prix 3 900 €/m², charges 85 €/mois, taxe foncière 640 €", { surf: "22", type: "appartement" });
  assert.equal(v.coutMin, undefined);
});

test("piège : code postal vs prix et référence", () => {
  const v = parseAnnonce("Réf 12345 - Appartement 45 m2 - 250000 € - Nantes 44000").values;
  assert.equal(v.loc, "44000");
  assert.equal(v.surf, "45");
});

test("plusieurs codes postaux, dédoublonnés", () => {
  assert.equal(parseAnnonce("Paris (75011) ou (75012), encore (75011)").values.loc, "75011, 75012");
});

test("année de construction : jamais renvoyée comme filtre", () => {
  for (const t of ["Immeuble construit en 1975, 3 pièces", "Année de construction : 1932", "reconstruit en 2019", "extension construite en 2015"]) {
    const v = parseAnnonce(t).values;
    assert.equal(v.anMin, undefined, t);
    assert.equal(v.anMax, undefined, t);
  }
});

test("code postal suivi d'un nom de ville commençant par m", () => {
  for (const [t, cp] of [["Marseille 13001 Marseille", "13001"], ["Maison 97600 Mayotte", "97600"], ["13006 Montpellier", "13006"], ["Appartement 75011 Métro Oberkampf", "75011"]]) {
    assert.equal(parseAnnonce(t).values.loc, cp, t);
  }
  assert.equal(parseAnnonce("terrain 13001 m2").values.loc, undefined);
});

test("références et prix ne sont pas des codes postaux", () => {
  assert.equal(parseAnnonce("Réf. : 75011 - Appartement lumineux, Bordeaux 33000").values.loc, "33000");
  assert.equal(parseAnnonce("Prix : 89000 FAI").values.loc, undefined);
});

test("coût annuel : charges et taxe foncière rejetées", () => {
  assert.equal(parseAnnonce("charges annuelles 1200 à 1500 € par an").values.coutMin, undefined);
  assert.equal(parseAnnonce("Taxe foncière annuelle : 900 € - 1 100 €/an").values.coutMin, undefined);
  has("Dépenses énergie 900 - 1 100 €/an", { coutMin: "900", coutMax: "1100" });
});

test("énergie finale écartée au profit de la primaire", () => {
  has("Consommation énergie finale 143 kWhEF/m²/an - primaire 330 kWhEP/m²/an", { conso: "330" });
  assert.equal(parseAnnonce("énergie finale 143 kWh/m²/an").values.conso, undefined);
});

test("fourchette de consommation ou d'émissions (échelle du DPE recopiée) : pas une valeur exacte", () => {
  const v = s => { const x = parseAnnonce(s).values; return [x.conso, x.ges]; };
  // Fourchettes seules : aucune valeur (la classe donne la plage)
  for (const s of ["DPE : D (consommation entre 181 et 250 kWh/m²/an), GES : C", "Classe énergie D : 181 à 250 kWh/m².an",
    "consommation de 181 kWh/m² à 250 kWh/m², classe D", "Classe D 181-250 kWh/m²/an", "Classe D : 181 – 250 kWhEP/m².an",
    "GES : E entre 51 et 70 kgéqCO2/m²/an", "Émissions de 51 kg CO2/m² à 70 kg CO2/m²", "Classe énergie D (181) à 250 kWh/m²/an",
    "DPE : D (181)-250 kWh/m²/an", "GES : E (51) à 70 kg CO2/m²/an", "Consommation : entre 181 kWh/m²/an à 250 kWh/m²/an",
    "DPE classe F 331-420 kWh/m²/an", "Conso : 181 à 250 kWh/m²/an", "Conso. 181 à 250 kWh/m²/an",
    "Consommation annuelle de 181 à 250 kWh/m²/an", "Consommation d'énergie primaire de 181 à 250 kWh/m²/an",
    "Étiquette D, de 181 à 250 kWh/m²/an", "Bien de classe D, soit 181 à 250 kWh/m²/an", "de 181 à 250 kWh/m²/an",
    "181 à 250 kWh/m²/an", "181 - 250 kWh/m²/an", "Émissions annuelles 51 à 70 kg CO2/m²/an", "DPE : D (181) à 250",
    // « travaux », « après » plus loin : la fourchette reste une fourchette
    "Consommation 181 à 250 kWh/m²/an, aucuns travaux à prévoir", "DPE : D (181 à 250 kWh/m²/an), sans travaux",
    "Classe D : 181 à 250 kWh/m²/an. Travaux récents", "GES 51 à 70 kg CO2/m²/an après rénovation",
    "Conso 181 à 250 kWh/m²/an après isolation des combles"])
    assert.deepEqual(v(s), [undefined, undefined], s);
  assert.deepEqual(parseAnnonce("DPE : D (consommation entre 181 et 250 kWh/m²/an), GES : C").values.etiq, "D");
  // Valeur exacte
  assert.deepEqual(v("230 kWh/m²/an"), ["230", undefined]);
  // Fourchette et valeur exacte ailleurs : la valeur exacte
  assert.deepEqual(v("Classe énergie D : 181 à 250 kWh/m².an. Consommation : 212 kWh/m²/an. GES entre 51 et 70 kgéqCO2/m²/an, soit 62 kg CO2/m²/an"), ["212", "62"]);
  assert.deepEqual(v("Consommation 212 kWh/m²/an (classe D : entre 181 et 250 kWh/m²/an)"), ["212", undefined]);
  // Faux positifs : nombres qui ne sont pas la borne basse d'une fourchette
  for (const [s, c] of [["Appartement entre 3 et 4 pièces, DPE 230 kWh/m²/an", "230"], ["Maison 2 à 3 pièces - 230 kWh/m²/an", "230"],
    ["T3 - 230 kWh/m²/an", "230"], ["Appartement 3 - 230 kWh/m²/an", "230"], ["Surface 85 m² - 230 kWh/m²/an", "230"],
    ["150 kWh/m² - 300 m² de terrain", "150"], ["DPE 330 kWh/m²/an - 250 kWh/m²/an en énergie finale", "330"], ["Réf 1234 - 230 kWh/m²/an", "230"],
    ["Lot 40 - 120 kWh/m²/an", "120"], ["Surface 120 - 230 kWh/m²/an", "230"], ["Étage : 100 - 230 kWh/m²/an", "230"],
    // énergie finale puis primaire : pas une fourchette, la primaire est lue
    ["100 kWhEF/m²/an - 230 kWhEP/m²/an", "230"], ["Conso : 100 kWh EF/m².an - 230 kWh EP/m².an", "230"],
    // nombre nu sans contexte de DPE, ou séparé par une fin de ligne (puce de liste)
    ["Charges : 120\n- 230 kWh/m²/an", "230"], ["Nombre de lots : 80\n- 230 kWh/m²/an", "230"],
    ["Honoraires 5 %\nDPE : 75\n- 230 kWh/m²/an", "230"], ["Paris 75 - 230 kWh/m²/an", "230"], ["Chambéry 73 - 230 kWh/m²/an", "230"],
    ["Agence 75 - 230 kWh/m²/an", "230"], ["Studio 25 m2, 60 - 230 kWh/m²/an", "230"], ["Appartement de 60 - 230 kWh/m²/an", "230"],
    ["Tél 06 12 34 56 78 - 230 kWh/m²/an", "230"], ["Charges 100 - 230 kWh", undefined], ["Charges 100 - 230 kWh/m²/an", "230"],
    ["Bilan : 150 - 230 kWh/m²/an", "230"], ["Appartement 3 pièces 65 m² - 75 - 230 kWh/m²/an", "230"],
    // valeur entre parenthèses après l'étiquette (repli), suivie d'un nombre d'une autre unité ou sans unité : gardée
    ["DPE : D (150) - 200 m² de terrain", "150"], ["DPE : D (230) - 300 m²", "230"], ["DPE : D [230] - 250", "230"],
    ["Classe énergie D (230 kWh/m²/an) à 250 kWh", "230"],
    // deux états du logement : pas une fourchette
    ["DPE 180 kWh/m²/an à 250 kWh/m²/an après travaux", "180"],
    // valeur entre parenthèses de l'étiquette suivie d'un nombre d'une autre unité, ou d'énergie finale : gardée
    ["DPE : D (230) - 330 k€", "230"], ["DPE : E (250) - 330 chambres", "250"], ["DPE : D (230) - 330 min", "230"],
    ["DPE : D (230) - 330 kWhEF", "230"], ["Réf 1 - 70 kWh/m²/an", "70"], ["N° 1 - 70 kWh/m²/an", "70"]])
    assert.equal(parseAnnonce(s).values.conso, c, s);
  assert.equal(parseAnnonce("GES : E (55) - 60 m²").values.ges, "55");
  assert.equal(parseAnnonce("GES : C (11) - 30 min").values.ges, "11");
  assert.deepEqual(v("DPE 230 kWh/m²/an - 45 kg CO2/m²/an"), ["230", "45"]);
  // « X/Y » n'est pas une fourchette
  assert.equal(parseAnnonce("DPE : 180/250 kWh/m²/an").values.conso, "250");
  // Valeur entre parenthèses après l'étiquette (repli) : une borne de fourchette n'est pas une valeur
  assert.deepEqual(parseAnnonce("DPE : D (181 à 250 kWh)").values.conso, undefined);
  assert.deepEqual(parseAnnonce("DPE : D (181-250) - GES : E (51 - 70)").values, { etiq: "D", etiqGes: "E" });
  has("DPE : E (245) - GES : F (62)", { etiq: "E", conso: "245", etiqGes: "F", ges: "62" });
  // Une fourchette va d'un seuil de classe au suivant (échelle 2021 ou antérieure) : deux valeurs exactes ne sont pas une fourchette
  for (const [s, c] of [["230 kWh/m²/an - 240 kWh/m²/an", "230"], ["DPE 150 kWh/m²/an - 190 kWh", "150"],
    ["consommation de 230 kWh/m²/an à 250 kWh/m²/an selon l'ancien DPE", "230"], ["Consommation 230,5 à 250 kWh/m²/an", "250"]])
    assert.equal(parseAnnonce(s).values.conso, c, s);
  assert.equal(parseAnnonce("GES 40 kg CO2/m²/an - 45 kg CO2/m²/an").values.ges, "40");
  assert.equal(parseAnnonce("Consommation 151 à 230 kWh/m²/an (ancien DPE)").values.conso, undefined); // échelle antérieure
  assert.equal(parseAnnonce("GES : B 6 à 11 kg CO2/m²/an").values.ges, undefined);
  // Limites acceptées (priorité : ne perdre aucune valeur exacte) : fourchettes approximatives ou exotiques non reconnues
  // (bornes hors seuils, « X et Y » sans « entre », borne avec unité dans la parenthèse puis Y sans unité)
  assert.equal(parseAnnonce("Consommation 100 à 450 kWh/m²/an").values.conso, "450");
  assert.equal(parseAnnonce("Consommation 181 et 250 kWh/m²/an").values.conso, "250");
  assert.equal(parseAnnonce("DPE : D (181 kWh/m²/an - 250)").values.conso, "181");
});

test("surface de pièce n'est pas la surface du logement", () => {
  has("terrasse de 15 m² et séjour de 30 m², surface 68 m²", { surf: "68" });
  assert.equal(parseAnnonce("Maison 3 chambres de 12 m²").values.surf, undefined);
  assert.equal(parseAnnonce("Séjour 30 m², cuisine 10 m²").values.surf, undefined);
  has("Maison 3 chambres 92 m²", { surf: "92" });
});

test("numéro de DPE ADEME", () => {
  has("N° DPE : 2169e0622408l - diagnostic du 12/03/2023", { numero: "2169E0622408L" });
  assert.equal(parseAnnonce("2169E0622408").values.numero, undefined);
});

test("Leboncoin : texte compact avec retours à la ligne", () => {
  has(`Maison T4 - 92 m²
Classe énergie
D
245 kWh/m²/an
Indice GES
E
31 kg CO2/m²/an
Dijon (21000)`, { type: "maison", surf: "92", conso: "245", ges: "31", loc: "21000" });
});

test("Bien'ici : appartement avec décimales à virgule", () => {
  has("Appartement 3 pièces 71,25 m² - DPE C - GES B - consommation 128,5 kWh/m²/an - 7 Rue X, 33000 Bordeaux",
    { type: "appartement", surf: "71.25", etiq: "C", etiqGes: "B", conso: "128.5", loc: "33000" });
});

test("le premier mot-clé gagne : maison vs appartement", () => {
  assert.equal(parseAnnonce("Appartement dans maison de ville, 40 m²").values.type, "appartement");
  assert.equal(parseAnnonce("Maison avec dépendance (ancien appartement)").values.type, "maison");
});

test("DPE en cours / vierge : pas de fausse étiquette", () => {
  const v = parseAnnonce("DPE en cours de réalisation. GES : non communiqué. Surface 50 m²").values;
  assert.equal(v.etiq, undefined);
  assert.equal(v.etiqGes, undefined);
  assert.equal(v.surf, "50");
});

test("outre-mer : code postal 97x", () => {
  assert.equal(parseAnnonce("Villa Saint-Denis (97400)").values.loc, "97400");
});

// ---- Prix de vente ----
const prixDe = t => { const v = parseAnnonce(t).values.prix; return v == null ? null : Number(v); };

test("prix : formats courants", () => {
  for (const [t, p] of [
    ["Appartement 3 pièces 245 000 €", 245000],
    ["Maison 245000€ à saisir", 245000],
    ["Prix : 1 250 000 €", 1250000],
    ["Prix 1 250 000 euros", 1250000],
    ["245.000 € - appartement lumineux", 245000],
    ["Prix 245 k€ FAI", 245000],
    ["Superbe T3, 245K€", 245000],
    ["Villa d'architecte 1,25 M€", 1250000],
    ["Propriété - 1,2 million d'euros", 1200000],
    ["Prix : 89000 FAI", 89000],
    ["Prix de vente 245 000", 245000],
    ["Appartement 75 m² Lyon 69003 au prix de 320 000 €", 320000],
    ["Bien vendu 245 000 €", 245000],
    ["Prix : 245 000 € (honoraires inclus)", 245000],
    ["245 000 € HAI", 245000],
  ]) assert.equal(prixDe(t), p, t);
});

test("prix : espaces insécables et fines du copier-coller", () => {
  assert.equal(prixDe("Prix : 1 250 000 €"), 1250000);
  assert.equal(prixDe("245 000 €"), 245000);
});

test("prix : FAI préféré au net vendeur, net vendeur à défaut", () => {
  assert.equal(prixDe("Prix de vente : 262 500 € honoraires inclus, dont 5 % TTC à la charge de l'acquéreur (prix hors honoraires : 250 000 €)"), 262500);
  assert.equal(prixDe("Prix net vendeur 250 000 €, prix FAI 262 500 €"), 262500);
  assert.equal(prixDe("Prix hors honoraires : 250 000 €"), 250000);
  assert.equal(prixDe("Prix : 245 000€ dont honoraires 10 000 €"), 245000);
});

test("prix : le prix introduit par « prix » l'emporte sur un montant cité avant", () => {
  assert.equal(prixDe("Baisse de 15 000 €. Prix : 230 000 €"), 230000);
  assert.equal(prixDe("Travaux à prévoir : 30 000 €. Prix 180 000 €"), 180000);
  assert.equal(prixDe("Rentabilité 5 %, revenus locatifs 12 000 € par an, prix 200 000 €"), 200000);
});

test("prix : dépendances, baisse et contexte ne font pas rejeter le prix", () => {
  assert.equal(prixDe("Appartement avec cave et parking, 245 000 €"), 245000);
  assert.equal(prixDe("Appartement 245 000 €. Parking en sus 15 000 €"), 245000);
  assert.equal(prixDe("Baisse de prix ! 245 000 €"), 245000);
  assert.equal(prixDe("Maison à vendre 450 000 € - 120 m² - fourchette entre 430 000 € et 470 000 €"), 450000);
  assert.equal(prixDe("Réf 12345 - Appartement 45 m2 - 250000 € - Nantes 44000"), 250000);
});

test("prix : faux positifs écartés (loyers, charges, taxe, prix au m², honoraires seuls, énergie)", () => {
  for (const t of [
    "Loyer 850 €/mois charges comprises",
    "Appartement à louer 850 € CC",
    "Loyer : 1 250 € par mois",
    "Taxe foncière : 1 200 €",
    "Taxe foncière 15 000 €", // valeur aberrante mais contexte explicite
    "Charges de copropriété : 1 800 € par an",
    "Charges annuelles 24 000 €",
    "Prix au m² : 3 900 €",
    "Prix au m² 12 500 €",
    "12 500 €/m²",
    "Studio 22 m2, prix 3 900 €/m², charges 85 €/mois, taxe foncière 640 €",
    "Honoraires : 12 000 € à la charge de l'acquéreur",
    "Dépenses énergie entre 1 230 € et 1 710 € par an",
    "Montant estimé des dépenses annuelles d'énergie : entre 11 230 € et 15 710 € par an",
    "Dépôt de garantie 17 000 €",
    "Appartement 5 000 €", // trop faible pour un logement
    "Prix 245 m2",
    "Code postal 75011, 3 pièces",
    "Budget travaux 45 000 €",
  ]) assert.equal(prixDe(t), null, t);
});

test("prix : viager, nue-propriété, enchères et location : aucun prix lu", () => {
  for (const t of [
    "Viager occupé, bouquet 50 000 €, rente 800 €/mois",
    "Vente en nue-propriété 180 000 €",
    "Mise à prix : 80 000 € (vente aux enchères)",
    "Location appartement T3, 950 € hors charges, dépôt de garantie 950 €",
  ]) assert.equal(prixDe(t), null, t);
});

test("prix : montant accessoire cité avant le prix (revue)", () => {
  for (const t of [
    "Rénovation complète en 2021 pour 45 000 €. Appartement 245 000 €",
    "Travaux réalisés pour 30 000 €. Appartement 245 000 €",
    "Mobilier inclus (valeur 12 000 €). Maison 245 000 €",
    "Possibilité d'acquérir le garage pour 20 000 €. Appartement 245 000 €",
    "Éligible PTZ jusqu'à 80 000 €. Maison 245 000 €",
    "Terrain 500 m² 80 000 €. Maison 245 000 €",
  ]) assert.equal(prixDe(t), 245000, t);
});

test("prix : devises en majuscules", () => {
  assert.equal(prixDe("245 000 Euros"), 245000);
  assert.equal(prixDe("PRIX 199 000 EUR"), 199000);
  assert.equal(prixDe("1,2 Million d'euros"), 1200000);
});

test("prix : n'altère pas les autres champs (code postal, surface)", () => {
  has("Appartement 3 pièces 64 m² - Lyon (69003) - Prix : 245 000 € FAI - DPE D", { prix: "245000", surf: "64", loc: "69003", etiq: "D", type: "appartement" });
  assert.equal(parseAnnonce("Prix : 89000 FAI").values.loc, undefined);
});

// ---- Batteries de la revue adversariale (lot 6) ----
test("prix : batterie de la revue (61 annonces)", () => {
  for (const [t, p] of [
    ["Appartement T3 65 m² - 1 250 000 €", 1250000],
    ["Maison 5 pièces 120 m²\n250 000 € FAI dont 10 000 € d'honoraires", 250000],
    ["Prix : 199 000 € (soit 3 500 €/m²)", 199000],
    ["Appartement à louer, loyer 850 €/mois charges comprises", null],
    ["Maison 90 m² 245 000 €. Taxe foncière 1 200 €", 245000],
    ["Viager occupé, bouquet 50 000 €, rente 800 €/mois", null],
    ["Prix 320 000 € honoraires inclus (300 000 € hors honoraires)", 320000],
    ["320 000 € net vendeur, soit 336 000 € FAI", 336000],
    ["Bel appartement 3 pièces 68 m². 285 000 €", 285000],
    ["Appartement 2 pièces 45m2 189000€", 189000],
    ["Studio 22 m² 98.000 €", 98000],
    ["Prix : 1,25 M€", 1250000],
    ["Prix 245 k€", 245000],
    ["Maison 4 pièces 95 m² terrain 600 m² 349 900 € Honoraires à la charge du vendeur", 349900],
    ["Appartement 3 pièces, 70 m², charges de copropriété 1 800 €/an, 275 000 €", 275000],
    ["Prix de vente : 410 000 euros", 410000],
    ["410 000 euros", 410000],
    ["Prix en baisse ! Ancien prix 300 000 €, nouveau prix 279 000 €", 279000],
    ["Appartement 72 m² au prix de 312 000 € dont 12 000 € d'honoraires à la charge de l'acquéreur soit 300 000 € hors honoraires", 312000],
    ["Maison 110 m² - Prix 380 000 € - travaux à prévoir 50 000 €", 380000],
    ["Appartement 60 m² 230 000 € + parking 15 000 € en sus", 230000],
    ["Copropriété de 40 lots. Charges annuelles : 2 400 €. Prix : 215 000 €", 215000],
    ["Bien soumis au statut de la copropriété. 450 000 € FAI. Montant estimé des dépenses annuelles d'énergie : entre 1 230 € et 1 700 €", 450000],
    ["Prix 285000 FAI", 285000],
    ["Prix: 285000", 285000],
    ["285 000€ - Appartement 3 pièces", 285000],
    ["Appartement vendu loué, loyer actuel 750 € HC, prix 160 000 €", 160000],
    ["Investissement locatif : rentabilité 6 %, 120 000 €", 120000],
    ["Maison 130 m² à vendre 520 000 € honoraires charge vendeur", 520000],
    ["Location-vente possible, 180 000 €", 180000],
    ["PRIX 245 000 € FAI", 245000],
    ["Appartement 3 pièces 65 m² Lyon 3e 1 250 000€", 1250000],
    ["Prix 245 000 € (dont honoraires 5% TTC à la charge de l'acquéreur, soit 233 333 € hors honoraires)", 245000],
    ["Les honoraires sont de 10 000 €. Prix : 250 000 €", 250000],
    ["Appartement 3 p 70 m² en nue-propriété 150 000 €", null],
    ["Vente aux enchères, mise à prix 80 000 €", null],
    ["Maison avec garage et jardin 315 000 €", 315000],
    ["Appartement 65 m², 3e étage, 245.000€", 245000],
    ["Appartement 65 m² 245.000,00 €", 245000],
    ["Appartement 65 m² prix 245000 euros FAI", 245000],
    ["DPE : D (180 kWh/m²/an). Prix : 210 000 €. Estimation des coûts annuels d'énergie : 1 100 €", 210000],
    ["Superbe T4 de 85 m² pour 299 000 € seulement", 299000],
    ["Budget travaux 30 000 €. Maison 100 m² 200 000 €", 200000],
    ["Maison 100 m² 200 000 €. Prévoir 30 000 € de travaux", 200000],
    ["Appartement 2 pièces 40 m² - 1 250 € par mois", null],
    ["Studio 18 m², 650 € CC", null],
    ["Prix au m² du quartier : 4 500 €. Ce T2 de 45 m² est proposé à 199 000 €", 199000],
    ["Appartement de 70 m². Valeur estimée 280 000 €. Prix demandé 265 000 €", 265000],
    ["Appartement 3 pièces. Prix 189 000 € (frais d'agence inclus). Taxe foncière : 900 €. Charges : 120 € / mois", 189000],
    ["Maison - 6 pièces - 150 m² - 1 250 000 € - Réf 12345", 1250000],
    ["Appartement 50 m², 2 pièces, 3ème étage, 75012 Paris, 520 000 €", 520000],
    ["Maison 2 000 000 € terrain 5 000 m²", 2000000],
    ["Appartement 50 m² 520K€", 520000],
    ["Appartement 50 m² 520 000 EUR", 520000],
    ["Appartement, coût du crédit 1 000 €/mois, prix 200 000 €", 200000],
    ["Prix : 245 000 € soit 3 769 € le m²", 245000],
    ["Appartement 65 m² vendu 245 000 €, dont 5 000 € de mobilier", 245000],
    ["Appartement 65 m², prix 260 000 € hors frais de notaire (frais de notaire estimés 20 000 €)", 260000],
    ["Appartement T3 - 65 m2 - Prix : 260 000 € - Frais de notaire réduits", 260000],
    ["Appartement 65 m². Possibilité d'acquérir un parking pour 20 000 €. 260 000 €", 260000],
    ["Appartement 65 m². 260 000 €. Possibilité d'acquérir le parking pour 20 000 € supplémentaires", 260000],
  ]) assert.equal(prixDe(t), p, t);
});

test("prix : location citée dans une annonce de vente, lots, dépendances, meublé (revue)", () => {
  for (const [t, p] of [
    ["Appartement 65 m² 245 000 €. Idéal investissement, location saisonnière autorisée.", 245000],
    ["Appartement 65 m² 245 000 €. Actuellement en location (loyer 800 €).", 245000],
    ["Maison 100 m² 300 000 €. Garage à louer à proximité.", 300000],
    ["Appartement 65 m² 245 000 €. Ancienne location étudiante.", 245000],
    ["Prix hors honoraires : 300 000 €. Honoraires : 15 000 € TTC à la charge de l'acquéreur. Prix honoraires inclus : 315 000 €", 315000],
    ["Prix : 245 000 € au lieu de 260 000 €", 245000],
    ["Lot 1 : 150 000 €. Lot 2 : 180 000 €", null],
    ["Appartement + parking 260 000 € (appartement seul 245 000 €)", 260000],
    ["Revenu locatif 12 000 €/an, prix 180 000 €", 180000],
    ["Appartement vendu meublé 210 000 €", 210000],
    ["Appartement 3 pièces, 65 m². Prix : 245 000 € dont 3 000 € de mobilier", 245000],
    ["Appartement 65 m² en bon état, 1er étage, 245 000 € - Copropriété de 20 lots - Charges annuelles 1 200 €", 245000],
    ["Maison 120 m²\nPrix\n349 000 €", 349000],
    ["Prix\n349 000 €\nHonoraires inclus", 349000],
    ["349 000 €\n339 000 € hors honoraires", 349000],
    ["Appartement 65 m² 245 000 € (5 000 € de baisse)", 245000],
    ["En baisse de 20 000 € ! Appartement 65 m² 245 000 €", 245000],
    ["Appartement 65 m² 245 000 € ; travaux de copropriété votés 15 000 €", 245000],
    ["Appartement 65 m²  Prix  245 000 €", 245000],
    ["Appartement 65 m² Prix 245 000 € Mensualités dès 1 100 €/mois", 245000],
    ["Appartement 3 pièces 1 250 000 € | 19 231 €/m²", 1250000],
    ["Appartement 65 m² 1 250 000 €. Frais de notaire 95 000 €.", 1250000],
    ["Appartement 65 m², 4ème étage avec ascenseur, cave, 2 parkings. 245 000 €", 245000],
    ["Appartement 65 m². Prix du parking en sus : 15 000 €. Prix : 245 000 €", 245000],
    ["Appartement 65 m² 245000 €.", 245000],
    ["Maison 245 000 € - 5 pièces", 245000],
    ["Maison 5 pièces 245000", null],
    ["Appartement à vendre 245 000 € (bouquet garni de commodités)", 245000],
    ["Location appartement T3 meublé, 1 200 € charges comprises, dépôt de garantie 2 400 €", null],
    ["À louer : maison 5 pièces, loyer 1 800 € par mois", null],
  ]) assert.equal(prixDe(t), p, t);
});

test("prix : batterie de la contre-revue (prix et net vendeur)", () => {
  for (const [t, p, net] of [
    ["Prix : 245 000 € (honoraires 5 % TTC à la charge de l'acquéreur inclus), soit 233 333 € hors honoraires", 245000, 233333],
    ["Maison d'exception 1 200 000 € dont mobilier 20 000 €", 1200000],
    ["Loyer actuel 650 € — vendu loué 120 000 €", 120000],
    ["99 000 € frais d'agence inclus", 99000],
    ["Prix en baisse : 260 000 € → 245 000 €", 245000],
    ["À VENDRE / À LOUER\nAppartement 3 pièces 65 m²\n245 000 €", 245000],
    ["À LOUER / À VENDRE - Appartement 65 m² 850 € CC", null],
    ["Appartement 65 m² 245 000 € (honoraires à la charge du vendeur)", 245000, null],
    ["Prix : 312 000 € honoraires inclus, soit 300 000 € net vendeur + 12 000 € d'honoraires (4 % TTC)", 312000, 300000],
    ["Appartement 2 pièces. Prix 189 000 € FAI. Prix net vendeur 180 000 €. Parking possible en sus 12 000 €.", 189000, 180000],
    ["Appartement 65 m² 245 000 € ; place de parking en option : 15 000 €", 245000],
    ["Location-vente possible. Maison 120 m² 300 000 €", 300000],
    ["Investisseurs : appartement loué 700 €/mois, rentabilité 4,5 %, prix 185 000 €", 185000],
    ["Prix : 245 000 € (au lieu de 260 000 €)", 245000],
    ["Appartement 65 m² à 3 769 €/m² soit 245 000 €", 245000],
    ["Appartement 65 m², 245 000 € honoraires inclus de 5 % TTC à la charge de l'acquéreur (prix hors honoraires : 233 333 €)", 245000, 233333],
    ["Appartement 65 m² vendu meublé. Prix : 245 000 € ; mobilier valorisé 8 000 €", 245000],
    ["Maison 4 pièces : 349 000 € avec garage. Garage seul 25 000 €", 349000],
    ["Studio étudiant à louer meublé 550 €/mois. Possibilité de vente.", null],
  ]) {
    const v = parseAnnonce(t).values;
    assert.equal(v.prix == null ? null : Number(v.prix), p, t);
    if (net !== undefined) assert.equal(v.prixNet == null ? null : Number(v.prixNet), net, t + " (net)");
  }
});

test("prix : coupures de membre de phrase (tiret cadratin, parenthèse, « soit »)", () => {
  for (const t of ["Loyer actuel 650 € — vendu loué 120 000 €", "Taxe foncière 900 € — Prix 245 000 €", "Charges 150 €/mois — 245 000 €",
    "(3 769 €/m²) 245 000 €", "à 3 769 €/m² soit 245 000 €"]) assert.ok(prixDe(t) >= 120000, t);
  assert.equal(prixDe("Taxe foncière 900 € — Prix 245 000 €"), 245000);
});

test("prix : net vendeur lu en plus du prix FAI (comparaison aux prix DVF)", () => {
  const v = parseAnnonce("320 000 € net vendeur, soit 336 000 € FAI").values;
  assert.equal(v.prix, "336000"); assert.equal(v.prixNet, "320000");
  assert.equal(parseAnnonce("Prix 320 000 € honoraires inclus (300 000 € hors honoraires)").values.prixNet, "300000");
  assert.equal(parseAnnonce("Prix hors honoraires : 300 000 €. Prix honoraires inclus : 315 000 €").values.prixNet, "300000");
  assert.equal(parseAnnonce("Prix : 245 000 € FAI").values.prixNet, undefined);
  assert.equal(parseAnnonce("Prix hors honoraires : 250 000 €").values.prixNet, undefined); // seul prix connu : c'est le prix
  assert.deepEqual(parsePrixDetail(""), { prix: null, net: null });
});
