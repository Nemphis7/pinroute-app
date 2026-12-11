// A stop given by name alone, when towns in several countries share the name: the one in the trip's own countries is
// meant (Lagos in the Algarve on a Portugal trip, not Lagos in Nigeria), for any country and any traveller.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, connect, START } from './helpers.mjs';
import { resolvePlace, countryOf, km } from '../src/geo.mjs';

let srv, client;
before(async () => { srv = await startServer(); client = await connect(srv.url); });
after(async () => { await client.close(); srv.server.close(); });
const call = async (name, args = {}) => client.callTool({ name, arguments: args });
const LAGOS_PT = { lat: 37.1, lon: -8.67 };

test('a name is looked for in the given countries first, and found as before without them', () => {
  assert.equal(resolvePlace('Lagos').region, 'Nigeria');
  const pt = resolvePlace('Lagos', null, { countries: ['PT'] });
  assert.ok(km(pt, LAGOS_PT) < 30 && countryOf(pt.iata) === 'PT' && pt.region === 'Portugal', JSON.stringify(pt));
  assert.equal(resolvePlace('Lagos', null, { countries: ['NG'] }).region, 'Nigeria');
  // A city with an airport there, where Got a Plan has no place of that name
  assert.equal(resolvePlace('Valencia').region, 'Spain');
  assert.equal(resolvePlace('Valencia', null, { countries: ['VE'] }).region, 'Venezuela');
  // Typed without its accent
  assert.ok(Number.isFinite(resolvePlace('Evora', null, { countries: ['PT'] }).lat));
  // A place the trip's countries do not have is found where it is, and an airport or a position given still decides
  assert.equal(resolvePlace('Seville', null, { countries: ['PT'] }).region, 'Spain');
  assert.equal(resolvePlace('Lagos', 'LOS', { countries: ['PT'] }).region, 'Nigeria');
  assert.equal(resolvePlace('Lagos', null, { lat: 6.45, lon: 3.39, countries: ['PT'] }).region, 'Nigeria');
  // The city of that name, not one that only starts with it
  assert.equal(resolvePlace('Porto', null, { countries: ['BR'] }).iata, resolvePlace('Porto').iata);
  // Thailand's own names keep their looser match, on a trip that goes on to another country too
  assert.equal(resolvePlace('Nan', null, { countries: ['TH', 'CN'] }).placeId, resolvePlace('Nan').placeId);
  assert.ok(resolvePlace('Nan').placeId);
  assert.equal(resolvePlace('Koh Lanta Yai', null, { countries: ['TH'] }).placeId, resolvePlace('Koh Lanta Yai').placeId);
});

test('route options and a new route on a Portugal trip keep Lagos in Portugal', async () => {
  const made = await call('create_trip', { name: 'Portugal', start: START, adults: 2, stops: [{ place: 'Lisbon', nights: 4 }, { place: 'Porto', nights: 3 }] });
  const id = made.structuredContent.trip.id;
  const r = await call('suggest_routes', { trip_id: id, options: [
    { name: 'South first', stops: [{ place: 'Lisbon', nights: 3 }, { place: 'Lagos', nights: 2 }, { place: 'Porto', nights: 2 }] },
    { name: 'North first', stops: [{ place: 'Porto', nights: 3 }, { place: 'Lisbon', nights: 2 }, { place: 'Lagos', nights: 2 }] }] });
  assert.ok(!r.isError, r.content[0].text);
  for (const o of r.structuredContent.options) {
    const lagos = o.stops.find((x) => x.place === 'Lagos');
    assert.ok(km(lagos, LAGOS_PT) < 30, `${o.name}: ${JSON.stringify(lagos)}`);
  }
  assert.match(r.content[0].text, /Read by the trip's country: Lagos as the one in Portugal \(FAO\), not Nigeria\. If another was meant/);
  assert.equal(r.content[0].text.match(/Lagos as the one/g).length, 1);
  const u = await call('update_trip', { trip_id: id, stops: [{ place: 'Lisbon', nights: 4 }, { place: 'Lagos', nights: 3 }] });
  assert.ok(km(u.structuredContent.stops[1], LAGOS_PT) < 30, JSON.stringify(u.structuredContent.stops[1]));
});

test('a new trip reads a bare name by the stops that came with an airport or a position', async () => {
  const r = await call('create_trip', { name: 'Algarve', start: START, adults: 2, stops: [{ place: 'Faro', airport: 'FAO', nights: 2 }, { place: 'Lagos', nights: 3 }] });
  assert.ok(km(r.structuredContent.stops[1], LAGOS_PT) < 30, JSON.stringify(r.structuredContent.stops[1]));
  // Names alone: the country most of them are in
  const all = await call('create_trip', { name: 'Portugal by names', start: START, adults: 2, stops: [{ place: 'Lisbon', nights: 3 }, { place: 'Lagos', nights: 2 }, { place: 'Porto', nights: 2 }, { place: 'Seville', nights: 2 }] });
  assert.ok(km(all.structuredContent.stops[1], LAGOS_PT) < 30, JSON.stringify(all.structuredContent.stops[1]));
  assert.equal(all.structuredContent.stops[3].region, 'Spain');
  // With nothing to go by, the name is read as before and the reply says the airport was guessed
  const bare = await call('create_trip', { name: 'Lagos', start: START, adults: 1, stops: [{ place: 'Lagos', nights: 3 }] });
  assert.match(bare.content[0].text, /Airport guessed from the name only: Lagos \(LOS\)/);
});

test('a route sent again keeps each stop where it was, and a name read by country is said', async () => {
  // Kyoto came with its own position and airport; sent again by name only it stays there
  const made = await call('create_trip', { name: 'Japan', start: START, adults: 2, home_airport: 'MUC', stops: [{ place: 'Tokyo', nights: 4 }, { place: 'Kyoto', lat: 35.0, lon: 135.75, airport: 'ITM', nights: 3 }] });
  const before = made.structuredContent.stops.map((x) => [x.iata, x.lat, x.lon]);
  const again = await call('update_trip', { trip_id: made.structuredContent.trip.id, stops: [{ place: 'Tokyo', nights: 5 }, { place: 'Kyoto', nights: 3 }] });
  assert.deepEqual(again.structuredContent.stops.map((x) => [x.iata, x.lat, x.lon]), before);
  assert.doesNotMatch(again.content[0].text, /Read by the trip's country/);
  // A namesake in the trip's country is taken, and the reply says which, so the assistant can check
  const ca = await call('create_trip', { name: 'Canada', start: START, adults: 2, stops: [{ place: 'Toronto', airport: 'YYZ', nights: 3 }, { place: 'Montreal', airport: 'YUL', nights: 3 }] });
  const lon = await call('update_trip', { trip_id: ca.structuredContent.trip.id, stops: [{ place: 'Toronto', nights: 3 }, { place: 'London', nights: 1 }, { place: 'Montreal', nights: 3 }] });
  assert.match(lon.content[0].text, /Read by the trip's country: London as the one in Canada \(\w{3}\), not United Kingdom/);
});
