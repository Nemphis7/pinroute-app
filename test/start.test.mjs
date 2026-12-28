// The server started the way the host starts it (its own process, the whole start-up block), answered once, then told to stop
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { DatabaseSync } from 'node:sqlite';
import { mkdtempSync, readFileSync, writeFileSync, copyFileSync } from 'node:fs';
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

test('the server starts as its own process, answers with its database open, and stops cleanly on SIGTERM', { timeout: 30000 }, async (t) => {
  const dir = folder();
  writeFileSync(join(dir, 'restored-from'), 'pinroute-2026-11-30.db.gz latest');   // left by a restore
  const s = startServer(t, dir), { child, ended } = s, base = await s.listens();
  assert.match(await (await fetch(`${base}/status`)).text(), /is running.*\nDatabase: ok\.\n/);
  const tool = async (name, args = {}) => (await fetch(`${base}/mcp`, { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }) })).text();
  assert.match(await tool('list_trips'), /"structuredContent":\{"trips":\[\]/, 'the database is open');
  assert.equal(readFileSync(join(dir, 'restored-from'), 'utf8'), 'pinroute-2026-11-30.db.gz latest', 'a start without RESTORE_FROM leaves it, so the same never restores twice');
  const soon = new Date(Date.now() + 60 * 864e5).toISOString().slice(0, 10);
  assert.match(await tool('create_trip', { name: 'Saved last', start: soon, adults: 2, stops: [{ place: 'Rome', nights: 3, airport: 'FCO' }] }), /Saved last/);
  child.kill('SIGTERM');
  assert.deepEqual(await ended, { code: 0, signal: null });
  assert.match(s.log, /SIGTERM: finishing/);
  // Closed at the end, so pinroute.db copied alone holds everything: the newest changes used to stay in the -wal file
  const copy = join(folder(), 'pinroute.db'); copyFileSync(join(dir, 'pinroute.db'), copy);
  const db = new DatabaseSync(copy); t.after(() => db.close());
  assert.match(db.prepare('SELECT data FROM trips').get().data, /Saved last/);
});

// It used to start, say "is running" and answer every traveller with an error, and the deploy counted as good
test('a server that cannot open its database ends with code 1 and says why, before it listens', { timeout: 30000 }, async (t) => {
  const damaged = folder(), noVolume = join(folder(), 'volume');
  writeFileSync(join(damaged, 'pinroute.db'), Buffer.alloc(8192, 7));
  writeFileSync(noVolume, 'a file where the folder should be');
  for (const [dir, why] of [[damaged, /^The database cannot be opened: file is not a database$/m], [join(noVolume, 'data'), /^The database cannot be opened: ENOTDIR/m]]) {
    const s = startServer(t, dir);
    assert.deepEqual(await s.ended, { code: 1, signal: null }, s.log);
    assert.match(s.log, why);
    assert.doesNotMatch(s.log, / on http:/);
  }
});

test('a start waits for a passing lock on the database, such as the server before it closing, instead of ending', { timeout: 30000 }, async (t) => {
  const dir = folder(), before = new DatabaseSync(join(dir, 'pinroute.db'));
  before.exec('PRAGMA journal_mode = WAL; PRAGMA locking_mode = EXCLUSIVE; CREATE TABLE held (n)');
  const s = startServer(t, dir);
  setTimeout(() => before.close(), 1000);
  await s.listens();
});
