// ---------------------------------------------------------------------------
// Verdict d'annonce : prix de l'annonce (lu dans le texte collé ou saisi) comparé à la fourchette de l'estimation unifiée
// (moteur estMoteur de js/estimer.js, éventuellement ajusté selon l'étiquette DPE), avec rappel des signaux déjà calculés
// (location interdite, recalcul 2026, validité du DPE). Le prix ne quitte jamais le navigateur (mémoire, hash de #/estimer).
// Partie « pure » testable sous Node (tests/verdict.test.js) ; partie DOM active dans le navigateur. Noms préfixés verdict / vd / Vd.
// Dépend de : estimer.js (estBuildHash, estChoisirAjustement, estGroupes*, estAppliquerAjustement, estGroupeEtiq, estLirePrix),
// parse.js (parseAnnonce), rules.js (rentalStatus, avant2026, dpeValidity), valeurverte.js (fetchDpeRayon, valeurVerte, vvKey, vvCache).
// Chargé après estimer.js.
// ---------------------------------------------------------------------------

const vdDeps = typeof module !== "undefined"
  ? { ...require("./estimer.js"), ...require("./parse.js"), ...require("./rules.js") } : null;
const vdFn = name => vdDeps ? vdDeps[name] : globalThis[name]; // fonctions déclarées des autres scripts : propriétés de window

const VD_M2_MIN = 300, VD_M2_MAX = 30000; // bornes du prix au m² des ventes DVF retenues (toSales, js/market.js)
const VD_SURF_TOL = 0.15;                 // surface de l'annonce à ±15 % de celle du DPE (arrondis, Carrez / habitable)

const vdEsc = s => String(s ?? "").replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const vdEur = v => v == null || !Number.isFinite(v) ? "–" : Math.round(v).toLocaleString("fr-FR") + " €";
const vdEurK = v => v == null || !Number.isFinite(v) ? "–" : v >= 1e6 ? (v / 1e6).toLocaleString("fr-FR", { maximumFractionDigits: 2 }) + " M€"
  : Math.round(v / 1000).toLocaleString("fr-FR") + " k€";
const vdPct = v => Math.abs(v) < 0.05 ? "0 %" : (v >= 0 ? "+" : "−") + Math.abs(v).toLocaleString("fr-FR", { maximumFractionDigits: 1 }) + " %";
const vdNoteEtiq = () => (vdDeps ? vdDeps.EST_NOTE_ETIQ : typeof EST_NOTE_ETIQ !== "undefined" ? EST_NOTE_ETIQ : "") || "";
const vdMinVv = () => (vdDeps ? vdDeps.EST_VV_MIN : typeof EST_VV_MIN !== "undefined" ? EST_VV_MIN : null) || 20;

// ---- Calcul du verdict ----
// prix : prix de l'annonce (€) ; surf : surface (m²) ; est : { valeur, bas, haut } (estimation retenue : de base ou ajustée).
// → { statut: "ok" | "aberrant" | "impossible", prix, m2, ecart (% vs estimation centrale), position: "sous" | "dans" | "dessus", message }
// « aberrant » : prix au m² hors des bornes des ventes DVF (300 – 30 000 €/m²) : pas de positionnement, le prix ou la surface est
// probablement faux (loyer, prix d'un lot, surface du terrain…).
function verdictCalcul(prix, surf, est) {
  const p = Number(prix), s = Number(surf);
  if (!(p > 0) || !Number.isFinite(p)) return { statut: "impossible", message: "Prix de l'annonce inconnu." };
  if (!(s > 0) || !Number.isFinite(s)) return { statut: "impossible", prix: p, message: "Surface du bien inconnue : prix au m² incalculable." };
  const m2 = p / s;
  if (m2 < VD_M2_MIN || m2 > VD_M2_MAX)
    return { statut: "aberrant", prix: p, m2, message: `Prix au m² de l'annonce (${vdEur(m2)}/m²) hors des bornes des ventes DVF retenues (${vdEur(VD_M2_MIN)} à ${vdEur(VD_M2_MAX)}/m²) : vérifiez le prix et la surface.` };
  const v = est && Number(est.valeur), b = est && Number(est.bas), h = est && Number(est.haut);
  if (!(v > 0) || !Number.isFinite(v)) return { statut: "impossible", prix: p, m2, message: "Estimation indisponible : pas de comparaison possible." };
  const bas = Number.isFinite(b) && b > 0 ? Math.min(b, v) : v, haut = Number.isFinite(h) && h > 0 ? Math.max(h, v) : v;
  const ecart = (p / v - 1) * 100;
  const position = p < bas ? "sous" : p > haut ? "dessus" : "dans";
  return { statut: "ok", prix: p, m2, ecart, position, bas, haut, valeur: v,
    ecartBorne: position === "sous" ? (p / bas - 1) * 100 : position === "dessus" ? (p / haut - 1) * 100 : 0, message: "" };
}

// ---- Prix lu dans l'annonce collée (formulaire de recherche) ----
// texte : annonce collée ; r : ligne ADEME de la fiche. Le prix n'est proposé d'office que si l'annonce ne contredit pas la fiche :
// type de bien, surface à ±15 %, étiquette (actuelle ou d'avant le recalcul 2026) quand l'annonce les indique.
// → { prix, net, compare, coherent, raisons: [texte] } ; prix : prix affiché (FAI de préférence) ; net : prix net vendeur s'il est cité ;
// compare : prix à comparer aux ventes DVF (le net vendeur s'il est connu : DVF exclut en général les honoraires à la charge de
// l'acquéreur), null si aucun prix lu.
function verdictPrixAnnonce(texte, r) {
  const parse = vdFn("parseAnnonce");
  const v = String(texte || "").trim() && typeof parse === "function" ? parse(texte).values : {};
  const prix = v.prix ? Number(v.prix) : null, net = v.prixNet && prix ? Number(v.prixNet) : null;
  const raisons = [];
  if (prix && r) {
    const t = String(r.type_batiment || "").toLowerCase();
    if (v.type && (t === "maison" || t === "appartement") && v.type !== t) raisons.push(`l'annonce décrit un${v.type === "maison" ? "e maison" : " appartement"}`);
    const sa = Number(v.surf), sd = Number(r.surface_habitable_logement);
    if (sa > 0 && sd > 0 && Math.abs(sa - sd) / sd > VD_SURF_TOL) raisons.push(`surface de l'annonce ${sa.toLocaleString("fr-FR")} m² contre ${sd.toLocaleString("fr-FR")} m² au DPE`);
    const e = String(r.etiquette_dpe || "").toUpperCase(), av = r._avant && r._avant.etiq;
    let avant = null;
    try { const a = vdFn("avant2026") && vdFn("avant2026")(r); avant = a && a.etiq; } catch { /* données incomplètes */ }
    if (v.etiq && e && v.etiq !== e && v.etiq !== av && v.etiq !== avant) raisons.push(`étiquette ${v.etiq} dans l'annonce, ${e} au DPE`);
  }
  const p = prix > 0 ? prix : null, n = p && net > 0 && net < p ? net : null;
  return { prix: p, net: n, compare: n || p, coherent: !!p && !raisons.length, raisons };
}

// ---- Signaux déjà calculés ailleurs (règles de location, recalcul 2026, validité) ----
// → [{ niveau: "red" | "orange" | "grey", texte }]
function verdictSignaux({ etiq, dep, r, today = new Date() } = {}) {
  const out = [];
  const rental = vdFn("rentalStatus"), av26 = vdFn("avant2026"), valid = vdFn("dpeValidity");
  const e = String(etiq || (r && r.etiquette_dpe) || "").trim().toUpperCase();
  if (/^[A-G]$/.test(e) && typeof rental === "function") {
    const l = rental(e, dep || (r && r.code_departement_ban), today);
    if (l.level === "interdit") out.push({ niveau: "red", texte: `${l.label} (étiquette ${e}) : bien à rénover avant toute mise en location.` });
    else if (l.level === "bientot") out.push({ niveau: "orange", texte: `${l.label} (étiquette ${e}) : à intégrer au budget si le bien doit être loué.` });
    if (e === "F" || e === "G") out.push({ niveau: "orange", texte: "Passoire énergétique (F ou G) : loyers gelés, travaux de rénovation à prévoir." });
  }
  if (r && typeof av26 === "function") {
    let a = null;
    try { a = av26(r); } catch { /* données incomplètes */ }
    const cur = String(r.etiquette_dpe || "").toUpperCase();
    if (a && a.etiq && cur && a.etiq !== cur)
      out.push({ niveau: "grey", texte: `Étiquette recalculée en 2026 : ${a.etiq} avant le recalcul ADEME, ${cur} aujourd'hui (une annonce plus ancienne peut afficher ${a.etiq}).` });
  }
  if (r && typeof valid === "function") {
    const v = valid(r, today);
    if (v.valid === false) out.push({ niveau: "orange", texte: `DPE ${v.label.toLowerCase()} : un nouveau diagnostic est nécessaire pour vendre ou louer.` });
  }
  return out;
}

// ---- Lien « Estimer ce bien » : #/estimer prérempli depuis une fiche ----
// r : ligne ADEME ; ll : [lat, lon] ou null ; opts : { R, prix, adj (false : ajustement DPE désactivé), vv ("r" | "c" : source de la
// valeur verte appliquée sur la fiche, pour qu'Estimer applique la même) }. Surface hors 9 – 5 000 m² : non transmise (à saisir).
function verdictLienEstimer(r, ll, opts = {}) {
  const build = vdFn("estBuildHash");
  const sd = Number(r && r.surface_habitable_logement);
  const e = String((r && r.etiquette_dpe) || "").trim().toUpperCase();
  const p = {
    adresse: String((r && r.adresse_ban) || "").slice(0, 200),
    lat: ll && Number.isFinite(ll[0]) ? ll[0] : null, lon: ll && Number.isFinite(ll[1]) ? ll[1] : null,
    insee: /^[0-9AB]{5}$/i.test(String((r && r.code_insee_ban) || "")) ? String(r.code_insee_ban).toUpperCase() : "",
    type: r && r.type_batiment === "maison" ? "M" : "A",
    surf: sd >= 9 && sd <= 5000 ? Math.round(sd * 100) / 100 : null, pieces: null,
    R: [150, 300, 500, 1000].includes(Number(opts.R)) ? Number(opts.R) : 300, excl: [],
    etiq: /^[A-G]$/.test(e) ? e : "", prix: Number(opts.prix) > 0 ? Math.round(Number(opts.prix)) : null, adj: opts.adj !== false,
    vv: opts.vv === "r" || opts.vv === "c" ? opts.vv : "",
  };
  return typeof build === "function" ? build(p) : "#/estimer";
}

// ---- Rendu (pur) ----
// Bloc « Ajustement selon l'étiquette DPE ». adj : estChoisirAjustement ; base : estCalcul ; opts : { appliquer, idChk, boutonRayon, etat }.
function verdictAjustementHtml(adj, base, opts = {}) {
  const { appliquer = true, idChk = "vdAdjChk", boutonRayon = false, etat = "" } = opts;
  const head = `<h4>Ajustement selon l'étiquette DPE</h4>`;
  if (etat === "chargement") return `${head}<p class="hint" role="status">Recherche de la valeur verte du secteur…</p>`;
  if (!adj) return "";
  let html = `${head}<p class="${adj.statut === "ok" ? "" : "hint"}">${vdEsc(adj.message)}</p>`;
  if (adj.motif) html += `<p class="hint vdsrc">${vdEsc(adj.motif)}</p>`;
  const ajuste = vdFn("estAppliquerAjustement") ? vdFn("estAppliquerAjustement")(base, adj) : null;
  if (adj.statut === "ok" && ajuste && ajuste.valeur != null) {
    html += `<p class="vdchk"><label><input type="checkbox" id="${vdEsc(idChk)}"${appliquer ? " checked" : ""}> Appliquer l'ajustement (${vdPct(adj.pct)})</label></p>
      <div class="kpi est vdadjkpi${appliquer ? "" : " off"}"><div class="k">Estimation ajustée selon l'étiquette ${vdEsc(adj.etiq)}</div>
        <div class="v">≈ ${vdEurK(ajuste.valeur)}</div>
        <div class="s">Fourchette : ${vdEurK(ajuste.bas)} – ${vdEurK(ajuste.haut)} · ${vdEur(ajuste.m2Med)}/m² (élargie de l'incertitude de l'ajustement)<br>Estimation de base ${vdEurK(base.valeur)} ${adj.pct < 0 ? "−" : "+"} ${vdEurK(Math.abs(ajuste.valeur - base.valeur))}${appliquer ? "" : " · <b>non appliqué</b>"}<br>Source : ${vdEsc(adj.source || (adj.code === "r" ? "ventes du rayon" : "agrégats de la commune"))}</div></div>`;
  }
  if (boutonRayon) html += `<p><button type="button" class="sec vdrayon">Calculer la valeur verte du rayon (requête ADEME volumineuse)</button></p>`;
  html += `<p class="hint">Rapport entre la médiane des ventes du groupe d'étiquettes du bien et celle de l'ensemble des ventes rattachées à un DPE, appliqué seulement si chaque groupe compte au moins ${vdMinVv()} ventes, si l'écart avec les ventes D–E est significatif et de signe cohérent, et si les prix sont actualisés. ${vdEsc(vdNoteEtiq())} Corrélation, pas causalité : l'écart reflète aussi l'âge, l'état et la localisation des biens.</p>`;
  return html;
}

// Résultat du verdict (sans le champ de saisie). v : verdictCalcul ; opts : { source, ajuste (bool), signaux, prixAffiche (prix FAI
// quand le prix comparé est le net vendeur) }.
function verdictResultatHtml(v, opts = {}) {
  const { source = "", ajuste = false, signaux = [], prixAffiche = null } = opts;
  const sig = signaux.length ? `<ul class="vdsig">${signaux.map(s => `<li class="note ${vdEsc(s.niveau)}">${vdEsc(s.texte)}</li>`).join("")}</ul>` : "";
  const mention = `<p class="hint vdmention">Comparaison indicative avec les ventes DVF voisines : ce n'est <b>pas une expertise</b>. Les prix DVF s'entendent en général hors honoraires d'agence à la charge de l'acquéreur : un prix affiché « FAI » (honoraires inclus) paraît donc un peu plus élevé. L'état du bien, l'étage, l'extérieur et les dépendances ne sont pas pris en compte.</p>`;
  if (!v || v.statut === "impossible") return `<p class="hint">${vdEsc(v ? v.message : "Saisissez le prix de l'annonce pour la comparer à l'estimation.")}</p>${sig}${v && v.prix ? mention : ""}`;
  if (v.statut === "aberrant") return `<p class="note orange">${vdEsc(v.message)}</p>${sig}`;
  const pos = { sous: ["Sous la fourchette", "blue"], dans: ["Dans la fourchette", "green"], dessus: ["Au-dessus de la fourchette", "orange"] }[v.position];
  const span = v.haut - v.bas, at = x => span > 0 ? Math.min(100, Math.max(0, x)) : 50;
  // Jauge : fourchette au centre (25 % – 75 % de la largeur), prix placé à l'échelle de la fourchette, borné aux extrémités.
  const xPrix = span > 0 ? at(25 + (v.prix - v.bas) / span * 50) : (v.position === "sous" ? 0 : v.position === "dessus" ? 100 : 50);
  return `<p class="vdpos ${pos[1]}"><b>${pos[0]}</b> de l'estimation${ajuste ? " ajustée selon l'étiquette DPE" : ""} : ${vdPct(v.ecart)} par rapport à l'estimation centrale${v.position !== "dans" ? ` (${vdPct(v.ecartBorne)} par rapport à la borne ${v.position === "sous" ? "basse" : "haute"})` : ""}.</p>
    <div class="vdgauge" aria-hidden="true"><span class="vdband"></span><span class="vdmark" style="left:${xPrix.toFixed(1)}%"></span></div>
    <dl class="kv vdkv">
      <dt>Prix ${prixAffiche ? "net vendeur" : "de l'annonce"}</dt><dd>${vdEur(v.prix)}${source ? ` <small>(${vdEsc(source)})</small>` : ""}, soit ${vdEur(v.m2)}/m²</dd>
      ${prixAffiche ? `<dt>Prix affiché (honoraires inclus)</dt><dd>${vdEur(prixAffiche)} : non comparé, les prix DVF excluant en général les honoraires à la charge de l'acquéreur</dd>` : ""}
      <dt>Estimation${ajuste ? " ajustée" : ""}</dt><dd>≈ ${vdEurK(v.valeur)} (fourchette ${vdEurK(v.bas)} – ${vdEurK(v.haut)})</dd>
    </dl>
    ${v.position === "sous" ? `<p class="hint">Un prix sous la fourchette peut signaler une bonne affaire, mais aussi des travaux, un défaut, une occupation ou une erreur de surface : à vérifier.</p>` : ""}
    ${Math.abs(v.ecart) > 50 ? `<p class="note orange">Écart très important : vérifiez que le prix et la surface portent sur le même bien (dépendances, terrain, lots).</p>` : ""}
    ${sig}${mention}`;
}

// ---------------------------------------------------------------------------
// Partie navigateur
// ---------------------------------------------------------------------------
const VdS = { communes: new Map(), prix: new Map(), adjOff: new Set(), tok: 0, marche: null, surVv: null }; // prix saisis et ajustements désactivés, par n° de DPE (mémoire seulement)
// Valeur verte du rayon arrivée en cache (événement émis par fetchDpeRayon, js/valeurverte.js).
if (typeof document !== "undefined") document.addEventListener("dpef:valeurverte", e => { if (VdS.surVv) VdS.surVv(e.detail && e.detail.cle); });

// Agrégats de la commune (fichier du site) → données ou null (absent, file://, erreur) ; promesse mémorisée sauf en cas d'échec.
function verdictCommune(insee) {
  const c = String(insee || "").trim().toUpperCase();
  if (!/^([0-9]{5}|2[AB][0-9]{3})$/.test(c)) return Promise.resolve(null);
  if (!VdS.communes.has(c)) {
    const dep = c.startsWith("97") ? c.slice(0, 3) : c.slice(0, 2);
    const p = fetch(`data/communes/${dep}/${c}.json`).then(r => r.status === 404 ? null : r.ok ? r.json() : Promise.reject(new Error("HTTP " + r.status)))
      .then(j => j && typeof j === "object" ? j : null);
    VdS.communes.set(c, p);
    p.catch(() => VdS.communes.delete(c));
  }
  return VdS.communes.get(c).catch(() => null);
}

// Ajustement DPE pour un bien. mode : "r" = valeur verte du rayon calculée (requête ADEME si besoin) ; "c" = commune seulement ;
// "" = rayon s'il est déjà en cache (js/valeurverte.js), sinon commune. Le choix final suit estChoisirAjustement (rayon seulement s'il
// est probant). ventes : ventes du moteur (type du bien, rayon R, prix sans déduction des dépendances).
// → { adj, rayonCalcule, rayonDispo (calcul du rayon possible mais non fait), rayonErr }
async function verdictChargerAjustement({ insee, type, ll, R, ventes, etiq, mode = "" }) {
  const g = estGroupeEtiq(etiq);
  if (!g) return { adj: estChoisirAjustement(etiq, null, null), rayonCalcule: false, rayonDispo: false };
  let rayon = null, rayonErr = null;
  const peutRayon = !!ll && typeof fetchDpeRayon === "function" && typeof valeurVerte === "function" && (ventes || []).length > 0;
  const enCache = peutRayon && typeof vvCache !== "undefined" && vvCache.has(vvKey(ll, R));
  if (peutRayon && mode !== "c" && (mode === "r" || enCache)) {
    try {
      const res = await fetchDpeRayon(ll, R);
      const vv = valeurVerte(ventes, res.index, res.matches);
      rayon = { groupes: estGroupesRayon(vv), source: `ventes du rayon de ${R} m${res.tronque ? ", DPE lus partiellement" : ""}` };
    } catch (e) { rayonErr = e; }
  }
  const data = await verdictCommune(insee);
  const commune = data ? { groupes: estGroupesCommune(data, type), source: `agrégats de la commune${data.nom ? " " + data.nom : ""}` } : null;
  return { adj: estChoisirAjustement(etiq, rayon, commune), rayonCalcule: !!rayon, rayonDispo: peutRayon && !rayon, rayonErr };
}

// Fiche (onglet Bien) : bouton « Estimer ce bien » dans la barre de liens, et rappel du prix lu dans l'annonce. Appelée par detail.js.
function verdictFicheBien(f) {
  const links = document.getElementById("dLinks");
  if (!links || !f || !f.r) return;
  const r = f.r, lu = verdictPrixAnnonce(document.getElementById("annonce")?.value, r);
  const prix = (VdS.prix.has(f.numero) ? VdS.prix.get(f.numero) : lu.coherent ? lu.compare : null);
  const R = Number(document.getElementById("mkRadius")?.value) || 300;
  document.getElementById("vdLu")?.remove();
  const sd = Number(r.surface_habitable_logement), surfOk = sd >= 9 && sd <= 5000;
  links.insertAdjacentHTML("afterbegin", `<a class="vdestimer" href="${vdEsc(verdictLienEstimer(r, f.ll, { R, prix }))}"${surfOk ? "" : ` title="Surface du DPE hors de 9 à 5 000 m² : à saisir dans Estimer"`}>📐 Estimer ce bien${surfOk ? "" : " (surface à saisir)"}</a>`);
  // Au clic : rayon de l'onglet Marché, prix, choix d'ajustement et source de la valeur verte à jour (même chiffre que l'onglet Marché).
  links.querySelector(".vdestimer").addEventListener("click", e => {
    const m = VdS.marche && VdS.marche.numero === f.numero ? VdS.marche : null;
    e.currentTarget.href = verdictLienEstimer(r, f.ll, { R: Number(document.getElementById("mkRadius")?.value) || 300,
      prix: VdS.prix.has(f.numero) ? VdS.prix.get(f.numero) : lu.coherent ? lu.compare : null, adj: !VdS.adjOff.has(f.numero), vv: m ? m.vv() : "" });
  });
  if (lu.prix) links.insertAdjacentHTML("afterend", `<p class="hint vdlu" id="vdLu">${lu.coherent
    ? `Prix lu dans l'annonce collée : <b>${vdEur(lu.prix)}</b>${lu.net ? ` (net vendeur : ${vdEur(lu.net)}, retenu pour la comparaison)` : ""}. Verdict dans l'onglet Marché.`
    : `Un prix (${vdEur(lu.prix)}) a été lu dans l'annonce collée, mais elle ne semble pas décrire ce bien (${vdEsc(lu.raisons.join(" ; "))}) : il n'est pas repris.`}</p>`);
}

// Fiche (onglet Marché) : estimation unifiée → ajustement DPE et verdict. Appelée par renderMarket (js/market.js).
// ctx : { r, ll, R, ventes (moteur), calc (estCalcul), numero, el }
function verdictFicheMarche(ctx) {
  const { r, ll, R, ventes, calc, numero, el } = ctx;
  if (!el) return;
  const tok = ++VdS.tok, insee = r.code_insee_ban, type = r.type_batiment === "maison" ? "M" : "A", etiq = String(r.etiquette_dpe || "").toUpperCase();
  const lu = verdictPrixAnnonce(document.getElementById("annonce")?.value, r);
  const saisi = VdS.prix.has(numero);
  const st = { prix: saisi ? VdS.prix.get(numero) : lu.coherent ? lu.compare : null,
    source: saisi ? "saisi" : lu.coherent ? (lu.net ? "net vendeur lu dans l'annonce" : "lu dans l'annonce") : "",
    prixAffiche: !saisi && lu.coherent && lu.net ? lu.prix : null, adj: null, rayonDispo: false, rayonCalcule: false, chargement: true, publie: calc.valeur };
  // Source de la valeur verte à transmettre à Estimer (même ajustement) : r si celle du rayon a été calculée, sinon c.
  VdS.marche = { numero, vv: () => st.chargement ? "" : st.rayonCalcule ? "r" : "c" };
  el.innerHTML = `<h3 id="mkVdTitle">Verdict d'annonce</h3>
    <div class="vdadj" id="mkVdAdj"></div>
    <div class="vdin"><label for="mkVdPrix">Prix de l'annonce (reste dans votre navigateur)</label>
      <input id="mkVdPrix" type="text" inputmode="decimal" autocomplete="off" placeholder="ex. 245 000 €" value="${st.prix ? vdEsc(st.prix.toLocaleString("fr-FR") + " €") : ""}"></div>
    <div id="mkVdRes" aria-live="polite"></div>
    <p><a class="btnlink" id="mkVdEst" href="#/estimer">Détail dans Estimer : comparables, ajustement, avis de valeur →</a></p>`;
  const actif = () => tok === VdS.tok && el.isConnected;
  const appliquer = () => !VdS.adjOff.has(numero);
  const rendre = () => {
    if (!actif()) return;
    const ajuste = st.adj && appliquer() ? estAppliquerAjustement(calc, st.adj) : null;
    const box = el.querySelector("#mkVdAdj");
    const focus = document.activeElement && document.activeElement.id === "mkVdAdjChk";
    box.innerHTML = verdictAjustementHtml(st.adj, calc, { appliquer: appliquer(), idChk: "mkVdAdjChk", boutonRayon: st.rayonDispo && st.adj && !!st.adj.groupe, etat: st.chargement ? "chargement" : "" });
    if (focus) box.querySelector("#mkVdAdjChk")?.focus();
    const v = st.prix ? verdictCalcul(st.prix, r.surface_habitable_logement, ajuste || calc) : null;
    el.querySelector("#mkVdRes").innerHTML = (st.illisible ? `<p class="hint">Prix illisible (exemples : 245 000, 245 k€, 1,2 M€).</p>` : "")
      + verdictResultatHtml(v, { source: st.source, ajuste: !!ajuste, prixAffiche: st.prixAffiche, signaux: verdictSignaux({ etiq, dep: r.code_departement_ban, r }) });
    el.querySelector("#mkVdEst").href = verdictLienEstimer(r, ll, { R, prix: st.prix, adj: appliquer(), vv: VdS.marche.vv() });
    publier(ajuste);
  };
  // Valeur retenue (ajustée si l'ajustement est appliqué) publiée partout : bandeau de la fiche (repris par les favoris) et rendement.
  const publier = ajuste => {
    if (st.chargement) return;
    const val = ajuste && ajuste.valeur != null ? ajuste.valeur : calc.valeur, est = document.getElementById("dEstim");
    if (est) est.textContent = val != null ? `estimation ≈ ${vdEurK(val)}${ajuste ? ` (ajustée DPE ${etiq})` : ""}` : "";
    if (val !== st.publie && typeof renderRendementFiche === "function") {
      const box = document.getElementById("dRendement");
      try { renderRendementFiche({ r, surf: r.surface_habitable_logement, estimation: val, el: box }); }
      catch (err) { console.error("#dRendement", err); }
    }
    st.publie = val;
  };
  const charger = mode => {
    st.chargement = true; rendre();
    verdictChargerAjustement({ insee, type, ll, R, ventes, etiq, mode }).then(x => {
      if (!actif()) return;
      Object.assign(st, { adj: x.adj, rayonDispo: x.rayonDispo, rayonCalcule: x.rayonCalcule, chargement: false }); rendre();
    }, err => { console.error("verdict", err); if (actif()) { st.chargement = false; rendre(); } });
  };
  // Valeur verte du rayon calculée ailleurs (bloc « Effet de l'étiquette », vue Estimer) : on la reprend aussitôt.
  VdS.surVv = cle => { if (actif() && !st.chargement && !st.rayonCalcule && ll && cle === vvKey(ll, R)) charger(""); };
  el.querySelector("#mkVdPrix").addEventListener("input", e => {
    const p = estLirePrix(e.target.value), vide = !e.target.value.trim();
    st.illisible = !p && !vide;
    e.target.setAttribute("aria-invalid", st.illisible ? "true" : "false");
    if (p) { VdS.prix.set(numero, p); st.prix = p; st.source = "saisi"; }
    else { VdS.prix.set(numero, null); st.prix = null; st.source = ""; } // effacé ou illisible : le prix de l'annonce n'est pas repris
    rendre();
  });
  el.addEventListener("change", e => {
    if (e.target.id !== "mkVdAdjChk") return;
    if (e.target.checked) VdS.adjOff.delete(numero); else VdS.adjOff.add(numero);
    rendre();
  });
  el.addEventListener("click", e => { if (e.target.closest(".vdrayon")) charger("r"); });
  charger("");
}

if (typeof module !== "undefined") module.exports = { verdictCalcul, verdictPrixAnnonce, verdictSignaux, verdictLienEstimer, verdictAjustementHtml,
  verdictResultatHtml, VD_M2_MIN, VD_M2_MAX };
