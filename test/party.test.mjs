// Someone joins or drops out of a trip: every price saved on it is the total for everyone, and hotel rooms were chosen
// for that many, so the reply names what was picked or booked for the old party, for the assistant to check again. A price
// keeps the number it was found for, and a ride at a price per person follows the travellers.
// A child's age corrected, a trip with nothing picked yet, or a change of something else says nothing.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, connect, START, THAILAND_TRIP, addDays } from './helpers.mjs';
import { partyNote } from '../src/app.mjs';
import { headsOfFare } from '../ui/heads.js';

let srv, client;
before(async () => { srv = await startServer(); client = await connect(srv.url); });
after(async () => { await client.close(); srv.server.close(); });
const call = async (name, args) => { const r = await client.callTool({ name, arguments: args }); assert.ok(!r.isError, r.content?.[0]?.text); return r; };

// A trip view as tripView builds it: flights FRA → LIS and OPO → FRA, a train Lisbon → Porto, a hotel in each city
function view({ adults = 2, children = [], out = {}, train = {}, home = {}, stays = [{}, {}], outings = [] } = {}) {
  const leg = (key, mode, from, to, fromName, toName, o) => ({ key, mode, from, to, fromName, toName, chosen: o.chosen === undefined ? { summary: 'x', price: 300 } : o.chosen, booked: !!o.booked });
  return {
    trip: { adults, children },
    legs: [
      leg('out|FRA|LIS|2027-05-01', 'flight', 'FRA', 'LIS', 'Frankfurt', 'Lisbon', out),
      leg('leg|LIS|OPO|2027-05-04', 'train', null, null, 'Lisbon', 'Porto', { chosen: null, ...train }),
      leg('home|OPO|FRA|2027-05-07', 'flight', 'OPO', 'FRA', 'Porto', 'Frankfurt', home),
    ],
    stays: [
      { key: 'stay|Lisbon|2027-05-01|2027-05-04', place: 'Lisbon', chosen: stays[0] && { name: 'Casa Amora', price: 420, booked: false, ...stays[0] } },
      { key: 'stay|Porto|2027-05-04|2027-05-07', place: 'Porto', chosen: stays[1] && { name: 'Torel Avantgarde', price: 510, booked: false, ...stays[1] } },
    ],
    outings,
  };
}
const TWO = { adults: 2, children: [] };

test('a traveller more: the flights and hotels picked before are named, with what to do', () => {
  const note = partyNote(view({ adults: 3 }), TWO);
  assert.match(note, /^ The travellers changed from 2 adults to 3 adults\. Picked before the change, so their prices \(totals for everyone\) and hotel rooms may be for another number of travellers: the flight Frankfurt → Lisbon; the flight Porto → Frankfurt; Casa Amora in Lisbon; Torel Avantgarde in Porto\./);
  assert.match(note, /The cost so far adds them up as saved\. Tell the traveller in one line and offer to check them for everyone/);
  assert.doesNotMatch(note, /Booked before/);
});

test('booked ones say who to change them with, if they do not cover everyone now', () => {
  const v = view({ adults: 2, children: [6], out: { booked: true }, home: { booked: true }, stays: [{ booked: true }, null],
    outings: [{ key: 'Lisbon|tram', name: 'Tram 28 tour', place: 'Lisbon', booked: true }, { key: 'Porto|port', name: 'Port cellar visit', place: 'Porto', booked: false }] });
  const note = partyNote(v, TWO);
  assert.match(note, /^ The travellers changed from 2 adults to 2 adults and 1 child \(6\)\. Picked before the change, so their prices \(totals for everyone\) may be for another number of travellers: Port cellar visit in Porto\./);
  assert.match(note, / Booked before the change: the flight Frankfurt → Lisbon; the flight Porto → Frankfurt; Casa Amora in Lisbon; Tram 28 tour in Lisbon\. If a booking does not cover 2 adults and 1 child \(6\), the traveller has to change it with the airline, hotel or activity provider; Got a Plan does not do that\.$/);
  // Fewer travellers, or a child instead of an adult, read the same way
  assert.match(partyNote(view({ adults: 1, out: { booked: true } }), TWO), /from 2 adults to 1 adult\. .*Booked before the change: the flight Frankfurt → Lisbon\. If a booking does not cover 1 adult, the traveller has to change it with the airline;/);
  assert.match(partyNote(view({ adults: 1, children: [9], out: { booked: true } }), TWO), /from 2 adults to 1 adult and 1 child \(9\)\..*does not cover 1 adult and 1 child \(9\)/);
  // A tour left on old dates is movedNote's
  assert.doesNotMatch(partyNote(view({ adults: 3, outings: [{ key: 'Lisbon|tram', name: 'Tram 28 tour', place: 'Lisbon', moved: { to: '2027-05-02' } }] }), TWO), /Tram 28/);
});

test('a ride picked counts, a drive or walk only when booked, and a pick left on old dates is not named', () => {
  const ride = partyNote(view({ adults: 3, train: { chosen: { summary: 'CP Alfa Pendular', ride: 'train', price: 90 } } }), TWO);
  assert.match(ride, /the flight Frankfurt → Lisbon; the train Lisbon → Porto; the flight Porto → Frankfurt/);
  assert.doesNotMatch(partyNote(view({ adults: 3, train: { chosen: { summary: 'Drive', ride: 'drive' } } }), TWO), /Lisbon → Porto/);
  assert.match(partyNote(view({ adults: 3, train: { chosen: { summary: 'Drive', ride: 'drive' }, booked: true } }), TWO), /Booked before the change: the drive Lisbon → Porto\. If a booking does not cover 3 adults, the traveller has to change it with the transport company;/);
  // Nothing picked or booked (stale picks are tripView's `stale`, not `chosen`): nothing to say
  assert.equal(partyNote(view({ adults: 3, out: { chosen: null }, home: { chosen: null }, stays: [null, null] }), TWO), '');
});

test('as many as before but others: what was picked and booked for a child may not fit an adult', () => {
  const picks = { out: { chosen: { summary: 'x', price: 300, heads: 3 } }, stays: [{ booked: true, heads: 3 }, null], home: { chosen: null } };
  const note = partyNote(view({ adults: 3, ...picks }), { adults: 2, children: [4] });
  assert.match(note, /^ The travellers changed from 2 adults and 1 child \(4\) to 3 adults\. Picked before the change, so their prices \(totals for everyone\) may be for 2 adults and 1 child \(4\): the flight Frankfurt → Lisbon\./);
  assert.match(note, /Booked before the change: Casa Amora in Lisbon\. If a booking does not cover 3 adults/);
  // One picked when only two travelled says so
  assert.match(partyNote(view({ adults: 3, ...picks, stays: [{ booked: true, heads: 2 }, null] }), { adults: 2, children: [4] }), /the flight Frankfurt → Lisbon\..*Casa Amora in Lisbon \(for 2\)\./);
});

test('the same number of adults and children says nothing, also with a child\'s age corrected', () => {
  assert.equal(partyNote(view(), TWO), '');
  assert.equal(partyNote(view({ children: [7] }), { adults: 2, children: [6] }), '');
});

test('update_trip with another number of travellers names the picks, and the planner gets the same words', async () => {
  const trip = (await call('create_trip', { ...THAILAND_TRIP, name: 'Party test' })).structuredContent;
  const id = trip.trip.id, out = trip.legs.find((l) => l.kind === 'out'), bkk = trip.stays[0];
  await call('choose_flight', { trip_id: id, leg_key: out.key, summary: 'Thai Airways TG 921, 13:25 FRA → 06:10 BKK (+1)', price: 1240, currency: 'EUR' });
  await call('mark_leg', { trip_id: id, leg_key: out.key, booked: true });
  await call('choose_stay', { trip_id: id, stay_key: bkk.key, name: 'Riva Surya', price: 140, currency: 'EUR' });
  // Something else changed: no word on the travellers
  let r = await call('update_trip', { trip_id: id, name: 'Party test, renamed', adults: 2 });
  assert.doesNotMatch(r.content[0].text, /travellers changed/);
  assert.equal(r.structuredContent.party, undefined);
  r = await call('update_trip', { trip_id: id, adults: 2, children: [4] });
  assert.match(r.content[0].text, /The travellers changed from 2 adults to 2 adults and 1 child \(4\)\. Picked before the change, so their prices \(totals for everyone\) and hotel rooms may be for another number of travellers: Riva Surya in Bangkok \(for 2\)\..* Booked before the change: the flight Frankfurt am Main → Bangkok \(for 2\)\. If a booking does not cover 2 adults and 1 child \(4\), the traveller has to change it with the airline;/);
  assert.match(r.structuredContent.party, /^The travellers changed from 2 adults to 2 adults and 1 child \(4\)\./);
  assert.deepEqual([r.structuredContent.trip.adults, r.structuredContent.trip.children], [2, [4]]);
  // The child's age corrected: as many travellers as before
  r = await call('update_trip', { trip_id: id, children: [5] });
  assert.doesNotMatch(r.content[0].text, /travellers changed/);
  // Back to two: both are for two, so there is nothing to check
  r = await call('update_trip', { trip_id: id, children: [] });
  assert.doesNotMatch(r.content[0].text, /travellers changed|another number of travellers/);
  assert.equal(r.structuredContent.party, undefined);
});

test('dates and travellers changed in one call: picks left on the old dates are named once, as moved', async () => {
  const trip = (await call('create_trip', { ...THAILAND_TRIP, name: 'Party and dates' })).structuredContent;
  const id = trip.trip.id, out = trip.legs.find((l) => l.kind === 'out'), bkk = trip.stays[0], lak = trip.stays.find((s) => s.place === 'Khao Lak');
  await call('choose_flight', { trip_id: id, leg_key: out.key, summary: 'Thai Airways TG 921', price: 1240, currency: 'EUR' });
  await call('choose_stay', { trip_id: id, stay_key: bkk.key, name: 'Riva Surya', price: 140, currency: 'EUR' });
  await call('choose_stay', { trip_id: id, stay_key: lak.key, name: 'JW Marriott Khao Lak', price: 380, currency: 'EUR' });
  const r = await call('update_trip', { trip_id: id, start: addDays(trip.trip.start, 3), adults: 3 });
  const text = r.content[0].text;
  assert.match(text, /The dates moved, so these need a new pick: .*Riva Surya in Bangkok/);
  // Everything was on the old dates and needs a new pick anyway, so the travellers' note has nothing of its own to name
  assert.doesNotMatch(text, /travellers changed|Picked before the change/);
});

test('a price keeps the number of travellers it was found for; a ride at a price per person follows them', async () => {
  const trip = (await call('create_trip', { ...THAILAND_TRIP, name: 'Heads' })).structuredContent;
  const id = trip.trip.id, out = trip.legs.find((l) => l.kind === 'out').key, bkk = trip.stays[0].key, lak = trip.stays.find((s) => s.place === 'Khao Lak');
  const ferry = trip.legs.find((l) => l.mode === 'ferry').key, van = trip.legs.find((l) => l.mode === 'road' && l.kind !== 'home').key;
  const at = (r) => { const v = r.structuredContent, leg = (k) => v.legs.find((l) => l.key === k); return { v, out: leg(out), ferry: leg(ferry), van: leg(van), bkk: v.stays[0].chosen, lak: v.stays.find((s) => s.place === 'Khao Lak').chosen, act: v.outings[0] }; };
  await call('choose_flight', { trip_id: id, leg_key: out, summary: 'Thai Airways TG 921', price: 1240, currency: 'EUR' });
  await call('choose_stay', { trip_id: id, stay_key: bkk, name: 'Riva Surya', price: 140, currency: 'EUR' });
  await call('choose_stay', { trip_id: id, stay_key: lak.key, name: 'JW Marriott Khao Lak', price: 380, currency: 'EUR' });
  await call('save_activity', { trip_id: id, place: 'Khao Lak', name: 'Similan snorkel day', date: addDays(lak.checkin, 1), price: 190, currency: 'EUR' });
  await call('save_transport_options', { trip_id: id, leg_key: ferry, options: [{ mode: 'ferry', operator: 'Opal Marine', price: 24, currency: 'EUR' }] });
  await call('choose_transport', { trip_id: id, leg_key: ferry, option: 0 });
  await call('save_transport_options', { trip_id: id, leg_key: van, options: [{ mode: 'minivan', operator: 'Private van', price: 60, currency: 'EUR', per_person: false }] });
  let x = at(await call('choose_transport', { trip_id: id, leg_key: van, option: 0 }));
  assert.deepEqual([x.out.chosen, x.ferry.chosen, x.van.chosen, x.bkk, x.lak, x.act].map((c) => [c.price, c.heads]), [[1240, 2], [48, 2], [60, 2], [140, 2], [380, 2], [190, 2]]);
  assert.ok(x.v.budget.lines.every((l) => l.heads === undefined), 'all of them are for the two who travel');

  // One drops out: the ferry's price per person is known, so its total follows; everything else stays the price for two
  let r = await call('update_trip', { trip_id: id, adults: 1 });
  x = at(r);
  assert.deepEqual([x.out.chosen, x.ferry.chosen, x.van.chosen, x.bkk, x.lak, x.act].map((c) => [c.price, c.heads]), [[1240, 2], [24, 1], [60, 2], [140, 2], [380, 2], [190, 2]]);
  assert.deepEqual(x.v.budget.lines.filter((l) => l.heads).map((l) => l.key).sort(), [out, van, bkk, lak.key, x.act.key].sort());
  assert.match(r.content[0].text, /5 of these prices are for another number of travellers than 1\./);
  assert.match(r.structuredContent.party, /Riva Surya in Bangkok \(for 2\)/);
  assert.doesNotMatch(r.structuredContent.party, /the ferry/, 'its price is already right');

  // Marked booked it is still the price for two; looked up again, at the same price or another, it is for one
  x = at(await call('choose_stay', { trip_id: id, stay_key: bkk, name: 'Riva Surya', price: 140, currency: 'EUR', booked: true }));
  assert.deepEqual([x.bkk.booked, x.bkk.heads], [true, 2]);
  x = at(await call('choose_stay', { trip_id: id, stay_key: lak.key, name: 'JW Marriott Khao Lak', price: 380, currency: 'EUR' }));
  assert.equal(x.lak.heads, 1, 'asked again, and the room costs the same for one');
  x = at(await call('save_activity', { trip_id: id, place: 'Khao Lak', name: 'Similan snorkel day', booked: true }));
  assert.deepEqual([x.act.price, x.act.heads], [190, 2]);
  x = at(await call('save_activity', { trip_id: id, place: 'Khao Lak', name: 'Similan snorkel day', price: 95, currency: 'EUR' }));
  assert.deepEqual([x.act.price, x.act.heads], [95, 1]);
  x = at(await call('choose_flight', { trip_id: id, leg_key: out, summary: 'Thai Airways TG 921', price: 640, currency: 'EUR' }));
  assert.equal(x.out.chosen.heads, 1);
  // What was paid for a booked leg is for who travels when it is typed
  x = at(await call('mark_leg', { trip_id: id, leg_key: van, booked: true, price: 60, currency: 'EUR' }));
  assert.equal(x.van.paid.heads, 1);
  assert.deepEqual(x.v.budget.lines.filter((l) => l.heads).map((l) => l.key), [bkk]);

  // A booked ferry keeps what was booked when somebody joins again
  await call('mark_leg', { trip_id: id, leg_key: ferry, booked: true });
  x = at(await call('update_trip', { trip_id: id, adults: 2, children: [6] }));
  assert.deepEqual([x.ferry.chosen.price, x.ferry.chosen.heads], [24, 1]);
});

test('a confirmation number typed after somebody joined does not make the price one for all of them', async () => {
  const trip = (await call('create_trip', { ...THAILAND_TRIP, name: 'Number later' })).structuredContent;
  const id = trip.trip.id, out = trip.legs.find((l) => l.kind === 'out').key, bkk = trip.stays[0].key, room = { trip_id: id, stay_key: bkk, name: 'Riva Surya', price: 140, currency: 'EUR', booked: true };
  await call('choose_stay', room);
  await call('choose_flight', { trip_id: id, leg_key: out, summary: 'Thai Airways TG 921', price: 1240, currency: 'EUR' });
  await call('mark_leg', { trip_id: id, leg_key: out, booked: true, price: 1240, currency: 'EUR' });
  await call('save_activity', { trip_id: id, place: 'Khao Lak', name: 'Snorkel day', price: 190, currency: 'EUR', booked: true });
  await call('update_trip', { trip_id: id, adults: 3 });
  // The planner's form sends the price it shows along with the number
  await call('choose_stay', { ...room, note: 'Confirmation 4711' });
  await call('save_activity', { trip_id: id, place: 'Khao Lak', name: 'Snorkel day', price: 190, currency: 'EUR', confirmation: 'X9' });
  const now = (v) => [v.stays[0].chosen.heads, v.legs.find((l) => l.key === out).paid.heads, v.outings[0].heads];
  let v = (await call('mark_leg', { trip_id: id, leg_key: out, booked: true, price: 1240, currency: 'EUR', note: 'ABC123' })).structuredContent;
  assert.deepEqual(now(v), [2, 2, 2]);
  assert.equal(v.budget.lines.filter((l) => l.heads === 2).length, 3);
  assert.match((await call('choose_stay', { ...room, note: 'Confirmation 4711, breakfast' })).content[0].text, /That is still the price for 2: where the hotel confirmed it for 3, save it once more just as it is\./);
  await call('choose_stay', { ...room, note: 'Confirmation 4711' });
  // Saved once more as it stands, now for the three of them at the same price: the hotel had room for one more
  v = (await call('choose_stay', { ...room, note: 'Confirmation 4711' })).structuredContent;
  assert.deepEqual(now(v), [3, 2, 2]);
});

test('a hotel booked with no price is said to be missing from the cost, a card or a price is not', async () => {
  const trip = (await call('create_trip', { ...THAILAND_TRIP, name: 'No price' })).structuredContent, id = trip.trip.id, bkk = trip.stays[0].key;
  assert.match((await call('choose_stay', { trip_id: id, stay_key: bkk, name: 'Riva Surya', booked: true })).content[0].text, /, booked\. No price is saved with it, so it is missing from the cost: ask what they paid\. A place of their own \(friends, their flat\) has none: save it with source "Own place"\./);
  for (const x of [{ booked: true, price: 140, currency: 'EUR' }, {}, { booked: true, source: 'own place', note: 'Key with the neighbours' }]) assert.doesNotMatch((await call('choose_stay', { trip_id: id, stay_key: bkk, name: 'Riva Surya', ...x })).content[0].text, /missing from the cost/);
  // and every later answer says so too, until it has one or is marked as a place of their own
  const unpriced = async (x) => (await call('choose_stay', { trip_id: id, stay_key: bkk, name: 'Riva Surya', booked: true, ...x })).structuredContent.budget.unpriced;
  assert.deepEqual([await unpriced({}), await unpriced({ source: 'Own place' }), await unpriced({ source: 'Own place', note: 'Confirmation 4711' })], [1, 0, 1]);
  // When the trip moves, or leaves the town out, there is no hotel to call about a place of their own
  await unpriced({ source: 'Own place' });
  const moved = (await call('update_trip', { trip_id: id, start: addDays(trip.trip.start, 2) })).content[0].text;
  assert.match(moved, /need a new pick: Riva Surya in Bangkok \(saved for \S+ to \S+; their own place: if it is free on the new dates, choose_stay with booked true and source "Own place" keeps it\)\./);
  assert.doesNotMatch(moved, /marked booked|changed or cancelled with/);
  const without = (await call('update_trip', { trip_id: id, stops: THAILAND_TRIP.stops.slice(1) })).content[0].text;
  assert.match(without, /Picked for the old route, not booked, and no longer on it: Riva Surya in Bangkok\./);
  assert.doesNotMatch(without, /These were booked/);
});

test('a hotel picked from its card, or kept for new dates, is for as many as it was found for', async () => {
  const trip = (await call('create_trip', { ...THAILAND_TRIP, name: 'Cards' })).structuredContent;
  const id = trip.trip.id, stay = trip.stays.find((s) => s.place === 'Khao Lak');
  await call('save_stay_options', { trip_id: id, stay_key: stay.key, options: [{ name: 'Casa de La Flora', price: 410, currency: 'EUR' }] });
  await call('update_trip', { trip_id: id, adults: 3 });
  let v = (await call('choose_stay', { trip_id: id, stay_key: stay.key, name: 'Casa de La Flora', price: 410, currency: 'EUR' })).structuredContent;
  assert.equal(v.stays.find((s) => s.place === 'Khao Lak').chosen.heads, 2);
  v = (await call('update_trip', { trip_id: id, start: addDays(trip.trip.start, 2) })).structuredContent;
  const moved = v.stays.find((s) => s.place === 'Khao Lak');
  assert.equal(moved.stale.heads, 2);
  v = (await call('choose_stay', { trip_id: id, stay_key: moved.key, name: 'Casa de La Flora', price: 410, currency: 'EUR' })).structuredContent;
  assert.equal(v.stays.find((s) => s.place === 'Khao Lak').chosen.heads, 2);
});

test('a return fare priced for fewer than travel keeps its own number on both flights', async () => {
  await call('plan_new_trip', { country: 'Portugal', home_airports: ['FRA'], adults: 2, children: [6, 9], free_from: START, free_until: addDays(START, 19) });
  const saved = await call('save_flight_deals', { country: 'Portugal', deals: [{ from: 'FRA', to: 'LIS', depart: addDays(START, 2), return: addDays(START, 11), price: 400, currency: 'EUR', adults: 2, airline: 'TAP', stops: 0, source: 'kiwi' }] });
  const deal = saved.content[0].text.match(/deal id (\S+?)[;.)\s]/)?.[1];
  const v = (await call('start_trip_from_flight', { deal_id: deal })).structuredContent;
  assert.deepEqual(v.legs.filter((l) => l.chosen).map((l) => l.chosen.heads), [2, 2]);
  assert.deepEqual(v.budget.lines.filter((l) => l.heads).map((l) => [l.kind, l.heads]), [['flight', 2]], 'counted once, on the way out');
});

test('a fare counts seats: with a baby on a lap it is for everyone, as the planner asks for it', async () => {
  const family = { adults: 2, children: [4, 1] };
  assert.deepEqual([[2, 1], [2, 2], [3, 0], [2, 0], [1, 1]].map(([adults, children]) => headsOfFare(family, { adults, children })), [4, 4, 4, 2, 2]);
  assert.equal(headsOfFare({ adults: 2, children: [1] }, { adults: 2 }), 3, 'only a baby besides the two of them');
  assert.equal(headsOfFare(family, {}), 4, 'a fare that does not say');
  await call('plan_new_trip', { country: 'Portugal', home_airports: ['HAM'], ...family, free_from: START, free_until: addDays(START, 19) });
  const saved = await call('save_flight_deals', { country: 'Portugal', deals: [{ from: 'HAM', to: 'LIS', depart: addDays(START, 2), return: addDays(START, 11), price: 640, currency: 'EUR', adults: 2, children: 1, airline: 'TAP', stops: 0, source: 'kiwi' }] });
  const made = await call('start_trip_from_flight', { deal_id: saved.content[0].text.match(/deal id (\S+?)[;.)\s]/)?.[1] }), v = made.structuredContent;
  assert.deepEqual(v.legs.filter((l) => l.chosen).map((l) => l.chosen.heads), [4, 4]);
  assert.doesNotMatch(made.content[0].text, /check the price covers everyone/);
  assert.doesNotMatch((await call('open_planner', { trip_id: v.trip.id })).content[0].text, /another number of travellers/);
});

test('no longer booked, a ride at a price per person is for all who travel now', async () => {
  const trip = (await call('create_trip', { ...THAILAND_TRIP, name: 'Unbooked' })).structuredContent, id = trip.trip.id, ferry = trip.legs.find((l) => l.mode === 'ferry').key;
  const ride = (r) => { const c = r.structuredContent.legs.find((l) => l.key === ferry).chosen; return [c.price, c.heads]; };
  await call('save_transport_options', { trip_id: id, leg_key: ferry, options: [{ mode: 'ferry', operator: 'Opal Marine', price: 24, currency: 'EUR' }] });
  await call('choose_transport', { trip_id: id, leg_key: ferry, option: 0 });
  await call('mark_leg', { trip_id: id, leg_key: ferry, booked: true });
  assert.deepEqual(ride(await call('update_trip', { trip_id: id, adults: 3 })), [48, 2], 'booked for two');
  assert.deepEqual(ride(await call('mark_leg', { trip_id: id, leg_key: ferry, booked: false })), [72, 3]);
});

test('their own flights saved again to add the booking reference keep their price, and for how many it is', async () => {
  const start = START, end = addDays(start, 6), out = { from: 'FRA', to: 'OPO', date: start, departs: '08:00', arrives: '10:00', number: 'TP 1' }, back = { from: 'LIS', to: 'FRA', date: end, departs: '18:00', arrives: '22:00', number: 'TP 2' };
  const id = (await call('create_trip', { name: 'Porto', start, adults: 2, home_airport: 'FRA', stops: [{ place: 'Porto', airport: 'OPO', nights: 3 }, { place: 'Lisbon', airport: 'LIS', nights: 3 }] })).structuredContent.trip.id;
  const flights = (r) => r.structuredContent.legs.filter((l) => l.mode === 'flight').map((l) => [l.chosen.price, l.chosen.heads, l.booked, l.note ?? null]);
  assert.deepEqual(flights(await call('add_booked_flight', { trip_id: id, out, back, price: 400, currency: 'EUR' })), [[400, 2, true, null], [0, 2, true, null]]);
  await call('update_trip', { trip_id: id, adults: 3 });
  const again = await call('add_booked_flight', { trip_id: id, out, back, booking_ref: 'ABC123' }), note = 'Booking reference ABC123';
  assert.deepEqual(flights(again), [[400, 2, true, note], [0, 2, true, note]]);
  assert.match(again.content[0].text, /Cost so far: EUR 400, EUR 400 of it booked\. 1 of these prices is for another number of travellers than 3\./, 'a price for two is no share for each of three');
  // With a price typed it is what they pay now, all three of them
  assert.deepEqual(flights(await call('add_booked_flight', { trip_id: id, out, back, booking_ref: 'ABC123', price: 600, currency: 'EUR' })), [[600, 3, true, note], [0, 3, true, note]]);
});

test('their own flights, each with a price of its own: neither price is lost or taken for both', async () => {
  const start = START, end = addDays(start, 6), ref = { booking_ref: 'ABC123' }, eur = (price) => ({ price, currency: 'EUR' });
  const out = { from: 'FRA', to: 'OPO', date: start, departs: '08:00', arrives: '10:00', number: 'TP 1' }, back = { from: 'LIS', to: 'FRA', date: end, departs: '18:00', arrives: '22:00', number: 'TP 2' };
  const fresh = async (stops = [{ place: 'Porto', airport: 'OPO', nights: 3 }, { place: 'Lisbon', airport: 'LIS', nights: 3 }]) => (await call('create_trip', { name: 'Porto', start, adults: 2, home_airport: 'FRA', stops })).structuredContent;
  // What each flight cost, the whole, and how many picks are said to have no price
  const cost = ({ structuredContent: v }) => [...v.legs.filter((l) => l.mode === 'flight' && l.chosen).map((l) => (l.paid || l.chosen).price), v.budget.totals.map((t) => `${t.currency} ${t.total}`).join(' + '), v.budget.unpriced];
  let id = (await fresh()).trip.id;
  const add = (x) => call('add_booked_flight', { trip_id: id, ...x });
  await add({ out, ...eur(300) });
  assert.deepEqual(cost(await add({ back, ...eur(180) })), [300, 180, 'EUR 480', 0]);
  assert.deepEqual(cost(await add({ out, back, ...ref })), [300, 180, 'EUR 480', 0], 'the reference, for both');
  assert.deepEqual(cost(await add({ out: { ...out, departs: '08:20', arrives: '10:20' } })), [300, 180, 'EUR 480', 0], 'one of them, its times put right');
  assert.deepEqual((await call('open_planner', { trip_id: id })).structuredContent.legs.filter((l) => l.mode === 'flight').map((l) => l.note), ['Booking reference ABC123', 'Booking reference ABC123'], 'and the reference stays');
  // Another flight in its place cost something else: that is still to be told
  assert.deepEqual(cost(await add({ out: { ...out, number: 'LH 5', departs: '12:00', arrives: '14:00' }, back, replace: true })), [null, 180, 'EUR 180', 1]);
  // A price put right in the planner is the one that counts
  id = (await fresh()).trip.id;
  const key = (await add({ out, back, ...eur(400) })).structuredContent.legs.find((l) => l.kind === 'out').key;
  await call('mark_leg', { trip_id: id, leg_key: key, booked: true, ...eur(450) });
  assert.deepEqual(cost(await add({ out, back, ...ref })), [450, 0, 'EUR 450', 0]);
  assert.deepEqual(cost(await add({ out: { ...out, number: 'LH 5' }, back, replace: true })), [null, 0, '', 1], 'one return fare still, at a price nobody knows');
  // The way home booked first is a ticket of its own, until the way out comes with the same reference
  id = (await fresh()).trip.id;
  assert.deepEqual(cost(await add({ back, ...eur(180), ...ref })), [180, 'EUR 180', 0]);
  assert.deepEqual(cost(await add({ out, ...eur(300) })), [300, 180, 'EUR 480', 0]);
  id = (await fresh()).trip.id;
  await add({ back, ...eur(480), ...ref });
  assert.deepEqual(cost(await add({ out, ...eur(480), ...ref })), [480, 0, 'EUR 480', 0], 'one booking, one price');
  // A long flight told without the day it lands: put right, the trip starts a day later and nothing is lost
  id = (await call('create_trip', { name: 'Thailand', start, adults: 2, home_airport: 'FRA', stops: [{ place: 'Bangkok', airport: 'BKK', nights: 6 }] })).structuredContent.trip.id;
  const far = { from: 'FRA', to: 'BKK', date: start, departs: '21:10', arrives: '13:40', number: 'LH 772' };
  await add({ out: far, back: { from: 'BKK', to: 'FRA', date: end, departs: '23:40', number: 'LH 773' }, ...eur(1200), ...ref });
  const landed = await add({ out: { ...far, arrive_date: addDays(start, 1) } });
  assert.deepEqual([landed.structuredContent.trip.start, ...cost(landed), ...landed.structuredContent.legs.map((l) => l.note)], [addDays(start, 1), 1200, 0, 'EUR 1200', 0, 'Booking reference ABC123', 'Booking reference ABC123']);
  // The reference typed in the planner is the one told in the chat later, and a price told with the way home is the fare's
  id = (await fresh()).trip.id;
  const typed = (await add({ out, ...eur(400) })).structuredContent.legs.find((l) => l.kind === 'out').key;
  await call('mark_leg', { trip_id: id, leg_key: typed, booked: true, note: 'Confirmation ABC123' });
  assert.deepEqual(cost(await add({ back, ...eur(400), booking_ref: 'abc123' })), [400, 0, 'EUR 400', 0]);
  assert.deepEqual(cost(await add({ back, ...eur(450), ...ref })), [450, 0, 'EUR 450', 0]);
  // A flight between two stops keeps its price and its number of travellers the same way
  const thai = await fresh([{ place: 'Bangkok', airport: 'BKK', nights: 3 }, { place: 'Phuket', airport: 'HKT', nights: 3 }]), hop = thai.legs.find((l) => l.kind !== 'out' && l.kind !== 'home').key;
  id = thai.trip.id;
  const mid = { from: 'BKK', to: 'HKT', date: addDays(start, 3), departs: '08:00', arrives: '09:30', number: 'TG 1' };
  await add({ leg_key: hop, out: mid, ...eur(90), ...ref });
  const right = await add({ leg_key: hop, out: { ...mid, departs: '08:20', arrives: '09:50' }, replace: true });
  assert.deepEqual((({ chosen, note }) => [chosen.summary, chosen.price, chosen.heads, note])(right.structuredContent.legs.find((l) => l.key === hop)), ['Thai Airways TG 1, 08:20 BKK → 09:50 HKT', 90, 2, 'Booking reference ABC123']);
  assert.deepEqual(cost(await add({ leg_key: hop, out: { ...mid, number: 'PG 27' }, replace: true })), [null, '', 1]);
});
