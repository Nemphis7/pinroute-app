// The real map's data: every stop and route option carries longitude and latitude for the planner's tile map, a flight
// bends away from the straight line, and the host is told which server the map may load from.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { tripMap } from '../src/map.mjs';
import { arc } from '../ui/arc.js';
import { placeLabels, labelItems, placeSides } from '../ui/labels.js';
import { townOf } from '../ui/town.js';
import { startServer, connect } from './helpers.mjs';

test('a trip map carries each stop as longitude and latitude, and none for a stop without a place', () => {
  const m = tripMap([{ lat: 48.8566, lon: 2.3522 }, { lat: 52.52, lon: 13.405 }, { lat: NaN, lon: 1 }]);
  assert.deepEqual(m.lonlat.slice(0, 2), [[2.3522, 48.8566], [13.405, 52.52]]);
  assert.equal(m.lonlat[2], null);
  assert.equal(m.lonlat.length, m.points.length);
});

test('a flight curves between its two places and keeps both ends', () => {
  const a = [2.35, 48.86], b = [16.37, 48.21], pts = arc(a, b);
  assert.deepEqual(pts[0], a);
  assert.ok(Math.abs(pts.at(-1)[0] - b[0]) < 1e-9 && Math.abs(pts.at(-1)[1] - b[1]) < 1e-9);
  const mid = pts[Math.floor(pts.length / 2)], straight = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
  assert.ok(Math.hypot(mid[0] - straight[0], mid[1] - straight[1]) > 0.5, 'bent away from the straight line');
});

test('the planner names the tile server for the map, as a place to connect to and to load from', async () => {
  const srv = await startServer(null, { PUBLIC_URL: 'http://localhost:3000', MAP_TILES: 'on' }), client = await connect(srv.url);
  try {
    const csp = (await client.readResource({ uri: 'ui://pinroute/planner' })).contents[0]._meta.ui.csp;
    assert.deepEqual(csp.connectDomains, ['https://tiles.openfreemap.org']);
    assert.ok(csp.resourceDomains.includes('https://tiles.openfreemap.org'));
  } finally { await client.close(); srv.server.close(); }
});

test('with the tile map switched off the planner gets no positions for it and no tile server in its rules', async () => {
  const srv = await startServer(null, { PUBLIC_URL: 'http://localhost:3000', MAP_TILES: 'off' }), client = await connect(srv.url);
  try {
    const csp = (await client.readResource({ uri: 'ui://pinroute/planner' })).contents[0]._meta.ui.csp;
    assert.deepEqual(csp.connectDomains ?? [], []);
    assert.ok(!csp.resourceDomains.includes('https://tiles.openfreemap.org'));
  } finally { await client.close(); srv.server.close(); }
});

test('the privacy policy names OpenFreeMap, which sees the traveller\'s address and the map areas viewed', async () => {
  const srv = await startServer(), text = await (await fetch(`${srv.base}/privacy`)).text();
  srv.server.close();
  assert.match(text, /OpenFreeMap/);
  assert.match(text, /Booking\.com's image server \(bstatic\.com\)/, 'and where hotel photos load from');
});

// Stop names on the real map give way to each other (ui/labels.js): badges always stay, names never print over one another
const pin = (x, y, w = 60, rank = 2) => ({ badge: { x: x - 12, y: y - 12, w: 24, h: 24 }, label: { x: x + 18, y: y - 8, w, h: 16 }, rank });

test('stop names far apart all show', () => {
  assert.deepEqual(placeLabels([pin(0, 0, 60, 1), pin(0, 100), pin(200, 0, 60, 1)]), [true, true, true]);
});

test('of two names that would overlap, the first and last stop keep theirs and the one in between gives way', () => {
  // stop 2 sits just below stop 1: its name would print over stop 1's name
  assert.deepEqual(placeLabels([pin(0, 0, 80, 1), pin(0, 14), pin(300, 0, 60, 1)]), [true, false, true]);
});

test('a name that would run over another stop\'s badge gives way, even with no name in its way', () => {
  // stop 1's long name reaches across stop 2's badge 60 px to its right
  assert.deepEqual(placeLabels([pin(0, 0, 120), pin(60, 0, 40)]), [false, true]);
});

test('the picked stop always keeps its name, and the names it would cover give way', () => {
  assert.deepEqual(placeLabels([pin(0, 0, 80, 1), pin(0, 14, 80, 0)]), [false, true]);
  assert.deepEqual(placeLabels([pin(0, 0, 120, 0), pin(60, 0, 40, 1)]), [true, false], 'its name may cross a badge; the name beside gives way');
});

test('among equal stops the earlier one on the route keeps its name', () => {
  assert.deepEqual(placeLabels([pin(0, 0, 80, 1), pin(0, 100), pin(0, 114), pin(400, 0, 60, 1)]), [true, true, false, true]);
});

test('a stop name\'s importance: picked first, then the two ends of the route on the map, then the rest', () => {
  const b = { x: 0, y: 0, w: 24, h: 24 }, l = { x: 30, y: 4, w: 50, h: 16 };
  const ranks = labelItems([
    { badge: b, label: l, nums: [1, 5] },                 // first and last stop share a place
    { badge: b, label: l, nums: [2] },
    { badge: b, label: l, nums: [3], picked: true },
  ]).map((x) => x.rank);
  assert.deepEqual(ranks, [1, 2, 0]);
  // the last stop has no position: the highest number drawn is the end of the route
  assert.deepEqual(labelItems([{ badge: b, label: l, nums: [1] }, { badge: b, label: l, nums: [2] }, { badge: b, label: l, nums: [3] }]).map((x) => x.rank), [1, 2, 1]);
});

test('the picked stop\'s nights line counts as part of its name; a name not laid out stays unmeasured', () => {
  const b = { x: 0, y: 0, w: 24, h: 24 };
  const [picked, other, hidden] = labelItems([
    { badge: b, label: { x: 30, y: 0, w: 50, h: 16 }, sub: { x: 30, y: 14, w: 70, h: 14 }, nums: [2], picked: true },
    { badge: b, label: { x: 30, y: 0, w: 50, h: 16 }, sub: { x: 30, y: 14, w: 70, h: 14 }, nums: [3] },
    { badge: b, label: null, nums: [4] },
  ]);
  assert.deepEqual(picked.label, { x: 30, y: 0, w: 70, h: 28 });
  assert.deepEqual(other.label, { x: 30, y: 0, w: 50, h: 16 });
  assert.equal(hidden.label, null);
});

test('the map of a town leaves a day trip far out of view, and shows all of them when there is no town', () => {
  const lisbon = [[-9.13, 38.71], [-9.216, 38.69], [-9.178, 38.70]], sintra = [-9.39, 38.79];
  assert.deepEqual(townOf([...lisbon, sintra]), lisbon);
  assert.deepEqual(townOf([[-9.13, 38.71], [-8.61, 41.15]]), [[-9.13, 38.71], [-8.61, 41.15]], 'two towns apart: both');
  const algarve = [[-8.669, 37.092], [-8.673, 37.103], [-7.651, 37.125], [-7.935, 37.013], [-7.993, 37.006]];
  assert.deepEqual(townOf(algarve), algarve, 'a region has no town in its middle: all of it');
  assert.deepEqual(townOf([[-9.13, 38.71], null, [NaN, 1]]), [[-9.13, 38.71]]);
  assert.deepEqual(townOf([]), []);
});

// The names of the areas to stay in: a 20 px pin at its middle, a name w wide and 18 high, on a map of 390 by 240
const area = (cx, cy, w = 80, more = {}) => ({ pin: { x: cx - 10, y: cy - 10, w: 20, h: 20 }, w, h: 18, ...more });
const MAP = { x: 0, y: 0, w: 390, h: 240 };

test('area names go to the right of their pins while there is room, and to the left at the right edge', () => {
  assert.deepEqual(placeSides([area(60, 60), area(60, 160), area(340, 110)], [], MAP), ['right', 'right', 'left']);
});

test('of two close areas side by side, neither name covers the other or its pin', () => {
  assert.deepEqual(placeSides([area(170, 100, 140), area(250, 104)], [], MAP), ['left', 'right']);
  assert.deepEqual(placeSides([area(70, 100, 120), area(150, 104)], [], MAP), ['above', 'right'], 'no room left of the first either');
});

test('a name without room gives way; the picked one is placed first and always shows', () => {
  const tight = { x: 0, y: 0, w: 130, h: 34 };                // one row high, room for one name
  assert.deepEqual(placeSides([area(20, 17, 70), area(118, 17, 70)], [], tight), ['right', null]);
  assert.deepEqual(placeSides([area(20, 17, 70), area(118, 17, 70, { first: true })], [], tight), [null, 'left']);
  assert.deepEqual(placeSides([area(65, 17, 300, { first: true })], [], tight), ['right'], 'also where it fits nowhere');
});

test('an area name keeps clear of a stop and stays on its side while that side is clear; an area not laid out is left alone', () => {
  assert.deepEqual(placeSides([area(100, 100)], [{ x: 130, y: 90, w: 60, h: 20 }], MAP), ['left']);
  assert.deepEqual(placeSides([area(150, 100, 80, { now: 'above' })], [], MAP), ['above']);
  assert.deepEqual(placeSides([area(150, 20, 80, { now: 'above' })], [], MAP), ['right'], 'not where the map ends');
  assert.deepEqual(placeSides([{ pin: null, w: 80, h: 18 }], [], MAP), [null]);
});

test('a stop at a pole is drawn at the map\'s edge, and leaves the map and the answer whole', () => {
  for (const lat of [90, 89.9, -90]) {
    const m = tripMap([{ lat: lat > 0 ? 78.22 : -54.8, lon: 15.63 }, { lat, lon: 0 }]), text = JSON.stringify(m);
    assert.doesNotMatch(text, /NaN|\[null,null\]|Infinity/); assert.ok(text.length < 1e6, `${text.length} characters`);
  }
});
