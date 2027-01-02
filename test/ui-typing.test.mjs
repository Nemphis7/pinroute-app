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
async function openHost(tool, args = {}, { phone = false, clock = false } = {}) {
  await page?.context().close();
  const [width, height] = phone ? [400, 1150] : [1280, 1100];
  const ctx = await browser.newContext({ viewport: { width, height }, ...(phone && { hasTouch: true, isMobile: true }) });
  page = await ctx.newPage();
  if (clock) await page.clock.install();                          // time runs as usual, and can be put forward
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
// The month or the day of a date, clicked: the browser's order for English (US) is month, day, year
const part = (id, which) => frame().locator(id).click({ position: { x: which === 'day' ? 40 : 14, y: 14 } });
// The assistant changes something, and the planner looks (it does by itself every few seconds)
async function assistant(change, tool = 'save_new_trip_draft') { await call(tool, change); await frame().locator('body').evaluate(() => { document.dispatchEvent(new Event('visibilitychange')); }); }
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
  await rows.nth(0).locator('label').click();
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
  const { from } = await draft();
  await part('#w-until', 'month');
  await page.keyboard.type(`0620${YEAR}`, { delay: 60 });
  await part('#w-from', 'month');
  await page.keyboard.type(`0503${YY}`, { delay: 60 });
  await page.keyboard.press('Tab'); await page.keyboard.press('Tab');
  await until('both dates are saved', async () => { const d = await draft(); return d.from === `${YEAR}-05-03` && d.until === `${YEAR}-06-20`; });
  assert.deepEqual(calls.filter(([, a]) => a.free_from || a.free_until).map(([, a]) => [a.free_from, a.free_until]),
    [[from, `${YEAR}-06-20`], [`${YEAR}-05-03`, `${YEAR}-06-20`]], 'no half-typed date was saved on the way, and the day not touched went along');
  const { trip } = await call('create_trip', { name: 'Portugal', start: START, adults: 2, stops: [{ place: 'Lisbon', nights: 3 }, { place: 'Porto', nights: 3 }] });
  await openHost('open_planner', { trip_id: trip.id });
  await frame().locator('#trip-menu').click(); await frame().getByRole('menuitem', { name: /Rename and details/ }).click();
  await part('#ed-start', 'month');
  await page.keyboard.type('0503', { delay: 60 });
  await assistant({ trip_id: trip.id, name: 'Portugal by train' }, 'update_trip');
  await until('the change is there', async () => (await frame().locator('#ed-start').count()) && calls.filter(([n]) => n === 'open_planner').length > 1);
  await page.waitForTimeout(300);
  await page.keyboard.type(YY, { delay: 60 });
  await press(frame().getByRole('button', { name: 'Save' }));
  await until('the trip starts then', async () => (await call('open_planner', { trip_id: trip.id })).trip.start === `${YEAR}-05-03`);
});

test('the day of a date clicked: the keys go there also when an answer or the assistant\'s change comes in between', { skip }, async () => {
  await openWhen();
  await assistant({ free_from: `${YEAR}-05-10`, free_until: `${YEAR}-06-20` });
  await until('the dates are shown', async () => await value('#w-from') === `${YEAR}-05-10`);
  slow = () => new Promise((r) => setTimeout(r, 300));
  await typeIn('#w-adults', '3');
  await part('#w-until', 'day');
  await until('the 3 is saved', async () => (await draft()).adults === 3);
  await page.waitForTimeout(500);
  await page.keyboard.type('10', { delay: 60 });
  await part('#w-from', 'day');
  await until('the last day is saved', async () => (await draft()).until === `${YEAR}-06-10`);
  await assistant({ adults: 4 }); await page.waitForTimeout(600);
  await page.keyboard.type('03', { delay: 60 });
  await frame().locator('#w-adults').click();
  await until('the first day is saved', async () => { const d = await draft(); return d.from === `${YEAR}-05-03` && d.until === `${YEAR}-06-10`; });
  await until('and the change is shown', async () => await value('#w-adults') === '4');
  calls.length = 0;
  await part('#w-from', 'month');
  await page.keyboard.type('07042', { delay: 60 });               // left in the middle of the year: neither 2002 nor half a date
  await frame().locator('#w-adults').click();
  await until('the date it had is back', async () => await value('#w-from') === `${YEAR}-05-03`);
  assert.ok(!calls.some(([, a]) => a.free_from), 'nothing was saved for it');
});

test('what a box can\'t read is said under it and not saved: an amount, ages, a number out of range; "4.000" is four thousand', { skip }, async () => {
  await openWhen();
  await typeIn('#w-min', ''); await page.keyboard.press('Delete'); await page.keyboard.press('Tab');
  await until('the number comes back', async () => await value('#w-min') === '9');
  await typeIn('#w-budget', '4.000'); await page.keyboard.press('Enter');
  await until('4.000 is saved as 4000', async () => (await draft()).budget === 4000);
  await typeIn('#w-budget', 'USD 5,500'); await page.keyboard.press('Enter');
  await until('with the currency typed', async () => { const d = await draft(); return d.budget === 5500 && d.budgetCurrency === 'USD'; });
  await until('and shown', async () => await value('#w-budget') === '5500');
  await typeIn('#w-budget', '5k'); await page.keyboard.press('Enter');
  assert.equal(await frame().locator('#w-budget-err').textContent(), 'This amount can\'t be read. Type it like 4000.');
  assert.equal(await value('#w-budget'), '5k', 'what was typed stays, to be put right');
  await typeIn('#w-kids', '6.9'); await page.keyboard.press('Enter');     // a phone's number pad may have only a point
  await until('two children', async () => (await draft()).children.join() === '6,9');
  await until('and shown', async () => await value('#w-kids') === '6, 9');
  await typeIn('#w-kids', '6, 19'); await page.keyboard.press('Enter');
  assert.match(await frame().locator('#w-kids-err').textContent(), /^Ages from 0 to 17/);
  assert.equal(await frame().locator('#w-kids-err').getAttribute('role'), 'alert', 'it is read out when it comes');
  await assistant({ max_nights: 14 });
  await until('the step is drawn again', async () => await value('#w-max') === '14');
  assert.deepEqual([await value('#w-kids'), await frame().locator('#w-kids').getAttribute('aria-describedby'), await frame().locator('.field-err').count()], ['6, 19', 'w-kids-err', 2], 'both lines are still there');
  assert.equal(await frame().locator('.field-err[role="alert"]').count(), 0, 'and are not read out again');
  await typeIn('#w-kids', '6, 1'); assert.equal(await frame().locator('#w-kids-err').count(), 0);
  await typeIn('#w-adults', '12'); await page.keyboard.press('Tab');
  await until('nine at most', async () => (await draft()).adults === 9 && await value('#w-adults') === '9');
  assert.equal(await frame().locator('#w-adults-err').textContent(), 'From 1 to 9.');
  const d = await draft();
  assert.deepEqual([d.budget, d.children, d.minNights], [5500, [6, 1], 9]);
  assert.ok(!calls.some(([, a]) => 'min_nights' in a), 'nothing was saved for the emptied box');
});

test('"$5,000" for a trip in euros, then one press on Next or on Where in the step bar: the step stays and says why, the next press goes on', { skip }, async () => {
  for (const [phone, way] of [[false, 'next'], [false, 'bar'], [true, 'next'], [true, 'bar']]) {
    await openWhen({ phone });
    const at = way === 'next' ? next() : frame().locator('.step', { hasText: 'Where' });
    const go = async () => (phone ? page.touchscreen.tap(...await middle(at)) : press(at));
    await typeIn('#w-budget', '$5,000');
    await go();
    assert.match(await frame().locator('#w-budget-err').textContent(), /^Which currency is "\$"\?/);
    await page.waitForTimeout(300);
    assert.deepEqual([(await draft()).step, await value('#w-budget')], ['when', '$5,000']);
    await go();
    await until('the next step opens', async () => (await draft()).step === 'where');
  }
});

test('one press on a button below the box: the line that comes under the box does not push the button away', { skip }, async () => {
  for (const phone of [false, true]) {
    await openWhen({ phone });
    const map = frame().getByRole('button', { name: 'Pick on a map' });
    await typeIn('#w-budget', '5k');
    await map.evaluate((el) => el.scrollIntoView({ block: 'center' })); await page.waitForTimeout(400);
    if (phone) await page.touchscreen.tap(...await middle(map)); else await press(map, 120);
    await frame().locator('#overlay [role="dialog"]').waitFor({ timeout: 5000 });
    assert.match(await frame().locator('#w-budget-err').textContent(), /can't be read/);
  }
});

test('"$5,000" and then New York as the airport: the amount is read again, in dollars, and its line goes', { skip }, async () => {
  await openWhen();
  await typeIn('#w-budget', '$5,000'); await page.keyboard.press('Tab');
  assert.match(await frame().locator('#w-budget-err').textContent(), /^Which currency/);
  await typeIn('#w-air', 'JFK');
  await frame().locator('#w-ac button').first().click();
  await until('5,000 dollars are saved', async () => { const d = await draft(); return d.budget === 5000 && d.budgetCurrency === 'USD'; });
  await until('and shown', async () => await value('#w-budget') === '5000' && !(await frame().locator('.field-err').count()));
});

test('a day that can\'t be taken: a line says why, the date it had is back, and one press on Next stops there', { skip }, async () => {
  await openWhen();
  await assistant({ free_from: `${YEAR}-05-10`, free_until: `${YEAR}-06-20` });
  await until('the dates are shown', async () => await value('#w-from') === `${YEAR}-05-10`);
  calls.length = 0;
  for (const [id, keys, why] of [['#w-from', `0609${String(YEAR - 2).slice(2)}`, /^That day is over\.$/], ['#w-from', `0609${YEAR - 2}`, /^That day is over\.$/],
    ['#w-until', `0230${YEAR}`, /^This date can't be read\.$/], ['#w-until', `0401${YEAR}`, /^The last day has to come after .*10 May.*\.$/]]) {
    const had = await value(id);
    await part(id, 'month'); await page.keyboard.type(keys, { delay: 60 });
    await press(next());
    assert.match(await frame().locator(`${id}-err`).textContent(), why, keys);
    await page.waitForTimeout(200);
    assert.deepEqual([await value(id), (await draft()).step], [had, 'when'], keys);
  }
  assert.ok(!calls.some(([, a]) => a.free_from || a.free_until), 'nothing was sent for them');
  await part('#w-until', 'month');                                // an emptied date only gets its day back, and the press goes on
  for (const key of ['Delete', 'ArrowRight', 'Delete', 'ArrowRight', 'Delete']) await page.keyboard.press(key);
  assert.equal(await value('#w-until'), '');
  await press(next());
  await until('the step is left', async () => (await draft()).step === 'where');
  assert.equal((await draft()).until, `${YEAR}-06-20`);
});

test('a box in use does not keep the planner from following: the chat gets the focus, or no key comes for a while', { skip }, async () => {
  await openWhen({ phone: true, clock: true });
  await page.evaluate(() => { const chat = document.createElement('input'); chat.id = 'chat'; chat.style.cssText = 'position:fixed;top:0;left:0;height:40px'; document.body.append(chat); });
  await typeIn('#w-kids', '6, 19');
  await page.touchscreen.tap(...await middle(page.locator('#chat')));
  await page.keyboard.type('we are ');
  await assistant({ adults: 4 });
  await until('the planner follows', async () => await value('#w-adults') === '4');
  await page.keyboard.type('four');
  assert.equal(await page.locator('#chat').inputValue(), 'we are four', 'the chat keeps the keys');
  await typeIn('#w-adults', '3');
  await assistant({ max_nights: 21 }); await page.waitForTimeout(500);
  assert.equal(await value('#w-max'), '12', 'the box stays while it is typed in');
  await page.clock.fastForward(21000);                            // the keyboard was put away: the focus stays in the box, no key comes
  await until('the planner follows', async () => await value('#w-max') === '21');
  await until('what was typed counts', async () => (await draft()).adults === 3);
});

test('what changes while a box is in use: the assistant\'s nights stay, a new theme leaves the focus, a button held with Space counts', { skip }, async () => {
  await openWhen();
  await typeIn('#w-min', '1');
  await assistant({ min_nights: 14, max_nights: 21 }); await page.waitForTimeout(400);
  await page.keyboard.type('5'); await page.keyboard.press('Tab');
  await until('15 nights at least, 21 at most', async () => { const d = await draft(); return d.minNights === 15 && d.maxNights === 21; });
  await until('and shown', async () => await value('#w-max') === '21');
  await frame().locator('#w-adults').click();
  await page.evaluate(() => window.__bridge.setHostContext({ theme: 'dark', displayMode: 'fullscreen', availableDisplayModes: ['inline', 'fullscreen'] }));
  await frame().locator('html[data-theme="dark"]').waitFor(); await page.waitForTimeout(200);
  await page.keyboard.type('3'); await page.keyboard.press('Enter');
  await until('the 3 arrives', async () => (await draft()).adults === 3);
  await frame().getByRole('button', { name: /^About two weeks/ }).focus();
  await page.keyboard.down('Space');
  await assistant({ adults: 5 }); await page.waitForTimeout(300);
  await page.keyboard.up('Space');
  await until('the press counts', async () => (await draft()).minNights === 13);
  await until('and the change is shown', async () => await value('#w-adults') === '5');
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
  await openWhen({ phone: true });
  await frame().locator('#w-air').click(); await page.keyboard.type('Ham', { delay: 30 });
  await frame().locator('#w-ac li').first().waitFor();
  await typeIn('#w-adults', '3'); await page.keyboard.press('Enter');
  await until('the 3 is saved', async () => (await draft()).adults === 3); await page.waitForTimeout(300);
  assert.equal(await frame().locator('#w-ac').isVisible(), false, 'the list is closed once its box is left: it would lie on Next');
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
  await frame().locator('.wish > summary').click(); await frame().locator('#wish').click(); await page.keyboard.type('only Sulawesi');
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
