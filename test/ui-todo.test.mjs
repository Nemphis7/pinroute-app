// The next step on the card and the "Still to book" list on the bookings screen: the same list, most urgent first
// (ui/todo.js). A trip by own car with no hotel is not "All set". Skipped where Playwright is missing.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { build } from 'esbuild';
import { startServer, connect, START, addDays } from './helpers.mjs';

let chromium = null;
try { ({ chromium } = createRequire(import.meta.url)('playwright')); } catch { /* optional */ }
const skip = !chromium && 'Playwright not installed';

let srv, client, browser;
const call = async (name, args) => { const r = await client.callTool({ name, arguments: args }); assert.ok(!r.isError, r.content[0].text); return r.structuredContent; };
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
async function open(id, phone = false) {
  const p = await browser.newPage(phone ? { viewport: { width: 390, height: 844 }, hasTouch: true } : { viewport: { width: 1200, height: 900 } });
  p.on('pageerror', (e) => console.error('page error:', e.message));
  await p.goto(`${srv.base}/__host`);
  await p.evaluate(([u, i, o]) => window.startHost(u, { trip_id: i }, 'light', o), [srv.url, id, phone ? { inline: [390, 420], full: [390, 844] } : { inline: [760, 400], full: [1200, 900] }]);
  const f = p.frameLocator('#planner');
  await f.locator('.next').waitFor();
  return [p, f];
}

test('a trip by own car: what to see, then where to stay, then all set', { skip }, async () => {
  const home = { place: 'Köln', nights: 0, airport: 'CGN', lat: 50.9375, lon: 6.9603 };
  const id = (await call('create_trip', { name: 'Paris', start: addDays(START, 20), adults: 2, stops: [home, { place: 'Paris', nights: 4, airport: 'CDG', lat: 48.8566, lon: 2.3522 }, home], getting_there: 'car' })).trip.id;
  const next = async (phone) => { const [p, f] = await open(id, phone); const t = await f.locator('.next').textContent(); await p.close(); return t; };
  assert.equal(await next(true), 'Next up · before the hotelFind what to see in Paris');
  await call('save_local_picks', { place: 'Paris', picks: [{ name: 'Louvre', kind: 'activity', why: 'Art.', source_url: 'https://example.com/a' }] });
  assert.match(await next(), /Pick what you want to see in Paris/);
  await call('plan_local_picks', { place: 'Paris', choices: [{ name: 'Louvre', status: 'keep' }] });
  assert.match(await next(), /Choose where to stay in Paris/);
  const [p, f] = await open(id);
  await f.locator('button.next').click();
  await f.locator('.detail .stay').waitFor();
  assert.equal(await f.locator('.detail h2').textContent(), 'Paris', 'the tap leads to where it is done');
  await p.close();
  const key = (await call('open_planner', { trip_id: id })).stays[0].key;
  await call('choose_stay', { trip_id: id, stay_key: key, name: 'Hôtel A', price: 600, currency: 'EUR' });
  assert.match(await next(), /picked, not marked booked.*Book your place to stay in Paris/);
  await call('choose_stay', { trip_id: id, stay_key: key, name: 'Hôtel A', price: 600, currency: 'EUR', booked: true });
  assert.match(await next(), /^All set/);
});

test('the bookings screen lists what is left to book, flights first, and a tap opens it', { skip }, async () => {
  const id = (await call('create_trip', { name: 'Portugal', start: addDays(START, 40), adults: 2, home_airport: 'FRA', stops: [{ place: 'Porto', nights: 3, airport: 'OPO', lat: 41.15, lon: -8.61 }, { place: 'Lisbon', nights: 4, airport: 'LIS', lat: 38.72, lon: -9.14 }] })).trip.id;
  for (const phone of [false, true]) {
    const [p, f] = await open(id, phone);
    assert.match(await f.locator('button.next b').textContent(), /^Choose flight: /);
    await f.getByRole('button', { name: 'Open planner' }).click();
    await f.locator('#budget-open').click();
    const rows = f.locator('#todo .bline');
    await rows.first().waitFor();
    const list = await rows.locator('.bline-t').allTextContents();
    assert.match(list[0], /^Choose flight: .* → Porto$/); assert.match(list[1], /^Choose flight: Lisbon → /);
    assert.deepEqual(list.slice(2, 4), ['Choose where to stay in Porto', 'Choose where to stay in Lisbon']);
    assert.match(list[4], /^Find a train: Porto → Lisbon$/);
    assert.equal(list.length, 5);
    assert.ok((await rows.first().boundingBox()).height >= 44, 'a finger can hit a row');
    assert.equal(await f.locator('.detail .bline', { hasText: 'To pick' }).count(), 0, 'nothing is listed twice');
    await rows.nth(3).click();
    await f.locator('.detail .stay').waitFor();
    assert.equal(await f.locator('.detail h2').textContent(), 'Lisbon');
    await p.close();
  }
});
