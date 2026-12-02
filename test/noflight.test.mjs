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
  assert.ok(stops[0].nights >= 1 && stops[0].nights <= 6);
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
