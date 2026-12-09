// GeoCanvas Follow me test, on an emulated iPhone and iPad with a simulated GPS: the round button on the map goes to
// my position and keeps it in the middle as I move, like Apple Maps and Google Earth; a second tap also shows which way
// I'm facing; zooming keeps following; dragging the map or jumping somewhere else stops it.
//   node tests/follow-me.js        (setup as in tests/phone-budget.js)
const { chromium, devices } = require('playwright');
const serve = require('./serve');
let fails = 0;
const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) fails++; };
const near = (c, lat, lng, d) => Math.abs(c.lat - lat) < d && Math.abs(c.lng - lng) < d;

(async () => {
  const srv = await serve(), URL = 'http://127.0.0.1:' + srv.address().port + '/';
  const b = await chromium.launch();
  for (const dev of ['iPhone 13', 'iPad Pro 11 landscape']) {
    const ctx = await b.newContext({ ...devices[dev], geolocation: { latitude: -27.56, longitude: 151.95, accuracy: 5 }, permissions: ['geolocation'] });
    await ctx.addInitScript(() => { localStorage.setItem('gc.welcomed', '1'); if (window.DeviceOrientationEvent) DeviceOrientationEvent.requestPermission = () => Promise.resolve('granted'); });
    await ctx.route(/arcgisonline|openstreetmap|opentopomap|spatial-gis|spatial-img|nominatim|google/, r => r.abort());
    const p = await ctx.newPage(); const errs = []; p.on('pageerror', e => errs.push(e.message));
    await p.goto(URL); await p.waitForFunction(() => window.GC && GC.project && GC.gps, null, { timeout: 60000 });
    await p.evaluate(() => { GC.map.setView([-27.4, 152.3], 11, { animate: false }); });
    const btn = p.locator('#locate'), state = () => p.evaluate(() => ({ c: GC.map.getCenter(), z: GC.map.getZoom(), mode: GC.gps.mode(), cls: document.getElementById('locate').className }));
    ok(await btn.isVisible(), dev + ': the Follow me button is on the map');

    await btn.tap();
    await p.waitForFunction(() => GC.gps.fix() && Math.abs(GC.map.getCenter().lat + 27.56) < 0.0005, null, { timeout: 15000 }).catch(() => {});
    let s = await state();
    ok(s.mode === 1 && near(s.c, -27.56, 151.95, 0.0005) && s.z >= 17 && /\bon\b/.test(s.cls), dev + ': a tap goes to my position, zoomed in, and follows');

    await ctx.setGeolocation({ latitude: -27.5612, longitude: 151.9521, accuracy: 5 });
    await p.waitForFunction(() => Math.abs(GC.map.getCenter().lat + 27.5612) < 0.0002 && Math.abs(GC.map.getCenter().lng - 151.9521) < 0.0002 && !GC.map._panAnim?._inProgress, null, { timeout: 15000 }).catch(() => {});
    s = await state(); ok(s.mode === 1 && near(s.c, -27.5612, 151.9521, 0.0002), dev + ': as I move, the map follows');

    const z0 = s.z;
    await p.evaluate(() => { GC.map.getContainer().dispatchEvent(new WheelEvent('wheel', { deltaY: -300, clientX: 30, clientY: 200, bubbles: true })); });
    await p.waitForTimeout(1200);
    s = await state(); ok(s.mode === 1 && s.z !== z0 && near(s.c, -27.5612, 151.9521, 0.0002), dev + ': zooming keeps following, centred on me');

    await btn.tap(); await p.waitForTimeout(300);
    await p.evaluate(() => window.dispatchEvent(Object.assign(new Event('deviceorientation'), { webkitCompassHeading: 90 })));
    await p.waitForTimeout(100);
    s = await state();
    const beam = await p.evaluate(() => { const e = document.querySelector('.gps-beam'); return e && getComputedStyle(e).display !== 'none' ? e.style.transform : null; });
    ok(s.mode === 2 && /facing/.test(s.cls) && beam === 'rotate(90deg)', dev + ': a second tap shows which way I face (' + beam + ')');
    await btn.tap(); await p.waitForTimeout(200);
    ok((await state()).mode === 1, dev + ': a third tap: back to following');

    const box = await p.locator('#map').boundingBox();
    await p.mouse.move(box.x + box.width / 2, box.y + box.height / 2); await p.mouse.down();
    await p.mouse.move(box.x + box.width / 2 + 120, box.y + box.height / 2 + 60, { steps: 8 }); await p.mouse.up();
    await p.waitForTimeout(300);
    s = await state(); ok(s.mode === 0 && !/\bon\b/.test(s.cls), dev + ': dragging the map stops following');
    await ctx.setGeolocation({ latitude: -27.563, longitude: 151.954, accuracy: 5 }); await p.waitForTimeout(1500);
    ok(!near((await state()).c, -27.563, 151.954, 0.0003), dev + ': not following: the map stays where I dragged it');

    await btn.tap(); await p.waitForTimeout(1500);
    await p.evaluate(() => { GC.map.setView([-27.3, 152.1], 14); }); await p.waitForTimeout(800);
    ok((await state()).mode === 0, dev + ': jumping somewhere else (search, zoom to a layer) stops following');
    ok(errs.length === 0, dev + ': no page errors' + (errs.length ? ': ' + errs.join(' | ') : ''));
    await ctx.close();
  }
  await b.close(); srv.close();
  process.exit(fails ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
