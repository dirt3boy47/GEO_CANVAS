// GeoCanvas Dilapidation asset capture (js/dilap.js): placing an asset as a GPS point, a point on the map (cross-hair),
// a line or an area (walked with + My GPS position); changing an asset's position or shape; importing assets from a file
// (CSV with latitude/longitude or MGA eastings/northings, GeoJSON lines and polygons) into their lots; and the quick
// capture the camera button opens while Dilapidation is on (iPad top bar, iPhone tab bar): the lot you are in, assets
// near you to capture, a new asset in two taps, then photos, condition and damage on one screen; and at close-out.
// Every lot, name and position here is made up.
//   node tests/dilap-capture.js [outDir]     (NODE_PATH=/opt/node-tools/node_modules)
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
    await p.goto(url); await p.waitForFunction(() => window.GC && GC.project && GC.dilap && GC.lots, null, { timeout: 60000 });
    // a GPS fix (no GPS here): standing at window.__at
    await p.evaluate(() => { window.__at = [151.9505, -27.5595]; GC.gps.fix = () => ({ lat: window.__at[1], lon: window.__at[0], acc: 3.2, t: Date.now() }); GC.gps.start = () => {}; GC.gps.compass = () => {}; });
    // made-up lots: two open-cut lots side by side
    await p.evaluate(([g1, g2]) => {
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
  const jpg = path.join(os.tmpdir(), 'gc-dlc-' + Date.now() + '.jpg');
  fs.writeFileSync(jpg, Buffer.from(await A.evaluate(() => { const c = document.createElement('canvas'); c.width = 320; c.height = 240; const x = c.getContext('2d'); x.fillStyle = '#3a7'; x.fillRect(0, 0, 320, 240); return c.toDataURL('image/jpeg', 0.85).split(',')[1]; }), 'base64'));
  const assets = p => p.evaluate(() => JSON.parse(JSON.stringify(GC.dilap._test.assets())));
  const shot = async (p, n) => { if (out) await p.screenshot({ path: path.join(out, n + '.png') }); };

  // ----- the camera button is Dilapidation's quick capture -----
  ok(await A.textContent('#btn-camera span') === 'Dilap', 'with Dilapidation on, the Camera button reads Dilap');
  await A.click('#btn-camera'); await A.waitForSelector('#modal .qc');
  ok(await A.$eval('#modal #qc-lot', s => s.value) === 'TST-OC01' && /GPS ±3 m · you are in TST-OC01/.test(await A.textContent('#modal .qc')), 'it opens on the lot you are standing in');
  ok(/Pre-construction · 0 assets to capture/.test(await A.textContent('#modal .qc')) && (await A.$$('#modal .qc-types [data-t]')).length === 11 && await A.$('#modal [data-a=photo]'), 'with a new asset in two taps (how to place it, then its type) and an ordinary photo one tap away');
  await shot(A, 'qc-sheet');
  // an ordinary photo still opens the camera straight away
  const [ch0] = await Promise.all([A.waitForEvent('filechooser'), A.click('#modal [data-a=photo]')]);
  ok(!!ch0 && await A.evaluate(() => !document.querySelector('#modal .qc')), 'Ordinary photo opens the camera (an action, as before)');

  // ----- a new gate at my GPS: photos, condition, damage, Complete & next -----
  await A.click('#btn-camera'); await A.waitForSelector('#modal .qc');
  await A.click('#modal .dl-how [data-how=gps]'); await A.click('#modal .qc-types [data-t=gate]');
  await A.waitForSelector('#modal .qf');
  ok(/TST-OC01-A01/.test(await A.textContent('#modal .qf h2')) && /Front \*/.test(await A.textContent('#modal .qc-views')), 'Gate: its pre-con form on one screen, the first required view (Front) chosen for the photo');
  await A.click('#modal .qf [data-a=done]');
  ok(/Still needed: /.test(await A.textContent('#modal #qc-err')) && /Front/.test(await A.textContent('#modal #qc-err')) && /Condition/.test(await A.textContent('#modal #qc-err')), 'Complete says what is still needed: ' + await A.textContent('#modal #qc-err'));
  const [ch1] = await Promise.all([A.waitForEvent('filechooser'), A.click('#modal [data-a=snap]')]); await ch1.setFiles(jpg);
  await A.waitForSelector('#modal .qc-phs .ph-th');
  ok(await A.$eval('#modal .qc-views [data-q=ph-front]', b => b.classList.contains('has') && b.classList.contains('on')) && /\(1\)/.test(await A.textContent('#modal .qc-views [data-q=ph-front]')), 'a photo of the front, shown under it (the other views are optional: tap one to photograph it)');
  await A.click('#modal .qc-cond [data-v="4 Good"]'); await A.click('#modal [data-a=none]');
  ok(await A.textContent('#modal #qc-err') === '', 'the "Still needed" note goes once the form changes');
  await shot(A, 'qc-form');
  await A.click('#modal .qf [data-a=done]'); await A.waitForSelector('#modal .qc');
  let as = await assets(A); let g = as.find(a => a.ty === 'gate');
  ok(g && g.pre && g.pre.st === 'done' && g.pre.a.cond === '4 Good' && g.pre.a.damage === 'None' && g.pre.p['ph-front'].length === 1 && g.lat === -27.5595 && g.acc === 3.2 && g.log.some(e => /quick capture/.test(e.e)), 'Complete & next: the gate captured at the GPS position, back to the sheet for the next one');
  // its card on the map shows the photo as a thumbnail; a tap opens it full size
  await A.evaluate(() => { GC.closeModal(); const l = GC.dilap.layer(true); GC.dilap.inspect(l, l.waypoints.find(w => w.k === 'asset' && w.ty === 'gate')); });
  await A.waitForSelector('.gc-card .gb-photos .ph-th img', { timeout: 10000 }).catch(() => {});
  ok(await A.$$eval('.gc-card .gb-photos .ph-th img', x => x.length) === 1, 'the asset on the map: its photo as a thumbnail on its card');
  await shot(A, 'qc-card');
  await A.click('.gc-card .gb-photos .ph-th'); await A.waitForSelector('#photo-view:not([hidden])');
  ok(true, 'a tap on the thumbnail opens the photo');
  await A.click('#pv-close');
  await A.click('.gc-card [data-a=photo]'); await A.waitForSelector('#modal .qf');
  ok(/TST-OC01-A01/.test(await A.textContent('#modal .qf h2')), 'Photo on its card opens the asset\'s quick form (not a separate photo pin)');
  await A.evaluate(() => { GC.closeModal(); GC.dilap.quick(); }); await A.waitForSelector('#modal .qc');

  // ----- placing: on the map (cross-hair), a walked line, an area -----
  await A.click('#modal .dl-how [data-how=map]'); await A.click('#modal .qc-types [data-t=water]');
  await A.waitForSelector('.dl-pick'); ok(await A.isVisible('#map .dl-cross'), 'On the map: a cross-hair at the middle of the map');
  await A.evaluate(() => GC.map.setView([-27.5590, 151.9510], 18, { animate: false }));
  await A.click('.dl-pick [data-a=ok]'); await A.waitForSelector('#modal .qf');
  as = await assets(A); const wt = as.find(a => a.ty === 'water');
  ok(wt && Math.abs(wt.lat + 27.5590) < 1e-5 && Math.abs(wt.lon - 151.951) < 1e-5 && wt.acc == null && wt.log.some(e => /placed on the map/.test(e.e)), 'Place here: the asset at the cross-hair (' + JSON.stringify(wt && [wt.lat, wt.lon, wt.acc, wt.log]) + ')');
  await A.click('#modal .qf [data-a=draft]'); await A.waitForSelector('#modal .qc');
  ok(/1 asset to capture/.test(await A.textContent('#modal .qc')) && await A.$('#modal .qc-near [data-i]'), 'a draft stays on the list of assets to capture near you');
  await A.click('#modal .dl-how [data-how=line]'); await A.click('#modal .qc-types [data-t=fence]');
  await A.waitForSelector('#measure-panel:not([hidden])');
  ok(await A.isVisible('#ms-gps'), 'Draw a line: the line tool, with + My GPS position');
  for (const at of [[151.9502, -27.5598], [151.9502, -27.5585], [151.9515, -27.5585]]) { await A.evaluate(a => { window.__at = a; }, at); await A.click('#ms-gps'); }
  await A.click('#ms-action'); await A.waitForSelector('#modal .qf');
  as = await assets(A); const fc = as.find(a => a.ty === 'fence');
  ok(fc && fc.geom && fc.geom.type === 'LineString' && fc.geom.coordinates.length === 3 && /as a line of/.test(fc.log[0].e), 'walking the fence: a point at each bend from the GPS, the asset a line (' + (fc && fc.log[0].e) + ')');
  ok(/a line of 2\d\d m/.test(await A.textContent('#modal .qf .sub')), 'its length on the quick form: ' + await A.textContent('#modal .qf .sub'));
  await A.click('#modal .qf [data-a=x]'); await A.evaluate(() => GC.closeModal());
  // an asset's position or shape, changed afterwards: the water point drawn as an area
  await A.evaluate(() => { const a = GC.dilap._test.assets().find(x => x.ty === 'water'); GC.dilap.assetScreen(a); });
  await A.click('#modal [data-a=move]'); await A.waitForSelector('#modal [data-how=area]');
  ok((await A.$$('#modal [data-how]')).length === 4, 'Position or shape: at my GPS, on the map, a line or an area');
  await A.click('#modal [data-how=area]'); await A.waitForSelector('#measure-panel:not([hidden])');
  for (const at of [[151.9510, -27.5590], [151.9512, -27.5590], [151.9512, -27.5588]]) { await A.evaluate(a => { window.__at = a; }, at); await A.click('#ms-gps'); }
  await A.click('#ms-action'); await A.waitForSelector('#modal .dl-head');
  as = await assets(A); const wa = as.find(a => a.ty === 'water');
  ok(wa.geom && wa.geom.type === 'Polygon' && wa.geom.coordinates[0].length === 4 && wa.log.some(e => /Drawn as an area of .*; was -27\.55\d+, 151\.95\d+/.test(e.e)), 'Draw it as an area: the water point becomes an area, and its history says so (' + JSON.stringify([wa.geom, wa.log.map(e => e.e)]) + ')');
  await A.evaluate(() => GC.closeModal());

  // ----- importing assets from files -----
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gc-dlc-'));
  const csv = path.join(dir, 'Test assets.csv');
  fs.writeFileSync(csv, 'Name,Type,Latitude,Longitude,Landholder,Notes\nTrough by the dam,Trough,-27.5594,151.9506,J Citizen,Concrete trough\nBoundary gate,gate,-27.5583,151.9532,,\nFar shed,shed,-27.6200,152.1000,,\nNear the edge,culvert,-27.5612,151.9510,,\n');
  const mga = path.join(dir, 'Test survey.csv');
  fs.writeFileSync(mga, 'Point,Easting,Northing,Code\nP1,400000.000,6950000.000,POLE\n');
  const gj = path.join(dir, 'Test shapes.geojson');
  fs.writeFileSync(gj, JSON.stringify({ type: 'FeatureCollection', features: [
    { type: 'Feature', properties: { name: 'Creek track', type: 'Track' }, geometry: { type: 'LineString', coordinates: [[151.9522, -27.5598], [151.9530, -27.5590], [151.9538, -27.5585]] } },
    { type: 'Feature', properties: { name: 'Lucerne paddock', type: 'crop', lot: 'TST-OC02' }, geometry: { type: 'Polygon', coordinates: [[[151.9525, -27.5595], [151.9535, -27.5595], [151.9535, -27.5588], [151.9525, -27.5595]]] } }] }));
  const imp = async f => { await A.evaluate(() => GC.dilap.open('assets')); await A.click('#modal [data-a=imp]'); await A.waitForSelector('#modal [for=dl-ifile]'); await A.setInputFiles('#modal #dl-ifile', f); await A.waitForSelector('#modal .dl-ipre .dl-isum'); };
  await imp(csv);
  ok(/2 assets<\/b> to add: 2 points, in 2 lots/.test(await A.innerHTML('#modal .dl-ipre')) && /2 outside every lot/.test(await A.textContent('#modal .dl-ipre')), 'a CSV of latitudes and longitudes: a preview first (2 to add; the far one and the one 130 m past the edge left out): ' + await A.textContent('#modal .dl-ipre'));
  await A.selectOption('#modal #dl-inear', '500');
  ok(/3 assets<\/b>/.test(await A.innerHTML('#modal .dl-ipre')), 'within 500 m of a lot: the one near the edge comes in, the far one stays out');
  await shot(A, 'qc-import');
  await A.click('#modal [data-a=go]'); await A.waitForSelector('#modal .dl-main');
  as = await assets(A);
  const tr = as.find(a => a.name === 'Trough by the dam'), bg = as.find(a => a.name === 'Boundary gate'), ne = as.find(a => a.name === 'Near the edge');
  ok(tr && tr.ty === 'water' && tr.lot === 'TST-OC01' && tr.lh === 'J Citizen' && tr.notes === 'Concrete trough' && tr.todo && bg && bg.ty === 'gate' && bg.lot === 'TST-OC02' && ne && ne.ty === 'road', 'each into its lot, To capture: types from the Type column (trough → water, culvert → road), landholder and notes kept');
  await imp(csv);
  ok(/0 assets<\/b>/.test(await A.innerHTML('#modal .dl-ipre')) && /3 imported before/.test(await A.textContent('#modal .dl-ipre')), 'importing the same file again adds nothing');
  await imp(gj);
  ok(/2 assets<\/b> to add: 1 line, 1 area, in 1 lot/.test(await A.innerHTML('#modal .dl-ipre')), 'GeoJSON: a line and a polygon: ' + await A.textContent('#modal .dl-ipre'));
  await A.click('#modal [data-a=go]'); await A.waitForSelector('#modal .dl-main');
  as = await assets(A);
  const ct = as.find(a => a.name === 'Creek track'), lp = as.find(a => a.name === 'Lucerne paddock');
  ok(ct && ct.ty === 'track' && ct.geom.type === 'LineString' && ct.geom.coordinates.length === 3 && lp && lp.ty === 'veg' && lp.geom.type === 'Polygon' && lp.lot === 'TST-OC02', 'lines stay lines, polygons become areas; a Lot column names the lot');
  await imp(mga);
  ok(await A.$('#modal #dl-icrs') && await A.$eval('#modal #dl-icrs', s => s.value) === '7856', 'eastings and northings: it asks the coordinate system (GDA2020 MGA zone 56 first)');
  ok(/0 assets<\/b>/.test(await A.innerHTML('#modal .dl-ipre')) && /1 outside every lot/.test(await A.textContent('#modal .dl-ipre')), 'a point far from the lots is left out');
  await A.evaluate(() => GC.closeModal());

  // ----- quick capture of an imported asset near you -----
  await A.evaluate(() => { window.__at = [151.9506, -27.5594]; });
  await A.click('#btn-camera'); await A.waitForSelector('#modal .qc-near');
  const first = await A.textContent('#modal .qc-near [data-i="0"]');
  ok(/Trough by the dam/.test(first) && /To capture/.test(first), 'near you, nearest first: the imported trough, To capture (' + first.replace(/\s+/g, ' ') + ')');
  await A.click('#modal .qc-near [data-i="0"]'); await A.waitForSelector('#modal .qf');
  const [ch2] = await Promise.all([A.waitForEvent('filechooser'), A.click('#modal [data-a=snap]')]); await ch2.setFiles(jpg); await A.waitForSelector('#modal .qc-phs .ph-th');
  await A.click('#modal .qc-cond [data-v="3 Fair"]'); await A.fill('#modal #qc-note', 'Chipped rim');
  await A.click('#modal .qf [data-a=done]'); await A.waitForSelector('#modal .qc');
  as = await assets(A); const tr2 = as.find(a => a.name === 'Trough by the dam');
  ok(tr2.pre && tr2.pre.st === 'done' && tr2.pre.a.damage === 'Chipped rim' && !tr2.todo && tr2.lat === -27.5594, 'captured where it was imported, with its photo, condition and damage');
  // the full form from the quick one keeps what was entered
  await A.click('#modal .qc-near [data-i="0"]'); await A.waitForSelector('#modal .qf');
  const nm = await A.textContent('#modal .qf h2');
  await A.click('#modal .qc-cond [data-v="2 Poor"]'); await A.click('#modal .qf [data-a=full]'); await A.waitForSelector('#modal .in-fill');
  ok(await A.$eval('#modal .in-q[data-id=cond] [data-v="2 Poor"]', b => b.classList.contains('on')), 'Full form: the whole form, with what the quick screen had (' + nm + ')');
  await A.evaluate(() => GC.closeModal());

  // ----- close-out: the change since pre-con -----
  await A.evaluate(() => { const l = GC.dilap.layer(true), lot = l.waypoints.find(w => w.k === 'lot' && w.lp === 'TST-OC01'); lot.preDone = { t: Date.now(), by: 'Test' }; lot.coStart = { t: Date.now(), by: 'Test' }; GC.renderLayer(l); });
  await A.evaluate(() => { window.__at = [151.9505, -27.5595]; });
  await A.click('#btn-camera'); await A.waitForSelector('#modal .qc');
  ok(/Close-out · \d+ assets? to close out/.test(await A.textContent('#modal .qc')), 'after the close-out starts, the sheet lists what to close out: ' + (await A.textContent('#modal .qc .sub')));
  const gi = await A.$$eval('#modal .qc-near [data-i]', bs => bs.findIndex(x => /Gate/.test(x.textContent)));
  await A.click('#modal .qc-near [data-i="' + gi + '"]'); await A.waitForSelector('#modal .qf .qc-chg');
  ok(/At pre-con: 4 Good · None/.test(await A.textContent('#modal .qf .dl-was')), 'the close-out screen shows what was recorded at pre-con');
  await A.click('#modal .qc-chg [data-v=Damaged]');
  ok(await A.isVisible('#modal .qc-why'), 'Damaged asks what changed');
  await A.click('#modal .qc-chg [data-v=Removed]'); await A.click('#modal .qf [data-a=done]'); await A.waitForSelector('#modal .qc');
  as = await assets(A); g = as.find(a => a.ty === 'gate' && a.lot === 'TST-OC01');
  ok(g.post && g.post.st === 'done' && g.post.a.change === 'Removed' && g.pre.st === 'done', 'Removed: closed out in one tap, the pre-con record untouched');
  await A.evaluate(() => GC.closeModal());

  // ----- the iPhone: the camera tab -----
  const P = await device('iPhone 13', false);
  ok(await P.evaluate(() => document.body.classList.contains('phone')) && await P.getAttribute('.pb-cam', 'aria-label') === 'Dilapidation quick capture', 'on an iPhone the camera tab is the quick capture');
  await P.click('.pb-cam'); await P.waitForSelector('#modal .qc');
  ok(await P.$eval('#modal #qc-lot', s => s.value) === 'TST-OC01', 'and opens on the lot you are in');
  await shot(P, 'qc-phone');
  await P.evaluate(() => { GC.closeModal(); GC.settings.dilap = false; GC.saveSettings(); GC.dilap.apply(); });
  const [ch3] = await Promise.all([P.waitForEvent('filechooser'), P.click('.pb-cam')]);
  ok(!!ch3 && await P.getAttribute('.pb-cam', 'aria-label') === 'Take a photo', 'with Dilapidation off it is the camera again');

  ok(errs.length === 0, 'no page errors' + (errs.length ? ' (' + errs.join('; ') + ')' : ''));
  fs.rmSync(dir, { recursive: true, force: true }); fs.unlinkSync(jpg);
  await b.close(); srv.close();
  console.log(fails ? fails + ' FAILED' : 'ALL PASS');
  process.exit(fails ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
