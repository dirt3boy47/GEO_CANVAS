// Dilapidation (js/dilap.js) on two devices of a team, against the GeoCanvas Worker running locally (wrangler dev on a
// clean local D1): the lots the corridor crosses come from a "Parcels along" layer; assets are captured at the GPS position
// into their lot with the pre-construction form for their type and its required photos (fingerprinted); both devices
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
  const b = await chromium.launch(), errs = [];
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

  // ----- lots from a "Parcels along" layer: only those the alignment crosses -----
  await A.evaluate(([g1, g2, g3, g4]) => {
    const F = (lp, cls, within, g) => ({ type: 'Feature', properties: { lotplan: lp, name: 'Lot on ' + lp, tenure: 'Freehold', class: cls, within_m: within, chainage: 'CH 1+200' }, geometry: g });
    GC.insertLayer({ id: 'parc', name: 'Parcels along T2W', kind: 'vector', format: 'Parcels', visible: true, opacity: 1, locked: false, created: Date.now(),
      geojson: { type: 'FeatureCollection', features: [F('1RP111', 'Private (freehold)', 0, g1), F('2RP222', 'Private (freehold)', 0, g2), F('3SP333', 'Easement', 0, g3), F('9RP999', 'Private (freehold)', 25, g4)] } }, true);
    GC.markDirty('parc');
  }, [sq(151.950, -27.560, 0.002), sq(151.952, -27.560, 0.002), sq(151.954, -27.560, 0.002), sq(151.956, -27.560, 0.002)]);
  await A.click('#btn-dilap'); await A.waitForSelector('#modal .dl-main');
  ok(/Not started|No lots yet/.test(await A.textContent('#modal')), 'Dilapidation opens on its lots');
  await A.click('#modal [data-a=add]'); await A.click('#modal [data-i="0"]');
  await A.waitForSelector('#modal .dl-lots [data-lp]');
  const lots0 = await A.$$eval('#modal .dl-lots [data-lp]', b => b.map(x => x.getAttribute('data-lp')));
  ok(lots0.join() === '1RP111,2RP222', 'Add lots: the lots the alignment crosses, not the easement or the one nearby (' + lots0 + ')');

  // ----- starter forms -----
  await A.click('#modal [data-tab=forms]'); await A.click('#modal [data-a=ex]');
  const nf = await A.evaluate(() => GC.dilap.layer(false).forms.length);
  ok(nf === 12, 'Forms › Add starter forms: the lot and every asset type (' + nf + ')');
  ok(await A.evaluate(() => GC.dilap.layer(false).forms.every(f => f.dl && f.dl.stage === 'pre') && GC.dilap.layer(false).forms.filter(f => f.dl.type !== 'lot').every(f => f.items.some(q => q.id === 'cond' && q.opts.length === 5))), 'each asset form asks the condition, 1 to 5');

  // ----- a lot: landholder, and an asset captured on site -----
  await A.click('#modal [data-tab=lots]'); await A.click('#modal .dl-lots [data-lp="1RP111"]');
  await A.fill('#modal [data-k=lh]', 'J & M Brown'); await A.dispatchEvent('#modal [data-k=lh]', 'change');
  await A.click('#modal [data-a=asset]'); await A.click('#modal [data-t=fence]');
  await A.waitForSelector('#modal .in-fill');
  ok(/1RP111-A01/.test(await A.textContent('#modal .in-fill')), 'a new asset opens its pre-con form, named by its lot (1RP111-A01)');
  await A.click('#modal .in-q[data-id=cond] [data-v="2 Poor"]');
  await A.fill('#modal .in-q[data-id=damage] [data-in]', 'Two posts leaning at the creek crossing');
  await A.click('#modal [data-a=done]');
  ok(/Each end/.test(await A.textContent('#if-err')), 'Complete asks for the required photos first');
  await photo(A, 'ph-end');
  await A.click('#modal [data-a=done]');
  await A.waitForSelector('#modal .dl #dl-an');
  let it = await items(A), fence = it.find(w => w.k === 'asset');
  const ph = fence && fence.pre.p['ph-end'] && fence.pre.p['ph-end'][0];
  ok(fence && fence.lot === '1RP111' && fence.no === 1 && fence.lat === -27.5595 && fence.acc === 3.2 && fence.pre.st === 'done', 'the asset is at the GPS position, in its lot, captured');
  ok(ph && /^[0-9a-f]{64}$/.test(ph.sha || '') && ph.src === 'cam' && ph.at && ph.at.lat === -27.5595 && ph.by, 'its photo has a fingerprint, where it was taken, and by whom (' + JSON.stringify(ph && { sha: (ph.sha || '').slice(0, 8), src: ph.src, at: ph.at, by: ph.by }) + ')');
  ok(await A.evaluate(r => GC.photos.verify(r), ph) === true, 'the fingerprint checks out against the stored photo');
  ok(it.find(w => w.k === 'lot' && w.lp === '1RP111').lh === 'J & M Brown', 'the landholder is kept on the lot');
  ok(await A.evaluate(() => GC.dilap._test.condOf(GC.dilap._test.assets()[0].pre)) === 2, 'the condition rating reads as 2');

  // ----- Mark complete checks the lot form -----
  await A.click('#modal [data-a=back]'); await A.click('#modal [data-a=done]');
  ok(/complete the lot form/i.test(await toast(A)) && !(await items(A)).find(w => w.lp === '1RP111').preDone, 'Mark pre-con complete: not without the lot form');

  // ----- both devices: the same lots and assets; assets added on both are both kept -----
  await both(A, B);
  ok((await codes(B)).join() === '1RP111-A01', 'iPad: has the lots and the asset (' + (await codes(B)) + ')');
  await A.evaluate(() => { window.__at = [151.9510, -27.5590]; }); await B.evaluate(() => { window.__at = [151.9512, -27.5592]; });
  await A.evaluate(() => GC.closeModal());
  await A.evaluate(() => GC.dilap.lotScreen(GC.dilap._test.lots().find(x => x.lp === '1RP111'))); await A.click('#modal [data-a=asset]'); await A.click('#modal [data-t=track]'); await A.waitForSelector('#modal .in-fill'); await A.click('#modal [data-a=no]');
  await B.evaluate(() => GC.dilap.lotScreen(GC.dilap._test.lots().find(x => x.lp === '1RP111'))); await B.click('#modal [data-a=asset]'); await B.click('#modal [data-t=gate]'); await B.waitForSelector('#modal .in-fill');
  await B.click('#modal .in-q[data-id=cond] [data-v="4 Good"]'); await photo(B, 'ph-front'); await B.click('#modal [data-a=done]'); await B.waitForSelector('#modal .dl #dl-an');
  // the same lot added on both, and the lot's details changed on both
  await A.evaluate(g => GC.dilap._test.addLots([{ type: 'Feature', properties: { lotplan: '5RP555' }, geometry: g }]), sq(151.960, -27.560, 0.002));
  await B.evaluate(g => GC.dilap._test.addLots([{ type: 'Feature', properties: { lotplan: '5RP555' }, geometry: g }]), sq(151.960, -27.560, 0.002));
  await A.evaluate(() => { const l = GC.dilap.layer(false), w = l.waypoints.find(x => x.lp === '2RP222'); w.lh = 'Darling Downs Pastoral'; GC.camera.touch(w, ['lh']); GC.markDirty(l.id); });
  await B.evaluate(() => { const l = GC.dilap.layer(false), w = l.waypoints.find(x => x.lp === '2RP222'); w.ct = '0400 000 000'; GC.camera.touch(w, ['ct']); GC.markDirty(l.id); });
  await both(A, B);
  const ca = await codes(A), cb = await codes(B);
  ok(ca.join() === '1RP111-A01,1RP111-A02,1RP111-A02b' && ca.join() === cb.join(), 'assets added on both devices are all kept; the two numbered A02 offline are told apart, the same on both (' + ca + ' / ' + cb + ')');
  const ia = await items(A), lot5 = ia.filter(w => w.lp === '5RP555'), l2 = ia.find(w => w.lp === '2RP222');
  ok(lot5.length === 1, 'the same lot added on both devices is one lot (' + lot5.length + ')');
  ok(l2.lh === 'Darling Downs Pastoral' && l2.ct === '0400 000 000', 'a lot’s landholder changed on one device and its contact on the other: both kept');
  ok(await layerHash(A) === await layerHash(B), 'both devices have exactly the same dilapidation record');

  // ----- Mark complete: every asset captured, then it locks -----
  await A.evaluate(() => GC.closeModal());
  await A.evaluate(() => GC.dilap.lotScreen(GC.dilap._test.lots().find(x => x.lp === '1RP111')));
  await A.click('#modal [data-a=done]');
  ok(/not captured yet.*1RP111-A02\b/.test(await toast(A)), 'Mark pre-con complete: not while an asset is not captured');
  // the track: void it (owner)
  await A.evaluate(() => { const a = GC.dilap._test.assets().find(x => x.ty === 'track'); GC.dilap.assetScreen(a); });
  await A.click('#modal [data-a=void]'); await A.fill('#pr-in', 'Captured twice'); await A.click('#modal [data-a=yes]');
  await A.waitForSelector('#modal .dl-chip.a-void');
  // the lot form
  await A.evaluate(() => GC.dilap.lotScreen(GC.dilap._test.lots().find(x => x.lp === '1RP111')));
  await A.click('#modal [data-a=lotform]'); await A.waitForSelector('#modal .in-fill');
  await A.fill('#modal .in-q[data-id=date] [data-in]', '2026-12-17'); await photo(A, 'ph-gate'); await photo(A, 'ph-pan');
  await A.click('#modal [data-a=done]'); await A.waitForSelector('#modal [data-a=lotform]');
  await A.click('#modal [data-a=done]'); await A.waitForSelector('#modal [data-a=yes]'); await A.click('#modal [data-a=yes]');
  await A.waitForSelector('#modal .dl-lock');
  const l1 = (await items(A)).find(w => w.lp === '1RP111');
  ok(l1.preDone && l1.preDone.by === 'PC' && l1.preDone.lat === -27.559, 'Mark pre-con complete: done, by whom and where');
  ok(!(await A.$('#modal [data-a=asset]')) && await A.$('#modal [data-a=reopen]'), 'a complete lot takes no new assets; an owner can reopen it');
  await A.evaluate(() => GC.dilap.assetScreen(GC.dilap._test.assets().find(x => x.ty === 'fence')));
  await A.click('#modal [data-a=form]'); await A.waitForSelector('#modal .in-fill');
  ok(!(await A.$('#modal [data-a=done]')) && !(await A.$('#modal [data-a=draft]')), 'its forms open read-only: answers and photos locked');
  await A.click('#modal [data-a=no]');
  ok(await A.evaluate(() => GC.dilap._test.aStage(GC.dilap._test.assets().find(x => x.ty === 'fence'), GC.dilap._test.lots().find(x => x.lp === '1RP111'))) === 'lock', 'its assets read Pre-con complete');
  await both(A, B);
  await B.evaluate(() => GC.closeModal());
  await B.evaluate(() => GC.dilap.lotScreen(GC.dilap._test.lots().find(x => x.lp === '1RP111')));
  ok(await B.$('#modal .dl-lock') && !(await B.$('#modal [data-a=reopen]')) && !(await B.$('#modal [data-a=asset]')), 'iPad: the lot is locked there too; a member cannot reopen it');

  // ===== phase 2: history, the seal, addenda, the PDF =====
  const fenceT = (await items(A)).find(w => w.ty === 'fence').time, gateT = (await items(A)).find(w => w.ty === 'gate').time;
  const rec = async (p, t) => (await items(p)).find(w => w.time === t);
  let F = await rec(A, fenceT), L1 = (await items(A)).find(w => w.lp === '1RP111');
  ok(F.log.some(e => /^Captured: Fence at -27\.559500, 151\.950500 \(GPS ±3 m\)/.test(e.e)) && F.log.some(e => /Pre-con form completed/.test(e.e)), 'history: the asset’s capture and its form, with who and when (' + F.log.map(e => e.e).join(' | ') + ')');
  ok(L1.log.some(e => /^Landholder set to “J & M Brown”/.test(e.e)) && L1.log.some(e => /marked complete and locked \(2 asset records sealed\)/.test(e.e)), 'history: the lot’s landholder and its locking');
  ok(/^[0-9a-f]{64}$/.test(L1.preDone.seal.lot) && Object.keys(L1.preDone.seal.a).length === 2 && /^[0-9a-f]{64}$/.test(L1.preDone.seal.a[fenceT]), 'Mark complete seals the lot form and each asset record with a fingerprint (the void one left out)');
  await A.evaluate(() => GC.dilap.lotScreen(GC.dilap._test.lots().find(x => x.lp === '1RP111')));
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
  const sc = await A.evaluate(() => { const l = GC.dilap.layer(false); return GC.dilap._test.sealCheck(GC.dilap._test.lots(l).find(x => x.lp === '1RP111'), l); });
  ok(!sc.ok && Object.keys(sc.bad).length === 1 && sc.bad[gateT] === 'changed' && /1RP111-A02b|1RP111-A02/.test(sc.text), 'a form changed after locking (by a device that was offline) is caught by the seal (' + sc.text.slice(0, 80) + '…)');
  await A.evaluate(() => GC.dilap.lotScreen(GC.dilap._test.lots().find(x => x.lp === '1RP111')));
  await A.waitForSelector('#modal .dl-seal.bad');
  // the PDF
  const pdfOut = await A.evaluate(() => new Promise(res => { const keep = GC.saveBlob; GC.saveBlob = (b, name) => { GC.saveBlob = keep; b.arrayBuffer().then(buf => { const u = new Uint8Array(buf); let bin = ''; for (let i = 0; i < u.length; i += 8192) bin += String.fromCharCode.apply(null, u.subarray(i, i + 8192)); res({ name, size: buf.byteLength, text: bin }); }); }; document.querySelector('#modal [data-a=pdf]').click(); }));
  ok(/^Dilapidation 1RP111 pre-construction .*\.pdf$/.test(pdfOut.name) && !/DRAFT/.test(pdfOut.name) && pdfOut.size > 30000, 'PDF report: one lot (' + pdfOut.name + ', ' + Math.round(pdfOut.size / 1024) + ' KB)');
  const has = s => pdfOut.text.indexOf('(' + s) >= 0;
  if (process.env.SAVEPDF) fs.writeFileSync(process.env.SAVEPDF, Buffer.from(pdfOut.text, 'latin1'));
  ok(has('PRE-CON COMPLETE') && has('Marked complete by PC') && has('Lot 1RP111') && has('J & M Brown'), 'its cover: the lot, the landholder, who marked it complete');
  ok(has('1RP111-A01') && has('Fence') && has('2 Poor') && has('Why: Rated against the wrong post') && has('ADDENDUM'), 'each asset with its answers and its addenda');
  ok(has('SHA-256 ' + F.pre.p['ph-end'][0].sha.slice(0, 32)) && has(F.pre.p['ph-end'][0].sha.slice(32)) && has('Camera'), 'each photo with its full fingerprint and how it was taken');
  ok(has('Changed after the lot was locked') && /Changed after it was locked/.test(pdfOut.text), 'and the record changed after locking is called out');
  ok(!has('1RP111-A02 · Track') && /Captured twice/.test(pdfOut.text), 'the void asset is listed with its reason, not reported in full');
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
  ok(imp.length === 2 && imp.every(w => w.lot === '2RP222') && imp.find(w => w.name === 'Stock trough').ty === 'water' && imp.find(w => w.name === 'Boundary fence').ty === 'fence' && imp.find(w => w.name === 'Boundary fence').geom.type === 'LineString',
    'Import assets: each into the lot it falls in, its type from its name or type, lines kept; the one outside every lot left out');
  await A.click('#modal [data-a=imp]'); await A.selectOption('#dl-src', { label: 'Landholder assets 2025 (3)' }); await A.click('#modal [data-a=go]');
  ok((await items(A)).filter(w => w.todo).length === 2, 'importing the same list again adds nothing twice');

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
  ok(['1RP111-A01', 'J &amp; M Brown', 'Pre-con complete', 'Two posts leaning at the creek crossing', '2 Poor', 'Captured twice', 'Stock trough'].every(s => xl.all.indexOf(s) >= 0), 'it holds the assets, the landholder, the statuses, the answers and the void reason');

  // ----- the map -----
  ok(await A.evaluate(() => { const l = GC.dilap.layer(false), v = GC.views[l.id]; let n = 0, m = 0; v.group.eachLayer(x => { if (x._gcWp && x._gcWp.k === 'asset' && x instanceof L.Marker) n++; if (x._gcWp && x._gcWp.k === 'lot') m++; }); return n === 5 && m === 3; }), 'on the map: a pin per asset, an outline per lot');
  await A.evaluate(() => { GC.closeModal(); const l = GC.dilap.layer(false); GC.dilap.inspect(l, GC.dilap._test.assets().find(x => x.ty === 'gate')); });
  ok(/1RP111-A02/.test(await A.textContent('.gc-card')) && /Gate/.test(await A.textContent('.gc-card')), 'tapping an asset shows its card');
  ok(await A.evaluate(() => GC.layerCount(GC.dilap.layer(false))) === '3 lots · 5 assets' && await A.evaluate(() => GC.kindLabel(GC.dilap.layer(false))) === 'Dilapidation', 'the layer list names it Dilapidation, with its counts');

  // ----- the upload check -----
  await both(A, B);
  const up = await A.evaluate(() => GC.cloud.uploaded(GC.project)), upB = await B.evaluate(() => GC.cloud.uploaded(GC.project));
  ok(up.all && upB.all && /All uploaded/.test(up.text), 'both devices: All uploaded (' + up.text + ' / ' + upB.text + ')');
  await B.evaluate(() => { const l = GC.dilap.layer(false), w = l.waypoints.find(x => x.ty === 'water'); w.notes = 'Float valve stuck'; GC.camera.touch(w, ['notes']); GC.markDirty(l.id); });
  const upB2 = await B.evaluate(() => GC.cloud.uploaded(GC.project));
  ok(!upB2.all && /still to upload/.test(upB2.text), 'a change not yet sent: says so (' + upB2.text + ')');

  ok(!errs.length, 'no page errors' + (errs.length ? ': ' + errs.slice(0, 3).join(' / ') : ''));
  await b.close();
  console.log(fails ? fails + ' FAILED' : 'ALL PASS');
  process.exit(fails ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
