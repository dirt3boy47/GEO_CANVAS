// Cloud sync that one big or failing item cannot hold up (js/cloud.js, worker/index.js), with two devices in one team,
// against the GeoCanvas Worker running locally (wrangler dev on a clean local D1, R2 simulated).
//  - small changes are saved before a big layer's data, which goes up in the next round;
//  - a big layer whose upload fails: everything else is saved and reaches the other device; the layer follows once it uploads;
//  - a layer that cannot be downloaded: the rest comes in, this device's own changes still go up, and the cloud keeps the layer;
//  - large uploads stream into R2 and come back intact.
// node tests/sync.js [base url, default http://127.0.0.1:8787]
const { chromium } = require('playwright');
const BASE = process.argv[2] || 'http://127.0.0.1:8787';
let fails = 0;
const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) fails++; };
(async () => {
  const b = await chromium.launch(), errs = [];
  const team = await (await fetch(BASE + '/api/teams', { method: 'POST', headers: { 'X-GC-Key': '-', 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'Sync test' }) })).json();
  async function device(name) {
    const ctx = await b.newContext({ viewport: { width: 1180, height: 820 } });
    await ctx.addInitScript(() => localStorage.setItem('gc.welcomed', '1'));
    await ctx.route(/arcgisonline|openstreetmap|opentopomap|spatial-gis|spatial-img|nominatim|basemap|tile/, r => r.abort());
    const p = await ctx.newPage(); p.on('pageerror', e => errs.push(name + ': ' + e.message));
    await p.goto(BASE + '/'); await p.waitForFunction(() => window.GC && GC.project && GC.cloud && GC.cloud._test);
    await p.evaluate(([code, t, name]) => { GC.cloud._test.manual(true); GC.settings.cloud = { key: GC.cloud.normCode(code), device: name, team: t }; GC.saveSettings(); }, [team.code, team.team, name]);
    return { p, ctx };
  }
  const sync = p => p.evaluate(() => GC.saveNow().then(() => GC.cloud.run(true)).then(() => GC.cloud._test.idle()).then(() => GC.cloud.describe()));
  const layers = p => p.evaluate(() => GC.project.layers.map(l => l.name + (l.geojson ? ' (' + l.geojson.features.length + ')' : l.items ? ' [' + l.items.length + ']' : '')));
  const big = (name, n) => ({ id: name.replace(/\W/g, ''), name, kind: 'vector', visible: true, opacity: 1, locked: true, crs: 4326, format: 'KML', style: { color: '#e91e63', width: 2 },
    geojson: { type: 'FeatureCollection', features: Array.from({ length: n }, (_, i) => ({ type: 'Feature', properties: { name: name + ' ' + i, note: 'x'.repeat(200) }, geometry: { type: 'LineString', coordinates: [[151.95 + i * 1e-5, -27.56], [151.95 + i * 1e-5, -27.559]] } })) } });
  const note = (p, text) => p.evaluate(t => { const d = GC.drawingLayers()[0]; GC.editLayer(d.id, items => items.concat([{ id: 'n' + Date.now() + Math.random().toString(36).slice(2, 6), type: 'text', at: [-27.56, 151.95], text: t, size: 16, color: '#f00', opacity: 1, z0: 16, created: Date.now() }])); }, text);
  const notes = p => p.evaluate(() => GC.drawingLayers()[0].items.filter(i => i.type === 'text').map(i => i.text).sort().join(','));

  // ----- device A: a project with a note and a small layer; a big GIS layer whose upload fails -----
  const A = await device('PC');
  await A.p.evaluate(() => { const p = GC.newProject('Sync job'); return Store.saveProject(p, null).then(() => GC.openProject(p)); });
  await note(A.p, 'one');
  await A.p.evaluate(b => { GC.insertLayer(b); }, big('Permits small', 3));
  let st = await sync(A.p);
  ok(st.short === 'Uploading…', 'A: a new GIS layer: its details are saved first, its data goes up next round (' + st.short + ')');
  st = await sync(A.p);
  ok(st.cls === 'ok', 'A: then everything is saved (' + st.short + ')');
  const pid = await A.p.evaluate(() => GC.project.id);
  let failBig = true;
  await A.ctx.route('**/api/projects/*/blobs/*', r => (failBig && r.request().method() === 'PUT' && (r.request().postData() || '').length > 1000000)
    ? r.fulfill({ status: 500, contentType: 'application/json', body: '{"error":"Server error: simulated"}' }) : r.continue());
  await A.p.evaluate(b => { GC.insertLayer(b); }, big('CD DBYD Utilities', 6000));
  await note(A.p, 'two');
  st = await sync(A.p);
  ok(st.short === 'Uploading…' && /CD DBYD Utilities/.test(st.long), 'A: the note is saved first; the big layer is still uploading (' + st.short + ': ' + st.long + ')');
  st = await sync(A.p);
  ok(st.short === 'Partly saved' && /CD DBYD Utilities.*did not upload \(Server error: simulated\)/.test(st.long), 'A: the big layer’s upload fails, the rest stays saved (' + st.long + ')');

  // ----- device B gets everything else -----
  const B = await device('iPad');
  await B.p.evaluate(id => GC.cloud.download(id).then(q => GC.openProject(q)), pid);
  let lb = await layers(B.p);
  ok(lb.some(x => /^Permits small \(3\)/.test(x)) && !lb.some(x => /CD DBYD/.test(x)) && (await notes(B.p)) === 'one,two', 'B: has the small layer and both notes, not the big layer yet (' + lb.join(' | ') + ')');

  // ----- the upload works again: the big layer follows -----
  failBig = false;
  await A.p.evaluate(() => GC.cloud._test.clearFails());
  st = await sync(A.p);
  ok(/In cloud|Saved/.test(st.short) || st.cls === 'ok', 'A: once it uploads, everything is saved (' + st.short + ')');
  await sync(B.p);
  lb = await layers(B.p);
  ok(lb.some(x => /^CD DBYD Utilities \(6000\)/.test(x)), 'B: the big layer arrives, all 6000 features (' + lb.join(' | ') + ')');

  // ----- B cannot download a changed layer: the rest comes in, B's own note goes up, the cloud keeps the layer -----
  await A.p.evaluate(() => { const l = GC.project.layers.find(l => l.name === 'CD DBYD Utilities'); l.geojson = Object.assign({}, l.geojson, { features: l.geojson.features.slice(0, -1) }); GC.markDirty(l.id); });
  await note(A.p, 'three');
  await sync(A.p); await sync(A.p);
  const gh = await A.p.evaluate(() => GC.cloud._test.info(GC.project.layers.find(l => l.name === 'CD DBYD Utilities')).gh);
  let failGet = true;
  await B.ctx.route('**/api/projects/*/blobs/' + gh, r => failGet && r.request().method() === 'GET' ? r.fulfill({ status: 500, contentType: 'application/json', body: '{"error":"Server error: simulated"}' }) : r.continue());
  await note(B.p, 'four');
  st = await sync(B.p);
  lb = await layers(B.p);
  ok(st.short === 'Partly saved' && /CD DBYD Utilities.*has not downloaded yet/.test(st.long) && !/uploading/.test(st.long), 'B: says which layer has not downloaded, and does not send its old copy (' + st.long + ')');
  ok((await notes(B.p)) === 'four,one,three,two' && lb.some(x => /^CD DBYD Utilities \(6000\)/.test(x)), 'B: the new note came in; the layer it could not fetch keeps its last version (' + lb.join(' | ') + ')');
  await sync(A.p);
  const la = await layers(A.p);
  ok((await notes(A.p)) === 'four,one,three,two' && la.some(x => /^CD DBYD Utilities \(5999\)/.test(x)), 'A: B’s note arrives and the cloud kept A’s newer layer (' + la.join(' | ') + ')');
  failGet = false;
  await B.p.evaluate(() => GC.cloud._test.clearFails());
  st = await sync(B.p);
  lb = await layers(B.p);
  ok(lb.some(x => /^CD DBYD Utilities \(5999\)/.test(x)) && st.short !== 'Partly saved', 'B: once it downloads, B has the newer layer (' + st.short + ')');

  // ----- B brings in big layers one per round, each saved as it arrives; small ones come straight away -----
  await A.p.evaluate(([x, y]) => { GC.insertLayer(x); GC.insertLayer(y); }, [big('Survey A', 1500), big('Survey B', 1500)]);
  await note(A.p, 'five');
  await sync(A.p); await sync(A.p);
  st = await sync(B.p);
  lb = await layers(B.p);
  const got1 = lb.filter(x => /^Survey [AB] \(1500\)/.test(x)).length;
  ok(st.short === 'Downloading…' && got1 === 1 && /five/.test(await notes(B.p)), 'B: the note and one big layer arrive in the first round, the other is still downloading (' + st.short + ': ' + st.long + ')');
  st = await sync(B.p);
  lb = await layers(B.p);
  ok(lb.filter(x => /^Survey [AB] \(1500\)/.test(x)).length === 2 && st.cls === 'ok', 'B: the second big layer arrives next round (' + st.short + ')');
  ok(await B.p.evaluate(() => Store.loadProject(GC.project.id).then(q => q.layers.filter(l => /^Survey/.test(l.name) && l.geojson && l.geojson.features.length === 1500).length)) === 2, 'B: both are saved on the device');

  // ----- keepCloud: what a partial manifest keeps -----
  const kc = await A.p.evaluate(() => {
    const man = { order: ['a', 'b'], layers: { a: 'ha', b: 'hb' }, files: { b: [{ n: 'f', h: 'hf' }] }, photos: { p1: 'hp' }, blobs: ['ha', 'hb', 'hf', 'hp'] };
    const mf = { order: ['a', 'b', 'c'], layers: { a: 'ha2', b: 'hb2', c: 'hc' }, files: { b: [{ n: 'f', h: 'hf2' }] }, photos: { p1: 'hp', p2: 'hp2' }, blobs: ['ha2', 'hb2', 'hf2', 'hc', 'hcg', 'hp', 'hp2'] };
    return GC.cloud._test.keepCloud(mf, man, { b: 'x', c: 'x' }, { hf2: 1, hcg: 1, hp2: 1 });
  });
  ok(kc.order.join() === 'a,b' && kc.layers.a === 'ha2' && kc.layers.b === 'hb' && !kc.layers.c && kc.files.b[0].h === 'hf' && kc.photos.p1 === 'hp' && !kc.photos.p2 &&
    ['hf2', 'hcg', 'hp2'].every(h => kc.blobs.indexOf(h) < 0) && ['ha2', 'hb2', 'hc', 'ha', 'hb', 'hf', 'hp'].every(h => kc.blobs.indexOf(h) >= 0),
    'keepCloud: a layer not up keeps the cloud’s version (or stays out when new); failed blobs come out, uploaded ones and the cloud’s stay in');

  ok(errs.length === 0, 'no page errors' + (errs.length ? ': ' + errs.join('; ') : ''));
  await b.close();
  console.log(fails ? fails + ' FAILED' : 'ALL PASS'); process.exit(fails ? 1 : 0);
})().catch(e => { console.log('FAIL ' + (e.stack || e)); process.exit(1); });
