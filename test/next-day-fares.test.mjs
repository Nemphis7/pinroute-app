// Weekly planner review, 21 Dec 2026: a fare whose flight lands the next day says so with "(+1)", like a flight chosen
// for a leg already does. The new trip's fare cards, the trip's ticket and the calendar all read that line, so an
// overnight "20:15 FRA → 12:07 AMM" no longer reads as landing the same day.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, connect, addDays, START } from './helpers.mjs';
import { withLandingDay } from '../src/app.mjs';
import { searchFlights } from '../src/providers/demo.mjs';

let srv, client;
const call = async (name, args) => { const r = await client.callTool({ name, arguments: args }); assert.ok(!r.isError, r.content?.[0]?.text); return r; };
const days = (a, b) => Math.round((Date.parse(`${String(b).slice(0, 10)}T00:00:00Z`) - Date.parse(`${String(a).slice(0, 10)}T00:00:00Z`)) / 864e5);
const OUT = addDays(START, 20), BACK = addDays(OUT, 14);

before(async () => {
  srv = await startServer();
  client = await connect(srv.url);
  await call('save_new_trip_draft', { country: 'Thailand', free_from: addDays(OUT, -3), free_until: addDays(BACK, 3), min_nights: 13, max_nights: 16, home_airports: ['FRA'] });
});
after(async () => { await client?.close(); srv?.server.close(); });

test('a line gets "(+N)" only when it gives both times and says nothing yet of a later day', () => {
  assert.equal(withLandingDay('QR 70, 21:10 FRA → 13:40 SGN', 1), 'QR 70, 21:10 FRA → 13:40 SGN (+1)');
  assert.equal(withLandingDay('QR 70, 21:10 FRA → 13:40 SGN (+1)', 1), 'QR 70, 21:10 FRA → 13:40 SGN (+1)', 'never twice');
  assert.equal(withLandingDay('21:10 FRA → 13:40+1 SGN', 1), '21:10 FRA → 13:40+1 SGN');
  assert.equal(withLandingDay('21:10 FRA → 13:40 SGN, next day', 1), '21:10 FRA → 13:40 SGN, next day');
  assert.equal(withLandingDay('9:10pm FRA → 1:40pm SGN', 1), '9:10pm FRA → 1:40pm SGN (+1)');
  assert.equal(withLandingDay('QR 70', 1), 'QR 70', 'no times, nothing to mark');
  assert.equal(withLandingDay('QR 70, 09:10 FRA → 13:40 MCT', 0), 'QR 70, 09:10 FRA → 13:40 MCT', 'same day');
  assert.equal(withLandingDay('QR 70, 21:10 FRA → 13:40 SGN', 12), 'QR 70, 21:10 FRA → 13:40 SGN', 'a landing day no flight takes is not written in');
});

test('fares Got a Plan finds itself: the flight out and the flight home each carry "(+1)" when they land the next day', async () => {
  const r = await call('scan_flight_deals', { country: 'Thailand', origin: 'FRA', depart: OUT, return: BACK });
  const deals = r.structuredContent.deals;
  assert.ok(deals.length >= 2, 'demo fares to look at');
  let later = 0;
  for (const x of deals) {
    const n = days(x.depart, x.arrive);
    if (n > 0) { later++; assert.match(x.out, new RegExp(`\\d\\d:\\d\\d BKK \\(\\+${n}\\)$`), `${x.out} lands on ${x.arrive}`); }
    else assert.doesNotMatch(x.out, /\(\+\d\)/, `${x.out} lands the day it leaves`);
    // The day the flight home lands, from the demo search itself: its clock can't tell, as a flight home with two long
    // changes can take more than a day (06:15 BKK → 07:28 FRA the next day), and the fare keeps only the day it leaves
    const [, dep] = /(\d\d:\d\d) BKK → \d\d:\d\d FRA/.exec(x.back);
    const { fares } = await searchFlights({ origin: x.from, destination: x.to, date: x.depart, returnDate: x.return, adults: x.adults });
    const same = fares.filter((f) => f.airline === x.airline && f.total === x.price && f.bounds[1].departs.slice(11, 16) === dep);
    assert.equal(same.length, 1, `the demo fare behind ${x.back}`);
    const home = days(same[0].bounds[1].departs, same[0].bounds[1].arrives);
    if (home > 0) assert.match(x.back, new RegExp(`FRA \\(\\+${home}\\)$`), `${x.back} lands ${home} day${home > 1 ? 's' : ''} later`);
    else assert.doesNotMatch(x.back, /\(\+\d\)/, `${x.back} lands the day it leaves`);
  }
  assert.ok(later > 0, 'Frankfurt to Bangkok: at least one fare lands the next day');
  // the trip planned from such a fare: its ticket line says it too, and the trip starts the day it lands
  const x = deals.find((y) => days(y.depart, y.arrive) > 0);
  const trip = (await call('start_trip_from_flight', { deal_id: x.id })).structuredContent;
  assert.match(trip.trip.ticket.out, /\(\+1\)$/);
  assert.equal(trip.trip.start, x.arrive);
});

test('fares the assistant saves: an out line without "(+1)" gets it from the day it lands', async () => {
  const deal = (out, arrive, price) => ({ from: 'FRA', to: 'BKK', depart: OUT, ...(arrive && { arrive }), return: BACK, price, currency: 'EUR', adults: 2, airline: 'Thai Airways', out, source: 'Kiwi.com' });
  const r = await call('save_flight_deals', { country: 'Thailand', deals: [
    deal('TG 921, 21:10 FRA → 13:40 BKK', addDays(OUT, 1), 1001),
    deal('TG 923, 21:10 FRA → 13:40 BKK (+1)', addDays(OUT, 1), 1002),
    deal('TG 925, 06:10 FRA → 22:40 BKK', null, 1003),
    deal('TG 927', addDays(OUT, 1), 1004),
  ] });
  const out = Object.fromEntries(r.structuredContent.deals.map((x) => [x.price, x.out]));
  assert.equal(out[1001], 'Thai Airways TG 921, 21:10 FRA → 13:40 BKK (+1)', 'named like every saved line, and the day it lands');
  assert.equal(out[1002], 'Thai Airways TG 923, 21:10 FRA → 13:40 BKK (+1)', 'not twice');
  assert.equal(out[1003], 'Thai Airways TG 925, 06:10 FRA → 22:40 BKK', 'lands the same day');
  assert.equal(out[1004], 'Thai Airways TG 927', 'no times to mark');
});

test('flights found for a leg: the lines the assistant reads carry "(+1)" too', async () => {
  const r = await call('search_flights', { origin: 'FRA', destination: 'BKK', date: OUT, adults: 2 });
  // each fare as its line should read it: "21:30 FRA → 14:38 BKK (+1) ·" for one landing the next day
  const want = r.structuredContent.fares.map((f) => { const b = f.bounds[0], n = days(b.departs, b.arrives); return `${b.departs.slice(11, 16)} FRA → ${b.arrives.slice(11, 16)} BKK${n > 0 ? ` (+${n})` : ''} ·`; });
  const lines = r.content[0].text.split('\n').filter((l) => / FRA → .* BKK/.test(l) && /^[A-Z]{3} \d/.test(l));
  assert.ok(lines.length >= 2, 'fare lines to read');
  for (const l of lines) assert.ok(want.some((w) => l.includes(w)), `the day it lands, as the fare has it: ${l}`);
  assert.ok(lines.some((l) => l.includes('(+1)')), 'Frankfurt to Bangkok: a fare that lands the next day');
});
