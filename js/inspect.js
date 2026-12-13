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
   A4 PDF; the register exports a CSV with a column per question. Forms move between projects as .json files. */
(function (global) {
  'use strict';
  var GC = global.GC, Geo = global.Geo, map = GC.map, esc = GC.esc;
  var TYPES = { head: 'Section heading', pf: 'Pass / Fail / N/A', yn: 'Yes / No / N/A', text: 'Short text', para: 'Long text', num: 'Number',
    date: 'Date', choice: 'Pick one', multi: 'Tick any', photo: 'Photos', map: 'Map sketch', sig: 'Signature' };
  var ORDER = ['pf', 'yn', 'text', 'para', 'num', 'date', 'choice', 'multi', 'photo', 'map', 'sig', 'head'];
  var CAN_FAIL = { pf: 1, yn: 1, num: 1, choice: 1, multi: 1 };
  /** Question kinds that take photos with the answer (a Photos question is all photos; a map sketch and a signature take none). */
  function takesPhotos(t) { return t !== 'head' && t !== 'sig' && t !== 'map'; }
  var CAT = { id: 'insp', name: 'Inspection', icon: 'clip' };
  var RED = '#d62f2f', GREEN = '#1e8e3e', AMBER = '#b06000';
  var st = { q: '', f: '', s: '' }; // register filters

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
  function optFails(it, v) { return (it.opts || []).some(function (o) { return /^!/.test(o) && optLabel(o) === v; }); }
  /** Is this answer a failed item? */
  function failed(it, v) {
    if (v == null || v === '') return false;
    if (it.t === 'pf') return v === 'fail';
    if (it.t === 'yn') return v === 'no' && !it.noOk;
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
    return it.phq === 'all' || (it.phq === 'fail' && failed(it, x.a[it.id]));
  }
  function asks(items) { return items.filter(function (it) { return it.t !== 'head'; }); }
  function tally(x) {
    var q = asks(x.items), n = 0, f = 0, fl = [];
    q.forEach(function (it) { if (answered(it, x)) n++; if (failed(it, x.a[it.id])) { f++; fl.push(it); } });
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
        ['pf', 'Spoil kept at least 1 m back from the edge'], ['yn', 'Any confined space entry today?', { noOk: true }],
        ['head', 'Environment'], ['pf', 'Erosion and sediment controls working'], ['pf', 'No spills; spill kit on site'],
        ['choice', 'Weather', { opts: ['Fine', 'Overcast', 'Rain', '! Storm / lightning'] }], ['para', 'Comments'], ['photo', 'Site photos'], ['sig', 'Inspector signature', { req: true }]]),
      ex('Excavation inspection', 'Before anyone enters a trench, and daily while it is open.', [
        ['num', 'Depth', { unit: 'm', req: true }], ['choice', 'Ground support', { opts: ['Benching', 'Battering', 'Shoring / trench shield', 'None needed (under 1.5 m)'], req: true }],
        ['pf', 'Ground support installed as designed'], ['pf', 'Safe access and egress (ladder every 9 m)', { req: true }],
        ['pf', 'Services located and protected'], ['pf', 'No water build-up; dewatering working'], ['pf', 'Edge protection and barricades in place'],
        ['yn', 'Any cracking, slumping or movement?', { noOk: true }], ['photo', 'Photos of the excavation'], ['sig', 'Competent person', { req: true }]]),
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
    body.innerHTML = '<div class="in-bar"><button class="btn primary" data-a="new">+ New inspection</button><input type="search" id="in-q" placeholder="Search" value="' + esc(st.q) + '">' +
      '<select id="in-f"><option value="">All forms</option>' + Object.keys(names).map(function (k) { return '<option value="' + esc(k) + '"' + (st.f === k ? ' selected' : '') + '>' + esc(names[k]) + '</option>'; }).join('') + '</select>' +
      '<select id="in-s"><option value="">Any status</option><option value="draft">Drafts</option><option value="pass">Complete, no fails</option><option value="fail">Failed items</option></select>' +
      '<button class="btn" data-a="csv">Export CSV</button></div><div class="in-list"></div>';
    var q = function (s) { return body.querySelector(s); };
    q('#in-s').value = st.s;
    var paint = function () {
      var rows = all().filter(function (x) {
        var i = x.w.insp, s = status(i).k, t = st.q.toLowerCase();
        return (!st.f || i.f === st.f) && (!st.s || st.s === s) && (!t || [x.w.name, i.fn, i.by, x.w.note].join(' ').toLowerCase().indexOf(t) >= 0);
      });
      var list = q('.in-list');
      if (!rows.length) { list.innerHTML = '<p class="hint">' + (all().length ? 'No inspections match.' : fs.length ? 'No inspections yet. Tap + New inspection, choose a form and fill it in where you are.' : 'No forms yet: open the Forms tab to build one, or add the example forms.') + '</p>'; return; }
      list.innerHTML = rows.map(function (x, k) {
        var i = x.w.insp, s = status(i);
        return '<div class="in-row" data-k="' + k + '"><div class="grow"><b>' + esc(x.w.name || i.fn) + '</b><small>' + esc(i.fn) + ' · ' + esc(i.by || '') + ' · ' + GC.fmtTime(i.t1 || i.t0) + '</small></div>' +
          '<span class="in-badge" style="--c:' + s.c + '">' + esc(s.n) + '</span><button class="btn" data-o="' + k + '">Open</button><button class="btn" data-m="' + k + '">Map</button></div>';
      }).join('');
      [].forEach.call(list.querySelectorAll('[data-o]'), function (b) { b.onclick = function () { var x = rows[+b.getAttribute('data-o')]; fill({ l: x.l, w: x.w, back: function () { open('insp'); } }); }; });
      [].forEach.call(list.querySelectorAll('[data-m]'), function (b) { b.onclick = function () { var x = rows[+b.getAttribute('data-m')]; close(); map.setView([x.w.lat, x.w.lon], Math.max(map.getZoom(), 18)); GC.inspectWaypoint(x.l, x.w); }; });
    };
    q('#in-q').oninput = function () { st.q = q('#in-q').value; paint(); };
    q('#in-f').onchange = function () { st.f = q('#in-f').value; paint(); };
    q('#in-s').onchange = function () { st.s = q('#in-s').value; paint(); };
    q('[data-a=new]').onclick = function () { start({ back: function () { open('insp'); } }); };
    q('[data-a=csv]').onclick = function () { csv(all().filter(function (x) { return !st.f || x.w.insp.f === st.f; })); };
    paint();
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
  function edit(f0, back) {
    var f = f0 ? JSON.parse(JSON.stringify(f0)) : { id: uid(), name: '', desc: '', v: 0, items: [] }, dirty = false;
    var row = function (it, k) {
      var opts = it.t === 'choice' || it.t === 'multi', ph = takesPhotos(it.t) && it.t !== 'photo';
      var sel = function (v) { return (it.phq || '') === v ? ' selected' : ''; };
      return '<div class="in-it' + (it.t === 'head' ? ' head' : '') + '" data-k="' + k + '"><div class="in-it-top"><span class="in-ty">' + esc(TYPES[it.t]) + '</span><span class="spacer"></span>' +
        '<button class="ib" data-mv="-1" title="Move up"' + (k ? '' : ' disabled') + '>▲</button><button class="ib" data-mv="1" title="Move down"' + (k < f.items.length - 1 ? '' : ' disabled') + '>▼</button><button class="ib" data-del title="Remove">✕</button></div>' +
        '<input type="text" data-f="q" value="' + esc(it.q || '') + '" placeholder="' + (it.t === 'head' ? 'Section title' : 'Question') + '">' +
        (it.t === 'head' ? '' : '<div class="in-it-opts"><label><input type="checkbox" data-f="req"' + (it.req ? ' checked' : '') + '> Required</label>' +
          (it.t === 'yn' ? '<label><input type="checkbox" data-f="noOk"' + (it.noOk ? ' checked' : '') + '> “No” is fine (not a failed item)</label>' : '') +
          (it.t === 'num' ? '<label>Unit <input type="text" data-f="unit" value="' + esc(it.unit || '') + '" size="5"></label><label>Allowed from <input type="number" step="any" data-f="min" value="' + esc(it.min == null ? '' : it.min) + '"></label><label>to <input type="number" step="any" data-f="max" value="' + esc(it.max == null ? '' : it.max) + '"></label>' : '') +
          (ph ? '<label>Photos <select data-f="phq"><option value=""' + sel('') + '>Optional</option><option value="all"' + sel('all') + '>Required</option>' +
            (CAN_FAIL[it.t] ? '<option value="fail"' + sel('fail') + '>Required when failed</option>' : '') + '</select></label>' : '') +
          (it.t === 'map' ? '<span class="hint">The inspector draws on a map of the inspection’s location (marks, arrows, areas).</span>' : '') + '</div>') +
        (opts ? '<textarea data-f="opts" rows="3" placeholder="One option per line. Start a line with ! to make it a failed item.">' + esc((it.opts || []).join('\n')) + '</textarea>' : '') +
        '<input type="text" data-f="help" value="' + esc(it.help || '') + '" placeholder="Help text (optional)" class="in-help">' +
        (it.t === 'head' ? '' : '<div class="in-refrow"><div class="in-phs in-refs"></div><button type="button" class="link" data-rp>+ Reference photo</button>' +
          '<small>Shown with the question, e.g. what good looks like.</small></div>') + '</div>';
    };
    GC.modal('<div class="in in-edit"><h2>' + (f0 ? 'Edit form' : 'New form') + '</h2>' +
      '<label class="field">Form name<input type="text" id="fe-name" value="' + esc(f.name) + '" placeholder="e.g. Daily site inspection"></label>' +
      '<label class="field">Description<input type="text" id="fe-desc" value="' + esc(f.desc || '') + '" placeholder="When and how to use it (optional)"></label>' +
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
        });
      };
      var paint = function () {
        box.innerHTML = f.items.length ? f.items.map(row).join('') : '<p class="hint">No questions yet: choose a kind of answer below and tap + Add question.</p>';
        [].forEach.call(box.querySelectorAll('.in-it'), function (d) {
          var k = +d.getAttribute('data-k');
          d.oninput = function () { dirty = true; };
          [].forEach.call(d.querySelectorAll('[data-mv]'), function (b) { b.onclick = function () { read(); var j = k + +b.getAttribute('data-mv'), t = f.items[k]; f.items[k] = f.items[j]; f.items[j] = t; dirty = true; paint(); }; });
          d.querySelector('[data-del]').onclick = function () { read(); f.items.splice(k, 1); dirty = true; paint(); };
          var it = f.items[k], rb = d.querySelector('[data-rp]');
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
        var err = !f.name ? 'Give the form a name.' : !asks(f.items).length ? 'Add at least one question.' : f.items.some(function (it) { return !it.q; }) ? 'Every question and heading needs its text.' :
          f.items.some(function (it) { return (it.t === 'choice' || it.t === 'multi') && !(it.opts || []).length; }) ? 'Give every list its options (one per line).' : '';
        q('#fe-err').textContent = err; return !err;
      };
      q('[data-a=no]').onclick = function () { if (!dirty || window.confirm('Leave without saving the form?')) { close(); if (back) back(); } };
      q('[data-a=try]').onclick = function () { if (!check()) return; var copy = JSON.parse(JSON.stringify(f)); fill({ preview: copy, back: function () { edit(copy, back); } }); };
      q('[data-a=ok]').onclick = function () {
        if (!check()) return;
        f.v = (f.v || 0) + 1; f.ed = { t: Date.now(), by: me() };
        var list = forms().filter(function (x) { return x.id !== f.id; }), at = forms().map(function (x) { return x.id; }).indexOf(f.id);
        if (at >= 0) list.splice(at, 0, f); else list.push(f);
        saveForms(list); close(); GC.toast('Saved “' + f.name + '”' + (f.v > 1 ? ' (version ' + f.v + '): new inspections use it; earlier ones keep the version they were filled in on.' : '.'), 'ok', 6000);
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
    GC.modal('<div class="in"><h2>Choose a form</h2>' + (o.w ? '<p class="sub">To fill in on “' + esc(o.w.name || 'this action') + '”.</p>' : '<p class="sub">The inspection is pinned ' + (o.at ? 'where you pressed' : 'at your GPS position') + '.</p>') +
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
  /** o: { form } new (o.at / o.l + o.w for the place), { l, w } an existing inspection, { preview: form }. */
  function fill(o) {
    var w0 = o.w && o.w.insp ? o.w : null, f = o.form || o.preview;
    var x = w0 ? JSON.parse(JSON.stringify(w0.insp)) : { f: f.id, fn: f.name, v: f.v || 1, items: JSON.parse(JSON.stringify(f.items)), a: {}, c: {}, p: {}, st: 'draft', by: me(), t0: Date.now() };
    x.a = x.a || {}; x.c = x.c || {}; x.p = x.p || {};
    var ro = !!(o.l && o.l.locked), pads = {}, timer = null, saved = false;
    var here = function () { var w = o.w; if (w && w.lat != null) return { lat: w.lat, lon: w.lon }; var p = where(o); return { lat: p.lat, lon: p.lon }; };
    var newer = w0 && formById(x.f) && (formById(x.f).v || 1) > (x.v || 1);
    var qHtml = function (it) {
      if (it.t === 'head') return '<h3 class="in-sec">' + esc(it.q) + '</h3>';
      var v = x.a[it.id], req = it.req ? '<i class="in-req" title="Required">*</i>' : '', id = esc(it.id), h = '';
      var seg = function (list) { return '<div class="in-seg">' + list.map(function (b) { return '<button type="button" data-v="' + b[0] + '" class="' + b[0] + (v === b[0] ? ' on' : '') + '">' + b[1] + '</button>'; }).join('') + '</div>'; };
      if (it.t === 'pf') h = seg([['pass', 'Pass'], ['fail', 'Fail'], ['na', 'N/A']]);
      else if (it.t === 'yn') h = seg([['yes', 'Yes'], ['no', 'No'], ['na', 'N/A']]);
      else if (it.t === 'text') h = '<input type="text" data-in value="' + esc(v || '') + '">';
      else if (it.t === 'para') h = '<textarea data-in rows="3">' + esc(v || '') + '</textarea>';
      else if (it.t === 'num') h = '<span class="in-num"><input type="number" step="any" inputmode="decimal" data-in value="' + esc(v == null ? '' : v) + '">' + (it.unit ? '<span>' + esc(it.unit) + '</span>' : '') + '</span>' +
        (it.min != null || it.max != null ? '<small class="in-rng">Allowed ' + (it.min != null ? 'from ' + it.min : '') + (it.max != null ? ' up to ' + it.max : '') + (it.unit ? ' ' + esc(it.unit) : '') + '</small>' : '');
      else if (it.t === 'date') h = '<input type="date" data-in value="' + esc(v || '') + '">';
      else if (it.t === 'choice') h = '<div class="in-chips">' + (it.opts || []).map(function (op) { var t = optLabel(op); return '<button type="button" data-v="' + esc(t) + '" class="' + (v === t ? 'on' : '') + (/^!/.test(op) ? ' bad' : '') + '">' + esc(t) + '</button>'; }).join('') + '</div>';
      else if (it.t === 'multi') h = '<div class="in-multi">' + (it.opts || []).map(function (op) { var t = optLabel(op); return '<label' + (/^!/.test(op) ? ' class="bad"' : '') + '><input type="checkbox" value="' + esc(t) + '"' + ((v || []).indexOf(t) >= 0 ? ' checked' : '') + '> ' + esc(t) + '</label>'; }).join('') + '</div>';
      else if (it.t === 'map') h = '<div class="in-map"><button type="button" class="in-mapv" aria-label="Map sketch"></button><div class="in-qb"><button type="button" class="btn" data-map>Draw on the map</button><button type="button" class="link" data-unmap hidden>Remove the sketch</button></div></div>';
      else if (it.t === 'sig') h = '<div class="pm-sigbox in-sig' + (v ? ' inked has' : '') + '">' + (v ? '<img alt="Signature" src="' + esc(v) + '"><button type="button" class="link" data-resign>Sign again</button>' : '<span class="pm-sighint">Sign here with a finger or the Pencil</span>') + '</div>';
      var extra = takesPhotos(it.t), cmt = extra && it.t !== 'photo' && it.t !== 'text' && it.t !== 'para';
      var phq = it.phq && extra && it.t !== 'photo' ? '<small class="in-phreq">Photo required' + (it.phq === 'fail' ? ' if it fails' : '') + '</small>' : '';
      return '<div class="in-q' + (failed(it, v) ? ' fail' : '') + '" data-id="' + id + '"><div class="in-ql">' + esc(it.q) + req + (it.help ? '<small>' + esc(it.help) + '</small>' : '') + phq + '</div>' +
        (it.ref && it.ref.length ? '<div class="in-refwrap"><small>Reference</small><div class="in-phs in-refs"></div></div>' : '') + h +
        (extra ? (cmt ? '<textarea class="in-cmt" rows="1" placeholder="Comment (optional)"' + (x.c[it.id] ? '' : ' hidden') + '>' + esc(x.c[it.id] || '') + '</textarea>' : '') +
          '<div class="in-phs in-ans"></div><div class="in-qb">' + (cmt ? '<button type="button" class="link" data-cmt>' + (x.c[it.id] ? '' : '+ Comment') + '</button>' : '') + '<button type="button" class="link" data-ph>+ Photo</button></div>' : '') + '</div>';
    };
    var head = o.preview ? '<p class="sub">Preview: nothing is saved.</p>' :
      '<label class="field">Name<input type="text" id="if-name" value="' + esc(o.w ? o.w.name || '' : '') + '" placeholder="' + esc(f ? f.name : x.fn) + ' (automatic)"></label><div class="cam-loc" id="if-loc"></div>';
    GC.modal('<div class="in in-fill"><h2>' + esc(x.fn) + '</h2>' + head + (newer ? '<p class="hint">This form has changed since this inspection was started; it stays on the version it was started on.</p>' : '') +
      (w0 && x.st === 'done' ? '<p class="hint">Completed by ' + esc(x.by) + ' · ' + GC.fmtTime(x.t1) + (x.ed ? ' · changed by ' + esc(x.ed.by) + ' ' + GC.fmtTime(x.ed.t) : '') + '</p>' : '') +
      '<div class="in-prog"></div><div class="in-qs">' + x.items.map(qHtml).join('') + '</div><p class="hint" id="if-err"></p>' +
      '<div class="actions"><button class="btn" data-a="no">' + (o.preview ? 'Back to the form' : 'Cancel') + '</button>' + (w0 ? '<button class="btn" data-a="pdf">PDF</button>' : '') + '<span class="spacer"></span>' +
      (o.preview || ro ? '' : '<button class="btn" data-a="draft">Save draft</button><button class="btn primary" data-a="done">Complete</button>') + '</div></div>', function (el, close) {
      var q = function (s) { return el.querySelector(s); };
      var prog = function () { var t = tally(x); q('.in-prog').innerHTML = '<b>' + t.n + ' of ' + t.of + '</b> answered' + (t.fails ? ' · <b class="bad">' + t.fails + ' failed</b>' : ''); };
      var mark = function (d, it) { d.classList.toggle('fail', failed(it, x.a[it.id])); prog(); };
      if (!o.preview && !w0) {
        var loc = q('#if-loc'), paintLoc = function () {
          var p = o.w ? { src: 'action' } : where(o);
          loc.className = 'cam-loc ' + (p.src === 'gps' ? (p.acc <= 10 ? 'good' : p.acc <= 30 ? 'fair' : 'poor') : p.src === 'centre' ? 'poor' : 'good');
          loc.textContent = p.src === 'action' ? 'On “' + (o.w.name || 'the action') + '”' : p.src === 'chosen' ? 'Pinned where you pressed' : p.src === 'gps' ? 'Pinned at your GPS position · ±' + Math.round(p.acc) + ' m' : 'Waiting for GPS… (if none comes, it goes at the map centre)';
        };
        paintLoc(); if (!o.at && !o.w) timer = setInterval(paintLoc, 800);
      } else if (w0 && q('#if-loc')) q('#if-loc').textContent = (w0.lat != null ? GC.fmtCoord ? GC.fmtCoord(w0.lat, w0.lon) : w0.lat.toFixed(6) + ', ' + w0.lon.toFixed(6) : '');
      x.items.forEach(function (it) {
        if (it.t === 'head') return;
        var d = el.querySelector('.in-q[data-id="' + it.id.replace(/"/g, '') + '"]'); if (!d) return;
        [].forEach.call(d.querySelectorAll('.in-seg [data-v], .in-chips [data-v]'), function (b) {
          b.onclick = function () { if (ro) return; var v = b.getAttribute('data-v'); x.a[it.id] = x.a[it.id] === v ? '' : v; [].forEach.call(b.parentNode.children, function (c) { c.classList.toggle('on', c.getAttribute('data-v') === x.a[it.id]); }); mark(d, it);
            if (failed(it, x.a[it.id])) { var cm = d.querySelector('.in-cmt'); if (cm && cm.hidden) { cm.hidden = false; var cb = d.querySelector('[data-cmt]'); if (cb) cb.textContent = ''; cm.placeholder = 'What is wrong? (comment)'; } } };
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
        var pb = d.querySelector('[data-ph]'); if (pb) { pb.hidden = ro; pb.onclick = function () { GC.photos.pick().then(function (more) { if (more.length) { x.p[it.id] = (x.p[it.id] || []).concat(more); paintPh(); prog(); } }); }; }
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
        }
        var t = tally(x), l = o.l, w = o.w;
        if (done) { if (x.st !== 'done') { x.t1 = Date.now(); x.by = me(); } else x.ed = { t: Date.now(), by: me() }; x.st = 'done'; }
        else if (x.st !== 'done') x.st = 'draft';
        x.fails = t.fails;
        var nm = q('#if-name') ? q('#if-name').value.trim() : '';
        if (!w) {
          l = layer(true); ensureCat(l);
          var p = where(o), n = l.waypoints.filter(function (y) { return y.insp && y.insp.f === x.f; }).length + 1;
          w = { lat: p.lat, lon: p.lon, ele: p.ele != null ? p.ele : null, acc: p.acc, time: Date.now(), taken: Date.now(), name: nm || x.fn + ' ' + pad(n), note: '', cat: CAT.id, imp: 0 };
          l.waypoints.push(w);
          if (p.src === 'centre') GC.toast('No GPS fix yet, so the inspection is at the map centre. Tap it › More › Move pin to put it in the right spot.', 'warn', 8000);
        } else { ensureCat(l); if (nm) w.name = nm; if (w.cat == null) w.cat = CAT.id; }
        w.insp = x; saved = true;
        if (!l.visible) l.visible = true;
        GC.renderLayer(l); GC.applyLayerState(); GC.markDirty(l.id, true); GC.refreshLayers(true); GC.saveNow && GC.saveNow();
        GC.toast(done ? '“' + w.name + '” complete' + (t.fails ? ': ' + t.fails + ' failed item' + (t.fails === 1 ? '' : 's') + ' flagged.' : ', no failed items.') : 'Draft saved: open it from Inspections or its pin to carry on.', done && t.fails ? 'warn' : 'ok', 6000);
        o.l = l; o.w = w;
        return true;
      };
      q('[data-a=no]').onclick = function () { close(); if (o.back) o.back(); };
      if (q('[data-a=draft]')) q('[data-a=draft]').onclick = function () { if (save(false)) { close(); if (o.back) o.back(); } };
      if (q('[data-a=done]')) q('[data-a=done]').onclick = function () { if (save(true)) { close(); if (o.back) o.back(); } };
      if (q('[data-a=pdf]')) q('[data-a=pdf]').onclick = function () { collect(); pdf({ l: o.l, w: Object.assign({}, w0, { insp: x }) }); };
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
    return tryDefs(0).then(function () {
      return opt.layers && GC.mapRender ? GC.mapRender.draw(ctx, { z: z, ox: ox, oy: oy, w: W, h: H, k: Math.max(1, W / 900) }, { skip: function (l) { return l.photoPts; } }).catch(function () { return null; }) : null;
    }).then(function () {
      var d = Math.max(1, W / 700);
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
      (tally(x).failed.length ? '<ul class="in-fails">' + tally(x).failed.slice(0, 4).map(function (it) { return '<li>' + esc(it.q) + (x.c[it.id] ? ' — ' + esc(x.c[it.id]) : '') + '</li>'; }).join('') + '</ul>' : '') +
      '<div class="row-btns"><button class="btn primary" data-a="open">Open inspection</button><button class="btn" data-a="pdf">PDF</button></div>';
    d.querySelector('[data-a=open]').onclick = function () { GC.closeInspector(); fill({ l: l, w: w }); };
    d.querySelector('[data-a=pdf]').onclick = function () { pdf({ l: l, w: w }); };
    return d;
  }
  function moreItems(l, w) {
    if (!on() || w.insp || l.locked) return [];
    return [{ label: 'Fill in a form…', fn: function () { GC.closeInspector(); start({ l: l, w: w }); } }];
  }

  // ---------- PDF ----------
  function imgJpeg(src, maxPx) {
    return GC.pdf.loadImg(src).then(function (im) {
      if (!im) return null;
      var k = Math.min(1, maxPx / Math.max(im.naturalWidth, im.naturalHeight)), cv = document.createElement('canvas');
      cv.width = Math.max(1, Math.round(im.naturalWidth * k)); cv.height = Math.max(1, Math.round(im.naturalHeight * k));
      var c = cv.getContext('2d'); c.fillStyle = '#fff'; c.fillRect(0, 0, cv.width, cv.height); c.drawImage(im, 0, 0, cv.width, cv.height);
      return GC.pdf.canvasJpeg(cv, 0.85).then(function (b) { return { bytes: b, w: cv.width, h: cv.height }; });
    });
  }
  function photoJpeg(ref) { return GC.photos.blob(ref.id).then(function (b) { if (!b) return null; var u = URL.createObjectURL(b); return imgJpeg(u, 1000).then(function (r) { URL.revokeObjectURL(u); return r; }); }, function () { return null; }); }
  /** The inspection as an A4 PDF: details, every answer (failed ones in red) with comments, photos and signatures. */
  function pdf(r) {
    var P = GC.pdf, w = r.w, x = w.insp, T = tally(x), s = status(x); if (!P) return;
    GC.busy('Making the PDF…');
    var pics = {}, sigs = {}, maps = {}, jobs = [];
    x.items.forEach(function (it) {
      var mv = x.a[it.id];
      if (it.t === 'map' && mv && mv.s && mv.s.length) jobs.push(sketchCanvas(mv, { lat: w.lat, lon: w.lon }, 1000, 625, { layers: true }).then(function (cv) { return P.canvasJpeg(cv, 0.86); }).then(function (b) { maps[it.id] = { bytes: b, w: 1000, h: 625 }; }).catch(function () { /* left out */ }));
      (x.p[it.id] || []).forEach(function (ref) { jobs.push(photoJpeg(ref).then(function (j) { if (j) pics[ref.id] = j; })); });
      if (it.t === 'sig' && x.a[it.id]) jobs.push(imgJpeg(x.a[it.id], 600).then(function (j) { if (j) sigs[it.id] = j; }));
    });
    jobs.push(P.logo ? P.logo().catch(function () { return null; }).then(function (lg) { pics._logo = lg; }) : null);
    Promise.all(jobs).then(function () {
      var doc = new P.Doc(), W = doc.W0, H = doc.H0, M = 40, cw = W - 2 * M, y = M, pageNo = [];
      var newPage = function () { doc.page(); pageNo.push(doc.p); y = M; };
      var need = function (h) { if (y + h > H - M - 14) { newPage(); return true; } return false; };
      var lines = function (t, size, bold, width) { return P.wrap(t, size, bold, width); };
      newPage();
      var lg = pics._logo; if (lg) { var lh = 30, lw = lh * lg.w / lg.h; if (lw > 150) { lw = 150; lh = lw * lg.h / lg.w; } doc.image(doc.jpeg(lg.bytes, lg.w, lg.h), W - M - lw, y, lw, lh); }
      doc.text(M, y + 14, 'Inspection', 10, false, '#5c6862'); doc.text(M, y + 34, x.fn, 18, true); y += 46;
      doc.text(M, y + 10, w.name || '', 11, true, '#3c4043'); y += 20;
      doc.rect(M, y, cw, 22, s.k === 'fail' ? '#fde7e7' : s.k === 'pass' ? '#e6f4ea' : '#fef3e0'); doc.text(M + 8, y + 15, s.n, 11, true, s.c); y += 32;
      var z = Geo.utmZone(w.lon), mga = Geo.fromWGS84(7800 + z, [w.lon, w.lat]);
      var info = [['Form', x.fn + ' (version ' + (x.v || 1) + ')'], ['Inspector', x.by || ''], ['Started', GC.fmtTime(x.t0)], ['Completed', x.t1 ? GC.fmtTime(x.t1) : 'Not yet (draft)']]
        .concat(x.ed ? [['Changed', x.ed.by + ' · ' + GC.fmtTime(x.ed.t)]] : [])
        .concat([['Location', w.lat.toFixed(6) + ', ' + w.lon.toFixed(6) + '  ·  MGA' + z + ' E ' + mga[0].toFixed(1) + ' N ' + mga[1].toFixed(1) + (w.acc != null ? '  (±' + Math.round(w.acc) + ' m)' : '')],
          ['Answered', T.n + ' of ' + T.of + (T.fails ? ' · ' + T.fails + ' failed' : '')]]).concat(GC.project && GC.project.name ? [['Project', GC.project.name]] : []);
      info.forEach(function (row) { doc.text(M, y + 10, row[0], 9, true, '#5c6862'); lines(row[1], 9.5, false, cw - 90).forEach(function (t, i) { doc.text(M + 90, y + 10 + i * 12, t, 9.5); y += i ? 12 : 0; }); y += 15; });
      if (w.note) { y += 4; lines('Note: ' + w.note, 9.5, false, cw).forEach(function (t) { need(13); doc.text(M, y + 10, t, 9.5, false, '#3c4043'); y += 13; }); }
      y += 8;
      var qw = cw * 0.6, aw = cw - qw - 10;
      x.items.forEach(function (it) {
        if (it.t === 'head') { need(34); y += 8; doc.rect(M, y, cw, 20, '#eef1ee'); doc.text(M + 6, y + 14, it.q, 11, true); y += 26; return; }
        var ql = lines(it.q + (it.req ? ' *' : ''), 9.5, false, qw), at = answerText(it, x), bad = failed(it, x.a[it.id]), al = at ? lines(at, 9.5, true, aw) : ['—'];
        var cm = x.c[it.id] ? lines('Comment: ' + x.c[it.id], 8.5, false, cw - 12) : [], refs = (x.p[it.id] || []).filter(function (r2) { return pics[r2.id]; });
        var h = Math.max(ql.length, al.length) * 12 + 6;
        need(h + (cm.length ? cm.length * 11 : 0));
        ql.forEach(function (t, i) { doc.text(M, y + 10 + i * 12, t, 9.5); });
        al.forEach(function (t, i) { doc.text(M + qw + 10, y + 10 + i * 12, t, 9.5, true, bad ? RED : at ? '#202124' : '#9aa29d'); });
        if (bad) doc.text(M + qw - 8, y + 10, '!', 10, true, RED);
        y += h;
        cm.forEach(function (t) { doc.text(M + 12, y + 8, t, 8.5, false, bad ? RED : '#5c6862'); y += 11; });
        if (maps[it.id]) { var mp = maps[it.id], mh = cw * mp.h / mp.w; need(mh + 10); doc.image(doc.jpeg(mp.bytes, mp.w, mp.h), M, y + 2, cw, mh); y += mh + 8; }
        if (it.t === 'sig' && sigs[it.id]) { var sg = sigs[it.id]; need(60); doc.image(doc.jpeg(sg.bytes, sg.w, sg.h), M + qw + 10, y - 4, 150, 50); doc.line(M + qw + 10, y + 46, M + qw + 160, y + 46, '#9aa29d'); y += 54; }
        var pw = (cw - 20) / 3;
        for (var i = 0; i < refs.length; i += 3) {
          need(176);
          refs.slice(i, i + 3).forEach(function (ref, j) { var im = pics[ref.id], ph = Math.min(pw * im.h / im.w, 170), pw2 = ph * im.w / im.h; doc.image(doc.jpeg(im.bytes, im.w, im.h), M + j * (pw + 10), y + 2, pw2, ph); });
          y += 178;
        }
        doc.line(M, y + 2, M + cw, y + 2, '#e3e6e1', 0.5); y += 6;
      });
      var who = me();
      pageNo.forEach(function (pg, i) { doc.p = pg; doc.text(M, H - 22, x.fn + ' · ' + (w.name || '') + ' · made ' + GC.fmtTime(Date.now()) + ' by ' + who + ' · GeoCanvas', 7.5, false, '#80868b'); var t = 'Page ' + (i + 1) + ' of ' + pageNo.length; doc.text(W - M - P.textWidth(t, 7.5), H - 22, t, 7.5, false, '#80868b'); });
      GC.busy(null);
      GC.saveBlob(doc.blob(x.fn + ' · ' + (w.name || '')), ((w.name || x.fn) + ' ' + day(x.t1 || x.t0)).replace(/[\\/:*?"<>|]+/g, ' ') + '.pdf');
    }).catch(function (e) { GC.busy(null); GC.toast('Could not make the PDF: ' + e.message, 'err'); });
  }

  // ---------- CSV ----------
  function csv(rows) {
    if (!rows.length) { GC.toast('No inspections to export.', 'warn'); return; }
    var cols = [], seen = {};
    rows.forEach(function (r) { asks(r.w.insp.items).forEach(function (it) { if (!seen[it.id]) { seen[it.id] = 1; cols.push(it); } }); });
    var qf = function (v) { v = String(v == null ? '' : v); return /[",\r\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; };
    var head = ['Inspection', 'Form', 'Form version', 'Status', 'Failed items', 'Inspector', 'Started', 'Completed', 'Latitude', 'Longitude'].concat(cols.map(function (it) { return it.q; }));
    var many = {}; rows.forEach(function (r) { many[r.w.insp.f] = 1; });
    var out = [head.map(qf).join(',')].concat(rows.map(function (r) {
      var x = r.w.insp, s = status(x), byId = {}; x.items.forEach(function (it) { byId[it.id] = it; });
      return [r.w.name, x.fn, x.v || 1, s.k === 'draft' ? 'Draft' : 'Complete', tally(x).fails, x.by, GC.fmtTime(x.t0), x.t1 ? GC.fmtTime(x.t1) : '', r.w.lat.toFixed(7), r.w.lon.toFixed(7)]
        .concat(cols.map(function (it) { var mine = byId[it.id]; if (!mine) return ''; var t = answerText(mine, x); return x.c[it.id] ? (t ? t + ' — ' : '') + x.c[it.id] : t; })).map(qf).join(',');
    }));
    GC.saveBlob(new Blob(['﻿' + out.join('\r\n')], { type: 'text/csv' }), (Object.keys(many).length === 1 ? rows[0].w.insp.fn : 'Inspections') + ' ' + day(Date.now()) + '.csv');
  }

  // ---------- wiring ----------
  var btn = GC.$('btn-insp'); if (btn) btn.onclick = function () { open(); };
  apply();
  GC.insp = { open: open, start: start, fill: fill, on: on, apply: apply, cardBlock: cardBlock, moreItems: moreItems, pdf: pdf, csv: csv, all: all, forms: forms, saveForms: saveForms,
    status: status, CAT: CAT, sketchEdit: sketchEdit, sketchCanvas: sketchCanvas, _test: { failed: failed, tally: tally, answerText: answerText, examples: examples, needsPhoto: needsPhoto } };
})(window);
