// GeoCanvas terrain and sections, on an emulated iPad and iPhone.
// A LandXML design surface (TIN) imports as a terrain layer; tapping it lists the design RL and QLD LiDAR there; every
// card shows the ground RL; a line's long section has both levels, the water main that crosses it, the hitline readout
// and a map cursor; Measure on the graph gives the grade; cross-sections step along; CSV and an A3 PDF export;
// Add › Terrain from QLD LiDAR downloads a DEM of the view that then answers ground levels offline; a CAD alignment.
// QLD LiDAR is the real service (Elevation/QldDem), fetched with curl: checks that need it are skipped without internet.
//   node tests/terrain.js [outDir]     (NODE_PATH=/opt/node-tools/node_modules; writes screenshots and the PDF to outDir)
const { chromium, devices } = require('playwright');
const fs = require('fs'), path = require('path'), os = require('os'), { execFile } = require('child_process');
const serve = require('./serve');
let fails = 0;
const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) fails++; };
const out = process.argv[2];
const shot = async (p, n) => { if (out) await p.screenshot({ path: path.join(out, n + '.png') }); };

// QLD LiDAR through curl (the browser here has no route to the internet)
const LIDAR = /spatial-img\.information\.qld\.gov\.au\/arcgis\/rest\/services\/Elevation\//;
let live = null;
let nreq = 0;
function curl(method, url, body) { // asynchronous, so the browser is never held up waiting for it
  return new Promise(res => {
    const tmp = path.join(os.tmpdir(), 'gc-lidar-' + process.pid + '-' + (nreq++)), hdr = tmp + '.h';
    const args = ['-s', '-m', '90', '-X', method, '-D', hdr, '-o', tmp, url];
    if (body != null) args.push('-H', 'Content-Type: application/x-www-form-urlencoded', '--data-binary', body);
    execFile('curl', args, err => {
      if (err) return res(null);
      const h = fs.readFileSync(hdr, 'utf8').split(/\r?\n\r?\n/).filter(Boolean).pop(), st = +(/HTTP\/\S+ (\d+)/.exec(h) || [0, 0])[1], ct = (/content-type:\s*([^\r\n]+)/i.exec(h) || [0, 'application/octet-stream'])[1];
      const r = { status: st, ct, body: fs.readFileSync(tmp) }; fs.unlink(tmp, () => {}); fs.unlink(hdr, () => {}); res(r);
    });
  });
}
async function routeLidar(ctx, log) {
  await ctx.route(LIDAR, async r => {
    const q = r.request(), res = await curl(q.method(), q.url(), q.method() === 'POST' ? q.postData() : null);
    if (!res) { live = false; return r.abort(); }
    live = live !== false; log.push(q.url().split('/ImageServer/')[1].split('?')[0]);
    await r.fulfill({ status: res.status, headers: { 'content-type': res.ct, 'access-control-allow-origin': '*' }, body: res.body });
  });
  await ctx.route(/arcgisonline|openstreetmap|opentopomap|spatial-gis|spatial-img\.information\.qld\.gov\.au\/arcgis\/rest\/services\/(?!Elevation)|nominatim|google/, r => r.abort());
}

// a design surface: a known plane, so the RL at any point is exact
const PLANE = { z0: 630, gx: 0.02, gy: -0.01 }; // RL = z0 + gx·(E − E0) + gy·(N − N0)
function landxml(E0, N0, opt) {
  const pts = [], faces = [], n = 21, s = 15; let id = 1;
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) { const E = E0 + (i - 10) * s, N = N0 + (j - 10) * s; pts.push(`<P id="${id++}">${N.toFixed(3)} ${E.toFixed(3)} ${(PLANE.z0 + PLANE.gx * (E - E0) + PLANE.gy * (N - N0)).toFixed(3)}</P>`); }
  for (let j = 0; j < n - 1; j++) for (let i = 0; i < n - 1; i++) { const a = j * n + i + 1, b = a + 1, c = a + n, d = c + 1; faces.push(`<F>${a} ${b} ${d}</F>`, `<F${i === 0 && j === 0 ? ' i="1"' : ''}>${a} ${d} ${c}</F>`); }
  return `<?xml version="1.0"?>\n<LandXML xmlns="http://www.landxml.org/schema/LandXML-1.2" version="1.2">${opt.epsg ? `<CoordinateSystem epsgCode="${opt.epsg}" horizontalCoordinateSystemName="GDA2020 / MGA zone 56"/>` : ''}<Units><Metric linearUnit="meter"/></Units>` +
    `<Surfaces><Surface name="${opt.name}"><Definition surfType="TIN"><Pnts>${pts.join('')}</Pnts><Faces>${faces.join('')}</Faces></Definition></Surface></Surfaces></LandXML>`;
}

(async () => {
  const srv = await serve(), URL = 'http://127.0.0.1:' + srv.address().port + '/';
  const b = await chromium.launch();
  const C = [-27.4600, 151.9500]; // Highfields, Toowoomba (Toowoomba 2015 LiDAR, 1 m)

  // ---------------- iPad ----------------
  {
    const dev = 'iPad Pro 11 landscape';
    const ctx = await b.newContext({ ...devices[dev], acceptDownloads: true });
    await ctx.addInitScript(() => { if (!localStorage.getItem('gc.settings')) localStorage.setItem('gc.settings', JSON.stringify({ advanced: true })); localStorage.setItem('gc.welcomed', '1'); localStorage.setItem('gc.layout', 'tablet'); });
    const log = []; await routeLidar(ctx, log);
    const p = await ctx.newPage(); const errs = []; p.on('pageerror', e => errs.push(e.message));
    await p.goto(URL); await p.waitForFunction(() => window.GC && GC.project && GC.terrain && GC.section, null, { timeout: 60000 });
    await p.evaluate(c => { GC.map.setView(c, 17, { animate: false }); window.saved = []; GC.saveBlob = (blob, name) => window.saved.push({ blob, name }); }, C);
    const EN = await p.evaluate(c => Geo.fromWGS84(7856, [c[1], c[0]]), C);

    // a LandXML design surface with its EPSG code
    await p.evaluate(x => GC.importFiles([new File([x], 'Design FSL.xml', { type: 'text/xml' })]), landxml(EN[0], EN[1], { epsg: 7856, name: 'Design FSL' }));
    await p.waitForFunction(() => GC.project.layers.some(l => l.dem && l.dem.type === 'tin'), null, { timeout: 120000 });
    const t = await p.evaluate(() => { const l = GC.project.layers.find(l => l.dem); return { name: l.name, kind: GC.kindLabel(l), count: GC.layerCount(l), dem: l.dem, src: l.hasSources, img: (l.dataURL || '').length, row: !!document.querySelector('#layer-list') && document.querySelector('#layer-list').textContent }; });
    ok(t.dem.type === 'tin' && t.dem.crs === 7856 && t.dem.surface === 'Design FSL' && t.dem.n === 441, dev + ': LandXML surface imports as a terrain layer (TIN, 441 points, EPSG 7856 from the file)');
    ok(t.kind === 'Terrain' && /^RL 6\d\d–6\d\d m/.test(t.count) && t.src && t.img > 1000, dev + ': listed as Terrain with its RL range, drawn as colour relief, source file kept for sync (' + t.count + ')');
    ok(/Design FSL/.test(t.row), dev + ': in the layer list');

    // heights: the TIN gives the exact plane; outside it nothing; the invisible face is a hole
    const h = await p.evaluate(e => {
      const at = (dE, dN) => { const ll = Geo.toWGS84(7856, [e[0] + dE, e[1] + dN]); return GC.terrain.heightsAt(ll[0], ll[1], { lidar: false }).then(r => r[0] ? r[0].z : null); };
      return Promise.all([at(12.3, -40.7), at(-80, 95), at(400, 0), at(-148, -148)]);
    }, EN);
    const plane = (dE, dN) => PLANE.z0 + PLANE.gx * dE + PLANE.gy * dN;
    ok(Math.abs(h[0] - plane(12.3, -40.7)) < 0.002 && Math.abs(h[1] - plane(-80, 95)) < 0.002, dev + ': TIN heights are exact (' + h[0].toFixed(3) + ', ' + h[1].toFixed(3) + ')');
    ok(h[2] === null && h[3] === null, dev + ': no height outside the surface or in an invisible face');

    // tap the surface: its card lists the design RL and QLD LiDAR
    await p.evaluate(c => GC.map.setView(c, 18, { animate: false }), C);
    const mb = await p.locator('#map').boundingBox();
    await p.mouse.click(mb.x + mb.width / 2, mb.y + mb.height / 2);
    await p.waitForSelector('.gc-card .gb-table', { timeout: 120000 });
    await p.waitForTimeout(300);
    const card = await p.textContent('.gc-card');
    const tapLL = await p.evaluate(() => { const c = GC.map.getCenter(); return Geo.fromWGS84(7856, [c.lng, c.lat]); });
    const want = plane(tapLL[0] - EN[0], tapLL[1] - EN[1]);
    const dz = +((/Design FSL\s*RL ([\d.]+)/.exec(card) || [])[1]);
    ok(/Terrain · LandXML surface/.test(card) && Math.abs(dz - want) < 0.05, dev + ': tapping the surface: a Terrain card with its RL (' + dz + ', expected ' + want.toFixed(2) + ')');
    const lidarRl = +((/QLD LiDAR[^R]*RL ([\d.]+)/.exec(card) || [])[1]);
    if (live) {
      ok(lidarRl > 550 && lidarRl < 750 && /Toowoomba 2015 · 1 m/.test(card), dev + ': and QLD LiDAR there (' + lidarRl + ' m, Toowoomba 2015 · 1 m)');
      ok(/m (above|below) QLD LiDAR/.test(card), dev + ': and how far the design is above or below the ground');
    } else console.log('SKIP QLD LiDAR checks: no internet');
    await shot(p, 'terrain-card');
    await p.keyboard.press('Escape'); await p.evaluate(() => GC.closeInspector());

    // a water main and an alignment that it crosses; any card shows the ground RL
    await p.evaluate(e => {
      const ll = (dE, dN) => Geo.toWGS84(7856, [e[0] + dE, e[1] + dN]);
      const v = (id, name, feats, color) => { const l = { id, name, kind: 'vector', visible: true, opacity: 1, locked: true, style: { color, width: 3 }, geojson: { type: 'FeatureCollection', features: feats } }; GC.insertLayer(l); GC.renderLayer(l); };
      v('al', 'Alignment', [{ type: 'Feature', properties: { name: 'MC01 alignment' }, geometry: { type: 'LineString', coordinates: [ll(-140, -20), ll(0, -20), ll(140, 60)] } }], '#e91e63');
      v('wm', 'Water mains', [{ type: 'Feature', properties: { name: 'DN150 water main' }, geometry: { type: 'LineString', coordinates: [ll(-40, -120), ll(-40, 120)] } }], '#03a9f4');
      GC.applyLayerState(); GC.refreshLayers();
    }, EN);
    const wmPt = await p.evaluate(e => { const q = Geo.toWGS84(7856, [e[0] - 40, e[1] + 90]); const c = GC.map.latLngToContainerPoint([q[1], q[0]]); return [c.x, c.y]; }, EN);
    await p.evaluate(pt => { const cp = L.point(pt[0], pt[1]); GC.pickAt({ containerPoint: cp, layerPoint: GC.map.containerPointToLayerPoint(cp), latlng: GC.map.containerPointToLatLng(cp) }); }, wmPt); // the map's tap
    await p.waitForSelector('.gc-card', { timeout: 10000 });
    if (live) { await p.waitForSelector('.gc-card .gc-rl:not([hidden])', { timeout: 120000 }); ok(/RL 6\d\d\.\d\d m\s*ground · Design FSL/.test(await p.textContent('.gc-card .gc-rl')), dev + ': a feature’s card shows the ground RL there (top terrain layer first)'); }
    else { await p.waitForSelector('.gc-card .gc-rl:not([hidden])', { timeout: 120000 }); ok(/ground · Design FSL/.test(await p.textContent('.gc-card .gc-rl')), dev + ': a feature’s card shows the ground RL there'); }
    // its More has Long section (next to Parcels along)
    await p.click('.gc-card [data-a=more]');
    ok(/Long section/.test(await p.textContent('.gc-card')), dev + ': a line’s More has Long section');
    await p.evaluate(() => GC.closeInspector());

    // the alignment's long section
    await p.evaluate(() => { const f = GC.layerById('al').geojson.features[0]; GC.section.forLine('MC01 alignment', f.geometry); });
    await p.waitForFunction(() => { const s = GC.section._test.state(); return s && s.prof; }, null, { timeout: 60000 });
    await p.waitForTimeout(300);
    const st = await p.evaluate(() => { const s = GC.section._test.state(); return { len: s.prof.len, n: s.prof.pts.length, series: s.prof.series.map(x => x.name), cross: s.cross.map(c => [c.name, +c.ch.toFixed(2)]), head: document.querySelector('#section .sec-t').textContent, vis: !document.getElementById('section').hidden }; });
    const L1 = 140 + Math.hypot(140, 80);
    ok(st.vis && /Long section · MC01 alignment/.test(st.head) && /CH 0\+000 to CH 0\+30\d/.test(st.head) && Math.abs(st.len - L1) < 0.6, dev + ': Long section opens under the map: CH 0+000 to the end, ' + st.len.toFixed(1) + ' m (' + st.n + ' points)');
    ok(st.series[0] === 'Design FSL' && (!live || /^QLD LiDAR/.test(st.series[1])), dev + ': levels from the design surface' + (live ? ' and QLD LiDAR' : '') + ' (' + st.series.join(' | ') + ')');
    console.log(JSON.stringify(st.cross)); ok(st.cross.length === 1 && st.cross[0][0] === 'DN150 water main' && Math.abs(st.cross[0][1] - 100) < 0.3, dev + ': the water main is marked where it crosses: CH ' + (st.cross[0] || [])[1]);
    // the hitline: drag along the graph
    const cvb = await p.locator('#section canvas').boundingBox();
    const fr = await p.evaluate(() => { const f = GC.section._test.state().frame; return { l: f.M.l, pw: f.pw, t: f.M.t, ph: f.ph }; });
    const xAt = ch => cvb.x + fr.l + ch / L1 * fr.pw;
    await p.mouse.move(xAt(100), cvb.y + fr.t + fr.ph / 2);
    await p.waitForTimeout(100);
    const rd = await p.textContent('#section .sec-read');
    ok(/CH 0\+100\.\d/.test(rd) && /Design FSL [\d.]+/.test(rd) && /Crosses: DN150 water main/.test(rd), dev + ': the hitline reads the chainage, every level and the line that crosses there');
    if (live) ok(/Δ [+−][\d.]+/.test(rd), dev + ': and the difference between the two levels');
    ok(await p.evaluate(() => { let n = 0; GC.map.eachLayer(l => { if (l instanceof L.CircleMarker && l.options.fillColor === '#202124') n++; }); return n === 1; }), dev + ': a cursor on the map follows the hitline');
    await shot(p, 'long-section');
    // Measure: two points of the graph
    await p.click('#section [data-a=meas]');
    const yAt = async ch => p.evaluate(c => { const s = GC.section._test.state(), f = s.frame, d = f.d, ser = d.series[0]; let i = 0; while (i < d.ch.length - 1 && d.ch[i + 1] < c) i++; return f.Y(ser.z[i]); }, ch);
    await p.mouse.click(xAt(20), cvb.y + await yAt(20)); await p.mouse.click(xAt(120), cvb.y + await yAt(120));
    const mt = await p.textContent('#section .sec-read'), ms = await p.evaluate(() => GC.section._test.state().meas);
    const g = (ms[1][1] - ms[0][1]) / (ms[1][0] - ms[0][0]) * 100;
    ok(/Measured along (9\d|10\d)\.\d\d m · ΔRL [+−][\d.]+ m · grade [+−][\d.]+ %/.test(mt) && Math.abs(ms[0][1] - plane(-120, -20)) < 0.15 && Math.abs(g - 2) < 0.3, dev + ': Measure snaps to the design line: grade ' + g.toFixed(2) + ' % (the surface rises 2 % along the first straight)');
    await p.click('#section [data-a=meas]');
    // export CSV and PDF
    await p.click('#section [data-a=exp]'); await p.click('#section [data-a=csv]');
    const csv = await p.evaluate(() => window.saved[0].blob.text().then(t => ({ name: window.saved[0].name, t })));
    const rows = csv.t.replace(/^﻿/, '').split('\r\n');
    ok(/^Long section MC01 alignment\.csv$/.test(csv.name) && /^Chainage \(m\),Easting \(MGA56\),Northing \(MGA56\),Latitude,Longitude,RL Design FSL/.test(rows[0]) && rows.length > st.n && /Lines crossing/.test(csv.t), dev + ': CSV: chainage, MGA, lat/long and every level, then the crossings (' + rows.length + ' rows)');
    await p.click('#section [data-a=exp]'); await p.click('#section [data-a=pdf]');
    await p.waitForFunction(() => window.saved.length === 2, null, { timeout: 120000 });
    const pdf = await p.evaluate(() => window.saved[1].blob.arrayBuffer().then(b => ({ name: window.saved[1].name, t: Array.from(new Uint8Array(b)).map(c => String.fromCharCode(c)).join('') })));
    ok(/\.pdf$/.test(pdf.name) && /MediaBox \[0 0 1190\.55 841\.89\]/.test(pdf.t) && /Long section \\267 MC01 alignment/.test(pdf.t) && /DN150 water main CH 0\+100/.test(pdf.t), dev + ': PDF: an A3 sheet with the graph, title block and the crossings');
    if (out) fs.writeFileSync(path.join(out, 'long-section.pdf'), Buffer.from(pdf.t, 'latin1'));
    // cross-sections at the hitline, stepping along
    await p.mouse.move(xAt(100), cvb.y + fr.t + 10); await p.waitForTimeout(50);
    await p.click('#section [data-a=xs]');
    await p.waitForFunction(() => { const s = GC.section._test.state(); return s.mode === 'xs' && s.xd; }, null, { timeout: 120000 });
    const xs = await p.evaluate(() => { const s = GC.section._test.state(); return { head: document.querySelector('#section .sec-t').textContent, ch0: s.xd.ch[0], ch1: s.xd.ch[s.xd.ch.length - 1], ser: s.xd.series.length, back: !document.querySelector('#section [data-a=back]').hidden }; });
    console.log(JSON.stringify(xs)); ok(/Cross-section at CH 0\+10\d\.\d · MC01 alignment/.test(xs.head) && /±20 m, looking ahead/.test(xs.head) && Math.abs(xs.ch0 + 20) < 0.1 && Math.abs(xs.ch1 - 20) < 0.1 && xs.ser >= 1 && xs.back, dev + ': Cross-section at the hitline: ±20 m, left to right, with ‹ Long section');
    await shot(p, 'cross-section');
    await p.click('#section [data-a=next]');
    await p.waitForFunction(() => /CH 0\+120/.test(document.querySelector('#section .sec-t').textContent), null, { timeout: 120000 });
    ok(true, dev + ': ▶ steps to the next cross-section (CH 0+120)');
    await p.click('#section [data-a=back]');
    ok(/Long section/.test(await p.textContent('#section .sec-t')), dev + ': ‹ Long section goes back');
    // options: start chainage and reverse
    await p.click('#section [data-a=opts]');
    await p.fill('#so-ch', '12+500'); await p.dispatchEvent('#so-ch', 'change');
    ok(/CH 12\+500 to CH 12\+80\d/.test(await p.textContent('#section .sec-t')), dev + ': Options › Start chainage 12+500 renumbers the section');
    await p.click('#section [data-a=close]');
    ok(await p.evaluate(() => document.getElementById('section').hidden && !GC.section.isOpen()), dev + ': × closes it');

    // the measure tool's Long section
    await p.evaluate(e => { GC.measure.open(); [[-60, 0], [60, 0]].forEach(d => { const q = Geo.toWGS84(7856, [e[0] + d[0], e[1] + d[1]]); GC.measure.click({ latlng: L.latLng(q[1], q[0]) }); }); }, EN);
    ok(!(await p.$eval('#ms-section', b => b.hidden || b.disabled)), dev + ': Measure has Long section');
    await p.click('#ms-section');
    await p.waitForFunction(() => { const s = GC.section._test.state(); return s && s.prof && /measured line/.test(s.name); }, null, { timeout: 120000 });
    ok(true, dev + ': and it opens the measured line’s long section');
    await p.evaluate(() => GC.section.close());

    // Add › Terrain from QLD LiDAR: a DEM of the view
    if (live) {
      await p.evaluate(c => GC.map.setView(c, 17, { animate: false }), C);
      await p.click('#btn-add'); await p.click('#am-terrain');
      await p.waitForSelector('#modal #tl-res');
      const opts = await p.$$eval('#tl-res option', o => o.map(x => x.textContent));
      ok(/^1 m grid · [\d,]+ × [\d,]+ heights · about \d+ MB$/.test(opts[0]), dev + ': Add › Terrain from QLD LiDAR offers grids for the view (' + opts[0] + ')');
      await p.selectOption('#tl-res', '5');
      await p.click('#modal [data-a=ok]');
      await p.waitForFunction(() => GC.project.layers.some(l => l.dem && l.dem.type === 'grid'), null, { timeout: 90000 });
      const dl = await p.evaluate(() => { const l = GC.project.layers.find(l => l.dem && l.dem.type === 'grid'); return { name: l.name, dem: l.dem, kind: GC.kindLabel(l), src: l.sourceNames }; });
      ok(dl.dem.crs === 7856 && dl.dem.res === 5 && dl.kind === 'Terrain' && /QLD LiDAR terrain 5 m/.test(dl.name) && dl.dem.min > 400 && dl.dem.max < 800, dev + ': it imports as a terrain DEM: MGA56, 5 m, RL ' + dl.dem.min + '–' + dl.dem.max + ' m');
      // the DEM answers without the service: switch the design surface off and go offline
      const n0 = log.length;
      const hz = await p.evaluate(c => { GC.layerById(GC.project.layers.find(l => l.dem && l.dem.type === 'tin').id).visible = false; return GC.terrain.heightsAt(c[1] + 0.0003, c[0] - 0.0002, { lidar: false }).then(r => r.map(x => [x.name, x.z])); }, C);
      const lz = await p.evaluate(c => GC.terrain.heightsAt(c[1] + 0.0003, c[0] - 0.0002).then(r => r.find(x => /^QLD LiDAR/.test(x.name)).z), C);
      ok(hz.length === 1 && /QLD LiDAR terrain 5 m/.test(hz[0][0]) && Math.abs(hz[0][1] - lz) < 1.0, dev + ': its ground level matches the live LiDAR (' + hz[0][1].toFixed(2) + ' vs ' + lz.toFixed(2) + ') without asking the service (' + (log.length - n0) + ' request for the live check)');
    } else console.log('SKIP Terrain from QLD LiDAR: no internet');

    // a CAD alignment (DXF in MGA): Long section of the alignment…
    const dxf = await p.evaluate(e => {
      const L = (a, b, ly) => `0\nLINE\n8\n${ly}\n10\n${a[0]}\n20\n${a[1]}\n11\n${b[0]}\n21\n${b[1]}\n`;
      return `0\nSECTION\n2\nENTITIES\n${L([e[0] - 100, e[1] + 30], [e[0], e[1] + 30], 'C-ALIGN')}${L([e[0], e[1] + 30], [e[0] + 100, e[1] + 50], 'C-ALIGN')}${L([e[0] - 100, e[1] - 60], [e[0] + 100, e[1] - 60], 'C-KERB')}0\nENDSEC\n0\nEOF\n`;
    }, EN);
    await p.evaluate(x => { GC.importFiles([new File([x], 'MGA56 alignment.dxf')]); }, dxf); // it asks for the zone
    const zoneBtn = await p.waitForSelector('#modal [data-a=ok], #modal .primary', { timeout: 15000 }).catch(() => null);
    if (zoneBtn) await zoneBtn.click();
    await p.waitForFunction(() => GC.project.layers.some(l => l.kind === 'cad'), null, { timeout: 120000 });
    await p.evaluate(() => GC.layerOptions(GC.project.layers.find(l => l.kind === 'cad')));
    ok(!!(await p.$('#modal [data-a=lsec]')), dev + ': a CAD drawing’s options have Long section of the alignment…');
    await p.click('#modal [data-a=lsec]');
    await p.waitForSelector('#modal .pa-dxf');
    const ticked = await p.$$eval('#modal .pa-dxf input', i => i.map(x => [x.closest('label').textContent, x.checked]));
    ok(ticked.length === 2 && ticked.find(x => /C-ALIGN/.test(x[0]))[1] && !ticked.find(x => /C-KERB/.test(x[0]))[1], dev + ': its alignment layer is ticked for you (C-ALIGN, not C-KERB)');
    await p.fill('#se-ch', '2+000'); await p.click('#modal [data-a=ok]');
    await p.waitForFunction(() => { const s = GC.section._test.state(); return s && s.prof && s.startCh === 2000; }, null, { timeout: 120000 }).catch(e => { console.log('state', JSON.stringify(errs), p.evaluate(() => { const s = GC.section._test.state(); return s && [s.name, s.startCh, !!s.prof]; })); throw e; });
    const cs = await p.evaluate(() => { const s = GC.section._test.state(); return { len: s.prof.len, head: document.querySelector('#section .sec-t').textContent }; });
    ok(Math.abs(cs.len - (100 + Math.hypot(100, 20))) < 0.5 && /CH 2\+000 to CH 2\+20\d/.test(cs.head), dev + ': the two pieces are joined into one alignment from CH 2+000 (' + cs.len.toFixed(1) + ' m)');
    await p.evaluate(() => GC.section.close());
    ok(!errs.length, dev + ': no page errors' + (errs.length ? ': ' + errs.join(' | ') : ''));
    await ctx.close();
  }

  // ---------------- iPhone ----------------
  {
    const dev = 'iPhone 15 Pro';
    const ctx = await b.newContext({ ...devices[dev] });
    await ctx.addInitScript(() => { if (!localStorage.getItem('gc.settings')) localStorage.setItem('gc.settings', JSON.stringify({ advanced: true })); localStorage.setItem('gc.welcomed', '1'); });
    const log = []; await routeLidar(ctx, log);
    const p = await ctx.newPage(); const errs = []; p.on('pageerror', e => errs.push(e.message));
    await p.goto(URL); await p.waitForFunction(() => window.GC && GC.project && GC.terrain && GC.section, null, { timeout: 60000 });
    await p.evaluate(c => GC.map.setView(c, 17, { animate: false }), C);
    const EN = await p.evaluate(c => Geo.fromWGS84(7856, [c[1], c[0]]), C);
    await p.evaluate(x => { GC.importFiles([new File([x], 'Design.xml')]); }, landxml(EN[0], EN[1], { name: 'Design FSL' })); // it asks for the coordinate system
    await p.waitForSelector('#modal #crs-sel', { timeout: 15000 });
    ok(/does not give an EPSG code/.test(await p.textContent('#modal')), dev + ': a LandXML file without its coordinate system asks for it');
    await p.selectOption('#crs-sel', '7856'); await p.click('#modal [data-a=ok]');
    await p.waitForFunction(() => GC.project.layers.some(l => l.dem), null, { timeout: 120000 });
    await p.evaluate(e => { const a = Geo.toWGS84(7856, [e[0] - 140, e[1]]), b = Geo.toWGS84(7856, [e[0] + 140, e[1] + 40]); GC.section.open('Trench run', [a, b]); }, EN);
    await p.waitForFunction(() => { const s = GC.section._test.state(); return s && s.prof; }, null, { timeout: 60000 });
    await p.waitForTimeout(300);
    const box = await p.locator('#section').boundingBox(), vp = p.viewportSize(), bar = await p.locator('#phone-bar').boundingBox();
    const btns = await p.$$eval('#section .sec-btns > *:not([hidden])', bs => bs.map(b => { const r = b.getBoundingClientRect(); return [r.left, r.right]; }));
    ok(box.x >= 0 && box.x + box.width <= vp.width && box.y + box.height <= bar.y + 1 && box.height > 220, dev + ': the section sits above the tab bar, full width (' + Math.round(box.width) + ' × ' + Math.round(box.height) + ')');
    ok(btns.every(r => r[0] >= 0 && r[1] <= vp.width), dev + ': its buttons fit the screen');
    const cvb = await p.locator('#section canvas').boundingBox();
    await p.touchscreen.tap(cvb.x + cvb.width * 0.5, cvb.y + cvb.height * 0.5);
    await p.waitForTimeout(100);
    ok(/CH 0\+1\d\d\.\d/.test(await p.textContent('#section .sec-read')), dev + ': a finger on the graph moves the hitline');
    await shot(p, 'phone-section');
    ok(!errs.length, dev + ': no page errors' + (errs.length ? ': ' + errs.join(' | ') : ''));
    await ctx.close();
  }

  await b.close(); srv.close();
  console.log(fails ? fails + ' FAILED' : 'ALL PASS');
  process.exit(fails ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
