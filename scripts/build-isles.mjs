// Draws src/data/isles.json, the small islands without a bridge (src/isles.mjs), from the list in scripts/isles.txt and Natural
// Earth's 1:10m coast (public domain): [country, name, south, west, north, east, …], one box or more for each island.
//
// Around each island a fine grid is laid. A cell belongs to it when it is on it or within REACH km of its shore, and no other land is
// nearer: a harbour drawn into the water still counts, a port across the strait doesn't. The boxes cover those cells and no
// shore of other land; where that takes too many, a few cells of an inner channel may be in.
// The two downloads are kept in .cache/isles/. Run: node scripts/build-isles.mjs, then npm test.
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const root = join(dirname(fileURLToPath(import.meta.url)), '..'), cacheDir = join(root, '.cache/isles');
const SOURCE = 'https://raw.githubusercontent.com/nvkelso/natural-earth-vector/master/geojson/';
mkdirSync(cacheDir, { recursive: true });
async function rings(name) {
  const f = join(cacheDir, name);
  if (!existsSync(f)) {
    const res = await fetch(SOURCE + name);
    if (!res.ok) throw new Error(`${SOURCE}${name} answered ${res.status}`);
    writeFileSync(f, Buffer.from(await res.arrayBuffer()));
  }
  return JSON.parse(readFileSync(f, 'utf8')).features.flatMap(({ geometry: g }) => (g.type === 'Polygon' ? [g.coordinates] : g.coordinates).map(([ring]) => ring));
}

const KM = 111.2, REACH = 1.6, STEP = 0.004, BIG_KM2 = 12, CUTS = 5;
const east = (lat) => KM * Math.cos((lat * Math.PI) / 180);
const lands = [...await rings('ne_10m_land.geojson'), ...await rings('ne_10m_minor_islands.geojson')].map((ring) => {
  const p = { lines: ring.map((q, i) => [...ring[(i || ring.length) - 1], ...q]), s: 90, w: 180, n: -90, e: -180 };
  let twice = 0;
  ring.forEach(([x, y], i) => {
    p.w = Math.min(p.w, x); p.e = Math.max(p.e, x); p.s = Math.min(p.s, y); p.n = Math.max(p.n, y);
    const [x2, y2] = ring[(i + 1) % ring.length]; twice += x * y2 - x2 * y;
  });
  return { ...p, km2: (Math.abs(twice) / 2) * KM * east((p.s + p.n) / 2) };
});
// How far a point is from the nearest of some lines, in km, and whether it lies inside a ring
const off = (lines, lat, lon) => {
  const c = east(lat);
  let best = Infinity;
  for (const [x1, y1, x2, y2] of lines) {
    const x = (x1 - lon) * c, y = (y1 - lat) * KM, dx = (x2 - x1) * c, dy = (y2 - y1) * KM, t = Math.max(0, Math.min(1, -(x * dx + y * dy) / (dx * dx + dy * dy || 1)));
    best = Math.min(best, (x + t * dx) ** 2 + (y + t * dy) ** 2);
  }
  return Math.sqrt(best);
};
const crossings = (lines, lat) => lines.filter(([, y1, , y2]) => (y1 > lat) !== (y2 > lat)).map(([x1, y1, x2, y2]) => ((x2 - x1) * (lat - y1)) / (y2 - y1) + x1);
const isIn = (xs, lon) => xs.filter((x) => x > lon).length % 2 === 1;
const inside = (p, lat, lon) => isIn(crossings(p.lines, lat), lon);

// The land a point of the list is on, or the nearest within a few km
function landAt(lat, lon) {
  let best = null;
  for (const p of lands) {
    if (lat < p.s - 0.03 || lat > p.n + 0.03 || lon < p.w - 0.04 || lon > p.e + 0.04) continue;
    const d = inside(p, lat, lon) ? 0 : off(p.lines, lat, lon);
    if (!best || d < best.d || (d === best.d && p.km2 < best.p.km2)) best = { d, p };
  }
  return best && best.d < 2.5 ? best.p : null;
}
// The same island drawn twice, among the land and among the minor islands
const twin = (a, b) => ['s', 'w', 'n', 'e'].every((k) => Math.abs(a[k] - b[k]) < 0.03) && b.km2 < a.km2 * 1.6 && b.km2 > a.km2 * 0.6;

function boxesOf(mine, listed) {
  const s = Math.min(...mine.map((p) => p.s)) - 0.015, n = Math.max(...mine.map((p) => p.n)) + 0.015, w = Math.min(...mine.map((p) => p.w)) - 0.018, e = Math.max(...mine.map((p) => p.e)) + 0.018;
  const others = lands.filter((p) => !mine.includes(p) && p.s < n + 0.05 && p.n > s - 0.05 && p.w < e + 0.05 && p.e > w - 0.05 && (p.km2 > BIG_KM2 || listed.has(p)) && !mine.some((m) => twin(m, p)));
  const shore = (list) => list.flatMap((p) => p.lines).filter(([x1, y1, x2, y2]) => Math.max(y1, y2) > s - 0.04 && Math.min(y1, y2) < n + 0.04 && Math.max(x1, x2) > w - 0.05 && Math.min(x1, x2) < e + 0.05);
  const its = shore(mine), theirs = shore(others);
  if (!theirs.some(([x, y]) => y > s && y < n && x > w && x < e) && !others.some((p) => [[s, w], [s, e], [n, w], [n, e]].some(([y, x]) => inside(p, y, x)))) return [[s, w, n, e]];
  const step = Math.max(STEP, Math.max(n - s, e - w) / 160), rows = Math.ceil((n - s) / step), cols = Math.ceil((e - w) / step);
  // What can cross one of the rows
  const [ourRows, theirRows] = [mine, others].map((l) => l.map((p) => p.lines.filter(([, y1, , y2]) => Math.max(y1, y2) > s && Math.min(y1, y2) < n + step)));
  // 1 a cell of the island, 2 one of other land or its shore; summed up from the corner, to count any rectangle at once
  const sum = [null, new Int32Array((rows + 1) * (cols + 1)), new Int32Array((rows + 1) * (cols + 1))], W = cols + 1;
  for (let r = 0; r < rows; r++) {
    const lat = s + (r + 0.5) * step, on = ourRows.map((l) => crossings(l, lat)), by = theirRows.map((l) => crossings(l, lat));
    // Only the shores within reach of this row can be near one of its cells
    const [ours, away] = [its, theirs].map((l) => l.filter(([, y1, , y2]) => Math.max(y1, y2) > lat - REACH / KM && Math.min(y1, y2) < lat + REACH / KM));
    for (let c = 0; c < cols; c++) {
      const lon = w + (c + 0.5) * step, home = on.some((xs) => isIn(xs, lon)), theirs = !home && by.some((xs) => isIn(xs, lon));
      const near = home ? 0 : theirs ? Infinity : off(ours, lat, lon), far = theirs ? 0 : home ? Infinity : off(away, lat, lon), cell = near <= REACH && near < far ? 1 : far <= 0.6 ? 2 : 0;
      for (const k of [1, 2]) sum[k][(r + 1) * W + c + 1] = (cell === k ? 1 : 0) + sum[k][r * W + c + 1] + sum[k][(r + 1) * W + c] - sum[k][r * W + c];
    }
  }
  const count = (k, [a, b, c, d]) => sum[k][b * W + d] - sum[k][a * W + d] - sum[k][b * W + c] + sum[k][a * W + c];
  const trim = ([a, b, c, d]) => {
    if (!count(1, [a, b, c, d])) return null;
    while (!count(1, [a, a + 1, c, d])) a++;
    while (!count(1, [b - 1, b, c, d])) b--;
    while (!count(1, [a, b, c, c + 1])) c++;
    while (!count(1, [a, b, d - 1, d])) d--;
    return [a, b, c, d];
  };
  // Cut in two where the least of other land is left in the halves, up to CUTS times
  const cover = (box, cuts) => {
    const t = trim(box);
    if (!t) return [];
    const bad = count(2, t);
    if (!bad) return [t];
    if (!cuts) return bad > count(1, t) ? [] : [t];
    const [a, b, c, d] = t, cost = (x) => { const y = trim(x), k = y ? count(2, y) : 0; return k ? k * 3 + (y[1] - y[0]) * (y[3] - y[2]) : 0; };
    const halves = [...Array.from({ length: b - a - 1 }, (_, i) => [[a, a + 1 + i, c, d], [a + 1 + i, b, c, d]]), ...Array.from({ length: d - c - 1 }, (_, i) => [[a, b, c, c + 1 + i], [a, b, c + 1 + i, d]])];
    if (!halves.length) return [];
    const best = halves.map((h) => ({ h, v: cost(h[0]) + cost(h[1]) })).reduce((x, y) => (y.v < x.v ? y : x));
    return best.h.flatMap((h) => cover(h, cuts - 1));
  };
  return cover([0, rows, 0, cols], CUTS).filter((t) => count(1, t) * step * step > 3e-5).map(([a, b, c, d]) => [s + a * step, w + c * step, s + b * step, w + d * step]);
}

const isles = new Map(), lost = [];
for (const line of readFileSync(join(root, 'scripts/isles.txt'), 'utf8').split('\n').filter((l) => l && l[0] !== '#')) {
  const [cc, name, at, joined] = line.split('|');
  const key = `${cc}|${joined || name}`, isle = isles.get(key) || { cc, name: joined || name, lands: [], boxes: [] };
  isles.set(key, isle);
  if (at[0] === '=') { isle.boxes.push(...at.slice(1).split(' ').map((b) => b.split(',').map(Number))); continue; }
  const land = landAt(...at.split(',').map(Number));
  if (!land || land.km2 > 2e4) lost.push(line); else isle.lands.push(land);
}
const listed = new Set([...isles.values()].flatMap((x) => x.lands));
const out = [...isles.values()].filter((x) => x.lands.length || x.boxes.length).map((x) => [x.cc, x.name, ...[...(x.lands.length ? boxesOf(x.lands, listed) : []), ...x.boxes].flat().map((v) => +v.toFixed(4))]).sort((a, b) => (a[0] + a[1] < b[0] + b[1] ? -1 : 1));
writeFileSync(join(root, 'src/data/isles.json'), `[\n${out.map((x) => JSON.stringify(x)).join(',\n')}\n]\n`);
console.log(`${out.length} islands, ${out.reduce((t, x) => t + (x.length - 2) / 4, 0)} boxes${lost.length ? `; not on the map: ${lost.join('; ')}` : ''}`);
