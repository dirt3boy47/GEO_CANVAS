/* GeoCanvas web — more survey and design file formats, read in the browser (js/importers.js calls these).
   - LandXML: alignments (lines, arcs and spirals, with design levels from the vertical alignment), feature lines,
     pipe networks (pipes at their inverts, structures with rim and sump levels) and survey points (CgPoints).
     Surfaces (TINs) are terrain layers (js/terrain.js).
   - CSV/TXT survey points: point id, easting, northing, RL and code, with or without a header row, in any order.
   - 12d Model ASCII (.12da): super strings and the older 2d/3d/4d/point strings, with their levels.
   - GeoPackage (.gpkg): every feature table, in its coordinate system (SQLite read with sql.js, loaded when needed).
   Each returns raw GeoJSON in the file's own coordinates (easting, northing[, RL]); importers.js then asks for or
   applies the coordinate system like any other file. Heights are kept as the third coordinate: a long section of
   such a line shows its design levels (js/section.js). */
(function (global) {
  'use strict';

  function num(s) { var v = parseFloat(s); return isFinite(v) ? v : NaN; }
  function hyp(a, b) { return Math.hypot(b[0] - a[0], b[1] - a[1]); }
  function fc(feats) { return { type: 'FeatureCollection', features: feats }; }
  function feat(g, p) { return { type: 'Feature', geometry: g, properties: p || {} }; }
  function r3(v) { return Math.round(v * 1000) / 1000; }

  // =================================== LandXML ===================================
  function kids(el, tag) { var out = []; for (var c = el ? el.firstElementChild : null; c; c = c.nextElementSibling) if (!tag || c.localName === tag) out.push(c); return out; }
  function kid(el, tag) { return kids(el, tag)[0] || null; }
  function all(el, tag) { return el ? Array.prototype.slice.call(el.getElementsByTagNameNS('*', tag)) : []; }
  /** "northing easting [elevation]" → [easting, northing(, elevation)] */
  function nez(t) {
    var a = String(t || '').trim().split(/[\s,]+/).map(num);
    if (a.length < 2 || a[0] !== a[0] || a[1] !== a[1]) return null;
    return a.length > 2 && a[2] === a[2] ? [a[1], a[0], a[2]] : [a[1], a[0]];
  }
  function ptOf(el, refs) {
    if (!el) return null;
    var p = nez(el.textContent);
    if (!p && el.getAttribute('pntRef')) p = refs[el.getAttribute('pntRef')] || null;
    return p;
  }

  /** Points along a circular arc from s to e about centre c (rot 'cw' or 'ccw'), about every metre. */
  function arc(s, c, e, rot, length) {
    var R = hyp(c, s), a0 = Math.atan2(s[1] - c[1], s[0] - c[0]), a1 = Math.atan2(e[1] - c[1], e[0] - c[0]), d = a1 - a0;
    if (rot === 'cw') { while (d > 0) d -= 2 * Math.PI; } else if (rot === 'ccw') { while (d < 0) d += 2 * Math.PI; }
    else { while (d > Math.PI) d -= 2 * Math.PI; while (d < -Math.PI) d += 2 * Math.PI; }
    if (length > 0 && R > 0 && Math.abs(Math.abs(d) * R - length) > Math.abs(2 * Math.PI * R - Math.abs(d) * R - length)) d = d > 0 ? d - 2 * Math.PI : d + 2 * Math.PI; // the other way round fits the length
    var n = Math.max(2, Math.min(2000, Math.ceil(Math.max(Math.abs(d) * R / 2, Math.abs(d) / (Math.PI / 90))))), out = [];
    for (var i = 0; i <= n; i++) { var a = a0 + d * i / n; out.push([c[0] + R * Math.cos(a), c[1] + R * Math.sin(a)]); }
    out[out.length - 1] = [e[0], e[1]];
    return out;
  }
  /** A transition spiral (clothoid): curvature changes evenly from 1/radiusStart to 1/radiusEnd over its length. */
  function spiral(s, pi, e, L, r0, r1, rot) {
    var k0 = isFinite(r0) && r0 ? 1 / r0 : 0, k1 = isFinite(r1) && r1 ? 1 / r1 : 0, sg = rot === 'cw' ? -1 : 1;
    if (!(L > 0)) return [s, e];
    var th = Math.atan2((pi || e)[1] - s[1], (pi || e)[0] - s[0]), n = Math.max(8, Math.min(2000, Math.ceil(L))), h = L / n, x = s[0], y = s[1], out = [[x, y]];
    for (var i = 0; i < n; i++) {
      var m = (i + 0.5) * h, t = th + sg * (k0 * m + (k1 - k0) * m * m / (2 * L));
      x += h * Math.cos(t); y += h * Math.sin(t); out.push([x, y]);
    }
    if (e) { var dx = e[0] - x, dy = e[1] - y; out = out.map(function (p, j) { var f = j / n; return [p[0] + dx * f, p[1] + dy * f]; }); } // close onto the stated end point
    return out;
  }
  /** The plan geometry of a CoordGeom (or similar) element: [[e, n(, z)], …] */
  function coordGeom(cg, refs) {
    var out = [], push = function (pts) { pts.forEach(function (p) { var q = out[out.length - 1]; if (!q || Math.abs(q[0] - p[0]) > 1e-6 || Math.abs(q[1] - p[1]) > 1e-6) out.push(p); }); };
    kids(cg).forEach(function (el) {
      var t = el.localName, s = ptOf(kid(el, 'Start'), refs), e = ptOf(kid(el, 'End'), refs);
      if (t === 'Line' && s && e) push([s, e]);
      else if (t === 'Curve' && s && e) {
        var c = ptOf(kid(el, 'Center'), refs);
        push(c ? arc(s, c, e, el.getAttribute('rot'), num(el.getAttribute('length'))) : [s, e]);
      } else if (t === 'Spiral' && s && e) {
        var rs = el.getAttribute('radiusStart'), re = el.getAttribute('radiusEnd');
        push(spiral(s, ptOf(kid(el, 'PI'), refs), e, num(el.getAttribute('length')), /inf/i.test(rs) ? Infinity : num(rs), /inf/i.test(re) ? Infinity : num(re), el.getAttribute('rot')));
      } else if (t === 'IrregularLine' || t === 'Chain') {
        var l3 = kid(el, 'PntList3D'), l2 = kid(el, 'PntList2D'), a = String((l3 || l2 || {}).textContent || '').trim().split(/\s+/).map(num), step = l3 ? 3 : 2, pts = [];
        for (var i = 0; i + step - 1 < a.length; i += step) pts.push(step === 3 ? [a[i + 1], a[i], a[i + 2]] : [a[i + 1], a[i]]);
        if (!pts.length && s && e) pts = [s, e];
        push(pts);
      }
    });
    return out;
  }
  /** A vertical alignment (ProfAlign): elevation at a station, with parabolic vertical curves. */
  function vertical(pa) {
    var v = [];
    kids(pa).forEach(function (el) {
      var t = el.localName, a = String(el.textContent || '').trim().split(/\s+/).map(num);
      if (a.length < 2 || a[0] !== a[0] || a[1] !== a[1]) return;
      var L = t === 'ParaCurve' || t === 'CircCurve' ? num(el.getAttribute('length')) : t === 'UnsymParaCurve' ? num(el.getAttribute('lengthIn')) + num(el.getAttribute('lengthOut')) : 0;
      if (/^(PVI|ParaCurve|CircCurve|UnsymParaCurve)$/.test(t)) v.push({ s: a[0], z: a[1], L: L > 0 ? L : 0 });
    });
    v.sort(function (a, b) { return a.s - b.s; });
    if (v.length < 2) return v.length ? { at: function () { return v[0].z; }, stations: [v[0].s] } : null;
    var g = []; for (var i = 1; i < v.length; i++) g.push((v[i].z - v[i - 1].z) / ((v[i].s - v[i - 1].s) || 1));
    var tangent = function (s) { // straight grades between the PVIs
      var i = 1; while (i < v.length - 1 && s > v[i].s) i++;
      return v[i - 1].z + g[i - 1] * (s - v[i - 1].s);
    };
    return {
      stations: v.map(function (p) { return p.s; }),
      curves: v.filter(function (p, i) { return p.L && i > 0 && i < v.length - 1; }).map(function (p) { return [p.s - p.L / 2, p.s + p.L / 2]; }),
      at: function (s) {
        for (var i = 1; i < v.length - 1; i++) {
          var p = v[i]; if (!p.L) continue;
          var b = p.s - p.L / 2; if (s < b || s > p.s + p.L / 2) continue;
          var x = s - b; return v[i - 1].z + g[i - 1] * (s - v[i - 1].s) + (g[i] - g[i - 1]) / (2 * p.L) * x * x;
        }
        return tangent(s);
      }
    };
  }
  /** Adds levels to a plan line from a vertical alignment: extra points at each PVI and every 2 m through vertical curves. */
  function withLevels(pts, sta0, va) {
    var ch = [0]; for (var i = 1; i < pts.length; i++) ch.push(ch[i - 1] + hyp(pts[i - 1], pts[i]));
    var want = va.stations.slice(); (va.curves || []).forEach(function (c) { for (var s = c[0]; s < c[1]; s += 2) want.push(s); want.push(c[1]); });
    var cuts = want.map(function (s) { return s - sta0; }).filter(function (d) { return d > 0.01 && d < ch[ch.length - 1] - 0.01; }).sort(function (a, b) { return a - b; });
    var out = [], k = 0;
    for (i = 0; i < pts.length; i++) {
      if (i) while (k < cuts.length && cuts[k] < ch[i] - 0.01) {
        if (cuts[k] > ch[i - 1] + 0.01) { var t = (cuts[k] - ch[i - 1]) / (ch[i] - ch[i - 1]); out.push([pts[i - 1][0] + (pts[i][0] - pts[i - 1][0]) * t, pts[i - 1][1] + (pts[i][1] - pts[i - 1][1]) * t, cuts[k]]); }
        k++;
      }
      out.push([pts[i][0], pts[i][1], ch[i]]);
    }
    return out.map(function (p) { return [p[0], p[1], r3(va.at(sta0 + p[2]))]; });
  }

  /** LandXML → {epsg, csName, units, surfaces, parts: [{name, part, geojson, warnings}]} */
  function landxml(text, base) {
    // surfaces can be huge and are read by js/terrain.js: leave them out of the DOM
    var cut = text, a = cut.indexOf('<Surfaces'), b = cut.lastIndexOf('</Surfaces>'), surfaces = 0;
    if (a >= 0 && b > a) { surfaces = (cut.slice(a, b).match(/<Surface[\s>]/g) || []).length; cut = cut.slice(0, a) + cut.slice(b + 11); }
    var dom = new DOMParser().parseFromString(cut, 'application/xml');
    if (dom.getElementsByTagName('parsererror').length) throw new Error('The file is not valid XML.');
    var root = dom.documentElement;
    if (!root || root.localName !== 'LandXML') throw new Error('This XML file is not LandXML.');
    var cs = all(root, 'CoordinateSystem')[0], epsg = cs ? parseInt(cs.getAttribute('epsgCode'), 10) || null : null;
    var imp = all(root, 'Imperial').length > 0, warnings = imp ? ['The file is in feet (Imperial units): levels and sizes are shown as they are in the file.'] : [];
    var parts = [], refs = {};
    // survey points (also the targets of pntRef)
    var pts = [];
    all(root, 'CgPoint').forEach(function (el) {
      var p = nez(el.textContent), nm = el.getAttribute('name') || el.getAttribute('oID') || '';
      if (!p) { if (el.getAttribute('pntRef')) return; return; }
      if (nm) refs[nm] = p;
      var pr = { name: nm }; if (el.getAttribute('code')) pr.code = el.getAttribute('code'); if (el.getAttribute('desc')) pr.description = el.getAttribute('desc');
      if (p.length > 2) pr['RL (m)'] = r3(p[2]);
      pts.push(feat({ type: 'Point', coordinates: p }, pr));
    });
    // alignments
    var al = [];
    all(root, 'Alignment').forEach(function (el) {
      var cg = kid(el, 'CoordGeom'); if (!cg) return;
      var line = coordGeom(cg, refs); if (line.length < 2) return;
      var sta0 = num(el.getAttribute('staStart')); if (sta0 !== sta0) sta0 = 0;
      var prof = kid(el, 'Profile'), pa = prof ? kid(prof, 'ProfAlign') : null, va = pa ? vertical(pa) : null;
      var pr = { name: el.getAttribute('name') || 'Alignment' };
      if (el.getAttribute('desc')) pr.description = el.getAttribute('desc');
      pr['Start CH'] = sta0; pr['Length (m)'] = r3(num(el.getAttribute('length')) || line.reduce(function (s, p, i) { return i ? s + hyp(line[i - 1], p) : 0; }, 0));
      pr['@ch0'] = sta0;
      if (va) { line = withLevels(line.map(function (p) { return [p[0], p[1]]; }), sta0, va); pr['Design levels'] = 'vertical alignment “' + (pa.getAttribute('name') || 'design') + '”'; pr['@zname'] = 'Design · ' + (pa.getAttribute('name') || pr.name); }
      else line = line.map(function (p) { return [p[0], p[1]]; });
      al.push(feat({ type: 'LineString', coordinates: line }, pr));
    });
    // feature lines (Civil 3D), breaklines
    var fl = [];
    all(root, 'PlanFeature').forEach(function (el) {
      var cg = kid(el, 'CoordGeom'); if (!cg) return;
      var line = coordGeom(cg, refs); if (line.length < 2) return;
      var pr = { name: el.getAttribute('name') || 'Feature line' }; if (el.getAttribute('desc')) pr.description = el.getAttribute('desc');
      if (line.every(function (p) { return p.length > 2; })) pr['@zname'] = 'Levels · ' + pr.name; else line = line.map(function (p) { return [p[0], p[1]]; });
      fl.push(feat({ type: 'LineString', coordinates: line }, pr));
    });
    // pipe networks: one layer each
    var nets = [];
    all(root, 'PipeNetwork').forEach(function (net, ni) {
      var nn = net.getAttribute('name') || ('Pipe network ' + (ni + 1)), type = net.getAttribute('pipeNetType') || '', st = {}, out = [];
      all(net, 'Struct').forEach(function (s) {
        var c = ptOf(kid(s, 'Center'), refs); if (!c) return;
        var name = s.getAttribute('name') || '', rim = num(s.getAttribute('elevRim')), sump = num(s.getAttribute('elevSump')), inv = [];
        kids(s, 'Invert').forEach(function (iv) { inv.push({ z: num(iv.getAttribute('elev')), dir: iv.getAttribute('flowDir') || '', pipe: iv.getAttribute('refPipe') || '' }); });
        st[name] = { c: c, inv: inv };
        var pr = { name: name, type: 'Structure' }; if (s.getAttribute('desc')) pr.description = s.getAttribute('desc');
        var shape = kid(s, 'CircStruct') || kid(s, 'RectStruct'); if (shape && shape.getAttribute('diameter')) pr.Diameter = num(shape.getAttribute('diameter'));
        if (rim === rim) pr['Rim RL'] = r3(rim);
        if (sump === sump) pr['Sump RL'] = r3(sump);
        var low = inv.map(function (x) { return x.z; }).filter(function (z) { return z === z; });
        if (low.length) { var m = Math.min.apply(null, low); pr['Lowest invert'] = r3(m); if (rim === rim) pr['Depth (m)'] = r3(rim - m); }
        out.push(feat({ type: 'Point', coordinates: rim === rim ? [c[0], c[1], rim] : [c[0], c[1]] }, pr));
      });
      all(net, 'Pipe').forEach(function (p) {
        var a = st[p.getAttribute('refStart')], b = st[p.getAttribute('refEnd')], name = p.getAttribute('name') || '';
        if (!a || !b) return;
        var invAt = function (s, dir) { var m = s.inv.filter(function (x) { return x.pipe === name && x.z === x.z; }); var d = m.filter(function (x) { return x.dir === dir; })[0] || m[0]; return d ? d.z : NaN; };
        var z0 = invAt(a, 'out'), z1 = invAt(b, 'in');
        var pr = { name: name, type: 'Pipe', network: nn }; if (p.getAttribute('desc')) pr.description = p.getAttribute('desc');
        var sh = kid(p, 'CircPipe') || kid(p, 'EggPipe') || kid(p, 'ElliPipe') || kid(p, 'RectPipe');
        if (sh) { if (sh.getAttribute('diameter')) pr.Diameter = num(sh.getAttribute('diameter')); if (sh.getAttribute('material')) pr.Material = sh.getAttribute('material'); }
        if (p.getAttribute('material') && !pr.Material) pr.Material = p.getAttribute('material');
        var len = hyp(a.c, b.c); pr['Length (m)'] = r3(num(p.getAttribute('length')) || len);
        if (z0 === z0) pr['Invert start'] = r3(z0);
        if (z1 === z1) pr['Invert end'] = r3(z1);
        if (z0 === z0 && z1 === z1 && len) pr['Grade %'] = Math.round((z1 - z0) / len * 10000) / 100;
        var both = z0 === z0 && z1 === z1;
        if (both) pr['@zname'] = 'Invert · ' + name;
        out.push(feat({ type: 'LineString', coordinates: both ? [[a.c[0], a.c[1], z0], [b.c[0], b.c[1], z1]] : [[a.c[0], a.c[1]], [b.c[0], b.c[1]]] }, pr));
      });
      if (out.length) nets.push({ name: nn + (type ? ' (' + type + ')' : ''), part: 'pipes:' + nn, geojson: fc(out) });
    });
    var nm = function (s) { return base ? s + ' (' + base + ')' : s; };
    if (al.length) parts.push({ name: al.length === 1 && base ? al[0].properties.name + ' (' + base + ')' : nm('Alignments'), part: 'alignments', geojson: fc(al), label: 'name' });
    if (fl.length) parts.push({ name: nm('Feature lines'), part: 'featurelines', geojson: fc(fl), label: 'name' });
    nets.forEach(function (n) { n.name = nm(n.name); n.label = 'name'; parts.push(n); });
    if (pts.length) parts.push({ name: nm('Points'), part: 'points', geojson: fc(pts), label: pts.length <= 300 ? 'name' : null });
    parts.forEach(function (p) { p.warnings = warnings.slice(); });
    return { epsg: epsg, csName: cs ? cs.getAttribute('name') || cs.getAttribute('desc') || '' : '', surfaces: surfaces, parts: parts };
  }

  // ================================ CSV survey points ================================
  var COLS = {
    id: /^(pt|pnt|point|pt ?(no|num|number|id)|point ?(no|num|number|id|name)|id|no|number|name|stn|station)$/i,
    e: /^(e|east|easting|eastings|x|mga ?e|e ?\(m\)|easting ?\(m\)|x ?\(m\))$/i,
    n: /^(n|north|northing|northings|y|mga ?n|n ?\(m\)|northing ?\(m\)|y ?\(m\))$/i,
    z: /^(z|rl|r\.l\.|elev|elevation|height|level|h|ht|reduced ?level|rl ?\(m\)|z ?\(m\)|elevation ?\(m\)|height ?\(m\))$/i,
    lat: /^(lat|latitude|y ?\(lat\))$/i,
    lon: /^(lon|long|lng|longitude|x ?\(lon\))$/i,
    code: /^(code|codes|desc|description|feature|feature ?code|remarks?|comments?|notes?|type|layer)$/i
  };
  function splitRows(text) {
    var lines = text.replace(/^﻿/, '').split(/\r\n|\r|\n/).filter(function (l) { return l.trim() && !/^\s*(#|\/\/)/.test(l); });
    if (!lines.length) return [];
    var sample = lines.slice(0, 20), score = function (re) { return sample.reduce(function (s, l) { return s + (l.match(re) || []).length; }, 0); };
    var tab = score(/\t/g), com = score(/,/g), semi = score(/;/g), delim = tab >= com && tab >= semi && tab ? '\t' : com >= semi && com ? ',' : semi ? ';' : null;
    return lines.map(function (l) {
      if (!delim) return l.trim().split(/\s+/);
      var out = [], cur = '', q = false;
      for (var i = 0; i < l.length; i++) {
        var ch = l[i];
        if (q) { if (ch === '"') { if (l[i + 1] === '"') { cur += '"'; i++; } else q = false; } else cur += ch; }
        else if (ch === '"') q = true; else if (ch === delim) { out.push(cur.trim()); cur = ''; } else cur += ch;
      }
      out.push(cur.trim());
      return out;
    });
  }
  function isNum(s) { return s !== '' && s != null && isFinite(+s); }
  /** Survey points in a CSV or text file → {geojson, geographic, warnings, label} or throws. */
  function csvPoints(text) {
    var rows = splitRows(text); if (!rows.length) throw new Error('The file is empty.');
    var head = rows[0], numeric = head.filter(isNum).length, hasHead = numeric < Math.max(2, head.length / 2), warnings = [];
    var data = hasHead ? rows.slice(1) : rows, ncol = Math.max.apply(null, rows.map(function (r) { return r.length; }));
    var col = {}, names = [];
    if (hasHead) {
      names = head.map(function (h, i) { return h || 'Column ' + (i + 1); });
      head.forEach(function (h, i) { var t = String(h).trim(); Object.keys(COLS).forEach(function (k) { if (col[k] == null && COLS[k].test(t)) col[k] = i; }); });
    }
    var numCols = []; for (var i = 0; i < ncol; i++) { var nn = 0, tot = 0; data.slice(0, 200).forEach(function (r) { if (r[i] != null && r[i] !== '') { tot++; if (isNum(r[i])) nn++; } }); numCols.push(tot && nn / tot > 0.9); }
    var med = function (i) { var v = data.slice(0, 200).map(function (r) { return +r[i]; }).filter(isFinite).sort(function (a, b) { return a - b; }); return v.length ? v[v.length >> 1] : NaN; };
    var geographic = col.lat != null && col.lon != null;
    if (!geographic && (col.e == null || col.n == null)) {
      // no usable header: work it out from the numbers (MGA: northings are millions, eastings hundreds of thousands)
      var nums = []; for (i = 0; i < ncol; i++) if (numCols[i] && i !== col.id && i !== col.code) nums.push(i);
      var big = nums.filter(function (i) { return Math.abs(med(i)) >= 1e6; }), mid = nums.filter(function (i) { return Math.abs(med(i)) >= 1e4 && Math.abs(med(i)) < 1e6; });
      var first = nums[0], seqId = first != null && data.length > 2 && data.slice(0, 50).every(function (r) { return /^\d+$/.test(r[first]); }) && nums.length >= 3;
      if (big.length === 1 && mid.length >= 1) { col.n = big[0]; col.e = mid[0]; }
      else if (nums.length >= 2) {
        var lat = nums.filter(function (i) { var m = med(i); return m >= -90 && m <= 90 && String(data[0][i]).indexOf('.') > 0 && Math.abs(m) > 1; }), lon = nums.filter(function (i) { var m = med(i); return Math.abs(m) > 90 && Math.abs(m) <= 180 && String(data[0][i]).indexOf('.') > 0; });
        if (lat.length && lon.length) { col.lat = lat[0]; col.lon = lon[0]; geographic = true; }
        else {
          var rest = seqId ? nums.slice(1) : nums; col.e = rest[0]; col.n = rest[1];
          if (rest.length > 2 && col.z == null) col.z = rest[2];
        }
      }
      if (!geographic && col.e != null && col.n != null) {
        if (col.id == null && seqId && first !== col.e && first !== col.n) col.id = first;
        if (col.z == null) { var after = nums.filter(function (i) { return i !== col.e && i !== col.n && i !== col.id && Math.abs(med(i)) < 1e4; }); if (after.length) col.z = after[0]; }
      }
      if (col.code == null) for (i = 0; i < ncol; i++) if (!numCols[i] && i !== col.id) { col.code = i; break; }
      if (col.id == null && !numCols[0] && col.code !== 0) col.id = 0;
    }
    if (!geographic && (col.e == null || col.n == null)) throw new Error('No easting and northing (or latitude and longitude) columns were found. Survey point files need columns such as Point, Easting, Northing, RL, Code.');
    if (!hasHead) {
      names = []; for (i = 0; i < ncol; i++) names.push(i === col.id ? 'Point' : i === col.e ? 'Easting' : i === col.n ? 'Northing' : i === col.z ? 'RL' : i === col.code ? 'Code' : i === col.lat ? 'Latitude' : i === col.lon ? 'Longitude' : 'Column ' + (i + 1));
      warnings.push('There is no header row: the columns were taken as ' + names.map(function (n) { return /^(RL|Column)/.test(n) ? n : n.toLowerCase(); }).join(', ') + '.');
    }
    var xi = geographic ? col.lon : col.e, yi = geographic ? col.lat : col.n, bad = 0, feats = [];
    data.forEach(function (r) {
      var x = +r[xi], y = +r[yi], z = col.z != null && isNum(r[col.z]) ? +r[col.z] : NaN;
      if (!isNum(r[xi]) || !isNum(r[yi])) { bad++; return; }
      var pr = {}; names.forEach(function (n, i) { if (r[i] != null && r[i] !== '') pr[n] = isNum(r[i]) && i !== col.id && i !== col.code ? +r[i] : r[i]; });
      feats.push(feat({ type: 'Point', coordinates: z === z && z > -999 ? [x, y, z] : [x, y] }, pr));
    });
    if (!feats.length) throw new Error('No rows with coordinates were found.');
    if (bad) warnings.push(bad + ' row' + (bad === 1 ? ' has' : 's have') + ' no coordinates and ' + (bad === 1 ? 'was' : 'were') + ' left out.');
    return { geojson: fc(feats), geographic: geographic, warnings: warnings, label: col.id != null ? names[col.id] : null };
  }

  // =================================== 12d ASCII ===================================
  var COL12 = { red: '#e53935', green: '#43a047', blue: '#1e88e5', yellow: '#fdd835', cyan: '#00acc1', magenta: '#d81b60', white: '#9e9e9e', black: '#212121', orange: '#fb8c00', brown: '#795548', grey: '#757575', gray: '#757575', purple: '#8e24aa', pink: '#ec407a', 'light blue': '#4fc3f7', lightblue: '#4fc3f7', 'dark green': '#2e7d32', darkgreen: '#2e7d32', 'sea green': '#26a69a', aqua: '#00bcd4', violet: '#7e57c2', gold: '#ffb300' };
  /** Splits a 12da file into nested blocks: {head: [tokens before “{”], lines: [[tokens]], kids: [blocks]} */
  function blocks12(text) {
    var root = { head: [], lines: [], kids: [] }, stack = [root], i = 0, n = text.length, line = [];
    var flush = function () { if (line.length) stack[stack.length - 1].lines.push(line); line = []; };
    while (i < n) {
      var c = text[i];
      if (c === '/' && text[i + 1] === '/') { while (i < n && text[i] !== '\n') i++; continue; }
      if (c === '\n' || c === '\r') { flush(); i++; continue; }
      if (c === ' ' || c === '\t' || c === ',') { i++; continue; }
      if (c === '{') {
        var top = stack[stack.length - 1], b = { head: line, lines: [], kids: [] }; line = [];
        // a bare model "name" line (12d Model 15) names the model of the strings that follow it
        for (var q = top.lines.length - 1; q >= 0; q--) if (top.lines[q][0] === 'model' && top.lines[q].length === 2) { b.model = tv(top.lines[q][1]); break; }
        top.kids.push(b); stack.push(b); i++; continue;
      }
      if (c === '}') { flush(); if (stack.length > 1) stack.pop(); i++; continue; }
      if (c === '"') { var j = i + 1, s = ''; while (j < n && text[j] !== '"') { if (text[j] === '\\' && j + 1 < n) j++; s += text[j++]; } line.push({ q: s }); i = j + 1; continue; }
      var k = i; while (k < n && !/[\s{}",]/.test(text[k])) k++;
      line.push(text.slice(i, k)); i = k;
    }
    flush();
    return root;
  }
  function tv(t) { return t && typeof t === 'object' ? t.q : t; }
  function headName(b) { return b.head.map(tv).join(' ').toLowerCase(); }
  /** 12d Model ASCII → {geojson, warnings} */
  function twelveDA(text) {
    var root = blocks12(text), feats = [], skipped = {}, nullZ = function (z) { return z !== z || z <= -999 || Math.abs(z) > 1e20; };
    var walk = function (b, model) {
      b.kids.forEach(function (k) {
        var h = headName(k);
        if (/^model\b/.test(h)) return walk(k, tv(k.head[1]) || model);
        if (/^string\b/.test(h)) return str(k, h.replace(/^string\s*/, ''), k.model || model);
        if (/^(tin|trimesh|super_tin|triangle)/.test(h)) { skipped[h.split(' ')[0]] = (skipped[h.split(' ')[0]] || 0) + 1; return; }
        walk(k, model);
      });
    };
    var str = function (b, type, model) {
      var kv = {};
      b.lines.forEach(function (l) { if (l.length >= 2 && typeof l[0] === 'string') kv[l[0].toLowerCase()] = l.slice(1).map(tv).join(' '); else if (l.length === 1 && typeof l[0] === 'string') kv[l[0].toLowerCase()] = true; });
      var zc = kv.z != null ? num(kv.z) : NaN, pts = [], vat = null, atts = {};
      // attributes: text/real/integer "name" value lines, also inside named groups
      var readAtts = function (blk, into) {
        blk.lines.forEach(function (l) { if (l.length >= 3 && typeof l[0] === 'string' && /^(text|real|integer|int|uid|attribute)$/i.test(l[0]) && typeof l[1] === 'object' && !(l[1].q in into)) { var v = tv(l[2]); into[l[1].q] = typeof l[2] === 'string' && isFinite(+v) && v !== '' ? +v : v; } });
        blk.kids.forEach(function (g) { readAtts(g, into); });
        return into;
      };
      b.kids.forEach(function (k) {
        var h = headName(k);
        if (h === 'attributes') readAtts(k, atts);
        else if (h === 'vertex_attribute_data') vat = k.kids.filter(function (a) { return headName(a) === 'attributes'; });
        else if (h === 'pipe_value') k.lines.forEach(function (l) { if (l[0] === 'diameter' && isFinite(+tv(l[1]))) atts['Pipe diameter (m)'] = +tv(l[1]); });
      });
      var take = function (blk, kind) {
        blk.lines.forEach(function (l) {
          var v = l.map(tv).filter(function (t) { return t !== '' && isFinite(+t); }).map(Number);
          if (v.length < 2 || l.length > v.length + 1) return; // a keyword line, not a vertex
          var z = kind === '2d' ? zc : v.length > 2 ? v[2] : zc;
          pts.push(nullZ(z) ? [v[0], v[1]] : [v[0], v[1], z]);
        });
      };
      var dig = function (blk) {
        blk.kids.forEach(function (k) {
          var h = headName(k);
          if (/(radius|bulge|arc|point_id|id_data|text|attribute|visib|tinable|diameter|pipe|colour|segment|style|symbol|null|chainage)/.test(h) && !/^(3d|2d|4d|5d)?_?data$/.test(h)) return;
          if (/^(data|(3d|2d|4d|5d)_data|data_(3d|2d|4d|5d)|xyz|xy|3d|2d|4d|points?)$/.test(h)) take(k, /2d|xy\b/.test(h) || (h === 'data' && /^2d/.test(type)) ? '2d' : '3d');
          dig(k);
        });
      };
      dig(b);
      if (!pts.length) return;
      var pr = { name: kv.name || '', type: type || 'string' }; if (model || kv.model) pr.model = kv.model || model;
      if (kv.colour || kv.color) { var cn = String(kv.colour || kv.color).toLowerCase(); pr.colour = cn; var aci = /^acad\s*0*(\d+)$/.exec(cn), tbl = global.GC && GC.cad && GC.cad.ACI;
        if (COL12[cn]) pr.stroke = pr['marker-color'] = COL12[cn]; else if (aci && tbl && tbl[+aci[1]]) pr.stroke = pr['marker-color'] = tbl[+aci[1]]; }
      if (kv.chainage != null && isFinite(num(kv.chainage))) { pr['Start CH'] = num(kv.chainage); pr['@ch0'] = num(kv.chainage); }
      var has3 = pts.length > 1 && pts.every(function (p) { return p.length > 2; });
      if (has3) pr['@zname'] = 'Levels · ' + (pr.name || 'string');
      var closed = kv.closed === true || kv.closed === '1' || kv.closed === 'true';
      Object.keys(atts).forEach(function (k) { if (!(k in pr) && !/^@/.test(k)) pr[k] = atts[k]; });
      // vertices with their own attributes (valves, fittings…) as points of their own, named by their first text value
      if (vat && vat.length === pts.length) vat.forEach(function (a, i) {
        var va = readAtts(a, {}), keys = Object.keys(va).filter(function (k) { return !/ifcglobalid|^segment \d|bearing/i.test(k); });
        if (!keys.length) return;
        var vp = { name: String(va[keys.filter(function (k) { return typeof va[k] === 'string'; })[0]] || keys[0]), type: 'vertex', string: pr.name || '' };
        if (pr.model) vp.model = pr.model; if (pr.stroke) vp['marker-color'] = pr.stroke;
        var acc = isFinite(pr['@ch0']) ? pr['@ch0'] : 0; for (var j = 1; j <= i; j++) acc += Math.hypot(pts[j][0] - pts[j - 1][0], pts[j][1] - pts[j - 1][1]);
        vp.Chainage = Math.round(acc * 1000) / 1000; // along the string, in the file's own grid metres (as 12d gives it)
        keys.forEach(function (k) { vp[k] = va[k]; });
        feats.push(feat({ type: 'Point', coordinates: pts[i].slice() }, vp));
      });
      if (/point/.test(type) || /point/.test(String(kv.breakline || '')) || pts.length === 1) pts.forEach(function (p) { feats.push(feat({ type: 'Point', coordinates: p }, Object.assign({}, pr))); });
      else {
        if (closed && (pts[0][0] !== pts[pts.length - 1][0] || pts[0][1] !== pts[pts.length - 1][1])) pts.push(pts[0].slice());
        feats.push(feat({ type: 'LineString', coordinates: pts }, pr));
      }
    };
    walk(root, null);
    if (!feats.length) throw new Error('No strings with coordinates were found in this 12d file.' + (Object.keys(skipped).length ? ' (It holds ' + Object.keys(skipped).join(', ') + ' data, which GeoCanvas does not read: export the TIN as LandXML instead.)' : ''));
    var warnings = Object.keys(skipped).length ? ['Left out: ' + Object.keys(skipped).map(function (k) { return skipped[k] + ' ' + k; }).join(', ') + ' (export TINs from 12d as LandXML to use them as terrain).'] : [];
    return { geojson: fc(feats), warnings: warnings };
  }

  // =================================== GeoPackage ===================================
  var sqlP = null;
  function loadScript(src) { return new Promise(function (res, rej) { var s = document.createElement('script'); s.src = src; s.onload = res; s.onerror = function () { rej(new Error('Could not load ' + src + (navigator.onLine === false ? ' (offline: open GeoCanvas once online to keep it)' : ''))); }; document.head.appendChild(s); }); }
  function sqlite() {
    if (!sqlP) sqlP = (global.initSqlJs ? Promise.resolve() : loadScript('vendor/sqljs/sql-wasm.js')).then(function () { return global.initSqlJs({ locateFile: function (f) { return 'vendor/sqljs/' + f; } }); });
    sqlP.catch(function () { sqlP = null; });
    return sqlP;
  }
  /** Well-known binary (ISO, with Z/M) → GeoJSON geometry */
  function wkb(u8, start) {
    var dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength), o = start || 0;
    function geom() {
      var le = dv.getUint8(o) === 1; o += 1;
      var t = dv.getUint32(o, le); o += 4;
      var z = !!(t & 0x80000000), m = !!(t & 0x40000000); if (t & 0x20000000) o += 4; t &= 0x0fffffff;
      if (t >= 3000) { z = m = true; t -= 3000; } else if (t >= 2000) { m = true; t -= 2000; } else if (t >= 1000) { z = true; t -= 1000; }
      var dim = 2 + (z ? 1 : 0) + (m ? 1 : 0);
      var pt = function () { var x = dv.getFloat64(o, le), y = dv.getFloat64(o + 8, le), h = z ? dv.getFloat64(o + 16, le) : NaN; o += dim * 8; return h === h ? [x, y, h] : [x, y]; };
      var pts = function () { var n = dv.getUint32(o, le), a = []; o += 4; for (var i = 0; i < n; i++) a.push(pt()); return a; };
      var many = function (f) { var n = dv.getUint32(o, le), a = []; o += 4; for (var i = 0; i < n; i++) a.push(f()); return a; };
      switch (t) {
        case 1: { var p = pt(); return p[0] === p[0] ? { type: 'Point', coordinates: p } : null; }
        case 2: return { type: 'LineString', coordinates: pts() };
        case 3: return { type: 'Polygon', coordinates: many(pts) };
        case 4: return { type: 'MultiPoint', coordinates: many(geom).filter(Boolean).map(function (g) { return g.coordinates; }) };
        case 5: return { type: 'MultiLineString', coordinates: many(geom).map(function (g) { return g.coordinates; }) };
        case 6: return { type: 'MultiPolygon', coordinates: many(geom).map(function (g) { return g.coordinates; }) };
        case 7: return { type: 'GeometryCollection', geometries: many(geom).filter(Boolean) };
        default: throw new Error('geometry type ' + t);
      }
    }
    return geom();
  }
  /** A GeoPackage geometry blob: "GP" header, optional envelope, then WKB. */
  function gpkgGeom(b) {
    if (!b || b.length < 8) return null;
    if (b[0] !== 0x47 || b[1] !== 0x50) return wkb(b, 0); // plain WKB (some writers)
    var flags = b[3], env = [0, 32, 48, 48, 64][(flags >> 1) & 7] || 0;
    if ((flags >> 4) & 1) return null; // empty
    return wkb(b, 8 + env);
  }
  /** GeoPackage → Promise of [{name, part, geojson, epsg, warnings}] */
  function geopackage(buf) {
    return sqlite().then(function (SQL) {
      var db = new SQL.Database(new Uint8Array(buf)), q = function (s, p) { var st = db.prepare(s), out = []; if (p) st.bind(p); while (st.step()) out.push(st.getAsObject()); st.free(); return out; };
      try {
        var tables; try { tables = q("SELECT c.table_name AS t, c.identifier AS id, c.data_type AS dt, g.column_name AS col, g.srs_id AS srs FROM gpkg_contents c LEFT JOIN gpkg_geometry_columns g ON g.table_name = c.table_name"); }
        catch (e) { throw new Error('This is not a GeoPackage (no gpkg_contents table).'); }
        var srs = {}; try { q('SELECT srs_id, organization, organization_coordsys_id, definition FROM gpkg_spatial_ref_sys').forEach(function (r) { srs[r.srs_id] = r; }); } catch (e) { /* none */ }
        var parts = [], other = [];
        tables.forEach(function (t) {
          if (t.dt !== 'features' || !t.col) { if (t.dt !== 'features') other.push(t.t + ' (' + t.dt + ')'); return; }
          var s = srs[t.srs], epsg = null, warnings = [];
          if (s && /epsg/i.test(s.organization || '') && s.organization_coordsys_id > 0) epsg = s.organization_coordsys_id;
          else if (t.srs > 0 && t.srs < 100000 && !(s && s.organization && !/epsg/i.test(s.organization))) epsg = t.srs;
          if (t.srs === 0 || t.srs === -1) epsg = null;
          var rows = q('SELECT * FROM "' + String(t.t).replace(/"/g, '""') + '"'), feats = [], bad = 0;
          rows.forEach(function (r) {
            var g = null; try { g = gpkgGeom(r[t.col]); } catch (e) { bad++; }
            if (!g) return;
            var pr = {}; Object.keys(r).forEach(function (k) { if (k === t.col) return; var v = r[k]; if (v instanceof Uint8Array) v = '(binary, ' + v.length + ' bytes)'; if (v != null) pr[k] = v; });
            feats.push(feat(g, pr));
          });
          if (bad) warnings.push(bad + ' feature' + (bad === 1 ? '' : 's') + ' with geometry GeoCanvas cannot read ' + (bad === 1 ? 'was' : 'were') + ' left out.');
          if (feats.length) parts.push({ name: t.id || t.t, part: 'table:' + t.t, geojson: fc(feats), epsg: epsg, epsgName: s ? (s.organization || '') + ' ' + (s.organization_coordsys_id || '') : '', warnings: warnings });
        });
        if (!parts.length) throw new Error('The GeoPackage has no feature tables with geometry' + (other.length ? ' (it holds ' + other.join(', ') + ').' : '.'));
        if (other.length) parts[0].warnings.push('Not imported: ' + other.join(', ') + ' (only feature tables are read).');
        return parts;
      } finally { db.close(); }
    });
  }

  global.Formats = { landxml: landxml, csvPoints: csvPoints, twelveDA: twelveDA, geopackage: geopackage, sqlite: sqlite,
    _test: { arc: arc, spiral: spiral, vertical: vertical, wkb: wkb, gpkgGeom: gpkgGeom, blocks12: blocks12 } };
})(typeof window !== 'undefined' ? window : global);
