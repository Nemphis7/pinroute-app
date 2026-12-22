// Travelling in your own (or a rental) car: every leg the car can make is a drive, whatever Got a Plan would have picked
// for it (a train on Europe's rail network, a flight over land), while sea crossings and places no road reaches keep
// their ferry, flight or train; one leg can still be flown, and the planner offers to drive a train leg.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { build } from 'esbuild';
import { startServer, connect } from './helpers.mjs';
import { drivable, hopMode, DRIVE_KM } from '../src/hop.mjs';
import { km } from '../src/geo.mjs';

let chromium = null;
try { ({ chromium } = createRequire(import.meta.url)('playwright')); } catch { /* optional */ }
const skip = !chromium && 'Playwright not installed';

let srv, client, browser;
before(async () => {
  const hostJs = chromium ? (await build({ entryPoints: [new URL('./host/host.js', import.meta.url).pathname], bundle: true, format: 'iife', platform: 'browser', write: false })).outputFiles[0].text : '';
  srv = await startServer((app) => {
    app.get('/__host', (req, res) => res.type('html').send('<!doctype html><meta charset="utf-8"><body style="margin:0"><script src="/__host.js"></script>'));
    app.get('/__host.js', (req, res) => res.type('js').send(hostJs));
  });
  client = await connect(srv.url);
  if (chromium) browser = await chromium.launch();
});
after(async () => { await browser?.close(); await client?.close(); srv?.server.close(); });
const call = async (name, args) => { const r = await client.callTool({ name, arguments: args }); assert.ok(!r.isError, r.content?.[0]?.text); return r; };
const S = (place, nights, airport, lat, lon, island) => ({ place, nights, airport, lat, lon, ...(island && { island: true }) });
const KOELN = [50.94, 6.96], PARIS = [48.857, 2.352], HAMBURG = [53.55, 9.99], ROME = [41.9, 12.5];
const hop = (legs, from, to) => legs.find((l) => l.fromName === from && l.toName === to);

test('what a car can drive: trains and flights over land, not across the sea or to a town no road reaches', () => {
  const at = (lat, lon, iata = null, island = false) => ({ lat, lon, iata, island });
  const koeln = at(...KOELN, 'CGN'), paris = at(...PARIS, 'CDG'), hamburg = at(...HAMBURG, 'HAM'), rome = at(...ROME, 'FCO');
  const pair = (a, b) => [a, b, km(a, b), hopMode(a, b, km(a, b))];
  assert.equal(hopMode(koeln, paris, km(koeln, paris)), 'train');
  assert.ok(drivable(...pair(koeln, paris)), 'a train leg on the mainland');
  assert.equal(hopMode(hamburg, rome, km(hamburg, rome)), 'flight');
  assert.ok(drivable(...pair(hamburg, rome)), 'a flight over land within two days on the road');
  assert.ok(drivable(...pair(koeln, at(51.47, -0.45, 'LHR'))), 'through the Channel Tunnel');
  assert.ok(drivable(...pair(at(-33.87, 151.2, 'SYD'), at(-37.81, 144.96, 'MEL'))), 'Sydney to Melbourne by road');
  assert.ok(!drivable(...pair(at(-33.87, 151.2, 'SYD'), at(-31.95, 115.86, 'PER'))), `further than ${DRIVE_KM} km stays a flight`);
  assert.ok(!drivable(...pair(koeln, at(39.57, 2.65, 'PMI', true))), 'Mallorca is across the sea');
  assert.ok(!drivable(...pair(koeln, at(39.57, 2.65, 'PMI'))), 'Mallorca is across the sea, island or not');
  assert.ok(!drivable(...pair(at(21.31, -157.86, 'HNL'), at(20.89, -156.47, 'OGG'))), 'Hawaii\'s islands are a flight apart');
  assert.ok(!drivable(...pair(at(-13.52, -71.97, 'CUZ'), at(-13.155, -72.525))), 'no road into Aguas Calientes');
  assert.ok(!drivable(...pair(at(37.94, 23.64, 'ATH'), at(36.4, 25.43, 'JTR', true))), 'a ferry stays a ferry');
});

test('a trip from home by car: the train to Paris becomes a drive, nothing open, and back to a train when not driving', async () => {
  const t = await call('create_trip', { name: 'New Year in Paris', start: '2027-12-30', adults: 2, stops: [S('Köln', 0, 'CGN', ...KOELN), S('Paris', 4, 'CDG', ...PARIS), S('Köln', 0, 'CGN', ...KOELN)] });
  const id = t.structuredContent.trip.id, out = hop(t.structuredContent.legs, 'Köln', 'Paris');
  assert.equal(out.mode, 'train');
  assert.ok(out.drivable, 'the planner can offer to drive it');
  const r = await call('update_trip', { trip_id: id, self_drive: true });
  for (const l of r.structuredContent.legs) {
    assert.equal(l.mode, 'road', l.key);
    assert.ok(l.selfDrive && l.minutes > 0, JSON.stringify(l));
    assert.ok(!l.drivable && !l.overland, 'a train leg driven has no "fly instead"');
  }
  assert.equal(r.structuredContent.budget.open.transfers, 0);
  assert.doesNotMatch(r.content[0].text, /train Köln → Paris/);
  const off = await call('update_trip', { trip_id: id, self_drive: false });
  assert.equal(hop(off.structuredContent.legs, 'Köln', 'Paris').mode, 'train');
});

test('a long hop over land is driven too, and can be flown again in one tap; a flight already chosen stays a flight', async () => {
  const t = await call('create_trip', { name: 'Rome by car', start: '2027-06-01', adults: 2, stops: [S('Hamburg', 0, 'HAM', ...HAMBURG), S('Rome', 5, 'FCO', ...ROME), S('Hamburg', 0, 'HAM', ...HAMBURG)] });
  const id = t.structuredContent.trip.id, there = hop(t.structuredContent.legs, 'Hamburg', 'Rome');
  assert.equal(there.mode, 'flight');
  await call('choose_flight', { trip_id: id, leg_key: hop(t.structuredContent.legs, 'Rome', 'Hamburg').key, summary: 'Lufthansa 18:00–20:15', price: 180, currency: 'EUR' });
  const r = await call('update_trip', { trip_id: id, self_drive: true });
  const drive = hop(r.structuredContent.legs, 'Hamburg', 'Rome');
  assert.equal(drive.mode, 'road'); assert.ok(drive.selfDrive && drive.overland);
  assert.equal(hop(r.structuredContent.legs, 'Rome', 'Hamburg').mode, 'flight', 'the flight home they chose');
  const fly = await call('save_transport_options', { trip_id: id, leg_key: drive.key, overland: false });
  assert.equal(hop(fly.structuredContent.legs, 'Hamburg', 'Rome').mode, 'flight');
  const again = await call('save_transport_options', { trip_id: id, leg_key: drive.key, overland: true });
  assert.match(again.content[0].text, /now a drive/);
  const back = hop(again.structuredContent.legs, 'Hamburg', 'Rome');
  assert.equal(back.mode, 'road'); assert.ok(back.selfDrive);
});

test('driving keeps the sea: a hop to Mallorca stays a flight', async () => {
  const t = await call('create_trip', { name: 'Mallorca', start: '2027-06-01', adults: 2, stops: [S('Köln', 0, 'CGN', ...KOELN), S('Palma', 5, 'PMI', 39.57, 2.65, true), S('Köln', 0, 'CGN', ...KOELN)] });
  const r = await call('update_trip', { trip_id: t.structuredContent.trip.id, self_drive: true });
  assert.ok(r.structuredContent.legs.every((l) => l.mode === 'flight' && !l.selfDrive));
});

test('the planner: a train leg offers "I\'ll drive myself", which makes it a drive with nothing to book', { skip }, async () => {
  const id = (await call('create_trip', { name: 'Paris by car', start: '2027-12-30', adults: 2, stops: [S('Köln', 0, 'CGN', ...KOELN), S('Paris', 4, 'CDG', ...PARIS), S('Köln', 0, 'CGN', ...KOELN)] })).structuredContent.trip.id;
  const page = await browser.newPage({ viewport: { width: 1100, height: 800 } });
  await page.goto(`${srv.base}/__host`);
  await page.evaluate(([u, tid]) => window.startHost(u, { trip_id: tid }, 'light', { inline: [1100, 800], full: [1100, 800] }), [srv.url, id]);
  const f = page.frameLocator('#planner');
  await f.getByRole('button', { name: 'Open planner' }).click();
  await f.locator('#app[data-layout="app"]').waitFor();
  await f.locator('.row.leg[data-leg^="leg|CGN|CDG"]').click();
  await f.getByRole('button', { name: 'I\'ll drive myself' }).click();
  await f.getByText(/You drive this one/).waitFor();
  assert.equal(await f.getByRole('button', { name: /Find trains|Mark booked/ }).count(), 0);
  await page.close();
});
