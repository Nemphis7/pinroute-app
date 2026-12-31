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

test('when one of two visits leaves the route, its own booked hotel is named and the other visit keeps its hotel', async () => {
  const L = (nights) => ({ place: 'Lisbon', nights }), P = { place: 'Porto', nights: 3 };
  const waits = (v) => v.stays.map((s) => `${s.place} ${s.nights}: ${s.chosen?.name || (s.stale ? `waits: ${s.stale.name}` : '-')}`);
  const booked = async () => {
    const t = await trip([L(2), P, L(2)]);
    for (const [n, name] of [[0, 'Hotel First'], [2, 'Hotel Second']]) await call('choose_stay', { trip_id: t.trip.id, stay_key: t.stays[n].key, name, price: 300, currency: 'EUR', booked: true });
    return t.trip.id;
  };
  const named = (r) => /These were booked and are no longer on the route[^:]*: ([^.]*)\./.exec(text(r))?.[1] || null;
  for (const [tool, change] of [['update_trip', { stops: [P, L(2)] }], ['set_nights', { stop: 0, nights: 0 }]]) {
    const id = await booked(), r = await call(tool, { trip_id: id, ...change });
    assert.deepEqual(waits(r.structuredContent), ['Porto 3: -', 'Lisbon 2: waits: Hotel Second'], tool);
    assert.equal(named(r), `Hotel First in Lisbon (${START} to ${addDays(START, 2)})`, 'not the hotel of the visit that stays');
    const back = (await call('update_trip', { trip_id: id, stops: [L(2), P, L(2)] })).structuredContent;
    assert.deepEqual(waits(back), ['Lisbon 2: Hotel First', 'Porto 3: -', 'Lisbon 2: Hotel Second'], 'and both are there again with the route');
  }
  const last = await call('update_trip', { trip_id: await booked(), stops: [L(2), P] });
  assert.deepEqual([waits(last.structuredContent), named(last)], [['Lisbon 2: Hotel First', 'Porto 3: -'], `Hotel Second in Lisbon (${addDays(START, 5)} to ${addDays(START, 7)})`]);
  // One visit more, ahead of both: each hotel waits at the visit it was booked for, not at the new one
  const more = await call('update_trip', { trip_id: await booked(), start: addDays(START, -1), stops: [L(1), { ...P, nights: 1 }, L(2), P, L(2)] });
  assert.deepEqual(waits(more.structuredContent), ['Lisbon 1: -', 'Porto 1: -', 'Lisbon 2: waits: Hotel First', 'Porto 3: -', 'Lisbon 2: waits: Hotel Second']);
  assert.equal(named(more), null);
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

// A tour saved for a day of its stay keeps that day of the stay when the dates move
const outing = (v, name) => v.outings.find((a) => a.name === name);
test('a tour keeps its day of the stay when the whole trip moves: the 1st day stays the 1st, the 3rd the 3rd', async () => {
  const t = await trip([{ place: 'Bangkok', nights: 2 }, { place: 'Chiang Mai', nights: 4 }]);
  const arrive = addDays(START, 2);
  await call('save_activity', { trip_id: t.trip.id, place: 'Chiang Mai', name: 'Night market', date: arrive });
  await call('save_activity', { trip_id: t.trip.id, place: 'Chiang Mai', name: 'Cooking class', date: addDays(arrive, 2), time: '10:00' });
  const r = await call('update_trip', { trip_id: t.trip.id, start: addDays(START, 10) });
  const v = r.structuredContent, now = addDays(arrive, 10);
  assert.deepEqual(outing(v, 'Night market').moved, { arrive: now, depart: addDays(now, 4), to: now });
  assert.equal(outing(v, 'Cooking class').moved.to, addDays(now, 2));
  assert.match(text(r), new RegExp(`Cooking class in Chiang Mai \\(saved for ${addDays(arrive, 2)}; the stay is now ${now} to ${addDays(now, 4)}, and ${addDays(now, 2)} is the same day of the stay: save_activity`));
  const moved = (await call('save_activity', { trip_id: t.trip.id, place: 'Chiang Mai', name: 'Cooking class', date: addDays(now, 2) })).structuredContent;
  assert.equal(outing(moved, 'Cooking class').moved, null);
  assert.equal(outing(moved, 'Cooking class').time, '10:00', 'its time stays');
});

test('a stay cut too short for the tour\'s day offers its last whole day, and says it is the nearest', async () => {
  const t = await trip([{ place: 'Bangkok', nights: 2 }, { place: 'Chiang Mai', nights: 4 }]);
  const arrive = addDays(START, 2);
  await call('save_activity', { trip_id: t.trip.id, place: 'Chiang Mai', name: 'Doi Suthep', date: addDays(arrive, 3) });
  const r = await call('set_nights', { trip_id: t.trip.id, stop: 1, nights: 2 });
  assert.equal(outing(r.structuredContent, 'Doi Suthep').moved.to, addDays(arrive, 1));
  assert.match(text(r), new RegExp(`${addDays(arrive, 1)} is the nearest day in it`));
});

test('at a place visited twice, a moved tour follows the visit it was saved for', async () => {
  const t = await trip([{ place: 'Bangkok', nights: 2 }, { place: 'Chiang Mai', nights: 2 }, { place: 'Bangkok', nights: 2 }]);
  await call('save_activity', { trip_id: t.trip.id, place: 'Bangkok', name: 'River dinner', date: addDays(START, 5) });
  const v = (await call('update_trip', { trip_id: t.trip.id, start: addDays(START, 7) })).structuredContent;
  assert.deepEqual(outing(v, 'River dinner').moved, { arrive: addDays(START, 11), depart: addDays(START, 13), to: addDays(START, 12) });
});

test('a tour saved before days of the stay were kept moves to the nearest whole day, as before', async () => {
  const { newDay } = await import('../src/budget.mjs');
  assert.equal(newDay({ date: '2027-03-01' }, { arrive: '2027-03-10', depart: '2027-03-13' }), '2027-03-11');
  assert.equal(newDay({ date: '2027-03-20' }, { arrive: '2027-03-10', depart: '2027-03-13' }), '2027-03-12');
  assert.equal(newDay({ date: '2027-03-01' }, { arrive: '2027-03-10', depart: '2027-03-11' }), '2027-03-10');
});

test('marking a tour booked without a day keeps its day of the stay, also after the dates moved it out', async () => {
  const t = await trip([{ place: 'Bangkok', nights: 2 }, { place: 'Chiang Mai', nights: 4 }]);
  const id = t.trip.id, arrive = addDays(START, 2);
  await call('save_activity', { trip_id: id, place: 'Chiang Mai', name: 'Elephant park' });                       // no day yet
  await call('save_activity', { trip_id: id, place: 'Chiang Mai', name: 'Elephant park', date: addDays(arrive, 3) });
  await call('save_activity', { trip_id: id, place: 'Chiang Mai', name: 'Elephant park', booked: true });
  await call('update_trip', { trip_id: id, start: addDays(START, 10) });
  const v = (await call('save_activity', { trip_id: id, place: 'Chiang Mai', name: 'Elephant park', note: 'Pick-up at the hotel' })).structuredContent;
  assert.equal(outing(v, 'Elephant park').moved.to, addDays(arrive, 13), 'still the 4th day');
});

test('a visit that left the route: the tour goes to the stay nearest its old day', async () => {
  const t = await trip([{ place: 'Bangkok', nights: 2 }, { place: 'Chiang Mai', nights: 2 }, { place: 'Bangkok', nights: 2 }]);
  await call('save_activity', { trip_id: t.trip.id, place: 'Bangkok', name: 'River dinner', date: addDays(START, 5) });
  const v = (await call('update_trip', { trip_id: t.trip.id, start: addDays(START, 10), stops: [{ place: 'Bangkok', nights: 3 }, { place: 'Chiang Mai', nights: 3 }] })).structuredContent;
  assert.deepEqual(outing(v, 'River dinner').moved, { arrive: addDays(START, 10), depart: addDays(START, 13), to: addDays(START, 11) });
});

test('a day at a stop with no nights is saved without a day of the stay', async () => {
  const t = await trip([{ place: 'Bangkok', nights: 2 }, { place: 'Chiang Mai', nights: 0 }, { place: 'Phuket', nights: 2 }]);
  const v = (await call('save_activity', { trip_id: t.trip.id, place: 'Chiang Mai', name: 'Old town walk', date: addDays(START, 2) })).structuredContent;
  assert.equal(outing(v, 'Old town walk').nth, undefined);
  assert.equal(outing(v, 'Old town walk').moved, null);
});

// A night added earlier on the route: a tour still in its stay, but on another day of it
test('a night added earlier leaves a tour on another day of its stay: it is offered its day back, or kept on its day', async () => {
  const t = await trip([{ place: 'Bangkok', nights: 2 }, { place: 'Chiang Mai', nights: 4 }]);
  const id = t.trip.id, day = addDays(START, 4);                          // day 3 of Chiang Mai (START+2 to START+6)
  await call('save_activity', { trip_id: id, place: 'Chiang Mai', name: 'Cooking class', date: day });
  await call('save_activity', { trip_id: id, place: 'Chiang Mai', name: 'Zip line', date: day, booked: true });
  const r = await call('set_nights', { trip_id: id, stop: 0, nights: 3 });   // Chiang Mai now START+3 to START+7
  const v = r.structuredContent;
  assert.deepEqual(outing(v, 'Cooking class').shifted, { arrive: addDays(START, 3), depart: addDays(START, 7), was: 3, now: 2, to: addDays(START, 5) });
  assert.equal(outing(v, 'Cooking class').moved, null);
  assert.equal(outing(v, 'Zip line').shifted, null, 'a booked tour keeps its day');
  assert.match(text(r), new RegExp(`The stay moved under this tour: Cooking class in Chiang Mai \\(planned for the 3rd day of the stay; ${day} is now the 2nd, and ${addDays(START, 5)} the 3rd\\)`));
  const kept = (await call('save_activity', { trip_id: id, place: 'Chiang Mai', name: 'Cooking class', date: day })).structuredContent;
  assert.equal(outing(kept, 'Cooking class').shifted, null, 'saved again on its day: settled');
  const again = (await call('set_nights', { trip_id: id, stop: 0, nights: 4 })).structuredContent;   // Chiang Mai from START+4: day 1 now
  assert.equal(outing(again, 'Cooking class').shifted.to, addDays(START, 5));
  const back = (await call('save_activity', { trip_id: id, place: 'Chiang Mai', name: 'Cooking class', date: addDays(START, 5) })).structuredContent;
  assert.equal(outing(back, 'Cooking class').shifted, null);
});

test('changing the nights of the stay itself shifts nothing', async () => {
  const t = await trip([{ place: 'Bangkok', nights: 2 }, { place: 'Chiang Mai', nights: 4 }]);
  await call('save_activity', { trip_id: t.trip.id, place: 'Chiang Mai', name: 'Cooking class', date: addDays(START, 4) });
  const v = (await call('set_nights', { trip_id: t.trip.id, stop: 1, nights: 3 })).structuredContent;
  assert.equal(outing(v, 'Cooking class').shifted, null);
});

test('at a place visited twice, a day that slid into the other visit is not offered a move there', async () => {
  const t = await trip([{ place: 'Bangkok', nights: 2 }, { place: 'Chiang Mai', nights: 1 }, { place: 'Bangkok', nights: 3 }]);
  await call('save_activity', { trip_id: t.trip.id, place: 'Bangkok', name: 'River dinner', date: addDays(START, 4) });   // day 2 of the second visit
  const v = (await call('set_nights', { trip_id: t.trip.id, stop: 0, nights: 5 })).structuredContent;                   // START+4 is now in the first
  assert.equal(outing(v, 'River dinner').shifted, null);
  assert.equal(outing(v, 'River dinner').moved, null);
});

test('a trip\'s flights from a saved fare keep when the fare was found', async () => {
  await call('plan_new_trip', { reset: true, country: 'Portugal', adults: 2, home_airports: ['MUC'] });
  const d = (await call('save_flight_deals', { country: 'Portugal', deals: [{ from: 'MUC', to: 'LIS', depart: addDays(START, 30), return: addDays(START, 33), price: 580, currency: 'EUR', adults: 2, airline: 'TAP Portugal', source: 'Kiwi.com', stops: 0 }] })).structuredContent.deals[0];
  assert.ok(d.at, 'a saved fare has the time it was found');
  await new Promise((r) => setTimeout(r, 15));
  const v = (await call('start_trip_from_flight', { deal_id: d.id })).structuredContent;
  const out = v.legs.find((l) => l.kind === 'out').chosen;
  assert.equal(out.found, d.at);
  assert.ok(out.at > out.found, 'picked after it was found');
});
