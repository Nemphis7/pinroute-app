// How the traveller travels, said once for the trip: getting there (fly, car, train or bus) and getting around (car or
// public transport). The first and last legs follow the one, the legs between the places they stay the other.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, connect } from './helpers.mjs';
import { legs, thereOf } from '../src/trips.mjs';

let srv, client;
before(async () => { srv = await startServer(); client = await connect(srv.url); });
after(async () => { await client.close(); srv.server.close(); });
const call = async (name, args = {}) => { const r = await client.callTool({ name, arguments: args }); assert.ok(!r.isError, r.content?.[0]?.text); return r; };
const S = (place, nights, airport, lat, lon) => ({ place, nights, ...(airport && { airport }), lat, lon });
const KOELN = [50.9375, 6.9603], PARIS = [48.8566, 2.3522], LISBON = [38.7223, -9.1393], PORTO = [41.1579, -8.6291];
const weekend = (extra = {}, home = 'CGN') => ({ name: 'Paris', start: '2027-12-30', adults: 2, stops: [S('Köln', 0, home, ...KOELN), S('Paris', 4, 'CDG', ...PARIS), S('Köln', 0, home, ...KOELN)], ...extra });
const portugal = (extra = {}) => ({ name: 'Portugal', start: '2027-05-01', adults: 2, home_airport: 'FRA', stops: [S('Lisbon', 3, 'LIS', ...LISBON), S('Porto', 3, 'OPO', ...PORTO)], ...extra });
const modes = (r) => r.structuredContent.legs.map((l) => `${l.fromName} ${l.mode}${l.selfDrive ? ' self' : ''} ${l.toName}`);

test('by car from home: both legs are drives from the first answer, and the trip says so', async () => {
  const r = await call('create_trip', weekend({ getting_there: 'car' }));
  assert.deepEqual(modes(r), ['Köln road self Paris', 'Paris road self Köln']);
  assert.equal(r.structuredContent.trip.there, 'car');
  assert.doesNotMatch(r.content[0].text, /how they get there/);
});

test('from the same home by train, by plane, and with nothing said: the way there follows, unsaid follows the map', async () => {
  assert.deepEqual(modes(await call('create_trip', weekend({ getting_there: 'train' }))), ['Köln train Paris', 'Paris train Köln']);
  assert.deepEqual(modes(await call('create_trip', weekend({ getting_there: 'fly' }))), ['Köln flight Paris', 'Paris flight Köln']);
  const r = await call('create_trip', weekend());
  assert.deepEqual(modes(r), ['Köln train Paris', 'Paris train Köln']);
  assert.equal(r.structuredContent.trip.there, null);
  assert.match(r.content[0].text, /how they get there/);
});

test('fly there, rent a car: flights out and home, drives in between', async () => {
  const r = await call('create_trip', portugal({ getting_there: 'fly', getting_around: 'car' }));
  assert.deepEqual(modes(r), ['Frankfurt am Main flight Lisbon', 'Lisbon road self Porto', 'Porto flight Frankfurt am Main']);
  // and back to trains: only the leg between changes
  const t = await call('update_trip', { trip_id: r.structuredContent.trip.id, getting_around: 'public' });
  assert.deepEqual(modes(t), ['Frankfurt am Main flight Lisbon', 'Lisbon train Porto', 'Porto flight Frankfurt am Main']);
});

test('a home airport on a trip by car or train gives ground legs from home, never a flight', async () => {
  const car = await call('create_trip', { name: 'Paris', start: '2027-12-30', adults: 2, home_airport: 'FRA', stops: [S('Paris', 4, 'CDG', ...PARIS)], getting_there: 'car' });
  assert.deepEqual(modes(car), ['Frankfurt am Main road self Paris', 'Paris road self Frankfurt am Main']);
  const id = car.structuredContent.trip.id;
  assert.deepEqual(modes(await call('update_trip', { trip_id: id, getting_there: 'train' })), ['Frankfurt am Main train Paris', 'Paris train Frankfurt am Main']);
  assert.deepEqual(modes(await call('update_trip', { trip_id: id, getting_there: 'none' })), ['Frankfurt am Main flight Paris', 'Paris flight Frankfurt am Main']);
});

test('the home town as first and last stop next to the home airport is no flight away: Köln without an airport code gets Düsseldorf', async () => {
  const r = await call('create_trip', { ...weekend({ home_airport: 'CGN' }), stops: [S('Köln', 0, null, ...KOELN), S('Paris', 4, 'CDG', ...PARIS), S('Köln', 0, null, ...KOELN)] });
  assert.ok(!r.structuredContent.legs.some((l) => l.mode === 'flight'), modes(r).join(', '));
  assert.doesNotMatch(r.content[0].text, /flight home/);
});

test('self_drive is the short form for a car both ways, and false takes it back', async () => {
  const id = (await call('create_trip', weekend())).structuredContent.trip.id;
  const on = await call('update_trip', { trip_id: id, self_drive: true });
  assert.deepEqual(modes(on), ['Köln road self Paris', 'Paris road self Köln']);
  assert.equal(on.structuredContent.trip.there, 'car', 'the trip card shows how they get there');
  const off = await call('update_trip', { trip_id: id, self_drive: false });
  assert.deepEqual(modes(off), ['Köln train Paris', 'Paris train Köln']);
});

test('a bare "booked" tick on the way there does not hold a train on a car trip; a ticket with a note or a price does', async () => {
  const r = await call('create_trip', weekend());
  const id = r.structuredContent.trip.id, [out, back] = r.structuredContent.legs;
  await call('mark_leg', { trip_id: id, leg_key: out.key, booked: true });
  await call('mark_leg', { trip_id: id, leg_key: back.key, booked: true, note: 'ICE 14' });
  assert.deepEqual(modes(await call('update_trip', { trip_id: id, self_drive: true })), ['Köln road self Paris', 'Paris train Köln']);
  // back to the train: the tick is still there
  const t = await call('update_trip', { trip_id: id, getting_there: 'train' });
  assert.deepEqual(modes(t), ['Köln train Paris', 'Paris train Köln']);
  assert.ok(t.structuredContent.legs.every((l) => l.booked));
});

test('a hop set on its own wins over the way there: a long train ride back to a flight, and to the ground again', async () => {
  const r = await call('create_trip', { name: 'Lisbon', start: '2027-05-01', adults: 2, getting_there: 'train', stops: [S('Köln', 0, 'CGN', ...KOELN), S('Lisbon', 5, 'LIS', ...LISBON), S('Köln', 0, 'CGN', ...KOELN)] });
  const id = r.structuredContent.trip.id, out = r.structuredContent.legs[0];
  assert.notEqual(out.mode, 'flight'); assert.ok(out.overland, 'can be flown again');
  const f = await call('save_transport_options', { trip_id: id, leg_key: out.key, overland: false });
  assert.equal(f.structuredContent.legs[0].mode, 'flight');
  assert.notEqual(f.structuredContent.legs[1].mode, 'flight', 'the way home as said');
  const g = await call('save_transport_options', { trip_id: id, leg_key: out.key, overland: true });
  assert.notEqual(g.structuredContent.legs[0].mode, 'flight');
});

test('wishes: saved with the trip in the traveller\'s words, changed, and cleared', async () => {
  const r = await call('create_trip', weekend({ wishes: '  New Year\'s Eve, nothing too crowded ' }));
  const id = r.structuredContent.trip.id;
  assert.equal(r.structuredContent.trip.wishes, 'New Year\'s Eve, nothing too crowded');
  assert.equal((await call('update_trip', { trip_id: id, wishes: 'small trendy places' })).structuredContent.trip.wishes, 'small trendy places');
  assert.equal((await call('update_trip', { trip_id: id, wishes: '' })).structuredContent.trip.wishes, null);
});

test('what is known about getting there: said, a fare or a home airport, or driven from home; a rental car after a flight still flies there', () => {
  const t = (x) => ({ start: '2027-05-01', stops: [{ place: 'Lisbon', nights: 3, iata: 'LIS', lat: LISBON[0], lon: LISBON[1] }], ...x });
  assert.equal(thereOf(t({ there: 'train' })), 'train');
  assert.equal(thereOf(t({ ticket: { to: 'LIS' } })), 'fly');
  assert.equal(thereOf(t({ selfDrive: true })), 'car');
  assert.equal(thereOf(t({ selfDrive: true, home: 'FRA' })), 'fly');
  assert.equal(thereOf(t({})), null);
  assert.equal(legs(t({ selfDrive: true, home: 'FRA' }))[0].mode, 'flight');
});
