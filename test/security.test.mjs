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

// ---- One request is one message: an array is read only when short, and every message in it counts
const batch = (url, messages, token) => fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', ...(token && { Authorization: `Bearer ${token}` }) }, body: JSON.stringify(messages) });
const call = (id, method, params = {}) => ({ jsonrpc: '2.0', id, method, params });

test('a JSON-RPC array of more than four messages is refused, whatever it asks for', async () => {
  const s = await startServer(); servers.push(s);
  const r = await batch(s.url, Array.from({ length: 5 }, (_, i) => call(i + 1, 'resources/read', { uri: 'ui://pinroute/planner' })));
  assert.equal(r.status, 400);
  const body = await r.text();
  assert.match(body, /at most 4 messages in one request/);
  assert.ok(body.length < 500, 'no planner page in the answer');
  // A short array is still answered, for older clients
  const ok = await batch(s.url, [call(1, 'tools/list'), call(2, 'tools/list')]);
  assert.equal(ok.status, 200);
  assert.equal((await ok.text()).match(/"id":\s*[12]\b/g)?.length, 2);
});

test('each message of an array counts towards the limit of its address', async () => {
  const s = await startServer(null, { RATE_LIMIT_ADDRESS_PER_MINUTE: '5' }); servers.push(s);
  assert.equal((await batch(s.url, [call(1, 'tools/list'), call(2, 'tools/list'), call(3, 'tools/list')])).status, 200);   // 3 of 5
  assert.equal((await rpc(s.url, 'tools/list')).status, 200);                                                             // 4 of 5
  const r = await batch(s.url, [call(1, 'tools/list'), call(2, 'tools/list')]);                                           // 6 of 5
  assert.equal(r.status, 429);
  assert.ok(Number(r.headers.get('retry-after')) >= 1);
});

test('an array far too long is refused as one request too many, and does not use up its address\'s minute', async () => {
  const s = await startServer(null, { RATE_LIMIT_ADDRESS_PER_MINUTE: '20' }); servers.push(s);
  const r = await batch(s.url, Array.from({ length: 4000 }, (_, i) => i));          // 8 KB of numbers
  assert.equal(r.status, 400);
  assert.match(await r.text(), /at most 4 messages/);
  for (let i = 0; i < 3; i++) assert.equal((await rpc(s.url, 'tools/list')).status, 200, 'others behind the same address still get through');
});

test('an answer to a request that cannot be read names no file of the server and keeps the security headers', async () => {
  const s = await startServer(); servers.push(s);
  const post = (body) => fetch(s.url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body });
  const broken = await post('{"a":');
  assert.equal(broken.status, 400);
  assert.equal(broken.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(broken.headers.get('x-frame-options'), 'DENY');
  assert.match(broken.headers.get('content-security-policy'), /default-src 'none'.*frame-ancestors 'none'/);
  assert.equal(broken.headers.get('referrer-policy'), 'no-referrer');
  assert.deepEqual(JSON.parse(await broken.text()), { jsonrpc: '2.0', error: { code: -32700, message: 'Got a Plan could not read this request: it is not valid JSON.' }, id: null });
  const big = await post(JSON.stringify({ x: 'y'.repeat(200_000) }));
  assert.equal(big.status, 413);
  assert.match(await big.text(), /too large for Got a Plan/);
  // An address that cannot be decoded goes to Express's own last answer: the status in words, no stack
  for (const path of ['/plan/%E0%A4%A', '/trip/%E0%A4%A']) {
    const r = await fetch(`${s.base}${path}`), text = await r.text();
    assert.equal(r.status, 400, path);
    assert.doesNotMatch(text, /node_modules|\.m?js:\d+|\bat /, path);
  }
});
