// conseil-rules.js — Règles du conseil de classe (sans stockage) : matières, lecture des CSV de bulletins,
// correspondance des colonnes et des élèves, export anonyme pour une IA et relecture de sa réponse.

export const MAX_GLOBALE = 300;

// Matières proposées d'office (identifiants stables) ; les autres (langues, options) s'ajoutent à la main.
export const DEFAULT_SUBJECTS = [
  ['francais', 'Français'], ['maths', 'Mathématiques'], ['histgeo', 'Histoire-Géographie'],
  ['physique', 'Sciences physiques'], ['svt', 'SVT'], ['techno', 'Technologie'],
  ['eps', 'EPS'], ['musique', 'Éducation musicale'], ['arts', 'Arts appliqués'],
].map(([id, name]) => ({ id, name }));

export const SUGGESTIONS = ['LV1 Anglais', 'LV2 Espagnol', 'LV2 Allemand', 'LV2 Italien', 'Latin', 'Grec', 'LCA', 'Chorale',
  'Arts plastiques', 'Section européenne', 'Section sportive', 'Vie de classe'];

export const MENTIONS = [
  ['', 'Aucune'], ['encouragements', 'Encouragements'], ['compliments', 'Compliments'], ['felicitations', 'Félicitations'],
  ['mg-travail', 'Mise en garde (travail)'], ['mg-comportement', 'Mise en garde (comportement)'], ['mg-deux', 'Mise en garde (travail et comportement)'],
];
export const mentionLabel = k => (MENTIONS.find(m => m[0] === k) || ['', ''])[1];

// Champs de l'outil auxquels on associe une colonne du fichier.
export const FIELDS = [
  { key: 'eleve', label: 'Élève (nom et prénom)', required: true, hints: ['eleve', 'nom', 'nom prenom', 'identite'] },
  { key: 'abs', label: 'Absences', hints: ['h abs', 'abs', 'absences', 'heures d absence'] },
  { key: 'ret', label: 'Retards', hints: ['ret', 'retards', 'retard'] },
  { key: 'moy', label: 'Moyenne', hints: ['moy', 'moyenne', 'moy eleve'] },
  { key: 'pos', label: 'Position / niveau de maîtrise', hints: ['pos', 'position', 'positionnement', 'niveau'] },
  { key: 'app', label: 'Appréciation', hints: ['app a appreciations', 'appreciation', 'appreciations', 'app'] },
];

export const norm = v => String(v ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

// ---------- Lecture du CSV ----------
// Accepte ; , ou tabulation, les champs entre guillemets (y compris sur plusieurs lignes) et le BOM.
export function detectDelimiter(text) {
  const first = String(text).replace(/^﻿/, '').split(/\r?\n/)[0] || '';
  const count = c => first.split(c).length - 1;
  return [';', '\t', ','].reduce((best, c) => (count(c) > count(best) ? c : best), ',');
}
export function parseCSV(text, delimiter = detectDelimiter(text)) {
  text = String(text).replace(/^﻿/, '');
  const rows = []; let row = [], value = '', quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') { value += '"'; i++; }
      else if (c === '"') quoted = false;
      else value += c;
    } else if (c === '"' && value === '') quoted = true;
    else if (c === delimiter) { row.push(value); value = ''; }
    else if (c === '\r' || c === '\n') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(value); if (row.some(v => v.trim())) rows.push(row); row = []; value = '';
    } else value += c;
  }
  row.push(value); if (row.some(v => v.trim())) rows.push(row);
  if (rows.length < 2) throw new Error('Le fichier ne contient pas de ligne d’élève sous la ligne de titres.');
  const width = Math.max(...rows.map(r => r.length));
  const header = rows.shift().map((h, i) => h.trim() || 'Colonne ' + (i + 1));
  while (header.length < width) header.push('Colonne ' + (header.length + 1));
  return { header, rows: rows.map(r => header.map((_, i) => (r[i] ?? '').trim())) };
}

// Propose une colonne pour chaque champ d'après les titres (« H.Abs. », « Moy. », « App. A : Appréciations »…).
export function guessMapping(header) {
  const h = header.map(norm), used = new Set(), map = {};
  for (const f of FIELDS) {
    let found = -1;
    for (const hint of f.hints) { found = h.findIndex((x, i) => !used.has(i) && x === hint); if (found >= 0) break; }
    if (found < 0) for (const hint of f.hints) { found = h.findIndex((x, i) => !used.has(i) && hint.length > 3 && x.includes(hint)); if (found >= 0) break; }
    if (found >= 0) { map[f.key] = found; used.add(found); } else map[f.key] = -1;
  }
  return map;
}

// Lignes de l'outil à partir du tableau et des colonnes choisies. Les lignes sans élève (totaux) sont écartées.
export function buildRows(table, mapping) {
  if (!(mapping.eleve >= 0)) throw new Error('Choisissez la colonne qui contient le nom des élèves.');
  const cell = (r, k) => (mapping[k] >= 0 ? (r[mapping[k]] || '').trim() : '');
  const rows = [], skipped = [];
  table.rows.forEach((r, i) => {
    const name = cell(r, 'eleve');
    if (!name) { skipped.push(i + 2); return; }
    rows.push({ line: i + 2, name, abs: cell(r, 'abs'), ret: cell(r, 'ret'), moy: cell(r, 'moy'), pos: cell(r, 'pos'), app: cell(r, 'app') });
  });
  return { rows, skipped };
}

// ---------- Correspondance avec les élèves de la classe ----------
const tokens = s => norm(s).split(' ').filter(Boolean);
const sameSet = (a, b) => a.length === b.length && a.every(x => b.includes(x));
const inside = (small, big) => small.length > 0 && small.every(x => big.includes(x));
// students : [{ id, nom, prenom }]. Renvoie pour chaque ligne l'id de l'élève reconnu, ou '' si inconnu ou ambigu.
export function matchStudents(rows, students) {
  const st = students.map(s => ({ id: s.id, t: tokens([s.nom, s.prenom].join(' ')) }));
  const taken = new Set();
  const pick = (row, test) => { const found = st.filter(s => test(s.t, tokens(row.name))); return found.length === 1 ? found[0].id : ''; };
  const out = rows.map(row => pick(row, sameSet));
  out.forEach(id => id && taken.add(id));
  rows.forEach((row, i) => {
    if (out[i]) return;
    const id = pick(row, (s, r) => inside(s, r) || inside(r, s));
    if (id && !taken.has(id)) { out[i] = id; taken.add(id); }
  });
  return out;
}

// ---------- Valeurs ----------
export function toNumber(v) {
  const m = String(v ?? '').trim().replace(',', '.').match(/^-?\d+(\.\d+)?$/);
  return m ? Number(m[0]) : null;
}
export const fmtNum = n => (n == null ? '' : (Math.round(n * 100) / 100).toLocaleString('fr-FR'));
export function average(values) {
  const nums = values.map(toNumber).filter(n => n != null);
  return nums.length ? nums.reduce((a, b) => a + b, 0) / nums.length : null;
}
// « 27h00 », « 3h30 » ou « 4 » → heures (nombre), sinon null.
export function hours(v) {
  const s = String(v ?? '').trim();
  const m = s.match(/^(\d+)\s*h\s*(\d{0,2})$/i);
  if (m) return Number(m[1]) + (m[2] ? Number(m[2]) / 60 : 0);
  return toNumber(s);
}
export function fmtHours(h) {
  if (h == null) return '';
  const hh = Math.floor(h), mm = Math.round((h - hh) * 60);
  return hh + 'h' + String(mm).padStart(2, '0');
}

// ---------- Anonymisation ----------
// Remplace les noms et prénoms des élèves de la classe : [Prénom] pour l'élève concerné, [un autre élève] pour les autres.
// Seuls les mots commençant par une majuscule sont remplacés (« Rose » oui, « rose » non).
function nameWords(s) {
  const set = new Set();
  for (const part of [s.prenom, s.nom]) {
    const n = norm(part);
    if (n.length >= 2) set.add(n);
    for (const t of n.split(' ')) if (t.length >= 3) set.add(t);
  }
  return set;
}
export function anonymize(text, self, others = []) {
  const mine = nameWords(self || {});
  const theirs = new Set();
  for (const o of others) if (!self || o.id !== self.id) for (const w of nameWords(o)) if (!mine.has(w)) theirs.add(w);
  return String(text || '').replace(/\p{Lu}[\p{L}]*(?:[-‐][\p{L}]+)*/gu, w => {
    const n = norm(w);
    if (mine.has(n)) return '[Prénom]';
    if (theirs.has(n)) return '[un autre élève]';
    return w;
  });
}
// Noms encore présents (même en minuscules) : à signaler avant l'envoi.
export function remainingNames(text, students) {
  const words = new Set(norm(text).split(' '));
  const found = new Set();
  for (const s of students) for (const w of nameWords(s)) if (!w.includes(' ') && words.has(w)) found.add(w);
  return [...found];
}

export const codeOf = i => 'E' + String(i + 1).padStart(2, '0');

const TONS = {
  il: 'à la troisième personne (« Il / Elle… »)',
  vous: 'en s’adressant à l’élève au vouvoiement (« Vous… »)',
  tu: 'en s’adressant à l’élève au tutoiement (« Tu… »)',
};
export const TON_LABELS = [['il', 'Il / Elle'], ['vous', 'Vous'], ['tu', 'Tu']];

// Texte à copier dans une IA. pupils : [{ code, mention, subjects:[{ name, moy, pos, abs, app }] }] déjà anonymisés.
export function buildExport({ level, trimester, pupils, classTexts = [], ton = 'il', withAbsences = true, max = MAX_GLOBALE }) {
  const L = [];
  L.push('CONSIGNE');
  L.push(`Tu es professeur principal d’une classe de ${level || 'collège'}. Pour chaque élève ci-dessous, identifié par un code, rédige l’appréciation globale du bulletin du trimestre ${trimester}.`);
  L.push(`- ${max} caractères maximum, espaces compris (c’est impératif).`);
  L.push('- Construction en trois temps : 1) un constat, avec les points positifs et, si besoin, les points négatifs ; 2) un axe d’amélioration concret ; 3) un encouragement, des félicitations ou une mise en garde selon le profil.');
  L.push(`- Rédige ${TONS[ton] || TONS.il}.`);
  L.push('- Accords : suis l’« accord » indiqué pour l’élève (féminin ou masculin ; « non genré » : aucun accord ni pronom genré, seulement des tournures neutres). Sans indication, déduis-le des appréciations des professeurs, ou emploie des tournures neutres en cas de doute, sans écriture inclusive.');
  L.push('- Appuie-toi uniquement sur les éléments fournis (appréciations des professeurs, moyennes, positions' + (withAbsences ? ', absences' : '') + ') ; n’invente rien et ne cite pas les matières une par une.');
  L.push('- Si une mention est indiquée, l’appréciation doit être cohérente avec elle.');
  L.push('- N’écris aucun nom. Si tu veux nommer l’élève, écris exactement [Prénom].');
  L.push('');
  L.push('FORMAT DE RÉPONSE');
  L.push('Une seule ligne par élève, sous la forme « E01 : appréciation », sans titre ni commentaire.');
  L.push('');
  L.push('DONNÉES');
  L.push(`Classe de ${level || 'collège'} · trimestre ${trimester} · ${pupils.length} élève${pupils.length > 1 ? 's' : ''}`);
  const ct = classTexts.filter(c => c.text && c.text.trim());
  if (ct.length) {
    L.push('');
    L.push('Appréciations des professeurs sur la classe ou sur leur groupe (contexte) :');
    for (const c of ct) L.push(`- ${c.name} : ${oneLine(c.text)}`);
  }
  for (const p of pupils) {
    L.push('');
    const head = [p.code];
    if (p.accord) head.push('accord ' + p.accord);
    if (p.moyenne != null) head.push('moyenne indicative ' + fmtNum(p.moyenne));
    if (withAbsences && p.absences) head.push('absences ' + fmtHours(p.absences));
    if (p.mention) head.push('mention envisagée : ' + mentionLabel(p.mention));
    L.push(head.join(' · '));
    const subs = p.subjects.filter(s => s.app || s.moy || s.pos);
    if (!subs.length) L.push('- Aucune appréciation disponible.');
    for (const s of subs) {
      const info = [s.moy && 'moy. ' + s.moy, s.pos && 'position : ' + s.pos, withAbsences && s.abs && 'abs. ' + s.abs].filter(Boolean).join(' ; ');
      L.push(`- ${s.name}${info ? ' (' + info + ')' : ''} : ${s.app ? oneLine(s.app) : '—'}`);
    }
  }
  return L.join('\n');
}
// ---------- Appréciation générale de la classe ----------
export const MAX_CLASSE = 500;
// Répartition en quatre niveaux (rouge, jaune, vert clair, vert foncé) : moins de 8, 8 à 12, 12 à 16, 16 et plus.
export function levelCounts(values) {
  const out = [0, 0, 0, 0];
  for (const n of values.map(toNumber).filter(x => x != null)) out[n < 8 ? 0 : n < 12 ? 1 : n < 16 ? 2 : 3]++;
  return out;
}
const levelsText = c => `${c[0]} sous 8, ${c[1]} entre 8 et 12, ${c[2]} entre 12 et 16, ${c[3]} à 16 ou plus`;
// subjects : [{ name, moyenne, levels:[4], texts:[{ label, text }] }] ; globales : textes déjà anonymisés.
export function buildClassExport({ level, trimester, count, moyenne, levels, subjects = [], mentions = {}, globales = [], max = MAX_CLASSE }) {
  const L = [];
  L.push('CONSIGNE');
  L.push(`Tu es professeur principal d’une classe de ${level || 'collège'}. Rédige l’appréciation générale de la classe pour le bulletin et le conseil du trimestre ${trimester}.`);
  L.push(`- ${max} caractères maximum, espaces compris (c’est impératif).`);
  L.push('- Construction en trois temps : 1) un constat sur la classe (ambiance, travail, participation, résultats), avec les points positifs et, si besoin, les points négatifs ; 2) un ou deux axes d’amélioration collectifs et concrets ; 3) un encouragement, des félicitations ou une mise en garde pour la suite.');
  L.push('- Rédige à la troisième personne (« La classe… », « Le groupe… »), sans nommer d’élève ni de professeur, et sans citer les matières une par une.');
  L.push('- Appuie-toi uniquement sur les éléments fournis ; n’invente rien.');
  L.push('');
  L.push('FORMAT DE RÉPONSE');
  L.push('Uniquement le texte de l’appréciation, sans titre ni commentaire.');
  L.push('');
  L.push('DONNÉES');
  L.push(`Classe de ${level || 'collège'} · trimestre ${trimester} · ${count} élève${count > 1 ? 's' : ''}`);
  if (moyenne != null) L.push(`Moyenne indicative de la classe : ${fmtNum(moyenne)}` + (levels ? ` (élèves : ${levelsText(levels)})` : ''));
  const ment = Object.entries(mentions).filter(([, n]) => n);
  if (ment.length) L.push('Mentions envisagées : ' + ment.map(([k, n]) => `${mentionLabel(k)} ${n}`).join(', '));
  const subs = subjects.filter(s => s.moyenne != null || s.texts.some(t => t.text));
  if (subs.length) {
    L.push('');
    L.push('Par matière (moyenne de la classe, répartition des élèves, appréciation du professeur sur la classe ou le groupe) :');
    for (const s of subs) {
      L.push(`- ${s.name}${s.moyenne != null ? ' · moyenne ' + fmtNum(s.moyenne) : ''}${s.levels && s.levels.some(Boolean) ? ' · ' + levelsText(s.levels) : ''}`);
      for (const t of s.texts.filter(x => x.text)) L.push(`  ${t.label ? t.label + ' : ' : ''}${oneLine(t.text)}`);
    }
  }
  const g = globales.filter(Boolean);
  if (g.length) {
    L.push('');
    L.push(`Appréciations globales des élèves (${g.length}) :`);
    for (const t of g) L.push('- ' + oneLine(t));
  }
  return L.join('\n');
}
// Réponse de l'IA pour la classe : le texte seul (titre, guillemets et gras retirés).
export function parseClassResponse(text) {
  return String(text || '').replace(/\*\*/g, '').split(/\r?\n/).map(l => l.trim()).filter(Boolean)
    .filter((l, i, a) => !(i === 0 && a.length > 1 && /^(voici|appr[ée]ciation g[ée]n[ée]rale)\b[^.]*:?$/i.test(l)))
    .join(' ').replace(/^appr[ée]ciation g[ée]n[ée]rale[^:]*:\s*/i, '').replace(/^[«"“]\s*|\s*[»"”]$/g, '').trim();
}
const oneLine = s => String(s).replace(/\s*\n+\s*/g, ' ').trim();

// Réponse de l'IA → Map code → texte. Accepte « E01 : … », « **E01** — … », ou le code seul sur une ligne puis le texte.
export function parseAIResponse(text) {
  const out = new Map(); let cur = null;
  for (const line of String(text || '').split(/\r?\n/)) {
    const m = line.match(/^[\s>*#_\-•]*\**\s*(E\d{1,3})\b\s*\**\s*[:\-–—|.)]*\s*(.*)$/i);
    if (m) { cur = 'E' + m[1].slice(1).padStart(2, '0'); out.set(cur, m[2].trim()); }
    else if (cur && line.trim()) out.set(cur, (out.get(cur) + ' ' + line.trim()).trim());
  }
  for (const [k, v] of out) out.set(k, v.replace(/^[«"“]\s*|\s*[»"”]$/g, '').replace(/\*\*/g, '').trim());
  for (const [k, v] of out) if (!v) out.delete(k);
  return out;
}
// Remet le prénom de l'élève à la place de [Prénom].
export const restoreName = (text, prenom) => String(text).replace(/\[\s*pr[ée]nom\s*\]/gi, prenom || 'l’élève');
