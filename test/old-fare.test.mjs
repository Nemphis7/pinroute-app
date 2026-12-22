// A flight price saved some days ago and not booked: when the trip is opened, the assistant hears how old it is and
// offers to check it again before the traveller books (from the third day; the planner's own note starts on the
// second). The cheapest saved return beside open flights says its age too. Nothing is searched by itself.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, connect, START, addDays } from './helpers.mjs';
import { oldFareNote, stillOpen, OLD_FARE_DAYS } from '../src/app.mjs';

const NOW = Date.parse('2027-01-10T12:00:00Z'), ago = (d) => new Date(NOW - d * 864e5 - 60_000).toISOString();
const ticket = { from: 'FRA', to: 'BKK', back_from: 'BKK', depart: '2027-03-01', arrive: '2027-03-01', return: '2027-03-11', price: 980, currency: 'EUR', airline: 'Thai Airways', source: 'Kiwi.com' };
const out = { kind: 'out', mode: 'flight', from: 'FRA', to: 'BKK', fromName: 'Frankfurt', toName: 'Bangkok', date: '2027-03-01' };
const home = { kind: 'home', mode: 'flight', from: 'BKK', to: 'FRA', fromName: 'Bangkok', toName: 'Frankfurt', date: '2027-03-11' };
const hop = { kind: 'flight', mode: 'flight', key: 'leg|BKK|CNX|2027-03-05', from: 'BKK', to: 'CNX', fromName: 'Bangkok', toName: 'Chiang Mai', date: '2027-03-05' };
const outFare = (days, more = {}) => ({ summary: 'Thai Airways, 21:10 FRA → 13:40 BKK (+1)', price: 980, currency: 'EUR', source: 'Kiwi.com', part: 'out', at: ago(0), found: ago(days), ...more });
const homeFare = (days) => ({ summary: 'Thai Airways, 23:45 BKK → 06:20 FRA (+1)', price: 0, currency: 'EUR', source: 'Kiwi.com', part: 'return', at: ago(0), found: ago(days) });
const view = (legs, trip = {}) => ({ trip: { start: '2027-03-01', end: '2027-03-11', ticket, ...trip }, legs });
const returnTrip = (days, more = {}, trip = {}) => view([{ ...out, chosen: outFare(days), ...more }, { ...home, chosen: homeFare(days) }], trip);

test(`a return fare found ${OLD_FARE_DAYS} days ago or more is named once, with how to check it again`, () => {
  const line = oldFareNote(returnTrip(4), NOW);
  assert.equal(line, ' Price saved a while ago and not booked: the return flights FRA → BKK on 2027-03-01 and home from BKK on 2027-03-11 (€980 for everyone on Kiwi.com), found 4 days ago. Fares change: before the traveller books, offer once in the conversation to check it again; if they want that, search the same dates again, save today\'s fare with save_flight_deals and put the trip on it with set_trip_fare.');
  assert.match(oldFareNote(returnTrip(3), NOW), /found 3 days ago/);
  assert.equal(oldFareNote(returnTrip(2), NOW), '', 'two days: the planner says it on the ticket, the assistant not yet');
  assert.equal(oldFareNote(returnTrip(0), NOW), '');
});

test('nothing is said for a booked fare, one the traveller added, a trip without dates, a fare left on old dates or a flight already gone', () => {
  assert.equal(oldFareNote(returnTrip(5, { booked: true }), NOW), '', 'booked');
  assert.equal(oldFareNote(view([{ ...out, chosen: outFare(5, { own: true, part: undefined }) }, home]), NOW), '', 'the traveller\'s own booking');
  assert.equal(oldFareNote(returnTrip(5, {}, { undated: true }), NOW), '', 'no dates');
  assert.equal(oldFareNote(returnTrip(5, {}, { start: '2027-03-02' }), NOW), '', 'the trip left the fare\'s dates: its flights are among the changes to sort');
  assert.equal(oldFareNote(returnTrip(5), Date.parse('2027-03-12T08:00:00Z')), '', 'after the flights');
  assert.equal(oldFareNote(view([out, home]), NOW), '', 'nothing chosen');
});

test('a flight picked for one leg says when it was saved and to save today\'s price with choose_flight; rides are not flights', () => {
  const pick = { summary: 'Thai AirAsia FD 3433, 07:15 DMK → 08:25 CNX', price: 120, currency: 'EUR', source: 'Trip.com', at: ago(5) };
  assert.equal(oldFareNote(view([out, { ...hop, chosen: pick }, home]), NOW),
    ' Price saved a while ago and not booked: the flight Bangkok → Chiang Mai on 2027-03-05 (Thai AirAsia FD 3433, 07:15 DMK → 08:25 CNX, €120 for everyone on Trip.com), saved 5 days ago. Fares change: before the traveller books, offer once in the conversation to check it again; if they want that, search that flight again and save today\'s price with choose_flight (leg_key "leg|BKK|CNX|2027-03-05").');
  // Both at once: each named, and each with its own way to check
  const both = oldFareNote({ ...returnTrip(4), legs: [...returnTrip(4).legs, { ...hop, chosen: pick }] }, NOW);
  assert.match(both, /^ Prices saved a while ago and not booked: the return flights .*found 4 days ago; the flight Bangkok → Chiang Mai .*saved 5 days ago\. Fares change: before the traveller books, offer once in the conversation to check them again; if they want that, for the return flights, search the same dates again.*set_trip_fare; for the flight Bangkok → Chiang Mai, search that flight again.*choose_flight \(leg_key "leg\|BKK\|CNX\|2027-03-05"\)\.$/);
  assert.equal(oldFareNote(view([{ ...hop, mode: 'ferry', chosen: pick }]), NOW), '', 'a ferry keeps its price: only flights');
  assert.equal(oldFareNote(view([{ ...hop, chosen: { ...pick, price: null } }]), NOW), '', 'no price, nothing to check');
});

test('the cheapest saved return beside open flights says its age once it is old', () => {
  const v = { trip: { start: '2027-03-01', end: '2027-03-11' }, stops: [{ place: 'Bangkok', nights: 10 }], legs: [out, home], stays: [] };
  const deal = (at) => ({ id: 'b', from: 'FRA', to: 'BKK', depart: '2027-03-01', return: '2027-03-11', price: 980, currency: 'EUR', adults: 2, source: 'Kiwi.com', at });
  assert.match(stillOpen(v, '2027-01-10', [deal('2027-01-06T09:00:00.000Z')]), /€490 a person on Kiwi\.com, deal id b, found 4 days ago, so check it again before relying on it; set_trip_fare puts the trip on it/);
  assert.doesNotMatch(stillOpen(v, '2027-01-10', [deal('2027-01-08T09:00:00.000Z')]), /found \d+ days ago/, 'two days old');
  assert.doesNotMatch(stillOpen(v, '2027-01-10', [deal(undefined)]), /found/, 'a fare without its day');
});

// ---- through the server: a trip started from a saved fare, opened four days later
let srv, client;
const call = async (name, args) => { const r = await client.callTool({ name, arguments: args }); assert.ok(!r.isError, r.content?.[0]?.text); return r; };
before(async () => { srv = await startServer(); client = await connect(srv.url); });
after(async () => { await client?.close(); srv?.server.close(); });

test('opening a trip days after its fare was found tells the assistant to offer a fresh check, until it is booked', async (t) => {
  const OUT = addDays(START, 20), BACK = addDays(OUT, 10);
  await call('save_new_trip_draft', { reset: true, country: 'Thailand', free_from: OUT, free_until: BACK, min_nights: 9, max_nights: 11, home_airports: ['FRA'] });
  const saved = await call('save_flight_deals', { country: 'Thailand', deals: [{ from: 'FRA', to: 'BKK', depart: OUT, return: BACK, price: 1200, currency: 'EUR', adults: 2, airline: 'Thai Airways', source: 'Kiwi.com', link: 'https://www.kiwi.com/deep?x=1' }] });
  const trip = (await call('start_trip_from_flight', { deal_id: saved.structuredContent.deals[0].id })).structuredContent.trip;
  assert.doesNotMatch((await call('open_planner', { trip_id: trip.id })).content[0].text, /Price saved a while ago/, 'found today: nothing to say');
  // Four days on (only Date moves; the test's own mock is undone when it ends)
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() + 4 * 864e5 });
  const said = new RegExp(`Price saved a while ago and not booked: the return flights FRA → BKK on ${OUT} and home from BKK on ${BACK} \\(€1,200 for everyone on Kiwi\\.com\\), found 4 days ago\\. Fares change: before the traveller books, offer once in the conversation to check it again; if they want that, .*set_trip_fare\\.`);
  assert.match((await call('open_planner', { trip_id: trip.id })).content[0].text, said);
  // The start screen with this one trip goes straight to it, and says the same
  assert.match((await call('open_planner', {})).content[0].text, said);
  const outLeg = (await call('open_planner', { trip_id: trip.id })).structuredContent.legs.find((l) => l.kind === 'out');
  await call('mark_leg', { trip_id: trip.id, leg_key: outLeg.key, booked: true });
  assert.doesNotMatch((await call('open_planner', { trip_id: trip.id })).content[0].text, /Price saved a while ago/, 'booked: nothing to check');
});
