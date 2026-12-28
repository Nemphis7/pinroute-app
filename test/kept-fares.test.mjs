// The fares kept in a new trip (code review, 26 Dec 2026): in which order they come, how many are kept, which day they
// land, and what a draft hands on to the trips made beside it.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, connect, addDays, START } from './helpers.mjs';

let srv, client, store;
const raw = (name, args = {}) => client.callTool({ name, arguments: args });
const call = async (name, args) => { const r = await raw(name, args); assert.ok(!r.isError, r.content?.[0]?.text); return Object.assign(r, { text: r.content[0].text }); };
before(async () => { srv = await startServer(); client = await connect(srv.url); store = await import('../src/store.mjs'); });
after(async () => { await client?.close(); srv?.server.close(); });

const OUT = addDays(START, 20), BACK = addDays(OUT, 10);
const draft = (more = {}) => call('plan_new_trip', { reset: true, country: 'Thailand', free_from: addDays(OUT, -5), free_until: addDays(BACK, 15), min_nights: 9, max_nights: 12, adults: 2, home_airports: ['FRA'], ...more });
const fare = (more = {}) => ({ from: 'FRA', to: 'BKK', depart: OUT, return: BACK, price: 1400, currency: 'EUR', airline: 'Thai Airways', adults: 2, source: 'Kiwi.com', ...more });
const save = (deals, country = 'Thailand') => call('save_flight_deals', { country, deals });
const cards = async (id = '764') => (await call('plan_new_trip')).structuredContent.deals[id] || [];

test('fares in several currencies are ordered by what they cost in euros, in the list, on the cards and by month', async () => {
  await draft({ home_airports: ['LHR'] });
  const r = await save([fare(), fare({ price: 1500, currency: 'USD', source: 'Expedia' }), fare({ price: 1250, currency: 'GBP', source: 'lastminute.com' })]);
  assert.match(r.text, /US\$750 pp[^]*€700 pp[^]*£625 pp/, '£625 a person is about €747, the dearest of the three');
  const sc = (await call('plan_new_trip')).structuredContent;
  assert.deepEqual(sc.deals['764'].map((x) => x.currency), ['USD', 'EUR', 'GBP']);
  assert.deepEqual(Object.values(sc.monthly['764']).map((x) => x.currency), ['USD']);
  // A cheap fare in yen is a big number: it still reaches the planner, in front of more euro fares than it has cards for
  await draft({ home_airports: ['NRT'] });
  await save([...Array.from({ length: 14 }, (_, i) => fare({ from: 'NRT', depart: addDays(OUT, i % 5), return: addDays(BACK, i), price: 1400 + i * 10 })), fare({ from: 'NRT', price: 90000, currency: 'JPY', airline: 'ZIPAIR' })]);
  assert.equal((await cards())[0].currency, 'JPY', '¥45,000 a person is about €258');
});

test('a booked flight added as a new trip takes children and budget from the draft only when the draft is about that country', async () => {
  const family = { adults: 2, children: [3, 7], budget: 6000, budget_currency: 'EUR' };
  const flight = { out: { from: 'FRA', to: 'LIS', date: START, departs: '07:10', arrives: '09:15', number: 'TP 571' }, back: { from: 'LIS', to: 'FRA', date: addDays(START, 3), departs: '18:00', number: 'TP 576' }, adults: 1 };
  await draft({ country: 'Japan', ...family });
  await call('save_flight_deals', { country: 'Japan', deals: [fare({ to: 'NRT' })] });
  const jp = (await call('start_trip_from_flight', { deal_id: (await cards('392'))[0].id })).structuredContent.trip;
  assert.deepEqual([jp.children, jp.budget], [[3, 7], 6000], 'the family\'s own trip');
  const work = (await call('add_booked_flight', flight)).structuredContent;
  assert.deepEqual([work.trip.adults, work.trip.children || [], work.trip.budget ?? null], [1, [], null], 'a work trip beside it');
  assert.match((await call('hotel_link', { trip_id: work.trip.id })).text, /group_adults=1&no_rooms=1&group_children=0/);
  await draft({ country: 'Portugal', ...family });
  const pt = (await call('add_booked_flight', { ...flight, adults: 2 })).structuredContent.trip;
  assert.deepEqual([pt.children, pt.budget], [[3, 7], 6000], 'the trip the draft is about still gets both');
});
