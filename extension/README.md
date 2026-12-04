# Extension navigateur DPE Finder (Chrome, Firefox)

**Objectif unique : aider à analyser l'annonce immobilière que vous consultez.** L'extension lit la page que vous consultez ; aucune
donnée n'est envoyée au portail ni à un tiers autre que les API publiques listées plus bas. Leboncoin, SeLoger et PAP sont cités
nommément pour désigner les sites pris en charge (marques de leurs propriétaires ; aucun logo, aucune affiliation). Fiche des magasins
d'extensions, justification des autorisations et notes pour les relecteurs : [STORE.md](STORE.md).

Sur une annonce de vente **Leboncoin**, **SeLoger** ou **PAP** que vous consultez, un panneau (en bas à droite, repliable) affiche :

- **l'annonce lue** (prix, surface, pièces, type, DPE et GES avec leurs valeurs, commune) et la source de chaque donnée
  (données de la page, données structurées, affichage, texte de l'annonce) ; « Lecture partielle : le site a peut-être changé de
  format » si la source structurée attendue manque sur une page chargée directement (adaptateur dégradé, compteur local dans le menu) ;
- juste dessous, si vous l'activez (fonction facultative, **désactivée par défaut**), les **DPE officiels probables** : les 1 à 3 DPE
  de la base ADEME « DPE Logements existants » (la même que le site) les plus proches de l'annonce, avec adresse du DPE, date,
  étiquettes, surface, consommation, émissions et niveau de confiance du site (« Très probable », « Probable », « Peu probable »,
  « meilleure correspondance », ex aequo signalés), un bouton « Voir la fiche » (`#/bien/<n°>`) et « Voir tous les résultats »
  (`#/dpe?…`, comme le bouton « Retrouver le DPE de ce bien »). Requête et classement du site (`buildParams`, `rowMatchesForm`, `prep` →
  `scoreDpe` / `confidence`, `srchMeilleur`) recopiés dans `lib/recherche.js` ; voir `core/dpe.js`. Étiquette énergie meilleure que
  la classe GES (« énergie D, GES E », incohérent depuis juillet 2021) : recherche sur la classe GES, incohérence signalée dans le bloc ;
  l'étiquette lue est normalisée une fois à la lecture (`extNettoyer`, fonction `etiquetteAnnonce` de `js/rules.js`) : étiquette réelle E
  pour la comparaison au marché, les badges et le lien Investir, lettre affichée D gardée et montrée (« D affichée, E réelle (GES E) ») ;
- l'**écart du prix au m² à la médiane des ventes DVF**, toujours nommé : « −12 % vs médiane commune » (toute la commune), avec la
  moitié centrale des ventes (25 % – 75 %) et la position par rapport à elle, à partir des agrégats publiés avec le site
  (`data/communes/…`, formats v2 à v4 ; ventes rattachées à un DPE, prix actualisés ; à défaut ventes des 24 derniers mois), ajustée
  selon l'étiquette DPE avec les règles du site (écart à surface et quartier comparables du format v4, significatif seulement ;
  corrélation, pas un effet causal ; pas d'ajustement avec un fichier antérieur à v4) ; et, si l'annonce est placée à la rue près, que le
  fichier de la commune (v3 ou plus) a des prix par quartier et que la fonction facultative « Comparer au quartier » est activée,
  « −8 % vs médiane quartier » (quartier IRIS de l'INSEE trouvé par la Géoplateforme de l'IGN à partir de la position arrondie) ;
  avec ses limites (honoraires, état du bien : **pas une expertise**) ;
- **l'historique vu sur votre ordinateur** : prix à chaque visite, baisse cumulée (€ et %), « en ligne depuis N jours » (date de
  1re publication donnée par le portail, sinon date de votre 1re visite), annonce **remontée** (date de mise à jour ou d'indexation
  éloignée de la date de publication), ancien prix affiché par le portail ;
- les **republications probables** : une autre annonce déjà vue avec la même empreinte DPE forte (étiquettes énergie et GES,
  consommation, émissions, surface arrondie, code postal) → « probablement le même bien, déjà vu le … sous l'annonce … à … € » (avec
  la réserve des lots identiques d'un immeuble neuf) ; empreinte faible (étiquette, type, surface à ±1 m², code postal, sans valeurs)
  → « bien similaire… ce peut être un autre bien » ;
- si vous l'activez (case du menu, **désactivée par défaut**), la **vente probable** du bien (annonce suivie placée à la rue près par le portail) : « vendue probablement le JJ/MM/AAAA à X €
  (−Y % par rapport au dernier prix affiché) », correspondance probable avec un niveau de confiance, ou « plusieurs ventes
  compatibles » (lots semblables), avec un lien vers l'onglet Estimer du site centré sur la vente. Recherche dans DVF (même source que
  le site) au plus une fois par semaine et par annonce, à partir de 4 mois après la publication (DVF est publié avec environ 6 mois
  de retard, par mises à jour semestrielles), refaite au bout de 30 jours si rien n'est trouvé, jusqu'à 18 mois après la dernière
  visite ; voir `core/dvf.js` ;
- une section repliable **« Investir »** (fonction facultative ; données demandées seulement à son ouverture) : loyer d'annonce estimé charges comprises
  (Carte des loyers de l'ANIL, API tabulaire de data.gouv.fr), plafond de l'encadrement des loyers hors charges si la commune est
  encadrée (fichiers Loyer Conforme, ODbL : zone trouvée par la position de l'annonce si elle est précise, sinon fourchette des zones ;
  époque de construction lue sur l'annonce, sinon fourchette ou choix ; arrêté en vigueur ou échu, statut juridique daté), rendements
  brut et net, cash-flow avant impôt avec hypothèses éditables (apport, taux, durée, charges, taxe foncière ; défauts datés du site),
  bouton **« Ouvrir dans Investir »** (`#/investir?…` prérempli). Voir [docs/lots/ext-renta-panneau.md](../docs/lots/ext-renta-panneau.md) ;
- en haut du panneau, juste après « Annonce lue » (visibles sans défiler), un bouton **« Retrouver le DPE de ce bien »** (recherche
  des DPE de l'ADEME avec les critères de l'annonce, `#/dpe?loc=…&surf=…&conso=…`) et, à côté, un bouton **« Estimer »**
  (`#/estimer?…&prix=…`, adresse à préciser), ouverts dans un nouvel onglet. Panneau replié, « Retrouver le DPE de ce bien » reste
  dans l'en-tête. Sans code postal lu sur l'annonce, il est affiché désactivé, avec la raison (panneau déplié seulement).

Sur une **page de résultats** de recherche immobilière (Leboncoin : `/recherche` sans catégorie ou catégorie 9,
`/c/ventes_immobilieres…`, `/cl/ventes_immobilieres…` ; SeLoger : `/classified-search`, `/list.htm`, `/recherche/achat/…`,
`/immobilier/achat/…`), chaque annonce de vente affichée reçoit, sous sa carte, des **badges** discrets :

- **écart à la médiane de la commune** : « −12 % vs médiane commune », « +8 % vs médiane commune » ou « données insuffisantes »,
  couleur selon la position par rapport à la moitié centrale des ventes (sous / dans / au-dessus), avec la même référence que le
  panneau (`mkVerdict` : médiane DVF de toute la commune). Toujours à l'échelle de la commune : les cartes des listes ne donnent pas
  de position précise, et une requête par carte vers la Géoplateforme ferait une rafale ; pas de quartier IRIS dans les badges. Sans
  ajustement DPE, sauf si l'étiquette figure dans les données de la liste (alors ajustement comme le panneau). Infobulle et texte pour
  lecteur d'écran : écart nommé, position, fourchette 25 % – 75 % de la commune, nombre de ventes, pas une expertise ;
- **historique** : « suivie », « baisse −5 000 € depuis le … » (1er prix vu comparé au prix affiché dans la liste), « vue sous une
  autre annonce » (empreinte DPE forte : en pratique indisponible dans les listes actuelles, qui ne donnent ni consommation ni émissions). L'historique est seulement consulté, jamais complété.

Option « Badges dans les résultats de recherche » dans le menu (activée par défaut, appliquée sans recharger les onglets).

Le menu de l'extension (icône) liste les annonces suivies (baisses, ancienneté), permet d'en supprimer une, de tout effacer,
d'exporter ou d'importer l'historique (fichier JSON local), affiche le compteur local des lectures partielles et regroupe les
**fonctions facultatives** (DPE probables, quartier IRIS, section « Investir », recherche de la vente) : chacune ne fonctionne qu'une fois cochée,
ce qui demande au navigateur l'accès au service concerné (`permissions.request`, dans le gestionnaire du clic) ; décocher le retire
(`permissions.remove`). Le panneau, qui ne peut pas demander d'autorisation (script de contenu), propose un bouton qui ouvre ce menu
dans un onglet (`popup.html?onglet=1&demande=…`) ; une fois l'accès accordé, le service worker prévient les onglets des portails
(`permissions.onAdded`) et le panneau se complète sans rechargement.

## Principes

- **Seulement la page que vous consultez.** Aucune requête vers les portails (ni page, ni API, ni `/_next/data`), aucun chargement
  d'autres pages de résultats, aucun export massif : l'extension lit ce que votre navigateur a déjà affiché (page d'annonce, ou
  annonces visibles d'une page de résultats pour les badges, sans rien en conserver).
- **Tout en local.** Historique dans `storage.local` (2 000 annonces au plus, les moins récemment vues purgées ; 40 changements de
  prix par annonce) ; ni description, ni photo, ni titre conservés ; position seulement si le portail la donne à la rue près,
  arrondie à ≈ 100 m. Aucun serveur propre, aucune base partagée.
- **Deux requêtes vers des données publiques**, depuis le service worker : `geo.api.gouv.fr` (code postal → code INSEE, sauf
  arrondissements de Paris, Lyon et Marseille déduits du code postal) et `scarlaty.github.io/dpe-finder/data/communes/<dep>/<insee>.json`
  (agrégats de la commune, gardés 7 jours en cache ; un extrait d'une version précédente, sans quartiers, est relu).
- **Fonctions facultatives** (`optional_host_permissions`, accordées dans le menu, vérifiées par `permissions.contains` avant chaque
  requête ; sans autorisation, aucune requête) :
  - DPE probables : `data.ademe.fr/data-fair/api/v1/datasets/dpe03existant/lines` (API de l'ADEME, la même que le site) ; seulement
    les critères de l'annonce (code postal, type, plages de surface, de consommation et d'émissions, étiquettes), jamais son adresse sur
    le portail, son identifiant, son prix ni sa position ; GET sans en-tête ajouté (requête « simple »), sans cookie ni Referer ; une
    recherche par annonce ouverte, pages de 500 DPE comme le site (page suivante seulement si le filtre côté client en garde moins de
    20, 3 pages au plus ; curseur `after` de `next` repris sur l'adresse autorisée), requêtes sérialisées et espacées d'au moins 1 s,
    résultat réduit (3 DPE) gardé 24 heures dans `storage.local` sous les critères (50 recherches au plus, effacé par « Tout effacer »
    ou le retrait de l'autorisation) ;
  - quartier IRIS : `data.geopf.fr/wfs/ows` (WFS de la Géoplateforme, couche `STATISTICALUNITS.IRIS:contours_iris`, filtre
    `INTERSECTS(geometrie,POINT(lat lon))` sur la position arrondie à 3 décimales, propriétés code / nom / type seulement, aucune
    géométrie) ; une requête par annonce ouverte placée à la rue près dont la commune a des prix par quartier, réponses gardées en
    mémoire une heure ;
  - section « Investir », seulement si elle est ouverte (ou laissée ouverte) : `tabular-api.data.gouv.fr` (code INSEE → loyer
    d'annonce de la Carte des loyers) et `loyerconforme.com` (fichiers publics de l'encadrement ; les gros fichiers seulement pour une
    commune encadrée, filtrés au territoire, jamais stockés bruts) ; la position de l'annonce reste dans le navigateur ;
  - recherche de la vente (case du menu, **décochée par défaut**, et autorisation) : `apicarto.ign.fr` (rectangle de ≈ 500 m autour
    de la position arrondie → sections cadastrales) et `app.dvf.etalab.gouv.fr` (commune + section, 4 sections au plus), par lots de 3
    annonces au plus espacés de 6 heures au moins, 1,5 s entre deux requêtes. Retirer l'autorisation (menu ou navigateur) décoche la
    case.

  Voir [PRIVACY.md](PRIVACY.md), publiée sur https://scarlaty.github.io/dpe-finder/confidentialite.html.

## Installation (mode développeur)

Pour les utilisateurs : paquets prêts à installer et guides pas à pas (Chrome, Edge, Firefox) sur la page
https://scarlaty.github.io/dpe-finder/extension.html (`extension.html`). Depuis les sources :

**Chrome, Edge, Brave** : `chrome://extensions` → activer le « Mode développeur » → « Charger l'extension non empaquetée » →
choisir le dossier `extension/`. Chrome signale deux clés inconnues (`background.scripts`, `browser_specific_settings`, utiles à
Firefox) : avertissements sans conséquence ; le paquet Chrome (`dist/extension-chrome.zip`) ne les contient pas.

**Firefox 140 ou plus** : `about:debugging#/runtime/this-firefox` → « Charger un module complémentaire temporaire » → choisir
`extension/manifest.json` (l'extension disparaît au redémarrage de Firefox). Les hôtes obligatoires (`host_permissions`) sont
accordés à l'installation du module temporaire, sans action de l'utilisateur (mesuré sous Firefox 161, `scripts/extension/essai-firefox.js`) ;
s'ils sont retirés ensuite (about:addons → Permissions, ou bouton Extensions de la barre d'outils), le panneau n'apparaît plus sur le
portail concerné et le menu de l'extension affiche un bouton « Accorder l'accès ».

**Paquets** : `node scripts/extension/pack.js` → `dist/extension-chrome.zip` et `dist/extension-firefox.zip` (dossier ignoré par
git ; un manifeste adapté à chaque navigateur ; le paquet Chrome sert aussi à Edge). À chaque publication du site, le workflow
`publier-site.yml` les génère et `scripts/extension/publier.js` les copie dans `telechargements/` sous
`dpe-finder-extension-<chrome|firefox>-<version>.zip` et `dpe-finder-extension-<chrome|firefox>.zip` (lien permanent). En changeant
`version` dans `manifest.json`, mettez à jour `extension.html` (version et liens : un test et le workflow le vérifient). Contrôle AMO facultatif : `npx web-ext lint -s extension`.

## Autorisations

| Autorisation | Type | Pourquoi |
|---|---|---|
| `storage` | obligatoire | historique local, préférences (panneau replié, badges des résultats, recherche de la vente DVF), cache des communes, compteur des lectures partielles |
| `https://www.leboncoin.fr/*`, `https://www.seloger.com/*`, `https://www.pap.fr/*` | obligatoire | lire la page d'annonce affichée ; suivre la navigation interne (l'URL change sans rechargement) |
| `https://geo.api.gouv.fr/*` | obligatoire | code postal → code INSEE de la commune |
| `https://scarlaty.github.io/dpe-finder/*` | obligatoire | agrégats DVF de la commune publiés par le site DPE Finder |
| `https://data.ademe.fr/data-fair/api/v1/datasets/dpe03existant/*` | facultative | DPE officiels probables : critères de l'annonce → DPE de la base ADEME (même API que le site) |
| `https://data.geopf.fr/wfs/*` | facultative | quartier IRIS de la position arrondie de l'annonce (Géoplateforme de l'IGN) |
| `https://tabular-api.data.gouv.fr/*` | facultative | section « Investir » : loyer d'annonce de la commune (Carte des loyers ; code INSEE envoyé) |
| `https://loyerconforme.com/*` | facultative | section « Investir » : fichiers publics de l'encadrement des loyers (aucune donnée de l'annonce envoyée) |
| `https://apicarto.ign.fr/*` | facultative | sections cadastrales autour de la position arrondie d'une annonce suivie (recherche de la vente) |
| `https://app.dvf.etalab.gouv.fr/*` | facultative | ventes DVF de ces sections (même API que le site) |

Les navigateurs ignorent le chemin d'une autorisation d'hôte (`/dpe-finder/*`, `/wfs/*` valent pour tout l'hôte) : la restriction
effective vient de la CSP des pages de l'extension (`connect-src https://scarlaty.github.io/dpe-finder/ https://data.geopf.fr/wfs/ …`,
qui s'applique aussi au service worker) et du code (adresses fixes). Pas de `tabs`, `webNavigation`, `scripting`, `<all_urls>`, ni
ressource exposée aux pages (`web_accessible_resources`). Firefox (128 ou plus pour `optional_host_permissions` ; l'extension exige
140) : `data_collection_permissions` déclare `websiteContent` (code postal, code INSEE, section cadastrale, position arrondie et
critères DPE de l'annonce envoyés à des API publiques).

## Fonctionnement

| Fichier | Rôle |
|---|---|
| `manifest.json` | MV3 commun Chrome / Firefox (`background.service_worker` pour Chrome, `background.scripts` pour Firefox) |
| `bg.js` | service worker : seul à écrire l'historique (écritures sérialisées), seul à appeler le réseau ; messages du panneau et du menu ; `tabs.onUpdated` (changement d'URL d'un portail) |
| `store.js` | historique : enregistrement d'une vue, purge, résumé (baisses, ancienneté, remontée), rapprochements, export / import validés |
| `core/annonce.js` | modèle commun, fusion des sources champ par champ (JSON > JSON-LD > affichage > texte), dates (jour civil à Paris), commune, empreintes, liens vers le site |
| `core/marche.js` | comparaison avec la commune et le quartier IRIS (`mkVerdict`, `mkVerdictIris`, libellés `mkEcartTexte` « vs médiane commune / quartier » ; fonctions du site recopiées dans `lib/site.js`) |
| `core/renta.js` | section « Investir » : loyer, plafond d'encadrement, rendements, cash-flow, lien `#/investir` (fonctions du site recopiées dans `lib/investir.js` et `lib/encadrement.js`) |
| `bg-investir.js` | arrière-plan de la section « Investir » : API tabulaire, fichiers Loyer Conforme, caches (filtrats du territoire seulement), zone calculée localement |
| `content/investir.js` | section « Investir » du panneau (`<details>`, hypothèses éditables, textContent uniquement) |
| `core/dpe.js` | DPE probables (arrière-plan) : critères (`dpeCriteres` = critères du lien « voir tous les résultats » + tolérances par défaut du formulaire), adresse de la requête (`buildParams` du site, pages de 100, champs utiles), classement (`dpeClasser` : filtre, score, confiance et meilleure correspondance du site, ex aequo, 3 premiers) |
| `bg-dpe.js` | arrière-plan des DPE probables : autorisation, requêtes sérialisées et espacées, pages suivantes sur la même API seulement, cache 24 h |
| `content/dpe.js` | bloc « DPE officiels probables » du panneau (sous l'annonce lue), bouton d'autorisation, liens vers la fiche et vers tous les résultats |
| `lib/recherche.js` | **copie générée** (`sync.js`) d'extraits de `js/core.js`, `js/rules.js` et `js/search.js` (requête ADEME, filtre, score, confiance, `srchMeilleur`) ; arrière-plan seulement |
| `content/adapters/lbc.js` | Leboncoin : `__NEXT_DATA__` (`props.pageProps.ad`), repli sur les critères `data-qa-id` |
| `content/adapters/seloger.js` | SeLoger (ancienne et nouvelle URL) : texte du script `__UFRN_LIFECYCLE_SERVERREQUEST__` lu sans être exécuté (double `JSON.parse`) |
| `content/adapters/pap.js` | PAP (`/annonces/…-r<id>`, pages rendues côté serveur) : JSON-LD `Product` (sku `vente-<id>` comparé à l'id de l'URL ; locations ignorées), étiquettes `.energy-indice` / `.ges-indice li.active`, date `.item-date`, plan `#carte_mappy[data-thunderforest]` (position de la rue) |
| `core/dvf.js` | écart annonce / vente DVF : éligibilité, planification hebdomadaire, appariement, textes du menu et du panneau |
| `lib/dvf.js` | **copie générée** (`sync.js`) de fonctions de `js/market.js` : sections cadastrales autour d'un point, ventes d'un seul logement (`toSales`) ; arrière-plan seulement |
| `content/adapters/generic.js` | JSON-LD schema.org (dernier repli structuré) |
| `content/lire.js` | instantané de la page → annonce ; données intégrées périmées détectées (id de l'URL ≠ id du JSON) ; adaptateur dégradé (`extDegrade` : source structurée attendue absente ou inattendue sur une page chargée directement, pas après une navigation interne) |
| `content/panel.js` | panneau en Shadow DOM **fermé**, contenu inséré par `textContent` uniquement (les pages ne sont pas fiables) |
| `content/liste.js` | pages de résultats (pur) : données intégrées de la liste (Leboncoin `__NEXT_DATA__` → `searchData.ads` ; SeLoger `__UFRN_FETCHER__` → `classifiedsData`), repli sur l'affichage des cartes, rattachement carte ↔ annonce par l'id du lien, textes des badges |
| `content/badges.js` | badges des pages de résultats : cartes (`MutationObserver`, au plus un parcours toutes les 500 ms, 300 cartes au plus), Shadow DOM fermé par carte, comparaison mutualisée par commune (12 communes au plus par page, 4 requêtes en parallèle au plus, via le message `marche`), historique par lot (message `histoListe`, lecture seule), option du menu (le service worker prévient les onglets des portails ; pas d'écoute du stockage dans les pages) |
| `content/detect.js` | scripts de contenu injectés à `document_start` : départ dès la fin de l'analyse HTML (`readyState` « interactive », `extDomPret` de `panel.js`), sans attendre les scripts différés de la page (`DOMContentLoaded`) ni ses images, cadres et publicités (`load`) ; feuilles de style attendues 1,5 s au plus avant la première lecture (`innerText`) ; détection de l'annonce, navigation interne (message du service worker, `popstate`, `<title>`, contrôle de l'URL chaque seconde, anti-rebond), lectures répétées jusqu'à stabilisation ; **affichage sans attendre le service worker** (il peut être figé plusieurs secondes, Windows 11 en mode « efficacité ») : préférences lues dans `storage.local` (clé `prefs` seule ; le service worker reste seul à les écrire), annonce lue affichée aussitôt, puis historique (message `vu`, envoyé une seule fois) et comparaison avec la commune (`marche`) à leur réponse ; au-delà de 3 s, « l'extension tarde à répondre », et la réponse tardive est affichée à son arrivée |
| `lib/parse.js`, `lib/site.js`, `lib/investir.js`, `lib/encadrement.js` | **copies générées** des modules purs du site (`js/parse.js`, extraits de `js/estimer.js`, `js/verdict.js`, `js/valeurverte.js`, `js/investir.js`, `js/encadrement.js`) : ne pas modifier, lancer `node scripts/extension/sync.js` après un changement de `js/` (un test échoue sinon) |
| `popup/` | menu de l'extension (ouvert aussi dans un onglet : import sous Firefox, `?demande=` depuis le panneau) : historique, fonctions facultatives et leurs autorisations, compteur des lectures partielles |

Navigation interne de Leboncoin : `__NEXT_DATA__` n'est pas mis à jour ; s'il décrit une autre annonce que l'URL, il est ignoré et
l'annonce est lue dans l'affichage (critères, prix, blocs titre / description / localisation, jamais le reste de la page) une fois
que l'affichage a changé (fiabilité « moyenne » ; consommation et émissions lues ainsi ne sont pas retenues, pour ne pas fausser
l'empreinte). Une lecture n'est enregistrée que si l'URL n'a pas changé entre-temps ; en cas d'échec, un bouton « Relire » est proposé.
SeLoger : la clé d'une annonce est sa référence (`classified.id`), la même pour l'ancienne et la nouvelle forme d'URL. Le code INSEE
fourni par Leboncoin (`district_id`) n'est qu'un indice transmis à geo.api.gouv.fr ; il n'est jamais stocké.

## Tests

- `node --test tests/*.test.js` : adaptateurs sur fixtures réduites (`tests/fixtures/extension/`), page périmée, empreintes,
  historique (baisses, purge, import hostile), verdict, liens relus par le site, manifeste (permissions), copies de `lib/`, noms globaux ;
  `tests/extension-liste.test.js` : pages de résultats (extraction, rattachement carte ↔ annonce, données périmées, badges, option) ;
  `tests/extension-portails-dvf.test.js` : PAP, précision des positions, vente DVF (appariement, planification, service worker simulé) ;
  `tests/extension-panneau-sw.test.js` : service worker lent ou figé (préférences lues dans le stockage, annonce affichée avant
  la réponse à « vu », état « lent », réponse tardive, un seul « vu ») ;
  `tests/extension-dpe.test.js` : DPE probables (critères envoyés, parité de la requête et des scores avec le site, aucun résultat,
  ex aequo, annonce sans consommation, DPE d'avant le recalcul 2026, service worker simulé : autorisation, cache, pages, débit,
  requête simple).
- Essai dans Chromium (Playwright, portails interceptés et servis par les fixtures, aucune requête vers eux) :
  `PLAYWRIGHT_CORE=<chemin de playwright-core> [CHROMIUM=<chrome.exe>] node scripts/extension/essai-navigateur.js [--visible]`.
  Les autorisations facultatives y sont accordées d'avance (Chromium automatisé ne valide pas la boîte de dialogue de
  `permissions.request`) ; un second lancement avec le manifeste réel vérifie l'état d'une installation neuve (rien d'accordé, rien
  demandé à ces hôtes, panneau qui propose l'accès) ; un service worker figé y est simulé (réponses retardées de 9 s dans la copie
  de l'extension) : annonce affichée en moins de 3 s, historique affiché à la réponse tardive.
- Essai dans Firefox (WebDriver BiDi natif de Firefox, sans Playwright ni geckodriver ; Node 22 ou plus ; mêmes fixtures, portails
  interceptés par `network.addIntercept`) : `[FIREFOX=<firefox.exe>] node scripts/extension/essai-firefox.js [--visible]`. Firefox
  est lancé avec un profil temporaire (sans écran par défaut), fermé et le profil supprimé à la fin, même en cas d'échec. Sous-ensemble
  de l'essai Chromium : page de fond (`background.scripts`) chargée, hôtes obligatoires accordés à l'installation, panneau et données
  lues (Leboncoin, SeLoger deux formats, PAP), contenu hostile inerte, historique (visite précédente, baisse de prix), DPE probables
  (ADEME simulée), « Retrouver le DPE de ce bien », badges des résultats (Leboncoin, SeLoger), menu, aucune erreur (console des
  onglets, scripts de contenu, page de fond, menu ; la comparaison avec la commune est acceptée sans données si le réseau manque).
  2e lancement : paquet zip de la copie d'essai avec les autorisations du manifeste réel, installé comme module temporaire (comme un
  utilisateur, `about:debugging`) : hôtes obligatoires accordés sans action, facultatifs non accordés, panneau affiché, page de fond
  suspendue (délai d'inactivité ramené à 3 s) puis réveillée par une annonce, accès à Leboncoin retiré → « Accorder l'accès » dans le
  menu et plus de panneau. Dans la copie d'essai seulement : scripts d'essai (lecture du Shadow DOM fermé par
  `openOrClosedShadowRoot`, propre aux scripts de contenu de Firefox ; ADEME simulée ; erreurs relevées dans `storage.session`), les
  pages `moz-extension://` étant inaccessibles à BiDi sans `MOZ_REMOTE_ALLOW_SYSTEM_ACCESS=1` (positionné par l'essai) et non
  navigables par BiDi (ouvertes par l'extension). Résultat (Firefox 161, Windows 11, décembre 2026) : 51 vérifications réussies sur 3
  lancements, aucun défaut propre à Firefox. Non lancé en CI.

## Limites

- Lecture dépendante du format des pages : un changement des portails peut casser l'adaptateur (repli sur l'affichage et le
  texte, fiabilité indiquée, « lecture partielle » signalée dans le panneau et comptée localement dans le menu). L'historique ne connaît que les annonces que **vous** avez vues, sur **cet** ordinateur.
- La date de 1re publication est celle que donne le portail : une annonce supprimée puis recréée a une nouvelle date ; seule
  l'empreinte DPE (si le DPE est affiché avec ses valeurs) permet de la rapprocher d'une annonce vue auparavant.
- Comparaison à l'échelle de la commune entière, sauf dans le panneau quand le quartier IRIS est disponible (fonction activée,
  annonce placée à la rue près, commune découpée avec des prix par quartier publiés, au moins 5 ventes du type dans le quartier) ;
  quartier trouvé à partir de la position arrondie à ≈ 100 m et de contours généralisés : près d'une limite, ce peut être le
  quartier voisin. Fourchette du quartier : quartiles de la période ramenés au niveau actualisé par le rapport des médianes
  (approximation) ; ajustement DPE de la commune appliqué au quartier. SeLoger (position au quartier) et les badges des listes restent à
  l'échelle de la commune. Prix affiché souvent honoraires inclus, ventes DVF hors honoraires ; communes sans données (moins de 5
  ventes, Alsace-Moselle, Mayotte) : pas de comparaison.
- Code postal partagé par plusieurs communes et ville non reconnue : commune non identifiée, pas de comparaison.
- SeLoger, ancienne forme d'URL lue sans données intégrées (navigation interne) : l'annonce est enregistrée sous son ancien numéro
  et non sous sa référence ; le même bien peut alors avoir deux entrées dans l'historique.
- Une annonce masquée avec « × » ne réapparaît dans l'onglet qu'après rechargement de la page.
- Badges des pages de résultats : formats des listes vérifiés dans des parseurs open source récents, pas sur des pages capturées
  (fixtures synthétiques). Leboncoin : `searchData.ads` et cartes `data-qa-id="aditem_container"` (sources concordantes). SeLoger :
  `__UFRN_FETCHER__` et cartes `data-testid` moins documentés ; une carte dont les identifiants (lien, id de la carte, données)
  ne concordent pas exactement n'est pas annotée, et une carte lue dans l'affichage exige prix, surface, type et code postal. Une
  liste sur plus de 12 communes : les suivantes sont « données insuffisantes ». Pas de DPE dans la plupart des listes : comparaison
  sans ajustement, et « vue sous une autre annonce » en pratique impossible (consommation et émissions absentes des listes).
  SeLoger après navigation interne : une carte au lien ancien format (n° legacy) et à l'id nouveau format, absente des données
  intégrées, n'est pas annotée (identifiants non vérifiables). Badges insérés dans les cartes des portails, au premier des deux : 800 ms
  après le chargement de la page (`load`), ou, page lente, 2 s après `DOMContentLoaded` puis au premier temps mort du fil principal
  (`requestIdleCallback`, 3 s au plus) suivant 1 s sans ajout ni retrait de nœud — hydratation supposée terminée : non vérifié sur
  les vraies pages (hydratation React, mise en page) — essai manuel à faire avant publication (connexion lente émulée, console de
  la page sans erreur d'hydratation). Injection à `document_start` : panneau ajouté à `<html>` avant l'exécution des scripts de la
  page (sans risque pour Leboncoin, racine `#__next` ; SeLoger à vérifier) ; environ 240 Ko de scripts évalués avant l'analyse de
  chaque page des portails (+25 à 50 ms sur `domInteractive` mesurés sous Chromium de bureau). Sous Firefox, l'essai
  `scripts/extension/essai-firefox.js` vérifie panneau et badges sur les fixtures (pages rapides) ; la page lente, le service
  worker figé, la navigation interne (SPA), le repli du panneau et la section « Investir » ne sont essayés que sous Chromium. Pas de
  badges sur les pages de résultats de PAP (non prises en charge).
- Vente DVF : seulement pour les annonces placées à la rue près (Leboncoin avec adresse, PAP ; pas SeLoger, placé au quartier) ;
  « correspondance probable » seulement (un bien voisin de même type et de surface proche peut être pris pour celui de l'annonce ;
  plusieurs ventes compatibles → aucune n'est retenue) ; prix DVF hors honoraires d'agence en général ; Alsace-Moselle et Mayotte
  sans DVF. Bien'ici, Logic-Immo et Figaro Immobilier ne sont pas pris en charge : voir `docs/lots/ext-portails-dvf.md`.
- DPE probables : seulement les DPE de la base ADEME depuis juillet 2021 (un DPE plus ancien n'y est pas) ; correspondance estimée
  sur les valeurs affichées par l'annonce (arrondies, parfois erronées) avec les tolérances par défaut du site, sans élargissement
  automatique (le site le propose via « Voir tous les résultats ») ; lots identiques d'un même immeuble signalés ex aequo ; critères
  trop pauvres (un seul critère chiffré avec des ex aequo, ou plus d'ex aequo que de DPE affichés) : aucun DPE mis en avant, renvoi au
  site ; lecture tronquée (DPE plus anciens non lus) signalée, sans « meilleure correspondance » affirmée.
- Sous Firefox : essai automatisé sur fixtures (`scripts/extension/essai-firefox.js`, lancé à la main et en CI, non bloquant, sous Linux), pas d'essai sur
  de vraies pages ni de la boîte de dialogue `permissions.request` depuis le menu (essai manuel à faire avant publication) ; non
  publiée sur les magasins d'extensions.
