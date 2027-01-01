// What strangers ran into while they changed a trip: bookings that left with a stop, nights that moved a booked flight,
// requests without the children, tickets on the wrong day (findings of 26 to 30 December 2026).
// Skipped where Playwright is missing.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { build } from 'esbuild';
import { bookedAt, offList, offLine } from '../ui/note.js';
import { stopNow } from '../ui/late.js';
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
  const at = (places, i, days = {}) => bookedAt(list, places.map((place) => ({ place, ...days })), i).length;
  assert.deepEqual([at(['Lisbon', 'Porto'], 0), at(['Lisbon', 'Porto'], 1), at(['New York'], 0), at(['York'], 0), at(['Faro'], 0)], [2, 2, 1, 0, 0]);
  // York is not New York, and of two visits only what is booked on the days of this one is meant
  const train = [{ name: 'Train New York → Boston', date: '2027-03-04', note: null }], us = [{ place: 'New York' }, { place: 'York' }];
  assert.deepEqual([bookedAt(train, us, 0).length, bookedAt(train, us, 1).length], [1, 0]);
  const two = [{ name: 'Hotel One, Bangkok', date: '2027-03-01', until: '2027-03-03', note: null }, { name: 'Train Bangkok → Chiang Mai', date: '2027-03-03', note: null }, { name: 'Hotel Two, Bangkok', date: '2027-03-06', until: '2027-03-07', note: null }, { name: 'Food tour, Bangkok', date: null, note: null }];
  const route = [{ place: 'Bangkok', arrive: '2027-03-01', depart: '2027-03-03' }, { place: 'Chiang Mai', arrive: '2027-03-03', depart: '2027-03-06' }, { place: 'Bangkok', arrive: '2027-03-06', depart: '2027-03-07' }];
  assert.deepEqual([0, 2].map((i) => bookedAt(two, route, i).map((b) => b.name)), [['Hotel One, Bangkok', 'Train Bangkok → Chiang Mai'], ['Hotel Two, Bangkok']]);
  const same = ['2027-03-01', '2027-03-06'].map((date) => ({ name: 'Hotel One, Bangkok', date, note: null }));
  assert.deepEqual(offList(same, same.slice(1)), same.slice(0, 1), 'the same hotel for two visits is two bookings');
  assert.deepEqual(offList(same, same.map((b) => ({ ...b, date: '2027-04-01' }))), [], 'on other days it is still there');
  const r = (...x) => x.map(([place, nights]) => ({ place, nights })), was = r(['A', 1], ['B', 2], ['A', 3]);
  assert.deepEqual([stopNow(was, 2, r(['C', 1], ['A', 1], ['B', 2], ['A', 3])), stopNow(was, 1, r(['B', 1])), stopNow(was, 0, r(['A', 1]))], [3, -1, -1]);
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
  const to = async (i) => { await f.getByRole('button', { name: 'All days' }).click(); await err.waitFor({ state: 'hidden' }); await f.locator(`#row-stop-${i}`).click(); };
  await to(2);
  await to(0);
  await f.getByRole('button', { name: 'One night more' }).click();
  await err.filter({ hasText: 'This would move' }).waitFor();
  await to(2);
  assert.equal(await err.isVisible(), false);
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
  await g.locator('#changes-box, .changes').first().getByRole('button', { name: /^Keep it for / }).click();
  await heard(q, /kept Hotel Oasia in Aarhus for the new dates/);
  await g.locator('#row-stop-1').click();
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
  await call('update_trip', { trip_id: id, adults: 3 });
  const [p, f] = await open(id, { phone: true });
  await f.locator('#budget-open').click();
  const castle = f.locator('[data-act="Prague|Castle tour"]'), cruise = f.locator('[data-act="Prague|River cruise"]');
  assert.match(await text(castle.locator('.booking-info')), /Confirmation PC-77 · paid €61\.50/);
  await castle.getByRole('button', { name: 'Edit' }).click();
  await castle.locator('input[type="date"]').fill(addDays(from, 2));
  await castle.getByLabel('Time').fill('half past nine');
  await castle.getByRole('button', { name: 'Save details' }).click();
  await castle.getByRole('alert').filter({ hasText: 'This time can\'t be read' }).waitFor();
  await castle.getByLabel('Time').fill('');
  await castle.getByRole('button', { name: 'Save details' }).click();
  await castle.getByRole('alert').filter({ hasText: 'The time can be changed, not taken out' }).waitFor();
  await castle.getByLabel('Time').pressSequentially('2.30 p.m.');
  await castle.getByRole('button', { name: 'Save details' }).click();
  await castle.getByText(`${shortDay(addDays(from, 2))} 14:30`).waitFor();
  // Another day is not another price: what was paid for two stays the price for two
  assert.match(await text(castle), /Saved for 2 travellers; the trip has 3/);
  assert.equal((await view(id)).outings.find((a) => a.name === 'Castle tour').price, 61.5);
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

// A hotel booked in Coimbra, for one night, between Lisbon and Porto
const S = (place, nights, airport, more = {}) => ({ place, nights, airport, ...more });
const COIMBRA = S('Coimbra', 1, 'OPO', { lat: 40.21, lon: -8.43 }), EVORA = S('Évora', 2, 'LIS', { lat: 38.57, lon: -7.91 });
async function coimbra(name) {
  const v = await call('create_trip', { name, start: START, adults: 2, stops: [S('Lisbon', 3, 'LIS'), COIMBRA, S('Porto', 3, 'OPO')] }), id = v.trip.id;
  await call('choose_stay', { trip_id: id, stay_key: v.stays.find((x) => x.place === 'Coimbra').key, name: 'Quinta', booked: true, note: 'Confirmation QL-2291' });
  return id;
}
const routeOf = async (id) => (await view(id)).stops.map((x) => `${x.place} ${x.nights}`);

test('the route changed in the chat while a question about a stop stands: the answer is about that stop, or about nothing', { skip }, async () => {
  const id = await coimbra('Asked on the map'), [p, f] = await open(id, { clock: true }), dialog = f.locator('.dlg');
  await f.locator('#build-open').click();
  await f.locator('.bl-stop', { hasText: 'Coimbra' }).locator('.bl-name').click();
  await f.locator('.bl-tools').getByRole('button', { name: 'Remove' }).click();
  await dialog.waitFor();
  await call('update_trip', { trip_id: id, stops: [S('Lisbon', 3, 'LIS'), EVORA, COIMBRA, S('Porto', 3, 'OPO')] });
  await p.clock.runFor(16000);
  await f.locator('.bl-stop', { hasText: 'Évora' }).waitFor({ state: 'attached' });
  await dialog.getByRole('button', { name: 'Remove stop' }).click();
  await f.locator('.bl-stop', { hasText: 'Coimbra' }).waitFor({ state: 'detached' });
  await p.clock.runFor(4000);
  await heard(p, /no longer on the route: Quinta, Coimbra/);
  assert.deepEqual(await routeOf(id), ['Lisbon 3', 'Évora 2', 'Porto 3']);
  await p.close();
  const other = await coimbra('Asked on the trip'), [q, g] = await open(other, { clock: true });
  await g.locator('[data-stop="1"]').first().click();
  await g.getByRole('button', { name: 'One night fewer' }).first().click();
  await g.locator('.dlg').waitFor();
  await call('update_trip', { trip_id: other, stops: [S('Lisbon', 3, 'LIS'), EVORA, { ...COIMBRA, nights: 2 }, S('Porto', 3, 'OPO')] });
  await q.clock.runFor(16000);
  await g.locator('[data-stop="3"]').first().waitFor({ state: 'attached' });
  await g.locator('.dlg').getByRole('button', { name: 'Take the night out' }).click();
  await g.locator('#error', { hasText: 'The route has changed since, so Coimbra was left as it is.' }).waitFor();
  assert.deepEqual(await routeOf(other), ['Lisbon 3', 'Évora 2', 'Coimbra 2', 'Porto 3']);
  await q.close();
});

test('an offer to take the night from the next stop leaves with the route it was made for', { skip }, async () => {
  const v = await call('create_trip', { name: 'Offer', start: addDays(START, 60), adults: 2, stops: [S('Lisbon', 2, 'LIS'), { ...EVORA, nights: 3 }, S('Ponta Delgada', 4, 'PDL')] }), id = v.trip.id;
  await call('mark_leg', { trip_id: id, leg_key: legOf(v, 1).key, booked: true });
  const [p, f] = await open(id, { clock: true });
  await f.locator('[data-stop="0"]').first().click();
  await f.getByRole('button', { name: 'One night more' }).click();
  await f.locator('#error button').waitFor();
  await p.clock.runFor(16000);
  assert.ok(await f.locator('#error button').isVisible(), 'a look that finds the same route leaves it');
  await call('update_trip', { trip_id: id, stops: [S('Porto', 1, 'OPO'), S('Lisbon', 3, 'LIS'), { ...EVORA, nights: 1 }, S('Ponta Delgada', 4, 'PDL')] });
  await p.clock.runFor(16000);
  await f.locator('#error').waitFor({ state: 'hidden' });
  await p.close();
});

test('the last night of a booked hotel is asked about on the map too, again after Undo, and one that leaves unasked is named after Done', { skip }, async () => {
  const id = await coimbra('Last night'), [p, f] = await open(id), row = f.locator('.bl-stop', { hasText: 'Coimbra' }), dialog = f.locator('.dlg');
  await f.locator('#build-open').click();
  for (const again of [false, true]) {
    await row.getByRole('button', { name: 'One night fewer' }).click();
    assert.match(await text(dialog), /No night in Coimbra\?.*Quinta leaves your route with the last night.*Confirmation QL-2291/);
    await dialog.getByRole('button', { name: 'Take the night out' }).click();
    await p.waitForFunction((n) => window.__context.filter((c) => /no longer on the route: Quinta/.test(c.content?.[0]?.text || '')).length === n, again ? 2 : 1);
    if (!again) { await f.getByRole('button', { name: 'Undo' }).click(); await p.waitForFunction(() => /Coimbra \(1 night\)/.test(window.__context.at(-1)?.content?.[0]?.text || '')); }
  }
  await p.close();
  // A stop moved takes a booked train off the route without a question; with Done tapped at once the map is closed by then
  const moved = await call('create_trip', { name: 'Moved', start: START, adults: 2, stops: [S('Lisbon', 3, 'LIS'), COIMBRA, S('Porto', 3, 'OPO')] });
  await call('mark_leg', { trip_id: moved.trip.id, leg_key: legOf(moved, 0).key, booked: true, note: 'Confirmation CP-4' });
  const [q, g] = await open(moved.trip.id);
  await g.locator('#build-open').click();
  await g.locator('.bl-stop', { hasText: 'Coimbra' }).locator('.bl-name').click();
  // Both in one go, before the change is saved by itself (0.7 s), however slow the machine is
  await g.locator('#app').evaluate((app) => { [...app.querySelectorAll('.bl-tools button')].find((b) => /Later/.test(b.textContent)).click(); app.querySelector('#bl-done').click(); });
  await g.locator('#error', { hasText: 'Booked, and off your route now: Train Lisbon → Coimbra. If you are not going, cancel it where you booked.' }).waitFor();
  await heard(q, /no longer on the route: Train Lisbon → Coimbra, .*\[Confirmation CP-4\]/);
  await q.close();
});
