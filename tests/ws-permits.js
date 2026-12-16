// Permits reach every device of a team workspace (js/cloud.js), however big the rest of the workspace is: an admin's
// workspace with a Permits layer (permits with signatures and attached documents), big reference layers, a terrain
// image and annotations; a new device joining the team gets the Permits layer, all its permits and their documents.
// node tests/ws-permits.js [base url, default http://127.0.0.1:8787]
const { chromium } = require('playwright');
const BASE = process.argv[2] || 'http://127.0.0.1:8787';
let fails = 0;
const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) fails++; };
(async () => {
  const b = await chromium.launch(), errs = [];
  const team = await (await fetch(BASE + '/api/teams', { method: 'POST', headers: { 'X-GC-Key': '-', 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'T2W' }) })).json();
  async function device(name, role) {
    const ctx = await b.newContext({ viewport: { width: 1180, height: 820 } });
    await ctx.addInitScript(() => localStorage.setItem('gc.welcomed', '1'));
    await ctx.route(/arcgisonline|openstreetmap|opentopomap|spatial-gis|spatial-img|nominatim|basemap|tile/, r => r.abort());
    const p = await ctx.newPage(); p.on('pageerror', e => errs.push(name + ': ' + e.message));
    await p.goto(BASE + '/'); await p.waitForFunction(() => window.GC && GC.project && GC.cloud && GC.workspace);
    await p.evaluate(([code, t, name, role]) => {
      GC.cloud._test.manual(true);
      GC.settings.cloud = { key: GC.cloud.normCode(code), device: name, team: Object.assign({}, t, { role }) }; GC.saveSettings();
      return GC.workspace.onJoin();
    }, [team.code, team.team, name, role]);
    await p.waitForFunction(() => GC.workspace.isWs(GC.project));
    return p;
  }
  const sync = p => p.evaluate(() => GC.saveNow().then(() => GC.cloud.run(true)).then(() => GC.cloud._test.idle()).then(() => GC.cloud._test.downloads()).then(() => GC.cloud.describe()));
  // after a reload the app syncs by itself (300 ms and 1.5 s after start): let that happen before the test goes on
  const reopen = async p => { await p.reload(); await p.waitForFunction(() => window.GC && GC.project && GC.cloud && GC.workspace && GC.workspace.isWs(GC.project)); await p.evaluate(() => GC.cloud._test.manual(true)); await p.waitForTimeout(2500); await p.evaluate(() => GC.cloud._test.idle()); };
  const permits = p => p.evaluate(() => GC.project.layers.filter(l => l.kind === 'permits').map(l => ({ id: l.id, n: (l.permits || []).length, listed: !!document.querySelector('#layer-list .layer[data-id="' + l.id + '"]') })));

  const A = await device('PC', 'owner');
  await A.evaluate(() => {
    const vec = (id, name, n, folder) => { const f = []; for (let i = 0; i < n; i++) f.push({ type: 'Feature', properties: { name: name + ' ' + i, desc: 'pipe '.repeat(30) }, geometry: { type: 'LineString', coordinates: [[151.95 + i * 1e-5, -27.56], [151.95 + i * 1e-5, -27.559 + (i % 7) * 1e-5]] } });
      const l = { id, name, kind: 'vector', visible: true, opacity: 1, locked: true, crs: 4326, format: '12d Ascii', style: { color: '#e91e63', width: 2 }, geojson: { type: 'FeatureCollection', features: f }, created: Date.now() }; if (folder) l.folder = folder; GC.insertLayer(l); };
    vec('dbyd', 'CD DBYD Utilities', 16114); vec('surv', 'CD SURVEYED Utilities', 16042);
    for (let k = 0; k < 7; k++) vec('hab' + k, 'Habitat ' + k, 300, 'Habitat');
    const cv = document.createElement('canvas'); cv.width = cv.height = 1200; const x = cv.getContext('2d'); for (let i = 0; i < 4000; i++) { x.fillStyle = 'hsl(' + (i * 37 % 360) + ',60%,50%)'; x.fillRect(Math.random() * 1200, Math.random() * 1200, 9, 9); }
    GC.insertLayer({ id: 'lidar', name: 'QLD LiDAR terrain 1 m', kind: 'raster', visible: true, opacity: 0.7, locked: true, dataURL: cv.toDataURL('image/png'), bounds: [[-27.565, 151.945], [-27.555, 151.955]], format: 'Terrain', created: Date.now() });
    const sig = cv.toDataURL('image/jpeg', 0.3).slice(0, 60000);
    const area = { type: 'Polygon', coordinates: [[[151.949, -27.561], [151.953, -27.561], [151.953, -27.558], [151.949, -27.558], [151.949, -27.561]]] };
    const ps = [1, 2, 3, 4].map(i => ({ id: 'pm' + i, no: 'PTE-26121' + i, type: 'dig', area, f: { title: 'Dig ' + i }, from: Date.now(), to: Date.now() + 864e5, docs: [{ id: 'doc' + i, name: 'SWMS ' + i + '.pdf', cat: 'swms', type: 'application/pdf', size: 3e6, t: Date.now(), by: 'PC', doc: true }],
      log: [{ id: 'e' + i, t: Date.now(), act: 'raise', by: 'PC', uid: 'PC', sig }], edited: Date.now() }));
    GC.insertLayer({ id: 'permits', name: 'Permits', kind: 'permits', visible: true, opacity: 1, locked: false, permits: ps, created: Date.now() }, true);
    const big = new Uint8Array(3e6); for (let i = 0; i < big.length; i++) big[i] = (i * 7919) & 255;
    return Promise.all([1, 2, 3, 4].map(i => Store.putFile(GC.project.id, '_photos', 'doc' + i + '.jpg', big.buffer)));
  });
  let st; for (let i = 0; i < 6; i++) { st = await sync(A); if (st.cls === 'ok') break; }
  ok(st.cls === 'ok', 'PC: the whole workspace is saved (' + st.short + ': ' + st.long + ')');
  ok(await A.evaluate(() => !!(GC.project.cloud.layers.permits)), 'PC: the Permits layer is in the cloud');

  const B = await device('iPad', 'member');
  const first = await permits(B);
  ok(first.length === 1 && first[0].n === 4 && first[0].listed, 'iPad: right after joining, the Permits layer is there with its 4 permits (' + JSON.stringify(first) + ')');
  for (let i = 0; i < 4; i++) st = await sync(B);
  const pb = await permits(B);
  ok(pb.length === 1 && pb[0].n === 4 && pb[0].listed, 'iPad: after syncing, still one Permits layer with 4 permits (' + JSON.stringify(pb) + ')');
  ok(await B.evaluate(() => Promise.all([1, 2, 3, 4].map(i => Store.getFile(GC.project.id, '_photos', 'doc' + i + '.jpg').then(d => !!d && d.byteLength === 3e6))).then(a => a.every(Boolean))), 'iPad: the permits’ documents open');
  ok(st.cls === 'ok', 'iPad: in step (' + st.short + ': ' + st.long + ')');

  // ----- the same layer list on both devices: every layer, same order, same folders, its data downloaded -----
  const listOf = p => p.evaluate(() => Array.from(document.querySelectorAll('#layer-list > li')).map(li => li.classList.contains('folder-head') ? '[' + li.getAttribute('data-folder') + ']' : li.querySelector('.lname').textContent.replace(/^(Downloading…|To download)/, '')));
  await A.evaluate(() => { GC.project.layers.forEach(l => { if (l.folder) GC.setOpen('fold:' + l.folder, true); }); GC.refreshLayers(); });
  await B.evaluate(() => { GC.project.layers.forEach(l => { if (l.folder) GC.setOpen('fold:' + l.folder, true); }); GC.refreshLayers(); });
  const la0 = await listOf(A), lb0 = await listOf(B);
  ok(la0.join('|') === lb0.join('|') && lb0.indexOf('[Habitat]') >= 0 && lb0.length === la0.length, 'iPad: the same layer list as the PC, in the same order, Habitat folder included (' + lb0.length + ' rows: ' + lb0.join(' | ') + ')');
  const full = await B.evaluate(() => GC.project.layers.every(l => l.kind !== 'stub') && GC.project.layers.find(l => l.id === 'dbyd').geojson.features.length === 16114 && GC.project.layers.find(l => l.id === 'lidar').dataURL.length > 1000);
  ok(full, 'iPad: every layer’s data is downloaded (they were on at the PC), the big ones included');

  // a permit raised on the iPad reaches the PC, and one raised on the PC reaches the iPad
  await B.evaluate(() => { const l = GC.project.layers.find(l => l.kind === 'permits'); l.permits = l.permits.concat([Object.assign({}, l.permits[0], { id: 'pmB', no: 'PTE-iPad' })]); GC.markDirty(l.id); });
  await sync(B); await sync(A);
  await A.evaluate(() => { const l = GC.project.layers.find(l => l.kind === 'permits'); l.permits = l.permits.concat([Object.assign({}, l.permits[0], { id: 'pmA', no: 'PTE-PC' })]); GC.markDirty(l.id); });
  await sync(A); await sync(B);
  const na = await permits(A), nb = await permits(B);
  ok(na[0].n === 6 && nb[0].n === 6, 'new permits go both ways (PC ' + na[0].n + ', iPad ' + nb[0].n + ')');

  // ----- the iPad loses its stored copy of the Permits layer (a save cut short): it comes back; nothing is deleted for anyone -----
  const wsid = await B.evaluate(() => GC.project.id);
  await B.evaluate(id => Store.deleteLayer(id, 'permits'), wsid);
  await reopen(B);
  await sync(B); await sync(B); await sync(A);
  const lb = await permits(B), la = await permits(A);
  ok(lb.length === 1 && lb[0].n === 6 && lb[0].listed, 'iPad: a Permits layer missing from its storage comes back from the cloud (' + JSON.stringify(lb) + ')');
  ok(la.length === 1 && la[0].n === 6, 'PC: still has the Permits layer with all 6 permits (' + JSON.stringify(la) + ')');

  // ----- an iPad from an older version had reference layers hidden on the shelf: they are listed again -----
  await B.evaluate(() => { const p = GC.project; ['hab0', 'hab1', 'surv'].forEach(id => { const l = p.layers.find(x => x.id === id), gh = GC.cloud._test.info(l).gh; l.kind = 'stub'; l.stubOf = 'vector'; l.stubGeo = gh; delete l.geojson; l.visible = false; }); return Store.saveProject(p, null); });
  const hidden0 = await B.evaluate(() => Store.loadProject(GC.project.id).then(q => q.layers.filter(l => ['hab0', 'hab1', 'surv'].indexOf(l.id) >= 0 && l.kind === 'stub' && !l.dl && !l.visible).length));
  await reopen(B);
  await sync(B);
  const conv = await B.evaluate(() => ['hab0', 'hab1', 'surv'].map(id => { const l = GC.layerById(id); return { k: l.kind, v: l.visible, n: l.geojson ? l.geojson.features.length : 0, row: !!document.querySelector('#layer-list .layer[data-id="' + id + '"]') }; }));
  ok(hidden0 === 3 && conv.every(c => c.k === 'vector' && c.v && c.n > 0 && c.row), 'iPad: layers an older version kept hidden on the shelf are listed, on and downloaded after one sync (' + JSON.stringify(conv) + ')');
  ok((await listOf(B)).join('|') === (await listOf(A)).join('|'), 'iPad: its layer list matches the PC again');

  // ----- Sync check: shows the team and workspace IDs, spots a layer missing here, and Fix now brings it back -----
  await B.evaluate(() => { const ls = GC.project.layers, i = ls.findIndex(l => l.id === 'hab2'); ls.splice(i, 1); GC.refreshLayers(); }); // lost here, the device still thinking it has it
  await B.evaluate(() => GC.cloud.check());
  await B.waitForFunction(() => /Only in the cloud/.test(document.querySelector('#sc-body').textContent));
  const sc = await B.textContent('#sc-body');
  ok(/Team.*T2W · ID [0-9A-Z]{6}/.test(sc) && /Project.*ID [0-9A-Z]{6}.*team workspace/.test(sc) && /Only in the cloud\s*Habitat 2/.test(sc), 'Sync check: team and workspace IDs, and the layer only in the cloud by name (' + sc.replace(/\s+/g, ' ').slice(0, 400) + ')');
  await B.click('#modal [data-a=fix]');
  await B.waitForFunction(() => /Only in the cloud\s*none/.test((document.querySelector('#sc-body') || {}).textContent || ''), null, { timeout: 120000 });
  await B.evaluate(() => GC.cloud._test.downloads());
  const h2 = await B.evaluate(() => { const l = GC.layerById('hab2'); return l ? { kind: l.kind, dl: l.dl, vis: l.visible, n: l.geojson ? l.geojson.features.length : null, st: GC.cloud.dlState(l), d: GC.cloud.describe().long } : null; });
  ok(h2 && h2.kind === 'vector' && h2.n === 300, 'Fix now: the missing layer is back, with its data (' + JSON.stringify(h2) + ')');
  ok(await A.evaluate(() => !!GC.layerById('hab2')), 'and the PC still has it (nothing was deleted)');
  await B.evaluate(() => GC.closeModal());

  // ----- in a private job, the permit register points to the team's permits -----
  await B.evaluate(() => GC.workspace.newJob('Test', false));
  await B.waitForFunction(() => GC.project && GC.project.job);
  const bar = await B.textContent('#shelf-bar');
  ok(/T2W workspace/.test(bar) && /private job/.test(bar) && /Open team workspace/.test(bar), 'private job: the bar above the layer list says the team’s layers are in the team workspace (' + bar + ')');
  await B.evaluate(() => GC.permits.open());
  const note1 = await B.textContent('.pm-wsnote');
  ok(/team’s permits are in the team workspace/.test(note1), 'private job: the permit register says where the team’s permits are (' + note1 + ')');
  await B.click('.pm-wsnote [data-a=ws]');
  await B.waitForFunction(() => GC.workspace.isWs(GC.project) && document.querySelector('#pr-count'));
  const cnt = await B.textContent('#pr-count');
  ok(/ of 6$/.test(cnt) && !(await B.$('.pm-wsnote')), '“Open team permits” opens the team workspace’s register with all 6 (' + cnt + ')');

  // ----- Safari closes the app's storage underneath it ("The database connection is closing"): it opens again, saving goes on -----
  await B.evaluate(() => GC.workspace.openTeam());
  await B.waitForFunction(() => GC.workspace.isWs(GC.project));
  await B.evaluate(() => Store._drop());
  await A.evaluate(() => { const l = GC.project.layers.find(l => l.kind === 'permits'); l.permits = l.permits.concat([Object.assign({}, l.permits[0], { id: 'pmC', no: 'PTE-after-drop' })]); GC.markDirty(l.id); });
  await sync(A);
  st = await sync(B);
  const nDrop = (await permits(B))[0].n;
  ok(st.cls === 'ok' && nDrop === 7, 'iPad: with its storage closed underneath it, the sync still works and the new permit arrives (' + st.short + ': ' + st.long + ', ' + nDrop + ' permits)');
  await B.evaluate(() => Store._drop());
  await reopen(B);
  ok(await B.evaluate(() => GC.project.layers.find(l => l.kind === 'permits').permits.some(p => p.no === 'PTE-after-drop')), 'iPad: and it was saved on the device (still there after a restart)');

  ok(errs.length === 0, 'no page errors' + (errs.length ? ': ' + errs.join('; ') : ''));
  await b.close();
  console.log(fails ? fails + ' FAILED' : 'ALL PASS'); process.exit(fails ? 1 : 0);
})().catch(e => { console.log('FAIL ' + (e.stack || e)); process.exit(1); });
