// What strangers ran into in December 2026: the trip's flights, rides, countries and estimates as the traveller sees them.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, connect, addDays, START } from './helpers.mjs';

let srv, client;
before(async () => { srv = await startServer(); client = await connect(srv.url); });
after(async () => { await client.close(); srv.server.close(); });
const raw = (name, args = {}) => client.callTool({ name, arguments: args });
const call = async (name, args = {}) => { const r = await raw(name, args); assert.ok(!r.isError, r.content?.[0]?.text); return r; };
const view = async (name, args) => (await call(name, args)).structuredContent;
const said = (r) => r.content[0].text;
const leg = (v, kind) => v.legs.find((l) => l.kind === kind);

// A trip started from a return fare, as the planner starts it; further fares are saved beside it
async function fromFare(country, fare, more = []) {
  await call('plan_new_trip', { reset: true, country, free_from: START, free_until: addDays(START, 40), min_nights: 5, max_nights: 20, home_airports: [fare.from], adults: 2 });
  const deal = (x) => ({ airline: 'Test Air', currency: 'EUR', source: 'Kiwi.com', depart: START, return: addDays(START, 14), price: 1500, ...x });
  const { deals } = await view('save_flight_deals', { country, deals: [fare, ...more].map(deal) });
  const id = (x) => deals.find((d) => d.to === x.to && d.depart === (x.depart || START)).id;
  const v = await view('start_trip_from_flight', { deal_id: id(fare) });
  return { v, id: v.trip.id, more: more.map(id) };
}

test('a suggested route that names the city\'s other airport keeps the flights of the fare', async () => {
  const { id } = await fromFare('Japan', { from: 'YYZ', to: 'NRT', back_from: 'KIX', price: 2890 });
  const TOKYO = { place: 'Tokyo', airport: 'HND', lat: 35.6812, lon: 139.7671 }, OSAKA = { place: 'Osaka', airport: 'ITM', lat: 34.6937, lon: 135.5023 };
  const KYOTO = { place: 'Kyoto', airport: 'ITM', lat: 35.0116, lon: 135.7681, nights: 5 };
  const stops = [{ ...TOKYO, nights: 6 }, KYOTO, { ...OSAKA, nights: 3 }];
  const s = await view('suggest_routes', { trip_id: id, options: [{ name: 'Classic', stops }] });
  assert.deepEqual([s.options[0].stops[0].iata, s.options[0].stops[2].iata], ['NRT', 'KIX']);
  assert.equal(s.options[0].stops[1].iata, 'ITM', 'a stop in between has the airport it was given');
  const r = await call('choose_route', { trip_id: id, option: 'A' }), v = r.structuredContent;
  assert.doesNotMatch(said(r), /no longer on it/);
  assert.ok(leg(v, 'out').chosen && leg(v, 'home').chosen, 'both flights stay chosen');
  assert.equal(leg(v, 'out').chosen.price, 2890);
  // The same with update_trip, and a town that is not the fare's keeps its own airport
  const u = await view('update_trip', { trip_id: id, stops });
  assert.ok(leg(u, 'out').chosen && leg(u, 'home').chosen);
  const far = await view('update_trip', { trip_id: id, stops: [{ place: 'Sapporo', airport: 'CTS', lat: 43.06, lon: 141.35, nights: 6 }, KYOTO, { ...OSAKA, nights: 3 }] });
  assert.equal(far.stops[0].iata, 'CTS');
});

test('a flight picked on its own gives way when the traveller changes the stop\'s airport', async () => {
  const stops = [{ place: 'Tokyo', airport: 'NRT', lat: 35.6812, lon: 139.7671, nights: 6 }];
  const v = await view('create_trip', { name: 'Tokyo', start: START, adults: 2, home_airport: 'FRA', stops });
  await call('choose_flight', { trip_id: v.trip.id, leg_key: leg(v, 'out').key, summary: 'LH 1, 10:00 FRA → 06:00 NRT (+1)', price: 900, currency: 'EUR' });
  const u = await view('update_trip', { trip_id: v.trip.id, stops: [{ ...stops[0], airport: 'HND' }] });
  assert.equal(u.stops[0].iata, 'HND');
});
