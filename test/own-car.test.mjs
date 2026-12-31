// Travelling in your own (or a rental) car: every leg the car can make is a drive, whatever Got a Plan would have picked
// for it (a train on Europe's rail network, a flight over land), while sea crossings and places no road reaches keep
// their ferry, flight or train; one leg can still be flown, and the planner offers to drive a train leg.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { build } from 'esbuild';
import { startServer, connect } from './helpers.mjs';
import { drivable, carFerry, hopMode, DRIVE_KM } from '../src/hop.mjs';
import { km, airport } from '../src/geo.mjs';
import { byLand, legs as legsOf, OPEN_BORDERS } from '../src/trips.mjs';
import { landWay, numberOf } from '../src/landway.mjs';
import { driveMinutes } from '../src/roads.mjs';
const Y = new Date().getUTCFullYear() + 1; // next year: always ahead of the server's clock

let chromium = null;
try { ({ chromium } = createRequire(import.meta.url)('playwright')); } catch { /* optional */ }
const skip = !chromium && 'Playwright not installed';

let srv, client, browser;
before(async () => {
  const hostJs = chromium ? (await build({ entryPoints: [new URL('./host/host.js', import.meta.url).pathname], bundle: true, format: 'iife', platform: 'browser', write: false })).outputFiles[0].text : '';
  srv = await startServer((app) => {
    app.get('/__host', (req, res) => res.type('html').send('<!doctype html><meta charset="utf-8"><body style="margin:0"><script src="/__host.js"></script>'));
    app.get('/__host.js', (req, res) => res.type('js').send(hostJs));
  });
  client = await connect(srv.url);
  if (chromium) browser = await chromium.launch();
});
after(async () => { await browser?.close(); await client?.close(); srv?.server.close(); });
const call = async (name, args) => { const r = await client.callTool({ name, arguments: args }); assert.ok(!r.isError, r.content?.[0]?.text); return r; };
const S = (place, nights, airport, lat, lon, island) => ({ place, nights, airport, lat, lon, ...(island && { island: true }) });
const KOELN = [50.94, 6.96], PARIS = [48.857, 2.352], HAMBURG = [53.55, 9.99], ROME = [41.9, 12.5];
const hop = (legs, from, to) => legs.find((l) => l.fromName === from && l.toName === to);

test('what a car can drive: trains and flights over land, not across the sea or to a town no road reaches', () => {
  const at = (lat, lon, iata = null, island = false) => ({ lat, lon, iata, island });
  const koeln = at(...KOELN, 'CGN'), paris = at(...PARIS, 'CDG'), hamburg = at(...HAMBURG, 'HAM'), rome = at(...ROME, 'FCO');
  const can = (a, b) => drivable(a, b, km(a, b), hopMode(a, b, km(a, b)), byLand);
  assert.equal(hopMode(koeln, paris, km(koeln, paris)), 'train');
  assert.ok(can(koeln, paris), 'a train leg on the mainland');
  assert.equal(hopMode(hamburg, rome, km(hamburg, rome)), 'flight');
  assert.ok(can(hamburg, rome), 'a flight over land within two days on the road');
  assert.ok(can(koeln, at(51.47, -0.45, 'LHR')), 'through the Channel Tunnel');
  for (const [a, b, why] of [
    [at(-33.87, 151.2, 'SYD'), at(-37.81, 144.96, 'MEL'), 'Sydney to Melbourne'],
    [at(34.05, -118.24, 'LAX'), at(36.17, -115.14, 'LAS'), 'Los Angeles to Las Vegas'],
    [at(13.75, 100.5, 'BKK'), at(18.79, 98.98, 'CNX'), 'Bangkok to Chiang Mai'],
  ]) assert.ok(can(a, b), why);
  assert.ok(!can(at(-33.87, 151.2, 'SYD'), at(-31.95, 115.86, 'PER')), `further than ${DRIVE_KM} km stays a flight`);
  for (const [a, b, why] of [
    [koeln, at(39.57, 2.65, 'PMI', true), 'Mallorca, an island'],
    [koeln, at(39.57, 2.65, 'PMI'), 'Mallorca, also when not marked as an island'],
    [at(21.31, -157.86, 'HNL'), at(20.89, -156.47, 'OGG'), 'Hawaii\'s islands'],
    [at(37.57, 126.98, 'ICN'), at(35.68, 139.69, 'HND'), 'Seoul to Tokyo'],
    [rome, at(37.98, 23.73, 'ATH'), 'Rome to Athens'],
    [at(43.3, 5.37, 'MRS'), at(36.81, 10.18, 'TUN'), 'Marseille to Tunis'],
    [rome, at(43.51, 16.44, 'SPU'), 'Rome to Split, across the Adriatic'],
    [at(40.42, -3.7, 'MAD'), at(31.63, -8.0, 'RAK'), 'Madrid to Marrakech'],
    [at(59.33, 18.07, 'ARN'), at(60.17, 24.94, 'HEL'), 'Stockholm to Helsinki'],
    [at(8.98, -79.52, 'PTY'), at(6.24, -75.58, 'MDE'), 'Panama to Medellín, no road through the Darién'],
    [at(25.76, -80.19, 'MIA'), at(25.05, -77.35, 'NAS'), 'Miami to Nassau'],
    [at(37.98, 23.73, 'ATH'), at(36.43, 28.22, 'RHO'), 'Athens to Rhodes, one country across the sea'],
    [at(35.68, 139.69, 'HND'), at(43.06, 141.35, 'CTS'), 'Tokyo to Sapporo: no road to Hokkaido'],
    [at(-13.52, -71.97, 'CUZ'), at(-13.155, -72.525), 'no road into Aguas Calientes'],
    [at(-12.05, -77.04, 'LIM'), at(-3.75, -73.25, 'IQT'), 'Lima to Iquitos: by air or river only'],
    [at(4.71, -74.07, 'BOG'), at(-4.2, -69.94, 'LET'), 'Bogotá to Leticia: by air or river only'],
    [at(37.94, 23.64, 'ATH'), at(36.4, 25.43, 'JTR', true), 'a ferry stays a ferry'],
  ]) assert.ok(!can(a, b), why);
});

test('a car crosses open borders and goes round a bay; not across the sea, a closed border or a long way round', () => {
  const at = (code) => { const a = airport(code); return { lat: a.lat, lon: a.lon, iata: a.code }; };
  const can = (x) => { const [a, b] = x.split('-').map(at), dist = km(a, b); return drivable(a, b, dist, hopMode(a, b, dist), byLand); };
  // Vienna and Munich to Croatia, Hamburg to Stockholm and Oslo over the bridges, Riga to Tallinn and Athens to Thessaloniki
  // round the water, New York to Montreal, Boston to Halifax, Singapore to Kuala Lumpur and Bangkok, Johannesburg to Maputo,
  // Dubai to Muscat, Santiago to Bariloche, Istanbul to Sofia, Orlando to Key West, Helsinki to Rovaniemi, Bangkok to Phuket,
  // Cork to Belfast
  for (const x of ['VIE-ZAD', 'MUC-SPU', 'BUD-DBV', 'HAM-ARN', 'HAM-OSL', 'RIX-TLL', 'ATH-SKG', 'JFK-YUL', 'BOS-YHZ', 'SIN-KUL', 'SIN-BKK', 'JNB-MPM', 'DXB-MCT', 'SCL-BRC', 'IST-SOF', 'MCO-EYW', 'HEL-RVN', 'BKK-HKT', 'ORK-BFS']) assert.ok(can(x), x);
  // Stockholm to Gdansk, Riga and Helsinki, Helsinki to Riga and Warsaw (round by Russia), Rome to Athens, Mexico City to Los
  // Cabos, Bangkok to Siem Reap, Delhi to Lahore, Tel Aviv to Aqaba, Madrid to Marrakech, Athens to Samos, Anchorage to
  // Juneau, Miami to Cancun
  for (const x of ['ARN-GDN', 'ARN-RIX', 'ARN-HEL', 'HEL-RIX', 'HEL-WAW', 'FCO-ATH', 'MEX-SJD', 'BKK-SAI', 'DEL-LHE', 'TLV-AQJ', 'MAD-RAK', 'ATH-SMI', 'ANC-JNU', 'MIA-CUN']) assert.ok(!can(x), x);
  assert.ok(!can('BOG-PTY'), 'no road through the Darien');
  assert.ok(landWay(at('HAM'), at('OSL'), ['Denmark', 'Sweden']) > 1.2 * km(at('HAM'), at('OSL')), 'round by Denmark and Sweden');
  assert.equal(landWay(at('HAM'), at('OSL')), null, 'only through the countries it is given');
  // Every country is found on the map by its name there; Gibraltar is too small for it
  assert.deepEqual([...new Set(OPEN_BORDERS.flatMap((l) => [...l]))].filter((n) => !numberOf(n)), ['Gibraltar']);
  // Riga to Bucharest is driven by Poland, which is longer than straight through Belarus and Ukraine
  assert.ok(can('RIX-OTP'));
  const [r, b] = [at('RIX'), at('OTP')], west = ['Lithuania', 'Poland', 'Czech Republic', 'Slovakia', 'Hungary'];
  assert.ok(landWay(r, b, west) > 1.03 * landWay(r, b, [...west, 'Belarus', 'Ukraine']));
});

test('a drive round the water takes the time of the way round', async () => {
  const drive = async (home, place, code) => (await call('create_trip', { name: place, start: '2027-06-01', adults: 2, home_airport: home, getting_there: 'car', stops: [S(place, 4, code, airport(code).lat, airport(code).lon)] })).structuredContent.legs;
  const near = (min, real, why) => assert.ok(Math.abs(min - real) <= real * 0.15, `${why}: ${min} minutes, on the road about ${real}`);
  // Drive times from Rome2Rio, December 2026
  for (const [home, place, code, real] of [['VIE', 'Split', 'SPU', 478], ['ATH', 'Thessaloniki', 'SKG', 333], ['RIX', 'Tallinn', 'TLL', 252], ['BOS', 'Halifax', 'YHZ', 694]]) {
    const legs = await drive(home, place, code);
    assert.equal(legs.length, 2);
    for (const l of legs) { assert.equal(l.mode, 'road', l.key); assert.ok(l.selfDrive); near(l.minutes, real, l.key); }
  }
});

test('a short drive is not made longer by the size of the map\'s cells', () => {
  const minutes = (a, b) => legsOf({ id: 'x', start: '2027-06-01', there: 'car', around: 'car', selfDrive: true, choices: {}, marks: {}, stops: [{ ...a, nights: 2 }, { ...b, nights: 2 }] })[0].minutes;
  const M = (place, region, lat, lon) => ({ place, region, lat, lon });
  // [from, to, minutes on the road by Rome2Rio]: along a bay and along the coast, where the cells of the map cut corners
  const drives = [
    [M('Kotor', 'Montenegro', 42.42, 18.77), M('Budva', 'Montenegro', 42.29, 18.84), 26],
    [M('Albufeira', 'Portugal', 37.09, -8.25), M('Faro', 'Portugal', 37.02, -7.93), 39],
    [M('Lagos', 'Portugal', 37.1, -8.67), M('Sagres', 'Portugal', 37.01, -8.94), 32],
  ];
  for (const [a, b, real] of drives) {
    const what = `${a.place} to ${b.place}`, got = minutes(a, b);
    assert.equal(got, driveMinutes(km(a, b), a, b), `${what}: no longer than on the straight line`);
    assert.ok(Math.abs(got - real) <= 15, `${what}: ${got} minutes, really about ${real}`);
  }
});

test('one leg from or to home can be moved to the ground and back: a ferry with the car, a drive Got a Plan would fly', async () => {
  const trip = async (home, place, code, more = {}) => (await call('create_trip', { name: place, start: '2027-06-01', adults: 2, home_airport: home, stops: [S(place, 5, code, airport(code).lat, airport(code).lon)], ...more }));
  const set = (id, leg, overland) => call('save_transport_options', { trip_id: id, leg_key: leg.key, overland });
  // Köln to Olbia by car: no road, so a flight; the traveller takes the ferry
  const o = await trip('CGN', 'Olbia', 'OLB', { getting_there: 'car' }), id = o.structuredContent.trip.id;
  assert.deepEqual(o.structuredContent.legs.map((l) => l.mode), ['flight', 'flight']);
  assert.match(o.content[0].text, /stay flights: too far by car, or across the sea\. If they take a ferry with the car, save_transport_options with overland true makes it one/);
  let l = (await set(id, o.structuredContent.legs[0], true)).structuredContent.legs;
  assert.deepEqual(l.map((x) => x.mode), ['ferry', 'flight']); assert.ok(l[0].withCar && l[0].overland);
  // It stays so when the route changes elsewhere, and goes back to a flight when asked
  l = (await call('update_trip', { trip_id: id, stops: [S('Olbia', 6, 'OLB', airport('OLB').lat, airport('OLB').lon)] })).structuredContent.legs;
  assert.deepEqual(l.map((x) => x.mode), ['ferry', 'flight']);
  l = (await set(id, l[0], false)).structuredContent.legs;
  assert.deepEqual(l.map((x) => [x.kind, x.mode]), [['out', 'flight'], ['home', 'flight']]);
  // Munich to Istanbul is just too far to be a drive of itself, and is one when they say so
  const m = await trip('MUC', 'Istanbul', 'IST', { getting_there: 'car' }), mid = m.structuredContent.trip.id;
  assert.equal(m.structuredContent.legs[0].mode, 'flight');
  const d = await set(mid, m.structuredContent.legs[0], true);
  assert.match(d.content[0].text, /Munich → Istanbul is now a drive in the traveller's own car/);
  assert.ok(d.structuredContent.legs[0].selfDrive);
  // A drive they would rather fly one way, and the answer says it was set
  const v = await trip('VIE', 'Split', 'SPU', { getting_there: 'car' }), vid = v.structuredContent.trip.id;
  l = (await set(vid, v.structuredContent.legs[1], false)).structuredContent.legs;
  assert.deepEqual(l.map((x) => [x.kind, x.mode]), [['ground', 'road'], ['home', 'flight']]);
  assert.match((await call('update_trip', { trip_id: vid, getting_there: 'car' })).content[0].text, /Split → Vienna stays a flight: set to fly before\./);
  assert.equal((await set(vid, l[1], true)).structuredContent.legs[1].mode, 'road');
});

test('a fare from and to home is not dropped by moving a leg to the ground, and an ocean is not driven', async () => {
  const refused = async (id, leg) => { const r = await client.callTool({ name: 'save_transport_options', arguments: { trip_id: id, leg_key: leg.key, overland: true } }); assert.ok(r.isError, r.content[0].text); return r.content[0].text; };
  const r = await call('create_trip', { name: 'Split', start: '2027-06-01', adults: 2, home_airport: 'VIE', stops: [S('Split', 5, 'SPU', airport('SPU').lat, airport('SPU').lon)] }), id = r.structuredContent.trip.id, [out, home] = r.structuredContent.legs;
  assert.ok(out.canGround);
  await call('mark_leg', { trip_id: id, leg_key: out.key, booked: true, note: 'OS 731' });
  assert.match(await refused(id, out), /marked booked: unmark it before changing how it is travelled/);
  await call('mark_leg', { trip_id: id, leg_key: out.key, booked: false });
  await call('add_booked_flight', { trip_id: id, out: { from: 'VIE', to: 'SPU', date: '2027-06-01', departs: '10:00', arrives: '11:05', number: 'OS 731' }, back: { from: 'SPU', to: 'VIE', date: '2027-06-06', departs: '12:00', arrives: '13:05', number: 'OS 732' }, price: 280, currency: 'EUR' });
  for (const leg of [out, home]) assert.match(await refused(id, leg), /made from a return fare, so its flights from and to home stay/);
  const far = await call('create_trip', { name: 'New York', start: '2027-06-01', adults: 2, home_airport: 'FRA', getting_there: 'car', stops: [S('New York', 5, 'JFK', 40.71, -74.01)] });
  assert.match(await refused(far.structuredContent.trip.id, far.structuredContent.legs[0]), /too far to go overland, so it stays a flight/);
  assert.doesNotMatch(far.content[0].text, /overland true/);
});

test('a flight chosen from or to home is never dropped by moving the leg: it has to be cleared first', async () => {
  const at = (n) => S('Split', n, 'SPU', airport('SPU').lat, airport('SPU').lon);
  const r = await call('create_trip', { name: 'Split', start: '2027-06-01', adults: 2, home_airport: 'VIE', stops: [at(5)] }), id = r.structuredContent.trip.id, [out, home] = r.structuredContent.legs;
  const set = (leg, overland) => client.callTool({ name: 'save_transport_options', arguments: { trip_id: id, leg_key: leg.key, overland } });
  await call('choose_flight', { trip_id: id, leg_key: home.key, summary: 'OS 732 12:00 to 13:05', price: 140, currency: 'EUR' });
  const no = await set(home, true);
  assert.ok(no.isError); assert.match(no.content[0].text, /A flight is saved or marked booked for Split → Vienna\. If they go another way, clear it first \(clear_flight/);
  // "Keep it a flight" keeps the flight chosen for it too
  const keep = await set(home, false);
  assert.match(keep.content[0].text, /Split → Vienna stays a flight\./);
  assert.equal(keep.structuredContent.legs[1].chosen?.price, 140);
  // Also once a night more has moved its date, and when they go by car after all: the other leg becomes the drive
  const moved = (await call('update_trip', { trip_id: id, stops: [at(6)], getting_there: 'car' })).structuredContent.legs;
  assert.deepEqual(moved.map((l) => l.mode), ['road', 'flight']);
  assert.ok((await set(moved[1], true)).isError);
  await call('clear_flight', { trip_id: id, leg_key: moved[1].key });
  assert.equal((await set(moved[1], true)).structuredContent.legs[1].mode, 'road');
  assert.equal(out.mode, 'flight');
});

test('a hop between two stops moved to the ground leaves the flight from home between the same airports alone', async () => {
  const at = (place, n, code) => S(place, n, code, airport(code).lat, airport(code).lon);
  // Home in Bangkok, and back through it in the middle: out and the second hop both run from BKK to KBV
  const r = await call('create_trip', { name: 'South and back', start: '2027-02-01', adults: 2, home_airport: 'BKK', stops: [at('Krabi', 3, 'KBV'), at('Bangkok', 2, 'BKK'), at('Ao Nang', 3, 'KBV')] }), id = r.structuredContent.trip.id;
  const [out, , hop] = r.structuredContent.legs;
  assert.deepEqual([out.key, hop.key], ['out|BKK|KBV|2027-02-01', 'leg|BKK|KBV|2027-02-06']);
  await call('choose_flight', { trip_id: id, leg_key: out.key, summary: 'FD 3151 08:00 to 09:20', price: 90, currency: 'EUR' });
  const move = async (key, overland) => (await call('save_transport_options', { trip_id: id, leg_key: key, overland })).structuredContent.legs;
  let l = await move(hop.key, true);
  assert.deepEqual(l.map((x) => x.mode === 'flight'), [true, true, false, true]);
  assert.equal(l[0].chosen?.price, 90);
  // And the other way round: the leg from home on the ground, the hop flown again
  await call('clear_flight', { trip_id: id, leg_key: out.key });
  await move(out.key, true); l = await move(l[2].key, false);
  assert.deepEqual(l.map((x) => x.mode === 'flight'), [false, true, true, true]);
  // Flying there after all takes back what was set for the legs from and to home
  l = (await call('update_trip', { trip_id: id, getting_there: 'fly' })).structuredContent.legs;
  assert.deepEqual(l.map((x) => x.mode === 'flight'), [true, true, true, true]);
});

test('a trip from home by car: the train to Paris becomes a drive, nothing open, and back to a train when not driving', async () => {
  const t = await call('create_trip', { name: 'New Year in Paris', start: '2027-12-30', adults: 2, stops: [S('Köln', 0, 'CGN', ...KOELN), S('Paris', 4, 'CDG', ...PARIS), S('Köln', 0, 'CGN', ...KOELN)] });
  const id = t.structuredContent.trip.id, out = hop(t.structuredContent.legs, 'Köln', 'Paris');
  assert.equal(out.mode, 'train');
  assert.ok(out.drivable, 'the planner can offer to drive it');
  const r = await call('update_trip', { trip_id: id, self_drive: true });
  for (const l of r.structuredContent.legs) {
    assert.equal(l.mode, 'road', l.key);
    assert.ok(l.selfDrive && l.minutes > 0, JSON.stringify(l));
    assert.ok(!l.drivable && !l.overland, 'a train leg driven has no "fly instead"');
  }
  assert.equal(r.structuredContent.budget.open.transfers, 0);
  assert.doesNotMatch(r.content[0].text, /train Köln → Paris/);
  const off = await call('update_trip', { trip_id: id, self_drive: false });
  assert.equal(hop(off.structuredContent.legs, 'Köln', 'Paris').mode, 'train');
});

test('a long hop over land is driven too, and can be flown again in one tap; a flight already chosen stays a flight', async () => {
  const t = await call('create_trip', { name: 'Rome by car', start: '2027-06-01', adults: 2, stops: [S('Hamburg', 0, 'HAM', ...HAMBURG), S('Rome', 5, 'FCO', ...ROME), S('Hamburg', 0, 'HAM', ...HAMBURG)] });
  const id = t.structuredContent.trip.id, there = hop(t.structuredContent.legs, 'Hamburg', 'Rome');
  assert.equal(there.mode, 'flight');
  await call('choose_flight', { trip_id: id, leg_key: hop(t.structuredContent.legs, 'Rome', 'Hamburg').key, summary: 'Lufthansa 18:00–20:15', price: 180, currency: 'EUR' });
  const r = await call('update_trip', { trip_id: id, self_drive: true });
  const drive = hop(r.structuredContent.legs, 'Hamburg', 'Rome');
  assert.equal(drive.mode, 'road'); assert.ok(drive.selfDrive && drive.overland);
  assert.equal(hop(r.structuredContent.legs, 'Rome', 'Hamburg').mode, 'flight', 'the flight home they chose');
  const fly = await call('save_transport_options', { trip_id: id, leg_key: drive.key, overland: false });
  assert.equal(hop(fly.structuredContent.legs, 'Hamburg', 'Rome').mode, 'flight');
  const again = await call('save_transport_options', { trip_id: id, leg_key: drive.key, overland: true });
  assert.match(again.content[0].text, /now a drive/);
  const back = hop(again.structuredContent.legs, 'Hamburg', 'Rome');
  assert.equal(back.mode, 'road'); assert.ok(back.selfDrive);
});

test('driving keeps the sea: a hop to Mallorca stays a flight', async () => {
  const t = await call('create_trip', { name: 'Mallorca', start: '2027-06-01', adults: 2, stops: [S('Köln', 0, 'CGN', ...KOELN), S('Palma', 5, 'PMI', 39.57, 2.65, true), S('Köln', 0, 'CGN', ...KOELN)] });
  const r = await call('update_trip', { trip_id: t.structuredContent.trip.id, self_drive: true });
  assert.ok(r.structuredContent.legs.every((l) => l.mode === 'flight' && !l.selfDrive));
});

test('a car crosses to Sicily by ferry, where the train would cross the sea; without a car it stays the train', async () => {
  const t = await call('create_trip', { name: 'Sicily', start: '2027-06-01', adults: 2, getting_there: 'car', getting_around: 'car', stops: [S('Rome', 0, 'FCO', ...ROME), S('Naples', 2, 'NAP', 40.85, 14.27), S('Palermo', 3, 'PMO', 38.12, 13.36), S('Catania', 2, 'CTA', 37.5, 15.09), S('Rome', 0, 'FCO', ...ROME)] });
  const id = t.structuredContent.trip.id, sea = hop(t.structuredContent.legs, 'Naples', 'Palermo');
  assert.equal(sea.mode, 'ferry'); assert.ok(sea.withCar && !sea.selfDrive && !sea.drivable);
  assert.equal(hop(t.structuredContent.legs, 'Catania', 'Rome').mode, 'ferry', 'the way home too');
  for (const [a, b] of [['Rome', 'Naples'], ['Palermo', 'Catania']]) { const l = hop(t.structuredContent.legs, a, b); assert.equal(l.mode, 'road', `${a} to ${b}`); assert.ok(l.selfDrive && !l.withCar); }
  const f = await call('find_transport', { trip_id: id, leg_key: sea.key });
  assert.match(f.content[0].text, /Ferryhopper/); assert.match(f.content[0].text, /ferries that take cars/);
  const legsAfter = async (name, args) => (await call(name, { trip_id: id, ...args })).structuredContent.legs, NP = (l) => hop(l, 'Naples', 'Palermo');
  // Booking the ferry, with a bare tick, with a note or after choosing one, keeps it that ferry; the way home the same
  let l = NP(await legsAfter('mark_leg', { leg_key: sea.key, booked: true }));
  assert.equal(l.mode, 'ferry', 'a bare tick'); assert.ok(l.booked && l.withCar);
  assert.equal(NP(await legsAfter('mark_leg', { leg_key: sea.key, booked: true, note: 'GNV 20:00' })).mode, 'ferry', 'with a note');
  const home = hop(t.structuredContent.legs, 'Catania', 'Rome');
  assert.equal(hop(await legsAfter('mark_leg', { leg_key: home.key, booked: true, price: 210, currency: 'EUR' }), 'Catania', 'Rome').mode, 'ferry', 'the way home, paid');
  l = NP(await legsAfter('update_trip', { self_drive: false }));
  assert.equal(l.mode, 'ferry', 'a booked ferry stays one without the car'); assert.ok(!l.withCar);
  await call('mark_leg', { trip_id: id, leg_key: sea.key, booked: false });
  const off = NP(await legsAfter('update_trip', {}));
  // A train booked while it was a train stays a train when driving starts
  await call('mark_leg', { trip_id: id, leg_key: off.key, booked: true, note: 'Intercity 723' });
  assert.equal(NP(await legsAfter('update_trip', { self_drive: true })).mode, 'train', 'a train ticket');
  await call('mark_leg', { trip_id: id, leg_key: off.key, booked: false });
  assert.equal(NP(await legsAfter('update_trip', {})).mode, 'ferry');
  // A train picked there, not booked, stays too
  await call('save_transport_options', { trip_id: id, leg_key: sea.key, options: [{ mode: 'ferry', operator: 'GNV' }, { mode: 'train', operator: 'Trenitalia' }] });
  assert.equal(NP(await legsAfter('choose_transport', { leg_key: sea.key, option: 1 })).mode, 'train', 'a train picked');
  await call('choose_transport', { trip_id: id, leg_key: sea.key, option: 0 });
  assert.equal(NP(await legsAfter('mark_leg', { leg_key: sea.key, booked: true })).mode, 'ferry', 'a ferry picked, then booked');
  // The dates move: the booked ferry holds the leg until something is said about the new date
  const later = NP(await legsAfter('update_trip', { start: '2027-06-03' }));
  assert.equal(later.mode, 'ferry'); assert.notEqual(later.key, sea.key);
  await call('save_transport_options', { trip_id: id, leg_key: later.key, options: [{ mode: 'train', operator: 'Trenitalia' }] });
  assert.equal(NP(await legsAfter('choose_transport', { leg_key: later.key, option: 0 })).mode, 'train', 'a train picked for the new date');
  assert.equal(NP(await legsAfter('mark_leg', { leg_key: later.key, booked: true })).mode, 'train', 'and booked');
  assert.equal(NP(await legsAfter('update_trip', { self_drive: false })).mode, 'train');
  assert.equal(off.mode, 'train'); assert.ok(!off.withCar);
  assert.doesNotMatch((await call('find_transport', { trip_id: id, leg_key: later.key })).content[0].text, /take cars/);
});

test('which train legs a car makes by ferry: across the sea only, not over bridges or through the Channel Tunnel', () => {
  const at = (lat, lon) => ({ lat, lon });
  const by = (a, b) => carFerry(a, b, hopMode(a, b, km(a, b)));
  assert.ok(by(at(40.85, 14.27), at(38.12, 13.36)), 'Naples to Palermo');
  assert.ok(by(at(40.82, 140.75), at(41.77, 140.73)), 'Aomori to Hakodate');
  for (const [a, b, why] of [[at(51.51, -0.13), at(48.86, 2.35), 'London to Paris'], [at(55.68, 12.57), at(55.6, 13.0), 'Copenhagen to Malmö'],
    [at(34.69, 135.5), at(33.84, 132.77), 'Osaka to Matsuyama'], [at(38.12, 13.36), at(37.5, 15.09), 'Palermo to Catania'], [at(...KOELN), at(...PARIS), 'Köln to Paris']]) assert.ok(!by(a, b), why);
});

test('the planner: a train leg offers "I\'ll drive myself", which makes it a drive with nothing to book', { skip }, async () => {
  const id = (await call('create_trip', { name: 'Paris by car', start: '2027-12-30', adults: 2, stops: [S('Köln', 0, 'CGN', ...KOELN), S('Paris', 4, 'CDG', ...PARIS), S('Köln', 0, 'CGN', ...KOELN)] })).structuredContent.trip.id;
  const page = await browser.newPage({ viewport: { width: 1100, height: 800 } });
  await page.goto(`${srv.base}/__host`);
  await page.evaluate(([u, tid]) => window.startHost(u, { trip_id: tid }, 'light', { inline: [1100, 800], full: [1100, 800] }), [srv.url, id]);
  const f = page.frameLocator('#planner');
  await f.getByRole('button', { name: 'Open planner' }).click();
  await f.locator('#app[data-layout="app"]').waitFor();
  await f.locator('.row.leg[data-leg^="leg|CGN|CDG"]').click();
  await f.getByRole('button', { name: 'I\'ll drive myself' }).click();
  await f.getByText(/^You drive this one: /).waitFor();   // saved: asked before that, the server still has the train
  const drive = hop((await call('open_planner', { trip_id: id })).structuredContent.legs, 'Köln', 'Paris');
  assert.ok(drive.selfDrive && Math.abs(drive.minutes - 300) <= 20, `Köln to Paris in ${drive.minutes} minutes`);
  await f.getByText(new RegExp(`You drive this one: about ${Math.floor(drive.minutes / 60)} h${drive.minutes % 60 ? ` ${String(drive.minutes % 60).padStart(2, '0')}` : ''} on the road`)).waitFor();
  assert.equal(await f.getByRole('button', { name: /Find trains|Mark booked/ }).count(), 0);
  await page.close();
});

test('from and back to a home airport by car, Sicily is a ferry away; the planner asks for a ferry that takes the car', { skip }, async () => {
  const t = await call('create_trip', { name: 'Palermo by car', start: '2027-06-01', adults: 2, home_airport: 'NAP', getting_there: 'car', getting_around: 'car', stops: [S('Palermo', 3, 'PMO', 38.12, 13.36)] });
  assert.equal(t.structuredContent.legs.length, 2);
  for (const l of t.structuredContent.legs) { assert.equal(l.mode, 'ferry', l.key); assert.ok(l.withCar); }
  const page = await browser.newPage({ viewport: { width: 1100, height: 800 } });
  await page.goto(`${srv.base}/__host`);
  await page.evaluate(([u, tid]) => window.startHost(u, { trip_id: tid }, 'light', { inline: [1100, 800], full: [1100, 800] }), [srv.url, t.structuredContent.trip.id]);
  const f = page.frameLocator('#planner');
  await f.getByRole('button', { name: 'Open planner' }).click();
  await f.locator('#app[data-layout="app"]').waitFor();
  await f.locator('.row.leg[data-leg^="leg|NAP|PMO"]').click();
  await f.getByRole('button', { name: 'Find ferries' }).click();
  await page.waitForFunction(() => /look for ferries that take it, with the price including the car/.test(window.__messages.at(-1)?.content[0].text || ''));
  await page.close();
});

test('the planner: the ride from a far airport takes as long as the server says', { skip }, async () => {
  const { trip: { id }, legs: [out] } = (await call('create_trip', { name: 'Paracas', start: '2027-06-01', adults: 2, home_airport: 'MAD', stops: [S('Paracas', 3, 'LIM', -13.83, -76.25)] })).structuredContent;
  const { minutes } = out.access.find((x) => x.side === 'to');
  assert.ok(minutes >= 180, `a long ride, the server says: ${minutes} minutes`);
  const page = await browser.newPage({ viewport: { width: 1100, height: 800 } });
  await page.goto(`${srv.base}/__host`);
  await page.evaluate(([u, tid]) => window.startHost(u, { trip_id: tid }, 'light', { inline: [1100, 800], full: [1100, 800] }), [srv.url, id]);
  const f = page.frameLocator('#planner');
  await f.getByRole('button', { name: 'Open planner' }).click();
  await f.locator('#app[data-layout="app"]').waitFor();
  await f.locator('.row.leg[data-leg^="out|"]').click();
  await f.getByText(new RegExp(`it is the road on to Paracas, \\d+ km, about ${Math.round(minutes / 30) / 2} h\\.`)).waitFor();
  await page.close();
});

test('choices and bookings hold: a chosen flight stays a flight when the dates move, a booked train stays a train, a booked drive stays a drive', async () => {
  const t = await call('create_trip', { name: 'Rome again', start: '2027-06-01', adults: 2, stops: [S('Hamburg', 0, 'HAM', ...HAMBURG), S('Rome', 5, 'FCO', ...ROME), S('Hamburg', 0, 'HAM', ...HAMBURG)] });
  const id = t.structuredContent.trip.id;
  await call('choose_flight', { trip_id: id, leg_key: hop(t.structuredContent.legs, 'Rome', 'Hamburg').key, summary: 'Lufthansa 18:00–20:15', price: 180, currency: 'EUR' });
  await call('update_trip', { trip_id: id, self_drive: true });
  const moved = await call('update_trip', { trip_id: id, stops: [S('Hamburg', 0, 'HAM', ...HAMBURG), S('Rome', 6, 'FCO', ...ROME), S('Hamburg', 0, 'HAM', ...HAMBURG)] });
  const home = hop(moved.structuredContent.legs, 'Rome', 'Hamburg');
  assert.equal(home.mode, 'flight', 'the flight chosen for the old date is still a flight to move');
  assert.ok(home.stale && !home.selfDrive);
  const drive = hop(moved.structuredContent.legs, 'Hamburg', 'Rome');
  const marked = await call('mark_leg', { trip_id: id, leg_key: drive.key, booked: true, note: 'car hire picked up' });
  assert.equal(hop(marked.structuredContent.legs, 'Hamburg', 'Rome').mode, 'road', 'a drive marked booked stays a drive');

  const p = await call('create_trip', { name: 'Paris, booked train', start: '2027-12-30', adults: 2, stops: [S('Köln', 0, 'CGN', ...KOELN), S('Paris', 4, 'CDG', ...PARIS), S('Köln', 0, 'CGN', ...KOELN)] });
  const pid = p.structuredContent.trip.id;
  await call('mark_leg', { trip_id: pid, leg_key: hop(p.structuredContent.legs, 'Köln', 'Paris').key, booked: true, note: 'ICE 14' });
  const r = await call('update_trip', { trip_id: pid, self_drive: true });
  assert.equal(hop(r.structuredContent.legs, 'Köln', 'Paris').mode, 'train', 'the booked train');
  assert.equal(hop(r.structuredContent.legs, 'Paris', 'Köln').mode, 'road', 'the way back is driven');
});

test('a hop put back to a flight stays one when driving starts later; a hop Got a Plan would not fly cannot be made a flight', async () => {
  const t = await call('create_trip', { name: 'Fly to Rome', start: '2027-06-01', adults: 2, stops: [S('Hamburg', 0, 'HAM', ...HAMBURG), S('Rome', 5, 'FCO', ...ROME), S('Hamburg', 0, 'HAM', ...HAMBURG)] });
  const id = t.structuredContent.trip.id, there = hop(t.structuredContent.legs, 'Hamburg', 'Rome');
  await call('save_transport_options', { trip_id: id, leg_key: there.key, overland: true });
  await call('save_transport_options', { trip_id: id, leg_key: there.key, overland: false });
  const r = await call('update_trip', { trip_id: id, self_drive: true });
  assert.equal(hop(r.structuredContent.legs, 'Hamburg', 'Rome').mode, 'flight');
  assert.equal(hop(r.structuredContent.legs, 'Rome', 'Hamburg').mode, 'road');
  const p = await call('create_trip', { name: 'Paris by train', start: '2027-12-30', adults: 2, stops: [S('Köln', 0, 'CGN', ...KOELN), S('Paris', 4, 'CDG', ...PARIS), S('Köln', 0, 'CGN', ...KOELN)] });
  const no = await client.callTool({ name: 'save_transport_options', arguments: { trip_id: p.structuredContent.trip.id, leg_key: hop(p.structuredContent.legs, 'Köln', 'Paris').key, overland: false } });
  assert.ok(no.isError);
  assert.match(no.content[0].text, /not a hop Got a Plan would fly/);
});

test('not driving after all: a drive marked booked leaves no booking on the flight; an overland train leg can be put back', async () => {
  const t = await call('create_trip', { name: 'Rome, car hire', start: '2027-06-01', adults: 2, stops: [S('Hamburg', 0, 'HAM', ...HAMBURG), S('Rome', 5, 'FCO', ...ROME), S('Hamburg', 0, 'HAM', ...HAMBURG)] });
  const id = t.structuredContent.trip.id;
  const d = await call('update_trip', { trip_id: id, self_drive: true });
  await call('mark_leg', { trip_id: id, leg_key: hop(d.structuredContent.legs, 'Hamburg', 'Rome').key, booked: true, note: 'car hire', price: 300, currency: 'EUR' });
  const off = await call('update_trip', { trip_id: id, self_drive: false });
  const there = hop(off.structuredContent.legs, 'Hamburg', 'Rome');
  assert.equal(there.mode, 'flight'); assert.ok(!there.booked, 'no flight was booked');
  await call('update_trip', { trip_id: id, start: '2027-06-02' });

  const p = await call('create_trip', { name: 'Paris overland', start: '2027-12-30', adults: 2, stops: [S('Köln', 0, 'CGN', ...KOELN), S('Paris', 4, 'CDG', ...PARIS), S('Köln', 0, 'CGN', ...KOELN)] });
  const pid = p.structuredContent.trip.id, key = hop(p.structuredContent.legs, 'Köln', 'Paris').key;
  const o = await call('save_transport_options', { trip_id: pid, leg_key: key, overland: true });
  assert.ok(hop(o.structuredContent.legs, 'Köln', 'Paris').overland);
  const b = await call('save_transport_options', { trip_id: pid, leg_key: key, overland: false });
  const leg = hop(b.structuredContent.legs, 'Köln', 'Paris');
  assert.equal(leg.mode, 'train'); assert.ok(!leg.overland);
});

test('stops sharing an airport: a ferry marked booked holds only its own leg, the drive beside it stays a drive', async () => {
  const t = await call('create_trip', { name: 'Krabi by car', start: '2027-02-10', adults: 2, stops: [S('Krabi Town', 1, 'KBV', 8.06, 98.92), S('Ao Nang', 2, 'KBV', 8.03, 98.82), S('Koh Lanta', 3, 'KBV', 7.6, 99.04, true), S('Krabi Town', 0, 'KBV', 8.06, 98.92)] });
  const id = t.structuredContent.trip.id;
  const d = await call('update_trip', { trip_id: id, self_drive: true });
  assert.ok(hop(d.structuredContent.legs, 'Krabi Town', 'Ao Nang').selfDrive);
  const ferry = hop(d.structuredContent.legs, 'Ao Nang', 'Koh Lanta');
  assert.equal(ferry.mode, 'ferry');
  const m = await call('mark_leg', { trip_id: id, leg_key: ferry.key, booked: true });
  assert.ok(hop(m.structuredContent.legs, 'Krabi Town', 'Ao Nang').selfDrive);
});

test('"by own car" can be said when the trip is made: create_trip and start_trip_without_flights take self_drive', async () => {
  const tools = (await client.listTools()).tools;
  for (const n of ['create_trip', 'start_trip_without_flights', 'update_trip']) assert.ok(tools.find((t) => t.name === n).inputSchema.properties.self_drive, n);
  const t = await call('create_trip', { name: 'Silvester in Paris', start: '2027-12-30', adults: 2, self_drive: true, stops: [S('Köln', 0, 'CGN', ...KOELN), S('Paris', 4, 'CDG', ...PARIS), S('Köln', 0, 'CGN', ...KOELN)] });
  assert.ok(t.structuredContent.trip.selfDrive);
  assert.ok(t.structuredContent.legs.every((l) => l.mode === 'road' && l.selfDrive), 'drives from the first call');
  assert.doesNotMatch(t.content[0].text, /how they get there/, 'not asked how they travel');
  await call('save_new_trip_draft', { reset: true, country: 'France', free_from: Y + '-07-01', free_until: Y + '-07-08', min_nights: 7, max_nights: 7 });
  const g = await call('start_trip_without_flights', { self_drive: true });
  assert.ok(g.structuredContent.trip.selfDrive);
});
