// Two notes for the assistant when plans change: what a dropped or replaced stop leaves behind that was picked but not
// booked, and, beside open flights out and home, the cheapest return already saved for the trip's airports.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, connect, addDays, START } from './helpers.mjs';
import { savedFare, stillOpen } from '../src/app.mjs';
const Y = new Date().getUTCFullYear() + 1; // next year: always ahead of the server's clock

let srv, client;
before(async () => { srv = await startServer(); client = await connect(srv.url); });
after(async () => { await client.close(); srv.server.close(); });
const call = async (name, args = {}) => { const r = await client.callTool({ name, arguments: args }); assert.ok(!r.isError, r.content?.[0]?.text); return r; };
const LOOP = [{ place: 'Bangkok', nights: 2 }, { place: 'Chiang Mai', nights: 3 }, { place: 'Khao Lak', nights: 2 }, { place: 'Koh Phi Phi', nights: 3 }, { place: 'Bangkok', nights: 0 }];

test('a stop taken out names the flight, hotel and tour picked for it but not booked; moved and booked ones are not named', async () => {
  const v = (await call('create_trip', { name: 'North and south', start: START, adults: 2, home_airport: 'FRA', stops: LOOP })).structuredContent;
  const id = v.trip.id;
  const into = v.legs.find((l) => l.toName === 'Chiang Mai'), stay = (p) => v.stays.find((s) => s.place === p).key;
  await call('choose_flight', { trip_id: id, leg_key: into.key, summary: 'TG 102, 08:00 BKK → 09:15 CNX', price: 120, currency: 'EUR' });
  await call('choose_stay', { trip_id: id, stay_key: stay('Chiang Mai'), name: 'Old City Lodge' });
  await call('choose_stay', { trip_id: id, stay_key: stay('Khao Lak'), name: 'Khao Lak Sands' });
  await call('choose_stay', { trip_id: id, stay_key: stay('Koh Phi Phi'), name: 'Phi Phi Cove', booked: true });
  await call('save_activity', { trip_id: id, place: 'Chiang Mai', name: 'Doi Suthep at dawn', date: addDays(START, 3) });

  const r = await call('update_trip', { trip_id: id, stops: LOOP.filter((s) => s.place !== 'Chiang Mai') });
  const text = r.content[0].text;
  assert.match(text, /Picked for the old route, not booked, and no longer on it: /);
  assert.match(text, /the flight Bangkok → Chiang Mai/);
  assert.match(text, /Old City Lodge in Chiang Mai/);
  assert.match(text, /Doi Suthep at dawn in Chiang Mai/);
  assert.doesNotMatch(text, /no longer on it: [^.]*Khao Lak Sands/, 'its stay moved: it is in the changes to sort, not lost');
  assert.doesNotMatch(text, /no longer on it: [^.]*Phi Phi Cove/, 'booked: not this note');

  // Nothing picked there, nothing said
  const again = await call('update_trip', { trip_id: id, stops: [{ place: 'Bangkok', nights: 3 }, ...LOOP.filter((s) => s.place !== 'Chiang Mai').slice(1)] });
  assert.doesNotMatch(again.content[0].text, /Picked for the old route/);
  // Dates moving alone lose nothing
  const later = await call('update_trip', { trip_id: id, start: addDays(START, 2) });
  assert.doesNotMatch(later.content[0].text, /Picked for the old route/);
  await call('delete_trip', { trip_id: id });
});

test('a stop set to 0 nights names the hotel picked for it, and a route option chosen names what the old route had', async () => {
  const v = (await call('create_trip', { name: 'Two coasts', start: START, adults: 2, home_airport: 'FRA', stops: LOOP })).structuredContent;
  const id = v.trip.id;
  await call('choose_stay', { trip_id: id, stay_key: v.stays.find((s) => s.place === 'Khao Lak').key, name: 'Khao Lak Sands' });
  const zero = await call('set_nights', { trip_id: id, stop: 2, nights: 0 });
  assert.match(zero.content[0].text, /no longer on it: Khao Lak Sands in Khao Lak\./);
  const back = await call('set_nights', { trip_id: id, stop: 2, nights: 2 });
  assert.doesNotMatch(back.content[0].text, /Picked for the old route/);

  await call('save_activity', { trip_id: id, place: 'Chiang Mai', name: 'Night bazaar food walk', date: addDays(START, 3) });
  await call('suggest_routes', { trip_id: id, options: [{ name: 'Islands only', stops: [{ place: 'Bangkok', nights: 2 }, { place: 'Khao Lak', nights: 4 }, { place: 'Koh Phi Phi', nights: 4 }, { place: 'Bangkok', nights: 0 }] }] });
  const picked = await call('choose_route', { trip_id: id, option: 'A' });
  assert.match(picked.content[0].text, /no longer on it: [^.]*Night bazaar food walk in Chiang Mai/);
  await call('delete_trip', { trip_id: id });
});

// ---- the cheapest saved fare beside open flights out and home
const out = { kind: 'out', from: 'FRA', to: 'BKK', fromName: 'Frankfurt', toName: 'Bangkok', date: '2027-03-01', mode: 'flight' };
const home = { kind: 'home', from: 'BKK', to: 'FRA', fromName: 'Bangkok', toName: 'Frankfurt', date: '2027-03-11', mode: 'flight' };
const deal = (id, depart, ret, price, more = {}) => ({ id, from: 'FRA', to: 'BKK', depart, return: ret, price, currency: 'EUR', adults: 2, source: 'Kiwi.com', ...more });

test('a return saved for the trip\'s airports and dates is the cheapest found; else the nearest days with the same nights', () => {
  const today = '2027-01-01';
  assert.equal(savedFare(out, home, [deal('a', '2027-03-01', '2027-03-11', 1100), deal('b', '2027-03-01', '2027-03-11', 980), deal('c', '2027-02-28', '2027-03-10', 700)], today).id, 'b', 'its own dates win over a cheaper nearby day');
  const near = savedFare(out, home, [deal('c', '2027-02-28', '2027-03-10', 700), deal('d', '2027-02-27', '2027-03-10', 600), deal('e', '2027-03-08', '2027-03-18', 500)], today);
  assert.deepEqual([near.id, near.exact], ['c', false], 'd has another length, e is too far off');
  assert.equal(savedFare(out, home, [deal('x', '2027-03-01', '2027-03-11', 900, { to: 'HKT' })], today), null, 'another airport is another trip');
  assert.equal(savedFare(out, home, [deal('y', '2027-02-28', '2027-03-11', 900, { arrive: '2027-03-01' })], today).id, 'y', 'a night flight landing on the first day counts');
  assert.equal(savedFare(out, home, [deal('z', '2027-03-01', '2027-03-11', 900)], '2027-03-02'), null, 'a fare already gone');
});

test('the still-open line puts it beside the flights, once, with the deal id; a chosen flight or a trip without dates gets none', () => {
  const v = { trip: { start: '2027-03-01', end: '2027-03-11' }, stops: [{ place: 'Bangkok', nights: 10 }], legs: [out, home], stays: [{ place: 'Bangkok', checkout: '2027-03-11' }] };
  const line = stillOpen(v, '2027-01-01', [deal('b', '2027-03-01', '2027-03-11', 980)]);
  assert.match(line, /Still open: flights Frankfurt → Bangkok on 2027-03-01 and home from Bangkok on 2027-03-11 \(cheapest return saved for these dates: €490 a person on Kiwi\.com, deal id b; set_trip_fare puts the trip on it\), hotel in Bangkok \(most urgent first\)\./);
  const near = stillOpen(v, '2027-01-01', [deal('c', '2027-02-28', '2027-03-10', 700)]);
  assert.match(near, /no fare saved for these dates; the cheapest nearby leaves 2027-02-28 and comes back 2027-03-10: €350 a person on Kiwi\.com, deal id c; set_trip_fare moves the trip to its dates/);
  // A night flight: the day it leaves is said as such, and the day it lands beside it
  const night = stillOpen(v, '2027-01-01', [deal('n', '2027-02-26', '2027-03-09', 700, { arrive: '2027-02-27' })]);
  assert.match(night, /the cheapest nearby leaves 2027-02-26 \(lands 2027-02-27\) and comes back 2027-03-09/);
  assert.match(stillOpen(v, '2027-01-01', []), /Still open: flight Frankfurt → Bangkok on 2027-03-01, flight Bangkok → Frankfurt on 2027-03-11, hotel in Bangkok \(most urgent first\)\./, 'no fare saved: as before');
  const chosen = stillOpen({ ...v, legs: [{ ...out, chosen: { summary: 'LH 772' } }, home] }, '2027-01-01', [deal('b', '2027-03-01', '2027-03-11', 980)]);
  assert.doesNotMatch(chosen, /deal id/);
  assert.doesNotMatch(stillOpen({ ...v, trip: { ...v.trip, undated: true } }, '2027-01-01', [deal('b', '2027-03-01', '2027-03-11', 980)]), /deal id/);
});

test('opening a trip whose flights are open names the cheapest fare saved for it', async () => {
  const start = addDays(START, 30);
  await call('save_flight_deals', { country: 'Thailand', deals: [
    { from: 'FRA', to: 'BKK', depart: start, return: addDays(start, 7), price: 1300, currency: 'EUR', adults: 2, airline: 'Thai Airways', source: 'Kiwi.com' },
    { from: 'FRA', to: 'BKK', depart: start, return: addDays(start, 7), price: 1100, currency: 'EUR', adults: 2, airline: 'Lufthansa', source: 'Expedia' }] });
  const v = (await call('create_trip', { name: 'Bangkok week', start, adults: 2, home_airport: 'FRA', stops: [{ place: 'Bangkok', nights: 7 }] })).structuredContent;
  const r = await call('open_planner', { trip_id: v.trip.id });
  assert.match(r.content[0].text, /cheapest return saved for these dates: €550 a person on Expedia, deal id dl_[\w-]+; set_trip_fare puts the trip on it/);
  await call('delete_trip', { trip_id: v.trip.id });
});

test('a night flight out carried to the day it lands is not named as lost when the route changes too', async () => {
  const v = (await call('create_trip', { name: 'Night flight', start: START, adults: 2, home_airport: 'FRA', stops: LOOP })).structuredContent;
  const id = v.trip.id, first = v.legs.find((l) => l.kind === 'out');
  await call('choose_flight', { trip_id: id, leg_key: first.key, summary: 'TG 921, 21:10 FRA → 13:40 BKK (+1)', price: 1400, currency: 'EUR' });
  const r = await call('update_trip', { trip_id: id, start: addDays(START, 1), stops: LOOP.filter((s) => s.place !== 'Khao Lak') });
  assert.doesNotMatch(r.content[0].text, /the flight Frankfurt[^;.]* → Bangkok/, 'it moved with the trip');
  assert.ok(r.structuredContent.legs.find((l) => l.kind === 'out').chosen, 'still the chosen flight out');
  await call('delete_trip', { trip_id: id });
});

test('a returning traveller with one trip whose dates moved hears the cheapest fare saved near them', async () => {
  await call('plan_new_trip', { reset: true, country: 'Japan', free_from: Y + '-04-01', free_until: Y + '-04-30', min_nights: 13, max_nights: 15, home_airports: ['LHR'], adults: 2 });
  const deals = (await call('save_flight_deals', { country: 'Japan', deals: [{ from: 'LHR', to: 'HND', depart: Y + '-04-06', return: Y + '-04-20', price: 1180, currency: 'GBP', adults: 2, airline: 'ANA', source: 'Kiwi.com' }] })).structuredContent.deals;
  const trip = (await call('start_trip_from_flight', { deal_id: deals[0].id })).structuredContent.trip;
  await call('update_trip', { trip_id: trip.id, start: Y + '-04-08' });
  const home = await call('open_planner', {});
  assert.match(home.content[0].text, new RegExp(`With this one trip.*Still open: the route, flights London[^(]* → Tokyo[^(]*on ${Y}-04-08 and home from Tokyo[^(]*on ${Y}-04-22 \\(no fare saved for these dates; the cheapest nearby leaves ${Y}-04-06 and comes back ${Y}-04-20: £590 a person on Kiwi\\.com, deal id ${deals[0].id}; set_trip_fare moves the trip to its dates\\)`));
  await call('delete_trip', { trip_id: trip.id });
});
