# Recommandations — analyse indépendante du 01/12/2026

Analyse « œil neuf » réalisée par un agent distinct, en lecture seule (code, tests, site en ligne en parcours acheteur et investisseur, ordinateur et mobile 390×844). Données en ligne alors en v2 ; le format v3 (prix par quartier IRIS) a été publié le jour même après la reconstruction complète.

Statut : ⬜ à faire · 🔧 en cours · ✅ fait · ⏸ dépend de l'utilisateur ou d'un tiers.

## Vue d'ensemble

Produit solide et honnête (sources citées, barèmes datés, garde-fous statistiques, péremptions testées, aucun serveur). Calculs crédit / cash-flow / recalcul 2026 exacts ; estimation cohérente entre Marché, Estimer, Commune et comparateur. Quatre faiblesses : trop de fonctions pour un nouveau venu ; écarts de justesse là où l'investisseur décide (encadrement, HC/CC, « sous le marché » communal) ; extension jamais essayée sur de vraies pages ; aucun test avant mise en ligne.

## CRITIQUE

| # | Constat | Preuve | Recommandation | Statut |
|---|---|---|---|---|
| C1 | Extension jamais exécutée sur de vraies pages de portail (fixtures synthétiques, Firefox non testé, PAP relevé sur une page) ; dépendance à `__NEXT_DATA__` (Leboncoin) et `__UFRN_*` (SeLoger) | `extension/README.md` (Limites), `content/adapters/lbc.js:21-27` | Campagne manuelle ~20 annonces réelles par portail + pages de résultats, Chrome et Firefox ; fixtures réelles anonymisées ; indicateur « adaptateur dégradé » dans le panneau ; pas de publication en magasin avant | ⏸ essai réel (utilisateur) · 🔧 indicateur |
| C2 | Le workflow de publication ne lance aucun test ; aucun test sur les PR | `.github/workflows/publier-site.yml` | `node --test` avant l'assemblage + workflow `pull_request` | 🔧 |

## IMPORTANT

| # | Constat | Preuve | Recommandation | Statut |
|---|---|---|---|---|
| I1 | Investir : rentabilité calculée sur un loyer supérieur au plafond légal sans alerte (Lille : plafond 668 € HC, calcul sur 706 € CC) | `js/investir.js:646-685`, `extension/core/renta.js` | En territoire encadré : min(loyer HC estimé, plafond) par défaut, badge « au-dessus du plafond : +X € », case « ignorer l'encadrement » | 🔧 |
| I2 | Loyer CC étiqueté « hors charges » et assiette fiscale surévaluée quand les charges non récupérables ne sont pas saisies | `invLoyerHC`, `js/investir.js:266-273` | Charges récupérables par défaut (ex. 70 % des charges, hypothèse éditable signalée) ou libellé « CC (approximation) » ; assiette fiscale HC | 🔧 |
| I3 | Badges et verdict de l'extension comparés à toute la commune (Lille p25 3 034 / p75 4 640 €/m²) → fausses « affaires » | `content/liste.js:247`, `core/marche.js` | Libellé « −12 % vs médiane commune » ; IRIS (v3) quand la position est précise ; rappel de la dispersion | 🔧 |
| I4 | Repère communal d'Investir incohérent (« 3 695 €, ventes 2026, 11 434 ventes » vs 3 739 € / 3 810 € ailleurs) | Investir à Lille | Agrégat DVF du site comme repère unique, ou source et millésime exacts | 🔧 |
| I5 | Ajustement DPE fondé sur des groupes A–C / D–E / F–G de composition différente (surfaces, bâti) | `js/estimer.js:163-290`, `scripts/communes/agregats.js` | Comparer à typologie comparable ou par IRIS ; sinon seulement depuis le rayon ; mention « corrélation, pas un effet causal » | 🔧 |
| I6 | Fiscalité : pas de LMNP au réel (régime dominant en meublé) ; barèmes non vérifiés en source primaire (micro-BIC 83 600 €, PS meublé 18,6 %, déficit 21 400 € jusqu'au 31/12/2027) | `js/investir.js:25-41` | LMNP réel simplifié (amortissement bâti hors terrain 25–30 ans + mobilier) ou retrait du comparatif meublé ; vérification Légifrance/BOFiP | 🔧 |
| I7 | Statut juridique de l'encadrement à surveiller ; texte long répété | `js/encadrement.js:27-33` | Test de péremption sur `ENC_STATUT.verifie_le` (30 jours) ; texte replié | 🔧 |
| I8 | CGU des portails et droit sui generis : historique local d'annonces, annotation des pages de résultats, marques citées | `_locales/fr/messages.json` | Avis juridique court avant dépôt ; citation nominative, pas de logo ; phrase explicite dans la fiche magasin ; plan de retrait | ⏸ avis juridique · 🔧 textes |
| I9 | Permissions : `https://scarlaty.github.io/*` trop large ; 9 hôtes obligatoires (examen approfondi, désactivation à la mise à jour) ; recherche DVF activée par défaut | `extension/manifest.json`, `bg.js` | `https://scarlaty.github.io/dpe-finder/*` ; `optional_host_permissions` pour tabular-api, loyerconforme, apicarto, dvf (demandées à l'usage) ; recherche DVF sur activation volontaire ; énoncer l'objectif unique ; signature AMO non listée + `updates.json` | 🔧 code · ⏸ comptes |
| I10 | Pas de mentions légales (hébergeur), pas de LICENSE, confidentialité du site absente (cdnjs, tuiles OSM/Esri/IGN, ADEME, Géoplateforme, Panoramax) | — | Page « Mentions et confidentialité du site » ; fichier LICENSE (choix de licence par le propriétaire) | 🔧 page · ⏸ choix de licence |
| I11 | Mobile : fiche ouverte par lien direct ~2,5 écrans plus bas ; 7 onglets débordants sans indice | `#/bien/2559E2198311W` en 390×844 | Vue fiche plein écran sur `#/bien/…`, `scrollIntoView`, indice de défilement des onglets | 🔧 |

## À AMÉLIORER

| # | Constat | Recommandation | Statut |
|---|---|---|---|
| A1 | Comparateur : « Lille 59350 » = code INSEE présenté comme code postal | « INSEE 59350 » ou vrai CP | 🔧 |
| A2 | Prospection : nom de commune ignoré sans message | Autocomplétion de commune ou erreur | 🔧 |
| A3 | Comparables aberrants (625 €/m², poids 43 %) sans drapeau | Signaler hors 1,5 × IQR | 🔧 |
| A4 | Messages : « Renseignez au moins une localisation… » dès l'arrivée ; phrase bancale après élargissement ; colonne DPE « D D » ; « TRI TRI Lille » ; « Complément » brut ; `<title>` inchangé (fiche, comparateur) ; comparateur absent du menu ; pas d'alerte classe GES ≠ kg | Corriger chaque libellé | 🔧 |
| A5 | Pédagogie : 3–4 fourchettes « 25–75 % » sur une fiche ; termes non expliqués (nombre effectif, valeur verte, R² ajusté) | Info-bulles « ? », glossaire, mode simple par défaut | ⬜ (glossaire 🔧) |
| A6 | Périodes incohérentes (Marché 02/07/2021–30/06/2026 vs Commune/pied de page 2021–2025) | Harmoniser | 🔧 |
| A7 | Accessibilité : pas de lien d'évitement, icônes de tri lues, contraste 3,9–4,2:1, cases 13 px, police 14 px mobile, favicon 404 | Corriger | 🔧 |
| A8 | Performance : 33 scripts non minifiés (~850 Ko), Leaflet/proj4 bloquants, pas d'empreinte de version, CSV 6 Mo d'encadrement téléchargé par le navigateur | `defer`, empreintes, précalcul encadrement par territoire dans l'Action | ⬜ |
| A9 | Sécurité : pas de SRI sur cdnjs ni de CSP | `integrity` + `<meta http-equiv="Content-Security-Policy">` | 🔧 |
| A10 | Licences : Panoramax souvent CC-BY-SA (README dit Licence Ouverte), auteur non affiché ; conditions Esri à vérifier | Auteur + licence par photo ; attribution Esri complète | 🔧 |
| A11 | RGPD prospection : « distribution en boîtes aux lettres permise » simplificateur ; adresse + DPE = donnée personnelle indirecte ; appariement vente DVF ↔ annonce | Mention d'information et d'opposition ; validation juridique | 🔧 mention · ⏸ validation |
| A12 | Indices : appartements de Lille actualisés « Nord-Pas-de-Calais », maisons « agglomération de Lille » | Vérifier `pickIndex` (`js/indices.js`) | 🔧 |
| A13 | Architecture : scripts globaux + copies `extension/lib/`, fichiers de 60–70 Ko, lignes > 300 caractères, aucun test d'interface | Modules ES + esbuild à terme ; tests d'interface | ⬜ |
| A14 | Pipeline : pas de résumé ni d'alerte de fraîcheur | Job summary (communes, ventes, % IRIS) ; sonde « fraîcheur » sur le site | ⬜ |

## IDÉES

- Haute valeur, faible effort : verdict « loyer conforme / au-dessus du plafond » partout ; quartier IRIS du bien dans la fiche, Estimer et l'extension ; lien « Comparer les communes » dans le menu.
- Haute valeur, effort moyen : parcours guidé « J'ai une annonce » (coller → DPE → prix → verdict → rentabilité) ; liste de visite et PWA ; export « dossier investisseur » PDF.
- À isoler : Prospection et Passoires dans un « mode pro » ; réduire les fourchettes concurrentes.

## Top 10

| # | Action | Effort | Statut |
|---|---|---|---|
| 1 | Tests dans `publier-site.yml` + workflow PR | 15 min | 🔧 |
| 2 | Plafond d'encadrement par défaut + alerte ; libellé et assiette HC (site et extension) | 0,5–1 j | 🔧 |
| 3 | Repère communal d'Investir ; « INSEE » au lieu du faux CP | 0,5 j | 🔧 |
| 4 | Essai réel de l'extension (3 portails, Chrome + Firefox), fixtures réelles, indicateur d'adaptateur dégradé | 2–3 j | ⏸ / 🔧 |
| 5 | Badge « vs médiane commune » puis IRIS | 1–2 j | 🔧 |
| 6 | Mentions légales, confidentialité du site, LICENSE, licences Panoramax/Esri | 0,5 j | 🔧 / ⏸ licence |
| 7 | Avant les magasins : hôtes optionnels, chemin restreint, DVF volontaire, avis juridique, signature AMO | 2 j + avis | 🔧 / ⏸ |
| 8 | Fiche mobile plein écran, onglets défilables signalés | 1 j | 🔧 |
| 9 | Ajustement DPE à typologie comparable ou IRIS ; réserve « corrélation » | 2–3 j | 🔧 |
| 10 | LMNP réel ; péremption du statut d'encadrement ; texte juridique replié | 1–2 j | 🔧 |

## Non vérifié par l'analyse

Sources primaires fiscales et juridiques (Légifrance, BOFiP) ; extension sur vraies pages ; Firefox et Safari ; Lighthouse ; audit lecteur d'écran complet ; impression / CSV / favoris ; rendu IRIS v3 en ligne (publié depuis) ; conditions Esri et licences Panoramax.
