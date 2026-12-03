// ---------------------------------------------------------------------------
// Badges « position vs marché » sur les pages de RÉSULTATS de recherche (Leboncoin, SeLoger) : pour chaque carte d'annonce affichée,
// prix au m² comparé à la fourchette DVF de la commune (mkVerdict, comme le panneau), et badge d'historique (annonce déjà vue).
//  - Lecture de la page affichée seulement (données intégrées et cartes) ; aucune requête vers les portails. Les agrégats viennent
//    du service worker (message « marche », cache existant), mutualisés par commune, LS_MAX_COMMUNES communes au plus par page,
//    LS_PARALLELE requêtes au plus en parallèle (file d'attente).
//  - Rattachement d'une carte à son annonce par l'id du lien de la carte (content/liste.js) ; une carte réutilisée pour une autre
//    annonce (liste virtualisée, navigation interne) perd son badge et en reçoit un nouveau ; un résultat arrivé après coup n'est
//    affiché que si la carte porte toujours la même annonce.
//  - Badges en Shadow DOM fermé, texte inséré par textContent uniquement (extH de content/panel.js).
//  - Option du menu de l'extension (préférence « badges », activée par défaut), appliquée sans rechargement.
// ---------------------------------------------------------------------------
(() => {
  if (typeof document === "undefined" || typeof location === "undefined" || globalThis.__dpefBadges) return;
  globalThis.__dpefBadges = true;
  const api = globalThis.browser ?? globalThis.chrome;
  const envoyer = msg => new Promise(res => {
    try { api.runtime.sendMessage(msg).then(res, () => res(null)); } catch { res(null); }
  });

  const CSS = `
:host { all: initial; display: block; position: relative; z-index: 3; margin: 4px 0 2px; }
.l { display: flex; flex-wrap: wrap; gap: 4px; font: 600 11px/1.35 system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; }
.b { border: 1px solid; border-radius: 999px; padding: 1px 7px; cursor: help; white-space: nowrap; }
.sous { background: #e6f6ff; color: #0b4f6c; border-color: #8cc9f0; }
.dans { background: #e3f9e5; color: #0e5a2b; border-color: #91d9a6; }
.dessus { background: #fff3c4; color: #6b4a00; border-color: #e8c96a; }
.nd { background: #f5f7fa; color: #52606d; border-color: #cbd2d9; font-weight: 500; }
.h { background: #f3ebff; color: #4c2a85; border-color: #c9b2f0; }
.sr { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0 0 0 0); clip-path: inset(50%); white-space: nowrap; }
@media (prefers-color-scheme: dark) {
  .sous { background: #0b3a5a; color: #b6e0fe; border-color: #2186c4; } .dans { background: #164e2a; color: #c1f2d0; border-color: #2f8a4f; }
  .dessus { background: #5c4813; color: #fce588; border-color: #a8852a; } .nd { background: #323f4b; color: #cbd2d9; border-color: #52606d; }
  .h { background: #3b2766; color: #e2d4fb; border-color: #6c4ab6; }
}`;

  const SEL = {
    lbc: '[data-qa-id="aditem_container"]',
    seloger: '[data-testid="serp-core-classified-card-testid"]',
  };
  const txt = (el, max = 300) => el ? String(el.textContent || "").slice(0, max) : "";

  let actif = false, observateur = null, minuterie = null, urlVue = null, dernierScan = 0;
  let cartes = new WeakMap();                    // carte → { cle, sig, hote, marche, histo }
  const hotes = new Set();                       // hôtes insérés (pour tout retirer quand l'option est désactivée)
  const communes = new Map();                    // clé commune → Promise de la réponse « marche »
  let communesPage = new Set();                  // communes distinctes demandées pour la page courante (URL)
  let cartesLimite = new Set();                  // cartes refusées par la limite de communes : refaites au changement d'URL
  const histo = new Map();                       // clé d'annonce → réponse (ou null) ; vidée à chaque changement d'URL
  let jsonCache = { script: null, longueur: -1, carte: null }; // données intégrées déjà analysées (même <script>, même longueur)

  // ---- File d'attente : LS_PARALLELE tâches au plus ----
  const attente = [];
  let enCours = 0;
  function enFile(tache) {
    return new Promise(res => { attente.push({ tache, res }); suivante(); });
  }
  function suivante() {
    while (enCours < LS_PARALLELE && attente.length) {
      const { tache, res } = attente.shift();
      enCours++;
      Promise.resolve().then(tache).catch(() => null).then(r => { enCours--; res(r); suivante(); });
    }
  }

  // ---- Lecture de la page ----
  // Données intégrées : analysées une fois par élément <script> (et longueur) ; pas de copie du texte à chaque parcours.
  function analyser(s, f) {
    const n = s.textContent.length;
    if (jsonCache.script === s && jsonCache.longueur === n) return jsonCache.carte;
    let carte = null;
    if (n < 2e7) { try { carte = f(s.textContent); } catch { carte = null; } }
    jsonCache = { script: s, longueur: n, carte };
    return carte;
  }
  function donneesIntegrees(site) {
    if (site === "lbc") { const s = document.getElementById("__NEXT_DATA__"); return s ? analyser(s, lsLbcAnnonces) : null; }
    if (jsonCache.script && jsonCache.script.isConnected && jsonCache.carte) return analyser(jsonCache.script, lsSlAnnonces);
    for (const s of document.querySelectorAll("script:not([src])")) {
      if (!(s.textContent || "").includes("__UFRN_FETCHER__")) continue;
      const carte = analyser(s, lsSlAnnonces);
      if (carte) return carte; // script d'amorçage sans données : on passe au suivant
    }
    return null;
  }
  // Cartes de la liste : les plus internes (une carte contenant une autre carte est un conteneur, pas une carte).
  function cartesDeLaPage(site) {
    const toutes = [...document.querySelectorAll(SEL[site])];
    return toutes.filter(c => !c.querySelector(SEL[site])).slice(0, LS_MAX_CARTES);
  }
  function instantaneCarte(site, carte) {
    const hrefs = [...carte.querySelectorAll("a[href]")].slice(0, 40).map(a => a.getAttribute("href") || "");
    if (carte.matches("a[href]")) hrefs.push(carte.getAttribute("href") || "");
    if (site === "lbc") {
      let prixTexte = "", lieu = "";
      for (const el of carte.querySelectorAll("p, span")) {
        const t = txt(el, 200);
        if (!prixTexte && /^\s*prix\s*:/i.test(t)) prixTexte = t;
        else if (!lieu && /^\s*située? à\s/i.test(t)) lieu = t;
        if (prixTexte && lieu) break;
      }
      const art = carte.closest("article");
      const libelles = [];
      if (art && (art === carte || art.querySelectorAll(SEL.lbc).length === 1)) libelles.push(art.getAttribute("aria-label") || "");
      for (const el of carte.querySelectorAll("[aria-label]")) { if (libelles.length > 20) break; if (el.tagName !== "A") libelles.push(el.getAttribute("aria-label") || ""); }
      return { hrefs, prixTexte, lieu, libelles: libelles.map(l => l.slice(0, 300)) };
    }
    const prix = carte.querySelector('[data-testid*="cardmfe-price"]');
    const lien = carte.querySelector('a[data-testid="card-mfe-covering-link-testid"]');
    return { hrefs, idDom: carte.id || "", prixTexte: prix ? (prix.getAttribute("aria-label") || txt(prix, 200)) : "",
      faits: txt(carte.querySelector('[data-testid*="keyfacts"]'), 300), adresse: txt(carte.querySelector('[data-testid*="address"]'), 200),
      titre: lien ? (lien.getAttribute("title") || "").slice(0, 300) : "" };
  }

  // ---- Affichage ----
  function creerHote(carte, cle) {
    const hote = document.createElement("dpe-finder-badges");
    const racine = hote.attachShadow({ mode: "closed" });
    let ok = false;
    try { const s = new CSSStyleSheet(); s.replaceSync(CSS); racine.adoptedStyleSheets = [s]; ok = racine.adoptedStyleSheets.length === 1; }
    catch { /* Firefox (Xray) : <style> */ }
    if (!ok) racine.append(extH("style", null, CSS));
    const ligne = extH("div", { class: "l" });
    racine.append(ligne);
    carte.append(hote);
    hotes.add(hote);
    return { hote, ligne, cle };
  }
  // Détail dans l'infobulle ; pour les lecteurs d'écran, un texte court (lu une seule fois par carte).
  function badge(cls, texte, aide, court) {
    return extH("span", { class: `b ${cls}`, title: aide }, extH("span", { class: "sr" }, "DPE Finder : "), texte,
      court ? extH("span", { class: "sr" }, ` (${court})`) : null);
  }
  // La carte porte-t-elle toujours l'annonce du badge ? (carte réutilisée sans ajout ni retrait de nœud : href, id ou texte modifiés)
  const memeAnnonce = (carte, e) => lsIdsCarte(e.site, instantaneCarte(e.site, carte), location.href).join(" ") === e.ids;
  function rendre(carte, etat) {
    const e = cartes.get(carte);
    if (!e || e !== etat || !e.hote.hote.isConnected) return; // carte réutilisée pour une autre annonce, ou retirée
    if (!memeAnnonce(carte, e)) { retirerCarte(carte); planifier(); return; }
    const enfants = [];
    const COURT = "ventes DVF de toute la commune, pas une expertise ; détail dans l'infobulle";
    if (e.marche) enfants.push(badge(e.marche.cls, e.marche.texte, e.marche.aide, e.marche.court || COURT));
    else enfants.push(badge("nd", "comparaison…", "DPE Finder : chargement des ventes DVF de la commune."));
    if (e.histo) enfants.push(badge("h", e.histo.texte, e.histo.aide));
    e.hote.ligne.replaceChildren(...enfants);
  }
  function retirerCarte(carte) {
    const e = cartes.get(carte);
    if (e) { e.hote.hote.remove(); hotes.delete(e.hote.hote); cartes.delete(carte); }
    cartesLimite.delete(carte);
  }
  // Hôtes dont la carte a été retirée par la page : oubliés (sinon le Set retiendrait les cartes et leurs images).
  function purger() { for (const h of hotes) if (!h.isConnected) hotes.delete(h); }
  function toutRetirer() {
    for (const h of hotes) h.remove();
    hotes.clear();
    cartes = new WeakMap();
    cartesLimite = new Set();
  }

  // ---- Comparaison avec la commune (mutualisée) ----
  function marcheDe(v) {
    const k = lsCleCommune(v);
    if (communes.has(k)) { communesPage.add(k); return communes.get(k); }
    if (!communesPage.has(k) && communesPage.size >= LS_MAX_COMMUNES)
      return Promise.resolve({ erreur: "limite", message: `trop de communes différentes sur cette page (${LS_MAX_COMMUNES} au plus sont comparées).` });
    communesPage.add(k);
    const p = enFile(() => envoyer({ t: "marche", annonce: { cp: v.cp, ville: v.ville, insee: v.inseeIndice } }));
    communes.set(k, p);
    // Échec réseau : nouvel essai possible à la page suivante (la commune reste comptée pour celle-ci, l'erreur est gardée)
    p.then(r => { if (!r || r.erreur === "reseau") setTimeout(() => { if (communes.get(k) === p) communes.delete(k); }, 30000); });
    return p;
  }
  async function comparer(carte, etat, v) {
    const manque = lsManque(v);
    if (manque) { etat.marche = lsBadgeMarche({ manque }); rendre(carte, etat); return; }
    rendre(carte, etat);
    const m = await marcheDe(v);
    if (cartes.get(carte) !== etat) return;
    if (!m) { etat.marche = lsBadgeMarche(null); }
    else if (m.erreur) { etat.marche = lsBadgeMarche(m); if (m.erreur === "limite") cartesLimite.add(carte); }
    else {
      // Étiquette réelle (extNettoyer : la plus mauvaise des classes énergie et GES), lettre affichée par la carte rappelée dans l'infobulle
      const a = { type: v.type, prix: v.prix, surface: v.surface, dpe: v.dpe, dpeAnnonce: v.dpeAnnonce, ges: v.ges, insee: m.insee };
      etat.marche = lsBadgeMarche({ resultat: mkVerdict(a, m.data ? { ...m.data, nom: m.data.nom || m.nom } : null), dpe: v.dpe, etiqLib: extEtiqLibelle(v) });
    }
    rendre(carte, etat);
  }

  // ---- Historique (une requête par lot de cartes nouvelles) ----
  async function historique(lot) {
    if (!lot.length) return;
    const items = lot.map(({ r }) => ({ cle: r.cle, fF: extEmpreinteForte(r.valeurs) }));
    const rep = await enFile(() => envoyer({ t: "histoListe", items }));
    const annonces = rep && rep.annonces && typeof rep.annonces === "object" ? rep.annonces : {};
    for (const { carte, etat, r } of lot) {
      const h = Object.prototype.hasOwnProperty.call(annonces, r.cle) ? annonces[r.cle] : null;
      if (rep) histo.set(r.cle, h);
      if (cartes.get(carte) !== etat) continue;
      etat.histo = lsBadgeHisto(h, r.valeurs.prix);
      rendre(carte, etat);
    }
  }

  // ---- Parcours de la page ----
  function scanner() {
    dernierScan = Date.now();
    if (!actif) return;
    if (location.href !== urlVue) {
      urlVue = location.href; communesPage = new Set(); histo.clear();
      for (const c of cartesLimite) retirerCarte(c); // refaites avec le nouveau quota
    }
    const site = lsPageListe(location.href);
    if (!site) { if (hotes.size) toutRetirer(); return; }
    purger();
    const json = donneesIntegrees(site);
    const lot = [];
    for (const carte of cartesDeLaPage(site)) {
      let r = null;
      let snap = null;
      try { snap = instantaneCarte(site, carte); r = lsRattacher(site, snap, json, location.href); } catch { r = null; }
      if (r && r.valeurs.autreType) r = null; // terrain, parking… : pas de badge
      const deja = cartes.get(carte);
      if (!r) { if (deja) retirerCarte(carte); continue; }
      const sig = r.cle + "|" + JSON.stringify(r.valeurs);
      if (deja && deja.sig === sig && deja.hote.hote.isConnected) continue;
      if (deja) retirerCarte(carte);
      const etat = { cle: r.cle, sig, site, ids: lsIdsCarte(site, snap, location.href).join(" "), hote: creerHote(carte, r.cle), marche: null, histo: null };
      cartes.set(carte, etat);
      if (histo.has(r.cle)) etat.histo = lsBadgeHisto(histo.get(r.cle), r.valeurs.prix);
      else lot.push({ carte, etat, r });
      comparer(carte, etat, r.valeurs);
    }
    for (let i = 0; i < lot.length; i += 100) historique(lot.slice(i, i + 100));
  }
  // Au plus un parcours toutes les 500 ms ; nos propres insertions (hôtes) ne relancent pas de parcours.
  let pret = false, attentePosee = false, derniereMutation = 0; // pret : hydratation terminée, en principe (voir demarrer) : insertions autorisées
  function planifier() {
    if (!actif || !pret || minuterie) return;
    minuterie = setTimeout(() => { minuterie = null; scanner(); }, Math.max(150, 500 - (Date.now() - dernierScan)));
  }
  const notreNoeud = n => n && n.nodeName === "DPE-FINDER-BADGES";
  function demarrer() {
    if (actif) return;
    actif = true;
    // Ajouts / retraits de nœuds, mais aussi carte réutilisée sur place (href, id ou texte modifiés sans ajout de nœud).
    observateur = new MutationObserver(muts => {
      for (const m of muts) {
        if (m.type === "childList") {
          const tous = [...m.addedNodes, ...m.removedNodes];
          if (tous.length && tous.every(notreNoeud)) continue;
          if (tous.length) derniereMutation = Date.now();
        }
        planifier();
        return;
      }
    });
    observateur.observe(document.documentElement, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ["href", "id"] });
    // Première insertion après un temps mort : les cartes ne sont pas modifiées pendant l'hydratation de la page (React), qui débute
    // avec ses scripts différés (avant DOMContentLoaded) et occupe le fil principal jusqu'à son terme. Au plus tôt des deux :
    //  - 800 ms après load (page rapide) ;
    //  - page lente (publicités, cadres, images : load tardif) : 2 s après DOMContentLoaded, puis au premier temps mort du fil
    //    principal (requestIdleCallback, 3 s au plus) survenant après CALME ms sans ajout ni retrait de nœud dans la page (fragments
    //    chargés à la demande et rendus après coup : on attend qu'ils soient en place).
    if (pret) return; // verifier planifie le parcours
    if (attentePosee) return;
    attentePosee = true;
    derniereMutation = Date.now();
    const premier = () => { if (pret) return; pret = true; if (actif) planifier(); };
    if (document.readyState === "complete") { setTimeout(premier, 800); return; }
    window.addEventListener("load", () => setTimeout(premier, 800), { once: true });
    const CALME = 1000;
    const calme = () => {
      if (pret) return;
      const reste = CALME - (Date.now() - derniereMutation);
      if (reste > 0) { setTimeout(temps, reste); return; }
      premier();
    };
    const temps = () => { if (typeof requestIdleCallback === "function") requestIdleCallback(calme, { timeout: 3000 }); else calme(); };
    const apresDcl = () => setTimeout(temps, 2000);
    if (dclPasse()) apresDcl(); else document.addEventListener("DOMContentLoaded", apresDcl, { once: true });
  }
  // DOMContentLoaded déjà passé ? (readyState reste « interactive » entre la fin de l'analyse HTML et load)
  function dclPasse() {
    if (document.readyState === "complete") return true;
    try { const n = performance.getEntriesByType("navigation")[0]; if (n) return n.domContentLoadedEventStart > 0; } catch { /* API absente */ }
    return false;
  }
  function arreter() {
    actif = false;
    if (observateur) observateur.disconnect();
    observateur = null;
    clearTimeout(minuterie); minuterie = null;
    toutRetirer();
  }
  const appliquer = on => { if (on) demarrer(); else arreter(); };

  // Pages de résultats seulement : rien n'est fait (ni préférence lue) ailleurs, sauf suivre l'URL (navigation interne).
  // Préférence : lue au service worker (pas d'écoute des changements du stockage, qui ferait passer l'historique dans la page) ;
  // changement depuis le menu : message « prefs » du service worker aux onglets des portails ; relue quand l'onglet redevient visible.
  let prefsLues = false, prefBadges = true, generation = 0;
  async function lirePrefs() {
    const g = ++generation;
    const p = await envoyer({ t: "prefs" });
    if (g !== generation) return; // une valeur plus récente est arrivée entre-temps
    prefsLues = true;
    prefBadges = !(p && p.badges === false);
  }
  async function verifier() {
    if (document.readyState === "loading") return; // HTML pas encore analysé : relancé par extDomPret
    if (!lsPageListe(location.href)) { if (actif) arreter(); return; }
    if (!prefsLues) await lirePrefs();
    if (!lsPageListe(location.href)) return;
    appliquer(prefBadges);
    if (actif) planifier();
  }
  try {
    api.runtime.onMessage.addListener(msg => {
      if (!msg || msg.t !== "prefs" || typeof msg.badges !== "boolean") return;
      generation++; prefsLues = true; prefBadges = msg.badges;
      if (!prefBadges) arreter(); else verifier();
    });
  } catch { /* contexte invalide */ }
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible" && lsPageListe(location.href)) lirePrefs().then(() => { if (!prefBadges) arreter(); else verifier(); });
  });
  let urlSuivie = location.href;
  setInterval(() => { if (location.href !== urlSuivie) { urlSuivie = location.href; verifier(); } }, 1000);
  window.addEventListener("popstate", () => verifier());
  extDomPret(() => verifier()); // scripts injectés à « document_start » : cartes et données intégrées lues une fois le HTML analysé
})();
