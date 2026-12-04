<div align="center">

# DPE Finder

**Retrouvez le DPE d'une annonce, estimez le bien, mesurez le marché.**
Un outil gratuit, sans compte et sans serveur, construit uniquement sur les données publiques françaises (ADEME, DVF, INSEE, IGN).

[**Ouvrir l'application →**](https://scarlaty.github.io/dpe-finder/)

![Site statique](https://img.shields.io/badge/site-100%25%20statique-2ea44f)
![Données ouvertes](https://img.shields.io/badge/données-ouvertes-1f6feb)
![Sans compte](https://img.shields.io/badge/compte-aucun-6e7781)
![Tests](https://img.shields.io/badge/tests-node%20--test-8250df)

![Recherche inverse d'un DPE : formulaire, carte et résultats classés](docs/captures/01-recherche.png)

</div>

---

## En bref

Une annonce immobilière affiche une consommation, des émissions de GES, une surface et un code postal… mais rarement l'adresse. **DPE Finder** retrouve le diagnostic correspondant dans la base de l'ADEME, puis rassemble tout ce que les données publiques disent du bien et de son quartier : ventes réelles, estimation actualisée, loyers, risques, copropriété, historique des diagnostics et travaux.

| Pour les particuliers 🏠 | Pour les professionnels 💼 |
|---|---|
| Vérifier une annonce avant une visite | Préparer une estimation ou un avis de valeur |
| Savoir si un logement pourra encore être loué (loi Climat et Résilience) | Repérer les passoires énergétiques d'un secteur |
| Estimer un bien sans DPE à partir des ventes voisines | Mesurer l'écart de prix selon l'étiquette DPE |
| Comparer plusieurs biens côte à côte | Exporter en CSV, imprimer avec le logo de l'agence |
| Repérer sur les portails les baisses de prix et les annonces republiées | Comparer les prix au m² des communes d'une métropole |

> Les chiffres sont indicatifs : ce n'est **pas une expertise** ni un conseil en investissement.

---

## Fonctionnalités

### 1. Retrouver un DPE à partir d'une annonce
- **Collez le texte de l'annonce** : consommation, GES, surface, code postal, type et **prix** sont lus automatiquement.
- **Parcours guidé « J'ai une annonce »** (bandeau de l'accueil, masquable) : coller l'annonce → trouver le DPE → prix et verdict → rentabilité, chaque étape ouvrant la vue existante (Investir prérempli au prix de l'annonce).
- Localisation par **commune (suggestions à la saisie)**, codes postaux, département, ou **autour d'une adresse** (rayon de 100 m à 2 km).
- Recherche avec tolérances (les annonces arrondissent), **élargissement automatique** si rien ne sort, score de confiance pour chaque résultat.
- Prise en compte du **recalcul ADEME de janvier 2026** (coefficient de l'électricité 2,3 → 1,9) : la valeur d'avant comme celle d'après sont reconnues.
- **Étiquettes incohérentes** signalées : une annonce « énergie D, GES E » affiche la classe de consommation seule ; depuis juillet 2021, l'étiquette du DPE est la plus mauvaise des deux classes, la recherche se fait donc en E ; sans consommation chiffrée, elle est limitée à la plage de la classe D (recalcul 2026 compris, logements de 40 m² et plus). Les vues Estimer et Investir ouvertes depuis l'extension retiennent l'étiquette réelle E (alerte de location, ajustement) et rappellent « D affichée, E réelle (GES E) ».
- Résultats sur carte, triables, exportables en CSV ; recherches enregistrables avec un badge « nouveaux DPE ».
- Favoris, recherches, prospections et profil d'agence **exportables et importables** dans un fichier JSON (changement d'appareil ou de navigateur).

### 2. La fiche du bien, en 7 onglets

| | |
|---|---|
| ![Fiche d'un bien : étiquettes, statut location, validité, caractéristiques techniques et alertes](docs/captures/02-fiche.png) | **Bien** : étiquettes, coût annuel, statut de location (interdiction G 2025, F 2028, E 2034 ; gel des loyers), validité du DPE, effet du recalcul 2026, **caractéristiques techniques** (chauffage, eau chaude, ventilation, isolation par paroi, déperditions par poste) et **alertes de cohérence** (classe proche d'un seuil, DPE établi à partir de l'immeuble, écart de surface avec un DPE antérieur).<br><br>**Photos** : vue aérienne IGN et photos de rue Panoramax orientées vers l'adresse, visionneuse 360°.<br><br>**Risques** (Géorisques), **Immeuble** (registre des copropriétés, étiquettes de l'immeuble), **Historique** (DPE successifs, ventes de la parcelle, reventes rapides), **Travaux** (audits énergétiques réels). |

### 3. Le marché autour du bien

| | |
|---|---|
| ![Ventes DVF autour du bien : prix au m² constaté et actualisé, estimation ajustée selon l'étiquette DPE, verdict d'annonce](docs/captures/03-marche.png) | Ventes réelles **DVF** dans un rayon de 150 à 500 m, **surface Carrez** quand elle existe, prix d'un parking ou d'une cave du secteur.<br><br>Prix **constaté** (à la date de chaque vente) et prix **actualisé** avec l'indice INSEE-Notaires, **estimation** avec fourchette (le même moteur que l'onglet Estimer, bouton « Estimer ce bien »), **verdict d'annonce** (prix demandé sous, dans ou au-dessus de la fourchette), détection de la **vente probable du bien** lui-même. Les ventes au prix au m² **atypique** sont signalées et écartées du calcul ; les **prix du quartier IRIS du bien** (Géoplateforme de l'IGN) sont affichés à côté de ceux de la commune.<br><br>**Mode simple par défaut** : une seule estimation visible (l'estimation retenue, ajustée selon l'étiquette si l'ajustement s'applique) ; prix au m² du secteur, méthode, repères du quartier et de la commune, prix par groupe d'étiquettes et tableau des ventes sont repliés sous « Détails ». Bouton « Mode détaillé » de l'onglet Marché pour tout déplier (choix mémorisé dans le navigateur). |
| ![Rendement locatif et effet de l'étiquette DPE sur les prix](docs/captures/04-valeur-verte.png) | **Rendement locatif** (Carte des loyers), autres marchés (VEFA, enchères, terrains, locaux commerciaux).<br><br>**Effet de l'étiquette sur les prix** : chaque vente du rayon est rapprochée de son DPE, puis comparée par groupe A–C / D–E / F–G, avec des seuils d'échantillon explicites ; l'écart retenu est mesuré **à surface comparable** (les groupes n'ont pas la même composition). |

### 4. Estimer un bien sans DPE

![Onglet Estimer : estimation pondérée, ajustement selon l'étiquette DPE, verdict d'annonce, carte et comparables à cocher](docs/captures/05-estimer.png)

Adresse, type, surface, pièces, étiquette DPE et prix éventuel : les ventes voisines sont **pondérées** (distance, surface, ancienneté, pièces), actualisées, et chaque comparable peut être **coché ou décoché** avec recalcul immédiat. Les ventes **atypiques** (hors des barrières de Tukey sur le prix au m²) sont décochées par défaut et peuvent être recochées, et aucune vente ne pèse plus de 20 % de l'estimation (dès 10 comparables). Un **ajustement selon l'étiquette DPE**, fondé sur l'écart de prix constaté entre étiquettes **à surface et quartier IRIS comparables** (autour du bien ou dans la commune), est affiché à part et désactivable ; il n'est appliqué que si les échantillons suffisent (ventes et immeubles distincts) et si l'écart est statistiquement significatif, avec la réserve « corrélation observée, pas un effet causal ». L'**avis de valeur** s'imprime en PDF avec l'en-tête de l'agence.

### 5. Investir

![Onglet Investir : loyer estimé, rendements brut et net, repère communal, alerte DPE](docs/captures/06-investir.png)

Loyer estimé selon le type et le nombre de pièces, ramené **hors charges** (charges saisies, ou part récupérable de 70 % par défaut, hypothèse modifiable ; sinon libellé « charges comprises (approximation) »), **rendement brut et net** (frais de notaire, travaux, charges, taxe foncière), **repère communal** tiré des ventes DVF du site (médiane des 24 derniers mois et prix actualisé, les mêmes chiffres que l'onglet Commune), rappel des **interdictions de louer** selon l'étiquette.

- **Encadrement des loyers** (Paris, Lyon-Villeurbanne, Lille-Hellemmes-Lomme, Bordeaux, Montpellier, Grenoble, Est Ensemble, Plaine Commune, Pays basque) : arrêté en vigueur à la date du jour, zone trouvée à partir de l'adresse (ou choisie, ou fourchette de toutes les zones), loyer de référence, majoré et minoré en €/m² **hors charges**, **plafond mensuel** = majoré × surface, mention du complément de loyer. **Le loyer retenu est plafonné par défaut** (bas de la fourchette si la zone ou l'époque est inconnue), avec le badge « Au-dessus du plafond : +X € » ; case « Ignorer l'encadrement » pour garder le loyer estimé. Statut juridique daté et replié (expérimentation prolongée jusqu'en novembre 2028 par la loi n° 2026-1072 du 21/11/2026, lien vers le Journal officiel sur Légifrance) ; seul l'arrêté préfectoral fait foi. Le même bloc figure sur la fiche du bien (onglet Marché), avec l'époque déduite du DPE et un lien vers Investir prérempli.
- **Zonage A/B/C** de la commune (repère de tension du marché).
- **Tension locative** (bloc repliable) : zone tendue selon le zonage dit « TLV » du ministère (décret du 22/12/2025) et ses conséquences (préavis, taxe sur les logements vacants, encadrement de l'évolution des loyers à la relocation), part de logements vacants, de résidences secondaires, de résidences principales louées (dont HLM) et évolution de la population (recensement INSEE 2023), comparées à la ville (pour un arrondissement), au département et à la France. Aucun indice synthétique : ces chiffres ne mesurent ni les loyers ni le délai de relocation.
- **Financement et fiscalité** (bloc repliable) : mensualité, assurance emprunteur, vacance, gestion, PNO, charges non récupérables, **cash-flow** et effort d'épargne, repères HCSF (35 %, 25 ans), impôt estimé et **rendement net-net** en micro-foncier, régime réel (déficit foncier imputable plafonné à 10 700 € ; plafond majoré de 21 400 € rappelé, non simulé), micro-BIC et **LMNP au réel** (amortissement du bâti hors terrain et du mobilier) ; en meublé, les recettes comprennent les charges récupérables remboursées par le locataire (impots.gouv.fr ; BOFiP BOI-BIC-CHAMP-40-10, § 110) et l'abattement de 50 % du micro-BIC (305 € au minimum, article 50-0 du CGI) porte sur ce total ; barèmes des revenus 2026 datés et vérifiés sur les sources officielles (Légifrance, BOFiP, impots.gouv.fr). Simulation simplifiée, hors situation personnelle : pas un conseil fiscal.

### 6. Le marché d'une commune

| | |
|---|---|
| ![Onglet Commune : prix médians et évolution trimestrielle](docs/captures/07-commune.png) | Prix médian récent et sur 5 ans, **évolution trimestrielle**, prix par nombre de pièces, **classement des rues**. |
| ![Carte du prix au m² par section cadastrale et valeur verte de la commune](docs/captures/08-commune-carte.png) | **Carte du prix au m² par section cadastrale** et **valeur verte de la commune** : écart de prix selon l'étiquette DPE, calculé sur l'ensemble des ventes à surface et quartier IRIS comparables (format v4). |

**Prix par quartier (IRIS)** : dans les communes découpées par l'INSEE (en général 5 000 habitants et plus, arrondissements à Paris, Lyon, Marseille), un tableau triable donne pour chaque quartier IRIS le nombre de ventes, la médiane au m², la fourchette, le prix actualisé et la fiabilité (quartiers d'au moins 5 ventes ; lignes grisées sous 30). Les ventes sont rattachées au quartier par la position de leur parcelle (contours IGN, Licence Ouverte). Boutons « ? » et [glossaire](https://scarlaty.github.io/dpe-finder/glossaire.html) pour les indicateurs (médiane actualisée, nombre effectif, valeur verte, R² ajusté…).

**Tension locative** de la commune (le même bloc que dans Investir), avec en plus le **taux de rotation** : ventes par année complète rapportées au parc de logements.

**Comparateur de communes** (`#/communes`, onglet « Comparer les communes » du menu) : communes choisies une à une ou toutes celles d'une intercommunalité (ex. Métropole Européenne de Lille), Paris, Lyon et Marseille étant détaillées par arrondissement ; une ligne par commune et par type (appartement, maison) avec la médiane au m² sur 24 mois, la fourchette, le nombre de ventes, l'**évolution sur 1 et 3 ans** et l'**écart à la médiane du groupe** pour repérer les secteurs sous le niveau des voisins (un prix bas n'est pas forcément une affaire). Tri sur toutes les colonnes, lignes de moins de 30 ventes signalées ou masquables, détail par quartier IRIS, par section cadastrale et par rue, export CSV, état dans l'URL.

### 7. Outils pro : prospection et gisement de passoires

Regroupés dans le menu **« Outils pro »** parce qu'ils listent des logements identifiables : Prospection, et Passoires (bloc replié de la vue Commune, ouvert directement par le menu).

| | |
|---|---|
| ![Onglet Prospection : DPE récents d'un secteur sur carte et en tableau](docs/captures/09-prospection.png) | **DPE récents** d'un secteur (7 à 90 jours), filtrés par type et étiquette, sur carte, en tableau et en CSV ; prospections enregistrées avec compteur de nouveautés. |
| ![Gisement de passoires : valeur estimée avec décote, écart de valeur brut et écart net après travaux](docs/captures/10-passoires.png) | **Gisement de passoires** d'une commune : valeur estimée avec la décote que la fiche applique à un bien F ou G (modèle de la commune à surface et quartier IRIS comparables, format v4 ; avec des données plus anciennes, rapport brut des médianes, signalé comme repli), **écart de valeur brut** (hors travaux) et, si vous saisissez un coût de travaux au m², **écart net** ; statut de location. |

> Mention RGPD affichée dans l'outil : un courrier adressé à partir de ces données doit informer le destinataire (identité, objet, origine des données) et lui permettre de s'opposer simplement ; tenir une liste d'opposition ; pas de rapprochement avec DVF ou des annonces (renvoi à la fiche CNIL sur la prospection par courrier postal). Les DPE n'ont pas de champ nominatif, mais leurs compléments d'adresse en contiennent parfois : ils sont filtrés à l'affichage.

### 8. Sur mobile

<p align="center">
  <img src="docs/captures/11-mobile-commune.png" alt="Vue Commune sur mobile" width="260">
  &nbsp;&nbsp;
  <img src="docs/captures/12-mobile-fiche.png" alt="Fiche d'un bien sur mobile" width="260">
</p>

Interface pensée pour le téléphone : tableaux en cartes, cibles tactiles de 44 px, bandeau compact ; une fiche ouverte par lien direct s'affiche en premier (formulaire replié), onglets défilables signalés. Navigation au clavier et lecteurs d'écran pris en compte (lien d'évitement, onglets ARIA, libellés, tableaux équivalents aux graphiques, contrastes renforcés).

*Captures réalisées à Lyon 3e ; les adresses sont volontairement floutées.*

### 9. Extension navigateur (Leboncoin, SeLoger, PAP)

Sur une annonce de vente que vous consultez, un panneau affiche l'**écart du prix au m² à la médiane DVF de la commune** (« −12 % vs médiane commune », moitié centrale des ventes, ajustement selon l'étiquette DPE comme sur le site) et, en option, au **quartier IRIS** de l'annonce, l'**historique des prix vus** sur votre ordinateur (baisses en € et en %), l'**ancienneté** de l'annonce (« en ligne depuis N jours », annonce remontée) et les **republications probables** (même empreinte DPE sous une autre annonce déjà vue), avec un bouton vers l'analyse complète dans DPE Finder.

- **Badges dans les résultats de recherche** (Leboncoin, SeLoger) : sous chaque annonce de la page affichée, écart à la médiane de la commune (« −12 % vs médiane commune »), position dans la fourchette et rappel de l'historique (annonce suivie, baisse depuis la première visite). Désactivables dans le menu.
- **Section « Investir »** du panneau (repliée par défaut) : loyer d'annonce estimé, plafond de l'**encadrement des loyers** dans les communes encadrées (zone trouvée par la position de l'annonce si elle est précise ; loyer plafonné par défaut, comme sur le site), rendements brut et net, cash-flow avant impôt avec hypothèses modifiables, et bouton « Ouvrir dans Investir » prérempli.
- **Vente DVF probable** : pour une annonce suivie placée à la rue près (Leboncoin avec adresse, PAP), recherche espacée dans les ventes DVF publiées, à partir de 4 mois après la publication ; une seule vente compatible donne « vendue probablement le … à … € (écart avec le dernier prix affiché) », avec un niveau de confiance. **Désactivée par défaut**, à activer dans le menu.
- **Version 0.10.0** : quartier IRIS, section « Investir » et vente DVF sont des **fonctions facultatives** (autorisations demandées seulement quand vous les activez dans le menu) ; « Lecture partielle » signalée dans le panneau quand la page d'un portail semble avoir changé de format (compteur local dans le menu).

L'extension lit seulement la page affichée, n'interroge jamais les portails et garde tout dans le navigateur. **Téléchargement (Chrome, Edge, Firefox) et guides d'installation : [page Extension navigateur](https://scarlaty.github.io/dpe-finder/extension.html)** (installation manuelle en mode développeur tant que l'extension n'est pas sur les magasins). Autorisations et limites : [extension/README.md](extension/README.md) · [confidentialité](https://scarlaty.github.io/dpe-finder/confidentialite.html).

---

## Comment ça marche

```mermaid
flowchart LR
  U[Navigateur] -->|recherche, fiche| ADEME[(API ADEME<br>DPE, audits)]
  U -->|ventes par section| DVF[(API DVF<br>Etalab)]
  U --> AUTRES[(INSEE, IGN, Géorisques,<br>data.gouv, Panoramax)]
  U -->|vue Commune| PAGES[GitHub Pages<br>data/communes/*.json]
  GA[GitHub Action<br>contrôle mensuel] -->|fichiers DVF + DPE| AGG[Agrégats par commune]
  AGG -->|archive de release| PAGES
```

- **Aucun serveur, aucun compte** : tout est appelé depuis le navigateur, sur des API publiques compatibles CORS. Favoris, recherches et logo d'agence restent **dans le navigateur** (`localStorage`).
- **Une seule exception** : les statistiques par commune, impossibles à calculer en direct, sont précalculées par une GitHub Action puis publiées avec le site (voir [Données par commune](#données-par-commune)).
- **Sans étape de build** : scripts classiques chargés en `defer` (l'affichage n'attend pas les scripts), le site s'ouvre aussi directement depuis `index.html`. À la publication, chaque `js/` et `css/` reçoit une empreinte de version `?v=<hash>` (`scripts/site/empreintes.js`) : un fichier modifié change d'URL malgré le cache de GitHub Pages.

---

## Sources de données

| Source | Usage | Licence |
|---|---|---|
| [ADEME – DPE logements existants](https://data.ademe.fr/datasets/dpe03existant), DPE avant juillet 2021, audits énergétiques | DPE, historique, travaux, prospection | Licence Ouverte 2.0 |
| [DVF – DGFiP / Etalab](https://app.dvf.etalab.gouv.fr/) | Ventes immobilières ; vente probable d'une annonce suivie (extension) | Licence Ouverte 2.0 |
| [INSEE – indices des prix des logements anciens](https://www.insee.fr/fr/statistiques/serie/010567059) | Actualisation des prix | Licence Ouverte 2.0 |
| [INSEE – recensement de la population 2023](https://portail-api.insee.fr/) (API Melodi, `DS_RP_SERIE_HISTORIQUE`, `DS_RP_LOGEMENT_PRINC`) | Tension locative : vacance, résidences secondaires, locataires, population, rotation | Licence Ouverte 2.0 |
| [Carte des loyers](https://www.data.gouv.fr/fr/datasets/carte-des-loyers-indicateurs-de-loyers-dannonce-par-commune-en-2024/) et rendement locatif (data.gouv) | Loyers, rendement (site et extension) | Licence Ouverte 2.0 |
| [Registre national des copropriétés](https://www.data.gouv.fr/fr/datasets/registre-national-dimmatriculation-des-coproprietes/) | Syndic, lots | Licence Ouverte 2.0 |
| [Géorisques](https://www.georisques.gouv.fr/) | Risques naturels et technologiques | Licence Ouverte 2.0 |
| [IGN Géoplateforme](https://geoservices.ign.fr/), [API Carto cadastre](https://apicarto.ign.fr/api/doc/cadastre), [cadastre Etalab](https://cadastre.data.gouv.fr/) | Orthophotos, géocodage, parcelles, sections, contours IRIS (quartier du bien, agrégats) ; API Carto aussi dans l'extension (vente probable) | Licence Ouverte 2.0 |
| [geo.api.gouv.fr](https://geo.api.gouv.fr/) | Communes, départements | Licence Ouverte 2.0 |
| [Panoramax](https://panoramax.fr/) | Photos de rue | Licence propre à chaque photo (souvent Licence Ouverte 2.0 ou CC BY-SA 4.0) : auteur et licence affichés avec chaque photo |
| [Zonage A/B/C](https://www.data.gouv.fr/fr/datasets/656715871172d08f8f680063/) (ministère du Logement, data.gouv) | Tension du marché de la commune | Licence Ouverte 2.0 |
| [Zonage TLV](https://www.data.gouv.fr/datasets/liste-des-communes-selon-le-zonage-tlv-1) (ministère de la Transition écologique, data.gouv) | Zone tendue de la commune | Licence Ouverte 2.0 |
| [Loyer Conforme – encadrement des loyers](https://loyerconforme.com/open-data/encadrement-des-loyers) (producteur privé, agrégation des arrêtés préfectoraux) | Loyers de référence, zones, arrêtés (site et extension) ; le site publie des **extraits par territoire** (`data/encadrement/`, recalculés à chaque publication et chaque mois par `scripts/encadrement/extraits.js`, `NOTICE.txt`), lus en priorité par le navigateur au lieu des 6 + 1,6 Mo de la source (repli sur la source en `file://` ou si l'extrait manque ou n'est plus à jour) | **ODbL** — attribution « Loyer Conforme, ODbL » affichée dans l'application et l'extension ; extraits sous la même licence |
| [OpenStreetMap](https://www.openstreetmap.org/copyright) | Fond de plan | ODbL |
| Esri World Imagery | Fond satellite | Conditions d'utilisation d'Esri ; crédit « Powered by Esri &#124; Source: Esri, Vantor, Earthstar Geographics, and the GIS User Community » |

**Bon usage** : les fiches portent une balise `noindex` (conditions de réutilisation de DVF) ; aucune donnée personnelle n'est collectée ni transmise.

---

## Licence et mentions

Code source © 2026 scarlaty, tous droits réservés ([LICENSE](LICENSE)) : consultable sur GitHub, aucune licence de réutilisation accordée. Les données
affichées restent sous leurs licences propres (Licence Ouverte 2.0, ODbL, licences Panoramax, conditions Esri…), listées dans
[mentions.html](https://scarlaty.github.io/dpe-finder/mentions.html) avec l'hébergeur, l'éditeur et la confidentialité du site (aucun cookie, stockage local, services
appelés par le navigateur). Glossaire des indicateurs : [glossaire.html](https://scarlaty.github.io/dpe-finder/glossaire.html).

---

## Démarrer

- **En ligne** : https://scarlaty.github.io/dpe-finder/
- **En local** : ouvrir `index.html` dans un navigateur. Pour la vue Commune (fichiers JSON), servir le dossier :

```bash
python -m http.server 8000    # puis http://localhost:8000
```

---

## Données par commune

Les fichiers DVF par commune ne sont pas lisibles depuis un navigateur (pas d'en-tête CORS). Une GitHub Action précalcule donc des agrégats JSON par commune (prix au m² par trimestre, pièces, rues, sections cadastrales, quartiers IRIS, valeur verte DVF × DPE avec son modèle à surface et quartier comparables ; format v4), publiés avec le site sous `data/communes/<dep>/<insee>.json`. Format : [`scripts/communes/FORMAT.md`](scripts/communes/FORMAT.md). Ces fichiers ne sont **jamais commités** dans la branche principale.

**Fonctionnement**

- Workflow « Données DVF par commune » (`.github/workflows/donnees-communes.yml`) : un **contrôle mensuel** léger (le 1er du mois) compare les fichiers geo-dvf (ETag, date, taille) à la signature stockée dans `meta.json` de la dernière archive, et ne reconstruit que s'ils ont changé. DVF est mis à jour deux fois par an, mais pas forcément à une date fixe : d'où un contrôle mensuel plutôt qu'un cron biannuel. Un lancement manuel reconstruit toujours. La reconstruction lance `scripts/communes/build.js` en 6 groupes de départements en parallèle (`timeout-minutes: 350` par groupe, limite GitHub : 360 ; la durée réelle reste à mesurer au premier lancement : en local, le département 69 prend de 1 à 7 minutes selon la vitesse de l'API ADEME), fusionne les parties, puis publie l'archive versionnée `communes-AAAAMMJJ-HHMM.tar.gz` (et `meta.json`) dans la release GitHub au tag fixe `donnees-communes`. L'ancienne archive n'est supprimée qu'après l'envoi réussi de la nouvelle.
- Garde-fous : une source dégradée (fichier DVF absent, ADEME tronquée, indice INSEE, région ou contours IRIS de l'IGN indisponibles, moins de 80 % des ventes rattachées à un IRIS) fait échouer le groupe et donc la publication ; la publication échoue aussi si le nombre de communes baisse de plus de 10 % par rapport à l'archive précédente (case « forcer » du lancement manuel pour l'accepter).
- Workflow « Publier le site » (`.github/workflows/publier-site.yml`) : à chaque push sur `main`, à la demande, et à la fin réussie du workflow de données. Il copie le site, y ajoute la dernière archive de la release (si la release n'existe pas, il publie sans données, sans échouer ; si le téléchargement échoue, il échoue au lieu de publier un site vide), les extraits d'encadrement (garde-fou de la source — en-têtes, nombre de territoires, taille… — : échec de l'exécution mensuelle, sinon publication sans extraits ; source en panne : publication sans extraits) et les empreintes `?v=`, puis déploie sur GitHub Pages. Il tourne aussi le 2 de chaque mois (extraits rafraîchis).
- **Suivi** : chaque reconstruction publie un résumé (durée et départements en échec par groupe, version du format, communes, ventes, part des ventes rattachées à un IRIS) ; un échec de l'exécution planifiée ouvre (ou commente) l'issue « Données DVF par commune : échec du contrôle mensuel ». Un contrôle réussi sans rien de neuf, comme chaque publication de données (job `publier`), inscrit sa date dans `meta.verifie` (`scripts/communes/verifie.js`), reportée sur le site (première date au prochain contrôle ou à la prochaine publication de données ; d'ici là, la sonde se fonde sur la génération). La **sonde de fraîcheur** (`js/fraicheur.js`) avertit en pied de page si les agrégats ne sont plus à jour (45 jours après `verifie`, sinon 240 jours après la génération) ou pas au format attendu.
- Un cron mensuel maintient aussi le workflow actif : GitHub désactive les workflows planifiés après 60 jours sans activité du dépôt. S'il est désactivé quand même : onglet Actions → « Données DVF par commune » → « Enable workflow ».

**Réglage unique** : dans le dépôt, Settings → Pages → Build and deployment → Source : « GitHub Actions ».

**Lancer à la main** : onglet Actions → « Données DVF par commune » → Run workflow ; le champ « Départements » est facultatif (ex. `69,01` ; vide : toute la France). Une exécution partielle est fusionnée avec l'archive précédente (si cette archive existe mais ne peut pas être téléchargée, l'exécution échoue plutôt que de la remplacer par un seul département). Le site est redéployé automatiquement à la fin ; « Publier le site » peut aussi être relancé seul.

**Générer en local pour tester** (Node 20 ou plus, aucune dépendance) :

```bash
node scripts/communes/build.js --deps 69 --out data/communes   # ajouter --no-dpe pour sauter la valeur verte (ADEME lente)
python -m http.server 8000    # puis http://localhost:8000/#/commune?insee=69383
```

`data/communes/` est ignoré par git. Options : `--deps 69,01` (défaut : tous, sauf 57, 67, 68, 976 qui n'ont pas de fichiers DVF), `--out`, `--no-dpe` (pas de valeur verte), `--tolerer-dpe` (essai local : produit sans valeur verte si l'ADEME échoue ; jamais utilisé par l'Action), `--no-iris` (essai local sans les contours IRIS : `meta.json` est marqué `sansIris` et `garde.js` en refuse la publication), `--years 2024,2025`. Le code de sortie est non nul si un département échoue (les autres sont traités, un récapitulatif est affiché).

**Après un changement de version du format** (`FORMAT_VERSION`, ex. v3 du lot 9 bis : quartiers IRIS ; v4 : modèle de valeur verte) : une fois la branche fusionnée dans `main`, **relancer le workflow « Données DVF par commune » à la main, champ « Départements » vide** (reconstruction complète ; une exécution partielle est refusée tant que l'archive publiée est dans l'ancien format). À défaut, le contrôle mensuel du 1er détecte la nouvelle version et reconstruit tout de lui-même. D'ici là, le site affiche les données de l'ancien format (sans quartiers avant v3 ; sans ajustement selon l'étiquette depuis la commune avant v4).

---

## Développement

Aucune étape de build : `index.html` charge des scripts classiques (`js/core.js`, `attribution.js`, `glossaire.js`, `formulaires.js`, `cache.js`, `ademe.js`, `parse.js`, `rules.js`, `historique.js`, `travaux.js`, `energie.js`, `technique.js`, `risques.js`, `immeuble.js`, `indices.js`, `export.js`, `favoris.js`, `sauvegarde.js`, `router.js`, `fraicheur.js`, `search.js`, `parcelle.js`, `detail.js`, `market.js`, `natures.js`, `valeurverte.js`, `estimer.js`, `verdict.js`, `encadrement.js`, `tension.js`, `investir.js`, `prospection.js`, `passoires.js`, `commune.js`, `comparateur-communes.js`, dans l'ordre d'`index.html`, tous en `defer`, ce que vérifie `tests/chargement.test.js`) et les feuilles de style de `css/`.

Les fonctions métier (lecture d'annonce, règles DPE et recalcul 2026, score, rapprochement vente ↔ DPE, pondération des comparables, rendements, agrégats par commune…) sont testées :

```bash
node --test tests/*.test.js
```

Ils sont lancés sur chaque pull request (`.github/workflows/tests.yml`) et avant chaque publication : un échec bloque le déploiement. Les tests de péremption (barèmes fiscaux, statut juridique de l'encadrement) échouent sur les PR une fois la date de revérification dépassée, et ne font qu'avertir à la publication (`PEREMPTION=avertir`, `tests/_peremption.js`), pour ne pas bloquer la publication mensuelle des données.

**Tests d'interface** : `PLAYWRIGHT_CORE=<chemin de playwright-core> [CHROMIUM=<exécutable>] node scripts/qa/ui.js` — Chromium, site servi en local, réseau entièrement simulé par les fixtures `tests/fixtures/ui/` (réenregistrement : même commande avec `--enregistrer`) ; recherche, fiche et ses 7 onglets, Estimer, Investir, Commune, comparateurs, mobile, console sans erreur ni violation CSP. Lancés sur chaque PR par `.github/workflows/tests-ui.yml`, avec `web-ext lint` du paquet Firefox (bloquant) et les essais de l'extension dans Chromium et Firefox (non bloquants).

Sécurité : `index.html` a une empreinte SRI sur les fichiers cdnjs (exactitude vérifiable en ligne : `DPEF_VERIF_SRI=1 node --test tests/suivi-ux.test.js`) et une CSP en `<meta>` ; tout nouveau service appelé par le navigateur doit être ajouté à la CSP (contrôlée automatiquement par `tests/site-ux-legal.test.js`) et au tableau de `mentions.html` (contrôlé seulement pour les services déjà recensés dans ce test : liste à compléter).

Extension navigateur (`extension/`, sans bundler) : copies des modules purs du site dans `extension/lib/` à régénérer après un changement de `js/` (`node scripts/extension/sync.js`, vérifié par les tests), paquets Chrome et Firefox par `node scripts/extension/pack.js` (dossier `dist/`, ignoré par git), publiés avec le site par le workflow (`scripts/extension/publier.js` → `telechargements/`, page `extension.html`). Détails : [extension/README.md](extension/README.md).

Feuille de route : [ROADMAP.md](ROADMAP.md).

---

## Limites

- DPE établis depuis juillet 2021 pour la recherche (les plus anciens apparaissent dans l'historique).
- Ventes DVF sur les 5 dernières années, avec environ 6 mois de décalage ; pas de DVF en Alsace-Moselle (livre foncier) ni à Mayotte.
- Prix au m² calculé sur les ventes d'un seul logement ; le prix DVF inclut les dépendances vendues avec (option pour les déduire).
- Loyers d'annonce, charges comprises (ramenés hors charges dans Investir par les charges saisies ou une part récupérable supposée), et non loyers signés. Encadrement des loyers : valeurs hors charges issues d'un agrégateur privé (Loyer Conforme), indicatives ; un territoire dont l'arrêté est échu affiche les dernières valeurs connues avec un avertissement.
- Tension locative : recensement au 1er janvier 2023, zonage TLV en géographie 2025 (seule la liste annexée au décret fait foi) ; rotation sous-estimée (ventes d'un seul logement, parc HLM compris). Comparateur : évolutions approchées à partir des médianes trimestrielles.
- Extension : structure des pages de portails relevée sur peu d'exemples (PAP sur une seule page), pas encore essayée sur de vraies pages (essais automatisés sur fixtures sous Chromium et Firefox) ; la vente DVF retrouvée n'est qu'une correspondance probable, publiée environ 6 mois après la signature.
- Fiscalité simplifiée : taux marginal saisi, première année ; hypothèses d'usage modifiables (part récupérable des charges, amortissement LMNP sur 30 et 7 ans) ; même loyer pour la location nue et meublée ; plafond majoré du déficit foncier (rénovation énergétique) non simulé.
- Le champ « étage » de l'ADEME est souvent mal renseigné ; la couverture Panoramax est inégale hors des villes.
