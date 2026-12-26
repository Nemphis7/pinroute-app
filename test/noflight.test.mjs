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

test('flying there from nowhere known is said in "Still open", also on a route that ends at a stop with no nights, until the airport is given', async () => {
  await call('plan_new_trip', { reset: true, country: 'Thailand', adults: 2, free_from: addDays(START, 40), free_until: addDays(START, 52), min_nights: 10, max_nights: 12 });
  const id = (await call('start_trip_without_flights', {})).structuredContent.trip.id;
  const FROM = /Still open: where they fly from \(update_trip home_airport/;
  const open = async () => (await call('open_planner', { trip_id: id })).content[0].text;
  await call('update_trip', { trip_id: id, getting_there: 'fly' });
  assert.match(await open(), FROM);
  await call('update_trip', { trip_id: id, stops: [{ place: 'Chiang Mai', nights: 5 }, { place: 'Bangkok', nights: 5 }, { place: 'Bangkok', nights: 0 }] });
  assert.match(await open(), FROM);
  const r = await call('update_trip', { trip_id: id, home_airport: 'cgn' });
  assert.match(await open(), /Still open: flight Cologne → Chiang Mai/);
  assert.deepEqual(r.structuredContent.legs.filter((l) => l.kind === 'out' || l.kind === 'home').map((l) => [l.kind, l.from, l.to]), [['out', 'CGN', 'CNX'], ['home', 'BKK', 'CGN']]);
});

test('a home airport with a code no airport has is refused, and the trip stays as it was', async () => {
  const stops = [{ place: 'Rome', nights: 4, airport: 'FCO', lat: 41.9, lon: 12.5 }];
  const made = await call('create_trip', { name: 'Rome', start: addDays(START, 40), adults: 2, home_airport: 'LON', stops });
  assert.equal(made.isError, true);
  assert.match(made.content[0].text, /^No airport with the code LON\. Use an airport's own code/);
  const id = (await call('create_trip', { name: 'Rome', start: addDays(START, 40), adults: 2, home_airport: 'LHR', stops })).structuredContent.trip.id;
  const bad = await call('update_trip', { trip_id: id, name: 'Roma', home_airport: 'xxx' });
  assert.equal(bad.isError, true);
  assert.match(bad.content[0].text, /No airport with the code XXX/);
  const t = (await call('open_planner', { trip_id: id })).structuredContent.trip;
  assert.deepEqual([t.name, t.home], ['Rome', 'LHR']);
});
