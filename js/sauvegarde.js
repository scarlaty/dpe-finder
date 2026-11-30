// Sauvegarde des données locales (export et import JSON) : favoris, recherches enregistrées, prospections enregistrées,
// profil d'impression (logo, coordonnées) et préférence de mode de saisie. Tout le reste est dérivé ou en cache :
// le cache réseau (IndexedDB « dpef-cache », js/cache.js) n'est jamais exporté.
// Inventaire des clés localStorage (vérifié dans js/) : dpef:v1:favoris, dpef:v1:recherches (favoris.js), dpef:v1:prospections
// (prospection.js), dpef:v1:profil (export.js), dpe-finder-mode (search.js).
// Partie « pure » testable sous Node (tests/sauvegarde.test.js) ; l'interface est un bloc de la vue Favoris (#favView).
// Noms préfixés sav / SAV_ : les scripts classiques partagent la même portée globale.

const SAV_FORMAT = "dpe-finder-sauvegarde";
const SAV_VERSION = 1;
const SAV_MAX_OCTETS = 2 * 1024 * 1024;  // fichier importé : 2 Mo au plus (logo ≤ 200 Ko, listes plafonnées)
const SAV_MAX_LIGNES = 1000;             // au-delà, une liste est jugée anormale et le fichier refusé
const SAV_MODE_KEY = "dpe-finder-mode";
const SAV_LOGO_MAX_OCTETS = 200 * 1024; // = EXP_LOGO_MAX_BYTES (export.js) : expCleanProfil ne vérifie pas la taille
const savDataUrlBytes = u => Math.floor((String(u).length - String(u).indexOf(",") - 1) * 3 / 4);
const SAV_FLASH_KEY = "dpef:v1:import-msg"; // sessionStorage : message affiché après le rechargement qui suit un import

// Dépendances (fonctions de nettoyage des modules propriétaires des données) : globales dans le navigateur, require sous Node.
function savDeps() {
  if (typeof module !== "undefined" && typeof require === "function") {
    return Object.assign({}, require("./favoris.js"), require("./prospection.js"), require("./export.js"));
  }
  return { FAV_KEY, FAV_SEARCH_KEY, FAV_MAX, FAV_SEARCH_MAX, favClean, favCleanSearch, PRO_KEY, PRO_SAVED_MAX, proCleanSaved,
    EXP_PROFIL_KEY, expCleanProfil };
}
// Sections exportées. liste : tableau d'enregistrements nettoyés, plafonné ; ids(x) : clés d'identité pour la fusion.
function savSections() {
  const D = savDeps();
  return [
    { id: "favoris", label: "favori", labels: "favoris", key: D.FAV_KEY, liste: true, clean: D.favClean, max: D.FAV_MAX, ids: f => ["n:" + f.numero] },
    { id: "recherches", label: "recherche enregistrée", labels: "recherches enregistrées", key: D.FAV_SEARCH_KEY, liste: true,
      clean: D.favCleanSearch, max: D.FAV_SEARCH_MAX, ids: s => ["i:" + s.id, "h:" + s.hash] },
    { id: "prospections", label: "prospection enregistrée", labels: "prospections enregistrées", key: D.PRO_KEY, liste: true,
      clean: D.proCleanSaved, max: D.PRO_SAVED_MAX, ids: s => ["i:" + s.id, "h:" + s.hash] },
    { id: "profil", label: "profil d'impression", key: D.EXP_PROFIL_KEY, clean: D.expCleanProfil },
    { id: "mode", label: "mode de saisie", key: SAV_MODE_KEY, texte: true, clean: v => v === "expert" || v === "simple" ? v : null },
  ];
}
const savProfilVide = p => !p || !(p.logo || p.nom || p.tel || p.email);
const savIsObj = v => !!v && typeof v === "object" && !Array.isArray(v);

// Lecture d'une section dans un Storage : valeur nettoyée, ou null (absente, illisible, vide).
function savRead(storage, sec) {
  let raw = null;
  try { raw = storage ? storage.getItem(sec.key) : null; } catch { raw = null; }
  if (raw == null) return null;
  if (sec.texte) return sec.clean(raw);
  let v;
  try { v = JSON.parse(raw); } catch { return null; }
  if (sec.liste) return Array.isArray(v) ? v.map(sec.clean).filter(Boolean).slice(0, sec.max) : null;
  const p = sec.clean(v);
  return savProfilVide(p) ? null : p;
}
// Données locales actuelles : { favoris, recherches, prospections, profil, mode } (sections absentes omises).
function savCollect(storage) {
  const out = {};
  for (const sec of savSections()) {
    const v = savRead(storage, sec);
    if (v != null && !(sec.liste && !v.length)) out[sec.id] = v;
  }
  return out;
}
// Fichier d'export (objet à sérialiser).
function savExport(storage, now = new Date()) {
  return { format: SAV_FORMAT, version: SAV_VERSION, application: "DPE Finder", exporte: now.toISOString(), donnees: savCollect(storage) };
}
const savFileName = (now = new Date()) =>
  `dpe-finder-donnees-${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}.json`;

// Lecture stricte d'un fichier importé (texte JSON). Structure invalide → { ok: false, erreur } ; enregistrements invalides
// d'une liste → écartés et comptés. Sinon { ok: true, donnees, stats: { <section>: { lus, retenus } }, exporte, ignores }.
function savParse(text) {
  if (typeof text !== "string" || !text.trim()) return { ok: false, erreur: "Fichier vide." };
  if (text.length > SAV_MAX_OCTETS) return { ok: false, erreur: "Fichier trop volumineux (2 Mo au plus)." };
  let j;
  try { j = JSON.parse(text); } catch { return { ok: false, erreur: "Ce fichier n'est pas un JSON valide." }; }
  if (!savIsObj(j) || j.format !== SAV_FORMAT) return { ok: false, erreur: "Ce fichier n'est pas une sauvegarde DPE Finder." };
  if (!Number.isInteger(j.version) || j.version < 1) return { ok: false, erreur: "Version de sauvegarde invalide." };
  if (j.version > SAV_VERSION) return { ok: false, erreur: `Sauvegarde d'une version plus récente de l'application (${j.version}) : mettez la page à jour.` };
  if (!savIsObj(j.donnees)) return { ok: false, erreur: "Sauvegarde sans données lisibles." };
  const donnees = {}, stats = {};
  let ignores = 0;
  for (const sec of savSections()) {
    const v = j.donnees[sec.id];
    if (v === undefined || v === null) continue;
    if (sec.liste) {
      if (!Array.isArray(v)) return { ok: false, erreur: `Section « ${sec.labels} » invalide (liste attendue).` };
      if (v.length > SAV_MAX_LIGNES) return { ok: false, erreur: `Section « ${sec.labels} » anormalement longue (${v.length} éléments).` };
      const seen = new Set(), keep = [];
      for (const x of v) {
        const c = sec.clean(x);
        if (!c || sec.ids(c).some(k => seen.has(k))) continue; // invalide ou doublon dans le fichier
        sec.ids(c).forEach(k => seen.add(k));
        keep.push(c);
      }
      const ret = keep.slice(0, sec.max);
      ignores += v.length - ret.length;
      if (!ret.length) continue; // liste vide après nettoyage : ignorée (un « remplacer » ne doit pas tout effacer sur un fichier abîmé)
      donnees[sec.id] = ret;
      stats[sec.id] = { lus: v.length, retenus: ret.length };
    } else if (sec.texte) {
      if (typeof v !== "string") return { ok: false, erreur: `Section « ${sec.label} » invalide (texte attendu).` };
      const c = sec.clean(v);
      if (c == null) { ignores++; continue; }
      donnees[sec.id] = c; stats[sec.id] = { lus: 1, retenus: 1 };
    } else {
      if (!savIsObj(v)) return { ok: false, erreur: `Section « ${sec.label} » invalide (objet attendu).` };
      const c = sec.clean(v);
      // Logo refusé : pas une image data: en base64, ou plus lourd que la limite de l'interface (200 Ko, export.js).
      if (c.logo && savDataUrlBytes(c.logo) > SAV_LOGO_MAX_OCTETS) c.logo = "";
      if (typeof v.logo === "string" && v.logo && !c.logo) ignores++;
      if (savProfilVide(c)) continue;
      donnees[sec.id] = c; stats[sec.id] = { lus: 1, retenus: 1 };
    }
  }
  if (!Object.keys(donnees).length) return { ok: false, erreur: "Aucune donnée exploitable dans ce fichier." };
  const exporte = typeof j.exporte === "string" && /^\d{4}-\d{2}-\d{2}/.test(j.exporte) ? j.exporte.slice(0, 10) : "";
  return { ok: true, donnees, stats, exporte, ignores };
}

// Combine les données actuelles et importées. mode "remplacer" : chaque section PRÉSENTE dans le fichier remplace la section
// actuelle (les autres sont gardées) ; "fusionner" : les éléments actuels sont conservés (prioritaires en cas de doublon :
// même numéro de DPE, même identifiant ou même recherche), les nouveaux sont ajoutés jusqu'au plafond ; profil : champs vides
// complétés ; mode : celui du navigateur s'il existe.
// → { donnees (sections à écrire), stats: { <section>: { avant, apres, ajoutes, ecartes } } }
function savMerge(courant, importe, mode) {
  const out = {}, stats = {};
  courant = courant || {};
  for (const sec of savSections()) {
    if (!(sec.id in (importe || {}))) continue;
    const cur = courant[sec.id], imp = importe[sec.id];
    if (sec.liste) {
      const avant = Array.isArray(cur) ? cur : [];
      let res;
      if (mode === "remplacer") res = imp.slice(0, sec.max);
      else {
        const seen = new Set(avant.flatMap(sec.ids));
        res = avant.slice();
        for (const x of imp) if (!sec.ids(x).some(k => seen.has(k))) { res.push(x); sec.ids(x).forEach(k => seen.add(k)); }
        res = res.slice(0, Math.max(sec.max, avant.length));
      }
      out[sec.id] = res;
      const keys = new Set(avant.flatMap(sec.ids));
      const ajoutes = res.filter(x => !sec.ids(x).some(k => keys.has(k))).length;
      stats[sec.id] = { avant: avant.length, apres: res.length, ajoutes, ecartes: mode === "remplacer" ? Math.max(0, imp.length - res.length) : imp.length - ajoutes };
    } else if (sec.texte) {
      out[sec.id] = mode === "remplacer" || cur == null ? imp : cur;
      stats[sec.id] = { modifie: out[sec.id] !== cur };
    } else {
      const c = cur || {};
      const r = mode === "remplacer" ? imp : sec.clean({ logo: c.logo || imp.logo, nom: c.nom || imp.nom, tel: c.tel || imp.tel, email: c.email || imp.email });
      out[sec.id] = r;
      stats[sec.id] = { modifie: JSON.stringify(sec.clean(c)) !== JSON.stringify(r) };
    }
  }
  return { donnees: out, stats };
}
// Écrit les sections données dans le Storage, en tout ou rien : au premier échec (quota dépassé, stockage refusé…), les
// clés déjà écrites reprennent leur valeur d'avant. → { ok, echecs: [ids] }.
function savWrite(storage, donnees) {
  const avant = [];
  for (const sec of savSections()) {
    if (!(sec.id in donnees)) continue;
    let old = null;
    try { old = storage.getItem(sec.key); } catch { old = null; }
    try { storage.setItem(sec.key, sec.texte ? donnees[sec.id] : JSON.stringify(donnees[sec.id])); avant.push([sec.key, old]); }
    catch {
      for (const [k, v] of avant.reverse()) { try { if (v == null) storage.removeItem(k); else storage.setItem(k, v); } catch { /* best effort */ } }
      return { ok: false, echecs: [sec.id] };
    }
  }
  return { ok: true, echecs: [] };
}
const savPlur = (n, un, plusieurs) => `${n} ${n > 1 ? plusieurs : un}`;
// Résumé lisible du contenu d'une sauvegarde : « 12 favoris, 2 recherches enregistrées, profil d'impression ».
function savResume(donnees) {
  const parts = [];
  for (const sec of savSections()) {
    const v = donnees && donnees[sec.id];
    if (v == null) continue;
    if (sec.liste) { if (v.length) parts.push(savPlur(v.length, sec.label, sec.labels)); }
    else parts.push(sec.label);
  }
  return parts.join(", ") || "aucune donnée";
}
// Résumé d'une fusion ou d'un remplacement (après écriture).
function savResumeImport(stats, mode) {
  const parts = [];
  for (const sec of savSections()) {
    const s = stats[sec.id];
    if (!s) continue;
    if (sec.liste) parts.push(mode === "remplacer" ? `${sec.labels} : ${s.apres}` : `${sec.labels} : ${s.ajoutes} ajouté${s.ajoutes > 1 ? "s" : ""}${s.ecartes ? ` (${s.ecartes} déjà présent${s.ecartes > 1 ? "s" : ""} ou au-delà de la limite)` : ""}`);
    else parts.push(`${sec.label} : ${s.modifie ? "mis à jour" : "inchangé"}`);
  }
  return parts.join(" ; ");
}

if (typeof module !== "undefined") module.exports = { SAV_FORMAT, SAV_VERSION, SAV_MAX_OCTETS, SAV_MAX_LIGNES, SAV_MODE_KEY, savSections, savCollect,
  savExport, savFileName, savParse, savMerge, savWrite, savResume, savResumeImport };

// ---------------------------------------------------------------------------
// Interface (navigateur uniquement) : bloc « Sauvegarde de vos données » de la vue Favoris.
// Pas de alert/confirm natif : la confirmation d'import est un panneau de la page (fusion ou remplacement, Importer / Annuler).
// ---------------------------------------------------------------------------
const SavUI = { pending: null, mode: "fusionner", msg: "", flashRead: false, goto: false, token: 0 }; // goto : lien du pied de page suivi
// Amène le bloc à l'écran et y place le focus (lien « exporter ou importer mes données » du pied de page).
function savFocusBloc() {
  const h = document.getElementById("savH");
  if (!h) return;
  h.tabIndex = -1; h.scrollIntoView({ block: "start" }); h.focus({ preventScroll: true });
}

function savStorage() { try { const s = typeof localStorage !== "undefined" ? localStorage : null; if (s) s.getItem(SAV_MODE_KEY); return s; } catch { return null; } }
const savEsc = s => String(s ?? "").replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const savFrDate = iso => /^\d{4}-\d{2}-\d{2}$/.test(iso || "") ? iso.split("-").reverse().join("/") : "";

// HTML du bloc (appelé par renderFavoris, js/favoris.js) : reconstruit à chaque rendu à partir de SavUI.
function savSectionHtml() {
  if (!SavUI.flashRead) { // message laissé par l'import avant le rechargement de la page
    SavUI.flashRead = true;
    try { const f = sessionStorage.getItem(SAV_FLASH_KEY); if (f) { SavUI.msg = f.slice(0, 600); sessionStorage.removeItem(SAV_FLASH_KEY); } } catch { /* indisponible */ }
  }
  return `<section aria-labelledby="savH" class="savbloc" id="savBloc"><h3 id="savH">Sauvegarde de vos données</h3>
    ${savInnerHtml()}
    <p id="savMsg" class="hint" role="status">${savEsc(SavUI.msg)}</p>
  </section>`;
}
// Partie du bloc reconstruite par savRepaint (le nœud de statut #savMsg, lui, reste en place pour les lecteurs d'écran).
function savInnerHtml() {
  const st = savStorage(), p = SavUI.pending;
  const resume = st ? savResume(savCollect(st)) : "";
  let confirm = "";
  if (p) {
    const radio = (v, txt) => `<label class="chk"><input type="radio" name="savMode" value="${v}"${SavUI.mode === v ? " checked" : ""}> ${txt}</label>`;
    confirm = `<div class="savconfirm" role="group" aria-labelledby="savCfH">
      <p id="savCfH"><b>Fichier « ${savEsc(p.nom)} »</b>${p.r.exporte ? ` exporté le ${savEsc(savFrDate(p.r.exporte))}` : ""} : ${savEsc(savResume(p.r.donnees))}.
        ${p.r.ignores ? `<br><span class="hint">${savPlur(p.r.ignores, "élément invalide ou en double ignoré", "éléments invalides ou en double ignorés")}.</span>` : ""}</p>
      <fieldset class="savmode"><legend>Que faire des données actuelles de ce navigateur ?</legend>
        ${radio("fusionner", "Fusionner : garder les données actuelles et ajouter celles du fichier (en cas de doublon, l'élément actuel est gardé).")}
        ${radio("remplacer", "Remplacer : les sections présentes dans le fichier remplacent les données actuelles (les autres sont conservées).")}
      </fieldset>
      <div class="inline"><button type="button" data-sav-apply>Importer</button> <button type="button" class="sec" data-sav-cancel>Annuler</button></div>
    </div>`;
  }
  return `<div id="savInner">
    <p class="hint">Favoris, recherches et prospections enregistrées, profil d'impression (logo, coordonnées) et mode de saisie restent dans ce navigateur.
      Exportez-les dans un fichier JSON pour les conserver ou les transférer sur un autre appareil ; le cache des réponses des API n'est pas inclus.</p>
    ${st ? `<p class="hint">Dans ce navigateur : ${savEsc(resume)}.</p>` : `<p class="note orange">Stockage local indisponible (navigation privée ou stockage bloqué) : export et import impossibles.</p>`}
    <div class="inline savtools"><button type="button" class="sec" data-sav-export${st ? "" : " disabled"}>Exporter mes données (JSON)</button>
      <label class="btnlink savfile${st ? "" : " off"}">Importer un fichier…<input type="file" accept="application/json,.json" data-sav-file class="sr"${st ? "" : " disabled"}></label></div>
    ${confirm}</div>`;
}
// Remplace le bloc sur place (sans reconstruire toute la vue Favoris : la saisie en cours ailleurs est préservée).
function savRepaint(focusSel) {
  const el = document.getElementById("savInner");
  if (!el) return;
  el.outerHTML = savInnerHtml();
  savSay(SavUI.msg);
  if (focusSel) document.querySelector(focusSel)?.focus();
}
function savSay(t) { SavUI.msg = t; const m = document.getElementById("savMsg"); if (m) m.textContent = t; }

function savDoExport() {
  const st = savStorage();
  if (!st) return savSay("Stockage local indisponible : rien à exporter.");
  const now = new Date(), data = savExport(st, now);
  const blob = new Blob([JSON.stringify(data, null, 1)], { type: "application/json" });
  const url = URL.createObjectURL(blob), a = document.createElement("a");
  a.href = url; a.download = savFileName(now); a.hidden = true;
  document.body.appendChild(a); a.click();
  setTimeout(() => { a.remove(); URL.revokeObjectURL(url); }, 1000);
  savSay(`Export prêt : ${savResume(data.donnees)} (fichier ${savFileName(now)}).`);
}
async function savOnFile(input) {
  const file = input.files && input.files[0];
  input.value = ""; // le même fichier pourra être choisi de nouveau
  if (!file) return;
  const tk = ++SavUI.token; // deux fichiers choisis coup sur coup : seul le dernier compte
  SavUI.pending = null;
  if (file.size > SAV_MAX_OCTETS) { SavUI.msg = "Fichier trop volumineux (2 Mo au plus) : import annulé."; savRepaint(); return; }
  let text;
  try { text = await file.text(); } catch { if (tk === SavUI.token) { SavUI.msg = "Lecture du fichier impossible."; savRepaint(); } return; }
  if (tk !== SavUI.token) return;
  const r = savParse(text);
  if (!r.ok) { SavUI.msg = "Import impossible : " + r.erreur; savRepaint(".savfile input"); return; }
  SavUI.pending = { nom: file.name.slice(0, 80), r };
  SavUI.mode = "fusionner";
  SavUI.msg = "Vérifiez le contenu du fichier puis choisissez « Importer » ou « Annuler ».";
  savRepaint('input[name="savMode"]:checked');
}
function savDoImport() {
  const p = SavUI.pending, st = savStorage();
  if (!p || !st) return;
  const mode = SavUI.mode === "remplacer" ? "remplacer" : "fusionner";
  const m = savMerge(savCollect(st), p.r.donnees, mode);
  const w = savWrite(st, m.donnees);
  SavUI.pending = null;
  const txt = (w.ok ? `Import terminé (${mode === "remplacer" ? "remplacement" : "fusion"}) — ` : "Import partiel : stockage plein ou refusé pour " + w.echecs.join(", ") + ". ")
    + savResumeImport(m.stats, mode) + ".";
  // Les modules gardent leurs données en mémoire (favoris, prospections, profil d'impression) : on recharge la page pour que
  // tous relisent le stockage ; le message est transmis par sessionStorage et affiché ici après le rechargement.
  let flash = false;
  try { sessionStorage.setItem(SAV_FLASH_KEY, txt); flash = true; } catch { /* indisponible */ }
  if (flash) { location.reload(); return; }
  SavUI.msg = txt + " Rechargez la page pour voir les données importées partout.";
  savRepaint();
}

if (typeof document !== "undefined") {
  document.addEventListener("click", e => {
    const a = e.target.closest && e.target.closest("a[data-sav-goto]");
    if (!a) return;
    if (location.hash === "#/favoris") { e.preventDefault(); savFocusBloc(); } // déjà sur la vue : pas de hashchange
    else SavUI.goto = true; // routeFavoris (js/router.js) amène le bloc à l'écran après le rendu
  });
  const root = document.getElementById("favView");
  if (root) {
    root.addEventListener("click", e => {
      const b = e.target.closest("button");
      if (!b) return;
      if (b.hasAttribute("data-sav-export")) savDoExport();
      else if (b.hasAttribute("data-sav-apply")) savDoImport();
      else if (b.hasAttribute("data-sav-cancel")) { SavUI.pending = null; SavUI.msg = "Import annulé : aucune donnée modifiée."; savRepaint(".savfile input"); }
    });
    root.addEventListener("change", e => {
      const t = e.target;
      if (t.matches && t.matches("input[data-sav-file]")) savOnFile(t);
      else if (t.name === "savMode") SavUI.mode = t.value === "remplacer" ? "remplacer" : "fusionner";
    });
  }
}
