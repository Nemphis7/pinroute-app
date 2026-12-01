// Photos on the map: a place with a photo is a round picture on its pin, the card shows it with the photographer's credit
// and a link to its page, and a photo that does not load leaves the plain pin. Skipped where Playwright is missing.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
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
  }, { PUBLIC_URL: 'https://places.test' });
  client = await connect(srv.url);
  tripId = (await client.callTool({ name: 'create_trip', arguments: THAILAND_TRIP })).structuredContent.trip.id;
  browser = await chromium.launch();
  page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  page.on('pageerror', (e) => console.error('page error:', e.message));
  // The photo host: Koh Samui's photos load, Koh Phangan's fail, the rest load too
  await page.route('https://places.test/places/**', (r) => {
    const f = r.request().url().split('/places/')[1];
    if (f.startsWith('th-koh-phangan')) return r.abort();
    return r.fulfill({ body: readFileSync(new URL(`../src/data/photos/${f}`, import.meta.url)), contentType: 'image/jpeg' });
  });
  await page.goto(`${srv.base}/__host`);
  await page.evaluate(([u, id]) => window.startHost(u, { trip_id: id }, 'light', { inline: [760, 400], full: [1280, 900] }), [srv.url, tripId]);
  await frame().locator('#strip .seg').first().waitFor();
  await frame().getByRole('button', { name: 'Open planner' }).click();
  await frame().locator('#app[data-layout="app"]').waitFor();
  await frame().locator('#build-open').click();
  await frame().locator('.bm .cand').first().waitFor();
});
after(async () => { await browser?.close(); await client?.close(); srv?.server.close(); });
const frame = () => page.frameLocator('#planner');

test('a place with a photo is a round picture on its pin; one whose photo fails is the plain pin', { skip }, async () => {
  const samui = frame().locator('.bm .cand[aria-label^="Koh Samui"]');
  assert.equal(await samui.locator('image.ph').count(), 1);
  assert.match(await samui.locator('image.ph').getAttribute('href'), /^https:\/\/places\.test\/places\/th-koh-samui-s\.jpg$/);
  const phangan = frame().locator('.bm .cand[aria-label^="Koh Phangan"]');
  await phangan.locator('.plus').waitFor({ state: 'attached' });
  assert.equal(await phangan.locator('image.ph').count(), 0, 'the failed photo is gone');
});

test('the card shows the photo, the photographer and a link to the photo\'s page', { skip }, async () => {
  await frame().locator('.bm .cand[aria-label^="Koh Samui"]').press('Enter');
  const card = frame().locator('.bm-card');
  await card.locator('.pc-art img').waitFor();
  const credit = card.locator('.pc-credit');
  assert.match(await credit.textContent(), /^Photo: .+ · CC .+ · Wikimedia Commons$/);
  assert.equal(await credit.evaluate((e) => e.tagName), 'BUTTON');
  await card.press('Escape');
});
