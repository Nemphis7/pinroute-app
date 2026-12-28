// What a traveller picked or booked for a hop keeps its way of travelling, whatever the map makes of the hop now: how a hop is
// made is worked out anew each time a trip is opened (legs() in src/trips.mjs), and the rule for it gets better over time. Also
// here: legs moved to the ground by hand and driven, and "there by car" where the sea lies between.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, connect } from './helpers.mjs';
import { flownThen, hopMode } from '../src/hop.mjs';
import { km, resolvePlace } from '../src/geo.mjs';
import { travelOf } from '../src/roads.mjs';
import { legs } from '../src/trips.mjs';
import { flyNote } from '../src/app.mjs';

let srv, client;
before(async () => { srv = await startServer(); client = await connect(srv.url); });
after(async () => { await client?.close(); srv?.server.close(); });
const call = async (name, args) => { const r = await client.callTool({ name, arguments: args }); assert.ok(!r.isError, r.content?.[0]?.text); return r; };

const AT = {
  Zagreb: ['ZAG', 45.81, 15.98], Split: ['SPU', 43.51, 16.44], Kathmandu: ['KTM', 27.71, 85.32], Pokhara: ['PHH', 28.21, 83.99], Bangkok: ['BKK', 13.75, 100.5], 'Siem Reap': ['SAI', 13.36, 103.86],
  Chicago: ['ORD', 41.88, -87.63], 'Los Angeles': ['LAX', 34.05, -118.24], Rome: ['FCO', 41.9, 12.5], Miami: ['MIA', 25.76, -80.19], Nassau: ['NAS', 25.04, -77.35], Helsinki: ['HEL', 60.17, 24.94], Riga: ['RIX', 56.95, 24.1],
  Stockholm: ['ARN', 59.33, 18.07], Gothenburg: ['GOT', 57.71, 11.97], Mokpo: ['MWX', 34.81, 126.39], Gwangju: ['KWJ', 35.16, 126.85], Jeju: ['CJU', 33.5, 126.53], Islamabad: ['ISB', 33.69, 73.05], Skardu: ['KDU', 35.3, 75.62],
  Anchorage: ['ANC', 61.22, -149.9], 'King Salmon': ['AKN', 58.69, -156.66], Tromso: ['TOS', 69.65, 18.96], 'North Cape': ['ALF', 71.17, 25.78], Vientiane: ['VTE', 17.97, 102.61], 'Luang Prabang': ['LPQ', 19.89, 102.13],
  Honolulu: ['HNL', 21.31, -157.86], Maui: ['OGG', 20.8, -156.33], Larnaca: ['LCA', 34.92, 33.63], Beirut: ['BEY', 33.89, 35.5], Copenhagen: ['CPH', 55.68, 12.57], Skagen: ['AAL', 57.72, 10.58],
  Manila: ['MNL', 14.6, 120.98], Boracay: ['KLO', 11.97, 121.92, true], 'Cebu City': ['CEB', 10.32, 123.89], Kullu: ['KUU', 31.96, 77.11], Manali: ['KUU', 32.24, 77.19], Thompson: ['YTH', 55.74, -97.86], 'Baker Lake': ['YBK', 64.32, -96.02],
};
const stop = (place, nights = 2) => { const [iata, lat, lon, island] = AT[place]; return { ...resolvePlace(place, iata, { lat, lon, island }), nights }; };
const Y = new Date().getUTCFullYear() + 1;       // next year: always ahead of the server's clock
const START = `${Y}-06-01`, DAY = `${Y}-06-03`;
const trip = (a, b, more = {}) => ({ start: START, home: null, adults: 2, children: [], stops: [stop(a, more.there ? 0 : 2), stop(b)], ...more });
const between = (a, b, more) => legs(trip(a, b, more))[0];
const keyOf = (a, b, day = DAY) => `leg|${AT[a][0]}|${AT[b][0]}|${day}`;

test('a flight marked booked stays a flight where the map would drive now', () => {
  const key = keyOf('Zagreb', 'Split');
  assert.equal(between('Zagreb', 'Split').mode, 'road', 'with nothing booked it is a drive of four and a half hours');
  // Marks made before December 2026 don't say what was booked; every hop this long between two airports was a flight then
  assert.equal(between('Zagreb', 'Split', { marks: { [key]: { booked: true } } }).mode, 'flight');
  assert.equal(between('Zagreb', 'Split', { marks: { [key]: { booked: true, note: 'OU 654' } }, selfDrive: true }).mode, 'flight', 'also with a car: they hold a ticket');
  assert.equal(between('Zagreb', 'Split', { marks: { [keyOf('Zagreb', 'Split', `${Y}-05-20`)]: { booked: true } } }).mode, 'flight', 'also once the dates have moved');
  assert.equal(between('Zagreb', 'Split', { marks: { [key]: { booked: false, note: 'maybe' } } }).mode, 'road', 'a note alone books nothing');
  // A mark made since says it
  for (const [mode, is] of [['flight', 'flight'], ['road', 'road'], ['train', 'road']]) assert.equal(between('Zagreb', 'Split', { marks: { [key]: { booked: true, mode } } }).mode, is, mode);
  // The trains the map knew then were trains then
  const train = keyOf('Stockholm', 'Gothenburg');
  assert.equal(between('Stockholm', 'Gothenburg', { marks: { [train]: { booked: true } } }).mode, 'train');
  assert.equal(flownThen(stop('Stockholm'), stop('Gothenburg'), 397), false);
  // So were the short flights between islands, and the one to the north of Jutland
  for (const [a, b] of [['Honolulu', 'Maui'], ['Larnaca', 'Beirut'], ['Copenhagen', 'Skagen']]) assert.equal(between(a, b, { marks: { [keyOf(a, b)]: { booked: true, note: 'HA 128' } } }).mode, 'flight', `${a} to ${b}`);
});

test('a ticket marked booked on the way there by train stays on the ground, both ways', () => {
  const by = (there, marks) => legs({ ...trip('Zagreb', 'Split', { there, marks }), stops: [stop('Zagreb', 0), stop('Split', 5), stop('Zagreb', 0)] }).map((l) => l.mode);
  const bus = { [keyOf('Zagreb', 'Split', START)]: { booked: true, note: 'FlixBus 07:30, ref 3041' }, [keyOf('Split', 'Zagreb', `${Y}-06-06`)]: { booked: true, note: 'FlixBus 09:15, ref 3042' } };
  assert.deepEqual([by('train', bus), by('car', bus)], [['road', 'road'], ['road', 'road']]);
  assert.deepEqual(by(undefined, bus), ['flight', 'flight'], 'without a word on how they travel it was a flight then');
});

test('a ride picked, found or booked keeps a hop on the ground where the map would fly now', () => {
  const key = keyOf('Kathmandu', 'Pokhara'), bus = { summary: 'Bus, Greenline, 07:30–15:00, Kathmandu → Pokhara', price: 40, currency: 'USD', ride: 'bus', names: ['Kathmandu', 'Pokhara'] };
  assert.equal(between('Kathmandu', 'Pokhara').mode, 'flight', 'with nothing saved: 25 minutes by air, most of a day by road');
  const held = { picked: { choices: { [key]: bus } }, 'picked and booked': { choices: { [key]: bus }, marks: { [key]: { booked: true } } }, found: { rides: { [key]: { options: [{ mode: 'bus' }], names: bus.names } } },
    'marked booked': { marks: { [key]: { booked: true, note: 'Greenline 07:30' } } }, 'picked for the old date': { choices: { [keyOf('Kathmandu', 'Pokhara', `${Y}-05-20`)]: bus } } };
  for (const [what, x] of Object.entries(held)) {
    const l = between('Kathmandu', 'Pokhara', x);
    assert.equal(l.mode, 'road', what);
    assert.ok(l.overland, `${what}: it can still be flown in one tap`);
  }
  assert.equal(between('Kathmandu', 'Pokhara', { ...held.picked, modes: { 'leg|KTM|PHH': 'fly' } }).mode, 'flight', 'unless they say so for the hop');
  // Another pair of places with the same two airports holds nothing for this one
  assert.equal(between('Kathmandu', 'Pokhara', { choices: { [keyOf('Kathmandu', 'Pokhara', `${Y}-05-20`)]: { ...bus, names: ['Bhaktapur', 'Pokhara'] } } }).mode, 'flight');
  const ferry = { summary: 'Ferry, Mokpo → Jeju', ride: 'ferry', names: ['Gwangju', 'Jeju'] };
  assert.equal(between('Gwangju', 'Jeju').mode, 'flight');
  assert.equal(between('Gwangju', 'Jeju', { choices: { [keyOf('Gwangju', 'Jeju')]: ferry } }).mode, 'ferry');
});

test('a leg moved to the ground by hand is driven in their own car, over a border the map keeps shut and over any distance', () => {
  const car = { selfDrive: true, around: 'car' };
  for (const [a, b] of [['Bangkok', 'Siem Reap'], ['Chicago', 'Los Angeles']]) {
    assert.equal(between(a, b, car).mode, 'flight');
    const l = between(a, b, { ...car, modes: { [keyOf(a, b).slice(0, 11)]: true } });
    assert.deepEqual([l.mode, l.selfDrive, l.minutes > 300], ['road', true, true], `${a} to ${b}`);
  }
  const home = legs({ start: START, home: 'OSL', there: 'car', adults: 2, children: [], stops: [stop('Rome', 7)], modes: { 'out|OSL|FCO': true, 'home|FCO|OSL': true } });
  assert.deepEqual(home.map((l) => [l.mode, l.selfDrive]), [['road', true], ['road', true]], 'from and to home too');
});

test('there by car or by train: a flight where the sea or a closed border is in the way, though no stop says it is an island', () => {
  for (const [a, b] of [['Miami', 'Nassau'], ['Helsinki', 'Riga']]) for (const there of ['car', 'train']) assert.equal(between(a, b, { there }).mode, 'flight', `${a} to ${b} by ${there}`);
  assert.deepEqual(['car', 'train'].map((there) => between('Zagreb', 'Split', { there }).mode), ['road', 'road']);
});

test('the map flies where the road goes a long way round or there is none, and takes the boat where nobody flies', () => {
  assert.equal(between('Tromso', 'North Cape').mode, 'flight', 'round every fjord: eight hours and more');
  assert.equal(between('Islamabad', 'Skardu').mode, 'flight');
  assert.ok(legs(trip('Islamabad', 'Skardu', { modes: { 'leg|ISB|KDU': true } }))[0].minutes > 900, 'up the Indus: most of two days, not five hours');
  assert.equal(between('Anchorage', 'King Salmon', { selfDrive: true }).mode, 'flight', 'no road leads there');
  assert.equal(between('Mokpo', 'Jeju').mode, 'ferry', "Mokpo's own airport has no flights");
  assert.equal(between('Vientiane', 'Luang Prabang').mode, 'train', 'the railway to China');
  assert.equal(between('Thompson', 'Baker Lake', { selfDrive: true }).mode, 'flight', "nor to any place in Canada's far north");
  // Boracay is a boat away from its airports on Panay, but no road leads there from Manila or Cebu: not to Kalibo, the farther one,
  // either, which trips saved before December 2026 have
  assert.deepEqual([between('Manila', 'Boracay').mode, between('Boracay', 'Cebu City').mode], ['flight', 'flight']);
  const up = between('Kullu', 'Manali').minutes;
  assert.ok(up >= 70 && up <= 120, `the valley road from Kullu up to Manali takes an hour and a half: ${up}`);
});

test('what is booked is saved with how the leg was travelled', async () => {
  const S = (place, nights) => ({ place, nights, airport: AT[place][0], lat: AT[place][1], lon: AT[place][2] });
  const plan = async (name, from, to) => {
    const t = await call('create_trip', { name, start: START, adults: 2, stops: [S(from, 2), S(to, 3)] });
    const leg = (r) => r.structuredContent.legs.find((l) => l.toName === to);
    return { at: { trip_id: t.structuredContent.trip.id, leg_key: leg(t).key }, leg, mode: leg(t).mode };
  };
  // 25 minutes by air, which the map drove until December 2026: a mark that doesn't say what was booked would make it a drive
  const nepal = await plan('Nepal', 'Kathmandu', 'Pokhara');
  assert.equal(nepal.mode, 'flight');
  assert.equal(nepal.leg(await call('mark_leg', { ...nepal.at, booked: true, note: 'U4 607' })).mode, 'flight');

  const { at, leg, mode } = await plan('Adriatic', 'Zagreb', 'Split');
  assert.equal(mode, 'road');
  const flown = await call('save_transport_options', { ...at, overland: false });
  assert.equal(leg(flown).mode, 'flight');
  assert.match(flown.content[0].text, /Zagreb → Split is now a flight/);
  await call('mark_leg', { ...at, booked: true, note: 'OU 654' });
  // With a car from here on: the drives are drives, the flight they hold stays one
  assert.equal(leg(await call('update_trip', { trip_id: at.trip_id, self_drive: true })).mode, 'flight');
  const no = await client.callTool({ name: 'save_transport_options', arguments: { ...at, overland: true } });
  assert.ok(no.isError); assert.match(no.content[0].text, /marked booked: unmark it before/);
});

test('a drive that could be flown is named until they say which, and saying "by road" keeps the rides found for it', async () => {
  const S = (place, nights) => ({ place, nights, airport: AT[place][0], lat: AT[place][1], lon: AT[place][2] });
  const t = await call('create_trip', { name: 'Adriatic by bus', start: START, adults: 2, stops: [S('Zagreb', 2), S('Split', 3)] });
  const trip_id = t.structuredContent.trip.id, leg = (r) => r.structuredContent.legs.find((l) => l.toName === 'Split'), leg_key = leg(t).key;
  assert.match(t.content[0].text, /Could also be flown: Zagreb → Split .*overland: false if the traveller would rather fly, true if they stay on the ground/);
  await call('save_transport_options', { trip_id, leg_key, options: [{ mode: 'bus', operator: 'FlixBus', depart: '09:00', arrive: '14:00', price: 25, currency: 'EUR' }] });
  const stays = await call('save_transport_options', { trip_id, leg_key, overland: true });
  assert.match(stays.content[0].text, /Zagreb → Split stays an overland leg/);
  assert.doesNotMatch(stays.content[0].text, /Could also be flown/);
  assert.equal(leg(stays).rides?.length ?? leg(stays).rides?.options?.length, 1, 'the bus found before is still there');
  // On the way there and back they have said it already, once they go by car or by train
  const note = (there) => { const t = { ...trip('Zagreb', 'Split', { there }), stops: [stop('Zagreb', 0), stop('Split', 5), stop('Zagreb', 0)] }; return flyNote({ trip: t, stops: t.stops, legs: legs(t) }); };
  assert.match(note(undefined), /Could also be flown: Zagreb → Split .*; Split → Zagreb/);
  assert.deepEqual([note('train'), note('car')], ['', '']);
});

test('a stop knows its roads by itself: the map builder gets the same way of travelling at once, but for the land the server looks at', () => {
  const known = (n) => ({ ...stop(n), travel: travelOf(stop(n)) }), at = (a, b) => hopMode(known(a), known(b), km(stop(a), stop(b)));
  assert.deepEqual([at('Zagreb', 'Split'), at('Kathmandu', 'Pokhara'), at('Vientiane', 'Luang Prabang'), at('Mokpo', 'Jeju')], ['road', 'flight', 'train', 'ferry']);
});
