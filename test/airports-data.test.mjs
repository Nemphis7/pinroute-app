// The airport list is today's (scripts/build-airports.mjs): airports opened in the last years are in it with their
// flights, a closed one is not flown to, every country's gateway is a real one, and a place known only by its
// position gets the airport a traveller would use.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { airport, findAirports, resolvePlace, nearestAirport, countryAirports, airportsNear, airportsInReach } from '../src/geo.mjs';
import { DESTS } from '../src/discover.mjs';

const ROWS = JSON.parse(readFileSync(new URL('../src/data/airports.json', import.meta.url), 'utf8')).a;

test('every row has its ten fields, a code of its own, and flights abroad only where it has flights', () => {
  const seen = new Set();
  for (const r of ROWS) {
    assert.equal(r.length, 10, r[0]);
    assert.match(r[0], /^[A-Z]{3}$/);
    assert.ok(!seen.has(r[0]), `${r[0]} twice`); seen.add(r[0]);
    assert.ok(typeof r[1] === 'string' && r[1] && typeof r[2] === 'string' && r[2] && /^[A-Z]{2}$/.test(r[3]), r[0]);
    assert.ok(Math.abs(r[4]) <= 90 && Math.abs(r[5]) <= 180, r[0]);
    assert.ok(r[9] <= r[8] && (r[7] ? r[8] > 0 : r[8] === 0), `${r[0]}: ${r[7]} ${r[8]} ${r[9]}`);
  }
  assert.ok(ROWS.filter((r) => r[7]).length > 3500, 'most airports in the list have scheduled flights');
});

test('airports opened in the last years are in the list, with their flights', () => {
  const served = (c) => airport(c)?.served ?? -1;
  for (const c of ['BER', 'KTI', 'SAI', 'NQZ', 'TFU', 'PKX', 'DSS', 'UBN', 'GOX', 'YIA', 'TQO']) assert.ok(served(c) >= 10, `${c} flies to ${served(c)} airports`);
  assert.equal(airport('BER').city, 'Berlin');
  assert.equal(airport('KTI').city, 'Phnom Penh');
  assert.equal(findAirports('Phnom Penh')[0].code, 'KTI');
  assert.equal(findAirports('Siem Reap')[0].code, 'SAI');
  assert.ok(airportsInReach(airport('DRS')).some((a) => a.code === 'BER'), 'Berlin is within reach of Dresden');
  assert.ok(countryAirports('DE', 6).some((a) => a.code === 'BER'), 'a trip to Germany can land in Berlin');
});

test('an airport whose flights have stopped stays known and is not offered to fly to', () => {
  const muan = airport('MWX');
  assert.ok(muan && muan.served === 0);
  assert.ok(!airportsNear(muan, 30, { international: false }).some((a) => a.code === 'MWX'));
  assert.notEqual(nearestAirport(muan).code, 'MWX');
});

test("every country's gateway is an airport with flights abroad, among those the app offers to land at", () => {
  for (const d of DESTS) {
    const a = airport(d.gw);
    assert.ok(a && a.served > 0, `${d.name}: ${d.gw}`);
    assert.ok(airportsNear(a, 1).some((x) => x.code === d.gw), `${d.name}: ${d.gw} has flights abroad`);
  }
  assert.deepEqual(countryAirports('KH', 3).map((a) => a.code), ['KTI', 'SAI', 'KOS']);
});

test('a place known only by its position gets the airport a traveller would use, not the busiest one around', () => {
  const at = (lat, lon, countries) => nearestAirport({ lat, lon }, countries)?.code;
  const cases = { Venice: [45.44, 12.33, 'VCE'], Florence: [43.77, 11.26, 'FLR'], Pisa: [43.72, 10.4, 'PSA'], Bologna: [44.49, 11.34, 'BLQ'], Siena: [43.32, 11.33, 'FLR'],
    Verona: [45.44, 10.99, 'VRN'], Turin: [45.07, 7.69, 'TRN'], Potsdam: [52.4, 13.06, 'BER'], London: [51.507, -0.128, 'LHR'], Milan: [45.46, 9.19, 'MXP'], Tokyo: [35.68, 139.77, 'HND'],
    Oxford: [51.75, -1.26, 'LHR'], Sintra: [38.8, -9.39, 'LIS'], 'Machu Picchu': [-13.16, -72.55, 'CUZ'], 'Alice Springs': [-23.7, 133.88, 'ASP'], Canberra: [-35.28, 149.13, 'CBR'],
    Lalibela: [12.03, 39.04, 'LLI'], 'San Pedro de Atacama': [-22.91, -68.2, 'CJC'], Yogyakarta: [-7.8, 110.36, 'YIA'], 'Siem Reap': [13.36, 103.86, 'SAI'] };
  for (const [name, [lat, lon, code]] of Object.entries(cases)) assert.equal(at(lat, lon), code, name);
  assert.equal(resolvePlace('Venice', null, { lat: 45.44, lon: 12.33 }).iata, 'VCE');
  // In the trip's own countries first: an airport across a border counts as twice as far
  assert.equal(at(31.46, 35.39, ['IL']), 'TLV', 'Ein Gedi, on a trip to Israel');
  assert.equal(at(36.85, 28.27, ['TR']), 'DLM', 'Marmaris, on a trip to Turkey');
  assert.equal(at(49.75, 6.64, ['DE']), 'LUX', 'Trier: Luxembourg is close enough to stay its airport');
  assert.equal(at(0, -150), undefined, 'no airport within 300 km');
});

test('an airport is found by the name travellers use, and by the words in brackets behind it', () => {
  const first = (q) => findAirports(q, 1, { byCode: false })[0]?.code;
  const cases = { 'Panama City': 'PTY', Tocumen: 'PTY', 'Gran Canaria': 'LPA', 'Las Palmas': 'LPA', Santorini: 'JTR', Gondar: 'GDQ', Okinawa: 'OKA', Naha: 'OKA', Lhasa: 'LXA',
    Uluru: 'AYQ', 'Ayers Rock': 'AYQ', Trieste: 'TRS', 'Liège': 'LGG', Lombok: 'LOP', Mopa: 'GOX', Oviedo: 'OVD', Newcastle: 'NCL' };
  for (const [q, code] of Object.entries(cases)) assert.equal(first(q), code, q);
  assert.equal(resolvePlace('Panama').iata, 'PTY', 'the country is not Panama City Beach in Florida');
  assert.equal(airport('PTY').city, 'Panama City');
});
