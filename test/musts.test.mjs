// The route built from kept must-sees: the start (and with flights, the end) stays, the order travels least, and the
// nights add up to what the flights leave. Also which wishes a place fits.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { routeFromMusts, withHome, shortestOrder, travelled, nearPins, mustRoom, reachable, wayBack } from '../ui/musts.js';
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
  assert.deepEqual(r.map((x) => x.place), ['Bangkok', 'Kanchanaburi', 'Similan Islands', 'Koh Tao', 'Bangkok'], 'the way back to Bangkok counts: Koh Tao is nearer to it than the Similans');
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

test('the map\'s first look leaves out pins far from the rest, but never ones near a stop', () => {
  const at = (name, lat, lon) => ({ name, lat, lon });
  const pt = [at('Lisbon', 38.7, -9.1), at('Porto', 41.1, -8.6), at('Faro', 37.0, -7.9), at('Evora', 38.6, -7.9), at('Coimbra', 40.2, -8.4), at('Funchal', 32.65, -16.9), at('Ponta Delgada', 37.7, -25.7)];
  assert.deepEqual(nearPins(pt, []).map((p) => p.name), ['Lisbon', 'Porto', 'Faro', 'Evora', 'Coimbra'], 'Madeira and the Azores wait outside');
  assert.ok(nearPins(pt, [at('Ponta Delgada', 37.7, -25.7)]).some((p) => p.name === 'Ponta Delgada'), 'a stop on the Azores brings its pins');
  assert.equal(nearPins(pt.slice(0, 3), []).length, 3, 'a few pins are all kept');
  assert.deepEqual(nearPins([at('A', 1, 1), { name: 'no place' }, at('B', 1.1, 1.1), at('C', 1.2, 1.2), at('D', 1.3, 1.3)], []).length, 4, 'a pin with no position is not a pin');
});

test('a second country\'s pins are not taken for strays', () => {
  const th = [[13.7, 100.5], [18.8, 99], [7.9, 98.4], [12.9, 100.9], [14.0, 99.5], [9.5, 100]].map(([a, b], i) => ({ name: `T${i}`, lat: a, lon: b }));
  const bali = [[-8.5, 115.2], [-8.4, 115.3], [-8.7, 115.1]].map(([a, b], i) => ({ name: `B${i}`, lat: a, lon: b }));
  assert.equal(nearPins([...th, ...bali], []).length, 9);
});

test('the nights the flights leave hold only so many new places', () => {
  assert.equal(mustRoom([stop('Bangkok', 10)], 10), 9, 'one night stays with the first stop');
  assert.equal(mustRoom([stop('Bangkok', 10), stop('Phuket', 0)], 10), 9);
  assert.equal(mustRoom([stop('Bangkok', 4), stop('Chiang Mai', 2), stop('Bangkok', 2)], 8), 5, 'every stop with nights keeps one');
  assert.equal(mustRoom([stop('Bangkok', 1)], 1), 0);
});

test('wishes match in more words and in other languages', () => {
  const kyoto = { name: 'Kyoto', why: 'Temples and shrines, old town, izakaya nights and bars', do: [] };
  assert.deepEqual(fits(kyoto, ['Nightlife', 'History', 'Temples', 'Kultur', 'Skiing']), ['Nightlife', 'History', 'Temples', 'Kultur']);
  assert.deepEqual(fits({ name: 'Alps', why: 'Mountain trails and glaciers' }, ['Wandern', 'mountains', 'Strände']), ['Wandern', 'mountains']);
  assert.deepEqual(fits({ name: 'Playa', why: 'A beach with calm water' }, ['playa', 'Straße']), ['playa']);
  assert.deepEqual(fits({ name: 'X', why: 'diving and reef' }, ['diving', 'Tauchen']), ['diving', 'Tauchen']);
});

test('a wish said in the plural fits a place that has one, and more languages are understood', () => {
  const falls = { name: 'Kuang Si', why: 'A turquoise waterfall in the jungle, with a butterfly garden and a beach at the lagoon' };
  assert.deepEqual(fits(falls, ['waterfalls', 'butterflies', 'beaches', 'volcanoes', 'churches']), ['waterfalls', 'butterflies', 'beaches']);
  const shrine = { name: 'Fushimi Inari Shrine', why: 'Thousands of gates up a mountain trail', do: ['walk the gates'] };
  assert.deepEqual(fits(shrine, ['Tempel', 'shrines', 'templos', 'Berge', 'montañas', 'storia', 'Strände', 'Familie']), ['Tempel', 'shrines', 'templos', 'Berge', 'montañas', 'storia']);
  assert.deepEqual(fits({ name: 'Uffizi', why: 'Renaissance art in a great gallery' }, ['Kunst', 'Museen', 'art']), ['Kunst', 'Museen', 'art']);
  assert.deepEqual(fits({ name: 'Souk', why: 'Skilled artisans and a night market' }, ['art', 'arts', 'bus']), [], 'no look-alikes: artisans are not art, and "bus" is not cut down to "bu"');
  assert.deepEqual(fits({ name: 'Old town', why: 'Catacombs under the cathedral, a public square, carved temples, a canopy walk and a great team' }, ['cats', 'pubs', 'cars', 'canoes', 'teas']), []);
  assert.deepEqual(fits({ name: 'Sanctuary', why: 'An elephant sanctuary with rescued animals by a clear sea' }, ['animals', 'Tiere', 'Meer', 'mer']), ['animals', 'Tiere', 'Meer', 'mer']);
});

test('the new word groups do not fire on look-alike words', () => {
  assert.deepEqual(fits({ name: 'Lanes', why: 'Skinny lanes, skilled artisans, fortune tellers, family-run guesthouses and a night market' }, ['Skiing', 'History', 'Family', 'Shopping']), []);
  assert.deepEqual(fits({ name: 'Resort', why: 'Ski slopes and a glacier, great for families' }, ['skiing', 'family']), ['skiing', 'family']);
});

test('without flights the trip keeps the length the traveller gave, and a closing stop with nights is not held back', () => {
  const r = routeFromMusts([stop('Bangkok', 6)], kept, 6, false);
  assert.equal(total(r), 6);
  assert.equal(r[0].place, 'Bangkok');
  const two = routeFromMusts([stop('Bangkok', 2), stop('Chiang Mai', 4, 18.8, 99)], kept, 6, false);
  assert.equal(total(two), 6);
  assert.ok(two.some((x) => x.place === 'Koh Tao'), 'places go in beside the last stop, which has nights and is free to move');
  assert.deepEqual(two.map((x) => x.place).slice(0, 1), ['Bangkok']);
  assert.ok(two.some((x) => x.place === 'Chiang Mai'), 'the stop that was there stays');
  assert.equal(mustRoom([stop('Bangkok', 2), stop('Chiang Mai', 4)], 6), 4, 'both stops keep a night');
});

test('stops already on the route stay when a kept place joins them', () => {
  const route = [stop('Bangkok', 3), stop('Chiang Mai', 3, 18.8, 99), stop('Krabi', 4, 8.1, 98.9), stop('Bangkok', 0)];
  const r = routeFromMusts(route, [kept[0]], 10);
  assert.deepEqual(r.map((x) => x.place), ['Bangkok', 'Chiang Mai', 'Krabi', 'Koh Tao', 'Bangkok'], 'Koh Tao goes in where it adds the least way');
  assert.equal(total(r), 10);
  assert.ok(r.slice(0, -1).every((x) => x.nights >= 1));
  assert.equal(r.at(-1).nights, 0);
  assert.deepEqual(route.map((x) => x.nights), [3, 3, 4, 0], 'the route given is not changed');
  const open = routeFromMusts([stop('Munich', 2, 48.14, 11.58), stop('Vienna', 3, 48.21, 16.37)], [{ name: 'Salzburg', lat: 47.8, lon: 13.04 }], 5, false);
  assert.deepEqual(open.map((x) => x.place), ['Munich', 'Salzburg', 'Vienna']);
  assert.equal(total(open), 5);
});

test('the order counts the way back: a round trip does not leave its farthest place for the last day', () => {
  const P = (name, lat, lon) => ({ name, lat, lon });
  const lisbon = stop('Lisbon', 10, 38.72, -9.14);
  const r = routeFromMusts([lisbon, { ...lisbon, nights: 0 }], [P('Sintra', 38.8, -9.39), P('Porto', 41.15, -8.61), P('Lagos', 37.1, -8.67), P('Évora', 38.57, -7.91), P('Coimbra', 40.21, -8.43)], 10);
  assert.deepEqual(r.map((x) => x.place), ['Lisbon', 'Sintra', 'Porto', 'Coimbra', 'Évora', 'Lagos', 'Lisbon']);
  assert.equal(total(r), 10);
  // a one-stop trip from flights flies home from where it landed: the same order, though the route is one stop so far
  const one = routeFromMusts(withHome([lisbon], { ...lisbon, nights: 3 }), [P('Sintra', 38.8, -9.39), P('Porto', 41.15, -8.61), P('Lagos', 37.1, -8.67), P('Évora', 38.57, -7.91), P('Coimbra', 40.21, -8.43)], 10);
  assert.deepEqual(one.map((x) => `${x.place}:${x.nights}`), r.map((x) => `${x.place}:${x.nights}`));
  assert.equal(withHome([lisbon, lisbon], lisbon).length, 2, 'only a one-stop route gets it');
  assert.equal(withHome([lisbon], null).length, 1);
  // a place with no position keeps its place in the list and is no free bridge for the others
  assert.deepEqual(shortestOrder(lisbon, [{ place: 'Lagos', lat: 37.1, lon: -8.67 }, { place: 'X' }, { place: 'Sintra', lat: 38.8, lon: -9.39 }, { place: 'Porto', lat: 41.15, lon: -8.61 }], lisbon).map((x) => x.place)[1], 'X');
  // without a set end the order only has to travel least on the way out
  assert.deepEqual(shortestOrder(lisbon, [P('Porto', 41.15, -8.61), P('Sintra', 38.8, -9.39)].map((p) => ({ ...p, place: p.name }))).map((x) => x.place), ['Sintra', 'Porto']);
  // many places: still every one of them once, and places with no position break nothing
  const many = Array.from({ length: 11 }, (_, i) => ({ place: `P${i}`, lat: 38 + (i * 7) % 5, lon: -9 + (i * 3) % 4 }));
  assert.equal(new Set(shortestOrder(lisbon, many, lisbon).map((x) => x.place)).size, 11);
  assert.deepEqual(shortestOrder(lisbon, [{ place: 'A' }, { place: 'B' }], lisbon).map((x) => x.place), ['A', 'B']);
});

test('the shortest order is the shortest with many places too, the way back counted', () => {
  // twelve places from Rome and back, the best order given: it comes out the same, also when they come in another order
  const [rome, ...italy] = [['Rome', 41.9, 12.5], ['Siena', 43.3, 11.3], ['Bologna', 44.5, 11.3], ['Verona', 45.4, 11], ['Milan', 45.5, 9.2], ['Cinque Terre', 44.1, 9.7], ['Lucca', 43.8, 10.5],
    ['Cagliari', 39.2, 9.1], ['Syracuse', 37.1, 15.3], ['Taormina', 37.9, 15.3], ['Tropea', 38.7, 15.9], ['Lecce', 40.4, 18.2], ['Naples', 40.9, 14.3]].map(([place, lat, lon]) => ({ place, lat, lon }));
  const names = (list) => list.map((x) => x.place), byName = (list) => [...list].sort((a, b) => a.place.localeCompare(b.place));
  assert.deepEqual(names(shortestOrder(rome, italy, rome)), names(italy));
  assert.deepEqual(names(shortestOrder(rome, byName(italy), rome)), names(italy));
  // fifteen towns round a long lake: the nearest one left is always across the water, the shortest way is once round
  const [first, ...towns] = Array.from({ length: 16 }, (_, i) => ({ place: `T${i}`, lat: 45 - 4 * Math.cos((i * Math.PI) / 8), lon: 10 + 0.8 * Math.sin((i * Math.PI) / 8) }));
  const round = shortestOrder(first, [...towns].sort((a, b) => a.lon - b.lon), first);
  assert.equal(Math.round(travelled([first, ...round, first])), Math.round(travelled([first, ...towns, first])));
  assert.equal(travelled([rome, { place: 'X' }, rome]), 0, 'a place with no position counts for nothing');
});

test('with few nights the place that fits the wishes best keeps its nights longest', () => {
  const r = routeFromMusts([stop('Bangkok', 5), stop('Bangkok', 0)], [kept[1], kept[0]], 5);
  assert.equal(total(r), 5);
  assert.ok(r.find((x) => x.place === 'Koh Tao').nights >= r.find((x) => x.place === 'Kanchanaburi').nights);
});

test('far-off places are not offered as must-sees, a bit of travel is', () => {
  const porto = [{ place: 'Porto', lat: 41.15, lon: -8.6 }];
  assert.equal(reachable({ lat: 37.0, lon: -7.9 }, porto), true, 'Faro');
  assert.equal(reachable({ lat: 37.74, lon: -25.67 }, porto), false, 'the Azores');
  assert.equal(reachable({ lat: 32.65, lon: -16.9 }, porto), false, 'Madeira');
  assert.equal(reachable({ lat: 1, lon: 1 }, []), true, 'no stop, no reach to judge');
});

test('a big country\'s far corner stays among the must-sees, a far island does not', () => {
  const at = (name, lat, lon) => ({ name, lat, lon });
  const au = [at('Sydney', -33.9, 151.2), at('Melbourne', -37.8, 145), at('Brisbane', -27.5, 153), at('Cairns', -16.9, 145.8), at('Hobart', -42.9, 147.3), at('Uluru', -25.3, 131)];
  assert.equal(reachable(au[3], [au[0]], au), true, 'Cairns from Sydney');
  const pt = [at('Lisbon', 38.7, -9.1), at('Porto', 41.1, -8.6), at('Faro', 37, -7.9), at('Evora', 38.6, -7.9), at('Coimbra', 40.2, -8.4), at('Funchal', 32.65, -16.9), at('Ponta Delgada', 37.7, -25.7)];
  assert.equal(reachable(pt[5], [pt[0]], pt), false, 'Madeira from Lisbon');
});

test('the way back to the airport is flagged when it is long, and only for a closing stop with no nights', () => {
  const a = { place: 'Chiang Mai', lat: 18.79, lon: 98.98, nights: 2 };
  assert.ok(wayBack(a, { place: 'Bangkok', lat: 13.75, lon: 100.5, nights: 0 }) > 150);
  assert.equal(wayBack(a, { place: 'Bangkok', lat: 13.75, lon: 100.5, nights: 1 }), null);
  assert.equal(wayBack(a, { place: 'Chiang Mai', lat: 18.8, lon: 98.99, nights: 0 }), null, 'too short');
  assert.equal(wayBack(a, { place: 'X', nights: 0 }), null, 'no position');
});

test('the city they land in keeps two nights while every kept place still gets one', () => {
  const spots = [['Ayutthaya', 14.35, 100.57], ['Sukhothai', 17.02, 99.82], ['Chiang Mai', 18.79, 98.98], ['Pai', 19.36, 98.44]].map(([name, lat, lon]) => ({ name, lat, lon, fit: [], do: ['a'] }));
  const nights = (total) => routeFromMusts([stop('Bangkok', total), stop('Bangkok', 0)], spots, total).map((x) => x.nights);
  assert.equal(nights(6)[0], 2);
  assert.equal(nights(6).reduce((a, b) => a + b), 6);
  assert.deepEqual(nights(5), [1, 1, 1, 1, 1, 0], 'five nights for five places');
});

test('of places alike, the one further down the list gives up its night first', () => {
  const spots = ['One', 'Two', 'Three'].map((name, i) => ({ name, lat: 14.5 + i, lon: 100.5, fit: [], do: ['a'] }));
  const r = routeFromMusts([stop('Bangkok', 7), stop('Bangkok', 0)], spots, 7);
  assert.deepEqual(['Bangkok', 'One', 'Two', 'Three'].map((n) => r.find((x) => x.place === n).nights), [2, 2, 2, 1]);
});
