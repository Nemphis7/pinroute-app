// A trip that is off: deleting it cancels nothing the traveller booked, and the booking numbers go with it, so the
// question before and the reply after name what is booked and still ahead.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { build } from 'esbuild';
import { startServer, connect, addDays, START, shortDay } from './helpers.mjs';
import { stillBooked, calledOffNote } from '../src/stillbooked.mjs';
import * as store from '../src/store.mjs';

let chromium = null;
try { ({ chromium } = createRequire(import.meta.url)('playwright')); } catch { /* optional */ }
const skip = !chromium && 'Playwright not installed';

let srv, client, browser;
before(async () => {
  let hostJs = '';
  if (chromium) hostJs = (await build({ entryPoints: [new URL('./host/host.js', import.meta.url).pathname], bundle: true, format: 'iife', platform: 'browser', write: false })).outputFiles[0].text;
  srv = await startServer((app) => {
    app.get('/__host', (req, res) => res.type('html').send('<!doctype html><meta charset="utf-8"><body style="margin:0"><script src="/__host.js"></script>'));
    app.get('/__host.js', (req, res) => res.type('js').send(hostJs));
  });
  client = await connect(srv.url);
  if (chromium) browser = await chromium.launch();
});
after(async () => { await browser?.close(); await client.close(); srv.server.close(); });
const call = async (name, args = {}) => { const r = await client.callTool({ name, arguments: args }); assert.ok(!r.isError, r.content?.[0]?.text); return r; };
const TOMORROW = addDays(new Date().toISOString().slice(0, 10), 1);

// Lisbon and Porto from Frankfurt: the flight out, the first hotel and a tour booked; the rest picked or open
async function portugal(name = 'Portugal in spring') {
  const { trip, legs, stays } = (await call('create_trip', { name, start: START, adults: 2, home_airport: 'FRA', stops: [{ place: 'Lisbon', nights: 3, airport: 'LIS' }, { place: 'Porto', nights: 2, airport: 'OPO' }] })).structuredContent;
  const id = trip.id, out = legs.find((l) => l.kind === 'out');
  await call('mark_leg', { trip_id: id, leg_key: out.key, booked: true, note: 'Booking reference XK4T9P' });
  await call('choose_stay', { trip_id: id, stay_key: stays[0].key, name: 'Casa Amora', price: 420, currency: 'EUR', booked: true, note: 'free cancellation until 2 days before' });
  await call('choose_stay', { trip_id: id, stay_key: stays[1].key, name: 'Torel Avantgarde', price: 300, currency: 'EUR' });
  await call('save_activity', { trip_id: id, place: 'Porto', name: 'Douro river cruise', date: addDays(START, 4), booked: true, confirmation: 'GYG-55123' });
  return { id, out };
}

test('deleting a trip names what was booked for it, with its day and number, and nothing that was only picked', async () => {
  const { id } = await portugal();
  const list = (await call('open_planner', { trip_id: id })).structuredContent.trip.bookings;
  assert.deepEqual(list, [
    { name: 'Flight Frankfurt am Main → Lisbon', date: START, note: 'Booking reference XK4T9P' },
    { name: 'Casa Amora, Lisbon', date: START, until: addDays(START, 3), note: 'free cancellation until 2 days before' },
    { name: 'Douro river cruise, Porto', date: addDays(START, 4), note: 'confirmation GYG-55123' },
  ]);
  const r = await call('delete_trip', { trip_id: id }), said = r.content[0].text;
  assert.match(said, /^Deleted the trip "Portugal in spring" \(trp_[\w-]+\)\. Deleting it cancelled none of its bookings\. Marked booked and still ahead: /);
  assert.ok(said.includes(`Flight Frankfurt am Main → Lisbon on ${START} [Booking reference XK4T9P]; Casa Amora, Lisbon (${START} to ${addDays(START, 3)}) [free cancellation until 2 days before]; Douro river cruise, Porto on ${addDays(START, 4)} [confirmation GYG-55123].`), said);
  assert.doesNotMatch(said, /Torel/, 'a hotel only picked has nothing to cancel');
  assert.equal(r.structuredContent.deleted, id);
  assert.ok(said.endsWith(r.structuredContent.note), 'the planner gets the same words to pass on');
});

test('a trip with nothing booked is deleted without a word more', async () => {
  const id = (await call('create_trip', { name: 'Short', start: START, adults: 1, stops: [{ place: 'Porto', nights: 2 }] })).structuredContent.trip.id;
  const v = (await call('open_planner', { trip_id: id })).structuredContent;
  assert.equal(v.trip.bookings, undefined);
  const r = await call('delete_trip', { trip_id: id });
  assert.equal(r.content[0].text, `Deleted the trip "Short" (${id}).`);
  assert.deepEqual(r.structuredContent, { deleted: id });
});

test('bookings left on their old days are named with those days', async () => {
  const { id } = await portugal();
  const { stays } = (await call('open_planner', { trip_id: id })).structuredContent;
  await call('save_activity', { trip_id: id, place: 'Porto', name: 'Douro river cruise', booked: false });
  // the second hotel, booked, then a night more in Lisbon: its booking is still for the old nights
  await call('choose_stay', { trip_id: id, stay_key: stays[1].key, name: 'Torel Avantgarde', booked: true, note: 'PIN 4471' });
  await call('set_nights', { trip_id: id, stop: 0, nights: 4 });
  const said = (await call('delete_trip', { trip_id: id })).content[0].text;
  assert.match(said, new RegExp(`Casa Amora, Lisbon \\(${START} to ${addDays(START, 3)}\\)`));
  assert.match(said, new RegExp(`Torel Avantgarde, Porto \\(${addDays(START, 3)} to ${addDays(START, 5)}\\) \\[PIN 4471\\]`));
});

test('a ride booked for its old day is named, with or without the ride saved', async () => {
  const trip = async () => { const { id } = await portugal(); return [id, (await call('open_planner', { trip_id: id })).structuredContent.legs.find((l) => l.after === 0)]; };
  const day = addDays(START, 3), line = new RegExp(`Lisbon → Porto on ${day} \\[CP ref 88XYZ\\]`);
  // only marked booked, the way the planner's "Mark booked" does it
  const [a, leg] = await trip();
  await call('mark_leg', { trip_id: a, leg_key: leg.key, booked: true, note: 'CP ref 88XYZ' });
  await call('set_nights', { trip_id: a, stop: 0, nights: 4 });
  assert.match((await call('delete_trip', { trip_id: a })).content[0].text, line);
  // a ride chosen and booked, then kept for the new day: the booking itself is still for the old one
  const [b] = await trip();
  await call('save_transport_options', { trip_id: b, leg_key: leg.key, options: [{ mode: 'train', operator: 'CP', departs: '09:30', arrives: '12:40' }] });
  await call('choose_transport', { trip_id: b, leg_key: leg.key, option: 0 });
  await call('mark_leg', { trip_id: b, leg_key: leg.key, booked: true, note: 'CP ref 88XYZ' });
  await call('set_nights', { trip_id: b, stop: 0, nights: 4 });
  await call('choose_transport', { trip_id: b, leg_key: leg.key.replace(day, addDays(day, 1)), same_ride: true });
  assert.match((await call('delete_trip', { trip_id: b })).content[0].text, line);
  // a train booked, then a flight picked for the new day: what they hold for the old one is still the train
  const [c] = await trip();
  await call('mark_leg', { trip_id: c, leg_key: leg.key, booked: true, note: 'CP ref 88XYZ' });
  await call('set_nights', { trip_id: c, stop: 0, nights: 4 });
  await call('choose_flight', { trip_id: c, leg_key: leg.key.replace(day, addDays(day, 1)), summary: 'TAP TP1950, 09:00-10:00', price: 90, currency: 'EUR' });
  assert.match((await call('delete_trip', { trip_id: c })).content[0].text, new RegExp(`Train Lisbon → Porto on ${day} \\[CP ref 88XYZ\\]`));
});

test('a place whose name has a | in it keeps its day, and the planner its question', async () => {
  const { trip, legs } = (await call('create_trip', { name: 'Huts', start: START, adults: 1, stops: [{ place: 'Wanderhof | Oberdorf', nights: 1 }, { place: 'Xyzzy Hut', nights: 1 }] })).structuredContent;
  await call('mark_leg', { trip_id: trip.id, leg_key: legs[0].key, booked: true, note: 'Taxi 12' });
  const { bookings } = (await call('open_planner', { trip_id: trip.id })).structuredContent.trip;
  assert.deepEqual(bookings.map((b) => [b.date, b.note]), [[addDays(START, 1), 'Taxi 12']]);
  await call('delete_trip', { trip_id: trip.id });
});

test('a trip with damaged bookings is still listed and deleted', async () => {
  const { id } = await portugal('Damaged'), other = (await portugal('Healthy')).id;
  const t = store.getTrip(store.LOCAL, id);
  const bad = store.putTrip(store.LOCAL, { ...t, activities: { a: { place: 'Porto', booked: true }, b: { place: 'Porto', booked: true } }, stays: { x: { booked: true }, y: { booked: true } } });
  assert.throws(() => stillBooked(bad));
  const home = (await call('open_planner', {})).structuredContent;
  assert.deepEqual(home.trips.map((x) => [x.name, x.bookings?.length]).sort(), [['Damaged', undefined], ['Healthy', 3]]);
  assert.match((await call('delete_trip', { trip_id: id })).content[0].text, /^Deleted the trip "Damaged"/);
  await call('delete_trip', { trip_id: other });
});

test('what is over, a drive in one\'s own car and a booking without a day', () => {
  const at = (n) => addDays('2027-05-01', n);
  const trip = { id: 't', name: 'T', start: at(0), adults: 2, stops: [{ place: 'Lisbon', nights: 3, iata: 'LIS', lat: 38.72, lon: -9.14 }, { place: 'Porto', nights: 2, iata: 'OPO', lat: 41.15, lon: -8.61 }],
    stays: { [`stay|Lisbon|${at(0)}|${at(3)}`]: { name: 'Casa Amora', booked: true }, [`stay|Porto|${at(3)}|${at(5)}`]: { name: 'Torel', booked: true } },
    marks: { [`leg|LIS|OPO|${at(3)}`]: { booked: true, drive: true, note: null } },
    activities: { a: { place: 'Lisbon', name: 'Tram tour', date: at(1), booked: true }, b: { place: 'Porto', name: 'Port tasting', date: null, booked: true } } };
  const names = (today, t = trip) => stillBooked(t, today).map((b) => b.name);
  assert.deepEqual(names(at(-9)), ['Casa Amora, Lisbon', 'Tram tour, Lisbon', 'Torel, Porto', 'Port tasting, Porto'], 'by day, one without a day last');
  assert.deepEqual(names(at(4)), ['Torel, Porto', 'Port tasting, Porto'], 'under way: only what is still ahead');
  assert.deepEqual(names(at(9)), [], 'a trip that is over');
  const rental = { ...trip, marks: { [`leg|LIS|OPO|${at(3)}`]: { booked: true, drive: true, note: 'Rental car, ref 88121' } } };
  assert.ok(stillBooked(rental, at(-9)).some((b) => b.note === 'Rental car, ref 88121' && b.date === at(3)), 'a rental car has a number, and is cancelled like the rest');
  const paid = { ...trip, marks: { [`leg|LIS|OPO|${at(3)}`]: { booked: true, drive: true, note: null, paid: { price: 310, currency: 'EUR' } } } };
  assert.ok(names(at(-9), paid).some((n) => n.endsWith('Lisbon → Porto')), 'nor is one that was paid for a drive of their own');
  // Friends or their own flat is settled, not booked; with a number of its own it is a booking like any other
  const own = (note) => names(at(-9), { ...trip, stays: { [`stay|Porto|${at(3)}|${at(5)}`]: { name: "Ana's flat", booked: true, source: 'Own place', note } } });
  assert.ok(!own(null).includes("Ana's flat, Porto"), 'nothing was booked with friends');
  assert.ok(own('Booking reference HX7K2P').includes("Ana's flat, Porto"));
  // The word is the way the leg went when it was marked, and the kind of the ride chosen
  const ride = (mark, choice) => stillBooked({ ...trip, stays: {}, activities: {}, marks: { [`leg|LIS|OPO|${at(3)}`]: { booked: true, ...mark } }, ...(choice && { choices: { [`leg|LIS|OPO|${at(3)}`]: choice } }) }, at(-9)).map((b) => b.name);
  assert.deepEqual(ride({ mode: 'train' }), ['Train Lisbon → Porto']);
  assert.deepEqual(ride({ mode: 'flight' }), ['Flight Lisbon → Porto']);
  assert.deepEqual(ride({ mode: 'train' }, { ride: 'bus', summary: 'Bus, Rede Expressos, Lisbon → Porto' }), ['Bus Lisbon → Porto']);
  assert.deepEqual(ride({ mode: 'road' }, { ride: 'combined', summary: 'Combined ride, Lisbon → Porto', word: 'Combined ride' }), ['Combined ride Lisbon → Porto'], 'no ferry on land');
  // Without dates the days are stand-ins: none is said, and none is over
  assert.deepEqual(stillBooked({ ...trip, undated: true }, '2030-01-01').map((b) => b.date), [null, null, null, null]);
  assert.equal(calledOffNote([]), '');
});

test('a night flight out is named on the evening it leaves', async () => {
  const id = (await call('add_booked_flight', { out: { from: 'FRA', to: 'BKK', date: START, departs: '22:00', arrives: '14:00', arrive_date: addDays(START, 1), number: 'LH 772' }, nights: 7, booking_ref: 'NIGHT1' })).structuredContent.trip.id;
  const said = (await call('delete_trip', { trip_id: id })).content[0].text;
  assert.match(said, new RegExp(`Flight Frankfurt am Main → Bangkok on ${START} \\[Booking reference NIGHT1\\]`));
});

async function planner(size, args) {
  const page = await browser.newPage({ viewport: { width: size[0] + 20, height: size[1] + 20 } });
  page.on('pageerror', (e) => console.error('page error:', e.message));
  await page.goto(`${srv.base}/__host`);
  await page.evaluate(([u, a, s]) => window.startHost(u, a, 'light', { inline: [Math.min(s[0], 760), 420], full: s, tool: 'open_planner' }), [srv.url, args, size]);
  const f = page.frameLocator('#planner');
  await f.locator('#app[data-screen]').waitFor();
  await f.getByRole('button', { name: /^Open (planner|Got a Plan)$/ }).click();
  return { page, f };
}

test('the planner names them before it deletes the trip, and tells the assistant', { skip }, async () => {
  const { id } = await portugal('Off again');
  const other = (await call('create_trip', { name: 'Still on', start: TOMORROW, adults: 1, stops: [{ place: 'Porto', nights: 2 }] })).structuredContent.trip.id;
  const { page, f } = await planner([390, 760], { trip_id: id });
  await f.getByRole('button', { name: 'Trip', exact: true }).last().click();
  await f.getByRole('menuitem', { name: 'Delete trip…' }).click();
  const dlg = f.getByRole('dialog', { name: 'Delete "Off again"?' });
  const items = dlg.locator('.still-booked li');
  assert.equal(await items.count(), 3);
  assert.equal(await items.first().textContent(), `Flight Frankfurt am Main → Lisbon${shortDay(START)} · Booking reference XK4T9P`);
  assert.match(await dlg.locator('.still-booked').textContent(), /cancels none of these/);
  await dlg.getByRole('button', { name: 'Keep' }).click();
  await dlg.waitFor({ state: 'detached' });
  // The same question from the start screen
  await f.getByRole('button', { name: 'Home', exact: true }).first().click();
  await f.getByRole('button', { name: 'Delete Still on' }).click();
  await f.getByRole('dialog', { name: 'Delete "Still on"?' }).waitFor();
  assert.equal(await f.locator('.still-booked').count(), 0, 'nothing booked, nothing to name');
  await f.getByRole('dialog').getByRole('button', { name: 'Keep' }).click();
  await f.getByRole('button', { name: 'Delete Off again' }).click();
  assert.equal(await f.getByRole('dialog').locator('.still-booked li').count(), 3);
  await f.getByRole('dialog').getByRole('button', { name: 'Delete trip' }).click();
  await f.getByRole('dialog').waitFor({ state: 'detached' });
  await page.waitForFunction(() => /the traveller deleted the trip "Off again" \(trp_[\w-]+\)\. Deleting it cancelled none of its bookings\..*XK4T9P/.test(window.__context.at(-1)?.content[0].text || ''), null, { timeout: 5000 });
  await call('delete_trip', { trip_id: other });
  await page.close();
});
