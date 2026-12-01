#!/usr/bin/env node
// Résumé de job du pipeline « Données DVF par commune » (A14), écrit en Markdown dans $GITHUB_STEP_SUMMARY par donnees-communes.yml.
//   node scripts/communes/resume.js groupe <id> <deps> <debut_s> <fin_s> <issue> <journal> <sortie.json>
//        → résumé d'un groupe de la matrice (durée, issue, départements en échec lus dans le journal de build.js) : JSON + Markdown
//   node scripts/communes/resume.js groupes <dossier>    → tableau des groupes (fichiers resume-groupe-*.json du dossier, récursif)
//   node scripts/communes/resume.js donnees <data/communes>  → communes, ventes, % des ventes rattachées à un IRIS, version, période
// Le Markdown est écrit sur la sortie standard ; le workflow le redirige vers $GITHUB_STEP_SUMMARY. Aucun accès réseau.
"use strict";
const fs = require("node:fs");
const path = require("node:path");

const nf = n => Number(n).toLocaleString("fr-FR").replace(/ | /g, " ");
const duree = s => { s = Math.max(0, Math.round(s)); const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60); return h ? `${h} h ${String(m).padStart(2, "0")} min` : `${m} min ${String(s % 60).padStart(2, "0")} s`; };
// Texte venant d'un journal ou d'une erreur : une ligne, sans caractère interprété par le Markdown d'un tableau.
const cellule = s => String(s ?? "").replace(/[\r\n]+/g, " ").replace(/[|<>`]/g, c => ({ "|": "\\|", "<": "&lt;", ">": "&gt;", "`": "'" })[c]).slice(0, 300);

// Départements en échec d'après le récapitulatif de build.js (« [1h02m03s] ÉCHEC 69 : message », horodatage `hms` de build.js).
function echecsDuJournal(texte) {
  const out = [];
  for (const l of String(texte || "").split(/\r?\n/)) {
    const m = l.match(/^\[[^\]]*\] ÉCHEC ([0-9AB]{2,3}) : (.*)$/);
    if (m) out.push({ dep: m[1], erreur: m[2] });
  }
  return out;
}

function resumeGroupe({ id, deps, debut, fin, issue, journal }) {
  const d = Number(fin) - Number(debut);
  return { id: String(id), deps: String(deps || "").split(",").filter(Boolean), dureeS: Number.isFinite(d) ? d : null, issue: String(issue || "inconnue"),
    echecs: echecsDuJournal(journal), recapitulatif: /== Récapitulatif ==/.test(String(journal || "")) };
}

const ICONE = { success: "✅", failure: "❌", cancelled: "⏹", skipped: "⏭" };
function markdownGroupes(groupes) {
  const g = [...groupes].sort((a, b) => Number(a.id) - Number(b.id));
  const l = ["### Groupes de départements", "", "| Groupe | Départements | Durée | Issue | Départements en échec |", "|---|---|---|---|---|"];
  for (const x of g) {
    const ech = x.echecs.length ? x.echecs.map(e => `${e.dep} (${cellule(e.erreur).slice(0, 120)})`).join(" ; ")
      : x.issue === "success" ? "aucun" : x.recapitulatif ? "aucun (échec hors départements, voir le journal)" : "inconnu (pas de récapitulatif : voir le journal)";
    l.push(`| ${cellule(x.id)} | ${x.deps.length} (${cellule(x.deps.join(", "))}) | ${x.dureeS == null ? "?" : duree(x.dureeS)} | ${ICONE[x.issue] || ""} ${cellule(x.issue)} | ${ech} |`);
  }
  const tous = g.flatMap(x => x.echecs.map(e => e.dep));
  l.push("", tous.length ? `**Départements en échec : ${tous.join(", ")}**` : "Aucun département en échec signalé.", "");
  return l.join("\n");
}

// Statistiques d'un dossier data/communes : meta.json + parcours des fichiers de communes.
function statsDonnees(dir) {
  const meta = JSON.parse(fs.readFileSync(path.join(dir, "meta.json"), "utf8"));
  const s = { v: meta.v, genere: meta.genere, periode: meta.periode || null, communesMeta: meta.communes, departements: (meta.departements || []).length,
    sansIris: !!meta.sansIris, fichiers: 0, ventes: 0, ventesA: 0, ventesM: 0, decoupees: 0, ventesDecoupees: 0, horsIris: 0, irisTotal: 0, irisPublies: 0, versions: {} };
  for (const d of fs.readdirSync(dir, { withFileTypes: true })) {
    if (!d.isDirectory()) continue;
    for (const f of fs.readdirSync(path.join(dir, d.name))) {
      if (!f.endsWith(".json")) continue;
      const j = JSON.parse(fs.readFileSync(path.join(dir, d.name, f), "utf8"));
      s.fichiers++;
      s.versions[j.v] = (s.versions[j.v] || 0) + 1;
      const nA = (j.types && j.types.A && j.types.A.tout && j.types.A.tout.n) || 0, nM = (j.types && j.types.M && j.types.M.tout && j.types.M.tout.n) || 0;
      s.ventesA += nA; s.ventesM += nM; s.ventes += nA + nM;
      const c = j.irisCouverture;
      if (c) { s.decoupees++; s.ventesDecoupees += c.ventes || 0; s.horsIris += c.hors || 0; s.irisTotal += c.iris || 0; s.irisPublies += c.publies || 0; }
    }
  }
  return s;
}
const pct = (a, b) => b ? `${(100 * a / b).toFixed(1).replace(".", ",")} %` : "—";
function markdownDonnees(s, versionAttendue) {
  const vs = Object.entries(s.versions).map(([v, n]) => `v${v} : ${nf(n)}`).join(", ");
  const l = ["### Données publiées", "",
    "| Indicateur | Valeur |", "|---|---|",
    `| Version du format | v${s.v}${versionAttendue != null && s.v !== versionAttendue ? ` (attendue : v${versionAttendue})` : ""}${vs ? ` — fichiers : ${vs}` : ""} |`,
    `| Générées le | ${cellule(s.genere)} |`,
    `| Période DVF | ${s.periode ? `${cellule(s.periode.debut)} → ${cellule(s.periode.fin)}` : "?"} |`,
    `| Communes (meta.json / fichiers) | ${nf(s.communesMeta)} / ${nf(s.fichiers)} |`,
    `| Départements | ${nf(s.departements)} |`,
    `| Ventes retenues | ${nf(s.ventes)} (appartements ${nf(s.ventesA)}, maisons ${nf(s.ventesM)}) |`,
    `| Ventes rattachées à un IRIS (communes découpées) | ${pct(s.ventesDecoupees - s.horsIris, s.ventesDecoupees)} de ${nf(s.ventesDecoupees)} (${nf(s.decoupees)} communes découpées) |`,
    `| IRIS publiés (≥ 5 ventes) | ${pct(s.irisPublies, s.irisTotal)} (${nf(s.irisPublies)} sur ${nf(s.irisTotal)}) |`,
  ];
  if (s.sansIris) l.push("", "⚠️ meta.json marqué `sansIris` : publication refusée par garde.js.");
  if (s.communesMeta !== s.fichiers) l.push("", `⚠️ meta.json annonce ${nf(s.communesMeta)} communes, ${nf(s.fichiers)} fichiers trouvés.`);
  l.push("");
  return l.join("\n");
}

function lireResumesGroupes(dir) {
  const out = [];
  const parcourir = d => {
    if (!fs.existsSync(d)) return;
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) parcourir(p);
      else if (/^resume-groupe-.*\.json$/.test(e.name)) { try { out.push(JSON.parse(fs.readFileSync(p, "utf8"))); } catch { /* illisible : ignoré */ } }
    }
  };
  parcourir(dir);
  return out;
}

if (require.main === module) {
  const [cmd, ...a] = process.argv.slice(2);
  if (cmd === "groupe") {
    const [id, deps, debut, fin, issue, fJournal, sortie] = a;
    let journal = "";
    try { journal = fs.readFileSync(fJournal, "utf8"); } catch { /* build.js n'a rien écrit */ }
    const r = resumeGroupe({ id, deps, debut, fin, issue, journal });
    fs.writeFileSync(sortie, JSON.stringify(r));
    console.log(markdownGroupes([r]));
  } else if (cmd === "groupes") {
    const g = lireResumesGroupes(a[0]);
    console.log(g.length ? markdownGroupes(g) : "### Groupes de départements\n\nAucun résumé de groupe (jobs annulés ou expirés avant le résumé).\n");
  } else if (cmd === "donnees") {
    const { FORMAT_VERSION } = require("./agregats.js");
    console.log(markdownDonnees(statsDonnees(a[0]), FORMAT_VERSION));
  } else {
    console.error("usage : resume.js groupe|groupes|donnees …");
    process.exitCode = 2;
  }
}
module.exports = { echecsDuJournal, resumeGroupe, markdownGroupes, statsDonnees, markdownDonnees, lireResumesGroupes, duree, cellule };
