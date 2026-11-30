// Who is travelling: children with their ages, the headcount from the traveller rather than a fare, and one trip
// following one traveller's booked flights.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, connect, START, addDays } from './helpers.mjs';
import { searchUrl } from '../src/hotels.mjs';
import { dealPP } from '../src/discover.mjs';

let srv, client;
const call = async (name, args) => client.callTool({ name, arguments: args });
before(async () => { srv = await startServer(); client = await connect(srv.url); });
after(async () => { await client.close(); srv.server.close(); });
const text = (r) => r.content?.[0]?.text || '';

test('the Booking.com search carries the children and their ages', () => {
  const u = new URL(searchUrl({ place: 'Palma', checkin: '2027-07-01', checkout: '2027-07-08', adults: 2, children: [6, 9], rooms: 1 }));
  assert.equal(u.searchParams.get('group_adults'), '2');
  assert.equal(u.searchParams.get('group_children'), '2');
  assert.deepEqual(u.searchParams.getAll('age'), ['6', '9']);
  assert.equal(new URL(searchUrl({ place: 'Palma', checkin: '2027-07-01', checkout: '2027-07-08' })).searchParams.get('group_children'), '0');
});

test('a fare priced for a family is per person over all of them', () => {
  assert.equal(dealPP({ price: 800, adults: 2, children: 2 }), 200);
  assert.equal(dealPP({ price: 800, adults: 2 }), 400);
});

test('a trip keeps its children: the summary, the view, the hotel links and the cost per person', async () => {
  const r = await call('create_trip', { name: 'Family', start: START, adults: 2, children: [6, 9], home_airport: 'FRA', stops: [{ place: 'Bangkok', nights: 3 }, { place: 'Phuket', nights: 4 }] });
  assert.ok(!r.isError, text(r));
  assert.deepEqual(r.structuredContent.trip.children, [6, 9]);
  assert.match(text(r), /2 adults and 2 children \(6, 9\)/);
  assert.equal(r.structuredContent.budget.adults, 4, 'cost per person counts the children');
  const link = new URL(r.structuredContent.stays[0].link);
  assert.equal(link.searchParams.get('group_children'), '2');
  assert.deepEqual(link.searchParams.getAll('age'), ['6', '9']);
  const u = (await call('update_trip', { trip_id: r.structuredContent.trip.id, children: [] })).structuredContent;
  assert.deepEqual(u.trip.children, []);
});

test('the draft keeps the children and the trip made from booked flights gets them', async () => {
  await call('plan_new_trip', { reset: true, adults: 2, children: [4] });
  const out = addDays(START, 20);
  const r = await call('add_booked_flight', { out: { from: 'FRA', to: 'SGN', date: out, departs: '21:10', arrives: '13:40', arrive_date: addDays(out, 1), number: 'QR 70' }, nights: 8 });
  assert.ok(!r.isError, text(r));
  assert.deepEqual(r.structuredContent.trip.children, [4]);
  assert.equal(r.structuredContent.trip.adults, 2);
});

test('a second booked flight does not overwrite the first without replace', async () => {
  await call('plan_new_trip', { reset: true, adults: 4 });
  const out = addDays(START, 20), back = addDays(out, 9);
  const first = await call('add_booked_flight', { out: { from: 'BER', to: 'SGN', date: out, departs: '10:00', arrives: '06:00', arrive_date: addDays(out, 1), number: 'QR 1' }, back: { from: 'SGN', to: 'BER', date: back, departs: '23:00', arrives: '06:00', number: 'QR 2' } });
  assert.ok(!first.isError, text(first));
  const id = first.structuredContent.trip.id;
  assert.equal(first.structuredContent.trip.adults, 4);
  const clash = await call('add_booked_flight', { trip_id: id, out: { from: 'LGW', to: 'SGN', date: out, departs: '12:00', arrives: '08:00', arrive_date: addDays(out, 1), number: 'VN 2' } });
  assert.ok(clash.isError);
  assert.match(text(clash), /already has a booked flight out/);
  const kept = (await call('list_trips', {})).structuredContent.trips;
  assert.ok(kept.length >= 1);
  const ok = await call('add_booked_flight', { trip_id: id, replace: true, out: { from: 'LGW', to: 'SGN', date: out, departs: '12:00', arrives: '08:00', arrive_date: addDays(out, 1), number: 'VN 2' } });
  assert.ok(!ok.isError, text(ok));
  const same = await call('add_booked_flight', { trip_id: id, out: { from: 'LGW', to: 'SGN', date: out, departs: '12:00', arrives: '08:00', arrive_date: addDays(out, 1), number: 'VN 2' } });
  assert.ok(!same.isError, 'the same flight again is just saved');
});

test('a fare for one traveller does not shrink a trip of four', async () => {
  await call('plan_new_trip', { reset: true, adults: 4, home_airports: ['BER'] });
  const dep = addDays(START, 30), ret = addDays(dep, 8);
  const saved = await call('save_flight_deals', { country: 'Thailand', deals: [{ from: 'BER', to: 'BKK', depart: dep, return: ret, price: 400, currency: 'EUR', adults: 1, airline: 'TG', source: 'Kiwi.com' }] });
  assert.ok(!saved.isError, text(saved));
  const id = saved.structuredContent.deals[0].id;
  const r = await call('start_trip_from_flight', { deal_id: id });
  assert.ok(!r.isError, text(r));
  assert.equal(r.structuredContent.trip.adults, 4);
  assert.match(text(r), /priced for 1 traveller/);
});

test('a fare for the adults only on a family trip says it does not cover the children; list_trips names them', async () => {
  await call('plan_new_trip', { reset: true, adults: 2, children: [6, 9], home_airports: ['BER'] });
  const dep = addDays(START, 30), ret = addDays(dep, 8);
  const saved = await call('save_flight_deals', { country: 'Thailand', deals: [{ from: 'BER', to: 'BKK', depart: dep, return: ret, price: 800, currency: 'EUR', airline: 'TG', source: 'Kiwi.com' }] });
  const r = await call('start_trip_from_flight', { deal_id: saved.structuredContent.deals[0].id });
  assert.match(text(r), /priced for 2 traveller/);
  assert.match(text(r), /2 adults and 2 children \(6, 9\)/);
  assert.match(text(await call('list_trips', {})), /2 adults and 2 children \(6, 9\)/);
});
