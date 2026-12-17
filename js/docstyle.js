/* GeoCanvas web — the document style: every PDF and Excel export in the style of the project's document template.
   An owner or admin imports the template (a Word .docx, e.g. the project's document template) under Settings › Document
   style: its logo, the project title, project and contract numbers, the document number and the footer line are read
   from it (and can be edited). The style is kept in the project (and so the team's workspace), never in the app or its
   repository; a device also remembers the last style it saw, for private projects of the same job. With none, the
   exports use the same layout with the built-in logo and no project numbers.
   The layout follows the template: Arial (Helvetica in a PDF), a large dark-grey title with an orange subtitle and the
   logo top right; on a report's first page the project table (project number, document number, date published,
   revision) and the Document Approval table; dark-grey table headers with white bold text; orange sub-headings; and on
   every page the footer: a heavy rule, "Title: …", the project and contract numbers with the date published, the footer
   line (e.g. "… Uncontrolled Document when Printed") and Page X of Y. GC.pdf.T draws these on a GC.pdf.Doc; the Excel
   writer (js/inspreport.js) asks letterhead() for the rows above each sheet. */
(function (global) {
  'use strict';
  var GC = global.GC, esc = GC.esc;
  var KEY = 'gc.docstyle';
  var INK = '#58595B', ACC = '#EC6608', RULE = '#A0A0A0', LIGHT = '#F2F2F2', BLACK = '#000000';

  // ---------- the style ----------
  function cached() { try { return JSON.parse(localStorage.getItem(KEY) || 'null'); } catch (e) { return null; } }
  function remember(s) { try { localStorage.setItem(KEY, JSON.stringify(s)); } catch (e) { /* private mode, or full */ } }
  function me() { var s = GC.settings || {}, c = s.cloud || {}, u = c.user || {}; return u.name || u.email || c.device || s.lastName || 'This device'; }
  function isAdmin() { var t = GC.cloud && GC.cloud.team && GC.cloud.team(); return !t || !t.role || t.role === 'owner' || t.role === 'admin'; }
  /** The stored style in use: the project's; else (a project with none) the last this device saw; null for the built-in. */
  function stored() {
    var own = GC.project && GC.project.docstyle;
    if (own && own.v) { if (own.none) return null; var c = cached(); if (own.t > 0 && (!c || c.t !== own.t)) remember(own); return own; }
    var d = cached(); return d && d.v && !d.none ? d : null;
  }
  /** What the exports use: { ok (a template's style), title, projNo, contractNo, docNo, footer, ink, acc, logo, lw, lh, from }. */
  function get() {
    var s = stored() || {}, name = (GC.project && GC.project.name) || 'GeoCanvas';
    return { ok: !!s.v, title: s.title || name, projNo: s.projNo || '', contractNo: s.contractNo || '', docNo: s.docNo || '',
      footer: s.footer || (s.v ? '' : name + ' - Uncontrolled Document when Printed'), ink: s.ink || INK, acc: s.acc || ACC,
      logo: s.logo || null, lw: s.lw || 0, lh: s.lh || 0, from: s.from || '', t: s.t || 0, by: s.by || '' };
  }
  function set(s) {
    var p = GC.project; if (!p) return;
    p.docstyle = s; if (s && s.v && !s.none) remember(s);
    GC.markDirty(); if (GC.saveNow) GC.saveNow();
  }

  // ---------- reading a Word template ----------
  function texts(xml) { // each paragraph: { style, text } (line breaks kept)
    var doc = new DOMParser().parseFromString(xml, 'application/xml'), out = [];
    [].forEach.call(doc.getElementsByTagNameNS('*', 'p'), function (p) {
      if (p.localName !== 'p') return;
      var st = p.getElementsByTagNameNS('*', 'pStyle')[0], t = '';
      [].forEach.call(p.getElementsByTagNameNS('*', '*'), function (n) { if (n.localName === 't') t += n.textContent; else if (n.localName === 'br' || n.localName === 'cr') t += '\n'; else if (n.localName === 'tab') t += ' '; });
      out.push({ style: st ? st.getAttribute('w:val') || st.getAttributeNS(st.namespaceURI, 'val') || '' : '', text: t });
    });
    return out;
  }
  function jpegOf(src, maxW, maxH) { // a picture as a JPEG on white, at most maxW × maxH: { url, w, h }
    return GC.pdf.loadImg(src).then(function (im) {
      if (!im || !im.naturalWidth) return null;
      var k = Math.min(1, maxW / im.naturalWidth, maxH / im.naturalHeight), cv = document.createElement('canvas');
      cv.width = Math.round(im.naturalWidth * k); cv.height = Math.round(im.naturalHeight * k);
      var x = cv.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, cv.width, cv.height); x.imageSmoothingQuality = 'high'; x.drawImage(im, 0, 0, cv.width, cv.height);
      return { url: cv.toDataURL('image/jpeg', 0.9), w: cv.width, h: cv.height };
    });
  }
  /** A Word template (.docx, as an ArrayBuffer) → the style's values (the caller adds from, t, by). */
  function readDocx(buf) {
    return global.JSZip.loadAsync(buf).then(function (z) {
      var file = function (n) { var f = z.file(n); return f ? f.async('string') : Promise.resolve(''); };
      var names = Object.keys(z.files);
      var feet = names.filter(function (n) { return /^word\/footer\d*\.xml$/.test(n); }), heads = names.filter(function (n) { return /^word\/_rels\/header\d*\.xml\.rels$/.test(n); });
      return Promise.all([file('word/document.xml'), file('word/theme/theme1.xml'), Promise.all(feet.map(file)), Promise.all(heads.map(file))]).then(function (r) {
        var ps = texts(r[0] || '<x/>'), out = { v: 1 };
        var byStyle = function (re) { var p = ps.filter(function (x) { return re.test(x.style) && x.text.trim(); })[0]; return p ? p.text.trim() : ''; };
        var after = function (re) { for (var i = 0; i < ps.length - 1; i++) if (re.test(ps[i].text.trim())) { for (var j = i + 1; j < Math.min(ps.length, i + 4); j++) if (ps[j].text.trim()) return ps[j].text.trim(); } return ''; };
        out.projNo = byStyle(/^ProjectNumber$/i) || after(/^Project (number|no)\.?:?$/i);
        out.docNo = byStyle(/^DocumentNumber$/i) || after(/^Document (number|no)\.?:?$/i);
        out.title = byStyle(/^(ScheduleHeading2|Subtitle)$/i);
        // the footer: "Project No: … | Contract No: …" and the line under it
        var ft = r[2].map(function (x) { return texts(x).map(function (p) { return p.text; }).join('\n'); }).join('\n');
        var m = /Project No\.?:\s*([^|\n]+)/i.exec(ft); if (m && !out.projNo) out.projNo = m[1].trim();
        m = /Contract No\.?:\s*([^|\n]+)/i.exec(ft); if (m) out.contractNo = m[1].trim();
        var lines = ft.split('\n').map(function (s) { return s.trim(); }).filter(function (s) { return s && !/^(Title:|ID\b|Project No|Page\b)/i.test(s) && !/Contract No|Date Published|PAGE|NUMPAGES/i.test(s); });
        out.footer = lines.filter(function (s) { return /uncontrolled/i.test(s); })[0] || lines[0] || '';
        if (!out.title && out.footer) out.title = out.footer.split(' - ')[0];
        // colours: the theme's dark 2 (titles) and accent 1 (subtitles)
        var th = r[1] || '', col = function (tag) { var q = new RegExp('<a:' + tag + '>\\s*<a:srgbClr val="([0-9A-Fa-f]{6})"').exec(th); return q ? '#' + q[1].toUpperCase() : ''; };
        out.ink = col('dk2') || INK; out.acc = col('accent1') || ACC;
        // the logo: the largest picture in the headers
        var pics = [];
        r[3].forEach(function (rels) { (rels.match(/Target="media\/[^"]+"/g) || []).forEach(function (t) { var n = 'word/' + t.slice(8, -1); if (pics.indexOf(n) < 0 && z.file(n)) pics.push(n); }); });
        if (!pics.length) return out;
        return Promise.all(pics.map(function (n) { return z.file(n).async('blob'); })).then(function (bs) {
          var big = bs.map(function (b, i) { return { b: b, n: pics[i] }; }).sort(function (a, b) { return b.b.size - a.b.size; })[0];
          var u = URL.createObjectURL(big.b);
          return jpegOf(u, 900, 300).then(function (j) { URL.revokeObjectURL(u); if (j && j.w > 20 && j.h > 8) { out.logo = j.url; out.lw = j.w; out.lh = j.h; } return out; });
        });
      });
    });
  }

  // ---------- the logo for a PDF (a JPEG on white) ----------
  var builtInLogo = GC.pdf.logo, logoMemo = { t: -1, p: null };
  function logo() {
    var s = get();
    if (!s.logo) return builtInLogo();
    if (logoMemo.t === s.t && logoMemo.p) return logoMemo.p;
    var b = atob(s.logo.split(',')[1] || ''), u = new Uint8Array(b.length);
    for (var i = 0; i < b.length; i++) u[i] = b.charCodeAt(i);
    logoMemo = { t: s.t, p: Promise.resolve({ bytes: u, w: s.lw, h: s.lh }) };
    return logoMemo.p;
  }
  GC.pdf.logo = logo;

  // ---------- drawing the template on a GC.pdf.Doc ----------
  function rgb(hex) { var n = parseInt(hex.replace('#', ''), 16); return [(n >> 16 & 255) / 255, (n >> 8 & 255) / 255, (n & 255) / 255].map(function (v) { return v.toFixed(3); }).join(' '); }
  function pad(n) { return (n < 10 ? '0' : '') + n; }
  function dmy(t, sep, long) { var d = new Date(t); return pad(d.getDate()) + sep + pad(d.getMonth() + 1) + sep + (long ? d.getFullYear() : String(d.getFullYear()).slice(2)); }
  function longDate(t) { return new Date(t).toLocaleDateString('en-AU', { day: 'numeric', month: 'long', year: 'numeric' }); }
  function fitText(s, size, bold, width) {
    var P = GC.pdf; s = String(s || ''); if (P.textWidth(s, size, bold) <= width) return s;
    while (s.length > 1 && P.textWidth(s + '…', size, bold) > width) s = s.slice(0, -1);
    return s + '…';
  }
  function dash(doc, x1, y1, x2, y2, col, lw) { doc.op('q ' + rgb(col || RULE) + ' RG ' + (lw || 0.6) + ' w [2 1.5] 0 d ' + x1.toFixed(2) + ' ' + (doc.H - y1).toFixed(2) + ' m ' + x2.toFixed(2) + ' ' + (doc.H - y2).toFixed(2) + ' l S Q'); }
  /** A table header row: dark grey, white bold labels, dashed dividers. cols: [[label, width]]. Returns the row's height. */
  function thead(doc, x, y, cols, h, size) {
    h = h || 18; size = size || 8; var s = get(), cx = x, tw = cols.reduce(function (a, c) { return a + c[1]; }, 0);
    doc.rect(x, y, tw, h, s.ink);
    cols.forEach(function (c, i) { doc.text(cx + 4, y + h / 2 + size * 0.36, fitText(c[0], size, true, c[1] - 7), size, true, '#ffffff'); if (i) dash(doc, cx, y + 2, cx, y + h - 2, '#c9c9c9'); cx += c[1]; });
    return h;
  }
  /** The block at the top of a document's first page; returns the y under it.
      o: { title, sub, line, cover (a report: the project table and Document Approval), lg ({ name, w, h }: the logo on doc),
           by (prepared by), remarks, t (when), M (margin), docNo } */
  function top(doc, o) {
    var P = GC.pdf, s = get(), W = doc.W, M = o.M || 36, cw = W - 2 * M, t = o.t || Date.now(), y;
    var lw = 0, lh = 0;
    if (o.lg) { lw = o.cover ? 150 : 112; lh = lw * o.lg.h / o.lg.w; if (lh > (o.cover ? 52 : 40)) { lh = o.cover ? 52 : 40; lw = lh * o.lg.w / o.lg.h; } doc.image(o.lg.name, W - M - lw, o.cover ? 30 : 24, lw, lh); }
    if (o.cover) {
      y = 140;
      P.wrap(o.title, 28, true, cw).slice(0, 3).forEach(function (ln) { doc.text(M, y, ln, 28, true, s.ink); y += 32; });
      y += 2; doc.text(M, y, fitText(o.sub || s.title, 13, true, cw), 13, true, s.acc); y += 18;
      if (o.line) { P.wrap(o.line, 10, false, cw).slice(0, 2).forEach(function (ln) { doc.text(M, y, ln, 10, false, s.ink); y += 13; }); }
      y += 16;
      // the project table
      var rows = [['Project number:', s.projNo], ['Document number:', o.docNo || s.docNo], ['Date published', longDate(t)], ['Revision:', o.rev || 'A']].filter(function (r) { return r[1]; });
      var tw = 300, kw = 108, rh = 19;
      rows.forEach(function (r, i) {
        var yy = y + i * rh; doc.rect(M, yy, tw, rh, null, RULE, 0.6); dash(doc, M + kw, yy + 2, M + kw, yy + rh - 2);
        doc.text(M + 6, yy + 12.8, r[0], 9, true, BLACK); doc.text(M + kw + 6, yy + 12.8, fitText(r[1], 9, false, tw - kw - 10), 9, false, BLACK);
      });
      y += rows.length * rh + 22;
      // Document Approval
      doc.text(M, y, 'Document Approval', 9.5, false, BLACK); y += 8;
      var rest = (cw - 34 - 56) / 4, ac = [['Rev.', 34], ['Date', 56], ['Prepared by', rest], ['Reviewed by', rest], ['Approved by', rest], ['Remarks', rest]];
      y += thead(doc, M, y, ac, 18, 8.5);
      var row = function (vals, shade, h) {
        h = h || 18; var cx = M;
        if (shade) doc.rect(M, y, cw, h, LIGHT);
        doc.rect(M, y, cw, h, null, RULE, 0.6);
        ac.forEach(function (c, i) {
          if (i && !(shade && i === 1)) dash(doc, cx, y + 2, cx, y + h - 2);
          var v = vals[i]; if (v) doc.text(cx + 4, y + h / 2 + 3.2, fitText(v[0], 8.5, !!v[1], (shade && !i ? c[1] + ac[1][1] : c[1]) - 7), 8.5, !!v[1], v[2] || BLACK);
          cx += c[1];
        });
        y += h;
      };
      row([['A', true], [dmy(t, '-')], [o.by || ''], null, null, [o.remarks || '']]);
      row([['Signature:']], true);
      row([null, ['DD-MM-YY', false, RULE]]);
      row([['Signature:']], true);
      return y + 24;
    }
    y = 78;
    var tw2 = cw - (lw ? lw + 16 : 0);
    P.wrap(o.title, 22, true, tw2).slice(0, 2).forEach(function (ln) { doc.text(M, y, ln, 22, true, s.ink); y += 26; });
    y = Math.max(y, lh + 34);
    if (o.sub) { P.wrap(o.sub, 12, true, cw).slice(0, 2).forEach(function (ln) { doc.text(M, y, ln, 12, true, s.acc); y += 15; }); }
    if (o.line) { doc.text(M, y, fitText(o.line, 9, false, cw), 9, false, s.ink); y += 12; }
    return y + 12;
  }
  var FOOT = 62; // the room each page keeps at its foot for the footer (content stops at H - FOOT)
  /** The footer on every page: the rule, Title, the project numbers and date published, the footer line, Page X of Y. */
  function footers(doc, pages, title, t, M) {
    var s = get(), list = pages || doc.pages, n = list.length, keep = { p: doc.p, W: doc.W, H: doc.H };
    var ids = [s.projNo ? 'Project No: ' + s.projNo : '', s.contractNo ? 'Contract No: ' + s.contractNo : '', 'Date Published: ' + dmy(t || Date.now(), '/', true)].filter(Boolean).join('  |  ');
    M = M || 36;
    list.forEach(function (p, i) {
      doc.p = p; doc.W = p.W || doc.W0; doc.H = p.H || doc.H0;
      var W = doc.W, H = doc.H, pn = 'Page ' + (i + 1) + ' of ' + n, pw = GC.pdf.textWidth(pn, 7.5), room = W - 2 * M - pw - 16;
      doc.rect(M, H - 52, W - 2 * M, 2.2, BLACK);
      doc.text(M, H - 41, fitText('Title: ' + title, 7, true, room), 7, true, BLACK);
      doc.text(M, H - 32.5, fitText(ids, 7, true, room), 7, true, BLACK);
      if (s.footer) doc.text(M, H - 24, fitText(s.footer, 7, false, room), 7, false, BLACK);
      doc.text(W - M - pw, H - 24, pn, 7.5, false, BLACK);
    });
    doc.p = keep.p; doc.W = keep.W; doc.H = keep.H;
  }
  /** A heading in the content: level 1 black (13 pt), level 2 orange (11 pt). Returns the y under it. */
  function heading(doc, M, y, text, level) {
    var s = get();
    if (level === 1) { doc.text(M, y + 13, text, 13, true, BLACK); return y + 22; }
    doc.text(M, y + 11, text, 11, true, s.acc); return y + 19;
  }
  /** Orange round bullets: lines of text at x; returns the y under them. */
  function bullets(doc, x, y, items, width, size) {
    var s = get(); size = size || 9;
    items.forEach(function (t) {
      var ls = GC.pdf.wrap(t, size, false, width - 12);
      doc.circle(x + 3.2, y + size * 0.42, 2.6, s.acc);
      ls.forEach(function (ln) { doc.text(x + 12, y + size * 0.8, ln, size, false, BLACK); y += size * 1.35; });
      y += 1.5;
    });
    return y;
  }
  GC.pdf.T = { top: top, footers: footers, heading: heading, thead: thead, bullets: bullets, dash: dash, fit: fitText, FOOT: FOOT, style: get,
    INK: INK, ACC: ACC, RULE: RULE, LIGHT: LIGHT, dmy: dmy, longDate: longDate };

  // ---------- the rows above each Excel sheet ----------
  /** For the Excel writer: { title, sub, info: [[label, value]] (the first sheet's project table), footL, footR, logo }. */
  function letterhead(title, t) {
    var s = get();
    return { title: title, sub: s.title, ink: s.ink, acc: s.acc,
      info: [['Project number:', s.projNo], ['Document number:', s.docNo], ['Date published', longDate(t || Date.now())], ['Revision:', 'A']].filter(function (r) { return r[1]; }),
      footL: 'Title: ' + title + '  |  ' + [s.projNo ? 'Project No: ' + s.projNo : '', s.contractNo ? 'Contract No: ' + s.contractNo : '', 'Date Published: ' + dmy(t || Date.now(), '/', true)].filter(Boolean).join('  |  '),
      footR: (s.footer ? s.footer + '  |  ' : '') + 'Page &P of &N' };
  }

  // ---------- a sample PDF (Settings › Document style) ----------
  function sample() {
    var P = GC.pdf, doc = new P.Doc(), M = 36, W = doc.W0, H = doc.H0, cw = W - 2 * M, t = Date.now();
    return logo().then(function (l) { return l; }, function () { return null; }).then(function (l) {
      var lg = l ? { name: doc.jpeg(l.bytes, l.w, l.h), w: l.w, h: l.h } : null;
      doc.page();
      var y = top(doc, { title: 'Sample Report', sub: get().title, line: 'How every PDF from GeoCanvas looks in this style', cover: true, lg: lg, by: me(), remarks: 'Sample', t: t });
      y = heading(doc, M, y, '1.  Headings and tables', 1);
      y = heading(doc, M, y, '1.1.  A sub-heading', 2);
      var cols = [['#', 30], ['Record', 200], ['Taken', 110], ['Result', cw - 340]];
      y += thead(doc, M, y, cols);
      [['1', 'Trench check', dmy(t, '-'), 'Pass'], ['2', 'Fence at the gate', dmy(t, '-'), 'Open']].forEach(function (r) {
        var cx = M; doc.rect(M, y, cw, 18, null, RULE, 0.6);
        r.forEach(function (v, i) { if (i) dash(doc, cx, y + 2, cx, y + 16); doc.text(cx + 4, y + 12, v, 8.5, i === 0, BLACK); cx += cols[i][1]; });
        y += 18;
      });
      y += 10; bullets(doc, M, y, ['Every PDF and Excel export uses this style.', 'The footer is on every page.'], cw);
      footers(doc, null, 'Sample Report', t, M);
      return { blob: doc.blob('Sample Report'), name: 'Document style sample.pdf', H: H };
    });
  }

  // ---------- Settings › Document style ----------
  function dialog() {
    if (!GC.project) return;
    var s = get(), own = GC.project.docstyle, admin = isAdmin(), draft = stored() ? JSON.parse(JSON.stringify(stored())) : { v: 1 };
    var f = function (id, lab, v, hint) { return '<label class="field">' + lab + (hint ? ' <small>' + hint + '</small>' : '') + '<input type="text" id="' + id + '" value="' + esc(v || '') + '"' + (admin ? '' : ' disabled') + '></label>'; };
    var src = own && own.v && !own.none ? 'this project' : own && own.none ? '' : stored() ? 'this device (the last one it saw)' : '';
    GC.modal('<div class="ds"><h2>Document style</h2><p class="sub">Every PDF and Excel export uses it: the logo, the title block, the project numbers and the footer of your document template. ' +
      'It is kept in this project (and your team’s workspace), never in the GeoCanvas app.</p>' +
      '<div class="ds-logo">' + (draft.logo ? '<img alt="Logo" src="' + draft.logo + '">' : '<span class="hint">The built-in logo</span>') + '</div>' +
      '<p class="hint ds-src">' + (s.ok ? 'From ' + esc(s.from || 'a template') + (s.by ? ', set by ' + esc(s.by) : '') + (s.t ? ' on ' + esc(longDate(s.t)) : '') + (src ? ' (kept in ' + src + ')' : '') + '.' : 'The built-in style: no template imported.') + '</p>' +
      f('ds-title', 'Project title', draft.title, 'the orange subtitle') + f('ds-proj', 'Project number', draft.projNo) + f('ds-con', 'Contract number', draft.contractNo) +
      f('ds-doc', 'Document number', draft.docNo, 'on report covers') + f('ds-foot', 'Footer line', draft.footer) +
      (admin ? '<div class="row-btns"><label class="btn" for="ds-file">Import a Word template (.docx)…</label><input type="file" id="ds-file" accept=".docx" hidden>' +
        '<label class="btn" for="ds-img">Logo…</label><input type="file" id="ds-img" accept="image/*" hidden></div>' : '<p class="hint">Set by an owner or admin of the team.</p>') +
      '<div class="actions">' + (admin && s.ok ? '<button class="btn" data-a="reset">Use the built-in style</button>' : '') + '<button class="btn" data-a="sample">Sample PDF</button><button class="btn" data-a="no">' + (admin ? 'Cancel' : 'Close') + '</button>' +
      (admin ? '<button class="btn primary" data-a="ok">Save</button>' : '') + '</div></div>', function (el, close) {
      var q = function (x) { return el.querySelector(x); };
      var fill = function () {
        q('#ds-title').value = draft.title || ''; q('#ds-proj').value = draft.projNo || ''; q('#ds-con').value = draft.contractNo || '';
        q('#ds-doc').value = draft.docNo || ''; q('#ds-foot').value = draft.footer || '';
        q('.ds-logo').innerHTML = draft.logo ? '<img alt="Logo" src="' + draft.logo + '">' : '<span class="hint">The built-in logo</span>';
      };
      var read = function () { draft.title = q('#ds-title').value.trim(); draft.projNo = q('#ds-proj').value.trim(); draft.contractNo = q('#ds-con').value.trim(); draft.docNo = q('#ds-doc').value.trim(); draft.footer = q('#ds-foot').value.trim(); };
      q('[data-a=no]').onclick = close;
      q('[data-a=sample]').onclick = function () {
        var keep = GC.project.docstyle; if (admin) { read(); GC.project.docstyle = Object.assign({}, draft, { v: 1, t: -2 }); }
        sample().then(function (r) { GC.project.docstyle = keep; GC.lastDocSample = r; GC.saveBlob(r.blob, r.name); }, function (e) { GC.project.docstyle = keep; GC.toast('Could not make the sample: ' + e.message, 'err'); });
      };
      if (!admin) return;
      q('#ds-file').onchange = function (e) {
        var file = e.target.files[0]; e.target.value = ''; if (!file) return;
        GC.busy('Reading the template…');
        file.arrayBuffer().then(readDocx).then(function (r) {
          GC.busy(null); read();
          ['title', 'projNo', 'contractNo', 'docNo', 'footer', 'ink', 'acc', 'logo', 'lw', 'lh'].forEach(function (k) { if (r[k]) draft[k] = r[k]; });
          draft.from = file.name; fill(); q('.ds-src').textContent = 'Read from ' + file.name + ': check the values, then Save.';
          GC.toast('Read ' + file.name + (r.logo ? ': the logo, ' : ': ') + [r.projNo && 'project number', r.contractNo && 'contract number', r.footer && 'footer line'].filter(Boolean).join(', ') + '. Check them, then Save.', 'ok', 6000);
        }).catch(function (err) { GC.busy(null); GC.toast('Could not read ' + file.name + ': ' + (err.message || err), 'err'); });
      };
      q('#ds-img').onchange = function (e) {
        var file = e.target.files[0]; e.target.value = ''; if (!file) return;
        var u = URL.createObjectURL(file);
        jpegOf(u, 900, 300).then(function (j) { URL.revokeObjectURL(u); if (!j) throw new Error('not a picture'); draft.logo = j.url; draft.lw = j.w; draft.lh = j.h; fill(); }).catch(function (err) { GC.toast('Could not read the logo: ' + err.message, 'err'); });
      };
      var rs = q('[data-a=reset]'); if (rs) rs.onclick = function () { set({ v: 1, none: true, t: Date.now(), by: me() }); close(); GC.toast('The exports use the built-in style.', 'ok'); };
      q('[data-a=ok]').onclick = function () {
        read(); draft.v = 1; delete draft.none; draft.t = Date.now(); draft.by = me(); if (!draft.from) draft.from = 'Settings';
        set(draft); close(); GC.toast('Document style saved: every PDF and Excel export uses it.', 'ok');
      };
    });
  }

  GC.docStyle = { get: get, dialog: dialog, letterhead: letterhead, sample: sample, logo: logo, _test: { readDocx: readDocx, set: set } };
})(window);
