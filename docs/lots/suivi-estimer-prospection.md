# Lot fix/estimer-prospection — mode détaillé d'Estimer, Estimer en 390 px, homonymes de Prospection

Branche `fix/estimer-prospection` (depuis `main`). Traite deux constats ouverts de la section « Suivi » de
`docs/recommandations-2026-12-01.md` (« Constats techniques ouverts ») : la bascule « Mode détaillé » absente d'Estimer avec le
débordement de la vue en 390 px (#24), et l'absence de liste de choix des homonymes à la validation de Prospection (#19, #24).

## Ce qui change

| Constat | Changement | Fichiers |
|---|---|---|
| A5, #24 | **Bascule « Mode détaillé » dans Estimer**, même mécanisme que l'onglet Marché de la fiche ([suivi-ux](suivi-ux.md)) : bouton `.mdet-bascule` (`aria-pressed`, clic géré par `js/glossaire.js`, préférence `dpef.modeDetaille` commune aux deux vues), mode simple par défaut, blocs `<details class="mdet">` ouverts d'office en mode détaillé, choix du lecteur conservés d'un recalcul à l'autre (`mdetChoix`), remis à zéro pour un nouveau bien. Bouton masqué à l'impression (`estnp`) ; l'impression déplie toujours tous les blocs. | `js/estimer.js` |
| A5, #24 | **Carte « estimation retenue »** (`estCarteHtml`, pure, sur le modèle de `mkKpiEstimation`) : une seule fourchette visible, celle de l'estimation **retenue** (ajustée selon l'étiquette si l'ajustement est appliqué, sinon la base). Repliés sous « Détails de l'estimation » : estimation de base (quand l'ajustement s'applique), prix au m² estimé et sa fourchette 25–75 %, comparables retenus, nombre effectif, rayon, indice. Les anciennes cartes « Prix au m² estimé » et « Comparables retenus » disparaissent (contenu repris dans les détails). L'ajustement est désormais calculé avant la carte (`estRefresh`). | `js/estimer.js` |
| A5, #24 | **Ajustement et repères repliés comme sur la fiche** : `verdictAjustementHtml(…, { replier: true })` (message, case « Appliquer », réserve « corrélation » visibles ; source, estimation ajustée — reprise par la carte —, écart brut et méthode sous « Détails de l'ajustement ») et `verdictReperes({ …, replier: true })` (tableau quartier / commune sous « Détails »). | `js/estimer.js` |
| #24 | **390 px** : la règle `#estView .tbl { overflow-x:visible }` (sous 700 px) visait le tableau des comparables, mis en cartes, mais s'appliquait aussi au tableau des repères (5 colonnes numériques) et annulait son défilement local : 344 px de défilement horizontal de la page. Règle limitée au conteneur du tableau des comparables (`#estView .tbl:has(> #estTable)`, même forme que `.tbl:has(> #res)` dans `css/app.css`) ; les repères défilent dans leur conteneur. | `css/estimer.css` |
| #19, #24 | **Homonymes de Prospection** : un nom saisi sans code postal que portent plusieurs communes (même nom à la casse près, parmi les réponses de geo.api.gouv.fr) arrête la validation : champ en erreur (« Plusieurs communes s'appellent « Saint-Denis » (2 dans la liste) : choisissez la bonne dans la liste, ou saisissez son code postal. »), focus sur le champ et **liste de choix ouverte** (libellés « Saint-Denis (93200, 93210) »). La commune choisie (souris ou flèches + Entrée) remplace ce seul élément de la saisie par ses codes postaux, puis la validation reprend (un second nom ambigu est proposé à son tour). Avant : la plus peuplée était retenue avec un message. « 93200 Saint-Denis » n'est pas ambigu (le code départage). | `js/prospection.js` |
| #19, #24 | **Composant réutilisé** : la combobox des suggestions de commune (`srchCombo`, `js/search.js`), déjà branchée sur le champ de Prospection. Elle renvoie maintenant `{ ouvrir(items, pick?, annonce?), fermer }` : `ouvrir` affiche des choix fournis avec un choix propre à cette liste (une frappe revient aux suggestions ordinaires). La fermeture différée sur perte de focus ne ferme plus la liste si le champ a retrouvé le focus entre-temps (focus rendu par la validation). Les deux autres appelants (`#f-loc`, `#f-adr`) ignorent la valeur renvoyée. | `js/search.js`, `js/prospection.js` |
| — | **Suite d'interface** : parcours « mobile 390×844 : Estimer » (mode simple par défaut avec une seule fourchette visible, mode détaillé avec tous les blocs dépliés, blocs gardés au recalcul, retour au mode simple ; aucun défilement horizontal dans les deux modes, avec le nom des éléments qui débordent en cas d'échec). La mesure du défilement horizontal utilise `clientWidth` : en émulation mobile, `innerWidth` s'élargit au contenu (734 px ici) et masquait le débordement — les vérifications de l'accueil et de la fiche en 390 px passent avec la mesure corrigée. | `scripts/qa/ui.js` |

## Décisions

- Tableau et carte des comparables **restent visibles** en mode simple dans Estimer : on y coche et décoche les ventes, c'est
  l'outil de la vue (sur la fiche, le tableau des ventes est un détail). Aucune fourchette n'y figure.
- Préférence du mode **partagée** entre la fiche et Estimer (même clé) : c'est une préférence de lecture du lecteur.
- Homonymes : la liste montre les communes de même nom renvoyées par geo.api.gouv.fr (8 réponses au plus, la plus peuplée
  d'abord, recherche partagée avec les suggestions) ; un nom très répandu peut avoir d'autres homonymes hors de la liste, d'où
  « ou saisissez son code postal » dans le message.
- Pas de nouveau script ni de nouveau composant : `estCarteHtml` est le seul nom global ajouté à `js/estimer.js` ;
  `proElementsLoc`, `proChoisirHomonyme`, `proMessageHomonyme`, `proProposerHomonymes` (ce dernier local à la partie navigateur)
  dans `js/prospection.js`.

## Tests

- `tests/estimer-prospection.test.js` (6 tests) : carte d'Estimer en mode simple et détaillé (une seule fourchette visible, détails
  nommés, ouverts d'office en détaillé), estimation retenue ajustée et base repliée, cas « estimation impossible », échappement ;
  branchement de la bascule, `replier: true`, ordre ajustement → carte, règle CSS limitée au tableau des comparables ;
  `proResoudreLoc` (éléments ambigus avec leur rang, code postal qui départage, homonyme sans code ignoré), `proChoisirHomonyme`
  (seul l'élément choisi remplacé, sans doublon, rang périmé ou commune sans code : saisie inchangée), message ; `srchCombo.ouvrir`
  évalué avec un DOM minimal (choix fournis, choix propre à la liste, liste gardée quand le champ retrouve le focus, fermée sinon).
- `tests/site-ux-legal.test.js` adapté (`ambigus`, message sans phrase « la plus peuplée ») ; `tests/suivi-ux.test.js` : titre du
  test `replier` mis à jour (Estimer replie aussi).
- `node --test tests/*.test.js` : 718 tests, 717 réussis, 0 échec, 1 ignoré (SRI en ligne) ; `node scripts/extension/sync.js --check` : à jour.
- `node scripts/qa/ui.js` (Chromium 1243 local, playwright-core 1.66) : 76 vérifications réussies, 0 en échec (68 avant le lot ; 8 nouvelles).
- Essai réel de Prospection (Chromium, 390 × 844, geo.api.gouv.fr et ADEME simulés) : « Saint-Denis » → validation arrêtée, champ
  en erreur et focalisé, liste ouverte (2 choix), toujours ouverte après le délai de fermeture ; flèche bas ×2 + Entrée →
  `93200, 93210`, erreur effacée, recherche lancée (`#/prospection?loc=93200,93210&jours=30`) ; aucun défilement horizontal.
  Pas de parcours Prospection dans la suite d'interface : il faudrait enregistrer de nouvelles réponses de geo.api.gouv.fr
  (`--enregistrer`, réseau réel, réécrit toutes les fixtures).

## Revue indépendante (agent distinct, lecture seule)

Aucun BLOQUANT ni MAJEUR. Corrigé après revue :

- MINEUR — frappe pendant que la liste des homonymes est ouverte : les choix restaient affichés le temps de la nouvelle recherche,
  reliés au choix ordinaire (qui remplace le **dernier** élément : « Saint-Denis, Roubaix » → Roubaix perdu). La liste fournie se
  ferme dès la frappe ; testé.
- MINEUR — saisie remplacée sans frappe (retour arrière, lien) pendant que la liste est ouverte : rang d'élément périmé. Le choix
  est ignoré si le champ a changé depuis l'ouverture de la liste.
- MINEUR — geo.api.gouv.fr plafonné à 8 réponses : quand la réponse est pleine, le message dit « (8 dans la liste, peut-être
  d'autres) » et propose « Sainte-Colombe 12345 » ; testé.
- NIT — « élargie de l'incertitude de l'ajustement » affiché seulement si la fourchette ajustée est plus large qu'une simple mise à
  l'échelle de la base ; testé. Annonce de la combobox raccourcie (le message complet est déjà dans le résumé d'erreur).
  `maxlength="200"` sur le champ de Prospection (seuls 200 caractères étaient lus ; le choix d'un homonyme réécrit le champ).

Non corrigé (signalé) :

- NIT — choix « Détails » du lecteur (`mdetChoix`) partagés entre la fiche et Estimer pour les clés communes `vd-ajust` et
  `vd-reperes` : un bloc ouvert dans une vue peut l'être au rendu suivant de l'autre si elle ne vide pas la table (Estimer sur des
  données déjà chargées). Effet cosmétique.
- NIT — fermeture différée de la combobox : quand la fenêtre entière perd le focus (Alt+Tab), le champ reste l'élément actif et
  la liste reste ouverte (vaut pour les trois champs à suggestions).
- NIT — plusieurs tests vérifient le branchement par expressions régulières sur le source (fragiles), et `srchCombo` est extrait
  du fichier par découpage textuel.
- Cas préexistant : un nom dont un seul homonyme exact figure parmi les 8 réponses (les autres étant « Sainte-Colombe-sur-… »)
  n'est pas détecté comme ambigu.

## Non traité

- Formulaire de recherche principal (`#f-loc`, `srchResolve`) : un nom homonyme saisi sans passer par la liste prend toujours
  la commune la plus peuplée, sans message (hors du constat, qui ne visait que Prospection).
