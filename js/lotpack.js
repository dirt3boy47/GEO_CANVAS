/* GeoCanvas web — Lot pack: everything recorded on one construction lot (js/lots.js) as one zip, for its conformance
   report. The lot screen › Lot pack (zip) makes:
   • <Lot> lot summary.pdf: the register's values and quantities, the lot status, acceptance test results, ITP ref and
     notes, a plan of the corridor with the lot's records numbered on it, tables of its inspections, actions and permits,
     its dilapidation status, the lot's history, and what is in the pack.
   • <Lot> register.xlsx: the lot's row of the Lot Register.
   • Inspections/: each inspection's PDF, and Inspections.xlsx (a sheet per form, the failed items).
   • Actions photo report.pdf: the lot's actions with their photos, location, category, importance and checks.
   • Permits/: each permit's PDF.
   • Dilapidation/: the lot's dilapidation reports, Excel and photos (js/dilapreport.js), when it is in Dilapidation.
   • Photos/: every original photo of the lot's actions and inspections, a folder per record, exactly as stored (so its
     SHA-256 matches its fingerprint), and Photos.csv: what each shows, when, where, by whom, and its SHA-256.
   • README.txt: what is in the pack and how to check a photo's fingerprint.
   A part that cannot be made (e.g. a photo not synced to this device yet) is listed in the README; the rest still goes in. */
(function (global) {
  'use strict';
  var GC = global.GC;
  var C = { ink: '#17201c', muted: '#5c6862', line: '#d5dbd7', band: '#17453a', zebra: '#f3f6f4', soft: '#e9efeb' };
  var W = 595.28, H = 841.89, M = 36;

  function pad(n) { return (n < 10 ? '0' : '') + n; }
  function day(t) { var d = new Date(t); return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); }
  function when(t) { if (!t) return ''; var d = new Date(t); return day(t) + ' ' + pad(d.getHours()) + ':' + pad(d.getMinutes()); }
  function me() { return GC.insp && GC.insp.lib ? GC.insp.lib.me() : 'GeoCanvas'; }
  function clean(t) { return String(t || '').replace(/[\\/:*?"<>|\u0000-\u001f]+/g, '-').replace(/\s+/g, ' ').trim().slice(0, 80); }
  function csvText(rows) {
    var q = function (v) { v = v == null ? '' : String(v); return /[",\r\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; };
    return '\ufeff' + rows.map(function (r) { return r.map(q).join(','); }).join('\r\n') + '\r\n';
  }
  /** An inspection's result in a word or two. */
  function result(x) {
    if (x.st !== 'done') return 'Draft';
    var f = GC.insp.lib.tally(x).fails; return f ? 'Failed items: ' + f : 'Passed';
  }

  // ---------- what is in the lot, numbered as on the plan ----------
  function gather(id) {
    var r = GC.lots.inLot(id), cam = GC.camera;
    var byTime = function (a, b) { return (cam ? cam.taken(a.w) - cam.taken(b.w) : 0) || ((a.w.time || 0) - (b.w.time || 0)); };
    r.insp.sort(function (a, b) { return (a.w.insp.t1 || a.w.insp.t0 || 0) - (b.w.insp.t1 || b.w.insp.t0 || 0); });
    r.actions.sort(byTime);
    r.insp.forEach(function (x, i) { x.no = 'I' + (i + 1); });
    r.actions.forEach(function (x, i) { x.no = 'A' + (i + 1); });
    r.permits.sort(function (a, b) { return String(a.p.no).localeCompare(String(b.p.no)); });
    return r;
  }

  // ---------- the plan: the corridor and its neighbours, the permits and the records, drawn as vectors (no map tiles) ----------
  function rings(g) { return !g ? [] : g.type === 'Polygon' ? [g.coordinates] : g.type === 'MultiPolygon' ? g.coordinates : []; }
  function plan(doc, x0, y0, bw, bh, w, R) {
    var L = GC.lots.layer(false), lib = GC.lots.lib, pts = [];
    var site = !w.geom && L ? (L.sites || []).filter(function (s) { return s.code === w.pipe; })[0] : null, shape = w.geom || (site && site.geom);
    rings(shape).forEach(function (p) { p[0].forEach(function (c) { pts.push(c); }); });
    R.actions.concat(R.insp).forEach(function (x) { pts.push([x.w.lon, x.w.lat]); });
    if (!pts.length && w.lat != null) pts.push([w.lon, w.lat]);
    if (!pts.length) return false;
    var lat0 = pts[0][1], k = Math.cos(lat0 * Math.PI / 180), mx = 111320 * k, my = 110574; // metres per degree
    var b = [Infinity, Infinity, -Infinity, -Infinity];
    pts.forEach(function (c) { var X = c[0] * mx, Y = c[1] * my; if (X < b[0]) b[0] = X; if (Y < b[1]) b[1] = Y; if (X > b[2]) b[2] = X; if (Y > b[3]) b[3] = Y; });
    var cx = (b[0] + b[2]) / 2, cy = (b[1] + b[3]) / 2, ext = Math.max(b[2] - b[0], (b[3] - b[1]) * bw / bh, 150) * 1.18;
    var s = bw / ext, P = function (c) { return [x0 + bw / 2 + (c[0] * mx - cx) * s, y0 + bh / 2 - (c[1] * my - cy) * s]; };
    var inBox = function (q) { return q[0] >= x0 && q[0] <= x0 + bw && q[1] >= y0 && q[1] <= y0 + bh; };
    doc.rect(x0, y0, bw, bh, '#fbfcfb', C.line, 0.8);
    doc.op('q ' + x0.toFixed(2) + ' ' + (doc.H - y0 - bh).toFixed(2) + ' ' + bw.toFixed(2) + ' ' + bh.toFixed(2) + ' re W n'); // clip to the box
    // the neighbouring lots, outlined, with their IDs
    GC.lots.lots().forEach(function (o) {
      if (o.lot === w.lot || o.gone || !o.geom || o.geom.type === 'LineString') return;
      rings(o.geom).forEach(function (p) { doc.poly(p[0].map(P), null, '#a9b4ae', 0.6); });
      var lp = o.lat != null ? P([o.lon, o.lat]) : null; if (lp && inBox(lp)) doc.text(lp[0] + 3, lp[1] - 3, o.lot, 6.5, false, C.muted);
    });
    if (site && site.geom) rings(site.geom).forEach(function (p) { doc.poly(p[0].map(P), '#eef6ee', '#2ca02c', 0.8); });
    var col = lib.crewOf(w).c;
    rings(w.geom).forEach(function (p) { doc.poly(p[0].map(P), '#f3e7dc', col, 1.6); });
    R.permits.forEach(function (x) { rings(x.p.area).forEach(function (p) { doc.poly(p[0].map(P), null, '#e8710a', 1.2); }); var c = x.p.area && x.p.area.coordinates[0][0]; if (c) { var q = P(c); doc.text(q[0] + 2, q[1] - 3, x.p.no, 6.5, true, '#b35500'); } });
    var dot = function (x, fill) { var q = P([x.w.lon, x.w.lat]); doc.circle(q[0], q[1], 7.5, '#ffffff'); doc.circle(q[0], q[1], 6.5, fill); var tw = GC.pdf.textWidth(x.no, 5.6, true); doc.text(q[0] - tw / 2, q[1] + 2, x.no, 5.6, true, '#ffffff'); };
    R.actions.forEach(function (x) { dot(x, GC.camera ? GC.camera.impOf(x.w).c : '#6b7280'); });
    R.insp.forEach(function (x) { dot(x, x.w.insp.st !== 'done' ? '#b06000' : GC.insp.lib.tally(x.w.insp).fails ? '#d62f2f' : '#1e8e3e'); });
    doc.op('Q');
    // the scale bar and north
    var nice = [10, 20, 50, 100, 200, 500, 1000, 2000, 5000].filter(function (m) { return m * s <= bw * 0.3; }).pop() || 10, sl = nice * s;
    doc.rect(x0 + 10, y0 + bh - 16, sl, 4, C.ink); doc.text(x0 + 10, y0 + bh - 20, nice >= 1000 ? nice / 1000 + ' km' : nice + ' m', 7, false, C.ink);
    doc.text(x0 + bw - 18, y0 + 16, 'N', 9, true, C.ink); doc.poly([[x0 + bw - 15, y0 + 20], [x0 + bw - 19, y0 + 30], [x0 + bw - 11, y0 + 30]], C.ink);
    return true;
  }

  // ---------- the summary PDF ----------
  function summary(id, R, parts) {
    var P = GC.pdf, w = GC.lots.get(id), L = GC.lots.layer(false), lib = GC.lots.lib, made = Date.now(), who = me();
    var doc = new P.Doc(W, H), cw = W - 2 * M, y = 0, pages = [];
    var wrap = function (t, size, bold, width) { return P.wrap(String(t == null ? '' : t), size, bold, width); };
    var fit = function (t, size, bold, width) { t = String(t == null ? '' : t); if (P.textWidth(t, size, bold) <= width) return t; while (t.length > 1 && P.textWidth(t + '…', size, bold) > width) t = t.slice(0, -1); return t + '…'; };
    var page = function () { doc.page(); pages.push(doc.p); y = M; };
    var need = function (h) { if (y + h > H - 44) { page(); doc.text(M, y + 8, id + ' (continued)', 8, true, C.muted); y += 18; return true; } return false; };
    var heading = function (t) { need(40); y += 8; doc.text(M, y + 10, t.toUpperCase(), 9, true, C.band); doc.line(M, y + 15, W - M, y + 15, C.band, 0.8); y += 24; };
    var grid = function (rows) {
      rows.filter(function (r) { return r[1] != null && r[1] !== ''; }).forEach(function (r) {
        var ls = wrap(r[1], 9, false, cw - 130); need(ls.length * 12 + 4);
        doc.text(M, y + 9, r[0], 8.2, true, C.muted); ls.forEach(function (t, i) { doc.text(M + 130, y + 9 + i * 12, t, 9, false, r[2] || C.ink); }); y += ls.length * 12 + 4;
      });
    };
    var table = function (cols, rows, colour) {
      var th = function () { doc.rect(M, y, cw, 17, C.band); var cx = M; cols.forEach(function (c) { doc.text(cx + 4, y + 11.5, fit(c[0], 6.6, true, c[1] - 6), 6.6, true, '#ffffff'); cx += c[1]; }); y += 19; };
      need(40); th();
      rows.forEach(function (r, i) {
        if (need(16)) th();
        if (i % 2) doc.rect(M, y, cw, 15, C.zebra);
        var cx = M; r.forEach(function (t, j) { doc.text(cx + 4, y + 10.5, fit(t, 7.6, j === 0, cols[j][1] - 7), 7.6, j === 0, colour ? colour(r, j) || C.ink : C.ink); cx += cols[j][1]; });
        y += 15;
      });
      y += 4;
    };
    page();
    // the band
    var st = lib.statusOf(w);
    doc.rect(0, 0, W, 92, C.band);
    doc.text(M, 28, 'LOT PACK' + (L && L.regFile ? ' · ' + L.regFile.name : ''), 8, true, '#9fd6c2');
    doc.text(M, 56, fit(id, 22, true, cw * 0.55), 22, true, '#ffffff');
    doc.text(M, 76, fit(w.desc || '', 9.5, false, cw), 9.5, false, '#d7ece4');
    var right = [GC.project && GC.project.name ? GC.project.name : '', 'Made ' + when(made) + ' by ' + who];
    right.forEach(function (t, i) { var tw = P.textWidth(t, 8.5, i === 0); doc.text(W - M - Math.min(tw, cw * 0.42), 30 + i * 13, fit(t, 8.5, i === 0, cw * 0.42), 8.5, i === 0, i ? '#cfe9df' : '#ffffff'); });
    y = 108;
    // status pill
    var pw = P.textWidth(st.n, 10, true) + 22; doc.rect(M, y, pw, 20, st.c); doc.text(M + 11, y + 13.5, st.n, 10, true, '#ffffff');
    var cnt = [R.insp.length + ' inspection' + (R.insp.length === 1 ? '' : 's'), R.actions.length + ' action' + (R.actions.length === 1 ? '' : 's'), R.permits.length + ' permit' + (R.permits.length === 1 ? '' : 's')].join(' · ');
    doc.text(M + pw + 12, y + 13.5, cnt, 9, false, C.muted); y += 30;
    heading('The lot');
    grid([['Pipeline', w.pipe ? w.pipe + (lib.pipeName(w.pipe) ? ' · ' + lib.pipeName(w.pipe) : '') : ''], ['Crew', w.crew], ['Build order', w.ord ? w.ord + ' for this crew' + (w.seq != null ? ' · ' + w.seq + ' overall' : '') : ''],
      ['KP', lib.kpRange(w)], ['Pipe length', w.len ? Math.round(w.len).toLocaleString('en-AU') + ' m' : ''], ['Baseline', w.start ? lib.day(w.start) + ' to ' + lib.day(w.finish) + (w.days != null ? ' · ' + w.days + ' working days' : '') : '']]);
    var qs = ((L && L.quals) || Object.keys(w.q || {})).filter(function (q) { return (w.q || {})[q]; });
    if (qs.length) grid([['Quantities', qs.map(function (q) { return q + ' ' + w.q[q]; }).join(' · ')]]);
    heading('Status and conformance');
    grid([['Lot status', st.n, st.n === lib.STATUS[0].n ? C.ink : st.c], ['Conformance report / ITP ref', w.itp || 'Not recorded'], ['Acceptance test results', w.tests || 'Not recorded'], ['Notes', w.notes]]);
    // the plan
    need(270); heading('Plan');
    if (plan(doc, M, y, cw, 230, w, R)) {
      y += 236;
      doc.text(M, y + 6, fit('The lot (shaded, outlined in its crew’s colour), the lots around it, permit areas (orange), and its records numbered as in the tables below. Not to survey accuracy.', 7, false, cw), 7, false, C.muted); y += 14;
    } else { doc.text(M, y + 10, 'This lot has no corridor or position in the lot plan.', 9, false, C.muted); y += 18; }
    // the records
    heading('Inspections (' + R.insp.length + ')');
    if (R.insp.length) table([['#', 26], ['INSPECTION', 150], ['FORM', 120], ['RESULT', 80], ['INSPECTOR', 76], ['DATE', cw - 452]],
      R.insp.map(function (x) { var i = x.w.insp; return [x.no, x.w.name || i.fn, i.fn, result(i), i.by || '', when(i.t1 || i.t0)]; }),
      function (r, j) { return j === 3 ? (/^Failed/.test(r[3]) ? '#d62f2f' : r[3] === 'Passed' ? '#1e8e3e' : '#b06000') : null; });
    else { doc.text(M, y + 8, 'None.', 9, false, C.muted); y += 16; }
    heading('Actions (' + R.actions.length + ')');
    if (R.actions.length) {
      var cam = GC.camera;
      table([['#', 26], ['ACTION', 160], ['CATEGORY', 86], ['IMPORTANCE', 62], ['TAKEN', 78], ['PHOTOS', 38], ['CHECKED', cw - 450]],
        R.actions.map(function (x) { var c = cam.catOf(x.l, x.w); return [x.no, x.w.name || 'Action', c ? c.name : '', cam.impOf(x.w).n, when(cam.taken(x.w)), String((x.w.photos || []).length), x.w.chk ? x.w.chk.by + ' ' + day(x.w.chk.t) : 'Not yet']; }),
        function (r, j) { return j === 3 ? (cam.IMP.filter(function (m) { return m.n === r[3]; })[0] || {}).c : j === 6 && r[6] === 'Not yet' ? '#b06000' : null; });
    } else { doc.text(M, y + 8, 'None.', 9, false, C.muted); y += 16; }
    heading('Permits (' + R.permits.length + ')');
    if (R.permits.length) {
      var PM = GC.permits;
      table([['NUMBER', 70], ['TYPE', 100], ['TITLE', 160], ['STATUS', 80], ['VALID', cw - 410]],
        R.permits.map(function (x) { var s2 = PM.status(x.p); return [x.p.no, PM.typeName(x.p.type), x.p.title || '', s2.n, PM.span(x.p)]; }),
        function (r, j) { return j === 3 ? (PM.status(R.permits.filter(function (x) { return x.p.no === r[0]; })[0].p).c) : null; });
    } else { doc.text(M, y + 8, 'None touch this lot.', 9, false, C.muted); y += 16; }
    heading('Dilapidation');
    if (R.dl) { var D = GC.dilap.lib, ds = D.LOT_ST[D.lotStage(R.dl, GC.dilap.layer(false))]; grid([['Status', ds.n, ds.c], ['Assets', String(R.assets)], ['Landholders', R.dl.lh]]); }
    else { doc.text(M, y + 8, 'This lot is not in Dilapidation.', 9, false, C.muted); y += 16; }
    // the lot's own history
    var log = (w.log || []).slice().sort(function (a, b) { return b.t - a.t; });
    if (log.length) {
      heading('History');
      table([['WHEN', 80], ['BY', 90], ['WHAT', cw - 170]], log.slice(0, 40).map(function (e) { return [when(e.t), e.by || '', e.e]; }));
      if (log.length > 40) { doc.text(M, y + 6, (log.length - 40) + ' earlier entries are in the app.', 7.5, false, C.muted); y += 12; }
    }
    // what is in the pack
    heading('In this pack');
    parts.forEach(function (p) { var ls = wrap(p[1], 8, false, cw - 160); need(ls.length * 11 + 4); doc.text(M, y + 8, fit(p[0], 8.4, true, 150), 8.4, true, C.ink); ls.forEach(function (t, i) { doc.text(M + 160, y + 8 + i * 11, t, 8, false, C.muted); }); y += ls.length * 11 + 4; });
    pages.forEach(function (pg, i) {
      doc.p = pg; doc.line(M, H - 32, W - M, H - 32, C.line, 0.6);
      var r2 = 'Page ' + (i + 1) + ' of ' + pages.length, rw = P.textWidth(r2, 7.2);
      doc.text(M, H - 20, fit('Lot pack ' + id + (GC.project && GC.project.name ? ' · ' + GC.project.name : '') + ' · made ' + when(made) + ' by ' + who, 7.2, false, cw - rw - 16), 7.2, false, C.muted);
      doc.text(W - M - rw, H - 20, r2, 7.2, false, C.muted);
    });
    return doc.blob('Lot pack ' + id);
  }

  // ---------- the zip ----------
  /** keep: resolve { blob, name, missing, problems } instead of saving it. */
  function make(id, keep) {
    var w = GC.lots.get(id);
    if (!w || !global.JSZip || !GC.pdf) { GC.toast('That lot is not in the lot register.', 'warn'); return Promise.resolve(); }
    var made = Date.now(), root = clean(id + ' lot pack ' + day(made)) + '/', z = new global.JSZip(), R = gather(id), parts = [], problems = [], missing = 0, seen = {};
    var put = function (path, blob, what, opt) { var n = path, k = 2; while (seen[n]) n = path.replace(/(\.[^./]*)?$/, ' (' + (k++) + ')$1'); seen[n] = 1; z.file(root + n, blob, opt); if (what) parts.push([n, what]); return n; };
    var step = function (label, fn) { return function () { return Promise.resolve().then(fn).catch(function (e) { problems.push(label + ': ' + (e && e.message || e)); }); }; };
    var chain = Promise.resolve(), then = function (label, fn) { chain = chain.then(step(label, fn)); };
    GC.busy('Making the lot pack for ' + id + '…');
    then('The register row', function () {
      return GC.lots.xlsx([w], true).then(function (o) { if (o) put(id + ' register.xlsx', o.blob, 'The lot’s row of the Lot Register: the register’s values with the lot status, test results and ITP ref recorded in GeoCanvas.'); });
    });
    if (R.insp.length) {
      R.insp.forEach(function (x) {
        then('Inspection ' + (x.w.name || x.w.insp.fn), function () {
          return GC.inspReport.report([{ l: x.l, w: x.w }], { keep: true }).then(function (o) { if (o) put('Inspections/' + x.no + ' ' + clean(o.name), o.blob); });
        });
      });
      then('Inspections.xlsx', function () {
        return GC.inspReport.xlsx(R.insp.map(function (x) { return { l: x.l, w: x.w }; }), { keep: true, filter: 'in lot ' + id }).then(function (o) { if (o) put('Inspections/Inspections.xlsx', o.blob); });
      });
      parts.push(['Inspections/', 'Each inspection’s PDF (numbered I1, I2… as on the plan), and Inspections.xlsx: a sheet per form and the failed items.']);
    }
    if (R.actions.length) {
      then('The actions photo report', function () {
        return GC.report.build(R.actions.map(function (x) { return { l: x.l, w: x.w }; }), { title: id + ' actions', by: me(), perPage: 2, map: true, noPhoto: true, layers: true, logo: true, register: true, locMaps: true, lookup: false, links: true })
          .then(function (o) { if (o && o.blob) put('Actions photo report.pdf', o.blob, 'The lot’s actions: a register, then each one with its photos, a location map, category, importance and who checked it.'); });
      });
    }
    if (R.permits.length) {
      R.permits.forEach(function (x) {
        then('Permit ' + x.p.no, function () { return GC.permits.pdf(x.p.id, true).then(function (o) { if (o) put('Permits/' + clean(o.name), o.blob); }); });
      });
      parts.push(['Permits/', 'Each permit whose area touches the lot, as its PDF (the form, its log, sign-ons and plan).']);
    }
    if (R.dl && GC.dilapReport) {
      then('Dilapidation', function () {
        return GC.dilapReport.zip(id, true).then(function (o) {
          if (!o) return;
          missing += o.missing || 0;
          return global.JSZip.loadAsync(o.blob).then(function (dz) {
            var jobs = [];
            dz.forEach(function (path, f) { if (f.dir) return; var rel = path.replace(/^[^/]*\//, ''); jobs.push(f.async('blob').then(function (b) { put('Dilapidation/' + rel, b, null, /\.jpg$/i.test(rel) ? { compression: 'STORE' } : undefined); })); });
            return Promise.all(jobs);
          });
        });
      });
      parts.push(['Dilapidation/', 'The lot’s dilapidation record: the pre-construction report, the close-out comparison (once started), its Excel, every original photo, Photos.csv, Assets.csv and its own README.']);
    }
    // the original photos of the actions and inspections, with their fingerprints
    var list = [];
    R.insp.concat(R.actions).forEach(function (x) {
      var dir = 'Photos/' + clean(x.no + ' ' + (x.w.name || (x.w.insp ? x.w.insp.fn : 'Action'))) + '/';
      if (x.w.insp) {
        var i = x.w.insp; (i.items || []).forEach(function (it) { var refs = (i.p || {})[it.id] || []; refs.forEach(function (r, k) { list.push({ x: x, dir: dir, what: it.q, r: r, i: k, n: refs.length }); }); });
      } else (x.w.photos || []).forEach(function (r, k, a) { list.push({ x: x, dir: dir, what: 'Photo', r: r, i: k, n: a.length }); });
    });
    if (list.length) {
      then('Photos', function () {
        GC.busy('Packing ' + list.length + ' photo' + (list.length === 1 ? '' : 's') + '…');
        return list.reduce(function (ch, p) {
          return ch.then(function () {
            return GC.photos.blob(p.r.id).then(function (b) {
              if (!b) { missing++; return; }
              p.file = put(p.dir + GC.photos.fileName(clean(p.what), p.i, p.n), b, null, { compression: 'STORE' });
            }, function () { missing++; });
          });
        }, Promise.resolve()).then(function () {
          put('Photos/Photos.csv', csvText([['File', 'Record', 'Kind', 'Question', 'Taken', 'Latitude', 'Longitude', 'GPS accuracy (m)', 'Taken by', 'SHA-256', 'In this pack']].concat(list.map(function (p) {
            var r = p.r, at = r.at || {}, w2 = p.x.w;
            return [p.file || '', p.x.no + ' ' + (w2.name || ''), w2.insp ? 'Inspection' : 'Action', p.what, when(r.t || (w2.insp ? 0 : GC.camera.taken(w2))), at.lat != null ? at.lat : w2.lat, at.lon != null ? at.lon : w2.lon, at.acc != null ? Math.round(at.acc * 10) / 10 : '', r.by || w2.by || '', r.sha || '', p.file ? 'Yes' : 'No (not on this device yet)'];
          }))));
        });
      });
      parts.push(['Photos/', 'Every original photo of the lot’s actions and inspections, a folder per record, exactly as stored; Photos.csv lists each one with its time, place, who took it and its SHA-256 fingerprint.']);
    }
    return chain.then(function () {
      GC.busy('Making the lot summary…');
      var all = [[clean(id + ' lot summary.pdf'), 'This summary: the lot, its status and conformance, a plan, its inspections, actions and permits, dilapidation and history.']].concat(parts);
      put(clean(id + ' lot summary.pdf'), summary(id, R, all));
      var nl = '\r\n', txt = 'Lot pack for ' + id + (w.desc ? ' (' + w.desc + ')' : '') + (GC.project && GC.project.name ? ' — ' + GC.project.name : '') + nl +
        'Made ' + when(made) + ' by ' + me() + ' with GeoCanvas. Lot status: ' + GC.lots.lib.statusOf(w).n + '.' + nl + nl +
        all.map(function (p) { return p[0] + nl + '    ' + p[1]; }).join(nl) + nl + 'README.txt' + nl + '    This file.' + nl + nl +
        'Which records are in the lot: actions and inspections in the lot’s corridor (or within 60 m of it), or put in the lot on their card; permits whose area touches the corridor.' + nl + nl +
        'Checking that a photo has not been altered since it was taken: compute its SHA-256 and compare it with Photos.csv.' + nl +
        '    Windows:  certutil -hashfile "photo.jpg" SHA256' + nl + '    macOS:    shasum -a 256 "photo.jpg"' + nl + '    Linux:    sha256sum "photo.jpg"' + nl +
        (missing ? nl + missing + ' photo' + (missing === 1 ? ' was' : 's were') + ' not on the device that made this pack (not synced to it yet); Photos.csv lists ' + (missing === 1 ? 'it' : 'them') + '.' + nl : '') +
        (problems.length ? nl + 'Could not be made:' + nl + problems.map(function (p) { return '    ' + p; }).join(nl) + nl : '');
      z.file(root + 'README.txt', txt);
      return z.generateAsync({ type: 'blob', compression: 'DEFLATE' });
    }).then(function (b) {
      GC.busy(null);
      var out = { blob: b, name: root.slice(0, -1) + '.zip', missing: missing, problems: problems, photos: list.length };
      if (keep) return out;
      GC.saveBlob(b, out.name);
      if (missing || problems.length) GC.toast((missing ? missing + ' photo' + (missing === 1 ? ' is' : 's are') + ' not on this device yet. ' : '') + (problems.length ? problems.length + ' part' + (problems.length === 1 ? '' : 's') + ' could not be made. ' : '') + 'The README in the pack lists them.', 'warn', 9000);
      else GC.toast('Lot pack for ' + id + ' ready.', 'ok');
    }, function (e) { GC.busy(null); if (keep) throw e; GC.toast('Could not make the lot pack: ' + e.message, 'err'); });
  }

  GC.lotPack = { make: make, _test: { gather: gather } };
})(window);
