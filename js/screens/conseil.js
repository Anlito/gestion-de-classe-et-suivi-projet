// Conseil de classe (professeur principal) : matières et avis importés en CSV, appréciations de classe,
// export anonyme pour une IA, vue élève par élève avec appréciation globale et notes du conseil.
import * as db from '../db.js';
import * as model from '../model.js';
import * as pp from '../pp.js';
import * as cs from '../conseil.js';
import { FIELDS, SUGGESTIONS, MENTIONS, MAX_GLOBALE, MAX_CLASSE, TON_LABELS, mentionLabel, mentionShown, mentionDebat, parseAIMentions, parseCSV, guessMapping, buildRows, matchStudents,
  anonymize, remainingNames, codeOf, buildExport, parseAIResponse, restoreName, fmtNum, fmtHours, hours, toNumber,
  buildClassExport, parseClassResponse, levelCounts, average } from '../conseil-rules.js';
import { ACCORD } from '../bulletins.js';
import { html, raw, toast, confirmDialog, fmtDate } from '../ui.js';
import { backLink, saveStatus, face, icon } from '../components.js';
import { go, refresh } from '../nav.js';

const TABS = [['matieres', '1 · Matières et avis'], ['ia', '2 · Rédaction avec l’IA'], ['conseil', '3 · Élève par élève'], ['tableau', 'Tableau de la classe']];
let st = { classId: null };
function fresh(classId) {
  return { classId, t: model.trimester(), tab: 'matieres', studentId: '', imp: null, ton: 'il', withClass: true, withAbs: true, withMention: true, withFiche: true,
    aiText: '', ai: null, aiMentions: null, overwrite: false, newSubject: '', editSubject: null, iaMode: 'eleves', aiClassText: '', aiClass: null };
}

// ---------- Enregistrement pendant la frappe (sans redessiner l'écran) ----------
const pending = new Map();
function later(key, fn) { clearTimeout(pending.get(key)?.timer); pending.set(key, { fn, timer: setTimeout(() => { pending.delete(key); fn(); }, 700) }); }
function flush() { for (const [k, p] of pending) { clearTimeout(p.timer); pending.delete(k); p.fn(); } }

const posShort = p => {
  const n = String(p || '').toLowerCase();
  if (!n) return '';
  if (n.includes('insuffisant')) return 'MI';
  if (n.includes('fragile')) return 'MF';
  if (n.includes('très bonne') || n.includes('tres bonne')) return 'TBM';
  if (n.includes('satisfaisant')) return 'MS';
  return p.length > 8 ? p.slice(0, 7) + '…' : p;
};
const counter = n => html`<span class="cc-count${n > MAX_GLOBALE ? ' over' : ''}" data-count>${n} / ${MAX_GLOBALE}</span>`;

// ---------- Onglet 1 : matières ----------
function subjectCard(c, s, i, n) {
  const info = cs.classInfo(c.id, st.t, s.id), count = cs.avisOfSubject(c.id, st.t, s.id).length;
  const groups = count ? cs.importsOf(info) : [];
  const editing = st.editSubject === s.id;
  return html`<article class="cc-card">
    <div class="cc-card-head">
      ${editing ? html`<input class="input cc-rename" data-input="renameLive" value="${s.name}" aria-label="Nom de la matière" maxlength="60">
          <button class="btn accent small" data-click="renameOk" data-id="${s.id}">OK</button>`
        : html`<strong class="grow cc-subject">${s.name}</strong>
          <button class="cc-icon" data-click="move" data-id="${s.id}" data-d="-1" ${i === 0 ? raw('disabled') : ''} aria-label="Monter ${s.name}">↑</button>
          <button class="cc-icon" data-click="move" data-id="${s.id}" data-d="1" ${i === n - 1 ? raw('disabled') : ''} aria-label="Descendre ${s.name}">↓</button>
          <button class="cc-icon" data-click="rename" data-id="${s.id}" aria-label="Renommer ${s.name}">${icon.edit}</button>
          <button class="cc-icon danger" data-click="removeSubject" data-id="${s.id}" aria-label="Retirer ${s.name}">${icon.trash}</button>`}
    </div>
    <div class="row-center wrap">
      ${count ? html`<span class="chip pos">${count} élève${count > 1 ? 's' : ''} importé${count > 1 ? 's' : ''}</span>`
        : html`<span class="chip warn">Avis non importés</span>`}
      <span class="spacer"></span>
      ${count ? html`<button class="btn soft small" data-click="clearImport" data-id="${s.id}">Effacer</button>
          <button class="btn soft small" data-click="startImport" data-id="${s.id}" data-mode="replace">Tout réimporter</button>
          <button class="btn tint small" data-click="startImport" data-id="${s.id}" data-mode="add">+ Ajouter un groupe</button>`
        : html`<button class="btn accent small" data-click="startImport" data-id="${s.id}" data-mode="replace">${icon.download}Importer un CSV</button>`}
    </div>
    ${groups.length > 1 ? orphansBlock(c, s, groups) : ''}
    ${groups.length > 1 ? groups.map(g => {
      const size = cs.groupSize(c.id, st.t, s.id, g.id);
      return html`<div class="cc-group">
        <div class="row-center"><input class="input cc-group-name" value="${g.label}" maxlength="60" aria-label="Nom du groupe" data-input="groupLabel" data-change="groupNow" data-subject="${s.id}" data-group="${g.id}">
          <input class="input cc-teacher grow" value="${g.teacher || ''}" maxlength="80" placeholder="Professeur (nom et prénom)" aria-label="Professeur de ${g.label}" data-input="groupTeacher" data-change="groupNow" data-subject="${s.id}" data-group="${g.id}">
          <button class="cc-icon danger" data-click="removeGroup" data-subject="${s.id}" data-group="${g.id}" aria-label="Retirer ${g.label}">${icon.trash}</button></div>
        <span class="muted small">${g.fileName || 'Fichier'} · ${size} élève${size > 1 ? 's' : ''} · ${fmtDate(g.at)}</span>
        <textarea class="field cc-classtext" rows="3" data-input="groupText" data-change="groupNow" data-subject="${s.id}" data-group="${g.id}" aria-label="Appréciation sur ${g.label}" placeholder="Appréciation du professeur sur ce groupe…">${g.text}</textarea>
      </div>`;
    }) : html`${groups.length ? html`<span class="muted small">${groups[0].fileName || 'Fichier'} · ${count} élève${count > 1 ? 's' : ''} · ${fmtDate(groups[0].at)}</span>` : ''}
    <label class="lbl cc-lbl">Professeur
      <input class="input cc-teacher" value="${info?.teacher || ''}" maxlength="80" placeholder="Nom et prénom" data-input="classTeacher" data-change="classTextNow" data-id="${s.id}"></label>
    <label class="lbl cc-lbl">Appréciation du professeur sur la classe
      <textarea class="field cc-classtext" rows="3" data-input="classText" data-change="classTextNow" data-id="${s.id}" placeholder="Ex. : classe agréable mais bavarde…">${info?.text || ''}</textarea></label>`}
  </article>`;
}
// Élèves importés avant que le Carnet ne mémorise leur groupe : à rattacher pour afficher le bon professeur.
function orphansBlock(c, s, groups) {
  const list = cs.avisSansGroupe(c.id, st.t, s.id).map(a => ({ a, p: db.get('students', a.studentId) })).filter(x => x.p)
    .sort((x, y) => model.cmp(x.p.nom, y.p.nom));
  if (!list.length) return '';
  return html`<details class="cc-orphans" ${st.openOrphans === s.id ? raw('open') : ''}><summary><span class="chip warn">${list.length} élève${list.length > 1 ? 's' : ''} sans groupe</span> <span class="muted small">à rattacher pour afficher leur professeur</span></summary>
    <p class="muted small">Ces avis viennent d’un import ancien qui ne retenait pas le groupe. Choisissez le groupe de chaque élève, ou faites « Tout réimporter » puis « + Ajouter un groupe ».</p>
    ${list.map(({ a, p }) => html`<div class="row-center cc-orphan"><span class="grow">${p.nom} ${p.prenom}</span>
      <select class="input cc-pick-group" data-change="orphanGroup" data-student="${p.id}" data-subject="${s.id}" aria-label="Groupe de ${p.prenom}"><option value="">Groupe ?</option>
        ${groups.map(g => html`<option value="${g.id}">${[g.label, g.teacher].filter(Boolean).join(' · ')}</option>`)}</select></div>`)}
  </details>`;
}
// Appréciation générale de la classe (PP), en tête de l'onglet Matières.
function generaleCard(c) {
  const text = cs.generale(c.id, st.t);
  return html`<article class="cc-card cc-generale">
    <div class="row-center wrap"><strong class="grow cc-subject">Appréciation générale de la classe</strong>${counterOf(text.length, MAX_CLASSE)}
      <button class="btn soft small" data-click="copyText" data-target=".cc-generale-text">${COPY_ICON}Copier</button></div>
    <textarea class="field cc-generale-text" rows="4" data-input="generaleText" data-change="classTextNow" placeholder="Votre bilan de la classe pour ce trimestre…">${text}</textarea>
    <span class="muted small">À rédiger vous-même, ou avec l’IA : onglet « 2 · Rédaction avec l’IA », puis « Appréciation générale de la classe ».</span>
  </article>`;
}
const counterOf = (n, max) => html`<span class="cc-count${n > max ? ' over' : ''}" data-count data-max="${max}">${n} / ${max}</span>`;
function tabMatieres(c) {
  const list = cs.subjects(c.id);
  const names = new Set(list.map(s => s.name.toLocaleLowerCase('fr')));
  const sugg = SUGGESTIONS.filter(x => !names.has(x.toLocaleLowerCase('fr')));
  return html`<main class="content cc-scroll" data-scroll="cc-matieres"><div class="cc-wrap">
    ${generaleCard(c)}
    <p class="muted cc-intro">Pour chaque matière, importez le fichier CSV des appréciations (export Pronote, ENT…), indiquez le professeur et notez son appréciation sur la classe. Les matières propres à la classe (langues, options) s’ajoutent en bas.</p>
    <div class="cc-subjects">${list.map((s, i) => subjectCard(c, s, i, list.length))}
      <article class="cc-card cc-add">
        <strong>Ajouter une matière</strong>
        <div class="row-center"><input class="input grow" list="cc-sugg" data-input="newSubject" value="${st.newSubject}" placeholder="Ex. : LV2 Espagnol" maxlength="60" aria-label="Nom de la matière à ajouter">
          <button class="btn accent" data-click="addSubject">Ajouter</button></div>
        <datalist id="cc-sugg">${sugg.map(x => html`<option value="${x}">`)}</datalist>
        ${sugg.length ? html`<div class="cc-chips">${sugg.map(x => html`<button class="chip cc-chip" data-click="addSuggested" data-name="${x}">+ ${x}</button>`)}</div>` : ''}
      </article>
    </div></div></main>`;
}

// ---------- Import d'un CSV ----------
function importView(c) {
  const imp = st.imp, subject = cs.subjects(c.id).find(s => s.id === imp.subjectId);
  const pupils = cs.pupils(c.id, st.t);
  const add = imp.mode === 'add';
  // Élèves déjà importés pour cette matière (autres groupes) : gardés en mode « Ajouter un groupe ».
  const before = new Set(add ? cs.avisOfSubject(c.id, st.t, imp.subjectId).map(a => a.studentId) : []);
  let body = '';
  if (imp.table) {
    const sample = i => imp.table.rows.find(r => r[i])?.[i] || '';
    const cols = html`<section class="panel cc-panel"><div class="panel-head row"><span class="panel-title grow">2. Associer les colonnes du fichier</span></div>
      <div class="cc-pad"><p class="muted small">Indiquez quelle colonne du fichier va dans chaque champ du Carnet. Les colonnes inutiles (nombre de notes, détail des évaluations…) restent sur « Ne pas importer ».</p>
      <div class="cc-map">${FIELDS.map(f => html`<label class="lbl">${f.label}${f.required ? ' *' : ''}
        <select class="input" data-change="mapField" data-key="${f.key}">
          <option value="-1">— Ne pas importer —</option>
          ${imp.table.header.map((h, i) => html`<option value="${i}" ${imp.mapping[f.key] === i ? 'selected' : ''}>${h}${sample(i) ? ' · ex. « ' + sample(i).replace(/\s+/g, ' ').slice(0, 30) + (sample(i).length > 30 ? '…' : '') + ' »' : ''}</option>`)}
        </select></label>`)}</div></div></section>`;
    let rowsView = '';
    if (imp.rows) {
      const used = new Map(); imp.matches.forEach(id => id && used.set(id, (used.get(id) || 0) + 1));
      const unmatched = imp.matches.filter(x => !x).length, dup = [...used.values()].some(n => n > 1);
      const missing = pupils.filter(p => !used.has(p.id) && !before.has(p.id));
      const updated = [...used.keys()].filter(id => before.has(id)).length;
      rowsView = html`<section class="panel cc-panel"><div class="panel-head row wrap"><span class="panel-title grow">3. Vérifier les élèves</span>
          <button class="btn soft small" data-click="matchOrder">Associer dans l’ordre de la liste</button></div>
        <div class="cc-pad">
          <div class="row-center wrap">
            <span class="chip pos">${imp.rows.length - unmatched} reconnu${imp.rows.length - unmatched > 1 ? 's' : ''}</span>
            ${unmatched ? html`<span class="chip warn">${unmatched} à associer ou ignorer</span>` : ''}
            ${dup ? html`<span class="chip warn">Un élève est choisi deux fois</span>` : ''}
            ${updated ? html`<span class="chip">${updated} déjà importé${updated > 1 ? 's' : ''} : mis à jour</span>` : ''}
            ${imp.skipped.length ? html`<span class="muted small">${imp.skipped.length} ligne${imp.skipped.length > 1 ? 's' : ''} sans nom écartée${imp.skipped.length > 1 ? 's' : ''} (totaux…)</span>` : ''}
          </div>
          ${before.size ? html`<p class="muted small">${before.size} élève${before.size > 1 ? 's' : ''} déjà importé${before.size > 1 ? 's' : ''} avec un autre groupe ${before.size > 1 ? 'restent' : 'reste'} enregistré${before.size > 1 ? 's' : ''}.</p>` : ''}
          ${missing.length ? html`<p class="muted small">${add ? 'Élèves encore sans avis pour cette matière' : 'Élèves de la classe absents du fichier'} : ${missing.map(model.fullName).join(', ')}.${add ? '' : ' S’ils sont dans un autre groupe, utilisez ensuite « + Ajouter un groupe ».'}</p>` : ''}
          <div class="cc-table-wrap"><table class="cc-table cc-import">
            <thead><tr><th>Dans le fichier</th><th>Élève du Carnet</th><th>Moy.</th><th>Pos.</th><th>Abs.</th><th>Appréciation</th></tr></thead>
            <tbody>${imp.rows.map((r, i) => html`<tr class="${!imp.matches[i] ? 'todo' : used.get(imp.matches[i]) > 1 ? 'dup' : ''}">
              <td><strong>${r.name}</strong><br><span class="muted small">ligne ${r.line}</span></td>
              <td><select class="input cc-who" data-change="matchRow" data-i="${i}" aria-label="Élève pour ${r.name}">
                <option value="">— Ignorer cette ligne —</option>
                ${pupils.map(p => html`<option value="${p.id}" ${imp.matches[i] === p.id ? 'selected' : ''}>${p.nom} ${p.prenom}</option>`)}</select></td>
              <td>${r.moy}</td><td>${posShort(r.pos)}</td><td>${r.abs}</td>
              <td class="cc-app-cell">${r.app.length > 110 ? r.app.slice(0, 110) + '…' : r.app}</td></tr>`)}</tbody></table></div>
        </div></section>`;
    }
    body = html`${cols}${rowsView}`;
  }
  const n = imp.rows ? imp.matches.filter(Boolean).length : 0;
  return html`<main class="content cc-scroll" data-scroll="cc-import"><div class="cc-wrap">
    <div class="row-center wrap"><h2 class="cc-h2 grow">${add ? 'Ajouter un groupe' : 'Importer les avis'} · ${subject?.name || ''} · trimestre ${st.t}</h2></div>
    <section class="panel cc-panel"><div class="panel-head row"><span class="panel-title grow">1. Choisir le fichier CSV</span></div>
      <div class="cc-pad row-center wrap">
        <label class="btn accent cc-file">${icon.download}Choisir un fichier<input type="file" accept=".csv,.txt,text/csv,text/plain" data-change="file" hidden></label>
        ${imp.fileName ? html`<span><strong>${imp.fileName}</strong> <span class="muted small">· ${imp.table.rows.length} lignes, ${imp.table.header.length} colonnes</span></span>` : html`<span class="muted small">Fichier exporté depuis Pronote ou l’ENT (séparateur ; , ou tabulation).</span>`}
      </div>
      <div class="cc-pad cc-imp-teacher"><label class="lbl">Professeur ${add ? 'de ce groupe' : 'de la matière'} (nom et prénom)
        <input class="input" data-input="impTeacher" value="${imp.teacher || ''}" maxlength="80" placeholder="Ex. : Mme Claire Durand"></label></div></section>
    ${body}
    <div class="cc-foot"><button class="btn soft" data-click="cancelImport">Annuler</button>
      <button class="btn accent" data-click="saveImport" ${n ? '' : raw('disabled')}>Enregistrer ${n} avis</button></div>
  </div></main>`;
}

// ---------- Onglet 2 : IA ----------
// « (groupe 2) » quand la matière a plusieurs groupes : numéro seulement, le nom du groupe peut contenir celui du professeur.
function groupTag(c, subjectId, groupId) {
  const groups = cs.importsOf(cs.classInfo(c.id, st.t, subjectId));
  const i = groups.findIndex(g => g.id === groupId);
  return groups.length > 1 && i >= 0 ? ` (groupe ${i + 1})` : '';
}
function exportData(c) {
  const pupils = cs.pupils(c.id, st.t), subjects = cs.subjects(c.id);
  const codes = {};
  const rows = pupils.map((p, i) => {
    const code = codeOf(i); codes[code] = p.id;
    const sum = cs.summary(c.id, p.id, st.t);
    return {
      code, accord: ACCORD[p.genre] || '', mention: mentionShown(sum.bilan), debat: mentionDebat(sum.bilan), moyenne: sum.moyenne, absences: sum.absences,
      subjects: sum.subjects.filter(s => s.avis).map(s => ({ name: s.name + groupTag(c, s.id, s.avis.groupId), moy: s.avis.moy, pos: s.avis.pos, abs: s.avis.abs, app: anonymize(s.avis.app, p, pupils) })),
    };
  });
  const classTexts = !st.withClass ? [] : subjects.flatMap(s => {
    const info = cs.classInfo(c.id, st.t, s.id), groups = cs.importsOf(info);
    const own = { name: s.name, text: anonymize(info?.text || '', null, pupils) };
    return groups.length > 1 ? [own, ...groups.map((g, i) => ({ name: `${s.name} (groupe ${i + 1})`, text: anonymize(g.text, null, pupils) }))] : [own];
  });
  const text = buildExport({ level: c.level || '', trimester: st.t, pupils: rows, classTexts, ton: st.ton, withAbsences: st.withAbs, withMention: st.withMention, withFiche: st.withFiche });
  return { text, codes, left: remainingNames(text.replace(/\[Prénom\]|\[un autre élève\]/g, ''), pupils), count: rows.filter(r => r.subjects.length).length };
}
const IA_MODES = [['eleves', 'Appréciations des élèves'], ['classe', 'Appréciation générale de la classe']];
function tabIA(c) {
  return html`<main class="content cc-scroll" data-scroll="cc-ia"><div class="cc-wrap cc-ia-wrap">
    <div class="segmented cc-ia-mode" role="group" aria-label="Ce que l’IA rédige">${IA_MODES.map(([k, l]) => html`<button class="seg${st.iaMode === k ? ' on' : ''}" data-click="iaMode" data-key="${k}" aria-pressed="${st.iaMode === k}">${l}</button>`)}</div>
    ${st.iaMode === 'classe' ? tabIAClasse(c) : tabIAEleves(c)}
  </div></main>`;
}
// Données anonymes pour l'appréciation générale : moyennes et répartition par matière, appréciations sur la classe
// ou les groupes (numérotés, sans nom de professeur), mentions et appréciations globales des élèves.
function classExportData(c) {
  const pupils = cs.pupils(c.id, st.t), subjects = cs.subjects(c.id);
  const sums = pupils.map(p => ({ p, sum: cs.summary(c.id, p.id, st.t) }));
  const subs = subjects.map(s => {
    const moys = pupils.map(p => cs.avis(p.id, st.t, s.id)?.moy);
    const info = cs.classInfo(c.id, st.t, s.id), groups = cs.importsOf(info);
    const texts = [{ label: '', text: anonymize(info?.text || '', null, pupils) }, ...(groups.length > 1 ? groups.map((g, i) => ({ label: 'groupe ' + (i + 1), text: anonymize(g.text, null, pupils) })) : [])];
    return { name: s.name, moyenne: average(moys), levels: levelCounts(moys), texts };
  });
  const mentions = {};
  for (const { sum } of sums) { const k = mentionShown(sum.bilan); if (k) mentions[k] = (mentions[k] || 0) + 1; }
  const globales = sums.filter(x => x.sum.bilan?.globale).map(({ p, sum }) => anonymize(sum.bilan.globale, p, pupils).replace(/\[Prénom\]/g, 'l’élève'));
  const moys = sums.map(x => x.sum.moyenne).filter(n => n != null);
  const text = buildClassExport({ level: c.level || '', trimester: st.t, count: pupils.length, moyenne: moys.length ? moys.reduce((a, b) => a + b, 0) / moys.length : null,
    levels: levelCounts(moys.map(String)), subjects: subs, mentions, globales });
  return { text, left: remainingNames(text.replace(/\[un autre élève\]/g, ''), pupils), globales: globales.length };
}
function tabIAClasse(c) {
  const ex = classExportData(c), cur = cs.generale(c.id, st.t), read = st.aiClass;
  return html`<div class="cc-ia">
    <section class="panel cc-panel"><div class="panel-head row"><span class="panel-title grow">A. Copier les données de la classe</span></div>
      <div class="cc-pad stack">
        <p class="muted small">Texte anonyme : moyennes et répartition par matière, appréciations des professeurs sur la classe (groupes numérotés, sans nom de professeur), mentions et ${ex.globales} appréciation${ex.globales > 1 ? 's' : ''} globale${ex.globales > 1 ? 's' : ''} des élèves. Consigne : ${MAX_CLASSE} caractères maximum, constat, axe d’amélioration, encouragement ou mise en garde.</p>
        ${ex.left.length ? html`<p class="cc-warn">Attention : ces mots ressemblent encore à un nom d’élève : <strong>${ex.left.join(', ')}</strong>. Vérifiez le texte avant de l’envoyer.</p>` : ''}
        ${ex.globales ? '' : html`<p class="cc-warn">Aucune appréciation globale d’élève n’est encore rédigée : l’IA s’appuiera seulement sur les matières.</p>`}
        <textarea class="field cc-export cc-export-classe" rows="14" readonly aria-label="Texte à copier pour la classe">${ex.text}</textarea>
        <div class="row-center wrap"><button class="btn accent" data-click="copyClassExport">Copier le texte</button><button class="btn soft" data-click="downloadClassExport">${icon.download}Télécharger (.txt)</button></div>
      </div></section>
    <section class="panel cc-panel"><div class="panel-head row"><span class="panel-title grow">B. Coller la réponse de l’IA</span></div>
      <div class="cc-pad stack">
        <p class="muted small">Collez le texte proposé par l’IA, puis enregistrez-le comme appréciation générale. Vous pourrez le retoucher dans l’onglet « Matières et avis », où il apparaît en premier.</p>
        <textarea class="field" rows="8" data-input="aiClassText" placeholder="La classe…" aria-label="Réponse de l’IA pour la classe">${st.aiClassText}</textarea>
        <div><button class="btn accent" data-click="readClassAI">Lire la réponse</button></div>
        ${read ? html`<div class="cc-ai-item"><div class="row-center wrap"><strong class="grow">Appréciation générale proposée</strong>${counterOf(read.length, MAX_CLASSE)}${cur ? html`<span class="chip">remplace le texte actuel</span>` : ''}</div><div class="small">${read}</div></div>
          <button class="btn accent" data-click="applyClassAI">Enregistrer comme appréciation générale</button>` : ''}
      </div></section>
  </div>`;
}
function tabIAEleves(c) {
  const ex = exportData(c);
  const codes = cs.exportCodes(c.id, st.t) || ex.codes;
  const ai = st.ai;
  let preview = '';
  if (ai) {
    const items = [...ai.entries()].map(([code, text]) => ({ code, s: db.get('students', codes[code]), text }));
    const known = items.filter(x => x.s);
    preview = html`<div class="cc-ai-list">
      <div class="row-center wrap"><span class="chip pos">${known.length} appréciation${known.length > 1 ? 's' : ''} lue${known.length > 1 ? 's' : ''}</span>
        ${items.length > known.length ? html`<span class="chip warn">${items.length - known.length} code${items.length - known.length > 1 ? 's' : ''} inconnu${items.length - known.length > 1 ? 's' : ''}</span>` : ''}</div>
      ${known.map(({ code, s, text }) => {
        const t = restoreName(text, s.prenom), had = cs.eleve(s.id, st.t)?.globale, m = st.aiMentions?.get(code);
        return html`<div class="cc-ai-item"><div class="row-center wrap"><strong>${code} · ${model.fullName(s)}</strong>${counter(t.length)}${had ? html`<span class="chip">déjà rédigée</span>` : ''}</div><div class="small">${t}</div>
          ${m ? html`<div class="cc-ai-mention small">Mention proposée : <strong>${m.mention ? mentionLabel(m.mention) : 'aucune'}</strong>${m.debat ? html` · <span class="cc-debat-txt">à débattre${m.raison ? ' : ' + m.raison : ''}</span>` : ''}</div>` : ''}</div>`;
      })}
      ${st.aiMentions?.size ? html`<p class="muted small">Les mentions vont dans l’espace « Mention » de chaque fiche, jamais dans l’appréciation. Elles ne remplacent pas une mention que vous avez déjà choisie (sauf si vous cochez « Remplacer »).</p>` : ''}
      <label class="check-row"><input type="checkbox" data-change="overwrite" ${st.overwrite ? 'checked' : ''}> Remplacer aussi les appréciations déjà rédigées</label>
      <button class="btn accent" data-click="applyAI">Enregistrer ces appréciations</button></div>`;
  }
  return html`<div class="cc-ia">
    <section class="panel cc-panel"><div class="panel-head row"><span class="panel-title grow">A. Copier les données anonymes</span></div>
      <div class="cc-pad stack">
        <p class="muted small">Les noms sont remplacés par des codes (E01, E02…) et par « [Prénom] » dans les appréciations. La correspondance reste dans le Carnet. Collez ce texte dans l’IA de votre choix.</p>
        <div class="row-center wrap"><span class="small"><strong>Style</strong></span>
          <div class="segmented" role="group" aria-label="Style de rédaction">${TON_LABELS.map(([k, l]) => html`<button class="seg${st.ton === k ? ' on' : ''}" data-click="ton" data-key="${k}" aria-pressed="${st.ton === k}">${l}</button>`)}</div></div>
        <label class="check-row"><input type="checkbox" data-change="withClass" ${st.withClass ? 'checked' : ''}> Joindre les appréciations sur la classe (contexte)</label>
        <label class="check-row"><input type="checkbox" data-change="withAbs" ${st.withAbs ? 'checked' : ''}> Joindre les absences</label>
        <label class="check-row"><input type="checkbox" data-change="withFiche" ${st.withFiche ? 'checked' : ''}> Tourner les phrases avec les expressions de la fiche des délégués (« Ensemble correct », « Régulier », « Sérieux », « Travaillez à la maison »…), dans l’ordre de la fiche, pour qu’ils cochent facilement pendant la lecture</label>
        <label class="check-row"><input type="checkbox" data-change="withMention" ${st.withMention ? 'checked' : ''}> Demander à l’IA de proposer une mention quand elle lui semble importante, et de signaler celles qui font débat (à part de l’appréciation)</label>
        ${ex.left.length ? html`<p class="cc-warn">Attention : ces mots ressemblent encore à un nom d’élève : <strong>${ex.left.join(', ')}</strong>. Vérifiez le texte avant de l’envoyer.</p>` : ''}
        ${ex.count ? '' : html`<p class="cc-warn">Aucun avis importé pour ce trimestre : commencez par l’onglet « Matières et avis ».</p>`}
        <textarea class="field cc-export" rows="14" readonly aria-label="Texte à copier">${ex.text}</textarea>
        <div class="row-center wrap"><button class="btn accent" data-click="copyExport">Copier le texte</button><button class="btn soft" data-click="downloadExport">${icon.download}Télécharger (.txt)</button></div>
      </div></section>
    <section class="panel cc-panel"><div class="panel-head row"><span class="panel-title grow">B. Coller la réponse de l’IA</span></div>
      <div class="cc-pad stack">
        <p class="muted small">Collez la réponse (une ligne par élève, « E01 : … »). Les « [Prénom] » sont remplacés par le vrai prénom. Vous pourrez retoucher chaque texte dans « Élève par élève ».</p>
        <textarea class="field" rows="10" data-input="aiText" placeholder="E01 : …&#10;E02 : …" aria-label="Réponse de l’IA">${st.aiText}</textarea>
        <div><button class="btn accent" data-click="readAI">Lire la réponse</button></div>
        ${preview}
      </div></section>
  </div>`;
}

// ---------- Onglet 3 : élève par élève ----------
function studentList(c, pupils) {
  return html`<section class="panel cc-panel cc-list"><div class="panel-scroll list" data-scroll="cc-list">${pupils.map(p => {
    const sum = cs.summary(c.id, p.id, st.t), b = sum.bilan;
    return html`<button class="cc-pupil${p.id === st.studentId ? ' on' : ''}" data-click="pick" data-id="${p.id}">
      ${face(p)}<span class="grow"><strong>${p.nom} ${p.prenom}</strong><span class="muted small">${sum.moyenne != null ? 'Moy. ' + fmtNum(sum.moyenne) + ' · ' : ''}${sum.count} avis</span></span>
      ${mentionShown(b) ? html`<span class="chip ${b.mention.startsWith('mg') ? 'warn' : 'pos'} cc-mini" title="${mentionDebat(b) ? 'Mention qui fait débat' : ''}">${mentionLabel(b.mention).replace(/ \(.*\)/, '')}${mentionDebat(b) ? ' ?' : ''}</span>` : ''}
      <span class="cc-dot${b?.globale ? ' ok' : ''}" title="${b?.globale ? 'Appréciation globale rédigée' : 'Appréciation globale à rédiger'}"></span></button>`;
  })}</div></section>`;
}
const COPY_ICON = raw('<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V5.5A1.5 1.5 0 0 0 14.5 4h-9A1.5 1.5 0 0 0 4 5.5v9A1.5 1.5 0 0 0 5.5 16H8"/></svg>');
function studentDetail(c, s, pupils) {
  const sum = cs.summary(c.id, s.id, st.t), b = sum.bilan || {};
  const i = pupils.findIndex(p => p.id === s.id);
  const prev = pupils[i - 1], next = pupils[i + 1];
  return html`<section class="panel cc-panel cc-detail"><div class="panel-scroll cc-pad" data-scroll="cc-detail">
    <div class="cc-who-head">${face(s, 'big')}<div class="grow"><h2 class="cc-h2">${model.fullName(s)}</h2>
      <div class="row-center wrap">${sum.moyenne != null ? html`<span class="chip accent">Moyenne indicative ${fmtNum(sum.moyenne)}</span>` : ''}
        ${sum.absences ? html`<span class="chip">Absences ${fmtHours(sum.absences)}</span>` : ''}<span class="muted small">${sum.count} / ${sum.subjects.length} matières</span></div></div>
      <button class="btn soft small" data-click="pick" data-id="${prev?.id || ''}" ${prev ? '' : raw('disabled')} aria-label="Élève précédent">←</button>
      <button class="btn soft small" data-click="pick" data-id="${next?.id || ''}" ${next ? '' : raw('disabled')} aria-label="Élève suivant">→</button></div>
    <div class="cc-bilan">
      <div class="row-center wrap"><strong class="grow">Appréciation globale</strong>${counter((b.globale || '').length)}
        <button class="btn soft small cc-copy" data-click="copyGlobale" title="Copier pour la coller dans Pronote">${COPY_ICON}Copier</button></div>
      <textarea class="field cc-globale" rows="4" data-input="globale" data-change="globaleNow" placeholder="Constat, axe d’amélioration, encouragement…">${b.globale || ''}</textarea>
      <label class="lbl">Notes du conseil<textarea class="field" rows="2" data-input="notes" data-change="notesNow" placeholder="Ce qui s’est dit au conseil, décisions…">${b.notes || ''}</textarea></label>
    </div>
    ${mentionBox(b)}
    <h3 class="cc-h3">Avis des professeurs</h3>
    <div class="cc-avis">${sum.subjects.map(x => x.avis ? html`<article class="cc-avis-card">
        <div class="row-center wrap"><strong class="grow">${x.name}${groupLabel(c, x.id, x.avis)}</strong>
          ${x.avis.moy ? html`<span class="chip ${moyClass(x.avis.moy)}">${x.avis.moy}</span>` : ''}
          ${x.avis.pos ? html`<span class="chip" title="${x.avis.pos}">${posShort(x.avis.pos)}</span>` : ''}
          ${x.avis.abs ? html`<span class="muted small">abs. ${x.avis.abs}</span>` : ''}${x.avis.ret ? html`<span class="muted small">ret. ${x.avis.ret}</span>` : ''}</div>
        <p class="small">${x.avis.app || html`<span class="muted">Pas d’appréciation.</span>`}</p></article>`
      : html`<article class="cc-avis-card empty"><strong>${x.name}</strong><span class="muted small">Pas d’avis importé</span></article>`)}</div>
  </div></section>`;
}
// Espace mention, à part de l'appréciation : Oui / Non, la mention, « fait débat » et la proposition de l'IA.
function mentionBox(b) {
  const on = b.mentionChoix === 'oui' || (!b.mentionChoix && !!b.mention), debat = b.debat === 'oui';
  const ia = 'mentionIA' in b ? b.mentionIA || '' : null;
  const iaDebat = b.mentionIADebat && b.mentionIADebat !== 'oui' ? b.mentionIADebat : '';
  const same = ia != null && (ia ? on && b.mention === ia : !on);
  return html`<div class="cc-mention${on ? ' on' : ''}${on && debat ? ' debat' : ''}">
    <div class="row-center wrap"><strong class="grow">Mention</strong>
      <div class="segmented" role="group" aria-label="Faire apparaître une mention">
        <button class="seg${!on ? ' on' : ''}" data-click="mentionChoix" data-key="non" aria-pressed="${!on}">Non</button>
        <button class="seg${on ? ' on' : ''}" data-click="mentionChoix" data-key="oui" aria-pressed="${on}">Oui</button></div></div>
    ${on ? html`<div class="cc-mention-row">
        <select class="input" data-change="mention" aria-label="Mention"><option value="" ${b.mention ? '' : 'selected'} disabled>Choisir la mention…</option>
          ${MENTIONS.slice(1).map(([k, l]) => html`<option value="${k}" ${b.mention === k ? 'selected' : ''}>${l}</option>`)}</select>
        <label class="check-row"><input type="checkbox" data-change="debat" ${debat ? 'checked' : ''}> Fait débat au conseil</label></div>
      ${debat ? html`<textarea class="field" rows="2" data-input="debatNote" data-change="notesNow" placeholder="Pourquoi elle fait débat (résultats à la limite, avis partagés…)" aria-label="Pourquoi la mention fait débat">${b.debatNote || ''}</textarea>` : ''}`
      : html`<span class="muted small">Aucune mention n’apparaîtra pour cet élève.</span>`}
    ${ia != null ? html`<div class="cc-mention-ia small"><span class="grow">Proposition de l’IA : <strong>${ia ? mentionLabel(ia) : 'aucune mention'}</strong>${b.mentionIADebat ? html` · <span class="cc-debat-txt">à débattre${iaDebat ? ' : ' + iaDebat : ''}</span>` : ''}</span>
      ${same ? '' : html`<button class="btn soft small" data-click="takeMentionIA">Reprendre</button>`}</div>` : ''}
  </div>`;
}
// « · Groupe 2 · Mme Durand » après le nom de la matière dans la fiche élève.
// Avis d'un ancien import (sans groupe mémorisé) dans une matière à plusieurs groupes : choix du groupe à la main.
function groupLabel(c, subjectId, a) {
  const g = cs.groupOfAvis(c.id, st.t, subjectId, a);
  if (g === null) {
    const groups = cs.importsOf(cs.classInfo(c.id, st.t, subjectId));
    return html` <select class="input cc-pick-group" data-change="avisGroup" data-subject="${subjectId}" aria-label="Groupe de l’élève">
      <option value="">Groupe ?</option>${groups.map(x => html`<option value="${x.id}">${[x.label, x.teacher].filter(Boolean).join(' · ')}</option>`)}</select>`;
  }
  const parts = [g ? g.label : '', cs.teacherFor(c.id, st.t, subjectId, a)].filter(Boolean);
  return parts.length ? html` <span class="muted small">· ${parts.join(' · ')}</span>` : '';
}
const moyClass = m => { const n = toNumber(m); return n == null ? '' : n < 10 ? 'warn' : n >= 14 ? 'pos' : ''; };
function tabConseil(c) {
  const pupils = cs.pupils(c.id, st.t);
  if (!pupils.length) return html`<main class="content cc-scroll"><p class="muted cc-pad">Aucun élève dans cette classe pour ce trimestre.</p></main>`;
  if (!pupils.some(p => p.id === st.studentId)) st.studentId = pupils[0].id;
  return html`<main class="content cc-grid">${studentList(c, pupils)}${studentDetail(c, db.get('students', st.studentId), pupils)}</main>`;
}

// ---------- Onglet 4 : tableau ----------
// Quatre niveaux de couleur : rouge, jaune, vert clair, vert foncé (moyenne /20 ou position de maîtrise).
const LEVELS = [['lv1', 'Rouge', 'moins de 8 · MI'], ['lv2', 'Jaune', '8 à 12 · MF'], ['lv3', 'Vert clair', '12 à 16 · MS'], ['lv4', 'Vert foncé', '16 et plus · TBM']];
const levelOfNum = n => (n == null ? '' : n < 8 ? 'lv1' : n < 12 ? 'lv2' : n < 16 ? 'lv3' : 'lv4');
function levelOf(a) {
  const n = toNumber(a.moy);
  if (n != null) return levelOfNum(n);
  return { MI: 'lv1', MF: 'lv2', MS: 'lv3', TBM: 'lv4' }[posShort(a.pos)] || '';
}
function tabTableau(c) {
  const pupils = cs.pupils(c.id, st.t), subjects = cs.subjects(c.id);
  const sums = pupils.map(p => ({ p, sum: cs.summary(c.id, p.id, st.t) }));
  const colAvg = s => { const v = pupils.map(p => cs.avis(p.id, st.t, s.id)?.moy).map(toNumber).filter(n => n != null); return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null; };
  return html`<main class="content cc-scroll" data-scroll="cc-tableau"><div class="cc-wrap">
    <div class="cc-legend">${LEVELS.map(([cls, label, range]) => html`<span class="cc-lv ${cls}">${label}<span class="muted small"> · ${range}</span></span>`)}</div>
    <p class="muted small">Moyennes ou positions (MI insuffisante, MF fragile, MS satisfaisante, TBM très bonne maîtrise). Touchez un élève pour ouvrir sa fiche. La moyenne indicative n’est pas pondérée.</p>
    <div class="cc-table-wrap"><table class="cc-table cc-overview">
      <thead><tr><th>Élève</th>${subjects.map(s => html`<th title="${s.name}">${s.name.length > 10 ? s.name.slice(0, 9) + '…' : s.name}</th>`)}<th>Moy.</th><th>Abs.</th><th>Mention</th><th>Appr.</th></tr></thead>
      <tbody>${sums.map(({ p, sum }) => html`<tr data-click="openStudent" data-id="${p.id}" tabindex="0">
        <th>${p.nom} ${p.prenom}</th>
        ${sum.subjects.map(x => { const a = x.avis; const v = a ? (a.moy || posShort(a.pos) || '·') : ''; return html`<td class="cc-lv ${a ? levelOf(a) : ''}" title="${a?.pos || ''}">${v}</td>`; })}
        <td class="cc-lv ${levelOfNum(sum.moyenne)}"><strong>${sum.moyenne != null ? fmtNum(sum.moyenne) : ''}</strong></td><td>${sum.absences ? fmtHours(sum.absences) : ''}</td>
        <td>${mentionShown(sum.bilan) ? mentionLabel(sum.bilan.mention).replace(/ \(.*\)/, '') + (mentionDebat(sum.bilan) ? ' · à débattre' : '') : ''}</td><td>${sum.bilan?.globale ? '✓' : ''}</td></tr>`)}
      </tbody>
      <tfoot><tr><th>Classe</th>${subjects.map(s => { const m = colAvg(s); return html`<td class="cc-lv ${levelOfNum(m)}">${fmtNum(m)}</td>`; })}<td class="cc-lv ${levelOfNum(avgOf(sums.map(x => x.sum.moyenne)))}"><strong>${fmtNum(avgOf(sums.map(x => x.sum.moyenne)))}</strong></td><td></td><td></td><td>${sums.filter(x => x.sum.bilan?.globale).length}/${sums.length}</td></tr></tfoot>
    </table></div></div></main>`;
}
const avgOf = list => { const v = list.filter(n => n != null); return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null; };

// ---------- Fichiers ----------
async function readText(file) {
  const buf = await file.arrayBuffer();
  try { return new TextDecoder('utf-8', { fatal: true }).decode(buf); }
  catch { return new TextDecoder('windows-1252').decode(buf); }
}
function download(name, text) {
  const url = URL.createObjectURL(new Blob(['﻿' + text], { type: 'text/plain;charset=utf-8' }));
  const a = document.createElement('a'); a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}
function recompute(c) {
  const imp = st.imp;
  try {
    const { rows, skipped } = buildRows(imp.table, imp.mapping);
    imp.rows = rows; imp.skipped = skipped; imp.matches = matchStudents(rows, cs.pupils(c.id, st.t));
  } catch (e) { imp.rows = null; imp.matches = []; imp.skipped = []; }
}
const undoToast = (text, undo) => toast({ text, undo: undo ? async () => { await undo(); refresh(); } : null });

export default {
  render(params) {
    const c = db.get('classes', params.classId);
    if (!c || !pp.active(c.id)) { go('#/pp', { replace: true }); return null; }
    if (st.classId !== c.id) st = fresh(c.id);
    // Arrivée depuis la fiche PP d'un élève : ouvrir directement sa fiche du conseil.
    if (params.studentId && params.studentId !== st.fromRoute) { st.fromRoute = params.studentId; st.tab = 'conseil'; st.studentId = params.studentId; st.imp = null; }
    if (!params.studentId) st.fromRoute = null;
    const pupils = cs.pupils(c.id, st.t);
    const done = pupils.filter(p => cs.eleve(p.id, st.t)?.globale).length;
    const head = html`<header class="topbar">${backLink('#/pp/classe/' + c.id, 'Récap ' + c.name)}<div class="heading"><span class="title">Conseil de classe · ${c.name}</span><span class="sub">Trimestre ${st.t} · ${model.schoolYear()}</span></div><div class="spacer"></div>
      <select class="input cc-trim" data-change="trimester" aria-label="Trimestre">${[1, 2, 3].map(t => html`<option value="${t}" ${st.t === t ? 'selected' : ''}>Trimestre ${t}</option>`)}</select>${saveStatus()}</header>`;
    const bar = st.imp ? '' : html`<div class="pp-toolbar cc-tabs"><div class="segmented" role="tablist">${TABS.map(([k, l]) => html`<button class="seg${st.tab === k ? ' on' : ''}" role="tab" aria-selected="${st.tab === k}" data-click="tab" data-key="${k}">${l}</button>`)}</div>
      <span class="muted small cc-progress">${done} / ${pupils.length} appréciations globales</span>
      <a class="btn soft small" href="#/pp/classe/${c.id}/conseil-de-classe/fiches-delegues/${st.t}" title="Fiches à cocher pour les délégués, avec le nom de chaque élève et le trimestre">Fiches des délégués</a></div>`;
    const body = st.imp ? importView(c) : st.tab === 'ia' ? tabIA(c) : st.tab === 'conseil' ? tabConseil(c) : st.tab === 'tableau' ? tabTableau(c) : tabMatieres(c);
    return html`<div class="screen pp-screen cc-screen">${head}${bar}${body}</div>`;
  },
  mount(root) {
    root.querySelector('[data-input="newSubject"]')?.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); this.actions.addSubject(); } });
    root.querySelector('.cc-rename')?.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); this.actions.renameOk({ dataset: { id: st.editSubject } }); } });
  },
  leave() { flush(); },
  actions: {
    tab(el) { flush(); st.tab = el.dataset.key; st.editSubject = null; refresh(); },
    trimester(el) { flush(); st.t = Number(el.value); st.imp = null; st.ai = null; refresh(); },
    // Matières
    newSubject(el) { st.newSubject = el.value; },
    addSubject() { try { const undo = cs.addSubject(st.classId, st.newSubject); st.newSubject = ''; refresh(); undoToast('Matière ajoutée', undo); } catch (e) { toast({ text: e.message }); } },
    addSuggested(el) { try { const undo = cs.addSubject(st.classId, el.dataset.name); refresh(); undoToast(el.dataset.name + ' ajouté', undo); } catch (e) { toast({ text: e.message }); } },
    move(el) { cs.moveSubject(st.classId, el.dataset.id, Number(el.dataset.d)); refresh(); },
    rename(el) { st.editSubject = el.dataset.id; st.renameValue = cs.subjects(st.classId).find(s => s.id === el.dataset.id)?.name || ''; refresh(); document.querySelector('.cc-rename')?.focus(); },
    renameLive(el) { st.renameValue = el.value; },
    renameOk(el) { try { cs.renameSubject(st.classId, el.dataset.id, st.renameValue); st.editSubject = null; refresh(); } catch (e) { toast({ text: e.message }); } },
    async removeSubject(el) {
      const s = cs.subjects(st.classId).find(x => x.id === el.dataset.id); if (!s) return;
      const data = cs.subjectHasData(st.classId, s.id);
      if (!await confirmDialog({ title: `Retirer « ${s.name} » ?`, text: data ? 'Les avis importés et les appréciations de classe de cette matière (tous trimestres) seront effacés.' : 'La matière ne sera plus proposée pour cette classe.', ok: 'Retirer', danger: data })) return;
      const undo = cs.removeSubject(st.classId, s.id); refresh(); undoToast(s.name + ' retiré', undo);
    },
    classText(el) { const { id } = el.dataset, v = el.value, t = st.t, c = st.classId; later('ct' + id, () => cs.setClassText(c, t, id, v)); },
    classTextNow() { flush(); },
    groupLabel(el) { const { subject, group } = el.dataset, v = el.value, t = st.t, c = st.classId; later('gl' + group, () => cs.setGroup(c, t, subject, group, { label: v.trim() || 'Groupe' })); },
    groupText(el) { const { subject, group } = el.dataset, v = el.value, t = st.t, c = st.classId; later('gt' + group, () => cs.setGroup(c, t, subject, group, { text: v })); },
    groupNow() { flush(); },
    async removeGroup(el) {
      const { subject, group } = el.dataset, g = cs.groupOf(st.classId, st.t, subject, group); if (!g) return;
      const n = cs.groupSize(st.classId, st.t, subject, group);
      if (!await confirmDialog({ title: `Retirer « ${g.label} » ?`, text: `Les avis des ${n} élève${n > 1 ? 's' : ''} de ce groupe et l’appréciation sur le groupe seront effacés.`, ok: 'Retirer', danger: true })) return;
      flush(); const undo = cs.removeGroup(st.classId, st.t, subject, group); refresh(); undoToast(g.label + ' retiré', undo);
    },
    async clearImport(el) {
      const s = cs.subjects(st.classId).find(x => x.id === el.dataset.id);
      if (!await confirmDialog({ title: `Effacer les avis de ${s?.name} ?`, text: `Les avis importés pour le trimestre ${st.t} seront effacés. L’appréciation sur la classe est conservée.`, ok: 'Effacer', danger: true })) return;
      const undo = cs.clearImport(st.classId, st.t, el.dataset.id); refresh(); undoToast('Avis effacés', undo);
    },
    // Import
    impTeacher(el) { st.imp.teacher = el.value; },
    orphanGroup(el) { if (!el.value) return; cs.setAvisGroup(el.dataset.student, st.t, el.dataset.subject, el.value); st.openOrphans = el.dataset.subject; refresh(); },
    avisGroup(el) { if (!el.value) return; cs.setAvisGroup(st.studentId, st.t, el.dataset.subject, el.value); refresh(); toast({ text: 'Groupe enregistré pour cet élève' }); },
    // Appréciation générale de la classe
    generaleText(el) {
      const box = el.closest('.cc-generale').querySelector('[data-count]'), n = el.value.length;
      box.textContent = n + ' / ' + MAX_CLASSE; box.classList.toggle('over', n > MAX_CLASSE);
      const v = el.value, t = st.t, c = st.classId; later('generale', () => cs.setGenerale(c, t, v));
    },
    async copyText(el) {
      flush();
      const ta = document.querySelector(el.dataset.target), text = (ta?.value || '').trim();
      if (!text) { toast({ text: 'Le texte est vide.' }); return; }
      try { await navigator.clipboard.writeText(text); } catch { ta.select(); document.execCommand('copy'); }
      toast({ text: 'Texte copié : collez-le dans Pronote' });
    },
    iaMode(el) { st.iaMode = el.dataset.key; refresh(); },
    aiClassText(el) { st.aiClassText = el.value; },
    readClassAI() {
      st.aiClass = parseClassResponse(st.aiClassText) || null;
      if (!st.aiClass) toast({ text: 'Collez d’abord la réponse de l’IA.' });
      refresh();
    },
    async applyClassAI() {
      const cur = cs.generale(st.classId, st.t);
      if (cur && cur !== st.aiClass && !await confirmDialog({ title: 'Remplacer l’appréciation générale ?', text: 'Le texte actuel de l’appréciation générale de la classe sera remplacé (Annuler reste possible juste après).', ok: 'Remplacer' })) return;
      flush();
      const undo = cs.setGenerale(st.classId, st.t, st.aiClass);
      st.aiClass = null; st.aiClassText = ''; st.tab = 'matieres'; refresh();
      undoToast('Appréciation générale enregistrée', undo);
    },
    async copyClassExport() {
      const text = classExportData(db.get('classes', st.classId)).text;
      try { await navigator.clipboard.writeText(text); toast({ text: 'Texte copié : collez-le dans l’IA' }); }
      catch { const ta = document.querySelector('.cc-export-classe'); ta.select(); document.execCommand('copy'); toast({ text: 'Texte copié' }); }
    },
    downloadClassExport() {
      const c = db.get('classes', st.classId);
      download(`conseil-${(c.level || 'classe').replace(/\W+/g, '')}-T${st.t}-classe-anonyme.txt`, classExportData(c).text);
    },
    classTeacher(el) { const { id } = el.dataset, v = el.value.trim(), t = st.t, c = st.classId; later('cteach' + id, () => cs.setClassTeacher(c, t, id, v)); },
    groupTeacher(el) { const { subject, group } = el.dataset, v = el.value.trim(), t = st.t, c = st.classId; later('gteach' + group, () => cs.setGroup(c, t, subject, group, { teacher: v })); },
    startImport(el) { flush(); const mode = el.dataset.mode || 'replace'; st.imp = { subjectId: el.dataset.id, mode, teacher: mode === 'add' ? '' : cs.knownTeacher(st.classId, st.t, el.dataset.id), fileName: '', table: null, mapping: {}, rows: null, matches: [], skipped: [] }; refresh(); },
    cancelImport() { st.imp = null; refresh(); },
    async file(el) {
      const f = el.files && el.files[0]; if (!f) return;
      try {
        const table = parseCSV(await readText(f));
        st.imp.table = table; st.imp.fileName = f.name; st.imp.mapping = guessMapping(table.header);
        recompute(db.get('classes', st.classId));
      } catch (e) { toast({ text: 'Lecture impossible : ' + e.message, ms: 6000 }); }
      refresh();
    },
    mapField(el) { st.imp.mapping[el.dataset.key] = Number(el.value); recompute(db.get('classes', st.classId)); refresh(); },
    matchRow(el) { st.imp.matches[Number(el.dataset.i)] = el.value; refresh(); },
    async matchOrder() {
      // Pour un groupe de plus, on n'associe qu'aux élèves encore sans avis dans cette matière.
      const done = new Set(st.imp.mode === 'add' ? cs.avisOfSubject(st.classId, st.t, st.imp.subjectId).map(a => a.studentId) : []);
      const pupils = cs.pupils(st.classId, st.t).filter(p => !done.has(p.id)), n = st.imp.rows.length;
      if (n !== pupils.length && !await confirmDialog({ title: 'Associer dans l’ordre ?', text: `Le fichier contient ${n} lignes pour ${pupils.length} élèves ${done.size ? 'encore sans avis' : 'dans la classe'} : vérifiez bien chaque ligne ensuite.`, ok: 'Associer' })) return;
      st.imp.matches = st.imp.rows.map((_, i) => pupils[i]?.id || ''); refresh();
    },
    async saveImport() {
      const imp = st.imp, ids = imp.matches.filter(Boolean);
      if (new Set(ids).size !== ids.length) { toast({ text: 'Un même élève est choisi pour deux lignes : corrigez avant d’enregistrer.', ms: 5000 }); return; }
      const add = imp.mode === 'add', had = cs.avisOfSubject(st.classId, st.t, imp.subjectId).length;
      if (!add && had && !await confirmDialog({ title: 'Remplacer tous les avis déjà importés ?', text: `Les ${had} avis de cette matière pour le trimestre ${st.t} (tous groupes) seront remplacés par ceux du fichier. Pour ajouter un autre groupe, utilisez plutôt « + Ajouter un groupe ».`, ok: 'Tout remplacer', danger: true })) return;
      const rows = imp.rows.map((r, i) => ({ ...r, studentId: imp.matches[i] })).filter(r => r.studentId);
      const undo = cs.saveImport(st.classId, st.t, imp.subjectId, rows, imp.fileName, { replaceAll: !add, teacher: imp.teacher || '' });
      const total = cs.avisOfSubject(st.classId, st.t, imp.subjectId).length;
      st.imp = null; refresh(); undoToast(add ? `${rows.length} avis ajoutés · ${total} élèves au total` : `${rows.length} avis enregistrés`, undo);
    },
    // IA
    ton(el) { st.ton = el.dataset.key; refresh(); },
    withClass(el) { st.withClass = el.checked; refresh(); },
    withAbs(el) { st.withAbs = el.checked; refresh(); },
    async copyExport() {
      const c = db.get('classes', st.classId), ex = exportData(c);
      cs.saveExportCodes(st.classId, st.t, ex.codes);
      try { await navigator.clipboard.writeText(ex.text); toast({ text: 'Texte copié : collez-le dans l’IA' }); }
      catch { const ta = document.querySelector('.cc-export'); ta.select(); document.execCommand('copy'); toast({ text: 'Texte copié' }); }
    },
    downloadExport() {
      const c = db.get('classes', st.classId), ex = exportData(c);
      cs.saveExportCodes(st.classId, st.t, ex.codes);
      download(`conseil-${(c.level || 'classe').replace(/\W+/g, '')}-T${st.t}-anonyme.txt`, ex.text);
    },
    aiText(el) { st.aiText = el.value; },
    readAI() {
      st.ai = parseAIResponse(st.aiText); st.aiMentions = parseAIMentions(st.aiText);
      if (!st.ai.size) toast({ text: 'Aucune ligne « E01 : … » trouvée dans la réponse.', ms: 5000 });
      refresh();
    },
    overwrite(el) { st.overwrite = el.checked; },
    applyAI() {
      const codes = cs.exportCodes(st.classId, st.t) || exportData(db.get('classes', st.classId)).codes;
      const items = [], ments = st.aiMentions || new Map();
      let n = 0;
      for (const code of new Set([...st.ai.keys(), ...ments.keys()])) {
        const s = db.get('students', codes[code]); if (!s) continue;
        const text = st.ai.get(code), keep = !text || (!st.overwrite && cs.eleve(s.id, st.t)?.globale);
        if (!keep) n++;
        if (keep && !ments.has(code)) continue;
        items.push({ studentId: s.id, globale: keep ? undefined : restoreName(text, s.prenom), ia: ments.get(code) });
      }
      if (!items.length) { toast({ text: 'Rien à enregistrer (cochez « Remplacer » pour écraser les textes existants).', ms: 5000 }); return; }
      const undo = cs.setGlobales(st.t, items, { overwrite: st.overwrite });
      const m = items.filter(x => x.ia).length;
      st.ai = null; st.aiMentions = null; st.aiText = ''; st.tab = 'conseil'; refresh();
      undoToast(`${n} appréciation${n > 1 ? 's' : ''} enregistrée${n > 1 ? 's' : ''}` + (m ? ` · ${m} mention${m > 1 ? 's' : ''} proposée${m > 1 ? 's' : ''}` : ''), undo);
    },
    // Élève par élève
    pick(el) { if (!el.dataset.id) return; flush(); st.studentId = el.dataset.id; refresh(); },
    openStudent(el) { st.studentId = el.dataset.id; st.tab = 'conseil'; refresh(); },
    globale(el) {
      const n = el.value.length, box = el.closest('.cc-bilan').querySelector('[data-count]');
      box.textContent = n + ' / ' + MAX_GLOBALE; box.classList.toggle('over', n > MAX_GLOBALE);
      const sid = st.studentId, t = st.t, v = el.value; later('g' + sid, () => cs.setEleve(sid, t, { globale: v }));
    },
    globaleNow() { flush(); },
    async copyGlobale(el) {
      flush();
      const ta = el.closest('.cc-bilan').querySelector('.cc-globale'), text = ta.value.trim();
      if (!text) { toast({ text: 'L’appréciation globale est vide.' }); return; }
      try { await navigator.clipboard.writeText(text); }
      catch { ta.select(); document.execCommand('copy'); }
      toast({ text: 'Appréciation copiée : collez-la dans Pronote' });
    },
    notes(el) { const sid = st.studentId, t = st.t, v = el.value; later('n' + sid, () => cs.setEleve(sid, t, { notes: v })); },
    notesNow() { flush(); },
    mention(el) { flush(); cs.setEleve(st.studentId, st.t, { mention: el.value, mentionChoix: 'oui' }); refresh(); },
    mentionChoix(el) { flush(); cs.setEleve(st.studentId, st.t, { mentionChoix: el.dataset.key }); refresh(); },
    debat(el) { flush(); cs.setEleve(st.studentId, st.t, { debat: el.checked ? 'oui' : '' }); refresh(); },
    debatNote(el) { const sid = st.studentId, t = st.t, v = el.value; later('d' + sid, () => cs.setEleve(sid, t, { debatNote: v })); },
    withMention(el) { st.withMention = el.checked; refresh(); },
    withFiche(el) { st.withFiche = el.checked; refresh(); },
    takeMentionIA() {
      flush();
      const b = cs.eleve(st.studentId, st.t) || {}, raison = b.mentionIADebat && b.mentionIADebat !== 'oui' ? b.mentionIADebat : '';
      cs.setEleve(st.studentId, st.t, b.mentionIA ? { mention: b.mentionIA, mentionChoix: 'oui', debat: b.mentionIADebat ? 'oui' : '', debatNote: raison || b.debatNote || '' } : { mentionChoix: 'non' });
      refresh();
    },
  },
};
