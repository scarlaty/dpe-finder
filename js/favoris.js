// Favoris, comparateur et recherches sauvegardées (P1.10).
// Logique pure (stockage injecté) testable sous Node : tests/favoris.test.js. L'interface (DOM) n'est activée que dans un navigateur.
// Noms préfixés Fav / fav : les scripts classiques partagent la même portée globale.

const FAV_KEY = "dpef:v1:favoris";
const FAV_SEARCH_KEY = "dpef:v1:recherches";
const FAV_MAX = 200;        // favoris conservés au plus
const FAV_SEARCH_MAX = 10;  // recherches sauvegardées au plus
const FAV_COMPARE_MIN = 2, FAV_COMPARE_MAX = 4;
const FAV_RECUL = 30;       // fenêtre de recul (jours) sur la date de réception ADEME pour compter les nouveaux DPE
const FAV_KNOWN_MAX = 200;  // numéros mémorisés par recherche (= taille de la requête de comptage)

const favIso = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const favTxt = (v, n) => typeof v === "string" ? v.trim().slice(0, n) : "";
const favNb = v => { const x = typeof v === "string" ? Number(v.replace(",", ".")) : v; return typeof x === "number" && Number.isFinite(x) ? x : null; };

// Ligne ADEME → enregistrement minimal d'un favori.
function favFromRow(r, now = new Date(), estim = "") {
  return {
    numero: String(r.numero_dpe || ""), adresse: favTxt(r.adresse_ban, 200), surface: favNb(r.surface_habitable_logement),
    etiq: favTxt(r.etiquette_dpe, 1), ges: favTxt(r.etiquette_ges, 1), conso: favNb(r.conso_5_usages_par_m2_ep),
    gesVal: favNb(r.emission_ges_5_usages_par_m2), date: favTxt(r.date_etablissement_dpe, 10),
    note: "", estim: favTxt(estim, 60), ajoute: favIso(now),
  };
}
// Enregistrement relu depuis le stockage : champs inconnus écartés, types forcés ; null si inexploitable.
function favClean(f) {
  if (!f || typeof f !== "object" || !/^[A-Za-z0-9]{6,40}$/.test(String(f.numero || ""))) return null;
  return { numero: String(f.numero), adresse: favTxt(f.adresse, 200), surface: favNb(f.surface), etiq: favTxt(f.etiq, 1), ges: favTxt(f.ges, 1),
    conso: favNb(f.conso), gesVal: favNb(f.gesVal), date: favTxt(f.date, 10), note: favTxt(f.note, 300), estim: favTxt(f.estim, 60),
    ajoute: favTxt(f.ajoute, 10) };
}

// Magasin générique : liste JSON dans un Storage (ou null → mémoire seule). persistent : false si rien n'est conservé.
// Plusieurs onglets partagent le stockage : chaque écriture relit d'abord le stockage puis applique l'opération (mutate), au lieu
// d'écraser avec l'état en mémoire ; reload() sert à l'événement « storage ». Après un échec d'écriture, la mémoire fait foi.
function favMakeStore(storage, key, clean, max) {
  let items = [], failed = false;
  const persistent = !!storage;
  const read = () => { // liste relue ; null si illisible ou corrompue
    if (!storage) return null;
    try {
      const raw = storage.getItem(key);
      if (raw == null) return [];
      const v = JSON.parse(raw);
      return Array.isArray(v) ? v.map(clean).filter(Boolean).slice(0, max) : null;
    } catch { return null; }
  };
  const first = read();
  if (first) items = first;
  const save = () => {
    if (!storage) return false;
    try { storage.setItem(key, JSON.stringify(items)); failed = false; return true; } catch { failed = true; return false; }
  };
  const reload = () => { if (failed) return false; const v = read(); if (!v) return false; items = v; return true; };
  return {
    get items() { return items; },
    get persistent() { return persistent && !failed; },
    reload,
    // fn(liste à jour) → nouvelle liste (ou modifiée sur place) à écrire ; null/undefined : rien à écrire.
    mutate(fn) { reload(); const next = fn(items); if (!next) return false; items = next; return save(); },
  };
}

function favCreateStore(storage) {
  const st = favMakeStore(storage, FAV_KEY, favClean, FAV_MAX);
  return {
    get persistent() { return st.persistent; },
    list: () => st.items.slice(),
    has: n => st.items.some(f => f.numero === n),
    get: n => st.items.find(f => f.numero === n) || null,
    reload: () => st.reload(),
    // Retourne { ok, full } : full si la limite est atteinte.
    add(row, now, estim) {
      const f = favFromRow(row, now, estim);
      if (!favClean(f)) return { ok: false, full: false };
      let res = { ok: true, full: false };
      st.mutate(list => {
        if (list.some(x => x.numero === f.numero)) return null;
        if (list.length >= FAV_MAX) { res = { ok: false, full: true }; return null; }
        return [f, ...list];
      });
      return res;
    },
    remove(n) { st.mutate(list => list.some(f => f.numero === n) ? list.filter(f => f.numero !== n) : null); },
    setNote(n, note) { st.mutate(list => { const f = list.find(x => x.numero === n); if (!f) return null; f.note = favTxt(note, 300); return list; }); },
    setEstim(n, estim) { st.mutate(list => { const f = list.find(x => x.numero === n), e = favTxt(estim, 60); if (!f || f.estim === e) return null; f.estim = e; return list; }); },
  };
}

// --- Recherches sauvegardées ------------------------------------------------
// d : critères d'ORIGINE du formulaire (champs non vides) ; hash : #/dpe?… canonique ; seen : jour de la dernière consultation.
// adr, lat, lon, rayon : recherche autour d'une adresse (P0.4) ; lat et lon valides suffisent à localiser la recherche.
const FAV_D_KEYS = ["numero", "loc", "conso", "consoTol", "ges", "gesTol", "etiq", "etiqGes", "coutMin", "coutMax", "surf", "surfTol",
  "type", "etage", "anMin", "anMax", "dateMin", "dateMax", "adr", "lat", "lon", "rayon"];
const favCoordOk = (v, max) => { const n = Number(v); return v != null && String(v).trim() !== "" && Number.isFinite(n) && Math.abs(n) <= max; };
function favCleanSearch(s) {
  if (!s || typeof s !== "object" || typeof s.id !== "string" || !s.d || typeof s.d !== "object") return null;
  const d = {};
  for (const k of FAV_D_KEYS) if (s.d[k] != null && String(s.d[k]) !== "") d[k] = String(s.d[k]).slice(0, k === "adr" ? 200 : 100);
  if (!(favCoordOk(d.lat, 90) && favCoordOk(d.lon, 180))) { delete d.adr; delete d.lat; delete d.lon; delete d.rayon; }
  if (!d.loc && !d.numero && !d.lat) return null;
  const hash = typeof s.hash === "string" && /^#\/dpe(\?|$)/.test(s.hash) ? s.hash.slice(0, 600) : "#/dpe";
  const out = { id: s.id.slice(0, 40), name: favTxt(s.name, 100) || favSearchName(d), hash, d, seen: favTxt(s.seen, 10) || favIso(), created: favTxt(s.created, 10) };
  // known : numéros de DPE déjà vus à la dernière consultation (fenêtre de réception récente) ; absent = jamais relevé.
  if (Array.isArray(s.known)) out.known = s.known.filter(x => typeof x === "string" && /^[A-Za-z0-9]{6,40}$/.test(x)).slice(0, FAV_KNOWN_MAX);
  return out;
}
const favFr = v => String(v).replace(".", ",");
// Nom par défaut lisible : « 69003 · appartement · 32,5 m² · 531 kWh/m²/an · 21 kg CO₂/m²/an ».
function favSearchName(d) {
  d = d || {};
  if (d.numero) return `DPE n° ${String(d.numero).trim().toUpperCase()}`;
  const parts = [];
  if (d.loc) parts.push(String(d.loc).split(/[,;\s]+/).filter(Boolean).join(", "));
  if (d.lat && d.lon) parts.push(`${d.adr ? String(d.adr).trim() : "autour d'un point"} (${favFr(d.rayon || 300)} m)`);
  if (d.type) parts.push(d.type);
  if (d.surf) parts.push(`${favFr(d.surf)} m²`);
  if (d.conso) parts.push(`${favFr(d.conso)} kWh/m²/an`);
  if (d.ges) parts.push(`${favFr(d.ges)} kg CO₂/m²/an`);
  if (d.etiq) parts.push(`classe ${d.etiq}`);
  return (parts.join(" · ") || "Recherche").slice(0, 100);
}
function favCreateSearchStore(storage) {
  const st = favMakeStore(storage, FAV_SEARCH_KEY, favCleanSearch, FAV_SEARCH_MAX);
  return {
    get persistent() { return st.persistent; },
    list: () => st.items.slice(),
    get: id => st.items.find(s => s.id === id) || null,
    reload: () => st.reload(),
    // Retourne { ok, reason } ; reason : "doublon" | "limite" | "vide".
    add(d, hash, name, now = new Date()) {
      const s = favCleanSearch({ id: "s" + now.getTime().toString(36) + Math.random().toString(36).slice(2, 6), name, hash, d, seen: favIso(now), created: favIso(now) });
      if (!s) return { ok: false, reason: "vide" };
      let res = { ok: true, id: s.id };
      st.mutate(list => {
        const dup = list.find(x => x.hash === s.hash);
        if (dup) { res = { ok: false, reason: "doublon", id: dup.id }; return null; }
        if (list.length >= FAV_SEARCH_MAX) { res = { ok: false, reason: "limite" }; return null; }
        return [...list, s];
      });
      return res;
    },
    remove(id) { st.mutate(list => list.some(s => s.id === id) ? list.filter(s => s.id !== id) : null); },
    rename(id, name) { st.mutate(list => { const s = list.find(x => x.id === id); if (!s) return null; s.name = favTxt(name, 100) || favSearchName(s.d); return list; }); },
    // known (optionnel) : numéros vus à cette consultation ; sans known, l'ancien relevé est conservé.
    markSeen(id, now = new Date(), known) {
      st.mutate(list => {
        const s = list.find(x => x.id === id); if (!s) return null;
        s.seen = favIso(now);
        const c = Array.isArray(known) ? favCleanSearch({ ...s, known }) : null;
        if (c) s.known = c.known;
        return list;
      });
    },
    setKnown(id, known) {
      st.mutate(list => { const s = list.find(x => x.id === id), c = s && favCleanSearch({ ...s, known }); if (!c) return null; s.known = c.known; return list; });
    },
  };
}

// Hash de recherche sans l'étape d'élargissement (pour retrouver une recherche enregistrée).
function favNormHash(h) {
  const m = String(h || "").match(/^#\/dpe(?:\?(.*))?$/);
  if (!m) return String(h || "");
  const p = new URLSearchParams(m[1] || ""); p.delete("elargi");
  return "#/dpe" + (p.toString() ? "?" + p : "");
}

const favAddDays = (iso, n) => { // jour ISO + n jours (date locale : pas de décalage de fuseau)
  const [y, m, d] = iso.split("-").map(Number);
  return favIso(new Date(y, m - 1, d + n));
};
// Comptage des nouveaux DPE. L'ADEME publie avec retard : un DPE établi avant la dernière visite peut apparaître après. On ne compte
// donc pas sur date_etablissement_dpe mais sur une fenêtre glissante de date_reception_dpe (date de réception par l'ADEME, non
// touchée par le recalcul massif de déc. 2025–janv. 2026, contrairement à date_derniere_modification_dpe) : les DPE reçus depuis
// FAV_RECUL jours avant la consultation, les plus récents d'abord, moins ceux dont le numéro a été relevé (known) à la consultation.
// wantRows : lignes complètes (select de buildParams) pour le filtre client conso/étiquette, sinon seulement numéro et date.
function favNewParams(params, since, wantRows) {
  const p = new URLSearchParams(params);
  p.set("date_reception_dpe_gte", favAddDays(since, -FAV_RECUL));
  p.set("sort", "-date_reception_dpe");
  p.set("size", String(FAV_KNOWN_MAX));
  const sel = wantRows ? (p.get("select") || "").split(",").filter(Boolean) : [];
  p.set("select", [...new Set([...sel, "numero_dpe", "date_reception_dpe"])].join(","));
  return p;
}
// Lignes de la fenêtre qui sont nouvelles. Sans relevé (recherche enregistrée avant cette version) : reçues après le jour de consultation.
function favNewRows(rows, s) {
  const known = Array.isArray(s.known) ? new Set(s.known) : null;
  return rows.filter(r => known ? !known.has(r.numero_dpe) : String(r.date_reception_dpe || "").slice(0, 10) > s.seen);
}

// --- Comparateur --------------------------------------------------------------
// ids (query ?ids=a,b,c) : numéros valides, sans doublon, 4 au plus, ordre conservé.
function favParseIds(s) {
  const out = [];
  for (const x of String(s || "").split(",")) {
    const id = x.trim();
    if (/^[A-Za-z0-9]{6,40}$/.test(id) && !out.includes(id)) out.push(id);
  }
  return out.slice(0, FAV_COMPARE_MAX);
}
const favCompareHash = ids => "#/comparer?ids=" + ids.map(encodeURIComponent).join(",");

function favRules() { return typeof module !== "undefined" && typeof require === "function" ? require("./rules.js") : { avant2026, dpeValidity, rentalStatus }; }

// Tableau comparatif : { head:[{ numero, titre }], rows:[{ label, cells:[{ t, e? }] }] } (texte brut ; e = étiquette colorée).
// estims : { numero: "≈ 250 000 €" } (estimations connues, mémorisées avec les favoris).
function favCompareModel(rows, estims = {}, today = new Date()) {
  const R = favRules(), dash = { t: "—" };
  const f = (v, unit = "") => v == null || v === "" ? dash : { t: favFr(v) + unit };
  const col = (label, fn) => ({ label, cells: rows.map(r => fn(r) || dash) });
  return {
    head: rows.map(r => ({ numero: r.numero_dpe, titre: r.adresse_ban || "(adresse inconnue)" })),
    rows: [
      // Complément nettoyé (complementParts, js/rules.js : noms et références de dossier écartés) ; repli brut hors navigateur.
      col("Type et complément", r => ({ t: [r.type_batiment, typeof complementParts === "function" ? complementParts(r).map(x => x.v).join(" · ")
        : [[r.complement_adresse_logement, r.complement_adresse_batiment, r.nom_residence].filter(Boolean).join(" · "),
          r.numero_etage_appartement ? `étage ${r.numero_etage_appartement}` : ""].filter(Boolean).join(" · ")].filter(Boolean).join(" · ") || "—" })),
      col("Surface habitable", r => f(r.surface_habitable_logement, " m²")),
      col("Étiquette DPE", r => r.etiquette_dpe ? { t: r.etiquette_dpe, e: r.etiquette_dpe } : null),
      col("Étiquette GES", r => r.etiquette_ges ? { t: r.etiquette_ges, e: r.etiquette_ges } : null),
      col("Conso actuelle (kWh/m²/an)", r => f(r.conso_5_usages_par_m2_ep)),
      col("Conso avant recalcul 2026", r => {
        const a = R.avant2026(r);
        return a ? { t: favFr(a.ep) + " kWh/m²/an" + (a.etiq ? ` (classe ${a.etiq})` : "") } : { t: "inchangée ou non calculable" };
      }),
      col("GES (kg CO₂/m²/an)", r => f(r.emission_ges_5_usages_par_m2)),
      col("Coût annuel estimé", r => r.cout_total_5_usages ? { t: Math.round(r.cout_total_5_usages).toLocaleString("fr-FR") + " €" } : null),
      col("Construction", r => r.annee_construction || r.periode_construction ? { t: String(r.annee_construction || r.periode_construction) } : null),
      col("DPE établi le", r => r.date_etablissement_dpe ? { t: new Date(r.date_etablissement_dpe).toLocaleDateString("fr-FR") } : null),
      col("Validité", r => ({ t: R.dpeValidity(r, today).label })),
      col("Location", r => { const l = R.rentalStatus(r.etiquette_dpe, r.code_departement_ban, today); return { t: l.label + (l.detail ? " — " + l.detail : "") }; }),
      col("Estimation (si connue)", r => estims[r.numero_dpe] ? { t: estims[r.numero_dpe] } : { t: "non connue" }),
      col("N° de DPE", r => ({ t: r.numero_dpe })),
    ],
  };
}

// CSV des favoris (colonnes pour downloadCsv).
const FAV_CSV_COLUMNS = [
  { h: "N° DPE", get: f => f.numero }, { h: "Adresse", get: f => f.adresse }, { h: "Surface (m²)", get: f => f.surface },
  { h: "Étiquette DPE", get: f => f.etiq }, { h: "Étiquette GES", get: f => f.ges }, { h: "Conso (kWh/m²/an)", get: f => f.conso },
  { h: "GES (kg CO₂/m²/an)", get: f => f.gesVal }, { h: "DPE établi le", get: f => f.date }, { h: "Estimation", get: f => f.estim },
  { h: "Note", get: f => f.note }, { h: "Ajouté le", get: f => f.ajoute },
  { h: "Observatoire ADEME", get: f => "https://observatoire-dpe-audit.ademe.fr/afficher-dpe/" + encodeURIComponent(f.numero) },
];

// ============================================================================
// Interface (navigateur uniquement)
// ============================================================================
const FavUI = { store: null, searches: null, sel: new Set(), news: {}, cmpToken: 0, newToken: 0, touched: false, checked: false };

function favStorage() { try { return typeof localStorage !== "undefined" ? localStorage : null; } catch { return null; } }
function favInitStores() {
  if (FavUI.store) return;
  let st = favStorage();
  if (st) { try { st.getItem(FAV_KEY); } catch { st = null; } }
  FavUI.store = favCreateStore(st);
  FavUI.searches = favCreateSearchStore(st);
}
const favHas = n => { favInitStores(); return FavUI.store.has(n); };
const favPersistent = () => { favInitStores(); return FavUI.store.persistent && FavUI.searches.persistent; };
const FAV_WARN = "Favoris non conservés dans ce navigateur (stockage local indisponible) : ils disparaîtront à la fermeture de la page.";

function favBtnHtml(r) {
  const on = favHas(r.numero_dpe);
  return `<button type="button" class="favbtn" data-fav="${esc(r.numero_dpe)}" data-adr="${esc(r.adresse_ban || r.numero_dpe)}" aria-pressed="${on}" aria-label="${on ? "Retirer des favoris" : "Ajouter aux favoris"} : ${esc(r.adresse_ban || r.numero_dpe)}">${on ? "★" : "☆"}</button>`;
}
// Met à jour tous les boutons favori (liste et fiche) et l'avertissement de stockage.
function favRefreshButtons() {
  favInitStores();
  for (const b of $$("button[data-fav]")) {
    const on = FavUI.store.has(b.dataset.fav), adr = b.dataset.adr || "";
    b.setAttribute("aria-pressed", String(on));
    // Bouton avec libellé visible (.ic + .tx, bloc « meilleure correspondance » de js/search.js) ; sinon étoile seule.
    const ic = b.querySelector(".ic"), tx = b.querySelector(".tx");
    if (ic && tx) { ic.textContent = on ? "★" : "☆"; tx.textContent = on ? "Retirer des favoris" : "Ajouter aux favoris"; }
    else b.textContent = on ? "★" : "☆";
    b.setAttribute("aria-label", (on ? "Retirer des favoris" : "Ajouter aux favoris") + (adr ? " : " + adr : ""));
  }
  const d = $("#dFav");
  if (d && typeof fiche !== "undefined" && fiche) {
    const on = FavUI.store.has(fiche.numero);
    d.setAttribute("aria-pressed", String(on));
    d.setAttribute("aria-label", on ? "Retirer des favoris" : "Ajouter aux favoris");
    d.querySelector(".ic").textContent = on ? "★" : "☆";
    d.querySelector(".tx").textContent = on ? "Retirer des favoris" : "Ajouter aux favoris";
  }
  const w = $("#favWarn");
  if (w) { w.textContent = FAV_WARN; w.hidden = favPersistent() || !FavUI.touched; }
}
function favToggleRow(r) {
  favInitStores();
  FavUI.touched = true;
  if (FavUI.store.has(r.numero_dpe)) FavUI.store.remove(r.numero_dpe);
  else {
    const est = typeof fiche !== "undefined" && fiche && fiche.numero === r.numero_dpe ? ($("#dEstim")?.textContent || "") : "";
    const res = FavUI.store.add(r, new Date(), est);
    if (res.full) alert(`Limite de ${FAV_MAX} favoris atteinte : retirez-en avant d'en ajouter.`);
  }
  favRefreshButtons();
}

// --- Recherches sauvegardées : action depuis la liste de résultats ---
function favSaveSearch() {
  favInitStores();
  FavUI.touched = true;
  const d0 = (typeof S !== "undefined" && (S.dScore || S.d)) || null;
  const msg = t => setStatus(t); // statut annoncé (aria-live)
  if (!d0) return;
  const d = {};
  for (const k of FAV_D_KEYS) if (d0[k] != null && String(d0[k]) !== "") d[k] = String(d0[k]);
  const hash = Router.hashFor(d);
  const res = FavUI.searches.add(d, hash, "");
  if (res.ok) {
    const s = FavUI.searches.get(res.id);
    favCaptureKnown(res.id, new Date()); // relevé des DPE déjà visibles : seuls ceux publiés ensuite compteront comme nouveaux
    msg(`Recherche enregistrée : « ${s.name} ». Retrouvez-la dans l'onglet Favoris (vous y verrez les nouveaux DPE).${favPersistent() ? "" : " " + FAV_WARN}`);
  } else if (res.reason === "doublon") msg("Cette recherche est déjà enregistrée (onglet Favoris).");
  else if (res.reason === "limite") msg(`Limite de ${FAV_SEARCH_MAX} recherches enregistrées atteinte : supprimez-en une dans l'onglet Favoris.`);
  else msg("Rien à enregistrer : lancez d'abord une recherche par localisation.");
  favRefreshButtons(); favUpdateBadge();
}
// Appelé à chaque affichage d'une liste : consulter une recherche enregistrée remet son compteur à zéro, puis relève (en tâche de
// fond, une requête légère) les numéros de la fenêtre de réception récente : ils ne seront plus comptés comme nouveaux.
function favSearchViewed(listHash) {
  favInitStores();
  const h = favNormHash(listHash), today = new Date();
  for (const s of FavUI.searches.list()) if (favNormHash(s.hash) === h) {
    FavUI.searches.markSeen(s.id, today); FavUI.news[s.id] = { n: 0, approx: false };
    favCaptureKnown(s.id, today);
  }
  favUpdateBadge();
}
async function favCaptureKnown(id, now) {
  const s = FavUI.searches.get(id);
  if (!s) return;
  const r = await favFetchWindow({ ...s, seen: favIso(now) });
  if (r) FavUI.searches.setKnown(id, r.rows.map(x => x.numero_dpe));
}

// --- Badge « N nouveaux » sur l'onglet Favoris ---
function favTotalNew() { return Object.values(FavUI.news).reduce((a, x) => a + (x && x.n || 0), 0); }
function favUpdateBadge() {
  const a = document.querySelector('#tabs a[data-tab="favoris"]');
  if (!a) return;
  a.querySelector(".bdg")?.remove();
  const n = favTotalNew();
  if (n > 0) a.insertAdjacentHTML("beforeend", ` <span class="bdg orange">${n}<span class="sr"> nouveau${n > 1 ? "x" : ""} DPE sur vos recherches enregistrées</span></span>`);
}
const favNewLabel = x => x && x.n > 0 ? `${x.n}${x.approx ? "+" : ""} nouveau${x.n > 1 ? "x" : ""}` : "";

// Fenêtre de réception récente d'une recherche : { rows, next } (lignes conformes au formulaire) ; null si échec.
async function favFetchWindow(s) {
  if (s.d.numero) return null;
  const ctl = new AbortController(), t = setTimeout(() => ctl.abort(), 15000);
  try {
    const wantRows = typeof needsClientFilter === "function" && needsClientFilter(s.d);
    const p = favNewParams(buildParams(s.d), s.seen, wantRows);
    const res = await fetch(`${API}?${p}`, { signal: ctl.signal });
    if (!res.ok) return null;
    const j = await res.json();
    const rows = (j.results || []).filter(r => !wantRows || rowMatchesForm(r, s.d)); // filtre client (recalcul 2026)
    return { rows, next: !!j.next };
  } catch { return null; } finally { clearTimeout(t); }
}
async function favCountNew(s, token) {
  const r = await favFetchWindow(s);
  if (!r || token !== FavUI.newToken) return null;
  return { n: favNewRows(r.rows, s).length, approx: r.next };
}
// À l'ouverture : une requête légère par recherche enregistrée (10 au plus, 2 en parallèle).
async function favCheckNew() {
  favInitStores();
  const list = FavUI.searches.list().slice(0, FAV_SEARCH_MAX), token = ++FavUI.newToken;
  let i = 0;
  const worker = async () => {
    while (i < list.length && token === FavUI.newToken) {
      const s = list[i++];
      const x = await favCountNew(s, token);
      if (token !== FavUI.newToken) return;
      if (x && FavUI.searches.get(s.id)?.seen === s.seen) FavUI.news[s.id] = x; // consultée entre-temps : résultat périmé
      favUpdateBadge(); favPaintNews();
    }
  };
  await Promise.all([worker(), worker()]);
}

// --- Vue Favoris -------------------------------------------------------------
const favRoot = () => document.getElementById("favView");
function favCardHtml(f) {
  const meta = [f.surface != null ? `${favFr(f.surface)} m²` : "", f.etiq ? lbl(f.etiq) + (f.conso != null ? " " + favFr(f.conso) + " kWh/m²/an" : "") : "",
    f.ges ? lbl(f.ges) + (f.gesVal != null ? " " + favFr(f.gesVal) + " kg CO₂/m²/an" : "") : "", f.date ? "DPE du " + fmtDate(f.date) : "",
    f.estim ? esc(f.estim) : ""].filter(Boolean).join(" · ");
  const checked = FavUI.sel.has(f.numero), blocked = !checked && FavUI.sel.size >= FAV_COMPARE_MAX;
  return `<li class="favcard">
    <label class="favsel"><input type="checkbox" data-sel="${esc(f.numero)}"${checked ? " checked" : ""}${blocked ? " disabled" : ""}>
      <span class="sr">Comparer : </span><a href="${Router.ficheHash(f.numero)}" class="favlink">${esc(f.adresse || f.numero)}</a></label>
    <div class="hint">${meta}</div>
    <div class="hint">N° ${esc(f.numero)}${f.ajoute ? " · ajouté le " + fmtDate(f.ajoute) : ""}</div>
    <label class="favnote">Note <input type="text" maxlength="300" data-note="${esc(f.numero)}" value="${esc(f.note)}" placeholder="Ex. visite samedi, à revoir…"></label>
    <div class="inline"><a class="btnlink" href="${Router.ficheHash(f.numero)}">Ouvrir la fiche</a>
      <button type="button" class="sec" data-unfav="${esc(f.numero)}" aria-label="Retirer des favoris : ${esc(f.adresse || f.numero)}">Retirer</button></div>
  </li>`;
}
// Pastille « N nouveaux » d'une recherche (mise à jour sur place : pas de reconstruction de la vue, donc ni focus ni saisie perdus).
function favNewsHtml(id) {
  const x = FavUI.news[id], badge = favNewLabel(x);
  return badge ? `<span class="bdg orange">${esc(badge)}</span>` : (x ? `<span class="hint">aucun nouveau DPE</span>` : "");
}
function favPaintNews() {
  const root = favRoot();
  if (root) for (const el of root.querySelectorAll("[data-news]")) el.innerHTML = favNewsHtml(el.dataset.news);
}
function favSearchHtml(s) {
  return `<li class="favcard">
    <div class="favsrch"><label class="favnote">Nom <input type="text" maxlength="100" data-rename="${esc(s.id)}" value="${esc(s.name)}"></label>
      <span class="favnews" data-news="${esc(s.id)}">${favNewsHtml(s.id)}</span></div>
    <div class="hint">Dernière consultation : ${esc(fmtDate(s.seen))}</div>
    <div class="inline"><button type="button" data-open-search="${esc(s.id)}">Ouvrir la recherche</button>
      <button type="button" class="sec" data-del-search="${esc(s.id)}" aria-label="Supprimer la recherche : ${esc(s.name)}">Supprimer</button></div>
  </li>`;
}
function favSelStatus() {
  const n = FavUI.sel.size, b = favRoot()?.querySelector("[data-compare]");
  if (b) b.disabled = n < FAV_COMPARE_MIN || n > FAV_COMPARE_MAX;
  const m = favRoot()?.querySelector("#favSelMsg");
  if (m) m.textContent = n ? `${n} bien${n > 1 ? "s" : ""} sélectionné${n > 1 ? "s" : ""} (2 à 4 pour comparer).` : "Cochez 2 à 4 biens pour les comparer côte à côte.";
}
function renderFavoris() {
  favInitStores();
  const favs = FavUI.store.list(), searches = FavUI.searches.list();
  for (const n of [...FavUI.sel]) if (!FavUI.store.has(n)) FavUI.sel.delete(n);
  const root = favRoot(), focus = document.activeElement?.id;
  root.innerHTML = `<h2 id="favTitle" tabindex="-1">Favoris</h2>
    ${favPersistent() ? "" : `<p class="note orange" role="status">${esc(FAV_WARN)}</p>`}
    <section aria-labelledby="favH1"><h3 id="favH1">Recherches enregistrées (${searches.length}/${FAV_SEARCH_MAX})</h3>
      ${searches.length ? `<ul class="favlist">${searches.map(favSearchHtml).join("")}</ul>`
        : `<p class="hint">Aucune recherche enregistrée. Lancez une recherche puis cliquez sur « Enregistrer cette recherche » : l'application comptera les nouveaux DPE à chaque ouverture (sans notification).</p>`}
    </section>
    <section aria-labelledby="favH2"><h3 id="favH2">Biens favoris (${favs.length})</h3>
      ${favs.length ? `<div class="inline favtools"><button type="button" data-compare disabled>Comparer la sélection</button>
        <button type="button" class="sec" data-fav-csv>Exporter (CSV)</button></div>
        <p id="favSelMsg" class="hint" role="status"></p>
        <ul class="favlist">${favs.map(favCardHtml).join("")}</ul>`
        : `<p class="hint">Aucun favori. Utilisez l'étoile ☆ d'une ligne de résultat ou d'une fiche pour garder un bien de côté.</p>`}
    </section>
    ${typeof savSectionHtml === "function" ? savSectionHtml() : ""}`;
  favSelStatus();
  if (focus && focus !== "favTitle") document.getElementById(focus)?.focus();
}

// --- Vue Comparateur -----------------------------------------------------------
function favCompareHtml(model, missing) {
  const head = model.head.map(h => `<th scope="col"><a href="${Router.ficheHash(h.numero)}">${esc(h.titre)}</a></th>`).join("");
  const body = model.rows.map(r => `<tr><th scope="row">${esc(r.label)}</th>${r.cells.map(c => `<td>${c.e ? lbl(c.e) + " " : ""}${c.e ? "" : esc(c.t)}</td>`).join("")}</tr>`).join("");
  return `${missing.length ? `<p class="note orange" role="status">Introuvable dans la base ADEME : ${missing.map(esc).join(", ")}.</p>` : ""}
    <div class="cmpwrap" tabindex="0" role="region" aria-label="Tableau comparatif (défilement horizontal)">
      <table class="cmptbl"><caption class="sr">Comparaison de ${model.head.length} biens</caption>
        <thead><tr><td class="cmpcorner"></td>${head}</tr></thead><tbody>${body}</tbody></table></div>`;
}
async function renderComparateur(query) {
  favInitStores();
  const ids = favParseIds(new URLSearchParams(query).get("ids")), token = ++FavUI.cmpToken, hash = location.hash, root = favRoot();
  const top = `<div class="inline favtop"><a class="btnlink" href="#/favoris">← Retour aux favoris</a>
    <button type="button" class="sec" data-copy-cmp>Copier le lien de la comparaison</button></div><h2 id="favTitle" tabindex="-1">Comparateur</h2>`;
  if (ids.length < FAV_COMPARE_MIN) {
    root.innerHTML = top + `<p class="hint">Choisissez 2 à 4 biens dans vos favoris pour les comparer.</p>`;
    return;
  }
  root.innerHTML = top + `<p class="hint" role="status">Chargement des ${ids.length} DPE depuis l'ADEME…</p>`;
  try {
    const p = new URLSearchParams({ size: String(FAV_COMPARE_MAX), select: SEARCH_SELECT.join(","), numero_dpe_in: ids.join(",") });
    const res = await fetch(`${API}?${p}`);
    if (!res.ok) throw new Error("API ADEME : HTTP " + res.status);
    const j = await res.json();
    if (token !== FavUI.cmpToken || location.hash !== hash) return;
    const by = new Map((j.results || []).map(r => [r.numero_dpe, r]));
    const rows = ids.map(i => by.get(i)).filter(Boolean), missing = ids.filter(i => !by.has(i));
    const estims = {};
    for (const f of FavUI.store.list()) if (f.estim) estims[f.numero] = f.estim;
    root.innerHTML = top + (rows.length >= 1 ? favCompareHtml(favCompareModel(rows, estims), missing)
      : `<p class="hint">Aucun de ces DPE n'a été trouvé dans la base ADEME.</p>`);
  } catch (err) {
    if (token !== FavUI.cmpToken || location.hash !== hash) return; // vue quittée : ne pas écraser la vue courante
    root.innerHTML = top + `<p class="hint">Chargement impossible (${esc(err.message)}).</p><button type="button" class="sec" data-retry-cmp>Réessayer</button>`;
  }
}

if (typeof document !== "undefined") {
  const root = favRoot();
  if (root) {
    root.addEventListener("click", e => {
      const t = e.target, b = t.closest("button");
      if (!b) return;
      if (b.dataset.unfav) { FavUI.store.remove(b.dataset.unfav); FavUI.sel.delete(b.dataset.unfav); renderFavoris(); favRefreshButtons(); }
      else if (b.dataset.delSearch) { FavUI.searches.remove(b.dataset.delSearch); delete FavUI.news[b.dataset.delSearch]; favUpdateBadge(); renderFavoris(); }
      else if (b.dataset.openSearch) {
        const s = FavUI.searches.get(b.dataset.openSearch); if (!s) return;
        FavUI.searches.markSeen(s.id); FavUI.news[s.id] = { n: 0, approx: false }; favUpdateBadge(); // le relevé des numéros suit au chargement de la liste
        Router.navigate(s.hash, true);
      } else if (b.hasAttribute("data-compare")) { const ids = [...FavUI.sel].slice(0, FAV_COMPARE_MAX); if (ids.length >= FAV_COMPARE_MIN) Router.navigate(favCompareHash(ids)); }
      else if (b.hasAttribute("data-fav-csv")) downloadCsv(`dpe-favoris-${expDay()}.csv`, FAV_CSV_COLUMNS, FavUI.store.list());
      else if (b.hasAttribute("data-copy-cmp")) {
        copyToClipboard(location.href).then(ok => { b.textContent = ok ? "Lien copié" : "Copie impossible — sélectionnez l'URL"; setTimeout(() => { b.textContent = "Copier le lien de la comparaison"; }, 2000); });
      } else if (b.hasAttribute("data-retry-cmp")) renderComparateur(location.hash.split("?")[1] || "");
    });
    root.addEventListener("change", e => {
      const t = e.target;
      if (t.dataset.sel) { t.checked ? FavUI.sel.add(t.dataset.sel) : FavUI.sel.delete(t.dataset.sel); renderFavoris(); document.querySelector(`[data-sel="${CSS.escape(t.dataset.sel)}"]`)?.focus(); }
      else if (t.hasAttribute("data-note")) FavUI.store.setNote(t.dataset.note, t.value);
      else if (t.dataset.rename) FavUI.searches.rename(t.dataset.rename, t.value);
    });
  }
  // Autre onglet : recharger l'état partagé (la dernière écriture ne doit pas écraser l'autre).
  window.addEventListener("storage", e => {
    if (!FavUI.store || (e.key !== null && e.key !== FAV_KEY && e.key !== FAV_SEARCH_KEY)) return;
    FavUI.store.reload(); FavUI.searches.reload();
    favRefreshButtons(); favUpdateBadge();
    if (document.body.dataset.view === "favoris" && !root?.contains(document.activeElement)) renderFavoris();
  });
  document.addEventListener("DOMContentLoaded", () => { favInitStores(); setTimeout(() => { if (!FavUI.checked) { FavUI.checked = true; favCheckNew(); } }, 400); });
}

if (typeof module !== "undefined") module.exports = { FAV_KEY, FAV_SEARCH_KEY, FAV_MAX, FAV_SEARCH_MAX, favFromRow, favClean, favCreateStore, favCreateSearchStore,
  favSearchName, favNormHash, favNewParams, favNewRows, favParseIds, favCompareHash, favCompareModel, FAV_CSV_COLUMNS, favAddDays, favCleanSearch };
