// Champs nécessaires au recalcul 2026 (ajoutés à FIELDS à l'exécution si core.js ne les contient pas).
const SEARCH_SELECT = [...new Set([...FIELDS, "conso_5_usages_par_m2_ef", "date_derniere_modification_dpe", "classe_altitude", "zone_climatique"])];

// num() de core.js ne gère pas la virgule décimale (« 123,5 » dans un hash) : rulesNum la normalise (et renvoie null si NaN).
const numFr = v => rulesNum(v);

// Coefficient électricité 2,3 → 1,9 : l'API publie l'EP recalculée ; l'annonce peut afficher l'ancienne valeur (≥ EP actuelle,
// jusqu'à 2,3/1,9 fois). Plage de requête : [(conso − tol − 0,5) × 1,9/2,3 ; conso + tol + 0,5], filtrée ensuite par rowMatchesForm.
function consoRange(conso, tol) {
  const t = Math.abs(tol ?? 0);
  return [Math.floor((conso - t - 0.5) * 1.9 / 2.3), Math.round((conso + t + 0.5) * 100) / 100];
}
// Faut-il filtrer côté client les lignes renvoyées par l'API ?
const needsClientFilter = d => !d.numero && (numFr(d.conso) != null || !!d.etiq);

function buildParams(d) {
  const p = new URLSearchParams({ size: MAX, select: SEARCH_SELECT.join(","), sort: "-date_etablissement_dpe" });
  // Champs optionnels : une recherche enregistrée (favCleanSearch) n'a que les champs non vides → undefined, jamais "".
  const has = v => v != null && v !== "";
  if (has(d.numero)) { p.set("numero_dpe_eq", String(d.numero).trim().toUpperCase()); return p; }

  const loc = String(d.loc ?? "").split(/[,;\s]+/).filter(Boolean);
  if (!loc.length) throw new Error("Indiquez un code postal ou un département.");
  if (loc.every(x => /^\d{5}$/.test(x))) p.set("code_postal_ban_in", loc.join(","));
  else if (loc.length === 1 && /^(\d{2,3}|2[AB])$/i.test(loc[0])) p.set("code_departement_ban_eq", loc[0].toUpperCase());
  else throw new Error("Localisation : codes postaux à 5 chiffres ou un numéro de département.");

  const range = (field, v, tol) => {
    if (v == null) return;
    const t = Math.abs(tol ?? 0);
    p.set(field + "_gte", v - t); p.set(field + "_lte", v + t);
  };
  if (numFr(d.conso) != null) {
    const [lo, hi] = consoRange(numFr(d.conso), numFr(d.consoTol));
    p.set("conso_5_usages_par_m2_ep_gte", lo); p.set("conso_5_usages_par_m2_ep_lte", hi);
  }
  range("emission_ges_5_usages_par_m2", numFr(d.ges), numFr(d.gesTol));
  range("surface_habitable_logement", numFr(d.surf), numFr(d.surfTol));
  if (has(d.etiq)) { // l'étiquette actuelle peut être jusqu'à 2 classes meilleures que celle de l'annonce (avant recalcul 2026)
    const i = RULES_LETTRES.indexOf(String(d.etiq).toUpperCase());
    if (i >= 0) p.set("etiquette_dpe_in", RULES_LETTRES.slice(Math.max(0, i - 2), i + 1).split("").join(","));
  }
  if (has(d.etiqGes)) p.set("etiquette_ges_eq", d.etiqGes);
  if (has(d.type)) p.set("type_batiment_eq", d.type);
  if (has(d.etage)) p.set("numero_etage_appartement_eq", d.etage);
  if (has(d.anMin)) p.set("annee_construction_gte", d.anMin);
  if (has(d.anMax)) p.set("annee_construction_lte", d.anMax);
  if (has(d.coutMin)) p.set("cout_total_5_usages_gte", d.coutMin);
  if (has(d.coutMax)) p.set("cout_total_5_usages_lte", d.coutMax);
  if (has(d.dateMin)) p.set("date_etablissement_dpe_gte", d.dateMin);
  if (has(d.dateMax)) p.set("date_etablissement_dpe_lte", d.dateMax);
  return p;
}

// ---------------------------------------------------------------------------
// Formulaire : champs, mode simple / expert, remplissage depuis une annonce
// ---------------------------------------------------------------------------
const form = $("#f");
const MODE_KEY = "dpe-finder-mode";
const ADV_KEYS = ["numero", "etiq", "etiqGes", "coutMin", "coutMax", "etage", "anMin", "anMax", "dateMin", "dateMax"];
const TOL_KEYS = ["consoTol", "gesTol", "surfTol"];
const FIELD_LABELS = { numero:"n° de DPE", loc:"localisation", conso:"consommation", ges:"GES", surf:"surface", type:"type de bien",
  etiq:"étiquette DPE", etiqGes:"étiquette GES", coutMin:"coût min", coutMax:"coût max", anMin:"année min", anMax:"année max" };
const EXAMPLE = { loc:"69003", conso:"531", ges:"21", surf:"32.5", type:"appartement" }; // 1 DPE réel (Lyon 3e), vérifié sur l'API

const formData = () => Object.fromEntries(new FormData(form));

function fillForm(values) {
  const annonce = $("#annonce").value;
  form.reset();
  $("#annonce").value = annonce;
  for (const [k, v] of Object.entries(values)) if (form.elements[k] && v != null) form.elements[k].value = v;
  syncMode();
}

function advancedActive() {
  const d = formData();
  return ADV_KEYS.some(k => d[k]) || TOL_KEYS.some(k => d[k] !== form.elements[k].defaultValue);
}
let prefMode = "simple"; // préférence de l'utilisateur ; le mode affiché peut être forcé par l'URL
function setMode(mode, persist = true, forced = false) {
  if (!forced) prefMode = mode;
  document.body.dataset.mode = mode;
  $$(".seg").forEach(b => b.setAttribute("aria-pressed", String(b.dataset.mode === mode)));
  if (persist) try { localStorage.setItem(MODE_KEY, mode); } catch {}
  $("#advNote").hidden = !(mode === "simple" && advancedActive());
}
// Un critère avancé renseigné (URL, annonce) force l'affichage expert, sans changer la préférence mémorisée.
const syncMode = () => advancedActive() ? setMode("expert", false, true) : setMode(prefMode, false);

function initMode() {
  let m = "simple";
  try { m = localStorage.getItem(MODE_KEY) === "expert" ? "expert" : "simple"; } catch {}
  setMode(m, false);
  $$(".seg").forEach(b => b.addEventListener("click", () => setMode(b.dataset.mode)));
}

function highlight(el) {
  el.classList.add("filled");
  setTimeout(() => el.classList.remove("filled"), 2500);
}
function fillFromAnnonce() {
  const text = $("#annonce").value.trim(), msg = $("#annonceMsg");
  if (!text) { msg.textContent = "Collez d'abord le texte de l'annonce."; return; }
  const { values, found } = parseAnnonce(text);
  const keys = found.filter(k => form.elements[k]);
  // Repartir de zéro : les critères d'une annonce précédente ne doivent pas rester appliqués.
  const oldLoc = form.elements.loc.value, keepLoc = !keys.includes("loc") && oldLoc;
  for (const k of ["conso", "ges", "surf", "loc", "type", "etiq", "etiqGes", "coutMin", "coutMax", "numero", "anMin", "anMax"])
    if (form.elements[k]) form.elements[k].value = "";
  for (const k of TOL_KEYS) form.elements[k].value = form.elements[k].defaultValue;
  if (keepLoc) form.elements.loc.value = oldLoc;
  keys.forEach(k => { form.elements[k].value = values[k]; highlight(form.elements[k]); });
  syncMode();
  const s = keys.length > 1 ? "s" : "";
  msg.textContent = keys.length
    ? `${keys.length} champ${s} détecté${s} : ${keys.map(k => FIELD_LABELS[k] || k).join(", ")} — vérifiez.${keepLoc ? ` Localisation conservée (${oldLoc}) : l'annonce n'en indique pas.` : ""}`
    : "Aucune information reconnue dans ce texte. Saisissez les valeurs à la main.";
}

// ---------------------------------------------------------------------------
// État de la recherche et requêtes
// ---------------------------------------------------------------------------
const S = { d:null, rows:[], total:0, next:null, dropped:0, filtered:false, listHash:null, note:"", sort:{ key:"conf", dir:-1 }, sel:null, best:null, token:0, dScore:null };

async function fetchJson(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`API ADEME : HTTP ${res.status}`);
  return res.json();
}
function setStatus(text, actions = []) {
  $("#status").textContent = text;
  const box = $("#actions"); box.innerHTML = "";
  for (const [label, fn] of actions) {
    const b = document.createElement("button");
    b.type = "button"; b.className = "sec"; b.textContent = label; b.addEventListener("click", fn);
    box.appendChild(b);
  }
}
const busy = on => { $("#go").disabled = on; };
const busyNow = () => $("#go").disabled;

// Données dérivées (score, confiance, location, validité) calculées une fois par ligne.
// d : formulaire d'origine saisi par l'utilisateur (pas le formulaire élargi), pour que étiquette/coût comptent.
function prep(rows, d) {
  const n = countCriteria(d);
  for (const r of rows) {
    r._s = scoreDpe(r, d);
    r._conf = confidence(r._s, n);
    r._small = smallSurfaceNotice(r);
    r._loc = rentalStatus(r.etiquette_dpe, r.code_departement_ban);
    r._val = dpeValidity(r);
    r._via = matchInfo(r, d).via;
    r._avant = r._via === "avant2026" ? avant2026(r) : null;
  }
}
function pickBest() {
  const top = S.rows.reduce((b, r) => (r._s ?? -1) > (b?._s ?? -1) ? r : b, null);
  const sc = S.rows.map(r => r._s ?? -1).sort((a, b) => b - a);
  const unique = sc.length < 2 || sc[0] > sc[1];
  S.best = top && unique && ["probable", "tres-probable"].includes(top._conf.level) ? top.numero_dpe : null;
}

// Mention « valeur de l'annonce = avant recalcul 2026 » quand le match vient de l'ancienne valeur (html ; "" sinon).
function avantNote(r) {
  const a = r._avant; if (!a) return "";
  return `valeur de l'annonce = avant recalcul 2026 (${a.ep} kWh/m²/an${a.etiq ? ", classe " + a.etiq : ""})`;
}

// Lit une page de l'API, filtre côté client (conso / étiquette d'avant 2026) et enchaîne les pages tant que la
// sélection retenue est maigre (≤ 6 pages). Retourne { results, total (API), next, dropped }, ou null si périmée.
const MIN_KEPT = 20, MAX_PAGES = 6;
async function fetchRows(url, d, token) {
  const filt = needsClientFilter(d), kept = [];
  let total = 0, next = null, dropped = 0;
  for (let page = 0; page < MAX_PAGES; page++) {
    const j = await fetchJson(url);
    if (token !== S.token) return null;
    total = j.total;
    for (const r of j.results) (filt && !rowMatchesForm(r, d) ? dropped++ : kept.push(r));
    next = j.results.length ? j.next || null : null;
    if (!filt || !next || kept.length >= MIN_KEPT) break;
    url = next;
  }
  return { results: kept, total, next, dropped };
}

function loadResults(j, d, listHash, note = "", dScore = d) {
  Object.assign(S, { d, dScore, rows:j.results, total:j.total, next:j.next, dropped:j.dropped, filtered:needsClientFilter(d),
    listHash, note, sel:null });
  prep(S.rows, dScore);
  pickBest();
  closeDetail(false);
  renderAll(true);
  if (typeof favSearchViewed === "function") favSearchViewed(listHash); // recherche enregistrée consultée : compteur remis à zéro
}

const widenNote = step => `Résultats trouvés en élargissant : ${step.desc}. `;

// opts : { dScore, note } — critères d'origine pour le score et message d'élargissement (rechargement d'une recherche élargie).
async function runSearch(d, listHash, opts = {}) {
  const token = ++S.token;
  let params;
  try { params = buildParams(d); } catch (err) { busy(false); setStatus(err.message); return; }
  busy(true); setStatus("Recherche en cours…");
  try {
    const j = await fetchRows(`${API}?${params}`, d, token);
    if (j && token === S.token) loadResults(j, d, listHash, opts.note || "", opts.dScore || d);
  } catch (err) {
    if (token === S.token) setStatus("Erreur : " + err.message, [["Réessayer", () => runSearch(d, listHash, opts)]]);
  } finally { if (token === S.token) busy(false); }
}

async function widen() {
  const dScore = S.dScore || S.d, plan = wideningPlan(dScore), token = ++S.token;
  busy(true);
  try {
    for (const [i, step] of plan.entries()) {
      setStatus(`Élargissement… étape ${i + 1}/${plan.length} : ${step.desc}`);
      const j = await fetchRows(`${API}?${buildParams(step.d)}`, step.d, token);
      if (!j) return;
      if (!j.results.length && !j.next) continue;
      const hash = Router.hashFor(dScore, { elargi: i + 1 }); // critères d'origine + étape : un rechargement score sur l'origine
      fillForm(step.d);
      history.replaceState(null, "", hash);
      loadResults(j, step.d, hash, widenNote(step), dScore);
      return;
    }
    setStatus("Aucun résultat, même après élargissement maximal. Vérifiez la localisation ou retirez des critères.");
  } catch (err) {
    if (token === S.token) setStatus("Erreur : " + err.message, [["Réessayer", widen]]);
  } finally { if (token === S.token) busy(false); }
}

async function loadMore() {
  const token = ++S.token;
  busy(true); setStatus("Chargement de résultats supplémentaires…");
  try {
    const j = await fetchRows(S.next, S.d, token);
    if (!j) return;
    prep(j.results, S.dScore || S.d);
    S.rows = S.rows.concat(j.results);
    S.next = j.next; S.dropped += j.dropped;
    pickBest();
    renderAll(false);
  } catch (err) {
    if (token === S.token) setStatus("Erreur : " + err.message, [["Réessayer", loadMore]]);
  } finally { if (token === S.token) busy(false); }
}

// ---------------------------------------------------------------------------
// Rendu : colonnes (en-têtes triables, cartes sur mobile), carte, statut
// ---------------------------------------------------------------------------
const rowLL = r => {
  if (!(r.coordonnee_cartographique_x_ban && r.coordonnee_cartographique_y_ban)) return null;
  const [lon, lat] = proj4("EPSG:2154", "EPSG:4326", [r.coordonnee_cartographique_x_ban, r.coordonnee_cartographique_y_ban]);
  return [lat, lon];
};
const complOf = r => [r.complement_adresse_logement, r.complement_adresse_batiment, r.nom_residence,
  r.numero_etage_appartement ? `étage ${r.numero_etage_appartement}` : ""].filter(Boolean).join(" · ");

const LOC_SHORT = { interdit:"Interdit", bientot:"Bientôt", ok:"Autorisé", inconnu:"?" };
const LOC_COLOR = { interdit:"red", bientot:"orange", ok:"green", inconnu:"grey" };
const LOC_RANK = { interdit:0, bientot:1, ok:2, inconnu:3 };
const locBadge = (r, full) => {
  const l = r._loc, c = LOC_COLOR[l.level] || "grey";
  return full ? `<div class="note ${c}"><b>${esc(l.label)}</b>${l.detail ? ` — ${esc(l.detail)}` : ""}</div>`
    : `<span class="bdg ${c}" title="${esc(l.label)}${l.detail ? " — " + esc(l.detail) : ""}">${LOC_SHORT[l.level] || "?"}<span class="sr"> : ${esc(l.label)}</span></span>`;
};
const smallBadge = (r, full) => {
  const n = r._small; if (!n) return "";
  return full ? `<div class="note orange"><b>${esc(n.label)}</b>${n.detail ? ` — ${esc(n.detail)}` : ""}</div>`
    : `<span class="bdg orange" title="${esc(n.label)}${n.detail ? " — " + esc(n.detail) : ""}">Révisable<span class="sr"> : ${esc(n.label)}</span></span>`;
};
const valBadge = (r, full) => {
  const v = r._val, c = v.valid === true ? "green" : v.valid === false ? "red" : "grey";
  return full ? `<div class="note ${c}"><b>${esc(v.label)}</b></div>`
    : `<span class="bdg ${c}" title="${esc(v.label)}">${v.valid === true ? "Valide" : v.valid === false ? "Expiré" : "?"}<span class="sr"> : ${esc(v.label)}</span></span>`;
};
const CONF_CLASS = { "tres-probable":"green", probable:"blue", faible:"orange" };
const confBadge = r => r._conf.level
  ? `<span class="bdg ${CONF_CLASS[r._conf.level]}" title="Score ${r._s}/100">${esc(r._conf.label)}<span class="sr"> (score ${r._s} sur 100)</span></span>`
  : `<span class="hint" title="Aucune valeur saisie à comparer">–</span>`;

// Année numérique de construction : année exacte, sinon 1re année de la période (« avant 1948 » → 1947).
function builtYear(r) {
  if (r.annee_construction) return Number(r.annee_construction) || null;
  const p = String(r.periode_construction || "");
  const y = p.match(/\d{4}/);
  if (!y) return null;
  return /avant/i.test(p) ? Number(y[0]) - 1 : Number(y[0]);
}
const COLS = [
  { k:"conf", h:"Confiance", get:r => r._s, cell:confBadge },
  { k:"adr", h:"Adresse", get:r => r.adresse_ban || "",
    cell:r => `${esc(r.adresse_ban)}${r.numero_dpe === S.best ? ` <span class="bdg best">Meilleure correspondance</span>` : ""}<br><span class="hint">${esc([r.type_batiment, r.numero_dpe, complOf(r)].filter(Boolean).join(" · "))}</span>` },
  { k:"surf", h:"Surface", get:r => r.surface_habitable_logement, cell:r => `${r.surface_habitable_logement ?? ""} m²` },
  { k:"dpe", h:"DPE", get:r => r.etiquette_dpe || null, cell:r => `${lbl(r.etiquette_dpe)} ${lbl(r.etiquette_ges)}` },
  { k:"conso", h:"Conso", get:r => r.conso_5_usages_par_m2_ep, cell:r => `${r.conso_5_usages_par_m2_ep ?? ""}${r._avant ? `<br><span class="hint">${esc(avantNote(r))}</span>` : ""}` },
  { k:"ges", h:"GES", get:r => r.emission_ges_5_usages_par_m2, cell:r => r.emission_ges_5_usages_par_m2 ?? "" },
  { k:"loc", h:"Location", get:r => LOC_RANK[r._loc.level], cell:r => locBadge(r, false) + (r._small ? " " + smallBadge(r, false) : "") },
  { k:"val", h:"Validité", get:r => r._val.until?.getTime() ?? null, cell:r => valBadge(r, false) },
  { k:"an", h:"Construit", get:builtYear, cell:r => esc(r.annee_construction || r.periode_construction) },
  { k:"date", h:"Établi le", get:r => r.date_etablissement_dpe || null, cell:r => fmtDate(r.date_etablissement_dpe) },
  { k:"fav", h:"Favori", cell:r => favBtnHtml(r) },
  { k:"liens", h:"Liens", cell:r => `<a target="_blank" rel="noopener" href="https://observatoire-dpe-audit.ademe.fr/afficher-dpe/${encodeURIComponent(r.numero_dpe)}">DPE</a> ·
    <a target="_blank" rel="noopener" href="https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(r.adresse_ban || "")}">Carte</a>` },
];

function buildHead() {
  $("#res thead tr").innerHTML = COLS.map(c => c.get
    ? `<th scope="col" data-k="${c.k}" aria-sort="none"><button type="button" class="sortbtn">${c.h}<span class="arr" aria-hidden="true"></span></button></th>`
    : `<th scope="col">${c.h}</th>`).join("");
  $("#sortSel").innerHTML = COLS.filter(c => c.get).map(c => `<option value="${c.k}">${c.h}</option>`).join("");
  $("#res thead").addEventListener("click", e => {
    const th = e.target.closest("th[data-k]"); if (th) setSort(th.dataset.k);
  });
  $("#sortSel").addEventListener("change", e => setSort(e.target.value, true));
}
function setSort(key, fresh) {
  const s = S.sort;
  S.sort = key === s.key && !fresh ? { key, dir:-s.dir } : { key, dir:key === "conf" ? -1 : 1 };
  renderTable();
}
function sortedRows() {
  const { key, dir } = S.sort, get = COLS.find(c => c.k === key).get;
  return [...S.rows].sort((a, b) => {
    const x = get(a), y = get(b);
    if (x == null || x === "") return y == null || y === "" ? 0 : 1; // valeurs absentes toujours en fin
    if (y == null || y === "") return -1;
    return dir * (typeof x === "number" && typeof y === "number" ? x - y : String(x).localeCompare(String(y), "fr", { numeric:true }));
  });
}

function renderTable() {
  const tb = $("#res tbody"); tb.innerHTML = "";
  for (const r of sortedRows()) {
    const tr = document.createElement("tr");
    tr.tabIndex = 0;
    tr.dataset.num = r.numero_dpe;
    tr.className = (r.numero_dpe === S.sel ? "sel " : "") + (r.numero_dpe === S.best ? "best" : "");
    tr.innerHTML = COLS.map(c => `<td data-label="${c.h}">${c.cell(r)}</td>`).join("");
    tr.addEventListener("click", e => {
      if (e.target.closest("button[data-fav]")) { favToggleRow(r); return; }
      if (!e.target.closest("a")) Router.openBien(r.numero_dpe);
    });
    tr.addEventListener("keydown", e => {
      if ((e.key === "Enter" || e.key === " ") && e.target === tr) { e.preventDefault(); Router.openBien(r.numero_dpe); }
    });
    tb.appendChild(tr);
  }
  $$("#res th[data-k]").forEach(th => th.setAttribute("aria-sort",
    th.dataset.k === S.sort.key ? (S.sort.dir > 0 ? "ascending" : "descending") : "none"));
  $("#sortSel").value = S.sort.key;
  $("#res").hidden = !S.rows.length;
  $(".sortbar").hidden = !S.rows.length;
  $("#resBar").hidden = !S.rows.length;
  favRefreshButtons();
}

// Export CSV des résultats affichés (ordre du tri courant).
const csvNum = v => v == null || v === "" ? "" : v;
const RESULT_CSV = [
  { h:"N° DPE", get:r => r.numero_dpe }, { h:"Adresse", get:r => r.adresse_ban }, { h:"Complément", get:complOf },
  { h:"Surface (m²)", get:r => csvNum(r.surface_habitable_logement) }, { h:"Étiquette DPE", get:r => r.etiquette_dpe }, { h:"Étiquette GES", get:r => r.etiquette_ges },
  { h:"Conso (kWh/m²/an)", get:r => csvNum(r.conso_5_usages_par_m2_ep) }, { h:"GES (kg CO₂/m²/an)", get:r => csvNum(r.emission_ges_5_usages_par_m2) },
  { h:"Coût annuel (€)", get:r => r.cout_total_5_usages ? Math.round(r.cout_total_5_usages) : "" },
  { h:"Construction", get:r => r.annee_construction || r.periode_construction || "" }, { h:"DPE établi le", get:r => fmtDate(r.date_etablissement_dpe) },
  { h:"Validité", get:r => r._val?.label || "" }, { h:"Confiance", get:r => r._conf?.level ? `${r._conf.label} (${r._s}/100)` : "" },
  { h:"Avant recalcul 2026", get:r => avantNote(r) },
  { h:"Lien observatoire", get:r => "https://observatoire-dpe-audit.ademe.fr/afficher-dpe/" + encodeURIComponent(r.numero_dpe) },
];
function exportResults() { if (S.rows.length) downloadCsv(`dpe-resultats-${expDay()}.csv`, RESULT_CSV, sortedRows()); }

let resultPts = [];
function renderMap(fit) {
  layer.clearLayers();
  if (!S.sel) salesLayer.clearLayers(); // fiche ouverte : conserver les ventes DVF affichées
  resultPts = [];
  for (const r of S.rows) {
    const ll = rowLL(r); if (!ll) continue;
    resultPts.push(ll);
    L.circleMarker(ll, { radius:6, weight:1, fillOpacity:.8, color:"#1f6feb" })
      .bindTooltip(`${esc(r.adresse_ban)} · ${r.surface_habitable_logement ?? "?"} m² · ${esc(r.etiquette_dpe)} ${r.conso_5_usages_par_m2_ep}`)
      .on("click", () => Router.openBien(r.numero_dpe)).addTo(layer);
  }
  if (fit) fitResults();
}
const fitResults = () => { if (resultPts.length) map.fitBounds(resultPts, { padding:[20,20], maxZoom:17 }); };

function updateStatus() {
  const shown = S.rows.length, actions = [];
  const n = S.filtered ? shown : S.total; // filtre client : le total API n'est plus le total retenu
  let text;
  if (S.filtered && S.next) {
    text = shown ? `Au moins ${shown} DPE correspondent — d'autres résultats sont à charger.` : "Aucun DPE retenu parmi les premiers résultats — d'autres sont à charger.";
    actions.push(["Charger plus", loadMore]);
  } else if (!n && S.d?.numero) text = "Numéro de DPE introuvable dans la base ADEME (DPE depuis juillet 2021 uniquement).";
  else if (!n) { text = "Aucun DPE trouvé : élargissez les tolérances ou retirez des critères."; actions.push(["Élargir automatiquement", widen]); }
  else if (S.filtered) text = `${n} DPE trouvé${n > 1 ? "s" : ""}${S.dropped ? ` (${S.dropped} écarté${S.dropped > 1 ? "s" : ""} : conso ou étiquette incompatible, même après recalcul 2026)` : ""}.`;
  else if (n > shown) {
    text = `${n} DPE correspondent — ${shown} affichés. Ajoutez des critères pour affiner.`;
    if (S.next) actions.push([`Charger plus (${n - shown} restants)`, loadMore]);
  } else text = `${n} DPE trouvé${n > 1 ? "s" : ""}.`;
  setStatus(S.note + text, actions);
}
function renderAll(fit) { renderTable(); renderMap(fit); updateStatus(); }

function resetResults() {
  Object.assign(S, { d:null, rows:[], total:0, next:null, dropped:0, filtered:false, listHash:null, note:"", sel:null, best:null });
  ++S.token; busy(false);
  closeDetail(false); renderTable(); renderMap(false);
  setStatus("Renseignez au moins une localisation ou un numéro de DPE.");
}

// ---------------------------------------------------------------------------
// Branchements
// ---------------------------------------------------------------------------
form.addEventListener("submit", e => {
  e.preventDefault();
  Router.navigate(Router.hashFor(formData()), true);
});
$("#resCsv").addEventListener("click", exportResults);
$("#resSave").addEventListener("click", favSaveSearch);
$("#fill").addEventListener("click", fillFromAnnonce);
$("#annonce").addEventListener("paste", () => setTimeout(fillFromAnnonce, 0));
$("#example").addEventListener("click", () => {
  fillForm(EXAMPLE);
  $("#annonceMsg").textContent = "Exemple chargé : un bien réel à Lyon 3e.";
  Router.navigate(Router.hashFor(EXAMPLE), true);
});
form.addEventListener("input", () => { if (document.body.dataset.mode === "simple") $("#advNote").hidden = !advancedActive(); });
buildHead();
initMode();
