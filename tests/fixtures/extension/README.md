# Fixtures de l'extension (lot 8)

Pages d'annonces **réduites et anonymisées**, utilisées par `tests/extension.test.js` (adaptateurs Leboncoin et SeLoger) et par
l'essai de l'extension dans Chromium (`scripts/extension/essai-navigateur.js`, pages servies par interception, sans requête vers les
portails).

| Fichier | Origine | Contenu |
|---|---|---|
| `lbc-annonce.html` | Leboncoin, juin 2026 | `__NEXT_DATA__` réduit à `props.pageProps.ad` (champs lus par l'adaptateur), critères `data-qa-id` et prix affichés pour le repli DOM |
| `lbc-annonce-neuf.html` | idem | même annonce sans étiquettes DPE (programme neuf, comme la page capturée) |
| `sl-annonce-ancien.html` | SeLoger, juin 2026 (URL `/annonces/achat/…/<id>.htm`) | état `__UFRN_LIFECYCLE_SERVERREQUEST__` réduit, JSON-LD `RealEstateListing` |
| `sl-annonce-nouveau.html` | SeLoger, octobre 2026 (URL `/annonce/achat/…/<REF>`) | état `__UFRN_LIFECYCLE_SERVERREQUEST__` réduit, étiquettes DPE et GES avec valeurs |
| `lbc-annonce-lille.html` | **synthétique** (structure de `lbc-annonce.html`) | annonce fictive à Lille (commune encadrée), position précise (`location.type` « street ») au centre de Lille (zone 1 de l'arrêté) : section « Investir » |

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
