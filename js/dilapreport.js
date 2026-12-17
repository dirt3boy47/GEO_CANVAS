/* GeoCanvas web — the pre-construction dilapidation report of one lot (PDF), from Dilapidation (js/dilap.js).
   Cover: the lot, its landholder, who marked the pre-con complete (when and where), whether its records still match the
   fingerprints taken then (the seal), the lot map with every asset numbered, and the asset list. Then the lot form, then
   every asset on its own page: its details and location map, each question with its answer, any addenda beside it, and
   its photos, each captioned with when and where it was taken, which way the camera faced, who took it and its SHA-256
   fingerprint, so anyone can re-check a photo against the report. Drawn with GC.pdf (js/report.js) and the inspection
   report's helpers (js/inspreport.js). */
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
    var crs = L.CRS.EPSG3857, W = 1046, H = 650, b = bounds(lot.geom);
    pins.forEach(function (p) { b = b ? b.extend([p.lat, p.lon]) : L.latLngBounds([p.lat, p.lon], [p.lat, p.lon]); });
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
  function pdf(lp) {
    var D = GC.dilap.lib, l = GC.dilap.layer(false), lot = l && D.lots(l).filter(function (x) { return x.lp === lp; })[0];
    var P = GC.pdf, K = GC.inspReport && GC.inspReport._;
    if (!lot || !P || !K) { GC.toast('Nothing to report for that lot yet.', 'warn'); return Promise.resolve(); }
    var C = K.C, rr = K.rr, fit = K.fit, pill = K.pill, stamp = K.stamp, ilib = GC.insp.lib;
    var all = D.assetsOf(lot, l).sort(function (a, b) { return (a.no || 0) - (b.no || 0) || a.time - b.time; });
    var as = all.filter(function (a) { return !a.void; }), voids = all.filter(function (a) { return a.void; });
    var who = D.me(), made = Date.now(), done = !!lot.preDone;
    var A = { pics: {}, spot: {}, map: null, logo: null, seal: null };
    GC.busy('Making the report…');
    var jobs = [function () { return P.logo ? P.logo().then(function (lg) { A.logo = lg; }, noop) : null; },
      function () { return D.sealCheck(lot, l).then(function (r) { A.seal = r; }, noop); },
      function () { return lotMap(lot, as.map(function (a, i) { return { lat: a.lat, lon: a.lon, n: i + 1, c: '#6d4c41' }; })).then(function (m) { A.map = m; }); }];
    var photos = function (refs) { refs.forEach(function (r) { if (r && r.id && !(r.id in A.pics)) { A.pics[r.id] = null; jobs.push(function () { return K.photoJpeg(r, 1000).then(function (j) { A.pics[r.id] = j; }); }); } }); };
    [lot].concat(as).forEach(function (w) { photos(refsOf(w.pre)); (w.adds || []).forEach(function (e) { photos(e.ph || []); }); });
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
      // photos: three to a row, each captioned with its evidence
      var photoRows = function (refs, x0, gw) {
        refs = refs.filter(function (r) { return A.pics[r.id]; }); if (!refs.length) return;
        var pw = (gw - 2 * 10) / 3;
        for (var i = 0; i < refs.length; i += 3) {
          var row = refs.slice(i, i + 3), caps = row.map(function (r) {
            var c = ['Photo ' + (i + row.indexOf(r) + 1) + (r.t ? ' · ' + stamp(r.t) : '')];
            if (r.at) c.push(r.at.lat.toFixed(6) + ', ' + r.at.lon.toFixed(6) + (r.at.acc != null ? ' ±' + Math.round(r.at.acc) + ' m' : '') + (r.brg != null ? ' · facing ' + Math.round(r.brg) + '°' : ''));
            else if (r.brg != null) c.push('Facing ' + Math.round(r.brg) + '°');
            c.push((r.src === 'lib' ? 'Imported from the library' : r.src === 'cam' ? 'Camera' : 'Added') + (r.by ? ' · ' + r.by : ''));
            if (r.sha) { c.push('SHA-256 ' + r.sha.slice(0, 32)); c.push(r.sha.slice(32)); } else c.push('No fingerprint');
            return c;
          });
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
        var lines = wrap('ADDENDUM · ' + stamp(e.t) + ' · ' + e.by, 7.5, true, wd - 20).concat(wrap(e.qn + (e.was ? ': recorded ' + e.was : '') + ' » ' + (e.now || ((e.ph || []).length + ' photo' + ((e.ph || []).length === 1 ? '' : 's'))), 9, true, wd - 20)).concat(wrap('Why: ' + e.why, 8.5, false, wd - 20));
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
          D.addsFor(w, it.id).forEach(function (e) { y += 2; addBox(e, c2, cw - 16); });
        });
        var other = (w.adds || []).filter(function (e) { return !x.items.some(function (it) { return it.id === e.q; }); });
        if (other.length) { heading('Other addenda'); other.forEach(function (e) { addBox(e, M, cw); }); }
      };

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
      grid([['Lot on plan', lot.lp], ['Tenure', lot.tenure], ['Landholder', lot.lh || 'Not entered'], ['Contact', lot.ct], ['Chainage', lot.ch], ['Area', lot.area ? GC.fmtArea(lot.area) : ''], ['Access notes', lot.notes],
        ['Reopened', (lot.reopened || []).map(function (r) { return stamp(r.t) + ' by ' + r.by + ': ' + r.why; }).join('; ')]], M, cw);
      y += 4;
      var tc = [[as.length, 'ASSETS'], [as.filter(function (a) { return a.pre && a.pre.st === 'done'; }).length, 'CAPTURED'], [voids.length, 'VOID'],
        [[lot].concat(as).reduce(function (n, w) { return n + D.photoCount(w.pre); }, 0), 'PHOTOS'], [[lot].concat(as).reduce(function (n, w) { return n + (w.adds || []).length; }, 0), 'ADDENDA']];
      var tw = (cw - 4 * 8) / 5; tc.forEach(function (t, k) { tile(M + k * (tw + 8), tw, t[0], t[1]); }); y += 58;
      if (A.map) { var mh = cw * A.map.h / A.map.w; need(mh + 20); doc.image(nm(A.map), M, y, cw, mh); doc.rect(M, y, cw, mh, null, C.line, 0.8); doc.text(M, y + mh + 10, 'The lot, coloured by its status, and its assets by number (as listed below).', 7, false, C.muted); y += mh + 20; }
      // the asset list
      heading('Assets');
      var cols = [['#', 24], ['ASSET ID', 92], ['TYPE', 96], ['NAME', cw - 24 - 92 - 96 - 82 - 40 - 46], ['CONDITION', 82], ['PHOTOS', 40], ['ADDENDA', 46]];
      var th = function () { rr(doc, M, y, cw, 20, 4, C.band); var cx = M; cols.forEach(function (c) { doc.text(cx + 6, y + 13.5, c[0], 7.2, true, '#ffffff'); cx += c[1]; }); y += 22; };
      if (!as.length) { doc.text(M, y + 10, 'No assets recorded on this lot.', 9.5, false, C.faint); y += 20; } else th();
      as.forEach(function (a, i) {
        var c = D.condOf(a.pre), cells = [String(i + 1), D.code(a, l), D.typeOf(a.ty).n, a.name || '', c ? D.CONDS[c - 1] : (a.pre ? '' : 'Not captured'), String(D.photoCount(a.pre)), String((a.adds || []).length || '')];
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
          ['Captured', (a.by || '') + ' · ' + stamp(a.taken || a.time)], ['Lot', a.lot + (lot.lh ? ' · ' + lot.lh : '')], ['Inspector', x ? x.by : ''], ['Photos', String(D.photoCount(x))],
          ['Record', sealBad ? (sealBad === 'added' ? 'Added after the lot was locked' : 'Changed after the lot was locked') : done && A.seal && !A.seal.none ? 'Matches its fingerprint from when the lot was locked' : ''],
          ['Imported from', a.src], ['Outside the lot', a.out ? 'Its position is outside the lot boundary' : ''], ['Notes', a.notes]], M, cw - (mp ? mw + 14 : 0));
        if (mp) { doc.image(nm(mp), M + cw - mw, y0, mw, mh2); doc.rect(M + cw - mw, y0, mw, mh2, null, C.line, 0.8); doc.text(M + cw - mw, y0 + mh2 + 9, 'The red dot is the asset.', 6.8, false, C.muted); }
        y = Math.max(y, y0 + mh2 + 16) + 4;
        heading('Pre-construction form'); form(a);
      });

      // footers
      pages.forEach(function (pg, k) {
        doc.p = pg.p; doc.line(M, H - 32, W - M, H - 32, C.line, 0.6);
        var right = 'Made ' + stamp(made) + ' by ' + who + '  ·  Page ' + (k + 1) + ' of ' + pages.length, rw = P.textWidth(right, 7.2);
        doc.text(M, H - 20, fit((GC.project && GC.project.name ? GC.project.name + ' · ' : '') + pg.label, 7.2, false, cw - rw - 16), 7.2, false, C.muted);
        doc.text(W - M - rw, H - 20, right, 7.2, false, C.muted);
      });
      GC.busy(null);
      GC.saveBlob(doc.blob('Pre-construction dilapidation · ' + lot.lp), ('Dilapidation ' + lot.lp + ' pre-construction ' + ilib.day(done ? lot.preDone.t : made) + (done ? '' : ' DRAFT')).replace(/[\\/:*?"<>|]+/g, ' ') + '.pdf');
    }).catch(function (e) { GC.busy(null); GC.toast('Could not make the report: ' + e.message, 'err'); });
  }

  GC.dilapReport = { pdf: pdf };
})(window);
