/* GeoCanvas web — the team shelf (team workspace only).
   Drawings, actions (waypoints and photos), GPS tracks and permits are always shared and on for everyone. Reference
   layers (KML/KMZ, shapefiles and other GIS files, CAD drawings, plans, GeoTIFFs, GeoPDFs, online maps and My maps
   references) go on the team shelf: the survey manager (owner or admin) adds them (js/app.js GC.layerAdmin) and removes them (or mark a few "on for everyone").
   Every device lists every layer of the workspace, in the same order and folders: one new to a device starts on or off
   as whoever added it had it, and its data downloads in the background when it is on (when switched on, when off).
   Showing, hiding and opacity are then each person's own, on each of their devices (js/cloud.js keeps them out of the
   sync). A layer whose data is not on this device is a "stub" with dl set (js/cloud.js): its details without its data.
   Outside the team workspace the bar above the layer list says where the team's layers are. */
(function (global) {
  'use strict';
  var GC = global.GC, $ = GC.$, esc = GC.esc;

  function ws() { return !!(GC.project && GC.workspace && GC.workspace.isWs(GC.project)); }
  function kindOf(l) { return l.kind === 'stub' ? l.stubOf : l.kind; }
  function isShelf(l) { return ws() && !!(GC.cloud && GC.cloud.SHELF[kindOf(l)]); }
  /** Owner and admins manage the shelf. Devices that joined with a team code before accounts have no role: all equal. */
  function admin() { var t = GC.cloud && GC.cloud.team(); return !t || !t.role || t.role === 'owner' || t.role === 'admin'; }
  /** Not yet in the team cloud: whoever added it can still take it off. */
  function fresh(l) { var c = GC.project && GC.project.cloud; return !(c && c.layers && c.layers[l.id]); }
  function canRemove(l) { return !isShelf(l) || admin() || fresh(l); }
  function shelf() { return ws() ? GC.project.layers.filter(isShelf) : []; }

  // ---------- switching on and off (this device only) ----------
  function redraw(l) { GC.destroyView(l.id); GC.renderLayer(l); GC.applyLayerState(); GC.refreshLayers(); }
  /** Puts a shelf layer on this device's map (downloading it the first time). */
  function show(l) {
    var p = GC.project;
    if (l.kind !== 'stub') { l.visible = true; l.picked = true; GC.applyLayerState(); GC.markDirty(l.id); GC.refreshLayers(); return Promise.resolve(l); }
    if (navigator.onLine === false && l.stubGeo) { GC.toast('“' + l.name + '” is in the team cloud: it needs the internet the first time.', 'warn'); return Promise.resolve(null); }
    GC.busy('Loading “' + l.name + '”…');
    return GC.cloud.shelfLoad(p, l).then(function () {
      GC.busy(null);
      if (GC.project !== p || l.kind === 'stub') return null;
      l.visible = true; l.picked = true;
      redraw(l); GC.markDirty(l.id);
      return l;
    }, function (e) { GC.busy(null); GC.toast('Could not load “' + l.name + '”: ' + e.message, 'err'); return null; });
  }
  function hide(l) { l.visible = false; l.picked = true; GC.applyLayerState(); GC.markDirty(l.id); GC.refreshLayers(); }
  /** Back on the shelf on this device: frees its space (it stays in the team cloud). */
  function unload(l) {
    var p = GC.project;
    return GC.saveNow().then(function () { return GC.cloud.run(true); }).then(function () { return GC.cloud.shelfUnload(p, l); }).then(function (ok) {
      if (!ok) { GC.toast('“' + l.name + '” is not in the team cloud as it is here yet, so it stays on this device. Try again when it has synced.', 'warn', 7000); return false; }
      l.picked = true;
      if (GC.project === p) { redraw(l); }
      GC.toast('“' + l.name + '” is back on the team shelf: switch it on again when you need it.');
      return true;
    }, function (e) { GC.toast(e.message, 'err'); return false; });
  }
  function setDefault(l, on) {
    if (!admin()) return;
    if (on) l.shelfOn = true; else delete l.shelfOn;
    GC.markDirty(l.id); GC.refreshLayers(true);
    GC.toast(on ? '★ “' + l.name + '” now comes on at start for everyone in the team (they can still switch it off).' : '“' + l.name + '” is now off at start: people switch it on when they need it.');
  }
  function remove(l) {
    if (!canRemove(l)) return Promise.resolve(false);
    return GC.confirm('Remove “' + l.name + '” from the team?', 'It goes off the team shelf for everyone in the team. It cannot be undone.', 'Remove', true).then(function (ok) {
      if (ok) { GC.removeLayer(l.id); GC.toast('“' + l.name + '” removed from the team shelf.'); }
      return ok;
    });
  }

  // ---------- the bar above the layer list, and the shelf ----------
  function paint() {
    var list = $('layer-list'); if (!list) return;
    var bar = $('shelf-bar');
    if (!bar) {
      bar = document.createElement('button'); bar.id = 'shelf-bar'; bar.className = 'shelf-bar'; bar.type = 'button';
      list.parentNode.insertBefore(bar, list);
    }
    var all = shelf();
    if (!ws()) { // a private job or an older project: the team's layers are in the team workspace
      var c = GC.cloud, t = c && c.on() && c.team(), wsOn = !!(t && GC.workspace && GC.workspace.id());
      bar.hidden = false; bar.className = 'shelf-bar ws-go';
      bar.innerHTML = '<span class="sh-ic">' + GC.icon('layers') + '</span><span class="sh-t"><b>' + (wsOn ? esc(t.name || 'Team') + ' workspace' : c && c.on() ? 'Not in a team yet' : 'Not signed in') + '</b><small>' +
        (wsOn ? (GC.project.job ? 'This is a private job: ' : 'This is an older project: ') + 'the team’s layers and permits are in the team workspace' : 'Tap to ' + (c && c.on() ? 'join your team' : 'sign in') + ' and see the team’s layers and permits') +
        '</small></span><span class="sh-go">' + (wsOn ? 'Open team workspace ›' : 'Team & cloud ›') + '</span>';
      bar.onclick = function () { if (wsOn) GC.workspace.openTeam(); else if (c) c.openTeam(); };
      return;
    }
    if (!admin()) { bar.hidden = true; return; } // a member: the layer list itself is the team's library (its folders); the shelf is the manager's
    bar.hidden = false; bar.className = 'shelf-bar'; bar.onclick = function () { open(); };
    var on = all.filter(function (l) { return l.visible; }).length;
    bar.innerHTML = '<span class="sh-ic">' + GC.icon('layers') + '</span><span class="sh-t"><b>Team shelf</b><small>' +
      (all.length ? all.length + ' reference layer' + (all.length === 1 ? '' : 's') + ' · ' + on + ' on your map' : 'CAD, KMZ, shapefiles, plans: add them and switch on what you need') +
      '</small></span><span class="sh-go">Open ›</span>';
  }
  function stateOf(l) {
    if (l.kind === 'stub') return l.stubGeo ? '☁ in the team cloud' : 'off';
    return l.visible ? 'on your map' : 'on this device, hidden';
  }
  function row(l) {
    var on = l.kind !== 'stub' && l.visible, boss = admin();
    var canFree = l.kind !== 'stub' && /^(vector|raster|cad)$/.test(l.kind) && !fresh(l);
    return '<div class="item sh-row' + (on ? ' on' : '') + '" data-id="' + esc(l.id) + '">' +
      '<label class="sh-sw"><input type="checkbox" data-a="sw"' + (on ? ' checked' : '') + '><span></span></label>' +
      '<div class="grow"><b>' + esc(l.name) + '</b><small>' + esc(GC.kindLabel(l) || '') + ' · ' + esc(stateOf(l)) + (l.shelfOn ? ' · ★ on for everyone' : '') + '</small></div>' +
      (canFree ? '<button class="link" data-a="free" title="Remove the download from this device (it stays on the shelf)">Free space</button>' : '') +
      (boss ? '<button class="ib sh-star' + (l.shelfOn ? ' on' : '') + '" data-a="def" title="' + (l.shelfOn ? 'On for everyone: tap so it no longer comes on by itself' : 'Make it come on for everyone') + '">★</button>' : '') +
      (canRemove(l) ? '<button class="ib danger" data-a="rm" title="Remove from the team">' + GC.icon('trash') + '</button>' : '') +
      '</div>';
  }
  function open() {
    if (!ws()) return;
    var html = '<h2>Team shelf</h2><p class="sub">The team’s reference layers, added by the survey manager (the owner or an admin): CAD, KMZ/KML, shapefiles, plans, GeoPDFs and online maps. ' +
      'Every one is in everyone’s layer list; its data downloads on your device when it is switched on, and your switches only change your own map.' + (admin() ? ' As an admin you can make a layer come on for everyone (★) or remove it.' : ' Admins can make a layer come on for everyone, or remove it.') + '</p>' +
      '<input type="search" id="sh-q" placeholder="Find a layer" autocomplete="off"' + (shelf().length > 8 ? '' : ' hidden') + '>' +
      '<div class="list sh-list" id="sh-list"></div>' +
      '<p class="hint">Drawings, actions, GPS tracks and permits are always shared and on for everyone; hiding one (the eye in Layers) only changes your map.</p>' +
      '<div class="actions">' + (GC.layerAdmin() ? '<button class="btn" data-a="add">Add a file…</button>' : '') + '<span class="spacer"></span><button class="btn primary" data-a="done">Done</button></div>';
    GC.modal(html, function (el, close) {
      var q = function (s) { return el.querySelector(s); };
      var render = function () {
        var f = (q('#sh-q').value || '').toLowerCase(), heads = {}, out = '';
        shelf().slice().reverse().forEach(function (l) {
          if (f && (l.name + ' ' + (l.folder || '')).toLowerCase().indexOf(f) < 0) return;
          if (l.folder && !heads[l.folder]) { heads[l.folder] = 1; out += '<div class="sh-fold">' + esc(l.folder) + '</div>'; }
          out += row(l);
        });
        q('#sh-list').innerHTML = out || '<p class="hint">' + (f ? 'No layer matches.' : 'The shelf is empty. Import a file (KMZ, DXF, shapefile, GeoPDF…) and it goes on the shelf for the team.') + '</p>';
      };
      render();
      q('#sh-q').oninput = render;
      q('#sh-list').onclick = function (e) {
        var b = e.target.closest('[data-a]'), r = e.target.closest('.sh-row'); if (!b || !r) return;
        var l = GC.layerById(r.getAttribute('data-id')), a = b.getAttribute('data-a'); if (!l) return;
        if (a === 'sw') { (b.checked ? show(l) : Promise.resolve(hide(l))).then(render); return; }
        e.preventDefault();
        if (a === 'def') { setDefault(l, !l.shelfOn); if (l.shelfOn && (l.kind === 'stub' || !l.visible)) show(l).then(render); else render(); }
        else if (a === 'free') unload(l).then(render);
        else if (a === 'rm') remove(l).then(function () { open(); }); // (the question replaced this dialog)
      };
      if (q('[data-a=add]')) q('[data-a=add]').onclick = function () { close(); $('btn-import').click(); };
      q('[data-a=done]').onclick = close;
    });
  }

  // ---------- in layer options ----------
  function optionsHtml(l) {
    if (!ws()) return '';
    if (!isShelf(l)) return '<p class="hint">Shared with everyone in the team. Hiding it, and its opacity, only change your own map.</p>';
    var canFree = /^(vector|raster|cad)$/.test(l.kind) && !fresh(l);
    return '<div class="shelf-opt"><b>Team shelf</b>' +
      (admin() ? '<label class="opt"><input type="checkbox" id="lo-shon"' + (l.shelfOn ? ' checked' : '') + '> ★ On at start for everyone (on every device, phones included, when the app opens; they can still switch it off)</label>' : (l.shelfOn ? '<p class="hint">★ On at start for everyone (set by the survey manager).</p>' : '<p class="hint">Off at start: switch it on when you need it.</p>')) +
      '<p class="hint">Showing, hiding and opacity are your own: nobody else’s map changes.' + (canRemove(l) ? '' : ' Only team admins can remove or replace it.') + '</p>' +
      (canFree ? '<button class="btn" data-a="shfree">Remove from this device</button>' : '') + '</div>';
  }
  function bindOptions(l, el, close) {
    var c = el.querySelector('#lo-shon'); if (c) c.onchange = function () { setDefault(l, c.checked); };
    var f = el.querySelector('[data-a=shfree]'); if (f) f.onclick = function () { close(); unload(l); };
  }

  GC.shelf = { isShelf: isShelf, admin: admin, canRemove: canRemove, list: shelf, open: open, show: show, hide: hide, unload: unload, setDefault: setDefault, remove: remove, paint: paint, optionsHtml: optionsHtml, bindOptions: bindOptions };
  if (GC.project) GC.refreshLayers();
})(window);
