// The plan for a stay: kept picks spread over its days, each where its kind suits, and a pick the traveller put on a
// day staying there.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { planDays, SLOTS } from '../ui/days.js';

const stop = { arrive: '2027-06-19', depart: '2027-06-22', nights: 3 };
const pick = (name, kind, extra = {}) => ({ name, kind, why: 'x', source_url: 'https://example.com', status: 'keep', ...extra });
const where = (days) => Object.fromEntries(days.flatMap((d) => ['morning', 'afternoon', 'evening'].flatMap((s) => d.slots[s].map((p) => [p.name, `${d.date} ${s}`]))));

test('a day per date of the stay: the arrival from the afternoon, the leaving day a morning', () => {
  const days = planDays(stop, [], { next: 'Favignana' });
  assert.deepEqual(days.map((d) => [d.date, d.open.join(','), d.tag]), [
    ['2027-06-19', 'afternoon,evening', 'Arrive'], ['2027-06-20', 'morning,afternoon,evening', null],
    ['2027-06-21', 'morning,afternoon,evening', null], ['2027-06-22', 'morning', 'Leave for Favignana']]);
  assert.equal(planDays({ ...stop, nights: 0 }, []), null, 'no plan for a stop passed through');
});

test('only kept picks, each where its kind suits, two dinners never on one day', () => {
  const days = planDays(stop, [
    pick('Calvino', 'food'), pick('Salt pans', 'activity'), pick('Cantina', 'food'), pick('San Giuliano', 'beach'),
    pick('Aperitivo', 'drink'), pick('Skipped one', 'food', { status: 'skip' }), pick('Undecided', 'view', { status: undefined }), pick('Hotel', 'stay')]);
  const w = where(days);
  assert.deepEqual(Object.keys(w).sort(), ['Aperitivo', 'Calvino', 'Cantina', 'Salt pans', 'San Giuliano']);
  assert.match(w.Calvino, /evening$/); assert.match(w.Cantina, /evening$/); assert.match(w['Salt pans'], /morning$/);
  assert.match(w['San Giuliano'], /afternoon$/); assert.match(w.Aperitivo, /evening$/);
  assert.notEqual(w.Calvino.slice(0, 10), w.Cantina.slice(0, 10));
  assert.deepEqual(where(planDays(stop, [pick('Calvino', 'food'), pick('Salt pans', 'activity'), pick('Cantina', 'food'), pick('San Giuliano', 'beach'), pick('Aperitivo', 'drink')])), w, 'the same picks land the same way');
});

test('a pick the traveller put on a day stays there; a day outside the stay is ignored', () => {
  const w = where(planDays(stop, [pick('Calvino', 'food', { date: '2027-06-21', slot: 'afternoon' }), pick('Erice', 'view', { date: '2027-06-20' }), pick('Old', 'food', { date: '2026-01-01' })]));
  assert.equal(w.Calvino, '2027-06-21 afternoon');
  assert.equal(w.Erice, '2027-06-20 evening', 'its day kept, the part of the day its kind suits');
  assert.ok(w.Old && !w.Old.startsWith('2026'));
});

test('a late landing leaves no afternoon on the arrival day, an early flight out no afternoon on the leaving day', () => {
  const days = planDays(stop, [], { arriveAt: '18:00', leaveAt: '18:55' });
  assert.deepEqual(days[0].open, ['evening']);
  assert.match(days[0].tag, /lands 18:00/);
  assert.deepEqual(days[3].open, ['morning', 'afternoon']);
  assert.match(days[3].tag, /flight 18:55/);
  const early = planDays(stop, [], { leaveAt: '08:30' });
  assert.deepEqual(early[3].open, []);
});

test('a train in and out leaves more of the arrival and leaving days than a flight', () => {
  const days = planDays(stop, [], { arriveAt: '13:00', arriveBy: 'ground', leaveAt: '16:00', leaveBy: 'ground' });
  assert.ok(days[0].open.includes('afternoon'));
  assert.deepEqual(days[3].open, ['morning', 'afternoon']);
});

test('a day trip takes a whole free day, and a booked ticket for the same outing is its one plan', () => {
  const trip = pick('Sintra day trip', 'activity', { day_trip: true, area: 'Sintra' });
  const days = planDays(stop, [trip], {});
  const day = days.find((d) => d.slots.morning.some((p) => p.name === trip.name));
  assert.ok(day.i > 0 && day.i < 3);
  assert.equal(day.slots.morning[0].wholeDay, true);
  assert.equal(day.slots.afternoon.length, 0);
  const booked = [{ name: 'Sintra Palaces Tickets', place: 'Lisbon', date: '2027-06-21', time: '10:00' }];
  const one = planDays(stop, [trip], { fixed: booked });
  const all = one.flatMap((d) => ['morning', 'afternoon', 'evening'].flatMap((s) => d.slots[s]));
  assert.equal(all.length, 1);
  assert.deepEqual(all[0].covers, ['Sintra day trip']);
});

test('a pick pinned to a day with nothing open still lands somewhere', () => {
  const days = planDays(stop, [pick('Dinner', 'food', { date: '2027-06-19' }), pick('Brunch', 'food', { date: '2027-06-22' })], { arriveAt: '21:30', leaveAt: '08:30' });
  assert.equal(days[0].slots.evening.length + days[3].slots.morning.length, 2);
});

test('a day trip does not swallow a ticket that only shares the stop\'s name, and a pinned one stays a whole day', () => {
  const s = { ...stop, place: 'Lisbon' };
  const trip = pick('Day trip to Sintra from Lisbon', 'activity', { day_trip: true });
  const days = planDays(s, [trip], { fixed: [{ name: 'Lisbon Oceanarium entry', place: 'Lisbon', date: '2027-06-20', time: '10:00' }] });
  assert.ok(Object.values(where(days)).length === 2, 'both the ticket and the day trip are in the plan');
  const pinned = planDays(s, [{ ...trip, date: '2027-06-21', slot: 'morning' }, pick('Dinner', 'food')], {});
  const day = pinned[2];
  assert.equal(day.slots.morning[0].wholeDay, true);
  assert.equal(day.slots.afternoon.length, 0);
});

test('timesOf reads flight pairs and a lone clock time, not durations or prices', async () => {
  const { timesOf } = await import('../ui/days.js');
  assert.deepEqual(timesOf('TAP TP 555, 17:30 MUC → 20:15 LIS'), { dep: '17:30', arr: '20:15' });
  assert.deepEqual(timesOf('Train departs 09:05'), { dep: '09:05', arr: null });
  assert.equal(timesOf('Ferry, about 2:30 h, from EUR 19.50'), null);
});

test('a suggestion is never folded into a booked ticket: only a kept day trip is the ticket\'s outing', () => {
  const stop = { place: 'Lisbon', nights: 3, arrive: '2027-05-01', depart: '2027-05-04' };
  const fixed = [{ name: 'Sintra and Pena Palace tour', place: 'Lisbon', date: '2027-05-02', time: '09:00' }];
  const days = planDays(stop, [{ name: 'Sintra day trip', kind: 'activity', status: 'keep', suggested: true }], { fixed });
  const items = days.flatMap((d) => SLOTS.flatMap((s) => d.slots[s]));
  assert.equal(items.filter((p) => p.suggested).length, 1);
  assert.ok(!items.find((p) => p.fixed).covers);
});
