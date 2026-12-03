// ---------------------------------------------------------------------------
// Bloc « DPE officiels probables » du panneau : les 1 à 3 DPE de la base ADEME (DPE Logements existants, depuis juillet 2021) qui
// correspondent le mieux à l'annonce, avec leur niveau de confiance, un bouton vers leur fiche sur le site DPE Finder (#/bien/…) et
// un bouton « Voir tous les résultats » (#/dpe?…, recherche complète sur le site).
// Fonction facultative (autorisation « dpe » accordée dans le menu de l'extension). Le script de contenu ne fait aucune requête : il
// transmet au service worker (bg-dpe.js) les seuls critères de l'annonce (code postal, type, surface, consommation, émissions,
// étiquettes) ; le service worker interroge l'ADEME et classe les DPE comme le site (core/dpe.js).
// Valeurs insérées par textContent (extH) ; seuls des liens vers le site DPE Finder sont ouverts, par le service worker.
// ---------------------------------------------------------------------------

const EXT_DPE_COUL = { "tres-probable": "vert", probable: "bleu", faible: "orange" }; // couleurs de la confiance (site : CONF_CLASS)
const EXT_DPE_TYPES = { appartement: "Appartement", maison: "Maison", immeuble: "Immeuble" };

const ExtDpe = {
  vue: null,  // vue de l'annonce affichée (les réponses destinées à une autre vue sont ignorées)
  ops: null,  // { valide(), rendre() } fournis par content/detect.js

  envoyer(msg) {
    const api = globalThis.browser ?? globalThis.chrome;
    return new Promise(res => { try { api.runtime.sendMessage(msg).then(res, () => res(null)); } catch { res(null); } });
  },
  // Critères transmis au service worker : rien d'autre de l'annonce (ni adresse sur le portail, ni identifiant, ni prix, ni position).
  // Étiquette affichée par l'annonce (dpeAnnonce quand extNettoyer l'a corrigée) : la recherche applique elle-même le double seuil.
  criteres(a) {
    return { cp: a.cp, type: a.type, surface: a.surface, conso: a.conso, gesVal: a.gesVal, dpe: a.dpeAnnonce || a.dpe, ges: a.ges };
  },
  // Appelé une fois l'annonce lue et enregistrée.
  demarrer(vue, ops) {
    this.vue = vue; this.ops = ops;
    this.charger(vue);
  },
  charger(vue) {
    vue.dpe = { attente: true };
    this.envoyer({ t: "dpe", annonce: this.criteres(vue.annonce || {}) }).then(r => {
      if (vue !== this.vue) return;
      if (!r) vue.dpe = { erreur: "indisponible", message: "DPE probables : service de l'extension indisponible (rechargez la page)." };
      else if (r.erreur === "autorisation") vue.dpe = { autorisation: true };
      else if (r.erreur === "criteres") vue.dpe = { criteres: true, message: r.message };
      else if (r.erreur) vue.dpe = { erreur: r.erreur, message: r.message || "DPE probables indisponibles.", envoye: r.erreur === "reseau" };
      else vue.dpe = { resultat: r, envoye: !r.cache }; // résultat gardé (24 h) : rien d'envoyé cette fois
      this.rerendre(vue);
    });
  },
  // Autorisation accordée dans le menu, ou nouvel essai après une erreur.
  relancer(vue) {
    if (!vue || vue !== this.vue || !vue.dpe || !(vue.dpe.autorisation || vue.dpe.erreur)) return;
    this.charger(vue);
    this.rerendre(vue);
  },
  rerendre(vue) {
    if (vue !== this.vue || !this.ops || !this.ops.valide()) return;
    if (!(ExtPanneau.hote && ExtPanneau.hote.isConnected)) return; // panneau masqué (×) : il ne réapparaît pas
    // Champ en cours de saisie (section « Investir ») : focus et curseur rendus après la reconstruction du panneau.
    const actif = ExtPanneau.racine && ExtPanneau.racine.activeElement;
    const id = actif && actif.id, pos = actif && typeof actif.selectionStart === "number" ? actif.selectionStart : null;
    this.ops.rendre();
    if (!id) return;
    try {
      const el = ExtPanneau.racine && ExtPanneau.racine.getElementById(id);
      if (el) { el.focus(); if (pos != null) el.setSelectionRange(pos, pos); }
    } catch { /* select, panneau retiré */ }
  },
  // Ligne du pied du panneau (« Envoyé : … »), ou null si rien n'a été envoyé à l'ADEME.
  envoi(vue) {
    return vue && vue.dpe && vue.dpe.envoye
      ? "les critères de l'annonce (code postal, type, surface, consommation, émissions, étiquettes) à l'ADEME (DPE probables)" : null;
  },

  // Bloc du panneau (appelé par ExtPanneau.rendre à chaque rendu).
  bloc(vue, actions) {
    const a = vue.annonce || {}, st = vue.dpe;
    const out = [extH("h3", null, "DPE officiels probables")];
    const zone = extH("div", { "aria-live": "polite" });
    out.push(zone);
    const rech = extLienRecherche(a);
    const btnTous = () => {
      if (!rech || !actions) return null;
      const b = extH("button", { type: "button", title: "Ouvre DPE Finder dans un nouvel onglet : tous les DPE compatibles avec l'annonce (tolérances réglables, élargissement)" }, "Voir tous les résultats");
      b.addEventListener("click", () => actions.ouvrir(rech));
      return b;
    };
    if (!st || st.attente) { zone.append(extH("p", { class: "h" }, "Recherche dans la base ADEME des DPE…")); return out; }
    // Fonction non activée : une ligne et un bouton (le bouton « Retrouver le DPE de ce bien », juste au-dessus, reste disponible)
    if (st.autorisation) {
      const b = actions && extH("button", { type: "button", title: "Ouvre les réglages de l'extension pour autoriser l'accès à l'API de l'ADEME (data.ademe.fr) : seuls les critères de l'annonce (code postal, type, surface, consommation, émissions, étiquettes) lui sont envoyés, jamais l'annonce elle-même" }, "Afficher les DPE probables…");
      if (b) b.addEventListener("click", () => actions.autoriser("dpe"));
      zone.append(extH("p", { class: "h" }, "Fonction facultative : les DPE de l'ADEME les plus proches de l'annonce (critères envoyés, jamais l'annonce elle-même). ", b));
      return out;
    }
    if (st.criteres || st.erreur) {
      zone.append(extH("p", { class: "h" }, st.message));
      const r = st.erreur && actions ? extH("button", { type: "button" }, "Réessayer") : null;
      if (r) { r.addEventListener("click", () => this.relancer(vue)); zone.append(extH("div", { class: "btns" }, r)); }
      return out;
    }
    const res = st.resultat || {};
    const cands = Array.isArray(res.candidats) ? res.candidats : [];
    const nb = Number(res.n) || 0;
    // Étiquettes de l'annonce incohérentes (énergie meilleure que GES) : la recherche a porté sur la classe GES (core/dpe.js).
    if (typeof res.incoherence === "string" && res.incoherence) zone.append(extH("p", { class: "note orange" }, res.incoherence));
    if (res.trop && nb > 0) {
      const auMoins = res.tronque && res.filtre ? "au moins " : "";
      zone.append(extH("p", { class: "h" }, `Trop de DPE semblables pour en désigner un : ${auMoins}${nb.toLocaleString("fr-FR")} DPE compatible${nb > 1 ? "s" : ""}`
        + `${res.exAequo >= 2 ? `, dont ${res.exAequo} au même score` : res.tronque && res.filtre ? " (les plus récents seulement ont été lus)" : ""}. Les critères de l'annonce`
        + `${!a.conso ? " (consommation non lue)" : ""} ne suffisent pas. Affinez la recherche sur le site (étage, année, adresse).`));
      const t = btnTous();
      if (t) zone.append(extH("div", { class: "btns" }, t));
      return out;
    }
    if (!cands.length) {
      // Aucun DPE retenu parmi les plus récents lus, d'autres non lus : « aucun » serait faux.
      zone.append(extH("p", { class: "h" }, res.tronque
        ? `Aucun DPE compatible parmi les ${(Number(res.lus) || 0).toLocaleString("fr-FR")} DPE les plus récents lus${res.ecartes ? ` (${res.ecartes} écarté${res.ecartes > 1 ? "s" : ""} : consommation ou étiquette incompatible)` : ""} ; d'autres, plus anciens, n'ont pas été lus : voyez tous les résultats sur le site.`
        : "Aucun DPE de la base ADEME ne correspond aux critères de l'annonce. Causes possibles : DPE établi avant juillet 2021 (absent de la base), valeurs ou étiquettes de l'annonce arrondies ou erronées, logement sans DPE publié."));
      const t = btnTous();
      if (t) zone.append(extH("div", { class: "btns" }, t));
      return out;
    }
    for (const c of cands) zone.append(this.carte(c, res, actions));
    if (res.exAequo >= 2) zone.append(extH("p", { class: "note orange" }, `${res.exAequo} DPE ont le même score : lots semblables possibles (même immeuble, même surface). Vérifiez l'adresse, l'étage et la date avant de conclure.`));
    else if (!res.meilleur && cands[0].conf && cands[0].conf.level === "faible") zone.append(extH("p", { class: "note orange" }, "Aucune correspondance sûre : le DPE du bien peut être absent de la base ou les valeurs de l'annonce inexactes."));
    const n = nb;
    zone.append(extH("p", { class: "h" }, `${res.tronque && res.filtre ? "Au moins " : ""}${n.toLocaleString("fr-FR")} DPE compatible${n > 1 ? "s" : ""} dans la base ADEME${res.tronque ? ` (${Number(res.lus) || 0} DPE les plus récents lus : d'autres peuvent correspondre, pas de « meilleure correspondance » affirmée)` : ""}`
      + `${res.ecartes ? ` ; ${res.ecartes} écarté${res.ecartes > 1 ? "s" : ""} (consommation ou étiquette incompatible, même avant le recalcul 2026)` : ""}.`
      + `${!a.conso ? " Consommation non lue sur l'annonce : correspondance moins sûre." : ""}`));
    zone.append(extH("p", { class: "h" }, "Correspondance estimée à partir des valeurs de l'annonce, avec le score du site DPE Finder : pas une certitude. Seul le DPE remis par le vendeur fait foi."));
    const t = btnTous();
    if (t) zone.append(extH("div", { class: "btns" }, t));
    return out;
  },

  // Un DPE candidat : confiance, adresse, date, étiquettes, surface, consommation, émissions, bouton vers sa fiche.
  carte(c, res, actions) {
    const conf = c.conf ? c.conf.label : "Correspondance non évaluée";
    const titre = [conf, c.meilleur ? "meilleure correspondance" : "", res.exAequo >= 2 && c.score != null && c.score === res.candidats[0].score ? "ex aequo" : ""].filter(Boolean).join(" · ");
    const nb = v => v == null ? null : extNb(v);
    const valeurs = [c.date ? `DPE du ${extDateFr(c.date)}` : "DPE (date inconnue)",
      c.etiq || c.etiqGes ? `énergie ${c.etiq || "?"}, GES ${c.etiqGes || "?"}` : "",
      c.surface != null ? `${nb(c.surface)} m²` : "",
      c.conso != null ? `${nb(c.conso)} kWh/m²/an` : "",
      c.ges != null ? `${nb(c.ges)} kg CO₂/m²/an` : ""].filter(Boolean).join(" · ");
    const notes = [];
    if (c.avant && c.avant.ep != null) notes.push(`Valeur de l'annonce = avant le recalcul 2026 (${nb(c.avant.ep)} kWh/m²/an${c.avant.etiq ? `, classe ${c.avant.etiq}` : ""}).`);
    if (c.validite) notes.push(c.validite + ".");
    if (c.petite) notes.push("Moins de 40 m², DPE d'avant juillet 2024 : classe peut-être révisable.");
    const box = extH("div", { class: `note ${(c.conf && EXT_DPE_COUL[c.conf.level]) || ""}`.trim() },
      extH("div", null, extH("b", null, titre), c.score != null ? extH("span", { class: "src" }, ` (score ${c.score}/100)`) : null),
      extH("div", null, [c.adresse || "Adresse non publiée", c.type ? ` (${EXT_DPE_TYPES[c.type] || c.type})` : ""].join("")),
      c.compl ? extH("div", { class: "h" }, c.compl) : null,
      extH("div", null, valeurs),
      notes.length ? extH("div", { class: "h" }, notes.join(" ")) : null);
    const lien = extLienFiche(c.numero);
    if (lien && actions && extLienAutorise(lien)) {
      const b = extH("button", { type: "button", title: `Ouvre la fiche du DPE n° ${c.numero} sur DPE Finder dans un nouvel onglet` }, "Voir la fiche");
      b.addEventListener("click", () => actions.ouvrir(lien));
      box.append(extH("div", { class: "btns" }, b));
    }
    return box;
  },
};
