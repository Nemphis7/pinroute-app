// Writes src/data/zones.json: the time zone of every airport in airports.json, for src/tz.mjs. Run it again after
// build-airports.mjs. It needs a public-domain (CC0) lookup from a position to its zone, which the server itself does not:
//   npm i --no-save @photostructure/tz-lookup && node scripts/build-zones.mjs
import { readFileSync, writeFileSync } from 'node:fs';
import tz from '@photostructure/tz-lookup';

const file = (f) => new URL(`../src/data/${f}`, import.meta.url);
const air = JSON.parse(readFileSync(file('airports.json'), 'utf8')).a.map(([code, , , cc, lat, lon]) => ({ code, cc, lat, lon }));
const name = (zone) => new Intl.DateTimeFormat('en', { timeZone: zone }).resolvedOptions().timeZone;
// The zones each country has. An airport beside a border can come out in the neighbour's: it takes the one of the nearest
// airport of its own country
const zonesIn = (l) => l.getTimeZones?.() || l.timeZones || [];
const own = new Map();
const zonesOf = (cc) => { if (!own.has(cc)) own.set(cc, new Set(zonesIn(new Intl.Locale(`und-${cc}`)).map(name))); return own.get(cc); };
for (const a of air) { a.zone = a.cc === 'CN' ? 'Asia/Shanghai' : tz(a.lat, a.lon); a.sure = !zonesOf(a.cc).size || zonesOf(a.cc).has(name(a.zone)); }   // all of China keeps Beijing's time
const far = (a, b) => (a.lat - b.lat) ** 2 + ((a.lon - b.lon) * Math.cos((a.lat * Math.PI) / 180)) ** 2;
const moved = [];
for (const a of air.filter((x) => !x.sure)) {
  const near = air.filter((b) => b.cc === a.cc && b.sure).sort((b, c) => far(a, b) - far(a, c))[0], zone = near?.zone || [...zonesOf(a.cc)][0];
  if (zone !== a.zone) moved.push(`${a.code} ${a.zone} → ${zone}`);
  a.zone = zone;
}
const by = new Map();
for (const a of air) by.set(a.zone, [...(by.get(a.zone) || []), a.code]);
writeFileSync(file('zones.json'), `{\n${[...by].sort(([a], [b]) => a.localeCompare(b)).map(([zone, codes]) => `${JSON.stringify(zone)}:${JSON.stringify(codes.sort().join(' '))}`).join(',\n')}\n}\n`);
console.log(`${air.length} airports in ${by.size} zones; beside a border: ${moved.join(', ')}`);
