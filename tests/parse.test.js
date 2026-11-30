const test = require("node:test");
const assert = require("node:assert/strict");
const { parseAnnonce } = require("../js/parse.js");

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
