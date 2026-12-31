// What new dates leave behind, in the planner: the card's next step says so, a "Changes to sort" list at the top of
// the trip settles each one in one tap (a ride kept on its new day, a hotel kept for the new nights, a tour moved into
// its stay, flights searched again), a ferry shows "Date moved" like a flight, and the card keeps to two actions.
// The Best time step shows what the off season saves. Skipped where Playwright is missing.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { build } from 'esbuild';
import { startServer, connect, THAILAND_TRIP, START, addDays, shortDay, toTrip } from './helpers.mjs';

let chromium = null;
try { ({ chromium } = createRequire(import.meta.url)('playwright')); } catch { /* optional */ }
const skip = !chromium && 'Playwright not installed';

let srv, client, browser, page, tripId, hostJs, v;
const frame = () => page.frameLocator('#planner');
const call = async (name, args) => (await client.callTool({ name, arguments: args })).structuredContent;
const server = () => call('open_planner', { trip_id: tripId });

before(async () => {
  if (!chromium) return;
  hostJs = (await build({ entryPoints: [new URL('./host/host.js', import.meta.url).pathname], bundle: true, format: 'iife', platform: 'browser', write: false })).outputFiles[0].text;
  srv = await startServer((app) => {
    app.get('/__host', (req, res) => res.type('html').send('<!doctype html><meta charset="utf-8"><body style="margin:0"><script src="/__host.js"></script>'));
    app.get('/__host.js', (req, res) => res.type('js').send(hostJs));
  });
  client = await connect(srv.url);
  v = await call('create_trip', THAILAND_TRIP);
  tripId = v.trip.id;
  const flight = v.legs.find((l) => l.kind === 'flight' && l.mode === 'flight');
  await call('choose_flight', { trip_id: tripId, leg_key: flight.key, summary: 'Thai AirAsia FD 3125, 07:10 DMK → 08:20 URT', price: 96, currency: 'EUR' });
  const ferry = v.legs.find((l) => l.fromName === 'Khao Lak');
  await call('save_transport_options', { trip_id: tripId, leg_key: ferry.key, options: [{ mode: 'ferry', operator: 'Koh Yao Noi Express', depart: '09:00', arrive: '11:30', price: 950, currency: 'THB', per_person: true }] });
  await call('choose_transport', { trip_id: tripId, leg_key: ferry.key, option: 0 });
  const lanta = v.stays.find((x) => x.place === 'Koh Lanta');
  await call('choose_stay', { trip_id: tripId, stay_key: lanta.key, name: 'Pimalai Resort', price: 780, currency: 'EUR', booked: true, meals: 'breakfast' });
  await call('save_activity', { trip_id: tripId, place: 'Koh Lanta', name: 'Four islands snorkel trip', date: lanta.checkin });
  v = await call('set_nights', { trip_id: tripId, stop: 0, nights: 2 });          // every later date moves a day
  browser = await chromium.launch();
  page = await browser.newPage({ viewport: { width: 1200, height: 1400 } });
  page.on('pageerror', (e) => console.error('page error:', e.message));
  await page.goto(`${srv.base}/__host`);
  await page.evaluate(([u, id]) => window.startHost(u, { trip_id: id }, 'light', { inline: [760, 400], full: [1100, 900] }), [srv.url, tripId]);
  await frame().locator('#strip .seg').first().waitFor();
});
after(async () => { await browser?.close(); await client?.close(); srv?.server.close(); });

test('the card: the next step is sorting the changes, and Open planner is the only other action', { skip }, async () => {
  const f = frame();
  assert.match(await f.locator('.next').textContent(), /your dates moved.*Sort 4 changes: Flight BKK → URT/);
  assert.deepEqual(await f.locator('#open-row button').allTextContents(), ['Open planner']);
  assert.equal(await f.locator('#progress .pring').count(), 0, 'no settled count on the card');
});

test('the list at the top of the trip settles each change in one tap', { skip }, async () => {
  const f = frame();
  await f.getByRole('button', { name: 'Open planner' }).click();
  const box = f.locator('.changes');
  await box.waitFor();
  assert.match(await box.locator('#changes-t').textContent(), /4 changes to sort/);
  assert.match(await box.textContent(), /A booking also needs changing/);
  const ferry = v.legs.find((l) => l.fromName === 'Khao Lak'), lanta = v.stays.find((x) => x.place === 'Koh Lanta');
  assert.match(await f.locator(`.row[data-leg="${ferry.key}"]`).textContent(), /Date moved/);

  await box.locator('.ch-row', { hasText: 'Khao Lak' }).getByRole('button', { name: `Keep it on ${shortDay(ferry.date)}` }).click();
  await box.locator('.ch-row', { hasText: 'Khao Lak' }).waitFor({ state: 'detached' });
  assert.match((await server()).legs.find((l) => l.key === ferry.key).chosen.summary, /Koh Yao Noi Express/);

  await box.locator('.ch-row', { hasText: 'Pimalai' }).getByRole('button', { name: /^Keep it for / }).click();
  await box.locator('.ch-row', { hasText: 'Pimalai' }).waitFor({ state: 'detached' });
  const stay = (await server()).stays.find((x) => x.key === lanta.key);
  // as many nights as before: the price and the meals stay with it, so the trip's total keeps the hotel
  assert.deepEqual([stay.chosen.name, stay.chosen.booked, stay.chosen.price, stay.chosen.currency, stay.chosen.meals], ['Pimalai Resort', false, 780, 'EUR', 'breakfast']);
  assert.match(stay.chosen.note, /Price from the earlier dates, check it/, 'the hotel says where its price is from');
  assert.match(await page.evaluate(() => JSON.stringify([window.__messages, window.__context])), /Its price is kept as it was saved, EUR 780 for 3 nights; it is not checked for the new dates/);

  const day = lanta.checkin;                                             // saved for the day of arriving, so it stays on it
  await box.locator('.ch-row', { hasText: 'Four islands' }).getByRole('button', { name: `Move to ${shortDay(day)}` }).click();
  await box.locator('.ch-row', { hasText: 'Four islands' }).waitFor({ state: 'detached' });
  assert.equal((await server()).outings[0].date, day);

  // the flight: opens the leg and searches it
  await box.locator('.ch-row', { hasText: 'Flight' }).getByRole('button', { name: 'Find flights' }).click();
  await f.locator('.leg-hero').waitFor();
  assert.match(await f.locator('.leg-hero').textContent(), /Bangkok → Khao Sok/);
  await toTrip(f);
  assert.equal(await f.locator('.changes .ch-row').count(), 1);
  await f.locator('.changes .ch-row').getByRole('button').first().click();
  await f.locator('.note.warn', { hasText: 'before the dates moved' }).getByRole('button', { name: 'Remove it' }).click();
  await f.locator('.note.warn', { hasText: 'before the dates moved' }).waitFor({ state: 'detached' });
  await toTrip(f);
  assert.equal(await f.locator('.changes').count(), 0, 'nothing is left to sort');
  assert.ok(START);
});

test('a ferry whose date moved says so in its leg, with one tap to keep it', { skip }, async () => {
  await call('clear_flight', { trip_id: tripId, leg_key: v.legs.find((l) => l.fromName === 'Khao Lak').key });
  await call('save_transport_options', { trip_id: tripId, leg_key: v.legs.find((l) => l.fromName === 'Khao Lak').key, options: [{ mode: 'ferry', operator: 'Koh Yao Noi Express', depart: '09:00' }] });
  await call('choose_transport', { trip_id: tripId, leg_key: v.legs.find((l) => l.fromName === 'Khao Lak').key, option: 0 });
  v = await call('set_nights', { trip_id: tripId, stop: 0, nights: 3 });
  const ferry = v.legs.find((l) => l.fromName === 'Khao Lak');
  assert.ok(ferry.stale);
  const f = frame();
  await f.locator('.changes').waitFor();
  await f.locator(`.row[data-leg="${ferry.key}"]`).click();
  const note = f.locator('.stale-ride');
  await note.waitFor();
  assert.match(await note.textContent(), /Ferry chosen for .*, before the dates moved: Ferry, Koh Yao Noi Express/);
  await note.getByRole('button', { name: `Keep it on ${shortDay(ferry.date)}` }).click();
  await note.waitFor({ state: 'detached' });
  await f.locator('.ride-ticket').waitFor();
});

test('two or more changes that only need keeping get one "Keep all" tap, and the flights are left in the list', { skip }, async () => {
  const lanta = (await server()).stays.find((x) => x.place === 'Koh Lanta'), lantaPrice = (lanta.chosen || lanta.stale).price;
  assert.equal(lantaPrice, 780);
  v = await call('set_nights', { trip_id: tripId, stop: 0, nights: 4 });          // the kept ferry, the hotel and the tour move again
  const f = frame();
  await toTrip(f);
  const box = f.locator('.changes');
  const all = box.getByRole('button', { name: /^Keep all 3 on the new dates$/ });
  await all.waitFor({ timeout: 40000 });   // the planner looks again every 15 seconds
  await all.click();
  await f.locator('.changes').waitFor({ state: 'detached' });
  const after = await server();
  assert.ok(after.stays.every((x) => !x.stale), 'the hotel is on the new nights');
  assert.equal(after.stays.find((x) => x.place === 'Koh Lanta').chosen.price, lantaPrice, 'and "Keep all" leaves its price as it was');
  assert.ok(after.legs.filter((l) => l.mode !== 'flight').every((l) => !l.stale), 'the ferry is on its new day');
  assert.ok(after.outings.every((a) => !a.moved), 'the tour is inside its stay');
});

test('a hotel kept for a longer stay keeps its meals but not its price, which was for fewer nights', { skip }, async () => {
  const at = () => server().then((x) => x.stays.find((s) => s.place === 'Koh Lanta'));
  const was = await at();
  await call('choose_stay', { trip_id: tripId, stay_key: was.key, name: 'Pimalai Resort', price: 780, currency: 'EUR', meals: 'breakfast' });
  await call('set_nights', { trip_id: tripId, stop: was.stop, nights: was.nights + 1 });
  const f = frame();
  const row = f.locator('.changes .ch-row', { hasText: 'Pimalai' });
  await row.waitFor({ timeout: 40000 });
  await row.getByRole('button', { name: /^Keep it for / }).click();
  await row.waitFor({ state: 'detached' });
  const now = await at();
  assert.equal(now.nights, was.nights + 1);
  assert.deepEqual([now.chosen.name, now.chosen.price, now.chosen.meals], ['Pimalai Resort', null, 'breakfast']);
  assert.doesNotMatch(now.chosen.note || '', /Price from the earlier dates/);
  assert.match(await page.evaluate(() => JSON.stringify([window.__messages, window.__context])), /Its price was for 3 nights and the stay is 4 nights now, so it has no price until one is found/);
});

test('a ferry only marked booked says so on its old day, with its note and price, and one tap marks it for the new day', { skip }, async () => {
  const hop = async () => (await server()).legs.find((l) => l.toName === 'Koh Lanta'), was = await hop(), f = frame();
  await call('mark_leg', { trip_id: tripId, leg_key: was.key, booked: true, note: 'Green Planet 11:00, ref GP-7', price: 1200, currency: 'THB' });
  await call('set_nights', { trip_id: tripId, stop: 0, nights: (await server()).stops[0].nights + 1 });
  const now = await hop(), row = f.locator('.changes .ch-row', { hasText: `${was.fromName} → Koh Lanta` });
  assert.notEqual(now.date, was.date);
  await row.waitFor({ timeout: 40000 });
  assert.match(await row.textContent(), new RegExp(`Booked for ${shortDay(was.date)} · now ${shortDay(now.date)}`));
  await row.locator('button').first().click();
  const note = f.locator('.stale-ride');
  await note.waitFor();
  assert.match(await note.textContent(), /booked for .*, before the dates moved: Green Planet 11:00, ref GP-7, .*1,200.* change the day with the company, then mark it booked again/);
  await note.getByRole('button', { name: `Mark booked for ${shortDay(now.date)}` }).click();
  await note.waitFor({ state: 'detached' });
  const after = await hop();
  assert.deepEqual([after.key, after.booked, after.note, after.paid.price, after.stale], [now.key, true, 'Green Planet 11:00, ref GP-7', 1200, null]);
});
