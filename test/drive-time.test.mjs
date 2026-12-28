// How long a drive takes: close to the real time on motorways, on good main roads and on winding ones, for any country.
// The real times (minutes) are Rome2Rio's, looked up in December 2026.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, connect, addDays } from './helpers.mjs';
import { km } from '../src/geo.mjs';
import { driveMinutes } from '../src/roads.mjs';
import { throughTunnel } from '../src/hop.mjs';

const at = (lat, lon) => ({ lat, lon });
const drive = (a, b) => driveMinutes(km(a, b), a, b);
const KOELN = at(50.94, 6.96), PARIS = at(48.86, 2.35);

test('a drive takes about as long as it really does, on motorways and on main roads', () => {
  for (const [name, a, b, real] of [
    ['Köln to Paris', KOELN, PARIS, 283],
    ['Lisbon to Porto', at(38.72, -9.14), at(41.15, -8.61), 183],
    ['Florence to Rome', at(43.77, 11.25), at(41.9, 12.5), 160],
    ['Innsbruck to Verona, over the Alps', at(47.27, 11.4), at(45.44, 10.99), 162],
    ['Munich to Bled, over the Alps', at(48.14, 11.58), at(46.37, 14.11), 208],
    ['Nice to Geneva, round the Alps', at(43.7, 7.26), at(46.2, 6.14), 405],
    ['London to Paris, with the Channel Tunnel', at(51.51, -0.13), PARIS, 355],
    ['Vienna to Plitvice, off the motorway at the end', at(48.21, 16.37), at(44.88, 15.62), 344],
    ['Palermo to Catania, on an island', { ...at(38.12, 13.36), island: true }, { ...at(37.5, 15.09), island: true }, 168],
    ['Cluj to Sighetu Marmației, over the Carpathians', at(46.77, 23.6), at(47.93, 23.89), 177],
    ['Kraków to Warsaw', at(50.06, 19.94), at(52.23, 21.01), 182],
    ['Bath to St Ives', at(51.38, -2.36), at(50.21, -5.48), 217],
    ['Salzburg to Hallstatt, a short one', at(47.8, 13.04), at(47.56, 13.65), 61],
    ['Tokyo to Kyoto', at(35.68, 139.69), at(35.01, 135.77), 302],
    ['Seoul to Busan', at(37.57, 126.98), at(35.18, 129.08), 268],
    ['Los Angeles to Las Vegas', at(34.05, -118.24), at(36.17, -115.14), 264],
    ['San Francisco to Yosemite', at(37.77, -122.42), at(37.75, -119.59), 247],
    ['Banff to Jasper', at(51.18, -115.57), at(52.87, -118.08), 232],
    ['Sydney to Melbourne', at(-33.87, 151.21), at(-37.81, 144.96), 546],
    ['Christchurch to Queenstown', at(-43.53, 172.64), at(-45.03, 168.66), 337],
    ['Cape Town to Knysna', at(-33.92, 18.42), at(-34.04, 23.05), 314],
    ['Stockholm to Gothenburg', at(59.33, 18.07), at(57.71, 11.97), 306],
    ['Athens to Meteora', at(37.98, 23.73), at(39.71, 21.63), 215],
    ['Istanbul to Göreme', at(41.01, 28.98), at(38.64, 34.83), 391],
    ['Edinburgh to Inverness, into the Highlands', at(55.95, -3.19), at(57.48, -4.22), 179],
    ['Oslo to Bergen, over the mountains', at(59.91, 10.75), at(60.39, 5.32), 416],
    ['Split to Dubrovnik, along the coast', at(43.51, 16.44), at(42.65, 18.09), 180],
    ['Cusco to Puno', at(-13.52, -71.97), at(-15.84, -70.02), 386],
  ]) {
    const got = drive(a, b);
    assert.ok(Math.abs(got / real - 1) <= 0.25, `${name}: ${got} minutes, really about ${real}`);
    assert.equal(drive(b, a), got, `${name}, the other way round`);
  }
});

test('away from fast roads it is a rougher guess, still near the real time', () => {
  for (const [name, a, b, real] of [
    ['Lima to Paracas, on the one motorway in Peru', at(-12.05, -77.04), at(-13.83, -76.25), 193],
    ['Windhoek to Swakopmund, next to South Africa', at(-22.56, 17.08), at(-22.68, 14.53), 221],
    ['Hermosillo to Guaymas, south of Arizona', at(29.07, -110.96), at(27.92, -110.9), 96],
    ['Tirana to Gjirokastër, next to Greece', at(41.33, 19.82), at(40.08, 20.14), 202],
  ]) { const got = drive(a, b); assert.ok(Math.abs(got / real - 1) <= 0.4, `${name}: ${got} minutes, really about ${real}`); }
});

test('with a place unknown it is a guess at a middling speed; no length, no time', () => {
  assert.equal(driveMinutes(400, KOELN, null), driveMinutes(400));
  assert.equal(driveMinutes(400, KOELN, {}), driveMinutes(400));
  assert.ok(driveMinutes(400) >= 400 && driveMinutes(400) <= 500);
  assert.equal(driveMinutes(null, KOELN, PARIS), null);
});

test('Britain and the mainland: the drive to the tunnel and on, plus an hour', () => {
  const london = at(51.51, -0.13), folkestone = at(51.09, 1.16), calais = at(50.94, 1.81), cherbourg = at(49.63, -1.62);
  for (const [name, p, real] of [['Paris', PARIS, 355], ['Brussels', at(50.85, 4.35), 299], ['Amsterdam', at(52.37, 4.9), 402], ['Boulogne', at(50.73, 1.61)], ['Cherbourg', cherbourg]]) {
    const got = drive(london, p);
    assert.equal(got, drive(london, folkestone) + 60 + drive(calais, p), name);
    if (real) assert.ok(Math.abs(got / real - 1) <= 0.25, `${name}: ${got} minutes, really about ${real}`);
  }
  assert.ok(drive(london, cherbourg) > 360, 'Cherbourg is near across the water, and far by the tunnel');
});

test('no tunnel, and no hour for it, on the islands around Britain and across other seas', () => {
  for (const [name, a, b] of [
    ['Norwich to Lowestoft', at(52.63, 1.3), at(52.4752, 1.7516)],
    ['Cowes to Southampton', at(50.76, -1.3), at(50.9, -1.4)],
    ['Barra to Glasgow', at(56.98, -7.49), at(55.86, -4.25)],
    ['Naples to Palermo', at(40.85, 14.27), at(38.12, 13.36)],
    ['Visby to Stockholm', { ...at(57.64, 18.3), island: true }, at(59.33, 18.07)],
  ]) { assert.equal(throughTunnel(a, b), false, name); assert.ok(drive(a, b) <= driveMinutes(km(a, b)) + 30, `${name}: ${drive(a, b)}`); }
});

test('a longer drive never takes less time', () => {
  let last = 0;
  for (let d = 0; d <= 1500; d += 5) { const m = driveMinutes(d, KOELN, PARIS); assert.ok(m >= last, `${d} km: ${m}`); last = m; }
  last = 0;
  for (let d = 0; d <= 1500; d += 5) { const m = driveMinutes(d); assert.ok(m >= last, `${d} km, places unknown: ${m}`); last = m; }
});

let srv, client;
before(async () => { srv = await startServer(); client = await connect(srv.url); });
after(async () => { await client?.close(); srv?.server.close(); });
const call = async (name, args) => { const r = await client.callTool({ name, arguments: args }); assert.ok(!r.isError, r.content?.[0]?.text); return r.structuredContent ? r : assert.fail(name); };

test('a trip by car from Köln to Paris says about 5 hours each way', async () => {
  const S = (place, nights, airport, p) => ({ place, nights, airport, ...p });
  const t = await call('create_trip', { name: 'New Year in Paris', start: addDays(new Date().toISOString().slice(0, 10), 60), adults: 2, self_drive: true,
    stops: [S('Köln', 0, 'CGN', KOELN), S('Paris', 4, 'CDG', PARIS), S('Köln', 0, 'CGN', KOELN)] });
  assert.equal(t.structuredContent.legs.length, 2);
  for (const l of t.structuredContent.legs) { assert.equal(l.mode, 'road'); assert.ok(Math.abs(l.minutes - 300) <= 10, `${l.key}: ${l.minutes}`); }
});

test('from and to the home airport by car takes as long', async () => {
  const t = await call('create_trip', { name: 'New Year in Paris', start: addDays(new Date().toISOString().slice(0, 10), 60), adults: 2, home_airport: 'CGN', getting_there: 'car',
    stops: [{ place: 'Paris', nights: 4, airport: 'CDG', ...PARIS }] });
  assert.equal(t.structuredContent.legs.length, 2);
  for (const l of t.structuredContent.legs) { assert.equal(l.mode, 'road'); assert.ok(Math.abs(l.minutes - 300) <= 10, `${l.key}: ${l.minutes}`); }
});

test('the ride from a far airport takes the same time in the night-ride line', async () => {
  const start = addDays(new Date().toISOString().slice(0, 10), 60), trier = at(49.76, 6.64);
  const t = await call('create_trip', { name: 'Trier', start, adults: 2, home_airport: 'LIS', stops: [{ place: 'Trier', nights: 3, airport: 'FRA', ...trier }] });
  const out = t.structuredContent.legs.find((l) => l.kind === 'out'), ride = out.access.find((x) => x.side === 'to');
  assert.ok(Math.abs(ride.minutes - 120) <= 15, `Frankfurt airport to Trier in ${ride.minutes} minutes`);
  const r = await call('choose_flight', { trip_id: t.structuredContent.trip.id, leg_key: out.key, summary: 'Lufthansa, 18:00 LIS → 22:00 FRA', price: 180, currency: 'EUR' });
  const [h, m] = [Math.floor(ride.minutes / 60), ride.minutes % 60], landed = 22 * 60 + 45 + ride.minutes - 24 * 60;
  assert.match(r.content[0].text, new RegExp(`Trier is about \\d+ km on by road \\(about ${h} h${m ? ` ${m} min` : ''}\\), so Trier is reached around 00:${String(landed).padStart(2, '0')}, after midnight`));
});
