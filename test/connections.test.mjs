// A flight with a change, saved flight by flight ("21:10 FRA → 06:00 DOH, 08:30 DOH → 19:15 SGN (+1)"): it lands when the last
// one does, not at the stopover. The day plan, the calendar, the night-ride note and the lost first night all read it so.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { flightTimes } from '../ui/flightline.js';
import { stopPlan } from '../ui/days.js';
import { landsOn, tripEvents } from '../src/calendar.mjs';
import { legs } from '../src/trips.mjs';
import { clockNote, landsLater } from '../src/app.mjs';
import { utcFrom } from '../src/tz.mjs';

const SGN = { from: 'FRA', to: 'SGN' };
const hm = (m) => (m == null ? null : `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`);
const times = (line, leg = SGN) => { const t = flightTimes(line, leg); return t && `${hm(t.dep)} ${hm(t.arr)}`; };

test('a flight with a change leaves with its first flight and lands with its last, however the line is written', () => {
  for (const line of [
    'QR 70, 21:10 FRA → 06:00 DOH, QR 970, 08:30 DOH → 19:15 SGN (+1)',
    'Qatar Airways, 21:10 FRA → 06:00 DOH (+1); 08:30 DOH → 19:15 SGN (+1)',
    'QR 70 FRA 21:10 → DOH 06:00 (+1), QR 970 DOH 08:30 → SGN 19:15 (+1)',
    '21:10 FRA → 06:00/08:30 DOH → 19:15 SGN',
    '21:10 FRA → 06:00 DOH 08:30 → 19:15 SGN',
    '21:10 FRA → 06:00 DOH – 08:30 DOH → 19:15 SGN',
    '21:10 FRA → 06:00 DOH → 19:15 SGN (+1)',
    '21:10 FRA → 19:15 SGN (+1), 1 change in DOH (2:30 h)',
  ]) assert.equal(times(line), '21:10 19:15', line);
  // three flights, and a line that gives the way out and the way home: each leg reads its own
  assert.equal(times('07:00 MUC → 08:05 FRA, 10:00 FRA → 06:10 BKK (+1), 07:45 BKK → 09:15 SGN', { from: 'MUC', to: 'SGN' }), '07:00 09:15');
  const both = '09:00 MUC → 11:10 LIS, 18:00 LIS → 22:05 MUC';
  assert.equal(times(both, { from: 'MUC', to: 'LIS' }), '09:00 11:10');
  assert.equal(times(both, { from: 'LIS', to: 'MUC' }), '18:00 22:05');
});

test('a direct flight reads as before, and a landing the line does not give is not made up from the stopover', () => {
  assert.equal(times('Vietnam Airlines VN 30, 13:50 FRA → 06:20 SGN (+1)'), '13:50 06:20');
  assert.equal(times('13:50 → 06:20'), '13:50 06:20');
  assert.equal(times('FRA → SGN, 13:50 → 06:20 (+1)'), '13:50 06:20');
  // another airport of the same city, and a change that ends there
  assert.equal(times('10:00 FRA → 06:00 HND', { from: 'FRA', to: 'NRT' }), '10:00 06:00');
  assert.equal(times('10:00 FRA → 11:20 MUC, 12:30 MUC → 08:30 HND', { from: 'FRA', to: 'NRT' }), '10:00 08:30');
  // only the first flight's times, or two without airports: when it lands is not known
  assert.equal(times('21:10 FRA → 06:00 DOH, then QR 970 to SGN'), '21:10 null');
  assert.equal(times('21:10 → 06:00, 08:30 → 19:15'), '21:10 null');
  assert.equal(times('Qatar Airways, FRA → SGN'), null);
  assert.equal(times('7:15 PM → 11:40 PM'), null);
});

test('the day it lands is counted over every flight on the way', () => {
  const on = (line, leg = SGN) => landsOn('2027-03-01', flightTimes(line, leg).hops, leg);
  assert.equal(on('21:10 FRA → 06:00 DOH, 08:30 DOH → 19:15 SGN'), '2027-03-02');
  assert.equal(on('21:10 FRA → 06:00 DOH (+1), 08:30 DOH → 19:15 SGN'), '2027-03-02');
  assert.equal(on('21:10 FRA → 06:00 DOH (+1), 08:30 DOH → 19:15 SGN (+1)'), '2027-03-02');
  assert.equal(on('21:10 FRA → 06:00 DOH (+1), 23:30 DOH → 10:15 SGN (+2)'), '2027-03-03');
  // each flight's own (+1): the second leaves a day on already and lands the morning after
  assert.equal(on('21:10 FRA → 06:00 DOH (+1), 23:30 DOH → 10:15 SGN (+1)'), '2027-03-03');
  // the night spent at the stopover shows in its clock alone
  assert.equal(on('12:00 MAD → 23:40 BOG, 07:00 BOG → 10:00 LIM', { from: 'MAD', to: 'LIM' }), '2027-03-02');
  // an hour's flight an hour west lands at the clock it left: no night went by
  assert.equal(on('16:00 HEL → 15:55 ARN, 17:00 ARN → 18:40 LHR', { from: 'HEL', to: 'LHR' }), '2027-03-01');
  // over the date line: Asia to the Americas lands on the day it left, the other way a day later
  assert.equal(on('17:00 NRT → 10:00 LAX, 13:00 LAX → 19:00 DEN', { from: 'NRT', to: 'DEN' }), '2027-03-01');
  assert.equal(on('23:00 BKK → 07:00 NRT (+1), 17:00 NRT → 10:00 LAX (+1)', { from: 'BKK', to: 'LAX' }), '2027-03-02');
  assert.equal(on('11:00 LAX → 15:30 NRT', { from: 'LAX', to: 'NRT' }), '2027-03-02');
  // direct flights as before
  assert.equal(on('13:50 FRA → 06:20 SGN'), '2027-03-02');
  assert.equal(on('21:10 FRA → 06:05 SYD (+2)', { from: 'FRA', to: 'SYD' }), '2027-03-03');
  assert.equal(on('10:00 LIS → 13:10 MUC', { from: 'LIS', to: 'MUC' }), '2027-03-01');
});

test('the arrival day has what is left of it after the last flight lands', () => {
  const x = { index: 0, place: 'Ho Chi Minh City', nights: 2, arrive: '2027-03-02', depart: '2027-03-04' };
  const picks = { [x.place]: [{ name: 'War Remnants Museum', kind: 'activity', status: 'keep' }, { name: 'Ben Thanh Market', kind: 'shop', status: 'keep' }, { name: 'Pho Hoa', kind: 'food', status: 'keep' }] };
  const plan = (summary) => stopPlan({ trip: {}, picks, stops: [x], legs: [
    { after: -1, mode: 'flight', ...SGN, chosen: { summary } },
    { after: 0, mode: 'flight', from: 'SGN', to: 'FRA', chosen: { summary: '19:00 SGN → 23:00 DOH, 01:30 DOH → 06:10 FRA (+1)' } }] }, x).days;
  const [first, , last] = plan('21:10 FRA → 06:00 DOH, 08:30 DOH → 19:15 SGN (+1)');
  assert.equal(first.tag, 'Arrive · lands 19:15');
  assert.deepEqual([first.slots.morning, first.slots.afternoon], [[], []], 'nothing planned while still in the air');
  assert.equal(last.tag, 'Leave · flight 19:00');
  assert.equal(plan('21:10 FRA → 06:00 DOH, then QR 970 to SGN')[0].tag, 'Arrive', 'no landing time from the stopover');
});

test('the night-ride note reads the landing after a change', () => {
  const v = { trip: { start: '2027-05-26', end: '2027-06-01' }, stays: [], stops: [], legs: [{ kind: 'out', mode: 'flight', after: -1, from: 'MAD', to: 'LIM', fromName: 'Madrid', toName: 'Paracas', date: '2027-05-26',
    access: [{ side: 'to', by: 'road', km: 230, place: 'Paracas', code: 'LIM', city: 'Lima' }], chosen: { summary: '09:00 MAD → 13:00 BOG, 19:00 BOG → 22:10 LIM' } }] };
  assert.match(clockNote(v, '2027-01-01'), /lands at 22:10 on 2027-05-26, and Paracas is about 230 km on by road/);
});

test('the lost first night counts the landing, not the stopover', () => {
  assert.equal(landsLater({ summary: '21:10 FRA → 06:00 DOH (+1), 23:30 DOH → 10:15 SGN (+2)' }), 2);
  assert.equal(landsLater({ summary: '21:10 FRA → 13:40 SGN (+1)' }), 1);
  assert.equal(landsLater({ summary: '10:00 LIS → 13:10 MUC' }), 0);
});

test('the calendar shows the whole journey, from the first take-off to the last landing', () => {
  const start = '2027-03-01', trip = { id: 'trp_change', name: 'Saigon', start, adults: 2, home: 'FRA', stops: [{ place: 'Ho Chi Minh City', nights: 5, iata: 'SGN', lat: 10.78, lon: 106.7 }], choices: {} };
  const [out, home] = legs(trip);
  trip.choices[out.key] = { summary: 'QR 70, 21:10 FRA → 06:00 DOH, QR 970, 08:30 DOH → 19:15 SGN (+1)', price: 700, currency: 'EUR' };
  trip.choices[home.key] = { summary: '19:00 SGN → 23:00 DOH, 01:30 DOH → 06:10 FRA', price: 0, currency: 'EUR' };
  const event = (name) => tripEvents(trip).events.find((e) => e.summary.includes(name));
  const there = event('Flight FRA → SGN · 21:10–19:15'), back = event('Flight SGN → FRA · 19:00–06:10');
  assert.deepEqual([there.start, there.end], [utcFrom('20270301T211000', 'Europe/Berlin'), utcFrom('20270302T191500', 'Asia/Ho_Chi_Minh')]);
  assert.deepEqual([back.start, back.end], [utcFrom('20270306T190000', 'Asia/Ho_Chi_Minh'), utcFrom('20270307T061000', 'Europe/Berlin')]);
  // a return fare says which day it lands: the first day of the trip, also when only the stopover carries a "(+1)"
  const fare = { ...trip, start: '2027-03-02', ticket: { from: 'FRA', to: 'SGN', back_from: 'SGN', depart: '2027-03-01', arrive: '2027-03-02', return: '2027-03-07' } };
  fare.choices = { [legs(fare)[0].key]: { summary: '21:10 FRA → 06:00 DOH (+1), 08:30 DOH → 19:15 SGN', part: 'out', price: 700, currency: 'EUR' } };
  const e = tripEvents(fare).events.find((x) => x.summary.includes('FRA → SGN'));
  assert.deepEqual([e.start, e.end], [there.start, there.end]);
  // when the landing is not in the line, the title gives the take-off alone
  trip.choices[out.key].summary = '21:10 FRA → 06:00 DOH, then QR 970 to SGN';
  assert.ok(event('Flight FRA → SGN · 21:10').summary.endsWith('21:10'));
});
