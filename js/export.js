// Exports et impression : CSV (Excel FR) et personnalisation de l'impression (logo, coordonnées).
// Partie « pure » testable sous Node (tests/export.test.js) ; la partie DOM n'est activée que dans un navigateur.
// Noms préfixés Exp / exp : les scripts classiques partagent la même portée globale.

// --- CSV ------------------------------------------------------------------
// Excel FR : séparateur « ; », virgule décimale, UTF-8 avec BOM, fins de ligne CRLF.
const EXP_BOM = "﻿";
const EXP_SEP = ";";

// Notation décimale (jamais « 1e-7 » ni « 1e+21 », que le tableur lirait comme du texte ou une date).
function expDecimal(n) {
  let s = String(n);
  if (!/e/i.test(s)) return s;
  if (Math.abs(n) >= 1) return BigInt(n).toString(); // grands entiers : 1e+21 → 1000000000000000000000
  s = n.toFixed(20).replace(/0+$/, "").replace(/\.$/, ""); // 1e-7 → 0.0000001
  return s === "" || s === "-0" ? "0" : s;
}

// Cellule → texte CSV. Les nombres gardent leur signe et prennent la virgule décimale ; les textes qui pourraient être
// interprétés comme une formule (= + - @ tab CR LF en tête) sont préfixés d'une apostrophe.
function expCsvCell(v) {
  if (v == null) return "";
  let s;
  if (typeof v === "number") s = Number.isFinite(v) ? expDecimal(v).replace(".", ",") : "";
  else if (v instanceof Date) s = Number.isNaN(v.getTime()) ? "" : v.toLocaleDateString("fr-FR");
  else {
    s = String(v);
    if (/^[=+\-@\t\r\n]/.test(s)) s = "'" + s;
  }
  return /[";\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
}

// columns : [{ h, get: row => valeur }] ; rows : tableau d'objets. Retourne le texte CSV (sans BOM).
function expBuildCsv(columns, rows) {
  const lines = [columns.map(c => expCsvCell(c.h)).join(EXP_SEP)];
  for (const row of rows) lines.push(columns.map(c => expCsvCell(c.get(row))).join(EXP_SEP));
  return lines.join("\r\n") + "\r\n";
}

// Télécharge un CSV (BOM + texte). Fonctionne en file:// (Blob + lien temporaire).
function downloadCsv(filename, columns, rows) {
  const blob = new Blob([EXP_BOM + expBuildCsv(columns, rows)], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url; a.download = filename; a.hidden = true;
  document.body.appendChild(a);
  a.click();
  setTimeout(() => { a.remove(); URL.revokeObjectURL(url); }, 1000);
}

const expDay = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

// --- Profil d'impression (logo + coordonnées), mémorisé dans le navigateur ---
const EXP_PROFIL_KEY = "dpef:v1:profil";
const EXP_LOGO_MAX_BYTES = 200 * 1024;
const EXP_LOGO_MAX_PX = 320;

const expStorage = () => { try { return typeof localStorage !== "undefined" ? localStorage : null; } catch { return null; } };

function expCleanProfil(p) {
  p = p && typeof p === "object" ? p : {};
  const t = (v, n) => typeof v === "string" ? v.trim().slice(0, n) : "";
  const logo = typeof p.logo === "string" && /^data:image\/(png|jpeg|gif|webp|svg\+xml);base64,[A-Za-z0-9+/=]+$/.test(p.logo) ? p.logo : "";
  return { logo, nom: t(p.nom, 80), tel: t(p.tel, 30), email: t(p.email, 80) };
}
function expLoadProfil(storage) {
  try { return expCleanProfil(JSON.parse(storage.getItem(EXP_PROFIL_KEY))); } catch { return expCleanProfil(null); }
}
// true si enregistré (false : stockage absent, plein ou refusé).
function expSaveProfil(storage, p) {
  try { storage.setItem(EXP_PROFIL_KEY, JSON.stringify(expCleanProfil(p))); return true; } catch { return false; }
}

// Dimensions après réduction pour tenir dans un carré max × max (jamais d'agrandissement).
function expFitSize(w, h, max) {
  if (!(w > 0) || !(h > 0)) return { w: 0, h: 0 };
  const k = Math.min(1, max / Math.max(w, h));
  return { w: Math.max(1, Math.round(w * k)), h: Math.max(1, Math.round(h * k)) };
}
// Octets approximatifs d'une data URL base64.
const expDataUrlBytes = u => Math.floor((String(u).length - String(u).indexOf(",") - 1) * 3 / 4);

const expEsc = s => String(s ?? "").replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
// En-tête d'impression (HTML) : logo, coordonnées, date, sources et mention « pas une expertise ».
function expPrintHeaderHtml(profil, dateStr) {
  const p = expCleanProfil(profil);
  const coord = [p.nom && `<b>${expEsc(p.nom)}</b>`, p.tel && expEsc(p.tel), p.email && expEsc(p.email)].filter(Boolean).join(" · ");
  return `<div class="ph-top">${p.logo ? `<img class="ph-logo" src="${expEsc(p.logo)}" alt="Logo">` : ""}
    <div class="ph-id">${coord || ""}<div class="ph-date">Fiche éditée le ${expEsc(dateStr)}</div></div></div>
    <p class="ph-src">Sources : base ADEME « DPE Logements existants », base adresse nationale, DVF (Etalab), Géorisques, Panoramax.
    Document d'information établi automatiquement : <b>ce n'est pas une expertise</b> (ni un avis de valeur, ni un diagnostic).</p>`;
}

// Lit une image choisie, la réduit (carré 320 px max) et la renvoie en data URL ≤ 200 Ko ; rejette sinon.
function expReadLogo(file) {
  return new Promise((resolve, reject) => {
    if (!file || !/^image\//.test(file.type)) return reject(new Error("Choisissez un fichier image (PNG, JPEG, SVG…)."));
    if (file.size > 5 * 1024 * 1024) return reject(new Error("Image trop volumineuse (5 Mo maximum avant réduction)."));
    const fr = new FileReader();
    fr.onerror = () => reject(new Error("Lecture du fichier impossible."));
    fr.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error("Image illisible."));
      img.onload = () => {
        const w0 = img.naturalWidth || img.width || EXP_LOGO_MAX_PX, h0 = img.naturalHeight || img.height || EXP_LOGO_MAX_PX;
        for (const [max, type, q] of [[EXP_LOGO_MAX_PX, "image/png"], [EXP_LOGO_MAX_PX, "image/jpeg", 0.85],
          [200, "image/jpeg", 0.8], [120, "image/jpeg", 0.75]]) {
          const { w, h } = expFitSize(w0, h0, max);
          const c = document.createElement("canvas"); c.width = w; c.height = h;
          const g = c.getContext("2d");
          if (type === "image/jpeg") { g.fillStyle = "#fff"; g.fillRect(0, 0, w, h); } // pas de transparence en JPEG
          g.drawImage(img, 0, 0, w, h);
          let url = "";
          try { url = c.toDataURL(type, q); } catch { return reject(new Error("Image non exploitable.")); }
          if (expDataUrlBytes(url) <= EXP_LOGO_MAX_BYTES) return resolve(url);
        }
        reject(new Error("Logo trop lourd même après réduction (limite 200 Ko)."));
      };
      img.src = fr.result;
    };
    fr.readAsDataURL(file);
  });
}

// --- Impression de la fiche (navigateur uniquement) ------------------------
let expTitleBefore = null;
let expOpened = []; // <details> ouverts par la préparation d'impression
function expPreparePrint() {
  const view = document.body.dataset.view; // favoris / comparateur actifs : on imprime ces vues, pas la fiche chargée en mémoire
  const f = typeof fiche !== "undefined" && view === "dpe" ? fiche : null; // fiche : état de detail.js ; autres vues (Estimer…) : leur propre impression
  const aerial = !!document.querySelector("#pfAerial")?.checked;
  document.body.classList.toggle("print-fiche", !!f);
  document.querySelectorAll("#detail .dpanel").forEach(p => { p.removeAttribute("data-print"); p.removeAttribute("data-title"); });
  if (f) {
    for (const t of FICHE_TABS) {
      const p = document.getElementById("dp-" + t.id);
      if (!p) continue;
      // Tous les panneaux déjà chargés (pas seulement l'onglet actif) ; photos : seulement la carte aérienne, si demandée.
      const on = t.id === "photos" ? aerial && f.satReady : (f.loaded.has(t.id) || f.tab === t.id) && tabAvailable(f, t.id);
      if (on) {
        p.setAttribute("data-print", "1"); p.setAttribute("data-title", t.label);
        // <details> fermés : leur contenu ne s'imprime pas ; on les ouvre le temps de l'impression (état restauré après).
        for (const d of p.querySelectorAll("details:not([open])")) { d.open = true; expOpened.push(d); }
      }
    }
    document.body.classList.toggle("print-aerial", aerial);
    if (aerial && f.satReady && typeof satmap !== "undefined" && satmap) satmap.invalidateSize();
  }
  const head = document.getElementById("printHead");
  if (head) head.innerHTML = expPrintHeaderHtml(expLoadProfil(expStorage() || { getItem: () => null }), new Date().toLocaleDateString("fr-FR"));
  if (expTitleBefore == null) expTitleBefore = document.title; // beforeprint peut se déclencher deux fois : garder le titre d'origine
  if (f) document.title = "DPE - " + (f.r.adresse_ban || f.numero); // nom proposé pour le PDF
}
function expAfterPrint() {
  document.body.classList.remove("print-fiche", "print-aerial");
  document.querySelectorAll("#detail .dpanel").forEach(p => { p.removeAttribute("data-print"); p.removeAttribute("data-title"); });
  for (const d of expOpened) d.open = false;
  expOpened = [];
  if (expTitleBefore != null) document.title = expTitleBefore;
  expTitleBefore = null;
}

// Panneau « Personnaliser l'impression »
function expInitProfilUI() {
  const $q = s => document.querySelector(s);
  const box = $q("#printCfg");
  if (!box) return;
  const storage = expStorage();
  const prof = storage ? expLoadProfil(storage) : expCleanProfil(null);
  const msg = $q("#pfMsg");
  const say = t => { msg.textContent = t; };
  const paint = () => {
    $q("#pfNom").value = prof.nom; $q("#pfTel").value = prof.tel; $q("#pfEmail").value = prof.email;
    const img = $q("#pfLogoImg");
    img.hidden = !prof.logo; if (prof.logo) img.src = prof.logo; else img.removeAttribute("src");
    $q("#pfLogoDel").hidden = !prof.logo;
  };
  const persist = () => {
    if (!storage) return say("Stockage local indisponible : ces réglages ne sont pas conservés dans ce navigateur (valables jusqu'à la fermeture de la page).");
    say(expSaveProfil(storage, prof) ? "Enregistré dans ce navigateur." : "Enregistrement impossible (stockage plein ou refusé) : réglages valables jusqu'à la fermeture de la page.");
  };
  paint();
  if (!storage) say("Stockage local indisponible : ces réglages ne sont pas conservés dans ce navigateur.");
  for (const [id, k] of [["#pfNom", "nom"], ["#pfTel", "tel"], ["#pfEmail", "email"]])
    $q(id).addEventListener("change", e => { prof[k] = e.target.value.trim(); persist(); });
  $q("#pfLogo").addEventListener("change", async e => {
    const file = e.target.files && e.target.files[0]; if (!file) return;
    try { prof.logo = await expReadLogo(file); paint(); persist(); }
    catch (err) { say(err.message); }
    e.target.value = "";
  });
  $q("#pfLogoDel").addEventListener("click", () => { prof.logo = ""; paint(); persist(); });
}

if (typeof document !== "undefined") {
  window.addEventListener("beforeprint", expPreparePrint);
  window.addEventListener("afterprint", expAfterPrint);
  expInitProfilUI();
}

if (typeof module !== "undefined") module.exports = { expCsvCell, expBuildCsv, downloadCsv, expDay, expCleanProfil, expLoadProfil, expSaveProfil,
  expFitSize, expDataUrlBytes, expDecimal, expPrintHeaderHtml, EXP_BOM, EXP_PROFIL_KEY };
