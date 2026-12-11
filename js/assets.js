/* GeoCanvas web — a layer's asset table: every feature of a GIS layer as a row (name, type, chainage, its attributes),
   with search across every attribute, filters by type and by any column's value, sorting by any column, and a tap on a
   row to go to the asset on the map. Types come from common water and utility codes (SCV TYPE 1B → Scour valve) or the
   layer's type column (js/permits.js, assetType). */
(function (global) {
  'use strict';
  var GC = global.GC, esc = GC.esc;
  var SHOW = 300; // rows drawn at once; "Show more" adds more

  function nameOf(l, f) { var p = f.properties || {}; var v = p.name || p.Name || p.NAME || (l.labelField && p[l.labelField]) || p.label || p.ASSET_ID || p.ID || p.id; return v != null && v !== '' ? String(v) : ''; }
  function kindOf(g) { var t = g && g.type || ''; return /Point/.test(t) ? 'pt' : /Polygon/.test(t) ? 'poly' : 'line'; }
  function chOf(p) {
    var c = +(p.Chainage != null ? p.Chainage : p.CHAINAGE != null ? p.CHAINAGE : p.CH != null ? p.CH : p['@ch0'] != null ? p['@ch0'] : p['Start CH']);
    return isFinite(c) && (p.Chainage != null || p.CHAINAGE != null || p.CH != null || p['@ch0'] != null || p['Start CH'] != null) ? c : null;
  }
  function fmtCh(v) { var r = Math.round(Math.abs(v) * 10) / 10, k = Math.floor(r / 1000 + 1e-9), m = (r - k * 1000).toFixed(1); return (v < 0 ? '-' : '') + k + '+' + ('00000' + m).slice(-5); }
  function hidden(k) { return /^@|^(stroke|fill|marker|stroke-width|stroke-opacity|fill-opacity|marker-color|marker-size|marker-symbol|styleUrl|styleHash|icon)$/i.test(k); }

  /** Rows for a layer: [{ i, name, type, ch, kind, p, text }] and its columns. */
  function rowsOf(l) {
    var feats = (l.geojson && l.geojson.features) || [], cols = {}, order = [];
    var rows = feats.map(function (f, i) {
      var p = f.properties || {}, nm = nameOf(l, f), kd = kindOf(f.geometry);
      Object.keys(p).forEach(function (k) { if (hidden(k) || typeof p[k] === 'object') return; if (!cols[k]) { cols[k] = 1; order.push(k); } });
      var type = GC.permits && GC.permits.assetType ? GC.permits.assetType(nm, p, kd) : '';
      var text = (nm + ' ' + type + ' ' + Object.keys(p).filter(function (k) { return !hidden(k) && typeof p[k] !== 'object'; }).map(function (k) { return p[k]; }).join(' ')).toLowerCase();
      return { i: i, name: nm || '(no name)', type: type, ch: chOf(p), kind: kd, p: p, text: text };
    });
    return { rows: rows, cols: order.filter(function (k) { return !/^(name|Name|NAME)$/.test(k); }) };
  }

  function open(l) {
    if (!l || l.kind !== 'vector' || !l.geojson) return;
    var data = rowsOf(l), st = { q: '', type: '', col: '', val: '', sort: 'ch', dir: 1, show: SHOW };
    var types = {}; data.rows.forEach(function (r) { if (r.type) types[r.type] = (types[r.type] || 0) + 1; });
    var typeList = Object.keys(types).sort();
    var extra = data.cols.filter(function (k) { return !/^(type|Chainage|Start CH)$/.test(k); }).slice(0, 4);
    GC.modal('<div class="at"><h2>Assets · ' + esc(l.name) + '</h2><p class="sub">' + data.rows.length + ' features. Search any attribute, filter, sort by a column; tap a row to go to it.</p>' +
      '<div class="at-bar"><input type="search" id="at-q" placeholder="Search: name, type, any attribute (e.g. SCV, AV TYPE 1A)" autocomplete="off">' +
      '<select id="at-type"><option value="">All types</option>' + typeList.map(function (t) { return '<option value="' + esc(t) + '">' + esc(t) + ' (' + types[t] + ')</option>'; }).join('') + '</select>' +
      '<select id="at-col"><option value="">Filter by column…</option>' + data.cols.map(function (k) { return '<option value="' + esc(k) + '">' + esc(k) + '</option>'; }).join('') + '</select>' +
      '<select id="at-val" hidden></select></div>' +
      '<p class="hint" id="at-n"></p><div class="at-wrap"><table class="gb-data at-t"><thead><tr>' +
      [['name', 'Name'], ['type', 'Type'], ['ch', 'Chainage']].concat(extra.map(function (k) { return ['c:' + k, k]; })).map(function (c) { return '<th data-s="' + esc(c[0]) + '">' + esc(c[1]) + '<i></i></th>'; }).join('') +
      '</tr></thead><tbody></tbody></table></div>' +
      '<div class="actions"><button class="btn" data-a="close">Close</button></div></div>', function (el, close) {
      var q = function (s) { return el.querySelector(s); };
      var val = function (r, key) { return key === 'name' ? r.name : key === 'type' ? r.type : key === 'ch' ? r.ch : r.p[key.slice(2)]; };
      var paint = function () {
        var words = st.q.toLowerCase().split(/\s+/).filter(Boolean);
        var list = data.rows.filter(function (r) {
          if (st.type && r.type !== st.type) return false;
          if (st.col && String(r.p[st.col] == null ? '' : r.p[st.col]) !== st.val) return false;
          return words.every(function (w) { return r.text.indexOf(w) >= 0; });
        });
        list.sort(function (a, b) {
          var x = val(a, st.sort), y = val(b, st.sort);
          if (x == null || x === '') return y == null || y === '' ? a.i - b.i : 1;
          if (y == null || y === '') return -1;
          var c = typeof x === 'number' && typeof y === 'number' ? x - y : String(x).localeCompare(String(y), undefined, { numeric: true, sensitivity: 'base' });
          return c * st.dir || a.i - b.i;
        });
        q('#at-n').textContent = (list.length === data.rows.length ? list.length + ' assets' : list.length + ' of ' + data.rows.length + ' assets') + (list.length > st.show ? ' · showing the first ' + st.show : '');
        q('tbody').innerHTML = list.slice(0, st.show).map(function (r) {
          return '<tr data-i="' + r.i + '"><td><b>' + esc(r.name) + '</b></td><td>' + esc(r.type || '') + '</td><td>' + (r.ch != null ? 'CH ' + esc(fmtCh(r.ch)) + (r.kind === 'pt' ? '' : ' (start)') : '') + '</td>' +
            extra.map(function (k) { var v = r.p[k]; return '<td>' + esc(v == null ? '' : String(v).slice(0, 60)) + '</td>'; }).join('') + '</tr>';
        }).join('') + (list.length > st.show ? '<tr class="at-more"><td colspan="' + (3 + extra.length) + '"><button class="btn" data-a="more">Show ' + Math.min(SHOW, list.length - st.show) + ' more</button></td></tr>' : '');
        [].forEach.call(el.querySelectorAll('th[data-s]'), function (th) { th.querySelector('i').textContent = th.getAttribute('data-s') === st.sort ? (st.dir > 0 ? ' ▲' : ' ▼') : ''; });
      };
      q('#at-q').oninput = function () { st.q = q('#at-q').value; st.show = SHOW; paint(); };
      q('#at-type').onchange = function () { st.type = q('#at-type').value; st.show = SHOW; paint(); };
      q('#at-col').onchange = function () {
        st.col = q('#at-col').value; var vs = {}, sel = q('#at-val');
        if (!st.col) { sel.hidden = true; st.val = ''; paint(); return; }
        data.rows.forEach(function (r) { var v = r.p[st.col]; v = v == null ? '' : String(v); vs[v] = (vs[v] || 0) + 1; });
        var keys = Object.keys(vs).sort(function (a, b) { return a.localeCompare(b, undefined, { numeric: true }); }).slice(0, 500);
        sel.innerHTML = keys.map(function (v) { return '<option value="' + esc(v) + '">' + esc(v === '' ? '(empty)' : v.slice(0, 60)) + ' (' + vs[v] + ')</option>'; }).join('');
        sel.hidden = false; st.val = keys[0] || ''; st.show = SHOW; paint();
      };
      q('#at-val').onchange = function () { st.val = q('#at-val').value; st.show = SHOW; paint(); };
      el.querySelector('thead').onclick = function (e) { var th = e.target.closest('th[data-s]'); if (!th) return; var s = th.getAttribute('data-s'); if (st.sort === s) st.dir = -st.dir; else { st.sort = s; st.dir = 1; } paint(); };
      q('tbody').onclick = function (e) {
        if (e.target.closest('[data-a=more]')) { st.show += SHOW; paint(); return; }
        var tr = e.target.closest('tr[data-i]'); if (!tr) return;
        close(); if (GC.showFeature) GC.showFeature(l, +tr.getAttribute('data-i'));
      };
      q('[data-a=close]').onclick = close;
      paint(); setTimeout(function () { q('#at-q').focus(); }, 50);
    });
  }

  GC.assets = { open: open, rowsOf: rowsOf };
})(window);
