// A traveller who doesn't pay in euros: fares are told in their own currency, and the trip budget counts in it.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, connect } from './helpers.mjs';
import { dealRatio, dealPPeur } from '../src/discover.mjs';
import { tripBudget } from '../src/budget.mjs';

let srv, client;
before(async () => { srv = await startServer(undefined, { FLIGHT_PROVIDER: '' }); client = await connect(srv.url); });
after(async () => { await client?.close(); srv?.server.close(); });
const call = async (name, args) => { const r = await client.callTool({ name, arguments: args }); assert.ok(!r.isError, r.content?.[0]?.text); return r; };

test('fares saved in pounds are told in pounds, not euros', async () => {
  await call('plan_new_trip', { way: 'where', country: 'Spain', free_from: '2027-07-17', free_until: '2027-08-01', min_nights: 7, max_nights: 7, adults: 4, home_airports: ['MAN'] });
  const r = await call('save_flight_deals', { country: 'Spain', deals: [{ from: 'MAN', to: 'PMI', depart: '2027-07-19', return: '2027-07-26', price: 589, currency: 'GBP', adults: 4, airline: 'Jet2', stops: 0, source: 'kiwi' }] });
  assert.match(r.content[0].text, /£147 pp \(£589 for 4\)/);
  assert.doesNotMatch(r.content[0].text, /€147/);
});

test('a fare in another currency is rated and ordered against euros roughly', () => {
  const gbp = { price: 142, adults: 1, currency: 'GBP', km: 1500 }, eur = { price: 118, adults: 1, currency: 'EUR', km: 1500 };
  assert.ok(dealRatio(gbp) > dealRatio(eur), '£142 is more than €118');
  assert.ok(dealPPeur(gbp) > dealPPeur(eur));
  assert.equal(dealRatio({ price: 100, adults: 1, currency: 'XYZ', km: 1500 }), null, 'an unknown currency is not rated');
});

test('the trip budget counts in its own currency', async () => {
  const t = (await call('create_trip', { name: 'Ireland', start: '2027-05-13', adults: 2, home_airport: 'ORD', budget: 9000, budget_currency: 'usd',
    stops: [{ place: 'Dublin', nights: 3, airport: 'DUB', lat: 53.35, lon: -6.26 }, { place: 'Galway', nights: 3, airport: 'SNN', lat: 53.27, lon: -9.06 }] })).structuredContent;
  const id = t.trip.id;
  const r = await call('save_activity', { trip_id: id, place: 'Dublin', name: 'Guinness Storehouse', date: '2027-05-14', price: 3000, currency: 'USD' });
  assert.match(r.content[0].text, /Budget USD 9,000: USD 6,000 left/);
  assert.equal(r.structuredContent.budget.target.currency, 'USD');
  assert.equal(r.structuredContent.budget.target.left, 6000);
  // A new amount keeps the budget's currency; a currency alone changes it
  const u = await call('update_trip', { trip_id: id, budget: 5000 });
  assert.match(u.content[0].text, /USD 2,000 left/);
  const g = await call('update_trip', { trip_id: id, budget_currency: 'gbp' });
  assert.equal(g.structuredContent.budget.target.currency, 'GBP');
  assert.equal(g.structuredContent.budget.target.left, 5000, 'nothing is priced in pounds yet');
});

test('a trip with no budget offers the currency most of it is priced in, euros on a tie', () => {
  const leg = (c, p) => ({ key: c + p, mode: 'road', fromName: 'A', toName: 'B', chosen: { price: p, currency: c } });
  assert.equal(tripBudget({ legs: [leg('USD', 10), leg('USD', 20), leg('EUR', 5)] }).currency, 'USD');
  assert.equal(tripBudget({ legs: [leg('USD', 10), leg('EUR', 5)] }).currency, 'EUR');
  assert.equal(tripBudget({}).currency, 'EUR');
});
