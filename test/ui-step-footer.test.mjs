// The new trip's step footer: on a step where it holds Back alone (the Flights step, a country's Best time), it ends the
// page instead of staying over it, so at laptop height it no longer covers half of Find flights and on a phone it is no
// second bar over the planner's tabs; a step with a Next keeps its footer in reach. Runs in the stand-in host; skipped where Playwright is missing.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { build } from 'esbuild';
import { startServer, connect, START, addDays } from './helpers.mjs';

let chromium = null;
try { ({ chromium } = createRequire(import.meta.url)('playwright')); } catch { /* optional */ }
const skip = !chromium && 'Playwright not installed';

let srv, client, browser, hostJs;
const call = async (name, args) => { const r = await client.callTool({ name, arguments: args }); assert.ok(!r.isError, r.content?.[0]?.text); return r.structuredContent; };
const OUT = addDays(START, 20), BACK = addDays(OUT, 14);
const dates = { free_from: addDays(OUT, -3), free_until: addDays(BACK, 3), min_nights: 13, max_nights: 16, home_airports: ['FRA'] };

before(async () => {
  if (!chromium) return;
  hostJs = (await build({ entryPoints: [new URL('./host/host.js', import.meta.url).pathname], bundle: true, format: 'iife', platform: 'browser', write: false })).outputFiles[0].text;
  srv = await startServer((app) => {
    app.get('/__host', (req, res) => res.type('html').send('<!doctype html><meta charset="utf-8"><body style="margin:0"><script src="/__host.js"></script>'));
    app.get('/__host.js', (req, res) => res.type('js').send(hostJs));
  });
  client = await connect(srv.url);
  browser = await chromium.launch();
});
after(async () => { await browser?.close(); await client?.close(); srv?.server.close(); });

// A laptop's full-screen planner, 820 px tall as in the weekly review that found it, or a phone with Claude's bar below
async function open({ phone = false } = {}) {
  const p = await browser.newPage(phone ? { viewport: { width: 390, height: 760 }, hasTouch: true } : { viewport: { width: 1160, height: 820 } });
  p.on('pageerror', (e) => console.error('page error:', e.message));
  await p.goto(`${srv.base}/__host`);
  const opts = phone ? { inline: [390, 420], full: [390, 760], tool: 'plan_new_trip', context: { platform: 'mobile', safeAreaInsets: { top: 0, right: 0, bottom: 90, left: 0 } } }
    : { inline: [760, 420], full: [1160, 820], tool: 'plan_new_trip' };
  await p.evaluate(([u, o]) => window.startHost(u, {}, 'light', o), [srv.url, opts]);
  const f = p.frameLocator('#planner');
  await f.getByRole('button', { name: 'Open planner' }).click();
  return [p, f];
}
const footer = (f) => f.locator('nav.stepnav').evaluate((n) => ({ end: n.classList.contains('end'), position: getComputedStyle(n).position }));

test('Flights step for one country at laptop height: Find flights is in view and nothing covers it', { skip }, async () => {
  // A country and dates from the traveller's words: the planner opens at "Best time and flights", months above the search
  await call('save_new_trip_draft', { reset: true, country: 'Thailand', ...dates });
  const [p, f] = await open();
  const go = f.locator('button.fs-go');
  await go.waitFor({ timeout: 20000 });
  assert.match(await go.textContent(), /Find flights/);
  assert.ok(await f.locator('.months .mcell').count(), 'the months are shown above the search');
  assert.deepEqual(await footer(f), { end: true, position: 'static' }, 'Back alone: the footer ends the page');
  const seen = await go.evaluate((b) => {
    const r = b.getBoundingClientRect(), x = r.left + r.width / 2;
    const at = (y) => { const el = document.elementFromPoint(x, y); return !!el && b.contains(el); };
    return { inView: r.top >= 0 && r.bottom <= innerHeight, top: at(r.top + 4), bottom: at(r.bottom - 4) };
  });
  assert.deepEqual(seen, { inView: true, top: true, bottom: true }, 'the whole button is on screen and tappable, top to bottom');
  // The way back is still there: in the step bar above, and at the end of the step
  assert.equal(await f.locator('ol.steps button.step', { hasText: 'Country' }).isVisible(), true);
  const back = f.locator('nav.stepnav button', { hasText: 'Country' });
  await back.scrollIntoViewIfNeeded();
  assert.equal(await back.isVisible(), true);
  await p.close();
});

test('a country\'s Best time step, with Back alone too, ends the page', { skip }, async () => {
  await call('save_new_trip_draft', { reset: true, country: 'Thailand', home_airports: ['FRA'], way: 'where', step: 'season' });
  const [p, f] = await open();
  await f.locator('.months .mcell').first().waitFor({ timeout: 20000 });
  assert.deepEqual(await footer(f), { end: true, position: 'static' });
  await p.close();
});

test('on a phone the Flights step has one bar at the bottom, the planner\'s own tabs', { skip }, async () => {
  await call('save_new_trip_draft', { reset: true, compare: ['Thailand', 'Vietnam'], ...dates });
  const [p, f] = await open({ phone: true });
  await f.locator('button.fs-go').waitFor({ timeout: 20000 });
  await f.locator('#tabs').waitFor();
  assert.deepEqual(await footer(f), { end: true, position: 'static' });
  // At the end of the step the footer sits above the tabs, not over them; before it, nothing but the tabs is at the bottom
  const at = await f.locator('#body').evaluate((b) => {
    const tabs = document.getElementById('tabs').getBoundingClientRect(), nav = document.querySelector('nav.stepnav');
    const above = document.elementFromPoint(innerWidth / 2, tabs.top - 8);
    const before = { covered: !!above?.closest('nav.stepnav') };
    b.scrollTo(0, b.scrollHeight);
    return { ...before, gap: tabs.top - nav.getBoundingClientRect().bottom };
  });
  assert.equal(at.covered, false, 'the footer does not float over the step');
  assert.ok(at.gap >= 0, `the footer ends above the tabs (${at.gap} px)`);
  await p.close();
});

test('a step with Next keeps its footer in reach', { skip }, async () => {
  // Dates alone: the planner opens at Where, whose footer has Next: compare flights
  await call('save_new_trip_draft', { reset: true, ...dates });
  for (const phone of [false, true]) {
    const [p, f] = await open({ phone });
    await f.locator('nav.stepnav button.primary', { hasText: 'Next: compare flights' }).waitFor({ timeout: 20000 });
    assert.deepEqual(await footer(f), { end: false, position: 'sticky' }, phone ? 'phone' : 'laptop');
    await p.close();
  }
});
