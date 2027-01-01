// What strangers ran into while they changed a trip: bookings that left with a stop, nights that moved a booked flight,
// requests without the children, tickets on the wrong day (findings of 26 to 30 December 2026).
// Skipped where Playwright is missing.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { build } from 'esbuild';
import { bookedAt, offList, offLine } from '../ui/note.js';
import { paidMoney, fromPrice, listed, whoGoes } from '../ui/dom.js';
import { startServer, connect, START, addDays, shortDay } from './helpers.mjs';

let chromium = null;
try { ({ chromium } = createRequire(import.meta.url)('playwright')); } catch { /* optional */ }
const skip = !chromium && 'Playwright not installed';

let srv, client, browser;
const call = async (name, args) => { const r = await client.callTool({ name, arguments: args }); assert.ok(!r.isError, r.content[0].text); return r.structuredContent; };
const view = (id) => call('open_planner', { trip_id: id });
before(async () => {
  if (!chromium) return;
  const hostJs = (await build({ entryPoints: [new URL('./host/host.js', import.meta.url).pathname], bundle: true, format: 'iife', platform: 'browser', write: false })).outputFiles[0].text;
  srv = await startServer((app) => {
    app.get('/__host', (req, res) => res.type('html').send('<!doctype html><meta charset="utf-8"><body style="margin:0"><script src="/__host.js"></script>'));
    app.get('/__host.js', (req, res) => res.type('js').send(hostJs));
  });
  client = await connect(srv.url);
  browser = await chromium.launch();
});
after(async () => { await browser?.close(); await client?.close(); srv?.server.close(); });

// The planner in full, on a phone or a computer
async function open(id, { phone = false, card = false, clock = false, tool, args } = {}) {
  const p = await browser.newPage(phone ? { viewport: { width: 390, height: 844 }, hasTouch: true } : { viewport: { width: 1280, height: 860 } });
  p.setDefaultTimeout(15000);
  p.on('pageerror', (e) => console.error('page error:', e.message));
  if (clock) await p.clock.install();
  await p.goto(`${srv.base}/__host`);
  await p.evaluate(([u, a, o]) => window.startHost(u, a, 'light', o), [srv.url, args || { trip_id: id }, { tool, ...(phone ? { inline: [390, 420], full: [390, 844] } : { inline: [760, 420], full: [1280, 860] }) }]);
  const f = p.frameLocator('#planner');
  await f.getByRole('button', { name: 'Open planner' }).waitFor();
  if (card) return [p, f];
  await f.getByRole('button', { name: 'Open planner' }).click();
  await f.locator(tool ? '#body' : '#panes').waitFor();
  return [p, f];
}
const asked = (p) => p.evaluate(() => window.__messages.map((m) => m.content[0].text));
const told = (p) => p.evaluate(() => window.__context.map((c) => c.content?.[0]?.text || '').at(-1));
const heard = (p, re) => p.waitForFunction((s) => window.__context.some((c) => new RegExp(s).test(c.content?.[0]?.text || '')), re.source);
const text = (loc) => loc.innerText().then((t) => t.replace(/\s+/g, ' ').trim());
const legOf = (v, after) => v.legs.find((l) => l.after === after);

test('what is booked at a place, and what a change took off the route', () => {
  const list = [{ name: 'Casa Amora, Lisbon', date: '2027-03-01', until: '2027-03-04', note: 'Confirmation HX71' }, { name: 'Train Lisbon → Porto', date: '2027-03-04', note: null }, { name: 'Flight Porto → New York', date: '2027-03-08', note: null }];
  assert.deepEqual(['Lisbon', 'Porto', 'New York', 'York', 'Faro'].map((x) => bookedAt(list, x).length), [2, 2, 1, 0, 0]);
  assert.deepEqual(offList(list, list.slice(1)).map((b) => b.name), ['Casa Amora, Lisbon']);
  assert.deepEqual([offList(undefined, undefined), offLine([])], [[], '']);
  assert.match(offLine(list.slice(0, 1)), /^ Marked booked and no longer on the route: Casa Amora, Lisbon, 2027-03-01 to 2027-03-04 \[Confirmation HX71\]\. Got a Plan cancels nothing, so remind the traveller to change or cancel it\.$/);
  assert.deepEqual([paidMoney(134.5, 'EUR'), paidMoney(134, 'EUR'), fromPrice(0, 'USD'), fromPrice(14, 'USD'), fromPrice(null)], ['€134.50', '€134', 'Free', 'from US$14 each', null]);
  assert.deepEqual([listed(['Peru']), listed(['Peru', 'Chile']), listed(['Peru', 'Bolivia', 'Chile'])], ['Peru', 'Peru and Chile', 'Peru, Bolivia and Chile']);
  assert.deepEqual([whoGoes({ adults: 1 }), whoGoes({ adults: 2, children: [7] }), whoGoes({ adults: 2, children: [4, 9] })], ['1 adult', '2 adults and 1 child (age 7)', '2 adults and 2 children (ages 4, 9)']);
});

test('taking a stop with a booked hotel off the map asks first, names what is booked, tells the assistant, and Undo brings it back', { skip }, async () => {
  const v = await call('create_trip', { name: 'Portugal by train', start: START, adults: 2, stops: [{ place: 'Lisbon', nights: 3, airport: 'LIS' }, { place: 'Coimbra', nights: 2, airport: 'OPO', lat: 40.21, lon: -8.43 }, { place: 'Porto', nights: 3, airport: 'OPO' }] }), id = v.trip.id;
  const key = v.stays.find((x) => x.place === 'Coimbra').key;
  await call('choose_stay', { trip_id: id, stay_key: key, name: 'Quinta das Lágrimas', price: 310, currency: 'EUR', booked: true, note: 'Confirmation QL-2291' });
  const [p, f] = await open(id);
  await f.locator('#build-open').click();
  await f.locator('.bl-stop', { hasText: 'Coimbra' }).locator('.bl-name').click();
  await f.locator('.bl-tools').getByRole('button', { name: 'Remove' }).click();
  const dialog = f.locator('.dlg');
  await dialog.getByText('Take Coimbra off the route?').waitFor();
  assert.match(await text(dialog), /Still booked .*Quinta das Lágrimas, Coimbra .*Confirmation QL-2291/);
  await dialog.getByRole('button', { name: 'Keep' }).click();
  assert.equal(await f.locator('.bl-stop').count(), 3, 'kept as it was');
  await f.locator('.bl-tools').getByRole('button', { name: 'Remove' }).click();
  await dialog.getByRole('button', { name: 'Remove stop' }).click();
  await heard(p, /Marked booked and no longer on the route: Quinta das Lágrimas, Coimbra, .*\[Confirmation QL-2291\]\. Got a Plan cancels nothing/);
  assert.deepEqual((await view(id)).stops.map((x) => x.place), ['Lisbon', 'Porto']);
  assert.equal(await f.locator('.bl-route .note', { hasText: 'off your route now' }).count(), 0, 'the question said it already');
  await f.getByRole('button', { name: 'Undo' }).click();
  await p.waitForFunction(() => { const t = window.__context.at(-1)?.content?.[0]?.text || ''; return /Coimbra \(2 nights\)/.test(t) && !/no longer on the route/.test(t); });
  assert.equal((await view(id)).stays.find((x) => x.place === 'Coimbra').chosen.name, 'Quinta das Lágrimas');
  await p.close();
});

test('a place added between set flights says which stays gave its nights, and a booked hotel gives them last', { skip }, async () => {
  const v = await call('create_trip', { name: 'Sicily and more', start: addDays(START, 30), adults: 2, stops: [{ place: 'Rome', nights: 3, airport: 'FCO' }, { place: 'Naples', nights: 5, airport: 'NAP' }, { place: 'Rome', nights: 0, airport: 'FCO' }] }), id = v.trip.id;
  await call('add_booked_flight', { trip_id: id, out: { from: 'HAM', to: 'FCO', date: addDays(START, 30), depart: '09:00', arrive: '11:20' }, back: { from: 'FCO', to: 'HAM', date: addDays(START, 38), depart: '18:00', arrive: '20:20' } });
  const now = await view(id), naples = now.stays.find((x) => x.place === 'Naples');
  await call('choose_stay', { trip_id: id, stay_key: naples.key, name: 'Hotel Piazza Bellini', price: 500, currency: 'EUR', booked: true });
  const [p, f] = await open(id);
  await f.locator('#build-open').click();
  await f.locator('#bl-q').fill('Florence');
  await f.locator('.bl-found .row', { hasText: 'Florence' }).first().click();
  const note = f.locator('.bl-route .note');
  await note.filter({ hasText: 'for Florence' }).waitFor();
  assert.match(await text(note.first()), /^\d nights? for Florence: 2 from Rome\.$|^\d nights? for Florence: 2 from Rome and \d from Naples\.$/, 'Rome gives what it can before the booked hotel in Naples');
  await p.close();
});

test('a night that would move a booked flight is refused in plain words, with the way to take it from the next stop', { skip }, async () => {
  const v = await call('create_trip', { name: 'Azores', start: addDays(START, 60), adults: 2, stops: [{ place: 'Lisbon', nights: 2, airport: 'LIS' }, { place: 'Évora', nights: 3, airport: 'LIS', lat: 38.57, lon: -7.91 }, { place: 'Ponta Delgada', nights: 4, airport: 'PDL' }] }), id = v.trip.id;
  const fly = legOf(v, 1);
  assert.equal(fly.mode, 'flight');
  await call('choose_flight', { trip_id: id, leg_key: fly.key, summary: 'TP 1861, 08:00 LIS → 09:30 PDL', price: 180, currency: 'EUR' });
  await call('mark_leg', { trip_id: id, leg_key: fly.key, booked: true });
  const [p, f] = await open(id);
  await f.locator('.row[data-stop="0"], [data-stop="0"]').first().click();
  await f.getByRole('button', { name: 'One night more' }).click();
  const err = f.locator('#error');
  await err.filter({ hasText: 'This would move your booked flight' }).waitFor();
  const said = await text(err);
  assert.match(said, new RegExp(`^This would move your booked flight Évora → Ponta Delgada from ${shortDay(fly.date)} to ${shortDay(addDays(fly.date, 1))}\\. Change it with the airline first`));
  assert.doesNotMatch(said, /mark_leg|the traveller|\d{4}-\d\d-\d\d/);
  await err.getByRole('button', { name: 'Take 1 night from Évora instead' }).click();
  await err.waitFor({ state: 'hidden' });
  assert.deepEqual((await view(id)).stops.map((x) => x.nights), [3, 2, 4]);
  assert.equal(legOf(await view(id), 1).booked, true, 'the flight stays on its day');
  // Refused again, then on to another page: the reason goes with the page it was about
  await f.locator('[data-stop="2"]').first().click();
  await f.locator('[data-stop="0"]').first().click();
  await f.getByRole('button', { name: 'One night more' }).click();
  await err.filter({ hasText: 'This would move' }).waitFor();
  await f.locator('[data-stop="2"]').first().click();
  await err.waitFor({ state: 'hidden' });
  await p.close();
});

test('everyone who travels is in the requests, and a booked hotel kept for new dates keeps its number', { skip }, async () => {
  const v = await call('create_trip', { name: 'Denmark with kids', start: addDays(START, 90), adults: 2, children: [4, 9], home_airport: 'BOS', stops: [{ place: 'Copenhagen', nights: 4, airport: 'CPH' }, { place: 'Aarhus', nights: 3, airport: 'AAR' }] }), id = v.trip.id;
  await call('update_trip', { trip_id: id, diet: ['Vegetarian', 'peanut allergy'] });
  const stay = v.stays.find((x) => x.place === 'Aarhus');
  await call('choose_stay', { trip_id: id, stay_key: stay.key, name: 'Hotel Oasia', price: 412.5, currency: 'EUR', booked: true, note: 'Confirmation 4481.223, free cancellation until 1 May' });
  const [p, f] = await open(id);
  await f.locator('[data-stop="0"]').first().click();
  await f.locator('[data-part="see"]').getByRole('button', { name: /assistant/ }).first().click();
  await p.waitForFunction(() => window.__messages.length > 0);
  assert.match((await asked(p)).at(-1), /^Find things to do in Copenhagen.* for my trip, for 2 adults and 2 children \(ages 4, 9\): .*Most of them should suit the children too\./);
  // The kept hotel: with another number of nights its price goes, the booking stays in its note until the hotel has changed it
  await call('set_nights', { trip_id: id, stop: 1, nights: 4 });
  await p.close();
  const [q, g] = await open(id);
  await g.locator('[data-stop="1"]').first().click();
  await g.locator('#changes-box, .changes').first().getByRole('button', { name: /^Keep it for / }).click();
  await heard(q, /kept Hotel Oasia in Aarhus for the new dates/);
  const kept = (await view(id)).stays.find((x) => x.place === 'Aarhus').chosen;
  assert.match(kept.note, /^Confirmation 4481\.223, booked for .+, paid €412\.50: ask them for the new dates, free cancellation until 1 May$/);
  assert.equal(kept.booked, false);
  await g.locator('.stay').getByRole('button', { name: 'Mark booked' }).click();
  await g.locator('.booking-info', { hasText: 'Confirmation 4481.223' }).waitFor();
  assert.equal((await view(id)).stays.find((x) => x.place === 'Aarhus').chosen.note, 'Confirmation 4481.223, free cancellation until 1 May');
  await q.close();
});

test('"See route C" leads from B to C, also after the planner looked for changes by itself', { skip }, async () => {
  const stop = (place, nights, airport) => ({ place, nights, airport }), id = (await call('create_trip', { name: 'Jutland', start: addDays(START, 200), adults: 2, stops: [stop('Copenhagen', 4, 'CPH'), stop('Aarhus', 3, 'AAR')] })).trip.id;
  await call('suggest_routes', { trip_id: id, options: [{ name: 'Two cities', stops: [stop('Copenhagen', 4, 'CPH'), stop('Aarhus', 3, 'AAR')] }, { name: 'More of Aarhus', stops: [stop('Copenhagen', 2, 'CPH'), stop('Aarhus', 5, 'AAR')] }, { name: 'To the north', stops: [stop('Copenhagen', 3, 'CPH'), stop('Aalborg', 4, 'AAL')] }] });
  const [p, f] = await open(id, { clock: true });
  await f.locator('#redo-open').click();
  await f.locator('#redo-options').click();
  await f.locator('.route-opt', { hasText: 'More of Aarhus' }).click();
  await f.getByText('Route B of 3').waitFor();
  const looked = p.waitForResponse((r) => (r.request().postData() || '').includes('"name":"open_planner"')).then((r) => r.finished());
  await p.clock.runFor(16000);
  await looked;
  await p.waitForTimeout(300);
  await f.getByRole('button', { name: 'See route C' }).click();
  await f.getByText('Route C of 3').waitFor();
  await p.close();
});

test('a ticket\'s day and time can be changed, booked or not, and a time that cannot be read is not dropped', { skip }, async () => {
  const from = addDays(START, 120), v = await call('create_trip', { name: 'Prague days', start: from, adults: 2, home_airport: 'JFK', stops: [{ place: 'Prague', nights: 4, airport: 'PRG' }] }), id = v.trip.id;
  await call('save_activity', { trip_id: id, place: 'Prague', name: 'Castle tour', date: addDays(from, 1), time: '10:00', price: 61.5, currency: 'EUR', booked: true, confirmation: 'PC-77' });
  await call('save_activity', { trip_id: id, place: 'Prague', name: 'River cruise' });
  const [p, f] = await open(id, { phone: true });
  await f.locator('#budget-open').click();
  const castle = f.locator('[data-act="Prague|Castle tour"]'), cruise = f.locator('[data-act="Prague|River cruise"]');
  assert.match(await text(castle.locator('.booking-info')), /Confirmation PC-77 · paid €61\.50/);
  await castle.getByRole('button', { name: 'Edit' }).click();
  await castle.locator('input[type="date"]').fill(addDays(from, 2));
  await castle.getByLabel('Time').fill('half past nine');
  await castle.getByRole('button', { name: 'Save details' }).click();
  await castle.getByRole('alert').filter({ hasText: 'This time can\'t be read' }).waitFor();
  await castle.getByLabel('Time').fill('2.30 pm');
  await castle.getByRole('button', { name: 'Save details' }).click();
  await castle.getByText(`${shortDay(addDays(from, 2))} 14:30`).waitFor();
  await cruise.getByRole('button', { name: 'Set a day' }).click();
  await cruise.locator('input[type="date"]').fill(addDays(from, 3));
  await cruise.getByRole('button', { name: 'Save', exact: true }).click();
  await cruise.getByText(shortDay(addDays(from, 3))).waitFor();
  assert.deepEqual((await view(id)).outings.map((a) => [a.name, a.date, a.time, a.booked, a.confirmation]).sort(), [['Castle tour', addDays(from, 2), '14:30', true, 'PC-77'], ['River cruise', addDays(from, 3), null, false, null]]);
  await p.close();
});

test('nothing priced yet: the budget is asked in the traveller\'s own currency, and a phone lands on the flight that is next', { skip }, async () => {
  const from = addDays(START, 150), v = await call('create_trip', { name: 'Vienna', start: from, adults: 2, home_airport: 'JFK', stops: [{ place: 'Vienna', nights: 4, airport: 'VIE' }] }), id = v.trip.id;
  assert.equal(v.budget.currency, 'USD');
  const [p, f] = await open(id, { phone: true });
  await f.locator('#budget-open').click();
  await f.locator('#budget-set').click();
  await f.getByText('Trip budget in USD, everyone together').waitFor();
  await p.close();
  const [q, g] = await open(id, { phone: true, card: true });
  await g.locator('button.next').click();
  const part = g.locator('[data-part="ride"]');
  await part.waitFor();
  await q.waitForTimeout(500);
  const box = await part.boundingBox();
  assert.ok(box.y >= 0 && box.y + box.height < 844 - 60, `the flight's own part is in view, above the bottom bar: ${Math.round(box.y)} px from the top`);
  await q.close();
});

test('no flights in the words: the trip without them comes first, and starts the way they said', { skip }, async () => {
  await call('plan_new_trip', { reset: true, country: 'Austria', way: 'where', step: 'flights', wishes: 'Austria by train from Munich, no flights', free_from: addDays(START, 10), free_until: addDays(START, 30), min_nights: 5, max_nights: 7, adults: 2, home_airports: ['MUC'] });
  const [p, f] = await open(null, { tool: 'plan_new_trip', args: {} });
  await f.locator('#no-flights').waitFor();
  assert.equal(await f.getByText('No flight needed?').count(), 0, 'said once');
  await f.locator('#no-flights').click();
  await f.locator('#panes').waitFor();
  const { trips } = await call('list_trips', {}), made = await view(trips.find((t) => /Austria/.test(t.name)).id);
  assert.equal(made.trip.there, 'train');
  await p.close();
});
