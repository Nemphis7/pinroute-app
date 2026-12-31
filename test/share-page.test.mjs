// The trip as a page to share or print (src/sharepage.mjs, /trip/<token>) and IndexNow (src/indexnow.mjs)
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { build } from 'esbuild';
import { startServer, connect, THAILAND_TRIP, START, addDays, KBV_BKK } from './helpers.mjs';
import { PRINT_JS, PRINT_JS_HASH } from '../src/sharepage.mjs';
import { REF, ownLink } from '../src/calendar.mjs';
import { INDEXNOW_KEY, KEY_PATH, due, indexNowOn, pingIndexNow } from '../src/indexnow.mjs';
import { setMeta, getMeta } from '../src/store.mjs';
import { createHash } from 'node:crypto';

let chromium;
try { ({ chromium } = createRequire(import.meta.url)('playwright')); } catch { /* optional */ }

let srv, client, tripId, browser, hostJs;
const call = async (name, args = {}) => client.callTool({ name, arguments: args });
const local = (url) => url.replace('https://pinroute.example', srv.base);

before(async () => {
  srv = await startServer((app) => {
    if (!chromium) return;
    app.get('/__host', (req, res) => res.type('html').send('<!doctype html><meta charset="utf-8"><body style="margin:0"><script src="/__host.js"></script>'));
    app.get('/__host.js', (req, res) => res.type('js').send(hostJs));
  }, { PUBLIC_URL: 'https://pinroute.example' });
  client = await connect(srv.url);
  tripId = (await call('create_trip', THAILAND_TRIP)).structuredContent.trip.id;
  await call('save_activity', { trip_id: tripId, place: 'Koh Lanta', name: 'Four island snorkel', date: addDays(START, 9), time: '09:00', price: 90, currency: 'EUR', link: 'https://gyg.example/t?x=1&y=2', booked: true, confirmation: 'GYG-998877' });
});
after(async () => { await browser?.close(); await client?.close(); srv?.server.close(); });

test('the trip\'s link opens a page to share or print, without confirmation numbers, kept out of search engines', async () => {
  const r = await call('calendar_link', { trip_id: tripId });
  const { links } = r.structuredContent;
  assert.equal(links.page, links.ics.replace('/calendar/', '/trip/').replace(/\.ics$/, ''));
  assert.ok(r.content[0].text.includes(links.page), 'the assistant is given the page too');

  const res = await fetch(local(links.page));
  assert.equal(res.status, 200);
  assert.match(res.headers.get('x-robots-tag'), /noindex/);
  assert.ok(res.headers.get('content-security-policy').includes(`script-src '${PRINT_JS_HASH}'`), 'only the print button may run');
  assert.equal(PRINT_JS_HASH, `sha256-${createHash('sha256').update(PRINT_JS).digest('base64')}`);
  const html = await res.text();
  assert.ok(html.includes(`<script>${PRINT_JS}</script>`), 'the script on the page is exactly the one the policy allows');
  for (const place of ['Bangkok', 'Khao Sok', 'Koh Lanta', 'Ao Nang']) assert.ok(html.includes(place), place);
  assert.match(html, /Print or save as PDF/);
  assert.match(html, /<svg class="trip-map"/);
  assert.match(html, /Four island snorkel/);
  assert.match(html, /<span class="t">09:00<\/span>/);
  assert.match(html, /<a href="https:\/\/gyg\.example\/t\?x=1&amp;y=2" rel="noopener nofollow">gyg\.example<\/a>/, 'a long address shows as its site');
  assert.doesNotMatch(html, /GYG-998877/, 'a confirmation number stays off a page others read');
  assert.match(html, /noindex/);
  // The traveller's own calendar still has it
  assert.match(await (await fetch(local(links.ics))).text(), /GYG-998877/);

  // A crawler that robots.txt keeps out never reads the noindex, and can still list an address it found elsewhere
  const robots = await (await fetch(`${srv.base}/robots.txt`)).text();
  const [all, collectors] = robots.split('\n\n');
  assert.match(all, /^User-agent: \*$/m); assert.match(all, /^Disallow: \/mcp$/m);
  assert.doesNotMatch(all, /Disallow: \/(?:trip|calendar)/);
  // One that goes by robots.txt alone stays off them, and off all the others stay off
  for (const line of ['User-agent: GPTBot', 'User-agent: CCBot', 'Disallow: /trip/', 'Disallow: /calendar/', ...all.split('\n').slice(1)]) assert.ok(collectors.split('\n').includes(line), line);
  const old = links.page.replace(/.$/, (c) => (c === 'A' ? 'B' : 'A'));
  for (const [url, status] of [[links.page, 200], [links.ics, 200], [old, 404], [`${old.replace('/trip/', '/calendar/')}.ics`, 404], [links.ics.replace(/[^/]+$/, 'x'), 404]]) {
    const r = await fetch(local(url));
    assert.equal(r.status, status, url);
    assert.match(r.headers.get('x-robots-tag') || '', /noindex/, `${status} ${url}`);
  }
});

test('booking references on legs, hotels and activities stay off the page, and every saved text is escaped', async () => {
  const id = (await call('create_trip', { ...THAILAND_TRIP, name: 'Trip <img src=x onerror=alert(1)>' })).structuredContent.trip.id;
  await call('mark_leg', { trip_id: id, leg_key: KBV_BKK, booked: true, note: 'Confirmation PNR-LEG-777' });
  await call('choose_stay', { trip_id: id, stay_key: `stay|Koh Lanta|${addDays(START, 9)}|${addDays(START, 12)}`, name: 'Beach <b>Hut</b>', price: 300, currency: 'EUR', booked: true, note: 'Booking reference HOTEL-4455', link: 'https://hotel.example/manage?ref=LINK-H1' });
  await call('save_activity', { trip_id: id, place: 'Ao Nang', name: 'Kayak "><script>alert(2)</script>', date: addDays(START, 12), note: '"><svg/onload=alert(3)>', link: 'https://x.example/"><svg/onload=alert(4)>' });
  await call('save_activity', { trip_id: id, place: 'Ao Nang', name: 'Cave tour', date: addDays(START, 12), booked: true, note: 'Meet at pier 3, code ACT-9911', link: 'https://tour.example/bookings/LINK-A1' });
  await call('save_activity', { trip_id: id, place: 'Ao Nang', name: 'Sunset cruise', date: addDays(START, 12), note: 'Booking number ACT-5522' });
  await call('save_local_picks', { place: 'Ao Nang', picks: [{ name: 'Night market', kind: 'activity', why: 'Buchungsnummer PICK-3344', source_url: 'https://example.com/market' }] });
  const { links } = (await call('calendar_link', { trip_id: id })).structuredContent;
  const html = await (await fetch(local(links.page))).text();
  for (const ref of ['PNR-LEG-777', 'HOTEL-4455', 'ACT-9911', 'ACT-5522', 'LINK-H1', 'LINK-A1', 'PICK-3344']) assert.ok(!html.includes(ref), ref);
  assert.match(html, /Booked/);
  assert.equal(html.match(/<script/g).length, 1, 'only the print button\'s script');
  assert.doesNotMatch(html, /<img src=x|<svg\/onload|<b>Hut<\/b>/);
  assert.match(html, /Trip &lt;img src=x onerror=alert\(1\)&gt;/);
  // What a messenger shows for the link: the names escaped too, and no way out of the attribute
  assert.match(html, /<meta property="og:title" content="Trip &lt;img src=x onerror=alert\(1\)&gt; · Got a Plan">/);
  assert.match(html, /Beach &lt;b&gt;Hut&lt;\/b&gt;/);
  // The traveller's own calendar keeps the references
  const ics = await (await fetch(local(links.ics))).text();
  assert.match(ics, /PNR-LEG-777/);
  assert.match(ics.replace(/\r\n /g, ''), /HOTEL-4455/);
  for (const ref of ['ACT-9911', 'ACT-5522', 'LINK-H1', 'LINK-A1', 'PICK-3344']) assert.ok(ics.replace(/\r\n /g, '').includes(ref), ref);
});

test('a trip or a place named with quotes stays inside the link\'s preview', async () => {
  const id = (await call('create_trip', { name: '"><script>alert(5)</script>', start: START, adults: 2, stops: [{ place: 'Porto" onload="alert(6)', airport: 'OPO', lat: 41.15, lon: -8.61, nights: 3 }] })).structuredContent.trip.id;
  const html = await (await fetch(local((await call('calendar_link', { trip_id: id })).structuredContent.links.page))).text();
  const tags = html.match(/<meta property="og:[^>]*>/g);
  assert.equal(tags.length, 4);
  for (const t of tags) assert.match(t, /^<meta property="og:[a-z_]+" content="[^"<>]*">$/, t);
  assert.equal(html.match(/<script/g).length, 1, 'only the print button\'s script');
});

test('which notes and links are the traveller\'s own: a reference in any of the usual words, never "refundable" or a tour\'s own page', () => {
  for (const x of ['Booking reference X', 'Confirmation X1', 'ref 123', 'PNR ABC123', 'reservation #12', 'Ticket no 4', 'Voucher 55123', 'code ACT-9911', 'Buchungsnummer 5', 'Bestätigungsnummer 77812', 'Numéro de réservation 4411', 'Número de reserva 88', 'Codice di prenotazione A1', 'Conf# 8812345', 'Record locator XJ5K2P', 'Bestätigung: 12345', 'Voucher 55123 for two']) assert.match(x, REF);
  for (const x of ['Fully refundable until 1 June', 'Refreshments included', 'Meet at the refuge at 9:00', 'Ticket 1200 THB', 'Ticket 35000 IDR per person', 'Booking 350000 VND deposit', 'Ticket 2027-05-10', 'Booking 10-12 May', 'Bring the voucher', 'No reservation needed', 'Dress code: smart']) assert.doesNotMatch(x, REF);
  for (const x of ['/manage?ref=ABC', '/bookings/ABC', '/confirmation.html', '/booking-confirmation/77', '/a?x=1&bookingRef=5', '/a?booking_id=5', '/my-trips/77', '/voucher.pdf?id=1', '/reservation-details?id=1', '/manage-booking/9', '/itinerary/ABC123', '/e-ticket/AB12', '/checkin?lastName=X&recordLocator=Y', '/a?conf=5', '/confirm/abc', '/de/buchung/123', '/reserva/123', '/x?token=abc']) assert.ok(ownLink(`https://tour.example${x}`), x);
  for (const x of ['/tours/sunset-cruise-reservation', '/skip-the-line-reservation-tickets/', '/activity/cave-tour?lang=en', '/trips/laos', '/referral']) assert.ok(!ownLink(`https://tour.example${x}`), x);
  assert.ok(!ownLink('https://www.booking.com/hotel/pt/x.html?checkin=2027-05-01&checkout=2027-05-04'));
});

test('a new link or switching it off ends the old page too', async () => {
  const { links } = (await call('calendar_link', { trip_id: tripId })).structuredContent;
  const fresh = (await call('calendar_link', { trip_id: tripId, action: 'new' })).structuredContent.links;
  assert.equal((await fetch(local(links.page))).status, 404);
  assert.equal((await fetch(local(fresh.page))).status, 200);
  await call('calendar_link', { trip_id: tripId, action: 'stop' });
  assert.equal((await fetch(local(fresh.page))).status, 404);
  assert.equal((await fetch(`${srv.base}/trip/not-a-token`)).status, 404);
});

test('the planner\'s Trip menu shares the page and opens it', { skip: !chromium && 'Playwright not installed' }, async () => {
  hostJs = (await build({ entryPoints: [new URL('./host/host.js', import.meta.url).pathname], bundle: true, format: 'iife', platform: 'browser', write: false })).outputFiles[0].text;
  browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  page.on('pageerror', (e) => console.error('page error:', e.message));
  await page.goto(`${srv.base}/__host`);
  await page.evaluate(([u, a]) => window.startHost(u, a, 'light', { inline: [390, 420], full: [390, 844], tool: 'open_planner' }), [srv.url, { trip_id: tripId }]);
  const f = page.frameLocator('#planner');
  await f.locator('#app[data-screen]').waitFor();
  await f.getByRole('button', { name: /^Open (planner|Got a Plan)$/ }).click();
  await f.locator('#app[data-layout="app"]').waitFor();
  await f.locator('#trip-menu').click();
  await f.getByRole('menuitem', { name: 'Share or print…' }).click();
  const dlg = f.getByRole('dialog', { name: 'Share or print' });
  await dlg.locator('#share-open').waitFor();
  const links = (await call('calendar_link', { trip_id: tripId })).structuredContent.links;
  assert.equal(await dlg.locator('#share-url').inputValue(), links.page);
  await dlg.locator('#share-open').click();
  await page.waitForFunction((u) => window.__links.includes(u), links.page);
  await dlg.getByRole('button', { name: 'Turn off' }).click();
  await dlg.getByText('The link is off').waitFor();
  assert.equal((await fetch(local(links.page))).status, 404);
  await dlg.getByRole('button', { name: 'Turn on again' }).click();
  await dlg.locator('#share-url').waitFor();
  await dlg.getByRole('button', { name: 'Done' }).click();
  await dlg.waitFor({ state: 'detached' });
  await page.close();
});

test('IndexNow: the key file is served, and pings go out only on the live site, for new pages or once a week', async () => {
  assert.equal(await (await fetch(`${srv.base}${KEY_PATH}`)).text(), INDEXNOW_KEY);
  assert.match(INDEXNOW_KEY, /^[0-9a-f]{32}$/);

  const live = { PUBLIC_URL: 'https://gotaplan.app', RAILWAY_ENVIRONMENT_NAME: 'production' };
  assert.equal(indexNowOn({}), false);
  assert.equal(indexNowOn({ ...live, RAILWAY_ENVIRONMENT_NAME: 'staging' }), false);
  assert.equal(indexNowOn({ ...live, INDEXNOW: 'off' }), false);
  assert.equal(indexNowOn(live), true);

  const now = Date.parse('2026-12-18T10:00:00Z');
  assert.deepEqual(due(['a', 'b'], null, now), ['a', 'b']);
  assert.equal(due(['a', 'b'], { at: '2026-12-17T10:00:00Z', urls: ['a', 'b'] }, now), null);
  assert.deepEqual(due(['a', 'b', 'c'], { at: '2026-12-17T10:00:00Z', urls: ['a', 'b'] }, now), ['c']);
  assert.deepEqual(due(['a', 'b'], { at: '2026-12-10T10:00:00Z', urls: ['a', 'b'] }, now), ['a', 'b']);

  const sent = [];
  const fetchFn = async (url, init) => { sent.push([url, JSON.parse(init.body)]); return { status: 202 }; };
  setMeta('indexnow', 'null');
  assert.equal(await pingIndexNow({}, { fetchFn }), null, 'off outside the live site');
  const n = await pingIndexNow(live, { fetchFn, now });
  assert.ok(n > 10);
  const [url, body] = sent[0];
  assert.equal(url, 'https://api.indexnow.org/indexnow');
  assert.equal(body.host, 'gotaplan.app');
  assert.equal(body.key, INDEXNOW_KEY);
  assert.equal(body.keyLocation, `https://gotaplan.app${KEY_PATH}`);
  assert.ok(body.urlList.includes('https://gotaplan.app/ai-trip-planner'));
  assert.ok(!body.urlList.some((u) => u.includes('/trip/')));
  assert.equal(await pingIndexNow(live, { fetchFn, now: now + 3600e3 }), null, 'the next deploy the same day sends nothing');
  assert.equal(sent.length, 1);
  // A refused ping is not remembered, so the next start tries again
  setMeta('indexnow', 'null');
  await assert.rejects(pingIndexNow(live, { fetchFn: async () => ({ status: 403 }), now }), /403/);
  assert.equal(getMeta('indexnow'), 'null');
});
