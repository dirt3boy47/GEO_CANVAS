// The layer library explorer (Project tab › Open the layer library…, js/explorer.js): against the GeoCanvas Worker
// running locally (wrangler dev on a clean local D1). The survey manager sees the team's folders as a file explorer,
// drags layers and folders between folders, makes folders, drops files from the computer into a folder, and puts
// layers on at start (★). A member does not get it. Made-up layers only.
// node tests/layer-explorer.js [base url, default http://127.0.0.1:8787] [outdir]
const { chromium, devices } = require('playwright');
const fs = require('fs'), os = require('os'), path = require('path');
const BASE = process.argv[2] || 'http://127.0.0.1:8787', OUT = process.argv[3];
const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) process.exitCode = 1; };
(async () => {
  const b = await chromium.launch(), errs = [];
  const team = await (await fetch(BASE + '/api/teams', { method: 'POST', headers: { 'X-GC-Key': '-', 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'Explorer test' }) })).json();
  async function device(name, role, opts) {
    const ctx = await b.newContext(opts || { viewport: { width: 1280, height: 860 } });
    await ctx.addInitScript(() => localStorage.setItem('gc.welcomed', '1'));
    await ctx.route(/arcgisonline|openstreetmap|opentopomap|spatial-gis|spatial-img|nominatim|basemap|tile/, r => r.abort());
    const p = await ctx.newPage(); p.on('pageerror', e => errs.push(name + ': ' + e.message));
    await p.goto(BASE + '/'); await p.waitForFunction(() => window.GC && GC.project && GC.explorer && GC.workspace);
    await p.evaluate(([code, t, name, role]) => {
      GC.settings.cloud = { key: GC.cloud.normCode(code), device: name, team: Object.assign({}, t, role ? { role } : {}) }; GC.saveSettings();
      return GC.workspace.onJoin();
    }, [team.code, team.team, name, role]);
    await p.waitForFunction(() => GC.workspace.isWs(GC.project));
    return p;
  }
  const sync = p => p.evaluate(() => GC.saveNow().then(() => GC.cloud.run(true)).then(() => GC.cloud._test.downloads()));
  const vec = (id, name, lon, folder) => Object.assign({ id, name, kind: 'vector', visible: true, opacity: 1, crs: 4326, format: 'KML', style: { color: '#e91e63', width: 2 }, geojson: { type: 'FeatureCollection', features: [{ type: 'Feature', properties: { name }, geometry: { type: 'LineString', coordinates: [[lon, -27.56], [lon, -27.555]] } }] }, created: Date.now() }, folder ? { folder } : {});
  const folderOf = (p, id) => p.evaluate(id => GC.layerById(id).folder || '', id);
  const tree = p => p.evaluate(() => [...document.querySelectorAll('#lx-tree .lx-f')].map(e => e.querySelector('.grow').textContent + '@' + (e.style.getPropertyValue('--fd') || '0')));
  const items = p => p.evaluate(() => [...document.querySelectorAll('#lx-items .lx-row')].map(e => (e.classList.contains('lx-sub') ? '[' : '') + e.querySelector('.grow b').textContent));
  async function dragTo(p, from, to) { // mouse drag: from and to are selectors
    const a = await p.locator(from).first().boundingBox(), c = await p.locator(to).first().boundingBox();
    await p.mouse.move(a.x + a.width / 2, a.y + a.height / 2); await p.mouse.down();
    await p.mouse.move(a.x + a.width / 2 + 10, a.y + a.height / 2 + 10, { steps: 3 });
    await p.mouse.move(c.x + c.width / 2, c.y + c.height / 2, { steps: 8 });
    await p.mouse.up();
  }

  const A = await device('Sam');
  await A.evaluate(ls => ls.forEach(l => GC.insertLayer(l, true)), [vec('cl', 'Pipeline centreline', 151.950, 'DESIGN CD'), vec('ew', 'Easements', 151.951, 'DESIGN CD/Alignment'), vec('hv', 'Heritage values', 151.952), vec('wm', 'Water mains', 151.953, 'PUP Utilities')]);
  await A.click('.tabs [data-tab=project]');
  ok(await A.isVisible('#btn-lib-explorer'), 'Project tab: “Open the layer library…” for the survey manager');
  await A.click('#btn-lib-explorer');
  await A.waitForSelector('#modal.lx-modal #lx-tree');
  let t = await tree(A);
  ok(t.join('|') === 'Top level@0|DESIGN CD@1|Alignment@2|PUP Utilities@1', 'the folder tree: top level, folders, the sub-folder indented (' + t.join(' | ') + ')');
  let it = await items(A);
  ok(/^\[DESIGN CD\|\[PUP Utilities\|Heritage values/.test(it.join('|')), 'top level: its folders, then its layers (' + it.join(' | ') + ')');
  if (OUT) await A.screenshot({ path: OUT + '/explorer.png' });
  // drag a layer onto a folder in the tree
  await dragTo(A, '#lx-items .lx-layer[data-id=hv]', '#lx-tree .lx-f[data-fold="PUP Utilities"]');
  ok(await folderOf(A, 'hv') === 'PUP Utilities', 'drag a layer onto a folder: it moves there');
  // open a folder
  await A.click('#lx-tree .lx-f[data-fold="DESIGN CD"]');
  it = await items(A);
  ok(it.join('|') === '[Alignment|Pipeline centreline' && /DESIGN CD/.test(await A.textContent('#lx-head')), 'tap a folder: its sub-folder and layers (' + it.join(' | ') + ')');
  // drag a folder (with what is in it) into another
  await dragTo(A, '#lx-tree .lx-f[data-fold="DESIGN CD/Alignment"]', '#lx-tree .lx-f[data-fold="PUP Utilities"]');
  ok(await folderOf(A, 'ew') === 'PUP Utilities/Alignment', 'drag a folder onto another: it becomes its sub-folder, its layers with it');
  // a folder cannot go into itself
  await dragTo(A, '#lx-tree .lx-f[data-fold="PUP Utilities"]', '#lx-tree .lx-f[data-fold="PUP Utilities/Alignment"]');
  ok(await folderOf(A, 'ew') === 'PUP Utilities/Alignment' && await folderOf(A, 'wm') === 'PUP Utilities', 'a folder dropped on its own sub-folder stays where it is');
  // drag a layer to the top level
  await A.click('#lx-tree .lx-f[data-fold="DESIGN CD"]');
  await dragTo(A, '#lx-items .lx-layer[data-id=cl]', '#lx-tree .lx-f[data-drop=""]');
  ok(await folderOf(A, 'cl') === '', 'drag a layer onto Top level: out of every folder');
  // a new sub-folder
  await A.click('#lx-tree .lx-f[data-fold="PUP Utilities"]');
  await A.click('#modal [data-a=nf]'); await A.fill('#modal #pr-in', 'Survey'); await A.click('#modal [data-a=yes]');
  await A.waitForSelector('#modal.lx-modal #lx-tree');
  t = await tree(A);
  ok(t.indexOf('Survey@2') >= 0 && /Survey/.test(await A.textContent('#lx-head')) && /empty/.test(await A.textContent('#lx-items')), 'New sub-folder: made, opened, empty (' + t.join(' | ') + ')');
  // drop a file from the computer onto it
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gc-lx-')), gj = path.join(dir, 'Test fibre route.geojson');
  fs.writeFileSync(gj, JSON.stringify({ type: 'FeatureCollection', features: [{ type: 'Feature', properties: { name: 'Fibre' }, geometry: { type: 'LineString', coordinates: [[151.954, -27.56], [151.954, -27.555]] } }] }));
  await A.evaluate(txt => {
    const row = document.querySelector('#lx-tree .lx-f[data-fold="PUP Utilities/Survey"]'), r = row.getBoundingClientRect(), dt = new DataTransfer();
    dt.items.add(new File([txt], 'Test fibre route.geojson', { type: 'application/geo+json' }));
    row.dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true, clientX: r.left + r.width / 2, clientY: r.top + r.height / 2 }));
  }, fs.readFileSync(gj, 'utf8'));
  await A.waitForFunction(() => GC.project.layers.some(l => l.name === 'Test fibre route'), null, { timeout: 20000 });
  await A.waitForSelector('#modal.lx-modal #lx-tree');
  ok(await A.evaluate(() => GC.project.layers.find(l => l.name === 'Test fibre route').folder === 'PUP Utilities/Survey' && GC.project.layers.filter(l => l.name === 'Test fibre route').length === 1), 'drop a file from the computer onto a folder: imported into that folder');
  ok(/Test fibre route/.test(await A.textContent('#lx-items')) && !/not in a folder yet/.test(await A.textContent('#toasts')), 'the library opens again on that folder, with the new layer; no “not in a folder yet”');
  // Add files here…
  await A.click('#lx-tree .lx-f[data-drop=""]');
  await A.click('#lx-tree .lx-f[data-fold="PUP Utilities/Alignment"]');
  const gj2 = path.join(dir, 'Test cut fill.geojson'); fs.writeFileSync(gj2, fs.readFileSync(gj, 'utf8'));
  await A.setInputFiles('#modal #lx-file', gj2);
  await A.waitForFunction(() => GC.project.layers.some(l => l.name === 'Test cut fill'), null, { timeout: 20000 });
  ok(await A.evaluate(() => GC.project.layers.find(l => l.name === 'Test cut fill').folder === 'PUP Utilities/Alignment'), 'Add files here…: into the open folder');
  // tick two layers and move them
  await A.waitForSelector('#modal.lx-modal #lx-tree');
  await A.click('#lx-tree .lx-f[data-fold="PUP Utilities"]');
  await A.check('#lx-items [data-tick=wm]'); await A.check('#lx-items [data-tick=hv]');
  ok(/2 ticked/.test(await A.textContent('#lx-sel')), 'tick layers: “2 ticked”');
  await dragTo(A, '#lx-items .lx-layer[data-id=wm] .lx-grip', '#lx-tree .lx-f[data-fold="PUP Utilities/Alignment"]');
  ok(await folderOf(A, 'wm') === 'PUP Utilities/Alignment' && await folderOf(A, 'hv') === 'PUP Utilities/Alignment', 'drag a ticked layer: the ticked layers move together');
  // ★ on at start
  await A.click('#lx-tree .lx-f[data-fold="PUP Utilities/Alignment"]');
  await A.click('#lx-items [data-star=wm]');
  ok(await A.evaluate(() => GC.layerById('wm').shelfOn === true) && (await A.textContent('#lx-items [data-star=wm]')) === '★', '★: on at start for everyone');
  await A.click('#lx-items [data-star=wm]');
  ok(await A.evaluate(() => !GC.layerById('wm').shelfOn), '☆: off at start again');
  await A.click('#lx-items [data-star=cl]').catch(() => {});
  await A.click('#modal [data-a=done]');
  // the sidebar list follows
  await A.evaluate(() => { GC.layerFolders().forEach(f => GC.setOpen('fold:' + f, true)); GC.refreshLayers(); });
  ok(await A.evaluate(() => !!document.querySelector('#layer-list .folder-head[data-folder="PUP Utilities/Survey"]') && !!document.querySelector('#layer-list .folder-head[data-folder="PUP Utilities/Alignment"]')), 'the Layers list shows the same folders');
  await sync(A); await sync(A);

  // a phone (the survey manager on an iPhone): the panes stack
  const P = await device('Sam phone', 'admin', Object.assign({}, devices['iPhone 13']));
  await sync(P);
  await P.evaluate(() => GC.explorer.open());
  await P.waitForSelector('#modal.lx-modal #lx-tree');
  ok(await P.evaluate(() => { const a = document.getElementById('lx-tree').getBoundingClientRect(), c = document.querySelector('.lx-pane').getBoundingClientRect(); return c.top >= a.bottom - 1 && a.width > 250; }), 'phone: the folder tree above the folder’s layers');
  ok(await P.evaluate(() => getComputedStyle(document.querySelector('.lx-grip')).touchAction === 'none'), 'phone: drag by the ⠿ handle (the lists still scroll)');
  if (OUT) await P.screenshot({ path: OUT + '/explorer-phone.png' });

  // a member: no layer library
  const M = await device('Jo', 'member');
  await M.click('.tabs [data-tab=project]');
  ok(!(await M.isVisible('#btn-lib-explorer')), 'member: no layer library in the Project tab');
  await M.evaluate(() => GC.explorer.open());
  ok(await M.evaluate(() => !document.querySelector('#modal.lx-modal') && /only the survey manager/.test(document.getElementById('toasts').textContent)), 'member: opening it is refused, saying who organises layers');

  ok(!errs.length, 'no page errors' + (errs.length ? ': ' + errs.join(' | ') : ''));
  await b.close();
})().catch(e => { console.error(e); process.exit(1); });
