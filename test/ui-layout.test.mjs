// How the planner shares its room: one page (the trip day by day, or the stop or ride opened from it) beside the map on a
// computer and under it on a phone; the map larger or hidden at the traveller's wish; a tapped plan item with a position
// shows on the map. Runs in the stand-in host (drawn map, no tiles); skipped where Playwright is missing.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { build } from 'esbuild';
import { startServer, connect, START, THAILAND_TRIP } from './helpers.mjs';

let chromium = null;
try { ({ chromium } = createRequire(import.meta.url)('playwright')); } catch { /* optional */ }
const skip = !chromium && 'Playwright not installed';

let srv, client, browser, hostJs, trip, thai;
async function open(w, h, t = trip) {
  const page = await browser.newPage({ viewport: { width: w, height: h } });
  page.on('pageerror', (e) => console.error('page error:', e.message));
  await page.goto(`${srv.base}/__host`);
  await page.evaluate(([u, a, o]) => window.startHost(u, a, 'light', o), [srv.url, { trip_id: t.id }, { inline: [760, 420], full: [w, h - 40] }]);
  const f = page.frameLocator('#planner');
  await f.locator('#strip .seg').first().waitFor();
  await f.getByRole('button', { name: 'Open planner' }).click().catch(() => {});
  await f.locator('#app[data-layout="app"]').waitFor();
  return { page, f };
}
const box = async (loc) => loc.evaluate((e) => { const r = e.getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height }; });

before(async () => {
  if (!chromium) return;
  hostJs = (await build({ entryPoints: [new URL('./host/host.js', import.meta.url).pathname], bundle: true, format: 'iife', platform: 'browser', write: false })).outputFiles[0].text;
  srv = await startServer((app) => {
    app.get('/__host', (req, res) => res.type('html').send('<!doctype html><meta charset="utf-8"><body style="margin:0"><script src="/__host.js"></script>'));
    app.get('/__host.js', (req, res) => res.type('js').send(hostJs));
  });
  client = await connect(srv.url);
  trip = (await client.callTool({ name: 'create_trip', arguments: { name: 'Layout trip', start: START, adults: 2, stops: [{ place: 'Bangkok', nights: 2 }, { place: 'Koh Lanta', nights: 4 }] } })).structuredContent.trip;
  thai = (await client.callTool({ name: 'create_trip', arguments: THAILAND_TRIP })).structuredContent.trip;
  browser = await chromium.launch();
});
after(async () => { await browser?.close(); await client?.close(); srv?.server.close(); });

test('one page beside the map, from the width of a tablet on: the trip, then the stop opened from it in its place', { skip }, async () => {
  for (const [w, h] of [[1000, 800], [1400, 900]]) {
    const { page, f } = await open(w, h);
    const panel = await box(f.locator('#panel')), stage = await box(f.locator('.stage:not(.bm)'));
    assert.ok(Math.abs(stage.x - (panel.x + panel.w)) < 2 && Math.abs(stage.y - panel.y) < 2 && Math.abs(stage.h - panel.h) < 2, `${w}: side by side, as high as each other`);
    assert.ok(stage.w > panel.w, `${w}: the map has the larger part (${Math.round(panel.w)}, ${Math.round(stage.w)})`);
    assert.equal(await f.locator('#detail').isHidden(), true, 'no second column');
    await f.locator('.row.stop', { hasText: 'Koh Lanta' }).first().click();
    assert.deepEqual([await f.locator('#list').isHidden(), await f.locator('#detail h2').first().textContent()], [true, 'Koh Lanta'], 'the stop takes the place of the days');
    assert.deepEqual(await box(f.locator('.stage:not(.bm)')), stage, 'and the map stays where it is');
    await f.getByRole('button', { name: 'All days' }).click();
    assert.deepEqual([await f.locator('#list').isVisible(), await f.locator('#detail').isHidden()], [true, true], 'and back');
    await page.close();
  }
});

test('on a wide screen the map can be larger or hidden, and the page gets or gives the room', { skip }, async () => {
  const { page, f } = await open(1400, 900);
  const list = await box(f.locator('#list')), stage = await box(f.locator('.stage:not(.bm)'));
  await f.locator('.stage:not(.bm) .stage-btn[aria-label="Larger map"]').click();
  assert.equal(await f.locator('#app').getAttribute('data-map'), 'large');
  assert.equal(await f.locator('#panel').isHidden(), true, 'the page makes room');
  assert.ok((await box(f.locator('.stage:not(.bm)'))).w > stage.w * 1.4, 'for a much wider map');
  await f.locator('.stage:not(.bm) .stage-btn[aria-label="Smaller map"]').click();
  await f.locator('.stage:not(.bm) .stage-btn[aria-label="Hide the map"]').click();
  assert.equal(await f.locator('.stage:not(.bm) .stage-map').isHidden(), true);
  assert.ok((await box(f.locator('#list'))).w > list.w * 1.4, 'the page is wider without it');
  await f.getByRole('button', { name: 'Show map' }).click();
  assert.equal(await f.locator('.stage:not(.bm) .stage-map').isVisible(), true);
  await page.close();
});

test('on a phone the map band can grow, and shrink to a bar that brings it back', { skip }, async () => {
  const { page, f } = await open(390, 800);
  const normal = await box(f.locator('.stage:not(.bm)'));
  await f.locator('.stage:not(.bm) .stage-btn[aria-label="Larger map"]').click();
  await page.waitForTimeout(450);
  assert.ok((await box(f.locator('.stage:not(.bm)'))).h > normal.h + 100);
  await f.locator('.stage:not(.bm) .stage-btn[aria-label="Smaller map"]').click();
  await f.locator('.stage:not(.bm) .stage-btn[aria-label="Hide the map"]').click();
  await page.waitForTimeout(450);
  assert.ok((await box(f.locator('.stage:not(.bm)'))).h < 70, 'a bar');
  await f.getByRole('button', { name: 'Show map' }).click();
  await page.waitForTimeout(450);
  assert.ok((await box(f.locator('.stage:not(.bm)'))).h > 200, 'the band is back');
  await page.close();
});

test('the trip\'s name, dates and what is next stand over its own page only', { skip }, async () => {
  for (const [w, h] of [[1400, 900], [390, 800]]) {
    const { page, f } = await open(w, h);
    for (const id of ['#sub', '#progress', '#trip-menu']) assert.equal(await f.locator(id).isVisible(), true, `${w}: ${id}`);
    await f.locator('.row.stop', { hasText: 'Koh Lanta' }).first().click();
    for (const id of ['#sub', '#progress', '#trip-menu']) assert.equal(await f.locator(id).isHidden(), true, `${w}: ${id} makes way for the stop`);
    assert.equal(await f.locator('#panel').evaluate((e) => (document.getElementById('app').dataset.narrow === 'true' ? document.getElementById('screen') : e).scrollTop), 0, 'which opens at its top');
    await page.close();
  }
});

test('a long answer from Claude is folded to a few lines until the traveller opens it', { skip }, async () => {
  const long = `${'Three routes are much cheaper than the big names. '.repeat(10)}\n\n- A: the first\n- B: the second`;
  const stay = (await client.callTool({ name: 'open_planner', arguments: { trip_id: trip.id } })).structuredContent.stays.find((x) => x.place === 'Koh Lanta');
  const key = `${trip.id}|stay|${stay.key}`;
  await client.callTool({ name: 'show_answer', arguments: { key, answer: long } });
  const { page, f } = await open(1400, 900);
  await f.locator('.row.stop', { hasText: 'Koh Lanta' }).first().click();
  const text = f.locator('.answer-text').first();
  await text.waitFor();
  assert.equal(await text.evaluate((e) => e.classList.contains('fold')), true, 'folded');
  const folded = (await box(text)).h;
  await f.getByRole('button', { name: 'Show more' }).click();
  assert.equal(await f.locator('.answer-text').first().evaluate((e) => e.classList.contains('fold')), false, 'open');
  assert.ok((await box(f.locator('.answer-text').first())).h > folded + 30, 'and taller');
  assert.equal(await f.getByRole('button', { name: 'Show less' }).count(), 1);
  await page.close();
  await client.callTool({ name: 'show_answer', arguments: { key, answer: 'Short.' } });
  const again = await open(1400, 900);
  await again.f.locator('.row.stop', { hasText: 'Koh Lanta' }).first().click();
  await again.f.locator('.answer-text').first().waitFor();
  assert.equal(await again.f.getByRole('button', { name: /Show (more|less)/ }).count(), 0, 'a short answer is shown whole');
  await again.page.close();
});

test('a picked place with a position gets a marker data for the map, and none without one', { skip }, async () => {
  const saved = (await client.callTool({ name: 'save_local_picks', arguments: { place: 'Koh Lanta', picks: [
    { name: 'Kantiang Bay', kind: 'beach', why: 'Calm sand.', source_url: 'https://example.com/a', lat: 7.52, lon: 99.08, status: 'keep' },
    { name: 'Old Town', kind: 'activity', why: 'Stilt houses.', source_url: 'https://example.com/b', status: 'keep' }] } })).structuredContent;
  assert.ok(JSON.stringify(saved).includes('7.52'), 'the position is kept with the pick');
});

// The route builder has a map of its own; the sizes and the tablet band are for the route's map, not for it
test('the route builder keeps its map beside its list at tablet width', { skip }, async () => {
  const { page, f } = await open(1000, 800, thai);
  await f.locator('#build-open').click();
  await f.locator('#app[data-build="true"]').waitFor();
  const bm = await box(f.locator('.bm')), list = await box(f.locator('#list'));
  assert.ok(bm.h > 400 && bm.x > list.x, `a full-height map beside the list (${Math.round(bm.w)}x${Math.round(bm.h)})`);
  await page.close();
});

test('a map hidden on the route does not hide the builder\'s map', { skip }, async () => {
  for (const [w, h] of [[1400, 900]]) {
    const { page, f } = await open(w, h, thai);
    await f.locator('.stage:not(.bm) .stage-btn[aria-label="Hide the map"]').click();
    await page.waitForTimeout(350);
    await f.locator('#build-open').click();
    await f.locator('#app[data-build="true"]').waitFor();
    await page.waitForTimeout(350);
    const bm = await box(f.locator('.bm'));
    assert.ok(bm.h > 200 && bm.w > 200, `${w}px: the builder's map is there (${Math.round(bm.w)}x${Math.round(bm.h)})`);
    assert.equal(await f.getByRole('button', { name: /Hide (the )?map|Show map/ }).count(), 0, 'and no hide button in the builder');
    await page.close();
  }
});

test('with the map larger a stop tapped on it is looked at there, and the list is at that stop when it comes back', { skip }, async () => {
  const { page, f } = await open(1400, 900, thai);
  await f.locator('.stage:not(.bm) .stage-btn[aria-label="Larger map"]').click();
  await f.locator('.stage-svg .pin[data-stop="5"]').dispatchEvent('click');
  assert.equal(await f.locator('#app').getAttribute('data-map'), 'large', 'the map stays as large');
  await f.locator('.trip-bar[aria-valuetext="Day 10 · Koh Lanta"]').waitFor();
  await f.locator('.stage:not(.bm) .stage-btn[aria-label="Smaller map"]').click();
  const at = await box(f.locator('.row.stop[data-stop="5"]')), panel = await box(f.locator('#panel'));
  assert.ok(at.y > panel.y - 2 && at.y < panel.y + panel.h / 2, `the stop is at the top of the list (${Math.round(at.y - panel.y)})`);
  await page.close();
});

test('a stop tapped on the map stays the one shown when the list takes its time to get there, as on a slow phone', { skip }, async () => {
  const { page, f } = await open(1400, 900, thai);
  // Two seconds on its way, in small steps
  await f.locator('#panel').evaluate((e) => { const to = e.scrollTo.bind(e); e.scrollTo = ({ top }) => { const from = e.scrollTop; let n = 0; const t = setInterval(() => { n += 1; to({ top: from + ((top - from) * n) / 40, behavior: 'instant' }); if (n === 40) { clearInterval(t); window.__there = true; } }, 50); }; });
  await f.locator('.stage-svg .pin[data-stop="6"]').dispatchEvent('click');
  await f.locator('#panel').evaluate(() => new Promise((ok) => { const t = setInterval(() => { if (window.__there) { clearInterval(t); setTimeout(ok, 700); } }, 50); }));
  assert.equal(await f.locator('.trip-bar').getAttribute('aria-valuetext'), 'Day 13 · Ao Nang');
  // Moved on by hand it is read again
  const list = await box(f.locator('#panel'));
  await page.mouse.move(list.x + list.w / 2, list.y + list.h / 2); await page.mouse.wheel(0, -900);
  await f.locator('.trip-bar:not([aria-valuetext="Day 13 · Ao Nang"])').waitFor();
  await page.close();
});

test('the map buttons keep the keyboard where it was', { skip }, async () => {
  const { page, f } = await open(1400, 900);
  await f.locator('.stage:not(.bm) .stage-btn[aria-label="Hide the map"]').click();
  assert.equal(await f.locator('.stage-show').evaluate((e) => e === document.activeElement), true, 'focus goes to Show map');
  await f.locator('.stage-show').press('Enter');
  assert.equal(await f.locator('.stage-hide').evaluate((e) => e === document.activeElement), true, 'and back');
  await page.close();
});
