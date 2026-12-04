# Extension : autres portails et écart annonce / vente DVF

Branche `feature/ext-portails-dvf`. Deux volets : (A) lecture d'autres portails, (B) recherche de la vente probable d'une annonce
suivie dans les données publiques DVF.

Principes inchangés : lecture **uniquement** de la page affichée par l'utilisateur, aucune requête vers les portails (ni page, ni API
— jurisprudence Leboncoin c. Entreparticuliers : pas d'extraction substantielle ; protections anti-robots respectées), aucun serveur
propre ni base partagée, données de page insérées par `textContent`, pas de code distant, réseau seulement depuis `bg.js`.

## A. Portails

| Portail | Décision | Source vérifiée (datée) | Motif |
|---|---|---|---|
| **PAP** (`www.pap.fr`) | **ajouté** | page publique d'annonce relevée le 1er décembre 2026 (une requête `curl`, navigateur déclaré, réponse 200) | pages rendues côté serveur ; JSON-LD `Product` complet |
| **Bien'ici** (`www.bienici.com`) | écarté | page d'accueil relevée le 1er décembre 2026 (coquille d'application : seul script JSON = manifeste de modules) ; projet [pepite](https://github.com/jonathan-pyt/pepite) (MIT), commit du 30 août 2026 « fix(bienici): lire l'API realEstateAd.json au lieu du DOM » | aucune donnée intégrée à la page : l'annonce n'arrive que par l'API `realEstateAd.json` du portail, que l'extension ne doit pas appeler ; l'affichage est construit côté client sans structure documentée |
| **Logic-Immo** (`www.logic-immo.com`) | écarté | `curl` du 1er décembre 2026 : 403 DataDome (`captcha-delivery.com`) ; [kami4ka/LogicImmoScraper](https://github.com/kami4ka/LogicImmoScraper) (22 décembre 2025, sans licence) : URL `detail-vente-<id>.htm`, cartes de recherche `data-testid="classified-card-mfe-…"` (même plateforme « MFE » qu'Aviv / SeLoger), page d'annonce lue par sélecteurs génériques ; [Cordierarn/immo-alerte](https://github.com/Cordierarn/immo-alerte) (30 novembre 2026) : « structure jamais observée, DataDome renvoie 403 » | site du même groupe que SeLoger, mais **pas de redirection vérifiée** vers SeLoger et aucune structure de page d'annonce publiée ; pas de contournement de DataDome |
| **Figaro Immobilier** (`immobilier.lefigaro.fr`) | écarté | `curl` du 1er décembre 2026 : 403 Cloudflare ; immo-alerte (30 novembre 2026) : pages de **recherche** en Nuxt 3, `__NUXT_DATA__` → `classifiedsListResponse.classifieds` | structure vérifiée seulement pour les listes de résultats, pas pour la page d'une annonce |

Recherches complémentaires : `gh search code` (« logic-immo.com », « immobilier.lefigaro.fr/annonces/annonce », « pap.fr energy-indice »),
recherche web sur une éventuelle redirection Logic-Immo → SeLoger (aucune trouvée : seulement l'appartenance au même groupe et des
options de visibilité communes).

### PAP : structure lue (`extension/content/adapters/pap.js`)

- URL : `https://www.pap.fr/annonces/<type>-<ville>[-<cp>]-r<id>` (même forme pour les locations).
- JSON-LD `@type: Product` : `sku` = `vente-<id>` ou `location-<id>` (les locations sont ignorées, panneau retiré) ;
  `offers.price` ; `additionalProperty` : `Surface` (« 29.00 »), `Nombre de pièces`, `Type de bien` ; `address` : `postalCode`,
  `addressLocality`, `streetAddress` (rue sans numéro, « Rue de …, 94250 Gentilly »).
- Affichage : `.energy-indice li.active` et `.ges-indice li.active` (lettres ; les infobulles `.item-title span.tooltip[title]` ne
  donnent que les bornes de la classe affichée, « comprise entre 181 et 250 kWh/m²/an » pour D, « entre 51 et 70 kgéqCO2/m²/an »
  pour E sur une page relevée le 3 décembre 2026 : déductibles de la lettre, non lues ; aucune valeur chiffrée ailleurs dans la page,
  JSON-LD compris, sauf si l'annonceur l'écrit dans la description, lue par `parseAnnonce` ; une fourchette
  recopiée dans la description, « entre 181 et 250 kWh/m²/an », n'y est pas lue comme une valeur : corrigé sur le site et
  l'extension ensemble, branche fix/parse-fourchette-conso) ;
  `.item-date` « Réf. : … / Publié le 01 janvier 2027 » ; `#carte_mappy[data-thunderforest]` = `{"center":["48.81…","2.34…"],"zoom":15}`.
- Garde : l'id du `sku` doit être celui de l'URL (sinon rien n'est lu dans la page). Pas de navigation interne sur PAP.
- Repli sans JSON-LD : titre (`h1` avec le prix) et bloc `.item-description` de l'annonce seulement, lus par `parseAnnonce` ; jamais
  le bloc « annonces similaires ». Consommation et émissions lues dans l'affichage ne sont pas retenues (empreinte forte).
- Position : « rue » si une rue est indiquée, sinon « commune ».

Fixture : `tests/fixtures/extension/pap-annonce.html`, **synthétique** (aucune donnée de la page relevée). Les classes qu'elle
reproduit (`.details-item > .item-title-container`, `.item-description`, `.item-date`, `.energy-indice`, `.ges-indice`,
`#carte_mappy`) sont celles observées sur la page réelle du 1er décembre 2026 ; une seule page a été relevée (pas de fixture réelle
versionnée, pour ne reprendre aucune donnée d'annonce).

## B. Écart annonce / vente DVF

### Source et requêtes (comme le site, `js/market.js`)

1. `apicarto.ign.fr/api/cadastre/feuille?geom=<rectangle>` : feuilles cadastrales dans un rectangle de ≈ 500 m autour de la position
   **arrondie** (3 décimales) de l'annonce ;
2. `app.dvf.etalab.gouv.fr/api/mutations3/<commune>/<section>` : ventes des sections de **la commune de l'annonce** à moins de 250 m
   (4 sections au plus, 1,5 s entre deux requêtes) ;
3. `geo.api.gouv.fr` seulement si le code INSEE n'est pas déjà connu (il est désormais gardé dans l'historique quand le panneau a
   identifié la commune).

Fonctions du site réutilisées à l'identique par copie générée (`scripts/extension/sync.js` → `extension/lib/dvf.js`) :
`bboxCadastre`, `sectionsFromFeatures`, `toSales` (ventes d'un seul logement, surface Carrez ou bâtie), `dvfIndisponible`
(Alsace-Moselle, Mayotte).

### Éligibilité et planification (`extension/core/dvf.js`)

- Annonce suivie dont le portail donne la position **à la rue près** (Leboncoin : `location.source = "address"` et type rue/adresse ;
  PAP : rue indiquée). SeLoger (centre du quartier) et les positions « commune » ne sont pas éligibles. Type, surface, code postal,
  prix et date de 1re publication (ou de 1re visite) connus.
- Pas avant **120 jours** après la 1re publication (délai de vente + délai de publication DVF), plus après **540 jours** (18 mois)
  sans visite.
- **Une fois par semaine au plus** par annonce (après une erreur réseau) ; **30 jours** après « aucune » ou « ambigu » (DVF n'est mis à
  jour que deux fois par an) ; **180 jours** après « indisponible » ; arrêt dès qu'une vente est trouvée.
- Déclenchement : ouverture du menu de l'extension ou démarrage du navigateur (`runtime.onStartup`) ; **lots de 3 annonces au plus**,
  **6 heures au moins** entre deux lots (horodatage `dvfLot` en stockage local), un seul lot à la fois. Avant toute requête, un état
  provisoire « erreur » horodaté est écrit pour les annonces du lot : un arrêt du service worker en cours de lot ne provoque pas de
  nouvelle interrogation avant une semaine. Un résultat invalide est enregistré comme « erreur » (même délai). Case du menu pour
  désactiver (vérifiée aussi entre deux annonces d'un lot) ; désactivée, le panneau n'annonce plus de recherche.
- Alsace-Moselle et Mayotte : reconnues au code postal, **aucune requête**.

### Appariement

Une vente DVF correspond si : même commune (section de la commune de l'annonce), même type (appartement / maison), surface Carrez ou
bâtie à **±5 %**, date de mutation **postérieure** à la 1re publication, pas antérieure de plus de 30 jours à la dernière visite
(annonce encore en ligne après la vente : autre bien) ni postérieure de plus de 12 mois (bien retiré puis voisin vendu), à **250 m** au
plus de la position arrondie, prix de vente entre 60 % et 120 % du dernier prix affiché. Les lignes DVF de toutes les sections lues
sont réunies avant `toSales` : une mutation à cheval sur deux sections (vente groupée au prix global) n'est pas prise pour la vente
d'un seul logement.

- 0 vente → « aucune vente correspondante publiée à ce jour » ;
- **plusieurs** ventes → « plusieurs ventes compatibles » : **aucune n'est retenue** (cas des lots identiques d'un immeuble neuf) ;
- 1 vente → « vendue probablement le JJ/MM/AAAA à X € (−Y % par rapport au dernier prix affiché) », **confiance** élevée / moyenne /
  faible selon la surface (±2 %), la distance (≤ 120 m), l'écart de prix (−15 % à +5 %), le nombre de pièces (différent : −2) et le
  délai depuis la dernière visite (plus de 6 mois : −1) ; confiance faible → « vente compatible trouvée…, peut-être un autre bien ».
- Annonce revue en ligne plus de 30 jours après la vente retenue : la correspondance est abandonnée (nouvelle recherche au lot
  suivant) ; une visite pendant la recherche est prise en compte à l'enregistrement du résultat.
- Pages de résultats de PAP : pas de badges (lot « badges » limité à Leboncoin et SeLoger).

Formulation prudente partout (« correspondance probable », « ce peut être un autre bien semblable »), rappel que le prix DVF est en
général hors honoraires et peut inclure une dépendance, et explication du délai de publication (≈ 6 mois, mises à jour
semestrielles). Lien « Voir la vente dans DPE Finder » : `#/estimer?lat=…&lon=…&type=…&surf=…&R=150` (onglet Estimer centré sur la
vente, qui liste les ventes DVF à 150 m ; le site n'a pas d'URL propre à une vente).

### Stockage (borné)

Par entrée d'historique (2 000 au plus, purge inchangée) : `pos` `{ lat, lng, prec: "rue" }` arrondie à 3 décimales et `dvf`
`{ t, s, n, v }` (< 400 octets), validés à chaque relecture et à l'import. Jamais les coordonnées précises, ni la position d'une
annonce placée au quartier ou à la commune.

### Vie privée

`PRIVACY.md` et `confidentialite.html` : nouvelles API, données envoyées (rectangle autour de la position arrondie ; commune et
section cadastrale ; code postal si besoin), fréquence, désactivation. Firefox : `websiteContent` inchangé (contenu de la page).

## Tests

- `tests/extension-portails-dvf.test.js` : adaptateur PAP (lecture, location, garde id URL / sku, repli sans JSON-LD, dates, plan),
  précision des positions (Leboncoin, SeLoger, fusion), historique (position arrondie, état DVF validé, code INSEE), appariement
  (vrai positif, lots identiques, autre type, vente antérieure, hors surface, trop loin, autre commune, prix invraisemblable, annonce
  encore en ligne, VEFA, doublon de section), planification (120 jours, 7 jours, arrêt, lots de 3, 6 heures), purge et
  invalidation, textes et lien relu par `estParseQuery`, manifeste, **service worker exécuté avec un navigateur et un réseau simulés**
  (nombre de requêtes par lot, sections de la commune seulement, aucune donnée de l'annonce dans les URL, refus hors menu,
  désactivation, erreur réseau).
- `tests/extension.test.js` : liste des autorisations mise à jour.
- `scripts/extension/essai-navigateur.js` : page PAP servie par la fixture (portails toujours interceptés), recherche DVF réelle
  (IGN + Etalab) pour une annonce suivie fictive à Gentilly à l'ouverture du menu.

## Limites

- Version du manifeste passée à 0.9.0 à l'intégration (lot 9) : les nouveaux hôtes (pap.fr, apicarto, DVF) sont à accepter à la mise à jour, signalé dans `extension.html`.
- Une mutation qui s'étend à une section non lue (au-delà des 4 sections ou dans une autre commune) peut encore être vue tronquée.

- PAP : structure relevée sur une seule page ; un changement du JSON-LD ou des classes fait retomber sur le repli (fiabilité faible).
- Position Leboncoin « rue » : point de la rue (ou de l'adresse) déclarée par l'annonceur, pas toujours exacte.
- La correspondance reste une probabilité : un bien voisin semblable vendu dans la période peut être retenu à tort ; une vente
  avec dépendances ou hors marché peut être écartée.
- Non testé sous Firefox (essai manuel à faire).
