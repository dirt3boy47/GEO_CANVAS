// GeoCanvas callouts and plan sheets, on an emulated iPad and iPhone.
// Callouts: in Draw mode, press on a spot and drag to where the bubble goes, type in the bubble, Done. Tap one in
// Navigate mode for its card; edit, clear (removes it) and undo. Plan sheet: Share › Plan sheet shows a frame at the
// plan's scale; Next, Make PDF gives an A3 or A4 landscape PDF with the map, scale, grid and title block.
//   node tests/callout-plan.js [outDir]     (setup as in tests/phone-budget.js; writes plan-*.pdf to outDir if given)
const { chromium, devices } = require('playwright');
const zlib = require('zlib'), fs = require('fs'), path = require('path');
const serve = require('./serve');
let fails = 0;
const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) fails++; };
const out = process.argv[2];

// a stand-in basemap tile (no imagery servers in tests): a chequered green PNG
function tilePng() {
  const W = 256, crcT = []; for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; crcT[n] = c >>> 0; }
  const crc = b => { let c = 0xffffffff; for (const x of b) c = crcT[(c ^ x) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const chunk = (t, d) => { const l = Buffer.alloc(4); l.writeUInt32BE(d.length); const td = Buffer.concat([Buffer.from(t), d]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([l, td, c]); };
  const raw = Buffer.alloc((W * 3 + 1) * W);
  for (let y = 0; y < W; y++) for (let x = 0; x < W; x++) { const o = y * (W * 3 + 1) + 1 + x * 3, d = (x >> 5) + (y >> 5) & 1; raw[o] = d ? 95 : 125; raw[o + 1] = d ? 128 : 150; raw[o + 2] = d ? 80 : 100; }
  const ih = Buffer.alloc(13); ih.writeUInt32BE(W, 0); ih.writeUInt32BE(W, 4); ih[8] = 8; ih[9] = 2;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ih), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

(async () => {
  const srv = await serve(), URL = 'http://127.0.0.1:' + srv.address().port + '/', TILE = tilePng();
  const b = await chromium.launch();
  for (const dev of ['iPad Pro 11 landscape', 'iPhone 13']) {
    const phone = /iPhone/.test(dev);
    const ctx = await b.newContext({ ...devices[dev] });
    await ctx.addInitScript(t => { localStorage.setItem('gc.welcomed', '1'); if (t) localStorage.setItem('gc.layout', 'tablet'); }, !phone); // emulated Chromium reports an iPad as mobile
    await ctx.route(/arcgisonline|openstreetmap|opentopomap|spatial-gis|spatial-img|nominatim|google/, r =>
      /\/tile\/\d+\/\d+\/\d+/.test(r.request().url()) ? r.fulfill({ status: 200, contentType: 'image/png', headers: { 'Access-Control-Allow-Origin': '*' }, body: TILE }) : r.abort());
    const p = await ctx.newPage(); const errs = []; p.on('pageerror', e => errs.push(e.message));
    await p.goto(URL); await p.waitForFunction(() => window.GC && GC.project && GC.plan && GC.editCallout, null, { timeout: 60000 });
    await p.evaluate(() => { GC.map.setView([-27.5598, 151.9507], 18, { animate: false }); });
    const items = () => p.evaluate(() => GC.drawingLayers().reduce((a, l) => a.concat(l.items.filter(x => x.type === 'callout').map(x => ({ lid: l.id, id: x.id, text: x.text, at: x.at, box: x.box }))), []));
    const box = await p.locator('#map').boundingBox(), cx = box.x + box.width / 2, cy = box.y + box.height / 2;

    if (!phone) {
      // ---------- draw a callout with the mouse (a Pencil behaves the same) ----------
      await p.evaluate(() => GC.setMode('draw'));
      await p.click('#tools [data-tool=callout]');
      await p.mouse.move(cx - 60, cy + 40); await p.mouse.down(); await p.mouse.move(cx + 80, cy - 90, { steps: 10 }); await p.mouse.up();
      await p.waitForFunction(() => document.activeElement && document.activeElement.closest && document.activeElement.closest('#callout-ed'), null, { timeout: 3000 }).catch(() => {});
      const focused = await p.evaluate(() => document.activeElement && document.activeElement.closest && !!document.activeElement.closest('#callout-ed'));
      ok(focused, dev + ': after the drag, a text box opens in the bubble, ready to type');
      await p.keyboard.type('Culvert blocked'); await p.keyboard.press('Enter'); await p.keyboard.type('clear before rain');
      const edBox = await p.locator('#callout-ed textarea').boundingBox();
      ok(edBox && Math.abs(edBox.x + edBox.width / 2 - (cx + 80)) < 60 && Math.abs(edBox.y + edBox.height / 2 - (cy - 90)) < 60, dev + ': the text box sits where the bubble was dragged to');
      if (out) await p.screenshot({ path: path.join(out, 'callout-typing.png') });
      await p.click('#callout-ed [data-a=ok]');
      let it = await items();
      ok(it.length === 1 && it[0].text === 'Culvert blocked\nclear before rain', dev + ': Done places the callout with its two lines (' + JSON.stringify(it.map(x => x.text)) + ')');
      // the spot it points at is where the press was
      const tip = await p.evaluate(a => { const q = GC.map.latLngToContainerPoint([a[1], a[0]]); return [q.x, q.y]; }, it[0].at);
      ok(Math.abs(tip[0] - (cx - 60 - box.x)) < 2 && Math.abs(tip[1] - (cy + 40 - box.y)) < 2, dev + ': it points at the spot pressed');
      if (out) await p.screenshot({ path: path.join(out, 'callout-placed.png') });

      // a tap (no drag) makes one up and to the right; Escape cancels it
      await p.mouse.click(cx - 200, cy + 120); await p.waitForFunction(() => document.activeElement && document.activeElement.closest && document.activeElement.closest('#callout-ed'), null, { timeout: 3000 }).catch(() => {});
      await p.keyboard.type('never mind'); await p.keyboard.press('Escape'); await p.waitForTimeout(100);
      ok((await items()).length === 1 && !(await p.$('#callout-ed')), dev + ': Escape cancels a new callout');

      // hit test: bubble and pointer hit, an empty corner of its box does not
      const hits = await p.evaluate(([a, bx]) => {
        const pt = ll => { const q = GC.map.latLngToContainerPoint([ll[1], ll[0]]); return [q.x, q.y]; }, t = pt(a), c = pt(bx);
        const h = q => { const r = GC.hitTest(q, false); return r && r.el.type; };
        return { bubble: h(c), tip: h([t[0] + 3, t[1] - 3]), mid: h([(t[0] + c[0]) / 2, (t[1] + c[1]) / 2]), corner: h([t[0] + 2, c[1]]) };
      }, [it[0].at, it[0].box]);
      ok(hits.bubble === 'callout' && hits.tip === 'callout' && hits.mid === 'callout' && hits.corner == null, dev + ': taps on the bubble or its pointer pick it, not empty space beside it ' + JSON.stringify(hits));

      // Navigate mode: its card has Edit callout text
      await p.evaluate(() => GC.setMode('nav'));
      const c = await p.evaluate(bx => { const q = GC.map.latLngToContainerPoint([bx[1], bx[0]]); return [q.x, q.y]; }, it[0].box);
      await p.mouse.click(box.x + c[0], box.y + c[1]); await p.waitForTimeout(500);
      const card = await p.evaluate(() => document.body.innerText.indexOf('Culvert blocked') >= 0 && document.body.innerText.indexOf('drawn callout') >= 0);
      ok(card, dev + ': tapping it in Navigate mode opens its card');
      await p.evaluate(() => GC.closeInspector());

      // edit, clear (removes), undo (back)
      await p.evaluate(() => { const l = GC.drawingLayers().find(l => l.items.some(x => x.type === 'callout')); GC.editCallout(l, l.items.find(x => x.type === 'callout')); });
      await p.waitForTimeout(100); await p.keyboard.press('Control+A'); await p.keyboard.type('Culvert cleared'); await p.click('#callout-ed [data-a=ok]');
      it = await items(); ok(it.length === 1 && it[0].text === 'Culvert cleared', dev + ': editing changes the text');
      await p.evaluate(() => { const l = GC.drawingLayers().find(l => l.items.some(x => x.type === 'callout')); GC.editCallout(l, l.items.find(x => x.type === 'callout')); });
      await p.waitForTimeout(100); await p.keyboard.press('Control+A'); await p.keyboard.press('Backspace'); await p.click('#callout-ed [data-a=ok]');
      ok((await items()).length === 0, dev + ': clearing the text removes the callout');
      await p.evaluate(() => GC.undo()); ok((await items()).length === 1, dev + ': undo brings it back');

      // moved with the lasso, the bubble and the spot move together
      const before = (await items())[0];
      await p.evaluate(() => { const l = GC.drawingLayers().find(l => l.items.some(x => x.type === 'callout')), el = l.items.find(x => x.type === 'callout'); const s = {}; s[l.id] = {}; s[l.id][el.id] = true; GC.setSelection(s); });
      await p.evaluate(() => { const l = GC.drawingLayers().find(l => l.items.some(x => x.type === 'callout')); GC.editLayer(l.id, items => items.map(x => x.type === 'callout' ? Ink.translate(x, 1e-7, 0) : x)); });
      const after = (await items())[0];
      ok(after.at[0] > before.at[0] && after.box[0] > before.box[0] && Math.abs((after.at[0] - before.at[0]) - (after.box[0] - before.box[0])) < 1e-9, dev + ': moving it with the lasso moves the spot and the box together');
      await p.evaluate(() => GC.clearSelection());

      // after placing: with the callout tool on, drag the box (the arrow stays on its spot), drag the arrow tip, tap the box to edit
      await p.evaluate(() => { GC.setMode('draw'); }); await p.click('#tools [data-tool=callout]').catch(() => {});
      await p.evaluate(() => { if (GC.tool !== 'callout') document.querySelector('#tools [data-tool=callout]').click(); });
      const scr = () => p.evaluate(() => { const l = GC.drawingLayers().find(l => l.items.some(x => x.type === 'callout')), el = l.items.find(x => x.type === 'callout');
        const q = a => { const r = GC.map.latLngToContainerPoint([a[1], a[0]]); return [r.x, r.y]; }; return { tip: q(el.at), box: q(el.box), n: GC.drawingLayers().reduce((a, l) => a + l.items.filter(x => x.type === 'callout').length, 0), c: GC.map.getCenter() }; });
      let s0 = await scr();
      await p.mouse.move(box.x + s0.box[0], box.y + s0.box[1]); await p.mouse.down(); await p.mouse.move(box.x + s0.box[0] + 120, box.y + s0.box[1] + 50, { steps: 8 }); await p.mouse.up();
      let s1 = await scr();
      ok(Math.abs(s1.box[0] - s0.box[0] - 120) < 2 && Math.abs(s1.box[1] - s0.box[1] - 50) < 2 && Math.abs(s1.tip[0] - s0.tip[0]) < 1 && Math.abs(s1.tip[1] - s0.tip[1]) < 1 && s1.n === 1, dev + ': dragging the box moves it; the arrow still points at the same spot');
      await p.mouse.move(box.x + s1.tip[0], box.y + s1.tip[1]); await p.mouse.down(); await p.mouse.move(box.x + s1.tip[0] - 70, box.y + s1.tip[1] + 40, { steps: 8 }); await p.mouse.up();
      let s2 = await scr();
      ok(Math.abs(s2.tip[0] - s1.tip[0] + 70) < 2 && Math.abs(s2.tip[1] - s1.tip[1] - 40) < 2 && Math.abs(s2.box[0] - s1.box[0]) < 1 && s2.n === 1, dev + ': dragging the arrow tip points it somewhere else; the box stays');
      if (out) await p.screenshot({ path: path.join(out, 'callout-moved.png') });
      await p.evaluate(() => GC.undo()); s1 = await scr();
      ok(Math.abs(s1.tip[0] - (s2.tip[0] + 70)) < 2, dev + ': undo puts the arrow back');
      await p.mouse.click(box.x + s1.box[0], box.y + s1.box[1]); await p.waitForTimeout(150);
      ok(!!(await p.$('#callout-ed')), dev + ': a tap on the box opens its text to edit');
      await p.click('#callout-ed [data-a=no]');
      await p.evaluate(() => GC.setMode('nav'));
    } else {
      // phone: the editor opens over the bubble and the bubble is brought above the keyboard
      await p.evaluate(() => { const l = GC.newDrawingLayer('Notes'); GC.insertLayer(l, true); const c = GC.map.getCenter(), s = GC.map.getSize();
        const ll = q => { const a = GC.map.containerPointToLatLng(q); return [a.lng, a.lat]; };
        GC.editLayer(l.id, items => items.concat([{ id: Ink.uid(), type: 'callout', at: ll([s.x / 2, s.y * 0.85]), box: ll([s.x / 2 + 40, s.y * 0.75]), text: 'Low spot', size: 16, color: '#e53935', opacity: 1, z0: GC.map.getZoom(), created: Date.now() }])); });
      await p.evaluate(() => { const l = GC.drawingLayers().find(l => l.name === 'Notes'); GC.editCallout(l, l.items[0]); });
      await p.waitForTimeout(150);
      const r = await p.locator('#callout-ed textarea').boundingBox(), vh = devices[dev].viewport.height;
      ok(r && r.y + r.height < vh * 0.5, dev + ': on a phone the bubble moves up above where the keyboard comes (' + Math.round(r.y) + 'px of ' + vh + ')');
      if (out) await p.screenshot({ path: path.join(out, 'callout-phone.png') });
      await p.click('#callout-ed [data-a=no]');
      // card › Move: a finger drags the box (the map does not pan), Done ends it
      const pos = () => p.evaluate(() => { const el = GC.drawingLayers().find(l => l.name === 'Notes').items[0], q = a => { const r = GC.map.latLngToContainerPoint([a[1], a[0]]); return [r.x, r.y]; }; return { box: q(el.box), tip: q(el.at), c: GC.map.getCenter() }; });
      await p.evaluate(() => { const l = GC.drawingLayers().find(l => l.name === 'Notes'); GC.moveCallout(l, l.items[0]); });
      ok(await p.isVisible('#callout-move'), dev + ': card › Move shows how to move it, with Done');
      const q0 = await pos(), cdp = await ctx.newCDPSession(p), mb = await p.locator('#map').boundingBox();
      const touch = async (type, x, y) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x: mb.x + x, y: mb.y + y }] });
      await touch('touchStart', q0.box[0], q0.box[1]);
      for (let i = 1; i <= 8; i++) await touch('touchMove', q0.box[0] - 8 * i, q0.box[1] - 10 * i);
      await touch('touchEnd'); await p.waitForTimeout(300);
      const q1 = await pos();
      ok(Math.abs(q1.box[0] - q0.box[0] + 64) < 3 && Math.abs(q1.box[1] - q0.box[1] + 80) < 3 && Math.abs(q1.c.lat - q0.c.lat) < 1e-9 && Math.abs(q1.tip[1] - q0.tip[1]) < 1, dev + ': a finger drags the box and the map stays put');
      if (out) await p.screenshot({ path: path.join(out, 'callout-phone-move.png') });
      await touch('touchStart', 30, 300); for (let i = 1; i <= 6; i++) await touch('touchMove', 30 + 10 * i, 300 + 10 * i); await touch('touchEnd'); await p.waitForTimeout(400);
      ok(Math.abs((await pos()).c.lat - q0.c.lat) > 1e-7, dev + ': a finger elsewhere still pans the map');
      await p.click('#callout-move button'); ok(!(await p.$('#callout-move')), dev + ': Done ends moving');
    }

    // ---------- plan sheet ----------
    await p.evaluate(() => GC.openExport(null));
    await p.click('[data-f=plan]'); await p.click('#modal [data-a=make]');
    await p.waitForSelector('#plan-frame', { timeout: 3000 }).catch(() => {});
    const fr = await p.locator('#plan-frame').boundingBox(), lab = await p.textContent('#plan-frame .pf-lab').catch(() => '');
    ok(fr && fr.width > 100 && /^1:[\d,]+ at A3$/.test(lab), dev + ': Share › Plan sheet shows a frame on the map (' + lab + ')');
    const barR = await p.locator('#plan-bar').boundingBox();
    ok(barR && fr && fr.y + fr.height <= barR.y + 1 && barR.x >= 0 && barR.x + barR.width <= devices[dev].viewport.width, dev + ': the frame stays clear of the plan bar, which fits the screen');
    if (out) await p.screenshot({ path: path.join(out, 'plan-frame-' + (phone ? 'phone' : 'ipad') + '.png') });
    // a chosen scale zooms the map so its frame fills most of the screen
    await p.selectOption('#pl-scale', '500'); await p.waitForTimeout(300);
    const fr2 = await p.locator('#plan-frame').boundingBox(), lab2 = await p.textContent('#plan-frame .pf-lab');
    const mpp = await p.evaluate(() => { const c = GC.map.getCenter(); return Geo.metersPerPixel(GC.map.getZoom(), c.lat); });
    const frameMm = phone ? 297 - 16 - 66 - 4 : 420 - 20 - 88 - 5;
    ok(lab2 === '1:500 at A3' && Math.abs(fr2.width * mpp - 500 * 0.307) < 500 * 0.307 * 0.03, dev + ': at 1:500 the frame covers 153.5 m of ground (' + (fr2.width * mpp).toFixed(1) + ' m)');
    if (phone) { await p.selectOption('#pl-paper', 'a4'); await p.waitForTimeout(300); ok((await p.textContent('#plan-frame .pf-lab')) === '1:500 at A4', dev + ': A4 paper'); }
    await p.click('#plan-bar [data-a=next]');
    await p.fill('#pl-title', 'Drainage inspection'); await p.fill('#pl-notes', 'Callouts mark what was found on the walk-over.');
    await p.evaluate(() => { window.__pdf = null; GC.saveBlob = (blob, name) => blob.arrayBuffer().then(a => { window.__pdf = { name, size: a.byteLength, bytes: Array.from(new Uint8Array(a)) }; }); });
    const t0 = Date.now();
    await p.click('#modal [data-a=make]');
    await p.waitForSelector('#modal [data-a=save]', { timeout: 60000 }).catch(() => {});
    const readyTxt = await p.textContent('#modal').catch(() => '');
    ok(/Plan ready/.test(readyTxt), dev + ': Make PDF gives a plan (' + ((Date.now() - t0) / 1000).toFixed(1) + ' s): ' + readyTxt.replace(/\s+/g, ' ').slice(0, 140));
    await p.click('#modal [data-a=save]');
    await p.waitForFunction(() => window.__pdf, null, { timeout: 10000 }).catch(() => {});
    const pdf = await p.evaluate(() => window.__pdf && { name: window.__pdf.name, size: window.__pdf.size, bytes: window.__pdf.bytes });
    const buf = pdf ? Buffer.from(pdf.bytes) : Buffer.alloc(0), txt = buf.toString('latin1');
    const media = (txt.match(/MediaBox \[0 0 ([\d.]+) ([\d.]+)\]/) || []).slice(1).map(Number);
    const want = phone ? [841.89, 595.28] : [1190.55, 841.89];
    ok(media.length === 2 && Math.abs(media[0] - want[0]) < 1 && Math.abs(media[1] - want[1]) < 1, dev + ': the PDF page is ' + (phone ? 'A4' : 'A3') + ' landscape (' + media.join(' × ') + ' pt)');
    ok(/\(1:500\) Tj/.test(txt) && /\(Drainage inspection\) Tj/.test(txt) && /MGA zone 56/.test(txt) && /\(LEGEND\) Tj/.test(txt) && / N\) Tj/.test(txt) && / E\) Tj/.test(txt), dev + ': it has the scale, title, MGA zone, legend and grid labels');
    ok(!(await p.$('#plan-frame')) && !(await p.evaluate(() => document.body.classList.contains('plan-on'))), dev + ': after saving, the frame is gone');
    if (out && pdf) fs.writeFileSync(path.join(out, 'plan-' + (phone ? 'a4' : 'a3') + '.pdf'), buf);
    ok(errs.length === 0, dev + ': no page errors' + (errs.length ? ': ' + errs.join(' | ') : ''));
    await ctx.close();
  }
  await b.close(); srv.close();
  console.log(fails ? fails + ' FAILED' : 'ALL PASS'); process.exit(fails ? 1 : 0);
})();
