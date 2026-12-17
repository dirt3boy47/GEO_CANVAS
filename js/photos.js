/* GeoCanvas web — photos on points (drawn markers, GPS waypoints, imported placemarks).
   A photo is resized on the iPad (longest side 2048 px, JPEG) and stored in IndexedDB under the
   pseudo-layer "_photos" (key "projectId:_photos:<id>.jpg"). Points keep only small references:
   photos: [{ id, t (time taken), w, h, lat?, lon? }]. Cloud sync, backups and KMZ export carry the images. */
(function (global) {
  'use strict';
  var GC = global.GC, Store = global.Store, Ink = global.Ink, $ = GC.$, esc = GC.esc;
  var MAX = 2048, QUALITY = 0.85, urls = {};

  function file(id) { return id + '.jpg'; }
  function readBuf(f) { return new Promise(function (res, rej) { var r = new FileReader(); r.onload = function () { res(r.result); }; r.onerror = function () { rej(new Error('Could not read ' + f.name)); }; r.readAsArrayBuffer(f); }); }

  /** Date taken and GPS position from a JPEG's EXIF block (when the photo still has them). */
  function exif(buf) {
    var out = {}, dv = new DataView(buf);
    try {
      if (dv.getUint16(0) !== 0xFFD8) return out;
      var o = 2;
      while (o + 4 < dv.byteLength) {
        var mk = dv.getUint16(o), len = dv.getUint16(o + 2);
        if (mk === 0xFFE1 && dv.getUint32(o + 4) === 0x45786966) { // "Exif"
          var t = o + 10, le = dv.getUint16(t) === 0x4949, u16 = function (p) { return dv.getUint16(t + p, le); }, u32 = function (p) { return dv.getUint32(t + p, le); };
          var ifd = function (p) { var n = u16(p), tags = {}; for (var i = 0; i < n; i++) { var e = p + 2 + i * 12; tags[u16(e)] = { type: u16(e + 2), count: u32(e + 4), off: e + 8 }; } return tags; };
          var rat = function (tag, i) { var p = u32(tag.off) + i * 8; return u32(p) / (u32(p + 4) || 1); };
          var str = function (tag) { var p = tag.count > 4 ? u32(tag.off) : tag.off, s = ''; for (var i = 0; i < tag.count - 1; i++) s += String.fromCharCode(dv.getUint8(t + p + i)); return s; };
          var ascii = function (tag) { return String.fromCharCode(dv.getUint8(t + tag.off)); };
          var d0 = ifd(u32(4));
          if (d0[0x8769]) { var ex = ifd(u32(d0[0x8769].off)), dt = ex[0x9003] || ex[0x9004]; if (dt) { var m = /^(\d{4}):(\d\d):(\d\d) (\d\d):(\d\d):(\d\d)/.exec(str(dt)); if (m) out.t = new Date(+m[1], m[2] - 1, +m[3], +m[4], +m[5], +m[6]).getTime(); } }
          if (d0[0x8825]) {
            var g = ifd(u32(d0[0x8825].off));
            if (g[2] && g[4]) {
              var lat = rat(g[2], 0) + rat(g[2], 1) / 60 + rat(g[2], 2) / 3600, lon = rat(g[4], 0) + rat(g[4], 1) / 60 + rat(g[4], 2) / 3600;
              if (g[1] && ascii(g[1]) === 'S') lat = -lat;
              if (g[3] && ascii(g[3]) === 'W') lon = -lon;
              if (isFinite(lat) && isFinite(lon) && (lat || lon)) { out.lat = lat; out.lon = lon; }
            }
          }
          return out;
        }
        if ((mk & 0xFF00) !== 0xFF00 || mk === 0xFFDA) break;
        o += 2 + len;
      }
    } catch (e) { /* no usable EXIF */ }
    return out;
  }

  /** The SHA-256 of a stored photo's bytes, as hex: its fingerprint, so anyone can show later that it was not altered. */
  function sha256(buf) {
    var c = global.crypto && global.crypto.subtle;
    if (!c) return Promise.resolve(null);
    return c.digest('SHA-256', buf).then(function (d) { return Array.prototype.map.call(new Uint8Array(d), function (b) { return (b < 16 ? '0' : '') + b.toString(16); }).join(''); }, function () { return null; });
  }
  /** Checks a stored photo against its fingerprint: true (matches), false (altered), null (no fingerprint, or not on this device). */
  function verify(ref) {
    if (!ref || !ref.sha) return Promise.resolve(null);
    return Store.getFile(GC.project.id, '_photos', file(ref.id)).then(function (d) { return d ? sha256(d).then(function (h) { return h ? h === ref.sha : null; }) : null; });
  }
  function who() { var s = GC.settings || {}, c = s.cloud || {}, u = c.user || {}; return u.name || u.email || c.device || s.lastName || ''; }
  /** Resizes and stores picked image files. Resolves photo references, each stamped with what makes it evidence: its
      fingerprint (sha), where the device was (at: lat, lon, acc) and which way it faced (brg, degrees) when it came in,
      who added it (by), and whether it came straight from the camera (src: 'cam') or from the library or files ('lib'). */
  function ingest(files, opt) {
    var pid = GC.project.id; opt = opt || {};
    var fix = GC.gps && GC.gps.fix && GC.gps.fix(), here = fix && Date.now() - fix.t < 60000 ? fix : null, brg = GC.gps && GC.gps.heading ? GC.gps.heading() : null;
    return files.reduce(function (chain, f) {
      return chain.then(function (refs) {
        return readBuf(f).then(function (buf) {
          var meta = exif(buf), url = URL.createObjectURL(new Blob([buf], { type: f.type || 'image/jpeg' }));
          return new Promise(function (res, rej) {
            var img = new Image();
            img.onload = function () {
              var k = Math.min(1, MAX / Math.max(img.naturalWidth, img.naturalHeight)), w = Math.round(img.naturalWidth * k), h = Math.round(img.naturalHeight * k);
              var cv = document.createElement('canvas'); cv.width = w; cv.height = h;
              cv.getContext('2d').drawImage(img, 0, 0, w, h);
              URL.revokeObjectURL(url);
              cv.toBlob(function (b) { if (b) res({ blob: b, w: w, h: h }); else rej(new Error('Could not compress ' + f.name)); }, 'image/jpeg', QUALITY);
            };
            img.onerror = function () { URL.revokeObjectURL(url); rej(new Error(f.name + ' is not an image this browser can open.')); };
            img.src = url;
          }).then(function (r) {
            return readBuf(r.blob).then(function (data) {
              var ref = { id: Ink.uid(), t: meta.t || f.lastModified || Date.now(), w: r.w, h: r.h };
              if (meta.lat != null) { ref.lat = Math.round(meta.lat * 1e7) / 1e7; ref.lon = Math.round(meta.lon * 1e7) / 1e7; }
              if (here) ref.at = { lat: Math.round(here.lat * 1e7) / 1e7, lon: Math.round(here.lon * 1e7) / 1e7, acc: here.acc != null ? Math.round(here.acc) : null };
              if (brg != null && isFinite(brg)) ref.brg = Math.round(brg);
              var by = who(); if (by) ref.by = by;
              if (opt.src) ref.src = opt.src;
              return sha256(data).then(function (h) { if (h) ref.sha = h; return Store.putFile(pid, '_photos', file(ref.id), data); }).then(function () { return refs.concat([ref]); });
            });
          });
        });
      });
    }, Promise.resolve([]));
  }

  /** Opens the iPad's picker (Take Photo / Photo Library / Files). Must run inside a tap handler. */
  /** opt.camera: straight to the camera (evidence photos), one at a time. */
  function pick(opt) {
    opt = opt || {};
    if (opt.camera && GC.gps) { GC.gps.start(); if (GC.gps.compass) GC.gps.compass(); } // the fix and the heading come in while the photo is taken
    return new Promise(function (res) {
      var inp = document.createElement('input'), done = false;
      inp.type = 'file'; inp.accept = 'image/*'; inp.multiple = !opt.camera; inp.style.display = 'none';
      if (opt.camera) inp.setAttribute('capture', 'environment');
      inp.onchange = function () {
        done = true; var fs = Array.prototype.slice.call(inp.files || []); document.body.removeChild(inp);
        if (!fs.length) { res([]); return; }
        GC.busy(fs.length > 1 ? 'Adding ' + fs.length + ' photos…' : 'Adding photo…');
        ingest(fs, { src: opt.camera ? 'cam' : 'lib' }).then(function (refs) { GC.busy(null); res(refs); }, function (e) { GC.busy(null); GC.toast(e.message, 'err'); res([]); });
      };
      document.body.appendChild(inp); inp.click();
      // Cancelling the picker fires no event; the promise simply stays pending (nothing to clean up).
    });
  }

  function blob(id) {
    return Store.getFile(GC.project.id, '_photos', file(id)).then(function (d) { return d ? new Blob([d], { type: 'image/jpeg' }) : null; });
  }
  function url(id) {
    if (urls[id]) return Promise.resolve(urls[id]);
    return blob(id).then(function (b) { if (!b) return null; urls[id] = URL.createObjectURL(b); return urls[id]; });
  }
  /**
   * A small copy of a photo for lists, grids and strips (longest side `size` px). A full photo takes ~12 MB of memory
   * once shown; a list of them is what makes an iPhone close the page. Made one at a time and kept for the session.
   */
  var thumbs = {}, tq = Promise.resolve();
  function thumb(id, size) {
    size = size || 240; var key = id + ':' + size;
    if (thumbs[key]) return thumbs[key];
    var p = tq.then(function () { return blob(id); }).then(function (b) {
      if (!b) return null;
      return new Promise(function (res) {
        var src = URL.createObjectURL(b), img = new Image();
        var done = function (u) { img.onload = img.onerror = null; img.removeAttribute('src'); URL.revokeObjectURL(src); res(u); };
        img.onload = function () {
          var k = Math.min(1, size / Math.max(img.naturalWidth, img.naturalHeight)), cv = document.createElement('canvas');
          cv.width = Math.max(1, Math.round(img.naturalWidth * k)); cv.height = Math.max(1, Math.round(img.naturalHeight * k));
          cv.getContext('2d').drawImage(img, 0, 0, cv.width, cv.height);
          cv.toBlob(function (t) { var u = t ? URL.createObjectURL(t) : null; cv.width = cv.height = 0; done(u); }, 'image/jpeg', 0.8);
        };
        img.onerror = function () { done(null); };
        img.src = src;
      });
    });
    tq = p.catch(function () {}); thumbs[key] = p; p.then(function (u) { if (!u) delete thumbs[key]; });
    return p;
  }

  // ---------- exporting: named files that carry their date, place and name ----------
  /** A safe file name from an action's name: "Defect 01.jpg", or "Defect 01 (2).jpg" for its second photo. */
  function fileName(name, i, n) {
    var b = String(name || 'Photo').replace(/[\\\/:*?"<>|\u0000-\u001f]+/g, '-').replace(/\s+/g, ' ').trim().slice(0, 100) || 'Photo';
    return b + (n > 1 ? ' (' + (i + 1) + ')' : '') + '.jpg';
  }
  /** An EXIF block (big-endian) with the date taken, GPS position and a description, for exported photos
      (stored photos are re-compressed, which drops the camera's own EXIF). meta: { t, lat, lon, ele, title }. */
  function exifBlock(meta) {
    var enc = function (s) { s = String(s).replace(/[^\x20-\x7e]/g, '?'); var a = new Uint8Array(s.length + 1); for (var i = 0; i < s.length; i++) a[i] = s.charCodeAt(i); return a; };
    var two = function (n) { return (n < 10 ? '0' : '') + n; };
    var stamp = function (t) { var d = new Date(t); return d.getFullYear() + ':' + two(d.getMonth() + 1) + ':' + two(d.getDate()) + ' ' + two(d.getHours()) + ':' + two(d.getMinutes()) + ':' + two(d.getSeconds()); };
    var u32 = function (v) { return [v >>> 24 & 255, v >>> 16 & 255, v >>> 8 & 255, v & 255]; };
    var rats = function (pairs) { var a = []; pairs.forEach(function (p) { a = a.concat(u32(p[0]), u32(p[1])); }); return new Uint8Array(a); };
    var dms = function (x) { x = Math.abs(x); var d = Math.floor(x), mf = (x - d) * 60, m = Math.floor(mf), s = Math.round((mf - m) * 60 * 10000); return rats([[d, 1], [m, 1], [s, 10000]]); };
    var E = function (tag, type, count, bytes) { return { tag: tag, type: type, count: count, bytes: bytes }; };
    var ascii = function (tag, s) { var b = enc(s); return E(tag, 2, b.length, b); };
    var ifd0 = [], exif = [], gps = [];
    if (meta.title) ifd0.push(ascii(0x010E, meta.title));
    ifd0.push(ascii(0x0131, 'GeoCanvas'));
    if (meta.t) { ifd0.push(ascii(0x0132, stamp(meta.t))); exif.push(ascii(0x9003, stamp(meta.t)), ascii(0x9004, stamp(meta.t))); }
    if (exif.length) ifd0.push(E(0x8769, 4, 1, new Uint8Array(4)));
    if (meta.lat != null && meta.lon != null && isFinite(meta.lat) && isFinite(meta.lon)) {
      gps.push(E(0x0000, 1, 4, new Uint8Array([2, 3, 0, 0])), ascii(0x0001, meta.lat < 0 ? 'S' : 'N'), E(0x0002, 5, 3, dms(meta.lat)), ascii(0x0003, meta.lon < 0 ? 'W' : 'E'), E(0x0004, 5, 3, dms(meta.lon)));
      if (meta.ele != null && isFinite(meta.ele)) gps.push(E(0x0005, 1, 1, new Uint8Array([meta.ele < 0 ? 1 : 0])), E(0x0006, 5, 1, rats([[Math.round(Math.abs(meta.ele) * 100), 100]])));
      ifd0.push(E(0x8825, 4, 1, new Uint8Array(4)));
    }
    [ifd0, exif, gps].forEach(function (d) { d.sort(function (a, b) { return a.tag - b.tag; }); });
    var size = function (d) { return d.length ? 2 + 12 * d.length + 4 + d.reduce(function (s, e) { return s + (e.bytes.length > 4 ? e.bytes.length + (e.bytes.length & 1) : 0); }, 0) : 0; };
    var oExif = 8 + size(ifd0), oGps = oExif + size(exif);
    ifd0.forEach(function (e) { if (e.tag === 0x8769) e.bytes = new Uint8Array(u32(oExif)); if (e.tag === 0x8825) e.bytes = new Uint8Array(u32(oGps)); });
    var out = new Uint8Array(oGps + size(gps)), dv = new DataView(out.buffer);
    out.set([0x4D, 0x4D, 0, 42, 0, 0, 0, 8]); // "MM", 42, first IFD at 8
    var write = function (d, at) {
      if (!d.length) return;
      var data = at + 2 + 12 * d.length + 4;
      dv.setUint16(at, d.length);
      d.forEach(function (e, i) {
        var p = at + 2 + 12 * i; dv.setUint16(p, e.tag); dv.setUint16(p + 2, e.type); dv.setUint32(p + 4, e.count);
        if (e.bytes.length <= 4) out.set(e.bytes, p + 8);
        else { dv.setUint32(p + 8, data); out.set(e.bytes, data); data += e.bytes.length + (e.bytes.length & 1); }
      });
      dv.setUint32(at + 2 + 12 * d.length, 0);
    };
    write(ifd0, 8); write(exif, oExif); write(gps, oGps);
    return out;
  }
  /** A stored photo as a JPEG to hand out: with EXIF (date taken, GPS, name). Resolves a Blob, or null if missing. */
  function exportBlob(ref, meta) {
    return blob(ref.id).then(function (b) {
      if (!b) return null;
      return readBuf(b).then(function (buf) {
        var src = new Uint8Array(buf);
        if (src[0] !== 0xFF || src[1] !== 0xD8) return b;
        var tiff = exifBlock({ t: ref.t || (meta && meta.t), lat: ref.lat != null ? ref.lat : meta && meta.lat, lon: ref.lon != null ? ref.lon : meta && meta.lon, ele: meta && meta.ele, title: meta && meta.title });
        var len = 2 + 6 + tiff.length, seg = new Uint8Array(4 + 6 + tiff.length);
        seg.set([0xFF, 0xE1, len >> 8, len & 255, 0x45, 0x78, 0x69, 0x66, 0, 0]); seg.set(tiff, 10);
        // drop any EXIF already there, keep everything else
        var parts = [src.subarray(0, 2), seg], o = 2;
        while (o + 4 <= src.length && src[o] === 0xFF && src[o + 1] >= 0xE0 && src[o + 1] <= 0xEF) {
          var l = (src[o + 2] << 8) | src[o + 3];
          if (!(src[o + 1] === 0xE1 && src[o + 4] === 0x45 && src[o + 5] === 0x78)) parts.push(src.subarray(o, o + 2 + l));
          o += 2 + l;
        }
        parts.push(src.subarray(o));
        return new Blob(parts, { type: 'image/jpeg' });
      });
    });
  }

  /** Thumbnail strip. opts: { onAdd, onChange(refs), meta } — onChange makes photos removable in the viewer; meta
      ({ name, lat, lon, note }) names and tags photos saved from the viewer. */
  function strip(box, refs, opts) {
    opts = opts || {};
    refs = refs || [];
    box.classList.add('ph-strip');
    box.innerHTML = refs.map(function (r, i) { return '<button class="ph-th" data-i="' + i + '" aria-label="Photo ' + (i + 1) + '"><span class="ph-load"></span></button>'; }).join('') +
      (opts.onAdd ? '<button class="ph-add" data-add="1"><svg><use xlink:href="#i-camera"/></svg><span>' + (refs.length ? 'Add' : 'Add photo') + '</span></button>' : '');
    refs.forEach(function (r, i) {
      thumb(r.id, 240).then(function (u) {
        var b = box.querySelector('[data-i="' + i + '"]'); if (!b) return;
        b.innerHTML = u ? '<img src="' + u + '" alt="">' : '<span class="ph-miss" title="Not on this device yet">⌛</span>';
      });
    });
    box.onclick = function (e) {
      var t = e.target.closest('[data-i]'), a = e.target.closest('[data-add]');
      if (a && opts.onAdd) { opts.onAdd(); return; }
      if (t) view(refs, +t.getAttribute('data-i'), opts.onChange ? function (left) { opts.onChange(left); } : null, opts.meta);
    };
  }

  /** Full-screen viewer with swipe/arrows, Share (save to Photos or Files) and Remove. */
  function view(refs, start, onChange, meta) {
    var i = start, box = $('photo-view');
    var show = function () {
      var r = refs[i];
      $('pv-img').removeAttribute('src');
      url(r.id).then(function (u) { if (refs[i] === r) { if (u) $('pv-img').src = u; else $('pv-img').alt = 'This photo has not reached this device yet.'; } });
      $('pv-cap').textContent = (refs.length > 1 ? (i + 1) + ' of ' + refs.length + ' · ' : '') + GC.fmtTime(r.t) + (r.lat != null ? ' · ' + r.lat.toFixed(5) + ', ' + r.lon.toFixed(5) : '');
      $('pv-prev').hidden = $('pv-next').hidden = refs.length < 2;
      $('pv-del').hidden = !onChange;
    };
    var go = function (d) { i = (i + d + refs.length) % refs.length; show(); };
    var close = function () { box.hidden = true; document.removeEventListener('keydown', key); };
    var key = function (e) { if (e.key === 'Escape') close(); else if (e.key === 'ArrowLeft') go(-1); else if (e.key === 'ArrowRight') go(1); };
    $('pv-prev').onclick = function () { go(-1); }; $('pv-next').onclick = function () { go(1); };
    $('pv-close').onclick = close;
    $('pv-share').onclick = function () {
      var r = refs[i], name = meta && meta.name ? fileName(meta.name, i, refs.length) : 'GeoCanvas_' + new Date(r.t).toISOString().slice(0, 10) + '_' + r.id + '.jpg';
      exportBlob(r, meta && { lat: meta.lat, lon: meta.lon, title: meta.name + (meta.note ? ' - ' + meta.note : '') }).then(function (b) { if (b) GC.saveBlob(b, name); });
    };
    $('pv-del').onclick = function () {
      GC.confirm('Remove this photo?', 'It is removed from this point. Undo is available for drawn markers.', 'Remove', true).then(function (ok) {
        if (!ok) return;
        refs = refs.slice(0, i).concat(refs.slice(i + 1));
        onChange(refs);
        if (!refs.length) { close(); return; }
        i = Math.min(i, refs.length - 1); show();
      });
    };
    var x0 = null;
    box.ontouchstart = function (e) { x0 = e.touches.length === 1 ? e.touches[0].clientX : null; };
    box.ontouchend = function (e) { if (x0 == null) return; var dx = e.changedTouches[0].clientX - x0; if (Math.abs(dx) > 50 && refs.length > 1) go(dx < 0 ? 1 : -1); x0 = null; };
    document.addEventListener('keydown', key);
    box.hidden = false; show();
  }

  /** Every photo id referenced in a project (markers, waypoints, imported features). */
  function refsIn(layers) {
    var ids = {};
    var add = function (list) { (list || []).forEach(function (r) { if (r && r.id) ids[r.id] = r; }); };
    layers.forEach(function (l) {
      if (l.kind === 'drawing') (l.items || []).forEach(function (el) { add(el.photos); });
      else if (l.kind === 'waypoints') {
        (l.waypoints || []).forEach(function (w) {
          add(w.photos);
          (w.adds || []).forEach(function (e) { add(e.ph); }); // a dilapidation addendum's photos
          ['insp', 'pre', 'post'].forEach(function (s) { // inspection answers' photos (js/inspect.js); a dilapidation asset's pre-con and close-out (js/dilap.js)
            var x = w[s]; if (x) { Object.keys(x.p || {}).forEach(function (k) { add(x.p[k]); }); (x.items || []).forEach(function (it) { add(it.ref); }); }
          });
        });
        (l.forms || []).forEach(function (f) { (f.items || []).forEach(function (it) { add(it.ref); }); }); // forms' reference photos
      }
      else if ((l.kind === 'vector' || l.stubOf === 'vector') && l.featPhotos) Object.keys(l.featPhotos).forEach(function (k) { add(l.featPhotos[k]); });
      else if (l.kind === 'permits') (l.permits || []).forEach(function (p) { (p.log || []).forEach(function (e) { add(e.photos); }); add(p.docs); }); // a permit's attached documents (doc: true) sync and back up like photos
    });
    return ids;
  }

  /** Takes photos with the in-app camera, an earlier photo faded over the live view so the same shot can be lined up
      (a dilapidation close-out: the pre-con photo of the same slot), with the compass bearing now against the earlier
      photo's. opt: { ghosts: [photo refs], title }. Falls back to the device camera when the in-app one is not available.
      Resolves the new photo refs (stamped like any camera photo: fingerprint, position, bearing, who). */
  function matched(opt) {
    opt = opt || {};
    var md = navigator.mediaDevices;
    if (!md || !md.getUserMedia) return pick({ camera: true });
    if (GC.gps) { GC.gps.start(); if (GC.gps.compass) GC.gps.compass(); }
    return md.getUserMedia({ video: { facingMode: { ideal: 'environment' }, width: { ideal: 3840 }, height: { ideal: 2160 } }, audio: false }).then(function (stream) {
      return new Promise(function (res) {
        var ghosts = (opt.ghosts || []).filter(Boolean), gi = 0, took = [], timer = null, busy = false;
        var ov = document.createElement('div'); ov.className = 'mcam';
        ov.innerHTML = '<div class="mcam-view"><video playsinline muted autoplay></video><img class="mcam-ghost" alt="" hidden></div>' +
          '<div class="mcam-top"><b>' + GC.esc(opt.title || 'Photo') + '</b><span class="mcam-brg"></span></div>' +
          '<div class="mcam-bar">' + (ghosts.length ? '<label class="mcam-fade">Pre-con photo<input type="range" min="0" max="90" value="45"></label>' + (ghosts.length > 1 ? '<button class="btn" data-a="next"></button>' : '') : '') +
          '<span class="spacer"></span><span class="mcam-n"></span><button class="mcam-shot" data-a="shot" aria-label="Take the photo"></button><button class="btn primary" data-a="done">Done</button></div>';
        document.body.appendChild(ov);
        var q = function (s2) { return ov.querySelector(s2); }, video = q('video'), ghost = q('.mcam-ghost');
        video.srcObject = stream; var pl = video.play(); if (pl && pl.catch) pl.catch(function () {});
        var showGhost = function () {
          if (!ghosts.length) return;
          var g = ghosts[gi]; url(g.id).then(function (u) { if (u) { ghost.src = u; ghost.hidden = false; } });
          if (q('[data-a=next]')) q('[data-a=next]').textContent = 'Pre-con photo ' + (gi + 1) + ' of ' + ghosts.length + ' ›';
        };
        if (q('.mcam-fade input')) { var fade = function () { ghost.style.opacity = q('.mcam-fade input').value / 100; }; q('.mcam-fade input').oninput = fade; fade(); }
        if (q('[data-a=next]')) q('[data-a=next]').onclick = function () { gi = (gi + 1) % ghosts.length; showGhost(); };
        showGhost();
        var brg = function () {
          var h = GC.gps && GC.gps.heading ? GC.gps.heading() : null, g = ghosts[gi], el = q('.mcam-brg'), t = '';
          if (h != null && isFinite(h)) t = 'Facing ' + Math.round(h) + '°';
          if (g && g.brg != null) {
            t += (t ? ' · ' : '') + 'pre-con ' + g.brg + '°';
            if (h != null && isFinite(h)) { var d = Math.round(((h - g.brg) % 360 + 540) % 360 - 180); t += Math.abs(d) <= 8 ? ' ✓' : ' (turn ' + (d > 0 ? 'left ' : 'right ') + Math.abs(d) + '°)'; el.classList.toggle('ok', Math.abs(d) <= 8); }
          }
          el.textContent = t;
        };
        brg(); timer = setInterval(brg, 300);
        var finish = function () { if (busy) { setTimeout(finish, 150); return; } /* the last photo is still being saved */ clearInterval(timer); stream.getTracks().forEach(function (t) { t.stop(); }); if (ov.parentNode) ov.parentNode.removeChild(ov); res(took); };
        q('[data-a=done]').onclick = finish;
        q('[data-a=shot]').onclick = function () {
          if (busy || !video.videoWidth) return; busy = true;
          var cv = document.createElement('canvas'); cv.width = video.videoWidth; cv.height = video.videoHeight; cv.getContext('2d').drawImage(video, 0, 0);
          ov.classList.add('flash'); setTimeout(function () { ov.classList.remove('flash'); }, 180);
          cv.toBlob(function (b) {
            if (!b) { busy = false; return; }
            var f = new File([b], 'IMG_' + Date.now() + '.jpg', { type: 'image/jpeg', lastModified: Date.now() });
            ingest([f], { src: 'cam' }).then(function (refs) { took = took.concat(refs); q('.mcam-n').textContent = took.length + ' taken'; busy = false; }, function (e) { busy = false; GC.toast(e.message, 'err'); });
          }, 'image/jpeg', 0.95);
        };
      });
    }, function () {
      // no camera access (refused, or in use): the device camera instead, opened from a tap (iOS opens it only from one)
      return new Promise(function (res) {
        var ov = document.createElement('div'); ov.className = 'mcam mcam-off';
        ov.innerHTML = '<div class="mcam-msg"><p>The camera with the pre-con photo over the view is not available (camera access refused, or in use by another app).</p>' +
          '<div class="actions"><button class="btn" data-a="no">Cancel</button><button class="btn primary" data-a="cam">Use the device camera</button></div></div>';
        document.body.appendChild(ov);
        var done = function (refs) { if (ov.parentNode) ov.parentNode.removeChild(ov); res(refs || []); };
        ov.querySelector('[data-a=no]').onclick = function () { done([]); };
        ov.querySelector('[data-a=cam]').onclick = function () { pick({ camera: true }).then(done, function () { done([]); }); };
      });
    });
  }

  GC.photos = { matched: matched, pick: pick, ingest: ingest, sha256: sha256, verify: verify, strip: strip, view: view, url: url, thumb: thumb, blob: blob, file: file, refsIn: refsIn, exif: exif, fileName: fileName, exportBlob: exportBlob };
})(window);
