// Fiches des délégués pour le conseil de classe : la grille à cocher (niveau, travail, comportement, conseils)
// du document « appréciations X3 », préremplie avec le nom de chaque élève et le trimestre, trois fiches par page A4.
import * as db from '../db.js';
import * as model from '../model.js';
import * as pp from '../pp.js';
import * as cs from '../conseil.js';
import { FICHE } from '../conseil-rules.js';
import { html, raw } from '../ui.js';
import { icon } from '../components.js';
import { go, refresh } from '../nav.js';

const PER_PAGE = 3;
const ROWS = Math.max(...FICHE.map(c => c.terms.length));

function fiche(s, c, t) {
  return html`<div class="fd-fiche">
    <div class="fd-head"><span class="fd-name"><span class="fd-lbl">NOM et Prénom :</span> ${s ? html`<strong><span class="upper">${s.nom}</span> ${s.prenom}</strong>` : ''}</span>
      <span class="fd-meta">${c.name} · Trimestre ${t} · ${model.schoolYear()}</span></div>
    <table class="fd-grid">
      <colgroup>${FICHE.map(() => html`<col><col style="width:5.5mm">`)}</colgroup>
      <thead><tr>${FICHE.map(col => html`<th colspan="2">${col.label.toUpperCase()}</th>`)}</tr></thead>
      <tbody>${Array.from({ length: ROWS }, (_, i) => html`<tr>${FICHE.map(col => col.terms[i]
        ? html`<td class="fd-term">${col.terms[i]}</td><td class="fd-box"><span></span></td>`
        : html`<td class="fd-term"></td><td class="fd-box"></td>`)}</tr>`)}</tbody>
    </table>
    <div class="fd-comment"><span class="fd-lbl">Appréciation / Commentaire :</span><div class="fd-line"></div><div class="fd-line"></div></div>
  </div>`;
}

let blanks = 0;
export default {
  render(params) {
    const c = db.get('classes', params.classId);
    if (!c || !pp.active(c.id)) { go('#/pp', { replace: true }); return null; }
    const t = [1, 2, 3].includes(Number(params.trimester)) ? Number(params.trimester) : model.trimester();
    const list = [...cs.pupils(c.id, t), ...Array(blanks).fill(null)];
    const pages = [];
    for (let i = 0; i < list.length; i += PER_PAGE) pages.push(list.slice(i, i + PER_PAGE));
    const back = '#/pp/classe/' + c.id + '/conseil-de-classe';
    return html`<div class="screen print-screen">
      ${raw('<style>@page { size: A4 portrait; margin: 8mm 10mm; }</style>')}
      <header class="topbar no-print">
        <a class="back" href="${back}">${icon.back}<span class="back-label">Conseil de classe</span></a>
        <div class="heading"><span class="title">Fiches des délégués · ${c.name}</span><span class="sub">${list.length} fiche${list.length > 1 ? 's' : ''} · ${pages.length} page${pages.length > 1 ? 's' : ''} A4</span></div>
        <div class="spacer"></div>
        <select class="input fd-trim" data-change="trimester" aria-label="Trimestre">${[1, 2, 3].map(k => html`<option value="${k}" ${k === t ? 'selected' : ''}>Trimestre ${k}</option>`)}</select>
        <label class="lbl fd-blanks">Fiches vierges<input class="input" type="number" min="0" max="12" value="${blanks}" data-change="blanks"></label>
        <span class="muted small hide-narrow">Imprimante : « Enregistrer au format PDF »</span>
        <button type="button" class="btn accent" data-click="print">Imprimer / PDF</button>
      </header>
      <main class="content doc-wrap"><div class="doc fd-doc">${pages.length ? pages.map(p => html`<section class="doc-page fd-page">${p.map(s => fiche(s, c, t))}</section>`)
        : html`<p class="doc-page">Aucun élève dans cette classe pour ce trimestre.</p>`}</div></main>
    </div>`;
  },
  actions: {
    print() { window.print(); },
    trimester(el) { const id = location.hash.split('/')[3]; go(`#/pp/classe/${id}/conseil-de-classe/fiches-delegues/${el.value}`, { replace: true }); },
    blanks(el) { blanks = Math.max(0, Math.min(12, Number(el.value) || 0)); refresh(); },
  },
};
