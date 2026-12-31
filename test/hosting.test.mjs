// Hosting defaults on Railway: listens on all interfaces, answers only its public domain, keeps the secret out of
// the status page, and stores trips on the attached volume.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { request } from 'node:http';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, existsSync, readFileSync, writeFileSync, chmodSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRequire } from 'node:module';
import { createApp, defaultHost } from '../src/server.mjs';
import { putTrip } from '../src/store.mjs';

process.env.DATA_DIR = mkdtempSync(join(tmpdir(), 'pinroute-'));   // the status page opens the database: never the one in data/
const RAILWAY = { RAILWAY_PROJECT_ID: 'p1', RAILWAY_PUBLIC_DOMAIN: 'pinroute-test.up.railway.app', MCP_SECRET: 's3cret-path', FLIGHT_PROVIDER: 'demo' };

function call(port, path, host, body) {
  return new Promise((resolve, reject) => {
    const data = body ? JSON.stringify(body) : null;
    const req = request({ host: '127.0.0.1', port, path, method: body ? 'POST' : 'GET',
      headers: { Host: host, ...(data && { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', 'Content-Length': Buffer.byteLength(data) }) } }, (res) => {
      let t = ''; res.on('data', (c) => { t += c; }); res.on('end', () => resolve({ status: res.statusCode, text: t }));
    });
    req.on('error', reject);
    if (data) req.write(data);
    req.end();
  });
}

test('on Railway: all interfaces, its own domain only, secret kept off the status page', async () => {
  assert.equal(defaultHost(RAILWAY), '0.0.0.0');
  assert.equal(defaultHost({}), '127.0.0.1');
  const { app, path } = createApp(RAILWAY);
  assert.equal(path, '/mcp/s3cret-path');
  const srv = await new Promise((r) => { const s = app.listen(0, '127.0.0.1', () => r(s)); });
  const port = srv.address().port;
  try {
    const list = { jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} };
    const ok = await call(port, path, RAILWAY.RAILWAY_PUBLIC_DOMAIN, list);
    assert.equal(ok.status, 200);
    assert.match(ok.text, /open_planner/);
    const other = await call(port, path, 'someone-else.example', list);
    assert.equal(other.status, 403, 'requests for another host name are refused');
    const wrong = await call(port, '/mcp', RAILWAY.RAILWAY_PUBLIC_DOMAIN, list);
    assert.equal(wrong.status, 404, 'without the secret there is nothing to talk to');
    const home = await call(port, '/status', RAILWAY.RAILWAY_PUBLIC_DOMAIN);
    assert.match(home.text, /Flights: Demo data/);
    assert.match(home.text, /https:\/\/pinroute-test\.up\.railway\.app\/mcp\/<your MCP_SECRET>/);
    assert.match(home.text, /Sign-in: off; the address is protected by MCP_SECRET/);
    assert.doesNotMatch(home.text, /s3cret-path/);
  } finally { srv.close(); }
});

test('with PUBLIC_URL: pages on the Railway address and www. redirect, /mcp is still answered there', async () => {
  const env = { ...RAILWAY, MCP_SECRET: '', GOOGLE_CONNECTED_APPS_TOKEN: 'g-token', PUBLIC_URL: 'https://gotaplan.example' };
  const { app } = createApp(env);
  const srv = await new Promise((r) => { const s = app.listen(0, '127.0.0.1', () => r(s)); });
  const port = srv.address().port;
  try {
    for (const host of [RAILWAY.RAILWAY_PUBLIC_DOMAIN, 'www.gotaplan.example', 'WWW.GotaPlan.example']) {
      const r = await new Promise((resolve, reject) => {
        const q = request({ host: '127.0.0.1', port, path: '/help?x=1', method: 'GET', headers: { Host: host } }, (res) => { res.resume(); resolve({ status: res.statusCode, location: res.headers.location }); });
        q.on('error', reject); q.end();
      });
      assert.equal(r.status, 308);
      assert.equal(r.location, 'https://gotaplan.example/help?x=1');
    }
    // Ownership checks must answer on every host with no redirect: Google and OpenAI refuse a redirected file
    const own = await new Promise((resolve, reject) => {
      const q = request({ host: '127.0.0.1', port, path: '/.well-known/google-connected-apps', method: 'GET', headers: { Host: 'www.gotaplan.example' } }, (res) => { res.resume(); resolve({ status: res.statusCode, location: res.headers.location }); });
      q.on('error', reject); q.end();
    });
    assert.deepEqual(own, { status: 200, location: undefined });
    const list = { jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} };
    assert.equal((await call(port, '/mcp', RAILWAY.RAILWAY_PUBLIC_DOMAIN, list)).status, 200, 'an old connector address keeps answering');
    assert.equal((await call(port, '/', 'gotaplan.example')).status, 200);
    const { app: copy } = createApp({ ...env, RAILWAY_ENVIRONMENT_NAME: 'staging' });
    const s2 = await new Promise((r) => { const s = copy.listen(0, '127.0.0.1', () => r(s)); });
    try { assert.equal((await call(s2.address().port, '/', RAILWAY.RAILWAY_PUBLIC_DOMAIN)).status, 200, 'a test copy does not redirect'); } finally { s2.close(); }
  } finally { srv.close(); }
});

// Seen in production in December 2026: with a custom domain attached, RAILWAY_PUBLIC_DOMAIN stopped naming the generated
// address, so that address was in no list and every page on it answered 403 instead of moving on.
test('with a custom domain as RAILWAY_PUBLIC_DOMAIN: pages on the generated Railway address still redirect, nothing else is answered there', async () => {
  const env = { ...RAILWAY, MCP_SECRET: '', RAILWAY_ENVIRONMENT_NAME: 'production', RAILWAY_PUBLIC_DOMAIN: 'gotaplan.example', PUBLIC_URL: 'https://gotaplan.example' };
  const old = 'pinroute-test.up.railway.app';
  const get = (port, path, host, method = 'GET') => new Promise((resolve, reject) => {
    const q = request({ host: '127.0.0.1', port, path, method, headers: { Host: host } }, (res) => { res.resume(); resolve({ status: res.statusCode, location: res.headers.location }); });
    q.on('error', reject); q.end();
  });
  const { app } = createApp(env);
  const srv = await new Promise((r) => { const s = app.listen(0, '127.0.0.1', () => r(s)); });
  const port = srv.address().port;
  try {
    for (const [path, host] of [['/', old], ['/help', old], ['/privacy?x=1', old], ['/help', 'Pinroute-Test.up.railway.app'], ['/help', `${old}:443`]]) {
      assert.deepEqual(await get(port, path, host), { status: 308, location: `https://gotaplan.example${path}` }, `${host}${path}`);
    }
    assert.equal((await get(port, '/help', old, 'HEAD')).status, 308);
    // The redirect is all the generated address gets: no tools, no sign-in files, no pages
    const list = { jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} };
    assert.equal((await call(port, '/mcp', old, list)).status, 403, 'the connector is not answered on an unlisted address');
    assert.equal((await get(port, '/.well-known/oauth-protected-resource/mcp', old)).status, 403);
    assert.equal((await get(port, '/mcp', old)).status, 308, 'opening the connector address in a browser moves on like any page');
    // Hosts that are not Railway's generated kind stay refused, and the public address is served as before
    for (const host of ['evil.example', 'up.railway.app.evil.example', 'gotaplan.example.evil.example']) assert.equal((await get(port, '/help', host)).status, 403, host);
    assert.equal((await get(port, '/help', 'gotaplan.example')).status, 200);
    assert.equal((await call(port, '/mcp', 'gotaplan.example', list)).status, 200);
  } finally { srv.close(); }
  // A test copy forked from production, and a server that is not on Railway, do not redirect such hosts
  for (const other of [{ ...env, RAILWAY_ENVIRONMENT_NAME: 'staging' }, { PUBLIC_URL: 'https://gotaplan.example', HOST: '0.0.0.0', ALLOWED_HOSTS: 'gotaplan.example', FLIGHT_PROVIDER: 'demo' }]) {
    const { app: a2 } = createApp(other);
    const s2 = await new Promise((r) => { const s = a2.listen(0, '127.0.0.1', () => r(s)); });
    try { assert.equal((await get(s2.address().port, '/help', old)).status, 403); } finally { s2.close(); }
  }
});

test('listening on the IPv6 loopback keeps the local host check', async () => {
  const { app } = createApp({ HOST: '::1', FLIGHT_PROVIDER: 'demo' });
  const srv = await new Promise((r) => { const s = app.listen(0, '127.0.0.1', () => r(s)); });
  try {
    assert.equal((await call(srv.address().port, '/help', 'evil.example')).status, 403);
    assert.equal((await call(srv.address().port, '/help', 'localhost')).status, 200);
  } finally { srv.close(); }
});

// The post-deploy check (.github/workflows/deploy-check.yml) greps the status page for "Build <first 7 of the commit>".
test('status page shows the build, and marks a test copy', async () => {
  const env = { ...RAILWAY, RAILWAY_GIT_COMMIT_SHA: 'abc1234def5678', RAILWAY_ENVIRONMENT_NAME: 'staging' };
  const { app } = createApp(env);
  const srv = await new Promise((r) => { const s = app.listen(0, '127.0.0.1', () => r(s)); });
  try {
    const home = await call(srv.address().port, '/status', env.RAILWAY_PUBLIC_DOMAIN);
    assert.match(home.text, /is running\. Build abc1234\./);
    assert.match(home.text, /Environment: staging \(test copy, not live\)/);
  } finally { srv.close(); }
});

// The check reads its own words out of the workflow file, so the two cannot drift apart: on 4 Dec 2026 the build line
// moved from "/" to "/status", the check kept looking at "/" and went red on every good deploy.
test('the post-deploy check looks where the server shows the build, and at pages that exist', async () => {
  const yml = readFileSync(new URL('../.github/workflows/deploy-check.yml', import.meta.url), 'utf8');
  const want = yml.match(/want="([^"]*)\$\{SHA:0:7\}"/)?.[1];
  const waits = [...yml.matchAll(/body=\$\(curl [^\n]*"\$BASE(\/[^"]*)"/g)].map((m) => m[1]);
  const pages = yml.match(/for p in ([^;]+); do/)?.[1].trim().split(/\s+/);
  assert.ok(want, 'the check names the words it waits for');
  assert.equal(waits.length, 1, 'the check waits on one page');
  assert.ok(pages?.length >= 3, 'the check lists public pages');
  assert.match(yml, /^on:\n  deployment_status:\n  workflow_dispatch:\n/m, 'starts on Railway\'s report, never on the push (Wait for CI would wait for it)');
  const env = { ...RAILWAY, RAILWAY_GIT_COMMIT_SHA: 'abc1234def5678' };
  const { app } = createApp(env);
  const srv = await new Promise((r) => { const s = app.listen(0, '127.0.0.1', () => r(s)); });
  try {
    const port = srv.address().port, host = env.RAILWAY_PUBLIC_DOMAIN;
    const live = await call(port, waits[0], host);
    assert.equal(live.status, 200);
    assert.ok(live.text.includes(`${want}abc1234`), `${waits[0]} shows "${want}abc1234"`);
    for (const p of pages) assert.equal((await call(port, p, host)).status, 200, p);
  } finally { srv.close(); }
});

// Railway posts "failure" on every build a newer deploy replaces. Runs the check's own first step with a stand-in
// for the GitHub CLI that answers with the reports posted so far.
test('the post-deploy check tells a replaced build from a failed deploy', () => {
  const yml = readFileSync(new URL('../.github/workflows/deploy-check.yml', import.meta.url), 'utf8');
  const script = yml.match(/id: report\n {8}run: \|\n((?: {10}.*\n)+)/)?.[1].replace(/^ {10}/gm, '');
  assert.ok(script, 'the first step has a script');
  const dir = mkdtempSync(join(tmpdir(), 'deploy-check-'));
  writeFileSync(join(dir, 'gh'), '#!/bin/sh\necho "$FAKE_REPORTS"\n'); chmodSync(join(dir, 'gh'), 0o755);
  const run = (STATE, FAKE_REPORTS = '', DEPLOY_ENV = 'some-project / production') => {
    const out = join(dir, `out-${Math.random()}`); writeFileSync(out, '');
    const r = spawnSync('bash', ['-e', '-c', script], { encoding: 'utf8', env: { PATH: `${dir}:${process.env.PATH}`, STATE, FAKE_REPORTS, DEPLOY_ENV, SHA: 'abc1234def5678', DEPLOYMENT_ID: '1', GITHUB_REPOSITORY: 'o/r', GITHUB_OUTPUT: out } });
    return { code: r.status, live: /live=yes/.test(readFileSync(out, 'utf8')), text: r.stdout };
  };
  assert.deepEqual([run('success').code, run('success').live], [0, true], 'a finished deploy is checked');
  assert.deepEqual([run('in_progress').code, run('in_progress').live], [0, false], 'an unfinished one ends green, unchecked');
  const replaced = run('failure', 'failure success in_progress');
  assert.deepEqual([replaced.code, replaced.live], [0, false], 'a build that was live and got replaced is not a failure');
  const failed = run('failure', 'failure in_progress');
  assert.equal(failed.code, 1, 'a deploy that never went live is');
  assert.match(failed.text, /::error::.*abc1234 failed/);
  assert.equal(run('error', 'error in_progress').code, 1);
  assert.deepEqual([run('success', '', 'some-project / restore-drill').code, run('success', '', 'some-project / restore-drill').live], [0, false], 'a test copy is not checked against the live address');
});

// Seen in a review: with a database that could not be opened, every step of the check passed
test('the post-deploy check goes red when the live server cannot use its database, and counts each tool once', async () => {
  const yml = readFileSync(new URL('../.github/workflows/deploy-check.yml', import.meta.url), 'utf8');
  const script = yml.match(/name: This build is live\n.*\n {8}run: \|\n((?: {10}.*\n)+)/)?.[1].replace(/^ {10}/gm, '');
  assert.ok(script, 'the step has a script');
  const dir = mkdtempSync(join(tmpdir(), 'deploy-check-'));
  writeFileSync(join(dir, 'curl'), '#!/bin/sh\necho "$FAKE_STATUS"\n'); chmodSync(join(dir, 'curl'), 0o755);
  const run = (FAKE_STATUS) => {
    const r = spawnSync('bash', ['-e', '-c', script], { encoding: 'utf8', env: { PATH: `${dir}:${process.env.PATH}`, BASE: 'https://x', SHA: 'abc1234def5678', FAKE_STATUS } });
    return { code: r.status, text: r.stdout };
  };
  putTrip('ana', { id: 'trp_1', name: 'Rome', start: '2030-05-01', adults: 2, stops: [] });   // an empty database that was only just made is not healthy
  const { app } = createApp({ ...RAILWAY, RAILWAY_GIT_COMMIT_SHA: 'abc1234def5678' });
  const srv = await new Promise((r) => { const s = app.listen(0, '127.0.0.1', () => r(s)); });
  const { text } = await call(srv.address().port, '/status', RAILWAY.RAILWAY_PUBLIC_DOMAIN).finally(() => srv.close());
  assert.equal(run(text).code, 0, 'green on what a healthy server says');
  for (const wrong of ['cannot save (database or disk is full)', 'works only in part (store.json cannot be imported)', 'was not there (a new, empty one was made)']) {
    const r = run(text.replace('Database: ok.', `Database: ${wrong}.`));
    assert.equal(r.code, 1);
    assert.ok(r.text.includes(`/status says Database: ${wrong}.`), r.text);
  }
  const one = yml.match(/sed -n '([^']+)' \| jq/)[1];
  for (const answer of ['event: message\ndata: {"id":2}\n\n', '{"id":2}\n']) assert.equal(spawnSync('sed', ['-n', one], { input: answer, encoding: 'utf8' }).stdout, '{"id":2}\n');
});

test('trips go to the attached volume', () => {
  const vol = mkdtempSync(join(tmpdir(), 'vol-'));
  const store = new URL('../src/store.mjs', import.meta.url).href;
  const env = { ...process.env, RAILWAY_VOLUME_MOUNT_PATH: vol };
  delete env.DATA_DIR;
  execFileSync(process.execPath, ['--disable-warning=ExperimentalWarning', '--input-type=module', '-e', `const s = await import(${JSON.stringify(store)}); s.putTrip(s.LOCAL, { id: 'trp_x', name: 'x', start: '2026-12-01', adults: 1, stops: [] });`], { env });
  assert.ok(existsSync(join(vol, 'pinroute.db')));
});

// HOST had its explanation behind the value, and taking the # off gave the server an address with a comment in it
test('a line of .env.example works as it stands once its # is taken off: no comment behind the value', () => {
  const settings = readFileSync(new URL('../.env.example', import.meta.url), 'utf8').split('\n').filter((l) => /^(# ?)?[A-Z0-9_]+=/.test(l));
  assert.ok(settings.length > 20);
  assert.deepEqual(settings.filter((l) => /\s#/.test(l)), []);
});

// The planner tests skip themselves where Playwright is missing, so that the rest can run anywhere: on GitHub that
// would be a green check with a fifth of the tests left out
test('on GitHub the planner tests have their browser package', { skip: !process.env.CI && 'only on GitHub' }, () => {
  assert.ok(createRequire(import.meta.url)('playwright').chromium);
});
