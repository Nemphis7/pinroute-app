// The route built from kept must-sees: the start (and with flights, the end) stays, the order travels least, and the
// nights add up to what the flights leave. Also which wishes a place fits.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { routeFromMusts } from '../ui/musts.js';
import { fits } from '../src/places.mjs';

const stop = (place, nights, lat = 13.7, lon = 100.5) => ({ place, nights, lat, lon, iata: null, island: false, region: null });
const kept = [
  { name: 'Koh Tao', lat: 10.1, lon: 99.8, fit: ['Beaches', 'Hiking'], do: ['a', 'b'] },
  { name: 'Kanchanaburi', lat: 14.0, lon: 99.5, fit: [], do: ['a'] },
  { name: 'Similan Islands', lat: 8.65, lon: 97.64, fit: ['Beaches'], do: ['a', 'b', 'c', 'd'] },
];
const total = (r) => r.reduce((n, x) => n + x.nights, 0);

test('a return flight: the city it lands in stays first and the nights still add up', () => {
  const r = routeFromMusts([stop('Bangkok', 10)], kept, 10);
  assert.equal(r[0].place, 'Bangkok');
  assert.equal(total(r), 10);
  assert.deepEqual(r.slice(1).map((x) => x.place).sort(), ['Kanchanaburi', 'Koh Tao', 'Similan Islands']);
  assert.ok(r.every((x) => x.nights >= 1));
});

test('flights into one city and home from another: both ends stay, the nights are the flights\'', () => {
  const r = routeFromMusts([stop('Bangkok', 10), stop('Phuket', 0, 7.9, 98.4)], kept, 10);
  assert.equal(r[0].place, 'Bangkok');
  assert.equal(r.at(-1).place, 'Phuket');
  assert.equal(r.at(-1).nights, 0);
  assert.equal(total(r), 10);
});

test('few nights to share: kept places come down to one night each, never more than the flights leave', () => {
  const r = routeFromMusts([stop('Bangkok', 4), stop('Chiang Mai', 2, 18.8, 99), stop('Bangkok', 0)], kept, 6);
  assert.equal(total(r), 6);
});

test('without flights the start stays, the order travels least and nights come from what each fits', () => {
  const r = routeFromMusts([stop('Bangkok', 1), stop('Bangkok', 0)], kept, null);
  assert.deepEqual(r.map((x) => x.place), ['Bangkok', 'Kanchanaburi', 'Koh Tao', 'Similan Islands', 'Bangkok']);
  assert.equal(r.find((x) => x.place === 'Koh Tao').nights, 3, 'fits two wishes');
  assert.equal(r.find((x) => x.place === 'Kanchanaburi').nights, 2);
  assert.equal(r.at(-1).nights, 0);
});

test('nothing kept leaves the route alone', () => {
  const route = [stop('Bangkok', 3)];
  assert.equal(routeFromMusts(route, [], 3), route);
});

test('a place fits the wishes in its own words, and odd words break nothing', () => {
  const p = { name: 'Khao Yai', why: 'A national park with waterfalls and a great trail', do: ['Hike to the summit'] };
  assert.deepEqual(fits(p, ['Hiking', 'Nature', 'Nightlife']), ['Hiking', 'Nature']);
  assert.deepEqual(fits({ name: 'Nara', why: 'Great deer park' }, ['Food']), [], '"great" is not "eat"');
  assert.deepEqual(fits(p, ['constructor', '__proto__', '寺', '(']), []);
  assert.deepEqual(fits({ name: 'Ubud', why: 'Rice terraces and yoga' }, ['yoga']), ['yoga']);
});
