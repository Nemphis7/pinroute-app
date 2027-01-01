// What a trip costs, and what is booked: flights, ferries and drives, hotels and activities added up per currency and
// per person, following every pick, booking and price paid; activities saved on a trip with their confirmation.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, connect, THAILAND_TRIP, START, addDays, KBV_BKK } from './helpers.mjs';
import { tripBudget, budgetLine, convert } from '../src/budget.mjs';
import { tripEvents } from '../src/calendar.mjs';
import { withRef } from '../ui/note.js';

let srv, client, trip;
const call = async (name, args) => client.callTool({ name, arguments: args });
before(async () => {
  srv = await startServer();
  client = await connect(srv.url);
  trip = (await call('create_trip', { ...THAILAND_TRIP, budget: 3000 })).structuredContent;
});
after(async () => { await client.close(); srv.server.close(); });

test('a new trip costs nothing yet and says what is still to pick', () => {
  const b = trip.budget;
  assert.deepEqual(b.totals, []);
  assert.equal(b.adults, 2);
  assert.equal(b.open.hotels, 7);
  assert.ok(b.open.flights >= 1 && b.open.transfers >= 1);
  assert.deepEqual(b.target, { amount: 3000, currency: 'EUR', left: 3000, over: false });
});

test('picks add up per currency and per person; booked and paid prices count', async () => {
  const hop = trip.legs.find((l) => l.mode !== 'flight');
  await call('choose_flight', { trip_id: trip.trip.id, leg_key: KBV_BKK, summary: 'Thai AirAsia FD 3104, 11:40 KBV → 12:55 DMK', price: 120, currency: 'EUR' });
  const [bkk, sok] = trip.stays;
  await call('choose_stay', { trip_id: trip.trip.id, stay_key: bkk.key, name: 'Riva Surya', price: 140, currency: 'EUR', booked: true, note: 'Confirmation 4471' });
  await call('choose_stay', { trip_id: trip.trip.id, stay_key: sok.key, name: 'Our Jungle House', currency: 'THB' });
  let r = await call('mark_leg', { trip_id: trip.trip.id, leg_key: hop.key, booked: true, note: 'Booking reference 12GO-77', price: 1800, currency: 'thb' });
  assert.ok(!r.isError, r.content[0].text);
  const leg = r.structuredContent.legs.find((l) => l.key === hop.key);
  assert.deepEqual([leg.booked, leg.note, leg.paid], [true, 'Booking reference 12GO-77', { price: 1800, currency: 'THB', heads: 2 }]);
  let b = r.structuredContent.budget;
  const eur = b.totals.find((t) => t.currency === 'EUR'), thb = b.totals.find((t) => t.currency === 'THB');
  assert.deepEqual([eur.total, eur.booked, eur.flights, eur.hotels, eur.perPerson, eur.toPay], [260, 140, 120, 140, 130, 120]);
  assert.deepEqual([thb.total, thb.booked, thb.transfers], [1800, 1800, 1800]);
  assert.equal(b.unpriced, 1, 'the jungle house has no price yet');
  assert.equal(b.open.hotels, 5);
  // The baht count toward the budget at the fixed approximate rate (THB 1,800 is about EUR 49)
  assert.deepEqual(b.target, { amount: 3000, currency: 'EUR', left: 2691, over: false, approx: true, converted: [{ currency: 'THB', total: 1800, value: 49 }], ratesOf: b.target.ratesOf });
  assert.match(r.content[0].text, /Cost so far: EUR 260 \(EUR 130 per person\), EUR 140 of it booked \+ THB 1,800/);
  assert.match(r.content[0].text, /Budget EUR 3,000: about EUR 2,691 left \(THB 1,800 counted as about EUR 49, at fixed approximate rates\)/);
  // Marking it not booked keeps the leg's note but drops the price paid
  r = await call('mark_leg', { trip_id: trip.trip.id, leg_key: hop.key, booked: false });
  assert.equal(r.structuredContent.legs.find((l) => l.key === hop.key).paid, null);
  assert.equal(r.structuredContent.budget.totals.find((t) => t.currency === 'THB'), undefined);
  const bad = await call('mark_leg', { trip_id: trip.trip.id, leg_key: hop.key, booked: true, price: 10 });
  assert.ok(bad.isError);
});

test('activities: saved at a stop, booked with a confirmation, in the cost and the calendar, removed again', async () => {
  const id = trip.trip.id;
  const day = addDays(START, 3);                       // in Khao Lak
  let r = await call('save_activity', { trip_id: id, place: 'khao lak', name: 'Similan Islands snorkel day', date: day, time: '07:30', price: 190, currency: 'EUR', link: 'https://www.getyourguide.com/x' });
  assert.ok(!r.isError, r.content[0].text);
  let a = r.structuredContent.outings[0];
  assert.deepEqual([a.place, a.name, a.date, a.booked, a.price], ['Khao Lak', 'Similan Islands snorkel day', day, false, 190]);
  // Booking it later keeps what was saved
  r = await call('save_activity', { trip_id: id, place: 'Khao Lak', name: 'Similan Islands snorkel day', booked: true, confirmation: 'GYG-88A' });
  a = r.structuredContent.outings[0];
  assert.deepEqual([r.structuredContent.outings.length, a.booked, a.confirmation, a.price, a.time], [1, true, 'GYG-88A', 190, '07:30']);
  const eur = r.structuredContent.budget.totals.find((t) => t.currency === 'EUR');
  assert.deepEqual([eur.activities, eur.total, eur.booked], [190, 450, 330]);
  assert.match(r.content[0].text, /confirmation GYG-88A/);

  const wrongDay = await call('save_activity', { trip_id: id, place: 'Khao Lak', name: 'Elephant sanctuary', date: START });
  assert.ok(wrongDay.isError);
  assert.match(wrongDay.content[0].text, /not during the stay/);
  assert.ok((await call('save_activity', { trip_id: id, place: 'Chiang Mai', name: 'Cooking class' })).isError);
  assert.ok((await call('save_activity', { trip_id: id, place: 'Khao Lak', name: 'X', price: 5 })).isError, 'a price needs its currency');

  const { events } = tripEvents({ ...THAILAND_TRIP, id: 'trp_x', activities: { k: { place: 'Khao Lak', name: 'Similan Islands snorkel day', date: day, time: '07:30', booked: true, confirmation: 'GYG-88A', price: 190, currency: 'EUR' } } });
  const ev = events.find((e) => e.summary.includes('Similan'));
  assert.ok(ev && /Booked, confirmation GYG-88A/.test(ev.description) && !ev.allDay);

  r = await call('clear_activity', { trip_id: id, place: 'Khao Lak', name: 'similan islands snorkel day' });
  assert.ok(!r.isError);
  assert.deepEqual(r.structuredContent.outings, []);
  assert.match(r.content[0].text, /marked booked/);
});

test('a number or a price saved by mistake is taken out: null and an empty text clear it, what is not sent stays', async () => {
  const t = (await call('create_trip', THAILAND_TRIP)).structuredContent, id = t.trip.id, hop = t.legs.find((l) => l.mode !== 'flight').key;
  const seen = (r) => { assert.ok(!r.isError, r.content[0].text); return r.structuredContent; };
  const mark = async (more) => { const l = seen(await call('mark_leg', { trip_id: id, leg_key: hop, booked: true, ...more })).legs.find((x) => x.key === hop); return [l.booked, l.note, l.paid && l.paid.price]; };
  const act = async (more) => { const v = seen(await call('save_activity', { trip_id: id, place: 'Khao Lak', name: 'Similan Islands snorkel day', ...more })), a = v.outings[0]; return [a.booked, a.confirmation, a.price, a.currency, a.time, a.heads, v.budget.totals.length]; };
  assert.deepEqual(await mark({ note: 'Leaves 14:30', price: 48, currency: 'EUR' }), [true, 'Leaves 14:30', 48]);
  assert.deepEqual(await mark({ price: null }), [true, 'Leaves 14:30', null], 'the note stays');
  assert.deepEqual(await mark({ note: '' }), [true, null, null]);
  assert.deepEqual(await act({ time: '07:30', price: 60, currency: 'EUR', booked: true, confirmation: 'WRONG-1' }), [true, 'WRONG-1', 60, 'EUR', '07:30', 2, 1]);
  seen(await call('update_trip', { trip_id: id, adults: 3 }));
  assert.deepEqual(await act({ price: null }), [true, 'WRONG-1', null, null, '07:30', 2, 0], 'out of the total; the booking is still for the two it was made for');
  assert.deepEqual(await act({ confirmation: '' }), [true, null, null, null, '07:30', 2, 0]);
  // In the note of a leg or a hotel the number goes and comes without the rest: the calendar reads the departure time there
  const note = 'Leaves 14:30, arrives 17:20', both = withRef(note, 'CP-5521', 120);
  assert.deepEqual([both, withRef(both, 'CP-5522', 120), withRef(both, '', 120), withRef('Confirmation CP-5521', '', 120)], [`Confirmation CP-5521, ${note}`, `Confirmation CP-5522, ${note}`, note, '']);
});

test('an activity left on a day outside its stay after the dates move asks for a new day, then is moved', async () => {
  const id = trip.trip.id;
  const day = addDays(START, 3);                       // Khao Lak, START+2 to START+4
  await call('save_activity', { trip_id: id, place: 'Khao Lak', name: 'Similan Islands snorkel day', date: day, booked: true });
  let r = await call('set_nights', { trip_id: id, stop: 0, nights: 3 });   // two more nights in Bangkok: Khao Lak from START+4
  let a = r.structuredContent.outings.find((x) => x.name === 'Similan Islands snorkel day');
  assert.deepEqual(a.moved, { arrive: addDays(START, 4), depart: addDays(START, 6), to: addDays(START, 5) });   // the 2nd day of the stay, as before
  assert.match(r.content[0].text, new RegExp(`Similan Islands snorkel day in Khao Lak \\(saved for ${day}, marked booked; the stay is now ${addDays(START, 4)} to ${addDays(START, 6)}, and ${addDays(START, 5)} is the same day of the stay: save_activity with that date moves it\\)`));
  assert.match(r.content[0].text, /airline, hotel or activity provider/);
  assert.ok(!tripEvents({ ...THAILAND_TRIP, id: 'trp_y', stops: THAILAND_TRIP.stops.map((x, i) => (i ? x : { ...x, nights: 3 })), activities: { k: { place: 'Khao Lak', name: 'Similan Islands snorkel day', date: day } } })
    .events.some((e) => e.summary.includes('Similan')), 'the calendar leaves out a day outside the stay');
  // A day in the new stay clears it
  r = await call('save_activity', { trip_id: id, place: 'Khao Lak', name: 'Similan Islands snorkel day', date: addDays(START, 5) });
  a = r.structuredContent.outings.find((x) => x.name === 'Similan Islands snorkel day');
  assert.equal(a.moved, null);
  assert.doesNotMatch(r.content[0].text, /Similan.*need a new pick|need a new pick.*Similan/);
  // Back to how the trip was, for the tests after this one
  await call('set_nights', { trip_id: id, stop: 0, nights: 1 });
  await call('clear_activity', { trip_id: id, place: 'Khao Lak', name: 'Similan Islands snorkel day' });
});

test('the budget moves with the trip budget set or cleared', async () => {
  let r = await call('update_trip', { trip_id: trip.trip.id, budget: 200 });
  assert.equal(r.structuredContent.budget.target.over, true);
  assert.match(budgetLine(r.structuredContent.budget), /EUR 200: EUR 60 over/);
  r = await call('update_trip', { trip_id: trip.trip.id, budget: 0 });
  assert.equal(r.structuredContent.budget.target, null);
  assert.equal(r.structuredContent.trip.budget, null);
});

test('the flight home of a return fare counts once, on the way out', () => {
  const b = tripBudget({ adults: 2, legs: [
    { key: 'a', mode: 'flight', from: 'FRA', to: 'BKK', date: START, chosen: { price: 900, currency: 'EUR', part: 'out' }, booked: true },
    { key: 'b', mode: 'flight', from: 'BKK', to: 'FRA', date: addDays(START, 9), chosen: { price: 0, currency: 'EUR', part: 'return' }, booked: true },
  ] });
  assert.deepEqual([b.totals[0].total, b.totals[0].perPerson, b.unpriced], [900, 450, 0]);
  assert.equal(b.lines[1].inFare, true);
});

test('what was paid for a return fare counts once, whichever of its flights it was typed on', () => {
  const paid = (price) => ({ price, currency: 'EUR' });
  const sum = (out, home) => tripBudget({ adults: 2, legs: [
    { key: 'o', mode: 'flight', from: 'FRA', to: 'BKK', booked: true, chosen: { price: 2800, currency: 'EUR', part: 'out' }, ...(out && { paid: paid(out) }) },
    { key: 'h', mode: 'flight', from: 'BKK', to: 'FRA', booked: true, chosen: { price: 0, currency: 'EUR', part: 'return' }, ...(home && { paid: paid(home) }) }] });
  for (const [out, home, total] of [[null, 2700, 2700], [2700, null, 2700], [2700, 2700, 2700], [1400, 1300, 2700]]) {
    const b = sum(out, home);
    assert.deepEqual([b.totals[0].total, b.totals[0].booked, b.unpriced], [total, total, 0], `${out} out, ${home} home`);
  }
});

test('a leg by their own car has nothing to pay: not "in the return fare", not a pick without a price', () => {
  const b = tripBudget({ adults: 2, legs: [
    { key: 'a', mode: 'road', fromName: 'Köln', toName: 'Paris', date: START, selfDrive: true },
    { key: 'b', mode: 'road', fromName: 'Paris', toName: 'Reims', date: addDays(START, 2), selfDrive: true, chosen: { price: 60, currency: 'EUR' } },
  ] });
  assert.deepEqual(b.lines.map((x) => [x.inFare, !!x.byCar, x.price, x.state]), [[false, true, null, 'chosen'], [false, false, 60, 'chosen']]);
  assert.deepEqual([b.unpriced, b.open.transfers], [0, 0]);
});

test('prices in several currencies come to one approximate sum in the budget\'s, or in the one most of it is priced in', () => {
  const flight = { key: 'a', mode: 'flight', from: 'SYD', to: 'LIM', date: START, chosen: { price: 2856, currency: 'USD' }, booked: true };
  const bus = (price, currency) => ({ key: currency, mode: 'road', fromName: 'Lima', toName: 'Cusco', date: addDays(START, 3), chosen: { price, currency } });
  const stay = (price, currency) => ({ key: `stay|${currency}`, place: 'Lima', checkin: START, checkout: addDays(START, 3), chosen: { name: 'Casa', price, currency } });
  const parts = { adults: 2, legs: [flight, bus(300, 'PEN')], stays: [stay(2652, 'PEN')], target: 16000, targetCurrency: 'AUD' };
  const b = tripBudget(parts), aud = (n, c) => convert(n, c, 'AUD');
  assert.deepEqual(b.sum, { currency: 'AUD', total: Math.round(aud(2856, 'USD') + aud(2952, 'PEN')), perPerson: Math.round((aud(2856, 'USD') + aud(2952, 'PEN')) / 2), approx: true });
  assert.equal(b.target.left, 16000 - b.sum.total);
  assert.match(budgetLine(b), /Cost so far: PEN 2,952 .* \+ USD 2,856 .*, about AUD 5,\d{3} in all \(AUD 2,\d{3} per person\) at fixed approximate rates\..*Budget AUD 16,000: about AUD 10,\d{3} left/);
  // Without a budget: the currency most of it is priced in
  const free = tripBudget({ ...parts, target: null, targetCurrency: null });
  assert.deepEqual([free.sum.currency, free.currency, free.target], ['PEN', 'PEN', null]);
  // One currency is itself, not "about"
  assert.equal(tripBudget({ legs: [flight], adults: 2 }).sum, undefined);

  // Cuban pesos have no rate worth the name: named beside the sum, and what is left of the budget isn't claimed to be known
  const odd = tripBudget({ ...parts, stays: [stay(2652, 'PEN'), stay(9000, 'CUP')] });
  assert.deepEqual([odd.sum.total, odd.sum.uncounted], [b.sum.total, [{ currency: 'CUP', total: 9000 }]]);
  assert.match(budgetLine(odd), /in all .* at fixed approximate rates, without CUP 9,000 \(no rate\)\..*Budget AUD 16,000: at least about AUD 5,\d{3} of it spent/);
  assert.doesNotMatch(budgetLine(odd), / left/);
  // Most of it in a currency without a rate: the sum is in one that has one. With none at all nothing is converted, so nothing is "about"
  assert.equal(tripBudget({ legs: [flight], stays: [stay(9000, 'CUP'), stay(100, 'CUP')] }).sum.currency, 'USD');
  const none = tripBudget({ stays: [stay(9000, 'CUP'), stay(100, 'MMK')] });
  assert.deepEqual([none.sum.total, none.sum.approx, none.sum.uncounted], [9000, undefined, [{ currency: 'MMK', total: 100 }]]);
  assert.doesNotMatch(budgetLine(none), /about|in all/);
});

test('something free in another currency is no second currency, and a price for another number of travellers no share for each', () => {
  const stay = { key: 'a', place: 'Lima', checkin: START, checkout: addDays(START, 3), chosen: { name: 'Casa', price: 300, currency: 'EUR', heads: 2 } }, walk = { key: 'b', place: 'Lima', name: 'Free walk', price: 0, currency: 'USD', heads: 2 };
  const b = tripBudget({ stays: [stay], outings: [walk], adults: 2 });
  assert.deepEqual([b.totals.map((t) => t.currency), b.sum], [['EUR'], undefined]);
  assert.match(budgetLine(b), /^ Cost so far: EUR 300 \(EUR 150 per person\)\./);
  assert.deepEqual(tripBudget({ outings: [walk], adults: 2 }).totals.map((t) => [t.currency, t.total]), [['USD', 0]], 'all of it free is still a cost of nothing');
  assert.match(budgetLine(tripBudget({ stays: [stay], outings: [walk], adults: 3 })), /^ Cost so far: EUR 300\. 1 of these prices is for another number of travellers than 3\./);
});
