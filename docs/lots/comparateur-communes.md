# Lot « Comparateur de communes » (lot 9) et prix par quartier IRIS (lot 9 bis)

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
- **Infra-communal** : bloc « Détail infra-communal » (commune et type au choix, `detail=` dans l'URL) : quartiers IRIS (depuis le lot 9 bis, format v3), sections cadastrales et rues triables (dans les tris par prix, éléments de moins de 30 ventes après les autres), lien vers la carte des sections de l'onglet Commune. Arrondissements PLM comparables directement.
- **Formulaires** : messages d'erreur des champs via `formErreurChamp` (js/formulaires.js) — texte saisi sans proposition choisie.
- **Carte** : non faite (facultative) ; la carte par section reste dans l'onglet Commune.

### Essais

- `node --test tests/*.test.js` : voir le compte rendu du lot (tests ajoutés : URL, PLM/EPCI, union des communes, fenêtres et évolutions, fiabilité, lignes, écarts, filtre, tri, détail infra-communal, CSV, file de chargement, rendu HTML).
- Navigateur (serveur local, fichiers de données copiés du site publié) : MEL (95 communes, 190 lignes, tri clavier, détail Lille, export CSV) ; Rennes + Bordeaux + Annecy (+ Metz sans données) ; erreur réseau simulée puis « Réessayer » ; 390 px sans défilement horizontal ; aller-retour vers l'onglet Commune. Console sans erreur (hors favicon absent du serveur local).

## B. Niveau quartier : IRIS — fait (lot 9 bis, format v3)

Étudié au lot 9 (décision d'alors : ne pas l'implémenter sans lot dédié, pour la nouvelle source réseau, le changement de format et la qualité d'affectation à mesurer), puis **implémenté au lot 9 bis** sur demande de l'utilisateur (« prix par quartier »). Voir « Réalisation » ci-dessous ; l'étude initiale est conservée pour mémoire.

### Réalisation (lot 9 bis)

- **Pipeline** (`scripts/communes/`) :
  - `build.js` : `reseau.contoursIris(dep)` lit les contours du département sur le WFS de la Géoplateforme (`STATISTICALUNITS.IRIS:contours_iris`, `CQL_FILTER=code_insee LIKE '<dep>%'`, pages de 5 000 triées par `code_iris`, 5 essais avec attente croissante comme l'INSEE). Chaque page (requête et lecture du corps, délai de 90 s par requête) est reprise 3 fois ; après un échec du WFS, les départements suivants de la même exécution échouent aussitôt (sans nouvelles attentes : le groupe reste sous la limite de durée du job) ; `numberMatched` est obligatoire et la pagination avance du nombre de contours reçus jusqu'à ce total (un plafond de page plus bas du serveur ne tronque rien). Réponse 404, illisible, vide, sans total, tronquée ou modifiée pendant la pagination → erreur. Après lecture : aucun IRIS découpé exploitable, ou plus de 1 % (et plus de 2) de contours hors type Z inexploitables (code, géométrie, doublon) → erreur (format IGN modifié) ; une commune dont plus de 20 % des ventes (à partir de 50) tombent hors contours est signalée dans le journal. Les contours sont lus après l'INSEE et avant l'ADEME (un échec ne coûte pas le téléchargement ADEME).
  - `agregats.js` : `indexIris` (communes découpées : au moins 2 IRIS de type ≠ Z ; codes validés, IRIS rattaché à sa commune), `irisDe` (boîte englobante puis `encPip` de js/encadrement.js : trous et multipolygones), `parIris` ; `aggregateCommune` ajoute `iris` et `irisCouverture`. `FORMAT_VERSION` 3.
  - Les agrégats d'un département sont calculés en mémoire, puis **contrôlés avant écriture** : si moins de 80 % des ventes des communes découpées tombent dans un IRIS (à partir de 100 ventes), le département échoue (contours incohérents : axes inversés, autre projection, autre millésime).
- **Seuils de diffusion** : un IRIS n'est publié qu'à partir de 5 ventes retenues (tous types) ; sous 5 ventes d'un type, seul `n` est donné (médiane, quartiles et prix actualisé à `null`), comme pour les types, sections et trimestres. DVF étant public à la parcelle, ce seuil évite surtout de publier des « médianes » d'une ou deux ventes ; il est cohérent avec le reste du format.
- **Contenu par IRIS et par type** : `n`, `med`, `p25`, `p75`, `medNow`, `nNow` (toute la période) et `recent` (`n`, `med`, 24 mois). **Pas de séries trimestrielles par IRIS** : volumes trop faibles (la plupart des trimestres sous 5 ventes) et taille × 20 ; l'évolution reste au niveau commune.
- **Panne IGN : échec du département, pas de mode dégradé.** Un mode dégradé publierait des fichiers v3 sans `iris` indiscernables d'une commune non découpée, et le contrôle mensuel ne reconstruirait plus (même version) : les quartiers manqueraient jusqu'à la prochaine mise à jour DVF. Comme pour l'INSEE, mieux vaut garder l'archive précédente et relancer. `--no-iris` existe pour le développement local seulement : `meta.json` est marqué `sansIris`, la fusion propage la marque et `garde.js` refuse la publication, même forcée.
- **Site** : onglet Commune, bloc « Prix par quartier (IRIS) » (tableau triable au clavier, `aria-sort`, fiabilité, lignes grisées sous 30 ventes et classées après les autres dans les tris par prix, en cartes sous 700 px, phrase de couverture) ; comparateur, détail infra-communal : tableau des quartiers avant les sections et les rues. **Repli v2** : tant que l'archive en ligne est en v2, les deux vues affichent « prix par quartier pas encore disponibles » ; en v3 sans `iris`, « commune non découpée en IRIS ». Aucune géométrie publiée, pas de carte des quartiers (suite possible : contours chargés à la demande depuis le WFS, CORS ouvert).
- **Extension** : `mkExtrait` ne lit que `types` et `valeurVerte` ; un fichier v3 donne exactement le même extrait et le même verdict qu'en v2 (test). `extension/core/marche.js` n'est pas modifié.

### Mesures (exécution locale du 1er décembre 2026, Node 22, `build.js`)

| Département | Contours lus | Communes découpées | IRIS publiés | Ventes affectées | Lecture WFS | Taille (sans → avec IRIS) |
|---|---|---|---|---|---|---|
| 59 Nord | 1 345 | 112 | 785 | 100,0 % (10 hors contours sur 159 264 ventes) | ≈ 1 s | 0,2 Mo de champ `iris` |
| 69 Rhône | 752 | 52 | 501 | 100,0 % (22 hors contours) | < 1 s | 0,1 Mo |
| 75 Paris | 992 | 20 arrondissements | 891 | 100,0 % (0 hors contours) | < 1 s | 0,2 Mo |
| 13 Bouches-du-Rhône | 840 | 67 | 722 | 100,0 % (3 hors contours) | < 1 s | 0,2 Mo |
| 23 Creuse (rural) | 261 | 3 | 9 | 99,9 % (1 hors contours) | < 1 s | ≈ 0 |

- Ensemble 59 + 69 + 75 + 13 (1 068 fichiers, sans valeur verte) : 3,55 Mo → 4,20 Mo (+ 18 %) ; archive `tar.gz` 596 Ko → 751 Ko (+ 26 %). Lille : 17,3 → 41,3 Ko (101 quartiers publiés sur 110) ; Lyon 3e : 9,3 → 15,6 Ko (30 sur 32).
- Temps ajouté par département : lecture WFS ≤ 1 s, affectation et agrégats ≤ 1 s (le point-dans-polygone ne teste que les IRIS de la commune, filtrés par boîte englobante). Le temps d'un département reste dominé par l'ADEME (≈ 40 s par tranche de 50 000 DPE). Exécution complète avec l'ADEME (23, 69, 59 enchaînés) : 23 en 19 s, 69 en 7 min 02 s, 59 en 8 min 13 s, dont lecture WFS ≤ 1 s et agrégation ≤ 4 s par département ; mémoire maximale 875 Mo (la lecture DVF et l'ADEME dominent). Contrôlés aussi en réel : Corse-du-Sud (2A : 150 contours, 2 communes découpées, 28 quartiers) et La Réunion (974 : 344 contours, 23 communes, 283 quartiers), 100 % des ventes affectées.
- **Extrapolation France** : 16 409 IRIS de type ≠ Z (sur 49 386, WFS au 01/12/2026) → ≈ 14 500 publiés × ≈ 220 octets ≈ **3,2 Mo** de JSON en plus, ≈ **+0,8 Mo** compressé sur l'archive actuelle de 11,3 Mo (≈ 12,1 Mo, très loin de la limite de 2 Go d'un asset de release). Lecture WFS ≈ 100 à 120 Mo au total, ≈ 1 à 2 min cumulées sur les ≈ 100 départements, soit moins d'une minute par groupe de la matrice : la limite de 350 min par job n'est pas en jeu.

### Faisabilité mesurée (étude du lot 9, 1er décembre 2026)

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

### Plan chiffré de l'étude (réalisé au lot 9 bis, avec les écarts indiqués dans « Réalisation » : pas de millésime dans `meta.json` — le WFS ne l'expose pas, la date de génération en tient lieu — et pas de carte)

1. **Pipeline (1,5 j)** — `build.js` : `reseau.contoursIris(dep)` (WFS paginé `count=5000`, `CQL_FILTER=code_insee LIKE '<dep>%'`, reprises comme les autres sources ; échec → département en échec). `agregats.js` : `indexIris(features)` (boîtes englobantes par commune), `irisDe(lon, lat, insee)` (point dans polygone, multipolygones et trous), agrégation `iris: [{ c, nom, A:{n, med, p25, p75}, M:{…} }]` pour les communes découpées (≥ 2 IRIS), médianes sous 5 ventes à `null`. Compteurs dans le journal : ventes sans coordonnées, hors IRIS.
2. **Format (0,5 j)** — `FORMAT_VERSION = 3`, FORMAT.md (champ `iris`, millésime des contours dans `meta.json`, ex. `irisMillesime`). Le site doit lire v2 et v3 (pas d'IRIS en v2). Aucun changement de `verifier-maj.js` / `garde.js` : la hausse de version déclenche déjà la reconstruction complète et bloque les partiels.
3. **Tests (0,5 j)** — point dans polygone (bord, trou, multipolygone, antiméridien non concerné), affectation, agrégats, absence d'IRIS, source WFS simulée en échec → département en échec ; `decider` v2 → v3.
4. **Interface (1 j)** — onglet Commune : tableau des IRIS (nom, ventes, médiane) et carte (contours chargés à la demande depuis le WFS, CORS ouvert) ; comparateur : niveau « IRIS » dans le détail infra-communal (noms d'IRIS bien plus parlants que les codes de section).
5. **Mise en service** — fusion, puis lancement **manuel** du workflow « Données DVF par commune » sans départements (reconstruction complète, ≈ durée actuelle + 10–20 min), contrôle du taux d'affectation, puis « Publier le site ».

Risques : changement annuel du découpage IRIS (codes qui changent : noter le millésime) ; disponibilité du WFS (repli possible : archive nationale IGN 7z en Lambert-93, mais il faudrait un convertisseur de projection et un lecteur de shapefile, à éviter sans dépendance).

## Workflow de données

- Lot 9 (comparateur) : aucune modification du pipeline ni du format, pas de relance nécessaire.
- **Lot 9 bis (IRIS, format v3) : après fusion dans `main`, relancer le workflow « Données DVF par commune » à la main, champ « Départements » VIDE** (onglet Actions → « Données DVF par commune » → Run workflow ; case « forcer » décochée). C'est une reconstruction complète ; un lancement avec des départements serait refusé par `garde.js` tant que l'archive publiée est en v2. À la fin, « Publier le site » est déclenché automatiquement ; vérifier ensuite `data/communes/meta.json` (`"v":3`, pas de `sansIris`) et l'onglet Commune de Lille (bloc « Prix par quartier »). Sans relance manuelle, le contrôle mensuel du 1er détecte la version 3 (`verifier-maj.js`) et reconstruit tout de lui-même. D'ici là, le site affiche les données v2 avec « prix par quartier pas encore disponibles ».
