// Rebuilds src/data/airports.json: which airports have scheduled passenger flights today, and how many airports each one
// flies to. Rows are [iata, city, name, countryCode, lat, lon, large, scheduled, airportsServed, foreignServed].
//
// - OurAirports' airports.csv (public domain) says where an airport is and what it is called.
// - airline-route-data (github.com/Jonty/airline-route-data, rebuilt weekly from published schedules) lists every airport's
//   routes. Two numbers per airport are counted from it: how many airports it flies to, and how many of those abroad.
//   For the few airports OurAirports does not have yet (opened in the last months), and for a city OurAirports leaves
//   empty, the name, city and position it gives are used as well.
// - scripts/airports-notes.json holds what was checked by hand: airports with flights the schedules do not list (island
//   hoppers, airports opened in the last weeks), codes that are no airport to fly to, airports whose flights from abroad are no
//   way into the country they are in, and the name travellers use for a place where the municipality is another one.
//
// An airport already in the list keeps its row, so nothing a saved trip points at disappears: one with no flights left is
// kept with scheduled 0. New ones come in when they have a route today. Heliports and seaplane bases stay out.
// Both downloads are kept in .cache/airports/ and fetched again once they are a week old (--cached keeps them).
// Run: node scripts/build-airports.mjs, look at what it prints, then npm test.
import { readFileSync, writeFileSync, existsSync, mkdirSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const file = join(root, 'src/data/airports.json');
const cacheDir = join(root, '.cache/airports');
mkdirSync(cacheDir, { recursive: true });
const SOURCES = {
  'airports.csv': 'https://raw.githubusercontent.com/davidmegginson/ourairports-data/main/airports.csv',
  'airline_routes.json': 'https://raw.githubusercontent.com/Jonty/airline-route-data/main/airline_routes.json',
};
const WEEK = 7 * 864e5, keep = process.argv.includes('--cached');
async function cached(name) {
  const f = join(cacheDir, name);
  if (!existsSync(f) || (!keep && Date.now() - statSync(f).mtimeMs > WEEK)) {
    const res = await fetch(SOURCES[name]);
    if (!res.ok) throw new Error(`${SOURCES[name]} answered ${res.status}`);
    writeFileSync(f, Buffer.from(await res.arrayBuffer()));
  }
  console.log(`${name}: fetched ${statSync(f).mtime.toISOString().slice(0, 10)}`);
  return readFileSync(f, 'utf8');
}

// A CSV with quoted fields that may hold commas, quotes and line breaks
function parseCsv(text) {
  const rows = [];
  let row = [], field = '', quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) { if (c === '"') { if (text[i + 1] === '"') { field += '"'; i++; } else quoted = false; } else field += c; }
    else if (c === '"') quoted = true;
    else if (c === ',') { row.push(field); field = ''; }
    else if (c === '\n') { row.push(field.replace(/\r$/, '')); rows.push(row); row = []; field = ''; }
    else field += c;
  }
  if (field || row.length) { row.push(field); rows.push(row); }
  const head = rows.shift();
  return rows.map((r) => Object.fromEntries(head.map((k, i) => [k, r[i]])));
}
const km = (a, b) => {
  const rad = (d) => (d * Math.PI) / 180, dLat = rad(b[0] - a[0]), dLon = rad(b[1] - a[1]);
  return 2 * 6371 * Math.asin(Math.sqrt(Math.sin(dLat / 2) ** 2 + Math.cos(rad(a[0])) * Math.cos(rad(b[0])) * Math.sin(dLon / 2) ** 2));
};
const round = (n) => Math.round(n * 1000) / 1000;
// "Siargao Airport" → "Siargao", "Heydar Aliyev International Airport" → "Heydar Aliyev"
const shortName = (n) => String(n).replace(/\s+(International\s+)?Air(port|field|strip)$/i, '').replace(/\s+International$/i, '').trim();

const old = JSON.parse(readFileSync(file, 'utf8'));
const notes = JSON.parse(readFileSync(join(root, 'scripts/airports-notes.json'), 'utf8'));
const AIRFIELD = new Set(['small_airport', 'medium_airport', 'large_airport']);
const TYPE_RANK = { large_airport: 3, medium_airport: 2, small_airport: 1 };
// One OurAirports row per code: the bigger airport, then the one with scheduled flights
const oa = new Map();
for (const x of parseCsv(await cached('airports.csv'))) {
  if (!/^[A-Z]{3}$/.test(x.iata_code || '') || !Number.isFinite(+x.latitude_deg) || !Number.isFinite(+x.longitude_deg)) continue;
  const rank = (TYPE_RANK[x.type] || 0) * 2 + (x.scheduled_service === 'yes' ? 1 : 0), had = oa.get(x.iata_code);
  if (!had || rank > had.rank) oa.set(x.iata_code, { ...x, rank });
}
const routes = JSON.parse(await cached('airline_routes.json'));
// How many airports an airport flies to, and how many of them are in another country
function countsOf(code) {
  const a = routes[code];
  if (!a?.routes?.length) return null;
  const to = new Set(a.routes.map((r) => r.iata).filter((c) => c && c !== code));
  let foreign = 0;
  for (const c of to) { const cc = routes[c]?.country_code || oa.get(c)?.iso_country; if (cc && cc !== a.country_code) foreign += 1; }
  return to.size ? [to.size, foreign] : null;
}

const rows = new Map(old.a.map((r) => [r[0], r.slice(0, 7)]));
let moved = 0, added = 0;
const movedCodes = [];
// An airport only the schedules know is left out when its name says helicopters or seaplanes, or when it stands on an
// airfield already in the list: a second code for the same runway (MLH for Basel's BSL)
const NOT_A_RUNWAY = /heliport|helipad|seaplane|water aerodrome/i;
const sameField = (lat, lon) => [...rows.values()].some((r) => km([r[4], r[5]], [lat, lon]) < 1.5);
// An airport that moved to a new site under its old code (Hohhot) takes the new site's name and position
for (const [code, r] of rows) {
  const x = oa.get(code);
  if (x && AIRFIELD.has(x.type) && x.scheduled_service === 'yes' && km([r[4], r[5]], [+x.latitude_deg, +x.longitude_deg]) > 8) {
    r[2] = shortName(x.name); r[4] = round(+x.latitude_deg); r[5] = round(+x.longitude_deg); moved += 1; movedCodes.push(code);
  }
}
const addedCodes = [];
for (const code of new Set([...Object.keys(routes), ...Object.keys(notes.counts)])) {
  if (rows.has(code) || !/^[A-Z]{3}$/.test(code) || code in notes.none) continue;
  if (!countsOf(code) && !notes.counts[code]) continue;
  const x = oa.get(code), r = routes[code];
  if (x ? !AIRFIELD.has(x.type) : !(r && Number.isFinite(+r.latitude) && Number.isFinite(+r.longitude) && r.country_code)) continue;
  if (!x && (NOT_A_RUNWAY.test(r.name) || sameField(+r.latitude, +r.longitude))) continue;
  rows.set(code, x
    ? [code, x.municipality || r?.city_name || shortName(x.name), shortName(x.name), x.iso_country, round(+x.latitude_deg), round(+x.longitude_deg), x.type === 'large_airport' ? 1 : 0]
    : [code, r.city_name || shortName(r.name), shortName(r.name), r.country_code, round(+r.latitude), round(+r.longitude), 0]);
  added += 1; addedCodes.push(code);
}
const countries = { ...old.c };
let live = 0;
// A count written down by hand stands until the schedules list more
const larger = (a, b) => (!a ? b : !b ? a : b[0] > a[0] ? b : a);
const out = [...rows.values()].map((r) => {
  const code = r[0], gone = code in notes.none, n = gone ? null : larger(notes.counts[code]?.slice(0, 2), countsOf(code));
  if (notes.city[code]) r[1] = notes.city[code];
  if (!countries[r[3]]) countries[r[3]] = routes[code]?.country || r[3];
  if (n) live += 1;
  return [...r, n ? 1 : 0, n ? n[0] : 0, n && !(code in notes.noWayIn) ? n[1] : 0];
}).sort((a, b) => (a[0] < b[0] ? -1 : 1));
const src = 'OurAirports (public domain): airports with an IATA code, no heliports or seaplane bases. Field 6 = large airport (for airports listed before 2026: large, or International in its name); field 7 = scheduled passenger flights today; fields 8/9 = airports served / foreign airports served, counted from airline-route-data (github.com/Jonty/airline-route-data, published schedules) and from scripts/airports-notes.json where checked by hand. Built by scripts/build-airports.mjs.';
writeFileSync(file, `${JSON.stringify({ a: out, c: countries, src })}\n`);
console.log(`${out.length} airports, ${live} with scheduled flights, ${added} added, ${moved} moved`);
// What changed against the list as it was, to look at before committing
const was = new Map(old.a.map((r) => [r[0], r]));
const lost = out.filter((r) => !r[7] && was.get(r[0])?.[7] && (was.get(r[0])[8] || 0) > 0).map((r) => r[0]);
if (addedCodes.length) console.log(`added: ${addedCodes.sort().join(' ')}`);
if (movedCodes.length) console.log(`moved to a new site: ${movedCodes.join(' ')}`);
if (lost.length) console.log(`no flights any more: ${lost.join(' ')}`);
const unknown = ['counts', 'none', 'noWayIn', 'city'].flatMap((k) => Object.keys(notes[k]).filter((c) => !rows.has(c) && k !== 'none').map((c) => `${k}.${c}`));
if (unknown.length) console.log(`notes for codes that are not in the list (nothing done with them): ${unknown.join(' ')}`);
