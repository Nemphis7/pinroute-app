// The once-per-person counts, the tap addresses, the stats page's people block and the partner-link check.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { createHash, randomBytes } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { join } from 'node:path';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';
import { startServer, connect, THAILAND_TRIP } from './helpers.mjs';
import * as store from '../src/store.mjs';
import { realTap, biggestLoss, countOnce, noteReturn, notePartnerLinks, healthRows, statsPage, STEPS } from '../src/stats.mjs';
import { privacyPage, addToClaudeUrl, startChatUrl, START_PROMPT, welcomePage, addPage } from '../src/pages.mjs';
import { partnerLinks, _forget } from '../src/providers/travelpayouts.mjs';

const PUBLIC = 'https://pinroute.test', RESOURCE = `${PUBLIC}/mcp`, CALLBACK = 'https://claude.ai/api/mcp/auth_callback';
const ENV = { PUBLIC_URL: PUBLIC, MCP_SECRET: '' };
let srv;
before(async () => { srv = await startServer(null, ENV); });
after(() => srv.server.close());
const now = () => store.funnelTotals();
const delta = async (step, fn) => { const b = now()[step] || 0; await fn(); return (now()[step] || 0) - b; };

test('realTap tells a person from a checker', () => {
  const MOZ = 'Mozilla/5.0 (iPhone) Safari/605';
  assert.equal(realTap({ 'sec-fetch-user': '?1' }), false, 'no user-agent: never a person, whatever else is sent');
  assert.equal(realTap({ 'user-agent': MOZ, 'sec-fetch-user': '?1' }), true);
  assert.equal(realTap({ 'user-agent': 'Googlebot/2.1', 'sec-fetch-user': '?1' }), false);
  assert.equal(realTap({ 'user-agent': 'UptimeRobot/2.0' }), false);
  assert.equal(realTap({ 'user-agent': '' }), false);
  assert.equal(realTap({}), false);
  assert.equal(realTap({ 'user-agent': MOZ }), false, 'no browser signal at all (no sec-fetch lines) is no current browser');
  assert.equal(realTap({ 'user-agent': 'Mozilla/5.0', 'sec-fetch-mode': 'navigate', 'sec-fetch-dest': 'document' }), false, 'without sec-fetch-site it cannot be told from a direct fetch');
  assert.equal(realTap({ 'user-agent': 'Mozilla/5.0', 'sec-fetch-mode': 'navigate', 'sec-fetch-dest': 'document', 'sec-fetch-site': 'same-origin' }), true, 'a link followed from a page');
  assert.equal(realTap({ 'user-agent': 'Mozilla/5.0', 'sec-fetch-mode': 'navigate', 'sec-fetch-dest': 'document', 'sec-fetch-site': 'none' }), false, 'an address fetched directly');
  assert.equal(realTap({ 'user-agent': 'Mozilla/5.0', 'sec-fetch-mode': 'no-cors', 'sec-fetch-dest': 'image', 'sec-fetch-site': 'cross-site' }), false, 'a page pulling the address in as a picture is no tap');
  assert.equal(realTap({ 'user-agent': 'Googlebot/2.1', 'sec-fetch-mode': 'navigate', 'sec-fetch-dest': 'document', 'sec-fetch-site': 'same-origin' }), false);
  assert.equal(realTap({ 'user-agent': 'Mozilla/5.0 (compatible; SomeCrawler/1.0; +http://example.com/about)', 'sec-fetch-user': '?1' }), false, 'a bot giving its +http:// address');
  assert.equal(realTap({ 'user-agent': 'Mozilla/5.0 (Windows NT 10.0) Chrome/60.0.3112.113 Safari/537.36' }), false, 'an old Chrome name with no sec-fetch lines');
});

test('/go/add and /go/start redirect, and count only a real tap', async () => {
  const go = (path, headers) => fetch(`${srv.base}${path}`, { redirect: 'manual', headers });
  for (const [path, step, check] of [['/go/add', 'add_tap', (l) => assert.equal(l, addToClaudeUrl({ ...process.env, ...ENV }))], ['/go/start', 'start_tap', (l) => assert.ok(l.startsWith('https://claude.ai/new?q='))]]) {
    let r;
    assert.equal(await delta(step, async () => { r = await go(path, { 'sec-fetch-user': '?1', 'user-agent': 'Mozilla/5.0' }); }), 1);
    assert.equal(r.status, 302);
    check(r.headers.get('location'));
    assert.equal(r.headers.get('cache-control'), 'no-store');
    assert.equal(r.headers.get('x-robots-tag'), 'noindex');
    assert.equal(r.headers.get('set-cookie'), null);
    assert.equal(await delta(step, async () => { r = await go(path, { 'user-agent': 'UptimeRobot/2.0' }); }), 0);
    assert.equal(r.status, 302);
  }
  assert.ok(startChatUrl().startsWith('https://claude.ai/new?q='));
});

test('the pages link to the tap addresses and the privacy page says each connection is counted once', () => {
  const env = { ...process.env, ...ENV };
  for (const html of [welcomePage(env), addPage(env)]) {
    assert.match(html, /\/go\/add" rel="nofollow"/);
    assert.match(html, /\/go\/start" rel="nofollow">Start your first trip/);
  }
  assert.match(privacyPage(env), /count each connection only once/);
});

// ---- anonymous mode: each connection has an identity
let issuer, idp, anon;
async function anonServer() {
  idp = createServer((req, res) => res.writeHead(404).end());
  await new Promise((r) => idp.listen(0, '127.0.0.1', r));
  issuer = `http://127.0.0.1:${idp.address().port}`;
  return startServer(null, { AUTH_ISSUER: issuer, PUBLIC_URL: PUBLIC, WORKOS_API_KEY: 'sk_test_key', WORKOS_CLIENT_ID: 'client_test', WORKOS_API_URL: 'http://127.0.0.1:9' });
}
const form = (o) => new URLSearchParams(o).toString();
async function connectAnon(base) {
  const reg = await (await fetch(`${base}/register`, { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ client_name: 'Claude', redirect_uris: [CALLBACK], token_endpoint_auth_method: 'none', grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'] }) })).json();
  const verifier = randomBytes(32).toString('base64url'), challenge = createHash('sha256').update(verifier).digest('base64url');
  const a = await fetch(`${base}/authorize?${form({ response_type: 'code', client_id: reg.client_id, redirect_uri: CALLBACK, code_challenge: challenge, code_challenge_method: 'S256', state: 's', scope: 'openid', resource: RESOURCE })}`, { redirect: 'manual' });
  const code = new URL(a.headers.get('location')).searchParams.get('code');
  const t = await fetch(`${base}/token`, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: form({ grant_type: 'authorization_code', code, code_verifier: verifier, client_id: reg.client_id, redirect_uri: CALLBACK, resource: RESOURCE }) });
  return (await t.json()).access_token;
}

test('firsts count once per connection; ways and plain counts every time; no personal column is added', async () => {
  anon = await anonServer();
  try {
    const one = await connect(anon.url, await connectAnon(anon.base)), two = await connect(anon.url, await connectAnon(anon.base));
    const note = (c, kind) => c.callTool({ name: 'note_link_opened', arguments: { kind } });
    const make = (c) => c.callTool({ name: 'create_trip', arguments: THAILAND_TRIP });
    let t0 = { ...now() };
    await make(one); await make(one);
    assert.equal((now().trip_started || 0) - (t0.trip_started || 0), 2);
    assert.equal((now().first_trip || 0) - (t0.first_trip || 0), 1);
    t0 = { ...now() };
    await note(one, 'tour'); await note(one, 'tour');
    assert.equal((now().tour_link || 0) - (t0.tour_link || 0), 2);
    assert.equal((now().first_link || 0) - (t0.first_link || 0), 1);
    await note(one, 'booking');
    assert.equal((now().first_link || 0) - (t0.first_link || 0), 1, 'booking is not counted');
    t0 = { ...now() };
    await note(one, 'planner'); await note(one, 'planner');
    assert.equal((now().planner_first || 0) - (t0.planner_first || 0), 1);
    await note(one, 'way_later'); await note(one, 'way_later'); await note(one, 'way_tripcom'); await note(one, 'way_connect');
    assert.equal((now().way_later || 0) - (t0.way_later || 0), 2);
    assert.equal((now().way_tripcom || 0) - (t0.way_tripcom || 0), 1);
    assert.equal((now().way_connect || 0) - (t0.way_connect || 0), 1);
    t0 = { ...now() };
    await make(two); await note(two, 'tour'); await note(two, 'planner');
    assert.equal((now().first_trip || 0) - (t0.first_trip || 0), 1, 'a second connection counts its own first');
    assert.equal((now().first_link || 0) - (t0.first_link || 0), 1);
    assert.equal((now().planner_first || 0) - (t0.planner_first || 0), 1);
    const db = new DatabaseSync(join(store.dataDir(), 'pinroute.db'));
    assert.deepEqual(db.prepare('PRAGMA table_info(identities)').all().map((c) => c.name), ['id', 'account', 'device', 'created', 'seen', 'firsts']);
    assert.deepEqual(db.prepare('PRAGMA table_info(funnel)').all().map((c) => c.name), ['week', 'step', 'n']);
    await one.close(); await two.close();
  } finally { anon.server.close(); idp.close(); }
});

test('markFirst is false for an unknown connection and countOnce counts nothing without one', () => {
  assert.equal(store.markFirst('anon_nobody', 'first_trip'), false);
  const b = now().first_trip || 0;
  countOnce(null, 'first_trip'); countOnce({}, 'first_trip');
  assert.equal(now().first_trip || 0, b);
  const who = store.makeIdentity();
  assert.equal(store.markFirst(who.id, 'first_link'), true);
  assert.equal(store.markFirst(who.id, 'first_link'), false);
  assert.equal(store.markFirst(who.id, 'first_trip'), true);
});

test('the biggest-loss sentence', () => {
  const none = 'Not enough counted yet to name the weakest step.';
  assert.equal(biggestLoss({}), none);
  assert.equal(biggestLoss({ connected: 0, planner_first: 0 }), none);
  assert.equal(biggestLoss({ connected: 40, planner_first: 6 }), 'Biggest loss: 34 of 40 who connected never saw the planner.');
  assert.equal(biggestLoss({ connected: 10, planner_first: 10, first_trip: 2, first_link: 1 }), 'Biggest loss: 8 of 10 who saw the planner never started a trip.');
  assert.equal(biggestLoss({ connected: 5, planner_first: 5, first_trip: 5, first_link: 5 }), none);
});

test('the stats page has the people block, and the weekly table keeps only the original steps', () => {
  const html = statsPage(4, { env: { ...process.env } });
  assert.match(html, /People, each counted once/);
  assert.match(html, /Every call counted \(one person can count several times\)/);
  const table = html.slice(html.indexOf('<tr><th>Week of</th>'), html.indexOf('</tr>', html.indexOf('<tr><th>Week of</th>')));
  assert.doesNotMatch(table, /Saw the planner/);
  assert.match(table, /Started a trip/);
  assert.ok(STEPS.way_connect && STEPS.add_tap);
});

test('partnerLinks reports made and missed, and the Health line shows them', async () => {
  _forget();
  const env = { TRAVELPAYOUTS_MARKER: '1', TRAVELPAYOUTS_TOKEN: 't', TRAVELPAYOUTS_TRS: '2' };
  const urls = ['https://example.com/a', 'https://example.com/b'];
  const fetchImpl = async () => ({ ok: true, json: async () => ({ result: { links: [{ code: 'success', url: urls[0], partner_url: 'https://tp.example/a' }, { code: 'error', url: urls[1] }] } }) });
  const seen = [];
  await partnerLinks(urls, { env, fetchImpl, log: () => {}, step: 'tour', onResult: (...a) => seen.push(a) });
  assert.deepEqual(seen, [['tour', 1, 1, { other: { ok: 1, missed: 1 } }]]);
  await partnerLinks(urls.slice(0, 1), { env, fetchImpl, log: () => {}, step: 'tour', onResult: (...a) => seen.push(a) });
  assert.equal(seen.length, 1, 'nothing to convert, nothing reported');
  await partnerLinks(['https://example.com/c'], { env: { ...env, TRAVELPAYOUTS_TRS: '' }, log: () => {}, step: 'flight', onResult: (...a) => seen.push(a) });
  assert.deepEqual(seen[1], ['flight', 0, 1, { other: { ok: 0, missed: 1 } }]);
  await partnerLinks(['https://example.com/d'], { env, fetchImpl, log: () => {}, step: 'tour', onResult: () => { throw new Error('boom'); } });
  _forget();
  const row = () => healthRows().find(([k]) => k === 'Partner links this week')[1];
  notePartnerLinks('tour', 1, 1);
  assert.match(row(), /^⚠ look at this: .*tour 1 of 2 not converted/);
  // Only successes for a step: it is listed as made and never as stayed plain
  notePartnerLinks('ground', 2, 0);
  assert.match(row(), /ground 2 made/);
  assert.doesNotMatch(row(), /ground \d+ of/);
  assert.match(healthRows().find(([k]) => k === 'Partner links this week')[1], /tour 1 made/);
});

test('a flood of taps from one address stops being counted, and is still sent on', async () => {
  const before = now().start_tap || 0;
  let last;
  for (let i = 0; i < 30; i++) last = await fetch(`${srv.base}/go/start`, { redirect: 'manual', headers: { 'sec-fetch-user': '?1', 'user-agent': 'Mozilla/5.0' } });
  assert.equal(last.status, 302);
  assert.ok((now().start_tap || 0) - before <= 20, 'at most 20 a minute from one address');
});

test('the first sentence typed for a newcomer names no place, date or airport', () => {
  assert.equal(decodeURIComponent(startChatUrl().split('?q=')[1]), START_PROMPT);
  assert.doesNotMatch(START_PROMPT, /\d|Frankfurt|March|Japan/);
  assert.match(START_PROMPT, /Got a Plan/);
});

test('deleting a person\'s data clears what the connection was counted for', () => {
  const who = store.makeIdentity('device-hash-for-delete-test');
  assert.equal(store.markFirst(who.id, 'first_trip'), true);
  store.deleteOwner(store.ownerOf(who));
  const db = new DatabaseSync(join(store.dataDir(), 'pinroute.db'));
  assert.equal(db.prepare('SELECT firsts FROM identities WHERE id = ?').get(who.id).firsts, '');
  db.close();
  assert.equal(store.markFirst(who.id, 'first_trip'), true, 'nothing is remembered, so it would count again');
});

test('a database from before these counts gets the column, and its connections keep working', () => {
  const dir = mkdtempSync(join(tmpdir(), 'pinroute-old-'));
  const old = new DatabaseSync(join(dir, 'pinroute.db'));
  old.exec("CREATE TABLE identities (id TEXT PRIMARY KEY, account TEXT, device TEXT, created TEXT NOT NULL, seen TEXT NOT NULL); INSERT INTO identities VALUES ('anon_old', NULL, 'd', '2026-11-01T00:00:00Z', '2026-11-01T00:00:00Z');");
  old.close();
  const out = spawnSync(process.execPath, ['--disable-warning=ExperimentalWarning', '--input-type=module', '-e',
    "import * as store from './src/store.mjs'; console.log(JSON.stringify([store.markFirst('anon_old', 'first_trip'), store.markFirst('anon_old', 'first_trip'), store.getIdentity('anon_old').id]));"],
  { cwd: new URL('..', import.meta.url).pathname, env: { ...process.env, DATA_DIR: dir }, encoding: 'utf8' });
  assert.deepEqual(JSON.parse(out.stdout.trim().split('\n').at(-1)), [true, false, 'anon_old'], out.stderr);
});

test('the people block starts with the week the once-per-connection counts began', () => {
  assert.match(statsPage(), /Counted since the week of \d{4}-\d{2}-\d{2}/);
  const first = store.funnelFirstWeek(['planner_first', 'first_trip']);
  assert.ok(first && (store.funnelTotals(first).connected || 0) <= (store.funnelTotals().connected || 0));
  assert.equal(store.funnelFirstWeek(['no_such_step']), null);
});

test('brandOf names the brand from a link\'s host', async () => {
  const { brandOf } = await import('../src/providers/travelpayouts.mjs');
  assert.equal(brandOf('https://www.klook.com/en-US/search?q=x'), 'Klook');
  assert.equal(brandOf('https://www.getyourguide.com/s/?q=x'), 'GetYourGuide');
  assert.equal(brandOf('https://www.trip.com/flights/x'), 'Trip.com');
  assert.equal(brandOf('https://example.com/'), 'other');
  assert.equal(brandOf('not a link'), 'other');
});

test('the Health line names the brands that missed; old three-argument reports still work; brand counters stay off the weekly table', () => {
  const row = () => healthRows().find(([k]) => k === 'Partner links this week')[1];
  notePartnerLinks('hotel', 2, 3, { Expedia: { ok: 2, missed: 1 }, 'Hotels.com': { ok: 0, missed: 2 } });
  assert.match(row(), /hotel 3 of 5 not converted \(Expedia 1 of 3, Hotels\.com 2 of 2\)/);
  notePartnerLinks('esim', 4, 0, { Airalo: { ok: 4, missed: 0 } });
  assert.match(row(), /esim 4 made/);
  assert.doesNotMatch(row(), /esim \d+ of/);
  notePartnerLinks('flight', 1, 1);
  assert.match(row(), /flight 1 of 2 not converted(;|$)/);
  assert.doesNotMatch(statsPage(), /x_plb|x_ph/);
});

test('the Health line for place photos', async () => {
  const { notePhoto } = await import('../src/stats.mjs');
  const row = () => healthRows().find(([k]) => k === 'Place photos this week')[1];
  const before = row();
  for (let i = 0; i < 3; i++) notePhoto('found', 'stop');
  notePhoto('none', 'stop');
  notePhoto('found', 'place'); notePhoto('none', 'place');
  notePhoto('none', 'whatever');
  notePhoto('busy', 'todo');
  assert.ok(before === 'none looked up this week' || /^OK|^\u26A0/.test(before));
  assert.match(row(), /look-ups found a photo \(stops 3 of 4, map places 1 of 2, other 0 of 1\); 1 answered busy/);
  assert.doesNotMatch(row(), /things to do/);
  for (let i = 0; i < 30; i++) notePhoto('busy', 'stop');
  assert.match(row(), /^\u26A0 look at this: /);
  assert.doesNotMatch(statsPage(), /x_ph_/);
});

test('a connection that comes back in a later week is counted once as came back', () => {
  const who = store.getIdentity(store.makeIdentity().id), b = now().came_back || 0;
  noteReturn(who);
  assert.equal(now().came_back || 0, b, 'same week: nothing counted');
  noteReturn(null); noteReturn({ id: who.id });
  assert.equal(now().came_back || 0, b, 'no created date: nothing counted');
  const later = Date.parse(who.created) + 8 * 864e5;
  noteReturn(who, later);
  assert.equal(now().came_back || 0, b + 1);
  noteReturn(who, later + 864e5);
  assert.equal(now().came_back || 0, b + 1, 'only once per connection');
});

test('the stats page shows the came-back row', () => {
  assert.match(statsPage(4, { env: { ...process.env } }), /<td>Came back in a later week<\/td>/);
});
