# DPE Finder — Feuille de route

Objectif : séduire **les particuliers** (acheteurs, locataires, vendeurs) et **les professionnels de l'immobilier** (agents, chasseurs, investisseurs, marchands de biens, diagnostiqueurs).

## Contraintes retenues

- **Site statique** (GitHub Pages) : pas de serveur, pas de comptes, pas de base de données.
- Tout est appelé **depuis le navigateur** : chaque source doit autoriser CORS.
- **Données ouvertes uniquement**, gratuites.
- **Extension navigateur** (lot 8) : lit seulement la page d'annonce que l'utilisateur consulte, ne requête jamais les portails, garde son historique dans le navigateur ; pas de serveur propre.
- Seule exception tolérée : une **GitHub Action** qui précalcule des fichiers JSON statiques (le site reste statique). Les sujets qui en dépendent sont marqués 🔧.

Légende — Public : 🏠 particuliers · 💼 professionnels. Effort : **S** (≤ 1 j) · **M** (2–5 j) · **L** (> 1 semaine).

---

## Sources vérifiées (accès CORS testé le 30/11/2026)

| Source | Usage | CORS |
|---|---|---|
| ADEME data-fair — DPE existants depuis 2021 (`dpe03existant`) | Recherche DPE, ventilation par énergie (`conso_5_usages_ef_energie_n1..3`, `type_energie_n1..3`), `numero_immatriculation_copropriete`, `identifiant_ban` | ✅ |
| ADEME — DPE avant juillet 2021 (`dpe-france`) | Historique ancien DPE | ✅ |
| ADEME — DPE logements neufs (`g3cgx7jb3cmys5voxz1mrm22`) | Biens neufs | ✅ |
| ADEME — Audits énergétiques (`ync2epx48x9azbdnggbygqp0`) | Scénarios de travaux, `cout_travaux`, gains, lien par `numero_dpe` | ✅ |
| DVF `app.dvf.etalab.gouv.fr/api/mutations3` | Ventes par section cadastrale | ✅ |
| DVF fichiers par commune `files.data.gouv.fr/geo-dvf` | Ventes d'une commune entière | ❌ → via 🔧 GitHub Action |
| API tabulaire data.gouv — RNIC copropriétés | Syndic, nombre de lots, immatriculation | ✅ |
| API tabulaire data.gouv — Carte des loyers 2024 | Loyer d'annonce au m² par commune | ✅ |
| API tabulaire data.gouv — Rendement locatif brut par commune | Rendement déjà calculé (DVF × loyers) | ✅ |
| API tabulaire data.gouv — Zonage A/B/C (`13f7282b-…`, filtre `CODGEO__exact`), vérifiée le 01/12/2026 | Zone A bis à C de la commune (lot 7) | ✅ |
| Loyer Conforme `loyerconforme.com/open-data/encadrement-des-loyers` (ODbL, producteur privé), vérifié le 01/12/2026 | Communes, arrêtés, loyers de référence, zonages de l'encadrement des loyers (lot 7) | ✅ |
| API tabulaire data.gouv — Zonage TLV du ministère de la Transition écologique (jeu `657c88da…`, colonne `^Zonage TLV` lue dans le profil), vérifiée le 01/12/2026 | Zone tendue de la commune (lot 9) | ✅ |
| INSEE Melodi — `DS_RP_SERIE_HISTORIQUE`, `DS_RP_LOGEMENT_PRINC` (RP 2023, sans clé), vérifiée le 01/12/2026 | Vacance, résidences secondaires, locataires, population, rotation (lot 9) | ✅ |
| WFS Géoplateforme — contours IRIS (`STATISTICALUNITS.IRIS:contours_iris`), mesuré le 01/12/2026 | Prix par quartier IRIS (lot 9 bis, lu par le pipeline de données) | ✅ |
| Géorisques API v1 | Risques naturels et technologiques | ✅ |
| BDNB (`api.bdnb.io`) | Caractéristiques du bâtiment | ✅ |
| API Adresse / géocodage Géoplateforme | Saisie d'adresse, autocomplétion | ✅ |
| geo.api.gouv.fr | Communes, codes postaux | ✅ |
| cadastre.data.gouv.fr (bundler) | Sections et parcelles d'une commune (GeoJSON) | ✅ |
| API Carto IGN — cadastre, GPU (PLU) | Parcelles, zonage d'urbanisme | ✅ |
| INSEE BDM, Panoramax, IGN | Déjà utilisés | ✅ |

---

## P0 — Fondations ergonomiques (avant toute nouvelle fonctionnalité)

Sans ces fondations, chaque fonctionnalité ajoutée allonge une page déjà longue.

### P0.1 Navigation par onglets et URL partageable — 🏠💼 — M
- Onglets : **Retrouver un DPE** · **Estimer** · **Marché** · **Historique** · **Investir**.
- État dans l'URL (`#/dpe?cp=69003&conso=250&ges=45`, `#/bien/2169E0622408L`) : le lien partagé rouvre la même vue. Les boutons Précédent et Suivant du navigateur fonctionnent.
- Bouton « Copier le lien » sur chaque fiche.

### P0.2 Fiche bien en sous-onglets — 🏠💼 — M
- Aujourd'hui, le détail s'insère entre la carte et le tableau, avec un long défilement.
- À la place : un panneau dédié avec un **bandeau résumé fixe** (adresse, étiquettes, surface, estimation), puis des sous-onglets **Bien · Photos · Marché · Risques · Historique · Travaux**.
- Bouton « ← Retour aux résultats » qui conserve la position dans la liste.

### P0.3 Saisie simplifiée : coller l'annonce — 🏠💼 — S
- Une zone de texte en haut : on colle le texte de l'annonce, et la consommation, le GES, la surface, le code postal, le type et les étiquettes sont extraits par expressions régulières.
- Les champs remplis sont surlignés pour que l'utilisateur les vérifie.
- **Mode simple / mode expert** : le mode simple n'affiche que la localisation, la consommation, le GES et la surface ; le mode expert affiche le formulaire complet actuel.
- Bouton « Essayer avec un exemple » pour la découverte.

### P0.4 Localisation souple — 🏠💼 — S

> **Réalisé (lot 6)** : suggestions de communes à la saisie (geo.api.gouv.fr) et recherche « autour d'une adresse » (géocodeur IGN + `geo_distance` ADEME, rayon 100 m à 2 km). Pas d'étiquettes supprimables : le nom choisi est remplacé par ses codes postaux.
- Autocomplétion par commune, code postal ou département (geo.api.gouv.fr), avec des étiquettes supprimables.
- Option **adresse et rayon** (API Adresse), filtrée côté navigateur sur les coordonnées.

### P0.5 Zéro résultat : élargissement guidé — 🏠💼 — S
- Si aucun DPE ne sort, bouton « Élargir automatiquement » : les tolérances s'élargissent par paliers (±1, ±3, ±5), avec un message indiquant ce qui a été élargi.
- Au-delà de 500 résultats : pagination ou « Charger plus » (aujourd'hui, la liste est tronquée sans recours, `MAX`, `index.html:192`).

### P0.6 Résultats lisibles — 🏠💼 — S
- Afficher la **confiance en mots** plutôt qu'un score brut : *Très probable* (≥ 90), *Probable* (≥ 70), *Faible*.
- Mettre en avant la meilleure correspondance (« Meilleure correspondance » en tête).
- Colonnes triables ; **cartes empilées sur mobile** au lieu du tableau de 10 colonnes.
- Score : prendre aussi en compte l'étiquette et le coût annuel.

### P0.7 Accessibilité et mobile — 🏠💼 — S
- Les `<label>` ne sont pas reliés à leurs champs (frères, sans `for`) : à corriger.
- Les lignes du tableau sont cliquables mais impossibles à atteindre au clavier : `tabindex`, Entrée.
- Visionneuse photo : piège du focus, retour du focus à la fermeture.
- Contraste des étiquettes D et E, cibles tactiles d'au moins 44 px, hauteur des cartes sur mobile.

### P0.8 Pédagogie et confiance — 🏠 — S

> **Pied de page réalisé (lot 6)** : sources, date des données par commune, mentions DVF, « pas une expertise ». Les infobulles restent à faire.
- Infobulles explicatives : énergie primaire et finale, GES, DVF, « prix constaté » et « prix estimé ».
- Pied de page : sources, dates de mise à jour, « ce n'est pas une expertise », mentions DVF.
- États de chargement par bloc (squelettes), erreurs avec un bouton « Réessayer ».

---

## P1 — Gains rapides à forte valeur (données déjà disponibles)

### P1.1 Interdiction de louer et gel des loyers — 🏠💼 — S
- Badge sur chaque DPE : **G interdit à la location depuis 2025**, **F en 2028**, **E en 2034** (métropole), avec un calendrier distinct pour les DOM.
- Loyers gelés pour les classes F et G.
- Seuils spécifiques aux petites surfaces (< 40 m², réforme de 2024) à intégrer.

### P1.2 Validité du DPE — 🏠💼 — S
- Afficher `date_fin_validite_dpe` (déjà récupéré mais non affiché) : *valide* ou *expiré*.

### P1.3 Historique des DPE du logement — 🏠💼 — S
- Les autres DPE à la même adresse (`identifiant_ban`), avec le même complément et une surface proche, y compris ceux d'avant 2021 (`dpe-france`).
- Alerte « **3 DPE en 4 mois, passé de G à D** » : signal d'un DPE refait de complaisance.

### P1.4 Recalcul avec le coefficient électricité à 1,9 (au 1er janvier 2026) — 🏠💼 — M

> **Réalisé différemment (lot 2)** : l'ADEME a déjà recalculé toute la base (décembre 2025 – janvier 2026) et ne publie plus les valeurs d'origine. L'outil reconstruit donc la valeur d'avant recalcul (`ep + 4/9 × (ep − ef)`, seuils d'altitude > 800 m compris), accepte en recherche l'une ou l'autre valeur de l'annonce et affiche « avant / après recalcul » dans la fiche. Le texte ci-dessous décrit l'intention initiale.
- Énergie primaire recalculée = énergie primaire actuelle − 0,4 × consommation d'électricité en énergie finale (champs `conso_5_usages_ef_energie_n*` dont le `type_energie_n*` est l'électricité).
- Nouvelle étiquette selon le double seuil (consommation et GES ; le GES n'est pas modifié).
- Message type : « **Ce bien passerait de F à E** » ; lien vers l'attestation sur l'observatoire ADEME.
- Argument fort pour les vendeurs et les bailleurs.

### P1.5 Risques (Géorisques) — 🏠💼 — S
- Sous-onglet Risques : inondation, retrait-gonflement des argiles (à mettre en avant pour les maisons), radon, sismicité, installations classées et sols pollués à proximité.
- Mention claire : « Ne remplace pas l'état des risques officiel. »

### P1.6 Copropriété (RNIC) — 💼🏠 — S
- À partir de `numero_immatriculation_copropriete` du DPE : nombre de lots, type de syndic, date de mise à jour, résidence de services.
- Tous les DPE du même immeuble : répartition des étiquettes (de A à G).

### P1.7 Audit énergétique et travaux — 🏠💼 — S
- Si un audit existe pour ce DPE (lien par `numero_dpe`) : scénarios par étapes, **coût des travaux**, classe visée, gain sur la facture.
- Sinon : un lien vers France Rénov' (pas de chiffrage inventé).

### P1.8 Rendement locatif de la commune — 💼 — S
- Jeu de données « Rendement locatif brut par commune » et Carte des loyers 2024 : loyer au m² (avec intervalle), rendement brut.
- Sur la fiche : loyer estimé = surface × loyer au m² ; rendement = loyer × 12 / estimation.

### P1.9 Exports — 💼 — S
- Résultats et ventes en **CSV**.
- **Impression et PDF** de la fiche par une feuille de style d'impression (`@media print`). Logo de l'agence chargé localement et mémorisé dans le navigateur.

### P1.10 Favoris, comparateur, recherches sauvegardées — 🏠💼 — S
- Favoris et recherches enregistrés dans le navigateur (`localStorage`, avec repli si indisponible).
- Comparateur de 2 à 4 biens côte à côte.
- Badge « **N nouveaux DPE depuis votre dernière visite** » sur une recherche sauvegardée (comparaison de dates à l'ouverture, sans notification).

---

## P2 — Exploitation de DVF (onglets Estimer, Historique, Investir)

### P2.1 Onglet Historique d'une parcelle ou d'une adresse — 🏠💼 — S
- Toutes les mutations de la parcelle (données déjà chargées par l'API `mutations3`) : achat, revente, **plus-value**, durée de détention.
- Repérage d'un **marchand de biens** (revente en moins de 2 ans avec plus de 20 % de plus-value) et d'une **découpe** (achat en bloc puis ventes lot par lot).

### P2.2 Onglet Estimer (sans DPE) — 💼🏠 — M
- Saisie de l'adresse, du type, de la surface et du nombre de pièces.
- Comparables pondérés (distance, écart de surface, ancienneté de la vente, nombre de pièces), actualisés avec l'indice INSEE.
- **Comparables à cocher ou décocher** : l'estimation se recalcule en direct.
- Avis de valeur imprimable (via P1.9).

### P2.3 Prix plus justes — 🏠💼 — S
- Utiliser `lot*_surface_carrez` pour les appartements quand il est renseigné.
- **Prix d'un parking ou d'une cave** à partir des ventes de dépendances seules dans le rayon ; possibilité de déduire ce prix des ventes « appartement + dépendance ».
- Revoir la règle `s.dist < 15` (`index.html:602`), qui peut désigner comme vente du bien celle d'un voisin.

### P2.4 Natures de vente ignorées aujourd'hui — 💼 — S
- **VEFA** : plusieurs ventes sur la même parcelle forment un programme neuf, avec son prix moyen et l'écart entre neuf et ancien.
- **Adjudications** : décote des ventes aux enchères par rapport à la médiane locale.
- **Terrains à bâtir** : prix au m² du terrain.
- **Locaux commerciaux** : prix au m² des murs.

### P2.5 Couverture INSEE complète — 🏠💼 — S

> **Réalisé (lot 3), couverture limitée par l'INSEE** : le jeu `IPLA-IPLNA-2015` ne publie d'indices que pour l'Île-de-France (et ses départements), Lyon, Marseille, Lille, Auvergne-Rhône-Alpes, Hauts-de-France, PACA et les anciennes régions Rhône-Alpes et Nord-Pas-de-Calais. Les autres régions (Bretagne, Occitanie, Corse, outre-mer…) restent sur l'indice Province / France. Table dans `js/indices.js`.
- Compléter la table `IDX` (`index.html:437`) avec toutes les régions et agglomérations publiées. Aujourd'hui, la plupart des communes de province retombent sur l'indice « Province ».

### P2.6 Décote ou plus-value liée à l'étiquette (dans le rayon) — 🏠💼 — M

> **Réalisé (lot 4)** : calcul à la demande (requête ADEME `geo_distance`, 10 000 DPE au plus). Seules les ventes de 2021 et après sont rattachables (base `dpe03existant`). Écart affiché à partir de 20 ventes par groupe ; DPE < 40 m² recalculés en 2026 exclus (étiquette d'origine inconnue).
- Pour chaque vente du rayon, chercher son DPE (même logique que la détection actuelle de la vente du bien, appliquée en sens inverse).
- Prix au m² médian par groupe d'étiquettes (A–C, D–E, F–G), avec un avertissement si l'échantillon est trop faible.

---

## P3 — Vue commune (dépend de la 🔧 GitHub Action)

Les fichiers DVF par commune ne sont pas lisibles depuis le navigateur (pas d'en-tête CORS). Une **GitHub Action lancée deux fois par an**, au rythme des mises à jour de DVF, produit des agrégats JSON par commune, publiés sur GitHub Pages avec le site.

### P3.1 Onglet Marché — 🏠💼 — L 🔧

> **Réalisé (lot 5)** sous le nom d'onglet « Commune » (`#/commune`). Taux de rotation affiché depuis le lot 9 (bloc « Tension locative »). **Correction (lot 6)** : le parc de logements existe bien en données ouvertes (INSEE Melodi, `DS_RP_LOGEMENT_PRINC`, compatible CORS) ; la rotation est calculable dans le navigateur sans modifier le précalcul (voir `docs/analyse-idees.md` § 5). Données : `scripts/communes/` (format dans `FORMAT.md`), Actions `.github/workflows/`.
- Carte du prix au m² par section cadastrale (contours depuis le bundler cadastre, compatible CORS).
- Évolution trimestrielle sur 5 ans, volume de ventes, prix par nombre de pièces, classement des rues.
- Taux de rotation (ventes rapportées au parc de logements).

### P3.2 Valeur verte de la commune (DVF × DPE) — 💼🏠 — L 🔧
- Rapprochement des ventes et des DPE à l'échelle de la commune, précalculé.
- Écart de prix au m² par étiquette. **Différenciant : aucun outil grand public ne le propose.**

### P3.3 Gisement de passoires — 💼 — M 🔧
- Les DPE F et G du secteur, avec leur valeur estimée et l'écart à la médiane : repérage pour les marchands de biens.

### P3.4 Prospection « DPE récents » — 💼 — S (sans GitHub Action)
- Recherche à la demande sur l'API ADEME : DPE établis depuis moins de 30 jours sur un secteur, filtrés par type et par étiquette, en carte et en CSV.
- Associée aux recherches sauvegardées (P1.10).
- Rappel RGPD : le boîtage est permis, mais pas le démarchage nominatif.

---

## P4 — Qualité technique

> **Réalisé (lot 5), sauf les modules ES** : le code est découpé en scripts classiques (`js/*.js`) plutôt qu'en modules ES, pour que le site fonctionne aussi ouvert en `file://`. Tests unitaires : `node --test tests/*.test.js`. Cache IndexedDB (`js/cache.js`), Pannellum chargé à la demande, `noindex` sur les fiches (limité : ajouté en JavaScript), message Alsace-Moselle / Mayotte.

- Découper `index.html` en modules ES (sans étape de build) : `dpe.js`, `dvf.js`, `market.js`, `ui/`.
- Tests unitaires des fonctions métier : `toSales`, `score`, `pickIndex`, `dpeGap`, puis le recalcul 1,9 et les seuils d'étiquette.
- Charger Pannellum et Proj4 seulement quand c'est nécessaire.
- Mettre en cache les réponses (sections DVF, indices INSEE) dans IndexedDB, avec une durée de validité.
- Pages fiche en `noindex` (conditions d'utilisation de DVF).
- Message explicite pour l'Alsace-Moselle (57, 67, 68) et Mayotte : pas de données DVF.

---

## Écartés (impossibles avec les contraintes ou interdits)

| Sujet | Raison |
|---|---|
| Alertes par e-mail ou notifications push | Nécessite un serveur et des comptes → remplacé par le badge « nouveautés depuis la dernière visite » (P1.10) |
| Récupération d'une annonce par son URL (SeLoger, Leboncoin…) | Bloquée par CORS et contraire aux conditions d'utilisation des portails → remplacé par le copier-coller du texte (P0.3) |
| Extension qui interroge les portails, parcourt les résultats ou partage une base d'annonces | Conditions d'utilisation et protection des bases de données (extraction substantielle) → l'extension du lot 8 lit seulement la page consultée, tout reste local |
| Comptes, espace agence partagé, marque blanche hébergée | Nécessite un serveur → logo local et PDF (P1.9) |
| Statistiques DVF d'une commune entière en direct dans le navigateur | Fichiers sans CORS → précalcul par GitHub Action (P3) |
| Prix selon l'étage, délai de vente, état du bien | Absents de DVF |
| Chiffrage générique des travaux et simulateur d'aides | Pas de barème ouvert et fiable ; risque de chiffres faux → seulement l'audit réel s'il existe (P1.7) |
| Identification ou contact des propriétaires | Interdit (conditions DVF, RGPD) |
| DVF en Alsace-Moselle et à Mayotte | Données inexistantes |
| Avis de valeur opposable ou expertise | Hors cadre légal → mention « pas une expertise » |

---

## Ordre de livraison conseillé

| Lot | Contenu | Résultat visible |
|---|---|---|
| 1 ✅ | P0.1, P0.3, P0.5, P0.6, P0.7, P1.1, P1.2 | Outil simple, partageable, accessible |
| 2 ✅ | P0.2, P1.3, P1.4, P1.5, P1.6, P1.7 | Fiche bien complète : risques, copropriété, travaux, recalcul 2026 |
| 3 ✅ | P2.1, P2.3, P2.5, P1.9, P1.10 | Historique, prix plus justes, exports, favoris |
| 4 ✅ | P2.2, P1.8, P2.4, P2.6, P3.4 | Onglets Estimer et Investir, prospection |
| 5 ✅ | P3.1, P3.2, P3.3 + GitHub Action, P4 | Vue commune et valeur verte |
| 6 ✅ | P0.4, P0.8 (pied de page) + revue produit | Estimation unique ajustée au DPE, verdict d'annonce, fiche technique, passoires honnêtes, export/import, formulaires |
| 7 ✅ | Investir : encadrement des loyers, financement et fiscalité, zonage A/B/C | Rentabilité « automatique » d'un bien sélectionné avec le plafond de l'encadrement, cash-flow et impôt selon trois régimes |
| 8 ✅ | Extension navigateur Chrome / Firefox (Leboncoin, SeLoger) | Sur l'annonce consultée : prix au m² face à la commune, baisses de prix, ancienneté, republications probables |
| 9 ✅ | Retour utilisateur investisseur : comparateur de communes, tension locative, extension 0.9.0 (badges dans les résultats, section « Investir », PAP, vente DVF probable) | Prix au m² par type et par commune avec évolutions, zone tendue et demande locative, renta et encadrement sur l'annonce, sort de l'annonce |
| 9 bis ✅ | Prix par quartier (IRIS) : pipeline de données au format v3, onglet Commune et comparateur | Prix médian au m² par quartier INSEE dans les villes découpées |
| 9 ter ✅ | Corrections de l'analyse indépendante du 01/12/2026 (PR #14 à #20) : tests en CI, licence, justesse d'Investir, péremptions, extension 0.10.0, site (mentions, mobile, accessibilité, CSP), moteur de prix (format v4) | Rentabilité sur un loyer légal et hors charges, écart DPE à typologie comparable, extension prête pour les magasins (hors essais réels et comptes) |
| 9 quater ✅ | Suivi de l'analyse du 01/12/2026 (PR #22 à #25) : performance (A8), constats ouverts d'Investir et du moteur de prix, ergonomie (A5, mode pro, parcours guidé), tests d'interface et pipeline (A13, A14) | Site prêt plus vite sur mobile, une seule estimation par fiche, Passoires aligné sur la fiche, tests d'interface en CI, fraîcheur des données surveillée |
| 10 | DPE neufs, profil de la commune (niveau de vie, part de passoires), urbanisme (GPU) | Couverture des logements récents, lecture du marché local |
| 11 | Coûts de rénovation constatés (audits ADEME, précalcul), immeuble enrichi (BDNB, obligations de copropriété) | Arbitrage « rénover ou vendre » |
| 12 | Liste de visite, cadre de vie, PWA | Usage en visite |
| 13 (conditionnel) | Alertes e-mail (seul cas justifiant un service serveur optionnel), BPE géolocalisée | — |

Suites ouvertes (à placer selon la demande ; détail dans `docs/lots/*.md`) :

- **Quartiers IRIS, suites** : carte des quartiers (contours chargés à la demande depuis le WFS IGN, CORS ouvert ; aucune géométrie publiée aujourd'hui), évolution par quartier (séries annuelles, si la taille le permet). Le quartier du bien (fiche, Estimer, panneau de l'extension) est fait au lot 9 ter.
- **Tension locative** : rotation par type et sur le parc privé, niveau de vie (Filosofi), ancienneté d'emménagement ; **avant le 01/01/2027, vérifier sur Légifrance** la réforme de la taxe sur les logements vacants (TVLH, décret n° 2026-831, annexe et renvois de l'article 17 de la loi de 1989) ; reporter chaque été le décret sur l'évolution des loyers à la relocation (`TEN_RELOC`, échéance 31/07/2027).
- **Extension, vérifications réelles (utilisateur)** : formats des portails relevés dans des parseurs open source et sur une seule page PAP (fixtures synthétiques) ; essai sur ≈ 20 vraies annonces par portail et pages de résultats Leboncoin, SeLoger et PAP, notamment l'insertion des badges dans les cartes React (hydratation, mise en page) ; captures anonymisées pour remplacer les fixtures ; **essai manuel sous Firefox** (seul Chromium est essayé automatiquement ; `web-ext lint` du paquet Firefox passe en CI depuis le lot 9 quater), dont la demande d'autorisation depuis le menu ; mise à jour réelle 0.9.0 → 0.10.0 (retrait des autorisations devenues facultatives).
- **Extension, fonctionnalités** : badges sur les résultats PAP ; étiquette DPE lue sur les cartes de résultats ; cache persistant de geo.api.gouv.fr ; hypothèses de financement conservées, TMI et régime fiscal ; fourchette d'encadrement bornée aux deux époques possibles quand l'année de l'annonce est à cheval (comme la fiche) ; année de construction et charges lues sur Leboncoin. Bien'ici, Logic-Immo et Figaro Immobilier écartés (données hors de la page ou protection anti-robots), à revoir si leurs pages changent.
- **Publication (utilisateur)** : avis juridique court (CGU des portails, droit sui generis, marques citées), comptes Chrome Web Store et Microsoft Edge Add-ons, signature Mozilla en distribution non listée + `updates.json` (installation durable et mises à jour automatiques sous Firefox), captures ; fiche, justification des autorisations et liste « avant le dépôt » prêtes dans [`extension/STORE.md`](extension/STORE.md). Autorisations facultatives : faites en 0.10.0.
- **Juridique (utilisateur)** : LCEN (éditeur non professionnel : coordonnées communiquées à l'hébergeur, sinon nom et adresse dans `mentions.html`), conditions d'utilisation d'Esri World Imagery à vérifier à la main, validation de la mention RGPD de Prospection.
- **Investir, suites** : **statut de l'encadrement à revérifier chaque mois** (le test de péremption échoue sur les PR 30 jours après `ENC_STATUT.verifie_le`, soit à partir du 01/01/2027) ; hypothèses sans source officielle (part récupérable 70 %, durées d'amortissement LMNP, loyer meublé identique) ; recettes meublées un peu sous-estimées sans charges saisies ; lien fiche → Investir sans les époques possibles ; n5 laissé (justifié).
- **Moteur de prix, suites** : parts de composition prises sur la source, pas sur les comparables ; n2 et n4 laissés (justifiés : constante en zone unique, modèle publié même inutilisable, diagnostics `bS` / `nZones` non lus) ; note de Passoires citant l'écart F–G / D–E du modèle quand la fiche n'ajuste pas un bien D (NIT).
- **Site, suites** : Estimer sans bascule « Mode détaillé » et tableau qui déborde en 390 px ; compléments d'adresse (noms à particule ou à élision, en minuscules, ou accompagnés d'un mot d'adresse, qui passent encore le filtre) ; homonymes à la validation de Prospection ; limites de la CSP en `<meta>` (`frame-ancestors` impossible sur GitHub Pages, `style-src 'unsafe-inline'`) ; formulaire utilisable avant l'exécution des scripts `defer` (Entrée recharge la page, n4) ; zonage vide de Grenoble relu chaque jour à la source.
- **Performance et architecture (A8, A13)** : minifier et regrouper les 35 scripts et 12 feuilles de style par un **bundle de publication** (esbuild, ordre d'`index.html`, dépôt toujours ouvrable en `file://`) ; modules ES évalués (5 à 8,5 jours-personne) et non recommandés pour l'instant ; tuiles de la carte d'accueil paresseuses.
- **Tests et pipeline, suites** : surveiller la première alerte planifiée (issue non essayée en ligne ; `tests-ui.yml` vert en CI le 01/12/2026) et la première date `meta.verifie` publiée ; essai de l'extension en CI sur le réseau réel, non bloquant (clic après redessin, m5) ; preflight CORS non vérifiés par la suite d'interface ; NIT : horloge du poste pour dater les extraits, source du meta.json fusionné en exécution partielle, double lecture de meta.json (`piedInit`, `fraicheurInit`).

Les lots 10 à 13 s'appuient sur l'analyse de faisabilité `docs/analyse-idees.md` (sources interrogées et CORS testés le 30/11/2026, 17 hypothèses à vérifier, dont H2 et H5 tranchées au lot 7, section « Faut-il un serveur ? » : rester statique, petit service optionnel seulement pour des alertes e-mail et sur demande avérée).

### Lot 9 quater — détail

Suivi de l'analyse du 01/12/2026, quatre lots fusionnés le même jour, chacun relu par un agent distinct ; statuts dans [`docs/recommandations-2026-12-01.md`](docs/recommandations-2026-12-01.md) :

1. **Performance, A8** (#22, [`docs/lots/perf-chargement.md`](docs/lots/perf-chargement.md)) : scripts en `defer`, empreintes `?v=<hash>` à la publication, extraits d'encadrement par territoire précalculés (ODbL, rafraîchis chaque mois) ; Investir à Lille en mobile lent prêt en 4,9 s au lieu de 15,3 s.
2. **Suivi Investir et moteur de prix** (#23, [`docs/lots/suivi-investir.md`](docs/lots/suivi-investir.md)) : Passoires sur le modèle v4 de la valeur verte (Lille −7 % comme la fiche, repli signalé avant v4) ; recettes meublées déclarées charges comprises ; 305 € et loi n° 2026-1072 relus sur Légifrance ; plafond seul dans l'extension ; fourchette de la fiche bornée aux époques du DPE ; réponse IRIS vide gardée un jour ; ventes atypiques lointaines recochables dans Estimer.
3. **Ergonomie, A5** (#24, [`docs/lots/suivi-ux.md`](docs/lots/suivi-ux.md)) : mode simple par défaut (une estimation visible, détails repliés, bouton « Mode détaillé »), menu « Outils pro » (Prospection, Passoires), parcours « J'ai une annonce », filtre des compléments d'adresse renforcé, période et couleurs factorisées.
4. **Tests d'interface et pipeline, A13 et A14** (#25, [`docs/lots/qa-tests-ui-pipeline.md`](docs/lots/qa-tests-ui-pipeline.md)) : suite Chromium à réseau simulé et `web-ext lint` du paquet Firefox sur chaque PR (`tests-ui.yml`) ; résumé de job et issue d'alerte dans « Données DVF par commune » ; sonde de fraîcheur `js/fraicheur.js` et date du dernier contrôle `meta.verifie` publiée à chaque contrôle réussi ou publication de données (première date à venir) ; modules ES + esbuild évalués, migration reportée.

Données en ligne au format v4 (reconstruction publiée le 01/12/2026). Restes : « Suites ouvertes » ci-dessus.

### Lot 9 ter — détail

Analyse indépendante du 01/12/2026 (agent distinct, lecture seule, parcours acheteur et investisseur, ordinateur et mobile) : constats, statuts et suivi dans [`docs/recommandations-2026-12-01.md`](docs/recommandations-2026-12-01.md). Corrections fusionnées le même jour, chacune relue par un agent distinct :

1. **Tests en CI** (#14) : `node --test` et contrôle des copies `extension/lib/` sur chaque PR (`tests.yml`) et avant chaque publication ; **péremptions** (#17) : échec sur les PR, avertissement à la publication (`tests/_peremption.js`, `PEREMPTION=avertir`).
2. **Licence** (#15) : `LICENSE`, code © 2026 scarlaty, tous droits réservés.
3. **Investir** (#16, [`docs/lots/fix-investir-justesse.md`](docs/lots/fix-investir-justesse.md)) : loyer plafonné par l'encadrement par défaut (case « Ignorer l'encadrement »), loyer et assiette fiscale hors charges, repère communal tiré des agrégats DVF du site, LMNP au réel, barèmes vérifiés en source primaire, statut juridique (loi du 21/11/2026) replié et daté ; parité avec l'extension.
4. **Extension 0.10.0** (#18, [`docs/lots/fix-extension-magasins.md`](docs/lots/fix-extension-magasins.md), [`extension/STORE.md`](extension/STORE.md)) : écart nommé « vs médiane commune », quartier IRIS dans le panneau, autorisations facultatives, chemin `scarlaty.github.io/dpe-finder/*`, recherche DVF sur activation volontaire, « lecture partielle » signalée, textes des magasins.
5. **Site** (#19, [`docs/lots/fix-site-ux-legal.md`](docs/lots/fix-site-ux-legal.md)) : `mentions.html` (éditeur, hébergeur, confidentialité), `glossaire.html` et boutons « ? », fiche mobile plein écran, libellés, accessibilité, SRI et CSP, licences Panoramax par photo et crédit Esri, mention RGPD de Prospection.
6. **Moteur de prix** (#20, [`docs/lots/fix-moteur-prix.md`](docs/lots/fix-moteur-prix.md)) : ajustement selon l'étiquette à surface et quartier IRIS comparables (modèle hédonique, `FORMAT_VERSION` 4), ventes atypiques écartées et poids plafonné, note sur les indices de Lille, quartier IRIS du bien dans la fiche et Estimer.

Restent : essais réels de l'extension, avis juridique, comptes et signature des magasins, et les constats non corrigés listés dans « Suites ouvertes » ci-dessus. **Après fusion : reconstruction complète des données en v4** (publiée le 01/12/2026).

### Lot 9 bis — détail

Prix par quartier (IRIS de l'INSEE), demandé après le lot 9 ([`docs/lots/comparateur-communes.md`](docs/lots/comparateur-communes.md) § B). Pipeline : contours IGN lus par département sur le WFS de la Géoplateforme (Licence Ouverte 2.0, 5 essais, panne → département en échec), ventes rattachées au quartier par point-dans-polygone sur la position de la parcelle, contrôle d'affectation (≥ 80 %) avant écriture, agrégats par IRIS et par type (médiane, quartiles, prix actualisé, 24 mois) à partir de 5 ventes, `FORMAT_VERSION` 3 (reconstruction complète, partiel refusé, `--no-iris` jamais publié). Site : tableau des quartiers dans l'onglet Commune et dans le détail du comparateur, avec repli tant que les données en ligne sont en v2 ; extension inchangée (lit v2 et v3). Mesures : + ≈ 1 s par département, ≈ + 0,8 Mo sur l'archive compressée. **Après fusion : relancer « Données DVF par commune » à la main, départements vides.**

### Lot 9 — détail

Retour d'un investisseur : relier les annonces aux données (baisses de prix, annonces vieillissantes, republications), prix au m² par type et par quartier ou ville avec les évolutions et les « affaires », renta automatique avec l'encadrement des loyers (Lille), demande locative. Cinq sous-lots menés en parallèle, chacun décrit dans `docs/lots/`.

1. **Comparateur de communes** (`#/communes`, [`docs/lots/comparateur-communes.md`](docs/lots/comparateur-communes.md)) : communes une à une ou par EPCI (arrondissements PLM), médiane au m² par type sur 24 mois, évolutions 1 an et 3 ans calculées depuis les séries trimestrielles, écart à la médiane du groupe, fiabilité sous 30 ventes, détail par section et par rue, CSV, état dans l'URL. Sans changement du pipeline. IRIS étudié et chiffré, puis réalisé au lot 9 bis.
2. **Tension locative** (Investir et onglet Commune, [`docs/lots/tension-locative.md`](docs/lots/tension-locative.md)) : zonage TLV du ministère (décret du 22/12/2025) lu en direct (le précalcul de la liste DILA, périmée, a été retiré), recensement INSEE 2023 par Melodi (vacance, résidences secondaires, locataires dont HLM, population), rotation dans l'onglet Commune ; repères ville, département, France ; aucun indice synthétique.
3. **Extension : badges dans les résultats** ([`docs/lots/ext-badges-listes.md`](docs/lots/ext-badges-listes.md)) : sur les pages de résultats Leboncoin et SeLoger affichées, position face au marché de la commune et rappel de l'historique sous chaque annonce ; option du menu.
4. **Extension : section « Investir » du panneau** ([`docs/lots/ext-renta-panneau.md`](docs/lots/ext-renta-panneau.md)) : loyer d'annonce estimé, plafond de l'encadrement, rendements, cash-flow, « Ouvrir dans Investir » ; calculs recopiés du site par `sync.js`.
5. **Extension : PAP et vente DVF probable** ([`docs/lots/ext-portails-dvf.md`](docs/lots/ext-portails-dvf.md)) : adaptateur PAP (JSON-LD) ; Bien'ici, Logic-Immo et Figaro Immobilier écartés ; recherche espacée de la vente des annonces suivies placées à la rue près (IGN cadastre + DVF Etalab, lots de 3, appariement prudent, aucune vente retenue si plusieurs sont compatibles).

Version de l'extension 0.9.0 : nouveaux hôtes (`www.pap.fr`, `tabular-api.data.gouv.fr`, `loyerconforme.com`, `apicarto.ign.fr`, `app.dvf.etalab.gouv.fr`) à accepter à la mise à jour ; `PRIVACY.md` et `confidentialite.html` à jour. Suites : voir « Suites ouvertes » ci-dessus.

### Lot 8 — détail

Retour d'un investisseur : « sur les annonces des portails, savoir les baisses de prix, les annonces vieillissantes, et si elles ont été republiées pour cacher leur âge ».

Décision : une **extension navigateur** (Chrome et Firefox, MV3, dossier `extension/`, sans bundler) qui lit **uniquement la page que l'utilisateur consulte**, tout en local : aucune requête vers les portails (ni pages, ni `/_next/data` : protection anti-robots et risque juridique d'« extraction substantielle », jurisprudence Leboncoin c. Entreparticuliers), pas de serveur propre, pas de base partagée, pas d'export massif d'annonces.

1. **Adaptateurs** Leboncoin (`__NEXT_DATA__`, repli sur les critères affichés) et SeLoger (ancienne et nouvelle URL, état `__UFRN_LIFECYCLE_SERVERREQUEST__` lu sans exécution), JSON-LD et texte visible en repli ; modèle commun fusionné champ par champ avec la source de chaque donnée ; `parseAnnonce` du site pour les kWh / kg CO₂ absents du JSON. Navigation interne : données intégrées **périmées** détectées (id de l'URL ≠ id du JSON) et ignorées.
2. **Panneau** sur la page (Shadow DOM fermé, repliable, contenu inséré comme texte) : prix au m² face à la **médiane DVF de la commune** (agrégats publiés avec le site, groupe `tous` : prix actualisés, moitié centrale des ventes) avec l'**ajustement DPE** du site (fonctions recopiées), verdict sous / dans / au-dessus et mentions ; **historique local** (prix vus, baisse cumulée, « en ligne depuis », annonce remontée) ; **republication probable** par empreinte DPE forte (étiquettes, kWh, kg, surface, code postal) ou similitude faible, formulées prudemment ; boutons vers DPE Finder (`#/dpe` et `#/estimer` préremplis, aucun changement du site nécessaire).
3. **Menu** : annonces suivies, suppression, effacement, export / import JSON, accès aux sites à accorder (Firefox).
4. **Stockage** : `storage.local`, 2 000 annonces au plus, ni description, ni photo, ni titre, ni coordonnées. Écritures sérialisées dans le service worker.
5. **Confidentialité** : `extension/PRIVACY.md` et page publiée `confidentialite.html` (lien en pied de page) ; Firefox : `data_collection_permissions` = `websiteContent` (code postal et code INSEE envoyés à geo.api.gouv.fr et au site).
6. **Tests** : `tests/extension.test.js` (fixtures réduites et anonymisées issues du projet MIT pepite), copies `extension/lib/` vérifiées (`scripts/extension/sync.js`), paquets `scripts/extension/pack.js` (`dist/`), essai réel dans Chromium avec portails interceptés (`scripts/extension/essai-navigateur.js`).

Fait ensuite : page de téléchargement `extension.html` (paquets générés par le workflow de publication, installation manuelle en mode développeur, guides Chrome / Edge / Firefox, nouveautés de la version).

Non fait : essai automatisé sous Firefox, publication sur les magasins. Autres portails (PAP) et rapprochement avec la vente DVF : faits au lot 9.

### Lot 7 — détail

Retour d'un investisseur de la métropole lilloise : « une renta automatique sur un bien sélectionné avec les valeurs d'encadrement de loyers ».

1. **Encadrement des loyers** (`js/encadrement.js`, `css/encadrement.css`) : données ouvertes Loyer Conforme (ODbL, attribution affichée), chargées à la demande et seulement dans une commune encadrée (`communes.csv` d'abord) ; arrêté actif à la date du jour, sinon dernier arrêté signalé « échu, nouvel arrêté non publié par la source » ; loyers de référence filtrés au territoire et au millésime puis gardés en cache local (le CSV de 6 Mo n'est pas stocké). Zone par point-dans-polygone (IRIS, quartiers) à partir des coordonnées du DPE ou de l'adresse géocodée dans Investir ; sinon choix manuel ou fourchette de toutes les zones. Époque déduite de l'année ou de la période du DPE (choix proposé quand la période chevauche deux époques), pièces, meublé, type. Sortie : loyer de référence, majoré, minoré (€/m² hors charges) et plafond mensuel hors charges, complément de loyer mentionné, comparaison HC / CC explicitée. Statut juridique daté (`ENC_STATUT` : prolongation de deux ans adoptée le 19/11/2026, promulgation non confirmée au 01/12/2026), « seul l'arrêté préfectoral fait foi », lien vers l'arrêté.
2. **Option « utiliser le plafond comme loyer »** dans le rendement et le cash-flow d'Investir ; bloc d'encadrement aussi sur la fiche (onglet Marché, sous le rendement), avec lien vers Investir prérempli. Rien hors territoire encadré sur la fiche, une ligne discrète dans Investir.
3. **Zonage A/B/C** : badge et phrase neutre dans Investir (API tabulaire data.gouv, colonne « Zonage ABC… » repérée par motif ; arrondissements ramenés à leur commune).
4. **Financement et fiscalité** (bloc repliable d'Investir) : mensualité (taux nul compris), assurance emprunteur, cash-flow (vacance, gestion, PNO, charges non récupérables, taxe foncière), effort d'épargne, repères HCSF (35 %, 25 ans) ; impôt estimé et rendement net-net pour micro-foncier, réel (déficit foncier plafonné à 10 700 € hors intérêts) et micro-BIC meublé ; barèmes dans une table datée `INV_FISCAL` (revenus 2026) avec un test qui échoue 18 mois après le millésime. État complet dans l'URL.
5. Test de noms globaux (`tests/globaux.test.js` : concaténation des scripts d'`index.html` compilée dans un `vm.Script`).

Non fait : LMNP au réel (amortissements ; fait au lot 9 ter), plafond de déficit majoré pour rénovation énergétique (toujours non simulé), zones tendues (faites au lot 9, en direct depuis le zonage TLV du ministère), sources officielles de l'encadrement en direct (Paris open data) en remplacement de Loyer Conforme.

### Lot 6 — détail

Revue produit indépendante, 8 constats corrigés :
1. **Une seule estimation** : l'onglet Marché de la fiche utilise le moteur d'Estimer (`estMoteur`), bouton « Estimer ce bien » vers `#/estimer` prérempli.
2. **Ajustement par étiquette DPE** : ratio médiane du groupe du bien / médiane de toutes les ventes rattachées (rayon si probant, sinon agrégats commune), appliqué seulement si chaque groupe a au moins 20 ventes, si le signe est cohérent et si l'écart est significatif à 95 % ; fourchette élargie de l'incertitude du ratio ; source transmise dans le hash (`vv=r|c`). Nécessite le groupe `tous` dans les agrégats commune : **relancer le workflow « Données DVF par commune » après fusion**.
3. **Passoires** : « écart de valeur brut (hors travaux) », écart net si l'utilisateur saisit un coût €/m².
4. **Prix de l'annonce** lu (net vendeur et FAI distingués) et **verdict** (sous / dans / au-dessus de la fourchette).
5. **Fiche technique** : chauffage, ECS, ventilation, isolation, déperditions ; alertes « classe fragile », « DPE issu de l'immeuble », écart de surface.
6. P0.4 et pied de page P0.8.
7. Identité « DPE Finder », sous-titre par vue ; onglet caché « historique » supprimé.
8. Export / import JSON des données locales (favoris, recherches, prospections, profil).

Hors revue : erreurs de formulaire visibles (champ en évidence, message sous le champ, focus, résumé) sur toutes les vues.
