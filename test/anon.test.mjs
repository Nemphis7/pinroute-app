// Planning before signing up, as Claude meets it: Got a Plan is its own sign-in service, connecting needs no sign-in
// screen, each connection gets its own anonymous identity with its own trips, and an emailed code (a stand-in for
// WorkOS Magic Auth) saves what was planned to the account of that email, the same account a WorkOS token names.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, request as httpRequest } from 'node:http';
import { createHash, randomBytes } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { join } from 'node:path';
import { generateKeyPair, exportJWK, SignJWT } from 'jose';
import { startServer, connect, rpc, THAILAND_TRIP } from './helpers.mjs';
import * as store from '../src/store.mjs';
import { signInFirst } from '../src/auth.mjs';

const PUBLIC = 'https://pinroute.test';
const RESOURCE = `${PUBLIC}/mcp`;
const CALLBACK = 'https://claude.ai/api/mcp/auth_callback';
let issuer, idp, workos, srv, keys;
const sent = [];                                   // codes the stand-in WorkOS "emailed"
const users = new Map([['ana@example.com', 'user_ana']]);

before(async () => {
  keys = await generateKeyPair('RS256');
  const jwk = { ...(await exportJWK(keys.publicKey)), kid: 'k1', alg: 'RS256', use: 'sig' };
  idp = createServer((req, res) => {
    const send = (o) => res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(o));
    if (req.url === '/.well-known/oauth-authorization-server') return send({ issuer, jwks_uri: `${issuer}/jwks` });
    if (req.url === '/jwks') return send({ keys: [jwk] });
    res.writeHead(404).end();
  });
  await new Promise((r) => idp.listen(0, '127.0.0.1', r));
  issuer = `http://127.0.0.1:${idp.address().port}`;
  workos = createServer((req, res) => {
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', () => {
      const b = JSON.parse(body || '{}');
      const send = (status, o) => res.writeHead(status, { 'Content-Type': 'application/json' }).end(JSON.stringify(o));
      if (req.headers.authorization !== 'Bearer sk_test_key') return send(401, { message: 'Unauthorized' });
      if (req.url === '/user_management/magic_auth') {
        if (!users.has(b.email)) users.set(b.email, `user_${randomBytes(4).toString('hex')}`);
        const code = String(100000 + sent.length);
        sent.push({ email: b.email, code });
        return send(201, { object: 'magic_auth', email: b.email, user_id: users.get(b.email), code });
      }
      if (req.url === '/user_management/authenticate') {
        if (b.grant_type === 'authorization_code') return b.client_id === 'client_test' && b.client_secret === 'sk_test_key' && b.code === 'google-ok' ? send(200, { user: { id: 'user_gina', email: 'gina@example.com' } }) : send(400, { message: 'Invalid code' });
        const ok = b.client_id === 'client_test' && b.client_secret === 'sk_test_key' && b.grant_type === 'urn:workos:oauth:grant-type:magic-auth:code' && sent.some((x) => x.email === b.email && x.code === b.code);
        return ok ? send(200, { user: { id: users.get(b.email), email: b.email } }) : send(400, { code: 'invalid_one_time_code', message: 'Invalid code' });
      }
      send(404, {});
    });
  });
  await new Promise((r) => workos.listen(0, '127.0.0.1', r));
  srv = await startServer(null, { AUTH_ISSUER: issuer, PUBLIC_URL: PUBLIC, WORKOS_API_KEY: 'sk_test_key', WORKOS_CLIENT_ID: 'client_test', WORKOS_API_URL: `http://127.0.0.1:${workos.address().port}`, SIGNIN_GOOGLE: 'on', ANONYMOUS_PER_ADDRESS_HOUR: '50' });
});
after(() => { srv?.server.close(); idp?.close(); workos?.close(); });

const jwt = (sub) => new SignJWT({}).setProtectedHeader({ alg: 'RS256', kid: 'k1' }).setIssuer(issuer).setAudience(RESOURCE).setSubject(sub).setIssuedAt().setExpirationTime('10m').sign(keys.privateKey);
const form = (o) => new URLSearchParams(o).toString();

// Claude's side of connecting: register, open /authorize (no screen: straight back with a code), swap the code
async function register(base = srv.base) {
  const r = await fetch(`${base}/register`, { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ client_name: 'Claude', redirect_uris: [CALLBACK], token_endpoint_auth_method: 'none', grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'] }) });
  assert.equal(r.status, 201);
  return (await r.json()).client_id;
}
async function authorize(client, { cookie, base = srv.base } = {}) {
  const verifier = randomBytes(32).toString('base64url');
  const challenge = createHash('sha256').update(verifier).digest('base64url');
  const q = form({ response_type: 'code', client_id: client, redirect_uri: CALLBACK, code_challenge: challenge, code_challenge_method: 'S256', state: 'st8', scope: 'openid', resource: RESOURCE });
  const r = await fetch(`${base}/authorize?${q}`, { redirect: 'manual', headers: cookie ? { Cookie: cookie } : {} });
  return { r, verifier, to: r.headers.get('location') ? new URL(r.headers.get('location')) : null, cookie: (r.headers.get('set-cookie') || '').split(';')[0] };
}
async function connectAnon(client, opts) {
  const a = await authorize(client, opts);
  assert.equal(a.r.status, 302);
  const t = await fetch(`${srv.base}/token`, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: form({ grant_type: 'authorization_code', code: a.to.searchParams.get('code'), code_verifier: a.verifier, client_id: client, redirect_uri: CALLBACK, resource: RESOURCE }) });
  assert.equal(t.status, 200);
  return { ...(await t.json()), cookie: a.cookie };
}
const trips = async (c) => (await c.callTool({ name: 'list_trips', arguments: {} })).structuredContent.trips;

test('points Claude to Got a Plan\'s own sign-in service, which registers clients', async () => {
  const prm = await (await fetch(`${srv.base}/.well-known/oauth-protected-resource/mcp`)).json();
  assert.deepEqual(prm.authorization_servers, [`${PUBLIC}/`]);
  const as = await (await fetch(`${srv.base}/.well-known/oauth-authorization-server`)).json();
  assert.equal(as.issuer, `${PUBLIC}/`);
  assert.equal(as.authorization_endpoint, `${PUBLIC}/authorize`);
  assert.equal(as.registration_endpoint, `${PUBLIC}/register`);
  assert.deepEqual(as.code_challenge_methods_supported, ['S256']);
  assert.equal(as.authorization_response_iss_parameter_supported, true);
  // Without a token, a tool call still answers 401, which starts Claude's connect
  const r = await rpc(srv.url, 'tools/call', { name: 'list_trips', arguments: {} });
  assert.equal(r.status, 401);
});

test('Grok only starts a sign-in when the first answer is 401, so it gets one before any tool call', async () => {
  const ask = (ua, method, params, token) => fetch(srv.url, { method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', 'User-Agent': ua, ...(token && { Authorization: `Bearer ${token}` }) },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) });
  const GROK = 'grok-connectors-manager/0.1.0';
  const hello = { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'grok', version: '1' } };
  const open = { name: 'find_airports', arguments: { query: 'Lisbon' } };
  const first = await ask(GROK, 'initialize', hello);
  assert.equal(first.status, 401);
  assert.match(first.headers.get('www-authenticate'), /resource_metadata=/);
  assert.equal((await ask(GROK, 'tools/list', {})).status, 401);
  assert.equal((await ask(GROK, 'tools/call', open)).status, 401);
  // Once it has signed in, nothing is refused, so its sign-in can't loop
  const access_token = await jwt('user_ana');
  assert.equal((await ask(GROK, 'initialize', hello, access_token)).status, 200);
  assert.equal((await ask(GROK, 'tools/list', {}, access_token)).status, 200);
  // Grok's second try names no User-Agent; an answer there would make it skip the sign-in
  const bare = (token) => new Promise((done, fail) => {
    const u = new URL(srv.url), body = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: hello });
    const headers = { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', 'Content-Length': Buffer.byteLength(body), ...(token && { Authorization: `Bearer ${token}` }) };
    const q = httpRequest({ host: u.hostname, port: u.port, path: u.pathname, method: 'POST', headers }, (res) => { res.resume(); done(res.statusCode); });
    q.on('error', fail); q.end(body);
  });
  assert.equal(await bare(), 401);
  assert.equal(await bare(access_token), 200, 'signed in, it is answered whatever it calls itself');
  for (const headers of [{}, { 'user-agent': '' }, { 'user-agent': '  ' }]) assert.equal(signInFirst({ headers }), true);
  assert.equal(signInFirst({ headers: { 'user-agent': 'curl/8.18.0' } }), false);
  // Everyone else still lists the tools and uses the open ones without a token
  for (const ua of ['Claude-User', 'openai-mcp/1.0.0']) {
    assert.equal((await ask(ua, 'initialize', hello)).status, 200);
    assert.equal((await ask(ua, 'tools/list', {})).status, 200);
    assert.equal((await ask(ua, 'tools/call', open)).status, 200);
  }
});

test('a refused return address is logged as host and path only', async () => {
  const lines = [], warn = console.warn;
  console.warn = (...a) => lines.push(a.join(' '));
  try {
    const r = await fetch(`${srv.base}/register`, { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ client_name: 'App', redirect_uris: ['https://u:pw@evil.example/cb?code=secret#x', 'app.x:/cb'], token_endpoint_auth_method: 'none', grant_types: ['authorization_code'], response_types: ['code'] }) });
    assert.equal(r.status, 400);
  } finally { console.warn = warn; }
  assert.deepEqual(lines, ['Sign-in refused for return address: https://evil.example/cb, app.x:/cb']);
});

test('connecting needs no sign-in screen: /authorize goes straight back to Claude with a code', async () => {
  const client = await register();
  const a = await authorize(client);
  assert.equal(a.r.status, 302);
  assert.equal(`${a.to.origin}${a.to.pathname}`, CALLBACK);
  assert.equal(a.to.searchParams.get('state'), 'st8');
  assert.equal(a.to.searchParams.get('iss'), `${PUBLIC}/`);   // equals the issuer in the metadata (RFC 9207)
  assert.match(a.to.searchParams.get('code'), /^prc_/);
  assert.match(a.r.headers.get('set-cookie'), /pinroute_device=.*HttpOnly.*SameSite=Lax/i);
});

test('each connection plans on its own, and nothing is shared between them', async () => {
  const client = await register();
  const one = await connectAnon(client), two = await connectAnon(client);
  assert.match(one.access_token, /^pra_/);
  const a = await connect(srv.url, one.access_token), b = await connect(srv.url, two.access_token);
  await a.callTool({ name: 'create_trip', arguments: THAILAND_TRIP });
  assert.equal((await trips(a)).length, 1);
  assert.equal((await trips(b)).length, 0);
  const home = (await a.callTool({ name: 'open_planner', arguments: {} })).structuredContent;
  assert.deepEqual(home.account, { saved: false, keepDays: 365 });
  await a.close(); await b.close();
});

// "Last seen" is written on the way to every answer once an hour: with a full disk that write failed and took reading away
test('when nothing can be saved, someone back after an hour still reads their trips', async (t) => {
  const mine = await connectAnon(await register());
  const c = await connect(srv.url, mine.access_token);
  await c.callTool({ name: 'create_trip', arguments: { ...THAILAND_TRIP, name: 'Still here' } });
  const db = new DatabaseSync(join(store.dataDir(), 'pinroute.db')), me = store.getGrant(createHash('sha256').update(mine.access_token).digest('base64url'), 'access').identity;
  db.prepare('UPDATE identities SET seen = ? WHERE id = ?').run(new Date(Date.now() - 5 * 3600_000).toISOString(), me);
  db.exec("CREATE TRIGGER full BEFORE UPDATE ON identities BEGIN SELECT RAISE(FAIL, 'database or disk is full'); END");
  t.after(() => { db.exec('DROP TRIGGER full'); db.close(); });
  assert.deepEqual((await trips(c)).map((x) => x.name), ['Still here']);
  await c.close();
});

test('the same browser connecting again gets its plans back', async () => {
  const client = await register();
  const first = await connectAnon(client);
  const a = await connect(srv.url, first.access_token);
  await a.callTool({ name: 'create_trip', arguments: { ...THAILAND_TRIP, name: 'Back again' } });
  const again = await connectAnon(client, { cookie: first.cookie });
  const b = await connect(srv.url, again.access_token);
  assert.deepEqual((await trips(b)).map((t) => t.name), ['Back again']);
  await a.close(); await b.close();
});

test('a refresh token works once and gives new tokens; bad tokens get 401', async () => {
  const client = await register();
  const t = await connectAnon(client);
  const refresh = (rt) => fetch(`${srv.base}/token`, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: form({ grant_type: 'refresh_token', refresh_token: rt, client_id: client }) });
  const r1 = await refresh(t.refresh_token);
  assert.equal(r1.status, 200);
  const next = await r1.json();
  assert.notEqual(next.access_token, t.access_token);
  assert.equal((await refresh(t.refresh_token)).status, 400, 'used once');
  assert.equal((await rpc(srv.url, 'tools/list', {}, next.access_token)).status, 200);
  for (const bad of [`pra_${'x'.repeat(43)}`, 'pra_short']) assert.equal((await rpc(srv.url, 'tools/list', {}, bad)).status, 401);
  // A code is good once
  const a = await authorize(client);
  const swap = () => fetch(`${srv.base}/token`, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: form({ grant_type: 'authorization_code', code: a.to.searchParams.get('code'), code_verifier: a.verifier, client_id: client, redirect_uri: CALLBACK }) });
  assert.equal((await swap()).status, 200);
  assert.equal((await swap()).status, 400);
});

test('saving to an account: a link to the sign-in page, a code by email there, then the trips join that account', async () => {
  const client = await register();
  const t = await connectAnon(client);
  const c = await connect(srv.url, t.access_token);
  await c.callTool({ name: 'create_trip', arguments: { ...THAILAND_TRIP, name: 'Planned first' } });
  await c.callTool({ name: 'save_local_picks', arguments: { place: 'Koh Lanta', picks: [{ name: 'Time for Lime', kind: 'food', why: 'Cooking class.', source_url: 'https://example.com/a' }] } });
  // Ana already has an account, with a trip of her own
  const ana = await connect(srv.url, await jwt('user_ana'));
  await ana.callTool({ name: 'create_trip', arguments: { ...THAILAND_TRIP, name: 'Ana before' } });
  // The tool takes no email and no code: it gives the link to Got a Plan's own sign-in page
  const tool = (await c.listTools()).tools.find((x) => x.name === 'save_to_account');
  assert.deepEqual(Object.keys(tool.inputSchema.properties || {}), [], 'no inputs: nothing is typed into the AI app');
  const ask = await c.callTool({ name: 'save_to_account', arguments: {} });
  assert.equal(ask.isError, undefined, ask.content?.[0]?.text);
  assert.match(ask.structuredContent.url, new RegExp(`^${PUBLIC}/save/prs_[A-Za-z0-9_-]{40,}$`));
  assert.ok(ask.content[0].text.includes(ask.structuredContent.url), 'the assistant can pass the link on');
  const page = srv.base + new URL(ask.structuredContent.url).pathname;
  const post = (o, at = page) => fetch(at, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(o).toString() });
  const first = await fetch(page);
  assert.equal(first.status, 200);
  assert.equal(first.headers.get('cache-control'), 'no-store');
  assert.match(first.headers.get('x-robots-tag'), /noindex/);
  assert.match(first.headers.get('content-security-policy'), /form-action 'self'/);
  const firstHtml = await first.text();
  assert.match(firstHtml, /name="email"/);
  assert.match(firstHtml, /Saving from your chat: <b>Planned first<\/b>\. Only go on if you opened this page yourself/, 'what is saved is named, with the warning');
  // The link is no key to the tools
  assert.equal((await rpc(srv.url, 'tools/list', {}, new URL(ask.structuredContent.url).pathname.split('/').pop())).status, 401);
  // An address is shown back as text, never as markup
  const odd = await post({ email: '"><img src=x>@a.co' });
  assert.doesNotMatch(await odd.text(), /<img src=x>/);
  const bad = await post({ email: 'not-an-email' });
  assert.equal(bad.status, 400);
  assert.match(await bad.text(), /Enter your email address/);
  const codePage = await post({ email: ' Ana@Example.com ' });
  assert.equal(codePage.status, 200);
  assert.equal(sent.at(-1).email, 'ana@example.com');
  const codeHtml = await codePage.text();
  assert.match(codeHtml, /autocomplete="one-time-code"/);
  assert.match(codeHtml, /Only go on if you opened this page yourself/, 'the warning is on the code step too');
  assert.doesNotMatch(codeHtml, new RegExp(sent.at(-1).code), 'the code never comes back');
  const short = await post({ email: 'ana@example.com', code: '12ab' });
  assert.equal(short.status, 400);
  assert.match(await short.text(), /six digits/);
  const wrong = await post({ email: 'ana@example.com', code: '999999' });
  assert.equal(wrong.status, 400);
  assert.match(await wrong.text(), /doesn&#39;t match/);
  assert.equal((await c.callTool({ name: 'open_planner', arguments: {} })).structuredContent.account.saved, false);
  const other = (await c.callTool({ name: 'save_to_account', arguments: {} })).structuredContent.url;   // a second link, still open
  // Ana's account has a trip already: the page asks once more, naming her trips, before this chat joins it
  const ask2 = await post({ email: 'ana@example.com', code: sent.at(-1).code });
  assert.equal(ask2.status, 200);
  const askHtml = await ask2.text();
  assert.match(askHtml, /Add this chat to your account\?/);
  assert.match(askHtml, /Your account already has <b>1 trip<\/b>: Ana before\./);
  assert.match(askHtml, /the chat this link came from \(with <b>Planned first<\/b>\) can see and change everything in your account, including trips you plan later/);
  assert.match(askHtml, /If someone sent it to you, choose No\./);
  assert.equal((await c.callTool({ name: 'open_planner', arguments: {} })).structuredContent.account.saved, false, 'nothing joined before the answer');
  const join = askHtml.match(/name="join" value="([^"]+)"/)[1];
  const ok = await post({ join, yes: '1' });
  assert.equal(ok.status, 200);
  assert.match(await ok.text(), /<b>Saved\.<\/b> Your account has 2 trips/);
  // Saved once: every link of this connection has ended, so a second person on one cannot move it to their account
  assert.equal((await post({ email: 'eve@example.com' }, srv.base + new URL(other).pathname)).status, 410);
  const me = store.getGrant(createHash('sha256').update(t.access_token).digest('base64url'), 'access').identity;
  assert.equal(store.linkIdentity(me, 'user_eve').was, store.getIdentity(me).account, 'a second save is refused');
  assert.notEqual(store.getIdentity(me).account, 'user_eve');
  // The link worked once: it is gone now, and so is one that never existed
  assert.equal((await fetch(page)).status, 410);
  assert.equal((await post({ email: 'eve@example.com' })).status, 410);
  assert.equal((await fetch(`${srv.base}/save/prs_${'x'.repeat(43)}`)).status, 410);
  assert.equal((await c.callTool({ name: 'save_to_account', arguments: {} })).structuredContent.already, true);
  // Both see the same account now: this connection and Ana's WorkOS sign-in
  assert.deepEqual((await trips(c)).map((x) => x.name).sort(), ['Ana before', 'Planned first']);
  assert.deepEqual((await trips(ana)).map((x) => x.name).sort(), ['Ana before', 'Planned first']);
  assert.equal((await ana.callTool({ name: 'get_local_picks', arguments: { place: 'Koh Lanta' } })).structuredContent.picks.length, 1);
  assert.equal((await c.callTool({ name: 'open_planner', arguments: {} })).structuredContent.account.saved, true);
  // A WorkOS sign-in is saved already
  assert.equal((await ana.callTool({ name: 'save_to_account', arguments: {} })).structuredContent.already, true);
  // The same browser connecting again starts afresh: an account always needs its code
  const again = await connectAnon(client, { cookie: t.cookie });
  const d = await connect(srv.url, again.access_token);
  assert.equal((await trips(d)).length, 0);
  await c.close(); await ana.close(); await d.close();
});

// Someone else's link: a stranger's chat asks for a save link and sends it to a traveller who has an account with trips
test('a save link from someone else: the page names the account\'s trips and asks; No joins nothing and ends the link', async () => {
  const mine = await connect(srv.url, await jwt('user_tess'));
  await mine.callTool({ name: 'create_trip', arguments: { ...THAILAND_TRIP, name: 'Tess in Japan' } });
  users.set('tess@example.com', 'user_tess');
  const stranger = await connect(srv.url, (await connectAnon(await register())).access_token);
  const url = (await stranger.callTool({ name: 'save_to_account', arguments: {} })).structuredContent.url;
  assert.match((await stranger.callTool({ name: 'save_to_account', arguments: {} })).content[0].text, /for whoever opens it, so give it only to the traveller/);
  const page = srv.base + new URL(url).pathname;
  const post = (o, at = page) => fetch(at, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(o).toString() });
  await post({ email: 'tess@example.com' });
  const ask = await (await post({ email: 'tess@example.com', code: sent.at(-1).code })).text();
  assert.match(ask, /Your account already has <b>1 trip<\/b>: Tess in Japan\./);
  const join = ask.match(/name="join" value="([^"]+)"/)[1];
  // The key is for this link only: on another link of the same chat it is refused, and used up
  const other = srv.base + new URL((await stranger.callTool({ name: 'save_to_account', arguments: {} })).structuredContent.url).pathname;
  assert.equal((await post({ join, yes: '1' }, other)).status, 410);
  assert.equal((await post({ join, yes: '1' })).status, 410, 'a key works once');
  assert.equal((await post({ join: 'prj_' + 'x'.repeat(43), yes: '1' })).status, 410, 'a made-up key does nothing');
  // Again, and this time Tess says No
  await post({ email: 'tess@example.com' });
  const again = await (await post({ email: 'tess@example.com', code: sent.at(-1).code })).text();
  const no = await post({ join: again.match(/name="join" value="([^"]+)"/)[1], stop: '1' });
  assert.equal(no.status, 200);
  assert.match(await no.text(), /Nothing was added/);
  assert.equal((await fetch(page)).status, 410, 'the link has ended');
  assert.equal((await fetch(other)).status, 410, 'and every other link of that chat');
  assert.equal((await stranger.callTool({ name: 'open_planner', arguments: {} })).structuredContent.account.saved, false);
  assert.deepEqual(await trips(stranger), [], 'the stranger sees none of her trips');
  assert.deepEqual((await trips(mine)).map((x) => x.name), ['Tess in Japan']);
  await mine.close(); await stranger.close();
});

test('Delete my data signs out every other chat of the account; this chat stays, unsaved and empty, and the reply says what is kept', async () => {
  nextMinute();
  const t1 = await connectAnon(await register()), t2 = await connectAnon(await register());
  const one = await connect(srv.url, t1.access_token), two = await connect(srv.url, t2.access_token);
  await one.callTool({ name: 'create_trip', arguments: { ...THAILAND_TRIP, name: 'Dora one' } });
  await saveTo(one, 'dora@example.com');
  await two.callTool({ name: 'create_trip', arguments: { ...THAILAND_TRIP, name: 'Dora two' } });
  await saveTo(two, 'dora@example.com');
  assert.equal((await trips(one)).length, 2);
  const r = await one.callTool({ name: 'delete_my_data', arguments: { confirm: true } });
  assert.equal(r.isError, undefined, r.content?.[0]?.text);
  const said = r.content[0].text;
  assert.match(said, /Deleted 2 trips/);
  assert.match(said, /Signed out 1 other chat saved to your account/);
  assert.match(said, /Your sign-in account at WorkOS \(your email address, or your Google name and picture\) is not deleted by this/);
  assert.doesNotMatch(said, /Nothing else is kept/);
  assert.equal(r.structuredContent.deleted.signedOut, 1);
  // The other chat is signed out: its key is gone
  assert.equal((await rpc(srv.url, 'tools/list', {}, t2.access_token)).status, 401);
  // This chat carries on, unsaved and empty
  assert.deepEqual(await trips(one), []);
  assert.equal((await one.callTool({ name: 'open_planner', arguments: {} })).structuredContent.account.saved, false);
  // An unsaved chat's delete says only what it keeps
  const lone = await connect(srv.url, (await connectAnon(await register())).access_token);
  const said2 = (await lone.callTool({ name: 'delete_my_data', arguments: { confirm: true } })).content[0].text;
  assert.match(said2, /nothing else for this chat but its random connection id/);
  await one.close(); await two.close(); await lone.close();
});

test('the privacy page says what Delete my data signs out, and that the WorkOS sign-in stays until asked', async () => {
  const html = await (await fetch(`${srv.base}/privacy`)).text();
  assert.match(html, /it is gone from Got a Plan immediately, and every other chat that was saved to your account on Got a Plan's sign-in page is signed out\./);
  assert.match(html, /Your sign-in account at WorkOS \(your email address, and with Google your name and picture\) is not part of that: write to us at .+ and we delete it within a month\./);
});

test('a sign-in link ends after 15 minutes, and each ask gives a new one', async () => {
  const c = await connect(srv.url, (await connectAnon(await register())).access_token);
  const one = (await c.callTool({ name: 'save_to_account', arguments: {} })).structuredContent.url;
  const two = (await c.callTool({ name: 'save_to_account', arguments: {} })).structuredContent.url;
  assert.notEqual(one, two);
  const page = srv.base + new URL(one).pathname;
  assert.equal((await fetch(page)).status, 200);
  const real = Date.now;
  Date.now = () => real() + 16 * 60_000;
  try { assert.equal((await fetch(page)).status, 410); } finally { Date.now = real; }
  await c.close();
});

test('Continue with Google on the save page: WorkOS and Google, back with the account, tied to this browser', async () => {
  const t = await connectAnon(await register());
  const c = await connect(srv.url, t.access_token);
  await c.callTool({ name: 'create_trip', arguments: { ...THAILAND_TRIP, name: 'Gina plans' } });
  const url = (await c.callTool({ name: 'save_to_account', arguments: {} })).structuredContent.url;
  const token = url.split('/').pop(), page = `${srv.base}/save/${token}`;
  // A Google link without the save page in this browser goes to the page (with its warning), not to Google
  const bare = await fetch(`${page}/google`, { redirect: 'manual' });
  assert.equal(bare.status, 303);
  assert.equal(bare.headers.get('location'), `/save/${token}`);
  const start = async () => {
    const p = await fetch(page);
    const pageCookie = p.headers.get('set-cookie').split(';')[0];
    const href = (await p.text()).match(/href="(\/save\/[^"]+\/google\?n=[^"]+)">Continue with Google/)[1].replace(/&amp;/g, '&');
    assert.equal((await fetch(srv.base + href, { redirect: 'manual' })).status, 303, 'the page key must come with its cookie');
    assert.equal((await fetch(srv.base + href, { redirect: 'manual' })).headers.get('location'), `/save/${token}`);
    const r = await fetch(srv.base + href, { redirect: 'manual', headers: { cookie: pageCookie } });
    assert.equal(r.status, 303);
    const to = new URL(r.headers.get('location'));
    assert.equal(to.pathname, '/user_management/authorize');
    assert.equal(to.searchParams.get('provider'), 'GoogleOAuth');
    assert.equal(to.searchParams.get('client_id'), 'client_test');
    assert.equal(to.searchParams.get('redirect_uri'), `${PUBLIC}/save/google`);
    assert.doesNotMatch(to.href, new RegExp(token), 'the save link never goes to WorkOS or Google');
    const cookie = r.headers.get('set-cookie').split(';')[0];
    return { state: to.searchParams.get('state'), cookie };
  };
  const back = (q, cookie) => fetch(`${srv.base}/save/google?${new URLSearchParams(q)}`, { headers: cookie ? { cookie } : {} });
  // Another browser (no cookie) can't finish it, and the state still works afterwards in the right one
  let a = await start();
  assert.equal((await back({ code: 'google-ok', state: a.state })).status, 410);
  // Cancelled at Google: back to the page, nothing saved
  const no = await fetch(`${srv.base}/save/google?${new URLSearchParams({ error: 'access_denied', state: a.state })}`, { headers: { cookie: a.cookie }, redirect: 'manual' });
  assert.equal(no.status, 303);
  assert.equal(no.headers.get('location'), `/save/${token}?google=cancel`);
  const again = await fetch(srv.base + no.headers.get('location'));
  const againHtml = await again.text();
  assert.match(againHtml, /Google sign-in was cancelled/);
  assert.match(againHtml, /Continue with Google/);
  // ... and the email form there still works
  const mail = await fetch(srv.base + no.headers.get('location'), { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: 'email=gina%40example.com' });
  assert.equal(mail.status, 200);
  assert.match(await mail.text(), /We sent a six-digit code/);
  assert.equal((await c.callTool({ name: 'open_planner', arguments: {} })).structuredContent.account.saved, false);
  // A state works once
  assert.equal((await back({ code: 'google-ok', state: a.state }, a.cookie)).status, 410);
  a = await start();
  const bad = await fetch(`${srv.base}/save/google?${new URLSearchParams({ code: 'nope', state: a.state })}`, { headers: { cookie: a.cookie }, redirect: 'manual' });
  assert.equal(bad.headers.get('location'), `/save/${token}?google=failed`);
  a = await start();
  const ok = await back({ code: 'google-ok', state: a.state }, a.cookie);
  assert.equal(ok.status, 200);
  assert.match(await ok.text(), /<b>Saved\.<\/b> Your account has 1 trip\. Your plans are kept for good, under your Google account/);
  assert.equal((await c.callTool({ name: 'open_planner', arguments: {} })).structuredContent.account.saved, true);
  assert.deepEqual((await trips(await connect(srv.url, await jwt('user_gina')))).map((x) => x.name), ['Gina plans']);
  assert.equal((await fetch(page)).status, 410, 'the save link ended with it');
  await c.close();
});

// The save page takes 30 form posts a minute from one address; these tests post a lot, so each starts a minute later
const realNow = Date.now;
let skew = 0;
const nextMinute = () => { skew += 61_000; Date.now = () => realNow() + skew; };
const saveTo = async (c, email) => {
  const page = srv.base + new URL((await c.callTool({ name: 'save_to_account', arguments: {} })).structuredContent.url).pathname;
  const post = (o) => fetch(page, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(o).toString() });
  await post({ email });
  const html = await (await post({ email, code: sent.at(-1).code })).text();
  const join = html.match(/name="join" value="([^"]+)"/);
  if (join) assert.match(await (await post({ join: join[1], yes: '1' })).text(), /<b>Saved\.<\/b>/);
  else assert.match(html, /<b>Saved\.<\/b>/);
  return html;
};

test('an account with no trips but a chat connected still asks, and says so; a brand-new account does not', async () => {
  nextMinute();
  const x = await connect(srv.url, (await connectAnon(await register())).access_token);
  const first = await saveTo(x, 'nina@example.com');
  assert.doesNotMatch(first, /name="join"/, 'a brand-new account joins at once');
  const y = await connect(srv.url, (await connectAnon(await register())).access_token);
  const second = await saveTo(y, 'nina@example.com');
  assert.match(second, /Add this chat to your account\?/);
  assert.match(second, /One chat is connected to your account already\./);
  assert.doesNotMatch(second, /already has <b>/);
  assert.equal((await y.callTool({ name: 'open_planner', arguments: {} })).structuredContent.account.saved, true);
  await x.close(); await y.close();
});

test('Delete my data reaches only its own account; from a WorkOS sign-in it signs out every saved chat', async () => {
  nextMinute();
  const olga = await connect(srv.url, (await connectAnon(await register())).access_token);
  await olga.callTool({ name: 'create_trip', arguments: { ...THAILAND_TRIP, name: 'Olga keeps' } });
  await saveTo(olga, 'olga@example.com');
  users.set('paul@example.com', 'user_paul');
  const t = await connectAnon(await register());
  const chat = await connect(srv.url, t.access_token);
  await chat.callTool({ name: 'create_trip', arguments: { ...THAILAND_TRIP, name: 'Paul one' } });
  await saveTo(chat, 'paul@example.com');
  const paul = await connect(srv.url, await jwt('user_paul'));
  assert.equal((await trips(paul)).length, 1);
  const r = await paul.callTool({ name: 'delete_my_data', arguments: { confirm: true } });
  assert.match(r.content[0].text, /Signed out 1 other chat saved to your account/);
  assert.equal((await rpc(srv.url, 'tools/list', {}, t.access_token)).status, 401, 'the saved chat is signed out');
  assert.deepEqual(await trips(paul), []);
  assert.deepEqual((await trips(olga)).map((x) => x.name), ['Olga keeps'], 'another account is untouched');
  assert.equal((await olga.callTool({ name: 'open_planner', arguments: {} })).structuredContent.account.saved, true);
  await olga.close(); await chat.close(); await paul.close();
});

test('Continue with Google into an account that has trips asks the same question first', async () => {
  nextMinute();
  const c = await connect(srv.url, (await connectAnon(await register())).access_token);
  await c.callTool({ name: 'create_trip', arguments: { ...THAILAND_TRIP, name: 'Second Gina chat' } });
  const token = (await c.callTool({ name: 'save_to_account', arguments: {} })).structuredContent.url.split('/').pop(), page = `${srv.base}/save/${token}`;
  const p = await fetch(page);
  const pageCookie = p.headers.get('set-cookie').split(';')[0];
  const href = (await p.text()).match(/href="(\/save\/[^"]+\/google\?n=[^"]+)">Continue with Google/)[1].replace(/&amp;/g, '&');
  const r = await fetch(srv.base + href, { redirect: 'manual', headers: { cookie: pageCookie } });
  const state = new URL(r.headers.get('location')).searchParams.get('state'), cookie = r.headers.get('set-cookie').split(';')[0];
  const ask = await (await fetch(`${srv.base}/save/google?${new URLSearchParams({ code: 'google-ok', state })}`, { headers: { cookie } })).text();
  assert.match(ask, /Your account already has <b>1 trip<\/b>: Gina plans\./, 'the Google test before saved Gina\'s first trip');
  assert.match(ask, new RegExp(`action="/save/${token}"`));
  assert.equal((await c.callTool({ name: 'open_planner', arguments: {} })).structuredContent.account.saved, false);
  const yes = await fetch(page, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ join: ask.match(/name="join" value="([^"]+)"/)[1], yes: '1' }).toString() });
  assert.match(await yes.text(), /<b>Saved\.<\/b> Your account has 2 trips\. Your plans are kept for good, under your Google account/);
  await c.close();
});

test('an identity that never planned anything goes after 60 days, one with a trip keeps its year', async () => {
  const empty = await connectAnon(await register());
  const full = await connectAnon(await register());
  const c = await connect(srv.url, full.access_token);
  await c.callTool({ name: 'create_trip', arguments: { ...THAILAND_TRIP, name: 'Kept a year' } });
  await c.close();
  const idOf = (t) => store.getGrant(createHash('sha256').update(t.access_token).digest('base64url'), 'access').identity;
  const e = idOf(empty), f = idOf(full);
  store.sweepIdentities(365, Date.now() + 61 * 864e5);
  assert.equal(store.getIdentity(e), null, 'the empty one is gone');
  assert.ok(store.getIdentity(f), 'the one with a trip stays');
  store.sweepIdentities(365, Date.now() + 366 * 864e5);
  assert.equal(store.getIdentity(f), null, 'until its year is up');
});

test('limits new anonymous connections per network address', async (t) => {
  const tight = await startServer(null, { AUTH_ISSUER: issuer, PUBLIC_URL: PUBLIC, WORKOS_API_KEY: 'sk_test_key', WORKOS_CLIENT_ID: 'client_test', ANONYMOUS_PER_ADDRESS_HOUR: '2' });
  t.after(() => tight.server.close());
  const client = await register(tight.base);
  for (let i = 0; i < 2; i++) assert.ok((await authorize(client, { base: tight.base })).to.searchParams.get('code'));
  const third = await authorize(client, { base: tight.base });
  assert.equal(third.to.searchParams.get('error'), 'temporarily_unavailable');
  assert.match(third.to.searchParams.get('error_description'), /Too many new Got a Plan connections/);
});

test('unsaved plans go after the days unused; saved ones stay', async () => {
  const keepT = await connectAnon(await register());
  const c = await connect(srv.url, keepT.access_token);
  await c.callTool({ name: 'create_trip', arguments: { ...THAILAND_TRIP, name: 'Left behind' } });
  await c.close();
  const before = store.listTrips('user_ana').length;
  const n = store.sweepIdentities(60, Date.now() + 61 * 864e5);
  assert.ok(n.identities >= 1);
  assert.equal(store.listTrips('user_ana').length, before, 'a saved account keeps everything');
  assert.equal((await rpc(srv.url, 'tools/list', {}, keepT.access_token)).status, 401, 'its token is gone too');
});

test('without the WorkOS keys, sign-in works as before', async (t) => {
  const plain = await startServer(null, { AUTH_ISSUER: issuer, PUBLIC_URL: PUBLIC });
  t.after(() => plain.server.close());
  const prm = await (await fetch(`${plain.base}/.well-known/oauth-protected-resource/mcp`)).json();
  assert.deepEqual(prm.authorization_servers, [issuer]);
  assert.equal((await fetch(`${plain.base}/authorize`)).status, 404);
  assert.doesNotMatch((await rpc(plain.url, 'tools/list', {}, await jwt('user_x'))).text, /save_to_account/);
});

// ---- What sign-in stores for requests that need no sign-in stays small
test('a registration keeps only what sign-in uses, however much the client sends', async () => {
  const junk = 'x'.repeat(20_000);
  const r = await fetch(`${srv.base}/register`, { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ client_name: `Claude ${junk}`, redirect_uris: [CALLBACK, `http://localhost:7777/${junk}`, 'http://127.0.0.1:8123/cb'], token_endpoint_auth_method: 'none', grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'],
      software_statement: junk, jwks: { keys: [{ kty: 'RSA', n: junk, e: 'AQAB' }] }, contacts: [`${junk}@example.com`], scope: 'openid offline_access', software_id: 'claude', software_version: '1' }) });
  assert.equal(r.status, 201);
  const c = await r.json(), kept = store.getClient(c.client_id);
  assert.ok(JSON.stringify(kept).length < 1200, `${JSON.stringify(kept).length} bytes kept`);
  assert.deepEqual(kept.redirect_uris, [CALLBACK, 'http://127.0.0.1:8123/cb']);
  assert.equal(kept.client_name.length, 120);
  assert.deepEqual([kept.scope, kept.software_id, kept.token_endpoint_auth_method, kept.grant_types.join(' ')], ['openid offline_access', 'claude', 'none', 'authorization_code refresh_token']);
  for (const gone of ['software_statement', 'jwks', 'contacts']) assert.ok(!(gone in kept) && !(gone in c), gone);
  // and it connects as before
  const t = await connectAnon(c.client_id);
  assert.equal((await rpc(srv.url, 'tools/list', {}, t.access_token)).status, 200);
});

test('a client that registers with a secret keeps it for good', async () => {
  const r = await fetch(`${srv.base}/register`, { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ client_name: 'App', redirect_uris: [CALLBACK], token_endpoint_auth_method: 'client_secret_post', grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'] }) });
  const c = await r.json();
  assert.ok(c.client_secret);
  assert.equal(c.client_secret_expires_at, 0);
  assert.equal(store.getClient(c.client_id).client_secret_expires_at, 0);
});

test('a code keeps a PKCE challenge and a few short scopes, nothing longer; a refresh cannot ask for other scopes', async () => {
  const client = await register();
  const open = (o) => fetch(`${srv.base}/authorize?${form({ response_type: 'code', client_id: client, redirect_uri: CALLBACK, code_challenge_method: 'S256', state: 's', resource: RESOURCE, ...o })}`, { redirect: 'manual' });
  const long = await open({ code_challenge: 'c'.repeat(5000), scope: 'openid' });
  assert.equal(long.status, 302);
  assert.equal(new URL(long.headers.get('location')).searchParams.get('error'), 'invalid_request');
  assert.equal(new URL(long.headers.get('location')).searchParams.get('code'), null);
  const verifier = randomBytes(32).toString('base64url'), challenge = createHash('sha256').update(verifier).digest('base64url');
  const a = await open({ code_challenge: challenge, scope: `openid offline_access ${'s'.repeat(3000)} ${Array.from({ length: 40 }, (_, i) => `x${i}`).join(' ')}` });
  const code = new URL(a.headers.get('location')).searchParams.get('code');
  const t = await (await fetch(`${srv.base}/token`, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: form({ grant_type: 'authorization_code', code, code_verifier: verifier, client_id: client, redirect_uri: CALLBACK }) })).json();
  assert.equal(t.scope.split(' ').length, 8);
  assert.ok(t.scope.startsWith('openid offline_access x0'));
  const r = await fetch(`${srv.base}/token`, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: form({ grant_type: 'refresh_token', refresh_token: t.refresh_token, client_id: client, scope: `openid admin ${'z'.repeat(3000)}` }) });
  assert.equal(r.status, 200);
  const narrow = await r.json();
  assert.equal(narrow.scope, 'openid');
  // ... and the refresh token keeps what the sign-in gave: asking for nothing in particular gives all of it again
  const again = await (await fetch(`${srv.base}/token`, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: form({ grant_type: 'refresh_token', refresh_token: narrow.refresh_token, client_id: client }) })).json();
  assert.equal(again.scope, t.scope);
});

test('a secret given out before secrets stopped ending still works after its old end date', async () => {
  const old = store.putClient({ client_id: `old_${randomBytes(6).toString('hex')}`, client_secret: 'sec_' + 'k'.repeat(40), client_id_issued_at: 1790000000, client_secret_expires_at: 1792592000,
    redirect_uris: [CALLBACK], token_endpoint_auth_method: 'client_secret_post', grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'] });
  const a = await authorize(old.client_id);
  assert.equal(a.r.status, 302);
  const swap = await fetch(`${srv.base}/token`, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: form({ grant_type: 'authorization_code', code: a.to.searchParams.get('code'), code_verifier: a.verifier, client_id: old.client_id, client_secret: old.client_secret, redirect_uri: CALLBACK }) });
  assert.equal(swap.status, 200);
  const r = await fetch(`${srv.base}/token`, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: form({ grant_type: 'refresh_token', refresh_token: (await swap.json()).refresh_token, client_id: old.client_id, client_secret: old.client_secret }) });
  assert.equal(r.status, 200);
  // the secret itself is still checked
  const wrong = await fetch(`${srv.base}/token`, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: form({ grant_type: 'refresh_token', refresh_token: (await r.json()).refresh_token, client_id: old.client_id, client_secret: 'sec_wrong' }) });
  assert.equal(wrong.status, 400);
});

test('each message of an array counts towards the limit of its account too', async (t) => {
  const tight = await startServer(null, { AUTH_ISSUER: issuer, PUBLIC_URL: PUBLIC, WORKOS_API_KEY: 'sk_test_key', WORKOS_CLIENT_ID: 'client_test', RATE_LIMIT_PER_MINUTE: '5' });
  t.after(() => tight.server.close());
  const token = await jwt('user_array'), other = await jwt('user_other');
  const post = (body, tk = token) => fetch(tight.url, { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', Authorization: `Bearer ${tk}` }, body: JSON.stringify(body) });
  const one = (id) => ({ jsonrpc: '2.0', id, method: 'tools/list', params: {} });
  assert.equal((await post([one(1), one(2), one(3)])).status, 200);     // 3 of 5
  assert.equal((await post(one(4))).status, 200);                       // 4 of 5
  const r = await post([one(5), one(6)]);                               // 6 of 5
  assert.equal(r.status, 429);
  assert.ok(Number(r.headers.get('retry-after')) >= 1);
  assert.equal((await post(one(7), other)).status, 200, 'another account is not held up');
});

test('the sign-in window opens by a link only: a posted form gets no identity and no cookie', async () => {
  const client = await register();
  const verifier = randomBytes(32).toString('base64url'), challenge = createHash('sha256').update(verifier).digest('base64url');
  const r = await fetch(`${srv.base}/authorize`, { method: 'POST', redirect: 'manual', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: form({ response_type: 'code', client_id: client, redirect_uri: CALLBACK, code_challenge: challenge, code_challenge_method: 'S256', state: 's', scope: 'openid', resource: RESOURCE }) });
  assert.equal(r.status, 405);
  assert.equal(r.headers.get('set-cookie'), null);
  assert.equal(r.headers.get('location'), null);
});

// ---- limits and checks of the sign-in, each held by a test of its own
// A second server is closed with t.after, so also when a check fails: left open, it would keep the whole run waiting
const TIGHT = () => ({ AUTH_ISSUER: issuer, PUBLIC_URL: PUBLIC, WORKOS_API_KEY: 'sk_test_key', WORKOS_CLIENT_ID: 'client_test', WORKOS_API_URL: `http://127.0.0.1:${workos.address().port}`, ANONYMOUS_PER_ADDRESS_HOUR: '50' });
const token = (body) => fetch(`${srv.base}/token`, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: form(body) });

test('the save page sends six codes a day and takes fifteen tries, then says to come back tomorrow', async (t) => {
  const own = await startServer(null, TIGHT());   // its own count of posts a minute
  t.after(() => own.server.close());
  const c = await connect(srv.url, (await connectAnon(await register())).access_token);
  const path = new URL((await c.callTool({ name: 'save_to_account', arguments: {} })).structuredContent.url).pathname;
  const post = async (o) => { const r = await fetch(own.base + path, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: form(o) }); return [r.status, await r.text()]; };
  const mails = sent.length;
  for (let i = 0; i < 6; i++) assert.equal((await post({ email: 'lim@example.com' }))[0], 200);
  const [no, why] = await post({ email: 'lim@example.com' });
  assert.equal(no, 429); assert.match(why, /most codes for today/);
  assert.equal(sent.length - mails, 6, 'the seventh sends no email');
  for (let i = 0; i < 15; i++) assert.equal((await post({ email: 'lim@example.com', code: '000000' }))[0], 400);
  const [over, text] = await post({ email: 'lim@example.com', code: sent.at(-1).code });
  assert.equal(over, 429, 'the sixteenth try is refused, the right code too'); assert.match(text, /Too many codes tried today/);
  await c.close();
});

test('a refresh token works only for the app it was given to', async () => {
  const mine = await register(), other = await register(), t = await connectAnon(mine);
  const r = await token({ grant_type: 'refresh_token', refresh_token: t.refresh_token, client_id: other });
  assert.equal(r.status, 400); assert.equal((await r.json()).error, 'invalid_grant');
});

test('a code works only for the app it was given to', async () => {
  const mine = await register(), other = await register(), a = await authorize(mine);
  const r = await token({ grant_type: 'authorization_code', code: a.to.searchParams.get('code'), code_verifier: a.verifier, client_id: other, redirect_uri: CALLBACK, resource: RESOURCE });
  assert.equal(r.status, 400); assert.equal((await r.json()).error, 'invalid_grant');
});

test('a code is swapped only with the return address it was sent to', async () => {
  const client = await register(), a = await authorize(client);
  const r = await token({ grant_type: 'authorization_code', code: a.to.searchParams.get('code'), code_verifier: a.verifier, client_id: client, redirect_uri: 'https://claude.com/api/mcp/auth_callback', resource: RESOURCE });
  assert.equal(r.status, 400); assert.equal((await r.json()).error, 'invalid_grant');
});

test('a chat saved to an account stays connected however long it is not used', async () => {
  const t = await connectAnon(await register());
  const me = store.getGrant(createHash('sha256').update(t.access_token).digest('base64url'), 'access').identity;
  store.linkIdentity(me, 'user_long');
  store.sweepIdentities(60, Date.now() + 390 * 864e5);
  assert.equal(store.getIdentity(me)?.account, 'user_long');
  assert.equal((await token({ grant_type: 'refresh_token', refresh_token: t.refresh_token, client_id: store.getGrant(createHash('sha256').update(t.refresh_token).digest('base64url'), 'refresh').client })).status, 200);
});

// The app keeps the id it registered: when the clean-up forgot it with the unused connection, the traveller who came
// back after two months met a page of JSON, and some apps never got past it
test('an app that was connected once can connect again after its unused connection was cleared', async () => {
  const client = await register(), t = await connectAnon(client), never = await register();
  store.sweepIdentities(365, Date.now() + 70 * 864e5);
  assert.equal((await rpc(srv.url, 'tools/list', {}, t.access_token)).status, 401, 'the unused connection is gone');
  const again = await token({ grant_type: 'refresh_token', refresh_token: t.refresh_token, client_id: client });
  assert.deepEqual([again.status, (await again.json()).error], [400, 'invalid_grant'], 'the app hears that it has to sign in again, not that it is unknown');
  assert.equal((await rpc(srv.url, 'tools/list', {}, (await connectAnon(client)).access_token)).status, 200, 'the id it has still works');
  assert.equal((await authorize(never)).r.status, 400, 'an id never used goes');
});

test('registrations are still cleared: the never used ones after 30 days however many, a used one 400 days after its last token', (t) => {
  const now = Date.now(), sweep = (days) => store.sweepIdentities(365, now + days * 864e5), db = new DatabaseSync(join(store.dataDir(), 'pinroute.db'));
  t.after(() => db.close());
  const left = () => db.prepare("SELECT id FROM oauth_clients WHERE id LIKE 'sweep-%'").all().map((r) => r.id);
  for (let i = 0; i < 200; i++) store.putClient({ client_id: `sweep-flood-${i}`, redirect_uris: [CALLBACK] });
  store.putClient({ client_id: 'sweep-used', redirect_uris: [CALLBACK] });
  store.putGrant('sweep-token', 'refresh', 'sweep-used', store.makeIdentity('sweep-device').id, {}, now + 400 * 864e5);
  db.prepare("INSERT INTO oauth_clients VALUES ('sweep-damaged', '{', ?)").run(new Date(now).toISOString());   // must not stop the others from being cleared
  db.prepare("INSERT INTO oauth_grants VALUES ('sweep-damaged', 'refresh', 'sweep-damaged', 'nobody', '{}', ?)").run(now + 20 * 864e5);
  sweep(29);
  assert.equal(left().length, 202);
  sweep(31);
  assert.deepEqual(left(), ['sweep-used']);
  sweep(62);   // renews the mark, then takes the unused connection
  assert.equal(store.getGrant('sweep-token', 'refresh'), null);
  sweep(461);
  assert.deepEqual(left(), ['sweep-used']);
  sweep(463);
  assert.deepEqual(left(), []);
});
