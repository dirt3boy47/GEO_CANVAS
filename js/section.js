/* GeoCanvas web — long sections and cross-sections.
   Any line (a GIS or KML line, a drawn line, a GPS track, an action line, a measured line, a CAD drawing's alignment
   layers) can be opened as a long section: the ground along it from every terrain layer shown (DEM or LandXML surface,
   js/terrain.js) and from QLD LiDAR, against chainage. Lines of the other layers shown that cross it (services,
   fences, boundaries, CAD linework) are marked where they cross. Drag along the graph (the hitline) to read every
   level and the matching place on the map; Measure gives the chainage and level difference and the grade between two
   points of the graph; Cross-section cuts across the line at the hitline (or anywhere, from a terrain layer's card)
   and steps along it. Export: CSV, PNG and an A3 PDF. */
(function (global) {
  'use strict';
  var GC = global.GC, Geo = global.Geo, map = GC.map, esc = GC.esc;
  var COLORS = ['#e8710a', '#1a73e8', '#9334e6', '#d01884', '#b06000', '#00838f'], LIDAR = '#2e7d32', XCOL = '#c5221f', DESIGN = '#a50e0e';
  var LAST = 'gc-section-opts';
  var S = null, el = null, cv = null, group = L.layerGroup(), cursorMk = null, seq = 0;

  function opts() { var o = {}; try { o = JSON.parse(localStorage.getItem(LAST) || '{}'); } catch (e) { /* ignore */ } return Object.assign({ step: 0, ve: 0, lidar: true, cross: true, xw: 20, xstep: 20 }, o); }
  function saveOpts() { try { localStorage.setItem(LAST, JSON.stringify({ step: S.o.step, ve: S.o.ve, lidar: S.o.lidar, cross: S.o.cross, xw: S.o.xw, xstep: S.o.xstep })); } catch (e) { /* ignore */ } }
  function fmtCh(v, dp) {
    dp = dp || 0; var neg = v < -1e-9, r = +Math.abs(v).toFixed(dp), k = Math.floor(r / 1000 + 1e-9), ms = (r - k * 1000).toFixed(dp).split('.');
    return 'CH ' + (neg ? '-' : '') + k + '+' + ('000' + ms[0]).slice(-3) + (dp ? '.' + ms[1] : '');
  }
  function parseCh(t) { t = String(t || '').trim().replace(/^ch\s*/i, ''); var m = /^(-?\d+)\+(\d+(?:\.\d+)?)$/.exec(t); if (m) return (+m[1]) * 1000 + (m[1][0] === '-' ? -1 : 1) * +m[2]; var v = parseFloat(t); return isFinite(v) ? v : 0; }
  function off(v) { return (v < 0 ? 'L ' : v > 0 ? 'R ' : '') + Math.abs(v).toFixed(1) + ' m'; }

  // ---------- lines of other layers that cross the section ----------
  function crossings(coords) {
    var lat0 = coords[0][1] * Math.PI / 180, kx = 111320 * Math.cos(lat0), ky = 110574, x0 = coords[0][0], y0 = coords[0][1];
    var P = function (c) { return [(c[0] - x0) * kx, (c[1] - y0) * ky]; };
    var segs = [], acc = 0, bb = [Infinity, Infinity, -Infinity, -Infinity];
    for (var i = 1; i < coords.length; i++) {
      var a = P(coords[i - 1]), b = P(coords[i]), L = Math.hypot(b[0] - a[0], b[1] - a[1]);
      segs.push({ a: a, b: b, s: acc, L: L }); acc += L;
      bb[0] = Math.min(bb[0], a[0], b[0]); bb[1] = Math.min(bb[1], a[1], b[1]); bb[2] = Math.max(bb[2], a[0], b[0]); bb[3] = Math.max(bb[3], a[1], b[1]);
    }
    var scale = acc ? Geo.pathLength(coords) / acc : 1; // local plane → ellipsoid distance
    var G = Math.max(1, Math.min(256, Math.round(Math.sqrt(segs.length)))), cw = (bb[2] - bb[0]) / G || 1, chh = (bb[3] - bb[1]) / G || 1, cells = {};
    var key = function (x, y) { return Math.max(0, Math.min(G - 1, Math.floor((x - bb[0]) / cw))) + ',' + Math.max(0, Math.min(G - 1, Math.floor((y - bb[1]) / chh))); };
    segs.forEach(function (s, k) {
      var gx0 = Math.floor((Math.min(s.a[0], s.b[0]) - bb[0]) / cw), gx1 = Math.floor((Math.max(s.a[0], s.b[0]) - bb[0]) / cw), gy0 = Math.floor((Math.min(s.a[1], s.b[1]) - bb[1]) / chh), gy1 = Math.floor((Math.max(s.a[1], s.b[1]) - bb[1]) / chh);
      for (var gx = Math.max(0, gx0); gx <= Math.min(G - 1, gx1); gx++) for (var gy = Math.max(0, gy0); gy <= Math.min(G - 1, gy1); gy++) (cells[gx + ',' + gy] = cells[gx + ',' + gy] || []).push(k);
    });
    var near = function (q, s) { var dx = s.b[0] - s.a[0], dy = s.b[1] - s.a[1], l2 = dx * dx + dy * dy, t = l2 ? Math.max(0, Math.min(1, ((q[0] - s.a[0]) * dx + (q[1] - s.a[1]) * dy) / l2)) : 0; return Math.hypot(q[0] - s.a[0] - t * dx, q[1] - s.a[1] - t * dy); };
    var onSec = function (q) { var c = cells[key(q[0], q[1])] || []; for (var j = 0; j < c.length; j++) if (near(q, segs[c[j]]) < 0.05) return true; return false; };
    var out = [], llbb = [x0 + bb[0] / kx, y0 + bb[1] / ky, x0 + bb[2] / kx, y0 + bb[3] / ky];
    var test = function (p, q, name, layer, color, dia) {
      if (Math.max(p[0], q[0]) < llbb[0] || Math.min(p[0], q[0]) > llbb[2] || Math.max(p[1], q[1]) < llbb[1] || Math.min(p[1], q[1]) > llbb[3]) return;
      var A = P(p), B = P(q), seen = {};
      [key(A[0], A[1]), key(B[0], B[1]), key((A[0] + B[0]) / 2, (A[1] + B[1]) / 2)].forEach(function (kk) {
        (cells[kk] || []).forEach(function (k) {
          if (seen[k]) return; seen[k] = 1;
          var s = segs[k], r = [s.b[0] - s.a[0], s.b[1] - s.a[1]], d = [B[0] - A[0], B[1] - A[1]], den = r[0] * d[1] - r[1] * d[0]; if (!den) return;
          var w = [A[0] - s.a[0], A[1] - s.a[1]], t = (w[0] * d[1] - w[1] * d[0]) / den, u = (w[0] * r[1] - w[1] * r[0]) / den;
          if (!(t >= 0 && t <= 1 && u >= 0 && u <= 1)) return;
          if (onSec(A) && onSec(B)) return; // the line itself, or a piece lying along it: not a crossing
          var z = p.length > 2 && q.length > 2 && isFinite(p[2]) && isFinite(q[2]) && (p[2] || q[2]) ? p[2] + u * (q[2] - p[2]) : null; // its level there (3D lines)
          out.push({ ch: (s.s + t * s.L) * scale, name: name, layer: layer, color: color, z: z, dia: z != null && dia > 0 ? dia : null });
        });
      });
    };
    var line = function (cs, name, layer, color, dia) { for (var j = 1; j < cs.length; j++) test(cs[j - 1], cs[j], name, layer, color, dia); };
    var geom = function (g, name, layer, color, dia) {
      if (!g) return; var c = g.coordinates;
      if (g.type === 'LineString') line(c, name, layer, color, dia);
      else if (g.type === 'MultiLineString' || g.type === 'Polygon') c.forEach(function (x) { line(x, name, layer, color); });
      else if (g.type === 'MultiPolygon') c.forEach(function (pp) { pp.forEach(function (x) { line(x, name, layer, color); }); });
      else if (g.type === 'GeometryCollection') g.geometries.forEach(function (h) { geom(h, name, layer, color); });
    };
    (GC.project ? GC.project.layers : []).forEach(function (l) {
      if (!l.visible || out.length > 400) return;
      if (l.kind === 'vector' && l.ifc) return; // 3D models are cut through instead (js/ifc.js)
      if (l.kind === 'vector') {
        var vis = GC.featVisibility ? GC.featVisibility(l) : null;
        (l.geojson.features || []).forEach(function (f, i) {
          if (vis && !vis[i]) return;
          var p = f.properties || {}, nm = p.name != null && p.name !== '' ? p.name : (l.labelField && p[l.labelField] != null ? p[l.labelField] : '');
          geom(f.geometry, String(nm || l.name), l.name, (l.style && l.style.color) || '#555', pipeDia(p));
        });
      } else if (l.kind === 'cad' || (l.kind === 'libmap' && GC.mymaps && (GC.mymaps.get(l.ref) || {}).kind === 'cad')) {
        var cad = l.kind === 'libmap' ? GC.mymaps.get(l.ref).cad : l.cad; if (!cad || !GC.cad || !GC.cad.decode) return;
        var d = GC.cad.decode(cad), names = cad.layers || [], offL = l.cadOff || {};
        d.lines.forEach(function (x) {
          if (x.ly >= 0 && offL[names[x.ly]]) return;
          var nm = x.ly >= 0 ? names[x.ly] : l.name, b = [Infinity, Infinity, -Infinity, -Infinity], k;
          for (k = 0; k < x.p.length; k += 2) { if (x.p[k] < b[0]) b[0] = x.p[k]; if (x.p[k] > b[2]) b[2] = x.p[k]; if (x.p[k + 1] < b[1]) b[1] = x.p[k + 1]; if (x.p[k + 1] > b[3]) b[3] = x.p[k + 1]; }
          if (b[2] < llbb[0] || b[0] > llbb[2] || b[3] < llbb[1] || b[1] > llbb[3]) return;
          for (k = 2; k < x.p.length; k += 2) test(x.z ? [x.p[k - 2], x.p[k - 1], x.z[k / 2 - 1]] : [x.p[k - 2], x.p[k - 1]], x.z ? [x.p[k], x.p[k + 1], x.z[k / 2]] : [x.p[k], x.p[k + 1]], nm, l.name, '#455a64');
        });
        if (GC.cad.release) GC.cad.release(cad);
      } else if (l.kind === 'track') {
        (l.tracks || []).forEach(function (t) { line(t.points, t.name || l.name, l.name, l.color || '#ff3d00'); });
      }
    });
    out.sort(function (a, b) { return a.ch - b.ch; });
    return out.filter(function (c, i) { var p = out[i - 1]; return !p || p.name !== c.name || c.ch - p.ch > 0.5; });
  }

  /** A pipe's diameter in metres from its attributes (LandXML Diameter, GIS DIA_MM, …); mm when over 20. */
  function pipeDia(p) {
    var v = NaN;
    for (var k in p) { if (/^(diameter|dia|dia_?mm|pipe_?dia(meter)?|nom_?dia|size_?mm|nominal_?diameter)$/i.test(k)) { v = parseFloat(p[k]); if (v > 0) { if (/mm/i.test(k) || v > 20) v /= 1000; break; } } }
    return v > 0 && v < 5 ? v : null;
  }

  // ---------- the panel ----------
  function build() {
    el = document.createElement('div'); el.id = 'section'; el.className = 'sec panel'; el.hidden = true;
    el.innerHTML = '<div class="sec-head"><button class="btn sec-back" data-a="back" hidden>‹ Long section</button><div class="sec-t"><b></b><small></small></div>' +
      '<div class="sec-btns"><button class="btn" data-a="prev" hidden title="Previous cross-section">◀</button><button class="btn" data-a="next" hidden title="Next cross-section">▶</button>' +
      '<button class="btn" data-a="xs">Cross-section</button><button class="btn" data-a="meas">Measure</button><button class="btn" data-a="opts">Options</button><button class="btn" data-a="exp">Export</button>' +
      '<button class="ib" data-a="close" aria-label="Close" title="Close">&times;</button></div></div>' +
      '<div class="sec-pop" data-p="opts" hidden></div><div class="sec-pop" data-p="exp" hidden><button class="btn" data-a="csv">CSV</button><button class="btn" data-a="png">Picture (PNG)</button><button class="btn primary" data-a="pdf">PDF (A3)</button></div>' +
      '<div class="sec-body"><canvas></canvas><div class="sec-read" hidden></div><div class="sec-msg"></div></div>';
    document.body.appendChild(el);
    cv = el.querySelector('canvas');
    var q = function (a) { return el.querySelector('[data-a=' + a + ']'); };
    q('close').onclick = close;
    q('back').onclick = function () { S.mode = 'long'; S.meas = []; S.cur = null; head(); draw(); paintMap(); };
    q('xs').onclick = function () { var ch = S.cur != null && S.mode === 'long' ? S.cur : S.mode === 'long' && S.prof ? S.prof.len / 2 : S.xs ? S.xs.ch : 0; openXs(ch); };
    q('prev').onclick = function () { stepXs(-1); }; q('next').onclick = function () { stepXs(1); };
    q('meas').onclick = function () { S.measuring = !S.measuring; S.meas = []; q('meas').classList.toggle('primary', S.measuring); draw(); if (S.measuring) msg('Tap two points of the graph: the level difference and grade between them.'); else msg(''); };
    q('opts').onclick = function () { pop('opts'); };
    q('exp').onclick = function () { pop('exp'); };
    q('csv').onclick = function () { pop(null); exportCsv(); }; q('png').onclick = function () { pop(null); exportPng(); }; q('pdf').onclick = function () { pop(null); exportPdf(); };
    var down = false;
    var at = function (e) { var r = cv.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
    cv.addEventListener('pointerdown', function (e) { down = true; try { cv.setPointerCapture(e.pointerId); } catch (x) { /* ignore */ } var p = at(e); if (S.measuring) measureTap(p); else hover(p); });
    cv.addEventListener('pointermove', function (e) { if (S.measuring) return; if (down || e.pointerType === 'mouse') hover(at(e)); });
    cv.addEventListener('pointerup', function () { down = false; });
    cv.addEventListener('pointercancel', function () { down = false; });
    window.addEventListener('resize', function () { if (S && !el.hidden) draw(); });
  }
  function pop(which) {
    [].forEach.call(el.querySelectorAll('.sec-pop'), function (p) { var on = p.getAttribute('data-p') === which && p.hidden; p.hidden = !on; if (on && which === 'opts') optsHtml(p); });
    draw();
  }
  function optsHtml(p) {
    var o = S.o, sel = function (id, list, v, fmt) { return '<select id="' + id + '">' + list.map(function (x) { return '<option value="' + x + '"' + (+v === x ? ' selected' : '') + '>' + fmt(x) + '</option>'; }).join('') + '</select>'; };
    p.innerHTML = '<label>Start chainage<input id="so-ch" type="text" inputmode="decimal" value="' + esc(fmtCh(S.startCh).slice(3)) + '"></label>' +
      '<label><input type="checkbox" id="so-rev"' + (S.rev ? ' checked' : '') + '> Reverse direction</label>' +
      '<label>Points every' + sel('so-step', [0, 1, 2, 5, 10, 20, 50], o.step, function (x) { return x ? x + ' m' : 'Auto' + (S.prof ? ' (' + S.prof.step + ' m)' : ''); }) + '</label>' +
      '<label>Vertical exaggeration' + sel('so-ve', [0, 1, 2, 5, 10, 20, 50, 100], o.ve, function (x) { return x ? '× ' + x : 'Fit'; }) + '</label>' +
      '<label>Cross-sections ±' + sel('so-xw', [5, 10, 15, 20, 30, 50, 100, 200], o.xw, function (x) { return x + ' m'; }) + '</label>' +
      '<label>Step' + sel('so-xs', [5, 10, 20, 25, 50, 100], o.xstep, function (x) { return x + ' m'; }) + '</label>' +
      '<label><input type="checkbox" id="so-li"' + (o.lidar ? ' checked' : '') + '> QLD LiDAR (online)</label>' +
      '<label><input type="checkbox" id="so-x"' + (o.cross ? ' checked' : '') + '> Mark lines that cross</label>';
    var g = function (id) { return p.querySelector('#' + id); }, re = function (again) { saveOpts(); if (again) recompute(); else draw(); };
    g('so-ch').onchange = function () { S.startCh = parseCh(g('so-ch').value); head(); draw(); paintMap(); };
    g('so-rev').onchange = function () { S.rev = g('so-rev').checked; S.coords = S.coords.slice().reverse(); S.xs = null; S.mode = 'long'; recompute(); };
    g('so-step').onchange = function () { o.step = +g('so-step').value; re(true); };
    g('so-ve').onchange = function () { o.ve = +g('so-ve').value; re(false); };
    g('so-xw').onchange = function () { o.xw = +g('so-xw').value; saveOpts(); if (S.mode === 'xs') openXs(S.xs.ch); };
    g('so-xs').onchange = function () { o.xstep = +g('so-xs').value; saveOpts(); };
    g('so-li').onchange = function () { o.lidar = g('so-li').checked; re(true); };
    g('so-x').onchange = function () { o.cross = g('so-x').checked; re(true); };
  }
  function msg(t) { el.querySelector('.sec-msg').textContent = t || ''; }
  function head() {
    var t = el.querySelector('.sec-t'), xs = S.mode === 'xs', d = cur();
    t.querySelector('b').textContent = head2() + (xs && !S.standalone ? ' · ' + S.name : '');
    t.querySelector('small').textContent = d ? (xs ? '±' + S.o.xw + ' m' + (S.standalone ? '' : ', looking ahead (left to right)') : fmtCh(S.startCh) + ' to ' + fmtCh(S.startCh + d.len) + ' · ' + GC.fmtDist(d.len)) : '';
    el.querySelector('[data-a=back]').hidden = !xs || S.standalone;
    el.querySelector('[data-a=prev]').hidden = el.querySelector('[data-a=next]').hidden = !xs || S.standalone;
    el.querySelector('[data-a=xs]').hidden = xs;
  }
  function cur() { return S.mode === 'xs' ? S.xd : S.prof; }

  // ---------- computing ----------
  function recompute() {
    var my = ++seq; S.prof = null; S.cross = []; S.cur = null; S.meas = []; head(); draw(); msg('Reading heights…');
    S.cuts = [];
    Promise.all([GC.terrain.profile(S.coords, { step: S.o.step || 0, lidar: S.o.lidar, zName: S.zName }), cutsAlong(S.coords)]).then(function (r) {
      var p = r[0];
      if (my !== seq || !S) return;
      S.prof = p; S.cross = S.o.cross ? crossings(S.coords) : []; S.cuts = r[1].cuts; p.notes = p.notes.concat(r[1].notes);
      if (S.mode === 'xs' && S.xs) return openXs(S.xs.ch);
      head(); draw(); paintMap(); note(p);
    });
  }
  /** The 3D model elements (IFC layers shown) the section cuts through. */
  function cutsAlong(coords) { return GC.ifc && GC.ifc.layers().length ? GC.ifc.cuts(coords).catch(function (e) { return { cuts: [], notes: ['The 3D models could not be cut: ' + e.message] }; }) : Promise.resolve({ cuts: [], notes: [] }); }
  function note(p) {
    var t = !p.series.length && !(S.mode === 'xs' ? S.xcuts : S.cuts).length ? 'No heights along this line: switch on a terrain layer (DEM or LandXML surface) or QLD LiDAR in Options' + (navigator.onLine === false ? ' (it needs internet)' : '') + '.' : '';
    msg([t].concat(p.notes).filter(Boolean).join(' '));
  }
  function xsLine(ch) {
    var at = GC.terrain.pointAt(S.coords, ch), w = S.o.xw, brg = S.standalone ? S.brg : at.brg;
    return { c: S.standalone ? S.center : at.p, brg: brg, coords: [GC.terrain.offset(S.standalone ? S.center : at.p, brg - 90, w), GC.terrain.offset(S.standalone ? S.center : at.p, brg + 90, w)] };
  }
  function openXs(ch) {
    var my = ++seq;
    S.mode = 'xs'; S.xs = { ch: Math.max(0, Math.min(S.prof ? S.prof.len : 0, ch)) }; S.cur = null; S.meas = [];
    if (S.standalone) S.xs.ch = 0;
    var x = xsLine(S.xs.ch); S.xs.line = x;
    S.xd = null; S.xcuts = []; head(); draw(); msg('Reading heights…'); paintMap();
    var step = Math.max(0.25, Math.min(1, S.o.xw / 100));
    Promise.all([GC.terrain.profile(x.coords, { step: step, lidar: S.o.lidar }), cutsAlong(x.coords)]).then(function (r) {
      var p = r[0];
      if (my !== seq || !S) return;
      S.xcuts = r[1].cuts.map(function (k) { return Object.assign({}, k, { c0: k.c0 - S.o.xw, c1: k.c1 - S.o.xw, rings: k.rings.map(function (rg) { return rg.map(function (q) { return [q[0] - S.o.xw, q[1]]; }); }) }); });
      p.notes = p.notes.concat(r[1].notes);
      p.ch = p.ch.map(function (c) { return c - S.o.xw; }); // offsets: left negative, right positive
      p.off = true; S.xd = p;
      var ds = S.prof && S.prof.series && S.prof.series.filter(function (s) { return s.kind === 'design'; })[0], dzv = ds ? interp(S.prof, ds, S.xs.ch) : null;
      p.design = dzv != null ? { z: dzv, name: ds.name } : null; // the line's own level at the centre line
      S.xcross = S.o.cross ? crossings(x.coords).map(function (c) { return Object.assign({}, c, { ch: c.ch - S.o.xw }); }).filter(function (c) { return Math.abs(c.ch) > 0.05; }) : [];
      head(); draw(); paintMap(); note(p);
    });
  }
  function stepXs(dir) { if (S.mode === 'xs' && S.prof) openXs(Math.max(0, Math.min(S.prof.len, Math.round((S.xs.ch + dir * S.o.xstep) / S.o.xstep) * S.o.xstep))); }

  // ---------- the graph ----------
  function nice(span, n) { var raw = span / n, p = Math.pow(10, Math.floor(Math.log10(raw))), m = raw / p; return (m < 1.5 ? 1 : m < 3.5 ? 2 : m < 7.5 ? 5 : 10) * p; }
  function seriesColor(s, i) { return s.kind === 'lidar' ? LIDAR : s.kind === 'design' ? DESIGN : COLORS[i % COLORS.length]; }
  function ground(d) { return d.series.filter(function (s) { return s.kind !== 'design'; })[0] || null; }
  /** Draws the section into a 2D context of w × h CSS pixels. Returns the frame (for picking). */
  function render(x, w, h, o) {
    o = o || {};
    var d = cur(), xs = S.mode === 'xs', marks = xs ? S.xcross || [] : S.cross || [], cuts = xs ? S.xcuts || [] : S.cuts || [];
    var F = o.font || 1, M = { l: 62 * F, r: 14 * F, t: 26 * F, b: 34 * F }, pw = w - M.l - M.r, ph = h - M.t - M.b;
    x.save(); x.fillStyle = '#fff'; x.fillRect(0, 0, w, h);
    var font = function (sz, b) { return (b ? '600 ' : '') + Math.round(sz * F) + 'px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif'; };
    if (!d) { x.fillStyle = '#5c6862'; x.font = font(13); x.fillText('Reading heights…', M.l, M.t + 20 * F); x.restore(); return null; }
    var c0 = d.ch[0], c1 = d.ch[d.ch.length - 1], zmin = Infinity, zmax = -Infinity;
    d.series.forEach(function (s) { for (var i = 0; i < s.z.length; i++) if (s.z[i] === s.z[i]) { if (s.z[i] < zmin) zmin = s.z[i]; if (s.z[i] > zmax) zmax = s.z[i]; } });
    var mz = marks.map(function (m) { return m.z; }).concat(marks.map(function (m) { return m.z != null && m.dia ? m.z + m.dia : null; })).concat(xs && d.design ? [d.design.z] : []).filter(function (z) { return z != null && isFinite(z); });
    cuts.forEach(function (k) { mz.push(k.z0, k.z1); });
    if (isFinite(zmin)) { var lo = zmin - 30, hi = zmax + 30; mz.forEach(function (z) { if (z >= lo && z <= hi) { zmin = Math.min(zmin, z); zmax = Math.max(zmax, z); } }); } // crossing services' levels, within reason
    else if (mz.length) { zmin = Math.min.apply(null, mz); zmax = Math.max.apply(null, mz); }
    if (!isFinite(zmin)) { zmin = 0; zmax = 10; }
    var pad = Math.max(0.5, (zmax - zmin) * 0.12); zmin -= pad; zmax += pad;
    var mH = (c1 - c0) / pw, ve = S.o.ve;
    if (ve) { var mid = (zmin + zmax) / 2, span = ph * mH / ve; zmin = mid - span / 2; zmax = mid + span / 2; }
    var veShown = (zmax - zmin) / ph ? mH / ((zmax - zmin) / ph) : 1;
    var X = function (c) { return M.l + (c - c0) / (c1 - c0 || 1) * pw; }, Y = function (z) { return M.t + (zmax - z) / (zmax - zmin || 1) * ph; };
    // grid and axes
    x.strokeStyle = '#e3e6e1'; x.lineWidth = 1 * F; x.fillStyle = '#4a554f'; x.font = font(11);
    var gx = nice(c1 - c0, Math.max(2, pw / (90 * F))), gz = nice(zmax - zmin, Math.max(2, ph / (34 * F)));
    x.textAlign = 'center'; x.textBaseline = 'top';
    for (var c = Math.ceil(c0 / gx) * gx; c <= c1 + 1e-9; c += gx) { var px = X(c); x.beginPath(); x.moveTo(px, M.t); x.lineTo(px, M.t + ph); x.stroke(); x.fillText(xs ? (Math.abs(c) < 1e-9 ? 'CL' : off(c).replace('.0 m', ' m')) : fmtCh(S.startCh + c).slice(3), px, M.t + ph + 5 * F); }
    x.textAlign = 'right'; x.textBaseline = 'middle';
    for (var z = Math.ceil(zmin / gz) * gz; z <= zmax + 1e-9; z += gz) { var py = Y(z); x.beginPath(); x.moveTo(M.l, py); x.lineTo(M.l + pw, py); x.stroke(); x.fillText(z.toFixed(gz < 1 ? 1 : 0), M.l - 6 * F, py); }
    x.save(); x.translate(14 * F, M.t + ph / 2); x.rotate(-Math.PI / 2); x.textAlign = 'center'; x.fillText('RL (m)', 0, 0); x.restore();
    x.strokeStyle = '#9aa29d'; x.strokeRect(M.l, M.t, pw, ph);
    x.save(); x.beginPath(); x.rect(M.l, M.t, pw, ph); x.clip();
    if (xs) { x.strokeStyle = '#80868b'; x.setLineDash([4 * F, 4 * F]); x.beginPath(); x.moveTo(X(0), M.t); x.lineTo(X(0), M.t + ph); x.stroke(); x.setLineDash([]); }
    // the ground: the first surface (not the line's own levels) is shaded below
    var g0 = ground(d);
    d.series.forEach(function (s, si) {
      var col = seriesColor(s, si), path = function () { var on = false; x.beginPath(); for (var i = 0; i < s.z.length; i++) { if (s.z[i] !== s.z[i]) { on = false; continue; } var a = X(d.ch[i]), b = Y(s.z[i]); if (on) x.lineTo(a, b); else x.moveTo(a, b); on = true; } };
      if (s === g0) {
        x.fillStyle = 'rgba(176, 141, 87, 0.16)'; var st = -1;
        for (var i = 0; i <= s.z.length; i++) {
          var ok = i < s.z.length && s.z[i] === s.z[i];
          if (ok && st < 0) st = i;
          if (!ok && st >= 0) { x.beginPath(); x.moveTo(X(d.ch[st]), M.t + ph); for (var j = st; j < i; j++) x.lineTo(X(d.ch[j]), Y(s.z[j])); x.lineTo(X(d.ch[i - 1]), M.t + ph); x.closePath(); x.fill(); st = -1; }
        }
      }
      path(); x.strokeStyle = col; x.lineWidth = (s === g0 || s.kind === 'design' ? 2.2 : 1.8) * F; x.lineJoin = 'round'; x.stroke();
    });
    if (xs && d.design) { // the design level at the centre line
      var dx0 = X(0), dy0 = Y(d.design.z), tr = 6 * F;
      x.fillStyle = DESIGN; x.beginPath(); x.moveTo(dx0, dy0); x.lineTo(dx0 - tr, dy0 - tr * 1.6); x.lineTo(dx0 + tr, dy0 - tr * 1.6); x.closePath(); x.fill();
      x.font = font(11, true); x.textAlign = 'left'; x.textBaseline = 'bottom'; x.fillText(d.design.z.toFixed(2), dx0 + tr + 3 * F, dy0 - 2 * F);
    }
    // 3D model elements cut through (IFC): their true shape at the section
    var lastCut = -1e9;
    cuts.forEach(function (k) {
      x.fillStyle = k.color; x.strokeStyle = k.color; x.lineWidth = 1.6 * F; x.lineJoin = 'round';
      k.rings.forEach(function (rg) {
        x.beginPath(); rg.forEach(function (q, i) { if (i) x.lineTo(X(q[0]), Y(q[1])); else x.moveTo(X(q[0]), Y(q[1])); });
        var a = rg[0], b = rg[rg.length - 1], shut = Math.abs(a[0] - b[0]) < 0.01 && Math.abs(a[1] - b[1]) < 0.01;
        if (shut) { x.closePath(); x.globalAlpha = 0.35; x.fill(); x.globalAlpha = 1; }
        x.stroke();
      });
      var cx = X((k.c0 + k.c1) / 2), ty = Y(k.z1) - 4 * F;
      if (cx - lastCut > 60 * F) { x.font = font(10, true); x.fillStyle = '#202124'; x.textAlign = 'center'; x.textBaseline = 'bottom'; x.fillText(String(k.name).slice(0, 24), cx, Math.max(M.t + 12 * F, ty)); lastCut = cx; }
    });
    // lines that cross
    var top = g0, lastLbl = -1e9;
    marks.forEach(function (m) {
      var a = X(m.ch); x.strokeStyle = m.color || XCOL; x.globalAlpha = 0.65; x.setLineDash([3 * F, 3 * F]); x.lineWidth = 1 * F;
      x.beginPath(); x.moveTo(a, M.t); x.lineTo(a, M.t + ph); x.stroke(); x.setLineDash([]); x.globalAlpha = 1;
      var g = top ? interp(d, top, m.ch) : null;
      if (g != null) { x.fillStyle = m.color || XCOL; x.beginPath(); x.arc(a, Y(g), 3.5 * F, 0, 7); x.fill(); }
      if (m.z != null && m.dia) { // a pipe of known size: its circle, invert at its level
        var rx = Math.abs(X(m.ch + m.dia / 2) - a), ry = Math.abs(Y(m.z) - Y(m.z + m.dia));
        x.strokeStyle = m.color || XCOL; x.fillStyle = '#fff'; x.lineWidth = 2 * F; x.beginPath(); x.ellipse(a, Y(m.z + m.dia / 2), Math.max(rx, 2.5 * F), Math.max(ry / 2, 2.5 * F), 0, 0, 7); x.fill(); x.stroke();
      } else if (m.z != null) { var yz = Y(m.z); x.fillStyle = '#fff'; x.strokeStyle = m.color || XCOL; x.lineWidth = 2 * F; x.beginPath(); x.moveTo(a, yz - 5 * F); x.lineTo(a + 5 * F, yz); x.lineTo(a, yz + 5 * F); x.lineTo(a - 5 * F, yz); x.closePath(); x.fill(); x.stroke(); } // its own level (a 3D line)
      if (a - lastLbl > 14 * F) { x.save(); x.translate(a + 3 * F, M.t + 4 * F); x.rotate(Math.PI / 2); x.fillStyle = '#3c4043'; x.font = font(10); x.textAlign = 'left'; x.textBaseline = 'bottom'; x.fillText(String(m.name).slice(0, 28) + (m.z != null ? ' · ' + (m.dia ? 'IL ' : 'RL ') + m.z.toFixed(2) : '') + (m.dia ? ' · Ø' + Math.round(m.dia * 1000) : ''), 0, 0); x.restore(); lastLbl = a; }
    });
    // measuring
    if (S.meas.length) {
      x.fillStyle = '#202124'; x.strokeStyle = '#202124'; x.lineWidth = 1.5 * F; x.setLineDash([6 * F, 4 * F]);
      if (S.meas.length === 2) { x.beginPath(); x.moveTo(X(S.meas[0][0]), Y(S.meas[0][1])); x.lineTo(X(S.meas[1][0]), Y(S.meas[1][1])); x.stroke(); }
      x.setLineDash([]); S.meas.forEach(function (p) { x.beginPath(); x.arc(X(p[0]), Y(p[1]), 4.5 * F, 0, 7); x.fill(); });
    }
    // the hitline
    if (S.cur != null && !o.print) {
      var hx = X(S.cur); x.strokeStyle = '#202124'; x.lineWidth = 1 * F; x.beginPath(); x.moveTo(hx, M.t); x.lineTo(hx, M.t + ph); x.stroke();
      d.series.forEach(function (s, si) { var v = interp(d, s, S.cur); if (v == null) return; x.fillStyle = seriesColor(s, si); x.beginPath(); x.arc(hx, Y(v), 4 * F, 0, 7); x.fill(); x.strokeStyle = '#fff'; x.lineWidth = 1.5 * F; x.stroke(); });
    }
    x.restore();
    // legend and scale
    var vh = 'V:H ' + (veShown >= 1 ? '× ' + (veShown >= 10 ? Math.round(veShown) : veShown.toFixed(1)) : '1:' + (1 / veShown).toFixed(1));
    x.textAlign = 'right'; x.fillStyle = '#5c6862'; x.font = font(11); x.textBaseline = 'middle';
    x.fillText(vh, M.l + pw, M.t - 13.5 * F);
    var room = M.l + pw - x.measureText(vh).width - 12 * F, lx = w < 700 * F ? 8 * F : M.l, fit = function (t, w) { if (x.measureText(t).width <= w) return t; while (t.length > 3 && x.measureText(t + '…').width > w) t = t.slice(0, -1); return t + '…'; };
    x.font = font(11.5, true); x.textAlign = 'left';
    d.series.forEach(function (s, si) {
      if (lx > room - 40 * F) return;
      var t = fit(s.kind === 'lidar' && w < 700 * F ? 'QLD LiDAR' : s.name, room - lx - 18 * F);
      x.fillStyle = seriesColor(s, si); x.fillRect(lx, M.t - 15 * F, 14 * F, 3 * F); x.fillStyle = '#202124'; x.fillText(t, lx + 18 * F, M.t - 13.5 * F); lx += x.measureText(t).width + 30 * F;
    });
    x.restore();
    return { M: M, pw: pw, ph: ph, X: X, Y: Y, c0: c0, c1: c1, zmin: zmin, zmax: zmax, d: d };
  }
  function interp(d, s, c) {
    var ch = d.ch, lo = 0, hi = ch.length - 1; if (c < ch[0] || c > ch[hi]) return null;
    while (hi - lo > 1) { var m = (lo + hi) >> 1; if (ch[m] <= c) lo = m; else hi = m; }
    var a = s.z[lo], b = s.z[hi]; if (a !== a || b !== b) return a === a && c - ch[lo] < ch[hi] - c ? a : b === b && c - ch[lo] >= ch[hi] - c ? b : null;
    return a + (b - a) * (ch[hi] === ch[lo] ? 0 : (c - ch[lo]) / (ch[hi] - ch[lo]));
  }
  function draw() {
    if (!S || !el || el.hidden) return;
    var body = el.querySelector('.sec-body'), w = body.clientWidth, h = body.clientHeight, dpr = Math.min(2.5, window.devicePixelRatio || 1);
    if (!w || !h) return;
    cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr); cv.style.width = w + 'px'; cv.style.height = h + 'px';
    var x = cv.getContext('2d'); x.setTransform(dpr, 0, 0, dpr, 0, 0);
    S.frame = render(x, w, h);
    readout();
  }
  function hover(p) {
    var f = S.frame; if (!f) return;
    var c = f.c0 + (p[0] - f.M.l) / f.pw * (f.c1 - f.c0); S.cur = Math.max(f.c0, Math.min(f.c1, c));
    draw(); mapCursor();
  }
  function measureTap(p) {
    var f = S.frame; if (!f) return;
    var c = Math.max(f.c0, Math.min(f.c1, f.c0 + (p[0] - f.M.l) / f.pw * (f.c1 - f.c0))), z = f.zmax - (p[1] - f.M.t) / f.ph * (f.zmax - f.zmin), best = null;
    f.d.series.forEach(function (s) { var v = interp(f.d, s, c); if (v != null && Math.abs(f.Y(v) - p[1]) < 14 && (!best || Math.abs(f.Y(v) - p[1]) < Math.abs(f.Y(best) - p[1]))) best = v; }); // snap to a line of the graph
    if (best != null) z = best;
    if (S.meas.length >= 2) S.meas = [];
    S.meas.push([c, z]); S.cur = c; draw(); mapCursor();
  }
  function readout() {
    var r = el.querySelector('.sec-read'), f = S.frame;
    if (!f) { r.hidden = true; return; }
    var html = '';
    if (S.meas.length === 2) {
      var a = S.meas[0], b = S.meas[1], dc = b[0] - a[0], dz = b[1] - a[1], g = dc ? dz / Math.abs(dc) * 100 : 0;
      html = '<b>Measured</b> ' + (S.mode === 'xs' ? 'across ' : 'along ') + Math.abs(dc).toFixed(2) + ' m · ΔRL ' + (dz >= 0 ? '+' : '−') + Math.abs(dz).toFixed(2) + ' m · grade ' + (g >= 0 ? '+' : '−') + Math.abs(g).toFixed(2) + ' %' + (Math.abs(dz) > 1e-6 && dc ? ' (1 in ' + Math.abs(dc / dz).toFixed(1) + ')' : '') + ' · slope ' + Math.hypot(dc, dz).toFixed(2) + ' m';
    } else if (S.meas.length === 1) html = 'Tap the second point.';
    else if (S.cur != null) {
      var rows = f.d.series.map(function (s, si) { var v = interp(f.d, s, S.cur); return v == null ? '' : '<span><i style="background:' + seriesColor(s, si) + '"></i>' + esc(s.name.length > 34 ? s.name.slice(0, 33) + '…' : s.name) + ' <b>' + v.toFixed(2) + '</b></span>'; }).filter(Boolean);
      var v0 = f.d.series[0] && interp(f.d, f.d.series[0], S.cur), v1 = f.d.series[1] && interp(f.d, f.d.series[1], S.cur), des = f.d.series[0] && f.d.series[0].kind === 'design';
      if (v0 != null && v1 != null) { var dv = des ? v1 - v0 : v0 - v1; rows.push('<span>' + (des ? 'Ground − line' : 'Δ') + ' <b>' + (dv >= 0 ? '+' : '−') + Math.abs(dv).toFixed(2) + '</b></span>'); }
      var tol = (f.c1 - f.c0) / f.pw * 8, near = (S.mode === 'xs' ? S.xcross || [] : S.cross || []).filter(function (m) { return Math.abs(m.ch - S.cur) <= tol; });
      var inEl = (S.mode === 'xs' ? S.xcuts || [] : S.cuts || []).filter(function (k) { return S.cur >= k.c0 - tol && S.cur <= k.c1 + tol; });
      html = '<b>' + (S.mode === 'xs' ? (Math.abs(S.cur) < 0.05 ? 'CL' : off(S.cur)) : fmtCh(S.startCh + S.cur, 1)) + '</b> ' + rows.join('') +
        (near.length ? '<span class="x">Crosses: ' + near.slice(0, 4).map(function (m) { return esc(m.name) + (m.z != null ? ' RL <b>' + m.z.toFixed(2) + '</b>' : '') + (m.dia ? ' Ø' + Math.round(m.dia * 1000) : '') + (m.layer !== m.name ? ' <small>(' + esc(m.layer) + ')</small>' : ''); }).join(', ') + '</span>' : '') +
        (inEl.length ? '<span class="x">Model: ' + inEl.slice(0, 4).map(function (k) { return esc(k.name) + (k.type && k.type !== k.name ? ' <small>(' + esc(k.type) + ')</small>' : '') + ' RL <b>' + k.z0.toFixed(2) + '</b>–<b>' + k.z1.toFixed(2) + '</b>'; }).join(', ') + '</span>' : '');
    }
    r.innerHTML = html; r.hidden = !html;
  }

  // ---------- on the map ----------
  function paintMap() {
    group.clearLayers(); cursorMk = null;
    if (!S) return;
    var ll = function (c) { return c.map(function (p) { return [p[1], p[0]]; }); };
    if (!S.standalone) {
      group.addLayer(L.polyline(ll(S.coords), { color: '#fff', weight: 8, opacity: 0.85, interactive: false }));
      group.addLayer(L.polyline(ll(S.coords), { color: '#e8710a', weight: 4, opacity: 1, interactive: false }));
      var s0 = S.coords[0];
      group.addLayer(L.circleMarker([s0[1], s0[0]], { radius: 6, color: '#fff', weight: 2, fillColor: '#e8710a', fillOpacity: 1, interactive: false }).bindTooltip(fmtCh(S.startCh), { permanent: true, direction: 'right', className: 'sec-tip' }));
    }
    if (S.mode === 'xs' && S.xs && S.xs.line) {
      var c = S.xs.line.coords;
      group.addLayer(L.polyline(ll(c), { color: '#fff', weight: 7, opacity: 0.9, interactive: false }));
      group.addLayer(L.polyline(ll(c), { color: '#9334e6', weight: 3.5, opacity: 1, interactive: false }));
      group.addLayer(L.marker([c[0][1], c[0][0]], { icon: L.divIcon({ className: 'sec-lr', html: 'L', iconSize: [18, 18] }), interactive: false }));
      group.addLayer(L.marker([c[1][1], c[1][0]], { icon: L.divIcon({ className: 'sec-lr', html: 'R', iconSize: [18, 18] }), interactive: false }));
    }
    if (!map.hasLayer(group)) group.addTo(map);
    mapCursor();
  }
  function mapCursor() {
    if (!S || S.cur == null) { if (cursorMk) { group.removeLayer(cursorMk); cursorMk = null; } return; }
    var p = S.mode === 'xs' ? (S.xs && S.xs.line ? GC.terrain.pointAt(S.xs.line.coords, S.cur + S.o.xw).p : null) : GC.terrain.pointAt(S.coords, S.cur).p;
    if (!p) return;
    if (!cursorMk) { cursorMk = L.circleMarker([p[1], p[0]], { radius: 7, color: '#fff', weight: 3, fillColor: '#202124', fillOpacity: 1, interactive: false }); group.addLayer(cursorMk); }
    else cursorMk.setLatLng([p[1], p[0]]);
    if (!map.getBounds().pad(-0.05).contains(cursorMk.getLatLng())) map.panTo(cursorMk.getLatLng(), { animate: true });
  }

  // ---------- exporting ----------
  function fileBase() { return ((S.mode === 'xs' ? 'Cross-section ' + fmtCh(S.startCh + S.xs.ch).slice(3) + ' ' : 'Long section ') + S.name).replace(/[\\/:*?"<>|+]+/g, ' ').replace(/\s+/g, ' ').trim(); }
  function exportCsv() {
    var d = cur(); if (!d) return;
    var zone = Geo.utmZone(d.pts[0][0]), code = 7800 + zone, xs = S.mode === 'xs';
    var head = [xs ? 'Offset (m, left -)' : 'Chainage (m)', 'Easting (MGA' + zone + ')', 'Northing (MGA' + zone + ')', 'Latitude', 'Longitude'].concat(d.series.map(function (s) { return 'RL ' + s.name; }));
    var q = function (v) { v = String(v); return /[",\r\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; };
    var lines = [head.map(q).join(',')];
    d.pts.forEach(function (p, i) {
      var m = Geo.fromWGS84(code, p);
      lines.push([(xs ? d.ch[i] : S.startCh + d.ch[i]).toFixed(3), m[0].toFixed(3), m[1].toFixed(3), p[1].toFixed(8), p[0].toFixed(8)].concat(d.series.map(function (s) { return s.z[i] === s.z[i] ? s.z[i].toFixed(3) : ''; })).join(','));
    });
    var marks = xs ? S.xcross || [] : S.cross || [];
    if (marks.length) { lines.push(''); lines.push('Lines crossing,' + (xs ? 'Offset (m)' : 'Chainage (m)') + ',Layer,RL of the line (m)'); marks.forEach(function (m) { lines.push([q(m.name), (xs ? m.ch : S.startCh + m.ch).toFixed(2), q(m.layer), m.z != null ? m.z.toFixed(3) : ''].join(',')); }); }
    var cuts = xs ? S.xcuts || [] : S.cuts || [];
    if (cuts.length) { lines.push(''); lines.push('Model elements cut,From ' + (xs ? 'offset' : 'chainage') + ' (m),To (m),Layer,Type,Bottom RL (m),Top RL (m)'); cuts.forEach(function (k) { lines.push([q(k.name), (xs ? k.c0 : S.startCh + k.c0).toFixed(2), (xs ? k.c1 : S.startCh + k.c1).toFixed(2), q(k.layer), q(k.type), k.z0.toFixed(3), k.z1.toFixed(3)].join(',')); }); }
    GC.saveBlob(new Blob(['﻿' + lines.join('\r\n')], { type: 'text/csv' }), fileBase() + '.csv');
  }
  function picture(w, h) {
    var c = document.createElement('canvas'); c.width = w; c.height = h;
    var keep = S.cur; S.cur = null; render(c.getContext('2d'), w, h, { font: w / 1100, print: true }); S.cur = keep;
    return c;
  }
  function exportPng() { var c = picture(2400, 1000); c.toBlob(function (b) { GC.saveBlob(b, fileBase() + '.png'); }, 'image/png'); }
  function exportPdf() {
    var P = GC.pdf; if (!P) return;
    var MM = 72 / 25.4, W = 420 * MM, H = 297 * MM, doc = new P.Doc(W, H);
    var m = 12 * MM, d = cur(), xs = S.mode === 'xs', c = picture(3600, 1650), title = head2();
    if (!d) return;
    var gw = W - 2 * m - 4 * MM, gh = gw * c.height / c.width, marks = xs ? S.xcross || [] : S.cross || [], cuts = xs ? S.xcuts || [] : S.cuts || [];
    var who = (GC.settings.cloud && GC.settings.cloud.device) || GC.settings.lastName || '';
    GC.busy('Making the PDF…');
    Promise.all([P.canvasJpeg(c, 0.9), P.logo ? P.logo().catch(function () { return null; }) : null]).then(function (r) {
      doc.page(W, H);
      doc.rect(m, m, W - 2 * m, H - 2 * m, null, '#202124', 0.8);
      doc.image(doc.jpeg(r[0], c.width, c.height), m + 2 * MM, m + 2 * MM, gw, gh);
      var y = m + gh + 5 * MM, bx = m + 6 * MM, logo = r[1];
      doc.line(m, y - 1 * MM, W - m, y - 1 * MM, '#202124', 0.6);
      var TS = P.T ? P.T.style() : null; // the document template (js/docstyle.js)
      doc.text(bx, y + 7 * MM, title, 15, true, TS ? TS.ink : null);
      doc.text(bx, y + 13 * MM, (xs ? (S.standalone ? '' : '±' + S.o.xw + ' m across ' + S.name + ', looking ahead (left to right)') : fmtCh(S.startCh) + ' to ' + fmtCh(S.startCh + d.len) + ' · ' + GC.fmtDist(d.len)) + (GC.project && GC.project.name ? ' · ' + GC.project.name : ''), 10, false, '#3c4043');
      doc.text(bx, y + 19 * MM, 'Levels: ' + (d.series.length ? d.series.map(function (s) { return s.name; }).join('; ') : 'none'), 9, false, '#3c4043');
      var lc = marks.length ? 'Lines crossing: ' + marks.slice(0, 14).map(function (k) { return k.name + ' ' + (xs ? off(k.ch) : fmtCh(S.startCh + k.ch)) + (k.z != null ? ' (' + (k.dia ? 'IL ' : 'RL ') + k.z.toFixed(2) + (k.dia ? ' Ø' + Math.round(k.dia * 1000) : '') + ')' : ''); }).join('; ') + (marks.length > 14 ? '; …' : '') : '';
      var mc = cuts.length ? 'Model elements: ' + cuts.slice(0, 10).map(function (k) { return k.name + ' RL ' + k.z0.toFixed(2) + '–' + k.z1.toFixed(2); }).join('; ') + (cuts.length > 10 ? '; …' : '') : '';
      if (lc || mc) doc.text(bx, y + 24 * MM, [lc, mc].filter(Boolean).join(' · ').slice(0, 300), 8, false, '#3c4043');
      doc.text(bx, y + 30 * MM, 'Heights in metres (QLD LiDAR: AHD). Points every ' + d.step.toFixed(d.step < 1 ? 2 : 0) + ' m. ' + new Date().toLocaleDateString('en-AU', { day: 'numeric', month: 'short', year: 'numeric' }) + (who ? ' · Prepared by ' + who : '') + ' · GeoCanvas. Not a survey.', 8, false, '#5c6862');
      if (logo) { var lh = 16 * MM, lw = lh * logo.w / logo.h; doc.image(doc.jpeg(logo.bytes, logo.w, logo.h), W - m - lw - 5 * MM, y + 2 * MM, lw, lh); }
      if (TS && TS.ok) { var tl = [TS.projNo ? 'Project No: ' + TS.projNo : '', TS.contractNo ? 'Contract No: ' + TS.contractNo : '', TS.footer].filter(Boolean).join('  |  '); doc.text(W - m - 5 * MM - P.textWidth(tl, 7, true), y + 30 * MM, tl, 7, true, '#000000'); }
      GC.busy(null);
      var blob = doc.blob(title), name = fileBase() + '.pdf';
      S.lastPdf = blob;
      GC.saveBlob(blob, name);
    }).catch(function (e) { GC.busy(null); GC.toast('Could not make the PDF: ' + e.message, 'err'); });
  }
  function head2() { return S.mode === 'xs' ? (S.standalone ? (S.across ? 'Cross-section across ' + S.across : 'Cross-section (west to east)') : 'Cross-section at ' + fmtCh(S.startCh + S.xs.ch, 1)) : 'Long section · ' + S.name; }

  // ---------- opening ----------
  function show() {
    if (!el) build();
    el.hidden = false; document.body.classList.add('sec-open');
    [].forEach.call(el.querySelectorAll('.sec-pop'), function (p) { p.hidden = true; });
    el.querySelector('[data-a=meas]').classList.remove('primary');
    requestAnimationFrame(draw);
  }
  function close() {
    seq++; S = null; group.clearLayers(); cursorMk = null; if (map.hasLayer(group)) map.removeLayer(group);
    if (el) el.hidden = true; document.body.classList.remove('sec-open');
  }
  /** Opens the long section of a line ([[lon, lat], …]). */
  function open(name, coords, o) {
    if (!GC.terrain) return;
    coords = coords.filter(function (p, i) { return !i || p[0] !== coords[i - 1][0] || p[1] !== coords[i - 1][1]; }).map(function (p) { return p.length > 2 && p[2] != null && isFinite(p[2]) ? [p[0], p[1], +p[2]] : [p[0], p[1]]; });
    if (coords.length < 2) { GC.toast('A long section needs a line.', 'warn'); return; }
    if (GC.closeInspector) GC.closeInspector();
    S = { name: name || 'Line', coords: coords, startCh: (o && o.startCh) || 0, zName: o && o.zName, rev: false, mode: 'long', o: opts(), cur: null, meas: [], measuring: false, cross: [] };
    show(); recompute();
    var b = L.latLngBounds(coords.map(function (p) { return [p[1], p[0]]; }));
    var below = Math.max(300, window.innerHeight - el.getBoundingClientRect().top) + 24; // keep the line above the panel
    map.fitBounds(b, { paddingTopLeft: [document.body.classList.contains('no-sidebar') || document.body.classList.contains('phone') ? 30 : 380, 80], paddingBottomRight: [30, below], maxZoom: 18 });
  }
  /** A GeoJSON line (a multi-line is joined end to end where its parts meet; the longest run is used).
      props: the feature's properties: '@ch0' its start chainage, '@zname' what its own levels are (js/formats.js). */
  function forLine(name, g, props) {
    var paths = g.type === 'LineString' ? [g.coordinates] : g.type === 'MultiLineString' ? g.coordinates : null;
    if (!paths) { GC.toast('A long section needs a line.', 'warn'); return; }
    if (paths.length > 1 && GC.parcels && GC.parcels.joinPaths) paths = GC.parcels.joinPaths(paths);
    paths.sort(function (a, b) { return Geo.pathLength(b) - Geo.pathLength(a); });
    props = props || {};
    open(name, paths[0], { startCh: isFinite(+props['@ch0']) ? +props['@ch0'] : 0, zName: props['@zname'] });
  }
  var ALIGN = /align|centre ?line|center ?line|\bc\/?l\b|_cl\b|-cl\b|chainage|pipe|main\b|route/i;
  /** A CAD drawing: choose the DXF layer(s) of its alignment. */
  function forCad(l) {
    var cad = l.kind === 'libmap' ? (GC.mymaps.get(l.ref) || {}).cad : l.cad;
    if (!cad || !GC.cad) { GC.toast('This drawing is not loaded.', 'warn'); return; }
    var names = cad.layers || [], d = GC.cad.decode(cad), count = {};
    if (GC.cad.release) GC.cad.release(cad);
    d.lines.forEach(function (x) { if (x.ly >= 0) count[x.ly] = (count[x.ly] || 0) + 1; });
    var idx = Object.keys(count).map(Number).sort(function (a, b) { return String(names[a]).localeCompare(String(names[b])); });
    if (!names.length || !idx.length) { GC.toast('This drawing was imported before its DXF layers were kept: import it again to choose its alignment layer.', 'warn', 8000); return; }
    var pre = idx.filter(function (i) { return ALIGN.test(names[i]); });
    GC.modal('<h2>Long section · ' + esc(l.name) + '</h2><p class="sub">Tick the DXF layer(s) of the alignment. Pieces that touch are joined into one line; the longest is used.</p>' +
      '<input type="search" id="se-q" placeholder="Find a layer…" class="cl-q" style="width:100%;margin-bottom:6px"><div class="list pa-dxf">' +
      idx.map(function (i) { return '<label class="item"><input type="checkbox" data-ly="' + i + '"' + (pre.indexOf(i) >= 0 ? ' checked' : '') + '><div class="grow"><b>' + esc(names[i]) + '</b><small>' + count[i] + ' line' + (count[i] === 1 ? '' : 's') + '</small></div></label>'; }).join('') + '</div>' +
      '<label class="field" style="margin:8px 0">Start chainage<input type="text" id="se-ch" inputmode="decimal" value="0+000"></label>' +
      '<div class="actions"><button class="btn" data-a="no">Cancel</button><button class="btn primary" data-a="ok">Long section</button></div>', function (m, done) {
      var q = m.querySelector('#se-q');
      q.oninput = function () { var t = q.value.trim().toLowerCase(); [].forEach.call(m.querySelectorAll('.pa-dxf .item'), function (it) { it.style.display = !t || it.textContent.toLowerCase().indexOf(t) >= 0 ? '' : 'none'; }); };
      m.querySelector('[data-a=no]').onclick = done;
      m.querySelector('[data-a=ok]').onclick = function () {
        var on = {}; [].forEach.call(m.querySelectorAll('.pa-dxf input:checked'), function (c) { on[c.getAttribute('data-ly')] = 1; });
        var dd = GC.cad.decode(cad), paths = [];
        dd.lines.forEach(function (x) { if (!on[x.ly]) return; var p = []; for (var k = 0; k < x.p.length; k += 2) p.push(x.z ? [x.p[k], x.p[k + 1], x.z[k / 2]] : [x.p[k], x.p[k + 1]]); if (p.length > 1) paths.push(p); });
        if (GC.cad.release) GC.cad.release(cad);
        if (!paths.length) { GC.toast('Tick the alignment’s layer first.', 'warn'); return; }
        if (GC.parcels && GC.parcels.joinPaths) paths = GC.parcels.joinPaths(paths);
        paths.sort(function (a, b) { return Geo.pathLength(b) - Geo.pathLength(a); });
        var ch = parseCh(m.querySelector('#se-ch').value); done();
        open(l.name, paths[0], { startCh: ch, zName: 'Levels in the drawing' });
      };
    });
  }
  /** A cross-section through a place (from a terrain layer's card): west to east; Options sets the width.
      o.across: a feature (a 3D model element) to cut square across: the section looks along its long side. */
  function crossAt(p, o) {
    if (!GC.terrain) return;
    var f = o && o.across, brg = f ? longSide(f.geometry) : null, nm = f && f.properties ? f.properties.Name || f.properties['IFC type'] : null;
    S = { name: 'here', coords: [p, GC.terrain.offset(p, 90, 1)], startCh: 0, mode: 'xs', o: opts(), cur: null, meas: [], measuring: false, cross: [], standalone: true, center: p, brg: brg == null ? 0 : brg, across: brg == null ? null : nm || 'the element', prof: { len: 0 } };
    show(); openXs(0);
  }
  /** The bearing (degrees) of the long side of a shape in plan, or null when it has none (round, square). */
  function longSide(g) {
    var pts = []; (function walk(c) { if (typeof c[0] === 'number') pts.push(c); else c.forEach(walk); })(g.coordinates || []);
    if (pts.length < 3) return null;
    var lat = pts[0][1] * Math.PI / 180, kx = Math.cos(lat), mx = 0, my = 0, sxx = 0, syy = 0, sxy = 0;
    pts.forEach(function (q) { mx += q[0] * kx; my += q[1]; }); mx /= pts.length; my /= pts.length;
    pts.forEach(function (q) { var dx = q[0] * kx - mx, dy = q[1] - my; sxx += dx * dx; syy += dy * dy; sxy += dx * dy; });
    var tr = sxx + syy, det = sxx * syy - sxy * sxy, l1 = tr / 2 + Math.sqrt(Math.max(0, tr * tr / 4 - det)), l2 = tr - l1;
    if (!l1 || l2 / l1 > 0.6) return null; // no clear long side
    var th = 0.5 * Math.atan2(2 * sxy, sxx - syy);
    return (90 - th * 180 / Math.PI + 360) % 360;
  }

  GC.section = { open: open, forLine: forLine, forCad: forCad, crossAt: crossAt, close: close, isOpen: function () { return !!S; }, _test: { crossings: crossings, fmtCh: fmtCh, parseCh: parseCh, pipeDia: pipeDia, longSide: longSide, state: function () { return S; } } };
})(window);
