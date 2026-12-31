// The Flights step with Got a Plan's own fare search off: nobody is stuck. Three equal ways forward show while there are
// no fares (Trip.com, the trip without flights, connecting a flight site in Claude) and go once fares are in.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { build } from 'esbuild';
import { startServer, connect, addDays, START } from './helpers.mjs';
import * as store from '../src/store.mjs';

let chromium = null;
try { ({ chromium } = createRequire(import.meta.url)('playwright')); } catch { /* optional */ }
const skip = !chromium && 'Playwright not installed';

const HIDDEN = { FLIGHT_PROVIDER: '', AMADEUS_FLIGHTS: '' };    // as on Railway: the own search is off
const FROM = addDays(START, 10), UNTIL = addDays(FROM, 23);
let srv, client, browser, hostJs;
const frame = (p) => p.frameLocator('#planner');
const LABELS = ['See flights on Trip.com', 'Plan the trip now, add flights later', 'Connect Kiwi.com'];

async function openHost(opts = {}) {
  const p = await browser.newPage({ viewport: { width: 1200, height: 1100 } });
  p.on('pageerror', (e) => console.error('page error:', e.message));
  await p.goto(`${srv.base}/__host`);
  await p.evaluate(([u, o]) => window.startHost(u, {}, 'light', o), [srv.url, { inline: [760, 1600], modes: ['inline'], tool: 'plan_new_trip', ...opts }]);
  await frame(p).locator('#app[data-screen]').waitFor();
  return p;
}
const plan = (args) => client.callTool({ name: 'plan_new_trip', arguments: args });

before(async () => {
  if (!chromium) return;
  hostJs = (await build({ entryPoints: [new URL('./host/host.js', import.meta.url).pathname], bundle: true, format: 'iife', platform: 'browser', write: false })).outputFiles[0].text;
  srv = await startServer((app) => {
    app.get('/__host', (req, res) => res.type('html').send('<!doctype html><meta charset="utf-8"><body style="margin:0"><script src="/__host.js"></script>'));
    app.get('/__host.js', (req, res) => res.type('js').send(hostJs));
  }, HIDDEN);
  client = await connect(srv.url);
  await plan({ reset: true, free_from: FROM, free_until: UNTIL, min_nights: 10, max_nights: 12, adults: 2, compare: ['Thailand'], step: 'flights' });
  browser = await chromium.launch();
});
after(async () => { await browser?.close(); await client?.close(); srv?.server.close(); });

test('three equal ways, Trip.com waits for a departure airport, then opens the flight link', { skip }, async () => {
  const p = await openHost();
  const f = frame(p);
  await f.locator('.fways').waitFor();
  assert.equal(await f.locator('.fways').getAttribute('aria-label'), 'Ways forward');
  assert.equal(await f.locator('.fways-head').textContent(), 'Three ways forward');
  assert.deepEqual(await f.locator('.fway b').allTextContents(), LABELS);
  assert.equal(await f.locator('.fway').count(), 3);
  assert.equal(await f.locator('.fway.primary').count(), 0);
  const trip = f.locator('.fway', { hasText: 'See flights on Trip.com' });
  assert.equal(await trip.isDisabled(), true);
  assert.match(await trip.textContent(), /Add where you fly from first/);
  assert.equal(await f.locator('.refine').count(), 0);
  await f.locator('.refine-btn').click();
  await f.locator('#refine').waitFor();
  assert.equal(await f.locator('.site-chip.on').count(), 1, 'the site chips are reachable before the first search');
  // reduced motion: the Refine animation is off
  await p.emulateMedia({ reducedMotion: 'reduce' });
  assert.equal(await f.locator('.refine').evaluate((el) => getComputedStyle(el).animationName), 'none');
  await p.close();

  await plan({ home_airports: ['FRA'] });
  const q = await openHost();
  const g = frame(q);
  const t = g.locator('.fway', { hasText: 'See flights on Trip.com' });
  await t.waitFor();
  assert.equal(await t.isDisabled(), false);
  await t.click();
  await q.waitForFunction(() => /trip\.com/.test(window.__links.at(-1) || ''), null, { timeout: 15000 });
  await q.close();

  // Free days that have begun: the link is for today on, as no flight is left for a day that has passed
  const today = new Date().toISOString().slice(0, 10);
  store.updateDraft(store.LOCAL, (cur) => ({ ...cur, from: addDays(today, -5) }));
  const r = await openHost();
  await frame(r).locator('.fway', { hasText: 'See flights on Trip.com' }).click();
  await r.waitForFunction(() => /trip\.com/.test(window.__links.at(-1) || ''), null, { timeout: 15000 });
  assert.match(await r.evaluate(() => window.__links.at(-1)), new RegExp(`ddate=${today}&rdate=${addDays(today, 10)}`));
  await r.close();
  store.updateDraft(store.LOCAL, (cur) => ({ ...cur, from: FROM }));
});

test('a not_connected report names the site in the head; Connect shows how, with Customize → Connectors', { skip }, async () => {
  const p = await openHost();
  const f = frame(p);
  await f.locator('.fways').waitFor();
  await client.callTool({ name: 'save_flight_deals', arguments: { country: 'Thailand', sites: [{ site: 'kiwi', status: 'not_connected' }] } });
  await f.locator('.fways-head', { hasText: 'Kiwi.com isn\'t connected' }).waitFor({ timeout: 20000 });
  const connect = f.locator('.fway', { hasText: 'Connect Kiwi.com' });
  assert.equal(await connect.getAttribute('aria-expanded'), 'false');
  await connect.click();
  assert.equal(await connect.getAttribute('aria-expanded'), 'true');
  assert.match(await f.locator('.connect ol').textContent(), /Customize → Connectors/);
  await p.close();
});

test('"Plan the trip now, add flights later" keeps the airport: the flights there and back stay on the list; the ways go once fares are in', { skip }, async () => {
  const p = await openHost();
  const f = frame(p);
  const later = f.locator('.fway', { hasText: 'Plan the trip now, add flights later' });
  await later.waitFor();
  assert.match(await later.textContent(), /Start Thailand, flights stay on your list/);
  await client.callTool({ name: 'save_flight_deals', arguments: { country: 'Thailand', deals: [{ from: 'FRA', to: 'BKK', depart: addDays(FROM, 2), return: addDays(FROM, 14), price: 700, currency: 'EUR', adults: 2, airline: 'Kiwi Air', source: 'Kiwi.com' }],
    sites: [{ site: 'kiwi', status: 'searched' }] } });
  await f.locator('.fare-card').first().waitFor({ timeout: 20000 });
  assert.equal(await f.locator('.fways').count(), 0, 'gone once fares exist');
  await p.close();

  // fares gone again (a fresh draft): start now, flights later
  await plan({ reset: true, free_from: FROM, free_until: UNTIL, min_nights: 10, max_nights: 12, adults: 2, home_airports: ['FRA', 'CGN'], compare: ['Thailand'], step: 'flights' });
  const q = await openHost();
  const waysBefore = store.funnelTotals().way_later || 0;
  await frame(q).locator('.fway', { hasText: 'Plan the trip now, add flights later' }).click();
  await frame(q).locator('#app[data-screen="trip"]').waitFor({ timeout: 20000 });
  assert.equal((store.funnelTotals().way_later || 0) - waysBefore, 1, 'the way tapped is counted, by its name alone');
  const trips = (await client.callTool({ name: 'list_trips', arguments: {} })).structuredContent.trips;
  assert.equal(trips.length, 1);
  const view = (await client.callTool({ name: 'open_planner', arguments: { trip_id: trips[0].id } })).structuredContent;
  assert.ok(Array.isArray(view.legs), 'the trip\'s legs are in the view');
  const flights = view.legs.filter((l) => l.mode === 'flight');
  assert.deepEqual(flights.map((l) => [l.kind, l.from, l.to, !!l.chosen]), [['out', 'FRA', 'BKK', false], ['home', 'BKK', 'FRA', false]], 'both flights are open on the trip');
  assert.equal(view.trip.home, 'FRA');
  await frame(q).getByText('FRA → BKK').first().waitFor();
  await q.waitForFunction(() => /adds the flights later/.test(JSON.stringify(window.__context.at(-1) || '')));
  const told = await q.evaluate(() => window.__context.at(-1).content.map((x) => x.text).join(' '));
  assert.match(told, /adds the flights later\. The flights from FRA and back are on its route, still to choose; they can also leave from CGN\./);
  await q.close();
});

test('comparing countries: "Plan the trip now, add flights later" still works, asking which country right below', { skip }, async () => {
  await plan({ reset: true, free_from: FROM, free_until: UNTIL, min_nights: 10, max_nights: 12, adults: 2, compare: ['Thailand', 'Vietnam'], step: 'flights' });
  const p = await openHost();
  const f = frame(p);
  const later = f.locator('.fway', { hasText: 'Plan the trip now, add flights later' });
  await later.waitFor();
  assert.equal(await later.isDisabled(), false, 'never greyed out while countries are compared');
  assert.match(await later.textContent(), /Choose the country next/);
  assert.equal(await later.getAttribute('aria-expanded'), 'false');
  await later.click();
  assert.equal(await later.getAttribute('aria-expanded'), 'true');
  assert.deepEqual(await f.locator('#later-pick .chip').allTextContents(), ['Start Thailand', 'Start Vietnam']);
  const waysBefore = store.funnelTotals().way_later || 0;
  await f.locator('#later-pick .chip', { hasText: 'Start Vietnam' }).click();
  await f.locator('#app[data-screen="trip"]').waitFor({ timeout: 20000 });
  assert.equal((store.funnelTotals().way_later || 0) - waysBefore, 1);
  const trips = (await client.callTool({ name: 'list_trips', arguments: {} })).structuredContent.trips;
  const made = trips.find((t) => /Vietnam/i.test(t.name));
  assert.ok(made, trips.map((t) => t.name).join(', '));
  // No airport typed yet: the trip knows they fly, and asks from where (ui-todo.test.mjs)
  const view = (await client.callTool({ name: 'open_planner', arguments: { trip_id: made.id } })).structuredContent;
  assert.equal(view.trip.there, 'fly');
  assert.equal(view.trip.home, null);
  await p.close();
});

test('the Trip.com way names the airports and dates, and the ways are at least 44 px tall on a phone', { skip }, async () => {
  await plan({ reset: true, free_from: FROM, free_until: UNTIL, min_nights: 10, max_nights: 12, adults: 2, home_airports: ['FRA'], compare: ['Thailand'], step: 'flights' });
  const p = await browser.newPage({ viewport: { width: 390, height: 844 } });
  p.on('pageerror', (e) => console.error('page error:', e.message));
  await p.goto(`${srv.base}/__host`);
  await p.evaluate(([u, o]) => window.startHost(u, {}, 'light', o), [srv.url, { inline: [390, 1600], modes: ['inline'], tool: 'plan_new_trip' }]);
  const f = frame(p);
  await f.locator('#app[data-screen]').waitFor();
  await f.locator('.fways').waitFor();
  const sub = (await f.locator('.fway').first().locator('span.small').textContent()).trim();
  assert.match(sub, /^[A-Z]{3} → [A-Z]{3}, .+ to .+\. Change them there\.$/);
  const heights = await f.locator('.fway, .refine-btn').evaluateAll((els) => els.map((e) => e.getBoundingClientRect().height));
  assert.ok(heights.length >= 4, 'three ways and the Refine button');
  for (const h of heights) assert.ok(h >= 44, `touch target ${h}px is under 44`);
  await p.close();
});

test('once fares exist a quiet line offers the trip without flights, and clicking it starts a trip with no flight legs', { skip }, async () => {
  await plan({ reset: true, free_from: FROM, free_until: UNTIL, min_nights: 10, max_nights: 12, adults: 2, home_airports: ['FRA'], compare: ['Thailand'], step: 'flights' });
  await client.callTool({ name: 'save_flight_deals', arguments: { country: 'Thailand', deals: [{ from: 'FRA', to: 'BKK', depart: addDays(FROM, 2), return: addDays(FROM, 14), price: 700, currency: 'EUR', adults: 2, airline: 'Kiwi Air', source: 'Kiwi.com' }],
    sites: [{ site: 'kiwi', status: 'searched' }] } });
  const before = new Set((await client.callTool({ name: 'list_trips', arguments: {} })).structuredContent.trips.map((t) => t.id));
  const p = await openHost();
  const f = frame(p);
  await f.locator('.fare-card').first().waitFor({ timeout: 20000 });
  assert.equal(await f.locator('.fways').count(), 0);
  const line = f.locator('p.own-line', { hasText: 'No flight needed?' });
  await line.waitFor();
  assert.match(await line.textContent(), /^No flight needed\?/);
  const btn = line.locator('button.link');
  assert.equal((await btn.textContent()).trim(), 'Plan Thailand without flights');
  await btn.click();
  await f.locator('#app[data-screen="trip"]').waitFor({ timeout: 20000 });
  const trips = (await client.callTool({ name: 'list_trips', arguments: {} })).structuredContent.trips.filter((t) => !before.has(t.id));
  assert.equal(trips.length, 1);
  const view = (await client.callTool({ name: 'open_planner', arguments: { trip_id: trips[0].id } })).structuredContent;
  assert.ok(Array.isArray(view.legs));
  assert.equal(view.legs.filter((l) => l.mode === 'flight').length, 0, 'no flight legs');
  await p.close();
});

// Outside Claude (ChatGPT, Grok, any other app) the planner names no other company's connector and never says Claude
const OTHERS = /Claude|Kiwi|Expedia|eDreams|lastminute|connector/i;
test('in another AI app: no site chips, three ways that work there, and a message that names no connector', { skip }, async () => {
  await plan({ reset: true, free_from: FROM, free_until: UNTIL, min_nights: 10, max_nights: 12, adults: 2, home_airports: ['FRA'], compare: ['Vietnam'], flight_sites: ['kiwi', 'expedia'], step: 'flights' });
  const p = await openHost({ host: 'ChatGPT' });
  const f = frame(p);
  await f.locator('.fways').waitFor();
  assert.equal(await f.locator('.fways-head').textContent(), 'Three ways forward');
  assert.deepEqual(await f.locator('.fway b').allTextContents(), ['See flights on Trip.com', 'Plan the trip now, add flights later', 'Ask your assistant for fares']);
  assert.equal((await f.locator('.fs-go').textContent()).trim(), 'Ask your assistant for fares');
  await f.locator('.refine-btn').click();
  await f.locator('#refine').waitFor();
  assert.equal(await f.locator('.site-chip').count(), 0, 'no chips for other companies\' sites');
  assert.doesNotMatch(await f.locator('#app').innerText(), OTHERS);
  await f.locator('.fs-go').click();
  await p.waitForFunction(() => /^Find flight deals for my new trip in Got a Plan/.test(window.__messages.at(-1)?.content[0].text || ''));
  const msg = await p.evaluate(() => window.__messages.at(-1).content[0].text);
  assert.match(msg, /with whatever flight search you have, and save the best fares with Got a Plan's save_flight_deals/);
  assert.match(msg, /From: FRA\./);
  assert.match(msg, /To Vietnam \(country "\d+"\): [A-Z]{3}/);
  assert.doesNotMatch(msg, OTHERS);
  await f.locator('.res-head .busy', { hasText: 'Your assistant is searching for fares.' }).waitFor();
  assert.doesNotMatch(await f.locator('#app').innerText(), OTHERS);
  // the search is done once a fare is in: no site has to report
  await client.callTool({ name: 'save_flight_deals', arguments: { country: 'Vietnam', deals: [{ from: 'FRA', to: 'SGN', depart: addDays(FROM, 2), return: addDays(FROM, 14), price: 700, currency: 'EUR', adults: 2, airline: 'Vietnam Airlines', source: 'Vietnam Airlines' }] } });
  await f.locator('.fare-card').first().waitFor({ timeout: 20000 });
  await f.locator('.fs-go:not([disabled])').waitFor({ timeout: 20000 });
  assert.equal(await f.locator('.fways').count(), 0, 'gone once fares exist');
  await p.close();
});
