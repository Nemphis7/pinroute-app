// Airports around a point, for the map picker, and the same dates compared across departure and arrival airports.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { airportsInReach, airport } from '../src/geo.mjs';
import { startServer, connect, addDays, START } from './helpers.mjs';

let srv, client;
before(async () => { srv = await startServer(); client = await connect(srv.url); });
after(async () => { await client.close(); srv.server.close(); });
const call = async (name, args = {}) => client.callTool({ name, arguments: args });
const FROM = addDays(START, 10), UNTIL = addDays(FROM, 21);

test('lists the airports around a point, nearest first, with a map for the picker', async () => {
  const r = await call('find_airports', { near_lat: 50.03, near_lon: 8.56, within_km: 200 });
  assert.ok(!r.isError, JSON.stringify(r.content));
  const list = r.structuredContent.airports;
  assert.equal(list[0].code, 'FRA');
  assert.ok(['DUS', 'CGN', 'STR', 'LUX'].every((c) => list.some((a) => a.code === c)), list.map((a) => a.code).join(' '));
  assert.ok(list.every((a) => a.km <= 200 && a.international));
  for (let i = 1; i < list.length; i++) assert.ok(list[i - 1].km <= list[i].km, 'nearest first');
  const sug = r.structuredContent.suggested;
  assert.ok(Array.isArray(sug) && sug.length > 0 && sug[0] === 'FRA', JSON.stringify(sug));
  const m = r._meta.map;
  assert.ok(m.land.startsWith('M') && m.borders.length > 100, 'land and borders');
  const x = m.k * (8.56 * Math.PI / 180) + m.tx, y = m.ty - m.k * Math.log(Math.tan(Math.PI / 4 + (50.03 * Math.PI / 180) / 2));
  assert.ok(Math.abs(x - m.w / 2) < 2 && Math.abs(y - m.h / 2) < 15, `the point sits near the middle, and the projection can be redone in the view: ${x}, ${y}`);
  assert.match(r.content[0].text, /^Airports within 200 km of 50\.03, 8\.56, nearest first:\nFRA .*, 0 km, flies to \d+ airports/);
  const dallas = { near_lat: 32.78, near_lon: -96.8, within_km: 100 };            // Love Field (DAL) flies only within the US
  const abroad = (await call('find_airports', dallas)).structuredContent.airports;
  const all = (await call('find_airports', { ...dallas, international: false })).structuredContent.airports;
  assert.ok(abroad.every((a) => a.international) && !abroad.some((a) => a.code === 'DAL') && all.some((a) => a.code === 'DAL'), 'airports with domestic flights only come in when asked');
  assert.match((await call('find_airports', {})).content[0].text, /Give a query, or near_lat and near_lon/);
  // A wide range: the ones worth the trip stay in the list beside the busiest further off
  const wide = (await call('find_airports', { near_lat: 50.87, near_lon: 7.14, within_km: 900, limit: 30 })).structuredContent;
  assert.equal(wide.airports.length, 30);
  assert.ok(wide.suggested.length >= 3 && wide.suggested.every((c) => wide.airports.some((a) => a.code === c)), JSON.stringify(wide.suggested));
  assert.ok(['CGN', 'DUS'].every((c) => wide.airports.some((a) => a.code === c)), 'the close ones are not crowded out');
});

test("a city's other airports within reach go by distance and cross borders, not the busiest of the country", async () => {
  const cgn = (await call('find_airports', { query: 'Cologne' })).structuredContent;
  assert.deepEqual(cgn.nearby.map((a) => a.code), ['DUS', 'FRA', 'BRU', 'AMS']);
  for (let i = 1; i < cgn.nearby.length; i++) assert.ok(cgn.nearby[i - 1].km <= cgn.nearby[i].km, 'nearest first');
  const countries = cgn.nearby.map((a) => a.country);
  assert.ok(countries.includes('Belgium') && countries.includes('Netherlands'), countries.join(', '));
  const text = (await call('find_airports', { query: 'Cologne' })).content[0].text;
  assert.match(text, /Also within reach of CGN Cologne, Germany, nearest first: DUS Düsseldorf, Germany, 54 km; FRA /);
  assert.deepEqual((await call('find_airports', { query: 'CGN' })).structuredContent.nearby.map((a) => a.code), ['DUS', 'FRA', 'BRU', 'AMS']);
  assert.deepEqual((await call('find_airports', { query: 'Manchester' })).structuredContent.nearby.map((a) => a.code), ['LPL', 'LBA', 'EMA', 'BHX']);
  // A city typed by its first words is still that city; the start of several cities' names is none of them
  assert.deepEqual((await call('find_airports', { query: 'Frankfurt' })).structuredContent.nearby.map((a) => a.code), ['CGN', 'STR', 'LUX', 'DUS']);
  assert.deepEqual((await call('find_airports', { query: 'Colo' })).structuredContent.nearby, []);
  const th = await call('find_airports', { query: 'Thailand' });
  assert.deepEqual(th.structuredContent.nearby, []);
  assert.doesNotMatch(th.content[0].text, /Also within reach/);
  assert.deepEqual(airportsInReach(airport('CGN'), { within: 250, limit: 6, nearestFirst: false }).map((a) => a.code), ['CGN', 'DUS', 'FRA', 'AMS', 'BRU', 'LUX']);
});

test('the draft knows where each compared country can be reached', async () => {
  const r = await call('plan_new_trip', { free_from: FROM, free_until: UNTIL, home_airports: ['FRA', 'MUC', 'STR'], compare: ['Vietnam', 'Thailand'], step: 'flights' });
  const a = r.structuredContent.arrivals;
  assert.deepEqual(a['704'].slice(0, 3).map((x) => x.code), ['SGN', 'HAN', 'DAD']);
  assert.equal(a['764'][0].code, 'BKK', 'the main airport first');
  assert.equal(r.structuredContent.flights.searchesLeft, 150);
});

test('compares departure and arrival airports for one pair of dates, one search a route', async () => {
  const depart = addDays(FROM, 3), ret = addDays(FROM, 15);
  const r = await call('scan_flight_deals', { country: 'Vietnam', origins: ['FRA', 'MUC', 'STR'], destinations: ['SGN', 'HAN'], depart, return: ret });
  assert.ok(!r.isError, JSON.stringify(r.content));
  const { searched, deals, searches_left } = r.structuredContent;
  assert.deepEqual(searched.map((x) => `${x.from}>${x.to}`), ['FRA>SGN', 'FRA>HAN', 'MUC>SGN', 'MUC>HAN', 'STR>SGN', 'STR>HAN']);
  assert.ok(searched.every((x) => x.depart === depart && x.return === ret && x.fares > 0 && x.best > 0));
  assert.equal(searches_left, 144);
  assert.ok(deals.every((x) => x.depart === depart && x.return === ret));
  for (let i = 1; i < deals.length; i++) assert.ok(deals[i - 1].price <= deals[i].price, 'cheapest first');
  assert.match(r.content[0].text, /saved for Vietnam, FRA, MUC, STR → SGN, HAN, /);

  const saved = (await call('plan_new_trip', {})).structuredContent.deals['704'];
  assert.deepEqual([...new Set(saved.map((x) => `${x.from}>${x.to}`))].sort(), ['FRA>HAN', 'FRA>SGN', 'MUC>HAN', 'MUC>SGN', 'STR>HAN', 'STR>SGN']);
  await call('scan_flight_deals', { country: 'Vietnam', origins: ['FRA'], destinations: ['SGN'], depart, return: ret });
  const again = (await call('plan_new_trip', {})).structuredContent.deals['704'];
  assert.equal(again.filter((x) => x.from === 'MUC').length, saved.filter((x) => x.from === 'MUC').length, 'a new search replaces only its own route');
});

test('says what is wrong with a comparison before searching', async () => {
  const depart = addDays(FROM, 3);
  assert.match((await call('scan_flight_deals', { country: 'Vietnam', origins: ['FRA'], depart })).content[0].text, /both depart and return/);
  assert.match((await call('scan_flight_deals', { country: 'Vietnam', origins: ['FRA', 'QQQ'] })).content[0].text, /No airport with the code QQQ/);
});

test('many airports in one call: a spread of routes that covers every airport, and says what it left out', async () => {
  const depart = addDays(FROM, 4), ret = addDays(depart, 14);
  const froms = ['CGN', 'DUS', 'FRA', 'BRU', 'EIN'], tos = ['FCO', 'MXP', 'NAP', 'VCE', 'BLQ', 'CTA'];
  const r = await call('scan_flight_deals', { country: 'Italy', origins: froms, destinations: tos, depart, return: ret });
  assert.ok(!r.isError, JSON.stringify(r.content));
  const { searched, left_out } = r.structuredContent;
  assert.equal(searched.length, 8, 'one scan spends at most 8 live searches');
  assert.equal(left_out.length, 22);
  assert.deepEqual([...new Set(searched.map((x) => x.from))].sort(), [...froms].sort(), 'every departure airport');
  assert.deepEqual([...new Set(searched.map((x) => x.to))].sort(), [...tos].sort(), 'every arrival airport');
  assert.equal(new Set(searched.map((x) => `${x.from}>${x.to}`)).size, 8, 'no route twice');
  assert.match(r.content[0].text, /Looked up 8 of 30 routes, each airport at least once; left out: /);
});

test('names an airport by the city travellers fly to, not the suburb it stands in', async () => {
  const city = async (q) => (await call('find_airports', { query: q })).structuredContent.airports[0];
  assert.deepEqual([(await city('NRT')).city, (await city('DPS')).city, (await city('KUL')).city, (await city('MXP')).city], ['Tokyo', 'Bali', 'Kuala Lumpur', 'Milan']);
  assert.equal((await city('MAN')).city, 'Manchester', 'a county after the town is left out');
  assert.equal((await city('Narita')).code, 'NRT', 'the suburb still finds it');
  const tokyo = (await call('find_airports', { query: 'Tokyo' })).structuredContent.airports.map((a) => a.code);
  assert.deepEqual(tokyo.slice(0, 2).sort(), ['HND', 'NRT']);
});

test('three letters: a big airport\'s code comes first, a small one\'s follows the busy cities that start so', async () => {
  const codes = async (q) => (await call('find_airports', { query: q })).structuredContent.airports.map((a) => a.code);
  assert.equal((await codes('Mun'))[0], 'MUC', 'Munich before Maturín (MUN)');
  assert.ok((await codes('Mun')).includes('MUN'));
  assert.equal((await codes('Pra'))[0], 'PRG');
  assert.equal((await codes('BER'))[0], 'BER', 'Berlin keeps its code first');
  assert.equal((await codes('FRA'))[0], 'FRA');
});

test('a place name is not an airport code, and airstrips without flights are left out', async () => {
  const { resolvePlace, findAirports } = await import('../src/geo.mjs');
  assert.notEqual(resolvePlace('Goa').iata, 'GOA');
  assert.equal(resolvePlace('Ica').region, 'Peru', 'Ica is by Huacachina on the list, not Chicago');
  for (const part of ['Cago', 'Ondo', 'Aris']) assert.equal(resolvePlace(part).iata, null, 'a short name is not any airport that contains it');
  assert.ok(!findAirports('lisb').some((a) => a.code === 'LUR'));
  assert.ok(findAirports('lisb').some((a) => a.code === 'LIS'));
});

test('local names and other spellings find the same airport as the usual one', async () => {
  const { findAirports, resolvePlace } = await import('../src/geo.mjs');
  const first = (q) => findAirports(q, 1, { byCode: false })[0]?.code;
  const cases = { Marrakech: 'RAK', Fez: 'FEZ', Fes: 'FEZ', Wien: 'VIE', Roma: 'FCO', Saigon: 'SGN', Bombay: 'BOM', Peking: 'PEK', Cuzco: 'CUZ', Lisboa: 'LIS', 'München': 'MUC', Genf: 'GVA', 'Köln': 'CGN', 'København': 'CPH', Kopenhagen: 'CPH' };
  for (const [q, code] of Object.entries(cases)) assert.equal(first(q), code, q);
  assert.deepEqual([resolvePlace('Marrakech').iata, resolvePlace('Fes').iata, resolvePlace('Wien').iata, resolvePlace('Köln').iata], ['RAK', 'FEZ', 'VIE', 'CGN']);
  assert.equal(resolvePlace('Marrakech').place, 'Marrakech', 'the stop keeps the traveller’s own spelling');
});

test('cities as German, French, Spanish and Italian speakers write them are stops with an airport', async () => {
  const { resolvePlace } = await import('../src/geo.mjs');
  const same = { Mailand: 'Milan', Milano: 'Milan', Venedig: 'Venice', Florenz: 'Florence', Neapel: 'Naples', Torino: 'Turin', Lissabon: 'Lisbon', Lisbonne: 'Lisbon', Warschau: 'Warsaw',
    Bukarest: 'Bucharest', 'București': 'Bucharest', Beograd: 'Belgrade', Krakau: 'Kraków', Londres: 'London', Edimburgo: 'Edinburgh', 'Brüssel': 'Brussels', Atenas: 'Athens', Estambul: 'Istanbul',
    'Nürnberg': 'Nuremberg', Moskau: 'Moscow', 'Sankt Petersburg': 'St. Petersburg', Korfu: 'Corfu', Kreta: 'Heraklion', Crete: 'Heraklion', Teneriffa: 'Tenerife', Mallorca: 'Palma de Mallorca',
    Tokio: 'Tokyo', 'Pékin': 'Beijing', Singapur: 'Singapore', Delhi: 'New Delhi', Kairo: 'Cairo', 'Le Caire': 'Cairo', Kapstadt: 'Cape Town', 'Nueva York': 'New York',
    'Ciudad de México': 'Mexico City', 'La Habana': 'Havana', Nizza: 'Nice', Genova: 'Genoa', 'Ha Noi': 'Hanoi' };
  for (const [said, usual] of Object.entries(same)) {
    const a = resolvePlace(said), b = resolvePlace(usual);
    assert.ok(b.iata, `${usual} has an airport`);
    assert.equal(a.iata, b.iata, `${said} is ${usual}`);
    assert.equal(a.place, said, 'the stop keeps the traveller’s own spelling');
  }
  assert.equal(resolvePlace('Goa').iata, 'GOI', 'Goa is still not Genoa');
  assert.equal(resolvePlace('Florencia').iata, 'FLA', 'Florencia in Colombia is still not Florence');
});
