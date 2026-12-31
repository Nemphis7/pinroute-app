// The airport list is today's (scripts/build-airports.mjs): airports opened in the last years are in it with their
// flights, a closed one is not flown to, every country's gateway is a real one, and a place known only by its
// position gets the airport a traveller would use.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { airport, findAirports, resolvePlace, nearestAirport, countryAirports, airportsNear, airportsInReach, curatedPlaces, countryOf } from '../src/geo.mjs';
import { countryAt } from '../src/landway.mjs';
import { islandAndMainland } from '../src/hop.mjs';
import { DESTS } from '../src/discover.mjs';
import { startServer, connect, START } from './helpers.mjs';

let srv, client;
before(async () => { srv = await startServer(); client = await connect(srv.url); });
after(async () => { await client.close(); srv.server.close(); });
const call = async (name, args = {}) => client.callTool({ name, arguments: args });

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
  for (const c of ['BER', 'KTI', 'NQZ', 'TFU', 'PKX', 'DSS', 'UBN', 'GOX', 'YIA']) assert.ok(served(c) >= 10, `${c} flies to ${served(c)} airports`);
  for (const c of ['SAI', 'TQO']) assert.ok(served(c) >= 5, `${c} flies to ${served(c)} airports`);
  for (const c of ['JNX', 'PAS', 'MLO', 'LLI', 'IAO']) assert.ok(served(c) >= 1, `${c} has flights`);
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

test('an airport that closed gives way to the one of its town that took the flights over', () => {
  assert.equal(airport('PKR').served, 0);
  assert.equal(resolvePlace('Pokhara', 'PKR').iata, 'PHH');
  assert.equal(resolvePlace('Pokhara', 'PKR', { lat: 28.21, lon: 83.99 }).iata, 'PHH');
  assert.equal(resolvePlace('Santa Cruz', 'SRZ').iata, 'VVI');
  assert.equal(resolvePlace('Mokpo', 'MWX', { lat: 34.81, lon: 126.39 }).iata, 'MWX', 'Muan has no other airport in its town');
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
  const at = (lat, lon, land) => nearestAirport({ lat, lon }, land)?.code;
  const cases = { Venice: [45.44, 12.33, 'VCE'], Florence: [43.77, 11.26, 'FLR'], Pisa: [43.72, 10.4, 'PSA'], Bologna: [44.49, 11.34, 'BLQ'], Siena: [43.32, 11.33, 'FLR'],
    Verona: [45.44, 10.99, 'VRN'], Turin: [45.07, 7.69, 'TRN'], Potsdam: [52.4, 13.06, 'BER'], London: [51.507, -0.128, 'LHR'], Tokyo: [35.68, 139.77, 'HND'],
    Sintra: [38.8, -9.39, 'LIS'], 'Machu Picchu': [-13.16, -72.55, 'CUZ'], 'Alice Springs': [-23.7, 133.88, 'ASP'], Canberra: [-35.28, 149.13, 'CBR'],
    Lalibela: [12.03, 39.04, 'LLI'], 'San Pedro de Atacama': [-22.91, -68.2, 'CJC'], Yogyakarta: [-7.8, 110.36, 'YIA'], 'Siem Reap': [13.36, 103.86, 'SAI'] };
  for (const [name, [lat, lon, code]] of Object.entries(cases)) assert.equal(at(lat, lon), code, name);
  assert.equal(resolvePlace('Venice', null, { lat: 45.44, lon: 12.33 }).iata, 'VCE');
  assert.equal(at(0, -150), undefined, 'no airport within 300 km');
  // Where the country it stands in is known, an airport across a border counts as twice as far
  assert.equal(at(31.46, 35.39, 'IL'), 'TLV', 'Ein Gedi, in Israel');
  assert.equal(at(30.33, 35.44, 'JO'), 'AMM', 'Petra, in Jordan');
  assert.equal(at(36.85, 28.27, 'TR'), 'DLM', 'Marmaris, in Turkey, not Rhodes across the water');
  assert.equal(at(-17.85, 25.85, 'ZM'), 'LVI', 'Livingstone, in Zambia');
  // but not the town's own airport, a few km away in the next country
  assert.equal(at(47.56, 7.59, 'CH'), 'BSL', 'Basel: its airport stands in France');
  assert.equal(at(22.2, 113.55, 'CN'), 'MFM', 'Macau, which the map reads as China');
  assert.equal(at(-4.21, -69.94, 'BR'), 'LET', 'Leticia, which the map reads as Brazil');
});

test('the country a position stands in is read off the map', () => {
  const cases = { 'Ein Gedi': [31.46, 35.39, 'IL'], Petra: [30.33, 35.44, 'JO'], Livingstone: [-17.85, 25.85, 'ZM'], Marmaris: [36.85, 28.27, 'TR'], Trier: [49.75, 6.64, 'DE'], Venice: [45.44, 12.33, 'IT'],
    Kyoto: [35.01, 135.77, 'JP'], Naxos: [37.1, 25.38, 'GR'], Mindelo: [16.89, -24.99, 'CV'], 'Santo Domingo': [18.47, -69.9, 'DO'],
    // right on a border, where the cell alone would say the neighbour
    Strasbourg: [48.58, 7.75, 'FR'], Bratislava: [48.15, 17.11, 'SK'], Kinshasa: [-4.32, 15.31, 'CD'], Brazzaville: [-4.27, 15.28, 'CG'], Geneva: [46.2, 6.14, 'CH'], Trieste: [45.65, 13.77, 'IT'], Hallein: [47.68, 13.1, 'AT'],
    Tijuana: [32.52, -117.03, 'MX'], 'San Diego': [32.72, -117.16, 'US'], 'Białowieża': [52.7, 23.87, 'PL'],
    // lands the airport list files under a neighbour
    Bethlehem: [31.7, 35.2, 'IL'], Monaco: [43.74, 7.42, 'FR'], Kyrenia: [35.34, 33.32, 'CY'] };
  for (const [name, [lat, lon, cc]] of Object.entries(cases)) assert.equal(countryAt({ lat, lon }), cc, name);
  assert.equal(countryAt({ lat: 0, lon: -150 }), null, 'out at sea');
  assert.equal(countryAt({}), null);
});

test('a trip finds each stop\'s airport in the country the stop stands in', async () => {
  const stops = async (list) => (await call('create_trip', { name: 'Trip', start: START, adults: 2, stops: list })).structuredContent.stops.map((s) => [s.iata, s.region]);
  assert.deepEqual(await stops([{ place: 'Tel Aviv', airport: 'TLV', nights: 3 }, { place: 'Ein Gedi', lat: 31.46, lon: 35.39, nights: 2 }, { place: 'Masada', lat: 31.32, lon: 35.35, nights: 1 }]),
    [['TLV', 'Israel'], ['TLV', 'Israel'], ['TLV', 'Israel']]);
  assert.deepEqual(await stops([{ place: 'Jerusalem', airport: 'TLV', nights: 3 }, { place: 'Petra', lat: 30.33, lon: 35.44, nights: 2 }]), [['TLV', 'Israel'], ['AMM', 'Jordan']], 'Petra stays Jordan on a trip that starts in Israel');
  // The neighbour a trip is in for certain does not pull a stop across the border
  assert.deepEqual(await stops([{ place: 'Victoria Falls', airport: 'VFA', nights: 2 }, { place: 'Livingstone', lat: -17.85, lon: 25.85, nights: 2 }]), [['VFA', 'Zimbabwe'], ['LVI', 'Zambia']]);
  assert.deepEqual(await stops([{ place: 'Stuttgart', airport: 'STR', nights: 2 }, { place: 'Strasbourg', lat: 48.58, lon: 7.75, nights: 2 }]), [['STR', 'Germany'], ['SXB', 'France']]);
  assert.deepEqual(await stops([{ place: 'Vienna', airport: 'VIE', nights: 2 }, { place: 'Bratislava', lat: 48.15, lon: 17.11, nights: 1 }]), [['VIE', 'Austria'], ['BTS', 'Slovakia']]);
  assert.deepEqual(await stops([{ place: 'Macau', lat: 22.2, lon: 113.55, nights: 2 }]), [['MFM', 'Macau']]);
  assert.deepEqual(await stops([{ place: 'Marmaris', lat: 36.85, lon: 28.27, nights: 4 }]), [['DLM', 'Turkey']]);
});

test('a place Got a Plan knows by name stays that place, whatever airport has the word in its name', async () => {
  // These found an airport by its name or a word in brackets, which was then turned down: the stop came out with no position
  const cases = { Oxford: ['LHR', 'GB'], Tikal: ['FRS', 'GT'], Nicosia: ['LCA', 'CY'], 'Amalfi Coast': ['NAP', 'IT'], Killarney: ['KIR', 'IE'], Orkney: ['KOI', 'GB'], Lalibela: ['LLI', 'ET'],
    Petra: ['AMM', 'JO'], Delphi: ['ATH', 'GR'], Valletta: ['MLA', 'MT'], Assisi: ['PEG', 'IT'], Yosemite: ['FAT', 'US'], Shimla: [null, 'IN'], Lumbini: [null, 'NP'] };
  for (const [name, [code, cc]] of Object.entries(cases)) {
    const r = resolvePlace(name);
    assert.ok(Number.isFinite(r.lat) && Number.isFinite(r.lon), `${name} has a position`);
    assert.equal(countryOf(r.iata), cc, `${name}: ${r.iata}`);
    if (code) assert.equal(r.iata, code, name);
  }
  // Every place on the lists that is in one country only and is no airport's own city
  let lost = 0;
  for (const d of DESTS) for (const p of curatedPlaces(d.cc)) { const r = resolvePlace(p.name); if (!Number.isFinite(r.lat)) lost += 1; }
  assert.ok(lost < 40, `${lost} places on the lists come out with no position when given by name`);
  // A city that only starts with the same letters is not the place: Tamarindo, Tabatinga, Bathinda, Kashgar, Barcelona
  for (const [name, region] of Object.entries({ Tamarin: 'Mauritius', Taba: 'Egypt', Bath: 'United Kingdom', Kas: 'Turkey', Bar: 'Montenegro', Sur: 'Oman', Spa: 'Belgium', Harar: 'Ethiopia' })) assert.equal(resolvePlace(name).region, region, name);
  // An airport's own city still wins over a place of the same name elsewhere, also as the first words of a longer name
  assert.equal(resolvePlace('Newcastle').iata, 'NCL');
  assert.equal(resolvePlace('Frankfurt').iata, 'FRA');
  assert.equal(resolvePlace('Santiago').region, 'Chile');
  // The full name of an airport's town and the names in brackets behind it are that airport
  for (const [name, code] of Object.entries({ 'Dallas-Fort Worth': 'DFW', 'Dallas/Fort Worth': 'DFW', Naha: 'OKA', Tocumen: 'PTY', Willemstad: 'CUR', Isiolo: 'UAS' })) assert.equal(resolvePlace(name).iata, code, name);
  assert.equal(resolvePlace('León').iata, 'BJX', 'the León with an airport, in Mexico');
  assert.equal(resolvePlace('León', null, { countries: ['ES'] }).region, 'Spain', 'on a trip to Spain it is the one there');
  // and the first letters of a city still find it where nothing else is known
  assert.equal(resolvePlace('Frankf').iata, 'FRA');
  assert.equal(resolvePlace('Ica').region, 'Peru', 'the town by the oasis of Huacachina, not Chicago');
  const t = (await call('create_trip', { name: 'England', start: START, adults: 2, stops: [{ place: 'London', nights: 3 }, { place: 'Oxford', nights: 2 }, { place: 'Orkney', nights: 1 }] })).structuredContent;
  assert.deepEqual(t.stops.map((s) => [s.iata, s.region]), [['LHR', 'United Kingdom'], ['LHR', 'United Kingdom'], ['KOI', 'United Kingdom']]);
  assert.ok(t.stops.every((s) => Number.isFinite(s.lat)), 'each stop has its place on the map');
});

test('islands and the mainland are told apart only where no road joins them', () => {
  const ap = (c) => airport(c);
  assert.equal(islandAndMainland(ap('CTA'), ap('REG')), true, 'Catania and Reggio Calabria');
  assert.equal(islandAndMainland(ap('REG'), ap('CTA')), true);
  assert.equal(islandAndMainland(ap('CTA'), ap('PMO')), false, 'both on Sicily');
  assert.equal(islandAndMainland(ap('HKT'), ap('KBV')), false, 'Phuket has a bridge');
  assert.equal(islandAndMainland(ap('CFU'), ap('EFL')), false, 'two islands of a group');
  assert.equal(islandAndMainland(ap('FCO'), ap('NAP')), false);
});

test('a focus names the airports close by: other islands of the group and the mainland next door, not across the strait', async () => {
  const near = async (area, country, airports) => (await call('save_new_trip_draft', { focus: [{ country, area, airports }] })).content[0].text.match(new RegExp(`Not in the ${area} focus but close to its airports: ([^.]*)\\.`))?.[1] || '';
  assert.match(await near('Ionian Islands', 'Greece', ['CFU', 'ZTH']), /EFL/, 'Kefalonia');
  assert.match(await near('Dodecanese', 'Greece', ['RHO']), /KGS/, 'Kos');
  assert.match(await near('Phuket', 'Thailand', ['HKT']), /KBV/, 'Krabi, by road');
  assert.match(await near('Amalfi Coast', 'Italy', ['NAP']), /QSR/, 'a mainland focus names the mainland airport next to it');
  assert.doesNotMatch(await near('Calabria', 'Italy', ['REG', 'SUF']), /CTA/, 'Catania is across the strait');
  assert.doesNotMatch(await near('Sicily', 'Italy', ['CTA', 'PMO']), /REG/);
});

test('an airport is found by the name travellers use, and by the words in brackets behind it', () => {
  const first = (q) => findAirports(q, 1, { byCode: false })[0]?.code;
  const cases = { 'Panama City': 'PTY', Tocumen: 'PTY', 'Gran Canaria': 'LPA', 'Las Palmas': 'LPA', Santorini: 'JTR', Gondar: 'GDQ', Okinawa: 'OKA', Naha: 'OKA', Lhasa: 'LXA',
    Uluru: 'AYQ', 'Ayers Rock': 'AYQ', Trieste: 'TRS', 'Liège': 'LGG', Lombok: 'LOP', Mopa: 'GOX', Oviedo: 'OVD', Newcastle: 'NCL' };
  for (const [q, code] of Object.entries(cases)) assert.equal(first(q), code, q);
  assert.equal(resolvePlace('Panama').iata, 'PTY', 'the country is not Panama City Beach in Florida');
  assert.equal(airport('PTY').city, 'Panama City');
  assert.equal(airport('LLI').city, 'Lalibela');
  assert.deepEqual(findAirports('Dallas', 2, { byCode: false }).map((a) => a.code), ['DFW', 'DAL'], 'Dallas is Dallas Fort Worth first, and McKinney is not Dallas');
  assert.equal(first('Tehran'), 'IKA', 'the airport with the flights abroad, not the domestic one');
  assert.equal(first('Nicosia'), 'LCA');
  assert.equal(findAirports('New Delhi', 1, { byCode: false })[0].code, 'DEL');
  assert.ok(!countryAirports('GE', 6).some((a) => a.code === 'SUI'), 'Sukhumi is no way into Georgia');
  assert.ok(airport('ECN').served > 0 && !countryAirports('CY', 6).some((a) => a.code === 'ECN'), 'nor Ercan one into Cyprus');
});
