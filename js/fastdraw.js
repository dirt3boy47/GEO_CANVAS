/* GeoCanvas — fast map drawing for phones.
 * 1. VecCanvas: one canvas shared by every GIS/KML, drawing, track and photo-point layer that sits together in the layer list
 *    (instead of one full-screen canvas per layer, which ran iPhones out of canvas memory). It draws the layers in list order,
 *    each at its own opacity, and skips hidden ones.
 * 2. Big lines and areas are drawn from a simplified copy when zoomed out, and shapes outside the view aren't projected at all
 *    until they come into view.
 * 3. Labels are painted on one canvas above the map, topmost layer first, leaving out any that would overlap one already placed.
 * 4. A shared canvas that is slow to redraw (big layers on a phone) redraws after a zoom or a long pan in small pieces between
 *    frames, onto a spare canvas, while the old picture stays on screen (stretched by the zoom); then the two are swapped.
 *    Fingers on the map are never held up by a redraw.
 * 5. Map pins (placemark icons, photo pins) are only put on the page near the screen (every pin on the page costs the
 *    browser on each frame). In phone lite mode they are small dots on the shared canvas when zoomed out (below zoom 16).
 * 6. What each layer costs on this device (memory), shown in its options, the layer list and a meter under the list,
 *    with a warning when a project comes close to what the device can comfortably hold.
 */
(function (global) {
  'use strict';
  var GC = global.GC, L = global.L;

  // ---------- 1. the shared canvas ----------
  GC.VecCanvas = L.Canvas.extend({
    initialize: function (options) {
      L.Canvas.prototype.initialize.call(this, options);
      this._gcOrder = []; this._gcAlpha = {}; this._gcOff = {}; this._gcA = 1;
    },
    /** Which layers it holds (bottom first), their opacity, and which are switched off. Redraws if anything changed. */
    setLayers: function (order, alpha, off) {
      var sig = order.join(',') + '|' + order.map(function (id) { return (alpha[id] == null ? 1 : alpha[id]) + (off[id] ? 'x' : ''); }).join(',');
      this._gcOrder = order; this._gcAlpha = alpha; this._gcOff = off;
      if (sig === this._gcSig) return;
      this._gcSig = sig;
      if (this._map && this._ctx) { if (this._redrawRequest) { L.Util.cancelAnimFrame(this._redrawRequest); this._redrawRequest = null; } this._redrawBounds = null; this._redraw(); }
    },
    isEmpty: function () { return !this._drawFirst; },
    // After a pan (same zoom, same size) the picture is slid across and only the strips that came into view are drawn,
    // instead of redrawing every shape (Leaflet's way, which costs most on a phone).
    _update: function () {
      if (this._map._animatingZoom && this._bounds) return;
      var old = this._bounds, oldZoom = this._zoom, oldCenter = this._center, c = this._container, m = L.Browser.retina ? 2 : 1;
      if (!this._postponeUpdatePaths && this._gcSlow && (this._gcFresh || this._gcJob) && old) { // a slow canvas: redraw in pieces
        var vis = this._gcVis || { c: oldCenter, z: oldZoom }; // what the canvas on screen shows until the new picture is ready
        L.Renderer.prototype._update.call(this);
        if (!this._gcJob && oldZoom === this._zoom && this._gcFresh && this._gcSlide(old, c, m)) return;
        startJob(this, vis);
        return;
      }
      stopJob(this);
      if (this._gcNeedProj) { this._gcNeedProj = false; for (var id in this._layers) this._layers[id]._project(); }
      L.Renderer.prototype._update.call(this);
      if (old && oldZoom === this._zoom && this._gcFresh && this._gcSlide(old, c, m)) return;
      this._gcFresh = false; // resized and cleared: nothing to slide until it has been drawn in full
      var t0 = now();
      L.Canvas.prototype._update.call(this);
      if (!this._postponeUpdatePaths) this._gcSlow = now() - t0 > SLOW_MS;
    },
    /** Slides the picture after a pan at the same zoom; false if too little of it is still in view. */
    _gcSlide: function (old, c, m) {
      var b = this._bounds, size = b.getSize();
      this._gcShift = null;
      if (size.x === old.getSize().x && size.y === old.getSize().y && c.width === m * size.x && c.height === m * size.y) {
        var ix = Math.max(b.min.x, old.min.x), iy = Math.max(b.min.y, old.min.y), ax = Math.min(b.max.x, old.max.x), ay = Math.min(b.max.y, old.max.y);
        if (ax - ix > size.x / 4 && ay - iy > size.y / 4) { // enough of the old picture is still in view
          var ctx = this._ctx;
          ctx.save(); ctx.setTransform(1, 0, 0, 1, 0, 0);
          ctx.globalCompositeOperation = 'copy'; ctx.drawImage(c, (old.min.x - b.min.x) * m, (old.min.y - b.min.y) * m);
          ctx.restore();
          var strips = [];
          if (b.min.x < old.min.x) strips.push(L.bounds([b.min.x, b.min.y], [old.min.x, b.max.y]));
          if (b.max.x > old.max.x) strips.push(L.bounds([old.max.x, b.min.y], [b.max.x, b.max.y]));
          if (b.min.y < old.min.y) strips.push(L.bounds([b.min.x, b.min.y], [b.max.x, old.min.y]));
          if (b.max.y > old.max.y) strips.push(L.bounds([b.min.x, old.max.y], [b.max.x, b.max.y]));
          this._gcShift = strips;
          L.DomUtil.setPosition(c, b.min);
          ctx.setTransform(m, 0, 0, m, 0, 0); ctx.translate(-b.min.x, -b.min.y);
          this.fire('update');
          return true;
        }
      }
      return false;
    },
    // after a zoom: a slow canvas projects its shapes in the pieces of its redraw
    _onZoomEnd: function () { if (this._gcSlow && (this._gcFresh || this._gcJob)) { this._gcNeedProj = true; return; } L.Canvas.prototype._onZoomEnd.call(this); },
    // while a redraw runs, the canvas on screen still shows the old picture: zoom animations move that one
    _updateTransform: function (center, zoom) {
      var v = this._gcVis;
      if (!v) return L.Canvas.prototype._updateTransform.call(this, center, zoom);
      var c = this._center, z = this._zoom; this._center = v.c; this._zoom = v.z;
      try { L.Canvas.prototype._updateTransform.call(this, center, zoom); } finally { this._center = c; this._zoom = z; }
    },
    _redraw: function () {
      var job = this._gcJob;
      if (job) { this._redrawRequest = null; this._redrawBounds = null; if (job.phase === 2) job.redo = true; return; } // drawn by the job
      var full = !this._redrawBounds, t0 = now();
      L.Canvas.prototype._redraw.call(this);
      if (full && now() - t0 > SLOW_MS / 2) this._gcSlow = true;
    },
    // a tap or hover tests the shapes at their new positions: finish the redraw first
    _onClick: function (e) { if (this._gcJob) finishJob(this); return L.Canvas.prototype._onClick.call(this, e); },
    _handleMouseHover: function (e, p) { if (this._gcJob) finishJob(this); return L.Canvas.prototype._handleMouseHover.call(this, e, p); },
    _updatePaths: function () {
      if (this._postponeUpdatePaths) return;
      var strips = this._gcShift; this._gcShift = null;
      if (!strips) {
        L.Canvas.prototype._updatePaths.call(this); this._gcFresh = true;
        if (this._redrawRequest) { L.Util.cancelAnimFrame(this._redrawRequest); this._redrawRequest = null; } // all drawn: a pending redraw (Leaflet's would be a full one) isn't needed
        return;
      }
      this._redrawBounds = null;
      for (var id in this._layers) this._layers[id]._update(); // clip to the new view (and project shapes that came into view)
      for (var i = 0; i < strips.length; i++) { this._redrawBounds = strips[i]; this._redraw(); } // _clear + _draw, clipped to the strip
      this._gcFresh = true;
    },
    onRemove: function () { stopJob(this); this._gcFresh = false; return L.Canvas.prototype.onRemove.apply(this, arguments); },
    _draw: function () {
      var bounds = this._redrawBounds, ctx = this._ctx, buckets = {}, keys = [], o, k, i, j;
      for (o = this._drawFirst; o; o = o.next) { k = o.layer.options.gcl || ''; if (!buckets[k]) { buckets[k] = []; keys.push(k); } buckets[k].push(o.layer); }
      var order = [];
      for (i = 0; i < this._gcOrder.length; i++) if (buckets[this._gcOrder[i]]) order.push(this._gcOrder[i]);
      for (i = 0; i < keys.length; i++) if (order.indexOf(keys[i]) < 0) order.push(keys[i]);
      ctx.save();
      if (bounds) { var size = bounds.getSize(); ctx.beginPath(); ctx.rect(bounds.min.x, bounds.min.y, size.x, size.y); ctx.clip(); }
      this._drawing = true;
      for (i = 0; i < order.length; i++) {
        var id = order[i], arr = buckets[id]; if (this._gcOff[id]) continue;
        this._gcA = this._gcAlpha[id] == null ? 1 : +this._gcAlpha[id];
        for (j = 0; j < arr.length; j++) { var layer = arr[j]; if (!bounds || (layer._pxBounds && layer._pxBounds.intersects(bounds))) layer._updatePath(); }
      }
      this._gcA = 1; this._drawing = false;
      ctx.restore();
    },
    _fillStroke: function (ctx, layer) {
      var o = layer.options, a = this._gcA;
      if (o.fill) { ctx.globalAlpha = o.fillOpacity * a; ctx.fillStyle = o.fillColor || o.color; ctx.fill(o.fillRule || 'evenodd'); }
      if (o.stroke && o.weight !== 0) {
        if (ctx.setLineDash) ctx.setLineDash(o._dashArray || []);
        ctx.globalAlpha = o.opacity * a; ctx.lineWidth = o.weight; ctx.strokeStyle = o.color; ctx.lineCap = o.lineCap; ctx.lineJoin = o.lineJoin; ctx.stroke();
      }
    }
  });

  // ---------- 4. redrawing a slow canvas in pieces ----------
  var SLOW_MS = 40, SLICE_MS = 12; // a full redraw slower than SLOW_MS is done in slices of SLICE_MS
  var now = global.performance && performance.now ? function () { return performance.now(); } : Date.now;
  var queue = [], spare = null, spareT = null, posted = false, chan = null;
  function post() {
    if (posted) return; posted = true;
    if (!chan && global.MessageChannel) { chan = new MessageChannel(); chan.port1.onmessage = run; }
    if (chan) chan.port2.postMessage(0); else setTimeout(run, 0);
  }
  /** One spare canvas, shared (one redraw at a time), let go when it has been idle for a while. */
  function spareCanvas(w, h) {
    if (!spare) spare = document.createElement('canvas');
    if (spare.width !== w || spare.height !== h) { spare.width = w; spare.height = h; }
    clearTimeout(spareT); spareT = setTimeout(function () { if (!queue.length && spare) { spare.width = spare.height = 0; spare = null; } }, 15000);
    return spare;
  }
  function startJob(r, vis) {
    var old = r._gcJob;
    r._gcVis = vis;
    r._gcJob = { phase: 0, i: 0, list: null, proj: !!(r._gcNeedProj || (old && old.proj)), b: r._bounds, busy: 0 };
    r._gcNeedProj = false; r._gcFresh = false; r._gcShift = null;
    if (queue.indexOf(r) < 0) queue.push(r);
    post();
  }
  function stopJob(r) {
    if (!r._gcJob && !r._gcVis) return;
    if (r._gcJob && r._gcJob.proj && r._gcJob.phase === 0) r._gcNeedProj = true; // stopped before every shape was projected for the new zoom
    r._gcJob = null; r._gcVis = null;
    var i = queue.indexOf(r); if (i >= 0) queue.splice(i, 1);
  }
  function run() {
    posted = false;
    var end = now() + SLICE_MS;
    while (queue.length && now() < end) { var r = queue[0]; if (!r._map || !r._gcJob || step(r, end)) queue.shift(); }
    if (queue.length) post();
  }
  function finishJob(r) { if (r._gcJob && r._map) step(r, Infinity); var i = queue.indexOf(r); if (i >= 0) queue.splice(i, 1); }
  /** Works on r's redraw until the deadline; true when it is done (the new picture is on screen). */
  function step(r, end) {
    var job = r._gcJob, t0 = now(), x, k;
    try {
      while (now() < end) {
        if (job.phase < 2) { // 0: project (after a zoom), 1: fit to the new view
          if (job.phase === 0 && !job.proj) { job.phase = 1; continue; }
          if (!job.list) { job.list = []; for (k in r._layers) job.list.push(r._layers[k]); job.i = 0; }
          if (job.i >= job.list.length) { job.phase++; job.list = null; continue; }
          x = job.list[job.i++]; if (x._map && x._renderer === r) { if (job.phase === 0) x._project(); else x._update(); }
          continue;
        }
        if (!job.list || job.redo) {
          for (k = 0; k < queue.length; k++) { var q = queue[k]._gcJob; if (q && q !== job && q.phase === 2) q.redo = true; } // one spare canvas: another half-drawn picture starts again
          job.list = drawList(r); job.i = 0; job.redo = false; job.ctx = clearSpare(r, job.b);
        }
        if (job.i >= job.list.length) { commit(r, job); return true; }
        var stop = Math.min(job.list.length, job.i + 40), vctx = r._ctx;
        r._ctx = job.ctx; r._drawing = true;
        try {
          for (; job.i < stop; job.i++) { var it = job.list[job.i]; x = it[0]; if (!x._map || x._renderer !== r) continue; r._gcA = it[1]; x._updatePath(); }
        } finally { r._ctx = vctx; r._drawing = false; r._gcA = 1; }
      }
      return false;
    } finally { job.busy += now() - t0; }
  }
  /** The shapes to draw, in layer order, with each layer's opacity (hidden layers left out). */
  function drawList(r) {
    var buckets = {}, keys = [], o, k, i, out = [];
    for (o = r._drawFirst; o; o = o.next) { k = o.layer.options.gcl || ''; if (!buckets[k]) { buckets[k] = []; keys.push(k); } buckets[k].push(o.layer); }
    var order = [];
    for (i = 0; i < r._gcOrder.length; i++) if (buckets[r._gcOrder[i]]) order.push(r._gcOrder[i]);
    for (i = 0; i < keys.length; i++) if (order.indexOf(keys[i]) < 0) order.push(keys[i]);
    order.forEach(function (id) { if (r._gcOff[id]) return; var a = r._gcAlpha[id] == null ? 1 : +r._gcAlpha[id]; buckets[id].forEach(function (x) { out.push([x, a]); }); });
    return out;
  }
  function clearSpare(r, b) {
    var m = L.Browser.retina ? 2 : 1, size = b.getSize(), c = spareCanvas(m * size.x, m * size.y), ctx = c.getContext('2d');
    ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.clearRect(0, 0, c.width, c.height);
    ctx.setTransform(m, 0, 0, m, 0, 0); ctx.translate(-b.min.x, -b.min.y);
    return ctx;
  }
  /** The new picture goes on screen in place of the old one. */
  function commit(r, job) {
    var c = r._container, b = job.b, size = b.getSize(), m = L.Browser.retina ? 2 : 1, ctx = r._ctx;
    L.DomUtil.setPosition(c, b.min); // also drops the stretch of the zoom
    if (c.width !== m * size.x || c.height !== m * size.y) { c.width = m * size.x; c.height = m * size.y; c.style.width = size.x + 'px'; c.style.height = size.y + 'px'; }
    ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.globalAlpha = 1; ctx.globalCompositeOperation = 'copy';
    ctx.drawImage(job.ctx.canvas, 0, 0);
    ctx.globalCompositeOperation = 'source-over';
    ctx.setTransform(m, 0, 0, m, 0, 0); ctx.translate(-b.min.x, -b.min.y);
    r._gcJob = null; r._gcVis = null; r._gcFresh = true;
    if (r._redrawRequest) { L.Util.cancelAnimFrame(r._redrawRequest); r._redrawRequest = null; } r._redrawBounds = null;
    if (job.busy < SLOW_MS / 2) r._gcSlow = false; // got quick (fewer shapes): back to drawing at once
    if (GC.redrawLabels) GC.redrawLabels(); // small areas' labels depend on their size on screen
  }
  /** Finishes any redraw in progress at once (before testing what was tapped). */
  GC.flushDraw = function () { while (queue.length) { var r = queue[0]; if (r._gcJob && r._map) step(r, Infinity); queue.shift(); } };
  /** True while a redraw is in progress (tests wait for it). */
  GC.drawing = function () { return queue.length > 0; };

  // ---------- 2. simplified when zoomed out; nothing projected off screen ----------
  /** The view's area (with a wide margin) in lat/long, worked out once per map position. */
  function viewLL(map) {
    if (!map._gcVB) { var b = map.getBounds(); map._gcVB = b.isValid() ? b.pad(0.5) : null; }
    return map._gcVB;
  }
  var hooked = null;
  function hookMap(map) {
    if (hooked === map) return; hooked = map;
    map.on('move zoom viewreset resize zoomend moveend', function () { map._gcVB = null; });
  }
  function simplifyRing(lls, tol, closed) {
    if (lls.length <= 4) return lls;
    var c = Math.cos(lls[0].lat * Math.PI / 180), pts = new Array(lls.length), i;
    for (i = 0; i < lls.length; i++) { var q = new L.Point(lls[i].lng * c, lls[i].lat); q.ll = lls[i]; pts[i] = q; }
    var s = L.LineUtil.simplify(pts, tol);
    if (closed && s.length < 3) return [lls[0], lls[lls.length >> 1], lls[lls.length - 1]]; // smaller than a pixel: a speck, as before
    if (s.length < 2) return [lls[0], lls[lls.length - 1]];
    var out = new Array(s.length); for (i = 0; i < s.length; i++) out[i] = s[i].ll;
    return out;
  }
  function lodOf(arr, tol, closed) {
    if (!arr.length) return arr;
    if (arr[0] instanceof L.LatLng) return simplifyRing(arr, tol, closed);
    return arr.map(function (a) { return lodOf(a, tol, closed); });
  }
  var FULL_FROM = 15; // from this zoom on, shapes are drawn from all their points
  function latlngsFor(path, z) {
    if (z >= FULL_FROM) return path._latlngs;
    var c = path._gcL || (path._gcL = { keys: [] }), key = Math.floor(z);
    if (c[key]) return c[key];
    var lat = path._bounds.getCenter().lat, tol = 0.5 * 360 / (256 * Math.pow(2, key)) * Math.cos(lat * Math.PI / 180);
    var lod = lodOf(path._latlngs, tol, path instanceof L.Polygon);
    c[key] = lod; c.keys.push(key);
    if (c.keys.length > 3) delete c[c.keys.shift()]; // a few zoom levels kept
    return lod;
  }
  var P = L.Polyline.prototype, baseProject = P._project, baseUpdate = P._update, baseSet = P._setLatLngs, baseSimplify = P._simplifyPoints, baseAdd = P.addLatLng;
  P._project = function () {
    if (!this.options.gcLod || !this._map || !this._bounds.isValid()) return baseProject.call(this);
    var map = this._map; hookMap(map);
    var vb = viewLL(map);
    if (vb && !vb.intersects(this._bounds)) { // off screen: only its box, projected when it comes into view
      this._gcStale = true; this._rings = []; this._parts = [];
      this._rawPxBounds = L.bounds(map.latLngToLayerPoint(this._bounds.getNorthWest()), map.latLngToLayerPoint(this._bounds.getSouthEast()));
      this._updateBounds();
      return;
    }
    this._gcStale = false;
    var full = this._latlngs, z = map.getZoom();
    this._gcSimple = z < FULL_FROM; // already simplified for this zoom: Leaflet's own pass after every pan isn't needed
    this._latlngs = latlngsFor(this, z);
    try { baseProject.call(this); } finally { this._latlngs = full; }
  };
  P._update = function () {
    if (this._gcStale && this._map) { var vb = viewLL(this._map); if (!vb || vb.intersects(this._bounds)) this._project(); }
    return baseUpdate.call(this);
  };
  P._setLatLngs = function (latlngs) { this._gcL = null; return baseSet.call(this, latlngs); }; // edited: forget the simplified copies
  P.addLatLng = function (latlng, latlngs) { this._gcL = null; return baseAdd.call(this, latlng, latlngs); }; // a GPS track growing
  P._simplifyPoints = function () { if (this._gcSimple && this.options.gcLod) return; return baseSimplify.apply(this, arguments); };

  // ---------- 5. map pins: on the page only near the screen; dots when zoomed out in lite mode ----------
  var LITE_Z = 16, pins = typeof Set === 'function' ? new Set() : null, pinMap = null;
  var MP = L.Marker.prototype, mAdd = MP.onAdd, mRemove = MP.onRemove, mSet = MP.setLatLng;
  function dotsNow(map) { return !!(GC.lite && GC.lite() && map.getZoom() < LITE_Z); }
  function showIcon(m, map) { if (m._gcOn) return; m._gcOn = true; m._initIcon(); m.update(); if (m._zoomAnimated) map.on('zoomanim', m._animateZoom, m); }
  function hideIcon(m, map) { if (!m._gcOn) return; m._gcOn = false; if (m._zoomAnimated) map.off('zoomanim', m._animateZoom, m); m._removeIcon(); m._removeShadow(); }
  function showDot(m, map) {
    if (m._gcDot) return;
    var o = m.options;
    m._gcDot = L.circleMarker(m._latlng, { renderer: o.gcR, pane: o.pane, gcl: o.gcl, radius: 4.5, color: '#fff', weight: 1.5, fillColor: o.gcDot, fillOpacity: 1, interactive: false });
    map.addLayer(m._gcDot);
  }
  function hideDot(m, map) { if (!m._gcDot) return; map.removeLayer(m._gcDot); m._gcDot = null; }
  function placePin(m, map, dots, vb) {
    if (dots && m.options.gcDot) { hideIcon(m, map); showDot(m, map); return; }
    hideDot(m, map);
    if (!vb || vb.contains(m._latlng)) showIcon(m, map); else hideIcon(m, map);
  }
  function placePins() {
    var map = pinMap; if (!map || !pins) return;
    map._gcVB = null; var dots = dotsNow(map), vb = viewLL(map);
    pins.forEach(function (m) { if (m._map === map) placePin(m, map, dots, vb); });
  }
  MP.onAdd = function (map) {
    if (!this.options.gcV || !pins) return mAdd.call(this, map);
    this._zoomAnimated = this._zoomAnimated && map.options.markerZoomAnimation;
    if (pinMap !== map) { pinMap = map; map.on('zoomend moveend viewreset', placePins); }
    pins.add(this); this._gcOn = false;
    placePin(this, map, dotsNow(map), viewLL(map));
  };
  MP.onRemove = function (map) {
    if (!this.options.gcV || !pins) return mRemove.call(this, map);
    pins.delete(this); hideIcon(this, map); hideDot(this, map);
  };
  MP.setLatLng = function (ll) { var r = mSet.call(this, ll); if (this._gcDot) this._gcDot.setLatLng(this._latlng); return r; };
  /** Lite mode switched on or off (Settings): pins and CAD drawings follow at once. */
  GC.liteChanged = function () { placePins(); if (GC.map) GC.map.fire('moveend'); };

  // ---------- 6. what each layer costs on this device ----------
  // Measured in Chromium on an emulated iPhone: a GIS shape point takes ~45 bytes kept and ~100 more while shown, a GPS
  // track point ~60 + ~100. Pictures (plans, GeoPDFs, CAD canvases, map tiles) cost width × height × 4 once decoded.
  var MB = 1048576, sizes = typeof WeakMap === 'function' ? new WeakMap() : null;
  function countPts(c) { if (!c || !c.length) return 0; if (typeof c[0] === 'number') return 1; var n = 0; for (var i = 0; i < c.length; i++) n += countPts(c[i]); return n; }
  function geomPts(g) { return !g ? 0 : g.geometries ? g.geometries.reduce(function (a, x) { return a + geomPts(x); }, 0) : countPts(g.coordinates); }
  function vecPts(fs) {
    var hit = sizes && sizes.get(fs); if (hit && hit.n === fs.length) return hit.v;
    var v = 0; for (var i = 0; i < fs.length; i++) v += geomPts(fs[i].geometry);
    if (sizes) sizes.set(fs, { n: fs.length, v: v });
    return v;
  }
  function screenCanvas(pad) { var s = GC.map ? GC.map.getSize() : { x: 1024, y: 768 }, d = Math.min(2, global.devicePixelRatio || 1); return s.x * (1 + 2 * pad) * s.y * (1 + 2 * pad) * d * d * 4; }
  /** Bytes of pictures a shown layer holds right now (decoded images, its own canvas, map tiles). */
  function pictures(v) {
    var b = 0;
    var walk = function (x) {
      if (x.eachLayer) x.eachLayer(walk);
      if (x._w && x._h) b += x._w * x._h * 4;
      else if (x._image && x._image.naturalWidth) b += x._image.naturalWidth * x._image.naturalHeight * 4;
      if (x._tiles) b += Object.keys(x._tiles).length * 262144;
      if (x._cv && x._cv.width) b += x._cv.width * x._cv.height * 4;
    };
    if (v && v.group) v.group.eachLayer(walk);
    return b;
  }
  /** A layer's memory on this device, in MB: kept (hidden), shown, and now; its level: light, medium or heavy. */
  GC.layerCost = function (l) {
    var v = GC.views && GC.views[l.id], live = !!(v && v.live), kept = 0, shown = 0, pics = 0, k = l.kind, n;
    if (k === 'stub') return { kept: 0, shown: 0, now: 0, live: false, level: 'light' }; // on the team shelf: nothing on this device
    if (k === 'vector') { var fs = (l.geojson && l.geojson.features) || [], pts = vecPts(fs); kept = pts * 45 + fs.length * 250; shown = kept + pts * 100 + fs.length * 600; }
    else if (k === 'track') { n = (l.tracks || []).reduce(function (a, t) { return a + t.points.length; }, 0); kept = n * 60; shown = kept + n * 100; }
    else if (k === 'drawing') { n = 0; (l.items || []).forEach(function (it) { n += (it.pts || it.points || []).length; }); kept = n * 50 + (l.items || []).length * 300; shown = kept + n * 60 + (l.items || []).length * 400; }
    else if (k === 'waypoints') { n = (l.waypoints || []).length; kept = n * 500; shown = kept + n * 1500; }
    else if (k === 'permits') { n = 0; (l.permits || []).forEach(function (p) { n += JSON.stringify(p).length; }); kept = n * 2; shown = kept + (l.permits || []).length * 2000; } // signatures are small pictures in the log
    else if (k === 'cad' || (k === 'libmap' && GC.mymaps && (GC.mymaps.get(l.ref) || {}).kind === 'cad')) {
      var c = k === 'cad' ? l.cad : GC.mymaps.get(l.ref).cad, len = c ? (c.data || '').length + (c.fillData || '').length : 0;
      kept = k === 'cad' ? len * 2 + ((c && c.texts) || []).length * 200 : 0; // a My maps drawing is kept once, in My maps
      shown = kept + len / 3 * 16 + ((c && c.n) || 0) * 100 + screenCanvas(0.3);
    } else if (k === 'raster' || k === 'geopdf') {
      var bytes = k === 'raster' ? (l.dataURL || '').length : (l.pieces || []).reduce(function (a, q) { return a + String(q.url || '').length; }, 0);
      kept = bytes; shown = kept + bytes * 0.75 * 8; // a picture file decodes to roughly 8 × its size
    } else { kept = 0; shown = 12 * MB; } // online maps and My maps pictures: map images near the screen
    if (live && /^(raster|geopdf|service|libmap|cad)$/.test(k)) { pics = pictures(v); if (pics) shown = kept + (k === 'cad' ? shown - kept - screenCanvas(0.3) + pics : pics); } // what it really holds now
    var now = live ? shown : kept;
    return { kept: kept / MB, shown: shown / MB, now: now / MB, live: live, level: shown < 5 * MB ? 'light' : shown < 25 * MB ? 'medium' : 'heavy' };
  };
  function mb(x) { return x < 1 ? 'under 1 MB' : 'about ' + (x < 10 ? Math.round(x * 2) / 2 : Math.round(x)) + ' MB'; }
  /** One line for a layer's options: what it costs here. */
  GC.costText = function (l) {
    var c = GC.layerCost(l), lv = { light: 'light', medium: 'medium', heavy: 'heavy' }[c.level];
    return l.visible ? 'On this device: ' + mb(c.shown) + ' (' + lv + ')' : 'Hidden: ' + mb(c.now) + ' kept, ' + mb(c.shown) + ' when shown (' + lv + ')';
  };
  /** Roughly what this device can comfortably give the app. */
  GC.memBudget = function () {
    var tablet = !GC.smallScreen && ('ontouchend' in document), b = GC.smallScreen ? 350 : tablet ? 700 : 1500, dm = navigator.deviceMemory;
    return dm ? Math.min(b, Math.max(250, dm * 1024 * 0.3)) : b;
  };
  /** The project's memory on this device: total MB, budget and the heaviest shown layers. */
  GC.memEstimate = function () {
    var ls = (GC.project && GC.project.layers) || [], data = 0, rows = [], canv = 0, tiles = 0, own = 0;
    ls.forEach(function (l) { var c = GC.layerCost(l); data += c.now; if (l.visible) rows.push({ l: l, mb: c.now }); if (c.live && l.kind === 'service') own += c.now; });
    [].forEach.call(document.querySelectorAll('.leaflet-map-pane canvas'), function (c) { if (!c.classList.contains('gc-cad')) canv += c.width * c.height * 4; });
    tiles = document.querySelectorAll('.leaflet-map-pane img.leaflet-tile').length * 262144 / MB - own;
    var total = 30 + data + canv / MB + Math.max(0, tiles); // 30: the app itself
    rows.sort(function (a, b) { return b.mb - a.mb; });
    return { total: total, budget: GC.memBudget(), heavy: rows.filter(function (r) { return r.mb >= 5; }).slice(0, 3) };
  };
  var memT = null, warned = {};
  /** The meter under the layer list (and a one-off warning near the limit). Cheap to call often. */
  GC.updateMemory = function () {
    clearTimeout(memT);
    memT = setTimeout(function () {
      var el = document.getElementById('mem-meter'); if (!el || !GC.project) return;
      var e = GC.memEstimate(), f = e.total / e.budget, col = f < 0.6 ? '#2e9e44' : f < 0.85 ? '#e8890c' : '#d93025';
      var names = e.heavy.map(function (r) { return GC.esc(r.l.name) + ' ' + Math.round(r.mb) + ' MB'; }).join(', ');
      el.innerHTML = '<div class="mm-bar"><i style="width:' + Math.min(100, Math.round(f * 100)) + '%;background:' + col + '"></i></div>' +
        '<div class="mm-txt">Memory on this ' + (GC.smallScreen ? 'phone' : 'device') + ': about ' + Math.round(e.total) + ' MB of ' + Math.round(e.budget) + ' MB' + (names ? ' · heaviest: ' + names : '') + '</div>';
      el.title = 'An estimate of what this project takes on this device. Hidden layers cost little; hide heavy ones to keep the app smooth.';
      if (f > 0.85 && !warned[GC.project.id] && e.heavy.length) {
        warned[GC.project.id] = 1;
        GC.toast('This project is close to what this ' + (GC.smallScreen ? 'phone' : 'device') + ' can comfortably hold (about ' + Math.round(e.total) + ' of ' + Math.round(e.budget) + ' MB). Hiding a heavy layer keeps it smooth: ' + e.heavy.map(function (r) { return r.l.name + ' (' + Math.round(r.mb) + ' MB)'; }).join(', ') + '.', 'warn', 10000);
      }
    }, 400);
  };
  if (GC.map) GC.map.on('moveend', function () { GC.updateMemory(); });

  // ---------- 3. labels painted on one canvas, without overlaps ----------
  var FONT = '600 11.5px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
  var widths = new Map();
  function textWidth(ctx, font, t) {
    var k = font + '|' + t, w = widths.get(k);
    if (w == null) { ctx.font = font; w = ctx.measureText(t).width; if (widths.size > 20000) widths.clear(); widths.set(k, w); }
    return w;
  }
  /** Where a label sits: polygons and lines at their centre, points at the point (worked out once). */
  function anchorOf(lb) {
    if (lb.ll) return lb.ll;
    var x = lb.lay;
    try { lb.ll = x.getLatLng ? x.getLatLng() : x.getCenter(); } catch (e) { lb.ll = x.getBounds ? x.getBounds().getCenter() : null; }
    return lb.ll;
  }
  function roundRect(ctx, x, y, w, h, r) { ctx.beginPath(); ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r); ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath(); }

  var Labels = L.Layer.extend({
    onAdd: function (map) {
      var pane = map.getPane('gclabels') || map.createPane('gclabels');
      pane.style.zIndex = 650; pane.style.pointerEvents = 'none';
      this._c = L.DomUtil.create('canvas', 'gc-labels', pane);
      this._c.style.position = 'absolute'; this._c.style.pointerEvents = 'none';
      this._ctx = this._c.getContext('2d');
      this.request();
    },
    onRemove: function () { L.DomUtil.remove(this._c); this._c = null; },
    getEvents: function () {
      var self = this;
      return { moveend: this.request, zoomend: this.request, resize: this.request, viewreset: this.request,
        zoomstart: function () { if (self._c) self._c.style.visibility = 'hidden'; } };
    },
    /** Redraw on the next frame (cheap to call often). */
    request: function () {
      if (this._raf || !this._map) return;
      var self = this;
      this._raf = L.Util.requestAnimFrame(function () { self._raf = null; self.draw(); });
    },
    draw: function () {
      var map = this._map, c = this._c; if (!map || !c) return;
      var size = map.getSize(), r = Math.min(global.devicePixelRatio || 1, 2), ctx = this._ctx;
      if (c.width !== Math.round(size.x * r) || c.height !== Math.round(size.y * r)) { c.width = Math.round(size.x * r); c.height = Math.round(size.y * r); c.style.width = size.x + 'px'; c.style.height = size.y + 'px'; }
      L.DomUtil.setPosition(c, map.containerPointToLayerPoint([0, 0]));
      c.style.visibility = '';
      ctx.setTransform(r, 0, 0, r, 0, 0); ctx.clearRect(0, 0, size.x, size.y);
      if (!GC.project) return;
      var placed = [], CELL = 64, grid = {}, n = 0;
      var free = function (x0, y0, x1, y1) {
        for (var gx = Math.floor(x0 / CELL); gx <= Math.floor(x1 / CELL); gx++) for (var gy = Math.floor(y0 / CELL); gy <= Math.floor(y1 / CELL); gy++) {
          var cell = grid[gx + ',' + gy]; if (!cell) continue;
          for (var i = 0; i < cell.length; i++) { var b = placed[cell[i]]; if (x0 < b[2] && x1 > b[0] && y0 < b[3] && y1 > b[1]) return false; }
        }
        return true;
      };
      var take = function (x0, y0, x1, y1) {
        placed.push([x0, y0, x1, y1]);
        for (var gx = Math.floor(x0 / CELL); gx <= Math.floor(x1 / CELL); gx++) for (var gy = Math.floor(y0 / CELL); gy <= Math.floor(y1 / CELL); gy++) (grid[gx + ',' + gy] || (grid[gx + ',' + gy] = [])).push(placed.length - 1);
      };
      var ls = GC.project.layers;
      for (var li = ls.length - 1; li >= 0; li--) { // topmost layer first
        var l = ls[li], v = GC.views[l.id];
        if (!l.visible || !v || !v.live || !v.labels || !v.labels.length) continue;
        ctx.globalAlpha = l.opacity == null ? 1 : Math.max(0.35, +l.opacity);
        for (var k = 0; k < v.labels.length; k++) {
          var lb = v.labels[k], ll = anchorOf(lb); if (!ll) continue;
          var p = map.latLngToContainerPoint(ll), x = p.x + (lb.dx || 0), y = p.y + (lb.dy || 0);
          if (x < -300 || y < -40 || x > size.x + 300 || y > size.y + 40) continue;
          var font = lb.font || FONT, w = textWidth(ctx, font, lb.text), h, x0, y0;
          if (lb.kind === 'center') {
            var px = lb.lay && lb.lay._pxBounds; // an area too small on screen for its label: left out
            if (px && lb.area) { var ps = px.getSize(); if (ps.x < w * 0.6 && ps.y < 18) continue; }
            h = 17; x0 = x - w / 2 - 6; y0 = y - h / 2;
          } else { h = lb.box ? 17 : (lb.size || 12.5) * 1.3; x0 = x; y0 = y - h / 2; }
          var bw = w + (lb.box || lb.kind === 'center' ? 12 : 4);
          if (x0 + bw < 0 || y0 + h < 0 || x0 > size.x || y0 > size.y) continue;
          if (!free(x0 - 2, y0 - 1, x0 + bw + 2, y0 + h + 1)) continue;
          take(x0 - 2, y0 - 1, x0 + bw + 2, y0 + h + 1);
          ctx.font = font; ctx.textBaseline = 'middle'; ctx.textAlign = 'left';
          if (lb.box || lb.kind === 'center') {
            ctx.fillStyle = 'rgba(10,16,13,.72)'; roundRect(ctx, x0, y0, bw, h, 5); ctx.fill();
            ctx.fillStyle = '#fff'; ctx.fillText(lb.text, x0 + 6, y0 + h / 2 + 0.5);
          } else { // a placemark name: white (or its own colour) with a dark halo, like Google Earth
            ctx.lineJoin = 'round'; ctx.lineWidth = 3; ctx.strokeStyle = 'rgba(0,0,0,.85)'; ctx.strokeText(lb.text, x0 + 2, y0 + h / 2);
            ctx.fillStyle = lb.color || '#fff'; ctx.fillText(lb.text, x0 + 2, y0 + h / 2);
          }
          n++;
        }
      }
      ctx.globalAlpha = 1;
      this.count = n;
    }
  });
  GC.labels = new Labels();
  if (GC.map) GC.labels.addTo(GC.map);
  /** Labels to redraw (a layer changed, was shown or hidden). */
  GC.redrawLabels = function () { GC.labels.request(); };
})(window);
