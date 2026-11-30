// Recalcul 2026 : en janvier 2026, l'ADEME a recalculé toute la base avec le coefficient d'énergie primaire de
// l'électricité à 1,9 (au lieu de 2,3). Les valeurs publiées (conso_5_usages_par_m2_ep, etiquette_dpe) sont donc les
// valeurs RECALCULÉES ; la valeur d'origine, souvent reprise par les annonces, n'est pas conservée : on la reconstruit
// (rules.js : avant2026). Partie pure (aucune dépendance DOM) + rendu renderEnergie(ctx, el).

const enerRules = typeof module !== "undefined" ? require("./rules.js") : { avant2026, etiquetteDouble };
const ENER_OBSERVATOIRE = "https://observatoire-dpe-audit.ademe.fr/";

// null si le DPE n'a pas de valeur d'origine distincte (établi en 2026, non modifié depuis le 01/12/2025, sans électricité,
// données manquantes). Sinon { avant: { ep, etiq }, apres: { ep, etiq }, date, dateRecalcul } ; « après » = valeurs publiées,
// jamais recalculées ici. dateRecalcul : la date de dernière modification est dans la plage du recalcul massif ADEME
// (18/12/2025 → début 2026) ; sinon elle peut être celle d'une autre modification.
const ENER_RECALC_MIN = new Date(2025, 11, 1), ENER_RECALC_MAX = new Date(2026, 2, 1);
function recalc2026(r) {
  r = r || {};
  const av = enerRules.avant2026(r);
  if (!av) return null;
  return {
    avant: av,
    apres: { ep: Number(r.conso_5_usages_par_m2_ep), etiq: r.etiquette_dpe || null },
    date: r.date_derniere_modification_dpe || null,
    dateRecalcul: (() => { const m = r.date_derniere_modification_dpe && new Date(r.date_derniere_modification_dpe); return !!m && !isNaN(m) && m >= ENER_RECALC_MIN && m < ENER_RECALC_MAX; })(),
  };
}

let enerStyleDone = false;
function enerStyle() {
  if (enerStyleDone || typeof document === "undefined") return;
  enerStyleDone = true;
  const st = document.createElement("style");
  st.id = "ener-style";
  st.textContent = ".ener-box { border:1px solid var(--line); border-radius:8px; padding:10px 12px; margin:10px 0; }"
    + ".ener-box h3 { margin:0 0 4px; font-size:14px; }"
    + ".ener-box p { margin:4px 0; }";
  document.head.appendChild(st);
}

const enerFmt = n => Number(n).toLocaleString("fr-FR", { maximumFractionDigits: 1 });

function renderEnergie(ctx, el) {
  enerStyle();
  const r = ctx.r, x = recalc2026(r);
  const link = `<a target="_blank" rel="noopener" href="${ENER_OBSERVATOIRE}">observatoire ADEME</a>`;
  const head = `<h3>Recalcul 2026</h3>`;
  let body;
  if (x) {
    const quand = x.date && x.dateRecalcul ? ` le ${esc(fmtDate(x.date))}` : " lors du recalcul de janvier 2026";
    const modif = x.date && !x.dateRecalcul ? ` (dernière modification le ${esc(fmtDate(x.date))})` : "";
    body = `<p>Ce DPE a été recalculé${quand}${modif} avec le coefficient électricité 1,9 : avant, <b>${enerFmt(x.avant.ep)} kWh/m²/an</b>`
      + `${x.avant.etiq ? ` (classe ${lbl(x.avant.etiq)})` : ""} ; aujourd'hui <b>${enerFmt(x.apres.ep)}</b>`
      + `${x.apres.etiq ? ` (classe ${lbl(x.apres.etiq)})` : ""}. Une annonce antérieure peut afficher l'ancienne valeur.</p>`
      + `<p class="hint">Valeur d'avant reconstituée à partir des données publiées (estimation) ; attestation officielle sur l'${link}.</p>`;
  } else {
    body = `<p class="hint">Aucune différence notable avec la valeur d'avant le recalcul de janvier 2026 (électricité 2,3 → 1,9) pour ce DPE.</p>`;
  }
  el.innerHTML = `<div class="ener-box">${head}${body}</div>`;
}

if (typeof module !== "undefined") module.exports = { recalc2026 };
