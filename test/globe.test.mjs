// The world on the card in the chat and on the start page: a place lands on its country, the picture shows every place clear
// of the words on it, pins never cover each other, and every country has a photo of its own.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { onWorld, hop, hops, worldBox, spread, farApart } from '../ui/globe.js';
import { worldMap } from '../src/world.mjs';
import { curatedPlaces } from '../src/geo.mjs';
import { DESTS, atBest } from '../src/discover.mjs';

const W = worldMap(DESTS), at = (d) => W.at[d.id];

test('a place found out later lands where the map was drawn for it', () => {
  for (const d of DESTS) {
    const p = onWorld(W, [d.lon, d.lat]);
    assert.ok(Math.hypot(p[0] - at(d)[0], p[1] - at(d)[1]) < 1, `${d.name}: ${p} and ${at(d)}`);
  }
  const [x, y] = onWorld(W, [0, 0]);
  assert.ok(Math.abs(x - W.w / 2) < 1 && y > 0 && y < W.h);
});

test('a flight goes from one place to the other and bends up, more the further it is', () => {
  const nums = (d) => d.match(/-?[\d.]+/g).map(Number), near = nums(hop([100, 200], [140, 200])), far = nums(hop([100, 200], [700, 220]));
  assert.deepEqual([near[0], near[1], near[4], near[5]], [100, 200, 140, 200]);
  assert.ok(near[3] < 200 && far[3] < near[3] && far[3] >= 210 - 90);
});

test('a flight that is shorter over the Pacific leaves the map on one side and comes back in on the other', () => {
  const map = worldMap(DESTS), la = [-118.4, 33.9], tokyo = [139.8, 35.6], paris = [2.5, 49], x = (p) => Math.round(onWorld(map, p)[0]);
  const ends = (d) => { const n = d.match(/-?[\d.]+/g).map(Number); return [Math.round(n[0]), Math.round(n.at(-2))]; };
  assert.deepEqual(hops(map, la, paris).map((w) => ends(w.d)), [[x(la), x(paris)]]);
  for (const [a, b] of [[la, tokyo], [tokyo, la]]) {
    const both = hops(map, a, b), ways = both.map((w) => ends(w.d)), west = a === la;
    assert.equal(ways.length, 2);
    assert.equal(ways[0][0], x(a)); assert.equal(ways[1][1], x(b));
    assert.deepEqual(both.map((w) => Math.round(w.here[0])), [x(a), x(b)], 'each fades from the place on the map');
    assert.ok(west ? ways[0][1] < 0 && ways[1][0] > map.w : ways[0][1] > map.w && ways[1][0] < 0, JSON.stringify(ways));
  }
});

test('the picture has every place in it, clear of the words below or beside them, in the shape it is shown in', () => {
  const some = [[[500, 200]], [[500, 200], [520, 210]], [[120, 150], [880, 330]], [[480, 90], [490, 400]], DESTS.map(at)];
  for (const points of some) for (const o of [{ w: 390, h: 300, foot: 110 }, { w: 760, h: 260, left: 330 }, { w: 1200, h: 420, foot: 90, left: 340 }, { w: 390, h: 300 }]) {
    const b = worldBox(points, o), k = b.w / o.w;
    assert.ok(Math.abs(b.w / b.h - o.w / o.h) < 1e-6, 'nothing is stretched or cut');
    for (const p of points) {
      const x = (p[0] - b.x) / k, y = (p[1] - b.y) / k;
      assert.ok(x > (o.left || 0) && x < o.w && y > 0 && y < o.h - (o.foot || 0), `${points.length} places, ${JSON.stringify(o)}: ${x},${y}`);
    }
  }
  const all = worldBox([], { w: 390, h: 300, foot: 110 }), one = worldBox([[500, 200]], { w: 390, h: 300, foot: 110 });
  assert.ok(all.w >= 700, 'no place yet: the lived-in world');
  assert.ok(one.w >= 330 && one.w < all.w, 'one place: its part of the world, never closer than that');
});

const boxes = (pins, put) => pins.flatMap((p, i) => (put[i] ? [{ x0: put[i].x - Math.max(p.r, p.lw / 2), x1: put[i].x + Math.max(p.r, p.lw / 2), y0: put[i].y - p.r, y1: put[i].y + p.r + p.lh }] : []));
const clear = (a, b) => a.x1 <= b.x0 + 0.01 || b.x1 <= a.x0 + 0.01 || a.y1 <= b.y0 + 0.01 || b.y1 <= a.y0 + 0.01;
test('pins move apart instead of covering each other, stay in the picture and off its words', () => {
  const pin = (x, y, lw = 60) => ({ x, y, r: 22, lw, lh: 18 }), size = { w: 390, h: 300 }, words = { x0: 16, y0: 200, x1: 300, y1: 300 };
  assert.deepEqual(spread([pin(80, 80), pin(250, 120)], size), [{ x: 80, y: 80 }, { x: 250, y: 120 }], 'with room each stands at its place');
  const close = [pin(200, 120), pin(206, 124), pin(214, 118), pin(385, 20), pin(120, 230, 110)], put = spread(close, { ...size, taken: [words] }), b = boxes(close, put);
  assert.equal(b.length, close.length, 'there is room for all of them');
  b.forEach((a, i) => {
    assert.ok(a.x0 >= 8 && a.x1 <= 382 && a.y0 >= 8 && a.y1 <= 292, `${i} is inside`);
    assert.ok(clear(a, words), `${i} is off the words`);
    for (const c of b.slice(i + 1)) assert.ok(clear(a, c), `${i} covers no other`);
  });
  const crowd = Array.from({ length: 14 }, (_, i) => pin(190 + i, 150, 90)), left = spread(crowd, { w: 300, h: 200 });
  assert.ok(left[0] && left.some((p) => !p), 'too many for the picture: the first stay');
  boxes(crowd, left).forEach((a, i, all) => { for (const c of all.slice(i + 1)) assert.ok(clear(a, c)); });
  assert.deepEqual(spread([pin(50, 50)], { w: 30, h: 20, taken: [{ x0: 0, y0: 0, x1: 30, y1: 20 }] }), [null], 'no room at all');
});

test('every country has one place whose photo stands for it, from Got a Plan\'s own list', () => {
  for (const d of DESTS) {
    const p = curatedPlaces(d.cc).find((q) => q.name === d.face);
    assert.ok(p?.photo, `${d.name}: ${d.face}`);
    assert.ok(existsSync(new URL(`../src/data/photos/${String(p.photo).split('/').at(-1)}`, import.meta.url)), `${d.name}: ${p.photo}`);
    assert.deepEqual(W.face[d.id], [p.name, p.lat, p.lon]);
  }
});

test('a first visit has countries to begin with in every month, all at their best and from different parts of the world', () => {
  for (let m = 0; m < 12; m++) {
    const all = atBest(m), on = farApart(all, at);
    assert.ok(all.length >= 12 && all.every((d) => d.months[m] === 'G'), `month ${m + 1}: ${all.length}`);
    assert.ok(on.length >= 5 && on.length <= 6, `month ${m + 1}: ${on.map((d) => d.name)}`);
    assert.ok(new Set(on.map((d) => d.region)).size >= 3, `month ${m + 1}: ${on.map((d) => d.region)}`);
  }
});
