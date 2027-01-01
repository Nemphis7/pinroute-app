// What strangers ran into on a trip by rental car and while a trip was under way, on the server side and in the words
// (findings of 31 December 2026 and 1 January 2027). What they saw in the planner is in ui-stranger-road.test.mjs.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, connect, START, addDays } from './helpers.mjs';
import { searchLink } from '../src/sites.mjs';
import { placeNames } from '../src/brief.mjs';
import { tripWhen, todayLine, startsIn } from '../ui/today.js';
import { legWord } from '../ui/rides.js';

let srv, client;
const call = async (name, args) => { const r = await client.callTool({ name, arguments: args }); assert.ok(!r.isError, r.content[0].text); return r; };
before(async () => { srv = await startServer(); client = await connect(srv.url); });
after(async () => { await client?.close(); srv?.server.close(); });

test('a fare home from another airport gets no link to a plain return search', () => {
  const fare = { from: 'WAW', to: 'CPT', depart: '2027-09-25', return: '2027-10-09', adults: 2 };
  for (const site of ['kiwi', 'edreams', 'lastminute']) {
    assert.ok(searchLink(site, fare), site);
    assert.equal(searchLink(site, { ...fare, back_from: 'PLZ' }), null, site);
    assert.ok(searchLink(site, { ...fare, back_from: 'CPT' }), `${site}, the same airport named`);
  }
  assert.match(decodeURIComponent(searchLink('expedia', { ...fare, back_from: 'PLZ' })), /leg2=from:PLZ,to:WAW/);
});

test('a flight search says when the group needs more than its nine seats', async () => {
  const say = async (who) => (await call('flight_link', { from: 'ORD', to: 'MAD', depart: addDays(START, 20), ...who })).content[0].text;
  assert.match(await say({ adults: 9, children: 4 }), /9 seats at most, so 4 children of this group are not in it/);
  assert.match(await say({ adults: 8, children: 2 }), /so 1 child of this group is not in it/);
  for (const who of [{ adults: 9 }, { adults: 7, children: 2, infants: 3 }, { adults: 2, children: 2 }]) assert.doesNotMatch(await say(who), /seats/, JSON.stringify(who));
});

test('by rental car, a train picked for one stretch takes the place of that drive alone, and gives it back', async () => {
  const stops = [['Edinburgh', 2, 55.9533, -3.1883], ['Pitlochry', 2, 56.7019, -3.7297], ['Fort William', 2, 56.8198, -5.1052], ['Glasgow', 2, 55.8642, -4.2518]].map(([place, nights, lat, lon]) => ({ place, nights, lat, lon }));
  const made = (await call('create_trip', { name: 'Highlands', start: START, adults: 2, getting_around: 'car', stops })).structuredContent, id = made.trip.id;
  const drives = (v) => v.legs.map((l) => !!l.selfDrive);
  assert.deepEqual(drives(made), [true, true, true]);
  const key = made.legs.at(-1).key;
  for (const [mode, word] of [['train', 'Train'], ['bus', 'Bus']]) {
    const saved = (await call('save_transport_options', { trip_id: id, leg_key: key, options: [{ mode, operator: 'ScotRail', depart: '11:40', arrive: '15:30', minutes: 230, price: 30, currency: 'GBP' }] })).structuredContent;
    assert.deepEqual(drives(saved), [true, true, true], 'found, not picked');
    assert.equal(legWord(saved.legs.at(-1)), 'Drive');
    const v = (await call('choose_transport', { trip_id: id, leg_key: key, option: 0 })).structuredContent, l = v.legs.at(-1);
    assert.deepEqual(drives(v), [true, true, false]);
    assert.equal(legWord(l), word);
    const off = (await call('clear_flight', { trip_id: id, leg_key: key })).structuredContent;
    assert.deepEqual(drives(off), [true, true, true]);
    assert.equal(legWord(off.legs.at(-1)), 'Drive');
  }
});

test('the rental car\'s booking is no ticket for the train picked instead, and trains picked before the car stay and are named', async () => {
  const stops = [['Edinburgh', 2, 55.9533, -3.1883], ['Pitlochry', 2, 56.7019, -3.7297], ['Glasgow', 2, 55.8642, -4.2518]].map(([place, nights, lat, lon]) => ({ place, nights, lat, lon }));
  const train = { mode: 'train', operator: 'ScotRail', depart: '11:40', arrive: '13:30', minutes: 110, price: 20, currency: 'GBP' };
  const a = (await call('create_trip', { name: 'Rental', start: START, adults: 2, getting_around: 'car', stops })).structuredContent, key = a.legs[0].key;
  await call('mark_leg', { trip_id: a.trip.id, leg_key: key, booked: true, note: 'Sixt ABC123', price: 200, currency: 'GBP' });
  await call('save_transport_options', { trip_id: a.trip.id, leg_key: key, options: [train] });
  const r = await call('choose_transport', { trip_id: a.trip.id, leg_key: key, option: 0 }), l = r.structuredContent.legs[0];
  assert.deepEqual([legWord(l), !!l.booked, l.note || null, l.paid || null], ['Train', false, null, null]);
  assert.match(r.content[0].text, /marked booked as a drive \(Sixt ABC123, .*200\).* so the new ride is not booked/);
  const b = (await call('create_trip', { name: 'Trains first', start: START, adults: 2, getting_around: 'public', stops })).structuredContent;
  await call('save_transport_options', { trip_id: b.trip.id, leg_key: b.legs[0].key, options: [train] });
  await call('choose_transport', { trip_id: b.trip.id, leg_key: b.legs[0].key, option: 0 });
  const car = await call('update_trip', { trip_id: b.trip.id, getting_around: 'car' });
  assert.deepEqual(car.structuredContent.legs.map((x) => !!x.selfDrive), [false, true]);
  assert.match(car.content[0].text, /Not a drive: Edinburgh → Pitlochry keeps the ride picked before/);
  // The same when the dates move in the same change: the train waits under its old day, and is named as well
  const c = (await call('create_trip', { name: 'Trains, then later', start: START, adults: 2, getting_around: 'public', stops })).structuredContent;
  await call('save_transport_options', { trip_id: c.trip.id, leg_key: c.legs[0].key, options: [train] });
  await call('choose_transport', { trip_id: c.trip.id, leg_key: c.legs[0].key, option: 0 });
  const later = await call('update_trip', { trip_id: c.trip.id, getting_around: 'car', start: addDays(START, 7) });
  assert.ok(!later.structuredContent.legs[0].selfDrive);
  assert.match(later.content[0].text, /Not a drive: Edinburgh → Pitlochry keeps the ride picked before/);
  // and taking it off, as the note says, makes it a drive
  const off = await call('clear_flight', { trip_id: c.trip.id, leg_key: later.structuredContent.legs[0].key });
  assert.equal(!!off.structuredContent.legs[0].selfDrive, true);
});

test('flying there and driving around, the last short hop to the airport town is a drive too', async () => {
  const stops = [['Cape Town', 3, 'CPT', -33.9249, 18.4241], ['Addo', 2, null, -33.4836, 25.7496], ['Port Elizabeth', 0, 'PLZ', -33.9608, 25.6022]].map(([place, nights, airport, lat, lon]) => ({ place, nights, ...(airport && { airport }), lat, lon }));
  const v = (await call('create_trip', { name: 'Garden Route', start: START, adults: 2, getting_there: 'fly', getting_around: 'car', stops })).structuredContent, l = v.legs.at(-1);
  assert.deepEqual([l.mode, !!l.selfDrive, l.toName], ['road', true, 'Port Elizabeth']);
  // Back in the town they set out from it is the way home, not a drive in the rental car
  const round = [['Munich', 0, 'MUC', 48.1374, 11.5755], ['Vienna', 3, 'VIE', 48.2082, 16.3738], ['Salzburg', 2, 'SZG', 47.8095, 13.055], ['Munich', 0, 'MUC', 48.1374, 11.5755]].map(([place, nights, airport, lat, lon]) => ({ place, nights, airport, lat, lon }));
  const home = (await call('create_trip', { name: 'Austria', start: START, adults: 2, getting_there: 'fly', getting_around: 'car', stops: round })).structuredContent.legs.at(-1);
  assert.ok(!home.selfDrive, JSON.stringify(home));
});

test('a country with an \'s is no town, and where the route starts is one once they said where they fly from', () => {
  assert.deepEqual(placeNames("Family of four from Warsaw. Two weeks along South Africa's Garden Route, from Cape Town to Port Elizabeth, flying home from there."), ['Garden Route', 'Cape Town', 'Port Elizabeth']);
  assert.deepEqual(placeNames('Italy’s Amalfi Coast and Rome'), ['Amalfi Coast', 'Rome']);
  assert.deepEqual([placeNames("New Zealand's South Island"), placeNames("The Czech Republic's old towns")], [[], []]);
  assert.deepEqual(placeNames('Flying from Berlin. My parents fly from Hamburg to Rome'), ['Rome']);
  assert.deepEqual(placeNames('A week in Portugal from Munich, or from Vienna to Lisbon'), ['Lisbon']);
});

test('what a trip says about today: the flight, the train, the tour and what comes next', () => {
  const stop = (place, arrive, depart) => ({ place, arrive, depart, nights: 1 });
  const leg = (kind, mode, date, fromName, toName, summary, more = {}) => ({ kind, mode, date, fromName, toName, chosen: summary ? { summary, ...(mode !== 'flight' && { ride: mode }) } : null, ...more });
  const v = { trip: { start: '2027-03-10', end: '2027-03-22' }, stops: [stop('Lisbon', '2027-03-10', '2027-03-14'), stop('Seville', '2027-03-14', '2027-03-17'), stop('Granada', '2027-03-17', '2027-03-22')],
    legs: [leg('out', 'flight', '2027-03-10', 'Chicago', 'Lisbon', 'TP 218, 17:55 ORD → 07:50 LIS (+1)', { leaves: '2027-03-09', from: 'ORD', to: 'LIS' }), leg('ground', 'road', '2027-03-14', 'Lisbon', 'Seville', null, { chosen: { ride: 'bus', summary: 'Bus with Alsa, 9:30 → 16:45' } }),
      leg('ground', 'train', '2027-03-17', 'Seville', 'Granada', 'Train with Renfe, 10:05 → 12:45'), leg('home', 'flight', '2027-03-22', 'Granada', 'Chicago', 'IB 1, 11:35 GRX → 20:00 ORD', { from: 'GRX', to: 'ORD' })],
    outings: [{ name: 'Sintra day trip', place: 'Lisbon', date: '2027-03-12', time: '08:30', booked: true }, { name: 'Fado night', place: 'Lisbon', date: '2027-03-12', time: '20:00' }] };
  const days = { '2027-03-01': ['Starts in 8 days', null], '2027-03-08': ['Starts tomorrow', 'Tomorrow: 17:55 flight to Lisbon'], '2027-03-09': ['Starts today', 'Today: 17:55 flight to Lisbon · Next: bus to Seville, Sun 14 Mar'],
    '2027-03-11': ['Under way · today in Lisbon', 'Next: bus to Seville, Sun 14 Mar'], '2027-03-12': ['Under way · today in Lisbon', 'Today: 08:30 Sintra day trip · Next: bus to Seville, Sun 14 Mar'],
    '2027-03-14': ['Under way · today in Seville', 'Today: 09:30 bus to Seville · Next: train to Granada, Wed 17 Mar'], '2027-03-17': ['Under way · today in Granada', 'Today: 10:05 train to Granada · Next: flight home from Granada, Mon 22 Mar'],
    '2027-03-22': ['Under way', 'Today: 11:35 flight home from Granada'], '2027-03-23': ['Trip done', null] };
  for (const [now, said] of Object.entries(days)) assert.deepEqual([tripWhen(v, now), todayLine(v, now)], said, now);
  assert.equal(tripWhen(v, '2027-03-12', true), 'Today in Lisbon', 'on the card');
  // Two days on the way there: in the air in between
  const long = { ...v, legs: [{ ...v.legs[0], leaves: '2027-03-08' }, ...v.legs.slice(1)] };
  assert.equal(tripWhen(long, '2027-03-09'), 'On the way');
  // Their own car, and no dates yet
  assert.equal(todayLine({ ...v, legs: [leg('ground', 'road', '2027-03-14', 'Lisbon', 'Seville', null, { selfDrive: true })] }, '2027-03-14'), 'Today: drive to Seville');
  assert.equal(todayLine({ ...v, legs: [leg('ground', 'road', '2027-03-14', 'Lisbon', 'Seville', null, { chosen: { ride: 'walk', summary: 'Walk' } })] }, '2027-03-14'), 'Today: walk to Seville');
  assert.deepEqual([tripWhen({ ...v, trip: { ...v.trip, undated: true } }, '2027-03-12'), todayLine({ ...v, trip: { ...v.trip, undated: true } }, '2027-03-12')], ['No dates yet', null]);
  assert.deepEqual(['2027-03-10', '2027-03-09', '2027-02-20', '2026-12-10'].map((d) => startsIn(d, '2027-03-10')), ['Starts today', 'Starts tomorrow', 'Starts in 3 weeks', 'Starts in 3 months']);
});

test('the start screen counts to the day the flight leaves, not to the first night', async () => {
  const v = (await call('create_trip', { name: 'Overnight', start: addDays(START, 2), adults: 2, home_airport: 'ORD', stops: [{ place: 'Madrid', nights: 4, airport: 'MAD' }] })).structuredContent;
  await call('add_booked_flight', { trip_id: v.trip.id, out: { from: 'ORD', to: 'MAD', date: addDays(START, 1), departs: '17:55', arrives: '07:50', arrive_date: addDays(START, 2) } });
  const row = (await call('open_planner', {})).structuredContent.trips.find((t) => t.id === v.trip.id);
  assert.deepEqual([row.start, row.leaves], [addDays(START, 2), addDays(START, 1)]);
});
