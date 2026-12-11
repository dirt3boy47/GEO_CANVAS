/* GeoCanvas web — IFC 3D models (BIM: Revit, Civil 3D, 12d, Tekla…), read in the browser with web-ifc (vendor/webifc,
   loaded the first time an IFC is opened, then kept offline by the service worker).
   An IFC becomes an ordinary GIS layer: every element (pipe segment, pit, wall, footing…) is a feature drawn by its plan
   outline (the edge of its upward-facing faces), with its IFC type, GlobalId, tag, top and bottom RL and property sets,
   so it taps, labels, exports and syncs like any layer. The IFC file itself is kept with the layer (like a terrain file);
   long sections and cross-sections (js/section.js) cut through the elements' 3D faces and draw their true shape.
   Placement: IfcMapConversion (IFC4 / 4.3: Eastings, Northings, height, rotation, scale to its EPSG CRS); models with
   world (MGA) coordinates and no map conversion are asked their coordinate system; local-coordinate models without a
   map conversion can't be placed (export them with shared / survey coordinates). */
(function (global) {
  'use strict';
  var GC = global.GC, Geo = global.Geo, Ink = global.Ink, esc = GC.esc;
  var SKIP = /^IFC(SPACE|OPENINGELEMENT|OPENINGSTANDARDCASE|ANNOTATION|GRID|VIRTUALELEMENT|SITE)$/;
  var MAX_TRIS = 3000000;

  // ---------- web-ifc, loaded when needed ----------
  var apiP = null;
  function loadScript(src) { return new Promise(function (res, rej) { var s = document.createElement('script'); s.src = src; s.onload = res; s.onerror = function () { rej(new Error('Could not load the IFC reader' + (navigator.onLine === false ? ' (offline: open an IFC once while online to keep it)' : ''))); }; document.head.appendChild(s); }); }
  function api() {
    if (!apiP) {
      apiP = (global.WebIFC ? Promise.resolve() : loadScript('vendor/webifc/web-ifc-api-iife.js')).then(function () {
        var a = new global.WebIFC.IfcAPI();
        a.SetWasmPath(new URL('vendor/webifc/', global.location.href).href, true);
        return a.Init(undefined, true).then(function () { return a; });
      });
      apiP.catch(function () { apiP = null; });
    }
    return apiP;
  }
  function val(x) { return x == null ? null : typeof x === 'object' && 'value' in x ? x.value : x; }
  function pretty(t) { // IfcDistributionChamberElement → Distribution chamber element
    var s = String(t || '').replace(/^Ifc/, '').replace(/([a-z0-9])([A-Z])/g, '$1 $2');
    return s ? s.charAt(0) + s.slice(1).toLowerCase() : 'Element';
  }

  // ---------- reading ----------
  /** The parts of the model GeoCanvas needs: {schema, crs (EPSG or null), mc (map conversion or null), unit, elements: [{id, type, name, props, tris (Float32Array, x y z in metres from origin), bb}], origin: [E, N]} */
  function read(buf, opt) {
    opt = opt || {};
    return api().then(function (A) {
      var W = global.WebIFC, id = A.OpenModel(new Uint8Array(buf), { COORDINATE_TO_ORIGIN: false, CIRCLE_SEGMENTS: 16 });
      if (id < 0) throw new Error('The IFC file could not be opened.');
      try {
        var schema = A.GetModelSchema(id), warnings = [];
        // length unit of the project (web-ifc gives geometry in metres; IfcMapConversion's Scale is in project units)
        var unit = 1;
        try {
          var pr = A.GetLineIDsWithType(id, W.IFCPROJECT); if (pr.size()) {
            var ua = A.GetLine(id, A.GetLine(id, pr.get(0)).UnitsInContext.value);
            (ua.Units || []).forEach(function (h) {
              var u = A.GetLine(id, h.value); if (!u || val(u.UnitType) !== 'LENGTHUNIT') return;
              var nm = String(val(u.Name) || '').toUpperCase(), px = val(u.Prefix);
              if (u.ConversionFactor) unit = /FOOT|FEET/.test(nm) ? 0.3048 : /INCH/.test(nm) ? 0.0254 : 1; // conversion-based (imperial)
              else unit = px === 'MILLI' ? 0.001 : px === 'CENTI' ? 0.01 : px === 'DECI' ? 0.1 : px === 'KILO' ? 1000 : 1;
            });
          }
        } catch (e) { /* default metres */ }
        // map conversion (IFC4 and later)
        var mc = null, crs = null, crsName = '';
        try {
          var ms = A.GetLineIDsWithType(id, W.IFCMAPCONVERSION);
          if (ms.size()) {
            var m = A.GetLine(id, ms.get(0)), t = m.TargetCRS ? A.GetLine(id, m.TargetCRS.value) : null;
            var a = +val(m.XAxisAbscissa), b = +val(m.XAxisOrdinate); if (!(a || b)) { a = 1; b = 0; }
            var n = Math.hypot(a, b), sc = +val(m.Scale);
            mc = { E: +val(m.Eastings) || 0, N: +val(m.Northings) || 0, H: +val(m.OrthogonalHeight) || 0, c: a / n, s: b / n, k: sc > 0 ? sc / unit : 1 };
            if (t) {
              crsName = [val(t.Name), val(t.Description), val(t.GeodeticDatum), val(t.MapProjection), val(t.MapZone)].filter(Boolean).join(' ');
              var e = /EPSG\D{0,3}(\d{4,5})/i.exec(val(t.Name) || '') || /EPSG\D{0,3}(\d{4,5})/i.exec(crsName);
              if (e) crs = +e[1];
              else { var z = +(/(\d{2})/.exec(val(t.MapZone) || '') || [])[1], d = crsName; if (z >= 49 && z <= 56) crs = /2020/.test(d) ? 7800 + z : /94/.test(d) ? 28300 + z : null; }
              if (crs && !Geo.CRS[crs]) { warnings.push('Its coordinate system (' + crsName + ') is not one GeoCanvas knows.'); crs = null; }
            }
          }
        } catch (e) { mc = null; }
        // elements and their faces (web-ifc: y up; IFC: z up)
        var els = {}, total = 0, origin = null, cut = false;
        var place = mc ? function (x, y, z) { return [mc.E + mc.k * (mc.c * x - mc.s * y), mc.N + mc.k * (mc.s * x + mc.c * y), mc.H + mc.k * z]; } : function (x, y, z) { return [x, y, z]; };
        A.StreamAllMeshes(id, function (mesh) {
          var eid = mesh.expressID, tn = A.GetNameFromTypeCode(A.GetLineType(id, eid));
          if (SKIP.test(tn) || cut) return;
          var el = els[eid], gs = mesh.geometries, chunks = [];
          for (var gi = 0; gi < gs.size(); gi++) {
            var pg = gs.get(gi), geo = A.GetGeometry(id, pg.geometryExpressID), v = A.GetVertexArray(geo.GetVertexData(), geo.GetVertexDataSize()), ix = A.GetIndexArray(geo.GetIndexData(), geo.GetIndexDataSize()), T = pg.flatTransformation;
            if (total + ix.length / 3 > MAX_TRIS) { cut = true; if (geo.delete) geo.delete(); break; }
            var out = new Float32Array(ix.length * 3);
            for (var k = 0; k < ix.length; k++) {
              var o = ix[k] * 6, x = v[o], y = v[o + 1], z = v[o + 2];
              var wx = T[0] * x + T[4] * y + T[8] * z + T[12], wy = T[1] * x + T[5] * y + T[9] * z + T[13], wz = T[2] * x + T[6] * y + T[10] * z + T[14];
              var p = place(wx, -wz, wy); // web-ifc's y-up back to IFC's z-up, then onto the map grid
              if (!origin) origin = [Math.round(p[0]), Math.round(p[1])];
              out[3 * k] = p[0] - origin[0]; out[3 * k + 1] = p[1] - origin[1]; out[3 * k + 2] = p[2];
            }
            total += ix.length / 3; chunks.push(out);
            if (geo.delete) geo.delete();
          }
          if (!chunks.length) return;
          if (!el) el = els[eid] = { id: eid, tn: tn, chunks: [] };
          el.chunks = el.chunks.concat(chunks);
        });
        if (cut) warnings.push('The model has more than ' + (MAX_TRIS / 1e6) + ' million faces: the rest was left out.');
        var list = Object.keys(els).map(function (k) {
          var e = els[k], n = 0; e.chunks.forEach(function (c) { n += c.length; });
          var tris = new Float32Array(n), at = 0; e.chunks.forEach(function (c) { tris.set(c, at); at += c.length; });
          var bb = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
          for (var i = 0; i < n; i += 3) { for (var j = 0; j < 3; j++) { if (tris[i + j] < bb[j]) bb[j] = tris[i + j]; if (tris[i + j] > bb[j + 3]) bb[j + 3] = tris[i + j]; } }
          return { id: e.id, tn: e.tn, tris: tris, bb: bb };
        });
        if (!list.length) throw new Error('The IFC has no 3D elements (or only spaces and openings).');
        if (!opt.geometryOnly) { // names, types and property sets
          var info = {}, psets = {};
          list.forEach(function (e) {
            var ln = {}; try { ln = A.GetLine(id, e.id) || {}; } catch (x) { /* keep going */ }
            var type = ln.constructor && /^Ifc/.test(ln.constructor.name) ? ln.constructor.name : 'Ifc' + e.tn.slice(3).toLowerCase();
            var p = { Name: val(ln.Name) || '', 'IFC type': pretty(type) };
            if (val(ln.ObjectType)) p['Object type'] = val(ln.ObjectType);
            if (val(ln.PredefinedType) && !/^(NOTDEFINED|USERDEFINED)$/.test(val(ln.PredefinedType))) p['Predefined type'] = String(val(ln.PredefinedType)).charAt(0) + String(val(ln.PredefinedType)).slice(1).toLowerCase().replace(/_/g, ' ');
            if (val(ln.Tag)) p.Tag = val(ln.Tag);
            if (val(ln.Description)) p.Description = val(ln.Description);
            p.GlobalId = val(ln.GlobalId) || '';
            info[e.id] = p;
          });
          try {
            var rels = A.GetLineIDsWithType(id, W.IFCRELDEFINESBYPROPERTIES);
            for (var ri = 0; ri < rels.size(); ri++) {
              var rel = A.GetLine(id, rels.get(ri)), def = rel.RelatingPropertyDefinition ? A.GetLine(id, rel.RelatingPropertyDefinition.value) : null;
              if (!def) continue;
              var vals = [];
              (def.HasProperties || []).forEach(function (h) { var q = A.GetLine(id, h.value); if (q && q.Name && q.NominalValue) vals.push([val(q.Name), val(q.NominalValue)]); });
              (def.Quantities || []).forEach(function (h) { var q = A.GetLine(id, h.value); if (!q || !q.Name) return; var v2 = val(q.LengthValue) || val(q.AreaValue) || val(q.VolumeValue) || val(q.CountValue) || val(q.WeightValue); if (v2 != null) vals.push([val(q.Name), v2]); });
              (rel.RelatedObjects || []).forEach(function (h) { var o2 = info[h.value]; if (!o2) return; vals.forEach(function (kv) { var key = o2[kv[0]] === undefined ? kv[0] : val(def.Name) + '.' + kv[0]; if (Object.keys(o2).length < 60) o2[key] = typeof kv[1] === 'number' ? Math.round(kv[1] * 1e4) / 1e4 : kv[1]; }); });
            }
          } catch (e) { warnings.push('Some property sets could not be read.'); }
          list.forEach(function (e) { e.props = info[e.id]; });
        }
        return { schema: schema, crs: crs, crsName: crsName, mc: mc, unit: unit, elements: list, origin: origin, tris: total, warnings: warnings };
      } finally { A.CloseModel(id); }
    });
  }

  // ---------- plan outlines ----------
  /** The outline in plan of an element: the edge of its faces that look up (a pipe: its top half; a pit: its lid). Rings of [x, y]. */
  function outline(tris) {
    var rings = pick(tris, 1);
    if (!rings.length) rings = pick(tris, -1);
    if (!rings.length) { var h = hull(tris); if (h.length > 2) rings = [h]; }
    return rings;
  }
  function pick(tris, sign) {
    var q = 0.002, K = function (x, y, z) { return Math.round(x / q) + ',' + Math.round(y / q) + (z == null ? '' : ',' + Math.round(z / q)); };
    var edges = {}, pts = {};
    for (var i = 0; i < tris.length; i += 9) {
      var ax = tris[i], ay = tris[i + 1], az = tris[i + 2], bx = tris[i + 3], by = tris[i + 4], bz = tris[i + 5], cx = tris[i + 6], cy = tris[i + 7], cz = tris[i + 8];
      var ux = bx - ax, uy = by - ay, uz = bz - az, vx = cx - ax, vy = cy - ay, vz = cz - az;
      var nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx, nl = Math.hypot(nx, ny, nz);
      if (!nl || sign * nz / nl < 0.2) continue;
      var v = [[ax, ay, az], [bx, by, bz], [cx, cy, cz]];
      for (var j = 0; j < 3; j++) {
        var p = v[j], r = v[(j + 1) % 3], k1 = K(p[0], p[1], p[2]), k2 = K(r[0], r[1], r[2]), k = k1 < k2 ? k1 + '|' + k2 : k2 + '|' + k1;
        if (edges[k]) edges[k].n++; else edges[k] = { n: 1, a: [p[0], p[1]], b: [r[0], r[1]] };
      }
    }
    // edges used once are the boundary: chain them into rings (in plan)
    var adj = {}, list = [];
    Object.keys(edges).forEach(function (k) { var e = edges[k]; if (e.n !== 1) return; var ka = K(e.a[0], e.a[1]), kb = K(e.b[0], e.b[1]); if (ka === kb) return; e.ka = ka; e.kb = kb; list.push(e); (adj[ka] = adj[ka] || []).push(e); (adj[kb] = adj[kb] || []).push(e); });
    var rings = [];
    list.forEach(function (e0) {
      if (e0.used) return;
      var ring = [e0.a], cur = e0.kb, last = e0.b; e0.used = true;
      for (var guard = 0; guard < 100000; guard++) {
        ring.push(last);
        var nx2 = (adj[cur] || []).filter(function (e) { return !e.used; })[0];
        if (!nx2) break;
        nx2.used = true;
        if (nx2.ka === cur) { cur = nx2.kb; last = nx2.b; } else { cur = nx2.ka; last = nx2.a; }
      }
      if (ring.length >= 4) rings.push(simplify(ring));
    });
    return rings.filter(function (r) { return r.length >= 4; });
  }
  function simplify(r) { // drop points on a straight line (within 2 mm)
    var out = [r[0]];
    for (var i = 1; i < r.length - 1; i++) {
      var a = out[out.length - 1], b = r[i], c = r[i + 1], L = Math.hypot(c[0] - a[0], c[1] - a[1]);
      if (L && Math.abs((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])) / L < 0.002) continue;
      out.push(b);
    }
    out.push(r[r.length - 1]);
    if (out[0][0] !== out[out.length - 1][0] || out[0][1] !== out[out.length - 1][1]) out.push(out[0]);
    return out;
  }
  function hull(tris) {
    var p = []; for (var i = 0; i < tris.length; i += 3) p.push([tris[i], tris[i + 1]]);
    p.sort(function (a, b) { return a[0] - b[0] || a[1] - b[1]; });
    var cr = function (o, a, b) { return (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]); }, lo = [], up = [];
    p.forEach(function (q) { while (lo.length >= 2 && cr(lo[lo.length - 2], lo[lo.length - 1], q) <= 0) lo.pop(); lo.push(q); });
    for (var j = p.length - 1; j >= 0; j--) { var q = p[j]; while (up.length >= 2 && cr(up[up.length - 2], up[up.length - 1], q) <= 0) up.pop(); up.push(q); }
    var h = lo.slice(0, -1).concat(up.slice(0, -1)); if (h.length) h.push(h[0]);
    return h;
  }
  /** The bearing (degrees) of an element's long side in plan, for a cross-section across it. */
  function axisBearing(tris) {
    var n = 0, mx = 0, my = 0, i; for (i = 0; i < tris.length; i += 3) { mx += tris[i]; my += tris[i + 1]; n++; }
    mx /= n; my /= n; var sxx = 0, syy = 0, sxy = 0;
    for (i = 0; i < tris.length; i += 3) { var dx = tris[i] - mx, dy = tris[i + 1] - my; sxx += dx * dx; syy += dy * dy; sxy += dx * dy; }
    var th = 0.5 * Math.atan2(2 * sxy, sxx - syy); // radians from east
    return (90 - th * 180 / Math.PI + 360) % 360;
  }

  /** The GIS layer for a read model in coordinate system code. */
  function toLayer(m, code, name, fileName) {
    var feats = [], o = m.origin, ll = function (p) { var r = Geo.toWGS84(code, [p[0] + o[0], p[1] + o[1]]); return [Math.round(r[0] * 1e9) / 1e9, Math.round(r[1] * 1e9) / 1e9]; };
    m.elements.forEach(function (e) {
      var rings = outline(e.tris); if (!rings.length) return;
      var polys = rings.map(function (r) { return [r.map(ll)]; });
      var p = Object.assign({}, e.props || {}); p['Top RL'] = Math.round(e.bb[5] * 1000) / 1000; p['Bottom RL'] = Math.round(e.bb[2] * 1000) / 1000; p['@ifc'] = e.id;
      feats.push({ type: 'Feature', properties: p, geometry: polys.length === 1 ? { type: 'Polygon', coordinates: polys[0] } : { type: 'MultiPolygon', coordinates: polys } });
    });
    var named = feats.filter(function (f) { return f.properties.Name; }).length;
    return { id: Ink.uid(), name: name, kind: 'vector', visible: true, opacity: 1, locked: true, crs: code, format: 'IFC', warnings: m.warnings.slice(),
      geojson: { type: 'FeatureCollection', features: feats }, style: { color: GC.nextLayerColor(), width: 1.5, fillOpacity: 0.3, useFileStyle: false },
      labelField: named && feats.length <= 300 ? 'Name' : null, created: Date.now(), ifc: { file: fileName, crs: code, schema: m.schema, n: feats.length, tris: m.tris } };
  }

  /** Add › Import: an IFC file → a layer of its elements (asks for the coordinate system when the file doesn't say). */
  function importIFC(file) {
    GC.busy('Reading ' + file.name + ' (IFC)…');
    var buf;
    return file.arrayBuffer().then(function (b) { buf = b; return read(b); }).then(function (m) {
      GC.busy(null);
      var big = m.elements.some(function (e) { return Math.abs(e.bb[0] + m.origin[0]) > 1e5 && Math.abs(e.bb[1] + m.origin[1]) > 1e6; });
      var code = m.crs;
      if (!m.mc && !big) throw new Error(file.name + ' is in local coordinates (around 0, 0) with no map position (IfcMapConversion). Export it with shared / survey coordinates (MGA), or IFC4 with its map conversion, and import it again.');
      var ask = code ? Promise.resolve(code) : GC.pickCRS('Which coordinate system?', file.name + (m.mc ? ' gives its map position' + (m.crsName ? ' (“' + m.crsName + '”)' : '') + ' but no EPSG code.' : ' is in map coordinates (E ' + Math.round(m.origin[0]) + ', N ' + Math.round(m.origin[1]) + ') with no coordinate system in the file.') + ' Choose it to continue (around Toowoomba: MGA zone 56).', Geo.pickerOptions(56));
      return ask.then(function (c) {
        if (!c) return null;
        GC.busy('Drawing ' + m.elements.length.toLocaleString() + ' elements…');
        return new Promise(function (r) { setTimeout(r, 30); }).then(function () {
          var l = toLayer(m, c, file.name.replace(/\.[^.]+$/, ''), file.name);
          if (!l.geojson.features.length) throw new Error('No element of ' + file.name + ' could be drawn in plan.');
          models[cacheKey(l)] = Promise.resolve(m);
          GC.insertLayer(l);
          return GC.storeSources(l, [{ name: file.name, blob: file, buf: buf }]).then(function () { return l; });
        });
      });
    }).then(function (l) {
      GC.busy(null);
      if (!l) return null;
      GC.zoomToLayer(l); GC.saveNow();
      GC.toast('Imported “' + l.name + '”: ' + l.geojson.features.length.toLocaleString() + ' elements. Tap one for its details' + (GC.advanced() ? ', More › Cross-section here; any line’s Long section cuts through them.' : '.'), 'ok', 8000);
      return l;
    }).catch(function (e) { GC.busy(null); GC.toast('Could not read ' + file.name + ': ' + e.message, 'err', 10000); return null; });
  }
  function isIFC(f) { return /\.ifc$/i.test(f.name); }

  // ---------- 3D faces for sections (read again from the stored file, kept for a few layers) ----------
  var models = {}, order = [];
  function cacheKey(l) { return (GC.project ? GC.project.id : '') + '|' + l.id + '|' + (l.ifc && l.ifc.file); }
  function model(l) {
    var key = cacheKey(l);
    if (models[key]) return models[key];
    var p = Store.getFiles(GC.project.id, l.id).then(function (fs) {
      var f = fs.filter(function (x) { return x.name === l.ifc.file; })[0] || fs[0];
      if (!f) return null;
      return read(f.data instanceof ArrayBuffer ? f.data : (f.data.buffer || f.data), { geometryOnly: true });
    }).catch(function () { return null; });
    models[key] = p; order.push(key);
    while (order.length > 3) delete models[order.shift()];
    p.then(function (m) { if (!m) delete models[key]; });
    return p;
  }
  function layers() { return GC.project ? GC.project.layers.filter(function (l) { return l.kind === 'vector' && l.ifc && l.visible; }) : []; }

  /** Where a vertical section along a line ([[lon, lat], …]) cuts the 3D elements of the IFC layers shown.
      Resolves [{name, type, layer, color, rings: [[[ch, z], …]], c0, c1, z0, z1}] (chainage along the line, metres). */
  function cuts(coords) {
    var ls = layers(); if (!ls.length || coords.length < 2) return Promise.resolve({ cuts: [], notes: [] });
    var notes = [];
    return Promise.all(ls.map(function (l) {
      return model(l).then(function (m) {
        if (!m) { notes.push('“' + l.name + '” is not on this device yet.'); return []; }
        var o = m.origin, P = coords.map(function (p) { var q = Geo.fromWGS84(l.ifc.crs, p); return [q[0] - o[0], q[1] - o[1]]; });
        var segs = [], acc = 0;
        for (var i = 1; i < P.length; i++) { var Lg = Geo.geodesic(coords[i - 1], coords[i]); segs.push({ a: P[i - 1], b: P[i], s0: acc, Lg: Lg }); acc += Lg; }
        var byId = {}; (l.geojson.features || []).forEach(function (f) { if (f.properties && f.properties['@ifc'] != null) byId[f.properties['@ifc']] = f.properties; });
        var vis = GC.featVisibility ? GC.featVisibility(l) : null, hiddenIds = {};
        if (vis) l.geojson.features.forEach(function (f, i2) { if (!vis[i2] && f.properties) hiddenIds[f.properties['@ifc']] = 1; });
        var out = [];
        m.elements.forEach(function (e) {
          if (hiddenIds[e.id]) return;
          var bb = e.bb, got = [];
          segs.forEach(function (sg) {
            if (Math.max(sg.a[0], sg.b[0]) < bb[0] || Math.min(sg.a[0], sg.b[0]) > bb[3] || Math.max(sg.a[1], sg.b[1]) < bb[1] || Math.min(sg.a[1], sg.b[1]) > bb[4]) return;
            var dx = sg.b[0] - sg.a[0], dy = sg.b[1] - sg.a[1], L = Math.hypot(dx, dy); if (!L) return;
            var ux = dx / L, uy = dy / L, t = e.tris;
            for (var k = 0; k < t.length; k += 9) {
              var d0 = (t[k] - sg.a[0]) * uy - (t[k + 1] - sg.a[1]) * ux, d1 = (t[k + 3] - sg.a[0]) * uy - (t[k + 4] - sg.a[1]) * ux, d2 = (t[k + 6] - sg.a[0]) * uy - (t[k + 7] - sg.a[1]) * ux;
              if ((d0 > 0 && d1 > 0 && d2 > 0) || (d0 < 0 && d1 < 0 && d2 < 0)) continue;
              var pts = [], ds = [d0, d1, d2];
              for (var j = 0; j < 3; j++) {
                var j2 = (j + 1) % 3, da = ds[j], db = ds[j2];
                if (da === 0) pts.push(k + 3 * j);
                else if ((da < 0) !== (db < 0) && db !== 0) pts.push([k + 3 * j, k + 3 * j2, da / (da - db)]);
              }
              if (pts.length < 2) continue;
              var at = function (q) { var x, y, z; if (typeof q === 'number') { x = t[q]; y = t[q + 1]; z = t[q + 2]; } else { var f = q[2]; x = t[q[0]] + (t[q[1]] - t[q[0]]) * f; y = t[q[0] + 1] + (t[q[1] + 1] - t[q[0] + 1]) * f; z = t[q[0] + 2] + (t[q[1] + 2] - t[q[0] + 2]) * f; } return [((x - sg.a[0]) * ux + (y - sg.a[1]) * uy) / L, z]; };
              var A0 = at(pts[0]), B0 = at(pts[1]);
              if ((A0[0] < 0 && B0[0] < 0) || (A0[0] > 1 && B0[0] > 1)) continue;
              var clip = function (p, q) { if (p[0] >= 0 && p[0] <= 1) return p; var lim = p[0] < 0 ? 0 : 1, f2 = (lim - p[0]) / ((q[0] - p[0]) || 1); return [lim, p[1] + (q[1] - p[1]) * f2]; };
              var A1 = clip(A0, B0), B1 = clip(B0, A0);
              got.push([sg.s0 + A1[0] * sg.Lg, A1[1], sg.s0 + B1[0] * sg.Lg, B1[1]]);
            }
          });
          if (!got.length) return;
          var pr = byId[e.id] || {}, c0 = Infinity, c1 = -Infinity, z0 = Infinity, z1 = -Infinity;
          got.forEach(function (g) { c0 = Math.min(c0, g[0], g[2]); c1 = Math.max(c1, g[0], g[2]); z0 = Math.min(z0, g[1], g[3]); z1 = Math.max(z1, g[1], g[3]); });
          out.push({ name: pr.Name || pr['IFC type'] || 'Element', type: pr['IFC type'] || '', layer: l.name, color: (l.style && l.style.color) || '#5e35b1', rings: chain(got), c0: c0, c1: c1, z0: z0, z1: z1 });
        });
        return out;
      });
    })).then(function (rs) { return { cuts: [].concat.apply([], rs).sort(function (a, b) { return a.c0 - b.c0; }), notes: notes }; });
  }
  /** Joins cut pieces [c, z, c, z] end to end into outlines [[c, z], …]. */
  function chain(segs) {
    var q = 0.0005, K = function (c, z) { return Math.round(c / q) + ',' + Math.round(z / q); }, adj = {};
    segs.forEach(function (s, i) { s.i = i; var a = K(s[0], s[1]), b = K(s[2], s[3]); if (a === b) { s.used = true; return; } s.ka = a; s.kb = b; (adj[a] = adj[a] || []).push(s); (adj[b] = adj[b] || []).push(s); });
    var out = [];
    segs.forEach(function (s0) {
      if (s0.used) return; s0.used = true;
      var r = [[s0[0], s0[1]], [s0[2], s0[3]]], cur = s0.kb;
      for (var g = 0; g < 200000; g++) { var n = (adj[cur] || []).filter(function (s) { return !s.used; })[0]; if (!n) break; n.used = true; if (n.ka === cur) { r.push([n[2], n[3]]); cur = n.kb; } else { r.push([n[0], n[1]]); cur = n.ka; } }
      out.push(r);
    });
    return out;
  }

  GC.ifc = { importIFC: importIFC, isIFC: isIFC, cuts: cuts, model: model, read: read, axisBearing: axisBearing, layers: layers, _test: { outline: outline, chain: chain, pretty: pretty } };
})(window);
