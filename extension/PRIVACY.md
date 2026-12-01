# Politique de confidentialité — extension DPE Finder

*Version du 1er décembre 2026. Page publiée : https://scarlaty.github.io/dpe-finder/confidentialite.html*

L'extension DPE Finder affiche, sur les annonces de vente de Leboncoin et de SeLoger que **vous consultez vous-même**, une analyse
du prix (comparé aux ventes DVF de la commune), l'historique des prix que vous avez vus et les republications probables.

## Ce que l'extension lit

- Uniquement la page d'annonce affichée dans votre onglet, au moment où vous la consultez : prix, surface, pièces, type de bien,
  étiquettes et valeurs du DPE, code postal, commune, dates de publication et de mise à jour, ancien prix affiché par le portail.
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
- Un cache des statistiques des communes des annonces consultées (données publiques, mais la liste révèle les communes consultées ; 40 au plus), effacé au-delà de 7 jours dès que l'extension est active ; et des préférences d'affichage (panneau replié ou non, badges des résultats activés ou non).
- Le menu de l'extension permet de supprimer une annonce, de tout effacer, d'exporter ou d'importer l'historique (fichier JSON
  sur votre ordinateur). Désinstaller l'extension efface tout.

## Ce qui est envoyé, et à qui

Pour comparer le prix aux ventes de la commune, l'extension envoie :

| Destinataire | Donnée envoyée | Pourquoi |
|---|---|---|
| `geo.api.gouv.fr` (API Géo de l'État) | le **code postal** de l'annonce (page de résultats : de chacune des communes de la liste, 12 au plus par page) | trouver le code INSEE de la commune |
| `scarlaty.github.io` (site DPE Finder, hébergé par GitHub Pages) | le **code INSEE** (dans l'adresse du fichier demandé) | télécharger les statistiques publiques de la commune |

Ces services reçoivent aussi, comme pour toute requête web, votre adresse IP ; l'extension n'envoie ni cookie ni en-tête
`Referer`. Aucune autre donnée (prix, surface, adresse de l'annonce, historique) ne quitte votre navigateur. Il n'y a **aucun
serveur propre à l'extension**, aucun compte, aucune mesure d'audience, aucune publicité, aucune revente de données.

Le bouton « Analyse complète dans DPE Finder » ouvre le site dans un nouvel onglet avec les critères de l'annonce dans le
fragment de l'adresse (après `#`), qui n'est pas transmis au serveur ; le site interroge ensuite les API publiques décrites dans
son pied de page.

## Autorisations demandées

- `storage` : historique local décrit ci-dessus.
- Accès à `www.leboncoin.fr` et `www.seloger.com` : lire la page d'annonce affichée et suivre la navigation interne du portail.
- Accès à `geo.api.gouv.fr` et `scarlaty.github.io` : les deux requêtes décrites ci-dessus.

Sous Firefox, la déclaration de collecte de données indique « contenu des sites web » (`websiteContent`) : c'est l'envoi du code
postal et du code INSEE décrit ci-dessus.

## Contact

Questions ou signalements : https://github.com/scarlaty/dpe-finder/issues
