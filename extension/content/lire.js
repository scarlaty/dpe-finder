// ---------------------------------------------------------------------------
// Lecture d'une annonce à partir d'un instantané de la page (pur : testable sous Node).
// instantane : { url, initial (true : URL du document chargé, pas d'une navigation interne), scripts: [{ id, type, texte }],
//   criteres: { data-qa-id: texte }, prixTexte, titre, texteVisible, pap (papInstantane) }
// → { annonce (modèle de core/annonce.js, avec description), perime, degrade (extDegrade), raison } ou null si la page n'est pas une
//   annonce prise en charge ;
//   { annonce: null, horsVente: true } pour une location PAP (même forme d'URL que les ventes).
// Dépend de : core/annonce.js, adapters/lbc.js, adapters/seloger.js, adapters/pap.js, adapters/generic.js, lib/parse.js (globales ou require).
// ---------------------------------------------------------------------------

const extDeps = typeof module !== "undefined" && typeof require === "function"
  ? { ...require("../core/annonce.js"), ...require("./adapters/lbc.js"), ...require("./adapters/seloger.js"), ...require("./adapters/generic.js"),
    ...require("./adapters/pap.js") }
  : null;
// Dans le navigateur, les fonctions des autres scripts de contenu sont des déclarations globales du même monde isolé (références
// directes : selon le navigateur, elles ne sont pas toutes des propriétés de globalThis).
function extF(nom) {
  if (extDeps) return extDeps[nom];
  switch (nom) {
    case "lbcIdDepuisUrl": return lbcIdDepuisUrl;
    case "lbcDepuisNextData": return lbcDepuisNextData;
    case "lbcDepuisDom": return lbcDepuisDom;
    case "slIdDepuisUrl": return slIdDepuisUrl;
    case "slDepuisScripts": return slDepuisScripts;
    case "genDepuisJsonLd": return genDepuisJsonLd;
    case "papIdDepuisUrl": return papIdDepuisUrl;
    case "papDepuisPage": return papDepuisPage;
    case "extDepuisTexte": return extDepuisTexte;
    case "extFusionner": return extFusionner;
  }
  return null;
}

// Site et id de l'annonce d'une URL → { site, id } ou null.
function extIdentifier(url) {
  const lbc = extF("lbcIdDepuisUrl")(url);
  if (lbc) return { site: "lbc", id: lbc };
  const sl = extF("slIdDepuisUrl")(url);
  if (sl) return { site: "seloger", id: sl.id };
  const pap = extF("papIdDepuisUrl")(url);
  if (pap) return { site: "pap", id: pap };
  return null;
}

function extLire(inst) {
  if (!inst || typeof inst.url !== "string") return null;
  const ident = extIdentifier(inst.url);
  if (!ident) return null;
  const scripts = Array.isArray(inst.scripts) ? inst.scripts : [];
  const parts = [];
  let perime = false, descr = "";
  if (ident.site === "lbc") {
    const nd = scripts.find(s => s && s.id === "__NEXT_DATA__");
    if (nd) {
      const r = extF("lbcDepuisNextData")(nd.texte, inst.url);
      perime = r.perime;
      if (r.valeurs) { parts.push({ source: "json", valeurs: r.valeurs }); descr = r.valeurs.description || ""; }
    }
    if (!parts.length) parts.push({ source: "dom", valeurs: extF("lbcDepuisDom")(inst.criteres, inst.prixTexte) });
  } else if (ident.site === "pap") {
    // PAP : JSON-LD « Product » (prix, surface, pièces, type, commune) et éléments affichés de l'annonce (étiquettes, date, plan).
    const r = extF("papDepuisPage")(scripts.filter(s => s && /ld\+json/i.test(s.type || "")).map(s => s.texte), inst.pap, inst.url);
    if (!r.vente) return { annonce: null, horsVente: true, perime: false, raison: "" }; // location : hors du champ de l'extension
    // Sans JSON-LD, la nature n'est pas connue (même forme d'URL pour les locations) : vente seulement si le titre le dit.
    if (!r.valeurs && !r.perime && !/\bvente\b/i.test(`${inst.titre || ""} ${String((inst.pap && inst.pap.texte) || "").slice(0, 300)}`))
      return { annonce: null, horsVente: true, perime: false, raison: "" };
    perime = r.perime;
    if (r.valeurs) { parts.push({ source: "jsonld", valeurs: r.valeurs }); descr = r.valeurs.description || ""; }
    if (r.dom && !perime) parts.push({ source: "dom", valeurs: r.dom });
  } else {
    const r = extF("slDepuisScripts")(scripts.filter(s => s && !s.type).map(s => s.texte), inst.url);
    perime = r.perime;
    if (r.valeurs) {
      parts.push({ source: "json", valeurs: r.valeurs }); descr = r.valeurs.description || "";
      if (r.idJson) ident.id = r.idJson; // référence de l'annonce (identique pour l'ancienne et la nouvelle URL d'une même annonce)
    }
  }
  // JSON-LD : ignoré si les données intégrées sont périmées (il l'est aussi après une navigation interne).
  const ld = perime || ident.site === "pap" ? null : extF("genDepuisJsonLd")(scripts.filter(s => s && /ld\+json/i.test(s.type || "")).map(s => s.texte));
  if (ld) parts.push({ source: "jsonld", valeurs: ld.valeurs });
  // Texte : description (JSON) pour les valeurs DPE absentes du JSON (kWh, kg CO2) ; sinon titre et blocs de l'annonce affichée
  // (jamais toute la page). Sans description JSON, consommation et émissions lues dans l'affichage ne sont pas retenues : elles
  // entreraient dans l'empreinte « forte » alors qu'elles peuvent venir d'un autre bloc (annonce précédente, annonces similaires).
  // PAP : blocs de l'annonce lus par papInstantane (titre avec le prix, pièces, surface, description), jamais le reste de la page.
  // JSON-LD d'une autre annonce que l'URL (page rendue côté serveur : ne devrait pas arriver) : rien n'est lu dans cette page.
  const visible = ident.site === "pap" ? (inst.pap && !perime && inst.pap.texte) || "" : inst.texteVisible;
  const texte = descr || (ident.site === "pap" && perime ? "" : [inst.titre, visible, ld && ld.texte].filter(Boolean).join("\n"));
  const tx = extF("extDepuisTexte")(texte);
  if (descr) { delete tx.prix; delete tx.surface; delete tx.cp; } // la description d'une annonce lue en JSON ne remplace pas le JSON
  else { delete tx.conso; delete tx.gesVal; }
  parts.push({ source: "texte", valeurs: tx });
  const annonce = extF("extFusionner")({ site: ident.site, id: ident.id, url: inst.url.split("#")[0] }, parts);
  if (!annonce.description && descr) annonce.description = descr;
  const degrade = extDegrade(ident.site, inst, scripts, parts);
  return { annonce, perime, degrade,
    raison: perime && !degrade ? "Page ouverte sans rechargement : annonce lue dans l'affichage, lecture moins sûre." : "" };
}

// Adaptateur dégradé : la source structurée attendue manque (ou ne décrit pas l'annonce) sur une page chargée directement, et
// l'annonce est lue dans l'affichage ou le texte. Après une navigation interne (inst.initial faux), les données intégrées décrivent
// normalement la page précédente : ce n'est pas un signe de changement de format. → { site, attendu } ou null.
const EXT_SOURCES_ATTENDUES = { lbc: "__NEXT_DATA__ (props.pageProps.ad)", seloger: "__UFRN_LIFECYCLE_SERVERREQUEST__", pap: "JSON-LD Product" };
function extDegrade(site, inst, scripts, parts) {
  const structuree = parts.some(p => p.source === (site === "pap" ? "jsonld" : "json"));
  if (structuree) return null;
  if (site !== "pap" && !inst.initial) return null; // navigation interne : données intégrées périmées, attendu
  return { site, attendu: EXT_SOURCES_ATTENDUES[site] || "données structurées",
    present: site === "lbc" ? scripts.some(s => s && s.id === "__NEXT_DATA__") : site === "seloger" ? scripts.some(s => s && !s.type && String(s.texte || "").includes("__UFRN_LIFECYCLE_SERVERREQUEST__")) : scripts.some(s => s && /ld\+json/i.test(s.type || "")) };
}

// ---- Affichage encore celui d'une autre annonce (navigation interne) ----
// memo : Map signature de l'affichage → clé (site:id) sous laquelle cet affichage a été observé, pour les derniers instantanés (lus
// ou abandonnés). Un affichage déjà observé sous une AUTRE clé n'est pas celui de l'annonce courante : il ne doit pas être lu sous
// son id. Le même affichage observé sous la même clé (nouvelle lecture de la même annonce) reste valable.
const EXT_MEMO_MAX = 30;
function extAffichageAncien(memo, sig, cle) {
  return !!(memo && sig && memo.has(sig) && memo.get(sig) !== cle);
}
function extMemoriser(memo, sig, cle) {
  if (!memo || !sig || memo.has(sig)) return; // la première clé observée pour un affichage fait foi
  memo.set(sig, cle);
  while (memo.size > EXT_MEMO_MAX) memo.delete(memo.keys().next().value);
}

if (typeof module !== "undefined") module.exports = { extIdentifier, extLire, extDegrade, extAffichageAncien, extMemoriser };
