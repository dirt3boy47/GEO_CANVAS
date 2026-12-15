// GeoCanvas permits, on an emulated iPad and iPhone.
// iPad: tag a water main layer for permit checks; Permits › New permit › Dig, draw the area with the measure tool, the
// form shows the clash with the water main; submit, approve (clash review must be ticked), issue (checklist, receiver
// signature), crew sign-on; tap the area on the map for its card; overlap and no-go clashes; team roles; two devices'
// logs merge; expiry alert badge; PDF (with QR link), CSV register, GeoJSON export; close out; the QR link opens it.
// iPhone: More › Permits, the register and a permit sheet fit the screen, a finger signs.
// Advanced mode off: no Permits button; a permit's sheet offers the crew only Sign on and Add note.
//   node tests/permits.js [outDir]     (NODE_PATH=/opt/node-tools/node_modules; writes screenshots and the PDF to outDir)
const { chromium, devices } = require('playwright');
const fs = require('fs'), path = require('path');
const serve = require('./serve');
let fails = 0;
const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) fails++; };
const out = process.argv[2];
const shot = async (p, n) => { if (out) await p.screenshot({ path: path.join(out, n + '.png') }); };

(async () => {
  const srv = await serve(), URL = 'http://127.0.0.1:' + srv.address().port + '/';
  const b = await chromium.launch();
  const C = [-27.5598, 151.9507];

  // ---------------- iPad ----------------
  {
    const dev = 'iPad Pro 11 landscape';
    const ctx = await b.newContext({ ...devices[dev] });
    await ctx.addInitScript(() => { if (!localStorage.getItem('gc.settings')) localStorage.setItem('gc.settings', JSON.stringify({ advanced: true })); localStorage.setItem('gc.welcomed', '1'); localStorage.setItem('gc.layout', 'tablet'); });
    await ctx.route(/arcgisonline|openstreetmap|opentopomap|spatial-gis|spatial-img|nominatim|google/, r => r.abort());
    const p = await ctx.newPage(); const errs = []; p.on('pageerror', e => errs.push(e.message));
    await p.goto(URL); await p.waitForFunction(() => window.GC && GC.project && GC.permits && GC.measure, null, { timeout: 60000 });
    await p.evaluate(c => GC.map.setView(c, 18, { animate: false }), C);
    const mb = await p.locator('#map').boundingBox(), cx = mb.x + mb.width / 2, cy = mb.y + mb.height / 2;

    // a water main through the middle of the screen, tagged as underground services in its layer options
    await p.evaluate(c => {
      const pt = (dx, dy) => { const q = GC.map.containerPointToLatLng(GC.map.latLngToContainerPoint(c).add([dx, dy])); return [q.lng, q.lat]; };
      const l = { id: 'wm1', name: 'Water mains', kind: 'vector', visible: true, opacity: 1, locked: false, style: {}, geojson: { type: 'FeatureCollection', features: [
        { type: 'Feature', properties: { name: 'DN150 water main' }, geometry: { type: 'LineString', coordinates: [pt(-400, 10), pt(400, 10)] } },
        { type: 'Feature', properties: { name: 'Far away main' }, geometry: { type: 'LineString', coordinates: [pt(-400, 300), pt(400, 300)] } }] } };
      GC.insertLayer(l); GC.renderLayer(l); GC.applyLayerState(); GC.refreshLayers();
      GC.layerOptions(l);
    }, C);
    ok(!!(await p.$('#lo-ptag')), dev + ': a GIS layer’s options have “Use in permit checks”');
    await p.selectOption('#lo-ptag', 'services'); await p.click('#modal [data-a=done]');
    ok(await p.evaluate(() => GC.layerById('wm1').permitTag === 'services'), dev + ': the layer is tagged as underground services');

    // per layer: its own distance and clash level, a badge in the layer list
    await p.evaluate(c => {
      const n = c[0] + 100 / 110574, l = { id: 'gas1', name: 'Gas mains', kind: 'vector', visible: true, opacity: 1, locked: false, style: {}, geojson: { type: 'FeatureCollection', features: [
        { type: 'Feature', properties: { name: 'DN100 gas main' }, geometry: { type: 'LineString', coordinates: [[c[1] - 0.002, n], [c[1] + 0.002, n]] } }] } };
      GC.insertLayer(l); GC.renderLayer(l); GC.applyLayerState(); GC.refreshLayers(); GC.layerOptions(l);
    }, C);
    const probe = () => p.evaluate(c => { const m = 1 / 110574, n = c[0] + 100 * m, kx = 1 / (111320 * Math.cos(c[0] * Math.PI / 180)), s = n - 7 * m, N = s - 8 * m, w = c[1] - 4 * kx, e = c[1] + 4 * kx;
      return GC.permits.clashes({ id: 'probe', type: 'dig', area: { type: 'Polygon', coordinates: [[[w, N], [e, N], [e, s], [w, s], [w, N]]] }, from: Date.now(), to: Date.now() + 864e5 })
        .filter(x => /gas/i.test(x.t)).map(x => x.lvl + ':' + x.d); }, C);
    ok(await p.isHidden('#lo-pmore'), dev + ': the distance and level appear only for underground services');
    await p.selectOption('#lo-ptag', 'services');
    ok(await p.isVisible('#lo-pdist') && (await p.inputValue('#lo-pdist')) === '5' && (await p.inputValue('#lo-plvl')) === 'warn', dev + ': underground services: clash within 5 m and warn, by default');
    ok((await probe()).length === 0, dev + ': a permit area 7 m from the gas main is no clash within 5 m');
    await p.fill('#lo-pdist', '10'); await p.dispatchEvent('#lo-pdist', 'change');
    let gc = await probe();
    ok(gc.length === 1 && /^warn:7(\.\d)? m from the area$/.test(gc[0]), dev + ': within 10 m it is a warning, 7 m away (' + gc + ')');
    await p.selectOption('#lo-plvl', 'stop');
    gc = await probe();
    ok(gc.length === 1 && /^stop:/.test(gc[0]) && /set to stop/.test(gc[0]), dev + ': set to Stop, it is a stop (' + gc + ')');
    await p.click('#modal [data-a=done]');
    const badges = await p.evaluate(() => [...document.querySelectorAll('#layer-list .layer, .layer')].map(li => { const b = li.querySelector('.lname .ptag'); return (li.querySelector('.lname') || {}).textContent + '|' + (b ? b.className + '|' + b.title : ''); }));
    ok(badges.some(t => /Gas mains/.test(t) && /ptag stop/.test(t) && /stops within 10 m/.test(t) && /⚡10m/.test(t)) && badges.some(t => /Water mains/.test(t) && /ptag warn/.test(t) && /warns within 5 m/.test(t)), dev + ': the layer list shows a badge on tagged layers, with distance and level (' + badges.filter(t => /ptag/.test(t)).join(' ; ') + ')');
    ok(await p.evaluate(() => { const l = GC.layerById('gas1'); return l.permitDist === 10 && l.permitLevel === 'stop'; }), dev + ': the distance and level are kept on the layer');

    // habitat / cultural heritage: a warning (never a stop) when a permit area overlaps it, or within a distance if set
    await p.evaluate(c => {
      const m = 1 / 110574, kx = 1 / (111320 * Math.cos(c[0] * Math.PI / 180)), n = c[0] + 200 * m, sq = (e0, n0, e1, n1) => [[[c[1] + e0 * kx, n + n0 * m], [c[1] + e1 * kx, n + n0 * m], [c[1] + e1 * kx, n + n1 * m], [c[1] + e0 * kx, n + n1 * m], [c[1] + e0 * kx, n + n0 * m]]];
      const l = { id: 'hab1', name: 'Koala_Habitat_20260129', kind: 'vector', visible: true, opacity: 1, locked: false, style: {}, geojson: { type: 'FeatureCollection', features: [
        { type: 'Feature', properties: { name: 'Koala habitat A' }, geometry: { type: 'Polygon', coordinates: sq(-20, -20, 0, 20) } },
        { type: 'Feature', properties: { name: 'Scar tree site' }, geometry: { type: 'Polygon', coordinates: sq(18, -5, 25, 5) } }] } };
      GC.insertLayer(l); GC.renderLayer(l); GC.applyLayerState(); GC.refreshLayers(); GC.layerOptions(l);
    }, C);
    const hab = () => p.evaluate(c => { const m = 1 / 110574, kx = 1 / (111320 * Math.cos(c[0] * Math.PI / 180)), n = c[0] + 200 * m, w = c[1] - 5 * kx, e = c[1] + 10 * kx;
      return GC.permits.clashes({ id: 'hp', type: 'dig', area: { type: 'Polygon', coordinates: [[[w, n - 5 * m], [e, n - 5 * m], [e, n + 5 * m], [w, n + 5 * m], [w, n - 5 * m]]] }, from: Date.now(), to: Date.now() + 864e5, f: { byda: '1', b: [] } })
        .filter(x => x.kind === 'habitat').map(x => x.lvl + ':' + x.t + ':' + x.d); }, C);
    ok(/Habitat \/ cultural heritage: warn/.test(await p.textContent('#lo-ptag')), dev + ': Use in permit checks offers Habitat / cultural heritage');
    await p.selectOption('#lo-ptag', 'habitat');
    ok(await p.isVisible('#lo-pdist') && (await p.inputValue('#lo-pdist')) === '0' && await p.isHidden('#lo-plvlw') && /Warn within \(m, 0 = only when it overlaps\)/.test(await p.textContent('#lo-pmore')), dev + ': habitat: a distance (0 = only when it overlaps) and no stop option');
    let hc = await hab();
    ok(hc.length === 1 && /^warn:Koala habitat A \(Koala_Habitat_20260129\):the permit area overlaps it/.test(hc[0]), dev + ': a permit overlapping the habitat is a warning, not a stop (' + hc.join(' ; ') + ')');
    await p.fill('#lo-pdist', '10'); await p.dispatchEvent('#lo-pdist', 'change');
    hc = await hab();
    ok(hc.length === 2 && hc.every(x => /^warn:/.test(x)) && hc.some(x => /Scar tree site.*:8 m from the area/.test(x)), dev + ': within 10 m the heritage site 8 m away warns too (' + hc.join(' ; ') + ')');
    await p.click('#modal [data-a=done]');
    ok(await p.evaluate(() => { const b = [...document.querySelectorAll('.lname .ptag.habitat')]; return b.length === 1 && /🌿10m/.test(b[0].textContent) && /habitat \/ cultural heritage, warns within 10 m/.test(b[0].title); }), dev + ': its badge in the layer list is 🌿 with the distance');
    await p.evaluate(() => { GC.removeLayer('hab1'); GC.refreshLayers(); });

    // the assets in and near a permit area: name, type from its code, chainage along the design line, service
    const assetList = await p.evaluate(c => {
      const lon = c[1], lat = c[0] + 100 / 110574, kx = 1 / (111320 * Math.cos(c[0] * Math.PI / 180)), m = 1 / 110574;
      const line = [[lon - 50 * kx, lat - 30 * m], [lon + 50 * kx, lat - 30 * m]]; // a design main 30 m south of the gas main, west to east, CH 1000 at its west end
      GC.insertLayer({ id: 'dm1', name: 'Design water', kind: 'vector', visible: true, opacity: 1, style: {}, geojson: { type: 'FeatureCollection', features: [
        { type: 'Feature', properties: { name: 'PTW-01 DN600 DICL', '@ch0': 1000 }, geometry: { type: 'LineString', coordinates: line } },
        { type: 'Feature', properties: { name: 'AV TYPE 1A', string: 'PTW-01 DN600 DICL' }, geometry: { type: 'Point', coordinates: [lon + 10 * kx, lat - 30 * m] } },
        { type: 'Feature', properties: { name: 'Telstra pit', OWNER: 'Telstra' }, geometry: { type: 'Point', coordinates: [lon, lat - 28 * m] } },
        { type: 'Feature', properties: { name: 'DN100 gas offtake' }, geometry: { type: 'LineString', coordinates: [[lon - 5 * kx, lat - 20 * m], [lon - 5 * kx, lat - 40 * m]] } }] } });
      const sq = [[lon - 15 * kx, lat - 40 * m], [lon + 15 * kx, lat - 40 * m], [lon + 15 * kx, lat - 20 * m], [lon - 15 * kx, lat - 20 * m], [lon - 15 * kx, lat - 40 * m]];
      const r = GC.permits.assets({ id: 'pa', type: 'dig', area: { type: 'Polygon', coordinates: [sq] } }).map(a => [a.name, a.type, GC.permits.assetCh(a), GC.permits.assetService(a)].join(' | '));
      GC.removeLayer('dm1'); return r;
    }, C);
    const al = n => assetList.find(t => t.indexOf(n) === 0) || '';
    ok(/\| Air valve \| CH 1\+060\.0 \| Water/.test(al('AV TYPE 1A')), dev + ': a permit’s assets: the air valve by its code, at its chainage along the main (' + al('AV TYPE 1A') + ')');
    ok(/\| Pit \| CH 1\+050\.0 · 2(\.0)? m L of PTW-01 DN600 DICL \| Telecommunications · Telstra/.test(al('Telstra pit')), dev + ': a pit off the main: chainage and offset, its service and owner (' + al('Telstra pit') + ')');
    ok(/\| Gas pipe DN100 \| crosses at CH 1\+045\.0 of PTW-01/.test(al('DN100 gas offtake')), dev + ': a gas line where it crosses the main (' + al('DN100 gas offtake') + ')');
    ok(/\| Water pipe DN600 DICL \| CH 1\+030\.0 to 1\+070\.0/.test(al('PTW-01')), dev + ': the main itself with the chainages within reach of the area (' + al('PTW-01') + ')');

    // straight after an import: the toast offers Use in permit checks…, for each new layer
    await p.evaluate(c => GC.importFiles([new File([JSON.stringify({ type: 'FeatureCollection', features: [{ type: 'Feature', properties: { name: 'Heritage site' }, geometry: { type: 'Polygon', coordinates: [[[c[1], c[0] - 0.003], [c[1] + 0.001, c[0] - 0.003], [c[1] + 0.001, c[0] - 0.004], [c[1], c[0] - 0.003]]] } }] })], 'Heritage areas.geojson')]), C);
    await p.waitForSelector('.toast .toast-act', { timeout: 15000 });
    ok(/Imported “Heritage areas”/.test(await p.textContent('.toast:has(.toast-act)')) && /Use in permit checks/.test(await p.textContent('.toast .toast-act')), dev + ': after an import the toast offers “Use in permit checks…”');
    await p.click('.toast .toast-act');
    await p.waitForSelector('#modal .ptag-layer');
    ok(/Heritage areas/.test(await p.textContent('#modal .ptag-layer')), dev + ': it lists the imported layer with the permit check choices');
    await p.selectOption('#modal [id$=-ptag]', 'habitat');
    ok(await p.isVisible('#modal [id$=-pdist]') && (await p.inputValue('#modal [id$=-pdist]')) === '0' && await p.isHidden('#modal [id$=-plvlw]'), dev + ': the import dialog offers Habitat / cultural heritage too, warning only');
    await p.selectOption('#modal [id$=-ptag]', 'nogo'); await p.click('#modal [data-a=ok]');
    ok(await p.evaluate(() => GC.project.layers.find(l => l.name === 'Heritage areas').permitTag === 'nogo'), dev + ': and tags it as a no-go zone');
    await p.evaluate(() => { GC.removeLayer('gas1'); GC.removeLayer(GC.project.layers.find(l => l.name === 'Heritage areas').id); GC.refreshLayers(); GC.map.setView([-27.5598, 151.9507], 18, { animate: false }); });

    // Permits › New permit › Dig
    await p.click('#btn-permits');
    ok(/No permits yet/.test(await p.textContent('#modal')), dev + ': the Permits register opens, empty');
    await p.click('#modal [data-a=new]');
    ok((await p.$$('#modal .pm-type')).length === 5, dev + ': New permit offers the five kinds');
    await p.click('#modal [data-t=dig]');
    // step 1: frame the plan sheet, like Share › Plan sheet
    await p.waitForSelector('#plan-bar');
    ok(/frame the plan/.test(await p.textContent('#plan-bar')) && !!(await p.$('#plan-frame')) && !!(await p.$('#plan-bar [data-a=skip]')), dev + ': first the plan sheet frame (A3/A4, scale), with No plan sheet');
    await p.selectOption('#pl-paper', 'a3'); await p.selectOption('#pl-scale', '0');
    await p.evaluate(() => GC.map.setView(GC.map.getCenter(), GC.map.getZoom(), { animate: false }));
    const fr = await p.textContent('#plan-frame .pf-lab');
    await shot(p, 'permit-frame');
    await p.click('#plan-bar [data-a=next]');
    // step 2: draw the area inside it
    await p.waitForSelector('#measure-panel:not([hidden])');
    ok(!(await p.$('#plan-bar')) && await p.evaluate(() => [...document.querySelectorAll('.pm-sheet-tip')].some(t => /Plan sheet · 1:[\d,]+ at A3/.test(t.textContent))), dev + ': Next: the sheet stays on the map as an outline (' + fr + ') while the area is drawn');
    ok(/Draw the excavation area/.test(await p.textContent('#ms-title')) && (await p.textContent('#ms-action')) === 'Use this area' && await p.evaluate(() => document.getElementById('ms-mode').hidden), dev + ': the measure panel asks for the excavation area (' + await p.textContent('#ms-title') + ')');
    for (const [dx, dy] of [[-80, -60], [80, -60], [80, 60], [-80, 60]]) { await p.mouse.click(cx + dx, cy + dy); await p.waitForTimeout(120); }
    await p.click('#ms-action');
    await p.waitForSelector('#modal .pm-form');
    await p.waitForTimeout(300); // (the sheet's label fades out)
    ok(new RegExp('Plan sheet ' + fr.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).test(await p.textContent('#modal .sub')) && !/goes outside/.test(await p.textContent('#modal .sub')) && await p.evaluate(() => !document.querySelector('.pm-sheet-tip')), dev + ': the form names the plan sheet (' + fr + '), the area is inside it, the outline is gone');
    const formTxt = await p.textContent('#pf-clash');
    ok(/DN150 water main/.test(formTxt) && /runs through the area/.test(formTxt) && !/Far away/.test(formTxt), dev + ': the form’s clash check finds the water main through the area, not the far one');
    ok(/No Before You Dig job number/.test(formTxt), dev + ': and flags the missing Before You Dig number');
    await p.fill('#pf-title', 'Trench for new hydrant'); await p.fill('#pf-holder', 'Alex Crew'); await p.fill('#pf-byda', '34567890');
    await p.fill('#pf-bydaDate', new Date().toISOString().slice(0, 10)); await p.dispatchEvent('#pf-bydaDate', 'change');
    await p.click('#modal [data-a=pb-y]'); // Part B of the Permit to Excavate: all Y (tests/pte.js covers the questionnaire)
    ok(!/Before You Dig/.test(await p.textContent('#pf-clash')), dev + ': with a fresh Before You Dig number the warning goes');
    await shot(p, 'permit-form');
    await p.click('#modal [data-a=ok]');
    await p.waitForSelector('#modal .pm-sheet');
    let sheet = await p.textContent('#modal');
    const no = (sheet.match(/PTE-\d{6}-[A-Z0-9]{3}/) || [])[0];
    ok(!!no && /Awaiting approval/.test(sheet) && /Trench for new hydrant/.test(sheet), dev + ': submitting raises ' + no + ', awaiting approval');
    ok(/Assets in and near the area \(\d+\)/.test(sheet) && /DN150 water main/.test(await p.textContent('#modal .pm-assets')), dev + ': the permit lists the assets in and near its area');
    const lay = await p.evaluate(() => { const l = GC.project.layers.find(x => x.kind === 'permits'); const v = GC.views[l.id]; let n = 0; v.group.eachLayer(x => { if (x._gcPermit) n++; }); return { n, k: GC.kindLabel(l), c: GC.layerCount(l) }; });
    ok(lay.n === 1 && lay.k === 'Permits' && /1 permit · 1 open/.test(lay.c), dev + ': a Permits layer shows its area on the map (' + lay.c + ')');

    // approve: the clash review must be ticked
    const sig = async () => { await p.locator('#modal .pm-sig').scrollIntoViewIfNeeded(); const s = await p.locator('#modal .pm-sig').boundingBox(); await p.mouse.move(s.x + 30, s.y + 80); await p.mouse.down(); for (let i = 1; i <= 12; i++) await p.mouse.move(s.x + 30 + i * 20, s.y + 80 + (i % 2 ? -30 : 25)); await p.mouse.up(); };
    await p.click('#modal [data-act=approve]');
    ok(!!(await p.$('#ps-rev')), dev + ': approving shows the clash check with a “reviewed” tick');
    await p.click('#modal [data-a=ok]');
    ok(/reviewed the clashes/.test(await p.textContent('#ps-err')), dev + ': approving without ticking it is refused');
    await p.check('#ps-rev'); await p.fill('#ps-cond', 'Pothole the main by vacuum before any machine digs.');
    for (const c of await p.$$('#modal [data-c]')) await c.check(); // Part C
    await p.fill('#ps-name', 'Jordan Issuer'); await sig();
    await p.click('#modal [data-a=ok]');
    await p.waitForSelector('#modal .pm-sheet');
    sheet = await p.textContent('#modal');
    ok(/Approved, to issue/.test(sheet) && /Pothole the main/.test(sheet), dev + ': approved, with the approver’s condition added');

    // issue: checklist and signature
    await p.click('#modal [data-act=issue]');
    await p.click('#modal [data-a=ok]');
    ok(/signature is needed/.test(await p.textContent('#ps-err')), dev + ': and the receiver’s signature');
    await sig(); await shot(p, 'permit-issue');
    await p.click('#modal [data-a=ok]');
    await p.waitForSelector('#modal .pm-sheet');
    sheet = await p.textContent('#modal');
    ok(/Active/.test(sheet) && /Issued/.test(sheet), dev + ': issued (Part D accepted): active');
    const issueSig = await p.evaluate(() => { const x = GC.permits.all()[0].p.log.find(e => e.act === 'issue'); return x && x.sig && x.sig.length; });
    ok(issueSig > 500 && issueSig < 40000, dev + ': the signature is kept as a small picture (' + issueSig + ' chars)');

    // crew sign-on
    await p.click('#modal [data-act=signon]');
    await p.fill('#ps-name', 'Sam Taylor'); await p.fill('#ps-role', 'Hydro-vac operator'); await sig();
    await p.click('#modal [data-a=ok]'); await p.waitForSelector('#modal .pm-sheet');
    ok(/Crew signed on \(1\)/.test(await p.textContent('#modal')) && /Sam Taylor/.test(await p.textContent('#modal .pm-crew')) && /Hydro-vac operator/.test(await p.textContent('#modal .pm-crew')), dev + ': a crew member signs on');
    await shot(p, 'permit-sheet');
    await p.click('#modal [data-a=done]');

    // tap the area on the map: its card, then the sheet
    await p.evaluate(() => GC.setMode('nav'));
    await p.mouse.click(cx + 40, cy - 30); await p.waitForTimeout(500);
    const card = await p.evaluate(() => { const c = document.querySelector('.gc-card'); return c ? c.innerText : ''; });
    ok(card.indexOf(no) >= 0 && /Open permit/.test(card), dev + ': tapping the area opens the permit’s card');
    await p.click('.gc-card [data-a=open]'); await p.waitForSelector('#modal .pm-sheet');
    ok((await p.textContent('#modal')).indexOf(no) >= 0, dev + ': Open permit opens its sheet');
    await p.click('#modal [data-a=done]');

    // overlapping permit and a no-go zone (added directly), then the clash check of the first permit
    const cl = await p.evaluate(() => {
      const x = GC.permits.all()[0], l = x.l, a = x.p.area, ring = a.coordinates[0], t = Date.now();
      const shift = (d) => ({ type: 'Polygon', coordinates: [ring.map(c => [c[0] + d, c[1]])] });
      const ev = (act, uid) => ({ id: Math.random().toString(36).slice(2), t: t - 1000, act, by: 'Other person', uid: uid || 'other' });
      l.permits = l.permits.concat([
        { id: 'p2', no: 'PTW-000000-AAA', type: 'ptw', title: 'Hot work on valve pit', area: shift(0.00005), from: t - 3600e3, to: t + 3 * 864e5, f: {}, log: [ev('raise')], edited: t },
        { id: 'p3', no: 'NOGO-000000-BBB', type: 'nogo', title: 'Scar tree', area: shift(-0.00005), from: t - 864e5, to: null, f: { reason: 'Cultural heritage' }, log: [ev('raise'), ev('approve', 'admin')], edited: t },
        { id: 'p4', no: 'LA-000000-CCC', type: 'access', title: 'Old access', area: shift(0.00005), from: t - 9 * 864e5, to: t - 864e5, f: {}, log: [ev('raise'), ev('approve', 'admin')], edited: t }]);
      GC.renderLayer(l); GC.applyLayerState(); GC.markDirty(l.id);
      return GC.permits.clashes(x.p).map(c => c.lvl + ':' + c.kind + ':' + c.t);
    });
    ok(cl.some(c => /^warn:permit:PTW permit PTW-000000-AAA/.test(c)), dev + ': an overlapping open permit on the same dates is a clash');
    ok(cl[0] && /^stop:nogo:No-go zone NOGO-000000-BBB/.test(cl[0]), dev + ': a no-go zone over the area is a stop, listed first');
    ok(!cl.some(c => /LA-000000-CCC/.test(c)), dev + ': an expired permit is not a clash');
    const st = await p.evaluate(() => ['p2', 'p3', 'p4'].map(id => GC.permits.status(GC.permits.find(id).p).k));
    ok(st.join() === 'raised,nogo,expired', dev + ': statuses: awaiting approval, no-go in force, expired (' + st.join() + ')');

    // expiry alerts: badge on the Permits button
    const badge = await p.evaluate(() => { GC.permits.alerts(true); const b = document.querySelector('#btn-permits .pm-count'); return b && !b.hidden ? +b.textContent : 0; });
    ok(badge >= 1, dev + ': the Permits button shows how many need attention (' + badge + ')');

    // team roles: a member cannot approve; an admin cannot approve their own; another admin can
    const roles = await p.evaluate(() => {
      const realTeam = GC.cloud.team, realSigned = GC.cloud.signedIn, r = {};
      GC.cloud.signedIn = () => true;
      const can = () => { GC.permits.sheet('p2'); const s = !!document.querySelector('#modal [data-act=approve]'), h = (document.querySelector('#modal .pm-sheet') || {}).innerText || ''; GC.closeModal(); return [s, h]; };
      GC.cloud.team = () => ({ id: 't', name: 'T', role: 'member' }); r.member = can();
      GC.cloud.team = () => ({ id: 't', name: 'T', role: 'admin' }); r.adminOther = can();
      const me = GC.settings.cloud && GC.settings.cloud.user; GC.settings.cloud = Object.assign({}, GC.settings.cloud, { user: { id: 'other', name: 'Other person' } }); r.adminOwn = can();
      GC.settings.cloud.user = me; if (!me) delete GC.settings.cloud.user;
      GC.cloud.team = realTeam; GC.cloud.signedIn = realSigned;
      return r;
    });
    ok(!roles.member[0] && /Only a team admin or the owner/.test(roles.member[1]), dev + ': a team member cannot approve');
    ok(roles.adminOther[0], dev + ': an admin can approve someone else’s permit');
    ok(!roles.adminOwn[0] && /another admin or the owner/.test(roles.adminOwn[1]), dev + ': an admin cannot approve their own');

    // two devices change the same permit offline: both log entries survive the merge
    const merged = await p.evaluate(() => {
      const T = GC.cloud._test, l = GC.permits.all()[0].l, base = JSON.parse(JSON.stringify(l)), bi = T.info(base), be = { p: bi.p, k: {} };
      bi.keys.forEach((k, i) => { be.k[k] = bi.ih[i]; });
      const mk = (who, t) => { const o = JSON.parse(JSON.stringify(base)); o.permits[0].log.push({ id: who, t, act: 'note', by: who, uid: who, note: who }); o.permits[0].edited = t; return o; };
      const m = T.mergeLayer(mk('here', Date.now()), mk('there', Date.now() + 1), be);
      return m.permits[0].log.filter(e => e.act === 'note').map(e => e.note).join();
    });
    ok(merged === 'here,there', dev + ': two devices’ changes to one permit merge, keeping both log entries (' + merged + ')');

    // PDF with the QR link
    await p.evaluate(() => { window.__pdf = null; GC.saveBlob = (blob, name) => blob.arrayBuffer().then(a => { window.__pdf = { name, bytes: Array.from(new Uint8Array(a)) }; }); });
    await p.evaluate(() => GC.permits.sheet(GC.permits.all()[0].p.id));
    await p.click('#modal [data-a=pdf]');
    await p.waitForSelector('#modal [data-a=save]', { timeout: 60000 }).catch(() => {});
    ok(/Permit PDF ready/.test(await p.textContent('#modal')), dev + ': PDF permit is made');
    await p.click('#modal [data-a=save]'); await p.waitForFunction(() => window.__pdf, null, { timeout: 10000 }).catch(() => {});
    const pdf = await p.evaluate(() => window.__pdf);
    const buf = pdf ? Buffer.from(pdf.bytes) : Buffer.alloc(0), txt = buf.toString('latin1');
    ok(txt.indexOf('(' + no + ') Tj') >= 0 && /\(Trench for new hydrant\) Tj/.test(txt) && txt.indexOf('(CREW SIGN-ON \\(1\\)) Tj') >= 0 && /\(Sam Taylor\) Tj/.test(txt), dev + ': it has the number, title and crew sign-on');
    ok(txt.indexOf('CHECKLIST') < 0, dev + ': a Permit to Excavate’s PDF leaves out the checklist (its Part J lists it)');
    ok(/#permit=/.test(txt) && /Scan to open in GeoCanvas/.test(txt), dev + ': it has the QR code and link to open the permit');
    ok((txt.match(/\/Subtype \/Image/g) || []).length >= 4, dev + ': with the map, the plan sheet and the signatures as pictures');
    ok(/\/MediaBox \[0 0 1190\.55 841\.89\]/.test(txt) && /\/MediaBox \[0 0 595\.28 841\.89\]/.test(txt) && txt.indexOf('(' + no + ' \\267 Trench') >= 0, dev + ': the last page is the A3 plan sheet, titled with the permit');
    if (out && pdf) fs.writeFileSync(path.join(out, 'permit.pdf'), buf);

    // CSV register and GeoJSON export
    await p.evaluate(() => { window.__csv = null; GC.saveBlob = (blob, name) => blob.text().then(t => { window.__csv = { name, t }; }); GC.permits.csv(); });
    await p.waitForFunction(() => window.__csv, null, { timeout: 5000 }).catch(() => {});
    const csv = await p.evaluate(() => window.__csv);
    ok(csv && /permits\.csv$/.test(csv.name) && /^﻿?Number,Type,Title,Status/.test(csv.t) && csv.t.split('\r\n').length === 5 && csv.t.indexOf(no) > 0, dev + ': Register (CSV) lists every permit');
    const gj = await p.evaluate(() => { const l = GC.permits.all()[0].l; return JSON.parse(Exporters.geojson(GC.project, [l.id])).features.map(f => f.geometry.type + ':' + f.properties.permit_no + ':' + f.properties.status); });
    ok(gj.length === 4 && gj.every(s => /^Polygon:/.test(s)), dev + ': GeoJSON export has the permit areas with number and status');

    // the QR link opens the permit in the app
    const link = (txt.match(/\(([^()]*#permit=[^()]*)\)/) || [])[1];
    await p.waitForTimeout(1200); // saved
    await p.evaluate(() => GC.saveNow());
    await p.goto(link.replace(/^https?:\/\/[^/]+\//, URL)); await p.waitForFunction(() => window.GC && GC.project && GC.permits, null, { timeout: 60000 });
    await p.waitForSelector('#modal .pm-sheet', { timeout: 5000 }).catch(() => {});
    ok(((await p.textContent('#modal').catch(() => '')) || '').indexOf(no) >= 0, dev + ': opening the QR link opens that permit');

    // close out: then hidden unless “Show closed” is on
    await p.click('#modal [data-act=close]');
    for (const c of await p.$$('#modal [data-c]')) await c.check();
    await p.fill('#ps-name', 'Site manager'); await sig();
    await p.click('#modal [data-a=ok]'); await p.waitForSelector('#modal .pm-step');
    await p.fill('#ps-name', 'Jordan Issuer'); await sig(); // Part F
    await p.click('#modal [data-a=ok]'); await p.waitForSelector('#modal .pm-sheet');
    ok(/Closed/.test(await p.textContent('#modal .pm-badge')), dev + ': close-out closes the permit');
    const shown = await p.evaluate(() => { const l = GC.permits.all()[0].l, cnt = () => { let n = 0; GC.views[l.id].group.eachLayer(x => { if (x._gcPermit && x._gcPermit.id === GC.permits.all()[0].p.id) n++; }); return n; }; const a = cnt(); l.showClosed = true; GC.renderLayer(l); const b2 = cnt(); l.showClosed = false; GC.renderLayer(l); return [a, b2]; });
    ok(shown[0] === 0 && shown[1] === 1, dev + ': a closed permit leaves the map unless “Show closed” is on');
    ok(errs.length === 0, dev + ': no page errors' + (errs.length ? ': ' + errs.join(' | ') : ''));
    await ctx.close();
  }

  // ---------------- iPhone ----------------
  {
    const dev = 'iPhone 13';
    const ctx = await b.newContext({ ...devices[dev] });
    await ctx.addInitScript(() => { if (!localStorage.getItem('gc.settings')) localStorage.setItem('gc.settings', JSON.stringify({ advanced: true })); localStorage.setItem('gc.welcomed', '1'); });
    await ctx.route(/arcgisonline|openstreetmap|opentopomap|spatial-gis|spatial-img|nominatim|google/, r => r.abort());
    const p = await ctx.newPage(); const errs = []; p.on('pageerror', e => errs.push(e.message));
    await p.goto(URL); await p.waitForFunction(() => window.GC && GC.project && GC.permits, null, { timeout: 60000 });
    await p.evaluate(c => {
      GC.map.setView(c, 18, { animate: false });
      const r = [[-60, -50], [60, -50], [60, 50], [-60, 50], [-60, -50]].map(d => { const q = GC.map.containerPointToLatLng(GC.map.latLngToContainerPoint(c).add(d)); return [q.lng, q.lat]; }), t = Date.now();
      const l = { id: 'pl', name: 'Permits', kind: 'permits', visible: true, opacity: 1, locked: false, permits: [{ id: 'q1', no: 'PTW-261210-XYZ', type: 'ptw', title: 'Confined space entry, pump station wet well', revalidate: true, area: { type: 'Polygon', coordinates: [r] }, from: t - 3600e3, to: t + 864e5, f: { work: ['Confined space'] }, log: [{ id: 'a', t: t - 3000, act: 'raise', by: 'X', uid: 'x' }, { id: 'b', t: t - 2000, act: 'approve', by: 'Y', uid: 'y' }, { id: 'c', t: t - 1000, act: 'issue', by: 'Y', uid: 'y', check: [true, true, true, true, true, true] }], edited: t }] };
      GC.insertLayer(l, true); GC.renderLayer(l); GC.applyLayerState(); GC.refreshLayers();
    }, C);
    await p.click('#phone-bar [data-t=more]');
    await p.click('[data-m=permits]');
    await p.waitForSelector('#modal .pm-reg');
    const W = devices[dev].viewport.width, fits = async () => p.evaluate(w => { const m = document.getElementById('modal').getBoundingClientRect(); return m.left >= -1 && m.right <= w + 1 && document.getElementById('modal').scrollWidth <= m.width + 2; }, W);
    ok(await fits() && /PTW-261210-XYZ/.test(await p.textContent('#modal')), dev + ': More › Permits opens the register, which fits the screen');
    await shot(p, 'permit-reg-phone');
    await p.click('#modal .pm-row'); await p.waitForSelector('#modal .pm-sheet');
    ok(await fits(), dev + ': the permit sheet fits the screen');
    await p.click('#modal [data-act=signon]');
    await p.fill('#ps-name', 'Jo Finger');
    const s = await p.locator('#modal .pm-sig').boundingBox(), cdp = await ctx.newCDPSession(p);
    const touch = (type, x, y) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y }] });
    await touch('touchStart', s.x + 20, s.y + 60); for (let i = 1; i < 10; i++) await touch('touchMove', s.x + 20 + i * 25, s.y + 60 + (i % 2 ? -20 : 20)); await touch('touchEnd');
    await shot(p, 'permit-sign-phone');
    await p.click('#modal [data-a=ok]');
    await p.waitForSelector('#modal .pm-sheet', { timeout: 3000 }).catch(() => {});
    ok(/Jo Finger/.test(await p.textContent('#modal').catch(() => '')), dev + ': a finger signature signs on');
    // a new land access permit drawn with taps
    await p.click('#modal [data-a=done]');
    await p.evaluate(() => GC.permits.create('access'));
    await p.waitForSelector('#plan-bar [data-a=skip]');
    ok(await p.evaluate(() => { const b = document.getElementById('plan-bar').getBoundingClientRect(); return b.bottom <= innerHeight && b.right <= innerWidth; }), dev + ': the plan sheet step fits the phone screen');
    await p.click('#plan-bar [data-a=skip]');
    await p.waitForSelector('#measure-panel:not([hidden])');
    const mb = await p.locator('#map').boundingBox(), mx = mb.x + mb.width / 2, my = (await p.locator('#measure-panel').boundingBox()).y - 110;
    await p.evaluate(() => { document.getElementById('toasts').innerHTML = ''; });
    for (const [dx, dy] of [[-70, -40], [70, -40], [0, 50]]) { await p.mouse.click(mx + dx, my + dy); await p.waitForTimeout(150); } // emulated touch taps do not reach Leaflet as clicks
    await shot(p, 'permit-draw-phone');
    const msOk = await p.evaluate(() => { const b = document.getElementById('ms-action'); const r = b.getBoundingClientRect(); return !b.disabled && r.bottom <= innerHeight && r.top >= 0; });
    ok(msOk, dev + ': three taps make the area and “Use this area” is on screen');
    await p.click('#ms-action'); await p.waitForSelector('#modal .pm-form');
    ok(await fits() && !!(await p.$('#pf-landholder')), dev + ': the land access form opens and fits the screen');
    ok(/No plan sheet/.test(await p.textContent('#modal .sub')), dev + ': without a plan sheet the form offers to add one');
    ok(errs.length === 0, dev + ': no page errors' + (errs.length ? ': ' + errs.join(' | ') : ''));
    await ctx.close();
  }
  // ---------------- Advanced mode off (crew) ----------------
  {
    const dev = 'iPad Pro 11 landscape';
    const ctx = await b.newContext({ ...devices[dev] });
    await ctx.addInitScript(() => { localStorage.setItem('gc.welcomed', '1'); localStorage.setItem('gc.layout', 'tablet'); });
    await ctx.route(/arcgisonline|openstreetmap|opentopomap|spatial-gis|spatial-img|nominatim|google/, r => r.abort());
    const p = await ctx.newPage(); const errs = []; p.on('pageerror', e => errs.push(e.message));
    await p.goto(URL); await p.waitForFunction(() => window.GC && GC.project && GC.permits, null, { timeout: 60000 });
    ok(!(await p.evaluate(() => GC.advanced())) && await p.evaluate(() => getComputedStyle(document.getElementById('btn-permits')).display === 'none'), dev + ': without Advanced mode there is no Permits button');
    await p.evaluate(c => {
      GC.map.setView(c, 18, { animate: false });
      const r = [[-60, -50], [60, -50], [60, 50], [-60, 50], [-60, -50]].map(d => { const q = GC.map.containerPointToLatLng(GC.map.latLngToContainerPoint(c).add(d)); return [q.lng, q.lat]; }), t = Date.now();
      const base = { type: 'ptw', area: { type: 'Polygon', coordinates: [r] }, from: t - 3600e3, to: t + 864e5, f: {}, edited: t };
      const l = { id: 'pc', name: 'Permits', kind: 'permits', visible: true, opacity: 1, locked: false, permits: [
        Object.assign({}, base, { id: 'c1', no: 'PTW-CREW-1', title: 'Trenching', log: [{ id: 'a', t: t - 3000, act: 'raise', by: 'X', uid: 'x' }, { id: 'b', t: t - 2000, act: 'approve', by: 'Y', uid: 'y' }, { id: 'c', t: t - 1000, act: 'issue', by: 'Y', uid: 'y', check: [true, true, true, true, true, true] }] }),
        Object.assign({}, base, { id: 'c2', no: 'PTW-CREW-2', title: 'Hot work', log: [{ id: 'd', t: t - 3000, act: 'raise', by: 'X', uid: 'x' }] })] };
      GC.insertLayer(l, true); GC.renderLayer(l); GC.applyLayerState(); GC.refreshLayers();
    }, C);
    const acts = id => p.evaluate(i => { GC.permits.sheet(i); return [].map.call(document.querySelectorAll('#modal .pm-acts [data-act]'), b => b.getAttribute('data-act')).join(','); }, id);
    ok((await acts('c1')) === 'signon,note', dev + ': an issued permit offers the crew only Sign on and Add note');
    ok(/Approving, issuing, suspending and closing permits are in Advanced mode/.test(await p.textContent('#modal')), dev + ': and says where the rest is');
    await shot(p, 'permit-crew');
    await p.evaluate(() => GC.closeModal && GC.closeModal());
    ok((await acts('c2')) === 'note', dev + ': a permit waiting for approval can\'t be approved without Advanced mode');
    ok(errs.length === 0, dev + ': no page errors' + (errs.length ? ': ' + errs.join(' | ') : ''));
    await ctx.close();
  }
  await b.close(); srv.close();
  console.log(fails ? fails + ' FAILED' : 'ALL PASS'); process.exit(fails ? 1 : 0);
})();
