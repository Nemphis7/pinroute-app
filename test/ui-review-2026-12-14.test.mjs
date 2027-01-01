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
const longDay = (iso) => new Intl.DateTimeFormat('en-GB', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' }).format(new Date(`${iso}T00:00:00Z`));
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
  let trip = null, leg = null, cheap = null;
  for (let i = 0; i < 30 && !leg; i++) {
    trip = await call('create_trip', { ...TRIP, name: `Out ${i}`, start: addDays(START, i) });
    const out = trip.legs.find((l) => l.kind === 'out');
    const cal = (await call('search_flights', { origin: out.from, destination: out.to, date: out.date, adults: 2, flex_days: 2 })).calendar.filter((c) => c.lowest != null || c.best != null);
    const val = (c) => c.lowest ?? c.best, low = cal.reduce((a, b) => (val(b) < val(a) ? b : a)), here = cal.find((c) => c.date === out.date);
    if (here && low.date !== out.date && val(low) < val(here)) { leg = out; cheap = low.date; }
  }
  assert.ok(leg, 'a start with a cheaper day nearby');
  const [p, f] = await open(trip.trip.id);
  await f.locator(`.row[data-leg="${leg.key}"]`).click();
  await f.getByRole('button', { name: 'Find flights' }).click();
  await f.locator('.dnote').waitFor();
  const note = await f.locator('.dnote').textContent();
  assert.doesNotMatch(note, /nights at the stops/, 'the nights at the stops never move the flight out');
  assert.match(note, /The flight out is on the trip's first night/);
  // One tap opens the trip's details with the first night moved to the cheaper day, and says what saving does
  await f.getByRole('button', { name: /^Fly .* instead/ }).click();
  await f.locator('#ed-start').waitFor();
  const shift = Math.round((Date.parse(cheap) - Date.parse(leg.date)) / 864e5);
  assert.equal(await f.locator('#ed-start').inputValue(), addDays(trip.trip.start, shift), 'the first night moves by as many days as the flight out');
  assert.match(await f.locator('#ed-note').textContent(), new RegExp(`moves the whole trip ${Math.abs(shift)} days? ${shift < 0 ? 'earlier' : 'later'}`));
  assert.equal(await f.locator(':focus').textContent(), 'Save', 'Save has the focus, so a phone keyboard does not cover the note');
  // Nothing is saved until Save: Cancel leaves the trip as it was
  await f.getByRole('button', { name: 'Cancel' }).click();
  assert.equal((await call('list_trips', {})).trips.find((t) => t.id === trip.trip.id).start, trip.trip.start);
  // Saved, the trip starts on the cheaper day and the fares for that day are looked up for the flight out
  await f.getByRole('button', { name: /^Fly .* instead/ }).click();
  await f.getByRole('button', { name: 'Save' }).click();
  await f.locator('.leg-hero', { hasText: longDay(cheap) }).waitFor();
  await f.locator('.dnote').waitFor();
  assert.match(await f.locator('.dnote').textContent(), /is the cheapest day around it|costs .* less/);
  await p.close();
  await call('update_trip', { trip_id: trip.trip.id, start: trip.trip.start });   // back to the day the booked checks below expect
  // The plain Rename and details still starts in the name field
  const [p1, f1] = await open(trip.trip.id);
  await f1.getByRole('button', { name: 'Trip', exact: true }).click();
  await f1.getByRole('menuitem', { name: 'Rename and details…' }).click();
  await f1.locator('#ed-name:focus').waitFor();
  assert.equal(await f1.locator('#ed-note').count(), 0);
  await p1.close();
  // a booked hotel would stay on the old dates: no offer to move the trip under it
  const stay = (await call('open_planner', { trip_id: trip.trip.id })).stays[0];
  await call('choose_stay', { trip_id: trip.trip.id, stay_key: stay.key, name: 'Riverside Inn', booked: true });
  const [p3, f3] = await open(trip.trip.id);
  await f3.locator(`.row[data-leg="${leg.key}"]`).click();
  await f3.getByRole('button', { name: 'Find flights' }).click();
  await f3.locator('.dnote').waitFor();
  assert.equal(await f3.getByRole('button', { name: /^Fly .* instead/ }).count(), 0, 'a booked hotel is not left behind');
  await p3.close();
  await call('choose_stay', { trip_id: trip.trip.id, stay_key: stay.key, name: 'Riverside Inn', booked: false });
  // booked, the flight out stays where it is: no offer to move the first night under it
  await call('mark_leg', { trip_id: trip.trip.id, leg_key: leg.key, booked: true });
  const [p2, f2] = await open(trip.trip.id);
  await f2.locator(`.row[data-leg="${leg.key}"]`).click();
  await f2.getByRole('button', { name: 'Find flights' }).click();
  await f2.locator('.dnote').waitFor();
  assert.equal(await f2.getByRole('button', { name: /^Fly .* instead/ }).count(), 0, 'a booked flight out is not moved');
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

// 18 Dec: the flight home cheaper on a nearby day: one tap stays longer at (or leaves earlier from) the last stop
test('the flight home, cheaper on another day: one tap changes the nights at the last stop, nothing earlier moves', { skip }, async () => {
  let trip = null, leg = null, cheap = null;
  for (let i = 0; i < 30 && !leg; i++) {
    trip = await call('create_trip', { ...TRIP, name: `Home ${i}`, start: addDays(START, i) });
    const home = trip.legs.find((l) => l.kind === 'home');
    const cal = (await call('search_flights', { origin: home.from, destination: home.to, date: home.date, adults: 2, flex_days: 2 })).calendar.filter((c) => c.lowest != null || c.best != null);
    const val = (c) => c.lowest ?? c.best, here = cal.find((c) => c.date === home.date);
    // the strip offers the cheapest day saving 5% or more
    const low = here && cal.filter((c) => c.date !== home.date && val(here) - val(c) >= val(here) * 0.05).sort((a, b) => val(a) - val(b))[0];
    if (low) { leg = home; cheap = low.date; }
  }
  assert.ok(leg, 'a trip whose flight home is cheaper a day or two away');
  const shift = Math.round((Date.parse(cheap) - Date.parse(leg.date)) / 864e5);
  const [p, f] = await open(trip.trip.id);
  await f.locator(`.row[data-leg="${leg.key}"]`).click();
  await f.getByRole('button', { name: 'Find flights' }).click();
  await f.locator('.dnote').waitFor();
  const label = shift > 0 ? `Stay ${shift === 1 ? '1 night' : `${shift} nights`} longer in Koh Phangan` : `Leave Koh Phangan ${shift === -1 ? 'a day' : `${-shift} days`} earlier`;
  await f.getByRole('button', { name: label }).click();
  await f.locator('.leg-hero', { hasText: longDay(cheap) }).waitFor();
  await f.locator('.dnote').waitFor();
  const now = await call('open_planner', { trip_id: trip.trip.id });
  assert.equal(now.trip.start, trip.trip.start, 'the first night stays');
  assert.deepEqual(now.stops.map((x) => x.nights), [2, 3, 3 + shift], 'only the last stop changes');
  await p.close();
  // back as it was, then with the last stop's hotel booked: no offer, the hotel would be left on the old dates
  await call('set_nights', { trip_id: trip.trip.id, stop: 2, nights: 3 });
  const stay = (await call('open_planner', { trip_id: trip.trip.id })).stays.find((st) => st.place === 'Koh Phangan');
  await call('choose_stay', { trip_id: trip.trip.id, stay_key: stay.key, name: 'Bay Huts', booked: true });
  const [p2, f2] = await open(trip.trip.id);
  await f2.locator(`.row[data-leg="${leg.key}"]`).click();
  await f2.getByRole('button', { name: 'Find flights' }).click();
  await f2.locator('.dnote').waitFor();
  assert.equal(await f2.getByRole('button', { name: label }).count(), 0, 'a booked hotel at the last stop is not moved');
  await p2.close();
});
