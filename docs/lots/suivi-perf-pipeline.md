# Lot fix/perf-pipeline — restes de performance (#22) et du pipeline (#25)

Branche `fix/perf-pipeline` (depuis `main`). Traite les constats techniques ouverts « Performance, restes » et « Pipeline » de la
section [Suivi](../recommandations-2026-12-01.md#suivi), issus des revues de [perf-chargement](perf-chargement.md) (#22) et de
[qa-tests-ui-pipeline](qa-tests-ui-pipeline.md) (#25). Hors périmètre : minification, bundle et modules ES (décision de
l'utilisateur en attente) ; attente réseau 5 + 15 s avant le repli de l'encadrement (laissée telle quelle).

## Ce qui change

| # | Constat | Correction | Fichiers |
|---|---|---|---|
| 1 | NIT n4 (#22) : formulaire de recherche visible avant l'exécution des scripts `defer` ; Entrée dans un champ le soumettait en GET et rechargeait la page avec `?loc=…` (saisie perdue) | Bouton « Rechercher » `type="submit"` **désactivé** dans `index.html` : un formulaire dont le bouton par défaut est désactivé n'a pas de soumission implicite (HTML, « implicit submission »). `js/search.js` le réactive juste après avoir branché le gestionnaire `submit` (aucune recherche en vol à ce moment : `busyNow` lit cet état). Seul formulaire écrit dans une page HTML (`index.html` ; Estimer et Prospection sont créés par script avec leur gestionnaire). Aucun lien direct `?loc=` à préserver : l'état de recherche passe par le hash (`#/dpe?loc=…`), jamais par `location.search`. | `index.html`, `js/search.js` |
| 2 | Zonage vide de Grenoble relu à la source (`zonages.geojson`, 1,6 Mo, une fois par jour et par appareil) | Le générateur déclare les zonages des arrêtés retenus **sans aucune unité** à la source dans `zonages_absents` du fichier de territoire ; `encExtraitZonage` rend alors `[]` sans relire la source (même résultat qu'avant : pas de zone automatique, `zonageDispo` faux ; marqueur d'un jour en cache inchangé). Zonage vide **non déclaré** (extrait publié avant ce lot) ou déclaration incohérente : `null`, relu à la source comme avant. Champ ajouté seulement s'il y a un zonage vide : les autres fichiers (et leur empreinte `?v=`) ne changent pas. Format inchangé (1) : un navigateur au code antérieur ignore le champ. | `scripts/encadrement/extraits.js`, `js/encadrement.js` |
| 3 | Extraits datés avec l'horloge du poste (décalage d'un jour possible autour de minuit) | `jourParis(instant)` : jour civil Europe/Paris par `Intl.DateTimeFormat` (indépendant de `TZ`). Sans `--date`, la date de référence (choix des millésimes) est ce jour ; `construire` ramène aussi un `Date` reçu (suite d'interface) au jour de Paris ; une chaîne `AAAA-MM-JJ` est gardée telle quelle. `genere_le` reste en UTC explicite (`toISOString`), mention « (UTC) » dans `NOTICE.txt`. | `scripts/encadrement/extraits.js` |
| 4 | `verifie.js marquer` sur un fichier absent : pile d'exception | Fichier absent ou illisible, date invalide, écriture impossible : une ligne `::error::verifie.js marquer : …` (annotation Actions) et code 1, fichier laissé intact. | `scripts/communes/verifie.js` |
| 5 | « En exécution partielle, la `source` du meta.json fusionné vient des parties nouvelles (à vérifier) » | **Vérifié : constat inexact dans le cas courant.** Les parties sont lues dans l'ordre alphabétique et la première signature trouvée est gardée : `ancien` (archive précédente) passe avant `nouveau`, c'est donc la signature de l'archive précédente qui est publiée — le bon choix : les départements non reconstruits en viennent, et si geo-dvf a changé depuis, le contrôle suivant reconstruira tout. **Trou réel** : archive précédente sans signature (ou meta illisible) → la signature des parties nouvelles était reprise, et le contrôle suivant aurait cru l'ensemble à jour. Correction : `fusion.js --base <partie>` (le workflow passe `--base ancien`) garde la signature de cette partie telle quelle, même absente (`ecrireMeta`, option `sourceImposee`) ; partie de base inconnue → erreur explicite. Sans `--base` (exécution complète), comportement inchangé. | `scripts/communes/fusion.js`, `scripts/communes/build.js`, `.github/workflows/donnees-communes.yml` |
| 6 | `piedInit` et `fraicheurInit` lisent chacun meta.json | `metaCommunes()` (`js/router.js`) : promesse mémorisée de l'objet ou de `null` (absent, erreur HTTP, JSON illisible, hors ligne). `piedInit` et la sonde (`fraicheurMeta`, `js/fraicheur.js`, chargé après `router.js`) l'utilisent : une seule requête par page. `fetchFn` injecté (essais) reste prioritaire ; repli sur `fetch` si `metaCommunes` est absent. La vue Commune garde sa propre lecture (`comFetchMeta`, à la demande, avec son cache). | `js/router.js`, `js/fraicheur.js` |

## Tests

- `tests/suivi-perf-pipeline.test.js` (nouveau) : formulaires des pages HTML (bouton par défaut désactivé, réactivation après le
  branchement de `submit`, aucun `location.search`) ; `zonages_absents` à la génération, lecture pure et `encZonage` sans
  requête vers `zonages.geojson` (et repli sur la source pour un extrait antérieur) ; `jourParis` (heures d'hiver et d'été,
  31 décembre), `construire` avec un instant ou une chaîne, même date sous quatre fuseaux de processus (`TZ`) ; `metaCommunes`
  partagé par `piedInit` et `fraicheurInit` (une requête), échecs → `null`.
- `tests/communes-verifie.test.js` : `marquer` sur fichier absent, illisible, date invalide → code 1, une ligne, sans pile.
- `tests/communes-build.test.js` : `fusion --base` (archive signée, sans signature, meta illisible, meta déjà présent dans la
  sortie, sans `--base`, base inconnue) et présence de `--base ancien` dans le workflow.
- `tests/encadrement-extraits.test.js` : zonage vide des fixtures (Paris) désormais déclaré → `[]`.
- `scripts/qa/ui.js` : nouveau contexte avec `js/search.js` bloqué (Entrée dans `#f-loc` : aucune navigation, pas de `?loc=`,
  bouton désactivé) ; bouton actif une fois la page prête ; recherche sans `location.search`. Contre-épreuve faite à la main :
  sans l'attribut `disabled`, Entrée navigue vers `index.html?numero=&loc=69003&…` (constat reproduit).

Résultats après la revue adversariale (avant fusion de main) : `node --test tests/*.test.js` **728 tests, 727 réussis, 0 échec,
1 ignoré** (préexistant : `DPEF_VERIF_SRI=1`) ; `node scripts/extension/sync.js --check` : à jour ; `node scripts/qa/ui.js`
(Chromium 1243, playwright-core 1.66) : **72/72** (68 avant ce lot + 4, dont le message de chargement incomplet).
Après fusion de `origin/main` (PR #27 à #29) : **740 tests, 739 réussis, 0 échec, 1 ignoré** ; sync à jour ; suite d'interface
**84/84** (dont les vérifications CORS et Estimer / Prospection de main). Conflit résolu dans le tableau Suivi : lignes
« Performance, restes » et « Pipeline » de ce lot, ligne « Tests d'interface » de main.

## Revue indépendante (agent distinct, lecture seule)

Aucun BLOQUANT ni MAJEUR.

| Constat | Suite |
|---|---|
| MINEUR 1 : un zonage déclaré absent reste vide jusqu'à la génération suivante, même si la source publie des géométries entre-temps (avant : marqueur d'un jour) | Accepté et documenté (`js/encadrement.js`, `extraits.js`) : même délai que pour toute correction de valeurs de la source |
| MINEUR 2 : exécution partielle **sans** archive précédente : pas de fusion, meta signée par les seules parties nouvelles, `garde.js` acceptait | Corrigé : `garde.js` refuse un partiel sans meta précédent lisible (même forcé) ; test |
| MINEUR 3 : correction n4 vérifiée seulement sur le texte des fichiers | Corrigé : trois vérifications dans `scripts/qa/ui.js` (voir Tests) |
| NIT 1 : `--date` mal formé → repli silencieux sur l'horloge locale | Corrigé : `AAAA-MM-JJ` exigé, `Date` invalide refusée ; test |
| NIT 2 : `requestSubmit` du parcours guidé (`js/glossaire.js`) possible avant l'exécution de `search.js` | Corrigé : rien tant que `srchErreurs` n'est pas défini |
| NIT 3 : si `search.js` échoue avant sa réactivation, le bouton reste désactivé | Laissé, puis traité à la revue adversariale (message au `load`) |
| NIT 4 : date de référence de la suite d'interface (jour à Paris) différente du jour local du navigateur | Sans objet : les contextes de la suite sont en `timezoneId: "Europe/Paris"` ; commentaire ajouté |
| NIT 5 : test du contexte de Grenoble injectant `encExtraitZonage` | Laissé : le chemin réel est couvert par le test `encZonage` à `fetch` simulé |
| NIT 6 : `--base=ancien` non reconnu | Laissé : seule la forme `--base <partie>` est annoncée et utilisée |

## Revue adversariale (coordinateur, sur 39e7cc2)

Aucun BLOQUANT ni MAJEUR. Tout est corrigé dans le commit suivant (MINEUR 2 et NIT 2 de la revue précédente sont remplacés).

| Constat | Correction |
|---|---|
| MINEUR 1 : `search.js` en échec avant la réactivation (ex. cdnjs bloqué → `proj4.defs` lève dans `js/core.js`) → bouton grisé sans explication | `js/glossaire.js` (script indépendant, chargé avant) : au `load`, si la soumission n'est pas branchée et `#go` toujours désactivé, `#f-resume` (`role="alert"`) affiche « Le site n'a pas pu se charger complètement ; rechargez la page. » (`chargementVerifier`) ; vérifié aussi dans la suite d'interface |
| MINEUR 2 : Firefox restaure l'état `disabled` dynamique au rechargement | `autocomplete="off"` sur `#go` |
| MINEUR 3 : sentinelle `typeof srchErreurs === "function"` vraie même si `search.js` plante avant d'avoir branché `submit` | Drapeau explicite `window.srchPret = true` posé avec la réactivation (propriété de `window`, pas une déclaration : test des noms globaux inchangé) ; `recherchePrete()` dans `glossaire.js` (parcours guidé et message de chargement) |
| MINEUR 4 : partiel sans archive refusé même forcé, et seulement au job publier | Accepté avec « forcer » : `garde.js` retire alors `source` du meta.json publié (`retirerSource`) → reconstruction complète au contrôle mensuel suivant ; documenté dans l'aide des entrées `deps` et `forcer` du workflow |
| MINEUR 5 : l'issue d'alerte recommande d'abord une relance partielle | Texte : d'abord « Re-run failed jobs » (mêmes groupes, parties réussies conservées), puis Run workflow |
| NIT 6-7 : `--date` à une date impossible (2026-02-31) ou sans valeur | Jour réel exigé (aller-retour `Date.UTC`) ; option sans valeur (ou suivie d'une autre option) → erreur ; vaut aussi pour `--source` |
| NIT 8 : `metaCommunes` mémorisait le `null` d'une erreur réseau | Erreur réseau (ou `fetch` absent) : `null` non mémorisé, l'appel suivant réessaie ; réponse HTTP (404 compris) et JSON illisible : mémorisés |
| NIT 9 : message de `garde.js` inexact sans `ancienAttendu` | « exécution partielle sans meta.json précédent (aucune archive précédente fournie) : rien avec quoi fusionner ; relancez sans départements, ou avec « forcer » » |

## Non corrigé (signalé)

- Hors périmètre : minification, bundle, modules ES (décision de l'utilisateur) ; attente réseau 5 + 15 s avant le repli.
- Alerte par issue du workflow de données : toujours pas essayée en ligne (premier échec planifié à surveiller).
- La vue Commune lit meta.json de son côté (`comFetchMeta`, à l'ouverture de la vue) : deuxième requête possible sur cette vue.
