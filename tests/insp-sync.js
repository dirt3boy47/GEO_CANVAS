// Inspections, photo points and forms changed on two devices of a team (js/inspect.js, js/camera.js, js/cloud.js),
// against the GeoCanvas Worker running locally (wrangler dev on a clean local D1). Nothing either device did is lost:
//  - the same inspection filled in on both devices at once: every answer of both, each question as last changed;
//  - an inspection form open on one device while the sync brings the other device's answers: saving it keeps both
//    (it used to save onto a copy the sync had replaced, losing the work);
//  - a pin changed on both: each detail as last changed (name here, importance and tick there), the photos of both,
//    a photo removed on one stays removed;
//  - forms changed on both: a form's newer version and the other device's new form are both kept.
// node tests/insp-sync.js [base url, default http://127.0.0.1:8787]
const { chromium } = require('playwright');
const BASE = process.argv[2] || 'http://127.0.0.1:8787';
let fails = 0;
const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) fails++; };
(async () => {
  const b = await chromium.launch(), errs = [];
  const team = await (await fetch(BASE + '/api/teams', { method: 'POST', headers: { 'X-GC-Key': '-', 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'T2W' }) })).json();
  async function device(name, role) {
    const ctx = await b.newContext({ viewport: { width: 1180, height: 820 } });
    await ctx.addInitScript(() => localStorage.setItem('gc.welcomed', '1'));
    await ctx.route(/arcgisonline|openstreetmap|opentopomap|spatial-gis|spatial-img|nominatim|basemap|tile/, r => r.abort());
    const p = await ctx.newPage(); p.on('pageerror', e => errs.push(name + ': ' + e.message));
    await p.goto(BASE + '/'); await p.waitForFunction(() => window.GC && GC.project && GC.cloud && GC.workspace && GC.insp);
    await p.evaluate(([code, t, name, role]) => {
      GC.cloud._test.manual(true); GC.settings.insp = true; GC.insp.apply();
      GC.settings.cloud = { key: GC.cloud.normCode(code), device: name, team: Object.assign({}, t, { role }) }; GC.saveSettings();
      return GC.workspace.onJoin();
    }, [team.code, team.team, name, role]);
    await p.waitForFunction(() => GC.workspace.isWs(GC.project));
    return p;
  }
  const sync = p => p.evaluate(() => GC.saveNow().then(() => GC.cloud.run(true)).then(() => GC.cloud._test.idle()));
  const both = async (A, B) => { await sync(A); await sync(B); await sync(A); await sync(B); };
  const pin = (p, time) => p.evaluate(t => { const l = GC.camera.layer(false), w = l && l.waypoints.find(x => x.time === t); return w ? JSON.parse(JSON.stringify(w)) : null; }, time);
  const layerHash = p => p.evaluate(() => GC.cloud._test.info(GC.camera.layer(false)).h);
  // fills in the open inspection form: q → value (pass / fail / text)
  const answer = async (p, ans) => {
    for (const [q, v] of Object.entries(ans)) {
      const sel = '#modal .in-q[data-id="' + q + '"]';
      if (v === 'pass' || v === 'fail' || v === 'na') await p.click(sel + ' .in-seg [data-v="' + v + '"]');
      else await p.fill(sel + ' [data-in]', v);
    }
  };
  const openForm = (p, time) => p.evaluate(t => { const l = GC.camera.layer(false), w = l.waypoints.find(x => x.time === t); GC.insp.fill({ l, w }); }, time);

  const A = await device('PC', 'owner'), B = await device('iPad', 'member');
  const T = 1765000000000;
  const FORM = { id: 'dilap', name: 'Dilapidation survey', v: 1, items: [{ id: 'q1', t: 'pf', q: 'External walls' }, { id: 'q2', t: 'pf', q: 'Driveway' }, { id: 'q3', t: 'text', q: 'Owner present' }, { id: 'q4', t: 'pf', q: 'Fences' }, { id: 'q5', t: 'text', q: 'Notes' }] };
  await A.evaluate(([form, T]) => {
    GC.insp.saveForms([form]);
    const l = GC.camera.layer(true);
    l.waypoints = l.waypoints.concat([{ lat: -27.56, lon: 151.95, time: T, taken: T, name: '12 Smith St', note: '', cat: 'insp', imp: 0, photos: [{ id: 'ph0', t: T }],
      insp: { f: form.id, fn: form.name, v: 1, items: JSON.parse(JSON.stringify(form.items)), a: {}, c: {}, p: {}, st: 'draft', by: 'PC', t0: T } }]);
    GC.renderLayer(l); GC.markDirty(l.id, true);
  }, [FORM, T]);
  await both(A, B);
  ok(!!(await pin(B, T)), 'iPad: the inspection made on the PC is there');

  // ----- 1. the same inspection filled in on both devices at once -----
  await openForm(A, T); await answer(A, { q1: 'pass', q3: 'Yes, Mrs Brown' }); await A.click('#modal [data-a=draft]');
  await openForm(B, T); await answer(B, { q2: 'fail', q5: 'Crack in driveway near kerb' }); await B.click('#modal [data-a=draft]');
  await both(A, B);
  const ia = (await pin(A, T)).insp, ib = (await pin(B, T)).insp;
  ok(ia.a.q1 === 'pass' && ia.a.q3 === 'Yes, Mrs Brown' && ia.a.q2 === 'fail' && ia.a.q5 === 'Crack in driveway near kerb', 'filled in on both at once: every answer of both is kept (' + JSON.stringify(ia.a) + ')');
  ok(JSON.stringify(ia) === JSON.stringify(ib) && await layerHash(A) === await layerHash(B), 'and both devices have exactly the same inspection');
  ok(ia.fails === 1, 'the failed item is counted (' + ia.fails + ')');

  // ----- 2. the form open on the iPad while the sync brings the PC's answers -----
  await openForm(B, T);
  await openForm(A, T); await answer(A, { q4: 'fail', q5: 'Crack in driveway near kerb; fence leaning' }); await A.click('#modal [data-a=draft]');
  await sync(A); await sync(B); // arrives on the iPad while its form is open
  await answer(B, { q1: 'fail', q3: 'Yes, Mrs Brown (owner)' }); await B.click('#modal [data-a=done]');
  const live = (await pin(B, T)).insp;
  ok(live.a.q1 === 'fail' && live.a.q3 === 'Yes, Mrs Brown (owner)' && live.a.q4 === 'fail' && /fence leaning/.test(live.a.q5) && live.a.q2 === 'fail' && live.st === 'done',
    'iPad: saving a form that was open while the PC’s answers came in keeps the iPad’s answers and the PC’s (' + JSON.stringify(live.a) + ', ' + live.st + ')');
  await both(A, B);
  const fa = (await pin(A, T)).insp;
  ok(JSON.stringify(fa.a) === JSON.stringify(live.a) && fa.st === 'done' && fa.fails === 3, 'PC: has all of it, completed, 3 failed items (' + fa.fails + ')');
  ok(await layerHash(A) === await layerHash(B), 'both devices the same');

  // ----- 3. a pin changed on both: each detail as last changed, the photos of both -----
  await A.evaluate(t => { const l = GC.camera.layer(false), w = l.waypoints.find(x => x.time === t);
    w.name = '12 Smith St (house)'; GC.camera.touch(w, ['name']);
    const refs = [{ id: 'phA', t: Date.now() }]; GC.camera.removedPhotos(w, refs.concat((w.photos || []).filter(p => p.id !== 'ph0'))); w.photos = refs; // ph0 removed, phA added
    GC.renderLayer(l); GC.markDirty(l.id, true); }, T);
  await B.waitForTimeout(20);
  await B.evaluate(t => { const l = GC.camera.layer(false), w = l.waypoints.find(x => x.time === t);
    w.imp = 3; GC.camera.touch(w, ['imp']); w.chk = { t: Date.now(), by: 'iPad' }; GC.camera.touch(w, ['chk']);
    w.photos = (w.photos || []).concat([{ id: 'phB', t: Date.now() }]);
    GC.renderLayer(l); GC.markDirty(l.id, true); }, T);
  await both(A, B);
  const pa = await pin(A, T), pb = await pin(B, T);
  const ids = x => (x.photos || []).map(p => p.id).sort().join(',');
  ok(pa.name === '12 Smith St (house)' && pa.imp === 3 && !!pa.chk, 'changed on both: the PC’s new name and the iPad’s importance and tick are all kept (' + JSON.stringify({ name: pa.name, imp: pa.imp, chk: !!pa.chk }) + ')');
  ok(ids(pa) === 'phA,phB' && ids(pb) === 'phA,phB', 'the photos of both are kept, and the one removed on the PC stays removed (' + ids(pa) + ' / ' + ids(pb) + ')');
  ok(JSON.stringify(pa) === JSON.stringify(pb), 'both devices have the same pin' + (JSON.stringify(pa) === JSON.stringify(pb) ? '' : ' (PC ' + JSON.stringify(pa) + ' / iPad ' + JSON.stringify(pb) + ')'));

  // ----- 4. forms changed on both: a newer version on one, a new form on the other -----
  await A.evaluate(form => { const f = Object.assign({}, form, { v: 2, items: form.items.concat([{ id: 'q6', t: 'pf', q: 'Retaining wall' }]) }); GC.insp.saveForms(GC.insp.forms().map(x => x.id === f.id ? f : x)); }, FORM);
  await B.evaluate(() => GC.insp.saveForms(GC.insp.forms().concat([{ id: 'road', name: 'Road condition', v: 1, items: [{ id: 'r1', t: 'pf', q: 'Pavement' }] }])));
  await both(A, B);
  const fs = p => p.evaluate(() => GC.insp.forms().map(f => f.id + ' v' + (f.v || 1)).sort().join(','));
  const fA = await fs(A), fB = await fs(B);
  ok(fA === 'dilap v2,road v1' && fB === fA, 'forms changed on both: the newer version of one and the new one from the other are on both devices (PC ' + fA + ', iPad ' + fB + ')');
  ok(await layerHash(A) === await layerHash(B), 'the Photo points layer is exactly the same on both devices');

  // ----- 5. a card open on a pin while the sync replaces it: the change made in it is kept -----
  await B.evaluate(t => { const l = GC.camera.layer(false); window.__held = l.waypoints.find(x => x.time === t); }, T);
  await A.evaluate(t => { const l = GC.camera.layer(false), w = l.waypoints.find(x => x.time === t); w.note = 'Photos taken from the footpath'; GC.camera.touch(w, ['note']); GC.renderLayer(l); GC.markDirty(l.id, true); }, T);
  await sync(A); await sync(B);
  const held = await B.evaluate(t => { const l = GC.camera.layer(false); const w = window.__held; w.cat = 'def'; GC.camera.touch(w, ['cat']); GC.renderLayer(l); GC.markDirty(l.id, true); return l.waypoints.indexOf(w) >= 0; }, T);
  await both(A, B);
  const pc = await pin(A, T);
  ok(held && pc.cat === 'def' && pc.note === 'Photos taken from the footpath', 'a change made in a card that was open while the sync came in is kept, with the other device’s (' + JSON.stringify({ live: held, cat: pc.cat, note: pc.note }) + ')');

  ok(errs.length === 0, 'no page errors' + (errs.length ? ': ' + errs.join('; ') : ''));
  await b.close();
  console.log(fails ? fails + ' FAILED' : 'ALL PASS'); process.exit(fails ? 1 : 0);
})().catch(e => { console.log('FAIL ' + (e.stack || e)); process.exit(1); });
