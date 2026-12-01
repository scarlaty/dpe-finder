# Extension : badges « position vs marché » dans les pages de résultats

Branche `feature/ext-badges-listes`. À reporter dans README.md et ROADMAP.md lors de la fusion (non modifiés ici).

## Fonctionnalité

Sur une page de résultats de recherche immobilière Leboncoin (`/recherche` sans catégorie ou catégorie 9, `/c/ventes_immobilieres…`,
`/cl/ventes_immobilieres…`) ou SeLoger (`/classified-search`, `/list.htm`,
`/immobilier/achat/…`) affichée par l'utilisateur, chaque annonce de vente reçoit sous sa carte :

- un badge **marché** : prix au m² comparé aux ventes DVF de la commune, avec la référence et le verdict du panneau (`mkVerdict`,
  `verdictCalcul` du site) : « sous le marché −12 % », « dans la fourchette », « au-dessus +8 % » (écart à la médiane) ou
  « données insuffisantes ». Ajustement selon l'étiquette DPE seulement si elle figure dans les données de la liste ;
- un badge **historique** si l'annonce est dans l'historique local : « suivie », « baisse −5 000 € depuis le … », ou « vue sous une
  autre annonce » (empreinte DPE forte).

Infobulle (`title`) et texte réservé aux lecteurs d'écran : base de comparaison (commune entière, médiane et moitié centrale DVF,
pas une expertise). Option « Badges dans les résultats de recherche » dans le menu, activée par défaut, appliquée sans rechargement.

Fichiers : `extension/content/liste.js` (pur), `extension/content/badges.js` (DOM), ajouts dans `bg.js` (message `histoListe`,
préférence `badges`), `store.js` (`stListe`, lecture seule), `manifest.json` (deux scripts de contenu, matches inchangés), menu.

## Garanties

- Lecture de la page affichée seulement : `__NEXT_DATA__` (Leboncoin `searchData.ads`), `__UFRN_FETCHER__` (SeLoger
  `classifiedsData`), et les cartes affichées. Aucune requête vers les portails ; agrégats via le service worker (cache existant).
- Rattachement par l'id du lien de la carte ; carte à plusieurs annonces ou aux identifiants contradictoires (SeLoger : lien, id de
  la carte, données) non annotée ; carte réutilisée pour une autre annonce : badge refait ; résultat tardif ignoré si la carte a changé.
- 12 communes au plus par page, une résolution par commune, 4 requêtes en parallèle au plus ; 300 cartes au plus ; un parcours
  toutes les 500 ms au plus (`MutationObserver`) ; historique interrogé par lots de 100.
- Shadow DOM fermé, `textContent` uniquement ; l'historique n'est jamais modifié par une page de résultats.

## Revue indépendante (appliquée)

Constats corrigés : carte réutilisée sur place (observation de `href`, `id` et des textes, revérification avant affichage) ;
plus d'écoute du stockage dans les pages (le service worker prévient les onglets du changement d'option) ; écritures du cache des
communes et des préférences sérialisées, réponses de geo.api.gouv.fr gardées en mémoire (1 h) ; première insertion après le
chargement de la page ; hôtes déconnectés oubliés ; données intégrées analysées une fois par `<script>` ; pages surveillées
restreintes à l'immobilier ; quota de communes compté par commune distincte ; libellé d'un `<article>` carte ; course de la
préférence ; accessibilité (texte court pour lecteurs d'écran, détail en infobulle) ; surfaces à séparateur de milliers.
Non corrigés : thème sombre suivant le système et non la page (NIT) ; insertion dans les cartes non vérifiée sur les vraies pages.

## Limites et incertitudes

- Formats vérifiés dans des parseurs open source (2026), pas sur des pages capturées : fixtures synthétiques. Leboncoin : sources
  concordantes. SeLoger : chemin `__UFRN_FETCHER__` et attributs `data-testid` moins sûrs ; ancienne forme compressée (LZ-string)
  non lue (repli sur les cartes). Les clés `rawData.surface.main`, `energyClass` des listes SeLoger ne sont pas garanties.
- Repli sur l'affichage : prix, surface, type et code postal exigés, sinon « données insuffisantes ». Le DPE n'est pas lu dans les
  cartes (pas d'ajustement).
- « Vue sous une autre annonce » suppose consommation et émissions dans la liste : en pratique impossible aujourd'hui (code gardé
  pour le jour où une liste les fournirait).
- SeLoger, pages suivantes (hors données intégrées) : carte au lien ancien format + id nouveau format non annotée.
- Badges insérés dans les cartes React des portails après le chargement : risque d'interférence avec l'hydratation ou la mise en
  page non vérifié sur de vraies pages.
- Au-delà de 12 communes sur une page : « données insuffisantes » (limite de requêtes).
- L'essai navigateur interroge réellement geo.api.gouv.fr et les agrégats du site (comme l'essai existant).

## Suites possibles

- Capturer (anonymiser) de vraies pages de résultats pour remplacer les fixtures synthétiques.
- Cache persistant (storage) des réponses geo.api.gouv.fr ; aujourd'hui en mémoire du service worker seulement.
- Essai sur de vraies pages Leboncoin et SeLoger (console sans erreur d'hydratation, mise en page intacte).
- Lire l'étiquette DPE affichée sur les cartes (si les portails l'y montrent) pour l'ajustement.
- Essai manuel sous Firefox.
