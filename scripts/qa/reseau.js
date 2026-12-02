// Réseau simulé des tests d'interface (scripts/qa/ui.js) : réponses enregistrées une fois (mode --enregistrer, réseau réel), réduites,
// puis rejouées sans aucun accès au réseau. Fonctions pures (testées par tests/qa-ui.test.js) + lecture / écriture du magasin.
//
// Magasin : tests/fixtures/ui/reseau.json = { enregistre, entrees:[{ m, u, s, t, acao?, b?, f?, enc? }] }
//   m : méthode, u : URL complète, s : statut HTTP, t : type de contenu, acao : en-tête Access-Control-Allow-Origin réel,
//   b : corps (texte, ou base64 si enc = "base64"),
//   f : corps volumineux rangé à part (tests/fixtures/ui/corps/<f>), lu tel quel (octets exacts : intégrité SRI des scripts du CDN).
"use strict";
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");

const SEUIL_FICHIER = 16 * 1024;   // au-delà : corps rangé dans un fichier séparé (diffs lisibles)
const MAX_RESULTATS = 40;          // tableaux de résultats tronqués à l'enregistrement (fixtures réduites)

// Hôtes dont les images ne sont jamais enregistrées : tuiles de carte et photos (une image PNG grise de 1 pixel est servie à la place).
const PNG_1PX = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGO4e/fufwAIyQOXr/3newAAAABJRU5ErkJggg==", "base64");

// Clé de comparaison d'une requête : méthode, hôte, chemin, paramètres triés.
function cleRequete(methode, url) {
  const u = new URL(url);
  const params = [...u.searchParams.entries()].sort((a, b) => a[0] === b[0] ? (a[1] < b[1] ? -1 : a[1] > b[1] ? 1 : 0) : a[0] < b[0] ? -1 : 1);
  return { m: String(methode || "GET").toUpperCase(), hote: u.host, chemin: u.pathname, params };
}
const cleTexte = k => `${k.m} ${k.hote}${k.chemin}?${k.params.map(([a, b]) => `${a}=${b}`).join("&")}`;

// Réponse enregistrée pour une requête : même clé exacte, sinon même méthode + hôte + chemin avec le plus de paramètres identiques,
// à condition que les noms de paramètres soient les mêmes (exacte: false ; scripts/qa/ui.js en fait un échec : la page reste
// utilisable pour la suite du parcours, mais une requête aux paramètres changés n'est jamais acceptée en silence). null : inconnue.
function chercher(entrees, methode, url) {
  const k = cleRequete(methode, url), t = cleTexte(k);
  let meilleure = null, score = -1;
  for (const e of entrees) {
    const ke = cleRequete(e.m, e.u);
    if (ke.m !== k.m || ke.hote !== k.hote || ke.chemin !== k.chemin) continue;
    if (cleTexte(ke) === t) return { entree: e, exacte: true };
    const noms = p => p.map(x => x[0]).join("&");
    if (noms(ke.params) !== noms(k.params)) continue;
    const communs = ke.params.filter(([a, b]) => k.params.some(([c, d]) => a === c && b === d)).length;
    if (communs > score) { score = communs; meilleure = e; }
  }
  return meilleure ? { entree: meilleure, exacte: false } : null;
}

// Réduction d'un corps à l'enregistrement (fixtures réduites, comportement identique au rejeu puisque c'est le corps réduit qui
// est servi dès l'enregistrement) :
//  - fichiers d'encadrement de Loyer Conforme (CSV « territoire,… », GeoJSON avec properties.territoire) : seul le territoire de
//    Lille (TERRITOIRES) est gardé ;
//  - JSON (selon le type annoncé ou le contenu : l'API DVF répond en text/html) : tableaux « results » / « features » tronqués à
//    MAX_RESULTATS, « mutations » (DVF, par section) à MAX_MUTATIONS ; lien de page suivante retiré (la page servie est la dernière).
// Corps illisible : inchangé.
const TERRITOIRES = ["lille"];
const MAX_MUTATIONS = 30;
const MAX_PHOTOS = 10;           // recherche Panoramax (objets STAC volumineux)
// Enregistrements d'un CSV (champs entre guillemets pouvant contenir des retours à la ligne) : [{ brut, premier }].
function enregistrementsCsv(texte) {
  const out = [];
  let debut = 0, guill = false;
  for (let i = 0; i <= texte.length; i++) {
    const c = texte[i];
    if (c === '"') guill = !guill;
    else if ((c === "\n" || i === texte.length) && !guill) {
      const brut = texte.slice(debut, i).replace(/\r$/, "");
      if (brut !== "") out.push(brut);
      debut = i + 1;
    }
  }
  return out.map(brut => ({ brut, premier: brut.split(",")[0].replace(/^"|"$/g, "") }));
}
function reduire(url, type, texte) {
  if (/csv/i.test(type || "") || /\.csv(\?|$)/.test(url)) {
    if (!/^territoire,/.test(texte)) return texte;
    const [tete, ...lignes] = enregistrementsCsv(texte);
    return [tete, ...lignes.filter(l => TERRITOIRES.includes(l.premier))].map(l => l.brut).join("\n") + "\n";
  }
  if (!/json/i.test(type || "") && !/^\s*\{/.test(texte)) return texte;
  let j;
  try { j = JSON.parse(texte); } catch { return texte; }
  if (!j || typeof j !== "object" || Array.isArray(j)) return texte;
  let change = false;
  if (Array.isArray(j.features) && j.features.some(f => f && f.properties && typeof f.properties.territoire === "string")) {
    j.features = j.features.filter(f => TERRITOIRES.includes(f.properties && f.properties.territoire)); change = true;
  }
  const maxObjets = /panoramax/.test(url) ? MAX_PHOTOS : MAX_RESULTATS;
  for (const [k, max] of [["results", MAX_RESULTATS], ["features", maxObjets], ["mutations", MAX_MUTATIONS]]) {
    if (Array.isArray(j[k]) && j[k].length > max) { j[k] = j[k].slice(0, max); change = true; }
  }
  if (typeof j.next === "string" && Array.isArray(j.results)) { delete j.next; change = true; }
  return change ? JSON.stringify(j) : texte;
}

// Requête à ne jamais enregistrer : image hors CDN (tuiles, photos), servie par une image de 1 pixel.
const estImageSimulee = (url, typeRessource) => typeRessource === "image" && !/^https:\/\/cdnjs\.cloudflare\.com\//.test(url);

function lireMagasin(dir) {
  const f = path.join(dir, "reseau.json");
  if (!fs.existsSync(f)) return { enregistre: null, entrees: [] };
  return JSON.parse(fs.readFileSync(f, "utf8"));
}
function corpsEntree(dir, e) {
  if (e.f) return fs.readFileSync(path.join(dir, "corps", e.f));
  if (e.b == null) return Buffer.alloc(0);
  return Buffer.from(e.b, e.enc === "base64" ? "base64" : "utf8");
}
// En-têtes rejoués : seulement l'en-tête CORS enregistré (le navigateur applique CORS aux réponses simulées comme aux réelles).
// ORIGINE : valeur enregistrée quand le service renvoyait l'origine de la page (port local variable d'une exécution à l'autre).
const ORIGINE = "<origine>";
const entetesEntree = (e, origine) => (e.acao ? { "access-control-allow-origin": e.acao === ORIGINE ? origine : e.acao } : {});
// Ajout (ou remplacement, même clé exacte) d'une réponse dans le magasin en mémoire ; corps volumineux écrits dans corps/.
// acao : en-tête Access-Control-Allow-Origin de la réponse réelle (absent : non enregistré, la réponse rejouée n'en aura pas).
// avecOrigine : la requête portait un en-tête Origin (fetch / XHR, script crossorigin). Une même URL peut aussi être demandée sans
// Origin (image, script sans crossorigin, téléchargement Node des extraits d'encadrement), réponse souvent sans en-tête CORS : la
// réponse à une requête AVEC Origin (celle que CORS juge) n'est jamais remplacée par une réponse sans Origin, quel que soit l'ordre
// des requêtes à l'enregistrement. Rend l'entrée retenue.
const avecOrigineVues = new WeakSet(); // entrées du magasin en mémoire enregistrées pour une requête avec Origin
function ajouterEntree(dir, magasin, { m, u, s, t, acao, corps, avecOrigine = false }) {
  const t0 = cleTexte(cleRequete(m, u));
  const i = magasin.entrees.findIndex(x => cleTexte(cleRequete(x.m, x.u)) === t0);
  if (i >= 0 && !avecOrigine && avecOrigineVues.has(magasin.entrees[i])) return magasin.entrees[i];
  const texte = /^text\/|json|csv|javascript|css|xml/i.test(t || "");
  let buf = corps;
  // Scripts et feuilles de style du CDN jamais modifiés : octets exacts (intégrité SRI vérifiée par le navigateur).
  if (texte && !/^https:\/\/cdnjs\.cloudflare\.com\//.test(u)) buf = Buffer.from(reduire(u, t, buf.toString("utf8")), "utf8");
  const e = { m, u, s, t };
  if (acao) e.acao = acao;
  if (buf.length > SEUIL_FICHIER) {
    const ext = /javascript/.test(t) ? ".js" : /css/.test(t) ? ".css" : /json/.test(t) ? ".json" : /csv/.test(t) ? ".csv" : /png/.test(t) ? ".png"
      : /^text\//.test(t) ? ".txt" : ".bin";
    e.f = crypto.createHash("sha1").update(buf).digest("hex").slice(0, 16) + ext;
    fs.mkdirSync(path.join(dir, "corps"), { recursive: true });
    fs.writeFileSync(path.join(dir, "corps", e.f), buf);
  } else if (texte) e.b = buf.toString("utf8");
  else { e.b = buf.toString("base64"); e.enc = "base64"; }
  if (avecOrigine) avecOrigineVues.add(e);
  if (i >= 0) magasin.entrees[i] = e; else magasin.entrees.push(e);
  return e;
}
// Écriture du magasin (entrées triées) et suppression des corps devenus orphelins.
function ecrireMagasin(dir, magasin) {
  magasin.entrees.sort((a, b) => (a.u < b.u ? -1 : a.u > b.u ? 1 : 0));
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, "reseau.json"), JSON.stringify(magasin, null, 1) + "\n");
  const utiles = new Set(magasin.entrees.map(e => e.f).filter(Boolean));
  const dc = path.join(dir, "corps");
  if (fs.existsSync(dc)) for (const f of fs.readdirSync(dc)) if (!utiles.has(f)) fs.unlinkSync(path.join(dc, f));
}

// ---------- Requêtes CORS « simples » (sans preflight) ----------
// Une requête vers un autre domaine déclenche une requête préalable OPTIONS (preflight) si sa méthode n'est pas GET / HEAD / POST ou
// si la page ajoute un en-tête hors de la liste « CORS-safelisted » (Fetch, § 2.2.2) : la plupart des API publiques appelées
// (ADEME, Géoplateforme, tabular-api, Loyer Conforme…) ne répondent pas au preflight, et Playwright, quand les requêtes sont
// interceptées, l'accepte lui-même en silence. scripts/qa/ui.js classe donc chaque requête externe avec raisonsPreflight.
//
// En-têtes posés par le navigateur, jamais par la page (noms interdits de Fetch, préfixes sec- et proxy-, user-agent) : ignorés.
const ENTETES_NAVIGATEUR = new Set(["accept-charset", "accept-encoding", "access-control-request-headers", "access-control-request-method",
  "connection", "content-length", "cookie", "cookie2", "date", "dnt", "expect", "host", "keep-alive", "origin", "referer", "set-cookie",
  "te", "trailer", "transfer-encoding", "upgrade", "via", "user-agent"]);
const entetePoseParNavigateur = nom => ENTETES_NAVIGATEUR.has(nom) || /^(sec|proxy)-/.test(nom);
const OCTET_NON_SUR = /[\x00-\x08\x0a-\x1f"():<>?@[\\\]{}\x7f]/;
const TYPES_SIMPLES = ["application/x-www-form-urlencoded", "multipart/form-data", "text/plain"];
// Valeur d'un en-tête de la liste « CORS-safelisted » acceptée sans preflight (null : nom hors liste).
function enteteSimple(nom, valeur) {
  const v = String(valeur == null ? "" : valeur);
  if (v.length > 128) return false;
  switch (nom) {
    case "accept": return !OCTET_NON_SUR.test(v);
    case "accept-language": case "content-language": return /^[0-9A-Za-z *,\-.;=]*$/.test(v);
    case "content-type": return !OCTET_NON_SUR.test(v) && TYPES_SIMPLES.includes(v.split(";")[0].trim().toLowerCase());
    case "range": return /^bytes=\d+-\d*$/.test(v.trim());
    default: return null;
  }
}
// Raisons pour lesquelles une requête (méthode, en-têtes { nom: valeur }) déclencherait un preflight ; [] : requête simple.
function raisonsPreflight(methode, entetes = {}) {
  const out = [];
  const m = String(methode || "GET").toUpperCase();
  if (!["GET", "HEAD", "POST"].includes(m)) out.push(`méthode ${m}`);
  let cumul = 0; // Fetch : valeurs des en-têtes « safelisted » limitées à 1024 octets au total
  for (const [n, v] of Object.entries(entetes || {})) {
    const nom = n.toLowerCase();
    if (entetePoseParNavigateur(nom)) continue;
    const s = enteteSimple(nom, v);
    if (s === null) out.push(`en-tête ${nom}`);
    else if (!s) out.push(`en-tête ${nom}: ${String(v).slice(0, 60)}`);
    else cumul += String(v == null ? "" : v).length;
  }
  if (cumul > 1024) out.push(`en-têtes « safelisted » de ${cumul} octets (> 1024)`);
  return out;
}
// Preflights attendus (aucun aujourd'hui) : { hote: RegExp, raison: RegExp, pourquoi }. Une requête non simple vers un domaine tiers
// absent de cette liste fait échouer la suite ; une entrée de la liste jamais observée aussi (liste tenue à jour).
const PREFLIGHTS_PREVUS = [];
const preflightPrevu = (url, raison, prevus = PREFLIGHTS_PREVUS) => {
  const hote = new URL(url).host;
  return prevus.find(p => p.hote.test(hote) && p.raison.test(raison)) || null;
};

module.exports = { cleRequete, cleTexte, chercher, reduire, enregistrementsCsv, estImageSimulee, lireMagasin, corpsEntree, entetesEntree, ORIGINE, ajouterEntree, ecrireMagasin, PNG_1PX,
  raisonsPreflight, enteteSimple, entetePoseParNavigateur, PREFLIGHTS_PREVUS, preflightPrevu, MAX_RESULTATS, MAX_MUTATIONS, TERRITOIRES };
