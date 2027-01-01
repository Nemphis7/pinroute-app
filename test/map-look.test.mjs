// The look of the real map and the line of days under it, without a browser: where the tilted camera stands so that all
// places are in view (ui/camera.js), the light of the parts of the day (ui/light.js), and the list of days as a line the
// bar on the map moves along (ui/scrub.js). The page they are for is in ui-trip-page.test.mjs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fitCam, project } from '../ui/camera.js';
import { LIGHTS, lightFor, lightOf, paintOf, NOT_NEEDED } from '../ui/light.js';
import { eyeLevel, pointAt, scrollFor } from '../ui/scrub.js';

const LISBON = [[-9.216, 38.6916], [-9.13, 38.712], [-9.1326, 38.719], [-9.1786, 38.7036]], ROUTE = [[-8.67, 37.1], [-9.14, 38.72], [-8.61, 41.15]], ANDES = [[-77.04, -12.05], [-43.2, -22.9], [-58.4, -34.6]];
const PHONE = { w: 390, h: 268, pad: { top: 50, bottom: 94, left: 28, right: 64 } }, DESK = { w: 820, h: 780, pad: { top: 120, bottom: 72, left: 56, right: 56 } };

test('the camera has every place in the room that is left, however far it leans', () => {
  for (const [name, points] of Object.entries({ LISBON, ROUTE, ANDES })) for (const box of [PHONE, DESK]) for (const [pitch, bearing] of [[0, 0], [24, 0], [54, -18], [58, 20]]) {
    const view = fitCam(points, { ...box, pitch, bearing, maxZoom: 15 }), at = points.map((q) => project(q, { ...view, pitch, bearing, w: box.w, h: box.h })), say = `${name} at ${box.w} px, leaning ${pitch}`;
    for (const [x, y] of at) {
      assert.ok(x >= box.pad.left - 2 && x <= box.w - box.pad.right + 2, `${say}: x ${Math.round(x)}`);
      assert.ok(y >= box.pad.top - 2 && y <= box.h - box.pad.bottom + 2, `${say}: y ${Math.round(y)}`);
    }
    // and as close as that allows: they reach across it one way
    const span = (i) => Math.max(...at.map((q) => q[i])) - Math.min(...at.map((q) => q[i]));
    assert.ok(view.zoom >= 14.99 || span(0) > (box.w - box.pad.left - box.pad.right) * 0.9 || span(1) > (box.h - box.pad.top - box.pad.bottom) * 0.9, `${say}: fills the room`);
  }
});

test('one place stands in the middle of that room, no closer than asked', () => {
  const view = fitCam([LISBON[0]], { ...PHONE, pitch: 58, bearing: 14, maxZoom: 15 }), [x, y] = project(LISBON[0], { ...view, pitch: 58, bearing: 14, w: 390, h: 268 });
  assert.equal(view.zoom, 15);
  assert.ok(Math.abs(x - (28 + 390 - 64) / 2) < 2 && Math.abs(y - (50 + 268 - 94) / 2) < 2, `${x}, ${y}`);
});

const lum = (hex) => { const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
const contrast = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((m, n) => n - m); return (x + 0.05) / (y + 0.05); };

test('every light has its own colours, and names that can be read on them', () => {
  for (const dark of [false, true]) for (const name of LIGHTS) {
    const c = lightFor(name, dark);
    assert.ok(contrast(c.name, c.land) >= 4.5, `${name}${dark ? ' at night' : ''}: place names ${contrast(c.name, c.land).toFixed(1)}`);
    assert.ok(contrast(c.line, c.land) >= 2, `${name}${dark ? ' at night' : ''}: the way ${contrast(c.line, c.land).toFixed(1)}`);
    assert.equal(lum(c.land) < 0.2, c.tone === 'dark', `${name}: the pins' names are told right`);
    if (dark) assert.equal(c.tone, 'dark', `${name}: nothing bright in the dark look`);
  }
  assert.deepEqual([lightOf('morning'), lightOf('afternoon'), lightOf('evening'), lightOf(undefined)], ['morning', 'noon', 'evening', 'noon'], 'a whole city is seen at noon');
});

test('the light is put on the layers of the style, and what a holiday does not need is left out', () => {
  const c = lightFor('evening');
  assert.deepEqual(paintOf({ id: 'background', type: 'background' }, c), [['background-color', c.land]]);
  assert.deepEqual(paintOf({ id: 'water', type: 'fill' }, c), [['fill-color', c.water]]);
  assert.deepEqual(paintOf({ id: 'highway_minor', type: 'line' }, c), [['line-color', c.lane]]);
  assert.deepEqual(paintOf({ id: 'label_city', type: 'symbol', 'source-layer': 'place', paint: { 'text-color': '#000' } }, c), [['text-color', c.name], ['text-halo-color', c.halo]]);
  assert.deepEqual(paintOf({ id: 'something_new', type: 'line' }, c), [], 'a layer it does not know keeps its own');
  assert.ok(NOT_NEEDED.test('highway-shield-us-interstate') && NOT_NEEDED.test('railway_transit') && !NOT_NEEDED.test('highway_major_inner') && !NOT_NEEDED.test('label_city'));
});

// A trip of ten days: some have more on them than others, day 3 and 8 have nothing the page would show
const DAYS = [[1, 160], [2, 560], [4, 900], [5, 1500], [6, 1730], [7, 2100], [9, 2600], [10, 2900]].map(([n, top]) => ({ n, top }));
const LIST = { max: 2700, tall: 420, days: DAYS, count: 10 };

test('the list is a line from the first day to the last, which only goes forward', () => {
  assert.equal(pointAt(0, LIST), 0);
  assert.equal(pointAt(LIST.max, LIST), 10, 'the end of the page is the end of the trip');
  let was = 0;
  for (let y = 0; y <= LIST.max; y += 5) { const p = pointAt(y, LIST); assert.ok(p >= was - 1e-9, `back at ${y}: ${was} to ${p}`); was = p; }
  // a day begins where its first line is at eye level
  for (const d of DAYS.slice(1, 5)) { const y = d.top - eyeLevel({ top: 0, bottom: LIST.tall, left: LIST.max }, 9999); assert.ok(Math.abs(pointAt(y, LIST) - (d.n - 1)) < 0.05, `day ${d.n}`); }
  assert.equal(pointAt(400, { ...LIST, days: [] }), 0);
});

test('the bar goes to any point of it, and the list says the same point back', () => {
  for (let p = 0.4; p <= 9.9; p += 0.35) { const y = scrollFor(p, LIST), back = pointAt(y, LIST); assert.ok(back >= p - 0.02 && back < p + 0.25, `${p.toFixed(2)} came back as ${back.toFixed(2)} at ${y}`); }
  assert.equal(scrollFor(0, LIST), 0);
  assert.equal(scrollFor(10, LIST), LIST.max);
  assert.equal(scrollFor(3, { ...LIST, max: 0 }), 0, 'a page too short to scroll stays');
});
