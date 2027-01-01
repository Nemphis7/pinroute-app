// What strangers ran into in December 2026: the trip's flights, rides, countries and estimates as the traveller sees them.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, connect, addDays, START } from './helpers.mjs';
import { inBudgetCurrency, toEur } from '../src/discover.mjs';
import { carryHops } from '../src/trips.mjs';
import { todoList } from '../ui/todo.js';

let srv, client;
before(async () => { srv = await startServer(); client = await connect(srv.url); });
after(async () => { await client.close(); srv.server.close(); });
const raw = (name, args = {}) => client.callTool({ name, arguments: args });
const call = async (name, args = {}) => { const r = await raw(name, args); assert.ok(!r.isError, r.content?.[0]?.text); return r; };
const view = async (name, args) => (await call(name, args)).structuredContent;
const said = (r) => r.content[0].text;
const leg = (v, kind) => v.legs.find((l) => l.kind === kind);

// A trip started from a return fare, as the planner starts it; further fares are saved beside it
async function fromFare(country, fare, more = []) {
  await call('plan_new_trip', { reset: true, country, free_from: START, free_until: addDays(START, 40), min_nights: 5, max_nights: 20, home_airports: [fare.from], adults: 2 });
  const deal = (x) => ({ airline: 'Test Air', currency: 'EUR', source: 'Kiwi.com', depart: START, return: addDays(START, 14), price: 1500, ...x });
  const { deals } = await view('save_flight_deals', { country, deals: [fare, ...more].map(deal) });
  const id = (x) => deals.find((d) => d.to === x.to && (d.back_from || d.to) === (x.back_from || x.to) && d.depart === (x.depart || START)).id;
  const v = await view('start_trip_from_flight', { deal_id: id(fare) });
  return { v, id: v.trip.id, more: more.map(id) };
}

test('a suggested route that names the city\'s other airport keeps the flights of the fare', async () => {
  const { id } = await fromFare('Japan', { from: 'YYZ', to: 'NRT', back_from: 'KIX', price: 2890 });
  const TOKYO = { place: 'Tokyo', airport: 'HND', lat: 35.6812, lon: 139.7671 }, OSAKA = { place: 'Osaka', airport: 'ITM', lat: 34.6937, lon: 135.5023 };
  const KYOTO = { place: 'Kyoto', airport: 'ITM', lat: 35.0116, lon: 135.7681, nights: 5 };
  const stops = [{ ...TOKYO, nights: 6 }, KYOTO, { ...OSAKA, nights: 3 }];
  const s = await view('suggest_routes', { trip_id: id, options: [{ name: 'Classic', stops }] });
  assert.deepEqual([s.options[0].stops[0].iata, s.options[0].stops[2].iata], ['NRT', 'KIX']);
  assert.equal(s.options[0].stops[1].iata, 'ITM', 'a stop in between has the airport it was given');
  const r = await call('choose_route', { trip_id: id, option: 'A' }), v = r.structuredContent;
  assert.doesNotMatch(said(r), /no longer on it/);
  assert.ok(leg(v, 'out').chosen && leg(v, 'home').chosen, 'both flights stay chosen');
  assert.equal(leg(v, 'out').chosen.price, 2890);
  // The same with update_trip, and a town that is not the fare's keeps its own airport
  const ur = await call('update_trip', { trip_id: id, stops }), u = ur.structuredContent;
  assert.ok(leg(u, 'out').chosen && leg(u, 'home').chosen);
  assert.match(said(ur), /Tokyo keeps NRT, the airport of the trip's flights, not HND; Osaka keeps KIX, the airport of the trip's flights, not ITM\./, 'an airport that was not taken is said');
  const far = await view('update_trip', { trip_id: id, stops: [{ place: 'Sapporo', airport: 'CTS', lat: 43.06, lon: 141.35, nights: 6 }, KYOTO, { ...OSAKA, nights: 3 }] });
  assert.equal(far.stops[0].iata, 'CTS');
});

test('a flight picked on its own gives way when the traveller changes the stop\'s airport', async () => {
  const stops = [{ place: 'Tokyo', airport: 'NRT', lat: 35.6812, lon: 139.7671, nights: 6 }];
  const v = await view('create_trip', { name: 'Tokyo', start: START, adults: 2, home_airport: 'FRA', stops });
  await call('choose_flight', { trip_id: v.trip.id, leg_key: leg(v, 'out').key, summary: 'LH 1, 10:00 FRA → 06:00 NRT (+1)', price: 900, currency: 'EUR' });
  const u = await view('update_trip', { trip_id: v.trip.id, stops: [{ ...stops[0], airport: 'HND' }] });
  assert.equal(u.stops[0].iata, 'HND');
});

// Santorini by ferry into Heraklion on the day the flight home leaves from there
const GREECE = [{ place: 'Athens', airport: 'ATH', lat: 37.98, lon: 23.73, nights: 5 }, { place: 'Santorini', airport: 'JTR', lat: 36.42, lon: 25.43, island: true, nights: 9 }, { place: 'Heraklion', airport: 'HER', lat: 35.34, lon: 25.13, island: true, nights: 0 }];
async function ferryDay(rides, back = 'LO 6226, 12:40 HER → 14:55 WAW') {
  const { id } = await fromFare('Greece', { from: 'WAW', to: 'ATH', back_from: 'HER', price: 3120, currency: 'PLN', out: 'LO 601, 07:00 WAW → 10:40 ATH', back });
  const v = await view('update_trip', { trip_id: id, stops: GREECE }), key = v.legs.find((l) => l.toName === 'Heraklion').key;
  await call('save_transport_options', { trip_id: id, leg_key: key, options: rides.map(([depart, arrive]) => ({ mode: 'speedboat', operator: 'SeaJets', depart, arrive })) });
  return { id, key };
}

test('a ferry that lands after the flight home leaves is the first thing to settle, with both times', async () => {
  const { id, key } = await ferryDay([['17:25', '19:20'], ['09:10', '11:05'], ['06:30', '08:25'], ['23:00', '05:10']]);
  const at = async (option) => { const r = await call('choose_transport', { trip_id: id, leg_key: key, option }); return { r, l: r.structuredContent.legs.find((x) => x.key === key), first: todoList(r.structuredContent, START)[0] }; };
  const late = await at(0);
  assert.deepEqual(late.l.clash, { arrives: '19:20', leaves: '12:40', late: true });
  assert.match(said(late.r), /Watch out: the speedboat Santorini → Heraklion on \S+ arrives at 19:20, and the flight home leaves Heraklion at 12:40 the same day: they would miss it/);
  assert.equal(said(late.r).match(/Watch out/g).length, 1);
  assert.equal(late.first.leg.key, key);
  assert.match(said(await call('open_planner', { trip_id: id })), /Still open: another way Santorini → Heraklion/);
  await call('mark_leg', { trip_id: id, leg_key: key, booked: true });
  assert.equal(todoList(await view('open_planner', { trip_id: id }), START)[0].leg.key, key, 'also when it is booked');
  await call('mark_leg', { trip_id: id, leg_key: key, booked: false });
  assert.equal((await at(1)).l.clash.late, false, 'an hour and a half before is too tight');
  const fine = await at(2);
  assert.equal(fine.l.clash, undefined);
  assert.notEqual(fine.first.leg?.key, key);
  assert.equal((await at(3)).l.clash.nextDay, true, 'a night boat arrives the day after');
});

test('nothing is said about the clock when a time is not known', async () => {
  const { id, key } = await ferryDay([['17:25', '19:20']], 'LOT Polish Airlines, direct');
  assert.equal((await view('choose_transport', { trip_id: id, leg_key: key, option: 0 })).legs.find((x) => x.key === key).clash, undefined);
});

const OUT = { from: 'JNB', to: 'IST', date: START, number: 'QR 1368', airline: 'Qatar Airways', departs: '10:00', arrives: '22:00' }, HOME = { from: 'IST', to: 'JNB', date: addDays(START, 8), number: 'QR 240', airline: 'Qatar Airways', departs: '15:00', arrives: '23:30' };
const booked = (args = {}) => view('add_booked_flight', { out: OUT, back: HOME, booking_ref: 'R7KQ2M', price: 31480, currency: 'ZAR', adults: 2, ...args });
const line = (v, kind) => v.budget.lines.find((x) => x.key === leg(v, kind).key);

test('a flight home changed to a ticket of its own keeps its price beside the first booking', async () => {
  const id = (await booked()).trip.id, TK = { from: 'IST', to: 'JNB', date: addDays(START, 11), departs: '01:35', arrives: '10:30', number: 'TK 42', airline: 'Turkish Airlines' };
  const r = await call('add_booked_flight', { trip_id: id, replace: true, back: TK, booking_ref: 'U4XW9P', price: 9870, currency: 'ZAR' }), v = r.structuredContent;
  assert.equal(v.budget.totals[0].total, 41350);
  assert.deepEqual([line(v, 'home').price, line(v, 'home').inFare], [9870, false]);
  assert.equal(line(v, 'out').price, 31480);
  // Changed once more: the last one counts, and nothing of the one before is left
  const again = await view('add_booked_flight', { trip_id: id, replace: true, back: { ...TK, date: addDays(START, 12) }, booking_ref: 'U4XW9P', price: 10000, currency: 'ZAR' });
  assert.equal(again.budget.totals[0].total, 41480);
  assert.equal(Object.keys(again.trip.choices).length, 2);
});

test('a flight out on its own ticket leaves the return fare with the flight home; the same booking stays one fare', async () => {
  const id = (await booked()).trip.id;
  const v = await view('add_booked_flight', { trip_id: id, replace: true, out: { ...OUT, number: 'TK 43', airline: 'Turkish Airlines' }, booking_ref: 'U4XW9P', price: 9870, currency: 'ZAR' });
  assert.deepEqual([line(v, 'out').price, line(v, 'home').price, v.budget.totals[0].total], [9870, 31480, 41350]);
  const two = (await booked()).trip.id;
  const same = await view('add_booked_flight', { trip_id: two, replace: true, back: { ...HOME, departs: '16:00' }, booking_ref: 'R7KQ2M', price: 31480, currency: 'ZAR' });
  assert.equal(same.budget.totals[0].total, 31480);
  assert.equal(line(same, 'home').inFare, true);
});

test('an airport on another island is not the city\'s other airport: the ferry from there stays a leg to plan', async () => {
  const route = async (country, code, stops) => {
    const first = country === 'Thailand' ? 'BKK' : 'EDI';
    const { more } = await fromFare(country, { from: 'DUB', to: first, back_from: first }, [{ from: 'DUB', to: code, back_from: code }]);
    const id = (await view('create_trip', { name: country, start: START, adults: 2, home_airport: 'DUB', stops })).trip.id;
    const v = await view('set_trip_fare', { trip_id: id, deal_id: more[0] });
    return [v.stops.map((x) => `${x.place} ${x.nights}`), v.legs.filter((l) => l.kind !== 'out' && l.kind !== 'home').map((l) => `${l.fromName} > ${l.toName} ${l.mode}`)];
  };
  assert.deepEqual(await route('Thailand', 'HKT', [{ place: 'Koh Phi Phi', nights: 14 }]), [['Phuket 0', 'Koh Phi Phi 14', 'Phuket 0'], ['Phuket > Koh Phi Phi ferry', 'Koh Phi Phi > Phuket ferry']]);
  // 56 km from Ao Nang on the map, and round the whole bay by road
  assert.deepEqual((await route('Thailand', 'HKT', [{ place: 'Ao Nang', nights: 14 }]))[1], ['Phuket > Ao Nang road', 'Ao Nang > Phuket road']);
  // On one island it is the same city
  assert.deepEqual(await route('United Kingdom', 'STN', [{ place: 'London', airport: 'LHR', lat: 51.51, lon: -0.13, nights: 14 }]), [['London 14'], []]);
});

test('a fare to the city\'s other airport keeps the rides booked beside it', async () => {
  const to = (code, depart) => ({ from: 'DUB', to: code, back_from: code, depart, return: addDays(depart, 14) });
  const { id, more } = await fromFare('Japan', to('NRT', START), [to('HND', START), to('NRT', addDays(START, 2))]);
  const TOKYO = { place: 'Tokyo', airport: 'NRT', lat: 35.6812, lon: 139.7671 }, KYOTO = { place: 'Kyoto', airport: 'KIX', lat: 35.0116, lon: 135.7681, nights: 4 };
  const v = await view('update_trip', { trip_id: id, stops: [{ ...TOKYO, nights: 5 }, KYOTO, { ...TOKYO, nights: 5 }] });
  const hops = (x) => x.legs.filter((l) => l.kind !== 'out' && l.kind !== 'home');
  assert.deepEqual(hops(v).map((l) => `${l.from} ${l.to}`), ['NRT KIX', 'KIX NRT']);
  const [there, back] = hops(v).map((l) => l.key);
  await call('save_transport_options', { trip_id: id, leg_key: there, options: [{ mode: 'train', operator: 'JR Central', depart: '09:00', arrive: '11:15', price: 200, currency: 'EUR' }] });
  await call('choose_transport', { trip_id: id, leg_key: there, option: 0 });
  await call('mark_leg', { trip_id: id, leg_key: there, booked: true, note: 'Confirmation ABC123', price: 200, currency: 'EUR' });
  await call('save_transport_options', { trip_id: id, leg_key: back, options: [{ mode: 'train', operator: 'JR Central', depart: '15:00', arrive: '17:15', price: 180, currency: 'EUR' }] });
  await call('choose_transport', { trip_id: id, leg_key: back, option: 0 });
  // The same dates into Haneda: both ends of the route change their airport, and both rides are still there
  const r = await call('set_trip_fare', { trip_id: id, deal_id: more[0] }), h = hops(r.structuredContent);
  assert.deepEqual(h.map((l) => `${l.from} ${l.to}`), ['HND KIX', 'KIX HND']);
  assert.deepEqual([h[0].chosen?.ride, h[0].booked, h[0].note, h[0].paid?.price], ['train', true, 'Confirmation ABC123', 200]);
  assert.equal(h[0].rides?.length, 1, 'the ways saved for the hop are kept');
  assert.deepEqual([h[1].chosen?.ride, h[1].booked], ['train', false]);
  assert.doesNotMatch(said(r), /transfers?\b[^.]*Not picked|Not picked yet: [^.]*transfer/);
  // Back to Narita two days later: the rides follow the airport again and wait on their old day, as with any change of dates
  const later = hops(await view('set_trip_fare', { trip_id: id, deal_id: more[1] }));
  assert.deepEqual(later.map((l) => `${l.from} ${l.to}`), ['NRT KIX', 'KIX NRT']);
  assert.ok(later[0].chosen || later[0].stale, 'the booked ride is still with its hop');
  assert.equal(later[0].chosen ? later[0].booked : later[0].stale.booked, true);
});

// Tokyo and Kyoto and back, with the first train booked, as a trip whose fare lands at Narita
const TOKYO = { place: 'Tokyo', airport: 'NRT', lat: 35.6812, lon: 139.7671 }, KYOTO = { place: 'Kyoto', airport: 'KIX', lat: 35.0116, lon: 135.7681 }, SAPPORO = { place: 'Sapporo', airport: 'CTS', lat: 43.062, lon: 141.354 };
const between = (v) => v.legs.filter((l) => l.kind !== 'out' && l.kind !== 'home');
async function booksTrain(id, key) {
  await call('save_transport_options', { trip_id: id, leg_key: key, options: [{ mode: 'train', operator: 'JR Central', depart: '09:00', arrive: '11:15', price: 200, currency: 'EUR' }] });
  await call('choose_transport', { trip_id: id, leg_key: key, option: 0 });
  await call('mark_leg', { trip_id: id, leg_key: key, booked: true, note: 'Confirmation ABC123', price: 200, currency: 'EUR' });
}
const trainOf = (l) => [l.chosen?.ride, l.booked, l.note, l.paid?.price];
const BOOKED = ['train', true, 'Confirmation ABC123', 200];

test('their own flights to the city\'s other airport keep the train booked beside it', async () => {
  const id = (await view('create_trip', { name: 'Japan', start: START, adults: 2, home_airport: 'DUB', stops: [{ ...TOKYO, nights: 5 }, { ...KYOTO, nights: 4 }, { ...TOKYO, nights: 5 }] })).trip.id;
  await booksTrain(id, `leg|NRT|KIX|${addDays(START, 5)}`);
  const v = await view('add_booked_flight', { trip_id: id, out: { from: 'DUB', to: 'HND', date: START, number: 'NH 212' }, back: { from: 'HND', to: 'DUB', date: addDays(START, 14), number: 'NH 211' }, price: 1800, currency: 'EUR', booking_ref: 'NHREF1' });
  assert.deepEqual(between(v).map((l) => `${l.from} ${l.to}`), ['HND KIX', 'KIX HND']);
  assert.deepEqual(trainOf(between(v)[0]), BOOKED);
  assert.deepEqual([leg(v, 'out').booked, leg(v, 'home').booked], [true, true]);
});

test('a booked flight beside the first stop stays between its own airports when the fare lands at the city\'s other one', async () => {
  const { more } = await fromFare('Japan', { from: 'DUB', to: 'HND', back_from: 'HND' }, [{ from: 'DUB', to: 'NRT', back_from: 'CTS' }]);
  const id = (await view('create_trip', { name: 'North', start: START, adults: 2, home_airport: 'DUB', stops: [{ ...TOKYO, airport: 'HND', nights: 5 }, { ...SAPPORO, nights: 9 }] })).trip.id, key = `leg|HND|CTS|${addDays(START, 5)}`;
  await call('add_booked_flight', { trip_id: id, leg_key: key, out: { from: 'HND', to: 'CTS', date: addDays(START, 5), departs: '10:00', arrives: '11:35', number: 'NH 57' }, booking_ref: 'NH57REF' });
  const v = await view('set_trip_fare', { trip_id: id, deal_id: more[0] }), flight = v.legs.find((l) => l.key === key);
  assert.ok(flight, 'the hop still leaves from Haneda');
  assert.deepEqual([flight.from, flight.to, flight.booked], ['HND', 'CTS', true]);
  assert.match(flight.chosen.summary, /NH 57/);
  assert.equal(leg(v, 'out').to, 'NRT');
  assert.deepEqual(v.stops.map((x) => `${x.place} ${x.iata} ${x.nights}`), ['Tokyo NRT 0', 'Tokyo HND 5', 'Sapporo CTS 9']);
});

test('one stop, in by another city and home from its other airport: the flight home leaves from the fare\'s airport', async () => {
  const { more } = await fromFare('Japan', { from: 'DUB', to: 'HND', back_from: 'HND' }, [{ from: 'DUB', to: 'KIX', back_from: 'NRT' }]);
  const id = (await view('create_trip', { name: 'Tokyo', start: START, adults: 2, home_airport: 'DUB', stops: [{ ...TOKYO, airport: 'HND', nights: 14 }] })).trip.id;
  const v = await view('set_trip_fare', { trip_id: id, deal_id: more[0] });
  assert.deepEqual([leg(v, 'out').to, leg(v, 'home').from], ['KIX', 'NRT']);
  assert.ok(leg(v, 'home').chosen);
  assert.equal(v.stops.filter((x) => x.place === 'Tokyo').length, 1);
});

test('a new route or another airport for a stop keeps the train booked between the same two cities', async () => {
  // Saved before a fare's airport took the stop's place: Haneda as a stop of its own around Tokyo
  const { more } = await fromFare('Japan', { from: 'DUB', to: 'NRT', back_from: 'NRT' }, [{ from: 'DUB', to: 'HND', back_from: 'HND' }]);
  const HND = { ...TOKYO, airport: 'HND', nights: 0 };
  const id = (await view('create_trip', { name: 'Old', start: START, adults: 2, home_airport: 'DUB', stops: [HND, { ...TOKYO, nights: 5 }, { ...KYOTO, nights: 4 }, { ...TOKYO, nights: 5 }, HND] })).trip.id;
  await call('set_trip_fare', { trip_id: id, deal_id: more[0] });
  await booksTrain(id, `leg|NRT|KIX|${addDays(START, 5)}`);
  const without = await call('update_trip', { trip_id: id, stops: [{ ...TOKYO, nights: 5 }, { ...KYOTO, nights: 4 }, { ...TOKYO, nights: 5 }] }), v = without.structuredContent;
  assert.deepEqual(between(v).map((l) => `${l.from} ${l.to}`), ['HND KIX', 'KIX HND']);
  assert.deepEqual(trainOf(between(v)[0]), BOOKED);
  assert.doesNotMatch(said(without), /no longer on|cancel/i);
  // Another airport named for the stop in between, and then a route option that names it
  const itami = await call('update_trip', { trip_id: id, stops: [{ ...TOKYO, nights: 5 }, { ...KYOTO, airport: 'ITM', nights: 4 }, { ...TOKYO, nights: 5 }] });
  assert.deepEqual(trainOf(between(itami.structuredContent)[0]), BOOKED);
  assert.doesNotMatch(said(itami), /no longer on|cancel/i);
  await call('suggest_routes', { trip_id: id, options: [{ name: 'The same', stops: [{ ...TOKYO, nights: 5 }, { ...KYOTO, airport: 'UKB', nights: 4 }, { ...TOKYO, nights: 5 }] }] });
  const chosen = await call('choose_route', { trip_id: id, option: 'A' });
  assert.equal(between(chosen.structuredContent)[0].to, 'UKB');
  assert.deepEqual(trainOf(between(chosen.structuredContent)[0]), BOOKED);
  assert.doesNotMatch(said(chosen), /no longer on|cancel/i);
  // A route without Kyoto loses it, and says so
  assert.match(said(await call('update_trip', { trip_id: id, stops: [{ ...TOKYO, nights: 7 }, { ...SAPPORO, nights: 7 }] })), /the ride Tokyo → Kyoto on/);
});

test('rides follow their two places, not each other: a place visited twice, a pick left from before, and the way set for a hop', () => {
  const stop = (p, iata, nights) => ({ place: p.place, lat: p.lat, lon: p.lon, iata, nights });
  const trip = (first, last, extra = {}) => ({ start: '2027-03-01', home: 'DUB', stops: [stop(TOKYO, first, 2), stop(KYOTO, 'KIX', 2), stop(TOKYO, 'NRT', 2), stop(KYOTO, 'KIX', 2), stop(TOKYO, last, 2)], choices: {}, marks: {}, ...extra });
  const ride = (n) => ({ ride: 'train', summary: n });
  // Each of the four trains keeps its day; only the first and the last change their airport
  const four = { 'leg|NRT|KIX|2027-03-03': ride('one'), 'leg|KIX|NRT|2027-03-05': ride('two'), 'leg|NRT|KIX|2027-03-07': ride('three'), 'leg|KIX|NRT|2027-03-09': ride('four') };
  const was = trip('NRT', 'NRT', { choices: four, marks: { 'leg|NRT|KIX|2027-03-07': { booked: true } } });
  const now = carryHops(was, { ...was, stops: trip('HND', 'HND').stops });
  assert.deepEqual(Object.fromEntries(Object.entries(now.choices).map(([k, c]) => [k, c.summary])), { 'leg|HND|KIX|2027-03-03': 'one', 'leg|KIX|NRT|2027-03-05': 'two', 'leg|NRT|KIX|2027-03-07': 'three', 'leg|KIX|HND|2027-03-09': 'four' });
  assert.deepEqual(Object.keys(now.marks), ['leg|NRT|KIX|2027-03-07']);
  // The same two days later, and with one round to Kyoto less: the first train is still the first, the nearest day decides
  const later = carryHops(was, { ...was, start: '2027-03-03', stops: trip('HND', 'HND').stops });
  assert.deepEqual(Object.fromEntries(Object.entries(later.choices).map(([k, c]) => [k.slice(0, 11), c.summary])), { 'leg|HND|KIX': 'one', 'leg|KIX|NRT': 'two', 'leg|NRT|KIX': 'three', 'leg|KIX|HND': 'four' });
  const once = carryHops(was, { ...was, stops: [stop(TOKYO, 'HND', 2), stop(KYOTO, 'KIX', 6), stop(TOKYO, 'HND', 2)] });
  assert.deepEqual([once.choices['leg|HND|KIX|2027-03-03'].summary, once.choices['leg|KIX|HND|2027-03-09'].summary], ['one', 'four']);
  // A train left under the new key by an older version gives way to the one booked now, mark and all
  const two = (iata) => ({ start: '2027-03-01', home: 'DUB', stops: [stop(TOKYO, iata, 2), stop(KYOTO, 'KIX', 2)] });
  const left = { ...two('NRT'), choices: { 'leg|HND|KIX|2027-03-03': ride('old'), 'leg|NRT|KIX|2027-03-03': ride('booked') }, marks: { 'leg|NRT|KIX|2027-03-03': { booked: true, note: 'B' } } };
  const moved = carryHops(left, { ...left, stops: two('HND').stops });
  assert.deepEqual([moved.choices, moved.marks], [{ 'leg|HND|KIX|2027-03-03': ride('booked') }, { 'leg|HND|KIX|2027-03-03': { booked: true, note: 'B', names: ['Tokyo', 'Kyoto'] } }]);
  // Hops set to go over land stay so at both ends, and a flight keeps its own airports
  const north = (first, last, modes, choices = {}) => ({ start: '2027-03-01', home: 'DUB', stops: [stop(TOKYO, first, 2), stop(SAPPORO, 'CTS', 2), stop(TOKYO, 'NRT', 2), stop(SAPPORO, last, 2)], choices, ...(modes && { modes }) });
  const land = north('NRT', 'CTS', { 'leg|NRT|CTS': true });
  assert.deepEqual(carryHops(land, { ...land, stops: north('HND', 'OKD').stops }).modes, { 'leg|HND|CTS': true, 'leg|NRT|OKD': true });
  const air = north('NRT', 'CTS', null, { 'leg|NRT|CTS|2027-03-03': { summary: 'NH 57' } });
  assert.deepEqual(carryHops(air, { ...air, stops: north('HND', 'CTS').stops }).choices, air.choices);
  assert.equal(carryHops(was, was), was, 'nothing to do on the same route');
});

test('a flight stays between its own airports on a hop most people make by train, booked or only picked', async () => {
  const LONDON = { place: 'London', airport: 'LHR', lat: 51.507, lon: -0.128 }, EDINBURGH = { place: 'Edinburgh', airport: 'EDI', lat: 55.953, lon: -3.188 };
  const { more } = await fromFare('United Kingdom', { from: 'DUB', to: 'LHR', back_from: 'EDI' }, [{ from: 'DUB', to: 'LGW', back_from: 'EDI' }]);
  for (const booked of [true, false]) {
    const id = (await view('create_trip', { name: 'UK', start: START, adults: 2, home_airport: 'DUB', stops: [{ ...LONDON, nights: 5 }, { ...EDINBURGH, nights: 9 }] })).trip.id, key = `leg|LHR|EDI|${addDays(START, 5)}`;
    if (booked) await call('add_booked_flight', { trip_id: id, leg_key: key, out: { from: 'LHR', to: 'EDI', date: addDays(START, 5), departs: '10:00', arrives: '11:25', number: 'BA 1438' }, booking_ref: 'BAREF1', price: 180, currency: 'EUR' });
    else await call('choose_flight', { trip_id: id, leg_key: key, summary: 'British Airways BA 1438, 10:00 LHR → 11:25 EDI', price: 180, currency: 'EUR' });
    const hop = (await view('set_trip_fare', { trip_id: id, deal_id: more[0] })).legs.find((l) => l.key === key);
    assert.ok(hop, 'the hop still leaves from Heathrow');
    assert.match(hop.chosen.summary, /BA 1438/);
    assert.deepEqual([hop.booked, hop.chosen.price], [booked, 180]);
  }
});

test('a ferry booked between two islands stays a ferry when they get their airports', async () => {
  // Aero has no airport on the list, so its way on to Bornholm is a ferry; from Sonderborg's airport across the water it would be a flight
  const aero = { place: 'Aero', airport: 'SGD', lat: 54.87, lon: 10.4, island: true, nights: 3 }, stops = (island) => [{ place: 'Copenhagen', nights: 2 }, island, { place: 'Bornholm', nights: 4 }];
  const from = (v) => v.legs.find((l) => l.fromName === 'Aero');
  assert.equal(from(await view('create_trip', { name: 'Denmark', start: START, adults: 2, stops: stops(aero) })).mode, 'flight', 'with nothing booked');
  const made = await view('create_trip', { name: 'Denmark', start: START, adults: 2, home_airport: 'DUB', stops: stops({ place: 'Aero', nights: 3 }) }), ferry = from(made), { trip } = made;
  assert.equal(ferry.mode, 'ferry');
  await call('save_transport_options', { trip_id: trip.id, leg_key: ferry.key, options: [{ mode: 'ferry', operator: 'Blue Star', depart: '09:00', arrive: '21:15', price: 60, currency: 'EUR' }] });
  await call('choose_transport', { trip_id: trip.id, leg_key: ferry.key, option: 0 });
  await call('mark_leg', { trip_id: trip.id, leg_key: ferry.key, booked: true, note: 'FERRY1' });
  const now = from(await view('update_trip', { trip_id: trip.id, stops: stops(aero) }));
  assert.deepEqual([now.from, now.mode, now.booked, now.note], ['SGD', 'ferry', true, 'FERRY1']);
  assert.match(now.chosen.summary, /Blue Star/);
});

test('a booking the new dates leave behind is always said: a leg only marked booked, a route option with other nights, one already on an old day', async () => {
  const make = async (ride) => {
    const id = (await view('create_trip', { name: 'Japan', start: START, adults: 2, home_airport: 'DUB', stops: [{ ...TOKYO, nights: 5 }, { ...KYOTO, nights: 4 }, { ...TOKYO, nights: 5 }] })).trip.id, key = `leg|NRT|KIX|${addDays(START, 5)}`;
    if (ride) await booksTrain(id, key); else await call('mark_leg', { trip_id: id, leg_key: key, booked: true, note: 'ABC123', price: 200, currency: 'EUR' });
    return id;
  };
  const nights = (a, b, tokyo = TOKYO, kyoto = KYOTO) => [{ ...tokyo, nights: a }, { ...kyoto, nights: b }, { ...tokyo, nights: 5 }], named = new RegExp(`the ride Tokyo → Kyoto on ${addDays(START, 5)}`);
  // Only the airport: the mark goes along, nothing to say. Other nights too, or only those: it waits on its old day with its note and
  // price, as a ride chosen does, and the reply names it with them. It is on the route still, so nothing says that it is not
  const airport = await call('update_trip', { trip_id: await make(), stops: nights(5, 4, { ...TOKYO, airport: 'HND' }) });
  assert.deepEqual([between(airport.structuredContent)[0].booked, between(airport.structuredContent)[0].note], [true, 'ABC123']);
  assert.doesNotMatch(said(airport), named);
  for (const stops of [nights(6, 3, { ...TOKYO, airport: 'HND' }), nights(6, 3)]) {
    const moved = await call('update_trip', { trip_id: await make(), stops }), waits = between(moved.structuredContent)[0].stale;
    assert.deepEqual([waits.date, waits.booked, waits.note, waits.price, waits.currency], [addDays(START, 5), true, 'ABC123', 200, 'EUR']);
    assert.match(said(moved), new RegExp(`the train Tokyo → Kyoto \\(saved for ${addDays(START, 5)}, marked booked, ABC123, EUR 200;`));
    assert.doesNotMatch(said(moved), /no longer on the route/);
  }
  // A route option with another airport and other nights: the train is on its old day, and the reply says so
  const id = await make(true);
  await call('suggest_routes', { trip_id: id, options: [{ name: 'Longer in Kyoto', stops: nights(3, 6, TOKYO, { ...KYOTO, airport: 'ITM' }) }] });
  const chosen = await call('choose_route', { trip_id: id, option: 'A' });
  assert.equal(between(chosen.structuredContent)[0].stale.booked, true);
  assert.match(said(chosen), new RegExp(`the train Tokyo → Kyoto \\(saved for ${addDays(START, 5)}, marked booked`));
  // Then the hop goes altogether
  assert.match(said(await call('update_trip', { trip_id: id, stops: [{ ...TOKYO, nights: 6 }, { ...SAPPORO, nights: 8 }] })), named);
});

test('a train booked from home stays when the first stop takes another airport of its city', async () => {
  const PARIS = { place: 'Paris', lat: 48.8566, lon: 2.3522, nights: 5 };
  const { trip, legs: was } = await view('create_trip', { name: 'Paris', start: START, adults: 2, home_airport: 'CGN', getting_there: 'train', stops: [{ ...PARIS, airport: 'CDG' }] });
  for (const l of was) await booksTrain(trip.id, l.key);
  const now = await call('update_trip', { trip_id: trip.id, stops: [{ ...PARIS, airport: 'ORY' }] });
  assert.deepEqual(now.structuredContent.legs.map((l) => `${l.from} ${l.to}`), ['CGN ORY', 'ORY CGN']);
  for (const l of now.structuredContent.legs) assert.deepEqual(trainOf(l), BOOKED);
  assert.doesNotMatch(said(now), /no longer on|cancel/i);
});

test('changing the flights again takes the airport stops of the old ones away, unless something is booked there', async () => {
  const LISBON = { place: 'Lisbon', airport: 'LIS', lat: 38.72, lon: -9.14 }, PORTO = { place: 'Porto', airport: 'OPO', lat: 41.15, lon: -8.61 };
  const route = (v) => v.stops.map((x) => `${x.place} ${x.nights}`).join(', ');
  const week = { from: 'DUB', return: addDays(START, 7) };
  const pt = await fromFare('Portugal', { ...week, to: 'LIS' }, [{ ...week, to: 'FAO' }, { ...week, to: 'LIS', back_from: 'OPO' }, { ...week, to: 'OPO', back_from: 'LIS' }]);
  const id = (await view('create_trip', { name: 'Portugal', start: START, adults: 2, home_airport: 'DUB', stops: [{ ...LISBON, nights: 4 }, { ...PORTO, nights: 3 }] })).trip.id;
  assert.equal(route(await view('set_trip_fare', { trip_id: id, deal_id: pt.more[0] })), 'Faro 0, Lisbon 4, Porto 3, Faro 0');
  const back = await call('set_trip_fare', { trip_id: id, deal_id: pt.more[1] });
  assert.equal(route(back.structuredContent), 'Lisbon 4, Porto 3');
  assert.match(said(back), /the airport stop of the old flights \(Faro\) is gone/);
  assert.equal(route(await view('set_trip_fare', { trip_id: id, deal_id: pt.more[2] })), 'Porto 0, Lisbon 4, Porto 2, Lisbon 1');
  assert.equal(route(await view('set_trip_fare', { trip_id: id, deal_id: pt.more[1] })), 'Lisbon 4, Porto 3');
  // A last night the fare put at the airport's city goes with it, not when its hotel is booked or the traveller set it
  const jp = await fromFare('Japan', { from: 'DUB', to: 'HND' }, [{ from: 'DUB', to: 'NRT' }, { from: 'DUB', to: 'NRT', back_from: 'KIX' }]);
  const tokyo = async () => { const t = (await view('create_trip', { name: 'Japan', start: START, adults: 2, home_airport: 'DUB', stops: [{ ...TOKYO, nights: 6 }, { ...KYOTO, nights: 8 }] })).trip.id; assert.equal(route(await view('set_trip_fare', { trip_id: t, deal_id: jp.more[0] })), 'Tokyo 6, Kyoto 7, Tokyo 1'); return t; };
  assert.equal(route(await view('set_trip_fare', { trip_id: await tokyo(), deal_id: jp.more[1] })), 'Tokyo 6, Kyoto 8');
  const night = await tokyo(), stay = (await view('open_planner', { trip_id: night })).stays.at(-1);
  await call('choose_stay', { trip_id: night, stay_key: stay.key, name: 'Hotel Narita', booked: true });
  assert.match(route(await view('set_trip_fare', { trip_id: night, deal_id: jp.more[1] })), /^Tokyo 6, Kyoto 7, Tokyo 1, Osaka 0$/);
  const kept = await tokyo();
  await call('set_nights', { trip_id: kept, stop: 2, nights: 1 });
  assert.match(route(await view('set_trip_fare', { trip_id: kept, deal_id: jp.more[1] })), /^Tokyo 6, Kyoto 7, Tokyo 1, Osaka 0$/);
});

test('flights changed twice leave the trip as the last ones alone would', async () => {
  const LISBON = { place: 'Lisbon', airport: 'LIS', lat: 38.72, lon: -9.14 }, PORTO = { place: 'Porto', airport: 'OPO', lat: 41.15, lon: -8.61 };
  const day = (n) => addDays(START, n), route = (v) => v.stops.map((x) => `${x.place} ${x.iata} ${x.nights}`).join(', ');
  const make = async (stops, start = day(2)) => (await view('create_trip', { name: 'T', start, adults: 2, home_airport: 'DUB', stops })).trip.id;
  const hotel = async (id, i, name, booked = true) => call('choose_stay', { trip_id: id, stay_key: (await view('open_planner', { trip_id: id })).stays[i].key, name, booked });
  const fare = (to, back_from, out, back) => ({ from: 'DUB', to, back_from, depart: day(out), return: day(back) });
  const pt = await fromFare('Portugal', fare('LIS', 'LIS', 0, 9), [fare('FAO', 'OPO', 1, 9), fare('LIS', 'OPO', 2, 10), fare('OPO', 'OPO', 1, 7), fare('OPO', 'FAO', 2, 7)]);
  // In at Faro a day early, for the booked days in Lisbon; then the flights land in Lisbon after all
  const a = await make([{ ...LISBON, nights: 4 }, { ...PORTO, nights: 3 }]);
  await hotel(a, 0, 'Hotel Lisboa');
  assert.equal(route(await view('set_trip_fare', { trip_id: a, deal_id: pt.more[0] })), 'Faro FAO 1, Lisbon LIS 4, Porto OPO 3');
  const back = (await call('set_trip_fare', { trip_id: a, deal_id: pt.more[1] }));
  assert.equal(route(back.structuredContent), 'Lisbon LIS 4, Porto OPO 4');
  assert.deepEqual([back.structuredContent.stays[0].chosen?.name, back.structuredContent.stays[0].checkin], ['Hotel Lisboa', day(2)]);
  assert.match(said(back), /\(Faro\) is gone; Porto 3 → 4 nights\./);
  assert.doesNotMatch(said(back), /dates moved|no longer on/);
  // In at the same airport a day later: the night in front goes, and the train and the hotel after it keep their day
  const b = await make([{ ...LISBON, nights: 3 }]);
  await hotel(b, 0, 'Hotel Lisboa');
  const early = await view('set_trip_fare', { trip_id: b, deal_id: pt.more[2] });
  assert.equal(route(early), 'Porto OPO 1, Lisbon LIS 3, Porto OPO 2');
  await booksTrain(b, early.legs[1].key);
  const later = await view('set_trip_fare', { trip_id: b, deal_id: pt.more[3] });
  assert.equal(route(later), 'Porto OPO 0, Lisbon LIS 3, Faro FAO 2');
  assert.deepEqual([trainOf(later.legs[1]), later.legs[1].date, later.stays[0].chosen?.name], [BOOKED, day(2), 'Hotel Lisboa']);
  // The stop is named for the airport the flights use now, also when both are near each other
  const it = await fromFare('Italy', fare('BGY', 'BGY', 0, 5), [fare('BGY', 'BGY', 2, 6), fare('MXP', 'MXP', 2, 6)]);
  const c = await make([{ place: 'Venice', airport: 'VCE', lat: 45.44, lon: 12.33, nights: 4 }]);
  assert.match(route(await view('set_trip_fare', { trip_id: c, deal_id: it.more[0] })), /^Bergamo BGY 0, Venice VCE 3, Bergamo BGY 1$/);
  assert.match(route(await view('set_trip_fare', { trip_id: c, deal_id: it.more[1] })), /^Milan MXP 0, Venice VCE 3, Milan MXP 1$/);
  // What was only picked for the airport stop is named when it goes, and so is a hotel booked for a night outside the new dates
  const jp = await fromFare('Japan', fare('HND', 'HND', 0, 14), [fare('NRT', 'KIX', 2, 12), fare('NRT', 'NRT', 2, 12), fare('NRT', 'NRT', 1, 11)]);
  const osaka = async (booked) => { const id = await make([{ ...TOKYO, nights: 10 }]); assert.equal(route(await view('set_trip_fare', { trip_id: id, deal_id: jp.more[0] })), 'Tokyo NRT 9, Osaka KIX 1'); await hotel(id, 1, 'Hotel Osaka', booked); return id; };
  const gone = await call('set_trip_fare', { trip_id: await osaka(false), deal_id: jp.more[1] });
  assert.equal(route(gone.structuredContent), 'Tokyo NRT 10');
  assert.match(said(gone), /Picked for the old route, not booked, and no longer on it: Hotel Osaka in Osaka\./);
  const paid = await call('set_trip_fare', { trip_id: await osaka(true), deal_id: jp.more[2] });
  assert.equal(route(paid.structuredContent), 'Tokyo NRT 10');
  assert.match(said(paid), new RegExp(`These were booked and are no longer on the route[^:]*: Hotel Osaka in Osaka \\(${day(11)} to ${day(12)}\\)\\.`));
});

test('a booking the new flights take off its day is named, also when the trip keeps its dates', async () => {
  const LISBON = { place: 'Lisbon', airport: 'LIS', lat: 38.72, lon: -9.14 }, SAPPORO = { place: 'Sapporo', airport: 'CTS', lat: 43.062, lon: 141.354 };
  const day = (n) => addDays(START, n), route = (v) => v.stops.map((x) => `${x.place} ${x.nights}`).join(', ');
  const make = async (stops) => (await view('create_trip', { name: 'T', start: START, adults: 2, home_airport: 'DUB', stops })).trip.id;
  const hotel = async (id, i, name) => call('choose_stay', { trip_id: id, stay_key: (await view('open_planner', { trip_id: id })).stays[i].key, name, booked: true });
  const fare = (to, back_from, out, back) => ({ from: 'DUB', to, back_from, depart: day(out), return: day(back) });
  // Home from Porto, then from Lisbon after all: the same dates, and the booked stay in Lisbon is longer now
  const pt = await fromFare('Portugal', fare('OPO', 'OPO', 0, 7), [fare('LIS', 'OPO', 0, 7), fare('LIS', 'LIS', 0, 7)]);
  const a = await make([{ ...LISBON, nights: 4 }]);
  await hotel(a, 0, 'Hotel Lisboa');
  assert.equal(route(await view('set_trip_fare', { trip_id: a, deal_id: pt.more[0] })), 'Lisbon 4, Porto 3');
  const same = await call('set_trip_fare', { trip_id: a, deal_id: pt.more[1] });
  assert.equal(route(same.structuredContent), 'Lisbon 7');
  assert.match(said(same), new RegExp(`Hotel Lisboa in Lisbon \\(saved for ${START} to ${day(4)}, marked booked`));
  // A hotel and a train already off their days, then no night left there: both are named one last time
  const jp = await fromFare('Japan', fare('HND', 'HND', 0, 14), [fare('NRT', 'KIX', 0, 10), fare('NRT', 'KIX', 1, 10), fare('NRT', 'CTS', 10, 18)]);
  const b = await make([{ ...TOKYO, nights: 10 }]), first = await view('set_trip_fare', { trip_id: b, deal_id: jp.more[0] });
  assert.equal(route(first), 'Tokyo 9, Osaka 1');
  await hotel(b, 1, 'Hotel Osaka');
  await call('set_nights', { trip_id: b, stop: 0, nights: 8 });
  const none = await call('set_nights', { trip_id: b, stop: 1, nights: 0 });
  assert.match(said(none), new RegExp(`no longer on the route[^:]*: Hotel Osaka in Osaka \\(${day(9)} to ${day(10)}\\)`));
  // A flight between two stops that was only marked booked, ten days later: nothing on the trip shows its old day
  const c = await make([{ ...TOKYO, nights: 4 }, { ...SAPPORO, nights: 4 }]), hop = (await view('open_planner', { trip_id: c })).legs.find((l) => l.kind === 'flight');
  await call('mark_leg', { trip_id: c, leg_key: hop.key, booked: true });
  const later = await call('set_trip_fare', { trip_id: c, deal_id: jp.more[2] });
  assert.equal(route(later.structuredContent), 'Tokyo 4, Sapporo 4');
  assert.match(said(later), new RegExp(`These were booked and are no longer on the route[^:]*: the flight Tokyo → Sapporo on ${day(4)}\\.`));
});

test('removing a booked flight takes its booked mark along: the leg is open again', async () => {
  const id = (await booked()).trip.id, key = `home|IST|JNB|${HOME.date}`;
  const r = await call('clear_flight', { trip_id: id, leg_key: key }), h = leg(r.structuredContent, 'home');
  assert.deepEqual([h.booked, h.chosen, h.note], [false, null, null]);
  assert.match(said(r), /It was marked booked \(Booking reference R7KQ2M\); that is taken off too/);
  assert.match(said(await call('open_planner', { trip_id: id })), /Still open: [^.]*flight Istanbul → Johannesburg/);
  assert.equal(leg(r.structuredContent, 'out').booked, true, 'the other flight stays booked');
  // Another flight home can be saved without a word about replacing one
  await call('add_booked_flight', { trip_id: id, back: { ...HOME, number: 'TK 42' }, price: 9870, currency: 'ZAR' });
});

test('the reference of a return fare, corrected or taken out on one flight, follows on the other while both say the same', async () => {
  const id = (await booked()).trip.id, out = leg(await view('open_planner', { trip_id: id }), 'out').key, home = `home|IST|JNB|${HOME.date}`;
  const mark = async (leg_key, note) => { const v = (await call('mark_leg', { trip_id: id, leg_key, booked: true, note })).structuredContent; return [leg(v, 'out').note, leg(v, 'home').note]; };
  assert.deepEqual(await mark(out, 'Confirmation WRONG1'), ['Confirmation WRONG1', 'Confirmation WRONG1']);
  assert.deepEqual(await mark(out, 'Confirmation RIGHT1'), ['Confirmation RIGHT1', 'Confirmation RIGHT1']);
  assert.deepEqual(await mark(home, 'Confirmation HOME1'), ['Confirmation HOME1', 'Confirmation HOME1']);
  assert.deepEqual(await mark(out, ''), [null, null]);
});

// London to Paris by train, with the ways there saved
async function toParis(options) {
  const v = await view('create_trip', { name: 'Paris', start: START, adults: 2, stops: [{ place: 'London', airport: 'LHR', lat: 51.51, lon: -0.13, nights: 2 }, { place: 'Paris', airport: 'CDG', lat: 48.86, lon: 2.35, nights: 3 }] }), key = v.legs[0].key;
  await call('save_transport_options', { trip_id: v.trip.id, leg_key: key, options });
  return { id: v.trip.id, key };
}
test('another ride chosen on a booked leg is not booked; the one booked keeps its mark', async () => {
  const { id, key } = await toParis([{ mode: 'train', operator: 'Eurostar', depart: '09:31', arrive: '12:57', price: 80, currency: 'GBP' }, { mode: 'bus', operator: 'FlixBus', depart: '08:00', arrive: '17:30', price: 32, currency: 'GBP' }]);
  // Marked booked before the ride was picked: the pick says which one they booked
  await call('mark_leg', { trip_id: id, leg_key: key, booked: true, note: 'Confirmation QWERTY', price: 165, currency: 'GBP' });
  const kept = await view('choose_transport', { trip_id: id, leg_key: key, option: 0 });
  assert.equal(kept.legs[0].booked, true);
  assert.equal((await view('choose_transport', { trip_id: id, leg_key: key, option: 0 })).legs[0].booked, true, 'the same ride again');
  const r = await call('choose_transport', { trip_id: id, leg_key: key, option: 1 }), l = r.structuredContent.legs[0];
  assert.deepEqual([l.chosen.ride, l.booked, l.note, l.paid], ['bus', false, null, null]);
  assert.match(said(r), /was marked booked for the ride before \(Train, Eurostar, 09:31–12:57, London → Paris; Confirmation QWERTY\); that mark, its note and the price paid are taken off/);
});

test('a fare to the city\'s other airport changes the airport, not the route', async () => {
  const to = (code, back_from, depart) => ({ from: 'DUB', to: code, back_from, depart, return: addDays(depart, 14) });
  const { id, more } = await fromFare('Japan', to('HND', 'HND', START), [to('NRT', 'NRT', addDays(START, 3)), to('HND', 'NRT', addDays(START, 5)), to('KIX', 'HND', addDays(START, 7))]);
  const places = (v) => v.stops.map((x) => `${x.place} ${x.nights} ${x.iata}`);
  const v = await view('set_trip_fare', { trip_id: id, deal_id: more[0] });
  assert.deepEqual(places(v), ['Tokyo 14 NRT']);
  assert.ok(leg(v, 'out').chosen && leg(v, 'home').chosen);
  // In at one airport of the city and home from the other: still one Tokyo, and each flight has its own airport
  const two = await view('set_trip_fare', { trip_id: id, deal_id: more[1] });
  assert.deepEqual(places(two), ['Tokyo 14 HND']);
  assert.deepEqual([leg(two, 'out').to, leg(two, 'home').from], ['HND', 'NRT']);
  assert.ok(leg(two, 'home').chosen);
  assert.equal(two.legs.length, 2);
  // Another city still joins the route, once
  const osaka = await view('set_trip_fare', { trip_id: id, deal_id: more[2] });
  assert.deepEqual(osaka.stops.map((x) => x.place), ['Osaka', 'Tokyo']);
  assert.equal(osaka.stops[1].iata, 'HND');
});

test('a trip already made from the draft is opened, not made a second time', async () => {
  const count = async () => (await view('list_trips')).trips.length;
  await call('plan_new_trip', { reset: true, country: 'Portugal', wishes: 'What should I see in Portugal?' });
  const n = await count(), start = () => call('start_trip_without_flights', { country: 'Portugal' });
  const id = (await start()).structuredContent.trip.id;
  await call('save_new_trip_draft', { step: 'season' });      // moving about in the planner changes nothing of the trip
  const again = await start();
  assert.equal(again.structuredContent.trip.id, id);
  assert.match(said(again), /already made from this draft/);
  assert.equal(await count(), n + 1);
  // Changed, or its trip deleted: a new one
  await call('save_new_trip_draft', { adults: 3 });
  const three = (await start()).structuredContent.trip.id;
  assert.notEqual(three, id);
  await call('delete_trip', { trip_id: three });
  assert.notEqual((await start()).structuredContent.trip.id, three);
});

test('a trip without flights is as long as the traveller said, not the longest of the range', async () => {
  const nights = async (min_nights, max_nights, days = 30) => {
    await call('plan_new_trip', { reset: true, country: 'Morocco', free_from: START, free_until: addDays(START, days), min_nights, max_nights });
    return (await view('start_trip_without_flights')).stops[0].nights;
  };
  assert.equal(await nights(6, 9), 7, 'a week');
  assert.equal(await nights(9, 11), 10, 'ten days');
  assert.equal(await nights(2, 3), 2);
  assert.equal(await nights(12, 12), 12);
  assert.equal(await nights(2, 3, 3), 3, 'exactly the days they are free');
  await call('plan_new_trip', { reset: true, country: 'Morocco', min_nights: 6, max_nights: 9 });
  assert.equal((await view('start_trip_without_flights')).stops[0].nights, 7, 'also without dates');
});

test('the day they fly home is still the trip: done from the day after', async () => {
  const today = new Date().toISOString().slice(0, 10), stops = [{ place: 'Lisbon', airport: 'LIS', lat: 38.72, lon: -9.14, nights: 5 }];
  const trip = async (start) => (await view('create_trip', { name: 'Lisbon', start, adults: 2, home_airport: 'MUC', stops })).trip.id;
  const last = await trip(addDays(today, -5)), past = await trip(addDays(today, -6));
  const home = await call('open_planner'), state = (id) => home.structuredContent.trips.find((t) => t.id === id).state;
  assert.deepEqual([state(last), state(past)], ['now', 'done']);
  assert.match(said(home), new RegExp(`, under way\\): ${last}`));
});

test('a rough cost is said in the currency of the budget, and in euros without one', () => {
  assert.deepEqual(inBudgetCurrency(1000, { budget: 5000, budgetCurrency: 'EUR' }), { amount: 1000, currency: 'EUR' });
  const usd = inBudgetCurrency(1000, { budget: 5000, budgetCurrency: 'USD' });
  assert.equal(usd.currency, 'USD');
  assert.ok(Math.abs(toEur(usd.amount, 'USD') - 1000) < 1);
  assert.deepEqual(inBudgetCurrency(1000, { budgetCurrency: 'USD' }), { amount: 1000, currency: 'EUR' });
  assert.deepEqual(inBudgetCurrency(1000, { budget: 5000, budgetCurrency: 'XXX' }), { amount: 1000, currency: 'EUR' });
});
