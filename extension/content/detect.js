// ---------------------------------------------------------------------------
// Script de contenu principal : détecte une page d'annonce (Leboncoin, SeLoger, PAP), lit la page affichée et affiche aussitôt le
// panneau (sans attendre le service worker), puis enregistre la vue (service worker : historique) et ajoute la comparaison avec la commune.
// Navigation interne (SPA) : message « url » du service worker (tabs.onUpdated), popstate, changement de <title>, et vérification de
// l'URL chaque seconde ; anti-rebond ; le panneau est refait quand l'id d'annonce change. Aucune requête vers le portail.
// ---------------------------------------------------------------------------
(() => {
  if (globalThis.__dpefActif) return; // injection double (rechargement de l'extension)
  globalThis.__dpefActif = true;
  const api = globalThis.browser ?? globalThis.chrome;
  const ETAPES = [0, 700, 1500, 3000, 6000]; // délais de lecture successifs (ms) tant que la page n'est pas stabilisée
  let jeton = 0, urlVue = null, cleAffichee = null, fermee = null, minuterie = null;
  let vueCourante = null, opsCourantes = null; // annonce affichée (reprise après une autorisation accordée dans le menu)
  // Adresse du document chargé (avant toute navigation interne) : entrée « navigation » des performances (l'URL peut avoir changé
  // avant l'injection du script), sinon l'adresse courante.
  const URL_DOC = (() => { try { const n = performance.getEntriesByType("navigation")[0]; if (n && n.name) return n.name; } catch { /* API absente */ } return location.href; })();
  const vus = new Map(); // signature d'affichage → clé de l'annonce sous laquelle il a été observé (extAffichageAncien)

  // Forme « promesse » (Chrome MV3 et Firefox) ; null si le service worker ne répond pas ou si l'extension a été rechargée.
  const envoyer = msg => new Promise(res => {
    try { api.runtime.sendMessage(msg).then(res, () => res(null)); }
    catch { res(null); }
  });
  // Le service worker peut être figé plusieurs secondes (Windows 11 : processus de l'extension en mode « efficacité », EcoQoS ; gels
  // de 8 à 11 s observés). L'affichage de l'annonce n'en dépend pas : préférences lues dans le stockage (extLirePrefs), annonce
  // rendue dès sa lecture. Une réponse attendue plus de DELAI_SW ms fait passer la partie concernée à l'état « lent » (lent()), sans
  // abandonner l'attente : la réponse tardive est prise en compte (message envoyé une seule fois : la vue n'est jamais comptée deux fois).
  const DELAI_SW = 3000;
  const suivre = (p, lent) => { const t = setTimeout(lent, DELAI_SW); return p.then(r => { clearTimeout(t); return r; }); };

  // Blocs de la page propres à l'annonce (titre, description, localisation, critères) : le texte n'est jamais lu dans toute la page,
  // qui contient aussi les annonces « similaires » et leurs DPE.
  const BLOCS = ['[data-qa-id="adview_title"]', '[data-qa-id="adview_description_container"]', '[data-qa-id="adview_location_informations"]',
    '[data-qa-id="criteria_container"]', '[data-testid="cdp-hardfacts-title"]', '[data-testid="cdp-hardfacts-keyfacts"]',
    '[data-testid="cdp-location-address"]', '[data-testid="cdp-main-description-expandable-text"]', '[data-testid="cdp-energy"]',
    '[data-testid="cdp-price"]'].join(",");

  // Instantané de la page (lecture seule ; les scripts ne sont pas exécutés : on lit leur texte). url : adresse de l'analyse en cours.
  function instantane(url) {
    const scripts = [];
    for (const s of document.querySelectorAll("script")) {
      const type = (s.getAttribute("type") || "").toLowerCase();
      if (s.id === "__NEXT_DATA__" || type === "application/ld+json") scripts.push({ id: s.id, type, texte: s.textContent });
      else if (!s.src && (!type || type === "text/javascript")) {
        const t = s.textContent;
        if (t.includes("__UFRN_LIFECYCLE_SERVERREQUEST__")) scripts.push({ id: s.id, type: "", texte: t });
      }
    }
    const criteres = {};
    for (const el of document.querySelectorAll('[data-qa-id^="criteria_item_"]')) {
      const k = el.getAttribute("data-qa-id");
      if (/^criteria_item_[a-z_]{1,40}$/.test(k)) criteres[k] = (el.innerText || el.textContent || "").slice(0, 300);
    }
    const prix = document.querySelector('[data-qa-id="adview_price"]');
    const blocs = [...document.querySelectorAll(BLOCS)].map(el => (el.innerText || el.textContent || "").slice(0, 10000)).join("\n").slice(0, 30000);
    // initial : même annonce que le document chargé (comparaison par clé : paramètres ajoutés par replaceState sans effet)
    return { url, initial: !!cleDe(url) && cleDe(url) === cleDe(URL_DOC), scripts, criteres, prixTexte: prix ? (prix.innerText || prix.textContent || "").slice(0, 200) : "",
      titre: document.title.slice(0, 300), texteVisible: blocs,
      pap: typeof papInstantane === "function" ? papInstantane(document, url) : null }; // PAP : éléments propres à l'annonce
  }
  // Empreinte de l'affichage : tant qu'elle est celle de l'annonce lue précédemment, l'affichage n'a pas encore changé.
  const signature = inst => JSON.stringify([inst.criteres, inst.prixTexte, inst.titre, inst.texteVisible.slice(0, 2000)]);

  // Repli choisi sur cette page, tant que le service worker (seul à écrire les préférences) ne l'a pas enregistré : une annonce
  // suivante (navigation interne) le garde même si le stockage, relu à chaque analyse, est encore à l'ancienne valeur.
  let replieLocal = null;
  const actions = {
    replier: v => { replieLocal = v; envoyer({ t: "prefs", set: { replie: v } }).then(r => { if (r && !r.erreur && r.replie === v && replieLocal === v) replieLocal = null; }); },
    fermer: () => { fermee = cleAffichee; ExtPanneau.retirer(); },
    ouvrir: url => { envoyer({ t: "ouvrir", url }); },
    relire: () => { cleAffichee = null; analyser(); },
    // Autorisation facultative (quartier IRIS, section « Investir ») : ouvre la page des réglages de l'extension, seule à pouvoir la
    // demander (permissions.request exige un geste de l'utilisateur dans une page de l'extension).
    autoriser: quoi => { envoyer({ t: "autoriser", quoi }); },
  };

  // Quartier IRIS de l'annonce (position à la rue près, fichier de la commune en v3 avec des quartiers) : une seule requête par
  // annonce affichée, position arrondie (≈ 100 m) ; sans autorisation, le panneau propose de l'accorder.
  // envoye : la position arrondie a bien été transmise à l'IGN (pied du panneau).
  async function quartier(vue, valide, rendre) {
    const a = vue.annonce, r = vue.marche && vue.marche.resultat, c = vue.marche && vue.marche.commune;
    const pos = extPosApprox(a);
    // Rien n'est envoyé si la comparaison est de toute façon impossible (type, prix ou surface manquants, prix aberrant…)
    if (!pos || !a.type || !r || r.statut !== "ok" || !c || !Array.isArray(c.iris) || !c.iris.length) { vue.quartier = null; return; }
    vue.quartier = { attente: true };
    if (rendre) rendre();
    const q = await envoyer({ t: "iris", pos: { lat: pos.lat, lng: pos.lng } });
    if (!valide()) return;
    // Erreur réseau : la requête a pu partir (délai dépassé, erreur HTTP) → déclarée par prudence
    const envoye = !!q && !["autorisation", "position", "contexte"].includes(q.erreur);
    if (!q) vue.quartier = { message: "Quartier IRIS : service indisponible, comparaison avec la commune." };
    else if (q.erreur === "autorisation") vue.quartier = { autorisation: true };
    else if (q.erreur) vue.quartier = { message: q.message || "Quartier IRIS : service indisponible, comparaison avec la commune.", envoye };
    else vue.quartier = { resultat: mkVerdictIris(a, c, q.code, q.insee, r), envoye };
  }

  // Attend que les feuilles de style du document soient chargées (link.sheet renseigné), au plus FEUILLES_MAX ms (feuille en
  // erreur ou alternative : délai maximal, puis lecture comme avant).
  const FEUILLES_MAX = 1500;
  async function feuillesChargees() {
    const fin = Date.now() + FEUILLES_MAX;
    const enAttente = () => [...document.querySelectorAll('link[rel~="stylesheet" i]')].some(l => !l.sheet && !l.disabled);
    while (enAttente() && Date.now() < fin) await new Promise(r => setTimeout(r, 100));
  }

  const cleDe = u => { const i = extIdentifier(u); return i ? i.site + ":" + i.id : null; };
  async function analyser() {
    const url = urlVue = location.href;
    const ident = extIdentifier(url);
    // Même annonce (fragment, paramètres) : l'analyse en cours ou affichée n'est pas interrompue.
    if (ident && ident.site + ":" + ident.id === cleAffichee && ExtPanneau.hote && ExtPanneau.hote.isConnected) return;
    const tok = ++jeton;
    if (!ident) { cleAffichee = null; ExtPanneau.retirer(); return; }
    const cle = ident.site + ":" + ident.id;
    if (cle === fermee) return;
    cleAffichee = cle;
    // Une autre navigation a eu lieu (autre annonce) : on abandonne ; la clé est oubliée pour qu'une analyse suivante reprenne.
    const valide = () => {
      const ok = tok === jeton && cleDe(location.href) === cle;
      if (!ok && tok === jeton && cleAffichee === cle) cleAffichee = null;
      return ok;
    };
    const prefs = await extLirePrefs(); // stockage, pas le service worker : « Lecture de l'annonce… » affiché sans l'attendre
    if (!valide()) return;
    ExtPanneau.replie = replieLocal ?? !!(prefs && prefs.replie);
    const vue = { annonce: null, message: "Lecture de l'annonce…" };
    ExtPanneau.rendre(vue, actions);
    // innerText dépend des styles : à l'état « interactive », des feuilles de style peuvent être encore en chargement (connexion
    // lente) ; on les attend (FEUILLES_MAX au plus) avant la première lecture, qui forcerait sinon une mise en page sans styles.
    await feuillesChargees();
    if (!valide()) return;
    // Lecture, répétée tant que prix et surface manquent ou que l'affichage est encore celui de l'annonce précédente (navigation
    // interne : les données intégrées sont alors ignorées et l'annonce est lue dans l'affichage).
    let lu = null, sig = null;
    for (let i = 0; i < ETAPES.length; i++) {
      if (ETAPES[i]) await new Promise(r => setTimeout(r, ETAPES[i]));
      if (!valide()) return;
      let inst = null;
      try { inst = instantane(url); lu = extLire(inst); } catch (e) { lu = null; }
      if (lu && lu.horsVente) break; // PAP : location, hors du champ de l'extension
      sig = inst ? signature(inst) : null;
      const ancienne = lu && lu.annonce.source !== "json" && extAffichageAncien(vus, sig, cle);
      if (!ancienne) extMemoriser(vus, sig, cle);
      if (ancienne) { lu = null; continue; }
      if (lu && lu.annonce.prix && lu.annonce.surface) break;
    }
    if (!valide()) return;
    if (lu && lu.horsVente) { ExtPanneau.retirer(); return; }
    if (!lu || (!lu.annonce.prix && !lu.annonce.surface)) {
      cleAffichee = null; // nouvelle tentative possible (bouton, ou prochain signal de navigation)
      if (fermee === cle) return; // masqué (×) pendant la lecture : il ne réapparaît pas
      ExtPanneau.rendre({ annonce: null, relire: true, message: "Annonce non lue : page encore en chargement ou format non reconnu." }, actions);
      return;
    }
    const a = lu.annonce;
    // Ni description ni coordonnées précises dans l'historique (coordonnées précises : seulement au service worker, section « Investir »)
    const { description, lat, lng, inseeIndice, precPos, ...transmis } = a;
    const pos = extPosApprox(a); // position arrondie (≈ 100 m), seulement si le portail la donne à la rue près : écart annonce / vente DVF
    if (pos) transmis.pos = pos;
    vue.annonce = a; vue.lecture = lu; vue.histo = { attente: true };
    vueCourante = vue; opsCourantes = { valide, rendre: () => ExtPanneau.rendre(vue, actions) };
    // Rendu (et remontage, si la page a retiré le panneau) sauf si l'utilisateur l'a masqué (×) pour cette annonce entre-temps
    const afficher = () => { if (fermee !== cle) ExtPanneau.rendre(vue, actions); };
    // Annonce affichée dès sa lecture (prix, surface, prix au m², boutons vers le site) : l'historique et la commune suivent.
    afficher();
    // Adaptateur dégradé : compteur local par portail (service worker), rien n'est envoyé ailleurs
    const histo = await suivre(envoyer({ t: "vu", annonce: transmis, ...(lu.degrade ? { degrade: true } : {}) }),
      () => {
        if (!valide() || !(vue.histo && vue.histo.attente)) return;
        // La commune attend « vu » (cleHisto) : elle est signalée « lente » elle aussi
        vue.histo = { attente: true, lent: true }; if (!vue.marche) vue.marche = { attente: true, lent: true };
        afficher();
      });
    if (!valide()) return;
    vue.histo = histo && !histo.erreur ? histo : { erreur: (histo && histo.erreur) || "stockage indisponible" };
    if (vue.marche && vue.marche.attente) vue.marche = undefined; // service worker réveillé : « lent » de nouveau après DELAI_SW seulement
    // DPE officiels probables (content/dpe.js) : demandés au service worker sans attendre la comparaison avec la commune.
    if (typeof ExtDpe !== "undefined") ExtDpe.demarrer(vue, { valide, rendre: () => ExtPanneau.rendre(vue, actions) });
    afficher();
    // cleHisto : clé de l'entrée enregistrée (code INSEE validé gardé dans l'historique). Elle peut différer de la clé de l'URL :
    // SeLoger ancien format (id de l'URL ≠ référence du JSON, qui sert de clé). « marche » part donc après la réponse à « vu ».
    const cleHisto = vue.histo && vue.histo.entree && typeof vue.histo.entree.cle === "string" ? vue.histo.entree.cle : `${a.site}:${a.id}`;
    const m = await suivre(envoyer({ t: "marche", annonce: { cp: a.cp, ville: a.ville, insee: inseeIndice }, cle: cleHisto }),
      () => { if (valide() && (!vue.marche || !vue.marche.lent)) { vue.marche = { attente: true, lent: true }; afficher(); } });
    if (!valide()) return;
    if (!m) vue.marche = { erreur: "indisponible", message: "Données de la commune indisponibles." };
    else if (m.erreur) vue.marche = m;
    else {
      if (m.insee) a.insee = m.insee; // code INSEE validé par geo.api.gouv.fr (ou arrondissement déduit du code postal)
      const commune = m.data ? { ...m.data, nom: m.data.nom || m.nom } : null;
      vue.marche = { resultat: mkVerdict(a, commune), commune };
    }
    // Section « Investir » (content/investir.js) : prête une fois la commune identifiée (ou non).
    if (typeof ExtInvestir !== "undefined") ExtInvestir.demarrer(vue, { valide, rendre: () => ExtPanneau.rendre(vue, actions) });
    afficher();
    // Panneau masqué (×) pendant la recherche du quartier : il ne réapparaît pas
    const rerendre = () => { if (ExtPanneau.hote && ExtPanneau.hote.isConnected) ExtPanneau.rendre(vue, actions); };
    await quartier(vue, valide, rerendre);
    if (!valide()) return;
    rerendre();
  }

  // Autorisation facultative accordée (ou retirée) dans le menu : l'annonce affichée reprend ce qui en dépend, sans relecture.
  async function autorisations() {
    const vue = vueCourante, ops = opsCourantes;
    if (!vue || !ops || !ops.valide() || !(ExtPanneau.hote && ExtPanneau.hote.isConnected)) return;
    if (typeof ExtInvestir !== "undefined" && vue.investir && ExtInvestir.ouvert) ExtInvestir.relancer(vue); // section ouverte seulement
    if (typeof ExtDpe !== "undefined") ExtDpe.relancer(vue); // DPE probables : autorisation accordée ou nouvel essai
    if (vue.quartier && (vue.quartier.autorisation || vue.quartier.message)) {
      await quartier(vue, ops.valide, ops.rendre);
      if (ops.valide()) ops.rendre();
    }
  }

  // Anti-rebond : une analyse 400 ms après le dernier signal de navigation, seulement si l'URL a changé.
  // Rien avant la fin de l'analyse HTML du document (domPret) : une lecture d'un document incomplet manquerait les données intégrées.
  let pret = false;
  function planifier() {
    if (!pret) return;
    clearTimeout(minuterie);
    minuterie = setTimeout(() => { if (location.href !== urlVue) analyser(); }, 400);
  }
  try {
    api.runtime.onMessage.addListener(msg => {
      if (msg && msg.t === "url") planifier();
      if (msg && msg.t === "autorisations") autorisations();
    });
  } catch { /* contexte invalide */ }
  window.addEventListener("popstate", planifier);
  setInterval(() => { if (location.href !== urlVue) planifier(); }, 1000);
  // Scripts injectés à « document_start » (manifeste) : départ dès que tout le HTML est analysé (readyState « interactive » : données
  // intégrées __NEXT_DATA__, __UFRN_LIFECYCLE_SERVERREQUEST__, JSON-LD et blocs de l'annonce présents dans le DOM), sans attendre
  // les scripts différés de la page (DOMContentLoaded), ni ses images, cadres et publicités (load). Les relectures (ETAPES) couvrent
  // l'affichage complété ensuite par les scripts de la page.
  extDomPret(() => {
    pret = true;
    const titre = document.querySelector("head > title");
    if (titre) new MutationObserver(planifier).observe(titre, { childList: true, characterData: true, subtree: true });
    analyser();
  });
})();
