// ---------------------------------------------------------------------------
// Accueil de la vue « Retrouver un DPE » : affiché tant qu'aucun critère n'est dans le lien et qu'aucune recherche n'est lancée
// (body[data-accueil="1"], posé dans index.html pour éviter l'affichage furtif du formulaire, puis tenu à jour par js/router.js).
// Le bloc Annonce du formulaire (#annonce, #example) sert de zone de collage ; « Retrouver le DPE » lit l'annonce puis lance la
// recherche ; le formulaire complet, la carte et les résultats reviennent dès la première recherche ou par « Saisir les critères à
// la main ». Le bandeau du parcours guidé est masqué sur l'accueil (l'accueil tient lieu d'étape 1) : css/accueil.css.
// ---------------------------------------------------------------------------
function accueilActif() { return document.body.dataset.accueil === "1"; }
// on : accueil affiché ; false : formulaire complet, carte et résultats. La carte, mesurée masquée, est recalculée aussitôt
// (avant tout ajustement aux résultats).
// saisie : formulaire ouvert depuis l'accueil sans recherche lancée (« Saisir les critères à la main », annonce sans localisation) ;
// body[data-saisie="1"] affiche alors « ← Retour à l'accueil » en tête du formulaire. Tout autre appel (routeur : recherche lancée,
// autre vue, retour à l'accueil) le retire.
function accueilAfficher(on, saisie) {
  const avant = accueilActif();
  document.body.dataset.accueil = on ? "1" : "";
  document.body.dataset.saisie = !on && saisie ? "1" : "";
  if (avant && !on && typeof map !== "undefined" && map) map.invalidateSize();
}
// Champ à l'écran puis focus (défilement immédiat : pas d'animation imposée).
function accueilFocus(el) {
  if (!el) return;
  el.scrollIntoView({ block:"center" });
  el.focus({ preventScroll:true });
}

// « Retrouver le DPE » : lecture de l'annonce (fillFromAnnonce, js/search.js) puis recherche ; rien de reconnu : on reste sur
// l'accueil avec le message. Erreurs de saisie (localisation absente…) : affichées sous les champs du formulaire, rendu visible.
function accueilRetrouver() {
  const n = fillFromAnnonce();
  if (!n) { accueilFocus($("#annonce")); return; }
  accueilAfficher(false, true); // recherche lancée ci-dessous : le routeur retire aussitôt le retour
  // Le bouton masqué perdrait le focus : il passe à « Rechercher » (comme une recherche lancée depuis le formulaire) ; une erreur
  // de saisie le déplace ensuite sur le champ concerné. Le message de lecture ne renvoie plus au bouton disparu.
  $("#go").focus({ preventScroll:true });
  const msg = $("#annonceMsg");
  msg.textContent = msg.textContent.replace(" : lancez « Retrouver le DPE ».", " — vérifiez.");
  if (!recherchePrete()) return;
  if (form.requestSubmit) form.requestSubmit(); else $("#go").click();
}
// « Saisir les critères à la main » : formulaire complet, focus sur la localisation.
function accueilManuel() {
  accueilAfficher(false, true);
  if (typeof parcoursMaj === "function") parcoursMaj();
  accueilFocus($("#f-loc"));
}
// « ← Retour à l'accueil » (en tête du formulaire, sans recherche lancée) : retour à l'accueil, focus sur la zone de collage.
// L'adresse ne change pas (#/dpe sans critère, déjà l'accueil pour le routeur) : ni entrée d'historique, ni rechargement ; la saisie
// en cours reste dans le formulaire (masqué), retrouvée par « Saisir les critères à la main ».
function accueilRetour() {
  if (document.body.dataset.saisie !== "1") return;
  accueilAfficher(true);
  if (typeof parcoursMaj === "function") parcoursMaj();
  window.scrollTo(0, 0);
  accueilFocus($("#annonce"));
}

$("#accGo")?.addEventListener("click", accueilRetrouver);
$("#accManuel")?.addEventListener("click", accueilManuel);
$("#accRetour")?.addEventListener("click", accueilRetour);
// Exemple : focus sur « Essayer avec un exemple », qui reste visible dans le formulaire (la carte d'exemple disparaît).
$("#accExBtn")?.addEventListener("click", () => { const b = $("#example"); b.focus({ preventScroll:true }); b.click(); });
// Carte « Retrouver le DPE » : ramène à la zone de collage (déjà sur #/dpe : pas de navigation).
$('#accOutils a[data-acc="coller"]')?.addEventListener("click", e => { e.preventDefault(); accueilFocus($("#annonce")); });
// Scripts en échec (recherche non branchée) : le formulaire reprend sa place pour afficher le message de chargement incomplet.
window.addEventListener("load", () => { if (!recherchePrete()) accueilAfficher(false); });
