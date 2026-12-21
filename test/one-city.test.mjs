// A one-city request starts in the city it names, and the planner's own day plan for a stay is said back to the AI.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, connect } from './helpers.mjs';
import { namedPlace } from '../src/app.mjs';
import { stopPlan } from '../ui/days.js';

let srv, client;
before(async () => { srv = await startServer(); client = await connect(srv.url); });
after(async () => { await client.close(); srv.server.close(); });
const call = async (name, args = {}) => client.callTool({ name, arguments: args });
const start = async (wishes, nights = 4) => {
  await call('plan_new_trip', { reset: true, country: 'Italy', adults: 2, wishes, min_nights: nights, max_nights: nights });
  const r = await call('start_trip_without_flights', {});
  assert.ok(!r.isError, r.content[0].text);
  return r;
};
const pick = (name, kind, why, lat, lon, extra = {}) => ({ name, kind, why, lat, lon, source_url: 'https://en.wikipedia.org/wiki/Florence', ...extra });
const FLORENCE = [pick('Uffizi Gallery', 'activity', 'Book ahead, go early', 43.768, 11.255), pick('Duomo dome climb', 'activity', 'Timed tickets', 43.773, 11.256),
  pick('Piazzale Michelangelo', 'view', 'Best at sunset', 43.763, 11.265), pick('Siena day trip', 'activity', 'An hour by bus', 43.318, 11.331, { day_trip: true })];

test('the one place the words name, as whole words; none or two keep today\'s start', () => {
  assert.equal(namedPlace('IT', 'Italy', 'Make me a day-by-day itinerary for 5 days in Florence')?.name, 'Florence');
  assert.equal(namedPlace('IT', 'Italy', '5 days in florence')?.name, 'Florence', 'any case');
  assert.equal(namedPlace('IT', 'Italy', '5 days in Rome with a day trip to Pompeii')?.name, 'Rome', 'a single sight is no place to start');
  assert.equal(namedPlace('IT', 'Italy', 'Four nights on Lake Como')?.name, 'Lake Como');
  assert.equal(namedPlace('IT', 'Italy', 'Italy road trip'), null);
  assert.equal(namedPlace('IT', 'Italy', 'Tuscany for wine and food'), null, 'a region is no place');
  assert.equal(namedPlace('IT', 'Italy', 'After Romania, a week of Italy'), null, '"Rome" is not in "Romania"');
  assert.equal(namedPlace('IT', 'Italy', 'Florence and Rome'), null, 'two places');
  assert.equal(namedPlace('FR', 'France', 'A nice slow trip around France'), null, 'an everyday word');
  assert.equal(namedPlace('FR', 'France', '5 days in Nice')?.name, 'Nice');
  assert.equal(namedPlace('ID', 'Indonesia', 'Solo trip with beaches'), null);
});

test('5 days in Florence without a focus starts in Florence, with no must-see list to choose from', async () => {
  const r = await start('Make me a day-by-day itinerary for 5 days in Florence');
  const t = r.content[0].text;
  assert.equal(r.structuredContent.stops.length, 1);
  assert.equal(r.structuredContent.stops[0].place, 'Florence');
  assert.equal(r.structuredContent.trip.name, 'Florence · 5 days');
  assert.match(t, /4 nights in Florence/);
  assert.doesNotMatch(t, /Must-see places|which places they want|Rome/);
});

test('an Italy road trip naming no city starts as today: the main city and the country\'s must-see places', async () => {
  for (const wishes of ['Italy road trip', 'Coming over from Romania, a week of Italy']) {
    const r = await start(wishes, 6);
    assert.equal(r.structuredContent.stops[0].place, 'Rome', wishes);
    assert.match(r.content[0].text, /Must-see places in Italy/, wishes);
  }
});

test('save_local_picks and get_local_picks say the planner\'s own days for a stay', async () => {
  const made = await start('5 days in Florence');
  const s = (await call('save_local_picks', { place: 'Florence', picks: FLORENCE })).content[0].text;
  assert.match(s, /^4 local picks saved for Florence\.\nSuggested days for Florence \(until the traveller changes them\): Day 1: /);
  assert.match(s, /Day 1: morning Uffizi Gallery/);
  assert.match(s, /Day \d: all day Siena day trip/);
  assert.match(s, /plan_local_picks/);
  assert.doesNotMatch(s, /\d{4}-\d{2}-\d{2}/, 'a trip without dates says no stand-in date');
  // the same layout the planner shows, from the same view
  const v = (await call('open_planner', { trip_id: made.structuredContent.trip.id })).structuredContent;
  const days = stopPlan(v, v.stops[0]).days;
  for (const d of days) for (const slot of ['morning', 'afternoon', 'evening']) for (const p of d.slots[slot]) assert.match(s, new RegExp(`Day ${d.i + 1}: [^/]*${p.name}`));
  const g = (await call('get_local_picks', { place: 'florence' })).content[0].text;
  assert.match(g, /Suggested days for Florence[^\n]*Day 1: morning Uffizi Gallery/);
});

test('a place that is no stay on a trip gets no days', async () => {
  const s = (await call('save_local_picks', { place: 'Lisbon', picks: [pick('Belém Tower', 'activity', 'Go early', 38.692, -9.216)] })).content[0].text;
  assert.equal(s, '1 local picks saved for Lisbon.');
  assert.equal((await call('get_local_picks', { place: 'Lisbon' })).content[0].text, 'Belém Tower (activity): Go early');
});
