// A trip fitted to other flights: what is booked keeps its days wherever the rest of the route can give or take nights.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, connect, addDays, START } from './helpers.mjs';
import { fitNights } from '../src/trips.mjs';

let srv, client;
before(async () => { srv = await startServer(); client = await connect(srv.url); });
after(async () => { await client.close(); srv.server.close(); });
const call = async (name, args = {}) => { const r = await client.callTool({ name, arguments: args }); assert.ok(!r.isError, r.content?.[0]?.text); return r; };
const set = (...i) => new Set(i);

test('nothing booked: the longest stay gets the nights, the longest stays give them up', () => {
  assert.deepEqual(fitNights([2, 5, 3], { total: 12 }), [2, 7, 3]);
  assert.deepEqual(fitNights([2, 5, 3], { total: 7 }), [2, 2, 3]);
  assert.deepEqual(fitNights([2, 5, 3], { total: 10, shift: 4 }), [2, 5, 3], 'the whole trip moved');
  assert.deepEqual(fitNights([0], { total: 9 }), [9], 'a new trip from a fare');
  assert.deepEqual(fitNights([0, 5, 0], { total: 6 }), [0, 6, 0]);
  assert.equal(fitNights([1, 1, 1], { total: 2 }), null, 'one night each at least');
});

test('a flight that moves by a day changes a stay that is not booked, before or after the booked ones', () => {
  assert.deepEqual(fitNights([5, 3, 2], { total: 11, stays: set(0, 1) }), [5, 3, 3], 'home a day later: the open stay at the end');
  assert.deepEqual(fitNights([2, 5, 3], { total: 9, shift: 1, stays: set(1, 2) }), [1, 5, 3], 'out a day later: the open stay at the start');
  assert.deepEqual(fitNights([3, 4, 2], { total: 9, shift: 1, stays: set(1) }), [2, 4, 3], 'both a day later: the booked stay in the middle stays put');
  assert.deepEqual(fitNights([0, 4, 6, 2, 0], { total: 13, stays: set(2) }), [0, 4, 6, 3, 0]);
});

test('with everything booked, the end that moved gives or takes the night, and the stays before it are left alone', () => {
  assert.deepEqual(fitNights([5, 3, 2], { total: 11, stays: set(0, 1, 2) }), [5, 3, 3]);
  assert.deepEqual(fitNights([5, 3, 2], { total: 9, stays: set(0, 1, 2) }), [5, 3, 1]);
  assert.deepEqual(fitNights([2, 3, 5], { total: 9, shift: 1, stays: set(0, 1, 2) }), [1, 3, 5]);
  assert.deepEqual(fitNights([1, 3, 5], { total: 8, shift: 1, stays: set(0, 1, 2) }), [1, 2, 5], 'a single night has none to give: the next stay does');
});

test('the airport city at either end, without nights so far, takes the nights that would move a booked stay', () => {
  assert.deepEqual(fitNights([5, 3, 2, 0], { total: 11, stays: set(0, 1, 2) }), [5, 3, 2, 1], 'home a day later');
  assert.deepEqual(fitNights([0, 5, 2], { total: 8, shift: -1, stays: set(1, 2), hops: set(0) }), [1, 5, 2], 'out a day earlier');
  assert.deepEqual(fitNights([5, 3, 2, 0], { total: 11, stays: set(0, 1) }), [5, 3, 3, 0], 'not while an open stay can take them');
  assert.deepEqual(fitNights([0, 5, 2, 0], { total: 8 }), [0, 6, 2, 0], 'nor with nothing booked');
});

test('a booked ride between two stops keeps its day, and a trip moved by weeks does not twist around a booking', () => {
  assert.deepEqual(fitNights([5, 3, 2], { total: 11, hops: set(0) }), [5, 4, 2], 'the ferry after the first stop');
  assert.deepEqual(fitNights([10, 3, 2], { total: 15, shift: 7, stays: set(1) }), [10, 3, 2]);
});

const D = addDays(START, 30);
const FLY = { out: { from: 'FRA', to: 'BCN', date: D, departs: '08:00', arrives: '10:00' }, back: { from: 'AGP', to: 'FRA', date: addDays(D, 10), departs: '18:00', arrives: '21:00' } };
const spain = async (booked) => {
  const t = (await call('create_trip', { name: 'Spain', start: D, adults: 2, home_airport: 'FRA', stops: [{ place: 'Barcelona', nights: 5, airport: 'BCN' }, { place: 'Granada', nights: 3, airport: 'GRX' }, { place: 'Malaga', nights: 2, airport: 'AGP' }] })).structuredContent;
  await call('add_booked_flight', { trip_id: t.trip.id, ...FLY });
  for (const st of t.stays) if (booked.includes(st.place)) await call('choose_stay', { trip_id: t.trip.id, stay_key: st.key, name: `Hotel ${st.place}`, booked: true });
  return t.trip.id;
};
const nights = (v) => v.stops.map((s) => s.nights);

test('a booked flight home a day later leaves the booked hotels on their dates', async () => {
  const id = await spain(['Barcelona', 'Granada']);
  const r = await call('add_booked_flight', { trip_id: id, replace: true, back: { ...FLY.back, date: addDays(D, 11) } });
  const v = r.structuredContent;
  assert.deepEqual(nights(v), [5, 3, 3]);
  assert.ok(v.stays.filter((s) => s.place !== 'Malaga').every((s) => s.chosen?.booked && !s.stale));
  assert.match(r.content[0].text, /Malaga 2 → 3 nights/);
  assert.doesNotMatch(r.content[0].text, /The dates moved/);
});

test('with every hotel booked, only the last one needs another night', async () => {
  const id = await spain(['Barcelona', 'Granada', 'Malaga']);
  const r = await call('add_booked_flight', { trip_id: id, replace: true, back: { ...FLY.back, date: addDays(D, 11) } });
  const v = r.structuredContent;
  assert.deepEqual(nights(v), [5, 3, 3]);
  assert.deepEqual(v.stays.filter((s) => s.stale).map((s) => s.place), ['Malaga']);
  assert.match(r.content[0].text, /Hotel Malaga in Malaga \(saved for .*marked booked/);
});

test('a flight home from a far city takes no night from a booked stay', async () => {
  const id = await spain(['Malaga']);
  const r = await call('add_booked_flight', { trip_id: id, replace: true, back: { ...FLY.back, from: 'SVQ' } });
  const v = r.structuredContent;
  assert.deepEqual(v.stops.map((s) => [s.place, s.nights]), [['Barcelona', 5], ['Granada', 3], ['Malaga', 2], ['Seville', 0]]);
  assert.ok(v.stays.find((s) => s.place === 'Malaga').chosen?.booked);
  assert.match(r.content[0].text, /Watch out: Malaga → Seville/);
});

test('a flight home from a far city a day later: the extra night is spent there, and every booked hotel stays', async () => {
  const id = await spain(['Barcelona', 'Granada', 'Malaga']);
  const r = await call('add_booked_flight', { trip_id: id, replace: true, back: { ...FLY.back, from: 'SVQ', date: addDays(D, 11) } });
  const v = r.structuredContent;
  assert.deepEqual(v.stops.map((s) => [s.place, s.nights]), [['Barcelona', 5], ['Granada', 3], ['Malaga', 2], ['Seville', 1]]);
  assert.ok(v.stays.filter((s) => s.place !== 'Seville').every((s) => s.chosen?.booked && !s.stale));
  assert.doesNotMatch(r.content[0].text, /Watch out: Malaga/);
});
