# Agrégats par commune (lot 5) — format des fichiers JSON

Produits par la GitHub Action (`scripts/communes/build.js`), servis avec le site :
`data/communes/<dep>/<insee>.json`

- `<dep>` : 2 premiers caractères du code INSEE (`2A`, `2B` pour la Corse), 3 pour l'outre-mer (`971`…).
- `<insee>` : code de la commune **ou de l'arrondissement** pour Paris, Lyon, Marseille (75101…75120, 69381…69389, 13201…13216), comme dans DVF et l'ADEME.
- Fichier absent (HTTP 404) : pas de données (moins de 5 ventes, Alsace-Moselle, Mayotte, ou données pas encore générées).
- `data/communes/meta.json` : `{ "v":4, "genere":"AAAA-MM-JJ", "periode":{ "debut":"AAAA-MM-JJ", "fin":"AAAA-MM-JJ" }, "communes":<nombre de fichiers>, "departements":[…] }`.

## Définitions

- Ventes retenues : règle de `toSales` (js/market.js) — mutation « Vente », un seul logement (appartement ou maison), surface Carrez si plausible sinon bâtie, 300 à 30 000 €/m². VEFA, adjudications, ventes multi-logements exclues.
- `med`, `p25`, `p75` : quantiles du prix au m² **à la date de vente** (fonction `quantile` de market.js, interpolation linéaire). Arrondis à l'euro.
- `medNow` : médiane des prix au m² **actualisés** au dernier trimestre de l'indice INSEE-Notaires de la zone (`pickIndex` de js/indices.js, type A ou M), comme `prepSales`. `null` si l'indice est indisponible.
- Une statistique sur moins de 5 ventes a `med`, `p25`, `p75`, `medNow` à `null` (mais `n` est donné).
- « Récent » = les 24 derniers mois de la période DVF couverte (`periode.fin` − 24 mois).

## Schéma

```json
{
  "v": 4,
  "insee": "69383",
  "nom": "Lyon 3e Arrondissement",
  "dep": "69",
  "genere": "2026-11-30",
  "periode": { "debut": "2021-01-01", "fin": "2025-12-31" },
  "indice": { "zone": "agglomération de Lyon", "A": "2026-Q3", "M": "2026-Q3" },
  "types": {
    "A": {
      "tout":   { "n": 6096, "med": 4457, "p25": 3900, "p75": 5100, "medNow": 4380 },
      "recent": { "n": 2300, "med": 4300, "p25": 3800, "p75": 4900, "medNow": 4290 },
      "trimestres": [ { "q": "2021-Q1", "n": 310, "med": 4800 } ],
      "pieces": { "1": { "n": 900, "med": 5100 }, "2": {}, "3": {}, "4": {}, "5+": {} },
      "rues": [ { "voie": "RUE DUGUESCLIN", "n": 85, "med": 4700 } ],
      "annees": [ { "annee": 2021, "n": 1300 } ]
    },
    "M": { "…": "même structure ; type absent si aucune vente" }
  },
  "sections": [ { "s": "000AB", "A": { "n": 40, "med": 4600 }, "M": { "n": 0, "med": null } } ],
  "valeurVerte": {
    "A": {
      "nVentes": 6096, "nRattachees": 2500, "nAmbigues": 600, "nApprox": 300,
      "groupes": {
        "AC": { "n": 400, "medNow": 4700, "p25": 4100, "p75": 5300 },
        "DE": { "n": 1500, "medNow": 4450, "p25": 3900, "p75": 5000 },
        "FG": { "n": 300, "medNow": 4000, "p25": 3400, "p75": 4600 },
        "tous": { "n": 2200, "medNow": 4400, "p25": 3800, "p75": 5000 }
      },
      "modele": { "n": 2150, "nAC": 390, "nDE": 1470, "nFG": 290, "nAdrAC": 210, "nAdrDE": 700, "nAdrFG": 160, "bAC": 0.0712, "bFG": -0.0835, "vAC": 0.000121, "vFG": 0.000256,
        "cAF": 0.0000312, "pAC": 0.1814, "pFG": 0.1349, "bS": -0.0465, "nZones": 25, "nAdresses": 980, "nExclus": 40, "zone": "iris" }
    }
  },
  "iris": [
    { "c": "693830101", "nom": "Part-Dieu 1", "t": "H",
      "A": { "n": 120, "med": 4800, "p25": 4200, "p75": 5300, "medNow": 4700, "nNow": 120, "recent": { "n": 40, "med": 4600 } },
      "M": { "n": 3, "med": null, "p25": null, "p75": null, "medNow": null, "nNow": 3, "recent": { "n": 0, "med": null } } }
  ],
  "irisCouverture": { "iris": 25, "publies": 22, "ventes": 6900, "hors": 4 }
}
```

- `trimestres` : tous les trimestres de la période, dans l'ordre (`med` null si n < 5).
- `pieces` : clés `"1"`, `"2"`, `"3"`, `"4"`, `"5+"` (nombre de pièces principales DVF ; inconnu ignoré), sur toute la période.
- `rues` : voies avec au moins 5 ventes du type, libellé DVF le plus fréquent de la voie normalisée (`normVoie`), triées par `n` décroissant, 30 au plus.
- `annees` : volume de ventes retenues par année civile.
- `sections` : section cadastrale = `id_parcelle.slice(5, 10)` (préfixe + code, ex. `000AB`), toutes périodes, sections avec au moins 1 vente.
- `valeurVerte` : rapprochement vente ↔ DPE (`matchDpeVente` / `indexDpes` / `etiquetteVente` de js/valeurverte.js, mêmes règles que l'onglet Marché de la fiche, base `dpe03existant`), groupes A–C, D–E, F–G sur prix **actualisés** (`medNow`, à défaut prix à la date et `"actualise": false` au niveau du type). DPE < 40 m² recalculés en 2026 exclus des médianes (comptés dans `nApprox`). Absent si moins de 5 ventes rattachées.

- `valeurVerte.<type>.modele` (v4, recommandation I5 du 01/12/2026) : écart de prix au m² selon l'étiquette **à surface et quartier IRIS comparables**. Les groupes A–C / D–E / F–G n'ont pas la même composition (les F–G sont plus souvent de petites surfaces, plus chères au m², ou dans d'autres quartiers) : le rapport de leurs médianes brutes mêle l'effet de l'étiquette à ceux de la surface et de l'emplacement. Modèle (`vvModele` de js/valeurverte.js, mêmes ventes que les médianes `groupes`) : ln(prix au m² actualisé) = effet fixe de l'IRIS de la vente + β ln(surface) + γ_AC [A–C] + γ_FG [F–G] (D–E = référence), moindres carrés après centrage par IRIS ; ventes dont le résidu dépasse 3,5 écarts robustes (1,4826 × écart absolu médian) exclues puis seconde estimation ; erreurs types robustes regroupées par adresse (`addrKey`). Commune non découpée : une seule zone (`zone` vide). Champs : `n` ventes utilisées (hors IRIS d'une seule vente, ventes hors contours et ventes exclues), `nAC` / `nDE` / `nFG` ventes informatives par groupe (zone contenant aussi d'autres groupes), `nAdrAC` / `nAdrDE` / `nAdrFG` leurs adresses distinctes (ajustement : au moins 10), `bAC` / `bFG` log-écarts vs D–E (`null` si le groupe est absent), `vAC` / `vFG` / `cAF` variances et covariance, `pAC` / `pFG` parts des groupes dans `n`, `bS` élasticité à la surface, `nZones` IRIS comparés, `nAdresses` adresses (groupes de l'erreur type), `nExclus` ventes atypiques exclues, `zone` `"iris"` ou `""`. Coefficients et variances à 6 chiffres significatifs, parts à 4 décimales. Absent si le modèle n'est pas estimable (moins de 10 ventes utiles ou de 5 degrés de liberté). Usage (js/estimer.js, `estAjustementDpe`) : ratio appliqué = exp(γ_g − p_AC γ_AC − p_FG γ_FG), décision sur γ_g / erreur type ; un fichier sans `modele` n'autorise pas d'ajustement depuis la commune. Corrélation observée, pas un effet causal.
  - `utilisable` (facultatif, sans changement de version) : `false` si le modèle est inutilisable selon `vvModeleMotif` (js/valeurverte.js) : aucun écart identifié (ni `bAC` ni `bFG` avec une variance > 0), champs incohérents (comptes hors [0 ; `n`], parts hors [0 ; 1] ou de somme > 1, variance négative, `cAF`² > `vAC` × `vFG`, `nZones` < 1 ou `n` − `nZones` < 6, condition nécessaire du seuil de 5 degrés de liberté), élasticité `bS` hors [−1 ; 1] (critère propre aux agrégats de la commune : non appliqué au modèle calculé sur le rayon de la fiche, où `bS` est mal déterminé). Les incohérences sont refusées d'emblée, les autres motifs après les seuils d'échantillon. Absent sinon. Le modèle reste publié (le fichier est bien au format v4 : pas de repli sur les médianes brutes) ; le site et l'extension appliquent le même contrôle à la lecture (fichiers publiés avant ce champ compris) et refusent l'ajustement avec un motif (« écart selon l'étiquette non exploitable »).

- `iris` (v3, lot 9 bis) : prix par quartier IRIS de l'INSEE. Contours IGN « Contours… IRIS » (Licence Ouverte 2.0), lus par département sur le WFS de la Géoplateforme (`STATISTICALUNITS.IRIS:contours_iris`) à chaque construction ; aucune géométrie n'est publiée. Chaque vente retenue est rattachée à l'IRIS qui contient la position de sa parcelle (`longitude` / `latitude` geo-dvf, point-dans-polygone `encPip` de js/encadrement.js, trous et multipolygones gérés), parmi les IRIS de la commune de la vente (code DVF = `code_insee` IGN ; arrondissements pour Paris, Lyon, Marseille). Toute la période. `c` code IRIS (9 caractères), `nom` nom de l'IRIS, `t` type IGN (`H` habitat, `A` activité, `D` divers) ; par type de bien présent : mêmes champs que `tout` (`n`, `med`, `p25`, `p75`, `medNow`, `nNow`) plus `recent` (`n`, `med`, 24 derniers mois). Type absent si aucune vente de ce type dans l'IRIS. Les contours servis par le WFS sont **généralisés** (Paris : ≈ 13 sommets par IRIS) et la position geo-dvf est celle de la parcelle : une vente proche d'une limite peut être rattachée à l'IRIS voisin.
  - **Seuil de diffusion** : un IRIS n'est publié qu'avec au moins 5 ventes retenues (tous types) ; sous 5 ventes d'un type, seul `n` est donné (quantiles et `medNow` à `null`), comme pour les types, les sections et les trimestres. Pas de séries trimestrielles par IRIS (volume trop faible et taille : ×20 par type).
  - Présent seulement pour les communes **découpées** en IRIS (au moins 2 IRIS de type ≠ `Z`, en pratique 5 000 habitants et plus) ; absent ailleurs (IRIS = commune). Trié par code. Liste vide possible (aucun IRIS de 5 ventes).
- `irisCouverture` (v3, avec `iris`) : `iris` nombre d'IRIS de la commune, `publies` IRIS publiés, `ventes` ventes retenues de la commune, `hors` ventes dont la parcelle n'est dans aucun IRIS de la commune (géolocalisation en limite, commune fusionnée) : non affectées.
- Contrôle : si moins de 80 % des ventes des communes découpées d'un département tombent dans un IRIS (à partir de 100 ventes), le département échoue (contours incohérents : axes inversés, autre projection). Une panne du WFS (5 essais par requête, page entière — requête et lecture — reprise 3 fois) fait échouer le département ; de même `numberMatched` absent, lecture tronquée, aucun IRIS découpé exploitable dans le département, ou plus de 1 % (et plus de 2) de contours hors type Z inexploitables (code, géométrie, doublon) : jamais de fichiers v3 sans quartiers publiés en silence. `--no-iris` (développement local) produit des fichiers sans `iris` et marque `meta.json` `"sansIris": true` ; `garde.js` refuse alors la publication, même forcée.

## Précisions (implémentation, sans changement de schéma)

- `indice.zone` est la zone de l'indice des appartements (à défaut des maisons). Champ **facultatif** `indice.zoneM` : zone de l'indice des maisons, présent seulement si elle diffère (ex. Lyon : A = agglomération de Lyon, M = Rhône-Alpes).
- `pieces` contient toujours les 5 clés (`{ "n": 0, "med": null }` si aucune vente) ; `annees` contient toutes les années de la période (n = 0 possible) ; `sections[].A` / `.M` valent `{ "n": 0, "med": null }` si aucune vente du type.
- `valeurVerte.<type>.groupes.tous` : mêmes champs, sur l'ensemble des ventes utilisées (tous groupes confondus) ; référence de l'ajustement de l'estimation selon l'étiquette (js/estimer.js). Champ ajouté au lot 6 : un fichier qui ne l'a pas encore n'autorise pas d'ajustement depuis la commune (« données à régénérer »).
- `valeurVerte.<type>.groupes.<G>` : `n` = ventes utilisées dans la médiane ; `medNow`, `p25`, `p75` à `null` sous 5 ventes. `actualise: false` n'est présent que lorsque les prix sont à la date de vente (indice indisponible).
- Aucun fichier n'est produit pour une commune de moins de 5 ventes retenues (tous types confondus).
- `nNow` (champ en plus, dans `tout` et `recent`) : nombre de ventes utilisées pour `medNow` (celles dont le trimestre figure dans l'indice) ; `0` si l'indice est indisponible. `medNow` est `null` si `nNow` < 5.
- `periode.debut` est la **vraie** date de mutation minimale du département (et non le 1er janvier) ; les trimestres et les années sont générés à partir d'elle. Le trimestre ou l'année de début peut donc être partiel.
- `meta.json` : champ `source` (signature des fichiers geo-dvf utilisée par le contrôle mensuel de mise à jour ; à ignorer côté interface).
- `v` (meta.json et chaque fichier) : version du format, constante `FORMAT_VERSION` de `scripts/communes/agregats.js`. v1 : lot 5 ; v2 : ajout de `valeurVerte.<type>.groupes.tous` ; v3 (lot 9 bis) : ajout de `iris` et `irisCouverture` (champs v2 inchangés) ; v4 (recommandation I5) : ajout de `valeurVerte.<type>.modele` (champs v3 inchangés). Une version différente de celle de l'archive déclenche une reconstruction complète au contrôle mensuel (`verifier-maj.js`) ; une exécution partielle (`deps`) est alors refusée par le garde-fou (`garde.js --partiel`), pour ne pas mélanger deux formats. Le site lit toutes les versions (sans `modele`, donc avant v4, pas d'ajustement de l'estimation selon l'étiquette depuis la commune : « données à régénérer » ; avant v3, « prix par quartier pas encore disponibles ») ; l'extension lit `types`, `valeurVerte` (dont `modele`) et `iris` (quartier de l'annonce, depuis la 0.10.0) seulement.
- Les lignes dont la commune n'appartient pas au département du fichier (mutations à cheval) sont ignorées.
