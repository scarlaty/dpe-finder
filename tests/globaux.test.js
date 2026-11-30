// Contrôle des noms globaux : les scripts classiques d'index.html partagent la même portée globale ; une déclaration let / const /
// class / function répétée entre deux fichiers casserait la page (SyntaxError au chargement du second). Les scripts sont concaténés
// dans l'ordre d'index.html et compilés (sans exécution) dans un vm.Script : toute redéclaration lexicale est une erreur de compilation.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const racine = path.join(__dirname, "..");
const html = fs.readFileSync(path.join(racine, "index.html"), "utf8");
const scripts = [...html.matchAll(/<script\s+src="(js\/[^"]+\.js)"/g)].map(m => m[1]);

test("index.html charge les scripts locaux, dont encadrement.js avant investir.js", () => {
  assert.ok(scripts.length > 20);
  for (const s of scripts) assert.ok(fs.existsSync(path.join(racine, s)), s);
  assert.ok(scripts.indexOf("js/encadrement.js") > -1);
  assert.ok(scripts.indexOf("js/encadrement.js") < scripts.indexOf("js/investir.js"));
  assert.ok(scripts.indexOf("js/cache.js") < scripts.indexOf("js/encadrement.js"));
});

test("aucun nom global déclaré deux fois entre les scripts (concaténation compilée dans un vm.Script)", () => {
  const code = scripts.map(s => `// ---- ${s}\n` + fs.readFileSync(path.join(racine, s), "utf8")).join("\n;\n");
  assert.doesNotThrow(() => new vm.Script(code, { filename: "index-concat.js" }));
});

test("noms globaux de premier niveau uniques (y compris les déclarations function, que le moteur tolère)", () => {
  const vus = new Map(), doublons = [];
  for (const s of scripts) {
    const src = fs.readFileSync(path.join(racine, s), "utf8");
    for (const m of src.matchAll(/^(?:async\s+)?(?:function\*?|const|let|var|class)\s+([A-Za-z_$][\w$]*)/gm)) {
      const n = m[1];
      if (vus.has(n) && vus.get(n) !== s) doublons.push(`${n} (${vus.get(n)} et ${s})`);
      else vus.set(n, s);
    }
  }
  assert.deepEqual(doublons, []);
});
