// The city's own map while its days are planned (ui/city.js, src/geo.mjs onMap): where a stop's city lies, by the names on
// the map; the places a day visits, in order; and which day of the list is being read. Without a browser; the map itself,
// its days and the list beside it are in ui-city.test.mjs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cityOnMap, inTown, dayStops, dayPath, dayRead } from '../ui/city.js';
import { onMap, resolvePlace, airport, km } from '../src/geo.mjs';
import { tripMap } from '../src/map.mjs';

const label = (cls, name, lonlat, more = {}) => ({ properties: { class: cls, name, ...more }, lonlat });
const DTM = [7.6122, 51.5183], DORTMUND = [7.4653, 51.5142];

test('a stop known only by its airport is found by its name on the map, around that airport', () => {
  const labels = [label('state', 'Dortmund', [7.6, 51.5]), label('country', 'Dortmund', [7.6, 51.5]), label('hamlet', 'Dortmund', [7.60, 51.52]), label('city', 'Unna', [7.69, 51.53]), label('city', 'Dortmund', DORTMUND, { rank: 6 })];
  assert.deepEqual(cityOnMap(labels, 'Dortmund', DTM, true), { at: DORTMUND, kind: 'city', zoom: 12.2 }, 'the city, not a state, a country or a hamlet of that name closer by');
  assert.equal(cityOnMap(labels, 'Hamburg', DTM, true), null);
  assert.equal(cityOnMap([], 'Dortmund', DTM, true), null);
});

test('its name counts in every spelling and language the map has', () => {
  const at = [6.96, 50.94], koeln = [label('city', 'Köln', at, { 'name:en': 'Cologne', name_de: 'Köln' })];
  for (const typed of ['Köln', 'Koln', 'Cologne', 'COLOGNE', 'Cologne, Germany', 'Cologne (old town)']) assert.deepEqual(cityOnMap(koeln, typed, at)?.at, at, typed);
  assert.deepEqual(cityOnMap([label('town', 'Tromsø', [18.95, 69.65])], 'Tromso', [18.92, 69.68], true)?.kind, 'town');
  assert.deepEqual(cityOnMap([label('village', 'Mellieħa', [14.36, 35.96])], 'Mellieha', [14.48, 35.86], true)?.kind, 'village');
  assert.deepEqual(cityOnMap([label('island', 'Bali', [115.1, -8.4]), label('town', 'Ubud', [115.26, -8.51])], 'Ubud (Bali)', [115.17, -8.75], true)?.at, [115.26, -8.51], 'the town before the island around it');
});

test('a stop with a place of its own is only named by what lies there, and no city is looked for far away', () => {
  assert.equal(cityOnMap([label('city', 'Porto', [-8.3, 41.4])], 'Porto', [-8.61, 41.15]), null, 'another one 40 km off');
  assert.equal(cityOnMap([label('city', 'Santiago', [-70.6, -33.4])], 'Santiago', [-8.4, 42.9], true), null);
});

test('the map looks closer at a village than at a town, and closer at a town than at a capital', () => {
  const zoom = (cls, rank) => cityOnMap([label(cls, 'X town', [0, 0], { rank })], 'X town', [0, 0]).zoom;
  assert.ok(zoom('village') > zoom('town') && zoom('town') > zoom('city', 7) && zoom('city', 7) > zoom('city', 1) && zoom('city', 1) > zoom('island'));
});

test('a stop is in a town when one, or a part of one, is right there; the middle of a region is not', () => {
  const here = [11.1, 43.45];
  assert.equal(inTown([label('village', 'Casole', here), label('town', 'Siena', [11.33, 43.32]), label('state', 'Tuscany', here)], here), false);
  assert.equal(inTown([label('town', 'Colle', [11.12, 43.44])], here), true);
  assert.equal(inTown([label('suburb', 'Mitte', [13.4, 52.52])], [13.405, 52.525]), true, 'Berlin, though its own name is not on the map in view');
  assert.equal(inTown([], here), false);
});

const at = (name, lat, lon, more = {}) => ({ name, lat, lon, ...more });
test('a day\'s places are numbered in the order of the day; a ticket stands where the place it is for does', () => {
  const picks = [at('Louvre', 48.86, 2.33), at('Bistro', 48.85, 2.35), at('Seine walk')];
  const d = { slots: { morning: [{ name: 'Louvre, 10:00', fixed: true, covers: ['Louvre'] }, picks[2]], afternoon: [], evening: [picks[1]] } };
  assert.deepEqual(dayStops(d, picks), [{ name: 'Louvre, 10:00', on: 'Louvre', n: 1, lonlat: [2.33, 48.86] }, { name: 'Bistro', on: 'Bistro', n: 2, lonlat: [2.35, 48.85] }], 'one without a position takes no number');
  assert.deepEqual(dayStops({ slots: { morning: [], afternoon: [], evening: [] } }, picks), []);
});

test('the way through a day goes from place to place in one line', () => {
  const [a, b, c] = [[2.33, 48.86], [2.35, 48.85], [2.29, 48.87]], line = dayPath([a, b, c]);
  assert.deepEqual([line[0], line.at(-1)], [a, c]);
  assert.ok(line.some((p) => p[0] === b[0] && p[1] === b[1]), 'through the one between');
  assert.ok(line.every((p, i) => !i || p.join() !== line[i - 1].join()), 'no point twice');
  assert.deepEqual([dayPath([]), dayPath([a])], [[], []]);
});

test('the day being read is the last one that has reached eye level, and at the end of the page the last days have their turn', () => {
  const view = (left) => ({ top: 100, bottom: 700, left });
  assert.equal(dayRead(view(2000), [600, 900]), -1, 'none yet');
  assert.equal(dayRead(view(2000), [112, 244, 900]), 0, 'a free day at the top, though the next one starts soon after');
  assert.equal(dayRead(view(2000), [-300, 200, 640]), 1);
  assert.equal(dayRead(view(0), [-300, 200, 600]), 2, 'nothing left to scroll: the last one on screen');
  assert.equal(dayRead(view(260), [-100, 120, 310, 620]), 1, 'the one at the top, though the page ends soon');
  assert.equal(dayRead(view(260), [-600, -200, 120]), 2);
  let was = -1;
  for (let left = 900; left >= 0; left -= 50) { const i = dayRead(view(left), [150, 400, 600].map((y) => y + left)); assert.ok(i >= was && i - was <= 1, `one after the other: ${was}, ${i}`); was = i; }
  assert.equal(was, 2);
});

test('on the maps a city stands where it is, not at its airport; one the lists do not know is marked as somewhere around it', () => {
  const stop = (name) => { const r = resolvePlace(name); return { place: name, iata: r.iata, lat: r.lat, lon: r.lon }; };
  const porto = stop('Porto'), opo = airport('OPO');
  assert.deepEqual([porto.lat, porto.lon], [opo.lat, opo.lon], 'saved with the airport\'s position');
  const moved = onMap(porto);
  assert.ok(km(moved, opo) > 8 && km(moved, { lat: 41.145, lon: -8.61 }) < 3 && !moved.about, 'drawn on its river');
  assert.deepEqual([porto.lat, porto.lon], [opo.lat, opo.lon], 'the stop itself is left alone');
  const lost = onMap({ place: 'Nowhere Town', iata: 'OPO', lat: opo.lat, lon: opo.lon });
  assert.deepEqual([lost.about, lost.lat], [true, opo.lat]);
  const own = { place: 'Porto', iata: 'OPO', lat: 41.1621, lon: -8.6220 };
  assert.equal(onMap(own), own, 'a place of its own stays as it is');
  assert.deepEqual(onMap({ place: 'Somewhere' }), { place: 'Somewhere' });
  assert.deepEqual(tripMap([porto]).lonlat, [[moved.lon, moved.lat]], 'the map in the planner has it there');
});
