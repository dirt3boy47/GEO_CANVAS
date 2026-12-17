// Lots (js/lots.js): the project's lot register on two devices of a team, against the GeoCanvas Worker running locally
// (wrangler dev on a clean local D1). A made-up register (.xlsx, read with its saved formula results) and lot plan (.kmz)
// are imported by the owner: each lot's corridor on the map, the register table and its filters, the lot at a place,
// the lot screen; the status (owners and admins) and the test results and ITP ref, merged field by field when two
// devices edit one lot; a newer register updates the lots, keeps what the team recorded and flags a lot it no longer
// has; the Excel has the Lot Register and the Crew Summary. No real project data is used here.
// node tests/lots.js [base url, default http://127.0.0.1:8787]
const { chromium } = require('playwright');
const fs = require('fs'), path = require('path'), os = require('os');
const BASE = process.argv[2] || 'http://127.0.0.1:8787';
let fails = 0;
const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) fails++; };

// ---- the made-up register and lot plan: a 900 m test pipeline "TST" running east at latitude -27.56 ----
const LAT = -27.56, LON0 = 151.95, DEG = 1 / (111320 * Math.cos(LAT * Math.PI / 180)); // degrees of longitude per metre
const lonAt = m => +(LON0 + m * DEG).toFixed(7);
const corridor = (m0, m1, w) => { const h = w / 2 / 111320; return [[lonAt(m0), LAT - h], [lonAt(m1), LAT - h], [lonAt(m1), LAT + h], [lonAt(m0), LAT + h], [lonAt(m0), LAT - h]]; };
const coords = cs => cs.map(c => c[0] + ',' + c[1] + ',0').join(' ');
const desc = (id, extra) => '<![CDATA[<table><tr><td><b>Lot</b></td><td>' + id + '</td></tr><tr><td>Crew</td><td>' + extra + '</td></tr><tr><td>Location reference</td><td>Start: E 400000.000 N 6950000.000</td></tr></table>]]>';
function kml(rev) {
  const lot = (id, m0, m1, w, crew) => '<Placemark><name>' + id + '</name><description>' + desc(id, crew) + '</description><MultiGeometry><Point><coordinates>' + lonAt((m0 + m1) / 2) + ',' + LAT + ',0</coordinates></Point><Polygon><outerBoundaryIs><LinearRing><coordinates>' + coords(corridor(m0, m1, w)) + '</coordinates></LinearRing></outerBoundaryIs></Polygon></MultiGeometry></Placemark>';
  const fac = [[lonAt(300), LAT + 0.004], [lonAt(400), LAT + 0.004], [lonAt(400), LAT + 0.005], [lonAt(300), LAT + 0.005], [lonAt(300), LAT + 0.004]];
  return '<?xml version="1.0" encoding="UTF-8"?><kml xmlns="http://www.opengis.net/kml/2.2"><Document><name>Test lot plan</name>' +
    '<Folder><name>TST - East to West (3 lots)</name><Folder><name>Open Cut crew - lots</name>' + lot('TST-OC01', 0, 400, 40, 'Open Cut') + lot('TST-OC02', 470, 900, 40, 'Open Cut') + (rev === 2 ? lot('TST-OC03', 900, 1000, 40, 'Open Cut') : '') + '</Folder>' +
    '<Folder><name>Trenchless bores - 1 lot</name>' + lot('TST-TL01', 400, 470, 70, 'Trenchless') + '</Folder></Folder>' +
    '<Folder><name>Test facility (FAC) - 1 lots</name><Placemark><name>Test facility site (indicative)</name><Polygon><outerBoundaryIs><LinearRing><coordinates>' + coords(fac) + '</coordinates></LinearRing></outerBoundaryIs></Polygon></Placemark>' +
    '<Placemark><name>FAC-FL01</name><Point><coordinates>' + lonAt(350) + ',' + (LAT + 0.0045) + ',0</coordinates></Point></Placemark></Folder>' +
    '<Folder><name>Hydrotest lots (1) - as baseline</name><Placemark><name>TST-HT01</name><LineString><coordinates>' + lonAt(0) + ',' + LAT + ',0 ' + lonAt(900) + ',' + LAT + ',0</coordinates></LineString></Placemark></Folder>' +
    '<Folder><name>Landholders (1)</name><Placemark><name>A landholder</name><Point><coordinates>' + lonAt(100) + ',' + (LAT + 0.001) + ',0</coordinates></Point></Placemark></Folder>' +
    '<Folder><name>KP markers (1 km)</name><Placemark><name>TST KP0</name><Point><coordinates>' + lonAt(0) + ',' + LAT + ',0</coordinates></Point></Placemark></Folder>' +
    '<Folder><name>Alignment Rev X (reference)</name><Placemark><name>TST alignment</name><LineString><coordinates>' + lonAt(0) + ',' + LAT + ',0 ' + lonAt(1000) + ',' + LAT + ',0</coordinates></LineString></Placemark></Folder>' +
    '</Document></kml>';
}
const HEAD = ['Lot ID', 'Lot Description', 'Pipeline', 'Crew', 'Construct order (this crew)', 'KP from', 'KP to', 'Pipe length (m)', 'Start', 'Finish', 'Working days', 'Overall Construct order', 'Road Crossings', 'Air Valves', 'Lot status', 'Summary of acceptance test results', 'Conformance report / ITP ref'];
const XS = d => Math.round(Date.UTC(+d.slice(0, 4), +d.slice(5, 7) - 1, +d.slice(8, 10)) / 86400000 + 25569); // an Excel date serial
function rows(rev) {
  const r = [
    ['FAC-FL01', 'Site preparation and civil', 'FAC', 'Facilities', '1 of 1', 'N/A', 'N/A', 0, '2027-01-19', '2027-03-05', 30, 1, 0, 0, '', '', ''],
    ['TST-OC01', 'East end to the creek bore', 'TST', 'Open Cut', '1 of 2', 0, 0.4, 400, '2027-02-22', '2027-03-11', 12, 2, 1, 2, 'Not yet assessed', '', ''],
    ['TST-TL01', 'Creek bore', 'TST', 'Trenchless', '1 of 1', 0.4, 0.47, 70, '2027-03-12', '2027-03-20', 7, 3, 0, 0, '', '', ''],
    ['TST-OC02', 'Creek bore to the west end', 'TST', 'Open Cut', '2 of 2', 0.47, 0.9, 430, '2027-03-22', rev === 1 ? '2027-04-09' : '2027-04-16', 14, 4, 2, 1, '', '', ''],
    ['TST-HT01', 'TST hydrotest - whole pipeline', 'TST', 'Hydrotest', '1 of 1', 0, 0.9, 900, '2027-05-03', '2027-05-14', 9, 5, '', '', '', '', '']
  ];
  if (rev === 2) { r.splice(0, 1); r.splice(3, 0, ['TST-OC03', 'West end extension', 'TST', 'Open Cut', '3 of 3', 0.9, 1.0, 100, '2027-04-19', '2027-04-23', 5, 6, 0, 1, '', '', '']); }
  return r;
}

(async () => {
  const b = await chromium.launch(), errs = [], tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'gc-lots-'));
  const team = await (await fetch(BASE + '/api/teams', { method: 'POST', headers: { 'X-GC-Key': '-', 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'Lots test' }) })).json();
  async function device(name, role) {
    const ctx = await b.newContext({ viewport: { width: 1280, height: 860 } });
    await ctx.addInitScript(() => localStorage.setItem('gc.welcomed', '1'));
    await ctx.route(/arcgisonline|openstreetmap|opentopomap|spatial-gis|spatial-img|nominatim|basemap|tile/, r => r.abort());
    const p = await ctx.newPage(); p.on('pageerror', e => errs.push(name + ': ' + e.message));
    await p.goto(BASE + '/'); await p.waitForFunction(() => window.GC && GC.project && GC.cloud && GC.workspace && GC.lots);
    await p.evaluate(([code, t, name, role]) => {
      GC.cloud._test.manual(true);
      GC.settings.cloud = { key: GC.cloud.normCode(code), device: name, team: Object.assign({}, t, { role }) }; GC.saveSettings();
      return GC.workspace.onJoin();
    }, [team.code, team.team, name, role]);
    await p.waitForFunction(() => GC.workspace.isWs(GC.project));
    return p;
  }
  const sync = p => p.evaluate(() => GC.saveNow().then(() => GC.cloud.run(true)).then(() => GC.cloud._test.idle()));
  const both = async (A, B) => { await sync(A); await sync(B); await sync(A); await sync(B); };
  const lot = (p, id) => p.evaluate(id => JSON.parse(JSON.stringify(GC.lots.get(id) || null)), id);

  const A = await device('PC', 'owner'), B = await device('iPad', 'member');
  // the files: an .xlsx written the way Excel writes one (shared strings; a formula cell with its saved result) and a .kmz
  const files = async rev => {
    const x = await A.evaluate(([head, rows]) => {
      const ss = [], si = s => { let i = ss.indexOf(s); if (i < 0) { ss.push(s); i = ss.length - 1; } return i; }, col = j => String.fromCharCode(65 + j);
      const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;');
      const cell = (v, ref, j) => v === '' || v == null ? '' : typeof v === 'number' ? (j === 7 ? '<c r="' + ref + '"><f>ROUND((G' + ref.slice(1) + '-F' + ref.slice(1) + ')*1000,0)</f><v>' + v + '</v></c>' : '<c r="' + ref + '"><v>' + v + '</v></c>') : '<c r="' + ref + '" t="s"><v>' + si(v) + '</v></c>';
      const all = [['Test Lot Register'], [], [], head].concat(rows), xml = all.map((r, i) => '<row r="' + (i + 1) + '">' + r.map((v, j) => cell(v, col(j) + (i + 1), i > 3 ? j : -1)).join('') + '</row>').join('');
      const z = new JSZip();
      z.file('[Content_Types].xml', '<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"/>');
      z.file('xl/workbook.xml', '<?xml version="1.0"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Crew Summary" sheetId="1" r:id="rId1"/><sheet name="Lot Register" sheetId="2" r:id="rId2"/></sheets></workbook>');
      z.file('xl/_rels/workbook.xml.rels', '<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="worksheet" Target="worksheets/sheet2.xml"/></Relationships>');
      z.file('xl/worksheets/sheet1.xml', '<?xml version="1.0"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>Crew Summary</t></is></c></row></sheetData></worksheet>');
      z.file('xl/worksheets/sheet2.xml', '<?xml version="1.0"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>' + xml + '</sheetData></worksheet>');
      z.file('xl/sharedStrings.xml', '<?xml version="1.0"?><sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' + ss.map(s => '<si><t>' + esc(s) + '</t></si>').join('') + '</sst>');
      return z.generateAsync({ type: 'base64' });
    }, [HEAD, rows(rev).map(r => r.map((v, j) => (j === 8 || j === 9) && v ? XS(v) : v))]);
    const k = await A.evaluate(text => { const z = new JSZip(); z.file('doc.kml', text); return z.generateAsync({ type: 'base64' }); }, kml(rev));
    const fx = path.join(tmp, 'Test_Lot_Register_r' + rev + '.xlsx'), fk = path.join(tmp, 'Test_Lot_Plan_r' + rev + '.kmz');
    fs.writeFileSync(fx, Buffer.from(x, 'base64')); fs.writeFileSync(fk, Buffer.from(k, 'base64'));
    return [fx, fk];
  };

  // ----- the section, before there is a register -----
  ok(!(await A.isVisible('#btn-lots')), 'Lots is hidden until Settings › Dilapidation is on');
  await A.click('#btn-settings'); await A.check('#modal #st-dilap'); await A.evaluate(() => GC.closeModal());
  await B.evaluate(() => { GC.settings.dilap = true; GC.saveSettings(); GC.dilap.apply(); });
  ok(await A.isVisible('#btn-lots'), 'with it on, Lots is in the top bar');
  await A.click('#btn-lots'); await A.waitForSelector('#modal .lt-main');
  ok(/No lot register in this project yet/.test(await A.textContent('#modal')) && await A.isVisible('#modal [data-a=imp]:not([disabled])'), 'with no register yet, Lots opens on Import & export');

  // ----- import (the owner): the register and the lot plan together -----
  const r1 = await files(1);
  await A.click('#modal [data-a=imp]'); await A.waitForSelector('#modal [data-f=lt-reg]');
  await A.setInputFiles('#modal #lt-reg', r1[0]); await A.waitForSelector('#modal .lt-sum');
  ok(/Choose the lot plan \(\.kmz\) too/.test(await A.textContent('#modal .lt-sum')) && await A.isDisabled('#modal [data-a=go]'), 'the register alone: asks for the lot plan that goes with it before importing');
  await A.setInputFiles('#modal #lt-plan', r1[1]); await A.waitForFunction(() => /lot shapes/.test(document.querySelector('#modal .lt-sum') ? document.querySelector('#modal .lt-sum').textContent : ''));
  ok(/Test_Lot_Register_r1\.xlsx/.test(await A.textContent('#modal [data-f=lt-reg]')) && /Test_Lot_Plan_r1\.kmz/.test(await A.textContent('#modal [data-f=lt-plan]')) && /Import the register and plan/.test(await A.textContent('#modal [data-a=go]')) && !(await A.isDisabled('#modal [data-a=go]')), 'then the plan: both chosen, Import the register and plan');
  const pv = (await A.textContent('#modal .lt-sum')).replace(/\s+/g, ' ');
  ok(/5 lots in Test_Lot_Register_r1\.xlsx \(Lot Register\): 1 Facilities, 2 Open Cut, 1 Trenchless, 1 Hydrotest/.test(pv) && /5 lot shapes in Test_Lot_Plan_r1\.kmz, 1 facility site, the alignment, 1 KP markers/.test(pv) && /5 new lots/.test(pv),
    'the preview: the register’s lots by crew, and the lot plan’s shapes (' + pv + ')');
  await A.click('#modal [data-a=go]'); await A.waitForSelector('#modal .lt-table tbody tr[data-i]');
  const L1 = await A.evaluate(() => { const l = GC.lots.layer(false); return { n: GC.lots.lots().length, quals: l.quals, file: l.regFile.name, sites: (l.sites || []).length, align: Object.keys(l.align || {}), kps: (l.kps || []).length, lid: l.id, kind: l.kind }; });
  ok(L1.n === 5 && L1.quals.join() === 'Road Crossings,Air Valves' && L1.sites === 1 && L1.align.join() === 'TST' && L1.kps === 1 && L1.lid === 'lots', 'imported: 5 lots, their quantities, the facility site, the alignment and the KP marker; the landholders are left out');
  const oc1 = await lot(A, 'TST-OC01');
  ok(oc1.desc === 'East end to the creek bore' && oc1.crew === 'Open Cut' && oc1.kp0 === 0 && oc1.kp1 === 0.4 && oc1.len === 400 && oc1.start === '2027-02-22' && oc1.finish === '2027-03-11' && oc1.days === 12 && oc1.seq === 2 && oc1.q['Road Crossings'] === 1 && oc1.q['Air Valves'] === 2 && oc1.status === 'Not yet assessed',
    'a lot has the register’s values: dates from Excel serials, the pipe length from its formula’s saved result, the quantities');
  ok(oc1.geom && oc1.geom.type === 'Polygon' && /Location reference: Start: E 400000/.test(oc1.info) && Math.abs(oc1.lon - lonAt(200)) < 1e-6, 'its corridor, label point and the lot plan’s notes come from the KMZ');
  const fl = await lot(A, 'FAC-FL01'), ht = await lot(A, 'TST-HT01');
  ok(fl.lat > LAT + 0.004 && !fl.geom && ht.geom.type === 'LineString' && fl.kp0 == null, 'a facility lot is at its point (KP N/A), the hydrotest is a line');
  const order = await A.$$eval('#modal .lt-table tbody tr td:first-child b', t => t.map(x => x.textContent));
  ok(order.join() === 'FAC-FL01,TST-OC01,TST-TL01,TST-OC02,TST-HT01', 'Register: every lot, in overall construct order (' + order + ')');
  await A.selectOption('#modal [data-f=crew]', 'Trenchless');
  ok((await A.$$eval('#modal .lt-table tbody tr[data-i]', t => t.length)) === 1 && /1 of 5 lots/.test(await A.textContent('#modal .dl-count')), 'the crew filter');
  await A.selectOption('#modal [data-f=crew]', ''); await A.fill('#modal .dl-q', 'creek');
  ok((await A.$$eval('#modal .lt-table tbody tr[data-i]', t => t.length)) === 3, 'search: description');
  await A.fill('#modal .dl-q', ''); await A.dispatchEvent('#modal .dl-q', 'input');

  // ----- the lot at a place -----
  const at = await A.evaluate(([LAT, a, b2, c, d]) => [GC.lots.at(LAT, a), GC.lots.at(LAT, b2), GC.lots.at(LAT + 0.0005, c), GC.lots.at(LAT + 0.003, d), GC.lots.at(LAT + 0.0045, d)].map(r => r ? r.lot.lot + '@' + r.d : null), [LAT, lonAt(100), lonAt(430), lonAt(600), lonAt(600)]);
  ok(at[0] === 'TST-OC01@0' && at[1] === 'TST-TL01@0' && /^TST-OC02@(3\d)$/.test(at[2]) && at[3] === null && at[4] === null, 'GC.lots.at: the corridor a place is in (the bore, not the hydrotest), the nearest within 60 m, else none (' + at + ')');

  // ----- on the map -----
  await A.evaluate(() => GC.closeModal());
  await A.evaluate(([la, lo]) => GC.map.setView([la, lo], 16), [LAT, lonAt(450)]); await A.waitForTimeout(600);
  const pins = await A.evaluate(() => GC.views.lots.labels.map(x => x.text).sort().concat([...document.querySelectorAll('.lt-pin span')].map(x => x.textContent)));
  ok(pins.join() === 'TST-OC01,TST-OC02,TST-TL01,FAC-FL01', 'on the map: each lot’s corridor labelled with its Lot ID, the facility lot a badge at its site; the hydrotest is not drawn over them (' + pins + ')');
  ok(await A.evaluate(() => GC.project.layers.indexOf(GC.lots.layer(false)) < GC.project.layers.findIndex(x => x.kind === 'drawing')), 'the Lots layer sits under the drawn layers');
  // a tap inside a corridor opens its lot
  const tp = await A.evaluate(([la, lo]) => { const p = GC.map.latLngToContainerPoint([la, lo]), r = GC.map.getContainer().getBoundingClientRect(); return [r.left + p.x, r.top + p.y]; }, [LAT, lonAt(250)]);
  await A.mouse.click(tp[0], tp[1]); await A.waitForTimeout(400);
  ok(/TST-OC01/.test(await A.evaluate(() => (document.querySelector('#card') || document.body).textContent)), 'a tap inside a corridor opens its lot’s card');
  await A.evaluate(() => GC.closeInspector && GC.closeInspector());
  await A.evaluate(() => { const l = GC.lots.layer(false); GC.lots.inspect(l, GC.lots.get('TST-TL01')); });
  await A.waitForSelector('#card, .card', { state: 'visible' }).catch(() => {});
  const card = await A.evaluate(() => (document.querySelector('#card') || document.body).textContent);
  ok(/TST-TL01/.test(card) && /Creek bore/.test(card) && /KP0\.400 – 0\.470/.test(card) && /12 Mar 27 to 20 Mar 27/.test(card), 'a tap on a lot: its card (crew, status, KP, baseline)');
  await A.evaluate(() => GC.closeInspector && GC.closeInspector());

  const sr = await A.evaluate(() => GC.findInProject('TST-TL01').map(r => r.name + ' | ' + r.sub));
  ok(sr[0] === 'TST-TL01 | Lot · Creek bore', 'search finds a lot by its ID (' + sr[0] + ')');

  // ----- the lot screen: status (owner), results and ITP ref -----
  await A.evaluate(() => GC.lots.lotScreen(GC.lots.get('TST-OC01')));
  await A.waitForSelector('#modal .lt-lot');
  const ls = (await A.innerText('#modal .lt-lot')).replace(/\s+/g, ' ');
  ok(/East end to the creek bore/.test(ls) && /TST · East to West/.test(ls) && /KP0\.000 – 0\.400/.test(ls) && /400 m/.test(ls) && /22 Feb 27 to 11 Mar 27 · 12 working days/.test(ls) && /1 Road Crossings/.test(ls) && /2 Air Valves/.test(ls) && /From the lot plan/.test(ls) && /TST-OC02 ›/.test(ls),
    'the lot screen: the register’s values, quantities, the lot plan’s notes, and the next lot of the crew' + (/TST-OC02 ›/.test(ls) ? '' : ' (' + ls + ')'));
  await A.selectOption('#modal #lt-st', 'Conforming'); await A.fill('#modal #lt-itp', 'ITP-PL-001 rev 2'); await A.fill('#modal #lt-tests', 'Hydrostatic section test passed 1.5 MPa');
  await A.click('#modal [data-a=save]'); await A.waitForSelector('#modal .lt-lot');
  const oc1b = await lot(A, 'TST-OC01');
  ok(oc1b.status === 'Conforming' && oc1b.itp === 'ITP-PL-001 rev 2' && /1\.5 MPa/.test(oc1b.tests) && oc1b.log.some(e => /^Lot status “Not yet assessed” → “Conforming”/.test(e.e)) && oc1b.log.some(e => /^Conformance report \/ ITP ref: “ITP-PL-001 rev 2”/.test(e.e)), 'Save: the status, ITP ref and test results, each in the history');
  await A.evaluate(() => GC.closeModal());

  // ----- the team: a member sees the lots; the status is the owners' and admins'; two edits of one lot both kept -----
  await both(A, B);
  ok((await B.evaluate(() => GC.lots.lots().length)) === 5 && (await lot(B, 'TST-OC01')).status === 'Conforming', 'the iPad (a member) has the lots and the status');
  await B.click('#btn-lots'); await B.waitForSelector('#modal .lt-table');
  await B.click('#modal [data-tab=files]');
  ok(await B.isDisabled('#modal [data-a=imp]'), 'a member cannot import the register');
  await B.evaluate(() => GC.lots.lotScreen(GC.lots.get('TST-OC02'))); await B.waitForSelector('#modal .lt-lot');
  ok(await B.isDisabled('#modal #lt-st') && /set by an owner or admin/.test(await B.textContent('#modal')), 'a member sees the status but cannot change it');
  await B.fill('#modal #lt-tests', 'CCTV passed'); await B.click('#modal [data-a=save]'); await B.waitForSelector('#modal .lt-lot');
  await A.evaluate(() => GC.lots.lotScreen(GC.lots.get('TST-OC02'))); await A.waitForSelector('#modal .lt-lot');
  await A.fill('#modal #lt-itp', 'ITP-PL-002'); await A.click('#modal [data-a=save]'); await A.waitForSelector('#modal .lt-lot');
  await both(A, B);
  const [oa, ob] = [await lot(A, 'TST-OC02'), await lot(B, 'TST-OC02')];
  ok(oa.tests === 'CCTV passed' && oa.itp === 'ITP-PL-002' && ob.tests === 'CCTV passed' && ob.itp === 'ITP-PL-002' && oa.log.length === ob.log.length && oa.log.length >= 3, 'the same lot edited on both: the iPad’s test results and the PC’s ITP ref both kept, on both');
  await A.evaluate(() => GC.closeModal()); await B.evaluate(() => GC.closeModal());

  // ----- a newer register: updates, a new lot, one no longer in it; the team's records kept -----
  const r2 = await files(2);
  await A.evaluate(() => GC.lots.importDialog()); await A.waitForSelector('#modal [data-f=lt-reg]');
  ok(/Now: Test_Lot_Register_r1\.xlsx/.test(await A.textContent('#modal [data-f=lt-reg]')) && /Now: Test_Lot_Plan_r1\.kmz/.test(await A.textContent('#modal [data-f=lt-plan]')), 'importing again: says which register and plan the project has');
  await A.setInputFiles('#modal #lt-reg', r2); await A.waitForSelector('#modal .lt-sum'); // both files in one picker: each goes to its slot
  const pv2 = (await A.textContent('#modal .lt-sum')).replace(/\s+/g, ' ');
  ok(/1 new lot/.test(pv2) && /lots? changed: .*TST-OC02/.test(pv2) && /1 lot is not in this register: FAC-FL01 \(kept, flagged\)/.test(pv2), 'a newer register: the preview says what changes (' + pv2 + ')');
  await A.click('#modal [data-a=go]'); await A.waitForSelector('#modal .lt-table');
  const [n1, n2, n3, n4] = [await lot(A, 'TST-OC01'), await lot(A, 'TST-OC02'), await lot(A, 'TST-OC03'), await lot(A, 'FAC-FL01')];
  ok(n1.status === 'Conforming' && n1.itp === 'ITP-PL-001 rev 2' && n2.tests === 'CCTV passed' && n2.finish === '2027-04-16' && n2.log.some(e => /Updated from Test_Lot_Register_r2\.xlsx: Baseline finish 9 Apr 27 → 16 Apr 27/.test(e.e)), 'the lots are updated (the change in the history); the status, results and ITP ref are kept');
  ok(n3 && n3.geom && n3.seq === 6 && n4.gone && n4.gone.file === 'Test_Lot_Register_r2.xlsx' && n4.log.some(e => /^Not in Test_Lot_Register_r2/.test(e.e)), 'a new lot is added with its corridor; a lot no longer in the register is flagged, not deleted');
  ok(/6 of 6 lots/.test(await A.textContent('#modal .dl-count')) && (await A.$$eval('#modal .lt-table tr.void', t => t.length)) === 1, 'the flagged lot shows greyed in the register');

  // ----- Summary and Excel -----
  await A.click('#modal [data-tab=summary]');
  const sm = await A.$$eval('#modal .lt-sumt tbody tr', t => t.map(r => [...r.children].map(c => c.textContent.trim()).join('|')));
  ok(sm[0] === 'Open Cut|TST|3|930 m|31|2||1||3|4' && sm[sm.length - 1] === 'Total||5|1,900 m|47|4||1||3|4', 'Summary: lots, pipe length, working days, statuses and quantities by crew; the flagged lot left out (' + sm.join(' / ') + ')');
  const xl = await A.evaluate(() => GC.lots.xlsx(null, true).then(async r => { const z = await JSZip.loadAsync(r.blob), wb = await z.file('xl/workbook.xml').async('string'), s1 = await z.file('xl/worksheets/sheet1.xml').async('string'), s2 = await z.file('xl/worksheets/sheet2.xml').async('string'), ss = z.file('xl/sharedStrings.xml') ? await z.file('xl/sharedStrings.xml').async('string') : ''; return { name: r.name, wb, s1: s1 + ss, s2: s2 + ss }; }));
  ok(/Lot register \d{4}-\d\d-\d\d\.xlsx$/.test(xl.name) && /name="Lot Register"/.test(xl.wb) && /name="Crew Summary"/.test(xl.wb), 'Excel: the Lot Register and the Crew Summary (' + xl.name + ')');
  ok(['Lot ID', 'Lot Description', 'Overall Construct order', 'Road Crossings', 'Air Valves', 'Lot status', 'Summary of acceptance test results', 'Conformance report / ITP ref', 'TST-OC01', 'Conforming', 'ITP-PL-001 rev 2', 'CCTV passed', 'Not in the latest register'].every(s => xl.s1.indexOf(s) >= 0), 'the Lot Register sheet has the register’s columns and the team’s status, results and ITP refs');
  ok(xl.s1.indexOf('<v>' + XS('2027-02-22') + '</v>') >= 0, 'baseline dates are real Excel dates');

  // ----- every record's lot: actions and inspections by where they are (or the lot chosen on their card), permits by their area -----
  await A.evaluate(() => GC.closeModal());
  await A.evaluate(([LAT, a, b2]) => {
    const l = GC.camera.layer(true), t = Date.now(), P = (o, k) => Object.assign({ time: t + k, taken: t + k, cat: 'gen', imp: 1, note: '' }, o);
    l.waypoints.push(P({ name: 'Fence damage', lat: LAT, lon: a }, 1), P({ name: 'Bore pit', lat: LAT, lon: b2 }, 2), P({ name: 'Stockpile', lat: LAT + 0.003, lon: a }, 3), P({ name: 'Moved spoil', lat: LAT, lon: a, lot: 'TST-OC02' }, 4),
      P({ name: 'Trench check', lat: LAT + 0.0001, lon: a, cat: 'insp', insp: { f: 'tf', fn: 'Trench check', v: 1, st: 'done', items: [], a: {}, c: {}, p: {}, by: 'PC', t0: t, t1: t } }, 5));
    GC.markDirty(l.id); GC.renderLayer(l);
  }, [LAT, lonAt(100), lonAt(430)]);
  const lotsOfActs = await A.evaluate(() => GC.camera.layer(false).waypoints.map(w => w.name + '=' + GC.lots.of(w)).join(' '));
  ok(lotsOfActs === 'Fence damage=TST-OC01 Bore pit=TST-TL01 Stockpile= Moved spoil=TST-OC02 Trench check=TST-OC01', 'each action’s lot: the corridor it is in, none 330 m away, or the lot chosen for it (' + lotsOfActs + ')');
  await A.evaluate(() => { GC.register.filter({ lot: 'TST-OC01', q: '', cat: '', min: 0, chk: 'all' }); GC.register.open(); });
  await A.waitForSelector('#modal #rg-lot');
  const rgRows = async () => A.$$eval('#modal #rg-body .rg-row', r => r.map(x => x.querySelector('.rg-name b').textContent));
  ok((await rgRows()).sort().join() === 'Fence damage,Trench check' && /TST-OC01/.test(await A.textContent('#modal #rg-body .rg-lot')), 'Actions register › lot TST-OC01: its two actions, each tagged with the lot (' + (await rgRows()) + ')');
  await A.selectOption('#modal #rg-lot', '-');
  ok((await rgRows()).join() === 'Stockpile', 'No lot: the stockpile 330 m off the corridor');
  const rcsv = await A.evaluate(() => { GC.register.filter({ lot: '' }); return GC.register.csv(); });
  ok(/,Lot,Lot description\r\n/.test(rcsv) && /Fence damage,.*,TST-OC01,East end to the creek bore\r\n/.test(rcsv) && /Stockpile,.*Photo points,,\r\n/.test(rcsv), 'the register CSV has the lot and its description');
  await A.evaluate(() => GC.closeModal());
  // the lot picker on an action's card; synced to the other device and set back to automatic there
  await A.evaluate(() => { const l = GC.camera.layer(false); GC.inspectWaypoint(l, l.waypoints.find(w => w.name === 'Stockpile')); });
  await A.waitForSelector('.cam-card select[data-k=lot]');
  ok(/Automatic: no lot here/.test(await A.textContent('.cam-card select[data-k=lot] option[value=""]')), 'the card’s Lot: Automatic, saying what is here');
  await A.selectOption('.cam-card select[data-k=lot]', 'TST-OC02');
  ok(await A.evaluate(() => { const w = GC.camera.layer(false).waypoints.find(w => w.name === 'Stockpile'); return w.lot === 'TST-OC02' && w.ft && w.ft.lot > 0 && GC.lots.of(w) === 'TST-OC02'; }), 'choosing a lot keeps it on the action, stamped for the merge');
  await both(A, B);
  ok(await B.evaluate(() => GC.lots.of(GC.camera.layer(false).waypoints.find(w => w.name === 'Stockpile'))) === 'TST-OC02', 'iPad: the stockpile is in TST-OC02');
  await B.evaluate(() => { const l = GC.camera.layer(false); GC.inspectWaypoint(l, l.waypoints.find(w => w.name === 'Stockpile')); });
  await B.waitForSelector('.cam-card select[data-k=lot]'); await B.selectOption('.cam-card select[data-k=lot]', '');
  await both(A, B);
  ok(await A.evaluate(() => { const w = GC.camera.layer(false).waypoints.find(w => w.name === 'Stockpile'); return !('lot' in w) && GC.lots.of(w) === ''; }), 'set back to Automatic on the iPad: the PC follows');
  // inspections
  await A.evaluate(() => { if (GC.closeInspector) GC.closeInspector(); GC.insp.filter({ lot: 'TST-OC01', q: '', f: '', s: '', p: '', d0: '', d1: '' }); GC.insp.open('insp'); });
  await A.waitForSelector('#modal #in-lot');
  ok((await A.$$('#modal .in-row')).length === 1 && /TST-OC01/.test(await A.textContent('#modal .in-row .rg-lot')), 'Inspections › lot TST-OC01: the trench check, tagged');
  await A.evaluate(() => GC.closeModal());
  // a permit across three lots
  await A.evaluate(([ring]) => {
    const t = Date.now(), p = { id: 'pm1', no: 'PTE-0001', type: 'dig', title: 'Tie-in trench', area: { type: 'Polygon', coordinates: [ring] }, from: t, to: t + 7 * 864e5, edited: t, f: {}, log: [{ id: 'e1', t: t, act: 'raise', by: 'PC', uid: 'pc' }] };
    GC.insertLayer({ id: 'pms', name: 'Permits', kind: 'permits', visible: true, opacity: 1, locked: false, created: t, permits: [p] }, true); GC.markDirty('pms');
  }, [corridor(380, 500, 10)]);
  ok(await A.evaluate(() => GC.permits.lotsOf(GC.permits.list()[0].p).join()) === 'TST-OC01,TST-OC02,TST-TL01', 'a permit’s lots: those its area touches, most of it first');
  await A.evaluate(() => { GC.permits.filter({ lot: 'TST-TL01', f: 'all', type: '', q: '' }); GC.permits.open(); });
  await A.waitForSelector('#modal #pr-lot');
  ok((await A.$$('#modal .pm-row')).length === 1 && /TST-OC01, TST-OC02, TST-TL01/.test(await A.textContent('#modal .pm-row')), 'Permits › lot TST-TL01: the permit, with its lots');
  await A.click('#modal .pm-row'); await A.waitForSelector('#modal .pm-rows');
  ok(/Lots\s*TST-OC01, TST-OC02, TST-TL01/.test(await A.textContent('#modal .pm-rows')), 'the permit’s details list its lots');
  await A.evaluate(() => GC.closeModal());
  // the lot screen: what is in the lot, each opening its register filtered to it
  await A.evaluate(() => GC.lots.lotScreen(GC.lots.get('TST-OC01'))); await A.waitForSelector('#modal .lt-in');
  const inl = (await A.textContent('#modal .lt-in')).replace(/\s+/g, ' ');
  ok(/1 action/.test(inl) && /1 inspection/.test(inl) && /1 permit/.test(inl), 'the lot screen: In this lot, 1 action, 1 inspection and 1 permit (' + inl + ')');
  await A.click('#modal .lt-in [data-in=actions]'); await A.waitForSelector('#modal #rg-lot');
  ok(await A.$eval('#modal #rg-lot', s => s.value) === 'TST-OC01' && (await rgRows()).sort().join() === 'Fence damage,Trench check', 'tapping it opens the Actions register filtered to the lot');
  await A.evaluate(() => { GC.register.filter({ lot: '' }); GC.closeModal(); });

  // ----- the lot pack: everything recorded on a lot, as one zip -----
  await A.evaluate(() => {
    const c = document.createElement('canvas'); c.width = 320; c.height = 240; const x = c.getContext('2d'); x.fillStyle = '#7a5'; x.fillRect(0, 0, 320, 240);
    return new Promise(r => c.toBlob(r, 'image/jpeg', 0.9)).then(b => GC.photos.ingest([new File([b], 'fence.jpg', { type: 'image/jpeg' })])).then(refs => {
      const l = GC.camera.layer(false), w = l.waypoints.find(w => w.name === 'Fence damage'); w.photos = refs; GC.camera.touch(w, ['photos']); GC.markDirty(l.id); GC.renderLayer(l);
    });
  });
  await A.evaluate(() => GC.lots.lotScreen(GC.lots.get('TST-OC01'))); await A.waitForSelector('#modal [data-a=pack]');
  const pk = await A.evaluate(() => GC.lotPack.make('TST-OC01', true).then(async r => {
    const z = await JSZip.loadAsync(r.blob), files = Object.keys(z.files).filter(f => !z.files[f].dir), root = files[0].split('/')[0] + '/';
    const txt = f => z.file(root + f).async('string'), bin = f => z.file(root + f).async('uint8array').then(u => { let s = ''; for (let i = 0; i < u.length; i += 8192) s += String.fromCharCode.apply(null, u.subarray(i, i + 8192)); return s; });
    const photo = files.find(f => /\/Photos\/A1 Fence damage\/.*\.jpg$/.test(f)), sha = photo ? await crypto.subtle.digest('SHA-256', await z.file(photo).async('arraybuffer')).then(h => [...new Uint8Array(h)].map(b => b.toString(16).padStart(2, '0')).join('')) : '';
    return { name: r.name, missing: r.missing, problems: r.problems, files: files.map(f => f.slice(root.length)), readme: await txt('README.txt'), csv: await txt('Photos/Photos.csv'), pdf: await bin('TST-OC01 lot summary.pdf'), sha,
      ref: GC.camera.layer(false).waypoints.find(w => w.name === 'Fence damage').photos[0].sha };
  }));
  const has = f => pk.files.some(x => typeof f === 'string' ? x === f : f.test(x));
  if (process.env.SAVEPACK) fs.writeFileSync(process.env.SAVEPACK, Buffer.from(pk.pdf, 'latin1'));
  ok(/^TST-OC01 lot pack \d{4}-\d\d-\d\d\.zip$/.test(pk.name) && !pk.problems.length && !pk.missing, 'Lot pack (zip) for the lot, every part made (' + pk.name + (pk.problems.length ? ': ' + pk.problems.join(' / ') : '') + ')');
  ok(has('TST-OC01 lot summary.pdf') && has('TST-OC01 register.xlsx') && has(/^Inspections\/I1 Trench check .*\.pdf$/) && has('Inspections/Inspections.xlsx') && has('Actions photo report.pdf') && has(/^Permits\/PTE-0001 Tie-in trench\.pdf$/) && has('README.txt') && !has(/^Dilapidation\//),
    'it holds the summary, the register row, each inspection’s PDF and their Excel, the actions photo report, the permit and a README (' + pk.files.join(' | ') + ')');
  ok(has(/^Photos\/A1 Fence damage\/.*\.jpg$/) && pk.sha && pk.sha === pk.ref && pk.csv.indexOf(pk.sha) > 0 && /A1 Fence damage,Action,Photo/.test(pk.csv), 'the original photo, its SHA-256 the same as its fingerprint, listed in Photos.csv');
  const hp = t => pk.pdf.indexOf('(' + t) >= 0;
  const lack = ['Lot Pack', 'TST-OC01', 'Lot TST-OC01 \\226 East end to the creek bore', 'Conforming', 'ITP-PL-001 rev 2', 'Plan', 'I1', 'A1', 'Fence damage', 'PTE-0001', 'Tie-in trench'].filter(t => !hp(t));
  ok(!lack.length, 'the summary: the lot, its status and ITP ref, the plan, its inspections, actions and permits' + (lack.length ? ' (missing: ' + lack.join(', ') + ')' : ''));
  ok(/Lot pack for TST-OC01 \(East end to the creek bore\)/.test(pk.readme) && /certutil -hashfile/.test(pk.readme) && /Permits\//.test(pk.readme), 'the README says what is in the pack and how to check a photo');
  await A.evaluate(() => GC.closeModal());

  // ----- the layer is a register, not photo points -----
  ok(await A.evaluate(() => GC.kindLabel(GC.lots.layer(false)) === 'Lot register'), 'the layer reads as the Lot register in Layers');

  ok(!errs.length, 'no page errors' + (errs.length ? ': ' + errs.join(' | ') : ''));
  await b.close();
  console.log(fails ? fails + ' FAILED' : 'ALL PASS');
  process.exit(fails ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
