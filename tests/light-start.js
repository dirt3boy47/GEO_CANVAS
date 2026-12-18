// Phones open the team workspace light (js/cloud.js phoneStart, js/panels.js lightStart): against the GeoCanvas Worker
// running locally (wrangler dev on a clean local D1). The survey manager adds reference layers and puts one on at start
// for everyone (★); a new device gets only that one on; a phone that had every layer switched on and downloaded opens
// next time with only the ★ one on, the others freed from the phone (still listed; switching one on downloads it).
// Made-up layers only.
// node tests/light-start.js [base url, default http://127.0.0.1:8787]
const { chromium, devices } = require('playwright');
const BASE = process.argv[2] || 'http://127.0.0.1:8787';
const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) process.exitCode = 1; };
(async () => {
  const b = await chromium.launch(), errs = [];
  const team = await (await fetch(BASE + '/api/teams', { method: 'POST', headers: { 'X-GC-Key': '-', 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'Light start test' }) })).json();
  const ready = p => p.waitForFunction(() => window.GC && GC.project && GC.shelf && GC.workspace && GC.cloud);
  async function device(name, role, opts) {
    const ctx = await b.newContext(opts || { viewport: { width: 1180, height: 820 } });
    await ctx.addInitScript(() => localStorage.setItem('gc.welcomed', '1'));
    await ctx.route(/arcgisonline|openstreetmap|opentopomap|spatial-gis|spatial-img|nominatim|basemap|tile/, r => r.abort());
    const p = await ctx.newPage(); p.on('pageerror', e => errs.push(name + ': ' + e.message));
    await p.goto(BASE + '/'); await ready(p);
    await p.evaluate(([code, t, name, role]) => {
      GC.settings.cloud = { key: GC.cloud.normCode(code), device: name, team: Object.assign({}, t, role ? { role } : {}) }; GC.saveSettings();
      return GC.workspace.onJoin();
    }, [team.code, team.team, name, role]);
    await p.waitForFunction(() => GC.workspace.isWs(GC.project));
    return p;
  }
  const sync = p => p.evaluate(() => GC.saveNow().then(() => GC.cloud.run(true)).then(() => GC.cloud._test.downloads()));
  const vec = (id, name, lon) => ({ id, name, kind: 'vector', visible: true, opacity: 1, crs: 4326, format: 'KML', folder: 'DESIGN CD', style: { color: '#e91e63', width: 2 }, geojson: { type: 'FeatureCollection', features: [{ type: 'Feature', properties: { name }, geometry: { type: 'LineString', coordinates: [[lon, -27.56], [lon, -27.555]] } }] }, created: Date.now() });
  const state = p => p.evaluate(() => ['cl', 'ew', 'hv', 'wm'].map(id => { const l = GC.layerById(id); return l ? id + ':' + (l.visible ? 'on' : 'off') + ':' + l.kind + (l.dl ? '+dl' : '') : id + ':none'; }).join(' '));

  // the survey manager adds four layers, all on on the PC; the centreline is on at start for everyone (★)
  const A = await device('Sam');
  await A.evaluate(ls => ls.forEach(l => GC.insertLayer(l, true)), [vec('cl', 'Pipeline centreline', 151.950), vec('ew', 'Easements', 151.951), vec('hv', 'Heritage values', 151.952), vec('wm', 'Water mains', 151.953)]);
  await A.evaluate(() => GC.shelf.setDefault(GC.layerById('cl'), true));
  await sync(A); await sync(A);
  ok(await A.evaluate(() => /On at start for everyone/.test(GC.shelf.optionsHtml(GC.layerById('cl')))), 'the ★ option reads “On at start for everyone”');

  // a new phone: only the ★ layer is on
  const P = await device('Kim', 'member', Object.assign({}, devices['iPhone 13']));
  await sync(P); await sync(P);
  ok(await P.evaluate(() => document.body.classList.contains('phone')), 'the phone is a phone');
  let s = await state(P);
  ok(/cl:on/.test(s) && /ew:off/.test(s) && /hv:off/.test(s) && /wm:off/.test(s), 'a new device: only the layer on at start is on, the others off though they were on on the PC (' + s + ')');
  // the phone user switches every layer on: all downloaded
  await P.evaluate(() => Promise.all(['ew', 'hv', 'wm'].map(id => GC.cloud.shelfLoad(GC.project, GC.layerById(id)).then(l => { l.visible = true; l.picked = true; }))).then(() => { GC.applyLayerState(); GC.refreshLayers(); return GC.saveNow(); }));
  await sync(P);
  s = await state(P);
  ok(/cl:on:vector/.test(s) && /ew:on:vector/.test(s) && /hv:on:vector/.test(s) && /wm:on:vector/.test(s), 'the phone switched every layer on: every one downloaded (' + s + ')');
  // the app is closed and opened again (as after a crash)
  await P.reload(); await ready(P);
  await P.waitForFunction(() => GC.workspace.isWs(GC.project));
  s = await state(P);
  ok(/cl:on:vector/.test(s) && /ew:off:stub\+dl/.test(s) && /hv:off:stub\+dl/.test(s) && /wm:off:stub\+dl/.test(s), 'opened again: only the ★ layer on; the others off and freed from the phone, still listed (' + s + ')');
  ok(await P.evaluate(() => GC.project.layers.filter(l => l.geojson).length === 1 + GC.project.layers.filter(l => l.geojson && !GC.cloud.SHELF[l.kind]).length), 'only one reference layer’s data is in memory');
  await P.waitForFunction(() => /Light start: 3 layers are off/.test(document.getElementById('toasts').textContent), null, { timeout: 5000 }).then(() => ok(true, 'it says so: “Light start: 3 layers are off…”'), () => ok(false, 'the light start toast'));
  ok(await P.evaluate(() => ['Easements', 'Heritage values', 'Water mains', 'Pipeline centreline'].every(n => [...document.querySelectorAll('#layer-list .lname')].some(e => e.textContent.indexOf(n) >= 0) || GC.project.layers.some(l => l.name === n && l.folder))), 'every layer still in the library');
  // switching one on downloads it again
  await P.evaluate(() => GC.cloud.shelfLoad(GC.project, GC.layerById('hv')).then(l => { l.visible = true; l.picked = true; GC.applyLayerState(); GC.refreshLayers(); }));
  s = await state(P);
  ok(/hv:on:vector/.test(s), 'switch one on: it downloads again (' + s + ')');
  await sync(P);
  // the PC (not a phone) keeps its layers as they were
  await A.reload(); await ready(A); await A.waitForFunction(() => GC.workspace.isWs(GC.project));
  s = await state(A);
  ok(/cl:on:vector/.test(s) && /ew:on:vector/.test(s) && /hv:on:vector/.test(s) && /wm:on:vector/.test(s), 'a computer opens with its layers as they were (' + s + ')');

  ok(!errs.length, 'no page errors' + (errs.length ? ': ' + errs.join(' | ') : ''));
  await b.close();
})().catch(e => { console.error(e); process.exit(1); });
