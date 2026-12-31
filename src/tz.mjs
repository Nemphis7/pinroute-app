// The time zone an airport is in, so a flight in the calendar leaves and lands at the right moments wherever it is read.
// zones.json has every airport of airports.json (scripts/build-zones.mjs). null for one it doesn't know: the calendar then
// keeps the times as written.
import { readFileSync } from 'node:fs';

const ZONE = new Map(Object.entries(JSON.parse(readFileSync(new URL('./data/zones.json', import.meta.url), 'utf8'))).flatMap(([zone, codes]) => codes.split(' ').map((c) => [c, zone])));
export const zoneOf = (ap) => ZONE.get(ap?.code) || null;
// "20270305T173000" as a clock on the wall of `zone` → the same moment in UTC, "20270305T163000Z"
export function utcFrom(local, zone) {
  const m = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})$/.exec(local);
  if (!m || !zone) return null;
  const want = Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]);
  const fmt = new Intl.DateTimeFormat('en-US', { timeZone: zone, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric' });
  const wall = (t) => { const p = Object.fromEntries(fmt.formatToParts(new Date(t)).map((x) => [x.type, +x.value])); return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second); };
  let t = want;
  for (let i = 0; i < 2; i++) t = want - (wall(t) - t);
  return new Date(t).toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z');
}
