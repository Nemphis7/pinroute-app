// Someone joins or drops out of a trip: every price saved on it is the total for everyone, and hotel rooms were chosen
// for that many, so the reply names what was picked or booked for the old party, for the assistant to check again.
// A child's age corrected, a trip with nothing picked yet, or a change of something else says nothing.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, connect, THAILAND_TRIP, addDays } from './helpers.mjs';
import { partyNote } from '../src/app.mjs';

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
  assert.match(r.content[0].text, /The travellers changed from 2 adults to 2 adults and 1 child \(4\)\. Picked before the change, so their prices \(totals for everyone\) and hotel rooms may be for another number of travellers: Riva Surya in Bangkok\..* Booked before the change: the flight Frankfurt am Main → Bangkok\. If a booking does not cover 2 adults and 1 child \(4\), the traveller has to change it with the airline;/);
  assert.match(r.structuredContent.party, /^The travellers changed from 2 adults to 2 adults and 1 child \(4\)\./);
  assert.deepEqual([r.structuredContent.trip.adults, r.structuredContent.trip.children], [2, [4]]);
  // The child's age corrected: as many travellers as before
  r = await call('update_trip', { trip_id: id, children: [5] });
  assert.doesNotMatch(r.content[0].text, /travellers changed/);
  // Back to two: the note never claims which number the picks were made for, since they may come from before
  r = await call('update_trip', { trip_id: id, children: [] });
  assert.match(r.content[0].text, /The travellers changed from 2 adults and 1 child \(5\) to 2 adults\. Picked before the change, so their prices .* may be for another number of travellers: Riva Surya in Bangkok\./);
  assert.doesNotMatch(r.content[0].text, /Picked for|Booked for/);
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
