const plain = value => String(value ?? '').trim();
const toHTML = value => plain(value).replace(/[&<>"']/g, char => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[char]);
const normalize = value => plain(value).normalize('NFKC').toLocaleLowerCase().replace(/[‐‑–—−]/g, '-').replace(/\s+/g, ' ');
const tokenEscape = word => word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const connectors = new Set(['a', 'an', 'and', 'by', 'for', 'in', 'of', 'on', 'or', 'the', 'to', 'with']);
const weakDefinitions = /^(it|this|these|that|they|the purpose|the study|a term|a concept|there|which|what|has|have|had|that|such)\b/i;

function acronymExpansion(before, letters) {
  const words = before.match(/[\p{L}\p{N}]+(?:['’-][\p{L}\p{N}]+)*/gu) || [];
  const target = letters.replace(/[^A-Z]/g, '').toLowerCase();
  if (target.length !== letters.length || target.length < 2 || target.length > 8) return '';
  for (let n = target.length; n <= Math.min(words.length, target.length + 4); n++) {
    const tail = words.slice(-n);
    if (connectors.has(tail[0].toLowerCase())) continue;
    const initials = a => a.flatMap(word => word.split(/[-‐‑]/)).map(word => word[0].toLowerCase()).join('');
    if (initials(tail) === target || initials(tail.filter(word => !connectors.has(word.toLowerCase()))) === target) return tail.join(' ');
  }
  return '';
}

export function extractDefinitions(documents, seeded = []) {
  const results = new Map();
  const terms = new Map();
  for (const definition of seeded) {
    const key = normalize(definition.term);
    results.set(key, { ...definition, sources: new Map(), variants: new Map(), curated: true });
    for (const name of [definition.term, ...(definition.aliases || [])]) terms.set(normalize(name), key);
  }
  const names = [...terms.keys()].sort((a,b) => b.length - a.length).map(tokenEscape);
  const pattern = names.length ? new RegExp('(?<![\\p{L}\\p{N}])(?:' + names.join('|') + ')(?![\\p{L}\\p{N}])', 'giu') : null;
  function track(entry, doc, page, at, isDefinition = false) {
    const previous = entry.sources.get(doc.id);
    if (previous && (!isDefinition || previous.isDefinition)) return;
    const start = Math.max(0, at - 65);
    const end = Math.min(page.text.length, at + 135);
    const excerpt = (start ? '…' : '') + plain(page.text.slice(start, end)).replace(/\s+/g,' ') + (end < page.text.length ? '…' : '');
    entry.sources.set(doc.id, { id: doc.id, title: doc.title, url: doc.url, page: page.number, excerpt, isDefinition });
  }
  function observed(term, kind, value, doc, page, at) {
    const key = terms.get(normalize(term)) || normalize(term);
    if (!results.has(key)) results.set(key, { term, kind, sources: new Map(), variants: new Map(), curated: false });
    const entry = results.get(key);
    const same = normalize(value);
    const found = entry.variants.get(same) || { text: value, documents: new Set() };
    found.documents.add(doc.id);
    entry.variants.set(same, found);
    track(entry, doc, page, at, true);
  }
  for (const doc of documents) {
    for (const page of doc.pages || []) {
      if (!page.text) continue;
      if (pattern) {
        for (const match of page.text.matchAll(pattern)) {
          const entry = results.get(terms.get(normalize(match[0])));
          if (entry) track(entry, doc, page, match.index);
        }
      }
      for (const match of page.text.matchAll(/\(([A-Z]{2,8})\)/g)) {
        const context = page.text.slice(Math.max(0, match.index - 120), match.index).split(/[.!?;:\n]/).at(-1);
        const expansion = acronymExpansion(context, match[1]);
        if (expansion && !weakDefinitions.test(expansion)) observed(match[1], 'acronym', expansion, doc, page, match.index);
      }
      for (const match of page.text.matchAll(/\b(?:is defined as|refers to|can be defined as)\b/gi)) {
        const before = page.text.slice(Math.max(0, match.index - 72), match.index).split(/[.!?;:\n]/).at(-1);
        const after = page.text.slice(match.index + match[0].length, match.index + match[0].length + 190).split(/[.!?;\n]/)[0];
        const term = plain(before.replace(/^(the term|the concept of|the)\s+/i, ''));
        const words = term.split(/\s+/);
        if (!/^[A-Za-z][A-Za-z' -]{4,65}$/.test(term) || words.length > 5 || plain(after).length < 18 ||
            weakDefinitions.test(term) || /\b(is|are|was|were|could|will|has|their|when|because)\b/i.test(term)) continue;
        observed(term, 'term', plain(after).replace(/\s*\([^)]*\)\s*$/, ''), doc, page, match.index);
      }
    }
  }
  return [...results.values()].filter(entry => entry.curated || entry.sources.size > 0).map(entry => {
    const variants = [...entry.variants.values()].sort((a,b) => b.documents.size - a.documents.size);
    const best = variants[0];
    const alternates = variants.slice(1, 3).map(value => value.text);
    const count = entry.sources.size;
    return { ...entry, meaning: entry.meaning || best?.text || '', count, alternates: entry.curated ? [] : alternates,
      sources: [...entry.sources.values()].sort((a,b) => Number(b.isDefinition) - Number(a.isDefinition)).slice(0, 5) };
  }).filter(entry => entry.meaning).sort((a,b) => Number(b.curated) - Number(a.curated) || b.count - a.count || a.term.localeCompare(b.term)).slice(0, 180);
}

export function mountDefinitions(root, options = {}) {
  const find = name => root.querySelector('[data-def="' + name + '"]');
  let entries = [], limit = 24;
  function render() {
    const query = normalize(find('query').value);
    const group = find('kind').value;
    const filtered = entries.filter(entry => (!group || entry.kind === group) && (!query ||
      normalize([entry.term, entry.meaning, ...(entry.aliases || []), ...entry.alternates].join(' ')).includes(query)));
    find('count').textContent = filtered.length + (filtered.length === 1 ? ' definition' : ' definitions');
    find('more').hidden = limit >= filtered.length;
    find('results').innerHTML = filtered.slice(0,limit).map(entry => {
      const sources = entry.sources.map(source => {
        const url = options.link?.(source) || source.url || '';
        const safe = /^https:\/\//i.test(url) ? url : '';
        const label = source.title + (source.page ? ' · page ' + source.page : '');
        const evidence = options.sourceMarkup ? options.sourceMarkup(source, label) : safe ? '<a target="_blank" rel="noopener noreferrer" href="' +
          toHTML(safe) + '">' + toHTML(label) + '</a>' : toHTML(label);
        return '<li>' + evidence + '<p>' + toHTML(source.excerpt) + '</p></li>';
      }).join('');
      const link = /^https:\/\//i.test(entry.reference || '') ? '<a class="definition-link" href="' + toHTML(entry.reference) +
        '" target="_blank" rel="noopener noreferrer">' + toHTML(entry.credit || 'Definition source') + '</a>' : '';
      const label = entry.curated ? (entry.kind === 'acronym' ? 'Acronym' : 'Key term') : (entry.kind === 'acronym' ? 'Expanded in a reading' : 'Defined in a reading');
      return '<article class="definition-card"><div class="definition-meta"><span>' + label + '</span>' + (entry.count ? '<span>' + entry.count +
        (entry.count === 1 ? ' reading' : ' readings') + '</span>' : '') + '</div><h2>' + toHTML(entry.term) + '</h2><p>' + toHTML(entry.meaning) + '</p>' +
        (entry.alternates.length ? '<p class="definition-variant">Other uses in these readings: ' + toHTML(entry.alternates.join('; ')) + '</p>' : '') + link +
        (sources ? '<details><summary>See usage in readings</summary><ul>' + sources + '</ul></details>' : '') + '</article>';
    }).join('') || '<p class="empty">' + (entries.length ? 'No definitions match your search.' : 'No definitions have been extracted yet.') + '</p>';
  }
  find('query').addEventListener('input', () => { limit = 24; render(); });
  find('kind').addEventListener('change', () => { limit = 24; render(); });
  find('more').addEventListener('click', () => { limit += 24; render(); });
  return {
    status: message => { find('status').textContent = message; },
    setDocuments(documents, seeds) { entries = extractDefinitions(documents, seeds); render(); },
  };
}
