// Dilapidation (js/dilap.js) on two devices of a team, against the GeoCanvas Worker running locally (wrangler dev on a
// clean local D1): the lots come from the project's lot register (a made-up one: js/lots.js); assets are captured at the GPS
// position into the lot whose corridor they are in or beside (50 m) with the pre-construction form for their type and its required photos (fingerprinted); both devices
// see the same lots and assets, nothing either device adds is lost, the same lot added on both is one lot, two assets
// numbered alike offline get told apart; Mark pre-con complete checks and locks; the asset database filters; existing
// asset lists import; the Excel workbook has Summary, Lots/Assets and a sheet per form; the upload check says All uploaded.
// node tests/dilap.js [base url, default http://127.0.0.1:8787]
const { chromium } = require('playwright');
const fs = require('fs'), path = require('path');
const BASE = process.argv[2] || 'http://127.0.0.1:8787';
let fails = 0;
const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) fails++; };
const sq = (lon, lat, d) => ({ type: 'Polygon', coordinates: [[[lon, lat], [lon + d, lat], [lon + d, lat + d], [lon, lat + d], [lon, lat]]] });
(async () => {
  // a fake camera, allowed without asking: the close-out's matched camera (getUserMedia)
  const b = await chromium.launch({ args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] }), errs = [];
  const team = await (await fetch(BASE + '/api/teams', { method: 'POST', headers: { 'X-GC-Key': '-', 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'T2W' }) })).json();
  async function device(name, role) {
    const ctx = await b.newContext({ viewport: { width: 1180, height: 820 } });
    await ctx.addInitScript(() => localStorage.setItem('gc.welcomed', '1'));
    await ctx.route(/arcgisonline|openstreetmap|opentopomap|spatial-gis|spatial-img|nominatim|basemap|tile/, r => r.abort());
    const p = await ctx.newPage(); p.on('pageerror', e => errs.push(name + ': ' + e.message));
    await p.goto(BASE + '/'); await p.waitForFunction(() => window.GC && GC.project && GC.cloud && GC.workspace && GC.dilap);
    await p.evaluate(([code, t, name, role]) => {
      GC.cloud._test.manual(true);
      GC.settings.cloud = { key: GC.cloud.normCode(code), device: name, team: Object.assign({}, t, { role }) }; GC.saveSettings();
      return GC.workspace.onJoin();
    }, [team.code, team.team, name, role]);
    await p.waitForFunction(() => GC.workspace.isWs(GC.project));
    // a GPS fix (the tests have no GPS): standing at window.__at
    await p.evaluate(() => { window.__at = [151.9505, -27.5595]; GC.gps.fix = () => ({ lat: window.__at[1], lon: window.__at[0], acc: 3.2, t: Date.now() }); GC.gps.start = () => {}; GC.gps.compass = () => {}; });
    return p;
  }
  const sync = p => p.evaluate(() => GC.saveNow().then(() => GC.cloud.run(true)).then(() => GC.cloud._test.idle()));
  const both = async (A, B) => { await sync(A); await sync(B); await sync(A); await sync(B); };
  const items = p => p.evaluate(() => { const l = GC.dilap.layer(false); return l ? JSON.parse(JSON.stringify(l.waypoints)) : []; });
  const codes = p => p.evaluate(() => GC.dilap._test.assets().map(a => GC.dilap._test.code(a)).sort());
  const layerHash = p => p.evaluate(() => GC.cloud._test.info(GC.dilap.layer(false)).h);
  const toast = p => p.evaluate(() => [...document.querySelectorAll('.toast, #toast')].map(t => t.textContent).join(' | '));

  const A = await device('PC', 'owner'), B = await device('iPad', 'member');
  const jpg = path.join(require('os').tmpdir(), 'gc-dl-' + Date.now() + '.jpg');
  fs.writeFileSync(jpg, Buffer.from(await A.evaluate(() => { const c = document.createElement('canvas'); c.width = 320; c.height = 240; const x = c.getContext('2d'); x.fillStyle = '#3a7'; x.fillRect(0, 0, 320, 240); x.fillStyle = '#fff'; x.fillRect(40, 40, 90, 60); return [...atob(c.toDataURL('image/jpeg', 0.8).split(',')[1])].map(ch => ch.charCodeAt(0)); })));
  const photo = async (p, q) => { const [ch] = await Promise.all([p.waitForEvent('filechooser'), p.click('#modal .in-q[data-id="' + q + '"] [data-ph]')]); await ch.setFiles(jpg); await p.waitForSelector('#modal .in-q[data-id="' + q + '"] .in-ans img, #modal .in-q[data-id="' + q + '"] .in-ans [data-id]', { timeout: 10000 }); };

  // ----- the section: off until switched on -----
  ok(!(await A.isVisible('#btn-dilap')), 'Dilapidation is hidden until it is switched on');
  await A.click('#btn-settings'); await A.check('#modal #st-dilap'); await A.evaluate(() => GC.closeModal());
  await B.evaluate(() => { GC.settings.dilap = true; GC.saveSettings(); GC.dilap.apply(); });
  ok(await A.isVisible('#btn-dilap') && await A.evaluate(() => GC.settings.dilap === true), 'Settings › Dilapidation puts Dilapidation in the top bar');

  // ----- lots come from the lot register: none yet -----
  await A.click('#btn-dilap'); await A.waitForSelector('#modal .dl-main');
  ok(/lots of the lot register, and this project has none/.test(await A.textContent('#modal .dl-lots')) && await A.$('#modal .dl-lots [data-a=imp]') && !(await A.$('#modal [data-a=add]')), 'Dilapidation opens on its lots: none without a lot register, with the button to import it (owner)');
  // a made-up register: two open-cut lots side by side, a crossing further on, and a hydrotest (no corridor of its own)
  await A.evaluate(([g1, g2, g3]) => GC.lots._test.apply({
    reg: { file: 'Test register.xlsx', quals: [], rows: [
      { lot: 'TST-OC01', desc: 'Open cut, west paddock', pipe: 'TST', crew: 'Open Cut', kp0: 1.2, kp1: 1.4, seq: 1 },
      { lot: 'TST-OC02', desc: 'Open cut, creek flats', pipe: 'TST', crew: 'Open Cut', kp0: 1.4, kp1: 1.6, seq: 2 },
      { lot: 'TST-SX01', desc: 'Road crossing', pipe: 'TST', crew: 'Special Crossings', kp0: 2.2, kp1: 2.3, seq: 3 },
      { lot: 'TST-HT01', desc: 'Hydrotest, whole line', pipe: 'TST', crew: 'Hydrotest', seq: 4 }] },
    plan: { file: 'Test plan.kmz', lots: { 'TST-OC01': { geom: g1 }, 'TST-OC02': { geom: g2 }, 'TST-SX01': { geom: g3 } }, sites: [], align: {}, kps: [], pipes: { TST: 'Test pipeline' } } }),
    [sq(151.950, -27.560, 0.002), sq(151.952, -27.560, 0.002), sq(151.960, -27.560, 0.002)]);
  await A.evaluate(() => GC.dilap.open('lots')); await A.waitForSelector('#modal .dl-lots [data-lp]');
  const lots0 = await A.$$eval('#modal .dl-lots [data-lp]', b => b.map(x => x.getAttribute('data-lp')));
  ok(lots0.join() === 'TST-OC01,TST-OC02,TST-SX01', 'every register lot is in Dilapidation by itself, in order, not the hydrotest (' + lots0 + ')');
  ok(/Open cut, west paddock/.test(await A.textContent('#modal .dl-lots')) && /TST KP1\.200 – 1\.400/.test(await A.textContent('#modal .dl-lots')), 'each with its description and KPs');
  ok(!(await items(A)).some(w => w.k === 'lot'), 'no lot record is saved until a lot is opened');
  await A.fill('#modal .dl-q', 'open cut'); await A.dispatchEvent('#modal .dl-q', 'input');
  ok((await A.$$('#modal .dl-lots [data-lp]')).length === 2, 'search by crew: the open-cut lots');
  await A.fill('#modal .dl-q', ''); await A.dispatchEvent('#modal .dl-q', 'input');
  await A.click('#modal .dl-lots [data-lp="TST-OC01"]'); await A.waitForSelector('#modal [data-k=lh]');
  ok((await items(A)).filter(w => w.k === 'lot').map(w => w.lp).join() === 'TST-OC01', 'opening a lot saves its record');
  await A.evaluate(() => GC.dilap.open('lots')); await A.waitForSelector('#modal .dl-lots [data-lp]');
  const L0 = (await items(A)).find(w => w.lp === 'TST-OC01');
  ok(L0 && L0.name === 'Open cut, west paddock' && L0.ch === 'TST KP1.200 – 1.400' && L0.crew === 'Open Cut' && L0.kp0 === 1.2 && L0.geom && L0.geom.type === 'Polygon' && !L0.tenure && !L0.area, 'a lot takes the register’s description, KPs, crew and corridor');
  ok(await A.evaluate(() => { const at = (lon, lat) => GC.dilap._test.lotsAt([lon, lat]).map(x => x.lp).join();
    return at(151.951, -27.559) === 'TST-OC01' && at(151.951, -27.5603) === 'TST-OC01' && at(151.951, -27.5610) === '' && at(151.953, -27.559) === 'TST-OC02'; }),
    'an asset’s lot: the corridor it is in, or one within 50 m of it (not one 110 m away)');

  // ----- starter forms -----
  await A.click('#modal [data-tab=forms]'); await A.click('#modal [data-a=ex]');
  const nf = await A.evaluate(() => GC.dilap.layer(false).forms.length);
  ok(nf === 24, 'Forms › Add starter forms: the lot and every asset type, pre-construction and close-out (' + nf + ')');
  ok(await A.evaluate(() => GC.dilap.layer(false).forms.filter(f => f.dl.stage === 'pre').length === 12 && GC.dilap.layer(false).forms.filter(f => f.dl.stage === 'pre' && f.dl.type !== 'lot').every(f => f.items.some(q => q.id === 'cond' && q.opts.length === 5))), 'each asset form asks the condition, 1 to 5');
  ok(await A.evaluate(() => { const fs = GC.dilap.layer(false).forms, pre = fs.find(f => f.id === 'dl-pre-fence'), post = fs.find(f => f.id === 'dl-post-fence'), ch = post && post.items.find(q => q.id === 'change');
    return post && post.dl.stage === 'post' && ch && ch.req && ch.phq === 'fail' && ch.opts.join() === 'No change,!Damaged,Repaired,Removed,Replaced,!Not found' && pre.items.filter(q => q.t === 'photo').every(q => post.items.some(y => y.id === q.id && y.t === 'photo')); }),
    'each close-out form asks the change since pre-con (Damaged and Not found fail, with photos) and has the same photo views as its pre-con form');

  // ----- a lot: landholder, and an asset captured on site -----
  await A.click('#modal [data-tab=lots]'); await A.click('#modal .dl-lots [data-lp="TST-OC01"]');
  await A.fill('#modal [data-k=lh]', 'J & M Brown'); await A.dispatchEvent('#modal [data-k=lh]', 'change');
  await A.click('#modal [data-a=asset]'); await A.click('#modal [data-t=fence]');
  await A.waitForSelector('#modal .in-fill');
  ok(/TST-OC01-A01/.test(await A.textContent('#modal .in-fill')), 'a new asset opens its pre-con form, named by its lot (TST-OC01-A01)');
  await A.click('#modal .in-q[data-id=cond] [data-v="2 Poor"]');
  await A.fill('#modal .in-q[data-id=damage] [data-in]', 'Two posts leaning at the creek crossing');
  await A.click('#modal [data-a=done]');
  ok(/Each end/.test(await A.textContent('#if-err')), 'Complete asks for the required photos first');
  await photo(A, 'ph-end');
  await A.click('#modal [data-a=done]');
  await A.waitForSelector('#modal .dl #dl-an');
  let it = await items(A), fence = it.find(w => w.k === 'asset');
  const ph = fence && fence.pre.p['ph-end'] && fence.pre.p['ph-end'][0];
  ok(fence && fence.lot === 'TST-OC01' && fence.no === 1 && fence.lat === -27.5595 && fence.acc === 3.2 && fence.pre.st === 'done', 'the asset is at the GPS position, in its lot, captured');
  ok(ph && /^[0-9a-f]{64}$/.test(ph.sha || '') && ph.src === 'cam' && ph.at && ph.at.lat === -27.5595 && ph.by, 'its photo has a fingerprint, where it was taken, and by whom (' + JSON.stringify(ph && { sha: (ph.sha || '').slice(0, 8), src: ph.src, at: ph.at, by: ph.by }) + ')');
  ok(await A.evaluate(r => GC.photos.verify(r), ph) === true, 'the fingerprint checks out against the stored photo');
  ok(it.find(w => w.k === 'lot' && w.lp === 'TST-OC01').lh === 'J & M Brown', 'the landholder is kept on the lot');
  ok(await A.evaluate(() => GC.dilap._test.condOf(GC.dilap._test.assets()[0].pre)) === 2, 'the condition rating reads as 2');

  // ----- Mark complete checks the lot form -----
  await A.click('#modal [data-a=back]'); await A.click('#modal [data-a=done]');
  ok(/complete the lot form/i.test(await toast(A)) && !(await items(A)).find(w => w.lp === 'TST-OC01').preDone, 'Mark pre-con complete: not without the lot form');

  // ----- both devices: the same lots and assets; assets added on both are both kept -----
  await both(A, B);
  ok((await codes(B)).join() === 'TST-OC01-A01', 'iPad: has the lots and the asset (' + (await codes(B)) + ')');
  await A.evaluate(() => { window.__at = [151.9510, -27.5590]; }); await B.evaluate(() => { window.__at = [151.9512, -27.5592]; });
  await A.evaluate(() => GC.closeModal());
  await A.evaluate(() => GC.dilap.lotScreen(GC.dilap._test.lots().find(x => x.lp === 'TST-OC01'))); await A.click('#modal [data-a=asset]'); await A.click('#modal [data-t=track]'); await A.waitForSelector('#modal .in-fill'); await A.click('#modal [data-a=no]');
  await B.evaluate(() => GC.dilap.lotScreen(GC.dilap._test.lots().find(x => x.lp === 'TST-OC01'))); await B.click('#modal [data-a=asset]'); await B.click('#modal [data-t=gate]'); await B.waitForSelector('#modal .in-fill');
  await B.click('#modal .in-q[data-id=cond] [data-v="4 Good"]'); await photo(B, 'ph-front'); await B.click('#modal [data-a=done]'); await B.waitForSelector('#modal .dl #dl-an');
  // the same lot added on both, and the lot's details changed on both
  await A.evaluate(() => GC.dilap._test.addLots(['TST-SX01', 'TST-OC02']));
  await B.evaluate(() => GC.dilap._test.addLots(['TST-SX01', 'TST-OC02']));
  await A.evaluate(() => { const l = GC.dilap.layer(false), w = l.waypoints.find(x => x.lp === 'TST-OC02'); w.lh = 'Darling Downs Pastoral'; GC.camera.touch(w, ['lh']); GC.markDirty(l.id); });
  await B.evaluate(() => { const l = GC.dilap.layer(false), w = l.waypoints.find(x => x.lp === 'TST-OC02'); w.ct = '0400 000 000'; GC.camera.touch(w, ['ct']); GC.markDirty(l.id); });
  await both(A, B);
  const ca = await codes(A), cb = await codes(B);
  ok(ca.join() === 'TST-OC01-A01,TST-OC01-A02,TST-OC01-A02b' && ca.join() === cb.join(), 'assets added on both devices are all kept; the two numbered A02 offline are told apart, the same on both (' + ca + ' / ' + cb + ')');
  const ia = await items(A), lot5 = ia.filter(w => w.lp === 'TST-SX01'), l2 = ia.find(w => w.lp === 'TST-OC02');
  ok(lot5.length === 1, 'the same lot added on both devices is one lot (' + lot5.length + ')');
  ok(l2.lh === 'Darling Downs Pastoral' && l2.ct === '0400 000 000', 'a lot’s landholder changed on one device and its contact on the other: both kept');
  ok(await layerHash(A) === await layerHash(B), 'both devices have exactly the same dilapidation record');

  // ----- Mark complete: every asset captured, then it locks -----
  await A.evaluate(() => GC.closeModal());
  await A.evaluate(() => GC.dilap.lotScreen(GC.dilap._test.lots().find(x => x.lp === 'TST-OC01')));
  await A.click('#modal [data-a=done]');
  ok(/not captured yet.*TST-OC01-A02\b/.test(await toast(A)), 'Mark pre-con complete: not while an asset is not captured');
  // the track: void it (owner)
  await A.evaluate(() => { const a = GC.dilap._test.assets().find(x => x.ty === 'track'); GC.dilap.assetScreen(a); });
  await A.click('#modal [data-a=void]'); await A.fill('#pr-in', 'Captured twice'); await A.click('#modal [data-a=yes]');
  await A.waitForSelector('#modal .dl-chip.a-void');
  // the lot form
  await A.evaluate(() => GC.dilap.lotScreen(GC.dilap._test.lots().find(x => x.lp === 'TST-OC01')));
  await A.click('#modal [data-a=lotform]'); await A.waitForSelector('#modal .in-fill');
  await A.fill('#modal .in-q[data-id=date] [data-in]', '2026-12-17'); await photo(A, 'ph-gate'); await photo(A, 'ph-pan');
  await A.click('#modal [data-a=done]'); await A.waitForSelector('#modal [data-a=lotform]');
  await A.click('#modal [data-a=done]'); await A.waitForSelector('#modal [data-a=yes]'); await A.click('#modal [data-a=yes]');
  await A.waitForSelector('#modal .dl-lock');
  const l1 = (await items(A)).find(w => w.lp === 'TST-OC01');
  ok(l1.preDone && l1.preDone.by === 'PC' && l1.preDone.lat === -27.559, 'Mark pre-con complete: done, by whom and where');
  ok(!(await A.$('#modal [data-a=asset]')) && await A.$('#modal [data-a=reopen]'), 'a complete lot takes no new assets; an owner can reopen it');
  await A.evaluate(() => GC.dilap.assetScreen(GC.dilap._test.assets().find(x => x.ty === 'fence')));
  await A.click('#modal [data-a=form]'); await A.waitForSelector('#modal .in-fill');
  ok(!(await A.$('#modal [data-a=done]')) && !(await A.$('#modal [data-a=draft]')), 'its forms open read-only: answers and photos locked');
  await A.click('#modal [data-a=no]');
  ok(await A.evaluate(() => GC.dilap._test.aStage(GC.dilap._test.assets().find(x => x.ty === 'fence'), GC.dilap._test.lots().find(x => x.lp === 'TST-OC01'))) === 'lock', 'its assets read Pre-con complete');
  await both(A, B);
  await B.evaluate(() => GC.closeModal());
  await B.evaluate(() => GC.dilap.lotScreen(GC.dilap._test.lots().find(x => x.lp === 'TST-OC01')));
  ok(await B.$('#modal .dl-lock') && !(await B.$('#modal [data-a=reopen]')) && !(await B.$('#modal [data-a=asset]')), 'iPad: the lot is locked there too; a member cannot reopen it');

  // ===== phase 2: history, the seal, addenda, the PDF =====
  const fenceT = (await items(A)).find(w => w.ty === 'fence').time, gateT = (await items(A)).find(w => w.ty === 'gate').time;
  const rec = async (p, t) => (await items(p)).find(w => w.time === t);
  let F = await rec(A, fenceT), L1 = (await items(A)).find(w => w.lp === 'TST-OC01');
  ok(F.log.some(e => /^Captured: Fence at -27\.559500, 151\.950500 \(GPS ±3 m\)/.test(e.e)) && F.log.some(e => /Pre-con form completed/.test(e.e)), 'history: the asset’s capture and its form, with who and when (' + F.log.map(e => e.e).join(' | ') + ')');
  ok(L1.log.some(e => /^Landholders set to “J & M Brown”/.test(e.e)) && L1.log.some(e => /marked complete and locked \(2 asset records sealed\)/.test(e.e)), 'history: the lot’s landholder and its locking');
  ok(/^[0-9a-f]{64}$/.test(L1.preDone.seal.lot) && Object.keys(L1.preDone.seal.a).length === 2 && /^[0-9a-f]{64}$/.test(L1.preDone.seal.a[fenceT]), 'Mark complete seals the lot form and each asset record with a fingerprint (the void one left out)');
  await A.evaluate(() => GC.dilap.lotScreen(GC.dilap._test.lots().find(x => x.lp === 'TST-OC01')));
  await A.waitForSelector('#modal .dl-seal.ok');
  ok(/Sealed: the lot form and 2 asset records match/.test(await A.textContent('#modal .dl-seal')), 'the lot screen checks the seal: everything matches');
  // an addendum on the PC (the condition) and, at the same time, one on the iPad (the position) to the same asset, and a note with a photo on the gate
  await A.evaluate(t => GC.dilap.assetScreen(GC.dilap._test.assets().find(x => x.time === t)), fenceT);
  ok(!(await A.$('#modal [data-a=move]')) && !(await A.$('#modal [data-a=type]')) && await A.$('#modal [data-a=add]'), 'a locked asset: no Move or Change type, but + Addendum');
  await A.click('#modal [data-a=add]'); await A.selectOption('#ad-q', 'cond');
  ok(/Recorded: 2 Poor/.test(await A.textContent('#ad-was')), 'the addendum shows what was recorded');
  await A.selectOption('#ad-v', '3 Fair'); await A.click('#modal [data-a=ok]');
  ok(/Say why/.test(await A.textContent('#ad-err')), 'an addendum needs a reason');
  await A.fill('#ad-why', 'Rated against the wrong post; checked with the landholder'); await A.click('#modal [data-a=ok]');
  await A.waitForSelector('#modal .dl-add');
  await B.evaluate(() => { window.__at = [151.95055, -27.55955]; GC.closeModal(); });
  await B.evaluate(t => GC.dilap.assetScreen(GC.dilap._test.assets().find(x => x.time === t)), fenceT);
  await B.click('#modal [data-a=add]'); await B.selectOption('#ad-q', '_pos'); await B.fill('#ad-why', 'First fix was poor under the trees'); await B.click('#modal [data-a=ok]'); await B.waitForSelector('#modal .dl-add');
  await B.evaluate(t => GC.dilap.assetScreen(GC.dilap._test.assets().find(x => x.time === t)), gateT);
  await B.click('#modal [data-a=add]'); await B.selectOption('#ad-q', '_note'); await B.fill('#ad-v', 'Latch spring missing, not noted on the day');
  { const [ch] = await Promise.all([B.waitForEvent('filechooser'), B.click('#modal [data-a=ph]')]); await ch.setFiles(jpg); await B.waitForSelector('#ad-phs img, #ad-phs [data-id]', { timeout: 10000 }); }
  await B.fill('#ad-why', 'Seen when we came back for the gate code'); await B.click('#modal [data-a=ok]'); await B.waitForSelector('#modal .dl-add');
  await both(A, B);
  F = await rec(A, fenceT); const FB = await rec(B, fenceT), G = await rec(A, gateT);
  ok(F.adds.length === 2 && FB.adds.length === 2 && F.adds.map(e => e.q).sort().join() === '_pos,cond', 'addenda made on both devices at once are both kept, on both (' + F.adds.map(e => e.q + ' by ' + e.by) + ')');
  const ad = F.adds.find(e => e.q === 'cond');
  ok(ad.was === '2 Poor' && ad.now === '3 Fair' && ad.by === 'PC' && /wrong post/.test(ad.why) && F.pre.a.cond === '2 Poor', 'the addendum holds the recorded value, the correction, who and why; the record itself is unchanged');
  ok(F.lat === -27.55955 && F.lon === 151.95055 && /^-27\.559500, 151\.950500/.test(F.adds.find(e => e.q === '_pos').was), 'a position addendum moves the pin and keeps where it was');
  ok(G.adds.length === 1 && G.adds[0].ph.length === 1 && /^[0-9a-f]{64}$/.test(G.adds[0].ph[0].sha) && await A.evaluate(id => !!GC.photos.refsIn(GC.project.layers)[id], G.adds[0].ph[0].id), 'an addendum’s photo is fingerprinted, and syncs with the project');
  ok(F.log.filter(e => /^Addendum/.test(e.e)).length === 2 && await layerHash(A) === await layerHash(B), 'both addenda are in the history; both devices the same');
  await A.evaluate(() => GC.closeModal());
  await A.evaluate(t => GC.dilap._test.fillPre(GC.dilap._test.assets().find(x => x.time === t)), fenceT);
  await A.waitForSelector('#modal .in-fill');
  ok(/3 Fair/.test(await A.textContent('#modal .in-q[data-id=cond] .dl-add')) && !(await A.$('#modal [data-a=done]')), 'the locked form shows the addendum beside its question');
  await A.click('#modal [data-a=no]');
  // a device that was offline when the lot was locked changes a form: kept, and caught by the seal
  await B.evaluate(t => { const l = GC.dilap.layer(false), w = l.waypoints.find(x => x.time === t); w.pre = JSON.parse(JSON.stringify(w.pre)); w.pre.a.damage = 'Hinge pin bent'; w.pre.at = Object.assign({}, w.pre.at, { damage: Date.now() }); GC.markDirty(l.id); }, gateT);
  await both(A, B);
  const sc = await A.evaluate(() => { const l = GC.dilap.layer(false); return GC.dilap._test.sealCheck(GC.dilap._test.lots(l).find(x => x.lp === 'TST-OC01'), l); });
  ok(!sc.ok && Object.keys(sc.bad).length === 1 && sc.bad[gateT] === 'changed' && /TST-OC01-A02b|TST-OC01-A02/.test(sc.text), 'a form changed after locking (by a device that was offline) is caught by the seal (' + sc.text.slice(0, 80) + '…)');
  await A.evaluate(() => GC.dilap.lotScreen(GC.dilap._test.lots().find(x => x.lp === 'TST-OC01')));
  await A.waitForSelector('#modal .dl-seal.bad');
  // the PDF
  const pdfOut = await A.evaluate(() => new Promise(res => { const keep = GC.saveBlob; GC.saveBlob = (b, name) => { GC.saveBlob = keep; b.arrayBuffer().then(buf => { const u = new Uint8Array(buf); let bin = ''; for (let i = 0; i < u.length; i += 8192) bin += String.fromCharCode.apply(null, u.subarray(i, i + 8192)); res({ name, size: buf.byteLength, text: bin }); }); }; document.querySelector('#modal [data-a=pdf]').click(); }));
  ok(/^Dilapidation TST-OC01 pre-construction .*\.pdf$/.test(pdfOut.name) && !/DRAFT/.test(pdfOut.name) && pdfOut.size > 30000, 'PDF report: one lot (' + pdfOut.name + ', ' + Math.round(pdfOut.size / 1024) + ' KB)');
  const has = s => pdfOut.text.indexOf('(' + s) >= 0;
  if (process.env.SAVEPDF) fs.writeFileSync(process.env.SAVEPDF, Buffer.from(pdfOut.text, 'latin1'));
  ok(has('PRE-CON COMPLETE') && has('Marked complete by PC') && has('Lot TST-OC01') && has('J & M Brown'), 'its cover: the lot, the landholder, who marked it complete');
  ok(has('TST-OC01-A01') && has('Fence') && has('2 Poor') && has('Why: Rated against the wrong post') && has('ADDENDUM'), 'each asset with its answers and its addenda');
  ok(has('SHA-256 ' + F.pre.p['ph-end'][0].sha.slice(0, 32)) && has(F.pre.p['ph-end'][0].sha.slice(32)) && has('Camera'), 'each photo with its full fingerprint and how it was taken');
  ok(has('Changed after the lot was locked') && /Changed after it was locked/.test(pdfOut.text), 'and the record changed after locking is called out');
  ok(!has('TST-OC01-A02 · Track') && /Captured twice/.test(pdfOut.text), 'the void asset is listed with its reason, not reported in full');
  await A.evaluate(() => GC.closeModal());

  // ----- the asset database -----
  await A.evaluate(() => { GC.closeModal(); GC.dilap.open('assets'); });
  await A.waitForSelector('#modal .dl-table tbody tr[data-i]');
  ok((await A.$$('#modal .dl-table tbody tr[data-i]')).length === 3, 'Assets: every asset of every lot');
  await A.fill('#modal .dl-q', 'gate');
  ok((await A.$$('#modal .dl-table tbody tr[data-i]')).length === 1 && /4 Good/.test(await A.textContent('#modal .dl-table tbody')), 'search finds the gate and shows its condition');
  await A.fill('#modal .dl-q', ''); await A.selectOption('#modal [data-f=view]', 'void');
  ok((await A.$$('#modal .dl-table tbody tr[data-i]')).length === 1, 'the Void view');
  await A.selectOption('#modal [data-f=view]', '');

  // ----- import an existing asset list -----
  await A.evaluate(() => {
    GC.insertLayer({ id: 'old', name: 'Landholder assets 2025', kind: 'vector', format: 'KML', visible: true, opacity: 1, locked: false, created: Date.now(), geojson: { type: 'FeatureCollection', features: [
      { type: 'Feature', properties: { name: 'Stock trough' , type: 'water' }, geometry: { type: 'Point', coordinates: [151.9530, -27.5590] } },
      { type: 'Feature', properties: { name: 'Boundary fence' }, geometry: { type: 'LineString', coordinates: [[151.9525, -27.5598], [151.9535, -27.5585]] } },
      { type: 'Feature', properties: { name: 'Far away shed' }, geometry: { type: 'Point', coordinates: [152.5, -27.9] } }] } }, false);
  });
  await A.click('#modal [data-a=imp]'); await A.selectOption('#dl-src', { label: 'Landholder assets 2025 (3)' }); await A.click('#modal [data-a=go]');
  await A.waitForSelector('#modal .dl-table');
  let imp = (await items(A)).filter(w => w.todo);
  ok(imp.length === 2 && imp.every(w => w.lot === 'TST-OC02') && imp.find(w => w.name === 'Stock trough').ty === 'water' && imp.find(w => w.name === 'Boundary fence').ty === 'fence' && imp.find(w => w.name === 'Boundary fence').geom.type === 'LineString',
    'Import assets: each into the lot it falls in, its type from its name or type, lines kept; the one outside every lot left out');
  await A.click('#modal [data-a=imp]'); await A.selectOption('#dl-src', { label: 'Landholder assets 2025 (3)' }); await A.waitForSelector('#modal .dl-ipre .dl-isum');
  ok(/0 assets<\/b>/.test(await A.innerHTML('#modal .dl-ipre')) && /2 imported before/.test(await A.textContent('#modal .dl-ipre')) && await A.$eval('#modal [data-a=go]', b => b.disabled) && (await items(A)).filter(w => w.todo).length === 2, 'importing the same list again adds nothing twice');
  await A.evaluate(() => GC.dilap.open('assets'));

  // ----- Excel -----
  const xl = await A.evaluate(() => new Promise(res => {
    const keep = GC.saveBlob; GC.saveBlob = (b, name) => { GC.saveBlob = keep; JSZip.loadAsync(b).then(z => Promise.all([z.file('xl/workbook.xml').async('string'), z.file('xl/sharedStrings.xml') ? z.file('xl/sharedStrings.xml').async('string') : Promise.resolve(''), Promise.all(Object.keys(z.files).filter(f => /worksheets\/sheet\d+\.xml$/.test(f)).map(f => z.file(f).async('string')))]))
      .then(r => res({ name, wb: r[0], ss: r[1], all: r[1] + r[2].join('') })); };
    GC.closeModal(); GC.dilap.open('reports'); document.querySelector('#modal [data-a=all]').click();
  }));
  const sheets = [...xl.wb.matchAll(/<sheet [^>]*name="([^"]+)"/g)].map(m => m[1].replace(/&amp;/g, '&'));
  ok(/^Dilapidation \d{4}-\d\d-\d\d\.xlsx$/.test(xl.name), 'Reports › Excel: a workbook (' + xl.name + ')');
  ok(sheets[0] === 'Summary' && sheets[1] === 'Assets' && sheets.some(s => /^Lot – pre-construction/.test(s)) && sheets.some(s => /^Fence – pre-construction/.test(s)) && sheets.some(s => /^Gate – pre-construction/.test(s)), 'Summary, Assets, and a sheet per form (' + sheets.join(' | ') + ')');
  ok(sheets[sheets.length - 1] === 'Addenda' && ['3 Fair', 'Rated against the wrong post', 'Latch spring missing'].every(x => xl.all.indexOf(x) >= 0), 'the workbook has an Addenda sheet');
  ok(['TST-OC01-A01', 'J &amp; M Brown', 'Pre-con complete', 'Two posts leaning at the creek crossing', '2 Poor', 'Captured twice', 'Stock trough'].every(s => xl.all.indexOf(s) >= 0), 'it holds the assets, the landholder, the statuses, the answers and the void reason');

  // ----- the map -----
  ok(await A.evaluate(() => { const l = GC.dilap.layer(false), v = GC.views[l.id]; let n = 0, m = 0; v.group.eachLayer(x => { if (x._gcWp && x._gcWp.k === 'asset' && x instanceof L.Marker) n++; if (x._gcWp && x._gcWp.k === 'lot') m++; }); return n === 5 && m === 3; }), 'on the map: a pin per asset, an outline per lot');
  await A.evaluate(() => { GC.closeModal(); const l = GC.dilap.layer(false); GC.dilap.inspect(l, GC.dilap._test.assets().find(x => x.ty === 'gate')); });
  ok(/TST-OC01-A02/.test(await A.textContent('.gc-card')) && /Gate/.test(await A.textContent('.gc-card')), 'tapping an asset shows its card');
  ok(await A.evaluate(() => GC.layerCount(GC.dilap.layer(false))) === '3 lots · 5 assets' && await A.evaluate(() => GC.kindLabel(GC.dilap.layer(false))) === 'Dilapidation', 'the layer list names it Dilapidation, with its counts');

  // ----- the upload check -----
  await both(A, B);
  const up = await A.evaluate(() => GC.cloud.uploaded(GC.project)), upB = await B.evaluate(() => GC.cloud.uploaded(GC.project));
  ok(up.all && upB.all && /All uploaded/.test(up.text), 'both devices: All uploaded (' + up.text + ' / ' + upB.text + ')');
  await B.evaluate(() => { const l = GC.dilap.layer(false), w = l.waypoints.find(x => x.ty === 'water'); w.notes = 'Float valve stuck'; GC.camera.touch(w, ['notes']); GC.markDirty(l.id); });
  const upB2 = await B.evaluate(() => GC.cloud.uploaded(GC.project));
  ok(!upB2.all && /still to upload/.test(upB2.text), 'a change not yet sent: says so (' + upB2.text + ')');


  // ===== phase 3: close-out =====
  const mphoto = async (p, q, n) => { // the matched camera: the pre-con photo over the fake camera's view
    await p.click('#modal .in-q[data-id="' + q + '"] [data-ph]');
    await p.waitForSelector('.mcam video'); await p.waitForFunction(() => document.querySelector('.mcam video').videoWidth > 0, null, { timeout: 10000 });
    const seen = await p.evaluate(() => ({ ghost: !document.querySelector('.mcam-ghost').hidden && /^blob:|^data:/.test(document.querySelector('.mcam-ghost').src), op: document.querySelector('.mcam-ghost').style.opacity, brg: document.querySelector('.mcam-brg').textContent, title: document.querySelector('.mcam-top b').textContent }));
    for (let i = 0; i < (n || 1); i++) { await p.click('.mcam [data-a=shot]'); await p.waitForFunction(k => /(\d+) taken/.test(document.querySelector('.mcam-n').textContent) && +/(\d+) taken/.exec(document.querySelector('.mcam-n').textContent)[1] === k, i + 1, { timeout: 10000 }); }
    await p.click('.mcam [data-a=done]');
    await p.waitForSelector('#modal .in-q[data-id="' + q + '"] .in-ans img, #modal .in-q[data-id="' + q + '"] .in-ans [data-id]', { timeout: 10000 });
    return seen;
  };
  const lotOpen = (p, lp) => p.evaluate(lp => { GC.closeModal(); GC.dilap.lotScreen(GC.dilap._test.lots().find(x => x.lp === lp)); }, lp);
  for (const p of [A, B]) await p.evaluate(() => { GC.gps.heading = () => 92; GC.closeModal(); });
  await both(A, B);
  await lotOpen(A, 'TST-OC01');
  ok(await A.$('#modal [data-a=costart]') && !(await A.$('#modal [data-a=codone]')), 'a lot whose pre-con is complete: Start close-out');
  await A.evaluate(() => { window.__at = [151.95118, -27.55918]; window.__went = null; GC.nav.go = t => { window.__went = t; }; }); // standing by the gate
  await A.click('#modal [data-a=costart]'); await A.click('#modal [data-a=yes]'); await A.waitForSelector('#modal .dl-todo');
  let L = (await items(A)).find(w => w.lp === 'TST-OC01');
  ok(L.coStart && L.coStart.by === 'PC' && /Close-out in progress/.test(await A.textContent('#modal .dl-head')), 'Start close-out: the lot is Close-out in progress');
  const todo = await A.$$eval('#modal .dl-todo .in-row', r => r.map(x => x.querySelector('b').textContent + ' ' + x.querySelector('small').textContent));
  ok(todo.length === 2 && /^TST-OC01-A02b? .*Gate/.test(todo[0]) && /^TST-OC01-A01 .*Fence/.test(todo[1]) && /m away/.test(todo[1]), 'its assets are a to-do list, nearest first, with the distance (' + todo.join(' | ') + ')');
  await A.click('#modal .dl-todo [data-go="1"]');
  ok(await A.evaluate(() => window.__went && /^TST-OC01-A01/.test(window.__went.name) && window.__went.geometry.coordinates[0] === 151.95055), 'Go starts directions to the asset');
  await both(A, B);
  // the fence on the PC: Damaged; the gate on the iPad at the same time: No change
  await lotOpen(A, 'TST-OC01'); await A.click('#modal .dl-todo [data-co="1"]'); await A.waitForSelector('#modal .in-fill');
  ok(/TST-OC01-A01.*close-out/.test(await A.textContent('#modal .in-fill .sub')) && /At pre-con.*2 Poor.*Two posts leaning/.test(await A.textContent('#modal .in-q[data-id=change] .dl-was')), 'the close-out form shows the pre-con record beside the change question');
  ok(/At pre-con.*1 photo/.test(await A.textContent('#modal .in-q[data-id=ph-end] .dl-was')) && await A.$('#modal .in-q[data-id=ph-end] .dl-wph img, #modal .in-q[data-id=ph-end] .dl-wph .ph-th'), 'each photo question shows the pre-con photo of that view');
  const cam = await mphoto(A, 'ph-end');
  ok(cam.ghost && cam.op === '0.45' && /Facing 92°/.test(cam.brg) && /TST-OC01-A01 · Each end/.test(cam.title), 'the matched camera: the pre-con photo faded over the view, with the bearing (' + JSON.stringify(cam) + ')');
  await A.click('#modal .in-q[data-id=change] [data-v="Damaged"]');
  await A.click('#modal [data-a=done]');
  ok(/Add photos to: Change since pre-con/.test(await A.textContent('#if-err')), 'Damaged needs photos');
  await photo(A, 'change');
  await A.click('#modal [data-a=done]');
  ok(/say what changed: Damaged needs a comment/.test(await A.textContent('#if-err')) && /rate its condition now/.test(await A.textContent('#if-err')), 'and a comment, and the condition now (' + await A.textContent('#if-err') + ')');
  await A.fill('#modal .in-q[data-id=change] .in-cmt', 'Top wire cut by the excavator near the creek');
  await A.click('#modal .in-q[data-id=cond] [data-v="2 Poor"]');
  await B.evaluate(() => { window.__at = [151.9512, -27.5592]; });
  await lotOpen(B, 'TST-OC01');
  await B.click('#modal .dl-todo [data-co="0"]'); await B.waitForSelector('#modal .in-fill');
  await B.click('#modal .in-q[data-id=change] [data-v="No change"]'); await B.click('#modal .in-q[data-id=cond] [data-v="4 Good"]');
  await B.click('#modal [data-a=done]');
  ok(/retake the pre-con photo of Front/.test(await B.textContent('#if-err')), 'iPad: the gate needs its pre-con view retaken');
  await mphoto(B, 'ph-front');
  await B.click('#modal [data-a=done]'); await B.waitForSelector('#modal .dl .dl-alist');
  await A.click('#modal [data-a=done]'); await A.waitForSelector('#modal .dl .dl-todo');
  await both(A, B);
  F = await rec(A, fenceT); const GB = await rec(B, gateT), GA = await rec(A, gateT);
  const pp = F.post.p['ph-end'][0];
  ok(F.post.st === 'done' && F.post.a.change === 'Damaged' && /Top wire cut/.test(F.post.c.change) && F.post.p.change.length === 1 && GA.post && GA.post.a.change === 'No change' && GB.post.a.change === 'No change', 'both close-outs kept, on both devices (fence Damaged on the PC, gate No change on the iPad)');
  ok(pp && /^[0-9a-f]{64}$/.test(pp.sha) && pp.src === 'cam' && pp.brg === 92 && pp.at.lat === -27.55918, 'the matched photo is fingerprinted, with where it was taken and the bearing');
  ok(F.pre.a.cond === '2 Poor' && F.pre.p['ph-end'].length === 1 && F.log.some(e => /Close-out form completed: Damaged/.test(e.e)), 'the pre-con record is untouched; the history has the close-out');
  ok(await A.evaluate(t => GC.dilap._test.aStage(GC.dilap._test.assets().find(x => x.time === t), GC.dilap._test.lots().find(x => x.lp === 'TST-OC01')), fenceT) === 'closed' && await layerHash(A) === await layerHash(B), 'the fence reads Closed out; both devices the same');
  // an asset not recorded at pre-con
  await lotOpen(A, 'TST-OC01'); await A.evaluate(() => { window.__at = [151.9508, -27.5597]; });
  await A.click('#modal [data-a=late]'); await A.fill('#pr-in', 'Hidden under long grass at pre-con'); await A.click('#modal [data-a=yes]');
  await A.click('#modal [data-t=water]'); await A.waitForSelector('#modal .in-fill');
  ok(/Water infrastructure – close-out/.test(await A.textContent('#modal .in-fill h2')) && /Not recorded pre-construction: Hidden under long grass/.test(await A.textContent('#modal .in-q[data-id=change] .dl-was')), 'an asset not recorded at pre-con goes straight to its close-out form, flagged with why');
  await A.click('#modal .in-q[data-id=change] [data-v="No change"]'); await A.click('#modal .in-q[data-id=cond] [data-v="3 Fair"]');
  await A.click('#modal [data-a=done]');
  ok(/photograph it/.test(await A.textContent('#if-err')), 'it needs a photo (there is no pre-con one)');
  await photo(A, 'ph-over'); await A.click('#modal [data-a=done]'); await A.waitForSelector('#modal .dl #dl-an');
  const W3 = (await items(A)).find(w => w.ty === 'water' && w.lot === 'TST-OC01');
  ok(W3 && W3.late && /long grass/.test(W3.late.why) && !W3.pre && W3.post.st === 'done' && /Not recorded pre-con/.test(await A.textContent('#modal .gb-data')), 'it is kept as Not recorded pre-construction, with no pre-con record');
  // Mark close-out complete: the lot close-out form first
  await lotOpen(A, 'TST-OC01'); await A.click('#modal [data-a=codone]');
  ok(/complete the lot close-out form/.test(await toast(A)) && !(await items(A)).find(w => w.lp === 'TST-OC01').postDone, 'Mark close-out complete: not without the lot close-out form');
  await lotOpen(A, 'TST-OC01'); await A.click('#modal [data-a=coform]'); await A.waitForSelector('#modal .in-fill');
  await A.fill('#modal .in-q[data-id=date] [data-in]', '2027-03-02');
  for (const k of ['reinst', 'gates', 'rubbish']) await A.click('#modal .in-q[data-id=' + k + '] [data-v=yes]');
  await A.click('#modal .in-q[data-id=topsoil] [data-v=no]');
  await mphoto(A, 'ph-gate'); await mphoto(A, 'ph-pan', 2);
  await A.click('#modal [data-a=done]'); await A.waitForSelector('#modal [data-a=coform]');
  await A.click('#modal [data-a=codone]'); await A.waitForSelector('#modal [data-a=yes]'); await A.click('#modal [data-a=yes]');
  await A.waitForSelector('#modal [data-a=reopenc]');
  L = (await items(A)).find(w => w.lp === 'TST-OC01');
  ok(L.postDone && L.postDone.by === 'PC' && /^[0-9a-f]{64}$/.test(L.postDone.seal.lot) && Object.keys(L.postDone.seal.a).length === 3 && L.post.p['ph-pan'].length === 2, 'Mark close-out complete: done, and the close-out sealed (the lot and 3 assets)');
  await A.waitForSelector('#modal .dl-seal[data-sg=post].ok');
  const scPre = await A.evaluate(() => { const l = GC.dilap.layer(false); return GC.dilap._test.sealCheck(GC.dilap._test.lots(l).find(x => x.lp === 'TST-OC01'), l, 'pre'); });
  ok(!scPre.bad[W3.time] && Object.keys(scPre.bad).length === 1, 'the pre-con seal does not count the asset first recorded at close-out as added after (' + Object.keys(scPre.bad).length + ')');
  ok(/Close-out complete/.test(await A.textContent('#modal .dl-head')) && /Close-out: ✓ Sealed: the lot close-out form and 3 asset records match/.test(await A.textContent('#modal .dl-seal[data-sg=post]')) && !(await A.$('#modal [data-a=late]')), 'the lot reads Close-out complete; its seal checks out; no more assets');
  await A.evaluate(t => GC.dilap.assetScreen(GC.dilap._test.assets().find(x => x.time === t)), fenceT);
  ok(/Close-out complete/.test(await A.textContent('#modal .dl-chip')) && /Damaged at close-out: Top wire cut/.test(await A.textContent('#modal .dl-badline')), 'the fence reads Close-out complete, damaged');
  await A.click('#modal [data-a=post]'); await A.waitForSelector('#modal .in-fill');
  ok(!(await A.$('#modal [data-a=done]')), 'its close-out form is locked');
  await A.click('#modal [data-a=no]');
  await A.click('#modal [data-a=add]'); await A.selectOption('#ad-q', 'cond');
  ok(/Close-out addendum/.test(await A.textContent('#modal h2')) && /Recorded: 2 Poor/.test(await A.textContent('#ad-was')), 'a correction after close-out is a close-out addendum');
  await A.selectOption('#ad-v', '1 Very poor'); await A.fill('#ad-why', 'Two more posts snapped, found the next day'); await A.click('#modal [data-a=ok]'); await A.waitForSelector('#modal .dl-add');
  F = await rec(A, fenceT);
  ok(F.adds.some(e => e.stage === 'post' && e.q === 'cond' && e.now === '1 Very poor') && F.post.a.cond === '2 Poor', 'the close-out addendum is kept beside the record');
  // the map, the database
  ok(await A.evaluate(t => { const l = GC.dilap.layer(false), v = GC.views[l.id]; let html = ''; v.group.eachLayer(x => { if (x._gcWp && x._gcWp.time === t && x instanceof L.Marker) html = x.options.icon.options.html; }); return /class="bad"/.test(html); }, fenceT), 'on the map: the damaged fence has a red ring');
  ok(await A.evaluate(() => GC.dilap.lib.LOT_ST[GC.dilap._test.lotStage(GC.dilap._test.lots().find(x => x.lp === 'TST-OC01'))].c) === '#2e9e44', 'the lot is green: close-out complete');
  await A.evaluate(() => { GC.closeModal(); GC.dilap.open('assets'); });
  await A.selectOption('#modal [data-f=view]', 'damaged');
  ok((await A.$$('#modal .dl-table tbody tr[data-i]')).length === 1 && /TST-OC01-A01/.test(await A.textContent('#modal .dl-table tbody')) && await A.$('#modal .dl-table tbody tr.bad'), 'Assets › Damaged at close-out: the fence, in red');
  ok(/2 Poor.*2 Poor.*Damaged/.test(await A.textContent('#modal .dl-table tbody tr')), 'with its pre-con condition, its current condition and the change');
  await A.selectOption('#modal [data-f=view]', 'notfound');
  ok((await A.$$('#modal .dl-table tbody tr[data-i]')).length === 0, 'Not found at close-out: none');
  await A.selectOption('#modal [data-f=view]', 'late');
  ok((await A.$$('#modal .dl-table tbody tr[data-i]')).length === 1 && /Water/.test(await A.textContent('#modal .dl-table tbody')), 'Not recorded pre-con: the trough');
  await A.selectOption('#modal [data-f=view]', '');
  // the comparison report
  await lotOpen(A, 'TST-OC01');
  const cmp = await A.evaluate(() => new Promise(res => { const keep = GC.saveBlob; GC.saveBlob = (b, name) => { GC.saveBlob = keep; b.arrayBuffer().then(buf => { const u = new Uint8Array(buf); let bin = ''; for (let i = 0; i < u.length; i += 8192) bin += String.fromCharCode.apply(null, u.subarray(i, i + 8192)); res({ name, size: buf.byteLength, text: bin }); }); }; document.querySelector('#modal [data-a=cmp]').click(); }));
  if (process.env.SAVEPDF2) fs.writeFileSync(process.env.SAVEPDF2, Buffer.from(cmp.text, 'latin1'));
  const hc = s => cmp.text.indexOf('(' + s) >= 0;
  ok(/^Dilapidation TST-OC01 close-out comparison .*\.pdf$/.test(cmp.name) && !/DRAFT/.test(cmp.name) && cmp.size > 30000, 'Comparison PDF: one lot (' + cmp.name + ', ' + Math.round(cmp.size / 1024) + ' KB)');
  ok(hc('Close-out Comparison Report') && hc('CLOSE-OUT COMPLETE') && hc('Marked complete by PC') && hc('DAMAGED') && hc('NOT PRE-CON'), 'its cover: the close-out status and the count of each change');
  ok(hc('Top wire cut by the excavator') && hc('Damaged') && hc('No change') && hc('Not recorded') && hc('Hidden under long grass'), 'each asset with the change recorded, and the one not recorded at pre-con');
  ok(hc('PRE-CON') && hc('CLOSE-OUT') && hc('Pre-con 1 ') && hc('Close-out 1 ') && hc('SHA-256 ' + pp.sha.slice(0, 32)) && hc('SHA-256 ' + F.pre.p['ph-end'][0].sha.slice(0, 32)), 'pre-con and close-out photos side by side, each with its fingerprint');
  ok(hc('CLOSE-OUT ADDENDUM') && hc('Why: Two more posts snapped'), 'and the close-out addenda');
  // Excel
  const xl3 = await A.evaluate(() => new Promise(res => {
    const keep = GC.saveBlob; GC.saveBlob = (b, name) => { GC.saveBlob = keep; JSZip.loadAsync(b).then(z => Promise.all([z.file('xl/workbook.xml').async('string'), Promise.all(Object.keys(z.files).filter(f => /worksheets\/sheet\d+\.xml$/.test(f)).sort((a, b) => +a.match(/(\d+)\.xml/)[1] - +b.match(/(\d+)\.xml/)[1]).map(f => z.file(f).async('string')))]))
      .then(r => res({ name, wb: r[0], sh: r[1] })); };
    GC.closeModal(); GC.dilap.open('reports'); document.querySelector('#modal [data-a=all]').click();
  }));
  const names3 = [...xl3.wb.matchAll(/<sheet [^>]*name="([^"]+)"/g)].map(m => m[1].replace(/&amp;/g, '&')), sheet = n => xl3.sh[names3.indexOf(n)] || '';
  ok(['Summary', 'Assets', 'Comparison', 'Lot – close-out', 'Fence – close-out', 'Gate – close-out', 'Not recorded pre-con', 'Failed items', 'Addenda'].every(n => names3.some(x => x.indexOf(n) === 0)), 'Excel: Comparison, the close-out form sheets, Not recorded pre-con, Failed items (' + names3.join(' | ') + ')');
  ok(/Close-out complete/.test(sheet('Summary')) && /Damaged/.test(sheet('Assets')), 'Summary has the close-out status; Assets the change');
  const cs = sheet('Comparison');
  ok(/TST-OC01-A01/.test(cs) && /Damaged/.test(cs) && /Top wire cut/.test(cs) && /No change/.test(cs) && /Not recorded pre-con/.test(cs) && /OR\(\$J\d+=&quot;Damaged&quot;,\$J\d+=&quot;Not found&quot;\)/.test(cs), 'Comparison: pre-con against close-out, damaged and not found in red');
  ok(/Hidden under long grass/.test(sheet('Not recorded pre-con')) && /Topsoil and grass re-established/.test(sheet('Failed items')) && /Change since pre-con/.test(sheet('Failed items')), 'Not recorded pre-con has why; Failed items has the topsoil and the damage');
  ok(/Close-out/.test(sheet('Addenda')) && /Two more posts snapped/.test(sheet('Addenda')), 'Addenda: the close-out addendum, by stage');
  await both(A, B);
  ok(await layerHash(A) === await layerHash(B) && (await B.evaluate(() => GC.cloud.uploaded(GC.project))).all, 'both devices: the same close-out record, all uploaded');

  // ===== phase 4: progress, the zip per lot, the registers as CSV =====
  const grab = (p, sel, how) => p.evaluate(([sel, how]) => new Promise(res => { const keep = GC.saveBlob; GC.saveBlob = (b, name) => { GC.saveBlob = keep;
    if (how === 'text') b.text().then(t => res({ name, text: t }));
    else if (how === 'zip') JSZip.loadAsync(b).then(async z => { const files = Object.keys(z.files).filter(f => !z.files[f].dir), get = f => z.file(f).async('string');
      const root = files[0].split('/')[0] + '/', csv = await get(root + 'Photos.csv'), readme = await get(root + 'README.txt'), assetsCsv = await get(root + 'Assets.csv');
      const pick = root + 'Photos/TST-OC01-A01 Fence/Close-out - Each end.jpg', f = z.file(pick), sha = f ? await GC.photos.sha256(new Uint8Array(await f.async('arraybuffer'))) : null;
      res({ name, files: files.map(x => x.slice(root.length)), csv, readme, assetsCsv, sha, size: b.size }); });
    else b.arrayBuffer().then(buf => { const u = new Uint8Array(buf); let bin = ''; for (let i = 0; i < u.length; i += 8192) bin += String.fromCharCode.apply(null, u.subarray(i, i + 8192)); res({ name, text: bin }); }); };
    document.querySelector(sel).click(); }), [sel, how]);
  // an asset's own landholder (a neighbour's fence along the boundary), else the lot's
  await A.evaluate(() => { GC.closeModal(); GC.dilap.assetScreen(GC.dilap._test.assets().find(a => a.name === 'Boundary fence')); });
  await A.waitForSelector('#modal #dl-alh');
  ok(await A.getAttribute('#modal #dl-alh', 'placeholder') === 'Darling Downs Pastoral', 'an asset’s Landholder shows its lot’s landholders until one is typed');
  await A.fill('#modal #dl-alh', 'Neighbour K Smith'); await A.dispatchEvent('#modal #dl-alh', 'change');
  ok(await A.evaluate(() => { const a = GC.dilap._test.assets().find(x => x.name === 'Boundary fence'); return a.lh === 'Neighbour K Smith' && a.ft && a.ft.lh && a.log.some(e => /^Landholder set to “Neighbour K Smith”/.test(e.e)); }), 'typed in: kept on the asset, stamped for the merge, in its history');
  await A.evaluate(() => { GC.closeModal(); GC.dilap.open('progress'); });
  await A.waitForSelector('#modal .dl-prog');
  const ptxt = (await A.innerText('#modal .dl-prog')).replace(/\s+/g, ' ');
  ok(/3 Lots/.test(ptxt) && /2 Not started 67%/.test(ptxt) && /1 Close-out complete 33%/.test(ptxt) && /0 Pre-con complete 0%/.test(ptxt), 'Progress: the lots at each status, with percentages (' + ptxt.slice(0, 160) + ')');
  const strip = await A.$$eval('#modal .dl-strip [data-lp]', b => b.map(x => x.getAttribute('data-lp') + ' ' + x.style.getPropertyValue('--c')));
  ok(strip.join() === 'TST-OC01 #2e9e44,TST-OC02 #8a8f98,TST-SX01 #8a8f98', 'along the alignment: each lot in chainage order, coloured by status (' + strip + ')');
  ok(/TST Test pipeline/.test(ptxt) && /KP 1\.200 KP 2\.300/.test(ptxt), 'the strip is per pipeline, with its KPs at each end');
  ok(/1 Damaged/.test(ptxt) && /1 Not recorded pre-con/.test(ptxt) && /1 lot pre-con complete: TST-OC01/.test(ptxt) && /1 lot close-out complete: TST-OC01/.test(ptxt), 'the assets, and the last 7 days');
  const ppdf = await grab(A, '#modal [data-a=ppdf]', 'pdf');
  const hp = t => ppdf.text.indexOf('(' + t) >= 0;
  ok(/^Dilapidation progress \d{4}-\d\d-\d\d\.pdf$/.test(ppdf.name) && hp('Dilapidation Progress Report') && hp('67%') && hp('33%') && hp('NOT STARTED') && hp('1 lot close-out complete: TST-OC01') && hp('J & M Brown') && hp('Close-out complete'), 'Progress report (PDF) for the weekly report (' + ppdf.name + ', ' + Math.round(ppdf.text.length / 1024) + ' KB)');
  if (process.env.SAVEPDF3) fs.writeFileSync(process.env.SAVEPDF3, Buffer.from(ppdf.text, 'latin1'));
  const lcsv = await grab(A, '#modal [data-a=lcsv]', 'text'), lrows = lcsv.text.replace(/^\ufeff/, '').trim().split('\r\n');
  ok(/^Dilapidation lots \d{4}-\d\d-\d\d\.csv$/.test(lcsv.name) && lrows.length === 4 && /^Lot,Description,Landholders,Contact,KP,Crew,Status/.test(lrows[0]) && /^TST-OC01,.*J & M Brown.*Close-out complete,3,2,/.test(lrows[1]), 'Lot register (CSV): a row per lot in chainage order (' + lrows[1].slice(0, 90) + ')');
  const acsv = await grab(A, '#modal [data-a=acsv]', 'text');
  ok(/Top wire cut by the excavator/.test(acsv.text) && /Hidden under long grass/.test(acsv.text) && /TST-OC01-A01,Fence,/.test(acsv.text) && acsv.text.trim().split('\r\n').length === 7 && /,Boundary fence,TST-OC02,Neighbour K Smith,/.test(acsv.text) && /,Stock trough,TST-OC02,Darling Downs Pastoral,/.test(acsv.text), 'Asset register (CSV): every asset, with its landholder, its pre-con and close-out condition and the change');
  await A.click('#modal .dl-strip [data-lp="TST-OC01"]'); await A.waitForSelector('#modal [data-a=zip]');
  const zp = await grab(A, '#modal [data-a=zip]', 'zip');
  const prow = zp.csv.replace(/^\ufeff/, '').trim().split('\r\n'), jpgs = zp.files.filter(f => /\.jpg$/.test(f));
  ok(/^Dilapidation TST-OC01 \d{4}-\d\d-\d\d\.zip$/.test(zp.name) && zp.files.some(f => /^Dilapidation TST-OC01 pre-construction .*\.pdf$/.test(f)) && zp.files.some(f => /^Dilapidation TST-OC01 close-out comparison .*\.pdf$/.test(f)) && zp.files.some(f => /^TST-OC01 — Dilapidation .*\.xlsx$/.test(f)) && ['Photos.csv', 'Assets.csv', 'README.txt'].every(f => zp.files.indexOf(f) >= 0),
    'Zip for the landholder: both reports, the Excel, Photos.csv, Assets.csv, a README (' + zp.files.filter(f => !/\.jpg$/.test(f)).join(' | ') + ')');
  ok(jpgs.length >= 10 && jpgs.length === prow.length - 1 && prow.slice(1).every(r => /,Yes$/.test(r)) && jpgs.some(f => f === 'Photos/TST-OC01-A01 Fence/Pre-con - Each end.jpg') && jpgs.some(f => /^Photos\/TST-OC01 \(the lot\)\/Close-out - Panorama from the corridor at each end \(2\)\.jpg$/.test(f)) && jpgs.some(f => /^Photos\/TST-OC01-A02b? Gate\/Pre-con addendum /.test(f)),
    'every original photo, a folder per asset, named by stage and question (' + jpgs.length + ': ' + jpgs.slice(0, 4).join(' | ') + ' …)');
  ok(zp.sha === F.post.p['ph-end'][0].sha && prow.some(r => r.indexOf('Photos/TST-OC01-A01 Fence/Close-out - Each end.jpg,TST-OC01-A01,Fence,Close-out,Each end,') === 0 && r.indexOf(zp.sha) > 0), 'a photo in the zip has the same SHA-256 as its fingerprint in the record and in Photos.csv');
  ok(/sha256sum/.test(zp.readme) && /certutil/.test(zp.readme) && /Close-out complete/.test(zp.readme) && /Top wire cut/.test(zp.assetsCsv) && !/TST-OC01-A02 · Track/.test(zp.assetsCsv), 'the README says how to check a fingerprint; Assets.csv has the lot’s assets');

  ok(!errs.length, 'no page errors' + (errs.length ? ': ' + errs.slice(0, 3).join(' / ') : ''));
  await b.close();
  console.log(fails ? fails + ' FAILED' : 'ALL PASS');
  process.exit(fails ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
