// Contrôle statique : les requêtes du site vers des domaines tiers (ADEME, Géoplateforme, tabular-api, Loyer Conforme…) restent
// des requêtes CORS « simples » (aucun en-tête ni aucune méthode qui déclencherait un preflight OPTIONS, auquel la plupart de ces
// API ne répondent pas). Complète le relevé dynamique de scripts/qa/ui.js (en-têtes réels et preflights CDP, Chromium).
//
// Analyse lexicale simple (chaînes, gabarits et commentaires sautés) du code du site (js/*.js, scripts en ligne des pages HTML) :
// appels fetch(…) (méthode), objets « headers: { … } » où qu'ils soient (options passées indirectement, par exemple
// cacheFetchText(url, ttl, { init })), setRequestHeader et new Headers. Seuls les appels fetch vers une URL relative (même origine :
// data/communes…) sont exemptés. Noms et valeurs d'en-têtes jugés par R.enteteSimple (liste « CORS-safelisted » de Fetch).
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const R = require("../scripts/qa/reseau.js");

const racine = path.join(__dirname, "..");

// Une « / » ouvre une expression régulière (et non une division) si elle suit un début d'expression : rien, une ponctuation
// d'opérateur, ou un mot-clé comme return.
function debutRegex(src, i) {
  let k = i - 1;
  while (k >= 0 && /\s/.test(src[k])) k--;
  if (k < 0 || "(,=:[!&|?{};+-*%<>~^".includes(src[k])) return true;
  const mot = /([\w$]+)$/.exec(src.slice(Math.max(0, k - 12), k + 1));
  return !!mot && ["return", "typeof", "case", "do", "else", "in", "of", "void", "delete", "throw", "yield", "await"].includes(mot[1]);
}
function sauter(src, i) { // i sur un début de chaîne / gabarit / commentaire → index juste après ; sinon i
  const c = src[i], d = src[i + 1];
  if (c === "/" && d === "/") { const j = src.indexOf("\n", i); return j < 0 ? src.length : j; }
  if (c === "/" && d === "*") { const j = src.indexOf("*/", i + 2); return j < 0 ? src.length : j + 2; }
  if (c === "/" && debutRegex(src, i)) { // expression régulière littérale (une classe [...] peut contenir / " ' `)
    let j = i + 1, classe = false;
    while (j < src.length && src[j] !== "\n" && (classe || src[j] !== "/")) {
      if (src[j] === "\\") j++;
      else if (src[j] === "[") classe = true;
      else if (src[j] === "]") classe = false;
      j++;
    }
    j++;
    while (/[a-z]/i.test(src[j] || "")) j++; // drapeaux
    return j;
  }
  if (c === '"' || c === "'") { let j = i + 1; while (j < src.length && src[j] !== c && src[j] !== "\n") j += src[j] === "\\" ? 2 : 1; return j + 1; }
  if (c === "`") {
    let j = i + 1;
    while (j < src.length && src[j] !== "`") {
      if (src[j] === "\\") j += 2;
      else if (src[j] === "$" && src[j + 1] === "{") j = fermante(src, j + 1) + 1;
      else j++;
    }
    return j + 1;
  }
  return i;
}
function fermante(src, i) { // i sur ( { [ → index de la fermante correspondante
  let prof = 0;
  for (let j = i; j < src.length;) {
    const k = sauter(src, j);
    if (k !== j) { j = k; continue; }
    const c = src[j];
    if ("({[".includes(c)) prof++;
    else if (")}]".includes(c) && --prof === 0) return j;
    j++;
  }
  return src.length;
}
function argumentsDe(src, ouvrante) { // arguments de premier niveau d'un appel ou d'un objet (textes)
  const fin = fermante(src, ouvrante), out = [];
  let debut = ouvrante + 1;
  for (let j = ouvrante + 1; j < fin;) {
    const k = sauter(src, j);
    if (k !== j) { j = k; continue; }
    if ("({[".includes(src[j])) { j = fermante(src, j) + 1; continue; }
    if (src[j] === ",") { out.push(src.slice(debut, j).trim()); debut = j + 1; }
    j++;
  }
  out.push(src.slice(debut, fin).trim());
  return { args: out.filter(Boolean), fin };
}
// Propriétés de premier niveau d'un objet littéral « { a: 1, "b-c": x, c } » : [[nom, valeur | null]] ; null si ce n'est pas un objet.
function proprietes(objet) {
  if (!/^\{[^]*\}$/.test(objet)) return null;
  return argumentsDe(objet, 0).args.map(a => {
    const m = /^(?:"([^"]*)"|'([^']*)'|([\w$]+))\s*:\s*([^]*)$/.exec(a);
    return m ? [m[1] ?? m[2] ?? m[3], m[4]] : [a, null];
  });
}
const litteral = v => { const m = /^(?:"([^"\\]*)"|'([^'\\]*)')$/.exec(v || ""); return m ? m[1] ?? m[2] : null; };
// Problèmes d'un objet « headers » : noms hors liste ou valeurs non simples. Valeur non littérale : acceptée pour accept,
// accept-language, content-language et range (valeurs non vérifiables ici), refusée pour content-type (la valeur décide).
function problemesEntetes(objet) {
  const props = proprietes(objet);
  if (!props) return [`headers non littéral (${objet.slice(0, 40)})`];
  return props.flatMap(([nom, val]) => {
    const n = String(nom).toLowerCase(), v = litteral(val);
    const s = R.enteteSimple(n, v ?? (n === "content-type" ? "?" : ""));
    return s === null ? [`en-tête ${nom}`] : s ? [] : [`en-tête ${nom}: ${val}`];
  });
}
const urlRelative = a => /^["'`](?!https?:|\/\/|\$\{)/.test(a);
const ligne = (src, i) => src.slice(0, i).split("\n").length;
// Source où commentaires et contenus de chaînes / gabarits sont remplacés par des espaces (mêmes positions, retours à la ligne
// gardés) : les motifs ne sont cherchés que dans le code ; les valeurs sont lues dans la source d'origine.
function masquer(src) {
  let out = "";
  for (let i = 0; i < src.length;) {
    const k = sauter(src, i);
    if (k === i) { out += src[i++]; continue; }
    const bloc = src.slice(i, Math.min(k, src.length)), q = /^["'`]/.test(bloc) ? bloc[0] : "";
    out += q ? q + bloc.slice(1, -1).replace(/[^\n]/g, " ") + (bloc.length > 1 ? bloc.slice(-1) : "") : bloc.replace(/[^\n]/g, " ");
    i = k;
  }
  return out;
}
function analyserCors(src) {
  const out = [], exemptes = [], code = masquer(src);
  for (const m of code.matchAll(/(?<![\w$.])fetch\s*\(/g)) {
    const ouvrante = m.index + m[0].length - 1;
    const { args, fin } = argumentsDe(src, ouvrante);
    if (urlRelative(args[0] || "")) exemptes.push([ouvrante, fin]);
  }
  const exempte = i => exemptes.some(([a, b]) => i > a && i < b);
  // Propriété « nom: valeur » du code (clé nue, ou entre guillemets : la chaîne masquée commence alors à la même position).
  const cles = nom => [...code.matchAll(new RegExp(`(?<![\\w$])(?:${nom}|"\\s{${nom.length}}"|'\\s{${nom.length}}')\\s*:\\s*`, "g"))]
    .filter(m => !exempte(m.index) && (m[0][0] !== '"' && m[0][0] !== "'" || src.slice(m.index + 1, m.index + 1 + nom.length) === nom));
  for (const m of cles("headers")) {
    const debut = m.index + m[0].length;
    const valeur = src[debut] === "{" ? src.slice(debut, fermante(src, debut) + 1) : src.slice(debut, debut + 40);
    for (const p of problemesEntetes(valeur)) out.push(`ligne ${ligne(src, m.index)} : ${p}`);
  }
  for (const m of cles("method")) {
    const debut = m.index + m[0].length, val = (/^(?:"[^"\n]*"|'[^'\n]*'|[^,}\n]*)/.exec(src.slice(debut)) || [""])[0].trim();
    const v = litteral(val);
    if (!v || !["GET", "HEAD", "POST"].includes(v.toUpperCase())) out.push(`ligne ${ligne(src, m.index)} : méthode ${val}`);
  }
  for (const m of code.matchAll(/setRequestHeader\s*\(|new\s+Headers\s*\(|\.\s*(?:headers|method)\s*=(?!=)/g))
    if (!exempte(m.index)) out.push(`ligne ${ligne(src, m.index)} : ${m[0]}`);
  // Affectation par clé entre crochets : init["headers"] = …, init['method'] = … (contenu de la chaîne lu dans la source).
  for (const m of code.matchAll(/\[\s*(["'])\s*\1\s*\]\s*=(?!=)|\[\s*(["'])\s+\2\s*\]\s*=(?!=)/g)) {
    const cle = /\[\s*["']([^"']*)["']/.exec(src.slice(m.index))[1];
    if (["headers", "method"].includes(cle) && !exempte(m.index)) out.push(`ligne ${ligne(src, m.index)} : [${cle}] =`);
  }
  return out;
}

test("contrôle statique CORS : l'analyse relève bien les en-têtes et méthodes non simples (cas construits)", () => {
  assert.deepEqual(analyserCors("await fetch(url, { signal: ctl.signal }); fetch(`${API}?${p}`); o.fetch(q, { cache: 1 }) // headers: { X: 1 }"), []);
  assert.deepEqual(analyserCors('fetch("data/communes/meta.json", { cache: "no-cache", headers: { "X-Local": "1" }, method: "PUT" })'), [], "même origine");
  assert.deepEqual(analyserCors('fetch(u, { headers: { Accept: "application/json", "Content-Type": "text/plain; charset=utf-8" } })'), []);
  assert.deepEqual(analyserCors('fetch(u, { method: "post" })'), []);
  assert.equal(analyserCors('fetch(u, { headers: { "X-Api-Key": k } })').length, 1);
  assert.equal(analyserCors('fetch(`https://a.fr/${x}`, { method: "POST", headers: { "content-type": "application/json" } })').length, 1);
  assert.equal(analyserCors('fetch(u, {\n method: "DELETE" })').length, 1);
  assert.equal(analyserCors("const init = { method: m }; fetch(u, init)").length, 1, "méthode non littérale");
  assert.equal(analyserCors('fetch(u, { "headers": { "X-A": "1" } })').length, 1, "clé entre guillemets");
  assert.deepEqual(analyserCors('const s = "headers: { X: 1 }, method: \'PUT\'"; /* new Headers() */'), [], "chaînes et commentaires ignorés");
  // Expressions régulières littérales contenant " ' ` ou \/ : ne masquent pas la suite de la ligne.
  assert.equal(analyserCors('const e = s.replace(/[&<>"]/g, x); fetch(u, { headers: { "X-A": "1" } })').length, 1);
  assert.equal(analyserCors('if (/^https:\\/\\//.test(u)) fetch(u, { headers: { "X-A": "1" } })').length, 1);
  assert.equal(analyserCors('const r = /`/;\nfetch(u, { headers: { "X-A": "1" } });\nconst t = `x`;').length, 1);
  assert.deepEqual(analyserCors("const q = a / b / c; const s = \"headers: { X: 1 }\";"), [], "divisions non prises pour des expressions");
  // Affectations : en-têtes ou méthode posés après coup.
  assert.equal(analyserCors("init.headers = { A: 1 };").length, 1);
  assert.equal(analyserCors('init.method = "PUT";').length, 1);
  assert.equal(analyserCors('init["headers"] = h; o[\'method\'] = m; o["autre"] = 1; if (a.method == b) {}').length, 2);
  assert.equal(analyserCors("cacheFetchText(u, 1, { init: { headers: { Authorization: t } } })").length, 1, "options passées indirectement");
  assert.equal(analyserCors('const o = { headers: hs }; x.setRequestHeader("X", 1)').length, 2);
  assert.equal(analyserCors('fetch("https://a.fr/x", { headers: new Headers({ A: 1 }) })').length, 2);
  assert.equal(analyserCors('fetch(u, { headers: { "Content-Type": t } })').length, 1, "content-type non littéral");
});

test("contrôle statique CORS : aucun fetch du site vers un domaine tiers avec un en-tête ou une méthode non simple (preflight)", () => {
  const sources = fs.readdirSync(path.join(racine, "js")).filter(f => f.endsWith(".js"))
    .map(f => [`js/${f}`, fs.readFileSync(path.join(racine, "js", f), "utf8")]);
  for (const f of fs.readdirSync(racine).filter(f => f.endsWith(".html"))) {
    const html = fs.readFileSync(path.join(racine, f), "utf8");
    for (const m of html.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([^]*?)<\/script>/gi)) sources.push([`${f} (script en ligne)`, m[1]]);
  }
  assert.ok(sources.length > 30, `sources lues : ${sources.length}`);
  const appels = sources.reduce((n, [, s]) => n + [...masquer(s).matchAll(/(?<![\w$.])fetch\s*\(/g)].length, 0);
  assert.ok(appels >= 20, `appels fetch trouvés : ${appels}`);
  const problemes = sources.flatMap(([f, s]) => analyserCors(s).map(p => `${f} ${p}`));
  assert.deepEqual(problemes, [], "requête non simple vers un domaine tiers : preflight CORS (si voulu : R.PREFLIGHTS_PREVUS, scripts/qa/reseau.js)");
});
