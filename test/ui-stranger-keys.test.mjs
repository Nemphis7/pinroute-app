// The planner with a keyboard: dialogs and menus take the focus, hold it and give it back; what the details form and
// the planner say when something is not right. Runs in the stand-in host; skipped where Playwright is missing.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { build } from 'esbuild';
import { startServer, connect, addDays, START, toTrip } from './helpers.mjs';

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

test('Rename and details checks before it saves and says under the field what to change', { skip }, async () => {
  const { page, f } = await open({ trip_id: tripId });
  await fromMenu(f, 'Rename and details…');
  const save = f.getByRole('button', { name: 'Save' }), note = f.locator('.field-err');
  for (const v of ['0', '12', '']) {
    await f.locator('#ed-adults').fill(v);
    await save.click();
    assert.equal(await note.textContent(), 'Adults is a number from 1 to 9.', `"${v}"`);
    assert.equal(await f.locator('.field:has(> .field-err) input').getAttribute('id'), 'ed-adults', 'right under its field');
    assert.equal(await focused(f), 'ed-adults');
  }
  await f.locator('#ed-adults').fill('2');
  await f.locator('#ed-kids').fill('six');
  await save.click();
  assert.match(await note.textContent(), /^Children's ages are numbers/);
  await f.locator('#ed-kids').fill('');
  await f.locator('#ed-home').fill('QQQ');
  await save.click();
  // The airport is looked up by town or code before anything is saved, so this too is said under its field
  await f.locator('.field:has(#ed-home) > .field-err').waitFor();
  assert.equal(await note.textContent(), 'No airport found with that name. Try the nearest bigger town.');
  assert.equal(await focused(f), 'ed-home');
  assert.equal(await f.locator('.dlg > .note.warn').count(), 0, 'no error from the server is shown');
  await page.close();
});

test('an error of a tool or of the connection reaches the traveller in plain words only', { skip }, async () => {
  const { page, f } = await open({ trip_id: tripId });
  let answer;
  await page.route(srv.url, async (r) => {
    const body = JSON.parse(r.request().postData() || '{}');
    return body.params?.name === 'set_nights' ? r.fulfill({ json: { jsonrpc: '2.0', id: body.id, ...answer } }) : r.fallback();
  });
  await f.locator('.row.stop').first().click();
  const say = (text) => ({ result: { isError: true, content: [{ type: 'text', text }] } });
  for (const [a, seen] of [
    [{ error: { code: -32602, message: 'Input validation error: Invalid arguments for tool set_nights: Too small: expected number to be >=1 at nights' } }, 'Something you entered does not fit there. Check it and try again.'],
    [{ error: { code: -32603, message: 'Internal error' } }, 'That did not work. Try again in a moment.'],
    [say('Trip trp_abc has no leg out|MUC|ATH.'), 'That did not work. Try again in a moment.'],
    [say('No trip with id trp_abc in your Got a Plan account. list_trips shows the trips you have.'), 'This trip is no longer there. Home shows the trips you have.'],
    [say('Naxos is the last stop, so there is no next stop to swap nights with. Use set_nights.'), 'Naxos is the last stop, so there is no next stop to swap nights with.'],
  ]) {
    answer = a;
    await f.locator('.stepper button').last().click();
    await f.locator('#error', { hasText: seen }).waitFor({ timeout: 5000 });
    assert.equal(await f.locator('#error').textContent(), seen);
  }
  await page.close();
});

test('a first night in the past is asked about once, with the year, before it is saved', { skip }, async () => {
  const { page, f } = await open({ trip_id: tripId });
  const start = async () => (await call('open_planner', { trip_id: tripId })).trip.start;
  const slip = `${Number(START.slice(0, 4)) - 2}${START.slice(4)}`, note = f.locator('.field-err');
  await fromMenu(f, 'Rename and details…');
  await f.locator('#ed-start').fill(slip);
  await f.getByRole('button', { name: 'Save' }).click();
  assert.match(await note.textContent(), new RegExp(`${slip.slice(0, 4)} is in the past\\. Did you mean ${START.slice(0, 4)}\\? To keep ${slip.slice(0, 4)}, press Save again\\.$`));
  assert.equal(await start(), START, 'nothing saved yet');
  // Another past day is a new question; the same one again is the answer
  await f.locator('#ed-start').fill(addDays(slip, 1));
  await f.getByRole('button', { name: 'Save' }).click();
  await note.waitFor();
  assert.equal(await start(), START);
  await f.getByRole('button', { name: 'Save' }).click();
  await gone(f);
  assert.equal(await start(), addDays(slip, 1));
  // A day to come is saved at once
  await fromMenu(f, 'Rename and details…');
  await f.locator('#ed-start').fill(START);
  await f.getByRole('button', { name: 'Save' }).click();
  await gone(f);
  assert.equal(await start(), START);
  await page.close();
});

test('on the route map in dark, the buttons of a place\'s card keep their colours under the pointer', { skip }, async () => {
  const { page, f } = await open({ trip_id: tripId }, { theme: 'dark' });
  await f.getByRole('button', { name: /^Change the route on the map/ }).click();
  await f.locator('.bm .cand').first().dispatchEvent('click');
  for (const sel of ['.pc-add', '.pc-x']) {
    const b = f.locator(sel), bg = () => b.evaluate((e) => getComputedStyle(e).backgroundColor.match(/[\d.]+/g).slice(0, 3).join());
    await b.waitFor();
    await page.mouse.move(2, 2);
    const away = await bg();
    await b.hover();
    await page.waitForTimeout(300);
    assert.equal(await b.evaluate((e) => e.matches(':hover')), true);
    assert.equal(await bg(), away, sel);
  }
  await page.close();
});

test('the focus ring shows on the buttons over a picture and on the map, and no pane cuts it', { skip }, async () => {
  const { page, f } = await open({ trip_id: tripId });
  await f.locator('.row.stop').first().click();
  await f.locator('.stop-hero .stepper').waitFor();
  const ring = (sel) => f.locator(sel).first().evaluate((e) => { e.focus(); const s = getComputedStyle(e); return { style: s.outlineStyle, color: s.outlineColor, offset: parseFloat(s.outlineOffset) }; });
  await page.keyboard.press('Tab');
  assert.deepEqual(await ring('.stop-hero .stepper button:not(:disabled)'), { style: 'solid', color: 'rgb(255, 255, 255)', offset: 2 }, 'white over the picture');
  assert.deepEqual(await ring('.trip-bar'), { style: 'solid', color: 'rgb(255, 255, 255)', offset: 2 }, 'and over the map');
  await toTrip(f);
  await f.locator('#trip-menu').focus();
  await page.keyboard.press('Tab');
  assert.equal((await ring('#trip-cal')).style, 'solid');
  assert.ok((await ring('.list .row')).offset < 0, 'inside the row, whose list scrolls');
  await page.close();
});

test('in a host without full screen a dialog keeps its height and opens near the button, also in a tall frame', { skip }, async () => {
  for (const w of [390, 760]) {
    const { page, f } = await open({ trip_id: tripId }, { modes: ['inline'], full: [w, 1800], inline: [w, 1800] });
    await page.locator('#planner').evaluate((e) => { e.style.height = '1800px'; });
    const menu = await f.locator('#trip-menu').evaluate((e) => e.getBoundingClientRect().top);
    await fromMenu(f, 'Rename and details…');
    await page.waitForTimeout(400);
    const box = await f.locator('.am-box').evaluate((e) => { const r = e.getBoundingClientRect(); return { top: r.top, bottom: r.bottom, height: r.height }; });
    assert.ok(box.top < menu + 200 && box.bottom > menu - 200 && box.height < 600, `${w}: ${JSON.stringify(box)} for the button at ${menu}`);
    await page.keyboard.press('Escape');
    await gone(f);
    assert.equal(await focused(f), 'trip-menu');
    await page.close();
  }
});
