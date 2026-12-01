# Lot perf/chargement — performance du site (recommandation A8)

Branche `perf/chargement` (depuis `main`). Recommandation du 01/12/2026 traitée : **A8** (« 33 scripts non minifiés, Leaflet/proj4
bloquants, pas d'empreinte de version, CSV 6 Mo d'encadrement téléchargé par le navigateur »). La minification et les modules ES
restent dans A13 (esbuild à terme).

## Ce qui change

| Point | Changement | Fichiers |
|---|---|---|
| Chargement | Tous les scripts en `defer`, y compris Leaflet et proj4 en tête : téléchargés sans bloquer l'analyse ni l'affichage, exécutés **dans l'ordre du document** avant `DOMContentLoaded` (comportement identique en `file://`). Leaflet et proj4 restent avant `core.js` (qui appelle `proj4.defs` au chargement) ; les initialisations sur `DOMContentLoaded` (`router.js`, `favoris.js`) ne changent pas. SRI, `crossorigin` et CSP inchangés. Un test refuse un script sans `defer` (il s'exécuterait avant les autres) ou en `async`. | `index.html`, `tests/chargement.test.js` |
| Empreintes de version | À la publication, chaque `src="js/….js"` / `href="css/….css"` des pages de `_site` reçoit `?v=<10 premiers caractères hexadécimaux du SHA-256 du contenu>`. Un fichier modifié change d'URL (fini le mélange ancien `js/` + nouvel `index.html` pendant les 10 min de cache de Pages), un fichier inchangé garde la sienne. Seule la sortie est réécrite, jamais le dépôt ; une référence vers un fichier absent fait échouer la publication. | `scripts/site/empreintes.js`, `.github/workflows/publier-site.yml` |
| Encadrement | Précalcul dans l'Action de publication : `data/encadrement/<territoire>.json` (lignes de loyers des millésimes utiles, colonnes `ENC_COLS`, et unités des zonages correspondants), `index.json` (territoires, millésimes, empreinte du contenu) et `NOTICE.txt` (ODbL). `js/encadrement.js` lit l'extrait de même origine en priorité (CSP `'self'` déjà permise) et se replie sur Loyer Conforme si l'extrait est absent (`file://`, site sans données, échec, millésime non précalculé, extrait invalide). Les petits fichiers `communes.csv` et `arretes.csv` (25 Ko) restent lus à la source : un nouvel arrêté est vu tout de suite, et son millésime, absent de l'extrait, est alors lu à la source. | `scripts/encadrement/extraits.js`, `js/encadrement.js`, `.github/workflows/publier-site.yml`, `mentions.html`, `tests/encadrement-extraits.test.js` |

### Extraits d'encadrement : choix

- **Étape de `publier-site.yml` plutôt qu'un workflow séparé** : le calcul prend quelques secondes (8 Mo téléchargés, ~2 Mo écrits),
  ne demande ni stockage (release) ni jeton, et l'extrait est toujours publié avec le code qui le lit (format versionné `format: 1`).
  Fréquence : à chaque publication (push sur `main`, données communes, lancement manuel) et **mensuelle** (`schedule` du 2 de chaque
  mois, 05 h 23 UTC), pour suivre les corrections de la source sans modification du dépôt. GitHub désactive les `schedule` d'un dépôt
  sans activité depuis 60 jours : la publication suivante les réactive.
- **Mêmes fonctions que le navigateur** : `encFiltrerLoyers` et `encFiltrerZonage` de `js/encadrement.js` ; un test vérifie que
  l'extrait réhydraté est identique au filtrat calculé depuis la source. Lignes compactées en tableaux (ordre `colonnes`), géométries
  et valeurs inchangées.
- **Millésimes retenus** : celui que le navigateur choisit à la date de génération (`encArrete` : en vigueur, sinon dernier échu, sinon
  à venir) et tous ceux qui ne sont pas terminés (en vigueur ou à venir), pour couvrir un changement d'arrêté entre deux publications.
  Un millésime annoncé sans loyers publiés n'est pas mis dans l'extrait (le navigateur interroge la source).
- **Garde-fous (échec explicite de la publication)** : en-têtes des trois CSV identiques à ceux attendus (ordre compris), GeoJSON avec
  `territoire`, `zonage`, `zone`, `unite`, `unite_code`, `unite_nom` et des (Multi)Polygon, 3 à 40 territoires, chaque territoire
  d'arrêté présent dans `communes.csv`, millésime à 4 chiffres et zonage `[a-z0-9-]+`, 2,5 Mo au plus par fichier et 10 Mo au total
  (code 4). L'exécution **mensuelle échoue** alors explicitement ; sur un push ou un autre déclencheur, le site est publié **sans
  extraits** avec une annotation `::error::` (un correctif du site n'est pas bloqué par un tiers ; le navigateur lit la source).
  **Source injoignable** (réseau, HTTP, corps interrompu) : code 3, avertissement, site publié sans extraits. Un millésime dont le
  nombre de lignes diffère de `nb_loyers` n'est pas précalculé.
- **Fraîcheur côté navigateur** : l'extrait d'un millésime n'est retenu que si son nombre de lignes égale `nb_loyers` de
  `arretes.csv`, lu en direct à la source (millésime complété ou republié → source) ; index de plus de 45 jours ignoré ; zonage vide
  (Grenoble) relu à la source.
- **Mémorisation côté navigateur** : index et extrait lus une fois par session ; une réponse 404 ou un contenu invalide est mémorisé
  (au plus une requête 404 sur `index.json` si le site est servi sans extraits), une erreur réseau ou un délai (5 s pour l'index,
  15 s pour l'extrait) ne l'est pas ; `file://` : aucune requête locale. Le cache IndexedDB des filtrats (7 jours) est inchangé.
- **ODbL** : la base dérivée est diffusée sous la même licence (partage à l'identique) avec attribution « Loyer Conforme, ODbL »
  dans chaque fichier et dans `NOTICE.txt` (source, licence et son URI, transformation appliquée, lien vers le code) ;
  l'attribution affichée dans l'application est inchangée ; `mentions.html` signale les extraits et leur licence.

Taille des extraits au 01/12/2026 : 9 territoires, 1,9 Mo au total (bruts ; Lille 145 Ko, soit 29 Ko compressés ; Paris 420 Ko,
Lyon 464 Ko), au lieu de 6 Mo + 1,6 Mo (≈ 700 Ko compressés) pour chaque navigateur qui ouvre un bien encadré.

## Mesures avant / après

Méthode : publication simulée (copie équivalente au `rsync` du workflow, paquets de l'extension, données communes du département 69,
extraits générés depuis la vraie source, empreintes) de `main` (avant) et de la branche (après), servie en local par un serveur Node
qui compresse en gzip et envoie `Cache-Control: max-age=600` comme Pages ; Chromium 1243 piloté par playwright-core, trace réseau CDP
(octets transférés compressés), **cache froid** à chaque essai. Mobile : 412×823, réseau « slow 4G » de Lighthouse (RTT 150 ms,
1,6 Mb/s descendant, 750 kb/s montant) et CPU ×4. « Prêt » : onglets rendus (accueil), bloc d'encadrement affiché (Investir à Lille,
`#/investir?insee=59350&…&lat=50.6366&lon=3.0597&epoque=avant 1946`), contenu de la commune (Lyon 3e, `#/commune?insee=69383`), titre
de la fiche (`#/bien/2169E0622408L`). Médianes de 3 essais (1 pour Commune et Fiche en mobile). Outils :
`scratchpad/perf/tools/{assembler,serveur,serveur-h2,mesure,resume}.js` (hors dépôt).

**Mobile, slow 4G, CPU ×4 (HTTP/1.1)**

| Scénario | Requêtes | Transféré | dont Loyer Conforme | FCP | DOMContentLoaded | Prêt |
|---|---|---|---|---|---|---|
| Accueil — avant | 57 | 540 Ko | 0 | 1 608 ms | 9 152 ms | 9 361 ms |
| Accueil — après | 57 | 542 Ko | 0 | 988 ms | 3 250 ms | 3 488 ms |
| Investir Lille — avant | 70 | 1 256 Ko | 702 Ko | 1 604 ms | 9 292 ms | **15 336 ms** |
| Investir Lille — après | 70 | **589 Ko** | **4 Ko** | 960 ms | 3 436 ms | **4 924 ms** |
| Commune — avant | 72 | 797 Ko | 0 | 1 628 ms | 9 201 ms | 10 703 ms |
| Commune — après | 72 | 799 Ko | 0 | 916 ms | 3 254 ms | 4 678 ms |
| Fiche — avant | 69 | 606 Ko | 0 | 1 588 ms | 9 120 ms | 10 034 ms |
| Fiche — après | 69 | 627 Ko | 0 | 908 ms | 3 221 ms | 4 285 ms |

**Mobile, même réglage, HTTP/2 + TLS (comme Pages)** : accueil prêt 9 421 → 3 593 ms (DCL 9 173 → 2 656 ms) ; Investir Lille prêt
15 608 → 4 429 ms, transfert 1 247 → 579 Ko. Le gain de `defer` ne tient donc pas au protocole.

**Bureau, sans limitation** : accueil prêt 400 → 258 ms ; Investir Lille 790 → 516 ms et 1 449 → 781 Ko ; Commune 953 → 704 ms ;
Fiche 560 → 381 ms.

Lecture :
- `defer` : même nombre de requêtes et même poids, mais affichage plus tôt (FCP −40 %) et `DOMContentLoaded` divisé par ~3 sous
  CPU et réseau lents : les scripts ne bloquent plus l'analyse et sont compilés pendant leur téléchargement au lieu de l'être un à un
  sur le fil principal. La limitation réseau/CPU de Chromium est une émulation ; l'ordre de grandeur, constant sur 3 essais et sur les
  deux protocoles, est fiable, la valeur absolue dépend de la machine.
- Extraits : Investir à Lille passe de 702 Ko téléchargés chez Loyer Conforme (6 Mo de CSV + 1,6 Mo de GeoJSON décompressés et
  analysés) à 4 Ko (communes.csv et arretes.csv) + 30 Ko d'extrait de même origine ; le bloc d'encadrement s'affiche ~1,5 s après
  `DOMContentLoaded` au lieu de ~6 s. Le texte affiché (territoire, arrêté, zone, plafond) est identique.
- Empreintes : +0,1 Ko sur `index.html` ; aucun effet au premier chargement, elles servent aux visites suivantes après publication.

## Essais

- `node --test tests/*.test.js` : 667 tests, tous verts ; `node scripts/extension/sync.js --check` : à jour (aucun nom recopié dans
  l'extension n'a changé).
- YAML de `publier-site.yml` relu à la main et analysé par le module `yaml` (déclencheurs, ordre des étapes, `env` de l'étape).
- Publication simulée : extraits générés depuis la vraie source (9 territoires, 1,9 Mo, chaque millésime cohérent avec `nb_loyers`),
  empreintes (46 références dans `index.html`, 0 ailleurs ; second passage sans changement, code 0), `publier.js` passé avant.
- Navigateur, site simulé en HTTP : accueil, fiche, Investir à Lille (encadrement lu dans `data/encadrement/lille.json?v=…`, plus
  aucune requête vers `loyers-reference.csv` ni `zonages.geojson`), Commune (Lyon 3e) ; aucune violation CSP ; seule erreur console :
  le 404 de `data/communes/59/59350.json` (la simulation ne contient que le département 69 ; identique avant).
- `file://` depuis le dépôt : les 4 parcours fonctionnent ; encadrement lu à la source Loyer Conforme (aucune requête locale) ; les
  erreurs console sont les lectures de `data/communes/…` refusées en `file://`, identiques sur `main`.

## Revue indépendante

Agent distinct, en lecture seule : aucun BLOQUANT, 2 MAJEURS, 4 MINEURS, 4 NIT. Corrigés :
- **M1** (une anomalie de la source bloquait toute publication) : lecture du corps dans le `try` (coupure → code 3) ; garde-fou →
  code 4 : échec de l'exécution mensuelle, publication **sans extraits** avec `::error::` sur les autres déclencheurs.
- **M2** (extrait figé faisant autorité un mois) : l'extrait n'est retenu que si son nombre de lignes égale `nb_loyers` de
  `arretes.csv` (lu en direct à la source) ; index de plus de 45 jours ignoré (couvre aussi un `schedule` désactivé, m4) ; zonage vide
  relu à la source (comportement d'avant pour Grenoble). Génération : millésime incohérent avec `nb_loyers` non précalculé.
- m1 : délai de 5 s pour l'index ; erreur réseau ou délai non mémorisés (nouvel essai), 404/contenu invalide mémorisés.
- m2 : plus de date dans les fichiers de territoire (empreinte stable si les données ne changent pas).
- m3 : limite des empreintes documentée (index ancien en cache + js neuf, déjà le cas avant).
- n1 (CLI idempotente), n2 (`Object.hasOwn`, millésime et zonage validés), n3 (clés de mémorisation distinctes).

Contre-vérification par le même relecteur : corrections justes, aucun BLOQUANT ni MAJEUR restant. NIT corrigé (comparaison
numérique de `nb_loyers` identique au générateur et au navigateur). Accepté et documenté : **MINEUR** zonage vide de Grenoble relu
à la source (`zonages.geojson`, 1,6 Mo, une fois par jour et par appareil pour une adresse de commune partielle) — comportement
d'avant A8, choisi pour ne pas figer un zonage vide un mois ; suite possible : nombre d'unités par zonage dans l'index récent. NIT :
sur réseau dégradé, `encLoyers` et `encZonage` peuvent chacun attendre jusqu'à 5 + 15 s avant le repli.

Non corrigé : **n4** (formulaire visible plus tôt, avant l'exécution des scripts : une validation par Entrée dans cette fenêtre
recharge la page avec `?loc=…`) — fenêtre préexistante, élargie d'environ une seconde en mobile lent ; à traiter avec le formulaire
(`action="#"` ou bouton désactivé jusqu'à l'initialisation), hors périmètre. Valeurs corrigées par la source sans changement du
nombre de lignes : jusqu'à un mois de retard (rafraîchissement mensuel demandé).

## Texte à reporter

À reporter par le mainteneur (fichiers non modifiés dans ce lot) :

- **docs/recommandations-2026-12-01.md**, ligne A8, colonne statut :
  `✅ perf/chargement (defer, empreintes ?v=, extraits d'encadrement précalculés) · ⬜ minification (A13)` ;
  tableau de suivi final, ligne « Performance (`defer`, empreintes de version, précalcul de l'encadrement)… » : `✅ A8 (perf/chargement) · ⬜ A13, A14`.
- **README.md**, section des sources (ligne Loyer Conforme), ajouter : « Le site publie des extraits par territoire
  (`data/encadrement/`, recalculés à chaque publication et chaque mois par `scripts/encadrement/extraits.js`, même licence ODbL,
  `NOTICE.txt`) ; le navigateur les lit en priorité et ne télécharge plus les 6 + 1,6 Mo de la source (repli sur la source en
  `file://` ou si l'extrait manque). » ; section publication / workflow : « Le workflow « Publier le site » ajoute aussi les extraits
  d'encadrement (échec si les en-têtes de la source changent ; source en panne : publication sans extraits) et des empreintes
  `?v=<hash>` aux `js/` et `css/` (`scripts/site/empreintes.js`) ; il tourne aussi le 2 de chaque mois. »
- **ROADMAP.md** : « A8 performance : fait (defer, empreintes, extraits d'encadrement ; mesures dans docs/lots/perf-chargement.md).
  Reste : minifier / regrouper les 34 scripts et 12 feuilles de style (A13, esbuild), rendre les tuiles de la carte d'accueil
  paresseuses. »

## Limites et suites

- Le temps jusqu'à l'interaction reste dominé par les 34 scripts non minifiés (≈ 340 Ko compressés, 49 requêtes locales) qui
  doivent tous s'exécuter avant `DOMContentLoaded` : regroupement et minification relèvent d'A13 (esbuild), hors de ce lot.
- Leaflet n'est pas chargé à la demande : 8 modules (`detail.js`, `market.js`, `commune.js`, `estimer.js`, `prospection.js`…)
  le supposent présent ; `defer` suffit à le sortir du chemin critique de l'affichage.
- Les extraits peuvent avoir jusqu'à un mois de retard sur une correction de valeurs par Loyer Conforme (un nouvel arrêté, lui, est
  vu tout de suite : millésime absent de l'extrait → source). Le cache IndexedDB des filtrats (7 jours) existait déjà.
- `index.html` lui-même reste soumis aux 10 min de cache de Pages (impossible à changer sans en-têtes) ; les empreintes garantissent
  seulement qu'un `index.html` donné charge les `js/` et `css/` qui vont avec lui.
- Mesures en local (serveur Node qui compresse comme Pages) : les valeurs absolues dépendent de la machine ; les écarts avant/après,
  mesurés dans les mêmes conditions, sont l'information utile.
