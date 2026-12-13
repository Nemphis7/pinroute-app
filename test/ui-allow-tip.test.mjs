// The one-time ask to allow Got a Plan for the whole chat. A host asks before each tool until the traveller allows it,
// and no host lets a connector ask for all its tools at once, so once the first steps have worked (the first fares
// saved, or the first trip) the planner says where the setting is: in Claude, Customize then Connectors, with a button
// there; elsewhere in general words that name no other app. Not at the start, "Got it" puts it away for good, and
// someone with more trips never sees it. Skipped where Playwright is missing.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { build } from 'esbuild';
import { startServer, connect, addDays, START, THAILAND_TRIP } from './helpers.mjs';
import { CONNECT_URL as CLAUDE_CONNECTORS } from '../ui/sources.js';

let chromium = null;
try { ({ chromium } = createRequire(import.meta.url)('playwright')); } catch { /* optional */ }
const skip = !chromium && 'Playwright not installed';

const FROM = addDays(START, 10), UNTIL = addDays(FROM, 23);
let srv, client, browser, hostJs;
const frame = (p) => p.frameLocator('#planner');

async function openHost(ctx, opts = {}) {
  const p = await ctx.newPage();
  p.on('pageerror', (e) => console.error('page error:', e.message));
  await p.goto(`${srv.base}/__host`);
  await p.evaluate(([u, o]) => window.startHost(u, {}, 'light', o), [srv.url, { inline: [760, 1600], modes: ['inline'], tool: 'plan_new_trip', ...opts }]);
  await frame(p).locator('#app[data-screen]').waitFor();
  return p;
}
const newCtx = () => browser.newContext({ viewport: { width: 1200, height: 1100 } });

before(async () => {
  if (!chromium) return;
  hostJs = (await build({ entryPoints: [new URL('./host/host.js', import.meta.url).pathname], bundle: true, format: 'iife', platform: 'browser', write: false })).outputFiles[0].text;
  srv = await startServer((app) => {
    app.get('/__host', (req, res) => res.type('html').send('<!doctype html><meta charset="utf-8"><body style="margin:0"><script src="/__host.js"></script>'));
    app.get('/__host.js', (req, res) => res.type('js').send(hostJs));
  });
  client = await connect(srv.url);
  await client.callTool({ name: 'plan_new_trip', arguments: { reset: true, free_from: FROM, free_until: UNTIL, min_nights: 10, max_nights: 12, adults: 2, compare: ['Thailand'], step: 'where' } });
  browser = await chromium.launch();
});
const saveFares = () => client.callTool({ name: 'save_flight_deals', arguments: { country: 'Thailand', deals: [{ from: 'FRA', to: 'BKK', depart: addDays(FROM, 2), return: addDays(FROM, 14), price: 700, currency: 'EUR', adults: 2, airline: 'Thai Airways', source: 'Thai Airways' }] } });
after(async () => { await browser?.close(); await client?.close(); srv?.server.close(); });

test('not at the start: no card on the start screen or before the first fares', { skip }, async () => {
  const ctx = await newCtx();
  const home = await openHost(ctx, { tool: 'open_planner' });
  await frame(home).locator('.home').waitFor();
  assert.equal(await frame(home).locator('.allow-tip').count(), 0);
  const p = await openHost(ctx);
  await frame(p).locator('.nt').waitFor();
  assert.equal(await frame(p).locator('.allow-tip').count(), 0);
  const made = await saveFares();
  assert.ok(!made.isError, 'the fares are saved');
  await ctx.close();
});

test('in Claude: the card names Customize and Connectors, opens the settings, and "Got it" keeps it away', { skip }, async () => {
  const ctx = await newCtx();
  const p = await openHost(ctx);
  const f = frame(p);
  const card = f.locator('.allow-tip');
  await card.waitFor();
  assert.match(await card.innerText(), /open Customize, then Connectors, choose Got a Plan Trip Planner and set its tools to Always allow/);
  await card.getByRole('button', { name: /Allow in settings/ }).click();
  await p.waitForFunction((u) => window.__links.includes(u), CLAUDE_CONNECTORS);
  await card.getByRole('button', { name: 'Got it' }).click();
  await card.waitFor({ state: 'detached' });
  await p.close();
  // a new planner on the same device: still gone
  const again = await openHost(ctx);
  await frame(again).locator('.nt').waitFor();
  assert.equal(await frame(again).locator('.allow-tip').count(), 0);
  await ctx.close();
});

test('in another app: general words that name neither Claude nor connectors, and only "Got it"', { skip }, async () => {
  const ctx = await newCtx();
  const p = await openHost(ctx, { host: 'ChatGPT' });
  const card = frame(p).locator('.allow-tip');
  await card.waitFor();
  const words = await card.innerText();
  assert.match(words, /allow Got a Plan's tools for good/);
  assert.match(words, /Allow Got a Plan once\?/);
  assert.doesNotMatch(words, /Claude|connector|Customize/i);
  assert.deepEqual(await card.getByRole('button').allTextContents(), ['Got it']);
  await ctx.close();
});

test('in Claude\'s card in the chat: one line under the actions, and the same card full screen', { skip }, async () => {
  const ctx = await newCtx();
  const p = await openHost(ctx, { modes: ['inline', 'fullscreen'], full: [1100, 1000] });
  const f = frame(p);
  const line = f.locator('.allow-tip.compact');
  await line.waitFor();
  assert.match(await line.innerText(), /Allow Got a Plan for the whole chat: in Customize, Connectors, set Got a Plan's tools to Always allow/);
  await line.getByRole('button', { name: /Allow in settings/ }).click();
  await p.waitForFunction((u) => window.__links.includes(u), CLAUDE_CONNECTORS);
  await f.locator('#open-row button.primary').first().click();
  await p.waitForFunction(() => window.__modes.includes('fullscreen'));
  await f.locator('.allow-tip:not(.compact)').waitFor();
  await ctx.close();
});

test('where the host keeps no storage: the card shows, "Got it" takes it away, and redraws keep it away', { skip }, async () => {
  const ctx = await newCtx();
  await ctx.addInitScript(() => { const no = () => { throw new DOMException('blocked', 'SecurityError'); }; Storage.prototype.getItem = no; Storage.prototype.setItem = no; });
  const p = await openHost(ctx);
  const f = frame(p);
  await f.locator('.allow-tip').waitFor();
  await f.locator('.allow-tip').getByRole('button', { name: 'Got it' }).click();
  await f.locator('.allow-tip').waitFor({ state: 'detached' });
  await p.setViewportSize({ width: 900, height: 1000 });   // a redraw
  await p.waitForTimeout(300);
  assert.equal(await f.locator('.allow-tip').count(), 0);
  await ctx.close();
});

test('the first trip asks once, in one line; a second trip does not', { skip }, async () => {
  const made = await client.callTool({ name: 'create_trip', arguments: THAILAND_TRIP });
  assert.ok(!made.isError, 'the trip is saved');
  const ctx2 = await newCtx();
  const t = await ctx2.newPage();
  await t.goto(`${srv.base}/__host`);
  await t.evaluate(([u, a]) => window.startHost(u, a, 'light', { inline: [760, 1600], modes: ['inline'], tool: 'open_planner' }), [srv.url, { trip_id: made.structuredContent.trip.id }]);
  const line = frame(t).locator('#strip .allow-tip.compact');
  await line.waitFor();
  assert.match(await line.innerText(), /Allow Got a Plan for the whole chat/);
  await line.getByRole('button', { name: 'Got it' }).click();
  await line.waitFor({ state: 'detached' });
  await t.setViewportSize({ width: 700, height: 1000 });   // a redraw
  await t.waitForTimeout(300);
  assert.equal(await frame(t).locator('.allow-tip').count(), 0);
  await ctx2.close();
  const again = await client.callTool({ name: 'create_trip', arguments: { ...THAILAND_TRIP, name: 'Second trip' } });
  const ctx3 = await newCtx();
  const t3 = await ctx3.newPage();
  await t3.goto(`${srv.base}/__host`);
  await t3.evaluate(([u, a]) => window.startHost(u, a, 'light', { inline: [760, 1600], modes: ['inline'], tool: 'open_planner' }), [srv.url, { trip_id: again.structuredContent.trip.id }]);
  await frame(t3).locator('#app[data-screen="trip"]').waitFor();
  await t3.waitForTimeout(300);
  assert.equal(await frame(t3).locator('.allow-tip').count(), 0);
  // and the new-trip planner, fares and all, no longer asks either
  const nt = await openHost(ctx3);
  await frame(nt).locator('.nt').waitFor();
  assert.equal(await frame(nt).locator('.allow-tip').count(), 0);
  await ctx3.close();
});
