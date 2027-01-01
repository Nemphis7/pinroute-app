// The booking links saved on a trip open for everyone who travels now, and on the day the ride is on: someone joins or
// drops out (the 12Go search of a ferry, a hotel's Booking.com page), or a trip planned without dates gets them.
// Runs in the stand-in host; the screens are skipped where Playwright is missing.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { build } from 'esbuild';
import { startServer, connect, START, addDays, toTrip } from './helpers.mjs';
import { fakeTravelpayouts } from './fake-travelpayouts.mjs';
import { partyLink } from '../src/hotels.mjs';
import * as store from '../src/store.mjs';
import { tripEvents } from '../src/calendar.mjs';

let chromium = null;
try { ({ chromium } = createRequire(import.meta.url)('playwright')); } catch { /* optional */ }
const skip = !chromium && 'Playwright not installed';

let srv, client, browser, hostJs;
const reply = async (name, args, c = client) => { const r = await c.callTool({ name, arguments: args }); assert.ok(!r.isError, r.content?.[0]?.text); return r; };
const call = async (name, args, c) => (await reply(name, args, c)).structuredContent;
const ISLANDS = [{ place: 'Bangkok', nights: 2 }, { place: 'Koh Samui', nights: 3 }, { place: 'Koh Phangan', nights: 3 }];
const trip = (c) => call('create_trip', { name: 'Islands', start: START, adults: 2, home_airport: 'FRA', stops: ISLANDS }, c);
const ferryOf = (v) => v.legs.find((l) => l.mode === 'ferry');
const FERRIES = [{ mode: 'ferry', operator: 'Lomprayah', depart: '08:00', arrive: '08:30', price: 10, currency: 'EUR' }, { mode: 'drive', price: 20, currency: 'EUR' }, { mode: 'ferry', operator: 'Seatran' }];
const saveFerry = async (v, c) => {
  const at = { trip_id: v.trip.id, leg_key: ferryOf(v).key };
  await call('save_transport_options', { ...at, options: FERRIES }, c);
  return call('choose_transport', { ...at, option: 0 }, c);
};
const asked = (url) => { const u = new URL(url); return [u.host, u.searchParams.get('date'), u.searchParams.get('people')]; };
const party = (url) => { const q = new URL(url).searchParams; return [q.get('group_adults'), q.get('group_children'), q.getAll('age').join()]; };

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

test('a hotel\'s Booking.com page turns to who travels now, and only a page that was for all of them', () => {
  const page = 'https://www.booking.com/hotel/pt/x.html?aid=8132308&checkin=2027-03-10&checkout=2027-03-13&no_rooms=1&group_adults=2&group_children=2&age=6&age=9&selected_currency=EUR&label=a%20b';
  const two = { adults: 2 }, family = { adults: 2, children: [6, 9] };
  assert.equal(partyLink(page, family, { adults: 3, children: [6] }), 'https://www.booking.com/hotel/pt/x.html?aid=8132308&checkin=2027-03-10&checkout=2027-03-13&no_rooms=1&selected_currency=EUR&label=a%20b&group_adults=3&group_children=1&age=6');
  assert.deepEqual(party(partyLink(page, family, two)), ['2', '0', '']);
  assert.deepEqual(party(partyLink(page, family, { adults: 2, children: [7, 9] })), ['2', '2', '7,9'], 'an age corrected');
  assert.deepEqual(party(partyLink('https://booking.com/hotel/x.html?group_adults=2', two, family)), ['2', '2', '6,9'], 'no children on it, none travelled');
  const own = new URL(partyLink(`${page}&req_adults=2&req_children=2&req_age=6&req_age=9`, family, two));
  assert.ok(![...own.searchParams.keys()].some((k) => k.startsWith('req_')), 'the fields that repeat the party for the rooms go');
  for (const [link, was] of [[page, two], [page, { adults: 4, children: [6, 9] }], ['https://www.booking.com/hotel/pt/x.html', two], ['https://www.booking.com.example.org/x?group_adults=2', two], ['https://www.expedia.com/x?group_adults=2', two], ['not a link', two]]) {
    assert.equal(partyLink(link, was, { adults: 5 }), link);
  }
});

test('someone joins: the ferry chosen, the ones to choose from and the hotels open for everyone', async () => {
  let v = await saveFerry(await trip()), l = ferryOf(v);
  const trip_id = v.trip.id, day = l.date, [bkk, samui, phangan] = v.stays;
  const page = (s) => `https://www.booking.com/hotel/th/${s.stop}.html?checkin=${s.checkin}&checkout=${s.checkout}&group_adults=2&no_rooms=1&group_children=0`;
  await call('save_stay_options', { trip_id, stay_key: bkk.key, options: [{ name: 'Riva Surya', link: page(bkk) }, { name: 'No page' }] });
  await call('choose_stay', { trip_id, stay_key: samui.key, name: 'Anantara', price: 600, currency: 'EUR', link: page(samui) });
  await call('choose_stay', { trip_id, stay_key: phangan.key, name: 'Panviman', price: 700, currency: 'EUR', link: page(phangan), booked: true });
  assert.deepEqual(asked(l.chosen.link), ['12go.asia', day, '2']);

  v = await call('update_trip', { trip_id, children: [6, 9] }); l = ferryOf(v);
  assert.deepEqual([asked(l.chosen.link), l.chosen.price, l.chosen.source], [['12go.asia', day, '4'], 40, '12Go']);
  assert.deepEqual(l.rides.map((o) => o.book && [o.book.site, ...asked(o.book.url)]), [['12Go', '12go.asia', day, '4'], undefined, ['12Go', '12go.asia', day, '4']]);
  assert.deepEqual([v.stays[0].options[0].link, v.stays[1].chosen.link, v.stays[2].chosen.link].map(party), [['2', '2', '6,9'], ['2', '2', '6,9'], ['2', '2', '6,9']]);
  assert.equal(v.stays[2].chosen.booked, true);
  assert.equal(new URL(v.stays[0].options[0].link).searchParams.get('checkin'), bkk.checkin);
  assert.equal(v.stays[0].options[1].link, null);

  // The option's own link, sent back by the planner, is the one kept with the hotel
  v = await call('choose_stay', { trip_id, stay_key: bkk.key, name: 'Riva Surya', link: v.stays[0].options[0].link });
  v = await call('update_trip', { trip_id, children: [7, 9] });
  assert.deepEqual(party(v.stays[0].chosen.link), ['2', '2', '7,9'], 'the same number, one of them older');

  // A ferry booked for four keeps its price when one drops out, until it is no longer booked
  await call('mark_leg', { trip_id, leg_key: l.key, booked: true });
  v = await call('update_trip', { trip_id, children: [9] });
  assert.deepEqual([asked(ferryOf(v).chosen.link)[2], ferryOf(v).chosen.price], ['3', 40]);
  v = await call('mark_leg', { trip_id, leg_key: l.key, booked: false });
  assert.deepEqual([asked(ferryOf(v).chosen.link)[2], ferryOf(v).chosen.price], ['3', 30]);
  // Another name for the trip changes no link
  const before = v.stays[0].chosen.link;
  assert.equal((await call('update_trip', { trip_id, name: 'Two islands' })).stays[0].chosen.link, before);
});

test('a ferry picked before the trip has dates: no link on a day that is only a stand-in, then one on the real day', async () => {
  await call('save_new_trip_draft', { country: 'Thailand', adults: 2 });
  const trip_id = (await call('start_trip_without_flights', { country: 'Thailand' })).trip.id;
  let v = await call('update_trip', { trip_id, stops: [{ place: 'Krabi', nights: 3 }, { place: 'Koh Lanta', nights: 3 }] });
  assert.equal(v.trip.undated, true);
  v = await saveFerry(v);
  assert.deepEqual([ferryOf(v).chosen.link, ...ferryOf(v).rides.map((o) => o.book)], [null, undefined, undefined, undefined]);
  assert.match(ferryOf(v).chosen.summary, /Lomprayah/);
  const start = addDays(START, 9), day = addDays(start, 3);
  v = await call('update_trip', { trip_id, start });
  const l = ferryOf(v);
  assert.equal(l.date, day);
  assert.deepEqual([l.chosen.link, l.rides[0].book.url].map(asked), [['12go.asia', day, '2'], ['12go.asia', day, '2']]);
  const found = await call('find_transport', { trip_id, leg_key: l.key });
  assert.deepEqual([found.options[0].book.url, found.sites[0].url].map(asked), [['12go.asia', day, '2'], ['12go.asia', day, '2']]);
});

test('a booked flight added for one more traveller takes the ferry and the hotel along', async () => {
  let v = await saveFerry(await trip());
  const trip_id = v.trip.id, stay = v.stays[1];
  await call('choose_stay', { trip_id, stay_key: stay.key, name: 'Anantara', price: 600, currency: 'EUR', link: 'https://www.booking.com/hotel/th/anantara.html?group_adults=2&group_children=0' });
  const out = v.legs.find((l) => l.kind === 'out');
  v = await call('add_booked_flight', { trip_id, adults: 3, out: { from: out.from, to: out.to, date: out.date, depart: '09:00', arrive: '23:30', airline: 'Thai Airways' } });
  assert.equal(v.trip.adults, 3);
  assert.deepEqual([asked(ferryOf(v).chosen.link)[2], ferryOf(v).chosen.price, party(v.stays[1].chosen.link)[0]], ['3', 30, '3']);
  assert.equal(party((await call('update_trip', { trip_id, adults: 4 })).stays[1].chosen.link)[0], '4');
  // Booked now, it is kept at the price for those who travel now
  assert.equal(ferryOf(await call('mark_leg', { trip_id, leg_key: ferryOf(v).key, booked: true })).chosen.price, 40);
});

test('a trip saved before its links followed is right when it is opened, and a place name with a bar in it keeps the day', async () => {
  let v = await saveFerry(await trip());
  const trip_id = v.trip.id, key = ferryOf(v).key, t = store.getTrip(store.LOCAL, trip_id), old = 'https://12go.asia/en/travel/koh-samui/koh-phangan?date=2026-01-01&people=1';
  store.putTrip(store.LOCAL, { ...t, choices: { ...t.choices, [key]: { ...t.choices[key], link: old } }, rides: { [key]: { ...t.rides[key], options: t.rides[key].options.map((o) => (o.book ? { ...o, book: { ...o.book, url: old } } : o)) } } });
  v = await call('open_planner', { trip_id });
  assert.deepEqual([ferryOf(v).chosen.link, ferryOf(v).rides[2].book.url].map(asked), [['12go.asia', ferryOf(v).date, '2'], ['12go.asia', ferryOf(v).date, '2']]);
  const inCalendar = tripEvents(store.getTrip(store.LOCAL, trip_id)).events.filter((e) => e.url?.includes('12go')).map((e) => asked(e.url));
  assert.deepEqual(inCalendar, [['12go.asia', ferryOf(v).date, '2']]);

  v = await call('create_trip', { name: 'Bar', start: START, adults: 2, stops: [{ place: 'Qwxtown | North pier', nights: 2 }, { place: 'Zqvtown', nights: 2 }] });
  const l = v.legs[0];
  v = await call('save_transport_options', { trip_id: v.trip.id, leg_key: l.key, options: [{ mode: 'bus' }] });
  assert.deepEqual(asked(v.legs[0].rides[0].book.url), ['12go.asia', l.date, '2']);
});

test('a partner link gives way to the plain search when it no longer fits, and comes back with the next look', async () => {
  const fake = await fakeTravelpayouts();
  const other = await startServer(null, { TRAVELPAYOUTS_API_URL: fake.url, TRAVELPAYOUTS_TOKEN: 'tp-test', TRAVELPAYOUTS_MARKER: '123456', TRAVELPAYOUTS_TRS: '987', TRANSPORT_PARTNER_LINKS: '12go' });
  const c = await connect(other.url);
  try {
    let v = await saveFerry(await trip(c), c), l = ferryOf(v);
    const trip_id = v.trip.id, isPartner = (x) => x.startsWith('https://aviasales.tp.st/');
    assert.ok(isPartner(l.chosen.link) && isPartner(l.rides[0].book.url) && l.rides[0].book.partner);
    assert.doesNotMatch(JSON.stringify(v), /"search":"https:\/\/12go/, 'the plain search beside it stays on the server');
    v = await call('update_trip', { trip_id, name: 'Same two' }, c);
    assert.ok(isPartner(ferryOf(v).chosen.link), 'nobody joined');
    v = await call('update_trip', { trip_id, adults: 3 }, c); l = ferryOf(v);
    assert.deepEqual([asked(l.chosen.link)[2], asked(l.rides[0].book.url)[2], l.rides[0].book.partner], ['3', '3', false]);
    l = ferryOf(await saveFerry(v, c));
    assert.ok(isPartner(l.chosen.link) && l.rides[0].book.partner);
    // Kept on its new day it is a partner link for that day, and still turns plain for one more
    await call('set_nights', { trip_id, stop: 0, nights: 3 }, c);
    v = await call('open_planner', { trip_id }, c);
    l = ferryOf(await call('choose_transport', { trip_id, leg_key: ferryOf(v).key, same_ride: true }, c));
    assert.ok(isPartner(l.chosen.link));
    l = ferryOf(await call('update_trip', { trip_id, adults: 4 }, c));
    assert.deepEqual(asked(l.chosen.link), ['12go.asia', ferryOf(v).date, '4']);
  } finally { await c.close(); other.server.close(); fake.close(); }
});

test('in the planner: one more traveller in the details, and the open ferry is searched and booked for three', { skip }, async () => {
  for (const chosen of [false, true]) {
    let v = await trip();
    if (chosen) v = await saveFerry(v);
    const p = await browser.newPage({ viewport: { width: 1160, height: 900 } });
    p.on('pageerror', (e) => console.error('page error:', e.message));
    await p.goto(`${srv.base}/__host`);
    await p.evaluate(([u, a]) => window.startHost(u, a, 'light', { inline: [760, 420], full: [1160, 900] }), [srv.url, { trip_id: v.trip.id }]);
    const f = p.frameLocator('#planner');
    await f.getByRole('button', { name: 'Open planner' }).click();
    await f.locator('#app[data-layout="app"]').waitFor();
    await f.locator(`.row[data-leg="${ferryOf(v).key}"]`).click();
    const opens = async (name) => {
      const n = await p.evaluate(() => window.__links.length);
      await f.getByRole('button', { name }).first().click();
      await p.waitForFunction((k) => window.__links.length > k, n);
      return asked(await p.evaluate(() => window.__links.at(-1)))[2];
    };
    assert.equal(await opens(/^Search 12Go for/), '2');
    await toTrip(f);
    await f.locator('#trip-menu').click();
    await f.getByText('Rename and details…').click();
    await f.locator('#ed-adults').fill('3');
    await f.getByRole('button', { name: 'Save', exact: true }).click();
    await f.locator('#sub', { hasText: '3 travellers' }).waitFor({ state: 'attached' });
    await f.locator(`.row[data-leg="${ferryOf(v).key}"]`).click();
    assert.equal(await opens(/^Search 12Go for/), '3');
    if (chosen) for (const name of ['Book on 12Go', 'Check on 12Go']) assert.equal(await opens(name), '3', name);
    await p.close();
  }
});
