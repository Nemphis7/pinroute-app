// A one-stop trip from a fare: building from must-sees keeps the flight home and the nights. Skipped where Playwright is missing.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { build } from 'esbuild';
import { startServer, connect, addDays, START } from './helpers.mjs';

let chromium = null;
try { ({ chromium } = createRequire(import.meta.url)('playwright')); } catch { /* optional */ }
const skip = !chromium && 'Playwright not installed';

let srv, client, browser, page;
before(async () => {
  if (!chromium) return;
  const hostJs = (await build({ entryPoints: [new URL('./host/host.js', import.meta.url).pathname], bundle: true, format: 'iife', platform: 'browser', write: false })).outputFiles[0].text;
  srv = await startServer((app) => {
    app.get('/__host', (req, res) => res.type('html').send('<!doctype html><meta charset="utf-8"><body style="margin:0"><script src="/__host.js"></script>'));
    app.get('/__host.js', (req, res) => res.type('js').send(hostJs));
  });
  client = await connect(srv.url);
  browser = await chromium.launch();
  page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
});
after(async () => { await browser?.close(); await client?.close(); srv?.server.close(); });
const frame = () => page.frameLocator('#planner');
const call = async (name, arguments_) => client.callTool({ name, arguments: arguments_ });

async function startTrip() {
  const d = (n) => addDays(START, n);
  await call('plan_new_trip', { reset: true, country: 'Thailand', free_from: d(0), free_until: d(20), min_nights: 6, max_nights: 6, adults: 2, home_airports: ['FRA'], interests: ['beach', 'hiking'] });
  const fare = { from: 'FRA', to: 'BKK', depart: d(1), return: d(7), price: 900, currency: 'EUR', adults: 2, airline: 'XX', out: 'XX 1, 10:00 FRA → 14:00 BKK', back: 'XX 2, 16:00 BKK → 20:00 FRA', stops: 0, source: 'LetsFG' };
  const text = (await call('save_flight_deals', { country: 'Thailand', deals: [fare] })).content[0].text;
  const tripId = (await call('start_trip_from_flight', { deal_id: text.match(/deal id (dl_[\w-]+)/)[1] })).structuredContent.trip.id;
  await page.goto(`${srv.base}/__host`);
  await page.evaluate(([u, id]) => window.startHost(u, { trip_id: id }, 'light', { inline: [760, 400], full: [1280, 900] }), [srv.url, tripId]);
  await frame().getByRole('button', { name: 'Open planner' }).click();
  await frame().locator('#build-open, .bl-musts .chips .chip').first().waitFor();
  if (await frame().locator('#build-open').count()) await frame().locator('#build-open').click();
  await frame().locator('.bl-musts .chips .chip').first().waitFor();
  return tripId;
}
const stopsOf = async (id) => (await call('open_planner', { trip_id: id })).structuredContent.stops;

test('adding a place by hand closes the route at the airport, a night on that last stop adds no second one, and taking the place away makes it one stop again', { skip }, async () => {
  const tripId = await startTrip();
  await frame().locator('#bl-q').fill('Chiang Mai');
  await frame().locator('.bl-search button, .bl-found button, [role="option"]').first().click();
  await frame().locator('.bl-stop').nth(2).waitFor();
  assert.equal(await frame().locator('.bl-stop').count(), 3);
  await frame().locator('.bl-stop').nth(2).getByRole('button', { name: /One night more/ }).click();
  await page.waitForTimeout(300);
  assert.equal(await frame().locator('.bl-stop').count(), 3, 'no second closing stop');
  if (!(await frame().getByRole('button', { name: 'Remove' }).count())) await frame().locator('.bl-stop .bl-name').nth(1).click();
  await frame().getByRole('button', { name: 'Remove' }).click();
  await frame().locator('.bl-stop').nth(1).waitFor({ state: 'detached' });
  assert.equal(await frame().locator('.bl-stop').count(), 1);
  let stops = [];
  for (let i = 0; i < 40; i++) { stops = await stopsOf(tripId); if (stops.length === 1) break; await page.waitForTimeout(150); }
  assert.equal(stops.length, 1);
});

test('a one-stop trip from a fare keeps its flight home from the airport it landed at, and keeps no more places than the nights allow', { skip }, async () => {
  const d = (n) => addDays(START, n);
  await call('plan_new_trip', { reset: true, country: 'Thailand', free_from: d(0), free_until: d(20), min_nights: 3, max_nights: 3, adults: 2, home_airports: ['FRA'], interests: ['beach', 'hiking'] });
  const fare = { from: 'FRA', to: 'BKK', depart: d(1), return: d(4), price: 900, currency: 'EUR', adults: 2, airline: 'XX', out: 'XX 1, 10:00 FRA → 14:00 BKK', back: 'XX 2, 16:00 BKK → 20:00 FRA', stops: 0, source: 'LetsFG' };
  const text = (await call('save_flight_deals', { country: 'Thailand', deals: [fare] })).content[0].text;
  const dealId = text.match(/deal id (dl_[\w-]+)/)[1];
  const tripId = (await call('start_trip_from_flight', { deal_id: dealId })).structuredContent.trip.id;
  await page.goto(`${srv.base}/__host`);
  await page.evaluate(([u, id]) => window.startHost(u, { trip_id: id }, 'light', { inline: [760, 400], full: [1280, 900] }), [srv.url, tripId]);
  await frame().getByRole('button', { name: 'Open planner' }).click();
  await frame().locator('#build-open').click();
  await frame().locator('.bl-musts .chips .chip').first().waitFor();
  for (const i of [0, 1, 2]) await frame().locator('.bl-musts .chips .chip').nth(i).click();
  await frame().locator('#musts-build').click();
  await frame().locator('.bl-note, .note[role="status"]').waitFor();
  await frame().locator('#bl-done').click();
  let stops = [];
  for (let i = 0; i < 40; i++) { stops = (await call('open_planner', { trip_id: tripId })).structuredContent.stops; if (stops.length > 1) break; await page.waitForTimeout(150); }
  assert.equal(stops.length, 4, 'the first stop, two places (a 3-night trip has nights for two) and the airport again');
  assert.equal(stops.at(-1).nights, 0);
  assert.equal(stops.at(-1).place, stops[0].place, 'the route ends where the flight home leaves');
  assert.equal(stops.reduce((n, x) => n + x.nights, 0), 3, 'the nights still add up to the flights');
  const legs = (await call('open_planner', { trip_id: tripId })).structuredContent.legs;
  assert.ok(legs.some((l) => l.kind === 'home' && l.chosen), 'the flight home is still chosen');

});
