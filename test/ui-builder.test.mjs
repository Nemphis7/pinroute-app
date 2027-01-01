// Building the route on the map: tapping a place adds it where it fits best and saves the route, the legs between the
// stops show as flight, ferry or road, a stop can move, change its nights or go, Claude can add places to tap, and Done
// goes back to the route. Skipped where Playwright is missing.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { build } from 'esbuild';
import { startServer, connect, THAILAND_TRIP } from './helpers.mjs';

let chromium = null;
try { ({ chromium } = createRequire(import.meta.url)('playwright')); } catch { /* optional */ }
const skip = !chromium && 'Playwright not installed';

let srv, client, browser, page, tripId;
before(async () => {
  if (!chromium) return;
  const hostJs = (await build({ entryPoints: [new URL('./host/host.js', import.meta.url).pathname], bundle: true, format: 'iife', platform: 'browser', write: false })).outputFiles[0].text;
  srv = await startServer((app) => {
    app.get('/__host', (req, res) => res.type('html').send('<!doctype html><meta charset="utf-8"><body style="margin:0"><script src="/__host.js"></script>'));
    app.get('/__host.js', (req, res) => res.type('js').send(hostJs));
  });
  client = await connect(srv.url);
  tripId = (await client.callTool({ name: 'create_trip', arguments: THAILAND_TRIP })).structuredContent.trip.id;
  browser = await chromium.launch();
  page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  page.on('pageerror', (e) => console.error('page error:', e.message));
  await page.goto(`${srv.base}/__host`);
  await page.evaluate(([u, id]) => window.startHost(u, { trip_id: id }, 'light', { inline: [760, 400], full: [1280, 900] }), [srv.url, tripId]);
  await frame().locator('#strip .seg').first().waitFor();
  await frame().getByRole('button', { name: 'Open planner' }).click();
  await frame().locator('#app[data-layout="app"]').waitFor();
});
after(async () => { await browser?.close(); await client?.close(); srv?.server.close(); });

const frame = () => page.frameLocator('#planner');
const route = async () => (await client.callTool({ name: 'open_planner', arguments: { trip_id: tripId } })).structuredContent.stops.map((x) => `${x.place}:${x.nights}`).join(' > ');
const saved = async (want) => { for (let i = 0; i < 40; i++) { if ((await route()) === want) return; await page.waitForTimeout(150); } assert.equal(await route(), want); };
const lastContext = () => page.evaluate(() => window.__context.at(-1)?.content[0].text || '');
const START = 'Bangkok:1 > Khao Sok:1 > Khao Lak:2 > Koh Yao Noi:2 > Koh Phi Phi:3 > Koh Lanta:3 > Ao Nang:2';

test('opens from the route: places to tap, the numbered stops and what each leg is', { skip }, async () => {
  await frame().locator('#build-open').click();
  await frame().locator('#app[data-build="true"]').waitFor();
  await frame().locator('.bm .cand').first().waitFor();
  assert.ok(await frame().locator('.detail').isHidden(), 'the stop details make way');
  assert.equal(await frame().locator('.bl-stop').count(), 8);
  assert.equal(await frame().locator('.bm .bstop').count(), 7, 'Bangkok twice, one pin');
  assert.equal(await frame().locator('.bm .bstop', { hasText: 'Bangkok' }).locator('.num').textContent(), '1·8');
  assert.ok(await frame().locator('.bm .cand[aria-label^="Koh Samui"]').count());
  assert.equal(await frame().locator('.bm .cand[aria-label="Add Koh Lanta"]').count(), 0, 'a place on the route is a stop, not a place to add');
  assert.deepEqual(await frame().locator('.bl-leg').evaluateAll((els) => els.map((e) => e.className.replace('bl-leg m-', ''))), ['flight', 'road', 'ferry', 'ferry', 'ferry', 'ferry', 'flight']);
  assert.match(await frame().locator('.bl-sum').textContent(), /8 stops · 14 nights.*2 flights, 4 ferries, 1 drive/);
  // each stop says its first and last day beside its nights; the one that ends the trip, its day
  assert.match(await frame().locator('.bl-stop').first().locator('.sub').textContent(), /\d.* · \d+ nights?/);
  assert.doesNotMatch(await frame().locator('.bl-stop').last().locator('.sub').textContent(), /night/);
});

test('tapping a place adds it where it fits best, draws its legs and saves the route', { skip }, async () => {
  await frame().locator('.bm .cand[aria-label^="Koh Samui"]').press('Enter');
  // A place with a card opens it first: a picture, why it is worth a stop, what to do there
  await frame().locator('.bm-card .pc-do li').first().waitFor();
  assert.match(await frame().locator('.bm-card .pc-why').textContent(), /\S/);
  // Escape closes it and focus goes back to the pin
  await frame().locator('.bm-card').press('Escape');
  await frame().locator('.bm-card').waitFor({ state: 'hidden' });
  assert.equal(await frame().locator('.bm .cand[aria-label^="Koh Samui"]').evaluate((e) => e === document.activeElement), true);
  await frame().locator('.bm .cand[aria-label^="Koh Samui"]').press('Enter');
  await frame().locator('.bm-card .pc-add').click();
  await frame().locator('.bm-card').waitFor({ state: 'hidden' });
  await frame().locator('.bl-stop', { hasText: 'Koh Samui' }).waitFor();
  assert.equal(await frame().locator('.bm .bleg').count(), 8);
  await saved(`${START} > Koh Samui:2 > Bangkok:0`);
  assert.match(await frame().locator('.bl-sum').textContent(), /9 stops · 16 nights/);
  await frame().locator('.bl-save', { hasText: 'Saved' }).waitFor();
  await page.waitForFunction(() => /changed the route of "Thailand island hop".*Koh Samui \(2 nights\) → Bangkok \(0 nights\)/.test(window.__context.at(-1)?.content[0].text || ''), null, { timeout: 5000 });
  assert.match(await lastContext(), /on the map/);
});

test('a stop picked on the map: nights, earlier or later, remove, and undo', { skip }, async () => {
  await frame().locator('.bm .bstop[aria-label$="Khao Sok"]').press('Enter');
  const row = frame().locator('.bl-stop.sel');
  assert.match(await row.textContent(), /Khao Sok/);
  await row.getByRole('button', { name: 'One night more in Khao Sok' }).click();
  await row.getByRole('button', { name: 'Later' }).click();
  await saved('Bangkok:1 > Khao Lak:2 > Khao Sok:2 > Koh Yao Noi:2 > Koh Phi Phi:3 > Koh Lanta:3 > Ao Nang:2 > Koh Samui:2 > Bangkok:0');
  await frame().locator('.bl-stop.sel').getByRole('button', { name: 'Remove' }).click();
  await saved('Bangkok:1 > Khao Lak:2 > Koh Yao Noi:2 > Koh Phi Phi:3 > Koh Lanta:3 > Ao Nang:2 > Koh Samui:2 > Bangkok:0');
  assert.ok(await frame().locator('.bm .cand[aria-label^="Khao Sok"]').count(), 'a stop taken out is a place to tap again');
  await frame().getByRole('button', { name: 'Undo' }).click();
  await saved('Bangkok:1 > Khao Lak:2 > Khao Sok:2 > Koh Yao Noi:2 > Koh Phi Phi:3 > Koh Lanta:3 > Ao Nang:2 > Koh Samui:2 > Bangkok:0');
  assert.equal(await frame().locator('.bl-stop').last().locator('.bl-tools').count(), 0);
  // The end of the route stays last
  await frame().locator('.bl-stop').last().locator('.bl-name').click();
  assert.ok(await frame().locator('.bl-stop.sel').getByRole('button', { name: 'Later' }).isDisabled());
});

test('Shortest order changes a route once: pressed again there is nothing to change and nothing to undo', { skip }, async () => {
  const was = await route(), order = () => frame().locator('.bl-stop .place').allTextContents(), before = await order(), button = frame().getByRole('button', { name: 'Shortest order' });
  await button.click();
  const put = await order();
  assert.notDeepEqual(put, before);
  assert.deepEqual([put[0], put.at(-1), [...put].sort()], ['Bangkok', 'Bangkok', [...before].sort()]);
  await button.click();
  assert.deepEqual(await order(), put);
  await frame().getByRole('button', { name: 'Undo' }).click();
  assert.deepEqual(await order(), before, 'one Undo brings the old order back');
  await saved(was);
});

test('a place found by name joins the route', { skip }, async () => {
  await frame().locator('#bl-q').fill('Chiang M');
  await frame().locator('.bl-found .row', { hasText: 'Chiang Mai' }).first().click();
  await frame().locator('.bl-stop', { hasText: 'Chiang Mai' }).waitFor();
  for (let i = 0; i < 40 && !/Chiang Mai:2/.test(await route()); i++) await page.waitForTimeout(150);
  assert.match(await route(), /^Bangkok:1 > Chiang Mai:2 > /, 'next to Bangkok, where it adds the least travel');
});

test('Claude adds places to tap; the map picks them up', { skip }, async () => {
  await frame().getByRole('button', { name: 'Ask your assistant for places' }).click();
  await page.waitForFunction(() => window.__messages.length > 0);
  const msg = await page.evaluate(() => window.__messages.at(-1).content[0].text);
  assert.match(msg, new RegExp(`save_route_ideas.*${tripId}|${tripId}.*save_route_ideas`));
  assert.match(msg, /use only Got a Plan's own tools[^\]]*\[Got a Plan planner\]$/i);
  await client.callTool({ name: 'save_route_ideas', arguments: { trip_id: tripId, places: [{ place: 'Khanom', lat: 9.2, lon: 99.86, why: 'Quiet beaches and pink dolphins' }] } });
  await frame().locator('.bm .cand.from-claude[aria-label^="Khanom"]').waitFor({ timeout: 15000 });
});

test('a stop at the South Pole leaves the drawing whole', { skip }, async () => {
  const { trip } = (await client.callTool({ name: 'create_trip', arguments: { name: 'Antarctica', start: THAILAND_TRIP.start, adults: 2, stops: [{ place: 'Ushuaia', nights: 2, lat: -54.8, lon: -68.3 }, { place: 'South Pole', nights: 2, lat: -90, lon: 0 }] } })).structuredContent;
  const own = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  await own.goto(`${srv.base}/__host`);
  await own.evaluate(([u, id]) => window.startHost(u, { trip_id: id }, 'light', { inline: [760, 400], full: [1280, 900] }), [srv.url, trip.id]);
  const at = own.frameLocator('#planner');
  await at.getByRole('button', { name: 'Open planner' }).click(); await at.locator('#build-open').click();
  await at.locator('.bm .bstop').nth(1).waitFor();
  assert.doesNotMatch(await at.locator('.bm').evaluate((e) => e.innerHTML), /NaN|Infinity/);
  await own.close();
});

test('Done goes back to the route, which shows the stops added on the map', { skip }, async () => {
  await frame().locator('#bl-done').click();
  await frame().locator('#app[data-build="false"]').waitFor();
  await frame().locator('.row.stop', { hasText: 'Koh Samui' }).waitFor();
  assert.ok(await frame().locator('.panes .stage:not(.bm)').isVisible());
});

// A trip along the Adriatic of its own, opened in the map builder on a fresh page. The drive from Zagreb to Split takes four and a
// half hours, so the map alone makes it a road
const ADRIATIC = { Zagreb: ['ZAG', 45.81, 15.98], Split: ['SPU', 43.51, 16.44], Dubrovnik: ['DBV', 42.65, 18.09] };
async function adriatic(...stops) {
  const made = (await client.callTool({ name: 'create_trip', arguments: { name: 'Adriatic', start: `${new Date().getUTCFullYear() + 1}-06-01`, adults: 2,
    stops: stops.map(([place, nights]) => ({ place, nights, airport: ADRIATIC[place][0], lat: ADRIATIC[place][1], lon: ADRIATIC[place][2] })) } })).structuredContent;
  return { trip_id: made.trip.id, leg_key: made.legs.find((l) => l.toName === 'Split').key };
}
async function openBuilder(trip_id, stops) {
  await page.goto(`${srv.base}/__host`);
  await page.evaluate(([u, id]) => window.startHost(u, { trip_id: id }, 'light', { inline: [760, 400], full: [1280, 900] }), [srv.url, trip_id]);
  await frame().locator('#strip .seg').first().waitFor();
  await frame().getByRole('button', { name: 'Open planner' }).click();
  await frame().locator('#app[data-layout="app"]').waitFor();
  await frame().locator('#build-open').click();
  await frame().locator('.bl-stop').nth(stops - 1).waitFor();
}
const ways = () => frame().locator('.bl-leg').evaluateAll((els) => els.map((e) => e.className.replace('bl-leg m-', '')));

test('a leg between two stops of the saved route goes the way the server says: a flight booked stays a flight, a new hop shows what the map makes of it', { skip }, async () => {
  const { trip_id, leg_key } = await adriatic(['Zagreb', 2], ['Split', 3], ['Dubrovnik', 2]);
  await client.callTool({ name: 'save_transport_options', arguments: { trip_id, leg_key, overland: false } });
  await client.callTool({ name: 'mark_leg', arguments: { trip_id, leg_key, booked: true } });
  await openBuilder(trip_id, 3);
  assert.deepEqual(await ways(), ['flight', 'road']);
  // Dubrovnik before Split: two hops the saved route doesn't have
  await frame().locator('.bm .bstop[aria-label$="Dubrovnik"]').press('Enter');
  await frame().getByRole('button', { name: 'Earlier' }).click();
  await frame().locator('.bl-stop').nth(1).filter({ hasText: 'Dubrovnik' }).waitFor();
  assert.deepEqual(await ways(), ['flight', 'road']);
});

test('a hop the route makes twice shows each time the way it goes', { skip }, async () => {
  const { trip_id, leg_key } = await adriatic(['Zagreb', 2], ['Split', 2], ['Zagreb', 1], ['Split', 2]);
  await client.callTool({ name: 'choose_flight', arguments: { trip_id, leg_key, summary: 'OU 654, 09:10 to 09:55', price: 120, currency: 'EUR' } });
  await openBuilder(trip_id, 4);
  assert.deepEqual(await ways(), ['flight', 'road', 'road'], 'flown the first time, driven the second');
});

// How the server takes the routes saved from the map: answer() gives false (it is busy), or a promise the save waits for
async function savesAre(answer) {
  await page.unroute(srv.url);
  await page.route(srv.url, async (r) => {
    if (JSON.parse(r.request().postData() || '{}').params?.name !== 'update_trip') return r.continue();
    return (await answer()) === false ? r.fulfill({ status: 503, body: 'busy' }).catch(() => {}) : r.continue().catch(() => {});
  });
}
const nightsOf = async (trip_id) => (await client.callTool({ name: 'open_planner', arguments: { trip_id } })).structuredContent.stops.map((x) => x.nights).join();
const more = async (place) => { const row = frame().locator('.bl-stop', { hasText: place }); if (!(await row.locator('.bl-tools').count())) await row.locator('.bl-name').click(); await row.getByRole('button', { name: `One night more in ${place}` }).click(); };
const unsaved = () => frame().locator('.bl-route .note.warn', { hasText: 'Your last change is not saved yet' });
const until = async (what, ok) => { for (let i = 0; i < 100; i++) { if (await ok()) return; await page.waitForTimeout(50); } assert.fail(what); };

test('a change that could not be saved is not dropped at Done: it is tried again, and the map stays with it until it is saved', { skip }, async () => {
  const { trip_id } = await adriatic(['Zagreb', 2], ['Split', 3], ['Dubrovnik', 2]);
  await openBuilder(trip_id, 3);
  let answer; const held = new Promise((r) => { answer = r; });
  await savesAre(() => false);
  await more('Split');
  await unsaved().waitFor();
  // The planner looks again by itself and finds the old nights: they do not take the change off the map
  const looked = page.waitForResponse((r) => (r.request().postData() || '').includes('"open_planner"'));
  await frame().locator('#app').evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await looked; await page.waitForTimeout(200);
  assert.match(await frame().locator('.bl-stop', { hasText: 'Split' }).textContent(), /4 nights/);
  await savesAre(() => held);
  await frame().locator('#bl-done').click();
  assert.match(await frame().locator('#bl-done').textContent(), /Saving…/, 'the press shows at once');
  answer(false);
  await frame().locator('#bl-done', { hasText: 'Done' }).waitFor();
  assert.equal(await frame().locator('#app').getAttribute('data-build'), 'true', 'still busy: the map stays');
  assert.ok(await unsaved().isVisible());
  assert.match(await frame().locator('.bl-stop', { hasText: 'Split' }).textContent(), /4 nights/);
  assert.equal(await nightsOf(trip_id), '2,3,2');
  await savesAre(() => null);
  await frame().locator('#bl-done').click();
  await frame().locator('#app[data-build="false"]').waitFor();
  assert.equal(await nightsOf(trip_id), '2,4,2');
  assert.ok(await frame().locator('#error').isHidden(), 'the message goes once it is saved');

  // Done right after the tap, before anything is known: closed at once, and when it could not be saved, back with the change
  // on it. The second time the traveller has opened the map again before that
  for (const [reopened, nights] of [[false, 5], [true, 6]]) {
    await frame().locator('#build-open').click();
    let answer; const late = new Promise((r) => { answer = r; });
    await savesAre(() => late);
    await more('Split');
    await frame().locator('#bl-done').click();
    await frame().locator('#app[data-build="false"]').waitFor();
    if (reopened) { await frame().locator('#build-open').click(); await frame().locator('#app[data-build="true"]').waitFor(); }
    answer(false);
    await unsaved().waitFor();
    assert.match(await frame().locator('.bl-stop', { hasText: 'Split' }).textContent(), new RegExp(`${nights} nights`));
    await savesAre(() => null);
    await frame().locator('#bl-done').click();
    await frame().locator('#app[data-build="false"]').waitFor();
    assert.equal(await nightsOf(trip_id), `2,${nights},2`);
  }
});

test('a change that could not be saved gives way when the route was changed in the chat since, and says so', { skip }, async () => {
  const { trip_id } = await adriatic(['Zagreb', 2], ['Split', 3], ['Dubrovnik', 2]);
  await openBuilder(trip_id, 3);
  await savesAre(() => false);
  await more('Split');
  await unsaved().waitFor();
  await savesAre(() => null);
  assert.ok(!(await client.callTool({ name: 'update_trip', arguments: { trip_id, stops: [['Zagreb', 2], ['Zadar', 1], ['Split', 3], ['Dubrovnik', 2]].map(([place, nights]) => ({ place, nights })) } })).isError);
  await frame().locator('#app').evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await frame().locator('.bl-stop', { hasText: 'Zadar' }).waitFor();
  assert.match(await frame().locator('#error').innerText(), /was not saved: the route has changed since/);
  assert.ok(await unsaved().isHidden());
  await frame().locator('#bl-done').click();
  await frame().locator('#app[data-build="false"]').waitFor();
  assert.equal(await nightsOf(trip_id), '2,1,3,2', 'Done writes nothing over it');
});

test('a change that was saved while its answer got lost is not called unsaved, and one made on an older route gives way before it is sent', { skip }, async () => {
  const { trip_id } = await adriatic(['Zagreb', 2], ['Split', 3], ['Dubrovnik', 2]);
  const looks = () => frame().locator('#app').evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await openBuilder(trip_id, 3);
  let look = null;                                             // holds the answer to a look back
  await page.unroute(srv.url);
  await page.route(srv.url, async (r) => {
    const name = JSON.parse(r.request().postData() || '{}').params?.name;
    if (name === 'update_trip') { await r.fetch(); return r.fulfill({ status: 503, body: 'busy' }); }
    if (name !== 'open_planner' || !look) return r.continue();
    const response = await r.fetch(); look.asked(); await look.gate;
    return r.fulfill({ response });
  });
  await more('Split');
  await unsaved().waitFor();
  await looks();
  await unsaved().waitFor({ state: 'detached' });
  assert.ok(await frame().locator('#error').isHidden());
  assert.match(await frame().locator('.bl-stop', { hasText: 'Split' }).textContent(), /4 nights/);

  assert.ok(!(await client.callTool({ name: 'update_trip', arguments: { trip_id, stops: [['Zagreb', 2], ['Zadar', 1], ['Split', 4], ['Dubrovnik', 2]].map(([place, nights]) => ({ place, nights })) } })).isError);
  look = {}; look.gate = new Promise((z) => { look.go = z; }); const asked = new Promise((z) => { look.asked = z; });
  await looks(); await asked;
  await more('Split'); look.go();
  await frame().locator('.bl-stop', { hasText: 'Zadar' }).waitFor();
  assert.match(await frame().locator('#error').innerText(), /was not saved: the route has changed since/);
  await page.waitForTimeout(1000);                             // longer than a change waits to be sent
  assert.equal(await nightsOf(trip_id), '2,1,4,2');
});

test('a route saved late leaves the trip opened meanwhile on the screen, and one that was not saved says which trip it was', { skip }, async () => {
  const { trip_id } = await adriatic(['Zagreb', 2], ['Split', 3], ['Dubrovnik', 2]);
  await client.callTool({ name: 'create_trip', arguments: { ...THAILAND_TRIP, name: 'The other one' } });
  for (const how of [null, false]) {
    await page.unroute(srv.url);
    await openBuilder(trip_id, 3);
    let answer; const held = new Promise((r) => { answer = r; });
    await savesAre(() => held);
    const before = await nightsOf(trip_id);
    await more('Split');
    await frame().locator('#trips-tab').click();
    await frame().locator('#trips-menu [role=menuitem]', { hasText: 'The other one' }).click();
    await frame().locator('.row.stop', { hasText: 'Khao Lak' }).waitFor();
    answer(how);
    if (how === null) await until('it is saved', async () => (await nightsOf(trip_id)) === '2,4,2');
    else await until('it says so', async () => /The last change to the route of "Adriatic" was not saved/.test(await frame().locator('#error').textContent()));
    await page.waitForTimeout(300);
    assert.equal(await frame().locator('.row.stop', { hasText: 'Khao Lak' }).count(), 1, 'the other trip stays');
    assert.equal(await frame().locator('.row.stop', { hasText: 'Dubrovnik' }).count(), 0);
    assert.equal(await frame().locator('#app').getAttribute('data-build'), 'false');
    if (how === false) assert.equal(await nightsOf(trip_id), before);
  }
  await page.unroute(srv.url);
});
