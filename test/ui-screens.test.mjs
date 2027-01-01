// A saved trip's screens when something around them is not as usual: a browser that lets nothing be copied, a planner left open
// overnight, an answer in numbered points, a trip on no map, a host that opens no links or takes no notes, dates that moved twice.
// Skipped where Playwright is missing.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { build } from 'esbuild';
import { startServer, connect, START, addDays } from './helpers.mjs';

let chromium = null;
try { ({ chromium } = createRequire(import.meta.url)('playwright')); } catch { /* optional */ }
const skip = !chromium && 'Playwright not installed', timeout = 40000;

let srv, client, browser, page;
const tool = async (name, args = {}) => { const r = await client.callTool({ name, arguments: args }); assert.ok(!r.isError, r.content?.[0]?.text); return r.structuredContent; };
const trip = async (name, places, more = {}) => (await tool('create_trip', { name, start: START, adults: 2, home_airport: 'FRA', stops: places.map((place) => ({ place, nights: 3 })), ...more })).trip.id;
const frame = () => page.frameLocator('#planner');
const until = async (what, ok) => { for (let i = 0; i < 100; i++) { if (await ok()) return; await page.waitForTimeout(40); } assert.fail(what); };
before(async () => {
  if (!chromium) return;
  const hostJs = (await build({ entryPoints: [new URL('./host/host.js', import.meta.url).pathname], bundle: true, format: 'iife', platform: 'browser', write: false })).outputFiles[0].text;
  srv = await startServer((app) => {
    app.get('/__host', (req, res) => res.type('html').send('<!doctype html><meta charset="utf-8"><body style="margin:0"><script src="/__host.js"></script>'));
    app.get('/__host.js', (req, res) => res.type('js').send(hostJs));
  }, { PUBLIC_URL: 'https://pinroute.example' });
  client = await connect(srv.url);
  browser = await chromium.launch();
});
after(async () => { await browser?.close(); await client?.close(); srv?.server.close(); });
async function open(id, clock) {
  await page?.context().close();
  page = await (await browser.newContext({ viewport: { width: 1280, height: 900 }, timezoneId: 'UTC' })).newPage();
  page.on('pageerror', (e) => assert.fail(`page error: ${e.message}`));
  await page.clock.install(clock ? { time: new Date(clock) } : {});
  await page.goto(`${srv.base}/__host`);
  await page.evaluate(([u, a]) => window.startHost(u, a, 'light', { inline: [760, 400], full: [1280, 900] }), [srv.url, { trip_id: id }]);
  await frame().getByRole('button', { name: 'Open planner' }).click();
  await frame().locator('#app[data-layout="app"]').waitFor();
}
const nextLook = () => page.clock.runFor(15000);
const inPage = (f, arg) => frame().locator('#app').evaluate(f, arg);

test('Copy where the browser allows no copying marks the address, and it stays marked over a redraw', { skip, timeout }, async () => {
  const id = await trip('Copy', ['Lisbon']);
  await open(id);
  await inPage(() => { navigator.clipboard.writeText = () => Promise.reject(new DOMException('blocked by a permissions policy', 'NotAllowedError')); });
  for (const [item, box] of [['Share or print', 'share-url'], ['Add to calendar', 'cal-url']]) {
    await frame().locator('#trip-menu').click();
    await frame().getByRole('menuitem', { name: item }).click();
    await frame().locator(`#${box}`).waitFor();
    await frame().getByRole('button', { name: 'Copy', exact: true }).click();
    const marked = () => inPage((_, b) => { const el = document.getElementById(b); return document.activeElement === el && el.value.length > 20 && el.selectionEnd - el.selectionStart === el.value.length; }, box);
    await until(`${box} is marked`, marked);
    await tool('update_trip', { trip_id: id, name: `Copy ${box}` });
    await nextLook();
    await until('the planner was drawn again', async () => (await frame().locator('#name').textContent()).includes(box));
    assert.ok(await marked(), 'still marked, ready for the traveller\'s own copy');
    await page.keyboard.press('Escape');
    await frame().locator('.dlg').waitFor({ state: 'detached' });
  }
});

test('left open overnight, the planner is on the new day in the morning', { skip, timeout }, async () => {
  const id = await trip('Overnight', ['Lisbon', 'Porto']), move = addDays(START, 3);
  await open(id, `${addDays(move, -1)}T21:00:00Z`);
  const says = () => frame().locator('#eyebrow').textContent();
  assert.match(await says(), /today in Lisbon/);
  await page.clock.setSystemTime(new Date(`${move}T09:30:00Z`));
  await nextLook();
  await until('the next morning', async () => /today in Porto/.test(await says()));
});

test('an answer in numbered points keeps its numbers, with and without a line of text under each', { skip, timeout }, async () => {
  const id = await trip('Numbers', ['Lisbon']);
  await tool('show_answer', { key: `${id}|picks|Lisbon`, answer: '1. **Alfama**\n2. **Belem**\n\nOr with a reason each:\n\n1. **Baixa**\nFlat and central.\n\n2. **Graca**\nThe best view.\n\nI would start with number 2.' });
  await open(id);
  await frame().locator('.row.stop').first().click();
  await frame().locator('.answer-text ol').first().waitFor({ state: 'attached' });
  const lists = await inPage(() => [...document.querySelectorAll('.answer-text ol')].map((ol) => [ol.start, getComputedStyle(ol).listStyleType, ol.children.length]));
  assert.deepEqual(lists, [[1, 'decimal', 2], [1, 'decimal', 1], [2, 'decimal', 1]]);
});

test('a trip whose places are on no map shows none, not the map of the trip before it', { skip, timeout }, async () => {
  const id = await trip('Portugal', ['Lisbon', 'Porto']);
  await trip('Nowhere', ['Xqzzt', 'Qqwwy']);
  await open(id);
  const go = async (name) => {
    await frame().locator('#trips-tab').click();
    await frame().locator('#trips-menu [role=menuitem]', { hasText: name }).click();
    await frame().locator('#name', { hasText: name }).waitFor();
  };
  const map = () => inPage(() => ({ places: window.__pinroute.map?.points?.length || 0, play: !document.querySelector('.stage-ctl [aria-label="Play your trip"]')?.hidden, whole: !document.querySelector('.stage-ctl [title="Whole route"]')?.hidden }));
  assert.equal((await map()).places, 2);
  assert.ok((await map()).play && (await map()).whole);
  await go('Nowhere');
  assert.deepEqual([(await map()).places, (await map()).play, (await map()).whole], [0, false, false]);
  assert.equal(await frame().locator('.stage', { hasText: 'Xqzzt' }).count(), 0, 'its stops stand nowhere on it');
  await go('Portugal');
  assert.deepEqual([(await map()).places, (await map()).play, (await map()).whole], [2, true, true], 'and the map is back with the trip it belongs to');
});

test('a link the host does not open says so, and the words go once one opens', { skip, timeout }, async () => {
  const id = await trip('Links', ['Lisbon']);
  await open(id);
  await frame().locator('.row.stop').first().click();
  const link = frame().getByRole('button', { name: 'Tours on GetYourGuide' });
  await link.waitFor();
  const error = () => inPage(() => { const el = document.getElementById('error'); return el.hidden ? '' : el.textContent; });
  for (const no of ['isError', 'throws']) {
    await page.evaluate((how) => { window.__bridge.onopenlink = async () => { if (how === 'throws') throw new Error('Not allowed'); return { isError: true }; }; }, no);
    await link.click();
    await until(`${no}: it says so`, async () => (await error()) === 'The page did not open. Try again.');
    await page.evaluate(() => { window.__bridge.onopenlink = async () => ({}); });
    await link.click();
    await until('and is quiet again', async () => (await error()) === '');
  }
  // A host that opens the page and never answers has refused nothing
  await page.evaluate(() => { window.__asked = 0; window.__bridge.onopenlink = () => { window.__asked += 1; return new Promise(() => {}); }; });
  await link.click();
  await until('the host was asked', () => page.evaluate(() => window.__asked === 1));
  await page.clock.runFor(65000);
  assert.equal(await error(), '');
});

test('an activity left outside its stay is offered a day of the stay as it is now, also when the dates move once more', { skip, timeout }, async () => {
  const id = await trip('Moved', ['Lisbon', 'Porto']);
  await tool('save_activity', { trip_id: id, place: 'Porto', name: 'Port cellar', date: addDays(START, 4) });
  await tool('update_trip', { trip_id: id, start: addDays(START, 20) });
  await open(id);
  await frame().locator('#budget-open').click();
  const day = frame().getByLabel('New day for Port cellar');
  await day.waitFor();
  assert.equal(await day.inputValue(), addDays(START, 24));
  await tool('update_trip', { trip_id: id, start: addDays(START, 40) });
  await nextLook();
  await until('the same day of the new stay', async () => (await day.inputValue()) === addDays(START, 44));
  await frame().getByRole('button', { name: 'Move it' }).click();
  await day.waitFor({ state: 'detached' });
  assert.ok(JSON.stringify(await tool('open_planner', { trip_id: id })).includes(`"date":"${addDays(START, 44)}"`), 'moved with one tap');
});

test('a host that never answers the note to the assistant holds no button back', { skip, timeout }, async () => {
  const id = await trip('Notes', ['Lisbon', 'Porto']);
  await open(id);
  await page.evaluate(() => { window.__bridge.onupdatemodelcontext = () => new Promise(() => {}); });
  await frame().locator('.row.stop').first().click();
  const more = frame().getByRole('button', { name: 'One night more' }).first();
  for (const nights of [4, 5]) {
    await until(`the button is on again for night ${nights}`, () => more.isEnabled());
    await more.click();
    await until(`${nights} nights are saved`, async () => (await tool('open_planner', { trip_id: id })).stops[0].nights === nights);
  }
});
