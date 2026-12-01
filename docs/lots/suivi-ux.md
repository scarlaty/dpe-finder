# Lot fix/suivi-ux — mode simple, outils pro, parcours « J'ai une annonce », compléments, restes du lot site

Branche `fix/suivi-ux` (depuis `main`). Traite A5 (mode simple, réduction des fourchettes), les idées « mode pro » et
« parcours guidé », le filtrage des compléments d'adresse et les mineurs restés ouverts de [fix-site-ux-legal](fix-site-ux-legal.md).

## Ce qui change

| # | Changement | Fichiers |
|---|---|---|
| A5 | **Mode simple par défaut** : dans l'onglet Marché de la fiche, une seule estimation visible (« Estimation du bien aujourd'hui », fourchette unique). Une fois le verdict chargé, cette carte affiche l'estimation **retenue** (ajustée selon l'étiquette si l'ajustement est appliqué, sinon la base) ; l'estimation de base passe dans ses détails. Bascule « Mode détaillé » (bouton `aria-pressed`) dans l'onglet Marché, mémorisée dans le navigateur (`localStorage`, clé `dpef.modeDetaille`, try/catch) ; en mode détaillé, tous les blocs « Détails » sont ouverts. | `js/glossaire.js`, `js/market.js`, `js/verdict.js`, `js/valeurverte.js`, `index.html`, `css/a11y.css` |
| A5 | **Fourchettes concurrentes** recensées sur une fiche (appartement à Lyon 3e) : 1) prix au m² constaté 25–75 % ; 2) prix au m² actualisé 25–75 % ; 3) estimation du moteur (bas–haut) ; 4) estimation ajustée selon l'étiquette ; 5) repères quartier IRIS et commune 25–75 % ; 6) valeur verte par groupe d'étiquettes 25–75 %. Visible par défaut : la seule **estimation retenue** (3 ou 4). Repliées et nommées : « Détails : prix au m² du secteur (médianes et fourchettes 25–75 %) », « Détails de l'estimation » (méthode, nombre effectif, ventes atypiques, base), « Détails de l'ajustement (source, estimation ajustée, méthode) », « Détails : médianes et fourchettes 25–75 % du quartier et de la commune (repères) », « Détails : prix par groupe d'étiquettes » (valeur verte) et « Détails : les N ventes du secteur (tableau, carte) ». Restent visibles : vente probable du bien, case « Appliquer l'ajustement », prix de l'annonce et verdict, rendement, encadrement. | idem |
| Idée | **Outils pro** : Prospection quitte la rangée d'onglets pour un menu « Outils pro ▾ » (bouton de divulgation `aria-expanded`, Échap rend le focus, clic ou focus ailleurs le referme) avec Prospection et Passoires, et une note RGPD. Dans la vue Commune, le bloc Passoires est replié derrière « Outils pro : passoires F et G de la commune » ; le lien du menu ouvre la commune affichée (ou la dernière consultée) avec `passoires=1`, déplie le bloc et y place le focus. Routes inchangées (`#/prospection`, `#/commune?…`). | `js/router.js`, `js/commune.js`, `css/a11y.css`, `css/commune.css` |
| Idée | **Parcours « J'ai une annonce »** : bandeau sous le menu (`<div id="parcours">`), 4 étapes (coller l'annonce → trouver le DPE → prix et verdict → rentabilité), étape courante `aria-current="step"`, bouton « Étape suivante » qui enchaîne les vues existantes : focus sur le champ annonce, envoi du formulaire, première ligne des résultats, onglet Marché de la fiche, vue Investir (lien du bloc rendement, avec le prix de l'annonce à la place de l'estimation), retour à la fiche. Affiché sur l'accueil (invitation masquable, `dpef.parcoursMasque`) et, ensuite, tant qu'une annonce est collée. | `js/glossaire.js`, `js/search.js`, `js/detail.js`, `index.html`, `css/a11y.css` |
| A4 | **Compléments d'adresse** : en plus des civilités, formes sociales et références, un complément sans aucun mot d'adresse (droite, RDC, porte, étage, lot, duplex…) ni article ou mot de lieu (« Les », « Domaine », « Clos »…) est pris pour un nom propre et masqué s'il est en capitales initiales, ou s'il ne compte qu'un mot (« DUPONT », « Jean Martin », « Belvédère », « dupont »). Nouveaux marqueurs nominatifs : chez, famille, client, propriétaire, locataire, dossier, réf, vendeur, acquéreur, bailleur. Le tableau comparatif des favoris utilise aussi le complément nettoyé. | `js/rules.js`, `js/favoris.js` |
| Reste | Période : une seule fonction `periodeTexte` (`js/rules.js`) pour le pied de page et la vue Commune (doublon `comPeriodeDates` et troisième copie de la méthode retirés). | `js/rules.js`, `js/router.js`, `js/commune.js` |
| Reste | Couleurs : variables CSS `--carte`, `--carte-ok`, `--graph-barre`, `--graph-base` ; graphiques SVG de la vue Commune en classes (axes en `--muted`, grilles en `--line`) ; marqueurs Leaflet lus par `cssVar()` (`js/core.js`) ; `.kpi.est` et l'alerte « immeuble » de la fiche technique en variable. | `css/app.css`, `css/commune.css`, `css/technique.css`, `js/core.js`, `js/commune.js`, `js/detail.js`, `js/search.js` |
| Reste | SRI : vérification de l'exactitude des empreintes **en ligne, sur demande** (`DPEF_VERIF_SRI=1 node --test tests/suivi-ux.test.js` : télécharge les 3 fichiers cdnjs et recalcule la SHA-384 ; passée le 01/12/2026). Impossible hors réseau sans copie locale des fichiers du CDN, non versionnés : le test par défaut reste un contrôle de format. | `tests/suivi-ux.test.js` |
| Reste | Liens relatifs du bloc à reporter dans le README ([fix-site-ux-legal](fix-site-ux-legal.md)) : URL absolues du site, valables dans le README comme dans la note. | `docs/lots/fix-site-ux-legal.md` |

## Décisions

- Mode détaillé **pas dans l'URL** : c'est une préférence de lecture, pas un état du contenu ; un lien partagé s'ouvre dans le mode de
  son destinataire (simple pour un nouveau venu). Rien n'est supprimé : chaque bloc replié est un `<details>` natif, ouvrable au clavier,
  imprimé déplié.
- Nom « Mode détaillé » distinct du « Mode simple / Mode expert » du formulaire de recherche (critères avancés), qui reste inchangé.
- Vue Estimer (`js/estimer.js`, hors périmètre) inchangée : le repli de l'ajustement et des repères n'est demandé que par la fiche
  (option `replier`), l'ordre d'affichage d'Estimer est conservé (testé).
- Pas de nouveau fichier de script (l'ordre des `<script>` d'index.html est modifié par un autre lot) : le code du mode et du parcours
  vit dans `js/glossaire.js` (« pédagogie ») ; index.html ne gagne que `<div id="parcours">` et le bouton « Mode détaillé ».
- Parcours : il ne calcule rien ; le lien vers Investir reprend celui du bloc rendement (logique de `js/investir.js`), seul le prix est
  remplacé par celui de l'annonce. Le texte de l'annonce n'est pas mémorisé : après un rechargement, le bandeau disparaît.
- Compléments : en cas de doute, masquer (un nom de résidence d'un seul mot, « Belvédère », est masqué).

## Tests

- `tests/suivi-ux.test.js` (11 tests) : faux positifs / faux négatifs du filtre des compléments, favoris, période unique, couleurs
  sans littéral, préférence du mode (stockage bloqué → simple), une seule fourchette visible dans la carte d'estimation (simple et
  détaillé, base et ajustée), repli de l'ajustement et des repères seulement sur la fiche, menu Outils pro et routes, parcours (états,
  HTML, lien Investir), index.html, SRI en ligne (sauté sans `DPEF_VERIF_SRI=1`).
- `tests/site-ux-legal.test.js` adapté (période dans `js/rules.js`).
- `node --test tests/*.test.js` : tout vert.
- Essai réel (serveur http local, Chromium via playwright-core, 1366×900 et 390×844) : accueil et menu Outils pro (dans l'écran,
  Échap), parcours complet sur une annonce de Lyon 3e (DPE trouvé, fiche, Marché, Investir prérempli au prix de l'annonce, retour à la
  fiche), Marché en mode simple (5 blocs « Détails » repliés, une estimation visible) puis détaillé (5 ouverts, préférence conservée
  au rechargement), blocs ouverts et focus conservés par « Déduire les dépendances » (les mêmes essais rejoués après la revue), Prospection par le menu, Passoires depuis la
  commune affichée (bloc ouvert, focus sur son résumé), route `#/prospection` directe ; aucun débordement horizontal ; console sans
  erreur ni violation CSP.

## Revue indépendante (agent distinct, lecture seule)

Aucun BLOQUANT. Corrigé après revue :

- MAJEUR — initiales « D. Dupont », « L. Martin », « N. Petit » non masquées (jetons d'une lettre pris pour des articles ou « n° ») :
  jetons d'une lettre ignorés, seuls « l' » / « d' » élidés comptent comme articles ; testé.
- Faux positifs (« Logt 3 », « Type 2 », « Niv 2 », « Pièce 2 », « Mansarde », « Souplex », « Longère », « Chalet »…) : mots ajoutés.
- `passoires=1` resté dans l'URL après le premier rendu (menu sans effet au second clic, onglet Commune qui rouvrait le bloc) : retiré
  par `replaceState`, navigation forcée depuis le menu ; bloc Passoires ouvert conservé au changement de type (vérifié en navigateur).
- État des blocs « Détails » perdu pour les blocs remplis de façon asynchrone (repères, ajustement) : table des choix du lecteur
  (`mdetChoix`, événement `toggle`), consultée à chaque rendu, remise à zéro à la bascule de mode.
- Menu Outils pro : placement pleine largeur jusqu'à 640 px (vérifié à 520, 600, 640, 700 px, sans débordement) ; fermeture extérieure
  sur `pointerdown` (iOS) ; « (section actuelle) » annoncé sur le bouton dans Prospection.
- NIT : lien « Étape suivante : rentabilité » calculé dès l'affichage (clic milieu) ; carte d'estimation non recréée si inchangée ;
  grille à 2 colonnes pour les prix au m² du secteur ; aide de la bascule raccourcie ; commentaire de `comFmtDate`.

## Non corrigé (signalé)

- Noms à particule (« Le Gall », « De Souza ») et noms en minuscules de deux mots (« dupont jean ») passent : « le », « de » sont aussi
  des articles de noms de résidence (« Le Belvédère »), indiscernables sans liste de noms.
- Noms de résidence d'un seul mot (« Bellevue », « Saint-Exupéry ») masqués (en cas de doute, masquer).

- Un nom accompagné d'un mot d'adresse (« Apt Dupont ») ou à élision (« D'Amico », « L'Hermite ») passe encore ; le filtre reste
  heuristique.

Contre-vérification : MAJEUR résolu, aucune régression bloquante ; corrigés ensuite : apostrophe typographique (« L’Ermitage » gardé,
testé), blocs « Détails » remis au mode à chaque nouvelle fiche, lien Passoires depuis la commune affichée sans entrée d'historique en
double, doublon dans la liste de mots.

## Fusion de main (PR #20, #22, #23)

- Conflits `js/market.js` / `js/verdict.js` résolus en gardant les deux apports : région des repères masquée si vide (n5) **et**
  repli « Détails » du tableau quartier IRIS / commune (titre et nom du quartier visibles). En mode simple, la réserve « corrélation
  observée, pas un effet causal » reste visible sous la case « Appliquer l'ajustement » (le reste de la méthode est replié).
- Passoires (`js/passoires.js`) : tableau et export CSV branchés sur `complementParts` (noms de clients et références écartés) ; testé.
  La clé de déduplication garde les valeurs brutes (jamais affichée).
- `js/estimer.js` : marqueur en variable CSS (`cssVar("--carte")`). Bascule « Mode détaillé » **non ajoutée** à Estimer : il faudrait
  y reprendre la carte « estimation retenue » (ajustée) de la fiche pour ne pas laisser deux fourchettes ; à faire dans un lot Estimer.
- Scripts en `defer` : les initialisations du lot passent par `DOMContentLoaded` (après tous les scripts différés) ou par des appels
  `typeof …` à l'exécution ; essai réel identique (aucune erreur ; seul un 404 attendu sur `data/encadrement/index.json`, extrait non
  généré en local, repli sur la source).
- Constat préexistant sur main (non lié au lot) : vue Estimer en 390 px, un tableau à colonnes numériques déborde (≈ 320 px de
  défilement horizontal de la page).

## Texte à reporter

README.md (section fonctionnalités / prise en main) :

```
- Mode simple par défaut : une estimation principale par fiche, détails statistiques repliés sous « Détails » ; bouton « Mode détaillé »
  dans l'onglet Marché (choix mémorisé dans le navigateur).
- Parcours « J'ai une annonce » sur l'accueil : coller l'annonce → DPE trouvé → prix et verdict → rentabilité.
- Outils pro (menu dédié) : Prospection et Passoires, outils professionnels qui listent des logements identifiables (RGPD).
- Vérifier les empreintes SRI des fichiers cdnjs : DPEF_VERIF_SRI=1 node --test tests/suivi-ux.test.js (réseau requis).
```

ROADMAP.md / docs/recommandations-2026-12-01.md :

- A5 : ✅ glossaire et info-bulles (#19) · ✅ mode simple par défaut, réduction des fourchettes (fix/suivi-ux).
- Idées : ✅ parcours guidé « J'ai une annonce » ; ✅ Prospection et Passoires dans « Outils pro » ; ✅ fourchettes concurrentes réduites.
- Suivi : retirer « Mode simple par défaut… ; mode pro » ; « Compléments d'adresse » → noms propres seuls masqués, reste « nom + mot
  d'adresse » et le complément brut de Passoires ; « Mineurs site assumés » → doublon de période et couleurs corrigés, restent le
  complément nettoyé dans les CSV (voulu) et les homonymes de Prospection ; CSP/SRI → exactitude vérifiable en ligne sur demande.
