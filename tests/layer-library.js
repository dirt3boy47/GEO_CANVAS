// The team's layer library (js/app.js GC.layerAdmin, folders with sub-folders): against the GeoCanvas Worker running
// locally (wrangler dev on a clean local D1). The survey manager (admin) adds layers and files them into folders and
// sub-folders; a member sees the same folders, read-only, and switches layers on and off for themselves; on a phone
// the Layers tab is the same library. Made-up layers only.
// node tests/layer-library.js [base url, default http://127.0.0.1:8787] [outdir]
const { chromium, devices } = require('playwright');
const fs = require('fs'), os = require('os'), path = require('path');
const BASE = process.argv[2] || 'http://127.0.0.1:8787', OUT = process.argv[3];
const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) process.exitCode = 1; };
(async () => {
  const b = await chromium.launch(), errs = [];
  const team = await (await fetch(BASE + '/api/teams', { method: 'POST', headers: { 'X-GC-Key': '-', 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'Library test' }) })).json();
  async function device(name, role, opts) {
    const ctx = await b.newContext(opts || { viewport: { width: 1180, height: 820 } });
    await ctx.addInitScript(() => localStorage.setItem('gc.welcomed', '1'));
    await ctx.route(/arcgisonline|openstreetmap|opentopomap|spatial-gis|spatial-img|nominatim|basemap|tile/, r => r.abort());
    const p = await ctx.newPage(); p.on('pageerror', e => errs.push(name + ': ' + e.message));
    await p.goto(BASE + '/'); await p.waitForFunction(() => window.GC && GC.project && GC.shelf && GC.workspace);
    await p.evaluate(([code, t, name, role]) => {
      GC.settings.cloud = { key: GC.cloud.normCode(code), device: name, team: Object.assign({}, t, role ? { role } : {}) }; GC.saveSettings();
      return GC.workspace.onJoin();
    }, [team.code, team.team, name, role]);
    await p.waitForFunction(() => GC.workspace.isWs(GC.project));
    return p;
  }
  const sync = p => p.evaluate(() => GC.saveNow().then(() => GC.cloud.run(true)).then(() => GC.cloud._test.downloads()));
  const rows = p => p.evaluate(() => Array.from(document.querySelectorAll('#layer-list > li')).map(li => li.classList.contains('folder-head') ? '[' + li.getAttribute('data-folder') + ']' : li.querySelector('.lname').textContent.replace(/^(Downloading…|To download|Not downloaded)/, '')));
  const openAll = p => p.evaluate(() => { GC.layerFolders().forEach(f => GC.setOpen('fold:' + f, true)); GC.refreshLayers(); });
  const vec = (id, name, lon) => ({ id, name, kind: 'vector', visible: true, opacity: 1, crs: 4326, format: 'KML', style: { color: '#e91e63', width: 2 }, geojson: { type: 'FeatureCollection', features: [{ type: 'Feature', properties: { name }, geometry: { type: 'LineString', coordinates: [[lon, -27.56], [lon, -27.555]] } }] }, created: Date.now() });

  // ----- the survey manager builds the library -----
  const A = await device('Sam');
  await A.evaluate(([a, b2, c, d]) => { [a, b2, c, d].forEach(l => GC.insertLayer(l, true)); GC.map.setView([-27.5575, 151.952], 16, { animate: false }); }, [vec('cl', 'Pipeline centreline', 151.950), vec('ew', 'Easements', 151.951), vec('hv', 'Heritage values', 151.952), vec('wm', 'Water mains', 151.953)]);
  ok(await A.evaluate(() => GC.layerAdmin() && !document.body.classList.contains('lay-ro') && !!document.querySelector('#layer-list .grip')), 'the survey manager (admin) manages the layers: drag handles, Folder and New drawing layer');
  // file two layers into a new folder with a sub-folder, from the file dialog
  await A.evaluate(() => GC.fileLayers([GC.layerById('cl'), GC.layerById('ew')]));
  await A.selectOption('#modal #fl-to', '__new'); await A.fill('#modal #fl-new', 'DESIGN CD / Alignment'); await A.click('#modal [data-a=go]');
  ok(await A.evaluate(() => GC.layerById('cl').folder === 'DESIGN CD/Alignment' && GC.layerById('ew').folder === 'DESIGN CD/Alignment'), 'File in a folder: “DESIGN CD / Alignment” makes a folder with a sub-folder');
  await A.evaluate(() => { GC.setFolder([GC.layerById('ew')], 'DESIGN CD'); GC.setFolder([GC.layerById('hv')], 'ENVIRO and CULTURAL HERITAGE'); GC.setFolder([GC.layerById('wm')], 'PUP Utilities'); });
  ok(JSON.stringify(await A.evaluate(() => GC.layerFolders().slice().sort())) === JSON.stringify(['DESIGN CD', 'DESIGN CD/Alignment', 'ENVIRO and CULTURAL HERITAGE', 'PUP Utilities']), 'every folder and sub-folder is listed');
  // closed by default: only the folders (and the annotations, not in a folder)
  await A.evaluate(() => { GC.layerFolders().forEach(f => GC.setOpen('fold:' + f, false)); GC.refreshLayers(); });
  let r = await rows(A);
  ok(r.filter(x => /^\[/.test(x)).join() === '[PUP Utilities],[ENVIRO and CULTURAL HERITAGE],[DESIGN CD]' && !r.some(x => /Pipeline|Easements/.test(x)), 'folders start closed: the categories only (' + r.join(' | ') + ')');
  await A.click('#layer-list .folder-head[data-folder="DESIGN CD"] .ltext');
  r = await rows(A);
  ok(r.indexOf('[DESIGN CD/Alignment]') > r.indexOf('[DESIGN CD]') && r.indexOf('Easements') > r.indexOf('[DESIGN CD]') && r.indexOf('[DESIGN CD/Alignment]') - r.indexOf('[DESIGN CD]') <= 2 && !r.some(x => /Pipeline/.test(x)), 'tap a folder: its sub-folder (closed) and its layer (' + r.join(' | ') + ')');
  await A.click('#layer-list .folder-head[data-folder="DESIGN CD/Alignment"] .ltext');
  ok(await A.evaluate(() => { const h = document.querySelector('.folder-head[data-folder="DESIGN CD/Alignment"]'), c = document.querySelector('.layer[data-id="cl"]'); return h.classList.contains('sub-folder') && /Alignment/.test(h.querySelector('.lname').textContent) && c.style.getPropertyValue('--fd') === '2' && c.querySelector('.lrow').getBoundingClientRect().left > h.querySelector('.lrow').getBoundingClientRect().left; }), 'the sub-folder opens: its layer indented under it');
  if (OUT) await A.screenshot({ path: OUT + '/library-admin.png' });
  // tap a layer's name: on and off
  await A.click('#layer-list .layer[data-id="cl"] .ltext');
  ok(await A.evaluate(() => !GC.layerById('cl').visible), 'tap a layer: it goes off');
  await A.click('#layer-list .layer[data-id="cl"] .ltext');
  ok(await A.evaluate(() => GC.layerById('cl').visible), 'tap again: back on');
  // folder options: rename the sub-folder, move a folder in, remove a folder
  await A.evaluate(() => { GC.moveFolder('DESIGN CD/Alignment', 'DESIGN CD/Alignment Rev C'); });
  ok(await A.evaluate(() => GC.layerById('cl').folder === 'DESIGN CD/Alignment Rev C' && GC.layerById('ew').folder === 'DESIGN CD'), 'rename a sub-folder: its layer follows, the rest stay');
  await A.click('#layer-list .folder-head[data-folder="PUP Utilities"] [data-act=fmore]');
  await A.click('#modal .fold-menu [data-f=move]'); await A.selectOption('#modal #fm-to', 'DESIGN CD'); await A.click('#modal [data-a=go]');
  ok(await A.evaluate(() => GC.layerById('wm').folder === 'DESIGN CD/PUP Utilities'), 'Move into…: a folder becomes a sub-folder of another');
  await A.click('#layer-list .folder-head[data-folder="DESIGN CD/PUP Utilities"] [data-act=fmore]');
  await A.click('#modal .fold-menu [data-f=ungroup]');
  ok(await A.evaluate(() => GC.layerById('wm').folder === 'DESIGN CD'), 'Remove folder: its layers go up into the folder it was in');
  await A.evaluate(() => GC.setFolder([GC.layerById('wm')], 'PUP Utilities'));
  // import a file in the team workspace: offered for filing
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gc-lib-')), gj = path.join(dir, 'Test fibre route.geojson');
  fs.writeFileSync(gj, JSON.stringify({ type: 'FeatureCollection', features: [{ type: 'Feature', properties: { name: 'Fibre' }, geometry: { type: 'LineString', coordinates: [[151.954, -27.56], [151.954, -27.555]] } }] }));
  await A.setInputFiles('#file-input', gj);
  await A.waitForSelector('.toast .toast-act', { timeout: 20000 });
  ok(/not in a folder yet/.test(await A.textContent('#toasts')), 'an imported file: “not in a folder yet”, with File in a folder…');
  await A.evaluate(() => [...document.querySelectorAll('.toast .toast-act')].find(x => /File in a folder/.test(x.textContent)).click());
  await A.selectOption('#modal #fl-to', 'PUP Utilities'); await A.click('#modal [data-a=go]');
  ok(await A.evaluate(() => GC.project.layers.some(l => l.name === 'Test fibre route' && l.folder === 'PUP Utilities')), 'filed into PUP Utilities in two taps');
  // on at start for everyone (★), so a member's new device has them on (the others start off: js/cloud.js)
  await A.evaluate(() => GC.project.layers.forEach(l => { if (GC.cloud.SHELF[l.kind]) { l.shelfOn = true; GC.markDirty(l.id); } }));
  await sync(A); await sync(A);

  // ----- a member: the same library, read-only -----
  const B = await device('Jo', 'member');
  await sync(B); await sync(B);
  await openAll(B); await openAll(A);
  const ra = await rows(A), rb = await rows(B);
  ok(ra.join('|') === rb.join('|'), 'the member sees the same folders, sub-folders and layers, in the same order (' + rb.join(' | ') + ')');
  ok(await B.evaluate(() => document.body.classList.contains('lay-ro') && !document.querySelector('#layer-list .grip') && !document.querySelector('#layer-list [data-act=fmore]') && !document.querySelector('#layer-list [data-act=lock]')), 'member: no drag handles, no folder options, no lock');
  ok(await B.evaluate(() => ['btn-add-folder', 'btn-add-layer', 'btn-mymaps', 'btn-import', 'am-mymaps', 'am-online', 'am-terrain', 'am-layer'].every(id => { const e = document.getElementById(id); return !e || getComputedStyle(e).display === 'none'; }) && getComputedStyle(document.getElementById('am-pin')).display !== 'none'), 'member: no Import, My maps, Online maps, Terrain, Folder or New drawing layer (Pin at my position still there)');
  if (OUT) await B.screenshot({ path: OUT + '/library-member.png' });
  // a member taps a layer: only their map
  await B.click('#layer-list .layer[data-id="hv"] .ltext');
  ok(await B.evaluate(() => !GC.layerById('hv').visible), 'member: tap a layer, it goes off on their map');
  await sync(B); await sync(A);
  ok(await A.evaluate(() => GC.layerById('hv').visible), 'and stays on for the survey manager');
  // member layer options: read-only
  await B.click('#layer-list .layer[data-id="cl"] [data-act=more]');
  ok(await B.evaluate(() => !!document.querySelector('#modal #lo-op') && !document.querySelector('#modal #lo-name') && !document.querySelector('#modal #lo-folder') && !document.querySelector('#modal [data-a=del]') && !document.querySelector('#modal #lo-color') && /survey manager/.test(document.querySelector('#modal .lo-ro').textContent) && /DESIGN CD › Alignment Rev C/.test(document.querySelector('#modal .sub').textContent)), 'member layer options: opacity, zoom, export; no rename, folder, colour or delete');
  await B.evaluate(() => GC.closeModal());
  // a member cannot import a file or make a folder
  const n0 = await B.evaluate(() => GC.project.layers.length);
  await B.setInputFiles('#file-input', gj);
  await B.waitForFunction(() => /only the survey manager/.test(document.getElementById('toasts').textContent));
  ok(await B.evaluate(n => GC.project.layers.length === n, n0), 'member: importing a file is refused, saying who adds layers');
  await B.evaluate(() => document.getElementById('btn-add-folder').click());
  ok(await B.evaluate(() => document.getElementById('modal-wrap').hidden !== false || !/New folder/.test(document.getElementById('modal').textContent)), 'member: no new folder');
  // find a layer
  await B.evaluate(() => { const f = document.getElementById('layer-find'); f.hidden = false; f.value = 'water'; f.dispatchEvent(new Event('input')); });
  r = await rows(B);
  ok(r.length === 1 && r[0] === 'Water mains' && /PUP Utilities/.test(await B.textContent('#layer-list .layer .lsub')), 'Find a layer: “water” finds Water mains, its folder under its name');
  await B.evaluate(() => { const f = document.getElementById('layer-find'); f.value = ''; f.dispatchEvent(new Event('input')); });

  // ----- a member on a phone: the Layers tab is the same library -----
  const C = await device('Kim', 'member', Object.assign({}, devices['iPhone 13']));
  await sync(C); await sync(C);
  await C.waitForFunction(() => document.body.classList.contains('phone'));
  await C.click('#phone-tabs [data-t=layers]').catch(() => C.evaluate(() => document.querySelector('[data-t=layers]').click()));
  await C.evaluate(() => { GC.setOpen('fold:DESIGN CD', true); GC.refreshLayers(); });
  ok(await C.evaluate(() => { const s = document.getElementById('sidebar'); return s && s.getBoundingClientRect().width > 0 && !document.body.classList.contains('no-sidebar') && !!document.querySelector('#layer-list .folder-head[data-folder="DESIGN CD/Alignment Rev C"]') && !document.querySelector('#layer-list .grip'); }), 'phone: the Layers tab shows the folders and sub-folders, read-only');
  if (OUT) await C.screenshot({ path: OUT + '/library-phone.png' });
  await C.evaluate(() => document.querySelector('[data-t=more]') && document.querySelector('[data-t=more]').click());
  ok(await C.evaluate(() => ['import', 'mymaps', 'online'].every(m => { const e = document.querySelector('#phone-more [data-m=' + m + ']'); return !e || getComputedStyle(e).display === 'none'; })), 'phone: More has no Import, My maps or Online maps for a member');

  ok(!errs.length, 'no page errors' + (errs.length ? ': ' + errs.join(' | ') : ''));
  await b.close();
})().catch(e => { console.log('FAIL ' + e.stack); process.exitCode = 1; process.exit(1); });
