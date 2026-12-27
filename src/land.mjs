// The country a stop stands in, and whether water lies between it and its airport. The nearest airport is often across a
// border (Annecy by Geneva, Kotor by Dubrovnik, Basel by an airport on French ground), so a stop with a position takes the
// country whose outline on the map it lies in.
import { airport, countryOf, countryName, countryCodes, km } from './geo.mjs';
import { outlines } from './map.mjs';
import { numberOf } from './landway.mjs';
import { sameIsland, islandAndMainland, overlandMode } from './hop.mjs';

// The outlines are drawn a little off: with its airport's country this close, a place may be on either side of the border
const EDGE_KM = 2;
// Countries with no airport of their own, so not among those the airport list names
const SMALL = ['Andorra', 'Liechtenstein'];
// Ceuta and Melilla, which the map leaves out of Morocco's coast: [country, lat, lon, km across]
const LEFT_OUT = [['Spain', 35.889, -5.33, 4], ['Spain', 35.292, -2.938, 2.5]];

const polygons = ({ geometry }) => (geometry.type === 'Polygon' ? [geometry.coordinates] : geometry.coordinates);
let LANDS = null;                                 // each outline with its country's name and its box
const lands = () => (LANDS ||= (() => {
  const names = new Map([...countryCodes().map(countryName), ...SMALL].map((n) => [numberOf(n), n]));
  return outlines().map((o, i) => {
    const box = [90, -90, 180, -180];
    for (const [ring] of polygons(o)) for (const [x, y] of ring) { box[0] = Math.min(box[0], y); box[1] = Math.max(box[1], y); box[2] = Math.min(box[2], x); box[3] = Math.max(box[3], x); }
    return { o, box, name: names.get(i + 1) || null };
  });
})());

// Whether a point lies inside a polygon: a line east from it crosses its rings an odd number of times
function inside(polygon, lat, lon) {
  let odd = false;
  for (const ring of polygon) {
    let turn = 0;                                 // Russia's outline runs on past 180 degrees rather than start again at the other edge
    for (let i = 1; i < ring.length; i++) {
      const [a, y1] = ring[i - 1], [b, y2] = ring[i], x1 = a + turn;
      turn += b - a > 180 ? -360 : b - a < -180 ? 360 : 0;
      if ((y1 > lat) !== (y2 > lat) && lon < x1 + ((lat - y1) / (y2 - y1)) * (b + turn - x1)) odd = !odd;
    }
  }
  return odd;
}
const within = (o, lat, lon) => polygons(o).some((polygon) => inside(polygon, lat, lon));
const outlineAt = ({ lat, lon }) => lands().find(({ o, box }) => lat >= box[0] && lat <= box[1] && lon >= box[2] && lon <= box[3] && (within(o, lat, lon) || (lon < -160 && within(o, lat, lon + 360)))) || null;

// How far a point is from the edge of a polygon, in km
function kmTo(polygon, p) {
  const east = 111.2 * Math.cos((p.lat * Math.PI) / 180);
  let best = Infinity;
  for (const ring of polygon) for (let i = 1; i < ring.length; i++) {
    const x = (ring[i - 1][0] - p.lon) * east, y = (ring[i - 1][1] - p.lat) * 111.2, dx = (ring[i][0] - p.lon) * east - x, dy = (ring[i][1] - p.lat) * 111.2 - y;
    const t = Math.max(0, Math.min(1, -(x * dx + y * dy) / (dx * dx + dy * dy || 1)));
    best = Math.min(best, Math.hypot(x + t * dx, y + t * dy));
  }
  return best;
}
// and from a country's outline
const kmOff = (name, p) => Math.min(Infinity, ...polygons((lands().find((l) => l.name === name) || { o: { geometry: { type: 'MultiPolygon', coordinates: [] } } }).o).map((x) => kmTo(x, p)));

// The piece of land a point stands on, the mainland or one island of its own, for telling an island from the coast beside
// it: the one drawn around it, else the nearest no more than `reach` km off. Null for an island too small for the map
export function pieceOf(p, reach = 0) {
  let best = null, off = reach;
  for (const { o, box } of lands()) {
    const y = reach / 111.2, x = y / Math.max(0.1, Math.cos((p.lat * Math.PI) / 180));
    if (p.lat < box[0] - y || p.lat > box[1] + y || p.lon < box[2] - x || p.lon > box[3] + x) continue;
    for (const polygon of polygons(o)) {
      if (inside(polygon, p.lat, p.lon)) return polygon;
      const d = reach ? kmTo(polygon, p) : Infinity;
      if (d <= off) { off = d; best = polygon; }
    }
  }
  return best;
}

const plain = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toLowerCase();
const seen = new Map();
// Its name, as the airport list writes it; null where the stop is right at a border and nobody can tell from here, so no
// search names the wrong country. An island the map doesn't draw, or a stop without a position, has its airport's country.
export function landOf(s) {
  if (!s) return null;
  if (s.placeId) return 'Thailand';
  const a = s.iata ? airport(s.iata) : null, own = a?.country || null;
  if (!Number.isFinite(s.lat) || !Number.isFinite(s.lon)) return own || s.region || null;
  const key = `${s.lat},${s.lon},${s.iata},${s.place}`;
  if (seen.has(key)) return seen.get(key);
  const here = LEFT_OUT.find(([, lat, lon, wide]) => km(s, { lat, lon }) <= wide)?.[0] || outlineAt(s)?.name || null;
  let land = here || own;
  if (here && own && here !== own) {
    // Where the map draws the airport itself into another country, the list knows better: all over the land they name
    // differently (French Guiana is not France), or for the town of an airport beside a border (Savannakhet, Leticia)
    const drawn = outlineAt(a);
    if (drawn && drawn.name !== own && (km(s, a) < 15 || kmOff(own, a) > 20)) land = own;
    else if (kmOff(own, s) < EDGE_KM) land = plain(a.city) === plain(s.place) ? own : null;
  }
  if (seen.size >= 2000) seen.delete(seen.keys().next().value);
  seen.set(key, land);
  return land;
}
// The same for roads, tickets and data plans, which need a country to go by: right at a border it is the airport's
export const nationOf = (s) => landOf(s) || (s?.iata && airport(s.iata)?.country) || s?.region || null;
let CODES = null;
export const landCode = (s) => (CODES ||= new Map(countryCodes().map((cc) => [countryName(cc), cc]))).get(nationOf(s)) || countryOf(s?.iata);

// Islands with a road to the mainland, which nobody takes a boat to: Lefkada, Skye, Phuket, Guadeloupe's two halves, Penang,
// Krk, Pag, Florianopolis, Re, Oleron, Noirmoutier, Rugen, Usedom, Fehmarn, Oland, the Lofoten, Key West, Sylt with its
// train, and Venice itself. [lat, lon, km across]
const BRIDGED = [[38.72, 20.65, 22], [57.3, -6.2, 45], [7.95, 98.34, 25], [16.2, -61.6, 30], [5.36, 100.25, 15], [45.05, 14.6, 16], [44.45, 15.05, 20], [-27.6, -48.48, 28],
  [46.2, -1.42, 15], [45.93, -1.28, 14], [47, -2.25, 10], [54.42, 13.4, 22], [53.95, 14.05, 22], [54.46, 11.14, 10], [56.8, 16.7, 60], [68.2, 14, 90], [24.6, -81.6, 40], [54.9, 8.34, 18], [45.4375, 12.335, 3.5]];
// Islands in a lake, which the map draws as land: Ometepe, the Isla del Sol, Taquile and Amantani, Samosir, Mackinac
const IN_A_LAKE = [[11.5, -85.6, 20], [-16.02, -69.16, 8], [-15.72, -69.69, 10], [2.62, 98.8, 22], [45.865, -84.62, 4]];
const among = (list, p) => list.some(([lat, lon, wide]) => km(p, { lat, lon }) <= wide);
// Whether the way on from an airport to a stop is a boat: known seas and big islands by hop.mjs; a stop said to be an island
// where the map draws the two on different pieces of land (Hvar and Split), or the stop on none (Capri). An island with its
// own airport is on one piece with it, also when it is said to be one "reached by boat" (Mauritius)
const crossed = new Map();
export function overWater(stop, ap) {
  if (![stop?.lat, stop?.lon, ap?.lat, ap?.lon].every(Number.isFinite) || sameIsland(stop, ap)) return false;
  if (islandAndMainland(stop, ap) || overlandMode({ ...stop, island: false }, ap, km(stop, ap)) === 'ferry') return true;
  if (!stop.island) return false;
  const key = `${stop.lat},${stop.lon},${ap.lat},${ap.lon}`;
  if (!crossed.has(key)) {
    if (crossed.size >= 2000) crossed.delete(crossed.keys().next().value);
    crossed.set(key, among(IN_A_LAKE, stop) || (!among(BRIDGED, stop) && pieceOf(stop, 2) !== pieceOf(ap, 8)));
  }
  return crossed.get(key);
}
