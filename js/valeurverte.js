// ---------------------------------------------------------------------------
// Valeur verte dans le rayon (P2.6) : prix au m² médian des ventes DVF par groupe d'étiquettes DPE (A–C, D–E, F–G).
// Chaque vente est rapprochée de son DPE (même adresse, même type, surface à ±10 %, DPE daté autour de la vente).
// Fonctions pures + requête ADEME à la demande (lourde : bouton). Chargé après market.js.
// ---------------------------------------------------------------------------

// Sous Node (tests), on récupère les fonctions de market.js et rules.js ; dans le navigateur, ce sont des globales.
const vvDeps = typeof module !== "undefined" ? { ...require("./market.js"), ...require("./rules.js") } : null;

const VV_MIN_N = 20;         // au moins 20 ventes dans chaque groupe pour afficher un écart en %
const VV_MIN_AFF = 5;        // 5 à 19 ventes : médiane « indicative » sans écart ; moins de 5 : « échantillon trop faible », rien d'affiché
const VV_CACHE_MAX = 4;      // entrées conservées (LRU) : une réponse ADEME peut peser plusieurs Mo
const VV_MAX_LIGNES = 10000; // plafond de DPE téléchargés (zone très dense : troncature signalée)
const VV_PAGE = 1000;
const VV_TIMEOUT = 25000;
const VV_SURF_TOL = 0.10;
const VV_APRES_MOIS = 1;     // DPE établi au plus tard 1 mois après la vente
const VV_AVANT_ANS = 10;     // et au plus tôt 10 ans avant
const VV_GROUPES = [["AC", "A–C"], ["DE", "D–E"], ["FG", "F–G"]];
const VV_SELECT = ["numero_dpe", "numero_voie_ban", "nom_rue_ban", "type_batiment", "surface_habitable_logement", "etiquette_dpe", "etiquette_ges",
  "date_etablissement_dpe", "date_derniere_modification_dpe", "conso_5_usages_par_m2_ep", "conso_5_usages_par_m2_ef",
  "emission_ges_5_usages_par_m2", "classe_altitude"].join(",");

function vvFn(name) {
  if (vvDeps) return vvDeps[name];
  return name === "addrKey" ? addrKey : avant2026;
}

// Groupe d'étiquettes : "AC", "DE", "FG" ; null si l'étiquette n'est pas A–G.
function groupeEtiq(e) {
  const l = String(e || "").trim().toUpperCase();
  if (/^[A-C]$/.test(l)) return "AC";
  if (/^[D-E]$/.test(l)) return "DE";
  if (/^[F-G]$/.test(l)) return "FG";
  return null;
}

// Étiquette en vigueur à la vente : celle d'origine d'un DPE antérieur au recalcul ADEME de 2026 (avant2026), sinon l'actuelle.
// Si l'ancienne étiquette n'est pas reconstructible (DPE recalculé mais etiq null) : actuelle avec approx = true.
// saleDate (AAAA-MM-JJ, facultatif) : si la vente a eu lieu après la dernière modification du DPE (recalcul), l'étiquette actuelle était déjà en vigueur.
// → { etiq, src: "avant2026" | "actuelle", approx } ; etiq null si aucune étiquette valide.
function etiquetteVente(dpe, saleDate) {
  const actuelle = String(dpe?.etiquette_dpe || "").trim().toUpperCase();
  const tm = vvDay(dpe?.date_derniere_modification_dpe), ts = vvDay(saleDate);
  const av = ts != null && tm != null && tm <= ts ? null : vvFn("avant2026")(dpe || {});
  if (av && av.etiq) return { etiq: av.etiq, src: "avant2026", approx: false };
  return { etiq: groupeEtiq(actuelle) ? actuelle : null, src: "actuelle", approx: !!av }; // av sans etiq : reconstruction impossible
}

const vvDay = s => { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(s || "")); return m ? Date.UTC(+m[1], +m[2] - 1, +m[3]) : null; };
function vvAddMonths(t, n) { const d = new Date(t); d.setUTCMonth(d.getUTCMonth() + n); return d.getTime(); }

// Rapprochement d'une vente DVF (objet toSales : numero, suffixe, voie, type, surface, surfaceBati, date) avec les DPE du rayon.
// Critères : même adresse normalisée (addrKey : « 13bis » du DPE = « 13 » + suffixe « B » de DVF), même type, surface DPE à ±10 % de
// la surface retenue ou bâtie, DPE établi entre 10 ans avant et 1 mois après la vente.
// Un même logement diagnostiqué plusieurs fois (même surface) : on garde le DPE le plus récent avant la vente (à défaut le plus ancien
// des DPE tolérés après la vente). Si les logements candidats restants (surfaces différentes) donnent des groupes d'étiquette
// différents → ambigu, non rattaché.
// → { status: "ok", dpe, etiq, groupe, src, approx } | { status: "ambigu", n } | { status: "aucun" }
function matchDpeVente(sale, dpes) {
  const idx = dpes instanceof Map ? dpes : indexDpes(dpes);
  const key = vvFn("addrKey")(sale.numero, sale.voie, sale.suffixe);
  const t = vvDay(sale.date);
  if (!key || t == null) return { status: "aucun" };
  const fin = vvAddMonths(t, VV_APRES_MOIS), debut = vvAddMonths(t, -12 * VV_AVANT_ANS);
  const type = String(sale.type || "").toLowerCase();
  const cands = [];
  for (const d of idx.get(key) || []) {
    if (String(d.type_batiment || "").toLowerCase() !== type) continue;
    const sd = Number(d.surface_habitable_logement);
    if (!(sd > 0) || ![sale.surface, sale.surfaceBati].some(v => v && Math.abs(sd - v) / v <= VV_SURF_TOL)) continue;
    const td = vvDay(d.date_etablissement_dpe);
    if (td == null || td > fin || td < debut) continue;
    const e = etiquetteVente(d, sale.date);
    if (!groupeEtiq(e.etiq)) continue;
    cands.push({ d, td, sd, e });
  }
  if (!cands.length) return { status: "aucun" };
  // Un logement = une surface (arrondie au 0,1 m²) ; on retient son DPE le plus récent avant la vente, sinon le plus ancien après.
  const byLog = new Map();
  for (const c of cands) {
    const k = Math.round(c.sd * 10);
    (byLog.get(k) || byLog.set(k, []).get(k)).push(c);
  }
  const reps = [...byLog.values()].map(list => {
    const avant = list.filter(c => c.td <= t).sort((a, b) => b.td - a.td);
    return avant.length ? avant[0] : list.sort((a, b) => a.td - b.td)[0];
  });
  const groupes = new Set(reps.map(c => groupeEtiq(c.e.etiq)));
  if (groupes.size > 1) return { status: "ambigu", n: reps.length };
  // Même groupe : on garde le plus proche de la surface de la vente.
  const ref = sale.surface || sale.surfaceBati;
  reps.sort((a, b) => Math.abs(a.sd - ref) - Math.abs(b.sd - ref));
  const c = reps[0];
  return { status: "ok", dpe: c.d, etiq: c.e.etiq, groupe: groupeEtiq(c.e.etiq), src: c.e.src, approx: c.e.approx };
}

// Index des DPE par adresse normalisée (addrKey), construit une fois par réponse ADEME : le rapprochement devient un accès direct
// au lieu d'un parcours de tous les DPE pour chaque vente. → Map addrKey → [dpe].
function indexDpes(dpes) {
  const f = vvFn("addrKey"), idx = new Map();
  for (const d of dpes || []) {
    const k = f(d.numero_voie_ban, d.nom_rue_ban);
    if (!k) continue;
    if (!idx.has(k)) idx.set(k, []);
    idx.get(k).push(d);
  }
  return idx;
}

// Valeur verte : sales = ventes du rayon (même type que le bien, avec m2 et éventuellement m2Now), dpes = lignes ADEME du rayon.
// Prix au m² : actualisé (m2Now) si toutes les ventes rattachées en ont, sinon à la date (actualise = false pour tout le monde).
// Les ventes rattachées avec une étiquette non reconstituée (DPE recalculé en 2026, ancienne étiquette inconnue) sont comptées
// (nApprox) mais exclues des médianes. Écart en % vs groupe D–E seulement si les deux groupes ont au moins VV_MIN_N ventes ;
// de VV_MIN_AFF à VV_MIN_N - 1 : médiane « indicative » ; en dessous : « faible », médiane non affichée.
// dpes : tableau ou index (indexDpes) ; cache : Map facultative id de vente → résultat du rapprochement (indépendant du prix, donc
// réutilisable quand la déduction des dépendances change les prix).
// opts.zone(vente) : zone de localisation de la vente pour le modèle à typologie comparable (vvModele ; IRIS dans les agrégats de la
// commune), opts.typeZone : son libellé ("iris") ; sans zone : une seule zone (rayon autour du bien).
// → { nVentes, nRattachees, nUtilisees, nAmbigues, nApprox, taux, actualise, groupes: { AC, DE, FG, tous: { n, med, p25, p75, faible, indicatif, ecart } },
//     modele (vvModele des ventes utilisées, ou null) }
function valeurVerte(sales, dpes, cache = null, opts = {}) {
  const idx = dpes instanceof Map ? dpes : indexDpes(dpes);
  const matched = [];
  let ambigu = 0;
  for (const s of sales || []) {
    let m = cache && s.id != null ? cache.get(s.id) : undefined;
    if (!m) { m = matchDpeVente(s, idx); if (cache && s.id != null) cache.set(s.id, m); }
    if (m.status === "ok") matched.push({ s, m });
    else if (m.status === "ambigu") ambigu++;
  }
  const used = matched.filter(x => !x.m.approx);
  const actualise = used.length > 0 && used.every(x => x.s.m2Now);
  const val = s => actualise ? s.m2Now : s.m2;
  const groupes = {};
  for (const [g] of VV_GROUPES) {
    const v = used.filter(x => x.m.groupe === g).map(x => val(x.s));
    const ok = v.length >= VV_MIN_AFF;
    groupes[g] = { n: v.length, med: ok ? vvQuantile(v, .5) : null, p25: ok ? vvQuantile(v, .25) : null, p75: ok ? vvQuantile(v, .75) : null,
      faible: !ok, indicatif: ok && v.length < VV_MIN_N, ecart: null };
  }
  // « tous » : ensemble des ventes utilisées (tous groupes), même règle d'affichage ; sert à l'ajustement de l'estimation (js/estimer.js).
  const vTous = used.filter(x => VV_GROUPES.some(([g]) => g === x.m.groupe)).map(x => val(x.s)), okTous = vTous.length >= VV_MIN_AFF; // ventes classées A–G
  groupes.tous = { n: vTous.length, med: okTous ? vvQuantile(vTous, .5) : null, p25: okTous ? vvQuantile(vTous, .25) : null,
    p75: okTous ? vvQuantile(vTous, .75) : null, faible: !okTous, indicatif: okTous && vTous.length < VV_MIN_N, ecart: null };
  const ref = groupes.DE, solide = g => groupes[g].n >= VV_MIN_N;
  if (solide("DE")) for (const g of ["AC", "FG"]) if (solide(g)) groupes[g].ecart = (groupes[g].med / ref.med - 1) * 100;
  const nVentes = (sales || []).length;
  const zone = typeof opts.zone === "function" ? opts.zone : null;
  const adr = vvFn("addrKey");
  // Avec des zones (agrégats de la commune), les ventes hors de toute zone (position hors contours IRIS) sont écartées du modèle.
  const pourModele = zone ? used.filter(x => zone(x.s) != null) : used;
  const modele = vvModele(pourModele.map(x => ({ g: x.m.groupe, y: val(x.s), s: x.s.surface, z: zone ? zone(x.s) : null, a: adr(x.s.numero, x.s.voie, x.s.suffixe) || null })),
    { zone: zone ? opts.typeZone || "zone" : "" });
  return { nVentes, nRattachees: matched.length, nUtilisees: used.length, nAmbigues: ambigu, nApprox: matched.filter(x => x.m.approx).length,
    taux: nVentes ? matched.length / nVentes : 0, actualise, groupes, modele };
}

// ---- Effet de l'étiquette à typologie comparable (recommandation I5 du 01/12/2026) ------------------------------------
// Les groupes A–C, D–E et F–G n'ont pas la même composition : les F–G sont plus souvent de petites surfaces (plus chères au m²),
// les A–C plus souvent récentes ou dans d'autres quartiers. Le rapport de leurs médianes brutes mêle donc l'effet de l'étiquette à
// celui de la surface et de l'emplacement. Modèle (moindres carrés, D–E = référence) :
//   ln(prix au m²) = α_zone + β × ln(surface) + γ_AC × [A–C] + γ_FG × [F–G] + ε
// α_zone : effet fixe de localisation (quartier IRIS dans les agrégats de la commune ; une seule zone dans le rayon autour du bien),
// éliminé par centrage des variables dans chaque zone (les zones d'une seule vente n'apportent rien et sont ignorées).
// exp(γ) − 1 = écart de prix au m² avec les ventes D–E de même surface et de même zone. C'est une corrélation observée, pas un effet
// causal : l'état, l'étage, l'époque de construction et les travaux restent confondus avec l'étiquette.
// Robustesse : une première estimation, exclusion des ventes dont le résidu dépasse VV_MOD_K écarts robustes (1,4826 × écart absolu
// médian), puis une seconde estimation. Erreurs types robustes à l'hétéroscédasticité et regroupées par adresse (« cluster » : les
// logements d'un même immeuble partagent bâti, état et souvent étiquette ; les traiter comme indépendants surestimerait la précision),
// correction G / (G − 1) × (n − 1) / (n − variables) ; sans adresse, chaque vente est son propre groupe (HC1 par adresse unique).
const VV_MOD_K = 3.5;     // résidus au-delà de 3,5 écarts robustes : ventes atypiques exclues du modèle
const VV_MOD_MIN = 10;    // observations utiles minimales (et au moins 5 degrés de liberté)

// Moindres carrés à effets fixes. rows : [{ y, x: [..k], z (zone), a (adresse : groupe de l'erreur type, facultatif) }]
// → { b, V, e, idx, n, nZones, df, nGroupes, cols } ou null.
// b[j] / V[j][j] : null pour une variable sans variation intra-zone (ex. aucune vente A–C). idx : indices des lignes utilisées.
function vvMco(rows) {
  const zones = new Map();
  rows.forEach((r, i) => { const k = r.z == null ? "" : String(r.z); (zones.get(k) || zones.set(k, []).get(k)).push(i); });
  const k = rows.length ? rows[0].x.length : 0, idx = [], Y = [], X = [];
  let nZones = 0;
  for (const l of zones.values()) {
    if (l.length < 2) continue;
    nZones++;
    const my = l.reduce((s, i) => s + rows[i].y, 0) / l.length;
    const mx = Array.from({ length: k }, (_, j) => l.reduce((s, i) => s + rows[i].x[j], 0) / l.length);
    for (const i of l) { idx.push(i); Y.push(rows[i].y - my); X.push(rows[i].x.map((v, j) => v - mx[j])); }
  }
  const n = Y.length;
  const cols = [];
  for (let j = 0; j < k; j++) if (X.reduce((s, x) => s + x[j] * x[j], 0) > 1e-9) cols.push(j);
  const df = n - nZones - cols.length;
  if (!cols.length || n < VV_MOD_MIN || df < 5) return null;
  const p = cols.length;
  const A = cols.map(a => cols.map(b => X.reduce((s, x) => s + x[a] * x[b], 0)));
  const inv = vvInverse(A);
  if (!inv) return null;
  const xy = cols.map(a => X.reduce((s, x, i) => s + x[a] * Y[i], 0));
  const bc = inv.map(l => l.reduce((s, v, j) => s + v * xy[j], 0));
  const e = Y.map((y, i) => y - cols.reduce((s, c, j) => s + X[i][c] * bc[j], 0));
  const grp = new Map(); // adresse → Σ e_i x_i (vecteur des variables retenues)
  idx.forEach((ri, i) => {
    const a = rows[ri].a == null || rows[ri].a === "" ? "#" + ri : "a:" + rows[ri].a;
    const u = grp.get(a) || grp.set(a, Array(p).fill(0)).get(a);
    cols.forEach((c, j) => { u[j] += e[i] * X[i][c]; });
  });
  const G = grp.size;
  if (G < 2) return null;
  const meat = cols.map((_, a) => cols.map((__, b) => { let t = 0; for (const u of grp.values()) t += u[a] * u[b]; return t; }));
  const fc = G / (G - 1) * (n - 1) / Math.max(1, n - p);
  const Vc = vvMul(vvMul(inv, meat), inv).map(l => l.map(v => v * fc));
  const b = Array(k).fill(null), V = Array.from({ length: k }, () => Array(k).fill(null));
  cols.forEach((c, a) => { b[c] = bc[a]; cols.forEach((d, bb) => { V[c][d] = Vc[a][bb]; }); });
  return { b, V, e, idx, n, nZones, df, nGroupes: G, cols };
}
function vvMul(A, B) { return A.map(l => B[0].map((_, j) => l.reduce((s, v, t) => s + v * B[t][j], 0))); }
// Inverse d'une petite matrice symétrique (Gauss-Jordan, pivot partiel) ; null si singulière.
function vvInverse(A) {
  const n = A.length, M = A.map((l, i) => [...l, ...Array.from({ length: n }, (_, j) => (i === j ? 1 : 0))]);
  const echelle = Math.max(...A.map((l, i) => Math.abs(l[i])), 1e-300);
  for (let c = 0; c < n; c++) {
    let p = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r;
    if (!(Math.abs(M[p][c]) > 1e-10 * echelle)) return null;
    [M[c], M[p]] = [M[p], M[c]];
    const d = M[c][c];
    for (let j = 0; j < 2 * n; j++) M[c][j] /= d;
    for (let r = 0; r < n; r++) if (r !== c && M[r][c]) { const f = M[r][c]; for (let j = 0; j < 2 * n; j++) M[r][j] -= f * M[c][j]; }
  }
  return M.map(l => l.slice(n));
}
const vvMediane = a => { if (!a.length) return null; const s = [...a].sort((x, y) => x - y), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };

// items : [{ g: "AC" | "DE" | "FG", y: prix au m² (> 0), s: surface (> 0), z: zone (facultatif), a: adresse (facultatif, groupe de
//   l'erreur type) }] ; opts.zone : libellé du type de zone
// ("iris" ou ""). → null si le modèle n'est pas estimable, sinon (valeurs non arrondies) :
// { n, nAC, nDE, nFG (ventes informatives par groupe), nAdrAC, nAdrDE, nAdrFG (leurs adresses distinctes), bAC, bFG (log-écarts vs
//   D–E, null si groupe non identifié), vAC, vFG, cAF (variances et covariance), pAC, pFG (parts des groupes dans l'échantillon),
//   bS (élasticité à la surface), nZones, nAdresses, nExclus, zone }
function vvModele(items, opts = {}) {
  const rows = [];
  for (const it of items || []) {
    const y = Number(it && it.y), s = Number(it && it.s);
    if (!it || !["AC", "DE", "FG"].includes(it.g) || !(y > 0) || !(s > 0) || !Number.isFinite(y) || !Number.isFinite(s)) continue;
    rows.push({ y: Math.log(y), x: [Math.log(s), it.g === "AC" ? 1 : 0, it.g === "FG" ? 1 : 0], z: it.z ?? null, a: it.a ?? null, g: it.g });
  }
  const f1 = vvMco(rows);
  if (!f1) return null;
  const med = vvMediane(f1.e), sigma = 1.4826 * (vvMediane(f1.e.map(v => Math.abs(v - med))) || 0);
  let f = f1, base = rows, nExclus = 0;
  if (sigma > 0) {
    const hors = new Set();
    f1.idx.forEach((i, t) => { if (Math.abs(f1.e[t] - med) > VV_MOD_K * sigma) hors.add(i); });
    if (hors.size) {
      const f2 = vvMco(rows.filter((_, i) => !hors.has(i)));
      // Seconde estimation impossible (degrés de liberté, zone devenue isolée) : on garde la première, sans exclusion.
      if (f2) { f = f2; base = rows.filter((_, i) => !hors.has(i)); nExclus = hors.size; }
    }
  }
  const util = f.idx.map(i => base[i]);
  // Comptes « informatifs » (garde-fous de js/estimer.js) : une vente n'identifie l'écart de son groupe que si sa zone contient aussi
  // des ventes d'autres groupes (sinon son indicatrice centrée est nulle). nAdr* : adresses distinctes parmi ces ventes (les erreurs
  // types sont regroupées par adresse : 21 ventes dans 3 immeubles ne valent pas 21 observations indépendantes).
  const parZone = new Map();
  for (const r of util) { const k = r.z == null ? "" : String(r.z); (parZone.get(k) || parZone.set(k, []).get(k)).push(r); }
  const info = { AC: [], DE: [], FG: [] };
  for (const l of parZone.values()) for (const g of ["AC", "DE", "FG"]) if (l.some(r => r.g !== g)) for (const r of l) if (r.g === g) info[g].push(r);
  const adr = l => new Set(l.map((r, i) => r.a == null || r.a === "" ? "#" + i : "a:" + r.a)).size;
  const n = util.length, nb = g => util.filter(r => r.g === g).length;
  return { n, nAC: info.AC.length, nDE: info.DE.length, nFG: info.FG.length, nAdrAC: adr(info.AC), nAdrDE: adr(info.DE), nAdrFG: adr(info.FG),
    bAC: f.b[1], bFG: f.b[2], vAC: f.V[1][1], vFG: f.V[2][2], cAF: f.V[1][2] ?? 0,
    pAC: n ? nb("AC") / n : 0, pFG: n ? nb("FG") / n : 0, bS: f.b[0], nZones: f.nZones, nAdresses: f.nGroupes, nExclus, zone: opts.zone || "" };
}
// Écart du groupe g avec la composition moyenne des ventes du modèle (celui qu'applique l'ajustement de l'estimation, js/estimer.js) :
// exp((indicatrice − p) · γ) − 1, en % ; un autre groupe non identifié (γ null) compte pour 0. null si γ du groupe g manque.
function vvEcartEnsemble(m, g) {
  if ((g === "AC" && m.bAC == null) || (g === "FG" && m.bFG == null)) return null;
  const cA = m.bAC == null ? 0 : (g === "AC" ? 1 : 0) - m.pAC, cF = m.bFG == null ? 0 : (g === "FG" ? 1 : 0) - m.pFG;
  return (Math.exp(cA * (m.bAC || 0) + cF * (m.bFG || 0)) - 1) * 100;
}
// Modèle inutilisable (constat n4 du lot « moteur de prix ») : diagnostic { motif (texte court, "" si exploitable), incoherent }.
// Même fonction à la génération (scripts/communes/agregats.js : champ utilisable: false) et à la lecture (js/estimer.js,
// estModeleDe : couvre aussi les fichiers publiés avant ce contrôle). Critères, à partir des seuls champs publiés :
//  - incohérents (incoherent: true, fichier altéré : refus avant tout autre contrôle) : n non positif ; ventes informatives d'un
//    groupe hors [0 ; n] ; parts hors [0 ; 1] ou de somme > 1 ; variance négative ; covariance incompatible avec les variances
//    (cAF² > vAC × vFG) ; nZones (IRIS comparés) < 1 ou n − nZones < 6 (condition nécessaire du seuil de vvMco :
//    n − nZones − variables ≥ 5, au moins une variable) ;
//  - inexploitables (incoherent: false ; estAjustementDpe teste d'abord les seuils d'échantillon, dont le motif est plus parlant) :
//    aucun écart identifié (ni γ_AC ni γ_FG avec une variance finie et positive : aucune zone ne mêle les groupes d'étiquettes) ;
//    élasticité à la surface bS hors [−VV_MOD_BS_MAX ; VV_MOD_BS_MAX] (prix total décroissant avec la surface, ou prix au m²
//    croissant plus vite qu'elle : ajustement dégénéré ; 380 modèles v4 publiés : −0,82 à +0,77) ; modèle marqué utilisable: false.
// opts.rayon : modèle calculé sur les ventes du rayon (fiche) : critère bS NON appliqué. bS n'a pas d'erreur type publiée ; sur un
// rayon de logements de surfaces voisines (studios), il est mal déterminé et peut dépasser la borne sans que γ soit faux : le refus
// écarterait un γ_FG significatif. À l'échelle de la commune, la dispersion des surfaces rend bS mieux déterminé.
// Les seuils d'échantillon (20 ventes, 10 adresses par groupe) et de significativité restent ceux d'estAjustementDpe : ils dépendent
// de l'étiquette du bien, alors qu'un modèle inutilisable l'est pour toutes.
const VV_MOD_BS_MAX = 1;
function vvModeleDiagnostic(m, opts = {}) {
  const inc = motif => ({ motif, incoherent: true }), inex = motif => ({ motif, incoherent: false });
  if (!m || typeof m !== "object") return inc("modèle absent");
  const x = k => m[k] == null || m[k] === "" || !Number.isFinite(Number(m[k])) ? null : Number(m[k]);
  const n = x("n");
  if (!(n > 0)) return inc("aucune vente utilisée");
  if (["nAC", "nDE", "nFG"].some(k => x(k) != null && (x(k) < 0 || x(k) > n))) return inc("nombres de ventes incohérents");
  const pA = x("pAC") ?? 0, pF = x("pFG") ?? 0;
  if (pA < 0 || pA > 1 || pF < 0 || pF > 1 || pA + pF > 1.001) return inc("parts des groupes incohérentes");
  const bA = x("bAC"), bF = x("bFG"), vA = x("vAC"), vF = x("vFG"), c = x("cAF");
  if ((vA != null && vA < 0) || (vF != null && vF < 0)) return inc("variance négative");
  const idA = bA != null && vA > 0, idF = bF != null && vF > 0;
  if (idA && idF && c != null && c * c > vA * vF * 1.001) return inc("covariance incohérente");
  const z = x("nZones");
  if (z != null && (z < 1 || n - z < 6)) return inc("nombre de quartiers incohérent avec le nombre de ventes");
  if (!idA && !idF) return inex("aucun écart identifié entre groupes d'étiquettes");
  const s = x("bS");
  if (!opts.rayon && s != null && Math.abs(s) > VV_MOD_BS_MAX)
    return inex(`élasticité du prix au m² à la surface invraisemblable (${s < 0 ? "−" : ""}${Math.abs(s).toLocaleString("fr-FR", { maximumFractionDigits: 2 })})`);
  if (m.utilisable === false) return inex("signalé non exploitable à la génération des données");
  return { motif: "", incoherent: false };
}
function vvModeleMotif(m, opts = {}) {
  return vvModeleDiagnostic(m, opts).motif;
}

function vvQuantile(arr, q) {
  const s = [...arr].sort((a, b) => a - b), i = (s.length - 1) * q, lo = Math.floor(i);
  return s[lo] + (s[Math.ceil(i)] - s[lo]) * (i - lo);
}

// ---- Requête ADEME (pagination par `next`, plafond VV_MAX_LIGNES) ---------------
const vvCache = new Map();
async function vvJson(url) {
  const ctl = new AbortController(), t = setTimeout(() => ctl.abort(), VV_TIMEOUT);
  try {
    const res = await fetch(url, { signal: ctl.signal });
    if (!res.ok) throw new Error("ADEME HTTP " + res.status);
    return await res.json();
  } finally { clearTimeout(t); }
}
const vvKey = (ll, R) => `${Number(ll[0]).toFixed(6)},${Number(ll[1]).toFixed(6)},${R}`;
// → Promise { rows, total, tronque } ; mise en cache par position et rayon, purgée en cas d'erreur.
function fetchDpeRayon(ll, R) {
  const k = vvKey(ll, R);
  if (vvCache.has(k)) { const p = vvCache.get(k); vvCache.delete(k); vvCache.set(k, p); } // LRU : l'entrée consultée devient la plus récente
  else {
    const p = (async () => {
      const q = new URLSearchParams({ geo_distance: `${ll[1]},${ll[0]},${R}`, size: VV_PAGE, select: VV_SELECT });
      let url = `https://data.ademe.fr/data-fair/api/v1/datasets/dpe03existant/lines?${q}`, rows = [], total = 0;
      while (url && rows.length < VV_MAX_LIGNES) {
        const j = await vvJson(url);
        total = j.total ?? total;
        const r = j.results || [];
        rows = rows.concat(r);
        url = r.length ? j.next : null;
      }
      rows = rows.slice(0, VV_MAX_LIGNES);
      return { rows, total: Math.max(total, rows.length), tronque: total > rows.length, index: indexDpes(rows), matches: new Map() };
    })();
    // Prévient les autres blocs (verdict d'annonce, js/verdict.js) que la valeur verte de ce rayon est disponible.
    p.then(() => { if (typeof document !== "undefined") document.dispatchEvent(new CustomEvent("dpef:valeurverte", { detail: { cle: k } })); }, () => {});
    vvCache.set(k, p);
    while (vvCache.size > VV_CACHE_MAX) vvCache.delete(vvCache.keys().next().value);
    p.catch(() => { if (vvCache.get(k) === p) vvCache.delete(k); });
  }
  return vvCache.get(k);
}

// ---- Rendu -----------------------------------------------------------------
let vvToken = 0, vvRequested = null;
// Appelée au début de loadMarket (nouvelle fiche, rayon ou filtre) : annule un calcul en cours et oublie la demande.
function resetValeurVerte() { vvToken++; vvRequested = null; } // clé (position + rayon) pour laquelle l'utilisateur a lancé le calcul
function renderValeurVerte({ r, ll, R, sales, typeLabel, index, el }) {
  if (!el) return;
  const token = ++vvToken;
  const key = vvKey(ll, R);
  const mine = (sales || []).filter(s => !typeLabel || s.type === typeLabel);
  const tl = typeLabel === "Appartement" ? "d'appartements" : typeLabel === "Maison" ? "de maisons" : "de biens"; // « ventes d'appartements »
  const head = `<h3>Effet de l'étiquette sur les prix</h3>`;
  if (!mine.length) { el.innerHTML = `${head}<p class="hint">Aucune vente ${tl} dans le rayon : calcul impossible.</p>`; return; }

  const run = async () => {
    const t = ++vvToken;
    vvRequested = key;
    el.innerHTML = `${head}<p class="hint" role="status">Recherche des DPE dans un rayon de ${R} m (jusqu'à ${VV_MAX_LIGNES.toLocaleString("fr-FR")} lignes), puis rapprochement avec ${mine.length} ventes…</p>`;
    let res;
    try { res = await fetchDpeRayon(ll, R); }
    catch (err) {
      if (t !== vvToken) return;
      el.innerHTML = `${head}<p class="hint" role="alert">Impossible de charger les DPE (${esc(err.message || "erreur réseau")}). Le reste de l'onglet n'est pas affecté.</p>`;
      retryButton(el, run);
      return;
    }
    if (t !== vvToken) return; // l'utilisateur a changé de fiche ou de rayon
    el.innerHTML = head + vvHtml(valeurVerte(mine, res.index, res.matches), res, { R, tl, actualisable: !!index });
  };

  if (vvRequested === key) { run(); return; } // nouveau rendu de la même fiche (ex. dépendances déduites) : on recalcule depuis le cache
  el.innerHTML = `${head}<p class="hint">Compare les prix au m² des ventes du rayon selon l'étiquette DPE du bien vendu (requête volumineuse à l'ADEME, à la demande).</p>
    <p><button type="button" class="sec vvgo">Calculer l'effet de l'étiquette sur les prix</button></p>`;
  el.querySelector(".vvgo").addEventListener("click", () => { if (token === vvToken) run(); });
}

// Écart à surface comparable (modèle vvModele du rayon) : celui qui sert à l'ajustement de l'estimation. "" sans modèle.
function vvModeleHtml(m) {
  if (!m || !(m.n > 0)) return "";
  const motif = vvModeleMotif(m, { rayon: true }); // modèle du rayon (onglet Marché) : pas de critère bS
  if (motif) return `<p>Écart <b>à surface comparable</b> : modèle non exploitable (${String(motif).replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]))}) ; l'estimation n'est pas ajustée selon l'étiquette.</p>`;
  const pc = v => (v >= 0 ? "+" : "−") + Math.abs(v).toLocaleString("fr-FR", { maximumFractionDigits: 1 }) + " %";
  const part = (g, nom) => {
    const b = m["b" + g], v = m["v" + g], n = m["n" + g] || 0;
    if (!(n >= VV_MIN_N) || !(m.nDE >= VV_MIN_N) || b == null || !(v > 0)) return `${nom} : non calculé (moins de ${VV_MIN_N} ventes)`;
    const e = vvEcartEnsemble(m, g);
    return `${nom} : <b>${pc((Math.exp(b) - 1) * 100)}</b> vs D–E${Math.abs(b) / Math.sqrt(v) >= 1.96 ? "" : " (non significatif)"}${e != null ? `, soit ${pc(e)} vs l'ensemble` : ""}`;
  };
  return `<p>Écart <b>à surface comparable</b> (modèle sur ${m.n} ventes${m.nExclus ? `, ${m.nExclus} atypique${m.nExclus > 1 ? "s" : ""} exclue${m.nExclus > 1 ? "s" : ""}` : ""}) : ${part("AC", "A–C")} ; ${part("FG", "F–G")}. L'ajustement de l'estimation applique l'écart <b>vs l'ensemble</b> des ventes (l'estimation de base mélange les étiquettes), et non celui des médianes du tableau.</p>`;
}

function vvHtml(v, res, { R, tl, actualisable }) {
  const pctTxt = x => (x >= 0 ? "+" : "") + x.toLocaleString("fr-FR", { maximumFractionDigits: 1 }) + " %";
  const taux = Math.round(v.taux * 100);
  const warns = [];
  if (res.tronque) warns.push(`Zone très dense : seuls ${res.rows.length.toLocaleString("fr-FR")} DPE sur ${res.total.toLocaleString("fr-FR")} ont été lus (les plus proches du bien) ; le rapprochement est partiel.`);
  if (v.nRattachees < 15) warns.push(`Seulement ${v.nRattachees} vente${v.nRattachees > 1 ? "s" : ""} rattachée${v.nRattachees > 1 ? "s" : ""} à un DPE : résultats fragiles.`);
  const rows = VV_GROUPES.map(([g, nom]) => {
    const x = v.groupes[g];
    const ecart = g === "DE" ? "référence" : x.ecart != null ? `<b>${pctTxt(x.ecart)}</b>` : "–";
    const tag = x.faible ? ` <span class="note orange">échantillon trop faible</span>` : x.indicatif ? ` <span class="note orange">indicatif (moins de ${VV_MIN_N} ventes)</span>` : "";
    return `<tr><td data-label="Étiquettes">${nom}</td><td class="num" data-label="Ventes">${x.n}${tag}</td>
      <td class="num" data-label="Prix médian au m²">${x.med != null ? eur(x.med) : "–"}</td>
      <td class="num" data-label="Fourchette 25–75 %">${x.med != null ? `${eur(x.p25)} – ${eur(x.p75)}` : "–"}</td><td class="num" data-label="Écart vs D–E">${ecart}</td></tr>`;
  }).join("");
  // Mode simple (js/glossaire.js) : l'écart à surface comparable (modèle) reste visible ; le tableau par groupe d'étiquettes
  // (médianes et fourchettes 25–75 %) est replié dans « Détails ».
  const table = `<div class="tbl"><table class="vv-table"><thead><tr><th>Étiquettes</th><th class="num">Ventes</th><th class="num">Prix médian au m²</th><th class="num">Fourchette 25–75 %</th><th class="num">Écart vs D–E</th></tr></thead><tbody>${rows}</tbody></table></div>`;
  return `${warns.map(w => `<div class="note orange" role="alert">${w}</div>`).join("")}
    ${typeof mdetHtml === "function" ? mdetHtml("vv-table", "Détails : prix par groupe d'étiquettes (médianes, fourchettes 25–75 %)", table) : table}
    ${vvModeleHtml(v.modele)}
    <p class="hint">${v.nRattachees} vente${v.nRattachees > 1 ? "s" : ""} ${tl} rattachée${v.nRattachees > 1 ? "s" : ""} à un DPE sur ${v.nVentes} dans le rayon de ${R} m (${taux} %)${v.nAmbigues ? `, ${v.nAmbigues} écartée${v.nAmbigues > 1 ? "s" : ""} car ambiguë${v.nAmbigues > 1 ? "s" : ""}` : ""}.
      Prix ${v.actualise ? "actualisés à aujourd'hui avec l'indice INSEE-Notaires" : actualisable ? "à la date de vente (actualisation incomplète)" : "à la date de vente (indice INSEE indisponible)"}.
      ${v.nApprox ? `${v.nApprox} vente${v.nApprox > 1 ? "s" : ""} rattachée${v.nApprox > 1 ? "s" : ""} à un DPE recalculé en 2026 dont l'étiquette d'origine n'est pas reconstituable (surtout les logements de moins de 40 m²) : exclue${v.nApprox > 1 ? "s" : ""} des médianes.` : ""} Écart en % affiché à partir de ${VV_MIN_N} ventes par groupe.</p>
    <details class="method"><summary>Méthode et limites</summary>
      <p>Chaque vente est rapprochée d'un DPE de la même adresse, du même type et d'une surface à ±10 %, établi au plus tard 1 mois après la vente et au plus tôt 10 ans avant. L'étiquette retenue est celle <u>en vigueur à la vente</u> (avant le recalcul ADEME de 2026 quand elle a changé).</p>
      <p>Écart « à surface comparable » : modèle ln(prix au m²) = constante + β × ln(surface) + écart A–C + écart F–G, ventes dont le résidu dépasse 3,5 écarts robustes exclues, erreurs types regroupées par adresse.</p>
      <p><b>Corrélation observée, pas un effet causal</b> : l'écart reflète aussi le quartier, la surface, l'étage, l'état et l'époque du bien. Les DPE d'avant juillet 2021 relèvent d'une autre base et ne sont pas cherchés : les ventes anciennes sont moins souvent rattachées. Ce n'est <u>pas une expertise</u>.</p></details>`;
}

if (typeof module !== "undefined") module.exports = { indexDpes, resetValeurVerte, groupeEtiq, etiquetteVente, matchDpeVente, valeurVerte, vvModele, vvMco, vvEcartEnsemble, vvModeleMotif, vvModeleDiagnostic, vvModeleHtml, VV_MIN_N, VV_MOD_K, VV_MOD_BS_MAX };
