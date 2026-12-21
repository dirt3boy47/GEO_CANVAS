/* GeoCanvas web — Dilapidation survey: the condition of every asset on every lot, recorded before construction.
   Its own section (Settings › Dilapidation; Dilapidation in the top bar), with its own layer in the team workspace:
   • Lots: the project's construction lots (from the lot register, js/lots.js: e.g. PWG-OC01, its corridor and KPs),
     chosen with + Add lots; each with its landholders, contact and access notes (typed in), a lot-level
     pre-construction form, and a status (Not started, Pre-con in progress, Pre-con complete…). Marking a lot's pre-con
     Complete locks its record: answers and photos become read-only.
   • Assets: captured on site at the GPS position (a line or area can be drawn for fences, tracks, dams, crops), put in the
     lot whose corridor they are in or beside (within 50 m; further out they are flagged), with their own landholder, with the pre-construction form for their type (condition 1–5, existing damage, required
     photos taken with the camera; every photo is fingerprinted, see js/photos.js). Existing asset lists import from a
     layer as assets To capture.
   • The active asset database: every asset of every lot in one table (search, filters, sort, views), always current.
   • Forms: built with the inspection form builder (js/inspect.js), tagged with what they are for (a lot or an asset
     type); starter forms for every type.
   • Excel: Summary, Lots, Assets and a sheet per form (a row per asset, a column per question).
   Data: a waypoints layer (dilap: true, id "dilapidation") so it syncs item by item like photo points: lots (k: 'lot',
   keyed by their Lot ID in lp, so two devices adding the same lot add one) and assets (k: 'asset'); each inspection is
   merged question by question (js/camera.js combine). It records condition only: no signatures, permits or repairs. */
(function (global) {
  'use strict';
  var GC = global.GC, Geo = global.Geo, map = GC.map, $ = GC.$, esc = GC.esc;
  var LID = 'dilapidation';
  var TYPES = [
    { id: 'fence', n: 'Fence', g: 'line', s: 'F' }, { id: 'gate', n: 'Gate', g: 'point', s: 'G' }, { id: 'grid', n: 'Grid', g: 'point', s: 'Gr' },
    { id: 'track', n: 'Track or driveway', g: 'line', s: 'T' }, { id: 'dam', n: 'Dam or waterway', g: 'area', s: 'D' },
    { id: 'water', n: 'Water infrastructure', g: 'point', s: 'W' }, { id: 'building', n: 'Building or structure', g: 'point', s: 'B' },
    { id: 'road', n: 'Road or culvert', g: 'point', s: 'R' }, { id: 'veg', n: 'Vegetation or crop', g: 'area', s: 'V' },
    { id: 'power', n: 'Power or telecoms', g: 'point', s: 'P' }, { id: 'other', n: 'Other', g: 'point', s: '?' }
  ];
  var LOT_ST = {
    none: { n: 'Not started', c: '#8a8f98' }, pre: { n: 'Pre-con in progress', c: '#f29900' }, prec: { n: 'Pre-con complete', c: '#1e63d6' },
    post: { n: 'Close-out in progress', c: '#8e24aa' }, postc: { n: 'Close-out complete', c: '#2e9e44' }
  };
  var A_ST = { todo: 'To capture', draft: 'In progress', cap: 'Captured', lock: 'Pre-con complete', ptodo: 'To close out', pdraft: 'Close-out in progress', closed: 'Closed out', postl: 'Close-out complete', void: 'Void' };
  var CONDS = ['1 Very poor', '2 Poor', '3 Fair', '4 Good', '5 Very good'];
  /** What changed since the pre-con, recorded at close-out. Damaged and Not found are failed items (red everywhere). */
  var CHANGES = ['No change', '!Damaged', 'Repaired', 'Removed', 'Replaced', '!Not found'];
  var STAGE_N = { pre: 'Pre-con', post: 'Close-out' };

  function on() { return !!GC.settings.dilap; }
  function apply() {
    document.body.classList.toggle('dilap', on());
    // the camera button is Dilapidation's quick capture while it is on
    var b = $('btn-camera'), sp = b && b.querySelector('span'), pb = document.querySelector('.pb-cam');
    if (sp) sp.textContent = on() ? 'Dilap' : 'Camera';
    if (b) b.title = on() ? 'Dilapidation quick capture: the lot you are in, assets to capture near you, a new asset in two taps' : 'Take a photo and pin it where you are';
    if (pb) pb.setAttribute('aria-label', on() ? 'Dilapidation quick capture' : 'Take a photo');
  }
  function me() { var s = GC.settings || {}, c = s.cloud || {}, u = c.user || {}; return u.name || u.email || c.device || s.lastName || 'This device'; }
  function pad(n) { return (n < 10 ? '0' : '') + n; }
  function typeOf(id) { return TYPES.filter(function (t) { return t.id === id; })[0] || TYPES[TYPES.length - 1]; }
  function isAdmin() { var t = GC.cloud && GC.cloud.team && GC.cloud.team(); return !t || !t.role || t.role === 'owner' || t.role === 'admin'; }
  function touch(w, fields) { GC.camera.touch(w, fields); }
  function r7(v) { return Math.round(v * 1e7) / 1e7; }
  /** The record's history: who did what, when. Only ever added to (each device's entries are joined, js/camera.js). */
  function logE(w, e) { w.log = (w.log || []).concat([{ id: global.Ink.uid(), t: Date.now(), by: me(), e: e }]); }
  function q3(v) { return '“' + v + '”'; }

  // ---------- the layer ----------
  function layer(create) {
    var l = GC.project && GC.project.layers.filter(function (x) { return x.kind === 'waypoints' && x.dilap; })[0];
    if (!l && create && GC.project) {
      // one id on every device: two devices that start at once make the same layer, joined by the sync
      l = { id: LID, name: 'Dilapidation', kind: 'waypoints', visible: true, opacity: 1, locked: false, color: '#6d4c41', dilap: true, forms: [], waypoints: [], created: Date.now() };
      GC.insertLayer(l, true);
    }
    return l;
  }
  function items(l) { return (l && l.waypoints) || []; }
  /** The lots with a record in the layer (opened, surveyed or added before). */
  function stored(l) { return items(l || layer(false)).filter(function (w) { return w.k === 'lot'; }); }
  /** Every Dilapidation lot: those with a record, then the register's other lots (not the hydrotests) as unsaved lots
      (v: true). Opening one (lotScreen) saves its record. A lot dropped from the register stays while assets name it. */
  function lots(l) {
    var s = stored(l), have = {};
    s.forEach(function (x) { have[x.lp] = 1; });
    if (!GC.lots || !GC.lots.lots) return s;
    var used = {}; assets(l).forEach(function (a) { if (a.lot) used[a.lot] = 1; });
    GC.lots.lots().forEach(function (w) {
      if (!w.lot || have[w.lot] || w.lat == null || w.crew === 'Hydrotest' || (w.gone && !used[w.lot])) return;
      have[w.lot] = 1; s.push(virt(w));
    });
    return s;
  }
  var vMemo = typeof WeakMap === 'function' ? new WeakMap() : null;
  function virt(w) {
    var sig = [w.desc, w.pipe, w.crew, w.kp0, w.kp1, w.lat, w.lon, w.geom && w.geom.coordinates && JSON.stringify(w.geom.coordinates).length].join('|'), c = vMemo && vMemo.get(w);
    if (c && c.sig === sig) return c.v;
    var r = fromReg(w), x = { k: 'lot', v: true, time: lotTime(w.lot), lp: w.lot };
    Object.keys(r).forEach(function (k) { if (r[k] != null && r[k] !== '') x[k] = r[k]; });
    if (vMemo) vMemo.set(w, { sig: sig, v: x });
    return x;
  }
  function assets(l) { return items(l || layer(false)).filter(function (w) { return w.k === 'asset'; }); }
  function lotOf(a, l) { return lots(l).filter(function (x) { return x.lp === a.lot; })[0] || null; }
  function assetsOf(lot, l) { return assets(l).filter(function (a) { return a.lot === lot.lp; }); }
  function live(w, l) { l = l || layer(false); return items(l).filter(function (x) { return x.time === w.time; })[0] || w; } // the item as it is now (a sync may have brought a new copy)
  function save(l, soon) { GC.renderLayer(l); GC.applyLayerState(); GC.markDirty(l.id, soon !== false); GC.refreshLayers(true); if (GC.saveNow) GC.saveNow(); }

  /** A lot's key: the same number on every device for the same Lot ID. */
  function lotTime(lp) { var h = 0; for (var i = 0; i < lp.length; i++) h = (Math.imul(h, 31) + lp.charCodeAt(i)) | 0; return -(Math.abs(h) + 1); }
  function newTime(l) { var t = Date.now(), used = {}; items(l).forEach(function (w) { used[w.time] = 1; }); while (used[t]) t++; return t; }

  // ---------- status ----------
  function aStage(a, lot) {
    if (a.void) return 'void';
    if (a.post) return a.post.st !== 'done' ? 'pdraft' : lot && lot.postDone ? 'postl' : 'closed';
    if (a.late || (lot && lot.coStart)) return 'ptodo';
    if (lot && lot.preDone && a.pre && a.pre.st === 'done') return 'lock';
    if (a.pre) return a.pre.st === 'done' ? 'cap' : 'draft';
    return 'todo';
  }
  function lotStage(lot, l) {
    if (lot.postDone) return 'postc';
    if (lot.coStart || lot.post || assetsOf(lot, l).some(function (a) { return a.post; })) return 'post';
    if (lot.preDone) return 'prec';
    if (lot.pre || assetsOf(lot, l).some(function (a) { return a.pre; })) return 'pre';
    return 'none';
  }
  /** Asset ID: Lot ID-A07 (e.g. PWG-OC01-A07). Two devices that numbered a new asset the same offline: the later one gets b, c… */
  function code(a, l) {
    var n = a.no || 0, same = assets(l).filter(function (x) { return x.lot === a.lot && x.no === n; }).sort(function (p, q) { return p.time - q.time; });
    var k = same.indexOf(a); if (k < 0) k = same.map(function (x) { return x.time; }).indexOf(a.time);
    return (a.lot || 'No lot') + '-A' + pad(n) + (k > 0 ? String.fromCharCode(97 + k) : '');
  }
  /** The condition rating (1–5) from an inspection: its condition question. */
  function condOf(x) {
    if (!x) return null;
    var it = (x.items || []).filter(function (q) { return q.id === 'cond' || (/^condition\b/i.test(q.q || '') && (q.t === 'choice' || q.t === 'num')); })[0];
    var v = it && x.a[it.id]; if (v == null || v === '') return null;
    var m = /^\s*([1-5])/.exec(String(v)); return m ? +m[1] : null;
  }
  /** The change recorded at close-out ('' before), and whether it is Damaged or Not found. */
  function chgOf(a) { return (a && a.post && a.post.a && a.post.a.change) || ''; }
  function isBad(a) { var c = chgOf(a); return c === 'Damaged' || c === 'Not found'; }
  function gone(c) { return c === 'Not found' || c === 'Removed'; }
  function photoCount(x) { var n = 0; if (x) Object.keys(x.p || {}).forEach(function (k) { n += (x.p[k] || []).length; }); return n; }

  // ---------- geometry ----------
  function rings(g) { return !g ? [] : g.type === 'Polygon' ? [g.coordinates] : g.type === 'MultiPolygon' ? g.coordinates : []; }
  function inRing(pt, r) { var ins = false; for (var i = 0, j = r.length - 1; i < r.length; j = i++) { var a = r[i], b = r[j]; if ((a[1] > pt[1]) !== (b[1] > pt[1]) && pt[0] < (b[0] - a[0]) * (pt[1] - a[1]) / (b[1] - a[1]) + a[0]) ins = !ins; } return ins; }
  function inside(pt, g) { return rings(g).some(function (poly) { return poly.length && inRing(pt, poly[0]) && !poly.slice(1).some(function (h) { return inRing(pt, h); }); }); }
  /** An asset belongs to a lot when it is in its corridor or within NEAR metres of it (a fence beside the work area). */
  var NEAR = 50;
  function gapTo(pt, lot) { var LL = GC.lots && GC.lots.lib; if (!lot.geom) return null; if (inside(pt, lot.geom)) return 0; return LL ? LL.distTo(pt, lot.geom) : Infinity; }
  function inLot(pt, lot) { var d = gapTo(pt, lot); return d == null || d <= NEAR; }
  /** The lots a place is in or beside: inside a corridor first (the smallest: a bore over its crossing), then the nearest. */
  function lotsAt(pt, l) {
    var LL = GC.lots && GC.lots.lib, ar = function (g) { return LL ? LL.areaOf(g) : 0; };
    return lots(l).map(function (lot) { return { lot: lot, d: gapTo(pt, lot) }; }).filter(function (x) { return x.d != null && x.d <= NEAR; })
      .sort(function (a, b) { return a.d - b.d || ar(a.lot.geom) - ar(b.lot.geom); }).map(function (x) { return x.lot; });
  }
  /** Whose land: the asset's own landholder, else the lot's. */
  function lhOf(a, lot) { return (a && a.lh) || (lot && lot.lh) || ''; }
  function centre(g) {
    var b = null; rings(g).forEach(function (poly) { (poly[0] || []).forEach(function (c) { b = b ? [Math.min(b[0], c[0]), Math.min(b[1], c[1]), Math.max(b[2], c[0]), Math.max(b[3], c[1])] : [c[0], c[1], c[0], c[1]]; }); });
    if (!b) return null;
    var c = [(b[0] + b[2]) / 2, (b[1] + b[3]) / 2];
    if (inside(c, g)) return c;
    var best = null; rings(g).forEach(function (poly) { (poly[0] || []).forEach(function (q) { var d = Math.hypot(q[0] - c[0], q[1] - c[1]); if (!best || d < best.d) best = { d: d, q: q }; }); });
    return best ? best.q : c;
  }
  function areaOf(g) { var a = 0; rings(g).forEach(function (poly) { poly.forEach(function (r, i) { var v = Math.abs(Geo.ringArea(r)); a += i ? -v : v; }); }); return a; }
  function where() {
    var f = GC.gps && GC.gps.fix(), c = map.getCenter();
    if (f && Date.now() - f.t < 60000) return { lat: r7(f.lat), lon: r7(f.lon), acc: f.acc != null ? Math.round(f.acc * 10) / 10 : null, src: 'gps' };
    return { lat: r7(c.lat), lon: r7(c.lng), acc: null, src: 'centre' };
  }

  // ---------- forms ----------
  function forms() { var l = layer(false); return (l && l.forms) || []; }
  function formById(id) { return forms().filter(function (f) { return f.id === id; })[0] || null; }
  function saveForms(list) { var l = layer(true); l.forms = list; GC.markDirty(l.id); if (GC.saveNow) GC.saveNow(); }
  function formFor(type, stage) {
    stage = stage || 'pre';
    var hit = forms().filter(function (f) { return f.dl && f.dl.stage === stage && f.dl.type === type; });
    if (!hit.length && type !== 'lot') hit = forms().filter(function (f) { return f.dl && f.dl.stage === stage && f.dl.type === 'any'; });
    return hit[0] || null;
  }
  var STORE = { forms: forms, save: saveForms };
  function forLabel(f) { var t = f.dl && f.dl.type; return (t === 'lot' ? 'The lot' : t === 'any' ? 'Any asset type' : t ? typeOf(t).n : 'Not set') + (t ? ' · ' + (f.dl.stage === 'post' ? 'close-out' : 'pre-construction') : ''); }
  var META = {
    html: function (f) {
      var t = (f.dl && f.dl.type) || '', sg = (f.dl && f.dl.stage) || 'pre';
      return '<label class="field">Used for<select id="dl-ftype"><option value="">Choose…</option><option value="lot"' + (t === 'lot' ? ' selected' : '') + '>The lot</option>' +
        TYPES.map(function (x) { return '<option value="' + x.id + '"' + (t === x.id ? ' selected' : '') + '>' + esc(x.n) + '</option>'; }).join('') +
        '<option value="any"' + (t === 'any' ? ' selected' : '') + '>Any asset type without its own form</option></select></label>' +
        '<label class="field">When<select id="dl-fstage"><option value="pre"' + (sg === 'pre' ? ' selected' : '') + '>Pre-construction</option><option value="post"' + (sg === 'post' ? ' selected' : '') + '>Close-out (photo questions with the same wording as the pre-con form are matched to its photos)</option></select></label>';
    },
    read: function (el, f) {
      var v = el.querySelector('#dl-ftype').value, sg = el.querySelector('#dl-fstage').value || 'pre';
      if (!v) return 'Choose what the form is used for.';
      f.dl = { type: v, stage: sg }; return '';
    }
  };
  function q(id, t, text, extra) { return Object.assign({ id: id, t: t, q: text }, extra || {}); }
  function condQs() {
    return [q('cond', 'choice', 'Condition', { req: true, opts: CONDS.slice(), help: '1 Very poor, 2 Poor, 3 Fair, 4 Good, 5 Very good.' }),
      q('damage', 'para', 'Existing damage or defects', { help: 'What, where and how big. Write None if there is none.' })];
  }
  /** Starter forms: the lot and every asset type. Their ids are fixed, so two devices adding them add each once. */
  function starters() {
    var by = me(), t = Date.now();
    var mk = function (type, name, desc, list) { return { id: 'dl-pre-' + type, name: name, desc: desc, v: 1, ed: { t: t, by: by }, dl: { type: type, stage: 'pre' }, items: list }; };
    var opt = function (a) { return { opts: a }; }, req = { req: true };
    return [
      mk('lot', 'Lot – pre-construction', 'The lot as a whole, before any asset.', [
        q('date', 'date', 'Date', req), q('weather', 'choice', 'Weather', opt(['Fine', 'Overcast', 'Rain', 'Ground wet'])), q('att', 'text', 'Attendees'),
        q('lhp', 'yn', 'Landholder present', { fail: 'none' }), q('lhn', 'text', 'Landholder name'), q('gen', 'para', 'General condition of the lot'),
        q('ph-gate', 'photo', 'Access gates (each one)', req), q('ph-corner', 'photo', 'Boundary corners reached'), q('ph-pan', 'photo', 'Panorama from the corridor at each end', req)]),
      mk('fence', 'Fence – pre-construction', 'Walk it; photograph each end and any damage.', [
        q('ftype', 'choice', 'Fence type', opt(['Barbed wire', 'Plain wire', 'Ringlock', 'Mesh', 'Electric', 'Timber', 'Other'])), q('height', 'num', 'Height', { unit: 'm' }),
        q('posts', 'choice', 'Posts', opt(['Timber', 'Steel', 'Concrete', 'Mixed']))].concat(condQs(), [q('ph-end', 'photo', 'Each end', req), q('ph-dmg', 'photo', 'Any damage'), q('ph-run', 'photo', 'Along it (about every 50 m)')])),
      mk('gate', 'Gate – pre-construction', '', [
        q('gtype', 'choice', 'Gate type', opt(['Steel farm gate', 'Mesh', 'Timber', 'Cattle panel', 'Other'])), q('width', 'num', 'Width', { unit: 'm' }), q('works', 'yn', 'Latch and hinges work', { fail: 'none' })]
        .concat(condQs(), [q('ph-front', 'photo', 'Front', req), q('ph-back', 'photo', 'Back'), q('ph-latch', 'photo', 'Latch close-up')])),
      mk('grid', 'Grid – pre-construction', '', [
        q('width', 'num', 'Width', { unit: 'm' }), q('rails', 'choice', 'Rails', opt(['Sound', 'Bent', 'Missing rails'])), q('wings', 'yn', 'Wings in place', { fail: 'none' })]
        .concat(condQs(), [q('ph-over', 'photo', 'Overview', req), q('ph-rails', 'photo', 'Rails close-up')])),
      mk('track', 'Track or driveway – pre-construction', 'Photograph each end and any damage.', [
        q('surface', 'choice', 'Surface', opt(['Gravel', 'Dirt', 'Bitumen', 'Concrete', 'Grass'])), q('width', 'num', 'Width', { unit: 'm' }), q('ruts', 'yn', 'Ruts or potholes', { fail: 'none' }), q('drain', 'para', 'Drainage')]
        .concat(condQs(), [q('ph-end', 'photo', 'Each end', req), q('ph-dmg', 'photo', 'Any damage'), q('ph-run', 'photo', 'Along it (about every 100 m)')])),
      mk('dam', 'Dam or waterway – pre-construction', '', [
        q('wall', 'para', 'Wall condition'), q('level', 'choice', 'Water level', opt(['Full', 'Three-quarters', 'Half', 'Low', 'Dry'])), q('erosion', 'yn', 'Erosion', { fail: 'none' })]
        .concat(condQs(), [q('ph-over', 'photo', 'Overview', req), q('ph-wall', 'photo', 'Wall'), q('ph-inout', 'photo', 'Inlet and outlet')])),
      mk('water', 'Water infrastructure – pre-construction', 'Tanks, troughs, bores, pipes, pumps.', [
        q('wkind', 'choice', 'Kind', opt(['Tank', 'Trough', 'Bore', 'Pipe', 'Pump', 'Other'])), q('works', 'yn', 'Working', { fail: 'none' })]
        .concat(condQs(), [q('ph-over', 'photo', 'Overview', req), q('ph-fit', 'photo', 'Fittings close-up')])),
      mk('building', 'Building or structure – pre-construction', 'Every face; every crack with a scale (tape or card) in the photo.', [
        q('bkind', 'choice', 'Kind', opt(['House', 'Shed', 'Yards', 'Other'])), q('walls', 'para', 'Walls'), q('roof', 'para', 'Roof'), q('cracks', 'yn', 'Cracks', { fail: 'none' }),
        q('crackw', 'num', 'Widest crack', { unit: 'mm' }), q('foot', 'para', 'Footings')]
        .concat(condQs(), [q('ph-face', 'photo', 'Each face', req), q('ph-crack', 'photo', 'Each crack, with a scale')])),
      mk('road', 'Road or culvert – pre-construction', '', [
        q('pave', 'para', 'Pavement'), q('edges', 'para', 'Edges'), q('head', 'para', 'Headwalls'), q('block', 'yn', 'Blocked', { fail: 'none' })]
        .concat(condQs(), [q('ph-dir', 'photo', 'Each direction', req), q('ph-head', 'photo', 'Headwalls')])),
      mk('veg', 'Vegetation or crop – pre-construction', '', [
        q('vkind', 'choice', 'Kind', opt(['Pasture', 'Crop', 'Trees', 'Native vegetation'])), q('cover', 'num', 'Cover', { unit: '%' }), q('height', 'num', 'Height', { unit: 'm' })]
        .concat(condQs(), [q('ph-side', 'photo', 'Overview from each side', req)])),
      mk('power', 'Power or telecoms – pre-construction', '', [
        q('pkind', 'choice', 'Kind', opt(['Pole', 'Pit', 'Overhead line', 'Underground marker'])), q('owner', 'text', 'Owner (if marked)')]
        .concat(condQs(), [q('ph-over', 'photo', 'Overview', req), q('ph-tag', 'photo', 'Tag or marking')])),
      mk('other', 'Other asset – pre-construction', '', [q('desc', 'para', 'Description', req)].concat(condQs(), [q('ph-over', 'photo', 'Overview', req), q('ph-close', 'photo', 'Close-up')]))
    ];
  }
  /** Close-out starters: from each pre-con starter, the change since pre-con, the condition now, and the same photos
      (same ids, so each close-out photo is matched with the pre-con photo of the same view). */
  function postStarters() {
    var by = me(), t = Date.now();
    var change = q('change', 'choice', 'Change since pre-con', { req: true, opts: CHANGES.slice(), phq: 'fail', help: 'Compared with the pre-con record shown under each question. Damaged or Not found: say what, and photograph it.' });
    return starters().map(function (f) {
      var photos = f.items.filter(function (it) { return it.t === 'photo'; }).map(function (it) { return Object.assign({}, it, { req: f.dl.type === 'lot' && !!it.req, help: 'The same view as at pre-con: the camera shows the pre-con photo over the view.' }); });
      var list = f.dl.type === 'lot' ? [q('date', 'date', 'Date', { req: true }), q('weather', 'choice', 'Weather', { opts: ['Fine', 'Overcast', 'Rain', 'Ground wet'] }), q('att', 'text', 'Attendees'),
        q('lhp', 'yn', 'Landholder present', { fail: 'none' }), q('lhn', 'text', 'Landholder name'),
        q('reinst', 'yn', 'Reinstatement complete', { req: true }), q('gates', 'yn', 'Gates and fences returned as they were', { req: true }), q('rubbish', 'yn', 'Rubbish and materials removed', { req: true }),
        q('topsoil', 'yn', 'Topsoil and grass re-established', { req: true }), q('outst', 'para', 'Outstanding items', { help: 'Anything left to do on the lot. Write None if there is none.' }), q('gen', 'para', 'General condition of the lot')]
        .concat(photos)
        : [change, q('cond', 'choice', 'Condition now', { opts: CONDS.slice(), help: '1 Very poor, 2 Poor, 3 Fair, 4 Good, 5 Very good. Not needed if it is not found or removed.' }), q('note', 'para', 'Other observations')].concat(photos);
      return { id: 'dl-post-' + f.dl.type, name: f.name.replace('pre-construction', 'close-out'), desc: f.dl.type === 'lot' ? 'The lot as a whole at close-out: reinstatement, and the same photos as at pre-con.' : 'The change since pre-con, the condition now, and the same photos.', v: 1, ed: { t: t, by: by }, dl: { type: f.dl.type, stage: 'post' }, items: JSON.parse(JSON.stringify(list)) };
    });
  }
  function addStarters() {
    var key = function (f) { return 't:' + (f.dl.stage || 'pre') + ':' + f.dl.type; };
    var have = {}; forms().forEach(function (f) { have[f.id] = 1; if (f.dl) have[key(f)] = 1; });
    var add = starters().concat(postStarters()).filter(function (f) { return !have[f.id] && !have[key(f)]; });
    if (add.length) saveForms(forms().concat(add));
    return add.length;
  }

  // ---------- lots ----------
  /** A dilapidation lot's values from the lot register (js/lots.js): the corridor, description, KPs and crew. */
  function fromReg(w) {
    var LL = GC.lots.lib, kp = LL.kpRange(w);
    return { name: w.desc || '', ch: [w.pipe, kp].filter(Boolean).join(' '), crew: w.crew || '', pipe: w.pipe || '', kp0: typeof w.kp0 === 'number' ? w.kp0 : null, geom: w.geom && /Polygon/.test(w.geom.type) ? w.geom : null, lat: w.lat, lon: w.lon };
  }
  /** Adds the register's lots with these Lot IDs. Returns { added, had, skipped }. */
  function addLots(ids, l) {
    l = l || layer(true);
    var have = {}; stored(l).forEach(function (x) { have[x.lp] = 1; });
    var out = { added: 0, had: 0, skipped: 0 }, add = [];
    ids.forEach(function (id) {
      var w = GC.lots && GC.lots.get(id);
      if (!w || w.lat == null || w.crew === 'Hydrotest') { out.skipped++; return; }
      if (have[id]) { out.had++; return; }
      have[id] = 1;
      var r = fromReg(w), x = { k: 'lot', time: lotTime(id), lp: id, by: me(), t0: Date.now(), log: [{ id: global.Ink.uid(), t: Date.now(), by: me(), e: 'Lot added' }] };
      Object.keys(r).forEach(function (k) { if (r[k] != null && r[k] !== '') x[k] = r[k]; });
      add.push(x); out.added++;
    });
    if (add.length) { l.waypoints = items(l).concat(add); save(l); }
    return out;
  }
  /** Brings the lots up to date with the register (a newer revision moved a corridor or changed a description). */
  function syncReg(l) {
    if (!l || !GC.lots) return 0;
    var n = 0, norm = function (v) { return v == null || v === '' ? null : v; };
    stored(l).forEach(function (x) {
      var w = GC.lots.get(x.lp); if (!w) return;
      var r = fromReg(w), ch = [];
      Object.keys(r).forEach(function (k) {
        if (JSON.stringify(norm(r[k])) === JSON.stringify(norm(x[k]))) return;
        if (norm(r[k]) == null) delete x[k]; else x[k] = r[k];
        ch.push(k);
      });
      if (ch.length) { touch(x, ch); n++; }
    });
    if (n) save(l);
    return n;
  }
  // ---------- assets ----------
  // ---------- placing an asset: a GPS point, a point on the map, a drawn line or area ----------
  var HOW = [['gps', 'At my GPS'], ['map', 'On the map'], ['line', 'Draw a line'], ['area', 'Draw an area']];
  var HOW_KEY = 'gc.dilap.how';
  function lastHow() { try { var v = localStorage.getItem(HOW_KEY); return HOW.some(function (h) { return h[0] === v; }) ? v : 'gps'; } catch (e) { return 'gps'; } }
  function setHow(v) { try { localStorage.setItem(HOW_KEY, v); } catch (e) { /* private mode */ } }
  function howSeg(sel) { return '<div class="seg dl-how">' + HOW.map(function (h) { return '<button type="button" data-how="' + h[0] + '"' + (h[0] === sel ? ' class="on"' : '') + '>' + h[1] + '</button>'; }).join('') + '</div>'; }
  function bindHow(el, cur) {
    var segs = el.querySelectorAll('[data-how]'), v = { how: cur };
    [].forEach.call(segs, function (b) { b.onclick = function () { v.how = b.getAttribute('data-how'); setHow(v.how); [].forEach.call(segs, function (x) { x.classList.toggle('on', x === b); }); }; });
    return v;
  }
  /** A point chosen on the map: a cross-hair at the middle; move the map under it, then Place here. */
  function pickPoint(title, done, cancel) {
    GC.closeModal();
    var box = document.createElement('div'); box.className = 'dl-pick';
    var cross = document.createElement('div'); cross.className = 'dl-cross'; cross.setAttribute('aria-hidden', 'true'); map.getContainer().appendChild(cross);
    box.innerHTML = '<div class="dl-pickbar"><b>' + esc(title) + '</b><small>Move the map so the cross is on it.</small>' +
      '<div class="row-btns"><button class="btn" data-a="no">Cancel</button><button class="btn" data-a="gps">My GPS</button><button class="btn primary" data-a="ok">Place here</button></div></div>';
    document.body.appendChild(box); document.body.classList.add('dl-picking');
    var end = function () { [box, cross].forEach(function (x) { if (x.parentNode) x.parentNode.removeChild(x); }); document.body.classList.remove('dl-picking'); };
    box.querySelector('[data-a=no]').onclick = function () { end(); if (cancel) cancel(); };
    box.querySelector('[data-a=gps]').onclick = function () { var f = GC.gps && GC.gps.fix(); if (f && Date.now() - f.t < 60000) map.panTo([f.lat, f.lon]); else { if (GC.gps) GC.gps.start(); GC.toast('No GPS fix yet.', 'warn'); } };
    box.querySelector('[data-a=ok]').onclick = function () { var c = map.getCenter(); end(); done({ lat: r7(c.lat), lon: r7(c.lng), acc: null, src: 'map' }); };
  }
  function midOf(g) { return g.type === 'Polygon' ? centre(g) : g.coordinates[Math.floor(g.coordinates.length / 2)]; }
  function shapeText(g) { return g.type === 'Polygon' ? 'an area of ' + (GC.fmtArea ? GC.fmtArea(areaOf(g)) : Math.round(areaOf(g)) + ' m²') : 'a line of ' + GC.fmtDist(Geo.pathLength(g.coordinates)); }
  /** Where an asset goes, by how: done(p, geom) with p = { lat, lon, acc, src } and geom for a line or area (else null). */
  function place(how, title, done, cancel, coords) {
    if (how === 'map') { pickPoint(title, function (p) { done(p, null); }, cancel); return; }
    if (how === 'line' || how === 'area') {
      GC.closeModal(); if (GC.gps) GC.gps.start();
      GC.measure.drawArea({ line: how === 'line', gps: true, title: title, button: 'Use this ' + how, coords: coords || [],
        hint: how === 'line' ? 'Tap along it, or walk it and tap + My GPS position at each bend; then Use this line.' : 'Tap its corners, or walk them and tap + My GPS position at each; then Use this area.',
        done: function (g) { var m = midOf(g); done({ lat: r7(m[1]), lon: r7(m[0]), acc: null, src: 'drawn' }, g); }, cancel: cancel });
      return;
    }
    done(where(), null);
  }
  /** late: why it was not recorded at pre-con (an asset first recorded at close-out). how: gps (default), map, line, area. */
  function newAsset(lot, type, back, late, how, then) {
    place(how || 'gps', 'New ' + type.n.toLowerCase() + ' on ' + lot.lp, function (p, geom) {
      settle(lot, type, p, geom, late, function (a) {
        if (then) { then(a); return; }
        (late ? fillPost : fillPre)(a, function () { assetScreen(a, back); });
      });
    }, function () { if (back) back(); });
  }
  /** A lot whose record is locked at this stage: no new asset can go in it. */
  function closed(lot) { return !!(lot.postDone || (lot.preDone && !lot.coStart)); }
  /** Records an asset placed at p (with geom for a line or area) in its lot, asking which when it is in another one; then
      done(asset). keep: lots already answered "no, stay on this lot" while adding several. */
  function settle(lot, type, p, geom, late, done, keep) {
    var l = layer(true), pt = [p.lon, p.lat];
    var here = lotsAt(pt, l).filter(function (x) { return x.lp === lot.lp || (!closed(x) && stageOf(x) === stageOf(lot)); }); // never into a locked lot
    var go = function (target) {
      if (target.v) addLots([target.lp], l); // a register lot gets its record when work starts on it
      var nos = assets(l).filter(function (a) { return a.lot === target.lp; }).map(function (a) { return a.no || 0; });
      var a = { k: 'asset', time: newTime(l), taken: Date.now(), ty: type.id, no: (nos.length ? Math.max.apply(null, nos) : 0) + 1, lot: target.lp, name: '', lat: p.lat, lon: p.lon, acc: p.acc, by: me() };
      if (geom) a.geom = geom;
      if (!inLot(pt, target)) a.out = true;
      if (late) a.late = { why: late, t: Date.now(), by: me() };
      logE(a, 'Captured: ' + typeOf(type.id).n + (geom ? ' as ' + shapeText(geom) : ' at ' + p.lat.toFixed(6) + ', ' + p.lon.toFixed(6) + (p.src === 'gps' ? ' (GPS ±' + Math.round(p.acc || 0) + ' m)' : p.src === 'map' ? ' (placed on the map)' : ' (map centre: no GPS fix)')));
      if (late) logE(a, 'Not recorded pre-construction: ' + late);
      l.waypoints = items(l).concat([a]); save(l);
      if (p.src === 'centre') GC.toast('No GPS fix yet, so the asset is at the map centre. Open it › Position or shape › At my GPS once you have a fix.', 'warn', 8000);
      done(a);
    };
    if (!here.length || (keep && keep[here[0].lp]) || here.some(function (x) { return x.lp === lot.lp; })) { go(lot); return; }
    // it is in another lot: which one does it belong to?
    var other = here[0];
    GC.modal('<div class="dl"><h2>Which lot?</h2><p class="sub">' + (p.src === 'gps' ? 'You are standing in ' : 'It is in ') + esc(other.lp) + ', not ' + esc(lot.lp) + '.</p><div class="actions"><button class="btn" data-a="a">' + esc(lot.lp) + '</button><button class="btn primary" data-a="b">' + esc(other.lp) + (p.src === 'gps' ? ' (where I am)' : '') + '</button></div></div>', function (el, close) {
      el.querySelector('[data-a=a]').onclick = function () { close(); if (keep) keep[other.lp] = 1; go(lot); };
      el.querySelector('[data-a=b]').onclick = function () { close(); go(other); };
    });
  }
  function pickType(lot, back, late) {
    if (late === true) {
      GC.prompt('Why was it not recorded at pre-con?', '', 'e.g. hidden by long grass; new since the pre-con; missed', 'Next').then(function (why) { if (why) pickType(lot, back, why); else if (back) back(); });
      return;
    }
    var how0 = lastHow();
    GC.modal('<div class="dl"><h2>New asset on ' + esc(lot.lp) + '</h2><p class="sub">' + (late ? 'Not recorded pre-construction: ' + esc(late) + '. ' : '') + 'Choose how to place it, then its type.</p>' + howSeg(how0) + '<div class="dl-types">' +
      TYPES.map(function (t) { return '<button class="btn" data-t="' + t.id + '"><i class="dl-sym">' + esc(t.s) + '</i>' + esc(t.n) + '</button>'; }).join('') +
      '</div><div class="actions"><button class="btn" data-a="no">Cancel</button></div></div>', function (el, close) {
      if (GC.gps) GC.gps.start();
      var v = bindHow(el, how0);
      el.querySelector('[data-a=no]').onclick = function () { close(); if (back) back(); };
      [].forEach.call(el.querySelectorAll('[data-t]'), function (b) { b.onclick = function () { close(); newAsset(lot, typeOf(b.getAttribute('data-t')), back, late, v.how); }; });
    });
  }
  /** Opens an asset's (or a lot's) pre-construction form. */
  function fillPre(w, back) {
    var l = layer(true); w = live(w, l);
    var lot = w.k === 'lot' ? w : lotOf(w, l), locked = !!(lot && lot.preDone), f = w.pre ? null : formFor(w.k === 'lot' ? 'lot' : w.ty, 'pre');
    if (!w.pre && !f) {
      GC.toast('There is no pre-construction form for ' + (w.k === 'lot' ? 'the lot' : typeOf(w.ty).n.toLowerCase()) + ' yet: Dilapidation › Forms › Add starter forms, or build one.', 'warn', 8000);
      if (back) back(); return;
    }
    GC.insp.fill({ extra: function (it) { return addsHtml(live(w, l), it.id, 'pre'); },
      onSave: function (w2, x2, done) { logE(w2, (w2.k === 'lot' ? 'Lot form' : 'Pre-con form') + (done ? ' completed' : ' saved as a draft') + ' (' + x2.fn + ')'); save(l); },
      l: l, w: w, form: f, slot: 'pre', label: w.k === 'lot' ? w.lp : code(w, l) + (w.name ? ' · ' + w.name : ''), formById: formById, ro: locked, camera: true, mkLayer: function () { return layer(true); }, back: back });
  }
  /** What a close-out still needs before it is complete ('' when nothing): a comment for Damaged or Not found, the
      condition now, the pre-con photos retaken, a photo of an asset first recorded at close-out. */
  function postCheck(w, x) {
    if (w.k === 'lot') return '';
    var pre = w.pre, prePh = function (id) { return (pre && pre.p[id]) || []; };
    var ch = x.a.change, out = [];
    if ((ch === 'Damaged' || ch === 'Not found') && !(x.c.change || '').trim()) out.push('say what changed: ' + ch + ' needs a comment on “Change since pre-con”');
    if (!gone(ch) && !x.a.cond && x.items.some(function (y) { return y.id === 'cond'; })) out.push('rate its condition now');
    var miss = x.items.filter(function (y) { return y.t === 'photo' && prePh(y.id).length && !(x.p[y.id] || []).length; });
    if (!gone(ch) && miss.length) out.push('retake the pre-con photo' + (miss.length === 1 ? '' : 's') + ' of ' + miss.map(function (y) { return y.q; }).join('; '));
    if (w.late && !x.items.some(function (y) { return y.t === 'photo' && (x.p[y.id] || []).length; }) && !(x.p.change || []).length) out.push('photograph it (it has no pre-con photos)');
    return out.length ? 'Not yet: ' + out.join('; and ') + '.' : '';
  }
  /** Opens an asset's (or a lot's) close-out form: each question shows what was recorded at pre-con beside it, and a photo
      question whose pre-con view has photos opens the matched camera (the pre-con photo faded over the view). */
  function fillPost(w, back) {
    var l = layer(true); w = live(w, l);
    var isLot = w.k === 'lot', lot = isLot ? w : lotOf(w, l), locked = !!(lot && lot.postDone), f = w.post ? null : formFor(isLot ? 'lot' : w.ty, 'post'), pre = w.pre;
    if (!w.post && !f) {
      GC.toast('There is no close-out form for ' + (isLot ? 'the lot' : typeOf(w.ty).n.toLowerCase()) + ' yet: Dilapidation › Forms › Add starter forms, or build one (When: Close-out).', 'warn', 8000);
      if (back) back(); return;
    }
    var preIt = function (id) { return pre ? pre.items.filter(function (y) { return y.id === id; })[0] : null; };
    var prePh = function (id) { return (pre && pre.p[id]) || []; };
    GC.insp.fill({
      extra: function (it) {
        var h = '';
        if (it.id === 'change') {
          var c = condOf(pre), dmg = pre && pre.a.damage;
          h = pre ? 'Condition ' + (c ? CONDS[c - 1] : 'not rated') + (dmg ? ' · damage: ' + dmg : '') + ' · ' + GC.fmtTime(pre.t1 || pre.t0) + ' by ' + (pre.by || '') : w.late ? 'Not recorded pre-construction: ' + w.late.why : 'No pre-con record';
          h = '<div class="dl-was"><small>At pre-con</small> ' + esc(h) + '</div>';
        } else {
          var pi = preIt(it.id) || (it.id === 'cond' ? (pre ? pre.items.filter(function (y) { return y.id === 'cond'; })[0] : null) : null);
          if (pi) {
            var ans = GC.insp.lib.answered(pi, pre), n = prePh(it.id).length;
            h = '<div class="dl-was"><small>At pre-con</small> ' + (pi.t === 'photo' ? (n ? n + ' photo' + (n === 1 ? '' : 's') + ' (tap + Photo to take the same view)' : 'no photo') : ans ? esc(GC.insp.lib.answerText(pi, pre)) : 'not answered') +
              (pre.c[it.id] ? ' — ' + esc(pre.c[it.id]) : '') + (n ? '<div class="dl-wph" data-wq="' + esc(it.id) + '"></div>' : '') + '</div>';
          }
        }
        return h + addsHtml(live(w, l), it.id, 'post');
      },
      after: function (el) {
        [].forEach.call(el.querySelectorAll('.dl-wph[data-wq]'), function (box) { GC.photos.strip(box, prePh(box.getAttribute('data-wq')), {}); });
        paintAdds(el, live(w, l));
      },
      pickFor: function (it) {
        var g = prePh(it.id); if (!g.length || !GC.photos.matched) return null;
        return GC.photos.matched({ ghosts: g, title: (isLot ? w.lp : code(w, l)) + ' · ' + it.q });
      },
      check: function (x) { return postCheck(w, x); },
      onSave: function (w2, x2, done) { logE(w2, (isLot ? 'Lot close-out form' : 'Close-out form') + (done ? ' completed' : ' saved as a draft') + (x2.a.change ? ': ' + x2.a.change : '') + ' (' + x2.fn + ')'); save(l); },
      l: l, w: w, form: f, slot: 'post', label: (isLot ? w.lp : code(w, l) + (w.name ? ' · ' + w.name : '')) + ' · close-out', formById: formById, ro: locked, camera: true, mkLayer: function () { return layer(true); }, back: back });
  }
  /** Position, type and shape can change until the record is locked: the pre-con, or the close-out for an asset first recorded then. */
  function canEdit(a) { var lot = lotOf(a); return !a.void && !(lot && (a.late ? lot.postDone : lot.preDone)); }
  /** Moves an asset or changes its shape: to my GPS position or a point on the map (a point), or a drawn line or area. */
  function reshape(a, back, how) {
    var l = layer(true), cur = live(a, l).geom;
    var coords = cur && ((how === 'area' && cur.type === 'Polygon') ? cur.coordinates[0].slice(0, -1) : (how === 'line' && cur.type === 'LineString') ? cur.coordinates : null);
    if (how === 'gps') { var g0 = where(); if (g0.src !== 'gps') { GC.toast('No GPS fix yet: wait for one, then try again.', 'warn'); if (GC.gps) GC.gps.start(); assetScreen(a, back); return; } }
    place(how, (how === 'line' ? 'Draw ' : how === 'area' ? 'Outline ' : 'Place ') + '“' + code(a, l) + '”', function (p, g) {
      var w = live(a, l), was = w.geom ? shapeText(w.geom) : w.lat.toFixed(6) + ', ' + w.lon.toFixed(6);
      w.lat = p.lat; w.lon = p.lon; w.acc = p.acc;
      if (g) w.geom = g; else delete w.geom;
      var lt = lotOf(w, l); if (!lt || inLot([p.lon, p.lat], lt)) delete w.out; else w.out = true;
      touch(w, ['geom', 'lat', 'lon', 'acc', 'out']);
      logE(w, (g ? 'Drawn as ' + shapeText(g) : 'Moved to ' + p.lat.toFixed(6) + ', ' + p.lon.toFixed(6) + (p.src === 'gps' ? ' (GPS ±' + Math.round(p.acc || 0) + ' m)' : ' (placed on the map)')) + '; was ' + was);
      save(l); if (p.src === 'gps') GC.toast('Moved to your position (±' + Math.round(p.acc || 0) + ' m).', 'ok');
      assetScreen(w, back);
    }, function () { assetScreen(a, back); }, coords);
  }

  // ---------- quick capture: the camera button while Dilapidation is on ----------
  var QLOT = 'gc.dilap.qlot';
  function clone(v) { return JSON.parse(JSON.stringify(v)); }
  function stageOf(lot) { return lot && lot.coStart ? 'post' : 'pre'; }
  /** What needs doing on an asset at this stage: its record is missing or a draft. */
  function needsWork(a, sg) { return !a.void && (sg === 'post' ? !(a.post && a.post.st === 'done') : !a.late && !(a.pre && a.pre.st === 'done')); }
  /** The quick capture sheet: the lot you are in, the assets near you still to do, and a new asset in two taps. */
  function quick(lp) {
    if (!GC.project) return;
    if (GC.gps) GC.gps.start();
    var l = layer(true), ls = lots(l), p = where(), gps = p.src === 'gps', here = gps ? lotsAt([p.lon, p.lat], l) : [], saved = null;
    if (!ls.length) { GC.toast('Add the lots first: Dilapidation › Lots.', 'warn', 6000); open('lots'); return; }
    try { saved = localStorage.getItem(QLOT); } catch (e) { /* private mode */ }
    var byLp = function (id) { return ls.filter(function (x) { return x.lp === id; })[0] || null; };
    var lot = (lp && byLp(lp)) || here[0] || byLp(saved) || null;
    if (lot) try { localStorage.setItem(QLOT, lot.lp); } catch (e) { /* private mode */ }
    var near = function (x) { return gps && x.lat != null ? distTo(p, x) : null; };
    var order = ls.slice().sort(function (x, y) { var dx = near(x), dy = near(y); return dx != null && dy != null ? dx - dy : x.lp < y.lp ? -1 : 1; });
    var sg = stageOf(lot), locked = lot && (lot.postDone || (lot.preDone && !lot.coStart));
    var todo = lot && !locked ? assetsOf(lot, l).filter(function (a) { return needsWork(a, sg); }).map(function (a) { return { a: a, d: near(a) }; })
      .sort(function (x, y) { return x.d != null && y.d != null ? x.d - y.d : (x.a.no || 0) - (y.a.no || 0); }) : [];
    var how0 = lastHow(), lotRec = lot && (sg === 'post' ? lot.post : lot.pre);
    var gpsLine = gps ? 'GPS ±' + Math.round(p.acc || 0) + ' m' + (here.length ? ' · you are in ' + here.map(function (x) { return x.lp; }).join(', ') : ' · not in a lot') : 'Waiting for GPS…';
    GC.modal('<div class="dl qc"><div class="dl-head"><h2>Dilapidation</h2><span class="spacer"></span><button class="ib" data-a="x" aria-label="Close">✕</button></div>' +
      '<p class="cam-loc ' + (gps ? (p.acc <= 10 ? 'good' : p.acc <= 30 ? 'fair' : 'poor') : 'poor') + '">' + esc(gpsLine) + '</p>' +
      '<label class="field">Lot<select id="qc-lot">' + (lot ? '' : '<option value="">Choose the lot…</option>') + order.map(function (x) { var d = near(x); return '<option value="' + esc(x.lp) + '"' + (lot && x.lp === lot.lp ? ' selected' : '') + '>' + esc(x.lp) + (x.name && x.name !== 'Lot on ' + x.lp ? ' · ' + esc(x.name) : '') + (d != null ? ' · ' + esc(GC.fmtDist(d)) : '') + '</option>'; }).join('') + '</select></label>' +
      (!lot ? '' : locked ? '<p class="hint warn">' + esc(lot.lp) + (lot.postDone ? ' is closed out and locked: corrections are addenda (open the asset).' : ' has its pre-con complete. Start its close-out on the lot screen to record changes.') + '</p><div class="row-btns"><button class="btn" data-a="lot">Open ' + esc(lot.lp) + '</button></div>' :
        '<p class="sub">' + (sg === 'post' ? 'Close-out' : 'Pre-construction') + ' · ' + todo.length + ' asset' + (todo.length === 1 ? '' : 's') + ' to ' + (sg === 'post' ? 'close out' : 'capture') + '</p>' +
        (todo.length ? '<div class="list qc-near">' + todo.slice(0, 8).map(function (r, i) { var a = r.a, s2 = aStage(a, lot); return '<button class="item" data-i="' + i + '"><i class="dl-sym">' + esc(typeOf(a.ty).s) + '</i><div class="grow"><b>' + esc(code(a, l).replace(/^.*-A/, 'A')) + (a.name ? ' · ' + esc(a.name) : '') + '</b><small>' + esc(typeOf(a.ty).n) + (r.d != null ? ' · ' + esc(GC.fmtDist(r.d)) + ' away' : '') + '</small></div>' + aChip(s2) + '</button>'; }).join('') + '</div>' + (todo.length > 8 ? '<p class="hint">' + (todo.length - 8) + ' more on the lot screen.</p>' : '') +
          (todo.length > 1 ? '<div class="row-btns"><button class="btn" data-a="run">' + (sg === 'post' ? 'Close out one by one' : 'Fill in forms') + ' (' + todo.length + ')</button></div>' : '') : '') +
        '<h3 class="qc-h">New asset' + (sg === 'post' ? ' (not recorded at pre-con)' : '') + '</h3>' + howSeg(how0) +
        '<div class="dl-types qc-types">' + TYPES.map(function (t) { return '<button class="btn" data-t="' + t.id + '"><i class="dl-sym">' + esc(t.s) + '</i>' + esc(t.n) + '</button>'; }).join('') + '</div>' +
        '<div class="row-btns"><button class="btn primary" data-a="several">Add several of one type…</button></div>' +
        '<div class="row-btns"><button class="btn" data-a="lotform">The lot’s own ' + (sg === 'post' ? 'close-out' : 'pre-con') + ' form' + (lotRec ? (lotRec.st === 'done' ? ' ✓' : ' (continue)') : '') + '</button><button class="btn" data-a="lot">Lot screen</button></div>') +
      '<div class="actions"><button class="btn" data-a="photo">Ordinary photo</button><span class="spacer"></span><button class="btn" data-a="all">Dilapidation</button></div></div>', function (el, close) {
      var q = function (s2) { return el.querySelector(s2); }, again = function () { quick(lot && lot.lp); };
      q('[data-a=x]').onclick = close;
      q('#qc-lot').onchange = function () { quick(q('#qc-lot').value); };
      q('[data-a=photo]').onclick = function () { close(); GC.camera.capture(); }; // inside the tap: the camera opens straight away
      q('[data-a=all]').onclick = function () { open('lots'); };
      if (q('[data-a=lot]')) q('[data-a=lot]').onclick = function () { lotScreen(lot); };
      var real = function () { if (lot.v) { addLots([lot.lp], l); lot = live(lot, l); } return lot; }; // a register lot gets its record when work starts on it
      if (q('[data-a=lotform]')) q('[data-a=lotform]').onclick = function () { (sg === 'post' ? fillPost : fillPre)(real(), again); };
      [].forEach.call(el.querySelectorAll('.qc-near [data-i]'), function (b) { b.onclick = function () { quickForm(todo[+b.getAttribute('data-i')].a, again); }; });
      if (!lot || locked) return;
      if (q('[data-a=run]')) q('[data-a=run]').onclick = function () { fillRun(function (l2) { return assetsOf(lot, l2); }, again); };
      q('[data-a=several]').onclick = function () { several(real(), again, sg === 'post'); };
      var v = bindHow(el, how0);
      [].forEach.call(el.querySelectorAll('.qc-types [data-t]'), function (b) {
        b.onclick = function () {
          var t = typeOf(b.getAttribute('data-t')), go = function (late) { newAsset(real(), t, again, late, v.how, function (a) { quickForm(a, again); }); };
          if (sg !== 'post') { go(null); return; }
          GC.prompt('Why was it not recorded at pre-con?', '', 'e.g. hidden by long grass; new since the pre-con; missed', 'Next').then(function (why) { if (why) go(why); else again(); });
        };
      });
    });
  }
  // ---------- Add several: a run of one type of asset, with its form each time or the points first ----------
  var run = null, lastDone = null; // the run under way; the last asset completed on the quick form (Same condition as last)
  var SAME_M = 2, ACC_M = 15, OLD_MS = 15000; // a point this close to another of its type, a fix this poor or this old: asked first
  function several(lot, back, late) {
    if (late === true) {
      GC.prompt('Why were they not recorded at pre-con?', '', 'e.g. hidden by long grass; new since the pre-con; missed', 'Next').then(function (why) { if (why) several(lot, back, why); else if (back) back(); });
      return;
    }
    var how0 = lastHow(), mode = 'form';
    GC.modal('<div class="dl qc"><h2>Add several on ' + esc(lot.lp) + '</h2><p class="sub">' + (late ? 'Not recorded pre-construction: ' + esc(late) + '. ' : '') + 'All one type. You can change any of this as you go.</p>' +
      '<div class="list dl-modes">' + [['form', 'Form each time', 'Add one, fill in its form, then on to the next. Best when you are walking the lot.'], ['points', 'Points first', 'Add them all quickly, then fill in the forms one by one, nearest first.']].map(function (m) {
        return '<button type="button" class="item' + (m[0] === mode ? ' on' : '') + '" data-mode="' + m[0] + '"><div class="grow"><b>' + m[1] + '</b><small>' + m[2] + '</small></div></button>'; }).join('') + '</div>' +
      howSeg(how0) + '<h3 class="qc-h">Tap the type to start</h3><div class="dl-types qc-types">' + TYPES.map(function (t) { return '<button class="btn" data-t="' + t.id + '"><i class="dl-sym">' + esc(t.s) + '</i>' + esc(t.n) + '</button>'; }).join('') + '</div>' +
      '<div class="actions"><button class="btn" data-a="no">Cancel</button></div></div>', function (el, close) {
      if (GC.gps) GC.gps.start();
      var v = bindHow(el, how0), ms = el.querySelectorAll('[data-mode]');
      [].forEach.call(ms, function (b) { b.onclick = function () { mode = b.getAttribute('data-mode'); [].forEach.call(ms, function (x) { x.classList.toggle('on', x === b); }); }; });
      el.querySelector('[data-a=no]').onclick = function () { close(); if (back) back(); };
      [].forEach.call(el.querySelectorAll('[data-t]'), function (b) { b.onclick = function () { close(); startRun({ lot: lot, ty: b.getAttribute('data-t'), mode: mode, how: v.how, late: late || null, back: back }); }; });
    });
  }
  function endRun() {
    if (!run) return;
    clearInterval(run.tick); [run.box, run.cross].forEach(function (x) { if (x.parentNode) x.parentNode.removeChild(x); });
    document.body.classList.remove('dl-picking'); run = null;
  }
  /** The bar over the map while adding several: it stays until Done, with the forms opening over it. */
  function startRun(r) {
    endRun(); GC.closeModal(); if (GC.gps) GC.gps.start();
    r.ids = []; r.keep = {}; r.msg = ''; r.pid = GC.project.id; run = r;
    r.cross = document.createElement('div'); r.cross.className = 'dl-cross'; r.cross.setAttribute('aria-hidden', 'true'); map.getContainer().appendChild(r.cross);
    var box = r.box = document.createElement('div'); box.className = 'dl-pick dl-run';
    box.innerHTML = '<div class="dl-pickbar"><div class="dl-runh"><b></b><span class="dl-runn"></span></div><small class="dl-runs" role="status"></small>' +
      '<div class="dl-runo"><select data-k="ty" aria-label="Type of asset">' + TYPES.map(function (t) { return '<option value="' + t.id + '">' + esc(t.n) + '</option>'; }).join('') + '</select>' +
      '<select data-k="how" aria-label="How to place it">' + [['gps', 'GPS'], ['map', 'Map'], ['line', 'Line'], ['area', 'Area']].map(function (h) { return '<option value="' + h[0] + '">' + h[1] + '</option>'; }).join('') + '</select>' +
      '<select data-k="mode" aria-label="When to fill in the form"><option value="form">Form each</option><option value="points">Points first</option></select></div>' +
      '<button class="btn primary dl-runadd" data-a="add"></button>' +
      '<div class="row-btns"><button class="btn" data-a="undo">Undo last</button><button class="btn" data-a="fill"></button><button class="btn" data-a="done">Done</button></div></div>';
    document.body.appendChild(box); document.body.classList.add('dl-picking');
    var q = function (s) { return box.querySelector(s); };
    ['ty', 'how', 'mode'].forEach(function (k) { var s = q('[data-k=' + k + ']'); s.value = r[k]; s.onchange = function () { r[k] = s.value; r.armed = 0; r.msg = ''; if (k === 'how') setHow(r.how); paintRun(); }; });
    q('[data-a=add]').onclick = addNext;
    q('[data-a=undo]').onclick = function () {
      var w = undoable(); if (!w) return;
      var l = layer(true), c = code(w, l); l.waypoints = items(l).filter(function (x) { return x.time !== w.time; });
      r.ids.pop(); r.armed = 0; r.msg = c + ' removed.'; save(l); paintRun();
    };
    q('[data-a=fill]').onclick = function () { fillRun(function (l2) { return assets(l2).filter(function (a) { return r.ids.indexOf(a.time) >= 0; }); }, function () { GC.closeModal(); if (run) { run.msg = ''; paintRun(); } }); };
    q('[data-a=done]').onclick = function () {
      var n = toFill().length, b2 = r.back; endRun();
      if (n) GC.toast(n + (n === 1 ? ' asset still needs its form' : ' assets still need their forms') + ': the Dilap button lists them, nearest first.', 'warn', 7000);
      if (b2) b2();
    };
    r.tick = setInterval(paintRun, 1000); paintRun();
  }
  function runLot() { return lots(layer(true)).filter(function (x) { return x.lp === run.lot.lp; })[0] || null; }
  /** The run's assets whose form is still to do. */
  function toFill() { var l = layer(true); return assets(l).filter(function (a) { return run.ids.indexOf(a.time) >= 0 && canFill(a, l); }); }
  function canFill(a, l) { var lt = lotOf(a, l), sg = stageOf(lt); return !(lt && closed(lt)) && needsWork(a, sg) && !!(a[sg] || formFor(a.ty, sg)); }
  /** The last one added, while nothing is recorded on it: after that it can only be voided, with a reason. */
  function undoable() {
    var id = run.ids[run.ids.length - 1], w = id && assets(layer(true)).filter(function (a) { return a.time === id; })[0];
    return w && !w.pre && !w.post && !w.void && !(w.adds || []).length && !w.notes && !w.name ? w : null;
  }
  /** Where the cross is, in the map: its middle, or higher up where the bar would cover the middle (a phone). */
  function aim() {
    var s = map.getSize(), bar = run.box.getBoundingClientRect(), top = bar.height ? bar.top - map.getContainer().getBoundingClientRect().top : s.y;
    return L.point(s.x / 2, Math.round(Math.min(s.y / 2, Math.max(60, top - 60))));
  }
  function paintRun() {
    var r = run; if (!r) return;
    if (!GC.project || GC.project.id !== r.pid) { endRun(); return; } // another project was opened
    if (r.drawing && $('measure-panel').hidden) r.drawing = false;
    var q = function (s) { return r.box.querySelector(s); }, set = function (e, t) { if (e.textContent !== t) e.textContent = t; };
    r.box.hidden = !!r.drawing; r.cross.hidden = !!r.drawing || r.how !== 'map';
    if (!r.drawing) r.cross.style.top = aim().y + 'px';
    if (r.armed && Date.now() - r.armed > 8000) { r.armed = 0; r.msg = ''; }
    var f = GC.gps && GC.gps.fix(), fresh = f && Date.now() - f.t < 60000, n = r.ids.length, left = toFill().length;
    set(q('.dl-runh b'), typeOf(r.ty).n + ' · ' + r.lot.lp); set(q('.dl-runn'), n + ' added');
    set(q('.dl-runs'), r.msg || (r.how === 'gps' ? (fresh ? 'GPS ±' + Math.round(f.acc || 0) + ' m. Stand at the asset and tap Add here.' : 'Waiting for GPS…') : r.how === 'map' ? 'Move the map so the cross is on the asset, then tap Add here.' : 'Draw each one on the map, or walk it.'));
    q('.dl-runs').classList.toggle('warn', !!r.armed);
    set(q('[data-a=add]'), r.armed ? 'Add anyway' : r.how === 'line' ? 'Draw the next line' : r.how === 'area' ? 'Draw the next area' : 'Add here');
    q('[data-a=undo]').disabled = !undoable();
    set(q('[data-a=fill]'), 'Fill in forms (' + left + ')'); q('[data-a=fill]').disabled = !left;
  }
  function addNext() {
    var r = run, lot = runLot(), now = Date.now();
    if (!r) return;
    if (!lot || closed(lot)) { GC.toast(r.lot.lp + ' is locked now, so nothing more can be added to it.', 'warn', 7000); var b0 = r.back; endRun(); if (b0) b0(); return; }
    if (r.armed && now - r.armed < 400) return; // a double tap is not an answer
    var type = typeOf(r.ty), add = function (p, geom) {
      settle(lot, type, p, geom, r.late, function (a) {
        if (run !== r) return;
        var l = layer(true); r.ids.push(a.time); r.armed = 0; r.lot = lotOf(a, l) || r.lot;
        r.msg = code(a, l) + ' added' + (a.out ? ', more than ' + NEAR + ' m outside the lot: check its position.' : '.');
        if (p.src === 'gps') map.panBy(map.latLngToContainerPoint([a.lat, a.lon]).subtract(aim())); // in sight above the bar
        if (r.mode === 'form') quickForm(a, function () { GC.closeModal(); paintRun(); }, { done: 'Save & add next', same: true });
        paintRun();
      }, r.keep);
    };
    if (r.how === 'line' || r.how === 'area') {
      place(r.how, type.n + ' on ' + lot.lp, function (p, g) { r.drawing = false; paintRun(); add(p, g); }, function () { r.drawing = false; paintRun(); });
      r.drawing = true; paintRun(); return; // the bar makes way for the drawing panel
    }
    var p, why = '', kind = ''; // kind: what is asked about; Add anyway answers only that
    if (r.how === 'map') { var c = map.containerPointToLatLng(aim()); p = { lat: r7(c.lat), lon: r7(c.lng), acc: null, src: 'map' }; }
    else {
      p = where(); if (p.src !== 'gps') { r.msg = 'No GPS fix yet: wait for one, or change GPS to Map.'; if (GC.gps) GC.gps.start(); paintRun(); r.msg = ''; return; }
      var age = now - GC.gps.fix().t;
      if (p.acc == null || p.acc > ACC_M) { kind = 'poor'; why = 'The GPS is poor' + (p.acc == null ? '' : ' (±' + Math.round(p.acc) + ' m)') + '. Wait for it to settle, or add it anyway.'; }
      else if (age > OLD_MS) { kind = 'old'; why = 'The GPS position is ' + Math.round(age / 1000) + ' s old. Wait for a new one, or add it anyway.'; }
    }
    var l0 = layer(true), dup = assets(l0).filter(function (a) { return !a.void && a.ty === r.ty && !a.geom; }).map(function (a) { return { a: a, d: distTo(p, a) }; }).sort(function (x, y) { return x.d - y.d; })[0];
    if (dup && dup.d < SAME_M) { kind = 'dup' + dup.a.time; why = 'You are on top of ' + code(dup.a, l0) + '. Move on to the next one, or add it anyway.'; }
    if (why && !(r.armed && r.asked === kind && now - r.armed < 8000)) { r.armed = now; r.asked = kind; r.msg = why; paintRun(); return; }
    add(p, null);
  }
  /** Opens the forms still to do one after another, nearest first (from my GPS, else from the last one filled in). */
  function fillRun(list, back) {
    var seen = {}, here = null, n = 0;
    (function next() {
      var l = layer(true), p = where(); if (p.src === 'gps') here = p;
      var rest = list(l).filter(function (a) { return !seen[a.time] && canFill(a, l); }).map(function (a) { return { a: a, d: here ? distTo(here, a) : null }; })
        .sort(function (x, y) { return x.d != null ? x.d - y.d : (x.a.no || 0) - (y.a.no || 0); });
      if (!rest.length) {
        var left = list(l).filter(function (a) { return !a.void && needsWork(a, stageOf(lotOf(a, l))); }).length;
        GC.toast(!n ? 'There are no forms to fill in.' : left ? left + ' still to do.' : 'Every form is done.', n && !left ? 'ok' : 'warn');
        back(); return;
      }
      var r = rest[0]; seen[r.a.time] = 1; n++;
      quickForm(r.a, function () { here = r.a; next(); }, { done: rest.length > 1 ? 'Complete & next' : 'Complete', same: true, skip: rest.length > 1, info: (r.d != null ? GC.fmtDist(r.d) + ' away · ' : '') + rest.length + ' to do' });
    })();
  }
  /** One asset on one screen: photos (each view of the form), condition, damage or change, then Complete & next.
      o (a run of assets): done (the button), info (beside its type), skip (offer Skip), same (offer Same condition as last). */
  function quickForm(a0, back, o) {
    o = o || {};
    var l = layer(true), a = live(a0, l), lot = lotOf(a, l), sg = a.late || stageOf(lot) === 'post' ? 'post' : 'pre', ilib = GC.insp.lib;
    if (lot && (sg === 'pre' ? lot.preDone : lot.postDone)) { assetScreen(a, back); return; }
    var f = a[sg] ? null : formFor(a.ty, sg);
    if (!a[sg] && !f) { GC.toast('There is no ' + (sg === 'post' ? 'close-out' : 'pre-construction') + ' form for ' + typeOf(a.ty).n.toLowerCase() + ' yet: Dilapidation › Forms › Add starter forms.', 'warn', 8000); if (back) back(); return; }
    var x = a[sg] ? clone(a[sg]) : { f: f.id, fn: f.name, v: f.v || 1, items: clone(f.items), a: {}, c: {}, p: {}, st: 'draft', by: me(), t0: Date.now() };
    x.a = x.a || {}; x.c = x.c || {}; x.p = x.p || {};
    var orig = clone(x), pre = a.pre, byId = function (id) { return x.items.filter(function (it) { return it.id === id; })[0]; };
    var phQs = x.items.filter(function (it) { return it.t === 'photo'; }), condQ = byId('cond'), chgQ = sg === 'post' ? byId('change') : null, noteQ = byId(sg === 'post' ? 'note' : 'damage');
    var prePh = function (id) { return (pre && pre.p && pre.p[id]) || []; };
    var nextPh = function () { return (phQs.filter(function (it) { return it.req && !(x.p[it.id] || []).length; })[0] || phQs.filter(function (it) { return !(x.p[it.id] || []).length && (sg !== 'post' || prePh(it.id).length); })[0] || phQs[0] || {}).id; };
    var tgt = nextPh();
    var c0 = condOf(pre), was = sg === 'post' ? (pre ? 'At pre-con: ' + (c0 ? CONDS[c0 - 1] : 'not rated') + (pre.a && pre.a.damage ? ' · ' + pre.a.damage : '') : a.late ? 'Not recorded pre-con: ' + a.late.why : '') : '';
    var other = x.items.filter(function (it) { return it.t !== 'head' && it.t !== 'photo' && it !== condQ && it !== chgQ && it !== noteQ && it.t !== 'sig' && it.t !== 'map'; });
    var like = o.same && x.st !== 'done' && lastDone && lastDone.pid === GC.project.id && lastDone.ty === a.ty && lastDone.sg === sg && lastDone.time !== a.time && (lastDone.cond || lastDone.note) ? lastDone : null, copied = null;
    GC.modal('<div class="dl qc qf"><div class="dl-head"><h2>' + esc(code(a, l)) + '</h2>' + aChip(aStage(a, lot)) + '<span class="spacer"></span><button class="ib" data-a="x" aria-label="Close">✕</button></div>' +
      '<p class="sub">' + esc(typeOf(a.ty).n) + (a.name ? ' · ' + esc(a.name) : '') + ' · ' + (sg === 'post' ? 'close-out' : 'pre-con') + (a.geom ? ' · ' + esc(shapeText(a.geom)) : '') + (o.info ? ' · ' + esc(o.info) : '') + '</p>' +
      (was ? '<p class="dl-was">' + esc(was) + '</p>' : '') +
      (chgQ ? '<div class="qc-f"><b>Change since pre-con</b><div class="in-chips qc-chg">' + CHANGES.map(function (o2) { var t = ilib.optLabel(o2); return '<button type="button" data-v="' + esc(t) + '" class="' + (x.a.change === t ? 'on' : '') + (/^!/.test(o2) ? ' bad' : '') + '">' + esc(t) + '</button>'; }).join('') + '</div></div>' : '') +
      (phQs.length ? '<div class="qc-f"><b>Photos</b><div class="in-chips qc-views">' + phQs.map(function (it) { return '<button type="button" data-q="' + esc(it.id) + '">' + esc(it.q) + (it.req ? ' *' : '') + ' <i class="qc-n"></i></button>'; }).join('') + '</div>' +
        '<div class="qc-ghost"></div><button type="button" class="btn primary qc-snap" data-a="snap"><svg><use xlink:href="#i-camera"/></svg><span>Take photo</span></button><div class="in-phs qc-phs"></div></div>' : '') +
      (like ? '<div class="row-btns"><button type="button" class="btn" data-a="same">Same condition as last: ' + esc([like.cond, like.note].filter(Boolean).join(' · ').slice(0, 60)) + '</button></div>' : '') +
      (condQ ? '<div class="qc-f"><b>' + esc(condQ.q) + (condQ.req ? ' *' : '') + '</b><div class="in-chips qc-cond">' + (condQ.opts || CONDS).map(function (o2) { var t = ilib.optLabel(o2); return '<button type="button" data-v="' + esc(t) + '" class="' + (x.a.cond === t ? 'on' : '') + '">' + esc(t) + '</button>'; }).join('') + '</div></div>' : '') +
      (noteQ ? '<div class="qc-f"><b>' + esc(noteQ.q) + (noteQ.req ? ' *' : '') + '</b><textarea id="qc-note" rows="2" placeholder="' + (sg === 'post' ? 'Anything else you saw' : 'What, where, how big') + '">' + esc(x.a[noteQ.id] || '') + '</textarea>' + (sg === 'pre' ? '<button type="button" class="link" data-a="none">None</button>' : '') + '</div>' : '') +
      (chgQ ? '<div class="qc-f qc-why" hidden><b>What changed *</b><textarea id="qc-why" rows="2">' + esc(x.c.change || '') + '</textarea></div>' : '') +
      (other.length ? '<p class="hint">' + other.length + ' more question' + (other.length === 1 ? '' : 's') + ' in the full form' + (other.some(function (it) { return it.req && !ilib.answered(it, x); }) ? ' (some required)' : '') + '.</p>' : '') +
      '<p class="hint" id="qc-err"></p><div class="actions"><button class="btn" data-a="full">Full form</button><span class="spacer"></span>' + (o.skip ? '<button class="btn" data-a="skip">Skip</button>' : '') + '<button class="btn" data-a="draft">Save draft</button><button class="btn primary" data-a="done">' + esc(o.done || 'Complete & next') + '</button></div></div>', function (el, close) {
      var q = function (s2) { return el.querySelector(s2); };
      var paintPh = function () {
        [].forEach.call(el.querySelectorAll('.qc-views [data-q]'), function (b) { var id = b.getAttribute('data-q'), n = (x.p[id] || []).length; b.classList.toggle('on', id === tgt); b.classList.toggle('has', n > 0); b.querySelector('.qc-n').textContent = n ? '(' + n + ')' : ''; });
        if (!q('.qc-phs')) return;
        GC.photos.strip(q('.qc-phs'), x.p[tgt] || [], { onChange: function (left) { x.p[tgt] = left; paintPh(); } });
        var g = sg === 'post' ? prePh(tgt) : [];
        if (g.length) GC.photos.strip(q('.qc-ghost'), g, {}); else q('.qc-ghost').innerHTML = '';
        q('.qc-ghost').hidden = !g.length;
      };
      var paintWhy = function () { if (q('.qc-why')) q('.qc-why').hidden = !(x.a.change === 'Damaged' || x.a.change === 'Not found'); };
      paintPh(); paintWhy();
      // a stale "Still needed" goes as soon as anything changes; Complete checks again
      el.addEventListener('click', function (e) { if (e.target.closest && e.target.closest('.qc-f') && q('#qc-err')) q('#qc-err').textContent = ''; });
      el.addEventListener('input', function () { if (q('#qc-err')) q('#qc-err').textContent = ''; });
      [].forEach.call(el.querySelectorAll('.qc-views [data-q]'), function (b) { b.onclick = function () { tgt = b.getAttribute('data-q'); paintPh(); }; });
      var chips = function (sel, id, after) {
        [].forEach.call(el.querySelectorAll(sel + ' [data-v]'), function (b) { b.onclick = function () { var v = b.getAttribute('data-v'); x.a[id] = x.a[id] === v ? '' : v; if (!x.a[id]) delete x.a[id]; [].forEach.call(el.querySelectorAll(sel + ' [data-v]'), function (y) { y.classList.toggle('on', y.getAttribute('data-v') === x.a[id]); }); if (after) after(); }; });
      };
      chips('.qc-chg', 'change', paintWhy); chips('.qc-cond', 'cond');
      if (q('[data-a=snap]')) q('[data-a=snap]').onclick = function () {
        var it = byId(tgt), g = sg === 'post' ? prePh(tgt) : [];
        var take = g.length && GC.photos.matched ? GC.photos.matched({ ghosts: g, title: code(a, l) + ' · ' + (it ? it.q : '') }) : GC.photos.pick({ camera: true });
        take.then(function (more) { if (!more || !more.length) return; x.p[tgt] = (x.p[tgt] || []).concat(more); var nx = phQs.filter(function (y) { return y.req && !(x.p[y.id] || []).length; })[0]; if (it && it.req && nx) tgt = nx.id; paintPh(); }); // on to the next required view still without a photo
      };
      if (like) q('[data-a=same]').onclick = function () { // its answers, never its photos
        var b = [].filter.call(el.querySelectorAll('.qc-cond [data-v]'), function (y) { return y.getAttribute('data-v') === like.cond; })[0];
        if (b && x.a.cond !== like.cond) b.click();
        if (noteQ && like.note) q('#qc-note').value = like.note;
        copied = like; q('#qc-err').textContent = '';
      };
      if (q('[data-a=none]')) q('[data-a=none]').onclick = function () { q('#qc-note').value = 'None'; };
      var read = function () {
        if (noteQ) { var v = q('#qc-note').value.trim(); if (v) x.a[noteQ.id] = v; else delete x.a[noteQ.id]; }
        if (q('#qc-why')) { var w2 = q('#qc-why').value.trim(); if (w2) x.c.change = w2; else delete x.c.change; }
      };
      var commit = function (done) {
        read();
        if (done) {
          var miss = x.items.filter(function (it) { return it.req && it.t !== 'head' && !ilib.answered(it, x); }), noPh = x.items.filter(function (it) { return ilib.needsPhoto(it, x); });
          var few = function (ls2) { return ls2.slice(0, 3).map(function (it) { return it.q; }).join('; ') + (ls2.length > 3 ? '; …' : ''); };
          var why = (miss.length ? 'Still needed: ' + few(miss) + '. ' : '') + (noPh.length ? 'Add photos to: ' + few(noPh) + '. ' : '') + (sg === 'post' ? postCheck(a, x) : '');
          if (why.trim()) { q('#qc-err').textContent = why.trim() + (miss.some(function (it) { return other.indexOf(it) >= 0; }) ? ' (Full form for the rest.)' : ''); return false; }
        }
        var same = function (u, v) { return JSON.stringify(u) === JSON.stringify(v); }, now = Date.now(), ids = {};
        if (done) { if (x.st !== 'done') { x.t1 = now; x.by = me(); } else x.ed = { t: now, by: me() }; x.st = 'done'; } else if (x.st !== 'done') x.st = 'draft';
        x.fails = ilib.tally(x).fails; x.at = Object.assign({}, x.at);
        ['a', 'c', 'p'].forEach(function (k) { [x, orig].forEach(function (z) { Object.keys(z[k] || {}).forEach(function (id) { ids[id] = 1; }); }); });
        Object.keys(ids).forEach(function (id) {
          if (same(x.a[id], orig.a[id]) && same(x.c[id], orig.c[id]) && same(x.p[id], orig.p[id])) return;
          x.at[id] = now;
          var kept = {}; (x.p[id] || []).forEach(function (r) { kept[r.id] = 1; });
          (orig.p[id] || []).forEach(function (r) { if (!kept[r.id] && (x.rmPh || []).indexOf(r.id) < 0) x.rmPh = (x.rmPh || []).concat([r.id]); });
        });
        if (!Object.keys(x.at).length) delete x.at;
        var w = live(a, l), rec = w[sg] ? GC.insp.combine(w[sg], x) : x;
        w[sg] = rec; delete w.todo;
        logE(w, (sg === 'post' ? 'Close-out form' : 'Pre-con form') + (done ? ' completed' : ' saved as a draft') + (sg === 'post' && rec.a.change ? ': ' + rec.a.change : '') + ' (quick capture' + (copied && copied.cond === x.a.cond && (!copied.note || copied.note === x.a[noteQ.id]) ? ', same condition as ' + copied.code : '') + ')');
        if (done) lastDone = { pid: GC.project.id, time: w.time, ty: w.ty, sg: sg, code: code(w, l), cond: x.a.cond || '', note: sg === 'pre' && noteQ ? x.a[noteQ.id] || '' : '' };
        save(l); orig = clone(x); a = w;
        GC.toast(done ? code(w, l) + (sg === 'post' ? ' closed out' : ' captured') + ' (' + photoCount(rec) + ' photo' + (photoCount(rec) === 1 ? '' : 's') + ').' : 'Draft saved: ' + code(w, l) + '.', 'ok');
        return true;
      };
      var dirty = function () { read(); return JSON.stringify(x) !== JSON.stringify(orig); };
      q('[data-a=x]').onclick = function () { if (dirty() && !global.confirm('Leave without saving?')) return; close(); };
      q('[data-a=draft]').onclick = function () { if (commit(false)) { if (back) back(); else close(); } };
      q('[data-a=done]').onclick = function () { if (commit(true)) { if (back) back(); else close(); } };
      if (o.skip) q('[data-a=skip]').onclick = function () { if (dirty() && !global.confirm('Skip it without saving?')) return; back(); };
      q('[data-a=full]').onclick = function () { if (dirty()) commit(false); (sg === 'post' ? fillPost : fillPre)(live(a, l), function () { quickForm(a, back, o); }); };
    });
  }

  // ---------- screens ----------
  function upLine() {
    var u = GC.cloud && GC.cloud.uploaded ? GC.cloud.uploaded(GC.project) : null;
    return u ? '<p class="up-check' + (u.all ? ' ok' : '') + '">' + (u.all ? '✓ ' : u.off ? '' : '⏳ ') + esc(u.text) + '</p>' : '';
  }
  function chip(st) { var s = LOT_ST[st]; return '<span class="dl-chip" style="--c:' + s.c + '">' + esc(s.n) + '</span>'; }
  function aChip(st) { return '<span class="dl-chip a-' + st + '">' + esc(A_ST[st]) + '</span>'; }
  function wsGate(body) {
    if (GC.workspace && GC.workspace.id && GC.workspace.id() && !GC.workspace.isWs(GC.project)) {
      var d = document.createElement('div'); d.className = 'pm-wsnote';
      d.innerHTML = '<span>' + (layer(false) ? 'This is this project’s dilapidation record.' : 'This project has no dilapidation record.') + ' The team’s is in the <b>team workspace</b>.</span><button class="btn primary">Open the team workspace</button>';
      body.insertBefore(d, body.firstChild);
      d.querySelector('button').onclick = function () { GC.closeModal(); GC.workspace.openTeam().then(function (p) { if (p && GC.workspace.isWs(GC.project)) open(); }); };
    }
  }
  var st = { tab: 'lots', lq: '', aq: '', lot: '', type: '', stage: '', view: '', sort: 'code', dir: 1, shown: 300 };
  function open(tab) {
    if (!GC.project) return;
    if (tab) st.tab = tab;
    GC.modal('<div class="dl dl-main"><div class="dl-head"><h2>Dilapidation</h2><div class="seg dl-tabs">' +
      [['lots', 'Lots'], ['assets', 'Assets'], ['progress', 'Progress'], ['forms', 'Forms'], ['reports', 'Reports']].map(function (t) { return '<button data-tab="' + t[0] + '"' + (st.tab === t[0] ? ' class="on"' : '') + '>' + t[1] + '</button>'; }).join('') +
      '</div><button class="ib" data-a="x" aria-label="Close">✕</button></div>' + upLine() + '<div class="dl-body"></div></div>', function (el, close) {
      el.querySelector('[data-a=x]').onclick = close;
      [].forEach.call(el.querySelectorAll('[data-tab]'), function (b) { b.onclick = function () { open(b.getAttribute('data-tab')); }; });
      var body = el.querySelector('.dl-body');
      ({ lots: lotsTab, assets: assetsTab, progress: progressTab, forms: formsTab, reports: reportsTab })[st.tab](body, close);
      wsGate(el.querySelector('.dl-main'));
    });
  }
  function lotsTab(body, close) {
    var l = layer(false); syncReg(l); var all = byChainage(lots(l));
    body.innerHTML = '<div class="in-bar"><input type="search" class="dl-q" placeholder="Search lot, description, landholder, crew" value="' + esc(st.lq) + '"></div><div class="list dl-lots"></div>';
    var paint = function () {
      var s = st.lq.toLowerCase(), rows = all.filter(function (x) { return !s || (x.lp + ' ' + (x.name || '') + ' ' + (x.lh || '') + ' ' + (x.ch || '') + ' ' + (x.crew || '')).toLowerCase().indexOf(s) >= 0; });
      body.querySelector('.dl-lots').innerHTML = rows.length ? rows.map(function (x) {
        var as = assetsOf(x, l).filter(function (a) { return !a.void; }), done = as.filter(function (a) { return a.pre && a.pre.st === 'done'; }).length;
        var cd = as.filter(function (a) { return a.post && a.post.st === 'done'; }).length, bad = as.filter(isBad).length;
        return '<button class="item" data-lp="' + esc(x.lp) + '"><div class="grow"><b>' + esc(x.lp) + '</b> ' + chip(lotStage(x, l)) + '<small>' + esc([x.name, x.ch, x.lh, !as.length ? 'No assets yet' : x.coStart ? cd + ' of ' + as.length + ' assets closed out' + (bad ? ', ' + bad + ' damaged or not found' : '') : done + ' of ' + as.length + ' assets captured'].filter(Boolean).join(' · ')) + '</small></div></button>';
      }).join('') : '<p class="hint">' + (all.length ? 'No lot matches.' : noReg()) + '</p>';
      var imp = body.querySelector('[data-a=imp]'); if (imp) imp.onclick = function () { GC.closeModal(); GC.lots.importDialog(function () { open('lots'); }); };
      [].forEach.call(body.querySelectorAll('[data-lp]'), function (b) { b.onclick = function () { var x = lots(l).filter(function (y) { return y.lp === b.getAttribute('data-lp'); })[0]; if (x) lotScreen(x); }; });
    };
    body.querySelector('.dl-q').oninput = function (e) { st.lq = e.target.value; paint(); };
    paint();
  }
  /** No lots: the project has no lot register (they come from it). */
  function noReg() {
    var ws = GC.workspace && GC.workspace.id && GC.workspace.id() && !GC.workspace.isWs(GC.project), admin = GC.lots && GC.lots.canImport && GC.lots.canImport();
    return 'No lots: Dilapidation lists the lots of the lot register, and this project has none.' + (ws ? ' The team’s register is in the team workspace (Open the team workspace, above).' : '') +
      (admin ? ' To use it here, import the register and its lot plan:</p><p><button class="btn primary" data-a="imp">Import the lot register…</button>' : ' An owner or admin imports it (Lots › Import &amp; export).');
  }
  function distTo(p, w) { return Geo.haversine([p.lon, p.lat], [w.lon, w.lat]); }
  function lotScreen(lot) {
    var l = layer(true);
    if (lot.v) addLots([lot.lp], l); // a register lot without a record yet: opening it saves one
    lot = live(lot, l);
    var as = assetsOf(lot, l).sort(function (a, b) { return (a.no || 0) - (b.no || 0) || a.time - b.time; }), stg = lotStage(lot, l), locked = !!lot.preDone;
    var co = !!lot.coStart, coDone = !!lot.postDone, back = function () { lotScreen(lot); };
    var lf = lot.pre ? (lot.pre.st === 'done' ? 'Lot form ✓' : 'Lot form (continue)') : 'Lot form';
    var cf = lot.post ? (lot.post.st === 'done' ? 'Close-out form ✓' : 'Close-out form (continue)') : 'Lot close-out form';
    // close-out: what is left to close out, nearest first, each with Go
    var p = where(), todo = co && !coDone ? as.filter(function (a) { return !a.void && !(a.post && a.post.st === 'done'); }).map(function (a) { return { a: a, d: distTo(p, a) }; }).sort(function (x, y) { return x.d - y.d; }) : [];
    var nBad = as.filter(function (a) { return !a.void && isBad(a); }).length, nFill = as.filter(function (a) { return canFill(a, l); }).length;
    var lock = coDone ? '<div class="hint dl-lock">🔒 Close-out complete: marked by ' + esc(lot.postDone.by) + ' · ' + GC.fmtTime(lot.postDone.t) + '. The close-out answers and photos can no longer be changed; correct a mistake with <b>+ Addendum</b>.<div class="dl-seal" data-sg="post">Checking the record’s fingerprints…</div></div>'
      : locked ? '<div class="hint dl-lock">🔒 Pre-con complete: marked by ' + esc(lot.preDone.by) + ' · ' + GC.fmtTime(lot.preDone.t) + '. Its answers and photos can no longer be changed; correct a mistake with <b>+ Addendum</b> on the lot or the asset.<div class="dl-seal" data-sg="pre">Checking the record’s fingerprints…</div></div>' : '';
    GC.modal('<div class="dl"><div class="dl-head"><h2>' + esc(lot.lp) + '</h2>' + chip(stg) + '<span class="spacer"></span><button class="ib" data-a="x" aria-label="Close">✕</button></div>' +
      '<p class="sub">' + esc([lot.name, lot.ch, lot.crew].filter(Boolean).join(' · ')) + '</p>' + upLine() + lock +
      (coDone && locked ? '<div class="dl-seal small" data-sg="pre">Checking the pre-con fingerprints…</div>' : '') +
      '<div class="dl-fields"><label>Landholders<input type="text" data-k="lh" value="' + esc(lot.lh || '') + '" placeholder="Whose land the lot crosses"></label><label>Contact<input type="text" data-k="ct" value="' + esc(lot.ct || '') + '" placeholder="Phone, email"></label>' +
      '<label class="wide">Access notes<textarea data-k="notes" rows="2" placeholder="Gates, codes, dogs, where to park">' + esc(lot.notes || '') + '</textarea></label></div>' +
      '<div class="row-btns"><button class="btn' + (lot.pre || co ? '' : ' primary') + '" data-a="lotform">' + lf + '</button>' +
      (co ? '<button class="btn' + (lot.post ? '' : ' primary') + '" data-a="coform">' + cf + '</button>' : '') +
      (locked && !co ? '<button class="btn primary" data-a="costart">Start close-out</button>' : '') +
      (!locked ? '<button class="btn primary" data-a="asset">+ Asset</button><button class="btn" data-a="several">Add several…</button>' + (nFill ? '<button class="btn" data-a="run">Fill in forms (' + nFill + ')</button>' : '')
        : co && !coDone ? '<button class="btn" data-a="late">+ Asset not recorded pre-con</button><button class="btn" data-a="several">Add several not recorded…</button>' + (nFill ? '<button class="btn" data-a="run">Close out one by one (' + nFill + ')</button>' : '') : '') +
      (locked ? '<button class="btn" data-a="add">+ Addendum</button>' : '') +
      '<button class="btn" data-a="map">Show on map</button><button class="btn" data-a="pdf">Pre-con PDF</button>' + (co ? '<button class="btn" data-a="cmp">Comparison PDF</button>' : '') + '<button class="btn" data-a="zip">Zip for the landholder</button></div>' +
      (co && !coDone ? '<div class="pop-title small">To close out (' + todo.length + ')' + (todo.length ? ' · nearest first' : '') + '</div><div class="list dl-todo">' + (todo.length ? todo.map(function (r, i) {
        var a = r.a;
        return '<div class="in-row"><i class="dl-sym">' + esc(typeOf(a.ty).s) + '</i><div class="grow"><b>' + esc(code(a, l)) + '</b> ' + aChip(aStage(a, lot)) + '<small>' + esc([typeOf(a.ty).n, a.name, GC.fmtDist(r.d) + ' away'].filter(Boolean).join(' · ')) + '</small></div>' +
          '<button class="btn" data-go="' + i + '">Go</button><button class="btn primary" data-co="' + i + '">Close out</button></div>';
      }).join('') : '<p class="hint">Every asset is closed out.' + (lot.post && lot.post.st === 'done' ? ' Mark close-out complete when you are done.' : ' Complete the lot close-out form, then mark close-out complete.') + '</p>') + '</div>' : '') +
      (nBad ? '<p class="hint warn">' + nBad + ' asset' + (nBad === 1 ? '' : 's') + ' damaged or not found at close-out.</p>' : '') +
      '<div class="pop-title small">Assets (' + as.length + ')</div><div class="list dl-alist">' + (as.length ? as.map(function (a, i) {
        var s = aStage(a, lot), c = chgOf(a);
        return '<button class="item' + (isBad(a) ? ' bad' : '') + '" data-i="' + i + '"><i class="dl-sym">' + esc(typeOf(a.ty).s) + '</i><div class="grow"><b>' + esc(code(a, l)) + '</b> ' + aChip(s) + (c ? ' <span class="dl-chg' + (isBad(a) ? ' bad' : '') + '">' + esc(c) + '</span>' : '') + '<small>' + esc([typeOf(a.ty).n, a.name, a.late ? 'not recorded pre-con' : '', a.out ? 'outside the lot boundary: check its position' : ''].filter(Boolean).join(' · ')) + '</small></div></button>';
      }).join('') : '<p class="hint">No assets yet. Stand at each one and tap + Asset.</p>') + '</div>' + addsHtml(lot) + histHtml(lot) +
      '<div class="actions"><button class="btn" data-a="back">All lots</button><span class="spacer"></span>' +
      (coDone ? (isAdmin() ? '<button class="btn" data-a="reopenc">Reopen close-out…</button>' : '')
        : co ? '<button class="btn primary" data-a="codone">Mark close-out complete</button>'
        : locked ? (isAdmin() ? '<button class="btn" data-a="reopen">Reopen pre-con…</button>' : '') : '<button class="btn primary" data-a="done">Mark pre-con complete</button>') + '</div></div>', function (el, close) {
      var qq = function (s) { return el.querySelector(s); }, on_ = function (s, fn) { var b = qq(s); if (b) b.onclick = fn; };
      qq('[data-a=x]').onclick = close;
      qq('[data-a=back]').onclick = function () { open('lots'); };
      [].forEach.call(el.querySelectorAll('.dl-fields [data-k]'), function (inp) {
        inp.onchange = function () {
          var w = live(lot, l), k = inp.getAttribute('data-k'), v = inp.value.trim(), was = w[k] || ''; if (was === v) return;
          if (v) w[k] = v; else delete w[k]; touch(w, [k]);
          logE(w, { lh: 'Landholders', ct: 'Contact', notes: 'Access notes' }[k] + (was ? ' changed from ' + q3(was) : ' set') + (v ? ' to ' + q3(v) : ' to nothing')); save(l); lot = w;
        };
      });
      on_('[data-a=lotform]', function () { fillPre(lot, back); });
      on_('[data-a=coform]', function () { fillPost(lot, back); });
      on_('[data-a=costart]', function () { startCloseout(lot); });
      on_('[data-a=asset]', function () { pickType(lot, back); });
      on_('[data-a=late]', function () { pickType(lot, back, true); });
      on_('[data-a=several]', function () { several(lot, back, co); });
      on_('[data-a=run]', function () { fillRun(function (l2) { return assetsOf(lot, l2); }, back); });
      on_('[data-a=map]', function () { close(); showOnMap(lot.geom); });
      on_('[data-a=pdf]', function () { if (GC.dilapReport) GC.dilapReport.pdf(lot.lp); });
      on_('[data-a=cmp]', function () { if (GC.dilapReport) GC.dilapReport.compare(lot.lp); });
      on_('[data-a=zip]', function () { if (GC.dilapReport) GC.dilapReport.zip(lot.lp); });
      on_('[data-a=add]', function () { addendum(lot, back, coDone ? 'post' : 'pre'); });
      paintAdds(el, lot);
      [].forEach.call(el.querySelectorAll('.dl-seal[data-sg]'), function (d) {
        var sg = d.getAttribute('data-sg');
        sealCheck(lot, l, sg).then(function (r) { d.className = 'dl-seal' + (d.classList.contains('small') ? ' small' : '') + (r.ok ? ' ok' : ' bad'); d.textContent = (coDone ? STAGE_N[sg] + ': ' : '') + r.text; });
      });
      [].forEach.call(el.querySelectorAll('.dl-alist [data-i]'), function (b) { b.onclick = function () { assetScreen(as[+b.getAttribute('data-i')], back); }; });
      [].forEach.call(el.querySelectorAll('[data-go]'), function (b) {
        b.onclick = function () { var a = todo[+b.getAttribute('data-go')].a; close(); if (GC.nav) GC.nav.go({ name: code(a, l) + (a.name ? ' ' + a.name : ''), geometry: { type: 'Point', coordinates: [a.lon, a.lat] } }); };
      });
      [].forEach.call(el.querySelectorAll('[data-co]'), function (b) { b.onclick = function () { var a = todo[+b.getAttribute('data-co')].a; fillPost(a, back); }; });
      on_('[data-a=done]', function () { markDone(lot, back); });
      on_('[data-a=codone]', function () { markPostDone(lot, back); });
      var reopen = function (sg) {
        var nm = sg === 'post' ? 'close-out' : 'pre-con';
        GC.prompt('Why reopen the ' + nm + ' of ' + lot.lp + '?', '', 'The reason is kept with the lot', 'Reopen').then(function (why) {
          if (!why) { back(); return; }
          var w = live(lot, l), k = sg + 'Done'; w.reopened = (w.reopened || []).concat([{ t: Date.now(), by: me(), why: why, stage: sg, was: w[k] }]); delete w[k]; touch(w, [k, 'reopened']);
          logE(w, (sg === 'post' ? 'Close-out' : 'Pre-con') + ' reopened: ' + why); save(l);
          GC.toast((sg === 'post' ? 'Close-out' : 'Pre-con') + ' of ' + lot.lp + ' reopened.'); lotScreen(w);
        });
      };
      on_('[data-a=reopen]', function () { reopen('pre'); });
      on_('[data-a=reopenc]', function () { reopen('post'); });
    });
  }
  /** Starts a lot's close-out: its assets become a to-do list (nearest first). Only once its pre-con is complete. */
  function startCloseout(lot) {
    var l = layer(true), w = live(lot, l);
    if (!w.preDone) { GC.toast('Mark the pre-con complete first.', 'warn'); return; }
    GC.confirm('Start the close-out of ' + w.lp + '?', 'Each asset is then inspected again: the change since pre-con, its condition now, and the same photos, matched to the pre-con ones.', 'Start close-out').then(function (ok) {
      if (!ok) { lotScreen(w); return; }
      w = live(lot, l); w.coStart = { t: Date.now(), by: me() }; touch(w, ['coStart']); logE(w, 'Close-out started'); save(l);
      if (GC.gps) GC.gps.start();
      lotScreen(w);
    });
  }
  // ---------- the seal: each record's fingerprint when the lot was marked complete ----------
  function recHash(x) { return x ? GC.photos.sha256(new TextEncoder().encode(GC.camera.canon(x))) : Promise.resolve(null); }
  /** The assets a stage's seal covers: not void; for the pre-con, not those first recorded at close-out (they have no pre-con). */
  function sealed(lot, l, sg) { return assetsOf(lot, l).filter(function (a) { return !a.void && (sg === 'post' || !a.late); }); }
  /** { lot: fingerprint of the lot form, a: { asset time: fingerprint of its form } }, of the pre-con (sg 'pre') or the close-out ('post'). */
  function seal(lot, l, sg) {
    sg = sg || 'pre';
    var as = sealed(lot, l, sg), out = { lot: null, a: {} };
    return recHash(lot[sg]).then(function (h) { out.lot = h; return Promise.all(as.map(function (a) { return recHash(a[sg]).then(function (h2) { out.a[a.time] = h2; }); })); }).then(function () { return out; });
  }
  /** Checks a locked lot's records against its seal: { ok, text, bad: { 'lot' | asset time: why } }. A device that was offline
      when the lot was locked may still have changed a form; that change is kept, and shown here, in the PDF and the Excel. */
  function sealCheck(lot, l, sg) {
    sg = sg || 'pre';
    var dn = lot[sg + 'Done'], sl = dn && dn.seal, bad = {}, lf = sg === 'post' ? 'the lot close-out form' : 'the lot form';
    if (!sl) return Promise.resolve({ ok: true, none: true, bad: bad, text: 'Locked before records were sealed (no fingerprints to check).' });
    var as = sealed(lot, l, sg);
    return recHash(lot[sg]).then(function (h) { if (h !== sl.lot) bad.lot = 'changed'; return Promise.all(as.map(function (a) {
      if (!(a.time in sl.a)) { bad[a.time] = 'added'; return null; }
      return recHash(a[sg]).then(function (h2) { if (h2 !== sl.a[a.time]) bad[a.time] = 'changed'; });
    })); }).then(function () {
      var n = Object.keys(bad).length, names = Object.keys(bad).map(function (k) { if (k === 'lot') return lf; var a = as.filter(function (y) { return String(y.time) === k; })[0]; return a ? code(a, l) + (bad[k] === 'added' ? ' (added after)' : '') : k; });
      return { ok: !n, bad: bad, text: n ? '⚠ Changed after it was locked: ' + names.join(', ') + '. Probably by a device that was offline when it was marked complete; the change is kept. Check it, and add an addendum if it needs one.'
        : '✓ Sealed: ' + lf + ' and ' + Object.keys(sl.a).length + ' asset record' + (Object.keys(sl.a).length === 1 ? '' : 's') + ' match their fingerprints from when it was marked complete.' };
    });
  }

  // ---------- addenda: corrections to a locked record, beside the original ----------
  /** sg: 'pre' or 'post' for one stage's addenda (an addendum without a stage is to the pre-con); none for all. */
  function addsFor(w, qid, sg) { return (w.adds || []).filter(function (e) { return (qid == null || e.q === qid) && (!sg || (e.stage || 'pre') === sg); }); }
  function addLine(e) { return GC.fmtTime(e.t) + ' · ' + e.by + ' — ' + (e.stage === 'post' ? 'close-out ' : '') + e.qn + (e.was != null && e.was !== '' ? ': ' + e.was + ' » ' : ': ') + (e.now || (e.ph && e.ph.length ? e.ph.length + ' photo' + (e.ph.length === 1 ? '' : 's') : '')) + '. Why: ' + e.why; }
  /** The addenda of a record (or of one question, for the form), as HTML. */
  function addsHtml(w, qid, sg) {
    var list = addsFor(w, qid, sg); if (!list.length) return '';
    return '<div class="dl-adds">' + (qid == null ? '<div class="pop-title small">Addenda (' + list.length + ')</div>' : '') + list.map(function (e) {
      return '<div class="dl-add" data-ad="' + esc(e.id) + '"><b>' + (e.stage === 'post' ? 'Close-out addendum' : 'Addendum') + '</b> ' + esc(addLine(e)) + (e.ph && e.ph.length ? '<div class="dl-adph"></div>' : '') + '</div>';
    }).join('') + '</div>';
  }
  function paintAdds(el, w) { [].forEach.call(el.querySelectorAll('.dl-add[data-ad]'), function (d) { var e = (w.adds || []).filter(function (y) { return y.id === d.getAttribute('data-ad'); })[0], box = d.querySelector('.dl-adph'); if (e && box) GC.photos.strip(box, e.ph, {}); }); }
  function histHtml(w) {
    var h = (w.log || []).slice().reverse(); if (!h.length) return '';
    return '<details class="dl-hist"><summary>History (' + h.length + ')</summary><ol>' + h.map(function (e) { return '<li><span>' + esc(GC.fmtTime(e.t)) + ' · ' + esc(e.by) + '</span> ' + esc(e.e) + '</li>'; }).join('') + '</ol></details>';
  }
  /** Adds an addendum to a lot or an asset whose pre-con (sg 'pre') or close-out ('post') is locked: what it corrects,
      the correction, why, photos. */
  function addendum(w0, back, sg) {
    sg = sg || 'pre';
    var l = layer(true), w = live(w0, l), x = w[sg], isLot = w.k === 'lot', lib = GC.insp.lib, ph = [];
    var qs = x ? x.items.filter(function (it) { return it.t !== 'head' && it.t !== 'sig' && it.t !== 'map'; }) : [];
    var opts = qs.map(function (it) { return [it.id, it.q]; }).concat(isLot ? [] : [['_pos', 'Position (to my GPS position)'], ['_type', 'Type']]).concat([['_note', 'Something else (a note)']]);
    var name = isLot ? w.lp : code(w, l);
    GC.modal('<div class="dl"><h2>' + (sg === 'post' ? 'Close-out addendum' : 'Addendum') + ' to ' + esc(name) + '</h2><p class="sub">The record stays as it was captured. The addendum is added beside it, with your name, the time and why, and shows in the reports.</p>' +
      '<label class="field">What it corrects<select id="ad-q">' + opts.map(function (o) { return '<option value="' + esc(o[0]) + '">' + esc(o[1]) + '</option>'; }).join('') + '</select></label>' +
      '<p class="hint" id="ad-was"></p><div id="ad-now"></div>' +
      '<label class="field">Why<textarea id="ad-why" rows="2" placeholder="e.g. Wrong option tapped on site; checked against the photos"></textarea></label>' +
      '<div class="row-btns"><button class="btn" data-a="ph">+ Photo</button></div><div class="dl-adph" id="ad-phs"></div>' +
      '<p class="hint warn" id="ad-err"></p><div class="actions"><button class="btn" data-a="no">Cancel</button><span class="spacer"></span><button class="btn primary" data-a="ok">Add addendum</button></div></div>', function (el, close) {
      var qq = function (s2) { return el.querySelector(s2); }, it = null;
      var paint = function () {
        var k = qq('#ad-q').value, nw = qq('#ad-now'), wasT = '';
        it = qs.filter(function (y) { return y.id === k; })[0] || null;
        if (it) {
          wasT = lib.answered(it, x) ? lib.answerText(it, x) : 'Not answered';
          var pc = (x.p[it.id] || []).length; if (pc) wasT += (wasT ? ' · ' : '') + pc + ' photo' + (pc === 1 ? '' : 's');
          var sel = function (list) { return '<label class="field">Correct answer<select id="ad-v"><option value="">Choose…</option>' + list.map(function (o) { return '<option value="' + esc(o[0]) + '">' + esc(o[1]) + '</option>'; }).join('') + '</select></label>'; };
          nw.innerHTML = it.t === 'choice' ? sel((it.opts || []).map(function (o) { var t = lib.optLabel(o); return [t, t]; })) : it.t === 'pf' ? sel([['pass', 'Pass'], ['fail', 'Fail'], ['na', 'N/A']]) : it.t === 'yn' ? sel([['yes', 'Yes'], ['no', 'No'], ['na', 'N/A']])
            : it.t === 'num' ? '<label class="field">Correct value' + (it.unit ? ' (' + esc(it.unit) + ')' : '') + '<input type="text" inputmode="decimal" id="ad-v"></label>' : it.t === 'date' ? '<label class="field">Correct date<input type="date" id="ad-v"></label>'
            : it.t === 'photo' ? '<p class="hint">Add the photos below.</p>' : '<label class="field">Correct answer<textarea id="ad-v" rows="2"></textarea></label>';
        } else if (k === '_pos') {
          var p = where(); wasT = w.lat.toFixed(6) + ', ' + w.lon.toFixed(6) + (w.acc != null ? ' ±' + Math.round(w.acc) + ' m' : '');
          nw.innerHTML = '<p class="hint">' + (p.src === 'gps' ? 'Moves it to where you are: ' + p.lat.toFixed(6) + ', ' + p.lon.toFixed(6) + ' ±' + Math.round(p.acc || 0) + ' m.' : 'No GPS fix yet: wait for one.') + '</p>';
          if (GC.gps) GC.gps.start();
        } else if (k === '_type') {
          wasT = typeOf(w.ty).n;
          nw.innerHTML = '<label class="field">Correct type<select id="ad-v">' + TYPES.map(function (t) { return '<option value="' + t.id + '"' + (t.id === w.ty ? ' selected' : '') + '>' + esc(t.n) + '</option>'; }).join('') + '</select></label>';
        } else nw.innerHTML = '<label class="field">Note<textarea id="ad-v" rows="3"></textarea></label>';
        qq('#ad-was').textContent = wasT ? 'Recorded: ' + wasT : '';
        qq('#ad-was').setAttribute('data-was', wasT);
      };
      var paintPh = function () { GC.photos.strip(qq('#ad-phs'), ph, { onChange: function (left) { ph = left; paintPh(); } }); };
      qq('#ad-q').onchange = paint; paint();
      qq('[data-a=ph]').onclick = function () { GC.photos.pick({ camera: true }).then(function (more) { ph = ph.concat(more); paintPh(); }); };
      qq('[data-a=no]').onclick = function () { close(); if (back) back(); };
      qq('[data-a=ok]').onclick = function () {
        var k = qq('#ad-q').value, why = qq('#ad-why').value.trim(), vEl = qq('#ad-v'), v = vEl ? vEl.value.trim() : '', err = '', now = v, p = where();
        if (it && it.t === 'photo' && !ph.length) err = 'Add the photos that correct it.';
        else if (k === '_pos' && p.src !== 'gps') err = 'No GPS fix yet: wait for one, then add it.';
        else if (k !== '_pos' && !(it && it.t === 'photo') && !v && !ph.length) err = 'Enter the correction.';
        if (!err && !why) err = 'Say why.';
        if (err) { qq('#ad-err').textContent = err; return; }
        if (it && (it.t === 'pf' || it.t === 'yn')) now = { pass: 'Pass', fail: 'Fail', yes: 'Yes', no: 'No', na: 'N/A' }[v] || v;
        if (it && it.unit && v) now = v + ' ' + it.unit;
        var cur = live(w, l), e = { id: global.Ink.uid(), t: Date.now(), by: me(), q: k, qn: it ? it.q : { _pos: 'Position', _type: 'Type', _note: 'Note' }[k], was: qq('#ad-was').getAttribute('data-was') || '', now: now, why: why };
        if (it) e.v = v;
        if (sg === 'post') e.stage = 'post';
        if (p.src === 'gps') { e.lat = p.lat; e.lon = p.lon; }
        if (ph.length) e.ph = ph;
        if (k === '_pos') { e.now = p.lat.toFixed(6) + ', ' + p.lon.toFixed(6) + ' ±' + Math.round(p.acc || 0) + ' m'; cur.lat = p.lat; cur.lon = p.lon; cur.acc = p.acc; var lt = lotOf(cur, l); if (!lt || inLot([p.lon, p.lat], lt)) delete cur.out; else cur.out = true; touch(cur, ['lat', 'lon', 'acc', 'out']); }
        if (k === '_type') { e.now = typeOf(v).n; if (v === cur.ty) { qq('#ad-err').textContent = 'That is the type it has.'; return; } cur.ty = v; touch(cur, ['ty']); }
        if (k === '_note') e.was = '';
        cur.adds = (cur.adds || []).concat([e]);
        logE(cur, (sg === 'post' ? 'Close-out addendum: ' : 'Addendum: ') + e.qn); save(l);
        close(); GC.toast('Addendum added to ' + name + '.', 'ok'); if (back) back();
      };
    });
  }
  /** Marks a lot's pre-con complete: every asset captured (its form completed) and the lot form done; then it locks. */
  function markDone(lot, back) {
    var l = layer(true); lot = live(lot, l);
    var as = assetsOf(lot, l).filter(function (a) { return !a.void; }), open_ = as.filter(function (a) { return !(a.pre && a.pre.st === 'done'); });
    var why = [];
    if (!(lot.pre && lot.pre.st === 'done')) why.push('complete the lot form (Lot form)');
    if (open_.length) why.push('capture ' + open_.length + ' asset' + (open_.length === 1 ? '' : 's') + ' not captured yet, by completing ' + (open_.length === 1 ? 'its' : 'their') + ' pre-con form' + (open_.length === 1 ? '' : 's') + ' (' + open_.slice(0, 3).map(function (a) { return code(a, l); }).join(', ') + (open_.length > 3 ? ', …' : '') + '), or void ' + (open_.length === 1 ? 'it' : 'them'));
    if (why.length) { GC.toast('Not yet: first ' + why.join('; and ') + '.', 'warn', 9000); back(); return; }
    var u = GC.cloud && GC.cloud.uploaded ? GC.cloud.uploaded(GC.project) : null;
    GC.confirm('Mark the pre-con of ' + lot.lp + ' complete?', (as.length ? as.length + ' asset' + (as.length === 1 ? '' : 's') : 'No assets') + ' recorded. Its answers and photos then lock: nobody can change them.' + (u && !u.all && !u.off ? ' ' + u.text : ''), 'Mark complete').then(function (ok) {
      if (!ok) { back(); return; }
      var p = where();
      seal(live(lot, l), l).then(function (sl) {
        var w = live(lot, l);
        w.preDone = { t: Date.now(), by: me(), lat: p.src === 'gps' ? p.lat : null, lon: p.src === 'gps' ? p.lon : null, seal: sl }; touch(w, ['preDone']);
        logE(w, 'Pre-con marked complete and locked (' + Object.keys(sl.a).length + ' asset record' + (Object.keys(sl.a).length === 1 ? '' : 's') + ' sealed)'); save(l);
        GC.toast('Pre-con of ' + lot.lp + ' is complete and locked.', 'ok'); lotScreen(w);
      });
    });
  }
  /** Marks a lot's close-out complete: every asset closed out (its close-out form completed, or void) and the lot close-out
      form done; then the close-out locks and is sealed, like the pre-con. */
  function markPostDone(lot, back) {
    var l = layer(true); lot = live(lot, l);
    var as = assetsOf(lot, l).filter(function (a) { return !a.void; }), open_ = as.filter(function (a) { return !(a.post && a.post.st === 'done'); }), why = [];
    if (!(lot.post && lot.post.st === 'done')) why.push('complete the lot close-out form');
    if (open_.length) why.push('close out ' + open_.length + ' asset' + (open_.length === 1 ? '' : 's') + ' (' + open_.slice(0, 3).map(function (a) { return code(a, l); }).join(', ') + (open_.length > 3 ? ', …' : '') + ')');
    if (why.length) { GC.toast('Not yet: first ' + why.join('; and ') + '.', 'warn', 9000); back(); return; }
    var bad = as.filter(isBad), u = GC.cloud && GC.cloud.uploaded ? GC.cloud.uploaded(GC.project) : null;
    GC.confirm('Mark the close-out of ' + lot.lp + ' complete?', as.length + ' asset' + (as.length === 1 ? '' : 's') + ' closed out' + (bad.length ? ', ' + bad.length + ' damaged or not found' : '') + '. The close-out answers and photos then lock.' + (u && !u.all && !u.off ? ' ' + u.text : ''), 'Mark complete').then(function (ok) {
      if (!ok) { back(); return; }
      var p = where();
      seal(live(lot, l), l, 'post').then(function (sl) {
        var w = live(lot, l);
        w.postDone = { t: Date.now(), by: me(), lat: p.src === 'gps' ? p.lat : null, lon: p.src === 'gps' ? p.lon : null, seal: sl }; touch(w, ['postDone']);
        logE(w, 'Close-out marked complete and locked (' + Object.keys(sl.a).length + ' asset record' + (Object.keys(sl.a).length === 1 ? '' : 's') + ' sealed' + (bad.length ? '; ' + bad.length + ' damaged or not found' : '') + ')'); save(l);
        GC.toast('Close-out of ' + lot.lp + ' is complete and locked.', 'ok'); lotScreen(w);
      });
    });
  }
  function assetScreen(a, back) {
    var l = layer(true); a = live(a, l);
    var lot = lotOf(a, l), s = aStage(a, lot), t = typeOf(a.ty), ed = canEdit(a), x = a.pre, again = function () { assetScreen(a, back); };
    var rows = [['Type', t.n], ['Lot', (a.lot || '') + (lot && lot.name ? ' · ' + lot.name : '')], ['Landholder', lhOf(a, lot)], ['Position', a.lat.toFixed(6) + ', ' + a.lon.toFixed(6) + (a.acc != null ? ' · ±' + Math.round(a.acc) + ' m' : '')],
      ['Added', (a.by || '') + ' · ' + GC.fmtTime(a.taken || a.time)]];
    if (a.geom) rows.push([a.geom.type === 'Polygon' ? 'Area' : 'Length', a.geom.type === 'Polygon' ? (GC.fmtArea ? GC.fmtArea(areaOf(a.geom)) : Math.round(areaOf(a.geom)) + ' m²') : GC.fmtDist(Geo.pathLength(a.geom.coordinates))]);
    if (x) rows.push(['Pre-con', (x.st === 'done' ? 'Completed by ' + (x.by || '') + ' · ' + GC.fmtTime(x.t1) : 'Started ' + GC.fmtTime(x.t0) + ' (draft)') + (condOf(x) ? ' · condition ' + CONDS[condOf(x) - 1] : '') + ' · ' + photoCount(x) + ' photos']);
    if (a.late) rows.push(['Not recorded pre-con', a.late.why + ' (' + a.late.by + ', ' + GC.fmtTime(a.late.t) + ')']);
    var y = a.post, co = !!(lot && lot.coStart);
    if (y) rows.push(['Close-out', (y.st === 'done' ? 'Completed by ' + (y.by || '') + ' · ' + GC.fmtTime(y.t1) : 'Started ' + GC.fmtTime(y.t0) + ' (draft)') + (chgOf(a) ? ' · ' + chgOf(a) : '') + (condOf(y) ? ' · condition now ' + CONDS[condOf(y) - 1] : '') + ' · ' + photoCount(y) + ' photos']);
    if (y && y.c && y.c.change) rows.push(['What changed', y.c.change]);
    if (a.src) rows.push(['Imported from', a.src]);
    if (a.void) rows.push(['Void', a.void.why + ' (' + a.void.by + ', ' + GC.fmtTime(a.void.t) + ')']);
    GC.modal('<div class="dl"><div class="dl-head"><h2>' + esc(code(a, l)) + '</h2>' + aChip(s) + '<span class="spacer"></span><button class="ib" data-a="x" aria-label="Close">✕</button></div>' +
      '<label class="field">Name<input type="text" id="dl-an" value="' + esc(a.name || '') + '" placeholder="e.g. Northern boundary fence"' + (a.void ? ' disabled' : '') + '></label>' +
      '<label class="field">Landholder<input type="text" id="dl-alh" value="' + esc(a.lh || '') + '" placeholder="' + esc(lot && lot.lh ? lot.lh : 'Whose land it is on') + '"' + (a.void ? ' disabled' : '') + '></label>' +
      (a.out ? '<p class="hint warn">More than ' + NEAR + ' m outside the corridor of ' + esc(a.lot) + ': check its position.</p>' : '') +
      '<table class="gb-data">' + rows.map(function (r) { return '<tr><td>' + esc(r[0]) + '</td><td>' + esc(r[1]) + '</td></tr>'; }).join('') + '</table>' +
      '<label class="field">Notes<textarea id="dl-notes" rows="2"' + (a.void ? ' disabled' : '') + '>' + esc(a.notes || '') + '</textarea></label>' +
      (isBad(a) ? '<p class="hint warn dl-badline">' + esc(chgOf(a)) + ' at close-out' + (y.c && y.c.change ? ': ' + esc(y.c.change) : '') + '</p>' : '') +
      '<div class="row-btns">' + (co && !a.void ? '<button class="btn primary" data-a="post">' + (y ? (y.st === 'done' ? 'Close-out form ✓' : 'Close-out form (continue)') : 'Close out') + '</button>' : '') +
      (a.late && !x ? '' : '<button class="btn' + (co ? '' : ' primary') + '" data-a="form">' + (x ? (x.st === 'done' ? (ed ? 'Pre-con form ✓ (change)' : 'Pre-con form ✓') : 'Pre-con form (continue)') : 'Fill in the pre-con form') + '</button>') +
      '<button class="btn" data-a="map">Show on map</button>' +
      (ed ? '<button class="btn" data-a="move">Position or shape…</button><button class="btn" data-a="type">Change type</button>' : '') +
      (lot && !a.void && (lot.postDone || (lot.preDone && !a.late)) ? '<button class="btn" data-a="add">+ Addendum</button>' : '') +
      (photoCount(x) + photoCount(y) ? '<button class="btn" data-a="verify">Check photo fingerprints</button>' : '') + '</div>' + addsHtml(a) + histHtml(a) +
      '<div class="actions"><button class="btn" data-a="back">Back</button><span class="spacer"></span>' + (!a.void && isAdmin() && ed ? '<button class="btn danger" data-a="void">Void…</button>' : '') + '</div></div>', function (el, close) {
      var qq = function (sel) { return el.querySelector(sel); };
      qq('[data-a=x]').onclick = close;
      qq('[data-a=back]').onclick = function () { if (back) back(); else close(); };
      qq('#dl-an').onchange = function () { var w = live(a, l), v = qq('#dl-an').value.trim(), was = w.name || ''; if (was === v) return; w.name = v; touch(w, ['name']); logE(w, 'Name' + (was ? ' changed from ' + q3(was) : ' set') + ' to ' + (v ? q3(v) : 'nothing')); save(l); };
      if (qq('#dl-alh')) qq('#dl-alh').onchange = function () { var w = live(a, l), v = qq('#dl-alh').value.trim(), was = w.lh || ''; if (was === v) return; if (v) w.lh = v; else delete w.lh; touch(w, ['lh']); logE(w, 'Landholder' + (was ? ' changed from ' + q3(was) : ' set') + ' to ' + (v ? q3(v) : 'nothing')); save(l); };
      qq('#dl-notes').onchange = function () { var w = live(a, l), v = qq('#dl-notes').value.trim(), was = w.notes || ''; if (was === v) return; if (v) w.notes = v; else delete w.notes; touch(w, ['notes']); logE(w, 'Notes' + (was ? ' changed from ' + q3(was) : ' set') + ' to ' + (v ? q3(v) : 'nothing')); save(l); };
      paintAdds(el, a);
      if (qq('[data-a=add]')) qq('[data-a=add]').onclick = function () { addendum(a, again, lot.postDone ? 'post' : 'pre'); };
      if (qq('[data-a=form]')) qq('[data-a=form]').onclick = function () { fillPre(a, again); };
      if (qq('[data-a=post]')) qq('[data-a=post]').onclick = function () { fillPost(a, again); };
      qq('[data-a=map]').onclick = function () { close(); showOnMap(a.geom || { type: 'Point', coordinates: [a.lon, a.lat] }); };
      if (qq('[data-a=move]')) qq('[data-a=move]').onclick = function () {
        var cur = a.geom ? (a.geom.type === 'Polygon' ? 'area' : 'line') : 'point';
        GC.modal('<div class="dl"><h2>Position or shape of ' + esc(code(a, l)) + '</h2><p class="sub">Now ' + (a.geom ? shapeText(a.geom) : 'a point at ' + a.lat.toFixed(6) + ', ' + a.lon.toFixed(6)) + '.</p><div class="list">' +
          [['gps', 'At my GPS position', 'A point where you stand'], ['map', 'On the map', 'A point: move the map under the cross-hair'], ['line', cur === 'line' ? 'Redraw its line' : 'Draw it as a line', 'Fences, tracks, pipes, channels'], ['area', cur === 'area' ? 'Redraw its area' : 'Draw it as an area', 'Dams, paddocks, crops, yards']]
            .map(function (h) { return '<button class="item" data-how="' + h[0] + '"><div class="grow"><b>' + h[1] + '</b><small>' + h[2] + '</small></div></button>'; }).join('') +
          '</div><div class="actions"><button class="btn" data-a="no">Cancel</button></div></div>', function (e2) {
          e2.querySelector('[data-a=no]').onclick = again;
          [].forEach.call(e2.querySelectorAll('[data-how]'), function (b) { b.onclick = function () { reshape(a, back, b.getAttribute('data-how')); }; });
        });
      };
      if (qq('[data-a=type]')) qq('[data-a=type]').onclick = function () {
        GC.modal('<div class="dl"><h2>Change the type of ' + esc(code(a, l)) + '</h2>' + (a.pre ? '<p class="hint">Its pre-con form stays as it was filled in.</p>' : '') + '<div class="dl-types">' +
          TYPES.map(function (y) { return '<button class="btn' + (y.id === a.ty ? ' primary' : '') + '" data-t="' + y.id + '"><i class="dl-sym">' + esc(y.s) + '</i>' + esc(y.n) + '</button>'; }).join('') + '</div><div class="actions"><button class="btn" data-a="no">Cancel</button></div></div>', function (e2, c2) {
          e2.querySelector('[data-a=no]').onclick = again;
          [].forEach.call(e2.querySelectorAll('[data-t]'), function (b) { b.onclick = function () { var w = live(a, l), was = w.ty; w.ty = b.getAttribute('data-t'); if (was === w.ty) { again(); return; } touch(w, ['ty']); logE(w, 'Type changed from ' + typeOf(was).n + ' to ' + typeOf(w.ty).n); save(l); again(); }; });
        });
      };
      if (qq('[data-a=verify]')) qq('[data-a=verify]').onclick = function () {
        var refs = []; [x, y].forEach(function (z) { if (z) Object.keys(z.p || {}).forEach(function (k) { refs = refs.concat(z.p[k] || []); }); });
        Promise.all(refs.map(GC.photos.verify)).then(function (r) {
          var okN = r.filter(function (v) { return v === true; }).length, bad = r.filter(function (v) { return v === false; }).length, none = r.length - okN - bad;
          GC.toast(bad ? bad + ' photo' + (bad === 1 ? ' does' : 's do') + ' not match its fingerprint: altered since it was taken.' : okN + ' of ' + r.length + ' photos match their fingerprints' + (none ? ' (' + none + ' without one, or not on this device yet)' : '') + '.', bad ? 'err' : 'ok', 8000);
        });
      };
      if (qq('[data-a=void]')) qq('[data-a=void]').onclick = function () {
        GC.prompt('Why void ' + code(a, l) + '?', '', 'e.g. captured twice, not an asset', 'Void').then(function (why) {
          if (!why) { again(); return; }
          var w = live(a, l); w.void = { t: Date.now(), by: me(), why: why }; touch(w, ['void']); logE(w, 'Voided: ' + why); save(l); GC.toast(code(w, l) + ' is void; it stays in the register.'); again();
        });
      };
    });
  }
  function showOnMap(g) {
    var l = layer(false); if (l && !l.visible) { l.visible = true; GC.renderLayer(l); GC.applyLayerState(); GC.markDirty(l.id); GC.refreshLayers(true); }
    if (!g) return;
    if (g.type === 'Point') map.setView([g.coordinates[1], g.coordinates[0]], Math.max(map.getZoom(), 18));
    else map.fitBounds(L.geoJSON(g).getBounds(), { padding: [40, 40], maxZoom: 19 });
  }

  // ---------- the active asset database ----------
  var VIEWS = [['', 'All assets'], ['todo', 'To capture'], ['open', 'Captured, lot not complete'], ['ptodo', 'To close out'], ['damaged', 'Damaged at close-out'], ['notfound', 'Not found at close-out'],
    ['late', 'Not recorded pre-con'], ['out', 'Outside their lot’s corridor'], ['void', 'Void']];
  var COLS = [['code', 'Asset ID'], ['type', 'Type'], ['name', 'Name'], ['lot', 'Lot'], ['lh', 'Landholder'], ['ch', 'KP'], ['stage', 'Stage'], ['cond', 'Pre-con condition'],
    ['now', 'Current condition'], ['chg', 'Change'], ['date', 'Last inspected'], ['by', 'By'], ['ph', 'Photos']];
  function rowsOf(l) {
    return assets(l).map(function (a) {
      var lot = lotOf(a, l), x = a.pre, y = a.post, s = aStage(a, lot), last = y || x, cy = condOf(y);
      return { a: a, code: code(a, l), type: typeOf(a.ty).n, name: a.name || '', lot: a.lot || '', lh: lhOf(a, lot), ch: lot ? lot.ch || '' : '', stage: s, stageN: A_ST[s], cond: condOf(x),
        now: cy || (y && gone(chgOf(a)) ? null : condOf(x)), chg: chgOf(a), date: last ? last.t1 || last.t0 : null, by: last ? last.by || '' : '', ph: photoCount(x) + photoCount(y) };
    });
  }
  function filtered(l) {
    var s = st.aq.toLowerCase();
    var out = rowsOf(l).filter(function (r) {
      if (st.lot && r.lot !== st.lot) return false;
      if (st.type && r.a.ty !== st.type) return false;
      if (st.stage && r.stage !== st.stage) return false;
      if (st.view === 'todo' && r.stage !== 'todo' && r.stage !== 'draft') return false;
      if (st.view === 'open' && r.stage !== 'cap') return false;
      if (st.view === 'out' && !r.a.out) return false;
      if (st.view === 'ptodo' && r.stage !== 'ptodo' && r.stage !== 'pdraft') return false;
      if (st.view === 'damaged' && r.chg !== 'Damaged') return false;
      if (st.view === 'notfound' && r.chg !== 'Not found') return false;
      if (st.view === 'late' && !r.a.late) return false;
      if (st.view === 'void' && r.stage !== 'void') return false;
      if (st.view !== 'void' && !st.stage && r.stage === 'void' && st.view) return false;
      if (s && [r.code, r.type, r.name, r.lot, r.lh, r.ch, r.stageN, r.chg, r.by, r.a.notes || ''].join(' ').toLowerCase().indexOf(s) < 0) return false;
      return true;
    });
    var k = st.sort, d = st.dir;
    out.sort(function (p, q2) { var u = k === 'stage' ? p.stageN : p[k], v = k === 'stage' ? q2.stageN : q2[k]; if (u == null || u === '') return 1; if (v == null || v === '') return -1; return (u < v ? -1 : u > v ? 1 : 0) * d || (p.code < q2.code ? -1 : 1); });
    return out;
  }
  function assetsTab(body) {
    var l = layer(false), ls = lots(l);
    var sel = function (key, opts, all) { return '<select data-f="' + key + '"><option value="">' + all + '</option>' + opts.map(function (o) { return '<option value="' + esc(o[0]) + '"' + (st[key] === o[0] ? ' selected' : '') + '>' + esc(o[1]) + '</option>'; }).join('') + '</select>'; };
    body.innerHTML = '<div class="in-bar dl-filt"><input type="search" class="dl-q" placeholder="Search every column" value="' + esc(st.aq) + '">' +
      '<select data-f="view">' + VIEWS.map(function (v) { return '<option value="' + v[0] + '"' + (st.view === v[0] ? ' selected' : '') + '>' + v[1] + '</option>'; }).join('') + '</select>' +
      sel('lot', ls.map(function (x) { return [x.lp, x.lp]; }), 'Every lot') + sel('type', TYPES.map(function (t) { return [t.id, t.n]; }), 'Every type') +
      sel('stage', Object.keys(A_ST).map(function (k) { return [k, A_ST[k]]; }), 'Every stage') + '</div>' +
      '<div class="in-bar"><span class="dl-count"></span><span class="spacer"></span><button class="btn" data-a="imp">Import assets…</button><button class="btn primary" data-a="xl">Excel</button></div>' +
      '<div class="dl-table-wrap"><table class="dl-table"><thead><tr>' + COLS.map(function (c) { return '<th data-s="' + c[0] + '">' + c[1] + (st.sort === c[0] ? (st.dir > 0 ? ' ▲' : ' ▼') : '') + '</th>'; }).join('') + '</tr></thead><tbody></tbody></table></div><div class="dl-more"></div>';
    var rows = [];
    var paint = function () {
      rows = filtered(l);
      body.querySelector('.dl-count').textContent = rows.length + ' of ' + assets(l).length + ' assets';
      body.querySelector('tbody').innerHTML = rows.slice(0, st.shown).map(function (r, i) {
        var bad = r.chg === 'Damaged' || r.chg === 'Not found';
        return '<tr data-i="' + i + '" class="' + (r.stage === 'void' ? 'void' : bad ? 'bad' : '') + '"><td><b>' + esc(r.code) + '</b></td><td>' + esc(r.type) + '</td><td>' + esc(r.name) + '</td><td>' + esc(r.lot) + '</td><td>' + esc(r.lh) + '</td><td>' + esc(r.ch) + '</td><td>' + aChip(r.stage) + (r.a.out ? ' ⚠' : '') + (r.a.late ? ' <span class="dl-late" title="Not recorded pre-construction">new</span>' : '') + '</td><td>' + (r.cond ? esc(CONDS[r.cond - 1]) : '') + '</td><td>' + (r.now ? esc(CONDS[r.now - 1]) : '') + '</td><td>' + (r.chg ? '<span class="dl-chg' + (bad ? ' bad' : '') + '">' + esc(r.chg) + '</span>' : '') + '</td><td>' + (r.date ? esc(GC.fmtTime(r.date)) : '') + '</td><td>' + esc(r.by) + '</td><td>' + (r.ph || '') + '</td></tr>';
      }).join('') || '<tr><td colspan="' + COLS.length + '" class="hint">' + (assets(l).length ? 'No asset matches.' : 'No assets yet: open a lot and tap + Asset, or Import assets….') + '</td></tr>';
      var more = body.querySelector('.dl-more'); more.innerHTML = rows.length > st.shown ? '<button class="btn">Show ' + Math.min(300, rows.length - st.shown) + ' more</button>' : '';
      if (more.firstChild) more.firstChild.onclick = function () { st.shown += 300; paint(); };
    };
    body.querySelector('.dl-q').oninput = function (e) { st.aq = e.target.value; st.shown = 300; paint(); };
    [].forEach.call(body.querySelectorAll('[data-f]'), function (s) { s.onchange = function () { st[s.getAttribute('data-f')] = s.value; st.shown = 300; paint(); }; });
    [].forEach.call(body.querySelectorAll('th[data-s]'), function (h) { h.onclick = function () { var k = h.getAttribute('data-s'); if (st.sort === k) st.dir = -st.dir; else { st.sort = k; st.dir = 1; } open('assets'); }; });
    body.querySelector('tbody').onclick = function (e) { var tr = e.target.closest('tr[data-i]'); if (tr) assetScreen(rows[+tr.getAttribute('data-i')].a, function () { open('assets'); }); };
    body.querySelector('[data-a=xl]').onclick = function () { xlsx(rows.map(function (r) { return r.a; })); };
    body.querySelector('[data-a=imp]').onclick = function () { importDialog(); };
    paint();
  }
  /** Imports an existing asset list (a GIS, KML, CSV or Excel layer of points or lines) as assets To capture. */
  // ---------- importing assets: a file (CSV, Excel, KML/KMZ, GeoJSON, shapefile, GPX) or a layer of the project ----------
  function pv(p, re) { var k = Object.keys(p || {}).filter(function (x) { return re.test(String(x).trim()); })[0]; return k == null || p[k] == null ? '' : String(p[k]).trim(); }
  var SYN = [['fence', /fenc|boundary|wire/], ['gate', /gate/], ['grid', /grid|ramp/], ['track', /track|driveway|access road|lane/], ['dam', /dam|creek|waterway|gully|drain|channel|pond/],
    ['water', /water|tank|trough|bore|pipe|pump|tap|well/], ['building', /building|house|shed|yard|structure|silo|hut/], ['road', /road|culvert|crossing|bridge|causeway/],
    ['veg', /veg|crop|tree|pasture|scrub|garden|orchard|grass/], ['power', /power|pole|telstra|telecom|nbn|pit|cable|electric/]];
  /** An asset type from a word such as a Type column value or a name: Fence, Gate… (synonyms: trough → water, culvert → road). */
  function guessType(s) {
    s = String(s || '').toLowerCase().trim(); if (!s) return null;
    var exact = TYPES.filter(function (t) { return t.id === s || t.n.toLowerCase() === s; })[0]; if (exact) return exact.id;
    var hit = SYN.filter(function (x) { return x[1].test(s); })[0]; return hit ? hit[0] : null;
  }
  function r7c(q) { return [r7(q[0]), r7(q[1])]; }
  /** A feature's shape as an asset: { pt: [lon, lat], geom (a line or area, else null), kind: point|line|area }, or null. */
  function shapeOfFeat(g) {
    if (!g) return null;
    var len = function (c) { return c.length > 1 ? Geo.pathLength(c) : 0; };
    if (g.type === 'Point' || g.type === 'MultiPoint') { var c = g.type === 'Point' ? g.coordinates : g.coordinates[0]; return c && isFinite(c[0]) ? { pt: r7c(c), geom: null, kind: 'point' } : null; }
    if (g.type === 'LineString' || g.type === 'MultiLineString') {
      var ln = g.type === 'LineString' ? g.coordinates : g.coordinates.slice().sort(function (x, y) { return len(y) - len(x); })[0];
      if (!ln || ln.length < 2) return ln && ln.length ? { pt: r7c(ln[0]), geom: null, kind: 'point' } : null;
      var lg = { type: 'LineString', coordinates: ln.map(r7c) }; return { pt: midOf(lg), geom: lg, kind: 'line' };
    }
    if (g.type === 'Polygon' || g.type === 'MultiPolygon') {
      var ring = g.type === 'Polygon' ? g.coordinates[0] : g.coordinates.map(function (pp) { return pp[0]; }).sort(function (x, y) { return Math.abs(Geo.ringArea(y)) - Math.abs(Geo.ringArea(x)); })[0];
      if (!ring || ring.length < 4) return null;
      var pg = { type: 'Polygon', coordinates: [ring.map(r7c)] }, m = centre(pg); return { pt: [r7(m[0]), r7(m[1])], geom: pg, kind: 'area' };
    }
    if (g.type === 'GeometryCollection' && g.geometries && g.geometries.length) return shapeOfFeat(g.geometries[0]);
    return null;
  }
  /** Each feature as an asset To capture, in its lot: by a Lot column naming a lot, else where it is (o.near: else the
      nearest lot within that many metres). Returns { add, outside, had, kinds, lots }. */
  function planImport(feats, srcName, o, l) {
    var ls = lots(l), byId = {}, have = {}, nos = {}, add = [], outside = 0, had = 0, kinds = { point: 0, line: 0, area: 0 }, inLots = {}, t0 = newTime(l);
    ls.forEach(function (x) { byId[x.lp.toLowerCase()] = x; });
    assets(l).forEach(function (a) { if (a.src) have[a.src] = 1; nos[a.lot] = Math.max(nos[a.lot] || 0, a.no || 0); });
    feats.forEach(function (f, i) {
      var sh = shapeOfFeat(f.geometry); if (!sh) return;
      var p = f.properties || {}, key = srcName + ' #' + (f.id != null ? f.id : p.fid != null ? p.fid : i + 1);
      if (have[key]) { had++; return; }
      var lot = byId[pv(p, /^(lot|lot ?id|lot_id|construction ?lot|dilap(idation)? ?lot)$/i).toLowerCase()] || lotsAt(sh.pt, l)[0];
      if (!lot && sh.geom) (sh.geom.type === 'Polygon' ? sh.geom.coordinates[0] : sh.geom.coordinates).some(function (q2) { lot = lotsAt(q2, l)[0]; return !!lot; });
      if (!lot && o.near) { var best = null; ls.forEach(function (x) { var d = gapTo(sh.pt, x); if (d != null && d <= o.near && (!best || d < best.d)) best = { x: x, d: d }; }); if (best) lot = best.x; }
      if (!lot) { outside++; return; }
      var nm = (o.nameCol ? String(p[o.nameCol] == null ? '' : p[o.nameCol]).trim() : '') || pv(p, /^(name|asset ?(id|name|no)|id|label|point|title)$/i);
      var ty = o.type || guessType(o.typeCol ? p[o.typeCol] : pv(p, /^(type|asset ?type|class|category|kind|feature ?type)$/i)) || guessType(nm) || 'other';
      nos[lot.lp] = (nos[lot.lp] || 0) + 1;
      var a = { k: 'asset', time: t0 + add.length, taken: Date.now(), ty: ty, no: nos[lot.lp], lot: lot.lp, name: nm, lat: sh.pt[1], lon: sh.pt[0], acc: null, by: me(), todo: true, src: key };
      if (sh.geom) a.geom = sh.geom;
      if (!inLot(sh.pt, lot)) a.out = true;
      var lh = pv(p, /^(landholder|land ?owner|owner|occupier)$/i); if (lh) a.lh = lh;
      var nt = pv(p, /^(notes?|comments?|description|desc|remarks?)$/i); if (nt && nt !== nm) a.notes = nt;
      logE(a, 'Imported from ' + key + (sh.geom ? ' as ' + shapeText(sh.geom) : '') + ', to capture');
      add.push(a); kinds[sh.kind]++; inLots[lot.lp] = (inLots[lot.lp] || 0) + 1;
    });
    return { add: add, outside: outside, had: had, kinds: kinds, lots: inLots };
  }
  function csvOfRows(rows) { return rows.map(function (r) { return (r || []).map(function (v) { v = v == null ? '' : String(v); return /[",\n\r]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; }).join(','); }).join('\n'); }
  /** A file → { feats, pending (projected coordinates without a system: re-read with code), warnings }. */
  function readAssetFile(file) {
    var first = /\.xlsx$/i.test(file.name) ? file.arrayBuffer().then(GC.lots.readXlsx).then(function (x) {
      return x.rows(x.names[0]).then(function (rows) { return new File([csvOfRows(rows.filter(function (r) { return r && r.some(function (v) { return v !== '' && v != null; }); }))], file.name.replace(/\.xlsx$/i, '.csv'), { type: 'text/csv' }); });
    }) : Promise.resolve(file);
    return first.then(function (f) { return global.Importers.importFiles([f]); }).then(function (r) {
      var feats = [], warn = [];
      r.vectors.forEach(function (v) { feats = feats.concat((v.geojson && v.geojson.features) || []); warn = warn.concat(v.warnings || []); });
      if (!feats.length && !r.pending.length) throw new Error((r.failures[0] && r.failures[0].error) || 'No features were found in ' + file.name + '.');
      return { feats: feats, pending: r.pending, warnings: warn };
    });
  }
  function importDialog() {
    var srcs = GC.project.layers.filter(function (x) { return x.kind === 'vector' && x.geojson && x.format !== 'Parcels' && x.format !== 'Cadastre' && (x.geojson.features || []).length; });
    GC.modal('<div class="dl"><h2>Import assets</h2><p class="sub">Each feature becomes an asset To capture, in its lot: points as points, lines as lines, polygons as areas. A Lot column naming a lot is used; else the lot it falls in.</p>' +
      '<div class="row-btns"><label class="btn primary" for="dl-ifile">Choose a file…</label><input type="file" id="dl-ifile" accept=".csv,.txt,.xlsx,.kml,.kmz,.geojson,.json,.zip,.gpx" hidden></div>' +
      '<p class="hint">CSV or Excel (Latitude and Longitude, or Easting and Northing columns, plus Name, Type, Lot, Landholder, Notes if you have them), KML or KMZ, GeoJSON, a zipped shapefile, or GPX.</p>' +
      (srcs.length ? '<label class="field">Or a layer of the project<select id="dl-src"><option value="">Choose…</option>' + srcs.map(function (x, i) { return '<option value="' + i + '">' + esc(x.name) + ' (' + x.geojson.features.length + ')</option>'; }).join('') + '</select></label>' : '') +
      '<p class="hint" id="dl-ierr"></p><div class="actions"><button class="btn" data-a="no">Cancel</button></div></div>', function (el) {
      var err = el.querySelector('#dl-ierr');
      el.querySelector('[data-a=no]').onclick = function () { open('assets'); };
      if (!lots(layer(true)).length) { err.textContent = 'Add the lots first (Lots › + Add lots): each asset goes into its lot.'; return; }
      el.querySelector('#dl-ifile').onchange = function (e) {
        var f = e.target.files[0]; e.target.value = ''; if (!f) return;
        GC.busy('Reading ' + f.name + '…');
        readAssetFile(f).then(function (r) { GC.busy(null); importPreview(f.name, r); }, function (x) { GC.busy(null); err.textContent = 'Could not read ' + f.name + ': ' + (x.message || x); });
      };
      var sel = el.querySelector('#dl-src');
      if (sel) sel.onchange = function () { var x = srcs[+sel.value]; if (sel.value !== '' && x) importPreview(x.name, { feats: x.geojson.features, pending: [], warnings: [] }); };
    });
  }
  function importPreview(srcName, r) {
    var l = layer(true), pend = r.pending[0], code = 7856, feats = r.feats;
    var resolve = function () { if (pend) { var v = global.Importers.resolvePending(pend, code).vectors[0]; feats = r.feats.concat(v.geojson.features); } };
    resolve();
    var cols = {}; feats.slice(0, 300).forEach(function (f) { Object.keys(f.properties || {}).forEach(function (k) { cols[k] = 1; }); }); cols = Object.keys(cols);
    var opt = function (list, sel, none) { return '<option value="">' + none + '</option>' + list.map(function (k) { return '<option value="' + esc(k) + '"' + (k === sel ? ' selected' : '') + '>' + esc(k) + '</option>'; }).join(''); };
    var pick = function (re) { return cols.filter(function (k) { return re.test(k.trim()); })[0] || ''; };
    var o = { type: '', typeCol: pick(/^(type|asset ?type|class|category|kind|feature ?type)$/i), nameCol: pick(/^(name|asset ?(id|name|no)|id|label|point|title)$/i), near: 0 };
    GC.modal('<div class="dl"><h2>Import from ' + esc(srcName) + '</h2>' +
      (pend ? '<label class="field">Coordinate system (the file has eastings and northings without one)<select id="dl-icrs">' + pend.suggestions.filter(function (c) { return Geo.CRS[c]; }).map(function (c) { return '<option value="' + c + '"' + (c === code ? ' selected' : '') + '>' + esc(Geo.crsLabel(c)) + '</option>'; }).join('') + '</select></label>' : '') +
      '<label class="field">Type<select id="dl-ity"><option value="">From the Type column or the name (else Other)</option>' + TYPES.map(function (t) { return '<option value="' + t.id + '">All ' + esc(t.n) + '</option>'; }).join('') + '</select></label>' +
      '<div class="dl-icols"><label class="field">Type column<select id="dl-itc">' + opt(cols, o.typeCol, 'None') + '</select></label><label class="field">Name column<select id="dl-inc">' + opt(cols, o.nameCol, 'None') + '</select></label></div>' +
      '<label class="field">Outside every lot<select id="dl-inear"><option value="0">Leave them out</option><option value="100">Put them in the nearest lot within 100 m</option><option value="500">… within 500 m</option><option value="2000">… within 2 km</option></select></label>' +
      '<div class="dl-ipre"></div>' + (r.warnings.length ? '<p class="hint">' + esc(r.warnings.slice(0, 3).join(' ')) + '</p>' : '') +
      '<div class="actions"><button class="btn" data-a="no">Back</button><button class="btn primary" data-a="go">Import</button></div></div>', function (el) {
      var q = function (x) { return el.querySelector(x); }, plan;
      var paint = function () {
        plan = planImport(feats, srcName, o, l);
        var k = plan.kinds, lotsN = Object.keys(plan.lots).length;
        q('.dl-ipre').innerHTML = '<p class="dl-isum"><b>' + plan.add.length + ' asset' + (plan.add.length === 1 ? '' : 's') + '</b> to add' + (plan.add.length ? ': ' + [k.point && k.point + ' point' + (k.point === 1 ? '' : 's'), k.line && k.line + ' line' + (k.line === 1 ? '' : 's'), k.area && k.area + ' area' + (k.area === 1 ? '' : 's')].filter(Boolean).join(', ') + ', in ' + lotsN + ' lot' + (lotsN === 1 ? '' : 's') : '') + '.</p>' +
          (plan.outside ? '<p class="hint warn">' + plan.outside + ' outside every lot' + (o.near ? ' (and further than that from one)' : '') + ': left out.</p>' : '') +
          (plan.had ? '<p class="hint">' + plan.had + ' imported before: left out.</p>' : '') +
          (plan.add.length ? '<table class="gb-data">' + Object.keys(plan.lots).slice(0, 12).map(function (lp) { return '<tr><td>' + esc(lp) + '</td><td>' + plan.lots[lp] + '</td></tr>'; }).join('') + (lotsN > 12 ? '<tr><td>…</td><td>' + (lotsN - 12) + ' more lots</td></tr>' : '') + '</table>' : '');
        q('[data-a=go]').disabled = !plan.add.length;
      };
      q('[data-a=no]').onclick = importDialog;
      if (q('#dl-icrs')) q('#dl-icrs').onchange = function () { code = +q('#dl-icrs').value; resolve(); paint(); };
      q('#dl-ity').onchange = function () { o.type = q('#dl-ity').value; q('#dl-itc').disabled = !!o.type; paint(); };
      q('#dl-itc').onchange = function () { o.typeCol = q('#dl-itc').value; paint(); };
      q('#dl-inc').onchange = function () { o.nameCol = q('#dl-inc').value; paint(); };
      q('#dl-inear').onchange = function () { o.near = +q('#dl-inear').value; paint(); };
      paint();
      q('[data-a=go]').onclick = function () {
        if (!plan.add.length) return;
        l.waypoints = items(l).concat(plan.add); save(l);
        GC.toast('Imported ' + plan.add.length + ' asset' + (plan.add.length === 1 ? '' : 's') + ' To capture' + (plan.outside ? '; ' + plan.outside + ' outside every lot left out' : '') + (plan.had ? '; ' + plan.had + ' imported before' : '') + '.', 'ok', 8000);
        st.view = 'todo'; open('assets');
      };
    });
  }

  // ---------- forms tab ----------
  function formsTab(body) {
    var fs = forms(), used = {};
    items(layer(false)).forEach(function (w) { ['pre', 'post'].forEach(function (k) { if (w[k]) used[w[k].f] = (used[w[k].f] || 0) + 1; }); });
    var miss = 0; ['pre', 'post'].forEach(function (sg) { miss += TYPES.filter(function (t) { return !formFor(t.id, sg) || formFor(t.id, sg).dl.type !== t.id; }).length + (formFor('lot', sg) ? 0 : 1); });
    body.innerHTML = '<div class="in-bar"><button class="btn primary" data-a="new">+ New form</button>' + (miss ? '<button class="btn" data-a="ex">Add starter forms</button>' : '') + '</div>' +
      '<p class="hint">Built like inspection forms; each says what it is used for (the lot, or an asset type) and when (pre-construction or close-out). Changing a form makes a new version: assets already captured keep the version they were filled in on.</p>' +
      (fs.length ? '<div class="list">' + fs.map(function (f, k) {
        return '<div class="in-row"><div class="grow"><b>' + esc(f.name) + '</b><small>' + esc(forLabel(f)) + ' · v' + (f.v || 1) + (used[f.id] ? ' · ' + used[f.id] + ' filled in' : '') + '</small></div>' +
          '<button class="btn" data-e="' + k + '">Edit</button><button class="btn" data-d="' + k + '">Copy</button><button class="btn danger" data-r="' + k + '">Delete</button></div>';
      }).join('') + '</div>' : '<p class="hint">No forms yet: Add starter forms gives one for the lot and one for every asset type, to change to suit.</p>');
    var back = function () { open('forms'); }, qq = function (s) { return body.querySelector(s); };
    qq('[data-a=new]').onclick = function () { GC.insp.edit(null, back, { store: STORE, meta: META, blank: { dl: { type: '', stage: 'pre' } } }); };
    // (a close-out form with a question with id "change" gets the Damaged / Not found rules: comment and photos)
    if (qq('[data-a=ex]')) qq('[data-a=ex]').onclick = function () { var n = addStarters(); GC.toast('Added ' + n + ' starter form' + (n === 1 ? '' : 's') + ': change them to suit.', 'ok'); back(); };
    [].forEach.call(body.querySelectorAll('[data-e]'), function (b) { b.onclick = function () { GC.insp.edit(fs[+b.getAttribute('data-e')], back, { store: STORE, meta: META }); }; });
    [].forEach.call(body.querySelectorAll('[data-d]'), function (b) {
      b.onclick = function () { var f = JSON.parse(JSON.stringify(fs[+b.getAttribute('data-d')])); f.id = global.Ink.uid(); f.name += ' (copy)'; f.v = 1; f.ed = { t: Date.now(), by: me() }; saveForms(forms().concat([f])); GC.insp.edit(f, back, { store: STORE, meta: META }); };
    });
    [].forEach.call(body.querySelectorAll('[data-r]'), function (b) {
      b.onclick = function () {
        var f = fs[+b.getAttribute('data-r')];
        GC.confirm('Delete “' + f.name + '”?', (used[f.id] ? 'The ' + used[f.id] + ' already filled in keep their copy of it. ' : '') + 'This removes the form for the whole team.', 'Delete', true).then(function (ok) {
          if (ok) saveForms(forms().filter(function (x) { return x.id !== f.id; }));
          back();
        });
      };
    });
  }

  // ---------- reports ----------
  function reportsTab(body) {
    var l = layer(false), ls = lots(l);
    body.innerHTML = '<div class="dl-rep"><h3>Excel workbook</h3><p class="hint">Summary (a row per lot), Assets (the database), Comparison (pre-con against close-out; damaged and not found in red), a sheet per form (a row per asset, a column per question), Not recorded pre-con, Failed items, and Addenda.</p>' +
      '<div class="row-btns"><button class="btn primary" data-a="all">Every lot</button><select id="dl-rlot"><option value="">One lot…</option>' + ls.map(function (x) { return '<option>' + esc(x.lp) + '</option>'; }).join('') + '</select></div>' +
      '<h3>Pre-construction report (PDF)</h3><p class="hint">One lot: a cover with the lot map, landholder and who marked it complete; the lot form; then every asset with its location map, answers, addenda, and photos with their time, GPS position, bearing and fingerprint.</p>' +
      '<div class="row-btns"><select id="dl-plot"><option value="">Choose a lot…</option>' + ls.map(function (x) { return '<option>' + esc(x.lp) + '</option>'; }).join('') + '</select></div>' +
      '<h3>Close-out comparison report (PDF)</h3><p class="hint">One lot whose close-out has started: a cover with the counts of each change, the lot map and the comparison table; then every asset with its pre-con and close-out answers side by side, and each pre-con photo beside the close-out photo of the same view.</p>' +
      '<div class="row-btns"><select id="dl-clot"><option value="">Choose a lot…</option>' + ls.filter(function (x) { return x.coStart; }).map(function (x) { return '<option>' + esc(x.lp) + '</option>'; }).join('') + '</select></div>' +
      '<h3>Everything for one lot (zip)</h3><p class="hint">To send to the landholder or the client: the pre-construction report, the comparison report (once close-out has started), the lot’s Excel, every original photo in a folder per asset, Photos.csv (each photo’s time, position, bearing, who took it and its SHA-256 fingerprint) and Assets.csv. A photo’s fingerprint can be checked against its file.</p>' +
      '<div class="row-btns"><select id="dl-zlot"><option value="">Choose a lot…</option>' + ls.map(function (x) { return '<option>' + esc(x.lp) + '</option>'; }).join('') + '</select></div>' +
      '<h3>Progress and registers</h3><p class="hint">The weekly progress report: lots at each status, along the alignment, assets, the last 7 days, and every lot. The lot and asset registers as CSV.</p>' +
      '<div class="row-btns"><button class="btn" data-a="ppdf">Progress report (PDF)</button><button class="btn" data-a="lcsv">Lot register (CSV)</button><button class="btn" data-a="acsv">Asset register (CSV)</button></div></div>';
    body.querySelector('#dl-zlot').onchange = function (e) { var lp = e.target.value; if (lp && GC.dilapReport) GC.dilapReport.zip(lp); e.target.value = ''; };
    body.querySelector('[data-a=ppdf]').onclick = function () { if (GC.dilapReport) GC.dilapReport.progress(); };
    body.querySelector('[data-a=lcsv]').onclick = function () { saveCsv(lotsCsv(null, l), 'Dilapidation lots'); };
    body.querySelector('[data-a=acsv]').onclick = function () { saveCsv(assetsCsv(assets(l), l), 'Dilapidation assets'); };
    body.querySelector('#dl-plot').onchange = function (e) { var lp = e.target.value; if (lp && GC.dilapReport) GC.dilapReport.pdf(lp); e.target.value = ''; };
    body.querySelector('#dl-clot').onchange = function (e) { var lp = e.target.value; if (lp && GC.dilapReport) GC.dilapReport.compare(lp); e.target.value = ''; };
    body.querySelector('[data-a=all]').onclick = function () { xlsx(assets(l), ls); };
    body.querySelector('#dl-rlot').onchange = function (e) { var lp = e.target.value; if (!lp) return; xlsx(assets(l).filter(function (a) { return a.lot === lp; }), ls.filter(function (x) { return x.lp === lp; }), lp); e.target.value = ''; };
  }
  /** keep: resolve { blob, name } instead of saving it (the zip export). */
  function xlsx(list, lotList, one, keep) {
    var X = GC.xlsxBook, lib = GC.insp.lib, l = layer(false);
    if (!X || !global.JSZip) { GC.toast('The Excel writer is not loaded; reload the app.', 'err'); return; }
    lotList = lotList || lots(l).filter(function (x) { return list.some(function (a) { return a.lot === x.lp; }); });
    if (!list.length && !lotList.length) { GC.toast('Nothing to export yet.', 'warn'); return; }
    var ST = X.ST, DX = X.DX, used = {}, sheets = [], made = Date.now();
    var t = function (v, s) { return { v: v == null ? '' : v, s: s || ST.text }; }, n = function (v, s) { return v == null || v === '' ? { v: '', s: s || ST.num } : { v: v, t: 'n', s: s || ST.num }; };
    var dt = function (v) { return v ? n(X.serial(v), ST.dt) : t(''); };
    var mga = function (w) { var z = Geo.utmZone(w.lon), m = Geo.fromWGS84(7800 + z, [w.lon, w.lat]); return [n(z), n(+m[0].toFixed(2)), n(+m[1].toFixed(2))]; };
    var cnd = function (x) { var c = condOf(x); return t(c ? CONDS[c - 1] : ''); };
    var title = (one ? one + ' — ' : '') + 'Dilapidation';
    var head = function (name, note) { return [{ ht: 24, cells: [{ v: name, s: ST.title }] }, { cells: [{ v: note, s: ST.note }] }, { cells: [] }]; };
    var stageCf = function (c) { return { col: c, rules: [{ f: 'OR({c}="Pre-con complete",{c}="Closed out",{c}="Close-out complete")', dx: DX.green }, { f: 'OR({c}="In progress",{c}="Close-out in progress")', dx: DX.amber }, { f: 'OR({c}="To capture",{c}="To close out",{c}="Void")', dx: DX.grey }] }; };
    var chgCf = function (c) { return { col: c, rules: [{ f: 'OR({c}="Damaged",{c}="Not found")', dx: DX.red }, { f: '{c}="No change"', dx: DX.green }] }; };
    var condCf = function (c) { return { col: c, rules: [{ f: 'LEFT({c},1)="1"', dx: DX.red }, { f: 'LEFT({c},1)="2"', dx: DX.amber }, { f: 'OR(LEFT({c},1)="4",LEFT({c},1)="5")', dx: DX.green }] }; };
    var live_ = list.filter(function (a) { return !a.void; });
    // Summary: a row per lot
    sheets.push({ name: X.sheetName('Summary', used), first: true, freeze: 1, pre: head(title + ' — summary', lotList.length + ' lot' + (lotList.length === 1 ? '' : 's') + ', ' + list.length + ' asset' + (list.length === 1 ? '' : 's') + ' · made ' + GC.fmtTime(made) + ' by ' + me()),
      cols: [{ h: 'Lot', w: 13 }, { h: 'Description', w: 30 }, { h: 'Landholders', w: 22 }, { h: 'Contact', w: 20 }, { h: 'KP', w: 22 }, { h: 'Crew', w: 16 }, { h: 'Status', w: 20 }, { h: 'Assets', w: 8 }, { h: 'Captured', w: 9 }, { h: 'Pre-con complete', w: 17 }, { h: 'By', w: 16 },
        { h: 'Close-out started', w: 17 }, { h: 'Closed out', w: 9 }, { h: 'Damaged', w: 9 }, { h: 'Not found', w: 9 }, { h: 'Not recorded pre-con', w: 11 }, { h: 'Close-out complete', w: 17 }, { h: 'By', w: 16 }, { h: 'Access notes', w: 36 }],
      rows: lotList.map(function (x) {
        var as = assetsOf(x, l).filter(function (a) { return !a.void; }), ch = function (v) { return as.filter(function (a) { return chgOf(a) === v; }).length; };
        return [t(x.lp, ST.bold), t(x.name), t(x.lh), t(x.ct), t(x.ch), t(x.crew), t(LOT_ST[lotStage(x, l)].n), n(as.length), n(as.filter(function (a) { return a.pre && a.pre.st === 'done'; }).length), dt(x.preDone && x.preDone.t), t(x.preDone ? x.preDone.by : ''),
          dt(x.coStart && x.coStart.t), x.coStart ? n(as.filter(function (a) { return a.post && a.post.st === 'done'; }).length) : t(''), x.coStart ? n(ch('Damaged')) : t(''), x.coStart ? n(ch('Not found')) : t(''),
          n(as.filter(function (a) { return a.late; }).length || null), dt(x.postDone && x.postDone.t), t(x.postDone ? x.postDone.by : ''), t(x.notes)];
      }), cf: [{ col: 6, rules: [{ f: 'OR({c}="Pre-con complete",{c}="Close-out complete")', dx: DX.green }, { f: 'OR({c}="Pre-con in progress",{c}="Close-out in progress")', dx: DX.amber }, { f: '{c}="Not started"', dx: DX.grey }] },
        { col: 13, rules: [{ f: 'AND(ISNUMBER({c}),{c}>0)', dx: DX.red }] }, { col: 14, rules: [{ f: 'AND(ISNUMBER({c}),{c}>0)', dx: DX.red }] }] });
    // Assets: the database
    sheets.push({ name: X.sheetName('Assets', used), freeze: 1, pre: head('Assets', 'Every asset, as in Dilapidation › Assets. Condition: 1 Very poor … 5 Very good.'),
      cols: [{ h: 'Asset ID', w: 20 }, { h: 'Type', w: 20 }, { h: 'Name', w: 26 }, { h: 'Lot', w: 13 }, { h: 'Landholder', w: 20 }, { h: 'Stage', w: 17 }, { h: 'Condition', w: 14 }, { h: 'Existing damage', w: 36 }, { h: 'Pre-con date', w: 17 }, { h: 'By', w: 16 }, { h: 'Photos', w: 8 },
        { h: 'Condition now', w: 14 }, { h: 'Change', w: 12 }, { h: 'Close-out date', w: 17 }, { h: 'Close-out by', w: 16 },
        { h: 'Latitude', w: 12 }, { h: 'Longitude', w: 12 }, { h: 'GPS ± (m)', w: 9 }, { h: 'MGA zone', w: 9 }, { h: 'Easting', w: 12 }, { h: 'Northing', w: 12 }, { h: 'Notes', w: 36 }],
      rows: list.map(function (a) {
        var lot = lotOf(a, l), x = a.pre, y = a.post, dmg = x && x.a ? x.a.damage || '' : '';
        return [t(code(a, l), ST.bold), t(typeOf(a.ty).n), t(a.name), t(a.lot), t(lhOf(a, lot)), t(A_ST[aStage(a, lot)]), cnd(x), t(dmg), dt(x && (x.t1 || x.t0)), t(x ? x.by : ''), n(photoCount(x) + photoCount(y) || (x || y ? 0 : null)),
          cnd(y), t(chgOf(a)), dt(y && (y.t1 || y.t0)), t(y ? y.by : ''), n(a.lat), n(a.lon), n(a.acc)].concat(mga(a), [t((a.late ? 'Not recorded pre-construction: ' + a.late.why + '. ' : '') + (a.out ? 'Outside the lot boundary. ' : '') + (a.void ? 'Void: ' + a.void.why + '. ' : '') + (a.notes || ''))]);
      }), cf: [stageCf(5), condCf(6), condCf(11), chgCf(12)] });
    // Comparison: pre-con against close-out, an asset a row (lots whose close-out has started, and assets closed out)
    var cmp = live_.filter(function (a) { var lot = lotOf(a, l); return a.post || (lot && lot.coStart); });
    if (cmp.length) sheets.push({ name: X.sheetName('Comparison', used), freeze: 1, pre: head('Comparison', 'Each asset at pre-con and at close-out. Damaged and Not found are in red.'),
      cols: [{ h: 'Asset ID', w: 20 }, { h: 'Type', w: 20 }, { h: 'Name', w: 24 }, { h: 'Lot', w: 13 }, { h: 'Pre-con condition', w: 14 }, { h: 'Existing damage', w: 32 }, { h: 'Pre-con date', w: 17 }, { h: 'Pre-con photos', w: 9 },
        { h: 'Close-out condition', w: 14 }, { h: 'Change', w: 12 }, { h: 'What changed', w: 40 }, { h: 'Close-out date', w: 17 }, { h: 'By', w: 16 }, { h: 'Close-out photos', w: 9 }, { h: 'Close-out', w: 14 }],
      rows: cmp.map(function (a) {
        var x = a.pre, y = a.post;
        return [t(code(a, l), ST.bold), t(typeOf(a.ty).n), t(a.name), t(a.lot), a.late ? t('Not recorded pre-con') : cnd(x), t(x && x.a ? x.a.damage || '' : ''), dt(x && (x.t1 || x.t0)), n(x ? photoCount(x) : null),
          cnd(y), t(chgOf(a)), t(y ? [y.c.change, y.a.note].filter(Boolean).join('\n') : ''), dt(y && (y.t1 || y.t0)), t(y ? y.by : ''), n(y ? photoCount(y) : null), t(!y ? 'To close out' : y.st === 'done' ? 'Complete' : 'Draft')];
      }), cf: [{ col: 0, rules: [{ f: 'OR($J{r}="Damaged",$J{r}="Not found")', dx: DX.red }] }, condCf(4), condCf(8), chgCf(9), { col: 10, rules: [{ f: 'OR($J{r}="Damaged",$J{r}="Not found")', dx: DX.red }] },
        { col: 14, rules: [{ f: '{c}="Complete"', dx: DX.green }, { f: '{c}="Draft"', dx: DX.amber }, { f: '{c}="To close out"', dx: DX.grey }] }] });
    // a sheet per form: lots' forms, then assets' forms; pre-con, then close-out
    var byForm = {}, order = [];
    ['pre', 'post'].forEach(function (sg) {
      lotList.map(function (x) { return { w: x, x: x[sg], sg: sg }; }).concat(list.map(function (a) { return { w: a, x: a[sg], sg: sg }; })).forEach(function (r) {
        if (!r.x) return; if (!byForm[r.x.f]) { byForm[r.x.f] = []; order.push(r.x.f); } byForm[r.x.f].push(r);
      });
    });
    var fails = [];
    order.forEach(function (fid) {
      var rs = byForm[fid], cur = formById(fid), qs = [], seen = {};
      var addQ = function (it) { if (it.t !== 'head' && it.t !== 'sig' && !seen[it.id]) { seen[it.id] = 1; qs.push(it); } };
      (cur ? cur.items : []).forEach(addQ); rs.forEach(function (r) { r.x.items.forEach(addQ); });
      var isLot = rs[0].w.k === 'lot', sg = rs[0].sg;
      var base = isLot ? [{ h: 'Lot', w: 13 }, { h: 'Landholders', w: 20 }] : [{ h: 'Asset ID', w: 20 }, { h: 'Name', w: 24 }, { h: 'Lot', w: 13 }];
      base = base.concat([{ h: 'Status', w: 11 }, { h: 'Date', w: 17 }, { h: 'Inspector', w: 16 }]);
      var qcols = qs.map(function (it) { var h = it.q + (it.unit ? ' (' + it.unit + ')' : '') + (it.t === 'photo' ? ' (photos)' : ''); return { h: h, w: Math.min(34, Math.max(12, Math.round(h.length * 0.6) + 4)) }; });
      var sh = { name: X.sheetName(rs[0].x.fn, used), freeze: isLot ? 1 : 2, headHt: 48, pre: head(rs[0].x.fn, (sg === 'post' ? 'Close-out. ' : 'Pre-construction. ') + 'One row per ' + (isLot ? 'lot' : 'asset') + ', one column per question. Photos: the number taken.'),
        cols: base.concat(qcols, [{ h: 'Comments', w: 44 }, { h: 'Addenda', w: 50 }, { h: 'Photos', w: 8 }, { h: 'Latitude', w: 12 }, { h: 'Longitude', w: 12 }]),
        rows: rs.map(function (r) {
          var x = r.x, w = r.w, mine = {}; x.items.forEach(function (it) { mine[it.id] = it; });
          var cm = x.items.filter(function (it) { return x.c[it.id]; }).map(function (it) { return it.q + ': ' + x.c[it.id]; }).join('\n');
          var lead = isLot ? [t(w.lp, ST.bold), t(w.lh)] : [t(code(w, l), ST.bold), t(w.name), t(w.lot)];
          lib.tally(x).failed.forEach(function (it) { fails.push({ w: w, x: x, it: it, sg: sg }); });
          return lead.concat([t(x.st === 'done' ? 'Complete' : 'Draft'), dt(x.t1 || x.t0), t(x.by)], qs.map(function (it) {
            if (!mine[it.id] || !lib.answered(it, x)) return t('');
            var v = x.a[it.id];
            if (it.t === 'num') { var f = parseFloat(v); return isFinite(f) ? n(f) : t(String(v)); }
            if (it.t === 'photo') return n((x.p[it.id] || []).length);
            return t(lib.answerText(it, x));
          }), [t(cm), t(addsFor(w, null, sg).map(addLine).join('\n')), n(photoCount(x)), n(w.lat), n(w.lon)]);
        }) };
      sh.cf = [{ col: base.length - 3, rules: [{ f: '{c}="Draft"', dx: DX.amber }, { f: '{c}="Complete"', dx: DX.green }] }];
      qs.forEach(function (it, k) { if (it.id === 'change' || (it.t === 'choice' && (it.opts || []).some(function (o) { return /^!/.test(o); }))) {
        var bad = (it.opts || []).filter(function (o) { return /^!/.test(o); }).map(function (o) { return '{c}="' + lib.optLabel(o).replace(/"/g, '""') + '"'; });
        if (bad.length) sh.cf.push({ col: base.length + k, rules: [{ f: bad.length > 1 ? 'OR(' + bad.join(',') + ')' : bad[0], dx: DX.red }] });
      } });
      sheets.push(sh);
    });
    // assets first recorded at close-out
    var late = list.filter(function (a) { return a.late; });
    if (late.length) sheets.push({ name: X.sheetName('Not recorded pre-con', used), freeze: 1, pre: head('Not recorded pre-construction', 'Assets first recorded at close-out, with why they were not recorded at pre-con.'),
      cols: [{ h: 'Asset ID', w: 20 }, { h: 'Type', w: 20 }, { h: 'Name', w: 24 }, { h: 'Lot', w: 13 }, { h: 'Why not recorded at pre-con', w: 44 }, { h: 'Recorded', w: 17 }, { h: 'By', w: 16 }, { h: 'Condition now', w: 14 }, { h: 'Change', w: 12 }, { h: 'Comments', w: 40 }, { h: 'Photos', w: 8 }, { h: 'Latitude', w: 12 }, { h: 'Longitude', w: 12 }],
      rows: late.map(function (a) { var y = a.post; return [t(code(a, l), ST.bold), t(typeOf(a.ty).n), t(a.name), t(a.lot), t(a.late.why), dt(a.late.t), t(a.late.by), cnd(y), t(chgOf(a)), t(y ? [y.c.change, y.a.note].filter(Boolean).join('\n') : ''), n(photoCount(y)), n(a.lat), n(a.lon)]; }),
      cf: [chgCf(8)] });
    // every failed item, pre-con and close-out
    if (fails.length) sheets.push({ name: X.sheetName('Failed items', used), freeze: 1, pre: head('Failed items', 'Every answer that fails its question’s rule, at pre-con and at close-out.'),
      cols: [{ h: 'Record', w: 20 }, { h: 'Lot', w: 13 }, { h: 'Stage', w: 11 }, { h: 'Form', w: 28 }, { h: 'Question', w: 32 }, { h: 'Answer', w: 18 }, { h: 'Comment', w: 44 }, { h: 'Photos', w: 8 }, { h: 'Date', w: 17 }, { h: 'By', w: 16 }],
      rows: fails.map(function (r) { var isLot = r.w.k === 'lot', x = r.x; return [t(isLot ? r.w.lp : code(r.w, l), ST.bold), t(isLot ? r.w.lp : r.w.lot), t(STAGE_N[r.sg]), t(x.fn), t(r.it.q), t(lib.answerText(r.it, x)), t(x.c[r.it.id] || ''), n((x.p[r.it.id] || []).length), dt(x.t1 || x.t0), t(x.by)]; }),
      cf: [{ col: 5, rules: [{ f: 'LEN({c})>0', dx: DX.red }] }] });
    // every addendum
    var adds = [];
    lotList.concat(list).forEach(function (w) { addsFor(w).forEach(function (e) { adds.push({ w: w, e: e }); }); });
    if (adds.length) sheets.push({ name: X.sheetName('Addenda', used), freeze: 1, pre: head('Addenda', 'Corrections made after a lot was locked. The record keeps what was captured; each addendum is beside it.'),
      cols: [{ h: 'Record', w: 20 }, { h: 'Lot', w: 13 }, { h: 'Stage', w: 11 }, { h: 'Date', w: 17 }, { h: 'By', w: 16 }, { h: 'Corrects', w: 28 }, { h: 'Recorded', w: 28 }, { h: 'Correction', w: 28 }, { h: 'Why', w: 44 }, { h: 'Photos', w: 8 }],
      rows: adds.map(function (r) { var e = r.e, isLot = r.w.k === 'lot'; return [t(isLot ? r.w.lp : code(r.w, l), ST.bold), t(isLot ? r.w.lp : r.w.lot), t(STAGE_N[e.stage || 'pre']), dt(e.t), t(e.by), t(e.qn), t(e.was), t(e.now), t(e.why), n((e.ph || []).length)]; }) });
    return X.book(sheets, { title: (one ? one + ' – ' : '') + 'Dilapidation Register', t: made }).then(function (b) { var nm = (title + ' ' + new Date(made).toISOString().slice(0, 10)).replace(/[\\/:*?"<>|]+/g, ' ') + '.xlsx'; if (keep) return { blob: b, name: nm }; GC.saveBlob(b, nm); });
  }

  // ---------- progress, and the registers as CSV ----------
  /** A chainage as metres ('CH 1+200' → 1200; the first one of a range), or null. */
  function chNum(ch) {
    var m = /(\d+)\s*\+\s*(\d+(?:\.\d+)?)/.exec(String(ch || '')); if (m) return +m[1] * 1000 + +m[2];
    var n = parseFloat(String(ch || '').replace(/[^\d.]/g, '')); return isFinite(n) ? n : null;
  }
  /** Lots by pipeline (the pipelines, then the facilities), then KP. */
  function byChainage(ls) {
    var kpOf = function (x) { return typeof x.kp0 === 'number' ? x.kp0 * 1000 : chNum(x.ch); }, line = {};
    ls.forEach(function (x) { if (typeof x.kp0 === 'number') line[x.pipe || ''] = 1; }); // pipelines (with KPs) before facilities
    return ls.slice().sort(function (a, b) { var p = kpOf(a), q2 = kpOf(b); return (line[b.pipe || ''] || 0) - (line[a.pipe || ''] || 0) || String(a.pipe || '~').localeCompare(String(b.pipe || '~')) || (p == null) - (q2 == null) || (p || 0) - (q2 || 0) || a.lp.localeCompare(b.lp); });
  }
  /** Lots grouped by pipeline (in order): [{ pipe, name, lots, from, to }] with the KP text at each end. */
  function byPipe(ls) {
    var out = [], cur = null;
    byChainage(ls).forEach(function (x) {
      var p = x.pipe || '';
      if (!cur || cur.pipe !== p) { cur = { pipe: p, name: p && GC.lots ? GC.lots.lib.pipeName(p) : '', lots: [] }; out.push(cur); }
      cur.lots.push(x);
    });
    out.forEach(function (g) {
      var k = g.lots.filter(function (x) { return typeof x.kp0 === 'number'; });
      if (k.length && GC.lots) { var b = GC.lots.get(k[k.length - 1].lp); g.from = 'KP ' + k[0].kp0.toFixed(3); g.to = 'KP ' + (b && typeof b.kp1 === 'number' ? b.kp1 : k[k.length - 1].kp0).toFixed(3); }
    });
    return out;
  }
  /** The counts for the progress view and the weekly report: lots at each status, assets, and the last 7 days. */
  function progressOf(l, now) {
    now = now || Date.now();
    var ls = byChainage(lots(l)), as = assets(l).filter(function (a) { return !a.void; }), wk = now - 7 * 864e5, by = {}, stage = {};
    Object.keys(LOT_ST).forEach(function (k) { by[k] = 0; });
    ls.forEach(function (x) { var s = lotStage(x, l); stage[x.lp] = s; by[s]++; });
    var ch = function (v) { return as.filter(function (a) { return chgOf(a) === v; }).length; };
    var doneIn = function (x) { return x && x.st === 'done' && (x.t1 || 0) >= wk; };
    return { lots: ls, n: ls.length, by: by, stage: stage, pct: function (k) { return ls.length ? Math.round(100 * by[k] / ls.length) : 0; }, from: now,
      assets: as.length, captured: as.filter(function (a) { return a.pre && a.pre.st === 'done'; }).length, closed: as.filter(function (a) { return a.post && a.post.st === 'done'; }).length,
      damaged: ch('Damaged'), notFound: ch('Not found'), late: as.filter(function (a) { return a.late; }).length,
      week: { pre: ls.filter(function (x) { return x.preDone && x.preDone.t >= wk; }), post: ls.filter(function (x) { return x.postDone && x.postDone.t >= wk; }), started: ls.filter(function (x) { return x.coStart && x.coStart.t >= wk; }),
        captured: as.filter(function (a) { return doneIn(a.pre); }).length, closed: as.filter(function (a) { return doneIn(a.post); }).length } };
  }
  function csvText(rows) {
    var q4 = function (v) { v = v == null ? '' : String(v); return /[",\r\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; };
    return '\ufeff' + rows.map(function (r) { return r.map(q4).join(','); }).join('\r\n') + '\r\n'; // the mark tells Excel it is UTF-8
  }
  function when(t) { if (!t) return ''; var d = new Date(t); return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()) + ' ' + pad(d.getHours()) + ':' + pad(d.getMinutes()); }
  /** The dilapidation lots as CSV: a row per lot, by pipeline and KP. */
  function lotsCsv(ls, l) {
    l = l || layer(false);
    return csvText([['Lot', 'Description', 'Landholders', 'Contact', 'KP', 'Crew', 'Status', 'Assets', 'Captured', 'Pre-con complete', 'By', 'Close-out started', 'Closed out', 'Damaged', 'Not found', 'Not recorded pre-con', 'Close-out complete', 'By', 'Access notes']]
      .concat(byChainage(ls || lots(l)).map(function (x) {
        var as = assetsOf(x, l).filter(function (a) { return !a.void; }), ch = function (v) { return as.filter(function (a) { return chgOf(a) === v; }).length; };
        return [x.lp, x.name, x.lh, x.ct, x.ch, x.crew, LOT_ST[lotStage(x, l)].n, as.length, as.filter(function (a) { return a.pre && a.pre.st === 'done'; }).length, when(x.preDone && x.preDone.t), x.preDone ? x.preDone.by : '',
          when(x.coStart && x.coStart.t), x.coStart ? as.filter(function (a) { return a.post && a.post.st === 'done'; }).length : '', x.coStart ? ch('Damaged') : '', x.coStart ? ch('Not found') : '', as.filter(function (a) { return a.late; }).length || '',
          when(x.postDone && x.postDone.t), x.postDone ? x.postDone.by : '', x.notes];
      })));
  }
  /** The asset register as CSV: a row per asset. */
  function assetsCsv(list, l) {
    l = l || layer(false);
    return csvText([['Asset ID', 'Type', 'Name', 'Lot', 'Landholder', 'Stage', 'Pre-con condition', 'Existing damage', 'Pre-con date', 'By', 'Condition now', 'Change', 'What changed', 'Close-out date', 'By', 'Photos', 'Latitude', 'Longitude', 'GPS accuracy (m)', 'Not recorded pre-con', 'Void', 'Notes']]
      .concat(list.map(function (a) {
        var lot = lotOf(a, l), x = a.pre, y = a.post, c1 = condOf(x), c2 = condOf(y);
        return [code(a, l), typeOf(a.ty).n, a.name, a.lot, lhOf(a, lot), A_ST[aStage(a, lot)], c1 ? CONDS[c1 - 1] : '', x && x.a ? x.a.damage : '', when(x && (x.t1 || x.t0)), x ? x.by : '',
          c2 ? CONDS[c2 - 1] : '', chgOf(a), y && y.c ? y.c.change : '', when(y && (y.t1 || y.t0)), y ? y.by : '', photoCount(x) + photoCount(y), a.lat, a.lon, a.acc, a.late ? a.late.why : '', a.void ? a.void.why : '', a.notes];
      })));
  }
  function saveCsv(text, name) { GC.saveBlob(new Blob([text], { type: 'text/csv;charset=utf-8' }), (name + ' ' + new Date().toISOString().slice(0, 10)).replace(/[\\/:*?"<>|]+/g, ' ') + '.csv'); }
  function progressTab(body) {
    var l = layer(false), P = progressOf(l), keys = Object.keys(LOT_ST);
    var tile = function (num, lab, sub, col) { return '<div class="dl-tile"' + (col ? ' style="--c:' + col + '"' : '') + '><b>' + num + '</b><span>' + esc(lab) + '</span>' + (sub != null ? '<small>' + esc(sub) + '</small>' : '') + '</div>'; };
    var names = function (ls) { return ls.map(function (x) { return x.lp; }).join(', '); }, W = P.week;
    body.innerHTML = '<div class="dl-prog">' + (P.n ? '' : '<p class="hint">No lots yet: Lots › + Add lots.</p>') +
      '<div class="dl-tiles">' + tile(P.n, 'Lots') + keys.map(function (k) { return tile(P.by[k], LOT_ST[k].n, P.pct(k) + '%', LOT_ST[k].c); }).join('') + '</div>' +
      (P.n ? '<div class="dl-bar">' + keys.filter(function (k) { return P.by[k]; }).map(function (k) { return '<span style="flex:' + P.by[k] + ';--c:' + LOT_ST[k].c + '" title="' + esc(LOT_ST[k].n + ': ' + P.by[k]) + '"></span>'; }).join('') + '</div>' : '') +
      '<h3>Along the alignment</h3><p class="hint">Each pipeline’s lots in KP order, coloured by their status. Tap one to open it.</p>' +
      byPipe(P.lots).map(function (g) {
        return (g.pipe ? '<div class="dl-pipe"><b>' + esc(g.pipe) + '</b>' + (g.name ? ' ' + esc(g.name) : '') + '</div>' : '') +
          '<div class="dl-strip">' + g.lots.map(function (x) { var s = P.stage[x.lp]; return '<button data-lp="' + esc(x.lp) + '" style="--c:' + LOT_ST[s].c + '" title="' + esc(x.lp + (x.ch ? ' · ' + x.ch : '') + ' · ' + LOT_ST[s].n) + '"></button>'; }).join('') + '</div>' +
          (g.from ? '<div class="dl-ends"><span>' + esc(g.from) + '</span><span>' + esc(g.to) + '</span></div>' : '');
      }).join('') +
      '<h3>Assets</h3><div class="dl-tiles">' + tile(P.assets, 'Assets') + tile(P.captured, 'Captured pre-con') + tile(P.closed, 'Closed out') + tile(P.damaged, 'Damaged', null, P.damaged ? '#d93025' : null) + tile(P.notFound, 'Not found', null, P.notFound ? '#d93025' : null) + tile(P.late, 'Not recorded pre-con') + '</div>' +
      '<h3>In the last 7 days</h3><ul class="dl-week"><li><b>' + W.pre.length + '</b> lot' + (W.pre.length === 1 ? '' : 's') + ' pre-con complete' + (W.pre.length ? ': ' + esc(names(W.pre)) : '') + '</li>' +
      '<li><b>' + W.started.length + '</b> close-out' + (W.started.length === 1 ? '' : 's') + ' started' + (W.started.length ? ': ' + esc(names(W.started)) : '') + '</li>' +
      '<li><b>' + W.post.length + '</b> lot' + (W.post.length === 1 ? '' : 's') + ' close-out complete' + (W.post.length ? ': ' + esc(names(W.post)) : '') + '</li>' +
      '<li><b>' + W.captured + '</b> asset' + (W.captured === 1 ? '' : 's') + ' captured, <b>' + W.closed + '</b> closed out</li></ul>' +
      '<div class="row-btns"><button class="btn primary" data-a="ppdf">Progress report (PDF)</button><button class="btn" data-a="lcsv">Lot register (CSV)</button><button class="btn" data-a="acsv">Asset register (CSV)</button></div></div>';
    [].forEach.call(body.querySelectorAll('.dl-strip [data-lp]'), function (b) { b.onclick = function () { var x = lots(l).filter(function (y) { return y.lp === b.getAttribute('data-lp'); })[0]; if (x) lotScreen(x); }; });
    body.querySelector('[data-a=ppdf]').onclick = function () { if (GC.dilapReport) GC.dilapReport.progress(); };
    body.querySelector('[data-a=lcsv]').onclick = function () { saveCsv(lotsCsv(null, l), 'Dilapidation lots'); };
    body.querySelector('[data-a=acsv]').onclick = function () { saveCsv(assetsCsv(assets(l), l), 'Dilapidation assets'); };
  }

  // ---------- on the map ----------
  function render(l, v) {
    var as = assets(l), lotStageBy = {};
    stored(l).forEach(function (lot) {
      var s = lotStage(lot, l), c = LOT_ST[s].c, flip = function (q2) { return [q2[1], q2[0]]; };
      lotStageBy[lot.lp] = s;
      rings(lot.geom).forEach(function (poly) {
        var shp = L.polygon(poly.map(function (r) { return r.map(flip); }), { pane: v.pn, renderer: v.renderer, gcl: l.id, color: c, weight: 2.5, fillColor: c, fillOpacity: 0.1, dashArray: s === 'none' ? '6 5' : null, interactive: false });
        v.group.addLayer(shp); // not tappable inside: the pipes and features under a lot stay tappable
      });
      // the lot's badge at its centre: tap it for the lot
      var w = Math.round(14 + lot.lp.length * 7.2);
      var badge = L.marker([lot.lat, lot.lon], { pane: v.pn, interactive: false, keyboard: false, gcl: l.id,
        icon: L.divIcon({ className: 'dl-lotpin', iconSize: [w, 22], iconAnchor: [w / 2, 11], html: '<span style="--c:' + c + '">' + esc(lot.lp) + '</span>' }) });
      badge._gcWp = lot; v.group.addLayer(badge);
    });
    as.forEach(function (a) {
      var s = aStage(a, lotOf(a, l)), t = typeOf(a.ty), col = { void: '#9aa0a6', todo: '#ffffff', lock: '#1e63d6', cap: '#2e9e44', ptodo: '#1e63d6', pdraft: '#8e24aa', closed: '#2e9e44', postl: '#2e9e44' }[s] || '#f29900', bad = isBad(a) && !a.void;
      if (a.geom) {
        var flip = function (q2) { return [q2[1], q2[0]]; };
        var shp = a.geom.type === 'Polygon' ? L.polygon(a.geom.coordinates[0].map(flip), { pane: v.pn, renderer: v.renderer, gcl: l.id, color: '#6d4c41', weight: 3, fillColor: '#6d4c41', fillOpacity: 0.15, interactive: false })
          : L.polyline(a.geom.coordinates.map(flip), { pane: v.pn, renderer: v.renderer, gcl: l.id, color: '#6d4c41', weight: 4, interactive: false });
        shp._gcWp = a; v.group.addLayer(shp);
      }
      var ic = L.divIcon({ className: 'dl-pin', iconSize: [24, 24], iconAnchor: [12, 12], html: '<span style="--c:' + col + '"' + (s === 'todo' || bad ? ' class="' + (s === 'todo' ? 'todo' : 'bad') + '"' : '') + '>' + esc(t.s) + '</span>' });
      var m = L.marker([a.lat, a.lon], { pane: v.pn, icon: ic, interactive: false, keyboard: false, gcV: true, gcDot: col, gcR: v.renderer, gcl: l.id });
      m._gcWp = a; v.group.addLayer(m);
      if (map.getZoom() >= 17) v.labels.push({ ll: L.latLng(a.lat, a.lon), text: code(a, l).replace(/^.*-A/, 'A') + (a.name ? ' ' + a.name : ''), kind: 'right', box: true, dx: 14, dy: 0 });
    });
  }
  /** Draws the layer onto a canvas (map sketches, the PDF report's maps, plan sheets: js/maprender.js). px(lat, lon) → [x, y]. */
  function paint(x, px, k, l) {
    var path = function (ring) { ring.forEach(function (q2, i) { var p = px(q2[1], q2[0]); if (i) x.lineTo(p[0], p[1]); else x.moveTo(p[0], p[1]); }); };
    var label = function (t, p, col, size) { x.font = '700 ' + Math.round(size * k) + 'px Helvetica, Arial, sans-serif'; x.textAlign = 'center'; x.textBaseline = 'middle'; x.lineWidth = 3 * k; x.strokeStyle = 'rgba(255,255,255,.92)'; x.strokeText(t, p[0], p[1]); x.fillStyle = col; x.fillText(t, p[0], p[1]); };
    stored(l).forEach(function (lot) {
      var c = LOT_ST[lotStage(lot, l)].c;
      x.save(); x.beginPath(); rings(lot.geom).forEach(function (poly) { poly.forEach(function (r) { path(r); x.closePath(); }); });
      x.globalAlpha = 0.08; x.fillStyle = c; x.fill('evenodd'); x.globalAlpha = 1; x.lineWidth = 2.5 * k; x.strokeStyle = c; x.stroke(); x.restore();
      x.save(); label(lot.lp, px(lot.lat, lot.lon), '#202124', 12); x.restore();
    });
    assets(l).forEach(function (a) {
      if (a.void) return;
      x.save();
      if (a.geom) { x.beginPath(); if (a.geom.type === 'Polygon') { path(a.geom.coordinates[0]); x.closePath(); x.globalAlpha = 0.18; x.fillStyle = '#6d4c41'; x.fill(); x.globalAlpha = 1; } else path(a.geom.coordinates); x.lineWidth = 3.5 * k; x.strokeStyle = '#6d4c41'; x.stroke(); }
      var p = px(a.lat, a.lon), r = 8 * k;
      if (isBad(a)) { x.beginPath(); x.arc(p[0], p[1], r * 1.75, 0, Math.PI * 2); x.lineWidth = 3 * k; x.strokeStyle = '#d93025'; x.stroke(); }
      x.fillStyle = '#6d4c41'; x.strokeStyle = '#fff'; x.lineWidth = 2 * k; x.beginPath(); x.rect(p[0] - r, p[1] - r, 2 * r, 2 * r); x.fill(); x.stroke();
      x.fillStyle = '#fff'; x.font = '700 ' + Math.round(9 * k) + 'px Helvetica, Arial, sans-serif'; x.textAlign = 'center'; x.textBaseline = 'middle'; x.fillText(typeOf(a.ty).s, p[0], p[1] + 0.5 * k);
      x.restore();
    });
  }
  /** Every photo of a record for the map card: the close-out first (the latest), then the pre-con, each view in turn. */
  function cardPhotos(w) {
    var out = [];
    [w.post, w.pre].forEach(function (x) { if (x && x.p) Object.keys(x.p).forEach(function (k) { (x.p[k] || []).forEach(function (r) { if (r && r.id) out.push(r); }); }); });
    return out.length ? { refs: out } : null;
  }
  /** A tap on a lot or an asset on the map. */
  function inspect(l, w) {
    if (w.k === 'lot') {
      var d = document.createElement('div'), s = lotStage(w, l), as = assetsOf(w, l).filter(function (a) { return !a.void; });
      d.innerHTML = '<p>' + chip(s) + '</p><table class="gb-data">' + (w.name ? '<tr><td>Lot</td><td>' + esc(w.name) + '</td></tr>' : '') + '<tr><td>Landholders</td><td>' + esc(w.lh || '—') + '</td></tr><tr><td>Assets</td><td>' + as.length + '</td></tr>' + (w.ch ? '<tr><td>KP</td><td>' + esc(w.ch) + '</td></tr>' : '') + '</table><div class="row-btns"><button class="btn primary">Open the lot</button></div>';
      d.querySelector('button').onclick = function () { GC.closeInspector(); lotScreen(w); };
      GC.card.open({ ll: L.latLng(w.lat, w.lon), title: w.lp, sub: 'Dilapidation · lot', body: d, photos: cardPhotos(w), target: w.geom, at: [w.lon, w.lat], zoom: L.geoJSON(w.geom).getBounds() });
      return;
    }
    var e = document.createElement('div'), lot = lotOf(w, l), st2 = aStage(w, lot);
    e.innerHTML = '<p>' + aChip(st2) + '</p><table class="gb-data"><tr><td>Type</td><td>' + esc(typeOf(w.ty).n) + '</td></tr>' + (w.name ? '<tr><td>Name</td><td>' + esc(w.name) + '</td></tr>' : '') + '<tr><td>Lot</td><td>' + esc(w.lot) + (lot && lot.lh ? ' · ' + esc(lot.lh) : '') + '</td></tr>' +
      (condOf(w.pre) ? '<tr><td>' + (w.post ? 'Pre-con condition' : 'Condition') + '</td><td>' + esc(CONDS[condOf(w.pre) - 1]) + '</td></tr>' : '') +
      (chgOf(w) ? '<tr><td>Close-out</td><td' + (isBad(w) ? ' class="bad"' : '') + '>' + esc(chgOf(w)) + (condOf(w.post) ? ' · ' + esc(CONDS[condOf(w.post) - 1]) : '') + '</td></tr>' : '') + (w.late ? '<tr><td>Pre-con</td><td>Not recorded pre-construction</td></tr>' : '') + '</table><div class="row-btns"><button class="btn primary">Open the asset</button></div>';
    e.querySelector('button').onclick = function () { GC.closeInspector(); assetScreen(w, lot ? function () { lotScreen(lot); } : null); };
    GC.card.open({ ll: L.latLng(w.lat, w.lon), title: code(w, l), sub: 'Dilapidation · ' + typeOf(w.ty).n, body: e, photos: cardPhotos(w), onPhoto: function () { GC.closeInspector(); if (canEdit(w)) quickForm(w); else assetScreen(w); }, target: w.geom || { type: 'Point', coordinates: [w.lon, w.lat] }, at: [w.lon, w.lat] });
  }
  function describe(l) { var n = lots(l).length, m = assets(l).length; return n + ' lot' + (n === 1 ? '' : 's') + ' · ' + m + ' asset' + (m === 1 ? '' : 's'); }

  // ---------- wiring ----------
  var btn = $('btn-dilap'); if (btn) btn.onclick = function () { if (GC.ui) GC.ui.close(); open(); };
  apply();
  GC.dilap = { lib: { TYPES: TYPES, LOT_ST: LOT_ST, A_ST: A_ST, CONDS: CONDS, typeOf: typeOf, code: code, condOf: condOf, photoCount: photoCount, lotStage: lotStage, aStage: aStage, lots: lots, stored: stored, assets: assets, assetsOf: assetsOf, lotOf: lotOf, rings: rings, sealCheck: sealCheck, addsFor: addsFor, addLine: addLine, me: me, forms: forms, chgOf: chgOf, isBad: isBad, CHANGES: CHANGES, STAGE_N: STAGE_N, progressOf: progressOf, byPipe: byPipe, byChainage: byChainage, byPipe: byPipe, lhOf: lhOf, inLot: inLot, chNum: chNum, csvText: csvText, lotsCsv: lotsCsv, assetsCsv: assetsCsv, when: when },
    xlsx: xlsx,
    paint: paint, on: on, apply: apply, open: open, quick: quick, quickForm: quickForm, layer: layer, render: render, inspect: inspect, describe: describe, lotScreen: lotScreen, assetScreen: assetScreen,
    _test: { fillPost: fillPost, markPostDone: markPostDone, startCloseout: startCloseout, postStarters: postStarters, chgOf: chgOf, isBad: isBad, addLots: addLots, syncReg: syncReg, lotsAt: function (pt) { return lotsAt(pt, layer(false)); }, starters: starters, addStarters: addStarters, newAsset: newAsset, markDone: markDone, code: code, condOf: condOf, lotStage: lotStage, aStage: aStage, lots: lots, stored: stored, assets: assets, inside: inside, xlsx: xlsx, rowsOf: rowsOf, fillPre: fillPre, addendum: addendum, seal: seal, sealCheck: sealCheck } };
})(window);
