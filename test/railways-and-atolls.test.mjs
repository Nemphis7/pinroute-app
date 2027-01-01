import { test } from 'node:test';
import assert from 'node:assert/strict';
import { curatedPlaces, resolvePlace } from '../src/geo.mjs';
import { legs } from '../src/trips.mjs';
import { EVENTS } from '../src/discover.mjs';

// The leg between two places on a country's own list, as a trip without flights home has it
const leg = (cc, a, b) => {
  const stop = (name) => { const p = curatedPlaces(cc).find((x) => x.name === name); assert.ok(p, `${cc} lists ${name}`); return { ...resolvePlace(p.name, p.iata, p), nights: 2 }; };
  return legs({ start: '2027-06-01', home: null, adults: 2, children: [], stops: [stop(a), stop(b)] }).find((x) => x.kind !== 'out' && x.kind !== 'home');
};
const all = (mode, pairs) => { for (const [cc, a, b] of pairs) assert.equal(leg(cc, a, b).mode, mode, `${cc} ${a} to ${b}`); };

test('railways people really use between two stops are trains', () => all('train', [
  ['GE', 'Tbilisi', 'Batumi'], ['UZ', 'Tashkent', 'Samarkand'], ['UZ', 'Bukhara', 'Khiva'], ['UZ', 'Tashkent', 'Fergana'], ['FI', 'Helsinki', 'Tampere'], ['FI', 'Helsinki', 'Turku'], ['EE', 'Tallinn', 'Narva'],
  ['LV', 'Riga', 'Sigulda'], ['LT', 'Vilnius', 'Kaunas'], ['LT', 'Vilnius', 'Klaipėda'], ['RO', 'Bucharest', 'Brașov'], ['RS', 'Belgrade', 'Subotica'], ['BA', 'Sarajevo', 'Mostar'], ['LA', 'Vientiane', 'Kuang Si Falls'],
]));

test('where no train runs, or the car is far quicker, it stays a drive', () => all('road', [
  ['LT', 'Kaunas', 'Klaipėda'], ['RO', 'Bucharest', 'Mamaia'], ['RO', 'Cluj-Napoca', 'Maramureș'], ['RS', 'Subotica', 'Palić'], ['RS', 'Belgrade', 'Niš'], ['SK', 'Bratislava', 'Nitra'], ['SI', 'Ljubljana', 'Lake Bohinj'],
  ['EE', 'Tallinn', 'Pärnu'], ['EE', 'Tallinn', 'Saaremaa'], ['TN', 'Gabes', 'Djerba'],
]));

test('atolls and far corners people fly to are flights', () => all('flight', [['MV', 'Malé', 'Baa Atoll'], ['MV', 'Malé', 'Dhaalu Atoll'], ['OM', 'Muscat', 'Khasab'], ['SC', 'Mahé', 'Bird Island']]));

test('every holiday note is keyed by the number its country is looked up with', () => { for (const k of Object.keys(EVENTS)) assert.equal(String(+k), k); });
