// How often a planner asks the server while nobody touches it. Every card of a chat used to ask twice every 15 s for good:
// also far up the chat where nobody sees it, and also while the server was failing. The page's clock is Playwright's, so ten
// minutes pass in seconds. Skipped where Playwright is missing.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { build } from 'esbuild';
import { startServer, connect, START } from './helpers.mjs';

let chromium = null;
try { ({ chromium } = createRequire(import.meta.url)('playwright')); } catch { /* optional */ }
const skip = !chromium && 'Playwright not installed';

let srv, client, browser, page, calls, answer;
const call = async (name, args = {}) => { const r = await client.callTool({ name, arguments: args }); assert.ok(!r.isError, r.content?.[0]?.text); return r.structuredContent; };
const trip = async (name, ...places) => (await call('create_trip', { name, start: START, adults: 2, home_airport: 'FRA', stops: places.map((place) => ({ place, nights: 3 })) })).trip.id;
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

// A card in the chat, or the whole planner. answer(name) may hold a call back (a promise) or let it fail (false).
async function open(tool, args, full = false) {
  await page?.context().close();
  calls = []; answer = null;
  page = await (await browser.newContext({ viewport: { width: 1280, height: 900 } })).newPage();
  page.on('pageerror', (e) => console.error('page error:', e.message));
  await page.clock.install();
  await page.route(srv.url, async (route) => {
    const p = JSON.parse(route.request().postData() || '{}').params;
    if (p?.name) { calls.push(p.name); if (await answer?.(p.name) === false) return route.fulfill({ status: 503, body: 'busy' }).catch(() => {}); }
    return route.continue().catch(() => {});
  });
  await page.goto(`${srv.base}/__host`);
  await page.evaluate(([u, a, t]) => window.startHost(u, a, 'light', { inline: [760, 400], full: [1280, 900], tool: t }), [srv.url, args, tool]);
  await frame().locator('#app[data-screen]').waitFor();
  if (full) { await frame().getByRole('button', { name: 'Open planner' }).click(); await frame().locator('#app[data-layout="app"]').waitFor(); }
  await page.waitForTimeout(500);
}
// Minutes pass, in steps: each look is answered before the next one is due. The clock stands still between the steps, or the
// real seconds a slow machine takes would count too and let one look more in
async function pass(minutes, looks = ['open_planner', 'planner_answers', 'plan_new_trip']) {
  await page.clock.pauseAt(await page.evaluate(() => Date.now() + 200));
  await page.waitForTimeout(25);
  const from = calls.length;
  for (let s = 0; s < minutes * 60; s += 5) { await page.clock.runFor(5000); await page.waitForTimeout(25); }
  await page.clock.resume();
  return calls.slice(from).filter((n) => looks.includes(n)).length;
}
const scrolledAway = (away) => page.evaluate((px) => { (document.getElementById('spacer') || document.body.insertAdjacentElement('afterbegin', Object.assign(document.createElement('div'), { id: 'spacer' }))).style.height = `${px}px`; scrollTo(0, 0); }, away ? 9000 : 0);
const until = async (what, ok, tries = 100) => { for (let i = 0; i < tries; i++) { if (await ok()) return; await page.waitForTimeout(50); } assert.fail(what); };

test('a card far up the chat asks nothing, and shows what changed as soon as it is back in sight', { skip }, async () => {
  const id = await trip('Portugal', 'Lisbon', 'Porto');
  await open('open_planner', { trip_id: id });
  assert.equal(await pass(2), 16, 'on the screen it looks every 15 s');
  await scrolledAway(true); await page.waitForTimeout(200);
  assert.equal(await pass(10), 0);
  await call('update_trip', { trip_id: id, name: 'Portugal by train' });
  await scrolledAway(false);
  await until('the change is there, without waiting for the next look', async () => /Portugal by train/.test(await frame().locator('#app').textContent()));
});

test('a server that fails is asked again after 30 s, 1 and then every 2 minutes, and every 15 s once it answers', { skip }, async () => {
  const id = await trip('Portugal', 'Lisbon', 'Porto');
  for (const [tool, args] of [['open_planner', { trip_id: id }], ['plan_new_trip', {}]]) {
    await open(tool, args);
    answer = () => false;
    const looks = (await pass(10)) / 2;
    assert.ok(looks >= 6 && looks <= 8, `${looks} looks in ten minutes, not 40`);
    answer = null;
    await pass(2);
    assert.equal(await pass(2), 16, 'as before again');
  }
});

test('looks that failed on one trip do not slow down the next one', { skip }, async () => {
  const gone = await trip('Portugal', 'Lisbon', 'Porto'), next = await trip('Italy with friends', 'Rome', 'Naples');
  await open('open_planner', { trip_id: gone }, true);
  await call('delete_trip', { trip_id: gone });
  await pass(4);
  await frame().locator('#trips-tab').click();
  await frame().locator('#trips-menu [role=menuitem]', { hasText: 'Italy with friends' }).first().click();
  await frame().locator('#name', { hasText: 'Italy with friends' }).waitFor();
  await call('update_trip', { trip_id: next, name: 'Italy by train' });
  await pass(0.5);
  assert.match(await frame().locator('#name').textContent(), /Italy by train/, 'what the assistant changed is there within half a minute');
});

test('what the assistant is asked on one trip is waited for there: not on another trip, and on after a look at Home', { skip }, async () => {
  const one = await trip('Portugal in spring', 'Lisbon', 'Porto'), two = await trip('Portugal again', 'Lisbon', 'Faro');
  const routes = (id, last) => call('suggest_routes', { trip_id: id, options: [[2, 4], [4, 2]].map((n, i) => ({ name: `Way ${i + 1}`, why: 'Slow', stops: [{ place: 'Lisbon', nights: n[0] }, { place: last, nights: n[1] }] })) });
  await routes(two, 'Faro');
  await open('open_planner', { trip_id: one }, true);
  await frame().locator('#redo-open').click(); await frame().locator('#redo-ask').click();
  await frame().locator('#redo-open', { hasText: 'Your assistant is suggesting routes' }).waitFor();
  await frame().locator('#trips-tab').click();
  await frame().locator('#trips-menu [role=menuitem]', { hasText: 'again' }).first().click();
  await frame().locator('#name', { hasText: 'again' }).waitFor();
  assert.doesNotMatch(await frame().locator('#redo-open').textContent(), /Your assistant is suggesting/);
  assert.equal(await pass(1), 8, 'it asks no more than any other');
  assert.equal(await frame().getByText('Compare routes').count(), 0, 'and did not turn to the routes saved for it earlier');
  await frame().getByRole('button', { name: 'Home', exact: true }).click();
  await frame().locator('#app[data-screen="home"]').waitFor();
  assert.equal(await pass(0.5), 0);
  await frame().locator('#app').getByText('Portugal in spring').first().click();
  await frame().locator('#redo-open', { hasText: 'Your assistant is suggesting routes' }).waitFor();
  await routes(one, 'Porto');
  await pass(0.25);
  await frame().getByText('Compare routes').first().waitFor({ timeout: 2000 });
});

test('waiting for the assistant: one look on its way at a time, none out of sight, and the answer is there on coming back', { skip }, async () => {
  const id = await trip('Portugal', 'Lisbon', 'Porto', 'Faro');
  await open('open_planner', { trip_id: id }, true);
  await frame().locator('.row.stop', { hasText: 'Porto' }).click();
  await frame().getByRole('button', { name: 'Ask your assistant where to stay' }).click();
  const busy = frame().locator('.detail .stay .skel');
  await busy.waitFor();
  const key = /answer key "([^"]+)"/.exec(await page.evaluate(() => window.__messages.at(-1).content[0].text))[1];
  let free; const slow = new Promise((r) => { free = r; });
  answer = (name) => (name === 'planner_answers' ? slow : null);
  const many = await pass(1);
  assert.ok(many <= 5, `${many} calls in a minute: a slow server gets no pile of looks`);
  free(); answer = null; await page.waitForTimeout(300);
  await scrolledAway(true); await page.waitForTimeout(200);
  assert.equal(await pass(1), 0);
  await call('show_answer', { key, answer: 'Ribeira, by the river.' });
  await scrolledAway(false);
  await until('the answer is there at once, in place of the waiting rows', async () => /Ribeira, by the river/.test(await frame().locator('.detail .stay').textContent()) && !(await busy.count()), 30);
});
