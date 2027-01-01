// Weekly planner review, 28 Dec 2026: children travel along in everything asked and searched between two stops (the
// message to the assistant, the 12Go search), one child has an age and not "ages", a saved ride is named with the number
// choose_transport takes, and a change of nights that leaves a booking on its old day says so in the open stop.
// Runs in the stand-in host; the screens are skipped where Playwright is missing.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { build } from 'esbuild';
import { startServer, connect, START } from './helpers.mjs';
import { agesOf } from '../ui/dom.js';
import { sitesMessage, assistantMessage } from '../ui/sources.js';
import { searchSites } from '../src/transport.mjs';

let chromium = null;
try { ({ chromium } = createRequire(import.meta.url)('playwright')); } catch { /* optional */ }
const skip = !chromium && 'Playwright not installed';

let srv, client, browser, hostJs;
const reply = async (name, args) => { const r = await client.callTool({ name, arguments: args }); assert.ok(!r.isError, r.content?.[0]?.text); return r; };
const call = async (name, args) => (await reply(name, args)).structuredContent;
const STOPS = [{ place: 'Bangkok', nights: 2 }, { place: 'Koh Samui', nights: 3 }, { place: 'Koh Phangan', nights: 3 }];
const trip = (more = {}) => call('create_trip', { name: 'Islands', start: START, adults: 2, home_airport: 'FRA', stops: STOPS, ...more });
const ferryOf = (v) => v.legs.find((l) => l.mode === 'ferry');

before(async () => {
  srv = await startServer((app) => {
    app.get('/__host', (req, res) => res.type('html').send('<!doctype html><meta charset="utf-8"><body style="margin:0"><script src="/__host.js"></script>'));
    app.get('/__host.js', (req, res) => res.type('js').send(hostJs));
  });
  client = await connect(srv.url);
  if (!chromium) return;
  hostJs = (await build({ entryPoints: [new URL('./host/host.js', import.meta.url).pathname], bundle: true, format: 'iife', platform: 'browser', write: false })).outputFiles[0].text;
  browser = await chromium.launch();
});
after(async () => { await browser?.close(); await client?.close(); srv?.server.close(); });

async function host(trip_id, { phone = false } = {}) {
  const p = await browser.newPage(phone ? { viewport: { width: 390, height: 760 }, hasTouch: true } : { viewport: { width: 1160, height: 900 } });
  p.on('pageerror', (e) => console.error('page error:', e.message));
  await p.goto(`${srv.base}/__host`);
  const opts = phone ? { inline: [390, 420], full: [390, 760], context: { platform: 'mobile', safeAreaInsets: { top: 0, right: 0, bottom: 90, left: 0 } } } : { inline: [760, 420], full: [1160, 900] };
  await p.evaluate(([u, a, o]) => window.startHost(u, a, 'light', o), [srv.url, { trip_id }, opts]);
  const f = p.frameLocator('#planner');
  await f.getByRole('button', { name: 'Open planner' }).click();
  await f.locator('#app[data-layout="app"]').waitFor();
  return [p, f];
}

test('one child has an age, several have ages, in every message to the assistant', () => {
  assert.equal(agesOf([7]), 'age 7');
  assert.equal(agesOf([4, 1]), 'ages 4, 1');
  const draft = { adults: 2, children: [7], minNights: 7, maxNights: 10, from: START, until: START, sites: ['kiwi'] }, ctx = { countries: [{ id: 'Portugal', name: 'Portugal', airports: ['LIS'] }], homes: ['HAM'], stops: null };
  for (const said of [sitesMessage(draft, ctx), assistantMessage(draft, ctx)]) assert.match(said, /for 2 adults and 1 child \(age 7; under 2 fly on a lap as infants\)/);
});

test('the 12Go search between two stops counts everyone who travels, also when the assistant gives the adults', async () => {
  const at = (more) => searchSites({ from: 'Krabi', to: 'Koh Lanta', date: '2027-01-10', country: 'Thailand', ...more })[0].url;
  assert.match(at({ adults: 2, children: [4, 1] }), /people=4$/);
  assert.match(at({ adults: 2, children: null }), /people=2$/);
  assert.match(at({ adults: 8, children: [4, 1] }), /people=9$/, 'nine at most');
  const v = await trip({ children: [7, 4] }), leg_key = ferryOf(v).key, trip_id = v.trip.id;
  for (const more of [{}, { adults: 2 }]) {
    const r = await call('find_transport', { trip_id, leg_key, ...more });
    assert.match(r.sites[0].url, /^https:\/\/12go\.asia\/.*people=4$/);
    assert.deepEqual([r.leg.adults, r.leg.children], [2, [7, 4]]);
  }
  const saved = await call('save_transport_options', { trip_id, leg_key, options: [{ mode: 'ferry', operator: 'Lomprayah' }] });
  assert.match(ferryOf(saved).rides[0].book.url, /people=4$/, 'the booking button of a saved ferry');
  await call('choose_transport', { trip_id, leg_key, option: 0 });
  await call('set_nights', { trip_id, stop: 0, nights: 3 });
  const moved = await call('open_planner', { trip_id });
  const kept = await call('choose_transport', { trip_id, leg_key: ferryOf(moved).key, same_ride: true });
  assert.match(ferryOf(kept).chosen.link, /people=4$/, 'the ferry kept on its new day');
});

test('a saved ride is listed with the number that picks it', async () => {
  const v = await trip(), leg_key = ferryOf(v).key, trip_id = v.trip.id;
  const options = [{ mode: 'ferry', operator: 'Lomprayah', depart: '08:00', arrive: '08:30' }, { mode: 'ferry', operator: 'Seatran', depart: '13:00', arrive: '13:30' }];
  const saved = await reply('save_transport_options', { trip_id, leg_key, options }), found = await reply('find_transport', { trip_id, leg_key });
  for (const r of [saved, found]) {
    const [, option] = r.content[0].text.match(/^1\. Ferry with Lomprayah.*\(option (\d)\)$/m);
    const chosen = await reply('choose_transport', { trip_id, leg_key, option: Number(option) });
    assert.match(chosen.content[0].text, /Ferry, Lomprayah, 08:00–08:30/);
  }
  assert.match(saved.content[0].text, /^2\. Ferry with Seatran.*\(option 1\)$/m);
});

test('asking for ferries and buses says who travels, children too', { skip }, async () => {
  for (const [more, who] of [[{ children: [7] }, '2 adults and 1 child (age 7)'], [{ children: [4, 1] }, '2 adults and 2 children (ages 4, 1)'], [{ adults: 1 }, '1 adult']]) {
    const v = await trip(more), [p, f] = await host(v.trip.id);
    await f.locator(`.row[data-leg="${ferryOf(v).key}"]`).click();
    await f.getByRole('button', { name: 'Find ferries and buses' }).click();
    await p.waitForFunction(() => window.__messages.length > 0);
    const said = await p.evaluate(() => window.__messages.at(-1).content[0].text);
    assert.ok(said.includes(` for ${who}. Got a Plan's find_transport`), said.slice(0, 200));
    await p.close();
  }
});

test('nights that leave a booking on its old day say so in the open stop, with the way to the list', { skip }, async () => {
  const open = async (trip_id, place, phone) => { const [p, f] = await host(trip_id, { phone }); await f.locator('.row.stop', { hasText: place }).first().click(); await f.locator('.stop-hero h2', { hasText: place }).waitFor(); return [p, f]; };
  const nights = async (f, name, n) => { await f.getByRole('button', { name }).click(); await f.locator('.stop-hero .val', { hasText: `${n} nights` }).waitFor(); };
  const plus = (f) => f.locator('.stop-hero').evaluate((e) => { const a = e.getBoundingClientRect(), b = e.querySelector('[aria-label="One night more"]').getBoundingClientRect(); return [b.left - a.left, a.bottom - b.bottom, b.width, b.height].map(Math.round); });
  // The long name puts the nights on a line below it on a phone
  for (const [phone, place] of [[true, 'Bangkok'], [true, 'Nakhon Si Thammarat old town'], [false, 'Bangkok']]) {
    const where = `${phone ? 'phone' : 'computer'}, ${place}`;
    const v = await trip({ stops: [{ ...STOPS[0], place }, ...STOPS.slice(1)] }), trip_id = v.trip.id, ferry = ferryOf(v).key, stay = v.stays.find((x) => x.place === 'Koh Phangan').key;
    const hotel = (booked) => call('choose_stay', { trip_id, stay_key: stay, name: 'Panviman', price: 600, currency: 'EUR', booked });
    await call('save_transport_options', { trip_id, leg_key: ferry, options: [{ mode: 'ferry', operator: 'Lomprayah', depart: '08:00', arrive: '08:30' }] });
    await call('choose_transport', { trip_id, leg_key: ferry, option: 0 });
    await hotel(false);
    let [p, f] = await open(trip_id, place, phone);
    const late = () => f.locator('.stop-hero .sh-late button');
    await nights(f, 'One night more', 3);
    assert.equal(await late().count(), 0, `${where}: nothing is booked, so what was only saved waits in the list`);
    const unbooked = await plus(f);
    await nights(f, 'One night fewer', 2);
    await p.close();

    await call('mark_leg', { trip_id, leg_key: ferry, booked: true });
    await hotel(true);
    [p, f] = await open(trip_id, place, phone);
    assert.equal(await late().count(), 0);
    await nights(f, 'One night more', 3);
    assert.equal(await late().innerText(), '2 bookings on old dates');
    assert.deepEqual(await plus(f), unbooked, `${where}: the nights are where they are without it, for the next tap`);
    // In view first: a tap while the page still comes in makes Playwright scroll the nights up to the bar
    const thumb = await late().evaluate((b) => { b.scrollIntoView({ block: 'center' }); const r = b.getBoundingClientRect(), x = r.left + r.width / 2, y = r.top + r.height / 2; return [-21, 21].every((d) => b.contains(document.elementFromPoint(x, y + d))); });
    assert.ok(thumb, `${where}: 44 px high for a thumb`);
    await nights(f, 'One night fewer', 2);
    assert.equal(await late().count(), 0, `${where}: taken back, nothing is left on an old date`);
    await nights(f, 'One night more', 3);
    await late().click();
    const title = f.locator('#changes-t');
    assert.equal(await title.innerText(), '2 changes to sort');
    assert.equal(await title.evaluate((el) => document.activeElement === el), true, 'the focus goes along');
    const seen = await title.evaluate((el) => { const r = el.getBoundingClientRect(); return el.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)); });
    assert.ok(seen, `${where}: the list is on the screen`);
    await p.close();

    // Opened anew, the trip's own page has the list: said once is enough
    [p, f] = await host(trip_id, { phone });
    await f.locator('#changes-t').waitFor();
    assert.equal(await late().count(), 0);
    await p.close();
  }
});
