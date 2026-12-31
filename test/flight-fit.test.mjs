// What a flight's times mean for the rest of the plan: "5:30 PM" is 17:30 everywhere, a fare with a very short change or a
// night between two flights says so when fares are compared, and a tour the flights leave no room for is named.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, connect, addDays, START } from './helpers.mjs';
import { clock24, hardChanges, flightTimes, hhmmOf } from '../ui/flightline.js';
import { timesOf, stopPlan, flightClash } from '../ui/days.js';
import { timesIn, tripEvents } from '../src/calendar.mjs';
import { fareNotes, findDest } from '../src/discover.mjs';
import { legs } from '../src/trips.mjs';
import { tourNote } from '../src/app.mjs';
import { utcFrom } from '../src/tz.mjs';

let srv, client;
const call = async (name, args) => { const r = await client.callTool({ name, arguments: args }); assert.ok(!r.isError, r.content?.[0]?.text); return r; };
before(async () => { srv = await startServer(); client = await connect(srv.url); });
after(async () => { await client?.close(); srv?.server.close(); });

test('a time with AM or PM is read on the 24-hour clock', () => {
  for (const [said, is] of [
    ['TP 555, 5:30 PM MUC → 8:15 PM LIS', 'TP 555, 17:30 MUC → 20:15 LIS'], ['5:30pm MUC → 8:15pm LIS', '17:30 MUC → 20:15 LIS'],
    ['5:30\u202fPM – 8:15\u202fPM', '17:30 – 20:15'], ['5.30 p.m. to 8.15 p.m.', '17:30 to 20:15'], ['5:30 p. m.', '17:30'],
    ['12:10 AM FRA → 12:20 PM DOH', '00:10 FRA → 12:20 DOH'], ['10:05 PM – 6:20 AM+1', '22:05 – 06:20+1'],
    // one mark for both times
    ['5:30 – 8:15 PM', '17:30 – 20:15'], ['11:30 – 1:15 PM', '11:30 – 13:15'], ['10:00–1:00 AM', '22:00–01:00'], ['12:30 – 2:00 PM', '12:30 – 14:00'],
    // whole hours, but not one that would give half of a range
    ['ferry, 9am → 1:30pm', 'ferry, 09:00 → 13:30'], ['11 AM LIS → 3:15 PM MUC', '11:00 LIS → 15:15 MUC'], ['5:30 – 8 PM', '17:30 – 20:00'], ['5–8 PM', '5–8 PM'], ['5 to 8 PM', '5 to 8 PM'],
    // German "am": at the harbour, on Thursday, on the third; an English day after it is a time
    ['Fähre 10:00 – 12:30 am Donnerstag', 'Fähre 10:00 – 12:30 am Donnerstag'], ['Fähre 12:30 am 3. Juni', 'Fähre 12:30 am 3. Juni'], ['Terminal 2 am Flughafen', 'Terminal 2 am Flughafen'],
    ['dep 12:30 am Friday', 'dep 00:30 Friday'], ['12:30 am May 3', '00:30 May 3'], ['12:30 am FRA', '00:30 FRA'],
    // already on the 24-hour clock, or not a time at all
    ['17:30 PM', '17:30'], ['12:30 a Málaga', '12:30 a Málaga'], ['10:30 a MAD', '10:30 a MAD'], ['21:10 FRA → 13:40 SGN (+1)', '21:10 FRA → 13:40 SGN (+1)'], ['12:30 am Hafen', '12:30 am Hafen'], ['EUR 5.30 a month', 'EUR 5.30 a month'], ['', ''], [null, ''],
  ]) assert.equal(clock24(said), is, said);
});

test('the ticket, the day plan and the calendar read "5:30 PM" as 17:30', () => {
  const line = 'TP 555, 5:30 PM MUC → 8:15 PM LIS', t = flightTimes(line, { from: 'MUC', to: 'LIS' });
  assert.deepEqual([hhmmOf(t.dep), hhmmOf(t.arr)], ['17:30', '20:15']);
  assert.deepEqual(timesOf('Train, 5:30 PM → 8:15 PM'), { dep: '17:30', arr: '20:15' });
  assert.deepEqual(timesIn('ferry leaves 5.30 pm'), { dep: [17, 30], arr: null, plus: null });
  const trip = { id: 'trp_pm', name: 'Lisbon', start: '2027-06-01', adults: 2, home: 'MUC', stops: [{ place: 'Lisbon', nights: 3, iata: 'LIS', lat: 38.72, lon: -9.14 }], choices: {} };
  trip.choices[legs(trip)[0].key] = { summary: line, price: 300, currency: 'EUR' };
  const { events } = tripEvents(trip), e = events.find((x) => x.summary.includes('MUC → LIS'));
  assert.match(e.summary, /17:30–20:15$/);
  assert.deepEqual([e.start, e.end], [utcFrom('20270601T173000', 'Europe/Berlin'), utcFrom('20270601T201500', 'Europe/Lisbon')]);
});

test('a very short change and a night between two flights are found, an ordinary change is not', () => {
  const on = (line) => hardChanges(line, { from: 'FRA', to: 'SGN' }).map((c) => `${c.place} ${c.wait}${c.night ? ' night' : ''}`);
  assert.deepEqual(on('21:10 FRA → 06:00 DOH, 06:45 DOH → 17:15 SGN (+1)'), ['DOH 45']);
  assert.deepEqual(on('21:10 FRA → 06:00 DOH, 07:00 DOH → 17:15 SGN (+1)'), []);
  assert.deepEqual(on('9:10 PM FRA → 6:00 AM DOH, 6:45 AM DOH → 5:15 PM SGN'), ['DOH 45']);
  assert.deepEqual(on('12:00 FRA → 22:10 DOH, 07:30 DOH → 18:15 SGN (+1)'), ['DOH 560 night']);
  assert.deepEqual(on('14:00 FRA → 00:30 DOH, 08:30 DOH → 19:15 SGN'), ['DOH 480 night'], 'landing after midnight');
  // Gulf hubs change planes at two in the morning, and a long wait by day is no night
  assert.deepEqual(on('12:00 FRA → 23:30 DOH, 02:15 DOH → 13:15 SGN (+1)'), []);
  assert.deepEqual(on('21:10 FRA → 05:30 DOH, 16:00 DOH → 02:15 SGN'), []);
  // over midnight, two changes, and a change of airport
  assert.deepEqual(on('14:00 FRA → 23:40 DOH, 00:20 DOH → 11:15 SGN'), ['DOH 40']);
  assert.deepEqual(on('07:00 FRA → 08:05 MUC, 08:40 MUC → 22:00 BKK, 07:45 BKK → 09:15 SGN'), ['MUC 35', 'BKK 585 night']);
  assert.deepEqual(on('09:00 FRA → 11:30 JFK, 12:20 EWR → 19:15 SGN'), ['JFK and EWR 50']);
  // only the first take-off and the last landing: nothing to go by
  assert.deepEqual(on('21:10 FRA → 13:40 SGN (+1), 1 change in DOH'), []);
  assert.deepEqual(on(''), []);
  assert.deepEqual(hardChanges(null, {}), []);
});

test('the notes on a fare name them, each way', () => {
  const x = { country: 'vn', from: 'FRA', to: 'SGN', back_from: 'HAN', depart: '2027-03-01', return: '2027-03-15', price: 700, currency: 'EUR', adults: 1,
    out: 'QR 70, 21:10 FRA → 06:00 DOH, QR 970, 06:45 DOH → 17:15 SGN (+1)', back: 'QR 977, 12:00 HAN → 22:10 DOH, QR 67, 07:30 DOH → 12:15 FRA (+1)' };
  const said = (y) => fareNotes(findDest('Vietnam'), y, '').filter(([, t]) => /change|Overnight/.test(t));
  assert.deepEqual(said(x), [['warn', 'Only 45 min to change in DOH on the way out'], ['warn', 'Overnight in DOH on the way home, 22:10–07:30']]);
  assert.deepEqual(said({ ...x, out: '09:00 FRA → 11:30 JFK, 12:20 EWR → 19:15 SGN', back: null }), [['warn', 'Only 50 min to change between JFK and EWR on the way out']]);
  assert.deepEqual(said({ ...x, out: 'QR 70, 21:10 FRA → 17:15 SGN (+1)', back: undefined }), []);
});

test('the assistant hears about a short change when it saves the fare', async () => {
  const out = addDays(START, 20);
  const r = await call('save_flight_deals', { country: 'Vietnam', deals: [{ from: 'FRA', to: 'SGN', depart: out, arrive: addDays(out, 1), return: addDays(out, 14), price: 1300, currency: 'EUR', adults: 2, airline: 'Qatar Airways', stops: 1, out: '21:10 FRA → 06:00 DOH, 06:45 DOH → 17:15 SGN', source: 'Kiwi.com' }] });
  assert.match(r.content[0].text, /Only 45 min to change in DOH on the way out/);
});

// Lisbon from 1 to 4 June 2027, there and back by plane
const x = { index: 0, place: 'Lisbon', nights: 3, arrive: '2027-06-01', depart: '2027-06-04' };
const fly = (out, back, extra = {}) => [{ after: -1, kind: 'out', mode: 'flight', from: 'MUC', to: 'LIS', date: x.arrive, chosen: out && { summary: out }, ...extra }, { after: 0, kind: 'home', mode: 'flight', from: 'LIS', to: 'MUC', date: x.depart, chosen: back && { summary: back } }];
const tour = (date, time, extra = {}) => ({ key: 'a', place: 'Lisbon', name: 'Fado night', date, time, ...extra });

test('a tour before landing, or once it is time for the airport, does not fit the flights', () => {
  const there = '17:30 MUC → 20:15 LIS', back = '18:55 LIS → 23:00 MUC';
  const clash = (date, time, l = fly(there, back)) => { const c = flightClash(tour(date, time), { trip: {}, stops: [x], legs: l }); return c && (c.lands ? `lands ${c.lands} ${c.date}` : `leaves ${c.leaves} ${c.date}`); };
  assert.equal(clash('2027-06-01', '19:00'), 'lands 20:15 2027-06-01');
  assert.equal(clash('2027-06-01', '21:30'), 'lands 20:15 2027-06-01', 'an hour and a half from landing into town');
  assert.equal(clash('2027-06-01', '21:45'), null);
  assert.equal(clash('2027-06-02', '09:00'), null);
  assert.equal(clash('2027-06-04', '14:00'), null);
  assert.equal(clash('2027-06-04', '15:55'), 'leaves 18:55 2027-06-04', 'three hours before take-off');
  // without a time only a day with no room at all counts
  assert.equal(clash('2027-06-01', null), null);
  assert.equal(clash('2027-06-01', null, fly('20:00 MUC → 23:15 LIS', back)), 'lands 23:15 2027-06-01');
  assert.equal(clash('2027-06-04', null, fly(there, '02:10 LIS → 06:00 MUC')), 'leaves 02:10 2027-06-04');
  assert.equal(clash('2027-06-03', '23:00', fly(there, '01:30 LIS → 05:20 MUC')), 'leaves 01:30 2027-06-04', 'the evening before a flight in the small hours');
  // a flight that lands a day later, a ride instead of a flight, and no flight yet
  assert.equal(clash('2027-06-01', '20:00', fly('21:10 MUC → 06:00 LIS (+1)', back, { lands: '2027-06-02' })), 'lands 06:00 2027-06-02');
  assert.equal(clash('2027-06-01', '08:00', fly(there, back, { mode: 'train' })), null);
  assert.equal(clash('2027-06-01', '08:00', fly(null, null)), null);
  assert.equal(clash(null, '08:00'), null);
});

test('an airport city without a night is looked past, and a place visited twice in a day has room when either visit has', () => {
  // into Hanoi and straight on to Ninh Binh, back through Hanoi for the flight home
  const stop = (index, place, nights, arrive, depart) => ({ index, place, nights, arrive, depart });
  const V = { trip: {}, stops: [stop(0, 'Hanoi', 0, '2027-06-01', '2027-06-01'), stop(1, 'Ninh Binh', 3, '2027-06-01', '2027-06-04'), stop(2, 'Hanoi', 0, '2027-06-04', '2027-06-04')],
    legs: [{ after: -1, mode: 'flight', from: 'FRA', to: 'HAN', chosen: { summary: '13:00 FRA → 19:15 HAN' } }, { after: 0, mode: 'road' }, { after: 1, mode: 'road' }, { after: 2, mode: 'flight', from: 'HAN', to: 'FRA', chosen: { summary: '13:00 HAN → 19:00 FRA' } }] };
  const boat = (date, time) => flightClash(tour(date, time, { place: 'Ninh Binh' }), V);
  assert.deepEqual(boat('2027-06-01', '15:00'), { lands: '19:15', date: '2027-06-01' });
  assert.deepEqual(boat('2027-06-04', '11:00'), { leaves: '13:00', date: '2027-06-04' });
  assert.equal(boat('2027-06-02', '11:00'), null);
  // a ride between two stays has no flight behind it
  assert.equal(flightClash(tour('2027-06-01', '15:00', { place: 'Ninh Binh' }), { ...V, stops: V.stops.map((s) => ({ ...s, nights: s.nights || 1 })) }), null);
  // out to Phuket at 07:00 and back in Bangkok by 19:30 the same day
  const W = { trip: {}, stops: [stop(0, 'Bangkok', 2, '2027-06-01', '2027-06-03'), stop(1, 'Phuket', 0, '2027-06-03', '2027-06-03'), stop(2, 'Bangkok', 2, '2027-06-03', '2027-06-05')],
    legs: [{ after: 0, mode: 'flight', from: 'BKK', to: 'HKT', chosen: { summary: '07:00 BKK → 08:30 HKT' } }, { after: 1, mode: 'flight', from: 'HKT', to: 'BKK', chosen: { summary: '18:00 HKT → 19:30 BKK' } }] };
  const bar = (time) => ({ ...W, outings: [tour('2027-06-03', time, { place: 'Bangkok', name: 'Rooftop bar' })] });
  assert.equal(tourNote(bar('21:30'), '2027-01-01'), '');
  assert.equal(tourNote(bar('12:00'), '2027-01-01').match(/Rooftop bar/g).length, 1, 'named once');
});

test('the day plan marks such a tour, and a trip without dates marks none', () => {
  const V = { trip: {}, stops: [x], picks: {}, legs: fly('17:30 MUC → 20:15 LIS', null), outings: [tour('2027-06-01', '19:00'), tour('2027-06-02', '10:00', { name: 'Tile workshop' })] };
  const marks = (v) => stopPlan(v, x).days.flatMap((d) => Object.values(d.slots).flat()).map((p) => [p.name, p.clash?.lands || null]);
  assert.deepEqual(marks(V), [['Fado night', '20:15'], ['Tile workshop', null]]);
  assert.deepEqual(marks({ ...V, trip: { undated: true } }), [['Fado night', null], ['Tile workshop', null]]);
});

test('the note names them with the flight\'s time, and says who changes a booked one', () => {
  const v = (outings, extra = {}) => ({ trip: extra, stops: [x], legs: fly('17:30 MUC → 20:15 LIS', '18:55 LIS → 23:00 MUC'), outings });
  const two = tourNote(v([tour('2027-06-01', '19:00', { booked: true }), tour('2027-06-04', '16:30', { name: 'Tram tour' }), tour('2027-06-02', '10:00', { name: 'Tile workshop' })]), '2027-01-01');
  assert.match(two, /^ Tours that don't fit the flights, .*: Fado night in Lisbon \(2027-06-01, 19:00, booked\): the flight there lands at 20:15; Tram tour in Lisbon \(2027-06-04, 16:30\): the next flight leaves at 18:55\. Name them once/);
  assert.match(two, /a booked one has to be changed with its provider first/);
  assert.doesNotMatch(two, /Tile workshop/);
  assert.doesNotMatch(tourNote(v([tour('2027-06-01', '19:00')]), '2027-01-01'), /provider/);
  // nothing to say: it fits, it is past, its stay moved away from it (movedNote says so), or the trip has no dates
  assert.equal(tourNote(v([tour('2027-06-02', '19:00')]), '2027-01-01'), '');
  assert.equal(tourNote(v([tour('2027-06-01', '19:00')]), '2027-06-02'), '');
  assert.equal(tourNote(v([tour('2027-06-01', '19:00', { moved: { arrive: x.arrive } })]), '2027-01-01'), '');
  assert.equal(tourNote(v([tour('2027-06-01', '19:00')], { undated: true }), '2027-01-01'), '');
  assert.equal(tourNote(v([tour(null, null)]), '2027-01-01'), '');
});

test('a flight that lands a day later counts from there, also between two stops and with a bare "+1"', async () => {
  const start = addDays(START, 60);
  const v = (await call('create_trip', { name: 'Coast to coast', start, adults: 2, home_airport: 'FRA', stops: [{ place: 'Los Angeles', nights: 2, airport: 'LAX' }, { place: 'Miami', nights: 2, airport: 'MIA' }] })).structuredContent;
  const trip_id = v.trip.id, [out, over] = v.legs;
  const pick = async (leg_key, summary) => (await call('choose_flight', { trip_id, leg_key, summary, price: 300, currency: 'EUR' }));
  await call('save_activity', { trip_id, place: 'Los Angeles', name: 'Studio tour', date: start, time: '19:00' });
  await call('save_activity', { trip_id, place: 'Miami', name: 'Art Deco walk', date: over.date, time: '11:00' });
  const first = await pick(out.key, '9:10 PM FRA → 1:40 PM+1 LAX');
  assert.match(first.content[0].text, new RegExp(`Studio tour in Los Angeles .* the flight there lands at 13:40 on ${addDays(start, 1)}`));
  const night = await pick(over.key, '22:30 LAX → 06:30 MIA');
  assert.match(night.content[0].text, new RegExp(`Art Deco walk in Miami .* the flight there lands at 06:30 on ${addDays(over.date, 1)}`));
  assert.equal(night.structuredContent.legs[1].lands, addDays(over.date, 1));
  const day = await pick(over.key, '05:00 LAX → 08:30 MIA');
  assert.doesNotMatch(day.content[0].text, /Art Deco walk/);
  assert.equal(day.structuredContent.legs[1].lands, undefined);
});

test('a flight whose times change names the tour that no longer fits, and a later one clears it', async () => {
  const start = addDays(START, 30);
  const v = (await call('create_trip', { name: 'Lisbon', start, adults: 2, home_airport: 'MUC', stops: [{ place: 'Lisbon', nights: 3, airport: 'LIS', lat: 38.72, lon: -9.14 }] })).structuredContent;
  const trip_id = v.trip.id, out = v.legs.find((l) => l.kind === 'out');
  const pick = async (summary) => (await call('choose_flight', { trip_id, leg_key: out.key, summary, price: 300, currency: 'EUR' })).content[0].text;
  assert.doesNotMatch(await pick('09:00 MUC → 11:10 LIS'), /don't fit the flights/);
  const saved = await call('save_activity', { trip_id, place: 'Lisbon', name: 'Fado night', date: start, time: '19:00' });
  assert.doesNotMatch(saved.content[0].text, /don't fit the flights/);
  assert.match(await pick('5:30 PM MUC → 8:15 PM LIS'), /Fado night in Lisbon \(\d{4}-\d\d-\d\d, 19:00\): the flight there lands at 20:15/);
  // the airline moves the booked flight: the same through the traveller's own booking
  const own = async (departs, arrives) => (await call('add_booked_flight', { trip_id, replace: true, out: { from: 'MUC', to: 'LIS', date: start, departs, arrives } })).content[0].text;
  assert.match(await own('18:30', '21:15'), /Fado night in Lisbon .*lands at 21:15/);
  assert.doesNotMatch(await own('10:00', '12:15'), /don't fit the flights/);
});
