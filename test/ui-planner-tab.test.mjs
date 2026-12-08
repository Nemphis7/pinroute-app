// The Planner tab with one trip: a tap opens that trip's plan at once, from the new-trip steps too, with no list to pick
// from; on the trip itself it shows the list. Runs in the stand-in host; skipped where Playwright is missing.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { build } from 'esbuild';
import { startServer, connect, START } from './helpers.mjs';

let chromium = null;
try { ({ chromium } = createRequire(import.meta.url)('playwright')); } catch { /* optional */ }
const skip = !chromium && 'Playwright not installed';

let srv, client, browser;

async function openHost(full) {
  const page = await browser.newPage({ viewport: { width: 1200, height: 1000 } });
  page.on('pageerror', (e) => console.error('page error:', e.message));
  await page.goto(`${srv.base}/__host`);
  await page.evaluate(([u, o]) => window.startHost(u, {}, 'light', o), [srv.url, { inline: [760, 420], full }]);
  const f = page.frameLocator('#planner');
  await f.locator('#app[data-screen]').waitFor();
  // The only trip opens directly; these tests start from the start screen, one tap away under Home
  await f.getByRole('button', { name: 'Open planner' }).click();
  await f.locator('#app[data-layout="app"][data-screen="trip"]').waitFor();
  await f.getByRole('button', { name: 'Home', exact: true }).first().click();
  await f.locator('#app[data-layout="app"] .home').waitFor();
  return { page, f };
}

before(async () => {
  if (!chromium) return;
  const hostJs = (await build({ entryPoints: [new URL('./host/host.js', import.meta.url).pathname], bundle: true, format: 'iife', platform: 'browser', write: false })).outputFiles[0].text;
  srv = await startServer((app) => {
    app.get('/__host', (req, res) => res.type('html').send('<!doctype html><meta charset="utf-8"><body style="margin:0"><script src="/__host.js"></script>'));
    app.get('/__host.js', (req, res) => res.type('js').send(hostJs));
  });
  client = await connect(srv.url);
  await client.callTool({ name: 'create_trip', arguments: { name: 'Only one', start: START, adults: 2, stops: [{ place: 'Krabi', nights: 4 }] } });
  browser = await chromium.launch();
});
after(async () => { await browser?.close(); await client?.close(); srv?.server.close(); });

test('on a computer: from the new-trip steps, Planner opens the only trip\'s plan; on the trip it lists it', { skip }, async () => {
  const { page, f } = await openHost([1100, 800]);
  const places = f.getByRole('navigation', { name: 'Got a Plan' });
  await places.getByRole('button', { name: 'New trip' }).click();
  await f.locator('.nt').waitFor();
  await places.getByRole('button', { name: 'Planner' }).click();
  await f.locator('#app[data-screen="trip"]').waitFor();
  assert.equal(await f.locator('#trips-tab').getAttribute('aria-label'), 'Planner · Only one');
  assert.equal(await f.locator('#trips-menu').count(), 0, 'no list left open');
  await f.locator('#trips-tab').click();
  await f.getByRole('menuitem', { name: /^Only one/ }).waitFor();
  assert.equal(await f.locator('#app').getAttribute('data-screen'), 'trip', 'already on the only trip: the list, not a reload');
  // known to be the only trip: from elsewhere the tab is a plain way there, it promises no list and shows none
  await page.keyboard.press('Escape');
  await places.getByRole('button', { name: 'Home', exact: true }).click();
  await f.locator('.home').waitFor();
  assert.equal(await f.locator('#trips-tab').getAttribute('aria-haspopup'), null);
  await f.locator('#app').evaluate((el) => new MutationObserver(() => { if (document.getElementById('trips-menu')) window.__listed = true; }).observe(el, { childList: true, subtree: true }));
  await f.locator('#trips-tab').click();
  await f.locator('#app[data-screen="trip"]').waitFor();
  assert.equal(await f.locator('#app').evaluate(() => !!window.__listed), false, 'no list flashed on the way');
  await page.close();
});

test('on a phone: the Planner tab at the bottom opens the only trip', { skip }, async () => {
  const { page, f } = await openHost([390, 760]);
  assert.deepEqual(await f.locator('#tabs .tab.bottom').allTextContents(), ['Home', 'Planner', 'New trip']);
  await f.locator('#tabs').getByRole('button', { name: 'Planner' }).click();
  await f.locator('#app[data-screen="trip"]').waitFor();
  assert.equal(await f.locator('.bar-title').textContent(), 'Only one');
  await page.close();
});
