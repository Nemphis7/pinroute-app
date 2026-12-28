// How long a drive takes, and how fast the roads run around a place, for any two places in the world. Used for the drive
// times the traveller reads (legs() in trips.mjs), and for what hopMode in hop.mjs has to know about a stop to tell whether a
// flight saves time (travelOf below, which goes along to the map builder with every stop and place).
//
// A drive is ten minutes to get going, then the straight line at the country's speed (SPEED): one for the first 80 km, on the
// roads around the two places, and a faster one for the rest, on the motorway where there is one. It is slower the steeper the
// ground under it (src/data/relief.bin, made by scripts/build-relief.mjs) and to a sight, away from town; longer where the road
// goes round water or a mountain range (landWay) or down to the Channel Tunnel. Fitted in December 2026 to the real
// time of about 1,100 drives, more than half of them between listed places of the most visited countries: 88 % come within a
// third of it, half within 13 %. test/fixtures/hops.json keeps those, test/drive-time.test.mjs a sample of long ones.
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { km, airport, countryOf, inlandLinks, placePicks, pickCountries } from './geo.mjs';
import { landWay, countryAt } from './landway.mjs';
import { onBigIsland, throughTunnel } from './hop.mjs';
import { NO_STATION, TRAIN_GOES_ROUND } from './norail.mjs';

// Km an hour along the straight line on level ground, bends, towns and traffic included, by country: over the first 80 km, and
// from there on. For the countries whose drives were checked it is what fits them best; for the others it goes by how fast
// the main roads between their big cities are (Moszoro and Soto, "Road Quality and Mean Speed Score", IMF, 2022), the way the
// checked ones do. A country not listed is a small island: SMALL.
const SPEED = {
  AE: [91, 94], AF: [44, 58], AL: [50, 62], AM: [47, 60], AO: [64, 75], AR: [60, 83], AT: [75, 109], AU: [73, 86], AZ: [67, 78], BA: [46, 57], BB: [42, 52],
  BD: [30, 42], BE: [75, 86], BF: [50, 63], BG: [72, 86], BH: [61, 73], BI: [39, 53], BJ: [50, 63], BN: [60, 75], BO: [37, 54], BR: [54, 65], BS: [50, 60],
  BT: [25, 41], BW: [60, 68], BY: [72, 86], BZ: [54, 66], CA: [94, 82], CD: [49, 62], CF: [48, 61], CG: [50, 63], CH: [68, 77], CI: [64, 75], CL: [69, 81],
  CM: [43, 57], CN: [64, 80], CO: [42, 47], CR: [45, 51], CU: [65, 77], CV: [50, 60], CY: [62, 74], CZ: [76, 82], DE: [82, 96], DJ: [56, 68], DK: [77, 83],
  DO: [59, 74], DZ: [75, 85], EE: [67, 76], EG: [68, 80], EH: [75, 90], ER: [49, 62], ES: [91, 92], ET: [47, 57], FI: [77, 83], FJ: [48, 58], FO: [55, 65],
  FR: [74, 89], GA: [47, 60], GB: [74, 74], GE: [48, 60], GF: [60, 75], GH: [44, 56], GL: [40, 50], GM: [41, 54], GN: [38, 52], GQ: [60, 72], GR: [64, 84],
  GT: [33, 50], GW: [47, 60], GY: [46, 60], HK: [50, 60], HN: [46, 59], HR: [70, 66], HT: [33, 43], HU: [81, 96], ID: [33, 57], IE: [70, 88], IL: [73, 80],
  IN: [42, 54], IQ: [65, 76], IR: [62, 76], IS: [79, 57], IT: [73, 103], JM: [52, 63], JO: [68, 82], JP: [68, 83], KE: [42, 56], KG: [48, 61], KH: [41, 58],
  KP: [62, 73], KR: [70, 84], KW: [71, 81], KZ: [58, 70], LA: [46, 56], LB: [47, 60], LK: [34, 49], LR: [53, 65], LS: [44, 61], LT: [71, 84], LU: [62, 74],
  LV: [65, 72], LY: [80, 90], MA: [61, 70], MD: [54, 66], ME: [49, 59], MG: [37, 48], MK: [59, 74], ML: [58, 70], MM: [57, 66], MN: [45, 61], MR: [63, 75],
  MT: [44, 54], MU: [50, 60], MV: [40, 50], MW: [60, 70], MX: [73, 74], MY: [44, 76], MZ: [63, 70], NA: [80, 84], NC: [55, 65], NE: [56, 68], NG: [43, 56],
  NI: [39, 51], NL: [68, 78], NO: [57, 53], NP: [25, 42], NZ: [75, 74], OM: [88, 93], PA: [57, 66], PE: [53, 62], PG: [46, 60], PH: [33, 49], PK: [68, 73],
  PL: [63, 98], PR: [62, 72], PT: [80, 104], PY: [53, 64], QA: [68, 79], RE: [60, 70], RO: [52, 65], RS: [66, 78], RU: [62, 74], RW: [37, 49], SA: [92, 98],
  SB: [40, 50], SD: [58, 70], SE: [66, 86], SG: [61, 73], SI: [75, 72], SK: [64, 80], SL: [51, 64], SN: [55, 66], SO: [45, 59], SR: [52, 65], SS: [46, 60],
  SV: [48, 57], SY: [58, 70], SZ: [56, 69], TD: [50, 63], TG: [50, 63], TH: [53, 72], TJ: [41, 55], TL: [32, 42], TM: [65, 76], TN: [63, 71], TR: [74, 91],
  TT: [41, 51], TW: [64, 82], TZ: [47, 56], UG: [49, 60], US: [69, 94], UY: [69, 79], UZ: [57, 67], VE: [68, 73], VN: [37, 59], VU: [42, 52], XK: [52, 65],
  YE: [43, 56], ZA: [85, 88], ZM: [58, 68], ZW: [68, 77],
};
const SMALL = [45, 55], ANYWHERE = 54, GOING = 10, NEAR_KM = 80, POINTS = 20;
// The same two speeds for mountains whose few roads are far slower than the rest of the country's, as boxes of [south, west,
// north, east]: the Hindu Kush, the way up the Indus and over Babusar, and the valleys of Gilgit, Hunza and Skardu beyond
// (Islamabad to Skardu takes some 17 hours, not 5); Ladakh; the Kullu valley up to Manali; Lahaul, Spiti and Kinnaur
const HIGH = [[[34.3, 71.2, 37, 73.3], [55, 22]], [[34.3, 73.3, 35.25, 75.6], [55, 10]], [[35.25, 73.3, 37.1, 75.9], [45, 50]], [[33.4, 75.9, 35.7, 79.6], [26, 36]], [[31.4, 76.9, 32.35, 77.45], [36, 20]], [[31.4, 76.9, 33.4, 79.6], [16, 20]]];
const has = (p) => Number.isFinite(p?.lat) && Number.isFinite(p?.lon);
const speedOf = (cc) => (cc ? SPEED[cc] || SMALL : [ANYWHERE, ANYWHERE]);
const highUp = (lat, lon) => HIGH.find(([[s, w, n, e]]) => lat >= s && lat <= n && lon >= w && lon <= e)?.[1];

// How much longer a km takes on the ground here than on level ground, over the first 80 km and from there on, for a drive with
// this many sights at its two ends (0 to 2). The road to a sight leaves the valleys and the main roads that join two towns, so it
// takes longer, the more so the steeper the ground: between two towns in the Alps (120 m up or down a km) the first km take 1.6
// times as long as on the plain, between two sights there 2.7 times; far roads mind the ground less (1.2)
const NORTH = 75, CELL = 0.5, ROWS = 270, COLS = 720;
let RELIEF = null;
const steep = (r, c) => { RELIEF ||= gunzipSync(readFileSync(new URL('./data/relief.bin', import.meta.url))); return r < 0 || r >= ROWS ? 0 : RELIEF[r * COLS + (((c % COLS) + COLS) % COLS)]; };
const cellOf = (lat, lon) => [Math.floor((NORTH - lat) / CELL), Math.floor((lon + 180) / CELL)];
const climb = (m, sights) => { const x = (m + 30) / 30; return [x ** (0.3 + 0.1 * sights) * 1.1 ** sights, x ** 0.1]; };
// The same for the land around a place, some 80 km each way: what a drive away from it runs over
function climbAround(lat, lon, sights) {
  const [r, c] = cellOf(lat, lon), l = [];
  for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) { const m = steep(r + i, c + j); if (m || (!i && !j)) l.push(climb(m, sights)); }
  return [0, 1].map((k) => l.reduce((sum, x) => sum + x[k], 0) / l.length);
}

const COUNTRY = new Map();
function countryHere(p) {
  const k = `${p.lat.toFixed(3)},${p.lon.toFixed(3)},${p.iata || ''}`;
  if (!COUNTRY.has(k)) { if (COUNTRY.size >= 20000) COUNTRY.clear(); COUNTRY.set(k, countryAt(p) || (p.iata && countryOf(p.iata)) || null); }
  return COUNTRY.get(k);
}
// The listed place a stop is at: the nearest one within a few km
const AT_KM = 4;
let LISTED = null;
function listed(p) {
  LISTED ||= pickCountries().flatMap((cc) => placePicks(cc).map((q) => ({ cc, name: q.name, lat: q.lat, lon: q.lon, sight: q.kind === 'sight' })));
  let best = null, far = AT_KM;
  for (const q of LISTED) { if (Math.abs(q.lat - p.lat) > 0.05) continue; const d = km(q, p); if (d <= far && (!best || d < far)) { best = q; far = d; } }
  return best;
}

// Minutes for a drive of `dist` km as the crow flies, to the nearest 5. Without the two places it is a guess at a middling speed.
// `through`: the countries it may also run through (names, as landWay takes them), next to those of the two places. Whose roads
// it runs on: a country's own from end to end when both places are in it, also where the straight line crosses a neighbour or a
// bay (Zagreb to Dubrovnik); else the country under each point of the line, and what the two ends come to where that is the sea.
// Between Great Britain and the mainland it is the drive to the Channel Tunnel, an hour for the tunnel, and the drive on from there
const FAR_ROUND = 5, ROUND_KM = 500, TUNNEL = 60, FOLKESTONE = { lat: 51.09, lon: 1.16 }, CALAIS = { lat: 50.94, lon: 1.81 };
export function driveMinutes(dist, a = null, b = null, through = []) {
  if (dist == null) return null;
  const five = (min) => Math.round(min / 5) * 5;
  if (!has(a) || !has(b)) return five(GOING + (60 * dist) / ANYWHERE);
  if (throughTunnel(a, b)) {
    const [here, there] = onBigIsland(a) ? [a, b] : [b, a];
    return driveMinutes(km(here, FOLKESTONE), here, FOLKESTONE) + TUNNEL + driveMinutes(km(CALAIS, there), CALAIS, there, through);
  }
  const ca = countryHere(a), cb = countryHere(b), ends = [0, 1].map((k) => (speedOf(ca)[k] + speedOf(cb)[k]) / 2);
  const perKm = [0, 0], sights = [a, b].filter((p) => stand(p)?.sight).length;
  for (let i = 0; i < POINTS; i++) {
    const t = (i + 0.5) / POINTS, lat = a.lat + (b.lat - a.lat) * t, lon = a.lon + (b.lon - a.lon) * t;
    const cc = ca === cb ? ca : countryHere({ lat, lon }), speed = highUp(lat, lon) || (ca !== cb && !cc ? ends : speedOf(cc)), up = climb(steep(...cellOf(lat, lon)), sights);
    for (const k of [0, 1]) perKm[k] += (60 * up[k]) / speed[k] / POINTS;
  }
  // The way over land is counted from cell to cell, which alone makes it up to a cell (15 km) and a tenth longer than a straight line
  const way = landWay(a, b, through, Math.max(FAR_ROUND, ROUND_KM / Math.max(1, dist))), road = way == null ? dist : Math.max(dist, (way - 15) / 1.08);
  return five(GOING + Math.min(road, NEAR_KM) * perKm[0] + Math.max(0, road - NEAR_KM) * perKm[1]);
}
// listed(), remembered per place
const STAND = new Map();
function stand(p) {
  const k = `${p.lat},${p.lon}`;
  if (!STAND.has(k)) { if (STAND.size >= 20000) STAND.clear(); STAND.set(k, listed(p)); }
  return STAND.get(k);
}

// What hopMode has to know about a stop that its position and airport code don't say. null for a stop that has no position.
//   near, far  the minutes a km takes on the roads around it, over the first 80 km and from there on
//   air        the minutes to its airport
//   cc         the airport's country
//   hub        how well the airport is linked inside that country (inlandLinks in geo.mjs)
//   noTrain    true where no station is near, though the place lies in a country people travel by train (norail.mjs)
//   round      the hops from here whose train goes a long way round, by number: a hop between two stops with the same one is a road
// Remembered per place and airport.
const KNOWN = new Map(), AT_AIRPORT_KM = 5;
export function travelOf(p) {
  if (!has(p)) return null;
  const k = `${p.lat},${p.lon},${p.iata || ''}`;
  if (KNOWN.has(k)) return KNOWN.get(k);
  const ap = p.iata ? airport(p.iata) : null, d = ap && km(p, ap), here = stand(p), speed = highUp(p.lat, p.lon) || speedOf(countryHere(p)), up = climbAround(p.lat, p.lon, here?.sight ? 2 : 0);
  const [near, far] = [0, 1].map((i) => Math.round(((60 * up[i]) / speed[i]) * 100) / 100);
  const round = here ? TRAIN_GOES_ROUND.flatMap(([cc, ...ends], i) => (cc === here.cc && ends.includes(here.name) ? [i] : [])) : [];
  const t = { near, far,
    ...(ap && { air: d < AT_AIRPORT_KM ? GOING : driveMinutes(d, p, ap), cc: countryOf(ap.code), hub: inlandLinks(ap.code) }),
    ...(here && NO_STATION[here.cc]?.includes(here.name) && { noTrain: true }), ...(round.length && { round }) };
  if (KNOWN.size >= 20000) KNOWN.clear();
  KNOWN.set(k, t);
  return t;
}
