# Politique de confidentialité — extension DPE Finder

*Version du 1er décembre 2026 (extension 0.10.1). Page publiée : https://scarlaty.github.io/dpe-finder/confidentialite.html*

**Objectif unique de l'extension : aider à analyser l'annonce immobilière que vous consultez.** Sur les annonces de vente de
Leboncoin, de SeLoger et de PAP que **vous ouvrez vous-même**, elle affiche une analyse du prix (écart à la médiane des ventes DVF de la
commune et, si vous l'activez, du quartier), l'historique des prix que vous avez vus, les republications probables, et, si vous les
activez, les DPE officiels probables du bien (base publique de l'ADEME), la section « Investir » (loyer estimé, plafond de
l'encadrement des loyers, rendements et cash-flow simulés) et la vente probable du bien une fois publiée dans les données publiques DVF.

**L'extension lit la page que vous consultez ; aucune donnée n'est envoyée au portail ni à un tiers autre que les API publiques
listées ci-dessous.**

Leboncoin, SeLoger et PAP sont cités pour désigner les sites pris en charge ; ce sont des marques de leurs propriétaires respectifs.
DPE Finder n'est ni affilié à ces portails ni approuvé par eux.

## Ce que l'extension lit

- Uniquement la page d'annonce affichée dans votre onglet, au moment où vous la consultez : prix, surface, pièces, type de bien,
  étiquettes et valeurs du DPE, code postal, commune, dates de publication et de mise à jour, ancien prix affiché par le portail,
  année de construction, position géographique de l'annonce (point sur le plan du portail) et sa précision. Section « Investir » :
  la position sert, dans votre navigateur, à situer le bien dans une zone d'encadrement des loyers, sans être envoyée ni conservée
  pour cet usage ; quartier IRIS et recherche de la vente DVF : seule une position arrondie à environ 100 m est envoyée (voir plus bas).
- Sur une page de **résultats de recherche** que vous affichez (badges « −12 % vs médiane commune », désactivables dans le menu de
  l'extension) : les annonces visibles de cette page (identifiant, prix, surface, type de bien, étiquette DPE si elle est fournie, code
  postal, commune). Rien de ces listes n'est conservé, et l'historique n'est que consulté, jamais complété.
- L'extension **n'interroge jamais les portails** : aucune page, aucune API, aucun chargement en arrière-plan. Elle ne charge pas
  d'autres pages de résultats que celle que vous affichez et ne collecte pas d'annonces en masse (l'export du menu ne contient que
  votre propre historique, à votre demande).

## Ce qui est conservé, et où

- Dans le stockage local de votre navigateur (`storage.local`), sur votre ordinateur seulement : pour chaque annonce vue, son
  identifiant et son adresse sur le portail, les critères ci-dessus, la date de première et de dernière visite et les prix vus.
- Si le portail place l'annonce **à la rue près** (Leboncoin quand l'annonceur a donné une adresse, PAP), sa position **arrondie à
  environ 100 m** (3 décimales) ; jamais la position précise, ni celle d'une annonce placée au quartier ou à la commune. Et, si la
  recherche de la vente est activée, le résultat de la dernière recherche (date, prix, surface, position de la vente publiée, niveau
  de confiance).
- **Ni description, ni photo, ni titre, ni coordonnées de l'annonceur** ne sont conservés.
- 2 000 annonces au plus : au-delà, les moins récemment vues sont effacées.
- Un cache des statistiques des communes des annonces consultées (données publiques, mais la liste révèle les communes consultées ; 40
  au plus), effacé au-delà de 7 jours dès que l'extension est active ; et des préférences (panneau replié ou non, badges des résultats
  activés ou non, section « Investir » ouverte ou non, recherche de la vente activée ou non).
- Un compteur des **lectures partielles** (page d'un portail lue sans sa source structurée habituelle : le portail a peut-être
  changé de format) : nombre par portail, date de la dernière et identifiants des 20 dernières annonces concernées (pour ne pas les
  compter deux fois). Il est affiché dans le menu et **n'est envoyé nulle part**.
- Section « Investir » : un cache des loyers des communes consultées (40 au plus) et des données d'encadrement des loyers (liste des
  communes et des arrêtés, et loyers de référence et zones de quelques territoires encadrés seulement, jamais les fichiers complets),
  effacé au-delà de 7 jours. Les hypothèses saisies (apport, taux, durée, charges) ne sont pas conservées.
- Quartier IRIS : la réponse (code et nom du quartier d'une position arrondie) est gardée en mémoire une heure au plus, jamais
  écrite sur le disque.
- DPE probables : le résultat de chaque recherche (3 DPE au plus : numéro, adresse publiée par l'ADEME, date, étiquettes, valeurs,
  niveau de confiance), rangé sous les critères envoyés (code postal, type, surface, consommation, émissions, étiquettes : la liste
  révèle donc les critères des annonces consultées), jamais sous l'annonce ; utilisé 24 heures au plus (entrées plus anciennes effacées au démarrage suivant de l'extension), 50 recherches au plus ; effacé en décochant la fonction ou par « Tout effacer ».
- Le menu de l'extension permet de supprimer une annonce, de tout effacer, d'exporter ou d'importer l'historique (fichier JSON
  sur votre ordinateur). Désinstaller l'extension efface tout.

## Ce qui est envoyé, et à qui

**Toujours** (fonction principale), pour comparer le prix aux ventes de la commune :

| Destinataire | Donnée envoyée | Pourquoi |
|---|---|---|
| `geo.api.gouv.fr` (API Géo de l'État) | le **code postal** de l'annonce (page de résultats : de chacune des communes de la liste, 12 au plus par page) | trouver le code INSEE de la commune |
| `scarlaty.github.io/dpe-finder` (site DPE Finder, hébergé par GitHub Pages) | le **code INSEE** (dans l'adresse du fichier demandé) | télécharger les statistiques publiques de la commune |

**Seulement si vous activez la fonction** dans la rubrique « Fonctions facultatives » du menu de l'extension (chacune demande au
navigateur l'accès au service concerné, que vous confirmez ; décocher retire cet accès, que vous pouvez aussi retirer dans les
réglages du navigateur) :

| Fonction | Destinataire | Donnée envoyée | Pourquoi |
|---|---|---|---|
| DPE officiels probables de l'annonce | `data.ademe.fr` (API de l'ADEME, base « DPE Logements existants (depuis juillet 2021) », la même que le site DPE Finder) | les critères de l'annonce : **code postal**, **type de bien**, plages de **surface**, de **consommation** et d'**émissions** autour des valeurs affichées, **étiquettes** énergie et GES ; une recherche par annonce ouverte (3 pages au plus, requêtes espacées d'au moins une seconde), refaite au plus une fois par 24 heures pour les mêmes critères | afficher dans le panneau les 1 à 3 DPE publiés les plus proches de l'annonce, classés comme sur le site |
| Comparer au quartier (IRIS) | `data.geopf.fr` (Géoplateforme de l'IGN, service WFS public) | la **position arrondie à environ 100 m** d'une annonce placée à la rue près, dans une commune dont les prix par quartier sont publiés ; une fois par annonce ouverte | trouver le quartier IRIS de l'INSEE qui contient ce point (code et nom seulement) |
| Section « Investir », à son ouverture (ou si vous l'avez laissée ouverte : elle se charge alors sur chaque annonce) | `tabular-api.data.gouv.fr` (API tabulaire de data.gouv.fr) | le **code INSEE** de la commune (dans l'adresse de la requête) | loyer d'annonce estimé (Carte des loyers de l'ANIL) |
| Section « Investir » (idem) | `loyerconforme.com` (données ouvertes Loyer Conforme, ODbL) | aucune donnée de l'annonce (téléchargement de fichiers publics ; les fichiers volumineux seulement si la commune est encadrée) | encadrement des loyers : communes, arrêtés, loyers de référence, zones |
| Rechercher la vente des annonces suivies dans DVF (**désactivée par défaut**) | `apicarto.ign.fr` (API Carto de l'IGN, cadastre) | un **rectangle d'environ 500 m** autour de la position arrondie de l'annonce | trouver les sections cadastrales voisines |
| (idem) | `app.dvf.etalab.gouv.fr` (API DVF d'Etalab, la même que le site DPE Finder) | le **code INSEE** de la commune et le **code de section cadastrale** (4 sections au plus) | télécharger les ventes publiques de ces sections |
| (idem) | `geo.api.gouv.fr` | le **code postal**, si la commune n'est pas déjà connue | trouver le code INSEE |

La recherche de la vente ne concerne que les annonces suivies placées à la rue près, **une fois par semaine au plus et par annonce**,
seulement à partir de 4 mois après sa publication et jusqu'à 18 mois après votre dernière visite (une recherche sans résultat n'est
refaite qu'au bout de 30 jours), par lots de 3 annonces au plus espacés d'au moins 6 heures (à l'ouverture du menu de l'extension ou au
démarrage du navigateur). La comparaison (même commune, même type, surface à ±5 %, vente postérieure à la 1re publication, à moins de
250 m, prix plausible) est faite dans votre navigateur ; le résultat (« correspondance probable », avec un niveau de confiance) n'est
qu'une probabilité. Les ventes ne sont publiées dans DVF qu'environ 6 mois après la signature, par mises à jour semestrielles.

Ces services reçoivent aussi, comme pour toute requête web, votre adresse IP ; l'extension n'envoie ni cookie ni en-tête
`Referer`. Aucune autre donnée (prix, identifiant, adresse sur le portail ou position précise de l'annonce, hypothèses de financement,
historique, compteur de lectures partielles ; surface, consommation et émissions hors de la fonction « DPE probables ») ne quitte
votre navigateur. Il n'y a **aucun serveur propre à l'extension**, aucun compte,
aucune mesure d'audience, aucune publicité, aucune revente de données.

Le bouton « Retrouver le DPE de ce bien » ouvre le site dans un nouvel onglet avec les critères de l'annonce dans le
fragment de l'adresse (après `#`), qui n'est pas transmis au serveur ; le site interroge ensuite les API publiques décrites dans
son pied de page. Le bouton « Ouvrir dans Investir » fait de même (critères de l'annonce, hypothèses saisies et, si elle est précise,
position de l'annonce, dans le fragment de l'adresse). Le bouton « Voir la vente dans DPE Finder » ouvre l'onglet Estimer du site
centré sur la vente DVF retenue (position publique de la vente, dans le fragment de l'adresse) ; le site interroge alors lui-même le
cadastre et DVF autour de cette vente. Pour les DPE probables, « Voir la fiche » ouvre la fiche du DPE sur le site (numéro du DPE dans
le fragment de l'adresse) et « Voir tous les résultats » sa recherche avec les critères de l'annonce, comme le bouton « Retrouver le DPE de ce bien ».

## Autorisations demandées

À l'installation (indispensables) :

- `storage` : historique local et préférences décrits ci-dessus.
- Accès à `www.leboncoin.fr`, `www.seloger.com` et `www.pap.fr` : lire la page d'annonce affichée et suivre la navigation interne
  du portail (aucune requête vers ces sites).
- Accès à `geo.api.gouv.fr` et `scarlaty.github.io/dpe-finder/` : les deux requêtes de la fonction principale.

Facultatives, demandées seulement quand vous activez la fonction (`optional_host_permissions`) :

- `data.ademe.fr/data-fair/api/v1/datasets/dpe03existant/` : DPE officiels probables.
- `data.geopf.fr/wfs/` : comparaison au quartier IRIS.
- `tabular-api.data.gouv.fr` et `loyerconforme.com` : section « Investir ».
- `apicarto.ign.fr` et `app.dvf.etalab.gouv.fr` : recherche de la vente.

Sans l'autorisation correspondante, l'extension ne fait aucune requête vers ces services (vérifié avant chaque requête). Sous Firefox,
la déclaration de collecte de données indique « contenu des sites web » (`websiteContent`) : c'est l'envoi du code postal, du code
INSEE, de la section cadastrale, de la position arrondie et des critères DPE de l'annonce décrit ci-dessus.

## Contact

Questions ou signalements : https://github.com/scarlaty/dpe-finder/issues
