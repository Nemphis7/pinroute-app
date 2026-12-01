// The curated places with cards: every sample country has them, ids are unique, places Got a Plan knew before stay, and
// the island flags give the right legs (Venice and Phuket are on the mainland side of the bridge or the road).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { curatedPlaces } from '../src/geo.mjs';
import { km } from '../src/geo.mjs';
import { hopMode } from '../src/hop.mjs';

// A hop as the planner works it out
const hops = (s) => s.slice(0, -1).map((a, i) => { const b = s[i + 1], d = km(a, b); return { mode: hopMode({ ...a, iata: a.airport }, { ...b, iata: b.airport }, d) }; });
const stop = (p) => ({ place: p.name, lat: p.lat, lon: p.lon, airport: p.iata, island: p.island });
const by = (cc, name) => curatedPlaces(cc).find((p) => p.name === name);

test('each sample country has places with a why and things to do, and unique ids', () => {
  for (const cc of ['JP', 'IT', 'GR', 'PE', 'TH']) {
    const list = curatedPlaces(cc), cards = list.filter((p) => p.why);
    assert.ok(cards.length >= 9, `${cc} has ${cards.length} cards`);
    assert.equal(new Set(list.map((p) => p.id)).size, list.length, `${cc} ids are unique`);
    for (const p of cards) { assert.ok(p.do.length >= 2, `${p.name} has things to do`); assert.ok(Number.isFinite(p.lat) && Number.isFinite(p.lon)); }
  }
});

test('Thailand keeps every place it had before', () => {
  assert.ok(curatedPlaces('TH').length >= 33);
  assert.ok(by('TH', 'Koh Samui').why);
});

test('Venice and Phuket are not islands to the legs', () => {
  assert.equal(by('IT', 'Venice').island, false);
  assert.equal(by('TH', 'Phuket').island, false);
  for (const [cc, a, b] of [['IT', 'Venice', 'Florence'], ['IT', 'Venice', 'Milan'], ['IT', 'Venice', 'Rome'], ['TH', 'Phuket', 'Khao Sok'], ['TH', 'Phuket', 'Ao Nang']]) {
    const mode = hops([stop(by(cc, a)), stop(by(cc, b))])[0].mode;
    assert.notEqual(mode, 'ferry', `${a} to ${b}`);
  }
  assert.equal(hops([stop(by('TH', 'Phuket')), stop(by('TH', 'Koh Phi Phi'))])[0].mode, 'ferry');
});
