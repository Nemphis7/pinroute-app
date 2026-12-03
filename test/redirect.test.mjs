// Sign-in codes go only to the AI apps' own return addresses (src/oauth.mjs): nobody can register a link that sends a
// traveller's code to a stranger, and an address can be added with OAUTH_REDIRECT_ALLOW.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer } from './helpers.mjs';
import { redirectAllowed } from '../src/oauth.mjs';
import * as store from '../src/store.mjs';

const PUBLIC = 'https://pinroute.test';
let srv, wide;
before(async () => {
  const env = { AUTH_ISSUER: 'http://127.0.0.1:9', PUBLIC_URL: PUBLIC, WORKOS_API_KEY: 'sk_test_key', WORKOS_CLIENT_ID: 'client_test', WORKOS_API_URL: 'http://127.0.0.1:9' };
  srv = await startServer(null, env);
  wide = await startServer(null, { ...env, OAUTH_REDIRECT_ALLOW: 'https://other.example/cb, https://apps.example/oauth/*' });
});
after(() => { srv?.server.close(); wide?.server.close(); });

const register = (base, uris) => fetch(`${base}/register`, { method: 'POST', headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ client_name: 'App', redirect_uris: uris, token_endpoint_auth_method: 'none', grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'] }) });

test('the AI apps\' own return addresses are allowed', () => {
  for (const u of ['https://claude.ai/api/mcp/auth_callback', 'https://claude.com/api/mcp/auth_callback', 'https://chatgpt.com/connector_platform_oauth_redirect',
    'https://chatgpt.com/connector/oauth/abc123_X-y', 'http://localhost:53682/callback', 'http://127.0.0.1:8080/callback', 'http://localhost/callback']) assert.equal(redirectAllowed(u), true, u);
});
test('anything else is not, including look-alikes', () => {
  for (const u of ['https://evil.example/cb', 'https://claude.ai.evil.example/api/mcp/auth_callback', 'https://evil.example/https://claude.ai/api/mcp/auth_callback',
    'https://claude.ai/api/mcp/auth_callback?x=1', 'http://claude.ai/api/mcp/auth_callback', 'https://claude.ai:8443/api/mcp/auth_callback', 'https://user@claude.ai/api/mcp/auth_callback',
    'https://chatgpt.com/other', 'http://localhost.evil.example/cb', 'javascript:alert(1)', 'not a url', '', 'https://claude.ai\\@evil.example/api/mcp/auth_callback', 'https://claude.ai./api/mcp/auth_callback',
    'http://localhost@evil.example/', 'http://[::ffff:127.0.0.1]/cb', 'cursor://anysphere.cursor-mcp/oauth/callback', 'https://chatgpt.com/connector/oauth/../x']) assert.equal(redirectAllowed(u), false, u);
});
test('OAUTH_REDIRECT_ALLOW adds exact and prefix addresses, only over https for a prefix', () => {
  const extra = ['https://other.example/cb', 'https://apps.example/oauth/*', 'http://insecure.example/*'];
  assert.equal(redirectAllowed('https://other.example/cb', extra), true);
  assert.equal(redirectAllowed('https://other.example/cb2', extra), false);
  assert.equal(redirectAllowed('https://apps.example/oauth/x/y', extra), true);
  assert.equal(redirectAllowed('http://insecure.example/a', extra), false);
  // a prefix stops at a path slash: it can't match a longer host name
  assert.equal(redirectAllowed('https://apps.example.evil.com/x', ['https://apps.example*']), false);
  assert.equal(redirectAllowed('https://apps.example/x', ['https://apps.example*']), true);   // the same host
  assert.equal(redirectAllowed('https://other.example/', ['https://other.example']), true);
});
test('registering a client with a stranger\'s address is refused, with Claude\'s it works', async () => {
  const bad = await register(srv.base, ['https://evil.example/cb']);
  assert.equal(bad.status, 400);
  assert.equal((await bad.json()).error, 'invalid_client_metadata');
  assert.equal((await register(srv.base, [])).status, 400);
  // A list with both keeps only what is allowed
  const mixed = await register(srv.base, ['https://claude.ai/api/mcp/auth_callback', 'https://evil.example/cb']);
  assert.equal(mixed.status, 201);
  assert.deepEqual((await mixed.json()).redirect_uris, ['https://claude.ai/api/mcp/auth_callback']);
  assert.equal((await register(srv.base, ['https://claude.ai/api/mcp/auth_callback'])).status, 201);
  assert.equal((await register(wide.base, ['https://other.example/cb'])).status, 201);
});
test('a client registered earlier with a stranger\'s address no longer signs anyone in', async () => {
  store.putClient({ client_id: 'old-client', redirect_uris: ['https://evil.example/cb'], token_endpoint_auth_method: 'none', grant_types: ['authorization_code'], response_types: ['code'] });
  const q = new URLSearchParams({ response_type: 'code', client_id: 'old-client', redirect_uri: 'https://evil.example/cb', code_challenge: 'x'.repeat(43), code_challenge_method: 'S256', state: 's', resource: `${PUBLIC}/mcp` });
  const r = await fetch(`${srv.base}/authorize?${q}`, { redirect: 'manual' });
  assert.equal(r.status, 400);
  assert.equal(r.headers.get('location'), null);
});

const authorizeUrl = (base, client, redirect) => `${base}/authorize?${new URLSearchParams({ response_type: 'code', client_id: client, redirect_uri: redirect, code_challenge: 'x'.repeat(43), code_challenge_method: 'S256', state: 's', resource: `${PUBLIC}/mcp` })}`;
test('an allowed client cannot ask for a different return address than it registered', async () => {
  const id = (await (await register(srv.base, ['https://claude.ai/api/mcp/auth_callback'])).json()).client_id;
  const r = await fetch(authorizeUrl(srv.base, id, 'https://evil.example/cb'), { redirect: 'manual' });
  assert.equal(r.status, 400);
  assert.equal(r.headers.get('location'), null);
});
test('Claude Code on a changing loopback port still connects', async () => {
  const id = (await (await register(srv.base, ['http://127.0.0.1:50111/callback'])).json()).client_id;
  const r = await fetch(authorizeUrl(srv.base, id, 'http://127.0.0.1:50999/callback'), { redirect: 'manual' });
  assert.equal(r.status, 302);
  assert.match(r.headers.get('location'), /^http:\/\/127\.0\.0\.1:50999\/callback\?code=prc_/);
});
test('a client that only had a stranger\'s address cannot get tokens either', async () => {
  const r = await fetch(`${srv.base}/token`, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'refresh_token', refresh_token: 'prr_x', client_id: 'old-client' }) });
  assert.ok(r.status >= 400 && r.status < 500);
});
