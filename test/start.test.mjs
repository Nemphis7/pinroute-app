// The server started the way the host starts it (its own process, the whole start-up block), answered once, then told to stop
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

test('the server starts as its own process, answers with its database open, and stops cleanly on SIGTERM', { timeout: 30000 }, async (t) => {
  const child = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', new URL('../src/server.mjs', import.meta.url).pathname], { env: { ...process.env, PORT: '0', HOST: '127.0.0.1', DATA_DIR: mkdtempSync(join(tmpdir(), 'pinroute-')), FLIGHT_PROVIDER: 'demo', AUTH_ISSUER: '', RESTORE_FROM: '' } });   // set, so a .env in this folder cannot switch them on
  t.after(() => child.kill('SIGKILL'));   // also when the time is up: a server left running would keep the whole run waiting
  let log = ''; for (const s of [child.stdout, child.stderr]) s.on('data', (d) => { log += d; });
  const ended = new Promise((r) => child.on('exit', (code, signal) => r({ code, signal })));
  const late = Date.now() + 20000;
  while (!/ on (http:\S+)/.test(log)) { assert.ok(child.exitCode === null && !child.signalCode && Date.now() < late, `the server did not start: ${log}`); await new Promise((r) => setTimeout(r, 50)); }
  const base = / on (http:\S+)\/mcp/.exec(log)[1];
  assert.match(await (await fetch(`${base}/status`)).text(), /is running/);
  const r = await fetch(`${base}/mcp`, { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'list_trips', arguments: {} } }) });
  assert.match(await r.text(), /"structuredContent":\{"trips":\[\]/, 'the database is open');
  child.kill('SIGTERM');
  assert.deepEqual(await ended, { code: 0, signal: null });
  assert.match(log, /SIGTERM: finishing/);
});
