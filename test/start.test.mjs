// The server started the way the host starts it (its own process, the whole start-up block), answered once, then told to stop
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { DatabaseSync } from 'node:sqlite';
import { mkdtempSync, existsSync, readFileSync, writeFileSync, copyFileSync, openSync, writeSync, closeSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const folder = () => mkdtempSync(join(tmpdir(), 'pinroute-'));
function startServer(t, DATA_DIR) {
  const child = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', new URL('../src/server.mjs', import.meta.url).pathname], { env: { ...process.env, PORT: '0', HOST: '127.0.0.1', DATA_DIR, FLIGHT_PROVIDER: 'demo', AUTH_ISSUER: '', RESTORE_FROM: '' } });   // set, so a .env in this folder cannot switch them on
  t.after(() => child.kill('SIGKILL'));   // also when the time is up: a server left running would keep the whole run waiting
  const s = { child, log: '' }; for (const p of [child.stdout, child.stderr]) p.on('data', (d) => { s.log += d; });
  s.ended = new Promise((r) => child.on('close', (code, signal) => r({ code, signal })));   // close, not exit: all of the log is in by then
  s.listens = async () => {
    const late = Date.now() + 20000;
    while (!/ on (http:\S+)/.test(s.log)) { assert.ok(child.exitCode === null && !child.signalCode && Date.now() < late, `the server did not start: ${s.log}`); await new Promise((r) => setTimeout(r, 50)); }
    return / on (http:\S+)\/mcp/.exec(s.log)[1];
  };
  return s;
}
const tool = async (base, name, args = {}) => (await fetch(`${base}/mcp`, { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }) })).text();
const soon = new Date(Date.now() + 60 * 864e5).toISOString().slice(0, 10);

// Copies of a healthy database: four trips of Ana's on its first page of trips, more of "local" on the pages after it
const healthy = folder(); process.env.DATA_DIR = healthy;
const store = await import('../src/store.mjs');
for (let i = 0; i < 16; i++) store.putTrip(i < 4 ? 'ana' : store.LOCAL, { id: `trp_${i}`, name: `Trip ${i}`, start: soon, adults: 2, stops: [{ place: 'Rome', nights: 3 }], wishes: 'x'.repeat(900) });
store.closeDb();
function copyOf(change) {
  const dir = folder(), file = join(dir, 'pinroute.db'); copyFileSync(join(healthy, 'pinroute.db'), file);
  const db = new DatabaseSync(file), rootOf = (name) => db.prepare('SELECT rootpage AS n FROM sqlite_master WHERE name = ?').get(name).n, root = rootOf('trips'), all = readFileSync(file), at = (root - 1) * 4096;
  const damage = (page) => { const f = openSync(file, 'r+'); writeSync(f, Buffer.alloc(4096, 0xAB), 0, 4096, (page - 1) * 4096); closeSync(f); };
  // first: the page the root's first entry points to; last: the one new trips go to
  change({ dir, db, damage, root, rootOf, first: all.readUInt32BE(at + all.readUInt16BE(at + 12)), last: all.readUInt32BE(at + 8) });
  db.close();
  return dir;
}

test('the server starts as its own process, answers with its database open, and stops cleanly on SIGTERM', { timeout: 30000 }, async (t) => {
  const dir = folder();
  writeFileSync(join(dir, 'restored-from'), 'pinroute-2026-11-30.db.gz latest');   // left by a restore
  const s = startServer(t, dir), { child, ended } = s, base = await s.listens();
  // A first start and a host that lost its volume look alike: the server runs, and says so until a trip is saved
  assert.ok(s.log.startsWith(`The database was not there: a new, empty one was made in ${dir}\n`), s.log);
  assert.match(await (await fetch(`${base}/status`)).text(), /is running.*\nDatabase: was not there \(a new, empty one was made\)\.\n/);
  assert.match(await tool(base, 'list_trips'), /"structuredContent":\{"trips":\[\]/, 'the database is open');
  assert.equal(readFileSync(join(dir, 'restored-from'), 'utf8'), 'pinroute-2026-11-30.db.gz latest', 'a start without RESTORE_FROM leaves it, so the same never restores twice');
  assert.match(await tool(base, 'create_trip', { name: 'Saved last', start: soon, adults: 2, stops: [{ place: 'Rome', nights: 3, airport: 'FCO' }] }), /Saved last/);
  child.kill('SIGTERM');
  assert.deepEqual(await ended, { code: 0, signal: null });
  assert.match(s.log, /SIGTERM: finishing/);
  // Closed at the end, so pinroute.db copied alone holds everything: the newest changes used to stay in the -wal file
  const copy = join(folder(), 'pinroute.db'); copyFileSync(join(dir, 'pinroute.db'), copy);
  const db = new DatabaseSync(copy); t.after(() => db.close());
  assert.match(db.prepare('SELECT data FROM trips').get().data, /Saved last/);
  const next = startServer(t, dir), again = await next.listens();
  assert.match(await (await fetch(`${again}/status`)).text(), /\nDatabase: ok\.\n/);
  assert.doesNotMatch(next.log, /The database/);
});

// It used to start, say "is running" and answer every traveller with an error, and the deploy counted as good
test('a server that cannot open its database ends with code 1 and says why, before it listens', { timeout: 30000 }, async (t) => {
  const damaged = folder(), noVolume = join(folder(), 'volume');
  writeFileSync(join(damaged, 'pinroute.db'), Buffer.alloc(8192, 7));
  writeFileSync(noVolume, 'a file where the folder should be');
  const noTrips = copyOf(({ damage, root }) => damage(root));   // it opens, and says how many trips there are, but not one can be read
  for (const [dir, why] of [[damaged, /^The database cannot be opened: file is not a database$/m], [join(noVolume, 'data'), /^The database cannot be opened: ENOTDIR/m],
    [noTrips, /^The database cannot be opened: database disk image is malformed$/m]]) {
    const s = startServer(t, dir);
    assert.deepEqual(await s.ended, { code: 1, signal: null }, s.log);
    assert.match(s.log, why);
    assert.doesNotMatch(s.log, / on http:/);
  }
});

// Any error on opening used to end the start, for good: with a full disk nobody could even read what they had planned
test('a database that can be read starts the server, whatever else is wrong with it, and the log and /status say what', { timeout: 60000 }, async (t) => {
  for (const [what, change] of Object.entries({
    'cannot save|database or disk is full': ({ db }) => db.exec("CREATE TRIGGER full BEFORE INSERT ON meta BEGIN SELECT RAISE(FAIL, 'database or disk is full'); END"),
    'works only in part|there is already an index named shared': ({ db }) => db.exec('DROP TABLE shared; CREATE INDEX shared ON trips (created)'),   // a table that cannot be added
    "works only in part|store.json cannot be imported (Cannot read properties of null (reading 'trips'))": ({ dir }) => writeFileSync(join(dir, 'store.json'), 'null'),
    'works only in part|store.json cannot be imported (it is not JSON)': ({ dir }) => writeFileSync(join(dir, 'store.json'), '{"trips": {"a": {"name": "Secret'),
    'works only in part|store.json cannot be imported (read EISDIR)': ({ dir }) => mkdirSync(join(dir, 'store.json')),                                   // everyone can read this: no folder in it
    'works only in part|database disk image is malformed': ({ damage, first }) => damage(first),
    'works only in part|some pages are damaged': ({ damage, last }) => damage(last),
    'works only in part|some pages are damaged|index': ({ damage, rootOf }) => damage(rootOf('trips_by_owner')),
  })) {
    const dir = copyOf(change), old = existsSync(join(dir, 'store.json')), s = startServer(t, dir), base = await s.listens(), [is, why] = what.split('|');
    assert.ok(s.log.startsWith(`The database ${is}: ${why}\n`), s.log);
    const r = await fetch(`${base}/status`);
    assert.deepEqual([r.status, (await r.text()).split('\n')[1]], [200, `Database: ${is} (${why}).`]);
    if (why !== 'some pages are damaged') assert.equal(new Set((await tool(base, 'list_trips')).match(/trp_\d+/g)).size, 12, what);
    assert.equal(existsSync(join(dir, 'store.json')), old, 'what was not imported is not lost');
    s.child.kill('SIGTERM'); await s.ended;
  }
});

test('a start waits for a passing lock on the database, such as the server before it closing, instead of ending', { timeout: 30000 }, async (t) => {
  const dir = folder(), before = new DatabaseSync(join(dir, 'pinroute.db'));
  before.exec('PRAGMA journal_mode = WAL; PRAGMA locking_mode = EXCLUSIVE; CREATE TABLE held (n)');
  const s = startServer(t, dir);
  setTimeout(() => before.close(), 1000);
  await s.listens();
});
