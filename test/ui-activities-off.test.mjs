// Tours at a stop with Amadeus switched off: an open stop shows GetYourGuide and Klook search links by itself, nothing else.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { build } from 'esbuild';
import { startServer, connect, THAILAND_TRIP, toTrip } from './helpers.mjs';
import { fakeAmadeus } from './fake-amadeus.mjs';

let chromium = null;
try { ({ chromium } = createRequire(import.meta.url)('playwright')); } catch { /* optional */ }
const skip = !chromium && 'Playwright not installed';

let am, srv, client, browser, page, tripId;
before(async () => {
  if (!chromium) return;
  am = await fakeAmadeus();
  const hostJs = (await build({ entryPoints: [new URL('./host/host.js', import.meta.url).pathname], bundle: true, format: 'iife', platform: 'browser', write: false })).outputFiles[0].text;
  srv = await startServer((app) => {
    app.get('/__host', (req, res) => res.type('html').send('<!doctype html><meta charset="utf-8"><body style="margin:0"><script src="/__host.js"></script>'));
    app.get('/__host.js', (req, res) => res.type('js').send(hostJs));
  }, { AMADEUS_ENABLED: '', AMADEUS_API_KEY: 'am-test', AMADEUS_GATEWAY_URL: am.url, TRAVELPAYOUTS_MARKER: '' });
  client = await connect(srv.url);
  tripId = (await client.callTool({ name: 'create_trip', arguments: THAILAND_TRIP })).structuredContent.trip.id;
  browser = await chromium.launch();
  page = await browser.newPage({ viewport: { width: 1200, height: 1700 } });
  page.on('pageerror', (e) => console.error('page error:', e.message));
  await page.goto(`${srv.base}/__host`);
  await page.evaluate(([u, id]) => window.startHost(u, { trip_id: id }, 'light', { inline: [760, 400], full: [1100, 900] }), [srv.url, tripId]);
  await page.frameLocator('#planner').locator('#strip .seg').first().waitFor();
});
after(async () => { await browser?.close(); await client?.close(); srv?.server.close(); am?.close(); });
const frame = () => page.frameLocator('#planner');

test('with Amadeus off the stop offers tour search links, not a tour list', { skip }, async () => {
  await frame().getByRole('button', { name: 'Open planner' }).click();
  await frame().locator('.row.stop', { hasText: 'Koh Lanta' }).click();
  await frame().getByRole('button', { name: 'Tours on GetYourGuide' }).waitFor();
  assert.equal(await frame().getByRole('button', { name: 'Tours on Klook' }).count(), 1);
  assert.ok((await frame().getByRole('button', { name: 'Tours on GetYourGuide' }).boundingBox()).height >= 32, 'a full button like the others, not a text link');
  assert.equal(await frame().getByText('No tours found').count(), 0);
  assert.equal(await frame().getByRole('button', { name: 'Tour links for Koh Lanta' }).count(), 0, 'no button to tap first: the links load when the stop opens');
  // another stop gets its own links the same way
  await toTrip(frame());
  await frame().locator('.row.stop', { hasText: 'Ao Nang' }).click();
  await frame().getByRole('button', { name: 'Tours on GetYourGuide' }).waitFor();
  assert.equal(am.calls.length, 0, 'nothing reached Amadeus');
});

test('a look-up that failed is made again when the stop or the leg is opened again, and the booking links are back', { skip }, async () => {
  const p2 = await browser.newPage({ viewport: { width: 1200, height: 1700 } }), f = p2.frameLocator('#planner'), asked = { find_activities: 0, find_transport: 0 };
  let down = true;
  await p2.route(srv.url, (route) => {
    const name = JSON.parse(route.request().postData() || '{}').params?.name;
    if (!(name in asked)) return route.continue();
    asked[name] += 1;
    return down ? route.abort() : route.continue();
  });
  try {
    await p2.goto(`${srv.base}/__host`);
    await p2.evaluate(([u, id]) => window.startHost(u, { trip_id: id }, 'light', { inline: [760, 400], full: [1100, 900] }), [srv.url, tripId]);
    await f.getByRole('button', { name: 'Open planner' }).click();
    const stop = f.locator('.row.stop', { hasText: 'Koh Lanta' }), leg = f.locator('.rl-leg:not(.fly) .row.leg').first();
    const tours = f.getByRole('button', { name: 'Tours on GetYourGuide' }), sites = f.locator('.acts.sites button');
    const until = async (ok, what) => { for (let i = 0; i < 60 && !ok(); i++) await p2.waitForTimeout(50); assert.ok(ok(), what); };
    await stop.click();
    await until(() => asked.find_activities, 'the tour sites are looked up');
    await toTrip(f);
    await leg.click();
    await f.locator('.note.warn', { hasText: 'did not work' }).or(f.locator('#detail .note.warn')).first().waitFor();
    assert.equal(await sites.count(), 0, 'no booking sites while the server is away');
    // Redraws on the open leg ask nothing: a server that is down is left alone
    const rides = asked.find_transport;
    await f.locator('#detail').evaluate(() => window.dispatchEvent(new Event('resize')));
    await p2.waitForTimeout(200);
    assert.equal(asked.find_transport, rides, 'asked once for the leg while it stays open');
    down = false;
    await toTrip(f);
    await stop.click();
    await tours.waitFor();
    await toTrip(f);
    await leg.click();
    await sites.first().waitFor();
    assert.equal(await f.locator('#detail .note.warn').count(), 0, 'and the message is gone');
  } finally { await p2.close(); }
});
