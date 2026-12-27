// The other airports a traveller can leave from stay on the trip, and a cheaper fare saved from one of them shows.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, connect, addDays, START } from './helpers.mjs';
import { cheaperFrom } from '../src/discover.mjs';

let srv, client;
before(async () => { srv = await startServer(); client = await connect(srv.url); });
after(async () => { await client.close(); srv.server.close(); });
const call = async (name, args = {}) => { const r = await client.callTool({ name, arguments: args }); assert.ok(!r.isError, r.content?.[0]?.text); return r; };
const D = addDays(START, 40), E = addDays(D, 10);
const fare = (from, price, more = {}) => ({ from, to: 'HND', depart: D, return: E, price, currency: 'EUR', adults: 2, airline: 'ANA', source: 'kiwi', ...more });
const draft = (homes = ['CGN', 'DUS', 'FRA']) => call('plan_new_trip', { reset: true, country: 'Japan', free_from: D, free_until: addDays(D, 20), min_nights: 10, max_nights: 10, home_airports: homes, adults: 2 });
const also = (v) => (v.trip.alsoFrom || []).map((a) => a.code);
const planner = async (id) => call('open_planner', { trip_id: id });

test('only the same dates and airports count, 5% cheaper at least, and nothing booked or picked on its own', () => {
  const trip = { adults: 2, alsoFrom: ['DUS'] }, ls = [{ kind: 'out', from: 'CGN', to: 'HND', date: '2027-04-06' }, { kind: 'home', from: 'HND', to: 'CGN', date: '2027-04-16' }];
  const f = (id, from, price, more = {}) => ({ id, from, to: 'HND', depart: '2027-04-06', return: '2027-04-16', price, currency: 'EUR', adults: 2, ...more });
  const at = (list, t = trip, l = ls, today = '2027-01-01') => cheaperFrom(t, l, list, today);
  assert.deepEqual([at([f('a', 'CGN', 1200), f('b', 'DUS', 1000)])].map((c) => [c.id, c.pp, c.saves, c.basis]), [['b', 500, 100, 'saved']]);
  assert.equal(at([f('a', 'CGN', 1000), f('b', 'DUS', 970)]), null, 'under 5% is not worth another airport');
  assert.equal(at([f('b', 'DUS', 1000)]).basis, null, 'the only fare there is');
  assert.equal(at([f('b', 'FRA', 100)]), null, 'an airport they did not name');
  assert.equal(at([f('b', 'DUS', 100, { depart: '2027-04-05' })]), null, 'another day');
  assert.equal(at([f('b', 'DUS', 100, { depart: '2027-04-05', arrive: '2027-04-06' })]).id, 'b', 'a night flight landing on the first day');
  assert.equal(at([f('b', 'DUS', 100)], trip, ls, '2027-05-01'), null, 'a fare already gone');
  assert.equal(at([f('b', 'DUS', 100)], trip, [{ ...ls[0], booked: true }, ls[1]]), null);
  assert.equal(at([f('b', 'DUS', 100)], trip, [{ ...ls[0], chosen: { price: 300 } }, ls[1]]), null);
  assert.equal(at([f('b', 'DUS', 100)], { ...trip, ticket: { own: true } }), null);
  assert.equal(at([f('b', 'DUS', 1100, { currency: 'USD' })], { ...trip, ticket: f(null, 'CGN', 2000) }).saves, null, 'no sum across two currencies');
});

test('a trip from a fare keeps the other airports; a cheaper fare from one shows, and taking it swaps them', async () => {
  await draft();
  const [mine] = (await call('save_flight_deals', { country: 'Japan', deals: [fare('CGN', 1400)] })).structuredContent.deals;
  const v = (await call('start_trip_from_flight', { deal_id: mine.id })).structuredContent;
  assert.deepEqual([v.trip.home, also(v)], ['CGN', ['DUS', 'FRA']]);
  assert.equal(v.cheaperFrom, null);
  const [dus] = (await call('save_flight_deals', { country: 'Japan', deals: [fare('DUS', 1200), fare('FRA', 1390)] })).structuredContent.deals.filter((x) => x.from === 'DUS');
  let r = await planner(v.trip.id);
  assert.deepEqual([r.structuredContent.cheaperFrom.id, r.structuredContent.cheaperFrom.city, r.structuredContent.cheaperFrom.saves, r.structuredContent.cheaperFrom.basis], [dus.id, 'Düsseldorf', 100, 'trip']);
  assert.match(r.content[0].text, new RegExp(`Cheaper from another airport they can leave from: Düsseldorf \\(DUS\\) for the trip's own dates, €600 a person on Kiwi.com, €100 less \\(deal id ${dus.id}\\)`));
  r = await call('set_trip_fare', { trip_id: v.trip.id, deal_id: dus.id });
  assert.deepEqual([r.structuredContent.trip.home, also(r.structuredContent), r.structuredContent.cheaperFrom], ['DUS', ['CGN', 'FRA'], null]);
  assert.deepEqual(r.structuredContent.legs.filter((l) => l.mode === 'flight').map((l) => [l.from, l.to]), [['DUS', 'HND'], ['HND', 'DUS']]);
});

test('flights added later: the others stay on the trip, a search is told of them, and a fare from one shows', async () => {
  await draft();
  const made = (await call('start_trip_without_flights', { country: 'Japan' })).structuredContent.trip;
  assert.deepEqual(also({ trip: made }), []);
  const v = (await call('update_trip', { trip_id: made.id, getting_there: 'fly', home_airport: 'CGN' })).structuredContent;
  assert.deepEqual(also(v), ['DUS', 'FRA']);
  assert.match((await planner(made.id)).content[0].text, /They can also leave from Düsseldorf \(DUS\) and Frankfurt am Main \(FRA\)/);
  const out = v.legs.find((l) => l.kind === 'out');
  await call('save_flight_deals', { country: 'Japan', deals: [fare('FRA', 900, { to: out.to })] });
  const c = (await planner(made.id)).structuredContent.cheaperFrom;
  assert.deepEqual([c.from, c.pp, c.basis], ['FRA', 450, null]);
  const said = (await planner(made.id)).content[0].text;
  assert.match(said, /A fare from another airport they can leave from, the only one saved for these flights: Frankfurt am Main \(FRA\)/);
  assert.doesNotMatch(said, /Cheaper from another airport/);
});

test('nothing is said once one of the two flights is booked, or while the trip has no dates', async () => {
  await draft();
  const stops = [{ place: 'Tokyo', nights: 10, airport: 'HND' }], about = /also leave from|another airport they can leave from/;
  const id = (await call('create_trip', { name: 'Tokyo', start: D, adults: 2, home_airport: 'CGN', stops })).structuredContent.trip.id;
  assert.match((await planner(id)).content[0].text, about);
  await call('add_booked_flight', { trip_id: id, back: { from: 'HND', to: 'CGN', date: E, departs: '10:00', arrives: '18:00' } });
  await call('save_flight_deals', { country: 'Japan', deals: [fare('DUS', 200)] });
  let r = await planner(id);
  assert.equal(r.structuredContent.cheaperFrom, null);
  assert.doesNotMatch(r.content[0].text, about);
  await call('plan_new_trip', { reset: true, country: 'Japan', home_airports: ['CGN', 'DUS'], adults: 2 });
  const some = (await call('start_trip_without_flights', { country: 'Japan' })).structuredContent.trip;
  r = await call('update_trip', { trip_id: some.id, getting_there: 'fly', home_airport: 'CGN' });
  assert.deepEqual([r.structuredContent.trip.undated, also(r.structuredContent)], [true, ['DUS']]);
  assert.doesNotMatch((await planner(some.id)).content[0].text, about);
});

test('a fare put on a trip that has its airport takes nothing over from the draft of another trip', async () => {
  await draft(['CGN']);
  const stops = [{ place: 'Tokyo', nights: 10, airport: 'HND' }];
  const id = (await call('create_trip', { name: 'Tokyo', start: D, adults: 2, home_airport: 'CGN', stops })).structuredContent.trip.id;
  await draft(['JFK', 'EWR']);
  const mine = (await call('save_flight_deals', { country: 'Japan', deals: [fare('CGN', 1350)] })).structuredContent.deals.find((x) => x.from === 'CGN' && x.price === 1350);
  const v = (await call('set_trip_fare', { trip_id: id, deal_id: mine.id })).structuredContent;
  assert.deepEqual([v.trip.home, also(v)], ['CGN', []]);
});

test('an airport that is none of theirs starts over without the others, and one airport alone keeps none', async () => {
  await draft();
  const stops = [{ place: 'Tokyo', nights: 10, airport: 'HND' }];
  let v = (await call('create_trip', { name: 'Tokyo', start: D, adults: 2, home_airport: 'cgn', stops })).structuredContent;
  assert.deepEqual(also(v), ['DUS', 'FRA'], 'the draft names them');
  v = (await call('update_trip', { trip_id: v.trip.id, home_airport: 'FRA' })).structuredContent;
  assert.deepEqual([v.trip.home, also(v)], ['FRA', ['CGN', 'DUS']]);
  v = (await call('update_trip', { trip_id: v.trip.id, home_airport: 'FRA', start: addDays(D, 1) })).structuredContent;
  assert.deepEqual(also(v), ['CGN', 'DUS'], 'said along with something else, it changes nothing');
  v = (await call('update_trip', { trip_id: v.trip.id, home_airport: 'FRA' })).structuredContent;
  assert.deepEqual([v.trip.home, also(v)], ['FRA', []], 'on its own: only from there');
  v = (await call('update_trip', { trip_id: v.trip.id, home_airport: 'MAD' })).structuredContent;
  assert.deepEqual([v.trip.home, also(v)], ['MAD', []]);
  await draft(['LHR']);
  v = (await call('create_trip', { name: 'Tokyo', start: D, adults: 2, home_airport: 'LHR', stops })).structuredContent;
  assert.ok(!('alsoFrom' in v.trip));
});

test('by train: the town in front and behind leaves a route still to plan, and the list says what is missing', async () => {
  await draft([]);
  const id = (await call('start_trip_without_flights', { country: 'Japan' })).structuredContent.trip.id;
  await call('update_trip', { trip_id: id, getting_there: 'train' });
  assert.match((await planner(id)).content[0].text, /Still open: the town they start from \(update_trip with stops/);
  const t = (await planner(id)).structuredContent, main = t.stops[0], keep = { place: main.place, nights: main.nights, airport: main.iata, lat: main.lat, lon: main.lon };
  const osaka = { place: 'Osaka', nights: 0, airport: 'KIX', lat: 34.69, lon: 135.5 };
  let v = (await call('update_trip', { trip_id: id, stops: [osaka, keep, osaka] })).structuredContent;
  assert.equal(v.trip.routed, false);
  assert.ok(v.legs.every((l) => l.mode === 'train' && l.way === 'there'));
  assert.doesNotMatch((await planner(id)).content[0].text, /the town they start from/);
  const kobe = { place: 'Kobe', nights: 0, airport: 'UKB', lat: 34.69, lon: 135.2 };
  v = (await call('update_trip', { trip_id: id, stops: [kobe, keep, kobe] })).structuredContent;
  assert.equal(v.trip.routed, false, 'the town put right');
  v = (await call('update_trip', { trip_id: id, stops: [kobe, { ...keep, nights: keep.nights - 2 }, { place: 'Kyoto', nights: 2 }, kobe] })).structuredContent;
  assert.equal(v.trip.routed, true);
});
