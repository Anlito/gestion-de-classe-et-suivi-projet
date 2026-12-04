import { parseCSV, guessMapping, buildRows, matchStudents, anonymize, parseAIResponse, restoreName, average, hours, buildExport, buildClassExport, parseClassResponse, levelCounts, parseAIMentions, mentionKey, mentionShown, mentionDebat } from '../js/conseil-rules.js';
export const tests = []; const test = (name, fn) => tests.push({ name, fn }); const eq = (a, b) => { if (JSON.stringify(a) !== JSON.stringify(b)) throw Error(`${JSON.stringify(a)} ≠ ${JSON.stringify(b)}`); };
const CSV = 'Élève,H.Abs.,Ret.,N.Notes,Moy.,Pos.,App. A : Appréciations\nDURAND Léa,1h00,,3 sur 3,"14,5",,"Bon trimestre, Léa travaille bien.\nContinuez !"\nPETIT Tom,,1,3 sur 3,"9,25",,Trop de bavardages.\n,12h00,1,,"11,8",,\n';
test('Conseil : CSV avec virgules, guillemets et retour à la ligne', () => { const t = parseCSV(CSV); eq(t.header.length, 7); eq(t.rows.length, 3); eq(t.rows[0][6], 'Bon trimestre, Léa travaille bien.\nContinuez !'); });
test('Conseil : colonnes devinées d’après les titres Pronote', () => eq(guessMapping(parseCSV(CSV).header), { eleve: 0, abs: 1, ret: 2, moy: 4, pos: 5, app: 6 }));
test('Conseil : séparateur point-virgule détecté', () => eq(parseCSV('Élève;Moy.\nDURAND Léa;12,5\n').rows[0], ['DURAND Léa', '12,5']));
test('Conseil : ligne de total sans nom écartée', () => { const t = parseCSV(CSV), r = buildRows(t, guessMapping(t.header)); eq(r.rows.length, 2); eq(r.skipped, [4]); eq(r.rows[1].moy, '9,25'); });
test('Conseil : élèves reconnus sans accents ni ordre', () => eq(matchStudents([{ name: 'PETIT Tom' }, { name: 'DURAND Lea' }, { name: 'INCONNU Max' }], [{ id: 'a', nom: 'Durand', prenom: 'Léa' }, { id: 'b', nom: 'Petit', prenom: 'Tom' }]), ['b', 'a', '']));
test('Conseil : homonymes laissés à associer', () => eq(matchStudents([{ name: 'MARTIN' }], [{ id: 'a', nom: 'Martin', prenom: 'Léo' }, { id: 'b', nom: 'Martin', prenom: 'Zoé' }]), ['']));
test('Conseil : noms remplacés dans les appréciations', () => { const s = [{ id: 'a', nom: 'Durand', prenom: 'Léa' }, { id: 'b', nom: 'Petit', prenom: 'Tom' }]; eq(anonymize('Léa bavarde avec Tom, petit souci.', s[0], s), '[Prénom] bavarde avec [un autre élève], petit souci.'); });
test('Conseil : réponse de l’IA lue et prénom remis', () => { const m = parseAIResponse('Voici :\n**E01** : [Prénom] progresse.\nE2 - Bon\ntrimestre.'); eq([...m], [['E01', '[Prénom] progresse.'], ['E02', 'Bon trimestre.']]); eq(restoreName(m.get('E01'), 'Léa'), 'Léa progresse.'); });
test('Conseil : moyenne et heures', () => { eq(average(['14,5', 'Abs', '9,5']), 12); eq(hours('3h30'), 3.5); });
test('Conseil : export sans nom avec consigne de 300 caractères', () => { const t = buildExport({ level: '4e', trimester: 1, pupils: [{ code: 'E01', moyenne: 12, subjects: [{ name: 'Anglais', moy: '12', app: '[Prénom] participe.' }] }] }); eq(t.includes('300 caractères maximum'), true); eq(t.includes('E01 · moyenne indicative 12'), true); });
test('Conseil : appréciation générale, réponse de l’IA nettoyée', () => { eq(parseClassResponse('Voici l’appréciation générale :\n\n**« La classe progresse. »**'), 'La classe progresse.'); eq(parseClassResponse('Appréciation générale : Classe sérieuse.'), 'Classe sérieuse.'); });
test('Conseil : export de classe avec répartition en quatre niveaux', () => { eq(levelCounts(['5', '9,5', '13', '17', 'Abs']), [1, 1, 1, 1]); const t = buildClassExport({ level: '4e', trimester: 2, count: 2, moyenne: 11, levels: [0, 1, 1, 0], subjects: [{ name: 'Maths', moyenne: 11, levels: [0, 1, 1, 0], texts: [{ label: 'groupe 1', text: 'Bien' }] }], globales: ['l’élève progresse.'] }); eq(t.includes('500 caractères maximum'), true); eq(t.includes('groupe 1 : Bien'), true); eq(t.includes('Appréciations globales des élèves (1)'), true); });
test('Conseil : mentions de l’IA lues à part de l’appréciation', () => {
  const r = 'E01 : [Prénom] progresse bien.\nE01 mention : Compliments · à débattre : moyenne juste sous 14\n**E02** : Trimestre fragile.\n**E02 mention** : Mise en garde (travail)\nE03 : Bon trimestre.\nE03 mention : aucune';
  eq([...parseAIResponse(r)], [['E01', '[Prénom] progresse bien.'], ['E02', 'Trimestre fragile.'], ['E03', 'Bon trimestre.']]);
  eq([...parseAIMentions(r)], [['E01', { mention: 'compliments', debat: true, raison: 'moyenne juste sous 14' }], ['E02', { mention: 'mg-travail', debat: false, raison: '' }], ['E03', { mention: '', debat: false, raison: '' }]]);
  eq([mentionKey('Félicitations'), mentionKey('Mise en garde travail et comportement'), mentionKey('bravo')], ['felicitations', 'mg-deux', null]);
});
test('Conseil : mention affichée seulement si « Oui »', () => {
  eq([mentionShown({ mention: 'compliments' }), mentionShown({ mention: 'compliments', mentionChoix: 'non' }), mentionShown({ mention: 'compliments', mentionChoix: 'oui', debat: 'oui' }) && mentionDebat({ mention: 'compliments', mentionChoix: 'oui', debat: 'oui' })], ['compliments', '', true]);
  const t = buildExport({ trimester: 1, pupils: [{ code: 'E01', mention: 'compliments', debat: true, subjects: [] }] });
  eq([t.includes('E01 mention : Compliments'), t.includes('mention envisagée : Compliments (fait débat)'), buildExport({ trimester: 1, pupils: [], withMention: false }).includes('MENTION')], [true, true, false]);
});
test('Conseil : consigne en phrases simples et concrètes, exemple selon le style', () => {
  const t = buildExport({ trimester: 1, pupils: [], ton: 'vous' }), c = buildClassExport({ trimester: 1, count: 0 });
  eq([t.includes('pas de style télégraphique'), t.includes('action précise'), buildExport({ trimester: 1, pupils: [], ton: 'vous', withFiche: false }).includes('« Un trimestre encourageant : vos progrès'), c.includes('ton chaleureux')], [true, true, true, true]);
});
test('Conseil : appréciation tournée avec les cases de la fiche des délégués', () => {
  const t = buildExport({ trimester: 1, pupils: [], ton: 'tu' });
  eq([t.includes('FICHE DES DÉLÉGUÉS'), t.includes('Ensemble satisfaisant / Ensemble correct'), t.includes('Prenez confiance en vous'), t.includes('« Ensemble correct, et c’est un trimestre encourageant. Tu es en net progrès'), buildExport({ trimester: 1, pupils: [], withFiche: false }).includes('FICHE')], [true, true, true, true, false]);
  eq([...parseAIResponse('E01 : Ensemble correct. Tu es sérieux.\nE01 fiche : Ensemble correct · Sérieux')], [['E01', 'Ensemble correct. Tu es sérieux.']]);
});
