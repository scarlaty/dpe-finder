# Fiche magasin — extension DPE Finder (préparation)

Version 0.10.4. Document de préparation des dépôts sur le **Chrome Web Store** (et Microsoft Edge Add-ons, même paquet) et sur
**addons.mozilla.org** (AMO). Non publié avec le paquet (exclu par `scripts/extension/pack.js`). Avant tout dépôt : avis juridique
court (conditions d'utilisation des portails, droit des bases de données, citation des marques), campagne d'essai sur de vraies pages
(Chrome et Firefox), comptes développeur (voir `docs/recommandations-2026-12-01.md`, I8, I9, C1).

## Identité

| Champ | Valeur |
|---|---|
| Nom (manifeste, `_locales/fr/messages.json`) | DPE Finder – analyse d'annonces immobilières |
| Nom court | DPE Finder |
| Langue | français |
| Catégorie Chrome Web Store | Outils (« Tools ») ; à défaut « Shopping » |
| Catégories AMO | « Shopping » et « Search Tools » (à confirmer selon la liste proposée au dépôt) |
| Site | https://scarlaty.github.io/dpe-finder/extension.html |
| Politique de confidentialité | https://scarlaty.github.io/dpe-finder/confidentialite.html (= `extension/PRIVACY.md`) |
| Assistance | https://github.com/scarlaty/dpe-finder/issues |
| Code source | https://github.com/scarlaty/dpe-finder/tree/main/extension (aucun code minifié ni généré à distance ; `lib/` = copies des modules du site, `scripts/extension/sync.js`) |
| Licence | à choisir par le propriétaire (fichier LICENSE absent, recommandation I10) |

## Objectif unique (« single purpose »)

**Aider à analyser l'annonce immobilière que vous consultez.** Toutes les fonctions portent sur l'annonce de vente ouverte par
l'utilisateur sur Leboncoin, SeLoger ou PAP (ou sur les annonces affichées dans la page de résultats qu'il consulte) : prix comparé aux
ventes publiques DVF, historique local des prix vus, republications probables, DPE officiels probables du bien (base publique de
l'ADEME), rendement locatif simulé, vente probable une fois publiée.

## Description courte (132 caractères au plus)

> Aide à l'analyse de l'annonce immobilière que vous consultez sur Leboncoin, SeLoger ou PAP : prix vs ventes DVF, historique local.

## Description longue

> DPE Finder vous aide à analyser l'annonce immobilière que vous consultez. Sur une annonce de vente Leboncoin, SeLoger ou PAP, un
> panneau discret affiche :
>
> • l'écart du prix au m² à la médiane des ventes réelles (DVF, données publiques de l'État) : « −12 % vs médiane commune », avec la
>   moitié centrale des ventes (25 % – 75 %), ajusté selon l'étiquette DPE ; et, en option, l'écart à la médiane du quartier (IRIS) ;
> • l'historique des prix que vous avez vus, la baisse cumulée et l'ancienneté de l'annonce ;
> • les republications probables (même DPE détaillé, même surface, même code postal) ;
> • en option, les 1 à 3 DPE officiels les plus probables du bien (base publique de l'ADEME), avec un niveau de confiance et un lien
>   vers leur fiche sur DPE Finder ;
> • en option, une section « Investir » : loyer d'annonce estimé, plafond de l'encadrement des loyers, rendements et cash-flow simulés ;
> • en option, la vente probable du bien une fois publiée dans DVF.
>
> Sur une page de résultats Leboncoin ou SeLoger, un badge sous chaque annonce donne l'écart à la médiane de la commune.
>
> Vie privée : l'extension lit la page que vous consultez ; aucune donnée n'est envoyée au portail ni à un tiers autre que les API
> publiques listées dans la politique de confidentialité (API Géo de l'État et données du site DPE Finder ; en option, ADEME,
> Géoplateforme de l'IGN, data.gouv.fr, Loyer Conforme, cadastre de l'IGN, DVF d'Etalab). Historique gardé dans votre navigateur ; aucun compte,
> aucune publicité, aucune mesure d'audience.
>
> Ce n'est pas une expertise : prix DVF hors honoraires, état du bien non pris en compte.
>
> Leboncoin, SeLoger et PAP sont des marques de leurs propriétaires respectifs ; DPE Finder n'est ni affilié à ces sites ni approuvé
> par eux.

Règles de rédaction : portails **cités nommément, sans logo** ni capture de leur charte (captures recadrées sur le panneau, voir plus
bas), jamais dans l'icône ni au début du nom ; pas de promesse (« bonne affaire garantie ») ; pas de comparaison avec d'autres
extensions.

## Justification des autorisations (champ « Permission justification » du Chrome Web Store)

| Autorisation | Justification |
|---|---|
| `storage` | Historique local des annonces consultées (prix vus, dates), préférences d'affichage, cache des statistiques publiques des communes, compteur local des lectures partielles. Rien n'est synchronisé ni envoyé. |
| `https://www.leboncoin.fr/*`, `https://www.seloger.com/*`, `https://www.pap.fr/*` (hôtes, script de contenu) | Lire l'annonce affichée par l'utilisateur (données déjà présentes dans la page) et afficher le panneau d'analyse ; suivre la navigation interne de ces sites (l'adresse change sans rechargement). Aucune requête n'est faite vers ces sites. |
| `https://geo.api.gouv.fr/*` | API Géo de l'État : code postal de l'annonce → code INSEE de la commune. |
| `https://scarlaty.github.io/dpe-finder/*` | Statistiques publiques par commune (ventes DVF) publiées par le site DPE Finder de l'auteur. Le chemin est restreint au site du projet (la CSP `connect-src` aussi). |
| `https://data.ademe.fr/data-fair/api/v1/datasets/dpe03existant/*` (facultative) | Fonction « DPE officiels probables » : critères de l'annonce affichée (code postal, type de bien, plages de surface, de consommation et d'émissions, étiquettes énergie et GES) → les 1 à 3 DPE publiés les plus proches (API publique de l'ADEME, base « DPE Logements existants », la même que le site DPE Finder ; requête et classement recopiés du site dans `lib/recherche.js`). Demandée seulement quand l'utilisateur coche la fonction (désactivée par défaut). Jamais l'adresse de l'annonce sur le portail, son identifiant ni son prix. Requêtes GET sans en-tête ajouté, sans cookie ni Referer ; 3 pages au plus par annonce, espacées d'au moins 1 s ; résultat gardé 24 h. Le navigateur ignore le chemin : la CSP `connect-src` restreint au jeu de données `dpe03existant`. |
| `https://data.geopf.fr/wfs/*` (facultative) | Fonction « Comparer au quartier » : position arrondie (≈ 100 m) → quartier IRIS (service WFS public de l'IGN). Demandée seulement quand l'utilisateur coche la fonction. Le navigateur ignore le chemin d'une autorisation d'hôte : la CSP `connect-src https://data.geopf.fr/wfs/` restreint au service WFS. |
| `https://tabular-api.data.gouv.fr/*` (facultative) | Section « Investir » : loyer d'annonce de la commune (Carte des loyers, data.gouv.fr ; code INSEE envoyé). Demandée seulement quand l'utilisateur coche la fonction. |
| `https://loyerconforme.com/*` (facultative) | Section « Investir » : fichiers publics de l'encadrement des loyers (aucune donnée de l'annonce envoyée). Idem. |
| `https://apicarto.ign.fr/*` (facultative) | Recherche de la vente : sections cadastrales autour de la position arrondie d'une annonce suivie. Demandée seulement quand l'utilisateur coche la recherche (désactivée par défaut). |
| `https://app.dvf.etalab.gouv.fr/*` (facultative) | Recherche de la vente : ventes publiques DVF de ces sections. Idem. |

Non demandés : `tabs`, `activeTab`, `scripting`, `webRequest`, `webNavigation`, `cookies`, `history`, `downloads`, `<all_urls>`,
`web_accessible_resources`. Aucun code distant (« remote code ») : tout le JavaScript est dans le paquet ; aucune `eval`, aucun
`new Function`.

## Déclaration des données (Chrome Web Store, « Privacy practices »)

| Catégorie Chrome | Collecte ? | Détail |
|---|---|---|
| Informations personnellement identifiables | Non | — |
| Informations sur la santé, financières, d'authentification, communications personnelles | Non | Le prix d'une annonce n'est pas une information financière de l'utilisateur ; il n'est pas envoyé. |
| Localisation | Non (au sens de la position de l'utilisateur) | La position **de l'annonce** (arrondie à ≈ 100 m) est envoyée à l'IGN pour les fonctions facultatives « quartier » et « recherche de la vente » : à déclarer en « contenu du site web » ; jamais la position de l'utilisateur. |
| Historique Web | Non | L'historique des annonces vues reste dans le navigateur (`storage.local`) ; il n'est jamais envoyé. |
| Activité de l'utilisateur | Non | Aucune mesure d'audience, aucun clic enregistré. |
| Contenu du site web | **Oui** | Code postal, code INSEE, section cadastrale et position arrondie de l'annonce consultée, et (fonction facultative « DPE probables ») ses critères DPE (type, plages de surface, de consommation et d'émissions, étiquettes), envoyés aux API publiques listées, pour la fonctionnalité unique. |

Attestations à cocher : données non vendues à des tiers ; non utilisées ni transférées pour des fins sans rapport avec l'objectif
unique ; non utilisées pour déterminer la solvabilité ou accorder des prêts.

AMO : `browser_specific_settings.gecko.data_collection_permissions.required = ["websiteContent"]` (même contenu). Aucune donnée
facultative déclarée à part : les fonctions facultatives envoient le même type de données (contenu du site web).

## Notes pour les relecteurs (Chrome « notes to reviewer », AMO « notes for reviewers »)

- Paquet sans étape de construction : le code soumis est le code source. `lib/*.js` sont des copies **à l'identique** de modules du
  site public (https://github.com/scarlaty/dpe-finder, dossier `js/`), produites par `scripts/extension/sync.js` ; un test vérifie
  qu'elles sont à jour.
- Pour essayer sans compte : ouvrir n'importe quelle annonce de vente immobilière publique sur www.leboncoin.fr (catégorie « Ventes
  immobilières »), www.seloger.com (« Acheter ») ou www.pap.fr (« Vente »). Le panneau apparaît en bas à droite. Aucune connexion aux
  portails n'est nécessaire.
- Fonctions facultatives : menu de l'extension → « Fonctions facultatives » ; cocher une case déclenche `permissions.request` pour les
  seuls hôtes concernés ; décocher appelle `permissions.remove`. Le service worker vérifie `permissions.contains` avant chaque requête
  vers ces hôtes. La recherche de la vente et les DPE probables sont désactivés par défaut ; le panneau propose d'ouvrir le menu.
- Le script de contenu n'effectue aucune requête réseau : tout passe par le service worker (`bg.js`), vers les seuls hôtes listés.
- Le contenu des pages est inséré par `textContent` dans un Shadow DOM fermé (jamais `innerHTML`).
- Les portails sont cités nommément pour désigner les sites pris en charge ; aucun logo ni élément graphique de ces sites.

## Captures à faire (1280 × 800, sans donnée personnelle)

1. Panneau sur une annonce de vente (Leboncoin), section « Prix au m² et ventes DVF » visible avec « −12 % vs médiane commune » et la
   moitié centrale des ventes ; page du portail **floutée ou recadrée** (aucun logo du portail, aucune photo d'annonce, aucun nom
   d'annonceur).
2. Même panneau avec la comparaison au quartier (« vs médiane quartier ») et la mention de la position arrondie.
3. Historique : baisse de prix depuis la première visite, ancienneté, republication probable.
3 bis. DPE officiels probables : un ou deux DPE avec leur niveau de confiance (adresse du DPE floutée), boutons « Voir la fiche » et
   « Voir tous les résultats ».
4. Section « Investir » ouverte (loyer, plafond d'encadrement, rendements, cash-flow).
5. Page de résultats : badges « −12 % vs médiane commune » sous deux ou trois cartes (cartes floutées sauf le badge).
6. Menu de l'extension : liste des annonces suivies et rubrique « Fonctions facultatives » (cases décochées, explications).
7. (AMO) mêmes captures sous Firefox.

Tuile promotionnelle Chrome (440 × 280) : icône DPE Finder et le texte « Analyse de l'annonce que vous consultez », sans marque de
portail.

## Plan de retrait

Si un portail le demande ou change de format de façon incompatible : retirer son domaine de `content_scripts.matches` et
`host_permissions` dans une version corrective, publier, puis mettre à jour la fiche (description, captures). Le compteur local des
lectures partielles (menu) aide l'utilisateur à signaler un adaptateur cassé (issue GitHub).

## Avant le dépôt

- [ ] Avis juridique court (I8).
- [ ] Essai manuel sur ≈ 20 annonces réelles par portail et pages de résultats, Chrome et Firefox (C1).
- [ ] `npx web-ext lint -s extension` sans erreur (AMO).
- [ ] Signature AMO « non listée » et `update_url` / `updates.json` pour Firefox hors catalogue (I9, comptes).
- [ ] Captures ci-dessus.
