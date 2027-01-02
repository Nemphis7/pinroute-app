// The pictures of a new trip's steps: one world map from first to last, gold where the weather is good, with a photo for
// every country ticked and its fare under it; countries as photos, the one chosen growing into the next step's picture; and
// one chart of the year. Runs in the stand-in host with Got a Plan's own photos; skipped where Playwright is missing.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { build } from 'esbuild';
import { startServer, connect, START, addDays } from './helpers.mjs';
import { DESTS } from '../src/discover.mjs';

let chromium = null;
try { ({ chromium } = createRequire(import.meta.url)('playwright')); } catch { /* optional */ }
const skip = !chromium && 'Playwright not installed';

let srv, client, browser;
const call = async (name, args = {}) => (await client.callTool({ name, arguments: args })).structuredContent;
const draft = async (set) => { await call('plan_new_trip', { reset: true }); await call('save_new_trip_draft', set); };
const until = async (what, ok) => { for (let i = 0; i < 80; i++) { if (await ok()) return; await new Promise((r) => setTimeout(r, 50)); } assert.fail(`waited in vain: ${what}`); };
const FREE = { way: 'when', free_from: START, free_until: addDays(START, 30), min_nights: 9, max_nights: 12, adults: 2, home_airports: ['FRA'] };

before(async () => {
  if (!chromium) return;
  const hostJs = (await build({ entryPoints: [new URL('./host/host.js', import.meta.url).pathname], bundle: true, format: 'iife', platform: 'browser', write: false })).outputFiles[0].text;
  srv = await startServer((app) => {
    app.get('/__host', (req, res) => res.type('html').send('<!doctype html><meta charset="utf-8"><body style="margin:0"><script src="/__host.js"></script>'));
    app.get('/__host.js', (req, res) => res.type('js').send(hostJs));
  }, { PUBLIC_URL: 'https://places.test' });
  client = await connect(srv.url);
  browser = await chromium.launch();
});
after(async () => { await browser?.close(); await client?.close(); srv?.server.close(); });

// The draft's step, or the start page (open_planner), full screen or as the card in the chat, on a phone or a computer. asked: the places a photo was asked for; gate: a tool's name to a
// promise its answers wait for
async function open({ phone = false, card = false, tool = 'plan_new_trip', ...more } = {}) {
  const [w, h] = phone ? [390, 844] : [1200, 860];
  const p = await browser.newPage({ viewport: { width: w, height: h }, ...more });
  p.asked = []; p.gate = {};
  p.on('pageerror', (e) => console.error('page error:', e.message));
  await p.route('https://places.test/places/**', (r) => r.fulfill({ body: readFileSync(new URL(`../src/data/photos/${r.request().url().split('/places/')[1]}`, import.meta.url)), contentType: 'image/jpeg' }));
  await p.route(srv.url, async (r) => {
    const { name, arguments: a } = JSON.parse(r.request().postData() || '{}').params || {};
    if (name === 'place_photos') p.asked.push(...a.places.map((x) => x.name));
    await p.gate[name];
    await r.continue();
  });
  await p.goto(`${srv.base}/__host`);
  await p.evaluate(([u, o]) => window.startHost(u, {}, 'light', o), [srv.url, { inline: [Math.min(w, 760), 420], full: [w, h], tool }]);
  const f = p.frameLocator('#planner');
  const full = f.getByRole('button', { name: /^Open (planner|Got a Plan)$/ });
  await full.waitFor();
  if (!card) { await full.click(); await f.locator('.nt, .home').waitFor(); }
  return [p, f];
}
const pins = (f) => f.locator('.wa-pin:not(.gone)'), onMap = async (f) => (await pins(f).locator('b > span').allTextContents()).sort();
const ticked = async (f) => (await f.locator('.dest.on .dname b').allTextContents()).sort();

test('the card in the chat of a new trip has some countries to begin with, then the one chosen', { skip }, async () => {
  await draft({ step: 'prompt' });
  const [p, f] = await open({ card: true });
  assert.equal(await f.locator('#name').textContent(), 'Where to next?');
  await until('countries to begin with', async () => (await pins(f).count()) >= 3);
  assert.equal(await f.locator('button.wa-pin').count(), 0, 'the whole picture opens the planner');
  await p.close();
  await draft({ way: 'where', country: 'Japan', step: 'season' });
  const [q, g] = await open({ card: true });
  assert.equal(await g.locator('#name').textContent(), 'New trip: Japan');
  await until('Japan alone', async () => (await onMap(g)).join() === 'Japan');
  await q.close();
});

test('one map goes through the steps: gold for the days they are free, a photo for each country ticked, then its fare', { skip }, async () => {
  for (const phone of [true, false]) {
    await draft({ ...FREE, step: 'when' });
    const [p, f] = await open({ phone }), golden = f.locator('.wa-land :is(.g3, .g2)'), map = f.locator('.world-box');
    await until('gold on the map', async () => (await golden.count()) > 10);
    assert.equal(await pins(f).count(), 0, 'nothing chosen yet');
    await map.evaluate((el) => { el.mine = true; });
    await f.getByRole('button', { name: 'Next: where is good then' }).click();
    await f.locator('.dest.on').nth(3).waitFor();
    await until('the best four on the map', async () => (await pins(f).count()) === 4);
    assert.deepEqual(await onMap(f), await ticked(f));
    // Another one ticked flies onto it, one unticked leaves
    const name = await f.locator('.dest:not(.on) .dname b').first().textContent(), [gone] = await ticked(f);
    await f.getByRole('checkbox', { name: `Compare ${name}` }).click();
    await until('the one ticked is on the map', async () => (await onMap(f)).includes(name));
    await f.getByRole('checkbox', { name: `Compare ${gone}` }).click();
    await until('the one unticked is not', async () => !(await onMap(f)).includes(gone));
    await pins(f).locator('img').nth(3).waitFor({ state: 'attached' });
    // Its fare stands under its name once there is one
    await f.locator('.stepnav button.primary').click();
    await f.locator('.fs-go').waitFor();
    assert.equal(await golden.count(), 0, 'on to the flights');
    assert.equal(await map.evaluate((el) => !!el.mine), true, 'the same map, not a new one');
    const d = DESTS.find((x) => x.name === name);
    await call('save_flight_deals', { country: name, deals: [{ from: 'FRA', to: d.gw, depart: addDays(START, 3), return: addDays(START, 13), price: 840, currency: 'EUR', adults: 2, airline: 'Test Air', source: 'Test Air', link: 'https://www.example.com/a' }] });
    await p.evaluate(() => window.sendInput?.());
    await f.locator('.steps .step').nth(1).click();
    await f.locator('.dests').waitFor();
    await f.locator('.steps .step').nth(2).click();
    await f.locator('.wa-pin small', { hasText: '€420' }).waitFor({ state: 'attached' });
    assert.equal(await pins(f).filter({ hasText: '€420' }).locator('b > span').textContent(), name);
    await p.close();
  }
});

test('on a computer a country is chosen on the map as well: one at its best now, or any to compare', { skip }, async () => {
  await draft({ way: 'where', step: 'country' });
  const [p, f] = await open(), some = f.locator('button.wa-pin');
  await some.nth(2).waitFor();
  assert.match(await f.locator('.nt-map .small').textContent(), /^At their best in [A-Z][a-z]+\. Tap any country to choose it\.$/);
  const name = (await some.first().getAttribute('aria-label')).replace('Plan a trip to ', '');
  await some.first().click();
  await f.getByRole('heading', { name: `When is best for ${name}?` }).waitFor();
  assert.deepEqual(await onMap(f), [name], 'the others have left the map');
  assert.equal((await call('plan_new_trip')).draft.country, DESTS.find((x) => x.name === name).id);
  await p.close();
  await draft({ ...FREE, step: 'where', compare: ['Japan'] });
  const [q, g] = await open();
  await g.locator('.dest.on').waitFor();
  const before = await ticked(g), off = g.locator('.wa-land path.go.g0').first();
  const [other] = (await off.locator('title').textContent()).split(' · ');
  await off.dispatchEvent('click');
  await until('ticked from the map', async () => (await ticked(g)).length === before.length + 1);
  assert.deepEqual(await ticked(g), [...before, other].sort(), 'it is in the list too, though it is not among the best');
  await q.close();
});

test('the photo of the country chosen grows into the next step, and the answer that comes meanwhile does not cut it short', { skip }, async () => {
  for (const [phone, from, tool] of [[true, '.dp'], [false, 'button.wa-pin'], [true, 'button.wa-pin', 'open_planner']]) {
    await draft({ way: 'where', step: 'country' });
    const [p, f] = await open({ phone, tool });
    await f.locator(from).nth(1).waitFor();
    await f.locator('#app').evaluate(() => {
      const was = document.startViewTransition.bind(document), log = window.__moves = [];
      document.startViewTransition = (run) => {
        const t = was(run), at = performance.now(), m = { parts: [], ms: 0 };
        log.push(m);
        t.ready.then(() => { m.parts = document.getAnimations().map((a) => a.effect.pseudoElement).filter((x) => x?.startsWith('::view-transition-group')); });
        t.finished.then(() => { m.ms = performance.now() - at; });
        return t;
      };
    });
    await f.locator(from).nth(1).click();
    await f.locator('.mgrid').waitFor();
    await until('it has arrived', () => f.locator('#app').evaluate(() => window.__moves[0]?.ms > 0));
    const [move] = await f.locator('#app').evaluate(() => window.__moves);
    assert.ok(move.parts.includes('::view-transition-group(nt-face)'), `${move.parts}`);
    assert.ok(move.ms >= 400, `all of it was shown: ${Math.round(move.ms)} ms`);
    await f.locator('.mcell .ccap').first().waitFor();       // what came meanwhile is drawn now
    await p.close();
  }
  // With less motion asked for the step is there at once
  await draft({ way: 'where', step: 'country' });
  const [p, f] = await open({ phone: true, reducedMotion: 'reduce' });
  await f.locator('#app').evaluate(() => { document.startViewTransition = () => { throw new Error('no motion was wanted'); }; });
  await f.locator('.dp').first().click();
  await f.locator('.mgrid').waitFor();
  await p.close();
});

test('the list of countries asks for the photos near the screen, and for the others on the way to them', { skip }, async () => {
  await draft({ way: 'where', step: 'country' });
  const [p, f] = await open({ phone: true });
  await f.locator('.dp img').nth(3).waitFor();
  await p.waitForTimeout(400);
  const first = new Set(p.asked).size;
  assert.ok(first >= 4 && first < DESTS.length / 3, `${first} of ${DESTS.length} countries`);
  const last = f.locator('.region').last().locator('.dp').first();
  await last.scrollIntoViewIfNeeded();
  await last.locator('img').waitFor();
  assert.ok(new Set(p.asked).size > first);
  // Swiped along, a row brings its others
  await last.evaluate((el) => { el.parentElement.scrollLeft = el.parentElement.scrollWidth; });
  await f.locator('.region').last().locator('.dp').last().locator('img').waitFor();
  await p.close();
});

test('the year is one chart: its months say weather and fare in words, and it is as tall before the weather is there', { skip }, async () => {
  await draft({ way: 'where', country: 'Vietnam', step: 'season', free_from: START, free_until: addDays(START, 20), min_nights: 9, max_nights: 12, home_airports: ['FRA'] });
  await call('save_flight_deals', { country: 'Vietnam', deals: [{ from: 'FRA', to: 'SGN', depart: addDays(START, 3), return: addDays(START, 13), price: 900, currency: 'EUR', adults: 2, airline: 'Test Air', source: 'Test Air', link: 'https://www.example.com/a' }] });
  for (const phone of [true, false]) {
    const [p, f] = await open({ phone });
    await f.locator('.mcell .ccap').first().waitFor();
    const month = new Intl.DateTimeFormat('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${addDays(START, 3)}T00:00:00Z`));
    const label = await f.locator('.mcell', { hasText: '€450' }).getAttribute('aria-label');
    assert.match(label, new RegExp(`^${month}: [a-z ]+ weather, -?\\d+° to -?\\d+°C, \\d+ mm of rain on \\d+ days, [\\d.]+ hours of sun a day, sea \\d+°C, from €450 per person$`));
    assert.equal(await f.locator('.mcell .csea').count(), 12, 'Vietnam has beaches');
    // The names of the months stand in line, six to a row, whichever of them has a deal
    assert.equal(await f.locator('.mdeal', { hasText: 'Deal' }).count(), 1);
    const rows = await f.locator('.mcell .mlbl').evaluateAll((all) => new Set(all.map((e) => Math.round(e.getBoundingClientRect().top))).size);
    assert.equal(rows, 2);
    await p.close();
  }
  await draft({ way: 'where', step: 'country' });
  const [p, f] = await open();
  let go; p.gate.country_weather = new Promise((r) => { go = r; });
  for (const name of ['Thailand', 'Japan']) {
    await f.locator('.dp', { hasText: name }).first().click();
    const chart = f.locator('.months'), tall = () => chart.evaluate((e) => e.offsetHeight);
    await f.locator('.months[aria-busy="true"]').waitFor();
    const waiting = await tall();
    go();
    await f.locator('.mcell .ccap').first().waitFor();
    assert.ok(Math.abs((await tall()) - waiting) <= 2, `${name}: ${waiting} px, then ${await tall()} px`);
    p.gate.country_weather = new Promise((r) => { go = r; });
    await f.locator('.steps .step').first().click();
    await f.locator('#c-q').waitFor();
  }
  go();
  await p.close();
});
