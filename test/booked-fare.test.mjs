// Another fare never goes over flights the traveller has booked.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, connect, addDays, START } from './helpers.mjs';

let srv, client;
before(async () => { srv = await startServer(); client = await connect(srv.url); });
after(async () => { await client.close(); srv.server.close(); });
const call = async (name, args = {}) => client.callTool({ name, arguments: args });

test('a booked flight is not replaced by another fare; marked not booked, it is', async () => {
  const fare = (price, airline, day) => ({ from: 'FRA', to: 'BKK', depart: addDays(START, day), arrive: addDays(START, day + 1), return: addDays(START, day + 11), price, currency: 'EUR', adults: 2, airline, source: 'Kiwi.com' });
  await call('save_flight_deals', { country: 'Thailand', deals: [fare(1700, 'Thai Airways', 10), fare(1300, 'Qatar Airways', 12)] });
  const deals = (await call('plan_new_trip', { country: 'Thailand' })).structuredContent.deals['764'], id = (price) => deals.find((x) => x.price === price).id;
  const v = (await call('start_trip_from_flight', { deal_id: id(1700) })).structuredContent, trip_id = v.trip.id;
  const home = v.legs.find((l) => l.kind === 'home').key;
  const marked = await call('mark_leg', { trip_id, leg_key: home, booked: true, note: 'TG7K2M', price: 1650, currency: 'EUR' });
  assert.equal(marked.structuredContent.budget.totals[0].total, 1650, 'paid on the flight home, counted once');

  const no = await call('set_trip_fare', { trip_id, deal_id: id(1300) });
  assert.ok(no.isError);
  assert.match(no.content[0].text, /^Nothing changed: the traveller has booked the flight FRA → BKK on \S+ \(TG7K2M\) and the flight BKK → FRA on \S+ \(TG7K2M\)\./);
  const same = (await call('open_planner', { trip_id })).structuredContent;
  assert.equal(same.trip.ticket.airline, 'Thai Airways');
  assert.equal(same.trip.start, v.trip.start);

  // Taken back on the other flight: neither keeps what was paid
  const open = (await call('mark_leg', { trip_id, leg_key: v.legs.find((l) => l.kind === 'out').key, booked: false })).structuredContent;
  assert.deepEqual([open.budget.totals[0].total, open.budget.totals[0].booked], [1700, 0]);
  const yes = (await call('set_trip_fare', { trip_id, deal_id: id(1300) })).structuredContent;
  assert.deepEqual([yes.trip.ticket.airline, yes.budget.totals[0].total], ['Qatar Airways', 1300]);
});
