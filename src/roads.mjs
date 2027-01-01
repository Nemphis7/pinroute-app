// How long a drive takes, and how fast the roads run around a place, for any two places in the world. Used for the drive
// times the traveller reads (legs() in trips.mjs), and for what hopMode in hop.mjs has to know about a stop to tell whether a
// flight saves time (travelOf below, which goes along to the map builder with every stop and place).
//
// A drive is ten minutes to get going, then the straight line at the country's speed (SPEED): one for the first 80 km, on the
// roads around the two places, and a faster one for the rest, on the motorway where there is one. It is slower the steeper the
// ground under it (src/data/relief.bin, made by scripts/build-relief.mjs) and to a sight, away from town; longer where the road
// goes round water or a mountain range (landWay) or down to the Channel Tunnel. Fitted in December 2026 to the real
// time of about 1,400 drives, two thirds of them between listed places of the most visited countries: 88 % come within a
// third of it, half within 12 %. test/fixtures/hops.json keeps those, test/drive-time.test.mjs a sample of long ones.
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { km, airport, countryOf, inUse, inlandLinks, linksAbroad, placePicks, pickCountries } from './geo.mjs';
import { landWay, countryAt } from './landway.mjs';
import { onBigIsland, throughTunnel } from './hop.mjs';
import { isleOf } from './isles.mjs';
import { NO_STATION, TRAIN_GOES_ROUND } from './norail.mjs';

// Km an hour along the straight line on level ground, bends, towns and traffic included, by country: over the first 80 km, and
// from there on. For the countries whose drives were checked it is what fits them best; for the others it goes by how fast
// the main roads between their big cities are (Moszoro and Soto, "Road Quality and Mean Speed Score", IMF, 2022), the way the
// checked ones do. A country not listed is a small island: SMALL.
const SPEED = {
  AE: [90, 93], AF: [45, 57], AL: [50, 61], AM: [71, 63], AO: [64, 75], AR: [73, 82], AT: [75, 109], AU: [72, 87], AZ: [67, 78], BA: [54, 56], BB: [45, 52],
  BD: [29, 41], BE: [76, 92], BF: [51, 62], BG: [72, 86], BH: [78, 80], BI: [40, 51], BJ: [51, 62], BN: [60, 75], BO: [38, 61], BR: [48, 64], BS: [54, 60],
  BT: [18, 38], BW: [68, 80], BY: [72, 86], BZ: [37, 65], CA: [84, 79], CD: [50, 61], CF: [49, 60], CG: [51, 62], CH: [68, 76], CI: [64, 75], CL: [71, 72],
  CM: [44, 56], CN: [64, 80], CO: [47, 53], CR: [45, 49], CU: [60, 71], CV: [46, 60], CY: [72, 74], CZ: [75, 82], DE: [82, 96], DJ: [56, 67], DK: [77, 82],
  DO: [55, 70], DZ: [75, 85], EE: [67, 76], EG: [68, 80], EH: [75, 90], ER: [50, 61], ES: [91, 92], ET: [47, 56], FI: [77, 83], FJ: [52, 58], FO: [55, 65],
  FR: [74, 88], GA: [48, 59], GB: [74, 74], GE: [62, 70], GF: [60, 75], GH: [48, 55], GL: [40, 50], GM: [42, 53], GN: [39, 51], GQ: [61, 71], GR: [64, 84],
  GT: [37, 53], GW: [48, 59], GY: [47, 58], HK: [50, 60], HN: [59, 58], HR: [70, 67], HT: [33, 43], HU: [80, 96], ID: [33, 56], IE: [68, 89], IL: [73, 74],
  IN: [42, 53], IQ: [65, 76], IR: [62, 76], IS: [77, 57], IT: [73, 103], JM: [56, 62], JO: [71, 84], JP: [68, 82], KE: [41, 47], KG: [52, 60], KH: [44, 59],
  KP: [62, 72], KR: [70, 83], KW: [71, 81], KZ: [58, 92], LA: [37, 56], LB: [48, 59], LK: [33, 48], LR: [53, 65], LS: [48, 59], LT: [71, 83], LU: [67, 73],
  LV: [65, 72], LY: [80, 90], MA: [61, 70], MD: [63, 65], ME: [56, 58], MG: [34, 44], MK: [59, 73], ML: [59, 70], MM: [53, 60], MN: [46, 60], MR: [63, 74],
  MT: [51, 72], MU: [58, 60], MV: [40, 50], MW: [60, 70], MX: [73, 74], MY: [45, 74], MZ: [54, 48], NA: [70, 78], NC: [55, 65], NE: [56, 67], NG: [43, 55],
  NI: [54, 52], NL: [68, 78], NO: [56, 53], NP: [22, 40], NZ: [71, 74], OM: [86, 94], PA: [49, 49], PE: [53, 61], PG: [47, 58], PH: [34, 47], PK: [68, 76],
  PL: [63, 99], PR: [84, 72], PT: [80, 104], PY: [53, 63], QA: [93, 84], RE: [60, 70], RO: [61, 65], RS: [60, 80], RU: [62, 73], RW: [34, 48], SA: [95, 98],
  SB: [40, 50], SD: [59, 70], SE: [70, 83], SG: [78, 72], SI: [75, 72], SK: [64, 79], SL: [51, 63], SN: [55, 66], SO: [46, 58], SR: [52, 64], SS: [47, 58],
  SV: [71, 65], SY: [59, 70], SZ: [56, 68], TD: [51, 62], TG: [51, 62], TH: [53, 71], TJ: [42, 54], TL: [32, 42], TM: [65, 76], TN: [63, 71], TR: [74, 91],
  TT: [60, 51], TW: [60, 89], TZ: [49, 53], UG: [40, 47], US: [68, 96], UY: [64, 79], UZ: [57, 67], VE: [68, 73], VN: [37, 58], VU: [42, 52], XK: [52, 64],
  YE: [43, 55], ZA: [79, 90], ZM: [51, 67], ZW: [68, 77],
};
const SMALL = [45, 55], ANYWHERE = 54, GOING = 10, NEAR_KM = 80, POINTS = 20;
// The same two speeds for mountains whose few roads are far slower than the rest of the country's, as boxes of [south, west,
// north, east]: the Hindu Kush, the way up the Indus and over Babusar, and the valleys of Gilgit, Hunza and Skardu beyond
// (Islamabad to Skardu takes some 17 hours, not 5); Ladakh; the Kullu valley up to Manali; Lahaul, Spiti and Kinnaur; and the
// pass of La Linea between Bogota and Colombia's coffee region (seven hours). Then Svaneti, Tusheti, the Goderdzi road and Racha in
// Georgia; the north of Laos; Mustang with Manang, and Langtang, in Nepal; the mountains behind Nizwa in Oman; the Albanian Alps;
// the serpentine above Kotor; the Eastern Carpathians; the Georgian Military Road; Namibia's gravel
// roads through the Namib, Damaraland and Kaokoland; and in Saudi Arabia the mountains behind Jazan, the road from Taif to Abha,
// and the one from AlUla to Tabuk. The good road between Paro and Thimphu is quicker than the rest of Bhutan
const HIGH = [[[4.35, -75.7, 5.3, -74.2], [30, 33]], [[34.3, 71.9, 35.25, 72.7], [55, 45]], [[34.3, 71.2, 37, 73.3], [55, 22]], [[34.3, 73.3, 35.25, 75.6], [55, 10]], [[35.25, 73.3, 37.1, 75.9], [45, 50]], [[33.4, 75.9, 35.7, 79.6], [26, 36]], [[31.4, 76.9, 32.35, 77.45], [36, 20]], [[31.4, 76.9, 33.4, 79.6], [16, 20]], [[42.55, 42.05, 43.35, 43.25], [26, 18]], [[42.1, 45.2, 42.7, 46], [12, 16]], [[41.5, 42, 41.8, 42.85], [23, 60]], [[42.35, 43.25, 43.3, 44.45], [26, 60]], [[19.0, 101.2, 21.3, 102.9], [40, 24]], [[19.0, 102.9, 20.7, 104.3], [40, 24]], [[28.35, 83.4, 29.4, 84.5], [14, 12]], [[28.0, 85.15, 28.35, 85.8], [20, 14]], [[23.1, 57.0, 23.35, 57.6], [25, 35]], [[42.25, 19.4, 42.6, 20.2], [30, 30]], [[42.37, 18.805, 42.46, 18.91], [14, 25]], [[42.0, 44.5, 42.75, 44.75], [44, 50]], [[-25.5, 15.0, -23.2, 16.6], [46, 52]], [[-21.3, 13.6, -19.5, 15.1], [52, 56]], [[-18.9, 12.0, -16.9, 14.0], [45, 50]], [[47.0, 24.3, 48.0, 25.9], [50, 46]], [[27.4, 89.38, 27.5, 89.68], [32, 32]], [[16.8, 42.45, 17.75, 43.6], [42, 42]], [[18.3, 41.0, 21.2, 42.6], [62, 56]], [[26.4, 36.0, 28.6, 38.5], [66, 60]]];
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
  LISTED ||= pickCountries().flatMap((cc) => placePicks(cc).map((q) => ({ cc, name: q.name, lat: q.lat, lon: q.lon, iata: q.iata, sight: q.kind === 'sight' })));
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
// Minutes on top for the way in or out of a box: the car ferries to Saaremaa and Muhu and to the Curonian Spit, with the wait, and the
// last stretch of track to Semuc Champey. Then the sand, mud and mountain tracks to the Tsingy and Andringitra in Madagascar; to Moremi,
// Savuti, Kubu Island, Tsodilo, Gcwihaba and the Central Kalahari in Botswana; to Zambia's Lower Zambezi, Busanga, Bangweulu and
// North Luangwa; to Matusadona, Mana Pools and Binga in Zimbabwe; to Wadi Disah and the Edge of the World; to Lalibela, Kel-Suu,
// Buhoma, Mgahinga, Pomene and Niassa; and into Casamance, for the two borders of The Gambia. Where both ends of a drive under
// 200 km have such a way in (Moremi and Savuti), only the longer one counts, as the tracks are largely the same
const WAY_IN = [[[57.85, 21.7, 58.75, 23.42], 50], [[55.25, 20.9, 55.72, 21.12], 25], [[15.48, -90.02, 15.58, -89.9], 75],
  [[-19.24, 44.7, -19.04, 44.9], 270], [[-22.3, 46.8, -22.1, 47.0], 100], [[-19.3, 23.3, -19.1, 23.5], 160], [[-18.67, 23.97, -18.47, 24.17], 125], [[-21.0, 25.7, -20.8, 25.9], 95], [[-18.85, 21.64, -18.65, 21.84], 45], [[-20.1, 21.3, -19.9, 21.5], 150], [[-21.5, 23.7, -21.3, 23.9], 90], [[-15.73, 29.5, -15.53, 29.7], 110], [[-14.2, 25.7, -14.0, 25.9], 210], [[-12.05, 30.14, -11.85, 30.34], 210], [[-12.0, 31.9, -11.8, 32.1], 250], [[-16.91, 28.35, -16.71, 28.55], 230], [[-15.9, 29.25, -15.7, 29.45], 140], [[-17.72, 27.23, -17.52, 27.43], 150], [[27.53, 36.45, 27.73, 36.65], 75], [[24.85, 45.89, 25.05, 46.09], 40], [[11.93, 38.94, 12.13, 39.14], 180], [[40.54, 76.31, 40.74, 76.51], 100], [[-1.09, 29.52, -0.89, 29.72], 90], [[-1.48, 29.55, -1.28, 29.75], 40], [[-23.0, 35.45, -22.8, 35.65], 60], [[-12.3, 37.5, -12.1, 37.7], 170], [[12.3, -16.85, 13.06, -14.5], 130]];
const within = (p, [s, w, n, e]) => p.lat >= s && p.lat <= n && p.lon >= w && p.lon <= e;
const wayIn = (a, b, dist) => {
  const all = WAY_IN.filter(([box]) => within(a, box) !== within(b, box)).map(([, min]) => min);
  return dist < 200 ? Math.max(0, ...all) : all.reduce((m, min) => m + min, 0);
};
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
  return five(GOING + wayIn(a, b, dist) + Math.min(road, NEAR_KM) * perKm[0] + Math.max(0, road - NEAR_KM) * perKm[1]);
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
//   hub, abroad  how well the airport is linked inside that country, and with others (inlandLinks and linksAbroad in geo.mjs)
//   noTrain    true where no station is near, though the place lies in a country people travel by train (norail.mjs)
//   round      the hops from here whose train goes a long way round, by number: a hop between two stops with the same one is a road
//   isle       the small island without a bridge it is on, by number (isles.mjs)
// Remembered per place and airport.
// The airport is the one that has flights (inUse), and at a listed place the list's own where that is nearer. A trip saved before the
// list was put right (Da Lat by Cam Ranh, Pokhara by its old airport) keeps its own, and the picks stored under it, and is still
// shown the way people go
const KNOWN = new Map(), AT_AIRPORT_KM = 5;
function airportOf(p, here) {
  const own = p.iata ? inUse(p.iata) : null, list = own && here?.iata ? airport(here.iata) : null;
  return list && km(p, list) < km(p, own) ? list : own;
}
export function travelOf(p) {
  if (!has(p)) return null;
  const k = `${p.lat},${p.lon},${p.iata || ''}`;
  if (KNOWN.has(k)) return KNOWN.get(k);
  const here = stand(p), ap = airportOf(p, here), d = ap && km(p, ap), speed = highUp(p.lat, p.lon) || speedOf(countryHere(p)), up = climbAround(p.lat, p.lon, here?.sight ? 2 : 0);
  const [near, far] = [0, 1].map((i) => Math.round(((60 * up[i]) / speed[i]) * 100) / 100);
  const round = here ? TRAIN_GOES_ROUND.flatMap(([cc, ...ends], i) => (cc === here.cc && ends.includes(here.name) ? [i] : [])) : [];
  const isle = isleOf(p), t = { near, far, ...(isle != null && { isle }),
    ...(ap && { air: d < AT_AIRPORT_KM ? GOING : driveMinutes(d, p, ap), cc: countryOf(ap.code), hub: inlandLinks(ap.code), abroad: linksAbroad(ap.code) }),
    ...(here && NO_STATION[here.cc]?.includes(here.name) && { noTrain: true }), ...(round.length && { round }) };
  if (KNOWN.size >= 20000) KNOWN.clear();
  KNOWN.set(k, t);
  return t;
}
