// What is saved or booked for a leg stays with that leg: where two legs share their airports and the day, when the dates
// move, when stops change, and when only a booking is noted. Towns and islands without an airport of their own share one:
// Kyoto, Nara and Osaka are KIX, Krabi, Koh Phi Phi, Koh Lanta and Ao Nang are KBV.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, connect, START, addDays } from './helpers.mjs';
import { legs, movedKeys, carryHops } from '../src/trips.mjs';
import { stillBooked } from '../src/stillbooked.mjs';
import { tripEvents } from '../src/calendar.mjs';
import * as store from '../src/store.mjs';

let srv, client;
before(async () => { srv = await startServer(); client = await connect(srv.url); });
after(async () => { await client.close(); srv.server.close(); });
const raw = async (name, args) => { const r = await client.callTool({ name, arguments: args }); return { error: !!r.isError, said: (r.content?.[0]?.text || '').split('\nWhen this answer')[0], v: r.structuredContent }; };
const call = async (name, args) => { const r = await raw(name, args); assert.ok(!r.error, r.said); return r; };
const trip = async (stops, extra = {}) => { const { v } = await call('create_trip', { name: 'Legs', start: START, adults: 2, stops, ...extra }); return { id: v.trip.id, v }; };
const on = (n) => addDays(START, n);
const hop = (v, from, to) => v.legs.find((l) => l.fromName === from && l.toName === to);
// A ride found for a leg and chosen, booked under a number when one is given
async function ride(id, leg_key, operator, ref, mode = 'ferry') {
  await call('save_transport_options', { trip_id: id, leg_key, options: [{ mode, operator, depart: '11:30', arrive: '12:30', price: 450, currency: 'THB' }] });
  await call('choose_transport', { trip_id: id, leg_key, option: 0 });
  if (ref) await call('mark_leg', { trip_id: id, leg_key, booked: true, note: ref });
}
// What each leg shows: the ride chosen on its day, its booking, and a ride left on another day
const shows = (v) => Object.fromEntries(v.legs.filter((l) => l.kind === 'ground').map((l) => [`${l.fromName} → ${l.toName}`, [l.chosen?.summary.split(', ')[1] || null, l.booked && l.note, l.stale ? `${l.stale.summary?.split(', ')[1] || l.stale.note} on ${l.stale.date}` : null]]));

test('two legs that share their airports and the day have a key each, and what is saved for one stays off the other', async () => {
  const { id, v } = await trip([{ place: 'Kyoto', nights: 3 }, { place: 'Nara', nights: 0 }, { place: 'Osaka', nights: 2 }]);
  const day = on(3);
  assert.deepEqual(v.legs.map((l) => l.key), [`leg|KIX|KIX|${day}`, `leg|KIX|KIX|${day}|2`]);
  await ride(id, hop(v, 'Nara', 'Osaka').key, 'Kintetsu', 'seat 5A', 'train');
  const now = (await call('open_planner', { trip_id: id })).v;
  assert.deepEqual(shows(now), { 'Kyoto → Nara': [null, false, null], 'Nara → Osaka': ['Kintetsu', 'seat 5A', null] });
  assert.equal(hop(now, 'Kyoto', 'Nara').rides, undefined, 'nor the rides found for the other leg');
  assert.deepEqual(now.budget.lines.filter((x) => x.kind === 'transfer').map((x) => x.state), ['open', 'booked']);
  assert.equal(now.budget.totals[0].total, 900, 'and it is counted once');
  // Every trip of this kind: there and back in a day, and a round through two towns
  for (const names of [['Lisbon', 'Sintra', 'Lisbon'], ['Florence', 'Siena', 'San Gimignano', 'Florence'], ['Krabi', 'Koh Phi Phi', 'Koh Lanta']]) {
    const keys = (await trip(names.map((place, i) => ({ place, nights: i && i < names.length - 1 ? 0 : 2 })))).v.legs.map((l) => l.key);
    assert.equal(new Set(keys).size, names.length - 1, keys.join(' '));
    assert.ok(keys.every((k) => k.split('|')[3] === on(2)), 'the day stays the fourth part');
  }
});

test('the second leg of a day keeps its ride when a night is added between them, and when it is taken out again', async () => {
  const { id, v } = await trip([{ place: 'Kyoto', nights: 3 }, { place: 'Nara', nights: 0 }, { place: 'Osaka', nights: 2 }]);
  await ride(id, hop(v, 'Kyoto', 'Nara').key, 'JR Nara Line', 'ref one', 'train');
  await ride(id, hop(v, 'Nara', 'Osaka').key, 'Kintetsu', 'ref two', 'train');
  const apart = await call('set_nights', { trip_id: id, stop: 1, nights: 1 });
  assert.deepEqual(shows(apart.v), { 'Kyoto → Nara': ['JR Nara Line', 'ref one', null], 'Nara → Osaka': [null, false, `Kintetsu on ${on(3)}`] });
  // Named for the day it was booked, also on the way out: deleting the trip lists it with that day, not the number of its key
  assert.deepEqual(stillBooked(store.getTrip(store.LOCAL, id)).map((b) => [b.name, b.date, b.note]), [['Train Kyoto → Nara', on(3), 'ref one'], ['Train Nara → Osaka', on(3), 'ref two']]);
  const back = await call('set_nights', { trip_id: id, stop: 1, nights: 0 });
  assert.deepEqual(shows(back.v), { 'Kyoto → Nara': ['JR Nara Line', 'ref one', null], 'Nara → Osaka': ['Kintetsu', 'ref two', null] });
});

test('a trip saved while two legs shared a key: a ride goes to the leg it was saved for, a bare booking stays with the first', async () => {
  const { id } = await trip([{ place: 'Kyoto', nights: 3 }, { place: 'Nara', nights: 0 }, { place: 'Osaka', nights: 2 }]);
  const key = `leg|KIX|KIX|${on(3)}`, old = store.getTrip(store.LOCAL, id), chosen = { summary: 'Train, Kintetsu, 17:00–17:40, Nara → Osaka', price: 1360, currency: 'JPY', ride: 'train', names: ['Nara', 'Osaka'] };
  store.putTrip(store.LOCAL, { ...old, choices: { [key]: chosen }, rides: { [key]: { options: [{ mode: 'train', operator: 'Kintetsu' }], names: ['Nara', 'Osaka'] } }, marks: { [key]: { booked: true, note: 'seat 5A' } } });
  let v = (await call('open_planner', { trip_id: id })).v;
  assert.deepEqual(shows(v), { 'Kyoto → Nara': [null, false, null], 'Nara → Osaka': ['Kintetsu', 'seat 5A', null] });
  assert.deepEqual(v.legs.map((l) => l.rides?.length || 0), [0, 1]);
  const { events } = tripEvents(store.getTrip(store.LOCAL, id));
  assert.deepEqual(events.filter((e) => /→/.test(e.summary)).map((e) => /Booked: seat 5A/.test(e.description)), [false, true], 'the calendar says it on the same leg');
  store.putTrip(store.LOCAL, { ...old, marks: { [key]: { booked: true, note: 'morning train' } } });
  v = (await call('open_planner', { trip_id: id })).v;
  assert.deepEqual(shows(v), { 'Kyoto → Nara': [null, 'morning train', null], 'Nara → Osaka': [null, false, null] });
});

// Koh Phi Phi, Koh Lanta and Ao Nang are all KBV, so a change of dates or stops puts one hop on the key another one had
const ISLANDS = [{ place: 'Koh Phi Phi', nights: 3 }, { place: 'Koh Lanta', nights: 3 }, { place: 'Ao Nang', nights: 2 }];
const open = async (id) => (await call('open_planner', { trip_id: id })).v;
const waits = (day) => `Chaokoh on ${day}`;

test('a ride booked for one hop is never shown or counted on another that comes to its key when the dates move', async () => {
  const { id, v } = await trip(ISLANDS), day = on(3);
  await ride(id, hop(v, 'Koh Phi Phi', 'Koh Lanta').key, 'Chaokoh', 'REF PP-LANTA');
  const early = await call('update_trip', { trip_id: id, start: on(-3) });
  assert.equal(hop(early.v, 'Koh Lanta', 'Ao Nang').key, `leg|KBV|KBV|${day}`, 'the other hop has the day of the ferry now');
  assert.deepEqual(shows(early.v), { 'Koh Phi Phi → Koh Lanta': [null, false, waits(day)], 'Koh Lanta → Ao Nang': [null, false, null] });
  assert.match(early.said, new RegExp(`the ferry Koh Phi Phi → Koh Lanta \\(saved for ${day}, marked booked`));
  assert.doesNotMatch(early.said, /no longer on the route|picked again/, 'it is on the route still');
  assert.deepEqual(early.v.budget.lines.filter((x) => x.kind === 'transfer').map((x) => [x.state, !!x.moved]), [['booked', true], ['open', false]], 'paid for, on its old day');
  const saved = store.getTrip(store.LOCAL, id);
  assert.ok(tripEvents(saved).events.filter((e) => /Koh Lanta → Ao Nang/.test(e.summary)).every((e) => !/PP-LANTA|Chaokoh/.test(e.description)), 'nor on that hop in the calendar');
  assert.deepEqual(stillBooked(saved).map((b) => [b.name, b.date, b.note]), [['Ferry Koh Phi Phi → Koh Lanta', day, 'REF PP-LANTA']]);
  assert.deepEqual(shows((await call('update_trip', { trip_id: id, start: START })).v)['Koh Phi Phi → Koh Lanta'], ['Chaokoh', 'REF PP-LANTA', null], 'and it is there again with its day');
  // The same with fewer nights, one stop after the other
  await call('set_nights', { trip_id: id, stop: 0, nights: 1 });
  const less = await call('set_nights', { trip_id: id, stop: 1, nights: 2 });
  assert.deepEqual(shows(less.v), { 'Koh Phi Phi → Koh Lanta': [null, false, waits(day)], 'Koh Lanta → Ao Nang': [null, false, null] });
  // What is booked for the other hop on that day stands beside it, each with its own reference
  await ride(id, hop(less.v, 'Koh Lanta', 'Ao Nang').key, 'Tigerline', 'REF LANTA-AN');
  assert.deepEqual(shows(await open(id)), { 'Koh Phi Phi → Koh Lanta': [null, false, waits(day)], 'Koh Lanta → Ao Nang': ['Tigerline', 'REF LANTA-AN', null] });
  await call('set_nights', { trip_id: id, stop: 0, nights: 3 });
  const both = await call('set_nights', { trip_id: id, stop: 1, nights: 3 });
  assert.deepEqual(shows(both.v), { 'Koh Phi Phi → Koh Lanta': ['Chaokoh', 'REF PP-LANTA', null], 'Koh Lanta → Ao Nang': [null, false, `Tigerline on ${day}`] });
});

test('a booking for two places that are no longer joined is named, not left on the leg that has its key now, and is there again with them', async () => {
  const { id, v } = await trip(ISLANDS), day = on(3), key = hop(v, 'Koh Phi Phi', 'Koh Lanta').key;
  await call('mark_leg', { trip_id: id, leg_key: key, booked: true, note: 'Tigerline 10:00 REF 77', price: 900, currency: 'THB' });
  const named = new RegExp(`These were booked and are no longer on the route, so they are not shown or counted: the ride Koh Phi Phi → Koh Lanta on ${day}\\.`);
  const swapped = await call('update_trip', { trip_id: id, stops: [ISLANDS[1], ISLANDS[0], ISLANDS[2]] });
  assert.equal(hop(swapped.v, 'Koh Lanta', 'Koh Phi Phi').key, key);
  assert.deepEqual(shows(swapped.v), { 'Koh Lanta → Koh Phi Phi': [null, false, null], 'Koh Phi Phi → Ao Nang': [null, false, null] });
  assert.match(swapped.said, named);
  assert.equal(swapped.v.budget.totals.length, 0, 'the 900 baht are not counted for a hop nobody booked');
  assert.deepEqual(shows((await call('update_trip', { trip_id: id, stops: ISLANDS })).v)['Koh Phi Phi → Koh Lanta'], [null, 'Tigerline 10:00 REF 77', null]);
  // A ride chosen and booked, and a route option through other towns with the same airport
  await ride(id, key, 'Chaokoh', 'REF PP-LANTA');
  await call('suggest_routes', { trip_id: id, options: [{ name: 'Islands', stops: ISLANDS }, { name: 'Mainland', stops: [{ place: 'Krabi', nights: 3 }, { place: 'Ao Nang', nights: 3 }, { place: 'Koh Jum', nights: 2, airport: 'KBV', island: true }] }] });
  const other = await call('choose_route', { trip_id: id, option: 'B' });
  assert.deepEqual(shows(other.v), { 'Krabi → Ao Nang': [null, false, null], 'Ao Nang → Koh Jum': [null, false, null] });
  assert.match(other.said, named);
  assert.deepEqual(shows((await call('choose_route', { trip_id: id, option: 'A' })).v)['Koh Phi Phi → Koh Lanta'], ['Chaokoh', 'REF PP-LANTA', null]);
});

test('a stop that only goes by another name keeps its ride, one that merely shares the airport does not', () => {
  const at = (place, lat, lon, iata = 'KBV') => ({ place, nights: 3, lat, lon, iata });
  const phi = at('Koh Phi Phi', 7.74, 98.77), lanta = at('Koh Lanta', 7.62, 99.03), saved = { start: START, stops: [phi, lanta] }, key = `leg|KBV|KBV|${on(3)}`;
  const names = ['Koh Phi Phi', 'Koh Lanta'], t = { ...saved, choices: { [key]: { summary: 'Ferry', ride: 'ferry', names } }, marks: { [key]: { booked: true, names } }, rides: { [key]: { options: [], names } } };
  const kept = (stops) => { const x = carryHops(t, { ...t, stops }); return legs(x).filter((l) => x.choices[l.key] && x.marks[l.key]?.booked && x.rides[l.key]).map((l) => [x.choices[l.key].names, x.marks[l.key].names, x.rides[l.key].names].map((n) => n.join(' → ')).join(', ')); };
  assert.deepEqual(kept([at('Tonsai Village', 7.741, 98.775), lanta]), [Array(3).fill('Tonsai Village → Koh Lanta').join(', ')], 'the same spot under another name');
  assert.deepEqual(kept([phi, at('Koh Lanta Yai', 7.63, 99.04)]), [Array(3).fill('Koh Phi Phi → Koh Lanta Yai').join(', ')]);
  assert.deepEqual(kept([at('Krabi', 8.09, 98.91), lanta]), [], 'Krabi is 40 km from Koh Phi Phi and has its airport');
  assert.deepEqual(kept([phi, at('Ao Nang', 8.03, 98.82)]), []);
  // Known only by its airport's position: two towns there are not one place
  const ap = (place) => at(place, 8.0991, 98.9862), there = { start: START, stops: [ap('Krabi Town'), lanta], marks: { [key]: { booked: true, names: ['Krabi Town', 'Koh Lanta'] } } };
  assert.ok(!carryHops(there, { ...there, stops: [ap('Khlong Thom'), lanta] }).marks[key]);
  // Rome is Roma
  const italy = [at('Florence', 43.77, 11.25, 'FLR'), at('Rome', 41.9, 12.49, 'FCO')], rail = `leg|FLR|FCO|${on(3)}`, it = { start: START, stops: italy, marks: { [rail]: { booked: true, names: ['Florence', 'Rome'] } } };
  assert.deepEqual(carryHops(it, { ...it, stops: [italy[0], { ...italy[1], place: 'Roma', lat: undefined, lon: undefined }] }).marks[rail].names, ['Florence', 'Roma']);
});

test('a booked flight stays booked when the stop it goes to is another town of the same airport', async () => {
  const { id, v } = await trip([{ place: 'Bangkok', nights: 3 }, { place: 'Krabi', nights: 3 }, { place: 'Koh Lanta', nights: 2 }]);
  const flight = hop(v, 'Bangkok', 'Krabi');
  assert.equal(flight.mode, 'flight');
  await call('mark_leg', { trip_id: id, leg_key: flight.key, booked: true, note: 'TG 241' });
  assert.equal(store.getTrip(store.LOCAL, id).marks[flight.key].names, undefined, 'a flight is told by its airports');
  const r = await call('update_trip', { trip_id: id, stops: [{ place: 'Bangkok', nights: 3 }, { place: 'Ao Nang', nights: 3 }, { place: 'Koh Lanta', nights: 2 }] });
  assert.equal(hop(r.v, 'Bangkok', 'Ao Nang').note, 'TG 241');
  assert.doesNotMatch(r.said, /no longer on the route/);
});

test('the same stops sent again with other airports of their cities keep the ride and the booking between them', async () => {
  const cities = [['Tokyo', 4, 'NRT', 35.68, 139.76], ['Kyoto', 3, 'ITM', 35.01, 135.76], ['Hiroshima', 2, 'HIJ', 34.39, 132.46]], { id, v } = await trip(cities.map(([place, nights]) => ({ place, nights })));
  await ride(id, v.legs[0].key, 'JR Nozomi', 'seat 5A', 'train');
  await call('mark_leg', { trip_id: id, leg_key: v.legs[1].key, booked: true, note: 'seat 7C' });
  const r = await call('update_trip', { trip_id: id, stops: cities.map(([place, nights, airport, lat, lon]) => ({ place, nights, airport, lat, lon })) });
  assert.deepEqual(r.v.legs.map((l) => l.key), [`leg|NRT|ITM|${on(4)}`, `leg|ITM|HIJ|${on(7)}`]);
  assert.deepEqual(shows(r.v), { 'Tokyo → Kyoto': ['JR Nozomi', 'seat 5A', null], 'Kyoto → Hiroshima': [null, 'seat 7C', null] });
  assert.doesNotMatch(r.said, /no longer on the route|need a new pick/);
});

test('a booked ride and a booked hotel left on old dates are named when their stop leaves the route', async () => {
  const { id, v } = await trip([{ place: 'Lisbon', nights: 2 }, { place: 'Porto', nights: 3 }, { place: 'Coimbra', nights: 1 }]);
  await ride(id, hop(v, 'Porto', 'Coimbra').key, 'CP', 'seat 12', 'train');
  await call('choose_stay', { trip_id: id, stay_key: v.stays[1].key, name: 'Hotel Douro', price: 300, currency: 'EUR', booked: true });
  await call('set_nights', { trip_id: id, stop: 0, nights: 3 });
  const r = await call('update_trip', { trip_id: id, stops: [{ place: 'Lisbon', nights: 3 }, { place: 'Faro', nights: 4 }] });
  assert.match(r.said, new RegExp(`no longer on the route, so they are not shown or counted: the ride Porto → Coimbra on ${on(5)}; Hotel Douro in Porto \\(${on(2)} to ${on(5)}\\)\\.`));
});

test('a ferry only marked booked waits on its old day with its note and price when the dates move, and is marked on the new one', async () => {
  const { id, v } = await trip([{ place: 'Athens', nights: 2 }, { place: 'Naxos', nights: 3, island: true }, { place: 'Santorini', nights: 3, island: true }]);
  const ferry = (x) => hop(x, 'Naxos', 'Santorini'), cost = (x) => x.budget.lines.filter((l) => l.kind === 'transfer' && l.key === ferry(x).key).map((l) => [l.state, l.price, l.currency, !!l.moved]);
  await call('mark_leg', { trip_id: id, leg_key: ferry(v).key, booked: true, note: 'SeaJets 10:45, ref SJ-99812', price: 96, currency: 'EUR' });
  const later = await call('set_nights', { trip_id: id, stop: 0, nights: 3 }), waiting = ferry(later.v).stale;
  assert.deepEqual([ferry(later.v).booked, waiting.date, waiting.booked, waiting.note, waiting.price, waiting.currency], [false, on(5), true, 'SeaJets 10:45, ref SJ-99812', 96, 'EUR']);
  assert.match(later.said, new RegExp(`The dates moved, so these need a new pick: the ferry Naxos → Santorini \\(saved for ${on(5)}, marked booked, SeaJets 10:45, ref SJ-99812, EUR 96; once the company has changed it, mark_leg with booked true puts it on ${on(6)}\\)`));
  assert.doesNotMatch(later.said, /no longer on the route/);
  assert.deepEqual(cost(later.v), [['booked', 96, 'EUR', true]], 'the money is spent all the same');
  assert.deepEqual(stillBooked(store.getTrip(store.LOCAL, id)).map((b) => [b.name, b.date, b.note]), [['Ferry Naxos → Santorini', on(5), 'SeaJets 10:45, ref SJ-99812']]);
  // Changed with the company: the note and the price come along, and nothing stays on the old day
  const again = (await call('mark_leg', { trip_id: id, leg_key: ferry(later.v).key, booked: true })).v;
  assert.deepEqual([ferry(again).booked, ferry(again).note, ferry(again).paid.price, ferry(again).stale], [true, 'SeaJets 10:45, ref SJ-99812', 96, null]);
  assert.deepEqual(Object.keys(store.getTrip(store.LOCAL, id).marks), [ferry(again).key]);
  // Given up instead, on the way back to the first dates; and one whose stop leaves the route is named
  const back = (await call('set_nights', { trip_id: id, stop: 0, nights: 2 })).v, off = (await call('mark_leg', { trip_id: id, leg_key: ferry(back).key, booked: false })).v;
  assert.deepEqual([ferry(back).stale.date, ferry(off).stale, ferry(off).booked, cost(off)[0][0]], [on(6), null, false, 'open']);
  await call('mark_leg', { trip_id: id, leg_key: ferry(off).key, booked: true });
  await call('set_nights', { trip_id: id, stop: 0, nights: 3 });
  const gone = await call('update_trip', { trip_id: id, stops: [{ place: 'Athens', nights: 3 }, { place: 'Naxos', nights: 3, island: true }] });
  assert.match(gone.said, new RegExp(`no longer on the route, so they are not shown or counted: the ride Naxos → Santorini on ${on(5)}\\.`));
});

// Saved before any of this: the ferry stayed under its key whatever two places the leg joined
test('a trip saved before keeps showing what it showed, except a ride whose own hop is on the route', async () => {
  const { id } = await trip(ISLANDS), day = on(3), key = `leg|KBV|KBV|${day}`, was = store.getTrip(store.LOCAL, id);
  const ferry = (names) => ({ summary: `Ferry, Chaokoh, ${names.join(' → ')}`, price: 900, currency: 'THB', ride: 'ferry', names }), mark = { booked: true, note: 'REF 77' };
  const read = async (more) => { store.putTrip(store.LOCAL, { ...was, choices: undefined, marks: undefined, rides: undefined, ...more }); return shows(await open(id)); };
  // A renamed stop: no leg joins the two names any more. It is shown where it was, and goes by its leg's places from now on
  assert.deepEqual((await read({ choices: { [key]: ferry(['Phi Phi Don', 'Lanta Old Town']) }, marks: { [key]: mark } }))['Koh Phi Phi → Koh Lanta'], ['Chaokoh', 'REF 77', null]);
  const moved = await call('update_trip', { trip_id: id, start: on(-3) });
  assert.deepEqual(shows(moved.v), { 'Koh Phi Phi → Koh Lanta': [null, false, waits(day)], 'Koh Lanta → Ao Nang': [null, false, null] }, 'and moves with that leg');
  // Rides looked up again since the stop was renamed are for its new name: they don't push the booked ferry off its leg
  const since = await read({ choices: { [key]: ferry(['Phi Phi Don', 'Koh Lanta']) }, marks: { [key]: mark }, rides: { [key]: { options: [{ mode: 'ferry', operator: 'Tigerline' }], names: ['Koh Phi Phi', 'Koh Lanta'] } } });
  assert.deepEqual(since['Koh Phi Phi → Koh Lanta'], ['Chaokoh', 'REF 77', null]);
  assert.equal(hop(await open(id), 'Koh Phi Phi', 'Koh Lanta').rides?.length, 1, 'and they are there to choose from');
  // The dates had moved before: the ferry of the first hop was shown on the second. It goes back to its own
  assert.deepEqual(await read({ start: on(-3), choices: { [key]: ferry(['Koh Phi Phi', 'Koh Lanta']) }, marks: { [key]: mark } }), { 'Koh Phi Phi → Koh Lanta': [null, false, waits(day)], 'Koh Lanta → Ao Nang': [null, false, null] });
  // A booking without a word on its places is for the leg it is on, and is known by its places once it was read
  assert.deepEqual((await read({ marks: { [key]: mark } }))['Koh Phi Phi → Koh Lanta'], [null, 'REF 77', null]);
  const swapped = await call('update_trip', { trip_id: id, stops: [ISLANDS[1], ISLANDS[0], ISLANDS[2]] });
  assert.deepEqual(shows(swapped.v)['Koh Lanta → Koh Phi Phi'], [null, false, null]);
  assert.match(swapped.said, /no longer on the route, so they are not shown or counted: the ride Koh Phi Phi → Koh Lanta/);
});

test('a booking whose ride was kept on its new day waits for no leg any more, and is counted once', async () => {
  const cities = await trip([{ place: 'Tokyo', nights: 2 }, { place: 'Kyoto', nights: 2 }, { place: 'Tokyo', nights: 2 }, { place: 'Kyoto', nights: 2 }]);
  const keep = async (id, from, to) => {
    const moved = (await call('update_trip', { trip_id: id, start: on(1) })).v, key = hop(moved, from, to).key;
    return { key, said: (await call('choose_transport', { trip_id: id, leg_key: key, same_ride: true })).said, v: (await call('open_planner', { trip_id: id })).v };
  };
  const rides = (v) => v.legs.filter((l) => l.kind === 'ground').map((l) => [l.chosen?.summary.split(', ')[1] || null, l.booked, l.stale]), spent = (v) => v.budget.lines.filter((x) => x.kind === 'transfer' && x.price).map((x) => x.price);
  await ride(cities.id, hop(cities.v, 'Tokyo', 'Kyoto').key, 'Nozomi', 'SEAT 5A', 'train');
  const kept = await keep(cities.id, 'Tokyo', 'Kyoto');
  assert.deepEqual([rides(kept.v), spent(kept.v)], [[['Nozomi', false, null], [null, false, null], [null, false, null]], [900]]);
  assert.match(kept.said, /It was marked booked for the old day: change the booking with the company/);
  assert.deepEqual(stillBooked(store.getTrip(store.LOCAL, cities.id)).map((b) => b.note), ['SEAT 5A'], 'nobody cancelled it, so deleting the trip still names it');
  // Booked again for the new day and then given up: the old booking does not come back in its place
  const { id, v } = await trip([{ place: 'Athens', nights: 2 }, { place: 'Naxos', nights: 3, island: true }, { place: 'Santorini', nights: 3, island: true }]);
  await ride(id, hop(v, 'Naxos', 'Santorini').key, 'SeaJets', 'SJ-1');
  const { key } = await keep(id, 'Naxos', 'Santorini');
  await call('mark_leg', { trip_id: id, leg_key: key, booked: true, note: 'SJ-2' });
  const open = (await call('clear_flight', { trip_id: id, leg_key: key })).v;
  assert.deepEqual([hop(open, 'Naxos', 'Santorini').booked, hop(open, 'Naxos', 'Santorini').stale, spent(open)], [false, null, []]);
});

test('a booking marked before it said its two places: it goes with the leg it is on, and one on an old day is shown on no other leg', async () => {
  const { id } = await trip(ISLANDS), mark = (note) => ({ booked: true, note, paid: { price: 900, currency: 'THB' }, mode: 'ferry', at: '2026-11-01T00:00:00.000Z' });
  store.putTrip(store.LOCAL, { ...store.getTrip(store.LOCAL, id), marks: { [`leg|KBV|KBV|${on(1)}`]: mark('REF OLD') } });
  const first = (await call('open_planner', { trip_id: id })).v;
  assert.deepEqual([first.legs.some((l) => l.stale), first.budget.totals], [false, []]);
  const greece = await trip([{ place: 'Athens', nights: 2 }, { place: 'Naxos', nights: 3, island: true }, { place: 'Santorini', nights: 3, island: true }]), key = hop(greece.v, 'Naxos', 'Santorini').key;
  store.putTrip(store.LOCAL, { ...store.getTrip(store.LOCAL, greece.id), marks: { [key]: mark('REF 77') } });
  const later = (await call('update_trip', { trip_id: greece.id, start: on(1) })).v;
  assert.deepEqual(later.legs.filter((l) => l.stale).map((l) => [l.fromName, l.toName, l.stale.note, l.stale.date]), [['Naxos', 'Santorini', 'REF 77', on(5)]]);
});

test('a booking waits on its old day before a ride that was only picked, and given up its number is gone; a rental car waits too', async () => {
  const { id, v } = await trip([{ place: 'Athens', nights: 2 }, { place: 'Naxos', nights: 3, island: true }, { place: 'Santorini', nights: 3, island: true }]), ferry = (x) => hop(x, 'Naxos', 'Santorini');
  await ride(id, ferry(v).key, 'Blue Star');
  const next = (await call('update_trip', { trip_id: id, start: on(1) })).v;
  await call('mark_leg', { trip_id: id, leg_key: ferry(next).key, booked: true, note: 'REF NEWDAY', price: 96, currency: 'EUR' });
  const again = await call('set_nights', { trip_id: id, stop: 0, nights: 3 });
  assert.deepEqual([ferry(again.v).stale.note, ferry(again.v).stale.booked, ferry(again.v).stale.date], ['REF NEWDAY', true, ferry(next).date]);
  assert.doesNotMatch(again.said, /no longer on the route/);
  const off = ferry((await call('mark_leg', { trip_id: id, leg_key: ferry(again.v).key, booked: false })).v);
  assert.deepEqual([off.booked, off.note], [false, null], 'the next ferry gets a number of its own');
  const car = await trip([{ place: 'Florence', nights: 2 }, { place: 'Siena', nights: 2 }, { place: 'Rome', nights: 2 }], { getting_around: 'car' }), drive = (x) => hop(x, 'Florence', 'Siena');
  assert.ok(drive(car.v).selfDrive);
  await call('mark_leg', { trip_id: car.id, leg_key: drive(car.v).key, booked: true, note: 'Sixt ref 5521', price: 300, currency: 'EUR' });
  const moved = await call('update_trip', { trip_id: car.id, start: on(1) });
  assert.deepEqual([drive(moved.v).stale?.note, drive(moved.v).stale?.price], ['Sixt ref 5521', 300]);
  assert.match(moved.said, /Sixt ref 5521/);
});
