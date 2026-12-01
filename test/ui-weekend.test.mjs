// A one-place trip in the planner: a weekend trip started from a fare needs no route to plan, a longer one gets a
// "Just Lisbon" button that settles it, and a single-stop route option can be kept. A train hop reads "Train" in
// the route preview. Skipped where Playwright is missing.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { build } from 'esbuild';
import { startServer, connect, addDays, START } from './helpers.mjs';

let chromium = null;
try { ({ chromium } = createRequire(import.meta.url)('playwright')); } catch { /* optional */ }
const skip = !chromium && 'Playwright not installed';

let srv, client, browser, page;
const frame = () => page.frameLocator('#planner');
const call = async (name, args) => { const r = await client.callTool({ name, arguments: args }); if (r.isError) throw new Error(r.content[0].text); return r.structuredContent; };
const LIS = { place: 'Lisbon', airport: 'LIS', lat: 38.7223, lon: -9.1393 };
const SINTRA = { place: 'Sintra', airport: 'LIS', lat: 38.8029, lon: -9.3817 };

async function open(tripId) {
  await page.evaluate(([u, id]) => { document.querySelector('#planner')?.remove(); return window.startHost(u, { trip_id: id }, 'light', { inline: [1100, 600], full: [1100, 800] }); }, [srv.url, tripId]);
  await frame().getByRole('button', { name: 'Open planner' }).click();
  await frame().locator('#app[data-layout="app"]').waitFor();
}
// A trip from a fare, as the planner starts one
async function fromFare(nights) {
  await call('plan_new_trip', { reset: true, country: 'Portugal', adults: 2, home_airports: ['MUC'] });
  const d = (await call('save_flight_deals', { country: 'Portugal', deals: [{ from: 'MUC', to: 'LIS', depart: addDays(START, 30), return: addDays(START, 30 + nights), price: 580, currency: 'EUR', adults: 2, airline: 'TAP Portugal', source: 'Kiwi.com', stops: 0 }] })).deals[0];
  return (await call('start_trip_from_flight', { deal_id: d.id })).trip.id;
}

before(async () => {
  if (!chromium) return;
  const hostJs = (await build({ entryPoints: [new URL('./host/host.js', import.meta.url).pathname], bundle: true, format: 'iife', platform: 'browser', write: false })).outputFiles[0].text;
  srv = await startServer((app) => {
    app.get('/__host', (req, res) => res.type('html').send('<!doctype html><meta charset="utf-8"><body style="margin:0"><script src="/__host.js"></script>'));
    app.get('/__host.js', (req, res) => res.type('js').send(hostJs));
  });
  client = await connect(srv.url);
  browser = await chromium.launch();
  page = await browser.newPage({ viewport: { width: 1100, height: 800 } });
  page.on('pageerror', (e) => console.error('page error:', e.message));
  await page.goto(`${srv.base}/__host`);
});
after(async () => { await browser?.close(); await client?.close(); srv?.server.close(); });

test('a weekend in one city has no route to plan: its hotel and days come first', { skip }, async () => {
  await open(await fromFare(2));
  assert.equal(await frame().locator('.callout').count(), 0, 'no "route options" callout');
  assert.equal(await frame().locator('.routes-head').count(), 0, 'no route picker');
  await frame().getByText('Where to stay').first().waitFor();
  assert.doesNotMatch(await frame().locator('.pring').textContent(), /Route to plan/);
});

test('a week in one city offers "Just Lisbon", and one tap settles the route', { skip }, async () => {
  await open(await fromFare(7));
  // an unrouted trip opens on the map, which has the one-tap answer too
  await frame().locator('#app[data-build="true"]').waitFor();
  await frame().locator('#stay-put').click();
  await frame().getByText('Where to stay').first().waitFor();
  assert.equal(await frame().locator('.callout').count(), 0);
});

test('route options saved while the untouched map is open take its place', { skip }, async () => {
  const id = await fromFare(7);
  await open(id);
  await frame().locator('#app[data-build="true"]').waitFor();
  await call('suggest_routes', { trip_id: id, options: [
    { name: 'One base', stops: [{ ...LIS, nights: 7 }] },
    { name: 'A night in Sintra', stops: [{ ...LIS, nights: 3 }, { ...SINTRA, nights: 4 }, { ...LIS, nights: 0 }] }] });
  await frame().locator('body').evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await frame().getByRole('button', { name: /A night in Sintra/ }).first().waitFor();
  assert.equal(await frame().locator('#app').getAttribute('data-build'), 'false');
});

test('a one-stop option can be kept, and a train hop reads Train in the preview', { skip }, async () => {
  const id = await fromFare(7);
  await call('suggest_routes', { trip_id: id, options: [
    { name: 'One base', stops: [{ ...LIS, nights: 7 }] },
    { name: 'A night in Sintra', stops: [{ ...LIS, nights: 3 }, { ...SINTRA, nights: 4 }, { ...LIS, nights: 0 }] }] });
  await open(id);
  await frame().getByRole('button', { name: /A night in Sintra/ }).first().click();
  assert.match(await frame().locator('.opt-stops').textContent(), /Train/);
  assert.doesNotMatch(await frame().locator('.opt-stops').textContent(), /Drive/);
  await frame().getByRole('button', { name: /One base/ }).first().click();
  await frame().getByRole('button', { name: 'Keep this route' }).click();
  await frame().getByText('Where to stay').first().waitFor();
});

test('a trip from home by train opens on the first place to stay, with its two train legs listed', { skip }, async () => {
  const MUC = { place: 'Munich', nights: 0, lat: 48.1351, lon: 11.582 };
  const t = await call('create_trip', { name: 'Vienna weekend', start: START, adults: 2, stops: [MUC, { place: 'Vienna', nights: 2, airport: 'VIE', lat: 48.2082, lon: 16.3738 }, MUC] });
  await open(t.trip.id);
  await frame().getByText('Things to do in Vienna').first().waitFor();
  assert.equal(await frame().getByText(/Train · /).count(), 2);
});

test('a weekend flight search is one line once fares are in, and Edit search opens the whole card', { skip }, async () => {
  await call('plan_new_trip', { reset: true, adults: 2, home_airports: ['MUC'], free_from: addDays(START, 20), free_until: addDays(START, 40), min_nights: 2, max_nights: 3, compare: ['Portugal'], step: 'flights' });
  await call('save_flight_deals', { country: 'Portugal', deals: [{ from: 'MUC', to: 'LIS', depart: addDays(START, 20), return: addDays(START, 22), price: 579, currency: 'EUR', adults: 2, airline: 'TAP Portugal', source: 'Kiwi.com', stops: 0 }] });
  await page.evaluate(([u]) => { document.querySelector('#planner')?.remove(); return window.startHost(u, {}, 'light', { inline: [760, 420], full: [1100, 900], tool: 'plan_new_trip' }); }, [srv.url]);
  await frame().getByRole('button', { name: 'Open planner' }).click();
  await frame().locator('.fsearch.fs-sum').waitFor();
  assert.equal(await frame().locator('.fs-go').count(), 0);
  await frame().getByRole('button', { name: 'Edit search' }).click();
  await frame().locator('.fs-go').waitFor();
});
