const limit = 75 * 1024 * 1024;
const asset = path => new URL(path, import.meta.url).href;
let library;

async function pdfLibrary() {
  library ||= import('./vendor/pdf.min.mjs').then(module => {
    module.GlobalWorkerOptions.workerSrc = asset('./vendor/pdf.worker.min.mjs');
    return module;
  });
  return library;
}

async function englishOCR() {
  const { default: { createWorker } } = await import('./vendor/ocr/tesseract.esm.min.js');
  return createWorker('eng',1,{
    workerPath:asset('./vendor/ocr/worker.min.js'),
    corePath:asset('./vendor/ocr/tesseract-core-lstm.wasm.js'),
    langPath:asset('./vendor/ocr/'),
    workerBlobURL:false,
  });
}

export async function indexPdf(blob, progress, useOCR = true) {
  if (blob.size < 5 || blob.size > limit) throw new Error('Choose a PDF under 75 MB.');
  const signature = await blob.slice(0,1024).text();
  if (!signature.includes('%PDF-')) throw new Error('The download did not return a PDF. Open the source link to check access.');
  const pdfjs = await pdfLibrary();
  const task = pdfjs.getDocument({ data:new Uint8Array(await blob.arrayBuffer()), isEvalSupported:false,
    cMapUrl:asset('./vendor/cmaps/'), cMapPacked:true, standardFontDataUrl:asset('./vendor/standard_fonts/') });
  const documentPdf = await task.promise;
  let worker, ocrError = false;
  const pages = [];
  try {
    for (let number = 1; number <= documentPdf.numPages; number++) {
      progress?.('Extracting page ' + number + ' of ' + documentPdf.numPages + '…');
      const page = await documentPdf.getPage(number);
      const content = await page.getTextContent();
      let text = content.items.map(item => typeof item.str === 'string' ? item.str + (item.hasEOL ? '\n' : ' ') : '').join('').trim();
      let ocr = false;
      if (useOCR && !ocrError && text.replace(/\W/g,'').length < 35) {
        const operators = await page.getOperatorList();
        const imageOps = [pdfjs.OPS.paintImageXObject, pdfjs.OPS.paintInlineImageXObject, pdfjs.OPS.paintImageMaskXObject];
        if (operators.fnArray.some(operator => imageOps.includes(operator))) {
          progress?.('Reading scan ' + number + ' of ' + documentPdf.numPages + ' with OCR…');
          try {
            worker ||= await englishOCR();
            const size = page.getViewport({scale:1});
            const view = page.getViewport({scale:Math.min(2.9,1850/Math.max(size.width,size.height))});
            const canvas = document.createElement('canvas');
            canvas.width = Math.ceil(view.width); canvas.height = Math.ceil(view.height);
            const render = page.render({ canvas, canvasContext:canvas.getContext('2d'), viewport:view });
            await render.promise;
            const result = await worker.recognize(canvas);
            const scanned = result.data.text.trim();
            if (scanned.length > text.length) { text = scanned; ocr = true; }
            canvas.width = canvas.height = 0;
          } catch { ocrError = true; }
        }
      }
      pages.push({number, text:text.slice(0,100000), ocr});
      page.cleanup();
    }
    return { pages, ocrError };
  } finally {
    await worker?.terminate().catch(() => {});
    await task.destroy();
  }
}

export async function retrievePdf(link) {
  if (link.kind !== 'open-pdf' || !/^https:\/\//i.test(link.url)) throw new Error('Choose a verified open PDF link.');
  let response;
  try {
    response = await fetch(link.url, { credentials:'omit',referrerPolicy:'no-referrer',cache:'no-store',signal:AbortSignal.timeout(60000) });
  } catch { throw new Error('This host does not allow direct browser downloads. Open its PDF link, then attach the file.'); }
  if (!response.ok) throw new Error('The PDF host returned HTTP ' + response.status + '. Open the link to check access.');
  const mime = response.headers.get('content-type') || '';
  if (/html|json|xml/.test(mime)) throw new Error('This link opens a web page. Download the PDF there and attach it.');
  if (Number(response.headers.get('content-length')) > limit) throw new Error('This PDF is larger than the browser save limit.');
  const reader = response.body?.getReader();
  if (!reader) throw new Error('The browser could not read the PDF download.');
  let size = 0;
  const chunks = [];
  try {
    while (true) {
      const result = await reader.read();
      if (result.done) break;
      size += result.value.length;
      if (size > limit) { await reader.cancel(); throw new Error('This PDF is larger than the browser save limit.'); }
      chunks.push(result.value);
    }
  } finally { reader.releaseLock(); }
  return new Blob(chunks,{type:'application/pdf'});
}
