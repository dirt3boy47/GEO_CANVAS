/* GeoCanvas web — Dilapidation survey: the condition of every asset on every lot, recorded before construction.
   Its own section (Settings › Dilapidation; Dilapidation in the top bar), with its own layer in the team workspace:
   • Lots: the lots the construction corridor crosses (from a "Parcels along …" layer, or tapped on the map), each with
     its landholder, contact and access notes, a lot-level pre-construction form, and a status (Not started, Pre-con in
     progress, Pre-con complete). Marking a lot's pre-con Complete locks its record: answers and photos become read-only.
   • Assets: captured on site at the GPS position (a line or area can be drawn for fences, tracks, dams, crops), put in the
     lot they fall inside, with the pre-construction form for their type (condition 1–5, existing damage, required
     photos taken with the camera; every photo is fingerprinted, see js/photos.js). Existing asset lists import from a
     layer as assets To capture.
   • The active asset database: every asset of every lot in one table (search, filters, sort, views), always current.
   • Forms: built with the inspection form builder (js/inspect.js), tagged with what they are for (a lot or an asset
     type); starter forms for every type.
   • Excel: Summary, Lots, Assets and a sheet per form (a row per asset, a column per question).
   Data: a waypoints layer (dilap: true, id "dilapidation") so it syncs item by item like photo points: lots (k: 'lot',
   keyed by their lot/plan, so two devices adding the same lot add one) and assets (k: 'asset'); each inspection is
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
  var A_ST = { todo: 'To capture', draft: 'In progress', cap: 'Captured', lock: 'Pre-con complete', void: 'Void' };
  var CONDS = ['1 Very poor', '2 Poor', '3 Fair', '4 Good', '5 Very good'];

  function on() { return !!GC.settings.dilap; }
  function apply() { document.body.classList.toggle('dilap', on()); }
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
  function lots(l) { return items(l || layer(false)).filter(function (w) { return w.k === 'lot'; }); }
  function assets(l) { return items(l || layer(false)).filter(function (w) { return w.k === 'asset'; }); }
  function lotOf(a, l) { return lots(l).filter(function (x) { return x.lp === a.lot; })[0] || null; }
  function assetsOf(lot, l) { return assets(l).filter(function (a) { return a.lot === lot.lp; }); }
  function live(w, l) { l = l || layer(false); return items(l).filter(function (x) { return x.time === w.time; })[0] || w; } // the item as it is now (a sync may have brought a new copy)
  function save(l, soon) { GC.renderLayer(l); GC.applyLayerState(); GC.markDirty(l.id, soon !== false); GC.refreshLayers(true); if (GC.saveNow) GC.saveNow(); }

  /** A lot's key: the same number on every device for the same lot/plan. */
  function lotTime(lp) { var h = 0; for (var i = 0; i < lp.length; i++) h = (Math.imul(h, 31) + lp.charCodeAt(i)) | 0; return -(Math.abs(h) + 1); }
  function newTime(l) { var t = Date.now(), used = {}; items(l).forEach(function (w) { used[w.time] = 1; }); while (used[t]) t++; return t; }

  // ---------- status ----------
  function aStage(a, lot) {
    if (a.void) return 'void';
    if (lot && lot.preDone && a.pre && a.pre.st === 'done') return 'lock';
    if (a.pre) return a.pre.st === 'done' ? 'cap' : 'draft';
    return 'todo';
  }
  function lotStage(lot, l) {
    if (lot.postDone) return 'postc';
    if (lot.post) return 'post';
    if (lot.preDone) return 'prec';
    if (lot.pre || assetsOf(lot, l).some(function (a) { return a.pre; })) return 'pre';
    return 'none';
  }
  /** Asset ID: lot/plan-A07. Two devices that numbered a new asset the same offline: the later one gets b, c… */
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
  function photoCount(x) { var n = 0; if (x) Object.keys(x.p || {}).forEach(function (k) { n += (x.p[k] || []).length; }); return n; }

  // ---------- geometry ----------
  function rings(g) { return !g ? [] : g.type === 'Polygon' ? [g.coordinates] : g.type === 'MultiPolygon' ? g.coordinates : []; }
  function inRing(pt, r) { var ins = false; for (var i = 0, j = r.length - 1; i < r.length; j = i++) { var a = r[i], b = r[j]; if ((a[1] > pt[1]) !== (b[1] > pt[1]) && pt[0] < (b[0] - a[0]) * (pt[1] - a[1]) / (b[1] - a[1]) + a[0]) ins = !ins; } return ins; }
  function inside(pt, g) { return rings(g).some(function (poly) { return poly.length && inRing(pt, poly[0]) && !poly.slice(1).some(function (h) { return inRing(pt, h); }); }); }
  function lotsAt(pt, l) { return lots(l).filter(function (lot) { return inside(pt, lot.geom); }); }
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
  function forLabel(f) { var t = f.dl && f.dl.type; return t === 'lot' ? 'The lot' : t === 'any' ? 'Any asset type' : t ? typeOf(t).n : 'Not set'; }
  var META = {
    html: function (f) {
      var t = (f.dl && f.dl.type) || '';
      return '<label class="field">Used for<select id="dl-ftype"><option value="">Choose…</option><option value="lot"' + (t === 'lot' ? ' selected' : '') + '>The lot (its pre-construction form)</option>' +
        TYPES.map(function (x) { return '<option value="' + x.id + '"' + (t === x.id ? ' selected' : '') + '>' + esc(x.n) + '</option>'; }).join('') +
        '<option value="any"' + (t === 'any' ? ' selected' : '') + '>Any asset type without its own form</option></select></label>';
    },
    read: function (el, f) {
      var v = el.querySelector('#dl-ftype').value;
      if (!v) return 'Choose what the form is used for.';
      f.dl = { type: v, stage: 'pre' }; return '';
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
  function addStarters() {
    var have = {}; forms().forEach(function (f) { have[f.id] = 1; if (f.dl) have['t:' + f.dl.type] = 1; });
    var add = starters().filter(function (f) { return !have[f.id] && !have['t:' + f.dl.type]; });
    if (add.length) saveForms(forms().concat(add));
    return add.length;
  }

  // ---------- lots ----------
  /** Adds lots from parcel features. Returns { added, had, skipped }. */
  function addLots(feats, l) {
    l = l || layer(true);
    var have = {}; lots(l).forEach(function (x) { have[x.lp] = 1; });
    var out = { added: 0, had: 0, skipped: 0 }, add = [];
    feats.forEach(function (f) {
      var p = f.properties || {}, lp = String(p.lotplan || p.LOTPLAN || p.lot_plan || '').trim(), g = f.geometry;
      if (!lp || !g || !/Polygon/.test(g.type)) { out.skipped++; return; }
      if (have[lp]) { out.had++; return; }
      have[lp] = 1;
      var c = centre(g) || [0, 0];
      add.push({ k: 'lot', time: lotTime(lp), lp: lp, name: p.name || ('Lot on ' + lp), lat: r7(c[1]), lon: r7(c[0]), geom: g, tenure: p.tenure || '', ch: p.chainage || '', area: Math.round(Math.abs(p.area_m2 || areaOf(g))), by: me(), t0: Date.now(), log: [{ id: global.Ink.uid(), t: Date.now(), by: me(), e: 'Lot added' }] });
      out.added++;
    });
    if (add.length) { l.waypoints = items(l).concat(add); save(l); }
    return out;
  }
  /** The parcels a "Parcels along …" layer lists that the corridor crosses (not easements, roads, or stretches with no parcel). */
  function crossed(src) {
    return (src.geojson.features || []).filter(function (f) {
      var p = f.properties || {}; if (!f.geometry || !/Polygon/.test(f.geometry.type)) return false;
      if (src.format === 'Parcels') return !(+p.within_m > 0) && !/easement|road|no parcel/i.test(p.class || '');
      return true;
    });
  }
  function addLotsDialog(back) {
    var srcs = GC.project.layers.filter(function (x) { return x.kind === 'vector' && x.geojson && (x.format === 'Parcels' || x.format === 'Cadastre' || (x.geojson.features || []).some(function (f) { return f.properties && f.properties.lotplan; })); });
    GC.modal('<div class="dl"><h2>Add lots</h2><p class="sub">Lots come from the Queensland cadastre. Road reserves and land with no lot on plan are left out.</p>' +
      (srcs.length ? '<div class="list">' + srcs.map(function (s, i) {
        var n = crossed(s).length;
        return '<button class="item" data-i="' + i + '"><div class="grow"><b>' + esc(s.name) + '</b><small>' + n + ' lot' + (n === 1 ? '' : 's') + (s.format === 'Parcels' ? ' the alignment crosses' : '') + '</small></div></button>';
      }).join('') + '</div>' : '<p class="hint">No parcel layer yet.</p>') +
      '<p class="hint">To make one: open the design line’s ⋯ › <b>Parcels along the alignment…</b> (or a line’s card › More › Parcels along this line). One lot at a time: switch on Map › Lot boundaries, tap the lot, then <b>Add to dilapidation</b>.</p>' +
      '<div class="actions"><button class="btn" data-a="no">Back</button></div></div>', function (el, close) {
      el.querySelector('[data-a=no]').onclick = function () { close(); if (back) back(); };
      [].forEach.call(el.querySelectorAll('[data-i]'), function (b) {
        b.onclick = function () {
          var r = addLots(crossed(srcs[+b.getAttribute('data-i')]));
          close(); GC.toast('Added ' + r.added + ' lot' + (r.added === 1 ? '' : 's') + (r.had ? '; ' + r.had + ' already listed' : '') + '.', 'ok', 6000);
          if (back) back();
        };
      });
    });
  }
  /** From a lot's card (Map › Lot boundaries, js/cadastre.js). */
  function addParcel(f) {
    if (!on() || !GC.project) return;
    var r = addLots([f]);
    GC.toast(r.added ? 'Added ' + (f.properties && f.properties.lotplan) + ' to Dilapidation.' : r.had ? 'That lot is already in Dilapidation.' : 'That parcel has no lot/plan.', r.added ? 'ok' : 'warn');
  }

  // ---------- assets ----------
  function newAsset(lot, type, back) {
    var l = layer(true), p = where(), pt = [p.lon, p.lat], here = lotsAt(pt, l), into = lot;
    var go = function (target) {
      var nos = assets(l).filter(function (a) { return a.lot === target.lp; }).map(function (a) { return a.no || 0; });
      var a = { k: 'asset', time: newTime(l), taken: Date.now(), ty: type.id, no: (nos.length ? Math.max.apply(null, nos) : 0) + 1, lot: target.lp, name: '', lat: p.lat, lon: p.lon, acc: p.acc, by: me() };
      if (!inside(pt, target.geom)) a.out = true;
      logE(a, 'Captured: ' + typeOf(type.id).n + ' at ' + p.lat.toFixed(6) + ', ' + p.lon.toFixed(6) + (p.src === 'gps' ? ' (GPS ±' + Math.round(p.acc || 0) + ' m)' : ' (map centre: no GPS fix)'));
      l.waypoints = items(l).concat([a]); save(l);
      if (p.src === 'centre') GC.toast('No GPS fix yet, so the asset is at the map centre. Open it › Move to my GPS position once you have a fix.', 'warn', 8000);
      fillPre(a, function () { assetScreen(a, back); });
    };
    if (!here.length || here.some(function (x) { return x.lp === lot.lp; })) { go(into); return; }
    // standing in another lot: which one does it belong to?
    var other = here[0];
    GC.modal('<div class="dl"><h2>Which lot?</h2><p class="sub">You are standing in ' + esc(other.lp) + ', not ' + esc(lot.lp) + '.</p><div class="actions"><button class="btn" data-a="a">' + esc(lot.lp) + '</button><button class="btn primary" data-a="b">' + esc(other.lp) + ' (where I am)</button></div></div>', function (el, close) {
      el.querySelector('[data-a=a]').onclick = function () { close(); go(lot); };
      el.querySelector('[data-a=b]').onclick = function () { close(); go(other); };
    });
  }
  function pickType(lot, back) {
    GC.modal('<div class="dl"><h2>New asset on ' + esc(lot.lp) + '</h2><p class="sub">Stand at the asset: it is pinned at your GPS position.</p><div class="dl-types">' +
      TYPES.map(function (t) { return '<button class="btn" data-t="' + t.id + '"><i class="dl-sym">' + esc(t.s) + '</i>' + esc(t.n) + '</button>'; }).join('') +
      '</div><div class="actions"><button class="btn" data-a="no">Cancel</button></div></div>', function (el, close) {
      if (GC.gps) GC.gps.start();
      el.querySelector('[data-a=no]').onclick = function () { close(); if (back) back(); };
      [].forEach.call(el.querySelectorAll('[data-t]'), function (b) { b.onclick = function () { close(); newAsset(lot, typeOf(b.getAttribute('data-t')), back); }; });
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
    GC.insp.fill({ extra: function (it) { return addsHtml(live(w, l), it.id); },
      onSave: function (w2, x2, done) { logE(w2, (w2.k === 'lot' ? 'Lot form' : 'Pre-con form') + (done ? ' completed' : ' saved as a draft') + ' (' + x2.fn + ')'); save(l); },
      l: l, w: w, form: f, slot: 'pre', label: w.k === 'lot' ? w.lp : code(w, l) + (w.name ? ' · ' + w.name : ''), formById: formById, ro: locked, camera: true, mkLayer: function () { return layer(true); }, back: back });
  }
  function canEdit(a) { var lot = lotOf(a); return !(lot && lot.preDone) && !a.void; }
  function drawShape(a, back) {
    var t = typeOf(a.ty), cur = a.geom;
    GC.closeModal();
    GC.measure.drawArea({ line: t.g === 'line', title: t.g === 'line' ? 'Draw “' + code(a) + '”' : 'Outline “' + code(a) + '”', button: 'Use this ' + (t.g === 'line' ? 'line' : 'area'),
      hint: t.g === 'line' ? 'Tap along it (or walk it and tap where you stand), then Use this line.' : 'Tap its corners, then Use this area.',
      coords: cur ? (cur.type === 'Polygon' ? cur.coordinates[0].slice(0, -1) : cur.coordinates) : [],
      done: function (g) {
        var l = layer(true), w = live(a, l); w.geom = g;
        var mid = g.type === 'Polygon' ? centre(g) : g.coordinates[Math.floor(g.coordinates.length / 2)];
        if (mid) { w.lat = r7(mid[1]); w.lon = r7(mid[0]); }
        touch(w, ['geom', 'lat', 'lon']); logE(w, (g.type === 'Polygon' ? 'Area' : 'Line') + ' drawn'); save(l); assetScreen(w, back);
      }, cancel: function () { assetScreen(a, back); } });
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
      [['lots', 'Lots'], ['assets', 'Assets'], ['forms', 'Forms'], ['reports', 'Reports']].map(function (t) { return '<button data-tab="' + t[0] + '"' + (st.tab === t[0] ? ' class="on"' : '') + '>' + t[1] + '</button>'; }).join('') +
      '</div><button class="ib" data-a="x" aria-label="Close">✕</button></div>' + upLine() + '<div class="dl-body"></div></div>', function (el, close) {
      el.querySelector('[data-a=x]').onclick = close;
      [].forEach.call(el.querySelectorAll('[data-tab]'), function (b) { b.onclick = function () { open(b.getAttribute('data-tab')); }; });
      var body = el.querySelector('.dl-body');
      ({ lots: lotsTab, assets: assetsTab, forms: formsTab, reports: reportsTab })[st.tab](body, close);
      wsGate(el.querySelector('.dl-main'));
    });
  }
  function lotsTab(body, close) {
    var l = layer(false), all = lots(l).slice().sort(function (a, b) { return String(a.ch || '~').localeCompare(String(b.ch || '~')) || a.lp.localeCompare(b.lp); });
    body.innerHTML = '<div class="in-bar"><button class="btn primary" data-a="add">+ Add lots</button><input type="search" class="dl-q" placeholder="Search lot, landholder" value="' + esc(st.lq) + '"></div><div class="list dl-lots"></div>';
    var paint = function () {
      var s = st.lq.toLowerCase(), rows = all.filter(function (x) { return !s || (x.lp + ' ' + (x.name || '') + ' ' + (x.lh || '')).toLowerCase().indexOf(s) >= 0; });
      body.querySelector('.dl-lots').innerHTML = rows.length ? rows.map(function (x) {
        var as = assetsOf(x, l).filter(function (a) { return !a.void; }), done = as.filter(function (a) { return a.pre && a.pre.st === 'done'; }).length;
        return '<button class="item" data-lp="' + esc(x.lp) + '"><div class="grow"><b>' + esc(x.lp) + '</b> ' + chip(lotStage(x, l)) + '<small>' + esc([x.lh || 'Landholder not entered', x.ch, as.length ? done + ' of ' + as.length + ' assets captured' : 'No assets yet'].filter(Boolean).join(' · ')) + '</small></div></button>';
      }).join('') : '<p class="hint">' + (all.length ? 'No lot matches.' : 'No lots yet: + Add lots brings in the lots the alignment crosses.') + '</p>';
      [].forEach.call(body.querySelectorAll('[data-lp]'), function (b) { b.onclick = function () { var x = lots(l).filter(function (y) { return y.lp === b.getAttribute('data-lp'); })[0]; if (x) lotScreen(x); }; });
    };
    body.querySelector('.dl-q').oninput = function (e) { st.lq = e.target.value; paint(); };
    body.querySelector('[data-a=add]').onclick = function () { addLotsDialog(function () { open('lots'); }); };
    paint();
  }
  function lotScreen(lot) {
    var l = layer(true); lot = live(lot, l);
    var as = assetsOf(lot, l).sort(function (a, b) { return (a.no || 0) - (b.no || 0) || a.time - b.time; }), stg = lotStage(lot, l), locked = !!lot.preDone;
    var back = function () { lotScreen(lot); };
    var lf = lot.pre ? (lot.pre.st === 'done' ? 'Lot form ✓' : 'Lot form (continue)') : 'Lot form';
    GC.modal('<div class="dl"><div class="dl-head"><h2>' + esc(lot.lp) + '</h2>' + chip(stg) + '<span class="spacer"></span><button class="ib" data-a="x" aria-label="Close">✕</button></div>' +
      '<p class="sub">' + esc([lot.name, lot.tenure, lot.ch, lot.area ? GC.fmtArea ? GC.fmtArea(lot.area) : lot.area + ' m²' : ''].filter(Boolean).join(' · ')) + '</p>' + upLine() +
      (locked ? '<div class="hint dl-lock">🔒 Pre-con complete: marked by ' + esc(lot.preDone.by) + ' · ' + GC.fmtTime(lot.preDone.t) + '. Its answers and photos can no longer be changed; correct a mistake with <b>+ Addendum</b> on the lot or the asset.<div class="dl-seal">Checking the record’s fingerprints…</div></div>' : '') +
      '<div class="dl-fields"><label>Landholder<input type="text" data-k="lh" value="' + esc(lot.lh || '') + '"></label><label>Contact<input type="text" data-k="ct" value="' + esc(lot.ct || '') + '" placeholder="Phone, email"></label>' +
      '<label class="wide">Access notes<textarea data-k="notes" rows="2" placeholder="Gates, codes, dogs, where to park">' + esc(lot.notes || '') + '</textarea></label></div>' +
      '<div class="row-btns"><button class="btn' + (lot.pre ? '' : ' primary') + '" data-a="lotform">' + lf + '</button>' + (locked ? '<button class="btn" data-a="add">+ Addendum</button>' : '<button class="btn primary" data-a="asset">+ Asset</button>') +
      '<button class="btn" data-a="map">Show on map</button><button class="btn" data-a="pdf">PDF report</button></div>' +
      '<div class="pop-title small">Assets (' + as.length + ')</div><div class="list dl-alist">' + (as.length ? as.map(function (a, i) {
        var s = aStage(a, lot);
        return '<button class="item" data-i="' + i + '"><i class="dl-sym">' + esc(typeOf(a.ty).s) + '</i><div class="grow"><b>' + esc(code(a, l)) + '</b> ' + aChip(s) + '<small>' + esc([typeOf(a.ty).n, a.name, a.out ? 'outside the lot boundary: check its position' : ''].filter(Boolean).join(' · ')) + '</small></div></button>';
      }).join('') : '<p class="hint">No assets yet. Stand at each one and tap + Asset.</p>') + '</div>' + addsHtml(lot) + histHtml(lot) +
      '<div class="actions"><button class="btn" data-a="back">All lots</button><span class="spacer"></span>' +
      (locked ? (isAdmin() ? '<button class="btn" data-a="reopen">Reopen pre-con…</button>' : '') : '<button class="btn primary" data-a="done">Mark pre-con complete</button>') + '</div></div>', function (el, close) {
      var qq = function (s) { return el.querySelector(s); };
      qq('[data-a=x]').onclick = close;
      qq('[data-a=back]').onclick = function () { open('lots'); };
      [].forEach.call(el.querySelectorAll('.dl-fields [data-k]'), function (inp) {
        inp.onchange = function () {
          var w = live(lot, l), k = inp.getAttribute('data-k'), v = inp.value.trim(), was = w[k] || ''; if (was === v) return;
          if (v) w[k] = v; else delete w[k]; touch(w, [k]);
          logE(w, { lh: 'Landholder', ct: 'Contact', notes: 'Access notes' }[k] + (was ? ' changed from ' + q3(was) : ' set') + (v ? ' to ' + q3(v) : ' to nothing')); save(l); lot = w;
        };
      });
      qq('[data-a=lotform]').onclick = function () { fillPre(lot, back); };
      if (qq('[data-a=asset]')) qq('[data-a=asset]').onclick = function () { pickType(lot, back); };
      qq('[data-a=map]').onclick = function () { close(); showOnMap(lot.geom); };
      qq('[data-a=pdf]').onclick = function () { if (GC.dilapReport) GC.dilapReport.pdf(lot.lp); };
      if (qq('[data-a=add]')) qq('[data-a=add]').onclick = function () { addendum(lot, back); };
      paintAdds(el, lot);
      if (locked) sealCheck(lot, l).then(function (r) { var d = qq('.dl-seal'); if (d) { d.className = 'dl-seal' + (r.ok ? ' ok' : ' bad'); d.textContent = r.text; } });
      [].forEach.call(el.querySelectorAll('.dl-alist [data-i]'), function (b) { b.onclick = function () { assetScreen(as[+b.getAttribute('data-i')], back); }; });
      if (qq('[data-a=done]')) qq('[data-a=done]').onclick = function () { markDone(lot, back); };
      if (qq('[data-a=reopen]')) qq('[data-a=reopen]').onclick = function () {
        GC.prompt('Why reopen the pre-con of ' + lot.lp + '?', '', 'The reason is kept with the lot', 'Reopen').then(function (why) {
          if (!why) { back(); return; }
          var w = live(lot, l); w.reopened = (w.reopened || []).concat([{ t: Date.now(), by: me(), why: why, was: w.preDone }]); delete w.preDone; touch(w, ['preDone', 'reopened']);
          logE(w, 'Pre-con reopened: ' + why); save(l);
          GC.toast('Pre-con of ' + lot.lp + ' reopened.'); lotScreen(w);
        });
      };
    });
  }
  // ---------- the seal: each record's fingerprint when the lot was marked complete ----------
  function recHash(x) { return x ? GC.photos.sha256(new TextEncoder().encode(GC.camera.canon(x))) : Promise.resolve(null); }
  /** { lot: fingerprint of the lot form, a: { asset time: fingerprint of its pre-con form } } */
  function seal(lot, l) {
    var as = assetsOf(lot, l).filter(function (a) { return !a.void; }), out = { lot: null, a: {} };
    return recHash(lot.pre).then(function (h) { out.lot = h; return Promise.all(as.map(function (a) { return recHash(a.pre).then(function (h2) { out.a[a.time] = h2; }); })); }).then(function () { return out; });
  }
  /** Checks a locked lot's records against its seal: { ok, text, bad: { 'lot' | asset time: why } }. A device that was offline
      when the lot was locked may still have changed a form; that change is kept, and shown here, in the PDF and the Excel. */
  function sealCheck(lot, l) {
    var sl = lot.preDone && lot.preDone.seal, bad = {};
    if (!sl) return Promise.resolve({ ok: true, none: true, bad: bad, text: 'Locked before records were sealed (no fingerprints to check).' });
    var as = assetsOf(lot, l).filter(function (a) { return !a.void; });
    return recHash(lot.pre).then(function (h) { if (h !== sl.lot) bad.lot = 'changed'; return Promise.all(as.map(function (a) {
      if (!(a.time in sl.a)) { bad[a.time] = 'added'; return null; }
      return recHash(a.pre).then(function (h2) { if (h2 !== sl.a[a.time]) bad[a.time] = 'changed'; });
    })); }).then(function () {
      var n = Object.keys(bad).length, names = Object.keys(bad).map(function (k) { if (k === 'lot') return 'the lot form'; var a = as.filter(function (y) { return String(y.time) === k; })[0]; return a ? code(a, l) + (bad[k] === 'added' ? ' (added after)' : '') : k; });
      return { ok: !n, bad: bad, text: n ? '⚠ Changed after it was locked: ' + names.join(', ') + '. Probably by a device that was offline when it was marked complete; the change is kept. Check it, and add an addendum if it needs one.'
        : '✓ Sealed: the lot form and ' + Object.keys(sl.a).length + ' asset record' + (Object.keys(sl.a).length === 1 ? '' : 's') + ' match their fingerprints from when it was marked complete.' };
    });
  }

  // ---------- addenda: corrections to a locked record, beside the original ----------
  function addsFor(w, qid) { return (w.adds || []).filter(function (e) { return qid == null || e.q === qid; }); }
  function addLine(e) { return GC.fmtTime(e.t) + ' · ' + e.by + ' — ' + e.qn + (e.was != null && e.was !== '' ? ': ' + e.was + ' » ' : ': ') + (e.now || (e.ph && e.ph.length ? e.ph.length + ' photo' + (e.ph.length === 1 ? '' : 's') : '')) + '. Why: ' + e.why; }
  /** The addenda of a record (or of one question, for the form), as HTML. */
  function addsHtml(w, qid) {
    var list = addsFor(w, qid); if (!list.length) return '';
    return '<div class="dl-adds">' + (qid == null ? '<div class="pop-title small">Addenda (' + list.length + ')</div>' : '') + list.map(function (e) {
      return '<div class="dl-add" data-ad="' + esc(e.id) + '"><b>Addendum</b> ' + esc(addLine(e)) + (e.ph && e.ph.length ? '<div class="dl-adph"></div>' : '') + '</div>';
    }).join('') + '</div>';
  }
  function paintAdds(el, w) { [].forEach.call(el.querySelectorAll('.dl-add[data-ad]'), function (d) { var e = (w.adds || []).filter(function (y) { return y.id === d.getAttribute('data-ad'); })[0], box = d.querySelector('.dl-adph'); if (e && box) GC.photos.strip(box, e.ph, {}); }); }
  function histHtml(w) {
    var h = (w.log || []).slice().reverse(); if (!h.length) return '';
    return '<details class="dl-hist"><summary>History (' + h.length + ')</summary><ol>' + h.map(function (e) { return '<li><span>' + esc(GC.fmtTime(e.t)) + ' · ' + esc(e.by) + '</span> ' + esc(e.e) + '</li>'; }).join('') + '</ol></details>';
  }
  /** Adds an addendum to a lot or an asset whose pre-con is locked: what it corrects, the correction, why, photos. */
  function addendum(w0, back) {
    var l = layer(true), w = live(w0, l), x = w.pre, isLot = w.k === 'lot', lib = GC.insp.lib, ph = [];
    var qs = x ? x.items.filter(function (it) { return it.t !== 'head' && it.t !== 'sig' && it.t !== 'map'; }) : [];
    var opts = qs.map(function (it) { return [it.id, it.q]; }).concat(isLot ? [] : [['_pos', 'Position (to my GPS position)'], ['_type', 'Type']]).concat([['_note', 'Something else (a note)']]);
    var name = isLot ? w.lp : code(w, l);
    GC.modal('<div class="dl"><h2>Addendum to ' + esc(name) + '</h2><p class="sub">The record stays as it was captured. The addendum is added beside it, with your name, the time and why, and shows in the reports.</p>' +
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
        if (p.src === 'gps') { e.lat = p.lat; e.lon = p.lon; }
        if (ph.length) e.ph = ph;
        if (k === '_pos') { e.now = p.lat.toFixed(6) + ', ' + p.lon.toFixed(6) + ' ±' + Math.round(p.acc || 0) + ' m'; cur.lat = p.lat; cur.lon = p.lon; cur.acc = p.acc; var lt = lotOf(cur, l); if (lt && inside([p.lon, p.lat], lt.geom)) delete cur.out; else cur.out = true; touch(cur, ['lat', 'lon', 'acc', 'out']); }
        if (k === '_type') { e.now = typeOf(v).n; if (v === cur.ty) { qq('#ad-err').textContent = 'That is the type it has.'; return; } cur.ty = v; touch(cur, ['ty']); }
        if (k === '_note') e.was = '';
        cur.adds = (cur.adds || []).concat([e]);
        logE(cur, 'Addendum: ' + e.qn); save(l);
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
  function assetScreen(a, back) {
    var l = layer(true); a = live(a, l);
    var lot = lotOf(a, l), s = aStage(a, lot), t = typeOf(a.ty), ed = canEdit(a), x = a.pre, again = function () { assetScreen(a, back); };
    var rows = [['Type', t.n], ['Lot', (a.lot || '') + (lot && lot.lh ? ' · ' + lot.lh : '')], ['Position', a.lat.toFixed(6) + ', ' + a.lon.toFixed(6) + (a.acc != null ? ' · ±' + Math.round(a.acc) + ' m' : '')],
      ['Added', (a.by || '') + ' · ' + GC.fmtTime(a.taken || a.time)]];
    if (a.geom) rows.push([a.geom.type === 'Polygon' ? 'Area' : 'Length', a.geom.type === 'Polygon' ? (GC.fmtArea ? GC.fmtArea(areaOf(a.geom)) : Math.round(areaOf(a.geom)) + ' m²') : GC.fmtDist(Geo.pathLength(a.geom.coordinates))]);
    if (x) rows.push(['Pre-con', (x.st === 'done' ? 'Completed by ' + (x.by || '') + ' · ' + GC.fmtTime(x.t1) : 'Started ' + GC.fmtTime(x.t0) + ' (draft)') + (condOf(x) ? ' · condition ' + CONDS[condOf(x) - 1] : '') + ' · ' + photoCount(x) + ' photos']);
    if (a.src) rows.push(['Imported from', a.src]);
    if (a.void) rows.push(['Void', a.void.why + ' (' + a.void.by + ', ' + GC.fmtTime(a.void.t) + ')']);
    GC.modal('<div class="dl"><div class="dl-head"><h2>' + esc(code(a, l)) + '</h2>' + aChip(s) + '<span class="spacer"></span><button class="ib" data-a="x" aria-label="Close">✕</button></div>' +
      '<label class="field">Name<input type="text" id="dl-an" value="' + esc(a.name || '') + '" placeholder="e.g. Northern boundary fence"' + (a.void ? ' disabled' : '') + '></label>' +
      (a.out ? '<p class="hint warn">Outside the boundary of ' + esc(a.lot) + ': check its position.</p>' : '') +
      '<table class="gb-data">' + rows.map(function (r) { return '<tr><td>' + esc(r[0]) + '</td><td>' + esc(r[1]) + '</td></tr>'; }).join('') + '</table>' +
      '<label class="field">Notes<textarea id="dl-notes" rows="2"' + (a.void ? ' disabled' : '') + '>' + esc(a.notes || '') + '</textarea></label>' +
      '<div class="row-btns"><button class="btn primary" data-a="form">' + (x ? (x.st === 'done' ? (ed ? 'Pre-con form ✓ (change)' : 'Pre-con form ✓') : 'Pre-con form (continue)') : 'Fill in the pre-con form') + '</button>' +
      '<button class="btn" data-a="map">Show on map</button>' +
      (ed ? (t.g !== 'point' ? '<button class="btn" data-a="shape">' + (a.geom ? 'Redraw its ' : 'Draw its ') + (t.g === 'line' ? 'line' : 'area') + '</button>' : '') + '<button class="btn" data-a="move">Move to my GPS position</button><button class="btn" data-a="type">Change type</button>' : '') +
      (lot && lot.preDone && !a.void ? '<button class="btn" data-a="add">+ Addendum</button>' : '') +
      (x && photoCount(x) ? '<button class="btn" data-a="verify">Check photo fingerprints</button>' : '') + '</div>' + addsHtml(a) + histHtml(a) +
      '<div class="actions"><button class="btn" data-a="back">Back</button><span class="spacer"></span>' + (!a.void && isAdmin() && ed ? '<button class="btn danger" data-a="void">Void…</button>' : '') + '</div></div>', function (el, close) {
      var qq = function (sel) { return el.querySelector(sel); };
      qq('[data-a=x]').onclick = close;
      qq('[data-a=back]').onclick = function () { if (back) back(); else close(); };
      qq('#dl-an').onchange = function () { var w = live(a, l), v = qq('#dl-an').value.trim(), was = w.name || ''; if (was === v) return; w.name = v; touch(w, ['name']); logE(w, 'Name' + (was ? ' changed from ' + q3(was) : ' set') + ' to ' + (v ? q3(v) : 'nothing')); save(l); };
      qq('#dl-notes').onchange = function () { var w = live(a, l), v = qq('#dl-notes').value.trim(), was = w.notes || ''; if (was === v) return; if (v) w.notes = v; else delete w.notes; touch(w, ['notes']); logE(w, 'Notes' + (was ? ' changed from ' + q3(was) : ' set') + ' to ' + (v ? q3(v) : 'nothing')); save(l); };
      paintAdds(el, a);
      if (qq('[data-a=add]')) qq('[data-a=add]').onclick = function () { addendum(a, again); };
      qq('[data-a=form]').onclick = function () { fillPre(a, again); };
      qq('[data-a=map]').onclick = function () { close(); showOnMap(a.geom || { type: 'Point', coordinates: [a.lon, a.lat] }); };
      if (qq('[data-a=shape]')) qq('[data-a=shape]').onclick = function () { drawShape(a, back); };
      if (qq('[data-a=move]')) qq('[data-a=move]').onclick = function () {
        var p = where(); if (p.src !== 'gps') { GC.toast('No GPS fix yet: wait for one, then try again.', 'warn'); if (GC.gps) GC.gps.start(); return; }
        var w = live(a, l), was = w.lat.toFixed(6) + ', ' + w.lon.toFixed(6); w.lat = p.lat; w.lon = p.lon; w.acc = p.acc; var lt = lotOf(w, l); if (lt && inside([p.lon, p.lat], lt.geom)) delete w.out; else w.out = true;
        touch(w, ['lat', 'lon', 'acc', 'out']); logE(w, 'Moved from ' + was + ' to ' + p.lat.toFixed(6) + ', ' + p.lon.toFixed(6) + ' (GPS ±' + Math.round(p.acc || 0) + ' m)'); save(l); GC.toast('Moved to your position (±' + Math.round(p.acc || 0) + ' m).', 'ok'); again();
      };
      if (qq('[data-a=type]')) qq('[data-a=type]').onclick = function () {
        GC.modal('<div class="dl"><h2>Change the type of ' + esc(code(a, l)) + '</h2>' + (a.pre ? '<p class="hint">Its pre-con form stays as it was filled in.</p>' : '') + '<div class="dl-types">' +
          TYPES.map(function (y) { return '<button class="btn' + (y.id === a.ty ? ' primary' : '') + '" data-t="' + y.id + '"><i class="dl-sym">' + esc(y.s) + '</i>' + esc(y.n) + '</button>'; }).join('') + '</div><div class="actions"><button class="btn" data-a="no">Cancel</button></div></div>', function (e2, c2) {
          e2.querySelector('[data-a=no]').onclick = again;
          [].forEach.call(e2.querySelectorAll('[data-t]'), function (b) { b.onclick = function () { var w = live(a, l), was = w.ty; w.ty = b.getAttribute('data-t'); if (was === w.ty) { again(); return; } touch(w, ['ty']); logE(w, 'Type changed from ' + typeOf(was).n + ' to ' + typeOf(w.ty).n); save(l); again(); }; });
        });
      };
      if (qq('[data-a=verify]')) qq('[data-a=verify]').onclick = function () {
        var refs = []; Object.keys(x.p || {}).forEach(function (k) { refs = refs.concat(x.p[k] || []); });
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
  var VIEWS = [['', 'All assets'], ['todo', 'To capture'], ['open', 'Captured, lot not complete'], ['out', 'Outside their lot'], ['void', 'Void']];
  var COLS = [['code', 'Asset ID'], ['type', 'Type'], ['name', 'Name'], ['lot', 'Lot'], ['lh', 'Landholder'], ['ch', 'Chainage'], ['stage', 'Stage'], ['cond', 'Pre-con condition'], ['date', 'Pre-con date'], ['by', 'By'], ['ph', 'Photos']];
  function rowsOf(l) {
    return assets(l).map(function (a) {
      var lot = lotOf(a, l), x = a.pre, s = aStage(a, lot);
      return { a: a, code: code(a, l), type: typeOf(a.ty).n, name: a.name || '', lot: a.lot || '', lh: lot ? lot.lh || '' : '', ch: lot ? lot.ch || '' : '', stage: s, stageN: A_ST[s], cond: condOf(x), date: x ? x.t1 || x.t0 : null, by: x ? x.by || '' : '', ph: photoCount(x) };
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
      if (st.view === 'void' && r.stage !== 'void') return false;
      if (st.view !== 'void' && !st.stage && r.stage === 'void' && st.view) return false;
      if (s && [r.code, r.type, r.name, r.lot, r.lh, r.ch, r.stageN, r.by, r.a.notes || ''].join(' ').toLowerCase().indexOf(s) < 0) return false;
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
        return '<tr data-i="' + i + '" class="' + (r.stage === 'void' ? 'void' : '') + '"><td><b>' + esc(r.code) + '</b></td><td>' + esc(r.type) + '</td><td>' + esc(r.name) + '</td><td>' + esc(r.lot) + '</td><td>' + esc(r.lh) + '</td><td>' + esc(r.ch) + '</td><td>' + aChip(r.stage) + (r.a.out ? ' ⚠' : '') + '</td><td>' + (r.cond ? esc(CONDS[r.cond - 1]) : '') + '</td><td>' + (r.date ? esc(GC.fmtTime(r.date)) : '') + '</td><td>' + esc(r.by) + '</td><td>' + (r.ph || '') + '</td></tr>';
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
  function importDialog() {
    var srcs = GC.project.layers.filter(function (x) { return x.kind === 'vector' && x.geojson && x.format !== 'Parcels' && x.format !== 'Cadastre' && (x.geojson.features || []).some(function (f) { return f.geometry && !/Polygon/.test(f.geometry.type); }); });
    var guess = function (s) { s = String(s || '').toLowerCase(); var hit = TYPES.filter(function (t) { return t.id !== 'other' && (s.indexOf(t.id) >= 0 || s.indexOf(t.n.toLowerCase().split(' ')[0]) >= 0); })[0]; return hit ? hit.id : null; };
    GC.modal('<div class="dl"><h2>Import assets</h2><p class="sub">From a layer of points or lines already in the project (import the file first: Add › Import a file). Each becomes an asset To capture, in the lot it falls in.</p>' +
      (srcs.length ? '<label class="field">Layer<select id="dl-src">' + srcs.map(function (s, i) { return '<option value="' + i + '">' + esc(s.name) + ' (' + s.geojson.features.length + ')</option>'; }).join('') + '</select></label>' +
        '<label class="field">Type<select id="dl-ty"><option value="">From each feature’s name or type (else Other)</option>' + TYPES.map(function (t) { return '<option value="' + t.id + '">All ' + esc(t.n) + '</option>'; }).join('') + '</select></label>'
        : '<p class="hint">No layer of points or lines in this project yet.</p>') +
      '<p class="hint" id="dl-ierr"></p><div class="actions"><button class="btn" data-a="no">Cancel</button>' + (srcs.length ? '<button class="btn primary" data-a="go">Import</button>' : '') + '</div></div>', function (el, close) {
      el.querySelector('[data-a=no]').onclick = function () { open('assets'); };
      if (!srcs.length) return;
      el.querySelector('[data-a=go]').onclick = function () {
        var src = srcs[+el.querySelector('#dl-src').value], fixed = el.querySelector('#dl-ty').value, l = layer(true), ls = lots(l);
        if (!ls.length) { el.querySelector('#dl-ierr').textContent = 'Add the lots first (Lots › + Add lots): each asset goes into the lot it falls in.'; return; }
        var have = {}; assets(l).forEach(function (a) { if (a.src) have[a.src] = 1; });
        var add = [], outside = 0, had = 0, t0 = newTime(l), nos = {};
        assets(l).forEach(function (a) { nos[a.lot] = Math.max(nos[a.lot] || 0, a.no || 0); });
        src.geojson.features.forEach(function (f, i) {
          var g = f.geometry; if (!g || /Polygon/.test(g.type)) return;
          var p = f.properties || {}, nm = String(p.name || p.Name || p.NAME || p.ASSET_ID || p.id || '').trim(), key = src.name + ' #' + (f.id != null ? f.id : i + 1);
          if (have[key]) { had++; return; }
          var c = g.type === 'Point' ? g.coordinates : g.type === 'LineString' ? g.coordinates[Math.floor(g.coordinates.length / 2)] : g.type === 'MultiLineString' ? g.coordinates[0][0] : g.coordinates[0];
          if (!c || !isFinite(c[0])) return;
          var lot = ls.filter(function (x) { return inside(c, x.geom); })[0];
          if (!lot && g.type === 'LineString') lot = ls.filter(function (x) { return g.coordinates.some(function (q2) { return inside(q2, x.geom); }); })[0];
          if (!lot) { outside++; return; }
          nos[lot.lp] = (nos[lot.lp] || 0) + 1;
          var ty = fixed || guess(p.type || p.TYPE || p.asset_type || p.class || nm) || 'other';
          var a = { k: 'asset', time: t0 + add.length, taken: Date.now(), ty: ty, no: nos[lot.lp], lot: lot.lp, name: nm, lat: r7(c[1]), lon: r7(c[0]), acc: null, by: me(), todo: true, src: key };
          logE(a, 'Imported from ' + key + ', to capture');
          if (g.type === 'LineString') a.geom = { type: 'LineString', coordinates: g.coordinates.map(function (q2) { return [r7(q2[0]), r7(q2[1])]; }) };
          add.push(a);
        });
        if (add.length) { l.waypoints = items(l).concat(add); save(l); }
        GC.toast('Imported ' + add.length + ' asset' + (add.length === 1 ? '' : 's') + ' To capture' + (outside ? '; ' + outside + ' outside every lot left out' : '') + (had ? '; ' + had + ' imported before' : '') + '.', 'ok', 8000);
        st.view = 'todo'; open('assets');
      };
    });
  }

  // ---------- forms tab ----------
  function formsTab(body) {
    var fs = forms(), used = {};
    items(layer(false)).forEach(function (w) { if (w.pre) used[w.pre.f] = (used[w.pre.f] || 0) + 1; });
    var miss = TYPES.filter(function (t) { return !formFor(t.id, 'pre') || formFor(t.id, 'pre').dl.type !== t.id; }).length + (formFor('lot', 'pre') ? 0 : 1);
    body.innerHTML = '<div class="in-bar"><button class="btn primary" data-a="new">+ New form</button>' + (miss ? '<button class="btn" data-a="ex">Add starter forms</button>' : '') + '</div>' +
      '<p class="hint">Built like inspection forms; each says what it is used for: the lot, or an asset type. Changing a form makes a new version: assets already captured keep the version they were filled in on.</p>' +
      (fs.length ? '<div class="list">' + fs.map(function (f, k) {
        return '<div class="in-row"><div class="grow"><b>' + esc(f.name) + '</b><small>' + esc(forLabel(f)) + ' · v' + (f.v || 1) + (used[f.id] ? ' · ' + used[f.id] + ' filled in' : '') + '</small></div>' +
          '<button class="btn" data-e="' + k + '">Edit</button><button class="btn" data-d="' + k + '">Copy</button><button class="btn danger" data-r="' + k + '">Delete</button></div>';
      }).join('') + '</div>' : '<p class="hint">No forms yet: Add starter forms gives one for the lot and one for every asset type, to change to suit.</p>');
    var back = function () { open('forms'); }, qq = function (s) { return body.querySelector(s); };
    qq('[data-a=new]').onclick = function () { GC.insp.edit(null, back, { store: STORE, meta: META, blank: { dl: { type: '', stage: 'pre' } } }); };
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
    body.innerHTML = '<div class="dl-rep"><h3>Excel workbook</h3><p class="hint">Summary (a row per lot), Lots (the lot forms), Assets (the database), and a sheet per form: a row per asset, a column per question.</p>' +
      '<div class="row-btns"><button class="btn primary" data-a="all">Every lot</button><select id="dl-rlot"><option value="">One lot…</option>' + ls.map(function (x) { return '<option>' + esc(x.lp) + '</option>'; }).join('') + '</select></div>' +
      '<h3>Pre-construction report (PDF)</h3><p class="hint">One lot: a cover with the lot map, landholder and who marked it complete; the lot form; then every asset with its location map, answers, addenda, and photos with their time, GPS position, bearing and fingerprint.</p>' +
      '<div class="row-btns"><select id="dl-plot"><option value="">Choose a lot…</option>' + ls.map(function (x) { return '<option>' + esc(x.lp) + '</option>'; }).join('') + '</select></div></div>';
    body.querySelector('#dl-plot').onchange = function (e) { var lp = e.target.value; if (lp && GC.dilapReport) GC.dilapReport.pdf(lp); e.target.value = ''; };
    body.querySelector('[data-a=all]').onclick = function () { xlsx(assets(l), ls); };
    body.querySelector('#dl-rlot').onchange = function (e) { var lp = e.target.value; if (!lp) return; xlsx(assets(l).filter(function (a) { return a.lot === lp; }), ls.filter(function (x) { return x.lp === lp; }), lp); e.target.value = ''; };
  }
  function xlsx(list, lotList, one) {
    var X = GC.xlsxBook, lib = GC.insp.lib, l = layer(false);
    if (!X || !global.JSZip) { GC.toast('The Excel writer is not loaded; reload the app.', 'err'); return; }
    lotList = lotList || lots(l).filter(function (x) { return list.some(function (a) { return a.lot === x.lp; }); });
    if (!list.length && !lotList.length) { GC.toast('Nothing to export yet.', 'warn'); return; }
    var ST = X.ST, DX = X.DX, used = {}, sheets = [], made = Date.now();
    var t = function (v, s) { return { v: v == null ? '' : v, s: s || ST.text }; }, n = function (v, s) { return v == null || v === '' ? { v: '', s: s || ST.num } : { v: v, t: 'n', s: s || ST.num }; };
    var dt = function (v) { return v ? n(X.serial(v), ST.dt) : t(''); };
    var mga = function (w) { var z = Geo.utmZone(w.lon), m = Geo.fromWGS84(7800 + z, [w.lon, w.lat]); return [n(z), n(+m[0].toFixed(2)), n(+m[1].toFixed(2))]; };
    var title = (one ? one + ' — ' : '') + 'Dilapidation';
    var head = function (name, note) { return [{ ht: 24, cells: [{ v: name, s: ST.title }] }, { cells: [{ v: note, s: ST.note }] }, { cells: [] }]; };
    var stageCf = function (col) { return { col: col, rules: [{ f: '{c}="Pre-con complete"', dx: DX.green }, { f: '{c}="Pre-con in progress"', dx: DX.amber }, { f: '{c}="In progress"', dx: DX.amber }, { f: '{c}="To capture"', dx: DX.grey }, { f: '{c}="Void"', dx: DX.grey }] }; };
    // Summary: a row per lot
    sheets.push({ name: X.sheetName('Summary', used), first: true, freeze: 1, pre: head(title + ' — summary', lotList.length + ' lot' + (lotList.length === 1 ? '' : 's') + ', ' + list.length + ' asset' + (list.length === 1 ? '' : 's') + ' · made ' + GC.fmtTime(made) + ' by ' + me()),
      cols: [{ h: 'Lot on plan', w: 16 }, { h: 'Name', w: 26 }, { h: 'Landholder', w: 22 }, { h: 'Contact', w: 20 }, { h: 'Chainage', w: 20 }, { h: 'Tenure', w: 16 }, { h: 'Status', w: 20 }, { h: 'Assets', w: 8 }, { h: 'Captured', w: 9 }, { h: 'Pre-con complete', w: 17 }, { h: 'By', w: 16 }, { h: 'Access notes', w: 36 }],
      rows: lotList.map(function (x) {
        var as = assetsOf(x, l).filter(function (a) { return !a.void; });
        return [t(x.lp, ST.bold), t(x.name), t(x.lh), t(x.ct), t(x.ch), t(x.tenure), t(LOT_ST[lotStage(x, l)].n), n(as.length), n(as.filter(function (a) { return a.pre && a.pre.st === 'done'; }).length), dt(x.preDone && x.preDone.t), t(x.preDone ? x.preDone.by : ''), t(x.notes)];
      }), cf: [{ col: 6, rules: [{ f: '{c}="Pre-con complete"', dx: DX.green }, { f: '{c}="Pre-con in progress"', dx: DX.amber }, { f: '{c}="Not started"', dx: DX.grey }] }] });
    // Assets: the database
    sheets.push({ name: X.sheetName('Assets', used), freeze: 1, pre: head('Assets', 'Every asset, as in Dilapidation › Assets. Condition: 1 Very poor … 5 Very good.'),
      cols: [{ h: 'Asset ID', w: 20 }, { h: 'Type', w: 20 }, { h: 'Name', w: 26 }, { h: 'Lot on plan', w: 16 }, { h: 'Landholder', w: 20 }, { h: 'Stage', w: 17 }, { h: 'Condition', w: 14 }, { h: 'Existing damage', w: 36 }, { h: 'Pre-con date', w: 17 }, { h: 'By', w: 16 }, { h: 'Photos', w: 8 },
        { h: 'Latitude', w: 12 }, { h: 'Longitude', w: 12 }, { h: 'GPS ± (m)', w: 9 }, { h: 'MGA zone', w: 9 }, { h: 'Easting', w: 12 }, { h: 'Northing', w: 12 }, { h: 'Notes', w: 36 }],
      rows: list.map(function (a) {
        var lot = lotOf(a, l), x = a.pre, c = condOf(x), dmg = x && x.a ? x.a.damage || '' : '';
        return [t(code(a, l), ST.bold), t(typeOf(a.ty).n), t(a.name), t(a.lot), t(lot ? lot.lh : ''), t(A_ST[aStage(a, lot)]), t(c ? CONDS[c - 1] : ''), t(dmg), dt(x && (x.t1 || x.t0)), t(x ? x.by : ''), n(photoCount(x)), n(a.lat), n(a.lon), n(a.acc)].concat(mga(a), [t((a.out ? 'Outside the lot boundary. ' : '') + (a.void ? 'Void: ' + a.void.why + '. ' : '') + (a.notes || ''))]);
      }), cf: [stageCf(5), { col: 6, rules: [{ f: 'LEFT({c},1)="1"', dx: DX.red }, { f: 'LEFT({c},1)="2"', dx: DX.amber }, { f: 'OR(LEFT({c},1)="4",LEFT({c},1)="5")', dx: DX.green }] }] });
    // a sheet per form: lots' forms, then assets' forms
    var byForm = {}, order = [];
    lotList.map(function (x) { return { w: x, x: x.pre }; }).concat(list.map(function (a) { return { w: a, x: a.pre }; })).forEach(function (r) {
      if (!r.x) return; if (!byForm[r.x.f]) { byForm[r.x.f] = []; order.push(r.x.f); } byForm[r.x.f].push(r);
    });
    order.forEach(function (fid) {
      var rs = byForm[fid], cur = formById(fid), qs = [], seen = {};
      var addQ = function (it) { if (it.t !== 'head' && it.t !== 'sig' && !seen[it.id]) { seen[it.id] = 1; qs.push(it); } };
      (cur ? cur.items : []).forEach(addQ); rs.forEach(function (r) { r.x.items.forEach(addQ); });
      var isLot = rs[0].w.k === 'lot';
      var base = isLot ? [{ h: 'Lot on plan', w: 16 }, { h: 'Landholder', w: 20 }] : [{ h: 'Asset ID', w: 20 }, { h: 'Name', w: 24 }, { h: 'Lot on plan', w: 16 }];
      base = base.concat([{ h: 'Status', w: 11 }, { h: 'Date', w: 17 }, { h: 'Inspector', w: 16 }]);
      var qcols = qs.map(function (it) { var h = it.q + (it.unit ? ' (' + it.unit + ')' : '') + (it.t === 'photo' ? ' (photos)' : ''); return { h: h, w: Math.min(34, Math.max(12, Math.round(h.length * 0.6) + 4)) }; });
      var sh = { name: X.sheetName(rs[0].x.fn, used), freeze: isLot ? 1 : 2, headHt: 48, pre: head(rs[0].x.fn, 'One row per ' + (isLot ? 'lot' : 'asset') + ', one column per question. Photos: the number taken.'),
        cols: base.concat(qcols, [{ h: 'Comments', w: 44 }, { h: 'Addenda', w: 50 }, { h: 'Photos', w: 8 }, { h: 'Latitude', w: 12 }, { h: 'Longitude', w: 12 }]),
        rows: rs.map(function (r) {
          var x = r.x, w = r.w, mine = {}; x.items.forEach(function (it) { mine[it.id] = it; });
          var cm = x.items.filter(function (it) { return x.c[it.id]; }).map(function (it) { return it.q + ': ' + x.c[it.id]; }).join('\n');
          var lot = isLot ? w : lotOf(w, l);
          var lead = isLot ? [t(w.lp, ST.bold), t(w.lh)] : [t(code(w, l), ST.bold), t(w.name), t(w.lot)];
          return lead.concat([t(x.st === 'done' ? 'Complete' : 'Draft'), dt(x.t1 || x.t0), t(x.by)], qs.map(function (it) {
            if (!mine[it.id] || !lib.answered(it, x)) return t('');
            var v = x.a[it.id];
            if (it.t === 'num') { var f = parseFloat(v); return isFinite(f) ? n(f) : t(String(v)); }
            if (it.t === 'photo') return n((x.p[it.id] || []).length);
            return t(lib.answerText(it, x));
          }), [t(cm), t(addsFor(w).map(addLine).join('\n')), n(photoCount(x)), n(w.lat), n(w.lon)]);
        }) };
      sh.cf = [{ col: base.length - 3, rules: [{ f: '{c}="Draft"', dx: DX.amber }, { f: '{c}="Complete"', dx: DX.green }] }];
      sheets.push(sh);
    });
    // every addendum
    var adds = [];
    lotList.concat(list).forEach(function (w) { addsFor(w).forEach(function (e) { adds.push({ w: w, e: e }); }); });
    if (adds.length) sheets.push({ name: X.sheetName('Addenda', used), freeze: 1, pre: head('Addenda', 'Corrections made after a lot was locked. The record keeps what was captured; each addendum is beside it.'),
      cols: [{ h: 'Record', w: 20 }, { h: 'Lot on plan', w: 16 }, { h: 'Date', w: 17 }, { h: 'By', w: 16 }, { h: 'Corrects', w: 28 }, { h: 'Recorded', w: 28 }, { h: 'Correction', w: 28 }, { h: 'Why', w: 44 }, { h: 'Photos', w: 8 }],
      rows: adds.map(function (r) { var e = r.e, isLot = r.w.k === 'lot'; return [t(isLot ? r.w.lp : code(r.w, l), ST.bold), t(isLot ? r.w.lp : r.w.lot), dt(e.t), t(e.by), t(e.qn), t(e.was), t(e.now), t(e.why), n((e.ph || []).length)]; }) });
    return X.book(sheets).then(function (b) { GC.saveBlob(b, (title + ' ' + new Date(made).toISOString().slice(0, 10)).replace(/[\\/:*?"<>|]+/g, ' ') + '.xlsx'); });
  }

  // ---------- on the map ----------
  function render(l, v) {
    var as = assets(l), lotStageBy = {};
    lots(l).forEach(function (lot) {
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
      var s = aStage(a, lotOf(a, l)), t = typeOf(a.ty), col = s === 'void' ? '#9aa0a6' : s === 'todo' ? '#ffffff' : s === 'lock' ? '#1e63d6' : s === 'cap' ? '#2e9e44' : '#f29900';
      if (a.geom) {
        var flip = function (q2) { return [q2[1], q2[0]]; };
        var shp = a.geom.type === 'Polygon' ? L.polygon(a.geom.coordinates[0].map(flip), { pane: v.pn, renderer: v.renderer, gcl: l.id, color: '#6d4c41', weight: 3, fillColor: '#6d4c41', fillOpacity: 0.15, interactive: false })
          : L.polyline(a.geom.coordinates.map(flip), { pane: v.pn, renderer: v.renderer, gcl: l.id, color: '#6d4c41', weight: 4, interactive: false });
        shp._gcWp = a; v.group.addLayer(shp);
      }
      var ic = L.divIcon({ className: 'dl-pin', iconSize: [24, 24], iconAnchor: [12, 12], html: '<span style="--c:' + col + '"' + (s === 'todo' ? ' class="todo"' : '') + '>' + esc(t.s) + '</span>' });
      var m = L.marker([a.lat, a.lon], { pane: v.pn, icon: ic, interactive: false, keyboard: false, gcV: true, gcDot: col, gcR: v.renderer, gcl: l.id });
      m._gcWp = a; v.group.addLayer(m);
      if (map.getZoom() >= 17) v.labels.push({ ll: L.latLng(a.lat, a.lon), text: code(a, l).replace(/^.*-A/, 'A') + (a.name ? ' ' + a.name : ''), kind: 'right', box: true, dx: 14, dy: 0 });
    });
  }
  /** Draws the layer onto a canvas (map sketches, the PDF report's maps, plan sheets: js/maprender.js). px(lat, lon) → [x, y]. */
  function paint(x, px, k, l) {
    var path = function (ring) { ring.forEach(function (q2, i) { var p = px(q2[1], q2[0]); if (i) x.lineTo(p[0], p[1]); else x.moveTo(p[0], p[1]); }); };
    var label = function (t, p, col, size) { x.font = '700 ' + Math.round(size * k) + 'px Helvetica, Arial, sans-serif'; x.textAlign = 'center'; x.textBaseline = 'middle'; x.lineWidth = 3 * k; x.strokeStyle = 'rgba(255,255,255,.92)'; x.strokeText(t, p[0], p[1]); x.fillStyle = col; x.fillText(t, p[0], p[1]); };
    lots(l).forEach(function (lot) {
      var c = LOT_ST[lotStage(lot, l)].c;
      x.save(); x.beginPath(); rings(lot.geom).forEach(function (poly) { poly.forEach(function (r) { path(r); x.closePath(); }); });
      x.globalAlpha = 0.08; x.fillStyle = c; x.fill('evenodd'); x.globalAlpha = 1; x.lineWidth = 2.5 * k; x.strokeStyle = c; x.stroke(); x.restore();
      x.save(); label(lot.lp, px(lot.lat, lot.lon), '#202124', 12); x.restore();
    });
    assets(l).forEach(function (a) {
      if (a.void) return;
      x.save();
      if (a.geom) { x.beginPath(); if (a.geom.type === 'Polygon') { path(a.geom.coordinates[0]); x.closePath(); x.globalAlpha = 0.18; x.fillStyle = '#6d4c41'; x.fill(); x.globalAlpha = 1; } else path(a.geom.coordinates); x.lineWidth = 3.5 * k; x.strokeStyle = '#6d4c41'; x.stroke(); }
      var p = px(a.lat, a.lon), r = 8 * k; x.fillStyle = '#6d4c41'; x.strokeStyle = '#fff'; x.lineWidth = 2 * k; x.beginPath(); x.rect(p[0] - r, p[1] - r, 2 * r, 2 * r); x.fill(); x.stroke();
      x.fillStyle = '#fff'; x.font = '700 ' + Math.round(9 * k) + 'px Helvetica, Arial, sans-serif'; x.textAlign = 'center'; x.textBaseline = 'middle'; x.fillText(typeOf(a.ty).s, p[0], p[1] + 0.5 * k);
      x.restore();
    });
  }
  /** A tap on a lot or an asset on the map. */
  function inspect(l, w) {
    if (w.k === 'lot') {
      var d = document.createElement('div'), s = lotStage(w, l), as = assetsOf(w, l).filter(function (a) { return !a.void; });
      d.innerHTML = '<p>' + chip(s) + '</p><table class="gb-data"><tr><td>Landholder</td><td>' + esc(w.lh || '—') + '</td></tr><tr><td>Assets</td><td>' + as.length + '</td></tr>' + (w.ch ? '<tr><td>Chainage</td><td>' + esc(w.ch) + '</td></tr>' : '') + '</table><div class="row-btns"><button class="btn primary">Open the lot</button></div>';
      d.querySelector('button').onclick = function () { GC.closeInspector(); lotScreen(w); };
      GC.card.open({ ll: L.latLng(w.lat, w.lon), title: w.lp, sub: 'Dilapidation · lot', body: d, target: w.geom, at: [w.lon, w.lat], zoom: L.geoJSON(w.geom).getBounds() });
      return;
    }
    var e = document.createElement('div'), lot = lotOf(w, l), st2 = aStage(w, lot);
    e.innerHTML = '<p>' + aChip(st2) + '</p><table class="gb-data"><tr><td>Type</td><td>' + esc(typeOf(w.ty).n) + '</td></tr>' + (w.name ? '<tr><td>Name</td><td>' + esc(w.name) + '</td></tr>' : '') + '<tr><td>Lot</td><td>' + esc(w.lot) + (lot && lot.lh ? ' · ' + esc(lot.lh) : '') + '</td></tr>' +
      (condOf(w.pre) ? '<tr><td>Condition</td><td>' + esc(CONDS[condOf(w.pre) - 1]) + '</td></tr>' : '') + '</table><div class="row-btns"><button class="btn primary">Open the asset</button></div>';
    e.querySelector('button').onclick = function () { GC.closeInspector(); assetScreen(w, lot ? function () { lotScreen(lot); } : null); };
    GC.card.open({ ll: L.latLng(w.lat, w.lon), title: code(w, l), sub: 'Dilapidation · ' + typeOf(w.ty).n, body: e, target: w.geom || { type: 'Point', coordinates: [w.lon, w.lat] }, at: [w.lon, w.lat] });
  }
  function describe(l) { var n = lots(l).length, m = assets(l).length; return n + ' lot' + (n === 1 ? '' : 's') + ' · ' + m + ' asset' + (m === 1 ? '' : 's'); }

  // ---------- wiring ----------
  var btn = $('btn-dilap'); if (btn) btn.onclick = function () { if (GC.ui) GC.ui.close(); open(); };
  apply();
  GC.dilap = { lib: { TYPES: TYPES, LOT_ST: LOT_ST, A_ST: A_ST, CONDS: CONDS, typeOf: typeOf, code: code, condOf: condOf, photoCount: photoCount, lotStage: lotStage, aStage: aStage, lots: lots, assets: assets, assetsOf: assetsOf, lotOf: lotOf, rings: rings, sealCheck: sealCheck, addsFor: addsFor, addLine: addLine, me: me, forms: forms },
    paint: paint, on: on, apply: apply, open: open, layer: layer, render: render, inspect: inspect, describe: describe, addParcel: addParcel, lotScreen: lotScreen, assetScreen: assetScreen,
    _test: { addLots: addLots, crossed: crossed, starters: starters, addStarters: addStarters, newAsset: newAsset, markDone: markDone, code: code, condOf: condOf, lotStage: lotStage, aStage: aStage, lots: lots, assets: assets, inside: inside, xlsx: xlsx, rowsOf: rowsOf, fillPre: fillPre, addendum: addendum, seal: seal, sealCheck: sealCheck } };
})(window);
