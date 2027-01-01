// The cards at a stop ("Pick what you like") on a slow line: every swipe counts, in its order, also while the card before it is
// still being saved or flying out, and no card hangs or comes back. An answer is held on its way back, after the server has
// given it, so nothing here waits on real time. Skipped where Playwright is missing.
import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { build } from 'esbuild';
import { startServer, connect, START, THAILAND_TRIP } from './helpers.mjs';
import { fakeAmadeus } from './fake-amadeus.mjs';

let chromium = null;
try { ({ chromium } = createRequire(import.meta.url)('playwright')); } catch { /* optional */ }
const skip = !chromium && 'Playwright not installed';

let am, srv, client, browser, page, cdp, sent, held;
const tool = async (name, args = {}) => { const r = await client.callTool({ name, arguments: args }); assert.ok(!r.isError, r.content?.[0]?.text); return r.structuredContent; };
const frame = () => page.frameLocator('#planner');
const front = () => frame().locator('.pickdeck .dcard.front');
const name = () => front().locator('.dname').innerText();
const toGo = () => frame().locator('.pickdeck .block-head .small').innerText();
const settled = () => page.waitForTimeout(250);
const until = async (what, ok) => { for (let i = 0; i < 100; i++) { if (await ok()) return; await page.waitForTimeout(30); } assert.fail(what); };
const onServer = async (place) => Object.fromEntries((await tool('get_local_picks', { place })).picks.map((p) => [p.name, p.status || null]));

before(async () => {
  if (!chromium) return;
  am = await fakeAmadeus();
  const hostJs = (await build({ entryPoints: [new URL('./host/host.js', import.meta.url).pathname], bundle: true, format: 'iife', platform: 'browser', write: false })).outputFiles[0].text;
  srv = await startServer((app) => {
    app.get('/__host', (req, res) => res.type('html').send('<!doctype html><meta charset="utf-8"><body style="margin:0"><script src="/__host.js"></script>'));
    app.get('/__host.js', (req, res) => res.type('js').send(hostJs));
  }, { AMADEUS_ENABLED: 'on', AMADEUS_API_KEY: 'am-test', AMADEUS_GATEWAY_URL: am.url });
  client = await connect(srv.url);
  browser = await chromium.launch();
});
after(async () => { await browser?.close(); await client?.close(); srv?.server.close(); am?.close(); });
beforeEach(() => { sent = []; held = []; });

// The answer to the next save stays on its way until go(); answered: the server has given it. fails: it never gets there
function hold({ fails = false } = {}) {
  const h = { fails };
  h.gate = new Promise((z) => { h.go = z; });
  h.answered = new Promise((z) => { h.came = z; });
  held.push(h);
  return h;
}
async function open(args, stop, { width = 1280, height = 900, touch = false } = {}) {
  await page?.context().close();
  const context = await browser.newContext({ viewport: { width, height }, hasTouch: touch });
  page = await context.newPage();
  cdp = touch ? await context.newCDPSession(page) : null;
  page.on('pageerror', (e) => console.error('page error:', e.message));
  await page.clock.install();
  const id = (await tool('create_trip', args)).trip.id;
  await page.route(srv.url, async (route) => {
    const { params: p } = JSON.parse(route.request().postData() || '{}');
    if (!/^(plan|save)_local_picks$/.test(p?.name)) return route.continue().catch(() => {});
    sent.push(...(p.arguments.choices || p.arguments.picks).map((c) => [c.name, c.status]));
    const h = held.shift();
    if (!h) return route.continue().catch(() => {});
    const response = h.fails ? null : await route.fetch();
    h.came(); await h.gate;
    return (response ? route.fulfill({ response }) : route.abort()).catch(() => {});
  });
  await page.goto(`${srv.base}/__host`);
  await page.evaluate(([u, a, s]) => window.startHost(u, a, 'light', { inline: [Math.min(760, s[0]), 400], full: s }), [srv.url, { trip_id: id }, [width, height]]);
  await frame().getByRole('button', { name: 'Open planner' }).click();
  await frame().locator('#app[data-layout="app"]').waitFor();
  await frame().locator('.row.stop', { hasText: stop }).click();
}
// Five sights in a town of their own, and its deck on the screen
const sights = async (place, opts) => {
  await tool('save_local_picks', { place, picks: [1, 2, 3, 4, 5].map((n) => ({ name: `Sight ${n}`, kind: 'activity', why: 'Worth it', source_url: 'https://example.org/a' })) });
  await open({ name: place, start: START, adults: 2, home_airport: 'FRA', stops: [{ place, nights: 5 }] }, place, opts);
  await front().scrollIntoViewIfNeeded();
  await until('the first card', async () => (await name()) === 'Sight 1');
};
const at = (type, x, y) => (cdp ? cdp.send('Input.dispatchTouchEvent', { type: { down: 'touchStart', move: 'touchMove', up: 'touchEnd' }[type], touchPoints: type === 'up' ? [] : [{ x, y }] })
  : type === 'move' ? page.mouse.move(x, y) : page.mouse[type]());
async function grab() {
  let b = null;
  await until('a card to take', async () => !!(b = await front().boundingBox()));        // none while it is being drawn again
  const x = b.x + b.width / 2, y = b.y + b.height * 0.3;
  if (!cdp) await page.mouse.move(x, y);
  await at('down', x, y);
  return { x, y };
}
async function swipe(way) {
  const { x, y } = await grab();
  for (let i = 1; i <= 6; i++) await at('move', x + way * i * 25, y);
  await at('up');
}
// Every name on the front card from now on, in order: a card that comes back for a moment would go unseen otherwise
const watch = async () => {
  await frame().locator('#app').evaluate((app) => {
    const said = window.__said = [], note = () => { const t = document.querySelector('.pickdeck .dcard.front .dname')?.textContent; if (t && t !== said.at(-1)) said.push(t); };
    note(); new MutationObserver(note).observe(app, { childList: true, subtree: true });
  });
  return () => frame().locator('#app').evaluate(() => window.__said);
};

for (const [how, place, opts] of [['the mouse', 'Lisbon', {}], ['a finger on a phone', 'Porto', { width: 390, height: 844, touch: true }]]) {
  test(`swipes with ${how} count while the last one is being saved and flying out, in their order, and no card comes back`, { skip, timeout: 30000 }, async () => {
    await sights(place, opts);
    const first = hold(), seen = await watch();
    await swipe(1);
    await first.answered;
    await swipe(-1); await swipe(1);
    assert.equal(await name(), 'Sight 4', 'each swipe took the card that was in front');
    assert.match(await toGo(), /^2 to go/);
    await until('all three on their way', () => sent.length === 3);
    assert.deepEqual(sent, [['Sight 1', 'keep'], ['Sight 2', 'skip'], ['Sight 3', 'keep']]);
    first.go();                                                  // an answer that knows of the first card only
    await settled();
    assert.deepEqual(await seen(), ['Sight 1', 'Sight 2', 'Sight 3', 'Sight 4']);
    assert.deepEqual(await onServer(place), { 'Sight 1': 'keep', 'Sight 2': 'skip', 'Sight 3': 'keep', 'Sight 4': null, 'Sight 5': null });
    assert.equal(await frame().locator('.pickdeck .dcard').count(), 2, 'the cards that flew out are gone');
    assert.equal(await front().evaluate((el) => getComputedStyle(el).transform), 'none', 'and the next one lies flat');
    await swipe(1); await swipe(-1);
    await frame().locator('.sorted', { hasText: 'All sorted: 3 kept' }).waitFor();
    await until('and the last two', async () => (await onServer(place))['Sight 5'] === 'skip');
  });
}

test('a card held for longer than a second stays under the finger when an answer comes, and its swipe counts', { skip, timeout: 30000 }, async () => {
  await sights('Faro');
  const first = hold();
  await swipe(1);
  await first.answered;
  const { x, y } = await grab();
  for (let i = 1; i <= 4; i++) await at('move', x + i * 15, y);
  await front().evaluate((el) => { el.dataset.mine = '1'; });
  first.go();
  await settled();
  await page.clock.runFor(3000);
  await at('move', x + 80, y);
  assert.equal(await front().getAttribute('data-mine'), '1', 'still the card that was grabbed');
  assert.equal(await front().evaluate((el) => Math.round(new DOMMatrix(getComputedStyle(el).transform).e)), 70, 'it follows the finger 1:1, from where it began to follow');
  await at('move', x + 130, y);
  await at('up');
  await until('the next card', async () => (await name()) === 'Sight 3');
  await until('both on the server', async () => { const s = await onServer('Faro'); return s['Sight 1'] === 'keep' && s['Sight 2'] === 'keep'; });
});

test('Undo while the card is still being saved: it is back at once, stays, and the server hears of it after the first', { skip, timeout: 30000 }, async () => {
  await sights('Lagos');
  const first = hold(), seen = await watch();
  await swipe(1);
  await first.answered;
  await frame().getByRole('button', { name: 'Undo: Sight 1' }).click();
  assert.equal(await name(), 'Sight 1');
  assert.deepEqual(sent, [['Sight 1', 'keep']], 'the undo waits for the save it undoes');
  first.go();
  await until('then it goes out', () => sent.length === 2);
  await settled();
  assert.deepEqual(await seen(), ['Sight 1', 'Sight 2', 'Sight 1']);
  assert.equal((await onServer('Lagos'))['Sight 1'], null);
});

test('a save that fails brings back its own card, with a word, and no other', { skip, timeout: 30000 }, async () => {
  await sights('Sintra');
  const first = hold({ fails: true });
  await swipe(1); await swipe(-1);
  await until('the second is saved', async () => (await onServer('Sintra'))['Sight 2'] === 'skip');
  assert.equal(await name(), 'Sight 3');
  first.go();
  await until('the first is back', async () => (await name()) === 'Sight 1');
  assert.match(await toGo(), /^4 to go/);
  assert.ok((await frame().locator('#error').innerText()).trim(), 'it says that something went wrong');
  await swipe(1);
  await until('swiped again, it is kept', async () => (await onServer('Sintra'))['Sight 1'] === 'keep');
  assert.equal(await name(), 'Sight 3');
});

test('a save that fails while its card is still in the air brings the card back to the front, ready to swipe; Undo in the air does too', { skip, timeout: 30000 }, async () => {
  await sights('Tavira');
  hold({ fails: true }).go();
  await swipe(1);
  await until('it says that something went wrong', async () => (await frame().locator('#error').innerText()).trim());
  await page.waitForTimeout(900);                               // longer than a card is in the air
  assert.equal(await name(), 'Sight 1');
  assert.equal(await frame().locator('.pickdeck .dcard').count(), 3, 'the card in the air is gone');
  await swipe(1);
  await frame().getByRole('button', { name: 'Undo: Sight 1' }).click();
  await page.waitForTimeout(900);
  assert.equal(await name(), 'Sight 1');
  await swipe(1);
  await until('swiped again, it is kept', async () => (await onServer('Tavira'))['Sight 1'] === 'keep');
  assert.equal(await name(), 'Sight 2');
});

test('Keep and its Undo both fail: the card is undecided again, as on the server', { skip, timeout: 30000 }, async () => {
  await sights('Nazare');
  const keep = hold({ fails: true }), undo = hold({ fails: true });
  await swipe(1);
  await frame().getByRole('button', { name: 'Undo: Sight 1' }).click();
  keep.go(); await undo.answered; undo.go();
  await until('it says so', async () => (await frame().locator('#error').innerText()).trim());
  await page.waitForTimeout(900);
  assert.equal(await name(), 'Sight 1');
  assert.match(await toGo(), /^5 to go/);
});

test('the arrow keys go on from card to card, and a key held down decides one', { skip, timeout: 30000 }, async () => {
  await sights('Evora');
  hold();                                                        // the first save never comes back
  await front().focus();
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowLeft');
  assert.equal(await name(), 'Sight 3');
  await page.keyboard.down('ArrowRight'); await page.keyboard.down('ArrowRight'); await page.keyboard.down('ArrowRight'); await page.keyboard.up('ArrowRight');
  await until('three on their way', () => sent.length === 3);
  await settled();
  assert.deepEqual(sent, [['Sight 1', 'keep'], ['Sight 2', 'skip'], ['Sight 3', 'keep']]);
  assert.equal(await name(), 'Sight 4');
});

test('a tour kept leaves the cards at once and is in the plan while it is being saved', { skip, timeout: 30000 }, async () => {
  await open(THAILAND_TRIP, 'Koh Lanta');
  await frame().getByRole('button', { name: 'Find tours in Koh Lanta' }).click();
  await front().scrollIntoViewIfNeeded();
  const tour = await name(), first = hold(), seen = await watch();
  await swipe(1);
  await first.answered;
  await until('the next tour', async () => (await name()) !== tour);
  const next = await name();
  await frame().locator('.plan .plan-item', { hasText: tour }).waitFor();
  first.go();
  await settled();
  assert.deepEqual(await seen(), [tour, next]);
  assert.equal(await frame().locator('.plan .plan-item', { hasText: tour }).count(), 1);
});

test('the photo stays on a card that is kept or skipped while it flies off', { skip, timeout: 30000 }, async () => {
  await sights('Ljubljana');
  for (const [n, name] of [[1, 'Keep'], [2, 'Skip']]) {
    await frame().locator('.pickdeck').getByRole('button', { name: `${name} Sight ${n}` }).waitFor();
    const [before, flying] = await frame().locator('.pickdeck').evaluate((deck, label) => {
      const before = deck.querySelector('.dcard.front .poster').offsetWidth;
      deck.querySelector(`button[aria-label="${label}"]`).click();
      return [before, document.querySelector('.dcard.fly .poster').offsetWidth];
    }, `${name} Sight ${n}`);
    assert.ok(before > 200 && flying === before, `${name}: ${before} to ${flying} px`);
  }
});
