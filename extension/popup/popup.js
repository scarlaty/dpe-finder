// Menu de l'extension : annonces suivies, suppression, effacement, export / import JSON (local), autorisations d'accès.
// Données insérées par textContent uniquement (elles proviennent de pages de portails).
(() => {
  const api = globalThis.browser ?? globalThis.chrome;
  const $ = s => document.querySelector(s);
  const envoyer = msg => api.runtime.sendMessage(msg).catch(() => null); // forme « promesse » (Chrome MV3, Firefox)
  const enOnglet = new URLSearchParams(location.search).has("onglet");
  if (enOnglet) document.body.classList.add("onglet");
  const firefox = api.runtime.getURL("").startsWith("moz-extension:");
  const ORIGINES = ["https://www.leboncoin.fr/*", "https://www.seloger.com/*", "https://geo.api.gouv.fr/*", "https://scarlaty.github.io/*",
    "https://tabular-api.data.gouv.fr/*", "https://loyerconforme.com/*"]; // deux dernières : section « Investir » du panneau
  const msg = t => { $("#msg").textContent = t; };
  const el = (tag, attrs, ...enfants) => {
    const e = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) e.setAttribute(k, v);
    for (const c of enfants) if (c != null && c !== "") e.append(c instanceof Node ? c : document.createTextNode(String(c)));
    return e;
  };

  async function afficher() {
    const r = await envoyer({ t: "liste" });
    const ul = $("#liste");
    ul.replaceChildren();
    if (!r || r.erreur) { msg("Historique indisponible."); return; }
    $("#compte").textContent = r.annonces.length ? `${r.annonces.length} annonce${r.annonces.length > 1 ? "s" : ""} vue${r.annonces.length > 1 ? "s" : ""} (au plus ${r.max.toLocaleString("fr-FR")})` : "";
    $("#vide").hidden = r.annonces.length > 0;
    for (const e of r.annonces.slice(0, 300)) {
      const s = e.resume, site = EXT_SITES[e.site] || e.site;
      const titre = /^https:\/\//.test(e.url || "") ? el("a", { href: e.url, target: "_blank", rel: "noopener noreferrer" }, e.libelle) : el("span", null, e.libelle);
      const prix = s.prixActuel ? extEur(s.prixActuel) : "prix inconnu";
      const ligne2 = el("div", { class: "h" }, `${site} · ${prix}`);
      if (s.baisse > 0) ligne2.append(" · ", el("span", { class: "baisse" }, `−${extEur(s.baisse)} (−${s.baissePct.toLocaleString("fr-FR", { maximumFractionDigits: 1 })} %)`));
      const ligne3 = el("div", { class: "h" }, `Vue le ${extDateFr(e.der)}${s.enLigneJours != null ? ` · ${s.origine === "portail" ? "en ligne depuis" : "suivie depuis"} ${s.enLigneJours} j` : ""}${s.remontee ? ` · remontée le ${extDateFr(s.remontee.maj)}` : ""}`);
      const suppr = el("button", { type: "button", class: "x", "aria-label": `Supprimer ${e.libelle} de l'historique`, title: "Supprimer" }, "×");
      suppr.addEventListener("click", async () => { await envoyer({ t: "suppr", cle: e.cle }); msg("Annonce supprimée de l'historique."); afficher(); });
      ul.append(el("li", null, el("div", { class: "d" }, titre, ligne2, ligne3), suppr));
    }
    if (r.annonces.length > 300) ul.append(el("li", { class: "h" }, `… et ${r.annonces.length - 300} autres (exportez pour tout voir).`));
    let ok = true;
    try { ok = await api.permissions.contains({ origins: ORIGINES }); } catch { /* API absente : rien à proposer */ }
    $("#autorisation").hidden = ok;
  }

  // Option : badges des pages de résultats (activés par défaut ; appliqués sans rechargement des onglets).
  let badgesTouche = false;
  envoyer({ t: "prefs" }).then(p => { if (!badgesTouche) $("#badges").checked = !(p && p.badges === false); });
  $("#badges").addEventListener("change", async ev => {
    badgesTouche = true;
    const on = ev.target.checked;
    const r = await envoyer({ t: "prefs", set: { badges: on } });
    msg(r && r.badges === on ? (on ? "Badges activés dans les résultats de recherche." : "Badges désactivés.") : "Préférence non enregistrée.");
  });
  $("#autoriser").addEventListener("click", async () => {
    try {
      const ok = await api.permissions.request({ origins: ORIGINES }); // geste de l'utilisateur : obligatoire
      msg(ok ? "Accès accordé. Rechargez la page de l'annonce." : "Accès refusé.");
    } catch (e) { msg("Demande impossible : " + (e && e.message || e)); }
    afficher();
  });
  // Confirmation en deux clics (confirm() n'est pas fiable dans le menu d'une extension, notamment sous Firefox).
  let confirmation = null;
  $("#effacer").addEventListener("click", async ev => {
    const b = ev.currentTarget;
    if (!confirmation) {
      b.textContent = "Confirmer : tout effacer";
      msg("Cliquez à nouveau dans les 5 secondes pour effacer définitivement tout l'historique.");
      confirmation = setTimeout(() => { confirmation = null; b.textContent = "Tout effacer"; msg(""); }, 5000);
      return;
    }
    clearTimeout(confirmation); confirmation = null; b.textContent = "Tout effacer";
    await envoyer({ t: "effacer" });
    msg("Historique effacé.");
    afficher();
  });
  $("#exporter").addEventListener("click", async () => {
    const r = await envoyer({ t: "exporter" });
    if (!r || !r.donnees) { msg("Export impossible."); return; }
    const url = URL.createObjectURL(new Blob([JSON.stringify(r.donnees, null, 1)], { type: "application/json" }));
    const a = el("a", { href: url, download: `dpe-finder-historique-${new Date().toISOString().slice(0, 10)}.json` });
    document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
    msg(`${r.donnees.annonces.length} annonce(s) exportée(s).`);
  });
  $("#importer").addEventListener("click", () => {
    // Firefox ferme le menu à l'ouverture du sélecteur de fichier : l'import se fait dans un onglet.
    if (firefox && !enOnglet) { api.tabs.create({ url: api.runtime.getURL("popup/popup.html?onglet=1") }); window.close(); return; }
    $("#fichier").click();
  });
  $("#fichier").addEventListener("change", async ev => {
    const f = ev.target.files && ev.target.files[0];
    ev.target.value = "";
    if (!f) return;
    if (f.size > 20 * 1024 * 1024) { msg("Fichier trop volumineux."); return; }
    let donnees;
    try { donnees = JSON.parse(await f.text()); } catch { msg("Fichier illisible : JSON invalide."); return; }
    const r = await envoyer({ t: "importer", donnees });
    if (!r || r.erreur) { msg(r && r.erreur ? r.erreur : "Import impossible."); return; }
    msg(`Import : ${r.ajoutees} ajoutée(s), ${r.fusionnees} fusionnée(s)${r.rejetees ? `, ${r.rejetees} ignorée(s) (invalides)` : ""}.`);
    afficher();
  });
  afficher();
})();
