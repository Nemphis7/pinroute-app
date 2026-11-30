// The time zone an airport is in, for the countries that have one (and the few islands of Spain and Portugal that don't
// follow the mainland), so a flight in the calendar can leave and land at the right moments. null where it is unsure:
// the calendar then keeps the times as written.
const ZONE = {
  Germany: 'Europe/Berlin', Austria: 'Europe/Vienna', Switzerland: 'Europe/Zurich', Czechia: 'Europe/Prague', 'Czech Republic': 'Europe/Prague',
  Hungary: 'Europe/Budapest', Poland: 'Europe/Warsaw', Belgium: 'Europe/Brussels', Netherlands: 'Europe/Amsterdam', Denmark: 'Europe/Copenhagen',
  Sweden: 'Europe/Stockholm', Norway: 'Europe/Oslo', Italy: 'Europe/Rome', Croatia: 'Europe/Zagreb', Slovenia: 'Europe/Ljubljana',
  Slovakia: 'Europe/Bratislava', Greece: 'Europe/Athens', Turkey: 'Europe/Istanbul', 'United Kingdom': 'Europe/London', Ireland: 'Europe/Dublin',
  France: 'Europe/Paris', Malta: 'Europe/Malta', Finland: 'Europe/Helsinki', Romania: 'Europe/Bucharest', Bulgaria: 'Europe/Sofia',
  Japan: 'Asia/Tokyo', 'South Korea': 'Asia/Seoul', Thailand: 'Asia/Bangkok', Vietnam: 'Asia/Ho_Chi_Minh', Singapore: 'Asia/Singapore',
  China: 'Asia/Shanghai', Taiwan: 'Asia/Taipei', India: 'Asia/Kolkata', 'United Arab Emirates': 'Asia/Dubai', Israel: 'Asia/Jerusalem',
  Egypt: 'Africa/Cairo', Morocco: 'Africa/Casablanca', 'South Africa': 'Africa/Johannesburg', Kenya: 'Africa/Nairobi', Tanzania: 'Africa/Dar_es_Salaam',
  Peru: 'America/Lima', Colombia: 'America/Bogota', Argentina: 'America/Argentina/Buenos_Aires', Cuba: 'America/Havana', 'New Zealand': 'Pacific/Auckland',
};
export function zoneOf(ap) {
  if (!ap) return null;
  if (ap.country === 'Spain') return ap.lon < -13 ? 'Atlantic/Canary' : 'Europe/Madrid';
  if (ap.country === 'Portugal') return ap.lon < -24 ? 'Atlantic/Azores' : 'Europe/Lisbon';
  return ZONE[ap.country] || null;
}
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
