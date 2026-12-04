// ---------------------------------------------------------------------------
// Amorce : premier script de la page (defer, en tête de <head>), exécuté dès la fin de l'analyse du document, sans attendre les
// scripts qui le suivent (CDN compris ; seules les feuilles de style qui le précèdent peuvent le retarder). Le contenu principal
// reste masqué (css/accueil.css, body:not([data-route-pret])) jusqu'à ce que la vue soit connue, pour qu'un lien direct (#/bien/…,
// #/dpe?critères, #/estimer?…) n'affiche jamais l'accueil, même un instant :
//   - accueil (aucun hash, #/, #/dpe sans critère) : affiché tout de suite (data-route-pret posé ici, l'accueil est l'état par
//     défaut d'index.html) ;
//   - lien direct : l'accueil est retiré (data-accueil vide), la vue probable posée (data-view, data-fiche, comme js/router.js),
//     main marqué aria-busy ; le contenu attend le routeur (route()). Si un script échoue, la CSS le rend visible au bout de 8 s,
//     déjà dans la bonne vue.
//   Autres adresses qui finissent sur l'accueil (#/dpe?elargi=1, critères sans localisation, hash inconnu) : traitées comme liens
//   directs, l'accueil vient après le routeur (jamais d'affichage furtif, seulement un léger délai).
// Sans JavaScript : <noscript> d'index.html. Aucune déclaration globale (portée partagée : tests/globaux.test.js).
// ---------------------------------------------------------------------------
(function () {
  var b = document.body, h = location.hash;
  if (!b) return;
  if (/^(?:#\/?(?:dpe\??)?)?$/.test(h)) { b.setAttribute("data-route-pret", "1"); return; }
  b.setAttribute("data-accueil", "");
  var m = /^#\/(dpe|bien|favoris|comparer|estimer|investir|commune|communes|prospection)(?:[/?]|$)/.exec(h);
  if (m) {
    b.setAttribute("data-view", m[1] === "bien" ? "dpe" : m[1]);
    if (m[1] === "bien") b.setAttribute("data-fiche", "1");
  }
  var main = document.querySelector("main");
  if (main) main.setAttribute("aria-busy", "true");
})();
