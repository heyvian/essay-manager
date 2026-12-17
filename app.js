import { parseReferences, doiOf, duplicateKey, fold, httpUrl } from './references.js';
import { lookupCitation, accessLinks, moreLookupLinks } from './resolver.js';
import { all, save } from './local-store.js';
import { indexPdf, retrievePdf } from './pdf-local.js';
import { mountBibliography } from './bibliography.js';
import { mountDefinitions } from './definitions.js';
import { celebrate, mountStarShelf } from './rewards.js';

const $ = id => document.getElementById(id);
const views = ['library','bibliography','definitions'];
const items = new Map(), pdfs = new Map();
const jobs = new Map(), changes = new Map();
const starsInFlight = new Set(), heartsInFlight = new Set();
let limit = 24, bibDirty = true, glossaryDirty = true, lookupRunning = false, saveRunning = false;
let attachmentFor = '', noticeTimer;
const str = value => String(value ?? '');
const escape = value => str(value).replace(/[&<>"']/g,char => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[char]);
const makeRoute = (view,params={}) => '#' + view + (Object.keys(params).length ? '?' + new URLSearchParams(params) : '');
const citeRoute = id => makeRoute('bibliography',{annotate:id});
const formatName = person => person.literal || [person.given,person.family].filter(Boolean).join(' ');
const hasSearchText = index => index.pages.some(page=>page.text.trim());

const rewards = mountStarShelf({button:$('reward-button'),dialog:$('rewards-dialog'),counter:$('star-count'),list:$('star-list'),
  empty:$('star-empty'),caption:$('stars-caption'),getReadings:()=>[...items.values()].filter(item=>item.read&&!starsInFlight.has(item.id)),
  hearts:{counter:$('heart-count'),list:$('heart-list'),empty:$('heart-empty'),getReadings:()=>[...items.values()].filter(item=>item.note&&!heartsInFlight.has(item.id))}});
const bibliography = mountBibliography($('view-bibliography'), {
  loadNotes:()=>Object.fromEntries([...items].map(([id,item])=>[id,item.note])),
  saveNote:async (id,note) => {
    const item = items.get(id);
    if (note && !item.note) heartsInFlight.add(id);
    try { await update(id,{note}); } catch(error) { heartsInFlight.delete(id); throw error; }
    rewards.render();
  },
  onSave:async(button,{id,note,previous})=>{
    if (note && !previous) await Promise.resolve().then(()=>celebrate(button,'heart',$('heart-icon'))).catch(()=>{});
    heartsInFlight.delete(id); rewards.render();
  },
});
const glossary = mountDefinitions($('view-definitions'), {
  sourceMarkup:(source,label)=>'<button type="button" class="subtle" data-open-definition="' + escape(source.id) + '" data-page="' + source.page + '">' + escape(label) + '</button>',
});

function viewState() {
  const [route,query] = location.hash.slice(1).split('?');
  return { view: views.includes(route)?route:'library', query:new URLSearchParams(query) };
}

function notify(message,action) {
  const node = $('notice');
  node.textContent = message;
  node.hidden = false;
  clearTimeout(noticeTimer);
  if (action) {
    const link = document.createElement('a');
    link.href=action.href; link.textContent=action.label;
    const close = document.createElement('button');
    close.type='button'; close.textContent='×'; close.setAttribute('aria-label','Dismiss notification');
    close.onclick=()=>{node.hidden=true;};
    node.append(' ',link,close);
  } else noticeTimer = setTimeout(()=>{node.hidden=true;}, 5400);
}

function update(id,patch) {
  const previous=changes.get(id)||Promise.resolve();
  const next=previous.catch(()=>{}).then(async()=>{
    const after={...items.get(id),...patch};
    await save('citations',after);
    items.set(id,after);
    return after;
  });
  changes.set(id,next);
  next.finally(()=>{if(changes.get(id)===next) changes.delete(id);}).catch(()=>{});
  return next;
}

async function renderView() {
  const {view,query}=viewState();
  for(const name of views){
    $('view-'+name).hidden=name!==view;
    const nav=document.querySelector('[data-view="'+name+'"]');
    if(name===view)nav.setAttribute('aria-current','page');else nav.removeAttribute('aria-current');
  }
  rewards.render();
  if(view==='library') renderLibrary();
  if(view==='bibliography') {
    $('notice').hidden=true;
    if(bibDirty){bibDirty=false; await bibliography.setRecords([...items.values()]);}
    if(viewState().view==='bibliography')bibliography.reveal(query.get('annotate')||'');
  }
  if(view==='definitions'&&glossaryDirty){
    glossaryDirty=false;
    if(pdfs.size)glossary.status('Looking for definitions in your local PDF text…');
    await new Promise(resolve=>setTimeout(resolve,10));
    glossary.setDocuments([...pdfs].map(([id,doc])=>({id,title:items.get(id)?.title||doc.name,pages:doc.pages})),[]);
    glossary.status(pdfs.size?'':'Save or attach a PDF to find definitions in it.');
  }
}

async function addCitations(value, wrapped = false) {
  const parsed=parseReferences(value,{wrapped});
  if(!parsed.length)throw new Error('No citations found. Paste one reference per line or upload a citation-manager export.');
  const known=new Set([...items.values()].map(duplicateKey));
  let count=0;
  for(const entry of parsed){
    const key=duplicateKey(entry);
    if(known.has(key))continue;
    await save('citations',entry);items.set(entry.id,entry);known.add(key);count++;
  }
  bibDirty=true; limit=24;
  if(viewState().view==='library')renderLibrary();else location.hash='#library';
  notify(count ? 'Imported '+count+(count===1?' citation.':' citations.') : 'These citations are already in your library.');
}

function workDetails(item) {
  const names=(item.csl.author||[]).slice(0,3).map(formatName).filter(Boolean);
  return [names.join(', ')+((item.csl.author||[]).length>3?' et al.':''),item.year,item.csl['container-title']].filter(Boolean).join(' · ');
}

function searchHit(item,query) {
  if(!query)return {matches:true};
  const meta=fold([item.title,workDetails(item),item.doi,item.raw].join(' '));
  if(meta.includes(query))return {matches:true};
  const doc=pdfs.get(item.id);
  if(!doc)return {matches:false};
  const hit=doc.pages.find(page=>fold(page.text).includes(query));
  return {matches:Boolean(hit),page:hit};
}

function snippet(page, query) {
  const text=String(page.text || '').replace(/\s+/g,' ');
  const at=text.toLowerCase().indexOf(query);
  const start=Math.max(0,at-48),end=Math.min(text.length,start+230);
  return (start?'…':'') + escape(text.slice(start,end)) + (end<text.length?'…':'');
}

function button(label, action, item, extra='', attributes='') {
  return '<button type="button" class="outline'+(extra?' '+extra:'')+'" data-action="'+action+'" data-id="'+escape(item.id)+'" '+attributes+'>'+escape(label)+'</button>';
}

function renderedLinks(item) {
  const links=[...item.links,...moreLookupLinks(item)];
  return '<ul class="link-list">'+links.map(link=>{
    const url=httpUrl(link.url);
    return url ? '<li><a href="'+escape(url)+'" target="_blank" rel="noopener noreferrer">'+escape(link.label)+(link.source?' · '+escape(link.source):'')+'</a></li>' : '';
  }).join('')+'</ul>';
}

function paper(item, hit, query) {
  const state=jobs.get(item.id);
  const local=pdfs.get(item.id);
  const open=item.links.find(link=>link.kind==='open-pdf');
  const searchable=local?.pages.filter(page=>page.text.trim()).length || 0;
  const status=local ? searchable+(searchable===1?' searchable page':' searchable pages') : open ? 'Open PDF link found' : 'PDF needed';
  const preview=item.candidates?.length>0 && item.lookup==='review' ? '<details open><summary>Choose a matching record</summary><ul>'+item.candidates.map((candidate,index)=>{
    const data=candidate.data;
    return '<li class="candidate-row"><span>'+escape(data.title)+'<small>'+escape([data.author?.[0]?.family,data.issued?.['date-parts']?.[0]?.[0],data.DOI].filter(Boolean).join(' · '))+'</small></span>'+
      button('Use match','choose',item,'','data-index="'+index+'"')+'</li>';
  }).join('')+'</ul></details>':'';
  return '<article class="paper-card"><div class="paper-head"><div><h2>'+escape(item.title)+'</h2><p class="paper-meta">'+escape(workDetails(item))+'</p></div><div class="actions"><span class="status '+(local?'found':open?'':'missing')+'">'+escape(status)+'</span>'+
    button(item.read?'Read':'Mark read','read',item,'read-button','aria-pressed="'+item.read+'"'+(starsInFlight.has(item.id)?' disabled':''))+'</div></div>'+
    (hit.page?'<p class="snippet">'+button('Page '+hit.page.number,'open',item,'subtle','data-page="'+hit.page.number+'"')+snippet(hit.page,query)+'</p>':'')+
    '<div class="actions">'+(local?button('Open saved PDF','open',item):'')+
    (open&&!local?button('Save PDF locally','save',item,'',state?'disabled':''):'')+
    button(local?'Replace local PDF':'Attach PDF','attach',item,'',state?'disabled':'')+
    button(item.lookup==='idle'?'Find PDF links':'Refresh links','find',item,'',state||lookupRunning?'disabled':'')+
    '<a class="outline" href="'+citeRoute(item.id)+'">'+(item.note?'Edit annotation':'Annotate')+'</a></div>'+
    (state?'<p class="paper-progress" role="status">'+escape(state)+'</p>':item.issue?'<p class="paper-progress">'+escape(item.issue)+'</p>':'')+
    preview+(item.lookup==='idle'?'':'<details><summary>Source and access links</summary>'+renderedLinks(item)+'</details>')+'</article>';
}

function readyForDownload() {
  return [...items.values()].filter(item=>!pdfs.has(item.id)&&item.links.some(x=>x.kind==='open-pdf'));
}

function renderLibrary() {
  $('library-panel').hidden=!items.size;
  if(!items.size)return;
  const query=fold($('query').value);
  const filter=$('status-filter').value;
  const records=[...items.values()];
  const result=records.filter(item=>filter==='all'||(filter==='saved'&&pdfs.has(item.id))||(filter==='needed'&&!pdfs.has(item.id))||
    (filter==='read'&&item.read)||(filter==='unread'&&!item.read)).map(item=>({item,hit:searchHit(item,query)})).filter(row=>row.hit.matches);
  $('metrics').innerHTML=[[records.length,'Citations'],[pdfs.size,'Local PDFs'],[records.filter(item=>item.read).length,'Read']]
    .map(([count,name])=>'<div class="metric"><strong>'+count+'</strong><span>'+name+'</span></div>').join('');
  $('find-all').disabled=lookupRunning;
  $('find-all').textContent=lookupRunning?'Looking up sources…':'Find PDF links';
  $('save-open').disabled=saveRunning||!readyForDownload().length;
  $('result-count').textContent=result.length+' of '+records.length+' readings';
  $('results').innerHTML=result.slice(0,limit).map(row=>paper(row.item,row.hit,query)).join('')||'<p class="empty">No readings match. Try a different search or filter.</p>';
  $('more-papers').hidden=limit>=result.length;
  rewards.render();
}

function setJob(id,message) {
  if(message)jobs.set(id,message);else jobs.delete(id);
  if(viewState().view==='library')renderLibrary();
}

function citationPatch(candidate, links, extra={}) {
  const {publisherLinks,...csl}=candidate;
  return { title:csl.title,doi:csl.DOI,year:csl.issued?.['date-parts']?.[0]?.[0]||'',csl,
    links,lookup:'matched',issue:'',...extra };
}

async function lookup(id) {
  if(jobs.has(id))return;
  const item=items.get(id);
  setJob(id,'Searching Crossref and open-access indexes…');
  try {
    const result=await lookupCitation(item);
    if(result.reliable) {
      await update(id,citationPatch(result.reliable.data,result.links,{candidates:[]}));
      bibDirty=true;
    } else {
      await update(id,{candidates:result.candidates,links:result.links,lookup:result.candidates.length?'review':'unmatched',
        issue:result.candidates.length?'Check the suggested citation before using it.':'No exact record returned. Try the source search links.'});
    }
  } catch(error) {
    let links=[];
    if(item.doi)links=await accessLinks({DOI:item.doi,title:item.title}).catch(()=>[]);
    await update(id,{links,lookup:'unmatched',issue:error.message||'Publication lookup failed.'});
  } finally {setJob(id,'');}
}

async function choose(id,index) {
  const candidate=items.get(id)?.candidates?.[index]?.data;
  if(!candidate||jobs.has(id))return;
  setJob(id,'Checking open PDF links for this match…');
  try {
    await update(id,citationPatch(candidate,await accessLinks(candidate),{candidates:[]}));
    bibDirty=true;
  } catch(error){notify(error.message);}
  finally{setJob(id,'');}
}

async function savePdf(id,file) {
  if(jobs.has(id))return false;
  const item=items.get(id);
  if(!item)return false;
  const open=item.links.find(link=>link.kind==='open-pdf');
  if(!file&&!open)return false;
  setJob(id,file?'Opening PDF…':'Downloading the open PDF to this browser…');
  try {
    const blob=file||await retrievePdf(open);
    let last=0;
    const doc=await indexPdf(blob, message=>{if(Date.now()-last>240){last=Date.now();setJob(id,message);}});
    const name=file?.name||item.title.slice(0,110)+'.pdf';
    const entry={id,name,blob,pages:doc.pages};
    await save('pdfs',entry);pdfs.set(id,entry);glossaryDirty=true;
    const issue=doc.ocrError?'Some scanned pages could not be OCR’d.':!hasSearchText(entry)?'This PDF contains no searchable text.':'';
    await update(id,{issue});
    return true;
  } catch(error){
    await update(id,{issue:error.message || 'The PDF could not be saved.'}).catch(()=>{});
    return false;
  } finally {setJob(id,'');}
}

function openPdf(id,page=0) {
  const artifact=pdfs.get(id);
  if(!artifact)return;
  const url=URL.createObjectURL(artifact.blob);
  const link=document.createElement('a');
  link.href=url+(page?'#page='+page:'');link.target='_blank';link.rel='noopener noreferrer';link.click();
  setTimeout(()=>URL.revokeObjectURL(url),120000);
}

async function markRead(id,target) {
  if(starsInFlight.has(id))return;
  const item=items.get(id);if(!item)return;
  const value=!item.read;
  const bounds=target.getBoundingClientRect();
  if(value)starsInFlight.add(id);
  try {
    await update(id,{read:value});
    if(viewState().view==='library')renderLibrary();
    if(value)await Promise.resolve().then(()=>celebrate(bounds,'star',$('star-icon'))).catch(()=>{});
    notify(value?'One gold star earned.':'Marked unread.',value?{href:citeRoute(id),label:'Annotate this reading'}:null);
  } catch(error){notify(error.message||'Reading progress could not be saved.');}
  finally {starsInFlight.delete(id);rewards.render();if(viewState().view==='library')renderLibrary();}
}

$('paste-open').onclick=()=>$('paste-dialog').showModal();
$('paste-form').onsubmit=async event=>{event.preventDefault();try{await addCitations($('paste-citations').value);$('paste-citations').value='';$('paste-dialog').close();}catch(error){notify(error.message);}};
$('import-file').onchange=async event=>{
  const file=event.target.files[0];if(!file)return;
  try {
    const isPdf=file.name.toLowerCase().endsWith('.pdf');
    const value=isPdf ? (await indexPdf(file,notify)).pages.map(page=>page.text).join('\n') : await file.text();
    await addCitations(value,isPdf);
  } catch(error){notify(error.message);}
  finally {event.target.value='';}
};
$('attach-pdf').onchange=async event=>{
  const id=attachmentFor,file=event.target.files[0];
  attachmentFor=''; event.target.value='';
  if(file&&id&&await savePdf(id,file))notify('PDF saved on this device.');
};
$('find-all').onclick=async()=>{
  if(lookupRunning)return;
  lookupRunning=true;renderLibrary();
  const records=[...items.values()].filter(item=>!pdfs.has(item.id)&&!item.links.some(x=>x.kind==='open-pdf'));
  let checked=0;
  try {for(const item of records){await lookup(item.id);checked++;}}
  catch(error){notify(error.message);}
  finally {lookupRunning=false;renderLibrary();notify('Checked '+checked+' citations. '+readyForDownload().length+' have open PDF links.');}
};
$('save-open').onclick=async()=>{
  if(saveRunning)return;
  saveRunning=true;renderLibrary();let saved=0;
  try {for(const item of readyForDownload())if(await savePdf(item.id))saved++;}
  finally{saveRunning=false;renderLibrary();notify(saved+' PDFs saved on this device. Check each reading for any download issues.');}
};
$('search-form').onsubmit=event=>{event.preventDefault();renderLibrary();};
$('query').oninput=()=>{limit=24;renderLibrary();};
$('status-filter').onchange=()=>{limit=24;renderLibrary();};
$('more-papers').onclick=()=>{limit+=24;renderLibrary();};
$('results').onclick=async event=>{
  const action=event.target.closest('[data-action]');if(!action)return;
  const id=action.dataset.id;
  try {
    switch(action.dataset.action){
      case 'find': await lookup(id);break;
      case 'choose': await choose(id,Number(action.dataset.index));break;
      case 'save': if(await savePdf(id))notify('PDF saved on this device.');break;
      case 'open': openPdf(id,Number(action.dataset.page||0));break;
      case 'read': await markRead(id,action);break;
      case 'attach': attachmentFor=id;$('attach-pdf').click();break;
    }
  } catch(error){notify(error.message||'The reading could not be updated.');}
};
$('view-definitions').onclick=event=>{const node=event.target.closest('[data-open-definition]');if(node)openPdf(node.dataset.openDefinition,Number(node.dataset.page||0));};
window.addEventListener('hashchange', renderView);
try{
  const [citations,documents]=await Promise.all([all('citations'),all('pdfs')]);
  for(const item of citations.sort((a,b)=>a.added-b.added))items.set(item.id,item);
  for(const document of documents)pdfs.set(document.id,document);
  await renderView();
}catch(error){
  $('storage-error').textContent='Local storage could not open. '+(error.message||'Try a browser that allows IndexedDB.');$('storage-error').hidden=false;
}
