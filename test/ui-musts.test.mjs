// Must-sees: the traveller keeps the places they do not want to miss, the ones that fit their wishes come first, and the
// stops and nights follow from what was kept. Skipped where Playwright is missing.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { build } from 'esbuild';
import { startServer, connect, THAILAND_TRIP } from './helpers.mjs';

let chromium = null;
try { ({ chromium } = createRequire(import.meta.url)('playwright')); } catch { /* optional */ }
const skip = !chromium && 'Playwright not installed';

let srv, client, browser, page, tripId;
before(async () => {
  if (!chromium) return;
  const hostJs = (await build({ entryPoints: [new URL('./host/host.js', import.meta.url).pathname], bundle: true, format: 'iife', platform: 'browser', write: false })).outputFiles[0].text;
  srv = await startServer((app) => {
    app.get('/__host', (req, res) => res.type('html').send('<!doctype html><meta charset="utf-8"><body style="margin:0"><script src="/__host.js"></script>'));
    app.get('/__host.js', (req, res) => res.type('js').send(hostJs));
  });
  client = await connect(srv.url);
  tripId = (await client.callTool({ name: 'create_trip', arguments: THAILAND_TRIP })).structuredContent.trip.id;
  await client.callTool({ name: 'update_trip', arguments: { trip_id: tripId, interests: ['Beaches', 'Hiking'] } });
  browser = await chromium.launch();
  page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  page.on('pageerror', (e) => console.error('page error:', e.message));
  await page.goto(`${srv.base}/__host`);
  await page.evaluate(([u, id]) => window.startHost(u, { trip_id: id }, 'light', { inline: [760, 400], full: [1280, 900] }), [srv.url, tripId]);
  await frame().locator('#strip .seg').first().waitFor();
  await frame().getByRole('button', { name: 'Open planner' }).click();
  await frame().locator('#app[data-layout="app"]').waitFor();
});
after(async () => { await browser?.close(); await client?.close(); srv?.server.close(); });

const frame = () => page.frameLocator('#planner');
const route = async () => (await client.callTool({ name: 'open_planner', arguments: { trip_id: tripId } })).structuredContent.stops.map((x) => `${x.place}:${x.nights}`).join(' > ');
const saved = async (want) => { for (let i = 0; i < 40; i++) { if ((await route()) === want) return; await page.waitForTimeout(150); } assert.equal(await route(), want); };
const lastContext = () => page.evaluate(() => window.__context.at(-1)?.content[0].text || '');

test('places that fit the wishes are ringed, listed first, and the route is built from the kept ones', { skip }, async () => {
  await frame().locator('#build-open').click();
  await frame().locator('#app[data-build="true"]').waitFor();
  await frame().locator('.bl-musts .chips .chip').first().waitFor();
  assert.ok(await frame().locator('.bm .cand.fit').count(), 'places that fit are ringed on the map');
  assert.ok(!/null/.test(await frame().locator('#list').innerText()), 'no stray "null" among the stops');
  const names = await frame().locator('.bl-musts .chips .chip').allTextContents();
  assert.ok(names.length >= 3 && names.length <= 12);
  assert.equal(await frame().locator('#musts-build').isDisabled(), true, 'nothing kept yet');
  for (const i of [0, 1, 2]) await frame().locator('.bl-musts .chips .chip').nth(i).click();
  assert.equal(await frame().locator('.bl-musts .chips .chip[aria-pressed="true"]').count(), 3);
  await frame().locator('#musts-build').click();
  const want = names.slice(0, 3);
  await frame().locator('.bl-stop', { hasText: want[0] }).waitFor();
  const rows = await frame().locator('.bl-stop .place').allTextContents();
  for (const n of want) assert.ok(rows.includes(n), `${n} is a stop`);
  assert.equal(rows.length, 11, 'the eight stops the route had stay, and the three kept places join them');
  assert.equal(rows[0], 'Bangkok', 'the trip still starts where it did');
  for (let i = 0; i < 40; i++) { const r = (await client.callTool({ name: 'open_planner', arguments: { trip_id: tripId } })).structuredContent.stops; if (r.length === 11) break; await page.waitForTimeout(150); }
  const stops = (await client.callTool({ name: 'open_planner', arguments: { trip_id: tripId } })).structuredContent.stops;
  assert.deepEqual(stops.map((x) => x.place).sort(), [...want, ...THAILAND_TRIP.stops.map((x) => x.place)].sort());
  assert.deepEqual(stops.map((x) => x.place).filter((n) => !want.includes(n)), THAILAND_TRIP.stops.map((x) => x.place), 'in the order they were in');
  assert.equal(stops.at(-1).nights, 0);
  assert.equal(stops.reduce((n, x) => n + x.nights, 0), THAILAND_TRIP.stops.reduce((n, x) => n + x.nights, 0), 'the trip is as long as it was');
  assert.ok(stops.slice(0, -1).every((x) => x.nights >= 1), 'every stop has a night');
  assert.equal(await frame().locator('.bl-musts .chips .chip[aria-pressed="true"]').count(), 0, 'kept places became stops');
});

test('a kind filter narrows the must-sees and fades the other pins', { skip }, async () => {
  const kinds = {};
  const placesOf = (await client.callTool({ name: 'route_map', arguments: { trip_id: tripId } })).structuredContent.places;
  for (const p of placesOf) kinds[p.name] = p.kinds || [];
  const bar = frame().locator('.bl-kinds');
  assert.equal(await bar.isVisible(), true);
  const chips = bar.locator('.chip');
  assert.equal((await chips.nth(0).getAttribute('data-kind')), 'all');
  assert.equal(await chips.nth(0).getAttribute('aria-pressed'), 'true');
  assert.equal(await chips.nth(1).getAttribute('data-kind'), 'beaches');
  assert.equal(await chips.nth(2).getAttribute('data-kind'), 'hiking');
  const place = frame().locator('.bl-musts .chips .chip');
  const names = await place.allTextContents();
  const other = names.find((n) => !(kinds[n] || []).includes('Beaches'));
  if (other) await place.filter({ hasText: other }).first().click();
  await chips.nth(1).click();
  assert.equal(await chips.nth(1).getAttribute('aria-pressed'), 'true');
  const all = frame().locator('.bl-musts .chips .chip');
  for (let i = 0, n = await all.count(); i < n; i++) {
    const c = all.nth(i), name = (await c.textContent()).trim();
    if ((await c.getAttribute('aria-pressed')) === 'true') assert.equal(name, other, 'only the kept place stays');
    else assert.ok((kinds[name] || []).includes('Beaches'), `${name} is a beaches place`);
  }
  if (other) assert.equal(await frame().locator('.bl-musts .chips .chip[aria-pressed="true"]').count(), 1);
  assert.ok(await frame().locator('.bm .cand.off').count() > 0, 'other pins fade');
  assert.equal(await frame().locator('.bm .cand.must.off').count(), 0, 'a kept place never fades');
  await chips.nth(0).click();
  assert.equal(await chips.nth(0).getAttribute('aria-pressed'), 'true');
  assert.equal(await frame().locator('.bm .cand.off').count(), 0);
  // by keyboard: the chip picked keeps the focus when the list is drawn again
  await chips.nth(2).focus();
  await page.keyboard.press('Enter');
  assert.equal(await chips.nth(2).getAttribute('aria-pressed'), 'true');
  assert.equal(await frame().locator('.bl-kinds .chip:focus').getAttribute('data-kind'), 'hiking');
  await chips.nth(0).click();
  if (other) await frame().locator('.bl-musts .chips .chip[aria-pressed="true"]').first().click();
  assert.equal(await frame().locator('.bl-musts .chips .chip[aria-pressed="true"]').count(), 0);
  await bar.locator('.chip[data-kind="beaches"]').click();
});

test('Claude is asked for places with the wishes', { skip }, async () => {
  const beaches = frame().locator('.bl-kinds .chip[data-kind="beaches"]');
  if ((await beaches.getAttribute('aria-pressed')) !== 'true') await beaches.click();
  await frame().getByRole('button', { name: 'Ask your assistant for places' }).click();
  await page.waitForFunction(() => window.__messages.length > 0);
  assert.match(await page.evaluate(() => window.__messages.at(-1).content[0].text), /What I want to do: Beaches, Hiking/);
  assert.match(await page.evaluate(() => window.__messages.at(-1).content[0].text), /looking at beaches right now/);
});
