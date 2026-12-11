/* GeoCanvas web — Esri File Geodatabase (.gdb) reader: the feature classes of a .gdb folder (zipped, or its files
   selected or dropped), each as GeoJSON with its attributes and its coordinate system.
   Reads the open FileGDB 10 format (as documented by the GDAL OpenFileGDB driver): the system catalog
   (a00000001.gdbtable) names the tables; each table's .gdbtablx holds the row offsets and its .gdbtable the field
   descriptions and rows. Geometry: points, multipoints, lines and polygons, with Z, holes and multipart; true curves
   (circular arcs) are drawn as short straight pieces. Multipatches (3D solids) and rasters are not read. */
(function (global) {
  'use strict';
  var td16 = typeof TextDecoder !== 'undefined' ? new TextDecoder('utf-16le') : null, td8 = typeof TextDecoder !== 'undefined' ? new TextDecoder('utf-8') : null;
  var T = { INT16: 0, INT32: 1, FLOAT32: 2, FLOAT64: 3, STRING: 4, DATETIME: 5, OBJECTID: 6, GEOMETRY: 7, BINARY: 8, RASTER: 9, GUID: 10, GLOBALID: 11, XML: 12, INT64: 13, DATE: 14, TIME: 15, DATETIMEOFFSET: 16 };

  function Rd(buf) { this.v = new DataView(buf); this.u = new Uint8Array(buf); this.p = 0; this.n = buf.byteLength; }
  Rd.prototype = {
    need: function (k) { if (this.p + k > this.n) throw new Error('The geodatabase table is cut short or damaged.'); },
    u8: function () { this.need(1); return this.u[this.p++]; },
    u16: function () { this.need(2); var x = this.v.getUint16(this.p, true); this.p += 2; return x; },
    i16: function () { this.need(2); var x = this.v.getInt16(this.p, true); this.p += 2; return x; },
    i32: function () { this.need(4); var x = this.v.getInt32(this.p, true); this.p += 4; return x; },
    u32: function () { this.need(4); var x = this.v.getUint32(this.p, true); this.p += 4; return x; },
    f32: function () { this.need(4); var x = this.v.getFloat32(this.p, true); this.p += 4; return x; },
    f64: function () { this.need(8); var x = this.v.getFloat64(this.p, true); this.p += 8; return x; },
    i64: function () { this.need(8); var lo = this.v.getUint32(this.p, true), hi = this.v.getInt32(this.p + 4, true); this.p += 8; return hi * 4294967296 + lo; },
    vu: function () { var r = 0, m = 1, b; do { b = this.u8(); r += (b & 0x7f) * m; m *= 128; } while (b & 0x80); return r; },
    vi: function () { var b = this.u8(), neg = b & 0x40, r = b & 0x3f, m = 64; while (b & 0x80) { b = this.u8(); r += (b & 0x7f) * m; m *= 128; } return neg ? -r : r; },
    skip: function (k) { this.p += k; },
    utf16: function (chars) { this.need(chars * 2); var s = td16 ? td16.decode(this.u.subarray(this.p, this.p + chars * 2)) : ''; this.p += chars * 2; return s; },
    utf8: function (bytes) { this.need(bytes); var s = td8 ? td8.decode(this.u.subarray(this.p, this.p + bytes)) : ''; this.p += bytes; return s; }
  };

  // ---------- a table: its fields, and its rows through the .gdbtablx offsets ----------
  function fieldsOf(R) {
    R.p = 4; var nValid = R.i32(); R.p = 32; var fo = R.i64();
    R.p = fo; R.i32(); var ver = R.i32(), gtype = R.u8(); R.p += 3; var nf = R.u16(), fields = [], geom = null;
    for (var i = 0; i < nf; i++) {
      var f = { name: R.utf16(R.u8()) }; f.alias = R.utf16(R.u8()); f.type = R.u8();
      if (f.type === T.OBJECTID) { R.u8(); f.flags = R.u8(); }
      else if (f.type === T.GEOMETRY) {
        R.u8(); f.flags = R.u8(); var wl = R.u16(); f.wkt = R.utf16(wl / 2);
        var gf = R.u8(); f.hasM = !!(gf & 2); f.hasZ = !!(gf & 4);
        f.xo = R.f64(); f.yo = R.f64(); f.xys = R.f64();
        if (f.hasM) { f.mo = R.f64(); f.ms = R.f64(); }
        if (f.hasZ) { f.zo = R.f64(); f.zs = R.f64(); }
        R.f64(); if (f.hasM) R.f64(); if (f.hasZ) R.f64(); // tolerances
        R.p += 32; // extent
        // then perhaps Z and M extents, then the spatial index grids: a 0 byte, a count of 1 to 3, that many doubles
        for (var k = 0; k <= 4; k++) {
          if (R.p + 5 <= R.n && R.u[R.p] === 0) { var c = R.v.getInt32(R.p + 1, true); if (c >= 1 && c <= 3) { R.p += 5 + c * 8; break; } }
          if (k === 4) throw new Error('This geodatabase table uses a layout GeoCanvas does not know.');
          R.p += 8;
        }
        geom = f;
      } else if (f.type === T.STRING) { R.i32(); f.flags = R.u8(); R.skip(R.vu()); }
      else if (f.type === T.BINARY || f.type === T.GUID || f.type === T.GLOBALID || f.type === T.XML) { R.u8(); f.flags = R.u8(); }
      else if (f.type === T.RASTER) { throw new Error('raster'); }
      else { R.u8(); f.flags = R.u8(); R.skip(R.u8()); }
      f.nullable = !!(f.flags & 1);
      fields.push(f);
    }
    return { fields: fields, geom: geom, gtype: gtype, nValid: nValid, ver: ver };
  }
  /** Row offsets (0 for a deleted row), by object ID - 1. */
  function offsetsOf(xbuf) {
    var X = new Rd(xbuf); X.p = 4; var nb = X.i32(), nrows = X.i32(), osz = X.i32(), base = 16, end = base + nb * 1024 * osz, map = null;
    if (end + 16 <= X.n) {
      X.p = end; var words = X.i32(), bits = X.i32(); X.i32(); X.i32();
      if (words) { map = { bits: bits, u: X.u.subarray(X.p, X.p + words * 4) }; nrows = bits * 1024; }
    }
    var read = function (idx) { var q = base + idx * osz, v = 0, m = 1; for (var b = 0; b < osz; b++) { v += X.u[q + b] * m; m *= 256; } return v; };
    var out = [];
    if (!map) { for (var i = 0; i < Math.min(nrows, nb * 1024); i++) out.push(read(i)); return out; }
    var rank = 0;
    for (var blk = 0; blk < map.bits; blk++) {
      var on = map.u[blk >> 3] & (1 << (blk & 7));
      for (var j = 0; j < 1024; j++) out.push(on ? read(rank * 1024 + j) : 0);
      if (on) rank++;
    }
    return out;
  }
  function dateOf(d) { if (!isFinite(d)) return null; var ms = Date.UTC(1899, 11, 30) + Math.round(d * 864e5), s = new Date(ms).toISOString(); return Math.abs(d - Math.round(d)) < 1e-9 ? s.slice(0, 10) : s.slice(0, 19).replace('T', ' '); }
  function rows(tbuf, xbuf, meta, each) {
    var R = new Rd(tbuf), offs = offsetsOf(xbuf), F = meta.fields, nNull = F.filter(function (f) { return f.nullable; }).length, nb = Math.ceil(nNull / 8);
    for (var i = 0; i < offs.length; i++) {
      var o = offs[i]; if (!o) continue;
      R.p = o; var size = R.i32(); if (size <= 0) continue;
      var nulls = R.u.subarray(R.p, R.p + nb); R.p += nb;
      var rec = { oid: i + 1, a: {}, g: null }, ni = 0;
      for (var k = 0; k < F.length; k++) {
        var f = F[k];
        if (f.type === T.OBJECTID) continue;
        if (f.nullable) { var isNull = nulls[ni >> 3] & (1 << (ni & 7)); ni++; if (isNull) { if (f.type !== T.GEOMETRY) rec.a[f.name] = null; continue; } }
        switch (f.type) {
          case T.INT16: rec.a[f.name] = R.i16(); break;
          case T.INT32: rec.a[f.name] = R.i32(); break;
          case T.INT64: rec.a[f.name] = R.i64(); break;
          case T.FLOAT32: rec.a[f.name] = R.f32(); break;
          case T.FLOAT64: rec.a[f.name] = R.f64(); break;
          case T.DATETIME: case T.DATE: rec.a[f.name] = dateOf(R.f64()); break;
          case T.TIME: var tt = R.f64() * 86400; rec.a[f.name] = [Math.floor(tt / 3600), Math.floor(tt / 60) % 60, Math.round(tt) % 60].map(function (x) { return (x < 10 ? '0' : '') + x; }).join(':'); break;
          case T.DATETIMEOFFSET: var dd = R.f64(), tz = R.i16(); rec.a[f.name] = dateOf(dd) + (tz ? ' ' + (tz < 0 ? '-' : '+') + Math.floor(Math.abs(tz) / 60) + ':' + ('0' + Math.abs(tz) % 60).slice(-2) : ''); break;
          case T.STRING: case T.XML: rec.a[f.name] = R.utf8(R.vu()); break;
          case T.GUID: case T.GLOBALID: var gu = R.u.subarray(R.p, R.p + 16), hx = function (a, b) { var s = ''; for (var q = a; q < b; q++) s += ('0' + gu[q].toString(16)).slice(-2); return s; }; R.p += 16;
            rec.a[f.name] = '{' + (hx(0, 4).match(/../g).reverse().join('') + '-' + hx(4, 6).match(/../g).reverse().join('') + '-' + hx(6, 8).match(/../g).reverse().join('') + '-' + hx(8, 10) + '-' + hx(10, 16)).toUpperCase() + '}'; break;
          case T.BINARY: R.skip(R.vu()); break;
          case T.GEOMETRY: var len = R.vu(), st = R.p; try { rec.g = shape(R, f); } catch (e) { rec.bad = true; } R.p = st + len; break;
          default: R.skip(R.vu());
        }
      }
      each(rec);
    }
  }

  // ---------- geometry blobs ----------
  var PT = [1, 9, 11, 21, 52], MPT = [8, 18, 20, 28, 53], LN = [3, 10, 13, 23, 50], PG = [5, 15, 19, 25, 51], MP = [31, 32, 54];
  var ZT = [9, 10, 11, 13, 15, 18, 19, 20, 32], MT = [11, 13, 15, 18, 21, 23, 25, 28, 31];
  function shape(R, f) {
    var t = R.vu(), base = t % 256, hz = ZT.indexOf(base) >= 0 || t >= 2147483648, hm = MT.indexOf(base) >= 0 || (t % 2147483648) >= 1073741824, curves = (t % 1073741824) >= 536870912 && base >= 50;
    if (!f.hasZ) hz = hz && false; if (!f.hasM) hm = hm && false;
    if (base === 0) return null;
    if (MP.indexOf(base) >= 0) return { multipatch: true };
    if (PT.indexOf(base) >= 0) {
      var vx = R.vu(); if (!vx) return null; var vy = R.vu(), c = [(vx - 1) / f.xys + f.xo, (vy - 1) / f.xys + f.yo];
      if (hz) { var vz = R.vu(); if (vz) c.push((vz - 1) / f.zs + f.zo); }
      return { type: 'Point', coordinates: c };
    }
    var isM = MPT.indexOf(base) >= 0, isL = LN.indexOf(base) >= 0, isP = PG.indexOf(base) >= 0;
    if (!isM && !isL && !isP) return null;
    var np = R.vu(); if (!np) return null;
    var nparts = isM ? 1 : R.vu(), ncurves = curves ? R.vu() : 0;
    R.vu(); R.vu(); R.vu(); R.vu(); // envelope
    var counts = [], acc = 0;
    for (var i = 0; i < nparts - 1; i++) { var cn = R.vu(); counts.push(cn); acc += cn; }
    counts.push(np - acc);
    var pts = new Array(np), x = 0, y = 0;
    for (i = 0; i < np; i++) { x += R.vi(); y += R.vi(); pts[i] = [x / f.xys + f.xo, y / f.xys + f.yo]; }
    if (hz) { var z = 0; for (i = 0; i < np; i++) { z += R.vi(); pts[i].push(z / f.zs + f.zo); } }
    if (hm && ncurves) { if (R.u[R.p] === 0x42) R.p++; else for (i = 0; i < np; i++) R.vi(); }
    var arcs = {};
    for (i = 0; i < ncurves; i++) {
      var si = R.vu(), ty = R.vu();
      if (ty === 1) { var a = R.f64(), b = R.f64(), bits = R.i32(); arcs[si] = { p: [a, b], bits: bits }; }
      else if (ty === 4) R.p += 32; else if (ty === 5) R.p += 44; else break;
    }
    if (isM) return np === 1 ? { type: 'Point', coordinates: pts[0] } : { type: 'MultiPoint', coordinates: pts };
    var parts = [], s0 = 0;
    counts.forEach(function (n) {
      var part = [];
      for (var j = s0; j < s0 + n; j++) {
        part.push(pts[j]);
        if (arcs[j] && j + 1 < s0 + n) arcPoints(pts[j], pts[j + 1], arcs[j]).forEach(function (q) { part.push(q); });
      }
      s0 += n; if (part.length) parts.push(part);
    });
    if (isL) return parts.length === 1 ? { type: 'LineString', coordinates: parts[0] } : { type: 'MultiLineString', coordinates: parts };
    return rings(parts);
  }
  /** Points between a and b along a circular arc (FileGDB "extended shapefile" curve: centre or interior point). */
  function arcPoints(a, b, arc) {
    var bits = arc.bits, out = [];
    if (bits & 1 || bits & 32 || bits & 64) return out; // empty, a straight line, or a point
    var cx, cy, ccw;
    if (bits & 128) { // an interior point: the circle through the three points
      var px = arc.p[0], py = arc.p[1], d = 2 * (a[0] * (py - b[1]) + px * (b[1] - a[1]) + b[0] * (a[1] - py));
      if (Math.abs(d) < 1e-12) return out;
      var a2 = a[0] * a[0] + a[1] * a[1], p2 = px * px + py * py, b2 = b[0] * b[0] + b[1] * b[1];
      cx = (a2 * (py - b[1]) + p2 * (b[1] - a[1]) + b2 * (a[1] - py)) / d; cy = (a2 * (b[0] - px) + p2 * (a[0] - b[0]) + b2 * (px - a[0])) / d;
      ccw = (px - a[0]) * (b[1] - a[1]) - (py - a[1]) * (b[0] - a[0]) > 0; // a → interior point → b turns left
    } else { cx = arc.p[0]; cy = arc.p[1]; ccw = !!(bits & 8); }
    var r = Math.hypot(a[0] - cx, a[1] - cy), t0 = Math.atan2(a[1] - cy, a[0] - cx), t1 = Math.atan2(b[1] - cy, b[0] - cx), sw = t1 - t0;
    if (ccw) { while (sw <= 0) sw += 2 * Math.PI; } else { while (sw >= 0) sw -= 2 * Math.PI; }
    if (!(bits & 128) && Math.hypot(a[0] - b[0], a[1] - b[1]) < 1e-9) sw = ccw ? 2 * Math.PI : -2 * Math.PI; // a full circle
    var n = Math.max(2, Math.min(256, Math.ceil(Math.abs(sw) * r / 0.5), Math.ceil(Math.abs(sw) / (Math.PI / 90)))); // every 0.5 m or 2°
    var za = a.length > 2 ? a[2] : null, zb = b.length > 2 ? b[2] : null;
    for (var i = 1; i < n; i++) { var t = t0 + sw * i / n, q = [cx + r * Math.cos(t), cy + r * Math.sin(t)]; if (za != null && zb != null) q.push(za + (zb - za) * i / n); out.push(q); }
    return out;
  }
  function area2(r) { var s = 0; for (var i = 0, j = r.length - 1; i < r.length; j = i++) s += (r[j][0] - r[i][0]) * (r[j][1] + r[i][1]); return s / 2; }
  function inRing(q, r) { var c = false; for (var i = 0, j = r.length - 1; i < r.length; j = i++) if ((r[i][1] > q[1]) !== (r[j][1] > q[1]) && q[0] < (r[j][0] - r[i][0]) * (q[1] - r[i][1]) / (r[j][1] - r[i][1]) + r[i][0]) c = !c; return c; }
  /** Esri rings (outer clockwise, holes anticlockwise) as a Polygon or MultiPolygon. */
  function rings(parts) {
    var outer = [], holes = [];
    parts.forEach(function (r) { if (r.length < 3) return; if (area2(r) < 0) outer.push([r]); else holes.push(r); }); // clockwise: negative here
    if (!outer.length) { outer = holes.map(function (r) { return [r]; }); holes = []; }
    holes.forEach(function (h) { var o = outer.filter(function (p) { return inRing(h[0], p[0]); })[0] || outer[0]; o.push(h); });
    return outer.length === 1 ? { type: 'Polygon', coordinates: outer[0] } : { type: 'MultiPolygon', coordinates: outer };
  }

  // ---------- the whole geodatabase ----------
  function hexName(id) { return 'a' + ('00000000' + id.toString(16)).slice(-8); }
  /** files: { 'a00000001.gdbtable': ArrayBuffer, 'a00000001.gdbtablx': ArrayBuffer, … } (lower-case names).
      Returns { parts: [{ name, part, geojson, wkt, warnings }], tables: [names without geometry], skipped: [...] }. */
  function read(files) {
    var get = function (n) { return files[n.toLowerCase()]; };
    if (!get('a00000001.gdbtable') || !get('a00000001.gdbtablx')) throw new Error('The geodatabase’s catalog (a00000001.gdbtable) is missing: import the whole .gdb folder (zip it, or select all its files).');
    var cat = fieldsOf(new Rd(get('a00000001.gdbtable'))), list = [];
    rows(get('a00000001.gdbtable'), get('a00000001.gdbtablx'), cat, function (r) { list.push({ id: r.oid, name: r.a.Name || r.a.NAME || '' }); });
    var out = { parts: [], tables: [], skipped: [] };
    list.forEach(function (t) {
      if (!t.name || /^GDB_/i.test(t.name) || t.id <= 8) return; // system tables
      var fn = hexName(t.id), tb = get(fn + '.gdbtable'), tx = get(fn + '.gdbtablx');
      if (!tb || !tx) { out.skipped.push(t.name + ' (its files are missing)'); return; }
      var meta;
      try { meta = fieldsOf(new Rd(tb)); } catch (e) { out.skipped.push(t.name + (e.message === 'raster' ? ' (raster)' : ' (' + e.message + ')')); return; }
      if (!meta.geom) { out.tables.push(t.name); return; }
      var feats = [], mp = 0, bad = 0, empty = 0, curvy = false;
      rows(tb, tx, meta, function (r) {
        if (r.bad) { bad++; return; }
        if (!r.g) { empty++; return; }
        if (r.g.multipatch) { mp++; return; }
        var p = { OBJECTID: r.oid }; for (var k in r.a) p[k] = r.a[k];
        feats.push({ type: 'Feature', properties: p, geometry: r.g });
      });
      var w = [];
      if (mp) w.push(mp + ' 3D multipatch feature' + (mp > 1 ? 's were' : ' was') + ' left out (GeoCanvas does not read multipatches).');
      if (bad) w.push(bad + ' feature' + (bad > 1 ? 's' : '') + ' with geometry GeoCanvas could not read ' + (bad > 1 ? 'were' : 'was') + ' left out.');
      if (empty) w.push(empty + ' feature' + (empty > 1 ? 's have' : ' has') + ' no geometry and ' + (empty > 1 ? 'were' : 'was') + ' left out.');
      if (!feats.length) { out.skipped.push(t.name + (mp ? ' (3D multipatches only)' : ' (no features)')); return; }
      out.parts.push({ name: t.name, part: 'gdb:' + t.name, file: fn, geojson: { type: 'FeatureCollection', features: feats }, wkt: meta.geom.wkt || '', hasZ: meta.geom.hasZ, warnings: w });
    });
    return out;
  }

  global.FileGDB = { read: read, _fields: function (b) { return fieldsOf(new Rd(b)); } };
})(typeof window !== 'undefined' ? window : globalThis);
