// What kind of page a link opens, by its address alone, so the planner can count hotel, tour, flight, ferry or train, and eSIM links anonymously
// (only the kind is sent to the server, never the address). Partner links (tp.media and the like) carry the real address in
// their `u` or `url` part. Anything else (maps, photo pages, help, calendars) is no kind and is not counted.
const HOTEL = /(^|\.)(booking\.com|agoda\.com|hotels\.com)$/;
const TOUR = /(^|\.)(viator\.com|getyourguide\.com|klook\.com|civitatis\.com|tripadvisor\.[a-z.]+|tiqets\.com)$/;
const FLIGHT = /(^|\.)(kiwi\.com|edreams\.[a-z.]+|lastminute\.com|aviasales\.[a-z.]+)$/;
const GROUND = /(^|\.)(omio\.com|12go\.asia|ferryhopper\.com|busbud\.com|perurail\.com|incarail\.com|rome2rio\.com)$/;
const ESIM = /(^|\.)(airalo\.com|saily\.com)$/;
const PARTNER = /(^|\.)(tp\.media|travelpayouts\.com|tpk\.lv|tpo\.mx|tp\.st)$/;

export function linkKind(url, depth = 0) {
  let u;
  try { u = new URL(url); } catch { return null; }
  if (!/^https?:$/.test(u.protocol)) return null;
  const host = u.hostname.toLowerCase();
  if (PARTNER.test(host) && depth < 2) {
    const inner = u.searchParams.get('u') || u.searchParams.get('url');
    return inner ? linkKind(inner, depth + 1) : null;
  }
  const path = u.pathname;
  if (/(^|\.)(trip\.com|expedia\.[a-z.]+)$/.test(host)) return /things-to-do|attraction|activit/i.test(path) ? 'tour' : /hotel/i.test(path) ? 'hotel' : 'flight';
  if (HOTEL.test(host)) return 'hotel';
  if (TOUR.test(host)) return /hotel/i.test(path) ? 'hotel' : 'tour';
  if (FLIGHT.test(host)) return 'flight';
  if (GROUND.test(host)) return 'ground';
  if (ESIM.test(host)) return 'esim';
  return null;
}
