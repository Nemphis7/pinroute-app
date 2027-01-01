// The last day a hotel can be cancelled free of charge: saved with the stay, shown on it and in the traveller's own
// calendar, named when its dates move and when the trip is opened in its last week. Nothing watches it.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { build } from 'esbuild';
import { startServer, connect, addDays, START, shortDay } from './helpers.mjs';
import { cancelDay, cancelText, cancelUntil } from '../ui/cancel.js';
import { tripEvents, tripCalendar } from '../src/calendar.mjs';
import { cancelNote } from '../src/app.mjs';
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
const raw = (name, args = {}) => client.callTool({ name, arguments: args });
const call = async (name, args = {}) => { const r = await raw(name, args); assert.ok(!r.isError, r.content?.[0]?.text); return r; };
const TODAY = new Date().toISOString().slice(0, 10), dm = (iso) => new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' }).format(new Date(`${iso}T00:00:00Z`));

async function portugal(name = 'Portugal', start = START) {
  const { trip, stays } = (await call('create_trip', { name, start, adults: 2, home_airport: 'FRA', stops: [{ place: 'Lisbon', nights: 3, airport: 'LIS' }, { place: 'Porto', nights: 2, airport: 'OPO' }] })).structuredContent;
  return { id: trip.id, lisbon: stays[0].key, porto: stays[1].key };
}
const chosen = async (id, i = 0) => (await call('open_planner', { trip_id: id })).structuredContent.stays[i];

test('the words follow the day: until, tomorrow, today, ended', () => {
  const x = { free_cancel_until: '2027-05-03' };
  assert.deepEqual(['2027-04-01', '2027-04-26', '2027-05-02', '2027-05-03', '2027-05-04'].map((d) => [cancelText(x, d), cancelDay(x, d).soon]), [
    ['Free cancellation until 3 May', false], ['Free cancellation until 3 May', true], ['Free cancellation ends tomorrow', true], ['Free cancellation ends today', true], ['Free cancellation ended 3 May', false]]);
  assert.equal(cancelUntil(x), 'free cancellation until 3 May');
  assert.deepEqual([cancelDay({}, '2027-05-03'), cancelText(null, '2027-05-03'), cancelUntil({})], [null, null, null]);
  for (const bad of ['soon', 7, '2027-99-99']) assert.deepEqual([cancelDay({ free_cancel_until: bad }, '2027-05-03'), cancelUntil({ free_cancel_until: bad })], [null, null]);
});

test('the day stays with the hotel until it is another one, another stay, or taken off', async () => {
  const { id, lisbon } = await portugal(), day = addDays(START, -5);
  const said = (await call('choose_stay', { trip_id: id, stay_key: lisbon, name: 'Casa Amora', price: 420, currency: 'EUR', free_cancel_until: day })).content[0].text;
  assert.ok(said.includes(`It has free cancellation until ${dm(day)}.`), said);
  // marked booked, or its price put right, without a word about the day
  assert.ok((await call('choose_stay', { trip_id: id, stay_key: lisbon, name: 'Casa Amora', price: 400, currency: 'EUR', booked: true })).content[0].text.includes('also in the trip\'s calendar'));
  assert.equal((await chosen(id)).chosen.free_cancel_until, day);
  await call('choose_stay', { trip_id: id, stay_key: lisbon, name: 'Casa Amora', booked: true, free_cancel_until: null });
  assert.equal((await chosen(id)).chosen.free_cancel_until, undefined);
  await call('choose_stay', { trip_id: id, stay_key: lisbon, name: 'Casa Amora', free_cancel_until: day });
  await call('choose_stay', { trip_id: id, stay_key: lisbon, name: 'Hotel Borges' });
  assert.equal((await chosen(id)).chosen.free_cancel_until, undefined, 'another hotel has its own terms');
  const late = await raw('choose_stay', { trip_id: id, stay_key: lisbon, name: 'Casa Amora', free_cancel_until: addDays(START, 1) });
  assert.ok(late.isError && /after the check-in/.test(late.content[0].text));
  assert.equal((await chosen(id)).chosen.name, 'Hotel Borges', 'nothing is saved with a day that can\'t be');
  await call('delete_trip', { trip_id: id });
});

test('an option keeps the day of its rate when it is picked', async () => {
  const { id, lisbon } = await portugal(), day = addDays(START, -2);
  const late = await raw('save_stay_options', { trip_id: id, stay_key: lisbon, options: [{ name: 'Casa Amora', free_cancel_until: addDays(START, 2) }] });
  assert.ok(late.isError);
  await call('save_stay_options', { trip_id: id, stay_key: lisbon, options: [{ name: 'Casa Amora', price: 420, currency: 'EUR', free_cancel_until: day }, { name: 'Hotel Borges', price: 300, currency: 'EUR' }] });
  await call('choose_stay', { trip_id: id, stay_key: lisbon, name: 'Casa Amora', price: 420, currency: 'EUR' });
  assert.equal((await chosen(id)).chosen.free_cancel_until, day);
  await call('delete_trip', { trip_id: id });
});

test('the day goes with its rate, and typed alone it changes nothing about the price', async () => {
  const { id, lisbon, porto } = await portugal(), day = addDays(START, -2);
  await call('save_stay_options', { trip_id: id, stay_key: lisbon, options: [{ name: 'Casa Amora', price: 420, currency: 'EUR', free_cancel_until: day }, { name: 'Casa Amora', price: 350, currency: 'EUR', note: 'Non-refundable' }] });
  await call('choose_stay', { trip_id: id, stay_key: lisbon, name: 'Casa Amora', price: 350, currency: 'EUR' });
  assert.equal((await chosen(id)).chosen.free_cancel_until, undefined, 'the cheaper rate can\'t be cancelled');
  // Booked for two, then someone joins: the day saved on its own is no new price for three
  await call('choose_stay', { trip_id: id, stay_key: porto, name: 'Torel', price: 300, currency: 'EUR', booked: true });
  await call('update_trip', { trip_id: id, adults: 3 });
  await call('choose_stay', { trip_id: id, stay_key: porto, name: 'Torel', price: 300, currency: 'EUR', booked: true, free_cancel_until: day });
  const c = (await chosen(id, 1)).chosen;
  assert.deepEqual([c.heads, c.free_cancel_until], [2, day]);
  await call('delete_trip', { trip_id: id });
});

test('a trip without dates, a place of their own, a name with a | and a damaged day', async () => {
  await call('plan_new_trip', { reset: true, country: 'Italy', adults: 2, min_nights: 4, max_nights: 4, focus: [{ country: 'Italy', area: 'Rome', airports: ['FCO', 'CIA'] }] });
  const u = (await call('start_trip_without_flights', {})).structuredContent;
  assert.equal(u.trip.undated, true);
  const r = await call('choose_stay', { trip_id: u.trip.id, stay_key: u.stays[0].key, name: 'Casa Roma', free_cancel_until: addDays(START, -3) });
  assert.match(r.content[0].text, /is not kept: the trip has no dates yet/);
  assert.equal(r.structuredContent.stays[0].chosen.free_cancel_until, undefined);
  await call('delete_trip', { trip_id: u.trip.id });
  const { trip, stays } = (await call('create_trip', { name: 'Huts', start: START, adults: 1, stops: [{ place: 'Wanderhof | Oberdorf', nights: 2 }, { place: 'Porto', nights: 1 }] })).structuredContent, day = addDays(START, -3);
  await call('choose_stay', { trip_id: trip.id, stay_key: stays[0].key, name: 'Hut', booked: true, free_cancel_until: day });
  await call('choose_stay', { trip_id: trip.id, stay_key: stays[1].key, name: 'With Ana', booked: true, source: 'Own place', free_cancel_until: day });
  const t = store.getTrip(store.LOCAL, trip.id), events = (x) => tripEvents(x, {}).events.filter((e) => e.summary.startsWith('⏳'));
  assert.deepEqual(events(t).map((e) => e.description.split(' ends on')[0]), [`Free cancellation of Hut in Wanderhof | Oberdorf (${START} to ${addDays(START, 2)})`]);
  const bad = store.putTrip(store.LOCAL, { ...t, stays: { ...t.stays, [stays[0].key]: { ...t.stays[stays[0].key], free_cancel_until: 'soon' } } });
  assert.deepEqual(events(bad), []);
  await call('open_planner', { trip_id: trip.id });
  await call('set_nights', { trip_id: trip.id, stop: 0, nights: 3 });
  await call('delete_trip', { trip_id: trip.id });
});

test('the calendar has the day of a booked hotel, also one left on old dates; the shared page does not', async () => {
  const { id, lisbon, porto } = await portugal(), day = addDays(START, -5), other = addDays(START, -1);
  await call('choose_stay', { trip_id: id, stay_key: lisbon, name: 'Casa Amora', free_cancel_until: day });
  const events = (share) => tripEvents(store.getTrip(store.LOCAL, id), {}, { share }).events.filter((e) => /cancel/i.test(`${e.summary} ${e.description}`));
  assert.deepEqual(events(false), [], 'nothing is booked yet, so there is nothing to cancel');
  await call('choose_stay', { trip_id: id, stay_key: lisbon, name: 'Casa Amora', booked: true });
  await call('choose_stay', { trip_id: id, stay_key: porto, name: 'Torel', booked: true, free_cancel_until: other });
  await call('set_nights', { trip_id: id, stop: 0, nights: 4 });       // both bookings are for the old nights now
  assert.deepEqual(events(false).map((e) => [e.start, e.summary]), [[day, '⏳ Last day to cancel free: Casa Amora'], [other, '⏳ Last day to cancel free: Torel']]);
  assert.match(events(false)[1].description, new RegExp(`Torel in Porto \\(${addDays(START, 3)} to ${addDays(START, 5)}\\)`));
  assert.deepEqual(events(true), []);
  assert.ok(tripCalendar(store.getTrip(store.LOCAL, id)).includes(`DTSTART;VALUE=DATE:${day.replace(/-/g, '')}\r\n`));
  // Kept for the new dates: a new booking with terms of its own, the old day in its note
  const v = (await call('open_planner', { trip_id: id })).structuredContent;
  assert.equal(v.stays[1].stale.free_cancel_until, other);
  await call('choose_stay', { trip_id: id, stay_key: v.stays[1].key, name: 'Torel' });
  assert.equal((await chosen(id, 1)).chosen.free_cancel_until, undefined);
  await call('delete_trip', { trip_id: id });
});

test('opening the trip in the last week says so once; deleting it and moved dates name the day', async () => {
  const start = addDays(TODAY, 9), { id, lisbon, porto } = await portugal('Soon', start), day = addDays(TODAY, 3);
  const opened = async () => (await call('open_planner', { trip_id: id })).content[0].text;
  await call('choose_stay', { trip_id: id, stay_key: lisbon, name: 'Casa Amora', free_cancel_until: day });
  await call('choose_stay', { trip_id: id, stay_key: porto, name: 'Torel', booked: true, free_cancel_until: addDays(TODAY, 8) });
  assert.doesNotMatch(await opened(), /Free cancellation ends soon/, 'one not booked, one more than a week away');
  await call('choose_stay', { trip_id: id, stay_key: lisbon, name: 'Casa Amora', booked: true });
  assert.ok((await opened()).includes(`Free cancellation ends soon: Casa Amora in Lisbon on ${day} (in 3 days).`));
  const moved = (await call('set_nights', { trip_id: id, stop: 0, nights: 4 })).content[0].text;
  assert.ok(moved.includes(`marked booked, free cancellation until ${dm(day)}`), moved);
  assert.match(await opened(), new RegExp(`Casa Amora in Lisbon on ${day} \\(in 3 days\\), booked for the old dates ${start} to ${addDays(start, 3)}`));
  assert.ok((await call('delete_trip', { trip_id: id })).content[0].text.includes(`[free cancellation until ${dm(day)}]`));
  const v = (left) => ({ trip: {}, stays: [{ place: 'Porto', chosen: { name: 'Torel', booked: true, free_cancel_until: addDays(TODAY, left) }, stale: null }] });
  assert.ok(cancelNote(v(0)).includes(`Torel in Porto on ${TODAY} (today).`));
  assert.match(cancelNote(v(1)), /\(tomorrow\)/);
  assert.deepEqual([cancelNote(v(-1)), cancelNote(v(8)), cancelNote({ ...v(2), trip: { undated: true } })], ['', '', '']);
});

test('the planner shows the day on the cards and the hotel, and keeps one typed with the booking', { skip }, async () => {
  const { id, lisbon } = await portugal(), day = addDays(START, -5), typed = addDays(TODAY, 4);
  await call('save_stay_options', { trip_id: id, stay_key: lisbon, options: [{ name: 'Casa Amora', price: 420, currency: 'EUR', free_cancel_until: day }, { name: 'Hotel Borges', price: 300, currency: 'EUR' }] });
  const page = await browser.newPage({ viewport: { width: 410, height: 860 }, deviceScaleFactor: process.env.SHOTS ? 2 : 1 });
  page.on('pageerror', (e) => console.error('page error:', e.message));
  await page.goto(`${srv.base}/__host`);
  await page.evaluate(([u, a]) => window.startHost(u, a, 'light', { inline: [390, 420], full: [390, 844], tool: 'open_planner' }), [srv.url, { trip_id: id }]);
  const f = page.frameLocator('#planner'), stay = f.locator('section.stay'), shot = async (n) => { if (process.env.SHOTS) { await stay.scrollIntoViewIfNeeded(); await page.screenshot({ path: `${process.env.SHOTS}/${n}.png` }); } };
  await f.locator('#app[data-screen]').waitFor();
  await f.getByRole('button', { name: /^Open (planner|Got a Plan)$/ }).click();
  await f.locator('.row[data-stop="0"]').click();
  const cards = stay.locator('.stay-opt');
  assert.deepEqual(await cards.evaluateAll((l) => l.map((c) => /Free cancellation until/.test(c.textContent))), [true, false]);
  await shot('cards');
  await stay.getByRole('button', { name: 'Choose Casa Amora' }).click();
  const pill = stay.locator('.stay-ticket .pill', { hasText: 'Free cancellation' });
  assert.equal(await pill.textContent(), `Free cancellation until ${dm(day)}`);
  await stay.getByRole('button', { name: 'Mark booked' }).click();
  const box = stay.getByLabel('Free cancellation until');
  assert.equal(await box.inputValue(), day);
  await stay.getByLabel('Confirmation number').fill('HX 7731');
  await box.fill(addDays(START, 2));
  await stay.getByRole('button', { name: 'Save details' }).click();
  await stay.getByText(`This is after your check-in on ${shortDay(START)}. Check the day.`).waitFor();
  await box.fill(typed);
  await shot('form');
  await stay.getByRole('button', { name: 'Save details' }).click();
  await stay.locator('.bform').waitFor({ state: 'detached' });
  assert.match(await pill.getAttribute('class'), /warn/, 'its last week');
  const c = (await chosen(id)).chosen;
  assert.deepEqual([c.free_cancel_until, c.booked, c.note, c.price], [typed, true, 'Confirmation HX 7731', 420]);
  await shot('booked');
  // emptied, it is taken off, and the rest stays
  await stay.locator('.booking-info button').click();
  await stay.getByLabel('Free cancellation until').fill('');
  await stay.getByRole('button', { name: 'Save details' }).click();
  await stay.locator('.bform').waitFor({ state: 'detached' });
  assert.equal(await pill.count(), 0);
  const d = (await chosen(id)).chosen;
  assert.deepEqual([d.free_cancel_until, d.booked, d.note, d.price], [undefined, true, 'Confirmation HX 7731', 420]);
  // The dates move: kept for the new ones, its note says the old day, and the shared page says none of it; booked again, it is gone
  await call('choose_stay', { trip_id: id, stay_key: lisbon, name: 'Casa Amora', price: 420, currency: 'EUR', booked: true, note: 'Sea view', free_cancel_until: day });
  await call('set_nights', { trip_id: id, stop: 0, nights: 4 });
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await page.reload();
  await page.evaluate(([u, a]) => window.startHost(u, a, 'light', { inline: [390, 420], full: [390, 844], tool: 'open_planner' }), [srv.url, { trip_id: id }]);
  await f.locator('#app[data-screen]').waitFor();
  await f.getByRole('button', { name: /^Open (planner|Got a Plan)$/ }).click();
  const row = f.locator('.ch-row', { hasText: 'Casa Amora' });
  assert.match(await row.textContent(), new RegExp(`free cancellation until ${dm(day)}`));
  await row.locator('.ch-fix').click();
  await row.waitFor({ state: 'detached' });
  const kept = (await chosen(id)).chosen;
  assert.match(kept.note, new RegExp(`^Booked for .+, paid €420, free cancellation until ${dm(day)}: ask them for the new dates, Sea view$`));
  assert.equal(kept.free_cancel_until, undefined);
  assert.ok(!tripEvents(store.getTrip(store.LOCAL, id), {}, { share: true }).events.some((e) => /Booked for|cancel/i.test(e.description)));
  await f.locator('.row[data-stop="0"]').click();
  await stay.getByRole('button', { name: 'Mark booked' }).click();
  await stay.locator('.bform').waitFor();
  assert.equal((await chosen(id)).chosen.note, 'Sea view');
  await page.close();
  await call('delete_trip', { trip_id: id });
});
