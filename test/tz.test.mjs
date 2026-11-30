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
