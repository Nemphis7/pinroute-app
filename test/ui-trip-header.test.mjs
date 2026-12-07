// The trip's header: its menu opens out of the picture, so every entry can be tapped, on a computer and on a phone;
// and a chosen flight that lands the next day says so on its ticket. Runs in the stand-in host; skipped where
// Playwright is missing.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { build } from 'esbuild';
import { startServer, connect, THAILAND_TRIP } from './helpers.mjs';

let chromium = null;
try { ({ chromium } = createRequire(import.meta.url)('playwright')); } catch { /* optional */ }
const skip = !chromium && 'Playwright not installed';

let srv, client, browser, hostJs, trip;

async function openTrip(full, more = {}) {
  const page = await browser.newPage({ viewport: { width: 1200, height: 1000 } });
  page.on('pageerror', (e) => console.error('page error:', e.message));
  await page.goto(`${srv.base}/__host`);
  await page.evaluate(([u, a, o]) => window.startHost(u, a, 'light', o), [srv.url, { trip_id: trip.id }, { inline: [full[0], 420], full, ...more }]);
  const f = page.frameLocator('#planner');
  await f.locator('#app[data-screen]').waitFor();
  await f.getByRole('button', { name: 'Open planner' }).click();
  await f.locator('#app[data-layout="app"][data-screen="trip"]').waitFor();
  return { page, f };
}

before(async () => {
  if (!chromium) return;
  hostJs = (await build({ entryPoints: [new URL('./host/host.js', import.meta.url).pathname], bundle: true, format: 'iife', platform: 'browser', write: false })).outputFiles[0].text;
  srv = await startServer((app) => {
    app.get('/__host', (req, res) => res.type('html').send('<!doctype html><meta charset="utf-8"><body style="margin:0"><script src="/__host.js"></script>'));
    app.get('/__host.js', (req, res) => res.type('js').send(hostJs));
  });
  client = await connect(srv.url);
  trip = (await client.callTool({ name: 'create_trip', arguments: THAILAND_TRIP })).structuredContent.trip;
  browser = await chromium.launch();
});
after(async () => { await browser?.close(); await client?.close(); srv?.server.close(); });

// Each entry is the topmost thing at its own middle: nothing clips it or lies over it
const reachable = (f) => f.locator('body').evaluate(() => [...document.querySelectorAll('.trip-menu [role="menuitem"]')].map((m) => {
  const r = m.getBoundingClientRect(), top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
  return [m.textContent, top === m || m.contains(top)];
}));

for (const [where, full, more] of [
  ['on a computer', [1100, 720], {}],
  ['on a phone', [390, 760], { context: { platform: 'mobile', safeAreaInsets: { top: 0, right: 0, bottom: 90, left: 0 } } }],
]) {
  test(`${where}: every entry of the trip menu can be tapped, down to Delete trip`, { skip }, async () => {
    const { page, f } = await openTrip(full, more);
    await f.locator('#trip-menu').click();
    await f.getByRole('menuitem', { name: /Rename/ }).waitFor();
    const items = await reachable(f);
    assert.ok(items.length >= 4, 'route planning, details, calendar and delete');
    assert.deepEqual(items.filter(([, ok]) => !ok).map(([name]) => name), [], 'no entry is cut off by the header or covered by the route below');
    await f.getByRole('menuitem', { name: 'Delete trip…' }).click({ timeout: 5000 });
    const dlg = f.getByRole('dialog');
    await dlg.waitFor();
    assert.match(await dlg.textContent(), /Thailand island hop/);
    await page.close();
  });
}

test('a long trip name without spaces wraps inside the header, on a phone card too', { skip }, async () => {
  const long = (await client.callTool({ name: 'create_trip', arguments: { name: 'thailand_vietnam_cambodia_laos_2027_with_everyone', start: THAILAND_TRIP.start, adults: 2, stops: [{ place: 'Bangkok', nights: 3 }] } })).structuredContent.trip;
  const page = await browser.newPage({ viewport: { width: 1200, height: 1000 } });
  await page.goto(`${srv.base}/__host`);
  await page.evaluate(([u, a, o]) => window.startHost(u, a, 'light', o), [srv.url, { trip_id: long.id }, { inline: [390, 420], full: [740, 720] }]);
  const f = page.frameLocator('#planner');
  await f.locator('#app[data-screen]').waitFor();
  const fits = () => f.locator('body').evaluate(() => { const hero = document.querySelector('.hero').getBoundingClientRect(), h1 = document.querySelector('.hero h1').getBoundingClientRect(); return document.documentElement.scrollWidth <= window.innerWidth && h1.right <= hero.right; });
  assert.equal(await fits(), true, 'the card in the chat');
  await f.getByRole('button', { name: 'Open planner' }).click();
  await f.locator('#app[data-layout="app"][data-screen="trip"]').waitFor();
  assert.equal(await fits(), true, 'full screen');
  await page.close();
});

test('a chosen flight that lands the next day says so on its ticket and in what is saved', { skip }, async () => {
  const { page, f } = await openTrip([1100, 720]);
  await f.locator('.row.leg').first().click();                       // the long flight out, FRA → BKK
  await f.getByRole('button', { name: 'Find flights', exact: true }).click();
  const overnight = f.locator('.fare', { has: f.locator('.arr .plus') }).first();
  await overnight.waitFor({ timeout: 30000 });
  const lands = (await overnight.locator('.arr').textContent()).replace(/\+\d$/, '');
  await overnight.getByRole('button', { name: 'Choose', exact: true }).click();
  await f.locator('.ticket').waitFor();
  assert.equal(await f.locator('.ticket .troute .time').last().textContent(), `${lands}+1`, 'the ticket keeps the +1 the fare showed');
  const v = (await client.callTool({ name: 'open_planner', arguments: { trip_id: trip.id } })).structuredContent;
  assert.match(v.legs[0].chosen.summary, new RegExp(`→ ${lands} BKK \\(\\+1\\)$`), 'saved the way the calendar reads it');
  await page.close();
});
