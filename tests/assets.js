// GeoCanvas asset table (js/assets.js), on an emulated iPad: a layer of 1,200 features shown like a spreadsheet with
// every column; "no value" placeholders (±1.797e308) blank; Excel-style column filters (tick values, blanks, number
// range, sort); filter chips; global search; columns hidden and shown; "Show only these on the map"; Excel export of
// the filtered rows with the columns shown, Excel's own filters and a frozen heading row.
//   node tests/assets.js [outDir]     (NODE_PATH=/opt/node-tools/node_modules)
const { chromium, devices } = require('playwright');
const fs = require('fs'), path = require('path');
const JSZip = require('../vendor/jszip.min.js');
const serve = require('./serve');
let fails = 0;
const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) fails++; };
const out = process.argv[2];
const BLANK = String.fromCharCode(0); // the filter key of empty cells

(async () => {
  const srv = await serve(), b = await chromium.launch(), dev = 'iPad Pro 11 landscape';
  const ctx = await b.newContext({ ...devices[dev], acceptDownloads: true });
  await ctx.addInitScript(() => { localStorage.setItem('gc.welcomed', '1'); localStorage.setItem('gc.layout', 'tablet'); });
  await ctx.route(/arcgisonline|openstreetmap|opentopomap|spatial-gis|spatial-img|nominatim|google/, r => r.abort());
  const p = await ctx.newPage(); const errs = []; p.on('pageerror', e => errs.push(e.message));
  await p.goto('http://127.0.0.1:' + srv.address().port + '/'); await p.waitForFunction(() => window.GC && GC.project && GC.assets, null, { timeout: 60000 });
  // 1,200 valves: a type code, a pipe size, a status (some empty), an install date and a 12d-style empty measurement
  await p.evaluate(() => {
    const feats = [], st = ['Existing', 'Proposed', 'Abandoned'];
    for (let i = 0; i < 1200; i++) feats.push({ type: 'Feature', properties: { name: (i % 3 ? 'AV TYPE 1A' : 'SCV TYPE 1B') + ' #' + i, DN: [150, 300, 600][i % 3], STATUS: i % 10 === 9 ? '' : st[i % 3], INSTALLED: '2025-0' + (1 + i % 9) + '-15', Measurement: -1.7976931348623157e+308, Chainage: 1000 + i * 10, colour: 'acad 050' },
      geometry: { type: 'Point', coordinates: [151.95 + i * 1e-5, -27.56, 640 + i / 100] } });
    const l = { id: 'av', name: 'ROW valves', kind: 'vector', visible: true, opacity: 1, locked: true, style: {}, geojson: { type: 'FeatureCollection', features: feats } };
    GC.insertLayer(l); GC.renderLayer(l); GC.applyLayerState(); GC.refreshLayers(); GC.assets.open(l);
  });
  await p.waitForSelector('.at-t tbody tr[data-i]');
  const n = () => p.textContent('#at-n');
  const heads = await p.$$eval('.at-t thead th', ts => ts.map(t => t.getAttribute('data-k')));
  ok(heads.join(',') === '#name,#type,#ch,#e,#n,#z,DN,STATUS,INSTALLED,Chainage,colour', dev + ': every column: name, type, chainage, MGA position and RL, then all its attributes (' + heads.join(',') + ')');
  ok(!heads.includes('Measurement'), dev + ': a column of only "no value" placeholders (-1.797e308) counts as empty and starts hidden');
  ok(/^1200 rows · showing the first 300/.test(await n()) && (await p.$$('.at-t tbody tr[data-i]')).length === 300, dev + ': 1,200 rows, the first 300 drawn (' + await n() + ')');
  const filt = async (k, fn) => { await p.click('.at-t th[data-k="' + k + '"] [data-f]'); await p.waitForSelector('.at-pop'); await fn(); await p.click('.at-pop [data-o=ok]'); };
  // tick values: Type = Scour valve
  await filt('#type', async () => { await p.uncheck('.at-pop [data-all]'); await p.check('.at-pop [data-v="Scour valve"]'); });
  ok(/^400 of 1200 rows/.test(await n()) && /Type: Scour valve/.test(await p.textContent('#at-chips')) && await p.$eval('.at-t th[data-k="#type"] .at-f', e => e.classList.contains('on')), dev + ': a column filter by ticked values (Type: Scour valve), shown as a chip and on its ▾');
  // the values offered are those left by the other filters, with counts; blanks are a value
  await p.click('.at-t th[data-k="STATUS"] [data-f]'); await p.waitForSelector('.at-pop');
  const sv = await p.$$eval('.at-pop [data-v]', bs => bs.map(b => b.parentNode.textContent.replace(/\s+/g, ' ').trim()));
  ok(sv.join(' | ').replace(/ /g, '') === 'Existing360|(Blanks)40', dev + ': a column’s values are those left by the other filters, with counts and (Blanks) (' + sv.join(' | ') + ')');
  await p.uncheck('.at-pop [data-v="' + BLANK + '"]'); await p.click('.at-pop [data-o=ok]');
  ok(/^360 of 1200 rows/.test(await n()), dev + ': and leaving out the blanks (' + await n() + ')');
  // a number range on top
  await filt('DN', async () => { await p.fill('.at-pop [data-r=max]', '200'); });
  ok(/^360 of 1200 rows/.test(await n()) && /DN: ≤ 200/.test(await p.textContent('#at-chips')), dev + ': a number range (DN ≤ 200) on top');
  await filt('DN', async () => { await p.fill('.at-pop [data-r=max]', '100'); });
  ok(/^0 of 1200 rows/.test(await n()), dev + ': changing the range (DN ≤ 100) leaves none');
  await filt('DN', async () => { await p.fill('.at-pop [data-r=max]', '200'); });
  await p.click('#at-chips [data-x="#type"]');
  ok(/^360 of 1200 rows/.test(await n()) && !/Type:/.test(await p.textContent('#at-chips')), dev + ': removing a chip removes that filter (' + await n() + ')');
  await p.click('.at-t th[data-k="#ch"] [data-f]'); await p.click('.at-pop [data-o=desc]');
  const firstCh = await p.textContent('.at-t tbody tr[data-i] td:nth-child(3)');
  ok(firstCh === 'CH 12+970.0', dev + ': sort largest to smallest from the column’s ▾ (' + firstCh + ')');
  // the search box looks across every column
  await p.fill('#at-q', '#1198');
  ok(/^0 of 1200 rows/.test(await n()), dev + ': the search keeps the column filters (#1198 is an air valve)');
  await p.fill('#at-q', '#1197');
  ok(/^1 of 1200 rows/.test(await n()) && /SCV TYPE 1B #1197/.test(await p.textContent('.at-t tbody')), dev + ': the search box looks across every column (' + await n() + ')');
  await p.fill('#at-q', '');
  // columns
  await p.click('[data-a=cols]'); await p.uncheck('.at-pop [data-c="colour"]'); await p.check('.at-pop [data-c="Measurement"]'); await p.click('.at-pop [data-o=ok]');
  const heads2 = await p.$$eval('.at-t thead th', ts => ts.map(t => t.getAttribute('data-k')));
  ok(!heads2.includes('colour') && heads2.includes('Measurement') && (await p.$eval('.at-t tbody tr[data-i]', (tr, i) => tr.children[i].textContent, heads2.indexOf('Measurement'))) === '', dev + ': columns are hidden and shown; the placeholder shows as blank');
  // show only these on the map
  await p.click('[data-a=only]');
  const hid = await p.evaluate(() => Object.keys(GC.layerById('av').hiddenFeats || {}).length);
  ok(hid === 840 && await p.isVisible('[data-a=all]'), dev + ': Show only these on the map hides the other 840 features');
  // Excel
  const [d] = await Promise.all([p.waitForEvent('download'), p.click('[data-a=xlsx]')]);
  const f = path.join(out || require('os').tmpdir(), d.suggestedFilename()); await d.saveAs(f);
  const z = await JSZip.loadAsync(fs.readFileSync(f)), sh = await z.file('xl/worksheets/sheet1.xml').async('string');
  const rowsN = (sh.match(/<row /g) || []).length;
  ok(/^ROW valves assets \d{4}-\d\d-\d\d\.xlsx$/.test(d.suggestedFilename()) && rowsN === 6 + 3 + 1 + 360, dev + ': Excel export of the 360 filtered rows, below the letterhead, a title and the filters used (' + d.suggestedFilename() + ', ' + rowsN + ' rows)');
  ok(/ROW valves Asset Register/.test(sh) && /Date published/.test(sh) && /<oddFooter>&amp;L.*Title: ROW valves Asset Register.*Page &amp;P of &amp;N<\/oddFooter>/.test(sh) && /<drawing r:id="rId1"\/>/.test(sh) && !!z.file('xl/media/logo.jpeg') && /<name val="Arial"\/>/.test(await z.file('xl/styles.xml').async('string')), dev + ': in the document style: the letterhead with the logo, Arial, and the template footer');
  ok(/<autoFilter ref="A10:/.test(sh) && /ySplit="10"/.test(sh) && /DN: ≤ 200/.test(sh) && /STATUS: Existing/.test(sh), dev + ': with Excel’s own filters on the heading row, the heading frozen, and the filters written above');
  ok(/<c r="C11" s="3"><v>12970<\/v><\/c>/.test(sh) && /<c r="I11" s="4"><v>\d+(\.\d+)?<\/v><\/c>/.test(sh) && !/acad 050/.test(sh) && !/1\.7976931|e\+308/i.test(sh), dev + ': numbers stay numbers, dates are dates, hidden columns and placeholders are left out');
  await p.click('[data-a=all]');
  ok(await p.evaluate(() => !Object.keys(GC.layerById('av').hiddenFeats || {}).length), dev + ': Show all on the map brings them back');
  ok(errs.length === 0, dev + ': no page errors' + (errs.length ? ' (' + errs.join('; ') + ')' : ''));
  await b.close(); srv.close();
  console.log(fails ? fails + ' FAILED' : 'ALL PASS'); process.exit(fails ? 1 : 0);
})().catch(e => { console.log('FAIL ' + (e.stack || e)); process.exit(1); });
