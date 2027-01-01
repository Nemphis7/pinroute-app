// The trip's budget and bookings in the planner: the cost on the card, the Budget & bookings screen with its totals,
// a confirmation number and price paid kept for a booked hotel and ferry, a budget set, and an activity added and
// booked. SHOTS=<dir> also saves screenshots there. Skipped where Playwright is missing.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { build } from 'esbuild';
import { startServer, connect, THAILAND_TRIP, START, KBV_BKK, addDays, toTrip } from './helpers.mjs';

let chromium = null;
try { ({ chromium } = createRequire(import.meta.url)('playwright')); } catch { /* optional */ }
const skip = !chromium && 'Playwright not installed';

let srv, client, browser, page, tripId, hostJs;
const frame = () => page.frameLocator('#planner');
const server = async () => (await client.callTool({ name: 'open_planner', arguments: { trip_id: tripId } })).structuredContent;
const shot = async (name) => { if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${name}.png` }); };

before(async () => {
  if (!chromium) return;
  hostJs = (await build({ entryPoints: [new URL('./host/host.js', import.meta.url).pathname], bundle: true, format: 'iife', platform: 'browser', write: false })).outputFiles[0].text;
  srv = await startServer((app) => {
    app.get('/__host', (req, res) => res.type('html').send('<!doctype html><meta charset="utf-8"><body style="margin:0"><script src="/__host.js"></script>'));
    app.get('/__host.js', (req, res) => res.type('js').send(hostJs));
  });
  client = await connect(srv.url);
  const t = (await client.callTool({ name: 'create_trip', arguments: THAILAND_TRIP })).structuredContent;
  tripId = t.trip.id;
  await client.callTool({ name: 'choose_flight', arguments: { trip_id: tripId, leg_key: KBV_BKK, summary: 'Thai AirAsia FD 3104, 11:40 KBV → 12:55 DMK', price: 120, currency: 'EUR' } });
  const lanta = t.stays.find((x) => x.place === 'Koh Lanta');
  await client.callTool({ name: 'choose_stay', arguments: { trip_id: tripId, stay_key: lanta.key, name: 'Lanta Sand Resort', price: 240, currency: 'EUR' } });
  await client.callTool({ name: 'save_local_picks', arguments: { place: 'Khao Lak', picks: [{ name: 'Similan Islands snorkel day', kind: 'activity', why: 'Clear water.', source_url: 'https://www.getyourguide.com/s', book_url: 'https://www.getyourguide.com/s', price_from: 95, currency: 'EUR', status: 'keep' },
    { name: 'Waterfall hike', kind: 'activity', why: 'Not decided yet.', source_url: 'https://www.getyourguide.com/w', book_url: 'https://www.getyourguide.com/w', price_from: 40, currency: 'EUR' },
    { name: 'Elephant camp visit', kind: 'activity', why: 'Skipped in the day plan.', source_url: 'https://www.getyourguide.com/e', book_url: 'https://www.getyourguide.com/e', price_from: 60, currency: 'EUR', status: 'skip' }] } });
  browser = await chromium.launch();
  page = await browser.newPage({ viewport: { width: 1200, height: 1400 }, deviceScaleFactor: process.env.SHOTS ? 2 : 1 });
  page.on('pageerror', (e) => console.error('page error:', e.message));
  await page.goto(`${srv.base}/__host`);
  await page.evaluate(([u, id]) => window.startHost(u, { trip_id: id }, 'light', { inline: [760, 400], full: [1100, 900] }), [srv.url, tripId]);
  await frame().locator('#strip .seg').first().waitFor();
});
after(async () => { await browser?.close(); await client?.close(); srv?.server.close(); });

test('Budget & bookings: totals, lines to tap, a budget set', { skip }, async () => {
  assert.doesNotMatch(await frame().locator('#status').textContent(), /so far/, 'the card in the chat keeps to a few facts');
  await frame().getByRole('button', { name: 'Open planner' }).click();
  await frame().locator('#app[data-layout="app"]').waitFor();
  assert.match(await frame().locator('#status').textContent(), /€360 so far · €180 each/, 'what the trip costs so far, per person');
  await frame().locator('#budget-open').click();
  const d = frame().locator('.detail');
  await d.locator('.btotal').first().waitFor();
  assert.match(await d.locator('.btotal').first().textContent(), /€360.*€180 per person.*nothing booked yet/);
  assert.match(await d.textContent(), /Not in the total yet: 3 flights, 5 transfers, 6 hotels to pick/);
  assert.match(await d.locator('.block', { hasText: 'Hotels' }).textContent(), /Lanta Sand Resort, Koh Lanta.*Chosen.*€240/);
  await d.getByRole('button', { name: 'Set a budget for the trip' }).click();
  await d.getByLabel('Trip budget in EUR, everyone together').fill('3000');
  await d.getByRole('button', { name: 'Save', exact: true }).click();
  await d.getByText('€2,640 left of your €3,000 budget').waitFor();
  assert.equal((await server()).trip.budget, 3000);
  await shot('budget');
  // A line opens what it is about
  await d.locator('.bline', { hasText: 'Lanta Sand Resort' }).click();
  await frame().locator('.detail .stay').waitFor();
});

test('a booked hotel keeps its confirmation number and the price paid', { skip }, async () => {
  const stay = frame().locator('.detail .stay');
  await stay.getByRole('button', { name: 'Mark booked' }).click();
  await stay.getByLabel('Confirmation number').fill('4471-XB');
  await stay.getByLabel('Price paid').fill('228');
  await stay.getByRole('button', { name: 'Save details' }).click();
  await stay.getByText(/Confirmation 4471-XB · paid €228/).waitFor();
  const st = (await server()).stays.find((x) => x.place === 'Koh Lanta').chosen;
  assert.deepEqual([st.booked, st.note, st.price], [true, 'Confirmation 4471-XB', 228]);
});

test('a booked ferry keeps its confirmation and what was paid, in its own currency', { skip }, async () => {
  const hop = (await server()).legs.find((l) => l.mode !== 'flight');
  await toTrip(frame());
  await frame().locator(`.row[data-leg="${hop.key}"]`).click();
  const d = frame().locator('.detail');
  await d.getByRole('button', { name: 'Mark booked' }).click();
  await d.getByLabel('Confirmation number').fill('12GO-77');
  await d.getByLabel('Price paid').fill('1800');
  await d.getByLabel('Currency').fill('thb');
  await d.getByRole('button', { name: 'Save details' }).click();
  await d.getByText(/Confirmation 12GO-77/).waitFor();
  const l = (await server()).legs.find((x) => x.key === hop.key);
  assert.deepEqual([l.booked, l.note, l.paid], [true, 'Confirmation 12GO-77', { price: 1800, currency: 'THB', heads: 2 }]);
});

test('activities: a kept tour added, booked with its confirmation, in the total', { skip }, async () => {
  await toTrip(frame());
  await frame().locator('#budget-open').click();
  const d = frame().locator('.detail');
  const kept = d.locator('.kept-tours .bline', { hasText: 'Similan Islands snorkel day' });
  await kept.waitFor();
  assert.doesNotMatch(await d.locator('.kept-tours').textContent(), /Elephant camp|Waterfall hike/, 'one skipped, or not decided yet, is not a kept one');
  await kept.getByRole('button', { name: 'Add' }).click();
  const day = addDays(START, 3);
  await d.locator('input[type="date"]').fill(day);
  await d.getByLabel('Confirmation number').fill('GYG-88A');
  await d.getByRole('button', { name: 'Save activity' }).click();
  const card = d.locator('.acts-block .pick', { hasText: 'Similan Islands snorkel day' });
  await card.waitFor();
  assert.match(await card.textContent(), /Khao Lak.*€190.*Booked.*Confirmation GYG-88A/);
  const a = (await server()).outings[0];
  assert.deepEqual([a.place, a.date, a.price, a.booked, a.confirmation], ['Khao Lak', day, 190, true, 'GYG-88A']);
  // Two currencies: one headline for all of it in the budget's, then what each pays for
  assert.equal(await d.locator('.bmix').textContent(), 'About €587');
  assert.equal(await d.locator('.btotals.mixed .meta').textContent(), '€293 per person');
  assert.match(await d.locator('.btotals.mixed').textContent(), /(฿1,800|THB\s1,800) for getting around · (฿1,800|THB\s1,800) booked/);
  assert.match(await d.locator('.btotals.mixed .small').first().textContent(), /€538 for .*€418 booked/);
  await shot('budget-activities');
  // Booked: its confirmation number goes with it, so it asks first; Keep leaves everything as it is
  await card.getByRole('button', { name: 'Remove' }).click();
  const ask = frame().getByRole('dialog');
  assert.match(await ask.textContent(), /Remove Similan Islands snorkel day\?.*marked booked.*does not cancel the booking/);
  await ask.getByRole('button', { name: 'Keep' }).click();
  assert.equal((await server()).outings.length, 1);
  await card.getByRole('button', { name: 'Remove' }).click();
  await ask.getByRole('button', { name: 'Remove' }).click();
  await d.locator('.kept-tours').waitFor();
  assert.deepEqual((await server()).outings, []);
});

test('an activity whose day fell outside its stay after the nights changed is moved to a day in the new stay', { skip }, async () => {
  const old = addDays(START, 3);                                   // Khao Lak, START+2 to START+4
  await client.callTool({ name: 'save_activity', arguments: { trip_id: tripId, place: 'Khao Lak', name: 'Similan Islands snorkel day', date: old, price: 190, currency: 'EUR' } });
  await client.callTool({ name: 'set_nights', arguments: { trip_id: tripId, stop: 0, nights: 3 } });   // Khao Lak now START+4 to START+6
  await page.goto(`${srv.base}/__host`);
  await page.evaluate(([u, id]) => window.startHost(u, { trip_id: id }, 'light', { inline: [760, 400], full: [1100, 900] }), [srv.url, tripId]);
  await frame().getByRole('button', { name: 'Open planner' }).click();
  await frame().locator('#budget-open').click();
  const card = frame().locator('.acts-block .pick', { hasText: 'Similan Islands snorkel day' });
  await card.locator('.moved-day').waitFor();
  assert.match(await card.textContent(), /Day moved/);
  const pick = card.getByLabel('New day for Similan Islands snorkel day');
  assert.deepEqual([await pick.getAttribute('min'), await pick.getAttribute('max')], [addDays(START, 4), addDays(START, 6)]);
  await shot('budget-activity-moved');
  await pick.fill(addDays(START, 5));
  await card.getByRole('button', { name: 'Move it' }).click();
  await card.locator('.moved-day').waitFor({ state: 'detached' });
  assert.match(await card.textContent(), /Planned/);
  const a = (await server()).outings.find((x) => x.name === 'Similan Islands snorkel day');
  assert.deepEqual([a.date, a.moved], [addDays(START, 5), null]);
});

test('a booking corrected in its form: a number added keeps what the note says, what is cleared is taken out, and only what was changed is sent', { skip }, async () => {
  const ok = async (name, args) => { const r = await client.callTool({ name, arguments: args }); assert.ok(!r.isError, r.content?.[0]?.text); return r.structuredContent; };
  const t = await ok('create_trip', THAILAND_TRIP), trip_id = t.trip.id, leg_key = t.legs.find((l) => l.mode !== 'flight').key, stay_key = t.stays.find((x) => x.place === 'Koh Lanta').key;
  await ok('mark_leg', { trip_id, leg_key, booked: true, note: 'Leaves the pier 14:30, arrives 17:20' });
  await ok('choose_stay', { trip_id, stay_key, name: 'Lanta Sand Resort', price: 480, currency: 'EUR', booked: true, note: 'Confirmation BK-778, free cancellation until 3 May' });
  await ok('save_activity', { trip_id, place: 'Khao Lak', name: 'Snorkel day', price: 60, currency: 'EUR', booked: true, confirmation: 'WRONG-1' });
  const p = await browser.newPage({ viewport: { width: 1200, height: 1400 } }), f = p.frameLocator('#planner'), d = f.locator('.detail'), sent = [];
  p.on('pageerror', (e) => console.error('page error:', e.message));
  await p.route(srv.url, (route) => { const c = JSON.parse(route.request().postData() || '{}').params; if (['mark_leg', 'choose_stay', 'save_activity'].includes(c?.name)) sent.push(c.arguments); return route.continue(); });
  await p.goto(`${srv.base}/__host`);
  await p.evaluate(([u, id]) => window.startHost(u, { trip_id: id }, 'light', { inline: [760, 400], full: [1100, 900] }), [srv.url, trip_id]);
  await f.getByRole('button', { name: 'Open planner' }).click();
  const now = () => ok('open_planner', { trip_id }), leg = async () => { const l = (await now()).legs.find((x) => x.key === leg_key); return [l.note, l.paid && l.paid.price]; };
  const edit = async (box, number, price, meanwhile) => {
    await box.locator('.booking-info button').click();
    await meanwhile?.();
    if (number != null) await box.getByLabel('Confirmation number').fill(number);
    if (price != null) await box.getByLabel('Price paid').fill(price);
    await box.getByRole('button', { name: 'Save details' }).click();
    await box.locator('.bform').waitFor({ state: 'detached' });
    return sent.at(-1);
  };
  // A ferry: the departure time in its note stays, and so does a price the assistant saves while the form is open
  await f.locator(`.row[data-leg="${leg_key}"]`).click();
  assert.deepEqual(await edit(d, 'CP-5521', '48'), { trip_id, leg_key, booked: true, note: 'Confirmation CP-5521, Leaves the pier 14:30, arrives 17:20', price: 48, currency: 'EUR' });
  assert.deepEqual(await edit(d, 'CP-5522', null, () => ok('mark_leg', { trip_id, leg_key, booked: true, price: 52, currency: 'EUR' })), { trip_id, leg_key, booked: true, note: 'Confirmation CP-5522, Leaves the pier 14:30, arrives 17:20' });
  assert.deepEqual(await leg(), ['Confirmation CP-5522, Leaves the pier 14:30, arrives 17:20', 52]);
  await edit(d, '', '');
  assert.deepEqual(await leg(), ['Leaves the pier 14:30, arrives 17:20', null]);
  // An activity, and a hotel, which is saved as a whole
  await toTrip(f);
  await f.locator('#budget-open').click();
  const card = d.locator('.acts-block .pick', { hasText: 'Snorkel day' });
  assert.deepEqual(await edit(card, '', ''), { trip_id, place: 'Khao Lak', name: 'Snorkel day', confirmation: '', price: null });
  await card.getByText('No confirmation number saved.').waitFor();
  assert.deepEqual((await now()).outings.map((a) => [a.booked, a.confirmation, a.price]), [[true, null, null]]);
  await d.locator('.bline', { hasText: 'Lanta Sand Resort' }).click();
  const hotel = async () => { const c = (await now()).stays.find((x) => x.key === stay_key).chosen; return [c.booked, c.note, c.price, c.heads]; };
  await edit(d.locator('.stay'), '');
  assert.deepEqual(await hotel(), [true, 'free cancellation until 3 May', 480, 2]);
  // Someone joins: the same price saved again, with nothing changed, says it holds for all three
  await ok('update_trip', { trip_id, adults: 3 });
  await edit(d.locator('.stay'));
  assert.deepEqual(await hotel(), [true, 'free cancellation until 3 May', 480, 3]);
  await edit(d.locator('.stay'), null, '');
  assert.deepEqual(await hotel(), [true, 'free cancellation until 3 May', null, 3]);
  assert.deepEqual((await now()).budget.totals, []);
  await p.close();
});

test('an activity\'s time is saved the way it was meant; one that can\'t be read says so under the box and nothing is saved', { skip }, async () => {
  const ok = async (name, args) => { const r = await client.callTool({ name, arguments: args }); assert.ok(!r.isError, r.content?.[0]?.text); return r.structuredContent; };
  const trip_id = (await ok('create_trip', THAILAND_TRIP)).trip.id, times = async () => Object.fromEntries((await ok('open_planner', { trip_id })).outings.map((a) => [a.name, a.time]));
  await ok('save_local_picks', { place: 'Koh Lanta', picks: [{ name: 'Four islands boat', kind: 'activity', why: 'Clear water.', source_url: 'https://www.getyourguide.com/f', book_url: 'https://www.getyourguide.com/f', price_from: 40, currency: 'EUR', status: 'keep', time: '09:00–12:30' }] });
  const p = await browser.newPage({ viewport: { width: 1200, height: 1400 } }), f = p.frameLocator('#planner'), d = f.locator('.detail'), form = d.getByRole('group', { name: 'Add an activity' });
  p.on('pageerror', (e) => console.error('page error:', e.message));
  await p.goto(`${srv.base}/__host`);
  await p.evaluate(([u, id]) => window.startHost(u, { trip_id: id }, 'light', { inline: [760, 400], full: [1100, 900] }), [srv.url, trip_id]);
  await f.getByRole('button', { name: 'Open planner' }).click();
  await f.locator('#budget-open').click();
  const box = form.getByLabel('Time', { exact: true }), saveIt = () => form.getByRole('button', { name: 'Save activity' }).click();
  const add = async (name, time) => { await d.locator('#act-add').click(); await form.getByLabel('What').fill(name); await box.pressSequentially(time); await saveIt(); };
  for (const [name, typed, want] of [['Tasting', '2:30 PM', '14:30'], ['Walk', '9am', '09:00'], ['Boat', '10:15 p.m.', '22:15'], ['Museum', '1430', '14:30'], ['Class', '', null]]) {
    await add(name, typed);
    await form.waitFor({ state: 'detached' });
    assert.equal((await times())[name], want, typed);
  }
  await add('Dinner', '25:99');
  const err = form.locator('.field-err');
  assert.equal(await err.textContent(), "This time can't be read. Type it like 14:30 or 2:30 PM.");
  assert.deepEqual([await box.inputValue(), await box.getAttribute('aria-invalid'), await box.evaluate((el) => el === document.activeElement)], ['25:99', 'true', true], 'what was typed stays, with the cursor in it');
  assert.equal('Dinner' in await times(), false, 'nothing is saved');
  await box.fill('8:15 pm');
  assert.equal(await err.count(), 0, 'typing takes the message away');
  await saveIt();
  await form.waitFor({ state: 'detached' });
  assert.equal((await times()).Dinner, '20:15');
  // A tour kept with its hours: the form starts with when it begins, so it can be saved as it is
  await d.locator('.kept-tours .bline', { hasText: 'Four islands boat' }).getByRole('button', { name: 'Add' }).click();
  assert.equal(await box.inputValue(), '09:00');
  await saveIt();
  await form.waitFor({ state: 'detached' });
  assert.equal((await times())['Four islands boat'], '09:00');
  await p.close();
});
