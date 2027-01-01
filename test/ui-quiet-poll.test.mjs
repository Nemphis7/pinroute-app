// While the planner waits for Claude it looks at the server every 8 s. A look that finds nothing new leaves the screen
// as it is: the waiting rows, their Refresh and every button stay the same elements, so a press under way is never
// swapped out from under the finger. Both waits are checked: the planner's own (ask() in ui/core.js) and the route
// builder's look for Claude's places (loadPlaces in ui/builder.js). The page's clock is Playwright's, so a look is
// brought on at once instead of waited for. Skipped where Playwright is missing.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { build } from 'esbuild';
import { startServer, connect, THAILAND_TRIP, toTrip } from './helpers.mjs';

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
  browser = await chromium.launch();
  page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  page.on('pageerror', (e) => console.error('page error:', e.message));
  await page.clock.install();   // time runs as usual until a test moves it on
  await page.goto(`${srv.base}/__host`);
  await page.evaluate(([u, id]) => window.startHost(u, { trip_id: id }, 'light', { inline: [760, 400], full: [1280, 900] }), [srv.url, tripId]);
  await frame().locator('#strip .seg').first().waitFor();
  await frame().getByRole('button', { name: 'Open planner' }).click();
  await frame().locator('#app[data-layout="app"]').waitFor();
});
after(async () => { await browser?.close(); await client?.close(); srv?.server.close(); });

const frame = () => page.frameLocator('#planner');
// Moves the clock past one 8 s look and waits until the server has answered every tool it calls (the planner's
// postMessage hop and its redraw, if any, follow within a moment)
async function oneLook(tools) {
  const answered = tools.map((name) => page.waitForResponse((r) => (r.request().postData() || '').includes(`"name":"${name}"`)).then((r) => r.finished()));
  await page.clock.runFor(8000);
  await Promise.all(answered);
  await page.waitForTimeout(300);
}
const marked = (mark) => frame().locator(`[data-quiet-mark="${mark}"]`).count();

test('while the planner waits for Claude, a look that finds nothing new leaves the waiting rows as they are', { skip }, async () => {
  await frame().locator('.row.stop', { hasText: 'Koh Lanta' }).click();
  await frame().locator('.detail .stay').getByRole('button', { name: 'Ask your assistant where to stay' }).click();
  const refresh = frame().locator('.detail .stay .skel').getByRole('button', { name: 'Refresh' });
  await refresh.waitFor();
  await refresh.evaluate((b) => { b.dataset.quietMark = 'stay'; });
  await oneLook(['open_planner', 'planner_answers']);
  assert.equal(await marked('stay'), 1, 'the same Refresh is still there: nothing was drawn again');
  assert.equal(await refresh.getAttribute('data-quiet-mark'), 'stay');
});

test('while the route builder waits for Claude\'s places, a look that finds the same places leaves the map as it is', { skip }, async () => {
  await toTrip(frame());
  await frame().locator('#build-open').click();
  await frame().locator('#app[data-build="true"]').waitFor();
  await frame().locator('.bm .cand').first().waitFor();
  await frame().getByRole('button', { name: 'Ask your assistant for places' }).click();
  const line = frame().locator('.skel-line', { hasText: 'Your assistant is finding places' });
  await line.waitFor();
  await line.evaluate((p) => { p.dataset.quietMark = 'ideas'; });
  await oneLook(['route_map']);
  assert.equal(await marked('ideas'), 1, 'the same waiting line is still there: nothing was drawn again');
  assert.equal(await line.getAttribute('data-quiet-mark'), 'ideas');
});
