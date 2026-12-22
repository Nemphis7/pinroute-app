// Dates and legs of a trip, worked out the same way Got a Plan does.
import { airport, km } from './geo.mjs';
import { overLand } from './map.mjs';
import { hopMode, railOnly, overlandMode, driveMinutes, drivable } from './hop.mjs';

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
// Short hops (under 250 km, or the same airport) are left to road and ferry, as in Got a Plan: a ferry when either end is
// an island; hops on a fast rail network (Japan, Europe) are trains up to about 800 km (hopMode in hop.mjs). `after` is
// the index of the stop the leg leaves from (-1 for the flight out).
// A train, ferry or drive into the last stop on the day the flight home leaves (that stop has no nights), more than an hour's
// travel away is marked `tight`: the trip there takes the morning of the flight, so the planner and Claude say so.
export const TIGHT_KM = 80;
// A flight between two stops that is about an hour in the air: with the ride to and from each airport, the ground way
// (train, bus, boat or drive) is often as quick, so Claude offers it too (see shortNote in app.mjs).
export const SHORT_FLIGHT_KM = 300;
// A flight from or to a stop far from its airport (Paracas uses Lima's, 230 km away) or one no road reaches: the ride
// between the stop and the airport, on the day of the flight, so the planner and Claude don't hide it behind "Fly".
export const ACCESS_KM = 60;
function access(stop, code, side) {
  const ap = code && airport(code);
  if (!stop || !ap || !Number.isFinite(stop.lat) || !Number.isFinite(ap.lat)) return null;
  const d = km(stop, ap), rail = railOnly(stop);
  if (!rail && (d == null || d < ACCESS_KM)) return null;
  return { side, by: rail ? 'train' : 'road', km: d == null ? null : Math.round(d), place: stop.place, code: ap.code, city: ap.city };
}
const withAccess = (leg, a, b) => {
  const list = [access(a, leg.from, 'from'), access(b, leg.to, 'to')].filter(Boolean);
  return list.length ? { ...leg, access: list } : leg;
};
// The country a stop is in, and whether two stops are a drive apart over land in one country (see drivable in hop.mjs)
const nation = (s) => (s.placeId ? 'Thailand' : (s.iata && airport(s.iata)?.country) || s.region || null);
export const byLand = (a, b) => !!nation(a) && nation(a) === nation(b) && overLand(a, b);
// How the traveller travels (trip.there, trip.around): getting there and back, and getting around between the places
// they stay. "fly", "car" or "train" there (train or bus); "car" or "public" around. A trip set with self_drive alone
// (before these existed) drives both ways. Unsaid, each leg follows the map (hopMode).
export const carThere = (trip) => (trip.there ? trip.there === 'car' : !!trip.selfDrive);
export const carAround = (trip) => (trip.around ? trip.around === 'car' : !!trip.selfDrive);
// A home airport this close to the first or last stop is the trip's own start and end, not a flight away: Köln with
// Cologne's airport as home, or with Düsseldorf's as its own (the busiest airport within reach is a stop's airport)
export const HOME_NEAR_KM = 100;
export function legs(trip) {
  const rows = schedule(trip), out = [];
  const home = trip.home ? airport(trip.home) : null;
  const first = rows[0], last = rows[rows.length - 1];
  const far = (s) => !!home && !!s?.iata && s.iata !== home.code && !(Number.isFinite(s.lat) && Number.isFinite(home.lat) && km(s, home) < HOME_NEAR_KM);
  // Getting there and back from the home airport: a flight, unless the traveller drives or takes the train there
  const ground = trip.there === 'car' || trip.there === 'train';
  const fromHome = home ? { place: home.city, iata: home.code, lat: home.lat, lon: home.lon } : null;
  const homeLeg = (a, b, date, after, kind) => {
    const dist = km(a, b), base = trip.there === 'train' ? overlandMode(a, b, dist) : hopMode(a, b, dist) === 'flight' ? overlandMode(a, b, dist) : hopMode(a, b, dist);
    const drive = trip.there === 'car' && drivable(a, b, dist, base, byLand);
    const mode = drive ? 'road' : base;
    return { key: `leg|${a.iata || a.place}|${b.iata || b.place}|${date}`, kind: 'ground', mode, after, from: a.iata, to: b.iata, fromName: a.place, toName: b.place, date, km: dist, way: kind,
      ...(mode === 'road' && dist != null && { minutes: driveMinutes(dist) }), ...(drive && { selfDrive: true }) };
  };
  const outFlight = far(first) && !ground, homeFlight = far(last) && !ground;
  if (far(first) && ground) out.push(homeLeg(fromHome, first, trip.start, -1, 'there'));
  else if (outFlight) {
    out.push(withAccess({ key: `out|${home.code}|${first.iata}|${trip.start}`, kind: 'out', mode: 'flight', after: -1, from: home.code, to: first.iata, fromName: home.city, toName: first.place, date: trip.start }, null, first));
  }
  const now = new Set(rows.slice(0, -1).map((a, i) => `leg|${a.iata || a.place}|${rows[i + 1].iata || rows[i + 1].place}|${a.depart}`));
  // With no flight from home and no fare, a trip that starts or ends at a 0-night place (their home town: Munich 0,
  // Vienna 2, Munich 0) gets there and back on its first and last leg; every other leg is getting around
  const own = !trip.ticket && !outFlight && !homeFlight && !(ground && (far(first) || far(last)));
  for (let i = 0; i < rows.length - 1; i++) {
    const a = rows[i], b = rows[i + 1];
    const dist = km(a, b);
    const route = `leg|${a.iata || a.place}|${b.iata || b.place}`;
    const key = `leg|${a.iata || a.place}|${b.iata || b.place}|${a.depart}`;
    const way = own && ((i === 0 && !a.nights) || (i === rows.length - 2 && !b.nights)) ? 'there' : 'around';
    const car = way === 'there' ? carThere(trip) : carAround(trip);
    // How the traveller set this hop (trip.modes, by hop): true moved a long leg Got a Plan would fly to the ground (train,
    // ferry or road); 'fly' keeps a flight on a trip they drive
    const pin = trip.modes?.[route];
    // Getting there by train or plane: the first and last leg go that way where they can (a flight needs an airport at
    // both ends and some distance)
    const fly = a.iata && b.iata && a.iata !== b.iata && (dist == null || dist >= 250);
    const base = pin === true || (way === 'there' && trip.there === 'train') ? overlandMode(a, b, dist)
      : (pin === 'fly' || (way === 'there' && trip.there === 'fly')) && fly ? 'flight' : hopMode(a, b, dist);
    // Driving themselves (own or rental car): every hop the car can make is a drive, a train or flight leg too (drivable in
    // hop.mjs), except one they fly, a flight chosen for it, or a booking marked for it while it wasn't a drive. On any
    // date of the hop: a flight chosen before the dates moved stays a flight to move, not a drive
    // (an entry on a key no longer on the route, between the same two places: stops can share an airport code)
    const fold = (x) => String(x).normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toLowerCase();
    const ofLeg = (m) => Object.entries(m || {}).filter(([k]) => k === key || (!now.has(k) && legRoute(k) === route
      && (!trip.choices?.[k]?.names || (fold(trip.choices[k].names[0]) === fold(a.place) && fold(trip.choices[k].names[1]) === fold(b.place))))).map(([, v]) => v);
    const held = (base === 'flight' && ofLeg(trip.choices).some((c) => !c.ride)) || ofLeg(trip.marks).some((m) => m.booked && !m.drive);
    const drive = car && pin !== 'fly' && !held && drivable(a, b, dist, base, byLand);
    const mode = drive ? 'road' : base;
    const tight = homeFlight && mode !== 'flight' && i === rows.length - 2 && !b.nights && (dist == null || dist >= TIGHT_KM);
    const leg = { key, kind: mode === 'flight' ? 'flight' : 'ground', mode, after: i, from: a.iata, to: b.iata, fromName: a.place, toName: b.place, date: a.depart, km: dist, ...(way === 'there' && { way }), ...(tight && { tight: true }), ...(mode === 'flight' && dist != null && dist < SHORT_FLIGHT_KM && !a.island && !b.island && overlandMode(a, b, dist) !== 'ferry' && { shortFlight: true }),
      ...(mode === 'road' && dist != null && { minutes: driveMinutes(dist) }), ...(drive && { selfDrive: true }),
      // a ground leg the car could make while this part of the trip isn't driven yet: the planner offers to drive it
      ...(!car && mode !== 'flight' && drivable(a, b, dist, mode, byLand) && { drivable: true }),
      // overland: a ground leg Got a Plan would fly, which can be flown again in one tap
      ...((pin === true || (drive && base === 'flight') || (mode !== 'flight' && way === 'there' && trip.there === 'train' && hopMode(a, b, dist) === 'flight')) && { overland: true }) };
    out.push(mode === 'flight' ? withAccess(leg, a, b) : leg);
  }
  if (far(last) && ground) out.push(homeLeg({ place: last.place, iata: last.iata, lat: last.lat, lon: last.lon, island: last.island }, fromHome, last.depart, rows.length - 1, 'there'));
  else if (homeFlight) {
    out.push(withAccess({ key: `home|${last.iata}|${home.code}|${last.depart}`, kind: 'home', mode: 'flight', after: rows.length - 1, from: last.iata, to: home.code, fromName: last.place, toName: home.city, date: last.depart }, last, null));
  }
  return out;
}

// A leg without the date: the same hop keeps this when nights change and its date moves
export const legRoute = (key) => String(key).split('|').slice(0, 3).join('|');

// What was saved for a leg before its date moved (a flight, a ride or its options, kept by leg key), matched to the leg
// it belongs to now: current leg key → the old key. Island hops can share airport codes (Koh Phi Phi, Koh Lanta and
// Ao Nang are all KBV), so a key only matches a leg of the same hop that has nothing saved, and each old key goes to
// the nearest such leg by date. A key of a leg still on the route is never taken for another.
export function movedKeys(saved, list) {
  const now = new Set(list.map((l) => l.key)), out = new Map();
  const days = (a, b) => Math.abs(Date.parse(`${a}T00:00:00Z`) - Date.parse(`${b}T00:00:00Z`));
  const old = Object.keys(saved || {}).filter((k) => !now.has(k)).sort((a, b) => a.split('|')[3].localeCompare(b.split('|')[3]));
  for (const k of old) {
    // Islands share airport codes, so a pick that knows its two places only follows a leg between those places
    const fold = (x) => String(x).normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toLowerCase(), same = (a, b) => fold(a) === fold(b), nm = saved[k]?.names;
    const free = list.filter((l) => !saved[l.key] && !out.has(l.key) && legRoute(l.key) === legRoute(k) && (!nm || (same(nm[0], l.fromName) && same(nm[1], l.toName))));
    const near = free.sort((a, b) => days(a.date, k.split('|')[3]) - days(b.date, k.split('|')[3]))[0];
    if (near) out.set(near.key, k);
  }
  return out;
}
// Saved entries without the one for this leg and the one left on its old date, the others kept
export function withoutLeg(saved, list, key) {
  const was = movedKeys(saved, list).get(key);
  return Object.fromEntries(Object.entries(saved || {}).filter(([k]) => k !== key && k !== was));
}

export const endDate = (trip) => {
  const rows = schedule(trip);
  return rows.length ? rows[rows.length - 1].depart : trip.start;
};
