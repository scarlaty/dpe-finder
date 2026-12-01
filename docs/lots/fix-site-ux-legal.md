# Lot fix/site-ux-legal — site : mentions, confidentialité, UX mobile, accessibilité, sécurité

Branche `fix/site-ux-legal` (depuis `main`). Recommandations du 01/12/2026 traitées : I10, I11, A1, A2, A4, A6, A7, A9, A10, A11,
glossaire de A5 et lien « Comparer les communes » dans le menu (idée « haute valeur, faible effort »).

## Ce qui change

| # | Changement | Fichiers |
|---|---|---|
| I10 | Page `mentions.html` : éditeur (projet personnel, compte GitHub `scarlaty`, contact par les tickets GitHub), hébergeur GitHub, Inc. (adresse relevée le 01/12/2026 dans la déclaration de confidentialité de GitHub), licence du code (« © 2026 scarlaty, tous droits réservés », décision du propriétaire), licences des données et bibliothèques, confidentialité du site (aucun cookie ni traceur, stockage local détaillé, tableau des services appelés par le navigateur et des données envoyées). Liens depuis le pied de page, `confidentialite.html` (haut, renvoi « API publiques », contact) et `glossaire.html`. | `mentions.html`, `index.html`, `confidentialite.html` |
| I11 | Lien direct `#/bien/…` en une colonne (≤ 900 px) : fiche avant la carte, formulaire replié derrière « Modifier la recherche », défilement en haut de la fiche, focus sur son titre. Onglets de la fiche : dégradé + flèches ‹ › quand il en reste à gauche / à droite, l'onglet focalisé au clavier est ramené dans la zone visible. | `js/router.js`, `js/detail.js`, `css/a11y.css`, `index.html` |
| A1 | Comparateur : « Lille INSEE 59350 » (abréviation expliquée) au lieu de « Lille 59350 ». | `js/comparateur-communes.js` |
| A2 | Prospection : suggestions de communes (combobox de la recherche DPE) ; un nom saisi sans passer par la liste est remplacé par ses codes postaux à la validation (`proResoudreLoc`), message sous le champ si la commune est introuvable ou le service muet. | `js/prospection.js`, `js/search.js` (option `status` de `srchCombo`) |
| A4 | Plus de « Renseignez au moins une localisation… » à l'arrivée (seulement après validation) ; « Recherche élargie (tolérances élargies : …). 7 DPE trouvés. » ; colonne « DPE / GES » avec libellés pour les lecteurs d'écran ; « TRI Lille » (plus « TRI TRI Lille ») ; complément d'adresse nettoyé (références de dossier, noms de clients et saisies vides écartés) et détaillé dans la fiche (logement, résidence, bâtiment, étage) ; `<title>` par vue (« adresse — Fiche DPE — DPE Finder », « Lille — Commune — … », « Comparer les communes — … ») ; onglet « Comparer les communes » dans le menu ; alerte non bloquante quand la classe GES saisie ne correspond pas à la valeur en kg (seuils de `RULES_GES_SEUILS`, variante altitude, ±0,5 kg d'arrondi, petites surfaces tolérées). | `js/search.js`, `js/rules.js`, `js/risques.js`, `js/detail.js`, `js/prospection.js`, `js/router.js`, `js/commune.js`, `index.html` |
| A5 | Glossaire (partiel) : page `glossaire.html` (médiane, fourchette 25–75 %, médiane actualisée, nombre effectif, valeur verte, R² ajusté, IRIS, DVF) ; boutons « ? » accessibles (bouton natif, `aria-expanded`, Échap) dans Commune (chiffres clés, valeur verte, IRIS) et dans l'en-tête du comparateur ; lien vers le glossaire dans l'onglet Marché. Le « mode simple par défaut » et la réduction des fourchettes restent à faire. | `js/glossaire.js`, `glossaire.html`, `js/commune.js`, `js/comparateur-communes.js`, `index.html` |
| A6 | Périodes lues dans les données, en dates exactes : pied de page `meta.json` (« ventes du 01/01/2021 au 31/12/2025 ») et en-têtes Commune (période du fichier de la commune, ex. « du 02/01/2021 au 31/12/2025 »), avec la précision que l'onglet Marché interroge l'API DVF en direct (période propre, ex. « du 02/07/2021 au 30/06/2026 », déjà affichée par `js/market.js`). Les deux sources ne coïncident pas : on ne force pas une période commune, on la rend explicite. | `js/router.js`, `js/commune.js` |
| A7 | Lien d'évitement (« Aller au contenu », géré en JS car le hash sert au routeur) ; flèches de tri en contenu généré avec texte de remplacement vide, `aria-hidden` sur celles des rues (Commune) ; contrastes : `--muted` #5b6476 et `--accent` #1a5fcc (≥ 5:1 y compris sur les lignes sélectionnées et « meilleure correspondance », contre 4,22 et 3,93:1) ; cases à cocher 18 px (24 px au toucher) ; champs en 16 px sur mobile (pas de zoom iOS) ; `favicon.svg` sur les 5 pages. | `css/app.css`, `css/a11y.css`, `js/commune.js`, `favicon.svg`, pages HTML |
| A9 | SRI SHA-384 + `crossorigin="anonymous"` sur Leaflet (CSS et JS) et proj4 (empreintes calculées sur les fichiers téléchargés, recoupées avec les SHA-512 publiées par l'API cdnjs ; Pannellum avait déjà les siennes). CSP en `<meta>` sur `index.html` (voir ci-dessous) et CSP sans script sur les pages statiques. | `index.html`, `mentions.html`, `glossaire.html`, `confidentialite.html` |
| A10 | Photos Panoramax : auteur(s) et licence de chaque photo lus dans l'API (`providers[]` de rôle producer, sinon `geovisio:producer` ; `license`, lien `rel=license`), affichés sous chaque vignette et dans la visionneuse avec lien vers la licence. Fonds de carte : « Powered by Esri | Source: Esri, Vantor, Earthstar Geographics, and the GIS User Community » (champ `copyrightText` du service relu le 01/12/2026), « © les contributeurs d'OpenStreetMap » avec lien, « © IGN – Géoplateforme, Licence Ouverte 2.0 » ; attribution conservée à l'impression. | `js/attribution.js`, `js/detail.js`, `js/core.js`, `js/commune.js`, `css/app.css` |
| A11 | Prospection : mention d'information et d'opposition (identité, objet, origine des données, droit d'opposition et moyen simple de l'exercer, liste des oppositions, pas de rapprochement avec DVF ou des annonces) et renvoi à la fiche CNIL « prospection commerciale par courrier postal », à la place de « Vous pouvez distribuer des courriers dans les boîtes aux lettres ». | `js/prospection.js`, `css/a11y.css` |

## CSP d'index.html

`default-src 'self'; script-src 'self' https://cdnjs.cloudflare.com; style-src 'self' 'unsafe-inline' https://cdnjs.cloudflare.com;
img-src 'self' data: blob: https:; font-src 'self' data:; connect-src 'self' <API> <Panoramax>; worker-src 'self' blob:;
object-src 'none'; base-uri 'self'; form-action 'self'`

- `connect-src` : data.ademe.fr, geo.api.gouv.fr, data.geopf.fr, apicarto.ign.fr, app.dvf.etalab.gouv.fr, cadastre.data.gouv.fr,
  bdm.insee.fr, api.insee.fr, www.data.gouv.fr, tabular-api.data.gouv.fr, loyerconforme.com, georisques.gouv.fr, api.panoramax.xyz,
  panoramax.openstreetmap.fr, panoramax.ign.fr, *.panoramax.xyz, *.s3.gra.perf.cloud.ovh.net. Recensement : constantes d'URL des
  modules + requêtes observées en essai réel (fiche Lille, fiche Paris avec photo 360°, Commune, comparateur, Prospection, Estimer).
  `tests/site-ux-legal.test.js` échoue si un module ajoute une URL de base `https://…` absente de `connect-src`.
- **Limites connues** :
  - `style-src 'unsafe-inline'` : nombreux attributs `style="…"` générés (barres, légendes, Leaflet, Pannellum) ; à retirer seulement après une refonte.
  - `img-src https:` : tuiles et photos Panoramax servies par des instances fédérées aux hôtes variables.
  - Visionneuse 360° (Pannellum charge l'image par XHR) : seuls les stockages Panoramax listés sont autorisés ; une photo 360° servie
    par une autre instance afficherait « Vue 360° indisponible » (les photos à plat, en `img-src`, restent visibles). Essai réel OK
    pour les stockages IGN/OVH (Paris, Lille).
  - `frame-ancestors` et `report-uri` ne sont pas pris en compte dans une balise `<meta>` (GitHub Pages ne permet pas d'en-têtes) : pas
    de protection contre l'inclusion en iframe.
  - En `file://`, `'self'` couvre les fichiers locaux sous Chromium (essai OK : Leaflet, proj4, tuiles, aucune violation) ; seule la
    lecture de `data/` échoue, comme avant (CORS de `file://`).
- Tout nouveau service appelé par le navigateur doit être ajouté à la CSP **et** au tableau de `mentions.html`.

## Décisions

- Licence du code : « tous droits réservés » (décision du propriétaire, 01/12/2026). Aucun fichier `LICENSE` créé ici (le propriétaire le crée dans une autre branche).
- Éditeur : aucun nom ni e-mail inventé ; seul le compte GitHub `scarlaty` et les tickets GitHub sont cités. Le site se présente comme
  publié à titre non professionnel ; **à faire valider** : la LCEN permet à un éditeur non professionnel de ne publier que l'identité
  de l'hébergeur à condition d'avoir communiqué ses coordonnées à celui-ci — vérifier que c'est le cas (compte GitHub) et, sinon,
  ajouter nom et adresse de l'éditeur.
- Attribution Esri : texte du champ `copyrightText` + « Powered by Esri » (usage courant d'esri-leaflet) ; les pages de conditions
  d'Esri (rendues en JavaScript) n'ont pas pu être lues automatiquement : **à vérifier** à la main sur
  https://www.arcgis.com/home/item.html?id=10df2279f9684e4a9f6a7f08febac2a9.
- Complément d'adresse : le champ bâtiment n'est affiché que s'il contient un mot d'adresse (bâtiment, escalier, entrée, tour,
  résidence…) ; en pratique il contient surtout des n° de dossier et des noms de clients (donnée personnelle à ne pas afficher).
- Menu : « Comparer les communes » devient un onglet à part entière (`#/communes`) ; l'onglet Commune ne rouvre plus le comparateur.
- Contraste : les couleurs `--muted` et `--accent` changent partout (boutons, liens) ; les marqueurs de carte gardent #1f6feb.

## Texte à reporter dans README.md (non modifié par ce lot)

Dans le tableau des sources, remplacer la ligne Panoramax et compléter Esri :

```
| [Panoramax](https://panoramax.fr/) | Photos de rue | Licence propre à chaque photo (souvent Licence Ouverte 2.0 ou CC BY-SA 4.0) : auteur et licence affichés avec chaque photo |
| Esri World Imagery | Fond satellite | Conditions d'utilisation d'Esri ; crédit « Powered by Esri | Source: Esri, Vantor, Earthstar Geographics, and the GIS User Community » |
```

Et ajouter (section licence / mentions) :

```
## Licence et mentions

Code source © 2026 scarlaty, tous droits réservés : consultable sur GitHub, aucune licence de réutilisation accordée. Les données
affichées restent sous leurs licences propres (Licence Ouverte 2.0, ODbL, licences Panoramax, conditions Esri…), listées dans
[mentions.html](https://scarlaty.github.io/dpe-finder/mentions.html) avec l'hébergeur, l'éditeur et la confidentialité du site (aucun
cookie, stockage local, services appelés par le navigateur). Glossaire des indicateurs :
[glossaire.html](https://scarlaty.github.io/dpe-finder/glossaire.html).
```

Et dans « Sécurité » (ou équivalent) : « index.html : SRI sur les fichiers cdnjs et CSP en `<meta>` ; tout nouveau service appelé par
le navigateur doit être ajouté à la CSP et au tableau de mentions.html (contrôlé par tests/site-ux-legal.test.js). »

Pour ROADMAP / recommandations : I10 ✅ (page) · licence ✅ (« tous droits réservés », fichier LICENSE par le propriétaire) ;
I11, A1, A2, A4, A6, A7, A9, A10 ✅ ; A11 ✅ mention · ⏸ validation juridique ; A5 glossaire ✅ (mode simple ⬜).

## Revue indépendante (agent distinct, lecture seule)

Aucun BLOQUANT ; SRI et CSP vérifiées (empreintes recalculées, appels recensés, essais http et file://). Corrigé après revue :

- MAJEUR — « les DPE ne contiennent pas de nom » était faux (les compléments d'adresse libres contiennent parfois des noms de clients) :
  texte RGPD de Prospection et `mentions.html` corrigés (pas de champ nominatif, mais saisies libres parfois nominatives, écartées
  seulement en partie).
- Glossaire « médiane actualisée » : repli Province / France précisé.
- Titre de page conservant l'adresse au changement d'onglet de fiche.
- `complementParts` : bâtiments « B », « A2 » gardés, « 3/4 » gardé, dédoublonnage par mots entiers.
- Info-bulles « ? » en position fixe bornée à l'écran (plus rognées en 390 px ni dans le tableau défilant).
- Repli « Vue 360° indisponible » sur erreur Pannellum (ex. stockage Panoramax hors CSP).
- Périodes en dates exactes aussi dans l'indicateur « Prix médian sur la période » et le détail du comparateur.
- Prospection : homonymes signalés (la plus peuplée est retenue) et rappel que les codes postaux peuvent couvrir plusieurs communes.
- Texte RGPD : conservation « hors liste d'opposition ».

Contre-vérification : MAJEUR résolu, aucune régression. Corrigé ensuite (MINEUR / NIT de la contre-vérification) :
- valeurs nominatives ou de dossier écartées dans tous les champs de complément (civilités, SCI/SAS/SARL…, préfixes de dossier,
  mentions de cabinet de diagnostic), et saisies vides (« Sans objet », « Etage : », « Bat. N/A », « Bâtiment » seul, « 0022 ») ;
- info-bulle qui suit son bouton au défilement (fermée seulement s'il sort de l'écran) ;
- reformulation de la phrase de `mentions.html`.
Le filtrage reste heuristique : un nom sans civilité ni forme sociale accompagné d'un mot d'adresse peut encore passer.

Non corrigé (assumé) :
- Exports CSV : le complément exporté est la valeur nettoyée (choix volontaire : ne pas exporter de noms de clients).
- Doublon `comPeriodeDates` (commune.js) / `periodeTexte` (router.js) : modules indépendants testés sous Node séparément.
- Couleurs #1f6feb / #667085 codées en dur dans quelques graphiques et bordures (contraste suffisant sur blanc).
- Test SRI : vérifie la présence et le format, pas l'exactitude (pas de réseau dans les tests) ; empreintes vérifiées à la main.
- Prospection : pas de liste de choix en cas d'homonymes à la validation (la liste de suggestions le permet avant).

## Tests

- `tests/site-ux-legal.test.js` (13 tests) : `wideningNote`, `gesClasseIncoherente`, `complementParts`, `pxAttribution`/`pxCredit`,
  glossaire (ancres, bouton), « INSEE » du comparateur, `proResoudreLoc`, TRI, périodes (`comPeriodeDates`, `periodeTexte`,
  `piedDateMaj`), titres et menu (router.js chargé dans un `vm` avec bouchons), pages statiques (liens internes et ancres des 5 pages,
  favicon, mentions), SRI, scripts, CSP (chaque URL de base des modules dans `connect-src`, aucun script inline).
- `node --test tests/*.test.js` : tout vert.
- Essai réel (serveur local, Chromium via playwright-core) : voir le compte rendu du lot.
