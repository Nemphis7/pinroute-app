// A night moved between two stops: set_nights with swap_with_next keeps every later date, and the planner offers it as
// one tap when a flight between two stops is cheaper a day or two away. The planner part is skipped without Playwright.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { build } from 'esbuild';
import { startServer, connect, START, addDays, shortDay } from './helpers.mjs';

let chromium = null;
try { ({ chromium } = createRequire(import.meta.url)('playwright')); } catch { /* optional */ }
const skip = !chromium && 'Playwright not installed';

let srv, client, browser, hostJs;
const tool = (name, args) => client.callTool({ name, arguments: args });
const call = async (name, args) => { const r = await tool(name, args); assert.ok(!r.isError, r.content?.[0]?.text); return r.structuredContent; };
const TRIP = { name: 'North and south', start: START, adults: 2, home_airport: 'FRA', stops: [{ place: 'Bangkok', nights: 3 }, { place: 'Chiang Mai', nights: 3 }, { place: 'Phuket', nights: 4 }] };

before(async () => {
  if (chromium) hostJs = (await build({ entryPoints: [new URL('./host/host.js', import.meta.url).pathname], bundle: true, format: 'iife', platform: 'browser', write: false })).outputFiles[0].text;
  srv = await startServer((app) => {
    app.get('/__host', (req, res) => res.type('html').send('<!doctype html><meta charset="utf-8"><body style="margin:0"><script src="/__host.js"></script>'));
    app.get('/__host.js', (req, res) => res.type('js').send(hostJs || ''));
  });
  client = await connect(srv.url);
  if (chromium) browser = await chromium.launch();
});
after(async () => { await browser?.close(); await client?.close(); srv?.server.close(); });

test('swap_with_next moves nights between two stops and keeps every later date', async () => {
  const t = await call('create_trip', TRIP);
  const id = t.trip.id, end = t.trip.end, phuket = t.stops[2].arrive;
  let v = await call('set_nights', { trip_id: id, stop: 0, nights: 2, swap_with_next: true });
  assert.deepEqual(v.stops.map((s) => s.nights), [2, 4, 4]);
  assert.deepEqual([v.trip.end, v.stops[2].arrive, v.stops[1].arrive], [end, phuket, addDays(START, 2)], 'only the day between the two moved');
  v = await call('set_nights', { trip_id: id, stop: 0, nights: 4, swap_with_next: true });
  assert.deepEqual(v.stops.map((s) => s.nights), [4, 2, 4]);
  assert.equal(v.trip.end, end);
  let r = await tool('set_nights', { trip_id: id, stop: 0, nights: 6, swap_with_next: true });
  assert.ok(r.isError, 'Chiang Mai would have no night left');
  assert.match(r.content[0].text, /Chiang Mai would be left without a night/);
  r = await tool('set_nights', { trip_id: id, stop: 0, nights: 0, swap_with_next: true });
  assert.match(r.content[0].text, /Bangkok would be left without a night/);
  r = await tool('set_nights', { trip_id: id, stop: 2, nights: 5, swap_with_next: true });
  assert.match(r.content[0].text, /Phuket is the last stop/);
  assert.deepEqual((await call('open_planner', { trip_id: id })).stops.map((s) => s.nights), [4, 2, 4], 'a refused move changes nothing');
  v = await call('set_nights', { trip_id: id, stop: 0, nights: 5 });
  assert.equal(v.trip.end, addDays(end, 1), 'without it, later dates still move');
  await call('set_nights', { trip_id: id, stop: 2, nights: 60 });
  r = await tool('set_nights', { trip_id: id, stop: 1, nights: 1, swap_with_next: true });
  assert.match(r.content[0].text, /Phuket would be left with more than 60 nights/);
  v = await call('set_nights', { trip_id: id, stop: 1, nights: 2, swap_with_next: true });
  assert.deepEqual(v.stops.map((s) => s.nights), [5, 2, 60], 'the same nights again change nothing and are not refused');
});

test('a booked flight between the two stops is not moved', async () => {
  const t = await call('create_trip', { ...TRIP, name: 'Booked hop' });
  const leg = t.legs.find((l) => l.after === 0);
  assert.equal(leg.mode, 'flight');
  await call('mark_leg', { trip_id: t.trip.id, leg_key: leg.key, booked: true });
  const r = await tool('set_nights', { trip_id: t.trip.id, stop: 0, nights: 2, swap_with_next: true });
  assert.ok(r.isError);
  assert.match(r.content[0].text, /booked by the traveller/);
});

test('the planner offers the cheaper day as one tap, moves the night and searches the new day', { skip }, async () => {
  // Demo fares differ by day: start the trip on a day where another day within two is cheaper for Bangkok → Chiang Mai
  let trip = null, best = null, leg = null;
  for (let i = 0; i < 30 && !best; i++) {
    trip = await call('create_trip', { ...TRIP, name: `Cheaper day ${i}`, start: addDays(START, i) });
    leg = trip.legs.find((l) => l.after === 0);
    const cal = (await call('search_flights', { origin: leg.from, destination: leg.to, date: leg.date, adults: 2, flex_days: 2 })).calendar.filter((c) => c.lowest != null || c.best != null);
    const val = (c) => c.lowest ?? c.best, low = cal.reduce((a, b) => (val(b) < val(a) ? b : a));
    const shift = Math.round((Date.parse(low.date) - Date.parse(leg.date)) / 864e5);
    const here = cal.find((c) => c.date === leg.date);
    if (shift && here && val(here) - val(low) >= val(here) * 0.05) best = { date: low.date, shift };
  }
  assert.ok(best, 'a start day with a cheaper day nearby');
  const open = async () => {
    const p = await browser.newPage({ viewport: { width: 390, height: 1400 } });
    p.on('pageerror', (e) => console.error('page error:', e.message));
    await p.goto(`${srv.base}/__host`);
    await p.evaluate(([u, id]) => window.startHost(u, { trip_id: id }, 'light', { inline: [390, 400], full: [390, 1400] }), [srv.url, trip.trip.id]);
    const f = p.frameLocator('#planner');
    await f.getByRole('button', { name: 'Open planner' }).click();
    await f.locator('#app[data-layout="app"]').waitFor();
    await f.locator(`.row[data-leg="${leg.key}"]`).click();
    await f.getByRole('button', { name: 'Find flights' }).click();
    await f.locator('.dbar').first().waitFor();
    return [p, f];
  };
  // A hotel marked booked at one of the two stops: its dates would move, so the tap is not offered
  const stay = trip.stays.find((x) => x.stop === 1);
  await call('choose_stay', { trip_id: trip.trip.id, stay_key: stay.key, name: 'Rimping Village', price: 240, currency: 'EUR', booked: true });
  let [p, f] = await open();
  assert.equal(await f.locator('.dnote.move').count(), 0, 'no move over a booked hotel');
  assert.match(await f.locator('.dnote').textContent(), /Change the nights at the stops/);
  await p.close();
  await call('clear_stay', { trip_id: trip.trip.id, stay_key: stay.key });
  [p, f] = await open();
  const n = Math.abs(best.shift), [from, to] = best.shift < 0 ? ['Bangkok', 'Chiang Mai'] : ['Chiang Mai', 'Bangkok'];
  const move = f.getByRole('button', { name: `Move ${n === 1 ? 'a night' : `${n} nights`} from ${from} to ${to}` });
  await move.waitFor();
  assert.ok((await move.boundingBox()).height >= 44, 'a finger-sized target');
  assert.match(await f.locator('.dnote').textContent(), new RegExp(`Flying ${shortDay(best.date)} costs .* less\\.`));
  await move.click();
  await f.locator(`.dbar.here[title^="${shortDay(best.date)}"]`).waitFor();      // the new day, searched without another tap
  const v = await call('open_planner', { trip_id: trip.trip.id });
  assert.deepEqual(v.stops.map((s) => s.nights), [3 + best.shift, 3 - best.shift, 4]);
  assert.deepEqual([v.trip.end, v.legs.find((l) => l.after === 0).date], [trip.trip.end, best.date]);
  assert.match(await p.evaluate(() => window.__context.at(-1)?.content[0].text || ''), new RegExp(`moved ${n === 1 ? '1 night' : `${n} nights`} from ${from} to ${to}`));
  await p.close();
});
