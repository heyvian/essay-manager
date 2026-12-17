const referenceStyles = {
  apa: { name: 'APA 7', heading: 'References' },
  mla: { name: 'MLA 9', heading: 'Works Cited' },
  chicago: { name: 'Chicago 18 · author-date', heading: 'References' },
};
const sourceTypes = {
  JOUR: 'article-journal', BOOK: 'book', CHAP: 'chapter', EDBOOK: 'book', THES: 'thesis',
  RPRT: 'report', ELEC: 'webpage', GEN: 'document',
};
const text = value => String(value ?? '').trim();
const escape = value => text(value).replace(/[&<>"']/g, char => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[char]);
const styleCache = new Map();
let runtime;

function citationNames(people) {
  return (people || []).map(person => {
    if (typeof person === 'object' && person) return person;
    const [family, ...given] = text(person).split(',');
    return given.length ? { family: family.trim(), given: given.join(',').trim() } : { literal: family };
  });
}

export function citationData(item) {
  if (item.csl) return { ...item.csl, id: item.id };
  const data = { id: item.id, type: sourceTypes[item.type] || 'document', title: item.title };
  const fields = { 'container-title': item.publication, publisher: item.publisher, 'publisher-place': item.place,
    volume: item.volume, issue: item.issue, edition: item.edition, genre: item.degree, DOI: item.doi,
    URL: item.url, ISBN: item.isbn, ISSN: item.issn, number: item.number };
  for (const [key, value] of Object.entries(fields)) if (text(value)) data[key] = text(value);
  if (text(item.start)) data.page = [text(item.start), item.end && text(item.end) !== text(item.start) ? text(item.end) : ''].filter(Boolean).join('-');
  const year = String(item.year || '').match(/^\d{4}$/);
  if (year) data.issued = { 'date-parts': [[Number(year[0])]] };
  if (item.authors?.length) data.author = citationNames(item.authors);
  if (item.editors?.length) data.editor = citationNames(item.editors);
  if (data.DOI) delete data.URL;
  return data;
}

async function formats(style) {
  const read = async path => {
    const r = await fetch(new URL('.' + path, import.meta.url));
    if (!r.ok) throw new Error('The selected citation style could not be loaded. Try again.');
    return r.text();
  };
  runtime ||= Promise.all([import('./csl/engine.js'), read('/csl/en-US.xml')]).catch(error => { runtime = null; throw error; });
  if (!styleCache.has(style)) styleCache.set(style, read('/csl/' + style + '.csl').catch(error => { styleCache.delete(style); throw error; }));
  const [[module, locale], definition] = await Promise.all([runtime, styleCache.get(style)]);
  return { CSL: module.default, locale, definition };
}

function sanitizeEntry(entry) {
  const doc = new DOMParser().parseFromString(entry, 'text/html');
  function walk(node) {
    if (node.nodeType === 3) return node.textContent.replace(/[&<>"']/g, char => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[char]);
    if (node.nodeType !== 1) return '';
    let html = Array.from(node.childNodes, walk).join('');
    const bold = /^(B|STRONG)$/.test(node.tagName) || node.style.fontWeight === 'bold';
    const italics = /^(I|EM)$/.test(node.tagName) || node.style.fontStyle === 'italic';
    if (bold) html = '<strong>' + html + '</strong>';
    if (italics) html = '<em>' + html + '</em>';
    if (node.tagName === 'SUP') html = '<sup>' + html + '</sup>';
    if (node.tagName === 'SUB') html = '<sub>' + html + '</sub>';
    if (node.tagName === 'A') {
      const url = node.getAttribute('href') || '';
      if (/^https:\/\//i.test(url)) html = '<a href="' + escape(url) + '" target="_blank" rel="noopener noreferrer">' + html + '</a>';
    }
    if (node.tagName === 'BR') return '<br>';
    return html;
  }
  return Array.from(doc.body.childNodes, walk).join('').trim();
}

async function makeEntries(items, style) {
  if (!items.length) return [];
  const { CSL, locale, definition } = await formats(style);
  const byId = new Map(items.map(item => [item.id, citationData(item)]));
  const processor = new CSL.Engine({ retrieveLocale: () => locale, retrieveItem: id => byId.get(id) }, definition, 'en-US');
  processor.setOutputFormat('html');
  processor.updateItems([...byId.keys()]);
  const result = processor.makeBibliography();
  if (!result) throw new Error('Add a citation before exporting.');
  return result[1].map((entry, i) => ({ id: result[0].entry_ids[i][0], html: sanitizeEntry(entry) }));
}

const decode = html => new DOMParser().parseFromString(html, 'text/html').body.textContent.trim();
const rtfText = value => String(value || '').split('').map(char => {
  if ('\\{}'.includes(char)) return '\\' + char;
  if (char === '\n') return '\\line ';
  const code = char.charCodeAt(0);
  return code > 127 ? '\\u' + (code > 32767 ? code - 65536 : code) + '?' : char;
}).join('');

function rtfEntry(html) {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  function walk(node) {
    if (node.nodeType === 3) return rtfText(node.textContent);
    const inside = Array.from(node.childNodes, walk).join('');
    if (node.tagName === 'EM') return '{\\i ' + inside + '}';
    if (node.tagName === 'STRONG') return '{\\b ' + inside + '}';
    if (node.tagName === 'SUP') return '{\\super ' + inside + '}';
    if (node.tagName === 'SUB') return '{\\sub ' + inside + '}';
    if (node.tagName === 'BR') return '\\line ';
    return inside;
  }
  return walk(doc.body).trim();
}

function download(text, type, filename) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1200);
}

const risTypes = { 'article-journal':'JOUR', book:'BOOK', chapter:'CHAP', thesis:'THES', report:'RPRT', webpage:'ELEC', document:'GEN' };
const bibTypes = { 'article-journal':'article', book:'book', chapter:'incollection', thesis:'thesis', report:'techreport', webpage:'online', document:'misc' };
const managerName = person => person.literal || [person.family, person.given].filter(Boolean).join(', ');
const entryYear = item => item.issued?.['date-parts']?.[0]?.[0] || '';

export function managerData(items, annotations, include, kind) {
  const records = items.map(item => {
    const data = citationData(item);
    delete data.note;
    const note = include ? text(annotations.get(item.id)) : '';
    return { ...data, ...(note ? { note } : {}) };
  });
  if (kind === 'json') return JSON.stringify(records, null, 2) + '\n';
  if (kind === 'ris') {
    const scalar = value => text(value).replace(/\s+/g, ' ');
    return records.map(record => {
      const [firstPage, lastPage] = text(record.page).split(/[-–]/,2);
      const authors = (record.author || []).map(person => ['AU', managerName(person)]);
      const editors = (record.editor || []).map(person => [record.type === 'chapter' ? 'A2' : 'ED', managerName(person)]);
      const fields = [['TY', risTypes[record.type] || 'GEN'], ...authors, ...editors, ['TI', record.title],
        [record.type === 'article-journal' ? 'JO' : 'T2', record['container-title']], ['PY', entryYear(record)],
        ['VL', record.volume], ['IS', record.issue], ['SP', firstPage], ['EP', lastPage], ['PB', record.publisher],
        ['CY', record['publisher-place']], ['ET', record.edition], ['DO', record.DOI], ['UR', record.URL],
        ['SN', record.ISBN || record.ISSN], ['N1', record.note]];
      return fields.filter(([,value]) => scalar(value)).map(([key,value]) => key + '  - ' + scalar(value)).join('\r\n') + '\r\nER  - ';
    }).join('\r\n\r\n') + '\r\n';
  }
  const tex = value => text(value).replace(/[\\{}%$&#_~^]/g, char => ({'\\':'\\textbackslash{}','{':'\\{','}':'\\}','%':'\\%','$':'\\$','&':'\\&','#':'\\#','_':'\\_','~':'\\textasciitilde{}','^':'\\textasciicircum{}'})[char]).replace(/\s+/g,' ');
  const names = people => (people || []).map(person => person.literal ? '{' + tex(person.literal) + '}' : tex(managerName(person))).join(' and ');
  const used = new Set();
  return records.map(record => {
    const root = text(record.author?.[0]?.family || record.author?.[0]?.literal || 'source').normalize('NFKD').replace(/[^A-Za-z0-9]+/g,'') + entryYear(record);
    let key = root;
    for (let i = 2; used.has(key); i++) key = root + '-' + i;
    used.add(key);
    const fields = [['author',names(record.author)],['editor',names(record.editor)],['title',tex(record.title)],
      [record.type === 'article-journal' ? 'journal' : 'booktitle',tex(record['container-title'])],['year',entryYear(record)],
      ['volume',tex(record.volume)],['number',tex(record.issue)],['pages',tex(record.page).replace(/[-–]/g,'--')],
      [record.type === 'thesis' ? 'school' : 'publisher',tex(record.publisher)],['address',tex(record['publisher-place'])],
      ['edition',tex(record.edition)],['doi',tex(record.DOI)],['url',tex(record.URL)],['isbn',tex(record.ISBN)],['issn',tex(record.ISSN)],['annote',tex(record.note)]];
    return '@' + (bibTypes[record.type] || 'misc') + '{' + key + ',\n' +
      fields.filter(([,value]) => value).map(([name,value]) => '  ' + name + ' = {' + value + '}').join(',\n') + '\n}';
  }).join('\n\n') + '\n';
}

function exportEntries(entries, style, notes, annotated, kind) {
  const heading = referenceStyles[style].heading;
  const title = (annotated ? 'Annotated ' : '') + heading;
  const stem = (annotated ? 'Annotated bibliography' : 'Bibliography') + ' - ' + referenceStyles[style].name.split(' · ')[0];
  const annotation = id => annotated ? text(notes.get(id)) : '';
  const plain = [title, ...entries.map(({id, html}) => decode(html) + (annotation(id) ? '\n\n' + annotation(id) : ''))].join('\n\n');
  const rich = '<h1>' + escape(title) + '</h1>' + entries.map(({id,html}) =>
    '<p style="margin:0 0 12pt .5in;text-indent:-.5in">' + html + '</p>' +
    (annotation(id) ? '<p style="margin:0 0 12pt .5in">' + escape(annotation(id)).replaceAll('\n', '<br>') + '</p>' : '')).join('');
  if (kind === 'copy') {
    const clipboard = navigator.clipboard;
    if (clipboard?.write && typeof ClipboardItem !== 'undefined') {
      return clipboard.write([new ClipboardItem({ 'text/html': new Blob([rich], { type: 'text/html' }),
        'text/plain': new Blob([plain], { type: 'text/plain' }) })]).catch(() => clipboard.writeText(plain));
    }
    return clipboard.writeText(plain);
  }
  if (kind === 'txt') download(plain, 'text/plain;charset=utf-8', stem + '.txt');
  else if (kind === 'html') download('<!doctype html><html lang="en"><meta charset="utf-8"><title>' + escape(title) + '</title><body>' + rich + '</body></html>', 'text/html;charset=utf-8', stem + '.html');
  else {
    const rtf = '{\\rtf1\\ansi\\uc1{\\fonttbl{\\f0 Times New Roman;}}\\f0\\fs24\n' +
      '\\pard\\qc\\b ' + rtfText(title) + '\\b0\\par\n' + entries.map(({id, html}) =>
        '\\pard\\li720\\fi-720\\sa180 ' + rtfEntry(html) + '\\par\n' +
        (annotation(id) ? '\\pard\\li720\\sa180 ' + rtfText(annotation(id)) + '\\par\n' : '')).join('') + '}';
    download(rtf, 'application/rtf', stem + '.rtf');
  }
  return Promise.resolve();
}

export function mountBibliography(root, options) {
  const find = name => root.querySelector('[data-bib="' + name + '"]');
  let records = [], entries = [], processed = new Map(), chosen = new Set(), known = new Set(), notes = new Map();
  const drafts = new Map();
  let level = 30, run = 0, notesLoaded = false, noteLoad, focused = '';
  root.querySelector('select[data-bib="style"]').innerHTML = Object.entries(referenceStyles).map(([key, style]) =>
    '<option value="' + key + '">' + escape(style.name) + '</option>').join('');

  function message(note) { find('status').textContent = note; }
  function reportSelection() {
    find('count').textContent = chosen.size + ' of ' + records.length + ' selected';
    find('export').disabled = !chosen.size;
    find('copy').disabled = !chosen.size;
  }
  function renderList() {
    const query = text(find('query').value).toLocaleLowerCase();
    const selectedOnly = find('selected-only').checked;
    const openNotes = new Set(Array.from(find('list').querySelectorAll('details[open]'), node => node.dataset.noteId));
    const focusControl = find('focus');
    if (focusControl) focusControl.hidden = !focused;
    const matching = entries.filter(entry => (!selectedOnly || chosen.has(entry.id)) && (!query ||
      [processed.get(entry.id)?.title, decode(entry.html), drafts.get(entry.id) || notes.get(entry.id)].filter(Boolean).join(' ').toLocaleLowerCase().includes(query)));
    const visible = focused ? entries.filter(entry => entry.id === focused) : matching;
    find('list').innerHTML = visible.slice(0, level).map(({id, html}) => {
      const item = processed.get(id);
      const saved = notes.get(id) || '';
      const note = drafts.get(id) ?? saved;
      return '<li class="bib-entry"><label class="bib-select"><input type="checkbox" data-choice="' + escape(id) + '" ' +
        (chosen.has(id) ? 'checked' : '') + ' aria-label="Include ' + escape(item.title) + '"><span class="bib-citation">' + html + '</span></label>' +
        '<details class="bib-note" data-note-id="' + escape(id) + '"' + (openNotes.has(id) || id === focused ? ' open' : '') + '><summary>' +
        (saved ? 'Edit annotation' : 'Add annotation') + '</summary><form data-note-form="' + escape(id) + '"><label class="sr-only" for="note-' + escape(id) +
        '">Annotation for ' + escape(item.title) + '</label><textarea id="note-' + escape(id) + '" maxlength="4000" rows="3" placeholder="Add a note about this source">' + escape(note) +
        '</textarea><button class="outline" type="submit">Save annotation</button></form></details></li>';
    }).join('') || '<li class="empty">' + (records.length ? 'No citations match this view.' : 'Add citations to build a bibliography.') + '</li>';
    find('more').hidden = level >= visible.length;
    reportSelection();
  }
  async function refresh() {
    const pass = ++run;
    try {
      if (!notesLoaded) {
        noteLoad ||= Promise.resolve(options.loadNotes()).then(data => { notes = new Map(Object.entries(data || {})); notesLoaded = true; });
        await noteLoad;
      }
      const formatted = await makeEntries(records, find('style').value);
      if (pass !== run) return;
      entries = formatted;
      message('');
      renderList();
    } catch (error) {
      if (pass === run) message(error.message || 'The bibliography could not load.');
      if (!notesLoaded) noteLoad = null;
    }
  }
  async function exportCurrent(kind) {
    const items = records.filter(item => chosen.has(item.id));
    if (!items.length) return;
    const style = find('style').value;
    const include = find('annotations').checked;
    try {
      const annotations = new Map([...notes, ...drafts]);
      if (['ris', 'bib', 'json'].includes(kind)) {
        const mime = { ris:'application/x-research-info-systems', bib:'application/x-bibtex', json:'application/json' };
        download(managerData(items, annotations, include, kind), mime[kind] + ';charset=utf-8',
          (include ? 'Annotated bibliography' : 'Bibliography') + '.' + kind);
      } else {
        const selected = await makeEntries(items, style);
        await exportEntries(selected, style, annotations, include, kind);
      }
      message(kind === 'copy' ? 'Bibliography copied.' : 'Bibliography exported.');
    } catch (error) { message(error.message || 'The bibliography could not be exported.'); }
  }
  root.addEventListener('change', event => {
    const control = event.target;
    if (control.dataset.choice) {
      if (control.checked) chosen.add(control.dataset.choice);
      else chosen.delete(control.dataset.choice);
      if (find('selected-only').checked) renderList(); else reportSelection();
    } else if (control === find('style')) refresh();
    else if (control === find('selected-only')) { level = 30; renderList(); }
  });
  find('query').addEventListener('input', () => { level = 30; renderList(); });
  root.addEventListener('input', event => {
    const form = event.target.closest('[data-note-form]');
    if (form) drafts.set(form.dataset.noteForm, event.target.value);
  });
  root.addEventListener('submit', async event => {
    if (!event.target.dataset.noteForm) return;
    event.preventDefault();
    const form = event.target;
    const id = form.dataset.noteForm;
    const area = form.querySelector('textarea');
    const button = form.querySelector('button');
    const value = area.value.trim();
    const previous = notes.get(id) || '';
    button.disabled = true;
    try {
      await options.saveNote(id, value);
      if (value) notes.set(id, value); else notes.delete(id);
      if (area.value.trim() === value) drafts.delete(id);
      message(value ? 'Annotation saved.' : 'Annotation cleared.');
      await options.onSave?.(button, { id, note: value, previous });
      form.closest('details').querySelector('summary').textContent = value ? 'Edit annotation' : 'Add annotation';
    } catch (error) { message(error.message || 'The annotation could not be saved.'); }
    finally { button.disabled = false; }
  });
  find('choose-all').addEventListener('click', () => { chosen = new Set(known); renderList(); });
  find('choose-none').addEventListener('click', () => { chosen.clear(); renderList(); });
  find('more').addEventListener('click', () => { level += 30; renderList(); });
  find('export').addEventListener('click', () => exportCurrent(find('format').value));
  find('copy').addEventListener('click', () => exportCurrent('copy'));
  return {
    setRecords(items) {
      const ids = new Set(items.map(item => item.id));
      chosen = new Set([...chosen].filter(id => ids.has(id)));
      for (const id of ids) if (!known.has(id)) chosen.add(id);
      known = ids;
      records = items;
      processed = new Map(items.map(item => [item.id, item]));
      return refresh();
    },
    reveal(id) {
      focused = known.has(id) ? id : '';
      renderList();
      if (focused) root.querySelector('[data-note-form] textarea')?.focus({ preventScroll: false });
    },
  };
}
