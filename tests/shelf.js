// Team shelf (js/shelf.js, js/cloud.js): three devices in one team workspace, against the GeoCanvas Worker running locally
// (wrangler dev on a clean local D1). Personal show/hide and opacity; reference layers stay on the shelf until switched on;
// admin "on for everyone"; members can't remove shelf layers; Free space; permits warn about services not on the device.
// node tests/shelf.js [base url, default http://127.0.0.1:8787] [outdir]
const { chromium } = require('playwright');
const BASE = process.argv[2] || 'http://127.0.0.1:8787', OUT = process.argv[3];
const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) process.exitCode = 1; };
(async () => {
  const b = await chromium.launch(), errs = [];
  const team = await (await fetch(BASE + '/api/teams', { method: 'POST', headers: { 'X-GC-Key': '-', 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'Shelf test' }) })).json();
  async function device(name, role) {
    const ctx = await b.newContext({ viewport: { width: 1180, height: 820 } });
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
  const sync = p => p.evaluate(() => GC.saveNow().then(() => GC.cloud.run(true)).then(() => GC.cloud._test.downloads())); // and the background downloads it started
  const rev = p => p.evaluate(() => GC.cloud.api('GET', 'projects/' + GC.project.id).then(r => r.rev));
  const L = (p, id) => p.evaluate(id => { const l = GC.layerById(id); return l && { kind: l.kind, stubOf: l.stubOf, stubGeo: !!l.stubGeo, visible: l.visible, opacity: l.opacity, n: l.geojson ? l.geojson.features.length : null, img: !!l.dataURL, shelfOn: !!l.shelfOn, h: GC.cloud._test.info(l).h }; }, id);

  // ----- Sam (admin) sets up the workspace -----
  const A = await device('Sam');
  await A.evaluate(() => {
    const feats = []; for (let i = 0; i < 200; i++) feats.push({ type: 'Feature', properties: { name: 'Gas ' + i }, geometry: { type: 'LineString', coordinates: [[151.95 + i * 1e-4, -27.56], [151.95 + i * 1e-4, -27.559]] } });
    GC.insertLayer({ id: 'kml', name: 'Gas mains', kind: 'vector', visible: false, opacity: 1, locked: true, crs: 4326, format: 'KML', style: { color: '#ff9800', width: 2 }, geojson: { type: 'FeatureCollection', features: feats }, permitTag: 'services', created: Date.now() }, true);
    const cv = document.createElement('canvas'); cv.width = cv.height = 16; cv.getContext('2d').fillRect(0, 0, 8, 8);
    GC.insertLayer({ id: 'plan', name: 'Stage 2 plan', kind: 'raster', visible: false, opacity: 0.85, locked: true, dataURL: cv.toDataURL(), bounds: [[-27.565, 151.945], [-27.555, 151.955]], format: 'Plan', created: Date.now() }, true);
    const d = GC.drawingLayers()[0]; GC.editLayer(d.id, items => items.concat([{ id: 'n1', type: 'text', at: [-27.56, 151.95], text: 'Start here', size: 16, color: '#f00', opacity: 1, z0: 16, created: Date.now() }]));
    GC.map.setView([-27.5595, 151.951], 16, { animate: false });
  });
  await sync(A); await sync(A);
  const ann = await A.evaluate(() => GC.drawingLayers()[0].id);
  const hA = await L(A, 'kml'), hPlan = await L(A, 'plan');
  ok(await A.evaluate(() => ['kml', 'plan'].every(id => GC.project.cloud && GC.project.cloud.layers[id])), 'Sam’s workspace is in the team cloud with its two reference layers');
  // opacity and show/hide are not part of what syncs
  const h0 = hA.h;
  await A.evaluate(() => { const l = GC.layerById('kml'); l.opacity = 0.4; l.visible = false; GC.markDirty(l.id); });
  ok((await L(A, 'kml')).h === h0, 'changing opacity or hiding a layer does not change what syncs (same hash)');
  await A.evaluate(() => { const l = GC.layerById('kml'); l.opacity = 1; l.visible = true; GC.applyLayerState(); GC.markDirty(l.id); });

  // ----- Jo (member) joins on a new device -----
  const B = await device('Jo', 'member');
  await sync(B);
  let k = await L(B, 'kml'), pl = await L(B, 'plan');
  ok(k && k.kind === 'stub' && k.stubOf === 'vector' && k.stubGeo && k.n === null && !k.visible, 'on Jo’s new device the KML is on the shelf: details only, its data left in the cloud');
  ok(pl && pl.kind === 'stub' && !pl.img, 'the plan is on the shelf too (no picture downloaded)');
  ok(k.h === hA.h && pl.h === hPlan.h, 'a shelf layer hashes exactly like the full layer (it syncs without being downloaded)');
  ok(await B.evaluate(id => { const l = GC.layerById(id); return l && l.items.length === 1 && l.visible; }, ann), 'annotations are shared and on for everyone');
  ok(await B.evaluate(() => ['kml', 'plan'].every(id => { const r = document.querySelector('#layer-list .layer[data-id="' + id + '"]'); return r && /in the cloud · switch it on/.test(r.textContent); })), 'every shelf layer is in the layer list, the ones not on the device marked “in the cloud · switch it on”');
  ok(await B.evaluate(() => { const s = document.getElementById('shelf-bar'); return s && s.hidden && document.body.classList.contains('lay-ro'); }), 'a member has no Team shelf bar: the layer list is the team’s library, read-only');
  ok(await A.evaluate(() => { const s = document.getElementById('shelf-bar'); return s && !s.hidden && /2 reference layers/.test(s.textContent) && !document.body.classList.contains('lay-ro'); }), 'the survey manager (admin) has the Team shelf bar');
  ok(await B.evaluate(() => GC.permits.clashes({ id: 'x', type: 'dig', area: { type: 'Polygon', coordinates: [[[151.949, -27.561], [151.953, -27.561], [151.953, -27.558], [151.949, -27.558], [151.949, -27.561]]] }, f: { byda: '1' } }).some(c => /Gas mains is not on this device/.test(c.t))), 'a permit check warns that a services layer is on the shelf, not on this device');
  const r0 = await rev(B);

  // the shelf: member view, switch on
  await B.evaluate(() => GC.shelf.open());
  await B.waitForSelector('#modal .sh-row[data-id="kml"]');
  ok(await B.evaluate(() => !document.querySelector('#modal [data-a=add]')), 'a member’s shelf has no Add a file');
  ok(await B.evaluate(() => !document.querySelector('#modal .sh-star') && !document.querySelector('#modal [data-a=rm]')), 'a member sees no ★ (on for everyone) and no remove on synced shelf layers');
  if (OUT) await B.screenshot({ path: OUT + '/shelf-member.png' });
  await B.click('#modal .sh-row[data-id="kml"] .sh-sw input');
  await B.waitForFunction(() => GC.layerById('kml').kind === 'vector' && GC.views.kml && GC.views.kml.live);
  k = await L(B, 'kml');
  ok(k.kind === 'vector' && k.n === 200 && k.visible && !k.stubGeo, 'switched on: Gas mains downloads (200 features) and shows');
  ok(k.h === hA.h, 'same hash after loading');
  ok(await B.evaluate(() => !!document.querySelector('#layer-list .layer[data-id="kml"]:not(.hidden-layer)')), 'it is on in the layer list');
  await B.click('#modal [data-a=done]');
  await sync(B);
  ok(await rev(B) === r0, 'loading a shelf layer uploads nothing (the team’s copy is unchanged)');

  // personal: hide the annotations, opacity on the KML
  await B.click('#layer-list .layer[data-id="' + ann + '"] [data-act=vis]');
  await B.evaluate(() => { const l = GC.layerById('kml'); l.opacity = 0.3; GC.applyLayerState(); GC.markDirty(l.id); });
  await sync(B); await sync(A);
  ok(await A.evaluate(id => GC.layerById(id).visible && GC.layerById('kml').opacity === 1, ann), 'Jo hiding the annotations and fading the KML does not change Sam’s map');
  ok(await B.evaluate(id => !GC.layerById(id).visible && GC.layerById(id).picked, ann), 'on Jo’s device the annotations stay hidden');

  // member: cannot remove a shelf layer; can remove one they just added (not synced yet)
  await B.evaluate(() => GC.layerOptions(GC.layerById('kml')));
  ok(await B.evaluate(() => !document.querySelector('#modal [data-a=del]') && !document.querySelector('#modal [data-a=tolib]') && !document.querySelector('#modal #lo-name') && !document.querySelector('#modal #lo-folder')), 'layer options: Remove from team is disabled for a member (and no Save to My maps, which replaces it)');
  ok(await B.evaluate(() => /Showing, hiding and opacity are your own/.test(document.querySelector('#modal .shelf-opt').textContent) && !document.querySelector('#lo-shon')), 'layer options explain the toggles are personal; no on-for-everyone switch for a member');
  await B.evaluate(() => GC.closeModal());
  ok(await B.evaluate(() => GC.insertLayer({ id: 'nope', name: 'Not mine', kind: 'vector', visible: true, opacity: 1, crs: 4326, format: 'KMZ', style: {}, geojson: { type: 'FeatureCollection', features: [] } }) === false && !GC.layerById('nope') && /only the survey manager/.test(document.getElementById('toasts').textContent)), 'a member cannot add a layer to the team workspace (it says who can): ' + await B.evaluate(() => [GC.layerAdmin(), !!GC.layerById('nope'), document.getElementById('toasts').textContent.slice(0, 200)].join(' | ')));
  await A.evaluate(() => GC.insertLayer({ id: 'mine', name: 'My KMZ', kind: 'vector', visible: true, opacity: 1, crs: 4326, format: 'KMZ', style: { color: '#00f', width: 2 }, geojson: { type: 'FeatureCollection', features: [{ type: 'Feature', properties: {}, geometry: { type: 'Point', coordinates: [151.95, -27.56] } }] }, created: Date.now() }, true));
  await sync(A); await sync(A); // a new GIS layer: its details first, its data the round after
  ok(await B.evaluate(() => !GC.shelf.canRemove(GC.layerById('kml'))), 'a member cannot remove a layer in the team cloud');
  await sync(B);
  const mA = await L(B, 'mine');
  ok(mA && /^(vector|stub)$/.test(mA.kind) && await B.evaluate(() => !!document.querySelector('#layer-list .layer[data-id="mine"]')), 'the survey manager’s new layer reaches Jo, listed (' + JSON.stringify(mA) + ')');

  // ----- admin: on for everyone -----
  await A.click('#shelf-bar');
  await A.waitForSelector('#modal .sh-row[data-id="plan"] .sh-star');
  ok(await A.evaluate(() => !!document.querySelector('#modal .sh-row[data-id="kml"] [data-a=rm]')), 'an admin sees ★ and remove on every shelf layer');
  await A.click('#modal .sh-row[data-id="plan"] .sh-star');
  ok((await L(A, 'plan')).shelfOn, 'Sam makes the plan come on for everyone');
  if (OUT) await A.screenshot({ path: OUT + '/shelf-admin.png' });
  await A.evaluate(() => GC.closeModal());
  await sync(A); await sync(B);
  pl = await L(B, 'plan');
  ok(pl.kind === 'raster' && pl.img && pl.visible, 'on Jo’s device the plan loads and comes on by itself');
  ok(pl.h === (await L(A, 'plan')).h, 'and hashes the same as Sam’s');
  // a third device joins: the default is on, the rest is on the shelf
  const C = await device('Kim', 'admin'); // a second admin: reorders the team's layers
  await sync(C);
  ok((await L(C, 'plan')).kind === 'raster' && (await L(C, 'plan')).visible && (await L(C, 'kml')).kind === 'stub', 'a new device: the on-for-everyone plan is loaded and shown, the KML stays on the shelf');
  ok(await C.evaluate(() => GC.layerById('plan').opacity === 0.85), 'it starts at the opacity it was added with');
  // switching it off yourself sticks
  await B.evaluate(() => GC.shelf.hide(GC.layerById('plan')));
  await A.evaluate(() => { const l = GC.layerById('plan'); l.name = 'Stage 2 plan (rev B)'; GC.markDirty(l.id); });
  await sync(A); await sync(B);
  ok(await B.evaluate(() => GC.layerById('plan').name === 'Stage 2 plan (rev B)' && !GC.layerById('plan').visible), 'a change from Sam comes in, and the plan stays off on Jo’s device (Jo switched it off)');

  // ----- Free space -----
  const before = await B.evaluate(() => JSON.stringify(GC.layerById('kml')).length);
  ok(await B.evaluate(() => GC.shelf.unload(GC.layerById('kml'))), 'Free space on Gas mains');
  k = await L(B, 'kml');
  ok(k.kind === 'stub' && k.stubGeo && k.n === null && k.h === hA.h, 'it is back on the shelf on Jo’s device, same hash');
  ok(await B.evaluate(() => Store.loadProject(GC.project.id).then(p => { const l = p.layers.find(x => x.id === 'kml'); return l.kind === 'stub' && !l.geojson; })), 'and stored without its data (' + before + ' bytes before)');
  const r1 = await rev(B); await sync(B);
  ok(await rev(B) === r1, 'freeing space uploads nothing');
  await B.evaluate(() => GC.shelf.show(GC.layerById('kml')));
  ok((await L(B, 'kml')).n === 200, 'switched on again: downloads again');

  // ----- admin removes -----
  await A.evaluate(() => GC.removeLayer('kml'));
  await sync(A); await sync(B); await sync(C);
  ok(!(await L(B, 'kml')) && !(await L(C, 'kml')), 'Sam removes Gas mains: it goes from everyone’s shelf (loaded or not)');
  // layer order kept on a member's device that has shelf layers off the list: drag a listed layer
  ok(await C.evaluate(() => { const ids = GC.project.layers.map(l => l.id); return ids.indexOf('mine') >= 0; }), 'Kim has the new layer on the shelf');
  // dragging layers in the list keeps the places of shelf layers that are not on this device (the order is the team's)
  await C.evaluate(() => { const l = GC.layerById('plan'); const ls = GC.project.layers; ls.splice(ls.indexOf(l), 1); ls.push(l); GC.applyLayerState(); GC.refreshLayers(); }); // plan on top, mine (stub) below it
  const ord0 = await C.evaluate(() => GC.project.layers.map(l => l.id));
  const g = await C.evaluate(id => { const r = document.querySelector('#layer-list .layer[data-id="' + id + '"] .grip').getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; }, ann);
  const tgt = await C.evaluate(() => { const r = document.querySelector('#layer-list .layer[data-id="plan"]').getBoundingClientRect(); return r.y + 4; });
  await C.mouse.move(g[0], g[1]); await C.mouse.down(); await C.mouse.move(g[0], g[1] - 10, { steps: 2 }); await C.mouse.move(g[0], tgt - 20, { steps: 6 }); await C.mouse.up();
  const ord1 = await C.evaluate(() => GC.project.layers.map(l => l.id));
  ok(ord1[ord1.length - 1] === ann && ord1.filter(x => x !== ann).join() === ord0.filter(x => x !== ann).join(), 'drag Annotations to the top: the others keep their order, the layer not on this device included (' + ord0.join(',') + ' → ' + ord1.join(',') + ')');
  ok(!errs.length, 'no page errors' + (errs.length ? ': ' + errs.join(' | ') : ''));
  await b.close();
})().catch(e => { console.log('FAIL ' + e.stack); process.exitCode = 1; process.exit(1); });
