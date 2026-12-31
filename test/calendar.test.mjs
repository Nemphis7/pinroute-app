// A trip in the traveller's own calendar: the .ics events, the secret subscription link and the planner's dialog.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { build } from 'esbuild';
import { startServer, connect, THAILAND_TRIP, KBV_BKK, START, LAST_DAY, addDays } from './helpers.mjs';
import { tripCalendar, timesIn, calendarLinks } from '../src/calendar.mjs';
import { tripPage } from '../src/sharepage.mjs';
import { utcFrom } from '../src/tz.mjs';

let chromium = null;
try { ({ chromium } = createRequire(import.meta.url)('playwright')); } catch { /* optional */ }

let srv, client, tripId, browser, hostJs;
const call = async (name, args = {}) => client.callTool({ name, arguments: args });
const local = (url) => url.replace('https://pinroute.example', srv.base);
const unfold = (s) => s.replace(/\r\n /g, '');
const events = (ics) => unfold(ics).split('BEGIN:VEVENT').slice(1).map((e) => Object.fromEntries(e.split('\r\n').filter((l) => l.includes(':')).map((l) => [l.slice(0, l.indexOf(':')), l.slice(l.indexOf(':') + 1)])));

before(async () => {
  srv = await startServer((app) => {
    if (!chromium) return;
    app.get('/__host', (req, res) => res.type('html').send('<!doctype html><meta charset="utf-8"><body style="margin:0"><script src="/__host.js"></script>'));
    app.get('/__host.js', (req, res) => res.type('js').send(hostJs));
  }, { PUBLIC_URL: 'https://pinroute.example' });
  client = await connect(srv.url);
  tripId = (await call('create_trip', THAILAND_TRIP)).structuredContent.trip.id;
  await call('choose_flight', { trip_id: tripId, leg_key: KBV_BKK, summary: 'FD 3214, 18:05 KBV → 19:30 BKK', price: 120, currency: 'EUR', link: 'https://airasia.example/b' });
  await call('mark_leg', { trip_id: tripId, leg_key: KBV_BKK, booked: true, note: 'Ref ABC123' });
  const lanta = addDays(START, 9);
  await call('save_local_picks', { place: 'Koh Lanta', picks: [
    { name: 'Four island snorkel', kind: 'activity', why: 'A day on the boat', source_url: 'https://example.com/a', book_url: 'https://gyg.example/t', date: lanta, time: '09:00–16:00' },
    { name: 'Mango sticky rice stall', kind: 'food', why: 'Best on the island', source_url: 'https://example.com/b' },
  ] });
});
after(async () => { await browser?.close(); await client?.close(); srv?.server.close(); });

test('times are read from flight lines and notes', () => {
  assert.deepEqual(timesIn('Qatar Airways QR 70, 21:10 FRA → 13:40 SGN'), { dep: [21, 10], arr: [13, 40], plus: null });
  assert.deepEqual(timesIn('09:30-11:05 (+1)'), { dep: [9, 30], arr: [11, 5], plus: 1 });
  // the line a chosen or added flight is saved with: the +1 follows the arrival airport
  assert.deepEqual(timesIn('Lufthansa LH 772, 06:45 FRA → 14:00 BKK (+1)'), { dep: [6, 45], arr: [14, 0], plus: 1 });
  assert.deepEqual(timesIn('Qantas QF 2, 21:10 FRA → 06:05 SYD (+2)'), { dep: [21, 10], arr: [6, 5], plus: 2 });
  assert.deepEqual(timesIn('ferry leaves 08.30'), { dep: [8, 30], arr: null, plus: null });
  assert.equal(timesIn('Thai Airways, FRA → BKK'), null);
});

test('calendar_link gives Apple, Google and file links, and the calendar has every stop, leg and dated activity', async () => {
  const r = await call('calendar_link', { trip_id: tripId });
  const { links } = r.structuredContent;
  assert.match(links.ics, /^https:\/\/pinroute\.example\/calendar\/[\w-]{20,}\.ics$/);
  assert.equal(links.webcal, links.ics.replace('https:', 'webcal:'));
  assert.equal(links.google, `https://calendar.google.com/calendar/render?cid=${encodeURIComponent(links.webcal)}`);
  assert.match(r.content[0].text, /Apple Calendar.*\n.*Google Calendar/);
  assert.deepEqual((await call('calendar_link', { trip_id: tripId })).structuredContent.links, links, 'the link stays the same');

  const res = await fetch(local(links.ics));
  assert.equal(res.status, 200);
  assert.match(res.headers.get('content-type'), /^text\/calendar/);
  const ics = await res.text();
  assert.match(ics, /^BEGIN:VCALENDAR\r\nVERSION:2\.0\r\n/);
  assert.ok(ics.split('\r\n').every((l) => Buffer.byteLength(l) <= 75), 'lines are folded');
  const ev = events(ics);
  const stays = ev.filter((e) => e.SUMMARY.startsWith('📍'));
  assert.equal(stays.length, 7, 'one per stop with nights');
  assert.equal(stays[0]['DTSTART;VALUE=DATE'], START.replace(/-/g, ''));
  assert.equal(stays[0]['DTEND;VALUE=DATE'], addDays(START, 1).replace(/-/g, ''));
  const kbv = ev.find((e) => e.SUMMARY.includes('KBV → BKK'));
  assert.equal(kbv.DTSTART, utcFrom(`${LAST_DAY.replace(/-/g, '')}T180500`, 'Asia/Bangkok'));   // both airports are in Thailand: set in UTC
  assert.equal(kbv.DTEND, utcFrom(`${LAST_DAY.replace(/-/g, '')}T193000`, 'Asia/Bangkok'));
  assert.match(kbv.DESCRIPTION, /Booked: Ref ABC123/);
  assert.equal(kbv.URL, 'https://airasia.example/b');
  assert.ok(ev.some((e) => e.SUMMARY.startsWith('⛴️ Ferry')), 'ferries');
  assert.ok(ev.some((e) => e.SUMMARY === '✈️ Flight FRA → BKK' && e['DTSTART;VALUE=DATE']), 'a flight with no times is all day');
  const snorkel = ev.find((e) => e.SUMMARY === '🎟️ Four island snorkel');
  assert.equal(snorkel.DTSTART, `${addDays(START, 9).replace(/-/g, '')}T090000`);
  assert.equal(snorkel.URL, 'https://gyg.example/t');
  assert.ok(!ev.some((e) => e.SUMMARY.includes('Mango')), 'undated picks are not events');
  assert.match(stays.find((e) => e.SUMMARY.includes('Koh Lanta')).DESCRIPTION, /Mango sticky rice stall/);
  assert.equal(new Set(ev.map((e) => e.UID)).size, ev.length, 'every event has its own UID');
});

test('the subscribed calendar follows changes, and a new link or "stop" ends the old one', async () => {
  const { links } = (await call('calendar_link', { trip_id: tripId })).structuredContent;
  // The flight booked on the last leg would move with the dates, so it is let go while the nights change
  await call('mark_leg', { trip_id: tripId, leg_key: KBV_BKK, booked: false });
  await call('set_nights', { trip_id: tripId, stop: 0, nights: 2 });
  const ev = events(await (await fetch(local(links.ics))).text());
  assert.equal(ev.find((e) => e.SUMMARY === '📍 Bangkok')['DTEND;VALUE=DATE'], addDays(START, 2).replace(/-/g, ''));
  await call('set_nights', { trip_id: tripId, stop: 0, nights: 1 });
  await call('mark_leg', { trip_id: tripId, leg_key: KBV_BKK, booked: true, note: 'Ref ABC123' });

  const fresh = (await call('calendar_link', { trip_id: tripId, action: 'new' })).structuredContent.links;
  assert.notEqual(fresh.ics, links.ics);
  assert.equal((await fetch(local(links.ics))).status, 404);
  assert.equal((await fetch(local(fresh.ics))).status, 200);
  await call('calendar_link', { trip_id: tripId, action: 'stop' });
  assert.equal((await fetch(local(fresh.ics))).status, 404);
  assert.equal((await fetch(`${srv.base}/calendar/not-a-token.ics`)).status, 404);
});

test('hotels saved for a stop name its event', () => {
  const trip = { id: 'trp_x', name: 'Test', start: '2027-03-01', adults: 2, home: null, stops: [{ place: 'Hoi An', nights: 3, iata: 'DAD', lat: 15.88, lon: 108.33 }],
    stays: { 'stay|Hoi An|2027-03-01|2027-03-04': { name: 'Anantara Hoi An', price: 420, currency: 'EUR', booked: true, link: 'https://booking.example/h' } } };
  const [e] = events(tripCalendar(trip));
  assert.equal(e.SUMMARY, '📍 Hoi An · Anantara Hoi An');
  assert.match(e.LOCATION, /^Anantara Hoi An\\, Hoi An\\, Vietnam$/);
  assert.match(e.DESCRIPTION, /Hotel: Anantara Hoi An\\, EUR 420 \(booked\)/);
  assert.equal(e.URL, 'https://booking.example/h');
});

// Bangkok, a day trip without a night, Bangkok again, then a flight on to an island
const BKK = { place: 'Bangkok', iata: 'BKK', lat: 13.75, lon: 100.5 };
const TWICE = { id: 'trp_uid', name: 'Thailand', start: START, adults: 2, home: 'FRA', stops: [{ ...BKK, nights: 3 }, { place: 'Ayutthaya', nights: 0, iata: null, lat: 14.35, lon: 100.57 }, { ...BKK, nights: 2 }, { place: 'Koh Samui', nights: 2, iata: 'USM', lat: 9.5, lon: 100, island: true }] };
const day = (n, time) => `${addDays(START, n).replace(/-/g, '')}T${time.replace(':', '')}00`;

test('what goes past midnight ends the next day, also when only its start is known', () => {
  const ev = events(tripCalendar({ ...TWICE, activities: { a: { place: 'Bangkok', name: 'Night market', date: addDays(START, 1), time: '23:30' } },
    choices: { [`leg|BKK|USM|${addDays(START, 5)}`]: { summary: 'Bangkok Airways PG 191, dep 23:10' } } },
  { Bangkok: [{ name: 'Rooftop bar', date: addDays(START, 1), time: '22:00–01:00' }, { name: 'Jazz club', date: addDays(START, 2), time: '22:30' }, { name: 'Dance show', date: addDays(START, 2), time: '22:00' }, { name: 'Boat tour', date: addDays(START, 2), time: '09:00–16:00' },
    { name: 'Late show', date: addDays(START, 1), time: '20:00–24:00' }, { name: 'Tea house', date: addDays(START, 1), time: '10:00–10:00' }] }));
  const at = (name) => { const e = ev.find((x) => x.SUMMARY.includes(name)); return [e.DTSTART, e.DTEND]; };
  assert.deepEqual(at('Rooftop bar'), [day(1, '22:00'), day(2, '01:00')]);
  assert.deepEqual(at('Night market'), [day(1, '23:30'), day(2, '01:30')]);
  assert.deepEqual(at('Jazz club'), [day(2, '22:30'), day(3, '00:30')], 'two hours, not one');
  assert.deepEqual(at('Dance show'), [day(2, '22:00'), day(3, '00:00')]);
  assert.deepEqual(at('Boat tour'), [day(2, '09:00'), day(2, '16:00')], 'by day as before');
  assert.deepEqual(at('Late show'), [day(1, '20:00'), day(2, '00:00')]);
  // 24:00 is an end: a tour or a bus that starts then has no time the calendar could be sure of
  assert.deepEqual([timesIn('20:00–24:00').arr, timesIn('24:00'), timesIn('Night bus 24:00'), timesIn('Local bus, 24.00 EUR')], [[0, 0], null, null, null]);
  assert.deepEqual(at('Tea house'), [day(1, '10:00'), day(1, '12:00')], 'two equal times say no end, not a day long');
  assert.deepEqual(at('BKK → USM'), [day(5, '23:10'), day(6, '01:10')]);
});

test('a long way east lands two days on, when the airline\'s line does not say so', () => {
  const FCO = { place: 'Rome', iata: 'FCO', lat: 41.8, lon: 12.25 }, AKL = { place: 'Auckland', iata: 'AKL', lat: -37, lon: 174.8 };
  const flight = (summary) => events(tripCalendar({ id: 'trp_nz', name: 'NZ', start: START, adults: 2, home: null, stops: [{ ...FCO, nights: 2 }, { ...AKL, nights: 9 }], choices: { [`leg|FCO|AKL|${addDays(START, 2)}`]: { summary } } })).find((e) => e.SUMMARY.includes('FCO → AKL'));
  const landed = (n, time) => utcFrom(day(n, time), 'Pacific/Auckland');
  for (const [line, n, time] of [['QR 132, 22:00 FCO → 05:45 AKL', 4, '05:45'], ['QR 132, 22:00 FCO → 05:45 AKL (+2)', 4, '05:45'], ['QR 116, 09:00 FCO → 17:30 AKL', 3, '17:30']]) {
    const e = flight(line);
    assert.deepEqual([e.DTSTART < e.DTEND, e.DTEND], [true, landed(n, time)], line);
  }
});

test('a tour on a day trip is in the calendar, and a booked tour stays in beside an old pick of the same name', () => {
  const trip = { ...TWICE, activities: { a: { place: 'Ayutthaya', name: 'Temple bike tour', date: addDays(START, 3), time: '09:00', booked: true }, b: { place: 'Bangkok', name: 'Cooking class', date: addDays(START, 1), time: '10:00', booked: true }, c: { place: 'Bangkok', name: 'Thai boxing', date: addDays(START, 2), time: '19:00', booked: true } } };
  const picks = { Ayutthaya: [{ name: 'Boat lunch', date: addDays(START, 3), time: '12:00' }], Bangkok: [{ name: 'Cooking class', date: addDays(START, -300), time: '18:00' }, { name: 'Thai boxing', date: addDays(START, 1), time: '19:00' }] };
  const ev = events(tripCalendar(trip, picks)), named = (x) => ev.filter((e) => e.SUMMARY === `🎟️ ${x}`).map((e) => e.DTSTART);
  assert.deepEqual([named('Temple bike tour'), named('Boat lunch'), named('Cooking class')], [[day(3, '09:00')], [day(3, '12:00')], [day(1, '10:00')]]);
  assert.deepEqual(named('Thai boxing').sort(), [day(1, '19:00'), day(2, '19:00')], 'planned for one day, booked for another: both are there');
  assert.ok(!ev.some((e) => e.SUMMARY.startsWith('📍 Ayutthaya')), 'no stay where no night is');
  assert.match(tripPage(trip, picks, {}), /Temple bike tour/);
});

test('what is planned for the day between two stays at one place comes once, in the calendar and on the shared page', () => {
  const trip = { ...TWICE, activities: { a: { place: 'Bangkok', name: 'Thai boxing', date: addDays(START, 3), time: '19:00' } } }, picks = { Bangkok: [{ name: 'Cooking class', date: addDays(START, 3), time: '09:00', why: 'Small groups' }] };
  const ev = events(tripCalendar(trip, picks));
  assert.equal(new Set(ev.map((e) => e.UID)).size, ev.length, 'no event twice');
  const html = tripPage(trip, picks, {});
  for (const name of ['Cooking class', 'Thai boxing']) {
    assert.equal(ev.filter((e) => e.SUMMARY === `🎟️ ${name}`).length, 1, name);
    assert.equal(html.split(`<b>🎟️ ${name}</b>`).length - 1, 1, `${name} on the page`);
  }
  // A place written in two ways is one place, with one list of picks
  const spelt = { ...TWICE, stops: TWICE.stops.map((x, i) => (i === 2 ? { ...x, place: 'bangkok' } : x)) };
  assert.equal(events(tripCalendar(spelt, { ...picks, bangkok: picks.Bangkok })).filter((e) => e.SUMMARY === '🎟️ Cooking class').length, 1);
});

test('a lone carriage return or a control character in a name never reaches the file', () => {
  const ics = tripCalendar({ ...TWICE, name: 'Thai\x00land\rX-EVIL:1' }, { Bangkok: [{ name: 'Note\rBEGIN:VALARM\rACTION:DISPLAY', date: addDays(START, 1), why: 'bell \x07 esc \x1b[31m next \x85 line\r\nand a\ttab' }] });
  assert.deepEqual(ics.replace(/\r\n/g, '').match(/(?!\t)\p{Cc}/gu), null);
  assert.doesNotMatch(ics, /^(?:X-EVIL|BEGIN:VALARM|ACTION)/m);
  const [note] = events(ics).filter((e) => e.SUMMARY.startsWith('🎟️'));
  assert.equal(note.SUMMARY, '🎟️ Note\\nBEGIN:VALARM\\nACTION:DISPLAY', 'a line break stays one, written the way the format has it');
  assert.equal(note.DESCRIPTION, 'bell  esc [31m next  line\\nand a\ttab');
});

test('an event keeps the identifier it has always had: with another one a subscribed calendar shows it twice', () => {
  const ev = events(tripCalendar({ ...TWICE, stops: [TWICE.stops[0], TWICE.stops[3]], activities: { a: { place: 'Bangkok', name: 'Night Market', date: addDays(START, 1), time: '19:00' } } }, { Bangkok: [{ name: 'Cooking Class', date: addDays(START, 2), time: '09:00–12:00' }] }));
  assert.deepEqual(Object.fromEntries(ev.map((e) => [e.SUMMARY, e.UID])), {
    '✈️ Flight FRA → BKK': 'a62ebef09623a0b8295c@pinroute', '📍 Bangkok': 'fd1302c9260135af5368@pinroute', '🎟️ Night Market': 'd61e5953d5a8e0378da0@pinroute', '🎟️ Cooking Class': '3dc17fccde7d27b63879@pinroute',
    '✈️ Flight BKK → USM': '3611d91a6e5b38fcfbd8@pinroute', '📍 Koh Samui': '34a8f13584668686f795@pinroute', '✈️ Flight USM → FRA': 'fdd20410a273d8c19b76@pinroute',
  });
});

test('without a public address there is no link', () => {
  assert.equal(calendarLinks('abcdefghijklmnopqrstuv', {}), null);
  assert.match(calendarLinks('abcdefghijklmnopqrstuv', { RAILWAY_PUBLIC_DOMAIN: 'x.up.railway.app' }).ics, /^https:\/\/x\.up\.railway\.app\/calendar\//);
});

test('the planner adds a trip to Apple or Google Calendar', { skip: !chromium && 'Playwright not installed' }, async () => {
  hostJs = (await build({ entryPoints: [new URL('./host/host.js', import.meta.url).pathname], bundle: true, format: 'iife', platform: 'browser', write: false })).outputFiles[0].text;
  browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1200, height: 1000 } });
  page.on('pageerror', (e) => console.error('page error:', e.message));
  await page.goto(`${srv.base}/__host`);
  await page.evaluate(([u, a]) => window.startHost(u, a, 'light', { inline: [760, 420], full: [1100, 900], tool: 'open_planner' }), [srv.url, { trip_id: tripId }]);
  const f = page.frameLocator('#planner');
  await f.locator('#app[data-screen]').waitFor();
  await f.getByRole('button', { name: /^Open (planner|Got a Plan)$/ }).click();
  await f.locator('#app[data-layout="app"]').waitFor();
  await f.locator('#trip-cal').click();
  const dlg = f.getByRole('dialog', { name: 'Add to your calendar' });
  await dlg.locator('#cal-apple').waitFor();
  const links = (await call('calendar_link', { trip_id: tripId })).structuredContent.links;
  assert.equal(await dlg.locator('#cal-url').inputValue(), links.ics);
  await dlg.locator('#cal-apple').click();
  await dlg.locator('#cal-google').click();
  await page.waitForFunction(() => window.__links.length >= 2);
  assert.deepEqual(await page.evaluate(() => window.__links.slice(-2)), [links.webcal, links.google]);
  // In Claude, one tap asks Claude for a Home Screen widget built on the trip's calendar address
  assert.equal(await dlg.locator('#cal-widget-tip').count(), 0);
  // A message the host refuses says so in the window, and the button comes back
  await page.evaluate(() => { window.__refuseMessages = true; });
  await dlg.locator('#cal-widget').click();
  await dlg.getByText('Claude did not get that message').waitFor();
  assert.equal(await dlg.locator('#cal-widget').isEnabled(), true);
  await page.evaluate(() => { window.__refuseMessages = false; });
  const before = await page.evaluate(() => window.__messages.length);
  await dlg.locator('#cal-widget').click();
  await page.waitForFunction((n) => window.__messages.length > n, before);
  const msg = await page.evaluate(() => window.__messages.at(-1).content[0].text);
  assert.match(msg, /^Make me a Home Screen widget for my trip "/);
  assert.ok(msg.includes(links.ics), msg);
  assert.match(msg, /\[Got a Plan planner\]$/);
  assert.doesNotMatch(msg, /answer key|Use only Got a Plan/);
  await dlg.getByText('Asked Claude in the chat').waitFor();
  assert.equal(await dlg.locator('#cal-widget').isDisabled(), true);
  // A new link stops the address Claude was given, so the widget can be asked for again
  await dlg.getByRole('button', { name: 'New link' }).click();
  await dlg.getByText(/Pro or Max plan/).waitFor();
  assert.equal(await dlg.locator('#cal-widget').isEnabled(), true);
  await dlg.getByRole('button', { name: 'Done' }).click();
  await dlg.waitFor({ state: 'detached' });
  await page.close();
});

test('outside Claude the calendar window points to the phone\'s calendar widget instead', { skip: !chromium && 'Playwright not installed' }, async () => {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  page.on('pageerror', (e) => console.error('page error:', e.message));
  await page.goto(`${srv.base}/__host`);
  await page.evaluate(([u, a]) => window.startHost(u, a, 'light', { inline: [390, 420], full: [390, 844], tool: 'open_planner', host: 'ChatGPT' }), [srv.url, { trip_id: tripId }]);
  const f = page.frameLocator('#planner');
  await f.locator('#app[data-screen]').waitFor();
  await f.getByRole('button', { name: /^Open (planner|Got a Plan)$/ }).click();
  await f.locator('#app[data-layout="app"]').waitFor();
  await f.locator('#trip-cal').click();
  const dlg = f.getByRole('dialog', { name: 'Add to your calendar' });
  await dlg.locator('#cal-widget-tip').waitFor();
  assert.equal(await dlg.locator('#cal-widget').count(), 0);
  await page.close();
});
