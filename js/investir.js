// Onglet « Investir » (P1.8) : loyer d'annonce estimé, rendement brut et net d'un bien à partir de la Carte des loyers 2024
// et du jeu « Rendement locatif brut par commune » (API tabulaire data.gouv). Fournit aussi le bloc rendement de la fiche
// (renderRendementFiche, appelé par market.js). Fonctions pures préfixées inv… exportées pour les tests ; DOM protégé.
//
// Loyers de la Carte des loyers : loyers d'ANNONCE, CHARGES COMPRISES (note méthodologique ANIL / data.gouv), hors encadrement.
// Colonnes : INSEE_C, LIBGEO, DEP, loypredm2, "lwr.IPm2", "upr.IPm2" (intervalle de prédiction), TYPPRED ("commune" | "maille"),
// nbobs_com, nbobs_mail, R2_adj. Paris, Lyon et Marseille : une ligne par arrondissement (codes 75101…, 69381…, 13201…).

const INV_TABULAR = "https://tabular-api.data.gouv.fr/api/resources";
const INV_GEO = "https://geo.api.gouv.fr/communes";
const INV_RES = {
  tous: { id: "64c6e452-783a-4d71-95e6-22b1cdf96d37", label: "appartements, tous types" },
  t12: { id: "89956da9-5b9b-41d7-8703-18dbec4d54a2", label: "appartements 1-2 pièces" },
  t3p: { id: "b7f5522e-d7a9-4861-8b52-f0ed4c088944", label: "appartements 3 pièces ou plus" },
  maison: { id: "b3ec6ed0-1cb7-477e-bfd4-2aa370333994", label: "maisons" },
};
const INV_RENDEMENT_RES = "4b9e4cc7-2565-496e-92a7-745b63bb506a";
const INV_TIMEOUT = 20000;
const INV_FRAIS_DEFAUT = 7.5;      // frais de notaire dans l'ancien, en % du prix
const INV_PEU_ANNONCES = 30;       // en dessous : prédiction peu fiable
const INV_PLM = ["75056", "69123", "13055"]; // communes à arrondissements : l'arrondissement est obligatoire
const INV_ETIQ = "ABCDEFG";

// ---------- Pures ----------

function invNum(v) {
  if (v == null || v === "") return null;
  const n = typeof v === "number" ? v : parseFloat(String(v).replace(/[\s  ]/g, "").replace(",", "."));
  return Number.isFinite(n) ? n : null;
}
const invPos = v => { const n = invNum(v); return n != null && n >= 0 ? n : null; };
const invEsc = s => String(s ?? "").replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const invEur = v => v == null ? "–" : Math.round(v).toLocaleString("fr-FR") + " €";
const invPct = v => v == null ? "–" : v.toLocaleString("fr-FR", { minimumFractionDigits: 1, maximumFractionDigits: 2 }) + " %";

// Ressource de loyer : maison → maison ; appartement selon le nombre de pièces ; pièces inconnues → tous types.
function invResource(type, pieces) {
  if (String(type).toUpperCase() === "M") return { key: "maison", ...INV_RES.maison };
  const p = invNum(pieces);
  const key = p == null || p < 1 ? "tous" : p <= 2 ? "t12" : "t3p";
  return { key, ...INV_RES[key] };
}

// Département depuis un code INSEE (97x : trois caractères ; 2A/2B conservés).
function invDepartement(insee) {
  const c = String(insee || "");
  return c.startsWith("97") ? c.slice(0, 3) : c.slice(0, 2);
}

// Paramètres d'URL → état normalisé (valeurs invalides ignorées).
function invParseQuery(query) {
  const p = new URLSearchParams(String(query || "").replace(/^[#?]/, ""));
  const s = {};
  const insee = (p.get("insee") || "").trim().toUpperCase();
  s.insee = /^([0-9]{5}|2[AB][0-9]{3})$/.test(insee) ? insee : "";
  s.adresse = (p.get("adresse") || "").trim().slice(0, 200);
  s.type = String(p.get("type") || "A").toUpperCase() === "M" ? "M" : "A";
  s.surf = invPos(p.get("surf")); if (s.surf === 0) s.surf = null;
  const pc = invNum(p.get("pieces")); s.pieces = pc != null && pc >= 1 && pc <= 20 ? Math.round(pc) : null;
  s.prix = invPos(p.get("prix")); if (s.prix === 0) s.prix = null;
  const fr = invPos(p.get("frais")); s.frais = fr != null && fr <= 30 ? fr : INV_FRAIS_DEFAUT;
  s.travaux = invPos(p.get("travaux"));
  s.charges = invPos(p.get("charges"));
  s.taxe = invPos(p.get("taxe"));
  const e = (p.get("etiq") || "").trim().toUpperCase();
  s.etiq = e.length === 1 && INV_ETIQ.includes(e) ? e : "";
  return s;
}

// État → chaîne de requête (champs vides omis, frais omis s'ils valent le défaut).
function invBuildQuery(s) {
  s = s || {};
  const p = new URLSearchParams();
  const put = (k, v) => { if (v != null && v !== "" && !(typeof v === "number" && !Number.isFinite(v))) p.set(k, String(v)); };
  put("insee", s.insee);
  put("adresse", s.adresse);
  put("type", s.type === "M" ? "M" : s.type === "A" ? "A" : "");
  put("surf", s.surf);
  put("pieces", s.pieces);
  put("prix", s.prix != null ? Math.round(s.prix) : null);
  if (s.frais != null && s.frais !== INV_FRAIS_DEFAUT) put("frais", s.frais);
  put("travaux", s.travaux);
  put("charges", s.charges);
  put("taxe", s.taxe);
  put("etiq", s.etiq);
  return p.toString();
}
const invHash = s => { const q = invBuildQuery(s); return "#/investir" + (q ? "?" + q : ""); };

// Ligne brute de la Carte des loyers → { m2, bas, haut, typpred, nbCom, nbMaille, r2, libelle, dep } ; null si inexploitable.
function invNormLoyer(row) {
  if (!row) return null;
  const m2 = invNum(row.loypredm2);
  if (m2 == null || m2 <= 0) return null;
  return {
    m2, bas: invNum(row["lwr.IPm2"]), haut: invNum(row["upr.IPm2"]),
    typpred: String(row.TYPPRED || "").toLowerCase(), nbCom: invNum(row.nbobs_com), nbMaille: invNum(row.nbobs_mail),
    r2: invNum(row.R2_adj), libelle: row.LIBGEO || "", dep: row.DEP || "",
  };
}

// Loyer mensuel estimé = surface × loyer au m², avec fourchette (bornes de l'intervalle de prédiction).
function invLoyer(surf, loyerRow) {
  const s = invNum(surf), l = loyerRow && loyerRow.m2 != null ? loyerRow : invNormLoyer(loyerRow);
  if (s == null || s <= 0 || !l) return null;
  return { m2: l.m2, mensuel: s * l.m2, bas: l.bas != null ? s * l.bas : null, haut: l.haut != null ? s * l.haut : null };
}

// Avertissements de fiabilité (liste de textes).
function invFiabilite(loyerRow) {
  const l = loyerRow && loyerRow.m2 != null ? loyerRow : invNormLoyer(loyerRow);
  if (!l) return [];
  const w = [];
  if (l.typpred === "maille") w.push("Prédiction faite à la maille : la commune compte trop peu d'annonces pour une estimation propre, le loyer est extrapolé des communes voisines.");
  if (l.nbCom != null && l.nbCom < INV_PEU_ANNONCES) w.push(`Peu d'annonces dans la commune (${Math.round(l.nbCom)}) : estimation peu fiable.`);
  return w;
}

// Coût total, rendements brut et net (avant impôt et vacance) pour un loyer mensuel donné.
function invRendements({ loyer, prix, frais, travaux, charges, taxe }) {
  const lo = invNum(loyer), px = invNum(prix);
  if (lo == null || px == null || px <= 0) return null;
  const fr = invNum(frais) ?? INV_FRAIS_DEFAUT, tr = invNum(travaux) || 0;
  const fraisEur = px * fr / 100, cout = px + fraisEur + tr;
  const annuel = lo * 12;
  const ch = invNum(charges), tx = invNum(taxe);
  const net = ch == null && tx == null ? null : (annuel - (ch || 0) - (tx || 0)) / cout * 100;
  return { fraisEur, cout, annuel, brut: annuel / cout * 100, net };
}

// Rendement sur un prix unique (bloc de la fiche : loyer × 12 / estimation, sans frais).
function invRendementSurPrix(loyerMensuel, prix) {
  const l = invNum(loyerMensuel), p = invNum(prix);
  return l == null || p == null || p <= 0 ? null : l * 12 / p * 100;
}

// Prix repère = prix au m² communal (jeu « Rendement locatif », appartements) × surface.
function invPrixRepere(surf, repereRow, type) {
  if (String(type).toUpperCase() === "M") return null;
  const s = invNum(surf), m2 = repereRow ? invNum(repereRow.prix_m2_appartement) : null;
  return s != null && s > 0 && m2 != null && m2 > 0 ? s * m2 : null;
}

// Calcul complet de l'onglet : loyer, prix utilisé (saisi ou repère), rendements central / bas / haut.
function invCalcul(state, loyerRow, repereRow) {
  const loyer = invLoyer(state.surf, loyerRow);
  let prix = state.prix, source = prix != null ? "saisi" : null;
  if (prix == null) { prix = invPrixRepere(state.surf, repereRow, state.type); if (prix != null) source = "repere"; }
  const out = { loyer, prix, source, rend: null, rendBas: null, rendHaut: null };
  if (!loyer || prix == null) return out;
  const base = { prix, frais: state.frais, travaux: state.travaux, charges: state.charges, taxe: state.taxe };
  out.rend = invRendements({ ...base, loyer: loyer.mensuel });
  if (loyer.bas != null) out.rendBas = invRendements({ ...base, loyer: loyer.bas });
  if (loyer.haut != null) out.rendHaut = invRendements({ ...base, loyer: loyer.haut });
  return out;
}

// Rappel location (interdiction de louer, gel des loyers) pour E, F, G ; null sinon. Utilise rules.js.
function invAlerteLocation(etiq, insee, today) {
  const e = String(etiq || "").toUpperCase();
  if (!["E", "F", "G"].includes(e)) return null;
  const fn = typeof rentalStatus === "function" ? rentalStatus : require("./rules.js").rentalStatus;
  const st = fn(e, invDepartement(insee), today || new Date());
  return { ...st, etiquette: e, grave: st.level === "interdit" || st.level === "bientot" };
}

const INV_MENTIONS = [
  "Loyers d'annonce (charges comprises) estimés par modèle statistique, pas des loyers signés ; ils ne tiennent pas compte de l'état réel du bien.",
  "Encadrement des loyers non pris en compte : dans les communes concernées (Paris, Lyon, Villeurbanne, Lille, Montpellier, Bordeaux, Grenoble…), vérifiez le loyer de référence.",
  "Rendement brut calculé sur le loyer charges comprises : il est un peu surestimé, car les provisions de charges récupérables sont reversées au syndic.",
  "Rendement net : loyer charges comprises moins les charges de copropriété totales (récupérables et non récupérables) et la taxe foncière, avant impôt, vacance locative et gestion.",
  "Information indicative : ce n'est pas un conseil en investissement.",
];

// ---------- Réseau (cache par ressource et commune) ----------

const invCache = new Map();
// Erreurs de saisie signalées sous les champs (affichées au blur, jamais pendant la frappe) : [{ champ (id), message }].
// r : { texte, resolue, enAttente, touche, surf, prix, frais, travaux, charges, taxe } (textes saisis). Les montants facultatifs vides sont valides.
// Les validateurs formCommuneErreur et formMontantOk viennent de js/formulaires.js.
function invErreurs(r) {
  const out = [], t = v => String(v ?? "").trim();
  const com = formCommuneErreur({ texte: r.texte, resolue: r.resolue, enAttente: r.enAttente, touche: r.touche });
  if (com) out.push({ champ: "invCom", message: com });
  if (!t(r.surf)) out.push({ champ: "invSurf", message: "Saisissez la surface du bien (en m²)." });
  else { const n = formMontantOk(r.surf); if (n == null || n <= 0) out.push({ champ: "invSurf", message: "Surface illisible : saisissez un nombre de m² supérieur à 0 (ex. 45)." }); }
  const montant = (champ, v) => { if (t(v) && formMontantOk(v) == null) out.push({ champ, message: "Montant illisible : saisissez un nombre positif en euros (ex. 245 000)." }); };
  montant("invPrix", r.prix);
  if (t(r.frais)) { const n = formMontantOk(r.frais); if (n == null || n > 30) out.push({ champ: "invFrais", message: `Frais de notaire : saisissez un pourcentage de 0 à 30 (${String(INV_FRAIS_DEFAUT).replace(".", ",")} % utilisé à défaut).` }); }
  montant("invTrav", r.travaux); montant("invChg", r.charges); montant("invTaxe", r.taxe);
  return out;
}

async function invFetchJson(url) {
  const ctl = new AbortController(), t = setTimeout(() => ctl.abort(), INV_TIMEOUT);
  try {
    const r = await fetch(url, { signal: ctl.signal });
    if (!r.ok) throw new Error("HTTP " + r.status);
    return await r.json();
  } catch (e) {
    throw new Error(e && e.name === "AbortError" ? "délai dépassé" : (e && e.message) || "erreur réseau");
  } finally { clearTimeout(t); }
}
// Première ligne (ou null) d'une ressource tabulaire pour une valeur exacte ; mémorisée, retirée du cache en cas d'échec.
function invFetchRow(resId, col, val) {
  const key = resId + "|" + val;
  if (!invCache.has(key)) {
    const p = invFetchJson(`${INV_TABULAR}/${resId}/data/?${encodeURIComponent(col + "__exact")}=${encodeURIComponent(val)}&page_size=5`)
      .then(j => (j && Array.isArray(j.data) && j.data[0]) || null);
    invCache.set(key, p);
    p.catch(() => invCache.delete(key));
  }
  return invCache.get(key);
}
const invFetchLoyer = (resId, insee) => invFetchRow(resId, "INSEE_C", insee);
const invFetchRepere = insee => invFetchRow(INV_RENDEMENT_RES, "code_insee", insee);

function invRetry(host, fn) {
  const b = document.createElement("button");
  b.type = "button"; b.className = "sec inv-retry"; b.textContent = "Réessayer";
  b.addEventListener("click", fn);
  host.appendChild(b);
}

// ---------- Bloc rendement de la fiche ----------

// Vide le bloc et invalide toute réponse en vol (à appeler quand la fiche change).
function resetRendementFiche(el) {
  if (!el) return;
  el._invTok = (el._invTok || 0) + 1;
  el.innerHTML = "";
}

function renderRendementFiche({ r, surf, estimation, el } = {}) {
  if (!el) return;
  const tok = (el._invTok = (el._invTok || 0) + 1);
  const vivant = () => el._invTok === tok;
  r = r || {};
  const tb = String(r.type_batiment || "").toLowerCase();
  const type = tb === "appartement" ? "A" : tb === "maison" ? "M" : null;
  if (!type) {
    el.innerHTML = tb === "immeuble" ? `<p class="hint">Rendement locatif : non calculé pour un immeuble entier.</p>` : "";
    return;
  }
  const s = invPos(surf != null ? surf : r.surface_habitable_logement);
  const insee = String(r.code_insee_ban || "");
  if (!s || !insee) { el.innerHTML = ""; return; }
  const est = invPos(estimation) || null;
  const res = invResource(type, null);
  const etat = {
    insee, adresse: r.adresse_ban || "", type, surf: s, pieces: null, prix: est ? Math.round(est) : null,
    frais: INV_FRAIS_DEFAUT, etiq: INV_ETIQ.includes(String(r.etiquette_dpe || "").toUpperCase()) ? String(r.etiquette_dpe).toUpperCase() : "",
  };
  const lien = `<a href="${invEsc(invHash(etat))}">Simuler l'investissement</a>`;
  el.innerHTML = `<div class="inv-fiche"><h3>Rendement locatif</h3><p class="hint" role="status">Chargement du loyer…</p></div>`;
  invFetchLoyer(res.id, insee).then(row => {
    if (!vivant()) return;
    const l = invNormLoyer(row), loyer = invLoyer(s, l);
    if (!loyer) {
      el.innerHTML = `<div class="inv-fiche"><h3>Rendement locatif</h3><p class="hint">Pas de loyer de référence pour cette commune. ${lien}</p></div>`;
      return;
    }
    const fourch = loyer.bas != null && loyer.haut != null ? ` (fourchette ${invEur(loyer.bas)} à ${invEur(loyer.haut)})` : "";
    let h = `<p><b>Loyer mensuel estimé : ${invEur(loyer.mensuel)}</b>${fourch}<br><span class="hint">${invEsc(loyer.m2.toLocaleString("fr-FR", { maximumFractionDigits: 1 }))} €/m² charges comprises, loyers d'annonce (${invEsc(res.label)}).</span></p>`;
    const brut = est ? invRendementSurPrix(loyer.mensuel, est) : null;
    if (brut != null) {
      const bb = loyer.bas != null ? invRendementSurPrix(loyer.bas, est) : null, bh = loyer.haut != null ? invRendementSurPrix(loyer.haut, est) : null;
      h += `<p>Rendement brut sur l'estimation (${invEur(est)}) : <b>${invPct(brut)}</b>${bb != null && bh != null ? ` (de ${invPct(bb)} à ${invPct(bh)})` : ""}<br><span class="hint">Brut, sur loyer charges comprises (un peu surestimé), hors frais de notaire et travaux.</span></p>`;
    }
    const fia = invFiabilite(l);
    if (fia.length) h += `<p class="inv-warn">${invEsc(fia[0])}</p>`;
    const al = invAlerteLocation(etat.etiq, insee);
    if (al) h += `<p class="inv-alert ${invEsc(al.level)}" role="note"><b>Étiquette ${invEsc(al.etiquette)} : ${invEsc(al.label)}</b> — ${invEsc(al.detail)}</p>`;
    h += `<p>${lien} <span class="hint">· loyers d'annonce, indicatif, pas un conseil en investissement.</span></p>`;
    el.innerHTML = `<div class="inv-fiche"><h3>Rendement locatif</h3>${h}</div>`;
  }).catch(e => {
    if (!vivant()) return;
    el.innerHTML = `<div class="inv-fiche"><h3>Rendement locatif</h3><p class="hint" role="status">Loyer indisponible (${invEsc(e.message)}).</p></div>`;
    invRetry(el.firstChild, () => renderRendementFiche({ r, surf, estimation, el }));
  });
}

// ---------- Vue Investir ----------

let invTok = 0;           // jeton anti-réponse périmée (chargement des loyers)
let invGeoTok = 0;        // jeton de l'autocomplétion
let invRouteTok = 0;      // jeton de la vue : invalidé à chaque nouvelle route
const invVueActive = () => typeof document !== "undefined" && document.body.dataset.view === "investir" && String(location.hash).startsWith("#/investir");
const invLibPrix = { mesure: "mesuré", "mesuré": "mesuré", estime: "estimé", "estimé": "estimé" };
const invArrCache = new Map();

async function invGeoSearch(texte) {
  const t = String(texte || "").trim();
  if (t.length < 2) return [];
  const f = "&fields=nom,code,codesPostaux,codeDepartement";
  if (/^\d{5}$/.test(t)) {
    const [a, b] = await Promise.all([
      invFetchJson(`${INV_GEO}?codePostal=${t}${f}&limit=10`).catch(() => []),
      invFetchJson(`${INV_GEO}?codePostal=${t}&type=arrondissement-municipal${f}&limit=10`).catch(() => []),
    ]);
    const arr = Array.isArray(b) ? b : [], com = Array.isArray(a) ? a : [];
    return arr.length ? arr : com;
  }
  const j = await invFetchJson(`${INV_GEO}?nom=${encodeURIComponent(t)}${f}&boost=population&limit=8`);
  return Array.isArray(j) ? j : [];
}
async function invArrondissements(parent) {
  if (!invArrCache.has(parent)) {
    const p = invFetchJson(`${INV_GEO}?type=arrondissement-municipal&codeParent=${encodeURIComponent(parent)}&fields=nom,code,codeParent`)
      .then(j => (Array.isArray(j) ? j : []).sort((x, y) => x.code.localeCompare(y.code)));
    invArrCache.set(parent, p);
    p.catch(() => invArrCache.delete(parent));
  }
  return invArrCache.get(parent);
}

function routeInvestir(query) {
  const host = document.getElementById("invView");
  if (!host) return;
  const S = invParseQuery(query);
  let nom = "";                 // libellé de la commune choisie (mémoire seulement)
  let data = null;              // { loyer, repere, repereErr, res } pour la commune et la ressource courantes
  let loadState = "idle";       // idle | loading | error | ok
  let loadErr = "";
  ++invTok;
  const rt = ++invRouteTok;
  const actif = () => rt === invRouteTok && invVueActive();

  const val = v => v == null ? "" : String(v);
  host.innerHTML = `
    <h2 id="invTitle" tabindex="-1">Investir : loyer et rendement</h2>
    <p class="hint">Estimez le loyer et le rendement locatif d'un bien à partir des loyers d'annonce de la commune. Le lien de la page conserve votre saisie.</p>
    <div class="inv-form">
      <fieldset><legend>Localisation</legend>
        <label for="invCom">Commune ou code postal</label>
        <div class="inv-ac">
          <input id="invCom" type="text" role="combobox" aria-autocomplete="list" aria-expanded="false" aria-controls="invComList" autocomplete="off" inputmode="search" value="${invEsc(S.insee)}">
          <ul id="invComList" role="listbox" aria-label="Communes proposées" hidden></ul>
        </div>
        <div id="invArr" hidden><label for="invArrSel">Arrondissement (les loyers sont publiés par arrondissement)</label><select id="invArrSel"></select></div>
        <p class="hint" id="invComMsg" role="status"></p>
        <label for="invAdr">Adresse (facultative, conservée dans le lien)</label>
        <input id="invAdr" type="text" autocomplete="off" value="${invEsc(S.adresse)}">
      </fieldset>
      <fieldset><legend>Bien</legend>
        <div class="row">
          <div><label for="invType">Type</label><select id="invType"><option value="A">Appartement</option><option value="M">Maison</option></select></div>
          <div><label for="invSurf">Surface (m²)</label><input id="invSurf" type="text" inputmode="decimal" value="${invEsc(val(S.surf))}"></div>
        </div>
        <div class="row">
          <div><label for="invPieces">Pièces</label><select id="invPieces"><option value="">Inconnu</option><option value="1">1</option><option value="2">2</option><option value="3">3</option><option value="4">4</option><option value="5">5 ou plus</option></select></div>
          <div><label for="invEtiq">Étiquette DPE (facultative)</label><select id="invEtiq"><option value="">Non renseignée</option>${[...INV_ETIQ].map(e => `<option value="${e}">${e}</option>`).join("")}</select></div>
        </div>
      </fieldset>
      <fieldset><legend>Achat et exploitation</legend>
        <div class="row">
          <div><label for="invPrix">Prix d'achat (€)</label><input id="invPrix" type="text" inputmode="numeric" value="${invEsc(val(S.prix))}"></div>
          <div><label for="invFrais">Frais de notaire (%)</label><input id="invFrais" type="text" inputmode="decimal" value="${invEsc(val(S.frais).replace(".", ","))}"></div>
        </div>
        <div class="row">
          <div><label for="invTrav">Travaux (€)</label><input id="invTrav" type="text" inputmode="numeric" value="${invEsc(val(S.travaux))}"></div>
          <div><label for="invChg">Charges de copropriété annuelles totales, récupérables ou non (€)</label><input id="invChg" type="text" inputmode="numeric" value="${invEsc(val(S.charges))}"></div>
        </div>
        <div class="row">
          <div><label for="invTaxe">Taxe foncière annuelle (€)</label><input id="invTaxe" type="text" inputmode="numeric" value="${invEsc(val(S.taxe))}"></div>
          <div></div>
        </div>
      </fieldset>
    </div>
    <div id="invLive" class="sr" role="status" aria-live="polite"></div>
    <div id="invOut"></div>`;
  const $i = id => host.querySelector("#" + id);
  $i("invType").value = S.type;
  $i("invPieces").value = S.pieces == null ? "" : String(Math.min(S.pieces, 5));
  $i("invEtiq").value = S.etiq;
  const out = $i("invOut");

  const sync = () => { if (!actif()) return; try { history.replaceState(null, "", invHash(S)); } catch { /* sans historique */ } };
  // Résumé court annoncé aux lecteurs d'écran, avec anti-rebond (le détail reste hors région live).
  const live = $i("invLive");
  let liveTimer = null;
  const annonce = txt => { clearTimeout(liveTimer); liveTimer = setTimeout(() => { if (actif()) live.textContent = txt; }, 700); };

  // --- rendu des résultats (synchrone, à partir de S et de data) ---
  function render() {
    if (loadState === "idle") {
      out.innerHTML = `<p class="hint">${INV_PLM.includes(S.insee) ? "Choisissez un arrondissement." : "Choisissez une commune pour obtenir les loyers."}</p>`;
      return;
    }
    if (loadState === "loading") { out.innerHTML = `<p class="hint">Chargement des loyers…</p>`; return; }
    if (loadState === "error") {
      out.innerHTML = `<p class="hint">Impossible de charger les loyers (${invEsc(loadErr)}).</p>`;
      invRetry(out, () => load());
      return;
    }
    const l = invNormLoyer(data.loyer), repere = data.repere;
    let h = "";
    if (!l) {
      h += `<p class="hint">Aucun loyer disponible pour cette commune dans le jeu « ${invEsc(data.res.label)} ».</p>`;
    } else if (!S.surf) {
      h += `<p class="hint">Saisissez la surface pour calculer le loyer (${invEsc(l.m2.toLocaleString("fr-FR", { maximumFractionDigits: 1 }))} €/m² charges comprises dans ${invEsc(l.libelle || "la commune")}).</p>`;
    } else {
      const c = invCalcul(S, l, repere);
      const L = c.loyer;
      h += `<div class="kpis">
        <div class="kpi est"><div class="k">Loyer mensuel estimé</div><div class="v">${invEur(L.mensuel)}</div>
          <div class="s">${L.bas != null && L.haut != null ? `Fourchette : ${invEur(L.bas)} à ${invEur(L.haut)}<br>` : ""}${invEsc(L.m2.toLocaleString("fr-FR", { maximumFractionDigits: 2 }))} €/m², charges comprises (${invEsc(data.res.label)})</div></div>`;
      if (c.rend) {
        const rg = (k) => c.rendBas && c.rendHaut && c.rendBas[k] != null && c.rendHaut[k] != null ? `Fourchette : ${invPct(c.rendBas[k])} à ${invPct(c.rendHaut[k])}<br>` : "";
        h += `<div class="kpi"><div class="k">Rendement brut</div><div class="v">${invPct(c.rend.brut)}</div>
          <div class="s">${rg("brut")}Sur loyer charges comprises (un peu surestimé)<br>Coût total ${invEur(c.rend.cout)} (${c.source === "repere" ? "prix repère" : "prix"} ${invEur(c.prix)} + frais ${invEur(c.rend.fraisEur)}${S.travaux ? ` + travaux ${invEur(S.travaux)}` : ""})</div></div>`;
        if (c.rend.net != null) h += `<div class="kpi"><div class="k">Rendement net de charges</div><div class="v">${invPct(c.rend.net)}</div><div class="s">${rg("net")}Après charges de copropriété et taxe foncière, avant impôt et vacance</div></div>`;
        h += `</div>`;
        if (c.source === "repere") h += `<p class="inv-warn">Prix d'achat non saisi : le calcul utilise un prix repère (prix moyen au m² des appartements de la commune × surface, ${invEur(c.prix)}), à remplacer par le prix réel.</p>`;
      } else {
        h += `</div><p class="hint">Saisissez un prix d'achat pour calculer le rendement.</p>`;
      }
      annonce(`Loyer mensuel estimé ${invEur(L.mensuel)}${c.rend ? `, rendement brut ${invPct(c.rend.brut)}${c.rend.net != null ? `, net ${invPct(c.rend.net)}` : ""}` : ""}.`);
      const fia = invFiabilite(l);
      for (const w of fia) h += `<p class="inv-warn" role="note">${invEsc(w)}</p>`;
      h += `<p class="hint">${l.typpred === "maille" ? "Prédiction à la maille" : "Prédiction communale"}${l.nbCom != null ? ` · ${Math.round(l.nbCom).toLocaleString("fr-FR")} annonces dans la commune` : ""}${l.r2 != null ? ` · R² ajusté ${l.r2.toLocaleString("fr-FR", { maximumFractionDigits: 2 })}` : ""}.</p>`;
    }
    // Repère communal (jeu « Rendement locatif », appartements)
    h += `<h3>Repère communal (appartements)</h3>`;
    if (data.repereErr) {
      h += `<p class="hint">Repère indisponible (${invEsc(data.repereErr)}).</p>`;
    } else if (!repere) {
      h += `<p class="hint">Commune absente du jeu « Rendement locatif brut par commune » (4 236 communes couvertes).</p>`;
    } else {
      const rn = invNum(repere.rendement_brut_pct), px = invNum(repere.prix_m2_appartement);
      const pxInfo = [repere.millesime_prix ? `ventes ${repere.millesime_prix}` : "", repere.ventes_appartement != null ? `${repere.ventes_appartement} ventes` : "", invLibPrix[String(repere.etiquette_prix || "").toLowerCase()] || ""].filter(Boolean);
      h += `<ul class="inv-repere">
        <li>Rendement brut communal : <b>${invPct(rn)}</b>${repere.millesime_loyer ? ` (loyers ${invEsc(repere.millesime_loyer)})` : ""}</li>
        <li>Prix au m² : <b>${px != null ? invEur(px) : "–"}</b>${pxInfo.length ? ` (${pxInfo.map(invEsc).join(", ")})` : ""}</li>
        <li>Loyer au m² : ${invEur(invNum(repere.loyer_m2_mensuel))}${invNum(repere.loyer_m2_min_95) != null ? ` (de ${invEur(invNum(repere.loyer_m2_min_95))} à ${invEur(invNum(repere.loyer_m2_max_95))})` : ""}</li></ul>`;
    }
    const al = invAlerteLocation(S.etiq, S.insee);
    if (al) h += `<div class="inv-alert ${invEsc(al.level)}" role="note"><b>Étiquette ${invEsc(al.etiquette)} : ${invEsc(al.label)}</b><br>${invEsc(al.detail)}</div>`;
    h += `<ul class="inv-mentions hint">${INV_MENTIONS.map(m => `<li>${invEsc(m)}</li>`).join("")}</ul>`;
    out.innerHTML = h;
    if (data.repereErr) invRetry(out, () => load());
  }

  // --- chargement des données (loyers + repère communal), jeton et cache ---
  function load() {
    const my = ++invTok;
    const insee = S.insee;
    if (!insee || INV_PLM.includes(insee)) { loadState = "idle"; data = null; render(); return; }
    const res = invResource(S.type, S.pieces);
    loadState = "loading"; render();
    Promise.allSettled([invFetchLoyer(res.id, insee), invFetchRepere(insee)]).then(([a, b]) => {
      if (my !== invTok || !actif()) return; // réponse périmée ou vue quittée
      if (a.status === "rejected") { loadState = "error"; loadErr = a.reason.message; render(); return; }
      data = { loyer: a.value, res, repere: b.status === "fulfilled" ? b.value : null, repereErr: b.status === "rejected" ? b.reason.message : "" };
      loadState = "ok";
      if (!nom) {
        const lib = a.value && a.value.LIBGEO;
        if (lib) { nom = lib; $i("invCom").value = lib; }
      }
      render();
      if (!S.surf && !surfSignalee) { surfSignalee = true; verifie("invSurf"); } // premier calcul impossible : surface manquante
    });
  }

  // --- champs ---
  const bind = (id, fn, evt = "input") => $i(id).addEventListener(evt, () => { fn($i(id).value); sync(); });
  const refresh = () => { if (loadState === "ok") render(); };
  bind("invAdr", v => { S.adresse = v.trim(); });
  bind("invSurf", v => { const n = invPos(v); S.surf = n || null; refresh(); });
  bind("invPrix", v => { const n = invPos(v); S.prix = n || null; refresh(); });
  bind("invFrais", v => { const n = invPos(v); S.frais = n != null && n <= 30 ? n : INV_FRAIS_DEFAUT; refresh(); });
  bind("invTrav", v => { S.travaux = invPos(v); refresh(); });
  bind("invChg", v => { S.charges = invPos(v); refresh(); });
  bind("invTaxe", v => { S.taxe = invPos(v); refresh(); });
  bind("invEtiq", v => { S.etiq = v; refresh(); }, "change");
  bind("invType", v => { S.type = v === "M" ? "M" : "A"; load(); }, "change");
  bind("invPieces", v => { S.pieces = v ? Number(v) : null; load(); }, "change");

  // --- erreurs inline : au blur seulement (pas de message pendant la frappe), effacées dès la correction (js/formulaires.js) ---
  let comTouche = false, surfSignalee = false;
  const brut = () => ({ texte: $i("invCom").value, resolue: !!S.insee, enAttente: !!nom && !S.insee, touche: comTouche, surf: $i("invSurf").value,
    prix: $i("invPrix").value, frais: $i("invFrais").value, travaux: $i("invTrav").value, charges: $i("invChg").value, taxe: $i("invTaxe").value });
  const verifie = id => { const e = invErreurs(brut()).find(x => x.champ === id); formErreurChamp($i(id), e ? e.message : null); };
  ["invSurf", "invPrix", "invFrais", "invTrav", "invChg", "invTaxe"].forEach(id => $i(id).addEventListener("blur", () => verifie(id)));
  $i("invCom").addEventListener("input", () => { comTouche = true; });
  $i("invCom").addEventListener("blur", () => setTimeout(() => { if (actif()) verifie("invCom"); }, 200)); // après le choix éventuel d'une proposition

  // --- commune : autocomplétion accessible (combobox + listbox) ---
  const com = $i("invCom"), list = $i("invComList"), msg = $i("invComMsg"), arrBox = $i("invArr"), arrSel = $i("invArrSel");
  let opts = [], active = -1, timer = null;
  const closeList = () => { list.hidden = true; list.innerHTML = ""; com.setAttribute("aria-expanded", "false"); com.removeAttribute("aria-activedescendant"); opts = []; active = -1; };
  const setActive = i => {
    active = i;
    [...list.children].forEach((li, k) => li.setAttribute("aria-selected", k === i ? "true" : "false"));
    if (i >= 0) {
      com.setAttribute("aria-activedescendant", "invOpt" + i);
      const li = list.children[i]; if (li && li.scrollIntoView) li.scrollIntoView({ block: "nearest" });
    } else com.removeAttribute("aria-activedescendant");
  };
  async function choisir(c) {
    closeList(); formErreurChamp(com, null);
    nom = c.nom; com.value = c.nom; S.insee = c.code; arrBox.hidden = true;
    if (INV_PLM.includes(c.code)) {
      S.insee = ""; msg.textContent = "Chargement des arrondissements…";
      try {
        const arr = await invArrondissements(c.code);
        if (!actif() || com.value !== c.nom) return; // vue quittée ou choix modifié : rien à écrire ni à focaliser
        arrSel.innerHTML = `<option value="">Choisir un arrondissement</option>` + arr.map(a => `<option value="${invEsc(a.code)}">${invEsc(a.nom)}</option>`).join("");
        arrBox.hidden = false; msg.textContent = ""; arrSel.focus();
      } catch (e) {
        if (!actif()) return;
        msg.textContent = "Arrondissements indisponibles (" + e.message + ").";
        invRetry(msg, () => choisir(c));
      }
      sync(); load(); return;
    }
    msg.textContent = ""; sync(); load();
  }
  arrSel.addEventListener("change", () => {
    const o = arrSel.selectedOptions[0];
    S.insee = arrSel.value; nom = arrSel.value ? o.textContent : ""; if (nom) com.value = nom;
    sync(); load();
  });
  async function suggere() {
    const my = ++invGeoTok, t = com.value.trim();
    if (t.length < 2) { closeList(); return; }
    let res;
    try { res = await invGeoSearch(t); } catch (e) { if (my === invGeoTok) { msg.textContent = "Recherche de commune indisponible (" + e.message + ")."; } return; }
    if (my !== invGeoTok || !actif() || document.activeElement !== com) return; // périmé, vue quittée ou champ quitté
    msg.textContent = res.length ? `${res.length} commune${res.length > 1 ? "s" : ""} proposée${res.length > 1 ? "s" : ""}.` : "Aucune commune trouvée.";
    opts = res;
    list.innerHTML = res.map((c, i) => `<li id="invOpt${i}" role="option" aria-selected="false" data-i="${i}">${invEsc(c.nom)} <span class="hint">${invEsc((c.codesPostaux || [])[0] || "")} · ${invEsc(c.codeDepartement || invDepartement(c.code))}</span></li>`).join("");
    list.hidden = !res.length; com.setAttribute("aria-expanded", res.length ? "true" : "false"); active = -1;
  }
  com.addEventListener("input", () => {
    // Texte modifié : la commune précédente n'est plus valide tant qu'une proposition n'est pas choisie.
    if (S.insee && com.value !== nom) { S.insee = ""; nom = ""; data = null; loadState = "idle"; arrBox.hidden = true; sync(); render(); }
    clearTimeout(timer); timer = setTimeout(suggere, 250);
  });
  com.addEventListener("keydown", e => {
    if (e.key === "ArrowDown" && opts.length) { e.preventDefault(); setActive((active + 1) % opts.length); }
    else if (e.key === "ArrowUp" && opts.length) { e.preventDefault(); setActive((active - 1 + opts.length) % opts.length); }
    else if (e.key === "Enter" && opts.length) { e.preventDefault(); choisir(opts[active >= 0 ? active : 0]); }
    else if (e.key === "Escape") closeList();
  });
  com.addEventListener("blur", () => { clearTimeout(timer); ++invGeoTok; setTimeout(closeList, 150); });
  list.addEventListener("mousedown", e => { // mousedown : avant le blur du champ
    const li = e.target.closest("li[data-i]");
    if (li) { e.preventDefault(); choisir(opts[Number(li.dataset.i)]); }
  });

  // État initial : commune pré-remplie par l'URL (le libellé arrive avec les loyers), arrondissement à choisir pour PLM.
  if (INV_PLM.includes(S.insee)) {
    const parent = S.insee; S.insee = "";
    const nomParent = { "75056": "Paris", "69123": "Lyon", "13055": "Marseille" }[parent];
    com.value = nomParent; nom = nomParent;
    choisir({ code: parent, nom: nomParent });
  } else {
    render();
    if (S.insee) load();
  }
  com.setAttribute("aria-describedby", "invComMsg");
  const titre = $i("invTitle");
  if (titre) titre.focus({ preventScroll: false });
}

if (typeof module !== "undefined") {
  module.exports = {
    INV_RES, INV_FRAIS_DEFAUT, invVueActive, INV_MENTIONS, invNum, invResource, invDepartement, invParseQuery, invBuildQuery, invHash,
    invNormLoyer, invLoyer, invFiabilite, invRendements, invRendementSurPrix, invPrixRepere, invCalcul, invAlerteLocation, invErreurs,
  };
}
