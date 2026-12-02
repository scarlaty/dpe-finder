# Tests d'interface, suivi du pipeline et sonde de fraîcheur

Branche `qa/tests-ui-pipeline`. Recommandations du 01/12/2026 (docs/recommandations-2026-12-01.md) : **A13** (tests d'interface ;
évaluation de l'architecture modules ES + bundler, sans migration) et **A14** (résumé et alerte du pipeline, sonde « fraîcheur »).
Fichiers non modifiés à dessein : `README.md`, `ROADMAP.md`, `docs/recommandations-2026-12-01.md`, `index.html`,
`.github/workflows/publier-site.yml` (textes à reporter en fin de note).

## A13 — tests d'interface automatisés

### Suite `scripts/qa/ui.js`

- **Chromium piloté par `playwright-core`** (aucune dépendance du dépôt : `PLAYWRIGHT_CORE` désigne le module, comme
  `scripts/extension/essai-navigateur.js`). Le site est servi par un **serveur HTTP local** (127.0.0.1, port libre) : les
  fichiers du dépôt, et `data/communes/` depuis `tests/fixtures/ui/communes/` (meta.json, Lille 59350, Villeneuve-d'Ascq 59009).
- **Aucune requête vers le réseau** : `context.route("**/*")` intercepte tout ce qui sort de 127.0.0.1. Réponses enregistrées
  dans `tests/fixtures/ui/reseau.json` (+ corps volumineux dans `corps/`), rejouées par `scripts/qa/reseau.js` : ADEME
  (DPE, audits), Géoplateforme (géocodage, WFS IRIS), apicarto (cadastre), cadastre.data.gouv.fr, DVF (`mutations3`), geo.api,
  INSEE (BDM, Melodi), Géorisques, Panoramax, data.gouv.fr / tabular-api, Loyer Conforme, **et le CDN** (Leaflet, proj4 : octets
  exacts, l'intégrité SRI d'index.html est vérifiée par le navigateur ET par `tests/qa-ui.test.js`). Tuiles et photos : image grise
  de 1 pixel. Une requête externe sans réponse enregistrée → **échec** (« relancer --enregistrer »), jamais d'accès réseau.
- **Fixtures réduites** à l'enregistrement (le corps réduit est celui servi dès l'enregistrement, donc identique au rejeu) :
  résultats ADEME et objets GeoJSON tronqués à 40 (Panoramax : 10), mutations DVF à 30 par section, fichiers d'encadrement de
  Loyer Conforme limités au territoire de Lille (CSV à champs multilignes géré). Total ≈ 1,7 Mo (70 réponses).
- **Correspondance** : clé exacte (méthode, hôte, chemin, paramètres triés). Une requête aux paramètres différents est servie par la
  réponse « voisine » (même chemin, mêmes noms de paramètres) pour que le parcours continue, mais fait **échouer** la suite : un
  autre numéro de DPE ou une autre commune demandés par régression ne passent jamais en silence (constat M4 de la revue).
- **CORS** : l'en-tête `Access-Control-Allow-Origin` réel est enregistré (`acao` ; origine de la page remplacée par `<origine>`)
  et rejoué. Playwright complète cet en-tête sur les réponses simulées : une requête fetch / XHR vers un service qui ne l'envoyait
  pas fait donc échouer la suite explicitement (vérifié : en-tête retiré de geo.api → KO). Requêtes non « simples » (preflight
  OPTIONS) vers un domaine tiers : échec (voir la section Suivi en fin de note).
- **Parcours** (48 vérifications, ≈ 10 s en local) : accueil (titre, date des agrégats en pied de page) ; **recherche autour d'une
  adresse** (suggestion du géocodeur choisie dans la liste, tableau de résultats, lien partageable) ; **fiche** ouverte depuis le
  tableau et ses **7 onglets** chargés (Bien, Photos, Marché, Risques, Immeuble, Historique, Travaux) ; **comparateur de biens** ;
  **Estimer** (Lille, 45 m²) ; **Investir** à Lille (plafond d'encadrement, zone d'après la position, rendement) ; **Commune**
  (Lille : prix médian, valeur verte, carte des sections) ; **comparateur de communes** (Lille, Villeneuve-d'Ascq) ; **mobile
  390 × 844** (accueil et fiche par lien direct sans défilement horizontal, titre de la fiche dans la moitié haute de l'écran).
  Sur chaque parcours : **console sans erreur** (dont « Failed to load resource »), **aucune violation CSP** (écouteur
  `securitypolicyviolation` injecté avant les scripts de la page), puis aucune requête inconnue.
- **Pas d'attente fixe** : uniquement des attentes de conditions (`waitForFunction`, `waitForSelector`, 20 s). Contexte neuf (pas
  de cache localStorage), fuseau Europe/Paris, `serviceWorkers: "block"`. Chaque parcours attend le réseau au repos (compteur des
  requêtes en vol : aucune pendant 500 ms, plafond 10 s ; `networkidle` ne convient pas après un changement de hash) avant de
  relever la console, et le journal est lu depuis la dernière lecture (aucune entrée perdue entre deux parcours) : une erreur tardive est imputée au bon parcours ; avant la fermeture de chaque
  contexte, les erreurs arrivées après le dernier parcours sont vérifiées. 5 exécutions consécutives vertes en local ; un essai
  avec des fixtures retirées produit bien les échecs attendus (console, requêtes inconnues, parcours Investir).
- `UI_CAPTURES=<dossier>` : capture pleine page de tout parcours ayant au moins une vérification en échec (artefact `captures-ui`).
- `node scripts/qa/ui.js --enregistrer` : interroge réellement les API et le site publié, puis réécrit les fixtures (à relancer quand
  un parcours, une API ou une version de bibliothèque du CDN change — le test SRI le signale).

Commande locale :

    PLAYWRIGHT_CORE=<…>/node_modules/playwright-core CHROMIUM=<…>/chrome.exe node scripts/qa/ui.js [--visible]

### Workflow `.github/workflows/tests-ui.yml` (pull_request vers main + workflow_dispatch)

| Job | Contenu | Bloquant |
|---|---|---|
| `site` | `playwright-core@1.65.1` installé hors dépôt (`$RUNNER_TEMP`), `cli.js install --with-deps chromium`, `node scripts/qa/ui.js` ; captures en artefact si échec | oui |
| `extension-lint` | `pack.js`, paquet Firefox dézippé, `npx web-ext@10.8.0 lint --warnings-as-errors` | oui |
| `extension-essai` | `scripts/extension/essai-navigateur.js` dans Chromium | **non** (`continue-on-error`) |

Permissions `contents: read`, `persist-credentials: false`, aucun secret ; `concurrency` annule l'exécution précédente de la même PR.

**Essai de l'extension : réseau autorisé, non bloquant.** Les portails (Leboncoin, SeLoger, PAP) y sont déjà simulés, mais le service
worker interroge réellement geo.api.gouv.fr, le site publié (`scarlaty.github.io`), tabular-api, Loyer Conforme, data.geopf.fr,
apicarto et DVF, et plusieurs vérifications portent sur ces données réelles (zone 1 de Lille, vente DVF probable…). Le simuler
demanderait d'intercepter les requêtes du service worker (expérimental dans Playwright) et de réécrire une bonne part des 75
vérifications : hors du périmètre « minimal » de ce lot. Données publiques, lecture seule, aucun secret : réseau accepté, mais job
non bloquant pour qu'une panne d'un service tiers ne bloque pas une PR. Une instabilité du script lui-même a été corrigée (clic sur le
sommaire « Investir » pendant que le panneau se redessine : `Node is detached from document` ; relecture du panneau et nouvel essai).
Deux exécutions locales consécutives : 75/75.

**web-ext lint.** Exécutable localement (`npx web-ext@10.8.0`, ≈ 1 min au premier téléchargement). Sur `extension/` : 0 erreur,
2 avertissements — `BACKGROUND_SERVICE_WORKER_IGNORED` (attendu : le dossier source porte les clés des deux navigateurs ; le paquet
Firefox de `pack.js`, celui déposé sur AMO, n'a plus `service_worker`) et `KEY_FIREFOX_ANDROID_UNSUPPORTED_BY_MIN_VERSION`
(`data_collection_permissions` lu par Firefox pour Android depuis la 142 seulement) → corrigé : `browser_specific_settings.gecko_android.strict_min_version = "142.0"`
(retiré du manifeste Chrome par `pack.js`, assertion ajoutée à `tests/extension.test.js`). Le paquet Firefox passe ensuite
`--warnings-as-errors` : 0 erreur, 0 avertissement, 0 remarque.

### Architecture : modules ES + bundler — évaluation (pas de migration)

État mesuré (01/12/2026) :

| Mesure | Valeur |
|---|---|
| Scripts classiques de `js/` chargés par index.html | 35 (+ js/fraicheur.js), 13 204 lignes, 882 Ko non minifiés |
| Plus gros fichiers | investir.js 94 Ko, estimer.js 72 Ko, commune.js 65 Ko, comparateur-communes.js 60 Ko |
| Lignes de plus de 300 caractères | 97 (investir.js : 22) |
| Portée globale partagée | protégée par `tests/globaux.test.js` (concaténation compilée, noms de premier niveau uniques) |
| Copies dans l'extension | `extension/lib/` : 5 fichiers, 58 Ko, produits par `scripts/extension/sync.js` (1 copie intégrale + 4 fichiers d'extraits par nom de déclaration, fondés sur une convention d'indentation) |
| Tests Node qui chargent `js/*.js` | 38 fichiers, 64 `require("../js/…")` (exports CommonJS gardés par `typeof module`) |

Contraintes :

1. **file://** : un `<script type="module">` n'est pas chargé depuis `file://` (origine `null`, requête de module soumise à CORS dans
   Chromium et Firefox). Le site ouvert par double-clic cesserait de fonctionner avec des modules **non assemblés**. Un **bundle**
   esbuild au format `iife` (script classique unique) reste compatible file:// — mais seulement **après** une étape de construction :
   la propriété actuelle « aucun outil, on ouvre index.html » disparaît pour le développement (`npm run build` ou `--watch`).
2. **Extension** : les content scripts MV3 déclarés dans le manifeste ne peuvent pas être des modules, et Firefox charge
   `background.scripts` en scripts classiques : il faut des bundles par contexte (content, arrière-plan, menu). En contrepartie,
   esbuild **remplacerait `sync.js`** (extraits textuels fragiles) par des `import` des mêmes sources : c'est le principal gain.
3. **Tests** : Node 22 charge un module ES par `require()` (sans top-level await) ; la plupart des 64 `require` resteraient valides,
   les vérifications `vm.Script` de `globaux.test.js` deviendraient sans objet.
4. **Effets de bord au chargement** : plusieurs fichiers s'initialisent à l'évaluation (detail.js remplit `#dTabs`, search.js
   `buildHead()`, router.js écoute `DOMContentLoaded`) dans l'ordre d'index.html ; avec des modules, l'ordre devient celui du graphe
   d'imports : il faudrait des fonctions `init()` explicites.

Coût estimé (une personne connaissant le code) :

| Étape | Charge |
|---|---|
| package.json + esbuild (dépendance de développement), scripts build/watch, étapes CI (tests.yml, publier-site.yml) | 0,5 j |
| 35 fichiers en modules : `import` / `export` explicites des noms partagés (plusieurs centaines de références globales croisées), `init()` des effets de bord | 3 à 5 j |
| Extension : bundles par contexte à la place de `sync.js`, manifeste, essai réel Chrome + Firefox | 1 à 2 j |
| Tests et documentation (README, FORMAT, CONTRIBUTING du mode file://) | 0,5 à 1 j |
| **Total** | **≈ 5 à 8,5 jours-personne**, risque de régression couvert désormais par `scripts/qa/ui.js` |

Gains : plus de collision de noms globaux, minification et élagage (ordre de grandeur : 882 Ko → 350 à 450 Ko minifiés, ≈ 100 Ko
compressés, à mesurer), empreintes de version (A8), fin des extraits de `sync.js`.

**Recommandation : ne pas migrer maintenant.** Ordre proposé :
1. **A8 sans modules** (≈ 0,5 j, compatible file://) : `defer` sur les scripts locaux ; empreintes `?v=<sha court>` ajoutées par
   `publier-site.yml` à l'assemblage de `_site` ; même logique pour le précalcul de l'encadrement.
2. **Bundle de publication seulement** (≈ 0,5 à 1 j) : esbuild concatène et minifie les scripts classiques **dans l'ordre
   d'index.html** en un seul fichier pour `_site` (aucun changement sémantique ; le dépôt reste ouvrable en file://). Capture
   l'essentiel du gain de performance.
3. **Modules ES** seulement si le partage site ↔ extension grandit (nouveaux extraits dans `sync.js`) ou si l'équipe s'agrandit ;
   la suite d'interface sert alors de filet. En attendant, scinder opportunément les fichiers de plus de 60 Ko et les lignes longues.

## A14 — pipeline des données par commune

### Résumé de job (`$GITHUB_STEP_SUMMARY`) — `scripts/communes/resume.js`

- **Par groupe** (job `build` de la matrice) : sortie de `build.js` recopiée dans `build.log` (`tee`, `set -o pipefail` : le code
  de sortie reste celui de build.js) ; étape `if: always()` : durée (horodatage avant / après), issue de l'étape, **départements en
  échec** lus dans le récapitulatif (`[1h02m03s] ÉCHEC <dep> : <erreur>` ; le test reconstruit l'horodatage avec la fonction `hms`
  extraite de build.js et vérifie que build.js écrit toujours ces lignes) → résumé du job + `resume-groupe-<id>.json` (artefact
  `resume-<id>`, 7 jours, `overwrite: true` pour « Re-run failed jobs »).
- **Le suivi ne bloque jamais la publication** : toutes les étapes de résumé et l'envoi des artefacts de résumé sont en
  `continue-on-error: true` ; le job `resume` n'entre pas dans la condition de l'alerte.
- **Job `resume`** (après tous les groupes, `if: always()` dès que le plan a réussi) : tableau unique Groupe / Départements /
  Durée / Issue / Départements en échec, puis la liste des départements en échec. Groupe annulé ou expiré sans résumé : signalé.
- **Job `publier`** (après le garde-fou, aussi quand il refuse la publication) : version du format (et attendue si différente,
  répartition des versions des fichiers), date de génération, période DVF, communes (meta.json / fichiers), départements, **ventes**
  retenues (appartements, maisons), **% des ventes rattachées à un IRIS** dans les communes découpées, part des IRIS publiés.
- Texte issu des journaux échappé (`|`, `<`, `>`, retours à la ligne) avant d'entrer dans le tableau Markdown.

### Alerte : issue créée si l'exécution planifiée échoue

- Job `alerte` : `needs` de tous les jobs, `if: always() && github.event_name == 'schedule' && (verifier, plan, build ou publier
  en failure ou cancelled)`.
  Un lancement manuel en échec n'ouvre pas d'issue (suivi par la personne qui l'a lancé).
- **Déduplication** : liste des issues ouvertes (`gh issue list --state open --limit 500`, pas l'index de recherche qui peut avoir du
  retard) filtrée sur le **titre exact** « Données DVF par commune : échec du contrôle mensuel » → si elle existe, **commentaire**
  avec le lien de l'exécution ; sinon `gh issue create`. Pas d'étiquette (une étiquette absente ferait échouer `gh issue create`).
- **Permissions** : le workflow reste `contents: read` ; seul `alerte` reçoit `issues: write` (et rien d'autre ; `publier` garde
  seul `contents: write`). Pas de checkout dans ce job ; le corps de l'issue ne contient que des valeurs de GitHub (URL de
  l'exécution, résultats des jobs) passées par l'environnement, jamais interpolées dans le script. Prérequis : Issues activées sur
  le dépôt (sinon le job échoue, visible dans l'exécution).
- Non essayé en ligne (consigne : aucun workflow lancé) ; YAML relu et chargé avec js-yaml (structure, `needs`, permissions).

## Sonde « fraîcheur » — `js/fraicheur.js` (chargée par index.html)

- `fraicheurDiagnostic(meta, maintenant, { versionAttendue, maxJours, maxJoursGenere })` (pure) → `{ etat: "inconnu" | "ok" |
  "alerte", reference: "verifie" | "genere" | null, ageJours, alertes: [{ code: "perime" | "version" | "illisible", message }] }`.
- **Écart à la demande initiale (45 jours depuis `genere`), après revue (M2)** : `genere` ne change qu'à une reconstruction (geo-dvf
  modifié, ≈ 2 fois par an, ou format changé). Deux références :
  - **`verifie`** (date du dernier contrôle mensuel réussi) : seuil de **45 jours** (un contrôle du 1er manqué) ;
  - à défaut, **`genere`** : seuil de **240 jours** (cadence semestrielle de geo-dvf + un contrôle + marge).
- Version : `meta.v` ≠ `FRAICHEUR_VERSION_ATTENDUE` (= 4, égalité avec `FORMAT_VERSION` vérifiée par le test). Dates en jours
  entiers UTC ; date impossible → « illisible » ; `verifie` illisible → repli sur `genere`. meta.json absent : rien.
- `fraicheurInit()` (DOM) : lit `data/communes/meta.json` (`cache: "no-cache"`) et insère une seule fois
  `<p id="fraicheur" class="hint warn" role="status">` en tête du pied de page `#pied`. Exécutée au chargement du script (`defer` :
  document déjà analysé), sinon au `DOMContentLoaded`.
- **Intégration** : `<script src="js/fraicheur.js" defer></script>` juste après `js/router.js` dans index.html (tous les scripts
  sont en `defer`, imposé par `tests/chargement.test.js` ; même origine : CSP inchangée ; empreinte `?v=` ajoutée à la publication
  par `scripts/site/empreintes.js` comme pour les autres scripts). Avec les données en ligne (v4, générées le 01/12/2026) : silencieuse.
  Amélioration possible : `piedInit` (router.js) et `fraicheurInit` lisent tous deux meta.json ; les réunir en une seule lecture.

### Publication de `meta.verifie` — `scripts/communes/verifie.js`

- `marquer <meta.json> [date]` : `verifie` = date du jour (UTC). Appelé (1) par le job **`marquer`** de donnees-communes.yml
  (`needs: verifier`, seulement si le contrôle mensuel a réussi **sans rien de neuf**, `changed == 'false'`) : asset `meta.json` de
  la release remplacé (`gh release upload --clobber`, 3 essais). Job séparé, seul à recevoir `contents: write`, checkout sans
  identifiants conservés : `verifier`, qui lit des réponses externes, reste en lecture seule ; l'archive n'est pas touchée ; un échec
  déclenche l'alerte. (2) Par le job `publier`, juste avant de créer l'archive (meta de l'archive et asset meta.json : `verifie` =
  jour de la publication ; envoi de meta.json désormais aussi en 3 essais, sans quoi le contrôle suivant reconstruirait tout). Une
  exécution manuelle partielle (`deps`) marque aussi `verifie` (comme elle avance `genere`) : sens « dernière publication ou
  dernier contrôle réussi ».
- `reporter <meta du site> <meta de la release>` : dans publier-site.yml, après l'extraction de l'archive, `verifie` de l'asset est
  reporté dans `_site/data/communes/meta.json` **seulement** pour la même génération (même `genere` et même `v`), date valide, pas
  antérieure à `genere` et plus récente que celle déjà présente. Facultatif : asset absent ou illisible → `::warning::`, publication
  inchangée. « Publier le site » est déclenché à la fin de « Données DVF par commune » (workflow_run, succès) : la date du contrôle
  arrive donc en ligne le jour même ; publier-site a aussi son propre cron mensuel (le 2), qui reporte la même date.
- Effet : un contrôle mensuel qui échoue (ou n'a plus lieu) est signalé sur le site au bout de 45 jours ; l'issue d'alerte du
  workflow le signale dès le premier échec.
- Tests : `tests/communes-verifie.test.js` (marquer, reporter et ses refus, ligne de commande, lecture par la sonde, présence des
  étapes dans les deux workflows).

## Tests et vérifications

- Fusion de main (avance rapide : main contenait déjà la branche) : PR #22 (defer, empreintes, extraits d'encadrement), #23, #24.
- `node --test tests/*.test.js` : **711/711** (1 test en ligne ignoré, préexistant : `DPEF_VERIF_SRI=1`). `node scripts/extension/sync.js --check` : à jour.
- `node scripts/qa/ui.js` (Chromium 1243 local, playwright-core 1.66) : **68/68**, 5 exécutions consécutives après réenregistrement
  complet (données v4 en ligne, nouveaux appels). Ajouts : extrait d'encadrement lu (`index.json`, `lille.json`) sans télécharger
  `loyers-reference.csv` ni `zonages.geojson` ; contexte « extrait absent » : 404 de `data/encadrement/index.json` tolérée
  explicitement (et exigée), repli sur la source vérifié ; bandeau « J'ai une annonce » (étape 1, puis « trouver le DPE ») ; menu
  Outils pro (fermé, ouvert avec aria-expanded, refermé ; Passoires ouvre le bloc de la vue Commune) ; mode simple par défaut,
  mode détaillé (blocs « Détails » de l'onglet Marché dépliés), retour ; sonde de fraîcheur silencieuse (meta v4).
- Extraits servis par la suite : `construire` de `scripts/encadrement/extraits.js` (mêmes fonctions que la publication) appliqué aux
  fixtures Loyer Conforme, datés du jour (l'index n'atteint jamais les 45 jours du navigateur), minimum d'un territoire (fixtures
  réduites à Lille).
- `scripts/extension/essai-navigateur.js` : 75/75 (deux exécutions) après correction de l'instabilité.
- `web-ext lint` du paquet Firefox : 0 / 0 / 0 avec `--warnings-as-errors`.
- YAML (3 workflows) chargé avec js-yaml et relu ; étape modifiée de publier-site.yml vérifiée par `bash -n`.
- Revue indépendante de cette adaptation : aucun BLOQUANT ni MAJEUR. Corrigés : envoi de meta.json en 3 essais (job `marquer` et
  job `publier`) ; jeton en écriture limité au job `marquer` ; la suite attend la fin du diagnostic de la sonde
  (`#pied[data-fraicheur]`, posé par `fraicheurInit`) avant de vérifier l'absence d'avertissement. Non corrigés (NIT) : extraits
  générés avec l'horloge du poste Node (fuseau éventuellement différent d'Europe/Paris : décalage d'un jour possible autour de minuit,
  sans effet hors d'une limite de millésime) ; `verifie.js marquer` sur un fichier absent sort par une pile d'exception (l'étape
  échoue bien) ; en exécution partielle, la `source` de meta.json fusionné vient des parties nouvelles (hors de ce lot, à vérifier).

## Revue indépendante

Relecteur distinct, en lecture seule (fiabilité des tests UI, workflows, permissions, secrets). Aucun BLOQUANT.

| Constat | Correction |
|---|---|
| M1 : départements en échec jamais détectés (horodatage réel `[1h02m03s]`, test au format inventé `[01:02:03]`) | Motif corrigé ; test fondé sur la fonction `hms` de build.js et sur ses lignes réelles |
| M2 : fausses alertes de la sonde (genere ne bouge qu'à une reconstruction) | Références `verifie` (45 j) / `genere` (240 j) ; suite proposée pour publier `verifie` |
| M3 : une étape de résumé en échec empêchait la publication | `continue-on-error` sur les étapes de suivi ; `resume` hors de la condition d'alerte |
| M4 : réponse « voisine » acceptée en silence | Échec de la suite |
| m1 : CORS toujours ouvert | En-tête réel enregistré et rejoué ; fetch / XHR sans CORS → échec |
| m2 : erreurs tardives non vérifiées ou mal imputées | `networkidle` par parcours ; contrôle avant fermeture des contextes |
| m3 : pas de capture sur un KO sans exception | Capture dès qu'une vérification du parcours échoue |
| m4 : artefact `resume-N` en conflit à la relance | `overwrite: true` |
| NIT : flux de lecture du serveur sans gestionnaire d'erreur | Ajouté |

Contre-vérification par un second relecteur (lecture seule) : M1, M3, M4, m1, m3, m4 corrigés ; M2 corrigé pour les fausses
alertes (règle des 45 jours inactive tant que `verifie` n'est pas publié : un contrôle mensuel en échec est signalé par l'**issue**
du workflow, pas par la sonde du site, qui ne le verrait qu'après 240 jours) ; m2 partiel → nouveau MINEUR (attente `networkidle`
sans effet après un changement de hash, entrée de journal perdue entre deux parcours) corrigé : compteur de requêtes en vol et
lecture du journal depuis la dernière position ; 5 exécutions vertes ensuite. NIT non corrigés : requêtes « preflight » CORS non
vérifiées ; à l'enregistrement, une même URL chargée sans puis avec en-tête Origin garde l'`acao` de la dernière réponse (aucun cas
dans les fixtures actuelles).

**Non corrigés** : m5 — le nouvel essai du clic de l'essai d'extension couvre les erreurs CDP (nœud détaché), pas un redessin entre
le calcul de la position et le clic souris (le clic tomberait à côté, l'attente de 120 s échouerait) : job non bloquant, à reprendre
si l'instabilité réapparaît (clic par `DOM.resolveNode` + `Runtime.callFunctionOn`). NIT : le serveur local sert toute la racine du
dépôt (boucle locale seulement) ; quelques `verifier(true, …)` sont des jalons ; playwright-core 1.65.1 (CI) non essayé localement
(1.66 alpha ici) — à confirmer au premier passage en CI.

→ Preflights, `acao` à l'enregistrement, m5 et playwright-core 1.65.1 : traités depuis (section suivante).

## Suivi : preflights CORS, enregistrement avec Origin, m5 (branche `fix/tests-ui-cors`)

- **Preflights CORS** : quand les requêtes sont interceptées, Playwright répond lui-même aux requêtes OPTIONS préalables (code de
  `crNetworkManager` : `Access-Control-Allow-Origin` = origine, méthodes et en-têtes demandés acceptés), sans que la route ni la page
  ne les voient ; or la plupart des API appelées (ADEME, Géoplateforme, tabular-api, Loyer Conforme…) n'y répondent pas en
  production. La suite relève donc, indépendamment : (1) la méthode et les en-têtes posés par la page sur chaque requête externe
  (`R.raisonsPreflight` : méthodes GET / HEAD / POST, en-têtes « CORS-safelisted » de Fetch avec leurs contraintes de valeur ;
  en-têtes posés par le navigateur ignorés : noms interdits, `sec-*`, `proxy-*`, `user-agent`) ; (2) les preflights réellement émis
  par Chromium (session CDP par page, `Network.requestWillBeSent` de type `Preflight`). Toute requête non simple vers un domaine tiers
  hors de `R.PREFLIGHTS_PREVUS` (vide ; une entrée prévue doit aussi être observée) fait échouer la suite. Une **sonde** (fetch avec
  en-tête `X-Sonde` vers un hôte fictif, depuis une page sans CSP) vérifie que les deux relevés détectent bien un preflight.
  Contre-essai : en-tête `X-Test` ajouté à la recherche ADEME (`js/search.js`) → 2 KO (relevé des en-têtes et preflight CDP).
- **Contrôle statique** `tests/cors-simple.test.js` : analyse lexicale de `js/*.js` et des scripts en ligne des pages HTML
  (commentaires et chaînes masqués) : objets `headers: { … }` (y compris passés indirectement, ex. `cacheFetchText(…, { init })`),
  clés `method:`, `setRequestHeader`, `new Headers` ; seuls les `fetch` vers une URL relative (même origine) sont exemptés. Cas
  construits vérifiés (détection, exemptions, commentaires et chaînes ignorés) ; contre-essai : même en-tête `X-Test` → échec
  « js/search.js ligne 219 : en-tête X-Test ». Le code de l'extension n'est pas concerné (requêtes du service worker, autorisées
  par les permissions d'hôte, hors CORS).
- **Enregistrement avec / sans Origin** : `ajouterEntree` (scripts/qa/reseau.js) ne remplace plus la réponse à une requête avec
  Origin (fetch / XHR, ou en-tête Origin présent) par celle d'une requête sans Origin à la même URL (image, script sans
  `crossorigin`, téléchargement Node des fichiers Loyer Conforme) : l'`acao` retenu est celui que CORS juge, quel que soit l'ordre.
  Tests unitaires des quatre ordres. Réenregistrement complet essayé (`--enregistrer`, 69/69, 70 réponses, aucun `acao` changé),
  fixtures non modifiées dans la branche.
- **m5** (`scripts/extension/essai-navigateur.js`) : `cliquer` vérifie juste avant le clic souris que le point visé appartient
  à la cible (`DOM.getNodeForLocation`, puis appartenance par `Runtime.callFunctionOn` à travers les racines fantômes) ; sinon
  « cible déplacée » et nouvel essai (3 au plus), la cible étant redésignée en relisant le panneau. Appliqué à tous les clics du
  panneau (Analyse complète, section Investir, apport, époque, Ouvrir dans Investir, Autoriser…). Le clic souris réel est gardé
  (focus des champs, sommaire `<details>`) ; reste un écart de quelques millisecondes entre la vérification et le clic.
- **Revue indépendante** (lecture seule, adversariale) : aucun BLOQUANT ni MAJEUR. Corrigés : expressions régulières littérales
  reconnues par l'analyse lexicale (une classe `[&<>"]` ou un `\//` final masquait la suite de la ligne) ; affectations
  `x.headers = …`, `x.method = …`, `x["headers"] = …` relevées ; `priority` retiré des en-têtes ignorés (faux négatif) ; limite
  Fetch de 1024 octets cumulés appliquée ; polices comptées « avec Origin » et commentaire corrigé (Origin pas toujours présent dans
  les en-têtes provisoires) ; `cliquer` essaie aussi le centre de chaque fragment (`DOM.getContentQuads`) avant « cible déplacée »,
  nomme le nœud touché et libère ses objets CDP. Non corrigés (NIT, documentés) : session CDP par page aveugle aux workers et
  fenêtres ouvertes par la page (aucun aujourd'hui ; la route du contexte voit quand même leurs en-têtes) ; un preflight CDP vers
  un hôte de `PREFLIGHTS_PREVUS` est accepté quelle qu'en soit la raison (liste vide ; la route reste précise par raison) ; seuls
  les appels nommés `fetch(` vers une URL relative sont exemptés du contrôle statique (un alias, ou une clé `headers:` / `method:`
  sans rapport avec le réseau, produirait un faux positif, prudent) ; attente active de 5 s de la sonde.
- **Essais** (Chromium 1243, playwright-core **1.65.1**, version de la CI) : `node scripts/qa/ui.js` **72/72**, 6 exécutions ;
  `node scripts/extension/essai-navigateur.js` **75/75** (réseau réel, 2 exécutions) ; `node --test tests/*.test.js` : 716 tests, 715 réussis,
  1 ignoré (préexistant, `DPEF_VERIF_SRI=1`) ; `node scripts/extension/sync.js --check` : à jour.

## Textes à reporter

### docs/recommandations-2026-12-01.md

- Ligne **A13** → statut : `✅ tests d'interface (scripts/qa/ui.js, tests-ui.yml, PR #…) · ⬜ modules ES + esbuild : évalués, non migrés (voir docs/lots/qa-tests-ui-pipeline.md)`.
- Ligne **A14** → statut : `✅ résumé de job et alerte par issue (donnees-communes.yml), sonde de fraîcheur js/fraicheur.js branchée, date du dernier contrôle meta.verifie publiée (PR #…)`.
- Suivi, « Actions de l'utilisateur » : remplacer la ligne `npx web-ext lint -s extension, captures des magasins` par
  `Captures des magasins (extension/STORE.md) | #18 | Utilisateur` (le lint du paquet Firefox est désormais fait en CI, sans avertissement).
- Suivi, constats ouverts : remplacer la dernière ligne par
  `| Performance (defer, empreintes de version, précalcul de l'encadrement) ; modules ES + esbuild (évalués : 5 à 8,5 j, recommandation : A8 sans modules puis bundle de publication seulement) | A8, A13 | ⬜ |`
  et ajouter `| Essai réel de l'extension en CI : réseau réel vers les API publiques, job non bloquant ; alerte du pipeline non essayée en ligne (premier échec planifié à surveiller) | A13, A14 | ⬜ |`.
- Notes de lot (phrase d'introduction du Suivi) : ajouter `[tests d'interface et pipeline](lots/qa-tests-ui-pipeline.md)`.

### README.md (section développement / tests)

> **Tests d'interface** : `PLAYWRIGHT_CORE=<chemin de playwright-core> [CHROMIUM=<exécutable>] node scripts/qa/ui.js` — Chromium,
> site servi en local, réseau entièrement simulé par les fixtures `tests/fixtures/ui/` (réenregistrement :
> `node scripts/qa/ui.js --enregistrer`). Lancés sur chaque PR par `.github/workflows/tests-ui.yml`, avec `web-ext lint` du paquet
> Firefox et l'essai réel de l'extension (non bloquant).
>
> **Données par commune** : chaque exécution de « Données DVF par commune » publie un résumé (durée et départements en échec par
> groupe, communes, ventes, part des ventes rattachées à un IRIS, version du format) ; un échec du contrôle mensuel planifié ouvre
> (ou commente) l'issue « Données DVF par commune : échec du contrôle mensuel ». Le site avertit en pied de page si les agrégats
> ne sont plus à jour (45 jours après le dernier contrôle mensuel publié, sinon 240 jours après la génération) ou ne sont pas au format attendu (`js/fraicheur.js`).

### ROADMAP.md

- `A13 — tests d'interface : fait (Playwright, réseau simulé, CI). Modules ES + esbuild : évalué, reporté (A8 sans modules d'abord).`
- `A14 — résumé de job, alerte par issue, sonde de fraîcheur : fait (sonde branchée, meta.verifie publiée).`
