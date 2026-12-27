// What strangers ran into on a trip's stops, its bookings and what is still to settle (findings of 26 December 2026).
// Skipped where Playwright is missing.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { build } from 'esbuild';
import { startServer, connect, START, addDays, shortDay } from './helpers.mjs';

let chromium = null;
try { ({ chromium } = createRequire(import.meta.url)('playwright')); } catch { /* optional */ }
const skip = !chromium && 'Playwright not installed';

let srv, client, browser;
const call = async (name, args) => { const r = await client.callTool({ name, arguments: args }); assert.ok(!r.isError, r.content[0].text); return r.structuredContent; };
const view = (id) => call('open_planner', { trip_id: id });
before(async () => {
  if (!chromium) return;
  const hostJs = (await build({ entryPoints: [new URL('./host/host.js', import.meta.url).pathname], bundle: true, format: 'iife', platform: 'browser', write: false })).outputFiles[0].text;
  srv = await startServer((app) => {
    app.get('/__host', (req, res) => res.type('html').send('<!doctype html><meta charset="utf-8"><body style="margin:0"><script src="/__host.js"></script>'));
    app.get('/__host.js', (req, res) => res.type('js').send(hostJs));
  });
  client = await connect(srv.url);
  browser = await chromium.launch();
});
after(async () => { await browser?.close(); await client?.close(); srv?.server.close(); });

// The planner on a phone or a computer; full: past the card, in the planner itself
async function open(id, { phone = false, full = false, tool, args } = {}) {
  const p = await browser.newPage(phone ? { viewport: { width: 390, height: 844 }, hasTouch: true } : { viewport: { width: 1280, height: 860 } });
  p.setDefaultTimeout(15000);
  p.on('pageerror', (e) => console.error('page error:', e.message));
  await p.goto(`${srv.base}/__host`);
  await p.evaluate(([u, a, o]) => window.startHost(u, a, 'light', o), [srv.url, args || { trip_id: id }, { tool, ...(phone ? { inline: [390, 420], full: [390, 844] } : { inline: [760, 420], full: [1280, 860] }) }]);
  const f = p.frameLocator('#planner');
  await f.getByRole('button', { name: 'Open planner' }).waitFor();
  if (full) { await f.getByRole('button', { name: 'Open planner' }).click(); await f.locator(tool ? '#body' : '#panes').waitFor(); }
  return [p, f];
}
const said = (p) => p.evaluate(() => window.__messages.map((m) => m.content[0].text));
const text = (loc) => loc.innerText().then((t) => t.replace(/\s+/g, ' ').trim());
const inView = async (p, loc) => { const b = await loc.boundingBox(), v = p.viewportSize(); return !!b && b.y >= 0 && b.y + Math.min(b.height, 40) <= v.height; };

const PARIS = { place: 'Paris', nights: 4, airport: 'CDG', lat: 48.8566, lon: 2.3522 };
const COLOGNE = { place: 'Cologne', nights: 0, airport: 'CGN', lat: 50.9375, lon: 6.9603 };
// Paris by own car: only what to see and where to stay is open
const paris = async (more = {}) => (await call('create_trip', { name: 'Paris', start: addDays(START, 20), adults: 2, stops: [COLOGNE, PARIS, COLOGNE], getting_there: 'car', ...more })).trip.id;

test('an answer far down a page never makes the whole planner scroll away', { skip }, async () => {
  const from = addDays(START, 60);
  await call('plan_new_trip', { reset: true, free_from: from, free_until: addDays(from, 60), min_nights: 8, max_nights: 10, adults: 2, home_airports: ['ORD'], compare: ['Mexico', 'Costa Rica', 'Jamaica'] });
  await call('show_answer', { key: 'new|take', answer: 'Costa Rica suits you best.' });
  for (const phone of [true, false]) {
    const [p, f] = await open(null, { phone, full: true, tool: 'plan_new_trip', args: {} });
    await f.getByRole('button', { name: /^(\d )?Where/ }).first().click();
    await f.getByRole('button', { name: /^Show all \d+/ }).click();
    await f.locator('.answer-reply').waitFor();
    await p.waitForTimeout(900);                                  // past the answer's entrance, which holds the label in place
    const high = await f.locator('html').evaluate((el) => [el.scrollHeight, el.clientHeight, document.querySelector('#body').scrollHeight]);
    assert.ok(high[2] > 2000, `a long page: ${high[2]} px`);
    assert.ok(high[0] <= high[1] + 1, `only the page scrolls, not the document: ${high[0]} px in ${high[1]}`);
    await p.close();
  }
});
