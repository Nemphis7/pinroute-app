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

let srv, client, browser, page, calls, slow, hostPages;
const frame = () => page.frameLocator('#planner');
const call = async (name, args = {}) => { const r = await client.callTool({ name, arguments: args }); if (r.isError) throw new Error(r.content[0].text); return r.structuredContent; };
const draft = async () => (await call('plan_new_trip')).draft;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (what, ok) => { for (let i = 0; i < 120; i++) { if (await ok()) return; await wait(50); } assert.fail(what); };
const id = (name) => findDest(name).id;
const FROM = addDays(START, 40), UNTIL = addDays(START, 62);

// The planner on a page of its own. calls: the tool calls it makes, as [name, args], in the order the server gets them;
// slow(name, args, n) holds one back on its way there (a promise), fails it (false) or changes its answer (a function of the
// text, at once or later), n being the how-manieth change or call of that tool. on: another server than the usual one
async function openHost(tool, args = {}, on = srv) {
  await page?.context().close();
  page = await (await browser.newContext({ viewport: { width: 1280, height: 1100 } })).newPage();
  page.on('pageerror', (e) => console.error('page error:', e.message));
  calls = []; slow = null;
  const sent = {};
  await page.route(on.url, async (route) => {
    const p = JSON.parse(route.request().postData() || '{}').params;
    if (!p?.name) return route.continue();
    const a = p.arguments || {}, kind = p.name === 'plan_new_trip' && !Object.keys(a).length ? 'look' : p.name;
    const held = await slow?.(kind, a, sent[kind] = (sent[kind] || 0) + 1);
    if (held === false) return route.fulfill({ status: 503, body: 'busy' }).catch(() => {});
    calls.push([kind, a]);
    if (typeof held === 'function') { const r = await route.fetch(); return route.fulfill({ response: r, body: await held(await r.text()) }).catch(() => {}); }
    return route.continue().catch(() => {});
  });
  await page.goto(`${on.base}/__host`);
  await page.evaluate(([u, a, o]) => window.startHost(u, a, 'light', o), [on.url, args, { inline: [760, 700], full: [1280, 1100], tool }]);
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
const ticked = async () => (await frame().locator('.dests li:has(input:checked) .dname b').allTextContents()).sort();   // also those further down than the first twelve

before(async () => {
  if (!chromium) return;
  const hostJs = (await build({ entryPoints: [new URL('./host/host.js', import.meta.url).pathname], bundle: true, format: 'iife', platform: 'browser', write: false })).outputFiles[0].text;
  hostPages = (app) => {
    app.get('/__host', (req, res) => res.type('html').send('<!doctype html><meta charset="utf-8"><body style="margin:0"><script src="/__host.js"></script>'));
    app.get('/__host.js', (req, res) => res.type('js').send(hostJs));
  };
  srv = await startServer(hostPages);
  client = await connect(srv.url);
  browser = await chromium.launch();
});
after(async () => { await browser?.close(); await client?.close(); srv?.server.close(); });

test('two countries ticked one after the other, the first save slow on its way: both show at once and both are saved', { skip }, async () => {
  await openWhen('where', { compare: ['Thailand'] });
  const [a, b] = (await frame().locator('.dests li:not(:has(input:checked)) .dname b').allTextContents()).slice(0, 2);
  slow = (n, args, i) => (n === 'plan_new_trip' && i === 1 ? wait(900) : null);
  await country(a).locator('label').click();
  await country(b).locator('label').click();
  assert.deepEqual(await ticked(), ['Thailand', a, b].sort(), 'a tick shows at once');
  await until('both are saved', async () => saves().length === 2);
  await until('all three are on the server', async () => (await draft()).compare.length === 3);
  assert.deepEqual(saves().map((x) => x.compare.length), [2, 3], 'in the order they were made');
  assert.deepEqual(await ticked(), ['Thailand', a, b].sort());
});

test('a change that failed goes back at once and says so, and stays away with the next one; what was changed meanwhile stays', { skip }, async () => {
  await openWhen('where', { compare: ['Thailand'] });
  const [a, b, c] = (await frame().locator('.dests li:not(:has(input:checked)) .dname b').allTextContents()).slice(0, 3);
  let fail; const both = new Promise((r) => { fail = r; });       // the first one fails only when the second has been made
  slow = (n, args, i) => (n === 'plan_new_trip' && i === 1 ? both.then(() => false) : n === 'plan_new_trip' ? wait(600) : null);
  await country(a).locator('label').click();
  await country(b).locator('label').click();
  fail();
  await until('it says that the first one failed', async () => (await error()) !== '');
  assert.deepEqual(await ticked(), ['Thailand', b].sort(), 'the first one is gone, the second stays');
  await until('the second is saved', async () => (await draft()).compare.length === 2);
  assert.deepEqual((await draft()).compare, [id('Thailand'), id(b)], 'and does not bring the first back');
  await wait(300);
  assert.notEqual(await error(), '', 'the second was made before the message came: it does not wipe it');
  await country(c).locator('label').click();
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
  let fail; const seen = new Promise((r) => { fail = () => r(false); });   // the save fails once the airport was on the screen, however slow the machine
  slow = (n) => (n === 'plan_new_trip' ? seen : null);
  await frame().locator('#w-air').fill('Munich');
  await frame().getByRole('option', { name: /MUC/ }).click();
  await frame().locator('.token', { hasText: 'MUC' }).waitFor();
  fail();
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
  await frame().locator('.wish > summary').click();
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

// Holds back the changes made from here on until let() is called
function holdSaves() { let go; const gate = new Promise((r) => { go = r; }); slow = (n) => (n === 'plan_new_trip' ? gate : null); return go; }
const sent = () => page.evaluate(() => window.__messages.map((m) => m.content[0].text));
const scans = () => calls.filter(([n]) => n === 'scan_flight_deals').map(([, a]) => a);

test('Find flights pressed while a country just ticked is still being saved: it says so at once, and that country is searched too', { skip }, async () => {
  await openWhen('where', { compare: ['Thailand'], home_airports: ['FRA'], flight_sites: ['pinroute', 'kiwi'] });
  const [a] = await frame().locator('.dests li:not(:has(input:checked)) .dname b').allTextContents();
  const go = holdSaves(), find = frame().locator('.fs-go');
  await country(a).locator('label').click();
  await frame().locator('.stepnav button.primary').click();
  await find.click();
  assert.equal((await find.textContent()).trim(), 'Searching…', 'the press shows at once');
  assert.ok(await find.isDisabled(), 'and cannot be pressed twice');
  assert.deepEqual([scans().length, (await sent()).length], [0, 0], 'nothing leaves before the country is saved');
  go();
  await until('the assistant is asked', async () => (await sent()).length === 1);
  for (const name of ['Thailand', a]) assert.ok((await sent())[0].includes(name), name);
  await until('Got a Plan looks in both', async () => new Set(scans().map((x) => x.country)).size === 2);
  assert.deepEqual([...new Set(scans().map((x) => x.country))].sort(), [id('Thailand'), id(a)].sort());
});

test('the other searches say so at once too: the same dates from other airports, the days picked on the calendar, the months', { skip }, async () => {
  const depart = addDays(FROM, 2), back = addDays(FROM, 14);
  await call('save_new_trip_draft', { reset: true, way: 'when', free_from: FROM, free_until: UNTIL });
  await call('save_new_trip_draft', { step: 'flights', compare: ['Thailand'], home_airports: ['FRA'], flight_sites: ['pinroute'] });
  await call('save_flight_deals', { country: 'Thailand', deals: [{ from: 'FRA', to: 'BKK', depart, return: back, price: 900, currency: 'EUR', adults: 2, airline: 'Test Air', source: 'Test Air', link: 'https://www.example.com/a' }] });
  await openHost('plan_new_trip');
  await frame().locator('.refine-btn').click();
  const chip = (name) => frame().locator('.site-chip', { hasText: name }), compare = frame().locator('.compare .acts button');
  await frame().locator('.compare summary').click();
  let go = holdSaves();
  await chip('Kiwi.com').click();
  await compare.click();
  assert.equal(await compare.textContent(), 'Comparing…');
  assert.equal(scans().length, 0);
  go();
  await until('the route is searched', async () => scans().length === 1);
  assert.deepEqual([scans()[0].origins, scans()[0].destinations, scans()[0].depart], [['FRA'], ['BKK'], depart]);
  await compare.filter({ hasText: 'Compare 1 route' }).waitFor();

  for (const day of [depart, back]) await frame().locator(`.pcal [data-day="${day}"]`).click();
  go = holdSaves();
  await chip('eDreams').click();
  await frame().locator('.pc-go').click();
  assert.equal((await frame().locator('.fs-go').textContent()).trim(), 'Searching…');
  assert.ok(await frame().locator('.pc-go').isDisabled());
  go();
  await until('the assistant is asked', async () => (await sent()).length === 1);
  assert.match((await sent())[0], /eDreams/, 'the site picked just before is in');
  await until('those days are searched', async () => scans().some((x) => x.depart === depart && x.return === back && x.source === 'live'));

  await call('save_new_trip_draft', { reset: true, way: 'where', country: 'Japan', home_airports: ['FRA'], flight_sites: ['pinroute'] });
  await openHost('plan_new_trip');
  go = holdSaves();
  await frame().locator('#s-adults').fill('4'); await frame().locator('#s-adults').press('Enter');
  const months = frame().locator('.acts button', { hasText: /Find flights|Searching…/ });
  await months.click();
  assert.equal((await months.textContent()).trim(), 'Searching…');
  assert.equal(scans().length, 0);
  go();
  await until('the months are searched', async () => scans().length > 0);
});

test('without Got a Plan\'s own search: the assistant\'s months say so at once, and a search that finds no airport says that it did not start', { skip }, async () => {
  const other = await startServer(hostPages, { FLIGHT_PROVIDER: '' }), c = await connect(other.url);
  try {
    const set = (args) => c.callTool({ name: 'save_new_trip_draft', arguments: args });
    await set({ reset: true, way: 'where', country: 'Japan', home_airports: ['FRA'] });
    await openHost('plan_new_trip', {}, other);
    const go = holdSaves(), ask = frame().locator('.acts button', { hasText: /every month|pricing the months/ });
    await frame().locator('#s-adults').fill('4'); await frame().locator('#s-adults').press('Enter');
    await ask.click();
    assert.match(await ask.textContent(), /pricing the months…/);
    assert.equal((await sent()).length, 0);
    go();
    await until('the assistant is asked', async () => (await sent()).length === 1);
    assert.match((await sent())[0], /, 4 travellers,/, 'with the number typed before');

    await set({ reset: true, way: 'when', free_from: FROM, free_until: UNTIL });
    await set({ step: 'flights', compare: ['Japan'], home_airports: ['FRA'] });
    await openHost('plan_new_trip', {}, other);
    slow = (n) => (n === 'plan_new_trip' || n === 'look' ? (t) => t.replace(/"arrivals":\{.*?\]\}/, '"arrivals":{}') : null);
    await frame().locator('.refine-btn').click();
    await frame().locator('.site-chip', { hasText: 'eDreams' }).click();
    await until('the answer without airports is in', async () => saves().length === 1 && (await frame().locator('.site-chip.on').count()) === 2);
    await wait(300);
    await frame().locator('.fs-go').click();
    await until('it says so', async () => /did not start/.test(await error()));
    assert.match(await frame().locator('.fs-go').textContent(), /^\s*Find flights on/, 'and can be pressed again');
    assert.equal((await sent()).length, 0);
  } finally { await c.close(); other.server.close(); }
});

const startOver = async () => { await frame().getByRole('button', { name: 'Start over' }).click(); await frame().getByRole('dialog').getByRole('button', { name: 'Start over' }).click(); };
const heading = (text) => frame().locator('.lead h2, h2, h1').filter({ hasText: text }).first();

test('Start over while changes are still being saved: the ones that have not left never do, a search waiting for them stops, and the new trip is fresh', { skip }, async () => {
  await openWhen('where', { compare: ['Thailand'], home_airports: ['FRA'] });
  const [a, b] = (await frame().locator('.dests li:not(:has(input:checked)) .dname b').allTextContents()).slice(0, 2);
  let go; const gate = new Promise((r) => { go = r; });
  slow = (n, args) => (n === 'plan_new_trip' && !args.reset ? gate : null);
  await country(a).locator('label').click();
  await country(b).locator('label').click();
  await frame().locator('.stepnav button.primary').click();
  await frame().locator('.fs-go').click();
  await startOver();
  await frame().getByRole('dialog').getByRole('button', { name: 'Working…' }).waitFor();
  go();
  await heading('Where do you want to go?').waitFor();
  await wait(300);
  assert.deepEqual(saves().map((x) => (x.reset ? 'start over' : x.compare.length)), [2, 'start over'], 'the second tick and Next never left');
  assert.equal(scans().length, 0);
  const d = await draft();
  assert.deepEqual([d.step, d.compare], ['prompt', []]);
  assert.ok(await heading('Where do you want to go?').isVisible());
});

test('wishes still being saved when Start over is pressed are not sent to the assistant for the new draft', { skip }, async () => {
  await openWhen('when');
  let go; const gate = new Promise((r) => { go = r; });
  slow = (n, args) => (n === 'plan_new_trip' && !args.reset ? gate : null);
  const sent = () => page.evaluate(() => window.__messages.map((m) => m.content[0].text)), before = (await sent()).length;
  await frame().locator('.wish > summary').click();
  await frame().locator('#wish').fill('only Sulawesi');
  await frame().locator('#wish-go').click();
  await startOver();
  await frame().getByRole('dialog').getByRole('button', { name: 'Working…' }).waitFor();
  go();
  await heading('Where do you want to go?').waitFor();
  await wait(500);
  assert.deepEqual((await sent()).slice(before), []);
});

test('Start over counts as newer than a look on its way and than a change that failed; when it fails itself, the changes waiting are saved', { skip }, async () => {
  await openWhen('where', { compare: ['Thailand'] });
  const [a, b] = (await frame().locator('.dests li:not(:has(input:checked)) .dname b').allTextContents()).slice(0, 2);
  const looks = () => calls.filter(([n]) => n === 'look').length, n0 = looks();
  let late; const answer = new Promise((r) => { late = r; });
  slow = (n, args) => (n === 'look' ? (t) => answer.then(() => t) : n === 'plan_new_trip' && !args.reset ? false : null);
  await call('save_new_trip_draft', { adults: 3 });   // the assistant's change: the look finds something new
  await country(a).locator('label').click();   // not saved: the planner looks what the server has, and that answer is late
  await until('it says so', async () => (await error()) !== '');
  await until('the look is on its way', () => looks() > n0);
  await wait(200);
  await startOver();
  await heading('Where do you want to go?').waitFor();
  assert.equal(await error(), '', 'the message was about the old draft');
  // the next look would put it right again, so what counts is whether the old step was drawn at all
  await frame().locator('#app').evaluate((el) => { window.oldBack = false; new MutationObserver(() => { window.oldBack ||= !!document.querySelector('.dests'); }).observe(el, { childList: true, subtree: true }); });
  late();
  await wait(400);
  assert.equal(await frame().locator('#app').evaluate(() => window.oldBack), false, 'the old draft stays away');
  assert.ok(await heading('Where do you want to go?').isVisible());

  await openWhen('where', { compare: ['Thailand'] });
  let go; const gate = new Promise((r) => { go = r; });
  slow = (n, args) => (n !== 'plan_new_trip' ? null : args.reset ? false : gate);
  await country(a).locator('label').click();
  await country(b).locator('label').click();
  await startOver();
  go();
  await frame().getByRole('dialog').getByRole('button', { name: 'Start over' }).waitFor();   // back from Working…, with the error
  await frame().getByRole('dialog').getByRole('button', { name: 'Keep' }).click();
  await until('both ticks are saved', async () => (await draft()).compare.length === 3);
  assert.deepEqual(await ticked(), ['Thailand', a, b].sort());
});
