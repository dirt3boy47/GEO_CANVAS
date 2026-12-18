/* GeoCanvas web — project storage in IndexedDB.
   projects: {id, name, created, modified, notes, view, basemap, layerOrder, activeLayer}
   layers:   one record per layer (key "projectId:layerId"), so a save rewrites only changed layers.
   files:    original imported files (key "projectId:layerId:name"); photos under the layer id "_photos". */
(function (global) {
  'use strict';
  var db = null, memory = null;

  /** Opens the database. Safari on iPad closes it now and then (after the app was in the background, or short of memory:
      "The database connection is closing", "Connection to Indexed Database server lost"): it is then opened again. */
  var opening = null;
  function connect() {
    if (opening) return opening;
    opening = new Promise(function (res, rej) {
      var req;
      try { req = indexedDB.open('geocanvas', 1); } catch (e) { rej(e); return; }
      req.onupgradeneeded = function () { var d = req.result; ['projects', 'layers', 'files'].forEach(function (s) { if (!d.objectStoreNames.contains(s)) d.createObjectStore(s); }); };
      req.onsuccess = function () {
        var d = req.result;
        d.onclose = function () { if (db === d) db = null; }; // closed by the browser: the next use opens it again
        d.onversionchange = function () { d.close(); if (db === d) db = null; };
        db = d; res(d);
      };
      req.onerror = function () { rej(req.error || new Error('Could not open storage')); };
      req.onblocked = function () { /* another tab holds an older version: wait for it */ };
    });
    var done = function () { opening = null; };
    opening.then(done, done);
    return opening;
  }
  function open() {
    if (!global.indexedDB) { memory = { projects: {}, layers: {}, files: {} }; return Promise.resolve(false); }
    return connect().then(function () { return true; }, function () { memory = { projects: {}, layers: {}, files: {} }; return false; });
  }
  /** A closed or lost connection (not a full disk): worth opening the database again and retrying once. */
  function lost(e) { if (e && e.dropped) return true; var n = e && e.name, m = String(e && e.message || ''); return n === 'InvalidStateError' || n === 'UnknownError' || /closing|closed|connection|server lost/i.test(m); }
  function tx(store, mode, fn, retried) {
    if (memory) return Promise.resolve(fn(null, Array.isArray(store) ? memory : memory[store]));
    var again = function (e) {
      if (retried || !lost(e)) throw e;
      if (db) { try { db.close(); } catch (x) { /* already closed */ } }
      db = null;
      return tx(store, mode, fn, true); // reads and puts/deletes are safe to repeat
    };
    return (db ? Promise.resolve(db) : connect()).then(function (d) {
      return new Promise(function (res, rej) {
        var t, s, out;
        try { t = d.transaction(store, mode); s = Array.isArray(store) ? t : t.objectStore(store); out = fn(s, null); } catch (e) { rej(e); return; } // several stores: fn gets the transaction
        t.oncomplete = function () { res(out && typeof out === 'object' && 'readyState' in out ? out.result : out); };
        t.onerror = function () { rej(t.error || new Error('Storage error')); };
        t.onabort = function () { var e = t.error; if (!e) { e = new Error('Storage was full or blocked'); e.dropped = true; } rej(e); }; // no reason given: the connection went
      });
    }).catch(again);
  }
  function put(store, key, val) { return tx(store, 'readwrite', function (s, m) { if (m) { m[key] = val; return; } s.put(val, key); }); }
  function get(store, key) { return tx(store, 'readonly', function (s, m) { return m ? m[key] : s.get(key); }); }
  function del(store, key) { return tx(store, 'readwrite', function (s, m) { if (m) { delete m[key]; return; } s.delete(key); }); }
  function keys(store) { return tx(store, 'readonly', function (s, m) { return m ? Object.keys(m) : s.getAllKeys(); }); }
  function delPrefix(store, prefix) {
    return keys(store).then(function (ks) { return Promise.all(ks.filter(function (k) { return String(k).indexOf(prefix) === 0; }).map(function (k) { return del(store, k); })); });
  }

  function clean(layer) { // strip render caches
    var c = {}; for (var k in layer) if (k !== '_leaflet') c[k] = layer[k];
    if (c.items) c.items = c.items.map(function (el) { var o = {}; for (var k in el) if (k !== '_g') o[k] = el[k]; return o; });
    return c;
  }

  var Store = {
    persistent: false,
    open: function () {
      return open().then(function (ok) {
        if (navigator.storage && navigator.storage.persist) navigator.storage.persist().then(function (p) { Store.persistent = p; }, function () {});
        return ok;
      });
    },
    isMemoryOnly: function () { return !!memory; },
    /** Tests: closes the connection the way Safari does. */
    _drop: function () { if (db) db.close(); },
    /** Projects, newest first. The My maps library (id "mylib…") is stored like a project but only listed when all === true. */
    listProjects: function (all) {
      return keys('projects').then(function (ks) { return Promise.all(ks.map(function (k) { return get('projects', k); })); })
        .then(function (ps) { return ps.filter(function (p) { return p && (all === true || !/^mylib/.test(p.id)); }).sort(function (a, b) { return b.modified - a.modified; }); });
    },
    loadProject: function (id) {
      return get('projects', id).then(function (meta) {
        if (!meta) throw new Error('Project not found.');
        return Promise.all(meta.layerOrder.map(function (lid) { return get('layers', id + ':' + lid); })).then(function (ls) {
          var p = JSON.parse(JSON.stringify(meta)); p.layers = ls.filter(Boolean);
          // A layer whose record is missing (a save cut short) was not deleted here: forget that it was synced, so the
          // next cloud sync brings it back instead of taking it for a deletion on this device.
          var lost = meta.layerOrder.filter(function (lid, i) { return !ls[i]; });
          if (lost.length && p.cloud && p.cloud.layers) lost.forEach(function (lid) { delete p.cloud.layers[lid]; });
          return p;
        });
      });
    },
    /** Saves metadata and the given layers (all when dirty is null), all or nothing.
        The cloud sync's record of what was last synced (p.cloud, its base) must never be stored ahead of the layers it
        describes: after a reload, the older stored copy of a layer would look like an edit made here, and the sync would
        send it back up, undoing the newer version (a closed permit open again) for everyone. So p.cloud is written only
        when all layers are, when it is removed, or with opts.base (js/cloud.js), which also writes every layer whose entry
        in it changed from the one stored; any other save keeps the stored one. */
    saveProject: function (p, dirty, opts) {
      var meta = {}; for (var k in p) if (k !== 'layers') meta[k] = p[k];
      meta.layerOrder = p.layers.map(function (l) { return l.id; });
      meta.modified = Date.now();
      p.modified = meta.modified;
      var key = function (l) { return p.id + ':' + l.id; };
      var ls = p.layers.filter(function (l) { return !dirty || dirty[l.id]; });
      var base = !!(opts && opts.base), asIs = !dirty || !('cloud' in meta);
      var settle = function (old, putLayer) { // old: the stored record
        if (base && !asIs) {
          var ob = (old && old.cloud && old.cloud.layers) || {}, nb = (meta.cloud && meta.cloud.layers) || {};
          p.layers.forEach(function (l) { var a = nb[l.id], b = ob[l.id]; if (a && !dirty[l.id] && (!b || a.h !== b.h)) putLayer(l); });
        } else if (!asIs && old) { if ('cloud' in old) meta.cloud = old.cloud; else delete meta.cloud; }
      };
      return tx(['layers', 'projects'], 'readwrite', function (t, m) {
        if (m) { ls.forEach(function (l) { m.layers[key(l)] = clean(l); }); settle(m.projects[p.id], function (l) { m.layers[key(l)] = clean(l); }); m.projects[p.id] = meta; return; }
        var sl = t.objectStore('layers'), sp = t.objectStore('projects'), putLayer = function (l) { sl.put(clean(l), key(l)); };
        ls.forEach(putLayer);
        if (asIs) { sp.put(meta, p.id); return; }
        var r = sp.get(p.id);
        r.onsuccess = function () { settle(r.result, putLayer); sp.put(meta, p.id); };
      });
    },
    /** A project's details and layer order, without its layers. */
    getMeta: function (id) { return get('projects', id); },
    /** One stored layer, and putting one back (js/cloud.js phoneStart: one at a time). */
    getLayer: function (pid, lid) { return get('layers', pid + ':' + lid); },
    putLayer: function (pid, l) { return put('layers', pid + ':' + l.id, clean(l)); },
    deleteLayer: function (pid, lid) { return Promise.all([del('layers', pid + ':' + lid), delPrefix('files', pid + ':' + lid + ':')]); },
    deleteProject: function (id) { return Promise.all([del('projects', id), delPrefix('layers', id + ':'), delPrefix('files', id + ':')]); },
    putFile: function (pid, lid, name, data) { return put('files', pid + ':' + lid + ':' + name, data); },
    getFile: function (pid, lid, name) { return get('files', pid + ':' + lid + ':' + name); },
    /** Names of a layer's stored files, without reading them. */
    fileNames: function (pid, lid) { var pre = pid + ':' + lid + ':'; return keys('files').then(function (ks) { return ks.filter(function (k) { return String(k).indexOf(pre) === 0; }).map(function (k) { return String(k).slice(pre.length); }); }); },
    getFiles: function (pid, lid) {
      var pre = pid + ':' + lid + ':';
      return keys('files').then(function (ks) { ks = ks.filter(function (k) { return String(k).indexOf(pre) === 0; }); return Promise.all(ks.map(function (k) { return get('files', k).then(function (d) { return { name: String(k).slice(pre.length), data: d }; }); })); });
    }
  };
  global.Store = Store;
})(typeof window !== 'undefined' ? window : global);
