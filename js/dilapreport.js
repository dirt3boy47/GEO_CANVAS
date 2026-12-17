/* GeoCanvas web — the pre-construction dilapidation report of one lot (PDF), from Dilapidation (js/dilap.js).
   Cover: the lot, its landholder, who marked the pre-con complete (when and where), whether its records still match the
   fingerprints taken then (the seal), the lot map with every asset numbered, and the asset list. Then the lot form, then
   every asset on its own page: its details and location map, each question with its answer, any addenda beside it, and
   its photos, each captioned with when and where it was taken, which way the camera faced, who took it and its SHA-256
   fingerprint, so anyone can re-check a photo against the report. Drawn with GC.pdf (js/report.js) and the inspection
   report's helpers (js/inspreport.js).
   The close-out comparison report (compare) has the same build: a cover with the close-out status and seal, the counts of
   each change, the lot map (damaged and not found in red) and the comparison table; then the lot, then every asset with
   its answers at pre-con and at close-out side by side, each pre-con photo beside the close-out photo of the same view,
   and the close-out addenda. */
(function (global) {
  'use strict';
  var GC = global.GC, Geo = global.Geo;
  function noop() {}

  // ---------- pictures ----------
  function bounds(g) {
    var b = null; GC.dilap.lib.rings(g).forEach(function (poly) { (poly[0] || []).forEach(function (c) { b = b ? b.extend([c[1], c[0]]) : L.latLngBounds([c[1], c[0]], [c[1], c[0]]); }); });
    return b;
  }
  /** A map of a lot: imagery, the project's layers (the lot outline and its assets among them) and the assets numbered. */
  function lotMap(lot, pins) {
    var b = bounds(lot.geom);
    pins.forEach(function (p) { b = b ? b.extend([p.lat, p.lon]) : L.latLngBounds([p.lat, p.lon], [p.lat, p.lon]); });
    return mapOf(b, pins);
  }
  /** A map of an area (Leaflet bounds), with numbered pins. */
  function mapOf(b, pins, W, H) {
    var crs = L.CRS.EPSG3857; W = W || 1046; H = H || 650;
    if (!b) return Promise.resolve(null);
    var z = 19; for (; z > 3; z--) { var a = crs.latLngToPoint(b.getNorthWest(), z), c = crs.latLngToPoint(b.getSouthEast(), z); if (c.x - a.x <= W - 140 && c.y - a.y <= H - 140) break; }
    var mid = b.getCenter();
    return GC.insp.lib.sketchCanvas({ c: [mid.lng, mid.lat], z: z, vw: W, vh: H, s: [] }, null, W, H, { layers: true, pins: pins }).then(function (cv) {
      return GC.pdf.canvasJpeg(cv, 0.86).then(function (bytes) { return { bytes: bytes, w: W, h: H }; });
    }).catch(function () { return null; });
  }
  function spotMap(w) {
    return GC.insp.lib.sketchCanvas({ c: [w.lon, w.lat], z: 18, vw: 300, vh: 220, s: [] }, { lat: w.lat, lon: w.lon }, 600, 440, { layers: true, d: 2.2 })
      .then(function (cv) { return GC.pdf.canvasJpeg(cv, 0.85).then(function (b) { return { bytes: b, w: 600, h: 440 }; }); }).catch(function () { return null; });
  }
  function refsOf(x) { var out = []; if (x) Object.keys(x.p || {}).forEach(function (k) { out = out.concat(x.p[k] || []); }); return out; }

  // ---------- the report ----------
  /** Makes and saves the pre-construction report of the lot lp. Resolves when saved. */
  function pdf(lp, keep) { return make(lp, false, keep); }
  /** Makes and saves the close-out comparison report of the lot lp. Resolves when saved. */
  function compare(lp, keep) { return make(lp, true, keep); }
  /** keep: resolve { blob, name } instead of saving it (the zip export); errors then reject. */
  function make(lp, cmp, keep) {
    var D = GC.dilap.lib, l = GC.dilap.layer(false), lot = l && D.lots(l).filter(function (x) { return x.lp === lp; })[0];
    var P = GC.pdf, K = GC.inspReport && GC.inspReport._;
    if (!lot || !P || !K) { GC.toast('Nothing to report for that lot yet.', 'warn'); return Promise.resolve(); }
    if (cmp && !lot.coStart) { GC.toast('The close-out of ' + lp + ' has not started yet.', 'warn'); return Promise.resolve(); }
    var C = K.C, rr = K.rr, fit = K.fit, pill = K.pill, stamp = K.stamp, ilib = GC.insp.lib;
    var all = D.assetsOf(lot, l).sort(function (a, b) { return (a.no || 0) - (b.no || 0) || a.time - b.time; });
    // the pre-con report leaves out assets first recorded at close-out: they were not there to record
    var as = all.filter(function (a) { return !a.void && (cmp || !a.late); }), voids = all.filter(function (a) { return a.void; });
    var who = D.me(), made = Date.now(), sg = cmp ? 'post' : 'pre', dn = lot[sg + 'Done'], done = !!dn;
    var chg = D.chgOf, bad = D.isBad, RED = '#d93025';
    var A = { pics: {}, spot: {}, map: null, logo: null, seal: null };
    GC.busy('Making the report…');
    var jobs = [function () { return P.logo ? P.logo().then(function (lg) { A.logo = lg; }, noop) : null; },
      function () { return D.sealCheck(lot, l, sg).then(function (r) { A.seal = r; }, noop); },
      function () { return lotMap(lot, as.map(function (a, i) { return { lat: a.lat, lon: a.lon, n: i + 1, c: !cmp ? '#6d4c41' : bad(a) ? RED : a.post && a.post.st === 'done' ? '#2e9e44' : '#8e24aa' }; })).then(function (m) { A.map = m; }); }];
    var photos = function (refs) { refs.forEach(function (r) { if (r && r.id && !(r.id in A.pics)) { A.pics[r.id] = null; jobs.push(function () { return K.photoJpeg(r, 1000).then(function (j) { A.pics[r.id] = j; }); }); } }); };
    [lot].concat(as).forEach(function (w) { photos(refsOf(w.pre)); if (cmp) photos(refsOf(w.post)); D.addsFor(w, null, sg).forEach(function (e) { photos(e.ph || []); }); });
    as.forEach(function (a) { jobs.push(function () { return spotMap(a).then(function (m) { A.spot[a.time] = m; }); }); });
    return jobs.reduce(function (ch, f) { return ch.then(f).catch(noop); }, Promise.resolve()).then(function () {
      var doc = new P.Doc(), W = doc.W0, H = doc.H0, M = 36, cw = W - 2 * M, BOT = H - 46, y = 0, pages = [], label = '';
      var nm = function (a) { if (!a._n) a._n = doc.jpeg(a.bytes, a.w, a.h); return a._n; };
      var wrap = function (t, size, bold, width) { return P.wrap(String(t == null ? '' : t), size, bold, width); };
      var page = function () { doc.page(); pages.push({ p: doc.p, label: label }); y = M; };
      var cont = function () { page(); doc.text(M, y + 6, fit(label + ' (continued)', 8, true, cw), 8, true, C.muted); doc.line(M, y + 12, W - M, y + 12, C.line, 0.6); y += 24; };
      var need = function (h) { if (y + h > BOT) { cont(); return true; } return false; };
      var heading = function (t) { need(44); y += 6; doc.text(M, y + 12, t, 12.5, true, C.ink); doc.rect(M, y + 18, 28, 2.2, C.stripe); y += 30; };
      var band = function (kicker, title, sub) {
        doc.rect(0, 0, W, 92, C.band); doc.rect(0, 92, W, 3, C.stripe);
        var lw = 0, lh = 0;
        if (A.logo) { lh = 36; lw = lh * A.logo.w / A.logo.h; if (lw > 120) { lw = 120; lh = lw * A.logo.h / A.logo.w; } rr(doc, W - M - lw - 14, 46 - lh / 2 - 7, lw + 14, lh + 14, 6, '#ffffff'); doc.image(nm(A.logo), W - M - lw - 7, 46 - lh / 2, lw, lh); }
        var tw = cw - (lw ? lw + 30 : 0);
        doc.text(M, 30, kicker, 8, true, '#9fd6c2'); doc.text(M, 56, fit(title, 20, true, tw), 20, true, '#ffffff');
        if (sub) doc.text(M, 76, fit(sub, 9, false, tw), 9, false, '#cfe9df');
        y = 95 + 20;
      };
      var tile = function (x, w, num, lab, col) {
        rr(doc, x, y, w, 46, 6, '#ffffff', C.line, 0.6);
        var s = String(num), sz = s.length > 6 ? 12 : 16; doc.text(x + (w - P.textWidth(s, sz, true)) / 2, y + 25, s, sz, true, col || C.ink);
        doc.text(x + (w - P.textWidth(lab, 6.8, true)) / 2, y + 37, lab, 6.8, true, C.muted);
      };
      /** Label/value pairs in two columns, width wd from x; returns the height drawn. */
      var grid = function (pairs, x, wd) {
        var colW = (wd - 14) / 2, y0 = y, cells = pairs.filter(function (p) { return p[1] != null && p[1] !== ''; }).map(function (p) { return { l: p[0], v: wrap(p[1], 9.2, false, colW) }; });
        for (var k = 0; k < cells.length; k += 2) {
          var rowH = Math.max(cells[k].v.length, cells[k + 1] ? cells[k + 1].v.length : 0) * 11.5 + 16;
          [cells[k], cells[k + 1]].forEach(function (c, j) { if (!c) return; var cx = x + j * (colW + 14); doc.text(cx, y + 7, c.l.toUpperCase(), 6.6, true, C.faint); c.v.forEach(function (t, n) { doc.text(cx, y + 18.5 + n * 11.5, t, 9.2, false, C.ink); }); });
          y += rowH;
        }
        return y - y0;
      };
      var ll = function (w) { var z = Geo.utmZone(w.lon), m = Geo.fromWGS84(7800 + z, [w.lon, w.lat]); return [w.lat.toFixed(6) + ', ' + w.lon.toFixed(6), 'MGA2020 zone ' + z + ' · E ' + m[0].toFixed(1) + '  N ' + m[1].toFixed(1)]; };
      /** A photo's evidence: when, where, which way, how, who, its fingerprint. */
      var capsOf = function (r, first) {
        var c = [first + (r.t ? ' · ' + stamp(r.t) : '')];
        if (r.at) c.push(r.at.lat.toFixed(6) + ', ' + r.at.lon.toFixed(6) + (r.at.acc != null ? ' ±' + Math.round(r.at.acc) + ' m' : '') + (r.brg != null ? ' · facing ' + Math.round(r.brg) + '°' : ''));
        else if (r.brg != null) c.push('Facing ' + Math.round(r.brg) + '°');
        c.push((r.src === 'lib' ? 'Imported from the library' : r.src === 'cam' ? 'Camera' : 'Added') + (r.by ? ' · ' + r.by : ''));
        if (r.sha) { c.push('SHA-256 ' + r.sha.slice(0, 32)); c.push(r.sha.slice(32)); } else c.push('No fingerprint');
        return c;
      };
      // photos: three to a row, each captioned with its evidence
      var photoRows = function (refs, x0, gw) {
        refs = refs.filter(function (r) { return A.pics[r.id]; }); if (!refs.length) return;
        var pw = (gw - 2 * 10) / 3;
        for (var i = 0; i < refs.length; i += 3) {
          var row = refs.slice(i, i + 3), caps = row.map(function (r) { return capsOf(r, 'Photo ' + (i + row.indexOf(r) + 1)); });
          var ph = Math.max.apply(null, row.map(function (r) { var im = A.pics[r.id]; return Math.min(pw * im.h / im.w, 150); })), capH = Math.max.apply(null, caps.map(function (c) { return c.length; })) * 8.2;
          need(ph + capH + 16);
          row.forEach(function (r, j) {
            var im = A.pics[r.id], h2 = Math.min(pw * im.h / im.w, 150), w2 = h2 * im.w / im.h, px = x0 + j * (pw + 10);
            doc.image(nm(im), px, y + 4, w2, h2); doc.rect(px, y + 4, w2, h2, null, C.line, 0.6);
            caps[j].forEach(function (t, n) { doc.text(px, y + 4 + ph + 9 + n * 8.2, fit(t, 6.3, n === 0, pw), 6.3, n === 0, n >= caps[j].length - 2 && r.sha ? C.faint : C.muted); });
          });
          y += ph + capH + 14;
        }
      };
      var addBox = function (e, x0, wd) {
        var lines = wrap((e.stage === 'post' ? 'CLOSE-OUT ADDENDUM · ' : 'ADDENDUM · ') + stamp(e.t) + ' · ' + e.by, 7.5, true, wd - 20).concat(wrap(e.qn + (e.was ? ': recorded ' + e.was : '') + ' » ' + (e.now || ((e.ph || []).length + ' photo' + ((e.ph || []).length === 1 ? '' : 's'))), 9, true, wd - 20)).concat(wrap('Why: ' + e.why, 8.5, false, wd - 20));
        var h = lines.length * 11 + 12; need(h + 4);
        rr(doc, x0, y, wd, h, 5, C.amberBg); doc.rect(x0, y, 3, h, C.amber);
        lines.forEach(function (t, n) { doc.text(x0 + 10, y + 13 + n * 11, t, n === 0 ? 7.5 : 9, n < 2, n === 0 ? C.amber : C.ink); });
        y += h + 4;
        photoRows(e.ph || [], x0 + 10, wd - 10);
      };
      // a form: each question, its answer, comment, addenda and photos
      var form = function (w) {
        var x = w.pre; if (!x) { doc.text(M, y + 10, 'No form filled in.', 9.5, false, C.faint); y += 20; return; }
        doc.text(M, y + 6, fit(x.fn + ' · version ' + (x.v || 1) + ' · ' + (x.st === 'done' ? 'completed ' + stamp(x.t1) + ' by ' + (x.by || '') : 'draft, not completed (started ' + stamp(x.t0) + ')') + (x.ed ? ' · changed ' + stamp(x.ed.t) + ' by ' + x.ed.by : ''), 8.5, false, cw), 8.5, false, C.muted);
        y += 16;
        var c2 = M + 8, qw = cw * 0.5, c3 = c2 + qw + 12, aw = M + cw - 8 - c3, zebra = 0;
        x.items.forEach(function (it) {
          if (it.t === 'head') { need(30); y += 4; rr(doc, M, y, cw, 20, 4, '#e2ede6'); doc.text(c2, y + 14, fit(it.q, 10, true, cw - 20), 10, true, C.band); y += 24; zebra = 0; return; }
          if (it.t === 'sig' || it.t === 'map') return;
          var kd = K.kindOf(it, x), at = ilib.answerText(it, x), ql = wrap(it.q + (it.req ? ' *' : ''), 9.5, false, qw);
          var cm = x.c[it.id] ? wrap('Comment: ' + x.c[it.id], 8.5, false, cw - 16) : [], ans;
          if (kd === 'none') ans = { h: 14, draw: function (yy) { doc.text(c3, yy + 10, it.t === 'photo' ? ((x.p[it.id] || []).length ? (x.p[it.id] || []).length + ' photo' + ((x.p[it.id] || []).length === 1 ? '' : 's') + ' (below)' : 'No photos') : 'Not answered', 8.8, false, C.faint); } };
          else if (it.t !== 'text' && it.t !== 'para' && it.t !== 'multi' && pill(doc, 0, 0, at, kd, 8.5, true) <= aw) ans = { h: 19, draw: function (yy) { pill(doc, c3, yy, at, kd, 8.5); } };
          else { var al = wrap(at, 9.5, kd === 'fail', aw); ans = { h: al.length * 12 + 4, draw: function (yy) { al.forEach(function (t, n) { doc.text(c3, yy + 10 + n * 12, t, 9.5, kd === 'fail', kd === 'fail' ? C.red : C.ink); }); } }; }
          var h = Math.max(ql.length * 12, ans.h) + (cm.length ? cm.length * 11 + 4 : 0) + 14;
          need(h);
          if (zebra++ % 2) doc.rect(M, y, cw, h, C.zebra);
          ql.forEach(function (t, n) { doc.text(c2, y + 16 + n * 12, t, 9.5, false, C.ink); });
          ans.draw(y + 6);
          var yy = y + 7 + Math.max(ql.length * 12, ans.h) + 4;
          cm.forEach(function (t, n) { doc.text(c2, yy + 8 + n * 11, t, 8.5, false, C.muted); });
          y += h; doc.line(M, y, M + cw, y, C.line, 0.5);
          if ((x.p[it.id] || []).length) { y += 4; photoRows(x.p[it.id], c2, cw - 16); }
          D.addsFor(w, it.id, 'pre').forEach(function (e) { y += 2; addBox(e, c2, cw - 16); });
        });
        var other = D.addsFor(w, null, 'pre').filter(function (e) { return !x.items.some(function (it) { return it.id === e.q; }); });
        if (other.length) { heading('Other addenda'); other.forEach(function (e) { addBox(e, M, cw); }); }
      };

      // ---- the close-out comparison
      /** An answer as text (photos: how many), '' when not answered. */
      var txt = function (it, x) { if (!x || !it) return ''; if (it.t === 'photo') { var n = (x.p[it.id] || []).length; return n ? n + ' photo' + (n === 1 ? '' : 's') : ''; } return ilib.answered(it, x) ? ilib.answerText(it, x) : ''; };
      /** Each question with its answer at pre-con and at close-out: the close-out form's questions first, then the pre-con's others. */
      var answers = function (w) {
        var x = w.pre, z = w.post, ids = [], by = {};
        var add = function (f, k) { if (f) f.items.forEach(function (it) { if (it.t === 'head' || it.t === 'sig' || it.t === 'map' || it.t === 'photo') return; if (!by[it.id]) { by[it.id] = {}; ids.push(it.id); } by[it.id][k] = it; }); };
        add(z, 'b'); add(x, 'a');
        if (!ids.length) { doc.text(M, y + 10, 'No form filled in.', 9.5, false, C.faint); y += 20; return; }
        var c2 = M + 8, qw = cw * 0.32, aw = (cw - qw - 16 - 24) / 2, c3 = c2 + qw + 12, c4 = c3 + aw + 12, zebra = 0;
        var th = function () { rr(doc, M, y, cw, 20, 4, C.band); doc.text(c2, y + 13.5, 'QUESTION', 7.2, true, '#ffffff'); doc.text(c3, y + 13.5, 'PRE-CON', 7.2, true, '#ffffff'); doc.text(c4, y + 13.5, 'CLOSE-OUT', 7.2, true, '#ffffff'); y += 22; };
        need(44); th();
        ids.forEach(function (id) {
          var a = by[id].a, b = by[id].b, q = (b || a).q;
          var pa = a ? txt(a, x) || 'Not answered' : x ? '—' : w.late ? 'Not recorded pre-con' : '—';
          if (a && x.c[id]) pa += ' — ' + x.c[id];
          var fix = D.addsFor(w, id, 'pre'); if (fix.length) pa += ' (addendum ' + stamp(fix[fix.length - 1].t) + ': ' + fix[fix.length - 1].now + ')';
          var pb = b ? txt(b, z) || 'Not answered' : z ? '—' : 'Not closed out yet';
          if (b && z.c[id]) pb += ' — ' + z.c[id];
          var fb = b && ilib.failed(b, z.a[id], z), fa = a && ilib.failed(a, x.a[id], x);
          var ql = wrap(q, 9.2, false, qw), al = wrap(pa, 9.2, fa, aw), bl = wrap(pb, 9.2, fb, aw), h = Math.max(ql.length, al.length, bl.length) * 11.5 + 10;
          if (need(h)) th();
          if (zebra++ % 2) doc.rect(M, y, cw, h, C.zebra);
          ql.forEach(function (t, n) { doc.text(c2, y + 13 + n * 11.5, t, 9.2, false, C.ink); });
          al.forEach(function (t, n) { doc.text(c3, y + 13 + n * 11.5, t, 9.2, fa, fa ? C.red : a ? C.ink : C.faint); });
          bl.forEach(function (t, n) { doc.text(c4, y + 13 + n * 11.5, t, 9.2, fb, fb ? C.red : b ? C.ink : C.faint); });
          y += h; doc.line(M, y, M + cw, y, C.line, 0.5);
        });
        y += 6;
      };
      /** Each view's pre-con photo beside its close-out photo (same question id), with their evidence. */
      var pairs = function (w, title) {
        var x = w.pre, z = w.post, ids = [], name = {}, headed = false;
        [z, x].forEach(function (f) { if (f) f.items.forEach(function (it) { if (ids.indexOf(it.id) < 0 && ((x && (x.p[it.id] || []).length) || (z && (z.p[it.id] || []).length))) { ids.push(it.id); name[it.id] = it.q; } }); });
        if (!ids.length) { heading(title); doc.text(M, y + 10, 'No photos.', 9.5, false, C.faint); y += 20; return; }
        var gw = (cw - 14) / 2;
        ids.forEach(function (id) {
          var pa = ((x && x.p[id]) || []).filter(function (r) { return A.pics[r.id]; }), pb = ((z && z.p[id]) || []).filter(function (r) { return A.pics[r.id]; });
          if (!pa.length && !pb.length) return; // not on this device yet
          var rowOf = function (i) {
            var row = [pa[i], pb[i]], caps = row.map(function (r, j) { return r ? capsOf(r, (j ? 'Close-out' : 'Pre-con') + ' ' + (i + 1)) : []; });
            var hs = row.map(function (r) { if (!r) return 40; var im = A.pics[r.id]; return Math.min(gw * im.h / im.w, 230); });
            return { row: row, caps: caps, hs: hs, ph: Math.max(hs[0], hs[1]), capH: Math.max(caps[0].length, caps[1].length) * 8.2 };
          };
          var first = rowOf(0);
          need((headed ? 0 : 40) + 30 + first.ph + first.capH + 16); // the heading and the view's name stay with its first pair of photos
          if (!headed) { heading(title); headed = true; }
          y += 2; doc.text(M, y + 10, fit(name[id], 10, true, cw), 10, true, C.ink);
          doc.text(M, y + 23, 'PRE-CON', 7, true, C.faint); doc.text(M + gw + 14, y + 23, 'CLOSE-OUT', 7, true, C.faint); y += 28;
          for (var i = 0; i < Math.max(pa.length, pb.length); i++) {
            var rw = i ? rowOf(i) : first, row = rw.row, caps = rw.caps, hs = rw.hs, ph = rw.ph, capH = rw.capH;
            need(ph + capH + 16);
            row.forEach(function (r, j) {
              var px = M + j * (gw + 14);
              if (!r) { rr(doc, px, y + 4, gw, 40, 5, C.zebra, C.line, 0.6); doc.text(px + 12, y + 28, j ? 'No close-out photo of this view' : 'No pre-con photo of this view', 8.5, false, C.faint); return; }
              var im = A.pics[r.id], h2 = hs[j], w2 = h2 * im.w / im.h;
              doc.image(nm(im), px, y + 4, w2, h2); doc.rect(px, y + 4, w2, h2, null, C.line, 0.6);
              caps[j].forEach(function (t, n) { doc.text(px, y + 4 + ph + 9 + n * 8.2, fit(t, 6.3, n === 0, gw), 6.3, n === 0, n >= caps[j].length - 2 && r.sha ? C.faint : C.muted); });
            });
            y += ph + capH + 14;
          }
        });
      };
      var chgKind = function (a) { var c = chg(a); return !c ? 'plain' : bad(a) ? 'fail' : c === 'No change' ? 'pass' : 'plain'; };
      var postAdds = function (w) { var ad = D.addsFor(w, null, 'post'); if (ad.length) { heading('Close-out addenda'); ad.forEach(function (e) { addBox(e, M, cw); }); } };
      if (cmp) {
        label = lot.lp + ' · close-out comparison';
        page();
        band('CLOSE-OUT COMPARISON REPORT', 'Lot ' + lot.lp, (GC.project && GC.project.name ? GC.project.name : '') + (lot.name && lot.name !== 'Lot on ' + lot.lp ? '  ·  ' + lot.name : ''));
        var ccol = done ? '#2e9e44' : C.amber, cbg = done ? '#e7f5ea' : C.amberBg;
        var cs1 = done ? 'CLOSE-OUT COMPLETE' : 'DRAFT: CLOSE-OUT NOT COMPLETE';
        var cs2 = done ? 'Marked complete by ' + dn.by + ' · ' + stamp(dn.t) + (dn.lat != null ? ' · at ' + dn.lat.toFixed(6) + ', ' + dn.lon.toFixed(6) : '') : 'Close-out started ' + stamp(lot.coStart.t) + ' by ' + lot.coStart.by + '. Its contents may change.';
        var csl = done && A.seal ? wrap(A.seal.text.replace(/^[✓⚠]\s*/, ''), 8.5, !A.seal.ok, cw - 40) : [];
        var cbh = 50 + csl.length * 11;
        rr(doc, M, y, cw, cbh, 8, cbg); rr(doc, M + 12, y + 12, 4, cbh - 24, 2, ccol);
        doc.text(M + 28, y + 24, cs1, 15, true, ccol); doc.text(M + 28, y + 39, fit(cs2, 9, false, cw - 40), 9, false, C.ink);
        csl.forEach(function (t, n) { doc.text(M + 28, y + 52 + n * 11, t, 8.5, !A.seal.ok, A.seal.ok ? C.green : C.red); });
        y += cbh + 12;
        grid([['Lot', lot.lp], ['Description', lot.name], ['Landholders', lot.lh || 'Not entered'], ['Contact', lot.ct], ['KP', lot.ch], ['Crew', lot.crew],
          ['Pre-con complete', lot.preDone ? stamp(lot.preDone.t) + ' by ' + lot.preDone.by : 'Not marked complete'], ['Close-out started', stamp(lot.coStart.t) + ' by ' + lot.coStart.by],
          ['Reopened', (lot.reopened || []).map(function (r) { return stamp(r.t) + ' by ' + r.by + (r.stage === 'post' ? ' (close-out)' : '') + ': ' + r.why; }).join('; ')]], M, cw);
        y += 4;
        var cnt = function (v) { return as.filter(function (a) { return chg(a) === v; }).length; };
        var ct = [[as.length, 'ASSETS'], [as.filter(function (a) { return a.post && a.post.st === 'done'; }).length, 'CLOSED OUT'], [cnt('No change'), 'NO CHANGE', C.green], [cnt('Damaged'), 'DAMAGED', RED], [cnt('Not found'), 'NOT FOUND', RED],
          [cnt('Repaired') + cnt('Removed') + cnt('Replaced'), 'OTHER CHANGE'], [as.filter(function (a) { return a.late; }).length, 'NOT PRE-CON']];
        var ctw = (cw - 6 * 8) / 7; ct.forEach(function (t, k) { tile(M + k * (ctw + 8), ctw, t[0], t[1], t[0] ? t[2] : null); }); y += 58;
        if (A.map) { var cmh = cw * A.map.h / A.map.w; need(cmh + 20); doc.image(nm(A.map), M, y, cw, cmh); doc.rect(M, y, cw, cmh, null, C.line, 0.8); doc.text(M, y + cmh + 10, 'Assets by number: red damaged or not found, green closed out, purple still to close out.', 7, false, C.muted); y += cmh + 20; }
        heading('Comparison');
        var ccols = [['#', 24], ['ASSET ID', 92], ['TYPE', 92], ['PRE-CON', 82], ['CLOSE-OUT', 82], ['CHANGE', cw - 24 - 92 - 92 - 82 - 82]];
        var cth = function () { rr(doc, M, y, cw, 20, 4, C.band); var cx = M; ccols.forEach(function (c) { doc.text(cx + 6, y + 13.5, c[0], 7.2, true, '#ffffff'); cx += c[1]; }); y += 22; };
        if (!as.length) { doc.text(M, y + 10, 'No assets recorded on this lot.', 9.5, false, C.faint); y += 20; } else cth();
        as.forEach(function (a, i) {
          var c1 = D.condOf(a.pre), c2 = D.condOf(a.post), cells = [String(i + 1), D.code(a, l), D.typeOf(a.ty).n, a.late ? 'Not recorded' : c1 ? D.CONDS[c1 - 1] : 'Not captured', c2 ? D.CONDS[c2 - 1] : a.post ? '' : 'To close out', chg(a) + (a.post && a.post.st !== 'done' ? ' (draft)' : '')];
          if (need(20)) cth();
          if (bad(a)) doc.rect(M, y, cw, 18, '#fde8e6'); else if (i % 2) doc.rect(M, y, cw, 18, C.zebra);
          var cx = M; cells.forEach(function (t, j) { doc.text(cx + 6, y + 12.5, fit(t, 8.5, j === 1 || (j === 5 && bad(a)), ccols[j][1] - 10), 8.5, j === 1 || (j === 5 && bad(a)), j === 5 && bad(a) ? C.red : C.ink); cx += ccols[j][1]; });
          y += 18;
        });
        if (voids.length) { y += 6; need(14); doc.text(M, y + 8, 'Void (kept in the register, not reported below):', 8, true, C.muted); y += 12; voids.forEach(function (a) { wrap(D.code(a, l) + ' · ' + D.typeOf(a.ty).n + (a.name ? ' · ' + a.name : '') + ': ' + a.void.why + ' (' + a.void.by + ', ' + stamp(a.void.t) + ')', 8, false, cw).forEach(function (t) { need(11); doc.text(M, y + 8, t, 8, false, C.muted); y += 11; }); }); }
        // the lot
        label = lot.lp + ' · the lot';
        page(); heading('The lot: ' + lot.lp);
        doc.text(M, y + 4, fit(lot.post ? lot.post.fn + ' · ' + (lot.post.st === 'done' ? 'completed ' + stamp(lot.post.t1) + ' by ' + lot.post.by : 'draft, not completed') : 'The lot close-out form is not filled in yet.', 8.5, false, cw), 8.5, false, C.muted); y += 14;
        answers(lot); pairs(lot, 'Photos: pre-con beside close-out'); postAdds(lot);
        // each asset
        as.forEach(function (a, i) {
          var t = D.typeOf(a.ty), z = a.post, sb = A.seal && A.seal.bad && A.seal.bad[a.time], pv = chg(a) || (z ? 'Close-out draft' : 'Not closed out');
          label = (i + 1) + '. ' + D.code(a, l) + ' · ' + t.n;
          page();
          doc.text(M, y + 10, fit((i + 1) + '.  ' + D.code(a, l), 17, true, cw), 17, true, C.ink);
          doc.text(M, y + 27, fit(t.n + (a.name ? ' · ' + a.name : ''), 10.5, false, cw), 10.5, false, C.muted);
          pill(doc, M + cw - pill(doc, 0, 0, pv, chgKind(a), 9, true), y + 2, pv, chgKind(a), 9);
          y += 40;
          var mp = A.spot[a.time], mw = 196, mh2 = mp ? mw * mp.h / mp.w : 0, y0 = y, pos = ll(a), c1 = D.condOf(a.pre), c2 = D.condOf(z);
          grid([['Position', pos[0]], ['GPS accuracy', a.acc != null ? '±' + Math.round(a.acc) + ' m' : 'Not recorded'], ['Grid', pos[1]], ['Lot', a.lot + (lot.name ? ' · ' + lot.name : '')], ['Landholder', D.lhOf(a, lot) || 'Not entered'],
            ['Pre-con', a.pre ? stamp(a.pre.t1 || a.pre.t0) + ' · ' + (a.pre.by || '') + (c1 ? ' · ' + D.CONDS[c1 - 1] : '') : a.late ? 'Not recorded pre-construction' : 'Not captured'],
            ['Close-out', z ? stamp(z.t1 || z.t0) + ' · ' + (z.by || '') + (c2 ? ' · ' + D.CONDS[c2 - 1] : '') + (z.st === 'done' ? '' : ' (draft)') : 'Not closed out yet'],
            ['What changed', z && z.c.change ? z.c.change : ''], ['Why not recorded at pre-con', a.late ? a.late.why : ''], ['Other observations', z && z.a.note ? z.a.note : ''],
            ['Record', sb ? (sb === 'added' ? 'Added after the close-out was locked' : 'Changed after the close-out was locked') : done && A.seal && !A.seal.none ? 'Matches its fingerprint from when the close-out was locked' : ''],
            ['Outside the lot', a.out ? 'Its position is outside the lot boundary' : ''], ['Notes', a.notes]], M, cw - (mp ? mw + 14 : 0));
          if (mp) { doc.image(nm(mp), M + cw - mw, y0, mw, mh2); doc.rect(M + cw - mw, y0, mw, mh2, null, C.line, 0.8); doc.text(M + cw - mw, y0 + mh2 + 9, 'The red dot is the asset.', 6.8, false, C.muted); }
          y = Math.max(y, y0 + mh2 + 16) + 4;
          heading('Pre-con and close-out'); answers(a);
          pairs(a, 'Photos: pre-con beside close-out');
          postAdds(a);
        });
      } else {
      // ---- the cover
      label = lot.lp + ' · pre-construction dilapidation';
      page();
      band('PRE-CONSTRUCTION DILAPIDATION REPORT', 'Lot ' + lot.lp, (GC.project && GC.project.name ? GC.project.name : '') + (lot.name && lot.name !== 'Lot on ' + lot.lp ? '  ·  ' + lot.name : ''));
      var col = done ? '#1e63d6' : C.amber, bg = done ? '#e6eefb' : C.amberBg;
      var st1 = done ? 'PRE-CON COMPLETE' : 'DRAFT: PRE-CON NOT COMPLETE';
      var st2 = done ? 'Marked complete by ' + lot.preDone.by + ' · ' + stamp(lot.preDone.t) + (lot.preDone.lat != null ? ' · at ' + lot.preDone.lat.toFixed(6) + ', ' + lot.preDone.lon.toFixed(6) : '') : 'This lot’s pre-construction record is still being captured. Its contents may change.';
      var sealL = done && A.seal ? wrap(A.seal.text.replace(/^[✓⚠]\s*/, ''), 8.5, !A.seal.ok, cw - 40) : [];
      var bh = 50 + sealL.length * 11;
      rr(doc, M, y, cw, bh, 8, bg); rr(doc, M + 12, y + 12, 4, bh - 24, 2, col);
      doc.text(M + 28, y + 24, st1, 15, true, col); doc.text(M + 28, y + 39, fit(st2, 9, false, cw - 40), 9, false, C.ink);
      sealL.forEach(function (t, n) { doc.text(M + 28, y + 52 + n * 11, t, 8.5, !A.seal.ok, A.seal.ok ? C.green : C.red); });
      y += bh + 12;
      grid([['Lot', lot.lp], ['Description', lot.name], ['Landholders', lot.lh || 'Not entered'], ['Contact', lot.ct], ['KP', lot.ch], ['Crew', lot.crew], ['Access notes', lot.notes],
        ['Reopened', (lot.reopened || []).map(function (r) { return stamp(r.t) + ' by ' + r.by + ': ' + r.why; }).join('; ')]], M, cw);
      y += 4;
      var tc = [[as.length, 'ASSETS'], [as.filter(function (a) { return a.pre && a.pre.st === 'done'; }).length, 'CAPTURED'], [voids.length, 'VOID'],
        [[lot].concat(as).reduce(function (n, w) { return n + D.photoCount(w.pre); }, 0), 'PHOTOS'], [[lot].concat(as).reduce(function (n, w) { return n + D.addsFor(w, null, 'pre').length; }, 0), 'ADDENDA']];
      var tw = (cw - 4 * 8) / 5; tc.forEach(function (t, k) { tile(M + k * (tw + 8), tw, t[0], t[1]); }); y += 58;
      if (A.map) { var mh = cw * A.map.h / A.map.w; need(mh + 20); doc.image(nm(A.map), M, y, cw, mh); doc.rect(M, y, cw, mh, null, C.line, 0.8); doc.text(M, y + mh + 10, 'The lot, coloured by its status, and its assets by number (as listed below).', 7, false, C.muted); y += mh + 20; }
      // the asset list
      heading('Assets');
      var cols = [['#', 24], ['ASSET ID', 92], ['TYPE', 96], ['NAME', cw - 24 - 92 - 96 - 82 - 40 - 46], ['CONDITION', 82], ['PHOTOS', 40], ['ADDENDA', 46]];
      var th = function () { rr(doc, M, y, cw, 20, 4, C.band); var cx = M; cols.forEach(function (c) { doc.text(cx + 6, y + 13.5, c[0], 7.2, true, '#ffffff'); cx += c[1]; }); y += 22; };
      if (!as.length) { doc.text(M, y + 10, 'No assets recorded on this lot.', 9.5, false, C.faint); y += 20; } else th();
      as.forEach(function (a, i) {
        var c = D.condOf(a.pre), cells = [String(i + 1), D.code(a, l), D.typeOf(a.ty).n, a.name || '', c ? D.CONDS[c - 1] : (a.pre ? '' : 'Not captured'), String(D.photoCount(a.pre)), String(D.addsFor(a, null, 'pre').length || '')];
        if (need(20)) th();
        if (i % 2) doc.rect(M, y, cw, 18, C.zebra);
        var cx = M; cells.forEach(function (t, j) { doc.text(cx + 6, y + 12.5, fit(t, 8.5, j === 1, cols[j][1] - 10), 8.5, j === 1, j === 4 && c && c <= 2 ? C.red : C.ink); cx += cols[j][1]; });
        y += 18;
      });
      if (voids.length) { y += 6; need(14); doc.text(M, y + 8, 'Void (kept in the register, not reported below):', 8, true, C.muted); y += 12; voids.forEach(function (a) { wrap(D.code(a, l) + ' · ' + D.typeOf(a.ty).n + (a.name ? ' · ' + a.name : '') + ': ' + a.void.why + ' (' + a.void.by + ', ' + stamp(a.void.t) + ')', 8, false, cw).forEach(function (t) { need(11); doc.text(M, y + 8, t, 8, false, C.muted); y += 11; }); }); }

      // ---- the lot form
      label = lot.lp + ' · the lot';
      page(); heading('The lot: ' + lot.lp); form(lot);

      // ---- each asset
      as.forEach(function (a, i) {
        var t = D.typeOf(a.ty), x = a.pre, c = D.condOf(x), sealBad = A.seal && A.seal.bad && A.seal.bad[a.time];
        label = (i + 1) + '. ' + D.code(a, l) + ' · ' + t.n;
        page();
        doc.text(M, y + 10, fit((i + 1) + '.  ' + D.code(a, l), 17, true, cw), 17, true, C.ink);
        doc.text(M, y + 27, fit(t.n + (a.name ? ' · ' + a.name : ''), 10.5, false, cw), 10.5, false, C.muted);
        if (c) pill(doc, M + cw - pill(doc, 0, 0, 'Condition ' + D.CONDS[c - 1], c <= 2 ? 'fail' : c >= 4 ? 'pass' : 'plain', 9, true), y + 2, 'Condition ' + D.CONDS[c - 1], c <= 2 ? 'fail' : c >= 4 ? 'pass' : 'plain', 9);
        y += 40;
        var mp = A.spot[a.time], mw = 196, mh2 = mp ? mw * mp.h / mp.w : 0, y0 = y, pos = ll(a);
        var len = a.geom ? (a.geom.type === 'Polygon' ? GC.fmtArea(Math.abs(Geo.ringArea(a.geom.coordinates[0]))) : GC.fmtDist(Geo.pathLength(a.geom.coordinates))) : '';
        grid([['Position', pos[0]], ['GPS accuracy', a.acc != null ? '±' + Math.round(a.acc) + ' m' : 'Not recorded'], ['Grid', pos[1]], [a.geom ? (a.geom.type === 'Polygon' ? 'Area' : 'Length') : '', len],
          ['Captured', (a.by || '') + ' · ' + stamp(a.taken || a.time)], ['Lot', a.lot + (lot.name ? ' · ' + lot.name : '')], ['Landholder', D.lhOf(a, lot) || 'Not entered'], ['Inspector', x ? x.by : ''], ['Photos', String(D.photoCount(x))],
          ['Record', sealBad ? (sealBad === 'added' ? 'Added after the lot was locked' : 'Changed after the lot was locked') : done && A.seal && !A.seal.none ? 'Matches its fingerprint from when the lot was locked' : ''],
          ['Imported from', a.src], ['Outside the lot', a.out ? 'Its position is outside the lot boundary' : ''], ['Notes', a.notes]], M, cw - (mp ? mw + 14 : 0));
        if (mp) { doc.image(nm(mp), M + cw - mw, y0, mw, mh2); doc.rect(M + cw - mw, y0, mw, mh2, null, C.line, 0.8); doc.text(M + cw - mw, y0 + mh2 + 9, 'The red dot is the asset.', 6.8, false, C.muted); }
        y = Math.max(y, y0 + mh2 + 16) + 4;
        heading('Pre-construction form'); form(a);
      });
      }

      // footers
      pages.forEach(function (pg, k) {
        doc.p = pg.p; doc.line(M, H - 32, W - M, H - 32, C.line, 0.6);
        var right = 'Made ' + stamp(made) + ' by ' + who + '  ·  Page ' + (k + 1) + ' of ' + pages.length, rw = P.textWidth(right, 7.2);
        doc.text(M, H - 20, fit((GC.project && GC.project.name ? GC.project.name + ' · ' : '') + pg.label, 7.2, false, cw - rw - 16), 7.2, false, C.muted);
        doc.text(W - M - rw, H - 20, right, 7.2, false, C.muted);
      });
      GC.busy(null);
      var out = { blob: doc.blob((cmp ? 'Close-out comparison · ' : 'Pre-construction dilapidation · ') + lot.lp), name: ('Dilapidation ' + lot.lp + (cmp ? ' close-out comparison ' : ' pre-construction ') + ilib.day(done ? dn.t : made) + (done ? '' : ' DRAFT')).replace(/[\\/:*?"<>|]+/g, ' ') + '.pdf' };
      if (keep) return out;
      GC.saveBlob(out.blob, out.name);
    }).catch(function (e) { GC.busy(null); if (keep) throw e; GC.toast('Could not make the report: ' + e.message, 'err'); });
  }

  // ---------- everything for one lot, as a zip ----------
  /** The lot's reports, its Excel, every original photo (a folder per asset, the file exactly as stored, so its SHA-256 matches
      the fingerprint in the reports), Photos.csv, Assets.csv and a README. keep: resolve { blob, name, missing } instead of saving. */
  function zip(lp, keep) {
    var D = GC.dilap.lib, l = GC.dilap.layer(false), lot = l && D.lots(l).filter(function (x) { return x.lp === lp; })[0];
    if (!lot || !global.JSZip) { GC.toast('Nothing to export for that lot yet.', 'warn'); return Promise.resolve(); }
    var made = Date.now(), day = GC.insp.lib.day(made), root = ('Dilapidation ' + lp + ' ' + day).replace(/[\\/:*?"<>|]+/g, ' ') + '/', z = new global.JSZip(), parts = [];
    var all = D.assetsOf(lot, l).sort(function (a, b) { return (a.no || 0) - (b.no || 0) || a.time - b.time; }), as = all.filter(function (a) { return !a.void; });
    var add = function (o, what) { if (o && o.blob) { z.file(root + o.name, o.blob); parts.push([o.name, what]); } };
    var clean = function (t) { return String(t || '').replace(/[\\/:*?"<>|\u0000-\u001f]+/g, '-').replace(/\s+/g, ' ').trim().slice(0, 80); };
    // every photo of the lot and its assets: [record, folder, stage, question, ref]
    var list = [], seen = {};
    [lot].concat(as).forEach(function (w) {
      var isLot = w.k === 'lot', dir = 'Photos/' + clean(isLot ? lp + ' (the lot)' : D.code(w, l) + ' ' + D.typeOf(w.ty).n + (w.name ? ' ' + w.name : '')) + '/', rec = isLot ? lp : D.code(w, l);
      ['pre', 'post'].forEach(function (sg) {
        var x = w[sg]; if (!x) return;
        x.items.forEach(function (it) { var refs = x.p[it.id] || []; refs.forEach(function (r, i) { list.push({ rec: rec, type: isLot ? 'Lot' : D.typeOf(w.ty).n, dir: dir, stage: D.STAGE_N[sg], q: it.q, r: r, i: i, n: refs.length }); }); });
      });
      D.addsFor(w).forEach(function (e) { (e.ph || []).forEach(function (r, i) { list.push({ rec: rec, type: isLot ? 'Lot' : D.typeOf(w.ty).n, dir: dir, stage: D.STAGE_N[e.stage || 'pre'] + ' addendum ' + GC.insp.lib.day(e.t), q: e.qn, r: r, i: i, n: e.ph.length }); }); });
    });
    var missing = 0;
    GC.busy('Making the zip for ' + lp + '…');
    return pdf(lp, true).then(function (o) { add(o, 'The pre-construction report: the lot, each asset with its answers, addenda and photos with their time, position, bearing and fingerprint.'); })
      .then(function () { return lot.coStart ? compare(lp, true).then(function (o) { add(o, 'The close-out comparison report: each asset at pre-con and at close-out, side by side, and the change recorded.'); }) : null; })
      .then(function () { return GC.dilap.xlsx(D.assetsOf(lot, l), [lot], lp, true).then(function (o) { add(o, 'The Excel workbook of the lot: a sheet per form, the comparison, failed items and addenda.'); }); })
      .then(function () {
        GC.busy('Packing ' + list.length + ' photo' + (list.length === 1 ? '' : 's') + '…');
        return list.reduce(function (ch, p) {
          return ch.then(function () {
            var nm = p.dir + GC.photos.fileName(clean(p.stage + ' - ' + p.q), p.i, p.n), k = 2; while (seen[nm]) nm = nm.replace(/( \(\d+\))?\.jpg$/, ' (' + (k++) + ').jpg'); seen[nm] = 1; p.file = nm;
            return GC.photos.blob(p.r.id).then(function (b) { if (b) { z.file(root + nm, b, { compression: 'STORE' }); p.ok = true; } else missing++; }, function () { missing++; });
          });
        }, Promise.resolve());
      })
      .then(function () {
        var csv = D.csvText([['File', 'Record', 'Type', 'Stage', 'Question', 'Taken', 'Latitude', 'Longitude', 'GPS accuracy (m)', 'Facing (degrees)', 'Taken with', 'Taken by', 'SHA-256', 'In this zip']].concat(list.map(function (p) {
          var r = p.r, at = r.at || {};
          return [p.file, p.rec, p.type, p.stage, p.q, D.when(r.t), at.lat, at.lon, at.acc != null ? Math.round(at.acc * 10) / 10 : '', r.brg, r.src === 'lib' ? 'Photo library (imported)' : r.src === 'cam' ? 'Camera' : '', r.by, r.sha || '', p.ok ? 'Yes' : 'No: not on the device that made this zip'];
        })));
        z.file(root + 'Photos.csv', csv); z.file(root + 'Assets.csv', D.assetsCsv(all, l));
        var nl = '\r\n', txt = 'Dilapidation record of lot ' + lp + (lot.name && lot.name !== 'Lot on ' + lp ? ' (' + lot.name + ')' : '') + (GC.project && GC.project.name ? ' — ' + GC.project.name : '') + nl +
          'Made ' + D.when(made) + ' by ' + D.me() + ' with GeoCanvas. Status: ' + D.LOT_ST[D.lotStage(lot, l)].n + '.' + nl + nl +
          parts.map(function (p) { return p[0] + nl + '    ' + p[1]; }).join(nl) + nl +
          'Photos/' + nl + '    Every original photo, a folder per asset (and one for the lot), named by stage and question.' + nl +
          'Photos.csv' + nl + '    Every photo: what it shows, when and where it was taken, which way the camera faced, who took it, and its SHA-256 fingerprint.' + nl +
          'Assets.csv' + nl + '    Every asset of the lot: its condition at pre-con and at close-out, and the change.' + nl + nl +
          'Checking that a photo has not been altered since it was taken: compute its SHA-256 and compare it with Photos.csv and the reports.' + nl +
          '    Windows:  certutil -hashfile "photo.jpg" SHA256' + nl + '    macOS:    shasum -a 256 "photo.jpg"' + nl + '    Linux:    sha256sum "photo.jpg"' + nl +
          (missing ? nl + missing + ' photo' + (missing === 1 ? ' was' : 's were') + ' not on the device that made this zip (not synced to it yet); Photos.csv lists ' + (missing === 1 ? 'it' : 'them') + '.' + nl : '');
        z.file(root + 'README.txt', txt);
        return z.generateAsync({ type: 'blob', compression: 'DEFLATE' });
      })
      .then(function (b) {
        GC.busy(null);
        var out = { blob: b, name: root.slice(0, -1) + '.zip', missing: missing, photos: list.length };
        if (keep) return out;
        GC.saveBlob(b, out.name);
        if (missing) GC.toast(missing + ' photo' + (missing === 1 ? ' is' : 's are') + ' not on this device yet, so not in the zip (listed in Photos.csv). Sync, then make it again.', 'warn', 9000);
      }, function (e) { GC.busy(null); if (keep) throw e; GC.toast('Could not make the zip: ' + e.message, 'err'); });
  }

  // ---------- the weekly progress report ----------
  /** Lots at each status, along the alignment, on a map; assets; the last 7 days; and a row per lot. */
  function progress(keep) {
    var D = GC.dilap.lib, l = GC.dilap.layer(false), P = GC.pdf, K = GC.inspReport && GC.inspReport._;
    if (!l || !P || !K) { GC.toast('No dilapidation record yet.', 'warn'); return Promise.resolve(); }
    var C = K.C, rr = K.rr, fit = K.fit, stamp = K.stamp, S = D.progressOf(l), made = S.from, who = D.me(), keys = Object.keys(D.LOT_ST), RED = '#d93025';
    var A = { logo: null, map: null };
    GC.busy('Making the progress report…');
    var b = null; S.lots.forEach(function (x) { var bb = bounds(x.geom); if (bb) b = b ? b.extend(bb) : bb; });
    return Promise.resolve(P.logo ? P.logo().then(function (lg) { A.logo = lg; }, noop) : null)
      .then(function () { return mapOf(b, [], 1046, 440).then(function (m) { A.map = m; }); }).then(function () {
        var doc = new P.Doc(), W = doc.W0, H = doc.H0, M = 36, cw = W - 2 * M, BOT = H - 46, y = 0, pages = [];
        var nm = function (a) { if (!a._n) a._n = doc.jpeg(a.bytes, a.w, a.h); return a._n; };
        var page = function () { doc.page(); pages.push(doc.p); y = M; };
        var need = function (h) { if (y + h > BOT) { page(); return true; } return false; };
        var heading = function (t) { need(44); y += 6; doc.text(M, y + 12, t, 12.5, true, C.ink); doc.rect(M, y + 18, 28, 2.2, C.stripe); y += 30; };
        var tiles = function (list) {
          var tw = (cw - (list.length - 1) * 8) / list.length;
          list.forEach(function (t, k) {
            var x = M + k * (tw + 8), s2 = String(t[0]), sz = 16; rr(doc, x, y, tw, 60, 6, '#ffffff', C.line, 0.6);
            if (t[3]) doc.rect(x, y, tw, 3, t[3]);
            doc.text(x + (tw - P.textWidth(s2, sz, true)) / 2, y + 24, s2, sz, true, t[3] && t[0] ? t[3] : C.ink);
            P.wrap(t[1], 6.4, true, tw - 8).slice(0, 2).forEach(function (lab, n) { lab = fit(lab, 6.4, true, tw - 6); doc.text(x + (tw - P.textWidth(lab, 6.4, true)) / 2, y + 35 + n * 8, lab, 6.4, true, C.muted); });
            if (t[2] != null) doc.text(x + (tw - P.textWidth(t[2], 7.5, false)) / 2, y + 54, t[2], 7.5, false, C.faint);
          });
          y += 70;
        };
        page();
        doc.rect(0, 0, W, 92, C.band); doc.rect(0, 92, W, 3, C.stripe);
        var lw = 0, lh = 0;
        if (A.logo) { lh = 36; lw = lh * A.logo.w / A.logo.h; if (lw > 120) { lw = 120; lh = lw * A.logo.h / A.logo.w; } rr(doc, W - M - lw - 14, 46 - lh / 2 - 7, lw + 14, lh + 14, 6, '#ffffff'); doc.image(nm(A.logo), W - M - lw - 7, 46 - lh / 2, lw, lh); }
        var tw0 = cw - (lw ? lw + 30 : 0);
        doc.text(M, 30, 'DILAPIDATION PROGRESS', 8, true, '#9fd6c2'); doc.text(M, 56, fit(GC.project && GC.project.name ? GC.project.name : 'Dilapidation', 20, true, tw0), 20, true, '#ffffff');
        doc.text(M, 76, fit('As at ' + stamp(made) + ' · ' + S.n + ' lot' + (S.n === 1 ? '' : 's') + ', ' + S.assets + ' asset' + (S.assets === 1 ? '' : 's'), 9, false, tw0), 9, false, '#cfe9df');
        y = 115;
        heading('Lots by status');
        tiles([[S.n, 'LOTS']].concat(keys.map(function (k) { return [S.by[k], D.LOT_ST[k].n.toUpperCase(), S.pct(k) + '%', D.LOT_ST[k].c]; })));
        if (S.n) { var bx = M; keys.forEach(function (k) { if (!S.by[k]) return; var w2 = cw * S.by[k] / S.n; doc.rect(bx, y, w2, 12, D.LOT_ST[k].c); bx += w2; }); y += 22; }
        // along the alignment: per pipeline, a cell per lot in KP order
        heading('Along the alignment');
        var groups = D.byPipe(S.lots), most = Math.max.apply(null, [1].concat(groups.map(function (g) { return g.lots.length; })));
        var cell = Math.max(8, Math.min(36, cw / most)), per = Math.floor(cw / cell);
        groups.forEach(function (g) {
          if (g.pipe || g.from) { need(34); doc.text(M, y + 8, fit([g.pipe + (g.name ? ' · ' + g.name : ''), g.from ? g.from + ' to ' + g.to : ''].filter(Boolean).join('   '), 7.6, true, cw), 7.6, true, C.ink); y += 13; }
          g.lots.forEach(function (x, i) { if (i && i % per === 0) y += 20; need(20); var cx = M + (i % per) * cell; doc.rect(cx, y, cell - 1.5, 16, D.LOT_ST[S.stage[x.lp]].c); });
          y += 22;
        });
        doc.text(M, y + 2, fit('Each pipeline’s lots in KP order, coloured by their status as above.', 7, false, cw), 7, false, C.muted); y += 14;
        if (A.map) { var mh = cw * A.map.h / A.map.w; need(mh + 20); doc.image(nm(A.map), M, y, cw, mh); doc.rect(M, y, cw, mh, null, C.line, 0.8); doc.text(M, y + mh + 10, 'The lots on the map.', 7, false, C.muted); y += mh + 20; }
        heading('Assets');
        tiles([[S.assets, 'ASSETS'], [S.captured, 'CAPTURED PRE-CON'], [S.closed, 'CLOSED OUT'], [S.damaged, 'DAMAGED', null, RED], [S.notFound, 'NOT FOUND', null, RED], [S.late, 'NOT PRE-CON']]);
        need(44 + 4 * 16); heading('In the last 7 days');
        var wk = S.week, names = function (ls) { return ls.map(function (x) { return x.lp; }).join(', '); };
        [[wk.pre.length + ' lot' + (wk.pre.length === 1 ? '' : 's') + ' pre-con complete', names(wk.pre)], [wk.started.length + ' close-out' + (wk.started.length === 1 ? '' : 's') + ' started', names(wk.started)],
          [wk.post.length + ' lot' + (wk.post.length === 1 ? '' : 's') + ' close-out complete', names(wk.post)], [wk.captured + ' asset' + (wk.captured === 1 ? '' : 's') + ' captured, ' + wk.closed + ' closed out', '']].forEach(function (r) {
          var lines = P.wrap(r[0] + (r[1] ? ': ' + r[1] : ''), 9.5, false, cw - 14); need(lines.length * 12 + 4);
          doc.rect(M, y + 3, 4, 4, C.stripe); lines.forEach(function (t, n) { doc.text(M + 12, y + 9 + n * 12, t, 9.5, false, C.ink); }); y += lines.length * 12 + 4;
        });
        // every lot
        heading('Lots');
        var cols = [['LOT', 54], ['LANDHOLDERS', 66], ['KP', 82], ['STATUS', 76], ['ASSETS', 30], ['CAPTURED', 46], ['CLOSED', 34], ['DMG / NF', 34], ['PRE-CON', 46], ['CLOSE-OUT', cw - 468]];
        var th = function () { rr(doc, M, y, cw, 18, 4, C.band); var cx = M; cols.forEach(function (c) { doc.text(cx + 4, y + 12, fit(c[0], 6.4, true, c[1] - 6), 6.4, true, '#ffffff'); cx += c[1]; }); y += 20; };
        var dd = function (t) { if (!t) return ''; var d = new Date(t), p2 = function (n) { return (n < 10 ? '0' : '') + n; }; return p2(d.getDate()) + '/' + p2(d.getMonth() + 1) + '/' + String(d.getFullYear()).slice(2); };
        need(40); th();
        S.lots.forEach(function (x, i) {
          var as = D.assetsOf(x, l).filter(function (a) { return !a.void; }), dm = as.filter(D.isBad).length, s2 = S.stage[x.lp];
          var cells = [x.lp, x.lh || '', x.ch || '', D.LOT_ST[s2].n, String(as.length), String(as.filter(function (a) { return a.pre && a.pre.st === 'done'; }).length), x.coStart ? String(as.filter(function (a) { return a.post && a.post.st === 'done'; }).length) : '', x.coStart ? String(dm) : '', dd(x.preDone && x.preDone.t), dd(x.postDone && x.postDone.t)];
          if (need(17)) th();
          if (i % 2) doc.rect(M, y, cw, 16, C.zebra);
          var cx = M; cells.forEach(function (t, j) { doc.text(cx + 4, y + 11, fit(t, 7.6, j === 0, cols[j][1] - 6), 7.6, j === 0, j === 3 ? D.LOT_ST[s2].c : j === 7 && dm ? RED : C.ink); cx += cols[j][1]; });
          y += 16;
        });
        pages.forEach(function (pg, k) {
          doc.p = pg; doc.line(M, H - 32, W - M, H - 32, C.line, 0.6);
          var right = 'Made ' + stamp(made) + ' by ' + who + '  ·  Page ' + (k + 1) + ' of ' + pages.length, rw = P.textWidth(right, 7.2);
          doc.text(M, H - 20, fit((GC.project && GC.project.name ? GC.project.name + ' · ' : '') + 'Dilapidation progress', 7.2, false, cw - rw - 16), 7.2, false, C.muted);
          doc.text(W - M - rw, H - 20, right, 7.2, false, C.muted);
        });
        GC.busy(null);
        var out = { blob: doc.blob('Dilapidation progress'), name: ('Dilapidation progress ' + GC.insp.lib.day(made)) + '.pdf' };
        if (keep) return out;
        GC.saveBlob(out.blob, out.name);
      }).catch(function (e) { GC.busy(null); if (keep) throw e; GC.toast('Could not make the report: ' + e.message, 'err'); });
  }

  GC.dilapReport = { pdf: pdf, compare: compare, zip: zip, progress: progress };
})(window);
