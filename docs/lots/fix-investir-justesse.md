# Justesse de l'onglet Investir (I1, I2, I4, I6, I7) — 01/12/2026

Branche `fix/investir-justesse`. Ce lot répond aux constats I1, I2, I4, I6 et I7 de `docs/recommandations-2026-12-01.md`. Il touche le site (`js/investir.js`, `js/encadrement.js`) et l'extension (`extension/core/renta.js`, `extension/content/investir.js`, copies `extension/lib/` régénérées par `scripts/extension/sync.js`).

## I1 : loyer plafonné par l'encadrement

**Règle.** En territoire encadré, quand un plafond est calculable, le loyer retenu vaut `min(loyer estimé hors charges, plafond hors charges)`. La fonction pure est `invCalcul`. Le site et l'extension l'appellent tous les deux, ce qui garantit la parité.

**Badge.** Si le loyer estimé dépasse le plafond, le badge « Au-dessus du plafond : +X € » s'affiche. Si le loyer estimé est encore charges comprises (charges inconnues), une mention précise que l'écart est surestimé.

**Case « Ignorer l'encadrement ».**
- Elle est dans le bloc Encadrement du site et dans la section Investir du panneau.
- Paramètre d'URL : `ignenc=1`.
- Quand la case est cochée, le loyer estimé est conservé. Le dépassement est alors signalé comme contestable par le locataire.

**Compatibilité des anciens liens.**
- `encl=1` voulait dire « utiliser le plafond comme loyer ». Il est toujours accepté et ne fait plus rien en propre : le plafond s'applique désormais par défaut.
- `encl` n'est plus jamais réécrit dans les liens.
- Seule différence : si le loyer estimé est sous le plafond, c'est lui qui est retenu, et non plus le plafond. C'est le choix prudent.

**Critères manquants.** Le bloc du site applique la même règle que le panneau de l'extension (`encCalculLarge`) :
- pièces non saisies : estimées d'après la surface, ce qui est signalé ;
- époque non choisie : fourchette de toutes les époques ;
- zone inconnue : fourchette de toutes les zones.

Le plafond s'applique donc aussi dans la configuration par défaut du formulaire.

**Fourchette de plafond (zone ou époque inconnue) : le bas de la fourchette est retenu** (`invPlafondRef`).
- Justification : le loyer retenu reste légal quelle que soit la zone ou l'époque réelle.
- L'incertitude ne peut donc jamais gonfler le rendement.
- Le bas de la fourchette est affiché comme tel, avec l'invitation à préciser la zone ou l'époque.
- Retenir le haut de la fourchette aurait pu faire calculer la rentabilité sur un loyer illégal.

**Commune sans loyer d'annonce.** Le plafond est retenu seul, et signalé comme tel (« plafond-seul »). Si l'encadrement est ignoré, aucun loyer n'est retenu.

**Vérification sur le lien de reproduction** (Lille, zone 2, plafond 668 € hors charges) :

| Cas | Loyer d'annonce | Loyer retenu | Badge |
|---|---|---|---|
| Charges de 900 €/an saisies | 706 € charges comprises → 653 € hors charges | 653 € | aucun, loyer « sous le plafond » |
| Sans charges | 706 € charges comprises | 668 € | « +38 € » |

## I2 : loyer hors charges et assiette fiscale

La fonction `invLoyerHC(loyerCC, chargesTotales, chargesNR, part)` renvoie une base parmi trois.

**`saisies`** : charges totales et charges non récupérables sont saisies. Le calcul est exact : charges récupérables = totales − non récupérables.

**`part`** : seules les charges totales sont saisies. Les charges récupérables sont estimées à la part `INV_PART_RECUP.defaut`, soit 70 %.
- C'est une **hypothèse éditable** (champ « Part récupérable des charges », paramètre `precup`), signalée à l'écran.
- Aucune source institutionnelle ne publie de part globale (recherche du 01/12/2026). Seul repère partiel : l'étude OLAP/DRIHL 2011 compte 75 % des salaires de gardien et 73 % des contrats d'ascenseur comme récupérables.
- Le cadre légal est le décret n° 87-713 ([service-public F947](https://www.service-public.gouv.fr/particuliers/vosdroits/F947), vérifiée le 15/04/2025).

**`cc`** : charges inconnues. Le loyer reste charges comprises, avec le libellé « charges comprises (approximation) » et un avertissement indiquant que le rendement, le cash-flow et l'impôt sont surestimés.

**Une seule assiette pour tout.** Le loyer retenu par `invCalcul` (`c.loyer.mensuel`, `c.loyer.chargesNR`) sert à la fois au rendement, au cash-flow et à l'impôt des quatre régimes. `renderFin` ne recalcule plus `invLoyerHC` de son côté.

**Vacance.** Pendant les mois vacants, les charges récupérables ne sont remboursées par personne. Le paramètre `recup` d'`invCashFlow` les remet à la charge du propriétaire. Elles sont déductibles au régime réel. Ainsi le cash-flow est identique à « loyer charges comprises − charges totales », et le test de parité de l'extension le confirme.

## I4 : repère communal

**Origine du « 3 695 € (ventes 2026, 11 434 ventes) ».** Il vient du jeu data.gouv « Rendement locatif brut estimé des appartements, par commune » (ressource `4b9e4cc7…`).
- Producteur : **Pillr**, une société privée. Jeu publié le 22/11/2026.
- Prix : estimateur robuste de Huber sur les ventes DVF de 2022 au 1er semestre 2026. Ce n'est ni une moyenne ni une médiane.
- Loyers : Carte des loyers 2025.
- Ligne de Lille : 3 695 €/m², 11 434 ventes, rendement 5,12 %.
- Ce chiffre n'est donc pas comparable aux médianes du site.

**Correction : un repère unique, tiré des agrégats DVF du site** (`data/communes/<dep>/<insee>.json`, fonction `invRepereDvf`). Ce sont les mêmes chiffres que l'onglet Commune et le comparateur :
- médiane des 24 derniers mois, avec la fourchette 25–75 % et le nombre de ventes ;
- prix actualisé par l'indice INSEE-Notaires ;
- rendement brut repère = loyer d'annonce × 12 / prix actualisé ;
- un lien vers l'onglet Commune.

Les maisons sont désormais couvertes aussi.

**Le prix repère** (prix d'achat non saisi) vient de la même source.

**Repli** quand le fichier DVF est absent ou en erreur : le jeu Pillr, avec un libellé exact (producteur privé, méthode, période, « non comparable aux médianes de l'onglet Commune »). Un bouton « Réessayer » apparaît en cas d'erreur.

**Écart 3 739 / 3 810 € des recommandations.** 3 739 € est la médiane des 24 derniers mois. 3 810 € était le prix actualisé de l'onglet Commune dans les données v2. Avec les données v3 en ligne, le prix actualisé est de 3 744 €. Investir affiche désormais les deux, exactement comme l'onglet Commune.

## I6 : LMNP au réel et barèmes vérifiés

**Nouveau régime `lmnp-reel`** dans `invImpot` et `INV_REGIMES` : 4 lignes au tableau. Le résultat se calcule ainsi : recettes − charges − intérêts et assurance − amortissements.
- Amortissement du bâti hors terrain sur 30 ans. La base comprend le prix, les frais d'acquisition et les travaux, moins la part du terrain : 15 % pour un appartement, 20 % pour une maison, éditable via le paramètre `terrain`.
- Mobilier amorti sur 7 ans (paramètre `mobilier`). Son coût est ajouté au dénominateur du rendement net-net des seules locations meublées.
- L'amortissement ne crée ni n'augmente de déficit (art. 39 C CGI). L'excédent est reporté sans limite de durée.
- Un déficit dû aux charges ou aux intérêts n'est reportable que sur les revenus LMNP des 10 années suivantes (art. 156 I 1° ter). Il ne s'impute jamais sur le revenu global.

**Mentions ajoutées :**
- seuil LMP de 23 000 € ;
- comptabilité obligatoire ;
- réintégration des amortissements dans la plus-value (LF 2025, art. 84, cessions à compter du 15/02/2025), sauf résidences de services étudiants, seniors ou personnes handicapées.

Les durées de 30 et 7 ans sont des **hypothèses d'usage** et non des valeurs légales : aucune source officielle ne les fixe.

**Barèmes vérifiés le 01/12/2026 sur sources primaires.** `INV_FISCAL.source` contient désormais des objets `{url, lib}`, affichés sous le tableau.

| Valeur | Source | Date de la source |
|---|---|---|
| micro-BIC longue durée 83 600 € (revenus 2026 ; 77 700 € pour 2025), abattement 50 % | service-public F32744 | vérifiée le 15/04/2026 |
| abattement minimal 305 € (art. 50-0 CGI) | non relu sur Légifrance | — |
| micro-foncier 15 000 €, 30 % | service-public F1991 ; ANIL, analyse de la LF 2026 | ANIL au 20/02/2026 ; inchangé par la LF 2026 |
| prélèvements sociaux 17,2 % (location nue), 18,6 % (location meublée non professionnelle) | impots.gouv.fr ; service-public F2329 | 17/07/2026 ; 30/06/2026 |
| déficit foncier 10 700 € ; 21 400 € pour une rénovation énergétique faisant passer un logement de E/F/G à A–D | art. 156 I 3° CGI sur Légifrance | version au 01/07/2026 |

Précisions :
- Prélèvements sociaux : LFSS 2026, loi n° 2025-1403 du 30/12/2025, art. 12, à partir des revenus 2025.
- Déficit foncier : le plafond de 21 400 € vaut pour les dépenses payées jusqu'au 31/12/2027, prolongation par la LF 2026 (loi n° 2026-103 du 19/02/2026, art. 47). La classe E est incluse. Le dispositif est sur option.
- Réintégration des amortissements : loi n° 2025-127 du 14/02/2025, art. 84. Réponse ministérielle n° 10097 (JO AN du 24/03/2026) : cessions à compter du 15/02/2025.

Aucune valeur d'`INV_FISCAL` n'a dû être corrigée. Le libellé du doublement du déficit foncier mentionne désormais E, F ou G.

## I7 : statut juridique de l'encadrement

**Statut revérifié le 01/12/2026 dans le Journal officiel.** La loi n° 2026-1072 du 21/11/2026 « pour retrouver la confiance et l'équilibre dans les rapports locatifs » (NOR VLOX2535066L) a été publiée au JO n° 273 du 22/11/2026, texte 1.
- Article 1er : l'expérimentation de l'art. 140 de la loi ELAN passe de huit à dix ans, soit jusqu'en novembre 2028, sans extension de périmètre.
- La source est une copie du JO hébergée par Dalloz Actualité. L'identifiant Légifrance (JORFTEXT) n'a pas été récupéré.

**`ENC_STATUT` mis à jour** : champs `resume`, `texte`, `source` et `verifie_le`.

**Test de péremption** (`tests/encadrement.test.js`). Il échoue au-delà de `ENC_STATUT_MAX_JOURS` = 30 jours avec le message « revérifier le statut juridique de l'encadrement… ». Les bornes 30 et 31 jours sont testées via `encStatutAge`.

**Texte replié** (`details`/`summary`, `encStatutHtml`) sur le site et dans le panneau : seul le résumé est visible.

## Revue adversariale (agent distinct, lecture seule)

Verdict initial : « à corriger avant fusion ». Les formules financières sont jugées justes, sans double conversion charges comprises / hors charges ni faille XSS.

### Corrigé

**M1 (MAJEUR) : le plafond ne s'appliquait pas sur le site sans époque ou sans pièces, et le site s'écartait de l'extension.**
- Correction : `encCalculLarge` (pièces estimées d'après la surface, fourchette des époques).
- Le test de parité passe désormais par le calcul du site appliqué au lien relu.

**m1 à m3, m5, m6 (MINEURS) :**
- m1 : avertissement « charges non saisies » même quand le plafond s'applique.
- m2 : badge « (bas de la fourchette) ».
- m3 : charges incohérentes : message dédié et erreur de saisie.
- m5 : mention « sauf LMNP au réel ».
- m6 : mention de l'extension conditionnelle.

**NIT :**
- n1 : part du terrain non appliquée aux travaux.
- n2 : message « aucune valeur de référence ».
- n4 : commentaire de test.

### Non corrigé (signalé)

**M2 (MAJEUR) : le test de péremption de 30 jours, demandé explicitement, échouera le 01/01/2027.**
- Les workflows qui lancent les tests avant publication seront alors bloqués : `publier-site.yml`, y compris la publication mensuelle des données.
- C'est voulu, pour forcer la revérification. Il faut toutefois choisir :
  - garder ce test bloquant ;
  - ou le rendre non bloquant pour la publication planifiée (avertissement) et le laisser strict sur les PR ;
  - ou porter la limite à 45 jours.
- Les workflows n'ont pas été modifiés : un autre lot les touche (C2).

**m4 (MINEUR) : en BIC, les recettes se déclarent peut-être charges refacturées comprises, ces charges étant ensuite déduites au réel.**
- Le simulateur retient le loyer hors charges pour le micro-BIC et le LMNP au réel. Il sous-estime donc légèrement l'impôt micro-BIC (≈ 140 €/an dans l'exemple de Lille).
- C'est à vérifier dans le BOFiP avant de modifier quoi que ce soit.

**n3, n5, n6 (NIT) :**
- n3 : bouton « Réessayer » placé en bas du bloc.
- n5 : repli d'`invRepereDvf` (médiane récente non actualisée avant la médiane actualisée de toute la période).
- n6 : pas de « plafond seul » dans l'extension sans loyer d'annonce.

## Essais

- `node --test tests/*.test.js` : tout vert.
- `node scripts/extension/sync.js --check` : à jour.
- Navigateur (serveur local, Chromium, `data/communes/59/59350.json` copié depuis le site en ligne) : lien de reproduction I1 et ses variantes (sans charges, `encl=1`, `ignenc=1` + mobilier, zone inconnue), saisies interactives, mobile 390 px sans débordement, aucune erreur JavaScript.
- Extension (`scripts/extension/essai-navigateur.js`) : 63 vérifications, 0 échec.

## Limites connues

- La part récupérable de 70 % est une hypothèse sans source officielle.
- Les durées d'amortissement LMNP sont des usages ; les frais d'acquisition sont amortis, alors qu'on peut aussi les déduire la première année.
- Un meublé se loue en pratique plus cher, et son plafond d'encadrement diffère : le tableau garde le même loyer pour tous les régimes.
- Le bloc rendement de la fiche (`renderRendementFiche`) reste un rendement brut sur loyer charges comprises, libellé comme tel, sans encadrement.
