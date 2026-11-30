// P2.1 — Historique des ventes de la parcelle du bien (données DVF, API mutations3 via loadSection de market.js).
// Reconstitue achat → revente par lot (plus-value brute, durée de détention) et repère, à titre de signaux à vérifier,
// les reventes rapides et les découpes. Aucune conclusion n'est tirée : un signal n'est jamais une preuve.
// Partie pure (parc*) exportée pour les tests ; réseau et rendu en fin de fichier (esc, fmtDate, parcelAt, loadSection globaux).

const PARC_NATURES_PRIX = ["Vente", "Vente en l'état futur d'achèvement", "Adjudication"]; // natures dont le prix est un prix de marché
const PARC_RAPIDE_JOURS = 730;   // revente rapide : moins de 2 ans…
const PARC_RAPIDE_PCT = 20;      // …avec plus de 20 % de plus-value brute
const PARC_DECOUPE_MIN = 3;      // découpe : au moins 3 logements dans la mutation d'origine…
const PARC_DECOUPE_VENTES = 2;   // …puis au moins 2 ventes ultérieures d'un seul logement sur la parcelle
const PARC_VOISINAGE_M = 150;    // rayon de recherche des sections voisines (mutations à cheval sur plusieurs sections)

// ---------- Fonctions pures ----------

const parcVal = v => v == null || v === "None" || v === "nan" || v === "" ? null : v;
const parcNum = v => { const x = parcVal(v); return x == null || !Number.isFinite(Number(x)) ? null : Number(x); };
const parcHab = t => t === "Appartement" || t === "Maison";

// Zones sans DVF : Alsace-Moselle (livre foncier : 57, 67, 68) et Mayotte (976). → message ou null.
function parcZoneNonCouverte(dep) {
  const d = String(dep ?? "");
  if (/^(57|67|68)/.test(d))
    return "Les ventes d'Alsace-Moselle (Bas-Rhin, Haut-Rhin, Moselle) ne figurent pas dans la base DVF : historique indisponible pour ce bien.";
  if (d.startsWith("976")) return "Mayotte ne figure pas dans la base DVF : historique indisponible pour ce bien.";
  return null;
}

// Section cadastrale d'un identifiant de parcelle (IDU = commune 5 + préfixe 3 + section 2 + numéro 4) → { commune, prefix }.
function parcSection(idu) {
  const s = String(idu || "");
  return s.length >= 10 ? { commune: s.slice(0, 5), prefix: s.slice(5, 10) } : null;
}

// Somme des surfaces Carrez renseignées d'une ligne DVF (lot1..lot5).
function parcCarrez(x) {
  let sum = 0, n = 0;
  for (let i = 1; i <= 5; i++) { const c = parcNum(x[`lot${i}_surface_carrez`]); if (c > 0) { sum += c; n++; } }
  return n ? Math.round(sum * 100) / 100 : null;
}

// Local d'une ligne DVF : { type, surface, carrez, pieces, lots[], lot (lot principal : celui qui porte la Carrez, sinon le 1er) }.
function parcLocal(x) {
  const lots = [], withCarrez = [];
  for (let i = 1; i <= 5; i++) {
    const n = parcVal(x[`lot${i}_numero`]);
    if (n == null) continue;
    const lot = String(n).trim().replace(/\.0$/, "");
    lots.push(lot);
    if (parcNum(x[`lot${i}_surface_carrez`]) > 0) withCarrez.push(lot);
  }
  const bati = parcNum(x.surface_reelle_bati);
  return { type: x.type_local, surface: bati > 0 ? bati : null, carrez: parcCarrez(x), pieces: parcNum(x.nombre_pieces_principales) || null,
    lots, lot: withCarrez[0] || lots[0] || null };
}

// Surface de référence d'un local : Carrez si renseignée, sinon surface bâtie.
const parcSurf = l => l.carrez || l.surface || null;

// Regroupe les lignes DVF par mutation et ne garde que celles dont une ligne porte sur la parcelle `idu`
// (toutes natures et tous types : multi-lots, VEFA, adjudication, terrain…). Tri chronologique.
// `autresSections` : ensemble d'identifiants de mutation vus aussi dans d'autres sections (mutations3 ne renvoie que les lignes de la
// section demandée : une mutation à cheval sur deux sections paraît alors plus petite, et son prix global trompeur). Ces mutations sont
// traitées comme portant sur d'autres parcelles (autresSections = true : comptes de locaux non fiables, prix global).
// → [{ id, date, nature, prix, prixFiable, parcelles, autresParcelles, autresSections, locaux[], nbLogements, nbLogementsTotal, nbPrincipaux,
//      nbDep, terrain, adresse, nbLots }]
function parcMutations(rows, idu, autresSections = null) {
  const byMut = new Map();
  for (const x of rows || []) (byMut.get(x.id_mutation) || byMut.set(x.id_mutation, []).get(x.id_mutation)).push(x);
  const out = [];
  for (const [id, rs] of byMut) {
    const mine = rs.filter(x => x.id_parcelle === idu);
    if (!mine.length) continue;
    const m = rs[0], parcelles = [...new Set(rs.map(x => x.id_parcelle))], horsSection = !!autresSections?.has(id);
    const typed = x => parcVal(x.type_local) != null;
    const locaux = mine.filter(typed).map(parcLocal);
    const prix = parcNum(m.valeur_fonciere);
    const first = mine.find(typed) || mine[0];
    const numero = parcVal(first.adresse_numero)?.toString().replace(/\.0$/, "");
    out.push({ id, date: m.date_mutation, nature: m.nature_mutation, prix, prixFiable: PARC_NATURES_PRIX.includes(m.nature_mutation) && prix >= 1000,
      parcelles, autresParcelles: parcelles.length > 1 || horsSection, autresSections: horsSection, locaux,
      nbLogements: locaux.filter(l => parcHab(l.type)).length,
      nbLogementsTotal: rs.filter(x => parcHab(x.type_local)).length,
      nbPrincipaux: rs.filter(x => typed(x) && x.type_local !== "Dépendance").length,
      nbDep: locaux.filter(l => l.type === "Dépendance").length,
      terrain: mine.reduce((s, x) => s + (parcNum(x.surface_terrain) || 0), 0) || null,
      nbLots: parcNum(first.nombre_lots),
      adresse: [numero, parcVal(first.adresse_nom_voie)].filter(Boolean).join(" ") || null });
  }
  return out.sort((a, b) => a.date < b.date ? -1 : a.date > b.date ? 1 : a.id < b.id ? -1 : 1);
}

// Clé de chaînage d'un local : son lot principal ; à défaut la maison de la parcelle. Dépendances et locaux sans lot : non chaînés.
function parcCleLot(l) {
  if (l.type === "Dépendance") return null;
  if (l.lot) return `${l.type === "Maison" ? "M" : "L"}${l.lot}`;
  return l.type === "Maison" ? "MAISON" : null;
}

// Jours entiers entre deux dates ISO (AAAA-MM-JJ).
const parcJours = (a, b) => Math.round((new Date(b) - new Date(a)) / 864e5);

// Durée lisible : « 57 jours », « 8 mois », « 2 ans et 3 mois ».
function parcDuree(jours) {
  if (jours == null) return "";
  if (jours < 60) return `${jours} jour${jours > 1 ? "s" : ""}`;
  const mois = Math.round(jours / 30.44);
  if (mois < 24) return `${mois} mois`;
  const a = Math.floor(mois / 12), r = mois % 12;
  return `${a} an${a > 1 ? "s" : ""}${r ? ` et ${r} mois` : ""}`;
}

// Reconstitue, lot par lot, les enchaînements achat → revente.
// Prix d'un lot : prix de la mutation si elle ne porte que sur ce local principal ; sinon (multi-lots) prix ventilé au prorata des
// surfaces quand toutes sont connues (estime = true) ; sinon inconnu (null). Une mutation qui porte aussi sur d'autres parcelles (prix
// global) n'attribue aucun prix. Deux ventes successives d'un même lot de surfaces trop différentes (> 15 %) ne sont pas chaînées
// (numérotation de lots réutilisée ou modifiée). DVF répète parfois la même liste de lots sur tous les locaux d'une mutation : quand
// plusieurs locaux principaux d'une mutation partagent la même liste, le lot n'est pas attribuable et ils ne sont pas chaînés.
// → [{ cle, type, lot, evenements:[{ mutation, date, nature, prix, estime, surface, carrez, nbLots }],
//      paires:[{ achat, vente, jours, gain, pct, estime }] }]
function parcChaines(mutations) {
  const byKey = new Map();
  for (const m of mutations) {
    const principaux = m.locaux.filter(l => l.type !== "Dépendance");
    const surfTot = principaux.reduce((s, l) => s + (parcSurf(l) || 0), 0);
    const tousSurf = principaux.length > 0 && principaux.every(l => parcSurf(l));
    const vus = new Set(), listes = new Map();
    for (const l of principaux) if (l.lots.length) listes.set(l.lots.join(","), (listes.get(l.lots.join(",")) || 0) + 1);
    for (const l of principaux) {
      if (l.lots.length && listes.get(l.lots.join(",")) > 1) continue; // même liste de lots sur plusieurs locaux : ambigu
      const cle = parcCleLot(l);
      if (!cle || vus.has(cle)) continue;
      vus.add(cle);
      let prix = null, estime = false;
      if (m.prixFiable && !m.autresParcelles) {
        if (m.nbPrincipaux === 1 && principaux.length === 1) prix = m.prix;
        else if (tousSurf && m.nbPrincipaux === principaux.length) { prix = m.prix * parcSurf(l) / surfTot; estime = true; }
      }
      (byKey.get(cle) || byKey.set(cle, []).get(cle)).push({ mutation: m.id, date: m.date, nature: m.nature, prix, estime,
        surface: l.surface, carrez: l.carrez, type: l.type, lot: l.lot, nbLots: m.nbLots });
    }
  }
  const chaines = [];
  for (const [cle, evs] of byKey) {
    let seg = [];
    const flush = () => { if (seg.length) chaines.push(parcChaine(cle, seg)); seg = []; };
    for (const e of evs) {
      const prev = seg[seg.length - 1], a = prev && (prev.carrez || prev.surface), b = e.carrez || e.surface;
      if (prev && a && b && (b / a < 0.85 || b / a > 1.15)) flush();
      seg.push(e);
    }
    flush();
  }
  return chaines;
}
function parcChaine(cle, evs) {
  const paires = [];
  for (let i = 1; i < evs.length; i++) {
    const achat = evs[i - 1], vente = evs[i], jours = parcJours(achat.date, vente.date);
    const ok = achat.prix != null && vente.prix != null && PARC_NATURES_PRIX.includes(achat.nature) && PARC_NATURES_PRIX.includes(vente.nature);
    const gain = ok ? vente.prix - achat.prix : null;
    paires.push({ achat, vente, jours, gain, pct: ok ? gain / achat.prix * 100 : null, estime: ok && (achat.estime || vente.estime) });
  }
  return { cle, type: evs[0].type, lot: evs[0].lot, evenements: evs, paires };
}

// Signaux neutres, à vérifier :
//  - « revente-rapide » : un lot revendu en moins de 2 ans avec plus de 20 % de plus-value brute ;
//  - « decoupe » : une mutation de 3 logements ou plus, suivie d'au moins 2 ventes d'un seul logement sur la parcelle (quand les lots
//    de la vente en bloc sont tous connus, seules les ventes de CES lots comptent ; sinon, toute vente d'un logement isolé).
function parcSignaux(mutations, chaines) {
  const out = [];
  for (const c of chaines) for (const p of c.paires)
    if (p.pct != null && p.jours < PARC_RAPIDE_JOURS && p.pct > PARC_RAPIDE_PCT)
      out.push({ type: "revente-rapide", cle: c.cle, lot: c.lot, mutation: p.vente.mutation, jours: p.jours, gain: p.gain, pct: p.pct, estime: p.estime,
        achat: p.achat, vente: p.vente });
  for (const m of mutations) {
    if (m.nbLogements < PARC_DECOUPE_MIN || !PARC_NATURES_PRIX.includes(m.nature)) continue;
    const logs = m.locaux.filter(l => parcHab(l.type)), lotsBloc = new Set(logs.flatMap(l => l.lots));
    const lotsConnus = logs.length > 0 && logs.every(l => l.lots.length > 0);
    const apres = mutations.filter(x => x.date > m.date && x.nbLogements === 1 && x.nbLogementsTotal === 1 && PARC_NATURES_PRIX.includes(x.nature)
      && (!lotsConnus || x.locaux.some(l => parcHab(l.type) && l.lots.some(k => lotsBloc.has(k)))));
    if (apres.length >= PARC_DECOUPE_VENTES)
      out.push({ type: "decoupe", mutation: m.id, date: m.date, nbLogements: m.nbLogements, prix: m.prixFiable ? m.prix : null, lotsConnus,
        ventesLot: apres.length, premiere: apres[0].date, derniere: apres[apres.length - 1].date,
        totalRevente: apres.every(x => x.prixFiable) ? apres.reduce((s, x) => s + x.prix, 0) : null });
  }
  return out;
}

// Ventes possibles du bien : vente d'un SEUL logement (une vente en bloc ne désigne pas un logement), même type, surface à ±10 % (Carrez
// ou bâtie). La parcelle étant celle du bien, la localisation est acquise, mais d'autres lots similaires restent possibles :
// `unique` = true seulement s'il n'y a qu'un candidat sur la parcelle (seul cas qualifié de « probable »).
// → [{ mutation, local, unique }] (identifiants de mutation)
function parcVenteBien(mutations, { typeLabel, surf }) {
  if (!surf) return [];
  const out = [];
  for (const m of mutations) {
    if (!PARC_NATURES_PRIX.includes(m.nature) || m.autresSections || m.nbLogementsTotal !== 1) continue;
    const l = m.locaux.find(x => x.type === typeLabel && [x.surface, x.carrez].some(v => v && Math.abs(v - surf) / surf <= 0.10));
    if (l) out.push({ mutation: m.id, local: l });
  }
  return out.map(v => ({ ...v, unique: out.length === 1 }));
}

// Analyse complète d'une section DVF pour une parcelle.
function parcAnalyse(rows, idu, bien = {}, autresSections = null) {
  const mutations = parcMutations(rows, idu, autresSections);
  const chaines = parcChaines(mutations);
  return { mutations, chaines, signaux: parcSignaux(mutations, chaines), ventesBien: parcVenteBien(mutations, bien) };
}

// ---------- Rendu ----------

const parcEur = v => v == null ? "–" : Math.round(v).toLocaleString("fr-FR") + " €";
const parcPct = v => (v >= 0 ? "+" : "") + v.toLocaleString("fr-FR", { maximumFractionDigits: 1 }) + " %";
const parcSigned = v => (v >= 0 ? "+" : "−") + Math.abs(Math.round(v)).toLocaleString("fr-FR") + " €";
// Mention du prix ventilé au prorata des surfaces, selon que c'est l'achat, la revente ou les deux.
const parcVentile = (achat, vente) => achat.estime && vente.estime ? "prix d'achat et de revente ventilés au prorata des surfaces"
  : achat.estime ? "prix d'achat ventilé au prorata des surfaces" : "prix de revente ventilé au prorata des surfaces";
const PARC_PORTEE = " Signal calculé sur la parcelle, pas forcément sur ce logement.";

function parcLocalTxt(l) {
  if (l.type === "Dépendance") return "Dépendance";
  const s = l.carrez ? `${l.carrez.toLocaleString("fr-FR")} m² Carrez${l.surface ? ` (bâti ${l.surface} m²)` : ""}` : l.surface ? `${l.surface} m²` : "surface inconnue";
  return `${esc(l.type)} · ${s}${l.pieces ? ` · ${l.pieces} p.` : ""}${l.lots.length ? ` · lot${l.lots.length > 1 ? "s" : ""} ${esc(l.lots.join(", "))}` : ""}`;
}

function parcRenderSignal(s) {
  if (s.type === "revente-rapide")
    return `<div class="note orange"><b>Revente rapide à vérifier</b> : lot ${esc(s.lot)}, acheté ${parcEur(s.achat.prix)} le ${fmtDate(s.achat.date)}, revendu ${parcEur(s.vente.prix)} le ${fmtDate(s.vente.date)}
      (${parcDuree(s.jours)}, plus-value brute ${parcSigned(s.gain)}, ${parcPct(s.pct)}${s.estime ? `, ${parcVentile(s.achat, s.vente)}` : ""}).
      Profil possible de marchand de biens, mais aussi de travaux importants ou d'un achat en bloc : à confirmer.${PARC_PORTEE}</div>`;
  return `<div class="note orange"><b>Découpe possible à vérifier</b> : le ${fmtDate(s.date)}, ${s.nbLogements} logements vendus ensemble${s.prix ? ` pour ${parcEur(s.prix)}` : ""},
    puis ${s.ventesLot} ventes de logements isolés ${s.lotsConnus ? "portant sur ces mêmes lots" : "sur la parcelle"} (du ${fmtDate(s.premiere)} au ${fmtDate(s.derniere)}${s.totalRevente ? `, ${parcEur(s.totalRevente)} au total` : ""}).
    ${s.lotsConnus ? "Le rapprochement se fait sur les numéros de lots" : "Ces ventes ne sont pas forcément issues de l'achat en bloc"} : à confirmer.${PARC_PORTEE}</div>`;
}

function parcRenderMutation(m, a) {
  const bien = a.ventesBien.find(v => v.mutation === m.id);
  const locaux = m.locaux.filter(l => l.type !== "Dépendance");
  const dep = m.nbDep ? `${m.nbDep} dépendance${m.nbDep > 1 ? "s" : ""}` : "";
  const liens = [];
  for (const c of a.chaines) for (const p of c.paires) if (p.vente.mutation === m.id) {
    const lieu = c.type === "Maison" ? "de la maison" : `du lot ${esc(c.lot)}`;
    liens.push(p.gain == null
      ? `Revente ${lieu} (acheté le ${fmtDate(p.achat.date)}, ${parcDuree(p.jours)} de détention) : plus-value non calculable (prix d'achat ou de revente non attribuable).`
      : `Revente ${lieu} : acheté ${parcEur(p.achat.prix)} le ${fmtDate(p.achat.date)} → <b>plus-value brute ${parcSigned(p.gain)} (${parcPct(p.pct)})</b>, détention ${parcDuree(p.jours)}${p.estime ? ` <i>(${parcVentile(p.achat, p.vente)}, estimation)</i>` : ""}.`);
  }
  const sig = a.signaux.filter(s => s.mutation === m.id).map(s => s.type === "revente-rapide" ? "revente rapide" : "découpe");
  return `<div class="sale${bien ? "" : " weak"}">
    <div><b>${fmtDate(m.date)}</b> · ${esc(m.nature)}${m.adresse ? ` · ${esc(m.adresse)}` : ""}${bien ? (bien.unique ? " · <b>ce bien (probable)</b>" : " · <b>vente possible de ce bien (ou d'un lot similaire)</b>") : ""}${sig.length ? ` · <span class="tag date">${esc(sig.join(", "))}</span>` : ""}</div>
    <div style="margin-top:4px"><span class="tag date">PRIX</span> <b>${m.prix != null ? parcEur(m.prix) : "non renseigné"}</b>${m.prix != null && !m.prixFiable ? " <i>(nature de mutation ou montant non significatif)</i>" : ""}
      ${m.nbLogements > 1 ? ` · ${m.nbLogements} logements dans la mutation` : ""}${m.autresSections ? " · porte aussi sur d'autres parcelles, dans d'autres sections cadastrales (prix global, plus-value non calculée)"
        : m.autresParcelles ? ` · porte aussi sur ${m.parcelles.length - 1} autre${m.parcelles.length > 2 ? "s" : ""} parcelle${m.parcelles.length > 2 ? "s" : ""} (prix global)` : ""}</div>
    ${locaux.length ? `<ul style="margin:4px 0 0 18px;padding:0">${locaux.map(l => `<li>${parcLocalTxt(l)}</li>`).join("")}</ul>` : ""}
    ${dep || m.terrain ? `<div class="hint">${[dep, m.terrain ? `terrain ${m.terrain.toLocaleString("fr-FR")} m²` : ""].filter(Boolean).join(" · ")}</div>` : ""}
    ${liens.map(t => `<div style="margin-top:4px">${t}</div>`).join("")}
  </div>`;
}

function parcRender(idu, a, rows) {
  const dates = (rows || []).map(x => x.date_mutation).filter(Boolean).sort();
  const span = dates.length ? ` (ventes du ${fmtDate(dates[0])} au ${fmtDate(dates[dates.length - 1])} dans la section)` : "";
  let html = `<p class="hint">Parcelle cadastrale <b>${esc(idu)}</b> · base DVF : 5 dernières années${span}. Plus-value brute = prix de revente − prix d'achat, hors frais, travaux et fiscalité.</p>`;
  if (!a.mutations.length)
    return html + `<p class="hint">Aucune vente de cette parcelle dans DVF sur la période. Elle n'a peut-être pas été vendue depuis 5 ans, ou la vente est trop récente pour être publiée.</p>`;
  html += a.signaux.map(parcRenderSignal).join("");
  if (!a.signaux.length) html += `<p class="hint">Aucun signal de revente rapide ni de découpe sur cette parcelle.</p>`;
  html += [...a.mutations].reverse().map(m => parcRenderMutation(m, a)).join("");
  return html;
}

// ---------- Réseau ----------

// Identifiants des mutations vues aussi dans les sections voisines (≤ PARC_VOISINAGE_M autour du bien) : ce sont des mutations à cheval sur
// plusieurs sections. Meilleur effort : une section voisine illisible est ignorée (détection alors incomplète, jamais bloquante).
async function parcMutationsVoisines(ll, sec) {
  const ids = new Set();
  try {
    const voisines = (await sectionsAround(ll, PARC_VOISINAGE_M)).filter(s => s.commune !== sec.commune || s.prefix !== sec.prefix).slice(0, 6);
    for (const r of await Promise.allSettled(voisines.map(loadSection))) if (r.status === "fulfilled") for (const x of r.value) ids.add(x.id_mutation);
  } catch { /* meilleur effort */ }
  return ids;
}

// Charge l'historique de la parcelle du bien dans `el`. ctx = { r, ll, isCurrent } ; n'écrit que si ctx.isCurrent().
// Retourne { signaux } (jamais une alerte : aucune pastille).
async function loadParcelle(ctx, el) {
  const { r, ll, isCurrent } = ctx;
  const dep = r.code_departement_ban || String(r.code_insee_ban || "").slice(0, 2);
  const zone = parcZoneNonCouverte(dep) || parcZoneNonCouverte(String(r.code_insee_ban || ""));
  if (zone) { el.innerHTML = `<p class="hint">${esc(zone)}</p>`; return { signaux: [] }; }
  if (!ll) { el.innerHTML = `<p class="hint">Position du bien inconnue : parcelle non identifiable.</p>`; return { signaux: [] }; }
  el.innerHTML = `<p class="hint">Recherche de la parcelle et de ses ventes DVF…</p>`;
  try {
    const idu = await parcelAt(ll); // null = aucune parcelle à cette position ; exception = erreur réseau / service IGN
    if (!isCurrent()) return { signaux: [] };
    const sec = parcSection(idu);
    if (!sec) { el.innerHTML = `<p class="hint">Aucune parcelle cadastrale trouvée à la position du bien : historique indisponible.</p>`; return { signaux: [] }; }
    const rows = await loadSection(sec);
    if (!isCurrent()) return { signaux: [] };
    const horsSection = await parcMutationsVoisines(ll, sec);
    if (!isCurrent()) return { signaux: [] };
    const typeLabel = r.type_batiment === "maison" ? "Maison" : "Appartement";
    const a = parcAnalyse(rows, idu, { typeLabel, surf: r.surface_habitable_logement }, horsSection);
    el.innerHTML = parcRender(idu, a, rows);
    return { signaux: a.signaux };
  } catch (err) {
    if (!isCurrent()) return { signaux: [] };
    el.innerHTML = `<p class="hint">Impossible de charger l'historique de la parcelle (${esc(err?.message || err)}).</p>`;
    const b = document.createElement("button");
    b.type = "button"; b.className = "sec"; b.textContent = "Réessayer";
    b.addEventListener("click", () => loadParcelle(ctx, el));
    el.appendChild(b);
    return { signaux: [] };
  }
}

if (typeof module !== "undefined") module.exports = { parcZoneNonCouverte, parcSection, parcCarrez, parcLocal, parcMutations, parcCleLot, parcDuree,
  parcChaines, parcSignaux, parcVenteBien, parcAnalyse, parcJours };
