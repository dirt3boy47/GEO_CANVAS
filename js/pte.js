/* GeoCanvas web — Permit to Excavate (MSID-4-2053 v3.0): the questionnaire behind the excavation permit and the two
   files made from it.
   - The questions: Part A (permit details), Part B (pre-excavation verification and hazard controls: 34 items Y/N/N/A,
     and the services table), Part C (issuer's confirmations), Part J (daily excavation inspection criteria), and the
     statements of Parts D–I, worded as on the form.
   - fillDocx: the form itself (templates/permit-to-excavate.docx) filled in: its typed fields, its tick boxes (Word
     check-box fields), names, dates and signatures, and the plan as a last page.
   - drawPdf: the same form, part by part, as PDF pages (js/report.js GC.pdf).
   js/permits.js runs the workflow (raise → approve → issue → sign on → daily inspection → revalidate / transfer → close). */
(function (global) {
  'use strict';
  var GC = global.GC, esc = GC.esc;
  var TEMPLATE = 'templates/permit-to-excavate.docx', FORM_ID = 'MSID-4-2053 Version 3.0';

  // ---------- Part A ----------
  var PLANS = ['Electrical Cables (11kV or higher)', 'Communication / Fibre Optic / Telephone', 'Fuel / Oil (tanks, pipes)', 'Gas Pipes', 'Electrical Cables (Less than 11kV)', 'Air / Water Pipes', 'Drains & Sewer Pipes'];
  var PART_A = [
    { k: 'projectName', n: 'Project name', t: 'text' }, { k: 'projectNo', n: 'Project no', t: 'text' },
    { k: 'org', n: 'Organisation name', t: 'text' }, { k: 'location', n: 'Work location', t: 'text' },
    { k: 'swms', n: 'SWMS reference no', t: 'text' }, { k: 'chainage', n: 'Chainage / Lot no', t: 'text' },
    { k: 'plans', n: 'Services identified on plans', t: 'multi', o: PLANS },
    { k: 'otherSvc', n: 'Details of other services identified', t: 'area' },
    { k: 'sad', n: 'Details of safe approach distances', t: 'sad' },
    { k: 'byda', n: 'Before You Dig job number', t: 'text', ph: 'e.g. 34567890' }, { k: 'bydaDate', n: 'Before You Dig plans dated', t: 'date' }];
  // ---------- Part B: in the form's reading order (left, right, row by row); ATL = an "above the line" control ----------
  var PART_B = [
    ['Before You Dig information obtained, checked and attached'], ['Vehicle Movement Plan and / or Traffic Management Plan in place'],
    ['Dewatering plan in place and monitoring ongoing'], ['Asset owners advised and as-built drawings obtained'],
    ['Is there a Plan that clearly identifies all buried, concealed and overhead services, and have these services been located with controls (e.g. clash pegs) installed'], ['Services isolated by Authorised Isolator (Permit to Isolate an Energy Source attached)', 1],
    ['Exposed services supported / physically protected from inadvertent damage/contact', 1], ['Associated Permits identified and completed (e.g. Enter a Confined Space)'],
    ['Requirements for Spotters have been identified with safe zones established outside the Exclusion or Restricted Access Zone for the spotter to stand'], ['Safe Exclusion or Restricted Access Zones established with physical barriers and warning signage', 1],
    ['Emergency Response and Rescue Plan approved and available including emergency contact numbers'], ['An approved Work Pack and SWMS in place detailing work methodology and safety controls'],
    ['Soil sampled for contamination and hazardous materials. Contaminated areas controlled if applicable'], ['Pot holing / slit trenching using hand or hydro vacuum digging done at defined intervals before mechanical excavation permitted'],
    ['Mechanical excavation prohibited – Hydro-vacuum or hand digging only', 1], ['Proximity to other buildings, roads, and structures assessed and where required deemed safe in Engineer’s report'],
    ['Hard surfaces have been removed, and electronic detection / GPR scanning done and all buried or concealed services clearly marked'], ['‘Out of Service’ statements have been received for redundant services from relevant authority (where supplied)'],
    ['Underground Electronic detection equipment in good condition and calibrated'], ['Design drawings are attached and design does not pose a services hazard (i.e. Service installation conflict)'],
    ['All known concealed and buried assets/services within 3 metres have been identified and marked'], ['Safe Approach Distances are maintained for any overhead services'],
    ['Service isolation confirmation has been initiated'], ['Hydro excavation is limited to no more than 13,800kpa/2000psi'],
    ['Hard surfaces have been removed to conduct potholing, hand digging and/or electronic location of services'], ['Plant wheel loadings have been considered for working in vicinity'],
    ['A survey of the area has been completed (where required)'], ['The positioning of plant has been considered for working in vicinity of underground services or excavation zones of influence?'],
    ['All property connections have been located (meters, pits, valves, domes) and positively identified'], ['Safe Approach Distances are maintained for any underground services'],
    ['Where Base Course Trimming is to be performed in the vicinity of any ‘Underground Service(s)’, the Safe Approach Distance requirement is the greater of 500mm or the Asset Owners nominated SAD for the service(s)', 0, 'Only a Grader and/or Posi-track fitted with GPS is permitted to perform trimming.'],
    ['No mechanical equipment shall be utilised when working within one (1) metre of a live service buried services or services at ground level', 0, 'A Safety Essential Exception must be approved by General Manager for encroaching within SAD using mechanical equipment prior to work commencing.'],
    ['Other (as determined by project or permit issuer)', 0, '', 'other'],
    ['Do work area/s intercept environmental protection zone (e.g. works within the drip zone of tree/s (Tree Protection Zone), or in proximity to heritage item/s)? If so, has the environment team been consulted and specialists engaged (e.g. arborist, heritage specialist)?']
  ].map(function (b, i) { return { i: i, q: b[0], atl: !!b[1], note: b[2] || '', other: b[3] === 'other' }; });
  var SVC = ['Electricity', 'Gas', 'Water', 'Sewer', 'Other', 'Stormwater', 'Tele-Communication', 'Signals', 'PTC Cables'];
  var SVC_COLS = [['present', 'Services present?'], ['buried', 'Buried marked?'], ['overhead', 'Overhead marked?'], ['byd', 'Current BYD & service drawings attached']];
  // ---------- Part C, D–I, J ----------
  var PART_C = ['A review of the current construction and design documentation has been undertaken and are attached to the permit', 'Site inspection has been undertaken', 'SWMS is attached, reviewed, approved and controls have been implemented',
    'A review of the Before You Dig, relocated service and project asset drawings has been completed', 'Permit to Isolate an Energy Source is completed, where required and a ‘test for dead’ (or equivalent) is completed accordingly', 'Persons working under the Permit can demonstrate an understanding of the controls they must work to'];
  var SAY = {
    B: 'IMPORTANT: All service pipes/conduits/cables or similar located underground (or above ground) are considered LIVE AND IN SERVICE until confirmed otherwise by the utility authority / asset owner and be endorsed by signature by the Permit Issuer and Project Manager (or delegates).',
    C: 'I confirm that I have inspected the work area and that it is safe, and I authorise work to proceed in strict accordance with the conditions stated in this Work Permit and associated work activity documents.',
    D: 'I confirm and accept the conditions stated in this Work Permit and associated Work Pack and SWMS. I will ensure strict adherence to these conditions and all persons under my control will be advised accordingly.',
    D2: 'Change Management: A review of identified hazards and permit control requirements must be completed at the beginning of each shift by the Permit Acceptor to monitor any changes to the work or work environment. If the requirements of Part-B cannot or are not occurring, work must stop, and the Permit Issuer engaged. Controls from Part-B must be implemented, and the permit reviewed before work recommences.',
    E: 'I confirm that all work for which this Work Permit was issued has been completed, all safety devices and isolations have been removed and the workplace has been inspected and left in a clean and safe condition.',
    F: 'I confirm that all work for which this Work Permit was issued has been completed and verify this Work Permit has been cancelled by the Permit Acceptor. All personal safety control precautions have been removed including all safety devices and isolations and the workplace has been inspected and left in a clean and safe condition.',
    G: 'I certify that I have conducted an assessment of the ground conditions associated with this Permit and I am satisfied that the ground remains competent and works can continue.',
    G0: 'This Permit may be valid for a maximum period of 28 days from the date of issue. After 7, 14 and 21 days of the Permit issue it may be revalidated for another 7 days (the third time a FINAL period), provided the Permit Issuer has conducted an assessment of the works and is satisfied that the permit can be reissued.',
    H1: 'As Permit Issuer: I confirm that all work control measures made to ensure the safety of those working under this Work Permit remain in place. The work area has been checked and it is safe for work to continue under the conditions stated in this Work Permit.',
    H2: 'As Releasing Permit Acceptor: I confirm that all work for which this Work Permit was issued has been completed for the shift, all safety devices and isolations have been removed and the workplace has been inspected and left in a clean and safe condition.',
    H3: 'As NEW Permit Acceptor: I confirm and accept that conditions as stated in this Work Permit shall continue to be strictly adhered to during the next shift and all workers under my control will be advised accordingly.',
    I: 'A worker required to work under this Work Permit must: understand the scope of the work activity and their role / tasks; understand the requirements of the SWMS and any associated Work Permits (ask if unsure, report concerns immediately); at the start of each shift ensure the Permit Acceptor has had the Permit reviewed and obtained permission to commence work; notify the Permit Acceptor immediately of a new hazard or change in conditions. The excavation will be inspected by a competent person (Part J).',
    J: 'This Daily Excavation Inspection by a competent person does not replace any Temporary Works inspection requirements as detailed in the Safety Essential - Working with Temporary Works.'
  };
  var PART_J = ['Benching: benches are 1:1 ratio, angle of repose (≤45°); bench height does not exceed the engineering instructions; bench is not damaged (e.g. slumping) from the effects of water',
    'Batter: batter walls do not exceed 45° (unless designed and approved by a geotechnical engineer)',
    'Shoring: shoring systems are designed, engineered and approved; no unauthorised changes / modifications to the shoring systems',
    'Access and egress: does not exceed 1 (vertical) : 4 (horizontal); proprietary OEM systems (e.g. scaffold stairs) are fit for use; access signs and barriers installed to manage worker(s) and mobile plant interface',
    'Edge protection: where mobile plant could drive into the excavation, warning devices (signs, barricades) or protection installed outside the zone of influence (e.g. earth bund); where a worker could fall in, a safe system of work (barricades, signs) installed',
    'Ground conditions: geotechnical reports available (where required); no water pooled and/or running; soil conditions appropriate (not dry or too wet); batters, trench walls and benches intact; no deep cracks or cuts in the soil',
    'Zone of influence (ZoI): plant, equipment and spoil are not parked / placed in the ZoI',
    'Atmospheric conditions: plant and equipment used near the excavation are located down-wind or at lower levels to the excavation; when not in use, plant and equipment is turned off',
    'Inground services: in ground services have been physically identified and protected'];
  var MAX_DAYS = 28, REVAL_DAYS = 7;

  // ---------- the questionnaire (the raise form) ----------
  function yn3(name, v, labels) { return '<div class="pb-seg" role="radiogroup">' + (labels || [['Y', 'Y'], ['N', 'N'], ['NA', 'N/A']]).map(function (o) { return '<label class="pbo-' + o[0].toLowerCase() + '"><input type="radio" name="' + name + '" value="' + o[0] + '"' + (v === o[0] ? ' checked' : '') + '><span>' + o[1] + '</span></label>'; }).join('') + '</div>'; }
  function partBHtml(f) {
    var b = f.b || [];
    return '<div class="pb"><p class="pb-imp">' + esc(SAY.B) + '</p><div class="pb-bar"><button type="button" class="btn" data-a="pb-y">All Y</button><span class="hint" id="pb-count"></span></div>' +
      PART_B.map(function (it) {
        return '<div class="pb-row' + (it.atl ? ' atl' : '') + '" data-i="' + it.i + '"><div class="pb-q"><span class="pb-num">' + (it.i + 1) + '</span><div>' + esc(it.q) + (it.atl ? ' <b class="pb-atl">Above the line</b>' : '') +
          (it.note ? '<small>' + esc(it.note) + '</small>' : '') + (it.other ? '<input type="text" id="pb-other" placeholder="What (as determined by the project or permit issuer)" value="' + esc(f.bOther || '') + '">' : '') + '</div></div>' + yn3('pb-' + it.i, b[it.i]) + '</div>';
      }).join('') + '</div>';
  }
  function svcHtml(f) {
    var s = f.svc || {};
    return '<div class="pb-svcw"><table class="pb-svc"><thead><tr><th>Service</th>' + SVC_COLS.map(function (c) { return '<th>' + esc(c[1]) + '</th>'; }).join('') + '</tr></thead><tbody>' +
      SVC.map(function (n, i) {
        var r = s[n] || {};
        return '<tr><th>' + (n === 'Other' ? '<input type="text" id="pb-svcother" placeholder="Other service" value="' + esc(f.svcOther || '') + '">' : esc(n)) + '</th>' +
          SVC_COLS.map(function (c) { return '<td>' + yn3('sv-' + i + '-' + c[0], r[c[0]], [['Y', 'Y'], ['N', 'N']]) + '</td>'; }).join('') + '</tr>';
      }).join('') + '</tbody></table></div><p class="hint">Identify all the services that impact the works within the permit boundary. Where Before You Dig shows more than one of the same service type, list each in “Details of other services identified”.</p>';
  }
  function sadHtml(f) {
    var s = f.sad || {};
    return '<div class="field pm-mf">Details of safe approach distances<div class="pb-sad"><label class="opt"><input type="checkbox" id="sad-over"' + (s.over ? ' checked' : '') + '> Overhead services</label><label class="opt"><input type="checkbox" id="sad-under"' + (s.under ? ' checked' : '') + '> Underground services</label>' +
      '<label class="field">Mechanical plant details<input type="text" id="sad-plant" value="' + esc(s.plant || '') + '"></label><label class="field">Width (mm)<input type="number" id="sad-w" inputmode="numeric" min="0" step="1" value="' + esc(s.w == null ? '' : s.w) + '"></label><label class="field">Depth (mm)<input type="number" id="sad-d" inputmode="numeric" min="0" step="1" value="' + esc(s.d == null ? '' : s.d) + '"></label></div></div>';
  }
  /** Wires the questionnaire: N answers are flagged, a count of what is left, "All Y". */
  function bindForm(el) {
    var count = function () {
      var b = readB(el), n = b.filter(function (v) { return v === 'N'; }).length, left = b.filter(function (v) { return !v; }).length;
      var c = el.querySelector('#pb-count'); if (c) c.innerHTML = (left ? esc(left + ' of ' + PART_B.length + ' not answered') : 'All ' + PART_B.length + ' answered') + (n ? ' · <b class="pb-nflag">' + n + ' answered N</b>' : '');
    };
    el.addEventListener('change', function (e) { if (e.target && /^pb-\d/.test(e.target.name || '')) count(); });
    var y = el.querySelector('[data-a=pb-y]');
    if (y) y.onclick = function () { [].forEach.call(el.querySelectorAll('.pb-row input[value=Y]'), function (i) { if (!el.querySelector('input[name="' + i.name + '"]:checked')) i.checked = true; }); count(); };
    count();
  }
  function readB(el) { return PART_B.map(function (it) { var c = el.querySelector('input[name="pb-' + it.i + '"]:checked'); return c ? c.value : ''; }); }
  /** The questionnaire's answers, into the permit's fields (f). */
  function read(el, f) {
    f.b = readB(el);
    var o = el.querySelector('#pb-other'); f.bOther = o ? o.value.trim() : '';
    var svc = {}; SVC.forEach(function (n, i) { var r = {}; SVC_COLS.forEach(function (c) { var x = el.querySelector('input[name="sv-' + i + '-' + c[0] + '"]:checked'); if (x) r[c[0]] = x.value; }); if (Object.keys(r).length) svc[n] = r; });
    f.svc = svc; var so = el.querySelector('#pb-svcother'); f.svcOther = so ? so.value.trim() : '';
    var g = function (id) { return el.querySelector('#' + id); }, num = function (id) { var v = g(id) ? g(id).value.trim() : ''; return v === '' ? null : +v; };
    if (g('sad-over')) f.sad = { over: g('sad-over').checked, under: g('sad-under').checked, plant: g('sad-plant').value.trim(), w: num('sad-w'), d: num('sad-d') };
    return f;
  }
  function check(f) {
    var left = (f.b || []).filter(function (v) { return !v; }).length;
    if (left) return 'Answer every Part B item (Y, N or N/A): ' + left + ' left.';
    return '';
  }
  function noAnswers(f) { return (f.b || []).map(function (v, i) { return v === 'N' ? PART_B[i] : null; }).filter(Boolean); }
  /** A line for the permit's details and its clash review: how Part B was answered. */
  function summary(f) {
    var b = f.b || [], c = { Y: 0, N: 0, NA: 0 }; b.forEach(function (v) { if (c[v] != null) c[v]++; });
    return c.Y + ' Y · ' + c.N + ' N · ' + c.NA + ' N/A' + (b.length < PART_B.length || b.some(function (v) { return !v; }) ? ' · ' + b.filter(function (v) { return !v; }).length + ' not answered' : '');
  }

  // ---------- dates ----------
  function two(n) { return (n < 10 ? '0' : '') + n; }
  function dmy(t) { if (!t) return ''; var d = new Date(t); return two(d.getDate()) + '/' + two(d.getMonth() + 1) + '/' + d.getFullYear(); }
  function hm(t) { if (!t) return ''; var d = new Date(t); return two(d.getHours()) + ':' + two(d.getMinutes()); }
  function dueTxt(v) { if (!v) return ''; var t = Date.parse(v); return isFinite(t) ? dmy(t) : String(v); }

  // ---------- what was recorded, part by part (from the permit's log) ----------
  function record(p) {
    var log = (p.log || []).slice().sort(function (a, b) { return a.t - b.t; }), lastOf = function (a) { return log.filter(function (e) { return e.act === a; }).pop() || null; };
    var close = lastOf('close');
    return {
      approve: lastOf('approve'), issue: log.filter(function (e) { return e.act === 'issue'; })[0] || null,
      crew: log.filter(function (e) { return e.act === 'signon'; }), daily: log.filter(function (e) { return e.act === 'revalidate'; }),
      extend: log.filter(function (e) { return e.act === 'extend'; }).slice(0, 3), transfer: log.filter(function (e) { return e.act === 'transfer'; }),
      closeA: close, closeI: close && close.issuer ? close.issuer : null,
      actions: log.filter(function (e) { return e.act === 'revalidate' && e.ca; }).reduce(function (a, e) { return a.concat(e.ca.map(function (r) { return Object.assign({ t: e.t }, r); })); }, [])
    };
  }

  // =================================== the Word form ===================================
  var W = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main', NS = 'xmlns:w="' + W + '" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"';
  function kids(n, name) { var o = []; for (var c = n.firstChild; c; c = c.nextSibling) if (c.nodeType === 1 && c.localName === name && c.namespaceURI === W) o.push(c); return o; }
  function xmlEsc(s) { return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'); }
  /** Fills the template; ctx: { sigs: { eventId: jpeg bytes 300×100 }, plan: { bytes, w, h } | null, assets: [text], extra: [text] }. Resolves a Blob. */
  function fillDocx(p, ctx) {
    ctx = ctx || {};
    return fetch(TEMPLATE).then(function (r) { if (!r.ok) throw new Error('The Permit to Excavate template could not be loaded (' + r.status + ').'); return r.arrayBuffer(); }).then(function (buf) { return JSZip.loadAsync(buf); }).then(function (zip) {
      return Promise.all([zip.file('word/document.xml').async('string'), zip.file('word/_rels/document.xml.rels').async('string')]).then(function (xs) {
        var dp = new DOMParser(), doc = dp.parseFromString(xs[0], 'application/xml'), rels = dp.parseFromString(xs[1], 'application/xml');
        var tables = doc.getElementsByTagNameNS(W, 'tbl'), boxes = doc.getElementsByTagNameNS(W, 'checkBox'), nImg = 0, f = p.f || {}, R = record(p), extra = (ctx.extra || []).slice();
        var cell = function (t, r, c) { var tr = kids(tables[t], 'tr')[r]; return tr ? kids(tr, 'tc')[c] || null : null; };
        var frag = function (xml) { var d = dp.parseFromString('<w:r ' + NS + '>' + xml + '</w:r>', 'application/xml'); return doc.importNode(d.documentElement, true); };
        var rPr = function (sz, b) { return '<w:rPr><w:rFonts w:ascii="Arial" w:hAnsi="Arial" w:cs="Arial"/>' + (b ? '<w:b/>' : '') + '<w:sz w:val="' + (sz || 16) + '"/><w:szCs w:val="' + (sz || 16) + '"/></w:rPr>'; };
        var textRun = function (s, sz, b) { return frag(rPr(sz, b) + String(s).split('\n').map(function (ln, i) { return (i ? '<w:br/>' : '') + '<w:t xml:space="preserve">' + xmlEsc(ln) + '</w:t>'; }).join('')); };
        var para = function (tc) { var ps = kids(tc, 'p'); if (ps.length) return ps[0]; var pp = doc.createElementNS(W, 'w:p'); tc.appendChild(pp); return pp; };
        var clear = function (tc) { kids(tc, 'p').forEach(function (pp) { kids(pp, 'r').forEach(function (r) { pp.removeChild(r); }); }); };
        /** Writes into a cell: o.replace empties it first, o.before puts the text in front of what is there. */
        var put = function (tc, s, o) {
          o = o || {}; if (!tc || s == null || s === '') return;
          if (o.replace) clear(tc);
          var pp = para(tc), run = textRun(s, o.sz, o.b);
          if (o.newPara) { pp = doc.createElementNS(W, 'w:p'); tc.appendChild(pp); }
          if (o.before && pp.firstChild) { var first = kids(pp, 'r')[0]; pp.insertBefore(run, first || null); } else pp.appendChild(run);
        };
        var tickRun = function () { return frag('<w:rPr><w:sz w:val="18"/></w:rPr><w:sym w:font="Wingdings" w:char="F0FC"/>'); };
        var tickCell = function (tc) { if (!tc) return; clear(tc); var pp = para(tc); pp.appendChild(tickRun()); };
        var box = function (i, on) {
          var cb = boxes[i]; if (!cb || !on) return;
          var def = kids(cb, 'default')[0]; if (def) def.setAttributeNS(W, 'w:val', '1');
          if (!kids(cb, 'checked').length) { var ch = doc.createElementNS(W, 'w:checked'); if (def && def.nextSibling) cb.insertBefore(ch, def.nextSibling); else cb.appendChild(ch); }
        };
        var image = function (bytes, w, h, cx, cy, ext) {
          nImg++; var id = 'rIdGC' + nImg, nm = 'gc' + nImg + '.' + ext;
          zip.file('word/media/' + nm, bytes);
          var rel = rels.createElementNS('http://schemas.openxmlformats.org/package/2006/relationships', 'Relationship');
          rel.setAttribute('Id', id); rel.setAttribute('Type', 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/image'); rel.setAttribute('Target', 'media/' + nm);
          rels.documentElement.appendChild(rel);
          var did = 9000 + nImg;
          return frag('<w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent cx="' + cx + '" cy="' + cy + '"/><wp:docPr id="' + did + '" name="GeoCanvas ' + nImg + '"/>' +
            '<a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic><pic:nvPicPr><pic:cNvPr id="' + did + '" name="' + nm + '"/><pic:cNvPicPr/></pic:nvPicPr>' +
            '<pic:blipFill><a:blip r:embed="' + id + '"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="' + cx + '" cy="' + cy + '"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing>');
        };
        var sig = function (tc, e, hCm) { // a signature (300×100 picture) in a cell, or the name if none
          if (!tc || !e) return;
          var b = e && ctx.sigs && ctx.sigs[e.id];
          if (b) { clear(tc); var h = Math.round((hCm || 0.75) * 360000); para(tc).appendChild(image(b, 300, 100, h * 3, h, 'jpeg')); }
        };
        var check = function (t, r, c, re) { var tc = cell(t, r, c), tx = tc ? tc.textContent.replace(/\s+/g, ' ') : ''; if (!re.test(tx)) throw new Error('This is not the expected Permit to Excavate form (' + FORM_ID + '): “' + tx.slice(0, 40) + '” found where ' + re + ' was expected.'); };
        // make sure it is the form this was written for
        if (tables.length < 10 || boxes.length !== 111) throw new Error('This is not the expected Permit to Excavate form (' + FORM_ID + ').');
        check(0, 3, 0, /^Project Name/); check(0, 6, 0, /^Start Date/); check(1, 0, 0, /^Before You Dig/); check(3, 8, 0, /^Other/); check(4, 4, 0, /^Electricity/); check(5, 6, 0, /^Permit Issuer/); check(9, 53, 0, /CORRECTIVE ACTIONS/);

        // ---- Part A
        put(cell(0, 3, 1), f.projectName); put(cell(0, 3, 3), f.projectNo); put(cell(0, 4, 1), f.org); put(cell(0, 4, 3), p.no);
        put(cell(0, 5, 1), f.location); put(cell(0, 5, 3), f.swms); put(cell(0, 5, 5), f.chainage, { sz: 14 });
        put(cell(0, 6, 1), dmy(p.from), { replace: true }); put(cell(0, 6, 3), hm(p.from), { replace: true }); put(cell(0, 6, 5), dmy(p.to), { replace: true }); put(cell(0, 6, 7), hm(p.to), { replace: true });
        put(cell(0, 7, 1), p.holder); put(cell(0, 7, 3), p.company);
        PLANS.forEach(function (n, i) { box(i, (f.plans || []).indexOf(n) >= 0); });
        var other = [f.otherSvc, f.byda ? 'Before You Dig job ' + f.byda + (f.bydaDate ? ', plans dated ' + dueTxt(f.bydaDate) : '') + '.' : ''].filter(Boolean).join('\n');
        put(cell(0, 10, 1), other);
        var sad = f.sad || {}; box(7, sad.over); box(8, sad.under);
        if (sad.plant) put(cell(0, 13, 1), sad.plant, { newPara: true });
        if (sad.w != null) put(cell(0, 13, 2), sad.w + ' ', { before: true });
        if (sad.d != null) put(cell(0, 14, 2), sad.d + ' ', { before: true });
        put(cell(0, 15, 1), p.scope);
        // ---- Part B: tick boxes (Y, N, N/A) in reading order
        (f.b || []).forEach(function (v, k) {
          var base = k < 16 ? 9 + 6 * Math.floor(k / 2) + 3 * (k % 2) : 57 + 6 * Math.floor((k - 16) / 2) + 3 * ((k - 16) % 2);
          box(base + ({ Y: 0, N: 1, NA: 2 }[v]), v === 'Y' || v === 'N' || v === 'NA');
        });
        if (f.bOther) put(cell(3, 8, 0), f.bOther, { newPara: true });
        // the services table: a tick in Y or N of each column
        SVC.forEach(function (n, i) {
          var r = (f.svc || {})[n]; if (!r) return;
          var row = i < 5 ? 4 + i : 4 + i - 5, c0 = i < 5 ? 1 : 10;
          SVC_COLS.forEach(function (c, j) { if (r[c[0]] === 'Y') tickCell(cell(4, row, c0 + 2 * j)); else if (r[c[0]] === 'N') tickCell(cell(4, row, c0 + 2 * j + 1)); });
        });
        if (f.svcOther) put(cell(4, 8, 0), f.svcOther, { newPara: true });
        put(cell(4, 9, 1), p.conditions);
        // ---- Part C (issuer)
        var A = R.approve;
        if (A) {
          (A.check || []).forEach(function (v, i) { tickCell(cell(5, 2 + (i % 3), (i < 3 ? 0 : 3) + (v ? 0 : 1))); });
          put(cell(5, 6, 1), A.name || A.by); sig(cell(5, 6, 3), A); put(cell(5, 6, 5), dmy(A.t), { replace: true });
        }
        // ---- Part D (acceptor), E and F (cancellation)
        if (R.issue) { put(cell(6, 2, 1), R.issue.name || R.issue.by); sig(cell(6, 2, 3), R.issue); put(cell(6, 2, 5), dmy(R.issue.t), { replace: true }); }
        if (R.closeA) { put(cell(6, 6, 1), R.closeA.name || R.closeA.by); sig(cell(6, 6, 3), R.closeA); put(cell(6, 6, 5), dmy(R.closeA.t), { replace: true }); }
        if (R.closeI) { put(cell(6, 9, 1), R.closeI.name); sig(cell(6, 9, 3), { id: R.closeA.id + ':i' }); put(cell(6, 9, 5), dmy(R.closeA.t), { replace: true }); }
        // ---- Part G (revalidations)
        R.extend.forEach(function (e, i) { var r0 = 2 + 3 * i; put(cell(7, r0, 2), e.name || e.by); put(cell(7, r0 + 2, 1), dmy(e.to)); sig(cell(7, r0 + 2, 3), e); put(cell(7, r0 + 2, 5), dmy(e.t)); });
        // ---- Part H (transfers)
        R.transfer.forEach(function (e, i) {
          if (i > 9) { extra.push('Transfer ' + (i + 1) + ', ' + dmy(e.t) + ': issuer ' + (e.iss && e.iss.name) + ', releasing ' + (e.rel && e.rel.name) + ', new acceptor ' + (e.nu && e.nu.name)); return; }
          var r0 = 5 + i; put(cell(8, r0, 0), dmy(e.t));
          [['iss', 1], ['rel', 2], ['nu', 3]].forEach(function (k) { var who = e[k[0]] || {}; sig(cell(8, r0, k[1]), { id: e.id + ':' + k[0] }, 0.55); put(cell(8, r0, k[1]), who.name, { newPara: !!(ctx.sigs && ctx.sigs[e.id + ':' + k[0]]), sz: 14 }); });
        });
        // ---- Part I (workers)
        R.crew.forEach(function (e, i) {
          if (i > 16) { extra.push('Worker ' + (i + 1) + ': ' + (e.name || e.by) + (e.role ? ' (' + e.role + ')' : '') + ', signed on ' + dmy(e.t)); return; }
          put(cell(9, 3 + i, 0), (e.name || e.by) + (e.role ? ' (' + e.role + ')' : '')); sig(cell(9, 3 + i, 1), e, 0.55); put(cell(9, 3 + i, 2), dmy(e.t));
        });
        // ---- Part J (daily inspections) and the corrective actions
        R.daily.forEach(function (e, i) {
          if (i > 30) { extra.push('Daily inspection ' + (i + 1) + ': ' + (e.name || e.by) + ', ' + dmy(e.t)); return; }
          put(cell(9, 22 + i, 1), e.name || e.by); sig(cell(9, 22 + i, 2), e, 0.5); put(cell(9, 22 + i, 3), dmy(e.t));
        });
        R.actions.forEach(function (a, i) {
          if (i > 7) { extra.push('Corrective action ' + (i + 1) + ': ' + [a.obs, a.act, a.owner, dueTxt(a.due)].filter(Boolean).join(' · ')); return; }
          put(cell(9, 55 + i, 1), a.obs); put(cell(9, 55 + i, 2), a.act); put(cell(9, 55 + i, 3), a.owner); put(cell(9, 55 + i, 4), dueTxt(a.due));
        });
        // ---- the plan, the assets and anything that did not fit: a last page
        var body = doc.getElementsByTagNameNS(W, 'body')[0], last = kids(body, 'sectPr')[0] || null;
        var addP = function (runs, br) { var pp = doc.createElementNS(W, 'w:p'); if (br) pp.appendChild(frag('<w:br w:type="page"/>')); runs.forEach(function (r) { pp.appendChild(r); }); body.insertBefore(pp, last); };
        if (ctx.plan || (ctx.assets && ctx.assets.length) || (ctx.docs && ctx.docs.length) || extra.length) {
          addP([textRun('Attachment to Permit to Excavate ' + p.no + (p.title ? ' · ' + p.title : ''), 24, true)], true);
          if (ctx.plan) { var wcm = 17.5, cx = Math.round(wcm * 360000), cy = Math.round(cx * ctx.plan.h / ctx.plan.w); addP([image(ctx.plan.bytes, ctx.plan.w, ctx.plan.h, cx, cy, 'jpeg')]); }
          if (ctx.plan && ctx.plan.note) addP([textRun(ctx.plan.note, 14)]);
          if (ctx.assets && ctx.assets.length) { addP([textRun('Assets in and near the area (' + ctx.assets.length + ')', 18, true)]); ctx.assets.forEach(function (t) { addP([textRun(t, 15)]); }); }
          if (ctx.docs && ctx.docs.length) { addP([textRun('Attached documents (' + ctx.docs.length + ')', 18, true)]); ctx.docs.forEach(function (t) { addP([textRun(t, 15)]); }); }
          if (extra.length) { addP([textRun('Continued from the form', 18, true)]); extra.forEach(function (t) { addP([textRun(t, 15)]); }); }
        }
        var ser = new XMLSerializer();
        zip.file('word/document.xml', ser.serializeToString(doc));
        zip.file('word/_rels/document.xml.rels', ser.serializeToString(rels));
        return zip.generateAsync({ type: 'blob', mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', compression: 'DEFLATE' });
      });
    });
  }

  // =================================== the same form as PDF pages ===================================
  /** Draws Parts A–J on A4 pages of doc (GC.pdf.Doc); ctx as for fillDocx (sigs as jpeg bytes 300×100), plus logo. */
  function drawPdf(doc, p, ctx) {
    ctx = ctx || {};
    var D = GC.pdf, Wp = 595.28, Hp = 841.89, M = 28, cw = Wp - 2 * M, y = 0, pg = 0, f = p.f || {}, R = record(p);
    var ink = '#111111', grey = '#5c6862', band = '#3c3c3c', lab = '#e7e9e6', line = '#7d8580', red = '#b71c1c', sigImg = {};
    var sigName = function (id) { var b = ctx.sigs && ctx.sigs[id]; if (!b) return null; if (!sigImg[id]) sigImg[id] = doc.jpeg(b, 300, 100); return sigImg[id]; };
    var foot = function () { doc.text(M, Hp - 20, 'Title: Permit to Excavate   ID: ' + FORM_ID.replace(' Version ', '  Version: ') + '   Permit ' + p.no, 7, false, grey); doc.text(Wp - M - 40, Hp - 20, 'Page ' + pg, 7, false, grey); };
    var page = function () { if (pg) foot(); doc.page(Wp, Hp); pg++; y = M; };
    var need = function (h) { if (y + h > Hp - 34) { page(); return true; } return false; };
    var part = function (t, sub) { need(40); doc.rect(M, y, cw, 16, band); doc.text(M + 5, y + 11.5, t, 9.5, true, '#ffffff'); if (sub) doc.text(M + 8 + D.textWidth(t, 9.5, true), y + 11.5, sub, 7.5, false, '#ffffff'); y += 16; };
    var wrapH = function (s, sz, b, w) { return D.wrap(String(s == null ? '' : s), sz, b, w); };
    var para = function (s, sz, b, col) { sz = sz || 7.5; var ls = wrapH(s, sz, b, cw - 8); need(ls.length * sz * 1.3 + 6); doc.rect(M, y, cw, ls.length * sz * 1.3 + 5, null, line, 0.5); ls.forEach(function (l, i) { doc.text(M + 4, y + 3 + (i + 1) * sz * 1.25, l, sz, b, col || ink); }); y += ls.length * sz * 1.3 + 5; };
    var tick = function (x, yy, s, on) { doc.rect(x, yy, s, s, '#ffffff', ink, 0.6); if (on) { doc.line(x + s * 0.2, yy + s * 0.55, x + s * 0.42, yy + s * 0.8, ink, 1.2); doc.line(x + s * 0.42, yy + s * 0.8, x + s * 0.85, yy + s * 0.18, ink, 1.2); } };
    /** One table row: cells [{ w (share), t, label, b, sig: eventId, ticks: [[label, on]], c: colour }]; returns its height. */
    var row = function (cells, minH) {
      var tot = cells.reduce(function (s, c) { return s + (c.w || 1); }, 0), x = M, sz = 7.2;
      var lines = cells.map(function (c) { var w = cw * (c.w || 1) / tot - 6 - (c.tickR != null ? 12 : 0); return c.t != null ? wrapH(c.t, c.sz || sz, c.b || c.label, w) : []; });
      var h = Math.max(minH || 14, Math.max.apply(null, lines.map(function (ls, i) { return ls.length * (cells[i].sz || sz) * 1.3 + 6; })), cells.some(function (c) { return c.sig && sigName(c.sig); }) ? 26 : 0);
      need(h);
      cells.forEach(function (c, i) {
        var w = cw * (c.w || 1) / tot; doc.rect(x, y, w, h, c.label ? lab : c.fill || '#ffffff', line, 0.5);
        lines[i].forEach(function (l, k) { doc.text(x + 3, y + 3 + (k + 1) * (c.sz || sz) * 1.22, l, c.sz || sz, c.b || c.label, c.c || ink); });
        if (c.ticks) { var tx = x + 4; c.ticks.forEach(function (tk) { doc.text(tx, y + h / 2 + 2.5, tk[0], 7, true, ink); tx += D.textWidth(tk[0], 7, true) + 2; tick(tx, y + h / 2 - 4, 8, tk[1]); tx += 12; }); }
        if (c.tickR != null) tick(x + w - 12, y + h / 2 - 4, 8, c.tickR);
        if (c.sig) { var nm = sigName(c.sig); if (nm) doc.image(nm, x + 3, y + 2, Math.min(w - 6, (h - 4) * 3), Math.min(h - 4, (w - 6) / 3)); }
        x += w;
      });
      y += h; return h;
    };
    var gap = function (k) { y += k || 6; };
    page();
    // title
    if (ctx.logo) { var lw = 70, lh = lw * ctx.logo.h / ctx.logo.w; if (lh > 30) { lh = 30; lw = lh * ctx.logo.w / ctx.logo.h; } doc.image(doc.jpeg(ctx.logo.bytes, ctx.logo.w, ctx.logo.h), Wp - M - lw, y, lw, lh); }
    doc.text(M, y + 24, 'Permit to Excavate', 22, false, ink); y += 34; doc.line(M, y, M + cw, y, '#e8710a', 1.2); y += 8;
    // ---- Part A
    part('PART A: PERMIT DETAILS:', '(completed by Permit Requester)');
    para('The Permit to Excavate directly relates to the excavation or ground disturbance of the ground, this includes: excavation or trenching; ground disturbance; installation of fencing at a depth greater than 150mm; cut and cover operations; excavation of shafts.');
    row([{ t: 'Project Name:', label: 1, w: 1.2 }, { t: f.projectName, w: 3 }, { t: 'Project No:', label: 1, w: 1 }, { t: f.projectNo, w: 1.6 }]);
    row([{ t: 'Organisation Name:', label: 1, w: 1.2 }, { t: f.org, w: 3 }, { t: 'Permit No:', label: 1, w: 1 }, { t: p.no, w: 1.6, b: 1 }]);
    row([{ t: 'Work Location:', label: 1, w: 1.2 }, { t: f.location, w: 1.7 }, { t: 'SWMS Reference No:', label: 1, w: 1 }, { t: f.swms, w: 1 }, { t: 'Chainage / Lot No:', label: 1, w: 0.9 }, { t: f.chainage, w: 1 }]);
    row([{ t: 'Start Date:', label: 1 }, { t: dmy(p.from) }, { t: 'Start Time:', label: 1 }, { t: hm(p.from) }, { t: 'Finish Date:', label: 1 }, { t: dmy(p.to) }, { t: 'Finish Time:', label: 1 }, { t: hm(p.to) }]);
    row([{ t: 'Name of Person Responsible for Works:', label: 1, w: 1.2 }, { t: p.holder, w: 2 }, { t: 'Responsible Person’s Organisation:', label: 1, w: 1.2 }, { t: p.company, w: 2 }]);
    var pl = f.plans || [];
    row([{ t: 'Services Identified on Plans', label: 1, w: 1 }].concat(PLANS.slice(0, 4).map(function (n) { return { w: 1.3, t: n, sz: 6.5, tickR: pl.indexOf(n) >= 0 }; })), 18);
    row([{ t: '', label: 1, w: 1 }].concat(PLANS.slice(4).map(function (n) { return { w: 1.3 * 4 / 3, t: n, sz: 6.5, tickR: pl.indexOf(n) >= 0 }; })), 18);
    row([{ t: 'Details of other services identified:', label: 1, w: 1 }, { t: [f.otherSvc, f.byda ? 'Before You Dig job ' + f.byda + (f.bydaDate ? ', plans dated ' + dueTxt(f.bydaDate) : '') : ''].filter(Boolean).join('. '), w: 4 }], 24);
    var sad = f.sad || {};
    row([{ t: 'Details of Safe Approach Distances', label: 1, b: 1 }]);
    row([{ ticks: [['Overhead Services', !!sad.over]], w: 1.4 }, { t: 'Mechanical Plant Details:', label: 1, w: 1 }, { t: sad.plant, w: 1.8 }, { t: (sad.w != null ? sad.w + ' ' : '') + 'mm (Width)', w: 1 }]);
    row([{ ticks: [['Underground Services', !!sad.under]], w: 1.4 }, { t: '', label: 1, w: 1 }, { t: '', w: 1.8 }, { t: (sad.d != null ? sad.d + ' ' : '') + 'mm (Depth)', w: 1 }]);
    row([{ t: 'Scope of Works (as per referenced SWMS and attached plans / drawings / sketches):', label: 1, w: 1 }, { t: p.scope, w: 4 }], 40);
    gap();
    // ---- Part B
    part('PART B: PRE-EXCAVATION VERIFICATION AND HAZARD CONTROLS:', 'Tick as required (completed by Permit Requester)');
    para(SAY.B, 7.2, true);
    var b = f.b || [];
    for (var k = 0; k < PART_B.length; k += 2) {
      var cellsB = [];
      [PART_B[k], PART_B[k + 1]].forEach(function (it) {
        if (!it) return;
        var v = b[it.i], q = it.q + (it.atl ? ' (Above the Line)' : '') + (it.other && f.bOther ? ': ' + f.bOther : '') + (it.note ? ' ' : '');
        cellsB.push({ t: it.q + (it.atl ? ' (Above the Line)' : '') + (it.other && f.bOther ? ': ' + f.bOther : '') + (it.note ? '. Note: ' + it.note : ''), w: 3.1, sz: 6.8, c: v === 'N' ? red : ink });
        cellsB.push({ ticks: [['Y', v === 'Y'], ['N', v === 'N'], ['N/A', v === 'NA']], w: 1.25, fill: v === 'N' ? '#fdecea' : null });
      });
      row(cellsB, 22);
    }
    gap();
    para('NOTE: Identify all the services that impact the works within the permit boundary. Where there is more than one of the same service type shown on Before You Dig information, additional line(s) shall be added to represent each individual service.', 7, true);
    row([{ t: 'Service Description', label: 1, w: 1.3 }].concat(SVC_COLS.map(function (c) { return { t: c[1], label: 1, w: 1, sz: 6.5 }; })).concat([{ t: 'Service Description', label: 1, w: 1.3 }]).concat(SVC_COLS.map(function (c) { return { t: c[1], label: 1, w: 1, sz: 6.5 }; })), 24);
    for (var s = 0; s < 5; s++) {
      var sv = function (i) { if (i >= SVC.length) return [{ t: '', w: 1.3 }].concat(SVC_COLS.map(function () { return { t: '', w: 1 }; })); var n = SVC[i], r = (f.svc || {})[n] || {}; return [{ t: n === 'Other' && f.svcOther ? 'Other: ' + f.svcOther : n, label: 1, w: 1.3 }].concat(SVC_COLS.map(function (c) { return { ticks: [['Y', r[c[0]] === 'Y'], ['N', r[c[0]] === 'N']], w: 1 }; })); };
      row(sv(s).concat(sv(s + 5)), 16);
    }
    row([{ t: 'Further site specific precautions to be taken:', label: 1, w: 1 }, { t: p.conditions, w: 4 }], 34);
    gap();
    // ---- Part C
    var A = R.approve;
    part('PART C: PERMIT ISSUE', '(completed by Permit Issuer)');
    for (var c3 = 0; c3 < 3; c3++) row([{ ticks: [['Y', !!(A && A.check && A.check[c3])], ['N', !!(A && A.check && A.check[c3] === false)]], w: 1 }, { t: PART_C[c3], w: 3, sz: 6.8 }, { ticks: [['Y', !!(A && A.check && A.check[c3 + 3])], ['N', !!(A && A.check && A.check[c3 + 3] === false)]], w: 1 }, { t: PART_C[c3 + 3], w: 3, sz: 6.8 }], 20);
    para(SAY.C, 7);
    row([{ t: 'Permit Issuer:', label: 1 }, { t: A ? A.name || A.by : '', w: 1.6 }, { t: 'Signature:', label: 1 }, { sig: A && A.id, w: 1.6 }, { t: 'Date:', label: 1, w: 0.6 }, { t: A ? dmy(A.t) : '', w: 1 }], 24);
    gap();
    // ---- Parts D, E, F
    var signer = function (who, e, sigId) { row([{ t: who, label: 1 }, { t: e ? e.name || e.by : '', w: 1.6 }, { t: 'Signature:', label: 1 }, { sig: e && (sigId || e.id), w: 1.6 }, { t: 'Date:', label: 1, w: 0.6 }, { t: e ? dmy(e.t) : '', w: 1 }], 24); };
    part('PART D: PERMIT ACCEPTANCE', '(completed by Permit Acceptor)'); para(SAY.D, 7); para(SAY.D2, 7); signer('Permit Acceptor:', R.issue); gap();
    part('PART E: PERMIT CANCELLATION', '(completed by Permit Acceptor)'); para(SAY.E, 7); signer('Permit Acceptor:', R.closeA); gap();
    part('PART F: PERMIT CANCELLATION', '(completed by Permit Issuer)'); para(SAY.F, 7); signer('Permit Issuer:', R.closeI ? { name: R.closeI.name, t: R.closeA.t, id: R.closeA.id + ':i' } : null); gap();
    // ---- Part G
    part('PART G: PERMIT REVALIDATION', '(Completed by Permit Issuer)'); para(SAY.G0, 7);
    ['1st Permit Revalidation', '2nd Permit Revalidation', '3rd (Final) Permit Revalidation'].forEach(function (t, i) {
      var e = R.extend[i];
      row([{ t: t, label: 1, w: 1.2 }, { t: 'Name of Competent Person: ' + (e ? e.name || e.by : ''), w: 4 }]);
      row([{ t: '', label: 1, w: 1.2 }, { t: SAY.G, w: 4, sz: 6.8 }]);
      row([{ t: 'Expiry Date:', label: 1, w: 1.2 }, { t: e ? dmy(e.to) : '', w: 1 }, { t: 'Signature:', label: 1, w: 0.8 }, { sig: e && e.id, w: 1.4 }, { t: 'Date:', label: 1, w: 0.5 }, { t: e ? dmy(e.t) : '', w: 0.8 }], 24);
    });
    gap();
    // ---- Part H
    part('PART H: PERMIT TO WORK TRANSFER', '(where responsibility is transferred to another Permit Acceptor)');
    para(SAY.H1 + ' ' + SAY.H2 + ' ' + SAY.H3, 6.8);
    row([{ t: 'DATE', label: 1, w: 0.7 }, { t: 'PERMIT ISSUER', label: 1 }, { t: 'RELEASING PERMIT ACCEPTOR', label: 1 }, { t: 'NEW PERMIT ACCEPTOR', label: 1 }]);
    var tr = R.transfer.length ? R.transfer : [null, null];
    tr.forEach(function (e) { row([{ t: e ? dmy(e.t) : '', w: 0.7 }].concat(['iss', 'rel', 'nu'].map(function (k) { return { sig: e && e.id + ':' + k, t: e && e[k] ? '\n\n\n' + (e[k].name || '') : '' }; })), 26); });
    gap();
    // ---- Part I
    part('PART I: PERMIT ACCEPTANCE', '(names of workers under this Permit to Work)'); para(SAY.I, 6.8);
    row([{ t: 'PRINT NAME', label: 1, w: 1.4 }, { t: 'SIGNATURE', label: 1, w: 1.4 }, { t: 'DATE', label: 1, w: 0.7 }]);
    (R.crew.length ? R.crew : [null, null, null]).forEach(function (e) { row([{ t: e ? (e.name || e.by) + (e.role ? ' (' + e.role + ')' : '') : '', w: 1.4 }, { sig: e && e.id, w: 1.4 }, { t: e ? dmy(e.t) : '', w: 0.7 }], 24); });
    gap();
    // ---- Part J
    part('PART J: DAILY EXCAVATION INSPECTION'); para(SAY.J, 6.8, true);
    row([{ t: 'SAFE EXCAVATION INSPECTION CRITERIA (checked at each inspection)', label: 1, w: 2.4 }, { t: 'NAME', label: 1 }, { t: 'SIGNATURE', label: 1 }, { t: 'DATE', label: 1, w: 0.6 }]);
    var nJ = Math.max(R.daily.length, PART_J.length);
    for (var j = 0; j < nJ; j++) { var e = R.daily[j]; row([{ t: PART_J[j] || '', w: 2.4, sz: 6.4 }, { t: e ? e.name || e.by : '' }, { sig: e && e.id }, { t: e ? dmy(e.t) : '', w: 0.6 }], 22); }
    gap();
    row([{ t: 'EXCAVATION INSPECTION CORRECTIVE ACTIONS:', label: 1, b: 1 }]);
    row([{ t: '#', label: 1, w: 0.3 }, { t: 'OBSERVATION', label: 1, w: 2 }, { t: 'ACTION', label: 1, w: 2 }, { t: 'OWNER', label: 1 }, { t: 'DUE DATE', label: 1, w: 0.8 }]);
    var acts = R.actions.length ? R.actions : [];
    for (var a = 0; a < Math.max(8, acts.length); a++) { var ca = acts[a] || {}; row([{ t: String(a + 1), w: 0.3 }, { t: ca.obs || '', w: 2 }, { t: ca.act || '', w: 2 }, { t: ca.owner || '' }, { t: dueTxt(ca.due), w: 0.8 }], 16); }
    foot();
    return doc;
  }

  global.PTE = { PART_A: PART_A, PART_B: PART_B, PART_C: PART_C, PART_J: PART_J, SVC: SVC, SVC_COLS: SVC_COLS, PLANS: PLANS, SAY: SAY, MAX_DAYS: MAX_DAYS, REVAL_DAYS: REVAL_DAYS, FORM_ID: FORM_ID,
    partBHtml: partBHtml, svcHtml: svcHtml, sadHtml: sadHtml, bindForm: bindForm, read: read, check: check, noAnswers: noAnswers, summary: summary, record: record, fillDocx: fillDocx, drawPdf: drawPdf, dmy: dmy };
})(window);
