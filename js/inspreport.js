/* GeoCanvas web — Inspection reports (js/inspect.js holds the forms and the filling in).
   • The inspection PDF (A4): a header band with the logo, the result (PASS / FAIL / DRAFT) with its counts, the details and a
     location map, the failed items first, then the checklist as a table (each answer as a coloured pill by its fail
     criteria, comments, photos, map sketches, signatures), page numbers.
   • The combined PDF of several inspections (the register's filtered list): a cover with the totals, an overview map with
     numbered pins, a summary table, every failed item across them, then each inspection in full (optional).
   • The Excel workbook (.xlsx): a Summary sheet, a sheet per form with one row per inspection and a column per question
     (the header says what fails it), coloured by Excel conditional formatting built from each question's fail criteria
     (so it stays right when a cell is changed in Excel), and a Failed items sheet with the comments. */
(function (global) {
  'use strict';
  var GC = global.GC, Geo = global.Geo;
  var C = { ink: '#1f2a24', muted: '#5c6862', faint: '#8a948e', line: '#dfe4df', band: '#0d4f3d', stripe: '#2fa37d', soft: '#f4f7f4', zebra: '#f8faf8',
    red: '#c62828', redBg: '#fdecea', redRow: '#fff5f4', green: '#1e7b3a', greenBg: '#e3f3e7', amber: '#a15c00', amberBg: '#fff3dc', grey: '#5f6368', greyBg: '#eceeec', neutral: '#eef2ef' };
  function LIB() { return GC.insp.lib; }
  function noop() {}
  function pad(n) { return (n < 10 ? '0' : '') + n; }

  // ---------- pictures ----------
  function imgJpeg(src, maxPx) {
    return GC.pdf.loadImg(src).then(function (im) {
      if (!im) return null;
      var k = Math.min(1, maxPx / Math.max(im.naturalWidth, im.naturalHeight)), cv = document.createElement('canvas');
      cv.width = Math.max(1, Math.round(im.naturalWidth * k)); cv.height = Math.max(1, Math.round(im.naturalHeight * k));
      var c = cv.getContext('2d'); c.fillStyle = '#fff'; c.fillRect(0, 0, cv.width, cv.height); c.drawImage(im, 0, 0, cv.width, cv.height);
      return GC.pdf.canvasJpeg(cv, 0.85).then(function (b) { return { bytes: b, w: cv.width, h: cv.height }; });
    });
  }
  function photoJpeg(ref, px) { return GC.photos.blob(ref.id).then(function (b) { if (!b) return null; var u = URL.createObjectURL(b); return imgJpeg(u, px).then(function (r) { URL.revokeObjectURL(u); return r; }); }, function () { return null; }); }
  /** Pictures for the report, one inspection at a time: photos, signatures, map sketches, location maps, the logo. */
  function load(rows, opt) {
    var lib = LIB(), P = GC.pdf, A = { pics: {}, sigs: [], maps: [], loc: [], logo: null, over: null };
    var one = function (r, i) {
      var x = r.w.insp, jobs = [], at = { lat: r.w.lat, lon: r.w.lon }; A.sigs[i] = {}; A.maps[i] = {};
      if (rows.length > 1) GC.busy('Making the report… ' + (i + 1) + ' of ' + rows.length);
      if (!opt.full) return Promise.resolve();
      x.items.forEach(function (it) {
        var v = x.a[it.id];
        if (opt.photos) (x.p[it.id] || []).forEach(function (ref) { if (!(ref.id in A.pics)) { A.pics[ref.id] = null; jobs.push(photoJpeg(ref, opt.px).then(function (j) { A.pics[ref.id] = j; })); } });
        if (it.t === 'sig' && v) jobs.push(imgJpeg(v, 600).then(function (j) { if (j) A.sigs[i][it.id] = j; }));
        if (it.t === 'map' && v && v.s && v.s.length) jobs.push(lib.sketchCanvas(v, at, 1000, 625, { layers: true }).then(function (cv) { return P.canvasJpeg(cv, 0.86); }).then(function (b) { A.maps[i][it.id] = { bytes: b, w: 1000, h: 625 }; }).catch(noop));
      });
      if (opt.loc) jobs.push(lib.sketchCanvas({ c: [r.w.lon, r.w.lat], z: 17, vw: 300, vh: 220, s: [] }, at, 600, 440, { layers: true, d: 2.2 }).then(function (cv) { return cv.tiles ? P.canvasJpeg(cv, 0.85).then(function (b) { A.loc[i] = { bytes: b, w: 600, h: 440 }; }) : null; }).catch(noop));
      return Promise.all(jobs);
    };
    var chain = (P.logo ? P.logo().then(function (lg) { A.logo = lg; }, noop) : Promise.resolve());
    if (opt.over) chain = chain.then(function () { return overview(rows).then(function (o) { A.over = o; }, noop); });
    rows.forEach(function (r, i) { chain = chain.then(function () { return one(r, i); }); });
    return chain.then(function () { return A; });
  }
  /** The overview map of several inspections: numbered pins coloured by result. */
  function overview(rows) {
    var crs = L.CRS.EPSG3857, b = null, W = 1046, H = 560;
    rows.forEach(function (r) { b = b ? b.extend([r.w.lat, r.w.lon]) : L.latLngBounds([r.w.lat, r.w.lon], [r.w.lat, r.w.lon]); });
    if (!b) return Promise.resolve(null);
    var z = 18; for (; z > 3; z--) { var a = crs.latLngToPoint(b.getNorthWest(), z), c = crs.latLngToPoint(b.getSouthEast(), z); if (c.x - a.x <= W - 120 && c.y - a.y <= H - 120) break; }
    var mid = b.getCenter(), lib = GC.insp.lib;
    var pins = rows.map(function (r, i) { return { lat: r.w.lat, lon: r.w.lon, n: i + 1, c: lib.status(r.w.insp).c }; });
    return lib.sketchCanvas({ c: [mid.lng, mid.lat], z: z, vw: W, vh: H, s: [] }, null, W, H, { layers: true, pins: pins }).then(function (cv) {
      return GC.pdf.canvasJpeg(cv, 0.86).then(function (bytes) { return { bytes: bytes, w: W, h: H, tiles: cv.tiles }; });
    });
  }

  // ---------- drawing helpers on GC.pdf.Doc ----------
  function rgb(hex) { var n = parseInt(hex.replace('#', ''), 16); return [(n >> 16 & 255) / 255, (n >> 8 & 255) / 255, (n & 255) / 255].map(function (v) { return v.toFixed(3); }).join(' '); }
  function f2(v) { return v.toFixed(2); }
  /** A rounded rectangle; y is the top edge (page coordinates from the top). */
  function rr(doc, x, y, w, h, r, fill, stroke, lw) {
    r = Math.max(0, Math.min(r, w / 2, h / 2)); var X = x, Y = doc.H - y - h, k = 0.5523 * r;
    var d = [f2(X + r) + ' ' + f2(Y) + ' m', f2(X + w - r) + ' ' + f2(Y) + ' l', f2(X + w - r + k) + ' ' + f2(Y) + ' ' + f2(X + w) + ' ' + f2(Y + r - k) + ' ' + f2(X + w) + ' ' + f2(Y + r) + ' c',
      f2(X + w) + ' ' + f2(Y + h - r) + ' l', f2(X + w) + ' ' + f2(Y + h - r + k) + ' ' + f2(X + w - r + k) + ' ' + f2(Y + h) + ' ' + f2(X + w - r) + ' ' + f2(Y + h) + ' c',
      f2(X + r) + ' ' + f2(Y + h) + ' l', f2(X + r - k) + ' ' + f2(Y + h) + ' ' + f2(X) + ' ' + f2(Y + h - r + k) + ' ' + f2(X) + ' ' + f2(Y + h - r) + ' c',
      f2(X) + ' ' + f2(Y + r) + ' l', f2(X) + ' ' + f2(Y + r - k) + ' ' + f2(X + r - k) + ' ' + f2(Y) + ' ' + f2(X + r) + ' ' + f2(Y) + ' c'];
    doc.op('q ' + (fill ? rgb(fill) + ' rg ' : '') + (stroke ? rgb(stroke) + ' RG ' + (lw || 0.6) + ' w ' : '') + d.join(' ') + ' h ' + (fill && stroke ? 'B' : fill ? 'f' : 'S') + ' Q');
  }
  function fit(s, size, bold, width) {
    var P = GC.pdf; s = String(s || ''); if (P.textWidth(s, size, bold) <= width) return s;
    while (s.length > 1 && P.textWidth(s + '…', size, bold) > width) s = s.slice(0, -1);
    return s + '…';
  }
  /** A pill: kind 'fail' | 'pass' | 'na' | 'draft' | 'plain'. y is its top; returns its width. measure: only measure. */
  function pill(doc, x, y, text, kind, size, measure) {
    size = size || 8.5; var P = GC.pdf, w = P.textWidth(text, size, true) + size * 1.7, h = size * 1.95;
    if (measure) return w;
    var c = { fail: [C.red, C.redBg], pass: [C.green, C.greenBg], na: [C.grey, C.greyBg], draft: [C.amber, C.amberBg], plain: [C.ink, C.neutral] }[kind] || [C.ink, C.neutral];
    rr(doc, x, y, w, h, h / 2, c[1]); doc.text(x + size * 0.85, y + h / 2 + size * 0.36, text, size, true, c[0]);
    return w;
  }
  function kindOf(it, x) {
    var lib = LIB(), v = x.a[it.id];
    if (!lib.answered(it, x)) return 'none';
    if (lib.failed(it, v, x)) return 'fail';
    if (v === 'na') return 'na';
    if (it.t === 'pf' || it.t === 'yn' || lib.ruleText(it)) return 'pass';
    return 'plain';
  }
  function counts(x) {
    var lib = LIB(), c = { pass: 0, na: 0 };
    lib.asks(x.items).forEach(function (it) { var k = kindOf(it, x); if (k === 'na') c.na++; else if (k === 'pass' || k === 'plain') c.pass++; });
    return c;
  }
  function stamp(t) { var d = new Date(t); return d.toLocaleDateString('en-AU', { day: 'numeric', month: 'short', year: 'numeric' }) + ' ' + d.toLocaleTimeString('en-AU', { hour: '2-digit', minute: '2-digit' }); }
  function dateOnly(t) { return new Date(t).toLocaleDateString('en-AU', { day: 'numeric', month: 'short', year: 'numeric' }); }

  // ---------- the report ----------
  /** rows: [{ l, w }]. opt: { combined, full (each inspection in full; default true), photos (default true), title } → saves the PDF. */
  function report(rows, opt) {
    opt = opt || {};
    var P = GC.pdf, lib = LIB(); if (!P || !rows.length) return Promise.resolve();
    var combined = !!opt.combined, full = opt.full !== false, who = lib.me(), made = Date.now();
    GC.busy('Making the report…');
    return load(rows, { full: full, photos: opt.photos !== false, px: combined ? 900 : 1100, loc: full && rows.length <= 40, over: combined }).then(function (A) {
      var TS = P.T.style(); C.band = TS.ink; C.stripe = TS.acc; // the document template's colours (js/docstyle.js)
      var doc = new P.Doc(), W = doc.W0, H = doc.H0, M = 36, cw = W - 2 * M, BOT = H - P.T.FOOT, y = 0, pages = [], label = '';
      var nm = function (a) { if (!a._n) a._n = doc.jpeg(a.bytes, a.w, a.h); return a._n; };
      var wrap = function (t, size, bold, width) { return P.wrap(String(t == null ? '' : t), size, bold, width); };
      var page = function () { doc.page(); pages.push({ p: doc.p, label: label }); y = M; };
      var cont = function () { page(); doc.text(M, y + 6, fit(label + ' (continued)', 8, true, cw), 8, true, C.muted); doc.line(M, y + 12, W - M, y + 12, C.line, 0.6); y += 24; };
      var need = function (h) { if (y + h > BOT) { cont(); return true; } return false; };
      var heading = function (t, col) { need(40); y += 6; doc.text(M, y + 12, t, 11.5, true, col || C.stripe); y += 24; };

      // the document template's title block (js/docstyle.js): a report's cover, or a record's heading
      var band = function (title, sub, line, cover) {
        y = P.T.top(doc, { title: title, sub: sub, line: line, cover: cover, lg: A.logo ? { name: nm(A.logo), w: A.logo.w, h: A.logo.h } : null, M: M, t: made, by: who, docNo: opt.docNo });
      };
      var tile = function (x, w, num, lab, col) {
        rr(doc, x, y, w, 46, 6, '#ffffff', C.line, 0.6);
        var s = String(num), sz = s.length > 6 ? 12 : 16; doc.text(x + (w - P.textWidth(s, sz, true)) / 2, y + 25, s, sz, true, col || C.ink);
        doc.text(x + (w - P.textWidth(lab, 6.8, true)) / 2, y + 37, lab, 6.8, true, C.muted);
      };

      // ---- one inspection
      var one = function (r, i, num) {
        var w = r.w, x = w.insp, s = lib.status(x), T = lib.tally(x), K = counts(x);
        label = (num ? num + '. ' : '') + (w.name || x.fn) + ' · ' + x.fn;
        page();
        band(combined ? 'Inspection ' + num + ' of ' + rows.length : 'Inspection Report', x.fn, (GC.project && GC.project.name ? GC.project.name + '  ·  ' : '') + 'Form version ' + (x.v || 1));
        // title
        doc.text(M, y + 4, fit(w.name || x.fn, 16, true, cw), 16, true, C.ink);
        doc.text(M, y + 20, x.st === 'done' ? 'Completed ' + stamp(x.t1) + ' by ' + (x.by || '') : 'Started ' + stamp(x.t0) + ' by ' + (x.by || '') + ' · not completed', 9.5, false, C.muted);
        y += 34;
        // result card
        var col = s.k === 'fail' ? C.red : s.k === 'pass' ? C.green : C.amber, bg = s.k === 'fail' ? C.redBg : s.k === 'pass' ? C.greenBg : C.amberBg;
        rr(doc, M, y, cw, 66, 8, bg); rr(doc, M + 12, y + 13, 4, 40, 2, col);
        doc.text(M + 28, y + 34, s.k === 'fail' ? 'FAIL' : s.k === 'pass' ? 'PASS' : 'DRAFT', 24, true, col);
        doc.text(M + 28, y + 51, s.k === 'fail' ? T.fails + ' failed item' + (T.fails === 1 ? '' : 's') : s.k === 'pass' ? 'No failed items' : 'Not completed yet · ' + T.n + ' of ' + T.of + ' answered', 9.5, true, C.ink);
        var tw = 64, gap = 6, tx = M + cw - 10 - 4 * tw - 3 * gap, y0 = y; y += 10;
        tile(tx, tw, T.n + '/' + T.of, 'ANSWERED'); tile(tx + tw + gap, tw, K.pass, 'PASSED', C.green); tile(tx + 2 * (tw + gap), tw, T.fails, 'FAILED', T.fails ? C.red : C.ink); tile(tx + 3 * (tw + gap), tw, K.na, 'N/A', C.grey);
        y = y0 + 66 + 14;
        // details and the location map
        var z = Geo.utmZone(w.lon), mga = Geo.fromWGS84(7800 + z, [w.lon, w.lat]);
        var info = [['Form', x.fn + ' · version ' + (x.v || 1)], ['Inspector', x.by || ''], ['Started', stamp(x.t0)], ['Completed', x.t1 ? stamp(x.t1) : 'Not yet (draft)']]
          .concat(x.ed ? [['Last changed', x.ed.by + ' · ' + stamp(x.ed.t)]] : [])
          .concat(w.feat ? [['Attached to', w.feat.n + ' (' + w.feat.ln + ')' + (w.feat.ch != null ? ' · ' + GC.fmtDist(w.feat.ch) + ' along it' : '')]] : [])
          .concat(GC.project && GC.project.name ? [['Project', GC.project.name]] : [])
          .concat(GC.lots && GC.lots.of(w) ? [['Lot', GC.lots.label(GC.lots.of(w))]] : [])
          .concat([['Latitude, longitude', w.lat.toFixed(6) + ', ' + w.lon.toFixed(6)], ['MGA2020 zone ' + z, 'E ' + mga[0].toFixed(1) + '   N ' + mga[1].toFixed(1)]])
          .concat(w.acc != null ? [['GPS accuracy', '±' + Math.round(w.acc) + ' m']] : []);
        var loc = A.loc[i], mw = loc ? 200 : 0, mh = loc ? mw * loc.h / loc.w : 0, gx = M + 14, colW = (cw - 28 - (mw ? mw + 16 : 0) - 14) / 2;
        var cell = function (pair) { return { l: pair[0], v: wrap(pair[1], 9.5, false, colW) }; }, cells = info.map(cell), rowsH = [];
        for (var k = 0; k < cells.length; k += 2) rowsH.push(Math.max(cells[k].v.length, cells[k + 1] ? cells[k + 1].v.length : 0) * 12 + 18);
        var note = w.note ? wrap(w.note, 9.5, false, cw - 28 - (mw ? mw + 16 : 0)) : [];
        var bh = Math.max(rowsH.reduce(function (a2, b2) { return a2 + b2; }, 0) + (note.length ? note.length * 12 + 18 : 0) + 18, mh + 28);
        need(bh); rr(doc, M, y, cw, bh, 8, C.soft, C.line, 0.6);
        var cy = y + 12;
        for (k = 0; k < cells.length; k += 2) {
          [cells[k], cells[k + 1]].forEach(function (c2, j) { if (!c2) return; var cx = gx + j * (colW + 14); doc.text(cx, cy + 7, c2.l.toUpperCase(), 6.8, true, C.faint); c2.v.forEach(function (t, n) { doc.text(cx, cy + 19 + n * 12, t, 9.5, false, C.ink); }); });
          cy += rowsH[k / 2];
        }
        if (note.length) { doc.text(gx, cy + 7, 'NOTE', 6.8, true, C.faint); note.forEach(function (t, n) { doc.text(gx, cy + 19 + n * 12, t, 9.5, false, C.ink); }); }
        if (loc) { var mx = M + cw - 14 - mw; doc.image(nm(loc), mx, y + 14, mw, mh); doc.rect(mx, y + 14, mw, mh, null, C.line, 0.8); doc.text(mx, y + 14 + mh + 9, 'Location (red dot)', 6.8, true, C.faint); }
        y += bh + 16;
        // failed items first
        var qn = {}, n0 = 0; x.items.forEach(function (it) { if (it.t !== 'head') qn[it.id] = ++n0; });
        if (T.failed.length) {
          heading('Failed items (' + T.failed.length + ')', C.red);
          T.failed.forEach(function (it) {
            var ql = wrap(it.q, 9.5, true, cw - 52), al = wrap('Answer: ' + lib.answerText(it, x) + (lib.ruleText(it) ? '   (fails if ' + (it.t === 'num' || it.t === 'date' ? '' : 'the answer is ') + lib.ruleText(it) + ')' : ''), 8.8, false, cw - 52);
            var cm = x.c[it.id] ? wrap('Comment: ' + x.c[it.id], 8.8, false, cw - 52) : [], ph = (x.p[it.id] || []).length;
            var h = 12 + ql.length * 12 + al.length * 11 + cm.length * 11 + (ph ? 11 : 0) + 6;
            need(h + 5); rr(doc, M, y, cw, h, 6, C.redRow, '#f3c9c4', 0.6);
            doc.circle(M + 18, y + 15, 9, C.red); var qs = String(qn[it.id]); doc.text(M + 18 - P.textWidth(qs, 8, true) / 2, y + 18, qs, 8, true, '#ffffff');
            var ty = y + 14; ql.forEach(function (t) { doc.text(M + 36, ty + 3, t, 9.5, true, C.ink); ty += 12; });
            al.forEach(function (t) { doc.text(M + 36, ty + 2, t, 8.8, true, C.red); ty += 11; });
            cm.forEach(function (t) { doc.text(M + 36, ty + 2, t, 8.8, false, C.ink); ty += 11; });
            if (ph) doc.text(M + 36, ty + 2, ph + (ph === 1 ? ' photo' : ' photos') + ' in the checklist below', 8, false, C.muted);
            y += h + 5;
          });
          y += 8;
        }
        // the checklist
        heading('Checklist');
        var c1 = M + 8, c2 = M + 34, qw = cw * 0.56, c3 = c2 + qw + 12, aw = M + cw - 8 - c3;
        var tableHead = function () { y += P.T.thead(doc, M, y, [['#', c2 - M], ['Question', c3 - c2], ['Answer', M + cw - c3]], 20, 8) + 2; };
        tableHead();
        var zebra = 0;
        x.items.forEach(function (it) {
          if (it.t === 'head') {
            if (need(46)) tableHead();
            y += 4; doc.rect(M, y, cw, 22, P.T.LIGHT); doc.text(c2, y + 15, fit(it.q, 10.5, true, cw - 40), 10.5, true, C.stripe); y += 26; zebra = 0; return;
          }
          var v = x.a[it.id], kd = kindOf(it, x), at = lib.answerText(it, x), rt = lib.ruleText(it);
          var ql = wrap(it.q + (it.req ? ' *' : ''), 9.5, false, qw);
          var crit = rt ? wrap('Fails if ' + (it.t === 'num' || it.t === 'date' ? '' : 'the answer is ') + rt, 7.5, false, qw) : [];
          var cm = x.c[it.id] ? wrap('Comment: ' + x.c[it.id], 8.5, false, cw - (c2 - M) - 8) : [];
          // the answer cell
          var sig = it.t === 'sig' && A.sigs[i][it.id], ans;
          if (kd === 'none') ans = { h: 14, draw: function (yy) { doc.text(c3, yy + 10, 'Not answered', 8.8, false, C.faint); } };
          else if (sig) { var sh = 36, sw = Math.min(aw, sh * sig.w / sig.h); ans = { h: sh + 16, draw: function (yy) { doc.image(nm(sig), c3, yy, sw, sh); doc.line(c3, yy + sh + 2, c3 + Math.max(sw, 110), yy + sh + 2, C.faint, 0.6); doc.text(c3, yy + sh + 11, 'Signed', 7.5, false, C.muted); } }; }
          else if (it.t === 'multi') {
            var chips = (v || []).map(function (o) { var bad = (it.opts || []).some(function (op) { return /^!/.test(op) && lib.optLabel(op) === o; }); return { t: o, k: bad ? 'fail' : rt ? 'pass' : 'plain' }; });
            var lay = [], lx = 0, ly = 0; chips.forEach(function (ch) { var cwid = Math.min(pill(doc, 0, 0, ch.t, ch.k, 8, true), aw); if (lx && lx + cwid > aw) { lx = 0; ly += 19; } lay.push({ ch: ch, x: lx, y: ly, w: cwid }); lx += cwid + 4; });
            ans = { h: ly + 19, draw: function (yy) { lay.forEach(function (o2) { pill(doc, c3 + o2.x, yy + o2.y, fit(o2.ch.t, 8, true, aw - 14), o2.ch.k, 8); }); } };
          } else if ((it.t === 'pf' || it.t === 'yn' || it.t === 'num' || it.t === 'date' || it.t === 'choice') && pill(doc, 0, 0, at, kd, 8.5, true) <= aw) ans = { h: 19, draw: function (yy) { pill(doc, c3, yy, at, kd, 8.5); } };
          else { var al2 = wrap(at, 9.5, kd === 'fail', aw); ans = { h: al2.length * 12 + 4, draw: function (yy) { al2.forEach(function (t, n) { doc.text(c3, yy + 10 + n * 12, t, 9.5, kd === 'fail', kd === 'fail' ? C.red : C.ink); }); } }; }
          var qh = ql.length * 12 + (crit.length ? crit.length * 9.5 + 2 : 0);
          var h = Math.max(qh, ans.h) + (cm.length ? cm.length * 11 + 4 : 0) + 14;
          if (need(h)) tableHead();
          if (kd === 'fail') { doc.rect(M, y, cw, h, C.redRow); doc.rect(M, y, 3, h, C.red); } else if (zebra % 2) doc.rect(M, y, cw, h, C.zebra);
          zebra++;
          doc.text(c1, y + 16, String(qn[it.id]), 8.5, true, kd === 'fail' ? C.red : C.faint);
          ql.forEach(function (t, n) { doc.text(c2, y + 16 + n * 12, t, 9.5, false, C.ink); });
          crit.forEach(function (t, n) { doc.text(c2, y + 16 + ql.length * 12 + n * 9.5, t, 7.5, false, C.faint); });
          ans.draw(y + 6);
          var yy = y + 7 + Math.max(qh, ans.h) + 4;
          cm.forEach(function (t, n) { doc.text(c2, yy + 8 + n * 11, t, 8.5, false, kd === 'fail' ? C.red : C.muted); });
          y += h; doc.line(M, y, M + cw, y, C.line, 0.5);
          // photos, 4 to a row with captions
          var refs = (x.p[it.id] || []).filter(function (r2) { return A.pics[r2.id]; }), gw = cw - (c2 - M) - 8, pw = (gw - 3 * 8) / 4;
          for (var pi = 0; pi < refs.length; pi += 4) {
            var row = refs.slice(pi, pi + 4), rh = Math.max.apply(null, row.map(function (r2) { var im = A.pics[r2.id]; return Math.min(pw * im.h / im.w, 120); }));
            if (need(rh + 24)) tableHead();
            row.forEach(function (r2, j) {
              var im = A.pics[r2.id], ph2 = Math.min(pw * im.h / im.w, 120), pw2 = ph2 * im.w / im.h, px = c2 + j * (pw + 8);
              doc.image(nm(im), px, y + 6, pw2, ph2); doc.rect(px, y + 6, pw2, ph2, null, C.line, 0.6);
              doc.text(px, y + 6 + ph2 + 9, fit('Photo ' + (pi + j + 1) + (r2.t ? ' · ' + stamp(r2.t) : ''), 6.8, false, pw), 6.8, false, C.muted);
            });
            y += rh + 18;
          }
          // the map sketch, full width
          var mp = A.maps[i][it.id];
          if (mp) {
            var mw2 = cw - (c2 - M) - 8, mh2 = mw2 * mp.h / mp.w;
            if (need(mh2 + 24)) tableHead();
            doc.image(nm(mp), c2, y + 6, mw2, mh2); doc.rect(c2, y + 6, mw2, mh2, null, C.line, 0.8);
            doc.text(c2, y + 6 + mh2 + 10, 'Map sketch · ' + v.s.length + (v.s.length === 1 ? ' mark' : ' marks') + ' · the red dot is the inspection', 7, false, C.muted);
            y += mh2 + 22;
          }
          if (refs.length || mp) doc.line(M, y, M + cw, y, C.line, 0.5);
        });
        if (lib.asks(x.items).some(function (it) { return it.req; })) { need(16); doc.text(M, y + 12, '* required question', 7, false, C.faint); y += 16; }
      };

      // ---- the cover of a combined report
      var cover = function () {
        var ts = rows.map(function (r) { return r.w.insp.t1 || r.w.insp.t0; }), t0 = Math.min.apply(null, ts), t1 = Math.max.apply(null, ts);
        var forms = {}; rows.forEach(function (r) { forms[r.w.insp.fn] = 1; });
        label = opt.title || 'Inspections Report';
        page();
        band('Inspections Report', opt.title || (GC.project && GC.project.name) || 'Inspections', dateOnly(t0) + (dateOnly(t0) !== dateOnly(t1) ? ' – ' + dateOnly(t1) : '') + '  ·  ' + rows.length + ' inspection' + (rows.length === 1 ? '' : 's'), true);
        wrap('Forms: ' + Object.keys(forms).join(', ') + (opt.filter ? '  ·  ' + opt.filter : ''), 9, false, cw).forEach(function (t) { doc.text(M, y + 4, t, 9, false, C.muted); y += 12; });
        doc.text(M, y + 4, 'Made ' + stamp(made) + ' by ' + who, 9, false, C.muted); y += 18;
        var st = { done: 0, pass: 0, fail: 0, draft: 0, items: 0 };
        rows.forEach(function (r) { var s2 = lib.status(r.w.insp).k; if (r.w.insp.st === 'done') st.done++; st[s2]++; st.items += lib.tally(r.w.insp).fails; });
        var tiles6 = [[rows.length, 'INSPECTIONS'], [st.done, 'COMPLETE'], [st.pass, 'PASSED', C.green], [st.fail, 'WITH FAILS', st.fail ? C.red : 0], [st.draft, 'DRAFTS', st.draft ? C.amber : 0], [st.items, 'FAILED ITEMS', st.items ? C.red : 0]];
        var tw6 = (cw - 5 * 8) / 6; tiles6.forEach(function (t, k2) { tile(M + k2 * (tw6 + 8), tw6, t[0], t[1], t[2] || C.ink); }); y += 60;
        if (A.over && A.over.tiles) { var oh = cw * A.over.h / A.over.w; doc.image(nm(A.over), M, y, cw, oh); doc.rect(M, y, cw, oh, null, C.line, 0.8); doc.text(M, y + oh + 10, 'Numbers match the list below; pins are coloured by result (green passed, red failed items, amber draft).', 7, false, C.muted); y += oh + 22; }
        // summary table
        heading('Inspections');
        var cols = [['#', 22], ['Inspection', cw - 22 - 96 - 84 - 84 - 38], ['Inspector', 96], ['Date', 84], ['Result', 84], ['Fails', 38]];
        var th = function () { y += P.T.thead(doc, M, y, cols, 20, 8) + 2; };
        th();
        rows.forEach(function (r, k2) {
          var x = r.w.insp, s2 = lib.status(x), T2 = lib.tally(x), nl = wrap(r.w.name || x.fn, 9, true, cols[1][1] - 10);
          var h = Math.max(nl.length * 11 + 13, 26);
          if (need(h)) th();
          if (k2 % 2) doc.rect(M, y, cw, h, C.zebra);
          var cx = M; doc.text(cx + 6, y + 13, String(k2 + 1), 8.5, true, C.faint); cx += cols[0][1];
          nl.forEach(function (t, n) { doc.text(cx + 6, y + 13 + n * 11, t, 9, true, C.ink); }); doc.text(cx + 6, y + 13 + nl.length * 11 - 1, fit(x.fn + (r.w.feat ? ' · on ' + r.w.feat.n + (r.w.feat.ch != null ? ' at ' + GC.fmtDist(r.w.feat.ch) : '') : ''), 7.5, false, cols[1][1] - 10), 7.5, false, C.muted); cx += cols[1][1];
          doc.text(cx + 6, y + 13, fit(x.by || '', 8.5, false, cols[2][1] - 10), 8.5, false, C.ink); cx += cols[2][1];
          doc.text(cx + 6, y + 13, dateOnly(x.t1 || x.t0), 8.5, false, C.ink); cx += cols[3][1];
          pill(doc, cx + 6, y + 5, s2.k === 'fail' ? 'Failed' : s2.k === 'pass' ? 'Passed' : 'Draft', s2.k === 'pass' ? 'pass' : s2.k === 'fail' ? 'fail' : 'draft', 7.5); cx += cols[4][1];
          doc.text(cx + 6, y + 13, String(T2.fails), 9, true, T2.fails ? C.red : C.faint);
          y += h; doc.line(M, y, M + cw, y, C.line, 0.5);
        });
        // every failed item
        var all = []; rows.forEach(function (r, k2) { var x = r.w.insp; lib.tally(x).failed.forEach(function (it) { all.push({ n: k2 + 1, r: r, it: it }); }); });
        if (all.length) {
          y += 10; heading('Failed items across the inspections (' + all.length + ')', C.red);
          var fc = [['#', 22], ['Inspection', 120], ['Question', 160], ['Answer', 72], ['Comment', cw - 22 - 120 - 160 - 72]];
          var fth = function () { rr(doc, M, y, cw, 20, 4, C.red); var cx = M; fc.forEach(function (c3) { doc.text(cx + 6, y + 13.5, c3[0], 7.5, true, '#ffffff'); cx += c3[1]; }); y += 22; };
          fth();
          all.forEach(function (o2, k2) {
            var x = o2.r.w.insp, cells = [wrap(o2.r.w.name || x.fn, 8.5, true, fc[1][1] - 10), wrap(o2.it.q, 8.5, false, fc[2][1] - 10), wrap(lib.answerText(o2.it, x), 8.5, true, fc[3][1] - 10), wrap(x.c[o2.it.id] || '', 8.5, false, fc[4][1] - 10)];
            var h = Math.max.apply(null, cells.map(function (c3) { return c3.length; })) * 11 + 10;
            if (need(h)) fth();
            if (k2 % 2) doc.rect(M, y, cw, h, C.redRow);
            var cx = M; doc.text(cx + 6, y + 13, String(o2.n), 8.5, true, C.red); cx += fc[0][1];
            cells.forEach(function (lines, j) { lines.forEach(function (t, n) { doc.text(cx + 6, y + 13 + n * 11, t, 8.5, j === 0 || j === 2, j === 2 ? C.red : C.ink); }); cx += fc[j + 1][1]; });
            y += h; doc.line(M, y, M + cw, y, C.line, 0.5);
          });
        }
      };

      if (combined) { cover(); if (full) rows.forEach(function (r, k2) { one(r, k2, k2 + 1); }); }
      else one(rows[0], 0, 0);
      // the document template's footer on every page (js/docstyle.js)
      P.T.footers(doc, pages.map(function (pg) { return pg.p; }), combined ? (opt.title || 'Inspections Report') : rows[0].w.insp.fn + (rows[0].w.name ? ' – ' + rows[0].w.name : ''), made, M);
      GC.busy(null);
      var x0 = rows[0].w.insp, nameOf = function (s2) { return s2.replace(/[\\/:*?"<>|]+/g, ' '); };
      var out;
      if (combined) {
        var oneForm = rows.every(function (r) { return r.w.insp.f === x0.f; });
        out = { blob: doc.blob(opt.title || 'Inspections report'), name: nameOf((oneForm ? x0.fn + ' report' : 'Inspections report') + ' ' + lib.day(made)) + '.pdf' };
      } else out = { blob: doc.blob(x0.fn + ' · ' + (rows[0].w.name || '')), name: nameOf((rows[0].w.name || x0.fn) + ' ' + lib.day(x0.t1 || x0.t0)) + '.pdf' };
      if (opt.keep) return out; // the lot pack (js/lotpack.js)
      GC.saveBlob(out.blob, out.name);
    }).catch(function (e) { GC.busy(null); if (opt.keep) throw e; GC.toast('Could not make the report: ' + e.message, 'err'); });
  }
  function pdf(r) { return report([r], {}); }


  // ---------- Excel (.xlsx) ----------
  function xesc(s) { return String(s == null ? '' : s).replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g, '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); }
  function colName(i) { var s = ''; i++; while (i > 0) { var m = (i - 1) % 26; s = String.fromCharCode(65 + m) + s; i = Math.floor((i - 1) / 26); } return s; }
  function serial(t) { var d = new Date(t); return (t - d.getTimezoneOffset() * 60000) / 86400000 + 25569; }
  function fq(s) { return '"' + String(s).replace(/"/g, '""') + '"'; } // a string inside an Excel formula
  // cell styles (cellXfs): 0 plain, 1 header, 2 text, 3 number, 4 date, 5 date + time, 6 bold text, 7 title, 8 note,
  // then the letterhead's: 9 document title, 10 subtitle, 11 project table label, 12 project table value
  var ST = { head: 1, text: 2, num: 3, date: 4, dt: 5, bold: 6, title: 7, note: 8, lhTitle: 9, lhSub: 10, lhLabel: 11, lhValue: 12 };
  // conditional formats (dxfs): 0 red, 1 green, 2 grey, 3 amber
  var DX = { red: 0, green: 1, grey: 2, amber: 3 };
  /** The style sheet, in the document style's colours (Settings › Document style): Arial, a dark header row, grey rules. */
  function stylesXml(ink, acc) {
    var hx = function (c) { return 'FF' + String(c || '').replace('#', '').toUpperCase(); }, I = hx(ink || '#58595B'), A = hx(acc || '#EC6608');
    var font = function (sz, o) { o = o || {}; return '<font>' + (o.b ? '<b/>' : '') + (o.i ? '<i/>' : '') + '<sz val="' + sz + '"/>' + (o.c ? '<color rgb="' + o.c + '"/>' : '') + '<name val="Arial"/><family val="2"/></font>'; };
    var side = function (k, st) { return st ? '<' + k + ' style="' + st + '"><color rgb="FFA0A0A0"/></' + k + '>' : '<' + k + '/>'; };
    var border = function (l, r, t, b) { return '<border>' + side('left', l) + side('right', r) + side('top', t) + side('bottom', b) + '<diagonal/></border>'; };
    var xf = function (num, f, fill, bd, extra, al) {
      return '<xf numFmtId="' + num + '" fontId="' + f + '" fillId="' + fill + '" borderId="' + bd + '" xfId="0"' + (num ? ' applyNumberFormat="1"' : '') + (f ? ' applyFont="1"' : '') + (fill ? ' applyFill="1"' : '') + (bd ? ' applyBorder="1"' : '') + (al ? ' applyAlignment="1">' + al + '</xf>' : '/>');
    };
    var xfs = [xf(0, 0, 0, 0), xf(0, 1, 2, 2, '', '<alignment vertical="center" wrapText="1"/>'), xf(0, 0, 0, 1, '', '<alignment vertical="top" wrapText="1"/>'), xf(0, 0, 0, 1, '', '<alignment vertical="top"/>'),
      xf(164, 0, 0, 1, '', '<alignment horizontal="left" vertical="top"/>'), xf(165, 0, 0, 1, '', '<alignment horizontal="left" vertical="top"/>'), xf(0, 2, 0, 1, '', '<alignment vertical="top" wrapText="1"/>'),
      xf(0, 3, 0, 0, '', '<alignment vertical="center"/>'), xf(0, 4, 0, 0), xf(0, 5, 0, 0, '', '<alignment vertical="center"/>'), xf(0, 6, 0, 0, '', '<alignment vertical="center"/>'),
      xf(0, 2, 0, 3, '', '<alignment vertical="center"/>'), xf(0, 0, 0, 3, '', '<alignment vertical="center"/>')];
    return '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
      '<numFmts count="2"><numFmt numFmtId="164" formatCode="d mmm yyyy"/><numFmt numFmtId="165" formatCode="d mmm yyyy h:mm"/></numFmts>' +
      '<fonts count="7">' + font(10) + font(10, { b: 1, c: 'FFFFFFFF' }) + font(10, { b: 1 }) + font(13, { b: 1, c: I }) + font(9, { i: 1, c: 'FF5F6368' }) + font(20, { b: 1, c: I }) + font(12, { b: 1, c: A }) + '</fonts>' +
      '<fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="' + I + '"/><bgColor indexed="64"/></patternFill></fill></fills>' +
      '<borders count="4">' + border() + border('dashed', 'dashed', 'thin', 'thin') + '<border><left/><right style="dashed"><color rgb="FFC9C9C9"/></right><top/><bottom/><diagonal/></border>' + border('thin', 'thin', 'thin', 'thin') + '</borders>' +
      '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="' + xfs.length + '">' + xfs.join('') + '</cellXfs>' +
      '<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>' +
      '<dxfs count="4">' + [['9C0006', 'FFC7CE'], ['006100', 'C6EFCE'], ['5F6368', 'E8EAED'], ['9C5700', 'FFEB9C']].map(function (c) {
        return '<dxf><font><b/><color rgb="FF' + c[0] + '"/></font><fill><patternFill patternType="solid"><fgColor rgb="FF' + c[1] + '"/><bgColor rgb="FF' + c[1] + '"/></patternFill></fill></dxf>'; }).join('') + '</dxfs>' +
      '<tableStyles count="0" defaultTableStyle="TableStyleMedium2" defaultPivotStyle="PivotStyleLight16"/></styleSheet>';
  }
  /** A worksheet. sh: { name, cols: [{ h, w }], rows: [[{ v, t ('s'|'n'), s }]], cf: [{ col, rules: [{ f (formula at row 2, '{c}' = this cell), dx }] }], freeze: n columns, pre: [rows above the table] } */
  function sheetXml(sh) {
    var top = (sh.pre || []).length, hr = top + 1, last = hr + sh.rows.length, lastCol = colName(sh.cols.length - 1), out = [];
    var cell = function (c, ref) {
      if (c == null || c.v == null || c.v === '') return c && c.s ? '<c r="' + ref + '" s="' + c.s + '"/>' : '';
      if (c.t === 'n') return '<c r="' + ref + '"' + (c.s ? ' s="' + c.s + '"' : '') + '><v>' + (+c.v) + '</v></c>';
      return '<c r="' + ref + '" t="inlineStr"' + (c.s ? ' s="' + c.s + '"' : '') + '><is><t xml:space="preserve">' + xesc(c.v) + '</t></is></c>';
    };
    (sh.pre || []).forEach(function (r, i) { out.push('<row r="' + (i + 1) + '"' + (r.ht ? ' ht="' + r.ht + '" customHeight="1"' : '') + '>' + r.cells.map(function (c, j) { return cell(c, colName(j) + (i + 1)); }).join('') + '</row>'); });
    out.push('<row r="' + hr + '" ht="' + (sh.headHt || 32) + '" customHeight="1">' + sh.cols.map(function (c, j) { return cell({ v: c.h, s: ST.head }, colName(j) + hr); }).join('') + '</row>');
    sh.rows.forEach(function (r, i) { var n = hr + 1 + i; out.push('<row r="' + n + '">' + r.map(function (c, j) { return cell(c, colName(j) + n); }).join('') + '</row>'); });
    var pr = 1, cf = sh.rows.length ? (sh.cf || []).map(function (c) {
      var ref = colName(c.col) + (hr + 1);
      return '<conditionalFormatting sqref="' + ref + ':' + colName(c.col) + last + '">' + c.rules.map(function (r) {
        return '<cfRule type="expression" dxfId="' + r.dx + '" priority="' + (pr++) + '"><formula>' + xesc(r.f.replace(/\{c\}/g, ref).replace(/\{r\}/g, hr + 1)) + '</formula></cfRule>'; }).join('') + '</conditionalFormatting>';
    }).join('') : '';
    var fr = sh.freeze || 0, tl = colName(fr) + (hr + 1), fx = function (v) { return xesc(String(v || '').replace(/&/g, '&&')); };
    var merge = (sh.merge || []).length ? '<mergeCells count="' + sh.merge.length + '">' + sh.merge.map(function (m) { return '<mergeCell ref="' + m + '"/>'; }).join('') + '</mergeCells>' : '';
    var foot = sh.foot ? '<headerFooter><oddFooter>' + xesc('&L&"Arial,Bold"&7 ') + fx(sh.foot.l) + xesc('&R&"Arial,Regular"&7 ') + fx(sh.foot.r).replace(/&amp;&amp;([PN])/g, '&amp;$1') + '</oddFooter></headerFooter>' : '';
    return '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">' +
      '<sheetPr><pageSetUpPr fitToPage="1"/></sheetPr><sheetViews><sheetView ' + (sh.foot ? 'showGridLines="0" ' : '') + 'workbookViewId="0"' + (sh.first ? ' tabSelected="1"' : '') + '><pane ' + (fr ? 'xSplit="' + fr + '" ' : '') + 'ySplit="' + hr + '" topLeftCell="' + tl + '" activePane="' + (fr ? 'bottomRight' : 'bottomLeft') + '" state="frozen"/></sheetView></sheetViews>' +
      '<sheetFormatPr defaultRowHeight="15"/><cols>' + sh.cols.map(function (c, j) { return '<col min="' + (j + 1) + '" max="' + (j + 1) + '" width="' + c.w + '" customWidth="1"/>'; }).join('') + '</cols>' +
      '<sheetData>' + out.join('') + '</sheetData>' + (sh.rows.length ? '<autoFilter ref="A' + hr + ':' + lastCol + last + '"/>' : '') + merge + cf +
      '<pageMargins left="0.5" right="0.5" top="0.6" bottom="0.75" header="0.3" footer="0.3"/><pageSetup paperSize="9" orientation="landscape" fitToWidth="1" fitToHeight="0"/>' + foot + (sh.drawing ? '<drawing r:id="rId1"/>' : '') + '</worksheet>';
  }
  /**
   * The letterhead above a sheet's own rows, in the document style: the logo at the top right, the document's title and
   * subtitle, and (on the first sheet) the project table. Adds rows to sh.pre, merged cells, the page footer and the logo.
   */
  function letterhead(sh, i, L, lg) {
    var n = sh.cols.length, rows = [], merge = [];
    rows.push({ ht: 30, cells: [{ v: L.title, s: ST.lhTitle }] }, { ht: 18, cells: [{ v: L.sub, s: ST.lhSub }] }, { ht: 6, cells: [] });
    if (i === 0 && L.info.length) {
      var span = function (from, chars) { var j = from, w = 0; while (j < n && (w < chars || j === from)) { w += sh.cols[j].w; j++; } return j - 1; };
      var a1 = span(0, 17), b0 = Math.min(a1 + 1, n - 1), b1 = a1 + 1 < n ? span(a1 + 1, 34) : b0;
      L.info.forEach(function (r) {
        var cells = [], row = rows.length + 1;
        for (var j = 0; j <= b1; j++) cells.push(j === 0 ? { v: r[0], s: ST.lhLabel } : j === b0 && b0 > a1 ? { v: r[1], s: ST.lhValue } : { v: '', s: j <= a1 ? ST.lhLabel : ST.lhValue });
        if (a1 > 0) merge.push('A' + row + ':' + colName(a1) + row);
        if (b1 > b0) merge.push(colName(b0) + row + ':' + colName(b1) + row);
        rows.push({ ht: 16, cells: cells });
      });
      rows.push({ ht: 8, cells: [] });
    }
    sh.pre = rows.concat(sh.pre || []);
    sh.merge = merge.concat(sh.merge || []);
    sh.foot = { l: L.footL, r: L.footR };
    if (lg) { // the logo, right-aligned beside the title rows (72 px), 60 px high
      var px = function (w) { return Math.round(w * 7 + 5); }, total = sh.cols.reduce(function (t, c) { return t + px(c.w); }, 0);
      var hPx = 60, wPx = Math.round(hPx * lg.w / lg.h), x = Math.max(total - wPx - 4, 320), c = 0;
      while (c < n - 1 && x >= px(sh.cols[c].w)) { x -= px(sh.cols[c].w); c++; }
      sh.drawing = { col: c, off: x * 9525, cx: wPx * 9525, cy: hPx * 9525 };
    }
  }
  function drawingXml(d) {
    return '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<xdr:wsDr xmlns:xdr="http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">' +
      '<xdr:oneCellAnchor editAs="absolute"><xdr:from><xdr:col>' + d.col + '</xdr:col><xdr:colOff>' + d.off + '</xdr:colOff><xdr:row>0</xdr:row><xdr:rowOff>28575</xdr:rowOff></xdr:from><xdr:ext cx="' + d.cx + '" cy="' + d.cy + '"/>' +
      '<xdr:pic><xdr:nvPicPr><xdr:cNvPr id="2" name="Logo"/><xdr:cNvPicPr><a:picLocks noChangeAspect="1"/></xdr:cNvPicPr></xdr:nvPicPr><xdr:blipFill><a:blip r:embed="rId1"/><a:stretch><a:fillRect/></a:stretch></xdr:blipFill>' +
      '<xdr:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="' + d.cx + '" cy="' + d.cy + '"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></xdr:spPr></xdr:pic><xdr:clientData/></xdr:oneCellAnchor></xdr:wsDr>';
  }
  var REL = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">';
  /**
   * An .xlsx workbook (a Blob) from sheets as sheetXml takes them, in the document style (Settings › Document style);
   * also used by the asset table, Dilapidation and the lot register. meta: { title (the document's name) }.
   */
  function book(sheets, meta) {
    meta = meta || {};
    var DS = GC.docStyle, L = DS ? DS.letterhead(meta.title || sheets[0].name, meta.t) : null;
    var lgP = L && DS.logo ? DS.logo().then(null, function () { return null; }) : Promise.resolve(null);
    return lgP.then(function (lg) {
      if (lg && !(lg.bytes && lg.w && lg.h)) lg = null;
      if (L) sheets.forEach(function (sh, i) { letterhead(sh, i, L, lg); });
      var z = new global.JSZip(), pics = sheets.filter(function (s) { return s.drawing; }).length;
      z.file('[Content_Types].xml', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>' +
        (pics ? '<Default Extension="jpeg" ContentType="image/jpeg"/>' : '') +
        '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>' +
        sheets.map(function (s, i) { return '<Override PartName="/xl/worksheets/sheet' + (i + 1) + '.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>' +
          (s.drawing ? '<Override PartName="/xl/drawings/drawing' + (i + 1) + '.xml" ContentType="application/vnd.openxmlformats-officedocument.drawing+xml"/>' : ''); }).join('') + '</Types>');
      z.file('_rels/.rels', REL + '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>');
      z.file('xl/_rels/workbook.xml.rels', REL +
        sheets.map(function (s, i) { return '<Relationship Id="rId' + (i + 1) + '" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet' + (i + 1) + '.xml"/>'; }).join('') +
        '<Relationship Id="rId' + (sheets.length + 1) + '" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>');
      var qn = function (s) { return '\'' + xesc(s.name.replace(/'/g, "''")) + '\''; };
      z.file('xl/workbook.xml', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><bookViews><workbookView activeTab="0"/></bookViews><sheets>' +
        sheets.map(function (s, i) { return '<sheet name="' + xesc(s.name) + '" sheetId="' + (i + 1) + '" r:id="rId' + (i + 1) + '"/>'; }).join('') + '</sheets><definedNames>' +
        sheets.map(function (s, i) { if (!s.rows.length) return ''; var hr = (s.pre || []).length + 1; return '<definedName name="_xlnm._FilterDatabase" localSheetId="' + i + '" hidden="1">' + qn(s) + '!$A$' + hr + ':$' + colName(s.cols.length - 1) + '$' + (hr + s.rows.length) + '</definedName>'; }).join('') +
        sheets.map(function (s, i) { var hr = (s.pre || []).length + 1; return L ? '<definedName name="_xlnm.Print_Titles" localSheetId="' + i + '">' + qn(s) + '!$' + hr + ':$' + hr + '</definedName>' : ''; }).join('') + '</definedNames></workbook>');
      var S = DS ? DS.get() : {};
      z.file('xl/styles.xml', stylesXml(S.ink, S.acc));
      if (pics) z.file('xl/media/logo.jpeg', lg.bytes);
      sheets.forEach(function (s, i) {
        z.file('xl/worksheets/sheet' + (i + 1) + '.xml', sheetXml(s));
        if (!s.drawing) return;
        z.file('xl/worksheets/_rels/sheet' + (i + 1) + '.xml.rels', REL + '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/drawing" Target="../drawings/drawing' + (i + 1) + '.xml"/></Relationships>');
        z.file('xl/drawings/drawing' + (i + 1) + '.xml', drawingXml(s.drawing));
        z.file('xl/drawings/_rels/drawing' + (i + 1) + '.xml.rels', REL + '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="../media/logo.jpeg"/></Relationships>');
      });
      return z.generateAsync({ type: 'blob', compression: 'DEFLATE', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
    });
  }
  function sheetName(s, used) {
    var b = String(s).replace(/[\[\]:*?\/\\]+/g, ' ').replace(/^'+|'+$/g, '').trim().slice(0, 31) || 'Sheet', n = b, k = 2;
    while (used[n.toLowerCase()]) { var suf = ' (' + k++ + ')'; n = b.slice(0, 31 - suf.length) + suf; }
    used[n.toLowerCase()] = 1; return n;
  }
  /** Conditional formatting rules for a question's column, from its fail criteria ({c} is the cell; date: the inspection date cell). */
  function cfRules(it, dateCol) {
    var lib = LIB(), r = [], c = '{c}';
    var bad = (it.opts || []).filter(function (o) { return /^!/.test(o); }).map(lib.optLabel);
    if (it.t === 'pf') {
      if (it.fail === 'fail-na') r.push({ f: 'OR(' + c + '="Fail",' + c + '="N/A")', dx: DX.red }); else { r.push({ f: c + '="Fail"', dx: DX.red }); r.push({ f: c + '="N/A"', dx: DX.grey }); }
      r.push({ f: c + '="Pass"', dx: DX.green });
    } else if (it.t === 'yn') {
      var yf = it.fail || (it.noOk ? 'none' : 'no');
      if (yf !== 'none') { r.push({ f: c + '=' + fq(yf === 'yes' ? 'Yes' : 'No'), dx: DX.red }); r.push({ f: c + '=' + fq(yf === 'yes' ? 'No' : 'Yes'), dx: DX.green }); }
      r.push({ f: c + '="N/A"', dx: DX.grey });
    } else if (it.t === 'num') {
      var lo = it.min != null && it.min !== '' ? +it.min : null, hi = it.max != null && it.max !== '' ? +it.max : null;
      if (lo != null || hi != null) {
        var outs = [lo != null ? c + '<' + lo : null, hi != null ? c + '>' + hi : null].filter(Boolean), ins = [lo != null ? c + '>=' + lo : null, hi != null ? c + '<=' + hi : null].filter(Boolean);
        r.push({ f: 'AND(ISNUMBER(' + c + '),' + (outs.length > 1 ? 'OR(' + outs.join(',') + ')' : outs[0]) + ')', dx: DX.red });
        r.push({ f: 'AND(ISNUMBER(' + c + '),' + ins.join(',') + ')', dx: DX.green });
      }
    } else if ((it.t === 'choice' || it.t === 'multi') && bad.length) {
      var hit = it.t === 'choice' ? bad.map(function (o) { return c + '=' + fq(o); }) : bad.map(function (o) { return 'ISNUMBER(SEARCH(' + fq(o) + ',' + c + '))'; });
      var any = hit.length > 1 ? 'OR(' + hit.join(',') + ')' : hit[0];
      r.push({ f: any, dx: DX.red }); r.push({ f: 'AND(LEN(' + c + ')>0,NOT(' + any + '))', dx: DX.green });
    } else if (it.t === 'date' && it.fail === 'past' && dateCol != null) {
      var dc = '$' + colName(dateCol) + '{r}';
      r.push({ f: 'AND(ISNUMBER(' + c + '),' + c + '<INT(' + dc + '))', dx: DX.red }); r.push({ f: 'AND(ISNUMBER(' + c + '),' + c + '>=INT(' + dc + '))', dx: DX.green });
    }
    return r;
  }
  function attached(w) { return w.feat ? w.feat.n + ' (' + w.feat.ln + ')' + (w.feat.ch != null ? ' at ' + Math.round(w.feat.ch) + ' m' : '') : ''; }
  function cellOf(it, x) {
    var lib = LIB(), v = x.a[it.id];
    if (!lib.answered(it, x)) return { v: '', s: ST.text };
    if (it.t === 'num') { var n = parseFloat(v); return isFinite(n) ? { v: n, t: 'n', s: ST.num } : { v: String(v), s: ST.text }; }
    if (it.t === 'date' && /^\d{4}-\d\d-\d\d$/.test(v)) { var p = v.split('-'); return { v: serial(new Date(+p[0], +p[1] - 1, +p[2]).getTime()), t: 'n', s: ST.date }; }
    if (it.t === 'photo') return { v: (x.p[it.id] || []).length, t: 'n', s: ST.num };
    return { v: lib.answerText(it, x), s: ST.text };
  }
  /** The workbook: Summary, a sheet per form (a row per inspection, a column per question), Failed items. */
  function xlsx(rows, opt) {
    opt = opt || {};
    var lib = LIB(); if (!rows.length) { GC.toast('No inspections to export.', 'warn'); return Promise.resolve(); }
    if (!global.JSZip) { GC.toast('The Excel writer is not loaded; reload the app.', 'err'); return Promise.resolve(); }
    var used = {}, sheets = [], made = Date.now();
    var resultOf = function (x) { var k = lib.status(x).k; return k === 'fail' ? 'Failed items' : k === 'pass' ? 'Passed' : 'Draft'; };
    var t = function (v, s) { return { v: v, s: s || ST.text }; }, n = function (v, s) { return v == null || v === '' ? { v: '', s: s || ST.num } : { v: v, t: 'n', s: s || ST.num }; };
    var statusCf = function (stCol, resCol, failCol) {
      return [{ col: stCol, rules: [{ f: '{c}="Draft"', dx: DX.amber }, { f: '{c}="Complete"', dx: DX.green }] },
        { col: resCol, rules: [{ f: '{c}="Failed items"', dx: DX.red }, { f: '{c}="Passed"', dx: DX.green }, { f: '{c}="Draft"', dx: DX.amber }] },
        { col: failCol, rules: [{ f: 'AND(ISNUMBER({c}),{c}>0)', dx: DX.red }, { f: 'AND(ISNUMBER({c}),{c}=0,$' + colName(stCol) + '{r}="Complete")', dx: DX.green }] }];
    };
    // Summary
    var sum = { name: sheetName('Summary', used), first: true, freeze: 2, pre: [{ ht: 24, cells: [{ v: (opt.title || (GC.project && GC.project.name) || 'Inspections') + ' — inspections', s: ST.title }] },
      { cells: [{ v: rows.length + ' inspection' + (rows.length === 1 ? '' : 's') + ' · made ' + stamp(made) + ' by ' + lib.me() + (opt.filter ? ' · ' + opt.filter : '') + ' · colours follow each question’s fail criteria', s: ST.note }] }, { cells: [] }],
      cols: [{ h: '#', w: 5 }, { h: 'Inspection', w: 30 }, { h: 'Form', w: 26 }, { h: 'Attached to', w: 28 }, { h: 'Along it (m)', w: 10 }, { h: 'Version', w: 8 }, { h: 'Status', w: 11 }, { h: 'Result', w: 13 }, { h: 'Failed items', w: 9 }, { h: 'Inspector', w: 18 },
        { h: 'Started', w: 17 }, { h: 'Completed', w: 17 }, { h: 'Latitude', w: 12 }, { h: 'Longitude', w: 12 }, { h: 'MGA zone', w: 9 }, { h: 'Easting', w: 12 }, { h: 'Northing', w: 12 }, { h: 'Note', w: 40 }].concat(GC.lots && GC.lots.has() ? [{ h: 'Lot', w: 12 }] : []),
      rows: rows.map(function (r, i) {
        var x = r.w.insp, z = Geo.utmZone(r.w.lon), m = Geo.fromWGS84(7800 + z, [r.w.lon, r.w.lat]);
        return [n(i + 1), t(r.w.name || x.fn, ST.bold), t(x.fn), t(attached(r.w)), n(r.w.feat && r.w.feat.ch != null ? r.w.feat.ch : ''), n(x.v || 1), t(x.st === 'done' ? 'Complete' : 'Draft'), t(resultOf(x)), n(lib.tally(x).fails), t(x.by || ''),
          n(serial(x.t0), ST.dt), x.t1 ? n(serial(x.t1), ST.dt) : t(''), n(+r.w.lat.toFixed(7)), n(+r.w.lon.toFixed(7)), n(z), n(+m[0].toFixed(2)), n(+m[1].toFixed(2)), t(r.w.note || '')].concat(GC.lots && GC.lots.has() ? [t(GC.lots.of(r.w))] : []);
      }) };
    sum.cf = statusCf(6, 7, 8);
    sheets.push(sum);
    // a sheet per form
    var byForm = {}, order = [];
    rows.forEach(function (r) { var f = r.w.insp.f; if (!byForm[f]) { byForm[f] = []; order.push(f); } byForm[f].push(r); });
    order.forEach(function (fid) {
      var list = byForm[fid], cur = GC.insp.forms().filter(function (f) { return f.id === fid; })[0], qs = [], seen = {};
      var addQ = function (it) { if (it.t !== 'head' && !seen[it.id]) { seen[it.id] = 1; qs.push(it); } };
      (cur ? cur.items : []).forEach(addQ);
      list.slice().sort(function (a, b) { return (b.w.insp.v || 1) - (a.w.insp.v || 1); }).forEach(function (r) { r.w.insp.items.forEach(addQ); });
      var base = [{ h: '#', w: 5 }, { h: 'Inspection', w: 28 }, { h: 'Attached to', w: 24 }, { h: 'Status', w: 11 }, { h: 'Result', w: 13 }, { h: 'Failed items', w: 9 }, { h: 'Date', w: 17 }, { h: 'Inspector', w: 18 }], DATE = 6;
      var qcols = qs.map(function (it) {
        var rt = lib.ruleText(it), h = it.q + (it.unit ? ' (' + it.unit + ')' : '') + (it.req ? ' *' : '') + (rt ? '\nFails if ' + (it.t === 'num' || it.t === 'date' ? '' : '= ') + rt : '');
        return { h: h, w: Math.min(34, Math.max(13, Math.round(Math.max.apply(null, h.split('\n').map(function (s) { return s.length; })) * 0.55) + 4)) };
      });
      var cols = base.concat(qcols, [{ h: 'Comments', w: 50 }, { h: 'Latitude', w: 12 }, { h: 'Longitude', w: 12 }]);
      var name = (list[0].w.insp.fn);
      var sh = { name: sheetName(name, used), freeze: 2, headHt: 64, cols: cols,
        pre: [{ ht: 24, cells: [{ v: name, s: ST.title }] }, { cells: [{ v: 'One row per inspection, one column per question; the header says what fails it. Red = failed, green = passed, grey = N/A, amber = draft. Photos: the number taken.', s: ST.note }] }, { cells: [] }],
        rows: list.map(function (r, i) {
          var x = r.w.insp, mine = {}; x.items.forEach(function (it) { mine[it.id] = it; });
          var cm = x.items.filter(function (it) { return x.c[it.id]; }).map(function (it) { return it.q + ': ' + x.c[it.id]; }).join('\n');
          return [n(i + 1), t(r.w.name || x.fn, ST.bold), t(attached(r.w)), t(x.st === 'done' ? 'Complete' : 'Draft'), t(resultOf(x)), n(lib.tally(x).fails), n(serial(x.t1 || x.t0), ST.dt), t(x.by || '')]
            .concat(qs.map(function (it) { return mine[it.id] ? cellOf(mine[it.id], x) : t(''); }), [t(cm), n(+r.w.lat.toFixed(7)), n(+r.w.lon.toFixed(7))]);
        }) };
      sh.cf = statusCf(3, 4, 5).concat(qs.map(function (it, j) {
        return { col: base.length + j, rules: cfRules(it, DATE) };
      }).filter(function (c) { return c.rules.length; }));
      sheets.push(sh);
    });
    // failed items
    var fails = [];
    rows.forEach(function (r) { var x = r.w.insp; lib.tally(x).failed.forEach(function (it) { fails.push([t(r.w.name || x.fn, ST.bold), t(attached(r.w)), t(x.fn), n(serial(x.t1 || x.t0), ST.dt), t(x.by || ''), t(it.q), t(lib.answerText(it, x)), t(lib.ruleText(it)), t(x.c[it.id] || ''), n((x.p[it.id] || []).length)]); }); });
    sheets.push({ name: sheetName('Failed items', used), freeze: 1, pre: [{ ht: 24, cells: [{ v: 'Failed items (' + fails.length + ')', s: ST.title }] }, { cells: [] }],
      cols: [{ h: 'Inspection', w: 28 }, { h: 'Attached to', w: 24 }, { h: 'Form', w: 24 }, { h: 'Date', w: 17 }, { h: 'Inspector', w: 18 }, { h: 'Question', w: 40 }, { h: 'Answer', w: 16 }, { h: 'Fails if', w: 22 }, { h: 'Comment', w: 50 }, { h: 'Photos', w: 8 }],
      rows: fails, cf: [{ col: 6, rules: [{ f: 'LEN({c})>0', dx: DX.red }] }] });
    return book(sheets, { title: (order.length === 1 ? rows[0].w.insp.fn : 'Inspections') + ' Register', t: made }).then(function (b) {
      var x0 = rows[0].w.insp, one = order.length === 1, name = ((one ? x0.fn : 'Inspections') + ' ' + lib.day(made)).replace(/[\\/:*?"<>|]+/g, ' ') + '.xlsx';
      if (opt.keep) return { blob: b, name: name };
      GC.saveBlob(b, name);
    });
  }

  GC.xlsxBook = { book: book, sheetName: sheetName, serial: serial, ST: ST, DX: DX, colName: colName };
  GC.inspReport = { report: report, pdf: pdf, xlsx: xlsx, _: { rr: rr, pill: pill, kindOf: kindOf, cfRules: cfRules, fit: fit, C: C, stamp: stamp, imgJpeg: imgJpeg, photoJpeg: photoJpeg } };
  GC.insp.pdf = pdf;
  GC.insp.report = report;
  GC.insp.xlsx = xlsx;
})(window);
