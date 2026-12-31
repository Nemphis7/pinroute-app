// Place first: a trip started from a place before the traveller gave dates. Its days are numbered, and what needs a
// date (hotel search, calendar) waits until update_trip sets the first day.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, connect, addDays, START } from './helpers.mjs';
import * as store from '../src/store.mjs';
import { tripPage } from '../src/sharepage.mjs';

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

test('a booked flight gives the trip its dates, and Day 3 stays the third day', async () => {
  await call('plan_new_trip', { ...rome, min_nights: 4, max_nights: 4 });
  const made = (await call('start_trip_without_flights', {})).structuredContent;
  const id = made.trip.id;
  await call('save_local_picks', { place: 'Rome', picks: [{ name: 'Roman Forum', kind: 'activity', why: 'The heart of ancient Rome', source_url: 'https://en.wikipedia.org/wiki/Roman_Forum', status: 'keep' }] });
  await call('plan_local_picks', { place: 'Rome', choices: [{ name: 'Roman Forum', date: addDays(made.trip.start, 2), slot: 'morning' }] });
  const out = addDays(START, 90), back = addDays(out, 4);
  const r = await call('add_booked_flight', { trip_id: id, out: { from: 'MUC', to: 'FCO', date: out, departs: '08:00', arrives: '09:30' }, back: { from: 'FCO', to: 'MUC', date: back, departs: '18:00', arrives: '19:30' } });
  assert.ok(!r.isError, r.content[0].text);
  assert.ok(!r.structuredContent.trip.undated, 'flights are dates');
  assert.equal(r.structuredContent.trip.start, out);
  assert.doesNotMatch(r.content[0].text, /no dates yet/);
  assert.equal(r.structuredContent.picks.Rome.find((x) => x.name === 'Roman Forum').date, addDays(out, 2));
});

test('several stops without dates: nothing is searched or said for the stand-in day', async () => {
  await call('plan_new_trip', { reset: true, country: 'Italy', adults: 2, min_nights: 6, max_nights: 6 });
  const made = (await call('start_trip_without_flights', {})).structuredContent;
  const id = made.trip.id;
  const r = await call('update_trip', { trip_id: id, stops: [{ place: 'Rome', nights: 3 }, { place: 'Naples', nights: 3 }] });
  assert.ok(!r.isError, r.content[0].text);
  assert.equal(r.structuredContent.trip.undated, true, 'changing the stops gives no dates');
  assert.doesNotMatch(r.content[0].text, /\d{4}-\d{2}-\d{2} to \d{4}/);
  const leg = r.structuredContent.legs.find((l) => l.mode !== 'flight');
  assert.ok(leg, 'Rome to Naples goes overland');
  const ft = await call('find_transport', { trip_id: id, leg_key: leg.key });
  assert.equal(ft.isError, true);
  assert.match(ft.content[0].text, /no dates yet/);
  // a ride chosen for a numbered day is not "from before the dates moved" once the dates come
  await call('save_transport_options', { trip_id: id, leg_key: leg.key, options: [{ mode: 'train', operator: 'Frecciarossa', depart: '09:00', arrive: '10:10' }] });
  const ch = await call('choose_transport', { trip_id: id, leg_key: leg.key, option: 0 });
  assert.ok(!ch.isError, ch.content[0].text);
  assert.doesNotMatch(ch.content[0].text, /\d{4}-\d{2}-\d{2}/);
  const start = addDays(START, 120);
  const d = await call('update_trip', { trip_id: id, start });
  assert.ok(!d.isError, d.content[0].text);
  const now = d.structuredContent.legs.find((l) => l.mode !== 'flight');
  assert.equal(now.date, addDays(start, 3));
  assert.ok(now.chosen, 'the ride moved with the days');
  assert.equal(now.stale, null);
  assert.doesNotMatch(d.content[0].text, /dates moved|saved for/i);
});

test('no reply names the day a trip without dates only stands on for now', async () => {
  await call('plan_new_trip', { reset: true, country: 'Thailand', adults: 2, min_nights: 6, max_nights: 6 });
  const id = (await call('start_trip_without_flights', {})).structuredContent.trip.id;
  const [fly, ferry] = (await call('update_trip', { trip_id: id, home_airport: 'FRA', stops: [{ place: 'Koh Samui', nights: 3 }, { place: 'Koh Phangan', nights: 3 }] })).structuredContent.legs;
  assert.deepEqual([fly.kind, ferry.mode], ['out', 'ferry']);
  const say = async (name, l, day, args) => {
    const r = await call(name, { trip_id: id, leg_key: l.key, ...args });
    assert.ok(!r.isError, r.content[0].text);
    assert.match(r.content[0].text, new RegExp(` on ${day}\\b`), name);
    assert.doesNotMatch(r.content[0].text, /\d{4}-\d{2}-\d{2}/, name);
    return r;
  };
  await say('choose_flight', fly, 'Day 1', { summary: 'Thai Airways TG 923, 14:45 FRA → 11:15 USM (+1)', price: 1200, currency: 'EUR' });
  await say('clear_flight', fly, 'Day 1');
  await say('save_transport_options', ferry, 'Day 4', { options: [{ mode: 'ferry', operator: 'Lomprayah', depart: '11:15', arrive: '11:45' }] });
  await say('mark_leg', ferry, 'Day 4', { booked: true });
  await say('choose_transport', ferry, 'Day 4', { option: 0 });
  // A night more in Koh Samui, and the same ferry kept; with dates, it is booked for its day there and on the shared page
  const [, later] = (await call('update_trip', { trip_id: id, stops: [{ place: 'Koh Samui', nights: 4 }, { place: 'Koh Phangan', nights: 3 }] })).structuredContent.legs;
  assert.match((await say('choose_transport', later, 'Day 5', { same_ride: true })).content[0].text, /now on Day 5 \(was Day 4\)/);
  const start = addDays(START, 40), book = `https://12go.asia/en/travel/koh-samui/koh-phangan?date=${addDays(start, 4)}&people=2`;
  assert.equal((await call('update_trip', { trip_id: id, start })).structuredContent.legs[1].chosen.link, book);
  assert.ok(tripPage(store.getTrip(store.LOCAL, id), {}, {}).includes(`href="${book.replace('&', '&amp;')}"`), 'the shared page');
});

test('a first day in the past is refused', async () => {
  await call('plan_new_trip', { ...rome, min_nights: 2, max_nights: 2 });
  const id = (await call('start_trip_without_flights', {})).structuredContent.trip.id;
  const r = await call('update_trip', { trip_id: id, start: '2020-01-01' });
  assert.equal(r.isError, true);
  assert.match(r.content[0].text, /passed/);
});

test('one traveller adding dates never moves another traveller\'s picks', async () => {
  await call('plan_new_trip', { ...rome, min_nights: 4, max_nights: 4 });
  const made = (await call('start_trip_without_flights', {})).structuredContent;
  const day2 = addDays(made.trip.start, 1);
  const pick = { name: 'Capitoline Museums', kind: 'activity', why: 'The oldest public museum', source_url: 'https://en.wikipedia.org/wiki/Capitoline_Museums', status: 'keep' };
  await call('save_local_picks', { place: 'Rome', picks: [pick] });
  await call('plan_local_picks', { place: 'Rome', choices: [{ name: pick.name, date: day2, slot: 'morning' }] });
  store.mergePicks('someone-else', 'Rome', [{ ...pick, date: day2, slot: 'morning' }]);
  const r = await call('update_trip', { trip_id: made.trip.id, start: addDays(START, 150) });
  assert.equal(r.structuredContent.picks.Rome.find((p) => p.name === pick.name).date, addDays(START, 151));
  assert.equal(store.getPicks('someone-else', 'Rome').find((p) => p.name === pick.name).date, day2);
});

test('a country with no dates and no length: must-sees with their nights in the first answer, and the length stays open', async () => {
  await call('plan_new_trip', { reset: true, country: 'Portugal', adults: 2, wishes: 'Must-see places in Portugal, how many days do I need?' });
  const r = await call('start_trip_without_flights', {});
  assert.ok(!r.isError, r.content[0].text);
  const v = r.structuredContent;
  assert.equal(v.trip.undated, true);
  assert.equal(v.trip.lengthOpen, true);
  assert.equal(v.trip.routed, false, 'short, but not settled: the must-sees come first');
  assert.match(r.content[0].text, /Must-see places in Portugal/);
  assert.match(r.content[0].text, /about two nights/);
  assert.match(r.content[0].text, /Day trips from Lisbon[^.]*Sintra/);
  assert.equal(v.trip.name, 'Portugal', 'no day count in the name while the length is open');
  // setting nights by hand gives the trip a length
  const n = await call('set_nights', { trip_id: v.trip.id, stop: 0, nights: 9 });
  assert.ok(!n.structuredContent.trip.lengthOpen);
  // with dates the length is the traveller's own again
  const d = await call('update_trip', { trip_id: v.trip.id, start: addDays(START, 40) });
  assert.ok(!d.structuredContent.trip.lengthOpen);
});

test('a sight listed before the town beside it is named for both: the Taj Mahal for Agra, no single fort', async () => {
  await call('plan_new_trip', { reset: true, country: 'India', adults: 2, wishes: 'What should I see?' });
  const r = await call('start_trip_without_flights', {});
  assert.ok(!r.isError, r.content[0].text);
  const said = r.content[0].text.split('Must-see places in India')[1] || '';
  assert.match(said, /Taj Mahal \(/);
  assert.match(said, /Jaipur \(/);
  assert.doesNotMatch(said, /; Agra \(|Amer Fort|Red Fort|Golden Temple \(/);
});

test('the places a first visit is about are the ones named: Machu Picchu and Cusco in Peru', async () => {
  await call('plan_new_trip', { reset: true, country: 'Peru', adults: 2 });
  const r = await call('start_trip_without_flights', {});
  const named = (r.content[0].text.split('to name in your answer:')[1] || '').split('Day trips')[0];
  assert.deepEqual(['Machu Picchu', 'Cusco', 'Sacred Valley', 'Arequipa'].filter((n) => !named.includes(`${n} (`)), [], named);
});

test('a length the traveller gave is kept: the trip is not open-ended', async () => {
  await call('plan_new_trip', { reset: true, country: 'Portugal', adults: 2, min_nights: 9, max_nights: 9 });
  const r = await call('start_trip_without_flights', {});
  assert.ok(!r.structuredContent.trip.lengthOpen);
  assert.equal(r.structuredContent.stops[0].nights, 9);
  assert.match(r.content[0].text, /The trip has 9 nights, as the traveller said/);
  assert.doesNotMatch(r.content[0].text, /about two nights/);
});

test('the place the trip starts in is never offered again, whatever its spelling', async () => {
  await call('plan_new_trip', { reset: true, country: 'Iceland', adults: 2 });
  const r = await call('start_trip_without_flights', {});
  assert.ok(!r.isError, r.content[0].text);
  const list = r.content[0].text.split('to name in your answer:')[1] || '';
  assert.doesNotMatch(list.split('Day trips')[0], /Reykjav[ií]k \(/);
});
