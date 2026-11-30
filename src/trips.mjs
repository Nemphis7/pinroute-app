// Dates and legs of a trip, worked out the same way Pinroute does.
import { airport, km } from './geo.mjs';
import { hopMode } from './hop.mjs';

export const addDays = (iso, n) => {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};

// Each stop with its arrival and departure dates
export function schedule(trip) {
  let day = trip.start;
  return trip.stops.map((s, i) => {
    const row = { i, ...s, arrive: day, depart: addDays(day, s.nights) };
    day = row.depart;
    return row;
  });
}

// Flights worth searching: home → first stop, between stops that are far apart and have different airports, last stop → home.
// Short hops (under 250 km, or the same airport) are left to road and ferry, as in Pinroute: a ferry when either end is
// an island; hops on a fast rail network (Japan, Europe) are trains up to about 800 km (hopMode in hop.mjs). `after` is
// the index of the stop the leg leaves from (-1 for the flight out).
// A train, ferry or drive into the last stop on the day the flight home leaves (that stop has no nights), more than an hour's
// travel away is marked `tight`: the trip there takes the morning of the flight, so the planner and Claude say so.
export const TIGHT_KM = 80;
export function legs(trip) {
  const rows = schedule(trip), out = [];
  const home = trip.home ? airport(trip.home) : null;
  if (home && rows[0]?.iata && rows[0].iata !== home.code) {
    out.push({ key: `out|${home.code}|${rows[0].iata}|${trip.start}`, kind: 'out', mode: 'flight', after: -1, from: home.code, to: rows[0].iata, fromName: home.city, toName: rows[0].place, date: trip.start });
  }
  for (let i = 0; i < rows.length - 1; i++) {
    const a = rows[i], b = rows[i + 1];
    const dist = km(a, b);
    const mode = hopMode(a, b, dist);
    const tight = !!home && mode !== 'flight' && i === rows.length - 2 && !b.nights && b.iata !== home.code && (dist == null || dist >= TIGHT_KM);
    out.push({ key: `leg|${a.iata || a.place}|${b.iata || b.place}|${a.depart}`, kind: mode === 'flight' ? 'flight' : 'ground', mode, after: i, from: a.iata, to: b.iata, fromName: a.place, toName: b.place, date: a.depart, km: dist, ...(tight && { tight: true }) });
  }
  const last = rows[rows.length - 1];
  if (home && last?.iata && last.iata !== home.code) {
    out.push({ key: `home|${last.iata}|${home.code}|${last.depart}`, kind: 'home', mode: 'flight', after: rows.length - 1, from: last.iata, to: home.code, fromName: last.place, toName: home.city, date: last.depart });
  }
  return out;
}

// A leg without the date: the same hop keeps this when nights change and its date moves
export const legRoute = (key) => String(key).split('|').slice(0, 3).join('|');

export const endDate = (trip) => {
  const rows = schedule(trip);
  return rows.length ? rows[rows.length - 1].depart : trip.start;
};
