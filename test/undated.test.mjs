// Place first: a trip started from a place before the traveller gave dates. Its days are numbered, and what needs a
// date (hotel search, calendar) waits until update_trip sets the first day.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, connect, addDays, START } from './helpers.mjs';

let srv, client;
before(async () => { srv = await startServer(); client = await connect(srv.url); });
after(async () => { await client.close(); srv.server.close(); });
const call = async (name, args = {}) => client.callTool({ name, arguments: args });
const rome = { reset: true, country: 'Italy', adults: 2, focus: [{ country: 'Italy', area: 'Rome', airports: ['FCO', 'CIA'] }] };

test('a city and a number of nights, no dates: the draft says how to go on, and the trip has numbered days', async () => {
  const d = await call('plan_new_trip', { ...rome, min_nights: 4, max_nights: 4, wishes: '5 days in Rome, what should I see?' });
  assert.equal(d.structuredContent.draft.datesSet, false);
  assert.equal(d.structuredContent.draft.nightsSet, true);
  assert.match(JSON.stringify(d.structuredContent.warnings), /start_trip_without_flights/);
  const r = await call('start_trip_without_flights', {});
  assert.ok(!r.isError, r.content[0].text);
  const v = r.structuredContent;
  assert.equal(v.trip.undated, true);
  assert.equal(v.trip.routed, true, 'one city is the route');
  assert.equal(v.trip.name, 'Rome · 5 days');
  assert.equal(v.stops.length, 1);
  assert.equal(v.stops[0].place, 'Rome');
  assert.equal(v.stops[0].nights, 4);
  assert.match(r.content[0].text, /no dates yet/);
  assert.match(r.content[0].text, /Day 1 to Day 5/);
  assert.match(r.content[0].text, /save_local_picks/);
  assert.doesNotMatch(r.content[0].text, /\d{4}-\d{2}-\d{2}/, 'no made-up date is said');
});

test('nothing dated is linked: no hotel search, no calendar, and the summary says so', async () => {
  await call('plan_new_trip', { ...rome, min_nights: 4, max_nights: 4 });
  const id = (await call('start_trip_without_flights', {})).structuredContent.trip.id;
  const v = (await call('open_planner', { trip_id: id }));
  assert.ok(v.structuredContent.stays.every((s) => s.link === null));
  assert.equal(v.structuredContent.calendar.links, null);
  assert.match(v.content[0].text, /no dates yet/);
  const h = await call('hotel_link', { trip_id: id });
  assert.equal(h.isError, true);
  assert.match(h.content[0].text, /no dates yet/);
  const c = await call('calendar_link', { trip_id: id });
  assert.equal(c.isError, true);
  assert.match(c.content[0].text, /no dates yet/);
});

test('no length said: a city gets a first guess and the answer says it is one', async () => {
  await call('plan_new_trip', rome);
  const r = await call('start_trip_without_flights', {});
  assert.equal(r.structuredContent.stops[0].nights, 3);
  assert.match(r.content[0].text, /first guess/);
});

test('giving the first day makes it an ordinary trip with its links', async () => {
  await call('plan_new_trip', { ...rome, min_nights: 4, max_nights: 4 });
  const id = (await call('start_trip_without_flights', {})).structuredContent.trip.id;
  const start = addDays(START, 50);
  const r = await call('update_trip', { trip_id: id, start });
  assert.ok(!r.isError, r.content[0].text);
  assert.ok(!r.structuredContent.trip.undated);
  assert.equal(r.structuredContent.trip.start, start);
  assert.equal(r.structuredContent.trip.end, addDays(start, 4));
  assert.match(r.structuredContent.stays[0].link, /^https:/);
  const h = await call('hotel_link', { trip_id: id });
  assert.ok(!h.isError, h.content[0].text);
});

test('a trip with dates is as before', async () => {
  await call('plan_new_trip', { ...rome, free_from: addDays(START, 30), free_until: addDays(START, 34), min_nights: 4, max_nights: 4 });
  const r = await call('start_trip_without_flights', {});
  assert.ok(!r.structuredContent.trip.undated);
  assert.equal(r.structuredContent.trip.start, addDays(START, 30));
  assert.match(r.structuredContent.stays[0].link, /^https:/);
});

test('a sight put on Day 3 stays on the third day when the dates come', async () => {
  await call('plan_new_trip', { ...rome, min_nights: 4, max_nights: 4 });
  const made = (await call('start_trip_without_flights', {})).structuredContent;
  const id = made.trip.id, day3 = addDays(made.trip.start, 2);
  const s = await call('save_local_picks', { place: 'Rome', picks: [{ name: 'Pantheon', kind: 'activity', why: 'The best kept Roman temple', source_url: 'https://en.wikipedia.org/wiki/Pantheon,_Rome', source: 'Wikipedia', status: 'keep' }] });
  assert.ok(!s.isError, s.content[0].text);
  const p = await call('plan_local_picks', { place: 'Rome', choices: [{ name: 'Pantheon', date: day3, slot: 'morning' }] });
  assert.ok(!p.isError, p.content[0].text);
  const start = addDays(START, 80);
  const r = await call('update_trip', { trip_id: id, start });
  const pick = r.structuredContent.picks.Rome.find((x) => x.name === 'Pantheon');
  assert.equal(pick.date, addDays(start, 2));
});
