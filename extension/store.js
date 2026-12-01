// ---------------------------------------------------------------------------
// Historique local des annonces vues (storage.local, clé « historique ») : logique pure + accès au stockage.
// Utilisé par le service worker (seul à écrire : les écritures sont sérialisées) et par les tests Node.
// Aucune description, photo, titre ni coordonnée n'est conservé : seulement les critères utiles aux empreintes et à l'historique des prix.
// État : { v: 1, annonces: { "<site>:<id>": entrée } } ;
// entrée : { cle, site, id, url, type, surface, pieces, dpe, ges, conso, gesVal, cp, ville, insee, datePub, dateMaj, oldPrice,
//   prem (1re vue, « AAAA-MM-JJ »), der (dernière vue), derTs (ms), prix: [{ j, p }] (changements de prix vus), fF, ff (empreintes) }
// ---------------------------------------------------------------------------

const stDeps = typeof module !== "undefined" && typeof require === "function" ? require("./core/annonce.js") : null;
function stF(nom) {
  if (stDeps) return stDeps[nom];
  switch (nom) {
    case "extNettoyer": return extNettoyer;
    case "extEmpreinteForte": return extEmpreinteForte;
    case "extEmpreinteFaible": return extEmpreinteFaible;
    case "extJourParis": return extJourParis;
    case "extJours": return extJours;
    case "extDate": return extDate;
  }
  return null;
}

const ST_MAX = 2000;        // annonces conservées au plus (les moins récemment vues sont purgées)
const ST_PRIX_MAX = 40;     // changements de prix conservés par annonce (le premier est toujours gardé)
const ST_CLE = "historique";
const ST_FORMAT = "dpe-finder-extension-historique";
const ST_CHAMPS = ["type", "surface", "pieces", "dpe", "ges", "conso", "gesVal", "cp", "ville", "insee", "datePub", "dateMaj", "oldPrice"];
const ST_SITES = ["lbc", "seloger"];

const stEtatVide = () => ({ v: 1, annonces: {} });
const stCle = (site, id) => `${site}:${id}`;
const stJour = v => typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) && stF("extDate")(v) === v ? v : null;
const stId = v => { const s = String(v ?? ""); return /^[A-Za-z0-9_-]{1,40}$/.test(s) ? s : null; };
const stUrl = (site, v) => {
  try {
    const u = new URL(String(v || ""));
    const ok = u.protocol === "https:" && (site === "lbc" ? /(^|\.)leboncoin\.fr$/.test(u.hostname) : /(^|\.)seloger\.com$/.test(u.hostname));
    return ok ? (u.origin + u.pathname).slice(0, 500) : "";
  } catch { return ""; }
};

// Entrée validée (import, ou lecture d'un stockage ancien) : champs connus seulement, types contrôlés ; null si inutilisable.
function stNettoyerEntree(e) {
  if (!e || typeof e !== "object") return null;
  const site = ST_SITES.includes(e.site) ? e.site : null, id = stId(e.id);
  if (!site || !id) return null;
  const n = stF("extNettoyer")(e);
  const out = { cle: stCle(site, id), site, id, url: stUrl(site, e.url) };
  const auj = stF("extJourParis")(Date.now());
  for (const k of ST_CHAMPS) if (n[k] != null && !((k === "datePub" || k === "dateMaj") && n[k] > auj)) out[k] = n[k];
  out.prem = stJour(e.prem);
  if (out.prem && out.prem > auj) out.prem = null; // date future : entrée invalide
  if (!out.prem) return null;
  out.der = stJour(e.der) || out.prem;
  if (out.der > auj) out.der = auj;
  if (out.der < out.prem) out.der = out.prem;
  out.derTs = Number.isFinite(e.derTs) && e.derTs > 0 && e.derTs <= Date.now() ? e.derTs : Math.min(Date.now(), Date.parse(out.der + "T12:00:00Z"));
  out.prix = (Array.isArray(e.prix) ? e.prix : [])
    .map(x => x && stJour(x.j) && x.j <= auj && Number.isFinite(x.p) && x.p >= 1000 && x.p <= 1e8 ? { j: x.j, p: Math.round(x.p) } : null)
    .filter(Boolean).sort((a, b) => a.j.localeCompare(b.j)).slice(-ST_PRIX_MAX);
  out.fF = stF("extEmpreinteForte")(out);
  out.ff = stF("extEmpreinteFaible")(out);
  return out;
}

// Enregistre une vue de l'annonce. Mute et renvoie etat. → { etat, entree, nouveau, purgees }
function stEnregistrer(etat, annonce, maintenant = Date.now()) {
  if (!etat || typeof etat !== "object" || !etat.annonces) etat = stEtatVide();
  const site = ST_SITES.includes(annonce && annonce.site) ? annonce.site : null, id = stId(annonce && annonce.id);
  if (!site || !id) throw new Error("annonce sans site ni id");
  const cle = stCle(site, id), jour = stF("extJourParis")(maintenant);
  const n = stF("extNettoyer")(annonce);
  const anc = etat.annonces[cle];
  const e = anc ? { ...anc, prix: [...(anc.prix || [])] } : { cle, site, id, prem: jour, prix: [] };
  e.url = stUrl(site, annonce.url) || e.url || "";
  for (const k of ST_CHAMPS) if (n[k] != null) e[k] = n[k]; // une valeur connue n'est pas effacée par une lecture incomplète
  e.der = jour; e.derTs = maintenant;
  if (n.prix) {
    const dernier = e.prix[e.prix.length - 1];
    if (!dernier || dernier.p !== Math.round(n.prix)) e.prix.push({ j: jour, p: Math.round(n.prix) });
    if (e.prix.length > ST_PRIX_MAX) e.prix = [e.prix[0], ...e.prix.slice(-(ST_PRIX_MAX - 1))];
  }
  e.fF = stF("extEmpreinteForte")(e);
  e.ff = stF("extEmpreinteFaible")(e);
  etat.annonces[cle] = e;
  const purgees = stPurger(etat, ST_MAX, cle);
  return { etat, entree: e, nouveau: !anc, purgees };
}

// Garde les max annonces les plus récemment vues (garder : clé à ne jamais purger). → nombre d'annonces retirées.
function stPurger(etat, max = ST_MAX, garder = null) {
  const cles = Object.keys(etat.annonces);
  if (cles.length <= max) return 0;
  const tri = cles.filter(c => c !== garder).sort((a, b) => (etat.annonces[a].derTs || 0) - (etat.annonces[b].derTs || 0));
  const n = cles.length - max;
  for (const c of tri.slice(0, n)) delete etat.annonces[c];
  return n;
}

// Résumé affiché pour une entrée. → { prixActuel, premierPrix, baisse (€, > 0 si le prix a baissé), baissePct, changements,
//   enLigneJours, depuis (jour), origine ("portail" | "vue"), remontee ({ maj, pub } ou null), ancienPrixPortail }
function stResume(e, maintenant = Date.now()) {
  const auj = stF("extJourParis")(maintenant);
  const prix = e.prix || [];
  const premier = prix[0] ? prix[0].p : null, actuel = prix.length ? prix[prix.length - 1].p : null;
  const baisse = premier && actuel ? premier - actuel : null;
  const depuis = e.datePub && e.datePub <= auj ? e.datePub : e.prem;
  const origine = e.datePub && e.datePub <= auj ? "portail" : "vue";
  const remontee = e.datePub && e.dateMaj && stF("extJours")(e.datePub, e.dateMaj) > 1 ? { maj: e.dateMaj, pub: e.datePub } : null;
  return {
    prixActuel: actuel, premierPrix: premier, baisse, baissePct: baisse && premier ? baisse / premier * 100 : null,
    changements: Math.max(0, prix.length - 1), enLigneJours: stF("extJours")(depuis, auj), depuis, origine, remontee,
    ancienPrixPortail: e.oldPrice && actuel && e.oldPrice > actuel ? e.oldPrice : null,
  };
}

// Autres annonces du même bien probable. → { fortes: [...], faibles: [...] } triées par première vue (la plus ancienne d'abord) ;
// chaque élément : { cle, site, id, url, prem, datePub, prix (dernier prix vu) }. Faible : même étiquette, même type, même commune,
// surface à ±1 m², sans consommation ni émissions comparées ; une annonce déjà « forte » n'est pas répétée en « faible ».
function stRapprocher(etat, e) {
  const fortes = [], faibles = [];
  if (!etat || !etat.annonces || !e) return { fortes, faibles };
  for (const o of Object.values(etat.annonces)) {
    if (!o || o.cle === e.cle) continue;
    const resume = { cle: o.cle, site: o.site, id: o.id, url: o.url || "", prem: o.prem, datePub: o.datePub || null,
      prix: o.prix && o.prix.length ? o.prix[o.prix.length - 1].p : null };
    if (e.fF && o.fF === e.fF) fortes.push(resume);
    else if (e.ff && o.ff === e.ff && Math.abs((o.surface || 0) - (e.surface || 0)) <= 1
      && !(e.conso && o.conso && Math.abs(e.conso - o.conso) > 2) && !(e.ges && o.ges && e.ges !== o.ges)) faibles.push(resume); // kWh ou GES connus et différents : autre bien
  }
  const tri = (a, b) => String(a.datePub || a.prem).localeCompare(String(b.datePub || b.prem));
  return { fortes: fortes.sort(tri), faibles: faibles.sort(tri).slice(0, 5) };
}

// ---- Export / import (fichier JSON de l'utilisateur, local) ----
function stExporter(etat, maintenant = Date.now()) {
  return { format: ST_FORMAT, v: 1, exporte: new Date(maintenant).toISOString(),
    annonces: Object.values((etat && etat.annonces) || {}).map(e => { const { fF, ff, ...x } = e; return x; }) };
}
// Fusionne un export dans l'état. → { etat, ajoutees, fusionnees, rejetees } ; erreur si le fichier n'est pas un export valide.
function stImporter(etat, donnees) {
  if (!donnees || donnees.format !== ST_FORMAT || !Array.isArray(donnees.annonces)) throw new Error("Fichier non reconnu : ce n'est pas un export de l'historique DPE Finder.");
  if (!etat || !etat.annonces) etat = stEtatVide();
  let ajoutees = 0, fusionnees = 0, rejetees = 0;
  for (const brut of donnees.annonces.slice(0, ST_MAX * 2)) {
    const e = stNettoyerEntree(brut);
    if (!e) { rejetees++; continue; }
    const anc = etat.annonces[e.cle];
    if (!anc) { etat.annonces[e.cle] = e; ajoutees++; continue; }
    const vus = new Set(), prix = [...anc.prix, ...e.prix].sort((a, b) => a.j.localeCompare(b.j))
      .filter(x => { const k = x.j + ":" + x.p; if (vus.has(k)) return false; vus.add(k); return true; })
      .filter((x, i, t) => i === 0 || t[i - 1].p !== x.p); // garde les changements de prix
    const recent = (e.derTs || 0) > (anc.derTs || 0) ? e : anc;
    const m = { ...anc, ...Object.fromEntries(ST_CHAMPS.filter(k => recent[k] != null).map(k => [k, recent[k]])),
      url: recent.url || anc.url, prem: e.prem < anc.prem ? e.prem : anc.prem, der: e.der > anc.der ? e.der : anc.der,
      derTs: Math.max(e.derTs || 0, anc.derTs || 0), prix: prix.length > ST_PRIX_MAX ? [prix[0], ...prix.slice(-(ST_PRIX_MAX - 1))] : prix };
    m.fF = stF("extEmpreinteForte")(m); m.ff = stF("extEmpreinteFaible")(m);
    etat.annonces[e.cle] = m; fusionnees++;
  }
  stPurger(etat, ST_MAX);
  return { etat, ajoutees, fusionnees, rejetees };
}

// État lu dans le stockage (validé ; un état illisible repart à vide).
function stDepuisStockage(brut) {
  const etat = stEtatVide();
  if (!brut || typeof brut !== "object" || !brut.annonces || typeof brut.annonces !== "object") return etat;
  for (const e of Object.values(brut.annonces)) { const x = stNettoyerEntree(e); if (x) etat.annonces[x.cle] = x; }
  stPurger(etat, ST_MAX);
  return etat;
}

if (typeof module !== "undefined") module.exports = { ST_MAX, ST_PRIX_MAX, ST_CLE, ST_FORMAT, stEtatVide, stNettoyerEntree, stEnregistrer, stPurger,
  stResume, stRapprocher, stExporter, stImporter, stDepuisStockage };

// ---- Badges des pages de résultats (lecture seule : rien n'est enregistré) ----
// items : [{ cle: "<site>:<id>", fF (empreinte forte lue dans la liste, souvent absente) }] (200 au plus).
// → { cle: { suivie: { prem, der, premierPrix, premierJour, prixActuel } } | { autre: { site, id, prem } } } pour les seules clés connues.
function stListe(etat, items) {
  const out = {};
  if (!etat || !etat.annonces || !Array.isArray(items)) return out;
  let parFF = null;
  for (const it of items.slice(0, 200)) {
    const cle = it && typeof it.cle === "string" && /^(?:lbc|seloger):[A-Za-z0-9_-]{1,40}$/.test(it.cle) ? it.cle : null;
    if (!cle || Object.prototype.hasOwnProperty.call(out, cle)) continue;
    const e = Object.prototype.hasOwnProperty.call(etat.annonces, cle) ? etat.annonces[cle] : null;
    if (e) {
      const p = Array.isArray(e.prix) ? e.prix : [];
      out[cle] = { suivie: { prem: e.prem, der: e.der, premierPrix: p.length ? p[0].p : null, premierJour: p.length ? p[0].j : null,
        prixActuel: p.length ? p[p.length - 1].p : null } };
      continue;
    }
    const f = typeof it.fF === "string" && it.fF.length < 120 ? it.fF : null;
    if (!f) continue;
    if (!parFF) { // index construit à la première empreinte demandée : la 1re vue la plus ancienne par empreinte
      parFF = new Map();
      for (const o of Object.values(etat.annonces)) if (o && o.fF && (!parFF.has(o.fF) || o.prem < parFF.get(o.fF).prem)) parFF.set(o.fF, o);
    }
    const o = parFF.get(f);
    if (o) out[cle] = { autre: { site: o.site, id: o.id, prem: o.prem } };
  }
  return out;
}
if (typeof module !== "undefined") module.exports.stListe = stListe;
