# Tension locative par commune

Branche `feature/tension-locative`. Le bloc « Tension locative » est affiché à deux endroits :

- dans **Investir**, sous le badge du zonage A/B/C, replié : le résumé indique la zone tendue et la vacance ;
- dans l'onglet **Commune**, sous la valeur verte. Il apparaît aussi quand la commune n'a pas de fichier DVF (moins de 5 ventes,
  Alsace-Moselle, site ouvert en `file://`), car ses sources ne dépendent pas des agrégats DVF.

Tout est lu **en direct** dans le navigateur. Les deux sources ont un en-tête CORS : il n'y a ni précalcul, ni fichier commité, ni
modification du pipeline.

## Fonctionnalité

| Indicateur | Définition | Source |
|---|---|---|
| Zone tendue | Catégorie de la commune dans le zonage dit « TLV ». Un arrondissement de Paris, Lyon ou Marseille prend le statut de la ville. Voir le détail des catégories ci-dessous. | Ministère de la Transition écologique, data.gouv |
| Logements vacants | `DW_VAC / _T`, en % des logements | INSEE, `DS_RP_SERIE_HISTORIQUE` |
| Résidences secondaires et logements occasionnels | `DW_SEC_DW_OCC / _T`, en % des logements | idem |
| Résidences principales louées | `TSH=200 / TSH=_T`, en % des résidences principales | INSEE, `DS_RP_LOGEMENT_PRINC` |
| dont HLM | `TSH=221` (locataire du parc social, logement vide), en % des résidences principales | idem |
| Évolution de la population | Taux annuel moyen entre le dernier recensement et le plus récent distant d'au moins 5 ans (aujourd'hui 2017 → 2023). La variation totale est donnée en note. | INSEE, `DS_RP_SERIE_HISTORIQUE` (`POP`) |
| Rotation (onglet Commune seulement) | Ventes retenues (appartements et maisons) par **année civile complète** de la période DVF, rapportées aux logements du recensement. Une année est complète si la première vente du département date au plus tard du 15 janvier et la dernière au plus tôt du 24 décembre. | Fichier commune (`types.*.annees`, FORMAT.md) + INSEE |

Catégories de zone tendue et conséquences affichées :

- **« 1. Zone tendue »** : agglomération de plus de 50 000 habitants.
  - Préavis d'un mois pour un logement vide.
  - Taxe sur les logements vacants.
  - Majoration possible de la taxe d'habitation sur les résidences secondaires.
  - Encadrement de l'évolution des loyers à la relocation : décret n° 2026-644, baux signés jusqu'au 31/07/2027. La date est
    contrôlée : passé ce jour, le bloc demande de vérifier que le décret a été reconduit.
- **« 2. Zone touristique et tendue »** (libellé officiel, repris par le badge) :
  - taxe sur les logements vacants et majoration possible ;
  - **ni** préavis réduit, **ni** encadrement de l'évolution des loyers.
- **« 3. Non tendue »** :
  - préavis de droit commun ;
  - taxe sur les logements vacants possible sur délibération de la commune.

**Repères de comparaison** : la ville entière pour un arrondissement, le département (sauf Paris, où il se confond avec la ville) et
la France.

**Phrase de lecture** : elle compare chaque part au premier repère qui a des données (la ville, sinon le département, sinon la France).
- La part est dite « proche » si l'écart **entre les valeurs affichées** est inférieur à 0,5 point (vacance), 1 point (résidences
  secondaires) ou 2 points (résidences louées).
- Sinon, elle est dite « supérieure » ou « inférieure », avec l'écart en points.
- Les seuils sont rappelés dans le bloc.

**Aucun indice synthétique.** Le bloc précise que ces indicateurs ne mesurent ni les loyers ni le délai de relocation. Sous 50
logements, il n'affiche pas de phrase de lecture mais un avertissement.

**Accessibilité** :
- tableau avec `caption`, en-têtes de lignes et de colonnes, et version empilée sur mobile (`data-label`) ;
- région `role="status"` / `aria-live="polite"` **hors** du `<details>` replié, qui annonce un résumé court ;
- résumé du `<details>` qui signale « en partie indisponible » ;
- bouton « Réessayer » dès qu'une partie échoue (zonage, série INSEE ou statut d'occupation) ; le focus revient ensuite dans le bloc.

**Cache** (`js/cache.js`, IndexedDB, clés versionnées `ten|v1`) :
- zonage : 7 jours ;
- recensement : 30 jours, seulement si les deux requêtes ont abouti ;
- un résultat partiel n'est gardé ni en cache ni en mémoire de session ;
- la ressource de repli du zonage (API du jeu en échec) n'est pas mise en cache.

## Sources, licences, accès

| Source | URL | Licence | Millésime | CORS / accès |
|---|---|---|---|---|
| **Zonage TLV** (ministère de la Transition écologique) | Jeu `https://www.data.gouv.fr/datasets/liste-des-communes-selon-le-zonage-tlv-1` (id `657c88da2947e13be0597058`), ressource CSV `efe71da1-15f8-4526-bcb8-5b9a9419c58c`. Lecture : `https://tabular-api.data.gouv.fr/api/resources/<id>/data/?CODGEO25__exact=<code>&page_size=1` | Licence Ouverte 2.0 | Décret n° 2025-1267 du 22/12/2025 (colonne « Zonage TLV post décret 22/12/2025 »), COG 2025, fichier du 30/12/2025 | CORS `*` (API des jeux et API tabulaire) |
| INSEE, recensement, API Melodi | `https://api.insee.fr/melodi/data/DS_RP_SERIE_HISTORIQUE` et `…/DS_RP_LOGEMENT_PRINC` | Licence Ouverte | RP 2023 (publié en juin 2026), géographie au 01/01/2026 | **L'origine est renvoyée**, y compris `null` (file://) ; sans clé ; `Cache-Control: max-age=600` ; débit anonyme non exposé |

**Volume par commune** : 4 petites requêtes. Deux servent au zonage : l'API du jeu et le profil, toutes deux mises en cache, puis
une ligne par commune. Deux autres vont à Melodi, à raison d'une par jeu, avec 3 ou 4 territoires (`GEO` répété) : environ
45 + 30 Ko, en 0,5 à 1,5 s.

**Résistance aux mises à jour du zonage** : la ressource la plus récente est retrouvée par l'API du jeu (CSV dont le titre contient
« Zonage TLV »). Le code est en repli. Les colonnes sont lues dans le profil :
- code commune : `^CODGEO` ;
- zonage : dernière colonne `^Zonage TLV`.

Un nouveau fichier du ministère est donc pris sans changer le code. Une valeur de zonage non reconnue n'est pas interprétée : le bloc
affiche « valeur non reconnue ».

### Pourquoi pas la liste DILA ni un précalcul

La première version précalculait la liste du simulateur de service-public.fr : le fichier `TaxeLogementVacant.json` du dépôt GitLab
`pidila/sp-simulateurs-data`, sans CORS. La revue a montré que ce fichier n'avait **pas** été mis à jour depuis le 10/11/2023 et
ignorait le décret du 22/12/2025. La vérification sur le fichier du ministère montre 5 écarts :
- Boëge (74037) : sortie de la zone tendue ;
- Saint-André-de-Boëge (74226) : passée en zone touristique ;
- Haut Valromey (01187), Pays-de-Montbenoît (25390) et Thoiras-Corbès (30329) : sorties de la zone touristique.

Le jeu du ministère est officiel, à jour et lisible en CORS : le précalcul (script, fichier commité, copie dans le workflow de
publication, test de fraîcheur) a donc été retiré.

### Points vérifiés (Melodi)

- Une requête `GEO=COM-59350` **sans millésime** reçoit une réponse dans la géographie la plus récente (`2026-COM-59350`), pour tous
  les recensements, communes fusionnées comprises : aucun préfixe annuel à maintenir.
- Pour un arrondissement, `COM-69383` échoue : il faut `ARM-69383`.
- Un code disparu (fusion) renvoie HTTP 400 « Aucun territoire trouvé ». Le bloc affiche « commune absente du recensement (code INSEE
  modifié par une fusion ?) ». Pour le zonage, il affiche « commune absente du fichier de zonage ».
- Mayotte renvoie une réponse vide : « Pas de données du recensement ».
- Statut d'occupation : `TSH=200` (locataires) = `211` (privé vide) + `212_222` (meublé) + `221` (parc social vide). Vérifié sur
  Lille, Paris 11e, Paris et la France.
- Robustesse :
  - une observation ventilée par une dimension inattendue (autre que `_T`) est ignorée ;
  - une valeur 0 (année non recensée) est ignorée pour choisir les millésimes ;
  - une page pleine (1 000 observations) déclenche la lecture de la page suivante, car la page 1 ne porte pas `paging.next`.

## Limites

- **Zonage** :
  - seule la liste annexée au décret fait foi (le bloc renvoie au simulateur de service-public.fr) ;
  - le fichier est en géographie 2025 : une commune créée le 01/01/2026 ou un code ancien n'y figure pas, et le bloc le signale
    plutôt que d'afficher « hors zone ».
- **Réforme de la taxe sur les logements vacants au 1er janvier 2027 — À VÉRIFIER SUR LÉGIFRANCE AVANT CETTE DATE.** Selon des
  sources secondaires concordantes (Banque des Territoires, service-public.fr A18896, notaires.fr), le décret n° 2026-831 du
  25/08/2026 fixe les communes de la nouvelle taxe sur la vacance des locaux d'habitation (TVLH, art. 1406 bis du CGI) et abrogerait le
  décret n° 2013-392 au 01/01/2027. Non vérifié ici :
  - le contenu de son annexe ;
  - les renvois de l'article 17 de la loi de 1989 (préavis d'un mois) après l'abrogation.

  Ce que fait le code en attendant :
  - le texte affiché reste général (« les logements vacants y sont taxés ») ;
  - une ressource ou une colonne intitulée « TVLH » est reconnue comme « TLV » ;
  - le bloc affiche « Source peut-être dépassée » si le jeu a été modifié après le fichier retenu, ou si l'identifiant de repli a été
    utilisé.
- **Encadrement de l'évolution des loyers à la relocation** : décret annuel, à reporter chaque été dans `TEN_RELOC` (js/tension.js).
  Après le 31/07/2027, le bloc n'affirme plus rien et demande de vérifier.
- **Recensement** :
  - estimations au 1er janvier 2023 (enquêtes par sondage pour les communes de 10 000 habitants ou plus) ;
  - petites communes très sensibles aux petits effectifs.
- « Résidences principales louées » ne mesure pas la demande. Aucune donnée ouverte par commune ne donne le délai de relocation, le
  nombre de candidats ou les loyers de marché (les loyers d'annonce sont déjà dans Investir).
- **Rotation** :
  - sous-estimée : seules les ventes d'un seul logement sont comptées, hors ventes en l'état futur d'achèvement et ventes en bloc, et
    le parc compte les HLM, rarement vendus ;
  - les années DVF et le parc 2023 sont décalés ;
  - après une fusion récente, le parc couvre la commune fusionnée ;
  - affichée seulement dans l'onglet Commune, car Investir ne charge pas le fichier commune ;
  - pas de délai médian de revente : il n'est pas disponible dans les agrégats.
- Onglet Commune : changer de type de bien reconstruit le bloc. La donnée vient de la mémoire de session : un court « Chargement… »
  s'affiche, mais aucune requête réseau n'est relancée.

## Suites possibles

- Rotation par type (`TDW=1/2`) et sur le parc privé estimé (parc − HLM).
- Niveau de vie médian (Filosofi) et ancienneté d'emménagement (`L_STAY`, ménages installés depuis moins de 2 ans), comme indicateur
  indirect de rotation locative.
- Rendre `TEN_RELOC` « lisible » depuis une source ouverte, s'il en apparaît une, au lieu d'une date maintenue à la main.
- Mention du bloc dans le README et la feuille de route (non modifiés dans cette branche).

## Fichiers

- Nouveaux :
  - `js/tension.js`, `css/tension.css` ;
  - `tests/tension.test.js` ;
  - `tests/fixtures/tension/` : réponses réelles réduites, Melodi pour Lille, Paris 11e et Mayotte, et zonage TLV.
- Modifiés :
  - `js/investir.js` (conteneur près du badge A/B/C) ;
  - `js/commune.js` (conteneur et texte de méthode) ;
  - `index.html` (2 lignes).
