// The Flights step's search card: once an airport is set, From is one line like To and When, so Find flights is in
// view on a smaller laptop and on a phone; Change opens the whole field in place (airports to add, the nearby ones,
// the map) and Done folds it again. With no airport yet the field is open and asks for one. Runs in the stand-in
// host; skipped where Playwright is missing.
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
const dates = { free_from: addDays(OUT, -3), free_until: addDays(BACK, 3), min_nights: 13, max_nights: 16 };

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

// A smaller laptop's full-screen planner (760 px tall), or a phone with Claude's bar below
async function open({ phone = false } = {}) {
  const p = await browser.newPage(phone ? { viewport: { width: 390, height: 760 }, hasTouch: true } : { viewport: { width: 1160, height: 760 } });
  p.on('pageerror', (e) => console.error('page error:', e.message));
  await p.goto(`${srv.base}/__host`);
  const opts = phone ? { inline: [390, 420], full: [390, 760], tool: 'plan_new_trip', context: { platform: 'mobile', safeAreaInsets: { top: 0, right: 0, bottom: 90, left: 0 } } }
    : { inline: [760, 420], full: [1160, 760], tool: 'plan_new_trip' };
  await p.evaluate(([u, o]) => window.startHost(u, {}, 'light', o), [srv.url, opts]);
  const f = p.frameLocator('#planner');
  await f.getByRole('button', { name: 'Open planner' }).click();
  await f.locator('button.fs-go').waitFor({ timeout: 20000 });
  return [p, f];
}
const fromRow = (f) => f.locator('.fsearch .fs-row').first();
const until = async (check, ms = 5000) => { const end = Date.now() + ms; while (!(await check()) && Date.now() < end) await new Promise((r) => setTimeout(r, 50)); return check(); };
// The whole button on screen and tappable at its top and bottom edges: not under the fold, the tabs or anything else
const inView = (f) => f.locator('button.fs-go').evaluate((b) => {
  const r = b.getBoundingClientRect(), x = r.left + r.width / 2, at = (y) => { const el = document.elementFromPoint(x, y); return !!el && b.contains(el); };
  return r.top >= 0 && r.bottom <= innerHeight && at(r.top + 4) && at(r.bottom - 4);
});

test('with an airport set, From is one line and Find flights is in view at 760 px; Change opens the field, Done folds it', { skip }, async () => {
  await call('save_new_trip_draft', { reset: true, country: 'Thailand', home_airports: ['FRA'], ...dates });
  const [p, f] = await open();
  assert.match(await fromRow(f).locator('.fs-val').textContent(), /^FRA Frankfurt am Main · \d airports? nearby$/);
  assert.equal(await f.locator('#f-air').count(), 0, 'no airport field while folded');
  assert.equal(await inView(f), true, 'Find flights fully in view under the months');

  await fromRow(f).getByRole('button', { name: 'Change' }).click();
  await f.locator('#f-air').waitFor();
  const near = f.locator('.fs-from .chips.near .chip').first();
  const code = (await near.locator('b').textContent()).trim();
  await near.click();                                            // a nearby airport added: the field stays open for more
  await f.locator('.fs-from .token', { hasText: code }).waitFor();
  assert.equal(await f.locator('#f-air').isVisible(), true);
  assert.ok(await until(async () => (await call('save_new_trip_draft', {})).draft.homes.includes(code)), 'saved to the draft');

  await fromRow(f).getByRole('button', { name: 'Done' }).click();
  await f.locator('#f-air').waitFor({ state: 'detached' });
  assert.match(await fromRow(f).locator('.fs-val').textContent(), new RegExp(`^FRA Frankfurt am Main, ${code} `));

  // Half a name typed and not picked: Done still folds, and drops it
  await fromRow(f).getByRole('button', { name: 'Change' }).click();
  await f.locator('#f-air').fill('Mu');
  await fromRow(f).getByRole('button', { name: 'Done' }).click();
  await f.locator('#f-air').waitFor({ state: 'detached' });

  // From the keyboard, Change goes on to the field, and Done keeps the focus on the row's button
  await fromRow(f).getByRole('button', { name: 'Change' }).focus();
  await p.keyboard.press('Enter');
  await f.locator('#f-air:focus').waitFor();
  await fromRow(f).getByRole('button', { name: 'Done' }).focus();
  await p.keyboard.press('Enter');
  await f.locator('#f-air').waitFor({ state: 'detached' });
  assert.equal(await f.locator('#fs-from-edit').evaluate((b) => b === document.activeElement && b.textContent), 'Change');

  // Find flights folds an open field too
  await fromRow(f).getByRole('button', { name: 'Change' }).click();
  await f.locator('#f-air').waitFor();
  await f.locator('button.fs-go').click();
  await f.locator('#f-air').waitFor({ state: 'detached' });
  await p.close();
});

test('with no airport yet the field is open and asks for one; the first one added keeps it open for the next', { skip }, async () => {
  await call('save_new_trip_draft', { reset: true, compare: ['Thailand', 'Vietnam'], ...dates });
  const [p, f] = await open();
  await f.locator('#f-air').waitFor();
  assert.equal(await f.locator('.fsearch.needs-from').count(), 1);
  assert.equal(await fromRow(f).locator('.fs-edit').count(), 0, 'no Done without an airport');
  assert.equal(await f.locator('button.fs-go').isDisabled(), true);
  await f.locator('#f-air').fill('Frankfurt');
  await f.getByRole('option', { name: /FRA/ }).click();
  await f.locator('.fs-from .token', { hasText: 'FRA' }).waitFor();
  assert.equal(await f.locator('#f-air').isVisible(), true, 'still open, with Done');
  assert.equal(await fromRow(f).getByRole('button', { name: 'Done' }).count(), 1);
  await p.close();
});

test('on a phone, comparing countries, Find flights is in view above the tabs', { skip }, async () => {
  await call('save_new_trip_draft', { reset: true, compare: ['Thailand', 'Vietnam'], home_airports: ['FRA'], ...dates });
  const [p, f] = await open({ phone: true });
  await f.locator('#tabs').waitFor();
  assert.match(await fromRow(f).locator('.fs-val').textContent(), /^FRA Frankfurt am Main/);
  assert.equal(await inView(f), true);
  await p.close();
});
