// Data reliability on the server (worker/index.js), against the GeoCanvas Worker running locally (wrangler dev
// --test-scheduled on a clean local D1, R2 simulated). No browser: the cloud API itself.
//  - a device's upload that is not in a saved revision yet is not removed by another device's save;
//  - data no revision uses any more is kept for 30 days, then removed by the daily clean-up (used data never is);
//  - only a team's owner or an admin can delete a team project for everyone, and its data is kept for 30 days;
//  - a large manifest (a workspace with thousands of photos) is kept in R2 and comes back intact.
// node tests/retention.js [base url, default http://127.0.0.1:8787]
const BASE = process.argv[2] || 'http://127.0.0.1:8787';
let fails = 0;
const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) fails++; };
const DAY = 86400000;
const hex = (n) => Array.from({ length: n }, () => '0123456789abcdef'[Math.floor(Math.random() * 16)]).join('');
async function call(method, path, body, head) {
  const h = Object.assign({}, head || {}); let b = body;
  if (body != null && typeof body !== 'string') { b = JSON.stringify(body); h['Content-Type'] = 'application/json'; }
  else if (typeof body === 'string') h['Content-Type'] = 'text/plain;charset=utf-8';
  const r = await fetch(BASE + '/api/' + path, { method, headers: h, body: b });
  const t = await r.text(); let j = null; try { j = JSON.parse(t); } catch (e) { /* text */ }
  return { status: r.status, json: j, text: t };
}
async function cron(time) { // the daily clean-up, as if run at `time`
  for (const u of ['/cdn-cgi/handler/scheduled?cron=37+17+*+*+*&time=' + time, '/__scheduled?cron=37+17+*+*+*&time=' + time]) {
    const r = await fetch(BASE + u); if (r.status < 400) { await r.text(); await new Promise((res) => setTimeout(res, 1500)); return true; }
  }
  return false;
}

(async () => {
  // ----- two people in one team: an owner and a member -----
  const su = async (name) => (await call('POST', 'auth/signup', { email: name + hex(6) + '@example.com', name, password: 'password-' + name, device: name })).json.token;
  const own = await su('owner'), mem = await su('member');
  const t = (await call('POST', 'teams', { name: 'T2W' }, { 'X-GC-Session': own })).json;
  await call('POST', 'teams/join', { code: t.code }, { 'X-GC-Session': mem });
  const H = (s) => ({ 'X-GC-Session': s, 'X-GC-Team': t.team.id });
  const pid = 'ws' + hex(12);
  const blob = async (s, h, txt) => (await call('PUT', 'projects/' + pid + '/blobs/' + h, txt, H(s))).status;
  const have = async (s, hs) => { const r = await call('POST', 'projects/' + pid + '/missing', { hashes: hs }, H(s)); return hs.filter((h) => r.json.missing.indexOf(h) < 0); };
  const put = async (s, baseRev, blobs, extra) => call('PUT', 'projects/' + pid, { baseRev, manifest: Object.assign({ v: 1, device: 'x', meta: { name: 'T2W workspace' }, order: [], layers: {}, files: {}, photos: {}, blobs }, extra || {}) }, H(s));

  const a = hex(28), b = hex(28), c = hex(28), big = hex(28);
  ok(await blob(own, a, 'layer a') === 200 && await blob(own, big, 'x'.repeat(40000)) === 200, 'owner: two items uploaded');
  let r = await put(own, 0, [a, big]); const rev1 = r.json && r.json.rev;
  ok(r.status === 200 && rev1 === 1, 'owner: revision 1 saved (' + r.status + ')');

  // ----- the member uploads b (its save still to come); meanwhile the owner saves a revision without b -----
  ok(await blob(mem, b, 'photo b'.repeat(10000)) === 200, 'member: an upload goes up (its save still to come)');
  r = await put(own, rev1, [a]); const rev2 = r.json && r.json.rev;
  ok(r.status === 200 && rev2 === 2, 'owner: saves a revision that does not use b (nor the big item any more)');
  ok((await have(mem, [b, big])).length === 2, 'the member’s upload, and the item the owner stopped using, are both still there');
  r = await put(mem, rev2, [a, b]); const rev3 = r.json && r.json.rev;
  ok(r.status === 200 && rev3 === 3, 'member: its save with b goes through, nothing to upload again (' + r.status + (r.json && r.json.error ? ': ' + r.json.error : '') + ')');
  ok((await call('GET', 'projects/' + pid + '/blobs/' + b, null, H(own))).text === 'photo b'.repeat(10000), 'owner: b reads back');

  // ----- the daily clean-up: unused data goes after 30 days, never before; used data never -----
  ok(await cron(Date.now() + 29 * DAY), 'clean-up runs (as if 29 days later)');
  ok((await have(own, [a, b, big])).length === 3, 'after 29 days: everything is still there');
  ok(await cron(Date.now() + 31 * DAY), 'clean-up runs (as if 31 days later)');
  const left = await have(own, [a, b, big]);
  ok(left.length === 2 && left.indexOf(big) < 0, 'after 31 days: only the item no revision uses is removed (' + left.length + ' left)');
  ok((await call('GET', 'projects/' + pid + '/blobs/' + big, null, H(own))).status === 404, 'and its data is gone from storage');
  // an item that stops being used and is used again before the clean-up is kept
  await blob(own, c, 'c'); r = await put(own, rev3, [a, b, c]); r = await put(own, r.json.rev, [a, b]); r = await put(own, r.json.rev, [a, b, c]);
  await cron(Date.now() + 31 * DAY);
  ok((await have(own, [a, b, c])).length === 3, 'an item used again before the clean-up is kept');
  let rev = r.json.rev;

  // ----- a large manifest (thousands of photos) is kept in R2 and comes back intact -----
  const photos = {}; for (let i = 0; i < 9000; i++) photos['ph' + i + hex(8)] = hex(28);
  const ph = Object.keys(photos).slice(0, 5); ph.forEach((k) => photos[k] = a); // (the rest are just listed: the server only checks blobs)
  r = await put(own, rev, [a, b, c], { photos, meta: { name: 'T2W workspace', notes: 'n'.repeat(300000) } });
  ok(r.status === 200, 'a 700 KB manifest saves (' + r.status + (r.json && r.json.error ? ': ' + r.json.error : '') + ')');
  rev = r.json.rev;
  let g = await call('GET', 'projects/' + pid, null, H(mem));
  ok(g.status === 200 && g.json.rev === rev && Object.keys(g.json.manifest.photos).length === 9000 && g.json.manifest.meta.notes.length === 300000, 'member: it reads back whole');
  r = await put(mem, rev, [a, b, c], { photos, meta: { name: 'T2W workspace', notes: 'm'.repeat(300000) } });
  ok(r.status === 200, 'and the next large revision saves too');
  const stale = await put(own, rev, [a, b, c], { photos, meta: { name: 'T2W workspace', notes: 'o'.repeat(300000) } });
  ok(stale.status === 409 && stale.json.manifest && stale.json.manifest.meta.notes[0] === 'm', 'a save based on an old revision gets the current one back, whole (' + stale.status + ')');
  await cron(Date.now() + 31 * DAY);
  g = await call('GET', 'projects/' + pid, null, H(own));
  ok(g.status === 200 && g.json.manifest.meta.notes[0] === 'm', 'after the clean-up, the current manifest still reads back');
  rev = g.json.rev;
  r = await put(own, rev, [a, b]); rev = r.json.rev;
  ok(r.status === 200 && (await call('GET', 'projects/' + pid, null, H(mem))).json.manifest.photos && !(await call('GET', 'projects/' + pid, null, H(mem))).json.manifest.meta.notes, 'back to a small manifest: read back from D1');

  // ----- deleting a team project for everyone -----
  r = await call('DELETE', 'projects/' + pid, null, H(mem));
  ok(r.status === 403, 'a member cannot delete the team workspace for everyone (' + r.status + ')');
  ok((await call('GET', 'projects/' + pid, null, H(mem))).json.deleted === false, 'it is still there');
  r = await call('DELETE', 'projects/' + pid, null, H(own));
  ok(r.status === 200, 'the owner can');
  g = await call('GET', 'projects/' + pid, null, H(own));
  ok(g.json && g.json.deleted === true, 'it shows as deleted to every device');
  ok((await call('GET', 'projects/' + pid + '/blobs/' + a, null, H(own))).text === 'layer a', 'its data is kept (recoverable for 30 days)');
  await cron(Date.now() + 29 * DAY);
  ok((await call('GET', 'projects/' + pid + '/blobs/' + b, null, H(own))).status === 200, 'still there 29 days later');
  await cron(Date.now() + 31 * DAY);
  ok((await call('GET', 'projects/' + pid + '/blobs/' + b, null, H(own))).status === 404, 'removed after 30 days');

  // a private job: its owner deletes it as before
  const job = 'job' + hex(12), PH = { 'X-GC-Session': mem, 'X-GC-Team': 'me' };
  await call('PUT', 'projects/' + job, { baseRev: 0, manifest: { v: 1, meta: { name: 'Test' }, order: [], layers: {}, files: {}, photos: {}, blobs: [] } }, PH);
  ok((await call('DELETE', 'projects/' + job, null, PH)).status === 200, 'a member deletes their own private job');

  console.log(fails ? fails + ' FAILED' : 'ALL PASS'); process.exit(fails ? 1 : 0);
})().catch((e) => { console.log('FAIL ' + (e.stack || e)); process.exit(1); });
