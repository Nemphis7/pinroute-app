// Checks the place seeds (scripts/seeds/*.json and place-seeds.json) before photos are fetched: known airports near the
// place, text of the right size, no duplicates. Run: node scripts/check-seeds.mjs [CC ...]
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { airport, countryOf, km } from '../src/geo.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const seeds = JSON.parse(readFileSync(join(root, 'scripts/place-seeds.json'), 'utf8'));
const dir = join(root, 'scripts/seeds');
if (existsSync(dir)) for (const f of readdirSync(dir).filter((n) => n.endsWith('.json')).sort()) Object.assign(seeds, JSON.parse(readFileSync(join(dir, f), 'utf8')));
const extraDir = join(root, 'scripts/seeds-extra'), EXTRA = new Set();
if (existsSync(extraDir)) for (const f of readdirSync(extraDir).filter((n) => n.endsWith('.json')).sort()) for (const [cc, rows] of Object.entries(JSON.parse(readFileSync(join(extraDir, f), 'utf8')))) { seeds[cc] = (seeds[cc] || []).concat(rows); for (const r of rows) EXTRA.add(r); }
const BUILT = JSON.parse(readFileSync(join(root, 'src/data/places.json'), 'utf8'));
const only = process.argv.slice(2).map((s) => s.toUpperCase());
const FIRST = new Set(['JP', 'IT', 'GR', 'PE', 'TH']);   // the first five countries have their coordinates already
let bad = 0, total = 0;
const say = (cc, name, msg) => { bad += 1; console.log(`${cc} ${name}: ${msg}`); };
for (const [cc, list] of Object.entries(seeds)) {
  if (only.length && !only.includes(cc)) continue;
  const names = new Set();
  for (const e of list) {
    total += 1;
    const [titles, name, iata, region, island, kind, why, doing, given] = e;
    if (e.length < 8 || typeof name !== 'string') { say(cc, String(name) || '?', 'too few fields or the name is not a string'); continue; }
    if (names.has(name)) say(cc, name, 'twice'); names.add(name);
    if (EXTRA.has(e)) {   // a top-up must be new: not within 5 km of a place the country already has (its own built row, same name, is fine)
      if (!Array.isArray(given) || !given.every(Number.isFinite)) say(cc, name, 'needs approximate [lat, lon]');
      else if (!(BUILT[cc] || []).some((b) => b[0] === name) && (BUILT[cc] || []).some((b) => km({ lat: given[0], lon: given[1] }, { lat: b[1], lon: b[2] }) < 5)) say(cc, name, 'is within 5 km of a place the country already has');
    }
    if (iata != null) {
      const a = airport(iata);
      if (!a) say(cc, name, `airport ${iata} is not known to the app`);
      else if (given && km({ lat: given[0], lon: given[1] }, a) > 450) say(cc, name, `${iata} is ${Math.round(km({ lat: given[0], lon: given[1] }, a))} km away`);
      else if (countryOf(iata) !== cc) say(cc, name, `airport ${iata} is in ${countryOf(iata)}`);
    }
    if ([].concat(titles).some((t) => typeof t !== 'string' || /\s/.test(t))) say(cc, name, 'wikipedia titles are page names with underscores, a string or an array of them');
    if (![0, 1].includes(island)) say(cc, name, 'island is 0 or 1');
    if (!['c', 's'].includes(kind)) say(cc, name, 'kind is c or s');
    if (why == null && doing == null && FIRST.has(cc) && !EXTRA.has(e)) continue;   // their text is in places.json already
    if (typeof why !== 'string' || why.length < 25 || why.length > 150) say(cc, name, `why has ${why?.length} characters (25 to 150)`);
    if (!Array.isArray(doing) || doing.length < 2 || doing.length > 3 || doing.some((d) => d.length < 8 || d.length > 80)) say(cc, name, 'two or three things to do of 8 to 80 characters');
    if ((!FIRST.has(cc) || EXTRA.has(e)) && (!Array.isArray(given) || !given.every(Number.isFinite))) say(cc, name, 'needs approximate [lat, lon]');
  }
}
console.log(`${total} places checked, ${bad} problems`);
process.exitCode = bad ? 1 : 0;
