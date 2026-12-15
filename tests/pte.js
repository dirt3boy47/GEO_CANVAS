// GeoCanvas Permit to Excavate (MSID-4-2053), on an emulated iPad: the questionnaire (Part A details, Part B 34 items
// Y/N/N/A with N flagged, the services table), approve (Part C confirmations, issuer signature), issue (Part D), workers
// sign on (Part I), daily excavation inspection with a corrective action (Part J), revalidation (Part G, +7 days),
// transfer (Part H, three signatures), close out (Parts E and F); then the filled Word form (the template's own tick
// boxes and cells) and the PDF (the form's parts first, then GeoCanvas's record and the plan sheet).
//   node tests/pte.js [outDir]     (NODE_PATH=/opt/node-tools/node_modules; writes the .docx and .pdf to outDir)
const { chromium, devices } = require('playwright');
const fs = require('fs'), path = require('path');
const JSZip = require('../vendor/jszip.min.js');
const PDFLib = require('../vendor/pdflib/pdf-lib.min.js');
const { execFileSync } = require('child_process');
// real documents to attach: a two-page SWMS, a password-protected Before You Dig PDF (no password to open, like most
// BYDA responses) and a PNG drawing
async function testPdf(lines) {
  const d = await PDFLib.PDFDocument.create(), f = await d.embedFont(PDFLib.StandardFonts.Helvetica);
  lines.forEach(t => d.addPage([595, 842]).drawText(t, { x: 60, y: 700, size: 28, font: f }));
  return Buffer.from(await d.save());
}
function encrypt(buf) {
  const py = 'import sys,io\nfrom pypdf import PdfReader,PdfWriter\nw=PdfWriter(clone_from=PdfReader(io.BytesIO(sys.stdin.buffer.read())))\nw.encrypt(user_password="",owner_password="owner",algorithm="RC4-128")\no=io.BytesIO();w.write(o);sys.stdout.buffer.write(o.getvalue())';
  return execFileSync('python3', ['-c', py], { input: buf });
}
function pdfPages(file) {
  const py = 'import sys,json\nfrom pypdf import PdfReader\nr=PdfReader(sys.argv[1])\nprint(json.dumps([{"t":(pg.extract_text() or ""),"img":len(pg.images)} for pg in r.pages]))';
  return JSON.parse(execFileSync('python3', ['-c', py, file]).toString());
}
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
const serve = require('./serve');
let fails = 0;
const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) fails++; };
const out = process.argv[2];

(async () => {
  const srv = await serve(), URL = 'http://127.0.0.1:' + srv.address().port + '/';
  const b = await chromium.launch();
  const dev = 'iPad Pro 11 landscape', C = [-27.5598, 151.9507];
  const ctx = await b.newContext({ ...devices[dev], acceptDownloads: true });
  await ctx.addInitScript(() => { if (!localStorage.getItem('gc.settings')) localStorage.setItem('gc.settings', JSON.stringify({ advanced: true })); localStorage.setItem('gc.welcomed', '1'); localStorage.setItem('gc.layout', 'tablet'); });
  await ctx.route(/arcgisonline|openstreetmap|opentopomap|spatial-gis|spatial-img|nominatim|google/, r => r.abort());
  const p = await ctx.newPage(); const errs = []; p.on('pageerror', e => errs.push(e.message));
  await p.goto(URL); await p.waitForFunction(() => window.GC && GC.project && GC.permits && window.PTE, null, { timeout: 60000 });
  await p.evaluate(c => GC.map.setView(c, 18, { animate: false }), C);
  // a design water main with a start chainage through the area, and a gas service crossing it
  await p.evaluate(c => {
    const pt = (dx, dy) => { const q = GC.map.containerPointToLatLng(GC.map.latLngToContainerPoint(c).add([dx, dy])); return [q.lng, q.lat]; };
    GC.insertLayer({ id: 'dm', name: 'Design water', kind: 'vector', visible: true, opacity: 1, style: {}, geojson: { type: 'FeatureCollection', features: [
      { type: 'Feature', properties: { name: 'PTW-02 DN600 DICL', '@ch0': 1000 }, geometry: { type: 'LineString', coordinates: [pt(-400, 0), pt(400, 0)] } },
      { type: 'Feature', properties: { name: 'DN100 gas main', OWNER: 'APA' }, geometry: { type: 'LineString', coordinates: [pt(0, -300), pt(0, 300)] } }] } });
    GC.refreshLayers();
  }, C);
  const mb = await p.locator('#map').boundingBox(), cx = mb.x + mb.width / 2, cy = mb.y + mb.height / 2;
  const sig = async () => { await p.locator('#modal .pm-sig').scrollIntoViewIfNeeded(); const s = await p.locator('#modal .pm-sig').boundingBox(); await p.mouse.move(s.x + 30, s.y + 80); await p.mouse.down(); for (let i = 1; i <= 12; i++) await p.mouse.move(s.x + 30 + i * 20, s.y + 80 + (i % 2 ? -30 : 25)); await p.mouse.up(); };
  const okBtn = async () => { await p.click('#modal [data-a=ok]'); await p.waitForTimeout(150); };
  const sheetBack = () => p.waitForSelector('#modal .pm-sheet');
  const act = async a => { await p.click('#modal [data-act=' + a + ']'); await p.waitForSelector('#modal .pm-step'); };
  const tickAll = async () => { for (const c of await p.$$('#modal [data-c]')) await c.check(); };

  // ---- raise: Permits › New permit › Permit to Excavate
  await p.click('#btn-permits'); await p.click('#modal [data-a=new]');
  ok(/Permit to Excavate/.test(await p.textContent('#modal [data-t=dig]')), dev + ': New permit offers the Permit to Excavate');
  await p.click('#modal [data-t=dig]');
  await p.waitForSelector('#plan-bar [data-a=skip]'); await p.click('#plan-bar [data-a=skip]');
  await p.waitForSelector('#measure-panel:not([hidden])');
  for (const [dx, dy] of [[-80, -60], [80, -60], [80, 60], [-80, 60]]) { await p.mouse.click(cx + dx, cy + dy); await p.waitForTimeout(120); }
  await p.click('#ms-action'); await p.waitForSelector('#modal .pm-form');
  const form = await p.textContent('#modal');
  ok(/Part A · Permit details/.test(form) && /Part B · Pre-excavation verification/.test(form) && (await p.$$('#modal .pb-row')).length === 34 && (await p.$$('#modal .pb-svc tbody tr')).length === 9, dev + ': the form has Part A, the 34 Part B items and the 9 services');
  ok((await p.inputValue('#pf-projectName')) === await p.evaluate(() => GC.project.name) && /^1\+\d{3}\.\d – 1\+\d{3}\.\d$/.test(await p.inputValue('#pf-chainage')), dev + ': it fills what it knows: the project and the chainages along the design main (' + await p.inputValue('#pf-chainage') + ')');
  ok(/Above the line/.test(await p.textContent('#modal .pb-row[data-i="5"]')), dev + ': above-the-line controls are marked');
  await p.fill('#pf-title', 'Trench for the DN600 main'); await p.fill('#pf-holder', 'Alex Crew'); await p.fill('#pf-company', 'CPB Contractors');
  await p.fill('#pf-projectNo', 'T2W-05304'); await p.fill('#pf-org', 'CNJV'); await p.fill('#pf-location', 'Watts Siding Rd, Toowoomba'); await p.fill('#pf-swms', 'SWMS-EX-012');
  await p.check('#pf-plans input[value="Gas Pipes"]'); await p.check('#pf-plans input[value="Air / Water Pipes"]');
  await p.fill('#pf-otherSvc', 'Telstra pit at CH 1+050, 2 m L'); await p.fill('#pf-byda', '34567890');
  await p.fill('#pf-bydaDate', new Date().toISOString().slice(0, 10));
  await p.check('#sad-under'); await p.fill('#sad-plant', '20 t excavator'); await p.fill('#sad-w', '1000'); await p.fill('#sad-d', '500');
  await p.fill('#pf-scope', 'Excavate trench for the DN600 water main, CH 1+030 to 1+070, as per SWMS-EX-012.');
  await okBtn();
  ok(/Answer every Part B item/.test(await p.textContent('#pf-err')), dev + ': every Part B item must be answered');
  await p.click('#modal [data-a=pb-y]');
  await p.click('#modal .pb-row[data-i="3"] .pbo-n'); // asset owners advised: N
  await p.click('#modal .pb-row[data-i="14"] .pbo-n'); // mechanical excavation prohibited (above the line): N
  await p.click('#modal .pb-row[data-i="10"] .pbo-na');
  ok(/All 34 answered · 2 answered N/.test(await p.textContent('#pb-count')) && await p.evaluate(() => getComputedStyle(document.querySelector('.pb-row[data-i="3"]')).backgroundColor !== 'rgba(0, 0, 0, 0)'), dev + ': N answers are counted and flagged (' + await p.textContent('#pb-count') + ')');
  if (out) { await p.locator('#modal .pb-row[data-i="2"]').scrollIntoViewIfNeeded(); await p.evaluate(() => document.querySelector('#modal .pb-row[data-i="1"]').scrollIntoView({ block: 'start' })); await p.screenshot({ path: path.join(out, 'pte-part-b.png') }); }
  await p.fill('#pb-other', 'Rail corridor permit');
  for (const [r, c, v] of [[1, 'present', 'Y'], [1, 'buried', 'Y'], [1, 'byd', 'Y'], [2, 'present', 'Y'], [2, 'buried', 'N'], [6, 'present', 'Y']]) await p.click(`#modal input[name="sv-${r}-${c}"][value=${v}] + span`);
  if (out) { await p.evaluate(() => document.querySelector('#modal .pb-svc').scrollIntoView({ block: 'center' })); await p.screenshot({ path: path.join(out, 'pte-services.png') }); }
  await p.fill('#pf-conditions', 'Pothole the gas main before any machine digs within 1 m.');
  await okBtn(); await sheetBack();
  let sheet = await p.textContent('#modal');
  const no = (sheet.match(/PTE-\d{6}-[A-Z0-9]{3}/) || [])[0];
  ok(!!no && /Awaiting approval/.test(sheet), dev + ': raised ' + no);
  ok(/Part B 4 answered N/.test(sheet) && /Part B 15 answered N \(above the line\)/.test(sheet) && /31 Y · 2 N · 1 N\/A/.test(sheet) && /Services present.*Gas, Water, Tele-Communication/.test(sheet), dev + ': the sheet flags the N answers in the clash check and sums up Part B and the services');

  // the next step, the Parts with who signed them, and attached documents
  ok(/Waiting for the Permit Issuer to approve \(Part C\)/.test(await p.textContent('#modal .pm-next')) && !!(await p.$('#modal .pm-next [data-act=approve]')), dev + ': the sheet says what happens next, with its button');
  const parts = await p.$$eval('#modal .pm-part-row', rs => rs.map(r => r.querySelector('.pm-pt').textContent + (r.classList.contains('done') ? '✓' : '') + (r.querySelector('[data-act]') ? '[' + r.querySelector('[data-act]').getAttribute('data-act') + ']' : '')));
  ok(parts.join(' ') === 'A–B✓ C[approve] D I J G H E F', dev + ': the Parts: A–B signed, Part C to sign with its button (' + parts.join(' ') + ')');
  await p.click('#modal [data-doc=add]'); await p.waitForSelector('#modal .pm-doccat');
  const [fc] = await Promise.all([p.waitForEvent('filechooser'), p.click('#modal .pm-doccat [data-c=swms]')]);
  await fc.setFiles([{ name: 'SWMS-EX-012 Excavation.pdf', mimeType: 'application/pdf', buffer: await testPdf(['SWMS TEST PAGE ONE', 'SWMS TEST PAGE TWO']) }]);
  await p.waitForFunction(() => /SWMS-EX-012 Excavation\.pdf/.test((document.querySelector('#modal .pm-docs') || {}).textContent || ''), null, { timeout: 15000 });
  await p.click('#modal [data-doc=add]'); await p.waitForSelector('#modal .pm-doccat');
  const [fc2] = await Promise.all([p.waitForEvent('filechooser'), p.click('#modal .pm-doccat [data-c=byd]')]);
  await fc2.setFiles([{ name: 'BYD 34567890 plans.pdf', mimeType: 'application/pdf', buffer: encrypt(await testPdf(['BYD TEST PLAN'])) }, { name: 'Design long section.png', mimeType: 'image/png', buffer: PNG }]);
  await p.waitForFunction(() => document.querySelectorAll('#modal .pm-doc').length === 3, null, { timeout: 15000 });
  const docsTxt = await p.textContent('#modal');
  ok(/Attached documents \(3\)/.test(docsTxt) && /SWMS \/ Work Pack.*SWMS-EX-012 Excavation\.pdf/.test(docsTxt) && /Before You Dig plans and drawings.*BYD 34567890 plans\.pdf.*Design long section\.png/.test(docsTxt) && /Documents attached/.test(docsTxt), dev + ': documents are attached by kind (SWMS, BYD and drawings) and logged');
  const [od] = await Promise.all([p.waitForEvent('download'), p.click('#modal .pm-doc [data-doc=open]')]);
  ok(od.suggestedFilename() === 'SWMS-EX-012 Excavation.pdf', dev + ': Open gives the document back (' + od.suggestedFilename() + ')');
  ok(await p.evaluate(() => { const x = GC.permits.all()[0].p; return Object.keys(GC.photos.refsIn([x && GC.permits.all()[0].l])).filter(k => GC.photos.refsIn([GC.permits.all()[0].l])[k].doc).length === 3; }), dev + ': the documents sync and back up with the project (as its files)');
  // ---- approve: Part C, from the Parts
  await p.click('#modal .pm-parts [data-act=approve]'); await p.waitForSelector('#modal .pm-step');
  ok((await p.$$('#modal [data-c]')).length === 6 && /Answered N in Part B/.test(await p.textContent('#modal')) && (await p.$$('#modal .pm-clash li.stop')).length >= 1, dev + ': approving shows the six Part C confirmations and the N answers');
  await tickAll(); await p.check('#ps-rev'); await p.fill('#ps-name', 'Jordan Issuer'); await p.fill('#ps-cond', 'Spotter at all times near the gas main.'); await sig();
  await okBtn(); await sheetBack();
  ok(/Approved, to issue/.test(await p.textContent('#modal')), dev + ': approved with the issuer’s signature');
  ok(/C✓ D\[issue\]/.test((await p.$$eval('#modal .pm-part-row', rs => rs.map(r => r.querySelector('.pm-pt').textContent + (r.classList.contains('done') ? '✓' : '') + (r.querySelector('[data-act]') ? '[' + r.querySelector('[data-act]').getAttribute('data-act') + ']' : '')))).join(' ')) && /Jordan Issuer/.test(await p.textContent('#modal .pm-parts')) && /Approved: issue it on site \(Part D\)/.test(await p.textContent('#modal .pm-next')), dev + ': Part C shows who signed it; Part D is next');
  // ---- issue: Part D
  await act('issue'); ok(/I confirm and accept the conditions/.test(await p.textContent('#modal')), dev + ': issuing shows the Part D acceptance');
  await p.fill('#ps-name', 'Alex Crew'); await sig(); await okBtn(); await sheetBack();
  const to1 = await p.evaluate(() => GC.permits.all()[0].p.to);
  ok(/Active/.test(await p.textContent('#modal')) && Math.abs(to1 - (Date.now() + 7 * 864e5)) < 120e3 + 864e5, dev + ': issued for up to 7 days');
  // ---- workers sign on: Part I
  for (const n of ['Sam Taylor', 'Kim Lee']) { await act('signon'); await p.fill('#ps-name', n); await p.fill('#ps-role', 'CNJV labourer'); await sig(); await okBtn(); await sheetBack(); }
  // ---- daily inspection: Part J with a corrective action
  await act('revalidate');
  ok((await p.$$('#modal [data-c]')).length === 9 && /Benching/.test(await p.textContent('#modal .pm-check')), dev + ': the daily inspection lists the nine Part J criteria');
  await tickAll(); await p.fill('#ps-name', 'Morgan Competent');
  await p.fill('.pm-ca-row [data-k=obs]', 'Spoil within 1 m of the edge'); await p.fill('.pm-ca-row [data-k=act]', 'Move spoil outside the ZoI'); await p.fill('.pm-ca-row [data-k=owner]', 'Alex Crew'); await p.fill('.pm-ca-row [data-k=due]', '2026-12-12');
  await sig(); await okBtn(); await sheetBack();
  // ---- revalidation: Part G
  await act('extend'); ok(/1st revalidation/.test(await p.textContent('#modal h2')), dev + ': the first revalidation (Part G)');
  await tickAll(); await p.fill('#ps-name', 'Morgan Competent'); await sig(); await okBtn(); await sheetBack();
  const to2 = await p.evaluate(() => GC.permits.all()[0].p.to);
  ok(to2 - to1 > 6.9 * 864e5, dev + ': revalidated for another 7 days');
  // ---- transfer: Part H
  await act('transfer'); ok((await p.inputValue('#ps-name')) === '', dev + ': with nobody signed in, the issuer types their name'); await p.fill('#ps-name', 'Jordan Issuer'); await sig(); await okBtn();
  await p.waitForSelector('#modal .pm-step'); ok((await p.inputValue('#ps-name')) === 'Alex Crew', dev + ': the releasing acceptor is the current one'); await sig(); await okBtn();
  await p.waitForSelector('#modal .pm-step'); await p.fill('#ps-name', 'Riley Nightshift'); await sig(); await okBtn(); await sheetBack();
  ok(/Transferred \(Part H\)/.test(await p.textContent('#modal')), dev + ': transferred, with three signatures');
  // ---- the files, before close-out
  const dl = async a => { const [d] = await Promise.all([p.waitForEvent('download', { timeout: 60000 }), p.click('#modal [data-a=' + a + ']')]); const f = path.join(out || require('os').tmpdir(), d.suggestedFilename()); await d.saveAs(f); return f; };
  // ---- close out: Parts E and F
  await act('close'); ok(/Part E/.test(await p.textContent('#modal h2')), dev + ': close out starts with Part E (acceptor)');
  await tickAll(); ok((await p.inputValue('#ps-name')) === 'Riley Nightshift', dev + ': the acceptor is the one it was transferred to'); await sig(); await okBtn();
  await p.waitForSelector('#modal .pm-step'); ok(/Part F/.test(await p.textContent('#modal h2')), dev + ': then Part F (issuer)'); await p.fill('#ps-name', 'Jordan Issuer'); await sig(); await okBtn(); await sheetBack();
  ok(/Closed/.test(await p.textContent('#modal .pm-head')), dev + ': closed');

  const docx = await dl('docx');
  ok(/Permit to Excavate PTE-/.test(path.basename(docx)) && fs.statSync(docx).size > 100000, dev + ': the Word file is saved (' + path.basename(docx) + ', ' + Math.round(fs.statSync(docx).size / 1024) + ' KB)');
  const z = await JSZip.loadAsync(fs.readFileSync(docx)), x = await z.file('word/document.xml').async('string');
  const boxes = [...x.matchAll(/<w:checkBox>(.*?)<\/w:checkBox>/g)].map(m => /<w:checked\/>/.test(m[1]));
  const on = i => boxes[i], base = k => k < 16 ? 9 + 6 * Math.floor(k / 2) + 3 * (k % 2) : 57 + 6 * Math.floor((k - 16) / 2) + 3 * ((k - 16) % 2);
  ok(boxes.length === 111 && on(3) && on(5) && !on(0) && on(8) && !on(7), dev + ': Part A: services on plans (gas, air/water) and underground SAD are ticked in the form’s own boxes');
  ok(on(base(0)) && !on(base(0) + 1) && on(base(3) + 1) && !on(base(3)) && on(base(14) + 1) && on(base(10) + 2) && boxes.filter(Boolean).length === 3 + 34, dev + ': Part B: each item ticked once, Y, N or N/A as answered (' + boxes.filter(Boolean).length + ' ticked)');
  const txt = x.replace(/<w:tab\/>/g, ' ').replace(/<[^>]+>/g, '');
  ok([no, 'T2W-05304', 'CNJV', 'Watts Siding Rd, Toowoomba', 'SWMS-EX-012', 'Alex Crew', 'CPB Contractors', 'Telstra pit at CH 1+050', 'Before You Dig job 34567890', '20 t excavator', '1000 ', '500 ', 'Excavate trench for the DN600', 'Rail corridor permit', 'Pothole the gas main', 'Spotter at all times'].every(s => txt.indexOf(s) >= 0), dev + ': the typed fields are filled in');
  ok(['Jordan Issuer', 'Sam Taylor (CNJV labourer)', 'Kim Lee', 'Morgan Competent', 'Riley Nightshift', 'Spoil within 1 m of the edge', 'Move spoil outside the ZoI', '12/12/2026'].every(s => txt.indexOf(s) >= 0), dev + ': names in Parts C, D, G, H, I and J, and the corrective action');
  const media = Object.keys(z.files).filter(n => /^word\/media\/gc\d+\.jpeg$/.test(n));
  ok(media.length >= 12, dev + ': the signatures and the plan are pictures in the form (' + media.length + ')');
  ok(/Attached documents \(3\)/.test(txt) && /SWMS \/ Work Pack: SWMS-EX-012 Excavation\.pdf/.test(txt), dev + ': the Word file lists the attached documents');
  ok(/Attachment to Permit to Excavate/.test(txt) && /Assets in and near the area/.test(txt) && /DN100 gas main · Gas pipe DN100 · crosses at CH 1\+/.test(txt), dev + ': the last page has the plan and the assets, with the gas main where it crosses');
  ok((x.match(/<w:sym w:font="Wingdings" w:char="F0FC"\/>/g) || []).length === 6 + 6, dev + ': the services table and Part C are ticked (' + (x.match(/F0FC/g) || []).length + ')');
  // the PDF: the form's parts first, then GeoCanvas's own record and the plan sheet
  await p.click('#modal [data-a=pdf]'); await p.waitForSelector('#modal [data-a=save]', { timeout: 60000 });
  // Save offers the attached documents, SWMS first, then Before You Dig; SWMS and BYD are ticked
  const offered = await p.$$eval('#modal .pm-pdfdocs label.opt', ls => ls.map(l => l.querySelector('b').textContent + (l.querySelector('input').checked ? '✓' : '')));
  ok(offered.join(' | ') === 'SWMS-EX-012 Excavation.pdf✓ | BYD 34567890 plans.pdf✓ | Design long section.png✓', dev + ': Save offers the documents to add, SWMS first, ticked (' + offered.join(' | ') + ')');
  if (out) await p.screenshot({ path: path.join(out, 'pte-pdf-docs.png') });
  const permitPages = +(/· (\d+) pages ·/.exec(await p.textContent('#modal .sub')) || [])[1];
  await p.locator('#modal .pm-pdfdocs input').nth(2).uncheck();
  ok((await p.textContent('#modal [data-a=save]')) === 'Add 2 documents…', dev + ': unticking one changes the button');
  await p.locator('#modal .pm-pdfdocs input').nth(2).check();
  await p.click('#modal [data-a=save]');
  await p.waitForFunction(() => /PDF with documents ready/.test((document.querySelector('#modal h2') || {}).textContent || ''), null, { timeout: 60000 });
  const joinedInfo = await p.textContent('#modal');
  ok(/\+ SWMS-EX-012 Excavation\.pdf: 2 pages/.test(joinedInfo) && /\+ BYD 34567890 plans\.pdf: 1 page/.test(joinedInfo) && /\+ Design long section\.png: 1 page/.test(joinedInfo) && !/Not added/.test(joinedInfo), dev + ': the documents are added: ' + joinedInfo.slice(0, 200));
  const pdf = await dl('save'), pdfTxt = execFileSync('pdftotext', ['-layout', pdf, '-']).toString(), pages = pdfPages(pdf);
  ok(/Permit to Excavate/.test(pdfTxt) && /PART A: PERMIT DETAILS/.test(pdfTxt) && /PART J: DAILY EXCAVATION INSPECTION/.test(pdfTxt) && /PART H: PERMIT TO WORK TRANSFER/.test(pdfTxt), dev + ': the PDF has the form’s parts A to J');
  ok(/\bDETAILS\b/.test(pdfTxt) && !/CHECKLIST/.test(pdfTxt), dev + ': GeoCanvas’s record page leaves out the checklist (Part J already lists it)');
  const tail = pages.slice(permitPages);
  ok(permitPages > 4 && pages.length === permitPages + 4 && /SWMS TEST PAGE ONE/.test(tail[0].t) && /SWMS TEST PAGE TWO/.test(tail[1].t) && tail[2].img === 1 && !/\w/.test(tail[2].t) && tail[3].img === 1 && /Before You Dig plans and drawings: Design long section\.png/.test(tail[3].t),
    dev + ': after the permit (' + permitPages + ' pages): the SWMS pages, then the password-protected BYD plan (drawn as a picture), then the drawing (' + pages.length + ' pages)');
  ok(errs.length === 0, dev + ': no page errors' + (errs.length ? ' (' + errs.join('; ') + ')' : ''));
  await b.close(); srv.close();
  console.log(fails ? fails + ' FAILED' : 'ALL PASS'); process.exit(fails ? 1 : 0);
})().catch(e => { console.log('FAIL ' + (e.stack || e)); process.exit(1); });
