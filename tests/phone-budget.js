// GeoCanvas phone budget test: a big project on an emulated iPhone 13 (processor slowed 4×) must stay within set
// limits for memory, page size and speed, so new features can't quietly make phones worse again.
//
// Run from the repository folder (needs Node 18+ and Playwright's Chromium):
//   npm i --no-save playwright && npx playwright install chromium
//   node tests/phone-budget.js
// It serves the app itself on a local port (no Cloudflare tools needed; the cloud stays off) and prints PASS/FAIL
// lines and the measurements; the exit code is 1 if any limit is broken. This folder is not published with the app
// (see .assetsignore).
const { chromium, devices } = require('playwright');
const serve = require('./serve');

// ---- the limits (MB, elements, milliseconds); measured 2026-12 at about half of each
const LIMITS = {
  canvasMB: 40,       // every canvas on the page (the shared drawing surfaces, labels, CAD)
  heapMB: 260,        // JavaScript memory after the project has opened
  dom: 2500,          // page elements (map pins near the screen only; dots when zoomed out)
  openMs: 12000,      // reopening the project
  freezeMs: 1500,     // longest the screen is held up by a zoom or a pan
  estimateOff: 0.4    // the app's own memory estimate (layer options, meter) within 40 % of what was measured
};

let fails = 0;
const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) fails++; };

(async () => {
  const srv = await serve(), URL = 'http://127.0.0.1:' + srv.address().port + '/';
  const b = await chromium.launch();
  const ctx = await b.newContext(devices['iPhone 13']);
  await ctx.addInitScript(() => localStorage.setItem('gc.welcomed', '1'));
  await ctx.route(/arcgisonline|openstreetmap|opentopomap|spatial-gis|spatial-img|nominatim|google/, r => r.abort()); // no web maps: the same every run
  const p = await ctx.newPage(); const errs = []; p.on('pageerror', e => errs.push(e.message));
  await p.goto(URL); await p.waitForFunction(() => window.GC && GC.project && GC.camera, null, { timeout: 60000 });

  // ---- a big project (seeded random, the same every run)
  await p.evaluate(() => {
    let s = 7; const R = () => (s = (s * 16807) % 2147483647) / 2147483647;
    const C = [151.95, -27.56];
    const ring = (cx, cy, r, n) => { const a = []; for (let i = 0; i < n; i++) { const t = i / n * Math.PI * 2, rr = r * (0.75 + 0.25 * R()); a.push([cx + Math.cos(t) * rr, cy + Math.sin(t) * rr * 0.9]); } a.push(a[0]); return a; };
    const line = (x, y, n, st) => { const a = []; let dx = (R() - 0.5) * st, dy = (R() - 0.5) * st; for (let i = 0; i < n; i++) { x += dx + (R() - 0.5) * st * 0.4; y += dy + (R() - 0.5) * st * 0.4; a.push([x, y]); } return a; };
    const vec = (id, name, feats, extra) => GC.insertLayer(Object.assign({ id, name, kind: 'vector', visible: true, opacity: 1, locked: true, crs: 4326, format: 'GeoJSON',
      style: { color: '#1e63d6', width: 2, fillOpacity: 0.25, useFileStyle: false }, geojson: { type: 'FeatureCollection', features: feats }, created: Date.now() }, extra || {}), true);
    const parcels = []; for (let i = 0; i < 3000; i++) { const cx = C[0] + (i % 60) * 0.0022 - 0.066, cy = C[1] + Math.floor(i / 60) * 0.0022 - 0.055; parcels.push({ type: 'Feature', properties: { lotplan: (i + 1) + 'RP' + (100000 + i) }, geometry: { type: 'Polygon', coordinates: [ring(cx, cy, 0.0009, 60)] } }); }
    vec('parcels', 'Parcels', parcels, { labelField: 'lotplan' });
    const pipes = []; for (let i = 0; i < 2000; i++) pipes.push({ type: 'Feature', properties: { name: 'Pipe ' + i }, geometry: { type: 'LineString', coordinates: line(C[0] + (R() - 0.5) * 0.14, C[1] + (R() - 0.5) * 0.12, 200, 0.00008) } });
    vec('pipes', 'Pipes', pipes, { style: { color: '#e53935', width: 3, fillOpacity: 0.2, useFileStyle: false } });
    const zones = []; for (let i = 0; i < 400; i++) zones.push({ type: 'Feature', properties: { name: 'Zone ' + i }, geometry: { type: 'Polygon', coordinates: [ring(C[0] + (R() - 0.5) * 0.16, C[1] + (R() - 0.5) * 0.14, 0.004, 500)] } });
    vec('zones', 'Zones', zones, { format: 'KML', tree: [{ n: 'All zones', c: zones.map((f, i) => i) }] });
    const pins = []; for (let i = 0; i < 1200; i++) pins.push({ type: 'Feature', properties: { name: 'Valve ' + i, icon: 'http://maps.google.com/mapfiles/kml/paddle/red-circle.png' }, geometry: { type: 'Point', coordinates: [C[0] + (R() - 0.5) * 0.14, C[1] + (R() - 0.5) * 0.12] } });
    vec('pins', 'Valves', pins, { format: 'KML', tree: [{ n: 'Valves', c: pins.map((f, i) => i) }] });
    for (let k = 0; k < 5; k++) { const f = []; for (let i = 0; i < 2000; i++) f.push({ type: 'Feature', properties: { name: 'H' + k + '-' + i }, geometry: { type: 'Polygon', coordinates: [ring(C[0] + (R() - 0.5) * 0.14, C[1] + (R() - 0.5) * 0.12, 0.0006, 80)] } }); vec('hid' + k, 'Hidden ' + k, f, { visible: false }); }
    const tracks = []; for (let k = 0; k < 3; k++) tracks.push({ name: 'Track ' + k, started: 1000 + k, points: line(C[0], C[1], 5000, 0.00003).map((q, i) => [q[0], q[1], 600, 1000 + i]) });
    GC.insertLayer({ id: 'tracks', name: 'Tracks', kind: 'track', visible: true, opacity: 1, color: '#ff3d00', tracks, created: Date.now() }, true);
    const l = GC.drawingLayers()[0], items = [];
    for (let i = 0; i < 300; i++) items.push({ id: 'st' + i, type: 'stroke', ink: 'ballpoint', color: '#111', width: 3, opacity: 1, z0: 17, created: Date.now(), pts: line(C[0] + (R() - 0.5) * 0.05, C[1] + (R() - 0.5) * 0.05, 80, 0.00002).map(q => [q[0], q[1], 0.5]) });
    GC.editLayer(l.id, it => it.concat(items));
    const cl = GC.camera.layer(true); for (let i = 0; i < 120; i++) cl.waypoints.push({ lat: C[1] + (R() - 0.5) * 0.08, lon: C[0] + (R() - 0.5) * 0.08, time: Date.now() + i, taken: Date.now(), name: 'Action ' + i, cat: 'def', imp: i % 5 });
    GC.renderLayer(cl); GC.markDirty(cl.id);
    GC.map.setView([C[1], C[0]], 15, { animate: false });
    GC.saveNow();
  });
  await p.waitForTimeout(3000);

  // ---- reopen it as a phone would, and measure
  const cdp = await ctx.newCDPSession(p);
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
  const t0 = Date.now();
  await p.reload(); await p.waitForFunction(() => window.GC && GC.project && GC.project.layers.length > 10, null, { timeout: 120000 });
  await p.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));
  const openMs = Date.now() - t0;
  await p.waitForTimeout(2500);
  await p.evaluate(() => { window.__lt = []; try { new PerformanceObserver(l => l.getEntries().forEach(e => window.__lt.push([e.startTime, e.duration]))).observe({ type: 'longtask' }); } catch (e) { /* no long task timing */ } });
  const freezes = [];
  const act = async (fn, arg) => { // an action, then wait until it is fully drawn; the longest freeze meanwhile
    const s0 = await p.evaluate(() => performance.now());
    await p.evaluate(fn, arg);
    await p.waitForFunction(() => !GC.map._animatingZoom && !(GC.drawing && GC.drawing()), null, { timeout: 60000 });
    await p.waitForTimeout(150);
    freezes.push(Math.round(await p.evaluate(s => window.__lt.filter(x => x[0] >= s - 5).reduce((a, x) => Math.max(a, x[1]), 0), s0)));
  };
  await act(() => new Promise(r => { GC.map.once('moveend', () => r()); GC.map.setZoom(GC.map.getZoom() + 1); }));
  await act(() => new Promise(r => { GC.map.once('moveend', () => r()); GC.map.setZoom(GC.map.getZoom() - 2); }));
  for (let i = 0; i < 4; i++) await act(d => { GC.map.panBy(d, { animate: false }); }, i % 2 ? [-150, -80] : [150, 80]);
  await p.evaluate(() => { GC.map.setView([-27.56, 151.95], 15, { animate: false }); }); await p.waitForTimeout(1500);
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 });
  const page = await p.evaluate(() => {
    const cs = [...document.querySelectorAll('canvas')];
    return { canvasMB: cs.reduce((a, c) => a + c.width * c.height * 4, 0) / 1048576, dom: document.getElementsByTagName('*').length, estimate: GC.memEstimate ? GC.memEstimate().total : null };
  });
  await cdp.send('HeapProfiler.collectGarbage');
  const heapMB = (await cdp.send('Runtime.getHeapUsage')).usedSize / 1048576;
  const measured = heapMB + page.canvasMB, freeze = Math.max(...freezes);

  ok(page.canvasMB <= LIMITS.canvasMB, 'canvas memory ' + page.canvasMB.toFixed(1) + ' MB (limit ' + LIMITS.canvasMB + ')');
  ok(heapMB <= LIMITS.heapMB, 'JavaScript memory ' + heapMB.toFixed(0) + ' MB (limit ' + LIMITS.heapMB + ')');
  ok(page.dom <= LIMITS.dom, 'page elements ' + page.dom + ' (limit ' + LIMITS.dom + ')');
  ok(openMs <= LIMITS.openMs, 'reopening the project ' + openMs + ' ms (limit ' + LIMITS.openMs + ')');
  ok(freeze <= LIMITS.freezeMs, 'longest freeze while zooming and panning ' + freeze + ' ms (each: ' + freezes.join(', ') + '; limit ' + LIMITS.freezeMs + ')');
  ok(page.estimate != null && Math.abs(page.estimate - measured) / measured <= LIMITS.estimateOff, 'the app’s memory estimate ' + Math.round(page.estimate) + ' MB vs measured ' + Math.round(measured) + ' MB (within ' + LIMITS.estimateOff * 100 + ' %)');
  ok(errs.length === 0, 'no page errors' + (errs.length ? ': ' + errs.join(' | ') : ''));
  await b.close(); srv.close();
  console.log(fails ? fails + ' limit(s) broken.' : 'All within limits.');
  process.exit(fails ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
