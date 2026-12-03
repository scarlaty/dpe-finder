// ---------------------------------------------------------------------------
// Modèle commun d'une annonce lue sur un portail, fusion des sources, dates, empreintes DPE.
// Logique pure (aucun accès au DOM ni au stockage) : chargée par les scripts de contenu, le service worker et les tests Node.
// Noms préfixés ext / EXT : les scripts de contenu partagent une même portée globale avec lib/parse.js et lib/site.js.
//
// Modèle : { site, id, url, prix, surface, pieces, type ("appartement" | "maison" | null), dpe, ges (lettres A–G), dpeAnnonce (lettre
//   énergie affichée par l'annonce, seulement quand elle diffère de dpe : voir extNettoyer), conso (kWh/m²/an),
//   gesVal (kg CO2/m²/an), cp, ville, insee, lat, lng, geoPrecis (true : coordonnées de la rue ou de l'adresse, pas du centre de la
//   commune ou du quartier), precPos ("rue" | "quartier" | "commune" : précision de la position, recherche de la vente DVF),
//   annee (année de construction), datePub, dateMaj ("AAAA-MM-JJ"), oldPrice, description (jamais stockée),
//   source ("json" | "jsonld" | "dom" | "texte" : source du prix), sources ({ champ: source }), confiance ("haute" | "moyenne" | "faible") }
// ---------------------------------------------------------------------------

const EXT_CHAMPS = ["prix", "surface", "pieces", "type", "dpe", "ges", "conso", "gesVal", "cp", "ville", "insee", "lat", "lng", "datePub",
  "dateMaj", "oldPrice", "inseeIndice", "description", "geoPrecis", "annee", "precPos"];
const EXT_RANG_SOURCE = { json: 0, jsonld: 1, dom: 2, texte: 3 };
const EXT_SITES = { lbc: "Leboncoin", seloger: "SeLoger", pap: "PAP" };
// Précision de la position donnée par le portail : « rue » (point de la rue ou de l'adresse), « quartier » (centre d'un quartier),
// « commune » (centre de la commune). Seule une position « rue » sert à rapprocher l'annonce d'une vente DVF (core/dvf.js).
const EXT_PRECISIONS = ["rue", "quartier", "commune"];

// Nombre fini > 0 dans [min ; max], sinon null. Accepte « 1 230,5 ».
function extNombre(v, min = 0, max = Infinity) {
  if (v == null || v === "" || typeof v === "boolean") return null;
  const n = typeof v === "number" ? v : Number(String(v).replace(/[\s  ]/g, "").replace(",", "."));
  return Number.isFinite(n) && n > min && n <= max ? n : null;
}
const extLettre = v => { const s = String(v ?? "").trim().toUpperCase(); return /^[A-G]$/.test(s) ? s : null; };
const extCp = v => { const s = String(v ?? "").trim(); return /^(?:0[1-9]|[1-8]\d|9[0-5]|2[AB])\d{3}$|^97[1-6]\d{2}$/i.test(s) ? s.toUpperCase() : null; };
const extInsee = v => { const s = String(v ?? "").trim().toUpperCase(); return /^(?:\d{5}|2[AB]\d{3})$/.test(s) ? s : null; };
const extTexte = (v, max = 120) => { const s = String(v ?? "").replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim(); return s ? s.slice(0, max) : null; };
function extType(v) {
  const s = String(v ?? "").toLowerCase();
  if (/maison|villa|house|pavillon/.test(s)) return "maison";
  if (/appartement|apartment|flat|studio|duplex|loft/.test(s)) return "appartement";
  return null;
}

// Date → « AAAA-MM-JJ » (jour civil à Paris) ; null si illisible.
// « 2025-04-26 04:20:57 » (Leboncoin : heure de Paris sans fuseau) : la date est prise telle quelle.
// « 2026-06-05T18:14:00Z » (ISO avec fuseau) : convertie en jour civil à Paris.
function extDate(v) {
  if (v == null || v === "") return null;
  const s = String(v).trim();
  const local = /^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2})(?::\d{2}(?:\.\d+)?)?)?$/.exec(s);
  if (local) return extJourValide(+local[1], +local[2], +local[3]);
  const d = new Date(s);
  if (!Number.isFinite(d.getTime())) return null;
  return extJourParis(d);
}
function extJourValide(a, m, j) {
  const d = new Date(Date.UTC(a, m - 1, j));
  return a >= 2000 && a <= 2100 && d.getUTCMonth() === m - 1 && d.getUTCDate() === j
    ? `${a}-${String(m).padStart(2, "0")}-${String(j).padStart(2, "0")}` : null;
}
// Jour civil à Paris d'un instant (Date ou nombre).
function extJourParis(t) {
  const d = new Date(t);
  if (!Number.isFinite(d.getTime())) return null;
  try {
    const p = Object.fromEntries(new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Paris", year: "numeric", month: "2-digit", day: "2-digit" })
      .formatToParts(d).map(x => [x.type, x.value]));
    return `${p.year}-${p.month}-${p.day}`;
  } catch { return d.toISOString().slice(0, 10); }
}
// Nombre de jours entiers entre deux jours « AAAA-MM-JJ » (b − a) ; null si l'un est invalide.
function extJours(a, b) {
  const ta = Date.parse(a + "T00:00:00Z"), tb = Date.parse(b + "T00:00:00Z");
  return Number.isFinite(ta) && Number.isFinite(tb) ? Math.round((tb - ta) / 864e5) : null;
}
// « AAAA-MM-JJ » → « JJ/MM/AAAA » (court : « JJ/MM »).
function extDateFr(j, court = false) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(j || ""));
  return m ? (court ? `${m[3]}/${m[2]}` : `${m[3]}/${m[2]}/${m[1]}`) : "";
}

// Étiquette de l'annonce normalisée : etiquetteAnnonce de js/rules.js (recopiée dans lib/site.js pour les scripts de contenu et dans
// lib/recherche.js pour l'arrière-plan) → { etiq, affichee, ges, corrigee, libelle, note } ; null si la fonction n'est pas chargée.
function extEtiquette(dpe, ges) {
  let f = typeof etiquetteAnnonce === "function" ? etiquetteAnnonce : null;
  if (!f && typeof module !== "undefined" && typeof require === "function") { try { f = require("../lib/site.js").etiquetteAnnonce; } catch { f = null; } }
  return f ? f(dpe, ges) : null;
}
// « D affichée, E réelle (GES E) » pour un modèle dont l'étiquette a été corrigée, sinon "".
function extEtiqLibelle(a) {
  if (!a || !a.dpeAnnonce || a.dpeAnnonce === a.dpe) return "";
  const n = extEtiquette(a.dpeAnnonce, a.ges);
  return n && n.corrigee && n.etiq === a.dpe ? n.libelle : "";
}
// Lettre énergie affichée par l'annonce (critères de recherche du DPE, empreintes, historique) : dpeAnnonce s'il mène encore à dpe
// avec la classe GES (sinon dpe a été changé : dpeAnnonce périmé, ignoré), sinon dpe.
function extDpeAffiche(a) {
  if (!a) return null;
  const aff = extLettre(a.dpeAnnonce), dpe = extLettre(a.dpe);
  if (aff && aff !== dpe) { const n = extEtiquette(aff, a.ges); if (n && n.corrigee && n.etiq === dpe) return aff; }
  return dpe;
}

// Nettoie un objet partiel (sortie d'un adaptateur) : types, bornes, longueurs. Champs invalides retirés.
// Étiquette DPE normalisée ici, une fois pour toutes (etiquetteAnnonce, js/rules.js) : depuis juillet 2021, l'étiquette est la plus
// mauvaise des classes énergie et GES. Annonce « énergie D, GES E » → dpe "E" (étiquette réelle : comparaison au marché, ajustement,
// lien Investir…) et dpeAnnonce "D" (lettre affichée, montrée à l'utilisateur) ; rien ne change si les lettres sont cohérentes ou si
// l'une manque. Idempotent : un modèle déjà normalisé est relu à partir de dpeAnnonce.
function extNettoyer(a) {
  const o = {};
  if (!a || typeof a !== "object") return o;
  const put = (k, v) => { if (v != null) o[k] = v; };
  put("prix", extNombre(a.prix, 1000, 1e8));
  put("surface", extNombre(a.surface, 5, 5000));
  put("pieces", extNombre(a.pieces, 0, 50));
  if (o.pieces != null) o.pieces = Math.round(o.pieces);
  put("type", extType(a.type));
  const dpeLu = extDpeAffiche(a), ges = extLettre(a.ges), et = dpeLu && ges ? extEtiquette(dpeLu, ges) : null;
  put("dpe", et && et.corrigee ? et.etiq : dpeLu);
  if (et && et.corrigee) o.dpeAnnonce = dpeLu;
  put("ges", ges);
  put("conso", extNombre(a.conso, 0, 2000));
  put("gesVal", extNombre(a.gesVal, 0, 600));
  put("cp", extCp(a.cp));
  put("ville", extTexte(a.ville, 80));
  put("insee", extInsee(a.insee));
  put("inseeIndice", extInsee(a.inseeIndice)); // code INSEE proposé par le portail, non garanti : indice pour geo.api.gouv.fr, jamais stocké
  const coord = (v, lim) => typeof v === "number" && Number.isFinite(v) && Math.abs(v) <= lim ? v : null;
  const lat = coord(a.lat, 90), lng = coord(a.lng, 180);
  if (lat != null && lng != null) { o.lat = lat; o.lng = lng; if (a.geoPrecis === true) o.geoPrecis = true; }
  if (EXT_PRECISIONS.includes(a.precPos)) o.precPos = a.precPos;
  const an = extNombre(a.annee, 1000, 2100);
  if (an != null && Number.isInteger(an)) o.annee = an;
  put("datePub", extDate(a.datePub));
  put("dateMaj", extDate(a.dateMaj));
  put("oldPrice", extNombre(a.oldPrice, 1000, 1e8));
  if (typeof a.description === "string" && a.description.trim()) o.description = a.description.slice(0, 20000);
  return o;
}

// Valeurs lues par parseAnnonce (lib/parse.js) dans un texte → objet partiel du modèle.
function extDepuisTexte(texte) {
  const parse = typeof parseAnnonce === "function" ? parseAnnonce : (typeof require === "function" ? require("../lib/parse.js").parseAnnonce : null);
  if (!parse || !String(texte || "").trim()) return {};
  const v = parse(String(texte).slice(0, 50000)).values || {};
  const cps = String(v.loc || "").split(",").map(s => s.trim()).filter(Boolean);
  return extNettoyer({ prix: v.prix, surface: v.surf, type: v.type, dpe: v.etiq, ges: v.etiqGes, conso: v.conso, gesVal: v.ges,
    cp: cps.length === 1 ? cps[0] : null });
}

// Fusion champ par champ : parts = [{ source, valeurs }] ; pour chaque champ, la source la plus fiable (json > jsonld > dom > texte)
// qui le fournit l'emporte. base : { site, id, url }.
function extFusionner(base, parts) {
  const out = { site: base.site, id: String(base.id), url: base.url || "", sources: {} };
  const tri = (parts || []).filter(p => p && p.valeurs).slice()
    .sort((a, b) => (EXT_RANG_SOURCE[a.source] ?? 9) - (EXT_RANG_SOURCE[b.source] ?? 9));
  for (const k of EXT_CHAMPS) {
    for (const p of tri) {
      const n = extNettoyer(p.valeurs), v = k === "dpe" ? extDpeAffiche(n) : n[k]; // étiquette : lettre affichée, normalisée ci-dessous
      if (v != null) { out[k] = v; out.sources[k] = p.source; break; }
    }
  }
  // Étiquette énergie et classe GES peuvent venir de sources différentes : normalisation sur les valeurs retenues (extNettoyer).
  const et = out.dpe && out.ges ? extEtiquette(out.dpe, out.ges) : null;
  if (et && et.corrigee) { out.dpeAnnonce = out.dpe; out.dpe = et.etiq; }
  // lat / lng vont ensemble (nettoyés ensemble) ; la précision n'est retenue que si elle vient de la même source que les coordonnées
  if ((out.lat == null) !== (out.lng == null)) { delete out.lat; delete out.lng; }
  if (out.geoPrecis && (out.lat == null || out.sources.geoPrecis !== out.sources.lat)) { delete out.geoPrecis; delete out.sources.geoPrecis; }
  // Précision : seulement celle de la source qui a fourni la position retenue.
  if (out.lat == null || out.sources.precPos !== out.sources.lat) { delete out.precPos; delete out.sources.precPos; }
  out.source = out.sources.prix || out.sources.surface || (tri[0] && tri[0].source) || "texte";
  const r = EXT_RANG_SOURCE[out.source] ?? 3;
  out.confiance = r <= 1 && out.prix && out.surface ? "haute" : r <= 2 && out.prix ? "moyenne" : "faible";
  return out;
}

// Code INSEE de l'arrondissement municipal (Paris, Lyon, Marseille) déduit du code postal, sinon null.
// Les agrégats par commune du site sont publiés par arrondissement (75101…75120, 69381…69389, 13201…13216).
function extArrondissement(cp) {
  const s = String(cp || "");
  let m;
  if ((m = /^750(\d{2})$/.exec(s)) && +m[1] >= 1 && +m[1] <= 20) return "751" + m[1];
  if (s === "75116") return "75116";
  if ((m = /^6900(\d)$/.exec(s)) && +m[1] >= 1) return "6938" + m[1];
  if ((m = /^130(\d{2})$/.exec(s)) && +m[1] >= 1 && +m[1] <= 16) return "132" + m[1];
  return null;
}
const extNorm = s => String(s || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase()
  .replace(/\b(\d+)\s*(?:e|eme|er)\b.*$/, "").replace(/\barrondissement\b.*$/, "").replace(/\bst\b/g, "saint").replace(/\bste\b/g, "sainte")
  .replace(/[^a-z0-9]+/g, " ").trim();
// Choix de la commune parmi la réponse de geo.api.gouv.fr (?codePostal=…) : [{ nom, code }]. indice : code INSEE proposé par le
// portail (non garanti), retenu seulement s'il figure dans la réponse. → { insee, nom } ou null (ambigu ou introuvable).
function extChoisirCommune(communes, { cp, ville, indice } = {}) {
  const arr = extArrondissement(cp);
  if (arr) return { insee: arr, nom: ville || "" };
  const liste = (Array.isArray(communes) ? communes : []).filter(c => c && extInsee(c.code) && typeof c.nom === "string");
  if (!liste.length) return null;
  const ind = extInsee(indice);
  if (ind) { const c = liste.find(x => x.code === ind); if (c) return { insee: c.code, nom: c.nom }; }
  if (liste.length === 1) return { insee: liste[0].code, nom: liste[0].nom };
  const v = extNorm(ville);
  if (!v) return null;
  const memes = liste.filter(c => extNorm(c.nom) === v);
  if (memes.length === 1) return { insee: memes[0].code, nom: memes[0].nom };
  return null;
}

// ---- Empreintes DPE (republication probable) ----
// Forte : étiquettes énergie + GES, consommation et émissions (arrondies), surface arrondie au m², commune (code postal, présent sur
// tous les portails ; à défaut code INSEE).
// Faible : étiquette énergie + commune (+ type), la surface est comparée à ±1 m² au moment de la recherche. null si incomplète.
function extCommuneCle(a) { return a.cp || (a.insee ? "i" + a.insee : null); }
// Étiquette : lettre affichée par l'annonce (extDpeAffiche), comme avant la normalisation de l'étiquette : empreintes inchangées.
function extEmpreinteForte(a) {
  const dpe = extDpeAffiche(a);
  if (!a || !dpe || !a.ges || !(a.conso > 0) || !(a.gesVal > 0) || !(a.surface > 0)) return null;
  const c = extCommuneCle(a);
  return c ? `F|${dpe}${a.ges}|${Math.round(a.conso)}|${Math.round(a.gesVal)}|${Math.round(a.surface)}|${c}` : null;
}
function extEmpreinteFaible(a) {
  const dpe = extDpeAffiche(a);
  if (!a || !dpe || !(a.surface > 0)) return null;
  const c = extCommuneCle(a);
  return c ? `f|${dpe}|${a.type || "?"}|${c}` : null;
}

// Position approximative transmise au service worker et conservée (écart annonce / vente DVF) : seulement si le portail la donne à
// la rue près ; arrondie à 3 décimales (≈ 110 m en latitude, ≈ 75 m en longitude). → { lat, lng, prec } ou null.
function extPosApprox(a) {
  if (!a || a.precPos !== "rue" || typeof a.lat !== "number" || typeof a.lng !== "number") return null;
  if (!Number.isFinite(a.lat) || !Number.isFinite(a.lng) || Math.abs(a.lat) > 90 || Math.abs(a.lng) > 180 || (!a.lat && !a.lng)) return null;
  const r = v => Math.round(v * 1000) / 1000;
  return { lat: r(a.lat), lng: r(a.lng), prec: "rue" };
}

// Libellé court d'une annonce (sans titre ni description) : « Appartement 3 p. 58 m² · Vouvray (37210) ».
function extLibelle(a) {
  const t = a.type === "maison" ? "Maison" : a.type === "appartement" ? "Appartement" : "Bien";
  const p = a.pieces ? ` ${a.pieces} p.` : "", s = a.surface ? ` ${String(Math.round(a.surface * 10) / 10).replace(".", ",")} m²` : "";
  const lieu = a.ville ? ` · ${a.ville}${a.cp ? ` (${a.cp})` : ""}` : a.cp ? ` · ${a.cp}` : "";
  return `${t}${p}${s}${lieu}`;
}
const extEur = v => Number.isFinite(v) ? Math.round(v).toLocaleString("fr-FR").replace(/[  ]/g, " ") + " €" : "–";

// ---- Liens vers le site DPE Finder (nouvel onglet) ----
const EXT_SITE_URL = "https://scarlaty.github.io/dpe-finder/";
// Critères de recherche du DPE d'une annonce (champs du formulaire de js/search.js : loc, type, surf, conso, ges, etiq, etiqGes), en
// texte comme dans le formulaire ; null sans code postal. Étiquettes telles qu'affichées par l'annonce (extDpeAffiche) : la recherche
// applique elle-même la règle du double seuil (etiqRecherche) et signale l'incohérence. Seules données de l'annonce envoyées à l'ADEME (DPE probables, bg-dpe.js) :
// jamais son adresse sur le portail, son identifiant, son prix ni sa position.
function extCriteresRecherche(a) {
  const cp = a && extCp(a.cp);
  if (!cp || !/^\d{5}$/.test(cp)) return null; // code postal à 5 chiffres (buildParams : code_postal_ban_in)
  const q = { loc: cp };
  const type = extType(a.type), surf = extNombre(a.surface, 5, 5000), conso = extNombre(a.conso, 0, 2000), ges = extNombre(a.gesVal, 0, 600);
  if (type) q.type = type;
  if (surf) q.surf = String(Math.round(surf * 100) / 100);
  if (conso) q.conso = String(Math.round(conso));
  if (ges) q.ges = String(Math.round(ges));
  if (extDpeAffiche(a)) q.etiq = extDpeAffiche(a);
  if (extLettre(a.ges)) q.etiqGes = extLettre(a.ges);
  return q;
}
// #/dpe : recherche du DPE avec ces critères (tolérances par défaut du formulaire) ; null sans code postal.
function extLienRecherche(a) {
  const c = extCriteresRecherche(a);
  return c ? EXT_SITE_URL + "#/dpe?" + new URLSearchParams(c).toString() : null;
}
// #/bien/<numéro> : fiche d'un DPE sur le site (Router.ficheHash, js/router.js) ; null si le numéro n'a pas la forme d'un numéro ADEME.
function extLienFiche(numero) {
  const n = String(numero ?? "").trim().toUpperCase();
  return /^[0-9A-Z]{8,20}$/.test(n) ? EXT_SITE_URL + "#/bien/" + encodeURIComponent(n) : null;
}
// #/estimer : paramètres de estParseQuery (js/estimer.js) ; l'adresse précise reste à choisir sur le site. Le prix reste dans le hash
// (jamais envoyé à un serveur : le fragment d'URL n'est pas transmis). Étiquette corrigée : lettre affichée + classe GES (etiq, etiqGes),
// normalisées à la lecture par le site (etiquetteAnnonce), qui montre les deux.
function extLienEstimer(a) {
  if (!a) return null;
  const q = new URLSearchParams();
  const lieu = [a.ville, a.cp].filter(Boolean).join(" ");
  if (lieu) q.set("adresse", lieu.slice(0, 200));
  if (a.insee) q.set("insee", a.insee);
  q.set("type", a.type === "maison" ? "M" : "A");
  if (a.surface >= 9 && a.surface <= 5000) q.set("surf", String(Math.round(a.surface * 100) / 100));
  if (a.pieces >= 1 && a.pieces <= 20) q.set("pieces", String(a.pieces));
  q.set("R", "300");
  const lib = extEtiqLibelle(a);
  if (a.dpe) q.set("etiq", lib ? a.dpeAnnonce : a.dpe);
  if (lib) q.set("etiqGes", a.ges);
  if (a.prix) q.set("prix", String(Math.round(a.prix)));
  return EXT_SITE_URL + "#/estimer?" + q.toString();
}
// URL autorisée à l'ouverture par le service worker (lien vers le site seulement).
const extLienAutorise = u => typeof u === "string" && u.length < 2000 && u.startsWith(EXT_SITE_URL);

if (typeof module !== "undefined") module.exports = { EXT_CHAMPS, EXT_SITES, EXT_SITE_URL, extNombre, extLettre, extCp, extInsee, extType, extDate,
  extJourParis, extJours, extDateFr, extNettoyer, extEtiquette, extEtiqLibelle, extDpeAffiche, extDepuisTexte, extFusionner, extArrondissement, extChoisirCommune, extNorm,
  extEmpreinteForte, extEmpreinteFaible, extPosApprox, EXT_PRECISIONS, extLibelle, extEur, extCriteresRecherche, extLienRecherche, extLienFiche,
  extLienEstimer, extLienAutorise };
