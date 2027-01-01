// A flight in the calendar leaves and lands at the right moments: each airport's own clock, set in UTC.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { zoneOf, utcFrom } from '../src/tz.mjs';
import { airport } from '../src/geo.mjs';

test('Munich 17:30 and Lisbon 20:15 are an hour apart on the wall and two hours forty-five minutes in the air', () => {
  assert.equal(zoneOf(airport('MUC')), 'Europe/Berlin');
  assert.equal(zoneOf(airport('LIS')), 'Europe/Lisbon');
  const dep = utcFrom('20270305T173000', 'Europe/Berlin'), arr = utcFrom('20270305T201500', 'Europe/Lisbon');
  assert.equal(dep, '20270305T163000Z');
  assert.equal(arr, '20270305T201500Z');
});
test('summer time follows the date', () => {
  assert.equal(utcFrom('20270705T173000', 'Europe/Berlin'), '20270705T153000Z');
});
test('every airport has its zone, also in countries with several and beside a border', async () => {
  const { readFileSync } = await import('node:fs');
  const codes = JSON.parse(readFileSync(new URL('../src/data/airports.json', import.meta.url), 'utf8')).a.map(([code]) => code);
  assert.deepEqual(codes.filter((c) => !zoneOf(airport(c))), [], 'run scripts/build-zones.mjs after build-airports.mjs');
  for (const zone of new Set(codes.map((c) => zoneOf(airport(c))))) assert.doesNotThrow(() => utcFrom('20270705T173000', zone), zone);
  // the zone by the clock it shows: two names can stand for one clock (Phoenix, Hanoi)
  const same = (code, zone) => assert.deepEqual(['20270105T120000', '20270705T120000'].map((t) => utcFrom(t, zoneOf(airport(code)))), ['20270105T120000', '20270705T120000'].map((t) => utcFrom(t, zone)), code);
  for (const [code, zone] of [['JFK', 'America/New_York'], ['ORD', 'America/Chicago'], ['PHX', 'America/Phoenix'], ['LAX', 'America/Los_Angeles'], ['HNL', 'Pacific/Honolulu'], ['SYD', 'Australia/Sydney'], ['BNE', 'Australia/Brisbane'], ['PER', 'Australia/Perth'],
    ['SCL', 'America/Santiago'], ['IPC', 'Pacific/Easter'], ['GRU', 'America/Sao_Paulo'], ['DPS', 'Asia/Makassar'], ['CGK', 'Asia/Jakarta'], ['URC', 'Asia/Shanghai'], ['HAN', 'Asia/Ho_Chi_Minh'], ['KTM', 'Asia/Kathmandu'], ['GPS', 'Pacific/Galapagos'], ['CUN', 'America/Cancun']]) same(code, zone);
  assert.equal(zoneOf(null), null);
});

import { tripEvents } from '../src/calendar.mjs';
import { legs } from '../src/trips.mjs';
const flight = (home, to, place, summary) => {
  const trip = { id: 'trp_tz', name: 'x', start: '2027-03-05', adults: 1, home, stops: [{ place, nights: 2, iata: to, lat: airport(to).lat, lon: airport(to).lon }], choices: {} };
  trip.choices[legs(trip)[0].key] = { summary, price: 50, currency: 'EUR' };
  return tripEvents(trip).events.find((e) => e.summary.includes(`→ ${to}`) || e.summary.includes(`→ ${place}`));
};
test('a westbound flight that lands at the same clock time is not a day late', () => {
  const e = flight('HEL', 'ARN', 'Stockholm', 'AY 123, 07:30 HEL → 07:30 ARN');
  assert.equal(e.start, '20270305T053000Z');
  assert.equal(e.end, '20270305T063000Z');
});
test('a flight that does not say when it lands keeps its time as written', () => {
  const e = flight('MUC', 'JFK', 'New York', 'LH 400, 10:30 MUC → JFK');
  assert.equal(e.start, '20270305T103000');
  assert.match(e.description, /Times are local at each end\./);
});
test('a flight over the Pacific lands before it left by the clock, on the same day', () => {
  for (const [to, place, line, end] of [['SCL', 'Santiago', 'QF 27, 12:30 SYD → 10:50 SCL', '20270305T135000Z'], ['LAX', 'Los Angeles', 'QF 11, 10:05 → 06:30', '20270305T143000Z']]) {
    const e = flight('SYD', to, place, line);
    assert.equal(e.start, to === 'SCL' ? '20270305T013000Z' : '20270304T230500Z');
    assert.equal(e.end, end);
  }
});
test('the Canaries and the Azores keep their own clocks', () => {
  assert.equal(zoneOf(airport('TFS')), 'Atlantic/Canary');
  assert.equal(zoneOf(airport('PDL')), 'Atlantic/Azores');
  assert.equal(utcFrom('20270705T120000', zoneOf(airport('FNC'))), utcFrom('20270705T120000', 'Europe/Lisbon'));
});
