// A trip saved with dates that are already over, usually a day heard without its year: the reply says so and
// names the same day the next time it comes round. Nothing is refused, and a trip under way is left alone.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, connect, addDays, THAILAND_TRIP } from './helpers.mjs';
import { pastNote } from '../src/app.mjs';

let srv, client;
before(async () => { srv = await startServer(); client = await connect(srv.url); });
after(async () => { await client.close(); srv.server.close(); });
const call = async (name, args = {}) => client.callTool({ name, arguments: args });
const TODAY = new Date().toISOString().slice(0, 10);
const stops = [{ place: 'Bangkok', nights: 3 }, { place: 'Ao Nang', nights: 4 }];

test('the same day next time it comes round, for any traveller and any year', () => {
  assert.match(pastNote({ start: '2026-11-14', stops }, '2026-12-11'), /already passed \(the trip would end on 2026-11-21\).*traveller means 2027-11-14.*start "2027-11-14"/);
  // A year long gone is brought forward to the next time the day comes, not just one year on
  assert.match(pastNote({ start: '2024-03-02', stops }, '2026-12-11'), /traveller means 2027-03-02/);
  assert.match(pastNote({ start: '2024-12-20', stops }, '2026-12-11'), /traveller means 2026-12-20/);
  // 29 February has no day in most years
  assert.match(pastNote({ start: '2024-02-29', stops }, '2026-12-11'), /traveller means 2027-02-28/);
  assert.match(pastNote({ start: '2024-02-29', stops }, '2027-12-11'), /traveller means 2028-02-29/);
});

test('a trip under way, one ahead and one without dates get no note', () => {
  assert.equal(pastNote({ start: '2026-12-08', stops }, '2026-12-11'), '');        // day 4 of 8
  assert.equal(pastNote({ start: '2026-12-04', stops }, '2026-12-11'), '');        // home today
  assert.equal(pastNote({ start: '2026-12-03', stops }, '2026-12-11'), '');        // home yesterday: still today somewhere
  assert.notEqual(pastNote({ start: '2026-12-02', stops }, '2026-12-11'), '');
  assert.equal(pastNote({ start: '2027-04-01', stops }, '2026-12-11'), '');
  assert.equal(pastNote({ undated: true, start: '2020-01-01', stops }, '2026-12-11'), '');
});

test('create_trip with a year that is over saves the trip and says which date was probably meant', async () => {
  const start = addDays(TODAY, -40);
  const r = await call('create_trip', { ...THAILAND_TRIP, start });
  assert.ok(!r.isError, r.content[0].text);
  assert.equal(r.structuredContent.trip.start, start);
  const m = r.content[0].text.match(/These dates have already passed .* set it with update_trip \(start "(\d{4}-\d\d-\d\d)"\)/);
  assert.ok(m, r.content[0].text);
  assert.ok(m[1] >= TODAY && m[1].slice(5) === start.slice(5).replace('02-29', '02-28'), m[1]);
  // Taking the suggestion clears it
  const fixed = await call('update_trip', { trip_id: r.structuredContent.trip.id, start: m[1] });
  assert.doesNotMatch(fixed.content[0].text, /already passed/);
  assert.equal(fixed.structuredContent.trip.start, m[1]);
});

test('update_trip says it when the new first day puts the whole trip in the past, and only then', async () => {
  const made = await call('create_trip', THAILAND_TRIP);
  assert.doesNotMatch(made.content[0].text, /already passed/);
  const id = made.structuredContent.trip.id;
  const back = await call('update_trip', { trip_id: id, start: addDays(TODAY, -300) });
  assert.ok(!back.isError, back.content[0].text);
  assert.match(back.content[0].text, /These dates have already passed/);
  // Another change to the same trip does not repeat it, and a trip that started last week is under way
  const named = await call('update_trip', { trip_id: id, name: 'Thailand again' });
  assert.doesNotMatch(named.content[0].text, /already passed/);
  const running = await call('update_trip', { trip_id: id, start: addDays(TODAY, -5) });
  assert.doesNotMatch(running.content[0].text, /already passed/);
});
