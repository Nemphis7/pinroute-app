// Starting routes: two or three tested routes per country (data/routes.json), fitted to a trip's nights, the airports it
// lands at and flies home from, and the month. The planner shows them as route options at once; the traveller's own
// Claude only refines them for what the traveller asked. Plain data in, plain data out.
//
// A route is { id, name, why, scene, sky, stops }. A stop is [place, lat, lon, airport, weight, flags, avoid?]:
// weight is how many nights it deserves relative to the others, flags "c" is a core stop (kept longest when the trip is
// short) and "i" an island reached by boat, avoid lists the months (1-12) the stop is poor in.
import DATA from './data/routes.json' with { type: 'json' };
import { airport, km } from './geo.mjs';
import { hopMode } from './hop.mjs';
import { SHORT_TRIP_NIGHTS } from './discover.mjs';

export const ROUTES = DATA;
const GATEWAY_KM = 90;      // a stop this close to the airport the traveller flies from is that airport's stop
export const NIGHTS_PER_STOP = 2.5;

const stopOf = ([place, lat, lon, iata, w, flags = '', avoid = []]) => ({ place, lat, lon, iata, w, core: flags.includes('c'), key: flags.includes('k'), island: flags.includes('i'), avoid });
export const routesFor = (destId) => (ROUTES[String(destId)] || []).map((r) => ({ ...r, stops: r.stops.map(stopOf) }));

// Whole nights from weights, at least one each, the most to the biggest weight
function share(weights, total) {
  const sum = weights.reduce((a, b) => a + b, 0), base = weights.map(() => 1);
  let left = total - weights.length;
  const want = weights.map((w) => (w / sum) * total);
  while (left > 0) {
    let best = 0;
    weights.forEach((_, i) => { if (want[i] - base[i] > want[best] - base[best]) best = i; });
    base[best] += 1; left -= 1;
  }
  return base;
}

const near = (a, b) => (km(a, b) ?? 1e9) <= GATEWAY_KM;

// One candidate: a stretch of the route, in this order, fitted to the nights. Gateways (the airport city, one night) join
// when the stretch does not start or end near the traveller's airports; they cost a night, so fewer stops fit.
function fitStops(kept, { nights, from, to }) {
  const gateIn = !near(from, kept[0]), gateOut = !near(to, kept.at(-1));
  const room = nights - (gateIn ? 1 : 0) - (gateOut ? 1 : 0);
  if (room < kept.length || (kept.length > 2 && room < kept.length * 2) || kept.length > Math.max(2, Math.floor(room / NIGHTS_PER_STOP))) return null;
  if (kept.length + (gateIn ? 1 : 0) + (gateOut ? 1 : 0) > Math.max(3, nights / 2 + 1)) return null;     // not hurried
  const n = share(kept.map((s) => s.w), room);
  const out = kept.map((s, i) => ({ place: s.place, nights: n[i], airport: s.iata || undefined, lat: s.lat, lon: s.lon, island: s.island }));
  if (!gateIn && out[0].airport !== from.code) out[0].airport = from.code;
  if (!gateOut && out.at(-1).airport !== to.code) out.at(-1).airport = to.code;
  const gate = (a) => ({ place: a.city, nights: 1, airport: a.code, lat: a.lat, lon: a.lon, island: false });
  if (gateIn) out.unshift(gate(from));
  if (gateOut) out.push(gate(to));
  // A flight inside the stretch costs a day of the trip, so the stretch that stays on the ground wins a tie
  // The airport city joining the route as a stop when the route already passes through it in the middle (Rome, Naples, Rome) is a worse fit; back to the first stop is fine
  const dup = (gateIn && kept.slice(0, -1).some((x) => near(from, x)) ? 4 : 0) + (gateOut && kept.slice(1).some((x) => near(to, x)) ? 4 : 0);
  const flights = hops(out).filter((h) => h.mode === 'flight').length;
  return { stops: out, score: kept.reduce((a, s) => a + s.w + (s.key ? 4 : 0), 0) - 1.5 * ((gateIn ? 1 : 0) + (gateOut ? 1 : 0)) - 1.5 * flights - dup };
}

// One route fitted to a trip, or null when the trip is one base. arrive/depart are airport codes. A short trip takes a
// stretch of the route (never a gap in the middle, which would make a long hop): starting at the route's own start or
// where the traveller lands when that is on the route, either way round, and the stretch that keeps the most of it wins. Stops poor in the trip's
// month are left out first.
export function fitRoute(route, { nights, arrive, depart, month = null }) {
  if (!(nights > SHORT_TRIP_NIGHTS)) return null;
  const from = airport(arrive), to = airport(depart || arrive);
  if (!from || !to) return null;
  const good = route.stops.filter((s) => !(month && s.avoid.includes(month)));
  const left = route.stops.filter((s) => !good.includes(s)).map((s) => s.place);
  const stops = good.length >= 2 ? good : route.stops;
  let best = null;
  for (const [way, dir] of [[0, stops], [1, stops.slice().reverse()]]) {
    for (let a = 0; a < dir.length; a++) {
      if ((a > 0 || way === 1) && !near(from, dir[a])) continue;     // only the route's own start can be far from the airport
      for (let b = dir.length; b > a; b--) {
        if (b - a < Math.min(2, dir.length)) break;
        const part = dir.slice(a, b);
        // The stretch as it is, or without its plain middle stops (Hakone between Tokyo and Kyoto) when it is too long
        const plain = part.filter((x, i) => i === 0 || i === part.length - 1 || x.core || x.key);
        for (const cand of plain.length < part.length ? [part, plain] : [part]) {
          const c = fitStops(cand, { nights, from, to });
          if (c && (!best || c.score > best.score)) best = c;
        }
      }
    }
  }
  if (!best) return null;
  const notes = good.length >= 2 && left.length ? [`${left.join(' and ')} left out: not at the best this month.`] : [];
  return { id: route.id, name: route.name, why: route.why, scene: route.scene, sky: route.sky, stops: best.stops, notes };
}

// The options for a trip to a country: up to three fitted routes that are really different
export function startingRoutes(destId, trip) {
  const seen = new Set();
  return routesFor(destId).map((r) => fitRoute(r, trip)).filter(Boolean).filter((r) => { const k = r.stops.map((x) => x.place).join('>'); return !seen.has(k) && seen.add(k); }).slice(0, 3);
}

// A hop of the route, worked out the way the planner works it out (for tests and the sample summary)
export function hops(stops) {
  return stops.slice(0, -1).map((a, i) => { const b = stops[i + 1], d = km(a, b); return { from: a.place, to: b.place, km: d, mode: hopMode({ ...a, iata: a.airport }, { ...b, iata: b.airport }, d) }; });
}
