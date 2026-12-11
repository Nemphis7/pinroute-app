// What the weekly gap check of 11 Dec 2026 found: a fare's flights stay picked when the route names the city by its
// usual name, two-letter country codes, known places given by name alone, and costs in other currencies in the budget.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, connect, addDays, START } from './helpers.mjs';
import { findDest } from '../src/discover.mjs';
import { tripBudget, budgetLine, convert } from '../src/budget.mjs';

let srv, client;
before(async () => { srv = await startServer(); client = await connect(srv.url); });
after(async () => { await client.close(); srv.server.close(); });
const call = async (name, args = {}) => client.callTool({ name, arguments: args });

test('two-letter country codes find their own country, never a name that starts with them', () => {
  for (const [code, name] of [['ES', 'Spain'], ['CH', 'Switzerland'], ['DE', 'Germany'], ['MA', 'Morocco'], ['JP', 'Japan'], ['PT', 'Portugal'], ['MX', 'Mexico'], ['es', 'Spain']]) assert.equal(findDest(code)?.name, name, code);
  assert.equal(findDest('XX'), null, 'two letters that are no code are not the start of a name');
  assert.equal(findDest('Ger')?.name, 'Germany', 'longer starts of a name still work');
  assert.equal(findDest('UK')?.name, 'United Kingdom');
});

for (const [to, country, names] of [['BGY', 'Italy', ['Milan', 'Venice']], ['HND', 'Japan', ['Tokyo', 'Kyoto']], ['DMK', 'Thailand', ['Bangkok', 'Chiang Mai']], ['LGW', 'United Kingdom', ['London', 'Edinburgh']]]) {
  test(`a fare into ${to} stays the trip's flights when the route says ${names[0]}`, async () => {
    await call('plan_new_trip', { reset: true });
    const r = await call('save_flight_deals', { country, deals: [{ from: 'FRA', to, depart: addDays(START, 40), return: addDays(START, 50), price: 1500, currency: 'EUR', airline: 'Lufthansa', source: 'Kiwi.com' }] });
    const id = (await call('start_trip_from_flight', { deal_id: r.structuredContent.deals[0].id })).structuredContent.trip.id;
    const stops = (n) => [{ place: names[0], nights: n }, { place: names[1], nights: 9 - n }, { place: names[0], nights: 1 }];
    await call('suggest_routes', { trip_id: id, options: [{ name: 'Loop', stops: stops(4) }] });
    for (const v of [(await call('choose_route', { trip_id: id, option: 'A' })).structuredContent, (await call('update_trip', { trip_id: id, stops: stops(3) })).structuredContent]) {
      assert.deepEqual([v.stops[0].iata, v.stops.at(-1).iata], [to, to]);
      for (const kind of ['out', 'home']) assert.ok(v.trip.choices[v.legs.find((l) => l.kind === kind).key], `the ${kind} flight is still picked`);
      assert.ok(v.budget.totals.length, 'the fare is still priced');
    }
  });
}

test('an airport given with the stop wins over the fare\'s', async () => {
  await call('plan_new_trip', { reset: true });
  const r = await call('save_flight_deals', { country: 'Italy', deals: [{ from: 'FRA', to: 'BGY', depart: addDays(START, 40), return: addDays(START, 50), price: 900, currency: 'EUR', airline: 'Ryanair', source: 'Kiwi.com' }] });
  const id = (await call('start_trip_from_flight', { deal_id: r.structuredContent.deals[0].id })).structuredContent.trip.id;
  const v = (await call('update_trip', { trip_id: id, stops: [{ place: 'Milan', nights: 10, airport: 'MXP' }] })).structuredContent;
  assert.equal(v.stops[0].iata, 'MXP');
});

test('places Got a Plan knows in one country get their position by name alone', async () => {
  const t = (await call('create_trip', { name: 'Japan', start: START, adults: 2, home_airport: 'FRA', stops: [{ place: 'Tokyo', nights: 4 }, { place: 'Kyoto', nights: 3 }, { place: 'Nara', nights: 2 }] })).structuredContent;
  for (const s of t.stops) assert.ok(Number.isFinite(s.lat) && s.iata, `${s.place} has a position and an airport`);
  assert.deepEqual(t.legs.filter((l) => l.kind === 'ground').map((l) => l.mode), ['train', 'train']);
  assert.ok(t.legs.every((l) => l.kind !== 'ground' || l.km > 0));
  const one = (await call('create_trip', { name: 'Hoi An', start: START, adults: 1, stops: [{ place: 'Hoi An', nights: 3 }] })).structuredContent;
  assert.equal(one.stops[0].iata, 'DAD');
});

test('costs in other currencies count toward the budget at approximate rates', () => {
  assert.equal(Math.round(convert(17431, 'JPY', 'EUR')), 100);
  assert.equal(convert(10, 'XYZ', 'EUR'), null);
  const legs = [{ key: 'a', mode: 'flight', from: 'FRA', to: 'HND', chosen: { price: 1000, currency: 'EUR' } }, { key: 'b', mode: 'train', fromName: 'Tokyo', toName: 'Kyoto', chosen: { price: 34862, currency: 'JPY' } }];
  const b = tripBudget({ legs, adults: 2, target: 5000, targetCurrency: 'EUR' });
  assert.deepEqual([b.target.left, b.target.approx], [3800, true], 'the train counts as about €200');
  assert.match(budgetLine(b), /Budget EUR 5,000: about EUR 3,800 left \(JPY 34,862 counted as about EUR 200/);
  const odd = tripBudget({ legs: [legs[0], { ...legs[1], chosen: { price: 100, currency: 'XYZ' } }], target: 5000, targetCurrency: 'EUR' });
  assert.equal(odd.target.left, 4000);
  assert.deepEqual(odd.target.uncounted, [{ currency: 'XYZ', total: 100 }]);
  assert.match(budgetLine(odd), /not counted, no rate for: XYZ 100/);
  const same = tripBudget({ legs: [legs[0]], target: 5000, targetCurrency: 'EUR' });
  assert.equal(same.target.approx, undefined, 'one currency: an exact figure, no "about"');
});
