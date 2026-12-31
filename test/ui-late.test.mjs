// The planner when answers come late: a look at the server that set off before a tap, answers in the wrong order, the answer
// about a trip that was left meanwhile, a chat opened again with an old plan in its card. An answer is held on its way back,
// after the server has given it, so nothing here waits on real time. Skipped where Playwright is missing.
import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { build } from 'esbuild';
import { startServer, connect, START } from './helpers.mjs';

let chromium = null;
try { ({ chromium } = createRequire(import.meta.url)('playwright')); } catch { /* optional */ }
const skip = !chromium && 'Playwright not installed';

let srv, client, browser, page, calls, held;
const tool = async (name, args = {}) => { const r = await client.callTool({ name, arguments: args }); assert.ok(!r.isError, r.content?.[0]?.text); return r; };
const trip = async (name, ...places) => (await tool('create_trip', { name, start: START, adults: 2, home_airport: 'FRA', stops: places.map((place) => ({ place, nights: 4 })) })).structuredContent.trip.id;
const nightsAt = async (id) => (await tool('open_planner', { trip_id: id })).structuredContent.stops[0].nights;
const frame = () => page.frameLocator('#planner');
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
beforeEach(() => { calls = []; held = []; });

// The next answer of a tool stays on its way until go(); answered: the server has given it
function hold(name) {
  const h = { name };
  h.gate = new Promise((z) => { h.go = z; });
  h.answered = new Promise((z) => { h.came = z; });
  held.push(h);
  return h;
}
// first: the answer the card is given, as a chat opened again hands over the one from when it was made
async function open(id, first = null) {
  await page?.context().close();
  page = await (await browser.newContext({ viewport: { width: 1280, height: 900 } })).newPage();
  page.on('pageerror', (e) => console.error('page error:', e.message));
  await page.clock.install();
  await page.route(srv.url, async (route) => {
    const { id: rpc, params: p } = JSON.parse(route.request().postData() || '{}');
    if (!p?.name) return route.continue().catch(() => {});
    calls.push(p.name);
    if (first && p.name === 'open_planner') { const result = first; first = null; return route.fulfill({ contentType: 'application/json', body: JSON.stringify({ jsonrpc: '2.0', id: rpc, result }) }).catch(() => {}); }
    const h = held.find((x) => x.name === p.name);
    if (!h) return route.continue().catch(() => {});
    held.splice(held.indexOf(h), 1);
    const response = await route.fetch();
    h.came(); await h.gate;
    return route.fulfill({ response }).catch(() => {});
  });
  await page.goto(`${srv.base}/__host`);
  await page.evaluate(([u, a]) => window.startHost(u, a, 'light', { inline: [760, 400], full: [1280, 900] }), [srv.url, { trip_id: id }]);
  await frame().locator('#app[data-screen]').waitFor();
  await frame().getByRole('button', { name: 'Open planner' }).click();
  await frame().locator('#app[data-layout="app"]').waitFor();
}
const settled = () => page.waitForTimeout(250);
const nextLook = () => page.clock.runFor(15000);
const nights = () => frame().locator('.stepper .val').innerText();
const more = () => frame().getByRole('button', { name: 'One night more' }).click();
// Everything a place on the screen says from now on, in order: a step back that the next look mends would go unseen otherwise
const watch = async (sel) => {
  await frame().locator('#app').evaluate((app, q) => {
    const said = window.__said = [], note = () => { const t = document.querySelector(q)?.textContent; if (t && t !== said.at(-1)) said.push(t); };
    note(); new MutationObserver(note).observe(app, { childList: true, subtree: true, characterData: true });
  }, sel);
  return () => frame().locator('#app').evaluate(() => window.__said);
};
const until = async (what, ok, tries = 100) => { for (let i = 0; i < tries; i++) { if (await ok()) return; await page.waitForTimeout(50); } assert.fail(what); };
const openOther = async (name) => {
  await frame().locator('#trips-tab').click();
  await frame().locator('#trips-menu [role=menuitem]', { hasText: name }).click();
  await frame().locator('#name', { hasText: name }).waitFor();
};

test('a look at the server that set off before a tap does not undo the tap', { skip }, async () => {
  const id = await trip('Portugal', 'Lisbon', 'Porto');
  await tool('save_local_picks', { place: 'Lisbon', picks: [1, 2, 3].map((n) => ({ name: `Sight number ${n}`, kind: 'activity', why: 'worth it', source_url: 'https://example.org/a' })) });
  await open(id); await settled();
  await frame().locator('#row-stop-0').click();
  const top = () => frame().locator('.pickdeck .dcard.front .dname').innerText();
  assert.equal(await top(), 'Sight number 1');
  const look = hold('open_planner'), kept = hold('plan_local_picks');
  await nextLook(); await look.answered;
  await frame().getByRole('button', { name: 'Keep Sight number 1' }).click(); await kept.answered;
  await until('the next card is up', async () => (await top()) === 'Sight number 2');
  look.go(); await settled();
  assert.equal(await top(), 'Sight number 2', 'the look knew nothing of the tap');
  kept.go(); await settled();
  assert.equal(await top(), 'Sight number 2');
  // The nights show with the answer to the tap: a look from before it comes after that
  const late = hold('open_planner'), said = await watch('.stepper .val'), four = await nights();
  await nextLook(); await late.answered;
  await more(); await until('one night more', async () => /5/.test(await nights()));
  late.go(); await settled();
  assert.deepEqual(await said(), [four, await nights()], 'four nights, then five, and never four again');
  assert.match(await nights(), /5/);
});

test('of two taps answered in the wrong order the later one stays, and the planner looks once more', { skip }, async () => {
  await open(await trip('Portugal', 'Lisbon', 'Porto')); await settled();
  await frame().locator('#row-stop-0').click();
  const wish = hold('set_hotel_prefs');
  await frame().getByRole('button', { name: 'Pool' }).first().click();
  await page.clock.runFor(500); await wish.answered;
  const said = await watch('.stepper .val'), four = await nights();
  await more(); await until('one night more', async () => /5/.test(await nights()));
  const looks = () => calls.filter((n) => n === 'open_planner').length, before = looks();
  wish.go(); await settled();
  assert.match(await nights(), /5/);
  assert.deepEqual(await said(), [four, await nights()], 'the answer from before the night was added is not shown');
  assert.equal(looks(), before + 1);
  assert.equal(await frame().getByRole('button', { name: 'Pool' }).first().getAttribute('aria-pressed'), 'true');
});

test('an answer about the trip that was left stays away from the one on the screen', { skip }, async () => {
  const a = await trip('Portugal in spring', 'Lisbon', 'Porto'), b = await trip('Japan with friends', 'Tokyo', 'Kyoto');
  await open(a); await settled();
  const look = hold('open_planner');
  await nextLook(); await look.answered;
  await openOther('Japan with friends');
  look.go(); await settled();
  await more(); await until('one night more in Tokyo', async () => (await nightsAt(b)) === 5);
  assert.equal(await nightsAt(a), 4, 'Lisbon keeps its nights');
  await openOther('Portugal in spring');
  const saved = hold('set_nights');
  await more(); await saved.answered;
  await openOther('Japan with friends');
  saved.go(); await settled();
  assert.match(await frame().locator('#name').innerText(), /Japan with friends/);
});

test('a chat opened again shows the plan as it is now, and a tap on the old one does not write it back', { skip }, async () => {
  const id = await trip('Portugal', 'Lisbon', 'Porto'), old = await tool('open_planner', { trip_id: id });
  await tool('set_nights', { trip_id: id, stop: 0, nights: 7 });
  await open(id, old);
  await until('the plan as it is now, without waiting for the next look', async () => /7 nights/.test(await frame().locator('#row-stop-0').innerText()));
  // Tapped before the first look is answered
  const look = hold('open_planner');
  await open(id, old); await look.answered;
  await frame().locator('#row-stop-0').click();
  assert.match(await nights(), /4/);
  await more(); await settled();
  look.go();
  await until('the plan as it is now', async () => /7/.test(await nights()));
  assert.match(await frame().locator('#error').innerText(), /has changed since the card was made/);
  assert.equal(await nightsAt(id), 7);
  await more(); await until('the next tap counts', async () => (await nightsAt(id)) === 8);
});

test('a tap on a fresh card before its first look is answered counts', { skip }, async () => {
  const id = await trip('Portugal', 'Lisbon', 'Porto'), look = hold('open_planner');
  await open(id, await tool('open_planner', { trip_id: id })); await look.answered;
  await frame().locator('#row-stop-0').click();
  await more(); look.go();
  await until('one night more', async () => /5/.test(await nights()));
  assert.equal(await nightsAt(id), 5);
});
