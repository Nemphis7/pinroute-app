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
  [55.5, 9.6, 55.45, 10.2], [55.3, 10.7, 55.4, 11.3], [55.1, 11.8, 54.75, 11.9], [54.8, 11.9, 54.8, 11.3], [55.62, 12.4, 55.57, 13.1], [54.91, 9.75, 54.9, 9.85], // Denmark's islands, and on to Malmo
  [55.05, 12.1, 54.97, 12.4], [56.66, 16.3, 56.68, 16.55], [63.2, 21.5, 63.3, 21.2], [55.7, 21.2, 55.6, 21.1], [54.8, 18.3, 54.6, 18.8], // Mon, Oland, the Kvarken islands, the Curonian Spit (a car ferry all day), Hel
  [45.1, 14.6, 45.3, 14.55], [43, 17.45, 42.85, 17.7], [42.85, 17.7, 42.65, 18.1], [35, 33.65, 35, 33.95], [53.95, -9.8, 53.95, -10.05], // Krk, Peljesac and on to Dubrovnik, Ayia Napa, Achill
  [38.83, 20.7, 38.85, 20.9], [38.25, 21.76, 38.42, 21.76], [9.05, 79.85, 8.95, 80.05],                                               // Lefkada, Rio to Antirrio, Mannar
  [69.65, 18.9, 69.3, 19.4], [68.3, 14.6, 68.5, 16.6], [68.15, 13.6, 68.3, 14.6], [67.9, 13.05, 68.15, 13.6], [69.25, 17.8, 69.25, 18.2], [70.85, 25.8, 71.1, 25.75], // Tromso, the Lofoten down to Reine, Senja, the North Cape
  [41, 28.8, 41, 29.3], [40.3, 26.5, 40.3, 26.8], [40.8, 29.5, 40.65, 29.55],                                                         // the Bosphorus, the Dardanelles, the Gulf of Izmit
  [34.65, 135.02, 34.55, 134.98], [34.25, 134.72, 34.2, 134.6], [34.47, 133.81, 34.33, 133.83], [34.4, 133.2, 34.07, 133], [33.97, 130.93, 33.93, 130.97],           // Honshu to Awaji, Shikoku (three ways) and Kyushu
  [40.65, -73.8, 40.85, -74.1], [45.5, -74.1, 45.5, -73.3], [25.2, -80.5, 24.55, -81.8], [46.25, -63.6, 46.15, -63.9], [45.7, -61.3, 45.6, -61.6], // New York, Montreal, the Florida Keys, Prince Edward Island, Cape Breton
  [44.55, -68.4, 44.35, -68.25], [42.07, -70.2, 41.95, -70.05], [41.95, -70.05, 41.7, -70.1], [64.86, 11.15, 64.86, 11.6],                       // Bar Harbor, Cape Cod out to Provincetown, Vikna in Norway
  [37.47, 126.45, 37.42, 126.65], [32.45, 130.15, 32.55, 130.45], [32.55, 130.45, 32.62, 130.65], [24.53, 118.12, 24.65, 118],               // Seoul's airport at Incheon, Amakusa, Xiamen
  [29.94, 122.35, 30.02, 122.1], [30.02, 122.1, 30.05, 121.85], [30.05, 121.85, 29.95, 121.7], [22.31, 113.93, 22.35, 114.1], [22.35, 114.1, 22.45, 114.1], // Zhoushan, Hong Kong's airport on Lantau
  [18.65, -91.8, 18.6, -92.2], [22.2, -78.5, 22.55, -78.4], [22.45, -79.45, 22.7, -79], [-27.6, -48.5, -27.6, -48.7],                  // Ciudad del Carmen, Cayo Coco, Cayo Santa Maria, Florianopolis
  [-41.78, -73.5, -41.85, -73.5], [58.58, 23.55, 58.56, 23.3], [58.55, 23.2, 58.5, 23], [-8.12, 114.35, -8.2, 114.5],                            // Chiloe, Saaremaa by Muhu, and Java to Bali (car ferries all day)
  [1.3, 103.8, 1.6, 103.7], [5.35, 100.3, 5.35, 100.5], [7.95, 98.35, 8.3, 98.35], [26.1, 50.55, 26.3, 50.1], [35.05, 128.35, 34.8, 128.45], // Singapore, Penang, Phuket, Bahrain, Tongyeong
];
// Mountains and canyons without a road over them, that people drive a long way round: the Southern Alps from Arthur's Pass to
// Haast Pass, and on to Milford Sound; the highlands of Iceland, open to few cars and only in summer; the Grand Canyon from
// Hoover Dam to Marble Canyon; the Alps behind Nice, which the motorway goes round by Aix; the Pantanal south of Porto Jofre, where the
// Transpantaneira ends; and the sea between Cayo Guillermo and Cayo Santa Maria, each on a causeway of its own; and South Ossetia, whose border is shut;
// and Volcan Baru in Panama, between Boquete and Cerro Punta
const WALLS = [
  [-43.05, 171.5, -43.35, 170.75], [-43.35, 170.75, -43.6, 170.15], [-43.6, 170.15, -44.03, 169.45], [-44.2, 169.15, -44.4, 168.75], [-44.4, 168.75, -44.05, 168.45], [-44.4, 168.75, -44.7, 168.2], [-44.7, 168.2, -45.35, 168.15],
  [64.55, -20.6, 64.8, -18.8], [64.8, -18.8, 64.7, -17.9], [64.7, -17.9, 64.45, -17], [64.45, -17, 64.5, -15.5],
  [36.15, -114.55, 36.15, -111.95], [36.15, -111.95, 36.75, -111.85],
  [44.1, 7.75, 44.25, 7.1], [44.25, 7.1, 44.3, 6.5], [44.3, 6.5, 43.8, 5.85],
  [-17.45, -58.4, -17.45, -55], [22.45, -78.85, 22.75, -78.85],
  [42.75, 44.35, 42.15, 44.35], [42.15, 44.35, 42.15, 43.55], [42.15, 43.55, 42.75, 43.55], [8.65, -82.5, 9.1, -82.5],
];
const BRIDGE = 255;
// Names the map has in another form
const ON_MAP = { 'Bosnia and Herzegovina': 'Bosnia and Herz.', 'Czech Republic': 'Czechia', 'North Macedonia': 'Macedonia', 'United States': 'United States of America', Eswatini: 'eSwatini',
  'Cape Verde': 'Cabo Verde', 'Dominican Republic': 'Dominican Rep.', 'Democratic Republic of the Congo': 'Dem. Rep. Congo', 'Republic of the Congo': 'Congo', 'Central African Republic': 'Central African Rep.',
  'South Sudan': 'S. Sudan', 'Equatorial Guinea': 'Eq. Guinea', 'Solomon Islands': 'Solomon Is.', 'Antigua and Barbuda': 'Antigua and Barb.', 'Saint Kitts and Nevis': 'St. Kitts and Nevis', Macau: 'Macao',
  'Cayman Islands': 'Cayman Is.', 'French Polynesia': 'Fr. Polynesia', 'Turks and Caicos Islands': 'Turks and Caicos Is.', 'Cook Islands': 'Cook Is.', 'British Virgin Islands': 'British Virgin Is.', 'U.S. Virgin Islands': 'U.S. Virgin Is.',
  'Western Sahara (disputed territory)': 'W. Sahara', 'Falkland Islands': 'Falkland Is.', 'Faroe Islands': 'Faeroe Is.', 'Marshall Islands': 'Marshall Is.', 'Northern Mariana Islands': 'N. Mariana Is.',
  'Saint Pierre and Miquelon': 'St. Pierre and Miquelon', 'Saint Helena, Ascension and Tristan da Cunha': 'Saint Helena', 'Saint Vincent and the Grenadines': 'St. Vin. and Gren.', 'Wallis and Futuna': 'Wallis and Futuna Is.',
  'Saint Martin': 'St-Martin', 'Saint Barthélemy': 'St-Barthélemy' };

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
  const line = ([lat, lon, lat2, lon2], put) => {
    const n = Math.ceil(Math.max(Math.abs(lat2 - lat), Math.abs(lon2 - lon)) / CELL) * 3;
    for (let i = 0; i <= n; i++) put(row(lat + ((lat2 - lat) * i) / n) * W + col(lon + ((lon2 - lon) * i) / n));
  };
  // a wall is two cells wide, so that no step across a corner gets through it
  for (const w of WALLS) line(w, (i) => { g[i] = g[i + 1] = 0; });
  for (const b of BRIDGES) line(b, (i) => { g[i] = BRIDGE; });
  return g;
})());
// The cell of a place, or the nearest one for a town on the coast (Puntarenas, on its spit, is on the side it is joined to,
// not across the gulf), among those that `fits` takes; null out at sea
const LAND = (n) => n && n !== BRIDGE;
function cellOf(p, fits) {
  const g = grid(), r0 = row(p.lat), c0 = col(p.lon), across = Math.cos((p.lat * Math.PI) / 180);
  for (let k = 0; k <= 2; k++) {
    let best = null, far = Infinity;
    for (let r = Math.max(0, r0 - k); r <= Math.min(H - 1, r0 + k); r++) for (let c = c0 - k; c <= c0 + k; c++) {
      const d = fits(g[r * W + ((c + W) % W)]) ? Math.hypot((r + 0.5) * CELL - 90 - p.lat, ((c + 0.5) * CELL - 180 - p.lon) * across) : Infinity;
      if (d < far) { best = [r, (c + W) % W]; far = d; }
    }
    if (best) return best;
  }
  return null;
}

// Lands on the map that the airport list files under a neighbour, whose airports are the ones people use for them
const FLOWN_FROM = { Palestine: 'IL', 'N. Cyprus': 'CY', Monaco: 'FR', 'San Marino': 'IT', Vatican: 'IT', Liechtenstein: 'CH', 'Åland': 'FI' };
// Whether a point lies inside a country's outline: a line east from it crosses the rings of one of its polygons an odd
// number of times
function within(geometry, lat, lon) {
  for (const polygon of geometry.type === 'Polygon' ? [geometry.coordinates] : geometry.coordinates) {
    let odd = false;
    for (const ring of polygon) for (let i = 1; i < ring.length; i++) {
      const [x1, y1] = ring[i - 1], [x2, y2] = ring[i];
      if ((y1 > lat) !== (y2 > lat) && Math.abs(x2 - x1) < 180 && lon < x1 + ((lat - y1) / (y2 - y1)) * (x2 - x1)) odd = !odd;
    }
    if (odd) return true;
  }
  return false;
}
// The number of the country a place stands in. Away from a border the cell it is on says so (the nearest land for a town on
// the coast); where cells of more than one country lie around it, the outlines themselves are asked, since a cell is some
// 10 km wide: Livingstone is in Zambia and Victoria Falls, across the river, in Zimbabwe. 0 out at sea
function landAt(p) {
  const cell = cellOf(p, LAND);
  if (!cell) return 0;
  const g = grid(), around = new Set();
  for (let r = Math.max(0, cell[0] - 2); r <= Math.min(H - 1, cell[0] + 2); r++) for (let c = cell[1] - 2; c <= cell[1] + 2; c++) { const n = g[r * W + ((c + W) % W)]; if (LAND(n)) around.add(n); }
  return (around.size > 1 && [...around].find((x) => within(outlines()[x - 1].geometry, p.lat, p.lon))) || g[cell[0] * W + cell[1]];
}
// That country as the two-letter code the airport list uses. null out at sea, and where the map's country is none the list names
let CODES = null;
const codeOf = (n) => (CODES ||= new Map([...countryCodes().map((cc) => [numberOf(countryName(cc)), cc]), ...Object.entries(FLOWN_FROM).map(([name, cc]) => [numberOf(name), cc])].filter(([x]) => x))).get(n) || null;
export const countryAt = (p) => (Number.isFinite(p?.lat) && Number.isFinite(p?.lon) ? codeOf(landAt(p)) : null);

// Longer than this, against the straight line or in all, and people take a ferry or fly
const ROUND = 1.6, MOST_KM = 1800;
const ways = new Map();
// How long the way over land is, in km (a little more than it would be on a map, less than on the road), or null when there
// is none, or only a long way round. It runs through the countries of the two places and those in `through` (names).
// Remembered per pair of places. `round`: how many times the straight line it may be, for a drive that is made in any case
// (driveMinutes asks how long it is from Bodrum round the gulf to Datca)
export function landWay(a, b, through = [], round = ROUND) {
  const k = [a.lat, a.lon, b.lat, b.lon].map((v) => Math.round(v * 1e3) / 1e3).join(',') + through.join(',') + round;
  if (ways.has(k)) return ways.get(k);
  const d = km(a, b), way = d == null ? null : search(a, b, Math.min(d * round, MOST_KM), through);
  if (ways.size >= 500) ways.delete(ways.keys().next().value);
  ways.set(k, way);
  return way;
}
// Dijkstra over the land cells, nearest first in steps of 4 km, leaving out any cell too far off to arrive within `most`. It
// starts and ends on a cell of the place's own country, or a bridge: Khor Virap, on the river, is not in Turkey
function search(a, goal, most, through) {
  const g = grid(), open = new Uint8Array(256), ends = [landAt(a), landAt(goal)];
  const [from, to] = [a, goal].map((p, i) => cellOf(p, (n) => n && (n === ends[i] || n === BRIDGE)));
  if (!from || !to) return null;
  for (const n of [BRIDGE, ...ends, ...[...ends.map((n) => countryName(codeOf(n))), ...through].map(numberOf)]) if (n) open[n] = 1;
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
