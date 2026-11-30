// Changing the route or the dates after picks were made: stays follow one stop, booked flights are guarded,
// what drops off the route is named, and a pick left on old dates still counts in the cost.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, connect, START, addDays } from './helpers.mjs';

let srv, client;
const call = async (name, args) => client.callTool({ name, arguments: args });
before(async () => { srv = await startServer(); client = await connect(srv.url); });
after(async () => { await client.close(); srv.server.close(); });
const text = (r) => r.content?.[0]?.text || '';
const trip = async (stops) => (await call('create_trip', { name: 'Redo', start: START, adults: 2, home_airport: 'FRA', stops })).structuredContent;

test('a stay left on old dates shows on one visit of a repeated place, not both', async () => {
  const t = await trip([{ place: 'Bangkok', nights: 2 }, { place: 'Chiang Mai', nights: 2 }, { place: 'Bangkok', nights: 2 }]);
  const first = t.stays[0];
  await call('choose_stay', { trip_id: t.trip.id, stay_key: first.key, name: 'Hostel One', price: 20, currency: 'EUR' });
  const moved = (await call('set_nights', { trip_id: t.trip.id, stop: 0, nights: 3 })).structuredContent;
  const stale = moved.stays.filter((s) => s.place === 'Bangkok' && s.stale);
  assert.equal(stale.length, 1, 'the old pick goes to one stop');
  assert.equal(stale[0].stop, 0, 'the one it was picked for');
});

test('a pick left on old dates still counts in the cost, marked date moved', async () => {
  const t = await trip([{ place: 'Bangkok', nights: 2 }, { place: 'Chiang Mai', nights: 2 }]);
  await call('choose_stay', { trip_id: t.trip.id, stay_key: t.stays[0].key, name: 'Hostel One', price: 80, currency: 'EUR' });
  const v = (await call('set_nights', { trip_id: t.trip.id, stop: 0, nights: 3 })).structuredContent;
  const line = v.budget.lines.find((l) => l.kind === 'hotel' && l.moved);
  assert.ok(line, 'listed');
  assert.equal(line.price, 80);
  assert.equal(v.budget.totals[0].total, 80);
  assert.equal(v.budget.open.hotels, 1, 'only Chiang Mai is still to pick');
});

test('changing nights is refused while it would move a booked flight; the reply says which', async () => {
  const t = await trip([{ place: 'Bangkok', nights: 2 }, { place: 'Chiang Mai', nights: 2 }]);
  const leg = t.legs.find((l) => l.mode === 'flight' && l.kind === 'flight');
  assert.ok(leg, 'a flight between the stops');
  await call('choose_flight', { trip_id: t.trip.id, leg_key: leg.key, summary: 'TG 100, 10:00 BKK → CNX', price: 60, currency: 'EUR' });
  await call('mark_leg', { trip_id: t.trip.id, leg_key: leg.key, booked: true });
  const r = await call('set_nights', { trip_id: t.trip.id, stop: 0, nights: 3 });
  assert.ok(r.isError);
  assert.match(text(r), /Bangkok → Chiang Mai/);
  assert.match(text(r), /booked/);
  const r2 = await call('update_trip', { trip_id: t.trip.id, start: addDays(START, 1) });
  assert.ok(r2.isError, 'a new start date moves it too');
  const kept = (await call('set_nights', { trip_id: t.trip.id, stop: 1, nights: 3 }));
  assert.ok(!kept.isError, 'nights after the flight leave it where it is');
});

test('a booked hotel on a stop that leaves the route is named in the reply', async () => {
  const t = await trip([{ place: 'Bangkok', nights: 2 }, { place: 'Chiang Mai', nights: 2 }, { place: 'Phuket', nights: 2 }]);
  const st = t.stays.find((s) => s.place === 'Chiang Mai');
  await call('choose_stay', { trip_id: t.trip.id, stay_key: st.key, name: 'Lanna House', price: 90, currency: 'EUR', booked: true });
  const r = await call('update_trip', { trip_id: t.trip.id, stops: [{ place: 'Bangkok', nights: 2 }, { place: 'Phuket', nights: 4 }] });
  assert.ok(!r.isError, text(r));
  assert.match(text(r), /Lanna House in Chiang Mai/);
  assert.match(text(r), /cancel or change/);
});

test('a booked hotel on a removed second visit is named, and a booked flight is guarded without a saved pick', async () => {
  const t = await trip([{ place: 'Bangkok', nights: 2 }, { place: 'Chiang Mai', nights: 2 }, { place: 'Bangkok', nights: 2 }]);
  await call('choose_stay', { trip_id: t.trip.id, stay_key: t.stays[2].key, name: 'Second Stay', price: 50, currency: 'EUR', booked: true });
  const r = await call('update_trip', { trip_id: t.trip.id, stops: [{ place: 'Bangkok', nights: 2 }, { place: 'Chiang Mai', nights: 2 }] });
  assert.match(text(r), /Second Stay in Bangkok/);
  assert.match(text(r), /Trip id/, 'the trip summary stays in the reply');
  const u = await trip([{ place: 'Bangkok', nights: 2 }, { place: 'Chiang Mai', nights: 2 }]);
  const leg = u.legs.find((l) => l.kind === 'flight');
  await call('mark_leg', { trip_id: u.trip.id, leg_key: leg.key, booked: true });
  assert.ok((await call('set_nights', { trip_id: u.trip.id, stop: 0, nights: 3 })).isError);
});

test('a ride picked for one hop between island places is not pinned on another hop that shares the airport', async () => {
  const S = (place, nights, lat, lon) => ({ place, nights, airport: 'PMI', lat, lon });
  const t = await trip([S('Alcúdia', 2, 39.853, 3.121), S('Palma', 2, 39.57, 2.65), S('Cala Millor', 2, 39.59, 3.38)]);
  const hop = t.legs.find((l) => l.fromName === 'Alcúdia');
  await call('save_transport_options', { trip_id: t.trip.id, leg_key: hop.key, options: [{ mode: 'taxi', price: 75, currency: 'EUR', note: 'Private transfer' }] });
  await call('choose_transport', { trip_id: t.trip.id, leg_key: hop.key, option: 0 });
  const redo = (await call('update_trip', { trip_id: t.trip.id, stops: [S('Pollença', 2, 39.9, 3.08), S('Cala Millor', 2, 39.59, 3.38), S('Palma', 2, 39.57, 2.65)] })).structuredContent;
  const other = redo.legs.find((l) => l.fromName === 'Pollença');
  assert.ok(!other.chosen && !other.stale, 'the Alcúdia pick does not show on Pollença → Cala Millor');
});

test('a booked ride that lands on another pair is dropped and named, its booked mark cleared; a flight pick survives a stop rename', async () => {
  const S = (place, nights, lat, lon) => ({ place, nights, airport: 'PMI', lat, lon });
  const t = await trip([S('Alcúdia', 2, 39.853, 3.121), S('Palma', 2, 39.57, 2.65), S('Cala Millor', 2, 39.59, 3.38)]);
  const hop = t.legs.find((l) => l.fromName === 'Alcúdia');
  await call('save_transport_options', { trip_id: t.trip.id, leg_key: hop.key, options: [{ mode: 'taxi', price: 75, currency: 'EUR' }] });
  await call('choose_transport', { trip_id: t.trip.id, leg_key: hop.key, option: 0 });
  await call('mark_leg', { trip_id: t.trip.id, leg_key: hop.key, booked: true });
  const out = t.legs.find((l) => l.kind === 'out');
  await call('choose_flight', { trip_id: t.trip.id, leg_key: out.key, summary: 'LH 1, 08:00 FRA → 10:00 PMI', price: 200, currency: 'EUR' });
  const r = await call('update_trip', { trip_id: t.trip.id, stops: [S('Alcudia', 2, 39.853, 3.121), S('Cala Millor', 2, 39.59, 3.38), S('Palma', 2, 39.57, 2.65)] });
  assert.ok(!r.isError, text(r));
  assert.ok(r.structuredContent.legs.find((l) => l.kind === 'out').chosen, 'the flight pick stays through the spelling change');
  const first = r.structuredContent.legs.find((l) => l.fromName === 'Alcudia');
  assert.ok(!first.chosen && !first.booked, 'no pick and no booked mark on the other pair');
  assert.match(text(r), /Alcúdia → Palma/, 'the booked ride that was dropped is named');
});

test('choose_route drops a pick that lands on another pair too', async () => {
  const S = (place, nights, lat, lon) => ({ place, nights, airport: 'PMI', lat, lon });
  const t = await trip([S('Alcúdia', 2, 39.853, 3.121), S('Palma', 2, 39.57, 2.65), S('Cala Millor', 2, 39.59, 3.38)]);
  const hop = t.legs.find((l) => l.fromName === 'Alcúdia');
  await call('save_transport_options', { trip_id: t.trip.id, leg_key: hop.key, options: [{ mode: 'taxi', price: 75, currency: 'EUR' }] });
  await call('choose_transport', { trip_id: t.trip.id, leg_key: hop.key, option: 0 });
  await call('suggest_routes', { trip_id: t.trip.id, options: [{ name: 'Other', stops: [S('Pollença', 2, 39.9, 3.08), S('Cala Millor', 2, 39.59, 3.38), S('Palma', 2, 39.57, 2.65)] }] });
  const r = await call('choose_route', { trip_id: t.trip.id, option: 'A' });
  assert.ok(!r.isError, text(r));
  assert.ok(!r.structuredContent.legs.find((l) => l.fromName === 'Pollença').chosen);
});
