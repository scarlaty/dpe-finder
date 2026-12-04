# Fixtures de l'extension (lot 8)

Pages d'annonces **réduites et anonymisées** (ou synthétiques), utilisées par `tests/extension.test.js` (adaptateurs Leboncoin et
SeLoger), `tests/extension-portails-dvf.test.js` (PAP, vente DVF) et par
les essais de l'extension dans Chromium et Firefox (`scripts/extension/essai-navigateur.js`, `essai-firefox.js`, pages servies par interception, sans requête vers les
portails).

| Fichier | Origine | Contenu |
|---|---|---|
| `lbc-annonce.html` | Leboncoin, juin 2026 | `__NEXT_DATA__` réduit à `props.pageProps.ad` (champs lus par l'adaptateur), critères `data-qa-id` et prix affichés pour le repli DOM |
| `lbc-annonce-neuf.html` | idem | même annonce sans étiquettes DPE (programme neuf, comme la page capturée) |
| `sl-annonce-ancien.html` | SeLoger, juin 2026 (URL `/annonces/achat/…/<id>.htm`) | état `__UFRN_LIFECYCLE_SERVERREQUEST__` réduit, JSON-LD `RealEstateListing` |
| `sl-annonce-nouveau.html` | SeLoger, octobre 2026 (URL `/annonce/achat/…/<REF>`) | état `__UFRN_LIFECYCLE_SERVERREQUEST__` réduit, étiquettes DPE et GES avec valeurs |
| `lbc-recherche.html` | **synthétique** (lot badges des listes) | page de résultats Leboncoin : `__NEXT_DATA__` → `props.pageProps.searchData.ads` (7 annonces fictives), cartes `data-qa-id="aditem_container"` (dont deux absentes des données, une carte ambiguë à deux annonces, une location, une ville piégée) |
| `sl-recherche.html` | **synthétique** (idem) | page de résultats SeLoger : `window["__UFRN_FETCHER__"]=JSON.parse("…")` → `data["classified-serp-init-data"].pageProps.classifiedsData`, cartes `data-testid="serp-core-classified-card-testid"` (dont une carte aux identifiants contradictoires, une absente des données, une location) |
| `lbc-annonce-lille.html` | **synthétique** (structure de `lbc-annonce.html`) | annonce fictive à Lille (commune encadrée), position précise (`location.type` « street ») au centre de Lille (zone 1 de l'arrêté) : section « Investir » |

Les fixtures de pages de résultats sont générées une fois puis figées (pas de script de génération dans le dépôt).

**Pages de résultats (synthétiques)** : aucune page réelle capturée. Les structures reproduites sont celles documentées par des
parseurs open source récents, sans reprise de leurs fichiers :
- Leboncoin, données de la liste (`searchData.ads`, repli `initialProps.searchData.ads`, champs `list_id`, `price`, `attributes`,
  `location`) : [BonPlan](https://github.com/CharlesBinard/BonPlan) (`packages/scraper/src/parsing/parser.ts`, MIT, août 2026) et
  [lbc-radar](https://github.com/hoshiyosan/lbc-radar) (`internal/lbc/client.go`, juillet 2026) ;
- Leboncoin, cartes (`data-qa-id="aditem_container"`, lien `/ad/<catégorie>/<id>`, phrases « Prix: … € » et « Située à … » pour lecteur
  d'écran, `aria-label` « Maison, 5 pièces, 128 mètres carrés. ») : captures de [lbc-prix-m2](https://github.com/mpek29/lbc-prix-m2)
  (`src/site/leboncoin/__fixtures__`, MIT, © 2026 Florian P., octobre 2026), concordantes avec celles de
  [denicheur-breizh](https://github.com/pablitxn/denicheur-breizh) (juillet 2026, sans licence : structure seulement) ;
- SeLoger (`__UFRN_FETCHER__`, `classified-serp-data` / `classified-serp-init-data`, `classifiedsData` indexé par id, `rawData`,
  `location.address`, `metadata.legacyId` ; cartes `serp-core-classified-card-testid`, `card-mfe-covering-link-testid`, `cardmfe-price`,
  `keyfacts`, `address`) : [scrapfly-scrapers](https://github.com/scrapfly/scrapfly-scrapers) (`seloger-scraper/seloger.py`, licence non
  déclarée : structure seulement) et [appart-scrapper](https://github.com/dRAOUF1/appart-scrapper) (`scraper/seloger.py`, septembre
  2026, sans licence : structure seulement). Format moins sûr que celui de Leboncoin.

| `pap-annonce.html` | **synthétique** (structure relevée sur une page publique PAP le 1er décembre 2026, aucune donnée reprise) | JSON-LD `Product` (sku `vente-400000001`, prix, surface, pièces, type, adresse avec rue fictive), étiquettes actives `.energy-indice` / `.ges-indice`, `.item-date`, plan `#carte_mappy[data-thunderforest]`, bloc fictif « annonces similaires » (autre DPE, ne doit jamais être lu) |
| `pap-annonce-incoherente.html` | **synthétique** (structure de `pap-annonce.html`) | annonce fictive à Lille (59000), 47 m², « Classe énergie D, GES E » sans valeurs chiffrées (cas réel du 03/12/2026 : énergie meilleure que GES, incohérent depuis juillet 2021) : DPE probables recherchés en E, incohérence signalée ; infobulles des deux échelles (voir ci-dessous) |

**Infobulles PAP des classes** (`pap-annonce.html`, `pap-annonce-incoherente.html`) : `<span class="tooltip" title="Logement avec une
consommation annuelle d'énergie comprise entre 181 et 250 kWh/m²/an.">` dans `.energy-indice .item-title` (idem `.ges-indice`,
« … émission de gaz à effet de serre comprise entre 51 et 70 kgéqCO2/m²/an. »). Structure et textes vérifiés le 3 décembre 2026 sur
une page publique PAP (Lille, classes D et E) : ce sont les seuls « kWh » et « CO2 » de la page (rien dans le JSON-LD `Product`, dont
les `additionalProperty` sont Surface, Nombre de pièces et Type de bien), et leurs bornes sont celles de la classe affichée (seuils
2021). Seule la phrase type (identique pour toute annonce de la même classe) est reprise ; aucun autre contenu de la page relevée.
Les tests (`tests/extension-dpe.test.js`) vérifient qu'elles ne sont pas lues.

| `ademe-dpe.json` | **synthétique** (format de réponse de l'API data-fair de l'ADEME, `dpe03existant/lines`) | 4 DPE fictifs à Vouvray (37210) pour l'annonce `lbc-annonce.html` : correspondance exacte (avec un complément nominatif à nettoyer), voisine, consommation incompatible (écartée), DPE d'avant le recalcul 2026 (valeur d'origine ≈ 181,8 kWh/m²/an) ; réponse simulée de l'essai Chromium (DPE probables) |

`pap-annonce.html` est entièrement écrite pour les tests (id, prix, surface, rue, coordonnées, description et dates fictifs) : elle
reproduit seulement la forme des éléments lus par `extension/content/adapters/pap.js`.

Les ventes DVF des tests de l'écart annonce / vente (`tests/extension-portails-dvf.test.js`) sont des lignes synthétiques au format de
l'API `app.dvf.etalab.gouv.fr/api/mutations3`.

**Anonymisation** : identifiants d'annonce remplacés (Leboncoin 3000000001, 3000000002 ; SeLoger 270000001, 26TESTANCN01,
26TESTNOUV02), clés UUID des certificats remplacées, descriptions, titres Leboncoin, référence
d'agence et nom de l'annonceur remplacés par des textes fictifs ; photos, contacts, téléphones, adresses d'agence, identifiants
client et suivi publicitaire retirés ; géométrie du quartier SeLoger remplacée par un carré approximatif, coordonnées Leboncoin arrondies au centre de la commune.
`lbc-annonce.html` contient aussi un bloc fictif « annonces similaires » (avec un autre DPE) qui ne doit jamais être lu. Les étiquettes DPE / GES de
`lbc-annonce.html` (D, 182 kWh ; B, 9 kg) sont **fictives** (l'annonce capturée, un programme neuf, n'en avait pas). Prix,
surfaces, communes et dates sont ceux des pages capturées.

**Attribution** : les pages d'origine proviennent des fixtures du projet [pepite](https://github.com/jonathan-pyt/pepite)
(`packages/core/src/extraction`), publié sous licence MIT :

```
MIT License

Copyright (c) 2026 Jonathan Payet

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

Les pages complètes (environ 700 Ko chacune) ne sont pas reprises dans ce dépôt.
