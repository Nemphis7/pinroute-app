// The server started the way the host starts it (its own process, the whole start-up block), answered once, then told to stop
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

test('the server starts as its own process, answers with its database open, and stops cleanly on SIGTERM', { timeout: 30000 }, async () => {
  const child = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', new URL('../src/server.mjs', import.meta.url).pathname], { env: { ...process.env, PORT: '0', HOST: '127.0.0.1', DATA_DIR: mkdtempSync(join(tmpdir(), 'pinroute-')), FLIGHT_PROVIDER: 'demo' } });
  let log = ''; for (const s of [child.stdout, child.stderr]) s.on('data', (d) => { log += d; });
  const ended = new Promise((r) => child.on('exit', (code, signal) => r({ code, signal })));
  try {
    while (!/ on (http:\S+)/.test(log)) { assert.equal(child.exitCode, null, log); await new Promise((r) => setTimeout(r, 50)); }
    const base = / on (http:\S+)\/mcp/.exec(log)[1];
    assert.match(await (await fetch(`${base}/status`)).text(), /is running/);
    child.kill('SIGTERM');
    assert.deepEqual(await ended, { code: 0, signal: null });
    assert.match(log, /SIGTERM: finishing/);
  } finally { child.kill('SIGKILL'); }
});
