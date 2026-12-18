/* GeoCanvas web — cloud sync with the team's GeoCanvas Worker (worker/index.js, Cloudflare D1).
   The iPad's own storage (IndexedDB) stays the working copy, so everything still works offline; the cloud
   is a shared copy that every device with the team passcode merges with.

   Cloud model: a project is a manifest {meta, order, layers: {layerId: hash}, files, blobs}. Layer data is
   stored as content-addressed blobs; drawings, GPS tracks and waypoints are split into "packs" of items with
   boundaries chosen by item id, so a new stroke re-uploads one small pack, not the whole layer.

   Merging: p.cloud remembers the last synced state (revision plus hashes per layer, per item). On a sync the
   local and cloud versions are compared with that base, three ways: a side that did not change takes the
   other side; when both changed the same drawing/track/waypoint layer, items are merged one by one (strokes
   added on two iPads are both kept); for other layers, and for the same item edited on both, this device wins. */
(function (global) {
  'use strict';
  var GC = global.GC, Store = global.Store, Ink = global.Ink;
  var $ = GC.$, esc = GC.esc;

  // ---------- hashing (cyrb53, two lanes → 106 bits, synchronous so merges need no awaits) ----------
  function cyrb(str, seed) {
    var h1 = 0xdeadbeef ^ seed, h2 = 0x41c6ce57 ^ seed;
    for (var i = 0, ch; i < str.length; i++) { ch = str.charCodeAt(i); h1 = Math.imul(h1 ^ ch, 2654435761); h2 = Math.imul(h2 ^ ch, 1597334677); }
    h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507); h1 ^= Math.imul(h2 ^ (h2 >>> 13), 3266489909);
    h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507); h2 ^= Math.imul(h1 ^ (h1 >>> 13), 3266489909);
    return 4294967296 * (2097151 & h2) + (h1 >>> 0);
  }
  function pad14(n) { var s = n.toString(16); while (s.length < 14) s = '0' + s; return s; }
  function hash(str) { return pad14(cyrb(str, 1)) + pad14(cyrb(str, 2)); }

  // ---------- layer analysis ----------
  // Layers whose content is a list of items with stable keys: merged item by item and split into packs.
  var COLL = {
    drawing: { f: 'items', key: function (it) { return it.id; }, clean: function (it) { return Ink.stripCache(it); } },
    track: { f: 'tracks', key: function (t) { return 's' + t.started; }, clean: function (t) { return { name: t.name, points: t.points, distance: t.distance, started: t.started }; } },
    // waypoints (photo points, actions, inspections): changed on two devices, joined (js/camera.js combine: the pin's details
    // as last changed, the photos of both, an inspection question by question); the layer's forms and categories of both
    waypoints: { f: 'waypoints', key: function (w) { return w.time != null ? 't' + w.time : 'j' + hash(JSON.stringify(w)); }, clean: function (w) { return w; },
      combine: function (a, b) { return GC.camera && GC.camera.combine ? GC.camera.combine(a, b) : a; }, props: function (lp, rp) { return GC.camera && GC.camera.mergeProps ? GC.camera.mergeProps(lp, rp) : lp; } },
    // permits (js/permits.js): changed on two devices, the newer details win and both logs are kept. union: whenever this
    // device and the cloud differ, the two are joined (every permit, every step of each) whatever this device believes it
    // synced last, so a permit or a step of one (approved, closed…) is never lost: none is ever deleted, and a log only grows.
    permits: { f: 'permits', union: true, key: function (p) { return p.id; }, clean: function (p) { return p; }, combine: function (a, b) { return GC.permits ? GC.permits.combine(a, b) : a; } }
  };
  var linfo = new WeakMap(), icache = new WeakMap(), gcache = new WeakMap(), dirtyGen = 0;
  // Imported GIS geometry is stored as its own blob, so showing/hiding placemarks or restyling re-sends only a few bytes.
  function geoHash(g) { var h = gcache.get(g); if (!h) { h = hash(JSON.stringify(g)); gcache.set(g, h); } return h; }
  // Plan and GeoTIFF images likewise: changing opacity must not re-send the picture.
  var BIG = { vector: 'geojson', raster: 'dataURL', cad: 'cad', geopdf: 'pieces' }, strHash = {};
  // Team workspace shelf (js/shelf.js): a reference layer someone else added stays a "stub" on this device until it is
  // switched on: kind 'stub', stubOf = its real kind, stubGeo = the hash of its data, which is left in the cloud. It hashes
  // exactly like the full layer, so it syncs (and keeps its data in the cloud) without being downloaded.
  // Personal, never synced: whether a layer is shown, its opacity, and whether you chose that yourself (picked).
  var PERSONAL = { visible: 1, opacity: 1, picked: 1 }, NOHASH = { _leaflet: 1, visible: 1, opacity: 1, picked: 1, stubOf: 1, stubGeo: 1, dl: 1 };
  // Outside the team workspace a big layer new to this device arrives as a stub too, with dl set: it is in the layer list
  // straight away ("Downloading…") and its data comes in the background, one layer at a time (loadNext below).
  function kindOf(l) { return l.kind === 'stub' ? l.stubOf : l.kind; }
  /** Reference layers: on the team workspace's shelf, loaded on a device only when switched on there. */
  var SHELF = { vector: 1, raster: 1, cad: 1, geopdf: 1, service: 1, libmap: 1 };
  function shelfOn(p) { return !!(GC.workspace && GC.workspace.isWs(p)); }
  function bigHash(l) {
    if (l.kind === 'stub' && l.stubGeo) return l.stubGeo;
    var v = l[BIG[kindOf(l)]]; if (v == null) return null;
    if (typeof v !== 'string') return geoHash(v);
    var k = v.length + ':' + v.slice(-64); if (!strHash[k]) strHash[k] = hash(v); return strHash[k];
  }
  function bigText(l) { var v = l[BIG[kindOf(l)]]; return typeof v === 'string' ? v : JSON.stringify(v); }
  function itemHash(spec, it) { var h = icache.get(it); if (!h) { h = hash(JSON.stringify(spec.clean(it))); icache.set(it, h); } return h; }
  function propsOf(l) { var kd = kindOf(l), spec = COLL[kd], o = {}; for (var k in l) if (!NOHASH[k] && (!spec || k !== spec.f) && k !== BIG[kd]) o[k] = l[k]; o.kind = kd; return o; }
  /** {h, p, spec, keys, ih, packs:[{h,a,b}]} for a layer; cached until the layer is marked dirty. */
  function info(l) {
    var c = linfo.get(l); if (c) return c;
    var spec = COLL[l.kind], pj = JSON.stringify(propsOf(l));
    c = { p: hash(pj), spec: spec || null };
    if (spec) {
      var arr = l[spec.f] || [], start = 0;
      c.keys = arr.map(spec.key); c.ih = arr.map(function (it) { return itemHash(spec, it); }); c.packs = [];
      for (var i = 0; i < arr.length; i++) {
        if (i === arr.length - 1 || i - start >= 63 || cyrb(c.keys[i], 7) % 12 === 0) { c.packs.push({ h: hash(c.ih.slice(start, i + 1).join(',')), a: start, b: i + 1 }); start = i + 1; }
      }
      c.h = hash(c.p + '|' + spec.f + '|' + c.packs.map(function (x) { return x.h; }).join(','));
    } else if (BIG[kindOf(l)] && (l[BIG[kindOf(l)]] != null || l.stubGeo)) { c.gh = bigHash(l); c.h = hash(c.p + '|geo|' + c.gh); }
    else c.h = c.p;
    linfo.set(l, c);
    return c;
  }
  function baseEntry(l) {
    var c = info(l), e = { h: c.h, p: c.p };
    if (c.spec) { e.k = {}; c.keys.forEach(function (k, i) { e.k[k] = c.ih[i]; }); }
    return e;
  }
  function layerBlob(l) {
    var c = info(l), o = { v: 1, props: propsOf(l) };
    if (l.kind !== 'stub') { if (l.visible != null) o.props.visible = l.visible; if (l.opacity != null) o.props.opacity = l.opacity; } // first-time defaults for other devices (not hashed)
    if (c.spec) { o.coll = c.spec.f; o.packs = c.packs.map(function (x) { return x.h; }); }
    if (c.gh) o.geo = c.gh;
    return JSON.stringify(o);
  }
  function packBlob(l, pk) { var c = info(l); return JSON.stringify(l[c.spec.f].slice(pk.a, pk.b).map(c.spec.clean)); }

  // Keep caches honest: anything that changes a layer goes through GC.markDirty (that is also what saves it locally).
  var origMarkDirty = GC.markDirty, origMarkAll = GC.markAllDirty;
  GC.markDirty = function (lid, soon, viewOnly) {
    if (viewOnly) { origMarkDirty(lid, soon, viewOnly); return; } // the map view is this device's own: no sync round for it
    if (lid) {
      var l = GC.layerById(lid);
      if (l) { linfo.delete(l); if (l.kind !== 'drawing' && COLL[l.kind]) (l[COLL[l.kind].f] || []).forEach(function (it) { icache.delete(it); }); }
    }
    origMarkDirty(lid, soon);
    dirtyGen++;
    if (GC.project && on()) { pending(GC.project.id, true); if (lid && !running) setStatus('syncing'); schedule(2000); }
  };
  GC.markAllDirty = function () { linfo = new WeakMap(); icache = new WeakMap(); origMarkAll(); };

  // ---------- settings, status ----------
  function cfg() { return GC.settings.cloud || {}; }
  /** Signed in with an account (a session); devices set up before accounts have only a team join code (key). */
  function signedIn() { return !!cfg().session; }
  function on() { return signedIn() || !!cfg().key; }
  function team() { return cfg().team || null; }
  /** Where a project lives in the cloud: 'me' (your private space, for private jobs when signed in) or the team. */
  function spaceOf(p) { return p && p.job && signedIn() ? 'me' : null; }
  function spaceId(p) { return spaceOf(p) || (team() ? team().id : undefined); }
  /** A project last synced with another team stays on this device but is never uploaded into this team. */
  function otherTeam(p) { return !!(p && p.cloud && p.cloud.team && p.cloud.team !== 'me' && team() && p.cloud.team !== team().id); }
  var status = { state: 'off', at: 0, msg: '' };
  function hhmm(t) { return new Date(t).toLocaleTimeString('en-AU', { hour: 'numeric', minute: '2-digit' }); }
  function waiting() { return Object.keys(pendingSet()).length; }
  /** What the cloud button, the title line and the Team screen say right now. */
  function describe() {
    if (!on()) return { cls: 'off', short: 'Not signed in', long: 'Not signed in: projects are only on this device. Tap ☁ to sign in, so your teams and private jobs are on all your devices.' };
    if (signedIn() && !team() && !(GC.project && GC.project.job)) return { cls: 'idle', short: 'No team', long: 'Signed in as ' + (cfg().user ? cfg().user.name : '') + ', not in a team yet: tap ☁ to join or create one. Private jobs save to your account.' };
    var n = waiting();
    if (dlBusy && (status.state === 'ok' || status.state === 'idle')) {
      var left = GC.project ? GC.project.layers.filter(function (l) { return isDl(l) && l.visible; }).length : 1;
      return { cls: 'busy', short: 'Downloading…', long: 'Everything is saved. Downloading “' + dlBusy.name + '”' + (left > 1 ? ' (' + left + ' layers to come)' : '') + ' in the background; the layers still to come are marked in the layer list.' };
    }
    switch (status.state) {
      case 'syncing': return { cls: 'busy', short: 'Saving…', long: 'Saving to the cloud…' };
      case 'offline': return { cls: 'warn', short: 'Offline', long: n ? 'Offline. Changes to ' + n + ' project' + (n > 1 ? 's are' : ' are') + ' kept on this iPad and upload by themselves when the internet is back.' : 'Offline. Everything was saved before the connection dropped.' };
      case 'error': return { cls: 'err', short: 'Not saved', long: 'Not saved to the cloud: ' + status.msg };
      case 'foreign': return { cls: 'warn', short: 'Other team', long: 'This project belongs to a team this iPad has left, so it is kept on this iPad only and not saved to “' + (team() ? team().name : 'this team') + '”.' };
      case 'skip': if (GC.project && GC.project.job) return { cls: 'job', short: 'Kept on this device', long: 'A private job: kept on this device, works offline, and the team’s changes don’t come in. Projects › Send to team when it’s ready.' };
        return { cls: 'warn', short: 'Not in cloud', long: 'This project was removed from the team cloud on another device. Projects › Upload again to share it again.' };
      case 'partial': return /still (up|down)loading/.test(status.msg) && !/did not|not downloaded|not uploaded/.test(status.msg)
          ? (/still uploading/.test(status.msg)
            ? { cls: 'busy', short: 'Uploading…', long: 'Saved to the cloud, and still uploading: ' + status.msg + '. The other devices already have everything else.' }
            : { cls: 'busy', short: 'Downloading…', long: 'Bringing in the cloud’s changes, one big layer at a time: ' + status.msg + '. Everything else is here already.' })
          : { cls: 'warn', short: 'Partly saved', long: 'Saved to the cloud, except: ' + status.msg + '. It keeps trying by itself; everything else is up to date on your other devices.' };
      case 'ok': return { cls: 'ok', short: 'Saved ' + hhmm(status.at), long: 'All changes saved to the cloud at ' + hhmm(status.at) + '.' };
      default: return { cls: 'idle', short: 'Ready', long: 'Connected to ' + (team() ? '“' + team().name + '”' : 'the team cloud') + '. Changes save by themselves.' };
    }
  }
  /** The server says this device's session has ended (signed out elsewhere, or the password was reset). */
  var outWarned = false;
  function signedOutHere() {
    if (GC.account) GC.account.forget(); else { delete GC.settings.cloud; GC.saveSettings(); }
    if (!outWarned) { outWarned = true; GC.toast('This device has been signed out. Tap ☁ to sign in again; everything on this device is kept.', 'warn', 9000); }
  }
  function setStatus(state, msg) {
    status.state = state; status.msg = msg || ''; if (state === 'ok') status.at = Date.now();
    var d = describe();
    var el = $('cloud-status'); if (el) { el.textContent = on() ? ' · ☁ ' + (d.cls === 'ok' ? 'In cloud' : d.short) : ''; el.className = d.cls === 'err' ? 'err' : ''; el.title = d.long; }
    var b = $('btn-cloud'); if (b) { b.className = 'ib cloud-btn ' + d.cls; b.title = d.long; b.setAttribute('aria-label', 'Team and cloud: ' + d.short); }
    var pt = $('proj-cloud-status'); if (pt) pt.textContent = d.long;
    var tm = $('tm-status'); if (tm) { tm.textContent = d.long; tm.className = 'tm-status ' + d.cls; }
    var tu = $('tm-up'); if (tu) { var u = on() && GC.project ? uploaded(GC.project) : null; tu.textContent = u && !u.off ? (u.all ? '✓ ' : '⏳ ') + u.text : ''; tu.className = 'up-check' + (u && u.all ? ' ok' : ''); }
  }
  function pendingSet() { try { return JSON.parse(localStorage.getItem('gc.cloudPending') || '{}'); } catch (e) { return {}; } }
  function pending(id, v) {
    var s = pendingSet(); if (!!s[id] === v) return;
    if (v) s[id] = 1; else delete s[id];
    try { localStorage.setItem('gc.cloudPending', JSON.stringify(s)); } catch (e) { /* ignore */ }
  }

  // ---------- API ----------
  function api(method, path, body, opts) {
    opts = opts || {};
    var c = cfg(), o = { method: method, headers: {} };
    if (c.session && !opts.key) { o.headers['X-GC-Session'] = c.session; o.headers['X-GC-Team'] = opts.space || (c.team ? c.team.id : 'me'); }
    else o.headers['X-GC-Key'] = opts.key || c.key || '';
    if (!opts.cacheable) o.cache = 'no-store';
    if (body != null) {
      if (typeof body === 'string') { o.body = body; o.headers['Content-Type'] = 'text/plain;charset=utf-8'; }
      else if (body instanceof ArrayBuffer) { o.body = body; o.headers['Content-Type'] = 'application/octet-stream'; }
      else { o.body = JSON.stringify(body); o.headers['Content-Type'] = 'application/json'; }
    }
    for (var hk in opts.headers || {}) o.headers[hk] = opts.headers[hk];
    var ctl = global.AbortController ? new AbortController() : null, timer = null;
    if (ctl) { o.signal = ctl.signal; timer = setTimeout(function () { ctl.abort(); }, opts.timeout || 60000); }
    return fetch('api/' + path, o).then(function (r) {
      clearTimeout(timer);
      if (opts.text && r.ok) return r.text();
      var ct = r.headers.get('Content-Type') || '';
      if (ct.indexOf('application/json') < 0) { var e0 = new Error(r.status === 404 ? 'Cloud sync is not available at this address (it needs the GeoCanvas Cloudflare Worker).' : 'Cloud error ' + r.status + '.'); e0.status = r.status; throw e0; }
      return r.json().then(function (j) {
        if (r.ok) return j;
        if (r.status === 409 && opts.conflict) return { conflict: j };
        var e = new Error(j.error || ('Cloud error ' + r.status)); e.status = r.status; e.retry = !!j.retry; e.signedOut = !!j.signedOut; e.notMember = !!j.notMember;
        if (e.signedOut && c.session) signedOutHere();
        throw e;
      });
    }, function (e) {
      clearTimeout(timer); var to = !!(ctl && ctl.signal.aborted);
      var n = new Error(to ? 'The cloud took too long to answer.' : 'No connection to the cloud.'); n.offline = true; n.timeout = to; n.cause = e; throw n;
    });
  }
  function getRemote(id) { return api('GET', 'projects/' + id).catch(function (e) { if (e.status === 404 && !/not available/.test(e.message)) return null; throw e; }); }
  // Items of 16 KB or more go up gzipped (GIS data shrinks to a fifth or less). The Worker keeps them so in R2 and serves them
  // with Content-Encoding: gzip, which every browser unpacks by itself, so downloads need nothing (older versions included).
  var GZ_MIN = 16384, noGz = !global.CompressionStream;
  function gzip(txt) { return new Response(new Blob([txt]).stream().pipeThrough(new CompressionStream('gzip'))).arrayBuffer(); }
  function putBlob(pid, h, txt) {
    var plain = function () { return api('PUT', 'projects/' + pid + '/blobs/' + h, txt, { timeout: 120000 + Math.round(txt.length / 40) }); }; // ~40 KB/s at the slowest
    if (noGz || txt.length < GZ_MIN) return plain();
    return gzip(txt).then(function (gz) {
      return api('PUT', 'projects/' + pid + '/blobs/' + h, gz, { headers: { 'X-GC-Enc': 'gzip' }, timeout: 120000 + Math.round(gz.byteLength / 40) });
    }, function () { return null; }).then(function (r) { return r || plain(); }, function (e) {
      if (e.status === 415) { noGz = true; return plain(); } // a server without R2 keeps items as text
      throw e;
    });
  }
  function getBlob(pid, h) { return api('GET', 'projects/' + pid + '/blobs/' + h, null, { text: true, cacheable: true, timeout: 120000 }); }
  /** Errors that stop a whole sync round (offline, signed out). Any other failure holds back only the item it hit. */
  function fatal(e) { return !!(e && (e.signedOut || e.notMember || e.status === 401 || e.status === 403 || (e.offline && !e.timeout))); }
  /** Runs promise-making tasks a few at a time. */
  function pool(tasks, n) {
    var i = 0, run = function () { if (i >= tasks.length) return Promise.resolve(); var t = tasks[i++]; return t().then(run); }, w = [];
    for (var k = 0; k < Math.min(n, tasks.length); k++) w.push(run());
    return Promise.all(w);
  }

  function abToB64(buf) { var u8 = new Uint8Array(buf), s = '', CH = 0x8000; for (var i = 0; i < u8.length; i += CH) s += String.fromCharCode.apply(null, u8.subarray(i, i + CH)); return btoa(s); }
  function b64ToAb(b) { var s = atob(b), u8 = new Uint8Array(s.length); for (var i = 0; i < s.length; i++) u8[i] = s.charCodeAt(i); return u8.buffer; }
  function fileB64(d) { return abToB64(d instanceof ArrayBuffer ? d : new ArrayBuffer(0)); }

  var EMPTY = { layers: {}, order: [], meta: {}, files: {} };
  var META = ['name', 'notes', 'basemap', 'job', 'docstyle']; // job: a private job's info (and the fingerprint Send to team compares with)
  function sameV(a, b) { return a === b || (a != null && b != null && typeof a === 'object' && JSON.stringify(a) === JSON.stringify(b)); }
  var fileCache = {}; // "pid:lid" → [{n, h}] (imported source files never change for a layer)
  var photoHash = {}; // "pid:photoId" → blob hash (a photo never changes once taken)
  function photoRefs(layers) { return GC.photos ? GC.photos.refsIn(layers.filter(Boolean)) : {}; }

  /** Downloads remote layers the merge may need, and hashes local source files not yet known. */
  function prefetch(p, base, man) {
    var bigLeft = 1, pre = { remote: {}, defer: {}, names: {}, conv: {} }, B = base || EMPTY, local = {}, packIndex = {}, geoIndex = {}, fetches = [];
    synced(p).forEach(function (l) {
      local[l.id] = l; var c = info(l);
      if (c.spec) c.packs.forEach(function (pk) { packIndex[pk.h] = { l: l, pk: pk }; });
      if (c.gh && l.kind !== 'stub') geoIndex[c.gh] = l[BIG[l.kind]];
    });
    var ws = shelfOn(p);
    var jobs = [];
    // source-file hashes
    p.layers.forEach(function (l) {
      var k = p.id + ':' + l.id;
      if (!l.hasSources || fileCache[k]) return;
      if (B.files[l.id] && B.files[l.id].length) { fileCache[k] = B.files[l.id]; return; }
      jobs.push(Store.getFiles(p.id, l.id).then(function (fs) {
        if (fs.length) fileCache[k] = fs.map(function (f) { return { n: f.name, h: hash(fileB64(f.data)) }; });
      }));
    });
    if (man) Object.keys(man.layers).forEach(function (lid) {
      var rh = man.layers[lid], bh = B.layers[lid] && B.layers[lid].h, lh = local[lid] && info(local[lid]).h;
      var legacy = ws && local[lid] && local[lid].kind === 'stub' && !local[lid].dl; // on the shelf of an older version: listed now (below)
      var un = local[lid] && COLL[local[lid].kind] && COLL[local[lid].kind].union; // permits: joined with the cloud's whenever they differ
      if ((rh === lh || (rh === bh && !un)) && !legacy) return;
      if (legacy) pre.conv[lid] = 1;
      var dk = p.id + ':' + rh, df = downFail[dk];
      if (df && Date.now() - df.t < upWait(df.n)) { pre.defer[lid] = df.msg; return; }
      fetches.push(function () { return getBlob(p.id, rh).then(function (txt) {
        var o = JSON.parse(txt), l = o.props, lo = local[lid]; pre.names[lid] = l.name;
        delete l.stubOf; delete l.stubGeo; delete l.picked; // (never uploaded; just in case)
        // team workspace: every device lists every reference layer. One not on this device yet starts off, unless the
        // survey manager made it come on at start for everyone (★), or you switched it yourself here. (Starting on as
        // whoever added it had it filled phones with every layer, and they closed for lack of memory.)
        if (ws && SHELF[l.kind] && (!lo || lo.kind === 'stub')) l.visible = lo && lo.picked ? !!lo.visible : !!l.shelfOn;
        // a big layer this device does not have yet: listed now as a placeholder, its data downloaded in the background
        // (straight away when it is on, when switched on when it is off)
        if (o.geo && BIG[l.kind] && BIG[l.kind] !== 'pieces' && geoIndex[o.geo] == null && (!lo || lo.kind === 'stub')) {
          var rk = l.kind; l.kind = 'stub'; l.stubOf = rk; l.stubGeo = o.geo; l.dl = 1; pre.remote[lid] = l; return;
        }
        if (o.geo) {
          var field = BIG[kindOf(l)] || 'geojson';
          // one big layer's data per round: each is applied and saved as it arrives, and an iPad never holds several at once
          if (geoIndex[o.geo] == null) { if (bigLeft <= 0) { pre.defer[lid] = STILL; pre.more = true; return; } bigLeft--; }
          return (geoIndex[o.geo] != null ? Promise.resolve(geoIndex[o.geo]) : getBlob(p.id, o.geo).then(function (t) { return field === 'dataURL' ? t : JSON.parse(t); })).then(function (g) { l[field] = g; pre.remote[lid] = l; });
        }
        if (!o.coll) { pre.remote[lid] = l; return; }
        var parts = o.packs.map(function (ph) {
          var hit = packIndex[ph];
          if (hit) {
            var arr = hit.l[COLL[hit.l.kind].f].slice(hit.pk.a, hit.pk.b);
            return Promise.resolve(hit.l.kind === 'drawing' ? arr : JSON.parse(JSON.stringify(arr.map(COLL[hit.l.kind].clean))));
          }
          return getBlob(p.id, ph).then(JSON.parse);
        });
        return Promise.all(parts).then(function (ps) { l[o.coll] = [].concat.apply([], ps); pre.remote[lid] = l; });
      }).then(function () { delete downFail[dk]; }, function (e) {
        if (fatal(e)) throw e;
        var f = downFail[dk] || { n: 0 }; f.n++; f.t = Date.now(); f.msg = e && e.message || String(e); downFail[dk] = f; pre.defer[lid] = f.msg;
      }); });
    });
    jobs.push(pool(fetches, 3));
    // photo hashes (read once per photo)
    Object.keys(photoRefs(p.layers)).forEach(function (id) {
      var k = p.id + ':' + id; if (photoHash[k]) return;
      if (B.photos && B.photos[id]) { photoHash[k] = B.photos[id]; return; }
      jobs.push(Store.getFile(p.id, '_photos', id + '.jpg').then(function (d) { if (d) photoHash[k] = hash(fileB64(d)); }));
    });
    return Promise.all(jobs).then(function () { return pre; });
  }

  /** Item-by-item three-way merge of a drawing/track/waypoint layer changed on both sides. */
  function mergeLayer(lo, ro, be) {
    var li = info(lo), ri = info(ro), spec = li.spec, bk = (be && be.k) || {}, bp = be && be.p;
    var out = li.p === bp ? propsOf(ro) : spec.props && ri.p !== bp && ri.p !== li.p ? spec.props(propsOf(lo), propsOf(ro)) : propsOf(lo); // settings changed on both: joined where the kind knows how
    var lmap = {}, larr = lo[spec.f] || [], rarr = ro[spec.f] || [];
    li.keys.forEach(function (k, i) { lmap[k] = i; });
    var items = [], seen = {};
    if (spec.union) { // permits: all of both, a permit on both sides joined (whatever the base says)
      ri.keys.forEach(function (k, i) { seen[k] = true; var j = lmap[k]; items.push(j == null ? rarr[i] : li.ih[j] === ri.ih[i] ? larr[j] : spec.combine(larr[j], rarr[i])); });
      li.keys.forEach(function (k, j) { if (!seen[k]) items.push(larr[j]); });
      out[spec.f] = items;
      return out;
    }
    ri.keys.forEach(function (k, i) {
      seen[k] = true;
      var r = ri.ih[i], j = lmap[k], l = j == null ? undefined : li.ih[j], b = bk[k];
      if (l === r || r === b) { if (j != null) items.push(larr[j]); }
      else if (l === b || j == null) items.push(rarr[i]);
      else items.push(spec.combine ? spec.combine(larr[j], rarr[i]) : larr[j]); // edited on both: this device wins (permits: logs joined)
    });
    li.keys.forEach(function (k, j) { if (!seen[k] && li.ih[j] !== bk[k]) items.push(larr[j]); }); // new here, or edited here and deleted there
    out[spec.f] = items;
    return out;
  }

  /** The project's layers that sync: all but an action drawing still being drawn (js/camera.js). */
  function synced(p) { return GC.tempLayer ? p.layers.filter(function (l) { return l.id !== GC.tempLayer; }) : p.layers; }
  function sameOrder(a, b) { return a.length === b.length && a.every(function (x, i) { return x === b[i]; }); }

  /** Pure merge of local project, base and remote manifest (+ prefetched remote layers). */
  function merge(p, base, man, pre) {
    var B = base || EMPTY, R = man || EMPTY, local = {}, out = {}, src = {}, abort = false, defer = {};
    synced(p).forEach(function (l) { local[l.id] = l; });
    var lids = {}; [local, R.layers, B.layers].forEach(function (o) { Object.keys(o).forEach(function (k) { lids[k] = true; }); });
    Object.keys(lids).forEach(function (lid) {
      var lo = local[lid], lh = lo ? info(lo).h : undefined, rh = R.layers[lid], be = B.layers[lid], bh = be ? be.h : undefined;
      var remote = function () { var o = pre.remote[lid]; if (!o) { if (pre.defer && pre.defer[lid] != null) defer[lid] = pre.defer[lid]; else abort = true; } return o; };
      var keep = function () { if (lo) { out[lid] = lo; src[lid] = 'local'; } };
      if (pre.conv && pre.conv[lid] && pre.remote[lid] && (lh === rh || rh === bh)) { out[lid] = pre.remote[lid]; src[lid] = 'remote'; return; } // an older version's shelf stub, now listed
      var take = function () { if (rh) { var o = remote(); if (o) { out[lid] = o; src[lid] = 'remote'; } else keep(); } };
      if (lo && rh && lh !== rh && COLL[lo.kind] && COLL[lo.kind].union && !(pre.defer && pre.defer[lid] != null)) { // permits: always joined
        var ru = remote(); if (!ru) { keep(); return; }
        if (ru.kind === lo.kind) {
          var mu = mergeLayer(lo, ru, be), hu = info(mu).h;
          if (hu === lh) keep(); else if (hu === rh) { out[lid] = ru; src[lid] = 'remote'; } else { out[lid] = mu; src[lid] = 'merged'; }
          return;
        }
      }
      if (lh === rh || rh === bh) keep();
      else if (lh === bh || !lo) take();
      else if (!rh || !COLL[lo.kind]) keep();
      else {
        var ro = remote(); if (!ro) { keep(); return; }
        var m = mergeLayer(lo, ro, be), mh = info(m).h;
        if (mh === lh) keep(); else if (mh === rh) { out[lid] = ro; src[lid] = 'remote'; } else { out[lid] = m; src[lid] = 'merged'; }
      }
    });
    if (abort) return { abort: true };
    var meta = {};
    META.forEach(function (f) { var lv = p[f] == null ? '' : p[f]; meta[f] = (man && sameV(B.meta[f], lv) && R.meta[f] != null) ? R.meta[f] : lv; });
    var lorder = synced(p).map(function (l) { return l.id; }), rorder = R.order || [];
    var order = (man && sameOrder(lorder, B.order || []) ? rorder : lorder).filter(function (id) { return out[id]; });
    rorder.forEach(function (id, i) { // layers that only exist in the cloud: next to their cloud neighbour
      if (!out[id] || order.indexOf(id) >= 0) return;
      var at = 0; for (var k = i - 1; k >= 0; k--) { var x = order.indexOf(rorder[k]); if (x >= 0) { at = x + 1; break; } }
      order.splice(at, 0, id);
    });
    Object.keys(out).forEach(function (id) { if (order.indexOf(id) < 0) order.push(id); });
    var files = {};
    order.forEach(function (id) {
      var f = src[id] === 'remote' ? R.files[id] : (fileCache[p.id + ':' + id] || R.files[id] || B.files[id]);
      if (f && f.length) files[id] = f;
    });
    var photos = {};
    Object.keys(photoRefs(order.map(function (id) { return out[id]; }))).forEach(function (id) {
      var h = photoHash[p.id + ':' + id] || (R.photos || {})[id] || (B.photos || {})[id]; if (h) photos[id] = h;
    });
    return { out: out, src: src, order: order, meta: meta, files: files, photos: photos, defer: defer };
  }

  /** Puts the merged result into the project (and onto the map when it is the open one). */
  function apply(p, res, isOpen) {
    var ws = shelfOn(p), changed = {}, any = false, removed = [], held = p.layers.filter(function (l) { return l.id === GC.tempLayer; });
    synced(p).forEach(function (l) { if (!res.out[l.id]) { removed.push(l.id); any = true; } });
    var byId = {}; p.layers.forEach(function (l) { byId[l.id] = l; });
    var layers = res.order.map(function (id) {
      var o = res.out[id];
      if (res.src[id] === 'local') return o;
      changed[id] = true; any = true;
      var cur = byId[id];
      if (!cur) { // new here: shown, at the opacity it was added with (a shelf layer not switched on stays hidden)
        if (o.kind === 'stub' && !o.dl) o.visible = false;
        else if (o.visible == null || (ws && !SHELF[kindOf(o)])) o.visible = true; // drawings, actions, tracks and permits: on for everyone
        return o;
      }
      // Update in place: other code (GPS recording, open sheets) may hold this layer object. Whether it is shown, and
      // its opacity, are this device's own.
      var wasDefault = cur.shelfOn, wasStub = cur.kind === 'stub' && !cur.dl, before = cur.kind === 'waypoints' && o.kind === 'waypoints' ? cur.waypoints || [] : null;
      Object.keys(cur).forEach(function (k) { if (k !== '_leaflet' && !(k in o) && !PERSONAL[k]) delete cur[k]; });
      Object.keys(o).forEach(function (k) { if (!PERSONAL[k] || cur[k] == null) cur[k] = o[k]; });
      if (before) { // the same pin stays the same object, brought up to date: a card or form open on it keeps working on the live one
        var spec = COLL.waypoints, mine = {}; before.forEach(function (it) { mine[spec.key(it)] = it; });
        cur.waypoints = (cur.waypoints || []).map(function (it) {
          var was = mine[spec.key(it)]; if (!was || was === it) return it;
          Object.keys(was).forEach(function (k) { delete was[k]; }); // emptied first: its keys then come in the cloud copy's order (the same hash)
          Object.keys(it).forEach(function (k) { was[k] = it[k]; });
          icache.delete(was); return was;
        });
      }
      if (cur.kind === 'stub' && !cur.dl) cur.visible = false;
      else if (wasStub) cur.visible = o.visible !== false; // an older version's shelf stub, now listed (on or off as worked out above)
      else if (ws && cur.shelfOn && !wasDefault && !cur.picked) cur.visible = true;
      linfo.delete(cur);
      return cur;
    });
    if (!sameOrder(layers.map(function (l) { return l.id; }), synced(p).map(function (l) { return l.id; }))) any = true;
    layers = layers.concat(held); // an action drawing in progress stays on top
    var metaChanged = META.filter(function (f) { return !sameV(p[f] == null ? '' : p[f], res.meta[f]); });
    metaChanged.forEach(function (f) { if (f === 'job' && !res.meta[f]) delete p.job; else p[f] = res.meta[f]; });
    if (!any && !metaChanged.length) return false;
    p.layers.splice.apply(p.layers, [0, p.layers.length].concat(layers));
    if (!res.out[p.activeLayer]) { var d = layers.filter(function (l) { return l.kind === 'drawing'; }).pop(); p.activeLayer = d ? d.id : null; }
    removed.forEach(function (id) { Store.deleteLayer(p.id, id).catch(function () {}); });
    if (isOpen) {
      removed.forEach(GC.destroyView);
      Object.keys(changed).forEach(function (id) { GC.renderLayer(GC.layerById(id)); });
      var touched = function (ch) { return ch.some(function (c) { return changed[c.lid] || removed.indexOf(c.lid) >= 0; }); };
      GC.history.undo = GC.history.undo.filter(function (ch) { return !touched(ch); });
      GC.history.redo = GC.history.redo.filter(function (ch) { return !touched(ch); });
      GC.updateUndo();
      if (Object.keys(changed).length || removed.length) { if (GC.clearSelection) GC.clearSelection(); if (GC.closeInspector) GC.closeInspector(); }
      if (metaChanged.indexOf('name') >= 0) { $('project-name').textContent = p.name; if (document.activeElement !== $('proj-name')) $('proj-name').value = p.name; document.title = p.name + ' — GeoCanvas'; }
      if (metaChanged.indexOf('notes') >= 0 && document.activeElement !== $('proj-notes')) $('proj-notes').value = p.notes || '';
      if (metaChanged.indexOf('basemap') >= 0) GC.setBasemap(p.basemap, { fallback: true });
      GC.applyLayerState(); GC.refreshLayers();
    }
    return Store.saveProject(p, changed);
  }

  /** Map pieces kept in the cloud by hash (My maps sheets and images): listed so the server keeps them; each device downloads them only on request. */
  function hostedOf(l) { var out = []; (l.pieces || []).forEach(function (pc) { if (pc.h) out.push(pc.h); }); if (l.img && l.img.h) out.push(l.img.h); return out; }
  function manifestOf(p, res) {
    var layers = {}, blobs = [];
    res.order.forEach(function (id) {
      var l = res.out[id], c = info(l); layers[id] = c.h; blobs.push(c.h);
      if (c.spec) c.packs.forEach(function (pk) { blobs.push(pk.h); });
      if (c.gh) blobs.push(c.gh);
      hostedOf(l).forEach(function (h) { blobs.push(h); });
    });
    Object.keys(res.files).forEach(function (id) { res.files[id].forEach(function (f) { blobs.push(f.h); }); });
    Object.keys(res.photos).forEach(function (id) { blobs.push(res.photos[id]); });
    var seen = {}; blobs = blobs.filter(function (h) { if (seen[h]) return false; seen[h] = true; return true; });
    return { v: 1, device: cfg().device || '', meta: { name: res.meta.name, notes: res.meta.notes, basemap: res.meta.basemap, job: res.meta.job || undefined, view: p.view, created: p.created },
      order: res.order, layers: layers, files: res.files, photos: res.photos, blobs: blobs };
  }
  /** The manifest with the cloud's own version kept for some layers: ones whose data has not uploaded yet, or could not
      be fetched this round. A layer the cloud does not have yet stays out until its data is up. Every blob listed must be
      in the cloud (the server checks, and drops the ones a manifest no longer lists), so failed uploads come out and the
      cloud's previous blobs stay in. */
  function keepCloud(mf, man, ids, failed) {
    ids = ids || {}; failed = failed || {};
    var keys = Object.keys(ids);
    if (!keys.length && !Object.keys(failed).length) return mf;
    var M = man || EMPTY, out = JSON.parse(JSON.stringify(mf)), order = out.order.filter(function (id) { return !ids[id] || M.layers[id]; });
    keys.forEach(function (id) {
      if (!M.layers[id] || order.indexOf(id) >= 0) return;
      var ro = M.order || [], i = ro.indexOf(id), at = order.length;
      for (var k = i - 1; k >= 0; k--) { var x = order.indexOf(ro[k]); if (x >= 0) { at = x + 1; break; } }
      order.splice(at, 0, id);
    });
    keys.forEach(function (id) {
      if (M.layers[id]) { out.layers[id] = M.layers[id]; if (M.files && M.files[id]) out.files[id] = M.files[id]; else delete out.files[id]; }
      else { delete out.layers[id]; delete out.files[id]; }
    });
    Object.keys(out.photos || {}).forEach(function (id) { if (failed[out.photos[id]]) { if (M.photos && M.photos[id]) out.photos[id] = M.photos[id]; else delete out.photos[id]; } });
    out.order = order;
    var seen = {};
    out.blobs = out.blobs.filter(function (h) { return !failed[h]; }).concat(man ? man.blobs || [] : []).filter(function (h) { if (seen[h]) return false; seen[h] = true; return true; });
    return out;
  }
  /** Whether a project is exactly as it was last synced (no change of its own since). */
  function unchanged(p) {
    var B = p && p.cloud; if (!B || !B.layers || !B.meta) return false;
    if (Object.keys(B.layers).length !== p.layers.length) return false;
    if (!p.layers.every(function (l) { return B.layers[l.id] && B.layers[l.id].h === info(l).h; })) return false;
    return META.every(function (f) { return sameV(B.meta[f], p[f] == null ? '' : p[f]); });
  }
  function differs(a, b) {
    if (!b) return true;
    return JSON.stringify([a.order, a.layers, a.files, META.map(function (f) { return a.meta[f]; })]) !== JSON.stringify([b.order, b.layers, b.files || {}, META.map(function (f) { return b.meta[f]; })]);
  }
  function baseOf(p, layersById, order, meta, files, rev, prev) {
    var b = { rev: rev, team: spaceId(p), order: order.slice(), meta: {}, files: files || {}, layers: {} };
    META.forEach(function (f) { b.meta[f] = meta[f]; });
    order.forEach(function (id) {
      var l = layersById[id];
      if (l) b.layers[id] = baseEntry(l);
      else if (prev && prev[id]) b.layers[id] = prev[id];
    });
    return b;
  }

  /** Fetches the photos and source files this device is missing (a few at a time). One that cannot be fetched is tried
      again next round instead of stopping the sync; resolves a note saying what is still to come, or ''. */
  function downloadFiles(p, res, man) {
    var misses = 0, tasks = [], R = (man && man.files) || {};
    var heavy = false, later = 0;
    var get = function (h, put) {
      return function () {
        if (heavy) { later++; return Promise.resolve(); } // after a big file, the rest come next round (memory)
        return getBlob(p.id, h).then(function (b64) { if (b64.length > 4e6) heavy = true; return put(b64); }).catch(function (e) { if (fatal(e)) throw e; misses++; });
      };
    };
    var photoJob = Store.fileNames(p.id, '_photos').then(function (names) {
      var have = {}; names.forEach(function (n) { have[n] = true; });
      Object.keys(res.photos).filter(function (id) { return !have[id + '.jpg']; }).forEach(function (id) {
        tasks.push(get(res.photos[id], function (b64) { photoHash[p.id + ':' + id] = res.photos[id]; return Store.putFile(p.id, '_photos', id + '.jpg', b64ToAb(b64)); }));
      });
    });
    var fileJobs = Object.keys(res.files).filter(function (id) { return res.out[id] && res.out[id].kind !== 'stub' && !(res.defer && res.defer[id] != null); }).map(function (id) { // a shelf layer's files come when it is switched on
      var want = res.src[id] !== 'local' ? res.files[id] : (R[id] || []);
      if (!want.length) return Promise.resolve();
      return Store.fileNames(p.id, id).then(function (names) {
        var have = {}; names.forEach(function (n) { have[n] = true; });
        var need = want.filter(function (f) { return !have[f.n]; }), left = need.length;
        if (!left) { if (res.src[id] !== 'local') fileCache[p.id + ':' + id] = res.files[id]; return; }
        need.forEach(function (f) { tasks.push(get(f.h, function (b64) { return Store.putFile(p.id, id, f.n, b64ToAb(b64)).then(function () { if (--left === 0 && res.src[id] !== 'local') fileCache[p.id + ':' + id] = res.files[id]; }); })); });
      });
    });
    return Promise.all([photoJob].concat(fileJobs)).then(function () { return pool(tasks, 1); }).then(function () {
      if (later) bigNext[p.id + ':files'] = true; else delete bigNext[p.id + ':files'];
      return (later ? later + (later === 1 ? ' file is' : ' files are') + ' still downloading' : '') + (later && misses ? '; ' : '') +
        (misses ? misses + (misses === 1 ? ' file or photo has' : ' files or photos have') + ' not downloaded yet' : '');
    });
  }

  // An upload that failed is tried again after a growing wait, so one stuck item never holds the others up.
  var upFail = {}, downFail = {}, bigNext = {}, held = {}, STILL = 'still downloading';
  function upWait(n) { return Math.min(30000 * Math.pow(2, n - 1), 30 * 60000); }
  /** Uploads the blobs the cloud is missing: small ones first (layer details, drawings, photos), then big data (imported
      GIS layers, terrain, plans, source files). When both are missing, the big ones wait for the next round, so the
      small ones are saved and reach the other devices straight away. Resolves {failed: {hash: why}, owner: {hash: layer
      id}}; only offline / signed out stops the lot. */
  function upload(p, res, man) {
    var producers = {}, owner = {}, rank = {};
    var own = function (h, lid, r) { if (owner[h] == null) { owner[h] = lid; rank[h] = r; } };
    res.order.forEach(function (id) {
      var l = res.out[id], c = info(l);
      producers[c.h] = function () { return Promise.resolve(layerBlob(l)); }; own(c.h, id, 0);
      if (c.spec) c.packs.forEach(function (pk) { producers[pk.h] = function () { return Promise.resolve(packBlob(l, pk)); }; own(pk.h, id, 1); });
      if (c.gh) { producers[c.gh] = l.kind === 'stub' && l.stubGeo ? function () { return Promise.reject(new Error('“' + l.name + '” is missing from the team cloud: switch it on on the device that added it, or add it again.')); } : function () { return Promise.resolve(bigText(l)); }; own(c.gh, id, 3); }
      hostedOf(l).forEach(function (h) {
        producers[h] = producers[h] || function () { return GC.mapStore ? GC.mapStore.text(h).then(function (t) { if (!t) throw new Error('Part of a map is missing on this device; it will retry.'); return t; }) : Promise.reject(new Error('Map storage is not available.')); };
        own(h, id, 3);
      });
    });
    Object.keys(res.files).forEach(function (id) {
      res.files[id].forEach(function (f) {
        producers[f.h] = producers[f.h] || function () {
          return Store.getFiles(p.id, id).then(function (fs) { var hit = fs.filter(function (x) { return x.name === f.n; })[0]; if (!hit) throw new Error('An imported file of “' + res.out[id].name + '” is missing on this device.'); return fileB64(hit.data); });
        };
        own(f.h, id, 3);
      });
    });
    Object.keys(res.photos).forEach(function (id) {
      producers[res.photos[id]] = producers[res.photos[id]] || function () {
        return Store.getFile(p.id, '_photos', id + '.jpg').then(function (d) { if (!d) throw new Error('A photo is missing on this device.'); return fileB64(d); });
      };
      own(res.photos[id], '', 2);
    });
    return api('POST', 'projects/' + p.id + '/missing', { hashes: man.blobs }).then(function (r) {
      var failed = {}, stop = null, now = Date.now();
      var list = r.missing.filter(function (h) {
        var f = upFail[p.id + ':' + h];
        if (f && now - f.t < upWait(f.n)) { failed[h] = f.msg; return false; }
        return true;
      }).sort(function (a, b) { return (rank[a] || 0) - (rank[b] || 0); });
      var small = list.filter(function (h) { return (rank[h] || 0) < 3; });
      if (small.length && small.length < list.length && !bigNext[p.id]) { // save the small things first; the big ones go up next round
        list.slice(small.length).forEach(function (h) { failed[h] = 'still uploading'; });
        list = small; bigNext[p.id] = true;
      } else bigNext[p.id] = false;
      var next = function () {
        if (stop) return Promise.resolve();
        var h = list.shift(); if (!h) return Promise.resolve();
        if (!producers[h]) { stop = new Error('Sync data is out of step; it will retry.'); return Promise.resolve(); }
        return producers[h]().then(function (txt) {
          return putBlob(p.id, h, txt);
        }).then(function () { delete upFail[p.id + ':' + h]; }, function (e) {
          if (fatal(e)) { stop = e; return; }
          var k = p.id + ':' + h, f = upFail[k] || { n: 0 }; f.n++; f.t = Date.now(); f.msg = e && e.message || String(e); upFail[k] = f; failed[h] = f.msg;
        }).then(next);
      };
      return Promise.all([next(), next(), next()]).then(function () { if (stop) throw stop; return { failed: failed, owner: owner }; });
    });
  }

  /** Saves the project with its new sync base (p.cloud), in one go with every layer the base now says was synced in a
      different version than the base stored before (js/store.js saveProject): the base is never stored ahead of the layers. */
  function saveBase(p) { return Store.saveProject(p, {}, { base: true }); }

  /** One full sync of a project: fetch, merge, apply, push. Returns 'ok' | 'skip' | 'busy' | 'unlinked' | 'deleted'. */
  function syncProject(p, isOpen) {
    var attempts = 0;
    var stillOurs = function () { return isOpen ? GC.project === p : !(GC.project && GC.project.id === p.id); };
    function round(rem) {
      return (rem !== undefined ? Promise.resolve(rem) : getRemote(p.id)).then(function (rem) {
        if (p.cloudOff || otherTeam(p) || !stillOurs() || (signedIn() && !spaceId(p))) return 'skip'; // signed in but in no team: only private jobs sync
        var base = p.cloud || null;
        if (rem && rem.deleted) {
          if (base && p.job && !isOpen && unchanged(p)) { // your private job, deleted on your other device (nothing new here): gone here too
            return Store.deleteProject(p.id).then(function () { return 'deleted'; });
          }
          if (base) { // deleted from the cloud on another device: keep this copy, stop sharing it
            delete p.cloud; p.cloudOff = true;
            return Store.saveProject(p, {}, { base: true }).then(function () {
              if (isOpen) GC.toast('“' + p.name + '” was removed from the cloud on another device. It is still on this iPad, no longer shared.', 'warn', 9000);
              return 'unlinked';
            });
          }
          rem = { rev: rem.rev, manifest: null };
        }
        var man = rem && rem.manifest;
        if (!man && !base && p.layers.every(function (l) { return l.kind === 'drawing' && !l.items.length; }) && !p.notes) return 'skip'; // nothing worth sharing yet
        if (man && !base && isEmpty(p)) { // an empty, never-synced copy (e.g. two devices each started the team workspace): take the cloud's as it is
          p.layers = []; p.activeLayer = null;
          if (man.meta) { p.name = man.meta.name || p.name; p.notes = man.meta.notes || ''; p.basemap = man.meta.basemap || p.basemap; }
        }
        return prefetch(p, base, man).then(function (pre) {
          if (!stillOurs()) return 'skip';
          if (isOpen && GC.gestureActive && GC.gestureActive()) return 'busy';
          var res = merge(p, base, man, pre);
          if (res.abort) return 'busy';
          var rev = rem ? rem.rev : 0;
          return Promise.resolve(apply(p, res, isOpen)).then(function () {
            // a layer that could not be fetched: the cloud keeps its version, and this device's copy is not sent meanwhile
            var skip = {};
            Object.keys(res.defer).forEach(function (id) {
              var l = res.out[id]; if (!l) return; var c = info(l);
              [c.h, c.gh].concat(c.spec ? c.packs.map(function (pk) { return pk.h; }) : [], hostedOf(l), (res.files[id] || []).map(function (f) { return f.h; })).forEach(function (h) { if (h) skip[h] = 1; });
            });
            var mf = keepCloud(manifestOf(p, res), man, res.defer, skip);
            if (man) { // the cloud version is now merged in: remember it as the base
              var rl = {}; Object.keys(man.layers).forEach(function (id) { var o = pre.remote[id] || res.out[id]; if (o && info(o).h === man.layers[id]) rl[id] = o; });
              var prev = {}; Object.keys(man.layers).forEach(function (id) { if (base && base.layers[id] && base.layers[id].h === man.layers[id]) prev[id] = base.layers[id]; });
              p.cloud = baseOf(p, rl, man.order, man.meta, man.files, rev, prev);
              p.cloud.photos = man.photos || {};
              // a layer that could not be fetched stays as it was last synced, so the next round fetches it again
              Object.keys(res.defer).forEach(function (id) { if (base && base.layers[id]) p.cloud.layers[id] = base.layers[id]; else delete p.cloud.layers[id]; });
            }
            var nameOf = function (id) { return (res.out[id] && res.out[id].name) || pre.names[id] || 'a layer'; };
            // The base after this round: this device's version of each layer the cloud now has, the cloud's own for the rest.
            var baseFor = function (send, rv) {
              var mine = {}; send.order.forEach(function (id) { var l = res.out[id]; if (l && res.defer[id] == null && info(l).h === send.layers[id]) mine[id] = l; });
              var b = baseOf(p, mine, send.order, res.meta, send.files, rv, p.cloud ? p.cloud.layers : null); b.photos = send.photos; return b;
            };
            bigNext[p.id + ':down'] = !!pre.more;
            var notes = Object.keys(res.defer).map(function (id) { return '“' + nameOf(id) + '” ' + (res.defer[id] === STILL ? 'is still downloading' : 'has not downloaded yet (' + res.defer[id] + ')'); });
            var done = function (send, rv) {
              var nb = baseFor(send, rv), res0 = notes.length ? 'partial' : 'ok'; held[p.id] = notes.join('; ');
              if (base && JSON.stringify(nb) === JSON.stringify(base)) { p.cloud = base; return res0; } // nothing new: nothing to store
              p.cloud = nb;
              return saveBase(p).then(function () { return res0; });
            };
            return downloadFiles(p, res, man).then(function (dl) {
              if (dl) notes.push(dl);
              if (!differs(mf, man)) return done(mf, rev);
              return upload(p, res, mf).then(function (u) {
                var bad = {}, photos = 0;
                Object.keys(u.failed).forEach(function (h) { var o = u.owner[h]; if (o) { if (bad[o] == null) bad[o] = u.failed[h]; } else photos++; });
                Object.keys(bad).forEach(function (id) { notes.push('“' + nameOf(id) + '” ' + (bad[id] === 'still uploading' ? 'is still uploading' : 'did not upload (' + bad[id] + ')')); });
                if (photos) notes.push(photos + (photos === 1 ? ' photo has' : ' photos have') + ' not uploaded yet');
                var send = keepCloud(mf, man, bad, u.failed); // everything that is up is saved; the rest keeps its cloud version
                if (!differs(send, man)) return done(send, rev);
                return api('PUT', 'projects/' + p.id, { baseRev: rev, manifest: send }, { conflict: true, space: spaceOf(p) || undefined }).then(function (r) {
                  if (r.conflict) {
                    if (++attempts > 4) throw new Error('The project keeps changing on another device; will retry.');
                    return saveBase(p).then(function () { return round(r.conflict.missing ? null : r.conflict); });
                  }
                  return done(send, r.rev);
                }, function (e) {
                  if (e.retry && ++attempts <= 4) return round(undefined);
                  throw e;
                });
              });
            });
          });
        });
      });
    }
    return round(undefined).then(function (r) {
      if (!isOpen && (r === 'ok' || r === 'skip' || r === 'unlinked' || r === 'deleted')) pending(p.id, false);
      if (!isOpen && r === 'partial') pending(p.id, true);
      return r;
    });
  }

  // ---------- scheduling ----------
  var queue = Promise.resolve(), timer = null, running = false, again = false, lastCheck = 0, warned401 = false;
  function enqueue(fn) { var r = queue.then(fn, fn); queue = r.catch(function () {}); return r; }
  var manual = false; // tests: rounds only when asked for
  var lastRound = null; // the open project's last sync round, for the Sync check
  function schedule(ms) { if (!on() || manual) return; clearTimeout(timer); timer = setTimeout(function () { run(false); }, ms); }
  /** Syncs the open project. Quiet unless something is wrong. */
  function run(force) {
    if (!on() || !GC.project) return Promise.resolve();
    if (running) { again = true; return Promise.resolve(); }
    var p = GC.project;
    if (p.cloudOff) { setStatus('skip'); return Promise.resolve(); }
    if (otherTeam(p)) { setStatus('foreign'); return Promise.resolve(); }
    if (!force && Date.now() - lastCheck < 12000 && !pendingSet()[p.id]) return Promise.resolve();
    if (navigator.onLine === false) { setStatus('offline'); return Promise.resolve(); }
    running = true; lastCheck = Date.now();
    var gen = dirtyGen;
    var slow = setTimeout(function () { setStatus('syncing'); }, 600);
    return enqueue(function () { return syncProject(p, true); }).then(function (r) {
      clearTimeout(slow); running = false; warned401 = false; lastRound = { t: Date.now(), pid: p.id, r: r, msg: r === 'partial' ? held[p.id] : '' };
      // Edits made while this round ran are not in it: go again soon.
      if (r === 'partial') { pending(p.id, true); setStatus('partial', held[p.id]); schedule(bigNext[p.id] || bigNext[p.id + ':down'] || bigNext[p.id + ':files'] ? 1500 : 15000); }
      else if (r !== 'busy') { if (dirtyGen === gen) pending(p.id, false); else again = true; }
      if (r === 'busy') { schedule(2500); }
      else if (r !== 'partial') setStatus(r === 'skip' && (p.cloudOff || !p.cloud) ? (p.cloudOff ? 'skip' : 'idle') : (r === 'unlinked' ? 'skip' : 'ok'));
      if (again && !manual) { again = false; clearTimeout(timer); timer = setTimeout(function () { run(true); }, 1000); }
      loadNext();
    }, function (e) {
      clearTimeout(slow); running = false; lastRound = { t: Date.now(), pid: p.id, r: 'error', msg: e && e.message || String(e) };
      if (e.offline) setStatus('offline'); else if (e.signedOut) setStatus('off'); else { setStatus('error', e.status === 401 && !signedIn() ? 'the team join code was changed. Tap ☁ and sign in (or join again with the new code).' : e.message); if (e.status === 401 && !signedIn() && !warned401) GC.toast('The team join code was changed. Tap ☁ (top bar) to sign in, or join again with the new code.', 'err', 9000); }
      if (e.status === 401) warned401 = true;
      if (again) { again = false; schedule(5000); }
    });
  }
  /** Syncs the projects that are not open: new ones, ones with unsent changes, and ones changed elsewhere. */
  function syncOthers() {
    if (!on() || navigator.onLine === false) return Promise.resolve();
    var lists = [team() || !signedIn() ? api('GET', 'projects') : Promise.resolve({ projects: [] }), signedIn() ? api('GET', 'projects', null, { space: 'me' }) : Promise.resolve({ projects: [] })];
    return Promise.all([Store.listProjects(true)].concat(lists)).then(function (r) {
      var remote = {}; r[1].projects.concat(r[2].projects).forEach(function (x) { remote[x.id] = x; });
      var pend = pendingSet();
      var todo = r[0].filter(function (m) {
        if (m.cloudOff || otherTeam(m) || (GC.project && m.id === GC.project.id)) return false;
        var x = remote[m.id];
        return !m.cloud || pend[m.id] || !x || x.rev !== m.cloud.rev;
      });
      return todo.reduce(function (chain, m) {
        return chain.then(function () {
          if (GC.project && m.id === GC.project.id) return;
          return enqueue(function () { return Store.loadProject(m.id).then(function (p) { return syncProject(p, false); }); }).catch(function () { /* next time */ });
        });
      }, Promise.resolve());
    }).catch(function () { /* offline or not set up: next time */ });
  }

  setInterval(function () { if (document.visibilityState !== 'hidden' && !manual) run(false); }, 15000);
  setInterval(function () { if (document.visibilityState !== 'hidden' && !manual) syncOthers(); }, 5 * 60000);
  document.addEventListener('visibilitychange', function () {
    if (document.visibilityState === 'visible') run(true);
    else if (GC.project && pendingSet()[GC.project.id]) run(true); // push before Safari suspends the page
  });
  window.addEventListener('online', function () { run(true); syncOthers(); });
  window.addEventListener('offline', function () { if (on()) setStatus('offline'); });
  var origOpen = GC.openProject;
  GC.openProject = function (p) {
    origOpen(p);
    refreshProjectTab();
    if (on()) { lastCheck = 0; setTimeout(function () { run(true); }, 300); }
  };

  // ---------- UI ----------
  function refreshProjectTab() {
    var box = $('proj-cloud'); if (!box) return;
    box.hidden = false;
    if (GC.project && GC.project.cloudOff) status.state = 'skip';
    else if (otherTeam(GC.project)) status.state = 'foreign';
    setStatus(status.state);
  }
  if ($('proj-cloud-sync')) $('proj-cloud-sync').onclick = function () { if (!on()) { openTeam(); return; } run(true); syncOthers(); };

  // ---------- team: join code ----------
  /** Join codes are typed however people like: case, spaces and dashes don't matter. */
  function normCode(t) { var c = String(t || '').toLowerCase().replace(/[^a-z0-9]/g, ''), g = c.match(/.{1,4}/g); return g ? g.join('-') : ''; }
  function showCode(k) { return String(k || '').toUpperCase(); }
  function connect(key, device) {
    key = normCode(key);
    return api('GET', 'ping', null, { key: key, timeout: 15000 }).catch(function (e) {
      if (e.offline) throw new Error('No internet connection. Joining needs to be online once.');
      throw e;
    }).then(function (r) {
      GC.settings.cloud = { key: key, device: device, team: r.team }; GC.saveSettings();
      try { localStorage.removeItem('gc.cloudPending'); } catch (e) { /* ignore */ }
      refreshProjectTab();
      return (GC.workspace ? GC.workspace.onJoin() : openLatestIfEmpty()).then(function () { lastCheck = 0; run(true).then(syncOthers); });
    });
  }
  /** A brand-new team: the server makes its join code; this iPad joins it. */
  function createTeam(name, device) {
    return api('POST', 'teams', { name: name }, { key: '-', timeout: 15000 }).catch(function (e) {
      if (e.offline) throw new Error('No internet connection. Creating a team needs to be online.');
      throw e;
    }).then(function (r) { return connect(r.code, device); });
  }
  /** Devices that joined before teams had names learn their team on start-up. */
  function refreshTeam() {
    if (!on()) return Promise.resolve();
    return api('GET', 'ping', null, { timeout: 15000 }).then(function (r) { if (r.team) { GC.settings.cloud.team = r.team; GC.saveSettings(); setStatus(status.state); } }, function () {});
  }
  /** A new iPad that joins with only its empty starter project opens the team's latest project instead. */
  function isEmpty(p) { return !p.cloud && !p.notes && p.layers.every(function (l) { return l.kind === 'drawing' && !l.items.length; }); }
  function openLatestIfEmpty() {
    var p = GC.project;
    return Store.listProjects().then(function (list) {
      if (!p || list.length !== 1 || list[0].id !== p.id || !isEmpty(p)) return;
      return remoteList().then(function (rem) {
        if (!rem || !rem.length) return;
        var latest = rem.slice().sort(function (a, b) { return b.modified - a.modified; })[0];
        GC.busy('Opening “' + latest.name + '” from the team…');
        return download(latest.id).then(function (q) { GC.openProject(q); return Store.deleteProject(p.id); }).then(function () { GC.busy(null); }, function () { GC.busy(null); });
      });
    });
  }
  /** Settings section (panels.js puts an empty #st-cloud in the Settings sheet). */
  function renderSettings(box) {
    if (!box) return;
    box.innerHTML = '<p class="hint" style="margin:0 0 6px">' + esc(describe().long) + '</p><div class="row-btns" style="margin:0"><button class="btn' + (on() ? '' : ' primary') + '" id="cl-team">' + (on() ? 'Team & cloud…' : 'Join your team…') + '</button>' + (on() ? '<button class="btn" id="cl-check">Sync check…</button>' : '') + '</div>';
    box.querySelector('#cl-team').onclick = function () { GC.closeModal(); openTeam(); };
    if (box.querySelector('#cl-check')) box.querySelector('#cl-check').onclick = function () { GC.closeModal(); syncCheck(); };
  }
  function copyText(t) {
    if (navigator.clipboard && navigator.clipboard.writeText) return navigator.clipboard.writeText(t);
    var ta = document.createElement('textarea'); ta.value = t; document.body.appendChild(ta); ta.select(); try { document.execCommand('copy'); } catch (e) { /* ignore */ } document.body.removeChild(ta); return Promise.resolve();
  }
  /** The Team & cloud screen (top-bar cloud button). */
  function openTeam() {
    if (GC.account) { GC.account.open(); return; } // accounts (js/account.js)
    var c = cfg();
    if (!on()) {
      GC.modal('<h2>Team & cloud</h2><p class="sub">Join a team, or create one, and projects are saved to the cloud automatically and open on every iPad or computer in the team. This iPad keeps a copy and works offline.</p>' +
        '<label class="field">Your name<input type="text" id="tm-name" placeholder="e.g. Sam" value="' + esc(c.device || GC.settings.lastName || '') + '" autocomplete="name"></label>' +
        '<div class="seg tm-tabs" id="tm-tabs"><button data-t="join" class="on">Join a team</button><button data-t="create">Create a team</button></div>' +
        '<div id="tm-join"><label class="field">Team join code<input type="text" id="tm-code" placeholder="XXXX-XXXX-XXXX" autocomplete="off" autocapitalize="characters" spellcheck="false" style="font-family:ui-monospace,Menlo,monospace;letter-spacing:.06em;text-transform:uppercase"></label>' +
        '<p class="hint">Ask anyone in the team: it is under ☁ › Team join code.</p></div>' +
        '<div id="tm-create" hidden><label class="field">Team name<input type="text" id="tm-team" placeholder="e.g. T2W Pipeline crew"></label>' +
        '<p class="hint">GeoCanvas makes a join code for the new team; share it with the people you want in it.</p></div>' +
        '<p class="fail" id="tm-msg" hidden></p>' +
        '<div class="actions"><button class="btn" data-a="no">Not now</button><button class="btn primary" data-a="go">Join team</button></div>',
        function (el, close) {
          var mode = 'join', q = function (x) { return el.querySelector(x); };
          var msg = function (t) { var m = q('#tm-msg'); m.hidden = !t; m.textContent = t || ''; };
          q('[data-a=no]').onclick = close;
          q('#tm-tabs').onclick = function (e) {
            var b = e.target.closest('[data-t]'); if (!b) return;
            mode = b.getAttribute('data-t'); msg('');
            Array.prototype.forEach.call(q('#tm-tabs').children, function (x) { x.classList.toggle('on', x === b); });
            q('#tm-join').hidden = mode !== 'join'; q('#tm-create').hidden = mode !== 'create';
            q('[data-a=go]').textContent = mode === 'join' ? 'Join team' : 'Create team';
          };
          q('[data-a=go]').onclick = function () {
            var who = q('#tm-name').value.trim(), btn = q('[data-a=go]'), label = btn.textContent;
            if (!who) { msg('Type your name, so others can see who changed what.'); return; }
            var job;
            if (mode === 'join') {
              var code = normCode(q('#tm-code').value);
              if (code.replace(/-/g, '').length < 8) { msg('Type the team join code (12 letters and numbers).'); return; }
              job = connect(code, who);
            } else {
              var tn = q('#tm-team').value.trim();
              if (!tn) { msg('Give the team a name, e.g. the job or crew.'); return; }
              job = createTeam(tn, who);
            }
            msg(''); btn.textContent = mode === 'join' ? 'Joining…' : 'Creating…';
            job.then(function () {
              close();
              if (mode === 'create') { openTeam(); GC.toast('Team “' + team().name + '” is ready. Share its join code with the others.'); }
              else GC.toast('Welcome to “' + team().name + '”, ' + who + '. This is the team workspace: everyone’s changes appear here live. Projects › New private job to work on your own.', null, 8000);
            }, function (e) { btn.textContent = label; msg(e.message); });
          };
        });
      return;
    }
    var code = showCode(c.key);
    GC.modal('<h2>' + esc(team() ? team().name : 'Team & cloud') + '</h2><p class="tm-status" id="tm-status"></p><p class="up-check" id="tm-up"></p>' +
      '<div class="pop-title small">Team join code</div><div class="tm-code"><code>' + esc(code) + '</code><button class="btn" data-a="copy">Copy</button>' + (navigator.share ? '<button class="btn" data-a="share">Share…</button>' : '') + '</div>' +
      '<p class="hint" style="margin:4px 0 0">Anyone who types this code in GeoCanvas (☁ in the top bar) joins the team and sees every project.</p>' +
      '<div class="pop-title small">Team</div><p style="margin:0">' + esc(team() ? team().name : '') + ' <button class="link" data-a="tname">Rename team</button></p>' +
      '<div class="pop-title small">You</div><p style="margin:0">' + esc(c.device || 'This iPad') + ' <button class="link" data-a="rename">Change name</button></p>' +
      '<div class="actions"><button class="btn" data-a="leave">Leave / switch team</button><button class="btn" data-a="recode">New join code…</button><span class="spacer"></span><button class="btn" data-a="now">Save now</button><button class="btn primary" data-a="ok">Done</button></div>',
      function (el, close) {
        setStatus(status.state);
        el.querySelector('[data-a=ok]').onclick = close;
        el.querySelector('[data-a=copy]').onclick = function () { copyText(code).then(function () { GC.toast('Join code copied.'); }); };
        if (el.querySelector('[data-a=share]')) el.querySelector('[data-a=share]').onclick = function () { navigator.share({ text: 'Join our GeoCanvas team: open ' + location.origin + ' , tap ☁ and enter the code ' + code }).catch(function () {}); };
        el.querySelector('[data-a=now]').onclick = function () { setStatus('syncing'); run(true).then(syncOthers); };
        el.querySelector('[data-a=tname]').onclick = function () { close(); GC.prompt('Team name', team() ? team().name : '', 'e.g. T2W Pipeline crew', 'Rename').then(function (n) { if (!n) { openTeam(); return; } api('POST', 'team', { name: n }).then(function (r) { GC.settings.cloud.team = r.team; GC.saveSettings(); openTeam(); }, function (e) { GC.toast(e.message, 'err'); }); }); };
        el.querySelector('[data-a=rename]').onclick = function () { close(); GC.prompt('Your name', c.device || '', 'e.g. Sam', 'Save').then(function (n) { if (n) { GC.settings.cloud.device = n; GC.saveSettings(); } openTeam(); }); };
        el.querySelector('[data-a=leave]').onclick = function () {
          close();
          GC.confirm('Leave “' + (team() ? team().name : 'the team') + '” on this iPad?', 'Its projects stay in the team cloud, and the copies on this iPad stay here, but they stop saving. You can then join or create another team.', 'Leave', true).then(function (ok) {
            if (!ok) return;
            GC.settings.lastName = c.device; delete GC.settings.cloud; GC.saveSettings();
            setStatus('off'); refreshProjectTab(); GC.toast('This iPad has left the team.'); openTeam();
          });
        };
        el.querySelector('[data-a=recode]').onclick = function () {
          close();
          GC.confirm('Make a new join code?', 'The old code stops working: everyone else in the team has to join again with the new code (their projects stay safe). Use this if the code got to someone it shouldn’t.', 'New code', true).then(function (ok) {
            if (!ok) return;
            api('POST', 'team/code', {}).then(function (r) { GC.settings.cloud.key = normCode(r.code); GC.saveSettings(); openTeam(); GC.toast('New join code made. Share it with the team.'); }, function (e) { GC.toast(e.message, 'err'); });
          });
        };
      });
  }

  /** Projects in the cloud (for the Projects sheet); [] when off or unreachable. */
  function remoteList(space) {
    if (!on() || navigator.onLine === false || (space !== 'me' && !team() && signedIn()) || (space === 'me' && !signedIn())) return Promise.resolve(null);
    return api('GET', 'projects', null, { timeout: 8000, space: space }).then(function (r) { return r.projects.filter(function (x) { return !x.deleted && !/^mylib/.test(x.id); }); }, function () { return null; });
  }
  /** Copies a cloud project onto this device. */
  function download(id, space) {
    return getRemote(id).then(function (rem) {
      if (!rem || rem.deleted || !rem.manifest) throw new Error('That project is no longer in the cloud.');
      var m = rem.manifest.meta || {};
      var p = { id: id, name: m.name || 'Untitled', created: m.created || Date.now(), modified: Date.now(), notes: m.notes || '', view: m.view || { lat: GC.TOOWOOMBA[0], lon: GC.TOOWOOMBA[1], zoom: 14 },
        basemap: m.basemap || 'qld', activeLayer: null, layers: [], cloud: { rev: 0, team: space === 'me' ? 'me' : team() ? team().id : undefined, order: [], layers: {}, files: {}, meta: { name: m.name || 'Untitled', notes: m.notes || '', basemap: m.basemap || 'qld', job: '' } } };
      if (m.job) p.job = m.job;
      return Store.saveProject(p, {}).then(function () { return enqueue(function () { return syncProject(p, false); }); }).then(function () { return Store.loadProject(id); });
    });
  }
  function deleteEverywhere(id, space) { return api('DELETE', 'projects/' + id, null, space ? { space: space } : null); }
  /** Changes a project that is not open (the My maps library) in the sync queue, so a background sync can't overwrite it:
      fn(p) edits a fresh copy and returns the changed layer ids; it is saved, then synced when the cloud is on. */
  function edit(id, fn) {
    return enqueue(function () {
      return Store.loadProject(id).then(function (p) {
        var d = fn(p);
        return Store.saveProject(p, d || null).then(function () {
          if (!on() || p.cloudOff || navigator.onLine === false) { if (on()) pending(id, true); return p; }
          pending(id, true);
          return syncProject(p, false).then(function () { return p; }, function () { return p; }); // offline: synced later
        });
      });
    }).then(function (p) { return Store.loadProject(p.id); });
  }
  // ---------- the team shelf (js/shelf.js) ----------
  /** Brings a shelf layer onto this device: its data (and imported files) from the cloud. Same hash, so nothing re-syncs. */
  function unstub(p, l) {
    if (l.kind !== 'stub') return Promise.resolve(l);
    return enqueue(function () {
      if (l.kind !== 'stub') return l;
      var real = l.stubOf, field = BIG[real], gh = l.stubGeo, files = (p.cloud && p.cloud.files && p.cloud.files[l.id]) || [];
      if (gh && !on()) return Promise.reject(new Error('Sign in to the team (☁) to load it.'));
      var data = gh ? getBlob(p.id, gh).then(function (t) { return field === 'dataURL' ? t : JSON.parse(t); }) : Promise.resolve(null);
      return data.then(function (g) {
        return Promise.all(files.map(function (f) { return getBlob(p.id, f.h).then(function (b64) { return Store.putFile(p.id, l.id, f.n, b64ToAb(b64)); }); }))
          .then(function () { if (files.length) fileCache[p.id + ':' + l.id] = files; }, function () { /* its original files are a nice-to-have */ }).then(function () { return g; });
      }).then(function (g) {
        if (l.kind !== 'stub' || l.stubGeo !== gh || p.layers.indexOf(l) < 0) return l; // changed or removed meanwhile
        l.kind = real; delete l.stubOf; delete l.stubGeo; delete l.dl; // kind restored in place: the same hash
        if (g != null) l[field] = g;
        linfo.delete(l);
        return Store.saveProject(p, mk(l.id)).then(function () { return l; });
      });
    });
  }
  /** Puts a shelf layer back on the shelf on this device (frees the space; it stays in the team cloud). False when the
      cloud does not have it exactly as it is here (not synced yet, or changed elsewhere since). */
  function stubify(p, l) {
    if (l.kind === 'stub' || !SHELF[l.kind]) return Promise.resolve(false);
    return enqueue(function () {
      var c = info(l), b = p.cloud && p.cloud.layers && p.cloud.layers[l.id];
      if (!b || b.h !== c.h) return false;
      var real = l.kind;
      l.kind = 'stub'; l.stubOf = real; l.visible = false;
      if (c.gh && BIG[real] !== 'pieces') { l.stubGeo = c.gh; l.dl = 1; delete l[BIG[real]]; } // still listed: switch it on to download it again
      linfo.delete(l); delete fileCache[p.id + ':' + l.id];
      return Store.deleteLayer(p.id, l.id).then(function () { return Store.saveProject(p, mk(l.id)); }).then(function () { return true; });
    });
  }
  function mk(id) { var o = {}; o[id] = true; return o; }
  /**
   * A phone opens the team workspace light. Before the project is read (which reads every layer's data into memory,
   * shown or not), each reference layer is set the way the survey manager wants it at start: on if ★ (on at start for
   * everyone), else off; and an off one whose data the team cloud has as it is here is freed from the phone (listed
   * still: switching it on downloads it again). One layer at a time, so a phone that had every layer downloaded never
   * holds them all at once. Resolves to the number freed.
   */
  function phoneStart(pid) {
    return Store.getMeta(pid).then(function (meta) {
      if (!meta || !shelfOn(meta) || !meta.layerOrder) return 0;
      var base = (meta.cloud && meta.cloud.layers) || {}, freed = 0;
      return meta.layerOrder.reduce(function (chain, lid) {
        return chain.then(function () {
          return Store.getLayer(pid, lid).then(function (l) {
            if (!l || !SHELF[kindOf(l)]) return null;
            var want = !!l.shelfOn, was = !!l.visible, picked = !!l.picked; delete l.picked;
            if (l.kind === 'stub' || want) { if (was === want && !picked) return null; l.visible = want; return Store.putLayer(pid, l); }
            var c = info(l), b = base[lid], real = l.kind;
            if (b && b.h === c.h && c.gh && BIG[real] && BIG[real] !== 'pieces') { // the team cloud has it: free it from the phone
              l.kind = 'stub'; l.stubOf = real; l.visible = false; l.stubGeo = c.gh; l.dl = 1; delete l[BIG[real]]; freed++;
              return Store.deleteLayer(pid, lid).then(function () { return Store.putLayer(pid, l); });
            }
            if (!was && !picked) return null;
            l.visible = false; return Store.putLayer(pid, l);
          });
        });
      }, Promise.resolve()).then(function () { return freed; });
    });
  }

  // ---------- layers still downloading (stubs with dl): their data comes in the background, one layer at a time ----------
  var dlBusy = null, dlFirst = null, dlFail = {}, dlWaiters = [];
  function isDl(l) { return !!(l && l.kind === 'stub' && l.dl); }
  function dlWaiting(p) { return p.layers.filter(function (l) { var f = dlFail[p.id + ':' + l.stubGeo]; return isDl(l) && (l.visible || l.id === dlFirst) && !(f && Date.now() - f.t < upWait(f.n)); }); }
  /** Loads the open project's next waiting layer: the one tapped, else the top one that is on (one that is off waits
      until it is switched on). */
  function loadNext() {
    var p = GC.project;
    if (dlBusy || !p || !on() || navigator.onLine === false) return settleDl();
    var ls = dlWaiting(p); if (!ls.length) return settleDl();
    var l = ls.filter(function (x) { return x.id === dlFirst; })[0] || ls[ls.length - 1];
    dlBusy = l; paintDl(p);
    unstub(p, l).then(function () {
      delete dlFail[p.id + ':' + l.stubGeo];
      if (dlFirst === l.id) dlFirst = null;
      if (GC.project === p && l.kind !== 'stub' && p.layers.indexOf(l) >= 0) { GC.renderLayer(l); GC.applyLayerState(); }
    }, function (e) {
      var k = p.id + ':' + l.stubGeo, f = dlFail[k] || { n: 0 }; f.n++; f.t = Date.now(); f.msg = e && e.message || String(e); dlFail[k] = f;
      if (dlFirst === l.id) { dlFirst = null; if (GC.project === p) GC.toast('“' + l.name + '” did not download (' + f.msg + '). It tries again by itself.', 'warn'); }
    }).then(function () { dlBusy = null; paintDl(p); loadNext(); });
  }
  function paintDl(p) { if (GC.project === p) { GC.refreshLayers(); setStatus(status.state, status.msg); } }
  function settleDl() { if (!dlBusy) { var w = dlWaiters; dlWaiters = []; w.forEach(function (f) { f(); }); } }
  /** For the layer list: '' (not downloading), 'now', 'next', 'waiting', or why the last try failed. */
  function dlState(l) {
    if (!isDl(l)) return '';
    if (dlBusy === l) return 'now';
    var f = GC.project && dlFail[GC.project.id + ':' + l.stubGeo]; if (f) return f.msg;
    return dlFirst === l.id ? 'next' : l.visible ? 'waiting' : 'off';
  }
  /** Tapped in the layer list: this layer comes next (straight away if nothing else is downloading). */
  function fetchNow(l) {
    if (!isDl(l)) return;
    if (!on()) { GC.toast('Sign in (☁) to download “' + l.name + '”.', 'warn'); return; }
    if (navigator.onLine === false) { GC.toast('“' + l.name + '” needs the internet to download.', 'warn'); return; }
    if (dlBusy === l) { GC.toast('“' + l.name + '” is downloading now.'); return; }
    dlFirst = l.id; delete dlFail[GC.project.id + ':' + l.stubGeo];
    GC.toast(dlBusy ? '“' + l.name + '” downloads next.' : 'Downloading “' + l.name + '”…');
    loadNext(); GC.refreshLayers();
  }

  // ---------- Sync check: what this device has against what the cloud has, and a repair ----------
  function shortId(id) { return String(id || '').replace(/^ws/, '').slice(-6).toUpperCase(); }
  function syncCheck() {
    var p = GC.project; if (!p) return;
    GC.modal('<h2>Sync check</h2><p class="sub">Compare this screen on each of your devices: the team ID and the workspace ID must be the same on all of them.</p><div id="sc-body" class="sc-body"><p class="hint">Asking the cloud…</p></div>' +
      '<div class="actions"><button class="btn" data-a="fix" disabled>Fix now</button><span class="spacer"></span><button class="btn primary" data-a="ok">Done</button></div>', function (el, close) {
      var body = el.querySelector('#sc-body'), fixB = el.querySelector('[data-a=fix]');
      el.querySelector('[data-a=ok]').onclick = close;
      var row = function (k, v, cls) { return '<div class="sc-row' + (cls ? ' ' + cls : '') + '"><span>' + esc(k) + '</span><b>' + v + '</b></div>'; };
      var names = function (ls) { return ls.length ? ls.map(function (n) { return esc(n); }).join(', ') : 'none'; };
      var c = cfg(), t = team(), mates = (c.teams || []).filter(function (x) { return t && x.id !== t.id && (x.name || '').trim().toLowerCase() === (t.name || '').trim().toLowerCase(); });
      var head = row('GeoCanvas', esc(GC.VERSION)) +
        row('Signed in', c.user ? esc(c.user.email || c.user.name) : c.key ? 'with a team join code (no account)' : 'no') +
        row('Team', t ? esc(t.name) + ' · ID ' + shortId(t.id) : 'none', mates.length ? 'bad' : '') +
        (mates.length ? '<p class="fail">Your account is in ' + (mates.length + 1) + ' teams called “' + esc(t.name) + '” (IDs ' + [t].concat(mates).map(function (x) { return shortId(x.id); }).join(', ') + '). Each has its own workspace: make every device work in the same one (☁ › Your teams › Switch to).</p>' : '') +
        row('Project', esc(p.name) + ' · ID ' + shortId(p.id) + (shelfOn(p) ? ' · team workspace' : p.job ? ' · private job' : '')) +
        row('Last sync', lastRound && lastRound.pid === p.id ? GC.fmtTime(lastRound.t) + ' · ' + esc(lastRound.r === 'ok' || lastRound.r === 'skip' ? 'done' : lastRound.r) + (lastRound.msg ? ' · ' + esc(lastRound.msg) : '') : 'not yet since the app opened', lastRound && lastRound.r === 'error' ? 'bad' : '');
      body.innerHTML = head + '<p class="hint">Asking the cloud…</p>';
      if (!on() || p.cloudOff || otherTeam(p)) { body.innerHTML = head + '<p class="fail">' + esc(describe().long) + '</p>'; return; }
      getRemote(p.id).then(function (rem) {
        var man = rem && !rem.deleted && rem.manifest;
        if (!man) { body.innerHTML = head + row('In the cloud', 'not yet (this project has not been saved to the cloud)', 'bad'); fixB.disabled = false; return; }
        var here = {}; synced(p).forEach(function (l) { here[l.id] = l; });
        var cloudOnly = man.order.filter(function (id) { return !here[id]; }), hereOnly = Object.keys(here).filter(function (id) { return !man.layers[id]; });
        var differ = Object.keys(here).filter(function (id) { return man.layers[id] && info(here[id]).h !== man.layers[id]; });
        var nm = {}, tasks = cloudOnly.slice(0, 80).map(function (id) { return function () { return getBlob(p.id, man.layers[id]).then(function (t) { nm[id] = (JSON.parse(t).props || {}).name || id; }, function () { nm[id] = '(a layer)'; }); }; });
        return pool(tasks, 3).then(function () {
          var hn = function (id) { return here[id].name + (here[id].kind === 'stub' ? (here[id].dl ? ' (data not downloaded yet)' : ' (on the shelf)') : ''); };
          body.innerHTML = head +
            row('In the cloud', man.order.length + ' layers · revision ' + rem.rev) +
            row('On this device', Object.keys(here).length + ' layers') +
            row('Only in the cloud', names(cloudOnly.map(function (id) { return nm[id] || '(a layer)'; })), cloudOnly.length ? 'bad' : 'good') +
            row('Only on this device', names(hereOnly.map(hn)), hereOnly.length ? 'bad' : 'good') +
            row('Different here', names(differ.map(hn)), differ.length ? 'bad' : 'good') +
            (cloudOnly.length || hereOnly.length || differ.length ? '<p class="hint">Fix now syncs again straight away, brings in every layer the cloud has that this device is missing, and sends up what only this device has.</p>' : '<p class="hint">This device and the cloud are the same.</p>');
          fixB.disabled = false;
        });
      }).catch(function (e) { body.innerHTML = head + '<p class="fail">Could not reach the cloud: ' + esc(e.message) + '</p>'; fixB.disabled = false; });
      fixB.onclick = function () {
        fixB.disabled = true; fixB.textContent = 'Fixing…';
        upFail = {}; downFail = {}; dlFail = {}; bigNext = {};
        // layers the cloud has that this device is missing: forget that they were synced here, so the merge brings them in
        enqueue(function () {
          return getRemote(p.id).then(function (rem) {
            var man = rem && rem.manifest, here = {}; synced(p).forEach(function (l) { here[l.id] = 1; });
            if (man && p.cloud && p.cloud.layers) man.order.forEach(function (id) { if (!here[id]) delete p.cloud.layers[id]; });
            linfo = new WeakMap();
            return Store.saveProject(p, {}, { base: true }); // entries only taken out: the base gets older, never ahead of the layers
          });
        }).then(function () {
          lastCheck = 0; var go = function (n) { return run(true).then(function () { return enqueue(function () {}); }).then(function () { return n > 1 && (pendingSet()[p.id]) ? go(n - 1) : null; }); };
          return go(4);
        }).then(function () { loadNext(); close(); syncCheck(); }, function (e) { GC.toast(e.message, 'err'); close(); syncCheck(); });
      };
    });
  }

  function linked(meta) { return on() && meta && !!meta.cloud && !meta.cloudOff && !otherTeam(meta); }

  /** After signing in or out, switching team, or from the account screen: show the state and sync now. */
  /** Whether everything of a project on this device has reached the cloud (the check to make before leaving a site):
      { all, off (kept on this device only), photos (on this device, not in the cloud yet), changes (not uploaded yet),
      text }. A photo counts as up only once a saved cloud version lists it (failed uploads are left out of it). */
  function uploaded(p) {
    p = p || GC.project; if (!p) return null;
    if (!on() || p.cloudOff || otherTeam(p) || (p.job && !signedIn())) return { all: false, off: true, photos: 0, changes: false, text: 'Kept on this device only: it is not in the team cloud.' };
    var inCloud = (p.cloud && p.cloud.photos) || {}, here = photoRefs(p.layers), n = 0;
    Object.keys(here).forEach(function (id) { if (!inCloud[id]) n++; });
    var ch = !!pendingSet()[p.id], st = GC.project === p ? status.state : '';
    var all = !n && !ch && st !== 'error';
    var text = all ? 'All uploaded: everything on this device is in the cloud.' :
      (n ? n + ' photo' + (n === 1 ? '' : 's') + (ch ? ' and other changes' : '') : 'Changes') + ' still to upload' +
      (st === 'offline' ? ': no internet. Keep GeoCanvas open where there is signal, or come back to it.' : st === 'error' ? ': ' + status.msg : ': uploading by itself. Keep GeoCanvas open until this reads All uploaded.');
    return { all: all, off: false, photos: n, changes: ch, text: text };
  }
  function refresh(quiet) {
    setStatus(on() ? (status.state === 'off' ? 'idle' : status.state) : 'off'); refreshProjectTab(); outWarned = false;
    if (!quiet && on()) { lastCheck = 0; run(true).then(syncOthers); }
  }
  GC.cloud = { uploaded: uploaded, api: api, signedIn: signedIn, spaceOf: spaceOf, refresh: refresh, on: on, run: run, renderSettings: renderSettings, openTeam: openTeam, team: team, otherTeam: otherTeam, normCode: normCode, describe: describe, remoteList: remoteList, download: download, deleteEverywhere: deleteEverywhere, linked: linked, edit: edit, hash: hash,
    blob: getBlob, missing: function (pid, hashes) { return api('POST', 'projects/' + pid + '/missing', { hashes: hashes }).then(function (r) { return r.missing; }); }, touch: function (id) { pending(id, true); }, isPending: function (id) { return !!pendingSet()[id]; }, unchanged: unchanged,
    shelfLoad: unstub, shelfUnload: stubify, phoneStart: phoneStart, SHELF: SHELF, kindOf: kindOf, isDl: isDl, dlState: dlState, fetchNow: fetchNow, kick: function () { loadNext(); }, check: syncCheck,
    _test: { hash: hash, info: info, merge: merge, mergeLayer: mergeLayer, prefetch: prefetch, apply: apply, propsOf: propsOf, keepCloud: keepCloud,
      manual: function (v) { manual = !!v; }, clearFails: function () { upFail = {}; downFail = {}; }, idle: function () { return enqueue(function () {}); },
      downloads: function () { loadNext(); return dlBusy ? new Promise(function (r) { dlWaiters.push(r); }) : Promise.resolve(); } } };

  // start
  if ($('btn-cloud')) $('btn-cloud').onclick = openTeam;
  refreshProjectTab();
  setStatus(on() ? 'idle' : 'off');
  if (on()) setTimeout(function () { (signedIn() ? Promise.resolve() : refreshTeam()).then(function () { return run(true); }).then(syncOthers); }, 1500);
})(window);
