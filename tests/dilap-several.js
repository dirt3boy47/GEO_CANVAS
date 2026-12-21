// GeoCanvas Dilapidation, Add several (js/dilap.js): a run of one type of asset. Form each time: add one, its quick form,
// Save & add next. Points first: add them all, then Fill in forms opens each, nearest first. The GPS and duplicate
// checks, Undo last, changing the type or the option part-way, Same condition as last (never its photos), a run across
// two lots, a locked lot, lines, close-out, and an iPhone. Every lot, name and position here is made up.
//   node tests/dilap-several.js [outDir]     (NODE_PATH=/opt/node-tools/node_modules)
const { chromium, devices } = require('playwright');
const fs = require('fs'), path = require('path'), os = require('os');
const serve = require('./serve');
let fails = 0;
const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) fails++; };
const out = process.argv[2];
const sq = (lon, lat, d) => ({ type: 'Polygon', coordinates: [[[lon, lat], [lon + d, lat], [lon + d, lat + d], [lon, lat + d], [lon, lat]]] });
(async () => {
  const srv = await serve(), url = 'http://127.0.0.1:' + srv.address().port + '/', errs = [];
  const b = await chromium.launch();
  async function device(dev, tablet) {
    const ctx = await b.newContext({ ...devices[dev] });
    await ctx.addInitScript(t => { localStorage.setItem('gc.welcomed', '1'); if (t) localStorage.setItem('gc.layout', 'tablet'); }, tablet);
    await ctx.route(/arcgisonline|openstreetmap|opentopomap|spatial-gis|spatial-img|nominatim|basemap|google/, r => r.abort());
    const p = await ctx.newPage(); p.on('pageerror', e => errs.push(dev + ': ' + e.message));
    p.on('dialog', d => d.accept());
    await p.goto(url); await p.waitForFunction(() => window.GC && GC.project && GC.dilap && GC.lots, null, { timeout: 60000 });
    await p.evaluate(([g1, g2]) => {
      window.__at = [151.9505, -27.5595]; window.__acc = 3.2; window.__age = 0; window.__fix = true;
      GC.gps.fix = () => window.__fix ? { lat: window.__at[1], lon: window.__at[0], acc: window.__acc, t: Date.now() - window.__age } : null; GC.gps.start = () => {}; GC.gps.compass = () => {};
      GC.settings.dilap = true; GC.saveSettings(); GC.dilap.apply();
      GC.lots._test.apply({ reg: { file: 'Test register.xlsx', quals: [], rows: [
        { lot: 'TST-OC01', desc: 'Open cut, west paddock', pipe: 'TST', crew: 'Open Cut', kp0: 1.2, kp1: 1.4, seq: 1 },
        { lot: 'TST-OC02', desc: 'Open cut, creek flats', pipe: 'TST', crew: 'Open Cut', kp0: 1.4, kp1: 1.6, seq: 2 }] },
        plan: { file: 'Test plan.kmz', lots: { 'TST-OC01': { geom: g1 }, 'TST-OC02': { geom: g2 } }, sites: [], align: {}, kps: [], pipes: { TST: 'Test pipeline' } } });
      GC.dilap.layer(true); GC.dilap._test.addStarters();
      GC.map.setView([-27.5595, 151.9505], 18, { animate: false });
    }, [sq(151.950, -27.560, 0.002), sq(151.952, -27.560, 0.002)]);
    return p;
  }
  const A = await device('iPad Pro 11 landscape', true);
  const jpg = path.join(os.tmpdir(), 'gc-dls-' + Date.now() + '.jpg');
  fs.writeFileSync(jpg, Buffer.from(await A.evaluate(() => { const c = document.createElement('canvas'); c.width = 320; c.height = 240; const x = c.getContext('2d'); x.fillStyle = '#3a7'; x.fillRect(0, 0, 320, 240); return c.toDataURL('image/jpeg', 0.85).split(',')[1]; }), 'base64'));
  const assets = p => p.evaluate(() => JSON.parse(JSON.stringify(GC.dilap._test.assets())));
  const shot = async (p, n) => { if (out) await p.screenshot({ path: path.join(out, n + '.png') }); };
  const at = (p, lon, lat) => p.evaluate(a => { window.__at = a; }, [lon, lat]);
  const add = p => p.click('.dl-run [data-a=add]');
  const txt = (p, s) => p.textContent(s);
  const start = async (p, type, how, mode) => {
    await p.evaluate(() => { GC.closeModal(); GC.dilap.quick(); }); await p.click('#modal [data-a=several]'); await p.waitForSelector('#modal [data-mode]');
    await p.click('#modal [data-mode=' + mode + ']'); await p.click('#modal [data-how=' + how + ']');
    if (type) { await p.click('#modal .qc-types [data-t=' + type + ']'); await p.waitForSelector('.dl-run'); }
  };
  const photo = async p => { const [c] = await Promise.all([p.waitForEvent('filechooser'), p.click('#modal [data-a=snap]')]); await c.setFiles(jpg); await p.waitForSelector('#modal .qc-phs .ph-th'); };

  // ----- form each time -----
  await A.click('#btn-camera'); await A.click('#modal [data-a=several]'); await A.waitForSelector('#modal [data-mode]');
  ok(await A.$eval('#modal [data-mode=form]', b2 => b2.classList.contains('on')), 'Add several: Form each time is the default');
  await shot(A, 'several-choose');
  await A.click('#modal [data-how=gps]'); await A.click('#modal .qc-types [data-t=gate]'); await A.waitForSelector('.dl-run');
  ok(/Gate/.test(await txt(A, '.dl-runh')) && /TST-OC01/.test(await txt(A, '.dl-runh')) && /GPS ±3 m/.test(await txt(A, '.dl-runs')), 'the bar over the map: the type, the lot and the GPS');
  await add(A); await A.waitForSelector('#modal .qf');
  ok(await txt(A, '#modal .qf [data-a=done]') === 'Save & add next' && !await A.$('#modal [data-a=same]'), 'Add here: its form straight away, with Save & add next (nothing to copy yet)');
  await photo(A); await A.click('#modal .qc-cond [data-v="4 Good"]'); await A.fill('#modal #qc-note', 'Surface rust');
  await A.click('#modal .qf [data-a=done]');
  ok(await A.evaluate(() => document.getElementById('modal-wrap').hidden) && await A.isVisible('.dl-run') && /1 added/.test(await txt(A, '.dl-runn')), 'Save & add next: back on the bar, the type kept, ready for the next one');
  await at(A, 151.9507, -27.5595); await add(A); await A.waitForSelector('#modal .qf');
  ok(/4 Good · Surface rust/.test(await txt(A, '#modal [data-a=same]')), 'the next one offers Same condition as last');
  await A.click('#modal [data-a=same]');
  ok(await A.$eval('#modal .qc-cond [data-v="4 Good"]', x => x.classList.contains('on')) && await A.inputValue('#modal #qc-note') === 'Surface rust', 'one tap copies the condition and the damage');
  await A.click('#modal .qf [data-a=done]');
  ok(/Add photos|Still needed/.test(await txt(A, '#modal #qc-err')) && (await A.$$('#modal .qc-phs .ph-th')).length === 0, 'but never the photos: it still asks for this one’s own (' + await txt(A, '#modal #qc-err') + ')');
  await shot(A, 'several-form');
  await photo(A); await A.click('#modal .qf [data-a=done]');
  let as = await assets(A);
  ok(as.length === 2 && as.every(a => a.ty === 'gate' && a.pre && a.pre.st === 'done') && as[1].log.some(e => /same condition as TST-OC01-A01/.test(e.e)) && as[0].pre.p['ph-front'][0].id !== as[1].pre.p['ph-front'][0].id, 'two gates captured; the history says whose condition was copied, each with its own photo');

  // ----- change to Points first, and the type, part-way -----
  await A.selectOption('.dl-run [data-k=mode]', 'points'); await A.selectOption('.dl-run [data-k=ty]', 'fence');
  for (const x of [151.9509, 151.9511, 151.9513]) { await at(A, x, -27.5595); await add(A); }
  as = await assets(A);
  ok(as.length === 5 && as.slice(2).every(a => a.ty === 'fence' && !a.pre) && as.map(a => a.no).join() === '1,2,3,4,5' && await A.evaluate(() => document.getElementById('modal-wrap').hidden) && /5 added/.test(await txt(A, '.dl-runn')) && /\(3\)/.test(await txt(A, '.dl-run [data-a=fill]')), 'changed part-way to Points first and Fence: three points, no form in between, the two gates kept');
  await shot(A, 'several-bar');
  // on top of the last one; poor GPS; an old fix; no fix
  await add(A);
  ok((await assets(A)).length === 5 && /on top of TST-OC01-A05/.test(await txt(A, '.dl-runs')) && await txt(A, '.dl-run [data-a=add]') === 'Add anyway', 'a second tap on the same spot adds nothing: it says it is on top of the last one');
  await A.waitForTimeout(500); await add(A);
  ok((await assets(A)).length === 6, 'Add anyway adds it');
  await A.click('.dl-run [data-a=undo]');
  ok((await assets(A)).length === 5 && /A06 removed/.test(await txt(A, '.dl-runs')), 'Undo last takes it out again');
  await at(A, 151.9515, -27.5595); await A.evaluate(() => { window.__acc = 28; }); await add(A);
  ok((await assets(A)).length === 5 && /GPS is poor \(±28 m\)/.test(await txt(A, '.dl-runs')), 'a poor GPS is asked about first');
  await A.waitForTimeout(500); await A.evaluate(() => { window.__acc = 3; window.__age = 30000; }); await add(A);
  ok((await assets(A)).length === 5 && /30 s old/.test(await txt(A, '.dl-runs')), 'and so is an old position (Add anyway for the poor GPS does not answer this)');
  await A.waitForTimeout(8100); await add(A);
  ok((await assets(A)).length === 5 && await txt(A, '.dl-run [data-a=add]') === 'Add anyway', 'and Add anyway lapses after a few seconds: it asks again');
  await A.evaluate(() => { window.__fix = false; window.__age = 0; }); await add(A);
  ok((await assets(A)).length === 5 && !await A.$('#modal .qf'), 'with no GPS fix nothing is added at the middle of the map by mistake');
  // the cross on the map
  await A.selectOption('.dl-run [data-k=how]', 'map');
  ok(await A.isVisible('.dl-cross'), 'On the map: the cross');
  await A.evaluate(() => GC.map.setView([-27.5588, 151.9505], 18, { animate: false })); await add(A);
  as = await assets(A);
  ok(as.length === 6 && Math.abs(as[5].lat + 27.5588) < 1e-5 && as[5].acc == null, 'a point under the cross');
  // a line, with the bar out of the way while drawing
  await A.selectOption('.dl-run [data-k=how]', 'line'); await A.evaluate(() => { window.__fix = true; });
  ok(await txt(A, '.dl-run [data-a=add]') === 'Draw the next line', 'or drawn as lines');
  await add(A); await A.waitForSelector('#measure-panel:not([hidden])');
  ok(!await A.isVisible('.dl-run'), 'the bar makes way while drawing');
  for (const q of [[151.9502, -27.5598], [151.9502, -27.5585]]) { await at(A, ...q); await A.click('#ms-gps'); }
  await A.click('#ms-action'); await A.waitForSelector('.dl-run:not([hidden])');
  as = await assets(A);
  ok(as.length === 7 && as[6].geom && as[6].geom.type === 'LineString' && /5\)/.test(await txt(A, '.dl-run [data-a=fill]')), 'the line is added and the bar is back');

  // ----- Fill in forms, nearest first -----
  await at(A, 151.9511, -27.5595); await A.click('.dl-run [data-a=fill]'); await A.waitForSelector('#modal .qf');
  ok(/TST-OC01-A04/.test(await txt(A, '#modal .qf h2')) && /5 to do/.test(await txt(A, '#modal .qf .sub')) && await txt(A, '#modal .qf [data-a=done]') === 'Complete & next', 'Fill in forms: the nearest first, with how many are left (' + await txt(A, '#modal .qf .sub') + ')');
  ok(!await A.$('#modal [data-a=same]'), 'a gate’s condition is not offered for a fence');
  await photo(A);
  await A.click('#modal .qc-cond [data-v="3 Fair"]'); await A.click('#modal [data-a=none]');
  const need = await A.$$eval('#modal .qc-views [data-q]', bs => bs.filter(x => /\*/.test(x.textContent) && !x.classList.contains('has')).map(x => x.getAttribute('data-q')));
  for (const id of need) { await A.click('#modal .qc-views [data-q="' + id + '"]'); const [c] = await Promise.all([A.waitForEvent('filechooser'), A.click('#modal [data-a=snap]')]); await c.setFiles(jpg); await A.waitForFunction(i => document.querySelector('#modal .qc-views [data-q="' + i + '"]').classList.contains('has'), id); }
  await A.click('#modal .qf [data-a=done]');
  await A.waitForFunction(() => /to do/.test((document.querySelector('#modal .qf .sub') || {}).textContent) && !/A04/.test(document.querySelector('#modal .qf h2').textContent), null, { timeout: 5000 }).catch(() => {});
  const second = await txt(A, '#modal .qf h2');
  ok(/A03|A05/.test(second) && /4 to do/.test(await txt(A, '#modal .qf .sub')), 'Complete & next opens the next nearest by itself (' + second + (await txt(A, '#modal #qc-err')) + ')');
  await A.click('#modal .qf [data-a=skip]');
  ok((await txt(A, '#modal .qf h2')) !== second && /3 to do/.test(await txt(A, '#modal .qf .sub')), 'Skip goes on to the one after');
  await A.click('#modal .qf [data-a=x]');
  ok(await A.isVisible('.dl-run') && await A.evaluate(() => document.getElementById('modal-wrap').hidden), '✕ stops and leaves the bar as it was');
  await A.click('.dl-run [data-a=done]'); await A.waitForSelector('#modal .qc');
  ok(!await A.$('.dl-run') && !await A.$('.dl-cross') && /4 assets still need their forms/.test(await txt(A, '#toasts')) && /Fill in forms \(4\)/.test(await txt(A, '#modal [data-a=run]')), 'Done: back to the sheet, which says 4 still need forms and offers them one by one');
  await A.click('#modal [data-a=run]'); await A.waitForSelector('#modal .qf');
  ok(/4 to do/.test(await txt(A, '#modal .qf .sub')), 'Fill in forms from the sheet, later on');

  // ----- walking into the next lot; a locked lot -----
  await at(A, 151.9512, -27.5583); await start(A, 'power', 'gps', 'points');
  await add(A); await at(A, 151.9535, -27.5590); await add(A); await A.waitForSelector('#modal h2');
  ok(/Which lot\?/.test(await txt(A, '#modal h2')), 'walking into the next lot asks which lot it belongs to');
  await A.click('#modal [data-a=b]'); await at(A, 151.9535, -27.5588); await add(A);
  as = await assets(A); let pw = as.filter(a => a.ty === 'power');
  ok(pw.length === 3 && pw.map(a => a.lot).join() === 'TST-OC01,TST-OC02,TST-OC02' && /TST-OC02/.test(await txt(A, '.dl-runh')), 'once: the run then goes on in that lot');
  await A.evaluate(() => { const l = GC.dilap.layer(true); l.waypoints.find(w => w.k === 'lot' && w.lp === 'TST-OC02').preDone = { t: Date.now(), by: 'Test' }; });
  await at(A, 151.9535, -27.5586); await add(A); await A.waitForSelector('#modal .qc');
  ok((await assets(A)).length === as.length && !await A.$('.dl-run') && /TST-OC02 is locked now/.test(await txt(A, '#toasts')), 'a lot locked meanwhile (by someone else) takes no more');

  // ----- the lot screen, and close-out -----
  await A.evaluate(() => { const D = GC.dilap; D.lotScreen(D._test.lots().find(x => x.lp === 'TST-OC01')); });
  ok(await A.isVisible('#modal [data-a=several]') && /Fill in forms \(5\)/.test(await txt(A, '#modal [data-a=run]')), 'the lot screen: Add several and Fill in forms');
  await A.evaluate(() => { const D = GC.dilap, l = D.layer(true), lot = l.waypoints.find(w => w.k === 'lot' && w.lp === 'TST-OC01'); lot.preDone = { t: 1, by: 'Test' }; lot.coStart = { t: 2, by: 'Test' }; D.lotScreen(lot); });
  ok(/Close out one by one/.test(await txt(A, '#modal [data-a=run]')), 'at close-out: Close out one by one');
  await A.click('#modal [data-a=several]'); await A.fill('#modal #pr-in', 'Hidden by long grass'); await A.click('#modal [data-a=yes]');
  await A.waitForSelector('#modal [data-mode]'); await A.click('#modal [data-mode=points]'); await A.click('#modal [data-how=gps]'); await A.click('#modal .qc-types [data-t=grid]');
  for (const y of [-27.5590, -27.5589]) { await at(A, 151.9508, y); await add(A); }
  as = await assets(A); const lt = as.filter(a => a.late);
  ok(lt.length === 2 && lt.every(a => a.late.why === 'Hidden by long grass' && a.ty === 'grid'), 'assets missed at pre-con: why is asked once for the run and kept on each');
  await A.click('.dl-run [data-a=done]'); await A.evaluate(() => GC.closeModal());

  // ----- an iPhone -----
  const P = await device('iPhone 13', false);
  await P.click('.pb-cam'); await P.waitForSelector('#modal .qc'); await P.click('#modal [data-a=several]'); await P.waitForSelector('#modal [data-mode]');
  await shot(P, 'several-choose-phone');
  await P.click('#modal [data-mode=points]'); await P.click('#modal [data-how=gps]'); await P.click('#modal .qc-types [data-t=fence]'); await P.waitForSelector('.dl-run');
  for (const x of [151.9505, 151.9507]) { await at(P, x, -27.5595); await add(P); }
  const fit = await P.evaluate(() => { const v = innerWidth, bs = [...document.querySelectorAll('.dl-run button, .dl-run select')].map(e => e.getBoundingClientRect()), bar = document.querySelector('.pb-cam').getBoundingClientRect(), box = document.querySelector('.dl-run').getBoundingClientRect(); return { in: bs.every(r => r.left >= 0 && r.right <= v + .5 && r.height >= 40), clear: box.bottom <= bar.top + 1, h: Math.round(box.height), vh: innerHeight }; });
  ok((await assets(P)).length === 2 && fit.in && fit.clear, 'iPhone: every button on screen and big enough, above the tab bar (' + JSON.stringify(fit) + ')');
  await shot(P, 'several-bar-phone');
  await P.selectOption('.dl-run [data-k=how]', 'map'); await P.evaluate(() => GC.map.setView([-27.5590, 151.9510], 18, { animate: false })); await P.waitForTimeout(1100);
  const cr = await P.evaluate(() => { const c = document.querySelector('.dl-cross').getBoundingClientRect(), m = GC.map.getContainer().getBoundingClientRect(), ll = GC.map.containerPointToLatLng([c.left + c.width / 2 - m.left, c.top + c.height / 2 - m.top]); return { lat: ll.lat, lon: ll.lng, clear: c.bottom < document.querySelector('.dl-run').getBoundingClientRect().top }; });
  await add(P); const pm = (await assets(P))[2];
  ok(cr.clear && Math.abs(pm.lat - cr.lat) < 5e-6 && Math.abs(pm.lon - cr.lon) < 5e-6, 'iPhone: the cross is in sight above the bar, and the point goes exactly under it (' + JSON.stringify([cr, pm.lat, pm.lon]) + ')');
  await shot(P, 'several-map-phone');
  await P.click('.dl-run [data-a=fill]'); await P.waitForSelector('#modal .qf');
  ok(await P.$$eval('#modal .qf .actions button', bs => bs.every(x => { const r = x.getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth; })), 'iPhone: the form’s buttons all fit');
  await P.evaluate(() => { const m = document.getElementById('modal'); m.scrollTop = m.scrollHeight; }); await shot(P, 'several-form-phone');

  ok(errs.length === 0, 'no page errors' + (errs.length ? ' (' + errs.join('; ') + ')' : ''));
  fs.unlinkSync(jpg); await b.close(); srv.close();
  console.log(fails ? fails + ' FAILED' : 'ALL PASS'); process.exit(fails ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
