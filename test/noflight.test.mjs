// A traveller who needs no flight: the trip starts from the draft with no airport and no fare.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, connect, addDays, START } from './helpers.mjs';

let srv, client;
before(async () => { srv = await startServer(); client = await connect(srv.url); });
after(async () => { await client.close(); srv.server.close(); });
const call = async (name, args = {}) => client.callTool({ name, arguments: args });

test('a trip starts without a flight or a departure airport', async () => {
  const d = await call('plan_new_trip', { reset: true, country: 'Austria', adults: 2, free_from: addDays(START, 30), free_until: addDays(START, 36), min_nights: 4, max_nights: 6 });
  assert.match(d.content[0].text + JSON.stringify(d.structuredContent.warnings || ''), /start_trip_without_flights/);
  const r = await call('start_trip_without_flights', {});
  assert.ok(!r.isError, r.content[0].text);
  const t = r.structuredContent.trip;
  assert.equal(t.start, addDays(START, 30));
  const stops = r.structuredContent.stops;
  assert.equal(stops.length, 1);
  assert.equal(t.country, 'Austria');
  assert.equal(stops[0].nights, 6);
  assert.equal(r.structuredContent.legs.filter((l) => l.mode === 'flight').length, 0);
  assert.ok(!t.ticket && !t.home);
  assert.match(r.content[0].text, /without flights/);
});

test('without a country it says what to do', async () => {
  await call('plan_new_trip', { reset: true, adults: 1 });
  const r = await call('start_trip_without_flights', {});
  assert.equal(r.isError, true);
  assert.match(r.content[0].text, /country/);
});

test('without dates it starts a trip with numbered days, never made-up dates', async () => {
  await call('plan_new_trip', { reset: true, country: 'Austria', adults: 1 });
  const r = await call('start_trip_without_flights', {});
  assert.ok(!r.isError, r.content[0].text);
  assert.equal(r.structuredContent.trip.undated, true);
  assert.match(r.content[0].text, /no dates yet/);
});

test('a short trip is routed at once, the country can be given by name, and the draft is marked made', async () => {
  await call('plan_new_trip', { reset: true, adults: 2, children: [6], free_from: addDays(START, 30), free_until: addDays(START, 32), min_nights: 2, max_nights: 3, budget: 500 });
  const r = await call('start_trip_without_flights', { country: 'austria' });
  assert.ok(!r.isError, r.content[0].text);
  assert.equal(r.structuredContent.stops[0].nights, 2);
  assert.equal(r.structuredContent.trip.routed, true);
  assert.deepEqual(r.structuredContent.trip.children, [6]);
  assert.equal(r.structuredContent.trip.budget, 500);
  const bad = await call('start_trip_without_flights', { country: 'Atlantis' });
  assert.equal(bad.isError, true);
});
