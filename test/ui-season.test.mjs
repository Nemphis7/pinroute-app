// Dates changed in the planner itself: the server's line on a busy holiday the trip now runs into (seasonNote) goes on
// to the assistant with what the traveller did, as it would from the chat. In the stand-in host; skipped where
// Playwright is missing.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { build } from 'esbuild';
import { startServer, connect, toTrip } from './helpers.mjs';

let chromium = null;
try { ({ chromium } = createRequire(import.meta.url)('playwright')); } catch { /* optional */ }
const skip = !chromium && 'Playwright not installed';

let srv, client, browser, page, tripId;
const Y = new Date().getUTCFullYear() + 1;      // next year: its spring is always still ahead
const frame = () => page.frameLocator('#planner');
const lastContext = () => page.evaluate(() => window.__context.at(-1)?.content?.[0]?.text || '');
// Waits until the planner's latest word to the assistant reads so; on a timeout the words it did say are in the failure
const told = async (re) => {
  try { await page.waitForFunction((src) => new RegExp(src).test(window.__context.at(-1)?.content?.[0]?.text || ''), re.source, { timeout: 15000 }); }
  catch { assert.match(await lastContext(), re); }
};

before(async () => {
  if (!chromium) return;
  const hostJs = (await build({ entryPoints: [new URL('./host/host.js', import.meta.url).pathname], bundle: true, format: 'iife', platform: 'browser', write: false })).outputFiles[0].text;
  srv = await startServer((app) => {
    app.get('/__host', (req, res) => res.type('html').send('<!doctype html><meta charset="utf-8"><body style="margin:0"><script src="/__host.js"></script>'));
    app.get('/__host.js', (req, res) => res.type('js').send(hostJs));
  });
  client = await connect(srv.url);
  tripId = (await client.callTool({ name: 'create_trip', arguments: { name: 'Japan in spring', start: `${Y}-04-10`, adults: 2, home_airport: 'FRA',
    stops: [{ place: 'Tokyo', nights: 4, airport: 'HND', lat: 35.68, lon: 139.76 }, { place: 'Kyoto', nights: 4, airport: 'KIX', lat: 35.01, lon: 135.77 }] } })).structuredContent.trip.id;
  browser = await chromium.launch();
  page = await browser.newPage({ viewport: { width: 1200, height: 1000 } });
  page.on('pageerror', (e) => console.error('page error:', e.message));
  await page.goto(`${srv.base}/__host`);
  await page.evaluate(([u, id]) => window.startHost(u, { trip_id: id }, 'light', { inline: [760, 420], full: [1100, 900] }), [srv.url, tripId]);
  await frame().getByRole('button', { name: 'Open planner' }).click();
  await frame().locator('#app[data-layout="app"]').waitFor();
});
after(async () => { await browser?.close(); await client?.close(); srv?.server.close(); });

test('nights added by a tap and a first night moved in the details: the assistant hears of Golden Week once', { skip }, async () => {
  // Kyoto is 14 to 18 April. A night more says nothing new
  await frame().locator('.row.stop', { hasText: 'Kyoto' }).click();
  await frame().getByRole('button', { name: 'One night more' }).click();
  await frame().locator('.stepper .val', { hasText: '5 nights' }).waitFor();
  await told(/the traveller changed Kyoto to 5 nights; the later dates moved with it\.$/);

  // The first night moved by two weeks: Tokyo is 24 to 28 April, Kyoto 28 April to 3 May
  await toTrip(frame());
  await frame().getByRole('button', { name: 'Trip', exact: true }).click();
  await frame().getByRole('menuitem', { name: 'Rename and details…' }).click();
  const dlg = frame().getByRole('dialog', { name: 'Rename and details' });
  await dlg.locator('#ed-start').fill(`${Y}-04-24`);
  await dlg.getByRole('button', { name: 'Save' }).click();
  await dlg.waitFor({ state: 'detached' });
  await told(/changed the trip "Japan in spring" \(trp_[\w-]+\): start \d{4}-04-24\. The trip now runs into a busy time: Golden Week, 29 Apr – 5 May, during the stay in Kyoto \(Japan’s busiest holiday: trains, hotels and sights are full and dearer\)\. Say it once, so the traveller can book early or move the dates\.$/);

  // Another night inside it: the server has nothing new, and this tap's words replace the last ones (the planner's
  // latest word only, as with every tell)
  await frame().locator('.row.stop', { hasText: 'Kyoto' }).click();
  await frame().getByRole('button', { name: 'One night more' }).click();
  await frame().locator('.stepper .val', { hasText: '6 nights' }).waitFor();
  await told(/the traveller changed Kyoto to 6 nights; the later dates moved with it\.$/);
  assert.doesNotMatch(await lastContext(), /busy time/);
});

test('a night more by a tap that reaches the holiday goes on with the tap\'s own words', { skip }, async () => {
  const id = (await client.callTool({ name: 'create_trip', arguments: { name: 'Tokyo in April', start: `${Y}-04-24`, adults: 2, home_airport: 'FRA',
    stops: [{ place: 'Tokyo', nights: 4, airport: 'HND', lat: 35.68, lon: 139.76 }] } })).structuredContent.trip.id;
  await page.evaluate(([u, t]) => { document.querySelector('#planner')?.remove(); return window.startHost(u, { trip_id: t }, 'light', { inline: [760, 420], full: [1100, 900] }); }, [srv.url, id]);
  await frame().getByRole('button', { name: 'Open planner' }).click();
  await frame().locator('#app[data-layout="app"]').waitFor();
  await frame().locator('.row.stop', { hasText: 'Tokyo' }).click();
  await frame().getByRole('button', { name: 'One night more' }).click();
  await frame().locator('.stepper .val', { hasText: '5 nights' }).waitFor();
  await told(/the traveller changed Tokyo to 5 nights; the later dates moved with it\. The trip now runs into a busy time: Golden Week, 29 Apr – 5 May, during the stay in Tokyo \(/);
  const view = await client.callTool({ name: 'open_planner', arguments: { trip_id: id } });
  assert.equal(view.structuredContent.season, undefined, 'opening the trip does not say it again');
});

test('Change flights to a fare over Songkran: the same line goes on with the fare', { skip }, async () => {
  const call = async (name, args = {}) => (await client.callTool({ name, arguments: args })).structuredContent;
  await call('plan_new_trip', { reset: true, country: 'Thailand', adults: 2, home_airports: ['FRA'], free_from: `${Y}-03-01`, free_until: `${Y}-04-30` });
  const fare = { from: 'FRA', to: 'BKK', depart: `${Y}-03-18`, arrive: `${Y}-03-19`, return: `${Y}-04-02`, price: 1500, currency: 'EUR', adults: 2, airline: 'Thai Airways', source: 'Kiwi.com' };
  await call('save_flight_deals', { country: 'Thailand', deals: [fare, { ...fare, depart: `${Y}-04-04`, arrive: `${Y}-04-05`, return: `${Y}-04-19`, price: 1300, airline: 'Qatar Airways' }] });
  const deals = (await call('plan_new_trip')).deals['764'];
  const id = (await call('start_trip_from_flight', { deal_id: deals.find((x) => x.price === 1500).id })).trip.id;
  await page.evaluate(([u, t]) => { document.querySelector('#planner')?.remove(); return window.startHost(u, { trip_id: t }, 'light', { inline: [760, 420], full: [1100, 900] }); }, [srv.url, id]);
  await frame().getByRole('button', { name: 'Open planner' }).click();
  await frame().locator('#app[data-layout="app"]').waitFor();
  await frame().getByRole('button', { name: 'Trip', exact: true }).click();
  await frame().getByRole('menuitem', { name: 'Change flights…' }).click();
  const dlg = frame().getByRole('dialog', { name: 'Change flights' });
  await dlg.getByRole('button', { name: 'Use this fare' }).click();
  await dlg.waitFor({ state: 'detached' });
  await told(/moved the trip ".*" to the fare FRA → BKK on \d{4}-04-04, back \d{4}-04-19 \(Qatar Airways, .*\)\. The trip now runs into a busy time: Songkran, 12 Apr – 16 Apr, during the stay in Bangkok \(trains, buses and flights inside Thailand sell out over Thai New Year\)\. Say it once, so the traveller can book early or move the dates\.$/);
});

test('nights changed on the map: the line goes on with the route, and goes again without it once the night is taken back', { skip }, async () => {
  const id = (await client.callTool({ name: 'create_trip', arguments: { name: 'Tokyo and Kyoto', start: `${Y}-04-21`, adults: 2, home_airport: 'FRA',
    stops: [{ place: 'Tokyo', nights: 4, airport: 'HND', lat: 35.68, lon: 139.76 }, { place: 'Kyoto', nights: 3, airport: 'KIX', lat: 35.01, lon: 135.77 }] } })).structuredContent.trip.id;
  await page.evaluate(([u, t]) => { document.querySelector('#planner')?.remove(); return window.startHost(u, { trip_id: t }, 'light', { inline: [760, 420], full: [1100, 900] }); }, [srv.url, id]);
  await frame().getByRole('button', { name: 'Open planner' }).click();
  await frame().locator('#app[data-layout="app"]').waitFor();
  await frame().locator('#build-open').click();
  await frame().locator('#app[data-build="true"]').waitFor();
  // Kyoto is 25 to 28 April; a night more reaches the 29th
  await frame().getByRole('button', { name: 'One night more in Kyoto' }).click();
  await told(/changed the route of "Tokyo and Kyoto" \(trp_[\w-]+\) on the map: Tokyo \(4 nights\) → Kyoto \(4 nights\)\. The trip now runs into a busy time: Golden Week, 29 Apr – 5 May, during the stay in Kyoto \(/);
  // The night taken back: the trip ends on 28 April, so the holiday must not stay the assistant's last word
  await frame().getByRole('button', { name: 'One night fewer in Kyoto' }).click();
  await told(/changed the route of "Tokyo and Kyoto" \(trp_[\w-]+\) on the map: Tokyo \(4 nights\) → Kyoto \(3 nights\)\.$/);
  // Undo brings the night and the holiday back
  await frame().getByRole('button', { name: 'Undo' }).click();
  await told(/Kyoto \(4 nights\)\. The trip now runs into a busy time: Golden Week/);
});

test('a place taken off on the map, told a little later: the line goes with that message, once', { skip }, async () => {
  const at = (place, airport, lat, lon, nights) => ({ place, nights, airport, lat, lon });
  const id = (await client.callTool({ name: 'create_trip', arguments: { name: 'Japan and Seoul', start: `${Y}-04-21`, adults: 2, home_airport: 'FRA',
    stops: [at('Tokyo', 'HND', 35.68, 139.76, 4), at('Seoul', 'ICN', 37.57, 126.98, 14), at('Kyoto', 'KIX', 35.01, 135.77, 5)] } })).structuredContent.trip.id;
  await page.evaluate(([u, t]) => { document.querySelector('#planner')?.remove(); return window.startHost(u, { trip_id: t }, 'light', { inline: [760, 420], full: [1100, 900] }); }, [srv.url, id]);
  await frame().getByRole('button', { name: 'Open planner' }).click();
  await frame().locator('#app[data-layout="app"]').waitFor();
  await frame().locator('#build-open').click();
  await frame().locator('#app[data-build="true"]').waitFor();
  // Kyoto is 9 to 14 May; without Seoul it is 25 to 30 April
  await frame().locator('.bl-stop', { hasText: 'Seoul' }).locator('.bl-name').click();
  await frame().locator('.bl-stop.sel').getByRole('button', { name: 'Remove' }).click();
  await told(/changed the route of "Japan and Seoul" \(trp_[\w-]+\) on the map: Tokyo \(4 nights\) → Kyoto \(5 nights\)\. The trip now runs into a busy time: Golden Week, 29 Apr – 5 May, during the stay in Kyoto \(/);
  assert.equal(await page.evaluate(() => window.__context.filter((c) => /Japan and Seoul/.test(c.content?.[0]?.text || '')).length), 1, 'one message for the change');
});
