// The country a stop stands in, and whether water lies between it and its airport. The nearest airport is often across a
// border (Annecy by Geneva, Kotor by Dubrovnik, Basel by an airport on French ground), so a stop with a position takes the
// country whose outline on the map it lies in.
import { airport, countryOf, countryName, countryCodes, curatedPlaces, findAirports, bareName, km } from './geo.mjs';
import { outlines } from './map.mjs';
import { numberOf } from './landway.mjs';
import { sameIsland, islandAndMainland, overlandMode } from './hop.mjs';
import { isleOf } from './isles.mjs';

// The outlines are drawn a little off: with its airport's country this close, a place may be on either side of the border
const EDGE_KM = 2;
// Countries nobody flies to, so not among those the airport list names, and islands the map names apart from theirs
const MORE = { Andorra: 'Andorra', Liechtenstein: 'Liechtenstein', 'San Marino': 'San Marino', Monaco: 'Monaco', Ukraine: 'Ukraine', '\u00c5land': 'Finland' };
// Ceuta and Melilla, which the map leaves out of Morocco's coast: [country, lat, lon, km across]
const LEFT_OUT = [['Spain', 35.889, -5.33, 4], ['Spain', 35.292, -2.938, 2.5]];

const polygons = ({ geometry }) => (geometry.type === 'Polygon' ? [geometry.coordinates] : geometry.coordinates);
let LANDS = null;                                 // each outline with its country's name and its box
const lands = () => (LANDS ||= (() => {
  const names = new Map([...countryCodes().map((cc) => [countryName(cc), countryName(cc)]), ...Object.entries(MORE)].map(([n, country]) => [numberOf(n), country]));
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
    if (Math.abs(ring[i][0] - ring[i - 1][0]) > 180) continue;   // from one edge of the map to the other (Fiji, Chukotka), not a coast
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
let CODES = null;
const codeOf = (name) => (CODES ||= new Map(countryCodes().map((cc) => [countryName(cc), cc]))).get(name);
// The countries whose drawn coast or border a point is right beside
const beside = (p) => lands().filter(({ name, box }) => name && p.lat > box[0] - 0.1 && p.lat < box[1] + 0.1 && p.lon > box[2] - 0.2 && p.lon < box[3] + 0.2 && kmOff(name, p) < EDGE_KM).map((l) => l.name);
// Got a Plan's own lists know which side of a border a place is on, where the outlines run up to 8 km off (Iguacu Falls,
// Ban Gioc, Narva): the countries that have one of this name near there, and whether one has any right beside it.
// SHARED: sights on both sides that only one side has on its list, or whose pin lay across the border until the end of 2026 (the
// trips saved then keep it), with the countries that have them by an airport of theirs. AT_BORDER: towns right at a border that
// their airport, or the outline, would put across it
const SHARED = { 'lake titicaca': ['Bolivia', 'Peru'], 'lake skadar': ['Albania'], 'itaipu dam': ['Brazil'], 'wadden sea': ['Germany', 'Netherlands'], 'dead sea': ['Israel', 'Jordan'], drakensberg: ['South Africa'], 'mount elgon': ['Kenya', 'Uganda'] };
const AT_BORDER = {
  Konstanz: ['Germany', 47.66, 9.18], Constance: ['Germany', 47.66, 9.18], Görlitz: ['Germany', 51.15, 14.99], Freilassing: ['Germany', 47.84, 12.98], Riehen: ['Switzerland', 47.58, 7.65], 'Divonne-les-Bains': ['France', 46.36, 6.14],
  Gorizia: ['Italy', 45.94, 13.62], Devín: ['Slovakia', 48.17, 16.98], Komárno: ['Slovakia', 47.76, 18.13], 'Český Těšín': ['Czech Republic', 49.75, 18.63], Vaals: ['Netherlands', 50.77, 6.02], Rømø: ['Denmark', 55.13, 8.53], Valença: ['Portugal', 42.03, -8.64],
  Blaine: ['United States', 48.99, -122.75], 'Point Roberts': ['United States', 48.98, -123.06], Calais: ['United States', 45.19, -67.28], Marigot: ['Saint Martin', 18.07, -63.08], Albina: ['Suriname', 5.5, -54.06],
  Mukdahan: ['Thailand', 16.54, 104.72], 'Mae Sai': ['Thailand', 20.43, 99.88], Houayxay: ['Laos', 20.28, 100.41], Myawaddy: ['Myanmar', 16.69, 98.51], Kawthaung: ['Myanmar', 9.98, 98.55], 'Padang Besar': ['Malaysia', 6.66, 100.32],
  'Mong Cai': ['Vietnam', 21.52, 107.97], Hekou: ['China', 22.51, 103.96], Futian: ['China', 22.53, 114.05], Rubavu: ['Rwanda', -1.68, 29.26],
};
let NAMED = null;
function listedIn(s, home) {
  if (!NAMED) {
    NAMED = new Map();
    const add = (name, country, p) => NAMED.set(name, [...(NAMED.get(name) || []), { p, country }]);
    for (const cc of countryCodes()) for (const p of curatedPlaces(cc)) add(plain(bareName(p)), countryName(cc), p);
    for (const [name, [country, lat, lon]] of Object.entries(AT_BORDER)) add(plain(name), country, { lat, lon });
  }
  const name = plain(bareName(s)), found = [...new Set((NAMED.get(name) || []).filter(({ p }) => (km(p, s) ?? 1e9) <= 25).map((x) => x.country))];
  return Object.hasOwn(SHARED, name) && SHARED[name].includes(home) ? [home] : found;
}
const listedBy = (country, s, reach) => { const cc = codeOf(country); return !!cc && curatedPlaces(cc).some((p) => (km(p, s) ?? 1e9) <= reach); };
// The town of an airport's name, where they fly to another one: Macau or Shenzhen by Hong Kong
const townOf = (s) => { const name = plain(bareName(s)), found = new Set(findAirports(name, 8, { byCode: false }).filter((x) => plain(x.city) === name && km(x, s) <= 40).map((x) => x.country)); return found.size === 1 ? [...found][0] : null; };
const seen = new Map();
// Its name, as the airport list writes it; null where the stop is right at a border and nobody can tell from here, so no
// search names the wrong country. An island the map doesn't draw, or a stop without a position, has its airport's country.
export function landOf(s) {
  if (!s) return null;
  if (s.placeId) return 'Thailand';
  const a = s.iata ? airport(s.iata) : null, own = a?.country || null, home = own || s.region || null;
  if (!Number.isFinite(s.lat) || !Number.isFinite(s.lon)) return home;
  const key = `${s.lat},${s.lon},${s.iata},${s.place},${s.region}`;
  if (seen.has(key)) return seen.get(key);
  const spot = outlineAt(s), here = LEFT_OUT.find(([, lat, lon, wide]) => km(s, { lat, lon }) <= wide)?.[0] || spot?.name || null, town = !!a && plain(a.city) === plain(s.place);
  let land = here || (spot && !town ? null : home);              // on land the airport list has no name for (Ramallah), none is made up
  if (here && own && here !== own) {
    // Where the map draws the airport itself into another country, the list knows better: all over the land they name
    // differently (French Guiana is not France), or near an airport beside a border (Savannakhet, Leticia). And a town
    // stands in the country of the airport named after it a few km away (Brownsville)
    const drawn = outlineAt(a), near = km(s, a) < 15;
    if (drawn && drawn.name !== own ? near || kmOff(own, a) > 20 : near && town) land = own;
    else if (kmOff(own, s) < EDGE_KM) land = town ? own : null;
  } else if (!spot && !here && !town && (own === 'Gibraltar' || lands().some((l) => l.name === own))) {
    // A town on a coast drawn too short: in the one country it is right beside (Tarifa by Gibraltar)
    const by = beside(s);
    if (by.length) land = by.length === 1 ? by[0] : null;
  }
  // The lists go first. A sight both sides have, under one name or two, is on the airport's side; then come the towns with
  // an airport of their own
  const named = listedIn(s, home);
  if (named.length === 1 && (named[0] === home || !listedBy(home, s, 1))) land = named[0];
  else if (land && (named.includes(home) || listedBy(home, s, 3))) land = home;
  else if (!named.length && !town && (!land || land === home)) land = townOf(s) || land;
  if (seen.size >= 2000) seen.delete(seen.keys().next().value);
  seen.set(key, land);
  return land;
}
// The same for roads, tickets and data plans, which need a country to go by: right at a border it is the airport's
export const nationOf = (s) => landOf(s) || (s?.iata && airport(s.iata)?.country) || s?.region || null;
export const landCode = (s) => codeOf(nationOf(s)) || countryOf(s?.iata);

// Islands with a bridge, a causeway or a tunnel, which nobody needs a boat to. name: [lat, lon, km across]. Those the map
// draws on one piece with the land beside them (Djerba, Hilton Head) need no entry
const BRIDGED = {
  // Europe
  Lefkada: [38.72, 20.65, 22], 'Evia, north': [38.6, 23.6, 45], 'Evia, south': [38.15, 24.2, 35], Krk: [45.05, 14.6, 16], Pag: [44.45, 15.05, 20], Ciovo: [43.5, 16.28, 8], Murter: [43.81, 15.6, 7],
  Venice: [45.4375, 12.335, 3.5], "Sant'Antioco": [39.05, 8.43, 11], Re: [46.2, -1.42, 15], Oleron: [45.93, -1.28, 14], Noirmoutier: [47, -2.25, 10], Skye: [57.3, -6.2, 45], Anglesey: [53.28, -4.4, 25], Achill: [53.97, -10.05, 13],
  Rugen: [54.42, 13.4, 22], Usedom: [53.95, 14.05, 22], Fehmarn: [54.46, 11.14, 10], 'Sylt, by train': [54.9, 8.34, 18], Romo: [55.13, 8.53, 9], Funen: [55.35, 10.4, 42], 'Langeland, north': [55.05, 10.85, 14], 'Langeland, south': [54.85, 10.75, 13],
  'Lolland and Falster': [54.8, 11.55, 42], Mon: [55, 12.35, 17], Als: [54.97, 9.9, 17], Oland: [56.8, 16.7, 60], 'Orust and Tjorn': [58.13, 11.63, 22], Lofoten: [68.2, 14, 90], Vesteralen: [68.95, 15.3, 60], Senja: [69.3, 17.3, 42], Tromso: [69.7, 18.7, 36],
  Mageroya: [71.03, 25.8, 26], 'Alesund and Runde': [62.42, 5.95, 28], 'Hitra and Froya': [63.6, 8.7, 40], 'the main Faroe islands': [62.12, -6.9, 27],
  // The Americas
  'the upper Florida Keys': [24.92, -80.72, 45], 'Key West': [24.6, -81.6, 40], 'Sanibel and Captiva': [26.47, -82.13, 12], 'Anna Maria': [27.47, -82.7, 13], 'Tybee Island': [32, -80.85, 6], 'Jekyll and St Simons': [31.12, -81.4, 13],
  'Galveston': [29.25, -94.87, 25], 'South Padre': [26.15, -97.18, 20], 'Mustang Island': [27.7, -97.17, 30], 'the Outer Banks': [35.58, -75.55, 46], 'Chincoteague and Assateague': [38, -75.3, 20], 'Long Beach Island': [39.65, -74.18, 16],
  Newport: [41.53, -71.3, 14], 'Mount Desert': [44.35, -68.3, 15], 'Dauphin Island': [30.25, -88.12, 10], 'Grand Isle': [29.23, -90, 8], Whidbey: [48.2, -122.65, 26], 'Prince Edward Island': [46.35, -63.2, 105], 'Cape Breton': [46.2, -60.8, 75],
  "the Ile d'Orleans": [46.92, -70.97, 16], Twillingate: [49.65, -54.76, 10], 'Isla del Carmen': [18.66, -91.75, 20], "Guadeloupe's two halves": [16.2, -61.6, 30], Florianopolis: [-27.6, -48.48, 28], Guaruja: [-23.97, -46.25, 13], Itamaraca: [-7.75, -34.84, 9],
  // Asia, Africa and Australia
  Phuket: [7.95, 98.34, 25], Penang: [5.36, 100.25, 15], Sentosa: [1.25, 103.83, 3], 'Cat Hai': [20.8, 106.9, 7], Awaji: [34.35, 134.85, 28], Amakusa: [32.4, 130.1, 30], 'the Shimanami islands': [34.25, 133.08, 16], Irabu: [24.83, 125.18, 7],
  Kouri: [26.7, 128.02, 4], Sesoko: [26.65, 127.86, 4], Geoje: [34.88, 128.62, 20], Namhae: [34.82, 127.9, 17], Ganghwa: [37.72, 126.46, 14], Jindo: [34.45, 126.25, 18], Wando: [34.35, 126.7, 12], Zhoushan: [30.05, 122.1, 24], Chongming: [31.65, 121.5, 45],
  Diu: [20.71, 70.98, 8], 'the Palm in Dubai': [25.115, 55.14, 6], 'Mozambique Island': [-15.036, 40.734, 4], 'Phillip Island': [-38.48, 145.23, 14], 'Bribie Island': [-27.03, 153.13, 16], Koror: [7.4, 134.53, 20],
};
// Islands in a lake, which the map draws as land: Ometepe, the Isla del Sol, Taquile and Amantani, Samosir, Mackinac
const IN_A_LAKE = [[11.5, -85.6, 20], [-16.02, -69.16, 8], [-15.72, -69.69, 10], [2.62, 98.8, 22], [45.865, -84.62, 4]];
const among = (list, p) => Object.values(list).some(([lat, lon, wide]) => km(p, { lat, lon }) <= wide);
// Whether the way on from an airport to a stop is a boat: known small islands by isles.mjs, seas and big ones by hop.mjs; a stop said to be an island
// where the map draws the two on different pieces of land (Hvar and Split), or the stop on none (Capri). An island with its
// own airport is on one piece with it, also when it is said to be one "reached by boat" (Mauritius); one too small for the
// map has it where the airport is named after it, or within a few km (Exuma, Lampedusa)
const crossed = new Map(), SMALL_KM = 10;
export function overWater(stop, ap) {
  if (![stop?.lat, stop?.lon, ap?.lat, ap?.lon].every(Number.isFinite)) return false;
  const isle = isleOf(stop), its = isleOf(ap);
  if (isle != null || its != null) return isle !== its;
  if (sameIsland(stop, ap)) return false;
  if (islandAndMainland(stop, ap) || overlandMode({ ...stop, island: false }, ap, km(stop, ap)) === 'ferry') return true;
  if (!stop.island) return false;
  const key = `${stop.lat},${stop.lon},${ap.lat},${ap.lon},${stop.place}`;
  if (!crossed.has(key)) {
    if (crossed.size >= 2000) crossed.delete(crossed.keys().next().value);
    const its = plain(ap.city) === plain(stop.place), here = pieceOf(stop, 2), there = pieceOf(ap, 8);
    crossed.set(key, among(IN_A_LAKE, stop) || (!its && !among(BRIDGED, stop) && (here || there ? here !== there : km(stop, ap) > SMALL_KM)));
  }
  return crossed.get(key);
}
