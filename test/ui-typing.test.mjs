// Typing and pressing the way people do, with a real keyboard, mouse and finger: what is typed counts whole, and a press
// counts even when an answer redraws the screen in the middle of it (ui/hold.js). Playwright's fill() and click() are too
// quick to show any of this. Skipped where Playwright is missing.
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
const messages = () => page.evaluate(() => window.__messages.map((m) => m.content[0].text));
const YEAR = new Date().getFullYear() + 1, YY = String(YEAR).slice(2);

// The planner on a page of its own. calls: the tool calls it makes, as [name, args]; slow(name, args, n) holds one of them
// back (a promise) or fails it (false), n being the how-manieth call of that tool it is
async function openHost(tool, args = {}, { phone = false } = {}) {
  await page?.context().close();
  const [width, height] = phone ? [400, 1150] : [1280, 1100];
  const ctx = await browser.newContext({ viewport: { width, height }, ...(phone && { hasTouch: true, isMobile: true }) });
  page = await ctx.newPage();
  page.on('pageerror', (e) => console.error('page error:', e.message));
  calls = []; slow = null;
  await page.route(srv.url, async (route) => {
    const p = JSON.parse(route.request().postData() || '{}').params;
    if (!p?.name) return route.continue();
    calls.push([p.name, p.arguments || {}]);
    const held = await slow?.(p.name, p.arguments || {}, calls.filter(([n]) => n === p.name).length);
    return (held === false ? route.fulfill({ status: 503, body: 'busy' }) : route.continue()).catch(() => {});
  });
  await page.goto(`${srv.base}/__host`);
  await page.evaluate(([u, a, o]) => window.startHost(u, a, 'light', o), [srv.url, args, { inline: [Math.min(width, 760), 700], full: [width, height], tool, ...(phone && { context: { platform: 'mobile', deviceCapabilities: { touch: true } } }) }]);
  await frame().locator('#app[data-screen]').waitFor();
  await frame().getByRole('button', { name: /^Open (planner|Got a Plan)$/ }).click();
  await frame().locator('#app[data-layout="app"]').waitFor();
}
// The new trip on its "When" step, from an empty draft
async function openWhen(opts) {
  await call('save_new_trip_draft', { reset: true, way: 'when' });
  await call('save_new_trip_draft', { step: 'when', min_nights: 9, max_nights: 12 });
  await openHost('plan_new_trip', {}, opts);
  await frame().locator('#w-max').waitFor();
}
const middle = async (at) => { await at.scrollIntoViewIfNeeded(); const r = await at.boundingBox(); return [r.x + r.width / 2, r.y + r.height / 2]; };
async function press(at, ms = 200) { await page.mouse.move(...await middle(at)); await page.mouse.down(); await page.waitForTimeout(ms); await page.mouse.up(); }
async function typeIn(id, text) { await frame().locator(id).click(); await page.keyboard.press('ControlOrMeta+a'); await page.keyboard.type(text, { delay: 40 }); }
const value = (id) => frame().locator(id).inputValue();
const until = async (what, ok) => { for (let i = 0; i < 100; i++) { if (await ok()) return; await page.waitForTimeout(50); } assert.fail(what); };
const next = () => frame().getByRole('button', { name: 'Next: where is good then' });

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

const BOXES = [['#w-max', '14', (d) => d.maxNights === 14], ['#w-adults', '3', (d) => d.adults === 3], ['#w-kids', '6, 9', (d) => d.children.join() === '6,9'], ['#w-budget', '4000', (d) => d.budget === 4000]];
for (const phone of [false, true]) {
  test(`something typed, then one ${phone ? 'tap' : 'click'} on Next: it is saved and the next step opens`, { skip }, async () => {
    for (const [id, text, saved] of BOXES) {
      await openWhen({ phone });
      await typeIn(id, text);
      if (phone) await page.touchscreen.tap(...await middle(next())); else await press(next());
      await until(`${id}: the first press on Next did nothing`, async () => (await draft()).step === 'where');
      assert.ok(saved(await draft()), `${id}: ${text} is saved`);
    }
  });
}

test('typing on from box to box while the answers are still on their way: every value is kept as typed', { skip }, async () => {
  await openWhen();
  slow = () => new Promise((r) => setTimeout(r, 400));
  await frame().locator('#w-min').click({ clickCount: 3 });
  for (const text of ['14', '21', '2', '12, 15', '4500']) { await page.keyboard.type(text, { delay: 120 }); await page.keyboard.press('Tab'); }
  await until('all of it is saved', async () => (await draft()).budget === 4500);
  const d = await draft();
  assert.deepEqual([d.minNights, d.maxNights, d.adults, d.children, d.budget], [14, 21, 2, [12, 15], 4500]);
  await until('and shown', async () => (await Promise.all(['#w-min', '#w-max', '#w-adults', '#w-kids', '#w-budget'].map(value))).join('|') === '14|21|2|12, 15|4500');
});

test('an answer that comes in the middle of a press waits for its end: the press counts', { skip }, async () => {
  await call('save_new_trip_draft', { reset: true, way: 'when', free_from: START, free_until: addDays(START, 20) });
  await call('save_new_trip_draft', { step: 'where', compare: [] });
  await openHost('plan_new_trip');
  const rows = frame().locator('.dests li');
  await rows.nth(1).waitFor();
  let answer; slow = (n, a) => (a.compare?.length === 1 ? new Promise((r) => { answer = r; }) : null);
  await rows.nth(0).locator('.dname').click();
  await until('the first tick is on its way', () => !!answer);
  await page.mouse.move(...await middle(rows.nth(1).locator('.dname')));
  await page.mouse.down();
  answer();                                                       // the redraw it brings would take the row away under the press
  await page.waitForTimeout(400);
  await page.mouse.up();
  await until('both are ticked', async () => (await draft()).compare.length === 2);
});

test('a date typed is saved once, whole, and "27" as the year is 2027, here and in the trip\'s details', { skip }, async () => {
  await openWhen();
  await frame().locator('#w-until').click({ position: { x: 14, y: 14 } });
  await page.keyboard.type(`0620${YEAR}`, { delay: 60 });          // month, day, year: the browser's own order for English (US)
  await frame().locator('#w-from').click({ position: { x: 14, y: 14 } });
  await page.keyboard.type(`0503${YY}`, { delay: 60 });
  await page.keyboard.press('Tab'); await page.keyboard.press('Tab');
  await until('both dates are saved', async () => { const d = await draft(); return d.from === `${YEAR}-05-03` && d.until === `${YEAR}-06-20`; });
  assert.deepEqual(calls.filter(([, a]) => a.free_from || a.free_until).map(([, a]) => a.free_from || a.free_until), [`${YEAR}-06-20`, `${YEAR}-05-03`], 'no half-typed date was saved on the way');
  const { trip } = await call('create_trip', { name: 'Portugal', start: START, adults: 2, stops: [{ place: 'Lisbon', nights: 3 }, { place: 'Porto', nights: 3 }] });
  await openHost('open_planner', { trip_id: trip.id });
  await frame().locator('#trip-menu').click(); await frame().getByRole('menuitem', { name: /Rename and details/ }).click();
  await frame().locator('#ed-start').click({ position: { x: 14, y: 14 } });
  await page.keyboard.type(`0503${YY}`, { delay: 60 });
  await press(frame().getByRole('button', { name: 'Save' }));
  await until('the trip starts then', async () => (await call('open_planner', { trip_id: trip.id })).trip.start === `${YEAR}-05-03`);
});

test('what a box can\'t read leaves what was there: an emptied number, an amount, ages; "4.000" is four thousand', { skip }, async () => {
  await openWhen();
  await typeIn('#w-min', ''); await page.keyboard.press('Delete'); await page.keyboard.press('Tab');
  await until('the number comes back', async () => await value('#w-min') === '9');
  await typeIn('#w-budget', '4.000'); await page.keyboard.press('Enter');
  await until('4.000 is saved as 4000', async () => (await draft()).budget === 4000);
  await typeIn('#w-budget', 'USD 5,500'); await page.keyboard.press('Enter');
  await until('with the currency typed', async () => { const d = await draft(); return d.budget === 5500 && d.budgetCurrency === 'USD'; });
  await until('and shown', async () => await value('#w-budget') === '5500');
  await typeIn('#w-budget', '5k'); await page.keyboard.press('Enter');
  assert.equal(await value('#w-budget'), '5500');
  assert.match(await frame().locator('#w-budget').evaluate((e) => e.validationMessage), /An amount like 4000/);
  await typeIn('#w-kids', '6.9'); await page.keyboard.press('Enter');     // a phone's number pad may have only a point
  await until('two children', async () => (await draft()).children.join() === '6,9');
  await until('and shown', async () => await value('#w-kids') === '6, 9');
  await typeIn('#w-kids', '6, 19'); await page.keyboard.press('Enter');
  assert.equal(await value('#w-kids'), '6, 9');
  assert.equal((await draft()).minNights, 9);
  assert.ok(!calls.some(([, a]) => 'min_nights' in a), 'nothing was saved for the emptied box');
});

test('the airports found belong to what is typed now, and stay when the step is drawn again', { skip }, async () => {
  await openWhen();
  let late; slow = (n, a) => (a.query === 'Ha' ? new Promise((r) => { late = r; }) : null);
  await frame().locator('#w-air').click();
  await page.keyboard.type('Ha');
  await until('the first look is on its way', () => !!late);
  await page.keyboard.type('mburg', { delay: 30 });
  const first = frame().locator('#w-ac li').first();
  await first.locator('.code', { hasText: 'HAM' }).waitFor();
  late(); await page.waitForTimeout(300);
  assert.match(await first.textContent(), /^HAM/, 'the answer for "Ha" came later and changes nothing');
  await call('save_new_trip_draft', { adults: 4 });                // the assistant changes the draft, and the planner follows
  await frame().locator('body').evaluate(() => { document.querySelector('#w-air').dataset.was = '1'; document.dispatchEvent(new Event('visibilitychange')); });
  await until('the step is drawn again', async () => await value('#w-adults') === '4');
  assert.equal(await frame().locator('#w-air').getAttribute('data-was'), null);
  assert.match(await first.textContent(), /^HAM/);
  await page.keyboard.press('Enter');
  await until('Hamburg is added', async () => (await draft()).homes.join() === 'HAM');
});

test('letters a keyboard composes (accents, Korean, Japanese) come out once, and the Enter that ends them sends nothing', { skip }, async () => {
  const { trip } = await call('create_trip', { name: 'Portugal', start: START, adults: 2, stops: [{ place: 'Lisbon', nights: 3 }, { place: 'Porto', nights: 3 }] });
  await openHost('open_planner', { trip_id: trip.id });
  await frame().locator('#build-open').click();
  let keys = await page.context().newCDPSession(page);
  const compose = async (...parts) => { for (const t of parts) { await keys.send('Input.imeSetComposition', { text: t, selectionStart: t.length, selectionEnd: t.length }); await page.waitForTimeout(60); } };
  for (const parts of [['´', 'É'], ['ㄷ', '도', '돜', '도쿄'], ['C', 'Co', 'Coi', 'Coim']]) {
    await frame().locator('#bl-q').click();
    await compose(...parts); await keys.send('Input.insertText', { text: parts.at(-1) });
    await page.waitForTimeout(400);                               // the look for places by that name is in
    assert.equal(await value('#bl-q'), parts.at(-1));
    await page.keyboard.press('ControlOrMeta+a'); await page.keyboard.press('Delete');
  }
  await call('save_new_trip_draft', { reset: true });
  await openHost('open_planner');
  keys = await page.context().newCDPSession(page);
  await frame().locator('#start-words').click();
  await compose('にほんへ');
  await keys.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 229 });
  await page.waitForTimeout(300);
  assert.equal(await frame().locator('#app').getAttribute('data-screen'), 'home');
  assert.deepEqual(await messages(), []);
});

test('one message for two quick taps, and the first words stay in their box until the server has them', { skip }, async () => {
  const twice = async (at) => { const [x, y] = await middle(at); await page.mouse.click(x, y); await page.waitForTimeout(100); await page.mouse.click(x, y); };
  await openWhen();
  slow = () => new Promise((r) => setTimeout(r, 200));
  await frame().locator('#wish').click(); await page.keyboard.type('only Sulawesi');
  await twice(frame().locator('#wish-go'));
  await until('the wish is sent', async () => (await messages()).length > 0); await page.waitForTimeout(500);
  assert.equal((await messages()).length, 1);
  await call('save_new_trip_draft', { step: 'where', compare: ['Thailand'] });
  await openHost('plan_new_trip');
  await twice(frame().getByRole('button', { name: 'Ask your assistant about these' }));
  await until('the question is sent', async () => (await messages()).length > 0); await page.waitForTimeout(300);
  assert.equal((await messages()).length, 1);
  await call('save_new_trip_draft', { reset: true });
  await openHost('open_planner');
  const words = 'Two weeks in Japan in April with my parents';
  slow = (n, a) => (a.wishes ? false : null);
  await frame().locator('#start-words').click(); await page.keyboard.type(words);
  await press(frame().locator('#start-go'));
  await frame().locator('#error:not([hidden])').waitFor();
  assert.equal(await value('#start-words'), words);
  slow = null;
  await press(frame().locator('#start-go'));
  await until('the trip is under way', async () => (await draft()).country === findDest('Japan').id);
});
