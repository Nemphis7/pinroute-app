// After a trip's dates move: a cheaper fare already found for a few days either side, from the saved fares only.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, connect, addDays } from './helpers.mjs';
import { cheaperNearby } from '../src/discover.mjs';
const Y = new Date().getUTCFullYear() + 1; // next year: always ahead of the server's clock

let srv, client;
const call = async (name, args) => { const r = await client.callTool({ name, arguments: args }); assert.ok(!r.isError, r.content?.[0]?.text); return r; };
before(async () => { srv = await startServer(); client = await connect(srv.url); });
after(async () => { await client.close(); srv.server.close(); });

const ticket = { from: 'LHR', to: 'HND', back_from: 'HND', depart: '2027-04-06', arrive: '2027-04-07', return: '2027-04-20', price: 1180, currency: 'GBP', adults: 2 };
const fare = (id, depart, ret, price) => ({ id, from: 'LHR', to: 'HND', back_from: 'HND', depart, arrive: depart, return: ret, price, currency: 'GBP', adults: 2 });

test('a nearby fare with the same nights and airports that costs 5% less or more is offered; others are not', () => {
  const trip = { start: '2027-04-08', ticket, adults: 2 };
  const c = cheaperNearby(trip, '2027-04-21', [fare('a', '2027-04-05', '2027-04-18', 1000), fare('b', '2027-04-05', '2027-04-19', 900), fare('c', '2027-04-30', '2027-05-13', 500)], '2027-01-01');
  assert.equal(c.id, 'a', 'b has other nights, c is too far away');
  assert.deepEqual([c.shift, c.pp, c.saves], [-3, 500, 90]);
  assert.equal(cheaperNearby(trip, '2027-04-21', [fare('a', '2027-04-05', '2027-04-18', 1150)], '2027-01-01'), null, 'under 5% is not worth a move');
  assert.equal(cheaperNearby({ ...trip, ticket: null }, '2027-04-21', [fare('a', '2027-04-05', '2027-04-18', 100)], '2027-01-01'), null);
  assert.equal(cheaperNearby(trip, '2027-04-21', [{ ...fare('a', '2027-04-05', '2027-04-18', 100), to: 'KIX' }], '2027-01-01'), null, 'another airport is another trip');
});

test('the planner view carries it once the dates move', async () => {
  await call('plan_new_trip', { reset: true, country: 'Japan', free_from: Y + '-04-01', free_until: Y + '-04-30', min_nights: 13, max_nights: 15, home_airports: ['LHR'], adults: 2 });
  const saved = (await call('save_flight_deals', { country: 'Japan', deals: [
    { from: 'LHR', to: 'HND', depart: Y + '-04-06', return: Y + '-04-20', price: 1180, currency: 'GBP', adults: 2, airline: 'ANA', source: 'Kiwi.com' }] })).structuredContent.deals;
  const dear = saved.find((x) => x.depart === Y + '-04-06');
  const trip = (await call('start_trip_from_flight', { deal_id: dear.id })).structuredContent.trip;
  let v = (await call('open_planner', { trip_id: trip.id })).structuredContent;
  assert.equal(v.cheaper, null, 'dates not moved: no offer');
  await call('update_trip', { trip_id: trip.id, start: Y + '-04-09' });
  v = (await call('open_planner', { trip_id: trip.id })).structuredContent;
  const { start, end } = v.trip, nights = (await import('../src/discover.mjs')).diffDays(start, end);
  const near = (await call('save_flight_deals', { country: 'Japan', deals: [{ from: 'LHR', to: 'HND', depart: addDays(start, -2), return: addDays(addDays(start, -2), nights), price: 900, currency: 'GBP', adults: 2, airline: 'ANA', source: 'Kiwi.com' }] })).structuredContent.deals[0];
  v = (await call('open_planner', { trip_id: trip.id })).structuredContent;
  assert.equal(v.cheaper?.id, near.id);
  assert.equal(v.cheaper.shift, -2);
  v = (await call('set_trip_fare', { trip_id: trip.id, deal_id: near.id })).structuredContent;
  assert.equal(v.cheaper, null, 'nothing cheaper once on the cheapest');
});

test('children count in the per-person price, booked flights and unmoved dates get no offer', () => {
  const fam = { ...ticket, adults: 2, children: 2, price: 2000 };
  const trip = { start: '2027-04-08', ticket: fam, adults: 2, children: [5, 8] };
  const f = { ...fare('x', '2027-04-05', '2027-04-18', 1950), adults: 2, children: 2 };
  assert.equal(cheaperNearby(trip, '2027-04-21', [f], '2027-01-01'), null, '487 vs 500 a head is under 5%');
  const o = cheaperNearby(trip, '2027-04-21', [{ ...f, price: 1500 }], '2027-01-01');
  assert.deepEqual([o.basis, o.saves], ['saved', 125]);
  assert.equal(cheaperNearby({ ...trip, ticket: { ...fam, own: true } }, '2027-04-21', [{ ...f, price: 1500 }], '2027-01-01'), null);
  assert.equal(cheaperNearby({ ...trip, start: '2027-04-07' }, '2027-04-20', [{ ...f, price: 1500 }], '2027-01-01'), null);
});
