// GeoCanvas document style (js/docstyle.js): Settings › Document style reads a Word template (.docx) — the project and
// contract numbers, the document number, the footer line, the theme colours and the header logo — keeps it with the
// project, and every PDF and Excel export then uses it: the cover and footers of the PDFs, the letterhead, colours,
// logo and page footer of the workbooks. "Use the built-in style" goes back; members who are not admins only see it.
// The template here is made up in the test (made-up numbers), never a real project's.
//   node tests/docstyle.js [outDir]     (NODE_PATH=/opt/node-tools/node_modules)
const { chromium, devices } = require('playwright');
const fs = require('fs'), path = require('path'), os = require('os');
const JSZip = require('../vendor/jszip.min.js');
const serve = require('./serve');
let fails = 0;
const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) fails++; };
const out = process.argv[2];

const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"';
const para = (style, text) => '<w:p><w:pPr><w:pStyle w:val="' + style + '"/></w:pPr>' + text.split('\n').map((t, i) => (i ? '<w:r><w:br/></w:r>' : '') + '<w:r><w:t xml:space="preserve">' + t + '</w:t></w:r>').join('') + '</w:p>';
async function template() {
  const z = new JSZip();
  z.file('[Content_Types].xml', '<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="xml" ContentType="application/xml"/><Default Extension="png" ContentType="image/png"/></Types>');
  z.file('word/document.xml', '<?xml version="1.0"?><w:document ' + W + '><w:body>' + para('ScheduleHeading1', 'Document Name') + para('ScheduleHeading2', 'Example Creek Pipeline Works') +
    para('Normal', 'Project number:') + para('ProjectNumber', 'P-1234') + para('Normal', 'Document number:') + para('DocumentNumber', 'EXM-0099-XXX-00XXX') + para('RevisionNumber', 'A') + '</w:body></w:document>');
  z.file('word/footer1.xml', '<?xml version="1.0"?><w:ftr ' + W + '>' + para('Footer', 'Title: Document Name / ID\nProject No: P-1234 | Contract No: C-0099 | Date Published: 01/01/2026\nExample Creek Pipeline - Stage 1 - Uncontrolled Document when Printed') + para('Footer', 'Page 1 of 2') + '</w:ftr>');
  z.file('word/header1.xml', '<?xml version="1.0"?><w:hdr ' + W + '><w:p/></w:hdr>');
  z.file('word/_rels/header1.xml.rels', '<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/image1.png"/></Relationships>');
  z.file('word/media/image1.png', fs.readFileSync(path.join(__dirname, '..', 'img', 'report-logo.png')));
  z.file('word/theme/theme1.xml', '<?xml version="1.0"?><a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><a:themeElements><a:clrScheme name="x"><a:dk1><a:sysClr val="windowText" lastClr="000000"/></a:dk1><a:dk2><a:srgbClr val="224466"/></a:dk2><a:accent1><a:srgbClr val="CC3311"/></a:accent1></a:clrScheme></a:themeElements></a:theme>');
  const f = path.join(os.tmpdir(), 'gc-template-' + Date.now() + '.docx');
  fs.writeFileSync(f, await z.generateAsync({ type: 'nodebuffer' }));
  return f;
}
// a small workbook through the shared Excel writer, unzipped: { sheet, styles, files }
const workbook = p => p.evaluate(async () => {
  const X = GC.xlsxBook, b = await X.book([{ name: 'Things', first: true, freeze: 1, cols: [{ h: '#', w: 5 }, { h: 'Thing', w: 30 }, { h: 'Where', w: 20 }, { h: 'Note', w: 40 }],
    pre: [{ ht: 24, cells: [{ v: 'Things', s: X.ST.title }] }], rows: [[{ v: 1, t: 'n', s: X.ST.num }, { v: 'Gate', s: X.ST.bold }, { v: 'Creek', s: X.ST.text }, { v: 'Fine & dandy', s: X.ST.text }]] }], { title: 'Thing Register' });
  const z = await JSZip.loadAsync(b);
  return { sheet: await z.file('xl/worksheets/sheet1.xml').async('string'), styles: await z.file('xl/styles.xml').async('string'), wb: await z.file('xl/workbook.xml').async('string'), files: Object.keys(z.files) };
});
const pdfText = (p, fn) => p.evaluate(async fn => { const r = await GC.docStyle[fn](); const u = new Uint8Array(await r.blob.arrayBuffer()); let s = ''; for (let i = 0; i < u.length; i++) s += String.fromCharCode(u[i]); return s; }, fn);

(async () => {
  const srv = await serve(), b = await chromium.launch(), dev = 'iPad Pro 11 landscape', docx = await template();
  const ctx = await b.newContext({ ...devices[dev], acceptDownloads: true });
  await ctx.addInitScript(() => { localStorage.setItem('gc.welcomed', '1'); localStorage.setItem('gc.layout', 'tablet'); });
  await ctx.route(/arcgisonline|openstreetmap|opentopomap|spatial-gis|spatial-img|nominatim|google/, r => r.abort());
  const p = await ctx.newPage(); const errs = []; p.on('pageerror', e => errs.push(e.message));
  const url = 'http://127.0.0.1:' + srv.address().port + '/';
  await p.goto(url); await p.waitForFunction(() => window.GC && GC.project && GC.docStyle && GC.xlsxBook, null, { timeout: 60000 });

  // ----- the built-in style -----
  ok(await p.evaluate(() => { const s = GC.docStyle.get(); return !s.ok && s.ink === '#58595B' && s.acc === '#EC6608' && /Uncontrolled Document when Printed$/.test(s.footer); }), dev + ': with no template, the built-in style (grey titles, orange subtitles, the project name in the footer)');
  let x = await workbook(p);
  ok(/<name val="Arial"\/>/.test(x.styles) && /FF58595B/.test(x.styles) && /Thing Register/.test(x.sheet) && /Date published/.test(x.sheet) && /<oddFooter>/.test(x.sheet) && x.files.includes('xl/media/logo.jpeg'), dev + ': workbooks already carry the letterhead, the built-in logo and the footer');

  // ----- Settings › Document style › Import a Word template -----
  await p.click('#btn-settings'); await p.waitForSelector('#modal #st-docstyle');
  ok(/Documents/.test(await p.textContent('#modal')), dev + ': Settings has a Documents section');
  await p.click('#modal #st-docstyle'); await p.waitForSelector('#modal .ds');
  await p.setInputFiles('#modal #ds-file', docx);
  await p.waitForFunction(() => document.querySelector('#modal .ds-logo img') && /Read from/.test(document.querySelector('#modal .ds-src').textContent), null, { timeout: 20000 });
  const v = await p.evaluate(() => ['ds-title', 'ds-proj', 'ds-con', 'ds-doc', 'ds-foot'].map(i => document.getElementById(i).value));
  ok(v.join(' | ') === 'Example Creek Pipeline Works | P-1234 | C-0099 | EXM-0099-XXX-00XXX | Example Creek Pipeline - Stage 1 - Uncontrolled Document when Printed', dev + ': the template’s subtitle, project, contract and document numbers and footer line are read: ' + v.join(' | '));
  if (out) await p.screenshot({ path: path.join(out, 'docstyle-dialog.png') });
  await p.fill('#modal #ds-doc', 'EXM-0099-ABC-00001');
  await p.click('#modal [data-a=ok]');
  const s = await p.evaluate(() => { const s = GC.docStyle.get(); return Object.assign({}, s, { logo: !!s.logo, saved: !!(GC.project.docstyle && GC.project.docstyle.t > 0) }); });
  ok(s.ok && s.ink === '#224466' && s.acc === '#CC3311' && s.logo && s.lw > 20 && s.docNo === 'EXM-0099-ABC-00001' && s.saved && /\.docx$/.test(s.from), dev + ': saved with the project: the theme colours, the logo and the edited document number');

  // ----- the PDFs -----
  const pdf = await pdfText(p, 'sample');
  if (out) fs.writeFileSync(path.join(out, 'docstyle-sample.pdf'), Buffer.from(pdf, 'latin1'));
  ok(/^%PDF/.test(pdf) && /\(Sample Report\)/.test(pdf) && /\(Example Creek Pipeline Works\)/.test(pdf) && /\(P-1234\)/.test(pdf) && /\(EXM-0099-ABC-00001\)/.test(pdf) && /Document Approval/.test(pdf),
    dev + ': a PDF cover in the template: title, subtitle, project table and the approval table');
  ok(/Project No: P-1234  \|  Contract No: C-0099  \|  Date Published: \d\d\/\d\d\/\d{4}/.test(pdf) && /\(Example Creek Pipeline - Stage 1 - Uncontrolled Document when Printed\)/.test(pdf) && /Page 1 of 1/.test(pdf), dev + ': and the template’s footer on each page');
  ok(/0\.133 0\.267 0\.400 rg/.test(pdf) && /0\.800 0\.200 0\.067 rg/.test(pdf) && /\/Subtype \/Image/.test(pdf), dev + ': in the template’s colours, with its logo');

  // ----- the workbooks -----
  x = await workbook(p);
  ok(/Thing Register/.test(x.sheet) && /Example Creek Pipeline Works/.test(x.sheet) && /P-1234/.test(x.sheet) && /EXM-0099-ABC-00001/.test(x.sheet) && /<mergeCells count="\d+">/.test(x.sheet), dev + ': a workbook’s letterhead: the title, subtitle and the project table');
  ok(/FF224466/.test(x.styles) && /FFCC3311/.test(x.styles) && /<name val="Arial"\/>/.test(x.styles) && /showGridLines="0"/.test(x.sheet), dev + ': in the template’s colours and font, without gridlines');
  ok(/<oddFooter>&amp;L&amp;&quot;Arial,Bold&quot;&amp;7 Title: Thing Register  \|  Project No: P-1234  \|  Contract No: C-0099  \|  Date Published: \d\d\/\d\d\/\d{4}&amp;R&amp;&quot;Arial,Regular&quot;&amp;7 Example Creek Pipeline - Stage 1 - Uncontrolled Document when Printed  \|  Page &amp;P of &amp;N<\/oddFooter>/.test(x.sheet), dev + ': the template’s footer when printed');
  ok(/Fine &amp;amp; dandy|Fine &amp; dandy/.test(x.sheet) && /<drawing r:id="rId1"\/>/.test(x.sheet) && x.files.includes('xl/drawings/drawing1.xml') && x.files.includes('xl/media/logo.jpeg') && /_xlnm.Print_Titles/.test(x.wb) && /<autoFilter ref="A10:D11"\/>/.test(x.sheet) && /ySplit="10"/.test(x.sheet),
    dev + ': the logo at the top, the heading row repeated on each printed page, filters and the frozen heading below the letterhead');
  if (out) { const bl = await p.evaluate(async () => { const X = GC.xlsxBook, b = await X.book([{ name: 'Things', first: true, cols: [{ h: '#', w: 5 }, { h: 'Thing', w: 30 }, { h: 'Where', w: 20 }, { h: 'Note', w: 40 }], rows: [] }], { title: 'Thing Register' }); const u = new Uint8Array(await b.arrayBuffer()); let s = ''; for (let i = 0; i < u.length; i++) s += String.fromCharCode(u[i]); return s; }); fs.writeFileSync(path.join(out, 'docstyle.xlsx'), Buffer.from(bl, 'latin1')); }

  // ----- kept with the project -----
  await p.reload(); await p.waitForFunction(() => window.GC && GC.project && GC.docStyle, null, { timeout: 60000 });
  ok(await p.evaluate(() => { const s = GC.docStyle.get(); return s.ok && s.projNo === 'P-1234' && s.contractNo === 'C-0099' && !!s.logo; }), dev + ': after a reload, the style is still the project’s');

  // ----- a member who is not an admin sees it, but cannot change it -----
  await p.evaluate(() => { GC.cloud = GC.cloud || {}; GC.__team = GC.cloud.team; GC.cloud.team = () => ({ id: 't', role: 'member' }); GC.docStyle.dialog(); });
  await p.waitForSelector('#modal .ds');
  ok(await p.evaluate(() => document.getElementById('ds-proj').disabled && !document.getElementById('ds-file') && !document.querySelector('#modal [data-a=ok]') && /Set by an owner or admin/.test(document.querySelector('#modal .ds').textContent)), dev + ': a member sees the style but cannot change it');
  await p.evaluate(() => { GC.closeModal(); GC.cloud.team = GC.__team; });

  // ----- back to the built-in style -----
  await p.evaluate(() => GC.docStyle.dialog()); await p.waitForSelector('#modal [data-a=reset]');
  await p.click('#modal [data-a=reset]');
  ok(await p.evaluate(() => { const s = GC.docStyle.get(); return !s.ok && s.ink === '#58595B' && !s.projNo && GC.project.docstyle.none; }), dev + ': Use the built-in style goes back (and says so to the other devices)');
  x = await workbook(p);
  ok(/FF58595B/.test(x.styles) && !/P-1234/.test(x.sheet) && !/FF224466/.test(x.styles), dev + ': the workbooks follow');

  ok(errs.length === 0, dev + ': no page errors' + (errs.length ? ' (' + errs.join('; ') + ')' : ''));
  fs.unlinkSync(docx);
  await b.close(); srv.close();
  console.log(fails ? fails + ' FAILED' : 'ALL PASS');
  process.exit(fails ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
