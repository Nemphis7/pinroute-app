// The kinds a place fits (the must-sees filter): the things a traveller can tick, then their own words.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { curatedPlaces } from '../src/geo.mjs';
import { KINDS, kindsOf, wishedKinds, routePlaces, fits } from '../src/places.mjs';

const place = (cc, name) => { const p = curatedPlaces(cc).find((x) => x.name === name); assert.ok(p, `${name} is a curated place`); return p; };

test('KINDS is the list the taste screen offers', () => {
  const line = readFileSync(new URL('../ui/taste.js', import.meta.url), 'utf8').split('\n').find((l) => l.startsWith('export const THINGS = ['));
  assert.ok(line, 'THINGS is exported');
  assert.deepEqual(JSON.parse(line.slice(line.indexOf('[')).replace(/;\s*$/, '').replace(/'/g, '"')), KINDS);
});

test('curated places get the kinds a traveller would call them', () => {
  const pena = kindsOf(place('PT', 'Pena Palace'));
  assert.ok(pena.includes('Culture')); assert.ok(!pena.includes('Beaches'), 'a view over the coast is no beach');
  const lisbon = kindsOf(place('PT', 'Lisbon'));
  assert.ok(!lisbon.includes('Nature'), 'a riverside city is no nature trip'); assert.ok(lisbon.includes('Cities'));
  assert.ok(kindsOf(place('PT', 'Guimarães')).includes('Culture'));
  assert.ok(kindsOf(place('PT', 'Cascais')).includes('Beaches'));
  assert.ok(!kindsOf(place('IT', 'Florence')).includes('Hiking'), 'climbing the Duomo is no hike');
});

test('the traveller\'s own words are kinds too, once, and never a word for a kind', () => {
  const gerês = place('PT', 'Peneda-Gerês');
  assert.ok(kindsOf(gerês, ['Waterfalls']).includes('Waterfalls'));
  assert.ok(!kindsOf(place('PT', 'Lisbon'), ['Waterfalls']).includes('Waterfalls'));
  const k = kindsOf(place('PT', 'Cascais'), ['Strände', 'beaches', 'Beach']);
  assert.ok(!k.includes('Strände') && !k.includes('beaches') && !k.includes('Beach'));
  assert.equal(k.filter((x) => x.toLowerCase() === 'beaches').length, 1);
  assert.equal(kindsOf(gerês, ['Waterfalls', 'waterfalls']).filter((x) => /waterfalls/i.test(x)).length, 1);
  assert.deepEqual(kindsOf({ name: 'Nowhere', lat: 1, lon: 1 }, ['Waterfalls']), []);
  for (const wish of ['Białowieża', 'Bialowieza']) assert.deepEqual(fits(place('PL', 'Białowieża Forest'), [wish]), [wish], wish);
  // a wish for the sea still fits a town by the sea, but in the filter row it is Beaches, not a second chip for nearly the same places
  const port = { name: 'Harbour town', why: 'Fishing harbour on a rocky stretch by the sea' };
  assert.deepEqual(fits(port, ['Meer']), ['Meer']);
  assert.ok(!kindsOf(port, ['Meer']).includes('Meer'));
});

test('the wishes come first in the row as the kinds they stand for, in the traveller\'s order', () => {
  assert.deepEqual(wishedKinds(['Strände', 'Hiking', 'Waterfalls', 'Meer', 'beaches', 'waterfalls', '']), ['Beaches', 'Hiking', 'Waterfalls']);
  assert.deepEqual(wishedKinds(), []);
  const { wished } = routePlaces({ stops: [{ iata: 'ATH', nights: 3 }], interests: ['Kultur', 'Waterfalls'] });
  assert.deepEqual(wished, ['Culture', 'Waterfalls']);
});

test('eating a place\'s own dish is food travel and climbing a mountain, dune or rock is a hike', () => {
  const food = (d) => kindsOf({ name: 'Town', why: 'A small town.', do: [d] }).includes('Food');
  assert.ok(food('Eat pintxos on Calle Estafeta')); assert.ok(food('Eat cochinillo asado'));
  assert.ok(!food('Eat at the beach cafes')); assert.ok(!food('Eat in the Borgo Stretto'));
  const hike = (d) => kindsOf({ name: 'Place', why: 'A place.', do: [d] }).includes('Hiking');
  for (const d of ['Climb Mount Vesuvius to the crater', 'Climb Gokyo Ri', 'Climb Big Daddy dune', 'Climb the Lion Rock']) assert.ok(hike(d), d);
  for (const d of ['Climb the leaning tower at a booked time', 'Climb the Asinelli tower', 'Climb the minaret']) assert.ok(!hike(d), d);
});

test('routePlaces sets kinds on curated places and Claude ideas, not on airport cities', () => {
  const trip = { stops: [{ iata: 'ATH', nights: 3 }], interests: ['Waterfalls'], ideas: [{ place: 'Hidden Falls', lat: 39.5, lon: 21.9, why: 'A hidden waterfall with thermal pools.' }] };
  const { places } = routePlaces(trip, { limit: 200 });
  const idea = places.find((p) => p.from === 'claude');
  assert.ok(idea.kinds.includes('Waterfalls') && idea.kinds.includes('Nature'));
  const cur = places.filter((p) => p.from === 'pinroute');
  assert.ok(cur.length && cur.some((p) => p.kinds?.length));
  const air = places.filter((p) => p.from === 'airport');
  assert.ok(air.length, 'there are airport cities');
  assert.ok(air.every((p) => p.kinds === undefined));
});
