// When a trip's dates move: what was saved for the old dates is matched to the right leg even where island hops share
// an airport code, a ferry or bus picked for the old day can be kept on the new one, and the new-trip draft carries
// the cheapest fare found in each month (for the Best time step) without searching anything.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, connect, THAILAND_TRIP, START, addDays } from './helpers.mjs';
import { movedKeys, withoutLeg } from '../src/trips.mjs';
import { movedNote } from '../src/app.mjs';
import { findDest } from '../src/discover.mjs';

let srv, client;
const call = async (name, args) => { const r = await client.callTool({ name, arguments: args }); assert.ok(!r.isError, r.content?.[0]?.text); return r; };
before(async () => { srv = await startServer(); client = await connect(srv.url); });
after(async () => { await client.close(); srv.server.close(); });

test('old keys go to the nearest leg of the same hop that has nothing saved, never to a leg still on the route', () => {
  const list = [{ key: 'leg|KBV|KBV|2027-02-14', date: '2027-02-14' }, { key: 'leg|KBV|KBV|2027-02-17', date: '2027-02-17' }];
  assert.deepEqual([...movedKeys({ 'leg|KBV|KBV|2027-02-13': {} }, list)], [['leg|KBV|KBV|2027-02-14', 'leg|KBV|KBV|2027-02-13']]);
  // one leg chosen on its current date: its choice is not taken for the other one
  assert.equal(movedKeys({ 'leg|KBV|KBV|2027-02-14': {} }, list).size, 0);
  // both moved: each goes to its own leg
  assert.deepEqual([...movedKeys({ 'leg|KBV|KBV|2027-02-13': {}, 'leg|KBV|KBV|2027-02-16': {} }, list)].sort(),
    [['leg|KBV|KBV|2027-02-14', 'leg|KBV|KBV|2027-02-13'], ['leg|KBV|KBV|2027-02-17', 'leg|KBV|KBV|2027-02-16']]);
  // a choice for this leg replaces the one left on its old date, and only that one
  assert.deepEqual(Object.keys(withoutLeg({ 'leg|KBV|KBV|2027-02-13': {}, 'leg|KBV|KBV|2027-02-17': {} }, list, 'leg|KBV|KBV|2027-02-14')), ['leg|KBV|KBV|2027-02-17']);
});

test('a ferry chosen before the dates moved shows as moved, and one tap keeps it on the new day', async () => {
  const id = (await call('create_trip', THAILAND_TRIP)).structuredContent.trip.id;
  let v = (await call('open_planner', { trip_id: id })).structuredContent;
  const kbv = v.legs.filter((l) => l.key.startsWith('leg|KBV|KBV|'));          // Koh Phi Phi → Koh Lanta → Ao Nang: the same codes
  assert.equal(kbv.length, 2);
  await call('save_transport_options', { trip_id: id, leg_key: kbv[0].key, options: [{ mode: 'ferry', operator: 'Tigerline', depart: '11:30', arrive: '13:00', price: 600, currency: 'THB', per_person: true }] });
  await call('choose_transport', { trip_id: id, leg_key: kbv[0].key, option: 0 });
  await call('mark_leg', { trip_id: id, leg_key: kbv[0].key, booked: true });
  // choosing the second KBV hop no longer drops the first one's ride
  await call('save_transport_options', { trip_id: id, leg_key: kbv[1].key, options: [{ mode: 'ferry', operator: 'Satun Pakbara', depart: '08:00' }] });
  v = (await call('choose_transport', { trip_id: id, leg_key: kbv[1].key, option: 0 })).structuredContent;
  assert.deepEqual(v.legs.filter((l) => l.key.startsWith('leg|KBV|KBV|')).map((l) => [!!l.chosen, l.stale]), [[true, null], [true, null]]);
  await call('clear_flight', { trip_id: id, leg_key: kbv[1].key });

  v = (await call('set_nights', { trip_id: id, stop: 0, nights: 2 })).structuredContent;
  const [a, b] = v.legs.filter((l) => l.key.startsWith('leg|KBV|KBV|'));
  assert.equal(a.date, addDays(kbv[0].date, 1));
  assert.equal(a.stale.date, kbv[0].date);
  assert.equal(a.stale.booked, true);
  assert.equal(a.stale.ride, 'ferry');
  assert.equal(b.stale, null, 'the next KBV hop is not taken for the moved one');
  assert.match(movedNote(v), /the ferry Koh Phi Phi → Koh Lanta \(saved for .*, marked booked; choose_transport with same_ride keeps it on/);
  assert.match(movedNote(v), /airline, hotel or transport company/);

  const r = await call('choose_transport', { trip_id: id, leg_key: a.key, same_ride: true });
  assert.match(r.content[0].text, /Kept Ferry, Tigerline.*now on .*was .*It was marked booked for the old day/);
  const kept = r.structuredContent.legs.find((l) => l.key === a.key);
  assert.equal(kept.stale, null);
  assert.match(kept.chosen.summary, /Tigerline/);
  assert.equal(kept.booked, false, 'kept, not booked: the booking has to be changed');
  assert.match(kept.chosen.link, new RegExp(`date=${a.date}`), 'the booking search follows the new day');
  assert.equal(kept.rides.length, 1, 'the options come along');
  assert.match(kept.rides[0].book.url, new RegExp(`date=${a.date}`));
  const again = await client.callTool({ name: 'choose_transport', arguments: { trip_id: id, leg_key: a.key, same_ride: true } });
  assert.ok(again.isError);
});

test('the draft carries the cheapest fare of every month, off season too, the trip length first', async () => {
  await call('plan_new_trip', { country: 'Thailand', min_nights: 13, max_nights: 16, home_airports: ['FRA'], adults: 2, step: 'season', way: 'where', reset: true });
  const f = (depart, nights, price) => ({ from: 'FRA', to: 'BKK', depart, return: addDays(depart, nights), price, currency: 'EUR', adults: 2, airline: 'Thai Airways', stops: 0, source: 'Kiwi.com' });
  const m = (n) => { const d = new Date(`${START.slice(0, 7)}-01T00:00:00Z`); d.setUTCMonth(d.getUTCMonth() + n); return d.toISOString().slice(0, 7); };   // calendar months, so 30-day steps never skip or repeat one
  const deals = [];
  for (let n = 0; n < 9; n++) deals.push(f(`${m(n)}-10`, 14, 2000 - n * 100), f(`${m(n)}-12`, 14, 2100));
  deals.push(f(`${m(1)}-14`, 5, 400));                                   // cheaper, but a five-night trip
  const r = await call('save_flight_deals', { country: 'Thailand', deals });
  const v = (await call('plan_new_trip', {})).structuredContent;
  const months = v.monthly[findDest('Thailand').id];
  assert.ok(Object.keys(months).length >= 8, 'a fare for every month saved, not only the cheapest few');
  assert.equal(months[m(1)].price, 1900, 'a fare for the trip length wins over a cheaper short one');
  assert.equal(months[m(8)].price, 1200);
  assert.ok(r);
});
