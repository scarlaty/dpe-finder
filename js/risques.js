// P1.5 Risques (API Géorisques v1) : synthèse + détails repliables pour la fiche d'un DPE.
// Fonctions pures (normalisation, synthèse) exportées pour les tests ; le rendu utilise les helpers globaux de core.js ($, esc).
// Sources indépendantes : une source en panne n'empêche pas l'affichage des autres.
// Note API : le paramètre `latlon` attend « longitude,latitude » (inverse de ctx.ll = [lat, lon]).

const RISQ_API = "https://georisques.gouv.fr/api/v1";
const RISQ_ERRIAL = "https://errial.georisques.gouv.fr/";
const RISQ_TIMEOUT = 20000;
const RISQ_R_ICPE = 1000;   // m
const RISQ_R_SOLS = 300;    // m (SIS et anciens sites CASIAS : très denses en ville)
const RISQ_R_TERRAIN = 500; // m (cavités, mouvements de terrain)
const RISQ_PAGE = 100;

const RISQ_RGA = { 1: "Faible", 2: "Moyen", 3: "Fort" };
const RISQ_SISMIQUE = { 1: "Très faible", 2: "Faible", 3: "Modérée", 4: "Moyenne", 5: "Forte" };
const RISQ_RADON = { 1: "Faible", 2: "Moyen", 3: "Élevé" };

// ---------- Pures ----------

// Distance (m) entre deux points [lat, lon] (équirectangulaire, suffisant à l'échelle du km).
function risqDistance([lat1, lon1], [lat2, lon2]) {
  const k = 111320;
  const dy = (lat2 - lat1) * k;
  const dx = (lon2 - lon1) * k * Math.cos((lat1 + lat2) / 2 * Math.PI / 180);
  return Math.hypot(dx, dy);
}

function risqFmtDist(m) {
  if (m == null) return "";
  return m < 1000 ? `${Math.round(m / 10) * 10 || 10} m` : `${(m / 1000).toFixed(1).replace(".", ",")} km`;
}

const risqList = j => (j && Array.isArray(j.data)) ? j.data : [];

function risqLevelNum(v, max) {
  const n = parseInt(v, 10);
  return Number.isFinite(n) && n >= 1 && n <= max ? n : null;
}

// rga?latlon → { niveau: 1|2|3|null, libelle }
function risqRga(j) {
  const niveau = risqLevelNum(j && j.codeExposition, 3);
  return { niveau, libelle: niveau ? RISQ_RGA[niveau] : null };
}

// zonage_sismique → { zone: 1..5|null, libelle }. Si plusieurs communes renvoyées : celle du code INSEE, sinon la zone la plus forte.
function risqSismique(j, insee) {
  const rows = risqList(j).map(x => ({ insee: x.code_insee, zone: risqLevelNum(x.code_zone, 5) })).filter(x => x.zone);
  if (!rows.length) return { zone: null, libelle: null };
  const own = rows.find(x => insee && x.insee === insee);
  const zone = own ? own.zone : Math.max(...rows.map(x => x.zone));
  return { zone, libelle: RISQ_SISMIQUE[zone] };
}

// radon?code_insee → { classe: 1..3|null, libelle }
function risqRadon(j) {
  const rows = risqList(j);
  const classe = rows.length ? risqLevelNum(rows[0].classe_potentiel, 3) : null;
  return { classe, libelle: classe ? RISQ_RADON[classe] : null };
}

// gaspar/risques → { insee, commune, groupes: [{ num, libelle, sous: [libelle] }], inondation: bool }
// Les codes à 2 chiffres sont des catégories (11 Inondation), les codes plus longs en sont des sous-types (112…).
function risqGaspar(j) {
  const d = risqList(j)[0];
  if (!d) return null;
  const det = Array.isArray(d.risques_detail) ? d.risques_detail : [];
  const groupes = det.filter(x => String(x.num_risque).length <= 2).map(x => ({
    num: String(x.num_risque), libelle: x.libelle_risque_long,
    sous: det.filter(y => String(y.num_risque).length > 2 && String(y.num_risque).startsWith(String(x.num_risque))).map(y => y.libelle_risque_long),
  }));
  return { insee: d.code_insee || null, commune: d.libelle_commune || null, groupes, inondation: det.some(x => String(x.num_risque) === "11") };
}

// Inondation : « recensée » si GASPAR la liste pour la commune ou si un AZI / TRI couvre le secteur (≤ rayon de recherche).
// Ce sont des données communales / de secteur, pas une exposition établie à l'adresse.
// null (→ « Non disponible ») si aucune source n'a répondu, ou si GASPAR a échoué et que AZI / TRI ne signalent rien (absence non prouvée).
function risqInondation(gaspar, azi, tri) {
  if (gaspar == null && azi == null && tri == null) return null;
  const sources = [];
  // libelle_tri vaut « TRI Lille » (API réelle) ou « Lyon » (anciennes réponses) : pas de « TRI TRI Lille ».
  for (const x of risqList(tri)) if (x.libelle_tri) sources.push(/^TRI\b/i.test(String(x.libelle_tri).trim()) ? String(x.libelle_tri).trim() : `TRI ${x.libelle_tri}`);
  for (const x of risqList(azi)) if (x.libelle_azi) sources.push(x.libelle_azi);
  if (gaspar == null && sources.length === 0) return null;
  const oui = !!(gaspar && gaspar.inondation) || sources.length > 0;
  return { oui, sources: [...new Set(sources)] };
}

// Distance (m) d'un point [lat, lon] à une géométrie GeoJSON : 0 si dedans (Polygon), sinon distance au sommet le plus proche.
function risqGeomDist(geom, ll) {
  if (!geom || !geom.coordinates || !ll) return null;
  const [lat, lon] = ll;
  const inRing = ring => {
    let inside = false;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const [xi, yi] = ring[i], [xj, yj] = ring[j];
      if ((yi > lat) !== (yj > lat) && lon < (xj - xi) * (lat - yi) / (yj - yi) + xi) inside = !inside;
    }
    return inside;
  };
  let best = Infinity;
  const vertices = ring => { for (const [x, y] of ring) best = Math.min(best, risqDistance(ll, [y, x])); };
  if (geom.type === "Point") return risqDistance(ll, [geom.coordinates[1], geom.coordinates[0]]);
  const polys = geom.type === "Polygon" ? [geom.coordinates] : geom.type === "MultiPolygon" ? geom.coordinates : [];
  for (const p of polys) {
    if (p[0] && inRing(p[0]) && !p.slice(1).some(inRing)) return 0;
    for (const ring of p) vertices(ring);
  }
  return Number.isFinite(best) ? best : null;
}

const risqSeveso = s => !!s && /seveso/i.test(String(s)) && !/^\s*non/i.test(String(s));

// installations_classees → liste triée par distance ; écarte les entrées « Non ICPE ».
function risqIcpe(j, ll) {
  const items = risqList(j).filter(x => !/^\s*non\s+icpe/i.test(x.regime || "")).map(x => ({
    nom: x.raisonSociale || "(sans nom)",
    adresse: [x.adresse1, x.codePostal, x.commune].filter(Boolean).join(" ").trim(),
    dist: ll && x.latitude != null && x.longitude != null ? risqDistance(ll, [x.latitude, x.longitude]) : null,
    seveso: risqSeveso(x.statutSeveso), statutSeveso: x.statutSeveso || null,
    regime: x.regime || null, etat: x.etatActivite || null,
  }));
  items.sort((a, b) => (a.dist ?? 1e9) - (b.dist ?? 1e9));
  return { items, seveso: items.filter(x => x.seveso).length, total: (j && j.results) || items.length };
}

// ssp/casias (anciens sites industriels) et ssp/conclusions_sis (secteurs d'information sur les sols).
function risqSols(j, ll, kind) {
  const items = risqList(j).map(x => ({
    kind,
    nom: x.nom_etablissement || x.nom || "(sans nom)",
    adresse: x.adresse || "",
    statut: x.statut || x.statut_classification || null,
    url: /^https:\/\//.test(x.fiche_risque || "") ? x.fiche_risque : null,
    dist: risqGeomDist(x.geom, ll),
  }));
  items.sort((a, b) => (a.dist ?? 1e9) - (b.dist ?? 1e9));
  return { items, total: (j && j.results) || items.length };
}

// cavites / mvt : points avec longitude/latitude.
function risqPoints(j, ll, kind) {
  const items = risqList(j).map(x => ({
    kind,
    nom: kind === "mvt" ? [x.type, x.lieu].filter(Boolean).join(" · ") : [x.type, x.nom].filter(Boolean).join(" · "),
    date: x.date_debut || null,
    dist: ll && x.latitude != null && x.longitude != null ? risqDistance(ll, [x.latitude, x.longitude]) : null,
  }));
  items.sort((a, b) => (a.dist ?? 1e9) - (b.dist ?? 1e9));
  return { items, total: (j && j.results) || items.length };
}

// Synthèse : liste de pastilles { key, k, v, s, level: ok|warn|high|na, star }.
// `d` : résultats normalisés (null = source indisponible). `maison` : met l'argile en avant.
function risqSynthese(d, maison) {
  const na = (key, k, s) => ({ key, k, v: "Non disponible", s: s || "", level: "na" });
  const pills = [];

  const rga = d.rga;
  pills.push(rga && rga.niveau ? {
    key: "rga", k: "Argiles (retrait-gonflement)", v: rga.libelle, level: ["", "ok", "warn", "high"][rga.niveau],
    s: maison ? (rga.niveau >= 2 ? "À vérifier avant achat : fissures de fondations" : "Peu concerné") : "Concerne surtout les maisons", star: !!maison,
  } : na("rga", "Argiles (retrait-gonflement)", "Source indisponible ou hors zone"));

  const sis = d.sismique;
  pills.push(sis && sis.zone ? {
    key: "sismique", k: "Sismicité", v: `${sis.zone} / 5`, s: sis.libelle, level: sis.zone <= 2 ? "ok" : sis.zone === 3 ? "warn" : "high",
  } : na("sismique", "Sismicité"));

  const rad = d.radon;
  pills.push(rad && rad.classe ? {
    key: "radon", k: "Radon", v: `Classe ${rad.classe} / 3`, s: `Potentiel ${rad.libelle.toLowerCase()}`, level: ["", "ok", "warn", "high"][rad.classe],
  } : na("radon", "Radon", "Commune non renseignée"));

  const ino = d.inondation;
  pills.push(ino ? {
    key: "inondation", k: "Inondation (commune / secteur)", v: ino.oui ? "Recensée" : "Non recensée", level: ino.oui ? "warn" : "ok",
    s: ino.oui ? (ino.sources.length ? "Recensé sur le secteur : " + ino.sources.slice(0, 2).join(" · ") : "Recensé sur la commune") + " — pas une exposition établie à l'adresse" : "Aucun recensement communal ni AZI / TRI",
  } : na("inondation", "Inondation"));

  if (d.icpe) pills.push({
    key: "icpe", k: `Industries (ICPE) ≤ ${RISQ_R_ICPE / 1000} km`, v: String(d.icpe.items.length),
    s: d.icpe.seveso ? `dont ${d.icpe.seveso} Seveso` : "aucune Seveso", level: d.icpe.seveso ? "high" : d.icpe.items.length > 10 ? "warn" : "ok",
  });
  if (d.sis || d.casias) {
    const nSis = d.sis ? d.sis.items.length : null, nCas = d.casias ? d.casias.total : null;
    pills.push({
      key: "sols", k: `Sols pollués ≤ ${RISQ_R_SOLS} m`, v: nSis == null ? `${nCas} anciens sites` : String(nSis),
      s: [nSis != null ? "secteurs SIS" : "", nSis != null && nCas != null ? `${nCas} anciens sites industriels` : ""].filter(Boolean).join(" · "),
      level: nSis ? "high" : nCas ? "warn" : "ok",
    });
  }
  if (d.cavites || d.mvt) {
    const nC = d.cavites ? d.cavites.total : 0, nM = d.mvt ? d.mvt.total : 0;
    pills.push({
      key: "terrain", k: `Cavités / mouvements de terrain ≤ ${RISQ_R_TERRAIN} m`, v: `${nC} / ${nM}`, s: "cavités / mouvements", level: nM ? "high" : nC ? "warn" : "ok",
    });
  }
  return pills;
}

// ---------- Réseau ----------

async function risqGet(path, params) {
  const url = `${RISQ_API}/${path}?${new URLSearchParams(params)}`;
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), RISQ_TIMEOUT);
  try {
    const res = await fetch(url, { signal: ctl.signal });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.json();
  } finally { clearTimeout(t); }
}

// ---------- Rendu ----------

function risqStyle() {
  if (typeof document === "undefined" || document.getElementById("risq-style")) return;
  const s = document.createElement("style");
  s.id = "risq-style";
  s.textContent = `
:root { --risq-ok:#2da44e; --risq-warn:#d4a017; --risq-high:#d7221f; --risq-na:#9aa4b2; }
.risq-grid { display:grid; grid-template-columns:repeat(auto-fit,minmax(170px,1fr)); gap:10px; margin:8px 0 12px; }
.risq-grid .kpi { border-left:4px solid var(--risq-na); }
.risq-grid .kpi.risq-ok { border-left-color:var(--risq-ok); }
.risq-grid .kpi.risq-warn { border-left-color:var(--risq-warn); }
.risq-grid .kpi.risq-high { border-left-color:var(--risq-high); }
.risq-grid .kpi.risq-na .v { font-size:14px; color:var(--muted); }
.risq-grid .kpi.risq-star { background:#fffaf0; order:-1; }
.risq-grid .kpi .v { font-size:18px; }
.risq details { margin:6px 0; border:1px solid var(--line); border-radius:8px; padding:6px 10px; }
.risq summary { cursor:pointer; font-weight:600; }
.risq details > .tbl, .risq details > ul { margin-top:6px; }
.risq ul { margin:0; padding-left:18px; }
.risq .risq-note { margin:10px 0 0; }
.risq .risq-retry { width:auto; padding:4px 12px; margin-left:8px; }
.risq .risq-err { color:#8a4b00; }
`;
  document.head.appendChild(s);
}

function risqRetryBtn() { return `<button type="button" class="risq-retry" data-risq-retry>Réessayer</button>`; }

function risqRows(items, cols, limit) {
  const shown = items.slice(0, limit);
  const head = `<tr>${cols.map(c => `<th>${esc(c.h)}</th>`).join("")}</tr>`;
  const body = shown.map(x => `<tr>${cols.map(c => `<td>${c.f(x)}</td>`).join("")}</tr>`).join("");
  const more = items.length > limit ? `<p class="hint">+ ${items.length - limit} autres non affichés.</p>` : "";
  return `<div class="tbl"><table><thead>${head}</thead><tbody>${body}</tbody></table></div>${more}`;
}

function risqRender(d, maison, failed) {
  const pills = risqSynthese(d, maison);
  let h = `<div class="risq-grid">${pills.map(p => `<div class="kpi risq-${p.level}${p.star ? " risq-star" : ""}">
    <div class="k">${esc(p.k)}</div><div class="v">${esc(p.v)}</div><div class="s">${esc(p.s)}</div></div>`).join("")}</div>`;

  if (failed.length) h += `<p class="hint risq-err" role="status">Sources indisponibles : ${esc(failed.join(", "))}. ${risqRetryBtn()}</p>`;

  const dist = x => x.dist == null ? "" : esc(risqFmtDist(x.dist));
  if (d.icpe && d.icpe.items.length) {
    h += `<details><summary>Installations classées (ICPE) à proximité (${d.icpe.items.length})</summary>${risqRows(d.icpe.items, [
      { h: "Distance", f: dist }, { h: "Établissement", f: x => esc(x.nom) + (x.seveso ? ` <span class="tag" style="background:#fde2e1;color:#8a1b19">${esc(x.statutSeveso)}</span>` : "") },
      { h: "Adresse", f: x => esc(x.adresse) }, { h: "Régime", f: x => esc(x.regime || "") },
    ], 15)}</details>`;
  }
  const sols = [...(d.sis ? d.sis.items : []), ...(d.casias ? d.casias.items : [])];
  if (sols.length) {
    h += `<details><summary>Sites et sols pollués à proximité (${sols.length}${d.casias && d.casias.total > d.casias.items.length ? "+" : ""})</summary>${risqRows(sols, [
      { h: "Distance", f: dist }, { h: "Type", f: x => x.kind === "sis" ? "Secteur d'information sur les sols" : "Ancien site industriel" },
      { h: "Nom", f: x => x.url ? `<a target="_blank" rel="noopener" href="${esc(x.url)}">${esc(x.nom)}</a>` : esc(x.nom) },
      { h: "Adresse", f: x => esc(x.adresse) }, { h: "Statut", f: x => esc(x.statut || "") },
    ], 15)}</details>`;
  }
  const terrain = [...(d.cavites ? d.cavites.items : []), ...(d.mvt ? d.mvt.items : [])].sort((a, b) => (a.dist ?? 1e9) - (b.dist ?? 1e9));
  if (terrain.length) {
    h += `<details><summary>Cavités et mouvements de terrain à proximité (${terrain.length})</summary>${risqRows(terrain, [
      { h: "Distance", f: dist }, { h: "Type", f: x => x.kind === "mvt" ? "Mouvement de terrain" : "Cavité" },
      { h: "Détail", f: x => esc(x.nom) }, { h: "Date", f: x => esc(x.date || "") },
    ], 15)}</details>`;
  }
  if (d.gaspar && d.gaspar.groupes.length) {
    h += `<details><summary>Risques recensés sur la commune${d.gaspar.commune ? ` (${esc(d.gaspar.commune)})` : ""}</summary><ul>${d.gaspar.groupes.map(g =>
      `<li>${esc(g.libelle)}${g.sous.length ? ` <span class="hint">— ${g.sous.map(esc).join(" ; ")}</span>` : ""}</li>`).join("")}</ul>
      <p class="hint">Base GASPAR : risques connus à l'échelle de la commune, pas de l'adresse.</p></details>`;
  }
  h += `<p class="hint risq-note">Information indicative, ne remplace pas l'état des risques (ERP) obligatoire. <a target="_blank" rel="noopener" href="${RISQ_ERRIAL}">Établir l'état des risques (Géorisques)</a></p>`;
  return h;
}

async function loadRisques(ctx, el) {
  const { r, ll, isCurrent } = ctx;
  risqStyle();
  el.classList.add("risq");
  const insee = r.code_insee_ban || null;
  if (!ll && !insee) { el.innerHTML = `<p class="hint">Ni coordonnées ni code commune : risques indisponibles.</p>`; return; }
  el.innerHTML = `<p class="hint" role="status">Chargement des risques (Géorisques)…</p>`;
  const retry = () => { const b = el.querySelector("[data-risq-retry]"); if (b) b.onclick = () => loadRisques(ctx, el); };

  const lonlat = ll ? `${ll[1].toFixed(6)},${ll[0].toFixed(6)}` : null;
  const around = rayon => ({ latlon: lonlat, rayon, page_size: RISQ_PAGE });
  const radonCall = async code => risqRadon(await risqGet("radon", { code_insee: code }));
  // [clé affichée, promesse] : toutes lancées en parallèle.
  const jobs = [
    ["Risques de la commune", ll ? risqGet("gaspar/risques", { latlon: lonlat }).then(risqGaspar) : risqGet("gaspar/risques", { code_insee: insee }).then(risqGaspar)],
    ["Sismicité", (ll ? risqGet("zonage_sismique", { latlon: lonlat }) : risqGet("zonage_sismique", { code_insee: insee })).then(j => risqSismique(j, insee))],
    ["Radon", insee ? radonCall(insee) : Promise.resolve(null)],
  ];
  if (ll) jobs.push(
    ["Argiles", risqGet("rga", { latlon: lonlat }).then(risqRga)],
    ["Zones inondables (AZI)", risqGet("gaspar/azi", around(RISQ_R_ICPE))],
    ["Territoires à risque d'inondation (TRI)", risqGet("gaspar/tri", around(RISQ_R_ICPE))],
    ["Installations classées", risqGet("installations_classees", around(RISQ_R_ICPE)).then(j => risqIcpe(j, ll))],
    ["Sites pollués (SIS)", risqGet("ssp/conclusions_sis", around(RISQ_R_SOLS)).then(j => risqSols(j, ll, "sis"))],
    ["Anciens sites industriels (CASIAS)", risqGet("ssp/casias", around(RISQ_R_SOLS)).then(j => risqSols(j, ll, "casias"))],
    ["Cavités", risqGet("cavites", around(RISQ_R_TERRAIN)).then(j => risqPoints(j, ll, "cavites"))],
    ["Mouvements de terrain", risqGet("mvt", around(RISQ_R_TERRAIN)).then(j => risqPoints(j, ll, "mvt"))],
  );
  const res = await Promise.allSettled(jobs.map(j => j[1]));
  if (!isCurrent()) return;
  const out = {}, failed = [];
  jobs.forEach(([name], i) => { if (res[i].status === "fulfilled") out[name] = res[i].value; else failed.push(name); });

  // Radon : le référentiel n'est pas homogène pour les villes à arrondissements (Lyon : 69383 répond classe 1, mais 69123 est vide). Si le code de la fiche ne donne rien, on retente avec le code commune renvoyé par GASPAR.
  let radon = out["Radon"] || null;
  if (!(radon && radon.classe) && out["Risques de la commune"] && out["Risques de la commune"].insee && out["Risques de la commune"].insee !== insee) {
    try { radon = await radonCall(out["Risques de la commune"].insee); const i = failed.indexOf("Radon"); if (i >= 0) failed.splice(i, 1); } catch (e) { /* conservé tel quel */ }
    if (!isCurrent()) return;
  }
  const gaspar = out["Risques de la commune"] || null;
  const azi = out["Zones inondables (AZI)"], tri = out["Territoires à risque d'inondation (TRI)"];
  const d = {
    gaspar, sismique: out["Sismicité"] || null, radon, rga: out["Argiles"] || null,
    inondation: risqInondation(gaspar, azi, tri),
    icpe: out["Installations classées"] || null, sis: out["Sites pollués (SIS)"] || null, casias: out["Anciens sites industriels (CASIAS)"] || null,
    cavites: out["Cavités"] || null, mvt: out["Mouvements de terrain"] || null,
  };
  if (failed.length === jobs.length) {
    el.innerHTML = `<p class="hint risq-err" role="alert">Impossible de joindre Géorisques. ${risqRetryBtn()}</p>`;
    retry(); return;
  }
  el.innerHTML = risqRender(d, r.type_batiment === "maison", failed);
  retry();
}

if (typeof module !== "undefined") module.exports = {
  risqDistance, risqFmtDist, risqRga, risqSismique, risqRadon, risqGaspar, risqInondation, risqGeomDist,
  risqIcpe, risqSols, risqPoints, risqSynthese,
};
