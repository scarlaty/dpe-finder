// ---------------------------------------------------------------------------
// Routeur : l'état de la vue vit dans le hash de l'URL (lien partageable, Précédent/Suivant).
//   #/dpe?loc=69003&conso=250   recherche (formulaire rempli puis lancée)
//   #/dpe?adr=…&lat=…&lon=…&rayon=300   recherche autour d'une adresse (seule ou avec loc ; js/search.js, srchGeoClean)
//   #/dpe?…&elargi=<n>          recherche élargie automatiquement : critères d'origine + index d'étape de wideningPlan
//   #/bien/<numero_dpe>[/<onglet>]  fiche d'un DPE (onglet : bien par défaut, photos, marche, risques…)
//   #/favoris                   favoris et recherches enregistrées
//   #/comparer?ids=a,b,c        comparateur de 2 à 4 biens (rechargés depuis l'API par numéro)
//   #/estimer?…                 estimation sans DPE (js/estimer.js)
//   #/investir?…                loyers et rendement (js/investir.js)
//   #/prospection?…             DPE récents d'un secteur (js/prospection.js)
//   #/commune?insee=…           marché de la commune, valeur verte, passoires (js/commune.js, js/passoires.js)
//   #/communes?epci=…&insee=…   comparateur de communes, rattaché à l'onglet Commune (js/comparateur-communes.js)
// ---------------------------------------------------------------------------
// Onglets : seuls ceux marqués visible s'affichent. sub : sous-titre du bandeau (le titre principal reste « DPE Finder »).
// (L'ancien onglet « historique », invisible et sans route, a été retiré : l'historique vit dans la fiche, #/bien/<n°>/historique.)
const APP_NAME = "DPE Finder";
const TABS = [
  { id:"dpe", label:"Retrouver un DPE", hash:"#/dpe", visible:true,
    sub:"Retrouver le DPE d'une annonce dans la base ADEME « DPE Logements existants (depuis juillet 2021) »." },
  { id:"estimer", label:"Estimer", hash:"#/estimer", visible:true, sub:"Estimer un bien sans DPE à partir des ventes DVF voisines." },
  { id:"investir", label:"Investir", hash:"#/investir", visible:true, sub:"Loyer estimé et rendement locatif d'un bien." },
  { id:"commune", label:"Commune", hash:"#/commune", visible:true, sub:"Marché immobilier d'une commune, valeur verte et passoires énergétiques." },
  { id:"communes", label:"Comparer les communes", hash:"#/communes", visible:true, sub:"Prix au m² de plusieurs communes côte à côte (ventes DVF)." },
  { id:"prospection", label:"Prospection", hash:"#/prospection", visible:true, pro:true, sub:"DPE récents d'un secteur, sur carte et en tableau." },
  { id:"favoris", label:"Favoris", hash:"#/favoris", visible:true, sub:"Favoris, recherches enregistrées, comparateur et sauvegarde de vos données." },
];
// « Outils pro » : outils professionnels qui listent des logements identifiables (adresse + DPE, donnée personnelle indirecte au
// sens du RGPD), regroupés derrière un menu plutôt que mis au même rang que les onglets grand public. Routes inchangées :
// #/prospection, et le bloc Passoires de la vue Commune (#/commune?…&passoires=1 l'ouvre et l'amène à l'écran).
const OUTILS_PRO = [
  { id:"prospection", label:"Prospection", desc:"DPE récents d'un secteur, sur carte et en tableau", hash:"#/prospection" },
  { id:"passoires", label:"Passoires", desc:"Logements F et G d'une commune (vue Commune)", hash:"#/commune?passoires=1" },
];
// Lien « Passoires » : la dernière commune consultée (Router.lastHash.commune) avec passoires=1, sinon la vue Commune vide.
function lienPassoires(dernier) {
  const h = /^#\/commune(?:\?|$)/.test(String(dernier || "")) ? String(dernier) : "#/commune";
  const i = h.indexOf("?"), q = new URLSearchParams(i >= 0 ? h.slice(i + 1) : "");
  q.set("passoires", "1");
  return "#/commune?" + q;
}
// Vue d'un onglet autonome (Estimer, Investir, Prospection) : la fonction de route vit dans son module (js/estimer.js…).
// Module absent ou en échec de chargement : message dans le volet plutôt qu'une page blanche.
// Titre de la page (onglet du navigateur, historique) : « <vue précise> — DPE Finder ». Les vues le précisent une fois les données
// chargées (fiche : adresse ; commune : nom). Les impressions le remplacent temporairement (js/export.js, js/estimer.js).
const VIEW_TITLES = { comparer:"Comparateur de biens", communes:"Comparer les communes" };
const pageTitle = (...parts) => [...parts.map(p => String(p ?? "").trim()).filter(Boolean), APP_NAME].join(" — ");
function setPageTitle(...parts) { if (typeof document !== "undefined") document.title = pageTitle(...parts); }
function routeVue(fnName, viewId, query) {
  const fn = typeof window !== "undefined" ? window[fnName] : null;
  if (typeof fn === "function") return fn(query || "");
  const el = document.getElementById(viewId);
  if (el) el.innerHTML = `<p class="hint">Ce module n'a pas pu être chargé. Rechargez la page.</p>`;
}
const ROUTES = [
  { tab:"dpe", re:/^#\/dpe(?:\?(.*))?$/, run:(m, force) => routeDpe(m[1] || "", force) },
  { tab:"dpe", re:/^#\/bien\/([^/?]+)(?:\/([^/?]+))?$/, run:m => {
    let num;
    try { num = decodeURIComponent(m[1]); }
    catch { history.replaceState(null, "", "#/dpe"); return route(); } // hash malformé
    return routeBien(num, m[2]);
  } },
  { tab:"favoris", view:"favoris", re:/^#\/favoris$/, run:() => routeFavoris() },
  { tab:"favoris", view:"comparer", re:/^#\/comparer(?:\?(.*))?$/, run:m => routeComparer(m[1] || "") },
  { tab:"estimer", re:/^#\/estimer(?:\?(.*))?$/, run:m => routeVue("routeEstimer", "estView", m[1]) },
  { tab:"investir", re:/^#\/investir(?:\?(.*))?$/, run:m => routeVue("routeInvestir", "invView", m[1]) },
  { tab:"commune", re:/^#\/commune(?:\?(.*))?$/, run:m => routeVue("routeCommune", "comView", m[1]) },
  { tab:"communes", view:"communes", re:/^#\/communes(?:\?(.*))?$/, run:m => routeVue("routeComparateurCommunes", "ccmView", m[1]) },
  { tab:"prospection", re:/^#\/prospection(?:\?(.*))?$/, run:m => routeVue("routeProspection", "proView", m[1]) },
];

const Router = {
  // Champs non vides du formulaire (tolérances omises si elles valent leur défaut) → #/dpe?…
  hashFor(d, extra) {
    const p = new URLSearchParams();
    for (const [k, v] of Object.entries(d)) {
      if (v === "" || v == null) continue;
      if (k.endsWith("Tol") && form.elements[k]?.defaultValue === String(v)) continue;
      p.set(k, v);
    }
    if (extra) for (const [k, v] of Object.entries(extra)) p.set(k, v);
    const q = p.toString();
    return "#/dpe" + (q ? "?" + q : "");
  },
  // force : relancer la vue même si le hash est identique (ex. bouton Rechercher).
  navigate(hash, force) {
    if (location.hash !== hash) location.hash = hash; // déclenche hashchange → route()
    else if (force) route(true);
  },
  ficheHash(numero, tab) { return "#/bien/" + encodeURIComponent(numero) + (tab && tab !== "bien" ? "/" + tab : ""); },
  openBien(numero, tab) { Router.navigate(Router.ficheHash(numero, tab)); },
  // Fiche ouverte depuis une vue autonome (Prospection…) : « Retour » ramène à cette vue plutôt qu'à la liste DPE.
  backToList() { Router.navigate(Router.origin || S.listHash || "#/dpe"); },
  origin:null,      // hash de la vue d'où la fiche a été ouverte (null : liste DPE)
  lastHash:{},      // dernier hash de chaque vue autonome, pour que son onglet retrouve la saisie et les résultats
};

function route(force) {
  const hash = location.hash || "#/dpe";
  for (const r of ROUTES) {
    const m = hash.match(r.re);
    if (m) {
      // Vue décidée : le contenu principal, masqué depuis le chargement (js/amorce.js, css/accueil.css), peut s'afficher. Posé
      // AVANT la vue : une vue qui met le focus sur son titre (Favoris, Estimer…) doit le trouver focalisable (visibility:hidden
      // l'interdirait). Aucun rendu intermédiaire n'a lieu dans la tâche courante : accueil, data-view et vue sont décidés ensemble
      // (routeDpe et routeBien tranchent l'accueil avant leur premier await). Posé en tête : une exception plus bas ne laisse pas
      // la page masquée.
      document.body.dataset.routePret = "1";
      document.querySelector("main")?.removeAttribute("aria-busy");
      navMenu(false); // menu replié (mobile) refermé : la vue choisie s'affiche dessous
      markTab(r.tab); setView(r.view || r.tab);
      const t = TABS.find(x => x.id === r.tab);
      // Fiche ouverte (#/bien/…) : sur mobile, la fiche passe avant le formulaire (css/a11y.css, body[data-fiche]).
      document.body.dataset.fiche = /^#\/bien\//.test(hash) ? "1" : "";
      document.body.classList.remove("form-ouvert");
      // Accueil (js/accueil.js) : décidé par routeDpe pour #/dpe (avec ou sans critères) ; toute autre vue le retire.
      if (!/^#\/dpe(?:\?|$)/.test(hash)) accueil(false);
      setPageTitle(VIEW_TITLES[r.view] || (/^#\/bien\//.test(hash) ? "Fiche DPE" : t ? t.label : "")); // titre d'onglet et d'historique
      const sub = document.getElementById("subtitle");
      if (sub && t && t.sub) sub.textContent = t.sub;
      return r.run(m, force);
    }
  }
  history.replaceState(null, "", "#/dpe"); // hash inconnu : remplace l'entrée d'historique au lieu de la piéger
  route();
}

// Vue affichée : « dpe » (formulaire + résultats + fiche) ou « favoris » / « comparer » (volet #favView).
function setView(v) {
  const prev = document.body.dataset.view;
  document.body.dataset.view = v;
  if (v === "dpe" && prev && prev !== "dpe") setTimeout(() => { map.invalidateSize(); if (satmap) satmap.invalidateSize(); }, 0); // cartes mesurées une fois visibles
}
function routeFavoris() {
  renderFavoris();
  if (typeof SavUI !== "undefined" && SavUI.goto) { SavUI.goto = false; savFocusBloc(); return; } // lien « mes données » du pied de page
  window.scrollTo(0, 0);
  $("#favTitle")?.focus({ preventScroll:true });
}
async function routeComparer(query) {
  await renderComparateur(query);
  window.scrollTo(0, 0);
  $("#favTitle")?.focus({ preventScroll:true });
}

// Accueil de la vue « Retrouver un DPE » (js/accueil.js) : affiché sans critère ni résultat, retiré dès qu'une recherche est lancée.
// js/accueil.js absent ou en échec : l'attribut est tenu ici (sinon l'accueil, posé par défaut dans index.html, masquerait les résultats).
const accueil = on => { if (typeof accueilAfficher === "function") accueilAfficher(on); else document.body.dataset.accueil = on ? "1" : ""; };
async function routeDpe(query, force) {
  // Retour depuis une fiche vers la liste déjà chargée : pas de nouvelle requête.
  if (!force && S.listHash && S.listHash === location.hash) {
    accueil(false);
    ++S.token; busy(false); // invalide toute requête en vol (recherche, élargissement, « Charger plus »)
    if (S.d) fillForm(S.d); // le formulaire peut contenir une saisie abandonnée (recherche annulée)
    closeDetail(true);
    updateStatus();
    return;
  }
  // Le hash porte les critères d'ORIGINE ; « elargi=n » rejoue l'étape n du plan d'élargissement.
  const params = Object.fromEntries(new URLSearchParams(query));
  const n = parseInt(params.elargi, 10);
  delete params.elargi;
  fillForm(params);
  const orig = formData();
  if (!orig.loc && !orig.numero && !orig.lat) { resetResults(); accueil(true); return; }
  accueil(false);
  const step = n >= 1 ? wideningPlan(orig)[n - 1] : null;
  if (!step && "elargi" in Object.fromEntries(new URLSearchParams(query))) {
    // elargi hors plage : on relance la recherche d'origine et on normalise le hash (sans elargi)
    const q = new URLSearchParams(query); q.delete("elargi");
    history.replaceState(null, "", "#/dpe" + (q.toString() ? "?" + q : ""));
  }
  if (step) {
    fillForm(step.d); // le formulaire montre ce qui est réellement recherché
    await runSearch(step.d, location.hash, { dScore:orig, note:widenNote(step) });
    return;
  }
  await runSearch(orig, location.hash);
}

async function routeBien(num, tab) {
  const hash = location.hash;
  if (tab && !FICHE_TABS.some(t => t.id === tab)) { // onglet inconnu : on revient à la forme canonique
    history.replaceState(null, "", Router.ficheHash(num));
    tab = "bien";
  }
  tab = tab || "bien";
  const row = S.rows.find(r => r.numero_dpe === num);
  if (row) {
    if (busyNow()) { ++S.token; busy(false); updateStatus(); } // une requête en vol fermerait la fiche à son retour
    if (fiche && S.sel === num) selectTab(tab); else showDetail(row, tab);
    return;
  }
  fillForm({ numero:num });
  await runSearch(formData(), Router.hashFor({ numero:num }));
  if (location.hash !== hash) return; // l'utilisateur a navigué ailleurs pendant la recherche
  const found = S.rows.find(r => r.numero_dpe === num);
  if (found) showDetail(found, tab);
}

// Menu principal : onglets grand public, puis le menu « Outils pro » (bouton de divulgation, aria-expanded), placé avant Favoris.
function tabsHtml() {
  const lien = t => `<a href="${t.hash}" data-tab="${t.id}">${esc(t.label)}</a>`;
  const vis = TABS.filter(t => t.visible && !t.pro), fav = vis.filter(t => t.id === "favoris"), autres = vis.filter(t => t.id !== "favoris");
  const pro = `<div class="tabpro"><button type="button" id="proMenuBtn" aria-expanded="false" aria-controls="proMenu">Outils pro <span aria-hidden="true">▾</span></button>`
    + `<ul id="proMenu" class="promenu" hidden>${OUTILS_PRO.map(o => `<li><a href="${o.hash}" ${o.id === "passoires" ? `data-pro="passoires"` : `data-tab="${o.id}"`}>${esc(o.label)}<span class="hint">${esc(o.desc)}</span></a></li>`).join("")}`
    + `<li class="hint pronote">Outils destinés aux professionnels : ils listent des logements identifiables (adresse et DPE). Usage soumis au RGPD (information des personnes, droit d'opposition).</li></ul></div>`;
  return autres.map(lien).join("") + pro + fav.map(lien).join("");
}
function renderTabs() {
  $("#tabs").innerHTML = tabsHtml();
  if (typeof favUpdateBadge === "function") favUpdateBadge(); // badge « nouveaux DPE » (les comptes peuvent être déjà arrivés)
}
function proMenu(ouvrir, focusBouton) {
  const b = $("#proMenuBtn"), m = $("#proMenu"); if (!b || !m) return;
  b.setAttribute("aria-expanded", String(ouvrir));
  m.hidden = !ouvrir;
  if (!ouvrir && focusBouton) b.focus();
}
// Menu replié (tablette et mobile, ≤ 900 px) : bouton de divulgation « Menu » (aria-expanded, aria-controls="tabs") qui déplie les
// onglets en liste verticale sous l'en-tête (css/a11y.css, header.nav-repliable / .nav-ouverte). Une seule ligne d'en-tête ; le
// menu « Outils pro » s'y déplie dans le flux (jamais rogné). Grand écran : bouton masqué, onglets en ligne comme avant.
function navMenu(ouvrir, focusBouton) {
  const b = $("#navBtn"), h = b && b.closest("header"); if (!b || !h) return;
  const etaitOuvert = b.getAttribute("aria-expanded") === "true";
  b.setAttribute("aria-expanded", String(ouvrir));
  h.classList.toggle("nav-ouverte", ouvrir);
  if (ouvrir) return;
  proMenu(false);
  // Focus dans la liste qui disparaît (lien choisi au clavier) : rendu au bouton, tant qu'il est affiché (mobile). La vue ouverte
  // peut ensuite le placer sur son titre.
  const dansListe = document.activeElement && $("#tabs").contains(document.activeElement);
  if (focusBouton || (etaitOuvert && dansListe && b.offsetParent !== null)) b.focus();
}
function navInit() {
  const b = $("#navBtn"), h = b && b.closest("header"); if (!b || !h) return;
  b.hidden = false; h.classList.add("nav-repliable"); // onglets repliés seulement une fois le bouton branché
  b.addEventListener("click", () => navMenu(b.getAttribute("aria-expanded") !== "true"));
  // Échap : referme d'abord « Outils pro » (gestionnaire de #tabs), sinon le menu, focus rendu au bouton.
  h.addEventListener("keydown", e => {
    if (e.key !== "Escape" || e.defaultPrevented || b.getAttribute("aria-expanded") !== "true" || b.offsetParent === null) return;
    e.preventDefault(); navMenu(false, true);
  });
  // Clic hors de l'en-tête : menu refermé (le focus reste où il est). click plutôt que pointerdown : le menu est dans le flux, le
  // refermer dès l'appui déplacerait le contenu sous le doigt et ferait manquer la cible visée.
  document.addEventListener("click", e => { if (e.target.closest && !e.target.closest("header")) navMenu(false); });
  // Passage en grand écran menu ouvert : refermé (sinon retrouvé ouvert au retour en mobile, Échap capté par un bouton masqué).
  const mq = window.matchMedia && window.matchMedia("(max-width:900px)");
  if (mq && mq.addEventListener) mq.addEventListener("change", e => { if (!e.matches) navMenu(false); });
}
// L'onglet « Retrouver un DPE » ramène à la liste en cours (sans effacer formulaire ni résultats).
$("#tabs").addEventListener("click", e => {
  if (e.target.closest("#proMenuBtn")) { proMenu($("#proMenuBtn").getAttribute("aria-expanded") !== "true"); return; }
  const p = e.target.closest("a[data-pro]");
  if (p) { // commune affichée, sinon la dernière consultée
    e.preventDefault(); proMenu(false); navMenu(false);
    // Vue Commune affichée : hash remplacé (pas d'entrée d'historique en double, passoires=1 étant aussitôt retiré), vue relancée.
    if (vueOf(location.hash) === "commune") { history.replaceState(null, "", lienPassoires(location.hash)); route(true); }
    else Router.navigate(lienPassoires(Router.lastHash.commune));
    return;
  }
  const a = e.target.closest("a[data-tab]");
  if (!a) return;
  proMenu(false); navMenu(false); // même vue (aucun hashchange) : le menu replié se referme aussi
  const t = a.dataset.tab;
  // « Retrouver un DPE » depuis la saisie à la main (déjà sur #/dpe, aucune recherche) : pas de hashchange, retour à l'accueil
  // comme depuis une autre vue (js/accueil.js).
  if (t === "dpe" && !S.listHash && document.body.dataset.saisie === "1" && typeof accueilRetour === "function") { e.preventDefault(); accueilRetour(); return; }
  const last = t === "dpe" ? S.listHash : Router.lastHash[t];
  if (last) { e.preventDefault(); Router.navigate(last); }
});
// Échap referme le menu (focus rendu au bouton) ; clic ou focus hors du menu : refermé.
$("#tabs").addEventListener("keydown", e => {
  if (e.key === "Escape" && $("#proMenuBtn")?.getAttribute("aria-expanded") === "true") { e.preventDefault(); proMenu(false, true); }
});
// pointerdown plutôt que click : iOS Safari n'émet pas de click sur une zone non interactive.
document.addEventListener("pointerdown", e => { if (!e.target.closest || !e.target.closest(".tabpro")) proMenu(false); });
document.addEventListener("focusin", e => { if (!e.target.closest || !e.target.closest(".tabpro")) proMenu(false); });
// Vue autonome d'un hash (estimer, investir, prospection) ou null.
const vueOf = h => (/^#\/(estimer|investir|prospection|commune|communes)(?:\?|$)/.exec(h || "") || [])[1] || null;
function markTab(id) {
  $$("#tabs a").forEach(a => a.dataset.tab === id ? a.setAttribute("aria-current", "page") : a.removeAttribute("aria-current"));
  const b = $("#proMenuBtn"), actif = OUTILS_PRO.some(o => o.id === id); // vue d'un outil pro : bouton souligné et annoncé
  if (b) {
    b.classList.toggle("actif", actif);
    const sr = b.querySelector(".sr");
    if (actif && !sr) b.insertAdjacentHTML("beforeend", `<span class="sr"> (section actuelle)</span>`);
    else if (!actif && sr) sr.remove();
  }
}

window.addEventListener("hashchange", e => {
  // oldURL porte l'état final de la vue quittée (les vues le tiennent à jour par history.replaceState).
  const oldH = e.oldURL ? new URL(e.oldURL).hash : "", newH = location.hash;
  const v = vueOf(oldH);
  if (v) Router.lastHash[v] = oldH; // l'onglet « Comparer les communes » rouvre le comparateur quitté
  if (/^#\/bien\//.test(newH)) { if (v) Router.origin = oldH; }
  else Router.origin = null;
  route();
});
// Pied de page : date de mise à jour des agrégats par commune (data/communes/meta.json, publié avec le site). Fichier absent
// (développement, file://) ou illisible : rien n'est affiché.
function piedDateMaj(meta) {
  const m = meta && typeof meta.genere === "string" ? meta.genere.match(/^(\d{4})-(\d{2})-(\d{2})/) : null;
  if (!m) return "";
  const per = periodeTexte(meta.periode);
  return ` Agrégats par commune (DVF × DPE) mis à jour le ${m[3]}/${m[2]}/${m[1]}${per ? ` (ventes ${per})` : ""}.`
    + " L'onglet Marché d'une fiche interroge l'API DVF en direct : sa période (indiquée dans l'onglet) peut être plus récente.";
}
// meta.json lu UNE fois par page, partagé par le pied de page (piedInit) et la sonde de fraîcheur (fraicheurInit, js/fraicheur.js) :
// promesse mémorisée de l'objet, ou de null (fichier absent, réponse d'erreur, contenu illisible). Erreur réseau (hors ligne,
// file://) : null aussi, mais non mémorisé (un appel ultérieur réessaie ; les appels déjà en cours partagent ce null).
let metaCommunesP = null;
function metaCommunes() {
  if (!metaCommunesP) {
    const p = Promise.resolve().then(() => fetch("data/communes/meta.json", { cache:"no-cache" })).then(
      res => res && res.ok ? res.json().catch(() => null) : null, // réponse définitive (même en erreur) : mémorisée
      () => { if (metaCommunesP === p) metaCommunesP = null; return null; });
    metaCommunesP = p;
  }
  return metaCommunesP;
}
// Période : periodeTexte (js/rules.js), fonction unique partagée avec la vue Commune.
async function piedInit() {
  const el = document.getElementById("piedMaj");
  if (!el) return;
  const meta = await metaCommunes();
  if (meta) el.textContent = piedDateMaj(meta);
}
// Scripts en fin de body : DOMContentLoaded suffit (inutile d'attendre tuiles et CDN du « load »).
// Lien d'évitement : le hash sert au routeur, le lien est donc géré ici (focus sur le titre de la vue affichée, sinon sur <main>).
function skipToContent(e) {
  e.preventDefault();
  const v = document.body.dataset.view, cible = (v === "dpe" ? (document.body.dataset.fiche === "1" && !$("#detail").hidden ? $("#dTitle")
      : document.body.dataset.accueil === "1" ? $("#accTitre") : $("#f"))
    : $$(`main > section`).find(s => s.offsetParent !== null && s.id !== "dpePanel")?.querySelector("h2")) || $("main");
  if (!cible.hasAttribute("tabindex")) cible.setAttribute("tabindex", "-1");
  cible.focus();
  cible.scrollIntoView({ block:"start" });
}
// Formulaire replié derrière la fiche (mobile, #/bien/…) : bouton « Modifier la recherche ».
function ficheMontrerFormulaire() {
  document.body.classList.add("form-ouvert");
  const f = $("#f"); f.scrollIntoView({ block:"start" });
  const champ = f.querySelector("#f-loc"); if (champ) champ.focus({ preventScroll:true });
}
document.addEventListener("DOMContentLoaded", () => {
  renderTabs(); route();
  try { navInit(); } catch (e) { console.error(e); } // menu replié : jamais au prix du routage (page restée masquée)
  piedInit();
  $(".skip")?.addEventListener("click", skipToContent);
  $("#showForm")?.addEventListener("click", ficheMontrerFormulaire);
});
if (typeof module !== "undefined") module.exports = { pageTitle, piedDateMaj, metaCommunes, piedInit, TABS, ROUTES, OUTILS_PRO, lienPassoires, tabsHtml };
