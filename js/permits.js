/* GeoCanvas web — Permits drawn on the map: dig / ground disturbance, permit to work, land access, environmental and
   heritage clearance, and no-go zones.
   Life of a permit: raise (draw the area, fill the form) → approve (a team admin or the owner, their own too) → issue on
   site (checklist, photos, the receiver signs) → crew sign on, daily re-check, suspend / resume → close out (photos,
   hand-back signature). Every step is an entry in the permit's log; its status comes from the log and the clock, so two
   devices that change a permit offline merge cleanly (js/cloud.js joins the logs).
   Clash check: other open permits over the same ground and dates, lines and points of layers tagged "Underground
   services" (within a buffer), and areas of layers tagged "No-go zone" or no-go permits.
   Roles are checked in the app, from the team role the server gives this device. */
(function (global) {
  'use strict';
  var GC = global.GC, Geo = global.Geo, Ink = global.Ink, map = GC.map, $ = GC.$, esc = GC.esc;
  var DAY = 864e5, SOON = 2 * DAY, BUFFER = 5, BYDA_DAYS = 30, R2D = Math.PI / 180;

  // ---------- the kinds of permit ----------
  var TYPES = {
    // the Permit to Excavate (MSID-4-2053): its questions are in js/pte.js
    dig: { n: 'Permit to Excavate', s: 'Excavate', area: 'excavation', pre: 'PTE', d: 'Excavation or trenching, ground disturbance, fencing deeper than 150 mm, cut and cover, shafts (Permit to Excavate, MSID-4-2053).', to: 7, reval: true, pte: true,
      fields: global.PTE ? PTE.PART_A.filter(function (f) { return f.t !== 'sad'; }) : [],
      check: global.PTE ? PTE.PART_J : [] },
    ptw: { n: 'Permit to work', s: 'PTW', pre: 'PTW', d: 'High-risk work: hot work, confined space, work at height, isolations, lifting.', to: 1, reval: true,
      fields: [
        { k: 'work', n: 'Work involves', t: 'multi', o: ['Hot work', 'Confined space', 'Work at height', 'Electrical / energy isolation', 'Lifting / cranes', 'Excavation', 'Hazardous chemicals'] },
        { k: 'isolations', n: 'Isolations and lock-out points', t: 'area' },
        { k: 'gas', n: 'Gas test (O2, LEL, H2S, CO)', t: 'text', ph: 'Readings, or not needed' },
        { k: 'standby', n: 'Standby / fire watch person', t: 'text' }],
      check: ['Isolations applied, locked, tagged and tested for zero energy', 'Gas test done and within limits (or not needed)', 'Area barricaded and signed', 'Extinguisher and fire watch in place for hot work', 'Rescue plan in place for confined space or height', 'SWMS / JSA read and signed by the crew'] },
    access: { n: 'Land access', s: 'Access', pre: 'LA', d: 'Entering private or leased land: notice, landholder contact, gates and biosecurity.', to: 30,
      fields: [
        { k: 'landholder', n: 'Landholder / occupier', t: 'text' },
        { k: 'phone', n: 'Landholder phone', t: 'text' },
        { k: 'lotplan', n: 'Lot on plan', t: 'text', ph: 'e.g. 12RP123456' },
        { k: 'notice', n: 'Entry notice', t: 'select', o: ['Access agreement in place', 'Written notice given (10+ business days)', 'Verbal permission', 'Not given yet'] },
        { k: 'noticeDate', n: 'Notice / agreement date', t: 'date' },
        { k: 'gates', n: 'Gates, stock, route and biosecurity', t: 'area' }],
      check: ['Landholder contacted before entering', 'Agreed route and access track used', 'Vehicles clean: washdown / biosecurity done', 'Gates left as found; stock undisturbed'] },
    clear: { n: 'Environmental / heritage clearance', s: 'Clearance', pre: 'ENV', d: 'Vegetation, fauna, waterway or cultural heritage clearance, with a monitor when needed.', to: 30,
      fields: [
        { k: 'kind', n: 'Clearance for', t: 'select', o: ['Cultural heritage', 'Vegetation clearing', 'Fauna / spotter-catcher', 'Waterway / riparian', 'Erosion and sediment', 'Contaminated land'] },
        { k: 'ref', n: 'Approval / reference number', t: 'text' },
        { k: 'monitor', n: 'Monitor / spotter (name, group)', t: 'text', ph: 'Leave empty if not needed' }],
      check: ['Clearance boundary flagged on the ground', 'Monitor / spotter present (if required)', 'Crew briefed on the conditions and stop-work triggers', 'Chance-find procedure known: stop, protect, report'] },
    nogo: { n: 'No-go zone', s: 'No-go', pre: 'NOGO', d: 'Ground nobody may enter or disturb. Every other permit is checked against it.', to: 0,
      fields: [{ k: 'reason', n: 'Reason', t: 'select', o: ['Cultural heritage', 'Environmental / habitat', 'Underground services', 'Contamination', 'Landholder request', 'Safety exclusion', 'Other'] }],
      check: [] }
  };
  var ORDER = ['dig', 'ptw', 'access', 'clear', 'nogo'];
  var CLOSE = ['Work finished, or stopped and made safe', 'Crew signed off and all accounted for', 'Isolations removed / services handed back', 'Area left tidy: excavations backfilled or barricaded'];
  var ST = {
    raised: { n: 'Awaiting approval', c: '#fb8c00' },
    rejected: { n: 'Rejected', c: '#8d6e63', dash: true },
    approved: { n: 'Approved, to issue', c: '#1e63d6' },
    active: { n: 'Active', c: '#2e9e44' },
    soon: { n: 'Expires soon', c: '#f2a900' },
    recheck: { n: 'Re-check due', c: '#8e24aa' },
    suspended: { n: 'Suspended', c: '#d81b60' },
    expired: { n: 'Expired', c: '#e53935' },
    closed: { n: 'Closed', c: '#5c6862', dash: true, done: true },
    cancelled: { n: 'Cancelled', c: '#9e9e9e', dash: true, done: true },
    nogo: { n: 'No-go zone', c: '#c62828' }
  };
  var LIVE = { raised: 1, approved: 1, active: 1, soon: 1, recheck: 1, suspended: 1, nogo: 1 };
  var LIFE = { raise: 'raised', approve: 'approved', reject: 'rejected', issue: 'active', resume: 'active', suspend: 'suspended', close: 'closed', cancel: 'cancelled' };
  var ACT = { raise: 'Raised', edit: 'Changed', approve: 'Approved', reject: 'Rejected', issue: 'Issued', signon: 'Signed on', signoff: 'Signed off', revalidate: 'Daily re-check', extend: 'Revalidated (Part G)', transfer: 'Transferred (Part H)', attach: 'Documents attached', detach: 'Document removed', suspend: 'Suspended', resume: 'Resumed', close: 'Closed out', cancel: 'Cancelled', note: 'Note' };

  // ---------- status ----------
  function sorted(p) { return (p.log || []).slice().sort(function (a, b) { return (a.t - b.t) || (a.id < b.id ? -1 : 1); }); }
  function stage(p) {
    var s = 'raised';
    sorted(p).forEach(function (e) {
      if (s === 'closed' || s === 'cancelled') return; // final
      if (e.act === 'edit' && e.reapprove) s = 'raised';
      else if (LIFE[e.act] && e.act !== 'raise') s = LIFE[e.act]; // raising is the start: it never undoes a later step
    });
    return s;
  }
  function dayKey(t) { var d = new Date(t); return d.getFullYear() + '-' + d.getMonth() + '-' + d.getDate(); }
  function needsRecheck(p, now) { var today = dayKey(now); return !(p.log || []).some(function (e) { return (e.act === 'issue' || e.act === 'revalidate' || e.act === 'resume') && dayKey(e.t) === today; }); }
  function status(p, now) {
    now = now || Date.now();
    var s = stage(p), k = s;
    if (p.type === 'nogo') { if (s === 'approved' || s === 'active') k = p.to && now > p.to ? 'expired' : 'nogo'; }
    else if (s === 'active' || s === 'approved') {
      if (p.to && now > p.to) k = 'expired';
      else if (s === 'active' && p.revalidate && needsRecheck(p, now)) k = 'recheck';
      else if (s === 'active' && p.to && p.to - now < SOON) k = 'soon';
    }
    return { k: k, stage: s, n: ST[k].n, c: ST[k].c, dash: ST[k].dash, done: !!ST[k].done, live: !!LIVE[k] };
  }

  // ---------- people ----------
  function me() { var c = GC.settings.cloud || {}, u = c.user || {}; return { uid: u.id || u.email || c.device || 'local', name: u.name || u.email || c.device || 'This device' }; }
  function team() { return GC.cloud && GC.cloud.team ? GC.cloud.team() : null; }
  function isAdmin() { var t = team(); return !t || t.role === 'owner' || t.role === 'admin'; }
  function first(p, act) { return sorted(p).filter(function (e) { return e.act === act; })[0] || null; }
  function last(p, act) { var a = sorted(p).filter(function (e) { return e.act === act; }); return a[a.length - 1] || null; }
  function mine(p) { var r = first(p, 'raise'); return !!r && r.uid === me().uid; }
  /** Approving: a team admin or the owner (their own permits too). With no team, you approve your own. */
  function approveBlock(p) {
    var t = team();
    if (!t) return null;
    if (!isAdmin()) return 'Only a team admin or the owner can approve permits.';
    return null;
  }
  function canEdit(p) { return mine(p) || isAdmin(); }

  // ---------- where the permits live ----------
  function layers() { return GC.project ? GC.project.layers.filter(function (l) { return l.kind === 'permits'; }) : []; }
  function all() { var out = []; layers().forEach(function (l) { (l.permits || []).forEach(function (p) { out.push({ l: l, p: p }); }); }); return out; }
  function find(id) { return all().filter(function (x) { return x.p.id === id; })[0] || null; }
  function layer() {
    var l = layers().filter(function (x) { return !x.locked; })[0];
    if (!l) {
      l = { id: Ink.uid(), name: 'Permits', kind: 'permits', visible: true, opacity: 1, locked: false, permits: [], created: Date.now() };
      GC.insertLayer(l, true); GC.renderLayer(l); GC.applyLayerState(); GC.markDirty(l.id); GC.refreshLayers();
    }
    if (!l.visible) { l.visible = true; GC.applyLayerState(); GC.refreshLayers(); }
    return l;
  }
  function ev(act, o) { var u = me(); return Object.assign({ id: Ink.uid(), t: Date.now(), act: act, by: u.name, uid: u.uid }, o || {}); }
  /** Stores a changed permit (a new object, so the sync sees it) with a log entry. */
  function commit(l, p, e, changes) {
    var q = Object.assign({}, p, changes || {});
    q.log = (p.log || []).concat(e ? [e] : []); q.edited = Date.now();
    var arr = (l.permits || []).slice(), i = -1;
    arr.forEach(function (x, k) { if (x.id === p.id) i = k; });
    if (i >= 0) arr[i] = q; else arr.push(q);
    l.permits = arr;
    GC.renderLayer(l); GC.applyLayerState(); GC.markDirty(l.id, true); GC.refreshLayers(true);
    alerts(true);
    return q;
  }
  function number(type) {
    var d = new Date(), pad = function (n) { return (n < 10 ? '0' : '') + n; }, A = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789', r = '';
    for (var i = 0; i < 3; i++) r += A[Math.floor(Math.random() * A.length)]; // devices offline at once never pick the same number
    return TYPES[type].pre + '-' + String(d.getFullYear()).slice(2) + pad(d.getMonth() + 1) + pad(d.getDate()) + '-' + r;
  }

  // ---------- geometry (Web Mercator units; metres = units × k) ----------
  function ring(p) { var r = p.area && p.area.coordinates && p.area.coordinates[0]; if (!r || r.length < 3) return []; return r; }
  function mring(p) { var r = ring(p).map(function (c) { return Geo.merc(c[0], c[1]); }); if (r.length > 3 && r[0][0] === r[r.length - 1][0] && r[0][1] === r[r.length - 1][1]) r.pop(); return r; }
  function kOf(p) { var r = ring(p); return 40075016.686 * Math.cos((r.length ? r[0][1] : -27) * R2D); }
  function bbox(pts) { var b = [Infinity, Infinity, -Infinity, -Infinity]; pts.forEach(function (q) { if (q[0] < b[0]) b[0] = q[0]; if (q[1] < b[1]) b[1] = q[1]; if (q[0] > b[2]) b[2] = q[0]; if (q[1] > b[3]) b[3] = q[1]; }); return b; }
  function boxHit(a, b) { return a[0] <= b[2] && b[0] <= a[2] && a[1] <= b[3] && b[1] <= a[3]; }
  function inside(q, poly) {
    var c = false;
    for (var i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      var a = poly[i], b = poly[j];
      if ((a[1] > q[1]) !== (b[1] > q[1]) && q[0] < (b[0] - a[0]) * (q[1] - a[1]) / (b[1] - a[1]) + a[0]) c = !c;
    }
    return c;
  }
  function ptSeg(q, a, b) {
    var dx = b[0] - a[0], dy = b[1] - a[1], L2 = dx * dx + dy * dy, t = L2 ? ((q[0] - a[0]) * dx + (q[1] - a[1]) * dy) / L2 : 0;
    t = Math.max(0, Math.min(1, t)); var x = a[0] + t * dx - q[0], y = a[1] + t * dy - q[1];
    return Math.sqrt(x * x + y * y);
  }
  function cross(a, b, c, d) {
    var o = function (p, q, r) { return (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]); };
    var d1 = o(c, d, a), d2 = o(c, d, b), d3 = o(a, b, c), d4 = o(a, b, d);
    return ((d1 > 0) !== (d2 > 0)) && ((d3 > 0) !== (d4 > 0));
  }
  function segSeg(a, b, c, d) { return cross(a, b, c, d) ? 0 : Math.min(ptSeg(a, c, d), ptSeg(b, c, d), ptSeg(c, a, b), ptSeg(d, a, b)); }
  /** Distance from a shape to a polygon ring (0 when it touches or is inside). sh: { kind: 'pt'|'line'|'poly', m: points }. */
  function distTo(sh, R) {
    var m = sh.m, best = Infinity, i, j;
    if (sh.kind === 'poly' && m.length > 2 && R.some(function (q) { return inside(q, m); })) return 0;
    for (i = 0; i < m.length; i++) if (inside(m[i], R)) return 0;
    if (sh.kind === 'pt') { m.forEach(function (q) { for (j = 0; j < R.length; j++) best = Math.min(best, ptSeg(q, R[j], R[(j + 1) % R.length])); }); return best; }
    var n = sh.kind === 'poly' ? m.length : m.length - 1;
    for (i = 0; i < n; i++) { var a = m[i], b = m[(i + 1) % m.length]; for (j = 0; j < R.length; j++) { best = Math.min(best, segSeg(a, b, R[j], R[(j + 1) % R.length])); if (!best) return 0; } }
    return best;
  }
  function polyPoly(A, B) { return distTo({ kind: 'poly', m: A }, B) === 0; }
  function areaM2(p) { var r = ring(p); return r.length > 2 ? Geo.ringArea(r) : 0; }
  function centre(p) { var r = ring(p); if (!r.length) return null; return L.polygon(r.map(function (c) { return [c[1], c[0]]; })).getBounds().getCenter(); }

  // ---------- what the clash check looks at ----------
  var CLOSED = { rectangle: 1, ellipse: 1, polygon: 1 };
  function featName(l, f) { var p = f.properties || {}; var v = p.name || p.Name || p.NAME || (l.labelField && p[l.labelField]) || p.label || p.ASSET_TYPE || p.type; return v != null && v !== '' ? String(v) : l.name; }
  function parts(g, out) {
    if (!g) return out;
    var t = g.type, c = g.coordinates;
    if (t === 'Point') out.push({ kind: 'pt', c: [c] });
    else if (t === 'MultiPoint') out.push({ kind: 'pt', c: c });
    else if (t === 'LineString') out.push({ kind: 'line', c: c });
    else if (t === 'MultiLineString') c.forEach(function (x) { out.push({ kind: 'line', c: x }); });
    else if (t === 'Polygon') out.push({ kind: 'poly', c: c[0] });
    else if (t === 'MultiPolygon') c.forEach(function (x) { out.push({ kind: 'poly', c: x[0] }); });
    else if (t === 'GeometryCollection') (g.geometries || []).forEach(function (x) { parts(x, out); });
    return out;
  }
  /** The points, lines and areas of a layer near a box, in mercator: [{ name, kind, m }]. */
  function shapesOf(l, near) {
    var out = [], mc = function (cs) { return cs.map(function (c) { return Geo.merc(c[0], c[1]); }); };
    var add = function (name, kind, m, pr, ll) { if (m.length && boxHit(bbox(m), near)) out.push({ name: name, kind: kind, m: m, pr: pr || null, ll: ll || null }); };
    if (l.kind === 'vector') {
      var vis = GC.featVisibility ? GC.featVisibility(l) : null;
      (l.geojson.features || []).forEach(function (f, i) { if (vis && !vis[i]) return; parts(f.geometry, []).forEach(function (g) { add(featName(l, f), g.kind, mc(g.c), f.properties, g.c); }); });
    } else if (l.kind === 'drawing') {
      (l.items || []).forEach(function (el) {
        if (el.type === 'text' || el.type === 'callout') return;
        add(el.title || el.text || (el.type === 'marker' ? 'Marker' : 'Drawn line'), el.type === 'marker' ? 'pt' : el.type === 'shape' && CLOSED[el.kind] ? 'poly' : 'line', Ink.mercPoints(el));
      });
    } else if (l.kind === 'track') (l.tracks || []).forEach(function (t) { add(t.name || 'GPS track', 'line', mc(t.points)); });
    else if (l.kind === 'waypoints' && !l.lotreg) (l.waypoints || []).forEach(function (w) {
      var g = GC.camera ? GC.camera.shapeOf(w) : w.geom;
      if (g) parts(g, []).forEach(function (x) { add(w.name || 'Waypoint', x.kind, mc(x.c)); });
      else add(w.name || 'Waypoint', 'pt', [Geo.merc(w.lon, w.lat)]);
    });
    else {
      var src = l.kind === 'cad' ? l : l.kind === 'libmap' && GC.mymaps ? GC.mymaps.get(l.ref) : null;
      if (src && src.cad && GC.cadPrep) {
        var P = GC.cadPrep(src.cad), names = src.cad.layers || [], off = l.cadOff || {};
        P.lines.forEach(function (ln) {
          var nm = ln.ly >= 0 ? names[ln.ly] || 'Drawing' : 'Drawing'; if (off[nm] || !boxHit(ln.b, near)) return;
          var m = []; for (var i = 0; i < ln.m.length; i += 2) m.push([ln.m[i], ln.m[i + 1]]);
          out.push({ name: nm, kind: 'line', m: m });
        });
      }
    }
    return out;
  }
  // ---------- assets in and near a permit area: name, type, chainage, service ----------
  // Types from common water and utility codes in the name (SCV TYPE 1B → Scour valve), else from the feature's type column.
  var CODES = [[/\b(AV|ARV)\b|AIR\s*VALVE/, 'Air valve'], [/\b(SCV|SV|SCOUR)\b|SCOUR/, 'Scour valve'], [/\bIV\b|ISOLAT/, 'Isolating valve'], [/\bGV\b|GATE\s*VALVE/, 'Gate valve'],
    [/\bBFV\b|BUTTERFLY/, 'Butterfly valve'], [/\bPRV\b|PRESSURE\s*REDUC/, 'Pressure reducing valve'], [/\bPSV\b|PRESSURE\s*SUSTAIN/, 'Pressure sustaining valve'], [/\bNRV\b|NON[\s-]*RETURN|CHECK\s*VALVE/, 'Non-return valve'],
    [/\b(HYD|FH)\b|HYDRANT/, 'Hydrant'], [/PIGGING|\bPIG\b|\bPS\b/, 'Pigging station'], [/\bFM\b|FLOW\s*METER|\bMETER\b/, 'Flow meter'], [/\bMH\b|MANHOLE|MAINTENANCE\s*HOLE/, 'Maintenance hole'],
    [/\bTB\b|THRUST\s*BLOCK/, 'Thrust block'], [/\bBEND\b/, 'Bend'], [/\bTEE\b/, 'Tee'], [/REDUCER/, 'Reducer'], [/\bPIT\b/, 'Pit'], [/\bVALVE\b/, 'Valve']];
  var SERVICE = [[/\bGAS\b|APA\b|JEMENA|ALLGAS/, 'Gas'], [/FIBRE|FIBER|OPTIC|TELSTRA|\bNBN\b|OPTUS|TELCO|COMMS|COMMUNICATION|TELECOM/, 'Telecommunications'], [/ENERGEX|ERGON|POWERLINK|\bHV\b|\bLV\b|ELECTRIC|POWER|CABLE/, 'Electrical'],
    [/SEWER|\bSEW\b|\bSWR\b|RISING\s*MAIN/, 'Sewer'], [/STORM|DRAIN|CULVERT/, 'Stormwater'], [/WATER|\bWM\b|\bPTW\b|POTABLE|RECYCLED/, 'Water']];
  var TYPECOL = ['VALVE', 'ASSET_TYPE', 'AssetType', 'asset_type', 'FEATURE_TYPE', 'Feature', 'FEATURE', 'TYPE', 'Type', 'CLASS', 'Class', 'SERVICE', 'Service', 'UTILITY', 'Utility', 'DESCRIPTION', 'Description', 'Code', 'CODE'];
  var OWNERCOL = ['OWNER', 'Owner', 'owner', 'ASSET_OWNER', 'AssetOwner', 'AUTHORITY', 'Authority', 'UTILITY_OWNER', 'OPERATOR', 'Operator', 'Company', 'COMPANY'];
  function pick(pr, cols) { if (!pr) return ''; for (var i = 0; i < cols.length; i++) { var v = pr[cols[i]]; if (v != null && v !== '' && typeof v !== 'object') return String(v); } return ''; }
  function assetType(name, pr, kind) {
    var col = pick(pr, TYPECOL), txt = (name + ' ' + col).toUpperCase(), out = [];
    CODES.forEach(function (c) { if (c[0].test(txt) && out.indexOf(c[1]) < 0 && !(c[1] === 'Valve' && out.length)) out.push(c[1]); });
    if (out.length) return out.join(' + ');
    if (kind !== 'pt') {
      var dn = /\bDN\s?(\d{2,4})\b/.exec(txt), mat = /\b(DICL|MSCL|PE100|HDPE|PE|PVC-?[OUM]?|GRP|VC|AC|CICL|CI|DI|STEEL|RCP|CONC)\b/.exec(txt), sv = '';
      SERVICE.some(function (c) { if (c[0].test(txt)) { sv = c[1]; return true; } return false; });
      if (dn || mat) return ((sv && sv !== 'Water' ? sv + ' ' : sv ? 'Water ' : '') + 'pipe ' + (dn ? 'DN' + dn[1] : '') + (mat ? ' ' + mat[1] : '')).replace(/\s+/g, ' ').trim();
      if (sv) return sv;
    }
    return col && col.length < 40 && col !== name ? col : '';
  }
  /** A line with a start chainage (12d strings, LandXML alignments) in grid metres (MGA), for chainages. */
  function chainLines() {
    var out = [];
    GC.project.layers.forEach(function (l) {
      if (l.kind !== 'vector' || !l.visible || !l.geojson) return;
      var vis = GC.featVisibility ? GC.featVisibility(l) : null;
      (l.geojson.features || []).forEach(function (f, i) {
        var pr = f.properties || {}, ch0 = +(pr['@ch0'] != null ? pr['@ch0'] : pr['Start CH']); if (!isFinite(ch0) || (vis && !vis[i])) return;
        parts(f.geometry, []).forEach(function (g) { if (g.kind === 'line' && g.c.length > 1) out.push({ name: featName(l, f), layer: l.name, ch0: ch0, ll: g.c }); });
      });
    });
    return out;
  }
  function gridCode(lon) { var z = Math.floor((lon + 180) / 6) + 1, c = 7800 + z; return Geo.CRS[c] ? c : null; }
  function toGrid(code, cs) { return cs.map(function (c) { return Geo.fromWGS84(code, c); }); }
  /** Chainage and offset (right +) of point q (grid) along a grid polyline, or null. */
  function along(E, q, ch0) {
    var best = null, acc = 0;
    for (var i = 1; i < E.length; i++) {
      var a = E[i - 1], b = E[i], dx = b[0] - a[0], dy = b[1] - a[1], L2 = dx * dx + dy * dy, Ls = Math.sqrt(L2);
      var t = L2 ? Math.max(0, Math.min(1, ((q[0] - a[0]) * dx + (q[1] - a[1]) * dy) / L2)) : 0, px = a[0] + t * dx, py = a[1] + t * dy, d = Math.hypot(q[0] - px, q[1] - py);
      if (!best || d < best.d) best = { d: d, ch: ch0 + acc + t * Ls, off: Ls ? ((q[0] - a[0]) * dy - (q[1] - a[1]) * dx) / Ls : 0 };
      acc += Ls;
    }
    return best;
  }
  function fmtCh(v) { var r = Math.round(Math.abs(v) * 10) / 10, k = Math.floor(r / 1000 + 1e-9), m = (r - k * 1000).toFixed(1); return 'CH ' + (v < 0 ? '-' : '') + k + '+' + (m.length < 5 ? '000'.slice(0, 5 - m.length) : '') + m; }
  /** Every asset of the layers shown inside the permit area or within reach of it (a tagged services layer's own distance,
      5 m for the others): [{ name, type, ch, off, on, service, owner, layer, m (metres from the area), kind }], by chainage. */
  function assets(p) {
    var out = [], R = mring(p); if (R.length < 3 || !GC.project) return out;
    var k = kOf(p), bb = bbox(R), refs = null, code = gridCode(ring(p)[0][0]), grid = {};
    var gridOf = function (ref) { if (!grid[ref.i]) grid[ref.i] = toGrid(code, ref.ll); return grid[ref.i]; };
    GC.project.layers.forEach(function (l) {
      if (!l.visible || !taggable(l) || l.permitTag === 'nogo' || l.permitTag === 'habitat') return;
      var lim = (l.permitTag === 'services' ? tagDist(l) : BUFFER) / k, near = [bb[0] - lim, bb[1] - lim, bb[2] + lim, bb[3] + lim], shapes;
      try { shapes = shapesOf(l, near); } catch (e) { return; }
      shapes.forEach(function (sh) {
        var d = distTo(sh, R); if (d > lim) return;
        var pr = sh.pr || {}, a = { name: sh.name, kind: sh.kind, type: assetType(sh.name, pr, sh.kind), owner: pick(pr, OWNERCOL), layer: l.name, m: d * k, service: '' };
        if (pr.string) a.service = String(pr.string);
        var sv = ''; SERVICE.some(function (c) { if (c[0].test((sh.name + ' ' + pick(pr, TYPECOL) + ' ' + a.owner + ' ' + (pr.string || '') + ' ' + l.name).toUpperCase())) { sv = c[1]; return true; } return false; });
        a.kindOf = sv;
        if (refs === null) { refs = chainLines(); refs.forEach(function (r, i) { r.i = i; }); }
        if (!code) { out.push(a); return; }
        var own = +(pr.Chainage != null ? pr.Chainage : pr.CHAINAGE != null ? pr.CHAINAGE : pr.CH);
        if (sh.kind === 'pt' && sh.ll) {
          var q = Geo.fromWGS84(code, sh.ll[0]), bestR = null, cand = pr.string ? refs.filter(function (r) { return r.name === pr.string; }) : [];
          (cand.length ? cand : refs).forEach(function (r) { var h = along(gridOf(r), q, r.ch0); if (h && h.d <= 30 && (!bestR || h.d < bestR.h.d)) bestR = { r: r, h: h }; });
          if (isFinite(own)) a.ch = own; else if (bestR) a.ch = bestR.h.ch;
          if (bestR) { a.off = bestR.h.d < 0.05 ? 0 : bestR.h.off; if (bestR.r.name !== pr.string && bestR.r.name !== a.name) a.on = bestR.r.name; }
        } else if (sh.kind === 'line' && sh.ll && isFinite(+(pr['@ch0'] != null ? pr['@ch0'] : pr['Start CH']))) {
          // the chainages of the stretch within reach of the area
          var ch0 = +(pr['@ch0'] != null ? pr['@ch0'] : pr['Start CH']), E = toGrid(code, sh.ll), acc = 0, lo = Infinity, hi = -Infinity;
          for (var i = 1; i < E.length; i++) {
            var Ls = Math.hypot(E[i][0] - E[i - 1][0], E[i][1] - E[i - 1][1]), n = Math.max(1, Math.min(400, Math.ceil(Ls)));
            var A0 = sh.m[i - 1], A1 = sh.m[i], inR = function (t) { return distTo({ kind: 'pt', m: [[A0[0] + t * (A1[0] - A0[0]), A0[1] + t * (A1[1] - A0[1])]] }, R) <= lim; }, was = null;
            for (var j = 0; j <= n; j++) {
              var t = j / n, isIn = inR(t), te = t;
              if (was !== null && isIn !== was) { var ta = (j - 1) / n, tb = t; for (var b2 = 0; b2 < 14; b2++) { var tm = (ta + tb) / 2; if (inR(tm) === isIn) tb = tm; else ta = tm; } te = tb; } // the edge of reach, exactly
              if (isIn || (was && !isIn)) { var c = ch0 + acc + (isIn ? te : ta) * Ls; if (c < lo) lo = c; if (c > hi) hi = c; if (isIn && te !== t) { c = ch0 + acc + t * Ls; if (c > hi) hi = c; } }
              was = isIn;
            }
            acc += Ls;
          }
          if (isFinite(lo)) { a.ch = lo; a.ch1 = hi; }
        } else if (sh.kind !== 'pt' && sh.ll && refs.length) {
          // a service without chainages of its own: where it crosses (or comes closest to) a design line, within reach of the area
          var G = toGrid(code, sh.ll), bestX = null, nn = sh.kind === 'poly' ? G.length : G.length - 1, prev = {};
          for (var s2 = 0; s2 < nn; s2++) {
            var g0 = G[s2], g1 = G[(s2 + 1) % G.length], m0 = sh.m[s2], m1 = sh.m[(s2 + 1) % sh.m.length], ns = Math.max(1, Math.min(400, Math.ceil(Math.hypot(g1[0] - g0[0], g1[1] - g0[1]))));
            for (var j2 = 0; j2 <= ns; j2++) {
              var t2 = j2 / ns, mq2 = [m0[0] + t2 * (m1[0] - m0[0]), m0[1] + t2 * (m1[1] - m0[1])];
              if (distTo({ kind: 'pt', m: [mq2] }, R) > lim) { prev = {}; continue; }
              var q2 = [g0[0] + t2 * (g1[0] - g0[0]), g0[1] + t2 * (g1[1] - g0[1])];
              refs.forEach(function (r) {
                var h = along(gridOf(r), q2, r.ch0), pv = prev[r.i]; if (!h) return;
                if (pv && pv.off * h.off < 0 && Math.abs(h.ch - pv.ch) < 5 && h.d < 5) { var f = Math.abs(pv.off) / (Math.abs(pv.off) + Math.abs(h.off)); h = { d: 0, off: 0, ch: pv.ch + f * (h.ch - pv.ch) }; } // it crosses between the two
                prev[r.i] = h;
                if (h.d <= 30 && (!bestX || h.d < bestX.h.d)) bestX = { r: r, h: h };
              });
            }
          }
          if (bestX) { a.ch = bestX.h.ch; a.on = bestX.r.name; a.off = bestX.h.d < 0.05 ? 0 : bestX.h.off; a.cross = bestX.h.d < 0.05; }
        }
        out.push(a);
      });
    });
    // one row per asset: the same name and type in the same layer at the same place is one
    var seen = {};
    out = out.filter(function (a) { var key = a.layer + '|' + a.name + '|' + a.type + '|' + (a.ch != null ? a.ch.toFixed(1) : a.m.toFixed(1)); if (seen[key]) return false; seen[key] = 1; return true; });
    return out.sort(function (a, b) { return (a.kind === 'pt' ? 0 : 1) - (b.kind === 'pt' ? 0 : 1) || (a.ch != null ? a.ch : 1e12) - (b.ch != null ? b.ch : 1e12) || a.name.localeCompare(b.name); });
  }
  /** The asset's chainage as text: CH 3+215.4 (or a range for a line), with the offset when it is off the line. */
  function assetCh(a) {
    if (a.ch == null) return '';
    var t = a.ch1 != null && a.ch1 - a.ch > 0.5 ? fmtCh(a.ch) + ' to ' + fmtCh(a.ch1).slice(3) : fmtCh(a.ch);
    if (a.cross) t = 'crosses at ' + t;
    else if (a.off) t += ' · ' + (Math.round(Math.abs(a.off) * 10) / 10) + ' m ' + (a.off > 0 ? 'R' : 'L');
    if (a.on) t += ' of ' + a.on;
    return t;
  }
  function assetService(a) { return [a.kindOf, a.service && a.service !== a.name ? a.service : '', a.owner, a.layer].filter(Boolean).filter(function (v, i, arr) { return arr.indexOf(v) === i; }).join(' · '); }
  function assetWhere(a) { return a.m < 0.05 ? 'inside' : (Math.round(a.m * 10) / 10) + ' m away'; }
  function assetsHtml(list) {
    if (!list.length) return '<p class="hint">No assets of the layers shown are in or near this area.</p>';
    return '<div class="pm-assets"><table class="gb-data"><thead><tr><th>Asset</th><th>Type</th><th>Chainage</th><th>Service / layer</th></tr></thead><tbody>' +
      list.map(function (a) { return '<tr><td><b>' + esc(a.name) + '</b>' + (a.m >= 0.05 ? '<small> ' + esc(assetWhere(a)) + '</small>' : '') + '</td><td>' + esc(a.type || '—') + '</td><td>' + esc(assetCh(a) || '—') + '</td><td>' + esc(assetService(a)) + '</td></tr>'; }).join('') +
      '</tbody></table></div><p class="hint">From the layers shown, inside the area or within reach of it (a tagged services layer’s distance, otherwise 5 m). Chainage along the design line it is on (12d / LandXML).</p>';
  }

  function span(p) { return (p.from ? fmtDay(p.from) : 'now') + ' to ' + (p.to ? fmtDay(p.to) : 'open-ended'); }
  function timesOverlap(a, b) { var af = a.from || 0, at = a.to || Infinity, bf = b.from || 0, bt = b.to || Infinity; return af <= bt && bf <= at; }
  /** Everything this permit's area runs into: [{ lvl: 'stop'|'warn', kind, t, d, ref }]. */
  function clashes(p) {
    var out = [], R = mring(p); if (R.length < 3 || !GC.project) return out;
    var k = kOf(p), buf = BUFFER / k, bb = bbox(R), near = [bb[0] - buf, bb[1] - buf, bb[2] + buf, bb[3] + buf];
    all().forEach(function (x) {
      var q = x.p; if (q.id === p.id) return;
      var s = status(q); if (!s.live) return;
      var Q = mring(q); if (Q.length < 3 || !boxHit(bbox(Q), bb) || !polyPoly(R, Q)) return;
      if (q.type === 'nogo' && p.type !== 'nogo') out.push({ lvl: 'stop', kind: 'nogo', t: 'No-go zone ' + q.no + (q.title ? ': ' + q.title : ''), d: (q.f && q.f.reason) || 'nobody may enter or disturb it', ref: q.id });
      else if (p.type === 'nogo' && q.type !== 'nogo') out.push({ lvl: 'warn', kind: 'permit', t: TYPES[q.type].s + ' permit ' + q.no + (q.title ? ': ' + q.title : ''), d: s.n + ' · inside this no-go zone', ref: q.id });
      else if (p.type !== 'nogo' && timesOverlap(p, q)) out.push({ lvl: 'warn', kind: 'permit', t: TYPES[q.type].s + ' permit ' + q.no + (q.title ? ': ' + q.title : ''), d: s.n + ' · ' + span(q) + ' · same ground, same dates', ref: q.id });
    });
    GC.project.layers.forEach(function (l) {
      if (!l.permitTag || (l.permitTag !== 'nogo' && p.type === 'nogo')) return;
      if (l.kind === 'stub') { out.push({ lvl: 'warn', kind: l.permitTag === 'nogo' ? 'nogo' : l.permitTag === 'habitat' ? 'habitat' : 'service', t: l.name + ' is not on this device', d: 'it is on the team shelf: switch it on (Layers › Team shelf) to check this permit against it' }); return; }
      var hits = {}, lim = l.permitTag === 'services' || l.permitTag === 'habitat' ? tagDist(l) / k : 0, nearL = [bb[0] - lim, bb[1] - lim, bb[2] + lim, bb[3] + lim];
      try {
        shapesOf(l, nearL).forEach(function (sh) { var d = distTo(sh, R); if (d <= lim && (hits[sh.name] == null || d < hits[sh.name])) hits[sh.name] = d; });
      } catch (e) { return; }
      Object.keys(hits).slice(0, 25).forEach(function (nm) {
        var m = hits[nm] * k;
        if (l.permitTag === 'services') out.push({ lvl: l.permitLevel === 'stop' ? 'stop' : 'warn', kind: 'service', t: nm + (nm !== l.name ? ' (' + l.name + ')' : ''), d: (m < 0.05 ? 'runs through the area' : (Math.round(m * 10) / 10) + ' m from the area') + (l.permitLevel === 'stop' ? ' (layer set to stop permits)' : '') });
        else if (l.permitTag === 'habitat') out.push({ lvl: 'warn', kind: 'habitat', t: nm + (nm !== l.name ? ' (' + l.name + ')' : ''), d: (m < 0.05 ? 'the permit area overlaps it' : (Math.round(m * 10) / 10) + ' m from the area') + ' · habitat / cultural heritage: check with the environment team before work' });
        else out.push({ lvl: 'stop', kind: 'nogo', t: nm + (nm !== l.name ? ' (' + l.name + ')' : ''), d: 'no-go area (layer tagged No-go zone)' });
      });
    });
    if (p.type === 'dig' && p.f && p.f.bydaDate) {
      var age = (Date.now() - new Date(p.f.bydaDate).getTime()) / DAY;
      if (age > BYDA_DAYS) out.push({ lvl: 'warn', kind: 'byda', t: 'Before You Dig plans are ' + Math.floor(age) + ' days old', d: 'get new plans: they are valid for about 30 days' });
    }
    if (p.type === 'dig' && global.PTE && p.f && p.f.b) PTE.noAnswers(p.f).forEach(function (it) { out.push({ lvl: it.atl ? 'stop' : 'warn', kind: 'check', t: 'Part B ' + (it.i + 1) + ' answered N' + (it.atl ? ' (above the line)' : ''), d: it.q }); });
    if (p.type === 'dig' && !(p.f && p.f.byda)) out.push({ lvl: 'warn', kind: 'byda', t: 'No Before You Dig job number', d: 'lodge an enquiry before digging' });
    return out.sort(function (a, b) { return (a.lvl === 'stop' ? 0 : 1) - (b.lvl === 'stop' ? 0 : 1); });
  }
  var KIND_ICON = { nogo: '⛔', permit: '▦', service: '⚡', habitat: '🌿', byda: '📄', check: '✗' };

  // ---------- layers used in permit checks: a layer's options, the import report and the layer list's badge ----------
  // l.permitTag: 'services' (lines and points near a permit area are clashes), 'habitat' (habitat or cultural heritage:
  // areas a permit overlaps or comes near are a warning, never a stop) or 'nogo' (areas a permit may not overlap);
  // l.permitDist (metres; default 5 for services, 0 for habitat: overlapping only) and, for services, l.permitLevel ('warn', the default, or 'stop').
  var TAGGABLE = /^(vector|drawing|cad|libmap|track|waypoints)$/;
  function taggable(l) { return !!l && TAGGABLE.test(l.kind); }
  function distDefault(t) { return t === 'habitat' ? 0 : BUFFER; }
  function tagDist(l) { var d = +l.permitDist; return l.permitDist != null && isFinite(d) && d >= 0 ? d : distDefault(l.permitTag); }
  function fmtM(m) { return (Math.round(m * 10) / 10) + ' m'; }
  /** {icon, cls, text} describing how permits use the layer, or null. */
  function tagInfo(l) {
    if (!l || !l.permitTag) return null;
    if (l.permitTag === 'nogo') return { icon: '⛔', cls: 'nogo', text: 'Permit checks: no-go zones (stops permits that overlap)' };
    if (l.permitTag === 'habitat') { var dh = tagDist(l); return { icon: '🌿', cls: 'habitat', text: 'Permit checks: habitat / cultural heritage, warns ' + (dh ? 'within ' + fmtM(dh) : 'when a permit area overlaps it') }; }
    var st = l.permitLevel === 'stop', d = tagDist(l);
    return { icon: '⚡', cls: st ? 'stop' : 'warn', text: 'Permit checks: underground services, ' + (st ? 'stops' : 'warns') + ' ' + (d ? 'within ' + fmtM(d) : 'when it runs through the area') };
  }
  function tagBadge(l) { var t = tagInfo(l); return t ? '<span class="ptag ' + t.cls + '" title="' + esc(t.text) + '" aria-label="' + esc(t.text) + '">' + t.icon + (t.cls === 'nogo' || (t.cls === 'habitat' && !tagDist(l)) ? '' : '<small>' + esc(fmtM(tagDist(l)).replace(' ', '')) + '</small>') + '</span>' : ''; }
  /** The fields for one layer; ids start with pre. */
  function tagFields(l, pre) {
    var t = l.permitTag || '', d = tagDist(l), lv = l.permitLevel === 'stop' ? 'stop' : 'warn';
    return '<label class="field">Use in permit checks<select id="' + pre + '-ptag"><option value="">No</option>' +
      '<option value="services"' + (t === 'services' ? ' selected' : '') + '>Underground services: lines and points near a permit area</option>' +
      '<option value="habitat"' + (t === 'habitat' ? ' selected' : '') + '>Habitat / cultural heritage: warn when a permit area overlaps or comes near</option>' +
      '<option value="nogo"' + (t === 'nogo' ? ' selected' : '') + '>No-go zones: stop permits that overlap its areas</option></select></label>' +
      '<div class="ptag-more" id="' + pre + '-pmore"' + (t === 'services' || t === 'habitat' ? '' : ' hidden') + '>' +
      '<label class="field">' + (t === 'habitat' ? 'Warn within (m, 0 = only when it overlaps)' : 'Clash within (m)') + '<input type="number" id="' + pre + '-pdist" min="0" max="200" step="0.5" inputmode="decimal" value="' + d + '"></label>' +
      '<label class="field" id="' + pre + '-plvlw"' + (t === 'habitat' ? ' hidden' : '') + '>When a permit is that close<select id="' + pre + '-plvl">' +
      '<option value="warn"' + (lv === 'warn' ? ' selected' : '') + '>Warn: a clash to review before approving</option>' +
      '<option value="stop"' + (lv === 'stop' ? ' selected' : '') + '>Stop: shown in red as a stop, like a no-go zone</option></select></label></div>';
  }
  /** Reads the fields into the layer; returns true when anything changed. */
  function tagRead(root, pre, l) {
    var g = function (x) { return root.querySelector('#' + pre + '-' + x); };
    if (!g('ptag')) return false;
    var before = JSON.stringify([l.permitTag, l.permitDist, l.permitLevel]), t = g('ptag').value;
    tagShow(root, pre, t);
    if (t) l.permitTag = t; else delete l.permitTag;
    if (t === 'services' || t === 'habitat') {
      var d = parseFloat(g('pdist').value);
      if (isFinite(d) && d >= 0) { d = Math.min(200, d); if (d === distDefault(t)) delete l.permitDist; else l.permitDist = d; }
      if (t === 'services' && g('plvl').value === 'stop') l.permitLevel = 'stop'; else delete l.permitLevel;
    } else { delete l.permitDist; delete l.permitLevel; }
    var changed = JSON.stringify([l.permitTag, l.permitDist, l.permitLevel]) !== before;
    if (changed) GC.markDirty(l.id);
    return changed;
  }
  /** Shows the distance (services, habitat) and the clash level (services only) for the kind chosen. */
  function tagShow(root, pre, t) {
    var g = function (x) { return root.querySelector('#' + pre + '-' + x); };
    if (g('pmore')) g('pmore').hidden = !(t === 'services' || t === 'habitat');
    if (g('plvlw')) g('plvlw').hidden = t !== 'services';
    var lab = g('pdist') && g('pdist').parentNode.firstChild; if (lab && lab.nodeType === 3) lab.nodeValue = t === 'habitat' ? 'Warn within (m, 0 = only when it overlaps)' : 'Clash within (m)';
  }
  /** Updates the layer as its fields change (layer options). */
  function tagBind(root, pre, l) {
    ['ptag', 'pdist', 'plvl'].forEach(function (x) {
      var e = root.querySelector('#' + pre + '-' + x); if (!e) return;
      e.addEventListener('change', function () {
        if (x === 'ptag' && root.querySelector('#' + pre + '-pdist')) root.querySelector('#' + pre + '-pdist').value = distDefault(e.value); // a new kind starts from its own default distance
        if (!tagRead(root, pre, l)) return;
        var t = tagInfo(l); GC.toast(t ? '“' + l.name + '”: ' + t.text.replace(/^Permit checks: /, '') + '. Every permit is checked against it.' : '“' + l.name + '” is no longer used in permit checks.', null, 5000);
        GC.refreshLayers();
      });
    });
  }
  /** After an import: choose, for each new layer, whether permits are checked against it. */
  function tagDialog(layers) {
    layers = (layers || []).filter(taggable); if (!layers.length) return;
    GC.modal('<h2>Use in permit checks</h2><p class="sub">Permits are checked against layers marked here: ⚡ underground services warn (or stop) when a permit area comes within the distance you set; 🌿 habitat and cultural heritage areas warn when a permit area overlaps them or comes within the distance you set; ⛔ no-go zones stop any permit that overlaps them. You can change this later in the layer’s options (⋯).</p>' +
      layers.map(function (l, i) { return '<div class="ptag-layer"><b>' + esc(l.name) + '</b>' + tagFields(l, 'ptd' + i) + '</div>'; }).join('') +
      '<div class="actions"><button class="btn" data-a="no">Not now</button><button class="btn primary" data-a="ok">Done</button></div>', function (el, close) {
      layers.forEach(function (l, i) { var t = el.querySelector('#ptd' + i + '-ptag'), last = l.permitTag || ''; if (t) t.onchange = function () { tagShow(el, 'ptd' + i, t.value); if ((t.value === 'services' || t.value === 'habitat') && t.value !== last) el.querySelector('#ptd' + i + '-pdist').value = distDefault(t.value); last = t.value; }; });
      el.querySelector('[data-a=no]').onclick = close;
      el.querySelector('[data-a=ok]').onclick = function () {
        var n = 0; layers.forEach(function (l, i) { tagRead(el, 'ptd' + i, l); if (l.permitTag) n++; });
        close(); GC.refreshLayers(); GC.saveNow();
        if (n) GC.toast(n + (n === 1 ? ' layer is' : ' layers are') + ' now used in permit checks.', 'ok', 5000);
      };
    });
  }
  function clashHtml(list, empty) {
    if (!list.length) return '<div class="pm-ok">✓ ' + esc(empty || 'No clashes with other permits, tagged services, habitat / heritage areas or no-go zones.') + '</div>';
    return '<ul class="pm-clash">' + list.map(function (c) { return '<li class="' + c.lvl + '"' + (c.ref ? ' data-ref="' + esc(c.ref) + '"' : '') + '><span>' + (KIND_ICON[c.kind] || '•') + '</span><div><b>' + esc(c.t) + '</b><small>' + esc(c.d || '') + '</small></div></li>'; }).join('') + '</ul>' +
      (layersTagged() ? '' : '<p class="hint">Tip: tag your services, habitat / heritage and no-go layers (layer options › Use in permit checks) so permits are checked against them.</p>');
  }
  function layersTagged() { return GC.project.layers.some(function (l) { return !!l.permitTag; }); }

  // ---------- dates ----------
  function pad2(n) { return (n < 10 ? '0' : '') + n; }
  function toInput(t) { if (!t) return ''; var d = new Date(t); return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate()) + 'T' + pad2(d.getHours()) + ':' + pad2(d.getMinutes()); }
  function fromInput(s) { if (!s) return null; var t = new Date(s).getTime(); return isFinite(t) ? t : null; }
  function fmtDay(t) { var d = new Date(t); return d.toLocaleDateString('en-AU', { day: 'numeric', month: 'short' }) + ' ' + d.toLocaleTimeString('en-AU', { hour: 'numeric', minute: '2-digit' }); }
  function fmtArea(a) { return GC.measure ? GC.measure.fmtArea(a) : Math.round(a) + ' m²'; }
  function defaultTo(type, from) {
    var days = TYPES[type].to; if (!days) return null;
    var d = new Date(from + days * DAY); d.setHours(17, 0, 0, 0);
    if (type === 'ptw') { d = new Date(from); d.setHours(17, 0, 0, 0); if (d.getTime() - from < 2 * 3600e3) d = new Date(d.getTime() + DAY); }
    return d.getTime();
  }

  // ---------- on the map ----------
  function render(l, v) {
    var now = Date.now();
    (l.permits || []).forEach(function (p) {
      var s = status(p, now), r = ring(p); if (r.length < 3) return;
      if ((s.done || s.k === 'rejected') && !l.showClosed) return;
      var nogo = s.k === 'nogo';
      var poly = L.polygon(r.map(function (c) { return [c[1], c[0]]; }), { pane: v.pn, renderer: v.renderer, gcl: l.id, color: s.c, weight: nogo ? 3.5 : 3, opacity: s.done ? 0.7 : 1,
        fillColor: s.c, fillOpacity: s.done ? 0.04 : nogo ? 0.3 : 0.16, dashArray: nogo ? '12 6' : s.dash ? '6 5' : null, interactive: false });
      poly._gcPermit = p; v.group.addLayer(poly);
      v.labels.push({ lay: poly, ll: centre(p), text: p.no + ' · ' + (nogo ? 'NO-GO' : s.n), kind: 'center', area: true });
    });
  }
  /** Permit areas on a printed map (js/maprender.js): px(lat, lon) → canvas point, k: line scale. */
  function paint(x, px, k, l) {
    var now = Date.now();
    (l.permits || []).forEach(function (p) {
      var s = status(p, now), r = ring(p); if (r.length < 3 || ((s.done || s.k === 'rejected') && !l.showClosed)) return;
      x.save(); x.beginPath(); r.forEach(function (c, i) { var q = px(c[1], c[0]); if (i) x.lineTo(q[0], q[1]); else x.moveTo(q[0], q[1]); }); x.closePath();
      x.globalAlpha = s.k === 'nogo' ? 0.3 : 0.16; x.fillStyle = s.c; x.fill();
      x.globalAlpha = 1; x.lineWidth = 3 * k; x.strokeStyle = s.c; if (s.dash || s.k === 'nogo') x.setLineDash([8 * k, 5 * k]); x.stroke(); x.setLineDash([]);
      var c = centre(p), q2 = px(c.lat, c.lng), t = p.no;
      x.font = '700 ' + Math.round(11 * k) + 'px Helvetica, Arial, sans-serif'; x.textAlign = 'center'; x.textBaseline = 'middle';
      x.lineWidth = 3 * k; x.strokeStyle = 'rgba(255,255,255,.9)'; x.strokeText(t, q2[0], q2[1]); x.fillStyle = '#111'; x.fillText(t, q2[0], q2[1]);
      x.restore();
    });
  }
  function inspect(l, p0, ll) {
    var x = find(p0.id) || { l: l, p: p0 }, p = x.p, s = status(p), T = TYPES[p.type] || TYPES.dig;
    var body = document.createElement('div');
    body.innerHTML = '<table class="gb-data">' + [['Status', s.n], ['When', span(p)], ['Holder', p.holder || ''], ['Area', fmtArea(areaM2(p))]].filter(function (r) { return r[1]; }).map(function (r) { return '<tr><td>' + esc(r[0]) + '</td><td>' + esc(r[1]) + '</td></tr>'; }).join('') + '</table>' +
      '<div class="pm-cardacts"><button class="btn primary" data-a="open">Open permit</button></div>';
    body.querySelector('[data-a=open]').onclick = function () { GC.closeInspector(); sheet(p.id); };
    GC.card.open({ ll: ll || centre(p), title: p.no + (p.title ? ' · ' + p.title : ''), sub: T.n + ' · ' + s.n, name: p.no, target: p.area, highlight: p.area, zoom: GC.card.boundsOf(p.area), body: body });
  }
  function showOnMap(p) {
    var r = ring(p); if (!r.length) return;
    map.fitBounds(L.latLngBounds(r.map(function (c) { return [c[1], c[0]]; })), { padding: [70, 70], maxZoom: 19 });
  }

  // ---------- forms ----------
  function fieldHtml(f, v) {
    var id = 'pf-' + f.k; v = v == null ? '' : v;
    if (f.t === 'select') return '<label class="field">' + esc(f.n) + '<select id="' + id + '"><option value="">—</option>' + f.o.map(function (o) { return '<option' + (o === v ? ' selected' : '') + '>' + esc(o) + '</option>'; }).join('') + '</select></label>';
    if (f.t === 'multi') return '<div class="field pm-mf">' + esc(f.n) + '<div class="pm-multi" id="' + id + '">' + f.o.map(function (o) { return '<label><input type="checkbox" value="' + esc(o) + '"' + ((v || []).indexOf(o) >= 0 ? ' checked' : '') + '><span>' + esc(o) + '</span></label>'; }).join('') + '</div></div>';
    if (f.t === 'area') return '<label class="field">' + esc(f.n) + '<textarea id="' + id + '" rows="2">' + esc(v) + '</textarea></label>';
    var type = f.t === 'number' ? 'number' : f.t === 'date' ? 'date' : f.t === 'when' ? 'datetime-local' : 'text';
    return '<label class="field">' + esc(f.n) + '<input type="' + type + '" id="' + id + '" value="' + esc(v) + '"' + (f.ph ? ' placeholder="' + esc(f.ph) + '"' : '') + (type === 'number' ? ' step="0.1" min="0" inputmode="decimal"' : '') + '></label>';
  }
  function readField(el, f) {
    var n = el.querySelector('#pf-' + f.k); if (!n) return undefined;
    if (f.t === 'multi') return [].filter.call(n.querySelectorAll('input'), function (i) { return i.checked; }).map(function (i) { return i.value; });
    var v = n.value.trim(); if (f.t === 'number') return v === '' ? '' : +v;
    return v;
  }
  var PTE_LABEL = { holder: 'Name of person responsible for works', company: 'Responsible person’s organisation' };
  /** What GeoCanvas already knows for a new Permit to Excavate: the project's name, the chainages of the area along the design line. */
  function pteDefault(k, draft) {
    if (k === 'projectName') return GC.project && GC.project.name || '';
    if (k === 'chainage' && draft.area) {
      var lo = Infinity, hi = -Infinity, on = '';
      try { assets({ id: draft.id || 'new', type: 'dig', area: draft.area }).forEach(function (a) { if (a.kind === 'line' && a.ch != null && a.ch1 != null && !a.on) { if (a.ch < lo) { lo = a.ch; on = a.name; } if (a.ch1 > hi) hi = a.ch1; } }); } catch (e) { /* none */ }
      return isFinite(lo) ? fmtCh(lo).slice(3) + ' – ' + fmtCh(hi).slice(3) : '';
    }
    return undefined;
  }
  var COMMON = [{ k: 'title', n: 'Title', t: 'text', ph: 'e.g. Trench for water main, ch 120–180' }, { k: 'holder', n: 'Permit holder / crew lead', t: 'text' }, { k: 'company', n: 'Company / crew', t: 'text' }];

  /** Pick the kind of permit, then draw its area. */
  function create(type) {
    if (!GC.project) return;
    if (type && TYPES[type]) { sheetStep({ type: type }); return; }
    GC.modal('<h2>New permit</h2><p class="sub">What is it for? Next you frame its plan sheet (A3 or A4, at a scale), then draw its area inside it and fill in the details.</p><div class="pm-types">' +
      ORDER.map(function (k) { var T = TYPES[k]; return '<button class="pm-type" data-t="' + k + '" style="--c:' + (k === 'nogo' ? ST.nogo.c : '#1e63d6') + '"><b>' + esc(T.n) + '</b><small>' + esc(T.d) + '</small></button>'; }).join('') +
      '</div><div class="actions"><button class="btn" data-a="no">Cancel</button></div>', function (el, close) {
      el.querySelector('[data-a=no]').onclick = close;
      [].forEach.call(el.querySelectorAll('[data-t]'), function (b) { b.onclick = function () { close(); sheetStep({ type: b.getAttribute('data-t') }); }; });
    });
  }
  /** Step 1: frame the permit's plan sheet (paper and scale, like Share › Plan sheet), then Next draws the area.
      Changing it later (from the form) goes back to the form. */
  function sheetStep(draft, back) {
    if (!GC.plan || !GC.plan.start) { drawArea(draft); return; }
    var T = TYPES[draft.type];
    if (!draft.sheet && draft.area) showOnMap({ area: draft.area });
    GC.plan.start({ title: (back ? 'Plan sheet: ' : 'New ' + T.s.toLowerCase() + ' permit: ') + 'frame the plan', at: draft.sheet,
      hint: 'Pick A3 or A4 and a scale, then pan and zoom so the frame covers the work. Next: ' + (back ? 'back to the permit.' : 'draw the permit area in it.'),
      skip: back ? null : 'No plan sheet',
      next: function (s) { draft.sheet = s; if (back) form(draft); else drawArea(draft); },
      skipped: function () { delete draft.sheet; drawArea(draft); },
      cancel: function () { if (back) form(draft); } });
  }
  var sheetRect = null;
  function showSheet(s) {
    hideSheet(); if (!s || !GC.plan || !GC.plan.boundsOf) return;
    var b = GC.plan.boundsOf(s);
    sheetRect = L.rectangle(b, { color: '#ffffff', weight: 2, dashArray: '8 6', fill: false, interactive: false }).addTo(map);
    sheetRect.bindTooltip('Plan sheet · ' + GC.plan.sheetLabel(s), { permanent: true, direction: 'top', className: 'pm-sheet-tip', offset: [0, 0] });
    if (!map.getBounds().contains(b)) map.fitBounds(b, { padding: [40, 40], animate: false });
  }
  /** Whether the permit area lies inside its plan sheet. */
  function sheetHolds(d) {
    if (!d.sheet || !GC.plan) return true;
    var b = GC.plan.boundsOf(d.sheet);
    return ring(d).every(function (c) { return b.contains([c[1], c[0]]); });
  }
  function hideSheet() { if (sheetRect) { map.removeLayer(sheetRect); sheetRect = null; } }
  /** draft: { type, id? (editing), values } — the area is drawn with the measure tool. */
  function drawArea(draft) {
    if (!GC.measure || !GC.measure.drawArea) return;
    var T = TYPES[draft.type];
    showSheet(draft.sheet);
    GC.measure.drawArea({ title: 'Draw the ' + (T.area || T.s.toLowerCase()) + ' area', button: 'Use this area', coords: draft.area ? draft.area.coordinates[0].slice(0, -1) : null,
      hint: 'Tap the corners of the ' + (draft.type === 'nogo' ? 'no-go zone' : 'permit area') + (draft.sheet ? ' inside the plan sheet frame' : '') + ' (or trace it with the Pencil), then Use this area.',
      done: function (geom) { hideSheet(); draft.area = geom; form(draft); },
      cancel: function () { hideSheet(); if (draft.id || draft.values) form(draft); } });
  }
  function form(draft) {
    var T = TYPES[draft.type], v = draft.values || {}, f = v.f || {}, editing = !!draft.id, now = Date.now();
    var from = v.from || now, to = v.to !== undefined ? v.to : defaultTo(draft.type, from), reval = v.revalidate != null ? v.revalidate : !!T.reval;
    var html = '<div class="pm pm-form"><h2>' + (editing ? 'Change ' + esc(v.no || 'permit') : 'New ' + esc(T.n.toLowerCase()) + (draft.type === 'nogo' ? '' : ' permit')) + '</h2>' +
      '<p class="sub">Area ' + fmtArea(areaM2({ area: draft.area })) + ' · <button class="link" data-a="redraw">Redraw the area</button><br>' +
      (draft.sheet && GC.plan ? 'Plan sheet ' + esc(GC.plan.sheetLabel(draft.sheet)) + (sheetHolds(draft) ? '' : ' <b class="pm-warn">(the area goes outside it)</b>') + ' · <button class="link" data-a="resheet">Change the plan sheet</button>' : 'No plan sheet · <button class="link" data-a="resheet">Add a plan sheet</button>') + '</p>' +
      (T.pte ? '<h3 class="pm-part">Part A · Permit details <small>(completed by the Permit Requester)</small></h3>' : '') +
      '<div class="pm-grid">' + COMMON.filter(function (c) { return draft.type !== 'nogo' || c.k === 'title'; }).map(function (c) { return fieldHtml(T.pte && PTE_LABEL[c.k] ? Object.assign({}, c, { n: PTE_LABEL[c.k] }) : c, v[c.k]); }).join('') +
      fieldHtml({ k: 'from', n: draft.type === 'nogo' ? 'In force from' : 'Valid from', t: 'when' }, toInput(from)) +
      fieldHtml({ k: 'to', n: draft.type === 'nogo' ? 'Until (empty: until lifted)' : 'Valid until', t: 'when' }, toInput(to)) +
      T.fields.map(function (x) { return fieldHtml(x, f[x.k] != null ? f[x.k] : T.pte && !editing ? pteDefault(x.k, draft) : f[x.k]); }).join('') + '</div>' +
      (T.pte ? PTE.sadHtml(f) : '') +
      fieldHtml({ k: 'scope', n: draft.type === 'nogo' ? 'Description' : T.pte ? 'Scope of works (as per referenced SWMS and attached plans / drawings / sketches)' : 'Work to be done', t: 'area' }, v.scope) +
      (T.pte ? '<h3 class="pm-part">Part B · Pre-excavation verification and hazard controls <small>(completed by the Permit Requester)</small></h3>' + PTE.partBHtml(f) + '<h3>Services within the permit boundary</h3>' + PTE.svcHtml(f) : '') +
      fieldHtml({ k: 'conditions', n: T.pte ? 'Further site specific precautions to be taken' : 'Conditions / controls', t: 'area' }, v.conditions) +
      (draft.type === 'nogo' ? '' : T.pte ? '<p class="hint">Daily excavation inspection (Part J) is due each day before work. The permit is valid for 7 days from issue and can be revalidated (Part G) up to 28 days.</p>' : '<label class="opt"><input type="checkbox" id="pf-reval"' + (reval ? ' checked' : '') + '> Re-check every day before work starts (checklist and signature)</label>') +
      '<h3>Clash check</h3><div id="pf-clash"></div>' +
      '<p class="hint" id="pf-err"></p>' +
      '<div class="actions"><button class="btn" data-a="no">Cancel</button><button class="btn primary" data-a="ok">' + (editing ? 'Save changes' : 'Submit for approval') + '</button></div></div>';
    GC.modal(html, function (el, close) {
      var q = function (s) { return el.querySelector(s); };
      var read = function () {
        var o = { f: {} };
        COMMON.forEach(function (c) { var x = readField(el, c); if (x !== undefined) o[c.k] = x; });
        o.from = fromInput(q('#pf-from').value); o.to = fromInput(q('#pf-to').value);
        o.scope = q('#pf-scope').value.trim(); o.conditions = q('#pf-conditions').value.trim();
        o.revalidate = T.pte ? true : q('#pf-reval') ? q('#pf-reval').checked : false;
        T.fields.forEach(function (x) { o.f[x.k] = readField(el, x); });
        if (T.pte) PTE.read(el, o.f);
        return o;
      };
      if (T.pte) PTE.bindForm(el);
      var paintClash = function () { var o = read(); q('#pf-clash').innerHTML = clashHtml(clashes({ id: draft.id, type: draft.type, area: draft.area, from: o.from, to: o.to, f: o.f })); };
      paintClash();
      ['#pf-from', '#pf-to', '#pf-bydaDate', '#pf-byda'].forEach(function (s) { if (q(s)) q(s).addEventListener('change', paintClash); });
      q('[data-a=redraw]').onclick = function () { draft.values = Object.assign({}, v, read(), { no: v.no }); close(); drawArea(draft); };
      q('[data-a=resheet]').onclick = function () { draft.values = Object.assign({}, v, read(), { no: v.no }); close(); sheetStep(draft, true); };
      q('[data-a=no]').onclick = close;
      q('[data-a=ok]').onclick = function () {
        var o = read(), err = '';
        if (!o.title) err = 'Give the permit a title.';
        else if (draft.type !== 'nogo' && !o.to) err = 'Set when the permit ends.';
        else if (o.to && o.from && o.to <= o.from) err = 'The end must be after the start.';
        else if (T.pte) err = PTE.check(o.f);
        if (err) { q('#pf-err').textContent = err; q('#pf-err').classList.add('fail'); return; }
        close();
        var cl = clashes({ id: draft.id, type: draft.type, area: draft.area, from: o.from, to: o.to, f: o.f });
        if (draft.sheet) o.sheet = draft.sheet;
        if (editing) { saveEdit(draft, o); return; }
        var l = layer(), p = Object.assign({ id: Ink.uid(), no: number(draft.type), type: draft.type, area: draft.area, created: Date.now(), log: [] }, o);
        p = commit(l, p, ev('raise', { clashes: cl.length }));
        GC.toast('Permit ' + p.no + ' raised.' + (team() && !isAdmin() ? ' A team admin approves it next.' : ' Approve it when ready.'), null, 6000);
        sheet(p.id);
      };
    });
  }
  function saveEdit(draft, o) {
    var x = find(draft.id); if (!x) return;
    var p = x.p, s = stage(p), re = s === 'approved' || s === 'active' || s === 'suspended' || s === 'rejected';
    var changed = Object.keys(o).filter(function (k) { return JSON.stringify(o[k]) !== JSON.stringify(p[k]); });
    if (JSON.stringify(draft.area) !== JSON.stringify(p.area)) changed.push('area');
    if (!changed.length) { sheet(p.id); return; }
    if (changed.length === 1 && changed[0] === 'sheet') re = false; // only the plan sheet's framing: no new approval
    changed = changed.map(function (k) { return k === 'sheet' ? 'plan sheet' : k; });
    var go = function () {
      commit(x.l, p, ev('edit', { what: changed.join(', '), reapprove: re || undefined }), Object.assign({}, o, { area: draft.area }));
      if (re) GC.toast(p.no + ' changed: it needs approving again.', null, 5000);
      sheet(p.id);
    };
    if (re && s !== 'rejected') GC.confirm('Send back for approval?', 'Changing a permit that is already approved or issued sends it back for approval. Work stops under it until it is approved again.', 'Change it').then(function (ok) { if (ok) go(); else sheet(p.id); });
    else go();
  }

  // ---------- signatures ----------
  function sigPad(box) {
    var W = 600, H = 200, cv = document.createElement('canvas'); cv.width = W; cv.height = H; cv.className = 'pm-sig';
    var x = cv.getContext('2d'), inked = false, down = false, lastP = null;
    x.lineWidth = 3.2; x.lineCap = 'round'; x.lineJoin = 'round'; x.strokeStyle = '#111'; x.fillStyle = '#111';
    var pos = function (e) { var r = cv.getBoundingClientRect(); return [(e.clientX - r.left) * W / r.width, (e.clientY - r.top) * H / r.height]; };
    cv.addEventListener('pointerdown', function (e) { e.preventDefault(); try { cv.setPointerCapture(e.pointerId); } catch (er) { /* ignore */ } down = true; lastP = pos(e); x.beginPath(); x.arc(lastP[0], lastP[1], 1.6, 0, 7); x.fill(); inked = true; box.classList.add('inked'); });
    cv.addEventListener('pointermove', function (e) { if (!down) return; e.preventDefault(); var q = pos(e); x.beginPath(); x.moveTo(lastP[0], lastP[1]); x.lineTo(q[0], q[1]); x.stroke(); lastP = q; });
    var up = function () { down = false; }; cv.addEventListener('pointerup', up); cv.addEventListener('pointercancel', up);
    box.appendChild(cv);
    var clr = document.createElement('button'); clr.className = 'link pm-sigclear'; clr.textContent = 'Clear'; clr.type = 'button';
    clr.onclick = function () { x.clearRect(0, 0, W, H); inked = false; box.classList.remove('inked'); }; box.appendChild(clr);
    return {
      empty: function () { return !inked; },
      data: function () { var c = document.createElement('canvas'); c.width = 300; c.height = 100; c.getContext('2d').drawImage(cv, 0, 0, 300, 100); return c.toDataURL('image/png'); }
    };
  }

  /** One step of the permit's life. o: { title, sub, check, notes (label), need ('note'), photos, sig (label), name (label),
      nameVal, review (clash list: must be ticked), conditions (approver adds), ok, danger } → Promise of the entry fields. */
  function caRow() { return '<div class="pm-ca-row"><input type="text" data-k="obs" placeholder="Observation"><input type="text" data-k="act" placeholder="Action"><input type="text" data-k="owner" placeholder="Owner"><input type="date" data-k="due" aria-label="Due date"></div>'; }
  function step(o) {
    return new Promise(function (res) {
      var photos = [], done = false;
      var html = '<div class="pm pm-step"><h2>' + esc(o.title) + '</h2>' + (o.sub ? '<p class="sub">' + esc(o.sub) + '</p>' : '') +
        (o.review ? '<h3>Clash check</h3>' + clashHtml(o.review) + (o.review.length ? '<label class="opt pm-must"><input type="checkbox" id="ps-rev"> I have reviewed these clashes and the controls cover them</label>' : '') : '') +
        (o.flags && o.flags.length ? '<h3>Answered N in Part B</h3><ul class="pm-clash">' + o.flags.map(function (it) { return '<li class="' + (it.atl ? 'stop' : 'warn') + '"><span>✗</span><div><b>' + (it.i + 1) + '. ' + esc(it.q) + '</b>' + (it.atl ? '<small>Above the line</small>' : '') + '</div></li>'; }).join('') + '</ul>' : '') +
        (o.check && o.check.length ? '<h3>' + esc(o.checkTitle || 'Checklist') + '</h3><div class="pm-check">' + o.check.map(function (c, i) { return '<label><input type="checkbox" data-c="' + i + '"> ' + esc(c) + '</label>'; }).join('') + '</div>' : '') +
        (o.name ? '<label class="field">' + esc(o.name) + '<input type="text" id="ps-name" value="' + esc(o.nameVal || '') + '"></label>' : '') +
        (o.role ? '<label class="field">' + esc(o.role) + '<input type="text" id="ps-role"></label>' : '') +
        (o.conditions ? '<label class="field">Extra conditions (added to the permit)<textarea id="ps-cond" rows="2"></textarea></label>' : '') +
        (o.notes ? '<label class="field">' + esc(o.notes) + '<textarea id="ps-note" rows="2"></textarea></label>' : '') +
        (o.actions ? '<h3>Corrective actions <small>(if any)</small></h3><div class="pm-ca" id="ps-ca">' + caRow() + '</div><button class="btn" type="button" data-a="ca-add">+ Another</button>' : '') +
        (o.photos ? '<h3>Photos</h3><div class="pm-photos" id="ps-ph"></div>' : '') +
        (o.sig ? '<h3>' + esc(o.sig) + '</h3><div class="pm-sigbox" id="ps-sig"><span class="pm-sighint">Sign here with a finger or the Pencil</span></div>' : '') +
        '<p class="hint" id="ps-err"></p><div class="actions"><button class="btn" data-a="no">Cancel</button><button class="btn ' + (o.danger ? 'danger' : 'primary') + '" data-a="ok">' + esc(o.ok) + '</button></div></div>';
      GC.modal(html, function (el, close) {
        var q = function (s) { return el.querySelector(s); }, pad = o.sig ? sigPad(q('#ps-sig')) : null;
        var paintPh = function () { GC.photos.strip(q('#ps-ph'), photos, { onAdd: function () { GC.photos.pick().then(function (refs) { photos = photos.concat(refs); paintPh(); }); }, onChange: function (left) { photos = left; paintPh(); } }); };
        if (o.photos) paintPh();
        if (q('[data-a=ca-add]')) q('[data-a=ca-add]').onclick = function () { q('#ps-ca').insertAdjacentHTML('beforeend', caRow()); };
        q('[data-a=no]').onclick = close;
        q('[data-a=ok]').onclick = function () {
          var err = '', ticks = [].map.call(el.querySelectorAll('[data-c]'), function (c) { return c.checked; });
          var name = q('#ps-name') ? q('#ps-name').value.trim() : '', note = q('#ps-note') ? q('#ps-note').value.trim() : '';
          if (q('#ps-rev') && !q('#ps-rev').checked) err = 'Tick that you have reviewed the clashes.';
          else if (ticks.some(function (t) { return !t; })) err = 'Tick every checklist item (stop and fix anything that is not right).';
          else if (o.name && !name) err = 'Enter the name.';
          else if (o.need === 'note' && !note) err = 'Give a reason.';
          else if (pad && pad.empty()) err = 'A signature is needed.';
          if (err) { q('#ps-err').textContent = err; q('#ps-err').classList.add('fail'); return; }
          var out = {}; // read everything before closing (closing empties the dialog)
          if (ticks.length) out.check = ticks;
          if (name) out.name = name;
          if (q('#ps-role') && q('#ps-role').value.trim()) out.role = q('#ps-role').value.trim();
          if (note) out.note = note;
          if (q('#ps-cond') && q('#ps-cond').value.trim()) out.cond = q('#ps-cond').value.trim();
          if (photos.length) out.photos = photos;
          if (pad) out.sig = pad.data();
          if (o.review) out.clashes = o.review.length;
          if (o.actions) { var ca = [].map.call(el.querySelectorAll('.pm-ca-row'), function (rw) { var g = function (k) { return rw.querySelector('[data-k=' + k + ']').value.trim(); }; return { obs: g('obs'), act: g('act'), owner: g('owner'), due: g('due') }; }).filter(function (c) { return c.obs || c.act; }); if (ca.length) out.ca = ca; }
          done = true; close();
          res(out);
        };
      }, function () { if (!done) res(null); });
    });
  }

  // ---------- the permit sheet ----------
  function actionsFor(p) {
    var s = status(p), st = s.stage, nogo = p.type === 'nogo', out = [], adminOk = isAdmin(), signed = !team() || (GC.cloud && GC.cloud.signedIn && GC.cloud.signedIn());
    if (st === 'raised' && !approveBlock(p)) { out.push(['approve', nogo ? 'Approve no-go zone' : 'Approve', 'primary']); out.push(['reject', 'Reject', '']); }
    if (st === 'approved' && !nogo && s.k !== 'expired') out.push(['issue', 'Issue on site', 'primary']);
    if (st === 'active' && !nogo) {
      if (s.k === 'recheck') out.push(['revalidate', p.type === 'dig' ? 'Daily inspection (Part J)' : 'Daily re-check', 'primary']);
      else if (p.type === 'dig') out.push(['revalidate', 'Daily inspection (Part J)', '']);
      if (p.type === 'dig' && (p.log || []).filter(function (e) { return e.act === 'extend'; }).length < 3) out.push(['extend', 'Revalidate (Part G)', s.k === 'expired' || s.k === 'soon' ? 'primary' : '']);
      if (p.type === 'dig') out.push(['transfer', 'Transfer (Part H)', '']);
      if (s.k !== 'expired') out.push(['signon', 'Crew sign on', s.k === 'recheck' ? '' : 'primary']);
      out.push(['suspend', 'Suspend', '']); out.push(['close', 'Close out', '']);
    }
    if (st === 'suspended') { out.push(['resume', 'Resume', 'primary']); out.push(['close', 'Close out', '']); }
    if (nogo && st === 'approved') out.push(['close', 'Lift no-go zone', '']);
    if (st !== 'closed' && st !== 'cancelled' && canEdit(p)) out.push(['edit', 'Change', '']);
    if ((st === 'raised' || st === 'rejected' || st === 'approved') && canEdit(p)) out.push(['cancel', 'Cancel permit', '']);
    out.push(['note', 'Add note / photo', '']);
    if (!signed) out = out.filter(function (a) { return a[0] === 'note'; });
    if (!GC.advanced()) out = out.filter(function (a) { return a[0] === 'signon' || a[0] === 'note'; }); // simple mode: crew read and sign on
    return out.filter(function (a) { return !(a[0] === 'edit' || a[0] === 'cancel') || adminOk || mine(p); });
  }
  function rows(p) {
    var T = TYPES[p.type] || TYPES.dig, r = [['Type', T.n], [p.type === 'nogo' ? 'In force' : 'Valid', span(p)], ['Area', fmtArea(areaM2(p))]], lt = lotsOf(p);
    if (lt.length) r.push([lt.length === 1 ? 'Lot' : 'Lots', lt.length === 1 ? GC.lots.label(lt[0]) : lt.join(', ')]);
    if (p.holder) r.push(['Holder', p.holder]); if (p.company) r.push(['Company / crew', p.company]);
    T.fields.forEach(function (f) { var v = p.f && p.f[f.k]; if (v == null || v === '' || (v.length === 0) || typeof v === 'object' && !Array.isArray(v)) return; r.push([f.n, Array.isArray(v) ? v.join(', ') : String(v)]); });
    if (T.pte && p.f) {
      var sd = p.f.sad || {}; if (sd.over || sd.under || sd.plant || sd.w != null || sd.d != null) r.push(['Safe approach distances', [sd.over ? 'overhead' : '', sd.under ? 'underground' : ''].filter(Boolean).join(' and ') + (sd.plant ? ' · ' + sd.plant : '') + (sd.w != null ? ' · ' + sd.w + ' mm wide' : '') + (sd.d != null ? ' · ' + sd.d + ' mm deep' : '')]);
      if (p.f.b) r.push(['Part B', PTE.summary(p.f)]);
      var sv = p.f.svc || {}, pres = Object.keys(sv).filter(function (k) { return sv[k].present === 'Y'; }).map(function (k) { return k === 'Other' && p.f.svcOther ? p.f.svcOther : k; });
      if (pres.length) r.push(['Services present', pres.join(', ')]);
      var ex = last(p, 'issue'), nx = (p.log || []).filter(function (e) { return e.act === 'extend'; }).length;
      if (ex) r.push(['Revalidations (Part G)', nx + ' of 3 · at most until ' + PTE.dmy(ex.t + PTE.MAX_DAYS * DAY)]);
    }
    if (p.revalidate && p.type !== 'nogo') r.push([T.pte ? 'Daily excavation inspection' : 'Daily re-check', 'Yes']);
    if (p.sheet && GC.plan) r.push(['Plan sheet', GC.plan.sheetLabel(p.sheet) + ' (last page of the PDF permit)']);
    var c = centre(p); if (c) r.push(['Centre', c.lat.toFixed(6) + ', ' + c.lng.toFixed(6)]);
    return r;
  }
  function sheet(id) {
    var x = find(id); if (!x) { GC.toast('That permit is not in this project.', 'err'); return; }
    var l = x.l, p = x.p, s = status(p), T = TYPES[p.type] || TYPES.dig, cl = s.done ? [] : clashes(p), log = sorted(p), acts = actionsFor(p), ro = l.locked;
    var issue = last(p, 'issue'), ons = log.filter(function (e) { return e.act === 'signon'; }), pics = [];
    log.forEach(function (e) { (e.photos || []).forEach(function (r) { pics.push(r); }); });
    var html = '<div class="pm pm-sheet"><div class="pm-head"><span class="pm-badge" style="--c:' + s.c + '">' + esc(s.n) + '</span><h2>' + esc(p.no) + '</h2></div>' +
      '<p class="pm-title">' + esc(p.title || T.n) + '</p>' +
      (ro ? '<p class="hint">This permits layer is locked: unlock it in Layers to change permits.</p>' : '<div class="pm-acts">' + acts.map(function (a) { return '<button class="btn ' + a[2] + '" data-act="' + a[0] + '">' + esc(a[1]) + '</button>'; }).join('') + '</div>' + (GC.advanced() ? '' : '<p class="hint">Approving, issuing, suspending and closing permits are in Advanced mode (Settings).</p>')) +
      (s.stage === 'raised' && approveBlock(p) ? '<p class="hint">' + esc(approveBlock(p)) + '</p>' : '') +
      nextHtml(p, acts, ro) + (p.type === 'dig' && global.PTE ? partsHtml(p, acts, ro) : '') +
      docsHtml(p, ro) +
      (s.done ? '' : '<h3>Clash check</h3>' + clashHtml(cl)) +
      (function () { var as = assets(p); return '<h3>Assets in and near the area' + (as.length ? ' (' + as.length + ')' : '') + '</h3>' + assetsHtml(as); })() +
      '<h3>Details</h3><table class="gb-data pm-rows">' + rows(p).map(function (r) { return '<tr><td>' + esc(r[0]) + '</td><td>' + esc(r[1]) + '</td></tr>'; }).join('') + '</table>' +
      (p.scope ? '<h3>' + (p.type === 'nogo' ? 'Description' : 'Work to be done') + '</h3><p class="pm-text">' + esc(p.scope) + '</p>' : '') +
      (p.conditions ? '<h3>Conditions / controls</h3><p class="pm-text">' + esc(p.conditions) + '</p>' : '') +
      (issue && issue.check ? '<h3>Checklist at issue</h3><div class="pm-done">' + T.check.map(function (c, i) { return '<div>' + (issue.check[i] ? '☑' : '☐') + ' ' + esc(c) + '</div>'; }).join('') + '</div>' : '') +
      (ons.length ? '<h3>Crew signed on (' + ons.length + ')</h3><div class="pm-crew">' + ons.map(function (e) { return '<div><img alt="" src="' + esc(e.sig || '') + '"><b>' + esc(e.name || e.by) + '</b><small>' + esc((e.role ? e.role + ' · ' : '') + GC.fmtTime(e.t)) + '</small></div>'; }).join('') + '</div>' : '') +
      (pics.length ? '<h3>Photos</h3><div id="pm-ph"></div>' : '') +
      '<h3>History</h3><ol class="pm-log">' + log.slice().reverse().map(function (e) {
        return '<li><b>' + esc(ACT[e.act] || e.act) + '</b> <span>' + esc((e.name && e.name !== e.by ? e.name + ' · ' : '') + 'by ' + e.by + ' · ' + GC.fmtTime(e.t)) + '</span>' +
          (e.note ? '<p>' + esc(e.note) + '</p>' : '') + (e.cond ? '<p>Conditions added: ' + esc(e.cond) + '</p>' : '') + (e.what ? '<p>Changed: ' + esc(e.what) + (e.reapprove ? ' (needs approving again)' : '') + '</p>' : '') +
          (e.clashes ? '<p>' + e.clashes + ' clash' + (e.clashes > 1 ? 'es' : '') + (e.act === 'raise' ? ' found' : ' reviewed') + '</p>' : '') + (e.sig && e.act !== 'signon' ? '<img class="pm-logsig" alt="Signature" src="' + esc(e.sig) + '">' : '') + '</li>';
      }).join('') + '</ol>' +
      '<div class="actions"><button class="btn" data-a="map">Show on map</button>' + (p.type === 'dig' && global.PTE ? '<button class="btn" data-a="docx">Permit to Excavate (Word)</button>' : '') + '<button class="btn" data-a="pdf">PDF permit</button><span class="spacer"></span><button class="btn primary" data-a="done">Done</button></div></div>';
    GC.modal(html, function (el, close) {
      $('modal').classList.add('wide');
      var q = function (s2) { return el.querySelector(s2); };
      if (q('#pm-ph')) GC.photos.strip(q('#pm-ph'), pics, { meta: { name: p.no } });
      q('[data-a=done]').onclick = close;
      q('[data-a=map]').onclick = function () { close(); showOnMap(p); };
      q('[data-a=pdf]').onclick = function () { pdf(p.id); };
      if (q('[data-a=docx]')) q('[data-a=docx]').onclick = function () { docx(p.id); };
      [].forEach.call(el.querySelectorAll('.pm-clash [data-ref]'), function (li) { li.onclick = function () { sheet(li.getAttribute('data-ref')); }; });
      [].forEach.call(el.querySelectorAll('[data-act]'), function (b) { b.onclick = function () { act(b.getAttribute('data-act'), p.id); }; });
      bindDocs(el, p.id);
    }, function () { $('modal').classList.remove('wide'); });
  }

  // ---------- what happens next, and (Permit to Excavate) each Part with who signed it ----------
  /** The next step of a permit: who does what, and the button for it when this person can do it now. */
  function nextOf(p) {
    var s = status(p), st = s.stage, dig = p.type === 'dig', P = function (x) { return dig ? ' (' + x + ')' : ''; };
    if (st === 'raised') return { a: 'approve', t: 'Waiting for the Permit Issuer to approve' + P('Part C'), d: dig ? 'The issuer reviews the clash check and Part B, ticks the six confirmations and signs.' : 'A team admin or the owner reviews the clash check and approves.' };
    if (st === 'rejected') return { t: 'Rejected', d: 'Change it and submit again, or cancel it.' };
    if (st === 'approved') return s.k === 'expired' ? { t: 'Expired before it was issued', d: 'Raise a new permit.' } : { a: 'issue', t: 'Approved: issue it on site' + P('Part D'), d: dig ? 'The Permit Acceptor reads Part D, accepts the conditions and signs.' : 'Walk the area with the crew; the receiver signs.' };
    if (st === 'suspended') return { a: 'resume', t: 'Suspended', d: 'Re-check the area before work restarts.' };
    if (st === 'closed') return { t: 'Closed', d: dig ? 'Parts E and F are signed.' : 'Handed back.' };
    if (st === 'cancelled') return { t: 'Cancelled', d: '' };
    if (s.k === 'expired') return dig ? { a: 'extend', t: 'Expired ' + fmtDay(p.to) + ': revalidate or close out', d: 'Revalidate for 7 more days (Part G, up to 28 days from issue), or close out (Parts E and F).' } : { a: 'close', t: 'Expired: close it out', d: '' };
    if (s.k === 'recheck') return { a: 'revalidate', t: dig ? 'Daily excavation inspection due today (Part J)' : 'Daily re-check due today', d: dig ? 'A competent person checks the nine criteria and signs before work starts.' : 'Check the conditions still hold before work starts.' };
    if (s.k === 'soon') return { a: dig ? 'extend' : 'close', t: 'Expires ' + fmtDay(p.to), d: dig ? 'Revalidate (Part G) to keep working, or close out when finished.' : 'Close it out when finished.' };
    return { a: 'signon', t: 'Active until ' + fmtDay(p.to), d: dig ? 'Workers sign on (Part I). Daily inspection each day (Part J); close out (Parts E and F) when finished.' : 'Crew sign on before working.' };
  }
  function nextHtml(p, acts, ro) {
    var n = nextOf(p), can = !ro && n.a && acts.some(function (a) { return a[0] === n.a; });
    return '<div class="pm-next' + (can ? ' go' : '') + '"><div><b>' + esc(n.t) + '</b>' + (n.d ? '<small>' + esc(n.d) + '</small>' : '') + '</div>' +
      (can ? '<button class="btn primary" data-act="' + n.a + '">' + esc((acts.filter(function (a) { return a[0] === n.a; })[0] || [])[1] || 'Next') + '</button>' : '') + '</div>';
  }
  /** The Permit to Excavate's Parts: done (who signed, when) or still to sign, each with its button when it can be signed now. */
  function partsHtml(p, acts, ro) {
    var R = PTE.record(p), raised = first(p, 'raise'), can = function (a) { return !ro && acts.some(function (x) { return x[0] === a; }); };
    var who = function (e) { return e ? (e.name || e.by || '') + ' · ' + PTE.dmy(e.t) : ''; };
    var parts = [
      ['A–B', 'Permit details and pre-excavation checks', 'Permit Requester', raised, null],
      ['C', 'Permit issue', 'Permit Issuer', R.approve, 'approve'],
      ['D', 'Permit acceptance', 'Permit Acceptor', R.issue, 'issue'],
      ['I', 'Workers signed on', R.crew.length + ' worker' + (R.crew.length === 1 ? '' : 's'), R.crew.length ? R.crew[R.crew.length - 1] : null, 'signon', true],
      ['J', 'Daily excavation inspection', R.daily.length + ' inspection' + (R.daily.length === 1 ? '' : 's'), R.daily.length ? R.daily[R.daily.length - 1] : null, 'revalidate', true],
      ['G', 'Revalidation', R.extend.length + ' of 3', R.extend.length ? R.extend[R.extend.length - 1] : null, 'extend', true],
      ['H', 'Transfer', R.transfer.length ? R.transfer.length + ' transfer' + (R.transfer.length === 1 ? '' : 's') : 'only if needed', R.transfer.length ? R.transfer[R.transfer.length - 1] : null, 'transfer', true],
      ['E', 'Cancellation (acceptor)', 'Permit Acceptor', R.closeA, 'close'],
      ['F', 'Cancellation (issuer)', 'Permit Issuer', R.closeI ? { name: R.closeI.name, t: R.closeA.t } : null, R.closeA ? null : 'close']];
    return '<h3>Permit to Excavate · Parts</h3><div class="pm-parts">' + parts.map(function (x) {
      var done = !!x[3], again = x[5], b = x[4] && can(x[4]) && (!done || again);
      return '<div class="pm-part-row' + (done ? ' done' : '') + '"><span class="pm-pt">' + x[0] + '</span><div class="grow"><b>' + esc(x[1]) + '</b><small>' + esc(done ? (again ? x[2] + ' · last: ' : '') + who(x[3]) : x[2] + ' · to sign') + '</small></div>' +
        (done && !again ? '<span class="pm-ok-tick" aria-label="Signed">✓</span>' : '') + (b ? '<button class="btn' + (done ? '' : ' primary') + '" data-act="' + x[4] + '">' + (done ? 'Again' : 'Sign') + '</button>' : '') + '</div>';
    }).join('') + '</div>';
  }

  // ---------- documents attached to a permit (SWMS, Before You Dig plans and drawings, other permits) ----------
  // Kept like photos (IndexedDB "_photos", synced to the team cloud and backed up with the project); the permit keeps
  // small references: docs: [{ id, name, cat, type, size, t, by, doc: true }].
  var DOC_CATS = [['swms', 'SWMS / Work Pack'], ['byd', 'Before You Dig plans and drawings'], ['permit', 'Other permits and reports (isolation, confined space, engineer’s report)']];
  var DOC_ACCEPT = '.pdf,.doc,.docx,.xls,.xlsx,.dwg,.dxf,image/*,application/pdf';
  function catName(c) { return (DOC_CATS.filter(function (x) { return x[0] === c; })[0] || [0, 'Other'])[1]; }
  function fmtSize(n) { return n >= 1048576 ? (n / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(n / 1024)) + ' KB'; }
  function docsHtml(p, ro) {
    var docs = p.docs || [], st = stage(p), edit = !ro && GC.advanced() && st !== 'closed' && st !== 'cancelled';
    return '<h3>Attached documents' + (docs.length ? ' (' + docs.length + ')' : '') + '</h3>' +
      (docs.length ? DOC_CATS.concat([['', 'Other']]).map(function (c) {
        var ds = docs.filter(function (d) { return (d.cat || '') === c[0] || (!c[0] && !DOC_CATS.some(function (x) { return x[0] === d.cat; })); });
        return ds.length ? '<div class="pm-docs"><small>' + esc(c[1]) + '</small>' + ds.map(function (d) {
          return '<div class="pm-doc"><span class="pm-doc-ic">' + (/pdf/i.test(d.type || d.name) ? 'PDF' : /word|docx?$/i.test(d.type + ' ' + d.name) ? 'DOC' : /sheet|xlsx?$/i.test(d.type + ' ' + d.name) ? 'XLS' : /image/.test(d.type) ? 'IMG' : 'FILE') + '</span>' +
            '<div class="grow"><b>' + esc(d.name) + '</b><small>' + esc(fmtSize(d.size || 0) + ' · ' + (d.by || '') + ' · ' + fmtDay(d.t)) + '</small></div>' +
            '<button class="btn" data-doc="open" data-id="' + esc(d.id) + '">Open</button>' + (edit ? '<button class="btn" data-doc="del" data-id="' + esc(d.id) + '" aria-label="Remove ' + esc(d.name) + '">✕</button>' : '') + '</div>';
        }).join('') + '</div>' : '';
      }).join('') + '<button class="btn" data-doc="zip">Download all (ZIP)</button>' : '<p class="hint">None yet.' + (edit ? ' Attach the SWMS / Work Pack, Before You Dig plans and drawings, and other permits.' : '') + '</p>') +
      (edit ? ' <button class="btn" data-doc="add">+ Attach documents</button>' : '');
  }
  function docLines(p) { return (p.docs || []).map(function (d) { return catName(d.cat).split(' (')[0] + ': ' + d.name + ' (' + fmtSize(d.size || 0) + ', attached by ' + (d.by || '') + ' ' + fmtDay(d.t) + ')'; }); }
  function docBlob(d) { return Store.getFile(GC.project.id, '_photos', d.id + '.jpg').then(function (b) { if (!b) throw new Error('“' + d.name + '” is not on this device yet: it comes with the next sync.'); return new Blob([b], { type: d.type || 'application/octet-stream' }); }); }
  /** Picks files and stores them; resolves the new references (category chosen first). */
  function addDocs(cat) {
    return new Promise(function (res) {
      var inp = document.createElement('input'); inp.type = 'file'; inp.multiple = true; inp.accept = DOC_ACCEPT; inp.style.display = 'none';
      inp.onchange = function () {
        var fs = Array.prototype.slice.call(inp.files || []); document.body.removeChild(inp); if (!fs.length) { res([]); return; }
        var big = fs.filter(function (f) { return f.size > 60 * 1048576; }); if (big.length) { GC.toast(big[0].name + ' is over 60 MB: too large to attach.', 'err', 7000); fs = fs.filter(function (f) { return big.indexOf(f) < 0; }); }
        GC.busy('Attaching ' + fs.length + (fs.length === 1 ? ' document…' : ' documents…'));
        var u = me(), out = [];
        fs.reduce(function (ch, f) { return ch.then(function () { return f.arrayBuffer().then(function (buf) { var d = { id: Ink.uid(), name: f.name, cat: cat, type: f.type || '', size: f.size, t: Date.now(), by: u.name, doc: true }; return Store.putFile(GC.project.id, '_photos', d.id + '.jpg', buf).then(function () { out.push(d); }); }); }); }, Promise.resolve())
          .then(function () { GC.busy(null); res(out); }, function (e) { GC.busy(null); GC.toast('Could not attach: ' + e.message, 'err'); res(out); });
      };
      document.body.appendChild(inp); inp.click();
    });
  }
  function bindDocs(el, id) {
    [].forEach.call(el.querySelectorAll('[data-doc]'), function (b) {
      b.onclick = function () {
        var x = find(id); if (!x) return; var p = x.p, k = b.getAttribute('data-doc'), d = (p.docs || []).filter(function (q) { return q.id === b.getAttribute('data-id'); })[0];
        if (k === 'open' && d) docBlob(d).then(function (bl) { GC.saveBlob(bl, d.name); }, function (e) { GC.toast(e.message, 'err', 7000); });
        else if (k === 'del' && d) GC.confirm('Remove document', 'Remove “' + d.name + '” from ' + p.no + '? It stays in the permit’s history.', 'Remove', true).then(function (yes) { if (!yes) return; var c = find(id); commit(c.l, c.p, ev('detach', { note: d.name, doc: d.id }), { docs: (c.p.docs || []).filter(function (q) { return q.id !== d.id; }) }); sheet(id); });
        else if (k === 'zip') { GC.busy('Packing the documents…'); var z = new JSZip(), seen = {}; Promise.all((p.docs || []).map(function (q) { return docBlob(q).then(function (bl) { var n = catName(q.cat).split(' (')[0].replace(/[\\/:*?"<>|]+/g, '') + '/' + q.name; while (seen[n]) n = n.replace(/(\.[^.]*)?$/, ' (2)$1'); seen[n] = 1; z.file(n, bl); }); })).then(function () { return z.generateAsync({ type: 'blob' }); }).then(function (bl) { GC.busy(null); GC.saveBlob(bl, p.no + ' documents.zip'); }, function (e) { GC.busy(null); GC.toast(e.message, 'err', 7000); }); }
        else if (k === 'add') docDialog(function (cat) { addDocs(cat).then(function (ds) { if (!ds.length) return; var c = find(id); commit(c.l, c.p, ev('attach', { note: ds.map(function (q) { return q.name; }).join(', '), cat: cat }), { docs: (c.p.docs || []).concat(ds) }); GC.toast(ds.length + (ds.length === 1 ? ' document' : ' documents') + ' attached to ' + p.no + '.', 'ok'); sheet(id); }); sheet(id); }, function () { sheet(id); }); // the sheet comes back at once: a cancelled file picker tells nobody
      };
    });
  }
  /** Which kind of document: then the file picker (it must open from this tap). */
  function docDialog(pick, cancel) {
    GC.modal('<h2>Attach documents</h2><p class="sub">PDF, Word, Excel, drawings or photos, up to 60 MB each. They sync to the team with the permit.</p><div class="list pm-doccat">' +
      DOC_CATS.map(function (c) { return '<button class="btn" data-c="' + c[0] + '">' + esc(c[1]) + '</button>'; }).join('') + '</div><div class="actions"><button class="btn" data-a="no">Cancel</button></div>', function (el, close) {
      el.querySelector('[data-a=no]').onclick = function () { close(); cancel(); };
      [].forEach.call(el.querySelectorAll('[data-c]'), function (b) { b.onclick = function () { var c = b.getAttribute('data-c'); close(); pick(c); }; });
    });
  }

  // ---------- the PDF permit with its documents added at the end (SWMS first, then Before You Dig) ----------
  var DOC_ORDER = ['swms', 'byd', 'permit'];
  function docKind(d) { var t = (d.type || '') + ' ' + d.name; return /pdf/i.test(t) ? 'pdf' : /^image\//.test(d.type || '') || /\.(jpe?g|png|gif|webp|heic|heif|bmp)$/i.test(d.name) ? 'img' : ''; }
  /** The documents in the order they go into the PDF: SWMS / Work Pack, Before You Dig, other permits, the rest. */
  function pdfDocs(p) {
    var rank = function (d) { var i = DOC_ORDER.indexOf(d.cat); return i < 0 ? DOC_ORDER.length : i; };
    return (p.docs || []).map(function (d, i) { return { d: d, i: i }; }).sort(function (a, b) { return rank(a.d) - rank(b.d) || a.i - b.i; }).map(function (x) { return x.d; });
  }
  function loadPdfLib() {
    if (global.PDFLib) return Promise.resolve(global.PDFLib);
    return new Promise(function (res, rej) {
      var s = document.createElement('script'); s.src = 'vendor/pdflib/pdf-lib.min.js';
      s.onload = function () { res(global.PDFLib); };
      s.onerror = function () { rej(new Error('the PDF joiner could not be loaded (offline before it was saved on this device?)')); };
      document.head.appendChild(s);
    });
  }
  function canvasJpeg(cv) { return new Promise(function (res) { cv.toBlob(function (b) { res(b.arrayBuffer()); }, 'image/jpeg', 0.85); }); }
  /** Adds the documents to the end of the permit's PDF. Password-protected PDFs are drawn page by page (pdf.js opens
      them), photos and drawings saved as images get a page each; Word, Excel and CAD files cannot go in. */
  function joinDocs(blob, docs) {
    var added = [], skipped = [];
    return Promise.all([loadPdfLib(), blob.arrayBuffer()]).then(function (r) {
      var PL = r[0];
      return PL.PDFDocument.load(r[1]).then(function (out) {
        var font = null;
        var caption = function (pg, t) {
          return (font ? Promise.resolve(font) : out.embedFont(PL.StandardFonts.Helvetica).then(function (f) { font = f; return f; })).then(function (f) {
            pg.drawText(t.replace(/[^\x20-\x7e]/g, '-').slice(0, 110), { x: 28, y: pg.getHeight() - 22, size: 8, font: f, color: PL.rgb(0.36, 0.41, 0.38) });
          });
        };
        var rasterPdf = function (u8) {
          return GC.georef.loadPdfJs().then(function (pdfjs) { return pdfjs.getDocument({ data: u8, isEvalSupported: false }).promise; }).then(function (pd) {
            var n = pd.numPages, chain = Promise.resolve();
            for (var k = 1; k <= n; k++) (function (k) {
              chain = chain.then(function () { return pd.getPage(k); }).then(function (page) {
                var v1 = page.getViewport({ scale: 1 }), sc = Math.min(150 / 72, 2600 / Math.max(v1.width, v1.height)), v = page.getViewport({ scale: sc });
                var cv = document.createElement('canvas'); cv.width = Math.round(v.width); cv.height = Math.round(v.height);
                var cx = cv.getContext('2d'); cx.fillStyle = '#fff'; cx.fillRect(0, 0, cv.width, cv.height);
                return page.render({ canvasContext: cx, viewport: v }).promise.then(function () { return canvasJpeg(cv); }).then(function (jb) {
                  cv.width = cv.height = 0; page.cleanup();
                  return out.embedJpg(jb).then(function (im) { var pg = out.addPage([v1.width, v1.height]); pg.drawImage(im, { x: 0, y: 0, width: v1.width, height: v1.height }); });
                });
              });
            })(k);
            return chain.then(function () { pd.destroy(); });
          });
        };
        var addPdf = function (buf) {
          return PL.PDFDocument.load(buf, { ignoreEncryption: true }).then(function (src) {
            if (src.isEncrypted) return rasterPdf(new Uint8Array(buf.slice(0)));
            return out.copyPages(src, src.getPageIndices()).then(function (pages) { pages.forEach(function (pg) { out.addPage(pg); }); });
          }, function () { return rasterPdf(new Uint8Array(buf.slice(0))); });
        };
        var addImage = function (buf, d) {
          var jpg = /jpe?g/i.test(d.type || d.name), png = /png/i.test(d.type || d.name);
          var emb = jpg ? out.embedJpg(buf) : png ? out.embedPng(buf) : createImageBitmap(new Blob([buf], { type: d.type || '' })).then(function (bm) {
            var cv = document.createElement('canvas'); cv.width = bm.width; cv.height = bm.height; var cx = cv.getContext('2d'); cx.fillStyle = '#fff'; cx.fillRect(0, 0, cv.width, cv.height); cx.drawImage(bm, 0, 0);
            return canvasJpeg(cv).then(function (jb) { cv.width = cv.height = 0; return out.embedJpg(jb); });
          });
          return Promise.resolve(emb).then(function (im) {
            var land = im.width > im.height, W = land ? 841.89 : 595.28, H = land ? 595.28 : 841.89, m = 28, s = Math.min((W - 2 * m) / im.width, (H - 2 * m - 14) / im.height);
            var pg = out.addPage([W, H]); pg.drawImage(im, { x: (W - im.width * s) / 2, y: (H - 14 - im.height * s) / 2, width: im.width * s, height: im.height * s });
            return caption(pg, catName(d.cat).split(' (')[0] + ': ' + d.name);
          });
        };
        return docs.reduce(function (ch, d, n) {
          return ch.then(function () {
            GC.busy('Adding ' + d.name + ' (' + (n + 1) + ' of ' + docs.length + ')…');
            var kind = docKind(d), before = out.getPageCount();
            if (!kind) { skipped.push(d.name + ' (a ' + (/word|docx?$/i.test(d.type + ' ' + d.name) ? 'Word' : /sheet|xlsx?$/i.test(d.type + ' ' + d.name) ? 'Excel' : 'drawing or other') + ' file cannot go into a PDF)'); return; }
            return docBlob(d).then(function (b) { return b.arrayBuffer(); }).then(function (buf) { return kind === 'pdf' ? addPdf(buf) : addImage(buf, d); })
              .then(function () { added.push({ name: d.name, pages: out.getPageCount() - before }); },
                function (e) { while (out.getPageCount() > before) out.removePage(out.getPageCount() - 1); skipped.push(d.name + ' (' + (/not on this device/.test(e && e.message) ? 'not on this device yet' : 'could not be read') + ')'); });
          });
        }, Promise.resolve()).then(function () {
          GC.busy('Saving the PDF…');
          return out.save();
        }).then(function (bytes) { GC.busy(null); return { blob: new Blob([bytes], { type: 'application/pdf' }), pages: out.getPageCount(), added: added, skipped: skipped }; });
      });
    }, function (e) { GC.busy(null); throw e; });
  }
  /** The "PDF ready" dialog: tick the documents to add at the end (SWMS and Before You Dig ticked), then save. */
  function pdfReady(id, blob, name, pages) {
    var x = find(id), docs = x ? pdfDocs(x.p) : [];
    var row = function (d) {
      var k = docKind(d), on = k && (d.cat === 'swms' || d.cat === 'byd');
      return '<label class="opt' + (k ? '' : ' dis') + '"><input type="checkbox" data-d="' + esc(d.id) + '"' + (on ? ' checked' : '') + (k ? '' : ' disabled') + '><span><b>' + esc(d.name) + '</b><small>' + esc(catName(d.cat).split(' (')[0]) +
        (k ? '' : ' · a ' + (/word|docx?$/i.test(d.type + ' ' + d.name) ? 'Word' : /sheet|xlsx?$/i.test(d.type + ' ' + d.name) ? 'Excel' : 'drawing') + ' file cannot go into a PDF (it is in Download all (ZIP))') + '</small></span></label>';
    };
    GC.modal('<h2>Permit PDF ready</h2><p class="sub">' + esc(name) + ' · ' + (pages ? pages + ' pages · ' : '') + fmtSize(blob.size) + '</p>' +
      (docs.length ? '<div class="pm-pdfdocs"><h3>Add the attached documents at the end</h3><p class="hint">After the permit, in this order: SWMS / Work Pack first, then Before You Dig plans and drawings, then other permits and reports.</p>' + docs.map(row).join('') + '</div>' : '') +
      '<div class="actions"><button class="btn" data-a="back">Back to the permit</button><button class="btn primary" data-a="save">Save / Share</button></div>', function (el, close) {
      var save = el.querySelector('[data-a=save]'), ticked = function () { return [].filter.call(el.querySelectorAll('[data-d]'), function (c) { return c.checked; }).map(function (c) { return c.getAttribute('data-d'); }); };
      var label = function () { var n = ticked().length; save.textContent = n ? 'Add ' + n + (n === 1 ? ' document' : ' documents') + '…' : 'Save / Share'; };
      [].forEach.call(el.querySelectorAll('[data-d]'), function (c) { c.onchange = label; }); label();
      el.querySelector('[data-a=back]').onclick = function () { close(); sheet(id); };
      save.onclick = function () {
        var ids = ticked();
        if (!ids.length) { GC.saveBlob(blob, name); close(); sheet(id); return; }
        close();
        joinDocs(blob, docs.filter(function (d) { return ids.indexOf(d.id) >= 0; })).then(function (r) {
          GC.permits._lastPdf = r.blob;
          // a second tap to save: the share sheet only opens straight from a tap
          GC.modal('<h2>PDF with documents ready</h2><p class="sub">' + esc(name) + ' · ' + r.pages + ' pages · ' + fmtSize(r.blob.size) + '</p>' +
            '<div class="pm-done">' + (pages ? '<div>Permit: ' + pages + ' pages</div>' : '') + r.added.map(function (a) { return '<div>+ ' + esc(a.name) + ': ' + a.pages + (a.pages === 1 ? ' page' : ' pages') + '</div>'; }).join('') + '</div>' +
            (r.skipped.length ? '<p class="hint err">Not added: ' + esc(r.skipped.join('; ')) + '.</p>' : '') +
            '<div class="actions"><button class="btn" data-a="back">Back to the permit</button><button class="btn primary" data-a="save">Save / Share</button></div>', function (el2, close2) {
            el2.querySelector('[data-a=back]').onclick = function () { close2(); sheet(id); };
            el2.querySelector('[data-a=save]').onclick = function () { GC.saveBlob(r.blob, name); close2(); sheet(id); };
          });
        }, function (e) { GC.busy(null); GC.toast('Could not add the documents: ' + (e && e.message || e) + '. The permit PDF is unchanged.', 'err', 8000); pdfReady(id, blob, name, pages); });
      };
    });
  }

  /** Runs one action on a permit (the dialogs then record it in the log). */
  function act(a, id) {
    var x = find(id); if (!x) return;
    var p = x.p, T = TYPES[p.type] || TYPES.dig, back = function () { sheet(id); };
    var then = function (f) { return function (r) { if (!r) { back(); return; } var cur = find(id); if (!cur) return; f(r, cur.l, cur.p); back(); }; };
    if (a === 'edit') { form({ type: p.type, id: p.id, area: p.area, sheet: p.sheet, values: p }); return; }
    var X = p.type === 'dig' && global.PTE;
    if (X && act.pte(a, p, then)) return;
    if (a === 'approve') {
      var why = approveBlock(p); if (why) { GC.toast(why, 'err', 6000); return; }
      step({ title: 'Approve ' + p.no, sub: (team() ? '' : 'No team on this device, so you approve your own permits. ') + T.n + ' · ' + span(p), review: clashes(p), conditions: true, notes: 'Note (optional)', ok: 'Approve' })
        .then(then(function (r, l2, p2) { var c = r.cond; delete r.cond; commit(l2, p2, ev('approve', Object.assign(r, c ? { cond: c } : {})), c ? { conditions: (p2.conditions ? p2.conditions + '\n' : '') + c } : null); GC.toast(p.no + ' approved.' + (p.type === 'nogo' ? ' The no-go zone is in force.' : ' It can be issued on site.')); }));
      return;
    }
    if (a === 'reject') { step({ title: 'Reject ' + p.no, notes: 'Reason (the person who raised it sees this)', need: 'note', ok: 'Reject', danger: true }).then(then(function (r, l2, p2) { commit(l2, p2, ev('reject', r)); })); return; }
    if (a === 'issue') {
      step({ title: 'Issue ' + p.no + ' on site', sub: 'Walk the area with the crew, check each item, then the person receiving the permit signs.', check: T.check, name: 'Issued to (permit receiver)', nameVal: p.holder || '', notes: 'Note (optional)', photos: true, sig: 'Receiver signature', ok: 'Issue permit' })
        .then(then(function (r, l2, p2) { commit(l2, p2, ev('issue', r)); GC.toast(p.no + ' issued. The crew signs on next.'); }));
      return;
    }
    if (a === 'signon') { step({ title: 'Sign on to ' + p.no, sub: 'Each person working under the permit signs on: they have read it and understand the conditions.', name: 'Name', nameVal: '', role: 'Company / role', sig: 'Signature', ok: 'Sign on' }).then(then(function (r, l2, p2) { commit(l2, p2, ev('signon', r)); GC.toast((r.name || 'Crew member') + ' signed on.'); })); return; }
    if (a === 'revalidate') { step({ title: 'Daily re-check of ' + p.no, sub: 'Before work starts today: check the conditions still hold.', check: T.check, checkTitle: 'Still true today', notes: 'Note (optional)', photos: true, sig: 'Signature', ok: 'Re-check done' }).then(then(function (r, l2, p2) { commit(l2, p2, ev('revalidate', r)); })); return; }
    if (a === 'suspend') { step({ title: 'Suspend ' + p.no, sub: 'Work stops under the permit until it is resumed.', notes: 'Reason', need: 'note', photos: true, ok: 'Suspend', danger: true }).then(then(function (r, l2, p2) { commit(l2, p2, ev('suspend', r)); })); return; }
    if (a === 'resume') { step({ title: 'Resume ' + p.no, sub: 'Re-check the area before work restarts.', check: T.check, checkTitle: 'Checked before restarting', notes: 'Note (optional)', sig: 'Signature', ok: 'Resume' }).then(then(function (r, l2, p2) { commit(l2, p2, ev('resume', r)); })); return; }
    if (a === 'close') {
      var nogo = p.type === 'nogo';
      step(nogo ? { title: 'Lift no-go zone ' + p.no, notes: 'Reason', need: 'note', ok: 'Lift it', danger: true }
        : { title: 'Close out ' + p.no, sub: 'Hand the area back: photos of the finished area, then the person taking it back signs.', check: CLOSE, checkTitle: 'Close-out', name: 'Handed back to', nameVal: '', notes: 'Note (optional)', photos: true, sig: 'Hand-back signature', ok: 'Close permit' })
        .then(then(function (r, l2, p2) { commit(l2, p2, ev('close', r)); GC.toast(p.no + (nogo ? ' lifted.' : ' closed.')); }));
      return;
    }
    if (a === 'cancel') { step({ title: 'Cancel ' + p.no, notes: 'Reason', need: 'note', ok: 'Cancel permit', danger: true }).then(then(function (r, l2, p2) { commit(l2, p2, ev('cancel', r)); })); return; }
    if (a === 'note') { step({ title: 'Note on ' + p.no, notes: 'Note', photos: true, ok: 'Add' }).then(then(function (r, l2, p2) { if (!r.note && !r.photos) return; commit(l2, p2, ev('note', r)); })); return; }
  }

  /** The Permit to Excavate's own steps (Parts C, D, G, H, I, J, E and F); true when it handled the action. */
  act.pte = function (a, p, then) {
    var S = PTE.SAY, u = (GC.settings.cloud || {}).user || {}, who = u.name || '', id = p.id; // a signed-in person's name, else typed in
    if (a === 'approve') {
      var why = approveBlock(p); if (why) { GC.toast(why, 'err', 6000); return true; }
      step({ title: 'Approve ' + p.no + ' (Part C · Permit Issuer)', sub: S.C, review: clashes(p), flags: PTE.noAnswers(p.f || {}), check: PTE.PART_C, checkTitle: 'Issuer to confirm', conditions: true, name: 'Permit Issuer (print name)', nameVal: who, notes: 'Note (optional)', sig: 'Permit Issuer signature', ok: 'Approve' })
        .then(then(function (r, l2, p2) { var c = r.cond; delete r.cond; commit(l2, p2, ev('approve', Object.assign(r, c ? { cond: c } : {})), c ? { conditions: (p2.conditions ? p2.conditions + '\n' : '') + c } : null); GC.toast(p.no + ' approved. It can be issued on site.'); }));
      return true;
    }
    if (a === 'issue') {
      step({ title: 'Issue ' + p.no + ' (Part D · Permit Acceptance)', sub: S.D + ' ' + S.D2, name: 'Permit Acceptor (print name)', nameVal: p.holder || '', notes: 'Note (optional)', photos: true, sig: 'Permit Acceptor signature', ok: 'Accept and issue' })
        .then(then(function (r, l2, p2) { commit(l2, p2, ev('issue', r), { to: Math.min(Date.now() + PTE.REVAL_DAYS * DAY, p2.to || Infinity) }); GC.toast(p.no + ' issued for 7 days. Workers sign on next (Part I).'); }));
      return true;
    }
    if (a === 'signon') { step({ title: 'Sign on to ' + p.no + ' (Part I)', sub: S.I, name: 'Print name', nameVal: '', role: 'Company / role', sig: 'Signature', ok: 'Sign on' }).then(then(function (r, l2, p2) { commit(l2, p2, ev('signon', r)); GC.toast((r.name || 'Worker') + ' signed on.'); })); return true; }
    if (a === 'revalidate' || a === 'resume') {
      step({ title: (a === 'resume' ? 'Resume ' + p.no + ': ' : '') + 'Daily excavation inspection (Part J)', sub: S.J + ' The daily inspection of open trenches or shafts (batters, shoring and trenches) includes a check of:', check: PTE.PART_J, checkTitle: 'Safe excavation inspection criteria', name: 'Competent person (print name)', nameVal: who, actions: true, notes: 'Note (optional)', photos: true, sig: 'Signature', ok: a === 'resume' ? 'Resume' : 'Inspection done' })
        .then(then(function (r, l2, p2) { commit(l2, p2, ev('revalidate', r)); if (a === 'resume') commit(l2, find(id).p, ev('resume', {})); }));
      return true;
    }
    if (a === 'extend') {
      var iss = first(p, 'issue'), n = (p.log || []).filter(function (e) { return e.act === 'extend'; }).length; if (!iss) { GC.toast('The permit is not issued yet.', 'err'); return true; }
      var cap = iss.t + PTE.MAX_DAYS * DAY, to = Math.min(Math.max(p.to || Date.now(), Date.now()) + PTE.REVAL_DAYS * DAY, cap);
      if (to <= Date.now()) { GC.toast('This permit has reached its 28 days: raise a new Permit to Excavate.', 'err', 7000); return true; }
      step({ title: ['1st', '2nd', '3rd (final)'][n] + ' revalidation of ' + p.no + ' (Part G)', sub: S.G0 + ' New expiry: ' + PTE.dmy(to) + '.', check: [S.G], checkTitle: 'Ground conditions', name: 'Competent person (print name)', nameVal: who, notes: 'Note (optional)', sig: 'Signature', ok: 'Revalidate to ' + PTE.dmy(to) })
        .then(then(function (r, l2, p2) { commit(l2, p2, ev('extend', Object.assign(r, { to: to })), { to: to }); GC.toast(p.no + ' revalidated until ' + PTE.dmy(to) + '.'); }));
      return true;
    }
    if (a === 'transfer') {
      var acc = last(p, 'transfer'), cur = acc && acc.nu ? acc.nu.name : (first(p, 'issue') || {}).name || '', o = {};
      var go = function (k, opt) { return function (prev) { if (prev === null) return null; return step(opt).then(function (r) { if (!r) return null; o[k] = { name: r.name, sig: r.sig }; return r; }); }; };
      Promise.resolve(1)
        .then(go('iss', { title: 'Transfer ' + p.no + ' (Part H): Permit Issuer', sub: S.H1, name: 'Permit Issuer (print name)', nameVal: who, sig: 'Permit Issuer signature', ok: 'Next' }))
        .then(go('rel', { title: 'Transfer ' + p.no + ': Releasing Permit Acceptor', sub: S.H2, name: 'Releasing Permit Acceptor', nameVal: cur, sig: 'Signature', ok: 'Next' }))
        .then(go('nu', { title: 'Transfer ' + p.no + ': New Permit Acceptor', sub: S.H3, name: 'New Permit Acceptor', nameVal: '', sig: 'Signature', ok: 'Transfer permit' }))
        .then(function (r) { if (!r) { sheet(id); return; } var cur2 = find(id); if (!cur2) return; commit(cur2.l, cur2.p, ev('transfer', o)); GC.toast(p.no + ' transferred to ' + o.nu.name + '.'); sheet(id); });
      return true;
    }
    if (a === 'close') {
      var oc = null;
      step({ title: 'Close out ' + p.no + ' (Part E · Permit Acceptor)', sub: S.E, check: CLOSE, checkTitle: 'Close-out', name: 'Permit Acceptor (print name)', nameVal: (last(p, 'transfer') && last(p, 'transfer').nu.name) || (first(p, 'issue') || {}).name || '', notes: 'Note (optional)', photos: true, sig: 'Permit Acceptor signature', ok: 'Next: Permit Issuer' })
        .then(function (r) { if (!r) { sheet(id); return null; } oc = r; return step({ title: 'Cancel ' + p.no + ' (Part F · Permit Issuer)', sub: S.F, name: 'Permit Issuer (print name)', nameVal: who, sig: 'Permit Issuer signature', ok: 'Close permit' }); })
        .then(function (r) { if (!r) { if (oc) sheet(id); return; } var cur3 = find(id); if (!cur3) return; commit(cur3.l, cur3.p, ev('close', Object.assign(oc, { issuer: { name: r.name, sig: r.sig } }))); GC.toast(p.no + ' closed.'); sheet(id); });
      return true;
    }
    return false;
  };

  // ---------- the register ----------
  var reg = { f: 'open', type: '', q: '', lot: '' };
  /** The construction lots a permit's area touches (js/lots.js; none without a lot register). */
  function lotsOf(p) { return GC.lots && p.area ? GC.lots.idsIn(p.area) : []; }
  var FILTERS = [['open', 'Open'], ['raised', 'To approve'], ['active', 'Active'], ['alert', 'Needs attention'], ['all', 'All']];
  function matches(x, now) {
    var s = status(x.p, now), p = x.p;
    if (reg.type && p.type !== reg.type) return false;
    if (reg.f === 'open' && (s.done || s.k === 'rejected')) return false;
    if (reg.f === 'raised' && s.stage !== 'raised') return false;
    if (reg.f === 'active' && !(s.stage === 'active' || s.k === 'nogo')) return false;
    if (reg.f === 'alert' && !alertOf(x.p, now)) return false;
    if (reg.lot && !(reg.lot === '-' ? !lotsOf(p).length : lotsOf(p).indexOf(reg.lot) >= 0)) return false;
    if (reg.q) { var t = (p.no + ' ' + (p.title || '') + ' ' + (p.holder || '') + ' ' + (p.company || '') + ' ' + (p.scope || '') + ' ' + lotsOf(p).join(' ')).toLowerCase(); if (t.indexOf(reg.q.toLowerCase()) < 0) return false; }
    return true;
  }
  function open() {
    if (!GC.project) return;
    if (GC.ui && GC.ui.close) GC.ui.close();
    GC.modal('<div class="pm pm-reg"><div class="pm-regtop"><h2>Permits <small id="pr-count"></small></h2>' +
      '<div class="pm-tools"><input type="search" id="pr-q" placeholder="Search number, title, holder…" value="' + esc(reg.q) + '">' +
      '<select id="pr-type"><option value="">All types</option>' + ORDER.map(function (k) { return '<option value="' + k + '"' + (reg.type === k ? ' selected' : '') + '>' + esc(TYPES[k].n) + '</option>'; }).join('') + '</select>' +
      (GC.lots && GC.lots.has() ? GC.lots.filterHtml('pr-lot', reg.lot, [].concat.apply([], all().map(function (x) { return lotsOf(x.p); }))) : '') +
      '<div class="seg small" id="pr-f">' + FILTERS.map(function (f) { return '<button data-f="' + f[0] + '"' + (reg.f === f[0] ? ' class="on"' : '') + '>' + f[1] + '</button>'; }).join('') + '</div></div></div>' +
      '<div class="pm-list" id="pr-list"></div>' +
      '<div class="actions"><button class="btn primary" data-a="new">+ New permit</button><button class="btn" data-a="csv">Register (CSV)</button><span class="spacer"></span><button class="btn" data-a="done">Done</button></div></div>',
    function (el, close) {
      $('modal').classList.add('wide', 'pmreg');
      var q = function (s) { return el.querySelector(s); };
      var paint = function () {
        var now = Date.now(), list = all().filter(function (x) { return matches(x, now); }).sort(function (a, b) { return (b.p.edited || 0) - (a.p.edited || 0); });
        q('#pr-count').textContent = list.length + ' of ' + all().length;
        q('#pr-list').innerHTML = list.length ? list.map(function (x) {
          var p = x.p, s = status(p, now), al = alertOf(p, now);
          return '<button class="pm-row" data-id="' + esc(p.id) + '" style="--c:' + s.c + '"><span class="pm-badge">' + esc(s.n) + '</span><b>' + esc(p.no) + '</b><span class="pm-rt">' + esc(p.title || '') + '</span>' +
            '<small>' + (lotsOf(p).length ? '<span class="rg-lot">' + esc(lotsOf(p).join(', ')) + '</span>' : '') + esc((TYPES[p.type] || TYPES.dig).s + ' · ' + span(p) + (p.holder ? ' · ' + p.holder : '')) + (al ? ' · <i>' + esc(al) + '</i>' : '') + '</small></button>';
        }).join('') : '<div class="pm-empty"><b>' + (all().length ? 'Nothing matches' : 'No permits yet') + '</b><span>' + (all().length ? 'Try “All”.' : 'Tap “+ New permit”, choose the kind, then draw its area on the map.') + '</span></div>';
        [].forEach.call(q('#pr-list').querySelectorAll('[data-id]'), function (b) { b.onclick = function () { sheet(b.getAttribute('data-id')); }; });
      };
      paint();
      // in a private job or an older project: the team's permits are in the team workspace
      if (GC.workspace && GC.workspace.id() && !GC.workspace.isWs(GC.project)) {
        var wn = document.createElement('div'); wn.className = 'pm-wsnote';
        wn.innerHTML = '<span>' + (all().length ? 'These are this project’s permits.' : 'This project has no permits.') + ' The team’s permits are in the <b>team workspace</b>.</span><button class="btn primary" data-a="ws">Open team permits</button>';
        q('.pm-regtop').appendChild(wn);
        wn.querySelector('[data-a=ws]').onclick = function () { close(); GC.workspace.openTeam().then(function (p) { if (p && GC.workspace.isWs(GC.project)) open(); }); };
      }
      q('#pr-q').oninput = function () { reg.q = q('#pr-q').value.trim(); paint(); };
      q('#pr-type').onchange = function () { reg.type = q('#pr-type').value; paint(); };
      if (q('#pr-lot')) q('#pr-lot').onchange = function () { reg.lot = q('#pr-lot').value; paint(); };
      q('#pr-f').onclick = function (e) { var b = e.target.closest('[data-f]'); if (!b) return; reg.f = b.getAttribute('data-f'); [].forEach.call(this.children, function (c) { c.classList.toggle('on', c === b); }); paint(); };
      q('[data-a=new]').onclick = function () { close(); create(); };
      q('[data-a=csv]').onclick = function () { csv(); };
      q('[data-a=done]').onclick = close;
    }, function () { $('modal').classList.remove('wide', 'pmreg'); });
  }
  function csv() {
    var cell = function (v) { v = v == null ? '' : String(v); return /[",\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; };
    var iso = function (t) { return t ? toInput(t).replace('T', ' ') : ''; };
    var head = ['Number', 'Type', 'Title', 'Status', 'From', 'To', 'Holder', 'Company', 'Area m2', 'Centre lat', 'Centre lon', 'Raised by', 'Raised', 'Approved by', 'Approved', 'Issued to', 'Issued', 'Crew signed on', 'Closed', 'Clashes now', 'Conditions'];
    var lots = GC.lots && GC.lots.has(); if (lots) head.push('Lots');
    var lines = [head.join(',')];
    all().forEach(function (x) {
      var p = x.p, s = status(p), r = first(p, 'raise') || {}, ap = last(p, 'approve') || {}, is = last(p, 'issue') || {}, cl = last(p, 'close') || {}, c = centre(p);
      lines.push([p.no, (TYPES[p.type] || TYPES.dig).n, p.title, s.n, iso(p.from), iso(p.to), p.holder, p.company, Math.round(areaM2(p)), c ? c.lat.toFixed(6) : '', c ? c.lng.toFixed(6) : '', r.by, iso(r.t), ap.by, iso(ap.t), is.name, iso(is.t),
        (p.log || []).filter(function (e) { return e.act === 'signon'; }).length, iso(cl.t), s.done ? '' : clashes(p).length, p.conditions].concat(lots ? [lotsOf(p).join(' ')] : []).map(cell).join(','));
    });
    GC.saveBlob(new Blob(['﻿' + lines.join('\r\n')], { type: 'text/csv' }), (GC.project.name || 'Project').replace(/[\\/:*?"<>|]+/g, ' ') + ' permits.csv');
  }

  // ---------- alerts ----------
  function alertOf(p, now) {
    var s = status(p, now);
    if (s.k === 'expired' && (s.stage === 'active' || s.stage === 'approved')) return 'expired but not closed';
    if (s.k === 'soon') return 'expires ' + fmtDay(p.to);
    if (s.k === 'recheck') return 're-check due today';
    if (s.stage === 'raised' && team() && !approveBlock(p)) return 'waiting for your approval';
    if (p.type === 'dig' && s.live && p.f && p.f.bydaDate && (now - new Date(p.f.bydaDate).getTime()) / DAY > BYDA_DAYS) return 'Before You Dig plans over 30 days old';
    return '';
  }
  var told = {}, toldProject = null, tick = null;
  function alerts(quiet) {
    var now = Date.now(), list = all().map(function (x) { return { p: x.p, a: alertOf(x.p, now) }; }).filter(function (x) { return x.a; });
    var btn = $('btn-permits');
    if (btn) { var b = btn.querySelector('.pm-count'); if (!b) { b = document.createElement('i'); b.className = 'pm-count'; btn.appendChild(b); } b.textContent = list.length ? String(list.length) : ''; b.hidden = !list.length; }
    if (GC.phoneBadge) GC.phoneBadge('permits', list.length);
    if (quiet || !GC.project || !GC.advanced()) return list;
    if (toldProject !== GC.project.id) { told = {}; toldProject = GC.project.id; }
    var fresh = list.filter(function (x) { var k = x.p.id + ':' + x.a; if (told[k]) return false; told[k] = 1; return true; });
    if (fresh.length === 1) GC.toast('Permit ' + fresh[0].p.no + ': ' + fresh[0].a + '.', 'warn', 8000);
    else if (fresh.length > 1) GC.toast(fresh.length + ' permits need attention: open Permits › Needs attention.', 'warn', 8000);
    return list;
  }
  function refreshTimes() { layers().forEach(function (l) { if (l.visible) GC.renderLayer(l); }); if (layers().length) GC.applyLayerState(); alerts(); }

  // ---------- the permit as a PDF (A4) ----------
  function sigJpeg(src) {
    return GC.pdf.loadImg(src).then(function (im) {
      if (!im) return null;
      var cv = document.createElement('canvas'); cv.width = 300; cv.height = 100; var x = cv.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, 300, 100); x.drawImage(im, 0, 0, 300, 100);
      return GC.pdf.canvasJpeg(cv, 0.9);
    });
  }
  function mapPicture(p, wPx, hPx) {
    var R = mring(p), b = bbox(R), cw = b[2] - b[0], ch = b[3] - b[1];
    var z = Math.min(20, Math.log(Math.min(wPx * 0.62 / Math.max(cw, 1e-12), hPx * 0.62 / Math.max(ch, 1e-12)) / 256) / Math.LN2);
    var ws = 256 * Math.pow(2, z), ox = (b[0] + b[2]) / 2 * ws - wPx / 2, oy = (b[1] + b[3]) / 2 * ws - hPx / 2;
    var bg = GC.plan && GC.plan.basemap ? GC.plan.basemap(wPx, hPx, z, ox, oy) : Promise.resolve(null);
    return bg.then(function (r) {
      var cv = r ? r.cv : document.createElement('canvas'); if (!r) { cv.width = wPx; cv.height = hPx; var c0 = cv.getContext('2d'); c0.fillStyle = '#eef1ee'; c0.fillRect(0, 0, wPx, hPx); }
      var x = cv.getContext('2d');
      return (GC.mapRender ? GC.mapRender.draw(x, { z: z, ox: ox, oy: oy, w: wPx, h: hPx, k: 2 }, {}) : Promise.resolve()).then(function () {
        x.save(); x.beginPath(); R.forEach(function (q, i) { var X = q[0] * ws - ox, Y = q[1] * ws - oy; if (i) x.lineTo(X, Y); else x.moveTo(X, Y); }); x.closePath();
        x.lineWidth = 9; x.strokeStyle = 'rgba(255,255,255,.85)'; x.stroke(); x.lineWidth = 4.5; x.strokeStyle = status(p).c; x.stroke(); x.restore();
        return { cv: cv, attr: r ? r.attr : '' };
      });
    });
  }
  /** The permit's plan sheet (A3 or A4 landscape at its scale) as the PDF's last page, the permit area always outlined.
      Resolves to a note about anything left off the plan, or ''. */
  function planPage(doc, p, s) {
    if (!p.sheet || !GC.plan || !GC.plan.build) return Promise.resolve('');
    var T = TYPES[p.type] || TYPES.dig, raised = last(p, 'raise');
    return GC.plan.build({ doc: doc, paper: p.sheet.paper, scale: p.sheet.scale, ll: L.latLng(p.sheet.lat, p.sheet.lon),
      title: p.no + ' · ' + (p.title || T.n), notes: (T.n + (p.type === 'nogo' ? '' : ' permit') + ' · ' + s.n + ' · ' + span(p) + (p.scope ? '\n' + p.scope : '')).slice(0, 600),
      by: p.holder || (raised && raised.by) || '', logo: true, grid: true, printText: true,
      assets: assets(p).map(function (a) { return { name: a.name, type: a.type, ch: assetCh(a), service: assetService(a) }; }),
      overlay: function (x, v) {
        var R = ring(p); if (R.length < 3) return;
        x.save(); x.beginPath();
        R.forEach(function (c, i) { var q = v.crs.latLngToPoint(L.latLng(c[1], c[0]), v.z), X = q.x - v.ox, Y = q.y - v.oy; if (i) x.lineTo(X, Y); else x.moveTo(X, Y); });
        x.closePath(); x.lineJoin = 'round';
        x.lineWidth = 7 * v.k; x.strokeStyle = 'rgba(255,255,255,.9)'; x.stroke(); x.lineWidth = 3.5 * v.k; x.strokeStyle = s.c; x.stroke(); x.restore();
      } }).then(function (r) {
      return (r.missed || []).map(function (m) { return m.name + ' not drawn (' + m.why + ')'; }).join('; ');
    });
  }
  /** Every signature of the permit as JPEG bytes (300×100), by event id (and id:iss/rel/nu, id:i for nested ones). */
  function allSigs(p) {
    var sigs = {}, jobs = [];
    sorted(p).forEach(function (e) {
      var add = function (key, src) { if (src) jobs.push(sigJpeg(src).then(function (b) { if (b) sigs[key] = b; })); };
      add(e.id, e.sig);
      ['iss', 'rel', 'nu'].forEach(function (k) { if (e[k]) add(e.id + ':' + k, e[k].sig); });
      if (e.issuer) add(e.id + ':i', e.issuer.sig);
    });
    return Promise.all(jobs).then(function () { return sigs; });
  }
  /** The Permit to Excavate as the Word form, filled in, with the plan and the assets on a last page. */
  function docx(id) {
    var x = find(id); if (!x || !global.PTE) return;
    var p = x.p; GC.busy('Filling in the Permit to Excavate…');
    Promise.all([allSigs(p), mapPicture(p, 1600, 1000).then(function (mp) { return GC.pdf.canvasJpeg(mp.cv, 0.86).then(function (b) { return { bytes: b, w: mp.cv.width, h: mp.cv.height, note: mp.attr ? 'Imagery: ' + mp.attr : '' }; }); }).catch(function () { return null; })]).then(function (r) {
      var as = assets(p).map(function (a) { return [a.name, a.type, assetCh(a), assetService(a), a.m >= 0.05 ? assetWhere(a) : ''].filter(Boolean).join(' · '); });
      return PTE.fillDocx(p, { sigs: r[0], plan: r[1], assets: as, docs: docLines(p) });
    }).then(function (blob) { GC.busy(null); GC.saveBlob(blob, 'Permit to Excavate ' + p.no + '.docx'); GC.toast('Permit to Excavate ' + p.no + ' saved as a Word file.', 'ok'); })
      .catch(function (e) { GC.busy(null); GC.toast('Could not make the Word file: ' + e.message, 'err', 8000); });
  }
  /** keep: resolve { blob, name } instead of offering it (the lot pack, js/lotpack.js); errors then reject. */
  function pdf(id, keep) {
    var x = find(id); if (!x || !GC.pdf) return keep ? Promise.resolve(null) : undefined;
    var p = x.p, T = TYPES[p.type] || TYPES.dig, s = status(p), log = sorted(p), D = GC.pdf, W = 595.28, H = 841.89, M = 36, cw = W - 2 * M;
    var link = location.origin + location.pathname + '#permit=' + encodeURIComponent(GC.project.id) + '/' + encodeURIComponent(p.id);
    GC.busy('Making the permit PDF…');
    var sigs = {};
    return Promise.all([mapPicture(p, 1100, 520), D.logo ? D.logo() : null, allSigs(p).then(function (s2) { sigs = s2; })]).then(function (res) {
      var mp = res[0], logo = res[1], doc = new D.Doc(W, H), y = 0, ink = '#17201c', grey = '#5c6862', pageN = 0;
      if (p.type === 'dig' && global.PTE) { PTE.drawPdf(doc, p, { sigs: sigs, logo: logo }); } // the Permit to Excavate form first, then GeoCanvas's own record
      var kindTitle = p.type === 'nogo' || /permit/i.test(T.n) ? T.n.charAt(0).toUpperCase() + T.n.slice(1) : T.n + ' Permit'; // 'Permit to Excavate', 'Permit to work', 'Land access Permit'
      var TT = D.T, TS = TT.style(), made = Date.now(), pg0 = doc.pages.length; // the permit's own pages: the document template's style (js/docstyle.js)
      var footer = function () { TT.footers(doc, doc.pages.slice(pg0), kindTitle + ' ' + p.no + (p.title ? ' – ' + p.title : '') + ' · status at print: ' + s.n, made, M); };
      var page = function () { doc.page(); pageN++; y = M; };
      var need = function (h) { if (y + h > H - TT.FOOT) { page(); doc.text(M, y + 10, p.no + ' (continued)', 9, true, grey); y += 20; } };
      var heading = function (t) { need(34); y += 16; doc.text(M, y, t, 11, true, TS.acc); y += 6; };
      var para = function (t, size, bold, col) { var sz = size || 9.5; D.wrap(t, sz, bold, cw).forEach(function (ln) { need(sz * 1.35); y += sz * 1.35; doc.text(M, y, ln, sz, bold, col || ink); }); };
      var table = function (rs) {
        rs.forEach(function (r) {
          var lines = D.wrap(r[1], 9.5, false, cw - 140); need(lines.length * 12.5 + 3);
          doc.text(M, y + 11, r[0], 9, true, grey); lines.forEach(function (ln, i) { doc.text(M + 140, y + 11 + i * 12.5, ln, 9.5, false, ink); });
          y += lines.length * 12.5 + 3;
        });
      };
      var sig = function (eid, x0, y0, w, h) { var b = sigs[eid]; if (!b) return; var nm = doc.jpeg(b, 300, 100); doc.image(nm, x0, y0, w, h); };
      page();
      // header: kind, number, status, QR
      var qr = GC.qr ? GC.qr(link) : null, qs = 70;
      y = TT.top(doc, { title: kindTitle, sub: p.no + (p.title ? ' – ' + p.title : ''), line: GC.project && GC.project.name, M: M, t: made,
        lg: logo ? { name: doc.jpeg(logo.bytes, logo.w, logo.h), w: logo.w, h: logo.h } : null });
      var bw = D.textWidth(s.n, 10, true) + 16; doc.rect(M, y, bw, 17, s.c); doc.text(M + 8, y + 12, s.n, 10, true, '#ffffff');
      if (qr) {
        var qx = M + cw - qs, qy = y - 8, u = qs / (qr.size + 8);
        doc.rect(qx, qy, qs, qs, '#ffffff');
        for (var yy = 0; yy < qr.size; yy++) for (var xx = 0; xx < qr.size; xx++) if (qr.dark(xx, yy)) doc.rect(qx + (xx + 4) * u, qy + (yy + 4) * u, u + 0.05, u + 0.05, '#000000');
        doc.link(qx, qy, qs, qs, link);
        doc.text(qx - 2, qy + qs + 9, 'Scan to open in GeoCanvas', 6.5, false, grey);
      }
      y += qr ? qs + 6 : 26;
      // map
      var mh = cw * 520 / 1100;
      return D.canvasJpeg(mp.cv, 0.86).then(function (bytes) {
        need(mh + 14);
        doc.image(doc.jpeg(bytes, mp.cv.width, mp.cv.height), M, y, cw, mh); doc.rect(M, y, cw, mh, null, '#9aa8a0', 0.6);
        y += mh + 9; if (mp.attr) doc.text(M, y, 'Imagery: ' + mp.attr.slice(0, 140), 6, false, grey);
        heading('Details'); table(rows(p));
        if (p.scope) { heading(p.type === 'nogo' ? 'Description' : 'Work to be done'); para(p.scope); }
        if (p.conditions) { heading('Conditions and controls'); para(p.conditions); }
        var cl = s.done ? [] : clashes(p);
        heading('Clash check at print (' + (cl.length ? cl.length + ' found' : 'none found') + ')');
        if (!cl.length) para('No clashes with other permits, tagged services, habitat / heritage areas or no-go zones.', 9, false, grey);
        cl.forEach(function (c) { para((c.lvl === 'stop' ? 'STOP  ' : '!  ') + c.t + ' - ' + (c.d || ''), 9, c.lvl === 'stop', c.lvl === 'stop' ? '#b71c1c' : ink); });
        var dl = docLines(p);
        heading('Attached documents (' + (dl.length || 'none') + ')');
        if (!dl.length) para('No documents attached.', 9, false, grey); else dl.forEach(function (t) { para(t, 9); });
        var as = assets(p);
        heading('Assets in and near the area (' + (as.length || 'none') + ')');
        if (!as.length) para('No assets of the layers shown are in or near this area.', 9, false, grey);
        else {
          var cols = [[0, 'Asset'], [150, 'Type'], [255, 'Chainage'], [365, 'Service / layer']], aw = [146, 101, 106, cw - 365];
          need(16); cols.forEach(function (c) { doc.text(M + c[0], y + 10, c[1], 8, true, grey); }); y += 13;
          as.forEach(function (a) {
            var cells = [a.name + (a.m >= 0.05 ? ' (' + assetWhere(a) + ')' : ''), a.type || '-', assetCh(a) || '-', assetService(a)].map(function (t, i) { return D.wrap(t, 8.5, i === 0, aw[i]); });
            var nl = Math.max.apply(null, cells.map(function (c) { return c.length; })); need(nl * 11 + 3);
            cells.forEach(function (c, i) { c.forEach(function (ln, j) { doc.text(M + cols[i][0], y + 10 + j * 11, ln, 8.5, i === 0, ink); }); });
            y += nl * 11 + 3; doc.line(M, y, M + cw, y, '#e3e8e4', 0.4);
          });
        }
        var is = last(p, 'issue');
        // A Permit to Excavate prints its own Part J (the same criteria) on the form's pages, so its record leaves the checklist out.
        if (T.check.length && !T.pte) {
          heading(is ? 'Checklist at issue' : 'Checklist (ticked at issue)');
          T.check.forEach(function (c, i) { need(14); y += 13; var on = is && is.check && is.check[i]; doc.rect(M, y - 8.5, 9, 9, on ? '#2e9e44' : null, '#5c6862', 0.7); if (on) doc.text(M + 1.6, y - 1, 'x', 8, true, '#ffffff'); doc.text(M + 16, y, c, 9.5, false, ink); });
        }
        heading('Approvals and sign-off');
        var steps = log.filter(function (e) { return /^(raise|approve|reject|issue|revalidate|suspend|resume|close|cancel|edit)$/.test(e.act); });
        steps.forEach(function (e) {
          var h = e.sig ? 40 : 14, txt = (ACT[e.act] || e.act) + (e.name ? ': ' + e.name : '') + '  ·  by ' + e.by + ', ' + GC.fmtTime(e.t);
          need(h + (e.note ? 12 : 0)); y += 13; doc.text(M, y, txt, 9.5, e.act === 'approve' || e.act === 'issue' || e.act === 'close', ink);
          if (e.sig) { sig(e.id, M + cw - 96, y - 10, 96, 32); }
          if (e.note) { y += 12; doc.text(M + 10, y, D.wrap(e.note, 8.5, false, cw - 120)[0], 8.5, false, grey); }
          if (e.sig) y += 26;
        });
        var ons = log.filter(function (e) { return e.act === 'signon'; });
        heading('Crew sign-on (' + ons.length + ')');
        if (!ons.length) para('Each person working under this permit signs on in GeoCanvas, or here:', 9, false, grey);
        ons.forEach(function (e) { need(36); y += 4; doc.text(M, y + 14, e.name || e.by, 9.5, true, ink); doc.text(M + 170, y + 14, (e.role || '') , 9, false, grey); doc.text(M + 300, y + 14, GC.fmtTime(e.t), 9, false, grey); sig(e.id, M + cw - 90, y, 90, 30); y += 32; doc.line(M, y, M + cw, y, '#e3e8e4', 0.5); });
        if (!ons.length) for (var i = 0; i < 5; i++) { need(26); y += 24; doc.line(M, y, M + 160, y, '#9aa8a0', 0.5); doc.line(M + 175, y, M + 300, y, '#9aa8a0', 0.5); doc.line(M + 315, y, M + 400, y, '#9aa8a0', 0.5); doc.line(M + 415, y, M + cw, y, '#9aa8a0', 0.5); }
        if (!ons.length) { y += 10; doc.text(M, y, 'Name', 7, false, grey); doc.text(M + 175, y, 'Company / role', 7, false, grey); doc.text(M + 315, y, 'Date / time', 7, false, grey); doc.text(M + 415, y, 'Signature', 7, false, grey); }
        need(20); y += 18; doc.linkText(M, y, 'Open this permit in GeoCanvas', 8.5, link);
        footer(); // before the plan sheet: it has its own title block
        return planPage(doc, p, s).then(function (planMissed) {
        var blob = doc.blob(p.no + ' ' + (p.title || T.n));
        GC.busy(null);
        var name = (p.no + ' ' + (p.title || '')).trim().replace(/[\\/:*?"<>|]+/g, ' ') + '.pdf';
        if (keep) return { blob: blob, name: name };
        pdfReady(id, blob, name, doc.pages.length);
        if (planMissed) GC.toast('Plan sheet: ' + planMissed, 'warn', 8000);
        GC.permits._lastPdf = blob;
        });
      });
    }).catch(function (e) { GC.busy(null); if (keep) throw e; GC.toast('Could not make the PDF: ' + (e && e.message || e), 'err'); });
  }

  // ---------- links from the PDF's QR code: #permit=<project>/<permit> ----------
  var wanted = null;
  (function () {
    var m = /[#&]permit=([^/&]+)\/([^&]+)/.exec(location.hash || '');
    if (!m) return;
    wanted = { pid: decodeURIComponent(m[1]), id: decodeURIComponent(m[2]) };
    try { localStorage.setItem('gc.lastProject', wanted.pid); } catch (e) { /* ignore */ }
    if (history.replaceState) history.replaceState(null, '', location.pathname + location.search);
  })();
  var origOpen = GC.openProject;
  GC.openProject = function (p) {
    var r = origOpen.apply(this, arguments);
    setTimeout(function () {
      alerts();
      if (wanted) {
        var w = wanted; wanted = null;
        if (p.id !== w.pid) GC.toast('That permit’s project is not on this device yet. Open it from Projects (sign in to your team to get it).', 'warn', 9000);
        else if (find(w.id)) { var f = find(w.id); showOnMap(f.p); sheet(w.id); }
        else GC.toast('That permit is not in this project yet: it may still be syncing.', 'warn', 8000);
      }
    }, 600);
    return r;
  };
  tick = setInterval(refreshTimes, 10 * 60 * 1000);
  document.addEventListener('visibilitychange', function () { if (document.visibilityState === 'visible' && GC.project) refreshTimes(); });

  if ($('btn-permits')) $('btn-permits').onclick = open;

  GC.permits = { list: all, lotsOf: lotsOf, span: span, typeName: function (t) { return (TYPES[t] || TYPES.dig).n; }, filter: function (o) { Object.keys(o || {}).forEach(function (k) { reg[k] = o[k]; }); }, sigPad: sigPad, assets: assets, assetService: assetService, assetType: assetType, assetCh: assetCh, taggable: taggable, tagFields: tagFields, tagBind: tagBind, tagRead: tagRead, tagInfo: tagInfo, tagBadge: tagBadge, tagDialog: tagDialog, tagDist: tagDist, open: open, create: create, sheet: sheet, act: act, render: render, paint: paint, inspect: inspect, status: status, clashes: clashes, all: all, find: find, alerts: alerts, pdf: pdf, csv: csv,
    combine: function (a, b) { // the same permit changed on two devices: the newer details, both logs (the status comes from the log)
      // the same answer on every device, whichever is a and b, so devices agree after one sync
      var ea = a.edited || 0, eb = b.edited || 0, w = eb > ea ? b : ea > eb ? a : JSON.stringify(b) > JSON.stringify(a) ? b : a, o = w === a ? b : a, seen = {}, log = [];
      (a.log || []).concat(b.log || []).forEach(function (e) { if (e && !seen[e.id]) { seen[e.id] = 1; log.push(e); } });
      log.sort(function (x, y) { return (x.t - y.t) || (x.id < y.id ? -1 : x.id > y.id ? 1 : 0); });
      var r = Object.assign({}, w, { log: log });
      if (w.docs || o.docs) { // documents attached on either device, less the ones removed on either (a "detach" in the log)
        var gone = log.filter(function (e) { return e.act === 'detach'; }), ds = {}, docs = [];
        (w.docs || []).concat(o.docs || []).forEach(function (d) {
          if (!d || ds[d.id]) return; ds[d.id] = 1;
          if (gone.some(function (e) { return e.doc ? e.doc === d.id : e.note === d.name && e.t >= (d.t || 0); })) return;
          docs.push(d);
        });
        r.docs = docs;
      }
      return r;
    },
    TYPES: TYPES, ST: ST, _lastPdf: null };
})(window);
