// The card in the chat and the start page on the map: the world with a photo for every trip, countries to begin with on a
// first visit, and a trip's card that draws its route, goes into the town being talked about and shows what they want there
// as a photo. Runs in the stand-in host with Got a Plan's own photos; skipped where Playwright is missing.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { build } from 'esbuild';
import { startServer, connect, START, addDays } from './helpers.mjs';
import { findDest } from '../src/discover.mjs';

let chromium = null;
try { ({ chromium } = createRequire(import.meta.url)('playwright')); } catch { /* optional */ }
const skip = !chromium && 'Playwright not installed';

let srv, client, browser, context;
const call = async (name, args = {}) => (await client.callTool({ name, arguments: args })).structuredContent;
const until = async (p, ok) => { for (let i = 0; i < 60 && !(await ok()); i++) await p.waitForTimeout(100); return ok(); };
const trip = async (name, stops, more) => (await call('create_trip', { name, start: addDays(START, 20), adults: 2, stops: stops.map(([place, nights, o]) => ({ place, nights, ...o })), ...more })).trip.id;

// A style with one patch of land the size of the world: enough for the live map to have drawn something
const STYLE = { version: 8, sources: { land: { type: 'geojson', data: { type: 'Feature', properties: {}, geometry: { type: 'Polygon', coordinates: [[[-179, -80], [179, -80], [179, 80], [-179, 80], [-179, -80]]] } } } },
  layers: [{ id: 'background', type: 'background', paint: { 'background-color': '#cdddd8' } }, { id: 'land', type: 'fill', source: 'land', paint: { 'fill-color': '#f4f1e8' } }] };

before(async () => {
  if (!chromium) return;
  const hostJs = (await build({ entryPoints: [new URL('./host/host.js', import.meta.url).pathname], bundle: true, format: 'iife', platform: 'browser', write: false })).outputFiles[0].text;
  srv = await startServer((app) => {
    app.get('/__host', (req, res) => res.type('html').send('<!doctype html><meta charset="utf-8"><body style="margin:0"><script src="/__host.js"></script>'));
    app.get('/__host.js', (req, res) => res.type('js').send(hostJs));
  }, { PUBLIC_URL: 'https://places.test', MAP_TILES: 'on' });
  client = await connect(srv.url);
  browser = await chromium.launch();
  context = await browser.newContext({ viewport: { width: 1240, height: 940 } });
});
after(async () => { await browser?.close(); await client?.close(); srv?.server.close(); });

async function open(args = {}, { phone = true, tiles = true } = {}) {
  const p = await context.newPage();
  p.on('pageerror', (e) => console.error('page error:', e.message));
  await p.route('https://places.test/places/**', (r) => r.fulfill({ body: readFileSync(new URL(`../src/data/photos/${r.request().url().split('/places/')[1]}`, import.meta.url)), contentType: 'image/jpeg' }));
  await p.route('https://tiles.openfreemap.org/**', (r) => (tiles ? r.fulfill({ json: STYLE, headers: { 'access-control-allow-origin': '*' } }) : r.abort()));
  await p.goto(`${srv.base}/__host`);
  await p.evaluate(([u, a, o]) => window.startHost(u, a, 'light', o), [srv.url, args, phone ? { inline: [390, 800], full: [390, 844] } : { inline: [760, 700], full: [1200, 900] }]);
  const f = p.frameLocator('#planner');
  await f.locator('#card-map-open').waitFor();
  return [p, f];
}
const pins = (f) => f.locator('.world-box .wa-pin:visible');
// The pins as drawn: none reaches out of the picture or over the words on it, and none covers another
const tidy = (f, words) => f.locator('.world-box').evaluate((box, sel) => {
  const of = (e) => { const r = e.getBoundingClientRect(); return [r.left, r.top, r.right, r.bottom]; }, B = of(box), said = of(document.querySelector(sel));
  const all = [...box.querySelectorAll('.wa-pin:not([hidden])')].map((e) => { const a = of(e.querySelector('.wa-ph')), b = of(e.querySelector('b')); return [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[2], b[2]), Math.max(a[3], b[3]), e.textContent]; });
  const meet = (a, b) => a[0] < b[2] - 0.5 && b[0] < a[2] - 0.5 && a[1] < b[3] - 0.5 && b[1] < a[3] - 0.5, bad = [];
  all.forEach((a, i) => { if (a[0] < B[0] || a[1] < B[1] || a[2] > B[2] || a[3] > B[3]) bad.push(`${a[4]} leaves the picture`); if (meet(a, said)) bad.push(`${a[4]} is on the words`); for (const b of all.slice(i + 1)) if (meet(a, b)) bad.push(`${a[4]} on ${b[4]}`); });
  return bad;
}, words);

test('a first visit: the card in the chat shows countries at their best on the world, as photos with their photographers', { skip }, async () => {
  for (const phone of [true, false]) {
    const [p, f] = await open({}, { phone });
    assert.equal(await f.locator('#name').textContent(), 'Where to next?');
    await pins(f).nth(2).waitFor();
    const n = await pins(f).count();
    assert.ok(n >= 3 && n <= 6, `${n}`);
    await f.locator('.world-box .wa-pin:visible img').nth(n - 1).waitFor();
    assert.ok(await until(p, async () => !(await tidy(f, '#hero-foot .titles')).length), JSON.stringify(await tidy(f, '#hero-foot .titles')));
    await f.locator('#card-end summary', { hasText: 'Photo credits' }).click();
    assert.match(await f.locator('#card-end li').first().textContent(), /: Photo: .+ · .+ · Wikimedia Commons$/);
    // The whole picture leads to the planner
    await f.getByRole('button', { name: 'Open the planner' }).click();
    await f.locator('#app[data-layout="app"] .home').waitFor();
    await f.locator('.home details.pic-credits[open]').waitFor();      // opened once, it stays open
    await p.close();
  }
});

test('a first visit, full screen: a tap on a country starts a trip there, and Back comes home', { skip }, async () => {
  const [p, f] = await open();
  await f.getByRole('button', { name: 'Open Got a Plan' }).click();
  const country = f.locator('.home-hero').getByRole('button', { name: /^Plan a trip to / }).first();
  const name = (await country.getAttribute('aria-label')).replace('Plan a trip to ', '');
  assert.ok(await until(p, async () => !(await tidy(f, '.home-hero-t')).length), JSON.stringify(await tidy(f, '.home-hero-t')));
  const under = await Promise.all([f.locator('.home .prompt').boundingBox(), country.boundingBox()]);
  assert.ok(under[1].y + under[1].height <= under[0].y, 'clear of the box to write in');
  await country.click();
  await f.locator('#app[data-layout="app"] #nt-main').waitFor();
  const d = (await call('plan_new_trip')).draft;
  assert.deepEqual([d.way, d.country, d.step], ['where', findDest(name).id, 'season']);
  assert.match(await f.locator(':focus').evaluate((e) => e.tagName), /^H[12]$/, 'the keyboard goes on from the heading');
  assert.match(await f.locator('#nt-main, .nt-head').first().innerText(), new RegExp(name));
  await f.locator('#bar').getByRole('button', { name: 'Back', exact: true }).click();
  await f.locator('.home').waitFor();
  // The draft is there to go on with, under the photo of its country
  await f.locator('.resume img').waitFor();
  assert.equal(await f.locator('.resume b').textContent(), `New trip: ${name}`);
  await call('plan_new_trip', { reset: true });
  await p.close();
});

test('the start page: every trip on the world opens with a tap, and its tile has a photo of a place no other one shows', { skip }, async () => {
  const ids = [await trip('Two towns', [['Lisbon', 3], ['Porto', 2]]), await trip('By the palace', [['Lisbon', 1], ['Sintra', 2]], { start: addDays(START, 40) }), await trip('No idea where', [['Playa Nowhere', 3]], { start: addDays(START, 60) })];
  try {
    const rows = (await call('open_planner')).trips, of = (name) => rows.find((t) => t.name === name);
    assert.deepEqual(of('Two towns').at.map((c) => c.map(Math.round)), [[-9, 39], [-9, 41]], 'where its places are, longitude first');
    assert.deepEqual(of('No idea where').at, [null]);
    for (const phone of [true, false]) {
      const [p, f] = await open({}, { phone });
      await f.getByRole('button', { name: 'Open Got a Plan' }).click();
      await f.locator('.home-hero .wa-pin img').first().waitFor();
      assert.deepEqual((await pins(f).allTextContents()).sort(), ['By the palace', 'Two towns']);
      assert.ok(await until(p, async () => !(await tidy(f, '.home-hero-t')).length), JSON.stringify(await tidy(f, '.home-hero-t')));
      const tile = (name) => f.locator('.trip-li', { hasText: name }).locator('.tile-art');
      await tile('No idea where').scrollIntoViewIfNeeded();
      for (const name of ['Two towns', 'By the palace']) await tile(name).locator('img').waitFor();
      const [a, b] = await Promise.all(['Two towns', 'By the palace'].map((n) => tile(n).locator('img').getAttribute('src')));
      assert.match(a, /pt-lisbon/); assert.match(b, /pt-sintra/);
      assert.equal(await tile('No idea where').locator('svg.scene').count(), 1, 'drawn where there is no photo');
      await f.locator('.home-hero').getByRole('button', { name: 'By the palace' }).click();
      await f.locator('#app[data-layout="app"] .days, #app[data-layout="app"] .list').first().waitFor();
      assert.equal(await f.locator('#name').textContent(), 'By the palace');
      await p.close();
    }
  } finally { for (const id of ids) await call('delete_trip', { trip_id: id }); }
});

test('a trip\'s card: the route first, then into the town it is about; the next card starts there, and a wanted place is a photo on it', { skip }, async (t) => {
  const id = await trip('Portugal', [['Porto', 3, { lat: 41.15, lon: -8.61 }], ['Sintra', 2, { lat: 38.8, lon: -9.39 }]]);
  const at = { kind: 'view', area: 'Centre', why: 'Worth it.', source_url: 'https://en.wikipedia.org/wiki/Sintra' };
  await call('save_local_picks', { trip_id: id, place: 'Sintra', picks: [{ ...at, name: 'Pena Palace', lat: 38.7876, lon: -9.3906 }, { ...at, name: 'Old town', lat: 38.797, lon: -9.3905 }] });
  const zoom = (f) => f.locator('#card-map .stage-live').evaluate((e) => e.__map?.getZoom() ?? null);
  try {
    let [p, f] = await open({ trip_id: id });
    if (!(await p.evaluate(() => !!document.createElement('canvas').getContext('webgl2')))) { await p.close(); return t.skip('no WebGL here'); }
    await f.locator('#card-map .stage.live.arriving').waitFor();
    assert.ok((await zoom(f)) < 9, 'the whole route');
    assert.equal(await f.locator('#strip .seg.on b').textContent(), 'Sintra');
    await f.locator('#card-map .stage.live:not(.arriving)').waitFor();
    assert.ok(await until(p, async () => (await zoom(f)) > 11), 'then the town');
    const tile = f.locator('#see').getByRole('button', { name: 'I want to see Pena Palace' }), pin = f.locator('#card-map .lm-place', { hasText: 'Pena Palace' });
    assert.equal(await pin.locator('img').count(), 0, 'a number until they want it');
    await tile.click();
    await pin.locator('.lm-ph img').waitFor();
    assert.ok(await until(p, () => pin.evaluate((e) => e.matches('.want.photo:not(.bare)'))), 'now its photo');
    await tile.click();
    assert.ok(await until(p, () => pin.evaluate((e) => !e.matches('.want') && e.matches('.bare'))), 'and its number again');
    await p.close();
    // The next card of the same conversation goes on from there
    [p, f] = await open({ trip_id: id });
    await f.locator('#card-map .stage.live').waitFor();
    assert.equal(await f.locator('#card-map .stage.arriving').count(), 0);
    assert.ok((await zoom(f)) > 11, 'it opens in the town');
    await p.close();
  } finally { await call('delete_trip', { trip_id: id }); }
});

test('a long name on a trip\'s card: the picture is dark as far up as the words reach', { skip }, async () => {
  const id = await trip('Our silver wedding anniversary trip through Portugal and Spain with grandparents', [['Porto', 3], ['Sintra', 2]]);
  try {
    const [p, f] = await open({ trip_id: id });
    const high = () => f.locator('#hero').evaluate((e) => [getComputedStyle(e).getPropertyValue('--foot'), `${document.querySelector('#hero-foot').offsetHeight}px`]);
    assert.ok(await until(p, async () => { const [dark, words] = await high(); return dark === words && parseInt(words, 10) > 180; }), JSON.stringify(await high()));
    await p.close();
  } finally { await call('delete_trip', { trip_id: id }); }
});

test('without the map service the trip\'s card draws its own map, with the route clear of the name and the stops', { skip }, async () => {
  const id = await trip('Down the coast', [['Porto', 3, { lat: 41.15, lon: -8.61 }], ['Lisbon', 3, { lat: 38.72, lon: -9.14 }], ['Faro', 2, { lat: 37.02, lon: -7.93 }]]);
  try {
    for (const phone of [true, false]) {
      const [p, f] = await open({ trip_id: id }, { phone, tiles: false });
      await f.locator('#card-map svg.map .pin-s, #card-map svg.map [data-stop]').first().waitFor();
      const off = () => f.locator('#hero').evaluate((hero) => { const foot = document.querySelector('#hero-foot').getBoundingClientRect().top, H = hero.getBoundingClientRect(); return [...hero.querySelectorAll('svg.map [data-stop]')].map((e) => e.getBoundingClientRect()).filter((r) => r.width && (r.top + r.height / 2 > foot || r.top + r.height / 2 < H.top || r.left + r.width / 2 < H.left || r.left + r.width / 2 > H.right)).length; });
      assert.ok(await until(p, async () => (await off()) === 0), `${await off()} stops are not to be seen`);
      await p.close();
    }
  } finally { await call('delete_trip', { trip_id: id }); }
});
