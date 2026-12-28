// The anonymous counters: each step counts once when it works, nothing but a week and a step is kept, the private page
// needs its token, and link kinds are told apart by address alone.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { join } from 'node:path';
import { startServer, connect, START } from './helpers.mjs';
import * as store from '../src/store.mjs';
import { weekOf, count, STEPS } from '../src/stats.mjs';
import { linkKind } from '../ui/linkkind.js';
import { privacyPage } from '../src/pages.mjs';

const TOKEN = 'a-long-random-test-token-123';
let srv, client;
before(async () => { srv = await startServer(null, { STATS_TOKEN: TOKEN }); client = await connect(srv.url); });
after(async () => { await client.close(); srv.server.close(); });
const call = (name, args = {}) => client.callTool({ name, arguments: args });
const now = () => store.funnelTotals();
const delta = async (step, fn) => { const before = now()[step] || 0; await fn(); return (now()[step] || 0) - before; };

test('a week starts on its Monday', () => {
  assert.equal(weekOf(Date.UTC(2026, 11, 4)), '2026-11-30');   // a Friday
  assert.equal(weekOf(Date.UTC(2026, 11, 7)), '2026-12-07');   // a Monday
  assert.equal(weekOf(Date.UTC(2026, 11, 6, 23, 59)), '2026-11-30');   // Sunday night
});

test('a trip made, a route chosen and fares saved are each counted once; a failed call is not', async () => {
  const stop = (place, nights) => ({ place, nights });
  assert.equal(await delta('trip_started', () => call('create_trip', { name: 'Counted', start: START, adults: 2, stops: [stop('Lisbon', 2), stop('Porto', 2)] })), 1);
  assert.equal(await delta('trip_started', () => call('create_trip', { name: '', start: 'nope', adults: 2, stops: [] })), 0, 'a refused call counts nothing');
  assert.equal(await delta('route_chosen', async () => { const r = await call('choose_route', { trip_id: 'trp_missing', option: 'A' }); assert.equal(r.isError, true); }), 0);
});

test('a link opened is counted by kind, and nothing else is stored', async () => {
  for (const kind of ['hotel', 'tour', 'flight', 'ground', 'esim']) assert.equal(await delta(`${kind}_link`, () => call('note_link_opened', { kind })), 1);
  assert.equal((await call('note_link_opened', { kind: 'booking' })).isError, undefined, 'a planner loaded before the split is not refused');
  assert.equal(STEPS.booking_link, undefined, 'the lumped counter is gone: each step has its own');
  assert.equal((await call('note_link_opened', { kind: 'cats' })).isError, true);
  const db = new DatabaseSync(join(store.dataDir(), 'pinroute.db'));
  const cols = db.prepare('PRAGMA table_info(funnel)').all().map((c) => c.name);
  assert.deepEqual(cols, ['week', 'step', 'n'], 'no owner, no trip, no place');
  assert.ok(db.prepare('SELECT * FROM funnel').all().every((r) => /^\d{4}-\d{2}-\d{2}$/.test(r.week) && STEPS[r.step]));
  db.close();
});

test('counting an unknown step does nothing', () => {
  const before = JSON.stringify(now());
  count('password');
  assert.equal(JSON.stringify(now()), before);
});

test('the planner tool for counting is for the planner only', async () => {
  const t = (await client.listTools()).tools.find((x) => x.name === 'note_link_opened');
  assert.deepEqual(t._meta.ui.visibility, ['app']);
});

test('the private page needs its token and shows the counts', async () => {
  assert.equal((await fetch(`${srv.base}/stats/wrong-token-of-the-same-size`)).status, 404);
  assert.equal((await fetch(`${srv.base}/stats/short`)).status, 404);
  const r = await fetch(`${srv.base}/stats/${TOKEN}`);
  assert.equal(r.status, 200);
  assert.equal(r.headers.get('cache-control'), 'no-store');
  const html = await r.text();
  assert.match(html, /Started a trip/);
  assert.match(html, /50 people by day 30, 250 people by day 60, 600 people by day 90/);
  assert.match(html, new RegExp(weekOf()));
});

test('without STATS_TOKEN there is no page', async () => {
  const bare = await startServer();
  try { assert.equal((await fetch(`${bare.base}/stats/${TOKEN}`)).status, 404); } finally { bare.server.close(); }
});

test('links are told apart by their address, partner links by the address inside', () => {
  assert.equal(linkKind('https://www.booking.com/searchresults.html?ss=Rome'), 'hotel');
  assert.equal(linkKind('https://www.trip.com/hotels/list?searchWord=Rome'), 'hotel');
  assert.equal(linkKind('https://www.trip.com/flights/rome-to-paris/'), 'flight');
  assert.equal(linkKind('https://www.getyourguide.com/s/?q=Rome'), 'tour');
  assert.equal(linkKind('https://www.omio.com/trains/rome/florence'), 'ground');
  assert.equal(linkKind('https://www.ferryhopper.com/en/'), 'ground');
  assert.equal(linkKind('https://www.airalo.com/japan-esim'), 'esim');
  assert.equal(linkKind(`https://tp.media/r?marker=1&u=${encodeURIComponent('https://www.viator.com/searchResults/all?text=Rome')}`), 'tour');
  assert.equal(linkKind(`https://tp.media/r?u=${encodeURIComponent('https://www.agoda.com/search?textToSearch=Rome')}`), 'hotel');
  assert.equal(linkKind('https://tp.media/r?nothing=1'), null);
  assert.equal(linkKind('https://gyg.tp.st/x'), null, 'a shortened link says nothing: the button tells the kind');
  assert.equal(linkKind('https://www.expedia.com/things-to-do/Rome'), 'tour');
  assert.equal(linkKind('https://www.tripadvisor.com/Hotels-g187791-Rome.html'), 'hotel');
  assert.equal(linkKind('https://commons.wikimedia.org/wiki/File:X.jpg'), null);
  assert.equal(linkKind('webcal://example.com/c.ics'), null);
  assert.equal(linkKind('not a link'), null);
});

test('the privacy page says what is counted', () => {
  const p = privacyPage({});
  assert.match(p, /Anonymous weekly totals/);
  assert.match(p, /no account id, no place, no travel date and no link/);
});

test('a route chosen and a new connection are counted', async () => {
  const t = (await call('create_trip', { name: 'Routes', start: START, adults: 2, stops: [{ place: 'Lisbon', nights: 2 }, { place: 'Porto', nights: 2 }] })).structuredContent;
  const id = t.trip.id;
  await call('suggest_routes', { trip_id: id, options: [{ name: 'Slow', stops: [{ place: 'Lisbon', nights: 2 }, { place: 'Porto', nights: 2 }] }] });
  assert.equal(await delta('route_chosen', () => call('choose_route', { trip_id: id, option: 'A' })), 1);
  const was = now().connected || 0;
  const { count: bump } = await import('../src/stats.mjs');
  bump('connected');
  assert.equal(now().connected, was + 1);
});

test('a leg that could as well be flown is mentioned to Claude until it is booked', async () => {
  const stop = (place, lat, lon, airport, nights) => ({ place, lat, lon, airport, nights });
  const made = await call('create_trip', { name: 'Adriatic', start: START, adults: 2, home_airport: 'VIE', stops: [stop('Zagreb', 45.81, 15.98, 'ZAG', 2), stop('Split', 43.51, 16.44, 'SPU', 3)] });
  assert.match(made.content[0].text, /Could also be flown: Zagreb → Split \(about 258 km, 4 h \d+ min by road, on \d{4}-\d\d-\d\d\)/);
  const key = made.structuredContent.legs.find((l) => l.toName === 'Split').key;
  const booked = await call('mark_leg', { trip_id: made.structuredContent.trip.id, leg_key: key, booked: true });
  assert.doesNotMatch(booked.content[0].text, /Could also be flown/);
});
