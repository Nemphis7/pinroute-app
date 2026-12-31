// How the traveller pictures the trip, in the planner: the wishes card asks the pace once they travel around, and a
// stay with nothing picked asks what they want from a place to stay there; asking the assistant then lets it go by the
// trip instead of asking again. Runs in the stand-in host; skipped where Playwright is missing.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { build } from 'esbuild';
import { startServer, connect, START, addDays } from './helpers.mjs';

let chromium = null;
try { ({ chromium } = createRequire(import.meta.url)('playwright')); } catch { /* optional */ }
const skip = !chromium && 'Playwright not installed';

let srv, client, browser, hostJs, tripId;
const LISBON = { place: 'Lisbon', airport: 'LIS', lat: 38.72, lon: -9.14 };
const server = async () => (await client.callTool({ name: 'open_planner', arguments: { trip_id: tripId } })).structuredContent;

before(async () => {
  if (!chromium) return;
  hostJs = (await build({ entryPoints: [new URL('./host/host.js', import.meta.url).pathname], bundle: true, format: 'iife', platform: 'browser', write: false })).outputFiles[0].text;
  srv = await startServer((app) => {
    app.get('/__host', (req, res) => res.type('html').send('<!doctype html><meta charset="utf-8"><body style="margin:0"><script src="/__host.js"></script>'));
    app.get('/__host.js', (req, res) => res.type('js').send(hostJs));
  });
  client = await connect(srv.url);
  // one city for nine nights: long enough to travel around from, one stay to find a hotel for
  tripId = (await client.callTool({ name: 'create_trip', arguments: { name: 'Portugal', start: addDays(START, 20), adults: 2, home_airport: 'FRA', stops: [{ ...LISBON, nights: 9 }, { ...LISBON, nights: 0 }] } })).structuredContent.trip.id;
  browser = await chromium.launch();
});
after(async () => { await browser?.close(); await client?.close(); srv?.server.close(); });

async function open({ phone = false, theme = 'light' } = {}) {
  const p = await browser.newPage(phone ? { viewport: { width: 390, height: 844 }, hasTouch: true } : { viewport: { width: 1200, height: 900 } });
  p.on('pageerror', (e) => console.error('page error:', e.message));
  await p.goto(`${srv.base}/__host`);
  await p.evaluate(([u, id, t, o]) => window.startHost(u, { trip_id: id }, t, o), [srv.url, tripId, theme, phone ? { inline: [390, 420], full: [390, 844] } : { inline: [760, 400], full: [1200, 900] }]);
  const f = p.frameLocator('#planner');
  await f.getByRole('button', { name: 'Open planner' }).click();
  await f.locator('#app[data-layout="app"]').waitFor();
  return [p, f];
}
const until = async (p, ok) => { for (let i = 0; i < 40 && !(await ok()); i++) await p.waitForTimeout(100); return ok(); };

test('the wishes card asks the pace only once the traveller travels around, and saves it', { skip }, async () => {
  const [p, f] = await open();
  const card = f.locator('section.taste');
  await card.getByRole('button', { name: 'Tell us' }).click();             // one line at the end of the trip's page until they want to
  assert.equal(await card.getByRole('button', { name: 'See a lot' }).count(), 0, 'no pace before they say they travel around');
  await card.getByRole('button', { name: 'Travel around' }).click();
  const fast = card.getByRole('button', { name: 'See a lot' });
  await fast.waitFor();
  assert.equal(await card.getByRole('group', { name: 'How fast you travel' }).getByRole('button').count(), 2);
  await fast.click();
  assert.equal(await fast.getAttribute('aria-pressed'), 'true', 'a tap shows at once');
  assert.ok(await until(p, async () => (await server()).trip.pace === 'packed'), 'the pace is saved on the trip');
  assert.equal((await server()).trip.style, 'around');
  // a second tap clears it; the other one replaces it
  await card.getByRole('button', { name: 'Take it slow' }).click();
  assert.ok(await until(p, async () => (await server()).trip.pace === 'relaxed'));
  await card.getByRole('button', { name: 'Take it slow' }).click();
  assert.ok(await until(p, async () => (await server()).trip.pace === null), 'cleared with the server\'s "none"');
  await card.getByRole('button', { name: 'See a lot' }).click();
  assert.ok(await until(p, async () => (await server()).trip.pace === 'packed'));
  // done: the one line names the pace with the rest
  await card.getByRole('button', { name: 'Done' }).click();
  assert.match(await f.locator('section.taste.done').textContent(), /Travelling around · See a lot/);
  await p.close();
});

test('a stay with nothing picked asks what the traveller wants from a place to stay there', { skip }, async () => {
  const [p, f] = await open();
  await f.locator('.row.stop', { hasText: 'Lisbon' }).first().click();
  const prefs = f.locator('.detail .stay .hprefs');
  await prefs.waitFor();
  assert.match(await prefs.locator('.hp-title').textContent(), /^What do you want from a place to stay in Lisbon\?$/);
  // asking the assistant now: it goes by the trip and says what it went by, instead of asking first
  await f.locator('.detail .stay').getByRole('button', { name: 'Ask your assistant where to stay' }).click();
  await p.waitForFunction(() => /Where should I stay in Lisbon/.test(window.__messages.at(-1)?.content[0].text || ''));
  const msg = await p.evaluate(() => window.__messages.at(-1).content[0].text);
  assert.match(msg, /I haven't picked what matters to me in a hotel in Lisbon and leave it to you: unless the chat already says what I want, go by this trip without asking me first, and say in one line what kind of place you looked for/);
  assert.match(msg, new RegExp(`set_hotel_prefs \\(trip_id "${tripId}"; place "Lisbon" when it is for this place only\\)`));
  // once something is picked, the usual title, and the message carries it instead
  await prefs.getByRole('button', { name: 'Breakfast' }).click();
  assert.equal(await prefs.locator('.hp-title').textContent(), 'What matters to you');
  assert.ok(await until(p, async () => (await server()).hotels.prefs?.wants?.includes('breakfast')));
  await f.locator('.detail .stay').getByRole('button', { name: 'Ask your assistant where to stay' }).click();
  await p.waitForFunction(() => /What matters to me: breakfast included/.test(window.__messages.at(-1)?.content[0].text || ''));
  assert.doesNotMatch(await p.evaluate(() => window.__messages.at(-1).content[0].text), /I haven't picked/);
  await client.callTool({ name: 'set_hotel_prefs', arguments: { trip_id: tripId, price: null, wants: [] } });
  await p.close();
});

test('a hotel wish tapped while a look at the server is under way stays picked', { skip }, async () => {
  const [p, f] = await open();
  await f.locator('.row.stop', { hasText: 'Lisbon' }).first().click();
  const stay = f.locator('.detail .stay');
  await stay.getByRole('button', { name: 'Ask your assistant where to stay' }).click();
  await stay.getByRole('button', { name: 'Refresh' }).waitFor();
  // The next look at the server finds something new, is read before the tap, and its answer arrives after it
  await client.callTool({ name: 'update_trip', arguments: { trip_id: tripId, name: 'Portugal in May' } });
  let read, release;
  const isRead = new Promise((r) => { read = r; }), gate = new Promise((r) => { release = r; });
  await p.route(srv.url, async (route) => {
    if (!/"open_planner"/.test(route.request().postData() || '')) return route.continue();
    const answer = await route.fetch();
    read();
    await gate;
    return route.fulfill({ response: answer });
  });
  await stay.getByRole('button', { name: 'Refresh' }).evaluateAll((all) => all.forEach((b) => b.click()));
  await isRead;
  // the save itself is held back too, so only what the planner remembers can keep the tap
  let save;
  const saved = new Promise((r) => { save = r; });
  await p.route(srv.url, async (route) => { if (!/"set_hotel_prefs"/.test(route.request().postData() || '')) return route.fallback(); await saved; return route.fallback(); });
  const quiet = stay.locator('.hprefs').getByRole('button', { name: 'Quiet' });
  await quiet.click();
  release();
  await f.locator('#bar', { hasText: 'Portugal in May' }).waitFor();
  assert.equal(await quiet.getAttribute('aria-pressed'), 'true', 'the older answer does not undo the tap');
  assert.equal(await stay.locator('.hp-title').textContent(), 'What matters to you');
  save();
  assert.ok(await until(p, async () => (await server()).hotels.prefs?.wants?.includes('quiet')), 'and it is saved');
  await client.callTool({ name: 'set_hotel_prefs', arguments: { trip_id: tripId, price: null, wants: [] } });
  await p.close();
});

test('Your trip: one tap on Car makes the way there drives, the stop drops its airport, and the card closes to one line', { skip }, async () => {
  const home = { place: 'Köln', nights: 0, airport: 'CGN', lat: 50.9375, lon: 6.9603 };
  const id = (await client.callTool({ name: 'create_trip', arguments: { name: 'New Year in Paris', start: addDays(START, 20), adults: 2, stops: [home, { place: 'Paris', nights: 4, airport: 'CDG', lat: 48.8566, lon: 2.3522 }, home], wishes: 'a calm area, small places' } })).structuredContent.trip.id;
  const was = tripId; tripId = id;
  try {
    for (const phone of [false, true]) {
      await client.callTool({ name: 'update_trip', arguments: { trip_id: id, getting_there: 'none', interests: [] } });
      await client.callTool({ name: 'set_hotel_prefs', arguments: { trip_id: id, price: null, wants: [] } });
      const [p, f] = await open({ phone });
      const card = f.locator('section.taste');
      await card.getByRole('button', { name: /^(Tell us|Change)$/ }).click();
      assert.match(await card.textContent(), /“a calm area, small places”/, 'their own words');
      // a short trip to one place: not asked how they get around or whether they travel around
      for (const name of ['Getting around', 'Where you will be', 'How fast you travel']) assert.equal(await card.getByRole('group', { name }).count(), 0, name);
      const car = card.getByRole('group', { name: 'Getting there' }).getByRole('button', { name: 'Car' });
      await car.click();
      assert.equal(await car.getAttribute('aria-pressed'), 'true', 'a tap shows at once');
      assert.ok(await until(p, async () => (await server()).legs.every((l) => l.selfDrive)), 'both legs are drives');
      await card.getByRole('button', { name: 'Culture' }).click();
      await card.getByRole('group', { name: 'Places to stay' }).getByRole('button', { name: 'Mid-range' }).click();
      assert.ok(await until(p, async () => (await server()).hotels.prefs?.price === 'mid'), 'the price level is saved for the whole trip');
      await card.getByRole('button', { name: 'Done' }).click();
      assert.match(await f.locator('section.taste.done').textContent(), /By car · Culture · Mid-range/);
      await f.locator('.row.stop', { hasText: 'Paris' }).first().click();
      await f.locator('.detail').getByText('Where to stay').first().waitFor();
      assert.doesNotMatch(await f.locator('.detail').textContent(), /nearest airport/);
      await p.close();
    }
  } finally { tripId = was; }
});
