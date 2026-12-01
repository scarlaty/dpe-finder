# Extension : section « Investir » du panneau

## Fonctionnalité

Sur une annonce de vente Leboncoin ou SeLoger, le panneau de l'extension propose une section repliable **« Investir : loyer et
rendement »**, fermée par défaut ; les données ne sont demandées qu'à son ouverture (préférence gardée : une section laissée ouverte
se charge sur les annonces suivantes).

- **Loyer d'annonce estimé** : Carte des loyers de l'ANIL (annonces 2024) par l'API tabulaire de data.gouv.fr, comme l'onglet
  Investir du site (ressource selon le type et les pièces, intervalle de prédiction, avertissements de fiabilité). Nature : loyer
  d'**annonce**, **charges comprises**.
- **Encadrement des loyers** (fichiers Loyer Conforme, ODbL), si la commune figure dans `communes.csv` : plafond mensuel **hors
  charges** = loyer de référence majoré × surface. Zone trouvée par la position de l'annonce si elle est précise (Leboncoin
  `location.type` « street » ou « address ») ; sinon zone unique de la commune, zone choisie, ou fourchette de toutes les zones,
  indiquée comme telle. Époque de construction déduite de l'année lue sur l'annonce (SeLoger, `yearOfConstruction`), sinon
  fourchette de toutes les époques ou choix dans la section ; location meublée au choix. Arrêté en vigueur, échu (valeurs
  indicatives) ou à venir ; statut juridique du dispositif daté (`ENC_STATUT`), mentions « Indicatif : seul l'arrêté préfectoral
  fait foi » et « Loyer Conforme, ODbL ». Plafond et loyer d'annonce ne sont pas comparés directement (HC / CC).
- **Rendements brut et net** sur le loyer d'annonce : loyer × 12 / (prix affiché + frais de notaire de 7,5 % par défaut) ; le net
  n'est calculé que si les charges de copropriété ou la taxe foncière sont saisies.
- **Cash-flow avant impôt** : hypothèses éditables (apport, taux, durée, charges, taxe foncière) ; défauts datés du site
  (`INV_FIN_DEFAUT` : 3,5 % sur 20 ans, Crédit Logement/CSA d'octobre 2026 ; assurance 0,30 % ; vacance 1 mois par an).
  Mentions « simulation simplifiée, pas un conseil ».
- **« Ouvrir dans Investir »** : onglet `#/investir?…` du site prérempli (`invHash` : insee, type, surf, pieces, prix, etiq,
  lat/lon si précises, epoque, zone, meuble, apport, taux, duree, charges, taxe), ouvert par le service worker.

Mise en œuvre : `extension/core/renta.js` (logique pure), `extension/content/investir.js` (interface, `textContent` uniquement),
`extension/bg-investir.js` (réseau et caches, appelé par `bg.js`). Calculs **recopiés** du site par `scripts/extension/sync.js`
dans `extension/lib/investir.js` et `extension/lib/encadrement.js` (contrôlés par `--check` et les tests). Extraits du site, sans
changement de comportement : `invUrlLignes`, `encFiltrerLoyers`, `encFiltrerZonage`, `encContexteAvec` (sources injectées).

Données et vie privée : code INSEE envoyé à `tabular-api.data.gouv.fr` ; fichiers publics téléchargés depuis `loyerconforme.com`
(gros fichiers seulement pour une commune encadrée) ; la position de l'annonce ne sert qu'au calcul local de la zone, n'est ni
envoyée ni stockée. Caches `storage.local` (7 jours) : lignes de loyer réduites (40 communes), `communes.csv` et `arretes.csv`
réduits aux colonnes utiles, 6 filtrats au plus (loyers ou zonage d'un territoire ; jamais les fichiers bruts) ; effacés par « Tout effacer ».
Nouvelles autorisations d'hôte : `tabular-api.data.gouv.fr`, `loyerconforme.com` (CSP `connect-src`, PRIVACY.md et
confidentialite.html à jour ; `data_collection_permissions` inchangé : `websiteContent`).

## Limites

- Loyer d'annonce charges comprises, modèle statistique : ni loyer signé, ni état du bien ; rendement sur le prix affiché, souvent
  honoraires d'agence inclus. Pas de fiscalité, de PNO, de charges non récupérables ni de gestion dans la section (onglet Investir).
- Le rendement n'utilise jamais le plafond d'encadrement (natures différentes) ; l'option « utiliser le plafond » reste sur le site.
- Leboncoin : la position « street » / « address » est celle que communique l'annonce et peut être approximative (non vérifiée sur
  des pages réelles avec et sans adresse affichée) ; le panneau le signale et la zone peut être corrigée. SeLoger ne donne qu'un
  quartier (zone en fourchette). Année de construction lue seulement sur SeLoger.
- Autorisations d'hôte ajoutées en `host_permissions` (obligatoires), comme demandé : sous Chrome, la mise à jour d'une version
  publiée demandera aux utilisateurs d'accepter les nouveaux hôtes (extension désactivée d'ici là). Alternative possible :
  `optional_host_permissions` demandées au premier dépliage de la section.
- Pièces estimées d'après la surface : non transmises au lien « Ouvrir dans Investir » (comme la fiche du site) ; le panneau le signale.
- Chaque demande d'encadrement relit l'objet de cache des filtrats (jusqu'à environ 1 Mo) : une clé par filtrat serait plus légère.
- Premier chargement dans une commune encadrée : téléchargement d'environ 7,6 Mo (loyers et zonages de tous les territoires),
  analysés puis abandonnés. Paris : filtrat d'environ 0,7 Mo en cache.
- Hypothèses non conservées d'une annonce à l'autre ; essai automatique sous Chromium seulement.

## Suites possibles

- Conserver les hypothèses de financement (préférences) et proposer TMI / régime fiscal comme sur le site.
- Lire l'année de construction et les charges de copropriété sur Leboncoin quand l'annonce les donne.
- Option « utiliser le plafond comme loyer » dans le panneau, avec loyer hors charges estimé.
