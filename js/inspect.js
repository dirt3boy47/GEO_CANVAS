/* GeoCanvas web — Inspections: checklists and forms filled in at a place.
   Switched on per device in Settings › Inspections (off by default). An inspection is an action (a pin in the Photo
   points layer, js/camera.js) with a filled form attached, so it is on the map, in the Actions register, in reports,
   exports and the team sync like every action. Forms are built in the app by anyone on the team (Inspections › Forms):
   section headings, Pass / Fail / N/A and Yes / No / N/A checks (each with a comment and photos), text, numbers (with
   an allowed range), dates, pick one / tick any lists, photos, map sketches (drawn on a map of the spot) and signatures;
   each question can be required, can ask for photos (always, or when it fails) and can carry reference photos. Forms are
   kept with the Photo points layer, so they sync to the team; each inspection keeps a copy of the form it was filled in
   on, so changing a form never changes past inspections. A failed answer (Fail, No, a number out of range, an option
   marked as failing) flags the inspection: its pin turns red and it shows "Failed items: n". Each inspection makes an
   A4 PDF and the register makes combined PDFs, Excel workbooks and CSVs (js/inspreport.js). Forms move between projects
   as .json files. */
(function (global) {
  'use strict';
  var GC = global.GC, Geo = global.Geo, map = GC.map, esc = GC.esc;
  var TYPES = { head: 'Section heading', pf: 'Pass / Fail / N/A', yn: 'Yes / No / N/A', text: 'Short text', para: 'Long text', num: 'Number',
    date: 'Date', choice: 'Pick one', multi: 'Tick any', photo: 'Photos', map: 'Map sketch', sig: 'Signature' };
  var ORDER = ['pf', 'yn', 'text', 'para', 'num', 'date', 'choice', 'multi', 'photo', 'map', 'sig', 'head'];
  var CAN_FAIL = { pf: 1, yn: 1, num: 1, choice: 1, multi: 1, date: 1 };
  /** Question kinds that take photos with the answer (a Photos question is all photos; a map sketch and a signature take none). */
  function takesPhotos(t) { return t !== 'head' && t !== 'sig' && t !== 'map'; }
  var CAT = { id: 'insp', name: 'Inspection', icon: 'clip' };
  var RED = '#d62f2f', GREEN = '#1e8e3e', AMBER = '#b06000';
  var st = { q: '', f: '', s: '', d0: '', d1: '', p: '', lot: '' }; // register filters (p: a feature, 'layer id|key'; lot: a construction lot, js/lots.js)
  function lotOf(w) { return GC.lots ? GC.lots.of(w) : ''; }
  function featKey(f) { return f ? f.l + '|' + (f.id != null ? f.id : f.i) : ''; }

  function uid() { return global.Ink.uid(); }
  function on() { return !!GC.settings.insp; }
  function apply() { document.body.classList.toggle('insp', on()); }
  function me() { var s = GC.settings || {}, c = s.cloud || {}, u = c.user || {}; return u.name || u.email || c.device || s.lastName || 'This device'; }
  function pad(n) { return (n < 10 ? '0' : '') + n; }
  function day(t) { var d = new Date(t); return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); }

  // ---------- forms (kept on the Photo points layer, so they sync) ----------
  function layer(create) { return GC.camera ? GC.camera.layer(create) : null; }
  function forms() { var l = layer(false); return (l && l.forms) || []; }
  function formById(id) { return forms().filter(function (f) { return f.id === id; })[0] || null; }
  function saveForms(list) {
    var l = layer(true); l.forms = list;
    GC.markDirty(l.id); GC.saveNow && GC.saveNow();
  }
  function ensureCat(l) {
    l.cats = l.cats || (GC.camera.CATS || []).map(function (c) { return Object.assign({}, c); });
    if (!l.cats.some(function (c) { return c.id === CAT.id; })) l.cats.push(Object.assign({}, CAT));
  }
  /** Every inspection in the project: [{l, w}], newest first. */
  function all() {
    var out = [];
    (GC.project ? GC.project.layers : []).forEach(function (l) { if (l.kind === 'waypoints') (l.waypoints || []).forEach(function (w) { if (w.insp) out.push({ l: l, w: w }); }); });
    return out.sort(function (a, b) { return (b.w.insp.t1 || b.w.insp.t0 || 0) - (a.w.insp.t1 || a.w.insp.t0 || 0); });
  }

  // ---------- answers ----------
  function optLabel(o) { return String(o).replace(/^!\s*/, ''); }
  /** What fails this question, in words ('' when nothing does). */
  function ruleText(it) {
    var u = it.unit ? ' ' + it.unit : '', has = function (k) { return it[k] !== '' && it[k] != null; };
    if (it.t === 'pf') return it.fail === 'fail-na' ? 'Fail or N/A' : 'Fail';
    if (it.t === 'yn') { var yf = ynFail(it); return yf === 'none' ? '' : yf === 'yes' ? 'Yes' : 'No'; }
    if (it.t === 'num') return has('min') && has('max') ? 'below ' + it.min + ' or above ' + it.max + u : has('min') ? 'below ' + it.min + u : has('max') ? 'above ' + it.max + u : '';
    if (it.t === 'choice' || it.t === 'multi') { var bad = (it.opts || []).filter(function (o) { return /^!/.test(o); }).map(optLabel); return bad.length ? (it.t === 'multi' && bad.length > 1 ? 'any of ' : '') + bad.join(it.t === 'multi' ? ', ' : ' or ') : ''; }
    if (it.t === 'date') return it.fail === 'past' ? 'the date has passed' : '';
    return '';
  }
  function optFails(it, v) { return (it.opts || []).some(function (o) { return /^!/.test(o) && optLabel(o) === v; }); }
  /** Which Yes / No answer fails: 'no' (the default), 'yes' or 'none' (older forms said "No is fine" with noOk). */
  function ynFail(it) { return it.fail || (it.noOk ? 'none' : 'no'); }
  /** Is this answer a failed item? x (the inspection) dates a "has the date passed" check; else today. */
  function failed(it, v, x) {
    if (v == null || v === '') return false;
    if (it.t === 'pf') return v === 'fail' || (it.fail === 'fail-na' && v === 'na');
    if (it.t === 'yn') { var yf = ynFail(it); return yf !== 'none' && v === yf; }
    if (it.t === 'date') return it.fail === 'past' && String(v) < day(x ? x.t1 || x.t0 || Date.now() : Date.now());
    if (it.t === 'num') { var n = parseFloat(v); return isFinite(n) && ((it.min !== '' && it.min != null && n < +it.min) || (it.max !== '' && it.max != null && n > +it.max)); }
    if (it.t === 'choice') return optFails(it, v);
    if (it.t === 'multi') return (v || []).some(function (x) { return optFails(it, x); });
    return false;
  }
  function answered(it, x) {
    var v = x.a[it.id];
    if (it.t === 'photo') return !!(x.p[it.id] && x.p[it.id].length);
    if (it.t === 'map') return !!(v && v.s && v.s.length);
    if (it.t === 'multi') return !!(v && v.length);
    return v != null && v !== '';
  }
  /** Does this answer still need photos? (it.phq: 'all' always, 'fail' when the answer is a failed item) */
  function needsPhoto(it, x) {
    if (!takesPhotos(it.t) || !it.phq || (x.p[it.id] || []).length) return false;
    return it.phq === 'all' || (it.phq === 'fail' && failed(it, x.a[it.id], x));
  }
  function asks(items) { return items.filter(function (it) { return it.t !== 'head'; }); }
  function tally(x) {
    var q = asks(x.items), n = 0, f = 0, fl = [];
    q.forEach(function (it) { if (answered(it, x)) n++; if (failed(it, x.a[it.id], x)) { f++; fl.push(it); } });
    return { n: n, of: q.length, fails: f, failed: fl };
  }
  function answerText(it, x) {
    var v = x.a[it.id];
    if (it.t === 'pf') return { pass: 'Pass', fail: 'Fail', na: 'N/A' }[v] || '';
    if (it.t === 'yn') return { yes: 'Yes', no: 'No', na: 'N/A' }[v] || '';
    if (it.t === 'num') return v == null || v === '' ? '' : v + (it.unit ? ' ' + it.unit : '');
    if (it.t === 'multi') return (v || []).join('; ');
    if (it.t === 'photo') { var k = (x.p[it.id] || []).length; return k ? k + (k === 1 ? ' photo' : ' photos') : ''; }
    if (it.t === 'sig') return v ? 'Signed' : '';
    if (it.t === 'map') return v && v.s && v.s.length ? 'Map sketch · ' + v.s.length + (v.s.length === 1 ? ' mark' : ' marks') : '';
    return v == null ? '' : String(v);
  }
  /** The same inspection changed on two devices (or here while the sync brought another device's changes): each
      question as last changed (its time in at; an older version's untimed answers fill in only what the other lacks),
      the photos of both (less the ones removed on either: rmPh), completed when completed on either (first completion
      kept), the latest change noted. The same result on every device, whichever is x and y. */
  function combine(x, y) {
    var top = function (s) { var t = Math.max(s.ed ? s.ed.t || 0 : 0, s.t1 || 0, s.t0 || 0); Object.keys(s.at || {}).forEach(function (k) { t = Math.max(t, s.at[k] || 0); }); return t; };
    var tx = top(x), ty = top(y), w = ty > tx ? y : tx > ty ? x : GC.camera.canon(y) > GC.camera.canon(x) ? y : x, o = w === x ? y : x;
    var r = Object.assign({}, w), aw = w.at || {}, ao = o.at || {}, keys = {}, gone = {}, at = {};
    [w, o].forEach(function (z) { ['a', 'c', 'p', 'at'].forEach(function (k) { Object.keys(z[k] || {}).forEach(function (q) { keys[q] = 1; }); }); (z.rmPh || []).forEach(function (id) { gone[id] = 1; }); });
    r.a = {}; r.c = {}; r.p = {};
    Object.keys(keys).sort().forEach(function (q) {
      var t1 = aw[q] || 0, t2 = ao[q] || 0, z = t2 > t1 ? o : w, u = z === w ? o : w;
      ['a', 'c'].forEach(function (k) { var v = (z[k] || {})[q]; if (v === undefined && t1 === t2) v = (u[k] || {})[q]; if (v !== undefined) r[k][q] = v; });
      var seen = {}, ph = [];
      ((z.p || {})[q] || []).concat((u.p || {})[q] || []).forEach(function (ref) { if (ref && !seen[ref.id] && !gone[ref.id]) { seen[ref.id] = 1; ph.push(ref); } });
      if (ph.length) r.p[q] = ph;
      if (t1 || t2) at[q] = Math.max(t1, t2);
    });
    if (Object.keys(at).length) r.at = at; else delete r.at;
    var rm = Object.keys(gone).sort(); if (rm.length) r.rmPh = rm; else delete r.rmPh;
    if ((o.v || 1) > (w.v || 1) && o.items) { r.items = o.items; r.v = o.v; r.fn = o.fn; }
    var done = [x, y].filter(function (z) { return z.st === 'done'; }).sort(function (p, q) { return ((p.t1 || 0) - (q.t1 || 0)) || (String(p.by) < String(q.by) ? -1 : String(p.by) > String(q.by) ? 1 : 0); })[0];
    if (done) { r.st = 'done'; r.t1 = done.t1; r.by = done.by; }
    var eds = [x.ed, y.ed].filter(Boolean).sort(function (p, q) { return ((q.t || 0) - (p.t || 0)) || (String(p.by) < String(q.by) ? -1 : 1); });
    if (eds.length) r.ed = eds[0]; else delete r.ed;
    if (r.items) r.fails = tally(r).fails;
    return GC.camera.sorted(r);
  }
  function status(x) {
    var t = tally(x);
    if (x.st !== 'done') return { k: 'draft', n: 'Draft · ' + t.n + ' of ' + t.of + ' answered', c: AMBER };
    return t.fails ? { k: 'fail', n: 'Failed items: ' + t.fails, c: RED } : { k: 'pass', n: 'Complete · no failed items', c: GREEN };
  }

  // ---------- examples ----------
  function ex(name, desc, list) {
    return { id: uid(), name: name, desc: desc, v: 1, ed: { t: Date.now(), by: me() }, items: list.map(function (r) {
      var it = { id: uid(), t: r[0], q: r[1] }; if (r[2]) Object.assign(it, r[2]); return it;
    }) };
  }
  function examples() {
    return [
      ex('Daily site inspection', 'Walk the site before work starts.', [
        ['head', 'Site'], ['pf', 'Site access, fencing and signage in place', { req: true }], ['pf', 'Traffic control set up as per the TGS', { req: true }],
        ['pf', 'Housekeeping: site tidy, materials stored safely'], ['head', 'Excavations'], ['pf', 'Open excavations barricaded or covered', { req: true }],
        ['pf', 'Spoil kept at least 1 m back from the edge'], ['yn', 'Any confined space entry today?', { fail: 'none' }],
        ['head', 'Environment'], ['pf', 'Erosion and sediment controls working'], ['pf', 'No spills; spill kit on site'],
        ['choice', 'Weather', { opts: ['Fine', 'Overcast', 'Rain', '! Storm / lightning'] }], ['para', 'Comments'], ['photo', 'Site photos'], ['sig', 'Inspector signature', { req: true }]]),
      ex('Excavation inspection', 'Before anyone enters a trench, and daily while it is open.', [
        ['num', 'Depth', { unit: 'm', req: true }], ['choice', 'Ground support', { opts: ['Benching', 'Battering', 'Shoring / trench shield', 'None needed (under 1.5 m)'], req: true }],
        ['pf', 'Ground support installed as designed'], ['pf', 'Safe access and egress (ladder every 9 m)', { req: true }],
        ['pf', 'Services located and protected'], ['pf', 'No water build-up; dewatering working'], ['pf', 'Edge protection and barricades in place'],
        ['yn', 'Any cracking, slumping or movement?', { fail: 'none' }], ['photo', 'Photos of the excavation'], ['sig', 'Competent person', { req: true }]]),
      ex('Environmental inspection', 'Weekly, and after rain over 10 mm.', [
        ['num', 'Rain in the last 24 hours', { unit: 'mm' }], ['pf', 'Sediment fences intact and not overtopped'], ['pf', 'Drains and inlets protected'],
        ['pf', 'Dust controlled (water cart in use when needed)'], ['pf', 'Stockpiles stabilised or covered'], ['pf', 'Waste in bins; no litter'],
        ['pf', 'Fauna, heritage and no-go zones fenced and respected'], ['multi', 'Observed today', { opts: ['! Sediment leaving site', '! Spill', 'Fauna on site', 'Complaint received'] }],
        ['para', 'Actions needed'], ['photo', 'Photos'], ['sig', 'Inspector signature']])
    ];
  }

  // ---------- the register ----------
  function open(tab) {
    if (!GC.project) return;
    GC.modal('<div class="in in-reg"><div class="in-head"><h2>Inspections</h2><div class="in-tabs"><button data-t="insp">Inspections</button><button data-t="forms">Forms</button></div></div><div class="in-body"></div></div>', function (el, close) {
      var body = el.querySelector('.in-body'), cur = tab || 'insp';
      var show = function (t) { cur = t; [].forEach.call(el.querySelectorAll('.in-tabs button'), function (b) { b.classList.toggle('on', b.getAttribute('data-t') === t); }); if (t === 'forms') formsTab(body, close, show); else inspTab(body, close, show); };
      [].forEach.call(el.querySelectorAll('.in-tabs button'), function (b) { b.onclick = function () { show(b.getAttribute('data-t')); }; });
      show(cur);
    });
  }
  function inspTab(body, close, show) {
    var fs = forms(), names = {};
    all().forEach(function (x) { names[x.w.insp.f] = x.w.insp.fn; });
    fs.forEach(function (f) { names[f.id] = f.name; });
    var places = {}; all().forEach(function (x) { if (x.w.feat) places[featKey(x.w.feat)] = x.w.feat.n + ' (' + x.w.feat.ln + ')'; });
    if (st.p && !places[st.p]) st.p = '';
    body.innerHTML = '<div class="in-bar"><button class="btn primary" data-a="new">+ New inspection</button><input type="search" id="in-q" placeholder="Search" value="' + esc(st.q) + '">' +
      '<select id="in-f"><option value="">All forms</option>' + Object.keys(names).map(function (k) { return '<option value="' + esc(k) + '"' + (st.f === k ? ' selected' : '') + '>' + esc(names[k]) + '</option>'; }).join('') + '</select>' +
      '<select id="in-s"><option value="">Any status</option><option value="draft">Drafts</option><option value="pass">Complete, no fails</option><option value="fail">Failed items</option></select>' +
      (Object.keys(places).length ? '<select id="in-p"><option value="">Anywhere</option>' + Object.keys(places).map(function (k) { return '<option value="' + esc(k) + '"' + (st.p === k ? ' selected' : '') + '>On ' + esc(places[k]) + '</option>'; }).join('') + '</select>' : '') +
      (GC.lots && GC.lots.has() ? GC.lots.filterHtml('in-lot', st.lot, all().map(function (x) { return lotOf(x.w); })) : '') +
      '<label class="in-dt">From <input type="date" id="in-d0" value="' + esc(st.d0) + '"></label><label class="in-dt">to <input type="date" id="in-d1" value="' + esc(st.d1) + '"></label></div>' +
      '<div class="in-bar in-out"><span class="in-count"></span><span class="spacer"></span><button class="btn" data-a="rep">Report (PDF)</button><button class="btn" data-a="xlsx">Excel</button><button class="btn" data-a="csv">CSV</button></div><div class="in-list"></div>';
    var q = function (s) { return body.querySelector(s); };
    q('#in-s').value = st.s;
    var shown = function () {
      return all().filter(function (x) {
        var i = x.w.insp, s = status(i).k, t = st.q.toLowerCase(), d = day(i.t1 || i.t0);
        return (!st.f || i.f === st.f) && (!st.s || st.s === s) && (!st.p || featKey(x.w.feat) === st.p) && (!st.lot || GC.lots.match(st.lot, lotOf(x.w))) && (!t || [x.w.name, i.fn, i.by, x.w.note, x.w.feat ? x.w.feat.n + ' ' + x.w.feat.ln : '', lotOf(x.w)].join(' ').toLowerCase().indexOf(t) >= 0) &&
          (!st.d0 || d >= st.d0) && (!st.d1 || d <= st.d1);
      });
    };
    var filterText = function () {
      var bits = []; if (st.f) bits.push('form ' + (names[st.f] || '')); if (st.p) bits.push('on ' + places[st.p]); if (st.lot) bits.push(st.lot === '-' ? 'in no lot' : 'in lot ' + st.lot); if (st.s) bits.push({ draft: 'drafts', pass: 'complete with no fails', fail: 'with failed items' }[st.s]);
      if (st.d0 || st.d1) bits.push((st.d0 ? 'from ' + st.d0 : '') + (st.d0 && st.d1 ? ' ' : '') + (st.d1 ? 'to ' + st.d1 : '')); if (st.q) bits.push('matching “' + st.q + '”');
      return bits.length ? 'Filtered: ' + bits.join(', ') : '';
    };
    var paint = function () {
      var rows = shown(), tot = all().length;
      q('.in-count').textContent = tot ? (rows.length === tot ? 'All ' + tot + ' inspection' + (tot === 1 ? '' : 's') : rows.length + ' of ' + tot + ' inspections') + ' · reports and exports use these' : '';
      [].forEach.call(body.querySelectorAll('.in-out .btn'), function (b) { b.disabled = !rows.length; });
      var list = q('.in-list');
      if (!rows.length) { list.innerHTML = '<p class="hint">' + (all().length ? 'No inspections match.' : fs.length ? 'No inspections yet. Tap + New inspection, choose a form and fill it in where you are.' : 'No forms yet: open the Forms tab to build one, or add the example forms.') + '</p>'; return; }
      list.innerHTML = rows.map(function (x, k) {
        var i = x.w.insp, s = status(i);
        return '<div class="in-row" data-k="' + k + '"><div class="grow"><b>' + esc(x.w.name || i.fn) + '</b><small>' + (lotOf(x.w) ? '<span class="rg-lot">' + esc(lotOf(x.w)) + '</span>' : '') + esc(i.fn) + (x.w.feat ? ' · on ' + esc(x.w.feat.n) + (x.w.feat.ch != null ? ' at ' + GC.fmtDist(x.w.feat.ch) : '') : '') + ' · ' + esc(i.by || '') + ' · ' + GC.fmtTime(i.t1 || i.t0) + '</small></div>' +
          '<span class="in-badge" style="--c:' + s.c + '">' + esc(s.n) + '</span><button class="btn" data-o="' + k + '">Open</button><button class="btn" data-m="' + k + '">Map</button></div>';
      }).join('');
      [].forEach.call(list.querySelectorAll('[data-o]'), function (b) { b.onclick = function () { var x = rows[+b.getAttribute('data-o')]; fill({ l: x.l, w: x.w, back: function () { open('insp'); } }); }; });
      [].forEach.call(list.querySelectorAll('[data-m]'), function (b) { b.onclick = function () { var x = rows[+b.getAttribute('data-m')]; close(); map.setView([x.w.lat, x.w.lon], Math.max(map.getZoom(), 18)); GC.inspectWaypoint(x.l, x.w); }; });
    };
    q('#in-q').oninput = function () { st.q = q('#in-q').value; paint(); };
    q('#in-f').onchange = function () { st.f = q('#in-f').value; paint(); };
    q('#in-s').onchange = function () { st.s = q('#in-s').value; paint(); };
    q('[data-a=new]').onclick = function () { start({ back: function () { open('insp'); } }); };
    if (q('#in-lot')) q('#in-lot').onchange = function () { st.lot = q('#in-lot').value; paint(); };
    if (q('#in-p')) q('#in-p').onchange = function () { st.p = q('#in-p').value; paint(); };
    q('#in-d0').onchange = function () { st.d0 = q('#in-d0').value; paint(); };
    q('#in-d1').onchange = function () { st.d1 = q('#in-d1').value; paint(); };
    q('[data-a=csv]').onclick = function () { csv(shown()); };
    q('[data-a=xlsx]').onclick = function () { GC.busy('Making the workbook…'); GC.insp.xlsx(shown(), { filter: filterText() }).then(function () { GC.busy(null); }, function (e) { GC.busy(null); GC.toast('Could not make the workbook: ' + e.message, 'err'); }); };
    q('[data-a=rep]').onclick = function () { reportDialog(shown(), filterText()); };
    paint();
  }
  /** Report options, then the PDF: one inspection as its own report; several as a combined report. */
  function reportDialog(rows, filter) {
    if (!rows.length) return;
    var back = function () { open('insp'); };
    if (rows.length === 1) { GC.insp.pdf(rows[0]).then(back); return; }
    GC.modal('<div class="in"><h2>Combined report</h2><p class="sub">' + rows.length + ' inspections' + (filter ? ' · ' + esc(filter) : '') + ' in one PDF: a cover with the totals, a map, a summary table and every failed item.</p>' +
      '<label class="in-chk"><input type="checkbox" id="rp-full" checked> Each inspection in full after the summary (every answer, sketches and signatures)</label>' +
      '<label class="in-chk"><input type="checkbox" id="rp-ph" checked> With photos</label>' +
      '<div class="actions"><button class="btn" data-a="no">Cancel</button><button class="btn primary" data-a="ok">Make the PDF</button></div></div>', function (el, close) {
      var full = el.querySelector('#rp-full'), ph = el.querySelector('#rp-ph');
      full.onchange = function () { ph.disabled = !full.checked; };
      el.querySelector('[data-a=no]').onclick = function () { close(); back(); };
      el.querySelector('[data-a=ok]').onclick = function () { var o = { combined: true, full: full.checked, photos: ph.checked, filter: filter }; close(); GC.insp.report(rows, o).then(back); };
    });
  }
  function formsTab(body, close, show) {
    var fs = forms(), used = {};
    all().forEach(function (x) { used[x.w.insp.f] = (used[x.w.insp.f] || 0) + 1; });
    body.innerHTML = '<div class="in-bar"><button class="btn primary" data-a="new">+ New form</button><button class="btn" data-a="imp">Import form…</button>' + (fs.length ? '' : '<button class="btn" data-a="ex">Add example forms</button>') + '</div>' +
      '<p class="hint">Anyone on the team can build and change forms; they sync with the project. Each inspection keeps the form as it was when it was filled in.</p>' +
      (fs.length ? fs.map(function (f, k) {
        return '<div class="in-row"><div class="grow"><b>' + esc(f.name) + '</b><small>' + asks(f.items).length + ' questions · v' + (f.v || 1) + (f.ed ? ' · changed by ' + esc(f.ed.by) + ' ' + GC.fmtTime(f.ed.t) : '') + (used[f.id] ? ' · ' + used[f.id] + ' inspection' + (used[f.id] === 1 ? '' : 's') : '') + '</small></div>' +
          '<button class="btn" data-e="' + k + '">Edit</button><button class="btn" data-d="' + k + '">Copy</button><button class="btn" data-x="' + k + '">Export</button><button class="btn danger" data-r="' + k + '">Delete</button></div>';
      }).join('') : '<p class="hint">No forms yet.</p>');
    var q = function (s) { return body.querySelector(s); }, back = function () { open('forms'); };
    q('[data-a=new]').onclick = function () { edit(null, back); };
    if (q('[data-a=ex]')) q('[data-a=ex]').onclick = function () { saveForms(forms().concat(examples())); GC.toast('Added 3 example forms: change them to suit, or build your own.'); formsTab(body, close, show); };
    q('[data-a=imp]').onclick = function () { importForm().then(function (n) { if (n) formsTab(body, close, show); }); };
    [].forEach.call(body.querySelectorAll('[data-e]'), function (b) { b.onclick = function () { edit(fs[+b.getAttribute('data-e')], back); }; });
    [].forEach.call(body.querySelectorAll('[data-d]'), function (b) { b.onclick = function () { var f = JSON.parse(JSON.stringify(fs[+b.getAttribute('data-d')])); f.id = uid(); f.name += ' (copy)'; f.v = 1; f.ed = { t: Date.now(), by: me() }; f.items.forEach(function (it) { it.id = uid(); }); saveForms(forms().concat([f])); edit(f, back); }; });
    [].forEach.call(body.querySelectorAll('[data-x]'), function (b) { b.onclick = function () { exportForm(fs[+b.getAttribute('data-x')]); }; });
    [].forEach.call(body.querySelectorAll('[data-r]'), function (b) {
      b.onclick = function () {
        var f = fs[+b.getAttribute('data-r')];
        GC.confirm('Delete “' + f.name + '”?', (used[f.id] ? 'Its ' + used[f.id] + ' inspection' + (used[f.id] === 1 ? ' keeps' : 's keep') + ' their copy of the form. ' : '') + 'This removes the form for the whole team.', 'Delete', true).then(function (ok) {
          if (ok) saveForms(forms().filter(function (x) { return x.id !== f.id; }));
          open('forms');
        });
      };
    });
  }
  /** A form as a .form.json file; its reference photos go inside it (as data URLs), so they arrive with it. */
  function exportForm(f) {
    var refs = []; f.items.forEach(function (it) { (it.ref || []).forEach(function (r) { refs.push(r); }); });
    var asUrl = function (b) { return new Promise(function (res) { var rd = new FileReader(); rd.onload = function () { res(rd.result); }; rd.onerror = function () { res(null); }; rd.readAsDataURL(b); }); };
    Promise.all(refs.map(function (r) { return GC.photos.blob(r.id).then(function (b) { return b ? asUrl(b) : null; }, function () { return null; }); })).then(function (urls) {
      var img = {}, n = 0; refs.forEach(function (r, i) { if (urls[i]) { img[r.id] = urls[i]; n++; } });
      if (refs.length > n) GC.toast((refs.length - n) + ' reference photo' + (refs.length - n === 1 ? ' is' : 's are') + ' not on this device yet, so ' + (refs.length - n === 1 ? 'it is' : 'they are') + ' left out of the file.', 'warn', 6000);
      var o = { geocanvasForm: 1, form: f }; if (n) o.img = img;
      GC.saveBlob(new Blob([JSON.stringify(o, null, 1)], { type: 'application/json' }), f.name.replace(/[\\/:*?"<>|]+/g, ' ') + '.form.json');
    });
  }
  /** Stores the reference photos that came inside an imported form, under new ids; drops any that did not come. */
  function importRefs(list, img) {
    var jobs = [];
    list.forEach(function (x) {
      x.items.forEach(function (it) {
        if (!it.ref) return;
        var refs = it.ref; delete it.ref;
        refs.forEach(function (r) {
          var u = img && r && img[r.id]; if (!u || !/^data:image\//.test(u)) return;
          jobs.push(fetch(u).then(function (rs) { return rs.blob(); }).then(function (b) { b.name = 'reference.jpg'; return GC.photos.ingest([b]); }).then(function (got) { it.ref = (it.ref || []).concat(got); }).catch(function () { /* left out */ }));
        });
      });
    });
    return Promise.all(jobs);
  }
  function importForm() {
    return new Promise(function (res) {
      var inp = document.createElement('input'); inp.type = 'file'; inp.accept = '.json,application/json'; inp.style.display = 'none';
      inp.onchange = function () {
        var f = inp.files && inp.files[0]; if (inp.parentNode) inp.parentNode.removeChild(inp); if (!f) return res(0);
        f.text().then(function (t) {
          var o = JSON.parse(t), list = o.forms || (o.form ? [o.form] : []);
          list = list.filter(function (x) { return x && x.name && Array.isArray(x.items); });
          if (!list.length) throw new Error('it is not a GeoCanvas form');
          list.forEach(function (x) { x.id = uid(); x.v = 1; x.ed = { t: Date.now(), by: me() }; x.items = x.items.filter(function (it) { return TYPES[it.t]; }); x.items.forEach(function (it) { it.id = it.id || uid(); }); });
          return importRefs(list, o.img).then(function () {
            saveForms(forms().concat(list)); GC.toast('Imported ' + list.map(function (x) { return '“' + x.name + '”'; }).join(', ') + '.'); res(list.length);
          });
        }).catch(function (e) { GC.toast('Could not import ' + f.name + ': ' + e.message, 'err'); res(0); });
      };
      document.body.appendChild(inp); inp.click();
    });
  }

  /** A question's reference photos (set in the form builder); onChange makes them removable. */
  function paintRefs(box, it, onChange) {
    if (!box) return;
    var refs = it.ref || [];
    box.innerHTML = refs.map(function (r, i) { return '<button type="button" class="in-ph" data-i="' + i + '" aria-label="Reference photo ' + (i + 1) + '"><img alt=""></button>'; }).join('');
    [].forEach.call(box.querySelectorAll('.in-ph'), function (b) {
      var i = +b.getAttribute('data-i');
      GC.photos.thumb(refs[i].id, 200).then(function (u) { if (u) b.firstChild.src = u; });
      b.onclick = function () { GC.photos.view(refs, i, onChange || null, { name: (it.q || 'Reference') + ' (reference)' }); };
    });
  }

  // ---------- the form builder ----------
  function optRow(o) {
    return '<div class="in-opt"><input type="text" data-o value="' + esc(optLabel(o || '')) + '" placeholder="Option"><label class="in-ofail"><input type="checkbox" data-ofail' + (/^!/.test(o || '') ? ' checked' : '') + '> Fails</label>' +
      '<button type="button" class="ib" data-orm title="Remove this option">✕</button></div>';
  }
  /** "Fails when…": what makes this question a failed item, set per question kind. */
  function ruleBox(it) {
    var o = function (v, t, cur) { return '<option value="' + v + '"' + ((cur || '') === v ? ' selected' : '') + '>' + t + '</option>'; };
    var num = function (k) { return '<input type="number" step="any" data-f="' + k + '" value="' + esc(it[k] == null ? '' : it[k]) + '" placeholder="no limit">'; };
    var h;
    if (it.t === 'pf') h = '<label>Fails when the answer is <select data-f="fail">' + o('', 'Fail', it.fail) + o('fail-na', 'Fail or N/A', it.fail) + '</select></label>';
    else if (it.t === 'yn') h = '<label>Fails when the answer is <select data-f="fail">' + o('', 'No', it.fail === 'no' ? '' : it.fail) + o('yes', 'Yes', it.fail) + o('none', 'never (Yes and No are both fine)', it.fail) + '</select></label>';
    else if (it.t === 'num') h = '<span>Fails when below</span>' + num('min') + '<span>or above</span>' + num('max') + '<span class="in-unit">' + esc(it.unit || '') + '</span>';
    else if (it.t === 'date') h = '<label>Fails when <select data-f="fail">' + o('', 'never', it.fail) + o('past', 'the date has passed (e.g. a tag, licence or certificate expiry)', it.fail) + '</select></label>';
    else if (it.t === 'choice' || it.t === 'multi') h = '<span>Options: tick <b>Fails</b> on the answers that fail' + (it.t === 'multi' ? ' (ticking any of them fails it)' : '') + '.</span>' +
      '<div class="in-opts">' + ((it.opts && it.opts.length) ? it.opts : ['', '']).map(optRow).join('') + '</div><button type="button" class="link" data-oadd>+ Option</button>';
    else h = '<span class="in-never">Never fails: the answer is recorded only.</span>';
    return '<div class="in-rule' + (it.t === 'choice' || it.t === 'multi' ? ' list' : '') + '"><b class="in-rule-t">Fail criteria</b>' + h + '</div>';
  }
  /** opt (another module's forms, e.g. js/dilap.js): { store: { forms(), save(list) }, meta: { html(f), read(el, f) → error text or '' }, blank: {fields of a new form} }. */
  function edit(f0, back, opt) {
    opt = opt || {};
    var st = opt.store || { forms: forms, save: saveForms };
    var f = f0 ? JSON.parse(JSON.stringify(f0)) : Object.assign({ id: uid(), name: '', desc: '', v: 0, items: [] }, opt.blank ? JSON.parse(JSON.stringify(opt.blank)) : {}), dirty = false;
    f.items.forEach(function (it) { if (it.t === 'yn' && it.noOk) { if (!it.fail) it.fail = 'none'; delete it.noOk; } });
    var row = function (it, k) {
      var opts = it.t === 'choice' || it.t === 'multi', ph = takesPhotos(it.t) && it.t !== 'photo';
      var sel = function (v) { return (it.phq || '') === v ? ' selected' : ''; };
      return '<div class="in-it' + (it.t === 'head' ? ' head' : '') + '" data-k="' + k + '"><div class="in-it-top"><span class="in-ty">' + esc(TYPES[it.t]) + '</span><span class="spacer"></span>' +
        '<button class="ib" data-mv="-1" title="Move up"' + (k ? '' : ' disabled') + '>▲</button><button class="ib" data-mv="1" title="Move down"' + (k < f.items.length - 1 ? '' : ' disabled') + '>▼</button><button class="ib" data-del title="Remove">✕</button></div>' +
        '<input type="text" data-f="q" value="' + esc(it.q || '') + '" placeholder="' + (it.t === 'head' ? 'Section title' : 'Question') + '">' +
        (it.t === 'head' ? '' : '<div class="in-it-opts"><label><input type="checkbox" data-f="req"' + (it.req ? ' checked' : '') + '> Required</label>' +
          (it.t === 'num' ? '<label>Unit <input type="text" data-f="unit" value="' + esc(it.unit || '') + '" size="5"></label>' : '') +
          (ph ? '<label>Photos <select data-f="phq"><option value=""' + sel('') + '>Optional</option><option value="all"' + sel('all') + '>Required</option>' +
            (CAN_FAIL[it.t] ? '<option value="fail"' + sel('fail') + '>Required when failed</option>' : '') + '</select></label>' : '') +
          (it.t === 'map' ? '<span class="hint">The inspector draws on a map of the inspection’s location (marks, arrows, areas).</span>' : '') + '</div>' + ruleBox(it)) +
        '<input type="text" data-f="help" value="' + esc(it.help || '') + '" placeholder="Help text (optional)" class="in-help">' +
        (it.t === 'head' ? '' : '<div class="in-refrow"><div class="in-phs in-refs"></div><button type="button" class="link" data-rp>+ Reference photo</button>' +
          '<small>Shown with the question, e.g. what good looks like.</small></div>') + '</div>';
    };
    GC.modal('<div class="in in-edit"><h2>' + (f0 ? 'Edit form' : 'New form') + '</h2>' +
      '<label class="field">Form name<input type="text" id="fe-name" value="' + esc(f.name) + '" placeholder="e.g. Daily site inspection"></label>' +
      '<label class="field">Description<input type="text" id="fe-desc" value="' + esc(f.desc || '') + '" placeholder="When and how to use it (optional)"></label>' + (opt.meta ? opt.meta.html(f) : '') +
      '<div class="in-items"></div><div class="in-add"><select id="fe-type">' + ORDER.map(function (t) { return '<option value="' + t + '">' + esc(TYPES[t]) + '</option>'; }).join('') + '</select><button class="btn" data-a="add">+ Add question</button><button class="btn" data-a="sec">+ Section heading</button></div>' +
      '<p class="hint" id="fe-err"></p><div class="actions"><button class="btn" data-a="no">Cancel</button><button class="btn" data-a="try">Preview</button><button class="btn primary" data-a="ok">Save form</button></div></div>', function (el, close) {
      var q = function (s) { return el.querySelector(s); }, box = q('.in-items');
      var read = function () {
        f.name = q('#fe-name').value.trim(); f.desc = q('#fe-desc').value.trim();
        [].forEach.call(box.querySelectorAll('.in-it'), function (d) {
          var it = f.items[+d.getAttribute('data-k')];
          [].forEach.call(d.querySelectorAll('[data-f]'), function (x) {
            var k = x.getAttribute('data-f');
            if (x.type === 'checkbox') { if (x.checked) it[k] = true; else delete it[k]; }
            else if (k === 'opts') it.opts = x.value.split('\n').map(function (s) { return s.trim(); }).filter(Boolean);
            else if (k === 'min' || k === 'max') { if (x.value === '') delete it[k]; else it[k] = +x.value; }
            else if (x.value.trim()) it[k] = x.value.trim(); else delete it[k];
          });
          var ob = d.querySelector('.in-opts');
          if (ob) it.opts = [].map.call(ob.querySelectorAll('.in-opt'), function (r) { var t = r.querySelector('[data-o]').value.trim().replace(/^!\s*/, ''); return t ? (r.querySelector('[data-ofail]').checked ? '! ' : '') + t : ''; }).filter(Boolean);
        });
      };
      var paint = function () {
        box.innerHTML = f.items.length ? f.items.map(row).join('') : '<p class="hint">No questions yet: choose a kind of answer below and tap + Add question.</p>';
        [].forEach.call(box.querySelectorAll('.in-it'), function (d) {
          var k = +d.getAttribute('data-k');
          d.oninput = function () { dirty = true; };
          [].forEach.call(d.querySelectorAll('[data-mv]'), function (b) { b.onclick = function () { read(); var j = k + +b.getAttribute('data-mv'), t = f.items[k]; f.items[k] = f.items[j]; f.items[j] = t; dirty = true; paint(); }; });
          d.querySelector('[data-del]').onclick = function () { read(); f.items.splice(k, 1); dirty = true; paint(); };
          var it = f.items[k], rb = d.querySelector('[data-rp]'), ob = d.querySelector('.in-opts');
          if (ob) {
            var addOpt = function (after, text) { var t = document.createElement('div'); t.innerHTML = optRow(text || ''); var r = t.firstChild; if (after && after.nextSibling) ob.insertBefore(r, after.nextSibling); else ob.appendChild(r); dirty = true; return r.querySelector('[data-o]'); };
            d.querySelector('[data-oadd]').onclick = function () { addOpt(null).focus(); };
            ob.onclick = function (e) { var b = e.target.closest('[data-orm]'); if (b) { b.parentNode.parentNode.removeChild(b.parentNode); dirty = true; } };
            ob.onkeydown = function (e) { if (e.key === 'Enter' && e.target.matches('[data-o]')) { e.preventDefault(); addOpt(e.target.parentNode).focus(); } };
            ob.onpaste = function (e) { // a pasted list becomes one option per line
              var tx = e.clipboardData && e.clipboardData.getData('text'); if (!tx || !/\n/.test(tx) || !e.target.matches('[data-o]')) return;
              e.preventDefault(); var rows = tx.split(/\r?\n/).map(function (z) { return z.trim(); }).filter(Boolean), at = e.target.parentNode;
              e.target.value = rows.shift() || ''; rows.forEach(function (z) { var inp = addOpt(at, z); at = inp.parentNode; });
            };
          }
          if (it.t === 'num') { var un = d.querySelector('[data-f=unit]'), us = d.querySelector('.in-unit'); un.addEventListener('input', function () { us.textContent = un.value; }); }
          if (rb) {
            paintRefs(d.querySelector('.in-refs'), it, function (left) { if (left.length) it.ref = left; else delete it.ref; dirty = true; paint(); });
            rb.onclick = function () { read(); GC.photos.pick().then(function (more) { if (more.length) { it.ref = (it.ref || []).concat(more); dirty = true; paint(); } }); };
          }
        });
      };
      var add = function (t) { read(); var it = { id: uid(), t: t, q: '' }; if (t === 'choice' || t === 'multi') it.opts = []; f.items.push(it); dirty = true; paint(); var ins = box.querySelectorAll('.in-it [data-f=q]'); if (ins.length) { ins[ins.length - 1].focus(); ins[ins.length - 1].scrollIntoView({ block: 'center' }); } };
      q('[data-a=add]').onclick = function () { add(q('#fe-type').value); };
      q('[data-a=sec]').onclick = function () { add('head'); };
      var check = function () {
        read();
        var err = opt.meta ? opt.meta.read(el, f) || '' : '';
        err = err ? err : !f.name ? 'Give the form a name.' : !asks(f.items).length ? 'Add at least one question.' : f.items.some(function (it) { return !it.q; }) ? 'Every question and heading needs its text.' :
          f.items.some(function (it) { return (it.t === 'choice' || it.t === 'multi') && !(it.opts || []).length; }) ? 'Give every list its options.' :
          f.items.some(function (it) { return it.t === 'num' && it.min != null && it.max != null && +it.min > +it.max; }) ? 'A number’s lower fail limit is above its upper one.' : '';
        q('#fe-err').textContent = err; return !err;
      };
      q('[data-a=no]').onclick = function () { if (!dirty || window.confirm('Leave without saving the form?')) { close(); if (back) back(); } };
      q('[data-a=try]').onclick = function () { if (!check()) return; var copy = JSON.parse(JSON.stringify(f)); fill({ preview: copy, back: function () { edit(copy, back, opt); } }); };
      q('[data-a=ok]').onclick = function () {
        if (!check()) return;
        f.v = (f.v || 0) + 1; f.ed = { t: Date.now(), by: me() };
        var list = st.forms().filter(function (x) { return x.id !== f.id; }), at = st.forms().map(function (x) { return x.id; }).indexOf(f.id);
        if (at >= 0) list.splice(at, 0, f); else list.push(f);
        st.save(list); close(); GC.toast('Saved “' + f.name + '”' + (f.v > 1 ? ' (version ' + f.v + '): new inspections use it; earlier ones keep the version they were filled in on.' : '.'), 'ok', 6000);
        if (back) back();
      };
      paint();
    });
  }

  // ---------- starting an inspection ----------
  /** o: { at: [lon, lat] } a new pin there; { l, w } fill a form in on that action; {} a new pin at your GPS position. */
  function start(o) {
    o = o || {};
    var fs = forms();
    if (!fs.length) { GC.toast('Build a form first: Inspections › Forms (or add the example forms).', 'warn', 6000); open('forms'); return; }
    if (!o.at && !o.w && GC.gps) GC.gps.start();
    GC.modal('<div class="in"><h2>Choose a form</h2>' + (o.w ? '<p class="sub">To fill in on “' + esc(o.w.name || 'this action') + '”.</p>' : o.feat ? '<p class="sub">To fill in on “' + esc(o.feat.n) + '” (' + esc(o.feat.ln) + ')' + (o.feat.ch != null ? ', ' + GC.fmtDist(o.feat.ch) + ' along it' : '') + '.</p>' : '<p class="sub">The inspection is pinned ' + (o.at ? 'where you pressed' : 'at your GPS position') + '.</p>') +
      '<div class="list in-pick">' + fs.map(function (f, k) { return '<button class="item" data-k="' + k + '"><div class="grow"><b>' + esc(f.name) + '</b><small>' + esc(f.desc || asks(f.items).length + ' questions') + '</small></div></button>'; }).join('') + '</div>' +
      '<div class="actions"><button class="btn" data-a="no">Cancel</button></div></div>', function (el, close) {
      el.querySelector('[data-a=no]').onclick = close;
      [].forEach.call(el.querySelectorAll('.in-pick [data-k]'), function (b) { b.onclick = function () { var f = fs[+b.getAttribute('data-k')]; close(); fill(Object.assign({ form: f }, o)); }; });
    });
  }
  function where(o) {
    if (o.at) return { lat: o.at[1], lon: o.at[0], acc: null, src: 'chosen' };
    var g = GC.gps && GC.gps.fix(), c = map.getCenter();
    if (g && Date.now() - g.t < 60000) return { lat: g.lat, lon: g.lon, acc: g.acc, ele: g.alt != null ? g.alt : null, src: 'gps' };
    return { lat: c.lat, lon: c.lng, acc: null, src: 'centre' };
  }

  // ---------- filling in ----------
  /** o: { form } new (o.at / o.l + o.w for the place), { l, w } an existing inspection, { preview: form }.
      Another module's inspection on its own item (js/dilap.js): o.slot names the item's key that holds it (default
      'insp'), o.formById finds its forms, o.ro opens it read-only, o.camera takes photos straight from the camera,
      o.onSave(w, x, done) runs after each save; o.l and o.w are then always given. */
  function fill(o) {
    var key = o.slot || 'insp', fById = o.formById || formById;
    var w0 = o.w && o.w[key] ? o.w : null, f = o.form || o.preview;
    var x = w0 ? JSON.parse(JSON.stringify(w0[key])) : { f: f.id, fn: f.name, v: f.v || 1, items: JSON.parse(JSON.stringify(f.items)), a: {}, c: {}, p: {}, st: 'draft', by: me(), t0: Date.now() };
    x.a = x.a || {}; x.c = x.c || {}; x.p = x.p || {};
    var orig = JSON.parse(JSON.stringify(x)); // as opened: what this session changes is told apart on saving
    var ro = !!(o.l && o.l.locked) || !!o.ro, pads = {}, timer = null, saved = false;
    var here = function () { var w = o.w; if (w && w.lat != null) return { lat: w.lat, lon: w.lon }; var p = where(o); return { lat: p.lat, lon: p.lon }; };
    var newer = w0 && fById(x.f) && (fById(x.f).v || 1) > (x.v || 1);
    var qHtml = function (it) {
      if (it.t === 'head') return '<h3 class="in-sec">' + esc(it.q) + '</h3>';
      var v = x.a[it.id], req = it.req ? '<i class="in-req" title="Required">*</i>' : '', id = esc(it.id), h = '';
      var seg = function (list) { return '<div class="in-seg">' + list.map(function (b) { return '<button type="button" data-v="' + b[0] + '" class="' + b[0] + (v === b[0] ? ' on' : '') + '">' + b[1] + '</button>'; }).join('') + '</div>'; };
      if (it.t === 'pf') h = seg([['pass', 'Pass'], ['fail', 'Fail'], ['na', 'N/A']]);
      else if (it.t === 'yn') h = seg([['yes', 'Yes'], ['no', 'No'], ['na', 'N/A']]);
      else if (it.t === 'text') h = '<input type="text" data-in value="' + esc(v || '') + '">';
      else if (it.t === 'para') h = '<textarea data-in rows="3">' + esc(v || '') + '</textarea>';
      else if (it.t === 'num') h = '<span class="in-num"><input type="number" step="any" inputmode="decimal" data-in value="' + esc(v == null ? '' : v) + '">' + (it.unit ? '<span>' + esc(it.unit) + '</span>' : '') + '</span>' +
        '';
      else if (it.t === 'date') h = '<input type="date" data-in value="' + esc(v || '') + '">';
      else if (it.t === 'choice') h = '<div class="in-chips">' + (it.opts || []).map(function (op) { var t = optLabel(op); return '<button type="button" data-v="' + esc(t) + '" class="' + (v === t ? 'on' : '') + (/^!/.test(op) ? ' bad' : '') + '">' + esc(t) + '</button>'; }).join('') + '</div>';
      else if (it.t === 'multi') h = '<div class="in-multi">' + (it.opts || []).map(function (op) { var t = optLabel(op); return '<label' + (/^!/.test(op) ? ' class="bad"' : '') + '><input type="checkbox" value="' + esc(t) + '"' + ((v || []).indexOf(t) >= 0 ? ' checked' : '') + '> ' + esc(t) + '</label>'; }).join('') + '</div>';
      else if (it.t === 'map') h = '<div class="in-map"><button type="button" class="in-mapv" aria-label="Map sketch"></button><div class="in-qb"><button type="button" class="btn" data-map>Draw on the map</button><button type="button" class="link" data-unmap hidden>Remove the sketch</button></div></div>';
      else if (it.t === 'sig') h = '<div class="pm-sigbox in-sig' + (v ? ' inked has' : '') + '">' + (v ? '<img alt="Signature" src="' + esc(v) + '"><button type="button" class="link" data-resign>Sign again</button>' : '<span class="pm-sighint">Sign here with a finger or the Pencil</span>') + '</div>';
      var extra = takesPhotos(it.t), cmt = extra && it.t !== 'photo' && it.t !== 'text' && it.t !== 'para';
      var rt = ruleText(it), crit = rt && it.t !== 'pf' ? '<small class="in-crit">Fails if ' + (it.t === 'num' || it.t === 'date' ? '' : 'the answer is ') + esc(rt) + '</small>' : '';
      var phq = it.phq && extra && it.t !== 'photo' ? '<small class="in-phreq">Photo required' + (it.phq === 'fail' ? ' if it fails' : '') + '</small>' : '';
      return '<div class="in-q' + (failed(it, v, x) ? ' fail' : '') + '" data-id="' + id + '"><div class="in-ql">' + esc(it.q) + req + (it.help ? '<small>' + esc(it.help) + '</small>' : '') + crit + phq + '</div>' +
        (it.ref && it.ref.length ? '<div class="in-refwrap"><small>Reference</small><div class="in-phs in-refs"></div></div>' : '') + h + (o.extra ? o.extra(it) : '') +
        (extra ? (cmt ? '<textarea class="in-cmt" rows="1" placeholder="Comment (optional)"' + (x.c[it.id] ? '' : ' hidden') + '>' + esc(x.c[it.id] || '') + '</textarea>' : '') +
          '<div class="in-phs in-ans"></div><div class="in-qb">' + (cmt ? '<button type="button" class="link" data-cmt>' + (x.c[it.id] ? '' : '+ Comment') + '</button>' : '') + '<button type="button" class="link" data-ph>+ Photo</button></div>' : '') + '</div>';
    };
    var head = o.preview ? '<p class="sub">Preview: nothing is saved.</p>' :
      (key === 'insp' ? '<label class="field">Name<input type="text" id="if-name" value="' + esc(o.w ? o.w.name || '' : '') + '" placeholder="' + esc(f ? f.name : x.fn) + ' (automatic)"></label>' : o.label ? '<p class="sub">' + esc(o.label) + '</p>' : '') + '<div class="cam-loc" id="if-loc"></div>';
    GC.modal('<div class="in in-fill"><h2>' + esc(x.fn) + '</h2>' + head + (newer ? '<p class="hint">This form has changed since this inspection was started; it stays on the version it was started on.</p>' : '') +
      (w0 && x.st === 'done' ? '<p class="hint">Completed by ' + esc(x.by) + ' · ' + GC.fmtTime(x.t1) + (x.ed ? ' · changed by ' + esc(x.ed.by) + ' ' + GC.fmtTime(x.ed.t) : '') + '</p>' : '') +
      '<div class="in-prog"></div><div class="in-qs">' + x.items.map(qHtml).join('') + '</div><p class="hint" id="if-err"></p>' +
      '<div class="actions"><button class="btn" data-a="no">' + (o.preview ? 'Back to the form' : 'Cancel') + '</button>' + (w0 ? '<button class="btn" data-a="pdf">PDF</button>' : '') + '<span class="spacer"></span>' +
      (o.preview || ro ? '' : '<button class="btn" data-a="draft">Save draft</button><button class="btn primary" data-a="done">Complete</button>') + '</div></div>', function (el, close) {
      var q = function (s) { return el.querySelector(s); };
      var prog = function () { var t = tally(x); q('.in-prog').innerHTML = '<b>' + t.n + ' of ' + t.of + '</b> answered' + (t.fails ? ' · <b class="bad">' + t.fails + ' failed</b>' : ''); };
      var mark = function (d, it) { d.classList.toggle('fail', failed(it, x.a[it.id], x)); prog(); };
      if (!o.preview && !w0) {
        var loc = q('#if-loc'), paintLoc = function () {
          var p = o.w ? { src: 'action' } : o.feat ? { src: 'feat' } : where(o);
          loc.className = 'cam-loc ' + (p.src === 'gps' ? (p.acc <= 10 ? 'good' : p.acc <= 30 ? 'fair' : 'poor') : p.src === 'centre' ? 'poor' : 'good');
          loc.textContent = p.src === 'action' ? 'On “' + (o.w.name || 'the action') + '”' : p.src === 'feat' ? 'On “' + o.feat.n + '” (' + o.feat.ln + ')' + (o.feat.ch != null ? ' · ' + GC.fmtDist(o.feat.ch) + ' along it' : '') : p.src === 'chosen' ? 'Pinned where you pressed' : p.src === 'gps' ? 'Pinned at your GPS position · ±' + Math.round(p.acc) + ' m' : 'Waiting for GPS… (if none comes, it goes at the map centre)';
        };
        paintLoc(); if (!o.at && !o.w) timer = setInterval(paintLoc, 800);
      } else if (w0 && q('#if-loc')) q('#if-loc').textContent = (w0.feat ? 'On “' + w0.feat.n + '” (' + w0.feat.ln + ')' + (w0.feat.ch != null ? ' · ' + GC.fmtDist(w0.feat.ch) + ' along it' : '') + ' · ' : '') + (w0.lat != null ? GC.fmtCoord ? GC.fmtCoord(w0.lat, w0.lon) : w0.lat.toFixed(6) + ', ' + w0.lon.toFixed(6) : '');
      x.items.forEach(function (it) {
        if (it.t === 'head') return;
        var d = el.querySelector('.in-q[data-id="' + it.id.replace(/"/g, '') + '"]'); if (!d) return;
        [].forEach.call(d.querySelectorAll('.in-seg [data-v], .in-chips [data-v]'), function (b) {
          b.onclick = function () { if (ro) return; var v = b.getAttribute('data-v'); x.a[it.id] = x.a[it.id] === v ? '' : v; [].forEach.call(b.parentNode.children, function (c) { c.classList.toggle('on', c.getAttribute('data-v') === x.a[it.id]); }); mark(d, it);
            if (failed(it, x.a[it.id], x)) { var cm = d.querySelector('.in-cmt'); if (cm && cm.hidden) { cm.hidden = false; var cb = d.querySelector('[data-cmt]'); if (cb) cb.textContent = ''; cm.placeholder = 'What is wrong? (comment)'; } } };
        });
        var inp = d.querySelector('[data-in]'); if (inp) { inp.disabled = ro; inp.oninput = inp.onchange = function () { x.a[it.id] = inp.value; mark(d, it); }; }
        [].forEach.call(d.querySelectorAll('.in-multi input'), function (c) { c.disabled = ro; c.onchange = function () { x.a[it.id] = [].filter.call(d.querySelectorAll('.in-multi input'), function (y) { return y.checked; }).map(function (y) { return y.value; }); mark(d, it); }; });
        var cm = d.querySelector('.in-cmt'); if (cm) { cm.disabled = ro; cm.oninput = function () { if (cm.value.trim()) x.c[it.id] = cm.value; else delete x.c[it.id]; }; }
        var cb = d.querySelector('[data-cmt]'); if (cb) cb.onclick = function () { cm.hidden = false; cb.textContent = ''; cm.focus(); };
        paintRefs(d.querySelector('.in-refs'), it, null);
        if (it.t === 'map') mapQ(d, it);
        var phs = d.querySelector('.in-ans'), paintPh = function () {
          if (!phs) return; var refs = x.p[it.id] || [];
          phs.innerHTML = refs.map(function (r, i) { return '<button type="button" class="in-ph" data-i="' + i + '"><img alt=""></button>'; }).join('');
          [].forEach.call(phs.querySelectorAll('.in-ph'), function (b) { var r = refs[+b.getAttribute('data-i')]; GC.photos.thumb(r.id, 200).then(function (u) { if (u) b.firstChild.src = u; }); b.onclick = function () { GC.photos.view(refs, +b.getAttribute('data-i'), ro ? null : function (left) { if (left.length) x.p[it.id] = left; else delete x.p[it.id]; paintPh(); prog(); }, { name: it.q }); }; });
        };
        paintPh();
        var pb = d.querySelector('[data-ph]'); if (pb) { pb.hidden = ro; pb.onclick = function () { ((o.pickFor && o.pickFor(it, x)) || GC.photos.pick(o.camera ? { camera: true } : null)).then(function (more) { if (more.length) { x.p[it.id] = (x.p[it.id] || []).concat(more); paintPh(); prog(); } }); }; }
        if (it.t === 'sig' && !ro) {
          var sb = d.querySelector('.in-sig'), mk = function () { sb.innerHTML = '<span class="pm-sighint">Sign here with a finger or the Pencil</span>'; sb.classList.remove('has', 'inked'); pads[it.id] = GC.permits.sigPad(sb); };
          if (!x.a[it.id]) mk(); else sb.querySelector('[data-resign]').onclick = function () { delete x.a[it.id]; mk(); prog(); };
        }
      });
      function mapQ(d, it) {
        var mv = d.querySelector('.in-mapv'), mb = d.querySelector('[data-map]'), un = d.querySelector('[data-unmap]');
        var paintMap = function () {
          var v = x.a[it.id], has = !!(v && v.s && v.s.length);
          mb.textContent = ro ? 'Open the sketch' : has ? 'Change the sketch' : 'Draw on the map'; mb.hidden = ro && !has; un.hidden = ro || !has;
          mv.classList.toggle('has', has);
          if (!has) { mv.innerHTML = '<span>' + (ro ? 'No sketch.' : 'Tap to draw on a map of this spot.') + '</span>'; return; }
          mv.innerHTML = '<span>Drawing the map…</span>';
          sketchImage(v, here(), 720, 450).then(function (u) { if (x.a[it.id] === v && u) mv.innerHTML = '<img alt="Map sketch" src="' + u + '">'; });
        };
        var openSk = function () {
          if (ro && !x.a[it.id]) return;
          sketchEdit({ v: x.a[it.id], at: here(), ro: ro, title: it.q, done: function (v) { if (v) x.a[it.id] = v; else delete x.a[it.id]; d.classList.remove('miss'); paintMap(); prog(); } });
        };
        mb.onclick = mv.onclick = openSk;
        un.onclick = function () { if (window.confirm('Remove the map sketch?')) { delete x.a[it.id]; paintMap(); prog(); } };
        paintMap();
      }
      prog();
      if (o.after) o.after(el, x);
      var collect = function () { Object.keys(pads).forEach(function (k) { if (!pads[k].empty()) x.a[k] = pads[k].data(); }); };
      var save = function (done) {
        collect();
        if (done) {
          var miss = x.items.filter(function (it) { return it.req && it.t !== 'head' && !answered(it, x); });
          var noPh = x.items.filter(function (it) { return needsPhoto(it, x); });
          if (miss.length || noPh.length) {
            var few = function (l) { return l.slice(0, 3).map(function (it) { return it.q; }).join('; ') + (l.length > 3 ? '; …' : '') + '.'; };
            q('#if-err').textContent = (miss.length ? 'Answer the required questions first: ' + few(miss) : '') + (miss.length && noPh.length ? ' ' : '') + (noPh.length ? 'Add photos to: ' + few(noPh) : '');
            [].forEach.call(el.querySelectorAll('.in-q.miss'), function (y) { y.classList.remove('miss'); });
            miss.concat(noPh).forEach(function (it) { var y = el.querySelector('.in-q[data-id="' + it.id + '"]'); if (y) y.classList.add('miss'); });
            var first = el.querySelector('.in-q[data-id="' + (miss[0] || noPh[0]).id + '"]'); if (first) first.scrollIntoView({ block: 'center' });
            return false;
          }
          var ce = o.check ? o.check(x) : ''; if (ce) { q('#if-err').textContent = ce; return false; } // the caller's own rule (e.g. a dilapidation change needs a comment)
        }
        var t = tally(x), l = o.l, w = o.w;
        if (done) { if (x.st !== 'done') { x.t1 = Date.now(); x.by = me(); } else x.ed = { t: Date.now(), by: me() }; x.st = 'done'; }
        else if (x.st !== 'done') x.st = 'draft';
        x.fails = t.fails;
        // the questions changed in this session carry the time, so they count over another device's older changes;
        // a photo removed here is noted, so the other device's copy of it does not bring it back
        var now = Date.now(), same = function (u, v) { return JSON.stringify(u) === JSON.stringify(v); }, ids = {};
        x.at = Object.assign({}, x.at);
        ['a', 'c', 'p'].forEach(function (k) { [x, orig].forEach(function (z) { Object.keys(z[k] || {}).forEach(function (id) { ids[id] = 1; }); }); });
        Object.keys(ids).forEach(function (id) {
          if (same(x.a[id], orig.a[id]) && same(x.c[id], orig.c[id]) && same(x.p[id], orig.p[id])) return;
          x.at[id] = now;
          var kept = {}; (x.p[id] || []).forEach(function (r) { kept[r.id] = 1; });
          (orig.p[id] || []).forEach(function (r) { if (!kept[r.id] && (x.rmPh || []).indexOf(r.id) < 0) x.rmPh = (x.rmPh || []).concat([r.id]); });
        });
        if (!Object.keys(x.at).length) delete x.at;
        var nm = q('#if-name') ? q('#if-name').value.trim() : '';
        if (l && !GC.layerById(l.id)) l = null; // its layer was removed meanwhile
        if (w) { // the pin as it is now: a sync may have brought a new copy of it while this was open
          l = l || (o.mkLayer ? o.mkLayer() : layer(true));
          var cur = (l.waypoints || []).filter(function (y) { return y.time === w.time; })[0];
          if (!cur) { cur = w; l.waypoints = (l.waypoints || []).concat([w]); } // deleted elsewhere meanwhile: kept, with this work
          w = cur;
          if (w[key]) x = combine(w[key], x); // another device's changes to it meanwhile stay
        }
        if (!w) {
          l = layer(true); ensureCat(l);
          var p = where(o), base = o.feat ? o.feat.n + ' – ' + x.fn : x.fn, n = l.waypoints.filter(function (y) { return y.insp && (o.feat ? y.name && y.name.indexOf(base) === 0 : y.insp.f === x.f); }).length + 1;
          w = { lat: p.lat, lon: p.lon, ele: p.ele != null ? p.ele : null, acc: p.acc, time: Date.now(), taken: Date.now(), name: nm || (o.feat && n === 1 ? base : base + ' ' + pad(n)), note: '', cat: CAT.id, imp: 0 };
          if (o.feat) w.feat = o.feat;
          l.waypoints.push(w);
          if (p.src === 'centre' && !o.feat) GC.toast('No GPS fix yet, so the inspection is at the map centre. Tap it › More › Move pin to put it in the right spot.', 'warn', 8000);
        } else { if (key === 'insp') ensureCat(l); if (nm && nm !== w.name) { w.name = nm; GC.camera.touch(w, ['name']); } if (key === 'insp' && w.cat == null) w.cat = CAT.id; }
        w[key] = x; saved = true; orig = JSON.parse(JSON.stringify(x));
        if (!l.visible) l.visible = true;
        GC.renderLayer(l); GC.applyLayerState(); GC.markDirty(l.id, true); GC.refreshLayers(true); GC.saveNow && GC.saveNow();
        GC.toast(done ? '“' + (o.label || w.name) + '” complete' + (x.fails ? ': ' + x.fails + ' failed item' + (x.fails === 1 ? '' : 's') + ' flagged.' : ', no failed items.') : key === 'insp' ? 'Draft saved: open it from Inspections or its pin to carry on.' : 'Draft saved: open it again from “' + (w.name || 'the asset') + '” to carry on.', done && x.fails ? 'warn' : 'ok', 6000);
        o.l = l; o.w = w;
        if (o.onSave) o.onSave(w, x, done);
        return true;
      };
      q('[data-a=no]').onclick = function () { close(); if (o.back) o.back(); };
      if (q('[data-a=draft]')) q('[data-a=draft]').onclick = function () { if (save(false)) { close(); if (o.back) o.back(); } };
      if (q('[data-a=done]')) q('[data-a=done]').onclick = function () { if (save(true)) { close(); if (o.back) o.back(); } };
      if (q('[data-a=pdf]')) q('[data-a=pdf]').onclick = function () { collect(); GC.insp.pdf({ l: o.l, w: Object.assign({}, w0, { insp: x }) }); };
    }, function () { clearInterval(timer); });
  }

  // ---------- map sketch: a map of the inspection's spot to draw on ----------
  // The answer is { c: [lon, lat] view centre, z zoom, vw/vh view size (px), s: [{ k colour, w width (px), p: [[lon, lat], …] }] }:
  // the marks are kept as coordinates, so the sketch redraws sharp at any size (form, PDF) over the same ground.
  var INKS = ['#e53935', '#fdd835', '#1e63d6', '#ffffff', '#202124'];
  function r7(v) { return Math.round(v * 1e7) / 1e7; }
  function baseDefs() {
    var key = GC.basemapKey || (GC.project && GC.project.basemap) || 'qld';
    return [GC.BASEMAPS[key], GC.BASEMAPS.esri].filter(function (d, i, a) { return d && a.indexOf(d) === i && d.layers && d.layers[0]; });
  }
  /** The sketch drawn into a W × H canvas (the view as drawn, fitted in): imagery, the project's layers (opt.layers), the pin, the marks, a scale bar. */
  function sketchCanvas(v, at, W, H, opt) {
    opt = opt || {};
    var k = Math.min(W / (v.vw || W), H / (v.vh || H)), z = v.z + Math.log(k) / Math.LN2, ws = 256 * Math.pow(2, z);
    var mc = Geo.merc(v.c[0], v.c[1]), ox = mc[0] * ws - W / 2, oy = mc[1] * ws - H / 2;
    var px = function (lon, lat) { var m = Geo.merc(lon, lat); return [m[0] * ws - ox, m[1] * ws - oy]; };
    var cv = document.createElement('canvas'); cv.width = W; cv.height = H;
    var ctx = cv.getContext('2d'); ctx.fillStyle = '#e8ebe6'; ctx.fillRect(0, 0, W, H);
    var tiles = function (def) {
      var lay = def.layers[0], tz = Math.max(0, Math.min(Math.round(z), (lay.o && lay.o.maxNativeZoom) || 19)), size = 256 * Math.pow(2, z - tz), jobs = [];
      for (var tx = Math.floor(ox / size); tx <= Math.floor((ox + W) / size); tx++) for (var ty = Math.floor(oy / size); ty <= Math.floor((oy + H) / size); ty++) {
        (function (tx, ty) {
          var url = lay.url.replace('{z}', tz).replace('{x}', tx).replace('{y}', ty).replace('{s}', (lay.o && lay.o.subdomains || 'a')[0]).replace('{r}', '');
          jobs.push(GC.pdf.loadImg(url).then(function (im) { if (im) ctx.drawImage(im, tx * size - ox, ty * size - oy, size + 0.5, size + 0.5); return !!im; }));
        })(tx, ty);
      }
      return Promise.all(jobs).then(function (r) { return { ok: r.filter(Boolean).length, n: r.length }; });
    };
    var defs = baseDefs(), tryDefs = function (i) { if (i >= defs.length) return Promise.resolve(null); return tiles(defs[i]).then(function (r) { return r.ok >= Math.max(1, r.n * 0.5) ? r : tryDefs(i + 1); }); };
    var tilesOk = false;
    return tryDefs(0).then(function (bg) {
      tilesOk = !!bg;
      return opt.layers && GC.mapRender ? GC.mapRender.draw(ctx, { z: z, ox: ox, oy: oy, w: W, h: H, k: Math.max(1, W / 900) }, { skip: function (l) { return l.photoPts; } }).catch(function () { return null; }) : null;
    }).then(function () {
      var d = opt.d || Math.max(1, W / 700); // marking size (pin, line halo, scale bar)
      if (at) { var p = px(at.lon, at.lat); ctx.beginPath(); ctx.arc(p[0], p[1], 8 * d, 0, 7); ctx.fillStyle = RED; ctx.fill(); ctx.lineWidth = 2.5 * d; ctx.strokeStyle = '#fff'; ctx.stroke(); }
      ctx.lineCap = ctx.lineJoin = 'round';
      (v.s || []).forEach(function (st) {
        ctx.beginPath(); st.p.forEach(function (q, i) { var p = px(q[0], q[1]); if (i) ctx.lineTo(p[0], p[1]); else ctx.moveTo(p[0], p[1]); });
        if (st.p.length === 1) { var p1 = px(st.p[0][0], st.p[0][1]); ctx.lineTo(p1[0] + 0.01, p1[1]); }
        ctx.lineWidth = (st.w || 5) * k + 2 * d; ctx.strokeStyle = st.k === '#202124' ? 'rgba(255,255,255,.6)' : 'rgba(0,0,0,.45)'; ctx.stroke();
        ctx.lineWidth = (st.w || 5) * k; ctx.strokeStyle = st.k || INKS[0]; ctx.stroke();
      });
      var mpp = 40075016.686 * Math.cos(v.c[1] * Math.PI / 180) / ws, target = W * 0.2 * mpp;
      var nice = [1, 2, 5].reduce(function (best, m) { var e = Math.pow(10, Math.floor(Math.log10(target))) * m; return e <= target ? e : best; }, Math.pow(10, Math.floor(Math.log10(target))));
      var bw = nice / mpp, x0 = 14 * d, y0 = H - 14 * d;
      ctx.fillStyle = 'rgba(255,255,255,.85)'; ctx.fillRect(x0 - 6 * d, y0 - 20 * d, bw + 12 * d, 28 * d);
      ctx.fillStyle = '#202124'; ctx.fillRect(x0, y0, bw, 3 * d); ctx.font = Math.round(12 * d) + 'px Helvetica, Arial, sans-serif'; ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
      ctx.fillText(nice >= 1000 ? nice / 1000 + ' km' : (nice < 1 ? nice.toFixed(1) : nice) + ' m', x0, y0 - 5 * d);
      (opt.pins || []).forEach(function (pn) { // numbered pins (the combined report's overview map)
        var q2 = px(pn.lon, pn.lat), r = 10 * d; if (q2[0] < -r || q2[1] < -r || q2[0] > W + r || q2[1] > H + r) return;
        ctx.beginPath(); ctx.arc(q2[0], q2[1], r + 2 * d, 0, 7); ctx.fillStyle = '#fff'; ctx.fill();
        ctx.beginPath(); ctx.arc(q2[0], q2[1], r, 0, 7); ctx.fillStyle = pn.c || RED; ctx.fill();
        ctx.fillStyle = '#fff'; ctx.font = 'bold ' + Math.round((String(pn.n).length > 2 ? 8 : 10) * d) + 'px Helvetica, Arial, sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText(String(pn.n), q2[0], q2[1] + 0.5 * d);
      });
      cv.tiles = tilesOk;
      return cv;
    });
  }
  var skCache = {};
  /** The sketch as a JPEG data URL (for the form). */
  function sketchImage(v, at, W, H) {
    var key = JSON.stringify([v, at, W, H]);
    if (!skCache[key]) skCache[key] = sketchCanvas(v, at, W, H).then(function (cv) { try { return cv.toDataURL('image/jpeg', 0.85); } catch (e) { return null; } });
    return skCache[key];
  }
  /** Full-screen map to draw on. o: { v (the answer or null), at: { lat, lon } the inspection's spot, ro, title, done(v | null) }. */
  function sketchEdit(o) {
    var ov = document.createElement('div'); ov.className = 'in-sk';
    ov.innerHTML = '<div class="in-sk-bar"><b class="in-sk-t">' + esc(o.title || 'Map sketch') + '</b>' +
      (o.ro ? '' : '<div class="in-sk-tools"><div class="in-sk-mode"><button type="button" data-mode="draw">Draw</button><button type="button" data-mode="move">Move</button></div>' +
        '<div class="in-sk-cols">' + INKS.map(function (c) { return '<button type="button" data-ink="' + c + '" style="--c:' + c + '" aria-label="Colour ' + c + '"></button>'; }).join('') + '</div>' +
        '<button type="button" class="btn" data-a="wid">Thick</button><button type="button" class="btn" data-a="undo">Undo</button><button type="button" class="btn" data-a="clear">Clear</button></div>') +
      '<span class="spacer"></span>' + (o.ro ? '<button type="button" class="btn primary" data-a="no">Close</button>' : '<button type="button" class="btn" data-a="no">Cancel</button><button type="button" class="btn primary" data-a="ok">Done</button>') + '</div>' +
      '<div class="in-sk-map"></div>' + (o.ro ? '' : '<div class="in-sk-hint">Draw with a finger or the Pencil. Tap Move to pan and pinch-zoom; the red dot is the inspection.</div>');
    document.body.appendChild(ov);
    var q = function (s) { return ov.querySelector(s); }, md = q('.in-sk-map');
    var m = L.map(md, { zoomControl: true, attributionControl: false, maxZoom: 22, minZoom: 3, zoomSnap: 1 });
    var defs = baseDefs(); (defs[0] ? defs[0].layers : []).forEach(function (d) { L.tileLayer(d.url, Object.assign({ maxZoom: 22 }, d.o)).addTo(m); });
    var v0 = o.v && o.v.c ? o.v : null, at = o.at || (v0 ? { lat: v0.c[1], lon: v0.c[0] } : null);
    m.setView(v0 ? [v0.c[1], v0.c[0]] : [at.lat, at.lon], v0 ? v0.z : 19, { animate: false });
    if (at) L.circleMarker([at.lat, at.lon], { radius: 8, color: '#fff', weight: 2.5, fillColor: RED, fillOpacity: 1, interactive: false }).addTo(m);
    var grp = L.layerGroup().addTo(m), strokes = v0 ? JSON.parse(JSON.stringify(v0.s || [])) : [], hist = [], ink = INKS[0], wid = 5, mode = 'draw', changed = false;
    var style = function (st) { return { color: st.k, weight: st.w, opacity: 1, lineCap: 'round', lineJoin: 'round', interactive: false }; };
    var lls = function (st) { return st.p.map(function (q2) { return [q2[1], q2[0]]; }); };
    var redraw = function () { grp.clearLayers(); strokes.forEach(function (st) { L.polyline(lls(st), style(st)).addTo(grp); }); paintBar(); };
    var setMode = function (mo) {
      mode = o.ro ? 'move' : mo;
      ['dragging', 'touchZoom', 'doubleClickZoom', 'boxZoom'].forEach(function (h) { if (m[h]) { if (mode === 'draw') m[h].disable(); else m[h].enable(); } });
      md.classList.toggle('drawing', mode === 'draw'); paintBar();
    };
    var paintBar = function () {
      if (o.ro) return;
      [].forEach.call(ov.querySelectorAll('[data-mode]'), function (b) { b.classList.toggle('on', b.getAttribute('data-mode') === mode); });
      [].forEach.call(ov.querySelectorAll('[data-ink]'), function (b) { b.classList.toggle('on', b.getAttribute('data-ink') === ink); });
      q('[data-a=wid]').textContent = wid > 5 ? 'Thin' : 'Thick'; q('[data-a=undo]').disabled = !hist.length; q('[data-a=clear]').disabled = !strokes.length;
    };
    var cur = null, pid = null, last = null;
    var llOf = function (e) { var ll = m.mouseEventToLatLng(e); return [r7(ll.lng), r7(ll.lat)]; };
    md.addEventListener('pointerdown', function (e) {
      if (mode !== 'draw' || cur || (e.target.closest && e.target.closest('.leaflet-control'))) return;
      e.preventDefault(); e.stopPropagation();
      pid = e.pointerId; try { md.setPointerCapture(pid); } catch (er) { /* not capturable */ }
      cur = { k: ink, w: wid, p: [llOf(e)] }; last = [e.clientX, e.clientY];
      cur.line = L.polyline(lls(cur), style(cur)).addTo(grp);
    }, true);
    md.addEventListener('pointermove', function (e) {
      if (!cur || e.pointerId !== pid) return;
      e.preventDefault(); e.stopPropagation();
      if (Math.abs(e.clientX - last[0]) + Math.abs(e.clientY - last[1]) < 3) return;
      last = [e.clientX, e.clientY]; var p = llOf(e); cur.p.push(p); cur.line.addLatLng([p[1], p[0]]);
    }, true);
    var end = function (e) {
      if (!cur || e.pointerId !== pid) return;
      e.stopPropagation();
      hist.push(strokes.slice()); strokes = strokes.concat([{ k: cur.k, w: cur.w, p: cur.p }]); cur = null; changed = true; redraw();
    };
    md.addEventListener('pointerup', end, true); md.addEventListener('pointercancel', end, true);
    var gone = false, close = function (v) { if (gone) return; gone = true; window.removeEventListener('keydown', key, true); m.remove(); if (ov.parentNode) ov.parentNode.removeChild(ov); if (v !== undefined && o.done) o.done(v); };
    var cancel = function () { if (!changed || o.ro || window.confirm('Leave without keeping these marks?')) close(); };
    var key = function (e) { if (e.key === 'Escape') { e.stopImmediatePropagation(); e.preventDefault(); cancel(); } };
    window.addEventListener('keydown', key, true);
    q('[data-a=no]').onclick = cancel;
    if (!o.ro) {
      [].forEach.call(ov.querySelectorAll('[data-mode]'), function (b) { b.onclick = function () { setMode(b.getAttribute('data-mode')); }; });
      [].forEach.call(ov.querySelectorAll('[data-ink]'), function (b) { b.onclick = function () { ink = b.getAttribute('data-ink'); setMode('draw'); }; });
      q('[data-a=wid]').onclick = function () { wid = wid > 5 ? 5 : 10; setMode('draw'); };
      q('[data-a=undo]').onclick = function () { if (hist.length) { strokes = hist.pop(); changed = true; redraw(); } };
      q('[data-a=clear]').onclick = function () { if (strokes.length) { hist.push(strokes); strokes = []; changed = true; redraw(); } };
      q('[data-a=ok]').onclick = function () {
        var c = m.getCenter(), sz = m.getSize();
        close(strokes.length ? { c: [r7(c.lng), r7(c.lat)], z: m.getZoom(), vw: sz.x, vh: sz.y, s: strokes } : null);
      };
    }
    setMode('draw'); redraw();
    setTimeout(function () { if (!gone) m.invalidateSize(false); }, 0);
    return { map: m, el: ov };
  }

  // ---------- on the action's card ----------
  function cardBlock(l, w) {
    var x = w.insp, s = status(x), d = document.createElement('div'); d.className = 'in-card';
    d.innerHTML = '<div><b>' + esc(x.fn) + '</b><span class="in-badge" style="--c:' + s.c + '">' + esc(s.n) + '</span></div>' +
      (w.feat ? '<div class="in-on">On <button type="button" class="link" data-a="feat">' + esc(w.feat.n) + '</button> · ' + esc(w.feat.ln) + (w.feat.ch != null ? ' · ' + GC.fmtDist(w.feat.ch) + ' along it' : '') + '</div>' : '') +
      (tally(x).failed.length ? '<ul class="in-fails">' + tally(x).failed.slice(0, 4).map(function (it) { return '<li>' + esc(it.q) + (x.c[it.id] ? ' — ' + esc(x.c[it.id]) : '') + '</li>'; }).join('') + '</ul>' : '') +
      '<div class="row-btns"><button class="btn primary" data-a="open">Open inspection</button><button class="btn" data-a="pdf">PDF</button></div>';
    d.querySelector('[data-a=open]').onclick = function () { GC.closeInspector(); fill({ l: l, w: w }); };
    d.querySelector('[data-a=pdf]').onclick = function () { GC.insp.pdf({ l: l, w: w }); };
    var fb = d.querySelector('[data-a=feat]'); if (fb) fb.onclick = function () { if (!showFeat(w.feat)) GC.toast('“' + w.feat.n + '” is not in this project any more (its layer was removed or changed).', 'warn', 6000); };
    return d;
  }

  // ---------- inspections on imported features (KMZ, KML, shapefile, GeoJSON) and drawn items ----------
  // An inspection on a feature is still a pin (an action) so it syncs, reports and exports like the others; w.feat links it:
  // { l: layer id, i: feature index (imported layers) or id: item id (drawing layers), n: name, ln: layer name, k: 'Point' | 'Line' | 'Area', ch: metres along a line }.
  function linked(lid, key) { return all().filter(function (x) { var f = x.w.feat; return f && f.l === lid && (f.i === key || f.id === key); }); }
  function showFeat(f) {
    var l = GC.layerById(f.l); if (!l) return false;
    if (f.id != null) { var el = (l.items || []).filter(function (it) { return it.id === f.id; })[0]; if (!el) return false; GC.closeInspector(); GC.inspectItem(l, el); return true; }
    if (!l.geojson || !l.geojson.features[f.i]) return false;
    GC.closeInspector(); GC.showFeature(l, f.i); return true;
  }
  /** Where an inspection on this geometry goes: a point's own spot; on a line, the point of it nearest the tap (else halfway), with the distance along it; an area: the tap. */
  function placeOn(g, tap) {
    if (!g) return tap ? { at: [tap.lng, tap.lat], k: 'Point' } : null;
    if (g.type === 'GeometryCollection') g = g.geometries[0];
    if (g.type === 'Point') return { at: g.coordinates.slice(0, 2), k: 'Point' };
    if (g.type === 'MultiPoint') return { at: g.coordinates[0].slice(0, 2), k: 'Point' };
    var parts = g.type === 'LineString' ? [g.coordinates] : g.type === 'MultiLineString' ? g.coordinates : null;
    if (parts) {
      var best = null;
      parts.forEach(function (line) {
        if (line.length < 2) return;
        if (!tap) { if (best) return; var half = Geo.pathLength(line) / 2, run = 0; for (var i = 1; i < line.length; i++) { var d = Geo.pathLength([line[i - 1], line[i]]); if (run + d >= half) { var t = d ? (half - run) / d : 0; best = { at: [line[i - 1][0] + (line[i][0] - line[i - 1][0]) * t, line[i - 1][1] + (line[i][1] - line[i - 1][1]) * t], ch: half, dd: 0 }; return; } run += d; } return; }
        var k = Math.cos(tap.lat * Math.PI / 180), acc = 0;
        for (var j = 1; j < line.length; j++) {
          var a = line[j - 1], b = line[j], ax = (a[0] - tap.lng) * k, ay = a[1] - tap.lat, bx = (b[0] - tap.lng) * k, by = b[1] - tap.lat, vx = bx - ax, vy = by - ay, vv = vx * vx + vy * vy;
          var u = vv ? Math.max(0, Math.min(1, -(ax * vx + ay * vy) / vv)) : 0, px = ax + vx * u, py = ay + vy * u, dd = px * px + py * py;
          var seg = Geo.pathLength([a, b]);
          if (!best || dd < best.dd) best = { at: [a[0] + (b[0] - a[0]) * u, a[1] + (b[1] - a[1]) * u], ch: acc + seg * u, dd: dd };
          acc += seg;
        }
      });
      if (best) return { at: [Math.round(best.at[0] * 1e7) / 1e7, Math.round(best.at[1] * 1e7) / 1e7], ch: Math.round(best.ch * 10) / 10, k: 'Line' };
    }
    if (tap) return { at: [tap.lng, tap.lat], k: 'Area' };
    var c = L.geoJSON(g).getBounds().getCenter(); return { at: [c.lng, c.lat], k: 'Area' };
  }
  /** For a feature's card: its inspections (Open each) and Fill in a form… (null when Inspections is off and it has none). key: feature index or drawn item id. */
  function featBlock(l, key, name, geom, tap) {
    var list = linked(l.id, key); if (!on() && !list.length) return null;
    var d = document.createElement('div'); d.className = 'in-card in-feat';
    d.innerHTML = '<div><b>Inspections</b>' + (list.length ? ' <small>' + list.length + '</small>' : '') + '</div>' +
      (list.length ? '<div class="in-flist">' + list.map(function (x, k) { var s = status(x.w.insp); return '<div class="in-frow"><span class="grow">' + esc(x.w.name || x.w.insp.fn) + '<small>' + esc(x.w.insp.fn) + ' · ' + GC.fmtTime(x.w.insp.t1 || x.w.insp.t0) + (x.w.feat.ch != null ? ' · ' + GC.fmtDist(x.w.feat.ch) + ' along' : '') + '</small></span><span class="in-badge" style="--c:' + s.c + '">' + esc(s.k === 'fail' ? 'Failed ' + x.w.insp.fails : s.k === 'pass' ? 'Passed' : 'Draft' + (x.w.insp.fails ? ' · ' + x.w.insp.fails + ' failed' : '')) + '</span><button class="btn" data-o="' + k + '">Open</button></div>'; }).join('') + '</div>' : '<p class="hint">None yet.</p>') +
      (on() ? '<div class="row-btns"><button class="btn primary" data-a="fill">Fill in a form…</button></div>' : '');
    [].forEach.call(d.querySelectorAll('[data-o]'), function (b) { b.onclick = function () { var x = list[+b.getAttribute('data-o')]; GC.closeInspector(); fill({ l: x.l, w: x.w }); }; });
    var fb = d.querySelector('[data-a=fill]'); if (fb) fb.onclick = function () { startOn(l, key, name, geom, tap); };
    return d;
  }
  function startOn(l, key, name, geom, tap) {
    var pl = placeOn(geom, tap); if (!pl) return;
    var feat = { l: l.id, n: name || 'Feature', ln: l.name, k: pl.k }; if (typeof key === 'number') feat.i = key; else feat.id = key; if (pl.ch != null) feat.ch = pl.ch;
    GC.closeInspector(); start({ at: pl.at, feat: feat });
  }
  function featMore(l, key, name, geom, tap) { return on() ? [{ label: 'Fill in a form…', fn: function () { startOn(l, key, name, geom, tap); } }] : []; }
  function moreItems(l, w) {
    if (!on() || w.insp || l.locked) return [];
    return [{ label: 'Fill in a form…', fn: function () { GC.closeInspector(); start({ l: l, w: w }); } }];
  }

  // ---------- CSV ----------
  function csv(rows) {
    if (!rows.length) { GC.toast('No inspections to export.', 'warn'); return; }
    var cols = [], seen = {};
    rows.forEach(function (r) { asks(r.w.insp.items).forEach(function (it) { if (!seen[it.id]) { seen[it.id] = 1; cols.push(it); } }); });
    var qf = function (v) { v = String(v == null ? '' : v); return /[",\r\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; };
    var lots = GC.lots && GC.lots.has();
    var head = ['Inspection', 'Form', 'Attached to', 'Along it (m)', 'Form version', 'Status', 'Failed items', 'Inspector', 'Started', 'Completed', 'Latitude', 'Longitude'].concat(cols.map(function (it) { return it.q; }), lots ? ['Lot'] : []);
    var many = {}; rows.forEach(function (r) { many[r.w.insp.f] = 1; });
    var out = [head.map(qf).join(',')].concat(rows.map(function (r) {
      var x = r.w.insp, s = status(x), byId = {}; x.items.forEach(function (it) { byId[it.id] = it; });
      return [r.w.name, x.fn, r.w.feat ? r.w.feat.n + ' (' + r.w.feat.ln + ')' : '', r.w.feat && r.w.feat.ch != null ? r.w.feat.ch : '', x.v || 1, s.k === 'draft' ? 'Draft' : 'Complete', tally(x).fails, x.by, GC.fmtTime(x.t0), x.t1 ? GC.fmtTime(x.t1) : '', r.w.lat.toFixed(7), r.w.lon.toFixed(7)]
        .concat(cols.map(function (it) { var mine = byId[it.id]; if (!mine) return ''; var t = answerText(mine, x); return x.c[it.id] ? (t ? t + ' — ' : '') + x.c[it.id] : t; }), lots ? [lotOf(r.w)] : []).map(qf).join(',');
    }));
    GC.saveBlob(new Blob(['﻿' + out.join('\r\n')], { type: 'text/csv' }), (Object.keys(many).length === 1 ? rows[0].w.insp.fn : 'Inspections') + ' ' + day(Date.now()) + '.csv');
  }

  // ---------- wiring ----------
  var btn = GC.$('btn-insp'); if (btn) btn.onclick = function () { open(); };
  apply();
  GC.insp = { filter: function (o) { Object.keys(o || {}).forEach(function (k) { st[k] = o[k]; }); }, combine: combine, edit: edit, open: open, start: start, fill: fill, on: on, apply: apply, cardBlock: cardBlock, moreItems: moreItems, csv: csv, featBlock: featBlock, featMore: featMore, linked: linked, placeOn: placeOn, all: all, forms: forms, saveForms: saveForms,
    status: status, CAT: CAT, sketchEdit: sketchEdit, sketchCanvas: sketchCanvas, lib: { failed: failed, tally: tally, answered: answered, needsPhoto: needsPhoto, answerText: answerText, status: status, asks: asks, ruleText: ruleText, optLabel: optLabel,
      sketchCanvas: sketchCanvas, day: day, me: me, takesPhotos: takesPhotos, RED: RED, GREEN: GREEN, AMBER: AMBER },
    _test: { ruleText: ruleText, failed: failed, tally: tally, answerText: answerText, examples: examples, needsPhoto: needsPhoto } };
})(window);
