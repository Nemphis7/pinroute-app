// Weekly planner review, 14 Dec 2026: the flight out says where its day is changed (the trip's first night, not the
// nights at the stops), and a "booked" toast stays with its trip instead of following the traveller to another screen.
// Runs in the stand-in host; skipped where Playwright is missing.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { build } from 'esbuild';
import { startServer, connect, START, addDays } from './helpers.mjs';

let chromium = null;
try { ({ chromium } = createRequire(import.meta.url)('playwright')); } catch { /* optional */ }
const skip = !chromium && 'Playwright not installed';

let srv, client, browser, hostJs;
const call = async (name, args) => { const r = await client.callTool({ name, arguments: args }); assert.ok(!r.isError, r.content?.[0]?.text); return r.structuredContent; };
const TRIP = { name: 'Islands', start: START, adults: 2, home_airport: 'FRA', stops: [{ place: 'Bangkok', nights: 2 }, { place: 'Koh Samui', nights: 3 }, { place: 'Koh Phangan', nights: 3 }] };

before(async () => {
  if (!chromium) return;
  hostJs = (await build({ entryPoints: [new URL('./host/host.js', import.meta.url).pathname], bundle: true, format: 'iife', platform: 'browser', write: false })).outputFiles[0].text;
  srv = await startServer((app) => {
    app.get('/__host', (req, res) => res.type('html').send('<!doctype html><meta charset="utf-8"><body style="margin:0"><script src="/__host.js"></script>'));
    app.get('/__host.js', (req, res) => res.type('js').send(hostJs));
  });
  client = await connect(srv.url);
  browser = await chromium.launch();
});
after(async () => { await browser?.close(); await client?.close(); srv?.server.close(); });

async function open(tripId) {
  const p = await browser.newPage({ viewport: { width: 1160, height: 1000 } });
  p.on('pageerror', (e) => console.error('page error:', e.message));
  await p.goto(`${srv.base}/__host`);
  await p.evaluate(([u, id]) => window.startHost(u, { trip_id: id }, 'light', { inline: [760, 420], full: [1160, 1000] }), [srv.url, tripId]);
  const f = p.frameLocator('#planner');
  await f.getByRole('button', { name: 'Open planner' }).click();
  await f.locator('#app[data-layout="app"]').waitFor();
  return [p, f];
}

test('the flight out, cheaper on another day: the note points to the trip\'s first night, not the nights at the stops', { skip }, async () => {
  // Demo fares differ by day: find a start where another day near the flight out is cheaper
  let trip = null, leg = null;
  for (let i = 0; i < 30 && !leg; i++) {
    trip = await call('create_trip', { ...TRIP, name: `Out ${i}`, start: addDays(START, i) });
    const out = trip.legs.find((l) => l.kind === 'out');
    const cal = (await call('search_flights', { origin: out.from, destination: out.to, date: out.date, adults: 2, flex_days: 2 })).calendar.filter((c) => c.lowest != null || c.best != null);
    const val = (c) => c.lowest ?? c.best, low = cal.reduce((a, b) => (val(b) < val(a) ? b : a)), here = cal.find((c) => c.date === out.date);
    if (here && low.date !== out.date && val(low) < val(here)) leg = out;
  }
  assert.ok(leg, 'a start with a cheaper day nearby');
  const [p, f] = await open(trip.trip.id);
  await f.locator(`.row[data-leg="${leg.key}"]`).click();
  await f.getByRole('button', { name: 'Find flights' }).click();
  await f.locator('.dnote').waitFor();
  const note = await f.locator('.dnote').textContent();
  assert.doesNotMatch(note, /nights at the stops/, 'the nights at the stops never move the flight out');
  assert.match(note, /The flight out is on the trip's first night/);
  await f.getByRole('button', { name: 'Change the first night' }).click();
  await f.locator('#ed-start').waitFor();
  assert.equal(await f.locator('#ed-start').inputValue(), trip.trip.start);
  await p.close();
  // booked, the flight out stays where it is: no offer to move the first night under it
  await call('mark_leg', { trip_id: trip.trip.id, leg_key: leg.key, booked: true });
  const [p2, f2] = await open(trip.trip.id);
  await f2.locator(`.row[data-leg="${leg.key}"]`).click();
  await f2.getByRole('button', { name: 'Find flights' }).click();
  await f2.locator('.dnote').waitFor();
  assert.equal(await f2.getByRole('button', { name: 'Change the first night' }).count(), 0, 'a booked flight out is not moved');
  await p2.close();
});

test('a booked toast stays with its trip: gone once the traveller goes Home', { skip }, async () => {
  const trip = await call('create_trip', { ...TRIP, name: 'Toast' });
  const ferry = trip.legs.find((l) => l.mode === 'ferry');
  assert.ok(ferry, 'Koh Samui → Koh Phangan goes by ferry');
  const [p, f] = await open(trip.trip.id);
  await f.locator(`.row[data-leg="${ferry.key}"]`).click();
  await f.getByRole('button', { name: 'Mark booked' }).click();
  await f.locator('.toast', { hasText: 'booked' }).waitFor();
  await f.getByRole('button', { name: 'Home' }).click();
  await f.locator('.home').waitFor();
  assert.equal(await f.locator('.toast').count(), 0, 'no toast with a Next for a trip that is not on screen');
  await p.close();
});
