# Politique de confidentialité — extension DPE Finder

*Version du 1er décembre 2026. Page publiée : https://scarlaty.github.io/dpe-finder/confidentialite.html*

L'extension DPE Finder affiche, sur les annonces de vente de Leboncoin et de SeLoger que **vous consultez vous-même**, une analyse
du prix (comparé aux ventes DVF de la commune), l'historique des prix que vous avez vus et les republications probables, et, dans
la section repliable « Investir », un loyer estimé, le plafond de l'encadrement des loyers, des rendements et un cash-flow simulés.

## Ce que l'extension lit

- Uniquement la page d'annonce affichée dans votre onglet, au moment où vous la consultez : prix, surface, pièces, type de bien,
  étiquettes et valeurs du DPE, code postal, commune, dates de publication et de mise à jour, ancien prix affiché par le portail,
  année de construction et position géographique de l'annonce (section « Investir » : la position sert, dans votre navigateur,
  à situer le bien dans une zone d'encadrement des loyers ; elle n'est ni envoyée ni conservée).
- Sur une page de **résultats de recherche** que vous affichez (badges « position vs marché », désactivables dans le menu de
  l'extension) : les annonces visibles de cette page (identifiant, prix, surface, type de bien, étiquette DPE si elle est fournie, code
  postal, commune). Rien de ces listes n'est conservé, et l'historique n'est que consulté, jamais complété.
- L'extension **n'interroge jamais les portails** : aucune page, aucune API, aucun chargement en arrière-plan. Elle ne charge pas
  d'autres pages de résultats que celle que vous affichez et ne collecte pas d'annonces en masse (l'export du menu ne contient que
  votre propre historique, à votre demande).

## Ce qui est conservé, et où

- Dans le stockage local de votre navigateur (`storage.local`), sur votre ordinateur seulement : pour chaque annonce vue, son
  identifiant et son adresse sur le portail, les critères ci-dessus, la date de première et de dernière visite et les prix vus.
- **Ni description, ni photo, ni titre, ni coordonnées, ni coordonnées de l'annonceur** ne sont conservés.
- 2 000 annonces au plus : au-delà, les moins récemment vues sont effacées.
- Un cache des statistiques des communes des annonces consultées (données publiques, mais la liste révèle les communes consultées ; 40 au plus), effacé au-delà de 7 jours dès que l'extension est active ; et des préférences d'affichage (panneau replié ou non, badges des résultats activés ou non, section « Investir » ouverte ou non).
- Section « Investir » : un cache des loyers des communes consultées (40 au plus) et des données d'encadrement des loyers (liste des
  communes et des arrêtés, et loyers de référence et zones de quelques territoires encadrés seulement, jamais les fichiers complets),
  effacé au-delà de 7 jours. Les hypothèses saisies (apport, taux, durée, charges) ne sont pas conservées.
- Le menu de l'extension permet de supprimer une annonce, de tout effacer, d'exporter ou d'importer l'historique (fichier JSON
  sur votre ordinateur). Désinstaller l'extension efface tout.

## Ce qui est envoyé, et à qui

Pour comparer le prix aux ventes de la commune, l'extension envoie :

| Destinataire | Donnée envoyée | Pourquoi |
|---|---|---|
| `geo.api.gouv.fr` (API Géo de l'État) | le **code postal** de l'annonce (page de résultats : de chacune des communes de la liste, 12 au plus par page) | trouver le code INSEE de la commune |
| `scarlaty.github.io` (site DPE Finder, hébergé par GitHub Pages) | le **code INSEE** (dans l'adresse du fichier demandé) | télécharger les statistiques publiques de la commune |
| `tabular-api.data.gouv.fr` (API tabulaire de data.gouv.fr), seulement si vous ouvrez la section « Investir » (ou l'avez laissée ouverte : elle se charge alors sur chaque annonce) | le **code INSEE** de la commune (dans l'adresse de la requête) | loyer d'annonce estimé (Carte des loyers de l'ANIL) |
| `loyerconforme.com` (données ouvertes Loyer Conforme, ODbL), seulement si vous ouvrez la section « Investir » (ou l'avez laissée ouverte : elle se charge alors sur chaque annonce) | aucune donnée de l'annonce (téléchargement de fichiers publics ; les fichiers volumineux seulement si la commune est encadrée) | encadrement des loyers : communes, arrêtés, loyers de référence, zones |

Ces services reçoivent aussi, comme pour toute requête web, votre adresse IP ; l'extension n'envoie ni cookie ni en-tête
`Referer`. Aucune autre donnée (prix, surface, adresse ou position de l'annonce, hypothèses de financement, historique) ne quitte votre navigateur. Il n'y a **aucun
serveur propre à l'extension**, aucun compte, aucune mesure d'audience, aucune publicité, aucune revente de données.

Le bouton « Analyse complète dans DPE Finder » ouvre le site dans un nouvel onglet avec les critères de l'annonce dans le
fragment de l'adresse (après `#`), qui n'est pas transmis au serveur ; le site interroge ensuite les API publiques décrites dans
son pied de page. Le bouton « Ouvrir dans Investir » fait de même (critères de l'annonce, hypothèses saisies et, si elle est précise,
position de l'annonce, dans le fragment de l'adresse).

## Autorisations demandées

- `storage` : historique local décrit ci-dessus.
- Accès à `www.leboncoin.fr` et `www.seloger.com` : lire la page d'annonce affichée et suivre la navigation interne du portail.
- Accès à `geo.api.gouv.fr` et `scarlaty.github.io` : les deux requêtes décrites ci-dessus.
- Accès à `tabular-api.data.gouv.fr` et `loyerconforme.com` : les requêtes de la section « Investir » décrites ci-dessus.

Sous Firefox, la déclaration de collecte de données indique « contenu des sites web » (`websiteContent`) : c'est l'envoi du code
postal et du code INSEE décrit ci-dessus.

## Contact

Questions ou signalements : https://github.com/scarlaty/dpe-finder/issues
