// Dates and legs of a trip, worked out the same way Got a Plan does.
import { airport, km, nameKey, placeKey, oldPlaceKey, onePlace } from './geo.mjs';
import { plainLetters } from './letters.mjs';
import { landWay } from './landway.mjs';
import { nationOf as nation, overWater } from './land.mjs';
import { hopMode, sameIsland, railOnly, overlandMode, drivable, carFerry, groundThere, couldFly, flownThen, worthFlying, LONG_WAY } from './hop.mjs';
import { driveMinutes, travelOf } from './roads.mjs';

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
// Two names of one place: the same key, or one leaves out what the other also says in another script ("Kyoto" is 京都 (Kyoto)).
// Two that both say something there are two places, like 札幌 (Hokkaido) and 小樽 (Hokkaido)
const sameName = (a, b) => nameKey(a) === nameKey(b) || (placeKey(a) === placeKey(b) && [a, b].some((x) => nameKey(x) === placeKey(x)));
// The stops a place named in words is: the ones written so (capitals and outer spaces don't count), else the ones with the
// same key ("Zurich" is the stop Zürich). San José and San Jose on one trip stay two
export function stopsNamed(stops, name) {
  const low = (x) => String(x).trim().toLowerCase(), key = nameKey(name), same = stops.filter((s) => low(s.place) === low(name));
  return same.length || !key ? same : stops.filter((s) => sameName(s.place, name));
}
// What is kept on a trip under a place's name as it is written: hotels, hotel options, tours, hotel wishes, the area to stay in
const keptUnder = (trip, place) => [trip.stays, trip.stayOptions].some((o) => Object.keys(o || {}).some((k) => k.split('|')[1] === place))
  || Object.values(trip.activities || {}).some((a) => a.place === place) || [trip.placePrefs, trip.stayAreas].some((o) => Object.hasOwn(o || {}, place));
// The name a stop of a new route goes by. A place already on the trip keeps the trip's spelling of it ("hoi an" and "Hội An"
// are its stop Hoi An), as its hotel, tours and wishes are kept under that name. With nothing kept there the spelling sent
// counts in three cases: something is kept under that one (a trip respelled before 27 Dec 2026); it gives capitals to a name
// the trip has in small or capital letters alone ("hoi an"); or it has other letters and comes with the place's own position
// or airport (`given`), though not for a name whose key changed that day: only Tromsø leads to picks left under "troms".
// A namesake far off is another place: San José in Costa Rica is not San Jose in California
const NAMESAKE_KM = 150;
export function nameOnTrip(trip, stop, given) {
  const key = nameKey(stop.place), near = (x) => (x.iata && x.iata === stop.iata) || (km(x, stop) ?? 0) <= NAMESAKE_KM;
  const was = [...stopsNamed(trip.stops, stop.place), ...trip.stops.filter((x) => key && sameName(x.place, stop.place))].find(near)?.place;
  if (!was || keptUnder(trip, was)) return was || stop.place;
  const low = (x) => x.toLowerCase(), oneCase = (x) => x === low(x) || x === x.toUpperCase();
  return keptUnder(trip, stop.place) || (low(was) === low(stop.place) ? oneCase(was) && !oneCase(stop.place) : given && oldPlaceKey(was) === null) ? stop.place : was;
}
export const noStopAt = (trip, name) => `"${trip.name}" has no stop at ${name}. Its stops are: ${[...new Set(trip.stops.map((s) => s.place))].join(', ')}.`;
// The key a hotel is saved under: the place and the dates of the stop it is for
export const stayKey = (s) => `stay|${s.place}|${s.arrive}|${s.depart}`;
// Which visit of its place a saved hotel is for, noted with it while its dates are on the route: `visit` (0 the first) of
// `visits`. Once the dates move, the hotels of a place visited twice are told apart by it (stays in hotels.mjs).
export function noteVisits(trip) {
  const rows = schedule(trip).filter((s) => s.nights > 0);
  for (const s of rows) {
    const hotel = trip.stays[stayKey(s)], visits = rows.filter((r) => r.place === s.place);
    if (hotel) Object.assign(hotel, { visit: visits.indexOf(s), visits: visits.length });
  }
}
// A place that is visited more or fewer times than before: which visit is which is told by the order of the stops, the longest run
// of them both routes have (Lisbon, Porto, Lisbon without its first stop is Porto, Lisbon), so a hotel stays with the visit it was
// saved for. The hotel of a visit that went only takes one that has none (stays in hotels.mjs)
function carryVisits(was, next) {
  if (!next.stays) return next;
  const [a, b] = [was, next].map((t) => schedule(t).filter((s) => s.nights > 0)), at = (rows, place) => rows.filter((r) => r.place === place);
  if (a.every((r) => at(a, r.place).length === at(b, r.place).length)) return next;
  // most[i][j]: the stops that a from i on and b from j on have in common, in order; the same nights decide between equals
  const alike = (i, j) => (a[i].place !== b[j].place ? 0 : a[i].nights === b[j].nights ? 101 : 100), most = Array.from({ length: a.length + 1 }, () => Array(b.length + 1).fill(0));
  for (let i = a.length - 1; i >= 0; i--) for (let j = b.length - 1; j >= 0; j--) most[i][j] = Math.max(most[i + 1][j], most[i][j + 1], alike(i, j) && alike(i, j) + most[i + 1][j + 1]);
  const now = new Map();
  for (let i = 0, j = 0; i < a.length && j < b.length;) {
    if (alike(i, j) && most[i][j] === alike(i, j) + most[i + 1][j + 1]) now.set(a[i++], b[j++]);
    else if (most[i][j] === most[i + 1][j]) i++; else j++;
  }
  return { ...next, stays: Object.fromEntries(Object.entries(next.stays).map(([k, hotel]) => {
    const visits = at(a, k.split('|')[1]), to = hotel?.visits === visits.length && now.get(visits[hotel.visit]);
    return [k, to ? { ...hotel, visit: at(b, to.place).indexOf(to), visits: at(b, to.place).length } : hotel];
  })) };
}

// The legs of a trip: a flight from home to the first stop and from the last one home, and between the stops the way people
// make each hop (hopMode in hop.mjs): a flight where it saves time over the road, a train on the fast rail networks, a ferry to
// an island, else the road. `after` is the index of the stop the leg leaves from (-1 for the flight out).
// A train, ferry or drive into the last stop on the day the flight home leaves (that stop has no nights), more than an hour's
// travel away is marked `tight`: the trip there takes the morning of the flight, so the planner and Claude say so.
export const TIGHT_KM = 80;
// A flight from or to a stop far from its airport (Paracas uses Lima's, 230 km away), one no road reaches, or an island
// across the water from it, however near (Capri and Naples): the ride between the stop and the airport, on the day of the
// flight, so the planner and Claude don't hide it behind "Fly".
export const ACCESS_KM = 60;
function access(stop, code, side) {
  const ap = code && airport(code);
  if (!stop || !ap || !Number.isFinite(stop.lat) || !Number.isFinite(ap.lat)) return null;
  const d = km(stop, ap), by = railOnly(stop) ? 'train' : overWater(stop, ap) ? 'ferry' : 'road';
  if (by === 'road' && (d == null || d < ACCESS_KM)) return null;
  return { side, by, km: d == null ? null : Math.round(d), ...(by === 'road' && { minutes: driveMinutes(d, stop, ap) }), place: stop.place, code: ap.code, city: ap.city };
}
const withAccess = (leg, a, b) => {
  const list = [access(a, leg.from, 'from'), access(b, leg.to, 'to')].filter(Boolean);
  return list.length ? { ...leg, access: list } : leg;
};
// The country a stop is in, and whether two stops are a drive apart over land (see drivable in hop.mjs): in one country, or in
// two whose border people cross in their own car as a matter of course. On one big island they are, also where the straight
// line crosses a bay (Auckland to Wellington), and so are two places with a road round the water between them.
// A border left out here (closed, or one a car needs its own permit for: India and Pakistan, Thailand and Cambodia, Israel and
// Jordan) keeps the flight, also one with a change of planes; a traveller who drives there all the same says so for that leg (overland)
export const OPEN_BORDERS = [
  ['Albania', 'Andorra', 'Austria', 'Belgium', 'Bosnia and Herzegovina', 'Bulgaria', 'Croatia', 'Czech Republic', 'Denmark', 'Estonia', 'Finland', 'France', 'Georgia', 'Germany', 'Gibraltar', 'Greece', 'Hungary', 'Ireland', 'Italy',
    'Kosovo', 'Latvia', 'Liechtenstein', 'Lithuania', 'Luxembourg', 'Moldova', 'Monaco', 'Montenegro', 'Netherlands', 'North Macedonia', 'Norway', 'Poland', 'Portugal', 'Romania', 'San Marino', 'Serbia', 'Slovakia', 'Slovenia',
    'Spain', 'Sweden', 'Switzerland', 'Turkey', 'United Kingdom'],
  ['Armenia', 'Georgia'],
  ['Canada', 'Mexico', 'United States'],
  ['Belize', 'Costa Rica', 'El Salvador', 'Guatemala', 'Honduras', 'Mexico', 'Nicaragua', 'Panama'],
  ['Argentina', 'Bolivia', 'Brazil', 'Chile', 'Paraguay', 'Peru', 'Uruguay'],
  ['Botswana', 'Eswatini', 'Lesotho', 'Mozambique', 'Namibia', 'South Africa', 'Zambia', 'Zimbabwe'],
  ['Kenya', 'Rwanda', 'Tanzania', 'Uganda'],
  ['Gambia', 'Senegal'],
  ['Malaysia', 'Singapore', 'Thailand'],
  ['Laos', 'Thailand'],
  ['Bahrain', 'Kuwait', 'Oman', 'Qatar', 'Saudi Arabia', 'United Arab Emirates'],
].map((l) => new Set(l));
const openBorder = (x, y) => !!x && !!y && (x === y || OPEN_BORDERS.some((l) => l.has(x) && l.has(y)));
// The way over land by car keeps to the countries whose borders are open to both: never through Belarus or Ukraine
const through = (a, b) => OPEN_BORDERS.filter((l) => l.has(nation(a)) && l.has(nation(b))).flatMap((l) => [...l]);
export const byLand = (a, b, round) => openBorder(nation(a), nation(b)) && (sameIsland(a, b) || landWay(a, b, through(a, b), round) != null);
const roadMinutes = (a, b, dist) => driveMinutes(dist, a, b, through(a, b));
// A stop with what hopMode reads of it: how the roads run there and how far its airport is
const withTravel = (s) => ({ ...s, travel: travelOf(s) });
// How a hop is made. The drive hopMode weighs the flight against is the one the traveller reads, with its way round water and
// mountains (Tromso to the North Cape, round the fjords); beyond WEIGHED_KM the plane is quicker in any case. hopMode knows the big
// islands, the seas people take a ferry over and the stops marked as islands; what it takes for a road between two airports far
// apart has to be land on the map as well, else they fly: Miami to Nassau, saved without saying that it is an island. So does the
// way to the port of an island whose airport is not on it: the boat to Boracay is no way from Manila, across the sea itself
const WEIGHED_KM = 1000;
const roadOf = (a, b, dist) => (a.iata && b.iata && a.iata !== b.iata && dist <= WEIGHED_KM ? roadMinutes(a, b, dist) : null);
const byLandAt = (a, b, x, y) => !!x && !!y && landWay(x, y, through(a, b), LONG_WAY) != null;
const hopOf = (a, b, dist) => {
  const mode = hopMode(a, b, dist, roadOf(a, b, dist), !openBorder(nation(a), nation(b)));
  if ((mode !== 'road' && mode !== 'ferry') || !couldFly(a, b, dist)) return mode;
  return (mode === 'road' ? byLandAt(a, b, a, b) : byLandAt(a, b, airport(a.iata), airport(b.iata))) ? mode : 'flight';
};
// How the traveller travels (trip.there, trip.around): getting there and back, and getting around between the places
// they stay. "fly", "car" or "train" there (train or bus); "car" or "public" around. A trip stored with selfDrive alone,
// before these existed, drives both ways. Unsaid, each leg follows the map (hopMode).
const carThere = (trip) => (trip.there ? trip.there === 'car' : !trip.around && !!trip.selfDrive);
const carAround = (trip) => (trip.around ? trip.around === 'car' : !!trip.selfDrive);
// What is known about getting there: a fare flies; else what was said, or plain from the trip (a home airport flies, also
// for a rental car once there; a trip driven from home drives)
export const thereOf = (trip) => (trip.ticket ? 'fly' : trip.there || (legs(trip).some((l) => l.kind === 'out' || l.kind === 'home') ? 'fly' : carThere(trip) ? 'car' : null));
// A trip with what the traveller now says about it. selfDrive (the older, short form) true is a car both ways, from home
// too unless they fly there; false is no car at all. trip.selfDrive then follows getting around.
export function setTravel(trip, { there, around, selfDrive } = {}) {
  const next = { ...trip };
  if (next.selfDrive && !next.around) { if (!next.there && thereOf(trip) === 'car') next.there = 'car'; next.around = 'car'; }
  if (selfDrive !== undefined && around === undefined) next.around = selfDrive ? 'car' : 'public';
  if (selfDrive === false && next.there === 'car') delete next.there;
  if (selfDrive && there === undefined && thereOf(next) !== 'fly') next.there = 'car';
  if (there === 'none') delete next.there; else if (there) next.there = there;
  // Flying there after all: a leg from or to home they had moved to the ground is a flight again
  if (there === 'fly' && next.modes) {
    const kept = Object.entries(next.modes).filter(([k, v]) => !(v === true && /^(?:out|home)\|/.test(k)));
    if (kept.length) next.modes = Object.fromEntries(kept); else delete next.modes;
  }
  if (around === 'none') delete next.around; else if (around) next.around = around;
  if (next.around === 'car') next.selfDrive = true; else delete next.selfDrive;
  return next;
}
// A home airport this close to the home town a trip starts or ends in (a stop with no nights) is not a flight away: Köln
// has Düsseldorf as its nearest big airport, and Cologne's own as the traveller's home. Going by car or train the home
// town can be further from the airport they usually fly from: the trip starts in the town
export const HOME_NEAR_KM = 100;
const HOME_TOWN_KM = 300;
// Up to here a flight from or to home can be moved to the ground when the traveller says so, though Got a Plan would fly it
const HOME_GROUND_KM = 2500;
// Shorter than this the way there stays on the ground, also for a traveller who flies there
const FLY_THERE_KM = 250;
// Two names for one place: accents, capitals and outer spaces don't count (Kyōto, Kyoto), nor does an ø or ł (Tromsø, Tromso)
const foldPlace = (x) => plainLetters(String(x).normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toLowerCase());
const samePlace = (a, b) => foldPlace(a) === foldPlace(b);
// The key a hop is saved under. Towns share an airport (Kyoto, Nara and Osaka are all KIX), so two hops on one day can come to the
// same key: the second one's then ends in |2. The day stays the fourth part of every key
const legKey = (a, b, day) => `leg|${a.iata || a.place}|${b.iata || b.place}|${day}`;
const numbered = (key, used) => { let k = key; for (let n = 2; used.has(k); n++) k = `${key}|${n}`; used.add(k); return k; };
const KEY_DAY = /(\d{4}-\d\d-\d\d)(?:\|\d+)?$/;            // read from the end: a place saved before could hold a | in its name
export const legDay = (key) => KEY_DAY.exec(key)?.[1] || '';
const hopList = (rows, used) => rows.slice(0, -1).map((a, i) => numbered(legKey(a, rows[i + 1], a.depart), used));
// What is saved under a leg's key is that leg's. A ride chosen, the rides found and a booking on the ground say which two places
// they are for (`names`; a booking without them is for the ride beside it). What lies under the key of a leg between two others goes
// to its own leg on that day, else it waits under a free number of the day, where movedKeys finds it. What doesn't say its places
// counts for the leg on its key: a flight, which its airports tell, and a booking marked before December 2026.
// Worked out when a route or its dates change (carryHops) and as a trip is read (store.mjs), so nothing that shows or counts a leg
// has to ask again. read: the trip may have been saved before any of this. A ride for two places that no leg of the route joins stays
// on the leg that showed it, and goes by its places from now on: that is what a renamed stop left behind
const SAVED = ['choices', 'marks', 'rides'], ONE_AIRPORT = /^leg\|([^|]+)\|\1\|/;
export function settle(trip, { read = false } = {}) {
  const kept = SAVED.flatMap((m) => Object.entries(trip[m] || {}).map(([k, v]) => ({ m, k, v })));
  if (!kept.length) return trip;
  const rows = schedule(trip), used = new Set(), at = new Map(hopList(rows, used).map((k, i) => [k, [rows[i].place, rows[i + 1].place]]));
  // From and to home, where they go by train or car
  const home = trip.home ? airport(trip.home) : null, town = home && { place: home.city, iata: home.code };
  for (const [a, b, day] of home ? [[town, rows[0], trip.start], [rows.at(-1), town, rows.at(-1).depart]] : []) if (a.iata && b.iata && a.iata !== b.iata) at.set(numbered(legKey(a, b, day), used), [a.place, b.place]);
  const plain = (k) => k.replace(KEY_DAY, '$1'), joins = (k, n) => !!at.get(k)?.every((place, i) => samePlace(place, n[i]));
  // One lot for each key and pair of places, so a ride and its booking stay together. full: the legs that have theirs
  const lots = new Map(), full = new Set();
  for (const x of kept) {
    const n = x.v?.names || trip.choices?.[x.k]?.names || (read && x.m === 'marks' && ONE_AIRPORT.test(x.k) && at.get(x.k)), id = n && [x.k, ...n.map(foldPlace)].join('\n');
    if (n) lots.set(id, x.lot = lots.get(id) || { k: x.k, n }); else full.add(x.k);
    used.add(x.k);
  }
  const list = [...lots.values()], own = (x) => [...at.keys()].filter((k) => joins(k, x.n));
  for (const x of list) if (joins(x.k, x.n)) full.add(x.to = x.k);
  for (const x of list) if (!x.to && (x.to = own(x).find((k) => plain(k) === plain(x.k) && !full.has(k)))) full.add(x.to);
  for (const x of list) {
    if (x.to) continue;
    if (read && at.has(x.k) && !own(x).length && !list.some((y) => y.to === x.k && y.k !== x.k)) x.now = at.get(x.k);   // also beside rides found since
    x.to = !at.has(x.k) || x.now ? x.k : numbered(plain(x.k), used);
  }
  const out = { ...trip, ...Object.fromEntries(SAVED.filter((m) => trip[m]).map((m) => [m, {}])) };
  let same = true;
  for (const { m, k, v, lot } of kept) {
    const names = lot?.now || (m === 'marks' && read && !v?.names && lot?.n), to = lot?.to ?? k;
    if (names || to !== k) same = false;
    out[m][to] = names ? { ...v, names } : v;
  }
  return same ? trip : out;
}
// Where the flight home leaves from: the last stop's airport. A trip of one stop whose fare lands at one airport of the city
// and leaves from another (Narita and Haneda) has two, so the fare's own counts
const CITY_KM = 80;
function homeFrom(trip, rows) {
  const last = rows[rows.length - 1], code = rows.length === 1 && last.iata && trip.ticket?.to === last.iata ? trip.ticket.back_from : null, ap = code && code !== last.iata && airport(code);
  return ap && ((km(last, ap) ?? 1e9) <= CITY_KM || airport(last.iata)?.city === ap.city) ? withTravel({ ...last, iata: ap.code }) : last;
}
export function legs(trip) {
  const rows = schedule(trip).map(withTravel), out = [];
  const home = trip.home ? airport(trip.home) : null;
  const first = rows[0], last = homeFrom(trip, rows);
  const now = new Set(), keys = hopList(rows, now);
  // What was saved for a leg, on any date of the hop (an entry on a key no longer on the route, between the same two
  // places: stops can share an airport code)
  const between = (names, a, b) => !names || (samePlace(names[0], a.place) && samePlace(names[1], b.place));
  const saved = (m, key, a, b) => Object.entries(m || {}).filter(([k, v]) => k === key || (!now.has(k) && legRoute(k) === legRoute(key) && between(trip.choices?.[k]?.names || v?.names, a, b))).map(([, v]) => v);
  const flown = (key, a, b) => saved(trip.choices, key, a, b).some((c) => !c.ride);
  // A booking marked for a leg while it wasn't a drive keeps it as it is: they hold a ticket. On the way there and back a
  // bare tick doesn't, without a note or a price: "we drive there" is said about exactly these two legs
  const ticket = (key, a, b, way) => saved(trip.marks, key, a, b).some((m) => m.booked && !m.drive && (way !== 'there' || !!m.note || !!m.paid));

  // What they hold for a hop decides how it is made where the map now says otherwise: 'flight' for one marked booked while it
  // was a flight, 'ground' for a ride picked, found or booked, null with nothing saved. The leg's own date comes before what
  // was saved before the dates moved. A mark says how the leg was travelled then (mode, saved by mark_leg); one from before
  // December 2026 doesn't, so it goes by the rides beside it, else by what the map made of the hop at that time, on the way
  // there after what they had said about it (`said`: car or train, in legs below)
  const holds = (key, a, b, dist, said) => {
    const own = (m) => (m?.[key] ? [m[key]] : saved(m, key, a, b));
    const mark = own(trip.marks).find((m) => m.booked);
    if (mark?.mode) return mark.mode === 'flight' ? 'flight' : 'ground';
    if (mark?.drive || mark?.ferry || own(trip.choices).some((c) => c.ride) || own(trip.rides).length) return 'ground';
    if (!mark) return null;
    return flownThen(a, b, dist) && !((said === 'train' || said === 'car') && groundThere(a, b, dist, said, byLand, 'flight')) ? 'flight' : 'ground';
  };

  // A train, bus or flight picked for a hop a car could make: that one they don't drive, the others they still do
  const takes = (key, a, b) => (trip.choices?.[key] ? [trip.choices[key]] : saved(trip.choices, key, a, b)).some((c) => c.ride && c.ride !== 'drive');

  // With a car along, a train across the sea is a ferry for the car, unless they hold a ticket or picked a train or a
  // flight there. A ferry booked for such a leg keeps it a ferry, also when they go without the car after all. What was
  // saved for the leg's own date comes before what was saved before the dates moved
  const byFerry = (key, a, b, base, way, car) => {
    if (!carFerry(a, b, base)) return false;
    const pick = trip.choices?.[key], mark = trip.marks?.[key];
    const rides = pick ? [pick.ride] : saved(trip.choices, key, a, b).map((c) => c.ride);
    if (pick?.ride !== 'train' && (mark ? [mark] : pick ? [] : saved(trip.marks, key, a, b)).some((m) => m.booked && (m.ferry || rides.includes('ferry')))) return true;
    return car && !ticket(key, a, b, way) && !rides.some((r) => !r || r === 'train');
  };

  // From and to the home airport: a flight, unless they drive or take the train there and the hop can be made that way. A
  // fare, and a flight chosen or booked for that leg, stay flights
  const fromHome = home ? withTravel({ place: home.city, iata: home.code, lat: home.lat, lon: home.lon }) : null;
  const outKey = home && `out|${home.code}|${first?.iata}|${trip.start}`, homeKey = home && `home|${last?.iata}|${home.code}|${last?.depart}`;
  // Set for this leg alone (trip.modes, "out|…" and "home|…", apart from a hop between the same two airports): true moved it
  // to the ground, also where Got a Plan finds no road; 'fly' keeps the flight
  const homePin = (end, a, b) => trip.modes?.[`${end}|${a.iata}|${b.iata}`];
  const homeEnd = (s, key, a, b) => {
    if (!home || !s?.iata || s.iata === home.code) return null;
    const kept = !!trip.ticket || flown(key, a, b) || saved(trip.marks, key, a, b).some((m) => m.booked), pin = !kept && homePin(legEnd(key), a, b);
    if (pin) return pin === 'fly' ? 'flight' : overlandMode(a, b, km(a, b));
    const dist = km(a, b), ground = trip.there === 'car' || trip.there === 'train';
    if (!kept && !s.nights && dist != null && dist < (ground ? HOME_TOWN_KM : HOME_NEAR_KM)) return null;
    if (kept || !ground) return 'flight';
    return groundThere(a, b, dist, trip.there, byLand, hopOf(a, b, dist)) || (holds(key.replace(/^(?:out|home)/, 'leg'), a, b, dist) === 'ground' ? overlandMode(a, b, dist) : 'flight');
  };
  const canGround = (a, b) => (!trip.ticket && km(a, b) != null && km(a, b) <= HOME_GROUND_KM ? { canGround: true } : {});
  const outMode = homeEnd(first, outKey, fromHome, first), homeMode = homeEnd(last, homeKey, last, fromHome);
  // A leg on the ground that can be flown in one tap: one Got a Plan would fly, or one a flight makes in no more time, which the
  // traveller hears of as well (canFly: flyNote in app.mjs)
  const inAir = (a, b, dist, map, pinned) => (pinned || map === 'flight' ? { overland: true } : worthFlying(a, b, dist, roadOf(a, b, dist)) ? { canFly: true } : {});
  const homeLeg = (end, a, b, base, date, after) => {
    const dist = km(a, b), key = numbered(legKey(a, b, date), now), pinned = homePin(end, a, b) === true;
    const drive = trip.there === 'car' && !takes(key, a, b) && !ticket(key, a, b, 'there') && drivable(a, b, dist, base, pinned ? null : byLand);
    const mode = drive ? 'road' : byFerry(key, a, b, base, 'there', trip.there === 'car') ? 'ferry' : base;
    return { key, kind: 'ground', mode, after, from: a.iata, to: b.iata, fromName: a.place, toName: b.place, date, km: dist, way: 'there', end,
      ...(mode === 'road' && dist != null && { minutes: roadMinutes(a, b, dist) }), ...(drive && { selfDrive: true }), ...(mode === 'ferry' && trip.there === 'car' && { withCar: true }),
      ...inAir(a, b, dist, hopOf(a, b, dist), pinned) };
  };
  if (outMode === 'flight') out.push(withAccess({ key: outKey, kind: 'out', mode: 'flight', after: -1, from: home.code, to: first.iata, fromName: home.city, toName: first.place, date: trip.start, ...canGround(fromHome, first) }, null, first));
  else if (outMode) out.push(homeLeg('out', fromHome, first, outMode, trip.start, -1));
  // With no leg from or to a home airport and no fare, a trip that starts or ends at a 0-night place (their home town:
  // Munich 0, Vienna 2, Munich 0) gets there and back on its first and last leg; every other leg is getting around
  const own = !trip.ticket && !outMode && !homeMode;
  // They fly home at the end of the route, also from a last stop with no airport known for it yet
  const fliesHome = homeMode === 'flight' || (!!home && !last?.iata && trip.there !== 'car' && trip.there !== 'train');
  for (let i = 0; i < rows.length - 1; i++) {
    const a = rows[i], b = rows[i + 1];
    const dist = km(a, b);
    const route = `leg|${a.iata || a.place}|${b.iata || b.place}`;
    const key = keys[i];
    // (a last hop too short to fly, on a trip they fly to, only brings them to the airport)
    const toAirport = trip.there === 'fly' && i > 0 && dist != null && dist < FLY_THERE_KM && !(!rows[0].nights && samePlace(rows[0].place, b.place));
    const way = own && ((i === 0 && !a.nights) || (i === rows.length - 2 && !b.nights && !toAirport)) ? 'there' : 'around';
    const car = way === 'there' ? carThere(trip) : carAround(trip);
    // How the traveller set this hop (trip.modes, by hop): true moved a long leg Got a Plan would fly to the ground (train,
    // ferry or road); 'fly' makes a flight of one it wouldn't, and keeps a flight on a trip they drive
    const pin = trip.modes?.[route];
    // What the map gives, or on the way there what the traveller said, where the hop can be made that way (a flight needs
    // an airport at both ends and some distance). A hop set on its own, and a flight chosen for it on any of its dates
    // (one chosen before the dates moved is a flight to move), or booked, come first; what else they hold comes before the map
    const map = hopOf(a, b, dist), said = way === 'there' && !pin ? trip.there : null;
    const airports = a.iata && b.iata && a.iata !== b.iata, canFly = airports && (dist == null || dist >= FLY_THERE_KM);
    const held = pin ? null : holds(key, a, b, dist, said), booked = ticket(key, a, b, way);
    const flies = pin !== true && airports && (flown(key, a, b) || (held === 'flight' && booked));
    const base = pin === true ? overlandMode(a, b, dist) : flies || (said === 'fly' && canFly) || (pin === 'fly' && couldFly(a, b, dist)) ? 'flight'
      : ((said === 'train' || said === 'car') && groundThere(a, b, dist, said, byLand, map)) || (held === 'flight' && airports ? 'flight' : held === 'ground' && map === 'flight' ? overlandMode(a, b, dist) : map);
    // Driving themselves (own or rental car): every hop the car can make is a drive, a train or flight leg too (drivable in
    // hop.mjs), except one they fly or hold a ticket for. Closed borders and long ways round don't count for a hop they moved to
    // the ground themselves
    const land = pin === true ? null : byLand;
    const drive = car && pin !== 'fly' && !flies && !booked && !takes(key, a, b) && drivable(a, b, dist, base, land);
    const mode = drive ? 'road' : byFerry(key, a, b, base, way, car) ? 'ferry' : base;
    const tight = fliesHome && mode !== 'flight' && i === rows.length - 2 && !b.nights && (dist == null || Math.max(dist, b.gate ? km(a, airport(b.iata)) ?? 0 : 0) >= TIGHT_KM);
    const leg = { key, kind: mode === 'flight' ? 'flight' : 'ground', mode, after: i, from: a.iata, to: b.iata, fromName: a.place, toName: b.place, date: a.depart, km: dist, ...(way === 'there' && { way }), ...(tight && { tight: true }),
      ...(mode === 'road' && dist != null && { minutes: roadMinutes(a, b, dist) }), ...(drive && { selfDrive: true }),
      // a sea crossing on a trip by car: the ferry has to take the car too
      ...(mode === 'ferry' && car && { withCar: true }),
      // a ground leg the car could make while this part of the trip isn't driven yet: the planner offers to drive it
      ...(!car && mode !== 'flight' && drivable(a, b, dist, mode, land) && { drivable: true }),
      ...(mode !== 'flight' && inAir(a, b, dist, map, pin === true)) };
    out.push(mode === 'flight' ? withAccess(leg, a, b) : leg);
  }
  if (homeMode === 'flight') out.push(withAccess({ key: homeKey, kind: 'home', mode: 'flight', after: rows.length - 1, from: last.iata, to: home.code, fromName: last.place, toName: home.city, date: last.depart, ...canGround(last, fromHome) }, last, null));
  else if (homeMode) out.push(homeLeg('home', last, fromHome, homeMode, last.depart, rows.length - 1));
  return out;
}

// A leg without the date: the same hop keeps this when nights change and its date moves
export const legRoute = (key) => String(key).split('|').slice(0, 3).join('|');
const legEnd = (key) => String(key).split('|')[0];
// The hop as trip.modes names it, whichever way it is made: from home "out|HAM|ARN", also on the ground, where the leg's own key
// is "leg|HAM|ARN|…" like that of a hop between two stops
export const hopRoute = (l) => (l.end ? legRoute(l.key).replace(/^leg/, l.end) : legRoute(l.key));

// What was saved for a leg before its date moved (a flight, a ride or its options, kept by leg key), matched to the leg
// it belongs to now: current leg key → the old key. Island hops can share airport codes (Koh Phi Phi, Koh Lanta and
// Ao Nang are all KBV), so a key only matches a leg of the same hop that has nothing saved, and each old key goes to
// the nearest such leg by date. A key of a leg still on the route is never taken for another.
export function movedKeys(saved, list) {
  const now = new Set(list.map((l) => l.key)), out = new Map();
  const days = (a, b) => Math.abs(Date.parse(`${a}T00:00:00Z`) - Date.parse(`${b}T00:00:00Z`));
  const old = Object.keys(saved || {}).filter((k) => !now.has(k)).sort((a, b) => legDay(a).localeCompare(legDay(b)));
  for (const k of old) {
    // Islands share airport codes, so a pick that knows its two places only follows a leg between those places
    const nm = saved[k]?.names;
    const free = list.filter((l) => !saved[l.key] && !out.has(l.key) && legRoute(l.key) === legRoute(k) && (!nm || (samePlace(nm[0], l.fromName) && samePlace(nm[1], l.toName))));
    const near = free.sort((a, b) => days(a.date, legDay(k)) - days(b.date, legDay(k)))[0];
    if (near) out.set(near.key, k);
  }
  return out;
}
// What waits for a leg since its date moved, as movedKeys: the flight or ride chosen, and on the ground a booking noted with no ride
// chosen (its company and times are in the note), before one that was only picked. A flight only marked booked doesn't move: the
// airline has to change it first. Not one whose ride was kept on its new day (`kept`: only delete_trip still names it), nor one
// that doesn't say its two places, as it could be for any hop between the same airports
// A drive marked done has nothing to change with a company; one with a note or a price paid is a rental car
export const ownDrive = (m) => !!m.drive && !m.note && !m.paid;
export function leftOver(trip, list) {
  const choices = trip.choices || {}, marks = trip.marks || {}, now = new Set(list.map((l) => l.key)), out = movedKeys(choices, list);
  const alone = Object.fromEntries(Object.entries(marks).filter(([k, m]) => m?.booked && m.names && !m.kept && !ownDrive(m) && m.mode !== 'flight' && !choices[k] && !now.has(k)));
  for (const [k, old] of movedKeys(alone, list.filter((l) => l.mode !== 'flight' && !choices[l.key] && !marks[l.key]?.booked && !marks[out.get(l.key)]?.booked))) out.set(k, old);
  return out;
}
// A stop can take another airport of its city (the fare's, or one given for it), or go by another name. The keys or the places of
// the hops beside it change then, though the train between the two is the same one. Hops between two stops, matched by the places
// they join: the leg as it was and the one it is now, only where the airports or a name changed. Two places joined more than once
// (Tokyo, Kyoto, Tokyo, Kyoto) are matched in travel order; when the route now has more or fewer of these hops, by the nearest day
function hopTwins(was, next, before, after) {
  // A name that is new on the route, for the place whose own name is gone from it: the hop is found by the name it had
  const on = (t, s) => t.stops.some((x) => samePlace(x.place, s.place)), had = new Map();
  for (const s of next.stops) { const old = on(was, s) ? null : was.stops.find((x) => !on(next, x) && onePlace(x, s)); if (old) had.set(foldPlace(s.place), foldPlace(old.place)); }
  const id = (name) => had.get(foldPlace(name)) ?? foldPlace(name);
  const groups = (list) => {
    const by = new Map();
    for (const l of list) {
      if (l.kind === 'out' || l.kind === 'home') continue;   // a flight from or to home; by train or car it is a hop like the others
      const k = `${l.end || ''}|${id(l.fromName)}|${id(l.toName)}`;
      by.set(k, [...(by.get(k) || []), l]);
    }
    return by;
  };
  const now = groups(after), pairs = [], same = ([l, n]) => legRoute(l.key) === legRoute(n.key) && samePlace(l.fromName, n.fromName) && samePlace(l.toName, n.toName);
  const apart = ([l, n]) => Math.abs(Date.parse(`${l.date}T00:00:00Z`) - Date.parse(`${n.date}T00:00:00Z`));
  for (const [k, olds] of groups(before)) {
    const news = now.get(k) || [];
    if (olds.length === news.length) { pairs.push(...olds.map((l, i) => [l, news[i]])); continue; }
    const used = new Set();
    for (const p of olds.flatMap((l) => news.map((n) => [l, n])).sort((x, y) => apart(x) - apart(y) || same(y) - same(x))) {
      if (!used.has(p[0]) && !used.has(p[1])) { pairs.push(p); used.add(p[0]).add(p[1]); }
    }
  }
  return pairs.filter((p) => !same(p));
}
// The trip after a change of its route or dates, with what was saved for its legs still with them. What was saved for such a hop on
// the ground (the ride chosen, its booked mark, the rides to choose from) goes under the hop's new key, on the day it was saved for,
// and by its new names. A flight belongs to its own airports and is never moved. A pick left under the new key from before gives
// way, one of another hop does not (the one moved gets a number, and settle puts each where it belongs). The way set for a hop
// (trip.modes) goes along, and stays where another hop between the old airports is still on the route. A ride chosen or booked keeps
// its hop on the ground, also where the new airports would make it a flight (the ferry from Milos to Rhodes)
export function carryHops(was, next) {
  const route = (t) => [t.home, ...(t.stops || []).map((s) => `${s.place}|${s.iata}`)].join('>');
  if (!was.stops?.length || !next.stops?.length) return settle(next);
  next = carryVisits(was, next);
  // A booking marked before December 2026 doesn't say which two places it is for: those of its leg, noted when that leg changes
  if (Object.values(was.marks || {}).some((m) => !m.names)) {
    const pair = (l) => [l.fromName, l.toName], now = new Map(legs(next).map((l) => [l.key, pair(l).join()]));
    const on = new Map(legs(was).filter((l) => l.mode !== 'flight' && now.get(l.key) !== pair(l).join()).map((l) => [l.key, pair(l)]));
    const told = (t) => (t.marks ? { ...t, marks: Object.fromEntries(Object.entries(t.marks).map(([k, m]) => [k, m.names || !on.has(k) ? m : { ...m, names: on.get(k) }])) } : t);
    if (Object.keys(was.marks).some((k) => on.has(k))) [was, next] = [told(was), told(next)];
  }
  if (route(was) === route(next)) return settle(next);
  const before = legs(was), after = legs(next), twins = hopTwins(was, next, before, after);
  if (!twins.length) return settle(next);
  const left = leftOver(was, before), live = new Set(before.map((l) => l.key)), of = (k) => SAVED.map((m) => was[m]?.[k]).filter(Boolean);
  const moves = twins.flatMap(([l, n]) => (l.mode === 'flight' ? [] : [l.key, left.get(l.key)].filter((k) => k && of(k).length && !(was.choices?.[k] && !was.choices[k].ride)).map((k) => [k, n])));
  const gone = new Set(moves.map(([k]) => k)), keys = new Map();
  const foreign = (k) => { const nm = of(k).find((x) => x.names)?.names; return !!nm && !twins.some(([, n]) => samePlace(nm[0], n.fromName) && samePlace(nm[1], n.toName)); };
  const used = new Set(SAVED.flatMap((m) => Object.keys(was[m] || {})).filter((k) => !gone.has(k) && (live.has(k) || foreign(k))));
  for (const [k, n] of moves) {
    const day = legDay(k), own = day === n.date && !used.has(n.key);
    keys.set(k, { to: own ? n.key : numbered(`${legRoute(n.key)}|${day}`, used), names: [n.fromName, n.toName] });
    if (own) used.add(n.key);
  }
  const trip = { ...next }, taken = new Set([...keys.values()].map((x) => x.to));
  for (const m of SAVED) {
    if (next[m]) trip[m] = Object.fromEntries(Object.entries(next[m]).filter(([k]) => keys.has(k) || !taken.has(k)).map(([k, v]) => { const x = keys.get(k); return [x?.to ?? k, x && v?.names ? { ...v, names: x.names } : v]; }));
  }
  const ridden = new Set([...keys].filter(([k]) => was.choices?.[k] || was.marks?.[k]?.booked).map(([, x]) => legRoute(x.to)));
  const modes = { ...next.modes }, old = new Set(before.map(hopRoute)), now = new Set(after.map(hopRoute));
  for (const [l, n] of twins) {
    const from = hopRoute(l), to = hopRoute(n), way = next.modes?.[from];
    if (n.mode === 'flight' && ridden.has(legRoute(n.key))) modes[to] = true;
    else if (way != null && (modes[to] == null || !old.has(to))) modes[to] = way;
    if (!now.has(from)) delete modes[from];
  }
  if (next.modes || Object.keys(modes).length) trip.modes = modes;
  return settle(trip);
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

// The nights of a route whose first or last day moved with its flights: `total` nights from the new first day, `shift`
// days after the old one. Nights are added to the longest stay, or taken from the longest stays first (each keeps at
// least one). What is booked keeps its days wherever the rest of the route can give or take the nights: `stays` are the
// indexes of the stops with a booked hotel, `hops` those of the stops a booked ride or flight leaves. A first or last
// stop with no nights (the airport's city) gets some only to keep those days. Null when there are fewer nights than stays.
const TRIP_MOVED = 2;
export function fitNights(nights, { total, shift = 0, stays = new Set(), hops = new Set() }) {
  const n = nights.length, out = [...nights], sum = (list) => list.reduce((a, b) => a + b, 0);
  // Both flights moved the same way by more than a couple of days: the trip itself moved, and bookings move with it
  const late = shift + total - sum(nights), whole = shift * late > 0 && Math.min(Math.abs(shift), Math.abs(late)) > TRIP_MOVED;
  // The day each stop begins, counted from the new first day: as it was (`was`), or for both ends as it is now (`at`)
  const was = [-shift];
  for (const k of nights) was.push(was.at(-1) + k);
  const at = was.map((d, j) => (j === 0 ? 0 : j === n ? total : d));
  const need = (i, j) => nights.slice(i, j).filter((k) => k > 0).length;
  const worth = (j) => (j === n || whole ? 0 : stays.has(j - 1) + stays.has(j) + 2 * hops.has(j - 1));
  // Which of those days to keep: the ones worth the most (both ends of a booked stay, the day of a booked ride), and no
  // more than that brings, so a route with nothing booked is fitted as a whole
  const best = [{ score: 0, kept: 0 }];
  for (let j = 1; j <= n; j++) {
    for (let i = 0; i < j; i++) {
      const room = at[j] - at[i], least = need(i, j), end = (i === 0 && (j === 1 || j === n)) || (i === n - 1 && j === n);
      if (!best[i] || room < least || (room && !least && !end)) continue;
      const same = !whole && j === i + 1 && stays.has(i) && at[i] === was[i] && at[j] === was[j];
      const score = best[i].score + worth(j) + same, kept = best[i].kept + 1;
      if (!best[j] || score > best[j].score || (score === best[j].score && kept < best[j].kept)) best[j] = { score, kept, from: i };
    }
  }
  if (!best[n]) return null;
  for (let j = n; j > 0; j = best[j].from) {
    const i = best[j].from, part = out.slice(i, j);
    const longest = (least) => part.reduce((top, k, x) => (k > least && (top < 0 || k > part[top]) ? x : top), -1);
    let diff = at[j] - at[i] - sum(part);
    if (diff > 0) { part[Math.max(longest(0), 0)] += diff; diff = 0; }
    for (; diff < 0; diff++) part[longest(1)] -= 1;
    out.splice(i, j - i, ...part);
  }
  return out;
}
