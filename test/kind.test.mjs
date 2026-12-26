// The picture a trip gets: a city, a beach, an island or hills, for any place a traveller names (src/kind.mjs)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { kindOf, tripKind } from '../src/kind.mjs';
import { resolvePlace, regionPlaces } from '../src/geo.mjs';
import { startServer, connect, START } from './helpers.mjs';

const wrong = (kind, names) => names.map((n) => [n, kindOf(resolvePlace(n))]).filter(([, k]) => k !== kind).map(([n, k]) => `${n}: ${k}`);

test('cities are cities, on every continent and in the traveller\'s own language', () => {
  assert.deepEqual(wrong('city', ['Vienna', 'Wien', 'Prague', 'Praha', 'Manila', 'Cologne', 'Köln', 'Rom', 'Mailand', 'Athen', 'Lissabon', 'Kraków', 'Oslo', 'Innsbruck', 'Leeds', 'Naples', 'Frankfurt', 'Singapore', 'Hong Kong',
    'Osaka', 'Shanghai', 'Dallas', 'San Francisco', 'Toronto', 'Buenos Aires', 'La Paz', 'Lagos', 'Nairobi', 'Kapstadt', 'Tbilisi', 'Tashkent', 'Sydney', 'Auckland', 'Mexico City', 'Bangkok', 'Paris, France']), []);
});

test('mountain villages, parks and small towns are not', () => {
  assert.deepEqual(wrong('nature', ['Zermatt', 'Hallstatt', 'Queenstown', 'Pokhara', 'Ubud', 'Pai', 'Banff', 'Chamonix', 'Black Forest', 'Petra', 'Isle of Skye']), []);
});

test('beach towns, also when they call themselves a beach city, and islands, also by the name of their airport', () => {
  assert.deepEqual(wrong('beach', ['Ao Nang', 'El Nido', 'Tulum', 'Cancún', 'Punta Cana', 'Da Nang', 'Algarve', 'Biarritz', 'Cascais']), []);
  assert.deepEqual(wrong('island', ['Bali', 'Mauritius', 'Tenerife', 'Mallorca', 'Kreta', 'Crete', 'Malta', 'Santorini', 'Koh Lanta', 'Boracay', 'Maldives']), []);
  assert.deepEqual(wrong('island', ['Bali (Ubud)', 'Crete (Chania)', 'Mallorca, Spain', 'Sal', 'Boa Vista', 'Cebu', 'Hawaii']), [], 'with a part of it in brackets, or a busy airport of the same name');
  assert.equal(kindOf({ place: 'Bali (Ubud)', lat: -8.51, lon: 115.26, iata: 'DPS' }), 'island');
  assert.deepEqual(['Palma', 'Honolulu', 'Palermo'].map((n) => kindOf(resolvePlace(n))), ['city', 'city', 'city'], 'a city on an island is a city');
});

test('where a stop is counts, not only its name', () => {
  assert.equal(kindOf({ place: 'Trastevere', lat: 41.889, lon: 12.469 }), 'city', 'a part of Rome');
  assert.equal(kindOf({ place: 'Antigua', lat: 14.557, lon: -90.733 }), 'city', 'the one in Guatemala');
  assert.equal(kindOf({ place: 'Antigua', lat: 17.08, lon: -61.8 }), 'island', 'the one in the Caribbean');
  // Only an airport given: its position is a stand-in, and says nothing about the village
  assert.equal(kindOf(resolvePlace('Oberstdorf', 'MUC')), 'nature');
  assert.equal(kindOf(resolvePlace('Zell am See', 'SZG')), 'nature');
  assert.deepEqual([['Galle', 'CMB'], ['Salamanca', 'MAD'], ['Frankfurt', 'HHN']].map(([n, iata]) => kindOf(resolvePlace(n, iata))), ['city', 'city', 'city'], 'known by its name, however far its airport is');
  assert.deepEqual(regionPlaces({ place: 'Granada', lat: 37.18, lon: -3.6 }), [], 'not the region of that name in Nicaragua');
  assert.equal(kindOf({ place: 'Somewhere quiet' }), 'nature', 'a place nothing is known of');
  assert.equal(kindOf({}), 'nature');
});

test('a country or state is not the city its name begins, and a capital of long ago need not be one', () => {
  assert.deepEqual(wrong('nature', ['Belize', 'Guatemala', 'Panama', 'Kansas', 'Sukhothai', 'Ayutthaya', 'Punakha']), []);
  assert.deepEqual(wrong('city', ['Panama City', 'Kansas City', 'Cebu City', 'Ho Chi Minh', 'Kyoto', 'La Paz', 'The Hague', 'Phuket Town']), []);
});

test('a trip has the kind most of its nights are spent in, the same on the start screen and on its own page', async () => {
  const s = (n, nights) => ({ ...resolvePlace(n), nights });
  assert.equal(tripKind([s('Vienna', 2), s('Hallstatt', 5)]), 'nature');
  assert.equal(tripKind([s('Köln', 0), s('Prag', 3), s('Köln', 0)]), 'city');
  assert.equal(tripKind([]), 'island');
  const srv = await startServer(), client = await connect(srv.url);
  const call = async (name, args = {}) => (await client.callTool({ name, arguments: args })).structuredContent;
  try {
    for (const [place, kind] of [['Wien', 'city'], ['Prague', 'city'], ['Zermatt', 'nature']]) {
      const { trip } = await call('create_trip', { name: place, start: START, adults: 2, stops: [{ place, nights: 4 }] });
      assert.deepEqual([place, trip.kind, (await call('open_planner')).trips.find((t) => t.id === trip.id).kind], [place, kind, kind]);
    }
  } finally { await client.close(); srv.server.close(); }
});
