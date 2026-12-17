const clean = value => String(value ?? '').trim();
export const fold = value => clean(value).normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const DOI = /10\.\d{4,9}\/[\w.()/:;+&%-]+/i;
const yearPattern = /\b(?:18|19|20)\d{2}\b/;
export const doiOf = value => (clean(value).match(DOI)?.[0] || '').replace(/[.,;]+$/,'').replace(/\)+$/, closing => {
  const match = clean(value).match(DOI)?.[0] || '';
  return closing.slice(0, Math.max(0, (match.match(/\(/g) || []).length - (match.slice(0, -closing.length).match(/\)/g) || []).length));
});
export function httpUrl(value) {
  try { const url = new URL(value); return url.protocol === 'https:' && !url.username && !url.password ? url.href : ''; }
  catch { return ''; }
}
const types = { JOUR:'article-journal', JFULL:'article-journal', BOOK:'book', CHAP:'chapter', EDBOOK:'book', THES:'thesis', RPRT:'report', ELEC:'webpage', CPAPER:'paper-conference' };
const bibTypes = { article:'article-journal', book:'book', inbook:'chapter', incollection:'chapter', phdthesis:'thesis', mastersthesis:'thesis', thesis:'thesis', techreport:'report', report:'report', inproceedings:'paper-conference', online:'webpage' };

function parseName(value) {
  const name = clean(value);
  if (!name) return null;
  if (name.startsWith('{') && name.endsWith('}')) return { literal: name.slice(1, -1) };
  if (name.includes(',')) {
    const [family, ...given] = name.split(',');
    return { family: clean(family), given: clean(given.join(',')) };
  }
  const parts = name.split(/\s+/);
  return parts.length > 1 ? { family: parts.pop(), given: parts.join(' ') } : { family: name };
}

function date(value) {
  const year = clean(value).match(yearPattern);
  return year ? {'date-parts':[[Number(year[0])]]} : undefined;
}

export function localRecord(csl, raw = '', note = '', source = 'import') {
  const id = crypto.randomUUID();
  const title = clean(csl.title || raw).slice(0,1200);
  const DOI = doiOf(csl.DOI || raw);
  const URL = httpUrl(csl.URL);
  const author = Array.isArray(csl.author) ? csl.author : [];
  const year = csl.issued?.['date-parts']?.[0]?.[0] || '';
  return { id, title, year, raw: clean(raw).slice(0,3000), doi: DOI, source, csl: { ...csl, id, title, DOI, URL, author },
    note: clean(note).slice(0,4000), read: false, candidates: [], links: [], lookup: 'idle', added: Date.now() };
}

function ris(source) {
  const entries = [];
  let item = {}, last = '';
  const push = () => {
    if (!Object.keys(item).length) return;
    const get = (...keys) => keys.map(key => item[key]?.[0]).find(Boolean) || '';
    const author = [...(item.AU || []), ...(item.A1 || [])].map(parseName).filter(Boolean);
    const editor = [...(item.ED || []), ...(item.A2 || [])].map(parseName).filter(Boolean);
    const title = get('TI','T1','CT');
    const doi = doiOf(get('DO','UR'));
    if (title || doi) entries.push(localRecord({ title: title || doi, DOI: doi, URL:get('UR','L1','L2'), type:types[get('TY')] || 'document', author, editor,
      'container-title':get('JO','JF','T2','JA'), issued:date(get('PY','Y1','DA')), publisher:get('PB'), 'publisher-place':get('CY'),
      volume:get('VL'), issue:get('IS'), edition:get('ET'), page:[get('SP'),get('EP')].filter(Boolean).join('-'), ISBN:get('SN') }, '', (item.N1 || []).join('\n\n'), 'RIS'));
    item = {}; last = '';
  };
  for (const line of source.split(/\r?\n/)) {
    const match = line.match(/^([A-Z][A-Z0-9])\s{1,4}-\s*(.*)$/);
    if (match) {
      const [,key,value] = match;
      if (key === 'TY' && item.TY) push();
      if (key === 'ER') { push(); continue; }
      (item[key] ||= []).push(value);
      last = key;
    } else if (last && line.trim()) item[last][item[last].length-1] += '\n' + line.trim();
  }
  push();
  return entries;
}

function bibtex(source) {
  const entries = [];
  const header = /@(\w+)\s*([({])\s*([^,\n]+),/gi;
  let match;
  while ((match = header.exec(source))) {
    const [, kind, opener] = match;
    if (['comment','preamble','string'].includes(kind.toLowerCase())) continue;
    let i = header.lastIndex;
    const fields = {};
    const limit = source.length;
    while (i < limit) {
      const field = source.slice(i).match(/^[\s,]*([\w-]+)\s*=\s*/);
      if (!field) break;
      const name = field[1].toLowerCase();
      i += field[0].length;
      const char = source[i];
      const start = i + (char === '{' || char === '"' ? 1 : 0);
      if (char === '{') {
        let depth = 1;
        for (++i; i < limit && depth; i++) {
          if (source[i] === '\\') i++;
          else if (source[i] === '{') depth++;
          else if (source[i] === '}') depth--;
        }
        fields[name] = source.slice(start, i - 1);
      } else if (char === '"') {
        for (++i; i < limit && source[i] !== '"'; i++) if (source[i] === '\\') i++;
        fields[name] = source.slice(start, i++);
      } else {
        while(i < limit && ![',','}',')','\n','\r'].includes(source[i])) i++;
        fields[name] = source.slice(start,i);
      }
      if (i <= start) break;
    }
    const get = name => clean(fields[name]).replace(/\\([%$&#_{}])/g,'$1');
    const names = name => get(name).split(/\s+and\s+/i).map(parseName).filter(Boolean);
    const title = get('title').replace(/[{}]/g,'');
    if (title || get('doi')) entries.push(localRecord({ title:title || get('doi'), DOI:get('doi'), URL:get('url'),
      type:bibTypes[kind.toLowerCase()] || 'document', author:names('author'), editor:names('editor'), issued:date(get('year') || get('date')),
      'container-title':get('journal') || get('journaltitle') || get('booktitle'), publisher:get('publisher') || get('school'), 'publisher-place':get('address'),
      volume:get('volume'), issue:get('number'), page:get('pages').replace(/--/g,'-'), edition:get('edition'), ISBN:get('isbn') }, '', get('annote') || get('note'), 'BibTeX'));
    header.lastIndex = Math.max(header.lastIndex, i + (source[i] === (opener === '{' ? '}' : ')') ? 1 : 0));
  }
  return entries;
}

function plainText(source, wrapped) {
  const rawLines = source.split(/\r?\n/).map(line => line.trim()).filter(Boolean).filter(line =>
    !/^(works cited|references|bibliography|\d{1,3})$/i.test(line));
  const lines = [];
  const startsCitation = /^(?:\[\d+\]|\d+[.)]\s|[\p{Lu}][\p{L}'’ -]{1,35},\s+\p{Lu})/u;
  for (const line of rawLines) {
    const split = !wrapped || !lines.length || startsCitation.test(line) || /^.{0,80}\((?:18|19|20)\d{2}\)/.test(line);
    if (split) lines.push(line);
    else lines[lines.length - 1] += ' ' + line;
  }
  const records = [];
  for (let line of lines) {
    line = line.replace(/^\s*(?:\[\d+\]|\d+[.)]|[-•])\s+/, '');
    const doi = doiOf(line);
    const onlyDoi = doi && line.replace(/^https?:\/\/(?:dx\.)?doi\.org\//i, '').replace(/^doi:\s*/i,'').replace(/[.]+$/,'').toLowerCase() === doi.toLowerCase();
    const year = line.match(/\(((?:18|19|20)\d{2})[^)]*\)\s*\.?\s*/);
    const citationTail = year ? line.slice(year.index + year[0].length) : '';
    const title = onlyDoi ? doi : (citationTail || line).replace(/\s+https?:\/\/\S+/g,'').split(/\.\s+(?=[A-Z][a-z])/)[0].trim();
    const authors = year ? line.slice(0, year.index).split(/\s*,?\s+&\s+|;\s+|(?<=\.),\s+(?=[A-Z][\p{L}-]+,)/u).map(parseName).filter(Boolean) : [];
    if (title.length < 3) continue;
    records.push(localRecord({ title, DOI:doi, type:'document', author:authors, issued:year && date(year[1]) }, line, '', onlyDoi ? 'DOI' : 'Text'));
  }
  return records;
}

export function parseReferences(input, { wrapped = false } = {}) {
  const source = clean(input).replace(/^\uFEFF/, '');
  if (!source) return [];
  if (/^[\[{]/.test(source) && !/^\[\d+\]/.test(source)) {
    try {
      const value = JSON.parse(source);
      const list = Array.isArray(value) ? value : Array.isArray(value?.items) ? value.items : [value];
      return list.filter(item => item && typeof item === 'object' && (item.title || item.DOI)).slice(0, 2000)
        .map(item => localRecord(item, '', item.note, 'CSL JSON'));
    } catch { /* Bibliographies may begin with punctuation. */ }
  }
  if (/^TY\s+-\s+/m.test(source)) return ris(source).slice(0,2000);
  if (/^@\w+\s*[{(]/m.test(source)) return bibtex(source).slice(0,2000);
  return plainText(source, wrapped).slice(0,2000);
}

export function duplicateKey(item) {
  return item.doi ? 'doi:' + item.doi.toLowerCase() : 'work:' + [fold(item.title), item.year || '', fold(item.csl.author?.[0]?.family || item.csl.author?.[0]?.literal)].join('|');
}

export function crossrefItem(item) {
  if (!item || !item.title?.[0]) return null;
  const type = { 'journal-article':'article-journal','book':'book','book-chapter':'chapter', dissertation:'thesis','proceedings-article':'paper-conference',report:'report' }[item.type] || 'document';
  return {
    title: clean(item.title[0].replace(/<\/?[^>]+>/g,'')), DOI: doiOf(item.DOI), URL:httpUrl(item.URL), type,
    author:(item.author || []).map(person => person.name ? {literal:person.name} : {family:person.family || '',given:person.given || ''}),
    editor:(item.editor || []).map(person => person.name ? {literal:person.name} : {family:person.family || '',given:person.given || ''}),
    issued:item.issued || item.published, 'container-title':item['container-title']?.[0] || '', publisher:item.publisher || '',
    volume:item.volume || '', issue:item.issue || '', page:item.page || item['article-number'] || '', ISBN:item.ISBN?.[0] || '', ISSN:item.ISSN?.[0] || '',
    publisherLinks:(item.link || []).filter(link => link['content-type'] === 'application/pdf').map(link => httpUrl(link.URL)).filter(Boolean).slice(0,2),
  };
}

export function titleScore(item, candidate) {
  if (item.doi) return item.doi.toLowerCase() === candidate.DOI.toLowerCase() ? 1 : 0;
  const requested = fold(item.title);
  const returned = fold(candidate.title);
  const a = new Set(requested.split(' ').filter(word=>word.length>1));
  const b = new Set(returned.split(' ').filter(word=>word.length>1));
  const overlap = [...a].filter(word => b.has(word)).length;
  const similar = 2 * overlap / Math.max(1,a.size + b.size);
  const year = candidate.issued?.['date-parts']?.[0]?.[0];
  if (item.year && year && Math.abs(Number(item.year) - year) > 1) return similar * .55;
  const author = fold(item.csl.author?.[0]?.family || item.csl.author?.[0]?.literal);
  const first = fold(candidate.author?.[0]?.family || candidate.author?.[0]?.literal);
  if (author && first && !item.raw && author !== first) return similar * .6;
  return requested === returned && requested.length > 14 ? 1 : similar;
}
