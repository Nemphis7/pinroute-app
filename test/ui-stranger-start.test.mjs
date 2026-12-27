// What strangers ran into on the way from the start screen to a route (the walk of 26 December 2026), on a phone unless
// said otherwise. Each test sets up its own trip or draft; what the assistant would save is saved by the test.
// Skipped where Playwright is missing.
import { test, before, after, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { build } from 'esbuild';
import { startServer, connect, addDays, START } from './helpers.mjs';

let chromium = null;
try { ({ chromium } = createRequire(import.meta.url)('playwright')); } catch { /* optional */ }
const skip = !chromium && 'Playwright not installed';

let srv, client, browser, page;
const frame = () => page.frameLocator('#planner');
const call = async (name, args = {}) => { const r = await client.callTool({ name, arguments: args }); if (r.isError) throw new Error(r.content[0].text); return r.structuredContent; };
const messages = () => page.evaluate(() => window.__messages.map((m) => m.content[0].text));
const tool = (name, args) => page.evaluate(([n, a]) => window.__client.callTool({ name: n, arguments: a }), [name, args]);
const trips = async () => (await call('list_trips')).trips;
const fresh = () => call('delete_my_data', { confirm: true });
const PHONE = [390, 844], DESK = [1280, 900];

async function openHost(tool, args = {}, size = PHONE) {
  await page?.close();
  page = await browser.newPage({ viewport: { width: size[0], height: size[1] } });
  page.on('pageerror', (e) => console.error('page error:', e.message));
  await page.goto(`${srv.base}/__host`);
  await page.evaluate(([u, a, o]) => window.startHost(u, a, 'light', o), [srv.url, args, { inline: [Math.min(size[0], 760), 700], full: size, tool }]);
  await frame().locator('#app[data-screen]').waitFor();
}
const openHome = async (size) => { await openHost('open_planner', {}, size); await frame().getByRole('button', { name: 'Open Got a Plan' }).click(); await frame().locator('.home').waitFor(); };
const openTrip = async (id, size) => { await openHost('open_planner', { trip_id: id }, size); await frame().getByRole('button', { name: 'Open planner' }).click(); await frame().locator('#app[data-layout="app"]').waitFor(); };
const say = async (words) => { await frame().locator('#start-words').fill(words); await frame().locator('#start-go').click(); };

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

test('must-sees asked for on the start screen: the answer shows on the step that is open, and the trip the assistant makes opens', { skip }, async () => {
  await fresh();
  await call('show_answer', { key: 'new|start', answer: 'An answer about an older trip.' });
  await openHome();
  await say('What are the must-see places in Portugal?');
  await frame().locator('#days-first').waitFor();
  await page.waitForFunction(() => window.__messages.length > 0);
  await frame().locator('.note.busy', { hasText: 'Your assistant is setting up your trip' }).waitFor();
  assert.equal(await frame().locator('.answer').count(), 0, 'an answer from an earlier trip stays away');
  await call('show_answer', { key: 'new|start', answer: 'Lisbon, Porto and Sintra are the ones not to miss.' });
  await frame().locator('.answer', { hasText: 'Lisbon, Porto and Sintra' }).waitFor({ timeout: 20000 });
  assert.ok(await frame().locator('#days-first').count(), 'the step itself stays');
  const { trip } = await call('start_trip_without_flights', { country: 'Portugal' });
  await frame().locator('#app[data-screen="trip"]').waitFor({ timeout: 20000 });
  assert.equal(await page.evaluate(() => document.querySelector('#planner').contentWindow.__pinroute.view.trip.id), trip.id);
  // Back shows the new-trip screen and stays there: the trip does not open over and over
  await frame().getByRole('button', { name: 'Back', exact: true }).click();
  await frame().locator('#app[data-screen="new"]').waitFor();
  await page.waitForTimeout(16500);
  assert.equal(await frame().locator('#app').getAttribute('data-screen'), 'new');
});

test('"Plan the days first" right after the assistant made the trip opens that trip, not a second one', { skip }, async () => {
  await fresh();
  await openHome();
  await say('What are the must-see places in Portugal?');
  await frame().locator('#days-first').waitFor();
  const { trip } = await call('start_trip_without_flights', { country: 'Portugal' });
  await frame().locator('#days-first').click();
  await frame().locator('#app[data-screen="trip"]').waitFor();
  assert.deepEqual((await trips()).map((t) => t.id), [trip.id]);
});
