// Sign-in, as Claude meets it: open tools work without a token, the others answer 401 with the pointer to the
// sign-in service, valid tokens get the person's own data, and bad tokens are refused. A stand-in sign-in service
// publishes its keys the way WorkOS AuthKit does (RFC 8414 metadata with jwks_uri).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { generateKeyPair, exportJWK, SignJWT } from 'jose';
import { startServer, connect, rpc, THAILAND_TRIP, KBV_BKK, addDays } from './helpers.mjs';

const PUBLIC = 'https://pinroute.test';
const RESOURCE = `${PUBLIC}/mcp`;
let issuer, idp, srv, keys, otherKeys;

before(async () => {
  keys = await generateKeyPair('RS256');
  otherKeys = await generateKeyPair('RS256');
  const jwk = { ...(await exportJWK(keys.publicKey)), kid: 'k1', alg: 'RS256', use: 'sig' };
  idp = createServer((req, res) => {
    const send = (o) => res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(o));
    if (req.url === '/.well-known/oauth-authorization-server') return send({ issuer, jwks_uri: `${issuer}/oauth2/jwks`, authorization_endpoint: `${issuer}/oauth2/authorize`, token_endpoint: `${issuer}/oauth2/token` });
    if (req.url === '/oauth2/jwks') return send({ keys: [jwk] });
    res.writeHead(404).end();
  });
  await new Promise((r) => idp.listen(0, '127.0.0.1', r));
  issuer = `http://127.0.0.1:${idp.address().port}`;
  srv = await startServer(null, { AUTH_ISSUER: issuer, PUBLIC_URL: PUBLIC, MCP_SECRET: 'ignored-when-sign-in-is-on' });
});
after(() => { srv?.server.close(); idp?.close(); });

const token = (sub, { aud = RESOURCE, iss = issuer, exp = '10m', key = keys.privateKey, kid = 'k1' } = {}) =>
  new SignJWT({ sid: 'session_1' }).setProtectedHeader({ alg: 'RS256', kid }).setIssuer(iss).setAudience(aud).setSubject(sub).setIssuedAt().setExpirationTime(exp).sign(key);

test('with sign-in on, the address is /mcp: the secret path is not used', () => {
  assert.match(srv.url, /\/mcp$/);
});

test('lists tools and finds airports without signing in', async () => {
  const list = await rpc(srv.url, 'tools/list');
  assert.equal(list.status, 200);
  assert.match(list.text, /open_planner/);
  const airports = await rpc(srv.url, 'tools/call', { name: 'find_airports', arguments: { query: 'krabi' } });
  assert.equal(airports.status, 200);
  assert.match(airports.text, /KBV/);
});

test('answers every other tool with 401 and points Claude to the sign-in service', async () => {
  for (const name of ['list_trips', 'create_trip', 'open_planner', 'search_flights', 'delete_my_data']) {
    const r = await rpc(srv.url, 'tools/call', { name, arguments: {} });
    assert.equal(r.status, 401, name);
    const h = r.headers.get('www-authenticate');
    assert.match(h, /^Bearer /);
    assert.match(h, new RegExp(`resource_metadata="${PUBLIC}/\\.well-known/oauth-protected-resource/mcp"`));
    assert.match(h, /scope="openid"/, 'asks for sign-in only: no email or profile');
    assert.equal(JSON.parse(r.text).error, 'invalid_token');
  }
});

test('publishes protected resource metadata at both well-known paths', async () => {
  for (const p of ['/.well-known/oauth-protected-resource/mcp', '/.well-known/oauth-protected-resource']) {
    const m = await (await fetch(`${srv.base}${p}`)).json();
    assert.equal(m.resource, RESOURCE);
    assert.deepEqual(m.authorization_servers, [issuer]);
    assert.deepEqual(m.bearer_methods_supported, ['header']);
    assert.deepEqual(m.scopes_supported, ['openid']);
  }
});

test('keeps each person\'s trips to themselves', async () => {
  const ana = await connect(srv.url, await token('user_ana'));
  const ben = await connect(srv.url, await token('user_ben'));
  const t = (await ana.callTool({ name: 'create_trip', arguments: THAILAND_TRIP })).structuredContent.trip;
  assert.equal((await ana.callTool({ name: 'list_trips', arguments: {} })).structuredContent.trips.length, 1);
  assert.equal((await ben.callTool({ name: 'list_trips', arguments: {} })).structuredContent.trips.length, 0);
  for (const [name, args] of [['open_planner', { trip_id: t.id }], ['delete_trip', { trip_id: t.id }], ['update_trip', { trip_id: t.id, adults: 4 }],
    ['choose_flight', { trip_id: t.id, leg_key: KBV_BKK, summary: 'x', price: 1, currency: 'EUR' }]]) {
    const r = await ben.callTool({ name, arguments: args });
    assert.equal(r.isError, true, `${name} on someone else's trip`);
  }
  await ana.callTool({ name: 'save_local_picks', arguments: { place: 'Koh Lanta', picks: [{ name: 'Time for Lime', kind: 'food', why: 'Cooking class.', source_url: 'https://example.com/a' }] } });
  assert.equal((await ben.callTool({ name: 'get_local_picks', arguments: { place: 'Koh Lanta' } })).structuredContent.picks.length, 0);
  // Ben deleting his data leaves Ana's alone
  await ben.callTool({ name: 'create_trip', arguments: { name: 'Ben', start: THAILAND_TRIP.start, adults: 1, stops: [{ place: 'Ao Nang', nights: 1 }] } });
  await ben.callTool({ name: 'delete_my_data', arguments: { confirm: true } });
  assert.equal((await ana.callTool({ name: 'list_trips', arguments: {} })).structuredContent.trips.length, 1);
  assert.equal((await ana.callTool({ name: 'open_planner', arguments: { trip_id: t.id } })).structuredContent.picks['Koh Lanta'].length, 1);
  await ana.close(); await ben.close();
});

test('two people with the same new-trip draft each get a trip of their own', async () => {
  const ana = await connect(srv.url, await token('user_ana_draft'));
  const ben = await connect(srv.url, await token('user_ben_draft'));
  const start = async (who) => {
    await who.callTool({ name: 'plan_new_trip', arguments: { reset: true, country: 'Portugal', wishes: 'Beaches' } });
    const r = await who.callTool({ name: 'start_trip_without_flights', arguments: { country: 'Portugal' } });
    assert.ok(!r.isError, r.content[0].text);
    assert.doesNotMatch(r.content[0].text, /already made/);
    return r.structuredContent.trip.id;
  };
  const a = await start(ana), b = await start(ben);
  assert.notEqual(a, b, 'the draft that made a trip only finds its own person\'s trip');
  // Ana again with her draft unchanged: her own trip, not Ben's
  const again = await ana.callTool({ name: 'start_trip_without_flights', arguments: { country: 'Portugal' } });
  assert.equal(again.structuredContent.trip.id, a);
  for (const [who, id] of [[ana, a], [ben, b]]) assert.deepEqual((await who.callTool({ name: 'list_trips', arguments: {} })).structuredContent.trips.map((t) => t.id), [id]);
  await ana.close(); await ben.close();
});

test('refuses expired, foreign and mis-addressed tokens with 401, even for open calls', async () => {
  const bad = {
    expired: await token('user_ana', { exp: Math.floor(Date.now() / 1000) - 600 }),
    'another audience': await token('user_ana', { aud: 'https://somewhere.else/mcp' }),
    'another issuer': await token('user_ana', { iss: 'https://evil.example' }),
    'another key': await token('user_ana', { key: otherKeys.privateKey }),
    'unknown key id': await token('user_ana', { key: otherKeys.privateKey, kid: 'k9' }),
    garbage: 'not-a-jwt',
  };
  for (const [why, t] of Object.entries(bad)) {
    const r = await rpc(srv.url, 'tools/list', {}, t);
    assert.equal(r.status, 401, why);
    assert.match(r.headers.get('www-authenticate'), /expired or is not valid/);
  }
});

test('says so when the sign-in service cannot be reached, instead of asking to sign in again', async () => {
  const down = await startServer(null, { AUTH_ISSUER: 'http://127.0.0.1:9', PUBLIC_URL: PUBLIC });
  const r = await rpc(down.url, 'tools/list', {}, await token('user_ana'));
  assert.equal(r.status, 503);
  assert.match(r.text, /cannot check sign-ins/);
  down.server.close();
});

test('the status page says sign-in is on', async () => {
  const t = await (await fetch(`${srv.base}/status`)).text();
  assert.match(t, new RegExp(`Sign-in: on, through ${issuer}`));
  assert.match(t, /Address for Claude: https:\/\/127\.0\.0\.1:\d+\/mcp\n/);
  assert.doesNotMatch(t, /ignored-when-sign-in-is-on/);
});

// Every tool that takes a trip id, called by someone else with that trip's id: none may change it or show it
test('no tool lets one person read or change another person\'s trip', async () => {
  const ana = await connect(srv.url, await token('user_ana2'));
  const ben = await connect(srv.url, await token('user_ben2'));
  const t = (await ana.callTool({ name: 'create_trip', arguments: { ...THAILAND_TRIP, name: 'Ana secret trip' } })).structuredContent.trip;
  const before = JSON.stringify((await ana.callTool({ name: 'open_planner', arguments: { trip_id: t.id } })).structuredContent.trip);
  const { tools } = await ben.listTools();
  const withTrip = tools.filter((x) => x.inputSchema?.properties?.trip_id);
  assert.ok(withTrip.length >= 10, `only ${withTrip.length} tools take a trip id`);
  // Plausible values for whatever else a tool asks for, so a call gets past the input check to the ownership check
  const guess = (k, p) => (p.enum ? p.enum[0] : p.type === 'boolean' ? true : p.type === 'number' || p.type === 'integer' ? 1
    : p.type === 'array' ? [] : p.type === 'object' ? {} : /date|start/.test(k) ? THAILAND_TRIP.start : k === 'leg_key' ? KBV_BKK : /url|link/.test(k) ? 'https://example.com' : 'x');
  for (const tool of withTrip) {
    const props = tool.inputSchema.properties;
    const args = { trip_id: t.id };
    for (const k of tool.inputSchema.required || []) if (k !== 'trip_id') args[k] = guess(k, props[k]);
    const r = await ben.callTool({ name: tool.name, arguments: args });
    assert.doesNotMatch(JSON.stringify(r), /Ana secret trip/, `${tool.name} showed someone else's trip`);
  }
  const after_ = (await ana.callTool({ name: 'open_planner', arguments: { trip_id: t.id } })).structuredContent.trip;
  assert.ok(after_, 'the trip still exists');
  assert.equal(JSON.stringify(after_), before, 'the trip is unchanged');
  await ana.close(); await ben.close();
});

test('a pinned sight is read back against the caller\'s own trips only', async () => {
  const ana = await connect(srv.url, await token('user_ana_picks'));
  const ben = await connect(srv.url, await token('user_ben_picks'));
  const tool = (c, name, args = {}) => c.callTool({ name, arguments: args });
  await tool(ben, 'plan_new_trip', { reset: true, country: 'Italy', adults: 2, min_nights: 4, max_nights: 4, focus: [{ country: 'Italy', area: 'Rome', airports: ['FCO', 'CIA'] }] });
  const made = (await tool(ben, 'start_trip_without_flights')).structuredContent;
  assert.equal(made.trip.undated, true);
  const day = made.stops[0].arrive, pick = { name: 'Pantheon', kind: 'activity', why: 'The best kept Roman temple', source_url: 'https://en.wikipedia.org/wiki/Pantheon,_Rome', status: 'keep' };
  for (const c of [ana, ben]) {
    await tool(c, 'save_local_picks', { place: 'Rome', picks: [pick] });
    await tool(c, 'plan_local_picks', { place: 'Rome', choices: [{ name: 'Pantheon', date: day, slot: 'morning' }] });
  }
  assert.match((await tool(ben, 'get_local_picks', { place: 'Rome' })).content[0].text, /kept, Day 1 morning/);
  const hers = (await tool(ana, 'get_local_picks', { place: 'Rome' })).content[0].text;
  assert.match(hers, new RegExp(`kept, ${day} morning`), 'Ben\'s trip without dates does not number Ana\'s days');
  assert.doesNotMatch(hers, /Day \d/);
  await ana.close(); await ben.close();
});

test('two people with a trip to the same town: a ticket, a choice or new dates of one change nothing at the other’s places', async () => {
  const ana = await connect(srv.url, await token('user_ana_town'));
  const ben = await connect(srv.url, await token('user_ben_town'));
  const tool = async (c, name, args = {}) => { const r = await c.callTool({ name, arguments: args }); assert.ok(!r.isError, r.content[0].text); return r.structuredContent; };
  const pick = (name, kind = 'activity') => ({ name, kind, why: 'Worth it.', source_url: 'https://example.com/a' });
  const places = async (c) => (await tool(c, 'get_local_picks', { place: 'Rome' })).picks, of = async (c, name) => (await places(c)).find((p) => p.name === name);
  // hers has no dates yet, his has: both stay on the same days for now
  await tool(ana, 'plan_new_trip', { reset: true, country: 'Italy', adults: 2, min_nights: 4, max_nights: 4, focus: [{ country: 'Italy', area: 'Rome', airports: ['FCO', 'CIA'] }] });
  const { trip: hers } = await tool(ana, 'start_trip_without_flights'), day = (n) => addDays(hers.start, n);
  await tool(ben, 'create_trip', { name: 'Rome', start: hers.start, adults: 2, stops: [{ place: 'Rome', nights: 4, lat: 41.9028, lon: 12.4964 }] });
  for (const c of [ana, ben]) {
    await tool(c, 'save_local_picks', { place: 'Rome', picks: [pick('Colosseum'), pick('Pantheon', 'other')] });
    await tool(c, 'plan_local_picks', { place: 'Rome', choices: [{ name: 'Pantheon', status: 'keep', date: day(1), slot: 'morning' }] });
  }
  const his = JSON.stringify(await places(ben));
  // her ticket keeps her idea, her choice moves her sight, and her trip gets its dates
  await tool(ana, 'save_activity', { trip_id: hers.id, place: 'Rome', name: 'Skip the line: Colosseum tickets', date: day(1), booked: true });
  await tool(ana, 'save_activity', { trip_id: hers.id, place: 'Rome', name: 'Castel Sant’Angelo', date: day(2), booked: true });
  await tool(ana, 'plan_local_picks', { place: 'Rome', choices: [{ name: 'Pantheon', date: day(3), slot: 'afternoon' }] });
  await tool(ana, 'update_trip', { trip_id: hers.id, start: day(9) });
  assert.equal((await of(ana, 'Colosseum')).status, 'keep');
  assert.equal((await of(ana, 'Pantheon')).date, day(12));
  assert.equal(JSON.stringify(await places(ben)), his, 'his are as they were');
  // a sight only she has a ticket for stays an idea with him, and her trip takes no ticket of his
  await tool(ben, 'save_local_picks', { place: 'Rome', picks: [pick('Castel Sant’Angelo')] });
  assert.ok(!(await of(ben, 'Castel Sant’Angelo')).status);
  const refused = await ben.callTool({ name: 'save_activity', arguments: { trip_id: hers.id, place: 'Rome', name: 'Pantheon', date: day(10) } });
  assert.ok(refused.isError);
  const kept = JSON.stringify(await places(ben));
  await tool(ana, 'delete_my_data', { confirm: true });
  assert.equal(JSON.stringify(await places(ben)), kept, 'and her account gone leaves his');
  await ana.close(); await ben.close();
});
