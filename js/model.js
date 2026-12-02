// model.js — Règles métier : trimestres, observations, notes libres, projets, notation.
import * as db from './db.js';
import { todayISO, fmtDay } from './ui.js';
import { forgetClassIn, coursContexte } from './planning.js';

export const CLASS_LEVELS = ['6e', '5e', '4e', '3e'];
export const LABEL = { neg: 'Comportement', pos: 'Aide / soutien / rangement' };
export const SHORT = { neg: 'Comportement', pos: 'Aide' };
// Motifs proposés par défaut à l'appui long. Modifiables dans les Réglages (réglage « motifs ») ;
// sans modification, ce sont ces listes qui s'appliquent.
export const MOTIFS = {
  neg: ['Bavardage', 'Téléphone', 'Hors tâche', 'Matériel oublié', 'Attitude'],
  pos: ['Aide un camarade', 'Rangement', 'Participation', 'Soutien'],
};
export function motifs(type) {
  const custom = db.getMeta('motifs');
  return custom && Array.isArray(custom[type]) ? custom[type] : MOTIFS[type];
}
export const motifsCustomized = () => db.getMeta('motifs') !== null;
export function setMotifs(type, list) {
  const next = { neg: motifs('neg'), pos: motifs('pos'), [type]: list };
  return db.commit(w => w.meta('motifs', next));
}
export const resetMotifs = () => db.commit(w => w.del('meta', 'motifs'));

// Besoins éducatifs particuliers, notés dans la fiche de l'élève.
export const BESOINS = [
  { key: 'PAP', label: 'Plan d’accompagnement personnalisé' },
  { key: 'PPS', label: 'Projet personnalisé de scolarisation' },
  { key: 'PPRE', label: 'Programme personnalisé de réussite éducative' },
  { key: 'GEVA-Sco', label: 'Guide d’évaluation des besoins de compensation en matière de scolarisation' },
  { key: 'PAI', label: 'Projet d’accueil individualisé' },
  { key: 'AESH', label: 'Accompagné par un AESH' },
  { key: 'ULIS', label: 'Dispositif ULIS' },
  { key: 'UPE2A', label: 'Élève allophone (UPE2A)' },
];
export const besoinsOf = s => (Array.isArray(s.besoins) ? BESOINS.map(b => b.key).filter(k => s.besoins.includes(k)) : []);
export function toggleBesoin(studentId, key) {
  return db.commit(w => w.update('students', studentId, s => {
    const cur = Array.isArray(s.besoins) ? s.besoins : [];
    return { besoins: cur.includes(key) ? cur.filter(k => k !== key) : [...cur, key] };
  }));
}
export const setAmenagements = (studentId, text) => db.commit(w => w.update('students', studentId, { amenagements: text }));
export const SECTIONS = [
  { key: 'SEGPA', label: 'SEGPA', tint: 'var(--t-segpa)' },
  { key: '6e', label: '6e', tint: 'var(--t-6e)' },
  { key: '5e', label: '5e', tint: 'var(--t-5e)' },
  { key: '4e', label: '4e', tint: 'var(--t-4e)' },
  { key: '3e', label: '3e', tint: 'var(--t-3e)' },
];
export const sectionOf = c => (c.segpa ? 'SEGPA' : c.level);

const collator = new Intl.Collator('fr', { sensitivity: 'base', numeric: true });
export const cmp = (a, b) => collator.compare(a || '', b || '');

// ---------- Année scolaire et trimestres ----------
export function schoolYearFor(d = new Date()) {
  const y = d.getFullYear();
  return d.getMonth() >= 7 ? `${y}–${y + 1}` : `${y - 1}–${y}`;
}
export const schoolYear = () => db.getMeta('schoolYear', schoolYearFor());
export const trimester = () => db.getMeta('trimester', 1);

export function ensureMeta() {
  if (db.getMeta('schoolYear') !== null) return;
  db.commit(w => {
    w.meta('schoolYear', schoolYearFor());
    w.meta('trimester', 1);
    w.meta('trimesterStarts', { 1: todayISO() });
  }, { track: false, oldest: true }); // valeurs par défaut : celles d'un autre appareil synchronisé l'emportent
}

// Clôt le trimestre en cours : les compteurs repartent à zéro, l'historique est conservé.
export function nextTrimester() {
  const t = trimester();
  if (t >= 3) return null;
  const starts = { ...db.getMeta('trimesterStarts', {}) };
  starts[t + 1] = todayISO();
  return db.commit(w => { w.meta('trimester', t + 1); w.meta('trimesterStarts', starts); });
}

// ---------- Classes et élèves ----------
const sectionIndex = c => SECTIONS.findIndex(s => s.key === sectionOf(c));
export const classes = () => db.all('classes')
  .sort((a, b) => (sectionIndex(a) - sectionIndex(b)) || (CLASS_LEVELS.indexOf(a.level) - CLASS_LEVELS.indexOf(b.level)) || cmp(a.name, b.name));
// ---------- Départs et arrivées en cours d'année (1.33.0) ----------
// Un élève qui quitte la classe n'est pas supprimé : students.departDate (AAAA-MM-JJ) et departTrimester.
// Il disparaît tout de suite du trombinoscope, de l'appel, du plan de classe et des groupes (studentsNow), mais reste
// dans les listes de SON dernier trimestre (Bulletins, Notes, Suivi PP, exports) jusqu'à la fin de celui-ci, puis
// n'apparaît plus qu'en consultant ce trimestre-là. Un élève arrivé en cours d'année (arriveDate, arriveTrimester)
// n'apparaît pas dans les trimestres précédant son arrivée.
// Trimestre d'une date d'après les débuts enregistrés ({ 1:…, 2:…, 3:… }), sans dépasser le trimestre en cours.
export function trimesterOfDate(date, starts = {}, current = 3) {
  let t = 1;
  for (const k of [2, 3]) if (starts[k] && date >= starts[k]) t = k;
  return Math.max(1, Math.min(t, current));
}
export const inTrimester = (s, t) => !(s.departTrimester && s.departTrimester < t) && !(s.arriveTrimester && s.arriveTrimester > t);
export const hasLeft = s => !!s.departTrimester;
// Parti ou arrivé pendant le trimestre t (présence partielle proposée dans les Bulletins).
export const movedDuring = (s, t) => s.departTrimester === t || (s.arriveTrimester === t && t > 1);
const byName = (a, b) => cmp(a.nom, b.nom) || cmp(a.prenom, b.prenom);
// Élèves concernés par le trimestre t (par défaut celui en cours), partis pendant ce trimestre compris.
export const studentsOf = (classId, t = trimester()) =>
  db.where('students', s => s.classId === classId && inTrimester(s, t)).sort(byName);
// Élèves présents dans la classe aujourd'hui (sans les partis).
export const studentsNow = classId => db.where('students', s => s.classId === classId && !hasLeft(s)).sort(byName);
// Tous les élèves de la classe, partis compris (fiche de la classe).
export const allStudentsOf = classId => db.where('students', s => s.classId === classId).sort(byName);
export const departInfo = (date = todayISO()) => ({ departDate: date, departTrimester: trimesterOfDate(date, db.getMeta('trimesterStarts', {}) || {}, trimester()) });
export const arriveInfo = (date = todayISO()) => ({ arriveDate: date, arriveTrimester: trimesterOfDate(date, db.getMeta('trimesterStarts', {}) || {}, trimester()) });
export const departLabel = s => (s.departDate ? 'Parti·e le ' + fmtDay(s.departDate) : '');
export const arriveLabel = s => (s.arriveDate ? 'Arrivé·e le ' + fmtDay(s.arriveDate) : '');
export const shortName = s => (s.prenom || '?') + (s.nom ? ' ' + s.nom.charAt(0) + '.' : '');
export const fullName = s => [s.prenom, s.nom].filter(Boolean).join(' ');

// ---------- Projets, assignations, séances ----------
export const assignmentsOf = classId => db.where('assignments', a => a.classId === classId);
export const seancesOf = assignmentId =>
  db.where('seances', s => s.assignmentId === assignmentId).sort((a, b) => a.n - b.n);

function lastActivity(a) {
  const ss = seancesOf(a.id);
  const last = ss[ss.length - 1];
  return last ? last.date + ' ' + String(last.updatedAt).padStart(15, '0') : '0000 ' + String(a.updatedAt).padStart(15, '0');
}
// Projets en cours d'une classe, le plus récemment actif en premier.
export function activeAssignments(classId) {
  return assignmentsOf(classId).filter(a => a.status === 'cours')
    .sort((a, b) => lastActivity(b).localeCompare(lastActivity(a)));
}

// Projet choisi dans l'en-tête des onglets (mémorisé par classe, partagé entre Projet, Groupes et Notes).
const chosen = {};
export function chooseAssignment(classId, aid) { chosen[classId] = aid; }
const STATUS_ORDER = ['cours', 'avenir', 'fini'];
export function selectableAssignments(classId, statuses) {
  const act = activeAssignments(classId);
  return assignmentsOf(classId).filter(a => statuses.includes(a.status) && db.get('projects', a.projectId))
    .sort((a, b) => STATUS_ORDER.indexOf(a.status) - STATUS_ORDER.indexOf(b.status)
      || (a.status === 'cours' ? act.indexOf(a) - act.indexOf(b) : (b.endedAt || '').localeCompare(a.endedAt || '')));
}
export function chosenAssignment(classId, statuses = STATUS_ORDER) {
  const list = selectableAssignments(classId, statuses);
  return list.find(a => a.id === chosen[classId]) || list[0] || null;
}

export function progress(a) {
  const p = db.get('projects', a.projectId);
  return { cur: seancesOf(a.id).length, total: p ? p.nSeances : 0 };
}

// Séance à laquelle rattacher une observation : celle du projet en cours le plus récemment actif.
export function seanceContext(classId) {
  for (const a of activeAssignments(classId)) {
    const ss = seancesOf(a.id);
    if (!ss.length) continue;
    const p = db.get('projects', a.projectId);
    const last = ss[ss.length - 1];
    return { assignmentId: a.id, n: last.n, seanceId: last.id, date: last.date, label: 'Séance ' + last.n + (p ? ' · ' + p.title : '') };
  }
  return null;
}

// Groupe de l'élève dans le projet en cours de sa classe.
export function studentGroupInfo(student) {
  const act = activeAssignments(student.classId);
  for (const a of act) {
    const g = db.all('groups').find(x => x.assignmentId === a.id && x.members.includes(student.id));
    if (g) {
      const p = db.get('projects', a.projectId);
      return { code: g.code, project: p ? p.title : '' };
    }
  }
  if (act.length) {
    const p = db.get('projects', act[0].projectId);
    return { code: null, project: p ? p.title : '' };
  }
  return null;
}

// ---------- Observations ----------
export function countsByStudent(classId, t = trimester()) {
  const m = new Map();
  for (const o of db.all('observations')) {
    if (o.classId !== classId || o.trimester !== t) continue;
    const c = m.get(o.studentId) || { neg: 0, pos: 0 };
    c[o.type]++;
    m.set(o.studentId, c);
  }
  return m;
}
export function countsOf(studentId, t) {
  const c = { neg: 0, pos: 0 };
  for (const o of db.all('observations')) if (o.studentId === studentId && o.trimester === t) c[o.type]++;
  return c;
}
export const observationsOf = studentId =>
  db.where('observations', o => o.studentId === studentId).sort((a, b) => b.at.localeCompare(a.at));

export function addObservation(student, type, motif = '', origin = 'tap') {
  const ctx = origin === 'tap' ? seanceContext(student.classId) : null;
  const undo = db.commit(w => {
    w.put('observations', {
      studentId: student.id, classId: student.classId, type, motif,
      at: new Date().toISOString(), trimester: trimester(), origin,
      assignmentId: ctx ? ctx.assignmentId : null, seanceN: ctx ? ctx.n : null,
      seanceLabel: origin === 'tap' ? (ctx ? ctx.label : '') : 'Correction',
    });
  });
  return undo;
}

// « − » dans le détail : retire la dernière observation de ce type du trimestre en cours.
export function removeLastObservation(studentId, type) {
  const t = trimester();
  const last = observationsOf(studentId).find(o => o.type === type && o.trimester === t);
  if (!last) return null;
  return { removed: last, undo: db.commit(w => w.del('observations', last.id)) };
}
export const deleteObservation = id => db.commit(w => w.del('observations', id));
export function swapObservation(id) {
  return db.commit(w => w.update('observations', id, o => ({ type: o.type === 'neg' ? 'pos' : 'neg', motif: '' })));
}
export function obsTitle(o) { return o.motif ? LABEL[o.type] + ' — ' + o.motif : LABEL[o.type]; }
export function obsSub(o) { return fmtDay(o.at) + (o.seanceLabel ? ' · ' + o.seanceLabel : ''); }

// ---------- Absences (appel) ----------
export const absencesOf = studentId =>
  db.where('absences', a => a.studentId === studentId).sort((a, b) => b.date.localeCompare(a.date) || b.at.localeCompare(a.at));
// Chaque appel est enregistré. Avec l'emploi du temps, un appel est rattaché à un cours (appel.coursId) :
// l'appel « en cours » d'une classe est celui du cours en contexte (touché dans le planning, en cours, ou prochain
// de la journée). Sans cours, c'est le dernier appel de la journée (appel hors planning).
export const appelsToday = classId =>
  db.where('appels', x => x.classId === classId && x.date === todayISO()).sort((a, b) => a.at.localeCompare(b.at));
export const appelOfCours = coursId => db.all('appels').find(a => a.coursId === coursId) || null;
export const seanceOfCours = coursId => db.all('seances').find(s => s.coursId === coursId) || null;
export function currentAppel(classId) {
  const k = coursContexte(classId);
  if (k) {
    const ap = appelOfCours(k.id);
    if (ap) return ap;
    if (k.date !== todayISO()) return null;
  }
  // Appels du jour sans cours (hors planning, ou faits avant l'import de l'emploi du temps).
  const l = appelsToday(classId).filter(a => !a.coursId);
  return l[l.length - 1] || null;
}
// Contexte « séance » d'une séance (pour rattacher appel et observations).
export function ctxOfSeance(s) {
  const a = db.get('assignments', s.assignmentId);
  const p = a && db.get('projects', a.projectId);
  return { assignmentId: s.assignmentId, n: s.n, seanceId: s.id, date: s.date, label: 'Séance ' + s.n + (p ? ' · ' + p.title : '') };
}
// Séance du projet en cours créée aujourd'hui (ou null).
export function todaySeance(classId) {
  const ctx = seanceContext(classId);
  return ctx && ctx.date === todayISO() ? ctx : null;
}
// cours (facultatif) : cours du planning auquel l'appel est rattaché (sa date devient celle de l'appel).
export function createAppel(classId, ctx, cours = null) {
  let appel;
  const date = cours ? cours.date : todayISO();
  const n = db.where('appels', x => x.classId === classId && x.date === date).length + 1;
  const act = activeAssignments(classId)[0];
  const undo = db.commit(w => {
    appel = w.put('appels', {
      classId, date, at: new Date().toISOString(), n, coursId: cours ? cours.id : null,
      assignmentId: ctx ? ctx.assignmentId : act ? act.id : null, seanceId: ctx ? ctx.seanceId : null,
      seanceN: ctx ? ctx.n : null, label: ctx ? ctx.label : cours ? 'cours de ' + cours.debut : '',
    });
  });
  return { appel, undo };
}
// « Je recommence » : efface les absences et les retards notés à cet appel.
export function resetAppel(appel) {
  return db.commit(w => { for (const s of ['absences', 'retards']) for (const a of db.where(s, x => x.appelId === appel.id)) w.del(s, a.id); });
}
export const appelTitle = ap => (ap && ap.label ? 'Appel · ' + ap.label : 'Appel du ' + fmtDay(todayISO()) + (ap && ap.n > 1 ? ' (cours ' + ap.n + ')' : ''));
// Élèves absents à l'appel en cours.
export function absentNow(classId) {
  const ap = currentAppel(classId);
  if (!ap) return new Set();
  return new Set(db.where('absences', a => a.appelId === ap.id).map(a => a.studentId));
}
export function absenceCount(studentId, t) {
  return db.where('absences', a => a.studentId === studentId && (t == null || a.trimester === t)).length;
}
export const deleteAbsence = id => db.commit(w => w.del('absences', id));

// ---------- Retards ----------
// Un retard est rattaché à l'appel en cours s'il y en a un, sinon simplement au jour.
export const retardsOf = studentId =>
  db.where('retards', r => r.studentId === studentId).sort((a, b) => b.date.localeCompare(a.date) || b.at.localeCompare(a.at));
export function retardCount(studentId, t) {
  return db.where('retards', r => r.studentId === studentId && (t == null || r.trimester === t)).length;
}
const isCurrentRetard = (r, ap) => (ap ? r.appelId === ap.id : r.date === todayISO() && !r.appelId);
export function currentRetard(student) {
  const ap = currentAppel(student.classId);
  return db.all('retards').find(r => r.studentId === student.id && isCurrentRetard(r, ap)) || null;
}
// Élèves en retard au cours actuel (appel en cours, ou journée sans appel).
export function retardNow(classId) {
  const ap = currentAppel(classId);
  return new Set(db.where('retards', r => r.classId === classId && isCurrentRetard(r, ap)).map(r => r.studentId));
}
// Place l'élève « present », « absent » ou « retard » pour le cours actuel, en une seule action annulable.
// Un élève arrivé en retard n'est plus compté absent.
export function setPresence(student, state) {
  const ap = currentAppel(student.classId);
  const abs = ap ? db.all('absences').find(a => a.studentId === student.id && a.appelId === ap.id) : null;
  const ret = currentRetard(student);
  const ctx = ap ? null : seanceContext(student.classId);
  return db.commit(w => {
    if (abs && state !== 'absent') w.del('absences', abs.id);
    if (ret && state !== 'retard') w.del('retards', ret.id);
    const base = { studentId: student.id, classId: student.classId, at: new Date().toISOString(), trimester: trimester() };
    if (state === 'absent' && !abs && ap) {
      w.put('absences', { ...base, appelId: ap.id, date: ap.date, assignmentId: ap.assignmentId, seanceId: ap.seanceId, seanceN: ap.seanceN, seanceLabel: ap.label });
    }
    if (state === 'retard' && !ret) {
      w.put('retards', ap
        ? { ...base, appelId: ap.id, date: ap.date, assignmentId: ap.assignmentId, seanceId: ap.seanceId, seanceN: ap.seanceN, seanceLabel: ap.label }
        : { ...base, appelId: null, date: todayISO(), assignmentId: ctx && ctx.date === todayISO() ? ctx.assignmentId : null,
          seanceId: ctx && ctx.date === todayISO() ? ctx.seanceId : null, seanceN: ctx && ctx.date === todayISO() ? ctx.n : null,
          seanceLabel: ctx && ctx.date === todayISO() ? ctx.label : '' });
    }
  });
}
export function presenceOf(student) {
  if (currentRetard(student)) return 'retard';
  return absentNow(student.classId).has(student.id) ? 'absent' : 'present';
}
export const deleteRetard = id => db.commit(w => w.del('retards', id));
// Séances d'un projet manquées par un élève (pour l'ajustement « Absent » dans les notes).
export const absencesInAssignment = (aid, sid) =>
  db.where('absences', a => a.assignmentId === aid && a.studentId === sid).sort((a, b) => a.date.localeCompare(b.date));

// ---------- Notes libres ----------
export const notesOf = (studentId,{archived=false}={}) =>
  db.where('notes', n => n.studentId === studentId && !!n.archivedAt===archived).sort((a, b) => b.at.localeCompare(a.at));
export const addNote = (studentId, text) => db.commit(w => w.put('notes', { studentId, text, at: new Date().toISOString() }));
export const updateNote = (id, text) => db.commit(w => w.update('notes', id, { text }));
export const deleteNote = id => db.commit(w => w.del('notes', id));

// ---------- Projets : définitions ----------
export const projects = () => db.all('projects').sort((a, b) => cmp(a.title, b.title));
export const assignmentsOfProject = projectId => db.where('assignments', a => a.projectId === projectId);
export const STATUS = { cours: 'En cours', avenir: 'À venir', fini: 'Terminé · archivé' };

export function duplicateProject(p) {
  let copy;
  const undo = db.commit(w => {
    copy = w.put('projects', {
      title: p.title + ' (copie)', desc: p.desc, nSeances: p.nSeances, materiel: p.materiel ? JSON.parse(JSON.stringify(p.materiel)) : undefined,
      criteria: p.criteria.map(c => ({ ...c, id: db.uid() })),
    });
  });
  return { copy, undo };
}

// ---------- Séances d'un projet dans une classe ----------
// { date, coursId } : séance créée depuis un cours du planning (reliée à ce cours).
export function newSeance(a, { date = todayISO(), coursId = null } = {}) {
  const ss = seancesOf(a.id);
  let rec;
  const undo = db.commit(w => {
    if (a.status !== 'cours') w.update('assignments', a.id, { status: 'cours', endedAt: null });
    rec = w.put('seances', { assignmentId: a.id, n: ss.length + 1, date, text: '', ...(coursId ? { coursId } : {}) });
  });
  return { seance: rec, undo };
}
export function updateSeance(id, patch) { return db.commit(w => w.update('seances', id, patch)); }

// Suppression d'une séance (créée par erreur). Rien d'autre n'est effacé :
// - observations, appels, absences, retards de cette séance : gardés, détachés (plus de numéro de séance) ;
// - séances suivantes renumérotées (n − 1), ainsi que les numéros et libellés « Séance n · … » qui les citent.
// Renvoie { undo, n }.
export function deleteSeance(seanceId) {
  const s = db.get('seances', seanceId);
  if (!s) return null;
  const aid = s.assignmentId, n = s.n;
  const relabel = (label, k) => (label || '').replace(/^Séance \d+/, 'Séance ' + k);
  const undo = db.commit(w => {
    for (const x of seancesOf(aid)) if (x.n > n) w.update('seances', x.id, { n: x.n - 1 });
    for (const st of ['observations', 'absences', 'retards']) {
      for (const r of db.where(st, x => x.assignmentId === aid && x.seanceN != null && x.seanceN >= n)) {
        if (r.seanceN === n) w.update(st, r.id, { seanceN: null, seanceId: null, seanceLabel: '' });
        else w.update(st, r.id, { seanceN: r.seanceN - 1, seanceLabel: relabel(r.seanceLabel, r.seanceN - 1) });
      }
    }
    for (const r of db.where('appels', x => x.assignmentId === aid && x.seanceN != null && x.seanceN >= n)) {
      if (r.seanceN === n) w.update('appels', r.id, { seanceN: null, seanceId: null, label: r.coursId ? 'cours du ' + fmtDay(r.date) : '' });
      else w.update('appels', r.id, { seanceN: r.seanceN - 1, label: relabel(r.label, r.seanceN - 1) });
    }
    for (const r of db.where('groupChanges', x => x.assignmentId === aid && x.seanceN > n)) w.update('groupChanges', r.id, { seanceN: r.seanceN - 1 });
    w.del('seances', s.id);
  });
  return { undo, n };
}
export function finishAssignment(a) { return db.commit(w => w.update('assignments', a.id, { status: 'fini', endedAt: todayISO() })); }
export function reopenAssignment(a) { return db.commit(w => w.update('assignments', a.id, { status: 'cours', endedAt: null })); }

// Suppression complète d'une assignation (projet retiré d'une classe) et de tout ce qui en dépend.
export function deleteAssignmentIn(w, aid) {
  for (const s of ['seances', 'groups', 'evals', 'groupChanges']) for (const r of db.where(s, x => x.assignmentId === aid)) w.del(s, r.id);
  for (const o of db.where('observations', x => x.assignmentId === aid)) w.update('observations', o.id, { assignmentId: null });
  for (const s of ['absences', 'retards', 'appels']) for (const o of db.where(s, x => x.assignmentId === aid)) w.update(s, o.id, { assignmentId: null });
  w.del('assignments', aid);
}
// Suppression complète d'un élève : observations, notes, photo, place dans les groupes.
export function deleteStudentIn(w, sid) {
  const s = db.get('students', sid);
  if (!s) return;
  for (const r of db.where('ppRecords', x => x.studentId === sid)) {
    if (r.blobId) w.del('photos', r.blobId);
    w.del('ppRecords', r.id);
  }
  for (const ev of db.where('evenements', x => x.studentId === sid)) w.update('evenements', ev.id, { studentId: undefined });
  for (const st of ['observations', 'notes', 'evals', 'groupChanges', 'absences', 'retards', 'bulletins', 'conseil']) for (const r of db.where(st, x => x.studentId === sid)) w.del(st, r.id);
  for (const g of db.where('groups', x => x.members.includes(sid))) w.update('groups', g.id, { members: g.members.filter(m => m !== sid) });
  if (s.photoId) w.del('photos', s.photoId);
  w.del('students', sid);
}

// Suppression d'une classe : élèves (photos, observations, notes) et projets associés (séances, groupes, notes).
export function deleteClassIn(w, classId) {
  for (const r of db.where('ppRecords', x => x.classId === classId && !x.studentId)) {
    if (r.blobId) w.del('photos', r.blobId);
    w.del('ppRecords', r.id);
  }
  for (const s of db.where('students', x => x.classId === classId)) deleteStudentIn(w, s.id);
  for (const a of db.where('assignments', x => x.classId === classId)) deleteAssignmentIn(w, a.id);
  for (const s of ['observations', 'absences', 'retards', 'appels', 'conseil']) for (const o of db.where(s, x => x.classId === classId)) w.del(s, o.id);
  forgetClassIn(w, classId);
  w.del('classes', classId);
}
export const deleteClass = classId => db.commit(w => deleteClassIn(w, classId));
// Suppression d'un projet : sa définition et, dans chaque classe, ses séances, groupes et évaluations.
export function deleteProject(projectId) {
  return db.commit(w => {
    for (const a of db.where('assignments', x => x.projectId === projectId)) deleteAssignmentIn(w, a.id);
    w.del('projects', projectId);
  });
}

// ---------- Résultats (niveaux par élève, ajustements compris) ----------
export const groupsOf = aid => db.where('groups', g => g.assignmentId === aid).sort((a, b) => cmp(a.code, b.code));
export const evalOf = (aid, sid) => db.all('evals').find(e => e.assignmentId === aid && e.studentId === sid);
// Niveaux d'un élève : ceux de son groupe, remplacés par ceux gardés d'un ancien groupe, puis par ses ajustements.
export function studentLevels(aid, sid) {
  const g = db.all('groups').find(x => x.assignmentId === aid && x.members.includes(sid));
  const e = evalOf(aid, sid);
  return { ...(g ? g.levels : {}), ...(e ? e.carried : {}), ...(e ? e.adj : {}) };
}
export function results(a) {
  const p = db.get('projects', a.projectId);
  const crit = p ? p.criteria : [];
  const groups = groupsOf(a.id).map(g => {
    const r = computeNote(g.levels, crit);
    return { code: g.code, members: g.members.map(id => db.get('students', id)).filter(Boolean), ...r };
  });
  const indiv = studentsOf(a.classId)
    .filter(s => db.all('groups').some(g => g.assignmentId === a.id && g.members.includes(s.id)) || evalOf(a.id, s.id))
    .map(s => computeNote(studentLevels(a.id, s.id), crit)).filter(r => r.complete);
  const avg = indiv.length ? indiv.reduce((t, r) => t + r.n, 0) / indiv.length : null;
  return { groups, avg, nComplete: indiv.length };
}

// ---------- Groupes ----------
export const groupOfStudent = (aid, sid) => db.all('groups').find(g => g.assignmentId === aid && g.members.includes(sid));
export function nextGroupCode(aid) {
  const nums = groupsOf(aid).map(g => parseInt(g.code.replace(/\D/g, ''), 10) || 0);
  return 'G' + String(Math.max(0, ...nums) + 1).padStart(2, '0');
}
export const groupChangesOf = aid => db.where('groupChanges', c => c.assignmentId === aid).sort((a, b) => b.at.localeCompare(a.at));

// Place des élèves dans un groupe (targetId), les retire de leur groupe (targetId = null),
// ou crée un nouveau groupe (createNew). Un élève qui quitte un groupe garde les niveaux déjà
// obtenus (« carried ») et prendra ceux de son nouveau groupe pour les critères restants.
export function moveStudents(a, sids, targetId, createNew = false) {
  let created = null;
  const undo = db.commit(w => {
    if (createNew) created = w.put('groups', { assignmentId: a.id, code: nextGroupCode(a.id), members: [], comment: '', levels: {} });
    const targetGid = created ? created.id : targetId;
    const grading = groupsOf(a.id).some(g => Object.values(g.levels || {}).some(v => v != null));
    const n = seancesOf(a.id).length;
    for (const sid of sids) {
      const from = groupOfStudent(a.id, sid);
      if (from && from.id === targetGid) continue;
      if (!from && !targetGid) continue;
      if (from) {
        w.update('groups', from.id, g => ({ members: g.members.filter(m => m !== sid) }));
        const filled = Object.fromEntries(Object.entries(from.levels || {}).filter(([, v]) => v != null));
        if (Object.keys(filled).length) {
          const e = evalOf(a.id, sid);
          const carried = { ...filled, ...(e ? e.carried : {}) };
          if (e) w.update('evals', e.id, { carried });
          else w.put('evals', { assignmentId: a.id, studentId: sid, carried, adj: {}, motif: '', precision: '' });
        }
      }
      if (targetGid) w.update('groups', targetGid, g => ({ members: [...g.members, sid] }));
      // Pendant la constitution des groupes (aucune note encore), on ne trace que les changements d'un groupe à un autre.
      if (from || grading) {
        const to = targetGid ? db.get('groups', targetGid) : null;
        w.put('groupChanges', { assignmentId: a.id, studentId: sid, from: from ? from.code : null, to: to ? to.code : null, at: new Date().toISOString(), seanceN: n });
      }
    }
  });
  return { undo, created };
}
export function deleteGroup(gid) { return db.commit(w => w.del('groups', gid)); }

// ---------- Évaluations ----------
export function setGroupLevel(gid, critId, v) {
  return db.commit(w => w.update('groups', gid, g => {
    const levels = { ...g.levels };
    if (v == null) delete levels[critId]; else levels[critId] = v;
    return { levels };
  }));
}
export const setGroupComment = (gid, comment) => db.commit(w => w.update('groups', gid, { comment }));
// Niveau de référence d'un élève pour un critère (avant ajustement) : acquis d'un ancien groupe, sinon celui de son groupe.
export function baseLevel(aid, sid, critId) {
  const e = evalOf(aid, sid);
  if (e && e.carried && e.carried[critId] != null) return { v: e.carried[critId], carried: true };
  const g = groupOfStudent(aid, sid);
  return { v: g && g.levels[critId] != null ? g.levels[critId] : null, carried: false };
}
export function setAdjustment(aid, sid, critId, v) {
  return db.commit(w => {
    const e = evalOf(aid, sid);
    const adj = { ...(e ? e.adj : {}) };
    if (v == null || v === baseLevel(aid, sid, critId).v) delete adj[critId]; else adj[critId] = v;
    const motif = e && e.motif ? e.motif : 'Absent';
    if (e) w.update('evals', e.id, { adj, motif });
    else w.put('evals', { assignmentId: aid, studentId: sid, carried: {}, adj, motif, precision: '' });
  });
}
export function setAdjustmentInfo(aid, sid, patch) {
  const e = evalOf(aid, sid);
  if (!e) return null;
  return db.commit(w => w.update('evals', e.id, patch));
}
export const hasAdjustment = (aid, sid) => { const e = evalOf(aid, sid); return !!(e && ((e.adj && Object.keys(e.adj).length) || (e.carried && Object.keys(e.carried).length))); };
export const ADJ_MOTIFS = ['Absent', 'N’a pas travaillé', 'Autre'];

// ---------- Notation par niveaux (chaque critère sur 4 pts) ----------
export const LEVELS = [
  { v: 1, name: 'Rouge', pronote: 'Non atteint', bg: '#f5a79f', fg: '#2b2d42' },
  { v: 2, name: 'Jaune', pronote: 'Partiellement atteint', bg: '#f7dc7c', fg: '#2b2d42' },
  { v: 3, name: 'Vert clair', pronote: 'Atteint', bg: '#c4e7a8', fg: '#2b2d42' },
  { v: 4, name: 'Vert foncé', pronote: 'Dépassé', bg: '#5aa56a', fg: '#10251a' },
];
// Note /20 = moyenne des niveaux renseignés × 5. « complete » si tous les critères sont notés.
export function computeNote(levels, criteria) {
  const filled = criteria.filter(c => levels[c.id] != null);
  if (!filled.length) return { n: null, complete: false, filled: 0, total: criteria.length };
  const n = filled.reduce((s, c) => s + levels[c.id], 0) / filled.length * 5;
  return { n, complete: filled.length === criteria.length, filled: filled.length, total: criteria.length };
}
export function mention(n) {
  if (n == null) return '—';
  return n < 10 ? 'À approfondir' : n < 13 ? 'Satisfaisant' : n < 17 ? 'Bien' : 'Très bien';
}
export const f1 = n => (n == null ? '—' : (Math.round(n * 10) / 10).toString().replace('.', ','));

// ---------- Bilans d'étape (1.40.0) ----------
// Projet mené sur plusieurs trimestres : en fin de trimestre, on fige un bilan d'étape sur les critères déjà
// observables (démarche, organisation, coopération, étapes réalisées). La note d'étape ne bouge plus ensuite, même si
// l'onglet Notes change ; la note finale du projet reste celle de l'onglet Notes, au trimestre où il se termine.
// Données : assignments.bilans = { 'année:t': { year, trimester, at, criteria:[critId],
//   students:{ studentId: { levels:{ critId: 1..4 }, note } }, groups:{ groupId: { critId: 1..4 } } } }.
export const bilanKey = (year, t) => year + ':' + t;
export const bilanOf = (a, t, year = schoolYear()) => (a && a.bilans && a.bilans[bilanKey(year, t)]) || null;
// Bilans de l'année, du premier trimestre au dernier.
export const bilansOf = (a, year = schoolYear()) => Object.values((a && a.bilans) || {}).filter(b => b.year === year).sort((x, y) => x.trimester - y.trimester);
// Critères proposés par défaut : ceux qui ont déjà au moins un niveau dans un groupe ou un ajustement.
export function filledCriteria(criteria, levelsList) {
  return criteria.filter(c => levelsList.some(l => l && l[c.id] != null)).map(c => c.id);
}
// Règle pure (testée) : bilan figé à partir des niveaux actuels. students / groups : [{ id, levels }].
export function buildBilan({ year, trimester, criteria, chosen, students, groups = [], at = new Date().toISOString() }) {
  const crit = criteria.filter(c => chosen.includes(c.id));
  const pick = l => Object.fromEntries(crit.filter(c => l && l[c.id] != null).map(c => [c.id, l[c.id]]));
  const out = { year, trimester, at, criteria: crit.map(c => c.id), students: {}, groups: {} };
  for (const s of students) {
    const levels = pick(s.levels);
    if (Object.keys(levels).length) out.students[s.id] = { levels, note: computeNote(levels, crit).n };
  }
  for (const g of groups) { const levels = pick(g.levels); if (Object.keys(levels).length) out.groups[g.id] = levels; }
  return out;
}
export function saveBilan(a, t, chosen) {
  const p = db.get('projects', a.projectId), year = schoolYear();
  const b = buildBilan({ year, trimester: t, criteria: p ? p.criteria : [], chosen,
    students: studentsOf(a.classId, t).map(s => ({ id: s.id, levels: studentLevels(a.id, s.id) })),
    groups: groupsOf(a.id).map(g => ({ id: g.id, levels: g.levels })) });
  return db.commit(w => w.update('assignments', a.id, { bilans: { ...((db.get('assignments', a.id) || {}).bilans || {}), [bilanKey(year, t)]: b } }));
}
export function deleteBilan(a, t) {
  const bilans = { ...((db.get('assignments', a.id) || {}).bilans || {}) };
  delete bilans[bilanKey(schoolYear(), t)];
  return db.commit(w => w.update('assignments', a.id, { bilans }));
}
// Note d'étape de l'élève (null s'il n'a aucun niveau sur les critères du bilan).
export const bilanNote = (b, sid) => (b && b.students[sid] ? b.students[sid].note : null);
