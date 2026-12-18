/* GeoCanvas web — application core: state, map, basemaps, layers, persistence, undo, sidebar.
   Every layer gets its own Leaflet pane, so the layer list order is exactly the drawing order.
   Drawing layers render through a per-layer canvas (Ink.InkPath); GIS layers through L.geoJSON. */
(function (global) {
  'use strict';
  var Geo = global.Geo, Ink = global.Ink, Store = global.Store;
  var $ = function (id) { return document.getElementById(id); };
  var GC = global.GC = { $: $, VERSION: '2026-12-18.14' };
  var TOOWOOMBA = [-27.5598, 151.9507];
  GC.TOOWOOMBA = TOOWOOMBA;

  // ---------- settings (per device) ----------
  var DEFAULTS = { coordFmt: 'dd', fingerDraw: false, crosshair: true, basemap: 'qld', tools: {}, tool: 'ballpoint', color: '#1e63d6', recent: [],
    eraserMode: 'object', eraserSize: 24, shapeKind: 'line', fill: false, dashed: false, textSize: 22, lite: 'auto', advanced: false, insp: false };
  GC.settings = (function () { try { return Object.assign({}, DEFAULTS, JSON.parse(localStorage.getItem('gc.settings') || '{}')); } catch (e) { return Object.assign({}, DEFAULTS); } })();
  GC.saveSettings = function () { try { localStorage.setItem('gc.settings', JSON.stringify(GC.settings)); } catch (e) { /* private mode */ } };
  GC.smallScreen = Math.min(global.screen ? global.screen.width : 1024, global.screen ? global.screen.height : 1024) < 600; // a phone
  /** Phone lite mode (Settings): pins as dots and no CAD hatching or text when zoomed out, fewer map images kept. On by default on phones. */
  GC.lite = function () { var v = GC.settings.lite; return v === 'on' || (v !== 'off' && GC.smallScreen); };
  /** Advanced mode (Settings, off by default, per device): terrain and ground levels, long and cross-sections (also through
      3D models), and running permits (raise, approve, issue, the register). Off, those stay out of the way; crew can still
      open a permit on the map and sign on. Elements with class "adv-only" show only in advanced mode (app.css). */
  GC.advanced = function () { return !!GC.settings.advanced; };
  GC.applyAdvanced = function () { document.body.classList.toggle('adv', GC.advanced()); };
  GC.applyAdvanced();

  // ---------- small UI helpers ----------
  GC.esc = function (s) { return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); };
  /** act: optional { label, fn } — a button in the toast. */
  GC.toast = function (msg, kind, ms, act) {
    var t = document.createElement('div'); t.className = 'toast' + (kind ? ' ' + kind : ''); t.textContent = msg;
    if (act) { var bt = document.createElement('button'); bt.className = 'btn toast-act'; bt.textContent = act.label; bt.onclick = function (e) { e.stopPropagation(); if (t.parentNode) t.parentNode.removeChild(t); act.fn(); }; t.appendChild(bt); }
    $('toasts').appendChild(t);
    while ($('toasts').children.length > 3) $('toasts').removeChild($('toasts').firstChild);
    setTimeout(function () { if (t.parentNode) t.parentNode.removeChild(t); }, ms || (kind === 'err' ? 7000 : 3800));
    t.onclick = function () { if (t.parentNode) t.parentNode.removeChild(t); };
  };
  GC.busy = function (text) { $('busy').hidden = !text; $('busy-text').textContent = text || ''; };
  GC.fmtDist = function (m) { return m >= 1000 ? (m / 1000).toFixed(m >= 10000 ? 1 : 2) + ' km' : (m >= 10 ? Math.round(m) : m.toFixed(1)) + ' m'; };
  GC.fmtArea = function (a) { return a >= 1e6 ? (a / 1e6).toFixed(2) + ' km²' : (a >= 1e4 ? (a / 1e4).toFixed(2) + ' ha' : Math.round(a) + ' m²'); };
  GC.fmtTime = function (t) { var d = new Date(t); return d.toLocaleDateString('en-AU', { day: 'numeric', month: 'short', year: 'numeric' }) + ' ' + d.toLocaleTimeString('en-AU', { hour: '2-digit', minute: '2-digit' }); };

  var modalClose = null;
  /** Opens the modal; `build(el, close)` fills it. Returns close(). */
  GC.modal = function (html, build, onClose) {
    if (modalClose) modalClose();
    var wrap = $('modal-wrap'), old = $('modal'), el = old.cloneNode(false); // a fresh box each time: listeners added to the last dialog must not fire in this one
    old.parentNode.replaceChild(el, old);
    el.innerHTML = html; wrap.hidden = false;
    var closed = false;
    var close = function () { if (closed) return; closed = true; wrap.hidden = true; el.innerHTML = ''; modalClose = null; if (onClose) onClose(); };
    modalClose = close;
    wrap.onclick = function (e) { if (e.target === wrap && Date.now() > (GC.suppressClickUntil || 0)) close(); }; // not the lift that ends a press-and-hold
    if (build) build(el, close);
    var first = el.querySelector('input[type=text]:not([readonly]), textarea');
    if (first && !('ontouchstart' in window)) first.focus();
    return close;
  };
  GC.closeModal = function () { if (modalClose) modalClose(); };
  GC.confirm = function (title, msg, ok, danger) {
    return new Promise(function (res) {
      var answered = false;
      GC.modal('<h2>' + GC.esc(title) + '</h2><p class="sub">' + GC.esc(msg) + '</p><div class="actions"><button class="btn" data-a="no">Cancel</button><button class="btn ' + (danger ? 'danger' : 'primary') + '" data-a="yes">' + GC.esc(ok || 'OK') + '</button></div>',
        function (el, close) { el.querySelector('[data-a=no]').onclick = close; el.querySelector('[data-a=yes]').onclick = function () { answered = true; close(); res(true); }; },
        function () { if (!answered) res(false); });
    });
  };
  GC.prompt = function (title, value, placeholder, okLabel) {
    return new Promise(function (res) {
      var done = false;
      GC.modal('<h2>' + GC.esc(title) + '</h2><input type="text" id="pr-in" value="' + GC.esc(value || '') + '" placeholder="' + GC.esc(placeholder || '') + '"><div class="actions"><button class="btn" data-a="no">Cancel</button><button class="btn primary" data-a="yes">' + GC.esc(okLabel || 'OK') + '</button></div>',
        function (el, close) {
          var inp = el.querySelector('#pr-in'), ok = function () { done = true; var v = inp.value.trim(); close(); res(v || null); };
          el.querySelector('[data-a=no]').onclick = close; el.querySelector('[data-a=yes]').onclick = ok;
          inp.onkeydown = function (e) { if (e.key === 'Enter') ok(); };
          setTimeout(function () { inp.focus(); inp.select(); }, 50);
        }, function () { if (!done) res(null); });
    });
  };

  /** Saves or shares a generated file. Must run inside a tap handler (iPad Safari requires a user gesture). */
  GC.saveBlob = function (blob, name) {
    var file = null;
    try { file = new File([blob], name, { type: blob.type || 'application/octet-stream' }); } catch (e) { file = null; }
    var isiPad = /iPad|iPhone/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
    if (isiPad && file && navigator.canShare && navigator.canShare({ files: [file] })) {
      return navigator.share({ files: [file], title: name }).catch(function (e) { if (e && e.name !== 'AbortError') download(); });
    }
    download();
    function download() {
      var url = URL.createObjectURL(blob), a = document.createElement('a');
      a.href = url; a.download = name; a.rel = 'noopener'; document.body.appendChild(a); a.click();
      setTimeout(function () { document.body.removeChild(a); URL.revokeObjectURL(url); }, 30000);
    }
    return Promise.resolve();
  };

  // ---------- map ----------
  var map = GC.map = L.map('map', { zoomControl: false, maxZoom: 22, minZoom: 3, zoomSnap: 0.25, zoomDelta: 0.5, wheelPxPerZoomLevel: 90,
    boxZoom: false, bounceAtZoomLimits: false, attributionControl: false });
  L.control.attribution({ position: 'bottomleft', prefix: '<a href="https://leafletjs.com" target="_blank" rel="noopener">Leaflet</a>' }).addTo(map);
  L.control.scale({ imperial: false, position: 'bottomleft', maxWidth: 140 }).addTo(map);
  // panels drop their blur while the map moves (see body.moving in app.css): smoother panning on iPad
  var stillT = null;
  map.on('movestart zoomstart', function () { clearTimeout(stillT); document.body.classList.add('moving'); });
  map.on('moveend zoomend', function () { clearTimeout(stillT); stillT = setTimeout(function () { document.body.classList.remove('moving'); }, 150); });
  map.setView(TOOWOOMBA, 14);

  // ---------- basemaps ----------
  var QLD = 'https://spatial-img.information.qld.gov.au/arcgis/rest/services/Basemaps/LatestStateProgram_AllUsers/ImageServer/tile/{z}/{y}/{x}';
  var QLD_ATTR = 'Imagery © State of Queensland (Dept of Resources), <a href="https://creativecommons.org/licenses/by/4.0/" target="_blank" rel="noopener">CC BY 4.0</a>';
  var ESRI = 'https://server.arcgisonline.com/ArcGIS/rest/services/';
  var ESRI_ATTR = 'Imagery © Esri, Maxar, Earthstar Geographics';
  var LABELS = [{ url: ESRI + 'Reference/World_Transportation/MapServer/tile/{z}/{y}/{x}', o: { maxNativeZoom: 19, attribution: 'Roads © Esri' } },
    { url: ESRI + 'Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}', o: { maxNativeZoom: 19 } }];
  GC.QLD_TILES = QLD;
  GC.BASEMAPS = {
    qld: { label: 'QLD aerial imagery', layers: [{ url: QLD, o: { maxNativeZoom: 20, attribution: QLD_ATTR, crossOrigin: true }, qld: true }] },
    qldroads: { label: 'QLD imagery + roads', layers: [{ url: QLD, o: { maxNativeZoom: 20, attribution: QLD_ATTR, crossOrigin: true }, qld: true }].concat(LABELS) },
    esri: { label: 'World imagery (Esri)', layers: [{ url: ESRI + 'World_Imagery/MapServer/tile/{z}/{y}/{x}', o: { maxNativeZoom: 19, attribution: ESRI_ATTR } }] },
    esriroads: { label: 'World imagery + roads', layers: [{ url: ESRI + 'World_Imagery/MapServer/tile/{z}/{y}/{x}', o: { maxNativeZoom: 19, attribution: ESRI_ATTR } }].concat(LABELS) },
    osm: { label: 'Street map (OSM)', layers: [{ url: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png', o: { maxNativeZoom: 19, attribution: '© <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a> contributors' } }] },
    topo: { label: 'Topographic (OpenTopoMap)', layers: [{ url: 'https://{s}.tile.opentopomap.org/{z}/{x}/{y}.png', o: { maxNativeZoom: 17, subdomains: 'abc', attribution: 'Map © OpenTopoMap (CC-BY-SA), © OpenStreetMap contributors, SRTM' } }] },
    none: { label: 'No basemap', layers: [] }
  };
  var baseLayers = [], baseKey = null;
  GC.setBasemap = function (key, opts) {
    opts = opts || {};
    if (!GC.BASEMAPS[key]) key = 'qld';
    baseLayers.forEach(function (l) { map.removeLayer(l); });
    baseLayers = []; baseKey = key; GC.basemapKey = key;
    var def = GC.BASEMAPS[key];
    def.layers.forEach(function (d, i) {
      var o = Object.assign({ maxZoom: 22, keepBuffer: GC.lite() ? 2 : 4, updateWhenIdle: false, updateWhenZooming: false }, d.o); // tablets otherwise wait for the pan to end; lite: fewer images kept
      if (d.qld && opts.noCors) delete o.crossOrigin;
      var tl = L.tileLayer(d.url, o).addTo(map);
      tl.setZIndex(i);
      if (d.qld) watchQld(tl, key, opts);
      baseLayers.push(tl);
    });
    $('basemap').value = key;
    if (!opts.fallback) { GC.settings.basemap = key; GC.saveSettings(); if (GC.project) { GC.project.basemap = key; GC.markDirty(); } }
  };
  // The Queensland service is the best imagery for Toowoomba; if it cannot be reached, fall back automatically.
  function watchQld(tl, key, opts) {
    var ok = 0, bad = 0, done = false;
    tl.on('tileload', function () { ok++; });
    tl.on('tileerror', function () {
      bad++;
      if (done || ok || bad < 6 || navigator.onLine === false) return;
      done = true;
      if (!opts.noCors) { GC.setBasemap(key, { noCors: true, fallback: opts.fallback }); return; }
      GC.toast('The Queensland imagery service is not responding, so Esri world imagery is shown instead. You can switch back under the basemap menu.', 'warn', 8000);
      GC.setBasemap(key === 'qldroads' ? 'esriroads' : 'esri', { fallback: true });
    });
  }
  (function () {
    var sel = $('basemap');
    Object.keys(GC.BASEMAPS).forEach(function (k) { var o = document.createElement('option'); o.value = k; o.textContent = GC.BASEMAPS[k].label; sel.appendChild(o); });
    sel.onchange = function () { GC.setBasemap(sel.value); };
  })();

  // ---------- project & layers ----------
  GC.project = null;
  GC.views = {};
  GC.layerById = function (id) { var p = GC.project; if (!p) return null; for (var i = 0; i < p.layers.length; i++) if (p.layers[i].id === id) return p.layers[i]; return null; };
  var PALETTE = ['#ff9800', '#00bcd4', '#e91e63', '#8bc34a', '#ffeb3b', '#9c27b0', '#03a9f4', '#ff5722', '#cddc39', '#f44336'];
  GC.nextLayerColor = function () { var n = GC.project ? GC.project.layers.length : 0; return PALETTE[n % PALETTE.length]; };
  GC.newDrawingLayer = function (name) { return { id: Ink.uid(), name: name, kind: 'drawing', visible: true, opacity: 1, locked: false, items: [], color: GC.nextLayerColor(), created: Date.now() }; };
  GC.newProject = function (name) {
    var l = { id: Ink.uid(), name: 'Annotations', kind: 'drawing', visible: true, opacity: 1, locked: false, items: [], color: '#1e63d6', created: Date.now() };
    return { id: Ink.uid(), name: name || 'Toowoomba field map', created: Date.now(), modified: Date.now(), notes: '',
      view: { lat: TOOWOOMBA[0], lon: TOOWOOMBA[1], zoom: 14 }, basemap: GC.settings.basemap || 'qld', activeLayer: l.id, layers: [l] };
  };

  // Layers drawn with lines, areas and points (GIS/KML, drawings, tracks, photo points) share one canvas with their neighbours
  // in the layer list (a "run"), instead of one full-screen canvas each: on an iPhone each canvas is ~17 MB. A run ends at
  // a visible layer of another kind (plan, GeoPDF, CAD, online map), so the layer order is kept. Their icons stay in the
  // layer's own pane; labels are painted on one canvas above the map (js/fastdraw.js).
  var RUNK = { vector: 1, drawing: 1, track: 1, waypoints: 1, permits: 1 }, runRs = [];
  var SMALL_SCREEN = GC.smallScreen;
  function runRenderer(k) {
    var r = runRs[k];
    if (!r) { var pn = 'gcrun' + k; if (!map.getPane(pn)) map.createPane(pn); r = runRs[k] = new GC.VecCanvas({ pane: pn, padding: SMALL_SCREEN ? 0.2 : 0.4, tolerance: 6 }); } // a smaller margin round the screen on phones
    return r;
  }
  /** The runs of the layer list: of[layer id] = run number; list[k] = { z, ids (bottom first) }. */
  function layerRuns() {
    var out = { of: {}, list: [] }, open = false;
    (GC.project ? GC.project.layers : []).forEach(function (l, i) {
      if (RUNK[l.kind]) {
        if (!open) { out.list.push({ z: 210 + Math.min(i, 380), ids: [] }); open = true; }
        var k = out.list.length - 1; out.of[l.id] = k; out.list[k].ids.push(l.id);
      } else if (l.visible) open = false;
    });
    return out;
  }
  function ensureView(l) {
    var v = GC.views[l.id]; if (v) return v;
    var pn = 'gc' + l.id.replace(/[^a-z0-9]/gi, '');
    var pane = map.getPane(pn) || map.createPane(pn);
    v = GC.views[l.id] = { pn: pn, pane: pane, group: L.layerGroup().addTo(map), paths: {}, objs: {}, markers: {}, trackLines: {}, labels: [], live: false, renderer: null };
    if (RUNK[l.kind]) { v.run = layerRuns().of[l.id] || 0; v.renderer = runRenderer(v.run); }
    return v;
  }
  /** Empties a layer's view (a hidden layer costs nothing: it is built again when shown). */
  function dropView(l, v, keepCad) {
    v.group.clearLayers(); v.paths = {}; v.objs = {}; v.markers = {}; v.trackLines = {}; v.labels = []; v.live = false;
    if (keepCad) return;
    var cad = l.kind === 'cad' ? l.cad : l.kind === 'libmap' && GC.mymaps && GC.mymaps.get(l.ref) ? GC.mymaps.get(l.ref).cad : null;
    if (cad) cadPreps.delete(cad); // its prepared copy goes too (made again when shown)
  }
  function destroyView(id) {
    var v = GC.views[id]; if (!v) return;
    if (v.dropT) clearTimeout(v.dropT);
    v.group.clearLayers(); map.removeLayer(v.group);
    L.DomUtil.remove(v.pane); delete map._panes[v.pn]; if (map._paneRenderers) delete map._paneRenderers[v.pn];
    delete GC.views[id];
    GC.redrawLabels();
  }
  GC.destroyView = destroyView;
  var DROP_AFTER = 10000; // a layer switched off is emptied this long after (switching it straight back on is instant)

  /** Pane order, visibility and opacity from the layer list. */
  GC.applyLayerState = function () {
    if (GC.updateMemory) GC.updateMemory(); // the meter under the layer list (after this, debounced)
    var R = layerRuns();
    R.list.forEach(function (run, k) { runRenderer(k); map.getPane('gcrun' + k).style.zIndex = String(run.z); });
    GC.project.layers.forEach(function (l, i) {
      var v = ensureView(l);
      if (RUNK[l.kind] && v.run !== R.of[l.id]) { v.run = R.of[l.id]; v.renderer = runRenderer(v.run); if (v.live) GC.renderLayer(l); } // moved to another run
      // hidden layers cost nothing: built when shown, emptied a little after being hidden
      if (l.visible) { if (v.dropT) { clearTimeout(v.dropT); v.dropT = null; } if (!v.live) GC.renderLayer(l); }
      else if (v.live && !v.dropT) v.dropT = setTimeout(function () { v.dropT = null; if (!l.visible && GC.views[l.id] === v && GC.project && GC.project.layers.indexOf(l) >= 0) { dropView(l, v); GC.applyLayerState(); } }, DROP_AFTER);
      v.pane.style.zIndex = String(210 + Math.min(i, 380));
      v.pane.style.display = l.visible ? '' : 'none';
      v.pane.style.opacity = String(l.opacity == null ? 1 : l.opacity);
      // Over the imagery: "Hide white paper" multiplies (paper disappears, lines print on the photo); "High contrast" shows the
      // map light-for-dark (hue kept) and screens it on, so the paper vanishes and the lines glow over dark bush.
      var look = LOOK_KINDS[l.kind] ? l.blend : false;
      v.pane.style.mixBlendMode = look === 'bright' ? 'screen' : look ? 'multiply' : '';
      v.pane.style.webkitFilter = v.pane.style.filter = look === 'bright' ? 'invert(1) hue-rotate(180deg) contrast(1.35) saturate(1.7) brightness(1.15)' : '';
    });
    R.list.forEach(function (run, k) {
      var alpha = {}, off = {};
      run.ids.forEach(function (id) { var l = GC.layerById(id); alpha[id] = l.opacity == null ? 1 : l.opacity; off[id] = !l.visible; });
      runRenderer(k).setLayers(run.ids, alpha, off);
    });
    runRs.forEach(function (r, k) { if ((k >= R.list.length || r.isEmpty()) && map.hasLayer(r)) map.removeLayer(r); }); // canvases nobody draws on
    GC.redrawLabels();
  };
  var LOOK_KINDS = { raster: 1, geopdf: 1, libmap: 1, service: 1 };
  /** The "Over the imagery" choice in layer options (plans, GeoPDF and online maps). */
  GC.lookHtml = function (l) {
    var cur = l.blend === 'bright' ? 'bright' : l.blend ? 'white' : '';
    return '<div class="field">Over the imagery<div class="seg lo-look">' + [['', 'Normal'], ['white', 'Hide white paper'], ['bright', 'High contrast']].map(function (o) {
      return '<button type="button" data-look="' + o[0] + '"' + (o[0] === cur ? ' class="on"' : '') + '>' + o[1] + '</button>'; }).join('') + '</div></div>' +
      '<p class="hint" id="lo-look-hint"></p>' +
      '<label class="opt"><input type="checkbox" id="lo-dim"' + (GC.settings.dimImagery ? ' checked' : '') + '> Darken the imagery (helps lines stand out; applies to the whole map)</label>';
  };
  var LOOK_HINT = { '': 'The map as printed, covering the imagery (use Opacity to see through it).',
    white: 'The white paper disappears and the map prints onto the imagery. Best on light imagery; dark lines can get lost in dark bush.',
    bright: 'The paper disappears and the lines glow light over the imagery, keeping their colours (shown light-for-dark). Best on dark bush and forest.' };
  GC.bindLook = function (l, el) {
    var hint = el.querySelector('#lo-look-hint'), btns = el.querySelectorAll('.lo-look button');
    var show = function (k) { [].forEach.call(btns, function (b) { b.classList.toggle('on', b.getAttribute('data-look') === k); }); if (hint) hint.textContent = LOOK_HINT[k]; };
    [].forEach.call(btns, function (b) {
      b.onclick = function () { var k = b.getAttribute('data-look'); l.blend = k === 'bright' ? 'bright' : k === 'white'; show(k); GC.applyLayerState(); GC.markDirty(l.id); };
    });
    show(l.blend === 'bright' ? 'bright' : l.blend ? 'white' : '');
    var dim = el.querySelector('#lo-dim'); if (dim) dim.onchange = function () { GC.settings.dimImagery = dim.checked; GC.saveSettings(); GC.applyDim(); };
  };
  /** "Darken the imagery": dims the basemap (only the basemap: maps and drawings keep full strength). */
  GC.applyDim = function () { var t = map.getPane('tilePane'); t.style.webkitFilter = t.style.filter = GC.settings.dimImagery ? 'brightness(0.55) saturate(0.85)' : ''; };
  GC.applyDim();

  // Symbols for map markers (drawn inside a white disc).
  GC.SYMBOLS = {
    pin: { label: 'Pin', svg: '<path d="M12 21s-6.5-6.2-6.5-11a6.5 6.5 0 0 1 13 0c0 4.8-6.5 11-6.5 11z" fill="C"/><circle cx="12" cy="10" r="2.4" fill="#fff"/>' },
    flag: { label: 'Flag', svg: '<path d="M6 21V3" stroke="C" stroke-width="2.2" stroke-linecap="round"/><path d="M6 4h11l-2.5 4L17 12H6z" fill="C"/>' },
    star: { label: 'Star', svg: '<path d="m12 2.8 2.8 5.9 6.4.8-4.7 4.4 1.2 6.4L12 17.2l-5.7 3.1 1.2-6.4-4.7-4.4 6.4-.8z" fill="C"/>' },
    warning: { label: 'Hazard', svg: '<path d="M12 3 22 20H2z" fill="C"/><path d="M12 9v5" stroke="#fff" stroke-width="2.2" stroke-linecap="round"/><circle cx="12" cy="17" r="1.3" fill="#fff"/>' },
    camera: { label: 'Photo point', svg: '<rect x="3" y="7" width="18" height="13" rx="2.5" fill="C"/><path d="M8 7l1.5-3h5L16 7z" fill="C"/><circle cx="12" cy="13.5" r="3.6" fill="#fff"/><circle cx="12" cy="13.5" r="2" fill="C"/>' },
    sample: { label: 'Sample', svg: '<path d="M9 3h6M10 3v6l-5 9a2 2 0 0 0 1.8 3h10.4a2 2 0 0 0 1.8-3l-5-9V3" fill="none" stroke="C" stroke-width="2" stroke-linejoin="round"/><path d="M7 15h10l2 4H5z" fill="C"/>' },
    drill: { label: 'Bore / drillhole', svg: '<circle cx="12" cy="12" r="8" fill="none" stroke="C" stroke-width="2.4"/><circle cx="12" cy="12" r="3.2" fill="C"/>' },
    water: { label: 'Water', svg: '<path d="M12 3s6.5 7.2 6.5 11.5a6.5 6.5 0 0 1-13 0C5.5 10.2 12 3 12 3z" fill="C"/>' },
    gate: { label: 'Gate', svg: '<path d="M4 4v16M20 4v16M4 8h16M4 16h16M4 16 20 8" stroke="C" stroke-width="2.2" fill="none" stroke-linecap="round"/>' },
    tree: { label: 'Tree', svg: '<circle cx="12" cy="9" r="6.5" fill="C"/><path d="M12 14v7" stroke="C" stroke-width="2.6" stroke-linecap="round"/>' },
    info: { label: 'Info', svg: '<circle cx="12" cy="12" r="9" fill="C"/><path d="M12 11v6" stroke="#fff" stroke-width="2.2" stroke-linecap="round"/><circle cx="12" cy="7.6" r="1.4" fill="#fff"/>' }
  };
  GC.symbolSVG = function (sym, color) { var s = GC.SYMBOLS[sym] || GC.SYMBOLS.pin; return '<svg viewBox="0 0 24 24">' + s.svg.replace(/"C"/g, '"' + color + '"') + '</svg>'; };
  function markerIcon(el) {
    var label = el.title ? '<span class="ll-symbol-label">' + GC.esc(el.title) + '</span>' : '';
    var badge = el.photos && el.photos.length ? '<span class="ph-badge">' + el.photos.length + '</span>' : '';
    return L.divIcon({ className: '', iconSize: [30, 30], iconAnchor: [15, 15], html: '<div class="ll-symbol" style="width:30px;height:30px;position:relative">' + GC.symbolSVG(el.symbol, el.color) + label + badge + '</div>' });
  }

  function addItemView(v, l, el) {
    if (el.type === 'marker') {
      var mk = L.marker([el.at[1], el.at[0]], { icon: markerIcon(el), pane: v.pn, keyboard: false, bubblingMouseEvents: false });
      mk.on('click', function () { if (GC.mode !== 'draw' || GC.tool === 'lasso') GC.inspectItem(GC.layerById(l.id), el); });
      v.group.addLayer(mk); v.markers[el.id] = mk;
    } else {
      var p = new Ink.InkPath(el, 1);
      p.options.renderer = v.renderer; p.options.pane = v.pn; p.options.gcl = l.id;
      v.group.addLayer(p); v.paths[el.id] = p;
    }
    v.objs[el.id] = el;
  }
  function removeItemView(v, id) {
    if (v.paths[id]) { v.group.removeLayer(v.paths[id]); delete v.paths[id]; }
    if (v.markers[id]) { v.group.removeLayer(v.markers[id]); delete v.markers[id]; }
    delete v.objs[id];
  }
  /** Brings a drawing layer's rendered items in line with layer.items (items are immutable; edits replace objects). */
  GC.syncDrawing = function (l) {
    var v = ensureView(l), seen = {};
    if (!l.visible) { if (v.live) dropView(l, v); return; } // built when shown
    v.live = true;
    l.items.forEach(function (el) {
      seen[el.id] = true;
      if (v.objs[el.id] === el) return;
      removeItemView(v, el.id); addItemView(v, l, el);
    });
    Object.keys(v.objs).forEach(function (id) { if (!seen[id]) removeItemView(v, id); });
  };

  function featStyle(l, f, point) {
    var p = (f && f.properties) || {}, s = l.style || {}, file = s.useFileStyle !== false;
    var color = (file && (p.stroke || p['marker-color'] || p.fill)) || s.color || '#ff9800';
    var o = { color: color, weight: (file && +p['stroke-width']) || s.width || 2, opacity: (file && p['stroke-opacity'] != null) ? +p['stroke-opacity'] : 1,
      fillColor: (file && p.fill) || color, fillOpacity: (file && p['fill-opacity'] != null) ? Math.min(+p['fill-opacity'], 0.85) : (s.fillOpacity == null ? 0.2 : s.fillOpacity) };
    if (point) { o.fillColor = (file && p['marker-color']) || color; o.fillOpacity = 0.9; o.color = '#fff'; o.weight = 1.5; }
    return o;
  }
  GC.featStyle = featStyle;

  // ---------- Google Earth style places: folder tree, per-placemark visibility, icons ----------
  /** Which features of a vector layer are shown (own eye and every enclosing folder's eye). */
  GC.featVisibility = function (l) {
    var n = (l.geojson.features || []).length, hf = l.hiddenFeats || {}, vis = new Array(n), i;
    if (!l.tree) { for (i = 0; i < n; i++) vis[i] = !hf[i]; return vis; }
    for (i = 0; i < n; i++) vis[i] = false;
    (function walk(nodes, off) { nodes.forEach(function (nd) { if (typeof nd === 'number') vis[nd] = !off && !hf[nd]; else walk(nd.c, off || nd.h); }); })(l.tree, false);
    return vis;
  };
  /** Tree of a vector layer: its KML folders, or a flat list of its features. */
  GC.layerTree = function (l) {
    if (l.tree) return l.tree;
    var a = [], n = (l.geojson.features || []).length; for (var i = 0; i < n; i++) a.push(i); return a;
  };
  GC.featName = function (l, i) {
    var f = l.geojson.features[i], p = (f && f.properties) || {}, t = p.name;
    if (t == null || t === '') t = l.labelField ? p[l.labelField] : null;
    if (t == null || t === '') t = (f && f.geometry ? ({ Point: 'Point', MultiPoint: 'Points', LineString: 'Line', MultiLineString: 'Lines', Polygon: 'Polygon', MultiPolygon: 'Polygons' }[f.geometry.type] || 'Feature') : 'Feature') + ' ' + (i + 1);
    return String(t);
  };
  var openState = (function () { try { return JSON.parse(localStorage.getItem('gc.open') || '{}'); } catch (e) { return {}; } })();
  /** Expanded folders are remembered per device (like the Places panel), not synced. */
  GC.isOpen = function (key, dflt) { return key in openState ? !!openState[key] : !!dflt; };
  GC.setOpen = function (key, v) { openState[key] = v ? 1 : 0; try { localStorage.setItem('gc.open', JSON.stringify(openState)); } catch (e) { /* ignore */ } };

  var PADDLE = { red: '#e53935', blu: '#3b6ee8', grn: '#2e9e44', ylw: '#f4d03f', wht: '#ffffff', purple: '#8e44ad', orange: '#f39c12', pink: '#ec7fb6', ltblu: '#5dade2', blue: '#3b6ee8', green: '#2e9e44', yellow: '#f4d03f', white: '#ffffff' };
  function shapeSvg(shape, c, s) {
    var o = 'stroke="#222" stroke-opacity=".75" stroke-width="1.4"';
    var body = {
      pin: '<path d="M12 22.5s-7-6.8-7-11.9a7 7 0 0 1 14 0c0 5.1-7 11.9-7 11.9z" fill="' + c + '" ' + o + '/><circle cx="12" cy="10.4" r="2.6" fill="#fff" fill-opacity=".85"/>',
      dot: '<circle cx="12" cy="12" r="8.5" fill="' + c + '" ' + o + '/><circle cx="9.5" cy="9.3" r="3" fill="#fff" fill-opacity=".45"/>',
      square: '<rect x="4" y="4" width="16" height="16" rx="1.5" fill="' + c + '" ' + o + '/>',
      star: '<path d="m12 2.6 2.9 6 6.6.8-4.9 4.6 1.3 6.5L12 17.3l-5.9 3.2 1.3-6.5-4.9-4.6 6.6-.8z" fill="' + c + '" ' + o + '/>',
      triangle: '<path d="M12 3.5 21 20H3z" fill="' + c + '" ' + o + '/>',
      diamond: '<path d="M12 2.5 21.5 12 12 21.5 2.5 12z" fill="' + c + '" ' + o + '/>',
      donut: '<circle cx="12" cy="12" r="7.5" fill="none" stroke="' + c + '" stroke-width="4.5"/><circle cx="12" cy="12" r="9.7" fill="none" stroke="#222" stroke-opacity=".5" stroke-width=".8"/>',
      target: '<circle cx="12" cy="12" r="8" fill="none" stroke="' + c + '" stroke-width="2.6"/><circle cx="12" cy="12" r="3.2" fill="' + c + '"/>'
    }[shape];
    return '<svg viewBox="0 0 24 24" width="' + s + '" height="' + s + '" style="display:block;overflow:visible;filter:drop-shadow(0 1px 1.5px rgba(0,0,0,.45))">' + body + '</svg>';
  }
  /** Leaflet icon for a KML placemark: Google's standard icons drawn as tinted shapes; other images as they are. */
  GC.placemarkIcon = function (l, f) {
    var p = f.properties || {}, href = String(p.icon || ''), sc = p['icon-scale'] == null || !isFinite(+p['icon-scale']) ? 1 : +p['icon-scale'];
    if (sc <= 0) return L.divIcon({ className: '', iconSize: [0, 0], iconAnchor: [0, 0], html: '' });
    var size = Math.max(12, Math.min(64, Math.round(26 * sc))), file = href.split(/[\/?#]/).filter(Boolean).pop() || '', lc = file.toLowerCase();
    var tint = p['icon-color'] && !/^#?f{6}$/i.test(p['icon-color']) ? p['icon-color'] : null, named = null;
    Object.keys(PADDLE).some(function (k) { if (lc.indexOf(k + '-') === 0 || lc.indexOf(k + '.') === 0 || lc.indexOf(k + '_') === 0) { named = PADDLE[k]; return true; } return false; });
    var shape = !href ? 'pin' : /pushpin|paddle|pin\b|placemark\.png/.test(lc) ? 'pin' : /shaded_dot|placemark_circle|dot|circle|road_shield/.test(lc) ? 'dot' : /square/.test(lc) ? 'square' : /star/.test(lc) ? 'star' :
      /triangle/.test(lc) ? 'triangle' : /diamond/.test(lc) ? 'diamond' : /donut/.test(lc) ? 'donut' : /target|cross-?hairs/.test(lc) ? 'target' : null;
    var google = !href || /google\.com|gstatic|mapfiles|\/kml\/(shapes|paddle|pushpin|pal\d)/i.test(href);
    if (shape && (google || !(l.icons && l.icons[href]))) {
      var c = tint || named || (shape === 'pin' ? '#f4d03f' : (shape === 'dot' ? '#ffffff' : '#f4d03f'));
      return L.divIcon({ className: 'gc-pm', iconSize: [size, size], iconAnchor: shape === 'pin' ? [size / 2, size * 0.94] : [size / 2, size / 2], html: shapeSvg(shape, c, size), gcColor: c });
    }
    var url = (l.icons && l.icons[href]) || (/^(https?:)?\/\//i.test(href) ? href.replace(/^(http:)?\/\//i, 'https://') : null);
    if (!url) return L.divIcon({ className: 'gc-pm', iconSize: [size, size], iconAnchor: [size / 2, size / 2], html: shapeSvg('dot', tint || '#ffffff', size), gcColor: tint || '#ffffff' });
    return L.divIcon({ className: 'gc-pm', iconSize: [size, size], iconAnchor: [size / 2, size / 2], gcColor: tint || '#f4d03f', html: '<img src="' + GC.esc(url) + '" alt="" style="width:' + size + 'px;height:' + size + 'px;display:block;filter:drop-shadow(0 1px 1.5px rgba(0,0,0,.45))">' });
  };

  /** An image placed by three corners (top-left, top-right, bottom-left), so it can be rotated, scaled and skewed:
      georeferenced plans. Drawn as one <img> with a CSS matrix, which follows the map's zoom animation. */
  GC.AffineImage = L.Layer.extend({
    initialize: function (url, corners, options) { this._url = url; this._corners = corners; L.setOptions(this, options); },
    onAdd: function () {
      var img = this._img = L.DomUtil.create('img', 'leaflet-image-layer gc-affine leaflet-zoom-animated'), self = this;
      img.style.position = 'absolute'; img.style.left = '0'; img.style.top = '0';
      img.style.webkitTransformOrigin = img.style.transformOrigin = '0 0'; img.style.maxWidth = 'none'; img.style.maxHeight = 'none';
      img.onload = function () { self._w = img.naturalWidth; self._h = img.naturalHeight; img.style.width = self._w + 'px'; img.style.height = self._h + 'px'; self._reset(); };
      if (this.options.clip) img.style.webkitClipPath = img.style.clipPath = 'polygon(' + this.options.clip.map(function (p) { return p[0] + '% ' + p[1] + '%'; }).join(',') + ')'; // GeoPDF: only the map frame
      img.alt = ''; img.src = this._url;
      this.getPane().appendChild(img);
    },
    onRemove: function () { L.DomUtil.remove(this._img); },
    getEvents: function () { return { zoom: this._reset, viewreset: this._reset, zoomanim: this._animateZoom }; },
    setCorners: function (c) { this._corners = c; this._reset(); return this; },
    _apply: function (p) {
      if (!this._w) return;
      var w = this._w, h = this._h, a = p[0], b = p[1], c = p[2];
      var m = 'matrix(' + [(b.x - a.x) / w, (b.y - a.y) / w, (c.x - a.x) / h, (c.y - a.y) / h, a.x, a.y].join(',') + ')';
      this._img.style.webkitTransform = this._img.style.transform = m;
    },
    _reset: function () { var m = this._map; if (m) { var o = m.getPixelOrigin(); this._apply(this._corners.map(function (ll) { return m.project(L.latLng(ll))._subtract(o); })); } }, // unrounded: small pieces stay exact
    _animateZoom: function (e) { var m = this._map; this._apply(this._corners.map(function (ll) { return m._latLngToNewLayerPoint(L.latLng(ll), e.zoom, e.center); })); }
  });

  /** A CAD reference drawing (kind "cad"), drawn on its own canvas: lines in CAD colours, text scaled with the map
      (hidden when too small to read). Only what is on screen is drawn; redrawn when the map stops moving. */
  GC.CadLayer = L.Layer.extend({
    initialize: function (l, options) { this._l = l; L.setOptions(this, options); },
    onAdd: function (map) {
      this._cv = L.DomUtil.create('canvas', 'gc-cad');
      this._cv.style.position = 'absolute'; this._cv.style.pointerEvents = 'none';
      this.getPane().appendChild(this._cv);
      this._prep(); this._draw();
    },
    onRemove: function () { L.DomUtil.remove(this._cv); },
    getEvents: function () { return { moveend: this._draw, zoomstart: this._hide, resize: this._draw, viewreset: this._draw }; },
    _hide: function () { this._cv.style.visibility = 'hidden'; },
    _prep: function () { this._p = cadPrep(this._l.cad); }, // mercator coordinates and bounding boxes, once per drawing
    _draw: function () {
      var map = this._map; if (!map) return;
      var l = this._l, size = map.getSize(), pad = 0.3, w = Math.round(size.x * (1 + 2 * pad)), h = Math.round(size.y * (1 + 2 * pad)), dpr = Math.min(2, global.devicePixelRatio || 1);
      var tl = map.containerPointToLayerPoint([-size.x * pad, -size.y * pad]).round(), cv = this._cv;
      L.DomUtil.setPosition(cv, tl);
      cv.width = w * dpr; cv.height = h * dpr; cv.style.width = w + 'px'; cv.style.height = h + 'px'; cv.style.visibility = '';
      var x = cv.getContext('2d'); x.setTransform(dpr, 0, 0, dpr, 0, 0); x.clearRect(0, 0, w, h);
      var ws = 256 * Math.pow(2, map.getZoom()), o = map.getPixelOrigin(), ox = o.x + tl.x, oy = o.y + tl.y;
      var lite = GC.lite() && map.getZoom() < 16 ? Object.assign({}, l, { hideFills: true, showText: false }) : l; // lite mode: no hatching or text when zoomed out
      cadPaint(x, lite, this._p, ws, ox, oy, w, h, Geo.metersPerPixel(map.getZoom(), map.getCenter().lat), 1.4);
    }
  });
  var cadPreps = typeof WeakMap === 'function' ? new WeakMap() : { get: function () {}, set: function () {} };
  /** A CAD drawing's linework, fills and texts in mercator, with bounding boxes (once per drawing). */
  function cadPrep(c) {
    var hit = cadPreps.get(c); if (hit) return hit;
    var dc = GC.cad.decode(c), out = {};
    var merc = function (a, b) {
      var n = a.length / 2, m = new Float64Array(n * 2);
      for (var k = 0; k < n; k++) { var q = Geo.merc(a[2 * k], a[2 * k + 1]); m[2 * k] = q[0]; m[2 * k + 1] = q[1]; if (q[0] < b[0]) b[0] = q[0]; if (q[0] > b[2]) b[2] = q[0]; if (q[1] < b[1]) b[1] = q[1]; if (q[1] > b[3]) b[3] = q[1]; }
      return m;
    };
    out.lines = dc.lines.map(function (ln) { var b = [Infinity, Infinity, -Infinity, -Infinity]; return { c: ln.c, ly: ln.ly, m: merc(ln.p, b), b: b }; });
    out.fills = dc.fills.map(function (f) { var b = [Infinity, Infinity, -Infinity, -Infinity]; return { c: f.c, ly: f.ly, s: f.s, r: f.r.map(function (p) { return merc(p, b); }), b: b }; });
    out.texts = (c.texts || []).map(function (t) { return { c: t[0], m: Geo.merc(t[1], t[2]), lat: t[2], h: t[3], r: t[4], ax: t[5], ay: t[6], s: t[7], ly: t[8] != null ? t[8] : -1 }; });
    cadPreps.set(c, out); if (GC.cad.release) GC.cad.release(c); // the map draws from this copy: don't keep the decoded one too
    return out;
  }
  /** Paints a CAD drawing into a 2D context whose pixels are mercator × ws − (ox, oy); w × h is the area to fill.
      Used for the map and for PDF maps. l: the layer's options (cad, mono, hideFills, cadOff, showText). */
  function cadPaint(x, l, P, ws, ox, oy, w, h, mpp, lw) {
    var vb = [ox / ws, oy / ws, (ox + w) / ws, (oy + h) / ws], colors = l.cad.colors, mono = l.mono;
    x.lineWidth = lw || 1.4; x.lineJoin = 'round'; x.lineCap = 'round';
    var names = l.cad.layers || [], hide = l.cadOff || {}, gone = function (ly) { return ly >= 0 && hide[names[ly]]; }; // DXF layers switched off
    var off = function (b) { return b[2] < vb[0] || b[0] > vb[2] || b[3] < vb[1] || b[1] > vb[3]; };
    var tiny = 0.6 / ws; // smaller than ~half a pixel at this zoom: not worth drawing
    // a path through screen points, skipping points less than ~¾ pixel from the last one drawn (level of detail)
    var trace = function (m, close) {
      var lx = m[0] * ws - ox, ly = m[1] * ws - oy; x.moveTo(lx, ly);
      for (var k = 2; k < m.length; k += 2) { var px = m[k] * ws - ox, py = m[k + 1] * ws - oy; if (k < m.length - 2 && Math.abs(px - lx) + Math.abs(py - ly) < 0.75) continue; x.lineTo(px, py); lx = px; ly = py; }
      if (close) x.closePath();
    };
    if (l.hideFills !== true && P.fills.length) { // hatches under the linework: solid fills half-strength, patterns as a light tint
      var fBy = {};
      P.fills.forEach(function (f) { if (gone(f.ly) || off(f.b) || (f.b[2] - f.b[0] < tiny && f.b[3] - f.b[1] < tiny)) return; var k = f.c + ':' + (f.s ? 1 : 0); (fBy[k] = fBy[k] || []).push(f); });
      Object.keys(fBy).forEach(function (k) {
        var parts = k.split(':'); x.fillStyle = mono || colors[parts[0]]; x.globalAlpha = parts[1] === '1' ? 0.5 : 0.14; x.beginPath();
        fBy[k].forEach(function (f) { f.r.forEach(function (m) { trace(m, true); }); });
        x.fill('evenodd');
      });
      x.globalAlpha = 1;
    }
    var byColor = {};
    P.lines.forEach(function (ln) { if (gone(ln.ly) || off(ln.b) || (ln.b[2] - ln.b[0] < tiny && ln.b[3] - ln.b[1] < tiny)) return; (byColor[ln.c] = byColor[ln.c] || []).push(ln); });
    Object.keys(byColor).forEach(function (ci) {
      x.strokeStyle = mono || colors[ci]; x.beginPath();
      byColor[ci].forEach(function (ln) { trace(ln.m, false); });
      x.stroke();
    });
    if (l.showText === false || !P.texts.length) return;
    P.texts.forEach(function (t) {
      var px = t.h / mpp; if (px < 5 || px > 600 || gone(t.ly)) return;
      var sx = t.m[0] * ws - ox, sy = t.m[1] * ws - oy; if (sx < -500 || sy < -500 || sx > w + 500 || sy > h + 500) return;
      var rows = t.s.split('\n'); x.save(); x.translate(sx, sy); x.rotate(-t.r * Math.PI / 180);
      x.font = px.toFixed(1) + 'px -apple-system, Helvetica, Arial, sans-serif'; x.fillStyle = mono || colors[t.c];
      x.shadowColor = 'rgba(0,0,0,.6)'; x.shadowBlur = 2;
      var lh = px * 1.35, top = -(1 - t.ay) * (rows.length - 1) * lh; // top-attached text flows down from its anchor
      rows.forEach(function (row, i) { var tw = x.measureText(row).width; x.fillText(row, -t.ax * tw, top + i * lh + (t.ay === 1 ? px * 0.8 : t.ay === 0.5 ? px * 0.35 : 0)); });
      x.restore();
    });
  }
  GC.cadPrep = cadPrep; GC.cadPaint = cadPaint;

  /** (Re)creates the Leaflet layers of any layer. */
  /** Layers that can take a lot of memory: paused on a safe start (see js/panels.js). */
  function heavy(l) { return /^(cad|geopdf|raster|service|libmap)$/.test(l.kind) || (l.kind === 'vector' && (l.geojson.features || []).length > 3000); }
  GC.renderLayer = function (l) {
    var v = ensureView(l);
    dropView(l, v, l.visible); GC.redrawLabels();
    if (!l.visible) return; // a hidden layer costs nothing: built when it is shown
    v.live = true;
    if ((GC.safeMode && heavy(l)) || (GC.paused && GC.paused[l.id])) { GC.paused[l.id] = 1; return; } // until “Show them”
    if (l.kind === 'drawing') { GC.syncDrawing(l); return; }
    if (l.kind === 'libmap') { // a map from My maps: drawn from the library's copy
      var src = GC.mymaps && GC.mymaps.get(l.ref);
      if (!src) return;
      if (src.kind === 'geopdf' || src.kind === 'raster') v.group.addLayer(new GC.MapPieces(src, { pane: v.pn })); // from this device or streamed from the cloud
      else if (src.kind === 'cad') v.group.addLayer(new GC.CadLayer(Object.assign({}, src, { showText: l.showText != null ? l.showText : src.showText, mono: l.mono, hideFills: l.hideFills, cadOff: l.cadOff }), { pane: v.pn }));
      return;
    }
    if (l.kind === 'vector') {
      var vis = GC.featVisibility(l), shown = (l.geojson.features || []).filter(function (f, i) { return vis[i]; });
      var n = shown.length, kml = !!l.tree, labels = l.labelField && n <= 50000, npts = 0; // labels are painted without overlaps, so many are fine
      shown.forEach(function (f) { if (f.geometry && /Point/.test(f.geometry.type)) npts++; });
      var icons = npts <= 1500;
      var gj = L.geoJSON({ type: 'FeatureCollection', features: shown }, {
        pane: v.pn, renderer: v.renderer, gcl: l.id, gcLod: true,
        interactive: false,
        style: function (f) { return featStyle(l, f, /Point/.test(f.geometry && f.geometry.type)); },
        pointToLayer: function (f, ll) {
          if (icons && (kml || (f.properties && f.properties.icon))) { // on the page only near the screen; a dot when zoomed out in lite mode (js/fastdraw.js)
            var ic = GC.placemarkIcon(l, f);
            return L.marker(ll, { icon: ic, pane: v.pn, interactive: false, keyboard: false, gcV: true, gcDot: ic.options.iconSize[0] ? ic.options.gcColor || '#f4d03f' : null, gcR: v.renderer, gcl: l.id });
          }
          return L.circleMarker(ll, Object.assign({ radius: 6, pane: v.pn, renderer: v.renderer, gcl: l.id, interactive: false }, featStyle(l, f, true)));
        },
        onEachFeature: function (f, lay) {
          var p = f.properties || {}, pt = /Point/.test(f.geometry && f.geometry.type);
          if (kml) { // Google Earth: placemark names next to point icons
            var t = p.name != null && p.name !== '' ? p.name : (l.labelField ? p[l.labelField] : null), ls = p['label-scale'] == null ? 1 : +p['label-scale'];
            if (pt && icons && t != null && t !== '' && ls > 0 && lay.options.icon) {
              var sz = lay.options.icon.options.iconSize || [0, 0], an = lay.options.icon.options.iconAnchor || [0, 0], fs = Math.round(12.5 * Math.min(2, ls));
              v.labels.push({ lay: lay, text: String(t), kind: 'right', dx: sz[0] - an[0] - 2, dy: sz[1] / 2 - an[1], size: fs, color: p['label-color'] || null, font: '600 ' + fs + 'px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif' });
            }
          } else if (labels && p[l.labelField] != null && p[l.labelField] !== '') v.labels.push({ lay: lay, text: String(p[l.labelField]), kind: 'center', area: /Polygon/.test(f.geometry && f.geometry.type) });
        }
      });
      v.group.addLayer(gj);
    } else if (l.kind === 'raster') {
      v.group.addLayer(l.corners ? new GC.AffineImage(l.dataURL, l.corners, { pane: v.pn }) : L.imageOverlay(l.dataURL, l.bounds, { pane: v.pn, interactive: false }));
    } else if (l.kind === 'cad') {
      v.group.addLayer(new GC.CadLayer(l, { pane: v.pn }));
    } else if (l.kind === 'geopdf') {
      (l.pieces || []).forEach(function (p) { v.group.addLayer(new GC.AffineImage(p.url, p.c, { pane: v.pn, clip: p.clip })); });
    } else if (l.kind === 'service') {
      if (GC.library) v.group.addLayer(GC.library.tileLayer(l, v.pn));
    } else if (l.kind === 'track') {
      (l.tracks || []).forEach(function (t) {
        if (!t.points.length) return;
        var lls = t.points.map(function (p) { return [p[1], p[0]]; });
        v.group.addLayer(L.polyline(lls, { pane: v.pn, renderer: v.renderer, gcl: l.id, gcLod: true, color: '#ffffff', weight: 7, opacity: 0.8, interactive: false }));
        var pl = L.polyline(lls, { pane: v.pn, renderer: v.renderer, gcl: l.id, gcLod: true, color: l.color || '#ff3d00', weight: 4, interactive: false });
        pl._gcTrack = t;
        v.group.addLayer(pl);
        v.group.addLayer(L.circleMarker(lls[0], { pane: v.pn, renderer: v.renderer, gcl: l.id, radius: 5, color: '#fff', weight: 2, fillColor: '#2e9e44', fillOpacity: 1, interactive: false }));
        v.trackLines[t.started || 0] = pl;
      });
    } else if (l.kind === 'permits') {
      if (GC.permits) GC.permits.render(l, v);
    } else if (l.kind === 'waypoints' && l.dilap) {
      if (GC.dilap) GC.dilap.render(l, v);
    } else if (l.kind === 'waypoints' && l.lotreg) {
      if (GC.lots) GC.lots.render(l, v);
    } else if (l.kind === 'waypoints') {
      var cam = GC.camera;
      (l.waypoints || []).forEach(function (w) {
        var pin = cam && cam.isPhotoPt(l, w); if (pin && !cam.shown(l, w)) return;
        if (w.geom && cam) { // a drawn action: its area or line in the importance colour, under its pin
          var col = cam.impOf(w).c, flip = function (q) { return [q[1], q[0]]; };
          var shp = w.geom.type === 'Polygon' ? L.polygon(w.geom.coordinates[0].map(flip), { pane: v.pn, renderer: v.renderer, gcl: l.id, color: col, weight: 3, fillColor: col, fillOpacity: w.chk ? 0.08 : 0.2, dashArray: w.chk ? '6 5' : null, interactive: false })
            : L.polyline(w.geom.coordinates.map(flip), { pane: v.pn, renderer: v.renderer, gcl: l.id, color: col, weight: 4, dashArray: w.chk ? '6 5' : null, interactive: false });
          shp._gcWp = w; v.group.addLayer(shp);
        }
        if (w.sketch && cam) { // a drawn action: its ink as drawn, in a dashed frame of the importance colour (tap inside it for the card)
          var sb = cam.sketchBounds(w.sketch), fc = cam.impOf(w).c;
          if (sb) { var fr = L.rectangle(sb, { pane: v.pn, renderer: v.renderer, gcl: l.id, color: fc, weight: 2, dashArray: '6 5', opacity: w.chk ? 0.5 : 0.9, fillColor: fc, fillOpacity: w.chk ? 0.02 : 0.06, interactive: false }); fr._gcWp = w; v.group.addLayer(fr); }
          w.sketch.forEach(function (it) {
            var el = cam.inkEl(it);
            if (el.type === 'marker') { v.group.addLayer(L.marker([el.at[1], el.at[0]], { icon: markerIcon(el), pane: v.pn, interactive: false, keyboard: false })); return; }
            var ip = new Ink.InkPath(el, 1); ip.options.renderer = v.renderer; ip.options.pane = v.pn; ip.options.gcl = l.id; v.group.addLayer(ip);
          });
        }
        // photo points: a pin coloured by importance with the category's symbol; other waypoints: a dot
        var m = pin ? L.marker([w.lat, w.lon], { pane: v.pn, icon: cam.icon(l, w), interactive: false, keyboard: false, gcV: true, gcDot: cam.impOf(w).c, gcR: v.renderer, gcl: l.id })
          : L.circleMarker([w.lat, w.lon], { pane: v.pn, renderer: v.renderer, gcl: l.id, radius: 7, color: '#fff', weight: 2, fillColor: l.color || '#e8590c', fillOpacity: 1, interactive: false });
        m._gcWp = w;
        if (w.name) v.labels.push({ ll: L.latLng(w.lat, w.lon), text: w.name + (!pin && w.photos && w.photos.length ? ' 📷' : ''), kind: 'right', box: true, dx: pin ? 12 : 8, dy: pin ? -20 : 0 });
        v.group.addLayer(m);
      });
    }
  };

  GC.layerBounds = function (l) {
    var b = null, add = function (lat, lon) { if (!isFinite(lat) || !isFinite(lon)) return; if (!b) b = L.latLngBounds([lat, lon], [lat, lon]); else b.extend([lat, lon]); };
    if (l.kind === 'drawing') l.items.forEach(function (el) { var m = Ink.mercBounds(el), a = Geo.unmerc(m[0], m[1]), c = Geo.unmerc(m[2], m[3]); add(a[1], a[0]); add(c[1], c[0]); });
    else if (l.kind === 'vector') { var bb = global.Importers.bounds(l.geojson); if (isFinite(bb[0])) { add(bb[1], bb[0]); add(bb[3], bb[2]); } }
    else if (l.kind === 'raster' || l.kind === 'cad' || l.kind === 'geopdf' || (l.kind === 'service' && l.bounds)) { add(l.bounds[0][0], l.bounds[0][1]); add(l.bounds[1][0], l.bounds[1][1]); }
    else if (l.kind === 'libmap') { var s0 = GC.mymaps && GC.mymaps.get(l.ref); if (s0 && s0.bounds) { add(s0.bounds[0][0], s0.bounds[0][1]); add(s0.bounds[1][0], s0.bounds[1][1]); } }
    else if (l.kind === 'track') (l.tracks || []).forEach(function (t) { t.points.forEach(function (p) { add(p[1], p[0]); }); });
    else if (l.kind === 'permits') (l.permits || []).forEach(function (p) { ((p.area && p.area.coordinates[0]) || []).forEach(function (q) { add(q[1], q[0]); }); });
    else if (l.kind === 'waypoints') (l.waypoints || []).forEach(function (w) { add(w.lat, w.lon); var g = GC.camera ? GC.camera.shapeOf(w) : w.geom; if (g) (g.type === 'Polygon' ? g.coordinates[0] : g.coordinates).forEach(function (q) { add(q[1], q[0]); }); });
    return b;
  };
  GC.zoomToLayer = function (l) {
    var b = GC.layerBounds(l);
    if (!b) { GC.toast('“' + l.name + '” is empty.'); return; }
    if (b.getNorthEast().equals(b.getSouthWest())) map.setView(b.getCenter(), Math.max(map.getZoom(), 17)); else map.fitBounds(b, { padding: [60, 60], maxZoom: 19 });
  };

  GC.layerCount = function (l) {
    if (l.kind === 'stub' && l.dl) { var ds = GC.cloud ? GC.cloud.dlState(l) : 'waiting'; return ds === 'now' ? 'downloading now…' : ds === 'next' ? 'downloads next' : ds === 'waiting' ? 'tap to download it now' : ds === 'off' ? 'in the cloud · switch it on to download it' : 'not downloaded yet (' + ds + ') · tap to try now'; }
    if (l.kind === 'stub') return 'on the team shelf';
    if (l.kind === 'drawing') return l.items.length + (l.items.length === 1 ? ' item' : ' items');
    if (l.kind === 'vector') { var n = (l.geojson.features || []).length; return n + (n === 1 ? ' feature' : ' features'); }
    if (l.kind === 'raster') return l.dem ? 'RL ' + Math.round(l.dem.min) + '–' + Math.round(l.dem.max) + ' m' : 'Image';
    if (l.kind === 'track') { var d = 0, pts = 0; (l.tracks || []).forEach(function (t) { d += t.distance || 0; pts += t.points.length; }); return (l.tracks || []).length + ' track' + ((l.tracks || []).length === 1 ? '' : 's') + ' · ' + GC.fmtDist(d); }
    if (l.kind === 'waypoints' && l.dilap && GC.dilap) return GC.dilap.describe(l);
    if (l.kind === 'waypoints' && l.lotreg && GC.lots) return GC.lots.describe(l);
    if (l.kind === 'waypoints' && l.photoPts && GC.camera) { var wn = (l.waypoints || []).length, ws = l.waypoints.filter(function (w) { return GC.camera.shown(l, w); }).length; return wn + (wn === 1 ? ' photo point' : ' photo points') + (ws < wn ? ' · ' + ws + ' shown' : ''); }
    if (l.kind === 'waypoints') return (l.waypoints || []).length + ' waypoints';
    if (l.kind === 'permits') { var ps = l.permits || [], po = GC.permits ? ps.filter(function (p) { return GC.permits.status(p).live; }).length : ps.length; return ps.length + (ps.length === 1 ? ' permit' : ' permits') + ' · ' + po + ' open'; }
    if (l.kind === 'cad') { var cn = GC.cad ? GC.cad.counts(l.cad) : { lines: (l.cad.lines || []).length, fills: 0 }; var nOff = Object.keys(l.cadOff || {}).length; return 'reference drawing · ' + cn.lines.toLocaleString() + ' lines' + (cn.fills ? ' · ' + cn.fills.toLocaleString() + ' hatches' : '') + (nOff && l.cad.layers ? ' · ' + nOff + ' of ' + l.cad.layers.length + ' layers off' : ''); }
    if (l.kind === 'service') return 'online map · ' + l.service.source;
    if (l.kind === 'geopdf') return 'map sheet · ' + l.crs;
    if (l.kind === 'libmap') { var s1 = GC.mymaps && GC.mymaps.get(l.ref); return s1 ? 'My maps' + (s1.folder ? ' › ' + s1.folder.replace(/\//g, ' › ') : '') : (GC.mymaps && GC.mymaps.all().length ? 'missing from My maps' : 'loading from My maps…'); }
    return '';
  };
  var KIND = { stub: 'On the team shelf', drawing: 'Annotation', vector: 'GIS', raster: 'Raster', track: 'GPS track', waypoints: 'Waypoints', cad: 'CAD', service: 'Map', geopdf: 'GeoPDF', permits: 'Permits' };
  GC.kindLabel = function (l) { if (l.kind === 'stub') return GC.kindLabel({ kind: l.stubOf, format: l.format }); if (l.kind === 'libmap') { var s2 = GC.mymaps && GC.mymaps.get(l.ref); return s2 ? GC.kindLabel(s2) : 'Map'; } if (l.dilap) return 'Dilapidation'; if (l.lotreg) return 'Lot register'; if (l.kind === 'raster' && (l.dem || /^(Terrain|LandXML)/.test(l.format || ''))) return 'Terrain'; return (l.kind === 'vector' || l.format === 'Plan') && l.format ? l.format : KIND[l.kind]; };

  /** A team shelf layer not on this device: kept out of the layer list (js/shelf.js). A layer still downloading (dl) is listed. */
  function shelved(l) { return !!l && l.kind === 'stub' && !l.dl; }
  GC.shelved = shelved;
  /** Inserts imported layers below the annotation layers by default. */
  // the team's own records, which anyone adds to as they work: the rest (reference layers, new drawing layers) the survey manager adds
  var WORK = { waypoints: 1, track: 1, permits: 1 };
  GC.insertLayer = function (l, onTop) {
    if (!WORK[l.kind] && !(l.kind === 'drawing' && /^(Annotations|Measurements)$/.test(l.name)) && !GC.needLayerAdmin()) return false;
    var ls = GC.project.layers, i = ls.length;
    if (!onTop) { for (var k = 0; k < ls.length; k++) if (ls[k].kind === 'drawing') { i = k; break; } }
    ls.splice(i, 0, l);
    GC.renderLayer(l); GC.applyLayerState(); GC.markDirty(l.id); GC.refreshLayers();
  };
  GC.removeLayer = function (id) {
    var p = GC.project, i = p.layers.findIndex(function (l) { return l.id === id; });
    if (i < 0) return;
    p.layers.splice(i, 1); destroyView(id);
    GC.history.undo = GC.history.undo.filter(function (ch) { return !ch.some(function (c) { return c.lid === id; }); });
    GC.history.redo = GC.history.redo.filter(function (ch) { return !ch.some(function (c) { return c.lid === id; }); });
    GC.updateUndo();
    if (GC.clearSelection) GC.clearSelection();
    if (p.activeLayer === id) { var d = p.layers.filter(function (l) { return l.kind === 'drawing'; }).pop(); p.activeLayer = d ? d.id : null; }
    Store.deleteLayer(p.id, id).catch(function () {});
    GC.applyLayerState(); GC.markDirty(); GC.refreshLayers();
  };

  // ---------- persistence ----------
  var dirty = {}, saveTimer = null, saving = false, again = false, allDirty = false;
  function setStatus(text, err) { var s = $('save-status'); s.textContent = text; s.className = err ? 'err' : ''; }
  GC.markDirty = function (lid, soon, viewOnly) { // viewOnly: just where the map is (js/cloud.js does not sync for it)
    if (!GC.project) return;
    if (lid) dirty[lid] = true;
    setStatus('Editing…');
    clearTimeout(saveTimer); saveTimer = setTimeout(GC.saveNow, soon ? 150 : 700);
  };
  GC.markAllDirty = function () { allDirty = true; GC.markDirty(); };
  GC.saveNow = function () {
    if (!GC.project) return Promise.resolve();
    clearTimeout(saveTimer);
    if (saving) { again = true; return Promise.resolve(); }
    var d = allDirty ? null : dirty, p = GC.project;
    dirty = {}; allDirty = false; saving = true; setStatus('Saving…');
    return Store.saveProject(p, d).then(function () {
      saving = false;
      setStatus(Store.isMemoryOnly() ? 'Not stored — private browsing' : 'Saved ' + new Date().toLocaleTimeString('en-AU', { hour: '2-digit', minute: '2-digit' }), Store.isMemoryOnly());
      if (again) { again = false; return GC.saveNow(); }
    }, function (e) {
      saving = false;
      if (d) Object.keys(d).forEach(function (k) { dirty[k] = true; }); else allDirty = true;
      setStatus('NOT SAVED', true);
      GC.toast('Could not save: ' + (e && e.message ? e.message : e) + '. Free up storage on the iPad, then make any change to retry. Back up the project (Project tab) to be safe.', 'err', 10000);
    });
  };
  document.addEventListener('visibilitychange', function () { if (document.visibilityState === 'hidden') GC.saveNow(); });
  window.addEventListener('pagehide', function () { GC.saveNow(); });

  var viewTimer = null;
  map.on('moveend', function () {
    if (!GC.project) return;
    var c = map.getCenter(); GC.project.view = { lat: c.lat, lon: c.lng, zoom: map.getZoom() };
    clearTimeout(viewTimer); viewTimer = setTimeout(function () { GC.markDirty(null, false, true); }, 1500); // only the view: saved here, nothing to sync
  });

  /** Opens a project object (already loaded) into the map. */
  GC.openProject = function (p) {
    Object.keys(GC.views).forEach(destroyView);
    GC.project = p;
    p.layers.forEach(function (l) { if (l.kind === 'drawing' && !l.items) l.items = []; });
    GC.history.undo = []; GC.history.redo = []; GC.updateUndo();
    if (GC.clearSelection) GC.clearSelection();
    p.layers.forEach(GC.renderLayer); GC.applyLayerState();
    if (!GC.layerById(p.activeLayer) || GC.layerById(p.activeLayer).kind !== 'drawing') { var d = p.layers.filter(function (l) { return l.kind === 'drawing'; })[0]; p.activeLayer = d ? d.id : null; }
    if (p.view) map.setView([p.view.lat, p.view.lon], p.view.zoom, { animate: false });
    GC.setBasemap(p.basemap || GC.settings.basemap, { fallback: true });
    $('project-name').textContent = p.name; $('proj-name').value = p.name; $('proj-notes').value = p.notes || '';
    document.title = p.name + ' — GeoCanvas';
    try { localStorage.setItem('gc.lastProject', p.id); } catch (e) { /* ignore */ }
    GC.refreshLayers();
    if (GC.closeInspector) GC.closeInspector();
    setStatus(Store.isMemoryOnly() ? 'Not stored — private browsing' : 'Saved', Store.isMemoryOnly());
  };

  // ---------- undo / redo (layer item snapshots; items are immutable) ----------
  GC.history = { undo: [], redo: [] };
  GC.updateUndo = function () { $('btn-undo').disabled = !GC.history.undo.length; $('btn-redo').disabled = !GC.history.redo.length; };
  function applySide(changes, side) {
    changes.forEach(function (c) { var l = GC.layerById(c.lid); if (!l) return; l.items = c[side]; GC.syncDrawing(l); GC.markDirty(l.id); });
  }
  /** changes: [{lid, before, after}] — applies `after` and records the step. */
  GC.commit = function (changes) {
    changes = changes.filter(function (c) { return c.before !== c.after; });
    if (!changes.length) return;
    applySide(changes, 'after');
    GC.history.undo.push(changes); if (GC.history.undo.length > 300) GC.history.undo.shift();
    GC.history.redo = []; GC.updateUndo(); GC.refreshLayers(true);
  };
  GC.editLayer = function (lid, fn) { var l = GC.layerById(lid); var before = l.items, after = fn(before.slice()); GC.commit([{ lid: lid, before: before, after: after }]); };
  GC.undo = function () { var ch = GC.history.undo.pop(); if (!ch) return; if (GC.clearSelection) GC.clearSelection(); applySide(ch, 'before'); GC.history.redo.push(ch); GC.updateUndo(); GC.refreshLayers(true); };
  GC.redo = function () { var ch = GC.history.redo.pop(); if (!ch) return; if (GC.clearSelection) GC.clearSelection(); applySide(ch, 'after'); GC.history.undo.push(ch); GC.updateUndo(); GC.refreshLayers(true); };
  $('btn-undo').onclick = GC.undo; $('btn-redo').onclick = GC.redo;

  // ---------- sidebar ----------
  var ICON = function (id) { return '<svg><use xlink:href="#i-' + id + '"/></svg>'; };
  GC.icon = ICON;
  GC.drawingLayers = function () { return GC.project.layers.filter(function (l) { return l.kind === 'drawing'; }); };
  // ---------- who manages the layers: in the team workspace, the survey manager (the team's owner or an admin) ----------
  // Everyone else sees the team's layer library (categories, sub-folders, layers) and switches layers on and off for
  // themselves; adding, filing, reordering, restyling and removing layers is the manager's. A private job is your own.
  // Devices that joined with a team code before accounts have no role: all equal, as before.
  GC.layerAdmin = function () {
    var p = GC.project; if (!p || !GC.workspace || !GC.workspace.isWs(p)) return true;
    var t = GC.cloud && GC.cloud.team && GC.cloud.team(); return !t || !t.role || t.role === 'owner' || t.role === 'admin';
  };
  GC.needLayerAdmin = function () {
    if (GC.layerAdmin()) return true;
    GC.toast('In the team workspace only the survey manager (the team’s owner or an admin) adds and organises layers. For layers of your own, use a private job (Projects › + New private job).', 'warn', 9000);
    return false;
  };
  GC.refreshLayers = function (countsOnly) {
    var p = GC.project; if (!p) return;
    if (GC.updateMemory) GC.updateMemory();
    var list = $('layer-list');
    if (countsOnly) {
      p.layers.forEach(function (l) { var el = list.querySelector('.layer[data-id="' + l.id + '"] > .lrow .lsub'); if (el) el.textContent = layerSub(l); });
      return;
    }
    if (normFolders()) GC.applyLayerState();
    var adm = GC.layerAdmin(), q = findQ.trim().toLowerCase(), heads = {}, rows = [];
    document.body.classList.toggle('lay-ro', !adm);
    p.layers.slice().reverse().forEach(function (l) {
      if (shelved(l)) return; // on the team shelf, not on this device (js/shelf.js)
      if (q) { if ((l.name + ' ' + (l.folder || '')).toLowerCase().indexOf(q) >= 0) rows.push(layerRow(l, 0, adm, true)); return; }
      var segs = l.folder ? l.folder.split('/') : [], hid = false;
      for (var i = 0; i < segs.length; i++) { // the folder and each sub-folder above the layer, once each
        var path = segs.slice(0, i + 1).join('/');
        if (!heads[path]) { heads[path] = 1; if (!hid) rows.push(folderHead(path, i, adm)); }
        if (!fOpen(path)) hid = true;
      }
      if (!hid) rows.push(layerRow(l, segs.length, adm, false));
    });
    list.innerHTML = rows.join('') || (q ? '<li class="lfind-none">No layer matches “' + GC.esc(findQ.trim()) + '”.</li>' : '');
    var nl = p.layers.filter(function (l) { return !shelved(l); }).length;
    $('layer-count').textContent = nl + (nl === 1 ? ' layer' : ' layers');
    if ($('layer-find')) $('layer-find').hidden = nl < 8 && !q;
    if (GC.shelf) GC.shelf.paint();
    var dl = GC.drawingLayers(), opts = dl.slice().reverse().map(function (l) { return '<option value="' + l.id + '">' + GC.esc(l.name) + (l.locked ? ' (locked)' : '') + '</option>'; }).join('');
    $('active-layer').innerHTML = opts + (adm ? '<option value="__new">+ New layer…</option>' : '');
    $('active-layer').value = p.activeLayer || (adm ? '__new' : '');
    $('sel-layer').innerHTML = '<option value="">Move to layer…</option>' + opts;
  };
  var findQ = '';
  if ($('layer-find')) $('layer-find').oninput = function () { findQ = this.value; GC.refreshLayers(); };
  /** One layer's row. depth: how many folders it is in; flat: a search result (its folders written under its name). */
  function layerRow(l, depth, adm, flat) {
    var p = GC.project, dls = l.kind === 'stub' && GC.cloud ? GC.cloud.dlState(l) : '';
    var cls = 'layer' + (depth ? ' in-folder' : '') + (l.id === p.activeLayer ? ' active' : '') + (l.visible ? '' : ' hidden-layer') + (dls ? ' dl-layer' : '');
    var sw = l.kind === 'vector' ? ((l.style && l.style.color) || '#ff9800') : (l.color || '#888');
    var tree = l.kind === 'vector' && !flat, open = tree && GC.isOpen(l.id, false);
    var h = '<li class="' + cls + '" data-id="' + l.id + '"' + (depth ? ' style="--fd:' + depth + '"' : '') + '><div class="lrow">' + (adm && !flat ? '<span class="grip" title="Drag to reorder">' + ICON('grip') + '</span>' : '') +
      (tree ? '<button class="tw' + (open ? ' open' : '') + '" data-act="tw" title="' + (open ? 'Collapse' : 'Expand') + '">' + ICON('caret') + '</button>' : '<span class="tw-sp"></span>') +
      '<span class="sw" style="background:' + sw + '"></span>' +
      '<div class="ltext"><div class="lname">' + (dls && dls !== 'off' ? '<span class="dl-tag' + (dls === 'now' ? ' now' : /^(next|waiting)$/.test(dls) ? '' : ' err') + '">' + (dls === 'now' ? 'Downloading…' : /^(next|waiting)$/.test(dls) ? 'To download' : 'Not downloaded') + '</span>' : '') + (GC.permits ? GC.permits.tagBadge(l) : '') + GC.esc(l.name) + '</div><div class="lsub">' + GC.esc((flat && l.folder ? l.folder.replace(/\//g, ' › ') + ' · ' : '') + layerSub(l)) + '</div></div>' +
      (l.kind === 'drawing' && adm ? '<button class="ib' + (l.locked ? ' locked' : '') + '" data-act="lock" title="' + (l.locked ? 'Unlock' : 'Lock') + '">' + ICON(l.locked ? 'lock' : 'unlock') + '</button>' : '') +
      '<button class="ib" data-act="more" title="Layer options">' + ICON('more') + '</button>' +
      '<button class="ib eye" data-act="vis" title="' + (l.visible ? 'Hide' : 'Show') + '">' + ICON(l.visible ? 'eye' : 'eyeoff') + '</button></div>';
    if (open) { var rows = []; treeRows(l, GC.layerTree(l), 0, !l.visible, rows, ''); h += '<ul class="tree">' + rows.join('') + '</ul>'; }
    return h + '</li>';
  }
  // ---------- layer folders: l.folder is the path of the folder a layer is in, sub-folders after a slash
  // ("DESIGN CD/Alignment"); it syncs with the layer. Open/closed is per device; folders start closed. ----------
  function cleanPath(s) { return String(s || '').split('/').map(function (x) { return x.trim(); }).filter(Boolean).join('/'); }
  function parentOf(fo) { var i = fo.lastIndexOf('/'); return i < 0 ? '' : fo.slice(0, i); }
  function leaf(fo) { return fo.slice(fo.lastIndexOf('/') + 1); }
  function under(x, fo) { return !!x && (x === fo || x.indexOf(fo + '/') === 0); }
  function fOpen(fo) { return GC.isOpen('fold:' + fo, false); }
  GC.folderLabel = function (fo) { return fo.replace(/\//g, ' › '); };
  /** The layers in a folder and its sub-folders. */
  function inFolder(fo) { return GC.project.layers.filter(function (l) { return under(l.folder, fo); }); }
  /** Every folder and sub-folder, in the order of the list. */
  GC.layerFolders = function () {
    var seen = {}, out = [];
    GC.project.layers.slice().reverse().forEach(function (l) { var s = l.folder ? l.folder.split('/') : []; s.forEach(function (x, i) { var pth = s.slice(0, i + 1).join('/'); if (!seen[pth]) { seen[pth] = 1; out.push(pth); } }); });
    return out;
  };
  /** Keeps each folder's layers (and its sub-folders) together in the drawing order, where its top layer is. True when the order changed. */
  function normFolders() {
    var ls = GC.project.layers, root = { kids: [], sub: {}, f: 1 }, out = [];
    ls.slice().reverse().forEach(function (l) {
      var nd = root; (l.folder ? l.folder.split('/') : []).forEach(function (s) { if (!nd.sub[s]) { nd.sub[s] = { kids: [], sub: {}, f: 1 }; nd.kids.push(nd.sub[s]); } nd = nd.sub[s]; });
      nd.kids.push({ l: l });
    });
    (function walk(nd) { nd.kids.forEach(function (k) { if (k.f) walk(k); else out.push(k.l); }); })(root);
    out.reverse();
    if (out.every(function (l, i) { return l === ls[i]; })) return false;
    ls.splice.apply(ls, [0, ls.length].concat(out)); return true;
  }
  GC.normFolders = normFolders;
  function folderHead(fo, depth, adm) {
    var ls = inFolder(fo).filter(function (l) { return !shelved(l); }), open = fOpen(fo), on = ls.filter(function (l) { return l.visible; }).length;
    var subs = GC.layerFolders().filter(function (x) { return parentOf(x) === fo; }).length;
    return '<li class="layer folder-head' + (depth ? ' sub-folder' : '') + (on ? '' : ' hidden-layer') + '" data-folder="' + GC.esc(fo) + '"' + (depth ? ' style="--fd:' + depth + '"' : '') + '><div class="lrow">' + (adm ? '<span class="grip" title="Drag to move the folder">' + ICON('grip') + '</span>' : '') +
      '<button class="tw' + (open ? ' open' : '') + '" data-act="ftw" title="' + (open ? 'Collapse' : 'Expand') + '">' + ICON('caret') + '</button>' +
      '<svg class="fold-ic"><use xlink:href="#i-' + (open ? 'folder-open' : 'folder') + '"/></svg>' +
      '<div class="ltext" data-act="ftw"><div class="lname">' + GC.esc(leaf(fo)) + '</div><div class="lsub">' + (subs ? subs + (subs === 1 ? ' folder · ' : ' folders · ') : 'Folder · ') + ls.length + (ls.length === 1 ? ' layer' : ' layers') + (on < ls.length ? ' · ' + (ls.length - on) + ' hidden' : '') + '</div></div>' +
      (adm ? '<button class="ib" data-act="fmore" title="Folder options">' + ICON('more') + '</button>' : '') +
      '<button class="ib eye" data-act="fvis" title="' + (on ? 'Hide all' : 'Show all') + '">' + ICON(on ? 'eye' : 'eyeoff') + '</button></div></li>';
  }
  /** Puts layers in a folder (a path; '' takes them out of every folder), keeping the folder together. */
  GC.setFolder = function (layers, fo) {
    fo = cleanPath(fo);
    layers.forEach(function (l) { if (fo) l.folder = fo; else delete l.folder; GC.markDirty(l.id); });
    normFolders(); GC.applyLayerState(); GC.markDirty(); GC.refreshLayers();
  };
  /** Moves (renames) a folder with everything in it: its sub-folders keep their places inside it. */
  function moveFolder(from, to) {
    to = cleanPath(to);
    inFolder(from).forEach(function (l) { var rest = l.folder.slice(from.length); var nf = cleanPath(to + rest); if (nf) l.folder = nf; else delete l.folder; GC.markDirty(l.id); });
    if (to) GC.setOpen('fold:' + to, fOpen(from));
    normFolders(); GC.applyLayerState(); GC.markDirty(); GC.refreshLayers();
  }
  GC.moveFolder = moveFolder;
  function openPath(fo) { var s = fo.split('/'); s.forEach(function (x, i) { GC.setOpen('fold:' + s.slice(0, i + 1).join('/'), true); }); }
  function newFolder(preset, parent) {
    if (!GC.needLayerAdmin()) return;
    GC.prompt(parent ? 'New folder in “' + leaf(parent) + '”' : 'New folder', '', 'e.g. DESIGN CD', 'Next').then(function (name) {
      name = cleanPath(String(name || '').replace(/\//g, '-')); if (!name) return;
      var path = parent ? parent + '/' + name : name;
      if (GC.layerFolders().indexOf(path) >= 0) { GC.toast('There is already a folder called “' + GC.folderLabel(path) + '”: add layers to it from its ⋯.', 'warn'); return; }
      pickLayers(path, preset);
    });
  }
  /** Tick the layers that go in a folder (straight in it; its sub-folders keep theirs). Unticked ones go up a level. */
  function pickLayers(fo, preset) {
    var ls = GC.project.layers.slice().reverse().filter(function (l) { return !shelved(l); });
    GC.modal('<h2>Layers in “' + GC.esc(GC.folderLabel(fo)) + '”</h2><p class="sub">Tick the layers to put in this folder.</p><div class="list fold-pick">' +
      ls.map(function (l) { var on = l.folder === fo || (preset && preset.indexOf(l) >= 0); return '<label class="item"><input type="checkbox" data-id="' + l.id + '"' + (on ? ' checked' : '') + '><div class="grow"><b>' + GC.esc(l.name) + '</b><small>' + GC.esc(GC.kindLabel(l) + (l.folder && l.folder !== fo ? ' · now in “' + GC.folderLabel(l.folder) + '”' : '')) + '</small></div></label>'; }).join('') +
      '</div><div class="actions"><button class="btn" data-a="no">Cancel</button><button class="btn primary" data-a="go">Save</button></div>',
    function (el, close) {
      el.querySelector('[data-a=no]').onclick = close;
      el.querySelector('[data-a=go]').onclick = function () {
        var ins = [], outs = [];
        [].forEach.call(el.querySelectorAll('input[data-id]'), function (c) { var l = GC.layerById(c.getAttribute('data-id')); if (c.checked && l.folder !== fo) ins.push(l); else if (!c.checked && l.folder === fo) outs.push(l); });
        close();
        if (outs.length) GC.setFolder(outs, parentOf(fo));
        if (ins.length) { openPath(fo); GC.setFolder(ins, fo); }
        var n = inFolder(fo).length;
        if (ins.length || outs.length) GC.toast(n ? '“' + GC.folderLabel(fo) + '”: ' + n + (n === 1 ? ' layer.' : ' layers.') : 'The folder is empty, so it is gone.');
      };
    });
  }
  /** Files layers into a folder: one there already, or a new one (a path makes the sub-folders too). */
  GC.fileLayers = function (layers, title) {
    if (!layers.length || !GC.needLayerAdmin()) return;
    var fs = GC.layerFolders(), cur = layers.length === 1 ? layers[0].folder || '' : '';
    GC.modal('<h2>' + GC.esc(title || (layers.length === 1 ? 'Folder for “' + layers[0].name + '”' : 'File ' + layers.length + ' layers')) + '</h2>' +
      (layers.length > 1 ? '<p class="sub">' + layers.slice(0, 6).map(function (l) { return GC.esc(l.name); }).join(', ') + (layers.length > 6 ? ' and ' + (layers.length - 6) + ' more' : '') + '</p>' : '') +
      '<label class="field">Folder<select id="fl-to"><option value="">No folder (top of the list)</option>' + fs.map(function (f) { return '<option value="' + GC.esc(f) + '"' + (f === cur ? ' selected' : '') + '>' + GC.esc(GC.folderLabel(f)) + '</option>'; }).join('') + '<option value="__new">+ New folder…</option></select></label>' +
      '<label class="field" id="fl-neww" hidden>New folder<input type="text" id="fl-new" placeholder="e.g. DESIGN CD, or DESIGN CD/Alignment for a sub-folder" autocomplete="off"></label>' +
      '<p class="hint">Folders are the team’s categories: everyone sees the same folders; a slash makes a sub-folder.</p>' +
      '<div class="actions"><button class="btn" data-a="no">Cancel</button><button class="btn primary" data-a="go">Save</button></div>',
    function (el, close) {
      var q = function (s) { return el.querySelector(s); };
      q('#fl-to').onchange = function () { q('#fl-neww').hidden = q('#fl-to').value !== '__new'; if (!q('#fl-neww').hidden) q('#fl-new').focus(); };
      if (!fs.length) { q('#fl-to').value = '__new'; q('#fl-neww').hidden = false; }
      q('[data-a=no]').onclick = close;
      q('[data-a=go]').onclick = function () {
        var to = q('#fl-to').value === '__new' ? cleanPath(q('#fl-new').value) : q('#fl-to').value;
        if (q('#fl-to').value === '__new' && !to) { q('#fl-new').focus(); return; }
        close();
        if (to) openPath(to);
        GC.setFolder(layers, to);
        GC.toast(to ? (layers.length === 1 ? '“' + layers[0].name + '” is' : layers.length + ' layers are') + ' in “' + GC.folderLabel(to) + '”.' : 'Out of their folders.');
      };
    });
  };
  function folderMenu(fo) {
    if (!GC.needLayerAdmin()) return;
    GC.modal('<h2>' + GC.esc(leaf(fo)) + '</h2><p class="sub">' + (parentOf(fo) ? 'In “' + GC.esc(GC.folderLabel(parentOf(fo))) + '” · ' : 'Folder · ') + inFolder(fo).length + ' layers</p><div class="pm-grid fold-menu">' +
      '<button data-f="pick"><svg><use xlink:href="#i-layers"/></svg><span>Choose layers</span></button><button data-f="sub"><svg><use xlink:href="#i-folder"/></svg><span>New sub-folder</span></button>' +
      '<button data-f="rename"><svg><use xlink:href="#i-ballpoint"/></svg><span>Rename</span></button><button data-f="move"><svg><use xlink:href="#i-folder-open"/></svg><span>Move into…</span></button>' +
      '<button data-f="zoom"><svg><use xlink:href="#i-search"/></svg><span>Zoom to folder</span></button><button data-f="ungroup"><svg><use xlink:href="#i-folder-open"/></svg><span>Remove folder (keep layers)</span></button></div>' +
      '<div class="actions"><button class="btn primary" data-a="ok">Done</button></div>',
    function (el, close) {
      el.querySelector('[data-a=ok]').onclick = close;
      el.querySelector('.fold-menu').onclick = function (e) {
        var b = e.target.closest('[data-f]'); if (!b) return; var f = b.getAttribute('data-f'); close();
        if (f === 'pick') pickLayers(fo);
        else if (f === 'sub') newFolder(null, fo);
        else if (f === 'rename') GC.prompt('Rename folder', leaf(fo), 'Name', 'Rename').then(function (n) { n = cleanPath(String(n || '').replace(/\//g, '-')); if (!n || n === leaf(fo)) return; moveFolder(fo, (parentOf(fo) ? parentOf(fo) + '/' : '') + n); });
        else if (f === 'move') {
          var to = GC.layerFolders().filter(function (x) { return !under(x, fo) && x !== parentOf(fo); });
          GC.modal('<h2>Move “' + GC.esc(leaf(fo)) + '” into…</h2><label class="field">Folder<select id="fm-to">' + (parentOf(fo) ? '<option value="">The top level (a folder of its own)</option>' : '') + to.map(function (x) { return '<option value="' + GC.esc(x) + '">' + GC.esc(GC.folderLabel(x)) + '</option>'; }).join('') + '</select></label>' +
            '<div class="actions"><button class="btn" data-a="no">Cancel</button><button class="btn primary" data-a="go"' + (to.length || parentOf(fo) ? '' : ' disabled') + '>Move</button></div>', function (el2, close2) {
            el2.querySelector('[data-a=no]').onclick = close2;
            el2.querySelector('[data-a=go]').onclick = function () { var t = el2.querySelector('#fm-to').value; close2(); if (t) openPath(t); moveFolder(fo, (t ? t + '/' : '') + leaf(fo)); };
          });
        }
        else if (f === 'zoom') { var b2 = null; inFolder(fo).forEach(function (l) { var x = GC.layerBounds(l); if (x) b2 = b2 ? b2.extend(x) : L.latLngBounds(x.getSouthWest(), x.getNorthEast()); }); if (b2) zoomBounds(b2); else GC.toast('Nothing to zoom to.'); }
        else if (f === 'ungroup') { var n2 = inFolder(fo).length; moveFolder(fo, parentOf(fo)); GC.toast('Folder removed; its ' + n2 + ' layers are still here' + (parentOf(fo) ? ', in “' + GC.folderLabel(parentOf(fo)) + '”.' : '.')); }
      };
    });
  }
  function heavyTag(l) { if (!l.visible || !GC.layerCost) return ''; var c = GC.layerCost(l); return c.level === 'heavy' ? ' · heavy, ~' + Math.round(c.shown) + ' MB' : ''; }
  function layerSub(l) { return GC.kindLabel(l) + ' · ' + GC.layerCount(l) + (l.opacity < 1 ? ' · ' + Math.round(l.opacity * 100) + '%' : '') + (GC.paused && GC.paused[l.id] ? ' · paused (safe start)' : '') + (GC.shapeEdit && GC.shapeEdit.isOn(l.id) ? ' · editing shapes' : '') + heavyTag(l); }
  var shownLimit = {}; // "layer:folder" → rows shown in very large folders
  var GEOM_ICON = { Point: 'gpt', MultiPoint: 'gpt', LineString: 'gline', MultiLineString: 'gline', Polygon: 'gpoly', MultiPolygon: 'gpoly' };
  function treeRows(l, nodes, depth, off, out, key) {
    var hf = l.hiddenFeats || {}, lim = shownLimit[l.id + ':' + key] || 250, sel = GC.selFeat && GC.selFeat.lid === l.id ? GC.selFeat.idx : -1;
    nodes.slice(0, lim).forEach(function (nd) {
      if (typeof nd === 'number') {
        var f = l.geojson.features[nd], g = f && f.geometry, gt = g && (g.type === 'GeometryCollection' ? (g.geometries[0] || {}).type : g.type), st = f ? featStyle(l, f, gt === 'Point' || gt === 'MultiPoint') : {};
        var col = gt === 'Point' || gt === 'MultiPoint' ? (f.properties && f.properties['icon-color']) || st.fillColor : st.color;
        out.push('<li class="tn' + (off || hf[nd] ? ' off' : '') + (nd === sel ? ' sel' : '') + '" data-n="p' + nd + '" style="--d:' + depth + '"><span class="tw-sp"></span>' +
          '<svg class="ti" style="color:' + GC.esc(col || '#888') + '"><use xlink:href="#i-' + (GEOM_ICON[gt] || 'gpt') + '"/></svg>' +
          '<span class="tname" data-act="go">' + GC.esc(GC.featName(l, nd)) + (l.featPhotos && l.featPhotos[nd] ? ' <span class="ph-count">📷 ' + l.featPhotos[nd].length + '</span>' : '') + '</span>' +
          '<button class="ib" data-act="tvis" title="' + (hf[nd] ? 'Show' : 'Hide') + '">' + ICON(hf[nd] ? 'eyeoff' : 'eye') + '</button></li>');
      } else {
        var k = 'f' + nd.id, open = GC.isOpen(l.id + ':' + nd.id, nd.o);
        out.push('<li class="tn folder' + (off || nd.h ? ' off' : '') + '" data-n="' + k + '" style="--d:' + depth + '">' +
          '<button class="tw' + (open ? ' open' : '') + '" data-act="tw">' + ICON('caret') + '</button>' +
          '<svg class="ti"><use xlink:href="#i-' + (open ? 'folder-open' : 'folder') + '"/></svg>' +
          '<span class="tname" data-act="fold">' + GC.esc(nd.n) + '</span>' +
          '<button class="ib" data-act="tvis" title="' + (nd.h ? 'Show' : 'Hide') + '">' + ICON(nd.h ? 'eyeoff' : 'eye') + '</button></li>');
        if (open) treeRows(l, nd.c, depth + 1, off || nd.h, out, nd.id);
      }
    });
    if (nodes.length > lim) out.push('<li class="tn more" data-n="m' + key + '" style="--d:' + depth + '"><span class="tw-sp"></span><span class="tname" data-act="more">Show ' + Math.min(500, nodes.length - lim) + ' more of ' + (nodes.length - lim) + '…</span></li>');
  }
  /** Path of folders from the top of the tree down to a node (folder id or feature index). */
  function findPath(nodes, match, path) {
    for (var i = 0; i < nodes.length; i++) {
      var nd = nodes[i];
      if (match(nd)) return path;
      if (typeof nd === 'object') { var r = findPath(nd.c, match, path.concat([nd])); if (r) return r; }
    }
    return null;
  }
  function eachFeat(nd, fn) { if (typeof nd === 'number') fn(nd); else nd.c.forEach(function (x) { eachFeat(x, fn); }); }
  GC.folderBounds = function (l, nd) {
    var b = null;
    eachFeat(nd, function (i) { var f = l.geojson.features[i]; if (!f || !f.geometry) return; var bb = global.Importers.bounds({ type: 'FeatureCollection', features: [f] }); if (!isFinite(bb[0])) return; if (!b) b = L.latLngBounds([bb[1], bb[0]], [bb[3], bb[2]]); else b.extend([[bb[1], bb[0]], [bb[3], bb[2]]]); });
    return b;
  };
  function zoomBounds(b) { if (!b) return; if (b.getNorthEast().equals(b.getSouthWest())) map.setView(b.getCenter(), Math.max(map.getZoom(), 17)); else map.fitBounds(b, { padding: [60, 60], maxZoom: 19 }); }
  /** Show/hide like Google Earth: a folder takes all its contents with it; showing an item also shows the folders around it. */
  function setNodeVisible(l, n, show) {
    l.hiddenFeats = l.hiddenFeats || {};
    var tree = GC.layerTree(l), path, nd;
    if (n.charAt(0) === 'p') { var i = +n.slice(1); if (show) delete l.hiddenFeats[i]; else l.hiddenFeats[i] = 1; path = l.tree ? findPath(tree, function (x) { return x === i; }, []) : []; }
    else {
      var id = n.slice(1); path = findPath(tree, function (x) { return typeof x === 'object' && x.id === id; }, []);
      nd = path && (path.length ? path[path.length - 1].c : tree).filter(function (x) { return typeof x === 'object' && x.id === id; })[0];
      if (!nd) return;
      (function all(x) { if (typeof x === 'number') { if (show) delete l.hiddenFeats[x]; else l.hiddenFeats[x] = 1; } else { if (show) delete x.h; else x.h = 1; x.c.forEach(all); } })(nd);
    }
    if (show) { (path || []).forEach(function (x) { delete x.h; }); if (!l.visible) { l.visible = true; GC.applyLayerState(); } }
    GC.renderLayer(l); GC.markDirty(l.id); GC.refreshLayers();
  }
  var lastTap = { id: null, t: 0 };
  function doubleTap(id) { var now = Date.now(), d = lastTap.id === id && now - lastTap.t < 400; lastTap = d ? { id: null, t: 0 } : { id: id, t: now }; return d; }
  $('layer-list').addEventListener('click', function (e) {
    var fh = e.target.closest('.folder-head');
    if (fh) {
      var fo = fh.getAttribute('data-folder'), fa = e.target.closest('[data-act]'), fact = fa && fa.getAttribute('data-act');
      if (fact === 'fvis') { var ls = inFolder(fo).filter(function (l) { return !shelved(l); }), on = ls.some(function (l) { return l.visible; }); ls.forEach(function (l) { l.visible = !on; l.picked = true; GC.markDirty(l.id); }); GC.applyLayerState(); GC.refreshLayers(); if (!on && GC.cloud) GC.cloud.kick(); }
      else if (fact === 'fmore') folderMenu(fo);
      else if (!e.target.closest('.grip')) { GC.setOpen('fold:' + fo, !fOpen(fo)); GC.refreshLayers(); } // tap the folder: open / close it
      return;
    }
    var li = e.target.closest('.layer'); if (!li) return;
    var l = GC.layerById(li.getAttribute('data-id')); if (!l) return;
    var btn = e.target.closest('[data-act]'), act = btn && btn.getAttribute('data-act'), tn = e.target.closest('.tn');
    if (tn) {
      var n = tn.getAttribute('data-n');
      if (n.charAt(0) === 'm') { var key = l.id + ':' + n.slice(1); shownLimit[key] = (shownLimit[key] || 250) + 500; GC.refreshLayers(); return; }
      if (n.charAt(0) === 'p') {
        if (act === 'tvis') setNodeVisible(l, n, !!(l.hiddenFeats || {})[+n.slice(1)]);
        else if (GC.showFeature) GC.showFeature(l, +n.slice(1));
        return;
      }
      var fid = n.slice(1), fnd = findPath(GC.layerTree(l), function (x) { return typeof x === 'object' && x.id === fid; }, []);
      var folder = fnd && (fnd.length ? fnd[fnd.length - 1].c : GC.layerTree(l)).filter(function (x) { return typeof x === 'object' && x.id === fid; })[0];
      if (!folder) return;
      if (act === 'tvis') { setNodeVisible(l, n, !!folder.h); return; }
      if (act === 'fold' && doubleTap(l.id + ':' + fid)) { zoomBounds(GC.folderBounds(l, folder)); return; }
      GC.setOpen(l.id + ':' + fid, !GC.isOpen(l.id + ':' + fid, folder.o)); GC.refreshLayers();
      return;
    }
    if (act === 'tw') { GC.setOpen(l.id, !GC.isOpen(l.id, false)); GC.refreshLayers(); return; }
    if (!act && l.kind !== 'drawing' && l.kind !== 'stub' && e.target.closest('.ltext')) { // tap a layer: on or off; double-tap: on, and zoom to it
      if (doubleTap(l.id)) { if (!l.visible) { l.visible = true; l.picked = true; GC.applyLayerState(); GC.markDirty(l.id); GC.refreshLayers(); } GC.zoomToLayer(l); return; }
      act = 'vis';
    }
    if (act === 'vis') { l.visible = !l.visible; l.picked = true; GC.applyLayerState(); GC.markDirty(l.id); GC.refreshLayers(); if (l.kind === 'stub' && l.visible && GC.cloud) GC.cloud.kick(); return; } // still in the cloud: switching it on downloads it
    if (act === 'lock' && GC.layerAdmin()) { l.locked = !l.locked; GC.markDirty(l.id); GC.refreshLayers(); if (l.locked && GC.clearSelection) GC.clearSelection(); return; }
    if (e.target.closest('.grip')) return;
    if (l.kind === 'stub') { GC.cloud.fetchNow(l); return; } // still downloading: tap to get it now (its options come with it)
    if (act === 'more') { GC.layerOptions(l); return; }
    if (doubleTap(l.id)) { GC.zoomToLayer(l); return; }
    if (l.kind === 'drawing') { GC.project.activeLayer = l.id; GC.markDirty(); GC.refreshLayers(); }
  });
  // Drag the ⠿ handle to reorder layers (the list shows the top layer first). A folder moves with all its layers;
  // a layer dropped inside an open folder joins it, and one dragged out of its folder leaves it.
  $('layer-list').addEventListener('pointerdown', function (e) {
    var grip = e.target.closest('.grip'); if (!grip || !GC.layerAdmin()) return;
    e.preventDefault();
    var li = grip.closest('.layer'), list = $('layer-list'), rows = Array.prototype.slice.call(list.children);
    var fo = li.classList.contains('folder-head') ? li.getAttribute('data-folder') : null;
    var unit = fo ? rows.filter(function (x) { return x === li || under(x.getAttribute('data-folder'), fo) || (x.classList.contains('in-folder') && under((GC.layerById(x.getAttribute('data-id')) || {}).folder, fo)); }) : [li];
    var rest = rows.filter(function (x) { return unit.indexOf(x) < 0; });
    var mid = function (x) { var r = x.getBoundingClientRect(); return r.top + r.height / 2; };
    var tops = rest.map(mid), c0 = mid(li), y0 = e.clientY, to = rest.length, from = 0;
    for (var k = 0; k < tops.length; k++) if (tops[k] < c0) from++;
    to = from;
    unit.forEach(function (x) { x.classList.add('dragging'); });
    try { grip.setPointerCapture(e.pointerId); } catch (er) { /* old Safari */ }
    var move = function (ev) {
      var dy = ev.clientY - y0, c = c0 + dy;
      unit.forEach(function (x) { x.style.transform = 'translateY(' + dy + 'px)'; });
      to = 0; for (var i = 0; i < tops.length; i++) if (tops[i] < c) to++;
      rest.forEach(function (x, i) { x.classList.toggle('drop-below', i === to - 1 && to !== from); x.classList.toggle('drop-above', to === 0 && i === 0 && to !== from); });
    };
    var up = function () {
      grip.removeEventListener('pointermove', move); grip.removeEventListener('pointerup', up); grip.removeEventListener('pointercancel', up);
      unit.forEach(function (x) { x.classList.remove('dragging'); x.style.transform = ''; });
      rest.forEach(function (x) { x.classList.remove('drop-above', 'drop-below'); });
      if (to === from) return;
      var lay = function (x) { return GC.layerById(x.getAttribute('data-id')); };
      var head = function (x) { return x && x.classList.contains('folder-head') ? x.getAttribute('data-folder') : null; };
      var fOf = function (x) { if (!x) return null; if (head(x)) return head(x); var l = lay(x); return l && l.folder ? l.folder : null; };
      var moved = fo, dest = null;
      { // which folder does it land in? A layer joins the folder it is dropped in; a folder becomes a sub-folder of it.
        var l0 = fo ? null : lay(li), above = rest[to - 1], below = rest[to], hf = head(above), fa = fOf(above), fb = fOf(below), nf = null, own = fo ? parentOf(fo) : l0.folder || null;
        if (hf && fOpen(hf)) nf = hf; // just under an open folder: into it
        else if (hf) nf = parentOf(hf) || null; // just under a closed folder: beside it, in the same folder
        else if (fa && (fa === fb || under(fb, fa) || fa === own)) nf = fa;
        else if (fa && fb && under(fa, fb)) nf = fb; // between a sub-folder's last layer and the rest of its folder
        if (fo && nf && under(nf, fo)) nf = parentOf(fo) || null; // never into itself
        if (!fo && (nf || null) !== (l0.folder || null)) { if (nf) l0.folder = nf; else delete l0.folder; GC.markDirty(l0.id); }
        if (fo && (nf || '') !== parentOf(fo)) dest = (nf ? nf + '/' : '') + leaf(fo);
      }
      var order = rest.slice(0, to).concat(unit, rest.slice(to)), out = [], seen = {};
      order.forEach(function (x) {
        var hfo = head(x);
        if (hfo) { if (!fOpen(hfo)) GC.project.layers.slice().reverse().forEach(function (l) { if (under(l.folder, hfo) && !seen[l.id]) { seen[l.id] = 1; out.push(l); } }); return; }
        var l = lay(x); if (l && !seen[l.id]) { seen[l.id] = 1; out.push(l); }
      });
      GC.project.layers.slice().reverse().forEach(function (l) { if (!seen[l.id] && !shelved(l)) out.push(l); });
      out.reverse();
      var ls = GC.project.layers, k2 = 0; // layers on the team shelf (not listed) keep their places
      ls.splice.apply(ls, [0, ls.length].concat(ls.map(function (l) { return shelved(l) ? l : out[k2++]; })));
      if (moved && dest) { moveFolder(moved, dest); return; }
      normFolders(); GC.applyLayerState(); GC.markDirty(); GC.refreshLayers();
    };
    grip.addEventListener('pointermove', move); grip.addEventListener('pointerup', up); grip.addEventListener('pointercancel', up);
  });
  $('btn-add-folder').onclick = function () { newFolder(); };
  $('btn-add-layer').onclick = function () {
    if (!GC.needLayerAdmin()) return;
    GC.prompt('New drawing layer', 'Layer ' + (GC.drawingLayers().length + 1), 'Name', 'Create').then(function (name) {
      if (!name) return;
      var l = GC.newDrawingLayer(name); GC.insertLayer(l, true); GC.project.activeLayer = l.id; GC.refreshLayers(); GC.markDirty(l.id);
    });
  };
  $('active-layer').onchange = function () {
    var v = $('active-layer').value;
    if (v === '__new') { $('active-layer').value = GC.project.activeLayer || ''; $('btn-add-layer').onclick(); return; }
    GC.project.activeLayer = v; GC.markDirty(); GC.refreshLayers();
  };
  $('btn-sidebar').onclick = function () { document.body.classList.toggle('no-sidebar'); };
  Array.prototype.forEach.call(document.querySelectorAll('.tabs button'), function (b) {
    b.onclick = function () {
      Array.prototype.forEach.call(document.querySelectorAll('.tabs button'), function (x) { x.classList.toggle('on', x === b); });
      $('tab-layers').hidden = b.getAttribute('data-tab') !== 'layers'; $('tab-project').hidden = b.getAttribute('data-tab') !== 'project';
    };
  });
  $('proj-name').onchange = function () { var v = $('proj-name').value.trim(); if (!v) return; GC.project.name = v; $('project-name').textContent = v; document.title = v + ' — GeoCanvas'; GC.markDirty(); };
  $('proj-notes').oninput = function () { GC.project.notes = $('proj-notes').value; GC.markDirty(); };

  /** Layer options sheet: rename, opacity, style, order, duplicate, export, CRS, delete. */
  /** "Drawing layers" in a CAD drawing's options: each DXF layer with its colour, size and an on/off switch. */
  function cadLayersHtml(cad, l) {
    if (!cad || !cad.layers) return '<div class="cam-lbl">Drawing layers</div><p class="hint" style="margin:0 6px 8px">This drawing was imported before its layers were kept. Delete it and import the DXF again to switch its layers on and off.</p>';
    var off = l.cadOff || {}, order = cad.layers.map(function (n, i) { return i; }).sort(function (a, b) { return cad.layers[a].localeCompare(cad.layers[b], undefined, { numeric: true }); });
    var nOff = cad.layers.filter(function (n) { return off[n]; }).length;
    return '<div class="cam-lbl">Drawing layers <small id="cl-sum">' + cad.layers.length + (nOff ? ' · ' + nOff + ' off' : '') + '</small></div>' +
      '<div class="cad-tools"><input type="search" id="cl-q" placeholder="Find a layer…" autocomplete="off"><button class="btn" id="cl-all">All on</button><button class="btn" id="cl-none">All off</button></div>' +
      '<div class="cad-list" id="cl-list">' + order.map(function (i) {
        var n = cad.layers[i];
        return '<label class="cad-ly" data-n="' + GC.esc(n.toLowerCase()) + '"><input type="checkbox" data-ly="' + i + '"' + (off[n] ? '' : ' checked') + '><i style="background:' + GC.esc((cad.layerColors || [])[i] || '#ffffff') + '"></i><span>' + GC.esc(n) + '</span><small>' + ((cad.layerCounts || [])[i] || 0).toLocaleString() + '</small></label>';
      }).join('') + '</div>';
  }
  function bindCadLayers(el, cad, l, redraw) {
    var list = el.querySelector('#cl-list'); if (!list) return;
    var sum = function () { var n = Object.keys(l.cadOff || {}).length; el.querySelector('#cl-sum').textContent = cad.layers.length + (n ? ' · ' + n + ' off' : ''); };
    var set = function (boxes, on) {
      var o = Object.assign({}, l.cadOff);
      boxes.forEach(function (b) { var n = cad.layers[+b.getAttribute('data-ly')]; b.checked = on; if (on) delete o[n]; else o[n] = 1; });
      if (Object.keys(o).length) l.cadOff = o; else delete l.cadOff;
      sum(); redraw();
    };
    list.addEventListener('change', function (e) { if (e.target.hasAttribute('data-ly')) set([e.target], e.target.checked); });
    var shown = function () { return [].filter.call(list.querySelectorAll('input[data-ly]'), function (b) { return b.closest('.cad-ly').style.display !== 'none'; }); };
    el.querySelector('#cl-q').oninput = function () { var q = this.value.trim().toLowerCase(); [].forEach.call(list.children, function (r) { r.style.display = !q || r.getAttribute('data-n').indexOf(q) >= 0 ? '' : 'none'; }); };
    el.querySelector('#cl-all').onclick = function () { set(shown(), true); };
    el.querySelector('#cl-none').onclick = function () { set(shown(), false); };
  }
  /** A member's layer options in the team workspace: what changes only their own map, and the read-only tools. */
  function memberOptions(l) {
    var cadSrc = l.kind === 'cad' ? l : l.kind === 'libmap' && GC.mymaps ? GC.mymaps.get(l.ref) : null;
    var html = '<h2>' + GC.esc(l.name) + '</h2><p class="sub">' + GC.esc([GC.kindLabel(l), GC.layerCount(l)].concat(l.folder ? ['in ' + GC.folderLabel(l.folder)] : []).join(' · ')) + '</p>' +
      '<label class="slider" style="margin:8px 6px">Opacity <output id="lo-opv">' + Math.round(l.opacity * 100) + '%</output><input type="range" id="lo-op" min="5" max="100" value="' + Math.round(l.opacity * 100) + '"></label>' +
      (GC.shelf ? GC.shelf.optionsHtml(l) : '') +
      '<p class="hint lo-ro">The survey manager (the team’s owner or an admin) adds, files and changes the team’s layers. Showing, hiding and opacity are your own.</p>' +
      '<div class="row-btns">' + (GC.assets && l.kind === 'vector' && l.geojson ? '<button class="btn primary" data-a="assets">Asset table…</button>' : '') +
      (GC.section && cadSrc && cadSrc.kind === 'cad' ? '<button class="btn adv-only" data-a="lsec">Long section of the alignment…</button>' : '') +
      '<button class="btn" data-a="zoom">Zoom to layer</button><button class="btn" data-a="export">Export…</button></div>' +
      '<div class="actions"><span class="spacer"></span><button class="btn primary" data-a="done">Done</button></div>';
    GC.modal(html, function (el, close) {
      var q = function (s2) { return el.querySelector(s2); };
      q('#lo-op').oninput = function () { l.opacity = q('#lo-op').value / 100; q('#lo-opv').textContent = q('#lo-op').value + '%'; GC.applyLayerState(); GC.markDirty(l.id); GC.refreshLayers(true); };
      if (q('[data-a=assets]')) q('[data-a=assets]').onclick = function () { close(); GC.assets.open(l); };
      if (q('[data-a=lsec]')) q('[data-a=lsec]').onclick = function () { close(); GC.section.forCad(l); };
      q('[data-a=zoom]').onclick = function () { close(); GC.zoomToLayer(l); };
      q('[data-a=export]').onclick = function () { close(); GC.openExport([l.id]); };
      if (GC.shelf) GC.shelf.bindOptions(l, el, close);
      q('[data-a=done]').onclick = close;
    });
  }
  GC.layerOptions = function (l) {
    if (!GC.layerAdmin()) { memberOptions(l); return; }
    var p = GC.project, idx = p.layers.indexOf(l), isVec = l.kind === 'vector';
    var fields = [];
    if (isVec && l.geojson.features.length) { var seen = {}; l.geojson.features.slice(0, 200).forEach(function (f) { Object.keys(f.properties || {}).forEach(function (k) { seen[k] = true; }); }); fields = Object.keys(seen); }
    var info = [GC.kindLabel(l), GC.layerCount(l)];
    if (GC.costText) info.push(GC.costText(l)); // what it costs on this device
    if (l.crs) info.push('Source CRS: ' + Geo.crsLabel(l.crs) + (l.assumed ? ' (assumed)' : ''));
    var html = '<h2>Layer options</h2><p class="sub">' + GC.esc(info.join(' · ')) + '</p>' +
      '<label class="field">Name<input type="text" id="lo-name" value="' + GC.esc(l.name) + '"></label>' +
      '<label class="field">Folder<select id="lo-folder"><option value="">No folder</option>' + GC.layerFolders().map(function (f) { return '<option value="' + GC.esc(f) + '"' + (f === l.folder ? ' selected' : '') + '>' + GC.esc(GC.folderLabel(f)) + '</option>'; }).join('') + '<option value="__new">+ New folder…</option></select></label>' +
      '<label class="slider" style="margin:8px 6px">Opacity <output id="lo-opv">' + Math.round(l.opacity * 100) + '%</output><input type="range" id="lo-op" min="5" max="100" value="' + Math.round(l.opacity * 100) + '"></label>' +
      (GC.shapeEdit && GC.shapeEdit.editable(l) ? '<label class="opt lo-edit"><input type="checkbox" id="lo-edit"' + (GC.shapeEdit.isOn(l.id) ? ' checked' : '') + '> <span><b>Edit lines and areas</b> on the map: drag their points, add or delete points</span></label>' : '');
    if (isVec) {
      var st = l.style || {};
      html += '<div style="display:flex;gap:14px;flex-wrap:wrap;margin:8px 6px;align-items:center">' +
        '<label class="custom" style="margin:0">Colour <input type="color" id="lo-color" value="' + (st.color || '#ff9800') + '"></label>' +
        '<label class="slider" style="flex:1;min-width:160px;margin:0">Line width <output id="lo-wv">' + (st.width || 2) + '</output><input type="range" id="lo-w" min="0.5" max="10" step="0.5" value="' + (st.width || 2) + '"></label></div>' +
        '<label class="slider" style="margin:8px 6px">Fill opacity <output id="lo-fv">' + Math.round((st.fillOpacity == null ? 0.2 : st.fillOpacity) * 100) + '%</output><input type="range" id="lo-f" min="0" max="80" value="' + Math.round((st.fillOpacity == null ? 0.2 : st.fillOpacity) * 100) + '"></label>' +
        '<label class="opt"><input type="checkbox" id="lo-file"' + (st.useFileStyle !== false ? ' checked' : '') + '> Use colours stored in the file (KML/GeoJSON styles)</label>' +
        '<label class="field">Label features by<select id="lo-label"><option value="">No labels</option>' + fields.map(function (f) { return '<option' + (f === l.labelField ? ' selected' : '') + '>' + GC.esc(f) + '</option>'; }).join('') + '</select></label>';
    } else if (l.kind === 'raster') {
      if (l.dem) html += '<p class="hint">Terrain: ' + (l.dem.type === 'tin' ? 'LandXML surface “' + GC.esc(l.dem.surface) + '”, ' + (l.dem.n || 0).toLocaleString() + ' points' : 'DEM, ' + (l.dem.w || 0).toLocaleString() + ' × ' + (l.dem.h || 0).toLocaleString() + ' heights' + (l.dem.res ? ' every ' + l.dem.res + ' m' : '')) +
        ' · RL ' + l.dem.min + ' to ' + l.dem.max + ' m · ' + GC.esc(Geo.crsLabel(l.dem.crs)) + '. Tap it for ground levels; long sections use it while it is shown.</p>';
      html += GC.lookHtml(l) + (l.rms != null ? '<p class="hint">Georeferenced on ' + (l.gcps || []).length + ' points, overall error ' + (l.rms < 1 ? (l.rms * 100).toFixed(0) + ' cm' : l.rms.toFixed(2) + ' m') + '.</p>' : '');
    } else if (l.kind === 'cad') {
      html += cadLayersHtml(l.cad, l) + '<label class="opt"><input type="checkbox" id="lo-text"' + (l.showText !== false ? ' checked' : '') + '> Show the drawing’s text</label>' +
        '<label class="opt"><input type="checkbox" id="lo-fills"' + (l.hideFills ? '' : ' checked') + '> Show hatch fills</label>' +
        '<label class="opt"><input type="checkbox" id="lo-mono"' + (l.mono ? ' checked' : '') + '> Draw everything in one colour <input type="color" id="lo-monoc" value="' + (l.mono || '#ffeb3b') + '" style="vertical-align:middle;margin-left:6px"></label>' +
        (l.crs ? '<p class="hint">Placed from ' + GC.esc(Geo.crsLabel(l.crs)) + ' coordinates.</p>' : '');
    } else if (l.kind === 'geopdf') {
      html += GC.lookHtml(l) +
        '<p class="hint">Placed from the GeoPDF’s own coordinates (' + GC.esc(l.encoding) + ') · ' + GC.esc(l.crs) + ' · drawn at ' + l.dpi + ' dpi' + (l.datum === 'gda94' ? ' · GDA94 converted to GDA2020' : '') + (l.rms != null ? ' · control points agree within ' + (l.rms < 1 ? (l.rms * 100).toFixed(0) + ' cm' : l.rms.toFixed(1) + ' m') : '') + '. Margins and legend are left off the map.</p>';
    } else if (l.kind === 'service' && GC.library) {
      html += GC.lookHtml(l) + GC.library.optionsHtml(l);
    } else if (l.kind === 'libmap') {
      var src = GC.mymaps && GC.mymaps.get(l.ref);
      if (!src) html += '<p class="hint">This map is not in My maps (it was deleted, or My maps has not loaded yet).</p>';
      else {
        if (src.kind !== 'cad') html += GC.lookHtml(l);
        else html += cadLayersHtml(src.cad, l) + '<label class="opt"><input type="checkbox" id="lo-text"' + (l.showText !== false ? ' checked' : '') + '> Show the drawing’s text</label>' +
          '<label class="opt"><input type="checkbox" id="lo-fills"' + (l.hideFills ? '' : ' checked') + '> Show hatch fills</label>' +
          '<label class="opt"><input type="checkbox" id="lo-mono"' + (l.mono ? ' checked' : '') + '> Draw everything in one colour <input type="color" id="lo-monoc" value="' + (l.mono || '#ffeb3b') + '" style="vertical-align:middle;margin-left:6px"></label>';
        if (GC.mymaps.hosted(src)) html += '<p class="hint">' + (GC.mymaps.isHere(src) ? '📱 Downloaded on this device: works offline.' : '☁ Shown from the cloud (needs internet). Download it in My maps to use it offline.') + '</p>';
        html += '<p class="hint">From My maps' + (src.folder ? ' › ' + GC.esc(src.folder.replace(/\//g, ' › ')) : '') + (src.crs ? ' · ' + GC.esc(String(src.crs)) : '') + '. The map is kept once in My maps and shown here; removing this layer does not delete it.</p>';
      }
    } else if (l.kind === 'waypoints' && l.dilap) {
      html += '<p class="hint">Open the lots and the asset database with the Dilapidation button (switch it on in Settings).</p>';
    } else if (l.kind === 'waypoints' && l.lotreg) {
      html += '<p class="hint">The project’s lot register: open it with Lots in the top bar (iPhone: More › Lots).</p>';
    } else if (l.kind === 'waypoints' && l.photoPts && GC.camera) {
      html += GC.camera.optionsHtml(l);
    } else if (l.kind === 'drawing' || l.kind === 'track' || l.kind === 'waypoints') {
      html += '<label class="custom" style="margin:8px 6px">Layer colour <input type="color" id="lo-color" value="' + (l.color || '#1e63d6') + '"></label>';
    }
    if (l.kind === 'permits') html += '<label class="opt"><input type="checkbox" id="lo-pclosed"' + (l.showClosed ? ' checked' : '') + '> Show closed, cancelled and rejected permits</label><p class="hint">Open the register with the Permits button.</p>';
    else if (GC.advanced() && GC.permits && GC.permits.taggable(l)) html += GC.permits.tagFields(l, 'lo');
    if (l.warnings && l.warnings.length) html += '<div class="warn" style="margin:8px 6px">' + l.warnings.map(GC.esc).join('<br>') + '</div>';
    var cadSrc = l.kind === 'cad' ? l : l.kind === 'libmap' && GC.mymaps ? GC.mymaps.get(l.ref) : null;
    var keep = GC.shelf && !GC.shelf.canRemove(l); // team workspace: only admins remove or replace shelf layers
    if (GC.shelf) html += GC.shelf.optionsHtml(l);
    html += '<div class="row-btns">' +
      (GC.parcels && cadSrc && cadSrc.kind === 'cad' ? '<button class="btn primary" data-a="parcels">Parcels along the alignment…</button>' : '') +
      (GC.section && cadSrc && cadSrc.kind === 'cad' ? '<button class="btn adv-only" data-a="lsec">Long section of the alignment…</button>' : '') +
      (GC.assets && l.kind === 'vector' && l.geojson ? '<button class="btn primary" data-a="assets">Asset table…</button>' : '') +
      '<button class="btn" data-a="zoom">Zoom to layer</button>' +
      '<button class="btn" data-a="up"' + (idx === p.layers.length - 1 ? ' disabled' : '') + '>Move up</button>' +
      '<button class="btn" data-a="down"' + (idx === 0 ? ' disabled' : '') + '>Move down</button>' +
      '<button class="btn" data-a="dup">Duplicate</button>' +
      '<button class="btn" data-a="export">Export…</button>' +
      (isVec && l.hasSources && !keep ? '<button class="btn" data-a="crs">Change coordinate system…</button>' : '') +
      (l.kind === 'raster' && l.gcps && GC.georef && !keep ? '<button class="btn" data-a="georef">Adjust georeferencing…</button>' : '') +
      (GC.mymaps && /^(raster|geopdf|cad|service)$/.test(l.kind) && !l.libRef && !l.dem && !keep ? '<button class="btn" data-a="tolib">Save to My maps</button>' : '') +
      (GC.mymaps && (l.kind === 'libmap' || l.libRef) ? '<button class="btn" data-a="inlib">Show in My maps</button>' : '') +
      '</div><div class="actions"><button class="btn danger" data-a="del"' + (keep ? ' disabled title="Only team admins can remove shelf layers"' : '') + '>' + (GC.shelf && GC.shelf.isShelf(l) ? 'Remove from team' : 'Delete layer') + '</button><span class="spacer"></span><button class="btn primary" data-a="done">Done</button></div>';
    GC.modal(html, function (el, close) {
      var q = function (s) { return el.querySelector(s); };
      q('#lo-name').onchange = function () { var v = q('#lo-name').value.trim(); if (v) { l.name = v; GC.markDirty(l.id); GC.refreshLayers(); } };
      q('#lo-folder').onchange = function () {
        var v = q('#lo-folder').value;
        if (v === '__new') { close(); GC.fileLayers([l]); return; }
        if (v) openPath(v);
        GC.setFolder([l], v);
        GC.toast(v ? '“' + l.name + '” is in “' + GC.folderLabel(v) + '”.' : '“' + l.name + '” is out of its folder.');
      };
      if (q('#lo-edit')) q('#lo-edit').onchange = function () {
        if (q('#lo-edit').checked) { q('#lo-name').onchange(); close(); GC.shapeEdit.start(l); } else GC.shapeEdit.stop();
      };
      if (GC.permits && GC.permits.taggable(l)) GC.permits.tagBind(el, 'lo', l);
      if (q('#lo-pclosed')) q('#lo-pclosed').onchange = function () { l.showClosed = q('#lo-pclosed').checked; GC.renderLayer(l); GC.applyLayerState(); GC.markDirty(l.id); };
      q('#lo-op').oninput = function () { l.opacity = q('#lo-op').value / 100; q('#lo-opv').textContent = q('#lo-op').value + '%'; GC.applyLayerState(); GC.markDirty(l.id); GC.refreshLayers(true); };
      if (isVec) {
        l.style = l.style || {};
        var restyle = function () { GC.renderLayer(l); GC.markDirty(l.id); GC.refreshLayers(true); };
        q('#lo-color').oninput = function () { l.style.color = q('#lo-color').value; l.style.useFileStyle = false; q('#lo-file').checked = false; restyle(); };
        q('#lo-w').oninput = function () { l.style.width = +q('#lo-w').value; q('#lo-wv').textContent = q('#lo-w').value; restyle(); };
        q('#lo-f').oninput = function () { l.style.fillOpacity = q('#lo-f').value / 100; q('#lo-fv').textContent = q('#lo-f').value + '%'; restyle(); };
        q('#lo-file').onchange = function () { l.style.useFileStyle = q('#lo-file').checked; restyle(); };
        q('#lo-label').onchange = function () { l.labelField = q('#lo-label').value || null; restyle(); };
      } else if (q('#cam-min')) {
        GC.camera.bindOptions(el, l, function () { GC.layerOptions(l); });
      } else if (q('#lo-color')) {
        q('#lo-color').oninput = function () { l.color = q('#lo-color').value; if (l.kind !== 'drawing') GC.renderLayer(l); GC.markDirty(l.id); GC.refreshLayers(true); };
      }
      el.querySelector('[data-a=done]').onclick = function () { q('#lo-name').onchange(); close(); };
      el.querySelector('[data-a=zoom]').onclick = function () { close(); GC.zoomToLayer(l); };
      if (el.querySelector('[data-a=assets]')) el.querySelector('[data-a=assets]').onclick = function () { close(); GC.assets.open(l); };
      if (q('[data-a=parcels]')) q('[data-a=parcels]').onclick = function () { close(); GC.parcels.forCad(l); };
      if (q('[data-a=lsec]')) q('[data-a=lsec]').onclick = function () { close(); GC.section.forCad(l); };
      var move = function (d) { var i = p.layers.indexOf(l), j = i + d; while (shelved(p.layers[j])) j += d; if (j < 0 || j >= p.layers.length) return; p.layers.splice(i, 1); p.layers.splice(j, 0, l); normFolders(); GC.applyLayerState(); GC.markDirty(); GC.refreshLayers(); close(); GC.layerOptions(l); };
      el.querySelector('[data-a=up]').onclick = function () { move(1); };
      el.querySelector('[data-a=down]').onclick = function () { move(-1); };
      el.querySelector('[data-a=dup]').onclick = function () {
        var c = JSON.parse(JSON.stringify(stripLayer(l)));
        c.id = Ink.uid(); c.name = l.name + ' copy'; c.locked = false;
        if (c.items) c.items = c.items.map(function (it) { it.id = Ink.uid(); return it; });
        p.layers.splice(p.layers.indexOf(l) + 1, 0, c); GC.renderLayer(c); GC.applyLayerState(); GC.markDirty(c.id);
        if (l.hasSources) { c.hasSources = false; }
        GC.refreshLayers(); close(); GC.toast('Duplicated “' + l.name + '”.');
      };
      el.querySelector('[data-a=export]').onclick = function () { close(); GC.openExport([l.id]); };
      if (q('[data-a=crs]')) q('[data-a=crs]').onclick = function () { close(); GC.changeCRS(l); };
      if (q('[data-a=georef]')) q('[data-a=georef]').onclick = function () { close(); GC.georef.edit(l); };
      if (q('[data-a=tolib]')) q('[data-a=tolib]').onclick = function () {
        close(); GC.busy('Saving to My maps…');
        GC.mymaps.saveLayer(l).then(function (m) { GC.busy(null); GC.toast('“' + m.name + '” is in My maps. Open My maps to put it in a folder or show it in other projects.'); }, function (e) { GC.busy(null); GC.toast('Could not save it: ' + e.message, 'err'); });
      };
      if (q('[data-a=inlib]')) q('[data-a=inlib]').onclick = function () { var m = GC.mymaps.get(l.ref || l.libRef); close(); GC.mymaps.open({ folder: m ? m.folder || '' : '' }); };
      if (l.kind === 'service' && GC.library) GC.library.bindOptions(l, el);
      if (q('.lo-look')) GC.bindLook(l, el);
      if (q('#lo-text')) {
        var cadRedraw = function () { GC.renderLayer(l); GC.applyLayerState(); GC.markDirty(l.id); GC.refreshLayers(true); };
        var cadSrc = l.kind === 'cad' ? l.cad : (GC.mymaps && GC.mymaps.get(l.ref) || {}).cad;
        if (cadSrc && cadSrc.layers) bindCadLayers(el, cadSrc, l, cadRedraw);
        q('#lo-text').onchange = function () { l.showText = q('#lo-text').checked; cadRedraw(); };
        if (q('#lo-fills')) q('#lo-fills').onchange = function () { if (q('#lo-fills').checked) delete l.hideFills; else l.hideFills = true; cadRedraw(); };
        q('#lo-mono').onchange = function () { if (q('#lo-mono').checked) l.mono = q('#lo-monoc').value; else delete l.mono; cadRedraw(); };
        q('#lo-monoc').oninput = function () { if (q('#lo-mono').checked) { l.mono = q('#lo-monoc').value; cadRedraw(); } };
      }
      if (GC.shelf) GC.shelf.bindOptions(l, el, close);
      el.querySelector('[data-a=del]').onclick = function () {
        if (keep) return;
        close();
        var what = l.kind === 'drawing' ? l.items.length + ' drawn items' : GC.layerCount(l);
        GC.confirm('Delete “' + l.name + '”?', GC.shelf && GC.shelf.isShelf(l) ? 'This removes it from the team shelf for everyone in the team. It cannot be undone.' : 'This removes the layer and its ' + what + ' from the project. It cannot be undone.', 'Delete', true).then(function (ok) { if (ok) { GC.removeLayer(l.id); GC.toast('Layer deleted.'); } });
      };
    });
  };
  function stripLayer(l) { var c = {}; for (var k in l) if (k !== '_leaflet') c[k] = l[k]; if (c.items) c.items = c.items.map(Ink.stripCache); if (c.tracks) c.tracks = c.tracks.map(function (t) { return { name: t.name, points: t.points, distance: t.distance, started: t.started }; }); return c; }
  GC.stripLayer = stripLayer;

  // ---------- HUD ----------
  var hudLL = null, hudRAF = 0;
  GC.setHover = function (ll) { hudLL = ll; queueHud(); };
  function queueHud() { if (!hudRAF) hudRAF = requestAnimationFrame(updateHud); }
  function updateHud() {
    hudRAF = 0;
    var c = hudLL || map.getCenter();
    try { $('hud-coord').textContent = Geo.fmt([c.lng, c.lat], GC.settings.coordFmt); } catch (e) { $('hud-coord').textContent = c.lat.toFixed(6) + ', ' + c.lng.toFixed(6); }
    var mpp = Geo.metersPerPixel(map.getZoom(), map.getCenter().lat);
    $('hud-zoom').textContent = 'z' + (Math.round(map.getZoom() * 4) / 4) + ' · ' + (mpp < 1 ? mpp.toFixed(2) : mpp.toFixed(1)) + ' m/px';
  }
  map.on('move zoom', queueHud);
  $('hud').onclick = function () {
    var order = ['dd', 'dms', 'mga'], i = order.indexOf(GC.settings.coordFmt);
    GC.settings.coordFmt = order[(i + 1) % order.length]; GC.saveSettings(); queueHud();
    GC.toast({ dd: 'Coordinates: decimal degrees (WGS84/GDA2020)', dms: 'Coordinates: degrees, minutes, seconds', mga: 'Coordinates: MGA2020 grid (zone 56 at Toowoomba)' }[GC.settings.coordFmt]);
  };
  GC.updateHud = queueHud;

  // ---------- keyboard ----------
  document.addEventListener('keydown', function (e) {
    var t = e.target; if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT')) return;
    var mod = e.metaKey || e.ctrlKey;
    if (mod && (e.key === 'z' || e.key === 'Z')) { e.preventDefault(); if (e.shiftKey) GC.redo(); else GC.undo(); }
    else if (mod && e.key === 'y') { e.preventDefault(); GC.redo(); }
    else if (e.key === 'Escape') { GC.closeModal(); if (GC.clearSelection) GC.clearSelection(); }
    else if ((e.key === 'Delete' || e.key === 'Backspace') && GC.deleteSelection) { if (GC.deleteSelection()) e.preventDefault(); }
  });
})(window);
