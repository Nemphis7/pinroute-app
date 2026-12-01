// The starting routes on a trip: saved as route options when a trip starts from a flight to a country that has them,
// fitted to the flights, refitted when the fare changes, left alone once Claude has suggested its own.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, connect, addDays, START } from './helpers.mjs';
import { findDest } from '../src/discover.mjs';

let srv, client;
before(async () => { srv = await startServer(); client = await connect(srv.url); });
after(async () => { await client.close(); srv.server.close(); });
const call = async (name, args = {}) => client.callTool({ name, arguments: args });
const fare = (country, to, nights, extra = {}) => ({ from: 'FRA', to, depart: addDays(START, 40), return: addDays(START, 40 + nights), price: 900, currency: 'EUR', airline: 'Lufthansa', source: 'Kiwi.com', ...extra });
async function tripFrom(country, deal) {
  await call('plan_new_trip', { reset: true, way: 'prompt', country });
  const r = await call('save_flight_deals', { country, deals: [deal] });
  return (await call('start_trip_from_flight', { deal_id: r.structuredContent.deals[0].id })).structuredContent;
}

test('a trip from a flight to Japan starts with route options fitted to its nights, flights and month', async () => {
  const t = await tripFrom('Japan', fare('Japan', 'HND', 14));
  assert.ok(t.options.length >= 2 && t.options.length <= 3);
  for (const o of t.options) {
    assert.equal(o.nights, 14, `${o.name} uses all the nights`);
    assert.ok(o.starter && o.scene && o.sky, `${o.name} carries its picture and says it is a starting route`);
    assert.equal(o.stops[0].iata, 'HND');
  }
  assert.ok(t.options.every((o) => !o.current), 'none is the route until one is chosen');
  const chosen = await call('choose_route', { trip_id: t.trip.id, option: 'A' });
  assert.match(chosen.content[0].text, /now follows option A/);
});

test('a short trip, a country without routes and a focus area get no starting routes', async () => {
  assert.equal((await tripFrom('Japan', fare('Japan', 'HND', 4))).options.length, 0);
  assert.equal((await tripFrom('Vietnam', fare('Vietnam', 'SGN', 14))).options.length, 0, 'Vietnam has none yet');
  await call('plan_new_trip', { reset: true, way: 'prompt', country: 'Italy' });
  await call('plan_new_trip', { focus: [{ country: 'Italy', area: 'Sicily', airports: ['CTA', 'PMO'] }] });
  const r = await call('save_flight_deals', { country: 'Italy', deals: [fare('Italy', 'CTA', 10)] });
  const sicily = (await call('start_trip_from_flight', { deal_id: r.structuredContent.deals[0].id })).structuredContent;
  assert.equal(sicily.options.length, 0, 'a trip to Sicily is not given Rome, Florence and Venice');
});

test('a different fare refits the starting routes; routes Claude suggested stay as they are', async () => {
  const jp = findDest('Japan').id;
  await call('plan_new_trip', { reset: true, way: 'prompt', country: 'Japan' });
  const r = await call('save_flight_deals', { country: 'Japan', deals: [fare('Japan', 'HND', 14), fare('Japan', 'HND', 10, { depart: addDays(START, 60), return: addDays(START, 70) })] });
  const deals = r.structuredContent.deals;
  const t = (await call('start_trip_from_flight', { deal_id: deals[0].id })).structuredContent;
  const other = deals.find((d) => d.id !== deals[0].id);
  const moved = (await call('set_trip_fare', { trip_id: t.trip.id, deal_id: other.id })).structuredContent;
  const nights = moved.stops.reduce((n, s) => n + s.nights, 0);
  assert.ok(moved.options.length >= 2 && moved.options.every((o) => o.nights === nights && o.starter), 'refitted to the new nights');
  const mine = await call('suggest_routes', { trip_id: t.trip.id, options: [{ name: 'Mine', stops: moved.stops.map((s) => ({ place: s.place, nights: s.nights, airport: s.iata, lat: s.lat, lon: s.lon })) }] });
  assert.equal(mine.structuredContent.options.length, 1, 'suggest_routes replaces the starting routes');
  const back = (await call('set_trip_fare', { trip_id: t.trip.id, deal_id: deals[0].id })).structuredContent;
  assert.deepEqual(back.options.map((o) => o.name), ['Mine'], 'Claude\'s own options are not replaced');
  assert.ok(jp);
});
