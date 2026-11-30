// Pre-launch hardening: only web links are kept, every answer carries security headers, and floods get 429.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, connect, rpc } from './helpers.mjs';
import { isWebLink } from '../src/links.mjs';
import { makeLimiter } from '../src/ratelimit.mjs';

const servers = [];
after(() => servers.forEach((s) => s.server.close()));

test('only plain http and https links count as links', () => {
  for (const ok of ['https://www.getyourguide.com/x?a=1', 'http://example.com']) assert.ok(isWebLink(ok), ok);
  for (const bad of ['javascript:alert(1)', 'data:text/html,<b>x', 'file:///etc/passwd', 'https://a.com/x\r\nATTENDEE:evil', 'https://a.com/ x', 'ftp://a.com', '', null])
    assert.ok(!isWebLink(bad), String(bad));
});

test('a pick with a javascript: or broken-line link is refused', async () => {
  const s = await startServer(); servers.push(s);
  const client = await connect(s.url);
  for (const source_url of ['javascript:alert(document.domain)', 'https://a.com/\r\nURL:https://evil.test']) {
    const r = await client.callTool({ name: 'save_local_picks', arguments: { place: 'Krabi', picks: [{ name: 'Bad', kind: 'food', why: 'x', source_url }] } });
    assert.ok(r.isError, source_url);
  }
  const ok = await client.callTool({ name: 'save_local_picks', arguments: { place: 'Krabi', picks: [{ name: 'Good', kind: 'food', why: 'x', source_url: 'https://example.com/post' }] } });
  assert.ok(!ok.isError);
  await client.close();
});

test('pages and the MCP address answer with security headers and no X-Powered-By', async () => {
  const s = await startServer(); servers.push(s);
  for (const path of ['/', '/help', '/privacy', '/icon.svg']) {
    const r = await fetch(`${s.base}${path}`);
    assert.equal(r.status, 200, path);
    assert.match(r.headers.get('content-security-policy'), /frame-ancestors 'none'/, path);
    assert.equal(r.headers.get('x-content-type-options'), 'nosniff', path);
    assert.equal(r.headers.get('x-frame-options'), 'DENY', path);
    assert.equal(r.headers.get('referrer-policy'), 'no-referrer', path);
    assert.equal(r.headers.get('x-powered-by'), null, path);
  }
  const r = await rpc(s.url, 'tools/list');
  assert.equal(r.headers.get('x-content-type-options'), 'nosniff');
});

test('a flood from one address gets 429 with Retry-After', async () => {
  const s = await startServer(null, { RATE_LIMIT_ADDRESS_PER_MINUTE: '3' }); servers.push(s);
  const statuses = [];
  for (let i = 0; i < 4; i++) statuses.push((await rpc(s.url, 'tools/list')).status);
  assert.deepEqual(statuses.slice(0, 3), [200, 200, 200]);
  assert.equal(statuses[3], 429);
  const r = await rpc(s.url, 'tools/list');
  assert.ok(Number(r.headers.get('retry-after')) >= 1);
});

test('the limiter counts per key and starts again each minute', () => {
  let t = 0;
  const hit = makeLimiter({ limit: 2, windowMs: 60_000, now: () => t });
  assert.equal(hit('a'), 0); assert.equal(hit('a'), 0); assert.equal(hit('b'), 0);
  assert.ok(hit('a') > 0);
  t = 60_000;
  assert.equal(hit('a'), 0);
});

test('MOVE_ACCOUNT moves only when written as <old id>:<new id>', async () => {
  const { moveAccount } = await import('../src/server.mjs');
  const logs = [];
  const log = { log: (m) => logs.push(m), error: (m) => logs.push(m) };
  assert.equal(moveAccount({}, log), null);
  assert.equal(moveAccount({ MOVE_ACCOUNT: 'just-one-id' }, log), null);
  assert.deepEqual(moveAccount({ MOVE_ACCOUNT: 'user_nobody:user_someone' }, log), { trips: 0, picks: 0, drafts: 0, answers: 0 });
  assert.match(logs.at(-1), /Remove MOVE_ACCOUNT/);
});
