/* GeoCanvas web — Plan sheet: snip the current view onto an A3 or A4 landscape plan (PDF).
   A frame on the map shows exactly what the sheet will cover at the chosen scale (Auto picks the largest standard
   scale whose frame fits the screen). Pan and zoom under the frame, then Next. The PDF has the map at print
   resolution (basemap imagery plus every visible layer, drawings and callouts included), a border with MGA2020
   grid ticks and crosses, and a title block: logo, title, notes, north arrow, "1:N at A3", a scale bar, a legend of
   the layers shown, date, coordinate system, centre coordinates and the imagery credit. The map is Web Mercator,
   so the scale is exact at the centre of the sheet; across a site-sized sheet the difference is far below 0.1 %. */
(function (global) {
  'use strict';
  var GC = global.GC, Geo = global.Geo, $ = GC.$, esc = GC.esc, map = GC.map, C = map.getContainer();
  var MM = 72 / 25.4, D2R = Math.PI / 180, EARTH = 40075016.685578488;
  var PAPER = {
    a3: { label: 'A3', w: 420, h: 297, m: 10, tb: 88, gap: 5, dpi: 150 },
    a4: { label: 'A4', w: 297, h: 210, m: 8, tb: 66, gap: 4, dpi: 180 }
  };
  var SCALES = [50, 100, 200, 250, 500, 750, 1000, 1250, 1500, 2000, 2500, 5000, 7500, 10000, 12500, 20000, 25000, 50000, 100000, 250000];
  var OPTS = 'gc.planOpts';
  var st = { paper: 'a3', scale: 0, title: '', notes: '', by: '', logo: true, grid: true, printText: true };
  try { Object.assign(st, JSON.parse(localStorage.getItem(OPTS) || '{}')); } catch (e) { /* private mode */ }
  if (!PAPER[st.paper]) st.paper = 'a3';
  function save() { try { localStorage.setItem(OPTS, JSON.stringify(st)); } catch (e) { /* private mode */ } }

  function frameMM(pp) { return { w: pp.w - 2 * pp.m - pp.tb - pp.gap, h: pp.h - 2 * pp.m }; }
  function group(n) { return String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ' '); }
  function scaleText(s) { return '1:' + group(s).replace(/ /g, ','); }
  function dist(m) { return m >= 1000 ? (m / 1000).toFixed(m % 1000 ? 1 : 0).replace(/\.0$/, '') + ' km' : (m < 1 ? m.toFixed(1) : String(+m.toFixed(1))) + ' m'; }
  function nice(v, steps) { var e = Math.pow(10, Math.floor(Math.log(v) / Math.LN10)), best = e; (steps || [1, 2, 5, 10]).forEach(function (k) { if (k * e <= v) best = k * e; }); return best; }

  // ---------- the frame on the map ----------
  var on = false, frame = null, bar = null, cur = null, raf = 0, flow = null;
  function avail() {
    var r = C.getBoundingClientRect(), top = r.top + 12, tb = $('topbar');
    if (tb && tb.offsetParent && getComputedStyle(tb).display !== 'none') top = Math.max(top, tb.getBoundingClientRect().bottom + 10);
    var bottom = (bar ? bar.getBoundingClientRect().top : r.bottom) - 12;
    return { left: r.left + 14, right: r.right - 14, top: top, bottom: Math.max(top + 80, bottom), r: r };
  }
  function layout() {
    raf = 0; if (!on) return;
    var pp = PAPER[st.paper], fm = frameMM(pp), a = avail(), aw = a.right - a.left, ah = a.bottom - a.top;
    var cx = (a.left + a.right) / 2, cy = (a.top + a.bottom) / 2;
    var ll = map.containerPointToLatLng(L.point(cx - a.r.left, cy - a.r.top)), mpp = Geo.metersPerPixel(map.getZoom(), ll.lat);
    var fit = Math.min(aw / fm.w, ah / fm.h), scale = st.scale;
    if (!scale) { var raw = fit * mpp * 1000; scale = SCALES[0]; SCALES.forEach(function (s) { if (s <= raw) scale = s; }); }
    var k = scale / 1000 / mpp, w = fm.w * k, h = fm.h * k; // screen px per paper mm
    frame.style.left = (cx - w / 2) + 'px'; frame.style.top = (cy - h / 2) + 'px'; frame.style.width = w + 'px'; frame.style.height = h + 'px';
    var big = w > aw + 2 || h > ah + 2, small = w < 60;
    cur = { scale: scale, ll: ll, big: big };
    frame.querySelector('.pf-lab').textContent = scaleText(scale) + ' at ' + pp.label;
    $('pl-now').textContent = big ? 'Bigger than the screen: zoom out to see all of it' : small ? 'Very small at this zoom: zoom in, or choose Auto' : (flow && flow.hint) || 'Pan and zoom to fit the frame, then Next.';
  }
  function queue() { if (!raf) raf = requestAnimationFrame(layout); }
  /** Zooms so that a chosen scale's frame fills most of the screen. */
  function fitScale() {
    if (!st.scale) { queue(); return; }
    var pp = PAPER[st.paper], fm = frameMM(pp), a = avail(), fit = Math.min((a.right - a.left) / fm.w, (a.bottom - a.top) / fm.h) * 0.88;
    var cp = L.point((a.left + a.right) / 2 - a.r.left, (a.top + a.bottom) / 2 - a.r.top), ll = map.containerPointToLatLng(cp);
    var mpp = st.scale / 1000 / fit, z = Math.log(EARTH * Math.cos(ll.lat * D2R) / (256 * mpp)) / Math.LN2;
    z = Math.max(map.getMinZoom(), Math.min(map.getMaxZoom(), Math.floor(z * 4) / 4));
    map.setZoomAround(cp, z, { animate: false }); queue();
  }

  /** opts (another workflow, e.g. a permit): { title, hint, at: {paper, scale, lat, lon} to start from, skip: label,
      next(sheet), cancel(), skipped() }; sheet = { paper, scale, lat, lon }. Without opts: the Share › Plan sheet flow. */
  function start(opts) {
    if (on) { if (opts) stop(); else { queue(); return; } }
    if (!GC.project) return;
    flow = opts || null;
    if (flow && flow.at) { if (PAPER[flow.at.paper]) st.paper = flow.at.paper; if (SCALES.indexOf(flow.at.scale) >= 0) st.scale = flow.at.scale; map.setView([flow.at.lat, flow.at.lon], map.getZoom(), { animate: false }); }
    if (GC.mode === 'draw') GC.setMode('nav');
    if (GC.closeInspector) GC.closeInspector();
    if (GC.closeCallout) GC.closeCallout(false);
    on = true; document.body.classList.add('plan-on');
    frame = document.createElement('div'); frame.id = 'plan-frame'; frame.innerHTML = '<span class="pf-lab"></span><i class="pf-n">N ↑</i>';
    bar = document.createElement('div'); bar.id = 'plan-bar'; bar.className = 'panel';
    bar.innerHTML = '<div class="pb-row"><b class="pb-h">' + GC.icon('plan') + esc(flow ? flow.title : 'Plan sheet') + '</b>' +
      '<select id="pl-paper" aria-label="Paper">' + Object.keys(PAPER).map(function (k) { return '<option value="' + k + '">' + PAPER[k].label + ' landscape</option>'; }).join('') + '</select>' +
      '<select id="pl-scale" aria-label="Scale"><option value="0">Auto scale</option>' + SCALES.map(function (s) { return '<option value="' + s + '">' + scaleText(s) + '</option>'; }).join('') + '</select></div>' +
      '<div class="pb-row"><span id="pl-now" class="pb-now"></span><button class="btn" data-a="cancel">Cancel</button>' + (flow && flow.skip ? '<button class="btn" data-a="skip">' + esc(flow.skip) + '</button>' : '') + '<button class="btn primary" data-a="next">Next</button></div>';
    document.body.appendChild(frame); document.body.appendChild(bar);
    var ps = $('pl-paper'), sc = $('pl-scale');
    ps.value = st.paper; sc.value = String(st.scale || 0); if (sc.value !== String(st.scale || 0)) { st.scale = 0; sc.value = '0'; }
    ps.onchange = function () { st.paper = ps.value; save(); fitScale(); };
    sc.onchange = function () { st.scale = +sc.value; save(); fitScale(); };
    bar.querySelector('[data-a=cancel]').onclick = function () { var f = flow; stop(); if (f && f.cancel) f.cancel(); };
    if (bar.querySelector('[data-a=skip]')) bar.querySelector('[data-a=skip]').onclick = function () { var f = flow; stop(); if (f.skipped) f.skipped(); };
    bar.querySelector('[data-a=next]').onclick = function () {
      if (!flow) { details(); return; }
      layout(); var f = flow, s = cur; if (!s) return;
      stop(); f.next({ paper: st.paper, scale: s.scale, lat: +s.ll.lat.toFixed(7), lon: +s.ll.lng.toFixed(7) });
    };
    map.on('move zoom resize viewreset', queue); window.addEventListener('resize', queue);
    layout(); if (st.scale) fitScale();
  }
  function stop() {
    if (!on) return;
    on = false; document.body.classList.remove('plan-on');
    map.off('move zoom resize viewreset', queue); window.removeEventListener('resize', queue);
    if (frame) frame.remove(); if (bar) bar.remove(); frame = bar = null; flow = null;
  }
  /** What a sheet { paper, scale, lat, lon } covers on the ground: [[south, west], [north, east]]. */
  function boundsOf(s) {
    var pp = PAPER[s.paper] || PAPER.a3, fm = frameMM(pp), k = 1 / Math.cos(s.lat * D2R); // ground metres → mercator metres
    var c = L.CRS.EPSG3857.project(L.latLng(s.lat, s.lon)), hw = fm.w / 1000 * s.scale / 2 * k, hh = fm.h / 1000 * s.scale / 2 * k;
    var sw = L.CRS.EPSG3857.unproject(L.point(c.x - hw, c.y - hh)), ne = L.CRS.EPSG3857.unproject(L.point(c.x + hw, c.y + hh));
    return L.latLngBounds(sw, ne);
  }
  function sheetLabel(s) { return scaleText(s.scale) + ' at ' + (PAPER[s.paper] || PAPER.a3).label; }

  function details() {
    layout(); var snap = cur; if (!snap) return;
    var pp = PAPER[st.paper], me = st.by || (GC.settings.cloud && GC.settings.cloud.device) || GC.settings.lastName || '';
    GC.modal('<h2>Plan sheet</h2><p class="sub">' + pp.label + ' landscape at ' + scaleText(snap.scale) + ', what is inside the frame. Every visible layer is drawn, on the ' + esc((GC.BASEMAPS[GC.basemapKey] || {}).label || 'current basemap') + '.</p>' +
      '<label class="field">Title<input type="text" id="pl-title" value="' + esc(st.title || (GC.project && GC.project.name) || 'Site plan') + '"></label>' +
      '<label class="field">Notes<textarea id="pl-notes" rows="3" placeholder="e.g. Proposed works, stage 1. Check services on site.">' + esc(st.notes || '') + '</textarea></label>' +
      '<label class="field">Prepared by<input type="text" id="pl-by" value="' + esc(me) + '" placeholder="Your name"></label>' +
      '<label class="opt"><input type="checkbox" id="pl-logo"' + (st.logo ? ' checked' : '') + '> Logo in the title block</label>' +
      '<label class="opt"><input type="checkbox" id="pl-grid"' + (st.grid ? ' checked' : '') + '> MGA2020 grid ticks and crosses</label>' +
      '<label class="opt"><input type="checkbox" id="pl-ptext"' + (st.printText ? ' checked' : '') + '> Text labels and callouts at print size (16 px text ≈ 12 pt at any scale). Off: they grow with the map, as in the frame.</label>' +
      '<div class="actions"><button class="btn" data-a="back">Back</button><button class="btn primary" data-a="make">Make PDF</button></div>', function (el, close) {
      var q = function (s) { return el.querySelector(s); };
      q('[data-a=back]').onclick = close;
      q('[data-a=make]').onclick = function () {
        st.title = q('#pl-title').value.trim(); st.notes = q('#pl-notes').value.trim(); st.by = q('#pl-by').value.trim();
        st.logo = q('#pl-logo').checked; st.grid = q('#pl-grid').checked; st.printText = q('#pl-ptext').checked; save(); close();
        GC.busy('Making the plan…');
        build({ paper: st.paper, scale: snap.scale, ll: snap.ll, title: st.title || 'Site plan', notes: st.notes, by: st.by, logo: st.logo, grid: st.grid, printText: st.printText }).then(function (r) {
          GC.busy(null); ready(r);
        }, function (e) { GC.busy(null); GC.toast('The plan could not be made: ' + (e && e.message || e), 'err', 8000); });
      };
    });
  }

  function ready(r) {
    var mb = r.blob.size > 1048576 ? (r.blob.size / 1048576).toFixed(1) + ' MB' : Math.ceil(r.blob.size / 1024) + ' KB';
    var notes = [];
    if (!r.bg) notes.push('The basemap imagery could not be loaded (offline?), so the map has a plain background.');
    (r.missed || []).forEach(function (m) { notes.push('Not on the plan: ' + esc(m.name) + ' — ' + esc(m.why) + '.'); });
    GC.modal('<h2>Plan ready</h2><p class="sub">' + esc(r.name) + '<br>' + r.paper + ' landscape · ' + scaleText(r.scale) + ' · ' + mb + '</p>' +
      (notes.length ? '<p class="hint">' + notes.join('<br>') + '</p>' : '') +
      '<div class="actions"><button class="btn" data-a="again">Another plan</button><button class="btn primary" data-a="save">Save / Share</button></div>', function (el, close) {
      el.querySelector('[data-a=again]').onclick = function () { close(); queue(); };
      el.querySelector('[data-a=save]').onclick = function () { GC.saveBlob(r.blob, r.name); close(); stop(); };
    });
  }

  // ---------- the picture: basemap tiles, then the project's layers ----------
  function pool(jobs, n) {
    var i = 0, out = new Array(jobs.length);
    var next = function () { if (i >= jobs.length) return Promise.resolve(); var k = i++; return jobs[k]().then(function (v) { out[k] = v; return next(); }); };
    var run = []; for (var j = 0; j < Math.min(n, jobs.length); j++) run.push(next());
    return Promise.all(run).then(function () { return out; });
  }
  function basemap(w, h, z, ox, oy) {
    var key = GC.basemapKey || 'qld', defs = [GC.BASEMAPS[key]];
    if (/^qld/.test(key)) defs.push(GC.BASEMAPS[key === 'qldroads' ? 'esriroads' : 'esri']);
    defs = defs.filter(function (d) { return d && d.layers && d.layers.length; });
    var attempt = function (i) {
      if (i >= defs.length) return Promise.resolve(null);
      var def = defs[i], cv = document.createElement('canvas'); cv.width = w; cv.height = h;
      var ctx = cv.getContext('2d'), firstOk = 0, firstN = 0;
      ctx.imageSmoothingQuality = 'high';
      return def.layers.reduce(function (ch, lay, li) {
        return ch.then(function () {
          var o = lay.o || {}, tz = Math.max(0, Math.min(o.maxNativeZoom || 19, Math.round(z))), k = Math.pow(2, z - tz), size = 256 * k, jobs = [], sub = o.subdomains || 'abc';
          for (var tx = Math.floor(ox / size); tx <= Math.floor((ox + w) / size); tx++) for (var ty = Math.floor(oy / size); ty <= Math.floor((oy + h) / size); ty++) {
            (function (tx, ty) {
              var url = lay.url.replace('{z}', tz).replace('{x}', tx).replace('{y}', ty).replace('{s}', sub[Math.abs(tx + ty) % sub.length]).replace('{r}', '');
              jobs.push(function () { return GC.pdf.loadImg(url).then(function (im) { if (im) ctx.drawImage(im, tx * size - ox, ty * size - oy, size + 0.5, size + 0.5); return !!im; }); });
            })(tx, ty);
          }
          return pool(jobs, 8).then(function (r) { if (!li) { firstN = r.length; firstOk = r.filter(Boolean).length; } });
        });
      }, Promise.resolve()).then(function () {
        if (firstOk < Math.max(1, firstN * 0.6)) return attempt(i + 1);
        var attr = def.layers.map(function (l) { return (l.o && l.o.attribution) || ''; }).filter(Boolean).join('; ').replace(/<[^>]+>/g, '');
        return { cv: cv, label: def.label, attr: attr };
      });
    };
    return attempt(0);
  }

  function legendOf(drawn) {
    var names = {}; (drawn || []).forEach(function (n) { names[n] = 1; });
    var out = [];
    (GC.project ? GC.project.layers : []).slice().reverse().forEach(function (l) {
      if (!l.visible || !names[l.name]) return;
      if ((l.kind === 'drawing' && !(l.items || []).length) || (l.kind === 'vector' && !(l.geojson.features || []).length) || (l.kind === 'track' && !(l.tracks || []).length) || (l.kind === 'waypoints' && !(l.waypoints || []).length) || (l.kind === 'permits' && !(l.permits || []).length)) return; // nothing of it on the map
      var sw = { c: '#9aa8a0', t: 'box' };
      if (l.kind === 'drawing') { var n = {}, best = null; (l.items || []).forEach(function (el) { var c = el.color || '#17201c'; n[c] = (n[c] || 0) + 1; if (!best || n[c] > n[best]) best = c; }); sw = { c: best || '#17201c', t: 'line' }; }
      else if (l.kind === 'vector') { var f = (l.geojson.features || []).filter(function (x) { return x.geometry; })[0]; if (f) { var pt = /Point/.test(f.geometry.type), s = GC.featStyle(l, f, pt); sw = { c: (pt ? s.fillColor : s.color) || '#1e63d6', t: pt ? 'dot' : /Polygon/.test(f.geometry.type) ? 'area' : 'line', f: s.fillColor }; } }
      else if (l.kind === 'track') sw = { c: l.color || '#ff3d00', t: 'line' };
      else if (l.kind === 'waypoints') sw = { c: l.color || '#e8590c', t: 'dot' };
      else if (l.kind === 'permits' && GC.permits) { // one row per permit status shown
        var seen = {};
        (l.permits || []).forEach(function (p) { var s = GC.permits.status(p); if ((s.done || s.k === 'rejected') && !l.showClosed) return; seen[s.k] = s; });
        Object.keys(seen).forEach(function (k) { out.push({ name: 'Permit: ' + seen[k].n, sw: { c: seen[k].c, t: 'area', f: seen[k].c } }); });
        return;
      }
      out.push({ name: l.name, sw: sw });
    });
    if (names['Lot boundaries']) out.push({ name: 'Lot boundaries (QLD cadastre)', sw: { c: '#ffd400', t: 'area' } });
    return out;
  }

  /** opt: { paper, scale, ll, title, notes, by, logo, grid } → { blob, name, paper, scale, bg, missed } */
  function build(opt) {
    var pp = PAPER[opt.paper], fm = frameMM(pp), ll = opt.ll, scale = opt.scale;
    var dpi = pp.dpi * (GC.lite && GC.lite() ? 0.8 : 1);
    var pxW = Math.round(fm.w / 25.4 * dpi), pxH = Math.round(fm.h / 25.4 * dpi);
    var mppT = (fm.w / 1000 * scale) / pxW, z = Math.log(EARTH * Math.cos(ll.lat * D2R) / (256 * mppT)) / Math.LN2;
    var crs = L.CRS.EPSG3857, c = crs.latLngToPoint(ll, z), ox = c.x - pxW / 2, oy = c.y - pxH / 2;
    var cv = document.createElement('canvas'); cv.width = pxW; cv.height = pxH;
    var ctx = cv.getContext('2d'); ctx.fillStyle = '#eef1ec'; ctx.fillRect(0, 0, pxW, pxH);
    var bg = null, lr = null, logo = null;
    return basemap(pxW, pxH, z, ox, oy).then(function (b) {
      bg = b; if (b) ctx.drawImage(b.cv, 0, 0);
      // print size: text drawn at its z0 is `size` CSS px; on paper that is size/96 inch, so its zoom ratio becomes dpi/96
      var inkItem = opt.printText ? function (c, zz) { if (c.type === 'text' || c.type === 'callout') c.z0 = zz - Math.log(dpi / 96) / Math.LN2; return c; } : null;
      return GC.mapRender ? GC.mapRender.draw(ctx, { z: z, ox: ox, oy: oy, w: pxW, h: pxH, k: dpi / 110 }, { inkItem: inkItem }) : null;
    }).then(function (r) {
      lr = r || { drawn: [], missed: [] };
      if (opt.overlay) opt.overlay(ctx, { z: z, ox: ox, oy: oy, w: pxW, h: pxH, k: dpi / 110, crs: crs }); // e.g. a permit's area, always drawn
      return opt.logo ? GC.pdf.logo().then(function (l) { logo = l; }, function () {}) : null;
    }).then(function () {
      return GC.pdf.canvasJpeg(cv, 0.88);
    }).then(function (bytes) {
      cv.width = cv.height = 1; // let the big canvas go
      var doc = sheet(opt, pp, fm, bytes, pxW, pxH, { z: z, ox: ox, oy: oy, crs: crs }, bg, lr, logo);
      if (opt.doc) return { doc: doc, paper: pp.label, scale: scale, bg: bg, missed: lr.missed }; // a page added to another PDF
      var d = new Date(), ds = d.getFullYear() + '-' + ('0' + (d.getMonth() + 1)).slice(-2) + '-' + ('0' + d.getDate()).slice(-2);
      var name = (opt.title.replace(/[\\/:*?"<>|]+/g, ' ').replace(/\s+/g, ' ').trim() || 'Plan') + ' ' + pp.label + ' ' + scaleText(scale).replace(':', '-').replace(/,/g, '') + ' ' + ds + '.pdf';
      return { blob: doc.blob(opt.title), name: name, paper: pp.label, scale: scale, bg: bg, missed: lr.missed };
    });
  }

  // ---------- the sheet (PDF points, top-left origin) ----------
  function sheet(opt, pp, fm, bytes, pxW, pxH, v, bg, lr, logo) {
    var P = GC.pdf, tw = P.textWidth, W = pp.w * MM, H = pp.h * MM, doc = opt.doc || new P.Doc(W, H); doc.page(W, H);
    var a3 = pp.label === 'A3', mx = pp.m * MM, my = pp.m * MM, fw = fm.w * MM, fh = fm.h * MM, ink = '#17201c', grey = '#5f6368';
    var ob = pp.m * 0.42 * MM; // the sheet border
    doc.rect(ob, ob, W - 2 * ob, H - 2 * ob, null, ink, 0.5);
    doc.image(doc.jpeg(bytes, pxW, pxH), mx, my, fw, fh);
    var zone = Geo.utmZone(opt.ll.lng), code = 7800 + zone;
    // paper point ↔ ground
    var toLL = function (x, y) { return v.crs.pointToLatLng(L.point(v.ox + (x - mx) / fw * pxW, v.oy + (y - my) / fh * pxH), v.z); };
    var toPaper = function (lat, lon) { var p = v.crs.latLngToPoint(L.latLng(lat, lon), v.z); return [mx + (p.x - v.ox) / pxW * fw, my + (p.y - v.oy) / pxH * fh]; };
    var mga = function (l) { return Geo.fromWGS84(code, [l.lng, l.lat]); };
    if (opt.grid) {
      var TL = mga(toLL(mx, my)), TR = mga(toLL(mx + fw, my)), BL = mga(toLL(mx, my + fh)), BR = mga(toLL(mx + fw, my + fh));
      var step = nice((BR[0] - BL[0]) / 5, [1, 2, 2.5, 5, 10]), t = 2.2 * MM, lab = a3 ? 6.5 : 6;
      var eTicks = function (E0, E1, y, dir) { // ticks into the map along a top or bottom edge
        for (var E = Math.ceil(E0 / step) * step; E < E1; E += step) {
          var x = mx + (E - E0) / (E1 - E0) * fw; if (x < mx + 2 || x > mx + fw - 2) continue;
          doc.line(x, y, x, y + dir * t, '#ffffff', 1.6); doc.line(x, y, x, y + dir * t, ink, 0.6);
        }
      };
      var nTicks = function (N0, N1, x, dir) { // along a side edge: N0 at its top, N1 at its bottom
        for (var N = Math.floor(N0 / step) * step; N > N1; N -= step) {
          var y = my + (N0 - N) / (N0 - N1) * fh; if (y < my + 2 || y > my + fh - 2) continue;
          doc.line(x, y, x + dir * t, y, '#ffffff', 1.6); doc.line(x, y, x + dir * t, y, ink, 0.6);
        }
      };
      eTicks(BL[0], BR[0], my + fh, -1); eTicks(TL[0], TR[0], my, 1);
      nTicks(TL[1], BL[1], mx, 1); nTicks(TR[1], BR[1], mx + fw, -1);
      // labels outside the frame: eastings under it, northings to its left
      (function () { for (var E = Math.ceil(BL[0] / step) * step; E < BR[0]; E += step) { var x = mx + (E - BL[0]) / (BR[0] - BL[0]) * fw; if (x < mx + 8 || x > mx + fw - 8) continue; var s = group(E) + ' E'; doc.line(x, my + fh, x, my + fh + 1.2 * MM, ink, 0.6); doc.text(x - tw(s, lab) / 2, my + fh + 1.4 * MM + lab, s, lab, false, ink); } })();
      (function () { for (var N = Math.floor(TL[1] / step) * step; N > BL[1]; N -= step) { var y = my + (TL[1] - N) / (TL[1] - BL[1]) * fh; if (y < my + 8 || y > my + fh - 8) continue; var s = group(N) + ' N'; doc.line(mx, y, mx - 1.2 * MM, y, ink, 0.6); doc.textRot(mx - 1.5 * MM, y + tw(s, lab) / 2, s, lab, false, ink, 90); } })();
      // crosses where grid lines meet inside the map
      for (var E = Math.ceil(Math.min(TL[0], BL[0]) / step) * step; E < Math.max(TR[0], BR[0]); E += step) {
        for (var N = Math.ceil(Math.min(BL[1], BR[1]) / step) * step; N < Math.max(TL[1], TR[1]); N += step) {
          var g = Geo.toWGS84(code, [E, N]), p = toPaper(g[1], g[0]), a = 2.6 * MM;
          if (p[0] < mx + a + 3 || p[0] > mx + fw - a - 3 || p[1] < my + a + 3 || p[1] > my + fh - a - 3) continue;
          doc.line(p[0] - a, p[1], p[0] + a, p[1], '#ffffff', 1.6); doc.line(p[0], p[1] - a, p[0], p[1] + a, '#ffffff', 1.6);
          doc.line(p[0] - a, p[1], p[0] + a, p[1], ink, 0.55); doc.line(p[0], p[1] - a, p[0], p[1] + a, ink, 0.55);
        }
      }
    }
    doc.rect(mx, my, fw, fh, null, ink, 0.9);

    // ---------- title block ----------
    var x0 = mx + fw + pp.gap * MM, bw = pp.tb * MM, pad = 3.2 * MM, ix = x0 + pad, iw = bw - 2 * pad, y = my + pad, yEnd = my + fh;
    doc.rect(x0, my, bw, fh, '#ffffff', ink, 0.9);
    var sep = function () { y += 2.2 * MM; doc.line(x0, y, x0 + bw, y, ink, 0.5); y += 3 * MM; };
    if (logo) { var lw = iw, lh = logo.h / logo.w * lw; if (lh > 15 * MM) { lh = 15 * MM; lw = logo.w / logo.h * lh; } doc.image(doc.jpeg(logo.bytes, logo.w, logo.h), ix, y, lw, lh); y += lh; sep(); }
    var ts = a3 ? 15 : 12, TS = P.T ? P.T.style() : null; // the document template's colours and project (js/docstyle.js)
    P.wrap(opt.title, ts, true, iw).slice(0, 3).forEach(function (s) { y += ts; doc.text(ix, y, s, ts, true, TS ? TS.ink : ink); y += ts * 0.18; });
    if (TS && TS.ok && TS.title !== opt.title) { y += 3 + 8.5; P.wrap(TS.title, 8.5, true, iw).slice(0, 2).forEach(function (s, k) { if (k) y += 10.5; doc.text(ix, y, s, 8.5, true, TS.acc); }); }
    else if (GC.project && GC.project.name && GC.project.name !== opt.title) { y += 3 + 8.5; doc.text(ix, y, P.wrap(GC.project.name, 8.5, false, iw)[0], 8.5, false, grey); }
    if (opt.notes) { y += 4; var ns = a3 ? 8 : 7.5; P.wrap(opt.notes, ns, false, iw).slice(0, a3 ? 12 : 8).forEach(function (s) { y += ns * 1.25; doc.text(ix, y, s, ns, false, ink); }); }
    sep();

    // scale and north
    var nH = 15 * MM, nW = 9 * MM, nx = x0 + bw - pad - nW / 2, ny = y;
    doc.poly([[nx, ny + 3.2 * MM], [nx + nW / 2, ny + nH], [nx, ny + nH - 3 * MM]], ink, ink, 0.6);
    doc.poly([[nx, ny + 3.2 * MM], [nx - nW / 2, ny + nH], [nx, ny + nH - 3 * MM]], '#ffffff', ink, 0.6);
    doc.text(nx - tw('N', 9, true) / 2, ny + 2.6 * MM, 'N', 9, true, ink);
    doc.text(ix, y + 6.5, 'SCALE', 6.5, true, grey);
    var big = scaleText(opt.scale), bs = a3 ? 16 : 13;
    doc.text(ix, y + 6.5 + 3 + bs, big, bs, true, ink); doc.text(ix + tw(big, bs, true) + 4, y + 6.5 + 3 + bs, 'at ' + pp.label, 8.5, false, grey);
    y += 6.5 + 3 + bs + 4 * MM;
    // scale bar: about two thirds of the block, in round metres
    var mmPerM = 1000 / opt.scale, barMax = iw - nW - 2 * MM, len = nice(barMax / MM / mmPerM, [1, 2, 2.5, 5, 10]);
    var lead = len / Math.pow(10, Math.floor(Math.log(len) / Math.LN10) + 1e-9), segs = Math.abs(lead - 2) < 1e-6 ? 4 : 5; // 0.2, 0.5, 0.5 or 1 per segment
    var bL = len * mmPerM * MM, bh = 1.8 * MM, sl = bL / segs, us = 6.2;
    for (var i = 0; i < segs; i++) doc.rect(ix + i * sl, y, sl, bh, i % 2 ? '#ffffff' : ink, ink, 0.5);
    [0, segs / 2, segs].forEach(function (k) { if (k !== Math.round(k) && segs % 2) return; var s = k === segs ? dist(len) : k ? String(+(len * k / segs).toFixed(2)) : '0'; var xx = ix + k * sl; doc.text(Math.min(ix + iw - tw(s, us), Math.max(ix, xx - tw(s, us) / 2)), y + bh + us + 2, s, us, false, ink); });
    y += bh + us + 4;
    y = Math.max(y, ny + nH);
    sep();

    // info at the foot of the block (measured first so the legend gets what is left)
    var fs = a3 ? 7 : 6.4, lh2 = fs * 1.35, labW = tw('Coordinates', fs, true) + 6;
    var d = new Date(), c0 = mga(opt.ll);
    var rows = [['Date', d.toLocaleDateString('en-AU', { day: 'numeric', month: 'long', year: 'numeric' })]];
    if (opt.by) rows.push(['Prepared by', opt.by]);
    if (TS && TS.projNo) rows.push(['Project No', TS.projNo]);
    if (TS && TS.contractNo) rows.push(['Contract No', TS.contractNo]);
    rows.push(['Coordinates', 'GDA2020 / MGA zone ' + zone], ['Centre', group(c0[0]) + ' E  ' + group(c0[1]) + ' N'], ['', opt.ll.lat.toFixed(6) + ', ' + opt.ll.lng.toFixed(6)]);
    if (opt.grid) rows.push(['Grid', 'MGA ticks and crosses every ' + dist(step)]);
    rows.push(['Imagery', bg ? bg.label + (bg.attr ? ' (' + bg.attr + ')' : '') : 'none (could not be loaded)']);
    var info = [];
    rows.forEach(function (r) { P.wrap(r[1], fs, false, iw - labW).forEach(function (s, k) { info.push([k ? '' : r[0], s]); }); });
    var disc = P.wrap((TS && TS.ok && TS.footer ? TS.footer + '. ' : '') + 'Not a survey. Positions come from GPS, imported files and online imagery; confirm on site before relying on them. Scale is exact at the centre of the sheet. Made with GeoCanvas ' + GC.VERSION + '.', 5.8, false, iw);
    var footH = info.length * lh2 + 4 + disc.length * 5.8 * 1.3 + pad;
    var fy = yEnd - footH;

    // legend between
    var items = legendOf(lr.drawn), ls = a3 ? 7.5 : 6.8, rowH = ls * 1.55, room = Math.floor((fy - 3 * MM - (y + 9)) / rowH);
    if (opt.assets && opt.assets.length) room = Math.min(room, Math.max(3, Math.floor(room * 0.4)));
    if (items.length && room > 0) {
      doc.text(ix, y + 6.5, 'LEGEND', 6.5, true, grey); y += 9;
      var shown = items.length > room ? items.slice(0, room - 1) : items;
      shown.forEach(function (it) {
        var sy = y + rowH / 2, sw = it.sw, sx = ix, swW = 5 * MM;
        if (sw.t === 'line') doc.line(sx, sy, sx + swW, sy, sw.c, 2);
        else if (sw.t === 'dot') doc.circle(sx + swW / 2, sy, 2.2, sw.c);
        else if (sw.t === 'area') doc.rect(sx, sy - 1.4 * MM, swW, 2.8 * MM, sw.f || sw.c, sw.c, 1);
        else doc.rect(sx, sy - 1.4 * MM, swW, 2.8 * MM, '#e3e8e4', '#9aa8a0', 0.5);
        var nm = it.name, cut = false; while (tw(nm + (cut ? '…' : ''), ls) > iw - swW - 3 * MM && nm.length > 4) { nm = nm.slice(0, -1); cut = true; }
        doc.text(sx + swW + 2 * MM, sy + ls * 0.35, nm + (cut ? '…' : ''), ls, false, ink);
        y += rowH;
      });
      if (shown.length < items.length) { doc.text(ix, y + ls, '+ ' + (items.length - shown.length) + ' more layers', ls, false, grey); y += rowH; }
    }
    // assets (a permit's plan sheet): name and type, then chainage and service, as many as fit
    if (opt.assets && opt.assets.length) {
      var as = a3 ? 6.8 : 6.2, aH = as * 1.3, left = Math.floor((fy - 3 * MM - (y + 12)) / (aH * 2 + 1.5));
      if (left > 0) {
        y += 3; doc.line(x0, y, x0 + bw, y, ink, 0.5); y += 3;
        doc.text(ix, y + 6.5, 'ASSETS IN AND NEAR THE AREA (' + opt.assets.length + ')', 6.5, true, grey); y += 9;
        var fitT = function (t, w, sz, b) { var c = false; while (tw(t + (c ? '…' : ''), sz, b) > w && t.length > 4) { t = t.slice(0, -1); c = true; } return t + (c ? '…' : ''); };
        var showA = opt.assets.length > left ? opt.assets.slice(0, left - 1) : opt.assets;
        showA.forEach(function (a) {
          y += aH; doc.text(ix, y, fitT(a.name + (a.type ? ' · ' + a.type : ''), iw, as, true), as, true, ink);
          y += aH; doc.text(ix, y, fitT([a.ch, a.service].filter(Boolean).join(' · ') || ' ', iw, as), as, false, grey); y += 1.5;
        });
        if (showA.length < opt.assets.length) { y += aH; doc.text(ix, y, '+ ' + (opt.assets.length - showA.length) + ' more: see the permit’s asset list', as, false, grey); }
      }
    }
    doc.line(x0, fy - 2.2 * MM, x0 + bw, fy - 2.2 * MM, ink, 0.5);
    var yy = fy + 1.5 * MM;
    info.forEach(function (r) { yy += lh2; if (r[0]) doc.text(ix, yy, r[0], fs, true, ink); doc.text(ix + labW, yy, r[1], fs, false, ink); });
    yy += 4;
    disc.forEach(function (s) { yy += 5.8 * 1.3; doc.text(ix, yy, s, 5.8, false, grey); });
    return doc;
  }

  GC.plan = { start: start, stop: stop, build: build, boundsOf: boundsOf, sheetLabel: sheetLabel, isOn: function () { return on; }, SCALES: SCALES, basemap: basemap };
})(window);
