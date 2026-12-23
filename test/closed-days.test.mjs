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
    ['Not closed on Mondays, unlike the rest', []], ["It isn't closed on Mondays", []], ['Best on Mondays, when the museums are closed', []], ['The market is on Mondays', []], ['', []]]) assert.deepEqual(closedDays({ why }), days, why);
  assert.deepEqual(closedDays({ why: 'Closed on Mondays', closed: [] }), [], 'saved as open every day');
  assert.equal(closedText({ closed: ['sun', 'mon'] }), 'closed on Mondays and Sundays');
  assert.equal(closedText({ closed: ['tue'] }), 'closed on Tuesdays');
});

test('a museum goes on a day it is open, also when the other plans are first in the list', () => {
  const others = ['A', 'B', 'C', 'D', 'E'].map((n) => pick(n));
  const free = where(planDays(stop, [...others, pick('Museum')]));
  assert.ok(free.Museum);
  // Closed on the two whole days of the stay: the afternoon of arriving or the morning of leaving
  const w = where(planDays(stop, [...others, pick('Museum', 'activity', { closed: ['sun', 'mon'] })]));
  assert.match(w.Museum, /^2027-06-(19 afternoon|22 morning)$/);
  assert.deepEqual(where(planDays(stop, others)), where(planDays(stop, others.map((p) => ({ ...p, closed: [] })))), 'without closed days nothing moves');
});

test('a day trip skips its closed day', () => {
  const trip = pick('Palace day trip', 'activity', { day_trip: true });
  assert.match(where(planDays(stop, [trip]))[trip.name], /^2027-06-20 morning$/);
  assert.match(where(planDays(stop, [{ ...trip, closed: ['sun'] }]))[trip.name], /^2027-06-21 morning$/);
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
