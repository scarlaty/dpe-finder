// ---------------------------------------------------------------------------
// Onglet « Estimer » : estimation d'un bien sans DPE à partir des ventes DVF voisines, pondérées puis actualisées.
// Partie « pure » (hash, poids, quantiles, estimation, en-tête d'impression) testable sous Node (tests/estimer.test.js) ;
// la partie DOM n'est activée que dans un navigateur. Noms préfixés est / Est / EST : portée globale partagée.
// Dépend de : core.js ($, L, baseLayers, fmtDate), indices.js (pickIndex, IDX), export.js (downloadCsv, expLoadProfil…),
// detail.js (distBearing), market.js (sectionsAround, loadSection, toSales, prepSales, loadIndex, fmtQ, eur, eurK, retryButton, MAX_SECTIONS).
// ---------------------------------------------------------------------------

const EST_RAYONS = [150, 300, 500, 1000];
const EST_MAX_COMPARABLES = 40; // lignes du tableau (les 40 meilleurs poids)
const EST_HORS_DVF = ["57", "67", "68", "976"]; // Alsace-Moselle (droit local) et Mayotte : absents de DVF
const EST_GEO = "https://geo.api.gouv.fr/communes";
const EST_GEOCODE = "https://data.geopf.fr/geocodage/search";

// ---- Paramètres du hash : #/estimer?adresse=&lat=&lon=&insee=&type=A|M&surf=&pieces=&R=300&excl=id1,id2 ----
function estParseQuery(query) {
  const q = new URLSearchParams(String(query || "").replace(/^[#?]/, ""));
  const nb = k => { const s = (q.get(k) ?? "").trim().replace(",", "."); return s === "" || !Number.isFinite(Number(s)) ? null : Number(s); };
  let lat = nb("lat"), lon = nb("lon");
  if (lat == null || lon == null || Math.abs(lat) > 90 || Math.abs(lon) > 180) { lat = null; lon = null; }
  const surf = nb("surf"), pieces = nb("pieces"), R = nb("R");
  const insee = /^[0-9AB]{5}$/i.test((q.get("insee") || "").trim()) ? q.get("insee").trim().toUpperCase() : "";
  return {
    adresse: (q.get("adresse") || "").trim().slice(0, 200),
    lat, lon, insee,
    type: q.get("type") === "M" ? "M" : "A",
    surf: surf != null && surf >= 9 && surf <= 5000 ? surf : null,
    pieces: pieces != null && Number.isInteger(pieces) && pieces >= 1 && pieces <= 20 ? pieces : null,
    R: EST_RAYONS.includes(R) ? R : 300,
    excl: [...new Set((q.get("excl") || "").split(",").map(s => s.trim()).filter(Boolean))].slice(0, 500),
  };
}
// Paramètres → hash « #/estimer?… » (champs vides omis).
function estBuildHash(p) {
  const q = new URLSearchParams();
  if (p.adresse) q.set("adresse", p.adresse);
  if (p.lat != null && p.lon != null) { q.set("lat", Number(p.lat).toFixed(6)); q.set("lon", Number(p.lon).toFixed(6)); }
  if (p.insee) q.set("insee", p.insee);
  q.set("type", p.type === "M" ? "M" : "A");
  if (p.surf) q.set("surf", String(p.surf));
  if (p.pieces) q.set("pieces", String(p.pieces));
  q.set("R", String(p.R || 300));
  if (p.excl && p.excl.length) q.set("excl", p.excl.join(","));
  return "#/estimer?" + q.toString();
}
const estDepartement = insee => { const s = String(insee || ""); return s.startsWith("97") ? s.slice(0, 3) : s.slice(0, 2); };

// ---- Pondération d'un comparable ----
// poids = fD × fS × fT × fP, chaque facteur borné dans [0 ; 1] :
//  fD (distance)  = 1 / (1 + (d / (R/2))²), plancher 0,05 ; vaut 0,5 à R/2 et 0,2 à R (R = rayon choisi, 300 m par défaut) ;
//  fS (surface)   = 1 − (e / 0,5)², e = |S − S_cible| / S_cible ; vaut 0,75 à ±25 %, et 0 à ±50 % ou au-delà (vente exclue) ;
//  fT (ancienneté)= 0,5^(mois / 24), borné à [0,15 ; 1] : demi-vie de 2 ans, date inconnue ou invalide = 0,5 ;
//  fP (pièces)    = max(0,25 ; 1 − 0,25 × |écart de pièces|) ; pièces inconnues (vente ou cible) : 1 (neutre).
// vente : { dist (m), surface (m²), date ("AAAA-MM-JJ"), pieces } ; cible : { surf, pieces, R } ; aujourdHui : Date, nombre ou texte.
function estPoids(vente, cible, aujourdHui) {
  const { surf, pieces = null, R = 300 } = cible || {};
  if (!vente || !(vente.surface > 0) || !(surf > 0)) return 0;
  const e = Math.abs(vente.surface - surf) / surf;
  if (e >= 0.5) return 0;
  const fS = Math.min(1, Math.max(0, 1 - (e / 0.5) ** 2));
  const d = Math.max(0, Number(vente.dist) || 0), rr = R > 0 ? R : 300;
  const fD = Math.min(1, Math.max(0.05, 1 / (1 + (d / (rr / 2)) ** 2)));
  const t = new Date(vente.date).getTime(), now = new Date(aujourdHui ?? Date.now()).getTime();
  const mois = (now - t) / (30.44 * 864e5);
  const fT = Number.isFinite(mois) ? Math.min(1, Math.max(0.15, mois <= 0 ? 1 : 0.5 ** (mois / 24))) : 0.5;
  const pv = Number(vente.pieces), pc = Number(pieces);
  const fP = pv > 0 && pc > 0 ? Math.max(0.25, 1 - 0.25 * Math.abs(pv - pc)) : 1;
  return fS * fD * fT * fP;
}

// ---- Quantile pondéré ----
// Valeurs triées ; chaque valeur est placée au centre de sa part de poids : c_i = (Σ_{j<i} w_j + w_i / 2) / Σw ;
// le quantile q est interpolé linéairement entre les deux valeurs dont les c encadrent q (borné aux extrêmes).
// Poids nuls, négatifs ou non finis ignorés ; aucun poids utile → null ; un seul élément → cet élément.
function estQuantilePondere(valeurs, poids, q) {
  const it = [];
  for (let i = 0; i < valeurs.length; i++) {
    const v = valeurs[i], w = poids[i];
    if (Number.isFinite(v) && Number.isFinite(w) && w > 0) it.push([v, w]);
  }
  if (!it.length) return null;
  if (it.length === 1) return it[0][0];
  it.sort((a, b) => a[0] - b[0]);
  const W = it.reduce((s, x) => s + x[1], 0);
  const qq = Math.min(1, Math.max(0, q));
  let cum = 0, prevC = null, prevV = null;
  for (const [v, w] of it) {
    const c = (cum + w / 2) / W;
    if (qq <= c) return prevC == null ? v : prevV + (v - prevV) * (c === prevC ? 0 : (qq - prevC) / (c - prevC));
    prevC = c; prevV = v; cum += w;
  }
  return prevV;
}

// ---- Estimation ----
// comparables : [{ poids, m2 (prix/m² à la date), m2Now (prix/m² actualisé ou null) }], surf : surface du bien.
// Prix/m² retenu = m2Now, à défaut m2 (compté dans nSansIndice). Médiane et fourchette 25–75 % pondérées.
// Nombre effectif = (Σw)² / Σw² (= n si tous les poids sont égaux).
function estCalcul(comparables, surf) {
  const lignes = (comparables || []).filter(c => c && c.poids > 0 && Number.isFinite(c.m2Now ?? c.m2));
  const vals = lignes.map(c => c.m2Now ?? c.m2), w = lignes.map(c => c.poids);
  const n = lignes.length;
  const somme = w.reduce((s, x) => s + x, 0), carres = w.reduce((s, x) => s + x * x, 0);
  const nEff = n ? somme * somme / carres : 0;
  const nSansIndice = lignes.filter(c => !Number.isFinite(c.m2Now)).length;
  const m2Med = estQuantilePondere(vals, w, 0.5), m2Bas = estQuantilePondere(vals, w, 0.25), m2Haut = estQuantilePondere(vals, w, 0.75);
  const avertissements = [];
  if (!n) avertissements.push("Aucun comparable retenu : estimation impossible. Élargissez le rayon ou recochez des ventes.");
  else {
    if (n < 5) avertissements.push(`Seulement ${n} comparable${n > 1 ? "s" : ""} retenu${n > 1 ? "s" : ""} (moins de 5) : estimation peu fiable. Élargissez le rayon.`);
    if (nEff < 3) avertissements.push(`Nombre effectif de comparables faible (${nEff.toLocaleString("fr-FR", { maximumFractionDigits: 1 })}) : quelques ventes dominent le résultat.`);
    if (nSansIndice) avertissements.push(nSansIndice === n
      ? "Indice INSEE indisponible : prix au m² non actualisés (valeurs à la date de chaque vente)."
      : `${nSansIndice} vente${nSansIndice > 1 ? "s" : ""} sans actualisation (trimestre hors de l'indice) : prix à la date de la vente.`);
  }
  const k = surf > 0 && m2Med != null ? surf : null;
  return { n, nEff, nSansIndice, m2Med, m2Bas, m2Haut,
    valeur: k ? m2Med * k : null, bas: k ? m2Bas * k : null, haut: k ? m2Haut * k : null, avertissements };
}

// Arrondi au millier (lien vers Investir).
const estArrondiMille = v => Number.isFinite(v) ? Math.round(v / 1000) * 1000 : null;

// Lien vers l'onglet Investir.
function estLienInvestir(p, valeur) {
  const q = new URLSearchParams();
  if (p.insee) q.set("insee", p.insee);
  if (p.adresse) q.set("adresse", p.adresse);
  q.set("type", p.type === "M" ? "M" : "A");
  if (p.surf) q.set("surf", String(p.surf));
  if (p.pieces) q.set("pieces", String(p.pieces));
  const prix = estArrondiMille(valeur);
  if (prix) q.set("prix", String(prix));
  return "#/investir?" + q.toString();
}

const estEsc = s => String(s ?? "").replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const estNum = v => v == null ? "–" : Math.round(v).toLocaleString("fr-FR");

// En-tête d'impression de l'avis de valeur : logo, nom, coordonnées (profil d'agence), date et bien estimé.
function estEnTeteHtml(profil, dateStr, p) {
  const pr = profil && typeof profil === "object" ? profil : {};
  const logo = typeof pr.logo === "string" && /^data:image\/(png|jpeg|gif|webp|svg\+xml);base64,[A-Za-z0-9+/=]+$/.test(pr.logo) ? pr.logo : "";
  const coord = [pr.nom && `<b>${estEsc(pr.nom)}</b>`, pr.tel && estEsc(pr.tel), pr.email && estEsc(pr.email)].filter(Boolean).join(" · ");
  return `<div class="ph-top">${logo ? `<img class="ph-logo" src="${estEsc(logo)}" alt="Logo">` : ""}<div class="ph-id">${coord}</div></div>
    <h2 class="estprinttitle">Avis de valeur</h2>
    <dl class="kv estcarac">
      <dt>Date</dt><dd>${estEsc(dateStr)}</dd>
      <dt>Adresse</dt><dd>${estEsc(p.adresse || "–")}</dd>
      <dt>Bien</dt><dd>${p.type === "M" ? "Maison" : "Appartement"}${p.surf ? `, ${estEsc(String(p.surf))} m²` : ""}${p.pieces ? `, ${estEsc(String(p.pieces))} pièces` : ""}</dd>
      <dt>Rayon de recherche</dt><dd>${estEsc(String(p.R))} m</dd>
    </dl>`;
}

// ---------------------------------------------------------------------------
// Partie navigateur
// ---------------------------------------------------------------------------
const EstS = { token: 0, sugToken: 0, p: null, sel: null, data: null, comps: [], shown: [], excl: new Set(), map: null, layer: null, calc: null,
  sugg: [], active: -1, timer: null, opened: [], titleBefore: null };

const estProfil = () => {
  try { const raw = JSON.parse(localStorage.getItem("dpef:v1:profil")); return typeof expCleanProfil === "function" ? expCleanProfil(raw) : raw; }
  catch { return {}; }
};

function estSkeleton() {
  const host = document.getElementById("estView");
  if (!host || host.dataset.ready) return;
  host.dataset.ready = "1";
  host.innerHTML = `<h2 id="estTitle" tabindex="-1">Estimer un bien</h2>
    <p class="hint estnp">Estimation d'un bien sans DPE, à partir des ventes DVF voisines (5 dernières années), pondérées puis actualisées avec l'indice INSEE-Notaires.</p>
    <form id="estForm" class="estform estnp" novalidate>
      <div class="estcombo">
        <label for="estAdr">Adresse du bien</label>
        <input id="estAdr" type="text" role="combobox" aria-autocomplete="list" aria-expanded="false" aria-controls="estList" autocomplete="off" required placeholder="12 rue de la République, Lyon">
        <ul id="estList" role="listbox" aria-label="Suggestions d'adresse" hidden></ul>
        <div id="estSugStatus" class="sr" role="status"></div>
      </div>
      <div class="estgrid">
        <div><label for="estType">Type de bien</label><select id="estType"><option value="A">Appartement</option><option value="M">Maison</option></select></div>
        <div><label for="estSurf">Surface habitable (m²)</label><input id="estSurf" type="text" inputmode="decimal" required></div>
        <div><label for="estPieces">Pièces (facultatif)</label><input id="estPieces" type="text" inputmode="numeric"></div>
        <div><label for="estR">Rayon de recherche</label><select id="estR">${EST_RAYONS.map(r => `<option value="${r}">${r} m</option>`).join("")}</select></div>
      </div>
      <p class="estbtns"><button type="submit" id="estGo">Estimer</button></p>
    </form>
    <div id="estMsg" class="estnp" role="status"></div>
    <div id="estOut" hidden>
      <div id="estPrintHead" class="estprint"></div>
      <div id="estSummary" role="status" aria-live="polite"></div>
      <div id="estMap" class="estnp" role="region" aria-label="Carte des ventes comparables"></div>
      <h3>Comparables</h3>
      <p class="hint estnp">Décochez une vente pour l'écarter : l'estimation se recalcule aussitôt. Les ${EST_MAX_COMPARABLES} ventes de plus fort poids sont listées ; les autres ventes pondérées comptent dans le calcul.</p>
      <div class="estctl estnp"><button type="button" class="sec" id="estAll">Tout recocher</button></div>
      <div class="tbl"><table id="estTable"><caption class="sr">Ventes comparables, à cocher pour les retenir dans l'estimation</caption>
        <thead><tr><th class="estcol-chk"><span class="sr">Retenir</span></th><th>Date</th><th>Adresse</th><th class="num">Surface</th><th class="num">Pièces</th><th class="num">Prix</th>
        <th class="num">€/m² à la date</th><th class="num">€/m² actualisé</th><th class="num">Distance</th><th>Poids</th></tr></thead><tbody></tbody></table></div>
      <p class="estbtns estnp"><button type="button" id="estPrint">Imprimer l'avis de valeur</button>
        <button type="button" class="sec" id="estCsv">Exporter les comparables (CSV)</button>
        <a class="btnlink" id="estInvest" href="#/investir">Analyser comme investissement</a></p>
      <details class="method" id="estMethod"><summary>Méthode et limites</summary>
        <p><b>Données</b> : ventes de logements publiées dans DVF (DGFiP, 5 dernières années), une seule vente de logement par mutation, dans le rayon choisi et du même type que le bien. Alsace-Moselle (57, 67, 68) et Mayotte (976) ne figurent pas dans DVF.</p>
        <p><b>Pondération</b> : chaque vente reçoit un poids égal au produit de quatre facteurs entre 0 et 1 : la distance (0,5 à la moitié du rayon, 0,2 au bord), l'écart de surface (nul au-delà de ±50 %), l'ancienneté (demi-vie de 2 ans) et l'écart de nombre de pièces (neutre si inconnu).</p>
        <p><b>Actualisation</b> : le prix au m² de chaque vente est ramené au dernier trimestre publié avec l'indice INSEE-Notaires de la zone (agglomération, département ou région selon la disponibilité).</p>
        <p><b>Estimation</b> : médiane pondérée des prix au m² actualisés × surface ; fourchette = quantiles pondérés 25 % et 75 %. Le nombre effectif est (Σ poids)² / Σ poids² : il mesure sur combien de ventes l'estimation repose réellement.</p>
        <p><b>Limites</b> : l'indice reflète une tendance de zone, pas le quartier. L'état du bien, l'étage, l'exposition, l'extérieur, les travaux et les dépendances ne sont pas pris en compte. Ce n'est <u>pas une expertise</u>.</p>
      </details>
      <p class="estmention"><b>Avis de valeur indicatif fondé sur les ventes DVF ; ce n'est pas une expertise.</b></p>
    </div>`;
  const $e = id => document.getElementById(id);
  $e("estForm").addEventListener("submit", estSubmit);
  $e("estAdr").addEventListener("input", estOnInput);
  $e("estAdr").addEventListener("keydown", estOnKey);
  $e("estAdr").addEventListener("blur", () => setTimeout(estCloseList, 150));
  $e("estList").addEventListener("mousedown", e => { // mousedown : avant la perte de focus du champ
    const li = e.target.closest("li[data-i]");
    if (li) { e.preventDefault(); estPick(Number(li.dataset.i)); }
  });
  $e("estAll").addEventListener("click", () => { EstS.excl.clear(); document.querySelectorAll("#estTable .estchk").forEach(c => { c.checked = true; }); estRefresh(); });
  $e("estTable").addEventListener("change", e => {
    const c = e.target.closest(".estchk");
    if (!c) return;
    if (c.checked) EstS.excl.delete(c.dataset.id); else EstS.excl.add(c.dataset.id);
    estRefresh();
  });
  $e("estPrint").addEventListener("click", () => window.print());
  $e("estCsv").addEventListener("click", estCsv);
  window.addEventListener("beforeprint", estBeforePrint);
  window.addEventListener("afterprint", estAfterPrint);
}

// ---- Combobox adresse (géocodeur IGN) ----
const estActive = () => document.body.dataset.view === "estimer" && location.hash.startsWith("#/estimer");
// Réponse périmée (nouvelle requête) ou vue quittée pendant le chargement : on invalide le jeton et on ne rend rien.
const estStale = t => { if (t !== EstS.token) return true; if (!estActive()) { ++EstS.token; return true; } return false; };
const estSetMsg = (html, alert) => { const m = document.getElementById("estMsg"); if (m) { m.setAttribute("role", alert ? "alert" : "status"); m.innerHTML = html; } };
function estCloseList() {
  const l = document.getElementById("estList"), i = document.getElementById("estAdr");
  if (!l) return;
  l.hidden = true; l.innerHTML = ""; EstS.sugg = []; EstS.active = -1;
  i.setAttribute("aria-expanded", "false"); i.removeAttribute("aria-activedescendant");
}
function estOnInput() {
  EstS.sel = null; // le texte a changé : coordonnées à redéterminer
  clearTimeout(EstS.timer);
  const q = document.getElementById("estAdr").value.trim();
  if (q.length < 3) { ++EstS.sugToken; estCloseList(); return; }
  EstS.timer = setTimeout(async () => {
    const tk = ++EstS.sugToken;
    try {
      const f = await estGeocode(q, 6);
      if (tk !== EstS.sugToken || document.activeElement !== document.getElementById("estAdr")) return; // pas de réouverture après perte du focus
      estShowList(f);
    } catch { if (tk === EstS.sugToken) estCloseList(); }
  }, 250);
}
async function estGeocode(q, limit) {
  const res = await fetch(`${EST_GEOCODE}?q=${encodeURIComponent(q)}&limit=${limit}&autocomplete=${limit > 1 ? 1 : 0}&index=address`);
  if (!res.ok) throw new Error(`géocodeur HTTP ${res.status}`);
  return ((await res.json()).features || []).map(f => ({ adresse: f.properties.label, insee: f.properties.citycode,
    ctx: [f.properties.postcode, f.properties.context].filter(Boolean).join(" · "), lat: f.geometry.coordinates[1], lon: f.geometry.coordinates[0] }))
    .filter(s => s.adresse && s.insee && Number.isFinite(s.lat) && Number.isFinite(s.lon));
}
function estShowList(items) {
  const l = document.getElementById("estList"), i = document.getElementById("estAdr");
  EstS.sugg = items; EstS.active = -1;
  l.innerHTML = items.map((s, k) => `<li role="option" id="estOpt${k}" data-i="${k}" aria-selected="false">${estEsc(s.adresse)}</li>`).join("");
  l.hidden = !items.length;
  i.setAttribute("aria-expanded", items.length ? "true" : "false"); i.removeAttribute("aria-activedescendant");
  document.getElementById("estSugStatus").textContent = items.length ? `${items.length} suggestion${items.length > 1 ? "s" : ""}, flèches pour choisir` : "Aucune suggestion";
}
function estSetActive(k) {
  const opts = [...document.querySelectorAll("#estList li")], i = document.getElementById("estAdr");
  if (!opts.length) return;
  EstS.active = (k + opts.length) % opts.length;
  opts.forEach((o, j) => o.setAttribute("aria-selected", j === EstS.active ? "true" : "false"));
  i.setAttribute("aria-activedescendant", opts[EstS.active].id);
  opts[EstS.active].scrollIntoView({ block: "nearest" });
}
function estOnKey(e) {
  const open = !document.getElementById("estList").hidden;
  if (e.key === "ArrowDown") { e.preventDefault(); if (open) estSetActive(EstS.active + 1); else estOnInput(); }
  else if (e.key === "ArrowUp" && open) { e.preventDefault(); estSetActive(EstS.active - 1); }
  else if (e.key === "Enter" && open && EstS.active >= 0) { e.preventDefault(); estPick(EstS.active); }
  else if (e.key === "Escape" && open) { e.preventDefault(); estCloseList(); }
}
function estPick(k) {
  const s = EstS.sugg[k];
  if (!s) return;
  EstS.sel = { adresse: s.adresse, insee: s.insee, lat: s.lat, lon: s.lon };
  document.getElementById("estAdr").value = s.adresse;
  estCloseList();
  document.getElementById("estSurf").focus();
}

// ---- Formulaire ----
function estFill(p) {
  document.getElementById("estAdr").value = p.adresse;
  EstS.sel = p.lat != null && p.insee ? { adresse: p.adresse, insee: p.insee, lat: p.lat, lon: p.lon } : null;
  document.getElementById("estType").value = p.type;
  document.getElementById("estSurf").value = p.surf ?? "";
  document.getElementById("estPieces").value = p.pieces ?? "";
  document.getElementById("estR").value = String(p.R);
}
async function estSubmit(e) {
  e.preventDefault();
  const txt = document.getElementById("estAdr").value.trim();
  const surf = Number(document.getElementById("estSurf").value.trim().replace(",", "."));
  const pcs = document.getElementById("estPieces").value.trim();
  if (txt.length < 3) { estSetMsg("Saisissez l'adresse du bien.", true); document.getElementById("estAdr").focus(); return; }
  if (!(surf >= 9 && surf <= 5000)) { estSetMsg("Saisissez une surface habitable valide (de 9 à 5 000 m²).", true); document.getElementById("estSurf").focus(); return; }
  const pieces = pcs === "" ? null : Number(pcs);
  if (pieces != null && !(Number.isInteger(pieces) && pieces >= 1 && pieces <= 20)) { estSetMsg("Nombre de pièces invalide (entier de 1 à 20, ou vide).", true); document.getElementById("estPieces").focus(); return; }
  let sel = EstS.sel;
  if (!sel) { // adresse tapée sans choisir de suggestion : on retient la meilleure
    estSetMsg("Recherche de l'adresse…");
    try { sel = (await estGeocode(txt, 1))[0]; }
    catch (err) { estSetMsg(`Adresse introuvable pour l'instant (${estEsc(err.message)}). <span id="estRetryHost"></span>`, true); retryButton(document.getElementById("estRetryHost"), () => document.getElementById("estForm").requestSubmit()); return; }
    if (!sel) { estSetMsg("Adresse introuvable : précisez le numéro, la rue et la commune.", true); return; }
    EstS.sel = sel; document.getElementById("estAdr").value = sel.adresse;
  }
  const same = EstS.p && Math.abs(EstS.p.lat - sel.lat) < 1e-6 && Math.abs(EstS.p.lon - sel.lon) < 1e-6;
  const p = { adresse: sel.adresse, lat: sel.lat, lon: sel.lon, insee: sel.insee, type: document.getElementById("estType").value,
    surf, pieces, R: Number(document.getElementById("estR").value), excl: same ? [...EstS.excl] : [] };
  const h = estBuildHash(p);
  if (location.hash === h) estRun(p); else location.hash = h;
}

// ---- Chargement ----
// Région/département d'une commune (indice INSEE le plus local) : { codeRegion, codeDepartement }.
async function estRegion(insee) {
  const res = await fetch(`${EST_GEO}/${encodeURIComponent(insee)}?fields=codeRegion,codeDepartement`);
  if (!res.ok) throw new Error(`geo.api HTTP ${res.status}`);
  return res.json();
}
function estChoisirIndice(region, p) {
  const t = p.type;
  if (!region) return { key: "FR", zone: IDX.FR.zone, idbank: IDX.FR[t] || IDX.FR.A, national: true };
  return { ...pickIndex({ code_insee_ban: p.insee, code_departement_ban: region.codeDepartement, code_region_ban: region.codeRegion }, t), national: false };
}

async function estRun(p) {
  const token = ++EstS.token;
  const out = document.getElementById("estOut");
  EstS.p = p; EstS.excl = new Set(p.excl);
  if (p.lat == null || !p.insee) { out.hidden = true; estSetMsg("Renseignez l'adresse (choisissez une suggestion) et la surface, puis cliquez sur « Estimer »."); return; }
  const dep = estDepartement(p.insee);
  if (EST_HORS_DVF.includes(dep)) {
    out.hidden = true;
    estSetMsg(`Les ventes DVF ne couvrent pas ${dep === "976" ? "Mayotte" : "l'Alsace-Moselle (droit local : Bas-Rhin, Haut-Rhin, Moselle)"} : estimation impossible à partir de cette base.`, true);
    return;
  }
  const key = [p.lat.toFixed(5), p.lon.toFixed(5), p.R, p.type, p.insee].join("|");
  let data = EstS.data && EstS.data.key === key ? EstS.data : null;
  if (!data) {
    out.hidden = true;
    estSetMsg(`Recherche des ventes DVF dans un rayon de ${p.R} m…`);
    const ll = [p.lat, p.lon], typeLabel = p.type === "M" ? "Maison" : "Appartement";
    let sections, ind;
    try {
      const indP = estRegion(p.insee).then(r => ({ r, e: null }), e => ({ r: null, e })).then(async ({ r, e }) => {
        const idx = estChoisirIndice(r, p);
        let index = null, idxErr = null;
        try { index = await loadIndex(idx.idbank); } catch (err) { idxErr = err; }
        return { idx, index, idxErr, regErr: e };
      });
      [sections, ind] = await Promise.all([sectionsAround(ll, p.R), indP]);
    } catch (err) {
      if (!estStale(token)) { estSetMsg(`Impossible de charger le cadastre (${estEsc(err.message)}). <span id="estRetryHost"></span>`, true); retryButton(document.getElementById("estRetryHost"), () => estRun(p)); }
      return;
    }
    if (estStale(token)) return;
    const settled = await Promise.allSettled(sections.slice(0, MAX_SECTIONS).map(loadSection));
    if (estStale(token)) return;
    const failed = settled.filter(x => x.status === "rejected");
    if (settled.length && failed.length === settled.length) {
      estSetMsg(`Impossible de charger les ventes DVF (${estEsc(failed[0].reason?.message || "erreur réseau")}). <span id="estRetryHost"></span>`, true);
      retryButton(document.getElementById("estRetryHost"), () => estRun(p));
      return;
    }
    const rows = settled.flatMap(x => x.status === "fulfilled" ? x.value : []);
    const sales = prepSales(toSales(rows).map(s => ({ ...s, dist: distBearing(ll, s.pos).dist }))
      .filter(s => s.type === typeLabel && s.dist <= p.R), { index: ind.index });
    data = { key, sales, ...ind, failed: failed.length, total: settled.length, truncated: sections.length > MAX_SECTIONS };
    EstS.data = data;
  }
  estPondere(p, data);
  estRender(p, data);
}

function estPondere(p, data) {
  const cible = { surf: p.surf, pieces: p.pieces, R: p.R }, now = new Date();
  EstS.comps = data.sales.map(s => ({ ...s, poids: estPoids(s, cible, now) })).filter(s => s.poids > 0)
    .sort((a, b) => (b.poids - a.poids) || b.date.localeCompare(a.date));
  EstS.shown = EstS.comps.slice(0, EST_MAX_COMPARABLES);
}

// ---- Affichage ----
const estAddr = s => [s.numero, s.voie].filter(Boolean).join(" ") || `parcelle ${s.parcelle || "?"}`;

function estRender(p, data) {
  const out = document.getElementById("estOut");
  estSetMsg("");
  out.hidden = false;
  const max = EstS.shown.length ? EstS.shown[0].poids : 1;
  const tb = document.querySelector("#estTable tbody");
  tb.innerHTML = EstS.shown.map((s, i) => {
    const lib = `${fmtDate(s.date)}, ${estAddr(s)}`;
    return `<tr data-id="${estEsc(s.id)}">
      <td class="estcol-chk" data-label="Retenir"><input type="checkbox" class="estchk" data-id="${estEsc(s.id)}" aria-label="Retenir la vente du ${estEsc(lib)} dans l'estimation"></td>
      <td data-label="Date">${fmtDate(s.date)}</td>
      <td data-label="Adresse">${estEsc(estAddr(s))}</td>
      <td class="num" data-label="Surface">${estNum(s.surface)} m²</td>
      <td class="num" data-label="Pièces">${s.pieces ?? "–"}</td>
      <td class="num" data-label="Prix">${eur(s.prix)}</td>
      <td class="num" data-label="€/m² à la date">${eur(s.m2)}</td>
      <td class="num" data-label="€/m² actualisé">${s.m2Now ? eur(s.m2Now) : "–"}</td>
      <td class="num" data-label="Distance">${Math.round(s.dist)} m</td>
      <td data-label="Poids"><span class="estbar" aria-hidden="true"><i style="width:${Math.round(s.poids / max * 100)}%"></i></span> <span>${Math.round(s.poids / max * 100)} %</span></td></tr>`;
  }).join("") || `<tr><td colspan="10">Aucune vente comparable dans ce rayon (même type, surface à ±50 %).</td></tr>`;
  tb.querySelectorAll(".estchk").forEach(c => { c.checked = !EstS.excl.has(c.dataset.id); });
  if (!EstS.map) estMapInit(); // avant estRefresh : il dessine les ventes sur la carte (sinon carte vide au premier rendu)
  estRefresh();
  setTimeout(() => { if (EstS.map) { EstS.map.invalidateSize(); EstS.map.fitBounds(L.latLng(p.lat, p.lon).toBounds(p.R * 2.2)); } }, 0);
}

// Recalcul en direct : résumé, lien Investir, hash, lignes et carte.
function estRefresh() {
  const p = EstS.p, data = EstS.data;
  if (!p || !data || !estActive()) return;
  const retenus = EstS.comps.filter(s => !EstS.excl.has(s.id));
  const c = EstS.calc = estCalcul(retenus, p.surf);
  const idxTxt = data.index
    ? `indice INSEE-Notaires ${p.type === "M" ? "maisons" : "appartements"}, ${data.idx.zone}${data.idx.national ? " (région non déterminée : indice national)" : ""}, valeurs au ${fmtQ(data.index.last.q)}${data.index.last.p ? " (provisoire)" : ""}`
    : `indice INSEE indisponible (${estEsc(data.idxErr?.message || "?")})`;
  const warns = [...c.avertissements];
  if (data.failed) warns.push(`${data.failed} section${data.failed > 1 ? "s" : ""} cadastrale${data.failed > 1 ? "s" : ""} sur ${data.total} non lue${data.failed > 1 ? "s" : ""} dans DVF : résultats partiels.`);
  if (data.truncated) warns.push(`Zone très dense : seules les ${MAX_SECTIONS} sections cadastrales les plus proches ont été lues (ventes les plus éloignées absentes).`);
  if (data.regErr) warns.push("Région de la commune indisponible (geo.api.gouv.fr) : indice national utilisé.");
  document.getElementById("estSummary").innerHTML = `
    ${warns.length ? `<div class="note orange estwarn">${warns.map(estEsc).join("<br>")}</div>` : ""}
    <div class="kpis">
      <div class="kpi est"><div class="k">Estimation du bien</div><div class="v">${c.valeur != null ? "≈ " + eurK(c.valeur) : "–"}</div>
        <div class="s">${c.valeur != null ? `Fourchette : ${eurK(c.bas)} – ${eurK(c.haut)}` : "Estimation impossible."}</div></div>
      <div class="kpi"><div class="k">Prix au m² estimé</div><div class="v">${c.m2Med != null ? eur(c.m2Med) : "–"}</div>
        <div class="s">${c.m2Med != null ? `Fourchette 25–75 % : ${eur(c.m2Bas)} – ${eur(c.m2Haut)}` : ""}</div></div>
      <div class="kpi"><div class="k">Comparables retenus</div><div class="v">${c.n}</div>
        <div class="s">Nombre effectif : ${c.nEff.toLocaleString("fr-FR", { maximumFractionDigits: 1 })} · rayon ${p.R} m<br>${estEsc(idxTxt)}</div></div>
    </div>
    <p class="hint estcount">Le tableau montre les ${Math.min(EstS.comps.length, EST_MAX_COMPARABLES)} comparables de plus fort poids sur ${EstS.comps.length} pondérés (${c.n} retenus dans le calcul) ; l'export CSV les contient tous.</p>`;
  document.getElementById("estInvest").href = estLienInvestir(p, c.valeur);
  document.querySelectorAll("#estTable tbody tr[data-id]").forEach(tr => tr.classList.toggle("exc", EstS.excl.has(tr.dataset.id)));
  history.replaceState(null, "", estBuildHash({ ...p, excl: [...EstS.excl] }));
  estMapDraw();
  estPrintHead();
}

function estMapInit() {
  if (typeof L === "undefined") return;
  const b = typeof baseLayers === "function" ? baseLayers("Plan") : null;
  EstS.map = L.map("estMap", b ? { layers: [b.def] } : {}).setView([EstS.p.lat, EstS.p.lon], 15);
  if (b) L.control.layers(b.layers).addTo(EstS.map);
  EstS.layer = L.layerGroup().addTo(EstS.map);
}
function estMapDraw() {
  if (!EstS.map) return;
  const p = EstS.p, shown = new Set(EstS.shown.map(s => s.id));
  EstS.layer.clearLayers();
  L.circle([p.lat, p.lon], { radius: p.R, weight: 1, color: "#eb8235", fill: false, dashArray: "5 5" }).addTo(EstS.layer);
  for (const s of EstS.comps) {
    const exc = EstS.excl.has(s.id), top = shown.has(s.id);
    L.circleMarker(s.pos, { radius: top ? 6 : 4, weight: 1, color: "#fff", fillColor: exc ? "#9aa4b2" : top ? "#eb8235" : "#f4c79a", fillOpacity: .9 })
      .bindTooltip(`${fmtDate(s.date)} · ${estEsc(estAddr(s))} · ${s.surface} m² · ${eur(s.prix)} (${eur(s.m2Now || s.m2)}/m²)${exc ? " · écartée" : ""}`).addTo(EstS.layer);
  }
  L.circleMarker([p.lat, p.lon], { radius: 9, weight: 2, color: "#fff", fillColor: "#1f6feb", fillOpacity: 1 }).bindTooltip(estEsc(p.adresse || "Bien à estimer")).addTo(EstS.layer);
}

// ---- Export CSV et impression ----
function estCsv() {
  if (typeof downloadCsv !== "function") return;
  const max = EstS.comps.length ? EstS.comps[0].poids : 1;
  downloadCsv("comparables-estimation.csv", [
    { h: "Exclue", get: s => EstS.excl.has(s.id) ? "oui" : "non" }, { h: "Date de vente", get: s => s.date },
    { h: "Numéro", get: s => s.numero || "" }, { h: "Voie", get: s => s.voie || "" }, { h: "Type", get: s => s.type },
    { h: "Surface (m²)", get: s => s.surface }, { h: "Pièces", get: s => s.pieces ?? "" }, { h: "Prix de vente (€)", get: s => Math.round(s.prix) },
    { h: "€/m² à la date", get: s => Math.round(s.m2) }, { h: "€/m² actualisé", get: s => s.m2Now ? Math.round(s.m2Now) : "" },
    { h: "Distance (m)", get: s => Math.round(s.dist) }, { h: "Poids relatif (%)", get: s => Math.round(s.poids / max * 100) },
  ], EstS.comps);
}
function estPrintHead() {
  const h = document.getElementById("estPrintHead");
  if (h && EstS.p) h.innerHTML = estEnTeteHtml(estProfil(), new Date().toLocaleDateString("fr-FR"), EstS.p);
}
function estBeforePrint() {
  if (document.body.dataset.view !== "estimer") return;
  estPrintHead();
  if (EstS.titleBefore == null) EstS.titleBefore = document.title;
  if (EstS.p) document.title = "Avis de valeur - " + EstS.p.adresse;
  document.querySelectorAll("#estView details:not([open])").forEach(d => { d.open = true; EstS.opened.push(d); });
}
function estAfterPrint() {
  EstS.opened.forEach(d => { d.open = false; });
  EstS.opened = [];
  if (EstS.titleBefore != null) document.title = EstS.titleBefore;
  EstS.titleBefore = null;
}

// Point d'entrée appelé par le routeur (#/estimer?…).
function routeEstimer(query) {
  estSkeleton();
  const p = estParseQuery(query);
  estFill(p);
  window.scrollTo(0, 0);
  if (!document.getElementById("estView").contains(document.activeElement)) document.getElementById("estTitle").focus({ preventScroll: true });
  if (p.lat != null && p.insee && p.surf) return estRun(p);
  ++EstS.token;
  EstS.p = null;
  document.getElementById("estOut").hidden = true;
  estSetMsg(p.adresse || p.surf ? "Complétez l'adresse (choisissez une suggestion) et la surface, puis cliquez sur « Estimer »." : "");
}

if (typeof module !== "undefined") module.exports = { estParseQuery, estBuildHash, estPoids, estQuantilePondere, estCalcul, estLienInvestir,
  estArrondiMille, estEnTeteHtml, estDepartement, EST_RAYONS, EST_MAX_COMPARABLES };
