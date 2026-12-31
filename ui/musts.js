// The route that follows from the places the traveller kept: the stops already on the route stay, the kept places go
// in where they add the least travel, with more nights where a place fits more of what they want, and the nights
// still add up to what the trip has. Pure: no screen, no network.
const rad = (d) => (d * Math.PI) / 180;
const has = (p) => Number.isFinite(p?.lat) && Number.isFinite(p?.lon);
export function km(a, b) {
  if (!has(a) || !has(b)) return null;
  const x = Math.sin(rad(b.lat - a.lat) / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(rad(b.lon - a.lon) / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.sqrt(x));
}
export const richness = (p) => (p.fit?.length || 0) * 2 + (p.do?.length || 0);
// The nights a place is worth as a stop: two, three when it fits two or more of the traveller's wishes
export const nightsFor = (p) => (p.fit?.length >= 2 ? 3 : 2);
const sum = (list) => list.reduce((n, x) => n + (x.nights || 0), 0);

// How many more places the trip's nights can hold: each new stop needs a night, and every stop already on the route
// that has nights keeps one (the first stop counts even before it has any)
export function mustRoom(stops, total) {
  return Math.max(0, total - Math.max(stops.length ? 1 : 0, stops.filter((x) => x.nights > 0).length));
}

// The order of the places between a start and, when the trip ends at a set place, that end, that travels least: the
// way on to the end counts too, so a round trip does not leave its farthest place for the last day. Up to eight places
// every order is compared; beyond that it is always on to the nearest one left.
export function shortestOrder(start, items, end = null) {
  // a place with no position stays where it is in the list: only the located ones are put in order
  if (items.some((x) => !has(x))) { const put = shortestOrder(start, items.filter(has), end); return items.map((x) => (has(x) ? put.shift() : x)); }
  const d = (a, b) => (a && b ? km(a, b) ?? 0 : 0), n = items.length;
  if (n < 2) return [...items];
  if (n > 8) {
    const left = [...items], out = [];
    for (let at = start || left[0]; left.length; out.push(at)) { left.sort((x, y) => d(at, x) - d(at, y)); at = left.shift(); }
    return out;
  }
  let best = [...items], len = Infinity;
  const used = new Array(n).fill(false), cur = [];
  const go = (at, far) => {
    if (far > len + 1e-6) return;
    // of two orders equally long (a loop either way round), the one that starts with the shorter way
    if (cur.length === n) { const all = far + d(at, end); if (all < len - 1e-6 || (all <= len + 1e-6 && d(start, cur[0]) < d(start, best[0]) - 1e-6)) { len = Math.min(len, all); best = [...cur]; } return; }
    for (let i = 0; i < n; i++) if (!used[i]) { used[i] = true; cur.push(items[i]); go(items[i], far + d(at, items[i])); cur.pop(); used[i] = false; }
  };
  go(start, 0);
  return best;
}

// A one-stop trip that flies home from where it landed, with that closing stop written out (as the builder adds it
// once there is a second stop), so the order of the places between counts the way back
export const withHome = (stops, home) => (home && stops.length === 1 ? [...stops, { ...home, nights: 0 }] : stops);

// stops: the route now; kept: the places to build from; total: the nights the trip has (null when it has none yet).
// Returns the new route. Every stop already on the route stays, in its order: the first is where the trip starts, and
// the last stays last when the trip has flights or ends on a stop with no nights. On a route that is only its start
// (and end) the kept places go in the order that travels least; on a longer one each goes where it adds the least way.
export function routeFromMusts(stops, kept, total, flights = total != null) {
  if (!kept.length) return stops;
  const endFixed = stops.length > 1 && (flights || stops.at(-1).nights === 0);
  const old = stops.map((x) => ({ ...x })), tail = endFixed ? old.pop() : null;
  const fresh = kept.map((p) => ({ p, stop: { place: p.name, nights: nightsFor(p), iata: p.iata || null, lat: p.lat, lon: p.lon, island: !!p.island, region: p.region || null, travel: p.travel || null } }));
  const d = (a, b) => (a && b ? km(a, b) ?? 0 : 0);
  let seq = old;
  if (old.length <= 1) seq = [...old, ...shortestOrder(old[0] || null, fresh.map((q) => q.stop), tail)];
  else for (const { stop } of fresh) {
    let at = seq.length, cost = Infinity;
    for (let i = 1; i <= seq.length; i++) {
      const prev = seq[i - 1], next = seq[i] || tail;
      const c = d(prev, stop) + d(stop, next) - d(prev, next);
      if (c < cost - 1e-6) { cost = c; at = i; }
    }
    seq = [...seq.slice(0, at), stop, ...seq.slice(at)];
  }
  if (total != null) {
    // The kept places' nights come out of the longest stays already there (never below one night each, and two where they
    // land, while every kept place still gets one), then the kept places are shaved or given more so the total is exactly
    // what the trip has
    const mine = fresh.map((q) => q.stop), theirs = [...old, ...(tail ? [tail] : [])];
    const others = theirs.filter((x) => x !== old[0] && x.nights > 0).length, landing = total - others - 2 >= mine.length ? 2 : 1;
    const cut = (list) => { const x = list.filter((m) => m.nights > (m === old[0] ? landing : 1)).sort((a, b) => b.nights - a.nights)[0]; if (!x) return false; x.nights -= 1; return true; };
    let room = total - sum(theirs);
    while (room < sum(mine) && cut(theirs)) room += 1;
    // a kept place gives up a night before a richer one of the same length does, and of two alike the one further down the list
    const shave = () => { const x = [...fresh].reverse().filter((q) => q.stop.nights > 1).sort((a, b) => b.stop.nights - a.stop.nights || richness(a.p) - richness(b.p))[0]; if (!x) return false; x.stop.nights -= 1; return true; };
    while (sum(mine) > Math.max(room, mine.length)) { if (!shave()) break; }
    const rich = [...fresh].sort((a, b) => richness(b.p) - richness(a.p));
    for (let i = 0; sum(mine) < room && rich.length; i++) rich[i % rich.length].stop.nights += 1;
  }
  return [...seq, ...(tail ? [tail] : [])];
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
