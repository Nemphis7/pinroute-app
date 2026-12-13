// The one-time "allow Got a Plan's tools" card for someone new. A host asks before each tool until the traveller allows
// it, and Got a Plan cannot change that for them, so the planner says where the setting is: in Claude, Customize then
// Connectors, with a button there; elsewhere in general words that name no other app. "Got it" puts it away for good,
// and someone with a trip never sees it. Skipped where Playwright is missing.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { build } from 'esbuild';
import { startServer, connect, addDays, START, THAILAND_TRIP } from './helpers.mjs';
import { CLAUDE_CONNECTORS } from '../ui/allowtip.js';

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
after(async () => { await browser?.close(); await client?.close(); srv?.server.close(); });

test('in Claude: the card names Customize and Connectors, opens the settings, and "Got it" keeps it away', { skip }, async () => {
  const ctx = await newCtx();
  const p = await openHost(ctx);
  const f = frame(p);
  const card = f.locator('.allow-tip');
  await card.waitFor();
  assert.match(await card.innerText(), /Customize, then Connectors, choose Got a Plan Trip Planner and set its tools to Always allow/);
  await card.getByRole('button', { name: /Open connector settings/ }).click();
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
  assert.doesNotMatch(words, /Claude|connector|Customize/i);
  assert.deepEqual(await card.getByRole('button').allTextContents(), ['Got it']);
  await ctx.close();
});

test('someone with a trip never sees it', { skip }, async () => {
  const made = await client.callTool({ name: 'create_trip', arguments: THAILAND_TRIP });
  assert.ok(!made.isError, 'the trip is saved');
  const ctx = await newCtx();
  const p = await openHost(ctx);
  await frame(p).locator('.nt').waitFor();
  assert.equal(await frame(p).locator('.allow-tip').count(), 0);
  const home = await openHost(ctx, { tool: 'open_planner' });
  await frame(home).locator('.home').waitFor();
  assert.equal(await frame(home).locator('.allow-tip').count(), 0);
  await ctx.close();
});
