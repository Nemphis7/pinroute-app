// What to see, on the card in the chat: the things found for a place as photos in a row and as numbered pins on its map.
// A tap says "I want that" and is saved at once; the planner's stop screen then goes what to see, where to stay, the days.
// Runs in the stand-in host; skipped where Playwright is missing. The tile server is never reached: it is refused, and the
// drawn map stands in, or it answers with a small style of its own, and the live map draws that.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { build } from 'esbuild';
import { startServer, connect, START, addDays, toTrip } from './helpers.mjs';

let chromium = null;
try { ({ chromium } = createRequire(import.meta.url)('playwright')); } catch { /* optional */ }
const skip = !chromium && 'Playwright not installed';

let srv, client, browser, tripId;
const call = async (name, args) => (await client.callTool({ name, arguments: args })).structuredContent;
const thing = (name, lat, lon, kind = 'activity') => ({ name, kind, area: 'Centre', why: `${name}, worth it.`, source_url: 'https://example.com/a', lat, lon });
const picksOf = async (place) => (await call('get_local_picks', { place })).picks;
const until = async (p, ok) => { for (let i = 0; i < 40 && !(await ok()); i++) await p.waitForTimeout(100); return ok(); };

before(async () => {
  if (!chromium) return;
  const hostJs = (await build({ entryPoints: [new URL('./host/host.js', import.meta.url).pathname], bundle: true, format: 'iife', platform: 'browser', write: false })).outputFiles[0].text;
  srv = await startServer((app) => {
    app.get('/__host', (req, res) => res.type('html').send('<!doctype html><meta charset="utf-8"><body style="margin:0"><script src="/__host.js"></script>'));
    app.get('/__host.js', (req, res) => res.type('js').send(hostJs));
  }, { MAP_TILES: 'on' });
  client = await connect(srv.url);
  tripId = (await call('create_trip', { name: 'Portugal', start: addDays(START, 20), adults: 2, stops: [{ place: 'Porto', nights: 3, airport: 'OPO', lat: 41.15, lon: -8.61 }, { place: 'Lisbon', nights: 4, airport: 'LIS', lat: 38.72, lon: -9.14 }] })).trip.id;
  browser = await chromium.launch();
});
after(async () => { await browser?.close(); await client?.close(); srv?.server.close(); });

// A style with one patch of land the size of the world: enough for the live map to have drawn something
const STYLE = { version: 8, sources: { land: { type: 'geojson', data: { type: 'Feature', properties: {}, geometry: { type: 'Polygon', coordinates: [[[-179, -80], [179, -80], [179, 80], [-179, 80], [-179, -80]]] } } } },
  layers: [{ id: 'background', type: 'background', paint: { 'background-color': '#cdddd8' } }, { id: 'land', type: 'fill', source: 'land', paint: { 'fill-color': '#f4f1e8' } }] };

async function open({ phone = false, tiles = false, id = tripId } = {}) {
  const p = await browser.newPage(phone ? { viewport: { width: 390, height: 844 }, hasTouch: true } : { viewport: { width: 1200, height: 900 } });
  p.on('pageerror', (e) => console.error('page error:', e.message));
  await p.route('https://tiles.openfreemap.org/**', (r) => (tiles ? r.fulfill({ json: STYLE, headers: { 'access-control-allow-origin': '*' } }) : r.abort()));
  await p.goto(`${srv.base}/__host`);
  await p.evaluate(([u, id, o]) => window.startHost(u, { trip_id: id }, 'light', o), [srv.url, id, phone ? { inline: [390, 800], full: [390, 844] } : { inline: [760, 800], full: [1200, 900] }]);
  const f = p.frameLocator('#planner');
  await f.getByRole('button', { name: 'Open planner' }).waitFor();
  return [p, f];
}

test('nothing found yet: the card shows the map of the route and no photo row', { skip }, async () => {
  const [p, f] = await open();
  assert.ok(await f.locator('#card-map').isVisible());
  assert.ok(await f.locator('#see').isHidden());
  assert.equal(await f.locator('#app svg.map').count(), 1, 'one map on the card, not two');
  assert.equal(await f.locator('#strip .seg.on').count(), 0, 'about the whole route, so no stop is marked');
  await p.close();
});

test('a tap on a photo in the chat says "I want that", a second takes it back, and the assistant hears it', { skip }, async () => {
  await call('save_local_picks', { place: 'Porto', picks: [thing('Ribeira', 41.1406, -8.6110)] });
  await new Promise((r) => { setTimeout(r, 20); });
  await call('save_local_picks', { place: 'Lisbon', picks: [thing('Alfama', 38.7118, -9.1300), thing('Belém Tower', 38.6916, -9.2160, 'view'), thing('LX Factory', 38.7035, -9.1786), thing('A Cevicheria', 38.7156, -9.1484, 'food')] });
  for (const phone of [true, false]) {
    const [p, f] = await open({ phone });
    const row = f.locator('#see'), tile = (name) => row.getByRole('button', { name: `I want to see ${name}` });
    await tile('Alfama').waitFor();
    assert.equal(await row.locator('.see-head b').textContent(), 'What do you want to see in Lisbon?', 'the place found last, not the first stop');
    assert.deepEqual(await row.locator('.see-t b').allTextContents(), ['Alfama', 'Belém Tower', 'LX Factory'], 'no places to eat');
    const box = await tile('Alfama').boundingBox();
    assert.ok(box.width >= 44 && box.height >= 44, 'a finger can hit it');
    await tile('Alfama').click();
    assert.equal(await tile('Alfama').getAttribute('aria-pressed'), 'true', 'at once');
    await tile('LX Factory').click();
    assert.equal(await row.locator('.see-head .small').textContent(), '2 wanted');
    assert.ok(await until(p, async () => (await picksOf('Lisbon')).filter((x) => x.status === 'keep').length === 2), 'saved');
    assert.ok(await until(p, () => p.evaluate(() => /want to see in Lisbon.*: Alfama, LX Factory\. Not chosen \(yet\): Belém Tower\./.test(window.__context.at(-1)?.content[0].text || ''))), 'the assistant hears what is wanted and what is not');
    await tile('LX Factory').click();
    assert.equal(await tile('LX Factory').getAttribute('aria-pressed'), 'false');
    assert.ok(await until(p, async () => (await picksOf('Lisbon')).filter((x) => x.status === 'keep').map((x) => x.name).join() === 'Alfama'), 'taken back');
    assert.ok(await f.locator('#app').evaluate((e) => e.scrollWidth <= e.clientWidth + 1), 'nothing runs off the side');
    await tile('Alfama').click();
    assert.ok(await until(p, async () => (await picksOf('Lisbon')).every((x) => !x.status)));
    await p.close();
  }
});

test('a tap that cannot be saved goes back, with a word on why', { skip }, async () => {
  const [p, f] = await open();
  await p.route(srv.url, (r) => (/"plan_local_picks"/.test(r.request().postData() || '') ? r.abort() : r.fallback()));
  const tile = f.locator('#see').getByRole('button', { name: 'I want to see Alfama' });
  await tile.click();
  assert.equal(await tile.getAttribute('aria-pressed'), 'true');
  assert.ok(await until(p, async () => (await tile.getAttribute('aria-pressed')) === 'false'), 'not shown as wanted when it is not saved');
  assert.ok(await f.locator('#error').isVisible());
  await p.close();
});

test('the card\'s map opens the planner at that place, where what to see comes before where to stay', { skip }, async () => {
  const [p, f] = await open({ phone: true });
  assert.equal(await f.locator('.stage').evaluate((e) => e.inert), true, 'on the card the map is for looking: a finger on it scrolls the chat');
  await f.getByRole('button', { name: 'Open the map' }).click();
  await f.locator('#app[data-layout="app"]').waitFor();
  assert.equal(await f.locator('.detail h2').textContent(), 'Lisbon');
  assert.equal(await f.locator('.stage:not(.bm)').evaluate((e) => e.inert || e.classList.contains('still')), false, 'in the planner it moves again');
  const y = async (sel) => (await f.locator(sel).first().boundingBox()).y;
  assert.ok(await y('.detail .pickdeck') < await y('.detail .stay'), 'what to see, then where to stay');
  await p.close();
});

test('the drawn map on the card is back on the trip after it was dragged away in the planner', { skip }, async () => {
  const [p, f] = await open();
  const view = () => f.locator('.stage-svg').evaluate((e) => e.getAttribute('viewBox').split(' ').map(Number));
  const same = (a, b) => a.every((n, i) => Math.abs(n - b[i]) < 1);
  await p.waitForTimeout(1800);                             // the first flight has landed
  const start = await view();
  await f.getByRole('button', { name: 'Open planner' }).click();
  await f.locator('#app[data-layout="app"]').waitFor();
  const b = await f.locator('.stage:not(.bm)').boundingBox();
  await p.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
  await p.mouse.down(); await p.mouse.move(b.x + 40, b.y + 60, { steps: 6 }); await p.mouse.up();
  await f.getByRole('button', { name: 'Back to chat' }).click();
  await f.locator('#card-map .stage.still').waitFor();
  assert.ok(await until(p, async () => same(await view(), start)), 'the same view as before');
  await p.close();
});

test('the live map: numbered pins as on the photos, the wanted one marked, let go when the card scrolls away', { skip }, async (t) => {
  const [p, f] = await open({ tiles: true });
  if (!(await p.evaluate(() => !!document.createElement('canvas').getContext('webgl2')))) { await p.close(); return t.skip('no WebGL here'); }
  await f.locator('#card-map .stage.live').waitFor();
  const pins = f.locator('#card-map .lm-place');
  assert.deepEqual((await pins.locator('i').allTextContents()).sort(), ['1', '2', '3']);
  // every pin sits on the card's map, and where its place is, however the map is turned
  const box = await f.locator('#card-map').boundingBox(), at = async (n) => { const b = await pins.filter({ hasText: n }).boundingBox(); return [b.x + b.width / 2, b.y + b.height / 2]; };
  assert.ok(await until(p, async () => { for (const n of ['Alfama', 'Belém Tower', 'LX Factory']) { const [x, y] = await at(n); if (x < box.x || x > box.x + box.width || y < box.y || y > box.y + box.height) return false; } return true; }), 'all in view');
  for (const [n, lat, lon] of [['Alfama', 38.7118, -9.13], ['Belém Tower', 38.6916, -9.216]]) {
    const off = async () => { const [x, y] = await at(n), to = await f.locator('#card-map .stage-live').evaluate((e, c) => { const r = e.getBoundingClientRect(), q = e.__map.project(c); return [r.left + q.x, r.top + q.y]; }, [lon, lat]); return Math.hypot(x - to[0], y - to[1]); };
    assert.ok(await until(p, async () => (await off()) < 40), `${n} on its own place: ${Math.round(await off())} px off`);
  }
  const tile = f.locator('#see').getByRole('button', { name: 'I want to see Belém Tower' });
  await tile.click();
  assert.deepEqual(await f.locator('#card-map .lm-place.want b').allTextContents(), ['Belém Tower']);
  await tile.click();
  assert.equal(await f.locator('#card-map .lm-place.want').count(), 0);
  // scrolled far away, and back
  await p.evaluate(() => { const s = document.createElement('div'); s.style.height = '6000px'; document.body.append(s); window.scrollTo(0, 5000); });
  await f.locator('#card-map .stage:not(.live)').waitFor({ state: 'attached' });
  assert.equal(await f.locator('#card-map canvas').count(), 0, 'no live map kept for a card nobody sees');
  await p.evaluate(() => window.scrollTo(0, 0));
  await f.locator('#card-map .stage.live').waitFor();
  // to the planner and back: the map credit is still there after a drag
  await f.getByRole('button', { name: 'Open the map' }).click();
  await f.locator('#app[data-layout="app"] .stage.live').waitFor();
  const b = await f.locator('.stage.live').boundingBox();
  await p.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
  await p.mouse.down(); await p.mouse.move(b.x + 60, b.y + 80, { steps: 6 }); await p.mouse.up();
  await f.getByRole('button', { name: 'Back to chat' }).click();
  await f.locator('#card-map .stage.live').waitFor();
  assert.equal(await f.locator('#card-map .maplibregl-ctrl-attrib-inner').evaluate((e) => getComputedStyle(e).display), 'block');
  assert.ok(await until(p, async () => { const c = await f.locator('#card-map').boundingBox(), [x, y] = await at('Alfama'); return x > c.x && x < c.x + c.width && y > c.y && y < c.y + c.height; }), 'and it shows the town again');
  await p.close();
});

test('a trip without dates shows what was found too, and a trip that is over does not ask any more', { skip }, async () => {
  const was = tripId;
  try {
    await call('plan_new_trip', { reset: true, country: 'Portugal', adults: 2, wishes: '4 days in Lisbon', min_nights: 3, max_nights: 3 });
    tripId = (await call('start_trip_without_flights', {})).trip.id;
    let [p, f] = await open();
    await f.locator('#see').getByRole('button', { name: 'I want to see Alfama' }).waitFor();
    await p.close();
    tripId = (await call('create_trip', { name: 'Back then', start: addDays(new Date().toISOString().slice(0, 10), -30), adults: 2, stops: [{ place: 'Lisbon', nights: 4, airport: 'LIS', lat: 38.72, lon: -9.14 }] })).trip.id;
    [p, f] = await open();
    assert.ok(await f.locator('#see').isHidden());
    await p.close();
  } finally { tripId = was; }
});

test('arrivals play once: a tap on a photo, on Keep or on a stop leaves the rest of the page still', { skip }, async () => {
  await call('save_local_picks', { place: 'Lisbon', picks: ['Alfama', 'Belém Tower', 'LX Factory', 'Graça', 'Chiado', 'Estrela'].map((n, i) => thing(n, 38.70 + i / 300, -9.13 - i / 100)) });
  // The most any of them fades from one frame to the next, and what starts from the beginning, while something is done
  const watch = (f, sel) => f.locator('#app').evaluate((e, q) => {
    const w = window.__seen = { fell: 0, arrivals: [] }, last = [];
    document.addEventListener('animationstart', (ev) => { if (!ev.elapsedTime && !/pulse|drift/.test(ev.animationName)) w.arrivals.push(ev.animationName); }, true);
    const look = () => { document.querySelectorAll(q).forEach((x, i) => { const o = Number(getComputedStyle(x).opacity); w.fell = Math.max(w.fell, (last[i] ?? 0) - o); last[i] = o; }); requestAnimationFrame(look); };
    look();
  }, sel);
  const seen = (f) => f.locator('#app').evaluate(() => window.__seen);
  const kept = async (name) => (await picksOf('Lisbon')).some((x) => x.name === name && x.status === 'keep');
  const animation = (l) => l.first().evaluate((e) => getComputedStyle(e).animationName);
  // On the card: once while the strip still comes in, then with everything in place; past the save, which draws again
  for (const [phone, tiles, soon, later] of [[true, false, 'Alfama', 'Belém Tower'], [false, true, 'LX Factory', 'Graça']]) {
    const [p, f] = await open({ phone, tiles }), tile = (name) => f.locator('#see').getByRole('button', { name: `I want to see ${name}` });
    assert.equal(await animation(f.locator('#strip .seg i')), 'grow', 'the strip arrives when the card opens');
    await watch(f, '#strip .seg i');
    await tile(soon).evaluate((e) => e.click());
    assert.ok(await until(p, () => kept(soon)), 'saved');
    if (tiles) await f.locator('#card-map .stage.live .lm-place').first().waitFor();
    await p.waitForTimeout(2200);
    assert.ok((await seen(f)).fell < 0.01, 'one that is coming in goes on, it does not start again');
    await watch(f, tiles ? '#strip .seg i, #card-map .lm-place i' : '#strip .seg i, #card-map .pin-s');
    await tile(later).click();
    assert.ok(await until(p, () => kept(later)), 'saved');
    await p.waitForTimeout(500);
    assert.deepEqual(await seen(f), { fell: 0, arrivals: [] }, 'nothing fades out and comes back');
    await p.close();
  }
  for (const phone of [true, false]) {
    const [p, f] = await open({ phone });
    await f.getByRole('button', { name: 'Open planner' }).click();
    await f.locator('#panes').waitFor();
    await f.locator('.row.stop').nth(1).click();
    await f.locator('#detail .pday').first().waitFor();
    assert.equal(await animation(f.locator('#detail .pday')), 'rise', 'the days arrive with their stop');
    await p.waitForTimeout(2200);
    await watch(f, '.stage .pin-s, #detail > *, #detail .content, #detail .pday, #detail .guide');
    await f.locator('#detail .round.yes').click();
    await p.waitForTimeout(900);
    const { fell, arrivals } = await seen(f);
    assert.equal(fell, 0, 'the page stays as it is while one thing on it is kept');
    assert.ok(!arrivals.some((a) => /grow|ring|drop/.test(a)), arrivals.join());
    // Back to the trip and to another stop: its page comes in, the pins on the map are there already
    await watch(f, '.stage .pin-s');
    await toTrip(f);
    await f.locator('.row.stop').nth(0).click();
    assert.ok(await until(p, async () => /Porto/.test(await f.locator('#detail').textContent())));
    await p.waitForTimeout(500);
    assert.equal((await seen(f)).fell, 0);
    await p.close();
  }
});

test('the live map on a phone: the names of close areas keep clear of each other and of the numbers', { skip }, async (t) => {
  const v = await call('create_trip', { name: 'Paris', start: addDays(START, 40), adults: 2, stops: [{ place: 'Paris', nights: 4, airport: 'CDG', lat: 48.8566, lon: 2.3522 }] });
  await call('set_hotel_prefs', { trip_id: v.trip.id, place: 'Paris', areas: [['Saint-Germain-des-Prés', 48.8539, 2.3338], ['Le Marais', 48.859, 2.3622], ['Bastille', 48.8532, 2.3692]].map(([name, lat, lon]) => ({ name, why: 'Good food', lat, lon })) });
  const [p, f] = await open({ phone: true, tiles: true, id: v.trip.id });
  if (!(await p.evaluate(() => !!document.createElement('canvas').getContext('webgl2')))) { await p.close(); return t.skip('no WebGL here'); }
  await f.locator('#card-map .stage.live .lm-place.label').first().waitFor();
  const look = () => f.locator('#card-map .lm-place.label').evaluateAll((l) => l.map((e) => { const b = e.querySelector('b'), r = (x) => { const c = x.getBoundingClientRect(); return [c.left, c.top, c.right, c.bottom].map(Math.round); };
    return { name: b.textContent, shown: Number(getComputedStyle(b).opacity), label: r(b), pin: r(e) }; }));
  let was = '', now = await look();
  assert.ok(await until(p, async () => { was = JSON.stringify(now); await p.waitForTimeout(250); now = await look(); return JSON.stringify(now) === was; }), 'the map has come to rest');
  assert.deepEqual(now.map((a) => [a.name, a.shown]), [['Saint-Germain-des-Prés', 1], ['Le Marais', 1], ['Bastille', 1]], 'there is room for all three');
  const hit = (a, b) => a[0] < b[2] && b[0] < a[2] && a[1] < b[3] && b[1] < a[3];
  for (const a of now) for (const b of now) if (a !== b) assert.ok(!hit(a.label, b.label) && !hit(a.label, b.pin), `${a.name} is not over ${b.name}: ${JSON.stringify(now)}`);
  const map = await f.locator('#card-map').boundingBox();
  for (const a of now) assert.ok(a.label[0] >= map.x && a.label[2] <= map.x + map.width, `${a.name} is on the map in full`);
  await p.close();
});
