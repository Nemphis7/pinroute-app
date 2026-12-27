// The way over land between two places, for a traveller with a car: whether there is one, and how much longer than the straight
// line it is (Riga to Tallinn round the bay, Hamburg to Stockholm over Denmark's bridges). Used for drives (byLand in
// trips.mjs), not to draw a road: the world is a grid of sea and countries, 0.1 degrees a cell, from the same borders the map
// draws (Natural Earth 1:50m), with the bridges people drive over put in by hand. The way keeps to the countries it is
// given, so it goes round a closed border (Riga to Bucharest by Poland, not by Belarus).
import { outlines } from './map.mjs';
import { km, countryCodes, countryName } from './geo.mjs';

const CELL = 0.1, W = 3600, H = 1800, KM = 111.2 * CELL;
// Bridges, tunnels and causeways between two coasts, as [lat, lon, lat, lon]
const BRIDGES = [
  [55.5, 9.6, 55.45, 10.2], [55.3, 10.7, 55.4, 11.3], [55.1, 11.8, 54.75, 11.9], [54.8, 11.9, 54.8, 11.3], [55.62, 12.4, 55.57, 13.1], // Denmark's islands, and on to Malmo
  [45.1, 14.6, 45.3, 14.55], [69.65, 18.9, 69.3, 19.4], [68.3, 14.6, 68.5, 16.6],                                                     // Krk, Tromso, the Lofoten
  [41, 28.8, 41, 29.3], [40.3, 26.5, 40.3, 26.8],                                                                                     // the Bosphorus and the Dardanelles
  [40.65, -73.8, 40.85, -74.1], [45.5, -74.1, 45.5, -73.3], [25.2, -80.5, 24.55, -81.8], [46.25, -63.6, 46.15, -63.9], [45.7, -61.3, 45.6, -61.6], // New York, Montreal, the Florida Keys, Prince Edward Island, Cape Breton
  [18.65, -91.8, 18.6, -92.2], [-27.6, -48.5, -27.6, -48.7],                                                                          // Ciudad del Carmen, Florianopolis
  [1.3, 103.8, 1.6, 103.7], [5.35, 100.3, 5.35, 100.5], [7.95, 98.35, 8.3, 98.35], [26.1, 50.55, 26.3, 50.1],                         // Singapore, Penang, Phuket, Bahrain
];
const BRIDGE = 255;
// Names the map has in another form
const ON_MAP = { 'Bosnia and Herzegovina': 'Bosnia and Herz.', 'Czech Republic': 'Czechia', 'North Macedonia': 'Macedonia', 'United States': 'United States of America', Eswatini: 'eSwatini',
  'Cape Verde': 'Cabo Verde', 'Dominican Republic': 'Dominican Rep.', 'Democratic Republic of the Congo': 'Dem. Rep. Congo', 'Republic of the Congo': 'Congo', 'Central African Republic': 'Central African Rep.',
  'South Sudan': 'S. Sudan', 'Equatorial Guinea': 'Eq. Guinea', 'Solomon Islands': 'Solomon Is.', 'Antigua and Barbuda': 'Antigua and Barb.', 'Saint Kitts and Nevis': 'St. Kitts and Nevis', Macau: 'Macao',
  'Cayman Islands': 'Cayman Is.', 'French Polynesia': 'Fr. Polynesia', 'Turks and Caicos Islands': 'Turks and Caicos Is.', 'Cook Islands': 'Cook Is.', 'British Virgin Islands': 'British Virgin Is.', 'U.S. Virgin Islands': 'U.S. Virgin Is.' };

// A country's number on the grid, 0 when the map has none by that name
export const numberOf = (name) => outlines().findIndex((x) => x.properties.name === (ON_MAP[name] || name)) + 1;
let GRID = null;
const row = (lat) => Math.min(H - 1, Math.max(0, Math.floor((lat + 90) / CELL)));
const col = (lon) => (Math.floor((lon + 180) / CELL) + W) % W;
// Each cell is the number of its country (its place in the list, from 1), BRIDGE, or 0 for the sea. A row is filled between
// the places where a country's outline crosses it
const grid = () => (GRID ||= (() => {
  const g = new Uint8Array(W * H);
  outlines().forEach(({ geometry }, n) => {
    for (const polygon of geometry.type === 'Polygon' ? [geometry.coordinates] : geometry.coordinates) {
      const cuts = new Map();
      for (const ring of polygon) {
        // Russia runs on past 180 degrees rather than start again at the other edge of the map
        let turn = 0;
        for (let i = 1; i < ring.length; i++) {
          const x1 = ring[i - 1][0] + turn, y1 = ring[i - 1][1], step = ring[i][0] - ring[i - 1][0];
          turn += step > 180 ? -360 : step < -180 ? 360 : 0;
          const x2 = ring[i][0] + turn, y2 = ring[i][1], lo = Math.min(y1, y2), hi = Math.max(y1, y2);
          for (let r = Math.max(0, Math.ceil((lo + 90) / CELL - 0.5)); r < H; r++) {
            const y = (r + 0.5) * CELL - 90;
            if (y >= hi) break;
            if (y < lo) continue;
            if (!cuts.has(r)) cuts.set(r, []);
            cuts.get(r).push(x1 + ((y - y1) / (y2 - y1)) * (x2 - x1));
          }
        }
      }
      for (const [r, xs] of cuts) {
        xs.sort((a, b) => a - b);
        for (let i = 0; i + 1 < xs.length; i += 2) for (let c = Math.ceil((xs[i] + 180) / CELL - 0.5); c < (xs[i + 1] + 180) / CELL - 0.5; c++) g[r * W + (((c % W) + W) % W)] = n + 1;
      }
    }
  });
  for (const [lat, lon, lat2, lon2] of BRIDGES) {
    const n = Math.ceil(Math.max(Math.abs(lat2 - lat), Math.abs(lon2 - lon)) / CELL) * 3;
    for (let i = 0; i <= n; i++) g[row(lat + ((lat2 - lat) * i) / n) * W + col(lon + ((lon2 - lon) * i) / n)] = BRIDGE;
  }
  return g;
})());
// The cell of a place, or the nearest one on land for a town on the coast; null out at sea
function cellOf(p) {
  const g = grid(), r0 = row(p.lat), c0 = col(p.lon);
  for (let k = 0; k <= 2; k++) for (let r = Math.max(0, r0 - k); r <= Math.min(H - 1, r0 + k); r++) for (let c = c0 - k; c <= c0 + k; c++) if (g[r * W + ((c + W) % W)]) return [r, (c + W) % W];
  return null;
}

// The country a place stands in, as the two-letter code the airport list uses: read from the cell it is on (the nearest
// land for a town on the coast). A cell is some 10 km wide and the outlines are drawn roughly, so right on a border the
// cell can be the neighbour's: with the countries the trip is known to be in (`among`), one of those in a cell next
// to it is the answer (Leticia is Colombia on a trip to Colombia). null out at sea, on a bridge, and where the map's
// country is none the airport list names.
let CODES = null;
export function countryAt(p, among = []) {
  if (!Number.isFinite(p?.lat) || !Number.isFinite(p?.lon)) return null;
  const cell = cellOf(p);
  if (!cell) return null;
  CODES ||= new Map(countryCodes().map((cc) => [numberOf(countryName(cc)), cc]).filter(([n]) => n));
  const g = grid(), at = (r, c) => (r < 0 || r >= H ? null : CODES.get(g[r * W + ((c + W) % W)]) || null), here = at(cell[0], cell[1]);
  if (among.length && !among.includes(here)) for (let r = cell[0] - 1; r <= cell[0] + 1; r++) for (let c = cell[1] - 1; c <= cell[1] + 1; c++) if (among.includes(at(r, c))) return at(r, c);
  return here;
}

// Longer than this, against the straight line or in all, and people take a ferry or fly
const ROUND = 1.6, MOST_KM = 1800;
const ways = new Map();
// How long the way over land is, in km (a little more than it would be on a map, less than on the road), or null when there
// is none, or only a long way round. It runs through the countries of the two places and those in `through` (names).
// Remembered per pair of places.
export function landWay(a, b, through = []) {
  const k = [a.lat, a.lon, b.lat, b.lon].map((v) => Math.round(v * 1e3) / 1e3).join(',') + through.join(',');
  if (ways.has(k)) return ways.get(k);
  const d = km(a, b), way = d == null ? null : search(cellOf(a), cellOf(b), b, Math.min(d * ROUND, MOST_KM), through);
  if (ways.size >= 500) ways.delete(ways.keys().next().value);
  ways.set(k, way);
  return way;
}
// Dijkstra over the land cells, nearest first in steps of 4 km, leaving out any cell too far off to arrive within `most`
function search(from, to, goal, most, through) {
  if (!from || !to) return null;
  const g = grid(), open = new Uint8Array(256);
  for (const n of [BRIDGE, g[from[0] * W + from[1]], g[to[0] * W + to[1]], ...through.map(numberOf)]) if (n) open[n] = 1;
  const start = from[0] * W + from[1], end = to[0] * W + to[1], far = new Map([[start, 0]]), queue = [[start]], STEP = 4;
  for (let i = 0; i < queue.length; i++) for (const u of queue[i] || []) {
    const d = far.get(u), r = Math.floor(u / W), c = u % W;
    if (d < i * STEP) continue;
    if (u === end) return Math.round(d);
    const across = Math.cos((((r + 0.5) * CELL - 90) * Math.PI) / 180);
    for (let dr = -1; dr <= 1; dr++) for (let dc = -1; dc <= 1; dc++) {
      const v = (r + dr) * W + ((c + dc + W) % W), next = d + Math.hypot(dr, dc * across) * KM;
      if (r + dr < 0 || r + dr >= H || !open[g[v]] || next >= (far.get(v) ?? Infinity)) continue;
      if (next + km({ lat: (r + dr + 0.5) * CELL - 90, lon: ((c + dc + W) % W + 0.5) * CELL - 180 }, goal) > most + 20) continue;
      far.set(v, next);
      (queue[Math.floor(next / STEP)] ||= []).push(v);
    }
  }
  return null;
}
