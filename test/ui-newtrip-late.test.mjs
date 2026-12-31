// The steps of a new trip when the server answers late, out of order or not at all: what is changed is saved in the order it
// was made, and what was not saved does not stay on the screen as if it were. Skipped where Playwright is missing.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { build } from 'esbuild';
import { startServer, connect, addDays, START } from './helpers.mjs';
import { findDest } from '../src/discover.mjs';

let chromium = null;
try { ({ chromium } = createRequire(import.meta.url)('playwright')); } catch { /* optional */ }
const skip = !chromium && 'Playwright not installed';

let srv, client, browser, page, calls, slow;
const frame = () => page.frameLocator('#planner');
const call = async (name, args = {}) => { const r = await client.callTool({ name, arguments: args }); if (r.isError) throw new Error(r.content[0].text); return r.structuredContent; };
const draft = async () => (await call('plan_new_trip')).draft;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (what, ok) => { for (let i = 0; i < 120; i++) { if (await ok()) return; await wait(50); } assert.fail(what); };
const id = (name) => findDest(name).id;
const FROM = addDays(START, 40), UNTIL = addDays(START, 62);

// The planner on a page of its own. calls: the tool calls it makes, as [name, args], in the order the server gets them;
// slow(name, args, n) holds one back on its way there (a promise) or fails it (false), n being the how-manieth change or call of that tool
async function openHost(tool, args = {}) {
  await page?.context().close();
  page = await (await browser.newContext({ viewport: { width: 1280, height: 1100 } })).newPage();
  page.on('pageerror', (e) => console.error('page error:', e.message));
  calls = []; slow = null;
  const sent = {};
  await page.route(srv.url, async (route) => {
    const p = JSON.parse(route.request().postData() || '{}').params;
    if (!p?.name) return route.continue();
    const a = p.arguments || {}, kind = p.name === 'plan_new_trip' && !Object.keys(a).length ? 'look' : p.name;
    const held = await slow?.(kind, a, sent[kind] = (sent[kind] || 0) + 1);
    if (held === false) return route.fulfill({ status: 503, body: 'busy' }).catch(() => {});
    calls.push([kind, a]);
    return route.continue().catch(() => {});
  });
  await page.goto(`${srv.base}/__host`);
  await page.evaluate(([u, a, o]) => window.startHost(u, a, 'light', o), [srv.url, args, { inline: [760, 700], full: [1280, 1100], tool }]);
  await frame().locator('#app[data-screen]').waitFor();
  await frame().getByRole('button', { name: /^Open (planner|Got a Plan)$/ }).click();
  await frame().locator('#app[data-layout="app"]').waitFor();
}
const saves = () => calls.filter(([n]) => n === 'plan_new_trip').map(([, a]) => a);
const error = () => frame().locator('#error').evaluate((e) => (e.hidden ? '' : e.textContent));
const step = () => frame().locator('.step[aria-current="step"]').textContent();
// "I know when" on one of its steps, the free days set
async function openWhen(at, set = {}) {
  await call('save_new_trip_draft', { reset: true, way: 'when', free_from: FROM, free_until: UNTIL });
  await call('save_new_trip_draft', { step: at, ...set });
  await openHost('plan_new_trip');
  await frame().locator(at === 'when' ? '#w-adults' : '.dests').waitFor();
}
const country = (name) => frame().locator('.dests li', { has: page.locator(`b:text-is("${name}")`) });
const ticked = async () => (await frame().locator('.picked .token b').allTextContents()).sort();   // also those further down than the first twelve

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

test('two countries ticked one after the other, the first save slow on its way: both show at once and both are saved', { skip }, async () => {
  await openWhen('where', { compare: ['Thailand'] });
  const [a, b] = (await frame().locator('.dests li:not(:has(input:checked)) .dname b').allTextContents()).slice(0, 2);
  slow = (n, args, i) => (n === 'plan_new_trip' && i === 1 ? wait(900) : null);
  await country(a).locator('.dname').click();
  await country(b).locator('.dname').click();
  assert.deepEqual(await ticked(), ['Thailand', a, b].sort(), 'a tick shows at once');
  await until('both are saved', async () => saves().length === 2);
  await until('all three are on the server', async () => (await draft()).compare.length === 3);
  assert.deepEqual(saves().map((x) => x.compare.length), [2, 3], 'in the order they were made');
  assert.deepEqual(await ticked(), ['Thailand', a, b].sort());
});

test('a change that failed goes back at once and says so, and stays away with the next one; what was changed meanwhile stays', { skip }, async () => {
  await openWhen('where', { compare: ['Thailand'] });
  const [a, b, c] = (await frame().locator('.dests li:not(:has(input:checked)) .dname b').allTextContents()).slice(0, 3);
  slow = (n, args, i) => (n === 'plan_new_trip' && i === 1 ? wait(600).then(() => false) : n === 'plan_new_trip' ? wait(600) : null);
  await country(a).locator('.dname').click();
  await country(b).locator('.dname').click();
  await until('it says that the first one failed', async () => (await error()) !== '');
  assert.deepEqual(await ticked(), ['Thailand', b].sort(), 'the first one is gone, the second stays');
  await until('the second is saved', async () => (await draft()).compare.length === 2);
  assert.deepEqual((await draft()).compare, [id('Thailand'), id(b)], 'and does not bring the first back');
  await wait(300);
  assert.notEqual(await error(), '', 'the second was made before the message came: it does not wipe it');
  await country(c).locator('.dname').click();
  await until('the next change is saved', async () => (await draft()).compare.length === 3);
  await until('the message goes with it', async () => (await error()) === '');
  assert.deepEqual(await ticked(), ['Thailand', b, c].sort());
});

test('Next while the server is busy: back on its step with the message, and the next change does not jump anywhere', { skip }, async () => {
  await openWhen('when');
  slow = (n) => (n === 'plan_new_trip' ? false : null);
  await frame().getByRole('button', { name: 'Next: where is good then' }).click();
  await until('it says so', async () => (await error()) !== '');
  assert.match(await step(), /When$/);
  await frame().locator('#w-adults').fill('4'); await frame().locator('#w-adults').press('Enter');
  await until('the number that was not saved goes back', async () => (await frame().locator('#w-adults').inputValue()) === '2');
  slow = null;
  await frame().locator('#w-budget').fill('5000'); await frame().locator('#w-budget').press('Enter');
  await until('the budget is saved', async () => (await draft()).budget === 5000);
  const d = await draft();
  assert.deepEqual([d.adults, d.step], [2, 'when']);
  assert.match(await step(), /When$/);
  await frame().getByRole('button', { name: 'Next: where is good then' }).click();
  await until('Next goes on', async () => (await draft()).step === 'where');
});

test('an airport that was not saved goes from the list again', { skip }, async () => {
  await openWhen('when', { home_airports: ['FRA'] });
  await frame().locator('.token', { hasText: 'FRA' }).waitFor();
  slow = (n) => (n === 'plan_new_trip' ? wait(300).then(() => false) : null);
  await frame().locator('#w-air').fill('Munich');
  await frame().getByRole('option', { name: /MUC/ }).click();
  await frame().locator('.token', { hasText: 'MUC' }).waitFor();
  await until('it says so', async () => (await error()) !== '');
  assert.deepEqual(await frame().locator('.token b').allTextContents(), ['FRA']);
});

test('a number typed and a search with one press: the search leaves once the number is saved; when it was not saved, the search stops', { skip }, async () => {
  await call('save_new_trip_draft', { reset: true, way: 'where', country: 'Japan', home_airports: ['FRA'] });
  await openHost('plan_new_trip');
  const find = frame().getByRole('button', { name: 'Find flights' });
  slow = (n) => (n === 'plan_new_trip' ? wait(700).then(() => false) : null);
  await frame().locator('#s-adults').fill('4');
  await find.click();
  await until('it says so', async () => (await error()) !== '');
  await wait(400);
  assert.equal(calls.filter(([n]) => n === 'scan_flight_deals').length, 0, 'nothing is searched for people who are not saved');
  slow = (n) => (n === 'plan_new_trip' ? wait(700) : null);
  await frame().locator('#s-adults').fill('4');
  await find.click();
  await until('the search leaves', async () => calls.some(([n]) => n === 'scan_flight_deals'));
  const order = calls.map(([n]) => n).filter((n) => n !== 'look');
  assert.ok(order.indexOf('plan_new_trip') < order.indexOf('scan_flight_deals'), order.join());
  assert.equal((await draft()).adults, 4);
});

test('a trip started right after a change waits for it, and is not started when the change failed', { skip }, async () => {
  await call('save_new_trip_draft', { reset: true, way: 'where', country: 'Japan' });
  await openHost('plan_new_trip');
  slow = (n) => (n === 'plan_new_trip' ? wait(700).then(() => false) : null);
  await frame().locator('#s-adults').fill('4');
  await frame().locator('#days-first').click();
  await until('it says so', async () => (await error()) !== '');
  await wait(400);
  assert.equal(calls.filter(([n]) => n === 'start_trip_without_flights').length, 0);
  slow = (n) => (n === 'plan_new_trip' ? wait(700) : null);
  await frame().locator('#s-adults').fill('4');
  await frame().locator('#days-first').click();
  await frame().locator('#app[data-screen="trip"]').waitFor();
  const made = calls.find(([n]) => n === 'start_trip_without_flights');
  assert.ok(made, 'the trip is started');
  const trips = (await call('list_trips')).trips;
  assert.equal(trips.at(-1).adults ?? trips[0].adults, 4);
});

test('wishes that could not be saved stay in their box and are not sent to the assistant', { skip }, async () => {
  await openWhen('when');
  slow = (n) => (n === 'plan_new_trip' ? false : null);
  await frame().locator('#wish').fill('only Sulawesi');
  await frame().locator('#wish-go').click();
  await until('it says so', async () => (await error()) !== '');
  await wait(200);
  assert.equal(await page.evaluate(() => window.__messages.length), 0);
  assert.equal(await frame().locator('#wish').inputValue(), 'only Sulawesi');
  slow = null;
  await frame().locator('#wish-go').click();
  await until('sent', async () => (await page.evaluate(() => window.__messages.length)) === 1);
});
