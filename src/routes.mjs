// Starting routes: two or three tested routes per country (data/routes.json), fitted to a trip's nights, the airports it
// lands at and flies home from, and the month. The planner shows them as route options at once; the traveller's own
// Claude only refines them for what the traveller asked. Plain data in, plain data out.
//
// A route is { id, name, why, scene, sky, stops }. A stop is [place, lat, lon, airport, weight, flags, avoid?]:
// weight is how many nights it deserves relative to the others. Flags: "k" a key stop, one the route's name or line
// promises (a fit that cannot keep every key stop is not offered, rather than offered under a name it no longer
// matches); "c" a core stop (a stretch of the route never skips one at its start, and trimming keeps it); "i" an island
// reached by boat. avoid lists the months (1-12) the stop is poor in; a route left with fewer than two good stops that
// month is not offered.
import DATA from './data/routes.json' with { type: 'json' };
import { airport, km } from './geo.mjs';
import { hopMode, railOnly, onBigIsland } from './hop.mjs';
import { SHORT_TRIP_NIGHTS } from './discover.mjs';

export const ROUTES = DATA;
const GATEWAY_KM = 90;      // a stop this close to the airport the traveller flies from is that airport's stop
const SAME_CITY_KM = 45;    // the airport's own city
export const NIGHTS_PER_STOP = 2.2;
export const MAX_NIGHTS_PER_STOP = 8;
const SHORT_VERSION_NIGHTS = 9;

const stopOf = ([place, lat, lon, iata, w, flags = '', avoid = []]) => ({ place, lat, lon, iata, w, core: flags.includes('c'), key: flags.includes('k'), island: flags.includes('i'), avoid });
export const routesFor = (destId) => (ROUTES[String(destId)] || []).map((r) => ({ ...r, stops: r.stops.map(stopOf) }));

// Islands as the routes know them: a stop marked island anywhere in the data, and the big islands the app drives around
const ISLAND_STOPS = Object.values(ROUTES).flat().flatMap((r) => r.stops).map(stopOf).filter((s) => s.island);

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

const near = (a, b, within = GATEWAY_KM) => (km(a, b) ?? 1e9) <= within;

// The route stop that is the airport's own city: the nearest within reach (Naples for NAP, not the Amalfi Coast beside it)
const cityStop = (a, stops) => stops.filter((s) => near(a, s, SAME_CITY_KM)).sort((p, q) => km(a, p) - km(a, q))[0] || null;

// The airport's own city as a stop. A route stop standing there lends its name and island flag, so Santorini's airport
// is the island stop "Santorini", not the mainland city "Santorini Island".
function gate(a, route) {
  const own = cityStop(a, route.stops) || cityStop(a, ISLAND_STOPS);
  const island = own ? own.island : onBigIsland(a);
  return { place: own?.place || a.city, nights: 1, airport: a.code, lat: a.lat, lon: a.lon, island: !!island };
}

// One candidate: a stretch of the route, in this order, fitted to the nights. Gateways (the airport city, one night) join
// when the stretch does not start or end near the traveller's airports; they cost a night, so fewer stops fit.
function fitStops(kept, { nights, from, to }, route) {
  const gateIn = !near(from, kept[0]), gateOut = !near(to, kept.at(-1));
  const room = nights - (gateIn ? 1 : 0) - (gateOut ? 1 : 0);
  // The stop that is the airport's own city is a day or a night either side, so it takes no share of the stay's pace
  const eff = kept.filter((x) => x !== cityStop(from, kept) && x !== cityStop(to, kept)).length || kept.length;
  if (room < kept.length || (eff > 2 && room < eff * 2 + (kept.length - eff)) || eff > Math.max(2, Math.floor(nights / NIGHTS_PER_STOP))) return null;
  if (kept.length + (gateIn ? 1 : 0) + (gateOut ? 1 : 0) > Math.max(3, nights / 2 + 1)) return null;     // not hurried
  const n = share(kept.map((s) => s.w), room);
  if (Math.max(...n) > MAX_NIGHTS_PER_STOP) return null;                                                // nor stretched thin
  // Nor squeezed: a stop that deserves two nights gets them (the airport city and one-night stops like Aguas Calientes excepted)
  const airportCity = [cityStop(from, kept), cityStop(to, kept)];
  if (kept.some((x, i) => !airportCity.includes(x) && n[i] < Math.min(2, Math.round(x.w)))) return null;
  const out = kept.map((s, i) => ({ place: s.place, nights: n[i], airport: s.iata || undefined, lat: s.lat, lon: s.lon, island: s.island }));
  if (!gateIn && out[0].airport !== from.code) out[0].airport = from.code;
  if (!gateOut && out.at(-1).airport !== to.code) out.at(-1).airport = to.code;
  if (gateIn) out.unshift(gate(from, route));
  if (gateOut) out.push(gate(to, route));
  // The flight home never follows a stay the same day by a train from a place no road reaches (Aguas Calientes)
  const asStops = out.map((s) => ({ ...s, iata: s.airport }));
  const steps = hops(out);
  // A first or last hop from the airport city that is long and not a flight (Milan to Naples by a 7-hour train) is not a start;
  // a ferry over 200 km is no gateway either
  const far = (h) => h.mode !== 'flight' && h.km > (h.mode === 'train' ? 650 : h.mode === 'ferry' ? 200 : 450);
  if ((gateIn && far(steps[0])) || (gateOut && far(steps.at(-1)))) return null;
  // A place only a train reaches (Aguas Calientes) is never where the trip starts or ends, nor a flight's end
  if (railOnly(asStops[0]) || railOnly(asStops.at(-1))) return null;
  if (steps.some((h, i) => h.mode === 'flight' && (railOnly(asStops[i]) || railOnly(asStops[i + 1])))) return null;
  // No place twice but the airport city at both ends; the airport city in the middle (Rome, Naples, Rome) is not offered
  const names = out.map((x) => x.place);
  if (names.some((nm, i) => names.indexOf(nm) !== i && !(i === names.length - 1 && names.indexOf(nm) === 0))) return null;
  const dup = (gateIn && kept.slice(0, -1).includes(cityStop(from, kept)) ? 1 : 0) + (gateOut && kept.slice(1).includes(cityStop(to, kept)) ? 1 : 0);
  if (dup) return null;
  // A flight inside the stretch costs a day of the trip, so the stretch that stays on the ground wins a tie
  const flights = steps.filter((h) => h.mode === 'flight').length;
  return { kept, stops: out, score: kept.reduce((a, s) => a + s.w + (s.key ? 4 : 0), 0) - 1.5 * ((gateIn ? 1 : 0) + (gateOut ? 1 : 0)) - 1.5 * flights };
}

// One route fitted to a trip, or null when the trip is one base or the route does not fit it honestly (a key stop would
// go, or too few good stops are left in the month). arrive/depart are airport codes. A short trip takes a stretch of
// the route, never a gap in the middle that would make a long hop: starting at the route's own start (or after plain stops
// only), or read backwards from where the traveller lands; a stretch never skips a core stop at its start.
export function fitRoute(route, { nights, arrive, depart, month = null }, { relaxed = false } = {}) {
  if (!(nights > SHORT_TRIP_NIGHTS)) return null;
  const from = airport(arrive), to = airport(depart || arrive);
  if (!from || !to) return null;
  const stops = route.stops.filter((s) => !(month && s.avoid.includes(month)));
  if (stops.length < 2) return null;
  const left = route.stops.filter((s) => !stops.includes(s)).map((s) => s.place);
  const keys = stops.filter((s) => s.key);
  if (!relaxed && keys.length < route.stops.filter((s) => s.key).length) return null;
  let best = null;
  for (const [way, dir] of [[0, stops], [1, stops.slice().reverse()]]) {
    for (let a = 0; a < dir.length; a++) {
      if (way === 1 && !near(from, dir[a])) continue;     // the route read backwards starts only where the traveller lands
      if (dir.slice(0, a).some((s) => s.core)) continue;
      for (let b = dir.length; b > a; b--) {
        if (b - a < Math.min(2, dir.length)) break;
        const part = dir.slice(a, b);
        if (!relaxed && !keys.every((k) => part.includes(k))) continue;
        // The stretch as it is, or without its plain middle stops (Hakone between Tokyo and Kyoto) when it is too long
        const plain = part.filter((x, i) => i === 0 || i === part.length - 1 || x.core || x.key);
        for (const cand of plain.length < part.length ? [part, plain] : [part]) {
          const c = fitStops(cand, { nights, from, to }, route);
          if (!c) continue;
          // A short version keeps most of what the name promises: at least two key stops, no more than one gone
          const lost = keys.filter((k) => !c.kept.includes(k));
          if (relaxed && (!lost.length || lost.length > 1 || keys.length - lost.length < 2)) continue;
          if (!best || c.score > best.score) best = Object.assign(c, { lost });
        }
      }
    }
  }
  if (!best) return null;
  const notes = left.length ? [`${left.join(' and ')} left out: not at the best this month.`] : [];
  if (!best.lost.length) return { id: route.id, name: route.name, why: route.why, scene: route.scene, sky: route.sky, stops: best.stops, notes };
  // A short version keeps part of the route's idea, so it is named for what it keeps and says what went
  const kept = keys.filter((k) => !best.lost.includes(k)).map((k) => k.place);
  const name = `Short on time: ${kept.length > 1 ? `${kept.slice(0, -1).join(', ')} and ${kept.at(-1)}` : kept[0]}`;
  return { id: route.id, name, why: `A shorter take on "${route.name}" for ${nights} nights: ${best.lost.map((k) => k.place).join(' and ')} left out.`, scene: route.scene, sky: route.sky, stops: best.stops, notes };
}

// The options for a trip to a country: up to three fitted routes that are really different
export function startingRoutes(destId, trip) {
  const seen = new Set();
  const all = routesFor(destId), strict = all.map((r) => fitRoute(r, trip)).filter(Boolean);
  // Where fewer than two routes fit in full on a trip of up to nine nights (a week in Peru), short versions follow the full ones
  const short = strict.length < 2 && trip.nights <= SHORT_VERSION_NIGHTS ? all.map((r) => fitRoute(r, trip, { relaxed: true })).filter(Boolean) : [];
  return [...strict, ...short].filter((r) => { const k = r.stops.map((x) => x.place).join('>'); return !seen.has(k) && seen.add(k); }).slice(0, 3);
}

// A hop of the route, worked out the way the planner works it out (for tests and the sample summary)
export function hops(stops) {
  return stops.slice(0, -1).map((a, i) => { const b = stops[i + 1], d = km(a, b); return { from: a.place, to: b.place, km: d, mode: hopMode({ ...a, iata: a.airport }, { ...b, iata: b.airport }, d) }; });
}
