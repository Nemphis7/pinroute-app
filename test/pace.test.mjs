// Three or more one-night stays in a row: the trip reply gives the assistant one line about the busy stretch, so a route
// the traveller typed in gets the same relaxed pace the route options aim for. Booked stretches and past trips are left alone.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, connect, addDays, START } from './helpers.mjs';
import { paceNote } from '../src/app.mjs';

let srv, client;
before(async () => { srv = await startServer(); client = await connect(srv.url); });
after(async () => { await client.close(); srv.server.close(); });
const call = async (name, args = {}) => client.callTool({ name, arguments: args });
const ISO = /\d{4}-\d{2}-\d{2}/;

// A trip view as tripView builds it, from places and nights
function view(nights, { start = '2027-03-01', undated = false, stays = [], legs = [], pace = null } = {}) {
  let day = start;
  const stops = nights.map(([place, n], index) => { const s = { index, place, nights: n, arrive: day, depart: addDays(day, n) }; day = s.depart; return s; });
  return { trip: { start, end: day, pace, ...(undated && { undated: true }) }, stops, stays, legs };
}
const packed = [['Bangkok', 2], ['Ayutthaya', 1], ['Sukhothai', 1], ['Lampang', 1], ['Chiang Mai', 3]];

test('three one-night stops in a row are named, with the days of moving on', () => {
  const note = paceNote(view(packed), '2027-01-01');
  assert.match(note, /^ Busy stretch: Ayutthaya, Sukhothai and Lampang have one night each, so 4 days in a row \(2027-03-03 to 2027-03-06\)/);
  assert.match(note, /Say it once in the conversation/);
  assert.match(note, /set_nights, or update_trip with the stops/);
});

test('two one-night stops in a row, or longer stays, say nothing', () => {
  assert.equal(paceNote(view([['Bangkok', 2], ['Ayutthaya', 1], ['Sukhothai', 1], ['Chiang Mai', 3]]), '2027-01-01'), '');
  assert.equal(paceNote(view([['Lisbon', 3], ['Porto', 3]]), '2027-01-01'), '');
});

test('a stop only passed through neither breaks nor adds to a stretch', () => {
  const note = paceNote(view([['Bangkok', 2], ['Ayutthaya', 1], ['Phitsanulok', 0], ['Sukhothai', 1], ['Lampang', 1], ['Chiang Mai', 3]]), '2027-01-01');
  assert.match(note, /Ayutthaya, Sukhothai and Lampang have one night each, so 4 days in a row \(2027-03-03 to 2027-03-06\)/);
  assert.doesNotMatch(note, /Phitsanulok/);
  // A last stretch is counted too, and two stretches are both named
  const two = paceNote(view([['A', 1], ['B', 1], ['C', 1], ['D', 4], ['E', 1], ['F', 1], ['G', 1], ['Home', 0]]), '2027-01-01');
  assert.match(two, /A, B and C have one night each, so 4 days in a row \(2027-03-01 to 2027-03-04\) start with packing up and moving on; E, F and G have one night each, so 4 days in a row \(2027-03-08 to 2027-03-11\) start/);
});

test('a stretch with a booked hotel or ride, or a trip that is over, is left alone', () => {
  assert.equal(paceNote(view(packed, { stays: [{ stop: 2, chosen: { booked: true } }] }), '2027-01-01'), '');
  assert.equal(paceNote(view(packed, { legs: [{ after: 2, booked: true }] }), '2027-01-01'), '');
  // A booking outside the stretch, or a hotel only picked, doesn't count
  assert.notEqual(paceNote(view(packed, { stays: [{ stop: 4, chosen: { booked: true } }, { stop: 2, chosen: { booked: false } }], legs: [{ after: 3, booked: true }, { after: -1, booked: true }] }), '2027-01-01'), '');
  assert.equal(paceNote(view(packed), '2027-03-20'), '');
  // A hotel or ride booked for the old dates, waiting in the changes to sort, still counts as booked
  assert.equal(paceNote(view(packed, { stays: [{ stop: 3, chosen: null, stale: { booked: true } }] }), '2027-01-01'), '');
  assert.equal(paceNote(view(packed, { legs: [{ after: 1, booked: false, stale: { booked: true } }] }), '2027-01-01'), '');
});

test('on a trip under way, a stretch already travelled says nothing, one still ahead does', () => {
  const both = [['A', 1], ['B', 1], ['C', 1], ['X', 3], ['E', 1], ['F', 1], ['G', 1], ['Home', 0]];
  const note = paceNote(view(both), '2027-03-05');
  assert.doesNotMatch(note, /A, B and C/);
  assert.match(note, /E, F and G have one night each/);
  assert.match(paceNote(view(both), '2027-03-04'), /A, B and C .*; E, F and G/, 'the day of leaving C still counts');
  assert.equal(paceNote(view(both.slice(0, 5)), '2027-03-05'), '');
});

test('a trip ending on a stretch, a place visited twice and a long stretch read right', () => {
  assert.match(paceNote(view([['Rome', 3], ['Orvieto', 1], ['Assisi', 1], ['Siena', 1]]), '2027-01-01'), /Orvieto, Assisi and Siena have one night each, so 4 days in a row \(2027-03-04 to 2027-03-07\)/);
  assert.match(paceNote(view([['Bangkok', 1], ['Ayutthaya', 1], ['Bangkok', 1], ['Krabi', 4]]), '2027-01-01'), /Bangkok, Ayutthaya and Bangkok have one night each/);
  const long = paceNote(view([['A', 2], ['B', 1], ['C', 1], ['D', 1], ['E', 1], ['F', 1], ['G', 1], ['H', 2]]), '2027-01-01');
  assert.match(long, /The 6 stops from B to G have one night each, so 7 days in a row \(2027-03-03 to 2027-03-09\)/);
  assert.equal(paceNote(view([['Munich', 0], ['Vienna', 0]]), '2027-01-01'), '');
});

test('a trip without dates counts the days by number', () => {
  const note = paceNote(view(packed, { undated: true }), '2099-01-01');
  assert.match(note, /4 days in a row \(Day 3 to Day 6\)/);
  assert.doesNotMatch(note, ISO);
});

test('the trip reply carries the note while the stretch is busy, and drops it once a night is added', async () => {
  const made = await call('create_trip', { name: 'Fast loop', start: START, adults: 2, home_airport: 'FRA', stops: [
    { place: 'Bangkok', nights: 2 }, { place: 'Khao Sok', nights: 1 }, { place: 'Khao Lak', nights: 1 }, { place: 'Koh Yao Noi', nights: 1 },
    { place: 'Koh Phi Phi', nights: 3 }, { place: 'Bangkok', nights: 0 }] });
  assert.ok(!made.isError, made.content[0].text);
  assert.match(made.content[0].text, new RegExp(`Busy stretch: Khao Sok, Khao Lak and Koh Yao Noi have one night each, so 4 days in a row \\(${addDays(START, 2)} to ${addDays(START, 5)}\\)`));
  const id = made.structuredContent.trip.id;
  const key = `stay|Khao Lak|${addDays(START, 3)}|${addDays(START, 4)}`;
  const kept = await call('choose_stay', { trip_id: id, stay_key: key, name: 'Khao Lak Beach Hut', booked: true });
  assert.ok(!kept.isError, kept.content[0].text);
  assert.doesNotMatch(kept.content[0].text, /Busy stretch/, 'a booked hotel in the stretch: the traveller has settled it');
  const back = await call('clear_stay', { trip_id: id, stay_key: key });
  assert.match(back.content[0].text, /Busy stretch: Khao Sok, Khao Lak and Koh Yao Noi/);
  const calmer = await call('set_nights', { trip_id: id, stop: 2, nights: 2 });
  assert.ok(!calmer.isError, calmer.content[0].text);
  assert.doesNotMatch(calmer.content[0].text, /Busy stretch/);
  await call('delete_trip', { trip_id: id });
});

test('a packed pace hears nothing; for a relaxed one two one-night stops in a row are already a stretch', () => {
  assert.equal(paceNote(view(packed, { pace: 'packed' }), '2027-01-01'), '');
  const two = [['Bangkok', 2], ['Ayutthaya', 1], ['Sukhothai', 1], ['Chiang Mai', 3]];
  assert.equal(paceNote(view(two), '2027-01-01'), '');
  const relaxed = paceNote(view(two, { pace: 'relaxed' }), '2027-01-01');
  assert.match(relaxed, /^ Busy stretch, though the traveller wants a relaxed pace: Ayutthaya and Sukhothai have one night each, so 3 days in a row \(2027-03-03 to 2027-03-05\)/);
  assert.match(relaxed, /Point it out once in the conversation/);
  assert.match(paceNote(view(packed), '2027-01-01'), /update_trip with pace "packed" keeps that, and this note stops/);
});

test('the pace is kept on the trip: in its summary, its view, and the busy-stretch note follows it', async () => {
  const made = await call('create_trip', { name: 'Quick north', start: START, adults: 2, home_airport: 'FRA', pace: 'relaxed', stops: [
    { place: 'Bangkok', nights: 3 }, { place: 'Khao Sok', nights: 1 }, { place: 'Khao Lak', nights: 1 }, { place: 'Koh Phi Phi', nights: 3 }, { place: 'Bangkok', nights: 0 }] });
  assert.ok(!made.isError, made.content[0].text);
  assert.equal(made.structuredContent.trip.pace, 'relaxed');
  assert.match(made.content[0].text, /2 travellers, a relaxed pace\./);
  assert.match(made.content[0].text, /Busy stretch, though the traveller wants a relaxed pace: Khao Sok and Khao Lak/);
  const id = made.structuredContent.trip.id;
  const fast = await call('update_trip', { trip_id: id, pace: 'packed' });
  assert.equal(fast.structuredContent.trip.pace, 'packed');
  assert.match(fast.content[0].text, /a packed pace\./);
  assert.doesNotMatch(fast.content[0].text, /Busy stretch/);
  const kept = await call('update_trip', { trip_id: id, name: 'Quick north and islands' });
  assert.equal(kept.structuredContent.trip.pace, 'packed', 'left out, it stays');
  const cleared = await call('update_trip', { trip_id: id, pace: 'none' });
  assert.equal(cleared.structuredContent.trip.pace, null);
  assert.doesNotMatch(cleared.content[0].text, /pace\./);
  await call('delete_trip', { trip_id: id });
});

test('days in one city: a full day is pointed out while no pace is set, and the pace the traveller names decides how many ideas are in', async () => {
  const id = (await call('create_trip', { name: 'City days', start: START, adults: 2, stops: [{ place: 'Vienna', nights: 3, lat: 48.2082, lon: 16.3738 }] })).structuredContent.trip.id;
  const day = addDays(START, 1), names = ['Hofburg', 'Belvedere', 'Prater', 'Karlskirche'];
  const save = async () => (await call('save_local_picks', { place: 'Vienna', picks: names.map((name) => ({ name, kind: 'activity', why: 'Worth it.', source_url: 'https://example.com/a' })) })).content[0].text;
  await save();
  const plan = async () => (await call('plan_local_picks', { place: 'Vienna', choices: names.map((name, i) => ({ name, date: day, slot: ['morning', 'afternoon', 'evening', 'evening'][i] })) })).content[0].text;
  await plan();
  assert.match(await save(), new RegExp(`${day} is full \\(4 things to do\\)\\. If the traveller wants calmer days \\("not too much"\\), update_trip \\(trip_id "${id}"\\) with pace "relaxed"`));
  await call('update_trip', { trip_id: id, pace: 'packed' });
  assert.doesNotMatch(await save(), /is full|calmer|takes it slow/);
  await call('update_trip', { trip_id: id, pace: 'relaxed' });
  const calm = await save();
  assert.match(calm, new RegExp(`${day}: morning Hofburg; afternoon Belvedere\\.`));
  assert.match(calm, /The traveller takes it slow, so one or two things a day are suggested; Prater, Karlskirche are on the cards, not in the days, until kept/);
  // an idea put on a day that has enough says so, and how to have it there all the same
  assert.match(await plan(), /4 still to decide\. Not in the days: Prater, Karlskirche\. The traveller takes it slow, and that day already has enough\. If they asked for it there, keep it as well/);
  assert.doesNotMatch((await call('plan_local_picks', { place: 'Vienna', choices: [{ name: 'Hofburg', date: day, slot: 'morning' }] })).content[0].text, /Not in the days/);
  // kept ones are never taken out: the day is full by their own choice, which is worth one word
  await call('plan_local_picks', { place: 'Vienna', choices: names.map((name) => ({ name, status: 'keep' })) });
  assert.match(await save(), new RegExp(`${day} is full \\(4 things to do\\), more than the traveller's relaxed pace: offer to move or drop one\\.`));
  await call('delete_trip', { trip_id: id });
});
