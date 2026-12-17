/* GeoCanvas web — Lots: the project's lot register. A lot is a construction lot (e.g. PWG-OC01: one crew, one run of
   pipe between two KPs; RHF-FL03: one discipline at a facility; PHW-HT01: a hydrotest). Lots in GeoCanvas mean these
   lots only.
   • Import (owners and admins): the lot register workbook (.xlsx, its "Lot Register" sheet: Lot ID, description,
     pipeline, crew, construct order, KP from / to, pipe length, baseline start / finish, working days, overall order,
     the quantities, lot status, acceptance test results, conformance report / ITP ref) and the lot plan (.kmz / .kml:
     each lot's corridor, matched by its Lot ID; the facility sites; the alignment and KP markers). Importing a newer
     register updates what the register says (description, dates, quantities…) and records each change in the lot's
     history; what the team recorded (status, test results, ITP ref, notes) is kept. A lot no longer in the register is
     flagged, never deleted.
   • On the map: each lot's corridor coloured by crew (or by status), with its Lot ID; tap it for the lot.
   • Register: every lot in one table (search, pipeline, crew, status, when), sorted by construct order; the lot screen
     shows the register values and the lot plan's notes, and the team records the lot status (owners and admins), the
     acceptance test results, the conformance report / ITP ref and notes, each change kept in its history.
   • Summary: lots, pipe length, working days, quantities and statuses by crew and pipeline (the Crew Summary sheet).
   • Excel: the Lot Register (the register's own columns, with the team's status and results) and the Crew Summary.
   The register lives in the team's workspace (a waypoints layer, lotreg: true, id "lots", one item per lot keyed by its
   Lot ID, so two devices that import at once make one lot; edits merge field by field, js/camera.js combine). It is
   never part of the app's code or its public repository.
   GC.lots.at(lat, lon) gives the lot at a place: the corridor it is inside, else the nearest within 60 m. */
(function (global) {
  'use strict';
  var GC = global.GC, Geo = global.Geo, map = GC.map, $ = GC.$, esc = GC.esc;
  var LID = 'lots';
  var STATUS = [
    { n: 'Not yet assessed', c: '#8a8f98' }, { n: 'Guaranteed', c: '#1e63d6' }, { n: 'Conforming', c: '#2e9e44' }, { n: 'Non-conforming', c: '#d93025' }
  ];
  var CREWS = {
    'Open Cut': { c: '#e61e1e', s: 'OC' }, 'Special Crossings': { c: '#ff8000', s: 'SX' }, 'Trenchless': { c: '#d400d4', s: 'TL' },
    'Facilities': { c: '#2ca02c', s: 'FL' }, 'Hydrotest': { c: '#1e63d6', s: 'HT' }
  };
  /** The register's columns: header (as in the workbook) → field. Columns not named here between "Overall Construct
      order" and "Lot status" are quantities, kept by their header. */
  var COLS = [['Lot ID', 'lot'], ['Lot Description', 'desc'], ['Pipeline', 'pipe'], ['Crew', 'crew'], ['Construct order (this crew)', 'ord'], ['KP from', 'kp0'], ['KP to', 'kp1'],
    ['Pipe length (m)', 'len'], ['Start', 'start'], ['Finish', 'finish'], ['Working days', 'days'], ['Overall Construct order', 'seq']];
  var TEAM = [['Lot status', 'status'], ['Summary of acceptance test results', 'tests'], ['Conformance report / ITP ref', 'itp']];
  var REG_F = ['desc', 'pipe', 'crew', 'ord', 'kp0', 'kp1', 'len', 'start', 'finish', 'days', 'seq'];
  var FIELD_N = { desc: 'Description', pipe: 'Pipeline', crew: 'Crew', ord: 'Construct order', kp0: 'KP from', kp1: 'KP to', len: 'Pipe length', start: 'Baseline start', finish: 'Baseline finish', days: 'Working days', seq: 'Overall construct order', status: 'Lot status', tests: 'Acceptance test results', itp: 'Conformance report / ITP ref', notes: 'Notes' };
  var st = { tab: 'register', q: '', pipe: '', crew: '', status: '', when: '', sort: 'seq', dir: 1 };

  function me() { var s = GC.settings || {}, c = s.cloud || {}, u = c.user || {}; return u.name || u.email || c.device || s.lastName || 'This device'; }
  function isAdmin() { var t = GC.cloud && GC.cloud.team && GC.cloud.team(); return !t || !t.role || t.role === 'owner' || t.role === 'admin'; }
  function logE(w, e) { w.log = (w.log || []).concat([{ id: global.Ink.uid(), t: Date.now(), by: me(), e: e }]); }
  function q3(v) { return '“' + v + '”'; }
  function pipeName(p, l) { return ((l || layer(false) || {}).pipes || {})[p] || ''; }
  function crewOf(w) { return CREWS[w.crew] || { c: '#6d4c41', s: '?' }; }
  function statusOf(w) { var n = w.status || STATUS[0].n; return STATUS.filter(function (s) { return s.n.toLowerCase() === String(n).toLowerCase(); })[0] || { n: n, c: '#8a8f98' }; }

  // ---------- the layer ----------
  function layer(create) {
    var l = GC.project && GC.project.layers.filter(function (x) { return x.kind === 'waypoints' && x.lotreg; })[0];
    if (!l && create && GC.project) {
      l = { id: LID, name: 'Lots', kind: 'waypoints', visible: true, opacity: 1, locked: false, color: '#e61e1e', lotreg: true, waypoints: [], created: Date.now() };
      // under the drawn layers (just above any imagery): a tap on a pipe or a photo pin over a lot still reaches it
      var ls = GC.project.layers, at = 0;
      ls.forEach(function (x, i) { if (/^(raster|service|libmap|stub)$/.test(x.kind)) at = i + 1; });
      ls.splice(at, 0, l); GC.renderLayer(l); GC.applyLayerState(); GC.markDirty(l.id); GC.refreshLayers();
    }
    return l;
  }
  function lots(l) { return ((l || layer(false) || {}).waypoints || []).filter(function (w) { return w.k === 'clot'; }); }
  function get(id, l) { return lots(l).filter(function (w) { return w.lot === id; })[0] || null; }
  function lotTime(id) { var h = 0; for (var i = 0; i < id.length; i++) h = (Math.imul(h, 31) + id.charCodeAt(i)) | 0; return -(Math.abs(h) + 1); }
  function save(l) { GC.renderLayer(l); GC.applyLayerState(); GC.markDirty(l.id, true); GC.refreshLayers(true); if (GC.saveNow) GC.saveNow(); }
  function bySeq(a, b) { return ((a.seq == null ? 1e9 : a.seq) - (b.seq == null ? 1e9 : b.seq)) || String(a.lot).localeCompare(String(b.lot)); }

  // ---------- formatting ----------
  var MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  /** Dates are kept as 'YYYY-MM-DD' (a baseline date, not a moment): shown as 22 Feb 27. */
  function day(s) { if (!s) return ''; var m = /^(\d{4})-(\d\d)-(\d\d)/.exec(s); return m ? +m[3] + ' ' + MON[+m[2] - 1] + ' ' + m[1].slice(2) : String(s); }
  function kp(v) { return v == null || v === '' ? '' : typeof v === 'number' ? 'KP' + v.toFixed(3) : String(v); }
  function kpRange(w) { return w.kp0 == null || typeof w.kp0 !== 'number' ? '' : kp(w.kp0) + ' – ' + (typeof w.kp1 === 'number' ? w.kp1.toFixed(3) : w.kp1 || ''); }
  function metres(v) { return v ? Math.round(v).toLocaleString('en-AU') + ' m' : ''; }
  function today() { var d = new Date(); return d.getFullYear() + '-' + (d.getMonth() < 9 ? '0' : '') + (d.getMonth() + 1) + '-' + (d.getDate() < 10 ? '0' : '') + d.getDate(); }
  function addDays(s, n) { var d = new Date(s + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); }
  /** Where a lot is in its baseline: 'now' (today is within its dates), 'soon' (starts within 14 days), 'done', 'later'. */
  function whenOf(w, t) {
    t = t || today();
    if (!w.start) return '';
    if (w.finish && w.finish < t) return 'done';
    if (w.start <= t) return 'now';
    return w.start <= addDays(t, 14) ? 'soon' : 'later';
  }
  var WHEN = [['now', 'Underway now (baseline)'], ['soon', 'Starting in the next 14 days'], ['later', 'Later'], ['done', 'Finished (baseline)']];

  // ---------- reading the register (.xlsx) ----------
  function xmlDoc(s) { return new DOMParser().parseFromString(s, 'application/xml'); }
  function kidsNS(el, name) { return [].filter.call(el.getElementsByTagName('*'), function (x) { return x.localName === name; }); }
  function colIndex(ref) { var m = /^([A-Z]+)/.exec(ref), n = 0; for (var i = 0; i < m[1].length; i++) n = n * 26 + m[1].charCodeAt(i) - 64; return n - 1; }
  /** An .xlsx file → { names: [sheet names], rows(name) → [[values]] } with each cell's saved value (formulas: their last
      result). Dates stay Excel serial numbers. */
  function readXlsx(buf) {
    return global.JSZip.loadAsync(buf).then(function (z) {
      var f = function (p) { var e = z.file(p); return e ? e.async('string') : Promise.resolve(''); };
      return Promise.all([f('xl/workbook.xml'), f('xl/_rels/workbook.xml.rels'), f('xl/sharedStrings.xml')]).then(function (r) {
        if (!r[0]) throw new Error('This is not an Excel workbook (.xlsx).');
        var wb = xmlDoc(r[0]), rel = xmlDoc(r[1] || '<r/>'), ss = [], targets = {};
        if (r[2]) kidsNS(xmlDoc(r[2]), 'si').forEach(function (si) { ss.push(kidsNS(si, 't').map(function (t) { return t.textContent; }).join('')); });
        kidsNS(rel, 'Relationship').forEach(function (x) { targets[x.getAttribute('Id')] = x.getAttribute('Target'); });
        var sheets = kidsNS(wb, 'sheet').map(function (s) {
          var id = s.getAttribute('r:id') || s.getAttributeNS('http://schemas.openxmlformats.org/officeDocument/2006/relationships', 'id'), t = targets[id] || '';
          return { name: s.getAttribute('name'), path: t.charAt(0) === '/' ? t.slice(1) : 'xl/' + t.replace(/^\.\//, '') };
        });
        var cache = {};
        return {
          names: sheets.map(function (s) { return s.name; }),
          rows: function (name) {
            var s = sheets.filter(function (x) { return x.name === name; })[0];
            if (!s) return Promise.resolve([]);
            if (cache[name]) return Promise.resolve(cache[name]);
            return f(s.path).then(function (xml) {
              var out = [];
              kidsNS(xmlDoc(xml), 'row').forEach(function (row) {
                var ri = (+row.getAttribute('r') || out.length + 1) - 1, vals = [];
                kidsNS(row, 'c').forEach(function (c, ci) {
                  var ref = c.getAttribute('r'), j = ref ? colIndex(ref) : ci, t = c.getAttribute('t'), v = kidsNS(c, 'v')[0], val = null;
                  if (t === 'inlineStr') val = kidsNS(c, 't').map(function (x) { return x.textContent; }).join('');
                  else if (v) { var tx = v.textContent; val = t === 's' ? ss[+tx] : t === 'str' || t === 'e' ? tx : t === 'b' ? tx === '1' : tx === '' ? null : isNaN(+tx) ? tx : +tx; }
                  vals[j] = val;
                });
                out[ri] = vals;
              });
              for (var i = 0; i < out.length; i++) if (!out[i]) out[i] = [];
              cache[name] = out; return out;
            });
          }
        };
      });
    });
  }
  function serialDay(v) {
    if (typeof v === 'number' && v > 20000 && v < 80000) return new Date(Math.round((v - 25569) * 86400000)).toISOString().slice(0, 10);
    if (typeof v === 'string' && /^\d{4}-\d\d-\d\d/.test(v)) return v.slice(0, 10);
    return v == null || v === '' ? null : String(v);
  }
  function numOr(v) { return typeof v === 'number' ? v : v == null || v === '' || /^n\/?a$/i.test(String(v).trim()) ? null : isNaN(+v) ? String(v) : +v; }
  function txt(v) { return v == null ? '' : String(v).trim(); }
  /** The register's rows from a workbook: the sheet with a "Lot ID" header (the "Lot Register" sheet first). */
  function registerRows(book) {
    var order = book.names.slice().sort(function (a, b) { return (/lot register/i.test(b) ? 1 : 0) - (/lot register/i.test(a) ? 1 : 0); });
    var tryAt = function (i) {
      if (i >= order.length) throw new Error('No sheet in this workbook has a "Lot ID" column.');
      return book.rows(order[i]).then(function (rows) {
        for (var h = 0; h < Math.min(rows.length, 30); h++) {
          var hr = (rows[h] || []).map(function (c) { return txt(c).toLowerCase(); });
          if (hr.indexOf('lot id') < 0) continue;
          var at = function (name) { return hr.indexOf(name.toLowerCase()); };
          var qa = at('Overall Construct order'), qb = at('Lot status'), quals = [];
          if (qa >= 0 && qb > qa) for (var j = qa + 1; j < qb; j++) if (hr[j]) quals.push({ n: txt(rows[h][j]), j: j });
          var out = [];
          for (var r = h + 1; r < rows.length; r++) {
            var row = rows[r] || [], id = txt(row[at('Lot ID')]);
            if (!id) { if (out.length) break; continue; }
            if (!/^[A-Z]{2,4}-[A-Z]{1,3}\d+/i.test(id)) continue;
            var w = { lot: id };
            COLS.forEach(function (c) { var j = at(c[0]); if (j < 0 || c[1] === 'lot') return; var v = row[j]; w[c[1]] = c[1] === 'start' || c[1] === 'finish' ? serialDay(v) : /^(kp0|kp1|len|days|seq)$/.test(c[1]) ? numOr(v) : txt(v); });
            w.q = {}; quals.forEach(function (q) { var v = numOr(row[q.j]); if (v != null) w.q[q.n] = v; });
            TEAM.forEach(function (c) { var j = at(c[0]); if (j >= 0 && txt(row[j])) w['x_' + c[1]] = txt(row[j]); });
            out.push(w);
          }
          return { sheet: order[i], rows: out, quals: quals.map(function (q) { return q.n; }) };
        }
        return tryAt(i + 1);
      });
    };
    return tryAt(0);
  }

  // ---------- reading the lot plan (.kmz / .kml) ----------
  function coordsOf(el) { var c = kidsNS(el, 'coordinates')[0]; return c ? c.textContent.trim().split(/\s+/).map(function (p) { var a = p.split(',').map(Number); return [Math.round(a[0] * 1e7) / 1e7, Math.round(a[1] * 1e7) / 1e7]; }).filter(function (a) { return isFinite(a[0]) && isFinite(a[1]); }) : []; }
  /** The description balloon as plain lines (its tables flattened: "Label: value"). */
  function plainText(html) {
    if (!html) return '';
    var d = document.implementation.createHTMLDocument(''), b = d.createElement('div'); b.innerHTML = html;
    [].forEach.call(b.querySelectorAll('script,style,img'), function (x) { x.remove(); });
    // line breaks and blocks inside a cell become " · ", so "Lot 1 of 14<br>After it: …" stays readable
    [].forEach.call(b.querySelectorAll('br'), function (x) { x.replaceWith(d.createTextNode(' · ')); });
    [].forEach.call(b.querySelectorAll('div,p,li'), function (x) { x.appendChild(d.createTextNode(' · ')); });
    var clean = function (t) { return t.replace(/\s+/g, ' ').replace(/(\s*·\s*)+/g, ' · ').replace(/^\s*·\s*|\s*·\s*$/g, '').trim(); };
    var cellText = function (td) { var c = td.cloneNode(true); [].forEach.call(c.querySelectorAll('table'), function (t) { t.remove(); }); return clean(c.textContent); }; // a table inside a cell: its own rows follow
    var lines = [];
    [].forEach.call(b.querySelectorAll('tr'), function (tr) { var c = [].map.call(tr.children, cellText).filter(Boolean); if (c.length) lines.push(c.length > 1 ? c[0] + ': ' + c.slice(1).join(' · ') : c[0]); });
    if (!lines.length) lines = b.textContent.split(/\n+/).map(clean).filter(Boolean);
    return lines.join('\n').slice(0, 6000);
  }
  function folderOf(pm) { for (var p = pm.parentNode; p && p.localName; p = p.parentNode) if (p.localName === 'Folder') { var n = kidsNS(p, 'name')[0]; return n ? n.textContent : ''; } return ''; }
  /** The lot plan: { lots: {ID: {geom, label:[lon,lat], info}}, sites: [{code, name, geom}], align: {PHW: [[lon,lat]…]}, kps: [{pipe, kp, at}] }. */
  function readPlan(text) {
    var dom = xmlDoc(text), out = { lots: {}, sites: [], align: {}, kps: [], pipes: {} };
    // the pipelines' and facilities' names, from their folders: "ABC - Town to Town (26 lots)", "Town facility (ABC) - 10 lots"
    kidsNS(dom, 'Folder').forEach(function (f) { var n = kidsNS(f, 'name')[0], t = n ? n.textContent.trim() : '', m = /^([A-Z]{3})\s+-\s+(.+?)\s*\(\d+ lots?\)/.exec(t) || /^(.+?facility)\s*\(([A-Z]{3})\)/i.exec(t);
      if (m) { if (/facility/i.test(m[1])) out.pipes[m[2]] = m[1]; else out.pipes[m[1]] = m[2]; } });
    if (dom.getElementsByTagName('parsererror').length) throw new Error('The lot plan could not be read (not KML).');
    kidsNS(dom, 'Placemark').forEach(function (pm) {
      var nmEl = kidsNS(pm, 'name')[0], name = nmEl ? nmEl.textContent.trim() : '', folder = folderOf(pm), dEl = kidsNS(pm, 'description')[0];
      var polys = kidsNS(pm, 'Polygon').map(function (pg) {
        var outer = kidsNS(pg, 'outerBoundaryIs')[0], inner = kidsNS(pg, 'innerBoundaryIs');
        return [coordsOf(outer || pg)].concat(inner.map(coordsOf)).filter(function (r) { return r.length > 2; });
      }).filter(function (p) { return p.length; });
      var lines = kidsNS(pm, 'LineString').map(coordsOf).filter(function (r) { return r.length > 1; });
      var pts = kidsNS(pm, 'Point').map(coordsOf).filter(function (r) { return r.length; }).map(function (r) { return r[0]; });
      var m = /^([A-Z]{2,4}-[A-Z]{1,3}\d+[A-Za-z]?)\b/.exec(name);
      if (m) {
        var geom = polys.length ? (polys.length === 1 ? { type: 'Polygon', coordinates: polys[0] } : { type: 'MultiPolygon', coordinates: polys }) : lines.length ? { type: 'LineString', coordinates: lines[0] } : null;
        out.lots[m[1]] = { geom: geom, label: pts[0] || null, info: plainText(dEl ? dEl.textContent : '') };
      } else if (/facility/i.test(folder) && polys.length) {
        var code = /\(([A-Z]{2,4})\)/.exec(folder);
        out.sites.push({ code: code ? code[1] : name, name: name.replace(/\s*\(indicative\)\s*/i, ''), geom: { type: 'Polygon', coordinates: polys[0] } });
      } else if (/alignment/i.test(folder) && lines.length) {
        var p = /\b(PHW|PWG|[A-Z]{3})\b/.exec(name); if (p) out.align[p[1]] = lines[0];
      } else if (/KP markers/i.test(folder) && pts.length) {
        var k = /\b([A-Z]{3})\s*KP\s*([\d.]+)/.exec(name); if (k) out.kps.push({ pipe: k[1], kp: +k[2], at: pts[0] });
      }
    });
    return out;
  }
  function planFrom(file) {
    var lower = file.name.toLowerCase();
    if (/\.kml$/.test(lower)) return file.text().then(readPlan);
    return file.arrayBuffer().then(function (b) { return global.JSZip.loadAsync(b); }).then(function (z) {
      var k = Object.keys(z.files).filter(function (n) { return /\.kml$/i.test(n); }).sort(function (a, b) { return (/doc\.kml$/i.test(b) ? 1 : 0) - (/doc\.kml$/i.test(a) ? 1 : 0); })[0];
      if (!k) throw new Error(file.name + ' has no KML inside.');
      return z.file(k).async('string').then(readPlan);
    });
  }

  // ---------- importing ----------
  /** Reads the chosen files: { reg: {rows, quals, sheet, file}, plan: {…, file} } (either may be missing). */
  function readFiles(files) {
    var out = {}, jobs = [];
    [].forEach.call(files, function (f) {
      if (/\.xlsx$/i.test(f.name)) jobs.push(f.arrayBuffer().then(readXlsx).then(registerRows).then(function (r) { r.file = f.name; out.reg = r; }));
      else if (/\.(kmz|kml)$/i.test(f.name)) jobs.push(planFrom(f).then(function (p) { p.file = f.name; out.plan = p; }));
    });
    if (!jobs.length) return Promise.reject(new Error('Choose the lot register (.xlsx) and/or the lot plan (.kmz or .kml).'));
    return Promise.all(jobs).then(function () { return out; });
  }
  function same(a, b) { return JSON.stringify(a == null ? null : a) === JSON.stringify(b == null ? null : b); }
  function shown(f, v) { return v == null || v === '' ? '—' : f === 'start' || f === 'finish' ? day(v) : f === 'kp0' || f === 'kp1' ? kp(v) : String(v); }
  /** What importing would do: { add: [ids], change: [{id, what: [text]}], gone: [ids], shapes: n, noShape: [ids] }. */
  function plan(data, l) {
    var cur = {}, res = { add: [], change: [], gone: [], shapes: 0, noShape: [] };
    lots(l).forEach(function (w) { cur[w.lot] = w; });
    var ids = data.reg ? data.reg.rows.map(function (r) { return r.lot; }) : Object.keys(cur);
    ids.forEach(function (id) {
      var r = data.reg && data.reg.rows.filter(function (x) { return x.lot === id; })[0], w = cur[id], p = data.plan && data.plan.lots[id];
      if (p && (p.geom || p.label)) res.shapes++; else if (data.plan && !(w && (w.geom || w.lat != null))) res.noShape.push(id);
      if (!w) { if (r) res.add.push(id); return; }
      var what = [];
      if (r) REG_F.forEach(function (f) { if (!same(w[f], r[f])) what.push(FIELD_N[f] + ' ' + shown(f, w[f]) + ' → ' + shown(f, r[f])); });
      if (r && !same(w.q || {}, r.q || {})) what.push('Quantities');
      if (p && p.geom && !same(w.geom, p.geom)) what.push('Boundary');
      if (what.length) res.change.push({ id: id, what: what });
    });
    if (data.reg) Object.keys(cur).forEach(function (id) { if (ids.indexOf(id) < 0 && !cur[id].gone) res.gone.push(id); });
    return res;
  }
  function apply(data, l) {
    l = l || layer(true); forget();
    var pv = plan(data, l), stamp = { t: Date.now(), by: me() };
    if (data.reg) { l.quals = data.reg.quals; l.regFile = { name: data.reg.file, t: stamp.t, by: stamp.by, n: data.reg.rows.length }; }
    if (data.plan) {
      l.planFile = { name: data.plan.file, t: stamp.t, by: stamp.by };
      if (data.plan.sites.length) l.sites = data.plan.sites;
      if (Object.keys(data.plan.align).length) l.align = data.plan.align;
      if (data.plan.kps.length) l.kps = data.plan.kps;
      if (Object.keys(data.plan.pipes).length) l.pipes = data.plan.pipes;
    }
    var rows = data.reg ? data.reg.rows : lots(l).map(function (w) { return { lot: w.lot }; });
    rows.forEach(function (r) {
      var w = get(r.lot, l), isNew = !w, fields = [];
      if (isNew) { w = { k: 'clot', time: lotTime(r.lot), lot: r.lot, created: stamp.t }; l.waypoints.push(w); }
      if (data.reg) {
        REG_F.forEach(function (f) { if (!same(w[f], r[f])) { if (r[f] == null || r[f] === '') delete w[f]; else w[f] = r[f]; fields.push(f); } });
        if (!same(w.q || {}, r.q || {})) { w.q = r.q; fields.push('q'); }
        TEAM.forEach(function (c) { var v = r['x_' + c[1]]; if (v && !w[c[1]]) { w[c[1]] = v; fields.push(c[1]); } }); // the workbook's own status / results: only where the team has recorded none
        if (w.gone) { delete w.gone; fields.push('gone'); }
      }
      var p = data.plan && data.plan.lots[r.lot];
      if (p) {
        if (p.geom && !same(w.geom, p.geom)) { w.geom = p.geom; fields.push('geom'); }
        var at = p.label || (p.geom ? centre(p.geom) : null);
        if (at && (w.lon !== at[0] || w.lat !== at[1])) { w.lon = at[0]; w.lat = at[1]; fields.push('lat', 'lon'); }
        if (p.info && w.info !== p.info) { w.info = p.info; fields.push('info'); }
      }
      if (w.lat == null) { // a facility lot with no point of its own: its site
        var site = (l.sites || []).filter(function (s) { return s.code === w.pipe; })[0], c = site && centre(site.geom);
        if (c) { w.lon = c[0]; w.lat = c[1]; fields.push('lat', 'lon'); }
      }
      if (isNew) logE(w, 'Added from ' + (data.reg ? data.reg.file : data.plan.file));
      else { var ch = pv.change.filter(function (x) { return x.id === r.lot; })[0]; if (ch) logE(w, 'Updated from ' + (data.reg ? data.reg.file : data.plan.file) + ': ' + ch.what.join('; ')); }
      if (fields.length || isNew) GC.camera.touch(w, fields.concat(isNew ? [] : ['log']));
    });
    pv.gone.forEach(function (id) { var w = get(id, l); w.gone = { t: stamp.t, file: data.reg.file }; logE(w, 'Not in ' + data.reg.file); GC.camera.touch(w, ['gone', 'log']); });
    save(l);
    return pv;
  }
  function importDialog(back) {
    if (!GC.project) return;
    if (!isAdmin()) { GC.toast('Only an owner or admin of the team can import the lot register.', 'warn'); return; }
    var l0 = layer(false), hadPlan = !!(l0 && l0.planFile), hadReg = lots(l0).length > 0;
    var slot = function (id, n, what, acc, cur) {
      return '<div class="lt-pick"><label class="btn" for="' + id + '">' + n + '</label><div class="grow"><b>' + what + '</b><small class="lt-f" data-f="' + id + '">' + esc(cur) + '</small></div>' +
        '<input type="file" id="' + id + '" accept="' + acc + '" multiple hidden></div>';
    };
    GC.modal('<div class="dl lt-imp"><h2>Import the lot register</h2><p class="sub">Choose the lot register workbook and the lot plan that goes with it: the register has the lots, the plan has their shapes on the map. Importing a newer register updates the lots and keeps what the team recorded (status, test results, ITP ref, notes); each change is kept in the lot’s history.</p>' +
      slot('lt-reg', 'Choose…', 'Lot register (.xlsx)', '.xlsx,.kmz,.kml', hadReg ? 'Now: ' + (l0.regFile ? l0.regFile.name : lots(l0).length + ' lots') + ' (choose a newer one to update it)' : 'Not chosen') +
      slot('lt-plan', 'Choose…', 'Lot plan (.kmz or .kml)', '.kmz,.kml,.xlsx', hadPlan ? 'Now: ' + l0.planFile.name + ' (choose a newer one to update it)' : 'Not chosen') +
      '<p class="hint">The register is kept in this project (and your team’s workspace), never in the GeoCanvas app itself.</p>' +
      '<div class="lt-prev"></div><div class="row-btns"><button class="btn" data-a="no">Cancel</button><button class="btn primary" data-a="go" disabled>Import</button></div></div>', function (el, close) {
      var data = null, prev = el.querySelector('.lt-prev'), go = el.querySelector('[data-a=go]'), files = { reg: null, plan: null }, seq = 0;
      el.querySelector('[data-a=no]').onclick = function () { close(); if (back) back(); };
      var read = function () {
        var fs = [files.reg, files.plan].filter(Boolean), my = ++seq;
        el.querySelector('[data-f=lt-reg]').textContent = files.reg ? files.reg.name : hadReg ? 'Kept as it is' : 'Not chosen';
        el.querySelector('[data-f=lt-plan]').textContent = files.plan ? files.plan.name : hadPlan ? 'Kept as it is' : 'Not chosen';
        data = null; go.disabled = true;
        if (!fs.length) { prev.innerHTML = ''; return; }
        prev.innerHTML = '<p class="hint">Reading…</p>';
        readFiles(fs).then(function (d) {
          if (my !== seq) return;
          data = d; var pv = plan(d, layer(false)), r = d.reg, p = d.plan, kinds = {};
          if (r) r.rows.forEach(function (x) { kinds[x.crew] = (kinds[x.crew] || 0) + 1; });
          var needReg = !r && !hadReg, needPlan = !p && !hadPlan;
          prev.innerHTML = '<ul class="lt-sum">' + (r ? '<li><b>' + r.rows.length + ' lots</b> in ' + esc(r.file) + ' (' + esc(r.sheet) + '): ' + esc(Object.keys(kinds).map(function (k) { return kinds[k] + ' ' + k; }).join(', ')) + '</li>' : '') +
            (p ? '<li><b>' + pv.shapes + ' lot shapes</b> in ' + esc(p.file) + (p.sites.length ? ', ' + p.sites.length + ' facility site' + (p.sites.length === 1 ? '' : 's') : '') + (Object.keys(p.align).length ? ', the alignment' : '') + (p.kps.length ? ', ' + p.kps.length + ' KP markers' : '') + '</li>' : '') +
            (pv.add.length ? '<li>' + pv.add.length + ' new lot' + (pv.add.length === 1 ? '' : 's') + '</li>' : '') +
            (pv.change.length ? '<li>' + pv.change.length + ' lot' + (pv.change.length === 1 ? '' : 's') + ' changed: ' + esc(pv.change.slice(0, 6).map(function (c) { return c.id; }).join(', ')) + (pv.change.length > 6 ? '…' : '') + '</li>' : '') +
            (pv.gone.length ? '<li class="warn">' + pv.gone.length + ' lot' + (pv.gone.length === 1 ? ' is' : 's are') + ' not in this register: ' + esc(pv.gone.join(', ')) + ' (kept, flagged)</li>' : '') +
            (pv.noShape.length && p ? '<li class="warn">No shape in the lot plan for ' + esc(pv.noShape.slice(0, 8).join(', ')) + (pv.noShape.length > 8 ? '…' : '') + '</li>' : '') +
            (!pv.add.length && !pv.change.length && !pv.gone.length && lots().length ? '<li>Nothing has changed.</li>' : '') +
            (needReg ? '<li class="warn">Choose the lot register too: the plan only has the shapes.</li>' : '') +
            (needPlan ? '<li class="warn">Choose the lot plan (.kmz) too: without it the lots have no shapes, so the map and Dilapidation can’t place them.</li>' : '') + '</ul>';
          go.disabled = needReg || needPlan;
          go.textContent = r && p ? 'Import the register and plan' : r ? 'Import the register' : 'Import the plan';
        }).catch(function (err) { if (my === seq) prev.innerHTML = '<p class="hint warn">' + esc(err.message || String(err)) + '</p>'; });
      };
      // either picker takes either file (or both at once): each goes to its slot by its type
      ['lt-reg', 'lt-plan'].forEach(function (id) {
        el.querySelector('#' + id).onchange = function (e) {
          [].forEach.call(e.target.files, function (f) { if (/\.xlsx$/i.test(f.name)) files.reg = f; else if (/\.km[lz]$/i.test(f.name)) files.plan = f; });
          e.target.value = ''; read();
        };
      });
      go.onclick = function () {
        if (!data) return;
        var pv = apply(data);
        close(); GC.toast('Lot register imported: ' + lots().length + ' lots' + (pv.change.length ? ', ' + pv.change.length + ' changed' : '') + '.', 'ok');
        open('register');
      };
    });
  }

  // ---------- geometry ----------
  function rings(g) { return !g ? [] : g.type === 'Polygon' ? [g.coordinates] : g.type === 'MultiPolygon' ? g.coordinates : []; }
  function inRing(pt, r) { var ins = false; for (var i = 0, j = r.length - 1; i < r.length; j = i++) { var a = r[i], b = r[j]; if ((a[1] > pt[1]) !== (b[1] > pt[1]) && pt[0] < (b[0] - a[0]) * (pt[1] - a[1]) / (b[1] - a[1]) + a[0]) ins = !ins; } return ins; }
  function inside(pt, g) { return rings(g).some(function (poly) { return poly.length && inRing(pt, poly[0]) && !poly.slice(1).some(function (h) { return inRing(pt, h); }); }); }
  function centre(g) {
    var pts = g.type === 'Point' ? [g.coordinates] : g.type === 'LineString' ? g.coordinates : [].concat.apply([], rings(g).map(function (p) { return p[0] || []; }));
    if (!pts.length) return null;
    if (g.type === 'LineString') return pts[Math.floor(pts.length / 2)];
    var b = pts.reduce(function (b, c) { return [Math.min(b[0], c[0]), Math.min(b[1], c[1]), Math.max(b[2], c[0]), Math.max(b[3], c[1])]; }, [Infinity, Infinity, -Infinity, -Infinity]);
    var c = [(b[0] + b[2]) / 2, (b[1] + b[3]) / 2];
    if (inside(c, g)) return c;
    var best = null; pts.forEach(function (q) { var d = Math.hypot(q[0] - c[0], q[1] - c[1]); if (!best || d < best.d) best = { d: d, q: q }; });
    return best.q;
  }
  /** Metres from a point to a polygon's edges or a line (flat-earth near the point, ample for a few hundred metres). */
  function distTo(pt, g) {
    var k = Math.cos(pt[1] * Math.PI / 180), M = 111320, best = Infinity;
    var seg = function (a, b) {
      var ax = (a[0] - pt[0]) * k * M, ay = (a[1] - pt[1]) * M, bx = (b[0] - pt[0]) * k * M, by = (b[1] - pt[1]) * M, dx = bx - ax, dy = by - ay, L2 = dx * dx + dy * dy;
      var t = L2 ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / L2)) : 0; best = Math.min(best, Math.hypot(ax + t * dx, ay + t * dy));
    };
    var line = function (cs) { for (var i = 1; i < cs.length; i++) seg(cs[i - 1], cs[i]); };
    if (g.type === 'LineString') line(g.coordinates); else rings(g).forEach(function (p) { p.forEach(line); });
    return best;
  }
  function areaOf(g) { var a = 0; rings(g).forEach(function (p) { a += Math.abs(Geo.ringArea(p[0])); }); return a; }
  /** The lot at a place: { lot, d } (d: 0 inside its corridor, else metres to it, at most `within`, default 60 m), or null.
      Hydrotest lots (a whole pipeline) are never the answer; inside two corridors, the smaller one (a bore). */
  function at(lat, lon, within) {
    var pt = [lon, lat], inn = [], near = null;
    lots().forEach(function (w) {
      if (w.gone || !w.geom || w.crew === 'Hydrotest' || w.geom.type === 'LineString') return;
      if (inside(pt, w.geom)) inn.push(w);
      else { var d = distTo(pt, w.geom); if (d <= (within || 60) && (!near || d < near.d)) near = { lot: w, d: Math.round(d) }; }
    });
    if (inn.length) return { lot: inn.sort(function (a, b) { return areaOf(a.geom) - areaOf(b.geom); })[0], d: 0 };
    return near;
  }

  // ---------- every record's lot (js/camera.js actions and inspections, js/permits.js permits) ----------
  var memo = {};
  function forget() { memo = {}; }
  /** Whether the project has a lot register. */
  function has() { return lots().length > 0; }
  /** The Lot ID at a place ('' when none): the corridor it is in, or one within 60 m. */
  function idAt(lat, lon) {
    if (lat == null || lon == null || !has()) return '';
    var k = (+lat).toFixed(6) + ',' + (+lon).toFixed(6);
    if (!(k in memo)) { var r = at(+lat, +lon); memo[k] = r ? r.lot.lot : ''; }
    return memo[k];
  }
  /** A record's construction lot ('' for none): the one chosen for it (w.lot; '-' = no lot), else where it is. */
  function of(w) {
    if (!w || !has()) return '';
    if (w.lot === '-') return '';
    if (w.lot) return w.lot;
    return idAt(w.lat, w.lon);
  }
  /** The lots an area or line touches (its corners and centre: in a corridor, the lot covering most of them first). */
  function idsIn(g) {
    if (!g || !has()) return [];
    var pts = []; (function walk(c) { if (typeof c[0] === 'number') pts.push(c); else c.forEach(walk); })(g.coordinates || []);
    if (!pts.length) return [];
    var n = 0, sx = 0, sy = 0; pts.forEach(function (c) { sx += c[0]; sy += c[1]; n++; });
    var mid = [sx / n, sy / n], count = {};
    pts.concat([mid]).forEach(function (c) {
      lots().forEach(function (w) { if (!w.gone && w.geom && w.crew !== 'Hydrotest' && w.geom.type !== 'LineString' && inside(c, w.geom)) count[w.lot] = (count[w.lot] || 0) + 1; });
    });
    var ids = Object.keys(count).sort(function (a, b) { return count[b] - count[a] || (a < b ? -1 : 1); });
    if (!ids.length) { var m = idAt(mid[1], mid[0]); if (m) ids = [m]; }
    return ids;
  }
  /** A Lot ID with its description: "TST-OC01 · East end to the creek bore" */
  function label(id) { var w = id ? get(id) : null; return id ? id + (w && w.desc ? ' · ' + w.desc : '') : ''; }
  /** Whether a Lot ID passes a lot filter ('' = any, '-' = no lot, else that lot). */
  function match(sel, id) { return !sel || (sel === '-' ? !id : id === sel); }
  /** A lot filter <select>: Any lot, No lot, then the lots these records are in (register order). */
  function filterHtml(domId, sel, ids) {
    var seen = {}; ids.forEach(function (i) { if (i) seen[i] = 1; }); if (sel && sel !== '-') seen[sel] = 1;
    var list = Object.keys(seen).map(function (i) { return get(i) || { lot: i }; }).sort(bySeq);
    return '<select id="' + domId + '" title="Construction lot"><option value="">Any lot</option><option value="-"' + (sel === '-' ? ' selected' : '') + '>No lot</option>' +
      list.map(function (w) { return '<option value="' + esc(w.lot) + '"' + (w.lot === sel ? ' selected' : '') + '>' + esc(w.lot) + '</option>'; }).join('') + '</select>';
  }
  /** A record's lot picker: Automatic (from where it is), No lot, or a lot of the register. */
  function pickHtml(w, attrs) {
    var auto = idAt(w.lat, w.lon), cur = w.lot || '';
    return '<select data-k="lot"' + (attrs || '') + '><option value="">Automatic: ' + esc(auto || 'no lot here') + '</option><option value="-"' + (cur === '-' ? ' selected' : '') + '>No lot</option>' +
      lots().filter(function (x) { return !x.gone || x.lot === cur; }).sort(bySeq).map(function (x) { return '<option value="' + esc(x.lot) + '"' + (x.lot === cur ? ' selected' : '') + '>' + esc(x.lot + (x.desc ? ' · ' + x.desc.slice(0, 48) : '')) + '</option>'; }).join('') + '</select>';
  }

  // ---------- on the map ----------
  function colourOf(w, l) { return (l && l.by === 'status') ? statusOf(w).c : crewOf(w).c; }
  function render(l, v) {
    forget();
    var flip = function (q) { return [q[1], q[0]]; };
    (l.sites || []).forEach(function (s) {
      rings(s.geom).forEach(function (poly) { v.group.addLayer(L.polygon(poly.map(function (r) { return r.map(flip); }), { pane: v.pn, renderer: v.renderer, gcl: l.id, color: CREWS.Facilities.c, weight: 2, dashArray: '5 4', fillColor: CREWS.Facilities.c, fillOpacity: 0.08, interactive: false })); });
    });
    // the longest lots first: when labels crowd (zoomed out), theirs are the ones kept (js/fastdraw.js leaves out a label that would overlap)
    lots(l).slice().sort(function (a, b) { return (a.gone ? 1 : 0) - (b.gone ? 1 : 0) || (b.len || 0) - (a.len || 0); }).forEach(function (w) {
      var c = colourOf(w, l), dim = !!w.gone;
      if (w.geom && w.geom.type === 'LineString') {
        if (w.crew !== 'Hydrotest') v.group.addLayer(L.polyline(w.geom.coordinates.map(flip), { pane: v.pn, renderer: v.renderer, gcl: l.id, color: c, weight: 4, opacity: dim ? 0.35 : 0.9, interactive: false }));
        if (w.crew === 'Hydrotest') return; // a whole pipeline: in the register, not drawn over every lot
      } else rings(w.geom).forEach(function (poly) { // tap a corridor for its lot
        var shp = L.polygon(poly.map(function (r) { return r.map(flip); }), { pane: v.pn, renderer: v.renderer, gcl: l.id, color: '#ffffff', weight: 1.2, fillColor: c, fillOpacity: dim ? 0.12 : 0.42, interactive: false });
        shp._gcWp = w; v.group.addLayer(shp);
      });
      if (w.lat == null) return;
      if (w.geom) { v.labels.push({ ll: L.latLng(w.lat, w.lon), text: w.lot, kind: 'center' }); return; }
      // a facility lot (a point at its site): a badge in its crew's colour
      var s = statusOf(w), tw = Math.round(16 + w.lot.length * 6.8);
      var badge = L.marker([w.lat, w.lon], { pane: v.pn, interactive: false, keyboard: false, gcl: l.id,
        icon: L.divIcon({ className: 'lt-pin', iconSize: [tw, 20], iconAnchor: [tw / 2, 10], html: '<span style="--c:' + c + ';--s:' + s.c + '"' + (dim ? ' class="gone"' : '') + '>' + esc(w.lot) + '</span>' }) });
      badge._gcWp = w; v.group.addLayer(badge);
    });
  }
  function paint(x, px, k, l) {
    var path = function (ring) { ring.forEach(function (q, i) { var p = px(q[1], q[0]); if (i) x.lineTo(p[0], p[1]); else x.moveTo(p[0], p[1]); }); };
    lots(l).forEach(function (w) {
      if (!w.geom || w.crew === 'Hydrotest') return;
      var c = colourOf(w, l);
      x.save(); x.beginPath();
      if (w.geom.type === 'LineString') { path(w.geom.coordinates); x.lineWidth = 4 * k; x.strokeStyle = c; x.stroke(); }
      else { rings(w.geom).forEach(function (poly) { poly.forEach(function (r) { path(r); x.closePath(); }); }); x.globalAlpha = 0.4; x.fillStyle = c; x.fill('evenodd'); x.globalAlpha = 1; x.lineWidth = 1.2 * k; x.strokeStyle = '#fff'; x.stroke(); }
      x.restore();
      if (w.lat != null && w.crew !== 'Facilities') {
        var p = px(w.lat, w.lon); x.save(); x.font = '700 ' + Math.round(11 * k) + 'px Helvetica, Arial, sans-serif'; x.textAlign = 'center'; x.textBaseline = 'middle';
        x.lineWidth = 3 * k; x.strokeStyle = 'rgba(255,255,255,.92)'; x.strokeText(w.lot, p[0], p[1]); x.fillStyle = '#202124'; x.fillText(w.lot, p[0], p[1]); x.restore();
      }
    });
  }
  function chip(s) { return '<span class="dl-chip" style="--c:' + s.c + '">' + esc(s.n) + '</span>'; }
  function crewChip(w) { var c = crewOf(w); return '<span class="dl-chip" style="--c:' + c.c + '">' + esc(w.crew || 'No crew') + '</span>'; }
  function inspect(l, w) {
    var d = document.createElement('div');
    d.innerHTML = '<p>' + crewChip(w) + ' ' + chip(statusOf(w)) + (w.gone ? ' <span class="dl-chip" style="--c:#d93025">Not in the latest register</span>' : '') + '</p><p class="lt-desc">' + esc(w.desc || '') + '</p><table class="gb-data">' +
      (kpRange(w) ? '<tr><td>Chainage</td><td>' + esc(w.pipe + ' ' + kpRange(w)) + (w.len ? ' · ' + metres(w.len) : '') + '</td></tr>' : '<tr><td>Pipeline</td><td>' + esc(w.pipe || '') + '</td></tr>') +
      (w.start ? '<tr><td>Baseline</td><td>' + esc(day(w.start) + ' to ' + day(w.finish)) + (w.days != null ? ' · ' + w.days + ' days' : '') + '</td></tr>' : '') +
      (w.ord ? '<tr><td>Build order</td><td>' + esc(w.ord) + ' for this crew</td></tr>' : '') + '</table><div class="row-btns"><button class="btn primary">Open the lot</button></div>';
    d.querySelector('button').onclick = function () { GC.closeInspector(); lotScreen(w); };
    GC.card.open({ ll: L.latLng(w.lat, w.lon), title: w.lot, sub: 'Lot · ' + (w.crew || ''), body: d, target: w.geom || { type: 'Point', coordinates: [w.lon, w.lat] }, at: [w.lon, w.lat], zoom: w.geom ? L.geoJSON(w.geom).getBounds() : null });
  }
  function describe(l) { var n = lots(l).length; return n + ' lot' + (n === 1 ? '' : 's') + (l.regFile ? ' · ' + l.regFile.name : ''); }
  function zoomTo(w) {
    if (w.geom) map.fitBounds(L.geoJSON(w.geom).getBounds(), { padding: [40, 40], maxZoom: 18 });
    else if (w.lat != null) map.setView([w.lat, w.lon], 17);
  }

  // ---------- the section ----------
  function open(tab) {
    if (!GC.project) return;
    if (tab) st.tab = tab;
    var l = layer(false);
    GC.modal('<div class="dl lt-main"><div class="dl-head"><h2>Lots</h2><div class="seg dl-tabs">' +
      [['register', 'Register'], ['summary', 'Summary'], ['files', 'Import & export']].map(function (t) { return '<button data-tab="' + t[0] + '"' + (st.tab === t[0] ? ' class="on"' : '') + '>' + t[1] + '</button>'; }).join('') +
      '</div><button class="ib" data-a="x" aria-label="Close">✕</button></div><div class="dl-body"></div></div>', function (el, close) {
      el.querySelector('[data-a=x]').onclick = close;
      [].forEach.call(el.querySelectorAll('[data-tab]'), function (b) { b.onclick = function () { open(b.getAttribute('data-tab')); }; });
      var body = el.querySelector('.dl-body');
      if (!lots(l).length && st.tab !== 'files') { st.tab = 'files'; [].forEach.call(el.querySelectorAll('[data-tab]'), function (b) { b.classList.toggle('on', b.getAttribute('data-tab') === 'files'); }); }
      ({ register: registerTab, summary: summaryTab, files: filesTab })[st.tab](body, close, l);
    });
  }
  var RCOLS = [['lot', 'Lot'], ['desc', 'Description'], ['pipe', 'Pipeline'], ['crew', 'Crew'], ['ord', 'Order'], ['kp0', 'KP from'], ['kp1', 'KP to'], ['len', 'Length'], ['start', 'Start'], ['finish', 'Finish'], ['days', 'Days'], ['status', 'Status'], ['itp', 'ITP ref']];
  function filtered(l) {
    var q = st.q.toLowerCase().trim(), t = today();
    var rows = lots(l).filter(function (w) {
      if (st.pipe && w.pipe !== st.pipe) return false;
      if (st.crew && w.crew !== st.crew) return false;
      if (st.status && statusOf(w).n !== st.status) return false;
      if (st.when && whenOf(w, t) !== st.when) return false;
      return !q || [w.lot, w.desc, w.pipe, w.crew, w.status, w.tests, w.itp, w.notes, kpRange(w)].join(' ').toLowerCase().indexOf(q) >= 0;
    });
    var k = st.sort, val = function (w) { return k === 'status' ? statusOf(w).n : k === 'ord' ? (parseInt(w.ord, 10) || 0) : w[k]; };
    return rows.sort(function (a, b) {
      var x = val(a), y = val(b);
      if (x == null || x === '') return 1; if (y == null || y === '') return -1;
      var c = typeof x === 'number' && typeof y === 'number' ? x - y : String(x).localeCompare(String(y), undefined, { numeric: true });
      return (c || bySeq(a, b)) * st.dir;
    });
  }
  function registerTab(body, close, l) {
    var all = lots(l), uniq = function (f) { var s = {}; all.forEach(function (w) { if (w[f]) s[w[f]] = 1; }); return Object.keys(s).sort(); };
    var sel = function (key, opts, label) { return '<select data-f="' + key + '"><option value="">' + label + '</option>' + opts.map(function (o) { o = [].concat(o); return '<option value="' + esc(o[0]) + '"' + (st[key] === o[0] ? ' selected' : '') + '>' + esc(o[1] || o[0]) + '</option>'; }).join('') + '</select>'; };
    body.innerHTML = '<div class="in-bar dl-filt"><input type="search" class="dl-q" placeholder="Search lot, description, KP, ITP…" value="' + esc(st.q) + '">' +
      sel('pipe', uniq('pipe').map(function (p) { return [p, p + (pipeName(p, l) ? ' · ' + pipeName(p, l) : '')]; }), 'Every pipeline') + sel('crew', uniq('crew'), 'Every crew') +
      sel('status', STATUS.map(function (s) { return s.n; }), 'Every status') + sel('when', WHEN, 'Any time') + '</div>' +
      '<div class="in-bar"><span class="dl-count"></span><span class="spacer"></span><button class="btn primary" data-a="xl">Excel</button></div>' +
      '<div class="dl-table-wrap"><table class="dl-table lt-table"><thead><tr>' + RCOLS.map(function (c) { return '<th data-s="' + c[0] + '">' + c[1] + (st.sort === c[0] ? (st.dir > 0 ? ' ▲' : ' ▼') : '') + '</th>'; }).join('') + '</tr></thead><tbody></tbody></table></div>';
    var rows = [];
    var paint = function () {
      rows = filtered(l); var t = today();
      body.querySelector('.dl-count').textContent = rows.length + ' of ' + all.length + ' lots';
      body.querySelector('tbody').innerHTML = rows.map(function (w, i) {
        var wh = whenOf(w, t);
        return '<tr data-i="' + i + '" class="' + (w.gone ? 'void' : '') + '"><td><i class="lt-dot" style="--c:' + crewOf(w).c + '"></i><b>' + esc(w.lot) + '</b></td><td title="' + esc(w.desc || '') + '">' + esc(w.desc || '') + '</td><td>' + esc(w.pipe || '') + '</td><td>' + esc(w.crew || '') + '</td><td>' + esc(w.ord || '') + '</td>' +
          '<td>' + esc(typeof w.kp0 === 'number' ? w.kp0.toFixed(3) : '') + '</td><td>' + esc(typeof w.kp1 === 'number' ? w.kp1.toFixed(3) : '') + '</td><td>' + esc(metres(w.len)) + '</td>' +
          '<td' + (wh === 'now' ? ' class="lt-now"' : '') + '>' + esc(day(w.start)) + '</td><td>' + esc(day(w.finish)) + '</td><td>' + (w.days != null ? w.days : '') + '</td><td>' + chip(statusOf(w)) + '</td><td>' + esc(w.itp || '') + '</td></tr>';
      }).join('') || '<tr><td colspan="' + RCOLS.length + '" class="hint">' + (all.length ? 'No lot matches.' : 'No lots yet: Import & export › Import the lot register.') + '</td></tr>';
    };
    body.querySelector('.dl-q').oninput = function (e) { st.q = e.target.value; paint(); };
    [].forEach.call(body.querySelectorAll('[data-f]'), function (s) { s.onchange = function () { st[s.getAttribute('data-f')] = s.value; paint(); }; });
    [].forEach.call(body.querySelectorAll('th[data-s]'), function (h) { h.onclick = function () { var k = h.getAttribute('data-s'); if (st.sort === k) st.dir = -st.dir; else { st.sort = k; st.dir = 1; } open('register'); }; });
    body.querySelector('tbody').onclick = function (e) { var tr = e.target.closest('tr[data-i]'); if (tr) lotScreen(rows[+tr.getAttribute('data-i')], function () { open('register'); }); };
    body.querySelector('[data-a=xl]').onclick = function () { xlsx(rows); };
    paint();
  }
  /** Totals by crew and pipeline: lots, pipe length, working days, each quantity, and the lots at each status. */
  function summaryOf(l) {
    var quals = (l && l.quals) || [], groups = {}, order = [];
    lots(l).filter(function (w) { return !w.gone; }).forEach(function (w) {
      var key = (w.crew || 'No crew') + '|' + (w.pipe || '');
      if (!groups[key]) { groups[key] = { crew: w.crew || 'No crew', pipe: w.pipe || '', lots: 0, len: 0, days: 0, q: {}, st: {} }; order.push(key); }
      var g = groups[key]; g.lots++; g.len += +w.len || 0; g.days += +w.days || 0;
      quals.forEach(function (q) { g.q[q] = (g.q[q] || 0) + (+(w.q || {})[q] || 0); });
      var s = statusOf(w).n; g.st[s] = (g.st[s] || 0) + 1;
    });
    var crewRank = Object.keys(CREWS);
    return order.map(function (k) { return groups[k]; }).sort(function (a, b) { return (crewRank.indexOf(a.crew) - crewRank.indexOf(b.crew)) || a.pipe.localeCompare(b.pipe); });
  }
  function summaryTab(body, close, l) {
    var g = summaryOf(l), quals = (l && l.quals) || [], tot = { lots: 0, len: 0, days: 0, q: {}, st: {} };
    g.forEach(function (x) { tot.lots += x.lots; tot.len += x.len; tot.days += x.days; quals.forEach(function (q) { tot.q[q] = (tot.q[q] || 0) + x.q[q]; }); STATUS.forEach(function (s) { tot.st[s.n] = (tot.st[s.n] || 0) + (x.st[s.n] || 0); }); });
    var row = function (x, b) { return '<tr' + (b ? ' class="lt-tot"' : '') + '><td>' + (b ? '<b>Total</b>' : '<i class="lt-dot" style="--c:' + (CREWS[x.crew] || {}).c + '"></i>' + esc(x.crew)) + '</td><td>' + esc(b ? '' : x.pipe) + '</td><td>' + x.lots + '</td><td>' + metres(x.len) + '</td><td>' + x.days + '</td>' +
      STATUS.map(function (s) { return '<td>' + (x.st[s.n] || '') + '</td>'; }).join('') + quals.map(function (q) { return '<td>' + (x.q[q] || '') + '</td>'; }).join('') + '</tr>'; };
    body.innerHTML = '<p class="hint">Lots, pipe length and baseline working days by crew and pipeline; the lots at each status; and the quantities in their lots.</p>' +
      '<div class="dl-table-wrap"><table class="dl-table lt-sumt"><thead><tr><th>Crew</th><th>Pipeline</th><th>Lots</th><th>Pipe length</th><th>Working days</th>' + STATUS.map(function (s) { return '<th>' + esc(s.n) + '</th>'; }).join('') + quals.map(function (q) { return '<th>' + esc(q) + '</th>'; }).join('') + '</tr></thead><tbody>' +
      g.map(function (x) { return row(x); }).join('') + (g.length ? row(tot, true) : '<tr><td colspan="5" class="hint">No lots yet.</td></tr>') + '</tbody></table></div>';
  }
  function filesTab(body, close, l) {
    var f = l && l.regFile, p = l && l.planFile;
    body.innerHTML = '<div class="dl-rep"><h3>The lot register</h3>' +
      (f ? '<p>' + lots(l).length + ' lots from <b>' + esc(f.name) + '</b>, imported ' + esc(GC.fmtTime(f.t)) + ' by ' + esc(f.by) + '.' + (p ? ' Lot plan: <b>' + esc(p.name) + '</b>, ' + esc(GC.fmtTime(p.t)) + '.' : '') + '</p>' : '<p class="hint">No lot register in this project yet.</p>') +
      '<p class="hint">Import the register workbook (.xlsx) and the lot plan (.kmz) whenever a new revision is issued: the lots are updated and what the team recorded is kept.' + (isAdmin() ? '' : ' Only an owner or admin of the team can import.') + '</p>' +
      '<div class="row-btns"><button class="btn primary" data-a="imp"' + (isAdmin() ? '' : ' disabled') + '>Import the lot register…</button></div>' +
      '<h3>Excel</h3><p class="hint">The Lot Register (the register’s own columns, with each lot’s status, test results and ITP ref as recorded here) and the Crew Summary.</p><div class="row-btns"><button class="btn" data-a="xl"' + (lots(l).length ? '' : ' disabled') + '>Lot register (Excel)</button></div>' +
      '<h3>On the map</h3><label class="opt"><input type="radio" name="lt-by" value="crew"' + (!l || l.by !== 'status' ? ' checked' : '') + '> Colour the lots by crew</label><label class="opt"><input type="radio" name="lt-by" value="status"' + (l && l.by === 'status' ? ' checked' : '') + '> Colour the lots by status</label></div>';
    body.querySelector('[data-a=imp]').onclick = function () { importDialog(function () { open('files'); }); };
    body.querySelector('[data-a=xl]').onclick = function () { xlsx(lots(l).slice().sort(bySeq)); };
    [].forEach.call(body.querySelectorAll('[name=lt-by]'), function (r) { r.onchange = function () { if (!l) return; l.by = r.value === 'status' ? 'status' : null; if (!l.by) delete l.by; save(l); }; });
  }
  function hist(w) {
    var lg = (w.log || []).slice().reverse();
    return lg.length ? '<details class="dl-hist"><summary>History (' + lg.length + ')</summary><ol>' + lg.map(function (e) { return '<li>' + esc(e.e) + ' <span>· ' + esc(e.by) + ', ' + esc(GC.fmtTime(e.t)) + '</span></li>'; }).join('') + '</ol></details>' : '';
  }
  /** One lot: the register's values, the lot plan's notes, and what the team records. */
  /** What the team has recorded in a lot: actions, inspections, permits and its dilapidation record. */
  function inLot(id) {
    var out = { actions: [], insp: [], permits: [], dl: null, assets: 0 };
    if (GC.register) GC.register.rows().forEach(function (x) { if (of(x.w) === id) (x.w.insp ? out.insp : out.actions).push(x); });
    if (GC.permits && GC.permits.list) GC.permits.list().forEach(function (x) { if (GC.permits.lotsOf(x.p).indexOf(id) >= 0) out.permits.push(x); });
    var dl = GC.dilap && GC.dilap.layer(false);
    if (dl || (GC.dilap && GC.dilap.on())) { var D = GC.dilap.lib; out.dl = D.lots(dl || undefined).filter(function (x) { return x.lp === id; })[0] || null; if (out.dl) out.assets = D.assets(dl).filter(function (a) { return a.lot === id && !a.void; }).length; }
    return out;
  }
  function inLotHtml(id) {
    var r = inLot(id), n = function (k, one, many) { return k + ' ' + (k === 1 ? one : many); }, b = [];
    b.push('<button class="btn" data-in="actions"' + (r.actions.length ? '' : ' disabled') + '>' + n(r.actions.length, 'action', 'actions') + '</button>');
    if (r.insp.length || (GC.insp && GC.insp.on && GC.insp.on())) b.push('<button class="btn" data-in="insp"' + (r.insp.length ? '' : ' disabled') + '>' + n(r.insp.length, 'inspection', 'inspections') + '</button>');
    if (r.permits.length) b.push('<button class="btn" data-in="permits">' + n(r.permits.length, 'permit', 'permits') + '</button>');
    if (r.dl) { var D = GC.dilap.lib, st2 = D.LOT_ST[D.lotStage(r.dl, GC.dilap.layer(false))]; b.push('<button class="btn" data-in="dl">Dilapidation: ' + esc(st2 ? st2.n : '') + ' · ' + n(r.assets, 'asset', 'assets') + '</button>'); }
    return '<h3>In this lot</h3><p class="hint">Actions and inspections by where they are (or the lot chosen on their card); permits by the lots their area touches.</p><div class="row-btns lt-in">' + b.join('') + '</div>';
  }
  function bindInLot(el, id, close) {
    [].forEach.call(el.querySelectorAll('[data-in]'), function (bt) {
      bt.onclick = function () {
        var k = bt.getAttribute('data-in'); close();
        if (k === 'actions') { GC.register.filter({ lot: id, q: '', cat: '', min: 0, chk: 'all' }); GC.register.open(); }
        else if (k === 'insp') { GC.insp.filter({ lot: id, q: '', f: '', s: '', p: '', d0: '', d1: '' }); GC.insp.open('insp'); }
        else if (k === 'permits') { GC.permits.filter({ lot: id, f: 'all', type: '', q: '' }); GC.permits.open(); }
        else if (k === 'dl') { var x = inLot(id).dl; if (x) GC.dilap.lotScreen(x); }
      };
    });
  }
  function lotScreen(w, back) {
    var l = layer(false); w = get(w.lot, l) || w;
    var admin = isAdmin(), quals = (l && l.quals) || Object.keys(w.q || {}), s = statusOf(w);
    var same = lots(l).filter(function (x) { return x.crew === w.crew && x.pipe === w.pipe && !x.gone; }).sort(function (a, b) { return (parseInt(a.ord, 10) || 0) - (parseInt(b.ord, 10) || 0); }), k = same.indexOf(w);
    var prev = k > 0 ? same[k - 1] : null, next = k >= 0 && k < same.length - 1 ? same[k + 1] : null, t = today(), wh = whenOf(w, t);
    var rowsH = [['Description', w.desc], ['Pipeline', w.pipe ? w.pipe + (pipeName(w.pipe, l) ? ' · ' + pipeName(w.pipe, l) : '') : ''], ['Crew', w.crew], ['Build order', w.ord ? w.ord + ' for this crew' + (w.seq != null ? ' · ' + w.seq + ' overall' : '') : ''],
      ['Chainage', kpRange(w)], ['Pipe length', metres(w.len)], ['Baseline', w.start ? day(w.start) + ' to ' + day(w.finish) + (w.days != null ? ' · ' + w.days + ' working days' : '') + (wh === 'now' ? ' · underway now' : wh === 'soon' ? ' · starts soon' : '') : '']].filter(function (r) { return r[1]; });
    var qs = quals.filter(function (q) { return (w.q || {})[q] != null; });
    GC.modal('<div class="dl lt-lot"><div class="dl-head"><h2>' + esc(w.lot) + '</h2>' + crewChip(w) + ' ' + chip(s) + '<button class="ib" data-a="x" aria-label="Close">✕</button></div>' +
      (w.gone ? '<p class="hint warn">Not in the latest register (' + esc(w.gone.file || '') + '). Kept with everything recorded on it.</p>' : '') +
      '<table class="gb-data lt-reg">' + rowsH.map(function (r) { return '<tr><td>' + r[0] + '</td><td>' + esc(r[1]) + '</td></tr>'; }).join('') + '</table>' +
      (qs.length ? '<h3>Quantities</h3><div class="lt-qty">' + qs.map(function (q) { var v = w.q[q]; return '<div' + (v ? ' class="on"' : '') + '><b>' + esc(String(v)) + '</b><span>' + esc(q) + '</span></div>'; }).join('') + '</div>' : '') +
      (w.info ? '<details class="lt-info"><summary>From the lot plan</summary><pre>' + esc(w.info) + '</pre></details>' : '') +
      '<h3>Lot status and conformance</h3><div class="dl-fields">' +
      '<label>Lot status<select id="lt-st"' + (admin ? '' : ' disabled') + '>' + STATUS.map(function (x) { return '<option' + (x.n === s.n ? ' selected' : '') + '>' + esc(x.n) + '</option>'; }).join('') + (STATUS.some(function (x) { return x.n === s.n; }) ? '' : '<option selected>' + esc(s.n) + '</option>') + '</select></label>' +
      '<label>Conformance report / ITP ref<input id="lt-itp" value="' + esc(w.itp || '') + '"></label>' +
      '<label class="wide">Summary of acceptance test results<textarea id="lt-tests" rows="3">' + esc(w.tests || '') + '</textarea></label>' +
      '<label class="wide">Notes<textarea id="lt-notes" rows="2">' + esc(w.notes || '') + '</textarea></label></div>' +
      (admin ? '' : '<p class="hint">The lot status is set by an owner or admin of the team.</p>') +
      '<div class="row-btns"><button class="btn" data-a="map">Show on the map</button>' + (GC.lotPack ? '<button class="btn" data-a="pack">Lot pack (zip)</button>' : '') + (prev ? '<button class="btn" data-a="prev">‹ ' + esc(prev.lot) + '</button>' : '') + (next ? '<button class="btn" data-a="next">' + esc(next.lot) + ' ›</button>' : '') +
      '<span class="spacer"></span><button class="btn primary" data-a="save">Save</button></div>' + inLotHtml(w.lot) + hist(w) +
      (back ? '<div class="row-btns"><button class="btn" data-a="back">‹ Back</button></div>' : '') + '</div>', function (el, close) {
      var q = function (s2) { return el.querySelector(s2); };
      q('[data-a=x]').onclick = close;
      if (back) q('[data-a=back]').onclick = back;
      q('[data-a=map]').onclick = function () { close(); zoomTo(w); };
      bindInLot(el, w.lot, close);
      if (q('[data-a=pack]')) q('[data-a=pack]').onclick = function () { GC.lotPack.make(w.lot); };
      if (prev) q('[data-a=prev]').onclick = function () { lotScreen(prev, back); };
      if (next) q('[data-a=next]').onclick = function () { lotScreen(next, back); };
      q('[data-a=save]').onclick = function () {
        var cur = get(w.lot, l) || w, vals = { status: admin ? q('#lt-st').value : cur.status, itp: q('#lt-itp').value.trim(), tests: q('#lt-tests').value.trim(), notes: q('#lt-notes').value.trim() }, changed = [];
        if (vals.status === STATUS[0].n && !cur.status) vals.status = '';
        Object.keys(vals).forEach(function (f) {
          var a = cur[f] || '', b = vals[f] || '';
          if (a === b) return;
          if (b) cur[f] = b; else delete cur[f];
          changed.push(f); logE(cur, FIELD_N[f] + (a ? ' ' + q3(a) + ' →' : ':') + ' ' + (b ? q3(b) : '(cleared)'));
        });
        if (!changed.length) { GC.toast('Nothing has changed.', 'info'); return; }
        GC.camera.touch(cur, changed.concat(['log'])); save(l);
        GC.toast(cur.lot + ' saved.', 'ok'); lotScreen(cur, back);
      };
    });
  }

  // ---------- Excel ----------
  function xlsx(list, keep) {
    var X = GC.xlsxBook, l = layer(false);
    if (!X || !global.JSZip) { GC.toast('The Excel writer is not loaded; reload the app.', 'err'); return; }
    list = list || lots(l).slice().sort(bySeq);
    if (!list.length) { GC.toast('No lots to export.', 'warn'); return; }
    var ST = X.ST, DX = X.DX, used = {}, quals = (l && l.quals) || [], made = Date.now();
    var t = function (v, s) { return { v: v == null ? '' : v, s: s || ST.text }; }, n = function (v, s) { return v == null || v === '' ? { v: '', s: s || ST.num } : typeof v === 'number' ? { v: v, t: 'n', s: s || ST.num } : t(v); };
    var d = function (v) { return v && /^\d{4}-\d\d-\d\d$/.test(v) ? { v: Date.UTC(+v.slice(0, 4), +v.slice(5, 7) - 1, +v.slice(8, 10)) / 86400000 + 25569, t: 'n', s: ST.date } : t(v); };
    var head = function (name, note) { return [{ ht: 24, cells: [{ v: name, s: ST.title }] }, { cells: [{ v: note, s: ST.note }] }, { cells: [] }]; };
    var stCf = function (c) { return { col: c, rules: [{ f: '{c}="Non-conforming"', dx: DX.red }, { f: 'OR({c}="Conforming",{c}="Guaranteed")', dx: DX.green }, { f: 'OR({c}="",{c}="Not yet assessed")', dx: DX.grey }] }; };
    var proj = GC.project && GC.project.name ? GC.project.name + ' — ' : '';
    var sheets = [{ name: X.sheetName('Lot Register', used), first: true, freeze: 1, pre: head(proj + 'Lot Register', list.length + ' lots' + (l && l.regFile ? ' · from ' + l.regFile.name : '') + ' · status, test results and ITP ref as recorded in GeoCanvas · made ' + GC.fmtTime(made) + ' by ' + me()),
      cols: [{ h: 'Lot ID', w: 12 }, { h: 'Lot Description', w: 44 }, { h: 'Pipeline', w: 9 }, { h: 'Crew', w: 16 }, { h: 'Construct order (this crew)', w: 12 }, { h: 'KP from', w: 9 }, { h: 'KP to', w: 9 }, { h: 'Pipe length (m)', w: 10 },
        { h: 'Start', w: 11 }, { h: 'Finish', w: 11 }, { h: 'Working days', w: 9 }, { h: 'Overall Construct order', w: 10 }].concat(quals.map(function (q) { return { h: q, w: 10 }; }),
        [{ h: 'Lot status', w: 18 }, { h: 'Summary of acceptance test results', w: 40 }, { h: 'Conformance report / ITP ref', w: 24 }, { h: 'Notes', w: 30 }, { h: 'Last updated', w: 17 }, { h: 'By', w: 16 }]),
      rows: list.map(function (w) {
        var last = (w.log || []).filter(function (e) { return !/^(Added|Updated) from|^Not in /.test(e.e); }).pop();
        return [t(w.lot, ST.bold), t(w.desc), t(w.pipe), t(w.crew), t(w.ord), n(w.kp0 == null ? 'N/A' : w.kp0), n(w.kp1 == null ? 'N/A' : w.kp1), n(w.len), d(w.start), d(w.finish), n(w.days), n(w.seq)]
          .concat(quals.map(function (q) { return n((w.q || {})[q]); }), [t(statusOf(w).n), t(w.tests), t(w.itp), t((w.gone ? 'Not in the latest register. ' : '') + (w.notes || '')), last ? { v: X.serial(last.t), t: 'n', s: ST.dt } : t(''), t(last ? last.by : '')]);
      }), cf: [stCf(12 + quals.length)] }];
    var g = summaryOf(l);
    sheets.push({ name: X.sheetName('Crew Summary', used), freeze: 2, pre: head('Crew Summary', 'Lot quantities by crew, from the lots above (baseline pipe length and working days).'),
      cols: [{ h: 'Crew', w: 18 }, { h: 'Pipeline', w: 9 }, { h: 'Lots', w: 7 }, { h: 'Pipe length (m)', w: 11 }, { h: 'Working days', w: 9 }].concat(STATUS.map(function (s) { return { h: s.n, w: 11 }; }), quals.map(function (q) { return { h: q, w: 10 }; })),
      rows: g.map(function (x) { return [t(x.crew, ST.bold), t(x.pipe), n(x.lots), n(x.len), n(x.days)].concat(STATUS.map(function (s) { return n(x.st[s.n] || null); }), quals.map(function (q) { return n(x.q[q]); })); }) });
    var name = (proj + 'Lot register ' + new Date(made).toISOString().slice(0, 10)).replace(/[\\/:*?"<>|]+/g, ' ') + '.xlsx';
    return X.book(sheets, { title: 'Lot Register', t: made }).then(function (blob) { if (keep) return { blob: blob, name: name }; GC.saveBlob(blob, name); });
  }

  // ---------- wiring ----------
  var btn = $('btn-lots'); if (btn) btn.onclick = function () { if (GC.ui) GC.ui.close(); open(); };
  GC.lots = { open: open, layer: layer, lots: lots, get: get, at: at, render: render, paint: paint, inspect: inspect, describe: describe, lotScreen: lotScreen, importDialog: importDialog, canImport: isAdmin, readXlsx: readXlsx, xlsx: xlsx, inLot: inLot, has: has, idAt: idAt, of: of, idsIn: idsIn, label: label, match: match, filterHtml: filterHtml, pickHtml: pickHtml, zoomTo: zoomTo,
    lib: { STATUS: STATUS, CREWS: CREWS, statusOf: statusOf, crewOf: crewOf, day: day, kp: kp, kpRange: kpRange, whenOf: whenOf, summaryOf: summaryOf, bySeq: bySeq, inside: inside, distTo: distTo, areaOf: areaOf, pipeName: pipeName, WHEN: WHEN },
    _test: { readXlsx: readXlsx, registerRows: registerRows, readPlan: readPlan, readFiles: readFiles, plan: plan, apply: apply, plainText: plainText } };
})(window);
