// What strangers ran into on routes through several countries, night rides and moved dates, on the server side (findings
// of 26 to 30 December 2026). What they saw in the planner is in ui-stranger-route.test.mjs.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, connect, START, addDays } from './helpers.mjs';
import { routePlaces } from '../src/places.mjs';
import { placeNames } from '../src/brief.mjs';
import { tripEvents } from '../src/calendar.mjs';
import { tripPage } from '../src/sharepage.mjs';
import { tripBudget } from '../src/budget.mjs';
import { tripCurrency } from '../src/discover.mjs';
import { getTrip, LOCAL } from '../src/store.mjs';
import { daysOnWay } from '../ui/flightline.js';
import { planDays } from '../ui/days.js';

let srv, client;
const call = async (name, args) => { const r = await client.callTool({ name, arguments: args }); assert.ok(!r.isError, r.content[0].text); return r; };
const make = async (args) => (await call('create_trip', { start: START, adults: 2, ...args })).structuredContent;
const S = (place, nights, iata, lat, lon) => ({ place, nights, iata, lat, lon });
before(async () => { srv = await startServer(); client = await connect(srv.url); });
after(async () => { await client?.close(); srv?.server.close(); });

test('a night train gets there the next morning: on its leg, in the calendar and in the day plan', async () => {
  const v = await make({ name: 'Night train', stops: [{ place: 'Bangkok', nights: 2, airport: 'BKK' }, { place: 'Chiang Mai', nights: 3, airport: 'CNX' }] }), leg = v.legs.find((l) => l.after === 0);
  await call('save_transport_options', { trip_id: v.trip.id, leg_key: leg.key, overland: true, options: [{ mode: 'train', operator: 'Thai Railways', depart: '18:40', arrive: '07:15', minutes: 755, price: 900, currency: 'THB' }] });
  const over = (await call('open_planner', { trip_id: v.trip.id })).structuredContent.legs.find((l) => l.after === 0);
  const r = await call('choose_transport', { trip_id: v.trip.id, leg_key: over.key, option: 0 }), l = r.structuredContent.legs.find((x) => x.after === 0);
  assert.equal(l.lands, addDays(l.date, 1));
  const trip = { id: 'trp_n', name: 'Night train', start: START, adults: 2, updated: `${START}T00:00:00Z`, marks: {}, stops: [S('Bangkok', 2, 'BKK', 13.75, 100.5), S('Chiang Mai', 3, 'CNX', 18.79, 98.98)],
    choices: { [over.key]: { ride: 'train', summary: 'Train with Thai Railways, 18:40 → 07:15', minutes: 755 } }, modes: { 'leg|BKK|CNX': true } };
  const { start, end } = tripEvents(trip).events.find((e) => /Train/.test(e.summary));
  assert.deepEqual([start, end].map((x) => String(x).slice(0, 8)), [l.date, l.lands].map((x) => x.replaceAll('-', '')), `${start} to ${end}`);
  // The clock alone says less than how long it takes: a bus tour of two nights lands two days on
  assert.deepEqual([daysOnWay(1120, 435, 755), daysOnWay(1120, 435), daysOnWay(540, 720, 180), daysOnWay(480, 600, 3000)], [1, 1, 0, 2]);
  const days = planDays({ place: 'Chiang Mai', arrive: l.date, nights: 3 }, [], { onWay: 1, departs: '18:40', arriveAt: '07:15', arriveBy: 'train' });
  assert.deepEqual(days.map((d) => d.tag).slice(0, 2), ['On the way · leaves 18:40', 'Arrive · arrives 07:15']);
  assert.deepEqual(days[0].open, [], 'nothing is planned in a town they are not in yet');
  // One night, spent on the way: they come and go on the same day
  const one = planDays({ place: 'Chiang Mai', arrive: l.date, nights: 1 }, [], { onWay: 1, departs: '18:40', arriveAt: '07:15', arriveBy: 'train', leaveAt: '18:00', leaveBy: 'ground', next: 'Pai' });
  assert.equal(one.at(-1).tag, 'Arrive · arrives 07:15 · Leave for Pai · departs 18:00');
  assert.equal(planDays({ place: 'Chiang Mai', arrive: l.date, nights: 1 }, [], { onWay: 1, arriveAt: '07:15', arriveBy: 'train', next: 'Pai' }).at(-1).tag, 'Arrive · arrives 07:15 · Leave for Pai');
});

test('a night bus saved with its departure and how long it takes ends the next morning in the calendar too', async () => {
  const v = await make({ name: 'Night bus', stops: [{ place: 'Bangkok', nights: 2, airport: 'BKK' }, { place: 'Chiang Mai', nights: 3, airport: 'CNX' }] }), id = v.trip.id;
  const leg = (x) => x.legs.find((l) => l.after === 0);
  const o = (await call('save_transport_options', { trip_id: id, leg_key: leg(v).key, overland: true, options: [{ mode: 'bus', operator: 'Sombat', depart: '20:00', minutes: 660, price: 600, currency: 'THB' }] })).structuredContent;
  const l = leg((await call('choose_transport', { trip_id: id, leg_key: leg(o).key, option: 0 })).structuredContent);
  const { start, end } = tripEvents(getTrip(LOCAL, id)).events.find((e) => /Bus/.test(e.summary));
  assert.deepEqual([l.lands, start, end], [addDays(l.date, 1), `${l.date.replaceAll('-', '')}T200000`, `${addDays(l.date, 1).replaceAll('-', '')}T070000`]);
});

test('a sight put on a day by hand stays on that day of its stay when the stay moves', async () => {
  const v = await make({ name: 'Moved picks', stops: [{ place: 'Ghent', nights: 2, airport: 'BRU' }, { place: 'Bruges', nights: 3, airport: 'OST' }] }), id = v.trip.id;
  await call('save_local_picks', { trip_id: id, place: 'Bruges', picks: [{ name: 'Belfry', kind: 'view', why: 'The view', source: 'blog', source_url: 'https://blog.example/b' }] });
  await call('plan_local_picks', { place: 'Bruges', choices: [{ name: 'Belfry', status: 'keep', date: addDays(START, 3) }] });
  const day = async () => (await call('open_planner', { trip_id: id })).structuredContent.picks.Bruges.find((p) => p.name === 'Belfry').date;
  assert.equal(await day(), addDays(START, 3));
  await call('set_nights', { trip_id: id, stop: 0, nights: 4 });
  assert.equal(await day(), addDays(START, 5), 'still the second day in Bruges');
  await call('update_trip', { trip_id: id, start: addDays(START, 7) });
  assert.equal(await day(), addDays(START, 12));
  // Another trip there on that day keeps it: picks belong to the person and the place
  const other = await make({ name: 'Bruges again', start: addDays(START, 11), stops: [{ place: 'Bruges', nights: 3, airport: 'OST' }] });
  await call('update_trip', { trip_id: id, start: addDays(START, 30) });
  assert.equal(await day(), addDays(START, 12));
  await call('delete_trip', { trip_id: other.trip.id });
});

test('a sight on the last day of a stay stays in it when a night is swapped with the stop before, there and back', async () => {
  const v = await make({ name: 'Swapped', stops: [{ place: 'Antwerp', nights: 2, airport: 'ANR' }, { place: 'Leuven', nights: 3, airport: 'BRU', lat: 50.88, lon: 4.7 }, { place: 'Namur', nights: 2, airport: 'CRL', lat: 50.47, lon: 4.87 }] }), id = v.trip.id;
  await call('save_local_picks', { trip_id: id, place: 'Leuven', picks: ['Town hall', 'Market'].map((name, i) => ({ name, kind: 'view', why: 'The view', source: 'blog', source_url: `https://blog.example/l${i}` })) });
  await call('plan_local_picks', { place: 'Leuven', choices: [{ name: 'Town hall', status: 'keep', date: addDays(START, 5) }, { name: 'Market', status: 'keep', date: addDays(START, 2) }] });
  const swap = async (nights) => Object.fromEntries((await call('set_nights', { trip_id: id, stop: 0, nights, swap_with_next: true })).structuredContent.picks.Leuven.map((p) => [p.name, p.date]));
  const before = { 'Town hall': addDays(START, 5), Market: addDays(START, 2) };
  assert.deepEqual([await swap(3), await swap(2)], [before, before]);
  // A night less and back again too
  const nights = async (n) => (await call('set_nights', { trip_id: id, stop: 1, nights: n })).structuredContent.picks.Leuven.find((p) => p.name === 'Town hall').date;
  assert.deepEqual([await nights(2), await nights(3)], [addDays(START, 5), addDays(START, 5)]);
});

test('the map offers places in every country the route goes through, and in none it only starts from', () => {
  const route = [S('Lima', 2, 'LIM', -12.05, -77.04), S('Cusco', 3, 'CUZ', -13.53, -71.97), S('La Paz', 2, 'LPB', -16.5, -68.15), S('San Pedro de Atacama', 3, 'CJC', -22.91, -68.2), S('Buenos Aires', 4, 'EZE', -34.6, -58.38)];
  const all = routePlaces({ id: 't', home: 'SYD', stops: route });
  assert.deepEqual([...all.countries].sort(), ['Argentina', 'Bolivia', 'Chile', 'Peru']);
  assert.ok(all.places.every((p) => p.from !== 'airport' || route.some((s) => Math.hypot(s.lat - p.lat, s.lon - p.lon) < 6)), 'with this many countries only what lies near the route');
  const car = routePlaces({ id: 't', stops: [S('Cologne', 0, 'CGN', 50.94, 6.96), S('Paris', 2, 'CDG', 48.85, 2.35), S('Cologne', 0, 'CGN', 50.94, 6.96)] });
  assert.deepEqual(car.countries, ['France']);
});

test('each ride is booked on a site that sells it', async () => {
  const v = await make({ name: 'Andes', stops: [{ place: 'Cusco', nights: 3, airport: 'CUZ' }, { place: 'Puno', nights: 2, airport: 'JUL' }] }), leg = v.legs.find((l) => l.after === 0);
  const r = await call('save_transport_options', { trip_id: v.trip.id, leg_key: leg.key, options: [{ mode: 'train', operator: 'PeruRail Titicaca', depart: '07:10', arrive: '17:50', price: 220, currency: 'USD' }, { mode: 'bus', operator: 'Turismo Mer', depart: '07:00', arrive: '17:00', price: 60, currency: 'USD' }] });
  const rides = r.structuredContent.legs.find((l) => l.after === 0).rides, site = (m) => rides.find((o) => o.mode === m).book.site;
  assert.equal(site('train'), 'PeruRail');
  assert.notEqual(site('bus'), 'PeruRail', 'the train company has no bus tickets');
});

test('place names in the words are told apart', () => {
  assert.deepEqual(placeNames('Three weeks in October: Rome, Florence, Venice and the Amalfi Coast', []), ['Rome', 'Florence', 'Venice', 'Amalfi Coast']);
  assert.ok(placeNames('A weekend in St. Louis with the kids', []).includes('St. Louis'));
  assert.deepEqual(placeNames('Rio de Janeiro and Salvador for two weeks', []), ['Rio de Janeiro', 'Salvador']);
  assert.deepEqual(placeNames('Two weeks from Rio de Janeiro to La Paz', []), ['La Paz'], 'where they start from is no place to go to');
});

test('a town the list does not know: the reply says that the main city is only a guess', async () => {
  await call('plan_new_trip', { reset: true, country: 'United States', wishes: 'A weekend in Chattanooga, we drive', free_from: START, free_until: addDays(START, 3), min_nights: 2, max_nights: 3, adults: 2 });
  const r = await call('start_trip_without_flights', { country: 'United States' });
  assert.match(r.content[0].text, /is only United States's main city: if their wishes name another place, put the trip there first \(update_trip with that stop\)/);
});

test('the calendar counts the places slept at, and the drive on from the airport stands after the flight', () => {
  const trip = { id: 'trp_x', name: 'Lapland', start: START, adults: 2, home: 'HAM', selfDrive: false, around: 'car', updated: `${START}T00:00:00Z`,
    ticket: { from: 'HAM', to: 'KTT', depart: START, arrive: START, return: addDays(START, 6) }, choices: {}, marks: {},
    stops: [S('Kittilä', 0, 'KTT', 67.7, 24.85), S('Levi', 3, 'KTT', 67.8, 24.81), S('Inari', 3, 'IVL', 68.9, 27.03), S('Kittilä', 0, 'KTT', 67.7, 24.85)] };
  const out = `out|HAM|KTT|${START}`;
  trip.choices[out] = { kind: 'flight', summary: 'AY 1422, 10:05 HAM → 15:40 KTT', price: 300, currency: 'EUR' };
  const { events } = tripEvents(trip, {}, { share: true }), of = (re) => events.findIndex((e) => re.test(e.summary));
  assert.match(events.find((e) => /Levi/.test(e.summary) && /📍/.test(e.summary)).description, /^Stop 1 of 2 on "Lapland": 3 nights/);
  assert.ok(of(/^✈️ Flight/) < of(/Kittilä → Levi/), events.map((e) => e.summary).join(' | '));
  assert.ok(of(/Kittilä → Levi/) < of(/📍 Levi/), 'and the stay after both');
  assert.match(tripPage(trip, {}, { url: 'https://x.example/trip/abc' }), /Levi/);
});

test('a trip without a price is counted in the traveller\'s own currency, and what is left adds up with the total', () => {
  assert.deepEqual([tripCurrency('United States', 'Japan'), tripCurrency('Germany', 'United States'), tripCurrency(null, 'United States'), tripCurrency(null, 'Peru')], ['USD', 'EUR', 'USD', 'EUR']);
  assert.equal(tripBudget({ usual: 'USD' }).currency, 'USD');
  const stay = (price) => ({ key: `stay|A|${price}`, place: 'A', nights: 2, checkin: START, chosen: { name: 'Inn', price, currency: 'EUR' } });
  const b = tripBudget({ stays: [stay(1234.5)], target: 2000, targetCurrency: 'EUR' });
  assert.equal(b.target.left + Math.round(b.totals[0].total), 2000);
  assert.equal(b.target.over, false);
});
