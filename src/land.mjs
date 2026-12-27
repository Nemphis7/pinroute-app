// The country a stop stands in. Its nearest airport is often across a border (Annecy by Geneva, Kotor by Dubrovnik, Basel
// by an airport on French ground), so a stop with a position takes the country whose outline on the map it lies in.
import { airport, countryOf, countryName, countryCodes, km } from './geo.mjs';
import { outlines } from './map.mjs';
import { numberOf } from './landway.mjs';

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

// Whether a point lies inside an outline: a line east from it crosses the rings of one of its polygons an odd number of times
function within(o, lat, lon) {
  return polygons(o).some((polygon) => {
    let odd = false;
    for (const ring of polygon) {
      let turn = 0;                               // Russia's outline runs on past 180 degrees rather than start again at the other edge
      for (let i = 1; i < ring.length; i++) {
        const [a, y1] = ring[i - 1], [b, y2] = ring[i], x1 = a + turn;
        turn += b - a > 180 ? -360 : b - a < -180 ? 360 : 0;
        if ((y1 > lat) !== (y2 > lat) && lon < x1 + ((lat - y1) / (y2 - y1)) * (b + turn - x1)) odd = !odd;
      }
    }
    return odd;
  });
}
const outlineAt = ({ lat, lon }) => lands().find(({ o, box }) => lat >= box[0] && lat <= box[1] && lon >= box[2] && lon <= box[3] && (within(o, lat, lon) || (lon < -160 && within(o, lat, lon + 360)))) || null;

// How far a point is from a country's outline, in km
function kmOff(name, p) {
  const at = lands().find((l) => l.name === name), east = 111.2 * Math.cos((p.lat * Math.PI) / 180);
  let best = Infinity;
  for (const polygon of at ? polygons(at.o) : []) for (const ring of polygon) for (let i = 1; i < ring.length; i++) {
    const x = (ring[i - 1][0] - p.lon) * east, y = (ring[i - 1][1] - p.lat) * 111.2, dx = (ring[i][0] - p.lon) * east - x, dy = (ring[i][1] - p.lat) * 111.2 - y;
    const t = Math.max(0, Math.min(1, -(x * dx + y * dy) / (dx * dx + dy * dy || 1)));
    best = Math.min(best, Math.hypot(x + t * dx, y + t * dy));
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
