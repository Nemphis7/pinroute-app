// The design fixes of 14 Dec 2026: the nights strip as long as each stay's nights, one caption naming the picked stop
// where the segments are too short for names, the card's next step in place names with its two actions at the bottom,
// and the progress chips as shortcuts to the first thing still open. Skipped where Playwright is missing.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { build } from 'esbuild';
import { startServer, connect, THAILAND_TRIP } from './helpers.mjs';

let chromium = null;
try { ({ chromium } = createRequire(import.meta.url)('playwright')); } catch { /* optional */ }
const skip = !chromium && 'Playwright not installed';

let srv, client, browser, tripId, hostJs;
async function openHost(width, full) {
  const p = await browser.newPage({ viewport: { width: Math.max(width, full[0]) + 20, height: 1000 } });
  p.on('pageerror', (e) => console.error('page error:', e.message));
  await p.goto(`${srv.base}/__host`);
  await p.evaluate(([u, id, inl, fu]) => window.startHost(u, { trip_id: id }, 'light', { inline: inl, full: fu }), [srv.url, tripId, [width, 600], full]);
  await p.frameLocator('#planner').locator('#strip .seg').first().waitFor();
  return p;
}

before(async () => {
  if (!chromium) return;
  hostJs = (await build({ entryPoints: [new URL('./host/host.js', import.meta.url).pathname], bundle: true, format: 'iife', platform: 'browser', write: false })).outputFiles[0].text;
  srv = await startServer((app) => {
    app.get('/__host', (req, res) => res.type('html').send('<!doctype html><meta charset="utf-8"><body style="margin:0"><script src="/__host.js"></script>'));
    app.get('/__host.js', (req, res) => res.type('js').send(hostJs));
  });
  client = await connect(srv.url);
  tripId = (await client.callTool({ name: 'create_trip', arguments: THAILAND_TRIP })).structuredContent.trip.id;
  browser = await chromium.launch();
});
after(async () => { await browser?.close(); await client?.close(); srv?.server.close(); });

test('the nights strip: each segment grows with its nights', { skip }, async () => {
  const p = await openHost(760, [1100, 800]);
  const f = p.frameLocator('#planner');
  const stays = THAILAND_TRIP.stops.filter((x) => x.nights > 0);
  const grow = await f.locator('#strip .seg').evaluateAll((els) => els.map((e) => e.style.flexGrow));
  assert.deepEqual(grow, stays.map((x) => String(x.nights)));
  await p.close();
});

test('on a phone the strip names the picked stop under it; wide, the segments carry the names', { skip }, async () => {
  const p = await openHost(390, [390, 780]);
  const f = p.frameLocator('#planner');
  const first = THAILAND_TRIP.stops[0];
  assert.match(await f.locator('#strip .strip-cap').textContent(), new RegExp(`^1 · ${first.place} · ${first.nights} night`));
  await p.close();
  const w = await openHost(760, [1600, 800]);
  await w.frameLocator('#planner').getByRole('button', { name: 'Open planner' }).click();
  await w.frameLocator('#planner').locator('#app[data-layout="app"]').waitFor();
  assert.equal(await w.frameLocator('#planner').locator('#strip .strip-cap').count(), 0, 'every segment has room for its name');
  await w.close();
});

test('the card: the next step names places, and it sits beside Open planner at the bottom', { skip }, async () => {
  const p = await openHost(760, [1100, 800]);
  const f = p.frameLocator('#planner');
  const next = f.locator('.card-foot button.next');
  assert.equal(await next.count(), 1);
  const out = (await client.callTool({ name: 'open_planner', arguments: { trip_id: tripId } })).structuredContent.legs.find((l) => l.mode === 'flight');
  assert.ok(out.fromName && out.fromName !== out.from, 'a flight leg carries place names');
  assert.match(await next.locator('b').textContent(), new RegExp(`^Choose flight: ${out.fromName} → ${out.toName} ${out.from} → ${out.to}$`));
  assert.equal(await f.locator('.card-foot #open-row button', { hasText: 'Open planner' }).count(), 1);
  const [a, b] = await Promise.all([next.boundingBox(), f.getByRole('button', { name: 'Open planner' }).boundingBox()]);
  assert.ok(Math.abs((a.y + a.height / 2) - (b.y + b.height / 2)) < 2, 'side by side on a wide card');
  assert.ok(b.height >= 44, 'Open planner is a 44 px target');
  await p.close();
});

test('the progress chips open the first thing still to do of their kind', { skip }, async () => {
  // Full screen on a computer: the chips sit in the banner of the route overview
  const p = await openHost(760, [1100, 1000]);
  const f = p.frameLocator('#planner');
  await f.getByRole('button', { name: 'Open planner' }).click();
  await f.locator('#app[data-layout="app"]').waitFor();
  assert.equal(await f.locator('button.pchip[aria-label^="Hotels chosen"]').count(), 1, 'no hotel chosen yet, so the chip is a button');
  await f.locator('button.pchip[aria-label^="Flights chosen"]').click();
  const firstFlight = (await client.callTool({ name: 'open_planner', arguments: { trip_id: tripId } })).structuredContent.legs.find((l) => l.mode === 'flight');
  assert.equal(await f.locator('.row.leg[aria-current="true"]').getAttribute('data-leg'), firstFlight.key, 'the first flight not chosen yet');
  await p.close();
  // On a phone the chips stay under the banner; the hotel chip opens the first stop without a hotel
  const m = await openHost(390, [390, 780]);
  const g = m.frameLocator('#planner');
  await g.getByRole('button', { name: 'Open planner' }).click();
  await g.locator('#app[data-layout="app"]').waitFor();
  assert.ok(await g.locator('#detail').isHidden(), 'a phone opens on the route list');
  await g.locator('button.pchip[aria-label^="Hotels chosen"]').click();
  await g.locator('#detail').waitFor({ state: 'visible' });
  assert.equal(await g.locator('.detail h2').first().textContent(), THAILAND_TRIP.stops[0].place);
  assert.equal(await g.locator('.row.stop[aria-current="true"]').getAttribute('data-stop'), '0', 'the first stop without a hotel is picked');
  await m.close();
});
