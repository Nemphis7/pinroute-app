// The flights a traveller booked themselves: whatever order they are told in, one return fare counts once and two tickets add up
import test from 'node:test';
import assert from 'node:assert/strict';
import { ownFlights, sameFlight } from '../src/ownfare.mjs';

const TWO = { adults: 2 }, LINE = { out: 'TAP TP 571, 08:00 FRA → 10:00 OPO', home: 'TAP TP 572, 18:00 LIS → 22:00 FRA' };
// One save as the tool makes it: which flights, the price told, the reference told
const save = (was, { price, ref, trip = TWO, ...flights }) => {
  const sent = Object.fromEntries(['out', 'home'].map((s) => { const line = flights[s] === true ? LINE[s] : flights[s]; return [s, line ? { line, same: sameFlight(was[s]?.c, line) } : null]; }));
  const { out, home } = ownFlights({ trip, was, sent, told: price == null ? null : { price, currency: 'EUR' }, ref });
  return { out, home };
};
const typed = (was, s, price, note) => ({ ...was, [s]: { ...was[s], m: { ...was[s].m, ...(price != null && { paid: { price, currency: 'EUR', heads: 2 } }), ...(note && { note }) } } });
// What the trip adds up, as in budget.mjs: a price typed in the planner first, nothing for a way home in the fare
const total = (t) => [t.out, t.home].reduce((n, x) => n + (x ? x.m?.paid?.price ?? (x.c.part === 'return' ? 0 : x.c.price ?? 0) : 0), 0);
const open = (t) => [t.out, t.home].filter((x) => x && !x.m?.paid && x.c.part !== 'return' && x.c.price == null).length;
const NONE = { out: null, home: null };
const all = (calls, n = 3) => (n ? calls.flatMap((a) => [[a], ...all(calls, n - 1).map((q) => [a, ...q])]) : []);

test('one return fare counts once in whatever order its flights are told, with its reference', () => {
  const ref = 'ABC123', price = 400, calls = [{ out: true }, { home: true }, { out: true, home: true }].flatMap((f) => [{ ...f, ref }, { ...f, ref, price }]);
  for (const q of all(calls)) {
    const t = q.reduce(save, NONE), told = q.some((c) => c.price);
    assert.equal(total(t), told ? 400 : 0, JSON.stringify(q));
    if (told) assert.equal(open(t), 0, `nothing left to price: ${JSON.stringify(q)}`);
  }
});

test('two tickets add up in whatever order they are told, with or without their references', () => {
  const calls = [{ out: true, price: 300 }, { out: true, price: 300, ref: 'OOO111' }, { out: true }, { out: true, ref: 'OOO111' }, { home: true, price: 180 }, { home: true, price: 180, ref: 'HHH222' }, { home: true }, { home: true, ref: 'HHH222' }, { out: true, home: true }];
  for (const q of all(calls)) assert.equal(total(q.reduce(save, NONE)), (q.some((c) => c.out && c.price) ? 300 : 0) + (q.some((c) => c.home && c.price) ? 180 : 0), JSON.stringify(q));
});

test('a price that comes with one flight of a fare is the fare\'s; two prices under one reference are added', () => {
  const ref = 'ABC123', fare = save(NONE, { out: true, home: true, price: 400, ref });
  assert.deepEqual([fare.out.c.price, fare.out.c.part, fare.home.c.price, fare.home.c.part], [400, 'out', 0, 'return']);
  for (const x of [{ out: true, price: 450 }, { home: true, price: 450 }, { home: true, price: 450, ref }]) assert.equal(total(save(fare, x)), 450, JSON.stringify(x));
  const known = save(NONE, { out: true, home: true, ref });
  assert.deepEqual([total(known), open(known)], [0, 1]);
  assert.equal(total(save(known, { home: true, price: 400, ref })), 400, 'the price comes later, with the way home');
  const parts = save(save(NONE, { out: true, price: 300, ref }), { home: true, price: 180, ref });
  assert.deepEqual([total(parts), parts.out.c.part, parts.home.c.part], [480, undefined, undefined]);
  // The same price for both, with no reference to tell: it is told for both ways
  assert.equal(total(save(save(NONE, { out: true, price: 400 }), { home: true, price: 400 })), 400);
  assert.equal(total(save(save(NONE, { out: true, price: 90, ref: 'OOO111' }), { home: true, price: 90, ref: 'HHH222' })), 180, 'two references: two tickets');
});

test('the reference is known however it was written, in the chat or in the planner', () => {
  const first = typed(save(NONE, { out: true, price: 400 }), 'out', null, 'Confirmation ABC123, seat 12A');
  for (const ref of ['ABC123', 'abc123', 'ABC 123']) {
    const t = save(first, { home: true, price: 400, ref });
    assert.deepEqual([total(t), t.out.m.note, t.home.c.part], [400, 'Confirmation ABC123, seat 12A', 'return'], ref);
  }
  assert.equal(save(first, { out: true, ref: 'ABC123' }).out.m.note, 'Confirmation ABC123, seat 12A', 'sent again, the rest of the note stays');
  assert.equal(save(typed(first, 'out', null, 'Seat 12A'), { out: true, ref: 'XYZ789' }).out.m.note, 'Confirmation XYZ789, Seat 12A', 'a reference beside what the note says');
  assert.equal(save(save(NONE, { out: true, home: true, price: 400 }), { out: true, ref: 'ABC123' }).home.m.note, 'Booking reference ABC123', 'one booking: both flights carry it');
});

test('sent again with other times it keeps price, travellers, what was typed as paid and the reference', () => {
  const ref = 'ABC123', later = 'TAP TP 0571, 08:20 FRA → 10:20 OPO (+1)', fare = save(NONE, { out: true, home: true, price: 400, ref });
  const three = save(fare, { out: later, trip: { adults: 3 } });
  assert.deepEqual([three.out.c.summary, three.out.c.price, three.out.c.heads, three.out.c.part, three.out.m.note], [later, 400, 2, 'out', 'Booking reference ABC123']);
  const put = save(typed(fare, 'out', 450), { out: later, home: true });
  assert.deepEqual([total(put), put.out.m.paid.price, put.out.c.price], [450, 450, 400]);
  // The airline changed the flight: the same booking under another number. Any other flight is still to be priced
  assert.equal(total(save(fare, { out: 'Lufthansa LH 5, 12:00 FRA → 14:00 OPO', ref })), 400);
  const other = save(fare, { out: 'Lufthansa LH 5, 12:00 FRA → 14:00 OPO' });
  assert.deepEqual([total(other), open(other), other.out.m.note], [0, 1, null]);
  // Another ticket at its own price in its place: what the fare cost stays with the flight that is left of it
  const left = save(fare, { out: 'Lufthansa LH 5, 12:00 FRA → 14:00 OPO', price: 150, ref: 'ZZZ999' });
  assert.deepEqual([left.out.c.price, left.home.c.price, left.home.c.part], [150, 400, undefined]);
});

test('the same flight is known by its number, also with a zero in front, a connection or "operated by" added', () => {
  const c = { own: true, summary: LINE.out };
  for (const line of ['TP571, 08:20 FRA → 10:20 OPO', 'TAP TP 0571, 08:00 FRA → 10:00 OPO', 'TP 571, TP 1922, 08:00 FRA → 12:00 OPO', 'TP 571 operated by LH 1170, 08:00 FRA → 10:00 OPO']) assert.ok(sameFlight(c, line), line);
  for (const line of ['TP 517, 08:00 FRA → 10:00 OPO', 'LH 571, 08:00 FRA → 10:00 OPO']) assert.ok(!sameFlight(c, line), line);
  const plain = { own: true, summary: '08:00 FRA → 10:00 OPO' };
  assert.ok(sameFlight(plain, '08:20 FRA → 10:20 OPO'));
  assert.ok(!sameFlight(plain, '08:20 FRA → 10:20 OPO', true), 'without a number, another line said to replace it is another flight');
  assert.ok(!sameFlight({ summary: LINE.out }, LINE.out), 'one found in a search is not theirs yet');
});
