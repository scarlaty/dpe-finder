# Moteur de prix : ajustement DPE à typologie comparable, comparables atypiques, indices, quartier IRIS du bien

Branche `fix/moteur-prix`. Recommandations du 01/12/2026 (docs/recommandations-2026-12-01.md) : **I5**, **A3**, **A12** et l'idée
« quartier IRIS du bien dans la fiche et Estimer ». Code critique (moteur de prix) : revue adversariale indépendante.

## I5 — ajustement selon l'étiquette DPE à typologie comparable

### Constat

`estAjustementDpe` (js/estimer.js) appliquait le rapport des **médianes brutes** groupe / ensemble (A–C, D–E, F–G), mesuré sur le
rayon ou sur toute la commune. Les groupes n'ont pas la même composition : à Lille, les F–G sont surtout de petits logements de
quartiers centraux chers ; les A–C, des immeubles récents d'autres quartiers. Résultat sur les données réelles : à Lille
(appartements), médianes A–C / D–E / F–G = 3 523 / 3 509 / 3 370 €/m², donc **aucune** décote ni prime retenue, alors qu'à surface
et quartier égaux l'écart est de +10,6 % (A–C) et −5,2 % (F–G), significatifs.

### Décision

Modèle hédonique simple, estimé sur les mêmes ventes rattachées à un DPE que les médianes (`vvModele`, js/valeurverte.js) :

    ln(prix au m² actualisé) = α_zone + β ln(surface) + γ_AC [A–C] + γ_FG [F–G]      (D–E = référence)

- **zone** = quartier IRIS de la vente dans les agrégats de la commune (effet fixe, centrage intra-IRIS ; IRIS d'une seule vente
  ignorés) ; une seule zone dans le rayon autour du bien (déjà local). Commune non découpée : une seule zone.
- **Robustesse** : 1re estimation, exclusion des résidus > 3,5 écarts robustes (1,4826 × MAD), 2e estimation (si elle échoue, la
  1re est conservée). Ventes hors contours IRIS exclues du modèle communal. Un groupe présent mais non identifié à zone égale
  compte pour γ = 0 dans la composition moyenne (n'empêche plus l'ajustement des autres groupes).
- **Erreurs types** robustes regroupées par adresse (`addrKey`) : les logements d'un même immeuble partagent bâti, état et souvent
  étiquette ; correction G / (G − 1) × (n − 1) / (n − k).
- **Ratio appliqué** = exp(γ_g − p_AC γ_AC − p_FG γ_FG) (écart à la composition moyenne, car l'estimation de base mélange les
  étiquettes) ; erreur type √(c′Vc) ; fourchette élargie en quadrature (inchangé).
- **Garde-fous** : ≥ 20 ventes *informatives* dans le groupe du bien et dans D–E (ventes d'une zone contenant aussi d'autres
  groupes : seules elles identifient l'écart) **et ≥ 10 adresses distinctes** dans chacun (ajout après revue : 21 ventes dans
  3 immeubles donnaient 24 % de faux positifs à 1,96 avec des erreurs types regroupées), signe (pas de décote si
  γ_FG ≥ 0, pas de prime si γ_AC ≤ 0), significativité 95 % (|γ| ≥ 1,96 erreur type ; D–E contre la composition moyenne), prix
  actualisés. Choix rayon / commune inchangé (`estChoisirAjustement` : rayon s'il est probant).
- **Commune** : nouveau champ `valeurVerte.<type>.modele`, **format v4** (`FORMAT_VERSION` = 4 : le contrôle mensuel reconstruit tout).
  Un fichier v3 (publié aujourd'hui) n'a pas de modèle : **pas d'ajustement depuis la commune** (« données à régénérer »), seulement
  depuis le rayon s'il est probant, jusqu'à la prochaine reconstruction. L'extension (`mkExtrait`) transmet le modèle ; même règle.
- **Pas d'ajustement par IRIS seul** : trop peu de ventes rattachées par IRIS (Lille : 2 627 ventes pour 89 IRIS) ; l'IRIS sert
  d'effet fixe dans le modèle communal.
- **Réserve affichée partout** : « Corrélation observée, pas un effet causal » (`EST_RESERVE_CAUSALE`) dans le bloc d'ajustement
  (fiche, Estimer), la méthode d'Estimer, la valeur verte du rayon, la vue Commune et les mentions de l'extension quand un ajustement
  est appliqué. L'écart brut des médianes reste affiché « pour information ». Les vues Commune et « Effet de l'étiquette » (rayon)
  affichent l'écart vs D–E **et** l'écart vs l'ensemble effectivement appliqué (Lille F–G : −5,2 % vs D–E, soit −7 % vs l'ensemble) ;
  le bloc du rayon utilise les mêmes ventes que l'ajustement (sans déduction des dépendances).
- **Limite rappelée** (commentaire et méthode d'Estimer) : les parts p sont celles des ventes de la source, pas celles des comparables.

### Effet sur des cas réels (avant / après)

Données : DVF geo-dvf 2021–2025 par commune, DPE ADEME (dpe03existant) de la commune ou du rayon, indice INSEE de la zone, contours
IRIS IGN ; mêmes fonctions que la construction des agrégats et que le site (script d'essai hors dépôt). « Avant » = ancien
`estAjustementDpe` (médianes) ; « Après » = modèle. Valeurs en % appliqués à l'estimation ; « — » = pas d'ajustement.

Lecture :
- **Lille, appartements** : avant, aucun ajustement F ni B (médianes brutes égales) ; après, F −7,0 %, B +8,4 %, D −2,0 %. Le
  biais de composition masquait la décote.
- **Lille, maisons** : peu de changement (F −19,9 % → −18,3 %, B +12,5 % → +13,8 %) : composition plus homogène.
- **Lyon 3e, appartements** : F −12,7 % → −10,6 %, B +5,8 % → +7,1 %, D −3,8 % → −3,6 % : une partie de la décote brute venait de
  la surface et du quartier.
- **Rayons de 300 / 500 m** : presque toujours « échantillon insuffisant » pour F–G (moins de 20 ventes F–G rattachées) ; la commune
  prend le relais. Lille centre 500 m : B +7,5 % → +10,8 % ; Lyon Part-Dieu 500 m : B — → +3,3 % ; Lyon Monplaisir 500 m : D 0 → −2,2 %.

<details><summary>Tableaux détaillés (script d'évaluation)</summary>


##### Lille (59350) — agrégats de la commune

Appartements : 4122 ventes rattachées (publié : 4120) ; modèle n = 2627 (A–C 596, D–E 1879, F–G 152), 89 IRIS, 43 exclues, 1432 adresses, élasticité surface -0.134144
Médianes brutes A–C / D–E / F–G / tous : 3523 / 3509 / 3370 / 3508 €/m² ; γ_AC = +10.6 % (se 1.1), γ_FG = -5.2 % (se 1.8)

| Étiquette | Avant (médianes brutes) | Après (modèle) | Log-écart du modèle (z) | Motif (après) |
|---|---|---|---|---|
| B | — | +8.4 | +8.4 (z 9.2) |  |
| D | 0 (réf.) | -2.0 | -2.0 (z 7.1) |  |
| F | — | -7.0 | -7.0 (z 2.9) |  |
Maisons : 729 ventes rattachées (publié : 727) ; modèle n = 698 (A–C 131, D–E 458, F–G 109), 72 IRIS, 14 exclues, 667 adresses, élasticité surface -0.0327112
Médianes brutes A–C / D–E / F–G / tous : 3027 / 2692 / 2156 / 2690 €/m² ; γ_AC = +12.5 % (se 2.4), γ_FG = -19.3 % (se 2.9)

| Étiquette | Avant (médianes brutes) | Après (modèle) | Log-écart du modèle (z) | Motif (après) |
|---|---|---|---|---|
| B | +12.5 | +13.8 | +13.8 (z 4.8) |  |
| D | 0 (réf.) | 0 (réf.) | +0.0 (z 1.6) | Étiquette D (groupe D–E) : à surface et quartier IRIS comparables, prix au m² proche de l' |
| F | -19.9 | -18.3 | -18.3 (z 7.5) |  |

##### Lille Vieux-Lille / centre, rayon 300 m (appartements) : 263 ventes, 79 rattachées ; modèle n = 42 (A–C 2, D–E 36, F–G 4, 0 exclues) ; médianes A–C/D–E/F–G –/4536/– ; γ_AC +18.1 %, γ_FG +0.5 %

| Étiquette | Avant (médianes brutes) | Après (modèle) | Log-écart du modèle (z) | Motif (après) |
|---|---|---|---|---|
| B | — | — | – (z –) | Échantillon insuffisant (2 ventes A–C et 36 ventes D–E rattachées à un DPE, il en faut 20  |
| D | 0 (réf.) | 0 (réf.) | +0.0 (z 0.9) | Étiquette D (groupe D–E) : à surface comparable, prix au m² proche de l'ensemble des vente |
| F | — | — | – (z –) | Échantillon insuffisant (4 ventes F–G et 36 ventes D–E rattachées à un DPE, il en faut 20  |

##### Lille Vieux-Lille / centre, rayon 500 m (appartements) : 1163 ventes, 276 rattachées ; modèle n = 164 (A–C 20, D–E 128, F–G 16, 1 exclues) ; médianes A–C/D–E/F–G 4841/4451/3775 ; γ_AC +11.6 %, γ_FG -6.5 %

| Étiquette | Avant (médianes brutes) | Après (modèle) | Log-écart du modèle (z) | Motif (après) |
|---|---|---|---|---|
| B | +7.5 | +10.8 | +10.8 (z 2.5) |  |
| D | 0 (réf.) | 0 (réf.) | +0.0 (z 0.8) | Étiquette D (groupe D–E) : à surface comparable, prix au m² proche de l'ensemble des vente |
| F | — | — | – (z –) | Échantillon insuffisant (16 ventes F–G et 128 ventes D–E rattachées à un DPE, il en faut 2 |

##### Lille Wazemmes, rayon 300 m (appartements) : 431 ventes, 104 rattachées ; modèle n = 56 (A–C 11, D–E 41, F–G 4, 0 exclues) ; médianes A–C/D–E/F–G 3957/3842/– ; γ_AC +13.7 %, γ_FG -1.4 %

| Étiquette | Avant (médianes brutes) | Après (modèle) | Log-écart du modèle (z) | Motif (après) |
|---|---|---|---|---|
| B | — | — | – (z –) | Échantillon insuffisant (11 ventes A–C et 41 ventes D–E rattachées à un DPE, il en faut 20 |
| D | 0 (réf.) | 0 (réf.) | +0.0 (z 1.5) | Étiquette D (groupe D–E) : à surface comparable, prix au m² proche de l'ensemble des vente |
| F | — | — | – (z –) | Échantillon insuffisant (4 ventes F–G et 41 ventes D–E rattachées à un DPE, il en faut 20  |

##### Lille Wazemmes, rayon 500 m (appartements) : 1429 ventes, 423 rattachées ; modèle n = 241 (A–C 38, D–E 192, F–G 11, 3 exclues) ; médianes A–C/D–E/F–G 3663/3811/4032 ; γ_AC +1.2 %, γ_FG +0.9 %

| Étiquette | Avant (médianes brutes) | Après (modèle) | Log-écart du modèle (z) | Motif (après) |
|---|---|---|---|---|
| B | — | — | +1.2 (z 0.3) | Écart de +1,2 % entre A–C et D–E à surface comparable, non significatif (ventes trop dispe |
| D | 0 (réf.) | 0 (réf.) | +0.0 (z 0.4) | Étiquette D (groupe D–E) : à surface comparable, prix au m² proche de l'ensemble des vente |
| F | — | — | – (z –) | Échantillon insuffisant (11 ventes F–G et 192 ventes D–E rattachées à un DPE, il en faut 2 |

##### Lille Fives, rayon 300 m (appartements) : 83 ventes, 24 rattachées ; modèle n = 23 (A–C 6, D–E 17, F–G 0, 0 exclues) ; médianes A–C/D–E/F–G 3066/2248/– ; γ_AC +33.4 %, γ_FG – %

| Étiquette | Avant (médianes brutes) | Après (modèle) | Log-écart du modèle (z) | Motif (après) |
|---|---|---|---|---|
| B | — | — | – (z –) | Échantillon insuffisant (6 ventes A–C et 17 ventes D–E rattachées à un DPE, il en faut 20  |
| D | — | — | – (z –) | Échantillon insuffisant (17 ventes D–E rattachées à un DPE, il en faut 20) : pas d'ajustem |
| F | — | — | – (z –) | Échantillon insuffisant (0 vente F–G et 17 ventes D–E rattachées à un DPE, il en faut 20 p |

##### Lille Fives, rayon 500 m (appartements) : 198 ventes, 49 rattachées ; modèle n = 39 (A–C 8, D–E 28, F–G 3, 0 exclues) ; médianes A–C/D–E/F–G 3066/2192/– ; γ_AC +32.2 %, γ_FG +0.4 %

| Étiquette | Avant (médianes brutes) | Après (modèle) | Log-écart du modèle (z) | Motif (après) |
|---|---|---|---|---|
| B | — | — | – (z –) | Échantillon insuffisant (8 ventes A–C et 28 ventes D–E rattachées à un DPE, il en faut 20  |
| D | -5.7 | -5.6 | -5.6 (z 3.2) |  |
| F | — | — | – (z –) | Échantillon insuffisant (3 ventes F–G et 28 ventes D–E rattachées à un DPE, il en faut 20  |

##### Lyon 3e (69383) — agrégats de la commune

Appartements : 3123 ventes rattachées (publié : 3120) ; modèle n = 2444 (A–C 920, D–E 1418, F–G 106), 30 IRIS, 63 exclues, 1237 adresses, élasticité surface -0.04653
Médianes brutes A–C / D–E / F–G / tous : 4539 / 4129 / 3747 / 4290 €/m² ; γ_AC = +11.1 % (se 0.9), γ_FG = -7.3 % (se 2.0)

| Étiquette | Avant (médianes brutes) | Après (modèle) | Log-écart du modèle (z) | Motif (après) |
|---|---|---|---|---|
| B | +5.8 | +7.1 | +7.1 (z 11.9) |  |
| D | -3.8 | -3.6 | -3.6 (z 10.2) |  |
| F | -12.7 | -10.6 | -10.6 (z 3.9) |  |
Maisons : 47 ventes rattachées (publié : 47) ; modèle n = 41 (A–C 14, D–E 20, F–G 7), 6 IRIS, 1 exclues, 39 adresses, élasticité surface -0.188724
Médianes brutes A–C / D–E / F–G / tous : 5726 / 5910 / 6163 / 5900 €/m² ; γ_AC = -5.5 % (se 5.5), γ_FG = +7.9 % (se 7.0)

| Étiquette | Avant (médianes brutes) | Après (modèle) | Log-écart du modèle (z) | Motif (après) |
|---|---|---|---|---|
| B | — | — | – (z –) | Échantillon insuffisant (14 ventes A–C et 20 ventes D–E rattachées à un DPE, il en faut 20 |
| D | 0 (réf.) | 0 (réf.) | +0.0 (z 0.3) | Étiquette D (groupe D–E) : à surface et quartier IRIS comparables, prix au m² proche de l' |
| F | — | — | – (z –) | Échantillon insuffisant (7 ventes F–G et 20 ventes D–E rattachées à un DPE, il en faut 20  |

##### Lyon 3e Part-Dieu, rayon 300 m (appartements) : 255 ventes, 105 rattachées ; modèle n = 80 (A–C 21, D–E 54, F–G 5, 4 exclues) ; médianes A–C/D–E/F–G 4576/4377/4450 ; γ_AC +4.2 %, γ_FG -4.3 %

| Étiquette | Avant (médianes brutes) | Après (modèle) | Log-écart du modèle (z) | Motif (après) |
|---|---|---|---|---|
| B | — | — | +4.2 (z 0.6) | Écart de +4,2 % entre A–C et D–E à surface comparable, non significatif (ventes trop dispe |
| D | 0 (réf.) | 0 (réf.) | +0.0 (z 0.4) | Étiquette D (groupe D–E) : à surface comparable, prix au m² proche de l'ensemble des vente |
| F | — | — | – (z –) | Échantillon insuffisant (5 ventes F–G et 54 ventes D–E rattachées à un DPE, il en faut 20  |

##### Lyon 3e Part-Dieu, rayon 500 m (appartements) : 927 ventes, 424 rattachées ; modèle n = 321 (A–C 81, D–E 222, F–G 18, 10 exclues) ; médianes A–C/D–E/F–G 4468/4366/4502 ; γ_AC +4.2 %, γ_FG -2.2 %

| Étiquette | Avant (médianes brutes) | Après (modèle) | Log-écart du modèle (z) | Motif (après) |
|---|---|---|---|---|
| B | — | — | +4.2 (z 1.6) | Écart de +4,2 % entre A–C et D–E à surface comparable, non significatif (ventes trop dispe |
| D | 0 (réf.) | 0 (réf.) | +0.0 (z 1.3) | Étiquette D (groupe D–E) : à surface comparable, prix au m² proche de l'ensemble des vente |
| F | — | — | – (z –) | Échantillon insuffisant (18 ventes F–G et 222 ventes D–E rattachées à un DPE, il en faut 2 |

##### Lyon 3e Monplaisir, rayon 300 m (appartements) : 105 ventes, 53 rattachées ; modèle n = 47 (A–C 10, D–E 35, F–G 2, 2 exclues) ; médianes A–C/D–E/F–G 5001/4651/– ; γ_AC +6.8 %, γ_FG -28.1 %

| Étiquette | Avant (médianes brutes) | Après (modèle) | Log-écart du modèle (z) | Motif (après) |
|---|---|---|---|---|
| B | — | — | – (z –) | Échantillon insuffisant (10 ventes A–C et 35 ventes D–E rattachées à un DPE, il en faut 20 |
| D | 0 (réf.) | 0 (réf.) | +0.0 (z 0.0) | Étiquette D (groupe D–E) : à surface comparable, prix au m² proche de l'ensemble des vente |
| F | — | — | – (z –) | Échantillon insuffisant (2 ventes F–G et 35 ventes D–E rattachées à un DPE, il en faut 20  |

##### Lyon 3e Monplaisir, rayon 500 m (appartements) : 416 ventes, 188 rattachées ; modèle n = 155 (A–C 51, D–E 99, F–G 5, 13 exclues) ; médianes A–C/D–E/F–G 4670/4339/3344 ; γ_AC +9.6 %, γ_FG -22.1 %

| Étiquette | Avant (médianes brutes) | Après (modèle) | Log-écart du modèle (z) | Motif (après) |
|---|---|---|---|---|
| B | +7.2 | +7.2 | +7.2 (z 3.1) |  |
| D | 0 (réf.) | -2.2 | -2.2 (z 2.1) |  |
| F | — | — | – (z –) | Échantillon insuffisant (5 ventes F–G et 99 ventes D–E rattachées à un DPE, il en faut 20  |

</details>

## A3 — comparables atypiques

- **Détection** (`estBornesAtypiques`) : prix au m² (actualisé, à défaut à la date) hors des barrières de Tukey
  [Q1 − 1,5 IQR ; Q3 + 1,5 IQR] calculées sur le **logarithme** du prix (distribution étirée vers le haut), élargies au besoin à
  ±15 % autour de la médiane (jeu homogène), quartiles non pondérés de **toutes** les ventes pondérées du jeu (décocher une vente ne
  déplace pas les barrières), à partir de 8 ventes.
- **Traitement** (`estMoteur`) : vente atypique **écartée** du calcul par défaut, avec avertissement chiffré ; drapeau « ⚠ atypique »
  dans les tableaux d'Estimer et de l'onglet Marché, mention dans la carte « Estimation du bien ». Dans Estimer, la case de la vente
  est décochée et peut être recochée (paramètre `incl` du hash, conservé dans le lien) ; « Tout recocher » remet l'état par défaut.
- **Plafond de poids** (`estPlafonnerPoids`, `estCalcul`) : aucune vente ne porte plus de 20 % du poids total (écrêtage exact des
  plus gros poids, sommes recalculées sans dérive d'arrondi) ; plafond max(20 %, 2 / n) : 20 % dès 10 comparables, 25 % à 8,
  33 % à 6, 50 % à 4, sans seuil d'activation (donc sans saut quand on ajoute une vente) ; avertissement si un poids est écrêté. La colonne « Part du poids » d'Estimer et le CSV montrent la part réellement
  retenue (après plafond ; « écartée » sinon). Bouton « Rétablir la sélection par défaut » (ex-« Tout recocher »).
- Essai réel : fiche Lille (Rue Pierre Mauroy, 300 m) 4 ventes écartées (hors 2 353 – 7 006 €/m²) sur 265 ; fiche Lyon 3e : 3
  (hors 2 037 – 10 156 €/m²) ; Estimer Lille 500 m : 24 sur 543 ; Lyon 3e 150 m : en recochant la vente atypique affichée,
  184 k€ → 178 k€, état conservé dans le lien (`incl`).

## A12 — indices INSEE à Lille

Vérification de la liste complète des séries CVS du dataflow BDM `IPLA-IPLNA-2015` (01/12/2026) : agglomération de Lille **maisons
seulement** (010567009) ; Lyon et Marseille **appartements seulement** ; aucune série Lille appartements (ni série notaires
équivalente dans la BDM). `pickIndex` choisit donc correctement la zone la plus fine publiée pour chaque type (appartements :
Nord-Pas-de-Calais ; maisons : agglomération de Lille). Pas de changement de logique ; ajout de `idxNote` (champ `note` de
`pickIndex`) qui l'explique dans la méthode de l'onglet Marché, le résumé d'Estimer et la méthode de la vue Commune. Limite connue
inchangée : l'agglomération est réduite à la ville-centre (Roubaix, Tourcoing… actualisées avec Nord-Pas-de-Calais).

## Quartier IRIS du bien (fiche, onglet Marché, et Estimer)

- **Service** : WFS de la Géoplateforme IGN, couche `STATISTICALUNITS.IRIS:contours_iris` (celle des agrégats),
  `CQL_FILTER=INTERSECTS(geometrie,POINT(lat lon))`, sans géométrie. Essais : réponse en 25–65 ms, `Access-Control-Allow-Origin: *`
  (fonctionne aussi en file://), Licence Ouverte 2.0, pas de clé. Une requête par position, mise en cache 30 jours (js/cache.js) et
  mémorisée ; une erreur n'est pas mise en cache.
- **Validation** : un seul IRIS, code valide, commune de l'IRIS = commune du DPE / de l'adresse (sinon rien : pas de quartier
  douteux) ; point sur une limite (deux IRIS) : non déterminé.
- **Affichage** (`verdictReperesHtml`) : tableau « Prix du quartier et de la commune » : IRIS (nom, code, n, médiane à la date,
  fourchette 25–75 %, médiane actualisée) puis la commune ; cas « moins de 5 ventes », « commune non découpée », « fichier à
  régénérer », « service indisponible ». Aucune requête IGN pour une commune non découpée.
- **Limites** : contours généralisés (un bien proche d'une limite peut tomber dans le quartier voisin, comme les ventes lors de la
  construction) ; position = adresse BAN du DPE.

## Fichiers

- js/valeurverte.js : `vvModele`, `vvMco` (moindres carrés à effets fixes, erreurs types regroupées), modèle dans `valeurVerte`,
  ligne « à surface comparable » dans le bloc du rayon.
- js/estimer.js : `estAjustementDpe` sur le modèle, `estModeleDe`, `estContraste`, `EST_RESERVE_CAUSALE` ; A3 (`estPlafonnerPoids`,
  `estBornesAtypiques`, `estMoteur` avec `incl`, hash `incl`, tableau) ; méthode ; bloc des repères.
- js/verdict.js : texte du bloc d'ajustement (écart brut pour information, réserve) ; IRIS du point (`verdictIrisUrl`,
  `verdictIrisLire`, `verdictIrisDuPoint`, `verdictReperes`, `verdictReperesHtml`).
- js/market.js : drapeaux atypiques, mention dans la carte d'estimation, bloc des repères, note d'indice.
- js/commune.js : `comVvModeleHtml` (écarts à typologie comparable), note d'indice. js/indices.js : `idxNote`. css/app.css : `.tag.estatyp`.
- scripts/communes/agregats.js : format v4, `modeleCompact`, `irisDesVentes` (IRIS calculé une fois par vente, partagé avec
  `parIris`) ; FORMAT.md.
- extension/core/marche.js : modèle transmis par `mkExtrait`, réserve dans les mentions ; extension/lib/site.js régénéré
  (`node scripts/extension/sync.js`).
- Tests : tests/moteur-prix.test.js (nouveau), tests/estimer.test.js (ajustement réécrit, A3), fixtures v4 de l'extension,
  communes-build (v4).

## Vérifications

- `node --test tests/*.test.js` ; `node scripts/extension/sync.js --check`.
- Essai réel (serveur local + Chromium, agrégats v4 de Lille et Lyon 3e reconstruits localement avec les fonctions du pipeline) :
  fiches Lille (2659E2932282O) et Lyon 3e (2669E2949559L), onglet Marché (repères IRIS « Lille Centre 10 », « Mutualité-Liberté »,
  ajustement F −7 % / −10,6 %, valeur verte du rayon), Estimer avec une adresse saisie (Lille, 45 m², F, 500 m) et Lyon 3e (case
  atypique, `incl`, rechargement du lien, « Tout recocher »), vue Commune de Lille : console sans erreur.
- Extension : `scripts/extension/essai-navigateur.js` : 63 vérifications réussies.

## Revue adversariale indépendante

Agent distinct, lecture seule : algèbre de `vvMco` identique à une régression de référence (indicatrices de zone explicites,
sandwich regroupé) à 1e-13 ; contraste et variance c′Vc corrects ; bas ≤ centre ≤ haut sur 5 000 tirages ; ordre lat/lon du WFS
correct ; échappement correct. Verdict initial : non fusionnable. Corrigé :

- MAJEUR M1 : plafond de poids non appliqué à 5 comparables (arrondi, 38 % des cas) et saut entre 4 et 5 ventes → sommes suffixes,
  plafond max(20 %, 2 / n) (la contre-vérification a relevé un saut résiduel entre 5 et 6 avec un seuil fixe), test sur 5 000 jeux.
- MAJEUR M2 : seuil de 20 ventes sans contrôle du nombre d'immeubles → ≥ 10 adresses distinctes par groupe (`nAdrAC/DE/FG`, publiés,
  transmis à l'extension par `mkExtrait` après contre-vérification ; test d'extension : refus avec 5 immeubles F–G). Contre-vérification :
  faux positifs à écart nul 23,8 % → 0 % (3 immeubles), 13,9 % → 0 % (5), ≈ 8 % à 10 immeubles et plus (biais usuel de l'erreur
  type regroupée).
- Contre-vérification : calcul de l'écart vs l'ensemble de la vue Commune factorisé (`vvEcartEnsemble`).
- m1 (comptes non informatifs ; groupe non identifié bloquant les autres), m2 (chiffre affiché ≠ chiffre appliqué ; ventes du bloc
  rayon), m4 (limite de composition), m5 (Tukey en log + marge 15 %), m6 (part de poids affichée), m8 (repli sur la 1re
  estimation), n1 (ventes hors IRIS), n3 (libellé du bouton).

Non corrigés (signalés) :
- m3 : la vue Passoires (js/passoires.js, `pasContext`) calcule encore sa décote par le rapport brut des médianes F–G / D–E de la
  commune ; à migrer vers `modele` dans un lot suivant (Lille : ≈ −4 % brut contre −7 % appliqué par la fiche).
- m7 : l'ajustement depuis la commune disparaît du site et de l'extension tant que l'archive n'est pas reconstruite en v4 (voir
  ci-dessous).
- n2 (constante non comptée dans la correction en zone unique, négligeable), n4 (modèle publié même si inutilisable, `bS` /
  `nZones` non lus), n5 (région de repères vide sans données ; annonce de « Recherche du quartier… »), n7 (réponse WFS vide mise en
  cache 30 jours), n3 partiel (une vente atypique hors des 40 lignes affichées ne peut pas être recochée).

## Après fusion

- La prochaine construction des données (contrôle mensuel : version 3 → 4) publie `modele` ; d'ici là, l'ajustement selon
  l'étiquette ne vient que du rayon (souvent insuffisant) et l'extension n'ajuste pas. Lancer le workflow de données à la main pour
  ne pas attendre.

## Fusion avec main (Investir, péremptions, extension 0.10.0, site #19)

- extension/core/marche.js : quartier IRIS de l'annonce (main, `mkVerdictIris`) conservé avec le modèle v4 et les comptes d'adresses
  (`mkExtrait`) ; version de l'extrait mis en cache `MK_EXTRAIT_V` 2 → 3 pour relire les extraits sans modèle ; l'ajustement appliqué au
  quartier est désormais l'écart du modèle v4.
- Quartier du bien, site et extension : même requête WFS Géoplateforme par point (`INTERSECTS(geometrie,POINT(lat lon))`, couche
  `STATISTICALUNITS.IRIS:contours_iris`, sans géométrie). Le code n'est pas partagé : côté site `verdictIrisUrl` / `verdictIrisLire`
  (js/verdict.js, cache IndexedDB) ; côté extension `bg.js` (service worker, autorisation facultative, position arrondie à ≈ 100 m).
  Différence assumée : la position du site est l'adresse BAN du DPE, celle de l'extension est arrondie.
- CSP de index.html : data.geopf.fr déjà dans connect-src ; test tests/site-ux-legal.test.js vert ; essai navigateur avec la CSP
  (fiches Lille et Lyon 3e, Estimer, Commune) sans erreur ni violation.
