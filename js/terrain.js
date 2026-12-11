/* GeoCanvas web — terrain: ground levels (RL, metres AHD) from the project's terrain layers and Queensland's LiDAR.
   A terrain layer is an image layer (colour relief with hillshade) that keeps its source file, so it syncs, goes on the
   team shelf and prints like any image: a DEM GeoTIFF (a grid of heights) or a LandXML surface (a TIN). Heights are read
   from that file when they are needed. Where no terrain layer covers a place, the Queensland Government's LiDAR DEM
   (Elevation/QldDem: 1 m LiDAR where flown, else coarser) is asked online. Long and cross-sections: js/section.js. */
(function (global) {
  'use strict';
  var GC = global.GC, Geo = global.Geo, Store = global.Store, Importers = global.Importers, map = GC.map, esc = GC.esc;
  var QLD = 'https://spatial-img.information.qld.gov.au/arcgis/rest/services/Elevation/QldDem/ImageServer';
  var QBOX = [137.9, -29.3, 153.7, -9.0];

  function isTerrain(l) { return !!(l && l.kind === 'raster' && l.dem); }
  /** Terrain layers, top of the layer list first (only those shown, unless all). */
  function layers(all) { return GC.project ? GC.project.layers.filter(function (l) { return isTerrain(l) && (all || l.visible); }).reverse() : []; }
  function ab(d) { return d instanceof ArrayBuffer ? d : d.buffer.slice(d.byteOffset, d.byteOffset + d.byteLength); }
  function okz(v, nd) { return v === v && v !== nd && v > -9000 && v < 1e5; }

  // ---------- grids (DEM GeoTIFF) ----------
  function gridModel(data, crs) {
    return GeoTIFF.fromArrayBuffer(ab(data)).then(function (t) { return t.getImage(); }).then(function (img) {
      var W = img.getWidth(), H = img.getHeight(), bb = img.getBoundingBox(), k = Math.max(1, Math.sqrt(W * H / 16e6)), w = Math.round(W / k), h = Math.round(H / k);
      return img.readRasters({ width: w, height: h, resampleMethod: 'bilinear', samples: [0], interleave: false }).then(function (b) {
        return { t: 'grid', crs: crs, x0: bb[0], y0: bb[3], dx: (bb[2] - bb[0]) / w, dy: (bb[3] - bb[1]) / h, w: w, h: h, z: b[0], nd: img.getGDALNoData(), box: [bb[0], bb[1], bb[2], bb[3]] };
      });
    });
  }
  function sampleGrid(m, x, y) {
    var fx = (x - m.x0) / m.dx - 0.5, fy = (m.y0 - y) / m.dy - 0.5;
    if (fx < -0.5 || fy < -0.5 || fx > m.w - 0.5 || fy > m.h - 0.5) return null;
    var ix = Math.floor(fx), iy = Math.floor(fy), tx = fx - ix, ty = fy - iy, s = 0, ws = 0;
    for (var j = 0; j < 2; j++) for (var i = 0; i < 2; i++) {
      var xx = Math.max(0, Math.min(m.w - 1, ix + i)), yy = Math.max(0, Math.min(m.h - 1, iy + j)), v = m.z[yy * m.w + xx];
      if (!okz(v, m.nd)) continue;
      var wt = (i ? tx : 1 - tx) * (j ? ty : 1 - ty); s += v * wt; ws += wt;
    }
    return ws > 1e-6 ? s / ws : null;
  }

  // ---------- TINs (LandXML surfaces) ----------
  function attr(s, k) { var m = new RegExp('\\b' + k + '\\s*=\\s*"([^"]*)"', 'i').exec(s); return m ? m[1] : null; }
  /** The parts of a LandXML file GeoCanvas reads: {epsg, unit, surfaces: [{name, x, y, z (Float64Array), f (Uint32Array)}]} */
  function parseLandXML(text) {
    var out = { epsg: null, unit: 1, surfaces: [] };
    var cs = /<CoordinateSystem\b[^>]*>/i.exec(text);
    if (cs) { var e = attr(cs[0], 'epsgCode'); if (e && /^\d+$/.test(e)) out.epsg = +e; out.csName = attr(cs[0], 'horizontalCoordinateSystemName') || attr(cs[0], 'name'); }
    var un = /<Imperial\b[^>]*linearUnit\s*=\s*"([^"]*)"/i.exec(text);
    if (un) out.unit = /survey/i.test(un[1]) ? 1200 / 3937 : 0.3048;
    var re = /<Surface\b([^>]*)>([\s\S]*?)<\/Surface>/g, m;
    while ((m = re.exec(text))) {
      var body = m[2], ids = Object.create(null), xs = [], ys = [], zs = [], fs = [], q;
      var pr = /<P\b([^>]*)>([^<]*)<\/P>/g;
      while ((q = pr.exec(body))) {
        var v = q[2].trim().split(/\s+/); if (v.length < 3) continue;
        ids[attr(q[1], 'id')] = xs.length; ys.push(+v[0] * out.unit); xs.push(+v[1] * out.unit); zs.push(+v[2] * out.unit); // LandXML points are "northing easting elevation"
      }
      var fr = /<F\b([^>]*)>([^<]*)<\/F>/g;
      while ((q = fr.exec(body))) {
        if (attr(q[1], 'i') === '1') continue; // an invisible face (outside the boundary)
        var c = q[2].trim().split(/\s+/), a = ids[c[0]], b = ids[c[1]], d = ids[c[2]];
        if (a != null && b != null && d != null) fs.push(a, b, d);
      }
      if (fs.length) out.surfaces.push({ name: attr(m[1], 'name') || 'Surface ' + (out.surfaces.length + 1), x: Float64Array.from(xs), y: Float64Array.from(ys), z: Float64Array.from(zs), f: Uint32Array.from(fs) });
    }
    return out;
  }
  function tinModel(s, crs) {
    var n = s.f.length / 3, box = [Infinity, Infinity, -Infinity, -Infinity], i;
    for (i = 0; i < s.x.length; i++) { if (s.x[i] < box[0]) box[0] = s.x[i]; if (s.x[i] > box[2]) box[2] = s.x[i]; if (s.y[i] < box[1]) box[1] = s.y[i]; if (s.y[i] > box[3]) box[3] = s.y[i]; }
    var G = Math.max(1, Math.min(1024, Math.round(Math.sqrt(n / 3)))), cw = (box[2] - box[0]) / G || 1, ch = (box[3] - box[1]) / G || 1;
    var cell = function (x, y) { return [Math.max(0, Math.min(G - 1, Math.floor((x - box[0]) / cw))), Math.max(0, Math.min(G - 1, Math.floor((y - box[1]) / ch)))]; };
    var cnt = new Uint32Array(G * G + 1), span = function (t, fn) {
      var a = s.f[3 * t], b = s.f[3 * t + 1], c = s.f[3 * t + 2];
      var lo = cell(Math.min(s.x[a], s.x[b], s.x[c]), Math.min(s.y[a], s.y[b], s.y[c])), hi = cell(Math.max(s.x[a], s.x[b], s.x[c]), Math.max(s.y[a], s.y[b], s.y[c]));
      for (var gy = lo[1]; gy <= hi[1]; gy++) for (var gx = lo[0]; gx <= hi[0]; gx++) fn(gy * G + gx);
    };
    for (i = 0; i < n; i++) span(i, function (k) { cnt[k + 1]++; });
    for (i = 0; i < G * G; i++) cnt[i + 1] += cnt[i];
    var idx = new Uint32Array(cnt[G * G]), fill = cnt.slice(0, G * G);
    for (i = 0; i < n; i++) span(i, function (k) { idx[fill[k]++] = i; });
    return { t: 'tin', crs: crs, s: s, G: G, box: box, cw: cw, chh: ch, start: cnt, idx: idx };
  }
  function sampleTin(m, x, y) {
    var b = m.box; if (x < b[0] || x > b[2] || y < b[1] || y > b[3]) return null;
    var gx = Math.max(0, Math.min(m.G - 1, Math.floor((x - b[0]) / m.cw))), gy = Math.max(0, Math.min(m.G - 1, Math.floor((y - b[1]) / m.chh))), k = gy * m.G + gx, s = m.s;
    for (var j = m.start[k]; j < m.start[k + 1]; j++) {
      var t = m.idx[j], a = s.f[3 * t], bb = s.f[3 * t + 1], c = s.f[3 * t + 2];
      var x1 = s.x[a], y1 = s.y[a], x2 = s.x[bb], y2 = s.y[bb], x3 = s.x[c], y3 = s.y[c];
      var d = (y2 - y3) * (x1 - x3) + (x3 - x2) * (y1 - y3); if (!d) continue;
      var l1 = ((y2 - y3) * (x - x3) + (x3 - x2) * (y - y3)) / d, l2 = ((y3 - y1) * (x - x3) + (x1 - x3) * (y - y3)) / d, l3 = 1 - l1 - l2;
      if (l1 >= -1e-9 && l2 >= -1e-9 && l3 >= -1e-9) return l1 * s.z[a] + l2 * s.z[bb] + l3 * s.z[c];
    }
    return null;
  }
  function sample(m, lon, lat) {
    var p = m.crs === 4326 || m.crs === 7844 || m.crs === 4283 ? [lon, lat] : Geo.fromWGS84(m.crs, [lon, lat]);
    return m.t === 'grid' ? sampleGrid(m, p[0], p[1]) : sampleTin(m, p[0], p[1]);
  }
  /** The colour relief picture of a TIN, warped to the map like a GeoTIFF: {dataURL, bounds}. */
  function tinPicture(m, name) {
    var b = m.box, W = b[2] - b[0], H = b[3] - b[1], cell = Math.max(W, H) / 1600, w = Math.max(2, Math.ceil(W / cell)), h = Math.max(2, Math.ceil(H / cell));
    var z = new Float32Array(w * h);
    for (var y = 0; y < h; y++) for (var x = 0; x < w; x++) { var v = sampleTin(m, b[0] + (x + 0.5) * cell, b[3] - (y + 0.5) * cell); z[y * w + x] = v == null ? NaN : v; }
    var rel = Importers.relief(z, w, h, null, cell, cell);
    var r = Importers.warpRaster({ rgba: rel.rgba, w: w, h: h, bbox: [b[0], b[3] - h * cell, b[0] + w * cell, b[3]] }, m.crs, name, []);
    r.min = rel.min; r.max = rel.max; return r;
  }

  // ---------- the models of the project's terrain layers ----------
  var models = {};
  function model(l) {
    var key = GC.project.id + '|' + l.id + '|' + l.dem.file + '|' + (l.dem.surface || '');
    if (models[key]) return models[key];
    var p = Store.getFiles(GC.project.id, l.id).then(function (fs) {
      var f = fs.filter(function (x) { return x.name === l.dem.file; })[0] || fs[0];
      if (!f) return null;
      if (l.dem.type === 'tin') {
        var lx = parseLandXML(new TextDecoder().decode(new Uint8Array(ab(f.data)))), s = lx.surfaces.filter(function (x) { return x.name === l.dem.surface; })[0] || lx.surfaces[0];
        return s ? tinModel(s, l.dem.crs) : null;
      }
      return gridModel(f.data, l.dem.crs);
    }).catch(function () { return null; });
    models[key] = p;
    p.then(function (m) { if (!m) delete models[key]; });
    var keys = Object.keys(models); if (keys.length > 8) delete models[keys[0]]; // keep a few in memory
    return p;
  }
  function covers(l, lon, lat) { var b = l.bounds; return lat >= Math.min(b[0][0], b[1][0]) && lat <= Math.max(b[0][0], b[1][0]) && lon >= Math.min(b[0][1], b[1][1]) && lon <= Math.max(b[0][1], b[1][1]); }

  // ---------- QLD LiDAR (online) ----------
  var lcache = new Map(), lnames = {};
  function inQld(p) { return p[0] >= QBOX[0] && p[0] <= QBOX[2] && p[1] >= QBOX[1] && p[1] <= QBOX[3]; }
  function lkey(p) { return p[0].toFixed(6) + ',' + p[1].toFixed(6); }
  function lidarName() {
    var ns = Object.keys(lnames).map(function (n) { return n.replace(/_Prj$/i, '').replace(/_/g, ' ') + (lnames[n] ? ' · ' + lnames[n] : ''); });
    return 'QLD LiDAR' + (ns.length ? ' (' + ns.slice(0, 2).join(', ') + (ns.length > 2 ? ' …' : '') + ')' : '');
  }
  function resText(r) { r = +r; return !(r > 0) ? '' : r < 1.5 ? (r < 0.75 ? '0.5 m' : '1 m') : Math.round(r) + ' m'; }
  /** Heights of points from the QLD LiDAR service: Float64Array (NaN where there are none). */
  function lidar(pts) {
    var out = new Float64Array(pts.length).fill(NaN), need = [];
    pts.forEach(function (p, i) { if (!inQld(p)) return; var c = lcache.get(lkey(p)); if (c !== undefined) out[i] = c; else need.push(i); });
    if (!need.length) return Promise.resolve(out);
    if (navigator.onLine === false) return Promise.reject(new Error('needs internet'));
    var batches = []; for (var i = 0; i < need.length; i += 1000) batches.push(need.slice(i, i + 1000));
    var one = function (idx) {
      var g = { points: idx.map(function (k) { return [+pts[k][0].toFixed(7), +pts[k][1].toFixed(7)]; }), spatialReference: { wkid: 4326 } };
      var body = 'geometry=' + encodeURIComponent(JSON.stringify(g)) + '&geometryType=esriGeometryMultipoint&returnFirstValueOnly=true&interpolation=RSP_BilinearInterpolation&outFields=name&f=json';
      return fetch(QLD + '/getSamples', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: body }).then(function (r) {
        if (!r.ok) throw new Error('the service answered ' + r.status); return r.json();
      }).then(function (j) {
        if (j.error) throw new Error(j.error.message || 'the service refused');
        idx.forEach(function (k) { lcache.set(lkey(pts[k]), NaN); });
        (j.samples || []).forEach(function (s) {
          var k = idx[s.locationId]; if (k == null) return;
          var v = parseFloat(s.value); if (!(v > -9000 && v < 1e5)) v = NaN;
          out[k] = v; lcache.set(lkey(pts[k]), v);
          if (v === v && s.attributes && s.attributes.name && !/bathym/i.test(s.attributes.name)) lnames[s.attributes.name] = resText(s.resolution);
        });
      });
    };
    var chain = Promise.resolve(), par = [];
    batches.forEach(function (bt, i) { if (i < 3) par.push(one(bt)); else chain = chain.then(function () { return one(bt); }); });
    if (lcache.size > 200000) lcache.clear();
    return Promise.all(par).then(function () { return chain; }).then(function () { return out; });
  }

  // ---------- heights at a place and along a line ----------
  /** Every height at a place: [{name, z, kind: 'surface'|'lidar', id}] (terrain layers shown, top first, then LiDAR). */
  function heightsAt(lon, lat, opt) {
    opt = opt || {};
    var rows = [], ls = layers().filter(function (l) { return covers(l, lon, lat); });
    var jobs = ls.map(function (l, i) { return model(l).then(function (m) { var z = m ? sample(m, lon, lat) : null; if (z != null) rows.push({ name: l.name, z: z, kind: 'surface', id: l.id, o: i }); }); });
    if (opt.lidar !== false) jobs.push(lidar([[lon, lat]]).then(function (z) { if (z[0] === z[0]) rows.push({ name: lidarName(), z: z[0], kind: 'lidar', o: 1e9 }); }, function () { /* offline */ }));
    return Promise.all(jobs).then(function () { return rows.sort(function (a, b) { return a.o - b.o; }); });
  }
  /** The ground level at a place: {z, src} from the top terrain layer there, else QLD LiDAR; null when unknown. */
  function groundAt(lon, lat) { return heightsAt(lon, lat).then(function (r) { return r.length ? { z: r[0].z, src: r[0].name } : null; }); }

  var STEPS = [0.5, 1, 2, 5, 10, 20, 25, 50, 100, 200];
  function autoStep(len) { var want = len / 1500; for (var i = 0; i < STEPS.length; i++) if (STEPS[i] >= want) return Math.max(1, STEPS[i]); return 200; }
  /** Points along a line every step metres (and at every bend): {pts, ch, len, step} */
  function densify(coords, step) {
    var len = Geo.pathLength(coords); step = step || autoStep(len);
    if (len / step > 6000) step = len / 6000;
    var pts = [], ch = [], acc = 0;
    for (var i = 1; i < coords.length; i++) {
      var a = coords[i - 1], b = coords[i], L = Geo.geodesic(a, b), n = Math.max(1, Math.ceil(L / step - 1e-9));
      if (!L) continue;
      for (var k = 0; k < n; k++) { var t = k / n; pts.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]); ch.push(acc + L * t); }
      acc += L;
    }
    pts.push(coords[coords.length - 1].slice(0, 2)); ch.push(acc);
    return { pts: pts, ch: ch, len: acc, step: step };
  }
  /** The point and direction at a distance along a line: {p: [lon, lat], brg: degrees} */
  function pointAt(coords, d) {
    var acc = 0;
    for (var i = 1; i < coords.length; i++) {
      var a = coords[i - 1], b = coords[i], L = Geo.geodesic(a, b);
      if (acc + L >= d || i === coords.length - 1) { var t = L ? Math.max(0, Math.min(1, (d - acc) / L)) : 0; return { p: [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t], brg: Geo.bearing(a, b) }; }
      acc += L;
    }
    return { p: coords[0], brg: 0 };
  }
  /** A point at a distance and bearing (metres, degrees) from p (local plane: fine within a kilometre or two). */
  function offset(p, brg, d) {
    var r = brg * Math.PI / 180, f = p[1] * Math.PI / 180, kx = 111412.84 * Math.cos(f) - 93.5 * Math.cos(3 * f), ky = 111132.954 - 559.822 * Math.cos(2 * f) + 1.175 * Math.cos(4 * f); // metres per degree on GRS80
    return [p[0] + d * Math.sin(r) / kx, p[1] + d * Math.cos(r) / ky];
  }
  /** Heights along a line: {pts, ch, len, step, series: [{name, z: Float64Array, kind, id}], notes: []}. opt: {step, lidar} */
  function profile(coords, opt) {
    opt = opt || {};
    var d = densify(coords, opt.step), out = { pts: d.pts, ch: d.ch, len: d.len, step: d.step, series: [], notes: [] };
    var bb = [Infinity, Infinity, -Infinity, -Infinity]; d.pts.forEach(function (p) { bb[0] = Math.min(bb[0], p[0]); bb[1] = Math.min(bb[1], p[1]); bb[2] = Math.max(bb[2], p[0]); bb[3] = Math.max(bb[3], p[1]); });
    var ls = layers().filter(function (l) { var b = l.bounds; return !(Math.max(b[0][1], b[1][1]) < bb[0] || Math.min(b[0][1], b[1][1]) > bb[2] || Math.max(b[0][0], b[1][0]) < bb[1] || Math.min(b[0][0], b[1][0]) > bb[3]); });
    var got = [];
    // the line's own levels (a design alignment, pipe inverts, a 3D string or polyline): first, so the ground is compared with it
    var zs = coords.map(function (p) { return p.length > 2 && isFinite(p[2]) ? +p[2] : NaN; }), nz = zs.filter(function (z) { return z === z; });
    if (opt.design !== false && nz.length >= 2 && nz.some(function (z) { return z !== 0; })) {
      var vc = [0]; for (var i = 1; i < coords.length; i++) vc.push(vc[i - 1] + Geo.geodesic(coords[i - 1], coords[i]));
      var dz = new Float64Array(d.ch.length), j = 0;
      for (var k = 0; k < d.ch.length; k++) {
        var c = d.ch[k]; while (j < vc.length - 2 && vc[j + 1] < c) j++;
        var a = zs[j], b = zs[j + 1], t = vc[j + 1] > vc[j] ? Math.max(0, Math.min(1, (c - vc[j]) / (vc[j + 1] - vc[j]))) : 0;
        dz[k] = a === a && b === b ? a + (b - a) * t : t < 0.5 ? a : b;
      }
      got.push({ name: opt.zName || 'Line levels', z: dz, kind: 'design', o: -1 });
    }
    var jobs = ls.map(function (l, i) {
      return model(l).then(function (m) {
        if (!m) { out.notes.push('“' + l.name + '” is not on this device yet.'); return; }
        var z = new Float64Array(d.pts.length), any = false;
        for (var k = 0; k < d.pts.length; k++) { var v = sample(m, d.pts[k][0], d.pts[k][1]); z[k] = v == null ? NaN : v; if (v != null) any = true; }
        if (any) got.push({ name: l.name, z: z, kind: 'surface', id: l.id, o: i });
      });
    });
    if (opt.lidar !== false) jobs.push(lidar(d.pts).then(function (z) {
      for (var k = 0; k < z.length; k++) if (z[k] === z[k]) { got.push({ name: lidarName(), z: z, kind: 'lidar', o: 1e9 }); return; }
    }, function (e) { out.notes.push('QLD LiDAR ' + (navigator.onLine === false || /needs internet/.test(e.message) ? 'needs internet.' : 'could not be read (' + e.message + ').')); }));
    return Promise.all(jobs).then(function () { out.series = got.sort(function (a, b) { return a.o - b.o; }); return out; });
  }

  // ---------- on the map: tap a terrain layer, RL on every card ----------
  function fmtZ(z) { return z.toFixed(2) + ' m'; }
  /** Adds "RL … m" under a card's details when the ground level there is known (js/cards.js). */
  function cardRow(body, at, refit) {
    if (!at || !isFinite(at[0])) return;
    var el = document.createElement('div'); el.className = 'gc-rl'; el.hidden = true; body.parentNode.insertBefore(el, body.nextSibling);
    groundAt(at[0], at[1]).then(function (r) {
      if (!r || !el.isConnected) return;
      el.innerHTML = '<b>RL ' + fmtZ(r.z) + '</b> <small>ground · ' + esc(r.src) + '</small>'; el.hidden = false; refit();
    }).catch(function () { /* unknown */ });
  }
  /** A tap on a terrain layer that is shown: its card lists the heights there. */
  function identify(ll) {
    var hit = layers().filter(function (l) { return covers(l, ll.lng, ll.lat); })[0];
    if (!hit) return false;
    var body = document.createElement('div'); body.innerHTML = '<p class="gc-hint">Reading heights…</p>';
    GC.card.open({ ll: ll, at: [ll.lng, ll.lat], title: hit.name, sub: 'Terrain · ' + (hit.dem.type === 'tin' ? 'LandXML surface' : 'DEM') + ' · RL ' + hit.dem.min + '–' + hit.dem.max + ' m', body: body, noRL: true,
      zoom: L.latLngBounds(hit.bounds),
      more: GC.section ? [{ label: 'Cross-section here…', fn: function () { GC.closeInspector(); GC.section.crossAt([ll.lng, ll.lat]); } }] : [] });
    heightsAt(ll.lng, ll.lat).then(function (rows) {
      body.innerHTML = rows.length ? '<table class="gb-table">' + rows.map(function (r) { return '<tr><th>' + esc(r.name) + '</th><td><b>RL ' + fmtZ(r.z) + '</b></td></tr>'; }).join('') + '</table>' +
        (rows.length > 1 ? '<p class="gc-hint">' + esc(rows[0].name) + ' is ' + Math.abs(rows[0].z - rows[rows.length - 1].z).toFixed(2) + ' m ' + (rows[0].z >= rows[rows.length - 1].z ? 'above' : 'below') + ' ' + esc(rows[rows.length - 1].name) + ' here.</p>' : '')
        : '<p class="gc-hint">No height here (outside the surface' + (navigator.onLine === false ? '; QLD LiDAR needs internet' : '') + ').</p>';
      if (GC.card.current()) GC.card.current().refit();
    });
    return true;
  }

  // ---------- making terrain layers ----------
  function storeAndInsert(l, file, buf) {
    GC.insertLayer(l);
    return (GC.storeSources ? GC.storeSources(l, [{ name: file, buf: buf }]) : Promise.resolve()).then(function () { return l; });
  }
  function looksMga(s) { var e = 0, nn = 0; for (var i = 0; i < Math.min(s.x.length, 50); i++) { if (s.x[i] > 100000 && s.x[i] < 900000) e++; if (s.y[i] > 6000000 && s.y[i] < 10000000) nn++; } return e && nn; }
  /** A LandXML file: each surface becomes a terrain layer. Resolves the layers made ([] if the file has no surfaces). */
  /** Surfaces of a LandXML file → terrain layers. Resolves {made: [layers], code (the CRS used), cancelled}.
      opt.quiet: no toast or zoom (js/panels.js reports them with the file's other layers). */
  function importLandXML(file, opt) {
    opt = opt || {};
    GC.busy('Reading ' + file.name + '…');
    var buf, used = null, cancelled = false;
    return file.arrayBuffer().then(function (b) {
      buf = b;
      var lx = parseLandXML(new TextDecoder().decode(new Uint8Array(b)));
      GC.busy(null);
      if (!lx.surfaces.length) { if (!opt.quiet) GC.toast(file.name + ' has no surfaces (TINs) for GeoCanvas to show.', 'warn', 7000); return []; }
      var pick = lx.epsg && Geo.CRS[lx.epsg] ? Promise.resolve(lx.epsg) : GC.pickCRS('Which coordinate system?', file.name + ' is in ' + (looksMga(lx.surfaces[0]) ? 'MGA-style' : 'projected') + ' coordinates' + (lx.csName ? ' (“' + lx.csName + '”)' : '') + ' but does not give an EPSG code. Choose it to continue.', Geo.pickerOptions(56));
      return pick.then(function (code) {
        if (!code) { cancelled = true; return []; }
        used = code;
        GC.busy('Drawing ' + lx.surfaces.length + (lx.surfaces.length === 1 ? ' surface…' : ' surfaces…'));
        return new Promise(function (r) { setTimeout(r, 30); }).then(function () {
          var made = [];
          return lx.surfaces.reduce(function (ch, s) {
            return ch.then(function () {
              var m = tinModel(s, code), pic = tinPicture(m, s.name), base = file.name.replace(/\.[^.]+$/, '');
              var l = { id: global.Ink.uid(), name: lx.surfaces.length > 1 || s.name !== base ? s.name + ' (' + base + ')' : s.name, kind: 'raster', visible: true, opacity: 0.7, locked: true, dataURL: pic.dataURL, bounds: pic.bounds, crs: code, format: 'LandXML surface', warnings: [], created: Date.now(),
                dem: { type: 'tin', file: file.name, surface: s.name, crs: code, min: pic.min, max: pic.max, n: s.x.length } };
              models[GC.project.id + '|' + l.id + '|' + file.name + '|' + s.name] = Promise.resolve(m);
              return storeAndInsert(l, file.name, buf).then(function () { made.push(l); });
            });
          }, Promise.resolve()).then(function () { return made; });
        });
      });
    }).then(function (made) {
      GC.busy(null);
      if (made && made.length && !opt.quiet) {
        var b = null; made.forEach(function (l) { var lb = L.latLngBounds(l.bounds); b = b ? b.extend(lb) : lb; });
        map.fitBounds(b, { padding: [60, 60], maxZoom: 18 }); GC.saveNow();
        GC.toast('Imported ' + made.map(function (l) { return '“' + l.name + '”'; }).join(', ') + ': tap it for ground levels, or any line › More › Long section.', 'ok', 7000);
      }
      return { made: made || [], code: used, cancelled: cancelled };
    }).catch(function (e) { GC.busy(null); if (!opt.quiet) GC.toast('Could not read ' + file.name + ': ' + e.message, 'err'); return { made: [], code: null, error: e.message }; });
  }
  function isLandXML(f) { return /\.(xml|landxml)$/i.test(f.name) && !/\.(shp|dbf|shx|prj|tif|tiff|aux|jpg|jpeg|png|jp2|ecw|sid|img|lyr|mxd|gpkg)\.xml$/i.test(f.name); } // not .shp.xml / .aux.xml metadata

  /** Add › Terrain from QLD LiDAR: the heights of the area on screen as a terrain layer (kept in the project, works offline). */
  function downloadView() {
    var b = map.getBounds(), c = b.getCenter();
    if (!inQld([c.lng, c.lat])) { GC.toast('QLD LiDAR covers Queensland only.', 'warn'); return; }
    var zone = Geo.utmZone(c.lng), code = 7800 + zone, env = [Infinity, Infinity, -Infinity, -Infinity];
    [b.getSouthWest(), b.getNorthEast(), b.getNorthWest(), b.getSouthEast()].forEach(function (p) { var q = Geo.fromWGS84(code, [p.lng, p.lat]); env[0] = Math.min(env[0], q[0]); env[1] = Math.min(env[1], q[1]); env[2] = Math.max(env[2], q[0]); env[3] = Math.max(env[3], q[1]); });
    var W = env[2] - env[0], H = env[3] - env[1], opts = [1, 2, 5, 10, 20, 50].filter(function (r) { return W / r <= 4096 && H / r <= 4096 && W * H / r / r <= 6e6; });
    if (!opts.length) { GC.toast('Zoom in: the area on screen is too big for one terrain download.', 'warn'); return; }
    var size = function (r) { var w = Math.ceil(W / r), h = Math.ceil(H / r); return { w: w, h: h, mb: w * h * 4 / 2.2e6 }; };
    var km = function (v) { return v >= 1000 ? (v / 1000).toFixed(1) + ' km' : Math.round(v) + ' m'; };
    GC.modal('<h2>Terrain from QLD LiDAR</h2><p class="sub">Downloads the ground heights of the area on screen (' + km(W) + ' × ' + km(H) + ', MGA zone ' + zone + ') from the Queensland Government’s LiDAR as a terrain layer. It is kept in the project, syncs with the team and works offline: tap it for ground levels and use it in long sections.</p>' +
      '<label class="field" style="margin:8px 0">Detail<select id="tl-res">' + opts.map(function (r) { var s = size(r); return '<option value="' + r + '">' + r + ' m grid · ' + s.w.toLocaleString() + ' × ' + s.h.toLocaleString() + ' heights · about ' + Math.max(1, Math.round(s.mb)) + ' MB</option>'; }).join('') + '</select></label>' +
      '<p class="hint">LiDAR is 1 m where it has been flown (Toowoomba 2015 here); finer grids than the LiDAR only add size.</p>' +
      '<div class="actions"><button class="btn" data-a="no">Cancel</button><button class="btn primary" data-a="ok">Download</button></div>', function (el, close) {
      el.querySelector('[data-a=no]').onclick = close;
      el.querySelector('[data-a=ok]').onclick = function () {
        var r = +el.querySelector('#tl-res').value, s = size(r); close();
        if (navigator.onLine === false) { GC.toast('Downloading terrain needs internet.', 'warn'); return; }
        GC.busy('Downloading terrain (' + s.w + ' × ' + s.h + ')…');
        var u = QLD + '/exportImage?bbox=' + [env[0], env[1], env[0] + s.w * r, env[1] + s.h * r].map(function (v) { return v.toFixed(2); }).join(',') + '&bboxSR=' + code + '&imageSR=' + code + '&size=' + s.w + ',' + s.h +
          '&format=tiff&pixelType=F32&noData=-9999&interpolation=RSP_BilinearInterpolation&compression=LZ77&f=image';
        fetch(u).then(function (res) {
          if (!res.ok) throw new Error('the service answered ' + res.status);
          if (!/tif/i.test(res.headers.get('content-type') || '')) return res.text().then(function (t) { throw new Error((/"message"\s*:\s*"([^"]+)/.exec(t) || [])[1] || 'the service sent no picture'); });
          return res.arrayBuffer();
        }).then(function (buf) {
          GC.busy(null);
          return GC.importFiles([new File([buf], 'QLD LiDAR terrain ' + r + ' m.tif', { type: 'image/tiff' })]);
        }).catch(function (e) { GC.busy(null); GC.toast('Could not download terrain: ' + e.message, 'err', 8000); });
      };
    });
  }

  GC.terrain = { isTerrain: isTerrain, layers: layers, heightsAt: heightsAt, groundAt: groundAt, profile: profile, densify: densify, pointAt: pointAt, offset: offset, autoStep: autoStep,
    identify: identify, cardRow: cardRow, importLandXML: importLandXML, isLandXML: isLandXML, downloadView: downloadView, lidarName: lidarName,
    _test: { parseLandXML: parseLandXML, tinModel: tinModel, sampleTin: sampleTin, sampleGrid: sampleGrid, model: model, lidar: lidar } };
})(window);
