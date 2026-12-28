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
