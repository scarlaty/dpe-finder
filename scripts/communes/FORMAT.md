# Agrégats par commune (lot 5) — format des fichiers JSON

Produits par la GitHub Action (`scripts/communes/build.js`), servis avec le site :
`data/communes/<dep>/<insee>.json`

- `<dep>` : 2 premiers caractères du code INSEE (`2A`, `2B` pour la Corse), 3 pour l'outre-mer (`971`…).
- `<insee>` : code de la commune **ou de l'arrondissement** pour Paris, Lyon, Marseille (75101…75120, 69381…69389, 13201…13216), comme dans DVF et l'ADEME.
- Fichier absent (HTTP 404) : pas de données (moins de 5 ventes, Alsace-Moselle, Mayotte, ou données pas encore générées).
- `data/communes/meta.json` : `{ "v":2, "genere":"AAAA-MM-JJ", "periode":{ "debut":"AAAA-MM-JJ", "fin":"AAAA-MM-JJ" }, "communes":<nombre de fichiers>, "departements":[…] }`.

## Définitions

- Ventes retenues : règle de `toSales` (js/market.js) — mutation « Vente », un seul logement (appartement ou maison), surface Carrez si plausible sinon bâtie, 300 à 30 000 €/m². VEFA, adjudications, ventes multi-logements exclues.
- `med`, `p25`, `p75` : quantiles du prix au m² **à la date de vente** (fonction `quantile` de market.js, interpolation linéaire). Arrondis à l'euro.
- `medNow` : médiane des prix au m² **actualisés** au dernier trimestre de l'indice INSEE-Notaires de la zone (`pickIndex` de js/indices.js, type A ou M), comme `prepSales`. `null` si l'indice est indisponible.
- Une statistique sur moins de 5 ventes a `med`, `p25`, `p75`, `medNow` à `null` (mais `n` est donné).
- « Récent » = les 24 derniers mois de la période DVF couverte (`periode.fin` − 24 mois).

## Schéma

```json
{
  "v": 2,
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
      }
    }
  }
}
```

- `trimestres` : tous les trimestres de la période, dans l'ordre (`med` null si n < 5).
- `pieces` : clés `"1"`, `"2"`, `"3"`, `"4"`, `"5+"` (nombre de pièces principales DVF ; inconnu ignoré), sur toute la période.
- `rues` : voies avec au moins 5 ventes du type, libellé DVF le plus fréquent de la voie normalisée (`normVoie`), triées par `n` décroissant, 30 au plus.
- `annees` : volume de ventes retenues par année civile.
- `sections` : section cadastrale = `id_parcelle.slice(5, 10)` (préfixe + code, ex. `000AB`), toutes périodes, sections avec au moins 1 vente.
- `valeurVerte` : rapprochement vente ↔ DPE (`matchDpeVente` / `indexDpes` / `etiquetteVente` de js/valeurverte.js, mêmes règles que l'onglet Marché de la fiche, base `dpe03existant`), groupes A–C, D–E, F–G sur prix **actualisés** (`medNow`, à défaut prix à la date et `"actualise": false` au niveau du type). DPE < 40 m² recalculés en 2026 exclus des médianes (comptés dans `nApprox`). Absent si moins de 5 ventes rattachées.

## Précisions (implémentation, sans changement de schéma)

- `indice.zone` est la zone de l'indice des appartements (à défaut des maisons). Champ **facultatif** `indice.zoneM` : zone de l'indice des maisons, présent seulement si elle diffère (ex. Lyon : A = agglomération de Lyon, M = Rhône-Alpes).
- `pieces` contient toujours les 5 clés (`{ "n": 0, "med": null }` si aucune vente) ; `annees` contient toutes les années de la période (n = 0 possible) ; `sections[].A` / `.M` valent `{ "n": 0, "med": null }` si aucune vente du type.
- `valeurVerte.<type>.groupes.tous` : mêmes champs, sur l'ensemble des ventes utilisées (tous groupes confondus) ; référence de l'ajustement de l'estimation selon l'étiquette (js/estimer.js). Champ ajouté au lot 6 : un fichier qui ne l'a pas encore n'autorise pas d'ajustement depuis la commune (« données à régénérer »).
- `valeurVerte.<type>.groupes.<G>` : `n` = ventes utilisées dans la médiane ; `medNow`, `p25`, `p75` à `null` sous 5 ventes. `actualise: false` n'est présent que lorsque les prix sont à la date de vente (indice indisponible).
- Aucun fichier n'est produit pour une commune de moins de 5 ventes retenues (tous types confondus).
- `nNow` (champ en plus, dans `tout` et `recent`) : nombre de ventes utilisées pour `medNow` (celles dont le trimestre figure dans l'indice) ; `0` si l'indice est indisponible. `medNow` est `null` si `nNow` < 5.
- `periode.debut` est la **vraie** date de mutation minimale du département (et non le 1er janvier) ; les trimestres et les années sont générés à partir d'elle. Le trimestre ou l'année de début peut donc être partiel.
- `meta.json` : champ `source` (signature des fichiers geo-dvf utilisée par le contrôle mensuel de mise à jour ; à ignorer côté interface).
- `v` (meta.json et chaque fichier) : version du format, constante `FORMAT_VERSION` de `scripts/communes/agregats.js`. v1 : lot 5 ; v2 : ajout de `valeurVerte.<type>.groupes.tous`. Une version différente de celle de l'archive déclenche une reconstruction complète au contrôle mensuel (`verifier-maj.js`) ; une exécution partielle (`deps`) est alors refusée par le garde-fou (`garde.js --partiel`), pour ne pas mélanger deux formats. Le site lit les deux versions (sans `tous`, pas d'ajustement de l'estimation depuis la commune).
- Les lignes dont la commune n'appartient pas au département du fichier (mutations à cheval) sont ignorées.
