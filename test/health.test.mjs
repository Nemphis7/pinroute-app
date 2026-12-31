// The Health block of the private stats page: counted as things happen or read from disk when the page is opened.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdirSync, writeFileSync, rmSync, utimesSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { startServer } from './helpers.mjs';
import * as store from '../src/store.mjs';
import { weekOf, countHealth, statsPage, STEPS, ORIGINAL } from '../src/stats.mjs';
import { lastBackup } from '../src/backup.mjs';
import { makeProvider } from '../src/oauth.mjs';

const TOKEN = 'a-long-random-test-token-456';
let srv;
before(async () => { srv = await startServer((app) => { app.get('/__boom', (q, r) => r.status(500).send('x')); app.get('/__gone', (q, r) => r.status(404).send('x')); }, { STATS_TOKEN: TOKEN }); });
after(() => srv.server.close());
const week = () => store.funnelWeeks(4).find((r) => r.week === weekOf())?.counts || {};
const backups = () => join(store.dataDir(), 'backups');
const health = (html) => html.slice(html.indexOf('<h2>Health</h2>'), html.indexOf('Counts per week'));

test('the page shows every health item and the closing sentence', async () => {
  const html = await (await fetch(`${srv.base}/stats/${TOKEN}`)).text();
  const h = health(html);
  for (const k of ['Last backup', 'Second copy', 'Disk', 'Server errors this week', 'New connections today', 'Running']) assert.ok(h.includes(k), k);
  assert.ok(h.includes('Read when this page is opened. It cannot tell you about an outage while nobody is looking.'));
  assert.ok(html.indexOf('<h2>Health</h2>') < html.indexOf('<table>'), 'above the weekly table');
});

test('a 500 is counted and a 404 is not', async () => {
  const before = week().x_error || 0;
  await fetch(`${srv.base}/__gone`);
  assert.equal((week().x_error || 0) - before, 0);
  await fetch(`${srv.base}/__boom`);
  assert.equal((week().x_error || 0) - before, 1);
  assert.match(health(await (await fetch(`${srv.base}/stats/${TOKEN}`)).text()), /look at the Railway log/);
});

test('a picture Wikimedia is too busy to hand out is not counted as a server error', async (t) => {
  const wikimedia = createServer((q, r) => r.writeHead(429).end()); await new Promise((r) => wikimedia.listen(0, '127.0.0.1', r));
  const at = `http://127.0.0.1:${wikimedia.address().port}/`, own = await startServer(null, { PLACE_PHOTOS: 'on', WIKIMEDIA_IMAGE_URLS: at });
  t.after(() => { own.server.close(); wikimedia.close(); });
  store.putShared('photo|0123456789abcdef', { u: `${at}500px-x.jpg`, s: `${at}120px-x.jpg`, by: 'Ana Example', lic: 'CC BY-SA 4.0', src: 'https://commons.wikimedia.org/wiki/File:X.jpg' });
  const before = week().x_error || 0;
  for (let i = 0; i < 3; i++) assert.equal((await fetch(`${own.base}/places/wk-0123456789abcdef.jpg`)).status, 503);
  await fetch(`${srv.base}/__boom`);
  assert.equal((week().x_error || 0) - before, 1, 'only the real one');
});

// It said "is running" while every traveller got an error
test('the status page says whether the database opens and saves, and asks it at most every ten seconds', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
  const own = await startServer(), db = new DatabaseSync(join(store.dataDir(), 'pinroute.db'));   // a second connection, to break things under the server
  t.after(() => { own.server.close(); db.exec('DROP TRIGGER IF EXISTS full'); db.close(); });
  const status = async (later) => { t.mock.timers.tick(later * 1000); const r = await fetch(`${own.base}/status`); return [r.status, (await r.text()).split('\n')[1]]; };
  assert.deepEqual(await status(0), [200, 'Database: was not there (a new, empty one was made).'], 'this test began with an empty folder');
  store.putTrip('ana', { id: 'trp_status', name: 'Rome', start: '2030-05-01', adults: 2, stops: [] }); t.after(() => store.deleteTrip('ana', 'trp_status'));
  assert.deepEqual(await status(11), [200, 'Database: ok.'], 'with the first trip saved');
  db.exec("CREATE TRIGGER full BEFORE INSERT ON meta BEGIN SELECT RAISE(FAIL, 'database or disk is full'); END");
  assert.deepEqual(await status(9), [200, 'Database: ok.'], 'the last answer is good for ten seconds');
  assert.deepEqual(await status(2), [200, 'Database: cannot save (database or disk is full).'], 'people can still read, so it is no outage');
  db.exec('DROP TRIGGER full; ALTER TABLE trips RENAME TO away');
  try { assert.deepEqual(await status(11), [503, 'Database: cannot be opened (no such table: trips).']); } finally { db.exec('ALTER TABLE away RENAME TO trips'); }
  assert.deepEqual(await status(11), [200, 'Database: ok.']);
  t.mock.timers.setTime(Date.now() - 3600_000);                                        // a clock set back must not keep the old answer for an hour
  db.exec("CREATE TRIGGER full BEFORE INSERT ON meta BEGIN SELECT RAISE(FAIL, 'database or disk is full'); END");
  assert.match((await status(0))[1], /cannot save/);
});

test('a refused connection is counted as turned away', async () => {
  const cfg = { resource: 'http://x/mcp', keepDays: 60, newPerAddressHour: 1, newPerDay: 2000, secure: false };
  const p = makeProvider(cfg), client = { client_id: 'c' };
  const res = () => { const r = { req: { headers: {}, ip: '9.9.9.9' }, cookie() {}, redirect() {} }; return r; };
  const before = week().x_turned_away || 0;
  const ask = { redirectUri: 'http://localhost/cb', scopes: [], codeChallenge: 'c'.repeat(43) };
  await p.authorize(client, ask, res());
  await assert.rejects(p.authorize(client, ask, res()), /Too many new Got a Plan connections/);
  assert.equal((week().x_turned_away || 0) - before, 1);
});

test('x_ counters are never columns or in the Totals line', async () => {
  countHealth('x_error'); countHealth('x_turned_away');
  const html = statsPage();
  assert.ok(!/x_error|x_turned_away/.test(html));
  const totals = html.slice(html.indexOf('Totals:'));
  // The weekly table keeps only the nine original steps; the once-per-person steps have their own block
  const original = ORIGINAL;
  assert.ok(original.every((k) => totals.includes(STEPS[k])));
  const weekly = html.slice(html.indexOf('<tr><th>Week of</th>'), html.indexOf('</tr>', html.indexOf('<tr><th>Week of</th>')));
  assert.equal((weekly.match(/<th>/g) || []).length, original.length + 1);
});

test('no backup folder renders "no backup yet" and does not throw', () => {
  rmSync(backups(), { recursive: true, force: true });
  assert.equal(lastBackup(backups()), null);
  assert.match(health(statsPage()), /no backup yet/);
});

test('an old backup is flagged, a fresh one is not', () => {
  mkdirSync(backups(), { recursive: true });
  writeFileSync(join(backups(), 'pinroute-2020-01-01.db'), 'x'.repeat(2048));
  assert.deepEqual(lastBackup(backups()), { day: '2020-01-01', bytes: 2048 });
  assert.match(health(statsPage()), /look at this: 2020-01-01, 2\.0 kB \(older than yesterday\)/);
  const today = new Date().toISOString().slice(0, 10);
  writeFileSync(join(backups(), `pinroute-${today}.db`), 'x');
  assert.match(health(statsPage()), /OK: \d{4}-\d{2}-\d{2}, 0\.0 kB/);
  assert.match(health(statsPage(12, { env: { BACKUP_DAYS: '0' } })), /Backups are off/);
});

test('the second copy shows its last outcome, and a failure is flagged', () => {
  const env = { BACKUP_S3_ENDPOINT: 'https://s3.example.com', BACKUP_S3_BUCKET: 'b', BACKUP_S3_ACCESS_KEY_ID: 'a', BACKUP_S3_SECRET_ACCESS_KEY: 's' };
  assert.match(health(statsPage(12, { env })), /no upload yet/);
  store.setMeta('offsite', `${new Date().toISOString().slice(0, 10)}|saved`);
  assert.match(health(statsPage(12, { env })), /OK: switched on; last attempt \d{4}-\d{2}-\d{2}: saved/);
  store.setMeta('offsite', `${new Date().toISOString().slice(0, 10)}|failed`);
  assert.match(health(statsPage(12, { env })), /look at this: switched on; last attempt \S+: failed/);
});

test('the health block holds no account id, and its cap and build follow the environment', () => {
  const who = store.makeIdentity('devhash-health');
  const h = health(statsPage());
  assert.ok(!h.includes(who.id));
  assert.match(health(statsPage(12, { env: { ANONYMOUS_PER_DAY: '1' } })), /look at this: \d+ of 1 a day/);
  assert.match(health(statsPage(12, { env: { RAILWAY_GIT_COMMIT_SHA: 'abcdef0123456' } })), /build abcdef0/);
});
