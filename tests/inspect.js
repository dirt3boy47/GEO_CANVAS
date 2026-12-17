// GeoCanvas Inspections, on an emulated iPad (landscape) and an iPhone.
// Off by default; Settings › Inspections switches it on. Example forms; a custom form built in the form builder
// (Pass/Fail, Yes/No, a number with an allowed range, a pick-one list with a failing option, a required signature);
// an inspection filled in through the UI: required questions stop Complete, failed answers flag it (red pin, "Failed items"),
// the register lists and exports it (CSV with a column per question), its card opens it, a PDF is made; a changed form
// is a new version and past inspections keep theirs; a draft; a form filled in on an existing action; forms exported and
// imported as .json; everything is still there after reopening the app; reference photos on questions, photos required
// when a check fails, a map sketch drawn on a map of the spot (in the form and the PDF); on an iPhone it is in More and fits the screen.
//   node tests/inspect.js [outDir]     (NODE_PATH=/opt/node-tools/node_modules; writes screenshots and the PDF to outDir)
const { chromium, devices } = require('playwright');
const fs = require('fs'), path = require('path');
const serve = require('./serve');
let fails = 0;
const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) fails++; };
const out = process.argv[2];
const shot = async (p, n) => { if (out) await p.screenshot({ path: path.join(out, n + '.png') }); };

(async () => {
  const srv = await serve(), URL = 'http://127.0.0.1:' + srv.address().port + '/';
  const b = await chromium.launch();
  const C = [-27.5598, 151.9507];
  const setup = async (dev, layout) => {
    const ctx = await b.newContext({ ...devices[dev] });
    await ctx.addInitScript(t => { localStorage.setItem('gc.welcomed', '1'); if (t) localStorage.setItem('gc.layout', t); }, layout || null);
    await ctx.route(/arcgisonline|openstreetmap|opentopomap|spatial-gis|spatial-img|nominatim|google/, r => r.abort());
    const p = await ctx.newPage(); const errs = []; p.on('pageerror', e => errs.push(e.message));
    await p.goto(URL); await p.waitForFunction(() => window.GC && GC.project && GC.insp && GC.camera, null, { timeout: 60000 });
    await p.evaluate(c => GC.map.setView(c, 18, { animate: false }), C);
    return { ctx, p, errs };
  };
  const vis = (p, sel) => p.evaluate(s => { const e = document.querySelector(s); return !!e && getComputedStyle(e).display !== 'none'; }, sel);
  const toasts = p => p.evaluate(() => [].map.call(document.querySelectorAll('.toast'), t => t.textContent).join(' | '));
  const grab = p => p.evaluate(() => { window.__saved = null; const o = GC.saveBlob; GC.saveBlob = (bl, name) => { window.__saved = { bl, name }; GC.saveBlob = o; }; });
  const saved = async p => { await p.waitForFunction(() => window.__saved, null, { timeout: 30000 }); return p.evaluate(async () => { const s = window.__saved, u = new Uint8Array(await s.bl.arrayBuffer()); let t = ''; for (let i = 0; i < u.length; i++) t += String.fromCharCode(u[i]); return { name: s.name, size: u.length, text: t, utf: await s.bl.text() }; }); };
  const sign = async (p, sel) => { const bb = await p.locator(sel + ' canvas').boundingBox(); await p.mouse.move(bb.x + 20, bb.y + bb.height / 2); await p.mouse.down(); for (let i = 1; i <= 8; i++) await p.mouse.move(bb.x + 20 + i * 25, bb.y + bb.height / 2 + (i % 2 ? -15 : 15)); await p.mouse.up(); };
  const insp = p => p.evaluate(() => GC.insp.all().map(x => ({ name: x.w.name, f: x.w.insp.fn, v: x.w.insp.v, st: x.w.insp.st, fails: x.w.insp.fails, a: x.w.insp.a, c: x.w.insp.c, n: x.w.insp.items.length, cat: x.w.cat, lat: x.w.lat })));

  // ================= iPad =================
  {
    const dev = 'iPad Pro 11 landscape';
    const { ctx, p, errs } = await setup(dev, 'tablet');
    ok(!(await p.evaluate(() => GC.insp.on())) && !(await vis(p, '#btn-insp')), dev + ': Inspections is off by default (no button)');
    // an action's card has no "Fill in a form…" while it is off
    await p.evaluate(() => { const l = GC.camera.layer(true); l.waypoints.push({ lat: -27.5597, lon: 151.9509, time: 1700000000000, taken: 1700000000000, name: 'Pit lid', note: '', cat: 'def', imp: 2 }); GC.renderLayer(l); GC.inspectWaypoint(l, l.waypoints[0]); });
    await p.click('.gc-card [data-a=more]');
    ok(!/Fill in a form/.test(await p.textContent('.gc-card .gc-more')), dev + ': no Fill in a form… on cards while off');
    await p.evaluate(() => GC.closeInspector());
    // Settings
    await p.click('#btn-settings'); await p.waitForSelector('#st-insp');
    await p.click('#st-insp');
    ok(await p.evaluate(() => GC.insp.on() && JSON.parse(localStorage.getItem('gc.settings')).insp === true) && await vis(p, '#btn-insp'), dev + ': Settings › Inspections switches it on, keeps it and shows the button');
    await p.evaluate(() => GC.closeModal());

    // --- forms: examples, then build one
    await p.click('#btn-insp'); await p.waitForSelector('.in-reg');
    ok(/No forms yet/.test(await p.textContent('.in-reg')), dev + ': with no forms the register says how to start');
    await p.click('.in-tabs [data-t=forms]'); await p.click('[data-a=ex]');
    ok((await p.evaluate(() => GC.insp.forms().map(f => f.name).join('|'))) === 'Daily site inspection|Excavation inspection|Environmental inspection', dev + ': three example forms added');
    await p.click('.in-bar [data-a=new]'); await p.waitForSelector('.in-edit');
    await p.fill('#fe-name', 'Pump station check'); await p.fill('#fe-desc', 'Monthly');
    const setOpts = async list => { const it = p.locator('.in-it').last(); for (let i = 0; i < list.length; i++) { if (await it.locator('.in-opt').count() <= i) await it.locator('[data-oadd]').click(); const r = it.locator('.in-opt').nth(i); await r.locator('[data-o]').fill(list[i][0]); if (list[i][1]) await r.locator('[data-ofail]').check(); } };
    const addQ = async (t, q) => { await p.selectOption('#fe-type', t); await p.click('.in-add [data-a=add]'); await p.fill('.in-it:last-child [data-f=q]', q); };
    await p.click('.in-add [data-a=sec]'); await p.fill('.in-it:last-child [data-f=q]', 'Pumps');
    await addQ('pf', 'Duty pump running'); await p.check('.in-it:last-child [data-f=req]');
    await addQ('yn', 'Free of leaks?');
    await addQ('num', 'Discharge pressure'); await p.fill('.in-it:last-child [data-f=unit]', 'kPa'); await p.fill('.in-it:last-child [data-f=min]', '200'); await p.fill('.in-it:last-child [data-f=max]', '600');
    await addQ('choice', 'Kiosk condition'); await setOpts([['Good'], ['Fair'], ['Damaged', true]]);
    await addQ('text', 'Hour meter');
    await addQ('sig', 'Operator'); await p.check('.in-it:last-child [data-f=req]');
    // move "Hour meter" above the signature and check the order sticks
    await p.click('.in-it:nth-last-child(2) [data-mv="1"]');
    const order = await p.evaluate(() => [].map.call(document.querySelectorAll('.in-it [data-f=q]'), i => i.value).join('|'));
    ok(order === 'Pumps|Duty pump running|Free of leaks?|Discharge pressure|Kiosk condition|Operator|Hour meter', dev + ': questions are added and reordered (' + order + ')');
    await p.click('.in-it:last-child [data-mv="-1"]');
    const rules = await p.$$eval('.in-it', ds => ds.map(d => { const r = d.querySelector('.in-rule'); return r ? r.textContent.replace(/\s+/g, ' ').trim() : '-'; }));
    ok(rules[0] === '-' && /^Fail criteria\s*Fails when the answer is\s*Fail/.test(rules[1]) && /Fails when the answer is\s*No/.test(rules[2]) && /Fails when below\s*or above\s*kPa/.test(rules[3]) && /tick Fails on the answers that fail/.test(rules[4]) && /Never fails/.test(rules[5]) && /Never fails/.test(rules[6]),
      dev + ': every question shows its fail criteria in the builder: ' + rules.join(' | '));
    ok(await p.$$eval('.in-it:nth-child(3) [data-f=fail] option', o => o.map(x => x.textContent).join('|')) === 'No|Yes|never (Yes and No are both fine)', dev + ': a Yes / No question chooses which answer fails');
    await shot(p, 'insp-builder');
    await p.click('.in-edit [data-a=ok]');
    const F = await p.evaluate(() => GC.insp.forms().find(f => f.name === 'Pump station check'));
    ok(F && F.v === 1 && F.items.length === 7 && F.items[3].unit === 'kPa' && F.items[3].min === 200 && F.items[3].max === 600 && F.items[4].opts[2] === '! Damaged' && F.items[6].t === 'sig' && F.items[6].req, dev + ': the form is saved with its question kinds, range, options and required flags');
    ok(await p.evaluate(() => GC.camera.layer(false).forms.length === 4), dev + ': forms are kept on the Photo points layer (they sync with the project)');

    // --- fill one in
    await p.waitForSelector('.in-reg'); await p.click('.in-tabs [data-t=insp]');
    await p.click('.in-bar [data-a=new]'); await p.waitForSelector('.in-pick');
    await p.click('.in-pick .item:has-text("Pump station check")'); await p.waitForSelector('.in-fill');
    await p.fill('#if-name', 'PS3 Wellcamp');
    await p.locator('.in-q', { hasText: 'Duty pump running' }).locator('.pass').click();
    await p.locator('.in-q', { hasText: 'Free of leaks?' }).locator('.no').click();
    ok(await p.locator('.in-q', { hasText: 'Free of leaks?' }).evaluate(d => d.classList.contains('fail') && !d.querySelector('.in-cmt').hidden), dev + ': “No” is a failed item and opens the comment box');
    await p.locator('.in-q', { hasText: 'Free of leaks?' }).locator('.in-cmt').fill('Weeping gland on pump 2');
    await p.locator('.in-q', { hasText: 'Discharge pressure' }).locator('input').fill('650');
    await p.locator('.in-q', { hasText: 'Kiosk condition' }).locator('button:has-text("Fair")').click();
    await p.locator('.in-q', { hasText: 'Hour meter' }).locator('input').fill('12034');
    ok(/5 of 6 answered · 2 failed/.test(await p.textContent('.in-prog')), dev + ': progress counts answers and failed items: ' + await p.textContent('.in-prog'));
    ok(/Fails if below 200 or above 600 kPa/.test(await p.locator('.in-q', { hasText: 'Discharge pressure' }).textContent()) && /Fails if the answer is Damaged/.test(await p.locator('.in-q', { hasText: 'Kiosk condition' }).textContent()), dev + ': the inspector sees what fails each question');
    await p.click('.in-fill [data-a=done]');
    ok(/Answer the required questions first: Operator/.test(await p.textContent('#if-err')) && (await insp(p)).length === 0, dev + ': Complete is stopped by an unsigned required signature');
    await sign(p, '.in-sig');
    await shot(p, 'insp-fill');
    await p.click('.in-fill [data-a=done]');
    let I = await insp(p);
    ok(I.length === 1 && I[0].st === 'done' && I[0].fails === 2 && I[0].name === 'PS3 Wellcamp' && I[0].cat === 'insp' && /^data:image\/png/.test(I[0].a[F.items[6].id]) && I[0].c[F.items[2].id] === 'Weeping gland on pump 2', dev + ': completed with 2 failed items, its comment and signature, as an Inspection action');
    ok(/“PS3 Wellcamp” complete: 2 failed items flagged/.test(await toasts(p)), dev + ': the message says what failed');
    ok(await p.evaluate(() => { const x = GC.insp.all()[0]; return /#d62f2f/.test(GC.camera.icon(x.l, x.w).options.html); }), dev + ': its pin is flagged red');
    ok(await p.evaluate(() => GC.camera.layer(false).cats.some(c => c.id === 'insp' && c.name === 'Inspection')), dev + ': the Inspection category is added to the actions');

    // --- the register and its CSV (Complete went back to the register it was started from)
    await p.waitForSelector('.in-row');
    ok(/PS3 Wellcamp/.test(await p.textContent('.in-list')) && /Failed items: 2/.test(await p.textContent('.in-list')), dev + ': the register lists it with Failed items: 2');
    await p.selectOption('#in-s', 'pass'); ok(/No inspections match/.test(await p.textContent('.in-list')), dev + ': the status filter works');
    await p.selectOption('#in-s', ''); await p.selectOption('#in-f', F.id);
    await shot(p, 'insp-register');
    await grab(p); await p.click('.in-bar [data-a=csv]');
    const csv = await saved(p);
    ok(/Pump station check \d{4}-\d\d-\d\d\.csv/.test(csv.name) && /Inspection,Form,Attached to,Along it \(m\),Form version,Status,Failed items,Inspector,Started,Completed,Latitude,Longitude,Duty pump running,Free of leaks\?,Discharge pressure,Kiosk condition,Hour meter,Operator/.test(csv.utf) && /PS3 Wellcamp,Pump station check,,,1,Complete,2,.*,Pass,No — Weeping gland on pump 2,650 kPa,Fair,12034,Signed/.test(csv.utf), dev + ': CSV has a column per question');

    // --- its card, opening it, the PDF
    await p.evaluate(() => { GC.closeModal(); const x = GC.insp.all()[0]; GC.inspectWaypoint(x.l, x.w); });
    const card = await p.textContent('.gc-card .in-card');
    ok(/Pump station check/.test(card) && /Failed items: 2/.test(card) && /Free of leaks\? — Weeping gland/.test(card), dev + ': the card shows the form, the result and the failed items');
    await shot(p, 'insp-card');
    await grab(p); await p.click('.gc-card .in-card [data-a=pdf]');
    const pdf = await saved(p);
    ok(/^%PDF/.test(pdf.text) && pdf.size > 3000 && /\(Pump station check\)/.test(pdf.text) && /\(Inspection Report\)/.test(pdf.text) && /\(FAIL\)/.test(pdf.text) && /\(2 failed items\)/.test(pdf.text) && /\(Failed items \(2\)\)|Failed items \\\(2\\\)/.test(pdf.text) &&
      /Comment: Weeping gland on pump 2/.test(pdf.text) && /\(650 kPa\)/.test(pdf.text) && /Fails if below 200 or above 600 kPa/.test(pdf.text) && /\/Subtype \/Image/.test(pdf.text) && /Page 1 of \d/.test(pdf.text), dev + ': the PDF has the result, failed items first, answers, fail criteria, comment, signature and page numbers (' + pdf.size + ' bytes)');
    if (out) fs.writeFileSync(path.join(out, 'inspection.pdf'), Buffer.from(pdf.text, 'latin1'));
    await p.click('.gc-card .in-card [data-a=open]'); await p.waitForSelector('.in-fill');
    ok(await p.locator('.in-q', { hasText: 'Discharge pressure' }).locator('input').inputValue() === '650' && /Completed by/.test(await p.textContent('.in-fill')), dev + ': Open inspection shows the answers and who completed it');
    await p.click('.in-fill [data-a=no]');

    // --- a changed form is a new version; the inspection keeps its own
    await p.click('#btn-insp'); await p.click('.in-tabs [data-t=forms]');
    await p.locator('.in-row', { hasText: 'Pump station check' }).locator('[data-e]').click(); await p.waitForSelector('.in-edit');
    await p.selectOption('#fe-type', 'pf'); await p.click('.in-add [data-a=add]'); await p.fill('.in-it:last-child [data-f=q]', 'Alarm test done');
    await p.click('.in-edit [data-a=ok]');
    const v2 = await p.evaluate(() => GC.insp.forms().find(f => f.name === 'Pump station check'));
    I = await insp(p);
    ok(v2.v === 2 && v2.items.length === 8 && I[0].v === 1 && I[0].n === 7, dev + ': editing makes version 2; the done inspection keeps version 1 with 7 questions');

    // --- a draft
    await p.click('.in-tabs [data-t=insp]'); await p.click('.in-bar [data-a=new]'); await p.click('.in-pick .item:has-text("Pump station check")'); await p.waitForSelector('.in-fill');
    await p.locator('.in-q', { hasText: 'Duty pump running' }).locator('.pass').click();
    await p.click('.in-fill [data-a=draft]');
    I = await insp(p);
    const d = I.find(x => x.st === 'draft');
    ok(d && d.v === 2 && d.n === 8 && d.name === 'Pump station check 02', dev + ': Save draft keeps a draft on the new version, named automatically');
    ok(/Draft · 1 of 7 answered/.test(await p.textContent('.in-list')), dev + ': the register shows the draft and its progress');

    // --- a form on an existing action
    await p.evaluate(() => { GC.closeModal(); const l = GC.camera.layer(false); GC.inspectWaypoint(l, l.waypoints.find(w => w.name === 'Pit lid')); });
    await p.click('.gc-card [data-a=more]'); await p.click('.gc-more button:has-text("Fill in a form")');
    await p.click('.in-pick .item:has-text("Excavation inspection")'); await p.waitForSelector('.in-fill');
    ok(/On “Pit lid”/.test(await p.textContent('#if-loc')), dev + ': filling in a form on an action says so');
    await p.locator('.in-q', { hasText: 'Ground support installed' }).locator('.pass').click();
    await p.click('.in-fill [data-a=draft]');
    ok(await p.evaluate(() => { const w = GC.camera.layer(false).waypoints.find(w => w.name === 'Pit lid'); return w.insp && w.insp.fn === 'Excavation inspection' && w.cat === 'def' && GC.camera.layer(false).waypoints.length === 3; }), dev + ': the form is attached to that action (no new pin; its category kept)');

    // --- fail rules on other kinds of question
    ok(await p.evaluate(() => { const f = GC.insp._test.failed, x = { t0: new Date('2026-12-13T09:00').getTime() };
      return f({ t: 'date', fail: 'past' }, '2026-12-01', x) && !f({ t: 'date', fail: 'past' }, '2027-01-01', x) && !f({ t: 'date' }, '2020-01-01', x) &&
        f({ t: 'yn', fail: 'yes' }, 'yes') && !f({ t: 'yn', fail: 'yes' }, 'no') && !f({ t: 'yn', noOk: true }, 'no') && f({ t: 'pf', fail: 'fail-na' }, 'na') && !f({ t: 'pf' }, 'na') &&
        f({ t: 'multi', opts: ['A', '! B'] }, ['A', 'B']) && !f({ t: 'multi', opts: ['A', '! B'] }, ['A']); }), dev + ': fail rules: expired dates, Yes failing, N/A failing, ticked failing options');
    // --- reports: one combined PDF and an Excel workbook of what the register shows
    await p.click('#btn-insp'); await p.waitForSelector('.in-reg');
    ok(/2 of 3 inspections · reports and exports use these/.test(await p.textContent('.in-count')), dev + ': the register says what the reports cover: ' + await p.textContent('.in-count'));
    await p.click('.in-out [data-a=rep]'); await p.waitForSelector('#rp-full');
    await grab(p); await p.click('.in [data-a=ok]');
    const comb = await saved(p);
    const pages = (comb.text.match(/\/Type \/Page\b/g) || []).length;
    ok(/^%PDF/.test(comb.text) && /\(Inspections Report\)/.test(comb.text) && /Failed items across the inspections/.test(comb.text) && /\(Inspection 1 of 2\)/.test(comb.text) && /\(Inspection 2 of 2\)/.test(comb.text) && /Page 1 of /.test(comb.text) && pages >= 3 && /Pump station check report \d{4}-\d\d-\d\d\.pdf/.test(comb.name),
      dev + ': Report (PDF) makes one combined PDF: a cover with totals and failed items, then each inspection (' + pages + ' pages, ' + comb.size + ' bytes)');
    if (out) fs.writeFileSync(path.join(out, 'inspections-combined.pdf'), Buffer.from(comb.text, 'latin1'));
    await p.waitForSelector('.in-reg');
    await p.selectOption('#in-f', '');
    await grab(p); await p.click('.in-out [data-a=xlsx]');
    const xb = await p.evaluate(async () => { await new Promise(r => { const t = setInterval(() => { if (window.__saved) { clearInterval(t); r(); } }, 50); }); const u = new Uint8Array(await window.__saved.bl.arrayBuffer()); let s = ''; for (let i = 0; i < u.length; i++) s += String.fromCharCode(u[i]); return { name: window.__saved.name, b64: btoa(s) }; });
    const xf = path.join(require('os').tmpdir(), 'gc-insp-' + Date.now() + '.xlsx'); fs.writeFileSync(xf, Buffer.from(xb.b64, 'base64'));
    if (out) fs.copyFileSync(xf, path.join(out, 'inspections.xlsx'));
    const py = `
import json, sys, openpyxl
wb = openpyxl.load_workbook(sys.argv[1])
o = {'sheets': wb.sheetnames}
ws = wb['Pump station check']
hdr = [c.value for c in ws[7]]
o['hdr'] = hdr
o['rows'] = [[c.value for c in r] for r in ws.iter_rows(min_row=8, max_row=ws.max_row)]
o['cf'] = sorted([(str(r.sqref), [ (x.dxfId, x.formula[0]) for x in r.rules]) for r in ws.conditional_formatting], key=lambda z: z[0])
o['freeze'] = ws.freeze_panes
o['filter'] = ws.auto_filter.ref
s = wb['Summary']; o['sum'] = [[c.value for c in r] for r in s.iter_rows(min_row=10, max_row=13)]
f = wb['Failed items']; o['fail'] = [[c.value for c in r] for r in f.iter_rows(min_row=6, max_row=f.max_row)]
print(json.dumps(o, default=str))`;
    const X = JSON.parse(require('child_process').execFileSync('python3', ['-c', py, xf]).toString());
    fs.unlinkSync(xf);
    const col = h => X.hdr.findIndex(v => v && v.startsWith(h));
    ok(/Inspections \d{4}-\d\d-\d\d\.xlsx/.test(xb.name) && X.sheets[0] === 'Summary' && X.sheets[3] === 'Failed items' && X.sheets.slice(1, 3).sort().join('|') === 'Excavation inspection|Pump station check', dev + ': Excel has a Summary, a sheet per form and Failed items: ' + X.sheets.join(', '));
    ok(X.hdr.slice(0, 8).join('|') === '#|Inspection|Attached to|Status|Result|Failed items|Date|Inspector' && X.hdr[col('Discharge pressure')] === 'Discharge pressure (kPa)\nFails if below 200 or above 600 kPa' && X.hdr[col('Free of leaks')] === 'Free of leaks?\nFails if = No' && X.hdr[col('Alarm test')],
      dev + ': each question is a column and its header says what fails it');
    const ps3 = X.rows.find(r => r[1] === 'PS3 Wellcamp') || X.rows[0];
    ok(ps3[1] === 'PS3 Wellcamp' && ps3[4] === 'Failed items' && ps3[5] === 2 && ps3[col('Discharge pressure')] === 650 && ps3[col('Duty pump')] === 'Pass' && ps3[col('Free of leaks')] === 'No' && /Weeping gland/.test(ps3[col('Comments')]), dev + ': each inspection is a row with its answers (numbers as numbers): ' + JSON.stringify(ps3.slice(0, 14)));
    const cfOf = h => { const L = String.fromCharCode(65 + col(h)); return (X.cf.find(c => c[0].startsWith(L + '8:')) || [0, []])[1]; };
    const dp = cfOf('Discharge pressure'), lk = cfOf('Free of leaks'), kc = cfOf('Kiosk condition'), L0 = String.fromCharCode(65 + col('Discharge pressure'));
    ok(dp.length === 2 && dp[0][0] === 0 && dp[0][1] === 'AND(ISNUMBER(' + L0 + '8),OR(' + L0 + '8<200,' + L0 + '8>600))' && dp[1][0] === 1 && lk.some(r => r[0] === 0 && /="No"$/.test(r[1])) && lk.some(r => r[0] === 1 && /="Yes"$/.test(r[1])) && kc.some(r => r[0] === 0 && /="Damaged"/.test(r[1])),
      dev + ': conditional formatting follows each question’s fail criteria (range, failing answer, failing option): ' + JSON.stringify([dp, lk, kc]));
    ok(X.freeze === 'C8' && /^A7:/.test(X.filter) && X.sum.length >= 4 && X.sum[0][1] === 'Inspection' && X.fail.some(r => r[0] === 'PS3 Wellcamp' && r[5] === 'Free of leaks?' && r[6] === 'No' && r[8] === 'Weeping gland on pump 2'),
      dev + ': headers frozen with filters; the Summary and Failed items sheets list them');
    await p.evaluate(() => GC.closeModal());

    // --- forms out and in as .json
    await p.click('#btn-insp'); await p.click('.in-tabs [data-t=forms]');
    await grab(p); await p.locator('.in-row', { hasText: 'Pump station check' }).locator('[data-x]').click();
    const fj = await saved(p);
    ok(fj.name === 'Pump station check.form.json' && JSON.parse(fj.text).form.items.length === 8, dev + ': a form exports as .json');
    const tmp = path.join(require('os').tmpdir(), 'gc-form-' + Date.now() + '.json'); fs.writeFileSync(tmp, JSON.stringify({ geocanvasForm: 1, form: Object.assign(JSON.parse(fj.text).form, { name: 'Imported check' }) }));
    const [chooser] = await Promise.all([p.waitForEvent('filechooser'), p.click('.in-bar [data-a=imp]')]);
    await chooser.setFiles(tmp);
    await p.waitForFunction(() => GC.insp.forms().some(f => f.name === 'Imported check'), null, { timeout: 10000 });
    ok(await p.evaluate(() => { const f = GC.insp.forms().find(f => f.name === 'Imported check'), o = GC.insp.forms().find(f => f.name === 'Pump station check'); return f.id !== o.id && f.v === 1 && f.items.length === 8; }), dev + ': and imports as a new form');
    fs.unlinkSync(tmp);
    await p.evaluate(() => GC.closeModal());

    // --- photos on answers travel with the project (sync and backups)
    ok(await p.evaluate(() => { const x = GC.insp.all()[0]; x.w.insp.p = { [x.w.insp.items[1].id]: [{ id: 'ph-test-1', t: 1 }] }; return !!GC.photos.refsIn(GC.project.layers)['ph-test-1']; }), dev + ': photos on answers are counted for sync and backups');

    // --- after reopening the app
    await p.evaluate(() => GC.saveNow()); await p.waitForTimeout(1500);
    await p.reload(); await p.waitForFunction(() => window.GC && GC.project && GC.insp && GC.insp.all().length === 3, null, { timeout: 60000 });
    ok(await p.evaluate(() => GC.insp.forms().length === 5 && GC.insp.on() && document.body.classList.contains('insp')), dev + ': inspections, forms and the setting are all there after reopening');

    // --- reference photos on questions, photos required when a check fails, and a map sketch to draw on
    const jpg = path.join(require('os').tmpdir(), 'gc-ref-' + Date.now() + '.jpg');
    fs.writeFileSync(jpg, Buffer.from(await p.evaluate(() => { const c = document.createElement('canvas'); c.width = 320; c.height = 240; const x = c.getContext('2d'); x.fillStyle = '#3a7'; x.fillRect(0, 0, 320, 240); x.fillStyle = '#fff'; x.fillRect(60, 60, 200, 120); return c.toDataURL('image/jpeg', 0.9).split(',')[1]; }), 'base64'));
    const pickFile = async sel => { const [ch] = await Promise.all([p.waitForEvent('filechooser'), p.click(sel)]); await ch.setFiles(jpg); };
    await p.click('#btn-insp'); await p.click('.in-tabs [data-t=forms]'); await p.click('.in-bar [data-a=new]'); await p.waitForSelector('.in-edit');
    await p.fill('#fe-name', 'Pit sketch');
    await addQ('pf', 'Lid secure'); await p.selectOption('.in-it:last-child [data-f=phq]', 'fail');
    await pickFile('.in-it:last-child [data-rp]');
    await p.waitForSelector('.in-it:last-child .in-refs img[src]', { timeout: 10000 });
    ok(await p.$$eval('.in-it:last-child [data-f=phq] option', o => o.map(x => x.textContent).join('|')) === 'Optional|Required|Required when failed', dev + ': a question can ask for photos: optional, required, or required when it fails');
    await addQ('map', 'Mark the damage'); await p.check('.in-it:last-child [data-f=req]');
    ok(await p.locator('.in-it:last-child').evaluate(d => !d.querySelector('[data-f=phq]') && /draws on a map/.test(d.textContent)), dev + ': a Map sketch question is explained in the builder');
    await shot(p, 'insp-builder-ref');
    await p.click('.in-edit [data-a=ok]');
    const PF = await p.evaluate(() => GC.insp.forms().find(f => f.name === 'Pit sketch'));
    ok(PF && PF.items[0].phq === 'fail' && PF.items[0].ref.length === 1 && PF.items[0].ref[0].w === 320 && PF.items[1].t === 'map' && PF.items[1].req, dev + ': the form keeps the reference photo, the photo rule and the map question');
    ok(await p.evaluate(id => !!GC.photos.refsIn(GC.project.layers)[id], PF.items[0].ref[0].id), dev + ': reference photos are counted for sync and backups');
    // fill it in
    await p.click('.in-tabs [data-t=insp]'); await p.click('.in-bar [data-a=new]'); await p.click('.in-pick .item:has-text("Pit sketch")'); await p.waitForSelector('.in-fill');
    const lid = p.locator('.in-q', { hasText: 'Lid secure' });
    await lid.locator('.in-refs img[src]').waitFor({ timeout: 10000 });
    ok(/Photo required if it fails/.test(await lid.textContent()), dev + ': the inspector sees the reference photo and the photo rule');
    await lid.locator('.fail').click();
    await p.click('.in-fill [data-a=done]');
    const err = await p.textContent('#if-err');
    ok(/Answer the required questions first: Mark the damage\./.test(err) && /Add photos to: Lid secure\./.test(err) && await p.locator('.in-q.miss').count() === 2, dev + ': Complete asks for the map sketch and for a photo of the failed check: ' + err);
    // the sketch: open, Escape leaves it, then draw
    const mq = p.locator('.in-q', { hasText: 'Mark the damage' });
    await mq.locator('[data-map]').click(); await p.waitForSelector('.in-sk .leaflet-container');
    await p.keyboard.press('Escape');
    ok(!(await p.$('.in-sk')) && await vis(p, '.in-fill'), dev + ': Escape closes the map, not the form');
    await mq.locator('.in-mapv').click(); await p.waitForSelector('.in-sk .leaflet-container');
    ok(await p.evaluate(() => { const r = document.querySelector('.in-sk').getBoundingClientRect(); return r.width === innerWidth && r.height === innerHeight; }), dev + ': the map sketch opens full screen');
    const mb = await p.locator('.in-sk-map').boundingBox();
    const stroke = async (dx, dy) => { await p.mouse.move(mb.x + mb.width / 2 + dx, mb.y + mb.height / 2 + dy); await p.mouse.down(); for (let i = 1; i <= 10; i++) await p.mouse.move(mb.x + mb.width / 2 + dx + i * 12, mb.y + mb.height / 2 + dy + (i % 2 ? 8 : -8)); await p.mouse.up(); };
    await stroke(-150, -60);
    await p.click('.in-sk [data-ink="#fdd835"]'); await stroke(-150, 40);
    ok(await p.locator('.in-sk path.leaflet-interactive, .in-sk svg path').count() >= 2, dev + ': strokes show on the map as they are drawn');
    await p.click('.in-sk [data-a=undo]'); await p.click('.in-sk [data-a=wid]'); await stroke(-150, 90);
    await shot(p, 'insp-sketch');
    await p.click('.in-sk [data-a=ok]');
    await mq.locator('.in-mapv img').waitFor({ timeout: 15000 });
    ok(/Change the sketch/.test(await mq.textContent()) && /^data:image\/jpeg/.test(await mq.locator('.in-mapv img').getAttribute('src')), dev + ': Done puts a picture of the sketch in the form');
    await pickFile('.in-q:has-text("Lid secure") [data-ph]');
    await lid.locator('.in-ans img').waitFor({ timeout: 10000 });
    await shot(p, 'insp-fill-sketch');
    await p.click('.in-fill [data-a=done]');
    await p.waitForSelector('.in-reg');
    const S = await p.evaluate(() => { const x = GC.insp.all().find(x => x.w.insp.fn === 'Pit sketch'); return { w: { lat: x.w.lat, lon: x.w.lon }, i: x.w.insp }; });
    const sk = S.i.a[PF.items[1].id];
    ok(S.i.st === 'done' && S.i.fails === 1 && (S.i.p[PF.items[0].id] || []).length === 1, dev + ': with the photo added, it completes (1 failed item)');
    ok(sk && sk.s.length === 2 && sk.s[0].k === '#e53935' && sk.s[0].w === 5 && sk.s[1].k === '#fdd835' && sk.s[1].w === 10 && sk.s[0].p.length >= 8 && sk.z === 19 && sk.vw > 500 &&
      sk.s.every(st => st.p.every(q => Math.abs(q[1] - S.w.lat) < 0.002 && Math.abs(q[0] - S.w.lon) < 0.003)), dev + ': the sketch keeps 2 marks (Undo took one back) with their colours and widths, as coordinates at the spot');
    ok(S.i.items[0].ref && S.i.items[0].ref[0].id === PF.items[0].ref[0].id, dev + ': the inspection keeps the question’s reference photo');
    // PDF and CSV show the sketch
    await p.evaluate(() => { GC.closeModal(); const x = GC.insp.all().find(x => x.w.insp.fn === 'Pit sketch'); GC.inspectWaypoint(x.l, x.w); });
    await grab(p); await p.click('.gc-card .in-card [data-a=pdf]');
    const pdf2 = await saved(p);
    ok(/Map sketch · 2 marks|Map sketch \\267 2 marks|Map sketch . 2 marks/.test(pdf2.text) && (pdf2.text.match(/\/Subtype \/Image/g) || []).length >= 2 && pdf2.size > 20000, dev + ': the PDF has the map sketch picture and the photo (' + pdf2.size + ' bytes)');
    if (out) fs.writeFileSync(path.join(out, 'inspection-sketch.pdf'), Buffer.from(pdf2.text, 'latin1'));
    // read-only on a locked layer: the sketch opens to look at, with no tools
    await p.evaluate(() => { const x = GC.insp.all().find(x => x.w.insp.fn === 'Pit sketch'); x.l.locked = true; GC.closeInspector(); GC.insp.fill({ l: x.l, w: x.w }); });
    await p.waitForSelector('.in-fill'); await p.locator('.in-q', { hasText: 'Mark the damage' }).locator('[data-map]').click(); await p.waitForSelector('.in-sk');
    ok(!(await p.$('.in-sk [data-mode]')) && /Close/.test(await p.textContent('.in-sk-bar')), dev + ': on a locked layer the sketch opens to look at only');
    await p.click('.in-sk [data-a=no]'); await p.click('.in-fill [data-a=no]');
    await p.evaluate(() => { GC.insp.all().find(x => x.w.insp.fn === 'Pit sketch').l.locked = false; });
    // the form's reference photo travels inside its .json
    await p.click('#btn-insp'); await p.click('.in-tabs [data-t=forms]');
    await grab(p); await p.locator('.in-row', { hasText: 'Pit sketch' }).locator('[data-x]').click();
    const fj2 = await saved(p), fo = JSON.parse(fj2.utf);
    ok(fo.img && /^data:image\/jpeg;base64,/.test(fo.img[PF.items[0].ref[0].id]), dev + ': exporting the form puts its reference photo inside the .json');
    const tmp2 = path.join(require('os').tmpdir(), 'gc-form2-' + Date.now() + '.json'); fo.form.name = 'Pit sketch (other project)'; fs.writeFileSync(tmp2, JSON.stringify(fo));
    const [ch2] = await Promise.all([p.waitForEvent('filechooser'), p.click('.in-bar [data-a=imp]')]); await ch2.setFiles(tmp2);
    await p.waitForFunction(() => GC.insp.forms().some(f => f.name === 'Pit sketch (other project)'), null, { timeout: 15000 });
    ok(await p.evaluate(async old => { const f = GC.insp.forms().find(f => f.name === 'Pit sketch (other project)'), r = f.items[0].ref; return r && r.length === 1 && r[0].id !== old && !!(await GC.photos.blob(r[0].id)); }, PF.items[0].ref[0].id), dev + ': importing it stores the reference photo again');
    fs.unlinkSync(tmp2); fs.unlinkSync(jpg);
    await p.evaluate(() => GC.closeModal());

    // --- inspections on imported KMZ features (a line and a pin) and on a drawn marker
    const kml = '<?xml version="1.0" encoding="UTF-8"?><kml xmlns="http://www.opengis.net/kml/2.2"><Document><name>Alignment</name>' +
      '<Placemark><name>Main line CH 0-600</name><LineString><coordinates>151.9500,-27.5600,0 151.9560,-27.5600,0</coordinates></LineString></Placemark>' +
      '<Placemark><name>Valve V12</name><Point><coordinates>151.9520,-27.5590,0</coordinates></Point></Placemark></Document></kml>';
    await p.evaluate(async k => { const z = new JSZip(); z.file('doc.kml', k); const bl = await z.generateAsync({ type: 'blob' }); GC.importFiles([new File([bl], 'Alignment.kmz')]); }, kml);
    await p.waitForFunction(() => GC.project.layers.some(l => l.kind === 'vector' && l.geojson && l.geojson.features.length === 2), null, { timeout: 20000 });
    const openFeat = (name, ll) => p.evaluate(a => { const l = GC.project.layers.find(l => l.kind === 'vector' && l.geojson && l.geojson.features.some(f => f.properties.name === a.name)), f = l.geojson.features.find(f => f.properties.name === a.name); GC.inspectFeature(l, f, a.ll ? L.latLng(a.ll[0], a.ll[1]) : null); }, { name, ll });
    await openFeat('Main line CH 0-600', [-27.55993, 151.9530]);
    await p.waitForSelector('.gc-card .in-feat');
    ok(/Inspections/.test(await p.textContent('.gc-card .in-feat')) && /None yet/.test(await p.textContent('.gc-card .in-feat')), dev + ': a KMZ line’s card has an Inspections block with Fill in a form…');
    await shot(p, 'insp-kmz-card');
    await p.click('.gc-card .in-feat [data-a=fill]'); await p.waitForSelector('.in-pick');
    const pickTxt = await p.textContent('.in');
    ok(/To fill in on “Main line CH 0-600” \(Alignment\), 29\d m along it/.test(pickTxt), dev + ': choosing a form says which line and how far along it: ' + pickTxt.slice(0, 120));
    await p.click('.in-pick .item:has-text("Excavation inspection")'); await p.waitForSelector('.in-fill');
    ok(/On “Main line CH 0-600” \(Alignment\) · 29\d m along it/.test(await p.textContent('#if-loc')), dev + ': the form says it is on the line');
    await p.locator('.in-q', { hasText: 'Safe access' }).locator('.fail').click();
    await p.click('.in-fill [data-a=draft]');
    let KW = await p.evaluate(() => GC.insp.all().filter(x => x.w.feat).map(x => ({ name: x.w.name, lat: x.w.lat, lon: x.w.lon, feat: x.w.feat, fails: x.w.insp.fails })));
    const kl = KW.find(x => x.feat.k === 'Line');
    ok(kl && kl.name === 'Main line CH 0-600 – Excavation inspection' && Math.abs(kl.lat + 27.56) < 1e-6 && Math.abs(kl.lon - 151.953) < 1e-5 && kl.feat.ln === 'Alignment' && typeof kl.feat.i === 'number' && kl.feat.ch > 290 && kl.feat.ch < 300 && kl.fails === 1,
      dev + ': the inspection is pinned on the line where it was tapped, linked to it with the distance along it: ' + JSON.stringify(kl));
    await openFeat('Main line CH 0-600', [-27.5601, 151.9540]);
    await p.waitForSelector('.gc-card .in-feat .in-frow');
    ok(/Main line CH 0-600 – Excavation inspection/.test(await p.textContent('.gc-card .in-feat')) && /Draft · 1 failed/.test(await p.textContent('.gc-card .in-feat')), dev + ': the line’s card lists its inspections with their result');
    await p.click('.gc-card .in-feat [data-o="0"]'); await p.waitForSelector('.in-fill');
    ok(/On “Main line CH 0-600”/.test(await p.textContent('#if-loc')), dev + ': Open from the line’s card opens the inspection');
    await p.click('.in-fill [data-a=no]');
    // the KMZ pin
    await openFeat('Valve V12', null);
    await p.click('.gc-card .in-feat [data-a=fill]'); await p.click('.in-pick .item:has-text("Excavation inspection")'); await p.waitForSelector('.in-fill');
    await p.click('.in-fill [data-a=draft]');
    KW = await p.evaluate(() => GC.insp.all().filter(x => x.w.feat).map(x => ({ name: x.w.name, lat: x.w.lat, lon: x.w.lon, feat: x.w.feat })));
    const kp = KW.find(x => x.feat.k === 'Point');
    ok(kp && kp.lat === -27.559 && kp.lon === 151.952 && kp.feat.ch == null && kp.name === 'Valve V12 – Excavation inspection', dev + ': an inspection on a KMZ pin goes on the pin: ' + JSON.stringify(kp));
    // the inspection's card links back to the line
    await p.evaluate(() => { const x = GC.insp.all().find(x => x.w.feat && x.w.feat.k === 'Line'); GC.inspectWaypoint(x.l, x.w); });
    await p.waitForSelector('.gc-card .in-card .in-on:has-text("Main line")');
    const onTxt = await p.locator('.gc-card .in-card:has(.in-on)').first().textContent();
    ok(/On Main line CH 0-600 · Alignment · 29\d m along it/.test(onTxt), dev + ': the inspection’s card says what it is on: ' + onTxt.slice(0, 160));
    await grab(p); await p.click('.gc-card .in-card [data-a=pdf]');
    const kpdf = await saved(p);
    ok(/\(ATTACHED TO\)/.test(kpdf.text) && /Main line CH 0-600 \\\(Alignment\\\)/.test(kpdf.text) && /29\d m along it/.test(kpdf.text), dev + ': the PDF says what it is attached to');
    await p.click('.gc-card .in-card [data-a=feat]');
    await p.waitForFunction(() => /Main line CH 0-600/.test((document.querySelector('.gc-card') || {}).textContent || '') && document.querySelector('.gc-card .in-feat'));
    ok(true, dev + ': and its link opens the line’s card');
    await p.evaluate(() => GC.closeInspector());
    // a drawn marker
    await p.evaluate(() => { const l = GC.project.layers.find(l => l.kind === 'drawing'); const el = { id: Ink.uid(), type: 'marker', at: [151.9512, -27.5595], symbol: 'pin', title: 'Hydrant H3', created: Date.now() }; l.items.push(el); GC.renderLayer(l); GC.inspectItem(l, el); window.__hyd = el.id; });
    await p.click('.gc-card .in-feat [data-a=fill]'); await p.click('.in-pick .item:has-text("Excavation inspection")'); await p.waitForSelector('.in-fill');
    await p.click('.in-fill [data-a=draft]');
    ok(await p.evaluate(() => GC.insp.all().some(x => x.w.feat && x.w.feat.id === window.__hyd && x.w.lat === -27.5595 && x.w.name === 'Hydrant H3 – Excavation inspection')), dev + ': drawn markers take inspections too');
    // the register filters by what they are on; the CSV says it
    await p.click('#btn-insp'); await p.waitForSelector('#in-p');
    const popts = await p.$$eval('#in-p option', o => o.map(x => x.textContent));
    ok(popts.length === 4 && popts.includes('On Main line CH 0-600 (Alignment)') && popts.includes('On Hydrant H3 (Annotations)'), dev + ': the register can filter by what inspections are on: ' + popts.join(' | '));
    await p.selectOption('#in-f', ''); await p.selectOption('#in-s', '');
    await p.selectOption('#in-p', { label: 'On Main line CH 0-600 (Alignment)' });
    const rowsTxt = await p.textContent('.in-list');
    ok((await p.$$('.in-list .in-row')).length === 1 && /on Main line CH 0-600 at 29\d m/.test(rowsTxt), dev + ': filtered to the line: ' + rowsTxt.slice(0, 120));
    await grab(p); await p.click('.in-out [data-a=csv]');
    const kcsv = await saved(p);
    ok(/Main line CH 0-600 – Excavation inspection,Excavation inspection,Main line CH 0-600 \(Alignment\),29\d\.?\d?,/.test(kcsv.utf), dev + ': the CSV says what each inspection is on and how far along');
    await p.selectOption('#in-p', '');
    await p.evaluate(() => GC.closeModal());
    ok(!errs.length, dev + ': no page errors' + (errs.length ? ': ' + errs.join(' | ') : ''));
    await ctx.close();
  }

  // ================= iPhone =================
  {
    const dev = 'iPhone 13';
    const { ctx, p, errs } = await setup(dev);
    await p.evaluate(() => { GC.settings.insp = true; GC.saveSettings(); GC.insp.apply(); GC.insp.saveForms(GC.insp._test.examples()); });
    await p.click('#phone-bar [data-t=more]');
    ok(await vis(p, '.pm-grid [data-m=insp]'), dev + ': Inspections is in More');
    await p.click('.pm-grid [data-m=insp]'); await p.waitForSelector('.in-reg');
    await p.click('.in-bar [data-a=new]'); await p.click('.in-pick .item:has-text("Daily site inspection")'); await p.waitForSelector('.in-fill');
    const W = devices[dev].viewport.width;
    const fits = await p.evaluate(w => { const m = document.getElementById('modal'), r = m.getBoundingClientRect(); return r.left >= -1 && r.right <= w + 1 && m.scrollWidth <= r.width + 2; }, W);
    ok(fits, dev + ': the form fits the screen');
    await p.locator('.in-q', { hasText: 'Site access' }).locator('.fail').tap();
    ok(await p.locator('.in-q', { hasText: 'Site access' }).evaluate(d => d.classList.contains('fail')), dev + ': a finger taps Fail');
    await shot(p, 'insp-phone');
    await p.evaluate(() => GC.insp.sketchEdit({ at: { lat: -27.5598, lon: 151.9507 }, title: 'Mark the damage' }));
    await p.waitForSelector('.in-sk .leaflet-container');
    ok(await p.evaluate(w => { const b = document.querySelector('.in-sk-bar'), m = document.querySelector('.in-sk-map').getBoundingClientRect(); return b.scrollWidth <= w + 1 && m.height > 350; }, W), dev + ': the map sketch tools fit the phone and leave room to draw');
    await shot(p, 'insp-sketch-phone');
    await p.click('.in-sk [data-a=no]');
    ok(!errs.length, dev + ': no page errors' + (errs.length ? ': ' + errs.join(' | ') : ''));
    await ctx.close();
  }
  await b.close(); srv.close();
  console.log(fails ? fails + ' FAILED' : 'ALL PASS');
  process.exit(fails ? 1 : 0);
})().catch(e => { console.log('FAIL ' + e.stack); process.exit(1); });
