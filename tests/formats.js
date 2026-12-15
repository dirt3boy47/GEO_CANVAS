// GeoCanvas more formats, on an emulated iPad (and a look on an iPhone).
// LandXML alignments (lines, arcs, spirals and the vertical alignment), pipe networks, feature lines and survey points,
// with its surface as terrain, in one coordinate system; CSV survey points with and without a header row; 12d Ascii
// strings; a GeoPackage with two feature tables; DXF levels (3D polylines, elevations) kept through a reload. Long
// sections show a line's own levels (design, inverts) against the ground, and lines that cross show their level there.
//   node tests/formats.js [outDir]     (NODE_PATH=/opt/node-tools/node_modules; writes screenshots to outDir)
const { chromium, devices } = require('playwright');
const path = require('path'), fs = require('fs');
const serve = require('./serve');
const initSqlJs = require('../vendor/sqljs/sql-wasm.js');
let fails = 0;
const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) fails++; };
const out = process.argv[2];
const shot = async (p, n) => { if (out) await p.screenshot({ path: path.join(out, n + '.png') }); };
const near = (a, b, t) => a != null && Math.abs(a - b) <= t;

// ---- test files, around a point (E0, N0) in MGA zone 56
const PLANE = { z0: 630, gx: 0.02, gy: -0.01 };
function surface(E0, N0) {
  const pts = [], faces = [], n = 21, s = 15; let id = 1;
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) { const E = E0 + (i - 10) * s, N = N0 + (j - 10) * s; pts.push(`<P id="${id++}">${N.toFixed(3)} ${E.toFixed(3)} ${(PLANE.z0 + PLANE.gx * (E - E0) + PLANE.gy * (N - N0)).toFixed(3)}</P>`); }
  for (let j = 0; j < n - 1; j++) for (let i = 0; i < n - 1; i++) { const a = j * n + i + 1, b = a + 1, c = a + n, d = c + 1; faces.push(`<F>${a} ${b} ${d}</F>`, `<F>${a} ${d} ${c}</F>`); }
  return `<Surfaces><Surface name="Design FSL"><Definition surfType="TIN"><Pnts>${pts.join('')}</Pnts><Faces>${faces.join('')}</Faces></Definition></Surface></Surfaces>`;
}
const ne = (E, N, Z) => `${N.toFixed(4)} ${E.toFixed(4)}${Z != null ? ' ' + Z.toFixed(3) : ''}`;
// CL Main: 200 m west→east, a 100 m radius quarter circle to the north (ccw), then a 50 m spiral out of it; CH 1000 at the start
// vertical: 640.000 at CH 1000, 643.000 at CH 1150 with an 80 m vertical curve, 641.000 at the end
function road(E0, N0, epsg) {
  const L1 = [[E0 - 200, N0], [E0, N0]], c = [E0, N0 + 100], cEnd = [E0 + 100, N0 + 100];
  // the spiral's end, by fine integration (heading north, curvature 1/100 → 0, turning left)
  let x = cEnd[0], y = cEnd[1]; const n = 20000, h = 50 / n;
  for (let i = 0; i < n; i++) { const m = (i + 0.5) * h, t = Math.PI / 2 + (0.01 * m - 0.01 * m * m / (2 * 50)); x += h * Math.cos(t); y += h * Math.sin(t); }
  const sEnd = [x, y], len = 200 + Math.PI * 50 + 50, end = 1000 + len;
  const al = `<Alignments><Alignment name="CL Main" length="${len.toFixed(3)}" staStart="1000"><CoordGeom>` +
    `<Line staStart="1000" length="200"><Start>${ne(...L1[0])}</Start><End>${ne(...L1[1])}</End></Line>` +
    `<Curve rot="ccw" radius="100" length="${(Math.PI * 50).toFixed(4)}"><Start>${ne(...L1[1])}</Start><Center>${ne(...c)}</Center><End>${ne(...cEnd)}</End></Curve>` +
    `<Spiral length="50" radiusStart="100" radiusEnd="INF" rot="ccw" spiType="clothoid"><Start>${ne(...cEnd)}</Start><PI>${ne(cEnd[0], cEnd[1] + 30)}</PI><End>${ne(...sEnd)}</End></Spiral>` +
    `</CoordGeom><Profile name="CL Main"><ProfAlign name="FSL design"><PVI>1000 640</PVI><ParaCurve length="80">1150 643</ParaCurve><PVI>${end.toFixed(3)} 641</PVI></ProfAlign></Profile></Alignment></Alignments>`;
  const pipes = `<PipeNetworks><PipeNetwork name="Stormwater" pipeNetType="storm"><Structs>` +
    `<Struct name="MH1" elevRim="645" elevSump="640.5"><Center>${ne(E0 - 100, N0 - 30)}</Center><CircStruct diameter="1.05"/><Invert elev="641" flowDir="out" refPipe="P1"/></Struct>` +
    `<Struct name="MH2" elevRim="645.5" elevSump="640"><Center>${ne(E0 - 100, N0 + 30)}</Center><CircStruct diameter="1.05"/><Invert elev="640.4" flowDir="in" refPipe="P1"/></Struct>` +
    `</Structs><Pipes><Pipe name="P1" refStart="MH1" refEnd="MH2"><CircPipe diameter="0.375" material="RCP"/></Pipe></Pipes></PipeNetwork></PipeNetworks>`;
  const cg = `<CgPoints><CgPoint name="SET1" code="PM">${ne(E0 - 150, N0 + 20, 641.234)}</CgPoint><CgPoint name="SET2" code="PM">${ne(E0 - 50, N0 - 20, 642.5)}</CgPoint></CgPoints>`;
  const feat = `<PlanFeatures><PlanFeature name="Kerb lip"><CoordGeom><IrregularLine><PntList3D>${ne(E0 - 200, N0 - 6, 639.8)} ${ne(E0, N0 - 6, 643.2)}</PntList3D></IrregularLine></CoordGeom></PlanFeature></PlanFeatures>`;
  return { xml: `<?xml version="1.0" encoding="UTF-8"?>\n<LandXML xmlns="http://www.landxml.org/schema/LandXML-1.2" version="1.2">` + (epsg ? `<CoordinateSystem epsgCode="${epsg}" name="MGA2020-56"/>` : '') +
    `<Units><Metric linearUnit="meter" areaUnit="squareMeter" volumeUnit="cubicMeter"/></Units>${cg}${al}${pipes}${feat}${epsg ? surface(E0, N0) : ''}</LandXML>`, sEnd, len };
}
function twelve(E0, N0) {
  const f = v => v.toFixed(3);
  return `// 12d Model ASCII test\nmodel "Design" {\n  string super {\n    name "CL Road"\n    colour red\n    chainage 500\n    data {\n      3d_data {\n` +
    `        ${f(E0 - 100)} ${f(N0 - 40)} 638.000\n        ${f(E0 + 100)} ${f(N0 - 40)} 642.000\n      }\n    }\n  }\n` +
    `  string super {\n    name "Survey pts"\n    breakline point\n    data {\n      3d_data {\n        ${f(E0 - 10)} ${f(N0 - 10)} 640.1\n        ${f(E0 + 10)} ${f(N0 + 10)} 640.2\n      }\n    }\n  }\n}\n` +
    `string 2d {\n  model "Survey"\n  name "Fence"\n  colour green\n  z 0\n  data {\n    ${f(E0 - 100)} ${f(N0 + 60)}\n    ${f(E0 + 100)} ${f(N0 + 60)}\n  }\n}\n` +
    `string 4d {\n  name "Spots"\n  data {\n    ${f(E0)} ${f(N0 + 80)} 641.0 "A"\n    ${f(E0 + 20)} ${f(N0 + 80)} 641.5 "B"\n  }\n}\n` +
    `tin "ground" {\n  points {\n    1 2 3\n  }\n}\n`;
}
async function gpkg(E0, N0) {
  const SQL = await initSqlJs({ locateFile: f => path.join(__dirname, '..', 'vendor', 'sqljs', f) });
  const db = new SQL.Database();
  db.run(`CREATE TABLE gpkg_spatial_ref_sys (srs_name TEXT, srs_id INTEGER PRIMARY KEY, organization TEXT, organization_coordsys_id INTEGER, definition TEXT, description TEXT);
    INSERT INTO gpkg_spatial_ref_sys VALUES ('GDA2020 / MGA zone 56', 7856, 'EPSG', 7856, 'undefined', NULL), ('WGS 84', 4326, 'EPSG', 4326, 'undefined', NULL);
    CREATE TABLE gpkg_contents (table_name TEXT PRIMARY KEY, data_type TEXT, identifier TEXT, description TEXT, last_change TEXT, min_x REAL, min_y REAL, max_x REAL, max_y REAL, srs_id INTEGER);
    CREATE TABLE gpkg_geometry_columns (table_name TEXT, column_name TEXT, geometry_type_name TEXT, srs_id INTEGER, z TINYINT, m TINYINT);
    CREATE TABLE water_mains (fid INTEGER PRIMARY KEY, geom BLOB, asset_id TEXT, dia_mm INTEGER);
    CREATE TABLE pits (fid INTEGER PRIMARY KEY, shape BLOB, name TEXT);
    INSERT INTO gpkg_contents VALUES ('water_mains', 'features', 'Water mains', '', '', 0, 0, 0, 0, 7856), ('pits', 'features', 'Pits', '', '', 0, 0, 0, 0, 4326), ('ortho', 'tiles', 'Ortho', '', '', 0, 0, 0, 0, 7856);
    INSERT INTO gpkg_geometry_columns VALUES ('water_mains', 'geom', 'LINESTRING', 7856, 1, 0), ('pits', 'shape', 'POINT', 4326, 0, 0);`);
  // GeoPackage blob: "GP", version 0, flags (little-endian, 32-byte envelope), srs id, envelope, then WKB LineString Z (1002)
  const line = [[E0 - 30, N0 - 80, 638.5], [E0 - 30, N0 + 80, 637.9]], b = Buffer.alloc(8 + 32 + 9 + line.length * 24);
  b.write('GP', 0); b[2] = 0; b[3] = 0b011; b.writeInt32LE(7856, 4);
  [E0 - 30, E0 - 30, N0 - 80, N0 + 80].forEach((v, i) => b.writeDoubleLE(v, 8 + i * 8));
  b[40] = 1; b.writeUInt32LE(1002, 41); b.writeUInt32LE(line.length, 45); line.forEach((p, i) => p.forEach((v, k) => b.writeDoubleLE(v, 49 + i * 24 + k * 8)));
  db.run('INSERT INTO water_mains VALUES (1, ?, ?, ?)', [new Uint8Array(b), 'WM-1234', 150]);
  // a big-endian WKB point with no envelope
  const pt = Buffer.alloc(8 + 21); pt.write('GP', 0); pt[3] = 0; pt.writeInt32BE(4326, 4); pt[8] = 0; pt.writeUInt32BE(1, 9); pt.writeDoubleBE(151.95, 13); pt.writeDoubleBE(-27.46, 21);
  db.run('INSERT INTO pits VALUES (1, ?, ?)', [new Uint8Array(pt), 'Pit A']);
  const bytes = db.export(); db.close();
  return Buffer.from(bytes).toString('base64');
}
function dxf(E0, N0) {
  const L = (a, b, ly) => `0\nLINE\n8\n${ly}\n10\n${a[0]}\n20\n${a[1]}\n30\n${a[2] || 0}\n11\n${b[0]}\n21\n${b[1]}\n31\n${b[2] || 0}\n`;
  const P3 = (pts, ly) => `0\nPOLYLINE\n8\n${ly}\n66\n1\n10\n0\n20\n0\n30\n0\n70\n8\n` + pts.map(p => `0\nVERTEX\n8\n${ly}\n10\n${p[0]}\n20\n${p[1]}\n30\n${p[2]}\n70\n32\n`).join('') + '0\nSEQEND\n';
  const LW = (pts, ly, el) => `0\nLWPOLYLINE\n8\n${ly}\n90\n${pts.length}\n70\n0\n38\n${el}\n` + pts.map(p => `10\n${p[0]}\n20\n${p[1]}\n`).join('');
  return `0\nSECTION\n2\nENTITIES\n` + L([E0 - 150, N0 + 150], [E0 + 150, N0 + 150], 'C-ALIGN') +
    P3([[E0, N0 + 100, 636.0], [E0, N0 + 200, 634.0]], 'C-WATER') + LW([[E0 + 50, N0 + 100], [E0 + 50, N0 + 200]], 'C-GAS', 639.25) + `0\nENDSEC\n0\nEOF\n`;
}

(async () => {
  const srv = await serve(), URL = 'http://127.0.0.1:' + srv.address().port + '/';
  const b = await chromium.launch();
  const C = [-27.4600, 151.9500];
  const setup = async (dev) => {
    const ctx = await b.newContext({ ...devices[dev] });
    await ctx.addInitScript(() => { if (!localStorage.getItem('gc.settings')) localStorage.setItem('gc.settings', JSON.stringify({ advanced: true })); localStorage.setItem('gc.welcomed', '1'); localStorage.setItem('gc-section-opts', JSON.stringify({ lidar: false })); });
    await ctx.route(/arcgisonline|openstreetmap|opentopomap|spatial-gis|spatial-img|nominatim|google/, r => r.abort());
    const p = await ctx.newPage(); const errs = []; p.on('pageerror', e => errs.push(e.message));
    await p.goto(URL); await p.waitForFunction(() => window.GC && GC.project && GC.terrain && GC.section && window.Formats, null, { timeout: 60000 });
    await p.evaluate(c => GC.map.setView(c, 17, { animate: false }), C);
    const EN = await p.evaluate(c => Geo.fromWGS84(7856, [c[1], c[0]]), C);
    return { ctx, p, errs, EN };
  };
  const pick = async (p, code, dev, what) => { // answers the coordinate system question
    const s = await p.waitForSelector('#modal #crs-sel', { timeout: 15000 }).catch(() => null);
    ok(!!s, dev + ': ' + what + ' asks for its coordinate system');
    if (s) { await p.selectOption('#crs-sel', String(code)); await p.click('#modal [data-a=ok]'); }
  };
  const closeReport = async p => { const r = await p.waitForSelector('#modal [data-a=ok]', { timeout: 3000 }).catch(() => null); const t = r ? await p.textContent('#modal') : ''; if (r) await r.click(); return t; };
  const layer = (p, re) => p.evaluate(s => { const l = GC.project.layers.find(l => new RegExp(s).test(l.name)); return l ? { id: l.id, name: l.name, kind: l.kind, format: l.format, crs: l.crs, part: l.part, n: (l.geojson || {}).features ? l.geojson.features.length : 0, label: l.labelField, src: l.hasSources, feats: l.geojson ? l.geojson.features.map(f => ({ t: f.geometry.type, c: f.geometry.coordinates, p: f.properties })) : null } : null; }, re.source);

  // ================= iPad =================
  {
    const dev = 'iPad Pro 11 landscape';
    const { ctx, p, errs, EN } = await setup(dev);
    const [E0, N0] = EN;
    // ---- unit checks: geometry helpers
    const u = await p.evaluate(() => {
      const T = Formats._test, a = T.arc([0, 0], [0, 100], [100, 100], 'ccw', Math.PI * 50), m = a[a.length >> 1];
      const cw = T.arc([0, 0], [0, 100], [100, 100], 'cw', Math.PI * 150);
      const va = T.vertical(new DOMParser().parseFromString('<ProfAlign><PVI>0 100</PVI><ParaCurve length="100">200 110</ParaCurve><PVI>400 100</PVI></ProfAlign>', 'text/xml').documentElement);
      return { r: Math.hypot(m[0], m[1] - 100), turn: Math.atan2(m[1] - 100, m[0]), cwLen: cw.reduce((s, p, i) => i ? s + Math.hypot(p[0] - cw[i - 1][0], p[1] - cw[i - 1][1]) : 0, 0), z: [va.at(100), va.at(150), va.at(200), va.at(250), va.at(300)] };
    });
    ok(near(u.r, 100, 0.01) && near(u.turn, -Math.PI / 4, 0.02), dev + ': a counter-clockwise arc goes round its centre (radius ' + u.r.toFixed(3) + ')');
    ok(near(u.cwLen, Math.PI * 150, 1), dev + ': a clockwise arc goes the long way round when its length says so (' + u.cwLen.toFixed(1) + ' m)');
    ok(near(u.z[0], 105, 1e-6) && near(u.z[1], 107.5, 1e-6) && near(u.z[2], 110 - 0.1 / 200 * 2500, 1e-6) && near(u.z[3], 107.5, 1e-6) && near(u.z[4], 105, 1e-6), dev + ': the vertical alignment: grades between PVIs, a parabola through the vertical curve (' + u.z.map(z => z.toFixed(3)).join(', ') + ')');

    // ---- LandXML with its EPSG code: surface, alignment, pipe network, feature line, points
    const R = road(E0, N0, 7856);
    await p.evaluate(x => GC.importFiles([new File([x], 'Road design.xml', { type: 'text/xml' })]), R.xml);
    await p.waitForFunction(() => GC.project.layers.filter(l => /Road design/.test(l.name)).length >= 5, null, { timeout: 120000 });
    await p.waitForTimeout(300);
    const names = await p.evaluate(() => GC.project.layers.filter(l => /Road design/.test(l.name)).map(l => l.name + ' [' + (l.dem ? 'terrain' : l.format) + ']'));
    ok(names.length === 5 && !(await p.$('#modal #crs-sel')), dev + ': one LandXML file gives its surface, alignment, pipe network, feature lines and points, in EPSG 7856 from the file, without asking (' + names.join('; ') + ')');
    const al = await layer(p, /^CL Main/), ft = al && al.feats[0];
    const lenAl = ft ? await p.evaluate(c => { let s = 0; for (let i = 1; i < c.length; i++) s += Math.hypot(...[0, 1].map(k => Geo.fromWGS84(7856, c[i])[k] - Geo.fromWGS84(7856, c[i - 1])[k])); return s; }, ft.c) : 0;
    const endEN = ft ? await p.evaluate(c => Geo.fromWGS84(7856, c[c.length - 1]), ft.c) : [0, 0];
    ok(al && al.crs === 7856 && al.part === 'alignments' && al.label === 'name' && ft.t === 'LineString' && ft.p['Start CH'] === 1000, dev + ': the alignment is a line layer named “' + (al && al.name) + '”, starting CH 1000');
    ok(near(lenAl, R.len, 0.5) && Math.hypot(endEN[0] - R.sEnd[0], endEN[1] - R.sEnd[1]) < 0.01, dev + ': lines, arc and spiral are drawn to their length (' + lenAl.toFixed(2) + ' of ' + R.len.toFixed(2) + ' m), ending on the spiral’s end point');
    ok(ft && near(ft.c[0][2], 640, 0.001) && near(ft.c[ft.c.length - 1][2], 641, 0.001) && ft.c.every(c => c.length === 3), dev + ': every vertex carries its design level from the vertical alignment (640.000 … 641.000)');
    const pn = await layer(p, /^Stormwater/), pipe = pn && pn.feats.find(f => f.p.type === 'Pipe'), mh = pn && pn.feats.find(f => f.p.name === 'MH1');
    ok(pn && pn.n === 3 && pipe && near(pipe.c[0][2], 641, 1e-6) && near(pipe.c[1][2], 640.4, 1e-6) && pipe.p['Grade %'] === -1 && pipe.p.Material === 'RCP', dev + ': the pipe runs between its structures at its inverts (641.0 → 640.4, grade −1 %, RCP)');
    ok(mh && mh.p['Rim RL'] === 645 && mh.p['Depth (m)'] === 4 && mh.c[2] === 645, dev + ': a structure keeps its rim and sump levels and depth (rim 645, depth 4 m)');
    const pts = await layer(p, /^Points \(Road/);
    ok(pts && pts.n === 2 && pts.feats[0].p.code === 'PM' && near(pts.feats[0].c[2], 641.234, 1e-6) && pts.feats[0].p['RL (m)'] === 641.234, dev + ': survey points (CgPoints) with code and RL');
    const kl = await layer(p, /^Feature lines/);
    ok(kl && kl.feats[0].c.length === 2 && near(kl.feats[0].c[1][2], 643.2, 1e-6), dev + ': feature lines keep their 3D points');

    // the long section of the alignment: its design levels, the ground (the surface), the pipe crossing at its invert
    await p.evaluate(() => { const l = GC.project.layers.find(l => /^CL Main/.test(l.name)), f = l.geojson.features[0]; GC.section.forLine(f.properties.name, f.geometry, f.properties); });
    await p.waitForFunction(() => { const s = GC.section._test.state(); return s && s.prof; }, null, { timeout: 60000 });
    const ls = await p.evaluate(() => {
      const s = GC.section._test.state(), d = s.prof, at = (ser, c) => { let i = 0; while (i < d.ch.length - 1 && d.ch[i + 1] < c) i++; const t = (c - d.ch[i]) / (d.ch[i + 1] - d.ch[i]); return ser.z[i] + (ser.z[i + 1] - ser.z[i]) * t; };
      return { start: s.startCh, series: d.series.map(x => x.name + ':' + x.kind), d100: at(d.series[0], 100), d150: at(d.series[0], 150), g100: d.series[1] ? at(d.series[1], 100) : null, cross: s.cross.map(c => [c.name, c.ch, c.z]), head: document.querySelector('#section .sec-t').textContent };
    });
    ok(ls.start === 1000 && /CH 1\+000 to CH 1\+40\d/.test(ls.head), dev + ': it starts at the alignment’s own chainage (' + ls.head + ')');
    ok(ls.series[0] === 'Design · FSL design:design' && /Design FSL.*:surface/.test(ls.series[1]), dev + ': the design levels are drawn with the ground under them (' + ls.series.join(', ') + ')');
    ok(near(ls.d100, 642, 0.02) && near(ls.d150, 643 + (-2 / (R.len - 150) - 0.02) / 160 * 1600, 0.02), dev + ': design RL 642.00 at CH 1+100 and ' + ls.d150.toFixed(3) + ' through the vertical curve at CH 1+150');
    const P1 = ls.cross.find(c => c[0] === 'P1');
    ok(P1 && near(P1[1], 100, 0.1) && near(P1[2], 640.7, 0.01), dev + ': pipe P1 crosses at CH 1+100 at its invert RL ' + (P1 && P1[2] != null ? P1[2].toFixed(3) : '?') + ' (between 641.0 and 640.4)');
    const cvb = await p.locator('#section canvas').boundingBox();
    const fr = await p.evaluate(() => { const f = GC.section._test.state().frame; return { l: f.M.l, pw: f.pw, c0: f.c0, c1: f.c1 }; });
    await p.mouse.move(cvb.x + fr.l + (100 - fr.c0) / (fr.c1 - fr.c0) * fr.pw, cvb.y + cvb.height / 2);
    await p.waitForTimeout(100);
    const rd = await p.textContent('#section .sec-read');
    ok(/Design · FSL design 642\.0\d/.test(rd) && /Ground − line/.test(rd) && /P1 RL 640\.7\d/.test(rd), dev + ': the hitline reads the design RL, ground minus design, and the pipe’s invert where it crosses (' + rd.replace(/\s+/g, ' ').slice(0, 160) + ')');
    await shot(p, 'design-long-section');
    // cross-section at the hitline: the design level at the centre line
    await p.click('#section [data-a=xs]');
    await p.waitForFunction(() => { const s = GC.section._test.state(); return s && s.mode === 'xs' && s.xd; }, null, { timeout: 60000 });
    const xd = await p.evaluate(() => GC.section._test.state().xd.design);
    ok(xd && near(xd.z, 642, 0.05), dev + ': its cross-section marks the design RL at the centre line (' + (xd ? xd.z.toFixed(3) : 'none') + ')');
    await shot(p, 'design-cross-section');
    const csv = await p.evaluate(() => { let t = ''; const o = GC.saveBlob; GC.saveBlob = (b) => { t = b; }; document.querySelector('#section [data-a=back]').click(); return new Promise(r => setTimeout(r, 1500)).then(() => { document.querySelector('#section [data-a=csv]').click(); GC.saveBlob = o; return t ? t.text() : ''; }); });
    ok(/RL of the line \(m\)/.test(csv) && /^P1,1100\.\d\d,Stormwater.*,640\.7\d\d$/m.test(csv) && /RL Design · FSL design/.test(csv), dev + ': the CSV has the design levels and the crossing pipe’s RL');
    await p.evaluate(() => GC.section.close());

    // the pipe's own card and long section: its invert
    await p.evaluate(() => { const l = GC.project.layers.find(l => /^Stormwater/.test(l.name)), f = l.geojson.features.find(f => f.properties.type === 'Pipe'); GC.section.forLine(f.properties.name, f.geometry, f.properties); });
    await p.waitForFunction(() => { const s = GC.section._test.state(); return s && s.prof; }, null, { timeout: 60000 });
    const ps = await p.evaluate(() => GC.section._test.state().prof.series.map(s => s.name + ' ' + s.z[0].toFixed(2) + '→' + s.z[s.z.length - 1].toFixed(2)));
    ok(/^Invert · P1 641\.00→640\.40$/.test(ps[0]), dev + ': a pipe’s long section shows its invert (' + ps.join('; ') + ')');
    await p.evaluate(() => GC.section.close());

    // change coordinate system on one of the layers re-reads the same part of the file
    await p.evaluate(() => GC.changeCRS(GC.project.layers.find(l => /^Stormwater/.test(l.name))));
    await pick(p, 7856, dev, 'Change coordinate system');
    await p.waitForTimeout(800);
    const pn2 = await layer(p, /^Stormwater/);
    ok(pn2 && pn2.n === 3 && pn2.feats.some(f => f.t === 'LineString'), dev + ': Change coordinate system re-reads its own part of the LandXML (the pipe network, not the alignment)');

    // ---- LandXML without a coordinate system: one question for all its layers
    const R2 = road(E0 + 1000, N0, null);
    await p.evaluate(x => { GC.importFiles([new File([x], 'Road no crs.xml')]); }, R2.xml);
    await pick(p, 7856, dev, 'a LandXML file of alignments without a coordinate system');
    const again = await p.waitForSelector('#modal #crs-sel', { timeout: 2000 }).catch(() => null);
    ok(!again, dev + ': it is asked once for the whole file, not once per layer');
    await p.waitForFunction(() => GC.project.layers.filter(l => /Road no crs/.test(l.name)).length >= 4, null, { timeout: 30000 });
    const al2 = await layer(p, /^CL Main \(Road no crs/);
    const e2 = al2 ? await p.evaluate(c => Geo.fromWGS84(7856, c), al2.feats[0].c[0]) : [0, 0];
    ok(al2 && near(e2[0], E0 + 800, 0.01) && near(e2[1], N0, 0.01), dev + ': and lands in place (' + e2.map(v => v.toFixed(3)).join(', ') + ')');

    // ---- CSV survey points
    const rows = [[1, E0 + 1.234, N0 + 2.345, 641.111, 'FENCE'], [2, E0 + 11.234, N0 + 12.345, 641.222, 'FENCE'], [3, E0 + 21.234, N0 + 22.345, 641.333, 'TREE']];
    await p.evaluate(x => { GC.importFiles([new File([x], 'pickup PENZD.csv')]); }, rows.map(r => r.join(',')).join('\r\n') + '\r\n');
    await pick(p, 7856, dev, 'a CSV of points with no header');
    const rep = await closeReport(p);
    const c1 = await layer(p, /^pickup PENZD/);
    const c1e = c1 ? await p.evaluate(c => Geo.fromWGS84(7856, c), c1.feats[0].c) : [0, 0];
    ok(c1 && c1.n === 3 && near(c1e[0], rows[0][1], 0.002) && near(c1e[1], rows[0][2], 0.002) && near(c1.feats[0].c[2], 641.111, 1e-6) && c1.feats[0].p.Code === 'FENCE' && c1.feats[0].p.Point === '1' && c1.label === 'Point', dev + ': a headerless P,E,N,Z,D file: points in place with RL and code, labelled by point number');
    ok(/no header row: the columns were taken as point, easting, northing, RL, code/.test(rep), dev + ': and it says how the columns were read');
    await p.evaluate(x => { GC.importFiles([new File([x], 'pickup header.csv')]); }, 'Point,Northing,Easting,RL,Code\n' + rows.map(r => [r[0], r[2], r[1], r[3], r[4]].join(',')).join('\n'));
    await pick(p, 7856, dev, 'a CSV of points with a header');
    await closeReport(p);
    const c2 = await layer(p, /^pickup header/);
    const c2e = c2 ? await p.evaluate(c => Geo.fromWGS84(7856, c), c2.feats[2].c) : [0, 0];
    ok(c2 && near(c2e[0], rows[2][1], 0.002) && near(c2e[1], rows[2][2], 0.002) && near(c2.feats[2].c[2], 641.333, 1e-6), dev + ': a P,N,E,Z,D file with a header is read by its column names');
    await p.evaluate(() => { GC.importFiles([new File(['Name,Latitude,Longitude\nGate,-27.4601,151.9502\nTank,-27.4603,151.9504\n'], 'sites.csv')]); });
    await p.waitForFunction(() => GC.project.layers.some(l => l.name === 'sites'), null, { timeout: 15000 });
    const c3 = await layer(p, /^sites$/);
    ok(c3 && c3.crs === 4326 && near(c3.feats[0].c[0], 151.9502, 1e-9) && !(await p.$('#modal #crs-sel')), dev + ': a latitude/longitude CSV goes straight on the map');

    // a ZIP with points, a readme and metadata XML: only the points, and no complaints
    await p.evaluate(async () => { const z = new JSZip(); z.file('survey/points.csv', 'Name,Latitude,Longitude\nPeg,-27.4605,151.9506\n'); z.file('survey/readme.txt', 'Survey of 3 Dec. Datum GDA2020.'); z.file('survey/points.shp.xml', '<metadata><idinfo/></metadata>'); z.file('survey/notes.xml', '<notes>x</notes>'); GC.importFiles([new File([await z.generateAsync({ type: 'blob' })], 'survey.zip')]); });
    await p.waitForFunction(() => GC.project.layers.some(l => l.name === 'points'), null, { timeout: 15000 });
    await p.waitForTimeout(300);
    ok(!(await p.$('#modal .fail')), dev + ': a ZIP of points with a readme and metadata XML imports the points without complaints');
    await closeReport(p);

    // ---- 12d Ascii
    await p.evaluate(x => { GC.importFiles([new File([x], 'design strings.12da')]); }, twelve(E0, N0));
    await pick(p, 7856, dev, 'a 12d Ascii file');
    const rep12 = await closeReport(p);
    const t12 = await layer(p, /^design strings/);
    const cl = t12 && t12.feats.find(f => f.p.name === 'CL Road'), fence = t12 && t12.feats.find(f => f.p.name === 'Fence'), spots = t12 && t12.feats.find(f => f.p.name === 'Spots');
    ok(t12 && t12.format === '12d Ascii' && t12.feats.filter(f => f.t === 'Point').length === 2, dev + ': 12d super strings, 2d and 4d strings and point strings import (' + (t12 ? t12.feats.map(f => f.p.name + ':' + f.t).join(', ') : 'none') + ')');
    ok(cl && cl.p.stroke === '#e53935' && cl.p.model === 'Design' && cl.p['Start CH'] === 500 && near(cl.c[1][2], 642, 1e-6) && fence && fence.c[0].length === 3 && fence.p.model === 'Survey' && spots && near(spots.c[1][2], 641.5, 1e-6), dev + ': with their colour, model, chainage and levels');
    ok(/tin/.test(rep12), dev + ': a TIN in the file is reported as left out');

    // ---- 12d Ascii, compressed (.12daz: a ZIP holding the .12da)
    await p.evaluate(async x => { const z = new JSZip(); z.file('MOD-00001.12da', x); GC.importFiles([new File([await z.generateAsync({ type: 'uint8array', compression: 'DEFLATE' })], 'zipped strings.12daz')]); }, twelve(E0, N0));
    await pick(p, 7856, dev, 'a 12daz file');
    await closeReport(p);
    const tz = await layer(p, /^zipped strings/);
    ok(tz && tz.format === '12d Ascii' && tz.feats.some(f => f.p.name === 'CL Road'), dev + ': a compressed 12d Ascii file (.12daz) imports its strings');

    // ---- 12d Model 15 export: UTF-16 with a byte-order mark, a bare model line, data_3d, attributes and a valve on a vertex
    const v15 = '// archive_version "15.01.08.60"\r\nmodel "WATER DESIGN"\r\nstring super {\r\n  name "PTW-01 DN600"\r\n  colour "acad 050"\r\n  attributes {\r\n    group {\r\n      name "Design"\r\n      attributes {\r\n        text "Alignment Name" "PTW-01"\r\n      }\r\n    }\r\n    real "pipe size (DN)" 600\r\n  }\r\n  closed 0\r\n  data_3d {\r\n' +
      [[0, 640], [50, 639.5], [100, 639]].map(([d, z]) => `    ${(E0 + d).toFixed(3)} ${N0.toFixed(3)} ${z}\r\n`).join('') +
      '  }\r\n  pipe_value {\r\n    diameter 0.636\r\n  }\r\n  vertex_attribute_data {\r\n    attributes {\r\n    }\r\n    attributes {\r\n      text "VALVE" "SCV TYPE 1B"\r\n    }\r\n    attributes {\r\n    }\r\n  }\r\n}\r\n';
    await p.evaluate(x => { const u = new Uint8Array(2 + x.length * 2); u[0] = 0xff; u[1] = 0xfe; for (let i = 0; i < x.length; i++) { u[2 + 2 * i] = x.charCodeAt(i) & 255; u[3 + 2 * i] = x.charCodeAt(i) >> 8; } GC.importFiles([new File([u], 'v15 export.12da')]); }, v15);
    await pick(p, 7856, dev, 'a UTF-16 12d Model 15 file');
    await closeReport(p);
    const t15 = await layer(p, /^v15 export/);
    const pipe15 = t15 && t15.feats.find(f => f.t === 'LineString'), valve15 = t15 && t15.feats.find(f => f.t === 'Point');
    ok(pipe15 && pipe15.c.length === 3 && near(pipe15.c[2][2], 639, 1e-6) && pipe15.p.model === 'WATER DESIGN' && pipe15.p['pipe size (DN)'] === 600 && pipe15.p['Alignment Name'] === 'PTW-01' && pipe15.p['Pipe diameter (m)'] === 0.636 && pipe15.p.stroke === '#ffff00',
      dev + ': a UTF-16 12d Model 15 super string (data_3d) imports with its levels, model, attributes and AutoCAD colour (' + (pipe15 ? JSON.stringify(pipe15.p) : 'none') + ')');
    ok(valve15 && valve15.p.name === 'SCV TYPE 1B' && near(valve15.c[2], 639.5, 1e-6), dev + ': a valve on one of its vertices is a point of its own');
    ok(valve15 && valve15.p.Chainage === 50, dev + ': with its chainage along the string (' + (valve15 && valve15.p.Chainage) + ')');
    // its asset table: search, filter by type, a tap goes to the asset
    await p.evaluate(() => GC.layerOptions(GC.project.layers.find(l => /^v15 export/.test(l.name))));
    await p.click('#modal [data-a=assets]'); await p.waitForSelector('.at-t tbody tr[data-i]');
    const at0 = await p.textContent('#at-n');
    await p.fill('#at-q', 'scv'); const at1 = await p.textContent('#at-n'), atRow = await p.textContent('.at-t tbody tr[data-i]');
    await p.fill('#at-q', ''); await p.click('.at-t th[data-k="#type"] [data-f]'); await p.uncheck('.at-pop [data-all]'); await p.check('.at-pop [data-v="Scour valve"]'); await p.click('.at-pop [data-o=ok]'); const at2 = await p.textContent('#at-n');
    ok(/^2 rows/.test(at0) && /^1 of 2 rows/.test(at1) && /SCV TYPE 1B/.test(atRow) && /Scour valve/.test(atRow) && /CH 0\+050\.0/.test(atRow) && /^1 of 2 rows/.test(at2), dev + ': the asset table lists them with type and chainage, searches and filters by type (' + [at0, at1, at2, atRow].join(' / ') + ')');
    await p.click('.at-t tbody tr[data-i]');
    ok(await p.evaluate(() => !document.querySelector('.at')), dev + ': tapping a row closes the table and goes to the asset');

    // ---- Esri File Geodatabases, zipped (two .gdb folders made by GDAL: points, 3D lines, polygons with a hole, curves, 2,500 rows)
    const gdbZip = fs.readFileSync(path.join(__dirname, 'fixtures', 'geodatabases.zip')).toString('base64');
    await p.evaluate(x => { const s = atob(x), u = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) u[i] = s.charCodeAt(i); GC.importFiles([new File([u], 'geodatabases.zip')]); }, gdbZip);
    await p.waitForFunction(() => GC.project.layers.some(l => /^Many \(curves\)/.test(l.name)), null, { timeout: 30000 });
    const repGdb = await closeReport(p);
    const gv = await layer(p, /^Water_Valves \(sample\)/), gm = await layer(p, /^Water_Mains \(sample\)/), gl = await layer(p, /^Lots_GDA94/), gw = await layer(p, /^Survey_WGS84/), ga = await layer(p, /^Arcs/), gn = await layer(p, /^Many/);
    const gve = gv ? await p.evaluate(c => Geo.fromWGS84(7856, c), gv.feats[1].c) : [0, 0];
    ok(gv && gv.format === 'File geodatabase' && gv.crs === 7856 && gv.feats.length === 3 && gv.feats[1].p.VALVE === 'SCV TYPE 1B' && gv.feats[1].p.DIA === 600 && gv.feats[1].p.INSTALLED === '2025-01-15' && gv.feats[2].p.VALVE === null && near(gve[0], 395140, 0.001) && near(gve[1], 6958860, 0.001) && near(gv.feats[1].c[2], 639.5, 1e-6),
      dev + ': a zipped .gdb: 3D valve points in GDA2020 MGA 56 with text, integer, date and empty attributes (' + (gv ? JSON.stringify(gv.feats[1].p) : 'none') + ')');
    ok(gm && gm.feats[0].t === 'LineString' && gm.feats[0].c.length === 3 && near(gm.feats[0].c[1][2], 639.5, 1e-6) && gm.feats[1].t === 'MultiLineString' && gm.feats[1].p.OWNER === 'Seqwater', dev + ': 3D mains, one of them in two parts');
    ok(gl && gl.crs === 28356 && gl.feats[0].t === 'Polygon' && gl.feats[0].c.length === 2 && gw && gw.crs === 4326, dev + ': a lot with a hole in GDA94 MGA 56 and a WGS84 point, each in its own coordinate system');
    const arcMid = ga ? await p.evaluate(c => Geo.fromWGS84(7856, c[Math.floor(c.length / 2)]), ga.feats[0].c) : [0, 0];
    ok(ga && ga.feats[0].c.length > 20 && near(arcMid[0], 395000, 0.6) && near(arcMid[1], 6958010, 0.05), dev + ': a true curve (circular arc) is drawn along its arc (' + arcMid.map(v => v.toFixed(2)) + ')');
    ok(gn && gn.feats.length === 2500 && gn.feats[2499].p.NAME === 'P2499', dev + ': all 2,500 rows of a bigger table');
    ok(/Tables without geometry not imported: Valve_Codes/.test(repGdb) && !/✗/.test(repGdb), dev + ': its table without geometry is reported, nothing fails');
    // the same geodatabase's files selected one by one (no folder), and a layer re-read from its stored files
    const loose = await p.evaluate(async x => {
      const s = atob(x), u = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) u[i] = s.charCodeAt(i);
      const z = await JSZip.loadAsync(u), files = [];
      for (const n of Object.keys(z.files)) if (/^sample\.gdb\//.test(n) && !z.files[n].dir) files.push(new File([await z.files[n].async('uint8array')], n.replace(/^.*\//, '')));
      const r1 = await Importers.importFiles(files);
      const l = GC.project.layers.find(l => /^Water_Mains \(sample\)/.test(l.name)), recs = await Store.getFiles(GC.project.id, l.id);
      const r2 = await Importers.importFiles(recs.map(rc => new File([rc.data], rc.name)));
      const lone = await Importers.importFiles(files.filter(f => /a00000009/.test(f.name)));
      return { names: r1.vectors.map(v => v.name), fails: r1.failures.length, stored: recs.map(rc => rc.name).sort().join(' '), again: r2.vectors.filter(v => v.part === l.part).map(v => v.geojson.features.length), lone: lone.failures.map(f => f.error).join(' ') };
    }, gdbZip);
    ok(loose.names.length === 4 && loose.names.indexOf('Water_Valves') >= 0 && !loose.fails, dev + ': selecting all the files inside the .gdb folder imports it too (' + loose.names.join(', ') + ')');
    ok(loose.again[0] === 2 && /a00000001\.gdbtable/.test(loose.stored), dev + ': a geodatabase layer keeps its own table and the catalog, so it can be re-read (Change coordinate system) (' + loose.stored + ')');
    ok(/catalog .*missing/.test(loose.lone), dev + ': one table on its own says the catalog is missing (' + loose.lone + ')');

    // ---- GeoPackage
    const g64 = await gpkg(E0, N0);
    await p.evaluate(x => { const s = atob(x), u = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) u[i] = s.charCodeAt(i); GC.importFiles([new File([u], 'assets.gpkg')]); }, g64);
    await p.waitForFunction(() => GC.project.layers.some(l => /^Pits/.test(l.name)), null, { timeout: 60000 });
    const repG = await closeReport(p);
    const wm = await layer(p, /^Water mains/), pit = await layer(p, /^Pits/);
    const wme = wm ? await p.evaluate(c => Geo.fromWGS84(7856, c), wm.feats[0].c[0]) : [0, 0];
    ok(wm && wm.crs === 7856 && wm.format === 'GeoPackage' && wm.feats[0].p.asset_id === 'WM-1234' && wm.feats[0].p.dia_mm === 150 && near(wme[0], E0 - 30, 0.001) && near(wm.feats[0].c[0][2], 638.5, 1e-9), dev + ': a GeoPackage feature table in MGA56 with its attributes and 3D points');
    ok(pit && pit.crs === 4326 && near(pit.feats[0].c[0], 151.95, 1e-9) && pit.feats[0].p.name === 'Pit A', dev + ': a second table in WGS84 (big-endian geometry, no envelope)');
    ok(/Not imported: ortho \(tiles\)/.test(repG), dev + ': its tile table is reported as not imported');

    // ---- DXF levels: a 3D polyline and an elevated polyline keep their levels; sections use them
    await p.evaluate(x => { GC.importFiles([new File([x], 'services 3D.dxf')]); }, dxf(E0, N0));
    const zb = await p.waitForSelector('#modal [data-a=ok], #modal .primary', { timeout: 15000 }).catch(() => null);
    if (zb) await zb.click();
    await p.waitForFunction(() => GC.project.layers.some(l => l.kind === 'cad'), null, { timeout: 60000 });
    const zc = await p.evaluate(() => { const l = GC.project.layers.find(l => l.kind === 'cad'), d = GC.cad.decode(l.cad); return d.lines.map(x => [l.cad.layers[x.ly], x.z ? Array.from(x.z) : null]); });
    ok(zc.length === 3 && !zc.find(x => x[0] === 'C-ALIGN')[1] && zc.find(x => x[0] === 'C-WATER')[1].join() === '636,634' && zc.find(x => x[0] === 'C-GAS')[1].join() === '639.25,639.25', dev + ': DXF levels are kept: 3D polyline 636 → 634, polyline elevation 639.25, a flat line none');
    await p.evaluate(e => { const a = Geo.toWGS84(7856, [e[0] - 100, e[1] + 150]), b = Geo.toWGS84(7856, [e[0] + 100, e[1] + 150]); GC.section.open('Across the services', [a, b]); }, EN);
    await p.waitForFunction(() => { const s = GC.section._test.state(); return s && s.prof; }, null, { timeout: 60000 });
    const xc = await p.evaluate(() => GC.section._test.state().cross.map(c => [c.name, c.ch.toFixed(1), c.z == null ? null : c.z.toFixed(2)]));
    ok(xc.some(c => c[0] === 'C-WATER' && c[1] === '100.0' && c[2] === '635.00') && xc.some(c => c[0] === 'C-GAS' && c[2] === '639.25') && !xc.some(c => c[0] === 'C-ALIGN'), dev + ': lines crossing a section show their level there (' + xc.map(c => c.join(' ')).join('; ') + ')');
    await shot(p, 'services-crossing');
    await p.evaluate(() => GC.section.close());
    await p.evaluate(() => GC.saveNow && GC.saveNow());
    await p.waitForTimeout(1500);
    await p.reload(); await p.waitForFunction(() => window.GC && GC.project && GC.project.layers.some(l => l.kind === 'cad') && GC.cad, null, { timeout: 60000 });
    const zr = await p.evaluate(() => { const l = GC.project.layers.find(l => l.kind === 'cad'), d = GC.cad.decode(l.cad); return d.lines.filter(x => x.z).length; });
    ok(zr === 2, dev + ': the levels are still there after reopening the app');
    ok(!errs.length, dev + ': no page errors' + (errs.length ? ': ' + errs.join(' | ') : ''));
    await ctx.close();
  }

  // ================= iPhone =================
  {
    const dev = 'iPhone 15 Pro';
    const { ctx, p, errs, EN } = await setup(dev);
    await p.evaluate(x => GC.importFiles([new File([x], 'Road design.xml')]), road(EN[0], EN[1], 7856).xml);
    await p.waitForFunction(() => GC.project.layers.some(l => /^CL Main/.test(l.name)) && GC.project.layers.some(l => l.dem), null, { timeout: 120000 });
    await p.evaluate(() => { const l = GC.project.layers.find(l => /^CL Main/.test(l.name)), f = l.geojson.features[0]; GC.section.forLine(f.properties.name, f.geometry, f.properties); });
    await p.waitForFunction(() => { const s = GC.section._test.state(); return s && s.prof; }, null, { timeout: 60000 });
    await p.waitForTimeout(300);
    const cvb = await p.locator('#section canvas').boundingBox();
    await p.touchscreen.tap(cvb.x + cvb.width * 0.3, cvb.y + cvb.height * 0.5);
    await p.waitForTimeout(150);
    ok(/Design · FSL design/.test(await p.textContent('#section .sec-read')), dev + ': the design levels read out on a phone too');
    await shot(p, 'phone-design-section');
    ok(!errs.length, dev + ': no page errors' + (errs.length ? ': ' + errs.join(' | ') : ''));
    await ctx.close();
  }
  await b.close(); srv.close();
  console.log(fails ? fails + ' FAILED' : 'ALL PASS');
  process.exit(fails ? 1 : 0);
})().catch(e => { console.log('FAIL ' + e.stack); process.exit(1); });
