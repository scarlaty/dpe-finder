# Extension navigateur DPE Finder (Chrome, Firefox)

Sur une annonce de vente **Leboncoin**, **SeLoger** ou **PAP** que vous consultez, un panneau (en bas à droite, repliable) affiche :

- **l'annonce lue** (prix, surface, pièces, type, DPE et GES avec leurs valeurs, commune) et la source de chaque donnée
  (données de la page, données structurées, affichage, texte de l'annonce) ;
- le **prix au m² comparé aux ventes DVF de la commune** : médiane et moitié centrale des ventes (25 % – 75 %), à partir des agrégats
  publiés avec le site (`data/communes/…`, ventes rattachées à un DPE, prix actualisés ; à défaut ventes des 24 derniers mois),
  ajustée selon l'étiquette DPE avec les règles du site (écart significatif seulement) ; verdict « sous / dans / au-dessus de la
  fourchette habituelle », avec ses limites (commune entière, honoraires, état du bien : **pas une expertise**) ;
- **l'historique vu sur votre ordinateur** : prix à chaque visite, baisse cumulée (€ et %), « en ligne depuis N jours » (date de
  1re publication donnée par le portail, sinon date de votre 1re visite), annonce **remontée** (date de mise à jour ou d'indexation
  éloignée de la date de publication), ancien prix affiché par le portail ;
- les **republications probables** : une autre annonce déjà vue avec la même empreinte DPE forte (étiquettes énergie et GES,
  consommation, émissions, surface arrondie, code postal) → « probablement le même bien, déjà vu le … sous l'annonce … à … € » (avec
  la réserve des lots identiques d'un immeuble neuf) ; empreinte faible (étiquette, type, surface à ±1 m², code postal, sans valeurs)
  → « bien similaire… ce peut être un autre bien » ;
- la **vente probable** du bien (annonce suivie placée à la rue près par le portail) : « vendue probablement le JJ/MM/AAAA à X €
  (−Y % par rapport au dernier prix affiché) », correspondance probable avec un niveau de confiance, ou « plusieurs ventes
  compatibles » (lots semblables), avec un lien vers l'onglet Estimer du site centré sur la vente. Recherche dans DVF (même source que
  le site) au plus une fois par semaine et par annonce, à partir de 4 mois après la publication (DVF est publié avec environ 6 mois
  de retard, par mises à jour semestrielles), refaite au bout de 30 jours si rien n'est trouvé, jusqu'à 18 mois après la dernière
  visite ; voir `core/dvf.js` ;
- une section repliable **« Investir »** (données demandées seulement à son ouverture) : loyer d'annonce estimé charges comprises
  (Carte des loyers de l'ANIL, API tabulaire de data.gouv.fr), plafond de l'encadrement des loyers hors charges si la commune est
  encadrée (fichiers Loyer Conforme, ODbL : zone trouvée par la position de l'annonce si elle est précise, sinon fourchette des zones ;
  époque de construction lue sur l'annonce, sinon fourchette ou choix ; arrêté en vigueur ou échu, statut juridique daté), rendements
  brut et net, cash-flow avant impôt avec hypothèses éditables (apport, taux, durée, charges, taxe foncière ; défauts datés du site),
  bouton **« Ouvrir dans Investir »** (`#/investir?…` prérempli). Voir [docs/lots/ext-renta-panneau.md](../docs/lots/ext-renta-panneau.md) ;
- un bouton **« Analyse complète dans DPE Finder »** (recherche du DPE, `#/dpe?loc=…&surf=…&conso=…`) et un bouton **« Estimer »**
  (`#/estimer?…&prix=…`, adresse à préciser), ouverts dans un nouvel onglet.

Sur une **page de résultats** de recherche immobilière (Leboncoin : `/recherche` sans catégorie ou catégorie 9,
`/c/ventes_immobilieres…`, `/cl/ventes_immobilieres…` ; SeLoger : `/classified-search`, `/list.htm`,
`/immobilier/achat/…`), chaque annonce de vente affichée reçoit, sous sa carte, des **badges** discrets :

- **position vs marché** : « sous le marché −12 % », « dans la fourchette », « au-dessus +8 % » ou « données insuffisantes », avec la
  même référence et le même verdict que le panneau (`mkVerdict` : médiane DVF de la commune et moitié centrale des ventes ; écart
  affiché = écart à la médiane). Sans ajustement DPE, sauf si l'étiquette figure dans les données de la liste (alors ajustement comme
  le panneau). Infobulle et texte pour lecteur d'écran : base de comparaison (commune entière, médiane DVF, pas une expertise) ;
- **historique** : « suivie », « baisse −5 000 € depuis le … » (1er prix vu comparé au prix affiché dans la liste), « vue sous une
  autre annonce » (empreinte DPE forte : en pratique indisponible dans les listes actuelles, qui ne donnent ni consommation ni émissions). L'historique est seulement consulté, jamais complété.

Option « Badges dans les résultats de recherche » dans le menu (activée par défaut, appliquée sans recharger les onglets).

Le menu de l'extension (icône) liste les annonces suivies (baisses, ancienneté), permet d'en supprimer une, de tout effacer,
d'exporter ou d'importer l'historique (fichier JSON local).

## Principes

- **Seulement la page que vous consultez.** Aucune requête vers les portails (ni page, ni API, ni `/_next/data`), aucun chargement
  d'autres pages de résultats, aucun export massif : l'extension lit ce que votre navigateur a déjà affiché (page d'annonce, ou
  annonces visibles d'une page de résultats pour les badges, sans rien en conserver).
- **Tout en local.** Historique dans `storage.local` (2 000 annonces au plus, les moins récemment vues purgées ; 40 changements de
  prix par annonce) ; ni description, ni photo, ni titre conservés ; position seulement si le portail la donne à la rue près,
  arrondie à ≈ 100 m. Aucun serveur propre, aucune base partagée.
- **Deux requêtes vers des données publiques**, depuis le service worker : `geo.api.gouv.fr` (code postal → code INSEE, sauf
  arrondissements de Paris, Lyon et Marseille déduits du code postal) et `scarlaty.github.io/dpe-finder/data/communes/<dep>/<insee>.json`
  (agrégats de la commune, gardés 7 jours en cache). Section « Investir », seulement si elle est ouverte (ou laissée ouverte) :
  `tabular-api.data.gouv.fr` (code INSEE → loyer d'annonce de la Carte des loyers) et `loyerconforme.com` (fichiers publics de l'encadrement ; les gros fichiers
  seulement pour une commune encadrée, filtrés au territoire, jamais stockés bruts) ; la position de l'annonce reste dans le
  navigateur. Recherche de la vente (case du menu, décochable) : `apicarto.ign.fr` (rectangle de ≈ 500 m autour de la position
  arrondie → sections cadastrales) et `app.dvf.etalab.gouv.fr` (commune + section, 4 sections au plus), par lots de 3 annonces au
  plus espacés de 6 heures au moins, 1,5 s entre deux requêtes. Voir [PRIVACY.md](PRIVACY.md), publiée sur
  https://scarlaty.github.io/dpe-finder/confidentialite.html.

## Installation (mode développeur)

Pour les utilisateurs : paquets prêts à installer et guides pas à pas (Chrome, Edge, Firefox) sur la page
https://scarlaty.github.io/dpe-finder/extension.html (`extension.html`). Depuis les sources :

**Chrome, Edge, Brave** : `chrome://extensions` → activer le « Mode développeur » → « Charger l'extension non empaquetée » →
choisir le dossier `extension/`. Chrome signale deux clés inconnues (`background.scripts`, `browser_specific_settings`, utiles à
Firefox) : avertissements sans conséquence ; le paquet Chrome (`dist/extension-chrome.zip`) ne les contient pas.

**Firefox 140 ou plus** : `about:debugging#/runtime/this-firefox` → « Charger un module complémentaire temporaire » → choisir
`extension/manifest.json` (l'extension disparaît au redémarrage de Firefox). Si Firefox n'a pas accordé l'accès aux sites, le menu de
l'extension affiche un bouton « Accorder l'accès » (Firefox permet de retirer ces autorisations à tout moment).

**Paquets** : `node scripts/extension/pack.js` → `dist/extension-chrome.zip` et `dist/extension-firefox.zip` (dossier ignoré par
git ; un manifeste adapté à chaque navigateur ; le paquet Chrome sert aussi à Edge). À chaque publication du site, le workflow
`publier-site.yml` les génère et `scripts/extension/publier.js` les copie dans `telechargements/` sous
`dpe-finder-extension-<chrome|firefox>-<version>.zip` et `dpe-finder-extension-<chrome|firefox>.zip` (lien permanent). En changeant
`version` dans `manifest.json`, mettez à jour `extension.html` (version et liens : un test et le workflow le vérifient). Contrôle AMO facultatif : `npx web-ext lint -s extension`.

## Autorisations

| Autorisation | Pourquoi |
|---|---|
| `storage` | historique local, préférences (panneau replié, badges des résultats, recherche de la vente DVF), cache des communes |
| `https://www.leboncoin.fr/*`, `https://www.seloger.com/*`, `https://www.pap.fr/*` | lire la page d'annonce affichée ; suivre la navigation interne (l'URL change sans rechargement) |
| `https://geo.api.gouv.fr/*` | code postal → code INSEE de la commune |
| `https://scarlaty.github.io/*` | agrégats DVF de la commune publiés par le site DPE Finder |
| `https://tabular-api.data.gouv.fr/*` | section « Investir » : loyer d'annonce de la commune (Carte des loyers ; code INSEE envoyé) |
| `https://loyerconforme.com/*` | section « Investir » : fichiers publics de l'encadrement des loyers (aucune donnée de l'annonce envoyée) |
| `https://apicarto.ign.fr/*` | sections cadastrales autour de la position arrondie d'une annonce suivie (recherche de la vente) |
| `https://app.dvf.etalab.gouv.fr/*` | ventes DVF de ces sections (même API que le site) |

Pas de `tabs`, `webNavigation`, `scripting`, `<all_urls>`, ni ressource exposée aux pages (`web_accessible_resources`). Firefox :
`data_collection_permissions` déclare `websiteContent` (code postal, code INSEE, section cadastrale et position arrondie envoyés à
des API publiques).

## Fonctionnement

| Fichier | Rôle |
|---|---|
| `manifest.json` | MV3 commun Chrome / Firefox (`background.service_worker` pour Chrome, `background.scripts` pour Firefox) |
| `bg.js` | service worker : seul à écrire l'historique (écritures sérialisées), seul à appeler le réseau ; messages du panneau et du menu ; `tabs.onUpdated` (changement d'URL d'un portail) |
| `store.js` | historique : enregistrement d'une vue, purge, résumé (baisses, ancienneté, remontée), rapprochements, export / import validés |
| `core/annonce.js` | modèle commun, fusion des sources champ par champ (JSON > JSON-LD > affichage > texte), dates (jour civil à Paris), commune, empreintes, liens vers le site |
| `core/marche.js` | comparaison avec la commune (fonctions du site recopiées dans `lib/site.js`) |
| `core/renta.js` | section « Investir » : loyer, plafond d'encadrement, rendements, cash-flow, lien `#/investir` (fonctions du site recopiées dans `lib/investir.js` et `lib/encadrement.js`) |
| `bg-investir.js` | arrière-plan de la section « Investir » : API tabulaire, fichiers Loyer Conforme, caches (filtrats du territoire seulement), zone calculée localement |
| `content/investir.js` | section « Investir » du panneau (`<details>`, hypothèses éditables, textContent uniquement) |
| `content/adapters/lbc.js` | Leboncoin : `__NEXT_DATA__` (`props.pageProps.ad`), repli sur les critères `data-qa-id` |
| `content/adapters/seloger.js` | SeLoger (ancienne et nouvelle URL) : texte du script `__UFRN_LIFECYCLE_SERVERREQUEST__` lu sans être exécuté (double `JSON.parse`) |
| `content/adapters/pap.js` | PAP (`/annonces/…-r<id>`, pages rendues côté serveur) : JSON-LD `Product` (sku `vente-<id>` comparé à l'id de l'URL ; locations ignorées), étiquettes `.energy-indice` / `.ges-indice li.active`, date `.item-date`, plan `#carte_mappy[data-thunderforest]` (position de la rue) |
| `core/dvf.js` | écart annonce / vente DVF : éligibilité, planification hebdomadaire, appariement, textes du menu et du panneau |
| `lib/dvf.js` | **copie générée** (`sync.js`) de fonctions de `js/market.js` : sections cadastrales autour d'un point, ventes d'un seul logement (`toSales`) ; arrière-plan seulement |
| `content/adapters/generic.js` | JSON-LD schema.org (dernier repli structuré) |
| `content/lire.js` | instantané de la page → annonce ; données intégrées périmées détectées (id de l'URL ≠ id du JSON) |
| `content/panel.js` | panneau en Shadow DOM **fermé**, contenu inséré par `textContent` uniquement (les pages ne sont pas fiables) |
| `content/liste.js` | pages de résultats (pur) : données intégrées de la liste (Leboncoin `__NEXT_DATA__` → `searchData.ads` ; SeLoger `__UFRN_FETCHER__` → `classifiedsData`), repli sur l'affichage des cartes, rattachement carte ↔ annonce par l'id du lien, textes des badges |
| `content/badges.js` | badges des pages de résultats : cartes (`MutationObserver`, au plus un parcours toutes les 500 ms, 300 cartes au plus), Shadow DOM fermé par carte, comparaison mutualisée par commune (12 communes au plus par page, 4 requêtes en parallèle au plus, via le message `marche`), historique par lot (message `histoListe`, lecture seule), option du menu (le service worker prévient les onglets des portails ; pas d'écoute du stockage dans les pages) |
| `content/detect.js` | détection de l'annonce, navigation interne (message du service worker, `popstate`, `<title>`, contrôle de l'URL chaque seconde, anti-rebond), lectures répétées jusqu'à stabilisation |
| `lib/parse.js`, `lib/site.js`, `lib/investir.js`, `lib/encadrement.js` | **copies générées** des modules purs du site (`js/parse.js`, extraits de `js/estimer.js`, `js/verdict.js`, `js/valeurverte.js`, `js/investir.js`, `js/encadrement.js`) : ne pas modifier, lancer `node scripts/extension/sync.js` après un changement de `js/` (un test échoue sinon) |
| `popup/` | menu de l'extension |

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
  `tests/extension-portails-dvf.test.js` : PAP, précision des positions, vente DVF (appariement, planification, service worker simulé).
- Essai dans Chromium (Playwright, portails interceptés et servis par les fixtures, aucune requête vers eux) :
  `PLAYWRIGHT_CORE=<chemin de playwright-core> [CHROMIUM=<chrome.exe>] node scripts/extension/essai-navigateur.js [--visible]`.

## Limites

- Lecture dépendante du format des pages : un changement des portails peut casser l'adaptateur (repli sur l'affichage et le
  texte, fiabilité indiquée). L'historique ne connaît que les annonces que **vous** avez vues, sur **cet** ordinateur.
- La date de 1re publication est celle que donne le portail : une annonce supprimée puis recréée a une nouvelle date ; seule
  l'empreinte DPE (si le DPE est affiché avec ses valeurs) permet de la rapprocher d'une annonce vue auparavant.
- Comparaison à l'échelle de la commune entière (les agrégats publiés ne descendent pas au quartier) ; prix affiché souvent honoraires
  inclus, ventes DVF hors honoraires ; communes sans données (moins de 5 ventes, Alsace-Moselle, Mayotte) : pas de comparaison.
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
  intégrées, n'est pas annotée (identifiants non vérifiables). Badges insérés dans les cartes des portails (après le chargement de
  la page) : non vérifié sur les vraies pages (hydratation React, mise en page) — essai manuel à faire avant publication. Pas de
  badges sur les pages de résultats de PAP (non prises en charge).
- Vente DVF : seulement pour les annonces placées à la rue près (Leboncoin avec adresse, PAP ; pas SeLoger, placé au quartier) ;
  « correspondance probable » seulement (un bien voisin de même type et de surface proche peut être pris pour celui de l'annonce ;
  plusieurs ventes compatibles → aucune n'est retenue) ; prix DVF hors honoraires d'agence en général ; Alsace-Moselle et Mayotte
  sans DVF. Bien'ici, Logic-Immo et Figaro Immobilier ne sont pas pris en charge : voir `docs/lots/ext-portails-dvf.md`.
- Non testé automatiquement sous Firefox (essai manuel à faire avant publication) ; non publiée sur les magasins d'extensions.
