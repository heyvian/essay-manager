# Essay Manager

[Open Essay Manager](https://pocket-reading-room.roancastle1.chatgpt.site/)

Essay Manager turns a bibliography into a local reading library. Paste citations or import RIS, BibTeX, CSL JSON, text, or a PDF bibliography. Verify suggested publication matches and follow publisher or open-access links. Save an open PDF when its host permits browser downloads, or attach a PDF you already have.

- Search citations and page text in saved PDFs. English OCR runs locally on scanned image pages.
- Record reading progress and earn a gold star for each completed reading. Save a first annotation to earn a pink heart.
- Build a bibliography in APA 7, MLA 9, or Chicago author-date. Export RTF, text, HTML, RIS, BibTeX, or CSL JSON with optional annotations.
- Explore acronym expansions and definitions extracted from the readings. Each result links to its supporting page and excerpt.

PDFs, extracted text, notes, and progress stay in this browser in IndexedDB. When you request a publication lookup, the app sends a DOI or bibliographic query to public scholarly indexes. A PDF host can still require institutional access or prevent direct browser downloads. Export important bibliographies before clearing browser data.

Serve the repository root with a static HTTP server to run locally. There is no application server or account setup. GitHub Pages can serve the same files.

PDF.js and Tesseract process PDFs and scans in browser workers. Citation formatting uses citeproc-js and Citation Style Language styles. Their notices are included with the respective assets in `vendor`, `csl`, and `fonts`.
