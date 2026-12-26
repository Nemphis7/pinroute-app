// Go-live settings: Got a Plan's own airline search hidden unless AMADEUS_FLIGHTS=on (Trip.com and the traveller's
// flight sites give the prices), the terms page, and daily database backups.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdtempSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { build } from 'esbuild';
import { startServer, connect, THAILAND_TRIP, START } from './helpers.mjs';
import { backupNow, keepDays } from '../src/backup.mjs';
import { ownSearchOn } from '../src/providers/index.mjs';

let chromium = null;
try { ({ chromium } = createRequire(import.meta.url)('playwright')); } catch { /* optional */ }
const skip = !chromium && 'Playwright not installed';

const HIDDEN = { FLIGHT_PROVIDER: '', AMADEUS_FLIGHTS: '' };    // as on Railway: no source forced, the switch not on
let off, client, hostJs, browser;
before(async () => {
  hostJs = (await build({ entryPoints: [new URL('./host/host.js', import.meta.url).pathname], bundle: true, format: 'iife', platform: 'browser', write: false })).outputFiles[0].text;
  off = await startServer((app) => {
    app.get('/__host', (req, res) => res.type('html').send('<!doctype html><meta charset="utf-8"><body style="margin:0"><script src="/__host.js"></script>'));
    app.get('/__host.js', (req, res) => res.type('js').send(hostJs));
  }, { ...HIDDEN, OPERATOR_NAME: 'Got a Plan Test Ltd', SUPPORT_EMAIL: 'help@pinroute.example', TRAVELPAYOUTS_MARKER: '123', TRANSPORT_PARTNER_LINKS: '12go' });
  client = await connect(off.url);
  if (chromium) browser = await chromium.launch();
});
after(async () => { await browser?.close(); await client?.close(); off?.server.close(); });

test('the own fare search is off unless AMADEUS_FLIGHTS is on or a source is forced', () => {
  assert.equal(ownSearchOn({}), false);
  assert.equal(ownSearchOn({ AMADEUS_API_KEY: 'k' }), false, 'a key alone keeps it hidden');
  assert.equal(ownSearchOn({ AMADEUS_FLIGHTS: 'on' }), true);
  assert.equal(ownSearchOn({ AMADEUS_FLIGHTS: 'ON' }), true);
  assert.equal(ownSearchOn({ FLIGHT_PROVIDER: 'demo' }), true);
});

test('hidden: Claude gets no Amadeus fare tools, the planner is told, and the pages say where prices come from', async () => {
  const names = (await client.listTools()).tools.map((t) => t.name);
  assert.ok(!names.includes('search_flights') && !names.includes('scan_flight_deals'));
  for (const n of ['flight_link', 'save_flight_deals', 'choose_flight']) assert.ok(names.includes(n), n);
  assert.match(client.getInstructions(), /flight_link/);
  assert.doesNotMatch(client.getInstructions(), /scan_flight_deals/);
  const sc = (await client.callTool({ name: 'plan_new_trip', arguments: {} })).structuredContent;
  assert.equal(sc.flights.own, false);
  const help = await (await fetch(`${off.base}/help`)).text();
  assert.match(help, /your assistant's own flight search[^<]*In Claude you can tap the flight-search sites you have connected there/);
  assert.doesNotMatch(help, /<code>search_flights<\/code>/);
  const home = await (await fetch(`${off.base}/status`)).text();
  assert.match(home, /own fare search hidden/);
});

test('on: AMADEUS_FLIGHTS=on brings both tools back', async () => {
  const on = await startServer(null, { ...HIDDEN, AMADEUS_FLIGHTS: 'on' });
  const c = await connect(on.url);
  const names = (await c.listTools()).tools.map((t) => t.name);
  assert.ok(names.includes('search_flights') && names.includes('scan_flight_deals'));
  assert.equal((await c.callTool({ name: 'plan_new_trip', arguments: {} })).structuredContent.flights.own, true);
  await c.close(); on.server.close();
});

test('the terms page: no bookings by Got a Plan, prices a guide, partner links named, operator and contact', async () => {
  const r = await fetch(`${off.base}/terms`);
  assert.match(r.headers.get('content-type'), /text\/html/);
  const text = await r.text();
  for (const part of ['Got a Plan never books, sells or pays for anything', 'Prices and information', 'Partner links', 'Liability', 'Got a Plan Test Ltd', 'mailto:help@pinroute.example']) assert.match(text, new RegExp(part), part);
  assert.match(text, /Links to Trip\.com, GetYourGuide, Klook, Airalo, Saily and 12Go carry Got a Plan's partner ID/);
  assert.match(await (await fetch(`${off.base}/privacy`)).text(), /href="[^"]*\/terms">Terms<\/a>/, 'every page links to the terms');
});

test('the terms page says how to send a copyright notice, and to whom', async () => {
  const text = await (await fetch(`${off.base}/terms`)).text();
  const part = /<h2 id="copyright">Copyright notices<\/h2>([\s\S]*?)<h2>/.exec(text)?.[1] || '';
  assert.match(part, /mailto:help@pinroute\.example/);
  assert.match(part, /confirm that we received it[^<]*tell you what we decided/);
  for (const need of ['the work you mean', 'where it appears', 'phone number and email address', 'good faith', 'under penalty of perjury', 'your signature']) assert.match(part, new RegExp(need), need);
});

test('the privacy page says where the server and the second backup are, and HOSTING_REGION changes the first', async () => {
  const eu = await (await fetch(`${off.base}/privacy`)).text();
  assert.match(eu, /hosts the Got a Plan server and its database in the European Union \(Amsterdam, the Netherlands\)\./);
  const s = await startServer(null, { HOSTING_REGION: 'Test <Land>', BACKUP_S3_ENDPOINT: 'https://s3.example', BACKUP_S3_BUCKET: 'b', BACKUP_S3_ACCESS_KEY_ID: 'k', BACKUP_S3_SECRET_ACCESS_KEY: 's' });
  try {
    const text = await (await fetch(`${s.base}/privacy`)).text();
    assert.match(text, /its database in Test &lt;Land&gt;\./);
    assert.match(text, /private storage bucket at Railway in the United States, reached/);
    assert.match(text, /second daily copy of the database \(see below\) is kept in a storage bucket at Railway in the United States\./, 'said where data outside the EU is explained');
  } finally { s.server.close(); }
  const moved = await startServer(null, { BACKUP_REGION: 'in <Oslo>', BACKUP_S3_ENDPOINT: 'https://s3.example', BACKUP_S3_BUCKET: 'b', BACKUP_S3_ACCESS_KEY_ID: 'k', BACKUP_S3_SECRET_ACCESS_KEY: 's' });
  try {
    const text = await (await fetch(`${moved.base}/privacy`)).text();
    assert.equal(text.match(/storage bucket in &lt;Oslo&gt;/g)?.length, 2);
    assert.doesNotMatch(text, /bucket at Railway/);
  } finally { moved.server.close(); }
  assert.doesNotMatch(eu, /second daily copy/, 'no bucket, no such copy');
});

test('the privacy policy names every partner and the backups', async () => {
  const text = await (await fetch(`${off.base}/privacy`)).text();
  assert.match(text, /Links to Trip\.com, GetYourGuide, Klook, Airalo, Saily and 12Go carry Got a Plan's partner ID/);
  assert.match(text, /daily copy of its database for 7 days/);
  assert.doesNotMatch(text, /keeps no backup copy/);
});

test('backups: one copy a day, the oldest removed beyond the days kept, 0 turns them off', () => {
  const dir = mkdtempSync(join(tmpdir(), 'pinroute-bk-'));
  for (const d of ['2026-11-01', '2026-11-02', '2026-11-03']) writeFileSync(join(dir, `pinroute-${d}.db`), '');
  writeFileSync(join(dir, 'notes.txt'), 'kept');
  const now = new Date('2026-11-04T10:00:00Z');
  const r = backupNow({ dir, keep: 3, now });
  assert.match(r.made, /pinroute-2026-11-04\.db$/);
  assert.deepEqual(r.removed, ['pinroute-2026-11-01.db']);
  assert.deepEqual(readdirSync(dir).sort(), ['notes.txt', 'pinroute-2026-11-02.db', 'pinroute-2026-11-03.db', 'pinroute-2026-11-04.db']);
  assert.equal(backupNow({ dir, keep: 3, now }).made, null, 'one copy a day');
  assert.equal(backupNow({ dir, keep: 0, now }).made, null);
  assert.equal(keepDays({}), 7);
  assert.equal(keepDays({ BACKUP_DAYS: '0' }), 0);
  assert.equal(keepDays({ BACKUP_DAYS: 'x' }), 7);
});

test('hidden, in the planner: a flight leg asks Claude to search the traveller\'s sites, with Trip.com a tap away', { skip }, async () => {
  const tripId = (await client.callTool({ name: 'create_trip', arguments: THAILAND_TRIP })).structuredContent.trip.id;
  const page = await browser.newPage({ viewport: { width: 1200, height: 1000 } });
  page.on('pageerror', (e) => console.error('page error:', e.message));
  await page.goto(`${off.base}/__host`);
  await page.evaluate(([u, id]) => window.startHost(u, { trip_id: id }, 'light', { inline: [760, 400], full: [1100, 900] }), [off.url, tripId]);
  const frame = page.frameLocator('#planner');
  await frame.locator('#strip .seg').first().waitFor();
  await frame.getByRole('button', { name: 'Open planner' }).click();
  await frame.locator(`.row[data-leg="out|FRA|BKK|${START}"]`).click();
  const acts = await frame.locator('.detail .acts').first().locator('button').allTextContents();
  assert.deepEqual(acts.map((t) => t.trim()), ['Find flights', 'Compare on Trip.com']);
  await frame.getByRole('button', { name: 'Find flights' }).click();
  await page.waitForFunction(() => window.__messages.length > 0);
  const msg = await page.evaluate(() => window.__messages.at(-1).content[0].text);
  assert.match(msg, /flight-search connectors I have in Claude/);
  assert.match(msg, /choose_flight \(trip_id/);
  assert.doesNotMatch(msg, /use only Got a Plan's own tools/i, 'this message names the tools to use');
  await page.close();
});

test('a key alone does not switch Amadeus on: the flight source stays demo data until AMADEUS_ENABLED=on', async () => {
  const { flightProvider, amadeusOn } = await import('../src/providers/index.mjs');
  assert.equal(amadeusOn({ AMADEUS_API_KEY: 'k' }), false);
  assert.equal(amadeusOn({ AMADEUS_ENABLED: 'on' }), false, 'on without a key is still off');
  assert.equal(amadeusOn({ AMADEUS_ENABLED: 'on', AMADEUS_API_KEY: 'k' }), true);
  assert.equal(flightProvider({ AMADEUS_API_KEY: 'k', FLIGHT_PROVIDER: 'amadeus' }).name, 'Demo data');
  assert.notEqual(flightProvider({ AMADEUS_ENABLED: 'on', AMADEUS_API_KEY: 'k' }).name, 'Demo data');
});
