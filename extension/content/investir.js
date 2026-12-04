// ---------------------------------------------------------------------------
// Section repliable « Investir » du panneau : loyer d'annonce estimé, plafond de l'encadrement des loyers, rendements brut et net,
// cash-flow avant impôt (hypothèses éditables), bouton « Ouvrir dans Investir ». Calculs : core/renta.js (fonctions du site).
// Les données ne sont demandées au service worker (bg-investir.js) qu'à l'ouverture de la section (ou si elle a été laissée
// ouverte) : code INSEE vers l'API tabulaire de data.gouv.fr, fichiers d'encadrement de loyerconforme.com. La position de l'annonce
// n'est transmise qu'au service worker (calcul local de la zone), et seulement si elle est précise (rue ou adresse).
// Toutes les valeurs (page et sources tierces) sont insérées par textContent (extH) ; aucun lien tiers : seul le lien vers le site
// DPE Finder est ouvert, par le service worker.
// ---------------------------------------------------------------------------

const EXT_INV_CSS = `
details.inv { margin: 12px 0 4px; border: 1px solid #e3e7eb; border-radius: 8px; padding: 0 8px; }
details.inv > summary { cursor: pointer; padding: 6px 0; font-size: 12px; text-transform: uppercase; letter-spacing: .03em; color: #52606d; font-weight: 700; }
details.inv > summary:focus-visible { outline: 2px solid #0b69a3; outline-offset: 2px; }
details.inv[open] > summary { border-bottom: 1px solid #e3e7eb; margin-bottom: 4px; }
.inv-f { display: grid; grid-template-columns: 1fr 1fr; gap: 4px 8px; margin: 6px 0; }
.inv-f label { display: flex; flex-direction: column; font-size: 11px; color: #52606d; gap: 1px; }
.inv-f input, .inv-f select { font: inherit; font-size: 12px; padding: 2px 4px; border: 1px solid #9aa5b1; border-radius: 4px; background: #fff; color: #1f2933; min-width: 0; }
.inv-f input:focus-visible, .inv-f select:focus-visible { outline: 2px solid #0b69a3; outline-offset: 1px; }
.inv-k { font-size: 15px; font-weight: 700; }
@media (prefers-color-scheme: dark) {
  details.inv { border-color: #3e4c59; } details.inv > summary, .inv-f label { color: #9aa5b1; }
  details.inv[open] > summary { border-color: #3e4c59; }
  .inv-f input, .inv-f select { background: #323f4b; color: #e4e7eb; border-color: #52606d; }
}
`;

// Nombre à 2 décimales au plus, à la française (taux, €/m² des arrêtés).
const eiNb2 = v => Number(v).toLocaleString("fr-FR", { maximumFractionDigits: 2 }).replace(/[\u202f\u00a0]/g, " ");

const ExtInvestir = {
  ouvert: false,  // préférence : section ouverte (écrite par le service worker, lue dans le stockage)
  vue: null,      // vue de l'annonce affichée (les réponses destinées à une autre vue sont ignorées)
  ops: null,      // { valide(), rendre() } fournis par content/detect.js

  envoyer(msg) {
    const api = globalThis.browser ?? globalThis.chrome;
    return new Promise(res => { try { api.runtime.sendMessage(msg).then(res, () => res(null)); } catch { res(null); } });
  },
  // Appelé une fois la commune identifiée (ou non) : prépare l'état de la section ; charge les données si la section est ouverte.
  demarrer(vue, ops) {
    this.vue = vue; this.ops = ops;
    const a = vue.annonce || {};
    vue.investir = vue.investir || { insee: a.insee || null, charge: false, loyer: null, enc: null,
      hyp: { apport: "", taux: "", duree: "", charges: "", taxe: "" }, choix: { epoque: "", zone: "", meuble: false, ignorer: false } };
    vue.investir.insee = a.insee || null;
    if (this.ouvert) this.charger(vue);
  },
  rerendre(vue) {
    if (vue !== this.vue || !this.ops) return;
    if (!(ExtPanneau.hote && ExtPanneau.hote.isConnected)) return; // panneau masqué (×) : il ne réapparaît pas
    // Champ en cours de saisie : focus et position du curseur rendus après la reconstruction du panneau.
    const actif = ExtPanneau.racine && ExtPanneau.racine.activeElement;
    const id = actif && actif.id, pos = actif && typeof actif.selectionStart === "number" ? actif.selectionStart : null;
    if (!this.ops.valide()) return;
    this.ops.rendre();
    if (id) { this.focus(id); const el = ExtPanneau.racine && ExtPanneau.racine.getElementById(id); try { if (el && pos != null) el.setSelectionRange(pos, pos); } catch { /* select */ } }
  },
  charger(vue) {
    const st = vue.investir;
    if (!st || !st.insee) return;
    st.charge = true;
    const a = vue.annonce || {};
    const precis = a.geoPrecis === true && Number.isFinite(a.lat) && Number.isFinite(a.lng);
    if (!st.loyer && !st.loyerEnCours) {
      st.loyerEnCours = true;
      this.envoyer({ t: "loyer", insee: st.insee, type: a.type || null, pieces: a.pieces || null }).then(r => {
        st.loyerEnCours = false;
        st.loyer = r || { erreur: "indisponible", message: "Loyers de la commune indisponibles." };
        this.rerendre(vue);
      });
    }
    if (!st.enc && !st.encEnCours) {
      st.encEnCours = true;
      this.envoyer({ t: "encadrement", insee: st.insee, ...(precis ? { lat: a.lat, lng: a.lng } : {}) }).then(r => {
        st.encEnCours = false;
        st.enc = r || { erreur: "indisponible", message: "Encadrement des loyers : données indisponibles." };
        this.rerendre(vue);
      });
    }
  },
  // Réessai après une erreur (réseau, autorisation) : seules les données en erreur sont redemandées.
  relancer(vue) {
    const st = vue.investir;
    if (!st) return;
    if (st.loyer && st.loyer.erreur) st.loyer = null;
    if (st.enc && st.enc.erreur) st.enc = null;
    this.charger(vue);
    this.rerendre(vue);
  },

  // Bloc du panneau (appelé par ExtPanneau.rendre à chaque rendu).
  bloc(vue) {
    const st = vue.investir;
    const det = extH("details", { class: "inv", open: this.ouvert });
    const corps = extH("div");
    det.append(extH("style", null, EXT_INV_CSS), extH("summary", null, "Investir : loyer et rendement"), corps);
    det.addEventListener("toggle", () => {
      if (det.open === this.ouvert) return; // ouverture initiale (attribut open) : rien à faire
      this.ouvert = det.open;
      this.envoyer({ t: "prefs", set: { investir: det.open } });
      if (det.open) { if (st) this.charger(vue); corps.replaceChildren(...this.contenu(vue)); }
    });
    if (this.ouvert) corps.append(...this.contenu(vue));
    return [det];
  },

  contenu(vue) {
    const st = vue.investir, a = vue.annonce || {};
    if (!st) return [extH("p", { class: "h" }, "Identification de la commune…")];
    if (!st.insee) return [extH("p", { class: "h" }, "Commune non identifiée : loyer et encadrement non disponibles.")];
    if (!st.charge) return [extH("p", { class: "h" }, "Chargement…")];
    // Accès facultatif non accordé (tabular-api.data.gouv.fr, loyerconforme.com) : seule une page de l'extension peut le demander.
    if ((st.loyer && st.loyer.erreur === "autorisation") || (st.enc && st.enc.erreur === "autorisation")) {
      const b = extH("button", { type: "button", class: "prim", title: "Ouvre les réglages de l'extension dans un nouvel onglet" }, "Autoriser la section Investir…");
      b.addEventListener("click", () => this.envoyer({ t: "autoriser", quoi: "investir" }));
      return [extH("p", { class: "h" }, "Cette section interroge deux services publics : l'API de data.gouv.fr (Carte des loyers, code INSEE de la commune envoyé) et loyerconforme.com (fichiers publics de l'encadrement, aucune donnée de l'annonce envoyée). Leur accès est facultatif : autorisez-le dans les réglages de l'extension, puis revenez sur cette annonce."),
        extH("div", { class: "btns" }, b)];
    }
    const loyer = st.loyer && !st.loyer.erreur ? st.loyer : null;
    const enc = st.enc && st.enc.ctx ? rtEncadrement(st.enc.ctx, a, st.choix) : null;
    const resultats = extH("div");
    const majResultats = () => resultats.replaceChildren(...this.resultats(vue, loyer, enc));
    const out = [...this.blocLoyer(a, st, loyer), ...this.blocEncadrement(vue, st, enc), ...this.formulaire(vue, majResultats)];
    majResultats();
    out.push(resultats);
    if ((st.loyer && st.loyer.erreur) || (st.enc && st.enc.erreur)) {
      const b = extH("button", { type: "button" }, "Réessayer");
      b.addEventListener("click", () => this.relancer(vue));
      out.push(extH("div", { class: "btns" }, b));
    }
    out.push(extH("p", { class: "h" }, "Section Investir : le code INSEE de la commune est envoyé à l'API de data.gouv.fr (Carte des loyers) ; les fichiers d'encadrement sont téléchargés depuis loyerconforme.com sans donnée de l'annonce ; la position de l'annonce reste dans votre navigateur."));
    return out;
  },

  blocLoyer(a, st, loyer) {
    const out = [extH("h3", null, "Loyer d'annonce estimé")];
    if (!st.loyer) { out.push(extH("p", { class: "h" }, "Chargement des loyers de la commune…")); return out; }
    if (!loyer) { out.push(extH("p", { class: "h" }, st.loyer.message || "Loyers de la commune indisponibles.")); return out; }
    const l = loyer.row ? invNormLoyer(loyer.row) : null;
    if (!l) { out.push(extH("p", { class: "h" }, `Aucun loyer pour cette commune dans la Carte des loyers (${loyer.res.label}).`)); return out; }
    const m = invLoyer(a.surface, l);
    const m2 = `${eiNb2(l.m2)} €/m²`;
    if (m) out.push(extH("p", null, extH("span", { class: "inv-k" }, `${extEur(m.mensuel)} par mois`), ` charges comprises (${m2})`,
      m.bas != null && m.haut != null ? `, fourchette ${extEur(m.bas)} à ${extEur(m.haut)}` : "", "."));
    else out.push(extH("p", null, `${m2} charges comprises (surface non lue : loyer mensuel non calculé).`));
    out.push(extH("p", { class: "h" }, `Carte des loyers (ANIL, annonces 2024), ${loyer.res.label}${l.libelle ? `, ${l.libelle}` : ""} : loyer d'annonce charges comprises, pas un loyer signé.${a.type ? "" : " Type de bien non lu : appartement supposé."}`));
    for (const w of invFiabilite(l)) out.push(extH("p", { class: "note orange" }, w));
    return out;
  },

  blocEncadrement(vue, st, enc) {
    const out = [extH("h3", null, "Encadrement des loyers")];
    if (!st.enc) { out.push(extH("p", { class: "h" }, "Vérification de l'encadrement des loyers…")); return out; }
    if (!enc) { out.push(extH("p", { class: "h" }, st.enc.message || "Encadrement des loyers : données indisponibles.")); return out; }
    const attribution = `Données : ${ENC_ATTRIBUTION} (loyerconforme.com).`;
    if (enc.statut === "hors") { out.push(extH("p", { class: "h" }, `Commune hors des territoires d'encadrement des loyers. ${attribution}`)); return out; }
    if (enc.statut === "horsPerimetre") { out.push(extH("p", { class: "h" }, `La commune n'est encadrée qu'en partie (${enc.territoire}) et l'annonce est hors du périmètre. Indicatif : seul l'arrêté préfectoral fait foi. ${attribution}`)); return out; }
    const a = enc.arrete || {};
    // Plafond
    if (enc.statut === "manque") out.push(extH("p", { class: "h" }, "Nombre de pièces et surface non lus : plafond non calculé."));
    else if (enc.statut === "vide") out.push(extH("p", { class: "h" }, "Aucune valeur de référence pour ces critères dans l'arrêté."));
    else {
      const m2 = v => `${eiNb2(v)} €/m²`;
      if (enc.plafondBas != null)
        out.push(extH("p", null, "Plafond : ", extH("span", { class: "inv-k" }, enc.plafond != null ? `${extEur(enc.plafond)} par mois` : `${extEur(enc.plafondBas)} à ${extEur(enc.plafondHaut)} par mois`), " hors charges",
          enc.fourchette ? ` (fourchette : ${[enc.epoqueSource === "fourchette" ? (enc.epoquesRestreintes ? `époque ${enc.epoquesRestreintes.join(" ou ")}` : "époque de construction inconnue") : "", enc.zoneSource === "fourchette" ? "zone non déterminée" : "", enc.epoqueSource !== "fourchette" && enc.zoneSource !== "fourchette" ? "quartiers de la zone" : ""].filter(Boolean).join(", ")})` : "", "."));
      out.push(extH("p", { class: "h" }, `Loyer de référence majoré : ${enc.majore != null ? m2(enc.majore) : `${m2(enc.majoreBas)} à ${m2(enc.majoreHaut)}`} hors charges, ${enc.meuble ? "location meublée" : "location non meublée"}, ${enc.pieces === 4 ? "4 pièces et plus" : `${enc.pieces} pièce${enc.pieces > 1 ? "s" : ""}`}${enc.epoque ? `, construction ${enc.epoque}` : ""}. Un complément de loyer peut s'y ajouter pour des caractéristiques exceptionnelles.`));
    }
    out.push(extH("p", { class: "h" }, enc.zoneTexte || ""));
    // Choix : époque, zone, meublé
    const f = extH("div", { class: "inv-f" });
    const select = (id, lib, options, val, maj) => {
      const s = extH("select", { id });
      for (const [v, t] of options) { const o = extH("option", { value: v }, t); if (v === val) o.selected = true; s.append(o); }
      s.addEventListener("change", () => { maj(s.value); this.rerendre(vue); this.focus(id); });
      f.append(extH("label", { for: id }, lib, s));
    };
    const restr = enc.epoquesRestreintes; // année de l'annonce compatible avec plusieurs époques : fourchette de celles-ci
    const libEpoque = enc.epoqueSource === "annonce" || restr ? `Construction (année ${vue.annonce.annee} lue sur l'annonce)` : "Époque de construction";
    select("dpef-inv-ep", libEpoque, [...(restr ? [["", `${restr.join(" ou ")} (fourchette)`]] : []), [RT_TOUTES, "Toutes (fourchette)"], ...enc.epoques.map(e => [e, e])],
      enc.epoqueSource === "fourchette" ? (restr ? "" : RT_TOUTES) : enc.epoque, v => { st.choix.epoque = v; });
    if (enc.zones.length > 1) { // la zone trouvée par la position peut être corrigée (position approximative)
      const auto = st.enc.ctx.zoneAuto;
      select("dpef-inv-zn", "Zone de l'arrêté", [["", auto ? `D'après la position (${enc.zonesNoms[auto.zone] || "zone " + auto.zone})` : "Toutes (fourchette)"],
        ...enc.zones.map(z => [z, enc.zonesNoms[z] || "Zone " + z])], enc.zoneChoisie, v => { st.choix.zone = v; });
    }
    select("dpef-inv-mb", "Location", [["0", "Non meublée"], ["1", "Meublée"]], enc.meuble ? "1" : "0", v => { st.choix.meuble = v === "1"; });
    out.push(f);
    // Arrêté, avertissements, statut juridique, attribution
    const etat = enc.etat === "actif" ? `arrêté ${a.arrete_date ? `du ${extDateFr(a.arrete_date)}, ` : ""}en vigueur du ${extDateFr(a.date_debut)}${a.date_fin ? ` au ${extDateFr(a.date_fin)}` : ""}`
      : enc.etat === "echu" ? `dernier arrêté échu le ${extDateFr(a.date_fin)}` : `arrêté applicable à partir du ${extDateFr(a.date_debut)}`;
    out.push(extH("p", { class: "h" }, `Territoire : ${enc.territoire} · ${etat}.`));
    for (const w of enc.avertissements) out.push(extH("p", { class: "note orange" }, w));
    if (enc.statut === "ok" && enc.plafondBas != null) {
      // Le plafond s'applique par défaut au loyer retenu ; case « ignorer l'encadrement »
      out.push(extH("p", { class: "h" }, enc.plafond != null ? `Le rendement et le cash-flow retiennent le loyer estimé hors charges, plafonné à ${extEur(enc.plafond)}.`
        : `Le rendement et le cash-flow retiennent le loyer estimé hors charges, plafonné au bas de la fourchette (${extEur(enc.plafondBas)}) par prudence, tant que la zone ou l'époque n'est pas connue.`));
      const id = "dpef-inv-ign", cb = extH("input", { id, type: "checkbox" });
      cb.checked = !!st.choix.ignorer;
      cb.addEventListener("change", () => { st.choix.ignorer = cb.checked; this.rerendre(vue); this.focus(id); });
      out.push(extH("label", { for: id, class: "h" }, cb, " Ignorer l'encadrement dans le calcul (loyer estimé, même au-dessus du plafond légal)"));
    }
    out.push(extH("p", { class: "h" }, `Indicatif : seul l'arrêté préfectoral fait foi. ${attribution} Arrêté et source officielle : onglet Investir du site.`));
    out.push(extH("details", null, extH("summary", { class: "h" }, `Statut juridique : ${ENC_STATUT.resume}`),
      extH("p", { class: "h" }, `${ENC_STATUT.texte} (vérifié le ${extDateFr(ENC_STATUT.verifie_le)}).`)));
    return out;
  },

  // Hypothèses éditables : à chaque saisie, seuls les résultats sont recalculés (le champ garde le focus).
  formulaire(vue, maj) {
    const st = vue.investir, D = INV_FIN_DEFAUT;
    const f = extH("div", { class: "inv-f" });
    const champ = (k, lib, place) => {
      const id = "dpef-inv-" + k;
      const i = extH("input", { id, type: "text", inputmode: "decimal", autocomplete: "off", placeholder: place });
      i.value = st.hyp[k] || "";
      i.addEventListener("input", () => { st.hyp[k] = i.value.slice(0, 20); maj(); });
      f.append(extH("label", { for: id }, lib, i));
    };
    champ("apport", "Apport (€)", "0");
    champ("taux", "Taux du crédit (%)", String(D.taux).replace(".", ","));
    champ("duree", "Durée (années)", String(D.duree));
    champ("charges", "Charges de copro. (€/an)", "inconnues");
    champ("taxe", "Taxe foncière (€/an)", "inconnue");
    return [extH("h3", null, "Rendement et cash-flow"), f,
      extH("p", { class: "h" }, `Par défaut : apport nul, crédit sur ${D.duree} ans au taux de ${String(D.taux).replace(".", ",")} %, assurance emprunteur ${String(D.assur).replace(".", ",")} % du capital par an, frais de notaire ${String(INV_FRAIS_DEFAUT).replace(".", ",")} % du prix, vacance ${D.vac} mois par an. Taux : ${D.tauxSource}, à remplacer par l'offre de votre banque.`)];
  },

  resultats(vue, loyer, enc) {
    const a = vue.annonce || {}, st = vue.investir;
    const out = [];
    // Plafond seul : seulement si les loyers de la commune sont chargés sans erreur et sans ligne exploitable (pas pendant le
    // chargement ni après une erreur), comme le site.
    const sansLoyer = !!loyer && !(loyer.row && invNormLoyer(loyer.row));
    const c = rtCalcul(a, loyer && loyer.row, st.hyp, { enc, ignorer: st.choix.ignorer, sansLoyer });
    const lib = { apport: "apport", taux: "taux", duree: "durée", charges: "charges", taxe: "taxe foncière" };
    if (c.hyp.invalides.length) out.push(extH("p", { class: "note orange" }, `Valeur illisible ou hors limites (${c.hyp.invalides.map(k => lib[k]).join(", ")}) : valeur par défaut utilisée.`));
    const pct = v => v == null || !Number.isFinite(v) ? "–" : v.toLocaleString("fr-FR", { minimumFractionDigits: 1, maximumFractionDigits: 2 }) + " %";
    const signe = v => { const r = Math.round(v); return (r > 0 ? "+" : r < 0 ? "−" : "") + extEur(Math.abs(r)); };
    if (!c.loyer) out.push(extH("p", { class: "h" }, st.loyer ? "Loyer non estimé : rendement non calculé." : "Rendement : en attente du loyer estimé."));
    else if (!c.rend) out.push(extH("p", { class: "h" }, "Prix non lu : rendement non calculé."));
    else {
      const r = c.rend, L = c.loyer, E = c.enc;
      const hc = L.hc ? "hors charges" : "charges comprises";
      out.push(extH("p", null, "Loyer retenu : ", extH("span", { class: "inv-k" }, `${extEur(L.mensuel)} par mois`), ` ${hc}`,
        L.source === "plafond" ? " (plafond de l'encadrement)" : "",
        L.source === "plafond-seul" ? ` (plafond de l'encadrement retenu seul, faute de loyer d'annonce pour la commune${E && E.fourchette ? ", bas de la fourchette" : ""} : loyer maximal légal, pas un loyer de marché)` : "",
        L.base === "part" && c.loyerCC ? ` : loyer d'annonce ${extEur(c.loyerCC.mensuel)} moins les charges récupérables estimées à ${RT.INV_PART_RECUP.defaut} % des charges de copropriété (hypothèse)`
          : L.base === "cc" && L.source === "estime" ? " (approximation : charges de copropriété inconnues, rendement et cash-flow surestimés)" : "", "."));
      if (E && E.depassement >= 0.5) out.push(extH("p", { class: "note orange" }, `Au-dessus du plafond : +${extEur(E.depassement)} par mois${E.fourchette ? " (bas de la fourchette)" : ""}${E.ignore ? " ; encadrement ignoré à votre demande : loyer contestable par le locataire" : " ; loyer ramené au plafond"}${L.base === "cc" ? " (loyer charges comprises comparé à un plafond hors charges : écart surestimé)" : ""}.`));
      out.push(extH("p", null, "Rendement brut : ", extH("span", { class: "inv-k" }, pct(r.brut)),
        c.rendBas && c.rendHaut ? ` (fourchette ${pct(c.rendBas.brut)} à ${pct(c.rendHaut.brut)})` : "",
        ` : loyer retenu ${hc} × 12 / coût total ${extEur(r.cout)} (prix ${extEur(a.prix)} + frais de notaire ${extEur(r.fraisEur)}).`));
      if (r.net != null) out.push(extH("p", null, "Rendement net de charges : ", extH("span", { class: "inv-k" }, pct(r.net)),
        ` (après ${[L.chargesNR != null ? "charges non récupérables estimées" : "", c.hyp.taxe != null ? "taxe foncière" : ""].filter(Boolean).join(" et ")}, avant impôt et vacance).`));
      else out.push(extH("p", { class: "h" }, "Rendement net : renseignez les charges de copropriété et la taxe foncière annuelles."));
      if (c.cf && c.fin) {
        out.push(extH("p", null, "Cash-flow avant impôt : ", extH("span", { class: "inv-k" }, `${signe(c.cf.avantImpot)} par mois`),
          ` (crédit ${extEur(c.fin.total)} par mois assurance comprise : ${extEur(c.fin.capital)} sur ${eiNb2(c.hyp.duree)} ans à ${eiNb2(c.hyp.taux)} % ; loyer encaissé ${extEur(c.cf.encaisse)} par mois en moyenne`
          + `${c.cf.chargesAn ? `, charges et taxe ${extEur(c.cf.chargesAn / 12)}` : ""}).`));
        if (c.lhc && c.lhc.base === "cc" && L.source === "estime") out.push(extH("p", { class: "h" }, "Approximation : loyer charges comprises (charges récupérables inconnues), sans charges de copropriété ni assurance du propriétaire."));
      }
    }
    out.push(extH("ul", { class: "h" }, [...RT_MENTIONS, "Cash-flow : loyer retenu encaissé (vacance déduite) moins taxe foncière, charges non récupérables et mensualité du crédit, avant impôt ; fiscalité (dont LMNP au réel) et autres charges dans l'onglet Investir."].map(t => extH("li", null, t))));
    const lien = rtLienInvestir(a, st.hyp, enc, st.choix.ignorer);
    if (lien && enc && enc.statut === "ok" && enc.piecesEstimees) out.push(extH("p", { class: "h" }, "Nombre de pièces estimé : à préciser dans l'onglet Investir pour obtenir le plafond."));
    if (lien) {
      const b = extH("button", { type: "button", class: "prim", title: "Ouvre l'onglet Investir de DPE Finder dans un nouvel onglet, prérempli avec l'annonce et vos hypothèses" }, "Ouvrir dans Investir");
      b.addEventListener("click", () => this.envoyer({ t: "ouvrir", url: lien }));
      out.push(extH("div", { class: "btns" }, b));
    }
    return out;
  },

  focus(id) {
    try { const el = ExtPanneau.racine && ExtPanneau.racine.getElementById(id); if (el) el.focus(); } catch { /* panneau retiré */ }
  },
};

// Préférence « section ouverte » (lue une fois par page ; le panneau est rendu de nouveau à l'arrivée des données) : lue dans le
// stockage (extLirePrefs, content/panel.js), sans attendre le service worker, qui peut être figé quand le panneau s'affiche.
if (typeof extLirePrefs === "function") extLirePrefs().then(p => { if (p && typeof p.investir === "boolean") ExtInvestir.ouvert = p.investir; });
