// How long a drive takes, and how fast the roads run around a place, for any two places in the world. Used for the drive
// times the traveller reads (legs() in trips.mjs), and for what hopMode in hop.mjs has to know about a stop to tell whether a
// flight saves time (travelOf below, which goes along to the map builder with every stop and place).
//
// A drive is ten minutes to get going, then the straight line at the country's speed (SPEED): one for the first 80 km, on the
// roads around the two places, and a faster one for the rest, on the motorway where there is one. It is slower the steeper the
// ground under it (src/data/relief.bin, made by scripts/build-relief.mjs) and to a sight, away from town; longer where the road
// goes round water or a mountain range (landWay), and an hour more for the Channel Tunnel. Fitted in December 2026 to the real
// time of about 1,100 drives, more than half of them between listed places of the most visited countries: 88 % come within a
// third of it, half within 13 %. test/fixtures/hops.json keeps those, test/drive-time.test.mjs a sample of long ones.
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { km, airport, countryOf, inlandLinks, placePicks, pickCountries } from './geo.mjs';
import { landWay, countryAt } from './landway.mjs';
import { throughTunnel } from './hop.mjs';
import { NO_STATION, TRAIN_GOES_ROUND } from './norail.mjs';

// Km an hour along the straight line on level ground, bends, towns and traffic included, by country: over the first 80 km, and
// from there on. For the countries whose drives were checked it is what fits them best; for the others it goes by how fast
// the main roads between their big cities are (Moszoro and Soto, "Road Quality and Mean Speed Score", IMF, 2022), the way the
// checked ones do. A country not listed is a small island: SMALL.
const SPEED = {
  AE: [91, 95], AF: [44, 58], AL: [50, 62], AM: [46, 60], AO: [64, 76], AR: [60, 83], AT: [75, 109], AU: [73, 86], AZ: [66, 78], BA: [46, 57], BB: [42, 52],
  BD: [29, 43], BE: [75, 87], BF: [49, 63], BG: [72, 86], BH: [61, 73], BI: [38, 53], BJ: [49, 63], BN: [60, 75], BO: [36, 54], BR: [54, 65], BS: [50, 60],
  BT: [25, 42], BW: [59, 68], BY: [72, 86], BZ: [53, 67], CA: [88, 84], CD: [48, 63], CF: [47, 62], CG: [49, 63], CH: [68, 77], CI: [64, 76], CL: [68, 82],
  CM: [43, 57], CN: [64, 80], CO: [42, 47], CR: [45, 51], CU: [65, 77], CV: [50, 60], CY: [62, 74], CZ: [76, 82], DE: [82, 96], DJ: [55, 68], DK: [68, 85],
  DO: [58, 74], DZ: [75, 85], EE: [67, 76], EG: [68, 81], EH: [75, 90], ER: [48, 63], ES: [91, 92], ET: [46, 58], FI: [77, 83], FJ: [48, 58], FO: [55, 65],
  FR: [74, 89], GA: [46, 61], GB: [74, 74], GE: [48, 61], GF: [60, 75], GH: [43, 56], GL: [40, 50], GM: [40, 55], GN: [37, 52], GQ: [60, 72], GR: [64, 84],
  GT: [33, 51], GW: [46, 61], GY: [46, 60], HK: [50, 60], HN: [46, 59], HR: [71, 66], HT: [33, 43], HU: [81, 96], ID: [33, 58], IE: [70, 89], IL: [73, 81],
  IN: [42, 54], IQ: [65, 77], IR: [62, 76], IS: [79, 58], IT: [73, 103], JM: [51, 63], JO: [67, 83], JP: [67, 83], KE: [42, 57], KG: [47, 61], KH: [41, 58],
  KP: [61, 73], KR: [69, 84], KW: [71, 81], KZ: [57, 70], LA: [46, 57], LB: [46, 61], LK: [34, 49], LR: [52, 66], LS: [44, 61], LT: [70, 84], LU: [62, 74],
  LV: [65, 73], LY: [80, 90], MA: [61, 70], MD: [53, 67], ME: [40, 60], MG: [36, 49], MK: [58, 74], ML: [58, 71], MM: [56, 66], MN: [44, 61], MR: [63, 75],
  MT: [44, 54], MU: [50, 60], MV: [40, 50], MW: [59, 71], MX: [71, 74], MY: [44, 76], MZ: [62, 71], NA: [80, 85], NC: [55, 65], NE: [55, 68], NG: [42, 57],
  NI: [38, 51], NL: [68, 79], NO: [57, 53], NP: [25, 43], NZ: [75, 74], OM: [87, 93], PA: [56, 67], PE: [52, 61], PG: [46, 60], PH: [33, 50], PK: [67, 74],
  PL: [63, 99], PR: [62, 72], PT: [82, 102], PY: [52, 64], QA: [68, 79], RE: [60, 70], RO: [52, 66], RS: [66, 78], RU: [62, 74], RW: [36, 50], SA: [92, 98],
  SB: [40, 50], SD: [58, 71], SE: [66, 87], SG: [61, 74], SI: [74, 73], SK: [64, 80], SL: [50, 64], SN: [54, 67], SO: [45, 59], SR: [51, 65], SS: [46, 60],
  SV: [47, 58], SY: [58, 71], SZ: [55, 70], TD: [49, 63], TG: [49, 63], TH: [53, 72], TJ: [40, 56], TL: [32, 42], TM: [65, 77], TN: [62, 71], TR: [74, 93],
  TT: [41, 51], TW: [64, 82], TZ: [46, 56], UG: [49, 60], US: [69, 94], UY: [69, 80], UZ: [56, 68], VE: [67, 74], VN: [37, 60], VU: [42, 52], XK: [51, 65],
  YE: [42, 57], ZA: [85, 88], ZM: [58, 68], ZW: [68, 77],
};
const SMALL = [45, 55], ANYWHERE = 54, GOING = 10, NEAR_KM = 80, POINTS = 20, TUNNEL = 60;
const has = (p) => Number.isFinite(p?.lat) && Number.isFinite(p?.lon);
const speedOf = (cc) => (cc ? SPEED[cc] || SMALL : [ANYWHERE, ANYWHERE]);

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
  const k = `${p.lat.toFixed(3)},${p.lon.toFixed(3)}`;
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
// bay (Zagreb to Dubrovnik); else the country under each point of the line, and what the two ends come to where that is the sea
const FAR_ROUND = 5, ROUND_KM = 500;
export function driveMinutes(dist, a = null, b = null, through = []) {
  if (dist == null) return null;
  const five = (min) => Math.round(min / 5) * 5;
  if (!has(a) || !has(b)) return five(GOING + (60 * dist) / ANYWHERE);
  const ca = countryHere(a), cb = countryHere(b), ends = [0, 1].map((k) => (speedOf(ca)[k] + speedOf(cb)[k]) / 2);
  const perKm = [0, 0], sights = [a, b].filter((p) => stand(p)?.sight).length;
  for (let i = 0; i < POINTS; i++) {
    const t = (i + 0.5) / POINTS, lat = a.lat + (b.lat - a.lat) * t, lon = a.lon + (b.lon - a.lon) * t;
    const cc = ca === cb ? ca : countryHere({ lat, lon }), speed = ca !== cb && !cc ? ends : speedOf(cc), up = climb(steep(...cellOf(lat, lon)), sights);
    for (const k of [0, 1]) perKm[k] += (60 * up[k]) / speed[k] / POINTS;
  }
  // The way over land is counted from cell to cell, which alone makes it up to a cell (15 km) and a tenth longer than a straight line
  const way = landWay(a, b, through, Math.max(FAR_ROUND, ROUND_KM / Math.max(1, dist))), road = way == null ? dist : Math.max(dist, (way - 15) / 1.08);
  return five(GOING + Math.min(road, NEAR_KM) * perKm[0] + Math.max(0, road - NEAR_KM) * perKm[1] + (throughTunnel(a, b) ? TUNNEL : 0));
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
  const ap = p.iata ? airport(p.iata) : null, d = ap && km(p, ap), here = stand(p), speed = speedOf(countryHere(p)), up = climbAround(p.lat, p.lon, here?.sight ? 2 : 0);
  const [near, far] = [0, 1].map((i) => Math.round(((60 * up[i]) / speed[i]) * 100) / 100);
  const round = here ? TRAIN_GOES_ROUND.flatMap(([cc, ...ends], i) => (cc === here.cc && ends.includes(here.name) ? [i] : [])) : [];
  const t = { near, far,
    ...(ap && { air: d < AT_AIRPORT_KM ? GOING : driveMinutes(d, p, ap), cc: countryOf(ap.code), hub: inlandLinks(ap.code) }),
    ...(here && NO_STATION[here.cc]?.includes(here.name) && { noTrain: true }), ...(round.length && { round }) };
  if (KNOWN.size >= 20000) KNOWN.clear();
  KNOWN.set(k, t);
  return t;
}
