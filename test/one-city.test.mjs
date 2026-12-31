// A one-city request starts in the city it names, and the planner's own day plan for a stay is said back to the AI.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { generateKeyPair, exportJWK, SignJWT } from 'jose';
import { startServer, connect } from './helpers.mjs';
import { namedPlace } from '../src/app.mjs';
import { stopPlan } from '../ui/days.js';

let srv, client;
before(async () => { srv = await startServer(); client = await connect(srv.url); });
after(async () => { await client.close(); srv.server.close(); });
const call = async (name, args = {}) => client.callTool({ name, arguments: args });
const start = async (wishes, nights = 4) => {
  await call('plan_new_trip', { reset: true, country: 'Italy', adults: 2, wishes, min_nights: nights, max_nights: nights });
  const r = await call('start_trip_without_flights', {});
  assert.ok(!r.isError, r.content[0].text);
  return r;
};
const pick = (name, kind, why, lat, lon, extra = {}) => ({ name, kind, why, lat, lon, source_url: 'https://en.wikipedia.org/wiki/Florence', ...extra });
const FLORENCE = [pick('Uffizi Gallery', 'activity', 'Book ahead, go early', 43.768, 11.255), pick('Duomo dome climb', 'activity', 'Timed tickets', 43.773, 11.256),
  pick('Piazzale Michelangelo', 'view', 'Best at sunset', 43.763, 11.265), pick('Siena day trip', 'activity', 'An hour by bus', 43.318, 11.331, { day_trip: true })];

test('the one place the words name, as whole words; none or two keep today\'s start', () => {
  assert.equal(namedPlace('IT', 'Italy', 'Make me a day-by-day itinerary for 5 days in Florence')?.name, 'Florence');
  assert.equal(namedPlace('IT', 'Italy', '5 days in florence')?.name, 'Florence', 'any case');
  assert.equal(namedPlace('IT', 'Italy', '5 days in Rome with a day trip to Pompeii')?.name, 'Rome', 'a single sight is no place to start');
  assert.equal(namedPlace('IT', 'Italy', 'A week at Lake Como')?.name, 'Lake Como');
  assert.equal(namedPlace('PT', 'Portugal', 'a long weekend in Lisbon')?.name, 'Lisbon');
  assert.equal(namedPlace('IT', 'Italy', 'Four days in the city of Florence')?.name, 'Florence');
  for (const just of ['Florence', 'Florence, 5 days', '5 days Florence', 'florence - a long weekend']) assert.equal(namedPlace('IT', 'Italy', just)?.name, 'Florence', just);
  assert.equal(namedPlace('PL', 'Poland', '3 days in Lodz')?.name, 'Łódź', 'Ł is L');
  for (const words of ['5 days in Mon island', '5 days in Møn island']) assert.equal(namedPlace('DK', 'Denmark', words)?.name, 'Møn island', words);
  assert.equal(namedPlace('IT', 'Italy', 'Italy road trip'), null);
  assert.equal(namedPlace('IT', 'Italy', 'Tuscany for wine and food'), null, 'a region is no place');
  assert.equal(namedPlace('IT', 'Italy', 'After Romania, a week of Italy'), null, '"Rome" is not in "Romania"');
  assert.equal(namedPlace('IT', 'Italy', 'Florence and Rome'), null, 'two places');
  assert.equal(namedPlace('FR', 'France', 'A nice slow trip around France'), null, 'an everyday word');
  assert.equal(namedPlace('FR', 'France', '5 days in Nice')?.name, 'Nice');
  assert.equal(namedPlace('ID', 'Indonesia', 'Solo trip with beaches'), null);
});

test('a city named along the way, a person, or an everyday word is no one-city trip', () => {
  const none = [
    // a trip that travels around and names where it starts or passes
    ['GR', 'Greece', 'Island hopping from Athens'], ['DE', 'Germany', 'Road trip from Munich through Bavaria'],
    ['VN', 'Vietnam', 'Two weeks in Vietnam, flying into Hanoi'], ['JP', 'Japan', 'Two weeks, Tokyo first'],
    ['IT', 'Italy', 'A week in Florence, then the coast'], ['IT', 'Italy', 'Backpacking, starting in Florence'],
    // people and everyday words that are also places on the list
    ['ZA', 'South Africa', 'Safari, wilderness and wine'], ['BG', 'Bulgaria', 'A sunny beach holiday'], ['MX', 'Mexico', 'Tacos, tequila and beaches'],
    ['BS', 'Bahamas', 'paradise island getaway'], ['FJ', 'Fiji', 'Coral coast resort'], ['PA', 'Panama', 'Me and David want beaches'],
    ['FR', 'France', 'A week with my aunt Lourdes'], ['CA', 'Canada', 'Victoria and I want mountains'], ['UY', 'Uruguay', 'Mercedes and I love wine'],
    ['NZ', 'New Zealand', 'Nelson Lakes and Abel Tasman'], ['NZ', 'New Zealand', 'A week in Nelson with Hamilton friends'],
    // two places, the first an everyday word at the start of the sentence
    ['FR', 'France', 'Nice and Cannes'], ['HR', 'Croatia', 'Split and Hvar'],
  ];
  for (const [cc, country, words] of none) assert.equal(namedPlace(cc, country, words), null, words);
  assert.equal(namedPlace('FR', 'France', 'A week in Lourdes')?.name, 'Lourdes', 'with "in" and its capital it is the place');
});

test('5 days in Florence without a focus starts in Florence, with no must-see list to choose from', async () => {
  const r = await start('Make me a day-by-day itinerary for 5 days in Florence');
  const t = r.content[0].text;
  assert.equal(r.structuredContent.stops.length, 1);
  assert.equal(r.structuredContent.stops[0].place, 'Florence');
  assert.equal(r.structuredContent.trip.name, 'Florence · 5 days');
  assert.match(t, /4 nights in Florence/);
  assert.doesNotMatch(t, /Must-see places|which places they want|Rome/);
});

test('an Italy road trip, one naming a city along the way, or a long stay starts as today: the main city and the country\'s must-see places', async () => {
  for (const [wishes, nights] of [['Italy road trip', 6], ['Coming over from Romania, a week of Italy', 6], ['Road trip from Florence', 4], ['A week in Florence', 7]]) {
    const r = await start(wishes, nights);
    assert.equal(r.structuredContent.stops[0].place, 'Rome', wishes);
    assert.match(r.content[0].text, /Must-see places in Italy/, wishes);
  }
});

test('save_local_picks and get_local_picks say the planner\'s own days for a stay', async () => {
  const made = await start('5 days in Florence');
  const s = (await call('save_local_picks', { place: 'Florence', picks: FLORENCE })).content[0].text;
  assert.match(s, /^4 local picks saved for Florence\. The planner in the chat shows the things to see as photos on the map of Florence, for the traveller to tap the ones they want; plan_local_picks keeps the ones they name in the chat\.\nSuggested days for Florence, much as the planner lays them out \(until the traveller changes them\): Day 1: /);
  assert.match(s, /Day 1: morning Uffizi Gallery/);
  assert.match(s, /Day \d: all day Siena day trip/);
  assert.match(s, /plan_local_picks/);
  assert.doesNotMatch(s, /\d{4}-\d{2}-\d{2}/, 'a trip without dates says no stand-in date');
  // with no tours being looked up, the layout the planner shows, from the same view
  const v = (await call('open_planner', { trip_id: made.structuredContent.trip.id })).structuredContent;
  const days = stopPlan(v, v.stops[0]).days;
  for (const d of days) for (const slot of ['morning', 'afternoon', 'evening']) for (const p of d.slots[slot]) assert.match(s, new RegExp(`Day ${d.i + 1}: [^/]*${p.name}`));
  const g = (await call('get_local_picks', { place: 'florence' })).content[0].text;
  assert.match(g, /Suggested days for Florence[^\n]*Day 1: morning Uffizi Gallery/);
});

test('a place that is no stay on a trip gets no days', async () => {
  const s = (await call('save_local_picks', { place: 'Lisbon', picks: [pick('Belém Tower', 'activity', 'Go early', 38.692, -9.216)] })).content[0].text;
  assert.equal(s, '1 local picks saved for Lisbon.');
  assert.equal((await call('get_local_picks', { place: 'Lisbon' })).content[0].text, 'Belém Tower (activity): Go early');
});

test('one person\'s stay gives another person no days for the same place', async () => {
  // two signed-in people, with tokens from a stand-in sign-in service (as in auth.test.mjs)
  const keys = await generateKeyPair('RS256'), jwk = { ...(await exportJWK(keys.publicKey)), kid: 'k1', alg: 'RS256', use: 'sig' };
  let issuer;
  const idp = createServer((req, res) => {
    const send = (o) => res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(o));
    if (req.url === '/.well-known/oauth-authorization-server') return send({ issuer, jwks_uri: `${issuer}/jwks` });
    if (req.url === '/jwks') return send({ keys: [jwk] });
    res.writeHead(404).end();
  });
  await new Promise((r) => idp.listen(0, '127.0.0.1', r));
  issuer = `http://127.0.0.1:${idp.address().port}`;
  const PUBLIC = 'https://pinroute.test', s = await startServer(null, { AUTH_ISSUER: issuer, PUBLIC_URL: PUBLIC });
  const token = (sub) => new SignJWT({}).setProtectedHeader({ alg: 'RS256', kid: 'k1' }).setIssuer(issuer).setAudience(`${PUBLIC}/mcp`).setSubject(sub).setIssuedAt().setExpirationTime('10m').sign(keys.privateKey);
  const a = await connect(s.url, await token('user_anna')), b = await connect(s.url, await token('user_ben'));
  try {
    const as = (c) => async (name, args = {}) => { const r = await c.callTool({ name, arguments: args }); assert.ok(!r.isError, r.content[0].text); return r.content[0].text; };
    const A = as(a), B = as(b);
    await A('plan_new_trip', { reset: true, country: 'Italy', adults: 2, wishes: '5 days in Florence', min_nights: 4, max_nights: 4 });
    await A('start_trip_without_flights');
    assert.match(await A('save_local_picks', { place: 'Florence', picks: FLORENCE }), /Suggested days for Florence/);
    assert.equal(await B('get_local_picks', { place: 'Florence' }), 'No local picks saved for Florence yet.');
    const saved = await B('save_local_picks', { place: 'Florence', picks: FLORENCE.slice(0, 2) });
    assert.equal(saved, '2 local picks saved for Florence.');
    assert.doesNotMatch(await B('get_local_picks', { place: 'Florence' }), /Suggested days|Day \d/);
    assert.match(await A('get_local_picks', { place: 'Florence' }), /Suggested days for Florence/, 'the first person still has theirs');
  } finally { await a.close(); await b.close(); s.server.close(); idp.close(); }
});
