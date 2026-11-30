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
test('summer time follows the date, and an unsure country stays null', () => {
  assert.equal(utcFrom('20270705T173000', 'Europe/Berlin'), '20270705T153000Z');
  assert.equal(zoneOf(airport('JFK')), null);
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
test('a flight with an airport of unknown zone keeps the times as written', () => {
  const e = flight('MUC', 'JFK', 'New York', 'LH 400, 10:30 MUC → 13:15 JFK');
  assert.equal(e.start, '20270305T103000');
  assert.match(e.description, /Times are local at each end\./);
});
test('the Canaries and the Azores keep their own clocks', () => {
  assert.equal(zoneOf(airport('TFS')), 'Atlantic/Canary');
  assert.equal(zoneOf(airport('PDL')), 'Atlantic/Azores');
  assert.equal(zoneOf(airport('FNC')), 'Europe/Lisbon');
});
