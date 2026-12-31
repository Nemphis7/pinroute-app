// A sight closed on some weekdays goes on a day it is open; where the stay has none, or the traveller put it there, the
// plan says so instead of sending them to a closed door.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, connect, addDays } from './helpers.mjs';
import { planDays, closedDays, closedText, SLOTS } from '../ui/days.js';

const pick = (name, kind = 'activity', extra = {}) => ({ name, kind, why: 'Worth it', source_url: 'https://example.com', status: 'keep', ...extra });
const where = (days) => Object.fromEntries(days.flatMap((d) => SLOTS.flatMap((s) => d.slots[s].map((p) => [p.name, `${d.date} ${s}${p.shut ? ' shut' : ''}`]))));
// Saturday 19 to Tuesday 22 June 2027
const stop = { arrive: '2027-06-19', depart: '2027-06-22', nights: 3 };

test('the closed weekdays: as saved with the pick, else from its own words', () => {
  assert.deepEqual(closedDays({ closed: ['tue'] }), [2]);
  for (const [why, days] of [['Closed on Mondays, book ahead', [1]], ['It is closed Sundays and Mondays.', [0, 1]], ['closed every Tuesday', [2]], ['Closed on Saturday, Sunday and Monday', [6, 0, 1]],
    ['Closed Mondays (book ahead)', [1]], ['Closed on Mondays, Wednesdays and Fridays; free on Sundays', [1, 3, 5]], ['Closed on Tuesdays – go early', [2]],
    // Not a plain list of days, or about something else: nothing is read, and the day plan leaves it alone
    ['Never closed on Sundays', []], ['No longer closed on Mondays', []], ['It isn’t closed on Mondays', []], ['Open daily, unlike the Louvre which is closed on Tuesdays', []],
    ['The street is closed on Sundays to cars', []], ['Closed Sunday evenings and Mondays', []], ['Closed Sunday and Monday evenings', []], ['Closed Monday to Wednesday', []],
    ['Closed Mondays–Wednesdays', []], ['Closed Mondays, Wednesdays to Fridays', []], ['Closed Tuesdays/Wednesdays', []], ['Closed on Monday mornings', []], ['Closed on Mondays in winter', []],
    ['Not closed on Mondays, unlike the rest', []], ["It isn't closed on Mondays", []], ['Best on Mondays, when the museums are closed', []], ['The market is on Mondays', []], ['', []]]) assert.deepEqual(closedDays({ why }), days, why);
  assert.deepEqual(closedDays({ why: 'Closed on Mondays', closed: [] }), [], 'saved as open every day');
  assert.equal(closedText({ closed: ['sun', 'mon'] }), 'closed on Mondays and Sundays');
  assert.equal(closedText({ closed: ['tue', 'tue'] }), 'closed on Tuesdays');
});

test('a museum goes on a day it is open, also when the other plans are first in the list', () => {
  const others = ['A', 'B', 'C', 'D', 'E'].map((n) => pick(n));
  const free = where(planDays(stop, [...others, pick('Museum')]));
  assert.ok(free.Museum);
  // Closed on the two whole days of the stay: the afternoon of arriving or the morning of leaving
  const w = where(planDays(stop, [...others, pick('Museum', 'activity', { closed: ['sun', 'mon'] })]));
  assert.match(w.Museum, /^2027-06-(19 afternoon|22 morning)$/);
});

// What a stay looked like before closed days were known. Any pick not closed during the stay must land just the same
test('picks that are open the whole stay land where they always did', () => {
  const night = { arrive: '2027-06-19', depart: '2027-06-20', nights: 1 }, late = { arriveAt: '17:00', leaveAt: '08:30' };
  const walk = pick('Old town walk', 'activity', { suggested: true });
  for (const closed of [undefined, [], ['wed']]) {
    const c = closed ? { closed } : {};
    assert.deepEqual(where(planDays(night, [{ ...walk, ...c }], { ...late, relaxed: true })), { 'Old town walk': '2027-06-19 evening' });
    assert.deepEqual(where(planDays(night, ['A', 'B', 'C'].map((n) => pick(n, 'activity', c)), { arriveAt: '17:00' })), { A: '2027-06-20 morning', B: '2027-06-20 morning', C: '2027-06-20 morning' });   // nothing but dinner after a landing at 17:00
    assert.deepEqual(where(planDays(night, ['A', 'B', 'C'].map((n) => pick(n, 'drink', c)))), { A: '2027-06-19 evening', B: '2027-06-19 evening', C: '2027-06-19 evening' });   // a bar is for no morning
  }
  // One closed on a weekday outside the stay does not go first: at a relaxed pace that would push another idea out
  const ideas = ['Alhambra', 'Walk', 'Cathedral', 'Garden'].map((n) => pick(n, 'activity', { suggested: true })), museum = pick('Museum', 'activity', { suggested: true, closed: ['wed'] });
  assert.deepEqual(where(planDays(stop, [...ideas, ...['E', 'F'].map((n) => pick(n, 'activity', { suggested: true })), museum], { relaxed: true })).Museum, undefined);
  const trips = where(planDays({ arrive: '2027-06-19', depart: '2027-06-21', nights: 2 }, [pick('First', 'activity', { day_trip: true }), pick('Second', 'activity', { day_trip: true, closed: ['wed'] })]));
  assert.equal(trips.First, '2027-06-20 morning');
});

test('a day trip skips its closed day', () => {
  const trip = pick('Palace day trip', 'activity', { day_trip: true });
  assert.match(where(planDays(stop, [trip]))[trip.name], /^2027-06-20 morning$/);
  assert.match(where(planDays(stop, [{ ...trip, closed: ['sun'] }]))[trip.name], /^2027-06-21 morning$/);
  // Closed on the only whole day: it still takes that day, and is marked, rather than an afternoon it doesn't fit in
  const short = { arrive: '2027-06-20', depart: '2027-06-22', nights: 2 }, boat = pick('Boat day', 'activity', { day_trip: true, closed: ['mon'] });
  const days = planDays(short, [boat]);
  assert.equal(where(days)['Boat day'], '2027-06-21 morning shut');
  assert.equal(days[1].slots.morning[0].wholeDay, true);
  assert.ok(!days[1].open.includes('afternoon'));
  // An idea at a relaxed pace waits instead, and the reason is told apart from the pace
  const shutOut = [];
  assert.deepEqual(where(planDays(short, [{ ...boat, suggested: true }], { relaxed: true, shutOut })), {});
  assert.deepEqual(shutOut.map((p) => p.name), ['Boat day']);
});

test('no open day in the stay, or put there by the traveller: it stays and is marked', () => {
  const night = { arrive: '2027-06-20', depart: '2027-06-21', nights: 1 };
  assert.match(where(planDays(night, [pick('Museum', 'activity', { closed: ['sun', 'mon'] })])).Museum, / shut$/);
  assert.equal(where(planDays(stop, [pick('Museum', 'activity', { closed: ['mon'], date: '2027-06-21', slot: 'morning' })])).Museum, '2027-06-21 morning shut');
  // Landing late the day before is no museum afternoon: the closed whole day is the only one there is, and it is said
  assert.match(where(planDays({ arrive: '2027-06-20', depart: '2027-06-22', nights: 2 }, [pick('Museum', 'activity', { closed: ['mon'] })], { arriveAt: '17:00', leaveAt: '08:30' })).Museum, /^2027-06-21 \w+ shut$/);
  // At a relaxed pace an idea nobody asked for yet waits on the cards instead
  assert.deepEqual(where(planDays(night, [pick('Museum', 'activity', { closed: ['sun', 'mon'], suggested: true })], { relaxed: true })), {});
});

test('a trip without dates has no weekdays yet', () => {
  const w = where(planDays({ arrive: '2027-06-20', depart: '2027-06-21', nights: 1 }, [pick('Museum', 'activity', { closed: ['sun', 'mon'] })], { weekdays: false }));
  assert.doesNotMatch(w.Museum, /shut/);
});

// ---- through the tools
let srv, client;
before(async () => { srv = await startServer(); client = await connect(srv.url); });
after(async () => { await client.close(); srv.server.close(); });
const call = async (name, args = {}) => { const r = await client.callTool({ name, arguments: args }); assert.ok(!r.isError, r.content?.[0]?.text); return r; };
const nextWeekday = (n) => { let d = addDays(new Date().toISOString().slice(0, 10), 60); while (new Date(`${d}T00:00:00Z`).getUTCDay() !== n) d = addDays(d, 1); return d; };

test('the assistant saves the closed days, hears a clash, and the dates moving puts the sight on an open day by itself', async () => {
  const monday = nextWeekday(1), tuesday = addDays(monday, 1);
  const trip = (await call('create_trip', { name: 'Paris', start: monday, adults: 2, stops: [{ place: 'Paris', nights: 3 }] })).structuredContent.trip;
  const r = await call('save_local_picks', { place: 'Paris', picks: [{ name: 'Louvre', kind: 'activity', why: 'Go early', source_url: 'https://example.com', closed: ['tue'], status: 'keep' }] });
  assert.match(r.content[0].text, /Suggested days for Paris/);
  assert.doesNotMatch(r.content[0].text, /closed that day|Louvre is closed/);
  const said = await call('plan_local_picks', { place: 'Paris', choices: [{ name: 'Louvre', date: tuesday, slot: 'morning' }] });
  assert.match(said.content[0].text, /Louvre is closed on Tuesdays, and it is planned for .+: offer another day/);
  assert.match((await call('get_local_picks', { place: 'Paris' })).content[0].text, /Louvre \(activity, kept, .+, closed on Tuesdays\): Go early[\s\S]+Louvre \(closed that day\)/);
  const back = await call('plan_local_picks', { place: 'Paris', choices: [{ name: 'Louvre', date: null, slot: null }] });
  assert.doesNotMatch(back.content[0].text, /closed/);
  // The trip starts a day later, on the day it is closed: it moves to an open day without anyone asking
  await call('update_trip', { trip_id: trip.id, start: tuesday, stops: [{ place: 'Paris', nights: 2 }] });
  assert.doesNotMatch((await call('get_local_picks', { place: 'Paris' })).content[0].text, /closed that day/);
});

test('a sight closed for the whole stay: the reply says why, also when it is only kept, and does not go round in circles', async () => {
  const sunday = nextWeekday(0), monday = addDays(sunday, 1);
  await call('create_trip', { name: 'Porto', start: sunday, adults: 2, pace: 'relaxed', stops: [{ place: 'Porto', nights: 1 }] });
  const museum = { name: 'Museum', kind: 'activity', why: 'Worth it', source_url: 'https://example.com', closed: ['sun', 'mon'] };
  const text = async (name, args) => (await call(name, { place: 'Porto', ...args })).content[0].text;
  const saved = await text('save_local_picks', { picks: [museum] });
  assert.match(saved, /Museum is closed on Mondays and Sundays: the only days with room are closed ones, so it waits on the cards/);
  assert.doesNotMatch(saved, /takes it slow|: \. /);
  assert.match(await text('plan_local_picks', { choices: [{ name: 'Museum', status: 'keep' }] }), /1 kept.+Museum is closed on Mondays and Sundays, and this stay has no other day for it/);
  const pinned = await text('plan_local_picks', { choices: [{ name: 'Museum', date: monday }] });
  assert.match(pinned, /this stay has no other day for it/);
  assert.doesNotMatch(pinned, /date null/);
  // It turns out to open every day: [] takes the closed days back
  assert.doesNotMatch(await text('save_local_picks', { picks: [{ ...museum, closed: [] }] }), /closed/);
});
