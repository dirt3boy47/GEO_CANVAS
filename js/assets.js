/* GeoCanvas web — a layer's asset table, like a spreadsheet: every feature of a GIS layer as a row with every column
   (name, type, chainage, position or size, and all its attributes). Each column heading filters like Excel's AutoFilter
   (sort, search, tick values, a number range); a search box looks across every column; columns can be hidden; a tap
   on a row goes to the asset on the map; "Show only these on the map" hides the rest of the layer's features; and
   Excel (.xlsx) exports the rows as filtered, with the same columns, Excel's own filters and a frozen heading row.
   Types come from common water and utility codes (SCV TYPE 1B → Scour valve) or the layer's type column (js/permits.js). */
(function (global) {
  'use strict';
  var GC = global.GC, esc = GC.esc, Geo = global.Geo;
  var SHOW = 300, MAXVALS = 1000;

  function nameOf(l, f) { var p = f.properties || {}; var v = p.name || p.Name || p.NAME || (l.labelField && p[l.labelField]) || p.label || p.ASSET_ID || p.ID || p.id; return v != null && v !== '' ? String(v) : ''; }
  function kindOf(g) { var t = g && g.type || ''; return /Point/.test(t) ? 'pt' : /Polygon/.test(t) ? 'poly' : 'line'; }
  function hidden(k) { return /^@|^(stroke|fill|marker|stroke-width|stroke-opacity|fill-opacity|marker-color|marker-size|marker-symbol|styleUrl|styleHash|icon|visibility|gx_media_links)$/i.test(k); }
  /** A stored value as shown: empty for "no value" placeholders (±1.797e308 and other huge numbers some programs write). */
  function clean(v) {
    if (v == null) return null;
    if (typeof v === 'number') return isFinite(v) && Math.abs(v) < 1e38 ? v : null;
    if (typeof v === 'object') return null;
    var s = String(v); if (s === '') return null;
    if (/^-?\d+(\.\d+)?(e[+-]?\d+)?$/i.test(s.trim()) && Math.abs(+s) >= 1e38) return null;
    return v;
  }
  function chOf(p) { var c = clean(p.Chainage != null ? p.Chainage : p.CHAINAGE != null ? p.CHAINAGE : p.CH != null ? p.CH : p['@ch0'] != null ? p['@ch0'] : p['Start CH']); return c != null && isFinite(+c) ? +c : null; }
  function fmtCh(v) { var r = Math.round(Math.abs(v) * 10) / 10, k = Math.floor(r / 1000 + 1e-9), m = (r - k * 1000).toFixed(1); return 'CH ' + (v < 0 ? '-' : '') + k + '+' + ('00000' + m).slice(-5); }
  function zoneOf(lon) { return Math.floor((lon + 180) / 6) + 1; }
  function firstPt(g) { var c = g && g.coordinates; while (c && Array.isArray(c[0])) c = c[0]; return c && c.length >= 2 ? c : null; }

  /** Rows and columns of a layer. Columns: [{ k, h, num, calc }]; rows: [{ i, v: { key: value }, text }]. */
  function table(l) {
    var feats = (l.geojson && l.geojson.features) || [], keys = [], seen = {}, zone = null;
    feats.forEach(function (f) { Object.keys(f.properties || {}).forEach(function (k) { if (!seen[k] && !hidden(k)) { seen[k] = 1; keys.push(k); } }); var q = !zone && firstPt(f.geometry); if (q) zone = zoneOf(q[0]); });
    var code = zone ? 7800 + zone : null, mga = code && Geo.CRS[code];
    var cols = [{ k: '#name', h: 'Name' }, { k: '#type', h: 'Type' }, { k: '#ch', h: 'Chainage', num: 1 }];
    var rows = feats.map(function (f, i) {
      var p = f.properties || {}, kd = kindOf(f.geometry), v = { '#name': nameOf(l, f) || '(no name)', '#ch': chOf(p) };
      v['#type'] = GC.permits && GC.permits.assetType ? GC.permits.assetType(v['#name'], p, kd) || null : null;
      keys.forEach(function (k) { v[k] = clean(p[k]); });
      var g = f.geometry;
      try {
        if (kd === 'pt') { var c = firstPt(g); if (c) { if (mga) { var e = Geo.fromWGS84(code, c); v['#e'] = Math.round(e[0] * 1000) / 1000; v['#n'] = Math.round(e[1] * 1000) / 1000; } if (c.length > 2 && isFinite(c[2])) v['#z'] = Math.round(c[2] * 1000) / 1000; } }
        else if (kd === 'line') { var ls = g.type === 'LineString' ? [g.coordinates] : g.coordinates; v['#len'] = Math.round(ls.reduce(function (s, x) { return s + Geo.pathLength(x); }, 0) * 100) / 100; }
        else { var ps = g.type === 'Polygon' ? [g.coordinates] : g.coordinates; v['#area'] = Math.round(ps.reduce(function (s, pp) { return s + pp.reduce(function (t, r, j) { var a = Math.abs(Geo.ringArea(r)); return t + (j ? -a : a); }, 0); }, 0) * 10) / 10; }
      } catch (e) { /* a geometry it cannot measure */ }
      return { i: i, v: v };
    });
    var any = function (k) { return rows.some(function (r) { return r.v[k] != null && r.v[k] !== ''; }); };
    if (any('#e')) cols.push({ k: '#e', h: 'Easting (MGA' + zone + ')', num: 1, calc: 1 }, { k: '#n', h: 'Northing (MGA' + zone + ')', num: 1, calc: 1 });
    if (any('#z')) cols.push({ k: '#z', h: 'RL (m)', num: 1, calc: 1 });
    if (any('#len')) cols.push({ k: '#len', h: 'Length (m)', num: 1, calc: 1 });
    if (any('#area')) cols.push({ k: '#area', h: 'Area (m²)', num: 1, calc: 1 });
    keys.forEach(function (k) { if (/^(name|Name|NAME)$/.test(k) && cols[0]) return; cols.push({ k: k, h: k, num: rows.every(function (r) { var x = r.v[k]; return x == null || typeof x === 'number'; }) && any(k) ? 1 : 0 }); });
    cols.forEach(function (c) { c.empty = !any(c.k); });
    rows.forEach(function (r) { r.text = cols.map(function (c) { var x = r.v[c.k]; return x == null ? '' : c.k === '#ch' ? fmtCh(x) : String(x); }).join('\u0001').toLowerCase(); });
    return { cols: cols, rows: rows };
  }
  function show(c, x) { if (x == null || x === '') return ''; if (c.k === '#ch') return fmtCh(x); if (typeof x === 'number') return String(Math.round(x * 1e6) / 1e6); return String(x); }
  function key(x) { return x == null || x === '' ? '\u0000' : String(x); } // a value as a filter key ('\u0000' = blanks)

  function open(l) {
    if (!l || l.kind !== 'vector' || !l.geojson) return;
    var T = table(l), st = { q: '', f: {}, sort: '#ch', dir: 1, show: SHOW, off: {} };
    T.cols.forEach(function (c) { if (c.empty) st.off[c.k] = 1; });
    if (!T.rows.some(function (r) { return r.v['#ch'] != null; })) st.sort = '#name';
    GC.modal('<div class="at"><h2>Assets · ' + esc(l.name) + '</h2><p class="sub">' + T.rows.length + ' features. Filter with ▾ on any column (like Excel), search everything, tap a row to go to it.</p>' +
      '<div class="at-bar"><input type="search" id="at-q" placeholder="Search every column (e.g. SCV, AV TYPE 1A)" autocomplete="off">' +
      '<button class="btn" data-a="cols">Columns…</button><button class="btn" data-a="clear" hidden>Clear filters</button></div>' +
      '<div class="at-chips" id="at-chips"></div><p class="hint" id="at-n"></p>' +
      '<div class="at-wrap"><table class="gb-data at-t"><thead><tr></tr></thead><tbody></tbody></table></div>' +
      '<div class="actions"><button class="btn" data-a="only">Show only these on the map</button><button class="btn" data-a="all" hidden>Show all on the map</button><span class="spacer"></span><button class="btn" data-a="xlsx">Excel (.xlsx)</button><button class="btn primary" data-a="close">Close</button></div></div>', function (el, close) {
      var q = function (s) { return el.querySelector(s); }, pop = null;
      var colsOn = function () { return T.cols.filter(function (c) { return !st.off[c.k]; }); };
      var pass = function (r, skip) {
        for (var k in st.f) {
          if (k === skip) continue;
          var f = st.f[k], x = r.v[k];
          if (f.vals && !f.vals[key(x)]) return false;
          if (f.min != null && !(x != null && +x >= f.min)) return false;
          if (f.max != null && !(x != null && +x <= f.max)) return false;
          if (f.txt && String(x == null ? '' : show({ k: k }, x)).toLowerCase().indexOf(f.txt) < 0) return false;
        }
        if (st.q) { var ws = st.q.split(/\s+/); for (var i = 0; i < ws.length; i++) if (ws[i] && r.text.indexOf(ws[i]) < 0) return false; }
        return true;
      };
      var list = function () {
        var out = T.rows.filter(function (r) { return pass(r); }), c = T.cols.filter(function (x) { return x.k === st.sort; })[0];
        if (c) out.sort(function (a, b) {
          var x = a.v[c.k], y = b.v[c.k];
          if (x == null || x === '') return y == null || y === '' ? a.i - b.i : 1;
          if (y == null || y === '') return -1;
          var d = typeof x === 'number' && typeof y === 'number' ? x - y : String(x).localeCompare(String(y), undefined, { numeric: true, sensitivity: 'base' });
          return d * st.dir || a.i - b.i;
        });
        return out;
      };
      var shown = [];
      var paint = function () {
        var cs = colsOn(); shown = list();
        q('thead tr').innerHTML = cs.map(function (c) { var on = !!st.f[c.k]; return '<th data-k="' + esc(c.k) + '"' + (c.num ? ' class="num"' : '') + '><span data-s="' + esc(c.k) + '">' + esc(c.h) + (st.sort === c.k ? (st.dir > 0 ? ' ▲' : ' ▼') : '') + '</span><button class="at-f' + (on ? ' on' : '') + '" data-f="' + esc(c.k) + '" aria-label="Filter ' + esc(c.h) + '">▾</button></th>'; }).join('');
        q('tbody').innerHTML = shown.slice(0, st.show).map(function (r) {
          return '<tr data-i="' + r.i + '">' + cs.map(function (c, j) { var t = show(c, r.v[c.k]); return '<td' + (c.num ? ' class="num"' : '') + ' title="' + esc(t) + '">' + (j ? esc(t) : '<b>' + esc(t) + '</b>') + '</td>'; }).join('') + '</tr>';
        }).join('') + (shown.length > st.show ? '<tr class="at-more"><td colspan="' + cs.length + '"><button class="btn" data-a="more">Show ' + Math.min(SHOW, shown.length - st.show) + ' more</button></td></tr>' : '');
        q('#at-n').textContent = (shown.length === T.rows.length ? shown.length + ' rows' : shown.length + ' of ' + T.rows.length + ' rows') + (shown.length > st.show ? ' · showing the first ' + st.show : '') + ' · ' + cs.length + ' of ' + T.cols.length + ' columns';
        var fk = Object.keys(st.f);
        q('#at-chips').innerHTML = fk.map(function (k) { var c = T.cols.filter(function (x) { return x.k === k; })[0], f = st.f[k]; return '<span class="at-chip">' + esc((c ? c.h : k) + ': ' + desc(c, f)) + '<button data-x="' + esc(k) + '" aria-label="Remove this filter">✕</button></span>'; }).join('');
        q('[data-a=clear]').hidden = !fk.length && !st.q;
        q('[data-a=all]').hidden = !Object.keys(l.hiddenFeats || {}).length;
      };
      var desc = function (c, f) {
        var bits = [];
        if (f.vals) { var ks = Object.keys(f.vals); bits.push(ks.length <= 3 ? ks.map(function (k) { return k === '\u0000' ? '(blanks)' : c && c.k === '#ch' ? fmtCh(+k) : k; }).join(', ') : ks.length + ' values'); }
        if (f.min != null || f.max != null) bits.push((f.min != null ? '≥ ' + f.min : '') + (f.min != null && f.max != null ? ' and ' : '') + (f.max != null ? '≤ ' + f.max : ''));
        if (f.txt) bits.push('contains “' + f.txt + '”');
        return bits.join('; ');
      };
      /** The AutoFilter of one column: sort, search, tick values, a number range. */
      var filterPop = function (k, btn) {
        closePop();
        var c = T.cols.filter(function (x) { return x.k === k; })[0], f = st.f[k] || {}, counts = {}, order = [];
        T.rows.forEach(function (r) { if (!pass(r, k)) return; var kk = key(r.v[k]); if (!(kk in counts)) { counts[kk] = 0; order.push(kk); } counts[kk]++; });
        order.sort(function (a, b) { if (a === '\u0000') return 1; if (b === '\u0000') return -1; return c.num ? +a - +b : a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' }); });
        var many = order.length > MAXVALS, vals = order.slice(0, MAXVALS);
        pop = document.createElement('div'); pop.className = 'at-pop';
        pop.innerHTML = '<div class="at-pop-h"><b>' + esc(c.h) + '</b></div>' +
          '<div class="at-pop-row"><button class="btn" data-o="asc">Sort ' + (c.num ? 'smallest to largest' : 'A → Z') + '</button><button class="btn" data-o="desc">Sort ' + (c.num ? 'largest to smallest' : 'Z → A') + '</button></div>' +
          (c.num ? '<div class="at-pop-row"><label>From <input type="number" data-r="min" step="any" value="' + (f.min != null ? f.min : '') + '"></label><label>to <input type="number" data-r="max" step="any" value="' + (f.max != null ? f.max : '') + '"></label></div>' : '') +
          '<input type="search" class="at-pop-q" placeholder="Search the values" autocomplete="off">' +
          '<label class="at-pop-all"><input type="checkbox" data-all checked> (Select all)</label>' +
          '<div class="at-pop-list">' + vals.map(function (v) { var on = !f.vals || f.vals[v]; return '<label><input type="checkbox" data-v="' + esc(v) + '"' + (on ? ' checked' : '') + '> <span>' + esc(v === '\u0000' ? '(Blanks)' : c.k === '#ch' ? fmtCh(+v) : show(c, c.num ? +v : v)) + '</span><small>' + counts[v] + '</small></label>'; }).join('') + '</div>' +
          (many ? '<p class="hint">' + order.length + ' different values: the first ' + MAXVALS + ' are listed; search to find others.</p>' : '') +
          '<div class="at-pop-row at-pop-end"><button class="btn" data-o="clear">Clear</button><span class="spacer"></span><button class="btn" data-o="cancel">Cancel</button><button class="btn primary" data-o="ok">OK</button></div>';
        el.appendChild(pop);
        var r = btn.getBoundingClientRect(), box = el.getBoundingClientRect(), w = Math.min(320, box.width - 16);
        pop.style.width = w + 'px'; pop.style.left = Math.max(8, Math.min(box.width - w - 8, r.right - box.left - w)) + 'px'; pop.style.top = (r.bottom - box.top + el.scrollTop + 4) + 'px';
        var boxes = function () { return [].slice.call(pop.querySelectorAll('[data-v]')); }, all = pop.querySelector('[data-all]');
        var sync = function () { var bs = boxes().filter(function (b) { return b.parentNode.style.display !== 'none'; }); all.checked = bs.every(function (b) { return b.checked; }); all.indeterminate = !all.checked && bs.some(function (b) { return b.checked; }); };
        sync();
        all.onchange = function () { boxes().forEach(function (b) { if (b.parentNode.style.display !== 'none') b.checked = all.checked; }); };
        pop.querySelector('.at-pop-list').onchange = sync;
        pop.querySelector('.at-pop-q').oninput = function () { var t = this.value.toLowerCase(); boxes().forEach(function (b) { b.parentNode.style.display = !t || b.parentNode.textContent.toLowerCase().indexOf(t) >= 0 ? '' : 'none'; }); sync(); };
        pop.onclick = function (e) {
          var o = e.target.closest('[data-o]'); if (!o) return; o = o.getAttribute('data-o');
          if (o === 'asc' || o === 'desc') { st.sort = k; st.dir = o === 'asc' ? 1 : -1; closePop(); paint(); return; }
          if (o === 'cancel') { closePop(); return; }
          if (o === 'clear') { delete st.f[k]; closePop(); st.show = SHOW; paint(); return; }
          var nf = {}, bs = boxes(), t = pop.querySelector('.at-pop-q').value.trim().toLowerCase();
          var picked = bs.filter(function (b) { return b.checked && b.parentNode.style.display !== 'none'; });
          if (picked.length < bs.length || t) { if (!picked.length) { GC.toast('Tick at least one value.', 'warn'); return; } nf.vals = {}; picked.forEach(function (b) { nf.vals[b.getAttribute('data-v')] = 1; }); }
          if (many && t && picked.length === bs.filter(function (b) { return b.parentNode.style.display !== 'none'; }).length) { delete nf.vals; nf.txt = t; } // values beyond the list: filter by the search text instead
          var mn = pop.querySelector('[data-r=min]'), mx = pop.querySelector('[data-r=max]');
          if (mn && mn.value !== '') nf.min = +mn.value; if (mx && mx.value !== '') nf.max = +mx.value;
          if (Object.keys(nf).length) st.f[k] = nf; else delete st.f[k];
          closePop(); st.show = SHOW; paint();
        };
      };
      var closePop = function () { if (pop && pop.parentNode) pop.parentNode.removeChild(pop); pop = null; };
      var colsPop = function (btn) {
        closePop(); pop = document.createElement('div'); pop.className = 'at-pop';
        pop.innerHTML = '<div class="at-pop-h"><b>Columns</b></div><div class="at-pop-row"><button class="btn" data-o="all">Show all</button><button class="btn" data-o="filled">Hide empty</button></div><div class="at-pop-list">' +
          T.cols.map(function (c) { return '<label><input type="checkbox" data-c="' + esc(c.k) + '"' + (st.off[c.k] ? '' : ' checked') + '> <span>' + esc(c.h) + '</span>' + (c.empty ? '<small>empty</small>' : '') + '</label>'; }).join('') + '</div><div class="at-pop-row at-pop-end"><span class="spacer"></span><button class="btn primary" data-o="ok">Done</button></div>';
        el.appendChild(pop);
        var r = btn.getBoundingClientRect(), box = el.getBoundingClientRect(), w = Math.min(300, box.width - 16);
        pop.style.width = w + 'px'; pop.style.left = Math.max(8, Math.min(box.width - w - 8, r.left - box.left)) + 'px'; pop.style.top = (r.bottom - box.top + el.scrollTop + 4) + 'px';
        pop.onchange = function (e) { var k = e.target.getAttribute('data-c'); if (!k) return; if (e.target.checked) delete st.off[k]; else st.off[k] = 1; if (!colsOn().length) { e.target.checked = true; delete st.off[k]; } paint(); };
        pop.onclick = function (e) {
          var o = e.target.closest('[data-o]'); if (!o) return; o = o.getAttribute('data-o');
          if (o === 'all') st.off = {}; else if (o === 'filled') { st.off = {}; T.cols.forEach(function (c) { if (c.empty) st.off[c.k] = 1; }); }
          if (o === 'ok') { closePop(); return; }
          [].forEach.call(pop.querySelectorAll('[data-c]'), function (b) { b.checked = !st.off[b.getAttribute('data-c')]; }); paint();
        };
      };
      q('#at-q').oninput = function () { st.q = q('#at-q').value.trim().toLowerCase(); st.show = SHOW; paint(); };
      q('thead').onclick = function (e) {
        var fb = e.target.closest('[data-f]'); if (fb) { e.stopPropagation(); filterPop(fb.getAttribute('data-f'), fb); return; }
        var sb = e.target.closest('[data-s]'); if (!sb) return; var k = sb.getAttribute('data-s'); if (st.sort === k) st.dir = -st.dir; else { st.sort = k; st.dir = 1; } paint();
      };
      q('#at-chips').onclick = function (e) { var x = e.target.closest('[data-x]'); if (!x) return; delete st.f[x.getAttribute('data-x')]; paint(); };
      q('tbody').onclick = function (e) {
        if (e.target.closest('[data-a=more]')) { st.show += SHOW; paint(); return; }
        var tr = e.target.closest('tr[data-i]'); if (!tr) return;
        close(); if (GC.showFeature) GC.showFeature(l, +tr.getAttribute('data-i'));
      };
      q('[data-a=cols]').onclick = function (e) { e.stopPropagation(); colsPop(q('[data-a=cols]')); };
      q('[data-a=clear]').onclick = function () { st.f = {}; st.q = ''; q('#at-q').value = ''; paint(); };
      q('[data-a=only]').onclick = function () {
        var keep = {}; shown.forEach(function (r) { keep[r.i] = 1; }); l.hiddenFeats = {};
        T.rows.forEach(function (r) { if (!keep[r.i]) l.hiddenFeats[r.i] = 1; });
        GC.renderLayer(l); GC.applyLayerState(); GC.markDirty(l.id); GC.refreshLayers(); paint();
        GC.toast('The map shows the ' + shown.length + ' rows of the table; ' + (T.rows.length - shown.length) + ' are hidden.', 'ok', 5000);
      };
      q('[data-a=all]').onclick = function () { l.hiddenFeats = {}; GC.renderLayer(l); GC.applyLayerState(); GC.markDirty(l.id); GC.refreshLayers(); paint(); GC.toast('All of “' + l.name + '” is shown again.', 'ok'); };
      q('[data-a=xlsx]').onclick = function () {
        GC.busy('Making the workbook…');
        workbook(l, T, colsOn(), list(), st, function (c, f) { return desc(c, f); }).then(function () { GC.busy(null); }, function (e) { GC.busy(null); GC.toast('Could not make the workbook: ' + e.message, 'err'); });
      };
      el.addEventListener('click', function (e) { if (pop && !pop.contains(e.target) && !e.target.closest('[data-f],[data-a=cols]')) closePop(); });
      q('[data-a=close]').onclick = close;
      paint(); setTimeout(function () { q('#at-q').focus(); }, 50);
    });
  }

  /** The rows as filtered, in the columns shown, as an Excel workbook: a title, the filters used, then the table. */
  function workbook(l, T, cs, rows, st, desc) {
    var X = GC.xlsxBook; if (!X) return Promise.reject(new Error('The Excel writer is not loaded; reload the app.'));
    var S = X.ST, used = {}, made = new Date();
    var cell = function (c, x) {
      if (x == null || x === '') return { v: '', s: S.text };
      if (c.k === '#ch') return { v: x, t: 'n', s: S.num };
      if (typeof x === 'number') return { v: x, t: 'n', s: S.num };
      var s = String(x), m = /^(\d{4})-(\d\d)-(\d\d)$/.exec(s);
      if (m) return { v: X.serial(new Date(+m[1], +m[2] - 1, +m[3]).getTime()), t: 'n', s: S.date };
      return { v: s, s: S.text };
    };
    var width = function (c) { var n = c.h.length; rows.slice(0, 200).forEach(function (r) { var t = show(c, r.v[c.k]); if (t.length > n) n = t.length; }); return Math.min(48, Math.max(9, Math.round(n * 1.05) + 2)); };
    var f = Object.keys(st.f).map(function (k) { var c = T.cols.filter(function (x) { return x.k === k; })[0]; return (c ? c.h : k) + ': ' + desc(c, st.f[k]); });
    if (st.q) f.unshift('Search: “' + st.q + '”');
    var sheet = { name: X.sheetName(l.name, used), first: true, freeze: 1, headHt: 20,
      pre: [{ ht: 24, cells: [{ v: l.name + ' · assets', s: S.title }] }, { cells: [{ v: rows.length + ' of ' + T.rows.length + ' rows · ' + (f.length ? 'filtered by ' + f.join('; ') : 'no filters') + ' · GeoCanvas ' + made.toLocaleString('en-AU'), s: S.note }] }, { cells: [] }],
      cols: cs.map(function (c) { return { h: c.k === '#ch' ? 'Chainage (m)' : c.h, w: width(c) }; }),
      rows: rows.map(function (r) { return cs.map(function (c) { return c.k === '#name' ? { v: show(c, r.v[c.k]), s: S.bold } : cell(c, r.v[c.k]); }); }) };
    return X.book([sheet], { title: l.name + ' Asset Register', t: made.getTime() }).then(function (b) { GC.saveBlob(b, (l.name + ' assets ' + made.toISOString().slice(0, 10)).replace(/[\\/:*?"<>|]+/g, ' ') + '.xlsx'); });
  }

  GC.assets = { open: open, table: table, clean: clean };
})(window);
