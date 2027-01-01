// Small helps around what the traveller already decided: a flight out that lands the next day and the first stop's
// lost night, the countries offered again after "I know where" turns into "I know when", and a single trip that opens
// directly with what is still open on it. The planner parts are skipped without Playwright.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { build } from 'esbuild';
import { startServer, connect, START, addDays, shortDay } from './helpers.mjs';

let chromium = null;
try { ({ chromium } = createRequire(import.meta.url)('playwright')); } catch { /* optional */ }
const skip = !chromium && 'Playwright not installed';

let srv, client, browser, hostJs;
const tool = (name, args = {}) => client.callTool({ name, arguments: args });
const call = async (name, args) => { const r = await tool(name, args); assert.ok(!r.isError, r.content?.[0]?.text); return r.structuredContent; };
const TRIP = { name: 'North and south', start: START, adults: 2, home_airport: 'FRA', stops: [{ place: 'Bangkok', nights: 3 }, { place: 'Chiang Mai', nights: 3 }, { place: 'Phuket', nights: 4 }] };
const NIGHT = { summary: 'Lufthansa LH 772, 21:10 FRA → 13:40 BKK (+1)', price: 1240, currency: 'EUR' };
const wipe = async () => { for (const t of (await call('list_trips')).trips) await call('delete_trip', { trip_id: t.id }); await call('plan_new_trip', { reset: true }); };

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

test('a flight out that lands the next day marks the leg, and the answer says the first night is lost', async () => {
  const t = await call('create_trip', TRIP);
  const out = t.legs.find((l) => l.kind === 'out');
  const r = await tool('choose_flight', { trip_id: t.trip.id, leg_key: out.key, ...NIGHT });
  assert.match(r.content[0].text, new RegExp(`lands on ${addDays(START, 1)}, so the first night in Bangkok \\(${START}\\) is lost`));
  assert.match(r.content[0].text, /Leave the dates as they are unless the traveller wants them changed/);
  assert.equal(r.structuredContent.legs.find((l) => l.kind === 'out').lands, addDays(START, 1));
  // A same-day flight says nothing
  const day = await tool('choose_flight', { trip_id: t.trip.id, leg_key: out.key, summary: 'Thai TG 921, 13:00 FRA → 23:10 BKK', price: 1300, currency: 'EUR' });
  assert.doesNotMatch(day.content[0].text, /is lost/);
  assert.equal(day.structuredContent.legs.find((l) => l.kind === 'out').lands, undefined);
});

test('starting the stop on the landing day keeps the flight, its booked mark and every later date', async () => {
  const t = await call('create_trip', { ...TRIP, name: 'Carried' });
  const id = t.trip.id, out = t.legs.find((l) => l.kind === 'out'), home = t.legs.find((l) => l.kind === 'home');
  await call('choose_flight', { trip_id: id, leg_key: out.key, ...NIGHT });
  await call('mark_leg', { trip_id: id, leg_key: out.key, booked: true });
  await call('mark_leg', { trip_id: id, leg_key: home.key, booked: true });      // a booked flight home must not be in the way
  const stops = t.stops.map((s, i) => ({ place: s.place, nights: i === 0 ? s.nights - 1 : s.nights, ...(s.iata && { airport: s.iata }), ...(s.lat != null && { lat: s.lat, lon: s.lon }), ...(s.island && { island: true }) }));
  const v = await call('update_trip', { trip_id: id, start: addDays(START, 1), stops });
  assert.deepEqual(v.stops.map((s) => s.nights), [2, 3, 4]);
  assert.deepEqual([v.trip.start, v.trip.end, v.stops[1].arrive], [addDays(START, 1), t.trip.end, t.stops[1].arrive], 'only the first stop starts later');
  assert.deepEqual(v.stops.map((s) => [s.place, s.iata, s.region, s.lat, s.lon]), t.stops.map((s) => [s.place, s.iata, s.region, s.lat, s.lon]), 'the stops are the same places');
  const now = v.legs.find((l) => l.kind === 'out');
  assert.equal(now.date, addDays(START, 1));
  assert.equal(now.chosen?.summary, NIGHT.summary, 'still the chosen flight, not one left on an old date');
  assert.deepEqual([now.stale, now.booked, now.leaves, now.lands], [null, true, START, undefined]);
  assert.equal(v.legs.find((l) => l.kind === 'home').booked, true);
  // The calendar has the flight leave on the day it leaves
  const { tripEvents } = await import('../src/calendar.mjs');
  const { events: ev } = tripEvents({ id, name: 'Carried', start: v.trip.start, adults: 2, home: 'FRA', stops: v.stops.map((s) => ({ place: s.place, nights: s.nights, iata: s.iata, lat: s.lat, lon: s.lon })), choices: { [now.key]: now.chosen } });
  const flight = ev.find((e) => /FRA → BKK/.test(e.summary));
  assert.ok(String(flight.sort).startsWith(START), `it leaves the evening before the first day (${flight.sort})`);
  // Moving the first day anywhere else is an ordinary change of dates: a booked flight out refuses it
  const far = await tool('update_trip', { trip_id: id, start: addDays(START, 5) });
  assert.ok(far.isError);
  assert.match(far.content[0].text, /booked/);
});

test('the tap undone: back on the day the flight leaves, it is still the chosen flight, booked or not', async () => {
  const t = await call('create_trip', { ...TRIP, name: 'There and back' });
  const id = t.trip.id, out = t.legs.find((l) => l.kind === 'out');
  await call('choose_flight', { trip_id: id, leg_key: out.key, ...NIGHT });
  await call('mark_leg', { trip_id: id, leg_key: out.key, booked: true });
  const stops = (n) => t.stops.map((s, i) => ({ place: s.place, nights: i === 0 ? n : s.nights }));
  await call('update_trip', { trip_id: id, start: addDays(START, 1), stops: stops(2) });
  const v = await call('update_trip', { trip_id: id, start: START, stops: stops(3) });
  const now = v.legs.find((l) => l.kind === 'out');
  assert.deepEqual([now.date, now.chosen?.summary, now.booked, now.leaves, now.lands, now.stale], [START, NIGHT.summary, true, undefined, addDays(START, 1), null]);
  assert.equal(v.trip.end, t.trip.end);
});

test('a flight the traveller added as booked is not carried: moving its day is still refused', async () => {
  const t = await call('create_trip', { name: 'Own flight', start: addDays(START, 1), adults: 2, home_airport: 'FRA', stops: [{ place: 'Bangkok', nights: 9 }] });
  await call('add_booked_flight', { trip_id: t.trip.id, out: { from: 'FRA', to: 'BKK', date: START, departs: '21:10', arrives: '13:40', arrive_date: addDays(START, 1), number: 'LH 772' } });
  const v = await call('open_planner', { trip_id: t.trip.id });
  assert.equal(v.legs.find((l) => l.kind === 'out').lands, undefined, 'no lost night: the trip already starts the day it lands');
  const r = await tool('update_trip', { trip_id: t.trip.id, start: addDays(START, 2), stops: [{ place: 'Bangkok', nights: 8 }] });
  assert.ok(r.isError, 'the airline has to change a booked flight first');
});

test('a start moved to a day the flight does not land on leaves the flight on its old date', async () => {
  const t = await call('create_trip', { ...TRIP, name: 'Not carried' });
  const out = t.legs.find((l) => l.kind === 'out');
  await call('choose_flight', { trip_id: t.trip.id, leg_key: out.key, ...NIGHT });
  const v = await call('update_trip', { trip_id: t.trip.id, start: addDays(START, 2) });
  const now = v.legs.find((l) => l.kind === 'out');
  assert.equal(now.chosen, null);
  assert.equal(now.stale?.summary, NIGHT.summary);
});

test('"I know when" after "I know where" compares that country and the best matches for the dates again', async () => {
  await wipe();
  // From words with dates, one country is the only one compared
  let d = (await call('save_new_trip_draft', { way: 'prompt', country: 'Japan', free_from: addDays(START, 30), free_until: addDays(START, 60), min_nights: 10, max_nights: 14, home_airports: ['FRA'] })).draft;
  assert.equal(d.way, 'where');
  assert.equal(d.compare.length, 1);
  const only = d.compare[0];
  // Back to "I know where" before the countries were shown: their country is still the only one compared
  await call('save_new_trip_draft', { way: 'when', step: 'when' });
  d = (await call('save_new_trip_draft', { way: 'where', step: 'flights' })).draft;
  assert.deepEqual(d.compare, [only]);
  d = (await call('save_new_trip_draft', { way: 'when', step: 'when' })).draft;
  d = (await call('save_new_trip_draft', { step: 'where' })).draft;
  assert.equal(d.compare.length, 4, 'four to compare again');
  assert.equal(d.compare[0], only, 'their country stays, first');
  assert.equal(new Set(d.compare).size, 4);
  // Countries the traveller then picks themselves are left alone
  d = (await call('save_new_trip_draft', { compare: ['Portugal'] })).draft;
  d = (await call('save_new_trip_draft', { step: 'flights' })).draft;
  assert.equal(d.compare.length, 1);
});

test('one trip and no draft: the start screen names it, with what is still open, worked out at that moment', async () => {
  await wipe();
  const t = await call('create_trip', { ...TRIP, name: 'Only one' });
  let r = await tool('open_planner');
  assert.equal(r.structuredContent.screen, 'home', 'the tool still answers with the start screen');
  assert.equal(r.structuredContent.sole, t.trip.id);
  assert.match(r.content[0].text, /the planner shows Only one directly/);
  assert.match(r.content[0].text, /Still open: flight Frankfurt am Main → Bangkok on /);
  assert.match(r.content[0].text, /hotels? in Bangkok/);
  const out = t.legs.find((l) => l.kind === 'out');
  await call('choose_flight', { trip_id: t.trip.id, leg_key: out.key, summary: 'Thai TG 921, 13:00 FRA → 23:10 BKK', price: 1300, currency: 'EUR' });
  r = await tool('open_planner', { trip_id: t.trip.id });
  assert.match(r.content[0].text, /Still open: /);
  assert.doesNotMatch(r.content[0].text, /Still open: flight Frankfurt am Main → Bangkok/);
  // A second trip, or a new trip being set up, and there is a choice again: no trip is opened for the traveller
  await call('plan_new_trip', { way: 'when', step: 'when' });
  r = await tool('open_planner');
  assert.equal(r.structuredContent.sole, undefined);
  await call('plan_new_trip', { reset: true });
  const two = await call('create_trip', { ...TRIP, name: 'Second' });
  r = await tool('open_planner');
  assert.equal(r.structuredContent.sole, undefined);
  assert.doesNotMatch(r.content[0].text, /directly/);
  // Where each of its places is comes along, for the world on the start screen
  for (const x of r.structuredContent.trips) { assert.equal(x.at.length, x.places.length); assert.ok(x.at.every(([lon, lat]) => lon > 97 && lon < 106 && lat > 5 && lat < 21), `${x.name}: ${JSON.stringify(x.at)}`); }
  await call('delete_trip', { trip_id: two.trip.id });
});

test('a trip that begins and ends at home by train is shown by the places it goes to, and a longer one says there are more', async () => {
  const home = { place: 'Munich', nights: 0, lat: 48.14, lon: 11.58 }, far = ['Verona', 'Bologna', 'Florence', 'Siena', 'Rome', 'Naples'].map((place) => ({ place, nights: 1, country: 'Italy' }));
  await call('create_trip', { name: 'By train to Italy', start: START, adults: 2, getting_there: 'train', stops: [home, ...far.slice(0, 2), home] });
  await call('create_trip', { name: 'All the way south', start: addDays(START, 30), adults: 2, getting_there: 'train', stops: [home, ...far, home] });
  const rows = (await tool('open_planner')).structuredContent.trips, [short, long] = ['By train to Italy', 'All the way south'].map((n) => rows.find((t) => t.name === n));
  assert.deepEqual([short.places, short.at.length, short.more], [['Verona', 'Bologna'], 2, undefined]);
  assert.deepEqual([long.places.length, long.more], [5, true]);
  await wipe();
});

const open = async (args, size = [390, 1400]) => {
  const p = await browser.newPage({ viewport: { width: size[0], height: size[1] } });
  p.on('pageerror', (e) => console.error('page error:', e.message));
  await p.goto(`${srv.base}/__host`);
  await p.evaluate(([u, a, s]) => window.startHost(u, a, 'light', { inline: [s[0], 400], full: s, tool: 'open_planner' }), [srv.url, args, size]);
  return [p, p.frameLocator('#planner')];
};

test('the planner opens the one trip directly, and Home still shows the start screen', { skip }, async () => {
  await wipe();
  const t = await call('create_trip', { ...TRIP, name: 'Only one' });
  const [p, f] = await open({});
  await f.getByRole('button', { name: 'Open planner' }).click().catch(() => {});
  await p.waitForFunction(() => document.querySelector('#planner')?.contentWindow?.__pinroute?.screen === 'trip');
  assert.equal(await p.evaluate(() => document.querySelector('#planner').contentWindow.__pinroute.view.trip.id), t.trip.id);
  await f.getByRole('button', { name: 'Home', exact: true }).click();
  await p.waitForFunction(() => document.querySelector('#planner')?.contentWindow?.__pinroute?.screen === 'home');
  await p.waitForTimeout(400);
  assert.equal(await p.evaluate(() => document.querySelector('#planner').contentWindow.__pinroute.screen), 'home', 'Home stays on the start screen');
  await p.close();
});

test('the first stop says the night is lost, and one tap starts it on the landing day', { skip }, async () => {
  await wipe();
  const t = await call('create_trip', { ...TRIP, name: 'Night flight' });
  const out = t.legs.find((l) => l.kind === 'out'), lands = addDays(START, 1);
  await call('choose_flight', { trip_id: t.trip.id, leg_key: out.key, ...NIGHT });
  const stop = async (f) => { await f.getByRole('button', { name: 'Open planner' }).click().catch(() => {}); await f.locator('#app[data-layout="app"]').waitFor(); await f.locator('.row[data-stop="0"]').click(); };
  // A hotel marked booked there: the line stays, the tap is not offered
  const stay = t.stays.find((x) => x.stop === 0);
  await call('choose_stay', { trip_id: t.trip.id, stay_key: stay.key, name: 'Riverside', price: 300, currency: 'EUR', booked: true });
  let [p, f] = await open({ trip_id: t.trip.id });
  await stop(f);
  await f.locator('.lost-night').waitFor();
  assert.equal(await f.locator('.lost-night button').count(), 0);
  await p.close();
  await call('clear_stay', { trip_id: t.trip.id, stay_key: stay.key });
  [p, f] = await open({ trip_id: t.trip.id });
  await stop(f);
  const note = f.locator('.lost-night');
  await note.waitFor();
  assert.match((await note.textContent()).replace(/\s+/g, ' '), new RegExp(`Your flight lands on ${shortDay(lands)}, so the night of ${shortDay(START)} is lost\\.`));
  assert.equal(await f.locator('.lost-night').count(), 1, 'one line, on the stop only');
  const go = note.getByRole('button', { name: `Start on ${shortDay(lands)}` });
  assert.ok((await go.boundingBox()).height >= 44, 'a finger-sized target');
  await go.click();
  await note.waitFor({ state: 'detached' });
  const v = await call('open_planner', { trip_id: t.trip.id });
  assert.deepEqual(v.stops.map((s) => s.nights), [2, 3, 4]);
  assert.deepEqual([v.trip.start, v.trip.end], [lands, t.trip.end]);
  assert.equal(v.legs.find((l) => l.kind === 'out').chosen?.summary, NIGHT.summary);
  assert.match(await p.evaluate(() => window.__context.at(-1)?.content[0].text || ''), /moved the start of Bangkok/);
  await p.close();
});
