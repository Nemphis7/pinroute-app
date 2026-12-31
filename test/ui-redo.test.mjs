// Redoing the route of a planned trip: from the card in the chat, the route list or the trip menu, the traveller can
// pick another route option, ask Claude for new routes, or start over on the map. Flights, dates and travellers stay;
// anything chosen that a new route leaves out is named before it goes, and the old route stays an option.
// Skipped where Playwright is missing.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { build } from 'esbuild';
import { startServer, connect, START } from './helpers.mjs';

let chromium = null;
try { ({ chromium } = createRequire(import.meta.url)('playwright')); } catch { /* optional */ }
const skip = !chromium && 'Playwright not installed';

let srv, client, browser, page, trip;
const frame = () => page.frameLocator('#planner');
const call = async (name, args) => { const r = await client.callTool({ name, arguments: args }); if (r.isError) throw new Error(r.content[0].text); return r.structuredContent; };
const S = (a) => a.map(([place, nights, island]) => ({ place, nights, ...(island ? { island: true } : {}) }));
const sig = (v) => v.stops.map((x) => `${x.place}:${x.nights}`).join(' > ');
const CLASSIC = 'Trapani:2 > Palermo:3 > Taormina:3 > Siracusa:4 > Agrigento:2 > Trapani:0';

before(async () => {
  if (!chromium) return;
  const hostJs = (await build({ entryPoints: [new URL('./host/host.js', import.meta.url).pathname], bundle: true, format: 'iife', platform: 'browser', write: false })).outputFiles[0].text;
  srv = await startServer((app) => {
    app.get('/__host', (req, res) => res.type('html').send('<!doctype html><meta charset="utf-8"><body style="margin:0"><script src="/__host.js"></script>'));
    app.get('/__host.js', (req, res) => res.type('js').send(hostJs));
  });
  client = await connect(srv.url);
  trip = (await call('add_booked_flight', { out: { from: 'CRL', to: 'TPS', date: '2027-06-19', departs: '06:25', arrives: '08:55' }, back: { from: 'TPS', to: 'CRL', date: '2027-07-03', departs: '09:20', arrives: '11:50' }, adults: 2, country: 'Italy', name: 'Sicily · June 2027' })).trip;
  await call('suggest_routes', { trip_id: trip.id, options: [
    { name: 'The classic loop', why: 'The best-known sights', stops: S([['Trapani', 2], ['Palermo', 3], ['Taormina', 3], ['Siracusa', 4], ['Agrigento', 2], ['Trapani', 0]]) },
    { name: 'Slow west', why: 'Short drives', stops: S([['Trapani', 2], ['Favignana', 3, 1], ['Marsala', 2], ['Scopello', 3], ['Palermo', 4], ['Trapani', 0]]) }] });
  const v = await call('choose_route', { trip_id: trip.id, option: 'A' });
  const taormina = v.stays.find((x) => x.place === 'Taormina');
  await call('choose_stay', { trip_id: trip.id, stay_key: taormina.key, name: 'Villa Sole', booked: true });
  await call('save_activity', { trip_id: trip.id, place: 'Taormina', name: 'Etna jeep tour', booked: true });
  browser = await chromium.launch();
  page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  page.on('pageerror', (e) => console.error('page error:', e.message));
  await page.goto(`${srv.base}/__host`);
  await page.evaluate(([u, id]) => window.startHost(u, { trip_id: id }, 'light', { inline: [390, 700], full: [390, 844] }), [srv.url, trip.id]);
  await frame().locator('#strip .seg').first().waitFor();
});
after(async () => { await browser?.close(); await client?.close(); srv?.server.close(); });

test('Redo route, from the route in the planner the card opens, offers the three ways to redo it', { skip }, async () => {
  assert.equal(await frame().locator('#redo-card').count(), 0, 'the card keeps to two actions; Redo route is in the planner');
  await frame().getByRole('button', { name: 'Open planner' }).click();
  await frame().locator('#app[data-layout="app"]').waitFor();
  await frame().locator('#redo-open').click();
  await frame().locator('[role="dialog"]', { hasText: 'Redo route planning' }).waitFor();
  assert.match(await frame().locator('.dlg-body .meta').first().textContent(), /Your flights, dates \(.+\) and 2 travellers stay as they are/);
  assert.match(await frame().locator('#redo-options').textContent(), /Pick from your 2 route options.*Route A is your route now/);
  await frame().locator('#redo-ask').waitFor();
  await frame().locator('#redo-map').waitFor();
});

test('picking another option names the booked stay and activity it takes off the route before switching', { skip }, async () => {
  await frame().locator('#redo-options').click();
  await frame().locator('.route-opt', { hasText: 'Slow west' }).click();
  await frame().getByRole('button', { name: 'Use this route' }).click();
  const dlg = frame().locator('[role="dialog"]', { hasText: 'Switch to "Slow west"?' });
  await dlg.waitFor();
  assert.match(await dlg.textContent(), /your stay at Villa Sole in Taormina \(marked booked\).*Etna jeep tour in Taormina \(marked booked\).*Got a Plan keeps them saved, so they show again if you switch back.*cancelling with the hotel/);
  await frame().locator('#dlg-keep').click();
  assert.equal(sig(await call('open_planner', { trip_id: trip.id })), CLASSIC, 'Keep leaves the route as it is');
  await frame().getByRole('button', { name: 'Routes', exact: true }).click();
  await frame().getByRole('button', { name: 'Back to my route' }).click();
});

test('the route list and the trip menu both lead to it; Ask Claude sends the wish along', { skip }, async () => {
  await frame().locator('#redo-open').click();
  await frame().locator('#redo-note').fill('more beach days');
  await frame().locator('#redo-ask').click();
  await page.waitForFunction(() => /^Suggest 2 or 3 other routes/.test(window.__messages.at(-1)?.content[0].text || ''));
  const msg = await page.evaluate(() => window.__messages.at(-1).content[0].text);
  assert.match(msg, new RegExp(`trip_id "${trip.id}".*Keep Trapani first and Trapani last, and all 14 nights.*spend the last night in Trapani.*This time: "more beach days"`));
  await frame().locator('#trip-menu').click();
  await frame().getByRole('menuitem', { name: 'Redo route planning…' }).click();
  await frame().locator('#redo-map').waitFor();
});

test('starting over keeps the flights and the old route as an option, then opens the map', { skip }, async () => {
  await frame().locator('#redo-map').click();
  const dlg = frame().locator('[role="dialog"]', { hasText: 'Start the route over?' });
  await dlg.waitFor();
  assert.match(await dlg.textContent(), /Trapani stays, with all 14 nights.*is kept as a route option.*Villa Sole in Taormina/);
  await dlg.getByRole('button', { name: 'Start over' }).click();
  await frame().locator('#app[data-build="true"]').waitFor();
  const v = await call('open_planner', { trip_id: trip.id });
  assert.equal(sig(v), 'Trapani:14 > Trapani:0');
  assert.deepEqual(v.options.map((o) => o.name), ['The classic loop', 'Slow west'], 'the old route was already an option, so it is kept as it is');
  assert.equal(v.legs.filter((l) => l.mode === 'flight' && l.booked).length, 2, 'the booked flights stay');
  assert.equal(v.stays.find((x) => x.place === 'Trapani').nights, 14);
  await page.waitForFunction(() => /started the route of "Sicily · June 2027".*kept as a route option/.test(window.__context.at(-1)?.content[0].text || ''));
});

// Koh Phi Phi, Koh Lanta, Krabi and Ao Nang are all KBV, so the first hop of both routes has the same key
test('a ferry booked between two islands is named when the other route joins other towns of their airport that day', { skip }, async () => {
  const islands = S([['Koh Phi Phi', 3, 1], ['Koh Lanta', 3, 1], ['Ao Nang', 2]]), v = await call('create_trip', { name: 'Islands', start: START, adults: 2, stops: islands });
  await call('mark_leg', { trip_id: v.trip.id, leg_key: v.legs[0].key, booked: true, note: 'REF 77' });
  await call('suggest_routes', { trip_id: v.trip.id, options: [{ name: 'Island hop', stops: islands }, { name: 'Mainland first', stops: S([['Krabi', 3], ['Ao Nang', 3], ['Koh Lanta', 2, 1]]) }] });
  await page.goto(`${srv.base}/__host`);
  await page.evaluate(([u, id]) => window.startHost(u, { trip_id: id }, 'light', { inline: [390, 700], full: [390, 844] }), [srv.url, v.trip.id]);
  await frame().getByRole('button', { name: 'Open planner' }).click();
  await frame().locator('#redo-open').click();
  await frame().locator('#redo-options').click();
  await frame().locator('.route-opt', { hasText: 'Mainland first' }).click();
  await frame().getByRole('button', { name: 'Use this route' }).click();
  const dlg = frame().locator('[role="dialog"]', { hasText: 'Switch to "Mainland first"?' });
  await dlg.waitFor({ timeout: 10000 });
  assert.match(await dlg.textContent(), /This takes the ferry Koh Phi Phi → Koh Lanta \(marked booked\) off your route/);
});
