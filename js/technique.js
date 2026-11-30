// Caractéristiques techniques d'un DPE (onglet Bien) : chauffage, eau chaude, isolation, ventilation, déperditions par poste,
// méthode d'application, + alertes de cohérence factuelles. Champs du jeu ADEME dpe03existant (cf. ademe.js, ADEME_TECH_SELECT).
// Partie pure (aucune dépendance DOM) + rendu renderTechnique(ctx, el). Chargé après rules.js et historique.js.

const techRules = typeof module !== "undefined" ? require("./rules.js") : { rulesNum, RULES_EP_SEUILS, RULES_GES_SEUILS, RULES_EP_SEUILS_ALT, RULES_GES_SEUILS_ALT, rulesAltitude };
const techAdeme = typeof module !== "undefined" ? require("./ademe.js") : { ademeTechnique, ademeDpeAdresse };
const techHist = typeof module !== "undefined" ? require("./historique.js") : { histFiltrer };
const TECH_LETTRES = "ABCDEFG";
const TECH_MARGE = 0.05; // « classe fragile » : valeur à moins de 5 % d'un seuil de classe

// Texte exploitable : chaîne non vide, hors « Non affecté » (valeur par défaut de la base) ; sinon null.
function techTxt(v) {
  const s = String(v ?? "").trim();
  return s && !/^non affect/i.test(s) ? s : null;
}
const techNum = v => { const n = techRules.rulesNum(v); return n == null || !isFinite(n) ? null : n; };

// ---------- Alertes ----------

// Valeur à moins de 5 % d'un seuil de classe → [{ indicateur, valeur, seuil, au_dessus, classe_basse, classe_haute, ecart_pct }] ; sinon null.
// Seuils de rules.js (altitude > 800 m comprise) ; surfaces < 40 m² : seuils spécifiques non reproduits → null (comme etiquetteDouble).
function techClasseFragile(r) {
  r = r || {};
  const s = techNum(r.surface_habitable_logement);
  if (s == null || s < 40) return null;
  const alt = techRules.rulesAltitude(r.classe_altitude);
  const jeux = [
    { indicateur: "conso", valeur: techNum(r.conso_5_usages_par_m2_ep), seuils: alt ? techRules.RULES_EP_SEUILS_ALT : techRules.RULES_EP_SEUILS },
    { indicateur: "ges", valeur: techNum(r.emission_ges_5_usages_par_m2), seuils: alt ? techRules.RULES_GES_SEUILS_ALT : techRules.RULES_GES_SEUILS },
  ];
  // Seul l'indicateur qui détermine l'étiquette finale (pire rang) compte ; à rang égal, les deux comptent.
  const rang = j => j.seuils.findIndex(t => j.valeur < t) < 0 ? 6 : j.seuils.findIndex(t => j.valeur < t);
  const ok = jeux.filter(j => j.valeur != null && j.valeur >= 0);
  const pire = Math.max(...ok.map(rang), -1);
  const res = [];
  for (const j of ok.filter(j => rang(j) === pire)) {
    // Seuil le plus proche ; i = index du seuil : il sépare TECH_LETTRES[i] (en dessous) de TECH_LETTRES[i+1] (au-dessus).
    let best = null;
    j.seuils.forEach((t, i) => { const d = Math.abs(j.valeur - t) / t; if (d < TECH_MARGE && (!best || d < best.d)) best = { d, t, i }; });
    if (best) res.push({ indicateur: j.indicateur, valeur: j.valeur, seuil: best.t, au_dessus: j.valeur >= best.t,
      classe_basse: TECH_LETTRES[best.i], classe_haute: TECH_LETTRES[best.i + 1], ecart_pct: Math.round(best.d * 1000) / 10 });
  }
  return res.length ? res : null;
}

// Méthode d'application : { immeuble: bool, libelle } ; null si inconnue. Valeurs réelles du jeu :
// « dpe appartement généré à partir des données DPE immeuble », « dpe immeuble collectif », « dpe appartement individuel »,
// « dpe maison individuelle », « dpe issu d'une étude thermique réglementaire RT2012 bâtiment : appartement | immeuble ».
function techMethode(m) {
  const s = techTxt(m);
  if (!s) return null;
  const k = s.toLowerCase();
  if (/g[ée]n[ée]r[ée] [àa] partir des donn[ée]es dpe immeuble/.test(k)) return { immeuble: true, libelle: "Appartement : DPE généré à partir des données du DPE de l'immeuble" };
  if (/dpe immeuble collectif/.test(k)) return { immeuble: true, libelle: "DPE de l'immeuble collectif (tous logements)" };
  if (/rt2012/.test(k)) { const im = /: immeuble/.test(k); return { immeuble: im, libelle: "Étude thermique réglementaire RT2012 (" + (im ? "immeuble" : "appartement") + ")" }; }
  if (/appartement individuel/.test(k)) return { immeuble: false, libelle: "DPE de l'appartement (individuel)" };
  if (/maison individuelle/.test(k)) return { immeuble: false, libelle: "DPE de la maison (individuel)" };
  return { immeuble: false, libelle: s.charAt(0).toUpperCase() + s.slice(1) };
}

// Écart de surface avec le DPE antérieur le plus récent du même logement. `memes` : lignes ADEME { ...ligne, raison } issues de
// histFiltrer. Seuls les rapprochements « forts » (complément d'adresse discriminant : raison « complement ») sont retenus :
// « étage + surface » (±3 m²) et « surface-maison » (±5 m²) sont surface-dépendants par construction : ils masqueraient un
// agrandissement et pourraient rapprocher un voisin de surface proche. Les maisons ne déclenchent donc pas cette alerte.
// Signalé si écart >= 2 m² et >= 5 %. → { precedent: {numero, date, surface}, courant, ecart (m², signé), pct } ou null.
function techEcartSurface(cur, memes) {
  const sc = techNum((cur || {}).surface_habitable_logement);
  const dc = Date.parse((cur || {}).date_etablissement_dpe);
  if (sc == null || sc <= 0) return null;
  const cands = (memes || []).filter(m => m && m.raison === "complement" && techNum(m.surface_habitable_logement) > 0)
    .map(m => ({ m, t: Date.parse(m.date_etablissement_dpe) })).filter(x => !isNaN(x.t) && (isNaN(dc) || x.t < dc))
    .sort((a, b) => b.t - a.t);
  if (!cands.length) return null;
  const p = cands[0].m, sp = techNum(p.surface_habitable_logement);
  const ecart = Math.round((sc - sp) * 10) / 10, pct = Math.round(Math.abs(sc - sp) / sp * 1000) / 10;
  if (Math.abs(ecart) < 2 || pct < 5) return null;
  return { precedent: { numero: p.numero_dpe, date: p.date_etablissement_dpe, surface: sp }, courant: sc, ecart, pct };
}

const techFmt = n => String(Math.round(n * 10) / 10).replace(".", ",");
const techDate = s => { const t = Date.parse(s); return isNaN(t) ? "" : new Date(t).toLocaleDateString("fr-FR", { timeZone: "UTC" }); };

// Alertes de cohérence → [{ type, texte }] (formulation factuelle).
//   r : ligne de recherche (conso, GES, surface, altitude) ; tech : champs techniques ; memes : DPE antérieurs du même logement.
function techAlertes(r, tech, memes) {
  const out = [];
  for (const f of techClasseFragile(r) || []) {
    const nom = f.indicateur === "conso" ? "La classe énergie (consommation" : "La classe climat (émissions de GES";
    const u = f.indicateur === "conso" ? "kWh/m²/an" : "kg CO₂/m²/an";
    const cote = f.au_dessus ? `juste au-dessus du seuil ${f.classe_basse}/${f.classe_haute}` : `juste en dessous du seuil ${f.classe_basse}/${f.classe_haute}`;
    out.push({ type: "fragile", texte: `${nom} ${techFmt(f.valeur)} ${u}) est déterminée par une valeur ${cote} (${f.seuil} ${u}), à ${techFmt(f.ecart_pct)} % près : `
      + `la classe est proche d'une limite et une légère variation des données saisies pourrait la changer.` });
  }
  const m = techMethode((tech || {}).methode_application_dpe);
  if (m && m.immeuble) out.push({ type: "immeuble", texte: `${m.libelle}. Les caractéristiques sont celles de l'immeuble, non relevées dans ce logement : elles peuvent s'en écarter.` });
  const e = techEcartSurface(r, memes);
  if (e) out.push({ type: "surface", texte: `Surface de ${techFmt(e.courant)} m² dans ce DPE, contre ${techFmt(e.precedent.surface)} m² dans le DPE du ${techDate(e.precedent.date)} du même logement `
    + `(${e.ecart > 0 ? "+" : "−"}${techFmt(Math.abs(e.ecart))} m², ${techFmt(e.pct)} %). Les deux valeurs sont publiées telles quelles par l'ADEME.` });
  return out;
}

// ---------- Mise en forme des lignes ----------

const TECH_DEP = [["deperditions_murs", "Murs"], ["deperditions_baies_vitrees", "Fenêtres et baies"], ["deperditions_planchers_hauts", "Toiture / plancher haut"],
  ["deperditions_planchers_bas", "Plancher bas"], ["deperditions_portes", "Portes"], ["deperditions_ponts_thermiques", "Ponts thermiques"],
  ["deperditions_renouvellement_air", "Renouvellement d'air"]];

// Déperditions par poste, triées par part décroissante : [{ cle, label, valeur, pct }] ; postes nuls ou absents omis ; [] si rien.
function techDeperditions(t) {
  t = t || {};
  const l = TECH_DEP.map(([cle, label]) => ({ cle, label, valeur: techNum(t[cle]) })).filter(x => x.valeur != null && x.valeur > 0);
  const tot = l.reduce((s, x) => s + x.valeur, 0);
  if (!(tot > 0)) return [];
  // Plus fort reste au dixième de % : la somme affichée fait exactement 100,0.
  const q = l.map(x => x.valeur / tot * 1000), dix = q.map(Math.floor);
  let reste = 1000 - dix.reduce((s, v) => s + v, 0);
  q.map((v, i) => [v - dix[i], i]).sort((a, b) => b[0] - a[0] || a[1] - b[1]).slice(0, reste).forEach(([, i]) => dix[i]++);
  return l.map((x, i) => ({ ...x, pct: dix[i] / 10 })).sort((a, b) => b.pct - a.pct);
}

const TECH_ISO = [["qualite_isolation_murs", "Murs"], ["qualite_isolation_plancher_haut_comble_perdu", "Toiture (combles perdus)"],
  ["qualite_isolation_plancher_haut_comble_amenage", "Toiture (combles aménagés)"], ["qualite_isolation_plancher_haut_toit_terrasse", "Toit-terrasse"],
  ["qualite_isolation_plancher_bas", "Plancher bas"], ["qualite_isolation_menuiseries", "Menuiseries"], ["qualite_isolation_enveloppe", "Ensemble de l'enveloppe"]];
// Qualité d'isolation par paroi : [{ label, qualite, niveau (0 insuffisante … 3 très bonne ; -1 inconnue) }].
function techIsolation(t) {
  t = t || {};
  const niv = q => ({ "insuffisante": 0, "moyenne": 1, "bonne": 2, "très bonne": 3 })[String(q).toLowerCase()] ?? -1;
  return TECH_ISO.map(([cle, label]) => ({ label, qualite: techTxt(t[cle]) })).filter(x => x.qualite).map(x => ({ ...x, niveau: niv(x.qualite) }));
}

// Groupes { titre, lignes: [[label, valeur]] } ; lignes vides masquées, groupes vides omis.
function techGroupes(t) {
  t = t || {};
  const g = [
    { titre: "Chauffage", lignes: [["Installation", techTxt(t.type_installation_chauffage)], ["Énergie", techTxt(t.type_energie_principale_chauffage)], ["Générateur", techTxt(t.type_generateur_chauffage_principal)]] },
    { titre: "Eau chaude sanitaire", lignes: [["Installation", techTxt(t.type_installation_ecs)], ["Énergie", techTxt(t.type_energie_principale_ecs)], ["Générateur", techTxt(t.type_generateur_chauffage_principal_ecs)]] },
    { titre: "Ventilation", lignes: [["Type", techTxt(t.type_ventilation)]] },
  ];
  return g.map(x => ({ titre: x.titre, lignes: x.lignes.filter(l => l[1]) })).filter(x => x.lignes.length);
}

// ---------- Rendu ----------

const techEsc = s => String(s ?? "").replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

// HTML de la section ; "" si aucune donnée exploitable. Styles : css/technique.css.
function techHtml(r, tech, memes) {
  const grp = techGroupes(tech), iso = techIsolation(tech), dep = techDeperditions(tech), met = techMethode((tech || {}).methode_application_dpe);
  const al = techAlertes(r, tech, memes);
  if (!grp.length && !iso.length && !dep.length && !met && !al.length) return "";
  let h = `<h3>Caractéristiques techniques</h3>`;
  for (const a of al) h += `<p class="tech-alert tech-${a.type}" role="note">${techEsc(a.texte)}</p>`;
  if (met) h += `<dl class="kv tech-kv"><dt>Méthode</dt><dd>${techEsc(met.libelle)}</dd></dl>`;
  for (const g of grp) h += `<h4>${g.titre}</h4><dl class="kv tech-kv">${g.lignes.map(([k, v]) => `<dt>${k}</dt><dd>${techEsc(v)}</dd>`).join("")}</dl>`;
  if (iso.length) h += `<h4>Isolation</h4><ul class="tech-iso">${iso.map(x => `<li><span>${x.label}</span><b class="tech-q q${x.niveau}">${techEsc(x.qualite)}</b></li>`).join("")}</ul>`;
  if (dep.length) h += `<h4>Où part la chaleur</h4><ul class="tech-dep">${dep.map(x =>
    `<li><span class="tl">${x.label}</span><span class="tb" aria-hidden="true"><i style="width:${Math.max(2, Math.min(100, x.pct))}%"></i></span><span class="tp">${techFmt(x.pct)} %</span></li>`).join("")}</ul>`
    + `<p class="hint">Part de chaque poste dans les déperditions de l'enveloppe, telles que calculées par la méthode 3CL du DPE.</p>`;
  return h;
}

// Ligne de fiche complétée par les champs techniques lus à la demande (si la ligne de recherche ne les porte pas).
const TECH_BASE = ["classe_altitude", "surface_habitable_logement", "conso_5_usages_par_m2_ep", "emission_ges_5_usages_par_m2"];
function techBase(r, tech) {
  const o = { ...(r || {}) };
  for (const k of TECH_BASE) if (o[k] == null && tech && tech[k] != null) o[k] = tech[k];
  return o;
}

// Charge les champs techniques (ademe.js) + les DPE du même logement (requête partagée avec l'onglet Historique), puis affiche
// la section. Les erreurs remontent à detail.js (message + « Réessayer »), sauf celles de la requête d'adresse (alerte de surface seule).
async function renderTechnique(ctx, el) {
  const r = ctx.r;
  const [tech, adr] = await Promise.all([techAdeme.ademeTechnique(r.numero_dpe), techAdeme.ademeDpeAdresse(r).catch(() => null)]);
  if (ctx.isCurrent && !ctx.isCurrent()) return;
  const base = techBase(r, tech);
  const memes = adr ? techHist.histFiltrer(base, adr.rows).memes : [];
  el.innerHTML = techHtml(base, tech, memes);
}

if (typeof module !== "undefined") module.exports = { techTxt, techClasseFragile, techMethode, techEcartSurface, techAlertes, techDeperditions, techIsolation, techGroupes, techHtml, techBase, renderTechnique };
