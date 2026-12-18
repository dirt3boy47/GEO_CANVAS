/* GeoCanvas — the layer library explorer (Project tab › Layer library…): the survey manager's file explorer for the
   team's layers. Folders and sub-folders on the left; the open folder's sub-folders and layers on the right. Drag a
   layer (or several ticked ones) or a folder onto a folder to move it; drop files from the computer onto a folder to add
   them there; ★ puts a layer on at start for everyone (phones open with only those on). Folders are the l.folder paths
   of js/app.js (GC.setFolder, GC.moveFolder); a new folder stays here until a layer goes in it. */
(function (global) {
  'use strict';
  var GC = global.GC;
  function esc(s) { return GC.esc(s); }
  function clean(s) { return String(s || '').split('/').map(function (x) { return x.trim(); }).filter(Boolean).join('/'); }
  function parentOf(fo) { var i = fo.lastIndexOf('/'); return i < 0 ? '' : fo.slice(0, i); }
  function leaf(fo) { return fo ? fo.slice(fo.lastIndexOf('/') + 1) : 'Top level'; }
  function under(x, fo) { return !!x && (x === fo || x.indexOf(fo + '/') === 0); }
  function label(fo) { return fo ? GC.folderLabel(fo) : 'Top level (no folder)'; }
  function listed(l) { return !(l.kind === 'stub' && !l.dl); }
  function ws() { return !!(GC.workspace && GC.workspace.isWs(GC.project)); }
  function realKind(l) { return l.kind === 'stub' ? l.stubOf : l.kind; }
  function canStar(l) { return ws() && GC.cloud && GC.cloud.SHELF[realKind(l)] && GC.shelf; }

  var extra = []; // folders made here that have no layer yet
  function folders() {
    var fs = GC.layerFolders().slice();
    extra = extra.filter(function (f) { return fs.indexOf(f) < 0; });
    extra.forEach(function (f) { var s = f.split('/'); s.forEach(function (x, i) { var p = s.slice(0, i + 1).join('/'); if (fs.indexOf(p) < 0) fs.push(p); }); });
    return fs;
  }
  function kids(fo, fs) { return fs.filter(function (x) { return parentOf(x) === fo; }).sort(function (a, b) { return leaf(a).localeCompare(leaf(b)); }); }
  function layersIn(fo) { return GC.project.layers.slice().reverse().filter(function (l) { return listed(l) && (l.folder || '') === fo; }); }
  function countIn(fo) { return GC.project.layers.filter(function (l) { return listed(l) && (fo ? under(l.folder, fo) : true); }).length; }
  function size(l) {
    if (l.kind === 'stub') return 'in the team cloud';
    var n = l.geojson && l.geojson.features ? l.geojson.features.length : l.items ? l.items.length : null;
    if (n != null) return n + (n === 1 ? ' feature' : ' features');
    var s = typeof l.dataURL === 'string' ? l.dataURL.length * 0.75 : 0;
    return s ? (s > 1048576 ? (s / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(s / 1024)) + ' KB') : '';
  }

  function open(start) {
    if (!GC.needLayerAdmin()) return;
    var cur = typeof start === 'string' ? start : '', ticked = {};
    GC.modal('<h2>Layer library</h2><p class="sub">Drag layers and folders onto a folder to move them' + ('ontouchstart' in window ? ' (by the ⠿ handle)' : '') + '. Drop files from your computer onto a folder to add them there.' + (ws() ? ' ★ = on at start for everyone (phones open with only these on).' : '') + '</p>' +
      '<div class="lx"><div class="lx-tree" id="lx-tree"></div><div class="lx-pane"><div class="lx-head" id="lx-head"></div><div class="lx-items" id="lx-items"></div></div></div>' +
      '<input type="file" id="lx-file" multiple hidden>' +
      '<div class="actions"><span class="lx-sel" id="lx-sel"></span><button class="btn primary" data-a="done">Done</button></div>',
    function (el, close) {
      el.classList.add('wide', 'lx-modal');
      var q = function (s) { return el.querySelector(s); };
      function render() {
        var fs = folders();
        if (cur && fs.indexOf(cur) < 0) cur = parentOf(cur) && fs.indexOf(parentOf(cur)) >= 0 ? parentOf(cur) : '';
        var tree = '<div class="lx-f' + (cur === '' ? ' on' : '') + '" data-drop="" data-go="">' + GC.icon('layers') + '<span class="grow">Top level</span><small>' + countIn('') + '</small></div>';
        (function walk(fo, d) { kids(fo, fs).forEach(function (f) { tree += '<div class="lx-f' + (cur === f ? ' on' : '') + '" data-drop="' + esc(f) + '" data-go="' + esc(f) + '" data-fold="' + esc(f) + '" style="--fd:' + d + '"><span class="lx-grip" title="Drag to move">⠿</span>' + GC.icon(cur === f || under(cur, f) ? 'folder-open' : 'folder') + '<span class="grow">' + esc(leaf(f)) + '</span><small>' + countIn(f) + '</small></div>'; walk(f, d + 1); }); })('', 1);
        q('#lx-tree').innerHTML = tree;
        q('#lx-head').innerHTML = '<div class="lx-path">' + (cur ? '<button class="lx-up" data-go="' + esc(parentOf(cur)) + '" data-drop="' + esc(parentOf(cur)) + '" title="Up a level">↰</button>' : '') + '<b>' + esc(label(cur)) + '</b></div>' +
          '<div class="row-btns"><button class="btn" data-a="nf">' + (cur ? 'New sub-folder' : 'New folder') + '</button>' + (cur ? '<button class="btn" data-a="ren">Rename</button>' : '') + '<button class="btn" data-a="add">Add files here…</button></div>';
        var subs = kids(cur, fs), ls = layersIn(cur), h = '';
        subs.forEach(function (f) { h += '<div class="lx-row lx-sub" data-drop="' + esc(f) + '" data-go="' + esc(f) + '" data-fold="' + esc(f) + '"><span class="lx-grip" title="Drag to move">⠿</span>' + GC.icon('folder') + '<div class="grow"><b>' + esc(leaf(f)) + '</b><small>Folder · ' + countIn(f) + (countIn(f) === 1 ? ' layer' : ' layers') + '</small></div></div>'; });
        ls.forEach(function (l) {
          h += '<div class="lx-row lx-layer' + (ticked[l.id] ? ' ticked' : '') + '" data-id="' + l.id + '"><span class="lx-grip" title="Drag to move">⠿</span><input type="checkbox" data-tick="' + l.id + '"' + (ticked[l.id] ? ' checked' : '') + ' aria-label="Tick">' +
            '<div class="grow"><b>' + esc(l.name) + '</b><small>' + esc([GC.kindLabel(l), size(l)].filter(Boolean).join(' · ')) + '</small></div>' +
            (canStar(l) ? '<button class="lx-star' + (l.shelfOn ? ' on' : '') + '" data-star="' + l.id + '" title="' + (l.shelfOn ? 'On at start for everyone: tap to make it off at start' : 'Off at start: tap to put it on at start for everyone') + '">' + (l.shelfOn ? '★' : '☆') + '</button>' : '') + '</div>';
        });
        if (!subs.length && !ls.length) h = '<p class="hint lx-empty">' + (cur ? 'This folder is empty. Drag layers here, or Add files here…' : 'No layers yet. Add files here…') + '</p>';
        q('#lx-items').innerHTML = h;
        var n = Object.keys(ticked).filter(function (id) { return GC.layerById(id); }).length;
        q('#lx-sel').innerHTML = n ? n + ' ticked · <button class="linkbtn" data-a="mv">Move to…</button> · <button class="linkbtn" data-a="untick">Clear</button>' : '';
      }
      function moveLayers(ls, to) {
        ls = ls.filter(function (l) { return (l.folder || '') !== to; }); if (!ls.length) return;
        GC.setFolder(ls, to); extra = extra.filter(function (f) { return f !== to; });
        GC.toast((ls.length === 1 ? '“' + ls[0].name + '”' : ls.length + ' layers') + ' → ' + label(to) + '.');
      }
      function moveFolder(from, to) {
        if (under(to, from)) { GC.toast('A folder cannot go inside itself.', 'warn'); return; }
        var dest = to ? to + '/' + leaf(from) : leaf(from); if (dest === from) return;
        if (folders().indexOf(dest) >= 0) { GC.toast('There is already a folder “' + label(dest) + '”.', 'warn'); return; }
        extra = extra.map(function (f) { return under(f, from) ? dest + f.slice(from.length) : f; });
        GC.moveFolder(from, dest);
        if (under(cur, from)) cur = dest + cur.slice(from.length);
        GC.toast('“' + leaf(from) + '” → ' + label(to) + '.');
      }
      function addFiles(files, to) {
        if (!files.length) return;
        close();
        Promise.resolve(GC.importFiles(files, { folder: to })).then(function () { open(to); }, function () { open(to); });
      }
      el.addEventListener('click', function (e) {
        var t = e.target, a = t.closest('[data-a]'), s = t.closest('[data-star]'), tk = t.closest('[data-tick]');
        if (skipClick) { skipClick = false; return; } // the click that ends a drag
        if (tk) { var id = tk.getAttribute('data-tick'); if (tk.checked) ticked[id] = 1; else delete ticked[id]; render(); return; }
        if (s) { var l = GC.layerById(s.getAttribute('data-star')); if (l) { GC.shelf.setDefault(l, !l.shelfOn); render(); } return; }
        if (a) {
          var k = a.getAttribute('data-a');
          if (k === 'done') close();
          else if (k === 'add') { q('#lx-file').value = ''; q('#lx-file').click(); }
          else if (k === 'untick') { ticked = {}; render(); }
          else if (k === 'mv') {
            var fs = folders();
            GC.modal('<h2>Move ' + Object.keys(ticked).length + ' layers</h2><label class="field">To<select id="lx-to"><option value="">Top level (no folder)</option>' + fs.map(function (f) { return '<option value="' + esc(f) + '">' + esc(GC.folderLabel(f)) + '</option>'; }).join('') + '</select></label><div class="actions"><button class="btn" data-b="no">Cancel</button><button class="btn primary" data-b="go">Move</button></div>', function (m, c2) {
              m.querySelector('#lx-to').value = cur;
              m.querySelector('[data-b=no]').onclick = function () { c2(); open(cur); };
              m.querySelector('[data-b=go]').onclick = function () { var to = m.querySelector('#lx-to').value, ls = Object.keys(ticked).map(GC.layerById).filter(Boolean); c2(); moveLayers(ls, to); open(to); };
            });
          } else if (k === 'nf' || k === 'ren') {
            var ren = k === 'ren';
            GC.prompt(ren ? 'Rename “' + leaf(cur) + '”' : cur ? 'New folder in “' + leaf(cur) + '”' : 'New folder', ren ? leaf(cur) : '', 'e.g. DESIGN CD', ren ? 'Rename' : 'Make').then(function (name) {
              name = clean(String(name || '').replace(/\//g, '-'));
              if (!name) { open(cur); return; }
              var path = ren ? (parentOf(cur) ? parentOf(cur) + '/' : '') + name : (cur ? cur + '/' : '') + name;
              if (folders().indexOf(path) >= 0 && path !== cur) { GC.toast('There is already a folder “' + label(path) + '”.', 'warn'); open(cur); return; }
              if (ren) { extra = extra.map(function (f) { return under(f, cur) ? path + f.slice(cur.length) : f; }); if (GC.project.layers.some(function (l) { return under(l.folder, cur); })) GC.moveFolder(cur, path); open(path); }
              else { extra.push(path); GC.setOpen('fold:' + path, true); open(path); }
            });
          }
          return;
        }
        var g = t.closest('[data-go]'); if (g && !t.closest('.lx-grip')) { cur = g.getAttribute('data-go'); render(); }
      });
      q('#lx-file').onchange = function () { addFiles(Array.prototype.slice.call(q('#lx-file').files), cur); };

      // ----- drag and drop inside the explorer (pointer events: mouse, pen and touch) -----
      var drag = null, skipClick = false;
      function dropAt(x, y) { var e = document.elementFromPoint(x, y); e = e && e.closest('[data-drop]'); return e && el.contains(e) ? e : null; }
      function mark(t) { [].forEach.call(el.querySelectorAll('.lx-over'), function (x) { if (x !== t) x.classList.remove('lx-over'); }); if (t) t.classList.add('lx-over'); }
      el.addEventListener('pointerdown', function (e) {
        skipClick = false;
        var row = e.target.closest('.lx-layer, [data-fold]'); if (!row || e.button > 0) return;
        if (e.target.closest('input, button')) return;
        if (e.pointerType !== 'mouse' && !e.target.closest('.lx-grip')) return; // touch: by the handle, so the lists still scroll
        drag = { row: row, x: e.clientX, y: e.clientY, id: e.pointerId, on: false };
      });
      el.addEventListener('pointermove', function (e) {
        if (!drag || e.pointerId !== drag.id) return;
        if (!drag.on) {
          if (Math.abs(e.clientX - drag.x) + Math.abs(e.clientY - drag.y) < 6) return;
          drag.on = true;
          var id = drag.row.getAttribute('data-id');
          drag.layers = id ? (ticked[id] ? Object.keys(ticked) : [id]).map(GC.layerById).filter(Boolean) : null;
          drag.fold = id ? null : drag.row.getAttribute('data-fold');
          drag.ghost = document.createElement('div'); drag.ghost.className = 'lx-ghost';
          drag.ghost.textContent = drag.fold ? '📁 ' + leaf(drag.fold) : drag.layers.length > 1 ? drag.layers.length + ' layers' : drag.layers[0].name;
          document.body.appendChild(drag.ghost);
          try { el.setPointerCapture(e.pointerId); } catch (x) { /* ignore */ }
        }
        e.preventDefault();
        drag.ghost.style.left = e.clientX + 12 + 'px'; drag.ghost.style.top = e.clientY + 8 + 'px';
        var t = dropAt(e.clientX, e.clientY);
        if (t && drag.fold && under(t.getAttribute('data-drop'), drag.fold)) t = null;
        mark(t);
      });
      function end(e) {
        if (!drag || e.pointerId !== drag.id) return;
        var d = drag; drag = null;
        if (!d.on) return;
        d.ghost.remove(); mark(null); skipClick = true; setTimeout(function () { skipClick = false; }, 400);
        var t = e.type === 'pointerup' ? dropAt(e.clientX, e.clientY) : null; if (!t) return;
        var to = t.getAttribute('data-drop');
        if (d.fold) moveFolder(d.fold, to); else moveLayers(d.layers, to);
        render();
      }
      el.addEventListener('pointerup', end); el.addEventListener('pointercancel', end);
      // ----- files dropped from the computer onto a folder -----
      el.addEventListener('dragover', function (e) { var t = dropAt(e.clientX, e.clientY); mark(t); e.preventDefault(); });
      el.addEventListener('dragleave', function (e) { if (!el.contains(e.relatedTarget)) mark(null); });
      el.addEventListener('drop', function (e) {
        e.preventDefault(); e.stopPropagation(); mark(null);
        var t = dropAt(e.clientX, e.clientY), to = t ? t.getAttribute('data-drop') : cur;
        addFiles(Array.prototype.slice.call((e.dataTransfer && e.dataTransfer.files) || []), to);
      });
      render();
      GC.explorer._render = render;
    }, function () { var m = document.getElementById('modal'); if (m) m.classList.remove('wide', 'lx-modal'); GC.explorer._render = null; });
  }

  GC.explorer = { open: open, _render: null };
  var b = document.getElementById('btn-lib-explorer'); if (b) b.onclick = function () { open(); };
})(window);
