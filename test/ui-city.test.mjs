// The city's own map while its days are planned: a stop's page opens on its streets, the days sit along the bottom of the map, a
// day shows its places numbered in order with the way between them, and the list and the map follow each other (on a phone
// the map comes back over the top of the page while the days are read). Runs in the stand-in host; skipped where Playwright
// or WebGL is missing. The tile server is never reached: small tiles of the test's own stand in for it.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { build } from 'esbuild';
import { fromGeojsonVt } from '@maplibre/vt-pbf';
import { startServer, connect, START, addDays, toTrip } from './helpers.mjs';

let chromium = null;
try { ({ chromium } = createRequire(import.meta.url)('playwright')); } catch { /* optional */ }
let skip = !chromium && 'Playwright not installed';

let srv, client, browser, lisbon, longer;
const call = async (name, args) => (await client.callTool({ name, arguments: args })).structuredContent;
const thing = (name, lat, lon, kind = 'activity') => ({ name, kind, area: 'Centre', why: `${name}, worth it.`, source_url: 'https://example.com/a', lat, lon });
const until = async (p, ok) => { for (let i = 0; i < 60 && !(await ok()); i++) await p.waitForTimeout(100); return ok(); };
const PLACES = [thing('Alfama', 38.7118, -9.1300), thing('Belém Tower', 38.6916, -9.2160, 'view'), thing('LX Factory', 38.7035, -9.1786), thing('Graça', 38.7190, -9.1310, 'view'), thing('Chiado', 38.7107, -9.1424), thing('Estrela', 38.7139, -9.1600), { ...thing('Sintra', 38.7876, -9.3906), day_trip: true }];
const trip = async (name, stops, more = {}) => (await call('create_trip', { name, start: addDays(START, 20), adults: 2, stops, ...more })).trip.id;
const keep = async (id, place, picks, dayOf = () => null) => {
  await call('save_local_picks', { trip_id: id, place, picks });
  await call('plan_local_picks', { trip_id: id, place, choices: picks.map((x, i) => ({ name: x.name, status: 'keep', ...(dayOf(i) && { date: dayOf(i) }) })) });
};
const LISBON = { airport: 'LIS', lat: 38.7223, lon: -9.1393 }, PORTO = { place: 'Porto', nights: 2, airport: 'OPO' }, ON_MAP = { class: 'city', name: 'Porto', rank: 5, lat: 41.1494, lon: -8.6108 };
// An old town: a few steps from one to the next
const OLD = [thing('Castle', 38.7139, -9.1335), thing('Cathedral', 38.7098, -9.1334), thing('Santa Luzia', 38.7116, -9.1303), thing('Portas do Sol', 38.7123, -9.1301), thing('Square', 38.7075, -9.1364), thing('Lift', 38.7121, -9.1394), thing('Convent', 38.7120, -9.1407),
  thing('Market', 38.7070, -9.1459, 'food'), thing('Bookshop', 38.7108, -9.1417), thing('Monastery', 38.6979, -9.2068), thing('Pastry shop', 38.6975, -9.2033)];

before(async () => {
  if (skip) return;
  const hostJs = (await build({ entryPoints: [new URL('./host/host.js', import.meta.url).pathname], bundle: true, format: 'iife', platform: 'browser', write: false })).outputFiles[0].text;
  srv = await startServer((app) => {
    app.get('/__host', (req, res) => res.type('html').send('<!doctype html><meta charset="utf-8"><body style="margin:0"><script src="/__host.js"></script>'));
    app.get('/__host.js', (req, res) => res.type('js').send(hostJs));
  }, { MAP_TILES: 'on' });
  client = await connect(srv.url);
  browser = await chromium.launch();
  const p = await browser.newPage();
  if (!(await p.evaluate(() => !!document.createElement('canvas').getContext('webgl2')))) skip = 'no WebGL here';
  await p.close();
  lisbon = await trip('Lisbon', [{ place: 'Lisbon', nights: 3, ...LISBON }]);
  await keep(lisbon, 'Lisbon', PLACES);
  longer = await trip('A week and Porto', [{ place: 'Old town', nights: 6, ...LISBON }, PORTO]);       // its days are more than a phone's map is wide
  await keep(longer, 'Old town', OLD, (i) => addDays(START, 20 + (i % 7)));       // something on each of them
});
after(async () => { await browser?.close(); await client?.close(); srv?.server.close(); });

// A map of land, with the names of the places given to it as vector tiles, like OpenFreeMap's own
const CREDIT = '<a href="https://openfreemap.org">OpenFreeMap</a> Data from <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>';
const STYLE = { version: 8, sources: { land: { type: 'geojson', data: { type: 'Feature', properties: {}, geometry: { type: 'Polygon', coordinates: [[[-179, -80], [179, -80], [179, 80], [-179, 80], [-179, -80]]] } } },
  omt: { type: 'vector', tiles: ['https://tiles.openfreemap.org/t/{z}/{x}/{y}.pbf'], maxzoom: 14, attribution: CREDIT } },
layers: [{ id: 'background', type: 'background', paint: { 'background-color': '#cdddd8' } }, { id: 'land', type: 'fill', source: 'land', paint: { 'fill-color': '#f4f1e8' } }, { id: 'names', type: 'circle', source: 'omt', 'source-layer': 'place', paint: { 'circle-radius': 2 } }] };
function tile(url, names) {
  const [z, x, y] = url.match(/(\d+)\/(\d+)\/(\d+)\.pbf/).slice(1).map(Number), n = 2 ** z;
  const features = names.flatMap(({ lat, lon, from = 0, ...tags }) => {
    if (z < from) return [];
    const r = (lat * Math.PI) / 180, px = (((lon + 180) / 360) * n - x) * 4096, py = (((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * n - y) * 4096;
    return px >= 0 && px < 4096 && py >= 0 && py < 4096 ? [{ type: 1, geometry: [[Math.round(px), Math.round(py)]], tags }] : [];
  });
  return Buffer.from(fromGeojsonVt({ place: { features } }, { version: 2, extent: 4096 }));
}

// names: the places on the map (from: the zoom they show at); tiles: false refuses them all, and the drawn map stands in;
// phone: true, or its size; before: what happens to a request first, given its url (false: refused)
async function open({ id = lisbon, phone = false, tiles = true, names = [], still = true, card = false, before = () => true } = {}) {
  const [w, h] = Array.isArray(phone) ? phone : phone ? [390, 780] : [1280, 860];
  const p = await browser.newPage({ viewport: { width: w, height: h }, hasTouch: !!phone, reducedMotion: still ? 'reduce' : 'no-preference' });
  p.on('pageerror', (e) => { console.error('page error:', e.message); p.failed = e.message; });
  const headers = { 'access-control-allow-origin': '*' };
  await p.route('https://tiles.openfreemap.org/**', async (r) => {
    const url = r.request().url();
    if (!tiles || (await before(url)) === false) return r.abort();
    return /\.pbf/.test(url) ? r.fulfill({ body: tile(url, names), contentType: 'application/x-protobuf', headers }) : r.fulfill({ json: STYLE, headers });
  });
  await p.goto(`${srv.base}/__host`);
  await p.evaluate(([u, trip, o]) => window.startHost(u, { trip_id: trip }, 'light', o), [srv.url, id, phone ? { inline: [w, 700], full: [w, h] } : { inline: [760, 700], full: [w, h] }]);
  const f = p.frameLocator('#planner');
  if (card) { await f.locator('#card-map .stage.live').waitFor(); return [p, f]; }
  await f.getByRole('button', { name: 'Open planner' }).click();
  await f.locator(`#app[data-layout="app"] .stage:not(.bm)${tiles ? '.live' : ''}`).waitFor();
  return [p, f];
}
const view = (f) => f.locator('.stage-live').evaluate((e) => ({ zoom: e.__map.getZoom(), at: e.__map.getCenter().toArray(), moving: e.__map.isMoving() }));
const near = (a, b, deg = 0.05) => Math.abs(a[0] - b[0]) < deg && Math.abs(a[1] - b[1]) < deg;
const onDay = (f) => f.locator('.stage-day[aria-pressed="true"]').getAttribute('data-day');
const chip = (f, i) => f.locator('.stage-day').nth(i);
const pins = (f) => f.locator('.lm-place.n').evaluateAll((l) => l.map((e) => [Number(e.querySelector('i').textContent), e.querySelector('b').textContent]).sort((a, b) => a[0] - b[0]).map((x) => x.join(' ')));
const listed = (f, date) => f.locator(`.pday[data-day="${date}"] .plan-item`).evaluateAll((l) => l.filter((e) => e.querySelector('.pi-n')).map((e) => `${e.querySelector('.pi-n').textContent} ${e.dataset.plan}`));
const box = (l) => l.evaluate((e) => { const b = e.getBoundingClientRect(); return { top: b.top, bottom: b.bottom, left: b.left, right: b.right }; });

test('a trip to one city opens on that city; a day tapped on the map shows its places in order, there and in the list', { skip }, async (t) => {
  if (skip) return t.skip(skip);
  const [p, f] = await open();
  assert.ok(await until(p, async () => (await view(f)).zoom > 10), 'on its streets, not on the country');
  await row(f, 'Lisbon').click();
  const days = await f.locator('.pday').evaluateAll((l) => l.map((e) => e.dataset.day));
  assert.deepEqual(await f.locator('.stage-day').evaluateAll((l) => l.map((e) => e.dataset.day)), ['', ...days], 'all of them, then each day');
  assert.equal(await onDay(f), '');
  assert.deepEqual(await pins(f), [], 'no numbers while all days show');
  const seen = [];
  for (const [i, date] of days.entries()) {
    await chip(f, i + 1).click();
    assert.equal(await onDay(f), date);
    const list = await listed(f, date);
    assert.deepEqual(await pins(f), list, 'the same numbers on the map and in the list');
    assert.deepEqual(list.map((x) => Number(x.split(' ')[0])), list.map((_, k) => k + 1), 'from 1, in the order of the day');
    seen.push(...list.map((x) => x.replace(/^\d+ /, '')));
    // The day is at the top of the list and marked, its places are on the map above the days
    assert.ok(await until(p, async () => { const d = await box(f.locator(`.pday[data-day="${date}"]`)), l = await box(f.locator('#panel')); return d.top >= l.top - 1 && d.top < l.bottom - 60; }), 'the list goes to the day');
    assert.deepEqual(await f.locator('.pday.on').evaluateAll((l) => l.map((e) => e.dataset.day)), [date]);
    const map = await box(f.locator('.stage:not(.bm)')), strip = await box(f.locator('.stage-days'));
    assert.ok(await until(p, async () => (await f.locator('.lm-place.n').evaluateAll((l) => l.map((e) => { const b = e.getBoundingClientRect(); return [(b.left + b.right) / 2, (b.top + b.bottom) / 2]; }))).every(([x, y]) => x > map.left && x < map.right && y > map.top && y < strip.top)), 'its places are in view');
  }
  assert.deepEqual([...seen].sort(), PLACES.map((x) => x.name).sort(), 'every place has its day');
  await chip(f, 0).click();
  assert.deepEqual([await onDay(f), await pins(f), await f.locator('.pday.on').count()], ['', [], 0], 'and all of them again');
  assert.equal(p.failed, undefined);
  await p.close();
});

test('reading down the days moves the map along, day by day, and back', { skip }, async (t) => {
  if (skip) return t.skip(skip);
  const [p, f] = await open();
  await row(f, 'Lisbon').click();
  const days = await f.locator('.pday').evaluateAll((l) => l.map((e) => e.dataset.day));
  const to = (top) => f.locator('#panel').evaluate((e, y) => { e.scrollTop = y === null ? e.scrollHeight : y; }, top);
  const tops = await f.locator('.pday').evaluateAll((l) => { const d = document.getElementById('panel'); return l.map((e) => e.getBoundingClientRect().top - d.getBoundingClientRect().top + d.scrollTop); });
  await to(tops[1] - 20);
  assert.ok(await until(p, async () => (await onDay(f)) === days[1]), 'the day at eye level is the one on the map');
  assert.deepEqual(await pins(f), await listed(f, days[1]));
  await to(null);
  assert.ok(await until(p, async () => (await onDay(f)) === days.at(-1)), 'the last one at the end of the page');
  await to(0);
  assert.ok(await until(p, async () => (await onDay(f)) === ''), 'and the whole city at the top');
  await to(tops[1] - 150);
  assert.ok(await until(p, async () => (await onDay(f)) === days[0]));
  assert.ok(await f.locator('#panel').evaluate((d, date) => new Promise((done) => {
    let n = 0;
    const step = () => { d.scrollTop += 2; if (document.querySelector('.stage-day[aria-pressed="true"]').dataset.day === date) done(true); else if (++n > 80) done(false); else requestAnimationFrame(step); };
    step();
  }), days[1]), 'moved on slowly, the list takes the map along before it stops');
  await p.close();
});

test('on a phone the map comes back over the top while the days are read, and leaves with them', { skip }, async (t) => {
  if (skip) return t.skip(skip);
  const [p, f] = await open({ phone: true }), stage = f.locator('.stage:not(.bm)');
  await row(f, 'Lisbon').tap();
  const days = await f.locator('.stage-day').evaluateAll((l) => l.slice(1).map((e) => e.dataset.day));
  await chip(f, 2).tap();
  assert.equal(await onDay(f), days[1]);
  const docked = () => stage.evaluate((e) => e.classList.contains('docked'));
  assert.ok(await until(p, docked));
  const page = await box(f.locator('#screen'));
  assert.ok(await until(p, async () => { const m = await box(stage), d = await box(f.locator(`.pday[data-day="${days[1]}"]`)); return m.top >= page.top && m.top < page.top + 24 && d.top >= m.bottom && d.top < m.bottom + 40; }), 'the map at the top, the day right under it');
  assert.ok((await f.locator('.stage-day').evaluateAll((l) => l.map((e) => e.getBoundingClientRect()).every((b) => b.width >= 44 && b.height >= 44))), 'a finger can hit a day');
  assert.ok(await f.locator('#app').evaluate((e) => e.scrollWidth <= e.clientWidth + 1), 'nothing runs off the side');
  await f.locator('#screen').evaluate((e) => { e.scrollTop = 0; });
  assert.ok(await until(p, async () => !(await docked()) && (await onDay(f)) === ''), 'away again at the top of the page');
  await p.close();
});

test('a place tapped on the map opens its plan in the list; tapped again, the map lets go of it', { skip }, async (t) => {
  if (skip) return t.skip(skip);
  const [p, f] = await open(), pin = f.locator('.lm-place', { hasText: 'Belém Tower' });
  await row(f, 'Lisbon').click();
  await until(p, async () => (await view(f)).zoom > 10);
  await pin.click();
  const item = f.locator('.plan-item[data-plan="Belém Tower"]');
  assert.equal(await item.locator('.pi-main').getAttribute('aria-expanded'), 'true');
  assert.equal(await onDay(f), await item.evaluate((e) => e.closest('.pday').dataset.day), 'on its day');
  assert.ok(await until(p, async () => { const v = await view(f); return v.zoom > 13 && near(v.at, [-9.2160, 38.6916], 0.02); }), 'close up');
  assert.ok(await until(p, async () => { const i = await box(item), l = await box(f.locator('#panel')); return i.top >= l.top - 1 && i.bottom <= l.bottom; }), 'the list shows it');
  await pin.click();
  assert.equal(await f.locator('.lm-place.focus').count(), 0);
  assert.ok(await until(p, async () => (await view(f)).zoom < 14.01), 'back to the day');
  await p.close();
});

test('a stop with nothing planned shows its city too, also one the trip only knows by its airport', { skip }, async (t) => {
  if (skip) return t.skip(skip);
  const id = await trip('Two towns', [PORTO, { place: 'Dortmund', nights: 2, airport: 'DTM' }]);
  const names = [ON_MAP, { class: 'city', name: 'Dortmund', rank: 6, lat: 51.5142, lon: 7.4653 }];
  let [p, f] = await open({ id, names });
  assert.equal(await f.locator('.stage-days').isHidden(), true, 'no days to choose from');
  assert.ok((await view(f)).zoom < 8, 'the route first');
  await row(f, 'Porto').click();
  assert.ok(await until(p, async () => { const v = await view(f); return v.zoom > 11 && near(v.at, [-8.61, 41.15]); }), 'on its river, not at the airport');
  await toTrip(f);
  await row(f, 'Dortmund').click();
  assert.ok(await until(p, async () => { const v = await view(f); return v.zoom > 11 && near(v.at, [7.4653, 51.5142]); }), 'found by its name on the map');
  assert.ok(await until(p, async () => { const pin = await box(f.locator('.lm-pin[data-stop="1"] .lm-n')), m = await box(f.locator('.stage:not(.bm)')); return Math.abs((pin.left + pin.right) / 2 - (m.left + m.right) / 2) < 30; }), 'its pin has moved there');
  assert.equal(p.failed, undefined);
  await p.close();
  [p, f] = await open({ id });                              // a map without that name: the country around the airport stays in view
  await row(f, 'Dortmund').click();
  assert.ok(await until(p, async () => { const v = await view(f); return near(v.at, [7.612, 51.518], 0.1) && v.zoom < 10; }));
  await p.close();
});

test('the card in the chat shows the city of a trip to one place, before anything is found there', { skip }, async (t) => {
  if (skip) return t.skip(skip);
  const [p, f] = await open({ id: await trip('Weekend in Porto', [PORTO]), names: [ON_MAP], card: true });
  assert.ok(await until(p, async () => { const v = await view(f); return v.zoom > 11 && near(v.at, [-8.61, 41.15]); }));
  await p.close();
});

test('"Play your days" goes from day to day and ends on the whole city; a hand on the map stops it', { skip }, async (t) => {
  if (skip) return t.skip(skip);
  const [p, f] = await open(), play = f.locator('.stage-ctl .stage-btn').first(), seen = [];
  await row(f, 'Lisbon').click();
  assert.equal(await play.getAttribute('aria-label'), 'Play your days');
  const days = await f.locator('.stage-day').evaluateAll((l) => l.slice(1).filter((e) => !/nothing on the map/.test(e.ariaLabel)).map((e) => e.dataset.day));
  await play.click();
  for (let i = 0; i < 200 && seen.at(-1) !== ''; i++) { const d = await onDay(f); if (d !== seen.at(-1)) seen.push(d); await p.waitForTimeout(100); }
  assert.deepEqual(seen, [...days, '']);
  await play.click();
  assert.ok(await until(p, async () => (await onDay(f)) === days[0]));
  const m = await f.locator('.stage:not(.bm)').boundingBox();
  await p.mouse.move(m.x + 60, m.y + 200); await p.mouse.down(); await p.mouse.move(m.x + 160, m.y + 240, { steps: 5 }); await p.mouse.up();
  assert.equal(await f.locator('.stage.playing').count(), 0);
  await p.close();
});

const row = (f, name) => f.locator('.row.stop', { hasText: name });
const click = (l) => l.evaluate((e) => e.click());          // also one scrolled out of the strip
const focus = (f) => f.locator('.lm-place.focus b').allTextContents();
// The list scrolled until a day stands right under the map, or at the top beside it
const read = (f, date) => f.locator(`.pday[data-day="${date}"]`).evaluate((e) => {
  const phone = document.getElementById('app').dataset.narrow === 'true', page = document.getElementById(phone ? 'screen' : 'panel');
  page.scrollTop += e.getBoundingClientRect().top - page.getBoundingClientRect().top - (phone ? document.querySelector('.stage:not(.bm)').offsetHeight + 20 : 12);
});

test('in a long stay the days on the map scroll too, which is not reading: all days, or a plan tapped, stay until the list is moved on', { skip }, async (t) => {
  if (skip) return t.skip(skip);
  const [p, f] = await open({ id: longer, phone: true });
  await row(f, 'Old town').tap();
  const days = await f.locator('.stage-day').evaluateAll((l) => l.slice(1).map((e) => e.dataset.day));
  assert.ok(await f.locator('.stage-days').evaluate((e) => e.scrollWidth > e.clientWidth), 'more days than the map is wide');
  await read(f, days[4]);
  assert.ok(await until(p, async () => (await onDay(f)) === days[4]));
  await click(chip(f, 0));
  await p.waitForTimeout(700);
  assert.equal(await onDay(f), '', 'the whole city, though the list is at a day');
  await f.locator('#screen').evaluate((e) => { e.scrollTop += 40; });
  assert.ok(await until(p, async () => (await onDay(f)) === days[4]), 'read again once the list is moved');
  await read(f, days[2]);
  assert.ok(await until(p, async () => (await onDay(f)) === days[2]));
  const next = f.locator(`.pday[data-day="${days[3]}"] .plan-item`).first(), name = await next.getAttribute('data-plan');
  await click(next.locator('.pi-main'));
  await p.waitForTimeout(700);
  assert.deepEqual([await onDay(f), await focus(f)], [days[3], [name]], 'the plan tapped, on its own day');
  await p.close();
});

test('"Play your days" goes through a long stay on a phone, and ends with a hand on the list or on the way back to the trip', { skip }, async (t) => {
  if (skip) return t.skip(skip);
  const [p, f] = await open({ id: longer, phone: true }), seen = [], playing = () => f.locator('.stage.playing').count();
  await row(f, 'Old town').tap();
  const days = await f.locator('.stage-day').evaluateAll((l) => l.slice(1).map((e) => e.dataset.day)), play = f.locator('.stage-ctl .stage-btn').first();
  await play.tap();
  for (let i = 0; i < 160 && seen.length < 5; i++) { const d = await onDay(f); if (d !== seen.at(-1)) seen.push(d); await p.waitForTimeout(100); }
  assert.deepEqual(seen, days.slice(0, 5), 'one after the other, though the list stays where it is');
  await f.locator('#detail').dispatchEvent('wheel', { deltaY: 40 });
  assert.equal(await playing(), 0);
  await p.close();
  const [q, g] = await open({ id: longer });
  await row(g, 'Old town').click();
  await g.locator('.stage-ctl .stage-btn').first().click();
  assert.equal(await g.locator('.stage.playing').count(), 1);
  await toTrip(g);
  assert.equal(await g.locator('.stage.playing').count(), 0);
  await q.close();
});

test('the list on its way to a day reads no other, whether it gets there or is stopped by "All"', { skip }, async (t) => {
  if (skip) return t.skip(skip);
  const [p, f] = await open({ id: await trip('A week there', [{ place: 'Old town', nights: 6, ...LISBON }]), phone: [600, 1200], still: false });
  await row(f, 'Old town').tap();
  const date = await chip(f, 5).getAttribute('data-day');
  await chip(f, 5).tap();
  await p.waitForTimeout(2000);
  assert.equal(await onDay(f), date);
  for (const [i, ms] of [[7, 120], [1, 210], [6, 300], [2, 390]]) {
    await click(chip(f, i));
    await p.waitForTimeout(ms);
    await click(chip(f, 0));
    await p.waitForTimeout(900);
    assert.equal(await onDay(f), '', `all days, ${ms} ms after day ${i}`);
  }
  await p.close();
});

test('a plan tapped on the trip\'s own page takes the map there, from the whole route', { skip }, async (t) => {
  if (skip) return t.skip(skip);
  const [p, f] = await open({ id: longer }), plan = f.locator('.pday .plan-item').first(), name = await plan.getAttribute('data-plan');
  assert.ok((await view(f)).zoom < 8, 'the route');
  await click(plan.locator('.pi-main'));
  assert.ok(await until(p, async () => (await view(f)).zoom > 14 && (await f.locator('.lm-place.now b').allTextContents())[0] === name));
  await p.close();
});

test('a finger in an old town gets the place under it, not the one next to it', { skip }, async (t) => {
  if (skip) return t.skip(skip);
  const [p, f] = await open({ id: longer, phone: true });
  await row(f, 'Old town').tap();
  assert.ok(await until(p, async () => (await view(f)).zoom > 10.4));
  for (const { name } of OLD) {
    const pin = f.locator('.lm-place', { hasText: name }), b = await pin.locator('i').boundingBox();
    await p.touchscreen.tap(b.x + b.width / 2, b.y + b.height / 2);
    assert.deepEqual(await focus(f), [name]);
    await click(chip(f, 0));
    assert.deepEqual(await focus(f), []);
  }
  await p.close();
});

test('"Whole route" lets go of the day, and zoomed out from one the route is there as well', { skip }, async (t) => {
  if (skip) return t.skip(skip);
  const [p, f] = await open({ id: longer }), pin = f.locator('.lm-pin').first();
  await row(f, 'Old town').click();
  await chip(f, 2).click();
  assert.ok(await until(p, async () => !(await pin.isVisible())), 'on a day the numbers are its places');
  await f.locator('.stage-live').evaluate((e) => e.__map.jumpTo({ zoom: 6 }));
  assert.ok(await until(p, () => pin.isVisible()));
  await chip(f, 3).click();
  await f.getByRole('button', { name: 'Show the whole route' }).click();
  assert.ok(await until(p, async () => (await view(f)).zoom < 8 && (await onDay(f)) === '' && pin.isVisible()));
  await p.close();
});

test('a region is looked at as a whole; with places in it, its days go straight to them', { skip }, async (t) => {
  if (skip) return t.skip(skip);
  const id = await trip('South and Tuscany', [{ place: 'Algarve', nights: 3, airport: 'FAO' }, { place: 'Tuscany', nights: 3, airport: 'FLR', lat: 43.45, lon: 11.1 }, PORTO]);
  await keep(id, 'Algarve', [thing('Lagos', 37.1028, -8.6730), thing('Faro', 37.0134, -7.9349), thing('Tavira', 37.1254, -7.6506)]);
  const [p, f] = await open({ id, names: [{ class: 'village', name: 'Casole', lat: 43.44, lon: 11.05 }, { class: 'town', name: 'Faro', lat: 37.0194, lon: -7.9322 }] });
  await row(f, 'Tuscany').click();
  assert.ok(await until(p, async () => { const v = await view(f); return near(v.at, [11.1, 43.45]) && Math.abs(v.zoom - 9.2) < 0.1; }), 'not the streets of whatever is in its middle');
  await toTrip(f);
  await row(f, 'Algarve').click();
  const zooms = [];
  for (const i of [1, 2, 3]) { await chip(f, i).click(); for (let k = 0; k < 6; k++) { zooms.push((await view(f)).zoom); await p.waitForTimeout(100); } }
  assert.ok(Math.min(...zooms) > 9, `no look around for its name first: ${zooms.map((z) => z.toFixed(1)).join(' ')}`);
  await p.close();
});

test('a city whose tiles fail for a moment is not taken for a region from then on', { skip }, async (t) => {
  if (skip) return t.skip(skip);
  let broken = false;
  const id = await trip('Berlin and Porto', [{ place: 'Berlin', nights: 3, airport: 'BER', lat: 52.52, lon: 13.405 }, PORTO]);
  const [p, f] = await open({ id, names: [ON_MAP, { class: 'city', name: 'Berlin', rank: 2, lat: 52.5174, lon: 13.3951, from: 9 }], before: (url) => !(broken && /\/t\/(9|1\d)\//.test(url)) });
  broken = true;
  await row(f, 'Berlin').click();
  await p.waitForTimeout(2500);
  assert.ok((await view(f)).zoom > 11.5, 'no names there, but not for sure');
  broken = false;
  await toTrip(f);
  await row(f, 'Porto').click();
  assert.ok(await until(p, async () => near((await view(f)).at, [-8.61, 41.15])));
  await toTrip(f);
  await row(f, 'Berlin').click();
  assert.ok(await until(p, async () => { const v = await view(f); return v.zoom > 11.5 && near(v.at, [13.405, 52.52]); }));
  await p.close();
});

test('the theme changing while the map looks for a city by its name, or the host saying anything else, leaves the map alone: it looks the same by day and by night', { skip }, async (t) => {
  if (skip) return t.skip(skip);
  let slow = false, styles = 0;
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const [p, f] = await open({ id: await trip('Two towns by day and night', [PORTO, { place: 'Dortmund', nights: 2, airport: 'DTM' }]), still: false, names: [ON_MAP, { class: 'city', name: 'Dortmund', rank: 6, lat: 51.5142, lon: 7.4653, from: 7 }],
    before: async (url) => { if (/\.pbf/.test(url)) return; styles += 1; if (slow) await wait(700); } });
  const was = styles;
  await p.evaluate(() => window.__bridge.sendHostContextChange({ containerDimensions: { width: 1280, height: 850 } }));
  await p.waitForTimeout(500);
  assert.equal(styles, was);
  slow = true;
  await row(f, 'Dortmund').click();
  await p.waitForTimeout(200);
  await f.locator('html').evaluate((e) => { e.dataset.theme = 'dark'; });
  assert.ok(await until(p, async () => { const v = await view(f); return v.zoom > 11 && near(v.at, [7.4653, 51.5142]); }), 'found all the same');
  assert.equal(styles, was);
  await p.close();
});

test('two stops around one airport are a route, not a city', { skip }, async (t) => {
  if (skip) return t.skip(skip);
  const [p, f] = await open({ id: await trip('Ruhr', [{ place: 'Unna', nights: 2, airport: 'DTM' }, { place: 'Schwerte', nights: 2, airport: 'DTM' }]) });
  assert.deepEqual(await f.locator('.tb-part b').allTextContents(), ['Unna', 'Schwerte'], 'both on the bar');
  assert.ok((await view(f)).zoom <= 9.01);
  await p.close();
});

test('on a phone on its side the map stays where it is, and the list too', { skip }, async (t) => {
  if (skip) return t.skip(skip);
  const [p, f] = await open({ id: longer, phone: [667, 375] });
  await click(row(f, 'Old town'));
  const at = () => f.locator('#screen').evaluate((e) => e.scrollTop), was = await at();
  await click(chip(f, 2));
  await p.waitForTimeout(400);
  assert.equal(await onDay(f), await chip(f, 2).getAttribute('data-day'));
  assert.deepEqual([await at(), await f.locator('.stage.docked').count()], [was, 0]);
  await read(f, await onDay(f));
  await p.waitForTimeout(300);
  assert.equal(await f.locator('.stage.docked').count(), 0, 'nor over the days when they are read');
  await p.close();
});

test('the map\'s credit stays open on the card in the chat, where the button for it can\'t be pressed', { skip }, async (t) => {
  if (skip) return t.skip(skip);
  const [p, f] = await open({ card: true });
  await p.waitForTimeout(6800);
  assert.equal(await f.locator('.maplibregl-ctrl-attrib-inner', { hasText: 'OpenStreetMap' }).isVisible(), true);
  await p.close();
});

test('without the real map there are no days on it and no numbers in the list', { skip }, async (t) => {
  if (skip) return t.skip(skip);
  const [p, f] = await open({ tiles: false });
  await f.locator('.pday').first().waitFor({ state: 'attached' });
  assert.equal(await f.locator('.stage-days').isHidden(), true);
  assert.equal(await f.locator('.pi-n').first().evaluate((e) => getComputedStyle(e).visibility), 'hidden');
  assert.equal(await f.locator('.stage-svg').isVisible(), true);
  assert.equal(p.failed, undefined);
  await p.close();
});
