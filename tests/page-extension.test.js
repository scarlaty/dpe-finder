// Page de téléchargement de l'extension (extension.html) et publication des paquets (scripts/extension/publier.js, workflow).
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const RACINE = path.join(__dirname, "..");
const PAGE = path.join(RACINE, "extension.html");
const html = fs.readFileSync(PAGE, "utf8");
const manifest = JSON.parse(fs.readFileSync(path.join(RACINE, "extension", "manifest.json"), "utf8"));
const pub = require("../scripts/extension/publier.js");

const hrefs = h => [...h.matchAll(/<a\s[^>]*href="([^"]*)"/g)].map(m => m[1]);
const ids = h => new Set([...h.matchAll(/\sid="([^"]*)"/g)].map(m => m[1]));

test("extension.html : version du manifeste, liens de téléchargement versionnés et permanents", () => {
  assert.equal(pub.versionDeLaPage(html), manifest.version);
  const noms = pub.nomsPaquets(manifest.version);
  const liens = pub.liensTelechargement(html);
  assert.deepEqual(liens, hrefs(html).filter(h => h.startsWith("telechargements/")));
  const attendus = new Set(Object.values(noms).flatMap(n => [n.versionne, n.stable]));
  assert.ok(liens.length >= 4);
  for (const l of liens) assert.ok(attendus.has(l), `lien de téléchargement inconnu : ${l}`);
  for (const n of attendus) assert.ok(liens.includes(n), `lien manquant : ${n}`);
  // Edge réutilise le paquet Chrome ; toute version écrite dans la page est celle du manifeste
  assert.match(html, /Télécharger pour Edge/);
  const boutons = [...html.matchAll(/Télécharger pour \w+ \(v([^,]+), zip\)/g)].map(m => m[1]);
  assert.equal(boutons.length, 3);
  for (const v of boutons) assert.equal(v, manifest.version, `version périmée sur un bouton : ${v}`);
  for (const m of html.matchAll(/extension-(?:chrome|firefox)-([^"]+)\.zip/g)) assert.equal(m[1], manifest.version, `lien périmé : ${m[0]}`);
  assert.match(html, /<time data-date-paquets>[^<]*<\/time>/);
});

test("extension.html : liens internes valides (fichiers, ancres), contenu attendu", () => {
  const lesIds = ids(html);
  for (const h of hrefs(html)) {
    if (/^(https?:|mailto:)/.test(h) || h.startsWith("telechargements/")) continue;
    if (h.startsWith("#")) { assert.ok(lesIds.has(h.slice(1)), `ancre absente : ${h}`); continue; }
    const f = h === "./" ? "index.html" : h.split("#")[0];
    assert.ok(fs.existsSync(path.join(RACINE, f)), `lien interne cassé : ${h}`);
  }
  assert.match(html, /<html lang="fr">/);
  assert.match(html, /name="viewport"/);
  assert.match(html, /prefers-color-scheme: dark/);
  assert.match(html, /href="confidentialite\.html"/);
  for (const s of ["chrome://extensions", "edge://extensions", "about:debugging", "Mode développeur", "Ce Firefox", "temporaire"]) assert.ok(html.includes(s), s);
  assert.ok(!/xpinstall/i.test(html), "ne pas recommander de désactiver la vérification des signatures");
  // Repli en file:// : liens vers le site publié
  assert.match(html, /location\.protocol === "file:"/);
  assert.match(html, /Exporter/); // Firefox temporaire, mise à jour : exporter l'historique avant
  assert.ok(fs.readFileSync(path.join(RACINE, "extension", "popup", "popup.html"), "utf8").includes("Exporter"));
  // Liens vers la page depuis le site et la politique de confidentialité
  for (const f of ["index.html", "confidentialite.html"]) assert.match(fs.readFileSync(path.join(RACINE, f), "utf8"), /href="extension\.html"/, f);
});

test("workflow de publication : setup-node, pack puis publier.js avant l'envoi du site", () => {
  const wf = fs.readFileSync(path.join(RACINE, ".github", "workflows", "publier-site.yml"), "utf8");
  assert.match(wf, /uses: actions\/setup-node@v\d+/);
  const iPack = wf.indexOf("node scripts/extension/pack.js"), iPub = wf.indexOf("node scripts/extension/publier.js _site");
  const iRsync = wf.indexOf("rsync -a"), iUpload = wf.indexOf("actions/upload-pages-artifact");
  assert.ok(iRsync > 0 && iPack > iRsync && iPub > iPack && iUpload > iPub);
  assert.ok(!/continue-on-error/.test(wf), "un échec du pack doit arrêter la publication");
  assert.doesNotMatch(wf, /\t/);
});

test("publier.js : copie des paquets sous les deux noms, date inscrite, erreurs bloquantes", () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "dpe-pub-"));
  try {
    const site = path.join(tmp, "site"), dist = path.join(tmp, "dist");
    fs.mkdirSync(site); fs.mkdirSync(dist);
    fs.writeFileSync(path.join(site, "extension.html"), html);
    const { zip } = require("../scripts/extension/pack.js");
    const z = { chrome: zip([{ nom: "a.txt", donnees: Buffer.from("c") }]), firefox: zip([{ nom: "a.txt", donnees: Buffer.from("f") }]) };
    // Paquet manquant : erreur
    assert.throws(() => pub.publier(site, { dist }), /pack\.js/);
    for (const [nav, buf] of Object.entries(z)) fs.writeFileSync(path.join(dist, `extension-${nav}.zip`), buf);
    const r = pub.publier(site, { dist, date: new Date("2026-12-01T10:00:00Z") });
    assert.equal(r.version, manifest.version);
    for (const nav of pub.NAVIGATEURS) for (const n of [r.noms[nav].versionne, r.noms[nav].stable]) assert.deepEqual(fs.readFileSync(path.join(site, n)), z[nav]);
    const out = fs.readFileSync(path.join(site, "extension.html"), "utf8");
    assert.match(out, /<time data-date-paquets datetime="2026-12-01">1er décembre 2026<\/time>/);
    // Page en retard sur le manifeste : erreur
    fs.writeFileSync(path.join(site, "extension.html"), html.replace(/(data-version-extension>)[^<]*/, "$10.0.1"));
    assert.throws(() => pub.publier(site, { dist }), /version 0\.0\.1/);
    // Version affichée à jour mais liens restés sur l'ancienne version : erreur
    const v = manifest.version, faux = "9.9.9";
    fs.writeFileSync(path.join(site, "extension.html"), html.split(`-${v}.zip`).join(`-${faux}.zip`));
    assert.throws(() => pub.publier(site, { dist }), /liens de téléchargement/);
    // Fichier qui n'est pas un zip : erreur
    fs.writeFileSync(path.join(site, "extension.html"), html);
    fs.writeFileSync(path.join(dist, "extension-firefox.zip"), "pas un zip");
    assert.throws(() => pub.publier(site, { dist }), /archive ZIP/);
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
  assert.equal(pub.dateFr(new Date("2027-03-15T00:00:00Z")), "15 mars 2027");
});
