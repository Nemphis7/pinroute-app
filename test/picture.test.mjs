// How the traveller pictures the trip: when a trip starts, its answer names what is still unsaid (how they get there
// and around, stay or roam, the pace, what they want to do, the price level for places to stay, an occasion), so the
// assistant asks only that, once. Once hotels come up,
// a stop with nothing saved about what the traveller wants from a place to stay is asked about first, place by place.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, connect, START, addDays, THAILAND_TRIP } from './helpers.mjs';
import { pictureNote, stillOpen } from '../src/app.mjs';
import { askPrefsLine } from '../src/hotels.mjs';

let srv, client;
before(async () => { srv = await startServer(); client = await connect(srv.url); });
after(async () => { await client.close(); srv.server.close(); });
const call = async (name, args = {}) => { const r = await client.callTool({ name, arguments: args }); assert.ok(!r.isError, r.content?.[0]?.text); return r; };

// A stored trip, as the start tools save it
const trip = (nights, extra = {}) => ({ start: '2027-05-01', stops: nights.map((n, i) => ({ place: `P${i}`, nights: n })), ...extra });
const GET = /how they get there \(fly, own or rental car, or train or bus\)/, AROUND = /how they get around between places \(own or rental car, or trains, buses and ferries/;
const STYLE = /stay in one place with day trips or travel around/, PACE = /the pace \(relaxed/, DO = /what they want to do there/, LEVEL = /their budget level for places to stay/, SPECIAL = /anything special about it, such as an occasion/;

test('a long trip without flights, with nothing said: everything is named, with the fields to save it in', () => {
  const note = pictureNote(trip([7]));
  for (const re of [GET, AROUND, STYLE, PACE, DO, LEVEL, SPECIAL]) assert.match(note, re);
  assert.match(note, /^ How the traveller pictures this trip, not saved yet: /);
  assert.match(note, /Save what they already said, in the chat or their wishes \(update_trip getting_there; update_trip getting_around: "car" makes the legs drives; update_trip style; update_trip pace; update_trip interests; set_hotel_prefs price, for the whole trip; update_trip wishes, in their words\)/);
  assert.match(note, /Ask about the rest in one short message with this answer, never again what they said/);
});

test('what the trip already knows is not asked again', () => {
  // by car: never asked how they travel
  const car = pictureNote(trip([7], { selfDrive: true }));
  assert.doesNotMatch(car, /how they get/);
  assert.doesNotMatch(car, /getting_there|getting_around/);
  assert.match(car, STYLE);
  // there said, around not: only the second is asked, with the flight between far places for who flies
  const flyThere = pictureNote(trip([3, 4], { there: 'fly' }));
  assert.doesNotMatch(flyThere, GET);
  assert.match(flyThere, /or trains, buses and ferries, a flight between far places\)/);
  assert.doesNotMatch(pictureNote(trip([3, 4], { there: 'train' })), /a flight between far places/);
  assert.doesNotMatch(pictureNote(trip([3, 4], { there: 'fly', around: 'car' })), AROUND);
  // one place with day trips: neither stay-or-roam nor the pace, and with flights not how they get around
  const base = pictureNote(trip([9], { style: 'base', ticket: { to: 'LIS' } }));
  for (const re of [STYLE, PACE, GET, AROUND]) assert.doesNotMatch(base, re);
  assert.match(base, DO);
  // how full the days are is not a question there, but it is saved when they say it
  const FULL = /If they say how full the days should be \("not too much", "as much as we can"\), save that too \(update_trip pace/;
  assert.match(base, FULL);
  for (const t of [trip([9], { style: 'base', pace: 'relaxed' }), trip([3, 3, 4])]) assert.doesNotMatch(pictureNote(t), FULL);
  // a route that already has several stops travels around: the pace is asked, stay-or-roam is not
  const moving = pictureNote(trip([3, 3, 4], { home: 'FRA' }));
  assert.doesNotMatch(moving, STYLE);
  assert.match(moving, AROUND);
  assert.match(moving, PACE);
  // interests from the draft or the chat
  assert.doesNotMatch(pictureNote(trip([7], { interests: ['Beaches'] })), DO);
  // a price level for the hotels or a budget for the trip, and their own words
  assert.doesNotMatch(pictureNote(trip([7], { hotelPrefs: { price: 'mid', wants: [] } })), LEVEL);
  assert.doesNotMatch(pictureNote(trip([7], { budget: 2000 })), LEVEL);
  assert.doesNotMatch(pictureNote(trip([7], { wishes: 'our honeymoon' })), SPECIAL);
  // everything said: nothing at all
  assert.equal(pictureNote(trip([7], { selfDrive: true, style: 'around', pace: 'relaxed', interests: ['Food'], hotelPrefs: { price: 'mid', wants: [] }, wishes: 'food markets' })), '');
});

test('a short trip is one place: no pace, stay-or-roam or getting around, and how they get there when no flight takes them', () => {
  const flown = pictureNote(trip([3], { ticket: { to: 'FCO' } }));
  for (const re of [STYLE, PACE, GET, AROUND]) assert.doesNotMatch(flown, re);
  assert.match(flown, DO);
  const fromHome = pictureNote(trip([0, 2, 0]));
  assert.match(fromHome, GET, 'a weekend from home: car or train');
  for (const re of [STYLE, PACE, AROUND]) assert.doesNotMatch(fromHome, re);
});

test('a trip started without flights says what is still unsaid, and leaves out the interests the draft gave', async () => {
  await call('save_new_trip_draft', { reset: true, country: 'France', free_from: addDays(START, 10), free_until: addDays(START, 20), min_nights: 8, max_nights: 9, interests: ['culture'] });
  const r = await call('start_trip_without_flights', {});
  const text = r.content[0].text;
  assert.match(text, /How the traveller pictures this trip, not saved yet: /);
  assert.match(text, GET);
  assert.match(text, STYLE);
  assert.match(text, PACE);
  assert.doesNotMatch(text, DO, 'the draft said culture');
  assert.match(text, /Don't ask for an airport\./, 'the start answer keeps what it said before');
});

test('a trip made with its stops is not asked stay-or-roam, and the note is said once, at the start', async () => {
  const r = await call('create_trip', THAILAND_TRIP);
  const text = r.content[0].text, id = r.structuredContent.trip.id;
  assert.doesNotMatch(text, STYLE);
  assert.match(text, AROUND);
  assert.match(text, PACE);
  assert.match(text, DO);
  const later = (await call('open_planner', { trip_id: id })).content[0].text;
  assert.doesNotMatch(later, /How the traveller pictures this trip/, 'not repeated on every answer');
  await client.callTool({ name: 'delete_trip', arguments: { trip_id: id } });
});

test('hotel_link: stops with nothing said about the hotel are asked about first, place by place', async () => {
  const id = (await call('create_trip', { name: 'Portugal', start: addDays(START, 30), adults: 2, home_airport: 'FRA',
    stops: [{ place: 'Lisbon', nights: 3, airport: 'LIS', lat: 38.72, lon: -9.14 }, { place: 'Lagos', nights: 4, airport: 'FAO', lat: 37.1, lon: -8.67 }, { place: 'Lisbon', nights: 0, airport: 'LIS', lat: 38.72, lon: -9.14 }] })).structuredContent.trip.id;
  let text = (await call('hotel_link', { trip_id: id })).content[0].text;
  assert.match(text, /Nothing is saved yet about what the traveller wants from a place to stay in Lisbon and Lagos\. Unless the chat already answers that or leaves it to you, ask first, in one short question, what they want from a hotel there/);
  assert.match(text, /place by place where the stops differ/);
  assert.match(text, /save the answer with set_hotel_prefs \(place for one stop only; with place and wants \[\] when they want nothing in particular there, which ends this question\), then suggest places to stay\./);
  // what matters saved for the beach stop only: the city is still asked about
  await call('set_hotel_prefs', { trip_id: id, place: 'Lagos', wants: ['pool'] });
  text = (await call('hotel_link', { trip_id: id })).content[0].text;
  assert.match(text, /from a place to stay in Lisbon\. /);
  assert.doesNotMatch(text, /place by place/, 'one place left: no need to say it');
  // for every stop: nothing to ask
  await call('set_hotel_prefs', { trip_id: id, price: 'mid' });
  text = (await call('hotel_link', { trip_id: id })).content[0].text;
  assert.doesNotMatch(text, /Nothing is saved yet/);
  // a single stop asked for: only that one
  await call('set_hotel_prefs', { trip_id: id, price: null, wants: [] });
  text = (await call('hotel_link', { trip_id: id, stop: 0 })).content[0].text;
  assert.match(text, /from a place to stay in Lisbon\. /);
  // "nothing in particular" for the city, saved as the place's own empty choices: the question ends there
  await call('set_hotel_prefs', { trip_id: id, place: 'Lisbon', price: null, wants: [] });
  text = (await call('hotel_link', { trip_id: id, stop: 0 })).content[0].text;
  assert.doesNotMatch(text, /Nothing is saved yet/);
  assert.doesNotMatch((await call('open_planner', { trip_id: id })).content[0].text, /from a place to stay in Lisbon/, 'nor in Still open');
  await client.callTool({ name: 'delete_trip', arguments: { trip_id: id } });
});

test('askPrefsLine leaves out hotels already chosen and places with their own choices', () => {
  assert.equal(askPrefsLine([{ place: 'A', chosen: { name: 'X' } }, { place: 'B', prefs: { price: 'mid', wants: [] } }, { place: 'C', ownPrefs: true, prefs: null }]), '');
  assert.match(askPrefsLine([{ place: 'A' }, { place: 'A' }]), /a place to stay in A\. /, 'a place visited twice is named once');
  assert.match(askPrefsLine(['A', 'B', 'C', 'D', 'E'].map((place) => ({ place }))), /to stay in A, B, C, D and the other stops\. /, 'a long route: four by name');
});

test('Still open: hotels with nothing said about them carry one line to ask first when hotels come up', () => {
  const v = (stays) => ({ trip: { start: '2027-03-01', end: '2027-03-08' }, stops: [], legs: [], stays });
  const st = (place, extra = {}) => ({ place, checkin: '2027-03-01', checkout: '2027-03-04', chosen: null, prefs: null, ownPrefs: false, ...extra });
  const line = stillOpen(v([st('Lisbon'), st('Lagos')]), '2027-01-01');
  assert.match(line, /Still open: hotel in Lisbon, hotel in Lagos \(most urgent first\)\. Nothing is saved yet about what they want from a place to stay in Lisbon and Lagos: when hotels come up, ask that first unless the chat already answers it or leaves it to you \(set_hotel_prefs; with place and wants \[\] for "nothing in particular" there\)\./);
  assert.match(stillOpen(v([st('Lisbon', { prefs: { price: 'mid', wants: [] } })]), '2027-01-01'), /hotel in Lisbon\.$/, 'something saved: no line');
  assert.match(stillOpen(v([st('A'), st('B'), st('C'), st('D'), st('E')]), '2027-01-01'), /to stay in A, B, C, D and the other stops:/);
});
