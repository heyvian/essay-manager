import {crossrefItem, httpUrl, titleScore} from './references.js';

async function json(url, description) {
  const response = await fetch(url, { credentials:'omit', referrerPolicy:'no-referrer', signal:AbortSignal.timeout(16000) });
  if (!response.ok) throw new Error(description + ' returned HTTP ' + response.status + '.');
  return response.json();
}

const doiUrl = doi => 'https://doi.org/' + doi.split('/').map(encodeURIComponent).join('/');
const crossref = 'https://api.crossref.org/works/';

export async function lookupCitation(item) {
  const doi = item.doi;
  let records;
  if (doi) {
    const result = await json(crossref + encodeURIComponent(doi), 'Crossref');
    records = [result.message];
  } else {
    const query = new URLSearchParams({rows:'5','query.bibliographic':(item.raw || [item.title,item.year,item.csl.author?.[0]?.family].filter(Boolean).join(' ')).slice(0,600)});
    const result = await json(crossref.slice(0,-1) + '?' + query, 'Crossref');
    records = result.message?.items || [];
  }
  const candidates = records.map(crossrefItem).filter(Boolean).map(data => ({ data, score:titleScore(item,data) }))
    .filter(candidate => candidate.data.DOI && (doi || candidate.score >= .34)).sort((a,b)=>b.score-a.score).slice(0,4);
  const reliable = candidates.find((candidate, index) => index === 0 && (doi || candidate.score >= .94 && (candidates[1]?.score || 0) < candidate.score - .045));
  return { candidates, reliable, links: reliable ? await accessLinks(reliable.data) : doi ? await accessLinks({ DOI:doi, title:item.title }) : [] };
}

export async function accessLinks(candidate) {
  const doi = candidate.DOI;
  const links = new Map();
  const add = (value,label,kind,source) => {
    const url = httpUrl(value);
    if (url && !links.has(url)) links.set(url, { url,label,kind,source });
  };
  if (doi) {
    const params = new URLSearchParams({query:'DOI:"' + doi.replaceAll('"','') + '"',resultType:'core',format:'json',pageSize:'5'});
    const [europe, open] = await Promise.allSettled([
      json('https://www.ebi.ac.uk/europepmc/webservices/rest/search?' + params,'Europe PMC'),
      json('https://api.openalex.org/works/' + doiUrl(doi) + '?select=best_oa_location,locations,doi','OpenAlex'),
    ]);
    for (const record of europe.value?.resultList?.result || []) {
      if (record.doi?.toLowerCase() !== doi.toLowerCase()) continue;
      for (const item of record.fullTextUrlList?.fullTextUrl || []) {
        if (!/open access|free/.test(String(item.availability || '').toLowerCase()) && item.availabilityCode !== 'OA') continue;
        const pdf = String(item.documentStyle).toLowerCase() === 'pdf';
        add(item.url, pdf ? 'Open PDF' : 'Read online', pdf ? 'open-pdf' : 'open-record', item.site || 'Europe PMC');
      }
      if (record.pmcid && /^PMC\d+$/.test(record.pmcid)) add('https://pmc.ncbi.nlm.nih.gov/articles/' + record.pmcid + '/', 'PubMed Central', 'open-record','PubMed Central');
    }
    const locations = [open.value?.best_oa_location, ...(open.value?.locations || [])].filter(item => item?.is_oa).slice(0,6);
    for (const item of locations) {
      const publisher = item.source?.display_name || 'OpenAlex';
      add(item.pdf_url,'Open PDF','open-pdf',publisher);
      add(item.landing_page_url,'Open-access record','open-record',publisher);
    }
    add(doiUrl(doi),'Publisher record','record','DOI');
  }
  for (const url of candidate.publisherLinks || []) add(url,'Publisher PDF link','record','Crossref');
  return [...links.values()];
}

export function moreLookupLinks(item) {
  const query = item.doi || item.title;
  return [
    { url:'https://scholar.google.com/scholar?q=' + encodeURIComponent(query), label:'Google Scholar' },
    { url:'https://openalex.org/works?search=' + encodeURIComponent(query), label:'OpenAlex search' },
  ];
}
