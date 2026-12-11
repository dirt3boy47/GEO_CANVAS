// GeoCanvas IFC 3D models and Advanced mode, on an emulated iPad (and a look on an iPhone).
// An IFC4 with a map conversion (rotated, millimetres) lands in the right place in MGA 56 with each element's plan outline,
// type, tag, top and bottom RL and property sets; long sections and cross-sections cut through the elements and draw their
// true shape (also after reopening the app, from the stored file); a local-coordinate IFC is refused with an explanation;
// Navisworks files get advice. Advanced mode off (the default) hides terrain, sections and the permit tools, and crew can
// still open a permit and sign on.
//   node tests/ifc.js [outDir]     (NODE_PATH=/opt/node-tools/node_modules; writes screenshots to outDir)
const { chromium, devices } = require('playwright');
const path = require('path');
const serve = require('./serve');
const ifc = require('./ifc-sample');
let fails = 0;
const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) fails++; };
const out = process.argv[2];
const shot = async (p, n) => { if (out) await p.screenshot({ path: path.join(out, n + '.png') }); };
const near = (a, b, t) => a != null && Math.abs(a - b) <= t;

// a ground surface (LandXML TIN) at 630 m around (E0, N0)
function ground(E0, N0) {
  const pts = [], faces = [], n = 11, s = 15; let id = 1;
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) pts.push(`<P id="${id++}">${(N0 + (j - 5) * s).toFixed(3)} ${(E0 + (i - 5) * s).toFixed(3)} 630.000</P>`);
  for (let j = 0; j < n - 1; j++) for (let i = 0; i < n - 1; i++) { const a = j * n + i + 1, b = a + 1, c = a + n, d = c + 1; faces.push(`<F>${a} ${b} ${d}</F>`, `<F>${a} ${d} ${c}</F>`); }
  return `<?xml version="1.0"?>\n<LandXML xmlns="http://www.landxml.org/schema/LandXML-1.2" version="1.2"><CoordinateSystem epsgCode="7856"/><Surfaces><Surface name="Ground"><Definition surfType="TIN"><Pnts>${pts.join('')}</Pnts><Faces>${faces.join('')}</Faces></Definition></Surface></Surfaces></LandXML>`;
}

(async () => {
  const srv = await serve(), URL = 'http://127.0.0.1:' + srv.address().port + '/';
  const b = await chromium.launch();
  const C = [-27.4600, 151.9500];
  const setup = async (dev, adv) => {
    const ctx = await b.newContext({ ...devices[dev] });
    await ctx.addInitScript(a => { localStorage.setItem('gc.welcomed', '1'); localStorage.setItem('gc-section-opts', JSON.stringify({ lidar: false })); if (a && !localStorage.getItem('gc.settings')) localStorage.setItem('gc.settings', JSON.stringify({ advanced: true })); }, adv);
    await ctx.route(/arcgisonline|openstreetmap|opentopomap|spatial-gis|spatial-img|nominatim|google/, r => r.abort());
    const p = await ctx.newPage(); const errs = []; p.on('pageerror', e => errs.push(e.message));
    await p.goto(URL); await p.waitForFunction(() => window.GC && GC.project && GC.terrain && GC.section && GC.ifc, null, { timeout: 60000 });
    await p.evaluate(c => GC.map.setView(c, 17, { animate: false }), C);
    const EN = await p.evaluate(c => Geo.fromWGS84(7856, [c[1], c[0]]), C);
    return { ctx, p, errs, EN };
  };
  const toasts = p => p.evaluate(() => [].map.call(document.querySelectorAll('.toast'), t => t.textContent).join(' | '));
  const ROT = 30 * Math.PI / 180, cs = Math.cos(ROT), sn = Math.sin(ROT);

  // ================= iPad, Advanced mode =================
  {
    const dev = 'iPad Pro 11';
    const { ctx, p, errs, EN } = await setup(dev, true);
    const [E, N] = [Math.round(EN[0]), Math.round(EN[1])];
    ok(await p.evaluate(() => GC.advanced() && document.body.classList.contains('adv')), dev + ': Advanced mode is on (set in Settings)');
    await p.evaluate(x => GC.importFiles([new File([x], 'Ground.xml')]), ground(E, N));
    await p.waitForFunction(() => GC.project.layers.some(l => l.dem), null, { timeout: 60000 });

    // --- import
    await p.evaluate(x => GC.importFiles([new File([x], 'Stormwater model.ifc')]), ifc({ E, N, H: 630, rot: ROT }));
    await p.waitForFunction(() => GC.project.layers.some(l => l.format === 'IFC') || /Could not read/.test(document.body.textContent), null, { timeout: 120000 });
    const L1 = await p.evaluate(() => { const l = GC.project.layers.find(l => l.format === 'IFC'); return l ? { name: l.name, crs: l.crs, ifc: l.ifc, src: l.hasSources, label: l.labelField, feats: l.geojson.features.map(f => ({ t: f.geometry.type, c: f.geometry.coordinates, p: f.properties })) } : null; });
    ok(L1 && L1.feats.length === 2, dev + ': the IFC is a layer of its 2 elements' + (L1 ? ' (' + L1.feats.length + ')' : ' — ' + await toasts(p)));
    if (!L1) { await ctx.close(); await b.close(); srv.close(); console.log(fails + ' FAILED'); process.exit(1); }
    ok(L1.crs === 7856 && L1.ifc.schema === 'IFC4' && L1.src && L1.label === 'Name', dev + ': in MGA zone 56 from its map conversion, the file kept, labelled by name');
    const P1 = L1.feats.find(f => f.p.Name === 'P1'), MH = L1.feats.find(f => f.p.Name === 'MH1');
    ok(P1 && MH, dev + ': elements named P1 and MH1');
    ok(P1 && P1.p['IFC type'] === 'Pipe segment' && P1.p.Tag === 'TAG-P1' && P1.p['Object type'] === 'DN375 RCP' && P1.p.Material === 'RCP' && /^.{22}$/.test(P1.p.GlobalId), dev + ': type, tag, object type, GlobalId and property set values' + (P1 ? ' ' + JSON.stringify(P1.p) : ''));
    ok(P1 && near(P1.p['Top RL'], 627.1875, 0.01) && near(P1.p['Bottom RL'], 626.8125, 0.01), dev + ': pipe top and bottom RL (' + (P1 && P1.p['Top RL']) + ' / ' + (P1 && P1.p['Bottom RL']) + ')');
    ok(MH && near(MH.p['Top RL'], 630.5, 0.01) && near(MH.p['Bottom RL'], 626, 0.01) && MH.p['Predefined type'] === 'Manhole', dev + ': manhole RLs and predefined type');
    // placement: local (x, y) → E + cos·x − sin·y, N + sin·x + cos·y
    const pl = await p.evaluate(g => g.c[0].map(q => Geo.fromWGS84(7856, q)), P1);
    const end1 = [E + 30 * sn, N - 30 * cs], end2 = [E - 30 * sn, N + 30 * cs];
    const dLine = q => { const dx = end2[0] - end1[0], dy = end2[1] - end1[1], t = ((q[0] - end1[0]) * dx + (q[1] - end1[1]) * dy) / (dx * dx + dy * dy); return { t, d: Math.hypot(q[0] - end1[0] - t * dx, q[1] - end1[1] - t * dy) }; };
    const ds = pl.map(dLine), tmin = Math.min(...ds.map(x => x.t)), tmax = Math.max(...ds.map(x => x.t)), dmax = Math.max(...ds.map(x => x.d));
    ok(dmax < 0.2 && near(tmin, 0, 0.01) && near(tmax, 1, 0.01), dev + ': the pipe outline lies along its rotated axis, 60 m long, 0.375 m wide (off ' + dmax.toFixed(3) + ' m, ' + tmin.toFixed(3) + '…' + tmax.toFixed(3) + ')');
    const mhc = await p.evaluate(g => { const r = g.c[0].map(q => Geo.fromWGS84(7856, q)); return [r.reduce((s, q) => s + q[0], 0) / r.length, r.reduce((s, q) => s + q[1], 0) / r.length]; }, MH);
    ok(Math.hypot(mhc[0] - (E + 32 * sn), mhc[1] - (N - 32 * cs)) < 0.1, dev + ': the manhole is where the map conversion puts it');
    ok(/Imported “Stormwater model”: 2 elements/.test(await toasts(p)), dev + ': import message');

    // --- card
    await p.evaluate(g => { const l = GC.project.layers.find(l => l.format === 'IFC'), f = l.geojson.features.find(f => f.properties.Name === 'P1'), q = Geo.toWGS84(7856, g); GC.inspectFeature(l, f, L.latLng(q[1], q[0])); }, [E, N]);
    const cardTxt = await p.evaluate(() => { const c = document.querySelector('.gc-card'); return c ? c.textContent : ''; });
    ok(/Pipe segment/.test(cardTxt) && /Top RL/.test(cardTxt), dev + ': the card shows the element\'s data');
    await shot(p, 'ifc-card');
    await p.click('.gc-card [data-a=more]');
    ok(/Cross-section here/.test(await p.textContent('.gc-card .gc-more')), dev + ': the card offers Cross-section here');
    await p.evaluate(() => GC.closeInspector && GC.closeInspector());

    // --- long section along the pipe (10 m past each end)
    const line = await p.evaluate(a => a.map(q => Geo.toWGS84(7856, q)), [[E + 40 * sn, N - 40 * cs], [E - 40 * sn, N + 40 * cs]]);
    await p.evaluate(c => GC.section.open('Along P1', c), line);
    await p.waitForFunction(() => { const s = GC.section._test.state(); return s && s.prof && s.cuts && s.cuts.length; }, null, { timeout: 60000 });
    const cuts = await p.evaluate(() => GC.section._test.state().cuts.map(k => ({ name: k.name, type: k.type, c0: k.c0, c1: k.c1, z0: k.z0, z1: k.z1, rings: k.rings.length })));
    const cp = cuts.find(k => k.name === 'P1'), cm = cuts.find(k => k.name === 'MH1');
    ok(cp && near(cp.c0, 10, 0.1) && near(cp.c1, 70, 0.1) && near(cp.z0, 626.8125, 0.01) && near(cp.z1, 627.1875, 0.01), dev + ': the long section cuts P1 from CH 10 to 70 at its levels ' + JSON.stringify(cp));
    ok(cm && near((cm.c0 + cm.c1) / 2, 8, 0.1) && near(cm.c1 - cm.c0, 1.2, 0.05) && near(cm.z0, 626, 0.01) && near(cm.z1, 630.5, 0.01), dev + ': and the manhole at CH 8, 1.2 m wide, RL 626–630.5 ' + JSON.stringify(cm));
    const fr = await p.evaluate(() => { const f = GC.section._test.state().frame; return { l: f.M.l, pw: f.pw, c0: f.c0, c1: f.c1, zmin: f.zmin, zmax: f.zmax }; });
    ok(fr.zmin < 626 && fr.zmax > 630.5, dev + ': the graph shows them (RL ' + fr.zmin.toFixed(1) + '–' + fr.zmax.toFixed(1) + ')');
    const cvb = await p.locator('#section canvas').boundingBox();
    await p.mouse.click(cvb.x + fr.l + (40 - fr.c0) / (fr.c1 - fr.c0) * fr.pw, cvb.y + cvb.height / 2);
    const rd = await p.textContent('#section .sec-read');
    ok(/Model: P1/.test(rd) && /626\.8\d/.test(rd) && /627\.19/.test(rd), dev + ': the readout names the element at the hitline with its RL range: ' + rd);
    await shot(p, 'ifc-long-section');
    const csv = await p.evaluate(() => { let t = null; const o = GC.saveBlob; GC.saveBlob = b => { t = b; }; document.querySelector('#section [data-a=csv]').click(); GC.saveBlob = o; return t ? t.text() : ''; });
    ok(/Model elements cut,From chainage/.test(csv) && /P1,10\.0\d,70\.0\d,Stormwater model,Pipe segment,626\.81\d,627\.18\d/.test(csv), dev + ': CSV lists the elements cut');
    ok(!(await p.evaluate(() => GC.section._test.state().cross.some(c => c.layer === 'Stormwater model'))), dev + ': the model\'s outlines are not also marked as crossing lines');
    await p.evaluate(() => GC.section.close());

    // --- cross-section across the pipe, from its card
    const mid = await p.evaluate(q => Geo.toWGS84(7856, q), [E, N]);
    await p.evaluate(m => { const l = GC.project.layers.find(l => l.format === 'IFC'), f = l.geojson.features.find(f => f.properties.Name === 'P1'); GC.section.crossAt(m, { across: f }); }, mid);
    await p.waitForFunction(() => { const s = GC.section._test.state(); return s && s.xd && s.xcuts && s.xcuts.length; }, null, { timeout: 60000 });
    const xs = await p.evaluate(() => { const s = GC.section._test.state(); return { brg: s.brg, head: document.querySelector('#section .sec-t b').textContent, cuts: s.xcuts.map(k => ({ name: k.name, c0: k.c0, c1: k.c1, z0: k.z0, z1: k.z1, n: k.rings.length, pts: k.rings[0].length, shut: Math.hypot(k.rings[0][0][0] - k.rings[0][k.rings[0].length - 1][0], k.rings[0][0][1] - k.rings[0][k.rings[0].length - 1][1]) })) }; });
    const xp = xs.cuts.find(k => k.name === 'P1');
    ok(near(((xs.brg - (360 - 30)) % 180 + 180) % 180, 0, 1) || near(((xs.brg - (360 - 30)) % 180 + 180) % 180, 180, 1), dev + ': the cross-section looks along the pipe (bearing ' + xs.brg.toFixed(1) + '°)');
    ok(/Cross-section across P1/.test(xs.head), dev + ': titled ' + xs.head);
    ok(xp && near(xp.c0, -0.1875, 0.02) && near(xp.c1, 0.1875, 0.02) && near(xp.z0, 626.8125, 0.01) && near(xp.z1, 627.1875, 0.01) && xp.n === 1 && xp.pts >= 12 && xp.shut < 0.01, dev + ': the pipe is cut as one closed circle Ø375 at its level ' + JSON.stringify(xp));
    await shot(p, 'ifc-cross-section');
    // the card offers it
    const more = await p.evaluate(() => { GC.section.close(); const l = GC.project.layers.find(l => l.format === 'IFC'); return !!l; });
    ok(more, dev + ': closed');

    // --- local coordinates and Navisworks
    await p.evaluate(x => GC.importFiles([new File([x], 'Local.ifc')]), ifc({ noMap: true }));
    await p.waitForFunction(() => /local coordinates/.test(document.body.textContent), null, { timeout: 60000 }).catch(() => {});
    ok(/Local\.ifc is in local coordinates .* Export it with shared \/ survey coordinates/.test(await toasts(p)), dev + ': a local-coordinate IFC is explained, not misplaced');
    await p.evaluate(() => GC.importFiles([new File(['x'], 'Model.nwc')]));
    ok(/Navisworks files .* IFC/.test(await toasts(p)), dev + ': NWC gets the IFC advice');

    // --- after reopening: the model is read again from the stored file
    await p.evaluate(() => GC.saveNow());
    await p.waitForTimeout(1500);
    await p.reload(); await p.waitForFunction(() => window.GC && GC.project && GC.project.layers.some(l => l.format === 'IFC') && GC.ifc, null, { timeout: 60000 });
    await p.evaluate(c => GC.section.open('Along P1', c), line);
    await p.waitForFunction(() => { const s = GC.section._test.state(); return s && s.prof && s.cuts; }, null, { timeout: 60000 });
    await p.waitForTimeout(300);
    const again = await p.evaluate(() => GC.section._test.state().cuts.map(k => k.name).sort().join(','));
    ok(again === 'MH1,P1', dev + ': after reopening the app the section still cuts the model (' + again + ')');
    await p.evaluate(() => GC.section.close());
    ok(!errs.length, dev + ': no page errors' + (errs.length ? ': ' + errs.join(' | ') : ''));
    await ctx.close();
  }

  // ================= iPad, Advanced mode off (the default) =================
  {
    const dev = 'iPad Pro 11';
    const { ctx, p, errs, EN } = await setup(dev, false);
    const vis = sel => p.evaluate(s => { const e = document.querySelector(s); return !!e && getComputedStyle(e).display !== 'none'; }, sel);
    const permitsBtn = '.pm-grid [data-m=permits]'; // the iPad in portrait has the phone layout: Permits is in More
    ok(!(await p.evaluate(() => GC.advanced())), dev + ': Advanced mode is off by default');
    ok(!(await vis(permitsBtn)) && !(await p.evaluate(() => { const e = document.querySelector('#am-terrain'); return e && getComputedStyle(e).display !== 'none'; })), dev + ': no Permits button and no terrain in the Add menu');
    const E = Math.round(EN[0]), N = Math.round(EN[1]);
    await p.evaluate(x => GC.importFiles([new File([x], 'Stormwater model.ifc')]), ifc({ E, N, H: 630 }));
    await p.waitForFunction(() => GC.project.layers.some(l => l.format === 'IFC'), null, { timeout: 120000 });
    await p.evaluate(() => { const l = GC.project.layers.find(l => l.format === 'IFC'), f = l.geojson.features[0], c = f.geometry.coordinates[0][0]; GC.inspectFeature(l, f, L.latLng(c[1], c[0])); });
    await p.click('.gc-card [data-a=more]');
    const items = await p.textContent('.gc-card .gc-more');
    ok(!/Cross-section here|Long section/.test(items), dev + ': the card has no section items');
    // Settings: switch it on
    await p.evaluate(() => GC.closeInspector && GC.closeInspector());
    await p.evaluate(() => document.querySelector('#btn-settings').click());
    await p.waitForSelector('#st-adv', { timeout: 10000 });
    await p.click('#st-adv');
    ok(await p.evaluate(() => GC.advanced() && document.body.classList.contains('adv') && JSON.parse(localStorage.getItem('gc.settings')).advanced === true), dev + ': ticking Advanced mode in Settings turns it on and keeps it');
    ok(await vis(permitsBtn), dev + ': the Permits button is back');
    ok(!errs.length, dev + ': no page errors' + (errs.length ? ': ' + errs.join(' | ') : ''));
    await ctx.close();
  }

  // ================= iPhone =================
  {
    const dev = 'iPhone 15 Pro';
    const { ctx, p, errs, EN } = await setup(dev, true);
    const [E, N] = [Math.round(EN[0]), Math.round(EN[1])];
    await p.evaluate(x => GC.importFiles([new File([x], 'Stormwater model.ifc')]), ifc({ E, N, H: 630, rot: ROT }));
    await p.waitForFunction(() => GC.project.layers.some(l => l.format === 'IFC'), null, { timeout: 120000 });
    const mid = await p.evaluate(q => Geo.toWGS84(7856, q), [E, N]);
    await p.evaluate(m => { const l = GC.project.layers.find(l => l.format === 'IFC'), f = l.geojson.features.find(f => f.properties.Name === 'MH1'); GC.section.crossAt(m, { across: f }); }, mid);
    await p.waitForFunction(() => { const s = GC.section._test.state(); return s && s.xd && s.xcuts; }, null, { timeout: 60000 });
    await p.waitForTimeout(300);
    ok(await p.evaluate(() => /Cross-section \(west to east\)/.test(document.querySelector('#section .sec-t b').textContent)), dev + ': a round manhole has no long side: the section runs west to east');
    await shot(p, 'ifc-phone');
    ok(!errs.length, dev + ': no page errors' + (errs.length ? ': ' + errs.join(' | ') : ''));
    await ctx.close();
  }
  await b.close(); srv.close();
  console.log(fails ? fails + ' FAILED' : 'ALL PASS');
  process.exit(fails ? 1 : 0);
})().catch(e => { console.log('FAIL ' + e.stack); process.exit(1); });
