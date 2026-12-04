// conseil.js — Données du conseil de classe (table « conseil »), synchronisées comme le reste du Carnet.
//   matieres|classId                         { type:'matieres', classId, list:[{ id, name }] }
//   classe|classId|t|subjectId               { type:'classe', classId, trimester, subjectId, text, fileName, importedAt, count }
//   avis|studentId|t|subjectId               { type:'avis', classId, studentId, trimester, subjectId, abs, ret, moy, pos, app }
//   eleve|studentId|t                        { type:'eleve', classId, studentId, trimester, globale, mention, mentionChoix:'oui'|'non'|'',
//                                              debat:'oui'|'', debatNote, mentionIA, mentionIADebat, notes }
//   export|classId|t                         { type:'export', classId, trimester, codes:{ E01: studentId } }
import * as db from './db.js';
import * as model from './model.js';
import { DEFAULT_SUBJECTS, average, hours } from './conseil-rules.js';

const S = 'conseil';
const id = (...parts) => parts.join('|');

export function subjects(classId) {
  const r = db.get(S, id('matieres', classId));
  return r ? r.list : DEFAULT_SUBJECTS;
}
function saveSubjects(classId, list) {
  return db.commit(w => w.put(S, { id: id('matieres', classId), type: 'matieres', classId, list }));
}
export function addSubject(classId, name) {
  name = String(name || '').trim();
  if (!name) throw new Error('Indiquez le nom de la matière.');
  const list = subjects(classId);
  if (list.some(s => s.name.toLocaleLowerCase('fr') === name.toLocaleLowerCase('fr'))) throw new Error('Cette matière existe déjà.');
  return saveSubjects(classId, [...list, { id: 'm-' + db.uid().slice(0, 8), name }]);
}
export function renameSubject(classId, subjectId, name) {
  name = String(name || '').trim();
  if (!name) throw new Error('Indiquez le nom de la matière.');
  return saveSubjects(classId, subjects(classId).map(s => (s.id === subjectId ? { ...s, name } : s)));
}
export function moveSubject(classId, subjectId, delta) {
  const list = [...subjects(classId)], i = list.findIndex(s => s.id === subjectId), j = i + delta;
  if (i < 0 || j < 0 || j >= list.length) return null;
  [list[i], list[j]] = [list[j], list[i]];
  return saveSubjects(classId, list);
}
// Retire la matière de la liste et efface ses avis et appréciations de classe (tous trimestres).
export function removeSubject(classId, subjectId) {
  const list = subjects(classId).filter(s => s.id !== subjectId);
  return db.commit(w => {
    w.put(S, { id: id('matieres', classId), type: 'matieres', classId, list });
    for (const r of db.where(S, x => x.classId === classId && x.subjectId === subjectId)) w.del(S, r.id);
  });
}
export const subjectHasData = (classId, subjectId) => db.where(S, x => x.classId === classId && x.subjectId === subjectId && (x.type === 'avis' || (x.type === 'classe' && x.text))).length > 0;

// ---------- Appréciation de classe d'une matière ----------
export const classInfo = (classId, t, subjectId) => db.get(S, id('classe', classId, t, subjectId)) || null;
export function setClassText(classId, t, subjectId, text) {
  const cur = classInfo(classId, t, subjectId);
  if ((cur?.text || '') === text) return null;
  return db.commit(w => w.put(S, { ...(cur || { id: id('classe', classId, t, subjectId), type: 'classe', classId, trimester: t, subjectId }), text }));
}

// ---------- Avis par élève ----------
export const avis = (studentId, t, subjectId) => db.get(S, id('avis', studentId, t, subjectId)) || null;
export const avisOfSubject = (classId, t, subjectId) => db.where(S, x => x.type === 'avis' && x.classId === classId && x.trimester === t && x.subjectId === subjectId);
export function setAvis(classId, studentId, t, subjectId, patch) {
  const cur = avis(studentId, t, subjectId);
  return db.commit(w => w.put(S, { ...(cur || { id: id('avis', studentId, t, subjectId), type: 'avis', classId, studentId, trimester: t, subjectId }), ...patch }));
}
// Enregistre un import. rows : [{ studentId, abs, ret, moy, pos, app }].
// replaceAll : efface d'abord tous les avis de la matière pour ce trimestre ; sinon (un groupe de plus),
// seuls les élèves présents dans le fichier sont ajoutés ou mis à jour.
// Chaque fichier importé est un groupe (son professeur, son appréciation sur le groupe) : imports[{ id, label, fileName, at, count, text }].
// teacher : nom et prénom du professeur de ce fichier. Une seule source par matière : classe.teacher tant qu'il n'y a
// qu'un groupe, puis le professeur de chaque groupe (imports[i].teacher) dès le deuxième.
export function saveImport(classId, t, subjectId, rows, fileName, { replaceAll = true, teacher = '' } = {}) {
  const cur = classInfo(classId, t, subjectId), at = new Date().toISOString();
  let groups = replaceAll ? [] : importsOf(cur).map(g => ({ ...g }));
  let classText = cur?.text || '', classTeacher = cur?.teacher || '';
  // Passage de un à deux groupes : l'appréciation et le professeur uniques deviennent ceux du premier groupe.
  if (groups.length === 1) {
    if (classText && !groups[0].text) { groups[0].text = classText; classText = ''; }
    if (!groups[0].teacher) groups[0].teacher = classTeacher;
  }
  teacher = String(teacher || '').trim();
  const entry = { id: 'g-' + db.uid().slice(0, 8), label: 'Groupe ' + (groups.length + 1), fileName: fileName || '', at, count: rows.length, text: '', teacher };
  groups = [...groups, entry];
  if (groups.length === 1) classTeacher = teacher || classTeacher;
  return db.commit(w => {
    if (replaceAll) for (const r of avisOfSubject(classId, t, subjectId)) w.del(S, r.id);
    for (const r of rows) {
      w.put(S, { id: id('avis', r.studentId, t, subjectId), type: 'avis', classId, studentId: r.studentId, trimester: t, subjectId, groupId: entry.id, teacher,
        abs: r.abs || '', ret: r.ret || '', moy: r.moy || '', pos: r.pos || '', app: r.app || '' });
    }
    w.put(S, { ...(cur || { id: id('classe', classId, t, subjectId), type: 'classe', classId, trimester: t, subjectId }),
      text: classText, teacher: classTeacher, fileName: fileName || '', importedAt: at, imports: groups });
  });
}
// Professeur de la matière (ou du groupe de l'élève quand la matière a plusieurs groupes).
// a : l'avis de l'élève, ou directement l'identifiant de son groupe. Le professeur noté sur le groupe l'emporte
// (il a pu être corrigé après l'import) ; sinon celui mémorisé sur l'avis au moment de l'import.
export function teacherFor(classId, t, subjectId, a) {
  const groupId = typeof a === 'string' ? a : a?.groupId;
  const info = classInfo(classId, t, subjectId), groups = importsOf(info);
  if (groups.length > 1) return groups.find(g => g.id === groupId)?.teacher || (typeof a === 'object' && a?.teacher) || '';
  return info?.teacher || (typeof a === 'object' && a?.teacher) || '';
}
// Groupe d'un avis quand la matière a plusieurs groupes ; null si l'avis n'est rattaché à aucun (import d'avant la 1.45.2).
export function groupOfAvis(classId, t, subjectId, a) {
  const groups = importsOf(classInfo(classId, t, subjectId));
  return groups.length > 1 ? groups.find(g => g.id === a?.groupId) || null : undefined;
}
// Avis sans groupe reconnu alors que la matière en a plusieurs.
export const avisSansGroupe = (classId, t, subjectId) => {
  const groups = importsOf(classInfo(classId, t, subjectId));
  return groups.length > 1 ? avisOfSubject(classId, t, subjectId).filter(r => !groups.some(g => g.id === r.groupId)) : [];
};
// Rattache à la main l'avis d'un élève à un groupe (et à son professeur).
export function setAvisGroup(studentId, t, subjectId, groupId) {
  const cur = avis(studentId, t, subjectId); if (!cur) return null;
  const g = importsOf(classInfo(cur.classId, t, subjectId)).find(x => x.id === groupId);
  return db.commit(w => w.put(S, { ...cur, groupId: g ? g.id : '', teacher: g?.teacher || cur.teacher || '' }));
}
export function setClassTeacher(classId, t, subjectId, teacher) {
  const cur = classInfo(classId, t, subjectId);
  if ((cur?.teacher || '') === teacher) return null;
  return db.commit(w => w.put(S, { ...(cur || { id: id('classe', classId, t, subjectId), type: 'classe', classId, trimester: t, subjectId, text: '' }), teacher }));
}
// Dernier professeur connu de la matière (autre trimestre) : proposé à l'import.
export function knownTeacher(classId, t, subjectId) {
  const own = teacherFor(classId, t, subjectId);
  if (own) return own;
  const other = db.where(S, x => x.type === 'classe' && x.classId === classId && x.subjectId === subjectId && x.teacher).sort((a, b) => b.trimester - a.trimester)[0];
  return other?.teacher || '';
}

// ---------- Appréciation générale de la classe (rédigée par le PP) ----------
export const generale = (classId, t) => db.get(S, id('generale', classId, t))?.text || '';
export function setGenerale(classId, t, text) {
  const cur = db.get(S, id('generale', classId, t));
  if ((cur?.text || '') === text) return null;
  return db.commit(w => w.put(S, { ...(cur || { id: id('generale', classId, t), type: 'generale', classId, trimester: t }), text }));
}
// Groupes importés pour la matière (un import d'avant la 1.45.1 devient « Groupe 1 »).
export const importsOf = info => (info?.imports || (info?.importedAt ? [{ fileName: info.fileName || '', at: info.importedAt, count: info.count || 0 }] : []))
  .map((g, i) => ({ id: g.id || 'g-' + i, label: g.label || 'Groupe ' + (i + 1), text: g.text || '', ...g }));
export const groupOf = (classId, t, subjectId, groupId) => importsOf(classInfo(classId, t, subjectId)).find(g => g.id === groupId) || null;
export function setGroup(classId, t, subjectId, groupId, patch) {
  const cur = classInfo(classId, t, subjectId); if (!cur) return null;
  const groups = importsOf(cur);
  const g = groups.find(x => x.id === groupId);
  if (!g || Object.keys(patch).every(k => (g[k] || '') === (patch[k] || ''))) return null;
  return db.commit(w => w.put(S, { ...cur, imports: groups.map(x => (x.id === groupId ? { ...x, ...patch } : x)) }));
}
// Retire un groupe : ses élèves (ceux dont l'avis vient de ce fichier) et son appréciation.
export function removeGroup(classId, t, subjectId, groupId) {
  const cur = classInfo(classId, t, subjectId); if (!cur) return null;
  let groups = importsOf(cur).filter(g => g.id !== groupId), text = cur.text || '', teacher = cur.teacher || '';
  // Plus qu'un groupe : son appréciation et son professeur redeviennent ceux de la classe.
  if (groups.length === 1) {
    if (groups[0].text) { text = [text, groups[0].text].filter(Boolean).join('\n'); groups = [{ ...groups[0], text: '' }]; }
    teacher = groups[0].teacher || teacher;
  }
  return db.commit(w => {
    for (const r of avisOfSubject(classId, t, subjectId)) if (r.groupId === groupId) w.del(S, r.id);
    w.put(S, { ...cur, text, teacher, imports: groups, ...(groups.length ? {} : { fileName: '', importedAt: null, count: 0 }) });
  });
}
// Nombre d'élèves dont l'avis vient actuellement de ce groupe (un élève réimporté dans un autre groupe en sort).
// Les groupes importés avec la 1.45.1 ne notaient pas leurs élèves : on affiche alors le nombre du fichier.
export function groupSize(classId, t, subjectId, groupId) {
  const own = avisOfSubject(classId, t, subjectId).filter(r => r.groupId === groupId).length;
  if (own || !/^g-\d+$/.test(groupId)) return own;
  return groupOf(classId, t, subjectId, groupId)?.count || 0;
}
export function clearImport(classId, t, subjectId) {
  return db.commit(w => {
    for (const r of avisOfSubject(classId, t, subjectId)) w.del(S, r.id);
    const cur = classInfo(classId, t, subjectId);
    if (cur) w.put(S, { ...cur, fileName: '', importedAt: null, count: 0, imports: [] });
  });
}

// ---------- Bilan de l'élève (appréciation globale, mention, notes du conseil) ----------
export const eleve = (studentId, t) => db.get(S, id('eleve', studentId, t)) || null;
export function setEleve(studentId, t, patch) {
  const s = db.get('students', studentId);
  if (!s) return null;
  const cur = eleve(studentId, t);
  if (cur && Object.keys(patch).every(k => (cur[k] || '') === (patch[k] || ''))) return null;
  return db.commit(w => w.put(S, { ...(cur || { id: id('eleve', studentId, t), type: 'eleve', classId: s.classId, studentId, trimester: t, globale: '', mention: '', notes: '' }), ...patch }));
}
// Plusieurs appréciations globales d'un coup (réponse de l'IA). items : [{ studentId, globale?, ia? }].
// globale absente : l'appréciation n'est pas touchée. ia : { mention, debat, raison } proposée par l'IA,
// gardée dans mentionIA ; elle devient la mention de l'élève si le professeur n'a encore rien décidé (ou si overwrite).
export function setGlobales(t, items, { overwrite = false } = {}) {
  return db.commit(w => {
    for (const { studentId, globale, ia } of items) {
      const s = db.get('students', studentId); if (!s) continue;
      const cur = eleve(studentId, t);
      const next = { ...(cur || { id: id('eleve', studentId, t), type: 'eleve', classId: s.classId, studentId, trimester: t, globale: '', mention: '', notes: '' }) };
      if (globale != null) next.globale = globale;
      if (ia) {
        next.mentionIA = ia.mention; next.mentionIADebat = ia.debat ? ia.raison || 'oui' : '';
        const undecided = !cur?.mentionChoix && !cur?.mention;
        if (overwrite || undecided) Object.assign(next, { mention: ia.mention, mentionChoix: ia.mention ? 'oui' : 'non', debat: ia.debat ? 'oui' : '', debatNote: ia.raison || '' });
        else if (ia.debat && ia.mention === cur.mention && cur.debat !== 'oui') Object.assign(next, { debat: 'oui', debatNote: cur.debatNote || ia.raison || '' });
      }
      w.put(S, next);
    }
  });
}

// ---------- Synthèse d'un élève ----------
export function summary(classId, studentId, t) {
  const subs = subjects(classId).map(s => ({ ...s, avis: avis(studentId, t, s.id) }));
  const withData = subs.filter(s => s.avis);
  const abs = withData.map(s => hours(s.avis.abs)).filter(h => h != null);
  return {
    subjects: subs,
    moyenne: average(withData.map(s => s.avis.moy)),
    // Les absences sont relevées par matière : on garde le plus grand total (les heures se recoupent souvent d'une matière à l'autre).
    absences: abs.length ? Math.max(...abs) : null,
    count: withData.length,
    bilan: eleve(studentId, t),
  };
}

// Élèves concernés par le trimestre (arrivés avant / partis après), dans l'ordre alphabétique.
export const pupils = (classId, t) => model.studentsOf(classId, t);

// ---------- Codes de l'export IA ----------
export function exportCodes(classId, t) {
  return db.get(S, id('export', classId, t))?.codes || null;
}
export function saveExportCodes(classId, t, codes) {
  const cur = exportCodes(classId, t);
  if (cur && JSON.stringify(cur) === JSON.stringify(codes)) return null;
  return db.commit(w => w.put(S, { id: id('export', classId, t), type: 'export', classId, trimester: t, codes }));
}
