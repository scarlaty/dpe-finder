// Pédagogie : glossaire, mode simple / détaillé (recommandation A5) et parcours guidé « J'ai une annonce ».
// Glossaire : définitions courtes affichées par un bouton « ? » (info-bulle accessible) aux endroits clés, et page glossaire.html
// (définitions complètes, une ancre par terme : tests/glossaire.test.js vérifie que chaque clé y a son ancre).
// Info-bulle : bouton natif (clavier, lecteurs d'écran) avec aria-expanded / aria-controls ; la définition est un élément voisin
// role="note" affiché au clic (Échap ou clic ailleurs la referme). Rien au survol seul : utilisable au toucher.

const GLOSSAIRE = {
  mediane: { terme: "Médiane", def: "Prix au m² qui partage les ventes en deux moitiés : la moitié s'est vendue moins cher, l'autre plus cher. Moins sensible aux ventes atypiques qu'une moyenne." },
  fourchette: { terme: "Fourchette 25–75 %", def: "Moitié centrale des ventes : un quart s'est vendu sous la borne basse, un quart au-dessus de la borne haute. Elle mesure la dispersion des prix, pas la marge d'erreur d'une estimation." },
  actualisee: { terme: "Médiane actualisée", def: "Médiane des prix ramenés au dernier trimestre connu avec l'indice des prix des logements anciens INSEE-Notaires de la zone la plus locale disponible, à défaut Province (hors Île-de-France) ou France. Ce n'est pas une prévision." },
  effectif: { terme: "Nombre effectif", def: "Nombre de ventes sur lequel une estimation pondérée repose réellement : (somme des poids)² ÷ somme des poids². Il est inférieur au nombre de ventes quand quelques ventes très proches pèsent beaucoup." },
  valeurVerte: { terme: "Valeur verte", def: "Écart de prix au m² observé entre logements de différentes étiquettes DPE (A–C, D–E, F–G). C'est une corrélation : âge, emplacement ou état des logements jouent aussi." },
  r2: { terme: "R² ajusté", def: "Part des écarts de loyers d'annonces expliquée par le modèle de la carte des loyers (0 à 1). Plus il est faible, plus la prédiction est incertaine." },
  iris: { terme: "IRIS (quartier)", def: "Quartier statistique de l'INSEE, d'environ 2 000 habitants. Seules les communes découpées (en général 5 000 habitants et plus) en comptent plusieurs ; les autres forment un seul IRIS." },
  dvf: { terme: "DVF", def: "Demandes de valeurs foncières : ventes immobilières publiées par la DGFiP (prix, date, surface), sans le nom des parties, avec environ six mois de décalage." },
};

let glossSeq = 0;
// Bouton « ? » + définition repliée (HTML). cle : clé de GLOSSAIRE ; inconnue → "".
function glossBtn(cle) {
  const g = GLOSSAIRE[cle];
  if (!g) return "";
  const id = `gl-${cle}-${++glossSeq}`;
  const e = s => String(s).replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  return `<span class="gl"><button type="button" class="gl-q" aria-expanded="false" aria-controls="${id}" aria-label="Définition : ${e(g.terme)}">?</button>`
    + `<span class="gl-pop" id="${id}" role="note" hidden><b>${e(g.terme)}</b> : ${e(g.def)} <a href="glossaire.html#${cle}" target="_blank" rel="noopener">Glossaire</a></span></span>`;
}

function glossFermer(sauf) {
  if (typeof document === "undefined") return;
  for (const b of document.querySelectorAll('.gl-q[aria-expanded="true"]')) {
    if (b === sauf) continue;
    b.setAttribute("aria-expanded", "false");
    const p = document.getElementById(b.getAttribute("aria-controls"));
    if (p) p.hidden = true;
  }
}
if (typeof document !== "undefined" && document.addEventListener) {
  // Délégation : les boutons sont créés par les vues (innerHTML) à tout moment.
  document.addEventListener("click", e => {
    const b = e.target.closest && e.target.closest(".gl-q");
    if (!b) { if (!(e.target.closest && e.target.closest(".gl-pop"))) glossFermer(null); return; }
    e.preventDefault(); e.stopPropagation(); // dans un en-tête triable : ne pas trier
    const p = document.getElementById(b.getAttribute("aria-controls")), ouvrir = b.getAttribute("aria-expanded") !== "true";
    glossFermer(b);
    b.setAttribute("aria-expanded", String(ouvrir));
    if (p) { p.hidden = !ouvrir; if (ouvrir) glossPlacer(b, p); }
  }, true);
  // Bulle placée en position fixe, bornée à l'écran : pas rognée par un tableau défilant (.ccmscroll) ni hors écran en 390 px.
  // Au défilement (page, tableau, ou ajustement automatique du navigateur) : la bulle suit son bouton ; refermée seulement si le
  // bouton sort de l'écran.
  const suivre = () => {
    const b = document.querySelector('.gl-q[aria-expanded="true"]'); if (!b) return;
    const p = document.getElementById(b.getAttribute("aria-controls")), r = b.getBoundingClientRect();
    if (!b.isConnected || r.bottom < 0 || r.top > (document.documentElement.clientHeight || window.innerHeight) || (!r.width && !r.height)) glossFermer(null);
    else if (p) glossPlacer(b, p);
  };
  window.addEventListener("scroll", suivre, { passive: true, capture: true });
  window.addEventListener("resize", suivre);
  document.addEventListener("keydown", e => {
    if (e.key !== "Escape") return;
    const ouvert = document.querySelector('.gl-q[aria-expanded="true"]');
    if (!ouvert) return;
    glossFermer(null);
    if (ouvert.isConnected) ouvert.focus();
  });
}
// Position fixe de la bulle : sous le bouton (au-dessus s'il n'y a pas la place), dans l'écran avec 16 px de marge latérale.
function glossPlacer(b, p) {
  // clientWidth plutôt qu'innerWidth : sur mobile, la fenêtre de mise en page s'élargit si un contenu déborde.
  const de = document.documentElement, r = b.getBoundingClientRect(), vw = de.clientWidth || window.innerWidth,
    vh = de.clientHeight || window.innerHeight, w = Math.min(300, vw - 32);
  Object.assign(p.style, { position: "fixed", width: w + "px", left: Math.max(16, Math.min(r.left, vw - w - 16)) + "px", right: "auto", top: "0px" });
  const h = p.offsetHeight, bas = r.bottom + 4;
  p.style.top = (bas + h > vh - 8 && r.top - h - 4 > 8 ? r.top - h - 4 : Math.min(bas, Math.max(8, vh - h - 8))) + "px";
}

// ---------------------------------------------------------------------------
// Mode simple (par défaut) / mode détaillé (recommandation A5)
// ---------------------------------------------------------------------------
// Mode simple : une seule estimation principale (fourchette unique) visible ; les détails statistiques (prix au m² du secteur et
// leurs fourchettes 25–75 %, nombre effectif, ventes écartées, repères du quartier, tableau des ventes, valeur verte détaillée)
// sont repliés dans des <details class="mdet"> nommés « Détails… », ouverts d'office en mode détaillé. Rien n'est supprimé : chaque
// bloc reste ouvrable au clavier (summary natif). Préférence du lecteur mémorisée dans le navigateur (localStorage, try/catch), pas
// dans l'URL : un lien partagé s'ouvre dans le mode de son destinataire (simple pour un nouveau venu).
const MODE_DETAIL_CLE = "dpef.modeDetaille";
// Lecture de la préférence : true seulement si "1" est mémorisé ; stockage absent, bloqué ou en erreur → mode simple.
function modeDetailleLire(stockage) {
  try {
    const st = stockage || (typeof localStorage !== "undefined" ? localStorage : null);
    return !!st && st.getItem(MODE_DETAIL_CLE) === "1";
  } catch { return false; }
}
let modeDetailleEtat = null;
function modeDetaille() { if (modeDetailleEtat == null) modeDetailleEtat = modeDetailleLire(); return modeDetailleEtat; }
// Attribut à placer sur un <details class="mdet"> au moment du rendu : " open" en mode détaillé.
// État choisi par le lecteur pour chaque clé de bloc (événement toggle) : conservé d'un rendu à l'autre, y compris pour les blocs
// remplis de façon asynchrone (verdict, repères) ; remis à zéro à chaque bascule de mode.
const mdetChoix = new Map();
function mdetOpen(k) { const v = k != null && mdetChoix.has(k) ? mdetChoix.get(k) : modeDetaille(); return v ? " open" : ""; }
// Bloc repliable « Détails… » (HTML). k : clé stable (état ouvert conservé d'un rendu à l'autre, mdetGarder) ; resume : libellé
// (texte brut, échappé ici) ; contenu : HTML déjà échappé.
function mdetHtml(k, resume, contenu) {
  const e = s => String(s).replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  return `<details class="mdet" data-k="${e(k)}"${mdetOpen(k)}><summary>${e(resume)}</summary>${contenu}</details>`;
}
// Avant de remplacer le contenu de el : mémorise les blocs « Détails » ouverts ou fermés par le lecteur, et le focus ; la fonction
// renvoyée les rétablit après le nouveau rendu (case « Déduire les dépendances », ajustement recalculé…).
function mdetGarder(el) {
  if (!el || !el.querySelectorAll) return () => {};
  const etat = new Map([...el.querySelectorAll("details.mdet[data-k]")].map(d => [d.dataset.k, d.open]));
  const a = typeof document !== "undefined" ? document.activeElement : null, focusId = a && el.contains(a) && a.id ? a.id : "";
  return () => {
    for (const d of el.querySelectorAll("details.mdet[data-k]")) if (etat.has(d.dataset.k)) d.open = etat.get(d.dataset.k);
    if (focusId) { const f = document.getElementById(focusId); if (f && el.contains(f)) f.focus({ preventScroll: true }); }
  };
}
function modeDetailleAppliquer() {
  if (typeof document === "undefined") return;
  const on = modeDetaille();
  if (document.body) document.body.dataset.detail = on ? "1" : "";
  for (const b of document.querySelectorAll(".mdet-bascule")) b.setAttribute("aria-pressed", String(on));
}
function modeDetailleSet(on) {
  modeDetailleEtat = !!on;
  try { localStorage.setItem(MODE_DETAIL_CLE, on ? "1" : "0"); } catch { /* stockage bloqué : préférence de la session seulement */ }
  modeDetailleAppliquer();
  if (typeof document !== "undefined") for (const d of document.querySelectorAll("details.mdet")) d.open = !!on;
  mdetChoix.clear();
}

// ---------------------------------------------------------------------------
// Parcours guidé « J'ai une annonce » : coller l'annonce → trouver le DPE → prix et verdict → rentabilité
// ---------------------------------------------------------------------------
// Bandeau (#parcours, sous le menu) qui enchaîne les vues existantes : il ne calcule rien, il indique l'étape et propose le bouton
// « Étape suivante » (recherche du formulaire, fiche la plus probable, onglet Marché de la fiche, vue Investir préremplie).
const PARCOURS_ETAPES = ["Coller l'annonce", "Trouver le DPE", "Prix et verdict", "Rentabilité"];
const PARCOURS_MASQUE_CLE = "dpef.parcoursMasque";
// État du parcours (pur). o : { vue ("dpe", "investir"…), annonce (texte collé non vide), recherche (une recherche a été lancée),
// nbRes (résultats affichés), fiche (n° de la fiche ouverte ou ""), onglet (onglet de la fiche), ficheParcours (fiche d'où vient
// la vue Investir), masque (invitation masquée par le lecteur) }
// → null (pas de bandeau) ou { etape (1 à 4), action: { type, libelle } | null, message }
function parcoursEtat(o) {
  o = o || {};
  if (o.vue === "dpe" && o.fiche) {
    if (!o.annonce) return null;
    return o.onglet === "marche"
      ? { etape: 3, action: { type: "investir", libelle: "Étape suivante : rentabilité" }, message: "Comparez le prix de l'annonce à l'estimation (verdict ci-dessous), puis passez à la rentabilité." }
      : { etape: 2, action: { type: "marche", libelle: "Étape suivante : prix et verdict" }, message: "Vérifiez que la fiche correspond bien au logement de l'annonce (adresse, surface, étiquettes)." };
  }
  if (o.vue === "dpe" && o.recherche) {
    if (!o.annonce) return null;
    return o.nbRes > 0
      ? { etape: 2, action: { type: "ouvrir", libelle: "Étape suivante : ouvrir la fiche la plus probable" }, message: "Les DPE sont classés du plus probable au moins probable." }
      : { etape: 2, action: null, message: "Aucun DPE trouvé pour l'instant : élargissez la recherche (bouton sous la carte) ou corrigez les valeurs lues dans l'annonce." };
  }
  if (o.vue === "dpe") {
    if (o.masque && !o.annonce) return null;
    return o.annonce
      ? { etape: 1, action: { type: "rechercher", libelle: "Étape suivante : trouver le DPE" }, message: "Vérifiez les valeurs lues dans l'annonce (conso, GES, surface, commune)." }
      : { etape: 1, action: { type: "coller", libelle: "Coller une annonce" }, message: "Copiez le texte d'une annonce (prix, surface, DPE, commune) et collez-le dans le formulaire : le site retrouve le DPE, estime le prix et la rentabilité." };
  }
  if (o.vue === "investir" && o.annonce && o.ficheParcours)
    return { etape: 4, action: { type: "fiche", libelle: "Revenir à la fiche" }, message: "Dernière étape : vérifiez le loyer, les charges, le financement et la fiscalité." };
  return null;
}
// Bandeau du parcours (HTML, pur). opts.href : lien de l'action « fiche ».
function parcoursHtml(et, opts = {}) {
  if (!et) return "";
  const e = s => String(s).replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  const etapes = PARCOURS_ETAPES.map((t, i) => {
    const n = i + 1, etat = n < et.etape ? "fait" : n === et.etape ? "cur" : "";
    return `<li class="${etat}"${etat === "cur" ? ` aria-current="step"` : ""}><span class="pc-n" aria-hidden="true">${n < et.etape ? "✓" : n}</span> ${e(t)}${etat === "fait" ? `<span class="sr"> (fait)</span>` : ""}</li>`;
  }).join("");
  const a = et.action;
  const bouton = !a ? "" : a.type === "investir" || a.type === "fiche"
    ? `<a class="btnlink pc-suite" data-pc="${e(a.type)}" href="${e(opts.href || "#/investir")}">${e(a.libelle)} →</a>`
    : `<button type="button" class="pc-suite" data-pc="${e(a.type)}">${e(a.libelle)}${a.type === "coller" ? "" : " →"}</button>`;
  const masquer = a && a.type === "coller" ? `<button type="button" class="sec pc-masquer" data-pc="masquer">Masquer le guide</button>` : "";
  return `<nav class="parcours" aria-label="Parcours guidé : j'ai une annonce"><p class="pc-titre"><b>J'ai une annonce</b> <span class="hint">· étape ${et.etape} sur ${PARCOURS_ETAPES.length}</span></p>`
    + `<ol class="pc-etapes">${etapes}</ol><p class="hint pc-msg">${e(et.message)}</p>${bouton || masquer ? `<div class="pc-act">${bouton}${masquer}</div>` : ""}</nav>`;
}
// Lien vers Investir préremplie : celui du bloc rendement de la fiche (js/investir.js, même logique), avec le prix de l'annonce
// à la place de l'estimation quand il est connu. base : href du bloc ("#/investir?…") ou "" ; prix : nombre ou null.
function parcoursLienInvestir(base, prix) {
  const b = /^#\/investir(?:\?|$)/.test(String(base || "")) ? String(base) : "#/investir";
  const i = b.indexOf("?"), q = new URLSearchParams(i >= 0 ? b.slice(i + 1) : "");
  if (Number(prix) > 0) q.set("prix", String(Math.round(Number(prix))));
  const t = q.toString();
  return "#/investir" + (t ? "?" + t : "");
}

const Parcours = { fiche: "" }; // fiche d'où la vue Investir a été ouverte pendant le parcours
function parcoursMasque() { try { return localStorage.getItem(PARCOURS_MASQUE_CLE) === "1"; } catch { return false; } }
// Prix de l'annonce pour la fiche ouverte : saisi dans le verdict, sinon lu dans le texte collé (js/verdict.js) ; null sinon.
function parcoursPrix(f) {
  if (!f || typeof VdS === "undefined") return null;
  if (VdS.prix.has(f.numero)) return VdS.prix.get(f.numero) || null;
  if (typeof verdictPrixAnnonce !== "function") return null;
  const lu = verdictPrixAnnonce(document.getElementById("annonce")?.value, f.r);
  return lu.coherent ? lu.compare : null;
}
// Met le bandeau à jour d'après l'état de l'application (vue, recherche, fiche, onglet) ; appelée au changement de hash, à la
// saisie de l'annonce et après chaque recherche (updateStatus, js/search.js).
function parcoursMaj() {
  const box = typeof document !== "undefined" && document.getElementById("parcours");
  if (!box) return;
  const vue = document.body.dataset.view || "dpe", f = typeof fiche !== "undefined" ? fiche : null;
  const st = typeof S !== "undefined" ? S : {};
  const et = parcoursEtat({ vue, annonce: !!document.getElementById("annonce")?.value.trim(), recherche: !!st.listHash,
    nbRes: (st.rows || []).length, fiche: f && !document.getElementById("detail")?.hidden ? f.numero : "", onglet: f ? f.tab : "",
    ficheParcours: Parcours.fiche, masque: parcoursMasque() });
  const t = et && et.action && et.action.type;
  const href = t === "fiche" && typeof Router !== "undefined" ? Router.ficheHash(Parcours.fiche, "marche")
    : t === "investir" && f ? parcoursLienInvestir(document.querySelector('#dRendement a[href^="#/investir"]')?.getAttribute("href") || "", parcoursPrix(f)) : "";
  const html = parcoursHtml(et, { href });
  if (box.dataset.html === html) return; // rien de changé : boutons conservés (focus)
  const focus = box.contains(document.activeElement) ? document.activeElement.dataset.pc || "" : null;
  box.dataset.html = html;
  box.innerHTML = html;
  box.hidden = !html;
  if (focus != null) (box.querySelector(`[data-pc="${focus}"]`) || box.querySelector(".pc-suite"))?.focus({ preventScroll: true });
}
if (typeof document !== "undefined" && document.addEventListener) {
  document.addEventListener("click", e => {
    if (!e.target.closest) return;
    if (e.target.closest(".mdet-bascule")) { modeDetailleSet(!modeDetaille()); return; }
    const box = document.getElementById("parcours");
    if (!box || !box.contains(e.target)) return;
    if (e.target.closest(".pc-masquer")) {
      try { localStorage.setItem(PARCOURS_MASQUE_CLE, "1"); } catch { /* préférence de la session seulement */ }
      parcoursMaj();
      document.getElementById("annonce")?.focus();
      return;
    }
    const a = e.target.closest(".pc-suite");
    if (!a) return;
    const t = a.dataset.pc, f = typeof fiche !== "undefined" ? fiche : null;
    if (t === "coller") {
      const ta = document.getElementById("annonce");
      if (ta) { ta.scrollIntoView({ block: "center" }); ta.focus({ preventScroll: true }); }
    } else if (t === "rechercher") {
      const form = document.getElementById("f");
      // Soumission interceptée par js/search.js seulement une fois son gestionnaire branché (sinon : rechargement avec ?loc=…).
      if (!recherchePrete()) return;
      if (form && form.requestSubmit) form.requestSubmit(); else document.getElementById("go")?.click();
    } else if (t === "ouvrir") {
      const tr = document.querySelector("#res tbody tr[data-num]"); // première ligne affichée (tri par probabilité par défaut)
      if (tr && typeof Router !== "undefined") Router.openBien(tr.dataset.num);
    } else if (t === "marche" && f && typeof Router !== "undefined") {
      Router.openBien(f.numero, "marche");
    } else if (t === "investir" && f) {
      Parcours.fiche = f.numero; // le lien suit ensuite son cours (href mis à jour avant la navigation)
      a.href = parcoursLienInvestir(document.querySelector('#dRendement a[href^="#/investir"]')?.getAttribute("href") || "", parcoursPrix(f));
    }
  });
  document.addEventListener("input", e => { if (e.target && e.target.id === "annonce") parcoursMaj(); });
  // toggle ne remonte pas : écoute en capture. Seuls les changements contraires au mode sont retenus comme choix du lecteur.
  document.addEventListener("toggle", e => {
    const d = e.target;
    if (d && d.matches && d.matches("details.mdet[data-k]")) { if (d.open === modeDetaille()) mdetChoix.delete(d.dataset.k); else mdetChoix.set(d.dataset.k, d.open); }
  }, true);
  window.addEventListener("hashchange", () => {
    if (!/^#\/(bien|investir)/.test(location.hash)) Parcours.fiche = ""; // parcours quitté : la fiche d'origine est oubliée
    setTimeout(parcoursMaj, 0); // après route() (js/router.js), qui met la vue à jour
  });
  document.addEventListener("DOMContentLoaded", () => { modeDetailleAppliquer(); setTimeout(parcoursMaj, 0); });
  // Tous les scripts exécutés (ou en échec) : sans soumission branchée, le bouton grisé reçoit une explication.
  window.addEventListener("load", () => chargementVerifier(document, recherchePrete()));
}

// Soumission du formulaire de recherche branchée par js/search.js (drapeau posé à la réactivation du bouton #go).
function recherchePrete() { return typeof window !== "undefined" && window.srchPret === true; }
const CHARGEMENT_INCOMPLET = "Le site n'a pas pu se charger complètement ; rechargez la page.";
// Au « load » : si js/search.js n'a pas atteint la réactivation du bouton (script en échec, ex. CDN bloqué → proj4 absent), le
// résumé du formulaire (#f-resume) l'explique (role="alert"). → true si le message est affiché.
function chargementVerifier(doc, pret) {
  if (pret || !doc) return false;
  const go = doc.getElementById("go"), r = doc.getElementById("f-resume");
  if (!go || !go.disabled || !r) return false;
  r.setAttribute("role", "alert");
  r.textContent = CHARGEMENT_INCOMPLET;
  return true;
}

if (typeof module !== "undefined") module.exports = { GLOSSAIRE, glossBtn, MODE_DETAIL_CLE, modeDetailleLire, mdetHtml, parcoursEtat, parcoursHtml,
  parcoursLienInvestir, PARCOURS_ETAPES, chargementVerifier, CHARGEMENT_INCOMPLET };
