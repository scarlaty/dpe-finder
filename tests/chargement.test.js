// Recommandation A8 (performance) : scripts en defer (ordre conservé), empreintes de version de la publication
// (scripts/site/empreintes.js) vérifiées sur une sortie simulée (SRI, CSP, ordre, page de l'extension), étapes du workflow.
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const EMP = require("../scripts/site/empreintes.js");
const pub = require("../scripts/extension/publier.js");

const RACINE = path.join(__dirname, "..");
const lire = f => fs.readFileSync(path.join(RACINE, f), "utf8");
const balisesScript = h => [...h.matchAll(/<script\b[^>]*>/g)].map(m => m[0]);
const srcs = h => [...h.matchAll(/<script\b[^>]*\ssrc="([^"]+)"/g)].map(m => m[1]);
const cdn = h => [...h.matchAll(/<(?:script|link)\s[^>]*(?:src|href)="https:\/\/cdnjs[^"]+"[^>]*>/g)].map(m => m[0]);
const csp = h => (h.match(/<meta http-equiv="Content-Security-Policy" content="([^"]+)">/) || [])[1];
const PAGES = ["index.html", "mentions.html", "glossaire.html", "confidentialite.html", "extension.html"];

test("index.html : tous les scripts externes en defer (ordre du document conservé), Leaflet et proj4 avant core.js", () => {
  const html = lire("index.html");
  const tags = balisesScript(html).filter(t => /\ssrc="/.test(t));
  assert.ok(tags.length > 30);
  for (const t of tags) {
    assert.match(t, /\sdefer(?=[\s>])/, `script sans defer (s'exécuterait avant les autres) : ${t}`);
    assert.doesNotMatch(t, /\sasync\b/, `async ne garantit pas l'ordre : ${t}`);
  }
  const s = srcs(html);
  const i = f => s.findIndex(x => x.includes(f));
  assert.ok(i("leaflet.min.js") > -1 && i("proj4.min.js") > -1);
  assert.ok(i("leaflet.min.js") < i("js/core.js") && i("proj4.min.js") < i("js/core.js"), "core.js appelle proj4.defs au chargement");
  // Aucun script inline (CSP) : rien ne s'exécuterait hors de l'ordre des scripts différés
  assert.deepEqual(balisesScript(html).filter(t => !/\ssrc="/.test(t)), []);
});

test("empreintes : ?v=<sha256 court> sur les js/ et css/ locaux seulement, idempotent, fichier absent signalé", () => {
  const fichiers = { "js/a.js": Buffer.from("var a=1;"), "css/b.css": Buffer.from("b{}") };
  const lireF = r => fichiers[r] || null;
  const h = `<link rel="stylesheet" href="css/b.css">\n<script src="https://cdnjs.cloudflare.com/x.js" integrity="sha384-x" crossorigin="anonymous" defer></script>\n`
    + `<script src="js/a.js" defer></script><a href="js/a.js#x">lien</a><img src="favicon.svg">`;
  const r = EMP.versionner(h, lireF);
  assert.deepEqual(r.refs, ["css/b.css", "js/a.js"]);
  assert.equal(r.absents.length, 0);
  assert.ok(r.html.includes(`href="css/b.css?v=${EMP.empreinte(fichiers["css/b.css"])}"`));
  assert.ok(r.html.includes(`<script src="js/a.js?v=${EMP.empreinte(fichiers["js/a.js"])}" defer></script>`));
  assert.match(EMP.empreinte(Buffer.from("x")), /^[0-9a-f]{10}$/);
  assert.ok(r.html.includes('src="https://cdnjs.cloudflare.com/x.js" integrity="sha384-x"'));
  assert.ok(r.html.includes('href="js/a.js#x"') && r.html.includes('src="favicon.svg"'));
  assert.equal(EMP.versionner(r.html, lireF).html, r.html); // deuxième passage : rien à faire
  assert.deepEqual(EMP.versionner('<script src="js/absent.js"></script>', lireF).absents, ["js/absent.js"]);
  assert.notEqual(EMP.empreinte(Buffer.from("var a=1;")), EMP.empreinte(Buffer.from("var a=2;")));
});

test("empreintes sur une publication simulée : CSP, SRI, ordre des scripts et page de l'extension inchangés", () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "dpe-emp-"));
  try {
    for (const d of ["js", "css"]) fs.cpSync(path.join(RACINE, d), path.join(tmp, d), { recursive: true });
    for (const p of PAGES) fs.copyFileSync(path.join(RACINE, p), path.join(tmp, p));
    const res = EMP.versionnerSite(tmp);
    const idx = res.find(r => r.page === "index.html");
    assert.ok(idx.refs.length > 40, "scripts et feuilles de style d'index.html versionnés");
    for (const p of PAGES) {
      const avant = lire(p), apres = fs.readFileSync(path.join(tmp, p), "utf8");
      assert.equal(csp(apres), csp(avant), `${p} : CSP modifiée`);
      assert.deepEqual(cdn(apres), cdn(avant), `${p} : balises cdnjs (SRI) modifiées`);
      assert.deepEqual(srcs(apres).map(s => s.replace(/\?v=[0-9a-f]{10}$/, "")), srcs(avant), `${p} : ordre des scripts`);
      assert.deepEqual(balisesScript(apres).map(t => t.replace(/\?v=[0-9a-f]{10}"/, '"')), balisesScript(avant), `${p} : attributs des scripts`);
      assert.equal(apres.replace(/\?v=[0-9a-f]{10}"/g, '"'), avant, `${p} : seule la requête ?v= est ajoutée`);
      // Chaque référence locale restante est versionnée et vise le bon contenu
      for (const [, ref, v] of apres.matchAll(/\s(?:src|href)="((?:js|css)\/[^"?#]+)(?:\?v=([0-9a-f]{10}))?"/g))
        assert.equal(v, EMP.empreinte(fs.readFileSync(path.join(tmp, ref))), `${p} : ${ref}`);
    }
    // Page de téléchargement de l'extension : publier.js la lit toujours (version, liens) après les empreintes
    const ext = fs.readFileSync(path.join(tmp, "extension.html"), "utf8");
    assert.equal(pub.versionDeLaPage(ext), pub.versionDeLaPage(lire("extension.html")));
    assert.deepEqual(pub.liensTelechargement(ext), pub.liensTelechargement(lire("extension.html")));
    assert.doesNotThrow(() => pub.inscrireDate(ext, new Date("2026-12-01T00:00:00Z")));
    // Deuxième passage idempotent ; référence cassée : erreur
    const fige = fs.readFileSync(path.join(tmp, "index.html"), "utf8");
    EMP.versionnerSite(tmp);
    assert.equal(fs.readFileSync(path.join(tmp, "index.html"), "utf8"), fige);
    fs.rmSync(path.join(tmp, "js", "core.js"));
    fs.writeFileSync(path.join(tmp, "index.html"), lire("index.html"));
    assert.throws(() => EMP.versionnerSite(tmp), /index\.html : fichiers référencés absents du site \(js\/core\.js\)/);
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
});

test("workflow de publication : extraits d'encadrement puis empreintes, juste avant l'envoi ; mensuel", () => {
  const wf = lire(".github/workflows/publier-site.yml");
  const pos = s => { const i = wf.indexOf(s); assert.ok(i > 0, `étape absente : ${s}`); return i; };
  const ordre = ["rsync -a", "node scripts/extension/publier.js _site", "archive.sh telecharger", "node scripts/encadrement/extraits.js _site/data/encadrement",
    "node scripts/site/empreintes.js _site", "actions/upload-pages-artifact"].map(pos);
  assert.deepEqual([...ordre].sort((a, b) => a - b), ordre, "ordre des étapes");
  assert.match(wf, /schedule:\s*\n\s*- cron: "[0-9]+ [0-9]+ [0-9]+ \* \*"/, "rafraîchissement mensuel");
  // Source injoignable (code 3) : publication sans extraits ; garde-fou (code 4) : échec de l'exécution mensuelle, sinon publication
  // sans extraits avec ::error:: ; autre code (bogue) : échec
  assert.match(wf, /3\)[^\n]*::warning::[^\n]*rm -rf _site\/data\/encadrement/);
  assert.match(wf, /4\) if \[ "\$EVENEMENT" = "schedule" \]; then [^\n]*exit 1; fi\r?\n\s*echo "::error::[^\n]*rm -rf _site\/data\/encadrement/);
  assert.match(wf, /EVENEMENT: \$\{\{ github\.event_name \}\}/);
  assert.match(wf, /\*\) exit 1/);
  assert.ok(!/continue-on-error/.test(wf));
  assert.doesNotMatch(wf, /\t/);
});
