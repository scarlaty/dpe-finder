# Recommandations — analyse indépendante du 01/12/2026

Analyse « œil neuf » réalisée par un agent distinct, en lecture seule (code, tests, site en ligne en parcours acheteur et investisseur, ordinateur et mobile 390×844). Données en ligne alors en v2 ; le format v3 (prix par quartier IRIS) a été publié le jour même après la reconstruction complète. Corrections fusionnées le même jour (PR #14 à #20, détail dans `docs/lots/fix-*.md`) ; la reconstruction des données au format v4 (I5) a été publiée le 01/12/2026 (ajustement selon l'étiquette depuis la commune actif). Suivi du même jour (PR #22 à #25) : performance, constats ouverts d'Investir et du moteur de prix, ergonomie, tests d'interface et pipeline.

Statut : ⬜ à faire · 🔧 en cours · ✅ fait (n° de PR) · ⏸ dépend de l'utilisateur ou d'un tiers. Constats non corrigés remontés par les revues : section [Suivi](#suivi).

## Vue d'ensemble

Produit solide et honnête (sources citées, barèmes datés, garde-fous statistiques, péremptions testées, aucun serveur). Calculs crédit / cash-flow / recalcul 2026 exacts ; estimation cohérente entre Marché, Estimer, Commune et comparateur. Quatre faiblesses : trop de fonctions pour un nouveau venu ; écarts de justesse là où l'investisseur décide (encadrement, HC/CC, « sous le marché » communal) ; extension jamais essayée sur de vraies pages ; aucun test avant mise en ligne.

## CRITIQUE

| # | Constat | Preuve | Recommandation | Statut |
|---|---|---|---|---|
| C1 | Extension jamais exécutée sur de vraies pages de portail (fixtures synthétiques, Firefox non testé, PAP relevé sur une page) ; dépendance à `__NEXT_DATA__` (Leboncoin) et `__UFRN_*` (SeLoger) | `extension/README.md` (Limites), `content/adapters/lbc.js:21-27` | Campagne manuelle ~20 annonces réelles par portail + pages de résultats, Chrome et Firefox ; fixtures réelles anonymisées ; indicateur « adaptateur dégradé » dans le panneau ; pas de publication en magasin avant | ✅ indicateur « lecture partielle » (#18) · ⏸ essai réel et fixtures réelles (utilisateur) |
| C2 | Le workflow de publication ne lance aucun test ; aucun test sur les PR | `.github/workflows/publier-site.yml` | `node --test` avant l'assemblage + workflow `pull_request` | ✅ #14 (`tests.yml`), péremptions en avertissement à la publication #17 |

## IMPORTANT

| # | Constat | Preuve | Recommandation | Statut |
|---|---|---|---|---|
| I1 | Investir : rentabilité calculée sur un loyer supérieur au plafond légal sans alerte (Lille : plafond 668 € HC, calcul sur 706 € CC) | `js/investir.js:646-685`, `extension/core/renta.js` | En territoire encadré : min(loyer HC estimé, plafond) par défaut, badge « au-dessus du plafond : +X € », case « ignorer l'encadrement » | ✅ #16 |
| I2 | Loyer CC étiqueté « hors charges » et assiette fiscale surévaluée quand les charges non récupérables ne sont pas saisies | `invLoyerHC`, `js/investir.js:266-273` | Charges récupérables par défaut (ex. 70 % des charges, hypothèse éditable signalée) ou libellé « CC (approximation) » ; assiette fiscale HC | ✅ #16 |
| I3 | Badges et verdict de l'extension comparés à toute la commune (Lille p25 3 034 / p75 4 640 €/m²) → fausses « affaires » | `content/liste.js:247`, `core/marche.js` | Libellé « −12 % vs médiane commune » ; IRIS (v3) quand la position est précise ; rappel de la dispersion | ✅ #18 (IRIS dans le panneau seulement, facultatif) |
| I4 | Repère communal d'Investir incohérent (« 3 695 €, ventes 2026, 11 434 ventes » vs 3 739 € / 3 810 € ailleurs) | Investir à Lille | Agrégat DVF du site comme repère unique, ou source et millésime exacts | ✅ #16 |
| I5 | Ajustement DPE fondé sur des groupes A–C / D–E / F–G de composition différente (surfaces, bâti) | `js/estimer.js:163-290`, `scripts/communes/agregats.js` | Comparer à typologie comparable ou par IRIS ; sinon seulement depuis le rayon ; mention « corrélation, pas un effet causal » | ✅ #20 (modèle à surface et IRIS comparables, format v4 ; actif depuis la commune : données v4 publiées le 01/12/2026) |
| I6 | Fiscalité : pas de LMNP au réel (régime dominant en meublé) ; barèmes non vérifiés en source primaire (micro-BIC 83 600 €, PS meublé 18,6 %, déficit 21 400 € jusqu'au 31/12/2027) | `js/investir.js:25-41` | LMNP réel simplifié (amortissement bâti hors terrain 25–30 ans + mobilier) ou retrait du comparatif meublé ; vérification Légifrance/BOFiP | ✅ #16 (LMNP réel, barèmes vérifiés) · ✅ #23 (recettes meublées charges comprises, 305 € relu sur Légifrance) |
| I7 | Statut juridique de l'encadrement à surveiller ; texte long répété | `js/encadrement.js:27-33` | Test de péremption sur `ENC_STATUT.verifie_le` (30 jours) ; texte replié | ✅ #16, #17 |
| I8 | CGU des portails et droit sui generis : historique local d'annonces, annotation des pages de résultats, marques citées | `_locales/fr/messages.json` | Avis juridique court avant dépôt ; citation nominative, pas de logo ; phrase explicite dans la fiche magasin ; plan de retrait | ✅ textes et `extension/STORE.md` (#18) · ⏸ avis juridique |
| I9 | Permissions : `https://scarlaty.github.io/*` trop large ; 9 hôtes obligatoires (examen approfondi, désactivation à la mise à jour) ; recherche DVF activée par défaut | `extension/manifest.json`, `bg.js` | `https://scarlaty.github.io/dpe-finder/*` ; `optional_host_permissions` pour tabular-api, loyerconforme, apicarto, dvf (demandées à l'usage) ; recherche DVF sur activation volontaire ; énoncer l'objectif unique ; signature AMO non listée + `updates.json` | ✅ code (#18, 0.10.0) · ⏸ comptes, signature AMO, `updates.json` |
| I10 | Pas de mentions légales (hébergeur), pas de LICENSE, confidentialité du site absente (cdnjs, tuiles OSM/Esri/IGN, ADEME, Géoplateforme, Panoramax) | — | Page « Mentions et confidentialité du site » ; fichier LICENSE (choix de licence par le propriétaire) | ✅ `mentions.html` (#19), LICENSE tous droits réservés (#15) · ⏸ validation LCEN |
| I11 | Mobile : fiche ouverte par lien direct ~2,5 écrans plus bas ; 7 onglets débordants sans indice | `#/bien/2559E2198311W` en 390×844 | Vue fiche plein écran sur `#/bien/…`, `scrollIntoView`, indice de défilement des onglets | ✅ #19 |

## À AMÉLIORER

| # | Constat | Recommandation | Statut |
|---|---|---|---|
| A1 | Comparateur : « Lille 59350 » = code INSEE présenté comme code postal | « INSEE 59350 » ou vrai CP | ✅ #19 |
| A2 | Prospection : nom de commune ignoré sans message | Autocomplétion de commune ou erreur | ✅ #19 |
| A3 | Comparables aberrants (625 €/m², poids 43 %) sans drapeau | Signaler hors 1,5 × IQR | ✅ #20 (écartés par défaut, recochables, poids plafonné) |
| A4 | Messages : « Renseignez au moins une localisation… » dès l'arrivée ; phrase bancale après élargissement ; colonne DPE « D D » ; « TRI TRI Lille » ; « Complément » brut ; `<title>` inchangé (fiche, comparateur) ; comparateur absent du menu ; pas d'alerte classe GES ≠ kg | Corriger chaque libellé | ✅ #19 |
| A5 | Pédagogie : 3–4 fourchettes « 25–75 % » sur une fiche ; termes non expliqués (nombre effectif, valeur verte, R² ajusté) | Info-bulles « ? », glossaire, mode simple par défaut | ✅ glossaire et info-bulles « ? » (#19) · ✅ mode simple par défaut, une seule estimation visible, fourchettes repliées sous « Détails » (#24) · ✅ bascule dans Estimer (PR à venir) |
| A6 | Périodes incohérentes (Marché 02/07/2021–30/06/2026 vs Commune/pied de page 2021–2025) | Harmoniser | ✅ #19 (dates exactes de chaque source) |
| A7 | Accessibilité : pas de lien d'évitement, icônes de tri lues, contraste 3,9–4,2:1, cases 13 px, police 14 px mobile, favicon 404 | Corriger | ✅ #19 |
| A8 | Performance : 33 scripts non minifiés (~850 Ko), Leaflet/proj4 bloquants, pas d'empreinte de version, CSV 6 Mo d'encadrement téléchargé par le navigateur | `defer`, empreintes, précalcul encadrement par territoire dans l'Action | ✅ #22 (`defer`, empreintes `?v=`, extraits d'encadrement précalculés) · ⬜ minification (A13) |
| A9 | Sécurité : pas de SRI sur cdnjs ni de CSP | `integrity` + `<meta http-equiv="Content-Security-Policy">` | ✅ #19 (sans `frame-ancestors`, impossible en `<meta>`) |
| A10 | Licences : Panoramax souvent CC-BY-SA (README dit Licence Ouverte), auteur non affiché ; conditions Esri à vérifier | Auteur + licence par photo ; attribution Esri complète | ✅ #19 · ⏸ conditions Esri à vérifier à la main |
| A11 | RGPD prospection : « distribution en boîtes aux lettres permise » simplificateur ; adresse + DPE = donnée personnelle indirecte ; appariement vente DVF ↔ annonce | Mention d'information et d'opposition ; validation juridique | ✅ mention (#19) · ⏸ validation |
| A12 | Indices : appartements de Lille actualisés « Nord-Pas-de-Calais », maisons « agglomération de Lille » | Vérifier `pickIndex` (`js/indices.js`) | ✅ #20 (choix correct : pas de série Lille appartements ; explication `idxNote`) |
| A13 | Architecture : scripts globaux + copies `extension/lib/`, fichiers de 60–70 Ko, lignes > 300 caractères, aucun test d'interface | Modules ES + esbuild à terme ; tests d'interface | ✅ tests d'interface (`scripts/qa/ui.js`, `tests-ui.yml`, #25) · ⬜ modules ES + esbuild : évalués (5 à 8,5 j), migration non recommandée pour l'instant, bundle de publication d'abord ([note](lots/qa-tests-ui-pipeline.md)) |
| A14 | Pipeline : pas de résumé ni d'alerte de fraîcheur | Job summary (communes, ventes, % IRIS) ; sonde « fraîcheur » sur le site | ✅ #25 (résumé de job, issue d'alerte sur échec planifié, `js/fraicheur.js`, publication de `meta.verifie` en place : première date au prochain contrôle ou à la prochaine publication de données) |

## IDÉES

- Haute valeur, faible effort : verdict « loyer conforme / au-dessus du plafond » partout (✅ Investir et section Investir de l'extension, #16 ; plafond seul dans l'extension sans loyer d'annonce, #23 ; ⬜ bloc d'encadrement de la fiche, onglet Marché) ; quartier IRIS du bien dans la fiche, Estimer et l'extension (✅ #20, #18) ; lien « Comparer les communes » dans le menu (✅ #19).
- Haute valeur, effort moyen : parcours guidé « J'ai une annonce » (coller → DPE → prix → verdict → rentabilité) (✅ #24) ; liste de visite et PWA ; export « dossier investisseur » PDF (⬜).
- À isoler : Prospection et Passoires dans un « mode pro » ; réduire les fourchettes concurrentes. ✅ #24 (menu « Outils pro », mode simple)

## Top 10

| # | Action | Effort | Statut |
|---|---|---|---|
| 1 | Tests dans `publier-site.yml` + workflow PR | 15 min | ✅ #14, #17 |
| 2 | Plafond d'encadrement par défaut + alerte ; libellé et assiette HC (site et extension) | 0,5–1 j | ✅ #16 |
| 3 | Repère communal d'Investir ; « INSEE » au lieu du faux CP | 0,5 j | ✅ #16, #19 |
| 4 | Essai réel de l'extension (3 portails, Chrome + Firefox), fixtures réelles, indicateur d'adaptateur dégradé | 2–3 j | ✅ indicateur (#18) · ⏸ essai réel, fixtures réelles |
| 5 | Badge « vs médiane commune » puis IRIS | 1–2 j | ✅ #18 |
| 6 | Mentions légales, confidentialité du site, LICENSE, licences Panoramax/Esri | 0,5 j | ✅ #15, #19 · ⏸ conditions Esri, LCEN |
| 7 | Avant les magasins : hôtes optionnels, chemin restreint, DVF volontaire, avis juridique, signature AMO | 2 j + avis | ✅ code (#18) · ⏸ avis juridique, comptes, signature AMO |
| 8 | Fiche mobile plein écran, onglets défilables signalés | 1 j | ✅ #19 |
| 9 | Ajustement DPE à typologie comparable ou IRIS ; réserve « corrélation » | 2–3 j | ✅ #20 |
| 10 | LMNP réel ; péremption du statut d'encadrement ; texte juridique replié | 1–2 j | ✅ #16, #17 |

## Non vérifié par l'analyse

Sources primaires fiscales et juridiques (Légifrance, BOFiP ; relues depuis : #16, #23) ; extension sur vraies pages ; Firefox et Safari ; Lighthouse ; audit lecteur d'écran complet ; impression / CSV / favoris ; rendu IRIS v3 en ligne (publié depuis) ; conditions Esri et licences Panoramax.

## Suivi

Constats **non corrigés** après les corrections du 01/12/2026, remontés par les revues indépendantes ou laissés hors code. Détail dans les notes de lot : [Investir](lots/fix-investir-justesse.md) (#16), [extension](lots/fix-extension-magasins.md) (#18), [site](lots/fix-site-ux-legal.md) (#19), [moteur de prix](lots/fix-moteur-prix.md) (#20), [performance](lots/perf-chargement.md) (#22), [suivi Investir](lots/suivi-investir.md) (#23), [ergonomie](lots/suivi-ux.md) (#24), [tests d'interface et pipeline](lots/qa-tests-ui-pipeline.md) (#25), [suivi perf et pipeline](lots/suivi-perf-pipeline.md) (PR à venir).

### Actions de l'utilisateur ou d'un tiers (⏸)

| Sujet | Origine | Action |
|---|---|---|
| Essai réel de l'extension : ≈ 20 annonces par portail et pages de résultats (badges insérés dans les cartes React), Chrome **et Firefox** (dont la demande d'autorisation depuis le menu, qui peut se fermer sous Firefox) ; fixtures réelles anonymisées | C1, #18 | Utilisateur, avant tout dépôt |
| Mise à jour réelle 0.9.0 → 0.10.0 (retrait des autorisations devenues facultatives par `runtime.onInstalled`) : vérifiée seulement par tests et sur installation neuve | #18 | Utilisateur, avec l'essai réel |
| Captures des magasins (`extension/STORE.md`) ; le lint du paquet Firefox est fait en CI (`tests-ui.yml`, sans avertissement, #25) | #18 | Utilisateur |
| Avis juridique court (CGU des portails, droit sui generis, marques citées) | I8 | Utilisateur / juriste |
| Comptes Chrome Web Store et Edge Add-ons, signature AMO « non listée » et `updates.json` | I9 | Utilisateur |
| LCEN : éditeur non professionnel identifié par le seul compte GitHub ; vérifier que ses coordonnées sont bien communiquées à l'hébergeur, sinon publier nom et adresse dans `mentions.html` | I10, #19 | Utilisateur |
| Conditions d'utilisation d'Esri World Imagery (page rendue en JavaScript, non lue automatiquement) : vérifier l'attribution retenue | A10, #19 | Utilisateur |
| Mention RGPD de Prospection : validation juridique | A11, #19 | Utilisateur / juriste |

### Traités depuis (01/12/2026)

| Constat | Origine | Traitement |
|---|---|---|
| Archive v4 publiée : ajustement selon l'étiquette depuis la commune actif (site et extension) | I5, #20 (m7) | ✅ reconstruction du 01/12/2026 |
| m4 : recettes meublées déclarées charges comprises, micro-BIC et LMNP réel (impots.gouv.fr ; BOI-BIC-CHAMP-40-10, § 110) | #16 | ✅ #23 |
| Abattement minimal de 305 € (art. 50-0 du CGI) et loi n° 2026-1072 (JORFTEXT000055119241) relus sur Légifrance ; `ENC_STATUT.source` pointe sur Légifrance | #16 | ✅ #23 |
| m3 : décote de Passoires sur le modèle v4, comme la fiche (Lille −7 %) ; repli signalé sur les médianes brutes avant v4 | #20 | ✅ #23 |
| NIT Investir n3 (« Réessayer ») et n6 (plafond seul dans l'extension) ; fourchette d'encadrement de la fiche bornée aux époques du DPE | #16 | ✅ #23 (n5 laissé, justifié) |
| NIT moteur n5 (repères masqués si vides), n7 (réponse IRIS vide gardée un jour), n3 (ventes atypiques lointaines recochables) ; « décochée » / « écartée (atypique) » distingués | #20 | ✅ #23 (n2, n4 laissés, justifiés) |
| Mode simple par défaut et fourchettes concurrentes repliées ; menu « Outils pro » (Prospection, Passoires) ; parcours « J'ai une annonce » | A5, Idées | ✅ #24 |
| Compléments d'adresse : noms propres seuls masqués (capitales initiales, un seul mot, initiales), nouveaux marqueurs nominatifs ; complément nettoyé dans le tableau et le CSV de Passoires et dans le comparatif des favoris | A4, #19 | ✅ #24 (reste ci-dessous) |
| Mineurs site : période unique (`periodeTexte`), couleurs en variables CSS ; exactitude SRI vérifiable en ligne sur demande (`DPEF_VERIF_SRI=1`) | #19 | ✅ #24 |
| Performance : `defer`, empreintes de version, extraits d'encadrement précalculés (Investir à Lille, mobile lent : prêt en 4,9 s au lieu de 15,3 s) | A8 | ✅ #22 |
| Tests d'interface (Chromium, réseau simulé) et `web-ext lint` du paquet Firefox en CI ; résumé et alerte du pipeline, sonde de fraîcheur, `meta.verifie` | A13, A14 | ✅ #25 |
| Restes du suivi Investir : n4 (modèle de valeur verte inutilisable refusé à la lecture et marqué `utilisable: false` à la génération ; `bS` / `nZones` contrôlés) ; extension : année d'annonce à cheval sur deux époques → fourchette de ces époques ; lien fiche → Investir avec les époques possibles (`epoques`) ; NIT : note de Passoires citant l'écart appliqué | #20, #23 | ✅ (PR à venir) |
| Tests d'interface : requêtes CORS « preflight » vérifiées (méthodes et en-têtes des requêtes externes, preflights relevés par CDP, sonde ; contrôle statique `tests/cors-simple.test.js`) ; à l'enregistrement, réponse avec Origin jamais remplacée par celle sans Origin ; m5 : cible vérifiée sous le pointeur avant chaque clic de l'essai d'extension ; playwright-core 1.65.1 essayé localement (72/72, essai d'extension 75/75) | A13, #25 | ✅ (PR à venir) |
| Estimer : bascule « Mode détaillé » (carte « estimation retenue », une seule fourchette visible en mode simple, ajustement et repères repliés) ; en 390 px, tableau des repères à défilement local (plus de défilement horizontal de la page, 344 px avant) | A5, #24 | ✅ (PR à venir), [note](lots/suivi-estimer-prospection.md) |
| Prospection : liste de choix des communes homonymes à la validation (combobox des suggestions réutilisée) | A2, #19, #24 | ✅ (PR à venir), [note](lots/suivi-estimer-prospection.md) |

### Constats techniques ouverts (⬜)

| Constat | Origine | Correction envisagée |
|---|---|---|
| Statut de l'encadrement vérifié le 01/12/2026 : le test de péremption de 30 jours échoue sur les PR à partir du 01/01/2027 (avertissement seulement à la publication) | I7, #16, #17 | Revérifier chaque mois et mettre à jour `ENC_STATUT` |
| Hypothèses sans source officielle : part récupérable des charges 70 %, amortissement LMNP 30 ans (bâti) et 7 ans (mobilier), frais d'acquisition amortis plutôt que déduits ; meublé calculé avec le même loyer et le même plafond que la location nue ; rendement de la fiche brut, charges comprises, sans encadrement ; recettes meublées un peu sous-estimées quand les charges ne sont pas saisies | #16, #23 (limites) | Affiner si une source se présente |
| Restent après le suivi Investir : n5 (ordre de repli d'`invRepereDvf`, justifié) ; n2 (constante en zone unique, justifié) ; parts de composition prises sur la source (évalué : ≈ 1,5 à 3,4 % pour 10 points d'écart de parts, justifié) | #16, #20, #23 | Voir [suivi Investir](lots/suivi-investir.md) (limites assumées) |
| Quartier IRIS : contours généralisés et, dans l'extension, position arrondie à ≈ 100 m (quartier voisin possible près d'une limite) ; fourchette du quartier approchée (quartiles ramenés par le rapport des médianes) ; pas de quartier dans les badges des listes | #18, #20 | Limites assumées, affichées |
| Compléments d'adresse, filtre heuristique : noms à particule (« Le Gall », « De Souza »), à élision (« D'Amico », « L'Hermite »), en minuscules de deux mots (« dupont jean ») ou accompagnés d'un mot d'adresse (« Apt Dupont ») passent ; noms de résidence d'un seul mot masqués (« Bellevue ») | A4, #19, #24 | ✅ (PR à venir) : filtre mot à mot, tous ces cas traités ([suivi compléments](lots/suivi-complements.md)) · restent : nom qui est aussi un mot de lieu ou d'adresse (« Du Bois », « La Tour »), nom juste après un marqueur de lieu (« Le Clos Dupont », « Domaine Martin »), mots descriptifs inconnus retirés à tort ; améliorer au fil des cas relevés |
| Mineurs site : complément nettoyé dans les CSV (voulu) ; formulaire de recherche principal : nom de commune homonyme saisi sans la liste → la plus peuplée, sans message | #19, #24, [suivi Estimer / Prospection](lots/suivi-estimer-prospection.md) | Lot suivant |
| CSP en `<meta>` : `frame-ancestors` et `report-uri` impossibles (GitHub Pages sans en-têtes), `style-src 'unsafe-inline'`, `img-src https:` ; photo 360° d'un stockage Panoramax non listé → « Vue 360° indisponible » ; SRI : contrôle de format hors réseau (exactitude vérifiée en ligne, sur demande) | A9, #19, #24 | Hébergement avec en-têtes ou refonte des styles en ligne |
| Performance, restes : 35 scripts non minifiés (A13 : bundle de publication d'abord ; modules ES + esbuild évalués à 5 à 8,5 j ; décision de l'utilisateur en attente) ; extraits jusqu'à un mois en retard sur une correction de valeurs de la source (désormais aussi sur des géométries publiées pour un zonage jusque-là vide) ; sur réseau dégradé, attente jusqu'à 5 + 15 s avant le repli (laissée) · ✅ zonage vide de Grenoble : déclaré dans l'extrait (`zonages_absents`), plus relu à la source ; ✅ NIT n4 : bouton « Rechercher » désactivé jusqu'à l'exécution de `js/search.js` (Entrée ne recharge plus la page avec `?loc=…`) — [suivi perf et pipeline](lots/suivi-perf-pipeline.md) (PR à venir) | A8, A13, #22 | Bundle de publication (décision de l'utilisateur) |
| Tests d'interface : essai réel de l'extension en CI sur le réseau réel (job non bloquant) ; preflights CORS : Chromium seul (pas de relevé sous Firefox / Safari) ; m5 : écart de quelques millisecondes encore possible entre la vérification de la cible et le clic | A13, #25 | Surveiller les premières exécutions |
| Pipeline : alerte par issue non essayée en ligne (premier échec planifié à surveiller) · ✅ extraits d'encadrement datés au jour civil de Paris (`jourParis`) ; ✅ `verifie.js marquer` sur un fichier absent ou illisible : message `::error::` d'une ligne, code 1 ; ✅ exécution partielle : vérifié, la `source` venait déjà de l'archive précédente (« ancien », lue en premier), sauf archive sans signature (celle des parties nouvelles était alors reprise) → `fusion.js --base ancien` la garde telle quelle, même absente, et un partiel sans archive précédente est refusé, sauf « forcer » (publié sans signature : reconstruction complète au contrôle suivant, `garde.js`) ; ✅ `piedInit` et `fraicheurInit` partagent une seule lecture de meta.json (`metaCommunes`) — [suivi perf et pipeline](lots/suivi-perf-pipeline.md) (PR à venir) | A14, #25 | Surveiller le premier échec planifié |
