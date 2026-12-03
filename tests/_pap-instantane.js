// Instantané d'une page PAP (fixture HTML) comme le construit content/detect.js (papInstantane) : JSON-LD lus comme texte, étiquettes
// actives, date, attribut du plan, blocs de l'annonce (titre, description) ; jamais le bloc « annonces similaires » ni les infobulles.
// Partagé par tests/extension-portails-dvf.test.js et tests/extension-dpe.test.js.
"use strict";
const fs = require("node:fs");
const path = require("node:path");

const FX = path.join(__dirname, "fixtures", "extension");

function instantanePap(fichier, url, modif, extra = {}) {
  let h = fs.readFileSync(path.join(FX, fichier), "utf8");
  if (modif) h = modif(h);
  const ent = s => s.replace(/&quot;/g, '"').replace(/&nbsp;/g, " ").replace(/&euro;/g, "€");
  const scripts = [...h.matchAll(/<script([^>]*)>([\s\S]*?)<\/script>/g)].map(m => ({ id: "", type: ((/\btype="([^"]*)"/.exec(m[1]) || [])[1] || ""), texte: m[2] }));
  const bloc = h.slice(h.indexOf('<div class="item-title-container">'), h.indexOf('<div class="row">'));
  const pap = { carte: ent((/data-thunderforest="([^"]*)"/.exec(h) || [])[1] || ""), dpe: (/energy-indice[\s\S]*?class="active">([^<]*)/.exec(h) || [])[1] || "",
    ges: (/ges-indice[\s\S]*?class="active">([^<]*)/.exec(h) || [])[1] || "", date: (/class="item-date">([^<]*)/.exec(h) || [])[1] || "",
    texte: ent(bloc.replace(/<br\s*\/?>/g, "\n").replace(/<[^>]+>/g, " ")) };
  return { url, scripts, criteres: {}, prixTexte: "", titre: (/<title>([^<]*)/.exec(h) || [])[1] || "", texteVisible: "", pap, ...extra };
}

module.exports = { FX, instantanePap };
