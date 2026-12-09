/* GeoCanvas — fast map drawing for phones.
 * 1. VecCanvas: one canvas shared by every GIS/KML, drawing, track and photo-point layer that sits together in the layer list
 *    (instead of one full-screen canvas per layer, which ran iPhones out of canvas memory). It draws the layers in list order,
 *    each at its own opacity, and skips hidden ones.
 * 2. Big lines and areas are drawn from a simplified copy when zoomed out, and shapes outside the view aren't projected at all
 *    until they come into view.
 * 3. Labels are painted on one canvas above the map, topmost layer first, leaving out any that would overlap one already placed.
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
      var old = this._bounds, oldZoom = this._zoom, c = this._container, m = L.Browser.retina ? 2 : 1;
      L.Renderer.prototype._update.call(this);
      var b = this._bounds, size = b.getSize();
      this._gcShift = null;
      if (old && oldZoom === this._zoom && this._gcFresh && size.x === old.getSize().x && size.y === old.getSize().y && c.width === m * size.x && c.height === m * size.y) {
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
          return;
        }
      }
      this._gcFresh = false; // resized and cleared: nothing to slide until it has been drawn in full
      L.Canvas.prototype._update.call(this);
    },
    _updatePaths: function () {
      if (this._postponeUpdatePaths) return;
      var strips = this._gcShift; this._gcShift = null;
      if (!strips) { L.Canvas.prototype._updatePaths.call(this); this._gcFresh = true; return; }
      this._redrawBounds = null;
      for (var id in this._layers) this._layers[id]._update(); // clip to the new view (and project shapes that came into view)
      for (var i = 0; i < strips.length; i++) { this._redrawBounds = strips[i]; this._redraw(); } // _clear + _draw, clipped to the strip
      this._gcFresh = true;
    },
    onRemove: function () { this._gcFresh = false; return L.Canvas.prototype.onRemove.apply(this, arguments); },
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
