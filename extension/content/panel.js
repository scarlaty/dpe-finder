// ---------------------------------------------------------------------------
// Panneau affiché sur la page de l'annonce : Shadow DOM fermé (styles isolés, contenu inaccessible aux scripts de la page),
// repliable, accessible au clavier. Toutes les données viennent d'une page non fiable : elles ne sont insérées que par textContent
// (jamais innerHTML) ; les seuls liens ouverts sont ceux du site DPE Finder, via le service worker.
// ---------------------------------------------------------------------------

const EXT_CSS = `
:host { all: initial; }
.p { position: fixed; right: 16px; bottom: 16px; z-index: 2147483646; width: 340px; max-width: calc(100vw - 32px);
  max-height: min(75vh, 640px); display: flex; flex-direction: column; box-sizing: border-box;
  font: 13px/1.4 system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; color: #1f2933; background: #fff;
  border: 1px solid #c5ccd3; border-radius: 10px; box-shadow: 0 6px 24px rgba(0,0,0,.18); }
.p.replie { width: auto; }
.t { display: flex; align-items: center; gap: 6px; padding: 6px 8px 6px 12px; border-bottom: 1px solid #e3e7eb; }
.p.replie .t { border-bottom: 0; }
h2 { font-size: 14px; margin: 0; flex: 1; font-weight: 700; color: #0b4f6c; }
.p.replie .c { display: none; }
.c { overflow: auto; padding: 8px 12px 12px; }
h3 { font-size: 12px; text-transform: uppercase; letter-spacing: .03em; color: #52606d; margin: 12px 0 4px; }
h3:first-child { margin-top: 2px; }
button { font: inherit; cursor: pointer; border-radius: 6px; border: 1px solid #9aa5b1; background: #f5f7fa; color: #1f2933; padding: 3px 8px; }
button:hover { background: #e4e7eb; }
button:focus-visible { outline: 2px solid #0b69a3; outline-offset: 2px; }
button.i { border: 0; background: transparent; font-size: 16px; line-height: 1; padding: 4px 6px; }
button.prim { background: #0b69a3; border-color: #0b69a3; color: #fff; }
button.prim:hover { background: #0a558c; }
button:disabled, button:disabled:hover { cursor: not-allowed; opacity: .55; background: #f5f7fa; }
button.prim:disabled, button.prim:disabled:hover { background: #0b69a3; }
dl { display: grid; grid-template-columns: auto 1fr; gap: 2px 10px; margin: 0; }
dt { color: #52606d; } dd { margin: 0; }
.src { color: #7b8794; font-size: 11px; }
.note { margin: 6px 0; padding: 6px 8px; border-radius: 6px; background: #f5f7fa; }
.note.vert { background: #e3f9e5; } .note.bleu { background: #e6f6ff; } .note.orange { background: #fff3c4; } .note.rouge { background: #ffe3e3; }
.h { color: #616e7c; font-size: 12px; margin: 4px 0; }
ul { margin: 4px 0; padding-left: 18px; } li { margin: 1px 0; }
.btns { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 10px; }
.baisse { color: #0e7c3a; font-weight: 600; } .hausse { color: #b44d12; font-weight: 600; }
@media (prefers-color-scheme: dark) {
  .p { color: #e4e7eb; background: #1f2933; border-color: #3e4c59; }
  .t { border-color: #323f4b; } h2 { color: #7cc4fa; } h3, dt, .h { color: #9aa5b1; } .src { color: #7b8794; }
  button { background: #323f4b; color: #e4e7eb; border-color: #52606d; } button:hover { background: #3e4c59; }
  button:disabled, button:disabled:hover { background: #323f4b; }
  button.prim, button.prim:disabled, button.prim:disabled:hover { background: #2186c4; border-color: #2186c4; }
  .note { background: #323f4b; } .note.vert { background: #164e2a; } .note.bleu { background: #0b3a5a; }
  .note.orange { background: #5c4813; } .note.rouge { background: #611818; }
  .baisse { color: #57d98a; } .hausse { color: #f7b267; }
}
@media (prefers-reduced-motion: no-preference) { .p { transition: box-shadow .2s; } }
`;

// Élément DOM : h("p", { class: "note" }, "texte", autreElement). Attributs on* et innerHTML refusés ; texte via textContent.
function extH(tag, attrs, ...enfants) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false || /^on/i.test(k) || k === "innerHTML" || k === "style") continue;
    el.setAttribute(k, v === true ? "" : String(v));
  }
  for (const c of enfants.flat()) {
    if (c == null || c === false || c === "") continue;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return el;
}

// Appelle f une seule fois, dès que tout le HTML du document est analysé (readyState « interactive » ou « complete ») : les scripts de
// contenu sont injectés à « document_start » (manifeste), avant le <head> et le <body> de la page. Les scripts différés de la page
// (DOMContentLoaded) et ses ressources (load) ne sont pas attendus. Injection tardive (Firefox : onglets déjà ouverts) : f aussitôt.
function extDomPret(f) {
  if (document.readyState !== "loading") { f(); return; }
  const une = () => {
    if (document.readyState === "loading") return;
    document.removeEventListener("readystatechange", une); document.removeEventListener("DOMContentLoaded", une);
    f();
  };
  document.addEventListener("readystatechange", une);
  document.addEventListener("DOMContentLoaded", une);
}

// Préférences d'affichage (panneau replié, section « Investir » ouverte) lues directement dans storage.local, clé « prefs » seule :
// pas d'aller-retour au service worker, qui peut être figé plusieurs secondes (Windows 11 : processus de l'extension en mode
// « efficacité », EcoQoS ; gels de 8 à 11 s observés) alors que l'affichage en dépend. Mêmes valeurs par défaut que le message
// « prefs » de bg.js, seul à les écrire. null si le stockage est indisponible (extension rechargée) ou muet au-delà de 1 s.
function extLirePrefs() {
  return new Promise(res => {
    try {
      const t = setTimeout(() => res(null), 1000);
      const api = globalThis.browser ?? globalThis.chrome;
      Promise.resolve(api.storage.local.get("prefs")).then(r => {
        clearTimeout(t);
        const p = r && r.prefs && typeof r.prefs === "object" ? r.prefs : {};
        res({ replie: !!p.replie, badges: p.badges !== false, investir: !!p.investir });
      }, () => res(null));
    } catch { res(null); }
  });
}

const EXT_LIB_SOURCE = { json: "données de la page", jsonld: "données structurées", dom: "affichage", texte: "texte de l'annonce" };
const extPct = v => (v >= 0 ? "" : "−") + Math.abs(v).toLocaleString("fr-FR", { maximumFractionDigits: 1 }) + " %";
const extJ = n => n <= 0 ? "aujourd'hui" : n === 1 ? "1 jour" : `${n} jours`;
// Réponse du service worker attendue depuis plus de 3 s (service worker figé : Windows 11, mode « efficacité ») : affichée à son arrivée
const EXT_LENT = "L'extension tarde à répondre (économie d'énergie du système ?) : affiché dès sa réponse.";
const EXT_SANS_CP = "Code postal non lu sur l'annonce : recherche du DPE impossible depuis le panneau.";
const extNb = v => Number(v).toLocaleString("fr-FR", { maximumFractionDigits: 1 }).replace(/[  ]/g, " ");

const ExtPanneau = {
  hote: null, racine: null, boite: null, replie: false, ferme: null,
  // Crée l'hôte (une seule fois par page) dans <html> pour échapper aux styles et réarrangements du <body> de la page.
  monter() {
    if (this.hote && this.hote.isConnected) return;
    this.hote = document.createElement("dpe-finder-panneau");
    this.racine = this.hote.attachShadow({ mode: "closed" });
    let ok = false;
    try {
      const s = new CSSStyleSheet(); s.replaceSync(EXT_CSS);
      this.racine.adoptedStyleSheets = [s]; ok = this.racine.adoptedStyleSheets.length === 1;
    } catch { /* Firefox (Xray) ou navigateur ancien : <style> */ }
    if (!ok) this.racine.append(extH("style", null, EXT_CSS));
    this.boite = extH("section", { class: "p", role: "complementary", "aria-label": "DPE Finder : analyse de l'annonce" });
    this.racine.append(this.boite);
    document.documentElement.append(this.hote);
  },
  retirer() { if (this.hote) this.hote.remove(); this.hote = null; this.racine = null; this.boite = null; },
  // vue : { annonce, lecture, histo, marche, message } ; histo et marche { attente: true[, lent: true] } : réponse du service worker
  // attendue (lent : plus de 3 s, content/detect.js), la suite s'affiche à son arrivée.
  rendre(vue, actions) {
    this.monter();
    const b = this.boite;
    b.replaceChildren();
    b.classList.toggle("replie", this.replie);
    const btnR = extH("button", { class: "i", type: "button", "aria-expanded": String(!this.replie), "aria-controls": "dpef-c",
      title: this.replie ? "Déplier" : "Replier" }, this.replie ? "▴" : "▾");
    btnR.addEventListener("click", () => { this.replie = !this.replie; actions.replier(this.replie); this.rendre(vue, actions); this.focus(".t button[aria-controls]"); });
    const btnF = extH("button", { class: "i", type: "button", title: "Masquer pour cette annonce", "aria-label": "Masquer le panneau pour cette annonce" }, "×");
    btnF.addEventListener("click", () => actions.fermer());
    const a = vue.annonce;
    // Panneau replié (préférence mémorisée pour toutes les annonces) : le bouton « Retrouver le DPE » reste dans l'en-tête, s'il est
    // utilisable (sans code postal, la raison n'est lisible que panneau déplié : rien d'inactif dans l'en-tête).
    const rechReplie = this.replie && a ? extLienRecherche(a) : null;
    b.append(extH("div", { class: "t" }, extH("h2", null, "DPE Finder"), rechReplie ? this.btnRetrouver(rechReplie, actions) : null, btnR, btnF));
    const c = extH("div", { class: "c", id: "dpef-c" });
    b.append(c);
    if (this.replie) return;
    if (!a) {
      c.append(extH("p", { class: "h" }, vue.message || "Lecture de l'annonce…"));
      if (vue.relire) { const b = extH("button", { type: "button" }, "Relire la page"); b.addEventListener("click", () => actions.relire()); c.append(b); }
      return;
    }
    // Boutons vers le site juste après « Annonce lue » : visibles sans défiler
    c.append(...this.blocLecture(a, vue.lecture), ...this.blocLiens(a, actions));
    c.append(...this.blocDpeProbables(vue, actions)); // DPE officiels probables, sous le bouton « Retrouver le DPE » (content/dpe.js)
    c.append(...this.blocMarche(a, vue.marche, vue.quartier, actions),
      ...(typeof ExtInvestir !== "undefined" ? ExtInvestir.bloc(vue) : []), // section « Investir » (content/investir.js)
      ...this.blocHisto(a, vue.histo, actions));
    const envois = ["le code postal et la commune à geo.api.gouv.fr et au site DPE Finder (données publiques)"];
    if (vue.quartier && vue.quartier.envoye) envois.push("la position arrondie de l'annonce (≈ 100 m) à la Géoplateforme de l'IGN (quartier IRIS)");
    const inv = vue.investir;
    if (inv && inv.loyer && !inv.loyer.erreur) envois.push("le code INSEE à data.gouv.fr (section « Investir »)");
    const envDpe = typeof ExtDpe !== "undefined" ? ExtDpe.envoi(vue) : null;
    if (envDpe) envois.push(envDpe);
    if (extPosApprox(a) && vue.histo && vue.histo.dvfActif === true)
      envois.push("pour rechercher la vente (option activée dans le menu), la position arrondie au cadastre (IGN) et la commune et la section cadastrale à DVF (Etalab), une fois par semaine au plus");
    c.append(extH("p", { class: "h" }, `Lu sur la page que vous consultez, analysé dans votre navigateur ; rien n'est envoyé au portail. Envoyé : ${envois.join(" ; ")}.`));
  },
  focus(sel) { const el = this.racine && this.racine.querySelector(sel); if (el) el.focus(); },

  blocLecture(a, lecture) {
    const lignes = [];
    const ligne = (dt, val, champ) => { if (val) lignes.push(extH("dt", null, dt), extH("dd", null, val, a.sources && a.sources[champ] ? extH("span", { class: "src" }, ` · ${EXT_LIB_SOURCE[a.sources[champ]] || a.sources[champ]}`) : null)); };
    ligne("Prix", a.prix ? extEur(a.prix) : "", "prix");
    ligne("Surface", a.surface ? `${extNb(a.surface)} m²` : "", "surface");
    if (a.prix && a.surface) lignes.push(extH("dt", null, "Prix au m²"), extH("dd", null, `${extEur(a.prix / a.surface)}/m²`));
    ligne("Type", a.type ? (a.type === "maison" ? "Maison" : "Appartement") + (a.pieces ? `, ${a.pieces} pièce${a.pieces > 1 ? "s" : ""}` : "") : "", "type");
    // Étiquette corrigée à la lecture (extNettoyer) : lettre affichée et étiquette réelle, toutes deux visibles
    const etiqLib = extEtiqLibelle(a);
    ligne("DPE", a.dpe ? `${etiqLib || a.dpe}${a.conso ? ` (${extNb(a.conso)} kWh/m²/an)` : ""}` : "", "dpe");
    ligne("GES", a.ges ? `${a.ges}${a.gesVal ? ` (${extNb(a.gesVal)} kg CO₂/m²/an)` : ""}` : "", "ges");
    ligne("Commune", a.ville || a.cp ? [a.ville, a.cp && `(${a.cp})`].filter(Boolean).join(" ") : "", a.ville ? "ville" : "cp");
    const out = [extH("h3", null, "Annonce lue"), extH("dl", null, lignes)];
    const etiqLu = extEtiquette(a.dpe, a.ges); // « énergie A, GES G » : écart impossible, annonce probablement erronée (non corrigée)
    if (etiqLu && etiqLu.incompatible) out.push(extH("p", { class: "note orange", role: "note" }, etiqLu.note));
    if (etiqLib) out.push(extH("p", { class: "h", role: "note" }, `Étiquette énergie ${a.dpeAnnonce} meilleure que la classe GES ${a.ges} : depuis juillet 2021, l'étiquette du DPE est la plus mauvaise des deux, soit ${a.dpe}. Comparaison au marché et lien Investir retiennent ${a.dpe}.`));
    if (!a.prix || !a.surface) out.push(extH("p", { class: "note orange" }, `${!a.prix ? "Prix" : "Surface"} non lu${!a.prix ? "" : "e"} : comparaison impossible.`));
    if (lecture && lecture.raison) out.push(extH("p", { class: "h" }, lecture.raison));
    // Adaptateur dégradé (content/lire.js) : message discret ; le compteur local est visible dans le menu de l'extension
    if (lecture && lecture.degrade) out.push(extH("p", { class: "h", role: "note" }, `Lecture partielle : le site a peut-être changé de format (données structurées « ${lecture.degrade.attendu} » ${lecture.degrade.present ? "inattendues" : "absentes"}) ; annonce lue dans l'affichage et le texte, à vérifier.`));
    out.push(extH("p", { class: "h" }, `Fiabilité de la lecture : ${a.confiance}.`));
    return out;
  },

  // DPE officiels probables de l'annonce (fonction facultative, content/dpe.js) : bloc séparé, placé sous l'annonce lue.
  blocDpeProbables(vue, actions) {
    return typeof ExtDpe !== "undefined" ? ExtDpe.bloc(vue, actions) : [];
  },

  // Prix au m² comparé à la commune entière et, si la position est précise et les données le permettent, au quartier IRIS.
  // Chaque écart est nommé (« −12 % vs médiane commune » / « quartier ») et accompagné de la moitié centrale des ventes (25 % – 75 %).
  blocMarche(a, m, q, actions) {
    const out = [extH("h3", null, "Prix au m² et ventes DVF")];
    const zone = extH("div", { "aria-live": "polite" });
    out.push(zone);
    if (!m || m.attente) { zone.append(extH("p", { class: "h" }, "Chargement des ventes DVF de la commune…", m && m.lent ? ` ${EXT_LENT}` : "")); return out; }
    if (m.erreur) { zone.append(extH("p", { class: "h" }, m.message || m.erreur)); return out; }
    const r = m.resultat;
    if (!r || r.statut === "impossible") { zone.append(extH("p", { class: "h" }, r ? r.message : "Comparaison impossible.")); return out; }
    if (r.statut === "aberrant") { zone.append(extH("p", { class: "note orange" }, r.message)); return out; }
    const COUL = { sous: "bleu", dans: "vert", dessus: "orange" };
    const nb = n => n.toLocaleString("fr-FR");
    const qr = q && q.resultat && q.resultat.statut === "ok" ? q.resultat : null;
    // Quartier IRIS (référence principale quand elle existe)
    if (qr) {
      const v = qr.verdict, ref = qr.ajuste || qr.ref, nomQ = qr.iris.nom || qr.iris.c;
      zone.append(extH("p", { class: `note ${COUL[v.position]}` }, extH("b", null, mkEcartTexte(v.ecart, "quartier")),
        ` (quartier IRIS « ${nomQ} ») : ${extEur(v.m2)}/m² contre une médiane de ${extEur(ref.m2Med)}/m², ${MK_POSITIONS[v.position]} du quartier (25 % à 75 % : ${extEur(ref.m2Bas)} à ${extEur(ref.m2Haut)}/m²).`),
        extH("p", { class: "h" }, `Référence du quartier : ${nb(qr.ref.n)} ${qr.ref.libelle}${qr.ajuste ? ", ajustée selon l'étiquette DPE comme la commune" : ""}.`));
    }
    // Commune entière
    const v = r.verdict, ref = r.ajuste || r.ref;
    const nomC = r.commune.nom || "la commune";
    zone.append(extH("p", { class: qr ? "h" : `note ${COUL[v.position]}` }, extH("b", null, mkEcartTexte(v.ecart, "commune")),
      ` (toute la commune de ${nomC}) : ${extEur(v.m2)}/m² contre une médiane de ${extEur(ref.m2Med)}/m², ${MK_POSITIONS[v.position]} de la commune (25 % à 75 % : ${extEur(ref.m2Bas)} à ${extEur(ref.m2Haut)}/m²).`),
      extH("p", { class: "h" }, `Référence de la commune : ${nb(r.ref.n)} ${r.ref.libelle}${r.commune.periode && r.commune.periode.fin ? `, ventes jusqu'au ${extDateFr(r.commune.periode.fin)}` : ""}.`));
    if (r.adj && r.adj.message) zone.append(extH("p", { class: "h" }, r.ajuste ? `Ajusté selon l'étiquette DPE : ${r.adj.message}` : r.adj.message));
    // État de la recherche du quartier
    if (q && q.autorisation && actions) {
      const b = extH("button", { type: "button", title: "Ouvre les réglages de l'extension pour autoriser l'accès à la Géoplateforme de l'IGN (data.geopf.fr)" }, "Comparer au quartier…");
      b.addEventListener("click", () => actions.autoriser("iris"));
      zone.append(extH("p", { class: "h" }, "Prix par quartier (IRIS) disponibles pour cette commune : pour comparer au quartier de l'annonce, autorisez l'envoi de sa position arrondie (≈ 100 m) à la Géoplateforme de l'IGN."), extH("div", { class: "btns" }, b));
    } else if (q && q.attente) zone.append(extH("p", { class: "h" }, "Recherche du quartier IRIS de l'annonce…"));
    else if (q && q.message) zone.append(extH("p", { class: "h" }, q.message));
    else if (q && q.resultat && !qr) zone.append(extH("p", { class: "h" }, q.resultat.message));
    else if (!q && m.commune && Array.isArray(m.commune.iris) && m.commune.iris.length && !extPosApprox(a))
      zone.append(extH("p", { class: "h" }, "Position de l'annonce imprécise (quartier ou commune) : pas de comparaison au quartier IRIS."));
    if ((qr || r).verdict.position === "sous") zone.append(extH("p", { class: "h" }, "Un prix bas peut signaler une bonne affaire, mais aussi des travaux, un défaut ou une erreur de surface."));
    zone.append(extH("ul", { class: "h" }, [...(qr ? qr.mentions : []), ...r.mentions].map(t => extH("li", null, t))));
    return out;
  },

  blocHisto(a, h, actions) {
    const out = [extH("h3", null, "Historique (vu sur cet ordinateur)")];
    if (!h) { out.push(extH("p", { class: "h" }, "Historique indisponible.")); return out; }
    if (h.attente) { out.push(extH("p", { class: "h" }, "Chargement de l'historique…", h.lent ? ` ${EXT_LENT}` : "")); return out; }
    if (h.erreur) { out.push(extH("p", { class: "h" }, "Historique indisponible : " + h.erreur)); return out; }
    const s = h.resume, e = h.entree;
    if (s.enLigneJours != null)
      out.push(extH("p", null, s.origine === "portail"
        ? s.enLigneJours <= 0 ? `Publiée aujourd'hui selon le portail.` : `En ligne depuis ${extJ(s.enLigneJours)} (1re publication indiquée par le portail : ${extDateFr(s.depuis)}).`
        : s.enLigneJours <= 0 ? `Vue pour la première fois aujourd'hui (date de publication non fournie par le portail).` : `Vue pour la première fois il y a ${extJ(s.enLigneJours)} (${extDateFr(s.depuis)} ; date de publication non fournie par le portail).`));
    if (s.remontee) out.push(extH("p", { class: "note" }, `Annonce remontée ou mise à jour le ${extDateFr(s.remontee.maj)} : publiée à l'origine le ${extDateFr(s.remontee.pub)}.`));
    if (s.baisse > 0) out.push(extH("p", null, extH("span", { class: "baisse" }, `Baisse de ${extEur(s.baisse)} (${extPct(-s.baissePct)})`), ` depuis la première visite (${extEur(s.premierPrix)} le ${extDateFr(e.prix[0].j)}).`));
    else if (s.baisse < 0) out.push(extH("p", null, extH("span", { class: "hausse" }, `Hausse de ${extEur(-s.baisse)} (+${extPct(-s.baissePct)})`), ` depuis la première visite.`));
    if (s.ancienPrixPortail) out.push(extH("p", { class: "h" }, `Le portail affiche un ancien prix de ${extEur(s.ancienPrixPortail)}.`));
    if (e.prix && e.prix.length > 1) out.push(extH("ul", { class: "h" }, e.prix.slice(-8).map(x => extH("li", null, `${extDateFr(x.j)} : ${extEur(x.p)}`))));
    if (!s.baisse && e.prix && e.prix.length <= 1 && e.prem === e.der) out.push(extH("p", { class: "h" }, "Première visite : les changements de prix apparaîtront lors de vos prochaines visites."));
    const r = h.rapproche || { fortes: [], faibles: [] };
    const nomSite = x => (typeof EXT_SITES !== "undefined" && EXT_SITES[x.site]) || x.site;
    for (const o of r.fortes.slice(0, 3)) {
      out.push(extH("p", { class: "note orange" }, `Probablement le même bien, déjà vu le ${extDateFr(o.prem)} sous l'annonce ${nomSite(o)} n° ${o.id}${o.prix ? ` à ${extEur(o.prix)}` : ""}`
        + `${o.datePub ? ` (publiée le ${extDateFr(o.datePub)})` : ""} : mêmes étiquettes, consommation, émissions, surface et code postal. Dans un immeuble neuf ou récent, des lots identiques peuvent avoir le même DPE : à vérifier.`
        + (o.site === a.site && e.datePub && (o.datePub || o.prem) < e.datePub ? " Si c'est bien le même bien, il était en ligne avant la date de publication affichée (republication possible)." : "")));
    }
    if (!r.fortes.length && r.faibles.length) {
      const o = r.faibles[0];
      out.push(extH("p", { class: "note" }, `Bien similaire déjà vu le ${extDateFr(o.prem)} (annonce ${nomSite(o)} n° ${o.id}${o.prix ? `, ${extEur(o.prix)}` : ""}) : même étiquette, surface proche, même code postal. Ce peut être un autre bien.`));
    }
    out.push(...this.blocDvf(e, actions, h.dvfActif !== false));
    return out;
  },

  // Vente DVF probable de l'annonce suivie (core/dvf.js : résultat de la dernière recherche du service worker).
  blocDvf(e, actions, actif) {
    const t = typeof dvfTexte === "function" ? dvfTexte(e, Date.now(), actif) : null;
    if (!t) return [];
    const out = [extH("p", { class: t.classe ? `note ${t.classe}` : "h" }, t.titre)];
    if (t.details.length) out.push(extH("ul", { class: "h" }, t.details.map(x => extH("li", null, x))));
    if (t.lien && actions && extLienAutorise(t.lien)) {
      const b = extH("button", { type: "button", title: "Ouvre l'onglet Estimer de DPE Finder centré sur la vente (ventes DVF à 150 m)" }, "Voir la vente dans DPE Finder");
      b.addEventListener("click", () => actions.ouvrir(t.lien));
      out.push(extH("div", { class: "btns" }, b));
    }
    return out;
  },

  // « Retrouver le DPE de ce bien » (#/dpe?loc=…) : sans code postal, pas de lien (extLienRecherche → null) ; le bouton reste affiché,
  // désactivé, avec la raison (texte visible sous les boutons, ou infobulle dans l'en-tête du panneau replié).
  btnRetrouver(rech, actions, idRaison = null) {
    const b = extH("button", { type: "button", class: "prim", disabled: !rech, "aria-describedby": rech ? null : idRaison,
      title: rech ? "Ouvre DPE Finder dans un nouvel onglet : recherche des DPE de l'ADEME avec les critères de l'annonce (code postal, type, surface, étiquettes, consommation)"
        : EXT_SANS_CP }, "Retrouver le DPE de ce bien");
    if (rech) b.addEventListener("click", () => actions.ouvrir(rech));
    return b;
  },

  blocLiens(a, actions) {
    const rech = extLienRecherche(a), est = extLienEstimer(a);
    const btns = extH("div", { class: "btns" }, this.btnRetrouver(rech, actions, "dpef-sans-cp"));
    if (est && a.surface) {
      const b = extH("button", { type: "button", title: "Ouvre l'onglet Estimer de DPE Finder (adresse à préciser)" }, "Estimer");
      b.addEventListener("click", () => actions.ouvrir(est));
      btns.append(b);
    }
    return rech ? [btns] : [btns, extH("p", { class: "h", id: "dpef-sans-cp" }, EXT_SANS_CP)];
  },
};
