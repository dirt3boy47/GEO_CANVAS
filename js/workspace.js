/* GeoCanvas web — workspaces: one shared team workspace, and private jobs.
   Team workspace: a single shared project per team (id "ws" + team id). Joining a team opens it; it syncs and
   live-updates for everyone.
   Private jobs: projects kept on this device only (never synced, never live-updated), started empty or from a
   snapshot of the team workspace. "Send to team" merges the job's changes into the team workspace: against the
   snapshot it started from (or its last send), so only what changed in the job is applied, item by item for drawings,
   tracks and actions, and changes others made meanwhile are kept. Team projects from before workspaces stay as they
   were, listed under "Older team projects" with Copy into team workspace. */
(function (global) {
  'use strict';
  var GC = global.GC, Ink = global.Ink, $ = GC.$, esc = GC.esc, map = GC.map;
  var BASE = 'base.json';

  function cloudOn() { return !!(GC.cloud && GC.cloud.on() && GC.cloud.team()); }
  function wsId() { var t = cloudOn() && GC.cloud.team(); return t ? 'ws' + String(t.id).toLowerCase().replace(/[^0-9a-z]/g, '') : null; }
  function isWs(p) { return !!p && !!wsId() && p.id === wsId(); }
  function isJob(p) { return !!(p && p.job); }
  function load(id) { return (GC.lightStart ? GC.lightStart(id) : Promise.resolve()).then(function () { return Store.loadProject(id); }).then(function (p) { return p; }, function () { return null; }); } // a phone: light start (js/panels.js)

  // ---------- the team workspace ----------
  function create(id) {
    var t = GC.cloud.team(), p = GC.newProject((t && t.name ? t.name : 'Team') + ' workspace'), c = map.getCenter();
    p.id = id; p.view = { lat: c.lat, lon: c.lng, zoom: map.getZoom() };
    if (GC.project && !isJob(GC.project)) { p.view = GC.project.view || p.view; p.basemap = GC.project.basemap || p.basemap; }
    return Store.saveProject(p, null).then(function () { return p; });
  }
  /** The team workspace on this device, fetched from the cloud or made the first time. */
  function ensureWs() {
    var id = wsId(); if (!id) return Promise.resolve(null);
    return load(id).then(function (p) {
      if (p) return p;
      return GC.cloud.remoteList().then(function (list) {
        return (list || []).some(function (x) { return x.id === id; }) ? GC.cloud.download(id) : create(id);
      }, function () { return create(id); });
    });
  }
  function openTeam() {
    if (!wsId()) return Promise.resolve(null);
    GC.busy('Opening the team workspace…');
    return GC.saveNow().then(ensureWs).then(function (p) {
      GC.busy(null);
      if (p && (!GC.project || GC.project.id !== p.id)) GC.openProject(p);
      return p;
    }, function (e) { GC.busy(null); GC.toast(e.message, 'err'); return null; });
  }
  /** Joining a team: projects made on this device before stay private jobs (nothing uploads by surprise);
      the team workspace opens. */
  function onJoin() {
    var ws = wsId();
    return Store.listProjects().then(function (list) {
      return Promise.all(list.filter(function (m) { return m.id !== ws && !m.cloud && !m.cloudOff && !m.library && !/^mylib/.test(m.id); }).map(function (m) {
        return load(m.id).then(function (p) {
          if (!p) return;
          if (!p.notes && p.layers.every(function (l) { return l.kind === 'drawing' && !l.items.length; })) return Store.deleteProject(p.id); // an untouched, empty start-up project: nothing to keep
          if (!GC.cloud.signedIn()) p.cloudOff = true;
          p.job = p.job || { created: p.created || Date.now(), from: null, sent: 0, base: {} };
          if (GC.project && GC.project.id === p.id) { if (p.cloudOff) GC.project.cloudOff = true; GC.project.job = p.job; }
          if (!p.cloudOff) GC.cloud.touch(p.id);
          return Store.saveProject(p, {});
        });
      }));
    }).then(openTeam);
  }

  // ---------- private jobs ----------
  function clean(o) { return JSON.parse(JSON.stringify(o, function (k, v) { return k && k.charAt(0) === '_' ? undefined : v; })); }
  function copyFiles(from, to, layers) {
    var lids = layers.filter(function (l) { return l.hasSources; }).map(function (l) { return l.id; }).concat(['_photos']);
    return Promise.all(lids.map(function (lid) {
      return Store.getFiles(from, lid).then(function (fs) {
        return Store.fileNames(to, lid).then(function (have) {
          var got = {}; have.forEach(function (n) { got[n] = true; });
          return Promise.all(fs.filter(function (f) { return !got[f.name]; }).map(function (f) { return Store.putFile(to, lid, f.name, f.data); }));
        });
      });
    }));
  }
  /** A new private job, empty or starting from a copy of the team workspace. */
  function newJob(name, fromTeam) {
    GC.busy(fromTeam ? 'Copying the team workspace…' : 'Creating the job…');
    return GC.saveNow().then(function () { return fromTeam && wsId() ? ensureWs() : null; }).then(function (ws) {
      var p = GC.newProject(name), c = map.getCenter();
      if (!GC.cloud.signedIn()) p.cloudOff = true; // signed in: the job follows you to your other devices (your private space)
      p.job = { created: Date.now(), from: ws ? ws.id : null, sent: 0, base: {} };
      p.view = { lat: c.lat, lon: c.lng, zoom: map.getZoom() };
      var go = Promise.resolve();
      if (ws) {
        var have = ws.layers.filter(function (l) { return l.kind !== 'stub'; }); // shelf layers not on this device stay out of the job
        p.layers = clean(have); p.view = ws.view || p.view; p.basemap = ws.basemap || p.basemap; p.notes = ws.notes || '';
        p.activeLayer = (p.layers.filter(function (l) { return l.kind === 'drawing'; }).pop() || {}).id || null;
        if (!p.layers.length) { var d = GC.newProject('x').layers[0]; p.layers = [d]; p.activeLayer = d.id; }
        p.job.base = fingerprint(have);
        go = copyFiles(ws.id, p.id, have);
      }
      return go.then(function () { return Store.saveProject(p, null); }).then(function () { GC.busy(null); GC.openProject(p); return p; });
    }, function (e) { GC.busy(null); throw e; });
  }

  // three-way merge of a job into the team workspace (mine wins where both changed the same thing). The job keeps a
  // fingerprint of what it started from (or last sent): a hash per layer, per layer's settings and per item. It travels
  // with the job (project details), so Send to team works from any of your devices.
  var COLL = { drawing: ['items', function (it) { return it.id; }], track: ['tracks', function (t) { return 's' + t.started; }], waypoints: ['waypoints', function (w) { return w.time != null ? 't' + w.time : 'j' + JSON.stringify(w); }], permits: ['permits', function (p) { return p.id; }] };
  function sig(o) { return JSON.stringify(clean(o)); }
  function h(o) { return GC.cloud.hash(sig(o)); }
  function hp(l) { var c = COLL[l.kind], o = {}; for (var k in l) if (!c || k !== c[0]) o[k] = l[k]; return h(o); }
  /** { layerId: { s: layer hash, p: settings hash, i: { itemKey: item hash } } } */
  function fingerprint(layers) {
    var fp = {};
    (layers || []).forEach(function (l) {
      var e = { s: h(l), p: hp(l) }, c = COLL[l.kind];
      if (c) { e.i = {}; (l[c[0]] || []).forEach(function (x) { e.i[c[1](x)] = h(x); }); }
      fp[l.id] = e;
    });
    return fp;
  }
  function mergeColl(b, m, t, st) {
    var c = COLL[m.kind], f = c[0], key = c[1];
    var out = hp(m) !== (b ? b.p : null) ? clean(m) : clean(t);
    var bi = (b && b.i) || {}, mi = {};
    (m[f] || []).forEach(function (x) { mi[key(x)] = x; });
    var items = [], seen = {};
    (t[f] || []).forEach(function (x) {
      var k = key(x); seen[k] = true;
      var mine = mi[k], base = bi[k];
      if (mine && h(mine) !== base) { items.push(m.kind === 'permits' && GC.permits && h(x) !== base ? GC.permits.combine(clean(mine), x) : clean(mine)); if (h(mine) !== h(x)) st.changed++; } // I changed it (a permit changed on both: both logs)
      else if (!mine && base != null) { if (h(x) === base) st.removed++; else items.push(x); } // I deleted it (unless they edited it)
      else items.push(x);
    });
    (m[f] || []).forEach(function (x) { var k = key(x); if (!seen[k] && (bi[k] == null || h(x) !== bi[k])) { items.push(clean(x)); st.added++; } }); // new in my job
    out[f] = items;
    return out;
  }
  /** Counts what changed in a collection layer between the fingerprint and mine (for the summary). */
  function countItems(b, m, st) {
    var c = COLL[m.kind]; if (!c) return;
    var f = c[0], key = c[1], bi = (b && b.i) || {}, mk = {};
    (m[f] || []).forEach(function (x) { var k = key(x); mk[k] = 1; if (bi[k] == null) st.added++; else if (bi[k] !== h(x)) st.changed++; });
    Object.keys(bi).forEach(function (k) { if (!mk[k]) st.removed++; });
  }
  /** Applies a job's changes (mine vs its fingerprint) to the team's layers. Returns { layers, st }. */
  function apply(fp, mine, team) {
    var st = { layersAdded: 0, layersChanged: 0, layersRemoved: 0, added: 0, changed: 0, removed: 0 };
    var M = {}; mine.forEach(function (l) { M[l.id] = l; });
    var out = team.slice(), idx = function (id) { for (var i = 0; i < out.length; i++) if (out[i].id === id) return i; return -1; };
    mine.forEach(function (m) {
      var b = fp[m.id], i = idx(m.id), t = i >= 0 ? out[i] : null;
      if (b && h(m) === b.s) return; // untouched in the job
      if (!t) { out.push(clean(m)); st.layersAdded++; if (COLL[m.kind]) st.added += (m[COLL[m.kind][0]] || []).length; return; } // new in my job (or deleted by the team after I changed it)
      var th = h(t);
      if (b && th === b.s) { out[i] = clean(m); st.layersChanged++; countItems(b, m, st); return; } // only I changed it
      if (COLL[m.kind]) { var c = mergeColl(b, m, t, st); if (h(c) !== th) { out[i] = c; st.layersChanged++; } return; }
      out[i] = clean(m); st.layersChanged++; // both changed a map layer: mine wins
    });
    Object.keys(fp).forEach(function (lid) { if (M[lid]) return; var i = idx(lid); if (i >= 0 && h(out[i]) === fp[lid].s) { out.splice(i, 1); st.layersRemoved++; } }); // deleted in the job
    return { layers: out, st: st };
  }
  function summary(st) {
    var bits = [];
    if (st.layersAdded) bits.push(st.layersAdded + ' new layer' + (st.layersAdded > 1 ? 's' : ''));
    if (st.added) bits.push(st.added + ' new item' + (st.added > 1 ? 's' : ''));
    if (st.changed) bits.push(st.changed + ' changed');
    if (st.removed) bits.push(st.removed + ' removed');
    if (st.layersRemoved) bits.push(st.layersRemoved + ' layer' + (st.layersRemoved > 1 ? 's' : '') + ' removed');
    if (!bits.length && st.layersChanged) bits.push(st.layersChanged + ' layer' + (st.layersChanged > 1 ? 's' : '') + ' updated');
    return bits.join(', ');
  }
  /** Sends a job's changes into the team workspace. */
  function sendToTeam(jobId) {
    if (!wsId()) { GC.toast('Join a team first (☁).', 'warn'); return Promise.resolve(null); }
    GC.busy('Sending to the team workspace…');
    var job, base, res;
    return GC.saveNow().then(function () { return load(jobId); }).then(function (p) {
      job = p; if (!job) throw new Error('That job is not on this device.');
      return job.job.base ? null : Store.getFile(job.id, '_job', BASE).then(null, function () { return null; }); // jobs from before kept a full copy
    }).then(function (b) {
      base = job.job.base || fingerprint(b ? JSON.parse(b) : []);
      return ensureWs();
    }).then(function (ws) {
      return copyFiles(job.id, ws.id, job.layers).then(function () { return ws; });
    }).then(function (ws) {
      var mine = clean(job.layers);
      if (GC.project && GC.project.id === ws.id) { // the workspace is open here: change it in place
        res = apply(base, mine, GC.project.layers);
        GC.project.layers = res.layers; GC.markAllDirty(); GC.openProject(GC.project);
        return GC.saveNow();
      }
      return GC.cloud.edit(ws.id, function (w) { res = apply(base, mine, w.layers); w.layers = res.layers; return null; });
    }).then(function () {
      job.job = Object.assign({}, job.job, { sent: Date.now(), base: fingerprint(job.layers) }); // next time, only what changes after this
      if (GC.project && GC.project.id === job.id) { GC.project.job = job.job; GC.markDirty(); }
      else if (GC.cloud.signedIn()) GC.cloud.touch(job.id);
      return Store.saveProject(job, {});
    }).then(function () {
      GC.busy(null);
      var s = summary(res.st);
      GC.toast(s ? 'Sent to the team workspace: ' + s + '.' : 'Nothing new to send: the team workspace already has this job’s work.', null, 6000);
      return res.st;
    }, function (e) { GC.busy(null); GC.toast(e.message, 'err'); return null; });
  }
  /** An older team project's layers, copied into the team workspace as new layers. */
  function copyIntoTeam(id) {
    GC.busy('Copying into the team workspace…');
    var src;
    return GC.saveNow().then(function () { return load(id); }).then(function (p) { return p || GC.cloud.download(id); }).then(function (p) {
      src = p; return ensureWs();
    }).then(function (ws) {
      return copyFiles(src.id, ws.id, src.layers).then(function () {
        var have = {}, res;
        var add = function (layers) { var out = layers.slice(); clean(src.layers).forEach(function (l) { if (!out.some(function (x) { return x.id === l.id; })) { l.name = l.name + ' (' + src.name + ')'; out.push(l); } }); return out; };
        if (GC.project && GC.project.id === ws.id) { GC.project.layers = add(GC.project.layers); GC.markAllDirty(); GC.openProject(GC.project); return GC.saveNow(); }
        return GC.cloud.edit(ws.id, function (w) { w.layers = add(w.layers); return null; });
      });
    }).then(function () { GC.busy(null); GC.toast('“' + src.name + '” copied into the team workspace.'); }, function (e) { GC.busy(null); GC.toast(e.message, 'err'); });
  }

  // ---------- copying the team workspace's layers to another team (e.g. a sub-contractor's) ----------
  function canCopyOut() { var t = GC.cloud.team(); return !!(GC.cloud.signedIn() && t && (t.role === 'owner' || t.role === 'admin')); }
  function teamWsId(t) { return 'ws' + String(t.id).toLowerCase().replace(/[^0-9a-z]/g, ''); }
  function libOf(t) { return 'mylib' + String(t.id).replace(/[^0-9a-z]/gi, ''); }
  function setTeam(t) { GC.settings.cloud.team = t; GC.saveSettings(); GC.cloud.refresh(); }
  /** Asks the server to copy stored data (layer data, photos, map pieces) from one project into another, in batches. */
  function copyBlobs(from, to, hashes, space) {
    var list = (hashes || []).filter(Boolean), at = 0;
    var next = function () {
      if (at >= list.length) return Promise.resolve();
      var part = list.slice(at, at + 400); at += 400;
      return GC.cloud.api('POST', 'projects/' + to + '/copyfrom', { from: from, hashes: part }, { space: space, timeout: 120000 }).then(next);
    };
    return next();
  }
  /**
   * Copies layers of the open team workspace into another team's workspace (made when it has none). Layers from My maps
   * come along: CAD drawings and online maps go into the workspace itself; plans and GeoPDFs into that team's My maps.
   * Stored data is copied on the server, so nothing big is uploaded again. A layer copied before is replaced (send again
   * to update), other layers there are kept. Back in this team afterwards. → { layers, maps, skipped: [names] }
   */
  function copyToTeam(tgt, lids) {
    var me = GC.cloud.team(), src = GC.project, skipped = [], toLib = [];
    if (!isWs(src)) return Promise.reject(new Error('Open the team workspace first.'));
    var layers = clean(src.layers.filter(function (l) { return lids.indexOf(l.id) >= 0; })).map(function (l) {
      if (l.kind === 'stub' && !l.stubGeo) { l.kind = l.stubOf; delete l.stubOf; } // a shelf layer with nothing left in the cloud (a map reference, a GeoPDF's sheet list): whole as it is
      if (l.kind !== 'libmap') return l; // (shelf layers whose data is in the cloud are copied there)
      var m = GC.mymaps && GC.mymaps.get(l.ref); if (!m) { skipped.push(l.name); return null; }
      if (m.kind === 'cad' || m.kind === 'service') { // small enough to live in the workspace itself
        var c = clean(m); c.id = l.id; c.name = l.name; c.visible = l.visible; c.opacity = l.opacity; ['folder', 'cadOff', 'hideFills', 'mono', 'showText', 'blend'].forEach(function (k) { if (l[k] != null) c[k] = l[k]; }); delete c.libRef;
        return c;
      }
      toLib.push(m); return l; // a plan or GeoPDF: into the other team's My maps, the reference stays
    }).filter(Boolean);
    var srcMan = null, libMan = null, ws = null, tws = teamWsId(tgt);
    GC.busy('Copying to “' + tgt.name + '”…');
    return GC.saveNow().then(function () { return GC.cloud.run(true); }).then(function () {
      return Promise.all([GC.cloud.api('GET', 'projects/' + src.id), toLib.length ? GC.cloud.api('GET', 'projects/' + libOf(me)).catch(function () { return null; }) : null]);
    }).then(function (r) {
      srcMan = r[0] && r[0].manifest; libMan = r[1] && r[1].manifest;
      if (!srcMan) throw new Error('This workspace is not in the cloud yet: wait for it to sync, then copy again.');
      setTeam(tgt); // from here on, everything goes into the other team
      return copyBlobs(src.id, tws, srcMan.blobs, tgt.id);
    }).then(function () { return ensureWs(); }).then(function (p) {
      ws = p; return copyFiles(src.id, ws.id, layers);
    }).then(function () {
      return GC.cloud.edit(ws.id, function (w) {
        var ids = {}; layers.forEach(function (l) { ids[l.id] = 1; });
        var fresh = w.layers.every(function (l) { return ids[l.id] || (l.kind === 'drawing' && !(l.items || []).length); }); // a new, empty workspace: drop its empty starter layer
        w.layers = w.layers.filter(function (l) { return !ids[l.id] && !(fresh && l.kind === 'drawing' && !(l.items || []).length); }).concat(layers);
        if (!w.layers.some(function (l) { return l.id === w.activeLayer; })) w.activeLayer = (w.layers.filter(function (l) { return l.kind === 'drawing'; }).pop() || {}).id || null;
        if (!w.view || !w.layers.some(function (l) { return !ids[l.id] && l.kind !== 'drawing'; })) { w.view = src.view; w.basemap = src.basemap; }
        return null; // everything changed
      });
    }).then(function (w) {
      // it must now be in the other team's cloud; if not, don't leave a copy that could later sync into this team
      if (!w || !w.cloud || w.cloud.team !== tgt.id) return Store.deleteProject(ws.id).then(function () { throw new Error('the copy could not be uploaded to “' + tgt.name + '” (check the internet connection and try again).'); });
      if (!toLib.length) return null;
      var tl = libOf(tgt);
      return copyBlobs(libOf(me), tl, libMan ? libMan.blobs : [], tgt.id).then(function () {
        return Store.loadProject(tl).catch(function () { return GC.cloud.download(tl).catch(function () { return null; }); });
      }).then(function (lp) {
        var add = function (L0) { var ids = {}; toLib.forEach(function (m) { ids[m.id] = 1; }); return L0.filter(function (m) { return !ids[m.id]; }).concat(clean(toLib)); };
        var save = lp ? Promise.resolve() : Store.saveProject({ id: tl, name: 'My maps', library: true, created: Date.now(), modified: Date.now(), notes: JSON.stringify({ folders: [] }), view: src.view, basemap: 'qld', activeLayer: null, layers: [] }, null);
        return save.then(function () { return GC.cloud.edit(tl, function (x) { x.layers = add(x.layers); return null; }); }).then(function (x) {
          if (!x || !x.cloud || x.cloud.team !== tgt.id) return Store.deleteProject(tl).then(function () { skipped = skipped.concat(toLib.map(function (m) { return m.name + ' (My maps upload failed)'; })); toLib = []; });
        });
      });
    }).then(function () {
      setTeam(me); if (GC.mymaps) GC.mymaps.load(true);
      GC.busy(null);
      return { layers: layers.length, maps: toLib.length, skipped: skipped };
    }, function (e) {
      if (GC.cloud.team() && GC.cloud.team().id !== me.id) { setTeam(me); if (GC.mymaps) GC.mymaps.load(true); }
      GC.busy(null); throw e;
    });
  }
  /** Choose the team (or make one) and the layers. */
  function copyOutDialog() {
    var me = GC.cloud.team(), others = ((GC.settings.cloud || {}).teams || []).filter(function (t) { return t.id !== me.id; });
    var ls = GC.project.layers.slice().reverse();
    var kindOf = function (l) { return GC.kindLabel(l) || l.kind; };
    GC.modal('<h2>Copy to another team</h2><p class="sub">Copies layers of “' + esc(me.name) + '” into another team’s workspace, e.g. a sub-contractor’s: with their photos, files and map sheets. That team works on its own copy; copy again later to update the layers you sent (they are replaced, the rest of their workspace is kept).</p>' +
      '<label class="field">To the team<select id="co-team">' + others.map(function (t) { return '<option value="' + esc(t.id) + '">' + esc(t.name) + '</option>'; }).join('') + '<option value="__new">+ Create a new team…</option></select></label>' +
      '<div class="cam-lbl">Layers <small id="co-n"></small> <button class="link" id="co-all">All</button> <button class="link" id="co-none">None</button></div>' +
      '<div class="list co-list">' + ls.map(function (l) { return '<label class="item"><input type="checkbox" data-id="' + esc(l.id) + '" checked><div class="grow"><b>' + esc(l.name) + '</b><small>' + esc(kindOf(l)) + (l.folder ? ' · ' + esc(l.folder) : '') + '</small></div></label>'; }).join('') + '</div>' +
      '<p class="fail" hidden></p><div class="actions"><button class="btn" data-a="no">Cancel</button><button class="btn primary" data-a="go">Copy</button></div>',
    function (el, close) {
      var q = function (x) { return el.querySelector(x); }, boxes = el.querySelectorAll('.co-list input');
      var count = function () { var n = [].filter.call(boxes, function (b) { return b.checked; }).length; q('#co-n').textContent = n + ' of ' + boxes.length; return n; };
      count(); el.querySelector('.co-list').onchange = count;
      q('#co-all').onclick = function () { [].forEach.call(boxes, function (b) { b.checked = true; }); count(); };
      q('#co-none').onclick = function () { [].forEach.call(boxes, function (b) { b.checked = false; }); count(); };
      if (!others.length) q('#co-team').value = '__new';
      q('[data-a=no]').onclick = close;
      q('[data-a=go]').onclick = function () {
        var msg = q('.fail'), lids = [].filter.call(boxes, function (b) { return b.checked; }).map(function (b) { return b.getAttribute('data-id'); });
        if (!lids.length) { msg.hidden = false; msg.textContent = 'Tick at least one layer.'; return; }
        var pickTeam = q('#co-team').value === '__new'
          ? GC.prompt('New team', '', 'e.g. Green Arbor (arborist)', 'Create').then(function (n) { if (!n) return null; return GC.cloud.api('POST', 'teams', { name: n }).then(function (r) { var t = r.team; GC.settings.cloud.teams = (GC.settings.cloud.teams || []).concat([t]); GC.saveSettings(); return t; }); })
          : Promise.resolve(others.filter(function (t) { return t.id === q('#co-team').value; })[0]);
        close();
        pickTeam.then(function (t) {
          if (!t) { copyOutDialog(); return; }
          return copyToTeam(t, lids).then(function (r) { done(t, r); });
        }).catch(function (e) { GC.toast('Could not copy: ' + e.message, 'err', 9000); });
      };
    });
  }
  function done(t, r) {
    var boss = t.role === 'owner' || t.role === 'admin';
    GC.modal('<h2>Copied to “' + esc(t.name) + '”</h2><p class="sub">' + r.layers + ' layer' + (r.layers === 1 ? '' : 's') + ' are in its team workspace' + (r.maps ? ', and ' + r.maps + ' map' + (r.maps === 1 ? '' : 's') + ' in its My maps' : '') + '. You are still working in your own team.' +
      (r.skipped.length ? ' Not copied (not in My maps on this device): ' + esc(r.skipped.join(', ')) + '.' : '') + '</p>' +
      (boss ? '<p class="hint">Invite the sub-contractor with a link: they sign in (or create an account) and land in that team, with only what you copied.</p>' : '') +
      '<div class="actions"><button class="btn" data-a="ok">Done</button><button class="btn" data-a="open">Open “' + esc(t.name) + '”</button>' + (boss ? '<button class="btn primary" data-a="inv">Share invite link</button>' : '') + '</div>',
    function (el, close) {
      el.querySelector('[data-a=ok]').onclick = close;
      el.querySelector('[data-a=open]').onclick = function () { close(); setTeam(GC.settings.cloud.teams.filter(function (x) { return x.id === t.id; })[0] || t); GC.toast('Working in “' + t.name + '”.'); openTeam(); };
      if (boss) el.querySelector('[data-a=inv]').onclick = function () { close(); if (GC.account && GC.account.invite) GC.account.invite(t); };
    });
  }

  // ---------- the Workspaces screen (Projects, when in a team) ----------
  function openList() {
    GC.busy('Checking the team cloud…');
    Promise.all([GC.saveNow().then(Store.listProjects), GC.cloud.remoteList().then(null, function () { return null; }), GC.cloud.remoteList('me').then(null, function () { return null; })]).then(function (r) {
      // private jobs deleted on your other device: a copy here with nothing new goes too; one with changes stays (and says so)
      if (!r[2]) return r;
      var ids = {}; r[2].forEach(function (x) { ids[x.id] = 1; });
      var cand = r[0].filter(function (m) { return m.job && m.cloud && m.cloud.team === 'me' && !ids[m.id] && !(GC.project && GC.project.id === m.id); });
      return Promise.all(cand.map(function (m) { return Store.loadProject(m.id).then(function (p) { return p && GC.cloud.unchanged(p) ? Store.deleteProject(m.id).then(function () { return m.id; }) : null; }, function () { return null; }); })).then(function (del) {
        r[0] = r[0].filter(function (m) { return del.indexOf(m.id) < 0; }); return r;
      });
    }).then(function (r) {
      GC.busy(null);
      var local = r[0], remote = r[1] || [], mine = r[2] || [], ws = wsId(), cur = GC.project && GC.project.id;
      var inMine = {}; mine.forEach(function (x) { inMine[x.id] = 1; });
      var goneHere = function (m) { return !!r[2] && m.job && m.cloud && m.cloud.team === 'me' && !inMine[m.id]; }; // deleted on your other device
      var here = {}; local.forEach(function (m) { here[m.id] = 1; });
      var away = mine.filter(function (x) { return !here[x.id]; }); // private jobs on your other devices
      var awayRow = function (x) { return '<div class="item" data-id="' + esc(x.id) + '" data-away="1"><div class="grow" data-a="openaway"><b>' + esc(x.name) + '</b><small>on your other device' + (x.device ? ' (' + esc(x.device) + ')' : '') + ' · edited ' + GC.fmtTime(x.modified) + ' · ☁ tap to open here</small></div><button class="ib danger" data-a="delaway" title="Delete">' + GC.icon('trash') + '</button></div>'; };
      var myTeams = {}; ((GC.settings.cloud || {}).teams || []).forEach(function (t) { myTeams[t.id] = t.name; });
      var wsLocal = local.filter(function (m) { return m.id === ws; })[0], wsRemote = remote.filter(function (x) { return x.id === ws; })[0];
      var jobs = local.filter(function (m) { return m.job; }).sort(function (a, b) { return (b.modified || 0) - (a.modified || 0); });
      var seen = {}, older = [];
      local.forEach(function (m) { if (m.id !== ws && !m.job && m.cloud && !m.library && !/^mylib/.test(m.id)) { seen[m.id] = 1; older.push({ id: m.id, name: m.name, here: true, t: m.modified, meta: m, foreign: GC.cloud.otherTeam(m) }); } });
      remote.forEach(function (x) { if (x.id !== ws && !seen[x.id] && !/^mylib/.test(x.id)) older.push({ id: x.id, name: x.name, here: false, t: x.modified, by: x.device }); });
      var t = GC.cloud.team(), wsName = (wsLocal && wsLocal.name) || (wsRemote && wsRemote.name) || (t.name + ' workspace');
      var wsT = Math.max(wsLocal ? wsLocal.modified || 0 : 0, wsRemote ? wsRemote.modified || 0 : 0);
      var html = '<h2>Workspaces</h2><p class="sub"><b>' + esc(t.name) + '</b>: one shared team workspace, plus your private jobs on this device.</p>' +
        '<div class="ws-card' + (cur === ws ? ' current' : '') + '" data-ws><div class="ws-ic">☁</div><div class="grow"><b>' + esc(wsName) + '</b><small>Team workspace · live: everyone’s changes appear as they happen' + (wsT ? ' · edited ' + GC.fmtTime(wsT) + (wsRemote && wsRemote.device ? ' by ' + esc(wsRemote.device) : '') : '') + '</small></div>' +
          (canCopyOut() ? '<button class="btn" data-a="copyout" title="Copy its layers into another team’s workspace, e.g. a sub-contractor’s">Copy to another team…</button>' : '') + '<button class="btn primary" data-a="ws">' + (cur === ws ? 'Open' : 'Open') + '</button></div>' +
        '<div class="ws-head">My jobs <small>private · ' + (GC.cloud.signedIn() ? 'on all your devices, no one else’s' : 'on this device only') + ' · the team’s changes don’t come in</small></div><div class="list">' +
        (jobs.length ? jobs.map(function (m) {
          return '<div class="item' + (m.id === cur ? ' current' : '') + '" data-id="' + esc(m.id) + '"><div class="grow" data-a="open"><b>' + esc(m.name) + '</b><small>' + (m.job.from ? 'from the team workspace · ' : '') + 'edited ' + GC.fmtTime(m.modified || m.created) + ' · ' + (m.job.sent ? 'sent to team ' + GC.fmtTime(m.job.sent) : 'not sent yet') + (goneHere(m) ? ' · <b class="ws-gone">deleted on your other device; this copy has changes</b>' : '') + '</small></div>' +
            '<button class="btn" data-a="send">Send to team</button><button class="ib" data-a="ren" title="Rename">' + GC.icon('text') + '</button><button class="ib danger" data-a="del" title="Delete">' + GC.icon('trash') + '</button></div>';
        }).join('') + away.map(awayRow).join('') : (away.length ? away.map(awayRow).join('') : '<p class="hint" style="margin:6px 2px">No private jobs yet. Start one to work offline on your own; send it to the team when it’s ready.' + (GC.cloud.signedIn() ? ' Your jobs follow you to your other devices.' : '') + '</p>')) + '</div>' +
        (older.length ? '<details class="ws-older"><summary>Older team projects (' + older.length + ')</summary><div class="list">' + older.map(function (x) {
          return '<div class="item' + (x.id === cur ? ' current' : '') + '" data-id="' + esc(x.id) + '" data-old="' + (x.here ? 1 : 0) + '"><div class="grow" data-a="openold"><b>' + esc(x.name) + '</b><small>' + (x.foreign ? (myTeams[x.meta.cloud.team] ? 'in your team “' + esc(myTeams[x.meta.cloud.team]) + '” (switch team under ☁ to work in it)' : 'from a team this device has left (kept here only)') : 'team project from before workspaces') + ' · edited ' + GC.fmtTime(x.t) + (x.by ? ' by ' + esc(x.by) : '') + (x.here ? '' : ' · ☁ in the cloud') + '</small></div><button class="btn" data-a="copyin">Copy into team workspace</button><button class="ib danger" data-a="delold" title="Delete">' + GC.icon('trash') + '</button></div>';
        }).join('') + '</div></details>' : '') +
        '<div class="actions"><button class="btn" data-a="close">Close</button><button class="btn primary" data-a="newjob">+ New private job</button></div>';
      GC.modal(html, function (el, close) {
        el.querySelector('[data-a=close]').onclick = close;
        el.querySelector('[data-a=ws]').onclick = function () { close(); openTeam(); };
        el.querySelector('[data-a=newjob]').onclick = function () { close(); askNewJob(); };
        if (el.querySelector('[data-a=copyout]')) el.querySelector('[data-a=copyout]').onclick = function () { close(); copyOutDialog(); };
        el.addEventListener('click', function (e) {
          var it = e.target.closest('[data-id]'), a = e.target.closest('[data-a]'); if (!it || !a) return;
          var id = it.getAttribute('data-id'), act = a.getAttribute('data-a');
          if (act === 'openaway') {
            close(); GC.busy('Opening your job…');
            GC.saveNow().then(function () { return GC.cloud.download(id, 'me'); }).then(function (p) { GC.busy(null); GC.openProject(p); }, function (er) { GC.busy(null); GC.toast(er.message, 'err'); });
            return;
          }
          if (act === 'open' || act === 'openold') {
            close(); if (GC.project && GC.project.id === id) return;
            GC.saveNow().then(function () { return load(id); }).then(function (p) { return p || GC.cloud.download(id); }).then(function (p) { GC.openProject(p); }, function (er) { GC.toast(er.message, 'err'); });
          } else if (act === 'send') { close(); sendToTeam(id).then(function (st) { if (st) openList(); }); }
          else if (act === 'copyin') { close(); copyIntoTeam(id); }
          else if (act === 'delold') { var o = older.filter(function (x) { return x.id === id; })[0]; close(); GC.deleteProject(o.here ? o.meta : { id: id, name: o.name, cloud: {}, remoteOnly: true }); }
          else if (act === 'ren') { close(); load(id).then(function (p) { GC.prompt('Rename job', p.name, 'Name', 'Rename').then(function (n) { if (!n) return; if (GC.project && GC.project.id === id) { GC.project.name = n; $('project-name').textContent = n; GC.markDirty(); } else { p.name = n; Store.saveProject(p, {}); } }); }); }
          else if (act === 'del' || act === 'delaway') {
            var jm = jobs.filter(function (m) { return m.id === id; })[0], ja = away.filter(function (x) { return x.id === id; })[0], jname = (jm || ja || {}).name || 'this job';
            var inCloud = GC.cloud.signedIn() && (!!ja || mine.some(function (x) { return x.id === id; }));
            close();
            GC.confirm('Delete “' + jname + '”?', (inCloud ? 'Your private job is deleted on all your devices.' : 'Your private job is deleted from this device.') + ' Anything not sent to the team is lost (the team workspace is not changed). This cannot be undone.', 'Delete job', true).then(function (y) {
              if (!y) return;
              var after = GC.project && GC.project.id === id ? openTeam() : Promise.resolve();
              after.then(function () {
                var cloudDel = inCloud ? GC.cloud.deleteEverywhere(id, 'me').then(function () { return true; }, function () { return false; }) : Promise.resolve(true);
                return cloudDel.then(function (ok) {
                  return (jm ? Store.deleteProject(id) : Promise.resolve()).then(function () {
                    if (ok) GC.toast('“' + jname + '” deleted' + (inCloud ? ' on all your devices.' : '.'));
                    else GC.toast('“' + jname + '” was deleted here, but the cloud could not be reached: it is still on your other devices. Delete it again when you are online.', 'warn', 9000);
                    openList();
                  });
                });
              });
            });
          }
        });
      });
    }, function (e) { GC.busy(null); GC.toast(e.message, 'err'); });
  }
  function askNewJob() {
    GC.modal('<h2>New private job</h2><p class="sub">A workspace of your own on this device: works offline, and the team’s changes don’t come in while you work. Send it to the team when it’s ready.</p>' +
      '<label class="field">Job name<input type="text" id="nj-name" value="' + esc('Job ' + new Date().toLocaleDateString('en-AU', { day: 'numeric', month: 'short' })) + '"></label>' +
      '<label class="opt"><input type="radio" name="nj-from" value="team" checked> Start from a copy of the team workspace (its layers, actions and maps as they are now)</label>' +
      '<label class="opt"><input type="radio" name="nj-from" value="empty"> Start empty</label>' +
      '<div class="actions"><button class="btn" data-a="no">Cancel</button><button class="btn primary" data-a="yes">Create job</button></div>',
    function (el, close) {
      el.querySelector('[data-a=no]').onclick = close;
      el.querySelector('[data-a=yes]').onclick = function () {
        var n = el.querySelector('#nj-name').value.trim() || 'Job', team = el.querySelector('[name=nj-from]:checked').value === 'team';
        close(); newJob(n, team).then(function (p) { GC.toast('“' + p.name + '” is your private job. The team’s changes won’t come in; Projects › Send to team when you’re done.', null, 7000); }, function (e) { GC.toast(e.message, 'err'); });
      };
    });
  }

  // ---------- which workspace am I in? ----------
  function paintTag() {
    var tag = $('ws-tag'); if (!tag) return;
    var p = GC.project;
    tag.hidden = !(cloudOn() && p && (isWs(p) || isJob(p)));
    tag.className = 'ws-tag ' + (isWs(p) ? 'team' : 'job');
    tag.textContent = isWs(p) ? 'Team · live' : 'Private job';
  }
  var origOpen = GC.openProject;
  GC.openProject = function (p) { var r = origOpen.apply(this, arguments); paintTag(); return r; };
  if ($('ws-tag')) $('ws-tag').onclick = function () { if (cloudOn()) openList(); };

  GC.workspace = { copyToTeam: copyToTeam, copyOutDialog: copyOutDialog, fingerprint: fingerprint, active: cloudOn, id: wsId, isWs: isWs, isJob: isJob, openTeam: openTeam, onJoin: onJoin, newJob: newJob, sendToTeam: sendToTeam, copyIntoTeam: copyIntoTeam, openList: openList, _apply: apply };
  paintTag();
})(window);
