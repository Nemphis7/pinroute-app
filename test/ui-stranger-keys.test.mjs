// The planner with a keyboard: dialogs and menus take the focus, hold it and give it back; what the details form and
// the planner say when something is not right. Runs in the stand-in host; skipped where Playwright is missing.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { build } from 'esbuild';
import { startServer, connect, addDays, START } from './helpers.mjs';

let chromium = null;
try { ({ chromium } = createRequire(import.meta.url)('playwright')); } catch { /* optional */ }
const skip = !chromium && 'Playwright not installed';

let srv, client, browser, hostJs, tripId;
const call = async (name, args = {}) => (await client.callTool({ name, arguments: args })).structuredContent;

async function open(args = {}, { theme = 'light', full = [1200, 860], reducedMotion = 'no-preference', ...more } = {}) {
  const page = await browser.newPage({ viewport: { width: Math.max(760, full[0]), height: 900 }, reducedMotion, colorScheme: theme });
  page.on('pageerror', (e) => console.error('page error:', e.message));
  await page.goto(`${srv.base}/__host`);
  await page.evaluate(([u, a, t, o]) => window.startHost(u, a, t, o), [srv.url, args, theme, { inline: [Math.min(760, full[0]), 700], full, ...more }]);
  const f = page.frameLocator('#planner');
  await f.locator('#app[data-screen]').waitFor();
  if (!more.modes) {
    await f.getByRole('button', { name: /^Open (planner|Got a Plan)$/ }).click();
    await f.locator('#app[data-layout="app"]').waitFor();
  }
  return { page, f };
}
// What has the focus: its id, else its name; "" when nothing has it
const focused = (f) => f.locator('body').evaluate(() => { const e = document.activeElement; return !e || e === document.body ? '' : e.id || e.getAttribute('aria-label') || e.textContent.trim(); });
const inDialog = (f) => f.locator('body').evaluate(() => document.hasFocus() && !!document.activeElement?.closest('[role="dialog"]'));
const gone = (f) => f.getByRole('dialog').waitFor({ state: 'detached', timeout: 3000 });

before(async () => {
  if (!chromium) return;
  hostJs = (await build({ entryPoints: [new URL('./host/host.js', import.meta.url).pathname], bundle: true, format: 'iife', platform: 'browser', write: false })).outputFiles[0].text;
  srv = await startServer((app) => {
    app.get('/__host', (req, res) => res.type('html').send('<!doctype html><meta charset="utf-8"><body style="margin:0"><button id="chat">Chat</button><script src="/__host.js"></script>'));
    app.get('/__host.js', (req, res) => res.type('js').send(hostJs));
  });
  client = await connect(srv.url);
  const make = async (name) => (await call('create_trip', { name, start: START, adults: 2, home_airport: 'MUC', stops: [{ place: 'Athens', nights: 3 }, { place: 'Naxos', nights: 2 }, { place: 'Santorini', nights: 3 }] })).trip.id;
  tripId = await make('Greek islands');
  await make('Another one');
  browser = await chromium.launch();
});
after(async () => { await browser?.close(); await client?.close(); srv?.server.close(); });

test('the header\'s calendar button: the dialog takes the focus, Escape closes it and the button has it again', { skip }, async () => {
  const { page, f } = await open({ trip_id: tripId });
  for (const way of ['mouse', 'keyboard']) {
    if (way === 'mouse') await f.locator('#trip-cal').click(); else await f.locator('#trip-cal').press('Enter');
    await f.getByRole('dialog', { name: 'Add to your calendar' }).waitFor();
    assert.equal(await inDialog(f), true, `${way}: focus is in the dialog`);
    await page.keyboard.press('Escape');
    await gone(f);
    assert.equal(await focused(f), 'trip-cal', `${way}: focus is back on the button`);
  }
  await page.close();
});

const fromMenu = async (f, name) => { await f.locator('#trip-menu').click(); await f.getByRole('menuitem', { name }).click(); await f.getByRole('dialog').waitFor(); };
const DIALOGS = ['Rename and details…', 'Add to calendar…', 'Share or print…', 'Delete trip…'];

test('a dialog holds Tab both ways, the page behind is out of reach, and Escape closes it from anywhere', { skip }, async () => {
  const { page, f } = await open({ trip_id: tripId });
  for (const name of DIALOGS) {
    await fromMenu(f, name);
    for (const [key, times] of [['Tab', 12], ['Shift+Tab', 3]]) {
      const seen = new Set();
      for (let i = 0; i < times; i++) { await page.keyboard.press(key); assert.equal(await inDialog(f), true, `${name}: ${key} ${i + 1} stays in the dialog`); seen.add(await focused(f)); }
      assert.ok(seen.size > 1 && (key !== 'Tab' || seen.has('dlg-close')), `${name}: ${key} goes round the whole dialog (${[...seen]})`);
    }
    assert.deepEqual(await f.locator('#bar, #screen, #tabs').evaluateAll((all) => all.map((e) => e.inert)), [true, true, true]);
    // A press on the dialog's own text leaves the focus on nothing: Escape still closes
    await f.locator('#dlg-title').click();
    await page.keyboard.press('Escape');
    await gone(f);
    assert.deepEqual(await f.locator('#bar, #screen, #tabs').evaluateAll((all) => all.map((e) => e.inert)), [false, false, false], 'the page is back');
  }
  await page.close();
});

test('the map of departure airports holds the keyboard too', { skip }, async () => {
  const { page, f } = await open({}, { tool: 'plan_new_trip' });
  await f.getByRole('button', { name: 'I know when' }).first().click();
  await f.getByRole('button', { name: /map/i }).first().click();
  await f.getByRole('dialog', { name: 'Departure airports' }).waitFor();
  await f.locator('.am-row').first().waitFor();
  for (let i = 0; i < 40; i++) { await page.keyboard.press('Tab'); assert.equal(await inDialog(f), true, `Tab ${i + 1}`); }
  await f.locator('#am-title').click();
  await page.keyboard.press('Escape');
  await gone(f);
  await page.close();
});

test('the Trip menu works with the keyboard like the trips list: focus in, arrows, Escape, and Tab leaves it closed', { skip }, async () => {
  const { page, f } = await open({ trip_id: tripId });
  const menu = f.getByRole('menu', { name: 'Trip', exact: true }), shut = () => menu.waitFor({ state: 'detached', timeout: 3000 });
  await f.locator('#trip-menu').press('Enter');
  const items = await menu.getByRole('menuitem').allTextContents();
  assert.equal(await focused(f), items[0], 'opening goes to the first item');
  await page.keyboard.press('ArrowDown');
  assert.equal(await focused(f), items[1]);
  await page.keyboard.press('ArrowUp'); await page.keyboard.press('ArrowUp');
  assert.equal(await focused(f), items.at(-1), 'up from the first goes round to the last');
  await page.keyboard.press('Escape');
  await shut();
  assert.equal(await focused(f), 'trip-menu');
  for (const [button, list] of [['#trip-menu', menu], ['#trips-tab', f.locator('#trips-menu')]]) {
    await f.locator(button).press('Enter');
    await list.getByRole('menuitem').first().waitFor();
    await page.keyboard.press('Tab');
    await list.waitFor({ state: 'detached', timeout: 3000 });
    const at = await focused(f);
    assert.ok(at && `#${at}` !== button, `${button}: Tab goes on to the next control (${at})`);
  }
  // A dialog it opened gives the focus back to the menu's button
  for (const name of ['Rename and details…', 'Delete trip…']) {
    await fromMenu(f, name);
    await page.keyboard.press('Escape');
    await gone(f);
    assert.equal(await focused(f), 'trip-menu', name);
  }
  await page.close();
});
