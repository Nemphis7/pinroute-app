// Getting between stops on the ground: ferries, buses, minivans, trains and transfers. No booking site offers its
// timetable to partners like Got a Plan (12Go, Bookaway and Omio give Travelpayouts partners links and search forms,
// not a data API), so each ground leg gets:
// - searches on the sites that sell those tickets for that part of the world, for the leg's own day: 12Go in Asia,
//   Omio in Europe, and Rome2Rio everywhere, which shows each operator and how to get between two places.
//   They are plain links until a program accepts Got a Plan: TRANSPORT_PARTNER_LINKS names the programs that did
//   (e.g. "12go" or "12go,omio"), and only those become Travelpayouts partner links.
// - the options Claude works out from what it knows (operator, usual times, journey length, usual price), saved with
//   save_transport_options and shown in the planner next to the search, each with the booking search for its day.
// - the one the traveller picks (choose_transport), saved like a chosen flight, so the calendar gets its times.
import { z } from 'zod';
import { DATE, CURRENCY, text, fail } from './fields.mjs';
import { schedule, legs, legDay, hopRoute, movedKeys, withoutLeg } from './trips.mjs';
import { airport } from './geo.mjs';
import { nationOf } from './land.mjs';
import { plainLetters } from './letters.mjs';
import * as tp from './providers/travelpayouts.mjs';
import { active } from './partners.mjs';
import { headsOf } from '../ui/heads.js';   // pure: no screen
import { wayWord } from '../ui/rides.js';   // pure too

const TIME = z.string().regex(/^([01]?\d|2[0-3]):[0-5]\d$/, 'a time as HH:MM');

// Where 12Go sells ferries, buses, minivans and trains, and where Omio sells trains and buses
const ASIA = new Set(['Thailand', 'Vietnam', 'Viet Nam', 'Cambodia', 'Laos', "Lao People's Democratic Republic", 'Malaysia', 'Singapore', 'Indonesia', 'Philippines',
  'Myanmar', 'India', 'Sri Lanka', 'Nepal', 'Japan', 'South Korea', 'Korea', 'Republic of Korea', 'Korea, Republic of', 'China', 'Taiwan', 'Hong Kong', 'Macau', 'Macao', 'Bangladesh']);
const EUROPE = new Set(['Germany', 'France', 'Italy', 'Spain', 'Portugal', 'Netherlands', 'Belgium', 'Luxembourg', 'Austria', 'Switzerland', 'Czechia', 'Czech Republic',
  'Poland', 'Hungary', 'Slovakia', 'Slovenia', 'Croatia', 'Denmark', 'Sweden', 'Norway', 'Finland', 'United Kingdom', 'Ireland', 'Greece', 'Romania', 'Bulgaria',
  'Turkey', 'Montenegro', 'Serbia', 'Bosnia and Herzegovina', 'Albania', 'North Macedonia', 'Kosovo', 'Estonia', 'Latvia', 'Lithuania']);
// Where Ferryhopper sells ferries: between the Greek islands, Italy, Croatia, Spain, and across the Mediterranean to Turkey, Albania, Morocco and Tunisia
const FERRY_MED = new Set(['Greece', 'Italy', 'Croatia', 'Spain', 'Turkey', 'Albania', 'Montenegro', 'Slovenia', 'Malta', 'Cyprus', 'Morocco', 'Tunisia', 'France']);

// South and Central America: buses on Busbud, and Peru's tourist trains, which sell their own tickets
const LATAM = new Set(['Peru', 'Bolivia', 'Ecuador', 'Colombia', 'Chile', 'Argentina', 'Brazil', 'Uruguay', 'Paraguay', 'Venezuela', 'Mexico',
  'Guatemala', 'Belize', 'Honduras', 'El Salvador', 'Nicaragua', 'Costa Rica', 'Panama']);
const PERU_RAIL = /aguas calientes|machu picchu|ollantaytambo|sacred valley|urubamba|cusco|cuzco|puno|titicaca|arequipa/i;

// 'flight' is a small plane over a ground leg: a safari fly-in between camps, an inter-island hop
export const MODES = ['ferry', 'speedboat', 'bus', 'minivan', 'train', 'taxi', 'combined', 'drive', 'walk', 'flight'];
// Driving your own car or walking: there is nothing to book, so no booking site, link or "mark booked" goes with it
export const NO_BOOKING = new Set(['drive', 'walk']);

// Which country a stop is in, as the airport data names it
export const countryOf = nationOf;

// "Koh Phi Phi (Tonsai)" → "koh-phi-phi". Letters that have no accent to take off are written the way timetables
// write them (Tromsø: tromso, Đà Nẵng: da-nang, Łódź: lodz). A name in another script has a spelling only when the
// brackets give one (京都 (Kyoto): kyoto).
const latin = (s) => plainLetters(s.split(',')[0].normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
  .toLowerCase()).replace(/&/g, ' and ').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
const spelt = (s) => /[a-z]/.test(s.replace(/\band\b/g, ''));   // the "and" a lone & leaves is no name
export function slug(place) {
  const name = String(place || ''), s = latin(name.replace(/\(.*?\)/g, ' '));
  return spelt(s) ? s : latin(name.replace(/[()]/g, ' '));
}
// Rome2Rio names places with capitals and dashes: Chiang-Mai, Koh-Lanta; it reads a name in another script as it is
const r2r = (place) => (spelt(slug(place)) ? slug(place).split('-').map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join('-')
  : encodeURIComponent(String(place || '').toWellFormed().replace(/\(.*?\)/g, ' ').split(',')[0].trim()));

// 12Go counts everyone as a passenger, babies too, and takes nine at most
const seats = (n) => String(Math.max(1, Math.min(9, n)));
export const twelveGoSearch = ({ from, to, date, adults = 1, children }) => `https://12go.asia/en/travel/${slug(from)}/${slug(to)}?date=${date}&people=${seats(headsOf({ adults, children }))}`;
export const omioSearch = ({ from, to }) => `https://www.omio.com/trains/${slug(from)}/${slug(to)}`;
export const rome2rioSearch = ({ from, to }) => `https://www.rome2rio.com/map/${r2r(from)}/${r2r(to)}`;

// The booking searches for one leg, best first. Rome2Rio is a guide, not a shop, so it is always last.
// A leg across a border has two countries: a site that sells in either one is offered.
// `opens` says how far the link takes them: to the 'day', to the 'route' without a day, or only to the site's 'front' page.
export function searchSites({ from, to, date, adults, children, country, toCountry, mode }) {
  const out = [];
  const ends = [country, toCountry].filter(Boolean), any = (set) => ends.some((c) => set.has(c));
  const ferryMed = mode === 'ferry' && ends.length && ends.every((c) => FERRY_MED.has(c));
  // 12Go and Omio find a place by its name in Latin letters: without one for both ends there is no search to open
  const named = spelt(slug(from)) && spelt(slug(to));
  if (named && (!ends.length || any(ASIA))) out.push({ site: '12Go', what: 'Ferries, buses, minivans and trains, with times and prices for the day', url: twelveGoSearch({ from, to, date, adults, children }), sells: true, opens: 'day' });
  if (ferryMed) out.push({ site: 'Ferryhopper', what: 'Ferries between the Greek islands, Italy, Croatia, Spain and across to Turkey, Albania, Morocco and Tunisia, with times and prices', url: 'https://www.ferryhopper.com/en/', sells: true, opens: 'front' });
  else if (named && any(EUROPE)) out.push({ site: 'Omio', what: 'Trains and buses, with times and prices', url: omioSearch({ from, to }), sells: true, opens: 'route' });
  if (country === 'Peru' && PERU_RAIL.test(from) && PERU_RAIL.test(to)) {
    out.push({ site: 'PeruRail', what: 'Trains to Machu Picchu, and Cusco to Puno on Lake Titicaca', url: 'https://www.perurail.com/', sells: true, opens: 'front' });
    if (/aguas calientes|machu picchu/i.test(`${from} ${to}`)) out.push({ site: 'Inca Rail', what: 'Trains between Cusco, Ollantaytambo and Machu Picchu', url: 'https://incarail.com/', sells: true, opens: 'front' });
  }
  if (any(LATAM) && mode !== 'ferry') out.push({ site: 'Busbud', what: 'Long-distance buses, with times and prices', url: 'https://www.busbud.com/en', sells: true, opens: 'front' });
  out.push({ site: 'Rome2Rio', what: 'Every way to get there, with operators and journey times', url: rome2rioSearch({ from, to }), sells: false, opens: 'route' });
  return out;
}

// The booking sites whose Travelpayouts program accepted Got a Plan, from TRANSPORT_PARTNER_LINKS ("12go,omio");
// it needs TRAVELPAYOUTS_MARKER too (PARTNER_LINKS works the same). Every other site keeps a plain link and no Links API call is made for it.
export function trackedSites(env = process.env) {
  return new Set([...active(env)].filter((k) => k === '12go' || k === 'omio'));
}
export const linksOn = (env = process.env) => trackedSites(env).size > 0;

// Partner links for the tracked sites; a link Travelpayouts can't convert stays a plain link. Each site says
// whether its link is a partner link, so the planner names only those.
export async function withPartnerLinks(sites, ctx = {}) {
  const env = ctx.env || process.env;
  const on = trackedSites(env);
  const todo = sites.filter((x) => x.sells && on.has(x.site.toLowerCase()));
  const made = todo.length ? await tp.partnerLinks(todo.map((x) => x.url), { ...ctx, env, fallback: 'plain', step: 'ground' }) : [];
  return sites.map((x) => {
    const i = todo.indexOf(x);
    return { ...x, url: i < 0 ? x.url : made[i], partner: i >= 0 && made[i] !== x.url };
  });
}

// Whether a ride can be booked on a site: a train company sells its own trains, a ferry site boats, a bus site buses
const INCA_RAIL = /inca ?rail/i;
function sellsRide({ site }, { mode, operator }) {
  if (site === 'PeruRail') return ['train', 'combined'].includes(mode) && !INCA_RAIL.test(operator || '');
  if (site === 'Inca Rail') return ['train', 'combined'].includes(mode);
  if (site === 'Ferryhopper') return ['ferry', 'speedboat', 'combined'].includes(mode);
  if (site === 'Busbud') return ['bus', 'minivan', 'combined'].includes(mode);
  return true;
}
// Where a leg's rides are booked, as it is kept with each of them: for a ride, the best of the leg's searches that sells it,
// on the leg's day and for everyone
async function bookingFor(t, l, env) {
  const sites = searchSites({ from: l.fromName, to: l.toName, date: l.date, adults: t.adults, children: t.children, country: l.country, toCountry: l.toCountry, mode: l.mode });
  const links = await withPartnerLinks(sites, { env });
  return (ride) => {
    const i = Math.max(0, sites.findIndex((x) => sellsRide(x, ride))), { site, url, partner = false } = links[i];
    return { site, url, partner, ...(partner && { search: sites[i].url }) };
  };
}

// The ground legs of a trip, each with the country it is in and the options saved for it
export function groundLeg(trip, key) {
  const l = legs(trip).find((x) => x.key === key);
  if (!l) return null;
  // The leg from home, and the one back there, has the home airport's town at its other end, not a stop
  const rows = schedule(trip), at = (i) => countryOf(rows[i]) || ((i < 0 || i >= rows.length) && trip.home ? airport(trip.home)?.country || null : null);
  return { ...l, country: at(l.after) || at(l.after + 1), toCountry: at(l.after + 1) };
}

// "Greece to Turkey" for a leg across a border, else the country; null when no stop has one
export const legHeader = (l) => (l.country ? (l.toCountry && l.toCountry !== l.country ? `${l.country} to ${l.toCountry}` : l.country) : null);

// 12Go's search opens on a day and for a number of people, and a saved ride keeps the link it was found with. This is that
// link for the leg's day (it is in its key) and for `n` people, null where it is right already; the other sites' searches
// carry neither. `search` is the plain search a partner link was made from, since a partner link's own address says nothing:
// while it fits, the partner link stays, else the plain search takes its place.
function linkFor({ url, search }, key, n) {
  const plain = search || url;
  if (!/^https:\/\/12go\.asia\//.test(plain || '')) return null;
  const now = new URL(plain);
  now.searchParams.set('date', legDay(key));
  now.searchParams.set('people', seats(n));
  return now.href === new URL(plain).href ? null : now.href;
}

// The trip with its rides for who travels now, on the days its legs have: a ride chosen at a price per person (`each`)
// counts for everyone, unless it is booked (it keeps what was booked), and the booking links of the rides chosen or saved
// to choose from open for them on that day. Saved with a change of travellers, and worked out again whenever a trip is
// shown: one planned without dates has its real days only later, and older trips were saved with links that stayed behind.
export function ridesForAll(trip) {
  const n = headsOf(trip), all = (m, fn) => Object.fromEntries(Object.entries(m).map(([k, x]) => [k, fn(k, x)]));
  const chosen = (k, c) => {
    const { search, ...rest } = c, link = c.ride && linkFor({ url: c.link, search }, k, n);
    return { ...(link ? { ...rest, link } : c), ...(c.each != null && !trip.marks?.[k]?.booked && { price: c.each * n, heads: n }) };
  };
  const option = (k, o) => { const url = o.book && linkFor(o.book, k, n); return url ? { ...o, book: { site: o.book.site, url, partner: false } } : o; };
  return { ...trip, ...(trip.choices && { choices: all(trip.choices, chosen) }), ...(trip.rides && { rides: all(trip.rides, (k, r) => ({ ...r, options: r.options.map((o) => option(k, o)) })) }) };
}

// The saved options of a leg, on its current date only: options for an earlier date of the same hop are not shown
export const ridesFor = (trip, key) => trip.rides?.[key]?.options || null;
// How long the ride chosen for a leg takes, in minutes: saved with it, or as the option it was chosen from says; null when neither does
export function rideMinutes(trip, key) {
  const c = trip.choices?.[key];
  return c?.minutes ?? (c?.ride ? ridesFor(trip, key)?.find((o) => o.mode === c.ride && (!o.depart || String(c.summary).includes(o.depart)))?.minutes : null) ?? null;
}
// The same options, and a ride chosen, as the planner and the assistant see them. A drive in the traveller's own car or a
// walk has nothing to book: no link or booking site, also on ones saved with one. On a trip without dates the days are only
// stand-ins, so no link opens on one. The plain search kept beside a partner link stays here.
export const shownRides = (trip, key) => ridesFor(trip, key)?.map(({ book, ...o }) => (!book || trip.undated || NO_BOOKING.has(o.mode) ? o : { ...o, book: { site: book.site, url: book.url, partner: book.partner } })) || null;
export const shownRide = (trip, { search, ...c }) => (NO_BOOKING.has(c.ride) ? { ...c, link: null, source: null } : c.ride && trip.undated ? { ...c, link: null } : c);

// One line for the chosen ride, with its times where calendar.mjs finds them: "Ferry, Opal Marine, 08:00–10:30, Ao Nang → Koh Lanta"
export function rideLine(o, l) {
  const times = o.depart ? `${o.depart}${o.arrive ? `–${o.arrive}` : ''}` : null;
  return [wayWord(o, l), o.operator, times, `${o.from_point || l.fromName} → ${o.to_point || l.toName}`].filter(Boolean).join(', ');
}

const dur = (m) => (m == null ? null : m < 60 ? `${m} min` : `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ''}`);
const money = (n, c) => `${c} ${Number.isInteger(n) ? n : n.toFixed(2)}`;
// One saved option as the assistant reads it: numbered for people, with the number choose_transport takes, which counts from 0
export function optionText(o, i, l) {
  return `${i + 1}. ${[`${wayWord(o, l)}${o.operator ? ` with ${o.operator}` : ''}`,
    o.depart ? `${o.depart}${o.arrive ? `–${o.arrive}` : ''}` : null, dur(o.minutes),
    o.price != null ? `${money(o.price, o.currency)}${o.per_person ? ' each' : ''}` : null,
    o.from_point ? `from ${o.from_point}` : null].filter(Boolean).join(', ')} (option ${i})`;
}

// A day of a trip as it is said: its date, or "Day 4" while the trip has no dates yet
export const dayText = (trip, iso) => (trip.undated ? `Day ${Math.round((Date.parse(`${iso}T00:00:00Z`) - Date.parse(`${trip.start}T00:00:00Z`)) / 864e5) + 1}` : iso);
// A leg as a reply names it: by its key, or without the day in it while the trip has no dates yet
export const legText = (trip, l) => (trip.undated ? `${l.fromName} → ${l.toName} on ${dayText(trip, l.date)}` : l.key);
export function registerTransportTools(server, { env, owner, store, mine, noTrip, viewResult }) {
  const partner = () => linksOn(env);
  const named = [...trackedSites(env)].map((k) => ({ '12go': '12Go', omio: 'Omio' })[k] || k);
  const commission = named.length ? ` ${named.join(' and ')} links carry Got a Plan's Travelpayouts partner ID, so Got a Plan may earn a commission on a booking; the price is the same either way.` : '';
  const legOf = (t, leg_key, { flightOk = false } = {}) => {
    const l = groundLeg(t, leg_key);
    if (!l) return { error: fail(`Trip ${t.id} has no leg ${leg_key}. Its legs are: ${legs(t).map((x) => x.key).join(', ')}.`) };
    if (l.mode === 'flight' && !flightOk) return { error: fail(`${leg_key} is a flight; flight_link or a flight search finds fares for it. To travel it overland instead, save_transport_options with overland true.`) };
    return { l };
  };

  server.registerTool('find_transport', {
    title: 'Find ferries, buses and trains',
    description: `Finds where to book a ferry, bus, minivan or train between two places on a day: a 12Go search in Asia, an Omio search in Europe, Busbud in Latin America, PeruRail and Inca Rail for Peru's trains, and the Rome2Rio route, each for the leg's own route and date, with the ride options saved for the leg. Give trip_id and leg_key for a ground leg of a saved trip, or from, to and date. Got a Plan has no timetable feed: times and prices are on the booking sites, and options worked out for a leg are saved with save_transport_options.${commission}`,
    inputSchema: {
      trip_id: z.string().max(40).optional().describe('Trip id from create_trip or list_trips; give it with leg_key, or leave it out and give from, to and date'),
      leg_key: z.string().max(80).optional().describe('Leg key from the trip\'s legs, such as "leg|LIS|OPO|2027-05-10"; needed with trip_id'),
      from: z.string().min(1).max(80).optional().describe('Town, island or pier, e.g. "Krabi"'),
      to: z.string().min(1).max(80).optional().describe('Town, island or pier to go to, e.g. "Koh Lanta"; needed with from and date'),
      date: DATE.optional().describe('Day of travel, YYYY-MM-DD; needed with from and to'),
      country: z.string().max(60).optional().describe('Country of the two places, e.g. "Thailand"'),
      adults: z.number().int().min(1).max(9).optional().describe('Number of adult travellers; left out, a saved trip\'s own number is used, otherwise 1'),
    },
    annotations: { title: 'Find ferries, buses and trains', readOnlyHint: true, openWorldHint: true },
  }, mine(async ({ trip_id, leg_key, from, to, date, country, adults }) => {
    let leg, rides = null;
    if (trip_id) {
      const t = store.getTrip(owner, trip_id);
      if (!t) return noTrip(trip_id);
      const ground = legs(t).filter((x) => x.mode !== 'flight');
      if (!leg_key) return fail(ground.length ? `Give leg_key, one of: ${ground.map((x) => x.key).join(', ')}.` : `"${t.name}" has no ferry or road legs.`);
      const { l, error } = legOf(t, leg_key, { flightOk: true });
      if (error) return error;
      if (t.undated) return fail(`This trip has no dates yet, and ferries, buses and trains are searched for a day: ask the traveller when they travel and set the first day with update_trip (start). Until then, say how ${l.fromName} → ${l.toName} is usually travelled, without a date.`);
      leg = { key: l.key, from: l.fromName, to: l.toName, date: l.date, mode: l.mode, ...(l.withCar && { withCar: true }), km: l.km ?? null, country: l.country, toCountry: l.toCountry || null, adults: adults || t.adults, ...(t.children?.length && { children: t.children }) };
      rides = shownRides(ridesForAll(t), l.key);
    } else {
      if (!from || !to || !date) return fail('Give trip_id and leg_key, or from, to and date.');
      leg = { key: null, from, to, date, mode: null, km: null, country: country || null, adults: adults || 1 };
    }
    const sites = await withPartnerLinks(searchSites(leg), { env });
    const lines = [`${leg.from} → ${leg.to}, ${leg.date}${leg.km ? `, about ${leg.km} km` : ''}${legHeader(leg) ? `, ${legHeader(leg)}` : ''}.`,
      ...sites.map((x) => `${x.site} (${x.what.charAt(0).toLowerCase()}${x.what.slice(1)}${x.opens === 'front' ? '; the link opens its front page, so say which places and day to put in' : x.sells && x.opens === 'route' ? '; the link opens the route, the day is still to be put in' : ''}): ${x.url}`),
      leg.withCar ? 'They travel by car: look for ferries that take cars, with the price including the car, unless the car stays behind, and say how long the drives to and from the ports are.' : null,
      rides?.length ? `Options saved for this leg:\n${rides.map((o, i) => optionText(o, i, leg)).join('\n')}` : leg.key ? 'No ride options saved for this leg yet.' : null].filter(Boolean);
    return { content: [text(lines.join('\n'))], structuredContent: { leg, sites, options: rides || [], partner: partner() } };
  }));

  const optionIn = z.object({
    mode: z.enum(MODES).describe('How the leg is made, e.g. ferry, bus, train; drive and walk have nothing to book'),
    operator: z.string().max(60).optional().describe('e.g. "Opal Marine", "Lomprayah", "Green Bus"'),
    depart: TIME.optional().describe('Usual departure, local time'),
    arrive: TIME.optional().describe('Usual arrival, local time'),
    minutes: z.number().int().min(5).max(4320).optional().describe('Journey length'),
    price: z.number().nonnegative().max(1e9).optional().describe('Usual price; per person unless per_person is false; for a drive, the fuel and tolls per vehicle'),
    currency: CURRENCY.optional().describe('The 3-letter currency code the price is in, such as EUR or USD; required when price is given'),
    per_person: z.boolean().optional().describe('True when the price is per person, false for the whole group or vehicle'),
    from_point: z.string().max(80).optional().describe('Pier, station or pick-up, e.g. "Nopparat Thara pier"'),
    to_point: z.string().max(80).optional().describe('Pier, station or drop-off where it arrives, e.g. "Saladan pier"'),
    note: z.string().max(160).optional().describe('e.g. "hotel pick-up included", "only Nov to Apr", "change at Krabi"'),
  });

  server.registerTool('save_transport_options', {
    title: 'Save ferry, bus or train options',
    description: 'Saves the ways to make one ferry or road leg of a trip, identified by leg_key from the trip\'s legs, so the planner shows them with a booking search for the leg\'s day: each with its mode (ferry, speedboat, bus, minivan, train, taxi, flight for a small plane such as a safari fly-in, combined; drive for the traveller\'s own car and walk for going on foot, which have nothing to book: no booking site is attached, and the price of a drive is the fuel and tolls, per vehicle), operator, usual departure and arrival times, journey length, usual price and where it leaves from. They replace the options saved for the leg before. Times and prices are shown as usual ones, to check on the booking site (a drive or walk has no booking).',
    inputSchema: { trip_id: z.string().max(40).describe('Trip id from create_trip or list_trips'), leg_key: z.string().max(80).describe('Leg key from the trip\'s legs, such as "leg|LIS|OPO|2027-05-10"'), options: z.array(optionIn).min(1).max(8).optional().describe('One to eight ways to make the leg; they replace the options saved before. Needed unless only overland is set'),
      overland: z.boolean().optional().describe('True for a leg Got a Plan worked out as a flight that the traveller will make overland (train, bus, boat or drive) instead: it becomes a ground leg that options can be saved for; false puts it back as a flight') },
    annotations: { title: 'Save ferry, bus or train options', readOnlyHint: false, destructiveHint: true, openWorldHint: false },
  }, mine(async ({ trip_id, leg_key, options, overland }) => {
    let t = store.getTrip(owner, trip_id);
    if (!t) return noTrip(trip_id);
    if (options?.some((o) => o.price != null && !o.currency)) return fail('Give the currency with each price.');   // before overland is saved
    if (overland !== undefined) {
      const hop = groundLeg(t, leg_key) || legs(t).find((x) => x.key === leg_key);
      if (!hop) return fail(`Trip ${t.id} has no leg ${leg_key}. Its legs are: ${legs(t).map((x) => x.key).join(', ')}.`);
      const home = hop.kind === 'out' || hop.kind === 'home';
      if (home && t.ticket) return fail('This trip is made from a return fare, so its flights from and to home stay. To go another way, make a new trip without a flight.');
      if (home && overland && !hop.canGround) return fail(`${hop.fromName} → ${hop.toName} is too far to go overland, so it stays a flight.`);
      if (t.marks?.[hop.key]?.booked) return fail(`${hop.fromName} → ${hop.toName} is marked booked: unmark it before changing how it is travelled.`);
      const modes = { ...(t.modes || {}) }, route = hopRoute(hop), at = (x) => legs(x).find((l) => hopRoute(l) === route);
      // Back to a flight: 'fly' keeps it one, also on a trip the traveller drives (now or later), where the car could make it
      const flies = at({ ...t, modes: { ...modes, [route]: 'fly' } })?.mode === 'flight';
      if (!overland && !flies && modes[route] !== true) return fail(`${hop.fromName} → ${hop.toName} is not a hop Got a Plan would fly, so it can't be made a flight.`);
      if (overland) modes[route] = true; else if (flies) modes[route] = 'fly'; else delete modes[route];
      const set = { ...t, modes: Object.keys(modes).length ? modes : undefined }, flight = at(set)?.mode === 'flight', stays = flight === (hop.mode === 'flight');
      if (overland && flight) return fail(`A flight is saved or marked booked for ${hop.fromName} → ${hop.toName}. If they go another way, clear it first (clear_flight, or mark_leg with booked false).`);
      // What was picked for the leg was a flight or a ride: it does not carry over to the other way of travelling
      const choices = { ...(t.choices || {}) }, rides = { ...(t.rides || {}) };
      if (!stays) { delete choices[hop.key]; delete rides[hop.key]; }
      t = store.putTrip(owner, { ...set, choices, rides });
      // The flight from or to home has another key once it is a ground leg: the options go to the leg as it is now. A hop
      // between two stops keeps its key, and `at` finds the first of several that join the same two airports
      if (!legs(t).some((l) => l.key === leg_key)) leg_key = at(t)?.key || leg_key;
      const driven = overland && at(t)?.selfDrive;
      if (!overland || !options?.length) return viewResult(t, driven ? `${hop.fromName} → ${hop.toName} is now a drive in the traveller's own car, with nothing to book.` : overland ? `${hop.fromName} → ${hop.toName} ${stays ? 'stays' : 'is now'} an overland leg; save_transport_options with its options, or find_transport for where to book it.` : flight ? `${hop.fromName} → ${hop.toName} ${stays ? 'stays' : 'is now'} a flight.` : `${hop.fromName} → ${hop.toName} is back to how Got a Plan travels it, not a flight.`);
    }
    if (!options?.length) return fail('Give options, or overland to switch the leg.');
    const { l, error } = legOf(t, leg_key);
    if (error) return error;
    const book = await bookingFor(t, l, env);
    // Read the trip again after the wait: a flight chosen while it ran must not be written over with the older copy
    t = store.getTrip(owner, trip_id);
    if (!t) return noTrip(trip_id);
    const again = legOf(t, leg_key);
    if (again.error) return again.error;
    const l2 = again.l;
    const clean = options.map((o) => ({ ...o, currency: o.currency ? o.currency.toUpperCase() : null, ...(!NO_BOOKING.has(o.mode) && { book: book(o) }) }));
    // Options for this hop on another date give way to these
    const rides = withoutLeg(t.rides, legs(t), leg_key);
    rides[leg_key] = { options: clean, names: [l2.fromName, l2.toName], at: new Date().toISOString() };
    return viewResult(store.putTrip(owner, { ...t, rides }), `Saved ${clean.length} way${clean.length === 1 ? '' : 's'} to get from ${l2.fromName} to ${l2.toName} on ${dayText(t, l2.date)}:\n${clean.map((o, i) => optionText(o, i, l2)).join('\n')}`);
  }));

  server.registerTool('choose_transport', {
    title: 'Choose a ferry, bus or train for a leg',
    description: 'Saves the ride the traveller picked for one ferry or road leg of a trip: option is its position in the options saved for the leg, counted from 0. After the trip\'s dates moved, same_ride keeps the ride chosen for the old date on the leg\'s new date instead (not booked; its times are the usual ones, to check on the booking site). Booking itself happens on the booking site; mark_leg marks it booked. clear_flight removes the choice again.',
    inputSchema: { trip_id: z.string().max(40).describe('Trip id from create_trip or list_trips'), leg_key: z.string().max(80).describe('Leg key from the trip\'s legs, such as "leg|LIS|OPO|2027-05-10"'), option: z.number().int().min(0).max(7).optional().describe('Position of the ride in the options saved for the leg, counted from 0; needed unless same_ride is true'),
      same_ride: z.boolean().optional().describe('True to keep the ride chosen for this hop before its date moved, on the new date') },
    annotations: { title: 'Choose a ferry, bus or train for a leg', readOnlyHint: false, destructiveHint: true, openWorldHint: false },
  }, mine(async ({ trip_id, leg_key, option, same_ride }) => {
    const t = store.getTrip(owner, trip_id);
    if (!t) return noTrip(trip_id);
    const { l, error } = legOf(t, leg_key);
    if (error) return error;
    const all = legs(t);
    if (same_ride) return keepRide(t, l, all);
    const others = withoutLeg(t.choices, all, leg_key);
    if (option == null) return fail('Give option, the position of the ride in the options saved for the leg, or same_ride to keep the ride chosen before the date moved.');
    const list = ridesFor(t, leg_key) || [];
    const o = list[option];
    if (!o) return fail(list.length ? `Leg ${leg_key} has ${list.length} options, numbered 0 to ${list.length - 1}.` : `No options are saved for ${leg_key} yet: save_transport_options saves them.`);
    const single = o.price != null && o.per_person !== false && o.mode !== 'drive', total = o.price == null ? null : single ? o.price * headsOf(t) : o.price;
    const line = rideLine(o, l);
    others[leg_key] = { summary: line, ...(o.mode === 'combined' && { word: wayWord(o, l) }), ...(o.minutes && { minutes: o.minutes }), price: total, currency: o.currency || null, ...(!NO_BOOKING.has(o.mode) && { heads: headsOf(t), ...(single && { each: o.price }) }), link: NO_BOOKING.has(o.mode) ? null : o.book?.url || null, ...(!NO_BOOKING.has(o.mode) && o.book?.search && { search: o.book.search }), source: NO_BOOKING.has(o.mode) ? null : o.book?.site || null, ride: o.mode, names: [l.fromName, l.toName], at: new Date().toISOString() };
    // Nothing to book for a drive or walk: a booked mark left from before the choice goes
    // So does one that belongs to another ride: its confirmation number and price paid are not this one's. With no ride
    // chosen yet, the choice says which one they booked. The same company, times and places are the same ride, whatever its
    // first word says now (a combined ride is named by what is saved with it)
    const rest = (text) => String(text || '').split(', ').slice(1).join(', ');
    const mark = t.marks?.[leg_key], was = t.choices?.[leg_key], swapped = !!mark?.booked && !!was && ((!!was.ride && was.ride !== o.mode) || rest(was.summary) !== rest(line));
    // A drive's mark is the rental car's: its number and price are no ticket for the train picked instead
    const car = !!mark?.booked && !!mark.drive && !NO_BOOKING.has(o.mode) && !swapped;
    const marks = (NO_BOOKING.has(o.mode) || swapped || car) && mark?.booked ? Object.fromEntries(Object.entries(t.marks).filter(([k]) => k !== leg_key)) : t.marks;
    return viewResult(store.putTrip(owner, { ...t, choices: others, ...(marks && { marks }) }), `Saved for ${l.fromName} → ${l.toName} on ${dayText(t, l.date)}: ${line}${total != null ? ` (${money(total, o.currency)} for ${headsOf(t)})` : ''}.${car ? ` The leg was marked booked as a drive (${[mark.note, mark.paid && money(mark.paid.price, mark.paid.currency)].filter(Boolean).join(', ') || 'a rental car'}); that mark, its note and the price paid are taken off this leg, so the new ride is not booked. Tell the traveller: the car itself is still booked with its company, and another drive of the trip can be marked with it.` : ''}${swapped ? ` The leg was marked booked for the ride before (${was.summary}${mark.note ? `; ${mark.note}` : ''}); that mark, its note and the price paid are taken off, so the new ride is not booked. Tell the traveller: Got a Plan cancels nothing, so a ticket they no longer want is changed or cancelled with the company.` : ''}`);
  }));

  // The ride chosen for this hop on its old date, moved to the new one: the booking search follows the new day, and the
  // options worked out for the hop come along (usual times and prices don't change with the day). Not booked: a ride
  // booked for the old day has to be changed with the company.
  async function keepRide(t, l, all) {
    const oldKey = t.choices?.[l.key] ? null : movedKeys(t.choices, all).get(l.key), c = oldKey && t.choices[oldKey];
    if (!c) return fail(`No ride was chosen for ${l.fromName} → ${l.toName} before its date moved.`);
    const booked = !!t.marks?.[oldKey]?.booked;
    const book = await bookingFor(t, l, env);
    // Read the trip again after the wait, so a choice saved meanwhile is not written over
    t = store.getTrip(owner, t.id);
    if (!t) return fail('That trip was deleted.');
    const { error } = legOf(t, l.key);
    if (error) return error;                                                          // its day moved again meanwhile
    if (!t.choices?.[oldKey]) return fail(`The ride chosen for ${l.fromName} → ${l.toName} was removed meanwhile.`);
    const others = withoutLeg(t.choices, legs(t), l.key);
    const fresh = (o) => NO_BOOKING.has(o.mode) ? o : ({ ...o, book: book(o) });
    const { search, ...rest } = c, linked = c.link && !NO_BOOKING.has(c.ride), shop = book({ mode: c.ride, operator: c.summary });
    others[l.key] = { ...rest, link: linked ? shop.url : null, ...(linked && shop.search && { search: shop.search }), source: c.link ? shop.site : c.source || null, names: [l.fromName, l.toName], at: new Date().toISOString() };
    const rides = Object.fromEntries(Object.entries(t.rides || {}).filter(([k]) => k !== oldKey));
    const opts = t.rides?.[oldKey]?.options;
    if (t.rides?.[l.key]) rides[l.key] = t.rides[l.key];
    else if (opts?.length) rides[l.key] = { options: opts.map(fresh), names: [l.fromName, l.toName], at: new Date().toISOString() };
    // Not booked for the new day, so at a price per person it counts for all who travel. The old booking waits for no leg any more
    const moved = { ...t, choices: others, rides, ...(booked && { marks: { ...t.marks, [oldKey]: { ...t.marks[oldKey], kept: true } } }) };
    const saved = store.putTrip(owner, ridesForAll(moved));
    return viewResult(saved, `Kept ${c.summary} for ${l.fromName} → ${l.toName}, now on ${dayText(t, l.date)} (was ${dayText(t, legDay(oldKey))}). ${NO_BOOKING.has(c.ride) ? '' : `Check its times on ${book.site} for the new day.`}${booked ? ' It was marked booked for the old day: change the booking with the company, then mark it booked again.' : ''}`);
  }
}
