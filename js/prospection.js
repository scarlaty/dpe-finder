// Onglet « Prospection » (P3.4) : DPE récemment établis sur un secteur, en tableau, carte et CSV, avec prospections enregistrées.
// Partie « pure » testable sous Node (tests/prospection.test.js) ; l'interface (DOM) n'est activée que dans un navigateur.
// Noms préfixés pro / PRO_ : les scripts classiques partagent la même portée globale.
//
// État dans le hash : #/prospection?loc=69003,69006&jours=30&type=appartement&etiq=F,G

const PRO_JOURS = [7, 15, 30, 60, 90];
const PRO_JOURS_DEF = 30;
const PRO_LETTRES = "ABCDEFG";
const PRO_PAGE = 500;          // lignes par page demandée à l'ADEME
const PRO_CAP = 2000;          // plafond de lignes chargées (le total ADEME reste affiché)
const PRO_KEY = "dpef:v1:prospections";
const PRO_SAVED_MAX = 12;      // prospections enregistrées au plus
const PRO_RECUL = 30;          // marge (jours) sur la date de réception ADEME : les DPE sont publiés avec retard (cf. FAV_RECUL de favoris.js)
const PRO_SELECT = ["numero_dpe", "adresse_ban", "complement_adresse_logement", "complement_adresse_batiment", "nom_residence",
  "numero_etage_appartement", "type_batiment", "surface_habitable_logement", "etiquette_dpe", "etiquette_ges",
  "conso_5_usages_par_m2_ep", "date_etablissement_dpe", "date_reception_dpe", "code_departement_ban",
  "coordonnee_cartographique_x_ban", "coordonnee_cartographique_y_ban"];

// --- Dates (locales : pas de décalage de fuseau) ----------------------------
const proIso = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
function proAddDays(iso, n) {
  const [y, m, d] = String(iso).split("-").map(Number);
  return proIso(new Date(y, m - 1, d + n));
}
// « 2026-11-24 » (ou « 2026-11-24T… ») → « 24/11/2026 » ; "" si illisible.
function proFrDate(s) {
  const m = String(s || "").match(/^(\d{4})-(\d{2})-(\d{2})/);
  return m ? `${m[3]}/${m[2]}/${m[1]}` : "";
}

// --- État de la recherche : { loc, jours, type, etiq[] } -------------------
// Localisation : jetons séparés par virgule, point-virgule ou espace, en majuscules (2A, 2B), sans doublon.
function proNormLoc(v) {
  const out = [];
  for (const t of String(v ?? "").slice(0, 200).split(/[,;\s]+/).filter(Boolean)) {
    const u = t.toUpperCase();
    if (!out.includes(u)) out.push(u);
  }
  return out.join(",");
}
// Étiquettes : lettres A à G uniques, dans l'ordre alphabétique (accepte « F,G », « FG », un tableau) ; [] = toutes (aucun filtre).
function proNormEtiq(v) {
  const s = (Array.isArray(v) ? v.join("") : String(v ?? "")).toUpperCase();
  const l = [...PRO_LETTRES].filter(x => s.includes(x));
  return l.length === PRO_LETTRES.length ? [] : l; // toutes les étiquettes = aucun filtre (état unique, hash court)
}
function proNormState(raw) {
  raw = raw || {};
  const jours = parseInt(raw.jours, 10);
  return {
    loc: proNormLoc(raw.loc),
    jours: PRO_JOURS.includes(jours) ? jours : PRO_JOURS_DEF,
    type: raw.type === "appartement" || raw.type === "maison" ? raw.type : "",
    etiq: proNormEtiq(raw.etiq),
  };
}
// Lecture du hash (partie après « ? »).
function proParseQuery(query) {
  const p = new URLSearchParams(String(query || "").replace(/^\?/, ""));
  return proNormState({ loc: p.get("loc"), jours: p.get("jours"), type: p.get("type"), etiq: p.get("etiq") });
}
// Écriture canonique du hash (virgules lisibles, non encodées).
function proBuildHash(state) {
  const s = proNormState(state);
  const parts = [];
  if (s.loc) parts.push("loc=" + encodeURIComponent(s.loc).replace(/%2C/g, ","));
  parts.push("jours=" + s.jours);
  if (s.type) parts.push("type=" + s.type);
  if (s.etiq.length) parts.push("etiq=" + s.etiq.join(","));
  return "#/prospection?" + parts.join("&");
}

// Message d'erreur si la localisation est inutilisable, "" sinon (même règle que js/search.js).
function proValidateLoc(loc) {
  const t = String(loc || "").split(/[,;\s]+/).filter(Boolean);
  if (!t.length) return "Indiquez un code postal ou un département.";
  if (t.every(x => /^\d{5}$/.test(x))) return "";
  if (t.length === 1 && /^(\d{2,3}|2[AB])$/i.test(t[0])) return "";
  return "Localisation : choisissez une commune dans la liste, ou saisissez des codes postaux à 5 chiffres ou un numéro de département.";
}

// Filtres communs (localisation, type, étiquettes) ; lève une Error si la localisation est invalide.
function proFilterParams(state) {
  const s = proNormState(state), err = proValidateLoc(s.loc);
  if (err) throw new Error(err);
  const p = new URLSearchParams();
  const loc = s.loc.split(",");
  if (loc.every(x => /^\d{5}$/.test(x))) p.set("code_postal_ban_in", loc.join(","));
  else p.set("code_departement_ban_eq", loc[0]);
  if (s.type) p.set("type_batiment_eq", s.type);
  // Les sept classes cochées équivalent à aucun filtre (et conservent les DPE sans étiquette).
  if (s.etiq.length && s.etiq.length < PRO_LETTRES.length) p.set("etiquette_dpe_in", s.etiq.join(","));
  return p;
}
// Requête de la liste : DPE établis depuis (aujourd'hui − jours), les plus récents d'abord.
function proBuildParams(state, now = new Date()) {
  const s = proNormState(state), p = proFilterParams(s);
  p.set("date_etablissement_dpe_gte", proAddDays(proIso(now), -s.jours));
  p.set("sort", "-date_etablissement_dpe");
  p.set("size", String(PRO_PAGE));
  p.set("select", PRO_SELECT.join(","));
  return p;
}
// Requête légère de comptage (size=0) : DPE reçus par l'ADEME depuis « since ».
function proCountParams(state, since) {
  const p = proFilterParams(state);
  p.set("date_reception_dpe_gte", since);
  p.set("size", "0");
  return p;
}

// --- Compteurs de « nouveaux DPE » ------------------------------------------
// Principe (le plus simple qui reste juste) : à chaque consultation on mémorise un jour plancher « since » (= jour − PRO_RECUL) et le
// nombre de DPE reçus par l'ADEME depuis ce plancher (« baseline »). Plus tard, le même comptage avec le MÊME plancher, moins la
// baseline, donne les DPE arrivés depuis : un DPE établi avant la visite mais publié après est bien compté (la marge couvre le retard
// de publication), et aucun DPE n'est compté deux fois puisque la baseline contient déjà tous ceux connus (pas de liste de numéros).
// Limite : un DPE supprimé par l'ADEME entre-temps compense un nouveau ; le compteur est alors sous-estimé de 1.
function proNewCount(total, baseline) {
  if (!Number.isFinite(total) || baseline == null || !Number.isFinite(baseline)) return null;
  return Math.max(0, total - baseline);
}

// --- Lecture paginée --------------------------------------------------------
// fetchJson(url) → { total, results, next } ; isStale() → true si une autre recherche a pris le relais (retourne alors null).
async function proFetchPages(fetchJson, url, cap = PRO_CAP, isStale = () => false) {
  let rows = [], total = 0;
  while (url) {
    const j = await fetchJson(url);
    if (isStale()) return null;
    total = Number.isFinite(j.total) ? j.total : total;
    const res = Array.isArray(j.results) ? j.results : [];
    rows = rows.concat(res);
    if (rows.length >= cap) { rows = rows.slice(0, cap); break; }
    url = res.length ? j.next || null : null;
  }
  return { rows, total: Math.max(total, rows.length), truncated: total > rows.length };
}

// Du plus récent au plus ancien (établissement, puis réception) ; tri stable, sans modifier le tableau d'origine.
function proSortRows(rows) {
  const k = (r, f) => String(r[f] || "");
  return rows.map((r, i) => [r, i]).sort((a, b) =>
    k(b[0], "date_etablissement_dpe").localeCompare(k(a[0], "date_etablissement_dpe"))
    || k(b[0], "date_reception_dpe").localeCompare(k(a[0], "date_reception_dpe")) || a[1] - b[1]).map(x => x[0]);
}

// Synthèse : { A:n, …, G:n, "?":n } ("?" = sans étiquette valide).
function proCountByLabel(rows) {
  const c = { "?": 0 };
  for (const l of PRO_LETTRES) c[l] = 0;
  for (const r of rows || []) {
    const e = String(r.etiquette_dpe || "").trim().toUpperCase();
    c[PRO_LETTRES.includes(e) && e.length === 1 ? e : "?"]++;
  }
  return c;
}

// Complément nettoyé (complementParts de js/rules.js : références de dossier et noms de client écartés) ; repli brut hors navigateur.
const proComplement = r => typeof complementParts === "function" ? complementParts(r).map(x => x.v).join(" · ")
  : [r.complement_adresse_logement, r.complement_adresse_batiment, r.nom_residence,
    r.numero_etage_appartement ? `étage ${r.numero_etage_appartement}` : ""].filter(Boolean).join(" · ");

// Localisation saisie avec des noms de commune (« Roubaix », « 59100 Roubaix, Tourcoing ») : chaque élément (séparé par une
// virgule ou un point-virgule) contenant au moins deux lettres est cherché par chercher(nom) → [{ nom, codesPostaux }] (la commune
// la plus peuplée d'abord, geo.api.gouv.fr) et remplacé par ses codes postaux ; les codes déjà présents dans l'élément sont gardés.
// Renvoie { loc, communes:[noms retenus], homonymes:[noms], ambigus } ; lève une Error lisible si une commune est introuvable.
// ambigus : [{ index (rang de l'élément dans proElementsLoc), nom, choix:[communes du même nom, la plus peuplée d'abord] }] pour
// chaque nom saisi sans code postal que portent plusieurs communes : la validation s'arrête et propose la liste de choix (loc retient
// provisoirement la plus peuplée).
const proVeutCommune = t => /\p{L}.*\p{L}/u.test(String(t ?? ""));
// Éléments de la saisie (séparés par virgules ou points-virgules), comme les lit proResoudreLoc.
const proElementsLoc = raw => String(raw ?? "").slice(0, 200).split(/[,;]+/).map(x => x.trim()).filter(Boolean);
async function proResoudreLoc(raw, chercher) {
  const out = [], communes = [], homonymes = [], ambigus = [];
  const ajoute = x => { const u = String(x).toUpperCase(); if (u && !out.includes(u)) out.push(u); };
  for (const [index, el] of proElementsLoc(raw).entries()) {
    if (!proVeutCommune(el)) { el.split(/\s+/).filter(Boolean).forEach(ajoute); continue; }
    const codes = el.match(/(?:^|\s)\d{5}(?=\s|$)/g) || [];
    const nom = el.replace(/(?:^|\s)\d{5}(?=\s|$)/g, " ").replace(/\s+/g, " ").trim();
    codes.forEach(c => ajoute(c.trim()));
    const liste = await chercher(nom), c = liste && liste[0];
    if (!c || !Array.isArray(c.codesPostaux) || !c.codesPostaux.length)
      throw new Error(`Commune « ${nom} » introuvable : vérifiez l'orthographe ou saisissez son code postal.`);
    if (!codes.length) c.codesPostaux.forEach(ajoute); // « 59100 Roubaix » : le code saisi suffit
    communes.push(c.nom);
    const choix = liste.filter(x => x && typeof x.nom === "string" && x.nom.toLowerCase() === c.nom.toLowerCase()
      && Array.isArray(x.codesPostaux) && x.codesPostaux.length);
    if (choix.length > 1) {
      homonymes.push(c.nom);
      if (!codes.length) ambigus.push({ index, nom: c.nom, choix, incomplet: liste.length >= 8 }); // 8 : limite de srchCommunesUrl // « 93200 Saint-Denis » : le code saisi départage déjà
    }
  }
  return { loc: out.join(","), communes, homonymes, ambigus };
}
// Commune choisie dans la liste des homonymes : l'élément de rang index de la saisie est remplacé par ses codes postaux (les autres
// éléments sont gardés tels quels, ils seront résolus à la validation suivante).
function proChoisirHomonyme(raw, index, commune) {
  const els = proElementsLoc(raw), cps = commune && Array.isArray(commune.codesPostaux) ? commune.codesPostaux.filter(x => /^\d{5}$/.test(String(x))) : [];
  if (!cps.length || !(index >= 0 && index < els.length)) return els.join(", ");
  els.splice(index, 1, ...cps.map(String));
  return [...new Set(els)].join(", ");
}
// Message de la validation arrêtée sur des homonymes (champ en erreur, liste de choix ouverte).
function proMessageHomonyme(a) {
  return a.incomplet
    ? `Plusieurs communes s'appellent « ${a.nom} » (${a.choix.length} dans la liste, peut-être d'autres) : choisissez la bonne dans la liste, ou saisissez son code postal avec le nom (« ${a.nom} 12345 »).`
    : `Plusieurs communes s'appellent « ${a.nom} » (${a.choix.length} dans la liste) : choisissez la bonne dans la liste, ou saisissez son code postal.`;
}
// Message après résolution : codes retenus et codes postaux partagés entre communes (homonymes : choisis avant, proMessageHomonyme).
function proMessageResolution(r, champ) {
  if (!r || !r.communes.length) return "";
  return `Codes postaux retenus pour ${r.communes.join(", ")} : ${champ}. Un code postal peut couvrir plusieurs communes : leurs DPE sont inclus.`;
}

// Colonnes du CSV. rental(etiquette, département) → { label } (rentalStatus de rules.js), injecté pour rester testable.
function proCsvColumns(rental) {
  const n = v => v == null || v === "" || !Number.isFinite(Number(v)) ? null : Number(v);
  return [
    { h: "Adresse", get: r => r.adresse_ban || "" },
    { h: "Complément", get: r => proComplement(r) },
    { h: "Type", get: r => r.type_batiment || "" },
    { h: "Surface (m²)", get: r => n(r.surface_habitable_logement) },
    { h: "Étiquette DPE", get: r => r.etiquette_dpe || "" },
    { h: "Étiquette GES", get: r => r.etiquette_ges || "" },
    { h: "Consommation (kWh/m²/an)", get: r => n(r.conso_5_usages_par_m2_ep) },
    { h: "Date d'établissement", get: r => proFrDate(r.date_etablissement_dpe) },
    { h: "Date de réception", get: r => proFrDate(r.date_reception_dpe) },
    { h: "Statut location", get: r => rental(r.etiquette_dpe, r.code_departement_ban).label },
    { h: "N° DPE", get: r => r.numero_dpe || "" },
  ];
}

// --- Prospections enregistrées ---------------------------------------------
function proDefaultName(state) {
  const s = proNormState(state);
  const parts = [s.loc.split(",").join(", "), `${s.jours} jours`];
  if (s.type) parts.push(s.type);
  if (s.etiq.length && s.etiq.length < PRO_LETTRES.length) parts.push("classe " + s.etiq.join(", "));
  return parts.join(" · ").slice(0, 100);
}
// Enregistrement relu du stockage : champs inconnus écartés, types forcés, hash recalculé ; null si inexploitable.
function proCleanSaved(s) {
  if (!s || typeof s !== "object" || typeof s.id !== "string" || !s.id || !s.d || typeof s.d !== "object") return null;
  const d = proNormState(s.d);
  if (proValidateLoc(d.loc)) return null;
  const day = v => typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : "";
  const name = typeof s.name === "string" ? s.name.trim().slice(0, 100) : "";
  const seen = day(s.seen) || proIso();
  return {
    id: s.id.slice(0, 40), name: name || proDefaultName(d), d, hash: proBuildHash(d),
    seen, since: day(s.since) || proAddDays(seen, -PRO_RECUL),
    baseline: typeof s.baseline === "number" && Number.isFinite(s.baseline) && s.baseline >= 0 ? Math.floor(s.baseline) : null,
    created: day(s.created),
  };
}

// Magasin : liste JSON dans un Storage (ou null → mémoire seule). Chaque écriture relit d'abord le stockage (plusieurs onglets) ;
// après un échec d'écriture (quota, navigation privée), la mémoire fait foi. persistent : false si rien n'est conservé.
function proCreateStore(storage) {
  let items = [], failed = false;
  const read = () => {
    if (!storage) return null;
    try {
      const raw = storage.getItem(PRO_KEY);
      if (raw == null) return [];
      const v = JSON.parse(raw);
      // Dédoublonnage par hash : deux entrées anciennes (« A…G » et « sans filtre ») ont désormais le même hash ; la première est gardée.
      const vus = new Set();
      return Array.isArray(v) ? v.map(proCleanSaved).filter(s => s && !vus.has(s.hash) && vus.add(s.hash)).slice(0, PRO_SAVED_MAX) : null;
    } catch { return null; }
  };
  const first = read();
  if (first) items = first;
  const write = () => {
    if (!storage) return false;
    try { storage.setItem(PRO_KEY, JSON.stringify(items)); failed = false; return true; } catch { failed = true; return false; }
  };
  const sync = () => { if (failed || !storage) return; const v = read(); if (v) items = v; };
  const mutate = fn => { sync(); const next = fn(items); if (!next) return false; items = next; return write(); };
  return {
    get persistent() { return !!storage && !failed; },
    list: () => { sync(); return items.slice(); },
    get: id => items.find(s => s.id === id) || null,
    // Retourne { ok, id } ou { ok:false, reason: "doublon" | "limite" | "invalide", id? }.
    add(state, now = new Date(), name) {
      const day = proIso(now);
      const s = proCleanSaved({ id: "p" + now.getTime().toString(36) + Math.random().toString(36).slice(2, 6), name, d: state,
        seen: day, since: proAddDays(day, -PRO_RECUL), baseline: null, created: day });
      if (!s) return { ok: false, reason: "invalide" };
      let res = { ok: true, id: s.id };
      mutate(list => {
        const dup = list.find(x => x.hash === s.hash);
        if (dup) { res = { ok: false, reason: "doublon", id: dup.id }; return null; }
        if (list.length >= PRO_SAVED_MAX) { res = { ok: false, reason: "limite" }; return null; }
        return [...list, s];
      });
      return res;
    },
    remove(id) { mutate(list => list.some(s => s.id === id) ? list.filter(s => s.id !== id) : null); },
    rename(id, name) {
      mutate(list => { const s = list.find(x => x.id === id); if (!s) return null; s.name = String(name || "").trim().slice(0, 100) || proDefaultName(s.d); return list; });
    },
    // Consultation : nouveau jour de référence, plancher recalculé et baseline (comptage mesuré avec ce plancher).
    markSeen(id, now, baseline) {
      mutate(list => {
        const s = list.find(x => x.id === id); if (!s) return null;
        s.seen = proIso(now); s.since = proAddDays(s.seen, -PRO_RECUL);
        s.baseline = Number.isFinite(baseline) && baseline >= 0 ? Math.floor(baseline) : null;
        return list;
      });
    },
  };
}

if (typeof module !== "undefined") module.exports = { PRO_JOURS, PRO_CAP, PRO_PAGE, PRO_RECUL, PRO_KEY, PRO_SAVED_MAX, PRO_SELECT, proIso, proAddDays, proFrDate,
  proNormLoc, proNormEtiq, proNormState, proParseQuery, proBuildHash, proValidateLoc, proFilterParams, proBuildParams, proCountParams,
  proNewCount, proFetchPages, proSortRows, proCountByLabel, proComplement, proCsvColumns, proDefaultName, proCleanSaved, proCreateStore,
  proVeutCommune, proResoudreLoc, proMessageResolution, proElementsLoc, proChoisirHomonyme, proMessageHomonyme };

// ---------------------------------------------------------------------------
// Interface (navigateur uniquement)
// ---------------------------------------------------------------------------
const PRO_COLORS = { A: "#009c6d", B: "#52b153", C: "#a5cc74", D: "#f4e70f", E: "#f0b50f", F: "#eb8235", G: "#d7221f", "?": "#8a94a3" };
const PRO = { pts: [], needFit: false, pendingTouch: null, token: 0, countToken: 0, cur: null, state: null, map: null, layer: null, store: null, counts: {}, busy: false, combo: null };

if (typeof document !== "undefined") {
  const proStorage = () => { try { return typeof localStorage !== "undefined" ? localStorage : null; } catch { return null; } };
  const proNf = n => Number(n).toLocaleString("fr-FR");
  // Vue Prospection réellement affichée (on peut avoir quitté l'onglet pendant un chargement).
  const proActive = () => document.body.dataset.view === "prospection" && location.hash.startsWith("#/prospection");
  const proEl = id => document.getElementById(id);
  const proLL = r => {
    const x = Number(r.coordonnee_cartographique_x_ban), y = Number(r.coordonnee_cartographique_y_ban);
    if (!(x && y) || typeof proj4 === "undefined") return null;
    try { const [lon, lat] = proj4("EPSG:2154", "EPSG:4326", [x, y]); return Number.isFinite(lat) && Number.isFinite(lon) ? [lat, lon] : null; } catch { return null; }
  };
  const proJson = async url => {
    const res = await fetch(url);
    if (!res.ok) throw new Error(`API ADEME : HTTP ${res.status}`);
    return res.json();
  };
  const proStore = () => PRO.store || (PRO.store = proCreateStore(proStorage()));

  function proStatus(text, retry) {
    proEl("proStatus").textContent = text;
    const box = proEl("proActions"); box.innerHTML = "";
    if (retry) {
      if (typeof retryButton === "function") retryButton(box, retry);
      else { const b = document.createElement("button"); b.type = "button"; b.className = "sec"; b.textContent = "Réessayer"; b.addEventListener("click", retry); box.appendChild(b); }
    }
  }
  function proSetBusy(on) { PRO.busy = on; proEl("proGo").disabled = on; }

  function proSkeleton() {
    const view = proEl("proView");
    if (proEl("proForm")) return;
    view.innerHTML = `
      <h2 id="proTitle" tabindex="-1">Prospection : DPE récents d'un secteur</h2>
      <form id="proForm" class="proform" novalidate>
        <div class="prorow">
          <div class="prof prof-loc"><div class="srcombo"><label for="proLoc">Secteur : commune, codes postaux (séparés par des virgules) ou n° de département</label>
            <input id="proLoc" name="loc" maxlength="200" placeholder="Roubaix  —  69003, 69006  —  69" autocomplete="off" role="combobox" aria-autocomplete="list" aria-expanded="false" aria-controls="proLocList">
            <ul id="proLocList" class="srlist" role="listbox" aria-label="Communes suggérées" hidden></ul></div>
            <div id="proSugStatus" class="sr" role="status"></div></div>
          <div class="prof"><label for="proJours">Période</label>
            <select id="proJours" name="jours">${PRO_JOURS.map(j => `<option value="${j}">${j} derniers jours</option>`).join("")}</select></div>
          <div class="prof"><label for="proType">Type de bien</label>
            <select id="proType" name="type"><option value="">Tous</option><option value="appartement">Appartement</option><option value="maison">Maison</option></select></div>
        </div>
        <fieldset class="proetiq"><legend>Étiquettes DPE</legend>
          <div class="prochecks">${[...PRO_LETTRES].map(l => `<label class="prochk"><input type="checkbox" name="etiq" value="${l}"> <span class="lbl ${l}" aria-hidden="true">${l}</span><span class="sr">étiquette ${l}</span></label>`).join("")}</div>
          <div class="inline"><button type="button" class="sec" id="proPass">Passoires F et G</button><button type="button" class="sec" id="proAll">Toutes les étiquettes</button></div>
          <p class="hint">Toutes les cases cochées, ou aucune : pas de filtre sur l'étiquette.</p>
        </fieldset>
        <p id="proLocErr"></p>
        <button type="submit" id="proGo">Rechercher</button>
      </form>
      <p id="proStatus" class="hint" role="status"></p>
      <div id="proActions" class="inline"></div>
      <section id="proResults" hidden>
        <h3 id="proSumTitle" class="sr">Résultats</h3>
        <div id="proSummary"></div>
        <div class="inline proacts">
          <button type="button" class="sec" id="proSave">Enregistrer cette prospection</button>
          <button type="button" class="sec" id="proCsv">Exporter en CSV</button>
        </div>
        <p id="proSaveMsg" class="hint" role="status"></p>
        <div id="proMap" role="region" aria-label="Carte des DPE récents"></div>
        <div class="tbl"><table id="proRes"><caption class="sr">DPE récents, du plus récent au plus ancien</caption>
          <thead><tr><th scope="col">Adresse</th><th scope="col">Complément</th><th scope="col">Type</th><th scope="col">Surface</th><th scope="col">DPE / GES</th>
            <th scope="col">Conso</th><th scope="col">Établi le</th><th scope="col">Reçu le</th><th scope="col"><span class="sr">Fiche</span></th></tr></thead>
          <tbody id="proRows"></tbody></table></div>
      </section>
      <section id="proSaved" aria-labelledby="proSavedTitle">
        <h3 id="proSavedTitle">Prospections enregistrées</h3>
        <p id="proStoreWarn" class="hint warn" hidden>Stockage du navigateur indisponible : vos prospections ne seront conservées que jusqu'à la fermeture de cette page.</p>
        <ul id="proSavedList" class="prolist"></ul>
      </section>
      <div class="pronotes">
        <div class="prorgpd" role="note"><p><b>Données personnelles (RGPD).</b> Les DPE publiés par l'ADEME n'ont pas de champ nominatif, mais leurs zones de saisie libre (complément d'adresse) contiennent parfois le nom du client ou une référence de dossier, que DPE Finder n'écarte qu'en partie ; et une adresse associée à un DPE permet d'identifier indirectement un propriétaire ou un occupant : ce sont des données personnelles. Si vous utilisez ces adresses pour une prospection (courrier déposé ou envoyé), vous en êtes responsable :</p>
          <ul>
            <li>informez les destinataires dans le courrier lui-même : votre identité, l'objet du courrier, l'origine des données (base publique des DPE de l'ADEME) et leur <b>droit de s'opposer</b> à toute nouvelle sollicitation, avec un moyen simple et gratuit de l'exercer ;</li>
            <li>tenez compte des oppositions reçues (liste des adresses à ne plus solliciter) et, hors de cette liste d'opposition, ne conservez pas les adresses au-delà de la campagne ;</li>
            <li>ne rapprochez pas ces adresses d'autres fichiers (ventes DVF, annonces, annuaires) pour retrouver des personnes : la réidentification à partir de DVF est interdite.</li>
          </ul>
          <p>Ce rappel ne vaut pas avis juridique : vérifiez les règles applicables, notamment la <a href="https://www.cnil.fr/fr/la-prospection-commerciale-par-courrier-postal" target="_blank" rel="noopener">fiche de la CNIL sur la prospection par courrier postal</a> (exemples de mentions d'information), avant toute campagne.</p></div>
        <p>Les étiquettes affichées sont celles d'après le recalcul ADEME de 2026 : pour les logements chauffés à l'électricité, l'étiquette est parfois améliorée.</p>
        <p>L'ADEME publie les DPE avec un délai de quelques jours : les plus récents peuvent ne pas encore apparaître.</p>
      </div>`;
    proEl("proForm").addEventListener("submit", e => { e.preventDefault(); proSubmit(); });
    // Suggestions de communes (combobox de js/search.js) : la commune choisie est remplacée par ses codes postaux.
    if (typeof srchCombo === "function" && typeof srchFetchCommunes === "function") {
      const loc = proEl("proLoc");
      PRO.combo = srchCombo({ input: loc, list: proEl("proLocList"), status: proEl("proSugStatus"),
        query: () => { const t = srchLocSplit(loc.value).token; return srchWantsCommune(t) ? t : ""; },
        fetch: srchFetchCommunes, label: srchCommuneLabel,
        pick: c => { loc.value = srchApplyCommune(loc.value, c); formErreurChamp(loc, null); proEl("proSugStatus").textContent = `${c.nom} : ${c.codesPostaux.join(", ")} retenu${c.codesPostaux.length > 1 ? "s" : ""}.`; } });
    }
    proEl("proPass").addEventListener("click", () => proSetEtiq(["F", "G"]));
    proEl("proAll").addEventListener("click", () => proSetEtiq([]));
    proEl("proSave").addEventListener("click", proSaveCurrent);
    proEl("proCsv").addEventListener("click", proExport);
    const list = proEl("proSavedList");
    list.addEventListener("change", e => {
      const input = e.target.closest("input[data-name]"); if (!input) return;
      proStore().rename(input.dataset.name, input.value);
      const s = proStore().get(input.dataset.name); if (s) input.value = s.name;
    });
    list.addEventListener("click", e => {
      const b = e.target.closest("button[data-del]"); if (!b) return;
      proStore().remove(b.dataset.del);
      delete PRO.counts[b.dataset.del];
      proRenderSaved(false);
      proEl("proTitle").focus({ preventScroll: true });
    });
  }

  // Liste vide = toutes les étiquettes : les 7 cases sont cochées (le bouton « Toutes les étiquettes » a un effet visible).
  function proSetEtiq(list) { for (const c of document.querySelectorAll("#proForm input[name=etiq]")) c.checked = !list.length || list.includes(c.value); }
  function proFillForm(st) {
    proEl("proLoc").value = st.loc.split(",").join(", ");
    proEl("proJours").value = String(st.jours);
    proEl("proType").value = st.type;
    proSetEtiq(st.etiq);
  }
  function proFormState() {
    return proNormState({ loc: proEl("proLoc").value, jours: proEl("proJours").value, type: proEl("proType").value,
      etiq: [...document.querySelectorAll("#proForm input[name=etiq]:checked")].map(c => c.value) });
  }

  // Noms de commune saisis sans passer par la liste : remplacés par leurs codes postaux avant la recherche (proResoudreLoc).
  async function proSubmit() {
    const form = proEl("proForm"), champ = proEl("proLoc");
    formEffacerErreurs(form);
    if (proVeutCommune(champ.value)) {
      if (typeof srchFetchCommunes !== "function") { formErreurs(form, [{ champ: "proLoc", message: "Recherche de commune indisponible : saisissez des codes postaux." }], { resume: "proLocErr" }); return; }
      const token = ++PRO.token;
      proSetBusy(true); proStatus("Recherche de la commune…");
      try {
        const r = await proResoudreLoc(champ.value, srchFetchCommunes);
        if (token !== PRO.token) return;
        if (r.ambigus.length) { proStatus(""); proProposerHomonymes(r.ambigus[0]); return; }
        champ.value = r.loc.split(",").join(", ");
        // Note reprise avec les résultats de ce secteur (proStatus est réécrit pendant la recherche).
        PRO.noteLoc = { loc: proNormLoc(r.loc), msg: proMessageResolution(r, champ.value) };
        proStatus(PRO.noteLoc.msg);
      } catch (e) {
        if (token !== PRO.token) return;
        proStatus("");
        const cause = e && e.name === "AbortError" ? "le service des communes n'a pas répondu à temps" : (e && e.message) || "erreur réseau";
        formErreurs(form, [{ champ: "proLoc", message: e && e.message && /introuvable/.test(e.message) ? e.message : `Recherche de la commune impossible (${cause}) : réessayez ou saisissez son code postal.` }], { resume: "proLocErr" });
        return;
      } finally { if (token === PRO.token) proSetBusy(false); }
    }
    const st = proFormState(), err = proValidateLoc(st.loc);
    if (err) { formErreurs(form, [{ champ: "proLoc", message: err }], { resume: "proLocErr" }); return; }
    const hash = proBuildHash(st);
    proSetEtiq(st.etiq); // cases resynchronisées (aucune case cochée → les 7) quel que soit le chemin ci-dessous
    if (location.hash === hash) proRun(st, hash); // même lien : le routeur ne se déclenche pas, on relance la recherche
    else location.hash = hash;
  }

  // Nom porté par plusieurs communes : champ en erreur et liste de choix (combobox des suggestions) ouverte ; la commune choisie
  // remplace ce nom par ses codes postaux, puis la validation reprend (autres noms ambigus proposés à leur tour).
  function proProposerHomonymes(a) {
    const form = proEl("proForm"), champ = proEl("proLoc"), msg = proMessageHomonyme(a), avant = champ.value;
    formErreurs(form, [{ champ: "proLoc", message: msg }], { resume: "proLocErr" });
    if (!PRO.combo || typeof srchCommuneLabel !== "function") return;
    PRO.combo.ouvrir(a.choix, c => {
      if (champ.value !== avant) return; // saisie remplacée sans frappe (retour arrière, lien) : rang de l'élément périmé
      champ.value = proChoisirHomonyme(champ.value, a.index, c);
      formEffacerErreurs(form);
      proEl("proSugStatus").textContent = `${srchCommuneLabel(c)} retenue.`;
      proSubmit();
    }, `${a.choix.length} communes « ${a.nom} » : flèches haut et bas pour choisir, Entrée pour valider.`); // message complet : résumé d'erreur
  }

  // --- Recherche ---
  async function proRun(st, key) {
    const token = ++PRO.token;
    let params;
    try { params = proBuildParams(st); } catch (err) { proSetBusy(false); proStatus(err.message); formErreurs(proEl("proForm"), [{ champ: "proLoc", message: err.message }], { resume: "proLocErr", focus: false }); return; }
    proSetBusy(true); proStatus("Recherche en cours…");
    proEl("proResults").hidden = true; PRO.cur = null; PRO.state = st;
    try {
      const r = await proFetchPages(proJson, `${API}?${params}`, PRO_CAP, () => token !== PRO.token);
      if (!r || token !== PRO.token) return;
      PRO.cur = { state: st, key, rows: proSortRows(r.rows), total: r.total, truncated: r.truncated, since: params.get("date_etablissement_dpe_gte") };
      proRenderResults();
      if (proActive()) proTouchSaved(key, token); else PRO.pendingTouch = key; // consultation comptée au retour sur la vue
    } catch (err) {
      if (token === PRO.token) proStatus("Erreur : " + err.message, () => proRun(st, key));
    } finally { if (token === PRO.token) proSetBusy(false); }
  }

  function proRenderResults() {
    const c = PRO.cur, rows = c.rows;
    proEl("proResults").hidden = false;
    proEl("proSaveMsg").textContent = "";
    const zone = c.state.loc.split(",").join(", ");
    const plural = c.total > 1 ? "s" : "";
    const note = PRO.noteLoc && PRO.noteLoc.loc === c.state.loc && PRO.noteLoc.msg ? " " + PRO.noteLoc.msg : "";
    proStatus((c.total ? `${proNf(c.total)} DPE trouvé${plural}.` : "Aucun DPE trouvé.") + note);
    const counts = proCountByLabel(rows);
    const chips = [...PRO_LETTRES].filter(l => counts[l]).map(l => `<li>${lbl(l)} <b>${proNf(counts[l])}</b></li>`);
    if (counts["?"]) chips.push(`<li><span class="lbl nul">?</span> <b>${proNf(counts["?"])}</b> <span class="hint">sans étiquette</span></li>`);
    let head = c.total
      ? `<p class="prototal"><b>${proNf(c.total)}</b> DPE établi${plural} depuis le ${esc(proFrDate(c.since))} (${c.state.jours} derniers jours) · ${esc(zone)}</p>`
      : `<p class="prototal">Aucun DPE établi depuis le ${esc(proFrDate(c.since))} (${c.state.jours} derniers jours) · ${esc(zone)}. Élargissez la période ou le secteur.</p>`;
    if (c.truncated) head += `<p class="note orange" role="note">Affichage limité aux ${proNf(rows.length)} DPE les plus récents sur ${proNf(c.total)} : réduisez le secteur ou la période, ou précisez le type et les étiquettes.</p>`;
    if (chips.length) head += `<ul class="prosum" aria-label="Répartition par étiquette DPE">${chips.join("")}</ul>`;
    proEl("proSummary").innerHTML = head;
    proEl("proCsv").disabled = !rows.length;
    proEl("proSave").disabled = false;
    proEl("proMap").hidden = !rows.length;
    proEl("proRows").innerHTML = rows.map(r => {
      const adr = esc(r.adresse_ban || "(adresse inconnue)");
      const surf = r.surface_habitable_logement != null && r.surface_habitable_logement !== "" ? `${esc(proNf(r.surface_habitable_logement))} m²` : "";
      const conso = r.conso_5_usages_par_m2_ep != null && r.conso_5_usages_par_m2_ep !== "" ? `${esc(proNf(Math.round(Number(r.conso_5_usages_par_m2_ep))))} kWh/m²/an` : "";
      return `<tr><td data-label="Adresse">${adr}</td><td data-label="Complément">${esc(proComplement(r))}</td><td data-label="Type">${esc(r.type_batiment || "")}</td>`
        + `<td data-label="Surface">${surf}</td><td data-label="DPE / GES">${lbl(r.etiquette_dpe)} ${lbl(r.etiquette_ges)}</td><td data-label="Conso">${conso}</td>`
        + `<td data-label="Établi le">${esc(proFrDate(r.date_etablissement_dpe))}</td><td data-label="Reçu le">${esc(proFrDate(r.date_reception_dpe))}</td>`
        + `<td data-label="Fiche"><a href="${esc(Router.ficheHash(r.numero_dpe))}">Voir la fiche<span class="sr"> : ${adr}</span></a></td></tr>`;
    }).join("");
    proRenderMap();
  }

  // Carte propre à la vue, créée au premier affichage de résultats (le conteneur doit être visible pour être mesuré).
  function proRenderMap() {
    if (typeof L === "undefined" || !PRO.cur) return;
    const el = proEl("proMap");
    if (!PRO.map) {
      const base = baseLayers("Plan");
      PRO.map = L.map(el, { layers: [base.def], preferCanvas: true }).setView([46.6, 2.5], 5);
      L.control.layers(base.layers).addTo(PRO.map);
      PRO.layer = L.layerGroup().addTo(PRO.map);
    }
    PRO.layer.clearLayers();
    const pts = [];
    for (const r of PRO.cur.rows) {
      const ll = proLL(r); if (!ll) continue;
      const e = PRO_LETTRES.includes(String(r.etiquette_dpe || "").toUpperCase()) ? String(r.etiquette_dpe).toUpperCase() : "?";
      const m = L.circleMarker(ll, { radius: 6, color: "#1c2330", weight: 1, fillColor: PRO_COLORS[e], fillOpacity: .9 });
      m.bindPopup(`<b>${esc(r.adresse_ban || "")}</b><br>${lbl(r.etiquette_dpe)} ${lbl(r.etiquette_ges)} · ${esc(proFrDate(r.date_etablissement_dpe))}<br>`
        + `<a href="${esc(Router.ficheHash(r.numero_dpe))}">Voir la fiche</a>`);
      m.addTo(PRO.layer); pts.push(ll);
    }
    PRO.pts = pts; PRO.needFit = true;
    proFit();
  }
  // Cadrage sur les marqueurs : seulement vue visible (une carte masquée a une taille nulle → zoom 0) ; sinon reporté au retour.
  function proFit() {
    if (!PRO.map || !PRO.needFit || !proActive()) return;
    setTimeout(() => {
      if (!proActive()) return;
      PRO.map.invalidateSize();
      if (PRO.pts.length) PRO.map.fitBounds(L.latLngBounds(PRO.pts), { padding: [20, 20], maxZoom: 16 });
      PRO.needFit = false;
    }, 0);
  }

  function proExport() {
    const c = PRO.cur; if (!c || !c.rows.length || typeof downloadCsv !== "function") return;
    const slug = c.state.loc.replace(/[^0-9A-Z]+/g, "-").slice(0, 40);
    downloadCsv(`prospection-${slug}-${c.state.jours}j-${expDay()}.csv`, proCsvColumns(rentalStatus), c.rows);
  }

  // --- Prospections enregistrées ---
  async function proCount(st, since) {
    const j = await proJson(`${API}?${proCountParams(st, since)}`);
    if (!Number.isFinite(j.total)) throw new Error("Réponse ADEME inattendue");
    return j.total;
  }
  async function proSaveCurrent() {
    const c = PRO.cur; if (!c) return;
    const now = new Date(), msg = proEl("proSaveMsg");
    const res = proStore().add(c.state, now);
    if (!res.ok) {
      msg.textContent = res.reason === "doublon" ? "Cette prospection est déjà enregistrée."
        : res.reason === "limite" ? `Limite de ${PRO_SAVED_MAX} prospections atteinte : supprimez-en une.` : "Prospection impossible à enregistrer.";
      return;
    }
    msg.textContent = "Prospection enregistrée.";
    proRenderSaved(false);
    // Baseline : comptage mesuré avec le plancher de la prospection (les DPE de la liste sont donc « déjà vus »).
    try {
      const s = proStore().get(res.id);
      proStore().markSeen(res.id, now, await proCount(s.d, s.since));
      delete PRO.counts[res.id]; proRenderSaved(true);
    } catch { /* sans baseline, le compteur apparaîtra après la prochaine ouverture */ }
  }
  // Une prospection enregistrée vient d'être affichée : elle devient la nouvelle référence de « dernière consultation ».
  async function proTouchSaved(key, token) {
    const s = proStore().list().find(x => x.hash === key); if (!s) return;
    const now = new Date(), since = proAddDays(proIso(now), -PRO_RECUL);
    try {
      const baseline = await proCount(s.d, since);
      if (token !== PRO.token) return;
      proStore().markSeen(s.id, now, baseline);
      delete PRO.counts[s.id]; proRenderSaved(true); // recompte (donc 0 pour celle-ci) ; évite qu’un ancien comptage en vol écrase le nouveau
    } catch { /* la consultation précédente reste la référence */ }
  }
  function proCountText(s) {
    const n = PRO.counts[s.id];
    if (s.baseline == null) return "Compteur disponible après la prochaine ouverture.";
    if (n === undefined) return "Comptage des nouveaux DPE…";
    if (n === null) return "Compteur indisponible pour le moment.";
    return `${n === 0 ? "Aucun" : proNf(n)} nouveau${n > 1 ? "x" : ""} DPE depuis votre dernière consultation (${proFrDate(s.seen)}).`;
  }
  function proRenderSaved(loadCounts = true) {
    const store = proStore(), list = store.list();
    proEl("proStoreWarn").hidden = store.persistent;
    proEl("proSavedList").innerHTML = list.length ? list.map(s => `<li class="procard">
        <label for="pn-${esc(s.id)}">Nom de la prospection</label>
        <input id="pn-${esc(s.id)}" data-name="${esc(s.id)}" value="${esc(s.name)}" maxlength="100">
        <p class="hint" id="pc-${esc(s.id)}">${esc(proCountText(s))}</p>
        <div class="inline"><a class="btnlink" href="${esc(s.hash)}">Ouvrir<span class="sr"> : ${esc(s.name)}</span></a>
        <button type="button" class="sec" data-del="${esc(s.id)}">Supprimer<span class="sr"> : ${esc(s.name)}</span></button></div></li>`).join("")
      : `<li class="hint">Aucune prospection enregistrée. Lancez une recherche puis « Enregistrer cette prospection ».</li>`;
    if (loadCounts) proLoadCounts(list);
  }
  async function proLoadCounts(list) {
    const token = ++PRO.countToken;
    await Promise.all(list.filter(s => s.baseline != null).map(async s => {
      let n;
      try { n = proNewCount(await proCount(s.d, s.since), s.baseline); } catch { n = null; }
      if (token !== PRO.countToken) return;
      PRO.counts[s.id] = n;
      const p = proEl("pc-" + s.id); if (p) p.textContent = proCountText(s);
    }));
  }

  // --- Route #/prospection?… ---
  function routeProspection(query) {
    proSkeleton();
    const st = proParseQuery(query), key = proBuildHash(st);
    proFillForm(st);
    formEffacerErreurs(proEl("proForm"));
    proEl("proLocErr").textContent = "";
    if (proActive()) { window.scrollTo(0, 0); proEl("proTitle").focus({ preventScroll: true }); }
    proRenderSaved(true);
    if (!st.loc) {
      ++PRO.token; proSetBusy(false); PRO.cur = null;
      proEl("proResults").hidden = true;
      proStatus("Indiquez un secteur puis lancez la recherche.");
      return;
    }
    if (PRO.cur && PRO.cur.key === key) { // retour depuis une fiche : résultats déjà chargés, pas de nouvelle requête
      ++PRO.token; proSetBusy(false);
      PRO.needFit = true; proFit();
      if (PRO.pendingTouch === key) { PRO.pendingTouch = null; proTouchSaved(key, PRO.token); }
      return;
    }
    return proRun(st, key);
  }
  window.routeProspection = routeProspection; // appelée par js/router.js
}
