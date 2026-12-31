// A flight that lands late at night or leaves early in the morning, from an airport a long road ride from its stop: the
// trip reply gives the assistant the clock times and one line to offer a night by the airport. Without times, with a
// short ride, by day, with that night's hotel booked, or on a day already past, nothing is said.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, connect, addDays } from './helpers.mjs';
import { clockNote } from '../src/app.mjs';

const TODAY = '2027-01-01';
// How long the ride from the airport is said to take, by its length: the leg says so itself (legs() in trips.mjs)
const RIDE = { 80: 90, 230: 255, 380: 425, 450: 500 };
// A trip view as tripView builds it: Paracas (230 km from Lima's airport) for two nights, Lima for one, Paracas again for
// three, home from LIM
function view({ out = null, home = null, outNote = null, homeNote = null, stays = [], undated = false, km = 230, by = 'road', leaves = null, lands = null } = {}) {
  const stops = [
    { index: 0, place: 'Paracas', nights: 2, arrive: '2027-05-26', depart: '2027-05-28' },
    { index: 1, place: 'Lima', nights: 1, arrive: '2027-05-28', depart: '2027-05-29' },
    { index: 2, place: 'Paracas', nights: 3, arrive: '2027-05-29', depart: '2027-06-01' },
  ];
  const access = (side) => [{ side, by, km, ...(by === 'road' && { minutes: RIDE[km] }), place: 'Paracas', code: 'LIM', city: 'Lima' }];
  const legs = [
    { key: 'out|MAD|LIM|2027-05-26', kind: 'out', mode: 'flight', after: -1, from: 'MAD', to: 'LIM', fromName: 'Madrid', toName: 'Paracas', date: '2027-05-26', access: access('to'), chosen: out && { summary: out }, note: outNote, ...(leaves && { leaves }), ...(lands && { lands }) },
    { key: 'leg|LIM|LIM|2027-05-28', kind: 'ground', mode: 'road', after: 0, fromName: 'Paracas', toName: 'Lima', date: '2027-05-28' },
    { key: 'home|LIM|MAD|2027-06-01', kind: 'home', mode: 'flight', after: 2, from: 'LIM', to: 'MAD', fromName: 'Paracas', toName: 'Madrid', date: '2027-06-01', access: access('from'), chosen: home && { summary: home }, note: homeNote },
  ];
  return { trip: { start: '2027-05-26', end: '2027-06-01', ...(undated && { undated: true }) }, stops, legs, stays };
}

test('a late landing far from the first stop gives the times and offers a first night by the airport', () => {
  const note = clockNote(view({ out: 'Iberia IB 6659, 16:05 MAD → 22:50 LIM' }), TODAY);
  assert.match(note, /^ Night ride: the flight into Lima \(LIM\) lands at 22:50 on 2027-05-26, and Paracas is about 230 km on by road \(about 4 h 15 min\), so Paracas is reached around 03:50, after midnight: offer a first night in Lima, by the airport \(the night comes from Paracas or another stay\), or a transfer booked ahead\./);
  assert.match(note, /Say it once in the conversation; update_trip with the stops makes the change\.$/);
  assert.doesNotMatch(note, /flight home/);
});

test('a flight landing in the small hours counts, a night flight out keeps the trip\'s first day', () => {
  const small = clockNote(view({ out: 'LA 2471, 19:40 MAD → 01:30 LIM (+1)', leaves: '2027-05-25' }), TODAY);
  assert.match(small, /lands at 01:30 on 2027-05-26, .* reached around 06:30: offer a first night in Lima/);
  // "(+1)" without a night flight on the trip: the landing day is the day after
  assert.match(clockNote(view({ out: 'LA 2471, 19:40 MAD → 01:30 LIM (+1)', lands: '2027-05-27' }), TODAY), /on 2027-05-27/);
  // A clock that went round without "(+1)" is read as the next day
  assert.match(clockNote(view({ out: '20:30 MAD → 02:10 LIM' }), TODAY), /lands at 02:10 on 2027-05-27/);
});

test('an early flight home far from the last stop gives the start time and offers the night before by the airport', () => {
  const note = clockNote(view({ home: 'IB 6650, 06:10 LIM → 23:55 MAD' }), TODAY);
  assert.match(note, /^ Night ride: the flight home leaves Lima \(LIM\) at 06:10 on 2027-06-01, and Paracas is about 230 km away by road \(about 4 h 15 min\), so setting off around 23:55 the evening before to be at the airport two hours ahead: offer the night before the flight in Lima, by the airport \(one night less in Paracas or another stay\)\./);
  // Both at once, in the order of the trip
  const both = clockNote(view({ out: 'IB 6659, 16:05 MAD → 22:50 LIM', home: 'IB 6650, 09:30 LIM → 03:05 MAD (+1)' }), TODAY);
  assert.match(both, /lands at 22:50 .*; the flight home leaves Lima \(LIM\) at 09:30 on 2027-06-01, .* setting off around 03:15 to be/);
});

test('by day, with a short ride, by train, or without times, nothing is said', () => {
  assert.equal(clockNote(view({ out: 'IB 6659, 08:05 MAD → 15:50 LIM', home: 'IB 6650, 13:10 LIM → 06:55 MAD (+1)' }), TODAY), '');
  // 80 km is about 1 h 30: landing at 21:00 is there by 23:15, leaving at 10:00 sets off at 6:30
  assert.equal(clockNote(view({ out: '15:00 MAD → 21:00 LIM', home: '10:00 LIM → 04:00 MAD', km: 80 }), TODAY), '');
  assert.match(clockNote(view({ out: '15:00 MAD → 22:30 LIM', km: 80 }), TODAY), /about 1 h 30 min\), so Paracas is reached around 00:45, after midnight/);
  assert.equal(clockNote(view({ out: 'IB 6659, 16:05 MAD → 22:50 LIM', by: 'train', km: null }), TODAY), '');
  assert.equal(clockNote(view({ out: 'Iberia, MAD → LIM' }), TODAY), '');
  assert.equal(clockNote(view(), TODAY), '');
  // A booking note with times counts like the flight's own line
  assert.match(clockNote(view({ homeNote: 'Booked, ref XK7P2Q, dep 05:40' }), TODAY), /leaves Lima \(LIM\) at 05:40/);
  // and so do times with AM and PM
  assert.match(clockNote(view({ out: '7:15 PM - 11:40 PM' }), TODAY), /lands at 23:40 on 2027-05-26/);
  assert.match(clockNote(view({ homeNote: 'Booked, dep 5:40 AM' }), TODAY), /leaves Lima \(LIM\) at 05:40/);
  assert.equal(clockNote(view({ homeNote: 'Booked, dep 5:40 PM' }), TODAY), '');
});

test('a hotel booked for that night, a day already past or a trip without dates are left alone', () => {
  const late = { out: 'IB 6659, 16:05 MAD → 22:50 LIM', home: 'IB 6650, 06:10 LIM → 23:55 MAD' };
  // The first stay booked: the late landing is settled, the early flight home is still named
  const first = clockNote(view({ ...late, stays: [{ stop: 0, chosen: { booked: true } }] }), TODAY);
  assert.doesNotMatch(first, /lands at/);
  assert.match(first, /the flight home leaves/);
  // The last stay booked: the other way round; a hotel only picked doesn't count
  const last = clockNote(view({ ...late, stays: [{ stop: 2, chosen: { booked: true } }, { stop: 0, chosen: { booked: false } }] }), TODAY);
  assert.match(last, /lands at/);
  assert.doesNotMatch(last, /the flight home leaves/);
  assert.equal(clockNote(view(late), '2027-06-02'), '');
  assert.doesNotMatch(clockNote(view(late), '2027-05-27'), /lands at/, 'the landing day is past, the flight home is not');
  assert.equal(clockNote(view({ ...late, undated: true }), TODAY), '');
});

test('ticket times are given exactly, only the ride is rounded', () => {
  assert.match(clockNote(view({ out: '16:05 MAD → 23:58 LIM' }), TODAY), /lands at 23:58 on 2027-05-26, .* reached around 05:00, after midnight/);
  assert.match(clockNote(view({ home: '12:12 LIM → 06:55 MAD (+1)' }), TODAY), /leaves Lima \(LIM\) at 12:12 .* setting off around 05:55 to be/);
});

test('numbers in a booking note, a connection or another airport give no clock', () => {
  assert.equal(clockNote(view({ homeNote: 'Booked 01.06.2027, ref ABC123' }), TODAY), '');
  assert.equal(clockNote(view({ homeNote: 'Paid 5.40 for seats' }), TODAY), '');
  assert.equal(clockNote(view({ homeNote: 'lands in Madrid 05:30' }), TODAY), '');
  assert.equal(clockNote(view({ out: 'Iberia from 5.30 EUR' }), TODAY), '');
  // A connection: its first arrival is the stopover's, so it counts for nothing here; its first take-off still does
  assert.equal(clockNote(view({ out: 'AV 11, 12:00 MAD → 23:40 BOG, 07:00 BOG → 10:00 LIM (+1)' }), TODAY), '');
  assert.match(clockNote(view({ home: 'AV 12, 06:10 LIM → 14:00 BOG, 16:00 BOG → 09:00 MAD (+1)' }), TODAY), /the flight home leaves Lima \(LIM\) at 06:10/);
  // A line about another airport is not this leg's flight
  assert.equal(clockNote(view({ out: '16:05 MAD → 22:50 CUZ', home: '06:10 CUZ → 23:55 MAD' }), TODAY), '');
});

test('a flight in the small hours, an evening ride or a ride of a journey\'s length say nothing', () => {
  assert.equal(clockNote(view({ home: '00:30 LIM → 18:00 MAD' }), TODAY), '');
  assert.equal(clockNote(view({ home: '03:59 LIM → 21:00 MAD' }), TODAY), '');
  // Leaving at 05:00 after 230 km sets off at 22:45 the evening before; after 380 km at 20:55, an evening ride
  assert.match(clockNote(view({ home: '05:00 LIM → 23:00 MAD' }), TODAY), /setting off around 22:45 the evening before/);
  assert.equal(clockNote(view({ home: '05:00 LIM → 23:00 MAD', km: 380 }), TODAY), '');
  assert.equal(clockNote(view({ out: '12:00 MAD → 20:00 LIM', km: 450 }), TODAY), '');
});

test('the edges: at the stop by 23:30, landing at 04:00, setting off at 06:00', () => {
  // 230 km is 4 h 15 on the road, 45 minutes out of the airport first
  assert.match(clockNote(view({ out: '10:00 MAD → 18:30 LIM' }), TODAY), /reached around 23:30/);
  assert.equal(clockNote(view({ out: '10:00 MAD → 18:25 LIM' }), TODAY), '');
  assert.equal(clockNote(view({ out: '20:00 MAD → 04:00 LIM', km: 80 }), TODAY), '');
  assert.match(clockNote(view({ out: '20:00 MAD → 03:59 LIM', km: 80 }), TODAY), /lands at 03:59 on 2027-05-27/);
  assert.equal(clockNote(view({ home: '12:15 LIM → 06:55 MAD (+1)' }), TODAY), '');
  assert.match(clockNote(view({ home: '12:10 LIM → 06:55 MAD (+1)' }), TODAY), /setting off around 05:55 to be/);
});

test('a flight between two stops names where it goes, and looks at the hotel of the stop on each side', () => {
  const stops = [
    { index: 0, place: 'Paracas', nights: 2, arrive: '2027-05-26', depart: '2027-05-28' },
    { index: 1, place: 'Cusco', nights: 3, arrive: '2027-05-28', depart: '2027-05-31' },
    { index: 2, place: 'Paracas', nights: 2, arrive: '2027-05-31', depart: '2027-06-02' },
  ];
  const ride = (side) => [{ side, by: 'road', km: 230, minutes: RIDE[230], place: 'Paracas', code: 'LIM', city: 'Lima' }];
  const legs = [
    { kind: 'flight', mode: 'flight', after: 0, from: 'LIM', to: 'CUZ', fromName: 'Paracas', toName: 'Cusco', date: '2027-05-28', access: ride('from'), chosen: { summary: 'LA 2011, 07:30 LIM → 08:55 CUZ' } },
    { kind: 'flight', mode: 'flight', after: 1, from: 'CUZ', to: 'LIM', fromName: 'Cusco', toName: 'Paracas', date: '2027-05-31', access: ride('to'), chosen: { summary: 'LA 2024, 20:40 CUZ → 22:05 LIM' } },
  ];
  const mid = (stays = []) => clockNote({ trip: { start: '2027-05-26', end: '2027-06-02' }, stops, legs, stays }, TODAY);
  const note = mid();
  assert.match(note, /the flight to Cusco leaves Lima \(LIM\) at 07:30 on 2027-05-28, .* setting off around 01:15 to be at the airport two hours ahead: offer the night before the flight in Lima/);
  assert.match(note, /the flight into Lima \(LIM\) lands at 22:05 on 2027-05-31, .* reached around 03:05, after midnight: offer that night in Lima, by the airport/);
  // The first Paracas stay booked settles the early start; the second one, also when booked on old dates, the late landing
  assert.doesNotMatch(mid([{ stop: 0, chosen: { booked: true } }]), /flight to Cusco/);
  assert.match(mid([{ stop: 0, chosen: { booked: true } }]), /lands at 22:05/);
  assert.doesNotMatch(mid([{ stop: 2, chosen: null, stale: { booked: true } }]), /lands at 22:05/);
  assert.match(mid([{ stop: 1, chosen: { booked: true } }]), /flight to Cusco .*lands at 22:05/, 'a booked hotel in Cusco settles neither');
});

let srv, client;
before(async () => { srv = await startServer(); client = await connect(srv.url); });
after(async () => { await client?.close(); srv?.server.close(); });
const call = async (name, args) => { const r = await client.callTool({ name, arguments: args }); assert.ok(!r.isError, r.content?.[0]?.text); return r; };

test('the trip reply carries the note once a late flight is chosen, and drops it once the first night is by the airport', async () => {
  const start = addDays(new Date().toISOString().slice(0, 10), 60);
  const made = await call('create_trip', { name: 'Coast of Peru', start, adults: 2, home_airport: 'MAD', stops: [
    { place: 'Paracas', nights: 3, airport: 'LIM', lat: -13.83, lon: -76.25 },
    { place: 'Lima', nights: 2, airport: 'LIM', lat: -12.05, lon: -77.04 }] });
  const trip = made.structuredContent.trip.id, out = made.structuredContent.legs.find((l) => l.kind === 'out');
  assert.doesNotMatch(made.content[0].text, /Night ride/);
  const chosen = await call('choose_flight', { trip_id: trip, leg_key: out.key, summary: 'Iberia IB 6659, 16:05 MAD → 22:50 LIM', price: 1480, currency: 'EUR' });
  assert.match(chosen.content[0].text, new RegExp(`Night ride: the flight into Lima \\(LIM\\) lands at 22:50 on ${start}, and Paracas is about \\d+ km on by road`));
  // Booking the first hotel settles it
  const stay = chosen.structuredContent.stays.find((st) => st.place === 'Paracas');
  const booked = await call('choose_stay', { trip_id: trip, stay_key: stay.key, name: 'Hotel Paracas', price: 600, currency: 'EUR', booked: true });
  assert.doesNotMatch(booked.content[0].text, /Night ride/);
  await call('clear_stay', { trip_id: trip, stay_key: stay.key });
  // A first night in Lima: the flight lands where the traveller sleeps, and the note is gone
  const moved = await call('update_trip', { trip_id: trip, stops: [
    { place: 'Lima', nights: 1, airport: 'LIM', lat: -12.05, lon: -77.04 },
    { place: 'Paracas', nights: 2, airport: 'LIM', lat: -13.83, lon: -76.25 },
    { place: 'Lima', nights: 2, airport: 'LIM', lat: -12.05, lon: -77.04 }] });
  assert.doesNotMatch(moved.content[0].text, /Night ride/);
});

test('to an island the last ferry decides: an evening landing or an early flight offers a night by the airport', () => {
  const late = clockNote(view({ by: 'ferry', km: 38, out: 'LH 1900, 19:40 MAD → 21:20 LIM' }), TODAY);
  assert.match(late, /^ Ferry and flight: the flight into Lima \(LIM\) lands at 21:20 on 2027-05-26, and Paracas is across the water: look up that day's last ferry, and if it is gone by then offer a first night in Lima\. Say it once/);
  const early = clockNote(view({ by: 'ferry', km: 38, out: 'LH 1900, 09:40 MAD → 11:20 LIM', home: 'LH 1901, 08:10 LIM → 13:20 MAD' }), TODAY);
  assert.match(early, /^ Ferry and flight: the flight home leaves Lima \(LIM\) at 08:10 on 2027-06-01, .* look up that day's first ferry, .* offer the night before in Lima\./);
  assert.doesNotMatch(early, /lands at/, 'a landing in the morning has boats all day');
  assert.equal(clockNote(view({ by: 'ferry', km: 38, out: 'LH 1900, 09:40 MAD → 11:20 LIM', home: 'LH 1901, 14:10 LIM → 19:20 MAD' }), TODAY), '');
  const booked = [{ stop: 0, chosen: { booked: true } }];
  assert.equal(clockNote(view({ by: 'ferry', km: 38, out: 'LH 1900, 19:40 MAD → 21:20 LIM', stays: booked }), TODAY), '', 'that night is settled');
});
