// Ground travel that fits the traveller: overland where Got a Plan would fly, a car they drive themselves, no train
// on an island without one.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { build } from 'esbuild';
import { startServer, connect, toTrip } from './helpers.mjs';
import { hopMode } from '../src/hop.mjs';
import { driveMinutes } from '../src/roads.mjs';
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
const S = (place, nights, airport, lat, lon) => ({ place, nights, airport, lat, lon });

test('Mallorca has no train between its bays, and Cyprus, Corsica and Sardinia none either', () => {
  const alc = { lat: 39.853, lon: 3.121, iata: 'PMI' }, cala = { lat: 39.3736, lon: 3.2275, iata: 'PMI' };
  assert.equal(hopMode(alc, cala, 55), 'road');
  // Stops on the same small island are driven between; the boat is only for getting there
  const gozoA = { lat: 36.044, lon: 14.24, iata: null, island: true }, gozoB = { lat: 36.07, lon: 14.27, iata: null, island: true };
  assert.equal(hopMode(gozoA, gozoB, 4), 'road');
  assert.equal(hopMode({ lat: 35.9, lon: 14.51, iata: 'MLA' }, gozoA, 15), 'ferry');
  const at = (lat, lon, island = false) => ({ lat, lon, iata: null, island });
  // Boats to the small islands, even from inside a big island's box; La Digue, Aland, Jeju and Bohol are driven around
  for (const [a, b] of [[at(53.27, -9.05), at(53.12, -9.7, true)], [at(52.06, -9.5), at(51.77, -10.54, true)], [at(-4.32, 55.73, true), at(-4.28, 55.72, true)], [at(5.0, 118.0), at(4.11, 118.63, true)], [at(-18.15, 49.4), at(-17.0, 49.85, true)], [at(-12.28, 49.3), at(-13.6, 47.82, true)], [at(2.15, 117.5), at(2.29, 118.24, true)]]) assert.equal(hopMode(a, b, km(a, b)), 'ferry', JSON.stringify(b));
  for (const [a, b] of [[at(-4.37, 55.84, true), at(-4.36, 55.83, true)], [at(60.1, 19.9, true), at(60.09, 19.95, true)], [at(33.5, 126.53, true), at(33.46, 126.94, true)], [at(9.83, 124.14, true), at(9.58, 123.77, true)], [at(16.6, -22.91, true), at(16.76, -22.94, true)]]) assert.equal(hopMode(a, b, km(a, b)), 'road', JSON.stringify(b));
  // Cayo Largo, Stewart Island and Vancouver Island are boat trips; Chiloe, Key West, Flores and the PEI bridge are driven
  for (const [a, b] of [[at(23.14, -82.36), at(21.62, -81.57, true)], [at(-45.03, 168.66), at(-46.9, 168.1, true)], [at(49.28, -123.12), at(48.43, -123.37, true)], [at(-41.47, -72.94), at(-42.47, -73.76, true)]]) assert.equal(hopMode(a, b, km(a, b)), 'ferry', JSON.stringify(b));
  for (const [a, b] of [[at(-42.47, -73.76, true), at(-42.6, -73.8, true)], [at(48.43, -123.37, true), at(49.15, -125.9, true)], [at(25.77, -80.19), at(24.56, -81.78)], [at(16.93, -89.89), at(17.22, -89.62)]]) assert.equal(hopMode(a, b, km(a, b)), 'road', JSON.stringify(b));
  // Small islands off a bigger one are boat trips; two stops on Tobago, Eleuthera or Lombok are driven
  for (const [x, y] of [[at(-6.97, 110.42), at(-5.8, 110.45, true)], [at(25.0, -76.2), at(25.5, -76.64, true)], [at(-8.58, 116.1), at(-8.35, 116.03, true)], [at(-6.17, 39.2), at(-6.28, 39.17, true)]]) assert.equal(hopMode(x, y, km(x, y)), 'ferry', JSON.stringify(y));
  for (const [x, y] of [[at(11.15, -60.8, true), at(11.3, -60.55, true)], [at(58.25, 22.5, true), at(58.38, 22.0, true)], [at(-8.5, 119.88, true), at(-8.7, 121.0, true)]]) assert.equal(hopMode(x, y, km(x, y)), 'road', JSON.stringify(y));
  assert.equal(hopMode({ lat: -33.87, lon: 151.2, iata: 'SYD' }, { lat: -25.34, lon: 131.04, iata: 'AYQ' }, 2500), 'flight');
  assert.equal(hopMode({ lat: -0.12, lon: -78.5, iata: 'UIO' }, { lat: -0.74, lon: -90.3, iata: 'GPS', island: true }, 1339), 'flight');
  assert.equal(hopMode({ lat: 16.6, lon: -22.91, iata: 'SID', island: true }, { lat: 14.93, lon: -23.51, iata: 'RAI', island: true }, 196), 'flight');   // Cape Verde's islands are flown between
  assert.equal(hopMode({ lat: 32.65, lon: -16.91, iata: 'FNC', island: true }, { lat: 32.73, lon: -16.93, iata: 'FNC', island: true }, 12), 'road');
  assert.equal(hopMode({ lat: 41.9, lon: 8.74, iata: 'AJA' }, { lat: 42.7, lon: 9.45, iata: 'BIA' }, 110), 'road');
  assert.equal(hopMode({ lat: 48.85, lon: 2.35, iata: 'CDG' }, { lat: 45.76, lon: 4.84, iata: 'LYS' }, 390), 'train', 'the mainland keeps its trains');
});

test('a drive takes about as long as the roads wind', () => {
  assert.equal(driveMinutes(137), 160);
  assert.equal(driveMinutes(null), null);
});

let id, flightLeg;
test('a hop Got a Plan would fly can be made overland: it becomes a ground leg that rides are saved for', async () => {
  const r = await call('create_trip', { name: 'SE Asia', start: '2027-02-21', adults: 1, home_airport: 'DUB', stops: [S('Bangkok', 3, 'BKK', 13.7563, 100.5018), S('Chiang Mai', 4, 'CNX', 18.7883, 98.9853), S('Bangkok', 0, 'BKK', 13.7563, 100.5018)] });
  id = r.structuredContent.trip.id;
  flightLeg = r.structuredContent.legs.find((l) => l.fromName === 'Bangkok' && l.toName === 'Chiang Mai');
  assert.equal(flightLeg.mode, 'flight');
  const refused = await client.callTool({ name: 'save_transport_options', arguments: { trip_id: id, leg_key: flightLeg.key, options: [{ mode: 'train', operator: 'SRT sleeper', price: 25, currency: 'EUR' }] } });
  assert.ok(refused.isError);
  assert.match(refused.content[0].text, /overland true/);
  const o = await call('save_transport_options', { trip_id: id, leg_key: flightLeg.key, overland: true, options: [{ mode: 'train', operator: 'SRT sleeper', depart: '19:35', arrive: '08:50', price: 25, currency: 'EUR' }] });
  const leg = o.structuredContent.legs.find((l) => l.key === flightLeg.key);
  assert.equal(leg.mode, 'road'); assert.ok(leg.overland);
  const c = await call('choose_transport', { trip_id: id, leg_key: flightLeg.key, option: 0 });
  assert.match(c.content[0].text, /SRT sleeper/);
  // find_transport shows the booking sites for a flight leg too
  const f = await call('find_transport', { trip_id: id, leg_key: flightLeg.key });
  assert.match(f.content[0].text, /12Go/);
  const back = await call('save_transport_options', { trip_id: id, leg_key: flightLeg.key, overland: false });
  assert.equal(back.structuredContent.legs.find((l) => l.key === flightLeg.key).mode, 'flight');
  assert.ok((await client.callTool({ name: 'save_transport_options', arguments: { trip_id: id, leg_key: back.structuredContent.legs[0].key, overland: true } })).isError, 'the flights home stay flights');
});

test('driving yourself settles every road leg: a drive time, nothing to book, nothing open', async () => {
  const t = await call('create_trip', { name: 'Ireland', start: '2027-05-13', adults: 2, home_airport: 'ORD', stops: [S('Dublin', 1, 'DUB', 53.35, -6.26), S('Kilkenny', 1, 'DUB', 52.65, -7.24), S('Kinsale', 2, 'ORK', 51.7, -8.52), S('Dublin', 0, 'DUB', 53.35, -6.26)] });
  const tid = t.structuredContent.trip.id;
  assert.ok(t.structuredContent.budget.open.transfers >= 1);
  const r = await call('update_trip', { trip_id: tid, self_drive: true });
  const roads = r.structuredContent.legs.filter((l) => l.mode === 'road');
  assert.ok(roads.length >= 2 && roads.every((l) => l.selfDrive && l.minutes > 0));
  assert.equal(r.structuredContent.budget.open.transfers, 0);
  assert.equal(r.structuredContent.budget.unpriced, 0);
  const off = await call('update_trip', { trip_id: tid, self_drive: false });
  assert.ok(off.structuredContent.budget.open.transfers >= 1);
  await call('update_trip', { trip_id: tid, self_drive: true });
});

test('the planner: a car leg says By car with no booking buttons, a long leg can go overland', { skip }, async () => {
  const car = (await call('create_trip', { name: 'Ireland by car', start: '2027-05-13', adults: 2, home_airport: 'ORD', stops: [S('Dublin', 1, 'DUB', 53.35, -6.26), S('Kilkenny', 1, 'DUB', 52.65, -7.24), S('Kinsale', 2, 'ORK', 51.7, -8.52), S('Dublin', 0, 'DUB', 53.35, -6.26)] })).structuredContent.trip.id;
  await call('update_trip', { trip_id: car, self_drive: true });
  const asia = (await call('create_trip', { name: 'SE Asia 2', start: '2027-02-21', adults: 1, home_airport: 'DUB', stops: [S('Bangkok', 3, 'BKK', 13.7563, 100.5018), S('Chiang Mai', 4, 'CNX', 18.7883, 98.9853), S('Bangkok', 0, 'BKK', 13.7563, 100.5018)] })).structuredContent.trip.id;
  const page = await browser.newPage({ viewport: { width: 1100, height: 800 } });
  await page.goto(`${srv.base}/__host`);
  await page.evaluate(([u, tid]) => window.startHost(u, { trip_id: tid }, 'light', { inline: [1100, 800], full: [1100, 800] }), [srv.url, car]);
  const f = page.frameLocator('#planner');
  await f.getByRole('button', { name: 'Open planner' }).click();
  await f.locator('#app[data-layout="app"]').waitFor();
  await f.locator('.row.leg[data-leg^="leg|"]').first().click();
  await f.getByText(/You drive this one/).waitFor();
  assert.equal(await f.getByRole('button', { name: /Find buses|Mark booked/ }).count(), 0);
  await toTrip(f);
  assert.match(await f.locator('.list').first().innerText(), /By car/);
  await page.close();
  const p2 = await browser.newPage({ viewport: { width: 1100, height: 800 } });
  await p2.goto(`${srv.base}/__host`);
  await p2.evaluate(([u, tid]) => window.startHost(u, { trip_id: tid }, 'light', { inline: [1100, 800], full: [1100, 800] }), [srv.url, asia]);
  const g = p2.frameLocator('#planner');
  await g.getByRole('button', { name: 'Open planner' }).click();
  await g.locator('#app[data-layout="app"]').waitFor();
  await g.locator('.row.leg[data-leg^="leg|BKK|CNX"]').click();
  await g.getByRole('button', { name: 'Go overland instead' }).click();
  await g.getByRole('button', { name: 'Fly this one instead' }).waitFor();
  await p2.close();
});

test('switching a leg to overland drops what was picked for it, refuses a booked one, and a new route forgets hops it no longer has', async () => {
  const t = await call('create_trip', { name: 'Flip', start: '2027-02-21', adults: 1, home_airport: 'DUB', stops: [S('Bangkok', 3, 'BKK', 13.75, 100.5), S('Chiang Mai', 4, 'CNX', 18.79, 98.98), S('Bangkok', 0, 'BKK', 13.75, 100.5)] });
  const tid = t.structuredContent.trip.id, leg = t.structuredContent.legs.find((l) => l.fromName === 'Bangkok' && l.toName === 'Chiang Mai');
  await call('choose_flight', { trip_id: tid, leg_key: leg.key, summary: 'Thai 10:00–11:20', price: 90, currency: 'EUR' });
  const o = await call('save_transport_options', { trip_id: tid, leg_key: leg.key, overland: true });
  assert.equal(o.structuredContent.legs.find((l) => l.key === leg.key).chosen, null, 'the flight does not become a chosen ride');
  const b = await call('save_transport_options', { trip_id: tid, leg_key: leg.key, overland: false, options: [{ mode: 'bus' }] });
  assert.equal(b.structuredContent.legs.find((l) => l.key === leg.key).mode, 'flight', 'options with overland false are ignored, not an error');
  await call('save_transport_options', { trip_id: tid, leg_key: leg.key, overland: true });
  await call('mark_leg', { trip_id: tid, leg_key: leg.key, booked: true });
  const no = await client.callTool({ name: 'save_transport_options', arguments: { trip_id: tid, leg_key: leg.key, overland: false } });
  assert.ok(no.isError); assert.match(no.content[0].text, /booked/);
  await call('mark_leg', { trip_id: tid, leg_key: leg.key, booked: false });
  const r = await call('update_trip', { trip_id: tid, stops: [S('Bangkok', 3, 'BKK', 13.75, 100.5), S('Phuket', 4, 'HKT', 7.88, 98.39), S('Bangkok', 0, 'BKK', 13.75, 100.5)] });
  const back = await call('update_trip', { trip_id: tid, stops: [S('Bangkok', 3, 'BKK', 13.75, 100.5), S('Chiang Mai', 4, 'CNX', 18.79, 98.98), S('Bangkok', 0, 'BKK', 13.75, 100.5)] });
  assert.equal(back.structuredContent.legs.find((l) => l.fromName === 'Bangkok' && l.toName === 'Chiang Mai').mode, 'flight', 'the hop came back as a flight');
});

test('Croatia\'s coast has no train to ride: Split to Dubrovnik is a road leg, Zagreb to Vienna still a train', () => {
  const split = { lat: 43.51, lon: 16.44, iata: 'SPU' }, dub = { lat: 42.65, lon: 18.09, iata: 'DBV' };
  assert.equal(hopMode(split, dub, 165), 'road');
  assert.equal(hopMode({ lat: 45.81, lon: 15.98, iata: 'ZAG' }, { lat: 48.2, lon: 16.37, iata: 'VIE' }, 330), 'train');
});

test('two stops on the same big island are driven between even when both are marked as islands; real island hops stay ferries', () => {
  const stop = (lat, lon, iata) => ({ lat, lon, iata, island: true });
  assert.equal(hopMode(stop(6.93, 79.85, 'CMB'), stop(7.29, 80.63, 'CMB'), 95), 'road', 'Colombo to Kandy');
  assert.equal(hopMode(stop(35.34, 25.13, 'HER'), stop(35.51, 24.02, 'CHQ'), 110), 'road', 'Heraklion to Chania');
  assert.equal(hopMode(stop(-8.51, 115.26, 'DPS'), stop(-8.83, 115.09, 'DPS'), 40), 'road', 'Ubud to Uluwatu');
  assert.equal(hopMode(stop(37.1, 25.38, 'JNX'), stop(37.08, 25.15, 'PAS'), 21), 'ferry', 'Naxos to Paros');
  assert.equal(hopMode(stop(37.98, 23.73, 'ATH'), stop(37.1, 25.38, 'JNX'), 175), 'ferry', 'Athens to Naxos');
});

test('boat hops next to a big island stay ferries: Nusa Penida, Picton, Mull, Waiheke; Wellington to Picton too', () => {
  const stop = (lat, lon, iata) => ({ lat, lon, iata, island: true });
  assert.equal(hopMode(stop(-8.68, 115.52, 'DPS'), stop(-8.73, 115.54, 'DPS'), 8), 'ferry', 'Sanur to Nusa Penida');
  assert.equal(hopMode({ lat: -41.29, lon: 174.78, iata: 'WLG', island: true }, stop(-41.29, 174.0, 'WSZ'), 80), 'ferry', 'Wellington to Picton');
  assert.equal(hopMode(stop(56.4, -5.47, 'OBN'), stop(56.45, -5.95, 'OBN'), 30), 'ferry', 'Oban to Mull');
  assert.equal(hopMode(stop(-36.85, 174.76, 'AKL'), stop(-36.8, 175.1, 'AKL'), 30), 'ferry', 'Auckland to Waiheke');
  assert.equal(hopMode(stop(57.27, -6.2, 'INV'), stop(57.48, -4.22, 'INV'), 120), 'road', 'Skye has a bridge');
});

test('between Hawaii\'s islands the hop is a flight, not a ferry', () => {
  const stop = (lat, lon, iata) => ({ lat, lon, iata, island: true });
  assert.equal(hopMode(stop(21.32, -157.93, 'HNL'), stop(20.9, -156.43, 'OGG'), 169), 'flight');
  assert.equal(hopMode(stop(20.9, -156.43, 'OGG'), stop(22.0, -159.34, 'LIH'), 343), 'flight');
  assert.equal(hopMode(stop(21.32, -157.93, 'HNL'), stop(20.76, -155.99, null), 200), 'flight', 'Hana is on Maui');
  assert.equal(hopMode(stop(21.32, -157.93, 'HNL'), stop(21.6, -158.1, 'HNL'), 40), 'road', 'two places on Oahu: a drive');
});
