# Lot « Comparateur de communes » (et étude IRIS)

Retour utilisateur : « relier le prix moyen au m² par type de logement par différents quartiers/villes, voir les évolutions de prix et affaires sympas ».

## A. Comparateur multi-communes (livré)

Vue `#/communes`, rattachée à l'onglet **Commune** (lien « Comparer plusieurs communes » en tête de l'onglet, et « Comparer avec d'autres communes » sous les résultats d'une commune). `#/comparer` reste le comparateur de biens (Favoris).

- **Fichiers** : `js/comparateur-communes.js` (préfixe `ccm`), `css/comparateur-communes.css`, `tests/comparateur-communes.test.js`. Ajouts minimes : une route dans `js/router.js`, une section `#ccmView`, un script et une feuille de style dans `index.html`, deux liens et l'exposition du cache de fichiers (`window.comFetchCommune`) dans `js/commune.js`.
- **Sélection** : communes une à une (autocomplétion geo.api, nom ou code postal) et/ou toutes les communes d'un EPCI (`/epcis?nom=…`, `/epcis/{code}/communes`, ex. Métropole Européenne de Lille `200093201`, 95 communes). Paris, Lyon et Marseille sont remplacés par leurs arrondissements (fichiers DVF par arrondissement), y compris dans un EPCI (Métropole de Lyon, Métropole du Grand Paris). Au plus 250 communes et 3 EPCI.
- **État dans l'URL** : `#/communes?epci=200093201&insee=35238,33063&type=A&tri=evo1&sens=desc&detail=59350&fiables=1` (paramètres par défaut omis : `type` = les deux, tri par médiane décroissante). Retour (Précédent) depuis l'onglet Commune : la vue est conservée sans rechargement ; l'onglet Commune rouvre le comparateur quitté (`Router.lastHash.commune`). Un code PLM dans l'URL (`insee=75056`) est éclaté en arrondissements.
- **Tableau** (une ligne par commune et par type) : commune (lien vers l'onglet Commune), type, médiane €/m² des 24 derniers mois, fourchette 25–75 %, médiane actualisée (indice INSEE-Notaires), ventes, évolution 1 an et 3 ans, écart à la médiane des communes comparées, fiabilité. Tri par toutes les colonnes (boutons dans les `th`, `aria-sort`, annonce du tri, focus et défilement conservés aux rendus) ; dans les tris par évolution et par écart, les valeurs indicatives (peu de ventes) passent après les valeurs fiables ; lignes grisées (italique, fond teinté, contraste ≥ 4,5:1) sous 30 ventes, case « Masquer les lignes de moins de 30 ventes ». En cartes sous 700 px avec barre de tri visible.
- **Évolutions** : calculées côté navigateur à partir des séries `trimestres` déjà présentes dans les agrégats (pas de changement du pipeline ni du format). Moyenne des médianes trimestrielles pondérée par le nombre de ventes sur les 4 derniers trimestres de la période, comparée aux 4 trimestres finissant 1 an (ou 3 ans) plus tôt ; trimestres de moins de 5 ventes ignorés ; `null` si une des deux fenêtres a moins de 5 ventes ; marquée « indicative » (astérisque) sous 30 ventes ou 3 trimestres publiés par fenêtre. C'est une approximation de la médiane annuelle (non disponible dans les agrégats) ; un effet de composition peut peser.
- **« Affaires »** : colonne « Écart à la médiane » (médiane des médianes du même type, sur les communes d'au moins 30 ventes si au moins deux) ; avec le tri, elle fait ressortir les communes nettement sous le niveau du groupe. La méthode rappelle qu'un prix bas n'est pas forcément une bonne affaire.
- **Chargement** : file limitée (`ccmFile`, 4 fichiers en parallèle, arrêt quand on quitte la vue, reprise au retour), cache partagé avec l'onglet Commune ; listes d'EPCI et noms de communes en cache IndexedDB (`cacheFetchJson`, 30 jours, délai maximal 20 s) ; noms des communes sans fichier cherchés après la file principale, 2 requêtes à la fois. Progression visible, annonce finale (`role=status`). Erreurs : lignes « Erreur de chargement » et message persistant (`role=alert`, annoncé une fois) avec « Réessayer » (communes en échec seulement) ; liste d'EPCI indisponible : « Réessayer » sur la puce ; `file://` : message dédié.
- **Export CSV** (Excel FR via `expBuildCsv` / `downloadCsv` de js/export.js) des lignes affichées, dans l'ordre du tri.
- **Infra-communal** : bloc « Détail infra-communal » (commune et type au choix, `detail=` dans l'URL) : sections cadastrales et rues triables, lien vers la carte des sections de l'onglet Commune. Arrondissements PLM comparables directement.
- **Formulaires** : messages d'erreur des champs via `formErreurChamp` (js/formulaires.js) — texte saisi sans proposition choisie.
- **Carte** : non faite (facultative) ; la carte par section reste dans l'onglet Commune.

### Essais

- `node --test tests/*.test.js` : voir le compte rendu du lot (tests ajoutés : URL, PLM/EPCI, union des communes, fenêtres et évolutions, fiabilité, lignes, écarts, filtre, tri, détail infra-communal, CSV, file de chargement, rendu HTML).
- Navigateur (serveur local, fichiers de données copiés du site publié) : MEL (95 communes, 190 lignes, tri clavier, détail Lille, export CSV) ; Rennes + Bordeaux + Annecy (+ Metz sans données) ; erreur réseau simulée puis « Réessayer » ; 390 px sans défilement horizontal ; aller-retour vers l'onglet Commune. Console sans erreur (hors favicon absent du serveur local).

## B. Niveau quartier : IRIS — étudié, non implémenté dans ce lot

### Décision

Pas d'agrégats IRIS dans le pipeline pour ce lot. Le comparateur s'appuie sur l'existant (sections cadastrales, rues, arrondissements PLM). Raisons :

1. **Nouvelle source réseau obligatoire dans le build** : la règle du pipeline est qu'une source dégradée met le département en échec (aucune publication partielle silencieuse). Ajouter le WFS de la Géoplateforme rend chaque reconstruction mensuelle dépendante d'un service de plus, sans pouvoir l'éprouver ici (le workflow de données ne doit pas être lancé depuis ce lot).
2. **Changement de format** : `iris` dans chaque fichier implique `FORMAT_VERSION` 3, donc reconstruction complète forcée au contrôle mensuel (`verifier-maj.js`) et refus des exécutions partielles (`garde.js --partiel`) jusqu'à la reconstruction — acceptable, mais à faire dans un lot dédié, testé de bout en bout.
3. **Qualité** : la position DVF est le centroïde de la parcelle (geo-dvf) ; près des limites d'IRIS ou pour les grandes parcelles de copropriété, l'affectation est approximative. Il faut mesurer le taux d'affectation et de ventes sans coordonnées avant de publier.

### Faisabilité mesurée (1er décembre 2026)

| Élément | Mesure / source |
|---|---|
| Coordonnées des ventes | déjà lues : `longitude`, `latitude` font partie de `DVF_COLS` (geo-dvf, Etalab) |
| Contours IRIS | IGN « Contours… IRIS » (Licence Ouverte 2.0), servis par le WFS Géoplateforme `STATISTICALUNITS.IRIS:contours_iris`, GeoJSON WGS84, CORS `*` |
| Volume | Nord (59) : 1 345 IRIS, 3,3 Mo de GeoJSON, 0,4 s ; Lille : 110 IRIS, 111 Ko. France ≈ 49 000 IRIS → ≈ 100–120 Mo pour tout le pays, ≈ 1–5 Mo par département |
| Attributs | `code_iris`, `nom_iris` (ex. « Lille Centre 1 »), `code_insee`, `type_iris` (H habitat, A activité, D divers, Z commune non découpée) |
| Pertinence | seules les communes d'environ 5 000 habitants et plus sont découpées (types H/A/D) ; ailleurs IRIS = commune (Z) → rien à publier en plus |
| Calcul | point dans polygone sans dépendance (rayons + boîte englobante, index par commune : ≤ ~100 IRIS par commune hors grandes villes) ; ≈ 3–4 millions de ventes retenues → quelques minutes de CPU au total, réparties sur les 6 groupes de la matrice |
| Taille publiée | ≈ 16 000 IRIS découpés × 2 types × ~60 octets ≈ 1,5–2 Mo de plus sur l'ensemble des fichiers (≈ +5 Ko pour Lille) |
| Secret statistique | DVF public ; garder le seuil de 5 ventes (médiane non publiée en dessous), comme pour les sections |

### Plan chiffré (lot dédié, ≈ 3 à 4 jours)

1. **Pipeline (1,5 j)** — `build.js` : `reseau.contoursIris(dep)` (WFS paginé `count=5000`, `CQL_FILTER=code_insee LIKE '<dep>%'`, reprises comme les autres sources ; échec → département en échec). `agregats.js` : `indexIris(features)` (boîtes englobantes par commune), `irisDe(lon, lat, insee)` (point dans polygone, multipolygones et trous), agrégation `iris: [{ c, nom, A:{n, med, p25, p75}, M:{…} }]` pour les communes découpées (≥ 2 IRIS), médianes sous 5 ventes à `null`. Compteurs dans le journal : ventes sans coordonnées, hors IRIS.
2. **Format (0,5 j)** — `FORMAT_VERSION = 3`, FORMAT.md (champ `iris`, millésime des contours dans `meta.json`, ex. `irisMillesime`). Le site doit lire v2 et v3 (pas d'IRIS en v2). Aucun changement de `verifier-maj.js` / `garde.js` : la hausse de version déclenche déjà la reconstruction complète et bloque les partiels.
3. **Tests (0,5 j)** — point dans polygone (bord, trou, multipolygone, antiméridien non concerné), affectation, agrégats, absence d'IRIS, source WFS simulée en échec → département en échec ; `decider` v2 → v3.
4. **Interface (1 j)** — onglet Commune : tableau des IRIS (nom, ventes, médiane) et carte (contours chargés à la demande depuis le WFS, CORS ouvert) ; comparateur : niveau « IRIS » dans le détail infra-communal (noms d'IRIS bien plus parlants que les codes de section).
5. **Mise en service** — fusion, puis lancement **manuel** du workflow « Données DVF par commune » sans départements (reconstruction complète, ≈ durée actuelle + 10–20 min), contrôle du taux d'affectation, puis « Publier le site ».

Risques : changement annuel du découpage IRIS (codes qui changent : noter le millésime) ; disponibilité du WFS (repli possible : archive nationale IGN 7z en Lambert-93, mais il faudrait un convertisseur de projection et un lecteur de shapefile, à éviter sans dépendance).

## Workflow de données

Aucune modification du pipeline ni du format dans ce lot : **pas besoin de relancer** le workflow « Données DVF par commune » après fusion.
