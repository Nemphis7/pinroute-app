// The route that follows from the places the traveller kept: the stop the trip starts at (and where it ends) stay, the
// kept places go in between in the order that travels least, with more nights where a place fits more of what they
// want, and with set flights the nights still add up to what the flights leave. Pure: no screen, no network.
const rad = (d) => (d * Math.PI) / 180;
const has = (p) => Number.isFinite(p?.lat) && Number.isFinite(p?.lon);
function km(a, b) {
  if (!has(a) || !has(b)) return null;
  const x = Math.sin(rad(b.lat - a.lat) / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(rad(b.lon - a.lon) / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.sqrt(x));
}
export const richness = (p) => (p.fit?.length || 0) * 2 + (p.do?.length || 0);
export const nightsFor = (p) => (p.fit?.length >= 2 ? 3 : 2);
const sum = (list) => list.reduce((n, x) => n + (x.nights || 0), 0);

// How many places the nights the flights leave can hold: each new stop needs a night, the first and a stop that has
// nights (not a closing one) keep one
export function mustRoom(stops, total, free = false) {
  const first = stops.length ? 1 : 0, endFixed = stops.length > 1 && (!free || stops.at(-1).nights === 0);
  return Math.max(0, total - first - (endFixed && stops.at(-1).nights > 0 ? 1 : 0));
}

// stops: the route now; kept: the places to build from; total: the nights the flights leave (null without flights).
// Returns the new route. The first stop is where the trip starts and stays; the last stays when the trip has flights
// or ends on a stop with no nights.
export function routeFromMusts(stops, kept, total, flights = total != null) {
  if (!kept.length) return stops;
  const first = stops.length ? 1 : 0;
  const endFixed = stops.length > 1 && (flights || stops.at(-1).nights === 0);
  const head = stops.slice(0, first).map((x) => ({ ...x })), tail = stops.slice(endFixed ? -1 : stops.length).map((x) => ({ ...x }));
  const left = kept.map((p) => ({ p, stop: { place: p.name, nights: nightsFor(p), iata: p.iata || null, lat: p.lat, lon: p.lon, island: !!p.island, region: p.region || null } }));
  const order = [];
  let at = head.at(-1) || null;
  while (left.length) {
    let best = 0;
    if (at) { let d = Infinity; left.forEach((q, i) => { const k = km(at, q.stop) ?? 0; if (k < d) { d = k; best = i; } }); }
    const [q] = left.splice(best, 1); order.push(q); at = q.stop;
  }
  if (total != null) {
    // The kept places' nights come out of the stays already there (never below one night each), then the kept places
    // are shaved or given more so the total is exactly what the flights leave
    const cut = (list) => { const x = list.filter((m) => m.nights > 1).sort((a, b) => b.nights - a.nights)[0]; if (!x) return false; x.nights -= 1; return true; };
    let room = total - sum(head) - sum(tail);
    const want = () => sum(order.map((q) => q.stop));
    while (room < want() && (cut(head) || cut(tail))) room += 1;
    while (want() > Math.max(room, order.length)) { if (!cut(order.map((q) => q.stop))) break; }
    const rich = [...order].sort((a, b) => richness(b.p) - richness(a.p));
    for (let i = 0; want() < room && rich.length; i++) rich[i % rich.length].stop.nights += 1;
  }
  return [...head, ...order.map((q) => q.stop), ...tail];
}

// The pins that belong in the first look at the builder's map: not the ones far from the rest (the Azores and Madeira on a
// Portugal trip would shrink the mainland to a corner). A pin near a stop always counts; the others are still there to
// pan or zoom out to.
export function nearPins(places, stops) {
  const list = places.filter(has);
  if (list.length < 4) return list;
  const mid = (k) => list.map((p) => p[k]).sort((a, b) => a - b)[Math.floor(list.length / 2)];
  const c = { lat: mid('lat'), lon: mid('lon') };
  const d = list.map((p) => km(c, p)), spread = [...d].sort((a, b) => a - b)[Math.floor(d.length / 2)];
  const reach = Math.max(800, spread * 3);
  // A far pin stays when it belongs to a group of real size (a second country), not when it is one of a few strays
  const group = (p) => list.filter((q) => km(p, q) <= 800).length >= list.length / 4;
  return list.filter((p, i) => d[i] <= reach || stops.some((x) => has(x) && km(x, p) <= reach / 2) || group(p));
}

// A place worth a must-see is within reach of the trip: a bit of travel is fine, a far-off island or region is not. A big
// country's own far corners stay (Cairns from Sydney): they are not strays among the places the trip offers.
export function reachable(p, stops, places = [], within = 900) {
  const at = stops.filter(has);
  return !at.length || at.some((x) => km(x, p) <= within) || nearPins(places, stops).includes(p);
}

// How far the last stop, where the flight home leaves, is from the one before it (null when too short to matter or unknown)
export function wayBack(prev, last, from = 150) {
  if (!last || last.nights !== 0) return null;
  const d = km(prev, last);
  return d != null && d >= from ? d : null;
}
