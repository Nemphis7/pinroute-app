// A trip without dates never has a made-up date said about it: a sight pinned to one of its days is read back as
// "Day N", and the notes about a tight last leg or a short flight count days the same way.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, connect, addDays, START } from './helpers.mjs';
import { tightNote, flyNote } from '../src/app.mjs';

let srv, client;
before(async () => { srv = await startServer(); client = await connect(srv.url); });
after(async () => { await client.close(); srv.server.close(); });
const call = async (name, args = {}) => client.callTool({ name, arguments: args });
const rome = { reset: true, country: 'Italy', adults: 2, focus: [{ country: 'Italy', area: 'Rome', airports: ['FCO', 'CIA'] }] };
const pantheon = { name: 'Pantheon', kind: 'activity', why: 'The best kept Roman temple', source_url: 'https://en.wikipedia.org/wiki/Pantheon,_Rome', source: 'Wikipedia', status: 'keep' };
const ISO = /\d{4}-\d{2}-\d{2}/;

test('a sight pinned on a trip without dates is read back as its day number, and as its date once the dates come', async () => {
  await call('plan_new_trip', { ...rome, min_nights: 4, max_nights: 4 });
  const made = (await call('start_trip_without_flights', {})).structuredContent;
  await call('save_local_picks', { place: 'Rome', picks: [pantheon, { ...pantheon, name: 'Trevi Fountain', why: 'Best early, before the crowds' }] });
  await call('plan_local_picks', { place: 'Rome', choices: [{ name: 'Pantheon', date: addDays(made.trip.start, 2), slot: 'morning' }] });
  const g = await call('get_local_picks', { place: 'rome' });
  assert.match(g.content[0].text, /Pantheon \(activity, kept, Day 3 morning\)/);
  assert.doesNotMatch(g.content[0].text, ISO, 'the stand-in date is never said');
  assert.match(g.content[0].text, /no dates yet/);
  assert.equal(g.structuredContent.picks.find((p) => p.name === 'Pantheon').date, addDays(made.trip.start, 2), 'the stored day is untouched');

  const start = addDays(START, 80);
  await call('update_trip', { trip_id: made.trip.id, start });
  const d = await call('get_local_picks', { place: 'Rome' });
  assert.match(d.content[0].text, new RegExp(`Pantheon \\(activity, kept, ${addDays(start, 2)} morning\\)`));
  assert.doesNotMatch(d.content[0].text, /Day \d|no dates yet/);
});

test('a ticket changed to another day before the trip had dates keeps both days with it once it gets them', async () => {
  await call('plan_new_trip', { ...rome, min_nights: 4, max_nights: 4 });
  const { trip } = (await call('start_trip_without_flights', {})).structuredContent, ticket = (n) => call('save_activity', { trip_id: trip.id, place: 'Rome', name: 'Galleria Borghese', date: addDays(trip.start, n), time: '09:00' });
  await ticket(1);
  await ticket(3);
  const start = addDays(START, 40), a = (await call('update_trip', { trip_id: trip.id, start })).structuredContent.outings.find((x) => x.name === 'Galleria Borghese');
  assert.deepEqual([a.date, a.was.map((w) => w.date)], [addDays(start, 3), [addDays(start, 1)]]);
  await call('delete_trip', { trip_id: trip.id });
});

test('a trip with real dates on the same day wins: the date is said as it is', async () => {
  await call('plan_new_trip', { ...rome, min_nights: 4, max_nights: 4 });
  const made = (await call('start_trip_without_flights', {})).structuredContent;
  assert.equal(made.trip.undated, true);
  const day = addDays(made.trip.start, 1);
  const dated = await call('create_trip', { name: 'Rome for real', start: made.trip.start, adults: 2, stops: [{ place: 'Rome', nights: 3 }] });
  assert.ok(!dated.isError, dated.content[0].text);
  await call('save_local_picks', { place: 'Rome', picks: [{ ...pantheon, name: 'Colosseum', why: 'Book the arena floor' }] });
  await call('plan_local_picks', { place: 'Rome', choices: [{ name: 'Colosseum', date: day, slot: 'afternoon' }] });
  const g = await call('get_local_picks', { place: 'Rome' });
  assert.match(g.content[0].text, new RegExp(`Colosseum \\(activity, kept, ${day} afternoon\\)`));
  assert.doesNotMatch(g.content[0].text.split('\n').find((l) => l.startsWith('Colosseum')), /Day \d/);
});

test('a pinned day the stay no longer covers is left out, not said as a date', async () => {
  for (const t of (await call('list_trips', {})).structuredContent.trips) await call('delete_trip', { trip_id: t.id });
  await call('plan_new_trip', { ...rome, min_nights: 4, max_nights: 4 });
  const made = (await call('start_trip_without_flights', {})).structuredContent;
  await call('save_local_picks', { place: 'Rome', picks: [{ ...pantheon, name: 'Villa Borghese', why: 'Book the gallery ahead' }] });
  await call('plan_local_picks', { place: 'Rome', choices: [{ name: 'Villa Borghese', date: addDays(made.trip.start, 4), slot: 'morning' }, { name: 'Pantheon', date: made.trip.start, slot: null }] });
  assert.match((await call('get_local_picks', { place: 'Rome' })).content[0].text, /Villa Borghese \(activity, kept, Day 5 morning\)/, 'the day of leaving counts');
  const cut = await call('set_nights', { trip_id: made.trip.id, stop: 0, nights: 2 });
  assert.ok(!cut.isError, cut.content[0].text);
  const g = await call('get_local_picks', { place: 'Rome' });
  assert.match(g.content[0].text, /Villa Borghese \(activity, kept\)/);
  assert.match(g.content[0].text, /Pantheon \(activity, kept, Day 1\)/, 'the first day counts');
  assert.doesNotMatch(g.content[0].text, ISO);
});

test('picks without a day read as before', async () => {
  await call('save_local_picks', { place: 'Lisbon', picks: [{ ...pantheon, name: 'Miradouro da Graça', why: 'Sunset over the castle', status: undefined }] });
  const g = await call('get_local_picks', { place: 'Lisbon' });
  assert.equal(g.content[0].text, 'Miradouro da Graça (activity): Sunset over the castle');
});

test('the notes on a leg on the last day, and on one that could be flown, count days on a trip without dates', () => {
  const leg = { tight: true, canFly: true, kind: 'ground', after: 0, fromName: 'Zagreb', toName: 'Split', km: 258, minutes: 265, date: '2027-03-05' };
  const view = (undated) => ({ trip: { start: '2027-03-01', ...(undated && { undated: true }) }, stops: [{ place: 'Zagreb' }, { place: 'Split' }], legs: [leg] });
  assert.match(tightNote(view(true)), /is on Day 5, the same day/);
  assert.match(flyNote(view(true)), /about 258 km, 4 h 25 min by road, on Day 5\)/);
  assert.doesNotMatch(tightNote(view(true)) + flyNote(view(true)), ISO);
  assert.match(tightNote(view(false)), /is on 2027-03-05, the same day/);
  assert.match(flyNote(view(false)), /on 2027-03-05\)/);
});
