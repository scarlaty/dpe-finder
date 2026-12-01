# DPE Finder — Analyse de faisabilité de 10 idées (+ « Faut-il un serveur ? »)

Date : 30/11/2026. Analyse **en lecture seule** du dépôt (README.md, ROADMAP.md, scripts/communes/FORMAT.md, js/*.js, workflows).
Toutes les sources ci-dessous ont été **interrogées réellement le 30/11/2026** (requêtes HTTP avec `Origin: https://scarlaty.github.io`, sauf mention « non vérifié »). Aucune donnée personnelle n'a été envoyée (identifiants BAN et codes INSEE publics de test seulement : Lyon 3e, 69383).

Légende — effort : S ≤ 2 j · M 3–5 j · L > 5 j (développement + tests `node --test` + revue de code indépendante obligatoire). Valeur : ★ à ★★★.

---

## 0. Synthèse

| # | Idée | Accès | Effort | Valeur | Verdict |
|---|---|---|---|---|---|
| 8 | Recherche inverse DPE neufs | Direct (ADEME, CORS `*`) — les 33 champs `FIELDS` existent tous | **S** (1–2 j) | ★★ | **Faire tout de suite** |
| 5 | Profil et tension de la commune (+ rotation) | Direct (INSEE Melodi, CORS ✅) + JSON commune existant | **M** (3–4 j) | ★★★ | **Faire** ; corrige ROADMAP P3.1 |
| 1 | Coûts de rénovation constatés | **Précalcul** (jointure par audit impossible côté API) | **M/L** (5–7 j) | ★★★ | **Faire**, avec garde-fous d'effectif |
| 4 | Immeuble enrichi (BDNB + obligations copro) | Direct (BDNB CORS ✅, quota 10 000/mois) + RNIC déjà branché | **M** (3–4 j) | ★★ | Faire |
| 7 | Urbanisme / patrimoine (GPU) | Direct (API Carto, CORS ✅) | **S/M** (2 j) | ★★ | Faire (pros) |
| 6 | Encadrement des loyers + zone tendue + ABC | Direct (tabulaire data.gouv) + petit précalcul (zone tendue, sans CORS) | **M** (4–5 j) | ★★★ / ★★ | **Zonage ABC/tendu : oui. Encadrement : statut légal incertain depuis le 24/11/2026** |
| 3 | Investir : financement, vacance, fiscalité | Calcul local (aucune donnée) | **M** (4–5 j) | ★★★ (investisseurs) | Faire, barèmes datés et éditables |
| 2 | Liste de visite imprimable | Calcul local à partir des signaux existants | **S/M** (2–3 j) | ★★ | Faire après 4 et 7 |
| 9 | Cadre de vie (écoles, équipements, transports, bruit) | Mixte : direct (éducation, Melodi BPE, Overpass) + précalcul (BPE géolocalisée) ; bruit non national | **M/L** (5–8 j) | ★★ | Plus tard, périmètre réduit |
| 10 | PWA installable | Service worker impossible en `file://` (dégradé = site actuel) | **S** (1–2 j) | ★ | Plus tard (avec 2) |

**Serveur** : rien de ce qui est analysé ne l'exige. Seule raison qui tient : des **alertes e-mail de nouveaux DPE** pour les professionnels. Recommandation : **rester statique**, et ne déployer un petit service optionnel (Worker + D1 + e-mail transactionnel) que sur un déclencheur concret (§ 12).

**Correction ROADMAP P3.1** : la donnée du parc existe en données ouvertes, avec CORS. Le taux de rotation est calculable **sans modifier le précalcul** (§ 5).

---

## 1. Coût de rénovation constaté (audits ADEME agrégés)

### Source (vérifiée)
- Jeu ADEME **« Audits énergétiques logement existants (depuis le 1 septembre 2023) »**, id `ync2epx48x9azbdnggbygqp0` (déjà utilisé par `js/travaux.js`).
  - `https://data.ademe.fr/data-fair/api/v1/datasets/ync2epx48x9azbdnggbygqp0`. Licence Ouverte 2.0. Données mises à jour le **29/11/2026** (rythme quasi quotidien).
  - **3 517 459 lignes** (une ligne par étape), dont **776 612 « état initial »**, soit environ 776 000 audits.
  - CORS : `Access-Control-Allow-Origin: *`.
- Répartition (`values_agg`) :
  - `categorie_scenario` : multi-étapes « principal » 1 769 578 · une étape « principal » 771 423 · complémentaire 1 172 625 · audit copro 7 282…
  - `etape_travaux` : finale 1 703 663 · première 798 515 · intermédiaire 1 230 378…
  - `methode_application_dpe` : **« dpe maison individuelle » 3 248 229 lignes (92 %)**. Les appartements sont rares, ce qui est logique : l'audit n'est obligatoire qu'à la vente d'une maison ou d'un immeuble en monopropriété.
  - `periode_constuction` (**faute de frappe dans le nom ADEME, à garder telle quelle**) : avant 1948 : 1,75 M ; 1948-1974 : 1,24 M ; 1975-2000 : ≈ 0,49 M ; après 2001 : ≈ 38 000. Les périodes récentes sont donc quasi vides.
  - `n_departement_ban` : du Nord (59) avec 140 508 lignes à la Lozère (48) avec 7 793 ; Paris (75) 13 634 ; Corse 2A 4 014 / 2B 5 354. **Outre-mer quasi nul** (972 : 41, 974 : 35, 971 : 33, 976 : 12).
- Champs utiles, vérifiés sur échantillon : `n_audit`, `categorie_scenario`, `etape_travaux`, `classe_bilan_dpe`, `cout_travaux`, `couts_cumules_travaux`, `surface_habitable_logement`, `periode_constuction`, `annee_construction`, `methode_application_dpe`, `n_departement_ban`, `code_insee_ban`, `date_etablissement_audit`, `travaux_realises`, `gain_financier_travaux`, `gains_cumules_facture_min/max`.

### Accès navigateur ou précalcul ?
- L'API sait calculer des quantiles côté serveur. Exemple testé : `metric_agg?field=cout_travaux&metric=percentiles&percents=10,25,50,75,90&qs=etape_travaux:"étape finale" AND n_departement_ban:69 AND classe_bilan_dpe:B` donne total 10 040 et médiane 32 628 €.
- **Mais cela ne suffit pas** :
  - (a) on ne peut pas agréger un ratio €/m² ;
  - (b) la **classe de départ** n'est que sur la ligne « état initial » : il faut joindre les lignes d'un même audit (`n_audit`) ;
  - (c) la surface manque sur certaines lignes d'étape.
- **→ Précalcul nécessaire.**
- Mesures prises :
  - une page CSV de 10 000 lignes (`format=csv&size=10000&select=…11 colonnes&sort=_i`, pagination `Link: rel=next` / `after=`) se télécharge en **1,5 s pour 1,47 Mo** ;
  - pour 3,52 M de lignes : **≈ 352 pages, ≈ 9 min, ≈ 520 Mo** transférés. Un seul job suffit, très loin des 350 min.
  - Les lignes d'un même audit **ne sont pas contiguës** dans l'ordre `_i` : sur la première page, 2 038 audits ont leur état initial mais seulement 196 ont aussi leur étape finale. Il faut donc tout télécharger, puis joindre en mémoire. Une `Map` `n_audit → {classe initiale, surface, période, type, département, étapes}` occupe environ 776 000 entrées de quelques dizaines d'octets, ce qui est sans difficulté pour Node 22.
- Ordre de grandeur sur l'échantillon (maisons, scénario principal, étape finale, coût cumulé / surface) :
  - **F → A : médiane 548 €/m²** (p10 348, p90 871, n = 64) ;
  - **G → A : médiane 671 €/m²** (p10 498, p90 1 310, n = 49).
  - Les valeurs sont plausibles mais dispersées. Avec la base entière, on aura des effectifs de plusieurs milliers par département pour les maisons.

### Qualité et biais (à afficher)
- Ce sont des **estimations d'auditeurs, pas des factures** : chiffrage avant travaux, hors aides, qualité variable, sans vérification. Les scénarios sont **imposés par la réglementation**, ce qui fait que l'étape finale vise B (C par dérogation) et que la première étape impose un saut minimal. Le « coût pour atteindre E » se lit donc sur la **première étape**, et non comme un scénario libre. Règles exactes à vérifier, voir hypothèses H1.
- **Biais de sélection** : biens mis en vente, F/G/E surtout, maisons anciennes. Pas d'appartements en copropriété, pas d'outre-mer.
- Valeurs aberrantes à prévoir (coût 0, 1 €, plusieurs millions) : bornes de plausibilité de 20 à 3 000 €/m² (à calibrer), surface de 15 à 400 m², quantiles p25/p50/p75 seulement.
- Pas de date de travaux : l'inflation des coûts est ignorée. On publie la période de collecte (`date_etablissement_audit` min/max).

### Conception
- **Précalcul** : nouveau script `scripts/renovation/build.js`, qui réutilise `fetchRetry` de `scripts/communes/build.js`.
  - Ajouté comme **job séparé** dans `donnees-communes.yml` (ou dans un workflow « Coûts de rénovation » mensuel, car le jeu change chaque jour mais un rythme mensuel suffit).
  - Sortie : `data/renovation/couts.json`, publiée dans l'archive de release comme les communes (FORMAT.md à compléter, schéma **v1 additif**).
- **Format proposé** :
  ```json
  { "v":1, "genere":"2026-12-01", "periode":{"debut":"2023-09-01","fin":"2026-11-29"}, "nAudits":776612,
    "cellules": { "69|M|1948-1974|G": { "premiere": {"n":812,"cible":{"E":0.41,"D":0.38,"C":0.21},"p25":180,"med":260,"p75":370},
                                         "finale":   {"n":1530,"cible":{"B":0.62,"A":0.30,"C":0.08},"p25":420,"med":590,"p75":810} } },
    "repli": { "R84|M|*|G": { }, "FR|M|*|G": { } } }
  ```
  - Clé : `département | type (M/A) | période regroupée (avant 1948, 1948-1974, 1975-2000, après 2000) | classe initiale (G, F, E, D)`.
  - Valeurs en **€/m² de coût cumulé**, à la première étape et à l'étape finale du scénario principal. Le scénario « en une étape » est traité comme une étape finale.
  - **Seuils** : publier une cellule à **n ≥ 30**. Sinon, repli hiérarchique : département toutes périodes → région → France. L'interface indique le niveau utilisé (« faute d'effectif dans le Rhône, médiane régionale »). Taille estimée : ≈ 100 départements × 2 types × 4 périodes × 4 classes, soit **< 300 Ko** de JSON.
- **Interface** :
  - (a) sous-onglet **Travaux** de la fiche (`travaux.js`), quand il n'y a **pas d'audit** : « Pour une maison G de 1948-1974 dans le Rhône, les auditeurs chiffrent en médiane 260 €/m² la première étape (→ E ou mieux) et 590 €/m² l'atteinte de B (fourchette 420–810 €/m², 1 530 audits) — soit environ X € pour 85 m² » ;
  - (b) **Gisement de passoires** (`passoires.js`) : sert de **valeur par défaut** du coût saisi par l'utilisateur (fonctionnalité « honnêteté du gain » développée ailleurs : à brancher, pas à refaire) ;
  - (c) **repère « rénover ou vendre »** sur la fiche, pour les biens F/G (voir ci-dessous) ;
  - (d) lien **Mes Aides Réno**.
- **Règle « rénover ou vendre »** (formulation prudente) :
  - écart de valeur verte local (`valeurVerte.<type>.groupes.DE.medNow − FG.medNow`, si les deux groupes ont au moins 20 ventes, cf. `COM_MIN_ECART`) × surface, comparé au coût médian pour atteindre la classe cible × surface ;
  - affichage : « Sur ce secteur, l'écart de prix constaté entre F–G et D–E (≈ 34 000 €) est **inférieur / comparable / supérieur** au coût médian chiffré par les auditeurs (≈ 49 000 €, hors aides). » ;
  - jamais de verdict « rénovez » ou « vendez » ; mention « hors aides, hors gain de loyer, hors obligation de louer ».
- **Mes Aides Réno** : `mesaidesreno.beta.gouv.fr` redirige (301) vers **`https://mesaides.france-renov.gouv.fr/`** ; une page `/integration` (iframe) existe. On n'a trouvé ni paramètre d'URL documenté pour préremplir, ni API. → **lien simple**. La page d'intégration affichait le 30/11/2026 un avertissement : « les simulations relatives à ces aides ne sont plus à jour ». À relire avant de mettre en avant.
- Fonctions pures : `renoCellule(couts, {dep, type, periode, classe})` → `{niveau, n, p25, med, p75}` ; `renoComparer(ecartValeur, cout)`. Tests sur des fixtures.

### Risques
- Juridique : faible (agrégats anonymes). `adresse_ban` n'est jamais lu dans le précalcul.
- Éthique : un chiffre médian sera pris pour un devis → libellés « estimation d'auditeurs », fourchette toujours visible, effectif affiché.
- Maintenance : le nom de champ `periode_constuction` pourrait être corrigé par l'ADEME (prévoir les deux noms) ; libellés d'étapes en français accentué (réutiliser `travRangEtape`).

**Effort** : M/L, 5–7 j (précalcul 2 j, interface 2 j, tests et revue 1–2 j). **Valeur** : ★★★ (différenciant : ce chiffre n'est publié nulle part ailleurs à cette maille). **Dépendances** : la valeur verte existante (commune JSON) ; la fonctionnalité « gain passoires avec coût saisi » (en cours ailleurs) qui consomme la valeur par défaut.

---

## 2. Liste de visite imprimable

### Données
Aucune nouvelle source : on réutilise les signaux déjà chargés par la fiche.
- DPE : `periode_construction`, `type_energie_*`, ventilation, qualités d'isolation (fiche technique en cours ailleurs), étage, altitude.
- Géorisques (`risques.js`) : argiles, radon, inondation.
- RNIC (`immeuble.js`) : lots, syndic, `copro_aidee`, période de construction.
- Historique (`historique.js`) : DPE multiples, reventes rapides.
- Plus les idées 4 (BDNB, obligations de copro) et 7 (abords de monument historique).

### Règles métier (générateur de questions, pas de verdict)
| Signal | Question ou point à vérifier |
|---|---|
| Permis antérieur au 01/07/1997 | Demander le repérage amiante |
| Construction avant 1949 | Constat de risque d'exposition au plomb (CREP) |
| Installation électricité / gaz de plus de 15 ans (inconnu → demander) | Diagnostics électricité / gaz |
| Aléa argiles moyen ou fort, maison | Fissures en façade, portes qui frottent, assurance catastrophe naturelle |
| Radon zone 3 | Ventilation du sous-sol |
| Chauffage au fioul / ancienne chaudière | Âge de la chaudière, cuve, contrat d'entretien |
| Ventilation naturelle + DPE ≤ E | Traces d'humidité, VMC |
| F/G en location | Interdiction ou gel des loyers (déjà calculé) ; audit présent ? |
| Copropriété de plus de N lots | PPPT voté ? DPE collectif ? fonds travaux (idée 4) |
| Abords de monument historique (idée 7) | Travaux extérieurs soumis à l'avis de l'ABF : isolation par l'extérieur, menuiseries |
| 3 DPE en peu de temps (historique) | Demander le DPE le plus récent et ses justificatifs |

### Conception
- Bouton **« Préparer ma visite »** dans le bandeau de la fiche.
- Nouveau module `js/visite.js` :
  - `visiteQuestions(ctx)` → `[{theme, question, raison, source}]`, fonction pure et testée ;
  - rendu en cases à cocher ;
  - impression via la feuille `@media print` existante (P1.9), avec un champ notes libre.
  - Les cases cochées et les notes sont gardées en `localStorage` par `numero_dpe` (avec repli si indisponible) et intégrées à l'export/import local (en cours ailleurs).
- Formulation : « À vérifier », « À demander au vendeur », chaque ligne avec sa raison et sa source. Jamais « vice caché probable ».
- Risque juridique : faible. Les obligations de diagnostics (seuils amiante 1997, plomb 1949, 15 ans électricité/gaz) sont à revérifier sur service-public avant publication (H8).

**Effort** : S/M (2–3 j). **Valeur** : ★★ (fort pour les particuliers ; sert aussi d'aide-mémoire aux agents). **Dépendances** : 4, 7, fiche technique (en cours) ; 10 pour l'usage hors ligne.

---

## 3. Investir : financement, vacance, gestion, fiscalité simplifiée

### Existant
`js/investir.js` calcule le loyer estimé, les rendements brut et net « avant impôt, vacance et gestion » (`invRendements`, `INV_MENTIONS`). Pas de crédit.

### Données
- **Aucune obligatoire** : calcul local.
- Taux de crédit de référence (facultatif) : Banque de France **Webstat** (plateforme OpenDataSoft, `https://webstat.banque-france.fr/api/explore/v2.1/…`, **CORS `*`**, 42 804 jeux). Série trouvée : `mir1-m-fr-b-a22-k-r-a-2254u6-eur-n` (« Crédits nouveaux à l'habitat des particuliers, à plus d'un an, taux d'intérêt annuel », modifiée le 26/06/2026). **Mais l'appel `records` renvoie 0 enregistrement** : l'accès aux observations n'est pas résolu (H6). → **Taux saisi par l'utilisateur**, valeur par défaut codée en dur et datée, éventuellement mise à jour à la main.

### Règles proposées (toutes éditables, barème daté dans une table `INV_FISCAL = { millesime, source, … }`)
- **Mensualité** : `M = C·t/(1−(1+t)^−n)` avec t = taux mensuel. Assurance emprunteur en % du capital. Frais de garantie (forfait %). Différé ignoré.
- **Repères HCSF** : taux d'effort ≤ 35 % assurance comprise, durée ≤ 25 ans. Affichés comme repères, pas comme refus (H7).
- **Cash-flow mensuel** = loyer × (1 − vacance) − gestion (% du loyer) − assurance PNO − charges non récupérables − taxe foncière/12 − mensualité − impôt/12. **Effort d'épargne** = −cash-flow s'il est négatif.
  - Vacance par défaut : 1 mois par an (8,3 %), modifiable.
  - Gestion : 0 % (en direct) ou 7 % (agence).
- **Fiscalité simplifiée** (TMI et prélèvements sociaux saisis par l'utilisateur ; aucun calcul de foyer) :
  - **Micro-foncier** : abattement 30 % si les loyers bruts annuels sont ≤ 15 000 €.
  - **Réel foncier** : loyers − charges − intérêts − assurance − taxe foncière − travaux. Déficit imputable sur le revenu global plafonné à 10 700 €/an, hors intérêts ; le plafond majoré pour rénovation énergétique a existé jusqu'à fin 2025 (à revérifier).
  - **LMNP micro-BIC** (location meublée longue durée) : abattement 50 %. Plafond de **77 700 € pour les revenus 2025 et 83 600 € pour les revenus 2026** (service-public F32744 ; H5 tranchée le 01/12/2026, retenu : 83 600 € dans `INV_FISCAL`, revenus 2026). Meublé de tourisme non classé : 30 % / 15 000 €.
  - **LMNP réel** : non simulé (amortissements, réintégration dans la plus-value depuis 2025). Renvoi vers un expert-comptable.
- Sortie : tableau sur 3 régimes (impôt annuel estimé, rendement net-net, cash-flow), avec la mention « simulation simplifiée, hors situation personnelle, pas un conseil fiscal ».

### Conception
- Ajouts dans `investir.js` (préfixe `inv…`, fonctions pures `invMensualite`, `invCashFlow`, `invImpot(regime, …)`) et un bloc repliable « Financement et fiscalité ».
- État dans l'URL (`invBuildQuery`) pour le partage.
- Si l'idée 6 aboutit : loyer plafonné par l'encadrement en option.

### Risques
- Les barèmes changent chaque loi de finances (et le PLF 2027 est en cours) → table unique datée, test qui échoue si `millesime` a plus de 18 mois (rappel de maintenance), mention de l'année fiscale.
- Risque d'être perçu comme du conseil en investissement → libellés neutres.

**Effort** : M (4–5 j). **Valeur** : ★★★ pour les investisseurs, ★ pour les autres. **Dépendances** : prix (estimation unifiée et lecture du prix d'annonce, en cours ailleurs) ; idée 6 (facultative).

---

## 4. Immeuble enrichi : obligations de copropriété et BDNB

### Sources (vérifiées)
- **RNIC** (déjà branché, `immeuble.js`, ressource quotidienne `3ea8e2c3-…`, CORS `*`). Colonnes présentes :
  - `nombre_total_lots`, **`nombre_lots_habitation_bureaux_commerces`**, `nombre_lots_habitation`, `nombre_lots_stationnement` ;
  - `periode_construction`, `date_reglement_copropriete`, `copro_aidee`, `copro_dans_pdp`, `code_qp_2024`, `syndicat_principal_ou_secondaire`.
  - Aujourd'hui `immeuble.js` ne lit que `nombre_lots_habitation`, `nombre_lots_stationnement`, `periode_construction` et `copro_aidee` (l. 124–138).
- **BDNB** (`https://api.bdnb.io/v1/bdnb/donnees/…`, PostgREST).
  - **CORS : l'origine est renvoyée** (`Access-Control-Allow-Origin: https://scarlaty.github.io`, avec `Allow-Credentials`).
  - Version `api_bdnb_v1_202602b_2` (modifiée le 25/11/2026). Couverture : **France hexagonale et Corse uniquement** (description de la table `adresse`).
  - **Quotas anonymes lus dans les en-têtes** : `X-Quota-Limit: 10000` (remise à zéro le 30/12/2026, donc mensuelle), `X-Rate-Limit-Limit: 120` (par minute), `X-Max-Items-Per-Call: 10`. Portée par IP ou globale : **non vérifié (H3)**.
  - Parcours testé : `rel_batiment_groupe_adresse?cle_interop_adr=eq.<identifiant_ban>&select=batiment_groupe_id,fiabilite` → `batiment_groupe_complet?batiment_groupe_id=eq.…&select=…`.
  - Exemple (20 rue de la Balme, Lyon 3e) : `annee_construction` 1965, `nb_log` 32, `nb_niveau` 7, `hauteur_mean` 13, `mat_mur_txt` BETON, `materiaux_structure_mur_exterieur` « murs en béton banché », `nb_log_rnc` 41, `nb_lot_garpark_rnc` 35, `numero_immat_principal`, `perimetre_bat_historique` true, `distance_monument_historique` 476, `contrainte_urbanisme_ac1` true, `id_reseau` 6905C, `indicateur_distance_au_reseau` « entre 200 et 400m », `fiabilite_hauteur` BONNE.
  - Licence : Licence Ouverte pour la BDNB open (à confirmer, H3).
- **Obligations de copropriété** (ANIL, à jour au 4/11/2025 ; recoupé avec la presse spécialisée) :
  - **DPE collectif** : plus de 200 lots (permis déposé avant 2013) depuis le **01/01/2024** ; 50 à 200 lots depuis le **01/01/2025** ; 50 lots et moins depuis le **01/01/2026** ; outre-mer **01/01/2028**.
  - **PPPT** (copropriétés de plus de 15 ans) : plus de 200 lots depuis le **01/01/2023** ; 51 à 200 lots depuis le **01/01/2024** ; les autres depuis le **01/01/2025** ; outre-mer 2028. Dispense si un DTG ne prévoit aucun travaux dans les 10 ans.
  - **Fonds travaux** : après adoption du PPPT, au moins 2,5 % du montant des travaux et au moins 5 % du budget prévisionnel.
  - **Seuils 50 / 51 lots et nature des lots comptés** (« à usage de logements, bureaux ou commerces ») : **à vérifier sur Légifrance, art. 14-2 de la loi de 1965 (H4)**. Le RNIC fournit justement `nombre_lots_habitation_bureaux_commerces`.

### Conception
- Bloc **« Obligations de la copropriété »** dans le sous-onglet Immeuble.
  - Fonction pure `immObligations({lotsHBC, periode, dateReglement, dom, today})` → `[{obligation, statut: 'en vigueur depuis' | 'à venir' | 'non concerné' | 'inconnu', depuis, base}]`, testée aux bornes (50, 51, 200, 201 ; DOM ; moins de 15 ans).
  - Texte : « Cette copropriété (63 lots d'habitation, bureaux, commerces) **doit** disposer d'un PPPT depuis le 1er janvier 2024 et d'un DPE collectif depuis le 1er janvier 2025 : demandez-les au vendeur ou au syndic. » L'outil ne sait pas si c'est fait : jamais « en infraction ».
- Bloc **« Bâtiment (BDNB) »** : année, niveaux, hauteur, matériaux des murs et du toit, nombre de logements (BDNB et RNIC), réseau de chaleur à proximité, abords de monument historique.
  - Chargement **à l'ouverture du sous-onglet** seulement (économie de quota), mis en cache dans IndexedDB (`cache.js`) avec une durée de vie de 30 jours.
  - Erreur 429 ou quota épuisé : message « source momentanément indisponible ».
- **Ne jamais afficher** `l_denomination_proprietaire` ni `l_siren` (propriétaires personnes morales, mais ces listes contiennent aussi des syndics et des SCI familiales : risque de réidentification) ; ne pas les demander dans `select`.
- Fonctions : `bdnbFetch(identifiantBan)`, `bdnbNorm(row)`.

### Risques
- Quota de 10 000 appels par mois : si la portée est **globale** pour les anonymes, un succès d'audience l'épuiserait. Une clé BDNB gratuite côté client serait publique (H3) → appel sobre (2 requêtes par fiche, seulement sur l'onglet).
- Lien BAN → bâtiment pas toujours fiable (`fiabilite`) : l'afficher.
- Maintenance : le schéma BDNB change à chaque millésime → `select` explicite et tests sur une fixture.

**Effort** : M (3–4 j). **Valeur** : ★★ (pros, acheteurs en copropriété). **Dépendances** : RNIC (existant) ; alimente 2 et 7.

---

## 5. Commune : tension et profil (+ taux de rotation)

> **Mise à jour du 01/12/2026 (lot 9)** : rotation et tension locative livrées (`js/tension.js`). Zone tendue lue en direct dans le zonage TLV du ministère (data.gouv, CORS) ; le précalcul de la liste DILA décrit ici est abandonné, ce fichier n'étant plus à jour depuis 2023 (voir `docs/lots/tension-locative.md`).

### Sources (vérifiées)
- **INSEE Melodi** (`https://api.insee.fr/melodi/…`), **CORS : l'origine est renvoyée**, sans clé, `Cache-Control: max-age=600`. Licence Ouverte (INSEE).
  - **`DS_RP_LOGEMENT_PRINC`** : RP 2012, 2017 et **2023** (publié le 01/06/2026), « France hors Mayotte ».
    - Appel : `GET /melodi/data/DS_RP_LOGEMENT_PRINC?GEO=2026-COM-<insee>` (ou `2026-ARM-69383` pour les arrondissements) `&TIME_PERIOD=2023&maxResult=1000` → 95 observations par millésime.
    - Le préfixe de millésime géographique est **obligatoire** : `COM-69383` échoue (« Aucun territoire trouvé pour COM-69383-2026 »).
    - Dimensions vérifiées :
      - `OCS` : `DW_MAIN` (résidences principales), `DW_SEC_DW_OCC` (secondaires et occasionnels), `DW_VAC` (vacants), `_T` ;
      - `TDW` : `1` maison, `2` appartement, `3T6` autres ;
      - `TSH` (statut d'occupation) : `100`, `200`, `211`, `212_222`, `221`, `300` (libellés exacts à lire dans la liste de codes, H9 ; 100 = propriétaires, 200 = locataires, 211 = HLM probablement) ;
      - `L_STAY` (ancienneté d'emménagement : `Y_LT2`, `Y2T4`…) ; `BUILD_END` ; `NRG_SRC` ; `NOR` (pièces) ;
      - `RP_MEASURE` : `DWELLINGS`…
    - Exemple Lyon 3e, 2023 : **62 594 logements**, 53 683 résidences principales, 4 434 secondaires ou occasionnels, **4 477 vacants (7,2 %)** ; 51 219 RP en appartement ; 10 608 RP occupées depuis moins de 2 ans.
  - **`DS_FILOSOFI_CC`** (2023) : `MED_SL` (niveau de vie médian) = **30 190 €** pour Lyon 3e, `PR_MD60` (taux de pauvreté) = 16 %. **Beaucoup de mesures vides** (secret statistique), aussi pour les petites communes.
  - **Fichiers complets** (pour le précalcul si besoin) : `https://api.insee.fr/melodi/file/DS_RP_LOGEMENT_PRINC/DS_RP_LOGEMENT_PRINC_2023_CSV_FR` (zip, **97 954 253 octets**, CORS ✅) ; `…/DS_FILOSOFI_CC/DS_FILOSOFI_CC_2023_CSV_FR` (5,35 Mo).
  - Limite de débit anonyme : **non exposée dans les en-têtes** (H10).
- **Part de passoires** (live) : `dpe03existant/values_agg?field=etiquette_dpe&code_insee_ban_eq=69383` → 37 803 DPE : C 17 387, D 11 737, E 5 523, **F 1 683, G 774** (6,5 % de F+G), CORS `*`.

### Correction de ROADMAP P3.1 (et du texte de `js/commune.js`, l. 454)
L'affirmation « Le taux de rotation n'est pas affiché (pas de donnée ouverte du parc de logements dans le précalcul) » **est inexacte** :
- le parc existe en données ouvertes : RP 2023 de l'INSEE, jeu Melodi **`DS_RP_LOGEMENT_PRINC`**, fichier exact `https://api.insee.fr/melodi/file/DS_RP_LOGEMENT_PRINC/DS_RP_LOGEMENT_PRINC_2023_CSV_FR`, ou l'API commune par commune ;
- il est **lisible depuis le navigateur** (CORS) ;
- il est **inutile de l'ajouter au précalcul** : le JSON commune contient déjà `types.A|M.annees[].n` (ventes par année) ; le navigateur divise par `DWELLINGS` avec `TDW=2` (appartements) ou `TDW=1` (maisons), `OCS=_T`.

Texte proposé pour ROADMAP : « Taux de rotation : ventes DVF annuelles moyennes (fichier commune) rapportées au parc de logements du recensement 2023 de l'INSEE (Melodi `DS_RP_LOGEMENT_PRINC`, appel navigateur). »
- **Fait (lot 6)** : le texte de `js/commune.js` et ROADMAP.md P3.1 ont été corrigés.

### Conception
- Bloc **« Profil de la commune »** dans l'onglet Commune (`commune.js`, en haut ou à côté du prix), en 6 indicateurs avec l'année et la source :
  - logements ; part de vacants ; part de résidences secondaires ; part de locataires (dont HLM) ; niveau de vie médian ; taux de rotation.
  - Plus un lien vers la part de F/G parmi les DPE et un repère (France entière ou département, deuxième appel Melodi `GEO=2026-DEP-69`).
- **Taux de rotation** = moyenne des ventes annuelles **sur les années complètes** de `annees` (exclure la première et la dernière si partielles, cf. FORMAT : `periode.debut` réel) / logements du type.
  - Formulation : « ≈ 2,1 % des appartements de la commune changent de main chaque année (ventes d'un seul logement, DVF 2021–2025, rapportées au parc 2023) ».
  - **Biais à afficher** : DVF ne retient que les ventes d'un seul logement (`toSales`), donc une sous-estimation ; décalage d'années ; les logements sociaux ne se vendent pas, ce qui conduit à proposer aussi un « taux sur le parc privé estimé » = parc − HLM (`TSH=211`, à confirmer).
- **Part de passoires** : à la **commune** seulement (live, `values_agg`), avec « parmi les DPE réalisés depuis 2021 (DPE refaits comptés plusieurs fois ; logements vendus ou loués surreprésentés) ». Une estimation dédoublonnée par logement est possible dans le précalcul, qui télécharge déjà tous les DPE du département pour la valeur verte (`nPassoiresLogements`, champ additif).
  - **Par section cadastrale : à écarter pour l'instant.** Les DPE n'ont pas d'identifiant de parcelle ; il faudrait un point-dans-polygone sur les contours de sections dans le précalcul (faisable mais L, et le risque de réidentification augmente sur les petites sections → seuil n ≥ 20).
- Seuils : masquer tout pourcentage calculé sur moins de 50 logements ; Filosofi vide → « non diffusé (secret statistique) ».
- Fonctions pures : `comMelodiParse(obs)` → `{log, rp, rs, vac, parType:{A,M}, locataires, hlm}`, `comRotation(annees, parc, periode)`.

### Risques
Faibles (agrégats INSEE). Maintenance : le préfixe `2026-` du millésime géographique change chaque année. Il faut le dériver (`TIME_PERIOD` le plus récent, essayer l'année en cours puis la précédente) ; le RP 2024 arrivera mi-2027.

**Effort** : M (3–4 j). **Valeur** : ★★★ (tension locale : vacance, résidences secondaires, rotation ; utile à tous). **Dépendances** : JSON commune (existant) ; l'autocomplétion de commune (en cours ailleurs).

---

## 6. Encadrement des loyers, zone tendue, zonage A/B/C

> **Mise à jour du 01/12/2026 (lot 9)** : la zone tendue est livrée en lecture directe du zonage TLV du ministère, sans précalcul DILA (voir `docs/lots/tension-locative.md`).

> **Mise à jour du 01/12/2026 (lot 7)** : H2 tranchée, le Parlement a définitivement adopté le 19/11/2026 la prolongation de deux ans (jusqu'en novembre 2028), à périmètre constant ; promulgation non confirmée au 01/12/2026. L'encadrement (6b), le zonage A/B/C (6a, sans la zone tendue) et le financement (idée 3) ont été livrés au lot 7, avec les données Loyer Conforme (ODbL).

### Constat juridique (vérifié le 30/11/2026, dépassé : voir la mise à jour ci-dessus)
- L'**expérimentation de l'article 140 de la loi ELAN a pris fin le 23 ou 24 novembre 2026**. Les arrêtés en vigueur listés par le jeu Naistor se terminent tous le 23 ou 24/11/2026 :
  - Paris, Plaine Commune, Est Ensemble, Bordeaux, Grenoble, Lille : 24/11 ;
  - Lyon-Villeurbanne et Montpellier : 23/11 ;
  - Pays basque : sans date de fin dans l'arrêté.
- Le **Sénat a voté le 21/10/2026** une prolongation de 2 ans (proposition de loi sur les rapports locatifs) ; l'Assemblée avait voté une pérennisation. **Adoption définitive et promulgation non trouvées** (H2).
- → Afficher l'encadrement aujourd'hui sans statut juridique précis exposerait à donner une information fausse dans un sens ou dans l'autre.

### Sources (vérifiées)
| Source | Contenu | Accès | Licence / statut |
|---|---|---|---|
| data.gouv « Communes à encadrement des loyers » (Naistor), ressource tabulaire `8249b6fe-db2c-42d2-875a-7efa1e083377` | 68 lignes : `code_insee`, `territoire`, `zone`, `arrete_date`, `en_vigueur_du`, `en_vigueur_au`, `source_url`, `verifie_le` | CORS `*` | Licence Ouverte ; **producteur privé** |
| data.gouv « Loyers de référence… depuis 2019 » (Loyer Conforme) : `loyers-reference.csv` (tabulaire `aa1212cb-…`, **27 944 lignes**), `communes.csv` (`da44ea17-…`, 100 communes), `zonages.geojson` (1,58 Mo, CORS `*`) | `territoire, millesime, date_debut, date_fin, zone, type_logement, nombre_pieces, epoque_construction, meuble, loyer_reference, loyer_reference_majore, loyer_reference_minore, source_url` | CORS `*` | **ODbL** (partage à l'identique, attribution) ; **agrégateur privé**, mis à jour le 30/11/2026 |
| Paris (officiel) : opendata.paris.fr `logement-encadrement-des-loyers` | 17 920 enregistrements (`annee, id_quartier, piece, epoque, meuble_txt, ref, max, min, geo_shape`) | CORS `*` | ODbL |
| **Zonage A/B/C** (ministère) : ressource tabulaire `13f7282b-8a25-43ab-9713-8bb4e476df55` | **34 875 communes**, colonnes `CODGEO`, `LIBGEO`, `DEP`, « **Zonage ABC en vigueur depuis le 26 juin 2026** » | CORS `*` | Licence Ouverte |
| **Zone tendue** (taxe sur les logements vacants, préavis réduit) : DILA, `gitlab.com/pidila/sp-simulateurs-data/-/raw/master/donnees-de-reference/TaxeLogementVacant.json` | Listes `PlusDe50000` et autres, `{codeInsee, Nom, Ok}`, 508 Ko | **Pas de CORS** → précalcul | Licence Ouverte (DILA) |

### Conception
- **Zonage ABC + zone tendue (sans regret)** :
  - badge dans Investir et Commune : « Zone A bis · zone tendue (préavis d'un mois, taxe sur les logements vacants) » ;
  - ABC en direct : la colonne porte la date dans son nom, donc la ressource « la plus récente » est retrouvée via l'API du jeu `656715871172d08f8f680063` et la colonne repérée par motif `/^Zonage ABC/` ;
  - zone tendue : petit job mensuel qui télécharge le JSON DILA et publie `data/zonage/tendue.json` (liste de codes INSEE, < 100 Ko) dans l'archive de release.
- **Encadrement** (à activer quand H2 sera tranchée) :
  - module `js/encadrement.js` : `encStatut(insee, date)` (en vigueur, terminé ou inconnu, depuis le CSV Naistor ou Loyer Conforme) ; `encLoyer({territoire, zone, pieces, epoque, meuble, date})` → `{ref, majore, minore, source_url}` ;
  - zone obtenue par point-dans-polygone sur `zonages.geojson` (chargé à la demande, 1,6 Mo, mis en cache).
  - Interface : Investir et fiche (location) : « Loyer de référence majoré : 24,40 €/m² hors charges → plafond ≈ 1 220 € pour 50 m² (arrêté du …) ». **Comparaison au loyer d'annonce de la Carte des loyers impossible telle quelle** : celle-ci est charges comprises, l'encadrement hors charges (cf. en-tête d'`investir.js`).
  - Si l'arrêté est échu : « Encadrement : dernier arrêté expiré le 24/11/2026 ; prolongation en discussion, vérifiez auprès de l'ADIL ».
- Préférer les sources **officielles** (préfectures, Paris) et n'utiliser Loyer Conforme qu'en repli, avec attribution ODbL. Le jeu Naistor sert de table de statuts avec `verifie_le`.

### Risques
- Juridique : information de droit d'un bail → mentions « indicatif, seul l'arrêté préfectoral fait foi », lien `source_url`.
- Maintenance **élevée** : 9 territoires, arrêtés annuels, formats hétérogènes ; dépendance à deux producteurs privés (pérennité inconnue).

**Effort** : M (zonage S 1–2 j ; encadrement 3–4 j). **Valeur** : zonage ★★ ; encadrement ★★★ dans les 9 territoires si le dispositif est prolongé, ★ sinon. **Dépendances** : 3 (Investir).

---

## 7. Urbanisme et patrimoine (Géoportail de l'urbanisme via API Carto)

### Source (vérifiée)
- **API Carto IGN, module GPU**. CORS : l'origine est renvoyée. Licence Ouverte (contenu GPU).
- `GET https://apicarto.ign.fr/api/gpu/zone-urba?geom={"type":"Point","coordinates":[lon,lat]}`. Exemple (Lyon 3e) : `libelle` « UPr1 », `libelong`, `typezone` « U », `idurba` « 200046977_PLUI_20261103 », `datvalid` 20261103, `nomfic` (règlement PDF), `urlfic` vide.
- `GET …/gpu/assiette-sup-s?geom=…` : **servitudes d'utilité publique**. Exemple : `suptype` « ac1 » (« Périmètre des abords », `nomsuplitt` « Bourse du Travail », `paramcalc` 500 m) + « pm1 » (PPRNi Grand Lyon). **104 Ko** avec les géométries.
- Autres points d'accès : `/gpu/municipality?insee=` (`is_rnu` : la commune est-elle au règlement national d'urbanisme ?), `/gpu/document`, `/gpu/prescription-surf|lin|pct`, `/gpu/info-surf`, `/gpu/assiette-sup-l|p`. Ces derniers sont documentés, mais seuls trois ont été testés.
- Complément BDNB (idée 4) : `perimetre_bat_historique`, `contrainte_urbanisme_ac1`, `distance_monument_historique`, `zone_plu_bati_patrimonial`.

### Conception
- Bloc **« Urbanisme »** dans le sous-onglet Risques (ou nouvel onglet « Urbanisme ») :
  - zone PLU (code + libellé long + date) avec un lien « Voir sur le Géoportail de l'urbanisme » ;
  - servitudes regroupées par type, avec un dictionnaire local `GPU_SUP = {ac1: "Abords de monument historique", ac2: "Site inscrit/classé", ac4: "Site patrimonial remarquable", pm1: "Plan de prévention des risques", i4: "Ligne électrique", …}`.
- **Message clé pour les DPE** : « Bien situé dans les abords d'un monument historique (Bourse du Travail) : les travaux extérieurs (isolation par l'extérieur, menuiseries) nécessitent l'accord de l'Architecte des bâtiments de France. » Il alimente la liste de visite (2) et nuance le coût de rénovation (1).
- Commune au RNU ou document absent : « Aucun document d'urbanisme publié sur le GPU pour cette commune » (≠ « aucune règle »).
- Le poids des réponses (géométries) est sans conséquence : un appel par fiche, à la demande.

### Risques
- GPU incomplet (documents non versés, servitudes partielles selon les gestionnaires) ; aucune valeur d'opposabilité → « seul un certificat d'urbanisme fait foi ».
- Maintenance faible (API stable, déjà utilisée pour le cadastre).

**Effort** : S/M (2 j). **Valeur** : ★★ (pros, maisons, projets de travaux). **Dépendances** : alimente 1 et 2.

---

## 8. Recherche inverse des DPE neufs

### Source (vérifiée)
- ADEME **« DPE Logements neufs (depuis juillet 2021) »**, id `g3cgx7jb3cmys5voxz1mrm22`.
  - **1 479 672 lignes**, mises à jour le **25/11/2026**, Licence Ouverte 2.0, CORS `*`. Numéros de DPE terminés par « N », comme `2681N2973684D`.
- **Les 33 champs de `FIELDS` (`js/core.js`) existent tous** dans le schéma des neufs, avec les mêmes noms que `dpe03existant` (vérifié par script) : `conso_5_usages_par_m2_ep`, `emission_ges_5_usages_par_m2`, `code_postal_ban`, `etiquette_dpe`, `surface_habitable_logement`, `numero_etage_appartement`, `identifiant_ban`, `_geopoint`…
- Champs en plus : `numero_dpe_immeuble_associe`, `numero_rpls_logement` (logement social), `annee_construction`.

### Conception
- Case **« Logement neuf (après 2021) »** ou bascule « Existant / Neuf / Les deux » dans le formulaire de recherche.
  - `search.js` construit déjà les paramètres ; il suffit de paramétrer l'URL du jeu (`ADEME_DATASETS = {existant, neuf}`).
  - En mode « les deux » : deux requêtes en parallèle, fusion, puis score.
- Détection automatique : si l'annonce mentionne « neuf », « VEFA », « livraison », « RE2020 », proposer le jeu neuf (`parse.js`).
- **Points d'attention** :
  - le **recalcul 2026** (coefficient 1,9) a-t-il été appliqué aux DPE neufs ? Non vérifié (H11). Sans confirmation, on désactive le double critère avant/après pour les neufs ;
  - l'historique ou les audits n'ont pas de sens pour un neuf ; l'onglet Travaux est masqué ;
  - lien avec P2.4 (VEFA) : un DPE neuf + une vente VEFA sur la même parcelle donnent un prix du neuf.
- Risques : aucun nouveau (même producteur, même conformité).

**Effort** : S (1–2 j). **Valeur** : ★★ (complète la couverture : les annonces de neuf récent échouent aujourd'hui sans explication). **Dépendances** : aucune.

---

## 9. Cadre de vie : équipements, écoles, transports, bruit

### Sources (vérifiées sauf mention)
| Thème | Source | Accès | Remarques |
|---|---|---|---|
| Écoles | data.education.gouv.fr (ODS) `fr-en-annuaire-education` ; `where=within_distance(position, geom'POINT(lon lat)', 500m)` → 6 établissements à Lyon 3e | **CORS `*`** | Licence Ouverte ; champs `nom_etablissement`, `type_etablissement`, `statut_public_prive`, `appartenance_education_prioritaire`, `latitude`, `longitude`, `etat` |
| Équipements (comptages) | INSEE Melodi `DS_BPE` (BPE 2025, par commune, codes `FACILITY_TYPE` A108…) : 208 observations pour Lyon 3e | CORS ✅ | Comptages, **pas de coordonnées** |
| Équipements (points) | INSEE « Équipements géolocalisés 2025 », fichier détail **CSV 136 Mo** / Parquet 163 Mo (insee.fr/fr/statistiques/8217525), mis à jour chaque mois | Pas de CORS supposé → **précalcul** | Contient nom ou raison sociale et adresse : **ne garder que type + coordonnées** (entrepreneurs individuels = données personnelles) |
| Transports | transport.data.gouv.fr API (`/api/datasets?type=public-transit` : **818 jeux** GTFS/NeTEx hétérogènes, CORS `*`) ; **aucune base nationale consolidée des arrêts trouvée** | Précalcul lourd et hétérogène | Alternative : **Overpass OpenStreetMap** (CORS `*`, testé : 27 quais à 500 m), ODbL, usage modéré requis ; gares : jeu SNCF « Gares de voyageurs » (transport.data.gouv `65d81858179dc96581d981db`) |
| Bruit | Géoplateforme WFS/WMS : **plans d'exposition au bruit des aéroports** `dgac_peb_arrete_wfs` (**224 PEB**, CORS `*`) et `dgac_peb_plan_wmsv` | Direct | **Cartes de bruit stratégiques : un seul département (08) publié sur la Géoplateforme** ; le reste est dispersé (DDT, data.gouv) → pas de couverture nationale |

### Conception (périmètre réduit recommandé)
- Sous-onglet **« Quartier »** de la fiche, chargé à la demande :
  - (a) écoles à moins de 800 m (live, éducation) ;
  - (b) arrêts de transport et gares (Overpass, une requête `around:600`, cache de 7 jours) ;
  - (c) « en zone de bruit d'aéroport (PEB zone C) » si l'adresse est dans un PEB (WFS, filtre `INTERSECTS` à tester) ;
  - (d) comptage d'équipements de la commune (Melodi BPE) en v1 ; la BPE géolocalisée par département (`data/bpe/<dep>.json`, types utiles uniquement : médecin, pharmacie, supermarché, boulangerie, crèche…) en v2 si la demande existe (≈ 1,5 M de points au total, ≈ 30–60 Mo pour tous les départements en JSON compact : acceptable sous la limite de 1 Go de GitHub Pages, à mesurer).
- Ne **jamais** noter le quartier (pas de « score de quartier ») : on liste et on mesure des distances.
- Formulation : « à vol d'oiseau », « selon OpenStreetMap (contributif) ».

### Risques
- Overpass : politique d'usage équitable (instances publiques limitées, de l'ordre de 10 000 requêtes par jour ; H12), donc cache et repli silencieux.
- ODbL : attribution OSM (déjà présente pour le fond de carte).
- Bruit : absence de donnée nationale, d'où un risque de faux « pas de bruit » → « Seuls les plans d'exposition au bruit des aéroports sont vérifiés ».

**Effort** : M (v1 sans BPE géolocalisée : 4–5 j) ; L avec le précalcul BPE. **Valeur** : ★★ (particuliers). **Dépendances** : aucune.

---

## 10. PWA installable

### Faits
- Un service worker ne s'enregistre que sur une origine **http(s)** (ou localhost). En `file://`, `navigator.serviceWorker.register` échoue. Le **mode dégradé** est donc simplement le site actuel : il faut tester `location.protocol` et ne rien enregistrer. Le cache IndexedDB existant (`js/cache.js`) continue de fonctionner. Rappel de la spécification, non testé en navigateur ici (H13).
- GitHub Pages : site de projet sous `/dpe-finder/`, donc portée du service worker `./`. Limites vérifiées : site publié ≤ 1 Go, bande passante « souple » 100 Go/mois, déploiement ≤ 10 min.
- Les scripts CDN (Leaflet, proj4 sur cdnjs) ont `ACAO: *` et peuvent être mis en cache.

### Conception
- `manifest.webmanifest` (nom, icônes 192/512, `display: standalone`, `start_url: "./"`) et `sw.js` à la racine (script classique, aucun build).
- Stratégies :
  - coquille (index.html, css, js) : *cache d'abord, puis mise à jour* ;
  - `data/communes/*.json` : *stale-while-revalidate* ;
  - **API externes : jamais dans le service worker** (le cache IndexedDB à durée de vie de `cache.js` reste la seule couche, pour ne pas servir de vieilles données sans le dire).
- Version de cache : `const SW_VERSION` injectée par `publier-site.yml` (sed du SHA du commit au moment de l'assemblage) ; message « Nouvelle version disponible, recharger ».
- Valeur réelle : consulter en visite les fiches mises en favori et la liste de visite (2) hors ligne. Sans 2, faible.

**Effort** : S (1–2 j). **Valeur** : ★ (★★ combinée à 2). **Risque** : version obsolète bloquée en cache, à couvrir par un test manuel de mise à jour.

---

## 11. Faut-il un serveur ?

### 11.1 Idée par idée, et sujets écartés auparavant

| Sujet | Serveur ? | Pourquoi |
|---|---|---|
| 1 Coûts de rénovation | **Superflu** | Précalcul de 9–15 min dans les Actions, < 300 Ko de JSON |
| 2 Liste de visite | Superflu | Calcul local + `localStorage` |
| 3 Investir | Superflu | Calcul local |
| 4 Immeuble (BDNB) | Superflu (**sauf** si le quota de 10 000/mois est global, H3) | Appel direct CORS ; un proxy **centraliserait** le quota sur une seule IP : pire, pas mieux |
| 5 Commune | Superflu | Melodi en CORS + JSON existant |
| 6 Encadrement / zonage | Superflu | Tabulaire data.gouv en CORS ; zone tendue = petit précalcul |
| 7 GPU | Superflu | CORS |
| 8 DPE neufs | Superflu | CORS |
| 9 Cadre de vie | Superflu | CORS ou précalcul ; Overpass en direct |
| 10 PWA | Superflu | Statique par nature |
| **Alertes e-mail de nouveaux DPE dans une zone** | **Indispensable** (si l'on veut l'e-mail) | Il faut stocker des adresses e-mail et des zones (impossible dans un dépôt public), un traitement quotidien et l'envoi d'e-mails. Les DPE arrivent chaque jour (`date_reception_dpe`) : valeur réelle pour la prospection des pros |
| Alertes de **nouvelles ventes DVF** | **Superflu** | DVF est publié 2 fois par an : le badge « nouveautés depuis la dernière visite » suffit. Un e-mail semestriel n'apporte rien |
| Notifications push (web push) | Indispensable pour un vrai push (clés VAPID, stockage des abonnements) | Alternative sans serveur partielle : *Periodic Background Sync* (Chromium, PWA installée, fréquence décidée par le navigateur ; H14) → peu fiable, réservé à une option |
| Sources sans CORS | Superflu | Seules geo-dvf (vérifié : pas d'ACAO, redirection 302 vers OVH S3 sans ACAO), le JSON zone tendue et les fichiers insee.fr ; tous couverts par précalcul |
| Agrégats trop lourds | Superflu | Le précalcul actuel tient en 6 jobs ≤ 350 min ; dépôt **public**, donc runners standard gratuits (doc GitHub). Les ajouts proposés pèsent quelques minutes |
| Synchronisation des favoris entre appareils, comptes | **Utile mais non justifié** | Export/import local en cours de développement ; des comptes impliquent RGPD, sécurité, support. Alternative : fichier exporté dans le cloud de l'utilisateur |
| Partage d'un dossier bien avec un client | Superflu | État dans l'URL (routeur existant) + PDF imprimé ; un état volumineux peut être compressé dans le fragment `#` (jamais envoyé au serveur) |
| API pour les pros | Superflu | Les JSON `data/communes/…` sont déjà une API statique documentée (FORMAT.md) ; les pros peuvent appeler ADEME et DVF directement |
| Cache / proxy ADEME (lenteur, quotas) | Superflu | Aucun en-tête de limitation de débit chez ADEME (`Cache-Control: max-age=300`, cache CDN `X-Cache-Status`) ; le cache IndexedDB couvre la répétition. Un proxy ajoute un point de défaillance |
| PDF côté serveur | Superflu | `@media print` + « Enregistrer en PDF » du navigateur |
| Statistiques d'audience | Hors périmètre | Possible sans cookie, mais pas une raison de bâtir un backend |

### 11.2 Seuil de décision
**Raisons qui justifieraient un serveur** (valeur forte **et** impossible autrement) :
1. **Alertes e-mail** de nouveaux DPE (et seulement DPE) sur une zone sauvegardée, demandées par des professionnels.
2. Une source indispensable qui deviendrait **sans CORS et non précalculable** (données personnalisées par requête). Aucune aujourd'hui.
3. Un quota d'API **par clé** qu'on ne peut pas exposer côté client et qui bloquerait une fonction majeure. Aujourd'hui seule la BDNB pourrait l'être (H3), et sa fonction est secondaire.

**Ce qui n'en est pas** : PDF, partage, API pro, proxy de confort, agrégats (précalcul), synchronisation « pour le confort », alertes DVF.

### 11.3 Si l'on construit le service d'alertes : architecture minimale (optionnelle, à côté du statique)
- **Cloudflare Workers + D1 + Cron Trigger quotidien**. Tarifs vérifiés le 30/11/2026 :
  - offre gratuite : 100 000 requêtes/jour, 10 ms de CPU par invocation ; D1 gratuit : 5 M lignes lues/jour, 100 000 écrites/jour, 5 Go ;
  - offre payante **5 $/mois** (10 M requêtes, 30 M ms de CPU inclus ; Cron jusqu'à 15 min de CPU pour les intervalles ≥ 1 h). Le traitement quotidien qui interroge l'ADEME par zone tient vraisemblablement dans l'offre payante minimale, peut-être pas dans 10 ms de CPU gratuits.
  - **Juridiction UE de D1** : non vérifiée (H15).
- E-mails transactionnels : **Brevo** (société française). Offre gratuite **300 e-mails/jour** (centre d'aide Brevo) ; Starter à partir d'environ 7 €/mois pour 5 000 e-mails (prix tiers, à confirmer). Il faut un **nom de domaine** (≈ 10 €/an) avec SPF/DKIM/DMARC.
- Alternatives :
  - Supabase (gratuit : 500 Mo, **pause après 1 semaine d'inactivité**, gênant pour un service d'alertes ; Pro 25 $/mois) ;
  - petit VPS UE (Hetzner Cloud dès **5,49 € HT/mois**, Allemagne ou Finlande ; plus d'exploitation : mises à jour, sauvegardes) ;
  - Scaleway (tarifs non lus : 403).
- **Coût réaliste** : 0 à 5 $/mois + domaine ≈ **1 € à 6 €/mois** jusqu'à quelques centaines d'abonnés.
- **Fonctionnement** :
  1. formulaire (page statique) → `POST /abonnement` (Worker) avec Turnstile anti-robot ;
  2. **double opt-in** par e-mail ;
  3. D1 : `abonnes(id, email, zone{cp|insee, type, etiquettes}, cree_le, confirme_le, dernier_envoi, jeton_desinscription)` ;
  4. Cron quotidien : pour chaque zone **distincte**, une requête ADEME `date_reception_dpe_gte=<veille>` ;
  5. e-mail récapitulatif : nombre de DPE, étiquettes, **lien vers la recherche dans le site** (pas de liste d'adresses dans l'e-mail : moindre exposition) ; désinscription en un clic.
- **Exploitation** : rebonds et désinscriptions (webhook Brevo), supervision du Cron (journal + e-mail d'erreur à l'administrateur), sauvegarde D1 (export hebdomadaire), revue de sécurité (CORS restreint à l'origine Pages, limitation de débit par IP, aucune donnée en clair dans les URL).
- **RGPD** :
  - données personnelles = e-mail (+ zone d'intérêt, + IP technique dans les journaux) ; base légale **consentement** (double opt-in), retrait à tout moment ;
  - **conservation** : supprimer les inscriptions non confirmées sous 7 jours et les abonnés sans ouverture ni clic depuis 12 mois (après relance) ; journaux ≤ 30 jours ;
  - sous-traitants (Cloudflare, Brevo) : DPA, hébergement UE à privilégier ; mention d'information et registre de traitement ;
  - aucune donnée transmise à des tiers.
- **Conformité DVF** : le service ne traite **que des DPE ADEME** ; aucune donnée DVF ; aucune page publique ni flux indexable par adresse ; e-mails strictement individuels.
- **Statique et `file://`** : inchangés. La fonction d'alerte est un lien facultatif (« Recevoir les nouveaux DPE de cette zone par e-mail ») masqué en `file://` et si le service ne répond pas. Le site reste le socle complet.

### 11.4 Recommandation
- **Rester 100 % statique** pour tout ce qui est analysé ici.
- **Déclencheur concret** pour ouvrir le service d'alertes (statique + service optionnel ciblé, jamais une bascule) : par exemple **au moins 20 demandes explicites** (issues GitHub, retours) **ou** un usage régulier de « Prospection » avec recherches sauvegardées (si l'on mesure un jour), **et** une personne qui accepte d'en assurer l'exploitation et la conformité RGPD. En attendant : badge « nouveautés » existant + éventuel *Periodic Background Sync* expérimental dans la PWA.
- Autre déclencheur : la BDNB passe à une clé obligatoire avec un quota par clé. Même alors, préférer d'abord un repli (champs équivalents du DPE et du RNIC) à un proxy.

---

## 12. Classement valeur / effort

| Rang | Idée | Valeur | Effort | Argument |
|---|---|---|---|---|
| 1 | 8 DPE neufs | ★★ | S | Quasi gratuit (mêmes champs, même code), comble un trou visible de la recherche |
| 2 | 5 Profil commune + rotation | ★★★ | M | Données officielles en CORS, aucun précalcul, corrige une limite affichée |
| 3 | 6a Zonage ABC + zone tendue | ★★ | S | Sans risque, utile à Investir, maintenance faible |
| 4 | 7 Urbanisme GPU | ★★ | S/M | Signal fort pour les travaux (abords de monuments) ; alimente 1 et 2 |
| 5 | 1 Coûts de rénovation | ★★★ | M/L | Le plus différenciant, mais il faut un pipeline, des seuils et une formulation très prudente |
| 6 | 4 Immeuble (BDNB + obligations copro) | ★★ | M | Obligations copro très demandées ; quota BDNB à surveiller |
| 7 | 3 Investir (financement, fiscalité) | ★★★ (cible pros) | M | Attendu par les investisseurs ; maintenance fiscale annuelle |
| 8 | 2 Liste de visite | ★★ | S/M | Excellent rapport si 4 et 7 sont faits avant |
| 9 | 9 Cadre de vie (v1 réduite) | ★★ | M | Sources hétérogènes, bruit non national |
| 10 | 6b Encadrement des loyers | ★★★ / ★ | M | ✅ Livré au lot 7 (H2 tranchée : prolongation adoptée le 19/11/2026) |
| 11 | 10 PWA | ★ | S | Intéressante seulement avec 2 |

## 13. Découpage en lots

> Mise à jour du 01/12/2026 : les lots 7 à 10 ci-dessous (numérotation d'origine) correspondent aux lots 10 à 13 de ROADMAP.md. Les lots livrés sont le 7 (Investir : encadrement, financement et fiscalité, zonage A/B/C), le 8 (extension navigateur) et le 9 (retour utilisateur investisseur : comparateur de communes, tension locative et rotation, extension 0.9.0).

| Lot | Contenu | Durée | Résultat visible |
|---|---|---|---|
| **Lot 7 (prévu) — Données directes, risque faible** | 8 (DPE neufs) · 5 (profil commune, rotation, part de passoires à la commune) · 6a (ABC + zone tendue, petit job) · 7 (GPU) · correction ROADMAP P3.1 et du texte `commune.js` | ≈ 8–10 j | Recherche plus complète, commune « tension », urbanisme |
| **Lot 8 — Aider à décider** | 1 (coûts de rénovation, pipeline + repère « rénover ou vendre » + Mes Aides Réno) · 4 (BDNB + obligations copro) · 3 (financement, fiscalité) | ≈ 12–16 j | Coût de sortie de passoire chiffré, copropriété, cash-flow |
| **Lot 9 — Visite et terrain** | 2 (liste de visite) · 9 v1 (écoles, transports OSM, PEB) · 10 (PWA) | ≈ 8–10 j | Préparer et faire une visite, hors ligne |
| **Lot 10 — Conditionnel** | 9 v2 (BPE géolocalisée) · service d'alertes (si le déclencheur du § 11.4 est atteint) | — | — |

Chaque lot passe par une revue de code indépendante (revue adversariale pour le pipeline de l'idée 1 : données, invariants, valeurs aberrantes, durée).

**Fichiers les plus touchés** : `investir.js` (3), `commune.js` (5), `immeuble.js` (4), `travaux.js` et `passoires.js` (1), `search.js` et `core.js` (8), FORMAT.md (champs additifs seulement).

## 14. Hypothèses non vérifiées (à lever avant ou pendant le développement)

- **H1** — Règles du contenu des scénarios d'audit réglementaire (cible de la première étape, finale B ou C par dérogation) : à relire dans l'arrêté du 4 mai 2022 modifié et dans la documentation ADEME du jeu.
- ~~**H2**~~ — **Tranchée (01/12/2026)** : le Parlement a définitivement adopté le 19/11/2026 la prolongation de deux ans de l'expérimentation (jusqu'en novembre 2028), à périmètre constant (Assemblée nationale, texte voté conforme au Sénat ; [LCP](https://lcp.fr/actualites/encadrement-des-loyers-l-assemblee-prolonge-l-experimentation-du-dispositif-au-terme-d)). Promulgation au Journal officiel non confirmée au 01/12/2026. Les arrêtés de Bordeaux, Grenoble et du Pays basque se sont terminés le 24/11/2026 sans successeur publié par la source : l'application l'affiche (« dernier arrêté échu, nouvel arrêté non publié par la source »). Statut daté dans `ENC_STATUT` (`js/encadrement.js`). Encadrement livré au lot 7.
- **H3** — BDNB :
  - portée du quota anonyme de 10 000 appels par mois (par IP ou global) et existence d'une clé gratuite ;
  - licence exacte de la BDNB « open » ;
  - le champ `l_denomination_proprietaire` mêle syndics et personnes morales : faut-il seulement l'exclure (oui, recommandé).
- **H4** — Seuils 50 / 51 lots et nature des lots comptés pour le PPPT et le DPE collectif (art. 14-2 de la loi du 10 juillet 1965, loi Climat et Résilience) ; dispense des immeubles de moins de 15 ans.
- ~~**H5**~~ — **Tranchée (01/12/2026)** : les deux montants sont justes, pour deux années différentes. Service-public ([F32744](https://www.service-public.gouv.fr/particuliers/vosdroits/F32744), vérifié le 15/04/2026) : location meublée de longue durée, abattement de 50 %, plafond de **77 700 € pour les revenus 2025** et de **83 600 € pour les revenus 2026** (déclarés en 2027). Micro-foncier 15 000 € / 30 %, déficit foncier 10 700 €, plafond majoré de 21 400 € pour les travaux faisant passer un logement de E, F ou G à A–D jusqu'au 31/12/2027 ([F1991](https://www.service-public.gouv.fr/particuliers/vosdroits/F1991)). Prélèvements sociaux : **17,2 %** sur les revenus fonciers, **18,6 %** sur la location meublée (CSG portée à 10,6 % par la LFSS 2026 ; [impots.gouv.fr](https://www.impots.gouv.fr/particulier/questions/je-donne-un-bien-en-location-dois-je-payer-des-prelevements-sociaux)). Effets du PLF 2027 : non connus à ce jour ; la table `INV_FISCAL` est datée et un test rappelle de la revoir 18 mois après le millésime.
- **H6** — Accès aux observations Webstat (Banque de France) : série trouvée, mais `records` est vide. Le format de requête n'a pas été trouvé.
- **H7** — Normes HCSF (35 % de taux d'effort, 25 ans) toujours en vigueur sans modification.
- **H8** — Seuils des diagnostics de vente (amiante avant juillet 1997, plomb avant 1949, électricité et gaz de plus de 15 ans) : à reconfirmer sur service-public.
- **H9** — Libellés exacts des codes Melodi `TSH` (211, 212_222, 221, 300) et `DW_SEC_DW_OCC` : à lire dans les listes de codes Melodi.
- **H10** — Limite de débit anonyme de l'API Melodi (non exposée dans les en-têtes).
- **H11** — Les DPE neufs ont-ils été recalculés en 2026 (coefficient électricité 1,9) comme les existants ?
- **H12** — Politique d'usage d'Overpass (volumes admis) ; existence éventuelle d'une base nationale consolidée des arrêts (non trouvée via l'API transport.data.gouv).
- **H13** — Comportement réel de `serviceWorker.register` en `file://` dans Chrome, Firefox et Safari (spécification : schémas http/https seulement).
- **H14** — Disponibilité de *Periodic Background Sync* (Chromium seulement, PWA installée).
- **H15** — Cloudflare D1 en juridiction UE ; DPA Cloudflare et Brevo ; tarif Brevo exact en euros.
- **H16** — Mes Aides Réno : préremplissage par URL ou iframe paramétrable ; l'avertissement « simulations plus à jour » vu le 30/11/2026 est-il durable ?
- **H17** — Stockage des artefacts Actions (500 Mo sur l'offre Free) : s'applique-t-il aux dépôts publics ? Les parties `partie-*.tar.gz` existantes et un éventuel CSV d'audits de 520 Mo ne doivent pas transiter par les artefacts.

### Sources web consultées (hors API testées)
- ANIL — Diagnostics de l'immeuble (DPE collectif, DTG, PPPT) : https://anil.org/parole-expert-logement/diagnostics-immeuble-dpe-collectif-dtg-pppt-obligatoires
- Encadrement des loyers, prolongation : https://www.banquedesterritoires.fr/lencadrement-des-loyers-pourrait-etre-prolonge-pendant-deux-ans · https://edito.seloger.com/actualites/france/encadrement-loyers-senat-veut-prolonger-dispositif-jusqu-2028-article · https://www.actu-juridique.fr/fiscalite/pas-de-clap-de-fin-pour-lencadrement-des-loyers/
- Fiscalité meublé : https://www.service-public.gouv.fr/particuliers/vosdroits/F32744?lang=fr · https://www.impots.gouv.fr/sites/default/files/media/1_metier/5_international/actualite/faq-lmnp-03_2026.pdf
- BPE géolocalisée 2025 : https://www.insee.fr/fr/statistiques/8217525
- Tarifs : https://developers.cloudflare.com/workers/platform/pricing/ · https://supabase.com/pricing · https://www.hetzner.com/cloud/ · https://help.brevo.com/hc/en-us/articles/208589409
- GitHub : https://docs.github.com/en/pages/getting-started-with-github-pages/github-pages-limits · https://docs.github.com/en/actions/reference/limits · https://docs.github.com/en/billing/concepts/product-billing/github-actions
- Mes Aides Réno (intégration) : https://mesaides.france-renov.gouv.fr/integration
