const PANORAMAX = "https://api.panoramax.xyz";
const RADIUS = 40; // mètres autour de l'adresse
const M_PER_DEG = 111320;
let detailToken = 0;

// Distance (m) et cap (°, 0 = nord) du point a vers le point b, approximation locale suffisante à < 1 km.
function distBearing([lat1, lon1], [lat2, lon2]) {
  const dy = (lat2 - lat1) * M_PER_DEG;
  const dx = (lon2 - lon1) * M_PER_DEG * Math.cos(lat1 * Math.PI / 180);
  return { dist: Math.hypot(dx, dy), bearing: (Math.atan2(dx, dy) * 180 / Math.PI + 360) % 360 };
}
function offset([lat, lon], meters, bearing) {
  const b = bearing * Math.PI / 180;
  return [lat + meters * Math.cos(b) / M_PER_DEG, lon + meters * Math.sin(b) / (M_PER_DEG * Math.cos(lat * Math.PI / 180))];
}

const rowEl = num => $(`#res tbody tr[data-num="${CSS.escape(num)}"]`);

// ---------------------------------------------------------------------------
// Fiche : bandeau résumé + sous-onglets (ARIA tabs), chargement paresseux par onglet
// ---------------------------------------------------------------------------
const FICHE_TABS = [
  { id:"bien", label:"Bien" }, { id:"photos", label:"Photos" }, { id:"marche", label:"Marché" },
  { id:"risques", label:"Risques" }, { id:"immeuble", label:"Immeuble" },
  { id:"historique", label:"Historique" }, { id:"travaux", label:"Travaux" },
];
let fiche = null; // fiche affichée : { numero, r, ll, tab, loaded:Set, ctx, satReady }

$("#dTabs").innerHTML = FICHE_TABS.map(t =>
  `<button type="button" role="tab" id="dt-${t.id}" data-tab="${t.id}" aria-controls="dp-${t.id}" aria-selected="false" tabindex="-1">${t.label}</button>`).join("");

const tabAvailable = (f, id) => !(id === "immeuble" && f.r.type_batiment === "maison");
const visibleTabs = () => FICHE_TABS.filter(t => fiche && tabAvailable(fiche, t.id));

function selectTab(tab) {
  const f = fiche; if (!f) return;
  const t = tabAvailable(f, tab) ? tab : "bien";
  if (t !== tab) history.replaceState(null, "", Router.ficheHash(f.numero, t));
  f.tab = t;
  // route() remet « Fiche DPE » à chaque changement d'onglet : l'adresse de la fiche déjà chargée est remise ici.
  if (typeof setPageTitle === "function") setPageTitle(f.r.adresse_ban || f.numero, "Fiche DPE");
  for (const b of $$("#dTabs button")) {
    const on = b.dataset.tab === t;
    b.setAttribute("aria-selected", String(on));
    b.tabIndex = on ? 0 : -1;
  }
  for (const p of $$("#detail .dpanel")) p.hidden = p.id !== "dp-" + t;
  dtabsVoir($(`#dt-${t}`));
  if (t === "photos") showPhotos(f);
  ensureTab(t);
  if (t === "historique") ensureParcelle(f);
  if (typeof parcoursMaj === "function") parcoursMaj(); // parcours « J'ai une annonce » : étape suivante selon l'onglet
}

$("#dTabs").addEventListener("click", e => {
  const b = e.target.closest("button[data-tab]");
  if (b && fiche) Router.openBien(fiche.numero, b.dataset.tab);
});
// Activation manuelle (ARIA APG) : les flèches ne déplacent que le focus (roving tabindex) ;
// Entrée/Espace (clic natif d'un bouton) active l'onglet.
$("#dTabs").addEventListener("keydown", e => {
  const list = visibleTabs(); if (!list.length) return;
  const cur = list.findIndex(t => t.id === document.activeElement?.dataset?.tab);
  let i = cur;
  if (e.key === "ArrowRight") i = (cur + 1) % list.length;
  else if (e.key === "ArrowLeft") i = (cur - 1 + list.length) % list.length;
  else if (e.key === "Home") i = 0;
  else if (e.key === "End") i = list.length - 1;
  else return;
  e.preventDefault();
  for (const b of $$("#dTabs button")) b.tabIndex = b.dataset.tab === list[i].id ? 0 : -1;
  $(`#dt-${list[i].id}`).focus();
});
// Onglets plus larges que l'écran (mobile) : défilement horizontal signalé par un dégradé et des flèches de part et d'autre
// (#dTabsWrap.peut-g / .peut-d, css/a11y.css). Les flèches ne sont qu'une aide à la souris / au toucher (hors ordre de tabulation) :
// au clavier, les flèches gauche/droite parcourent les onglets et l'onglet focalisé est ramené dans la zone visible.
function dtabsMaj() {
  const t = $("#dTabs"), w = $("#dTabsWrap"); if (!t || !w) return;
  const max = t.scrollWidth - t.clientWidth, g = t.scrollLeft > 2, d = t.scrollLeft < max - 2;
  w.classList.toggle("peut-g", g); w.classList.toggle("peut-d", d);
  const fg = w.querySelector(".dtabs-fl.g"), fd = w.querySelector(".dtabs-fl.d");
  if (fg) fg.hidden = !g;
  if (fd) fd.hidden = !d;
}
function dtabsVoir(b) {
  const t = $("#dTabs"); if (!t || !b || t.scrollWidth <= t.clientWidth) return;
  const marge = 32, l = b.offsetLeft, r = l + b.offsetWidth;
  if (l - marge < t.scrollLeft) t.scrollLeft = Math.max(0, l - marge);
  else if (r + marge > t.scrollLeft + t.clientWidth) t.scrollLeft = r + marge - t.clientWidth;
  dtabsMaj();
}
$("#dTabs").addEventListener("scroll", dtabsMaj, { passive:true });
$("#dTabs").addEventListener("focusin", e => { if (e.target.matches("button[data-tab]")) dtabsVoir(e.target); });
window.addEventListener("resize", dtabsMaj);
$("#dTabsWrap")?.addEventListener("click", e => {
  const b = e.target.closest(".dtabs-fl"); if (!b) return;
  const t = $("#dTabs");
  t.scrollBy({ left:(b.classList.contains("g") ? -1 : 1) * Math.max(120, t.clientWidth * 0.7), behavior:matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" }); // mouvement réduit respecté
});
// Le focus quitte la liste d'onglets : le tabindex 0 revient à l'onglet actif.
$("#dTabs").addEventListener("focusout", e => {
  if (!fiche || $("#dTabs").contains(e.relatedTarget)) return;
  for (const b of $$("#dTabs button")) b.tabIndex = b.dataset.tab === fiche.tab ? 0 : -1;
});

// Appelle un module (fonction globale éventuellement absente) ; erreurs → message + « Réessayer ».
const MODULES = {
  energie: () => typeof renderEnergie === "function" ? renderEnergie : null,
  technique: () => typeof renderTechnique === "function" ? renderTechnique : null,
  historique: () => typeof loadHistorique === "function" ? loadHistorique : null,
  travaux: () => typeof loadTravaux === "function" ? loadTravaux : null,
  risques: () => typeof loadRisques === "function" ? loadRisques : null,
  immeuble: () => typeof loadImmeuble === "function" ? loadImmeuble : null,
  parcelle: () => typeof loadParcelle === "function" ? loadParcelle : null,
};
const MODULE_BOX = { energie:"#dEnergie", technique:"#dTechnique", historique:"#dHistorique", travaux:"#dTravaux", risques:"#dRisques", immeuble:"#dImmeuble",
  parcelle:"#dParcelle" };

function runModule(name, f) {
  const el = $(MODULE_BOX[name]), fn = MODULES[name]();
  if (!fn) { el.innerHTML = `<p class="hint">Bientôt disponible.</p>`; return; }
  const fail = err => {
    if (fiche !== f) return;
    console.error(name, err);
    el.innerHTML = `<p class="hint">Chargement impossible (${esc(err?.message || err)}).</p>`;
    const b = document.createElement("button");
    b.type = "button"; b.className = "sec"; b.textContent = "Réessayer";
    b.addEventListener("click", () => runModule(name, f));
    el.appendChild(b);
  };
  try {
    const out = fn(f.ctx, el);
    if (out && typeof out.then === "function") out.then(res => {
      if (name === "historique" && fiche === f) markAlert("historique", !!res?.alert);
    }, fail);
  } catch (err) { fail(err); }
}
// Affiche/masque la pastille d'alerte d'un sous-onglet (appelable par les modules, ex. après « Réessayer »).
function markAlert(tab, on = true) {
  const b = $(`#dt-${tab}`); if (!b) return;
  const dot = b.querySelector(".dot");
  if (on && !dot) b.insertAdjacentHTML("beforeend", ` <span class="dot" role="img" aria-label="alerte"></span>`);
  else if (!on && dot) dot.remove();
}

// Chaque onglet ne charge qu'à sa première ouverture pour la fiche courante.
// Exception : l'historique DPE est chargé à l'ouverture de la fiche pour pouvoir afficher la pastille d'alerte ; en revanche la
// parcelle (cadastre + ventes DVF, ~500 Ko) ne se charge qu'à la première ouverture effective de l'onglet Historique (ensureParcelle).
const TAB_LOADERS = {
  bien: f => { runModule("energie", f); runModule("technique", f); },
  marche: f => {
    // Encadrement des loyers (js/encadrement.js) : indépendant des ventes DVF ; rien hors territoire encadré.
    if (typeof encRenderFiche === "function") try { encRenderFiche({ r:f.r, ll:f.ll, el:$("#dEncadrement") }); } catch (err) { console.error("#dEncadrement", err); }
    if (f.ll || dvfIndisponible(f.r.code_departement_ban, f.r.code_insee_ban)) loadMarket(f.r, f.ll); // Alsace-Moselle / Mayotte : message même sans coordonnées
  },
  risques: f => runModule("risques", f),
  immeuble: f => runModule("immeuble", f),
  historique: f => runModule("historique", f),
  travaux: f => runModule("travaux", f),
};
function ensureParcelle(f) {
  if (f.parcelleDone) return;
  f.parcelleDone = true;
  runModule("parcelle", f);
}
function ensureTab(id) {
  const f = fiche;
  if (!f || f.loaded.has(id) || !TAB_LOADERS[id]) return;
  f.loaded.add(id);
  TAB_LOADERS[id](f);
}

// Photos : la carte aérienne doit être mesurée une fois visible (invalidateSize).
function showPhotos(f) {
  if (!f.ll) return;
  initSatmap();
  satmap.invalidateSize();
  if (f.satReady) return;
  f.satReady = true;
  satmap.setView(f.ll, 20);
  satLayer.clearLayers();
  L.circleMarker(f.ll, { radius:8, weight:3, color:"#fff", fillColor:"#d7221f", fillOpacity:1 }).addTo(satLayer);
  L.circle(f.ll, { radius:RADIUS, weight:1, color:"#fff", dashArray:"4 4", fill:false }).addTo(satLayer);
  loadPhotos(f.ll, ++detailToken);
}

// Les fiches ne doivent pas être indexées (conditions de réutilisation de DVF) : balise robots ajoutée à l'affichage d'une fiche
// et retirée à sa fermeture. Limite : la plupart des robots n'exécutent pas le JavaScript et ne voient donc jamais cette balise ;
// les URL à fragment (#/bien/…) ne sont de toute façon pas indexées séparément de la page d'accueil.
function setNoindex(on) {
  let m = document.querySelector('meta[name="robots"]');
  if (on) {
    if (!m) { m = document.createElement("meta"); m.name = "robots"; document.head.appendChild(m); }
    m.content = "noindex";
  } else if (m && m.content === "noindex") m.remove();
}

// Fiche quittée vers une vue autonome (#/commune…) : closeDetail n'est pas toujours appelé, la balise est donc aussi retirée
// dès que le hash n'est plus celui d'une fiche.
window.addEventListener("hashchange", () => { if (!location.hash.startsWith("#/bien/")) setNoindex(false); });

// Ferme la fiche ; restore : rend la vue liste (carte, focus et position sur la ligne ouverte).
function closeDetail(restore) {
  const numero = S.sel;
  detailToken++; marketToken++; current = null; S.sel = null; fiche = null;
  setNoindex(false);
  if (typeof resetValeurVerte === "function") resetValeurVerte(); // calcul ADEME en vol : ne doit plus rien afficher
  $("#detail").hidden = true;
  if (typeof parcoursMaj === "function") parcoursMaj();
  salesLayer.clearLayers();
  $$("#res tr.sel").forEach(x => x.classList.remove("sel"));
  if (!restore) return;
  renderMap(true);
  const tr = numero && rowEl(numero);
  if (tr) { tr.scrollIntoView({ block:"nearest" }); tr.focus({ preventScroll:true }); }
}

const kv = (k, v) => v ? `<dt>${k}</dt><dd>${v}</dd>` : "";

function showDetail(r, tab = "bien") {
  const ll = rowLL(r), compl = complOf(r);
  const f = fiche = { numero:r.numero_dpe, r, ll, tab:"bien", loaded:new Set(), satReady:false };
  if (typeof mdetChoix !== "undefined") mdetChoix.clear(); // nouvelle fiche : blocs « Détails » selon le mode (simple ou détaillé)
  f.ctx = { r, ll, isCurrent: () => fiche === f };
  detailToken++; marketToken++; // invalide photos et ventes d'une fiche précédente
  S.sel = r.numero_dpe;
  current = ll ? { r, ll } : null;
  salesLayer.clearLayers();
  if (satLayer) satLayer.clearLayers();
  $$("#res tr.sel").forEach(x => x.classList.remove("sel"));
  rowEl(r.numero_dpe)?.classList.add("sel");

  // Bandeau résumé
  $("#dTitle").textContent = r.adresse_ban || "(adresse inconnue)";
  if (typeof setPageTitle === "function") setPageTitle(r.adresse_ban || r.numero_dpe, "Fiche DPE");
  $("#dInfo").innerHTML = [compl && esc(compl), `${r.surface_habitable_logement ?? "?"} m²`,
    `${lbl(r.etiquette_dpe)} ${r.conso_5_usages_par_m2_ep ?? "?"} kWh/m²/an`,
    `${lbl(r.etiquette_ges)} ${r.emission_ges_5_usages_par_m2 ?? "?"} kg CO₂/m²/an`,
    `<span id="dEstim"></span>`].filter(Boolean).join(" · ");
  $("#dBadges").innerHTML = locBadge(r, false) + " " + valBadge(r, false) + (r._small ? " " + smallBadge(r, false) : "");
  setCopyLabel("Copier le lien", "🔗");
  $("#dTitle").title = r.adresse_ban || "";
  favRefreshButtons();
  $("#dSticky").classList.remove("compact");

  // Onglet Bien : infos détaillées, avis, liens externes
  const COMPL_LIB = { logement:"Complément (logement)", residence:"Résidence", batiment:"Bâtiment", etage:"Étage" };
  const complKv = complementParts(r).map(x => kv(COMPL_LIB[x.k] || "Complément", esc(x.k === "etage" ? x.v.replace(/^étage /, "") : x.v))).join("");
  $("#dDetail").innerHTML = `<dl class="kv">${kv("Adresse", esc(r.adresse_ban))}${complKv}
    ${kv("Type", esc(r.type_batiment))}${kv("Surface habitable", r.surface_habitable_logement != null ? `${esc(r.surface_habitable_logement)} m²` : "")}
    ${kv("Énergie primaire", `${lbl(r.etiquette_dpe)} ${r.conso_5_usages_par_m2_ep ?? "?"} kWh/m²/an`)}
    ${kv("Émissions de GES", `${lbl(r.etiquette_ges)} ${r.emission_ges_5_usages_par_m2 ?? "?"} kg CO₂/m²/an`)}
    ${kv("Coût annuel estimé", r.cout_total_5_usages ? `${Math.round(r.cout_total_5_usages)} €` : "")}
    ${kv("Construction", esc(r.annee_construction || r.periode_construction))}
    ${kv("DPE", `${esc(r.numero_dpe)} du ${fmtDate(r.date_etablissement_dpe)}`)}</dl>`;
  const avant = typeof avantNote === "function" ? avantNote(r) : "";
  $("#dNotes").innerHTML = locBadge(r, true) + smallBadge(r, true) + valBadge(r, true)
    + (avant ? `<p class="hint">${esc(avant[0].toUpperCase() + avant.slice(1))}</p>` : "");
  const links = [[`https://observatoire-dpe-audit.ademe.fr/afficher-dpe/${encodeURIComponent(r.numero_dpe)}`, "📄 DPE complet (ADEME)"]];
  if (ll) {
    const [lat, lon] = ll.map(v => v.toFixed(6));
    links.push(
      [`https://www.google.com/maps/@?api=1&map_action=pano&viewpoint=${lat},${lon}`, "🚶 Google Street View"],
      [`https://www.google.com/maps/@?api=1&map_action=map&center=${lat},${lon}&zoom=20&basemap=satellite`, "🛰️ Google satellite"],
      [`https://www.geoportail.gouv.fr/carte?c=${lon},${lat}&z=19&l0=ORTHOIMAGERY.ORTHOPHOTOS::GEOPORTAIL:OGC:WMTS(1)&permalink=yes`, "🗺️ Géoportail"],
      [`${PANORAMAX}/#focus=map&map=19/${lat}/${lon}`, "📷 Panoramax"]);
  }
  $("#dLinks").innerHTML = links.map(([h, t]) => `<a target="_blank" rel="noopener" href="${h}">${t}</a>`).join("");
  // Bouton « Estimer ce bien » (#/estimer prérempli) et prix lu dans l'annonce collée (js/verdict.js).
  if (typeof verdictFicheBien === "function") try { verdictFicheBien(f); } catch (err) { console.error("verdict", err); }

  // Réinitialisation des onglets chargés paresseusement
  for (const sel of Object.values(MODULE_BOX)) $(sel).innerHTML = "";
  $$("#dTabs .dot").forEach(x => x.remove());
  $("#dt-immeuble").hidden = !tabAvailable(f, "immeuble");
  $("#phTitle").textContent = "Photos de rue (Panoramax)";
  $("#photos").innerHTML = ll ? "" : `<p class="hint">Pas de coordonnées pour ce DPE.</p>`;
  $("#mkType").textContent = "";
  $("#mkBody").innerHTML = ll ? "—" : `<p class="hint">Pas de coordonnées : impossible de chercher les ventes voisines.</p>`;
  // Blocs annexes de l'onglet Marché (rendement, autres ventes, valeur verte) : vidés et requêtes en vol invalidées,
  // même si la nouvelle fiche n'a pas de coordonnées (loadMarket ne serait alors pas appelé).
  if (typeof resetRendementFiche === "function") resetRendementFiche($("#dRendement")); else $("#dRendement").innerHTML = "";
  if (typeof encResetFiche === "function") encResetFiche($("#dEncadrement")); else $("#dEncadrement").innerHTML = "";
  $("#dAutresVentes").innerHTML = "";
  $("#dValeurVerte").innerHTML = "";
  if (typeof resetValeurVerte === "function") resetValeurVerte();

  $("#detail").hidden = false;
  setNoindex(true);
  if (ll) map.setView(ll, 18);
  selectTab(tab);
  ensureTab("historique"); // chargé d'emblée : l'alerte « DPE refait » doit se voir sans ouvrir l'onglet
  // Une colonne (mobile, tablette) : la fiche est amenée en haut de l'écran (formulaire replié, css/a11y.css) ; deux colonnes : au plus près.
  const uneColonne = window.matchMedia?.("(max-width:900px)").matches;
  $("#detail").scrollIntoView({ behavior:uneColonne || window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth", block:uneColonne ? "start" : "nearest" });
  $("#dTitle").focus({ preventScroll:true });
  dtabsMaj();
}

async function loadPhotos(ll, token) {
  const box = $("#photos");
  box.innerHTML = `<p class="hint">Recherche de photos…</p>`;
  const dLat = RADIUS / M_PER_DEG, dLon = RADIUS / (M_PER_DEG * Math.cos(ll[0] * Math.PI / 180));
  const bbox = [ll[1] - dLon, ll[0] - dLat, ll[1] + dLon, ll[0] + dLat].map(v => v.toFixed(6)).join(",");
  let feats;
  try {
    const res = await fetch(`${PANORAMAX}/api/search?bbox=${bbox}&limit=100`);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    feats = (await res.json()).features || [];
  } catch (err) {
    if (token === detailToken) {
      box.innerHTML = `<p class="hint">Panoramax indisponible (${esc(err.message)}). Essayez Street View.</p><button type="button" class="sec">Réessayer</button>`;
      box.querySelector("button").addEventListener("click", () => loadPhotos(ll, token));
    }
    return;
  }
  if (token !== detailToken) return; // un autre résultat a été sélectionné entre-temps

  const photos = feats.map(f => {
    const [lon, lat] = f.geometry.coordinates, p = f.properties || {};
    const pos = [lat, lon];
    const { dist, bearing } = distBearing(pos, ll);
    const az = p["view:azimuth"];
    const fov = p["pers:interior_orientation"]?.field_of_view;
    const pano = fov >= 180;
    const diff = az == null ? null : Math.abs(((bearing - az) % 360 + 540) % 360 - 180);
    return { id:f.id, pos, dist, az, bearing, pano, date:p.datetime, thumb:f.assets?.thumb?.href, sd:f.assets?.sd?.href,
      face: pano || (diff != null && diff <= 50), attr: pxAttribution(f) };
  }).filter(p => p.thumb && p.dist <= RADIUS)
    .sort((a, b) => (b.face - a.face) || (a.dist - b.dist))
    .slice(0, 24);

  $("#phTitle").textContent = `Photos de rue (Panoramax) — ${photos.length} à moins de ${RADIUS} m`;
  if (!photos.length) {
    box.innerHTML = `<p class="hint">Aucune photo Panoramax à proximité. Utilisez le bouton Google Street View ci-dessus.</p>`;
    return;
  }
  box.innerHTML = "";
  for (const p of photos) {
    const when = p.date ? new Date(p.date).toLocaleDateString("fr-FR", { month:"short", year:"numeric" }) : "";
    const caption = `${Math.round(p.dist)} m · ${when} · ${p.pano ? "360°" : p.face ? "vers le bien" : "autre direction"}`;
    const el = document.createElement("div");
    el.className = "ph" + (p.face ? " face" : "");
    const credit = pxCredit(p.attr); // auteur et licence propres à chaque photo (js/attribution.js)
    el.tabIndex = 0; el.setAttribute("role", "button"); el.setAttribute("aria-label", `Agrandir la photo : ${caption} (${credit})`);
    el.title = credit;
    el.innerHTML = `<img loading="lazy" src="${esc(p.thumb)}" alt=""><span>${esc(caption)}<br><small>${esc(credit)}</small></span>`;
    el.addEventListener("click", () => openPhoto(p, caption));
    el.addEventListener("keydown", e => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); openPhoto(p, caption); } });
    box.appendChild(el);

    const mk = L.circleMarker(p.pos, { radius:4, weight:1, color:"#fff", fillColor:p.face ? cssVar("--carte-ok", "#2da44e") : cssVar("--carte", "#1f6feb"), fillOpacity:1 })
      .bindTooltip(caption).on("click", () => openPhoto(p, caption)).addTo(satLayer);
    if (p.az != null && !p.pano)
      L.polyline([p.pos, offset(p.pos, 8, p.az)], { weight:2, color:p.face ? cssVar("--carte-ok", "#2da44e") : cssVar("--carte", "#1f6feb") }).addTo(satLayer);
    el.addEventListener("mouseenter", () => mk.setStyle({ radius:8 }));
    el.addEventListener("mouseleave", () => mk.setStyle({ radius:4 }));
  }
}

// Pannellum (visionneuse 360°) : chargé une seule fois, à la première photo panoramique ouverte (versions et URL cdnjs inchangées).
const PANNELLUM_URL = "https://cdnjs.cloudflare.com/ajax/libs/pannellum/2.5.6/pannellum";
// Empreintes SRI publiées par cdnjs (api.cdnjs.com/libraries/pannellum/2.5.6?fields=sri).
const PANNELLUM_SRI = {
  css:"sha512-UoT/Ca6+2kRekuB1IDZgwtDt0ZUfsweWmyNhMqhG4hpnf7sFnhrLrO0zHJr2vFp7eZEvJ3FN58dhVx+YMJMt2A==",
  js:"sha512-EmZuy6vd0ns9wP+3l1hETKq/vNGELFRuLfazPnKKBbDpgZL0sZ7qyao5KgVbGJKOWlAFPNn6G9naB/8WnKN43Q==" };
let pannellumP = null;
function loadPannellum() {
  if (typeof pannellum !== "undefined") return Promise.resolve();
  if (pannellumP) return pannellumP;
  pannellumP = new Promise((ok, ko) => {
    const css = document.createElement("link"), js = document.createElement("script");
    const fail = () => { css.remove(); js.remove(); pannellumP = null; ko(new Error("chargement de Pannellum impossible")); };
    css.rel = "stylesheet"; css.href = PANNELLUM_URL + ".css"; css.integrity = PANNELLUM_SRI.css; css.crossOrigin = "anonymous";
    js.src = PANNELLUM_URL + ".js"; js.async = true; js.integrity = PANNELLUM_SRI.js; js.crossOrigin = "anonymous";
    let reste = 2; // feuille de style et script doivent tous deux être chargés
    const un = () => { if (--reste === 0) typeof pannellum !== "undefined" ? ok() : fail(); };
    css.onload = js.onload = un;
    css.onerror = js.onerror = fail;
    document.head.append(css, js);
  });
  return pannellumP;
}

let pano = null, lbOrigin = null, lbToken = 0;
function openPhoto(p, caption) {
  lbOrigin = document.activeElement;
  const token = ++lbToken;
  $("#lbImg").hidden = p.pano;
  $("#lbPano").hidden = !p.pano;
  $("#lightbox").hidden = false;
  if (p.pano) {
    // Le centre d'une photo 360° Panoramax pointe vers view:azimuth : on tourne la vue vers le bien.
    const yaw = ((p.bearing - (p.az ?? 0)) % 360 + 540) % 360 - 180;
    pano?.destroy(); pano = null;
    $("#lbPano").innerHTML = `<p class="hint" style="color:#fff;padding:16px" role="status">Chargement de la vue 360°…</p>`;
    loadPannellum().then(() => {
      if (token !== lbToken || !lbOpen()) return; // photo fermée ou remplacée pendant le chargement
      $("#lbPano").innerHTML = "";
      pano = pannellum.viewer("lbPano", { type:"equirectangular", panorama:p.sd || p.thumb,
        autoLoad:true, yaw, pitch:8, hfov:85, northOffset:p.az ?? 0, compass:true, showFullscreenCtrl:true });
      // Image 360° illisible (ex. instance Panoramax dont le stockage n'est pas dans la CSP connect-src) : même repli que ci-dessous.
      pano.on?.("error", () => {
        if (token !== lbToken || !lbOpen()) return;
        pano?.destroy(); pano = null;
        $("#lbPano").innerHTML = `<p class="hint" style="color:#fff;padding:16px" role="alert">Vue 360° indisponible (image illisible). Utilisez le lien Panoramax ci-dessous.</p>`;
      });
    }, err => {
      if (token !== lbToken || !lbOpen()) return;
      $("#lbPano").innerHTML = `<p class="hint" style="color:#fff;padding:16px" role="alert">Vue 360° indisponible (${esc(err.message)}). Utilisez le lien Panoramax ci-dessous.</p>`;
    });
  } else {
    $("#lbImg").src = p.sd || p.thumb;
  }
  const a = p.attr || {}, lic = a.licence ? (a.url ? `<a target="_blank" rel="noopener license" href="${esc(a.url)}">${esc(a.licence)}</a>` : esc(a.licence)) : "licence non précisée";
  $("#lbCap").innerHTML = `${esc(caption)} — photo © ${esc(a.auteur || "auteur non précisé")}, ${lic}, via Panoramax — <a target="_blank" rel="noopener" href="${PANORAMAX}/#focus=pic&pic=${encodeURIComponent(p.id)}&map=19/${p.pos[0]}/${p.pos[1]}">ouvrir dans Panoramax (navigation, HD)</a>`;
  $("#lbClose").focus();
}
const lbOpen = () => !$("#lightbox").hidden;
function closeLb() {
  if (!lbOpen()) return;
  lbToken++; $("#lightbox").hidden = true; $("#lbImg").src = ""; pano?.destroy(); pano = null;
  if (lbOrigin?.isConnected) lbOrigin.focus();
  lbOrigin = null;
}
$("#lbClose").addEventListener("click", closeLb);
$("#lightbox").addEventListener("click", e => { if (e.target.id === "lightbox") closeLb(); });
// Focus piégé dans la lightbox : Tab et Maj+Tab bouclent sur ses éléments visibles.
function trapFocus(e) {
  const items = $$("#lightbox button, #lightbox a[href], #lightbox [tabindex]:not([tabindex='-1'])")
    .filter(el => el.offsetParent !== null);
  if (!items.length) return;
  const first = items[0], last = items[items.length - 1], active = document.activeElement;
  if (!$("#lightbox").contains(active)) { e.preventDefault(); first.focus(); }
  else if (e.shiftKey && active === first) { e.preventDefault(); last.focus(); }
  else if (!e.shiftKey && active === last) { e.preventDefault(); first.focus(); }
}
document.addEventListener("keydown", e => {
  if (!lbOpen()) return;
  if (e.key === "Escape") closeLb();
  else if (e.key === "Tab") trapFocus(e);
});

// Fiche : retour à la liste et copie du lien partageable (repli execCommand hors contexte sécurisé).
$("#dBack").addEventListener("click", () => Router.backToList());
async function copyToClipboard(text) {
  try { await navigator.clipboard.writeText(text); return true; }
  catch {
    const t = document.createElement("textarea");
    t.value = text; t.style.cssText = "position:fixed;opacity:0";
    document.body.appendChild(t); t.select();
    let ok = false;
    try { ok = document.execCommand("copy"); } catch {} finally { t.parentNode.removeChild(t); }
    return ok;
  }
}
// Bouton « Copier le lien » : texte (bureau) et icône (mobile) ; le message est aussi annoncé (#dToast).
function setCopyLabel(text, icon) {
  $("#dCopy .tx").textContent = text; $("#dCopy .ic").textContent = icon;
  $("#dCopy").setAttribute("aria-label", text);
}
let copyTimer = 0;
async function copyLink() {
  const ok = await copyToClipboard(location.href), msg = ok ? "Lien copié" : "Copie impossible — sélectionnez l'URL";
  setCopyLabel(msg, ok ? "✓" : "!");
  $("#dToast").textContent = msg;
  clearTimeout(copyTimer);
  copyTimer = setTimeout(() => { setCopyLabel("Copier le lien", "🔗"); $("#dToast").textContent = ""; }, 2000);
}
$("#dCopy").addEventListener("click", copyLink);
$("#dFav").addEventListener("click", () => { if (fiche) favToggleRow(fiche.r); });
$("#dPrint").addEventListener("click", () => window.print());

// Bandeau compact sur mobile : replié (estimation masquée, marges réduites) dès que la page défile.
let compactRaf = 0;
window.addEventListener("scroll", () => {
  if (compactRaf) return;
  compactRaf = requestAnimationFrame(() => {
    compactRaf = 0;
    const el = $("#dSticky"), y = window.scrollY; // hystérésis : évite le battement autour du seuil
    if ($("#detail").hidden || y < 100) el.classList.remove("compact");
    else if (y > 200) el.classList.add("compact");
  });
}, { passive:true });
