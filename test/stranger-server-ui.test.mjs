// The planner's side of what strangers ran into in December 2026 (test/stranger-server.test.mjs has the server's).
// Skipped where Playwright is missing.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { build } from 'esbuild';
import { startServer, connect, addDays, START, toTrip } from './helpers.mjs';

let chromium = null;
try { ({ chromium } = createRequire(import.meta.url)('playwright')); } catch { /* optional */ }
const skip = !chromium && 'Playwright not installed';

let srv, client, browser;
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
const view = async (name, args) => { const r = await client.callTool({ name, arguments: args }); assert.ok(!r.isError, r.content?.[0]?.text); return r.structuredContent; };
async function open(args = {}, tool = 'open_planner', { now } = {}) {
  const p = await browser.newPage({ viewport: { width: 1100, height: 900 } });
  if (now) await p.clock.setFixedTime(new Date(now));
  p.on('pageerror', (e) => console.error('page error:', e.message));
  await p.goto(`${srv.base}/__host`);
  await p.evaluate(([u, a, t]) => window.startHost(u, a, 'light', { inline: [760, 420], full: [1100, 900], tool: t }), [srv.url, args, tool]);
  const f = p.frameLocator('#planner');
  await f.locator('#app[data-screen]').waitFor();
  if (args.trip_id) await f.getByRole('button', { name: 'Open planner' }).click();
  return { p, f };
}
async function fromFare(country, x) {
  await view('plan_new_trip', { reset: true, country, free_from: START, free_until: addDays(START, 40), min_nights: 5, max_nights: 20, home_airports: [x.from], adults: 2 });
  const { deals } = await view('save_flight_deals', { country, deals: [{ airline: 'Test Air', currency: 'EUR', source: 'Kiwi.com', depart: START, return: addDays(START, 14), price: 1500, ...x }] });
  return (await view('start_trip_from_flight', { deal_id: deals[0].id })).trip.id;
}

test('a ferry that lands after the flight home: amber with both times, and the crossing is flagged on the map', { skip }, async () => {
  const id = await fromFare('Greece', { from: 'WAW', to: 'ATH', back_from: 'HER', back: 'LO 6226, 12:40 HER → 14:55 WAW' });
  const v = await view('update_trip', { trip_id: id, stops: [{ place: 'Athens', airport: 'ATH', lat: 37.98, lon: 23.73, nights: 5 }, { place: 'Santorini', airport: 'JTR', lat: 36.42, lon: 25.43, island: true, nights: 9 }, { place: 'Heraklion', airport: 'HER', lat: 35.34, lon: 25.13, island: true, nights: 0 }] });
  const key = v.legs.find((l) => l.toName === 'Heraklion').key;
  await view('save_transport_options', { trip_id: id, leg_key: key, options: [{ mode: 'ferry', operator: 'SeaJets', depart: '17:25', arrive: '19:20' }] });
  await view('choose_transport', { trip_id: id, leg_key: key, option: 0 });
  const { p, f } = await open({ trip_id: id });
  const row = f.locator(`.row[data-leg="${key}"]`);
  assert.match(await row.textContent(), /Arrives 19:20, your flight leaves 12:40.*Next/);
  assert.doesNotMatch(await row.textContent(), /Chosen/);
  await row.click();
  assert.match(await f.locator('.note.tight').textContent(), /arrives at 19:20, and your flight home leaves Heraklion at 12:40 .* You would miss it/);
  await toTrip(f);
  await f.getByRole('button', { name: /Change the route on the map/ }).click();
  await f.getByText('The way back to Heraklion is about 120 km by sea, on the morning of your flight home.').waitFor();
  await p.close();
});

test('Remove on a booked flight asks first, and leaves a leg without a booked mark', { skip }, async () => {
  const v = await view('add_booked_flight', { out: { from: 'JNB', to: 'IST', date: START, number: 'QR 1368' }, back: { from: 'IST', to: 'JNB', date: addDays(START, 8), number: 'QR 240' }, booking_ref: 'R7KQ2M', price: 31480, currency: 'ZAR' });
  const home = v.legs.find((l) => l.kind === 'home').key;
  const { p, f } = await open({ trip_id: v.trip.id });
  await f.locator('#bl-done').click({ timeout: 2000 }).catch(() => {});
  await f.locator(`.row[data-leg="${home}"]`).click();
  await f.getByRole('button', { name: 'Remove', exact: true }).click();
  const dlg = f.getByRole('dialog');
  assert.match(await dlg.textContent(), /Remove this flight\?.*marked booked/);
  await dlg.getByRole('button', { name: 'Keep' }).click();
  assert.match(await f.locator('.pill').first().textContent(), /Booked/);
  await f.getByRole('button', { name: 'Remove', exact: true }).click();
  await dlg.getByRole('button', { name: 'Remove' }).click();
  await f.locator('.pill.todo').first().waitFor();
  assert.match(await f.locator('.pill').first().textContent(), /To choose/);
  await p.close();
});

test('Choose at another ride on a booked leg asks first', { skip }, async () => {
  const v = await view('create_trip', { name: 'Paris', start: START, adults: 2, stops: [{ place: 'London', airport: 'LHR', lat: 51.51, lon: -0.13, nights: 2 }, { place: 'Paris', airport: 'CDG', lat: 48.86, lon: 2.35, nights: 3 }] }), leg_key = v.legs[0].key, trip_id = v.trip.id;
  await view('save_transport_options', { trip_id, leg_key, options: [{ mode: 'train', operator: 'Eurostar', depart: '09:31', arrive: '12:57' }, { mode: 'bus', operator: 'FlixBus', depart: '08:00', arrive: '17:30' }] });
  await view('choose_transport', { trip_id, leg_key, option: 0 });
  await view('mark_leg', { trip_id, leg_key, booked: true, note: 'Confirmation QWERTY' });
  const { p, f } = await open({ trip_id });
  await f.locator(`.row[data-leg="${leg_key}"]`).click();
  await f.getByRole('button', { name: 'Choose', exact: true }).click();
  const dlg = f.getByRole('dialog');
  assert.match(await dlg.textContent(), /Change your booked train\?/);
  await dlg.getByRole('button', { name: 'Keep' }).click();
  assert.equal((await view('open_planner', { trip_id })).legs[0].booked, true);
  await f.getByRole('button', { name: 'Choose', exact: true }).click();
  await dlg.getByRole('button', { name: 'Change it' }).click();
  await f.locator('.ticket').getByText('08:00 → 17:30').waitFor();
  assert.match(await f.locator('.pill').first().textContent(), /Chosen/);
  await p.close();
});

test('the home airport in the details is found by its town, never by the town\'s first letters', { skip }, async () => {
  const trip_id = (await view('create_trip', { name: 'Porto', start: START, adults: 2, stops: [{ place: 'Porto', airport: 'OPO', lat: 41.15, lon: -8.61, nights: 5 }] })).trip.id;
  const { p, f } = await open({ trip_id });
  const details = async () => { await f.locator('#trip-menu').click(); await f.getByRole('menuitem', { name: 'Rename and details…' }).click(); };
  const home = async () => (await view('open_planner', { trip_id })).trip.home;
  const box = f.locator('#ed-home'), save = f.getByRole('button', { name: 'Save', exact: true });
  await details();
  await box.fill('Mun');
  await f.locator('#ed-home-MUN').waitFor();
  assert.match(await f.locator('.home-found').textContent(), /Munich \(MUC\).*Germany/);
  await save.click();
  await f.getByText('Pick your home airport from the list.').waitFor();
  await box.fill('Munich');
  await save.click();                                          // the one airport of that name, without waiting for the list
  await f.getByRole('dialog').waitFor({ state: 'detached' });
  assert.equal(await home(), 'MUC');
  // A city with several airports is picked from the list; a name nobody knows is not saved; nor is an empty box
  await details();
  await box.fill('London');
  await save.click();
  await f.getByText('Pick your home airport from the list.').waitFor();
  await f.locator('#ed-home-LGW').click();
  assert.equal(await box.inputValue(), 'London (LGW)');
  await save.click();
  await f.getByRole('dialog').waitFor({ state: 'detached' });
  assert.equal(await home(), 'LGW');
  await details();
  await box.fill('Xyzzyville');
  await save.click();
  await f.getByText('No airport found with that name.').waitFor();
  await box.fill('');
  await save.click();
  await f.getByText('can be changed here, not removed').waitFor();
  assert.equal(await home(), 'LGW');
  await p.close();
});

test('on the last day the planner says under way, on the last stop; the day after it says done', { skip }, async () => {
  const trip_id = (await view('create_trip', { name: 'Portugal', start: START, adults: 2, home_airport: 'MUC', stops: [{ place: 'Lisbon', airport: 'LIS', lat: 38.72, lon: -9.14, nights: 3 }, { place: 'Lagos', airport: 'FAO', lat: 37.1, lon: -8.67, nights: 3 }] })).trip.id;
  for (const [n, says] of [[6, 'Under way'], [7, 'Trip done']]) {
    const { p, f } = await open({ trip_id }, 'open_planner', { now: `${addDays(START, n)}T10:00:00Z` });
    assert.equal((await f.locator('#eyebrow').textContent()).trim(), says);
    if (n === 6) await f.locator('.trip-bar[aria-valuetext$="Lagos"]').waitFor();
    await p.close();
  }
});

test('the estimate beside the budget is for everyone travelling, in the budget\'s currency', { skip }, async () => {
  const from = `${new Date().getUTCFullYear() + 1}-03-01`;   // March: Mexico is among the twelve countries shown then, whatever day the test runs
  const draft = { reset: true, way: 'when', free_from: from, free_until: addDays(from, 13), min_nights: 13, max_nights: 13, home_airports: ['JFK'], adults: 2, budget: 5000, budget_currency: 'USD' };
  const estimate = async (args) => {
    await view('plan_new_trip', { ...draft, ...args, step: 'where' });
    const { p, f } = await open({ step: 'where' }, 'plan_new_trip');
    await f.getByRole('button', { name: 'Open planner' }).click();
    const bud = f.locator('.dest', { hasText: 'Mexico' }).locator('.bud').first(), text = await bud.textContent(), title = await bud.getAttribute('title');
    await p.close();
    return { text, title };
  };
  const two = await estimate({ children: [] }), four = await estimate({ children: [8, 11] });
  for (const e of [two, four]) {
    assert.match(e.text, /· about US\$[\d,]+$/);
    assert.match(e.title, /^Flights about US\$[\d,]+ and about US\$[\d,]+ on the ground/);
  }
  const n = (e) => +e.title.match(/Flights about US\$([\d,]+)/)[1].replace(/,/g, '');
  assert.ok(Math.abs(n(four) / n(two) - 2) < 0.01, `${two.title} / ${four.title}`);
});

test('a flight home of a return fare whose day moved is in the return fare, never a price of zero', { skip }, async () => {
  const trip_id = await fromFare('Greece', { from: 'WAW', to: 'ATH', price: 3120, currency: 'PLN', back: 'LO 6226, 12:40 ATH → 14:55 WAW' });
  const v = await view('update_trip', { trip_id, stops: [{ place: 'Athens', airport: 'ATH', lat: 37.98, lon: 23.73, nights: 12 }] });
  const home = v.legs.find((l) => l.kind === 'home');
  assert.equal(home.stale?.part, 'return');
  const { p, f } = await open({ trip_id });
  await f.locator(`.row[data-leg="${home.key}"]`).click();
  const note = f.locator('.note.warn', { hasText: 'A flight was chosen for' });
  assert.match(await note.textContent(), /14:55 WAW, in the return fare \(PLN\s3,120 for both ways\)\. /);
  await p.close();
});
