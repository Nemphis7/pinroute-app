// How the traveller travels, said once for the trip: getting there (fly, car, train or bus) and getting around (car or
// public transport). The first and last legs follow the one, the legs between the places they stay the other.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, connect, START } from './helpers.mjs';
import { legs, thereOf, setTravel } from '../src/trips.mjs';
import { groundLeg } from '../src/transport.mjs';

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

test('the home town as first and last stop is flown from the airport they gave, not from the town\'s biggest', async () => {
  const L = (airport) => ({ place: 'London', nights: 0, ...(airport && { airport }) }), rome = (nights) => ({ place: 'Rome', nights });
  const flown = (r) => r.structuredContent.legs.map((l) => `${l.from} ${l.to}`), from = (code) => [`${code} FCO`, `FCO ${code}`];
  const make = (home, end) => call('create_trip', { name: 'Rome', start: '2027-05-01', adults: 2, home_airport: home, stops: [L(end), rome(4), L(end)] });
  const r = await make('LGW'), id = r.structuredContent.trip.id, change = (args, trip = id) => call('update_trip', { trip_id: trip, ...args });
  assert.deepEqual(flown(r), from('LGW'));
  assert.doesNotMatch(r.content[0].text, /guessed[^.]*London/, 'the airport they gave is no guess');
  // the route sent again by its names, and another home airport, on its own or with the route: the flights follow
  assert.deepEqual(flown(await change({ stops: [L(), rome(3), L()] })), from('LGW'));
  assert.deepEqual(flown(await change({ home_airport: 'STN' })), from('STN'));
  assert.deepEqual(flown(await change({ home_airport: 'LTN', stops: [L(), rome(3), L()] })), from('LTN'));
  // an airport named for the town is the one, now and when the route comes again; so is one a flight is picked from
  const back = await call('create_trip', { name: 'Rome', start: '2027-05-01', adults: 2, home_airport: 'LGW', stops: [rome(4), L('STN')] });
  assert.deepEqual(flown(back), ['LGW FCO', 'FCO STN']);
  assert.deepEqual(flown(await change({ stops: [rome(3), L()] }, back.structuredContent.trip.id)), ['LGW FCO', 'FCO STN']);
  const named = await make('LGW', 'LHR'), picked = named.structuredContent.trip.id, [out] = named.structuredContent.legs;
  assert.deepEqual(flown(named), from('LHR'));
  await call('choose_flight', { trip_id: picked, leg_key: out.key, summary: 'BA 552, 10:00 LHR → 13:30 FCO', price: 120, currency: 'GBP' });
  const again = await change({ home_airport: 'STN', stops: [L(), rome(3), L()] }, picked);
  assert.deepEqual(flown(again), from('LHR'));
  assert.match(again.structuredContent.legs[0].chosen.summary, /BA 552/);
  // by train the rides saved for the way there go along
  const train = (await call('create_trip', { name: 'Paris', start: '2027-05-01', adults: 2, getting_there: 'train', stops: [L(), { place: 'Paris', nights: 4 }, L()] })).structuredContent;
  await call('save_transport_options', { trip_id: train.trip.id, leg_key: train.legs[0].key, options: [{ mode: 'train', operator: 'Eurostar', price: 90, currency: 'EUR' }] });
  const way = (await change({ home_airport: 'LGW' }, train.trip.id)).structuredContent.legs[0];
  assert.deepEqual([way.from, way.mode, way.rides?.map((x) => x.operator)], ['LGW', 'train', ['Eurostar']]);
  // nights there, or a town far from that airport: its own airport
  const stay = await call('create_trip', { name: 'Rome', start: '2027-05-01', adults: 2, home_airport: 'LGW', stops: [rome(4), { place: 'London', nights: 2 }] });
  assert.ok(flown(stay).includes('FCO LHR'), flown(stay).join(', '));
  const far = await call('create_trip', { name: 'Rome', start: '2027-05-01', adults: 2, home_airport: 'LGW', stops: [{ place: 'Manchester', nights: 0 }, rome(4)] });
  assert.ok(flown(far).includes('MAN FCO'), flown(far).join(', '));
});

test('only an airport named for the home town keeps it from the home airport: nights there for a while, or a fare from another airport, do not', async () => {
  const L = (nights = 0, airport) => ({ place: 'London', nights, ...(airport && { airport }) }), rome = { place: 'Rome', nights: 4 };
  const flown = (r) => r.structuredContent.legs.map((l) => `${l.from} ${l.to}`), from = (code) => [`${code} FCO`, `FCO ${code}`];
  const make = async (airport) => (await call('create_trip', { name: 'Rome', start: START, adults: 2, home_airport: 'LGW', stops: [L(0, airport), rome, L(0, airport)] })).structuredContent.trip.id;
  const route = (id, ...stops) => call('update_trip', { trip_id: id, stops });
  const id = await make();
  await route(id, L(2, 'LHR'), rome);
  assert.deepEqual(flown(await route(id, L(), rome, L())), from('LGW'));
  const named = await make('LHR');
  assert.deepEqual(flown(await route(named, L(), rome, L())), from('LHR'));
  // A route option saved before the home airport changed goes by the new one too
  const c = await make();
  await call('suggest_routes', { trip_id: c, options: [{ name: 'Rome', stops: [L(), rome, L()] }, { name: 'Naples', stops: [L(), { place: 'Naples', nights: 4 }, L()] }] });
  await call('update_trip', { trip_id: c, home_airport: 'STN' });
  assert.deepEqual(flown(await call('choose_route', { trip_id: c, option: 'B' })), ['STN NAP', 'NAP STN']);
  // The home airport becomes the fare's: the town goes with it, so there is no flight from one London airport to another
  for (const trip of [id, named]) {
    await call('update_trip', { trip_id: trip, home_airport: 'STN' });
    assert.deepEqual(flown(await route(trip, L(), rome, L())), from('STN'));
  }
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

test('getting around "none" takes the car back, and getting around by car alone still asks how they get there', async () => {
  const id = (await call('create_trip', portugal({ getting_there: 'fly', getting_around: 'car' }))).structuredContent.trip.id;
  const r = await call('update_trip', { trip_id: id, getting_around: 'none' });
  assert.equal(r.structuredContent.trip.around, null); assert.equal(r.structuredContent.trip.selfDrive, false);
  assert.deepEqual(modes(r), ['Frankfurt am Main flight Lisbon', 'Lisbon train Porto', 'Porto flight Frankfurt am Main']);
  const c = await call('create_trip', weekend({ getting_around: 'car' }));
  assert.deepEqual(modes(c), ['Köln train Paris', 'Paris train Köln']);
  assert.match(c.content[0].text, /how they get there/);
});

test('self_drive after "by train" is a car both ways; "none" for getting there clears it', async () => {
  const id = (await call('create_trip', weekend({ getting_there: 'train' }))).structuredContent.trip.id;
  const on = await call('update_trip', { trip_id: id, self_drive: true });
  assert.deepEqual(modes(on), ['Köln road self Paris', 'Paris road self Köln']);
  const off = await call('update_trip', { trip_id: id, getting_there: 'none' });
  assert.equal(off.structuredContent.trip.there, null);
  assert.deepEqual(modes(off), ['Köln train Paris', 'Paris train Köln']);
});

test('trips stored with self_drive alone drive both ways as before, and what is said later builds on that', () => {
  const stop = (place, nights, iata, [lat, lon]) => ({ place, nights, iata, lat, lon });
  const old = { start: '2027-12-30', selfDrive: true, stops: [stop('Köln', 0, 'CGN', KOELN), stop('Paris', 4, 'CDG', PARIS), stop('Köln', 0, 'CGN', KOELN)] };
  assert.ok(legs(old).every((l) => l.selfDrive));
  assert.ok(legs(setTravel(old, { around: 'public' })).every((l) => l.selfDrive), 'the way there stays a drive');
  assert.ok(legs(setTravel(old, { there: 'none' })).every((l) => !l.selfDrive));
  const rental = { start: '2027-05-01', home: 'FRA', selfDrive: true, stops: [stop('Lisbon', 3, 'LIS', LISBON), stop('Porto', 3, 'OPO', PORTO)] };
  assert.deepEqual(legs(rental).map((l) => l.mode), ['flight', 'road', 'flight']);
  assert.deepEqual(legs(setTravel(rental, { selfDrive: true })).map((l) => l.mode), ['flight', 'road', 'flight'], 'they still fly there');
});

test('a short flight across the water stays: Helsinki to Tallinn for three nights, with a fare or without', () => {
  const t = { start: '2027-05-01', home: 'HEL', stops: [{ place: 'Tallinn', nights: 3, iata: 'TLL', lat: 59.437, lon: 24.754, region: 'Estonia' }] };
  assert.deepEqual(legs(t).map((l) => l.kind), ['out', 'home']);
  assert.deepEqual(legs({ ...t, ticket: { to: 'TLL' } }).map((l) => l.kind), ['out', 'home']);
});

test('by car or train only where it can be done: Bangkok and New York stay flights, with a word on why', async () => {
  const far = (place, airport, lat, lon) => ({ name: place, start: '2027-05-01', adults: 2, home_airport: 'FRA', stops: [S(place, 5, airport, lat, lon)] });
  for (const by of ['car', 'train']) for (const x of [far('Bangkok', 'BKK', 13.75, 100.5), far('New York', 'JFK', 40.71, -74.01)]) {
    const r = await call('create_trip', { ...x, getting_there: by });
    assert.deepEqual(r.structuredContent.legs.map((l) => l.mode), ['flight', 'flight'], `${x.name} by ${by}`);
    assert.match(r.content[0].text, /stay flights: too far by (car|train or bus), or across the sea/);
  }
});

test('by car to an island: a flight until the traveller takes the ferry, and the answer says how', async () => {
  const isle = (place, airport, lat, lon) => ({ name: place, start: '2027-05-01', adults: 2, getting_there: 'car', stops: [S('Köln', 0, 'CGN', ...KOELN), { ...S(place, 7, airport, lat, lon), island: true }, S('Köln', 0, 'CGN', ...KOELN)] });
  const r = await call('create_trip', isle('Olbia', 'OLB', 40.92, 9.5)), id = r.structuredContent.trip.id;
  assert.deepEqual(r.structuredContent.legs.map((l) => l.mode), ['flight', 'flight']);
  assert.match(r.content[0].text, /If they take a ferry with the car, save_transport_options with overland true makes it one/);
  const f = await call('save_transport_options', { trip_id: id, leg_key: r.structuredContent.legs[0].key, overland: true });
  assert.deepEqual(f.structuredContent.legs.map((l) => l.mode), ['ferry', 'flight']);
});

test('a flight chosen for the way there stays until it is cleared, and the answer says so', async () => {
  const r = await call('create_trip', { name: 'Paris', start: '2027-12-30', adults: 2, home_airport: 'FRA', stops: [S('Paris', 4, 'CDG', ...PARIS)] });
  const id = r.structuredContent.trip.id, out = r.structuredContent.legs[0].key;
  await call('choose_flight', { trip_id: id, leg_key: out, summary: 'LH 1034, 09:00–10:15', price: 180, currency: 'EUR' });
  const c = await call('update_trip', { trip_id: id, getting_there: 'car' });
  assert.deepEqual(modes(c), ['Frankfurt am Main flight Paris', 'Paris road self Frankfurt am Main']);
  assert.match(c.content[0].text, /Frankfurt am Main → Paris stays a flight, as one is saved for it: clear it with clear_flight if they go by car/);
  await call('clear_flight', { trip_id: id, leg_key: out });
  assert.deepEqual(modes(await call('open_planner', { trip_id: id })), ['Frankfurt am Main road self Paris', 'Paris road self Frankfurt am Main']);
});

test('a train from the home airport town: both countries for the booking sites, and a booked flight turns it into a flight', async () => {
  const r = await call('create_trip', { name: 'Paris', start: '2027-12-30', adults: 2, home_airport: 'FRA', getting_there: 'train', stops: [S('Paris', 4, 'CDG', ...PARIS)] });
  const id = r.structuredContent.trip.id, [out, back] = r.structuredContent.legs.map((l) => l.key);
  const t = { start: '2027-12-30', home: 'FRA', there: 'train', stops: [{ place: 'Paris', nights: 4, iata: 'CDG', lat: PARIS[0], lon: PARIS[1], region: 'France' }] };
  assert.deepEqual([out, back].map((k) => { const l = groundLeg(t, k); return [l.country, l.toCountry]; }), [['Germany', 'France'], ['France', 'Germany']]);
  const f = await call('add_booked_flight', { trip_id: id, leg_key: out, out: { from: 'FRA', to: 'CDG', date: '2027-12-30', depart: '09:00', arrive: '10:15', airline: 'Lufthansa' } });
  assert.equal(f.structuredContent.legs[0].mode, 'flight'); assert.ok(f.structuredContent.legs[0].booked);
  assert.equal(f.structuredContent.trip.there, 'fly');
});

test('self_drive on create_trip and getting_there together: a trip by car from the first answer, and the more exact words win', async () => {
  const both = await call('create_trip', weekend({ self_drive: true }));
  assert.equal(both.structuredContent.trip.there, 'car'); assert.equal(both.structuredContent.trip.around, 'car');
  const mixed = await call('create_trip', weekend({ self_drive: true, getting_there: 'train' }));
  assert.deepEqual(modes(mixed), ['Köln train Paris', 'Paris train Köln']);
});
