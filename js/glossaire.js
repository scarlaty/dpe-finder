// Glossaire : définitions courtes affichées par un bouton « ? » (info-bulle accessible) aux endroits clés, et page glossaire.html
// (définitions complètes, une ancre par terme : tests/glossaire.test.js vérifie que chaque clé y a son ancre).
// Info-bulle : bouton natif (clavier, lecteurs d'écran) avec aria-expanded / aria-controls ; la définition est un élément voisin
// role="note" affiché au clic (Échap ou clic ailleurs la referme). Rien au survol seul : utilisable au toucher.

const GLOSSAIRE = {
  mediane: { terme: "Médiane", def: "Prix au m² qui partage les ventes en deux moitiés : la moitié s'est vendue moins cher, l'autre plus cher. Moins sensible aux ventes atypiques qu'une moyenne." },
  fourchette: { terme: "Fourchette 25–75 %", def: "Moitié centrale des ventes : un quart s'est vendu sous la borne basse, un quart au-dessus de la borne haute. Elle mesure la dispersion des prix, pas la marge d'erreur d'une estimation." },
  actualisee: { terme: "Médiane actualisée", def: "Médiane des prix ramenés au dernier trimestre connu avec l'indice des prix des logements anciens INSEE-Notaires de la zone la plus locale disponible, à défaut Province (hors Île-de-France) ou France. Ce n'est pas une prévision." },
  effectif: { terme: "Nombre effectif", def: "Nombre de ventes sur lequel une estimation pondérée repose réellement : (somme des poids)² ÷ somme des poids². Il est inférieur au nombre de ventes quand quelques ventes très proches pèsent beaucoup." },
  valeurVerte: { terme: "Valeur verte", def: "Écart de prix au m² observé entre logements de différentes étiquettes DPE (A–C, D–E, F–G). C'est une corrélation : âge, emplacement ou état des logements jouent aussi." },
  r2: { terme: "R² ajusté", def: "Part des écarts de loyers d'annonces expliquée par le modèle de la carte des loyers (0 à 1). Plus il est faible, plus la prédiction est incertaine." },
  iris: { terme: "IRIS (quartier)", def: "Quartier statistique de l'INSEE, d'environ 2 000 habitants. Seules les communes découpées (en général 5 000 habitants et plus) en comptent plusieurs ; les autres forment un seul IRIS." },
  dvf: { terme: "DVF", def: "Demandes de valeurs foncières : ventes immobilières publiées par la DGFiP (prix, date, surface), sans le nom des parties, avec environ six mois de décalage." },
};

let glossSeq = 0;
// Bouton « ? » + définition repliée (HTML). cle : clé de GLOSSAIRE ; inconnue → "".
function glossBtn(cle) {
  const g = GLOSSAIRE[cle];
  if (!g) return "";
  const id = `gl-${cle}-${++glossSeq}`;
  const e = s => String(s).replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  return `<span class="gl"><button type="button" class="gl-q" aria-expanded="false" aria-controls="${id}" aria-label="Définition : ${e(g.terme)}">?</button>`
    + `<span class="gl-pop" id="${id}" role="note" hidden><b>${e(g.terme)}</b> : ${e(g.def)} <a href="glossaire.html#${cle}" target="_blank" rel="noopener">Glossaire</a></span></span>`;
}

function glossFermer(sauf) {
  if (typeof document === "undefined") return;
  for (const b of document.querySelectorAll('.gl-q[aria-expanded="true"]')) {
    if (b === sauf) continue;
    b.setAttribute("aria-expanded", "false");
    const p = document.getElementById(b.getAttribute("aria-controls"));
    if (p) p.hidden = true;
  }
}
if (typeof document !== "undefined" && document.addEventListener) {
  // Délégation : les boutons sont créés par les vues (innerHTML) à tout moment.
  document.addEventListener("click", e => {
    const b = e.target.closest && e.target.closest(".gl-q");
    if (!b) { if (!(e.target.closest && e.target.closest(".gl-pop"))) glossFermer(null); return; }
    e.preventDefault(); e.stopPropagation(); // dans un en-tête triable : ne pas trier
    const p = document.getElementById(b.getAttribute("aria-controls")), ouvrir = b.getAttribute("aria-expanded") !== "true";
    glossFermer(b);
    b.setAttribute("aria-expanded", String(ouvrir));
    if (p) { p.hidden = !ouvrir; if (ouvrir) glossPlacer(b, p); }
  }, true);
  // Bulle placée en position fixe, bornée à l'écran : pas rognée par un tableau défilant (.ccmscroll) ni hors écran en 390 px.
  // Au défilement (page, tableau, ou ajustement automatique du navigateur) : la bulle suit son bouton ; refermée seulement si le
  // bouton sort de l'écran.
  const suivre = () => {
    const b = document.querySelector('.gl-q[aria-expanded="true"]'); if (!b) return;
    const p = document.getElementById(b.getAttribute("aria-controls")), r = b.getBoundingClientRect();
    if (!b.isConnected || r.bottom < 0 || r.top > (document.documentElement.clientHeight || window.innerHeight) || (!r.width && !r.height)) glossFermer(null);
    else if (p) glossPlacer(b, p);
  };
  window.addEventListener("scroll", suivre, { passive: true, capture: true });
  window.addEventListener("resize", suivre);
  document.addEventListener("keydown", e => {
    if (e.key !== "Escape") return;
    const ouvert = document.querySelector('.gl-q[aria-expanded="true"]');
    if (!ouvert) return;
    glossFermer(null);
    if (ouvert.isConnected) ouvert.focus();
  });
}
// Position fixe de la bulle : sous le bouton (au-dessus s'il n'y a pas la place), dans l'écran avec 16 px de marge latérale.
function glossPlacer(b, p) {
  // clientWidth plutôt qu'innerWidth : sur mobile, la fenêtre de mise en page s'élargit si un contenu déborde.
  const de = document.documentElement, r = b.getBoundingClientRect(), vw = de.clientWidth || window.innerWidth,
    vh = de.clientHeight || window.innerHeight, w = Math.min(300, vw - 32);
  Object.assign(p.style, { position: "fixed", width: w + "px", left: Math.max(16, Math.min(r.left, vw - w - 16)) + "px", right: "auto", top: "0px" });
  const h = p.offsetHeight, bas = r.bottom + 4;
  p.style.top = (bas + h > vh - 8 && r.top - h - 4 > 8 ? r.top - h - 4 : Math.min(bas, Math.max(8, vh - h - 8))) + "px";
}

if (typeof module !== "undefined") module.exports = { GLOSSAIRE, glossBtn };
