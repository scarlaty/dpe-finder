// Validation de formulaires, commune à toute l'application : message court sous chaque champ en erreur (aria-invalid +
// aria-describedby), résumé visible près du bouton de validation (role="alert"), focus sur le premier champ en erreur,
// effacement de l'erreur d'un champ dès qu'on le corrige. Aucune alerte native. Les fonctions pures (formResumeTexte,
// formCommuneErreur, formMontantOk) sont testées dans tests/formulaires.test.js.

// Texte du résumé : le message lui-même s'il n'y a qu'une erreur, sinon la liste des champs à corriger.
function formResumeTexte(erreurs) {
  const l = (erreurs || []).filter(e => e && e.message);
  if (!l.length) return "";
  if (l.length === 1) return l[0].message;
  return `${l.length} champs à corriger : ${l.map(e => e.libelle || e.message).join(" ; ")}.`;
}

// Champ « commune » (Investir, Commune) : message ou "" si rien à signaler.
// { texte : saisie, resolue : commune choisie, enAttente : arrondissement à choisir, touche : le champ a été modifié }
function formCommuneErreur({ texte, resolue, enAttente, touche }) {
  if (resolue || enAttente) return "";
  if (String(texte ?? "").trim()) return "Choisissez une commune dans la liste des propositions.";
  return touche ? "Indiquez une commune ou un code postal." : "";
}

// Nombre saisi (virgule ou point décimal, espaces et symboles € ou % tolérés) : valeur, ou null si illisible.
function formMontantOk(s) {
  const t = String(s ?? "").replace(/[\s  ]/g, "").replace(/(?:m²|m2|€|euros?|eur|%)+$/i, ""); // « 245k » reste refusé
  return /^\d+(?:[.,]\d+)?$/.test(t) ? Number(t.replace(",", ".")) : null;
}

// ---- DOM ----
const formEl = c => typeof c === "string" ? document.getElementById(c) : c;
const formRacine = el => el.closest("form, .panel") || document;

function formJeton(el, id, ajouter) {
  const l = (el.getAttribute("aria-describedby") || "").split(/\s+/).filter(x => x && x !== id);
  if (ajouter) l.push(id);
  if (l.length) el.setAttribute("aria-describedby", l.join(" ")); else el.removeAttribute("aria-describedby");
}

function formResumeEffacer(r) {
  if (!r) return;
  if (r.dataset.formTexte && r.textContent === r.dataset.formTexte) r.textContent = ""; // un message ultérieur d'une autre origine reste
  delete r.dataset.formTexte;
  r.classList.remove("form-resume");
  if (r.dataset.formRole !== undefined) { // role d'origine restauré (status pour #estMsg, aucun pour un résumé créé ici)
    if (r.dataset.formRole) r.setAttribute("role", r.dataset.formRole); else r.removeAttribute("role");
    delete r.dataset.formRole;
  }
}

// Résumé visible près du bouton de validation. resume : élément ou id ; sinon [data-resume] du formulaire, sinon créé avant le bouton.
function formResume(racine, texte, resume) {
  let r = formEl(resume) || racine.querySelector("[data-resume]");
  if (!r) {
    r = document.createElement("p"); r.setAttribute("data-resume", "");
    const b = racine.querySelector("button[type=submit], button:not([type])");
    if (b && b.parentNode) b.parentNode.insertBefore(r, b); else racine.appendChild(r);
  }
  if (racine._formResume && racine._formResume !== r) formResumeEffacer(racine._formResume);
  racine._formResume = r;
  if (r.dataset.formRole === undefined) r.dataset.formRole = r.getAttribute("role") || "";
  r.textContent = texte; r.dataset.formTexte = texte;
  r.setAttribute("role", "alert"); r.classList.add("form-resume");
  return r;
}

// Message (ou effacement si message vide) d'UN champ, sans résumé ni focus : utilisé aussi pour les validations au blur.
function formErreurChamp(champ, message) {
  const el = formEl(champ);
  if (!el || !el.id) return;
  const id = el.id + "-err";
  let m = document.getElementById(id);
  if (!message) {
    if (m) m.remove();
    el.removeAttribute("aria-invalid"); formJeton(el, id, false);
    return;
  }
  if (!m) {
    m = document.createElement("p"); m.id = id; m.className = "champ-err-msg";
    const ancre = el.closest(".srcombo, .estcombo, .inv-ac, .comac") || el;
    ancre.insertAdjacentElement("afterend", m);
  }
  m.textContent = message;
  el.setAttribute("aria-invalid", "true"); formJeton(el, id, true);
  if (!el._formEfface) { // capture : avant les gestionnaires propres du champ (ex. validation du prix à la frappe)
    el._formEfface = true;
    const efface = () => {
      if (!document.getElementById(id)) return;
      formErreurChamp(el, null);
      const racine = formRacine(el);
      const reste = [...racine.querySelectorAll(".champ-err-msg")], r = el._formResume;
      if (!reste.length) formResumeEffacer(r);
      else if (r && r.dataset.formTexte === r.textContent) { // résumé à jour des champs encore en erreur
        const t = formResumeTexte(reste.map(m => { const c = document.getElementById(m.id.replace(/-err$/, "")), lab = c && document.querySelector(`label[for="${c.id}"]`);
          return { message: m.textContent, libelle: lab ? lab.textContent.replace(/\s*\*$/, "").trim() : m.textContent }; }));
        r.textContent = t; r.dataset.formTexte = t;
      }
    };
    el.addEventListener("input", efface, true);
    el.addEventListener("change", efface, true);
  }
}

function formEffacerErreurs(racine) {
  racine = formEl(racine);
  if (!racine) return;
  for (const m of [...racine.querySelectorAll(".champ-err-msg")]) formErreurChamp(m.id.replace(/-err$/, ""), null);
  formResumeEffacer(racine._formResume);
}

function formFocus(el) {
  const d = el.closest("details"); if (d && !d.open) d.open = true;
  try { el.focus({ preventScroll: true }); } catch { /* champ non focalisable */ }
  const m = document.getElementById(el.id + "-err") || el, a = el.getBoundingClientRect(), b = m.getBoundingClientRect();
  const h = window.innerHeight || document.documentElement.clientHeight;
  if (a.top < 0 || b.bottom > h) el.scrollIntoView({ block: "center" });
}

// erreurs : [{ champ : élément ou id, message }]. opts : { resume : élément ou id du résumé, focus : false pour ne pas déplacer le focus }.
// Efface les erreurs précédentes de la racine (formulaire ou section), signale chaque champ, puis affiche le résumé et place le focus.
function formErreurs(racine, erreurs, opts = {}) {
  racine = formEl(racine);
  formEffacerErreurs(racine);
  const vues = new Set(), liste = [];
  for (const e of erreurs || []) {
    const el = formEl(e.champ);
    if (!el || vues.has(el)) continue;
    vues.add(el);
    const lab = el.id && document.querySelector(`label[for="${el.id}"]`);
    liste.push({ el, message: e.message, libelle: e.libelle || (lab ? lab.textContent.replace(/\s*\*$/, "").trim() : e.message) });
  }
  if (!liste.length) return;
  for (const e of liste) { formErreurChamp(e.el, e.message); e.el._formResume = null; }
  const r = formResume(racine, formResumeTexte(liste), opts.resume);
  for (const e of liste) e.el._formResume = r;
  if (opts.focus !== false) formFocus(liste[0].el);
}

if (typeof module !== "undefined") module.exports = { formResumeTexte, formCommuneErreur, formMontantOk, formErreurs, formEffacerErreurs, formErreurChamp };
