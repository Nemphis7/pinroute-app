// Hotels per stop through Booking.com. Got a Plan has no hotel API: Booking.com keeps its Demand API for Managed
// Affiliate Partners with a contract, so each stop gets a Booking.com search for its place and dates, where the
// traveller compares and books. Claude can search hotels with whatever tools the traveller has connected (the
// Booking.com connector, for one) and saves the stay picked with choose_stay, the way flights work.
//
// Partner links, when set up on the server:
// - BOOKING_AID: a Booking.com affiliate ID, added as aid= (partners of the direct programme)
// - BOOKING_LINK_TEMPLATE: a tracking link from an affiliate network (CJ, CityAds, ...) with {url} where the
//   Booking.com address goes, e.g. https://www.anrdoezrs.net/click-<PID>-<AID>?url={url}
import { z } from 'zod';
import { webLink } from './links.mjs';
import { DATE, CURRENCY, text, fail } from './fields.mjs';
import { schedule, stayKey, stopsNamed, noStopAt } from './trips.mjs';
import { landOf } from './land.mjs';
import { hotelAlternatives, withKind } from './partners.mjs';
import { isSight, isOwn, OWN_PLACE } from '../ui/todo.js';   // pure: no screen
import { headsOf, headsFor } from '../ui/heads.js';   // pure too
import { cancelUntil } from '../ui/cancel.js';   // pure too
import { savedPartnerLinks, programmeOf } from './savedlinks.mjs';

const template = (env) => {
  const t = String(env.BOOKING_LINK_TEMPLATE || '').trim();
  return /^https:\/\/[^\s]+$/.test(t) && t.includes('{url}') ? t : null;
};
// Other hotel programmes that are switched on (Expedia, Hotels.com), for the "Also on" links of a stop
export const alsoOn = (env = process.env) => withKind('hotel', env).length > 0;
export const linksOn = (env = process.env) => !!(template(env) || /^\d+$/.test(String(env.BOOKING_AID || '').trim()));

// Where a stop is, in words Booking.com's search understands: "Khao Sok, Thailand", "Hoi An, Vietnam"
export function placeQuery(stop) {
  const country = landOf(stop);
  // "Tambopata (Amazon lodge)" searches for Tambopata: a note in brackets is for the traveller, not for Booking.com
  const place = String(stop.place || '').replace(/\s*\([^)]*\)\s*/g, ' ').trim() || String(stop.place || '').trim();
  return country && !place.toLowerCase().includes(country.toLowerCase()) ? `${place}, ${country}` : place;
}

const areaQuery = (stop, area) => (area && !placeQuery(stop).toLowerCase().includes(area.toLowerCase()) ? `${area}, ${placeQuery(stop)}` : placeQuery(stop));

// What the traveller wants from a place to stay, set once per trip with set_hotel_prefs or the chips in the planner.
// Each choice narrows the stop's Booking.com search where Booking.com has a filter for it (nflt, its filter list, and
// order, its sort), and every choice goes into what Claude is asked to look for. Location, quiet, parking and step-free
// have no Booking.com filter that is sure to work (a "near the centre" filter empties an island search), so they shape
// Claude's search only.
export const PRICE_LEVELS = {
  budget: { label: 'Budget', ask: 'a low price, good value for money', nflt: ['pri=1', 'pri=2'], order: 'price' },
  mid: { label: 'Mid-range', ask: 'a mid-range price, 3 to 4 stars', nflt: ['class=3', 'class=4'] },
  luxury: { label: 'Luxury', ask: 'a luxury place, 4 or 5 stars', nflt: ['class=4', 'class=5'] },
};
export const HOTEL_WANTS = {
  clean: { label: 'Very clean', ask: 'spotless rooms, with high cleanliness scores in reviews', nflt: ['review_score=80'] },
  location: { label: 'Great location', ask: 'a central spot, close to the sights, beach or restaurants on foot' },
  breakfast: { label: 'Breakfast', ask: 'breakfast included', nflt: ['mealplan=1'] },
  // Booking.com's meal filter: 3 is all meals included (full board), 4 all-inclusive; values of one filter count as "or"
  allinc: { label: 'All-inclusive', ask: 'all-inclusive or full board: meals included, and drinks where possible', nflt: ['mealplan=3', 'mealplan=4'] },
  pool: { label: 'Pool', ask: 'a swimming pool', nflt: ['hotelfacility=433'] },
  family: { label: 'Family-friendly', ask: 'family rooms and good for children', nflt: ['hotelfacility=28'] },
  quiet: { label: 'Quiet', ask: 'a quiet place away from nightlife and road noise' },
  parking: { label: 'Parking', ask: 'parking at the place or close by, with what it costs' },
  stepfree: { label: 'Step-free', ask: 'step-free access from the street to the room' },
  cancel: { label: 'Free cancellation', ask: 'free cancellation', nflt: ['fc=2'] },
};
// The meals a chosen stay includes, as the hotel sells it
export const MEALS = { room: 'Room only', breakfast: 'Breakfast included', half: 'Half board', full: 'Full board', all: 'All-inclusive' };
// What is kept under a place's name, whatever the place is called (never something every object has)
const ownOf = (o, key) => (o && Object.hasOwn(o, key) ? o[key] : undefined);
// A stop's own preferences, when the traveller set some just for that place, else the trip's
export const prefsFor = (trip, place) => cleanPrefs(ownOf(trip.placePrefs, place) || trip.hotelPrefs);
export const cleanPrefs = (p) => {
  const price = p?.price && PRICE_LEVELS[p.price] ? p.price : null;
  const wants = Object.keys(HOTEL_WANTS).filter((k) => (p?.wants || []).includes(k));
  return price || wants.length ? { price, wants } : null;
};
// "a mid-range price, 3 to 4 stars; breakfast included; a swimming pool", or '' with nothing set
export function prefsAsk(p) {
  const c = cleanPrefs(p);
  if (!c) return '';
  return [c.price && PRICE_LEVELS[c.price].ask, ...c.wants.map((k) => HOTEL_WANTS[k].ask)].filter(Boolean).join('; ');
}
// The Booking.com filters the choices map to: { nflt: 'class=3;class=4;mealplan=1', order: 'price' }
export function bookingFilters(p) {
  const c = cleanPrefs(p);
  if (!c) return {};
  const parts = [...(c.price ? PRICE_LEVELS[c.price].nflt : []), ...c.wants.flatMap((k) => HOTEL_WANTS[k].nflt || [])];
  return { ...(parts.length && { nflt: [...new Set(parts)].join(';') }), ...(c.price && PRICE_LEVELS[c.price].order && { order: PRICE_LEVELS[c.price].order }) };
}

// children: their ages; Booking.com wants one age per child
export function searchUrl({ place, checkin, checkout, adults = 2, rooms = 1, children = [], prefs = null }) {
  const kids = (children || []).slice(0, 10);
  const q = new URLSearchParams({
    ss: place, checkin, checkout, group_adults: String(Math.max(1, Math.min(30, adults))), no_rooms: String(Math.max(1, Math.min(30, rooms))), group_children: String(kids.length),
    ...bookingFilters(prefs),
  });
  for (const a of kids) q.append('age', String(Math.max(0, Math.min(17, a))));
  return `https://www.booking.com/searchresults.html?${q}`;
}

export function partnerUrl(url, env = process.env) {
  const t = template(env);
  if (t) return t.replace('{url}', encodeURIComponent(url));
  const aid = String(env.BOOKING_AID || '').trim();
  return /^\d+$/.test(aid) ? `${url}&aid=${aid}&label=pinroute` : url;
}

// A hotel page saved from a Booking.com search or connector gets the partner tag too, so booking it there still counts
export function tagHotelLink(link, env = process.env) {
  if (!link || !linksOn(env)) return link || null;
  let u;
  try { u = new URL(link); } catch { return link; }
  if (!/(^|\.)booking\.com$/i.test(u.hostname)) return link;
  if (template(env)) return partnerUrl(link, env);
  u.searchParams.set('aid', String(env.BOOKING_AID).trim());
  u.searchParams.set('label', 'pinroute');
  return u.toString();
}

// A hotel page saved for other dates, moved onto a stay's new ones: date fields (check-in, from, start ...) whose
// value was the old check-in or check-out day, Booking.com's split day fields, and a length of stay in nights. Only
// those values are rewritten, each where it stands; the rest of the address stays exactly as it was written, and an
// address with nothing to move comes back unchanged.
const DATE_KEY = /check|chk|arriv|depart|date|start|end|from|^to$|in$|out$/i;
const NIGHTS_KEY = /^(los|nights|length_?of_?stay)$/i;
export const nightsOf = (a, b) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 864e5);
export function redateLink(link, was, now) {
  let u;
  try { u = new URL(link); } catch { return link; }
  if (!u.search) return link;
  const [n0, n1] = [String(nightsOf(was.checkin, was.checkout)), String(nightsOf(now.checkin, now.checkout))];
  const split = {};
  for (const side of ['checkin', 'checkout']) {
    const [y, m, d] = was[side].split('-').map(Number), [ny, nm, nd] = now[side].split('-').map(Number);
    if (['year', 'month', 'monthday'].every((f, i) => Number(u.searchParams.get(`${side}_${f}`)) === [y, m, d][i])) Object.assign(split, { [`${side}_year`]: ny, [`${side}_month`]: nm, [`${side}_monthday`]: nd });
  }
  const dec = (x) => { try { return decodeURIComponent(x.replace(/\+/g, ' ')); } catch { return x; } };
  let changed = false;
  const parts = u.search.slice(1).split('&').map((part) => {
    const i = part.indexOf('=');
    if (i < 0) return part;
    const k = dec(part.slice(0, i)), v = dec(part.slice(i + 1));
    const to = DATE_KEY.test(k) && v === was.checkin ? now.checkin : DATE_KEY.test(k) && v === was.checkout ? now.checkout
      : NIGHTS_KEY.test(k) && v === n0 ? n1 : k in split && Number(v) !== split[k] ? String(split[k]) : null;
    if (to == null || to === v) return part;
    changed = true;
    return `${part.slice(0, i)}=${encodeURIComponent(to)}`;
  });
  if (!changed) return link;
  u.search = parts.join('&');
  return u.toString();
}

// The travellers changed (`was` and `now`: a trip's adults and its children's ages): a Booking.com page saved for all who
// travelled opens for all who travel now, so the price checked there is theirs. A page that says nothing of who stays, or
// was for others (one room of two), and one on another site come back as they were written.
export function partyLink(link, was, now) {
  let u;
  try { u = new URL(link); } catch { return link; }
  const kids = (t) => t.children || [], q = u.searchParams;
  if (!/(^|\.)booking\.com$/i.test(u.hostname) || q.get('group_adults') !== String(was.adults) || Number(q.get('group_children') || 0) !== kids(was).length) return link;
  // The page's own fields for the rooms (req_…) repeat the party: without them it goes by these
  const rest = u.search.slice(1).split('&').filter((part) => !/^(?:(?:group|req)_(?:adults|children)|(?:req_)?age)=/.test(part));
  u.search = [...rest, `group_adults=${now.adults}`, `group_children=${kids(now).length}`, ...kids(now).map((age) => `age=${age}`)].join('&');
  return u.toString();
}
// The hotels chosen and the ones saved to choose from, with their pages for who travels now: what of the trip `next`
// changes, nothing when the travellers are the same as on `was`
export function linksForAll(next, was) {
  const who = (t) => JSON.stringify([t.adults, t.children || []]), turn = (x) => (x.link ? { ...x, link: partyLink(x.link, was, next) } : x);
  if (who(next) === who(was)) return {};
  const all = (m, fn) => Object.fromEntries(Object.entries(m).map(([k, x]) => [k, fn(x)]));
  return { ...(next.stays && { stays: all(next.stays, turn) }), ...(next.stayOptions && { stayOptions: all(next.stayOptions, (list) => list.map(turn)) }) };
}

// The planner sends back the tagged link it was shown: the address saved before (or the option's) stays as it was
export const keepRaw = (saved, incoming, env = process.env) => {
  const list = [].concat(saved).filter(Boolean);
  return incoming ? list.find((x) => tagHotelLink(x, env) === incoming) || incoming : null;
};

// A saved stay without the note of which visit it is for (noteVisits), which only tells them apart
const withoutVisit = ({ visit, visits, ...st }) => st;

// A stay as the planner shows it. Its partner link (plink) is shown only while the programme it was made for is still
// on; switched off, the page itself is shown again and nothing says partner.
function shownStay(st, env) {
  const { plink, partner, ...rest } = withoutVisit(st);
  if (plink && programmeOf(st.link, 'hotel', env)) return { ...rest, link: plink, partner };
  return { ...rest, link: tagHotelLink(st.link, env), ...(partner === true ? { partner: true } : {}) };
}

export { stayKey };
const stayPlace = (key) => String(key).split('|')[1];

// The nights to book: every stop with at least one night, with its dates, a Booking.com link and the stay saved for it.
// A stay saved before the dates moved shows as "stale" until it is chosen again or cleared.
export function stays(trip, env = process.env) {
  const saved = trip.stays || {};
  const rows = schedule(trip).filter((s) => s.nights > 0);
  const current = new Set(rows.map(stayKey));
  // A stay left on old dates belongs to one stop only, so a place visited twice does not show it on both: to the visit it
  // was saved for (noteVisits), while the place is visited as often as then; else, or when that visit now has the very
  // dates of another hotel, the nearest free stop by check-in takes it, so none is out of sight while a stop is free
  const gap = (a, b) => Math.abs(Date.parse(`${a}T00:00:00Z`) - Date.parse(`${b}T00:00:00Z`));
  const left = new Set(Object.keys(saved).filter((k) => !current.has(k)).sort((a, b) => a.split('|')[2].localeCompare(b.split('|')[2])));
  const taken = new Map(), free = (s) => !saved[stayKey(s)] && !taken.has(stayKey(s));
  const give = (k, s) => { if (s && free(s)) { taken.set(stayKey(s), k); left.delete(k); } };
  const visitsOf = (k) => rows.filter((s) => s.place === stayPlace(k));
  for (const k of left) { const at = visitsOf(k); if (saved[k]?.visits === at.length) give(k, at[saved[k].visit]); }
  for (const k of left) give(k, visitsOf(k).filter(free).sort((a, b) => gap(a.arrive, k.split('|')[2]) - gap(b.arrive, k.split('|')[2]))[0]);
  return rows.map((s) => {
    const key = stayKey(s);
    // plink: the saved page as a partner link, made when it was chosen on a hotel programme that is on (src/savedlinks.mjs)
    const chosen = saved[key] ? shownStay(saved[key], env) : null;
    const options = (trip.stayOptions?.[key] || []).map((o) => ({ ...o, link: tagHotelLink(o.link, env) }));
    const oldKey = chosen ? null : taken.get(key), old = oldKey && [oldKey, saved[oldKey]];
    const prefs = prefsFor(trip, s.place), own = !!ownOf(trip.placePrefs, s.place);
    // The part of town picked narrows the search: "Le Marais, Paris, France"
    const areas = ownOf(trip.stayAreas, s.place) || null;
    const link = partnerUrl(searchUrl({ place: areaQuery(s, areas?.pick), checkin: s.arrive, checkout: s.depart, adults: trip.adults, children: trip.children, rooms: trip.rooms || 1, prefs }), env);
    return { key, stop: s.i, place: s.place, checkin: s.arrive, checkout: s.depart, nights: s.nights, link, chosen, options, prefs, ownPrefs: own, areas,
      stale: old ? { ...withoutVisit(old[1]), checkin: old[0].split('|')[2], checkout: old[0].split('|')[3] } : null };
  });
}

// What to see comes before where to stay, since the area to stay in follows from it. For the stops whose hotel is still
// open and which have nothing to see chosen: what is saved there (the traveller may not know it is), or that nothing is.
// It says when to bring it up, not to do so now: it comes with every look at the trip. picksOf(place) gives the saved
// picks, or nothing where they are not known; a place where everything was skipped has its answer, and a single night on
// the way needs a bed, not sights.
const some = (list, most) => (list.length > most ? `${list.slice(0, most).join(', ')} and ${list.length - most} more` : list.length > 1 ? `${list.slice(0, -1).join(', ')} and ${list.at(-1)}` : list[0]);
export function seeFirst(stays, picksOf) {
  const none = [], parts = [];
  for (const place of new Set(stays.filter((st) => !st.chosen && st.nights !== 1).map((st) => st.place))) {
    const list = picksOf(place)?.filter(isSight);
    if (!list) continue;
    if (!list.length) none.push(place);
    else if (list.every((p) => !p.status)) parts.push(`${list.length} saved for ${place} and none chosen yet (${some(list.map((p) => p.name), 3)})`);
  }
  if (none.length) parts.push(`nothing saved yet for ${some(none, 3)}`);
  return parts.length ? ` Things to see come before the hotel, as the area to stay in follows from them: ${some(parts, 3)}. When sights or a hotel there come up, name what is saved or suggest a few (save_local_picks) and ask which they want, unless the chat already says so or they leave it to you; the planner in the chat shows them as photos on the map to tap.` : '';
}

const PRICE = z.enum(Object.keys(PRICE_LEVELS));
const WANTS = z.array(z.enum(Object.keys(HOTEL_WANTS))).max(Object.keys(HOTEL_WANTS).length);
const wantsLine = (prefs) => (prefs ? `\nThe traveller wants: ${prefsAsk(prefs)}. The Booking.com link is already filtered for what Booking.com can filter; weigh the rest (and reviews) when suggesting where to stay.` : '');
// Stays to choose where nothing says what the traveller wants from a place to stay (neither the trip's choices nor the
// place's own): the assistant asks first, place by place, since a beach stop and a city stop seldom want the same
export function askPrefsLine(list) {
  const places = [...new Set(list.filter((s) => !s.chosen && !s.prefs && !s.ownPrefs).map((s) => s.place))];
  if (!places.length) return '';
  const where = places.length > 4 ? `${places.slice(0, 4).join(', ')} and the other stops` : places.length > 1 ? `${places.slice(0, -1).join(', ')} and ${places.at(-1)}` : places[0];
  return `\nNothing is saved yet about what the traveller wants from a place to stay in ${where}. Unless the chat already answers that or leaves it to you, ask first, in one short question, what they want from a hotel there (price level, breakfast or all-inclusive, pool, quiet, family rooms, parking, step-free access, free cancellation)${places.length > 1 ? ', place by place where the stops differ (a beach stop and a city stop seldom want the same)' : ''}; save the answer with set_hotel_prefs (place for one stop only; with place and wants [] when they want nothing in particular there, which ends this question), then suggest places to stay.`;
}
const MEAL = z.enum(Object.keys(MEALS));
// A trip by car needs somewhere to leave it, whether or not they thought of saying so
const byCar = (t) => !!t.selfDrive || t.there === 'car' || t.around === 'car';
const carLine = (t, prefs) => (byCar(t) && !prefs?.wants.includes('parking') ? '\nThey travel by car: look at parking for every hotel you suggest, and say what it costs or that you don\'t know.' : '');

// Where in town: in a town or city the area comes before the hotel, and it follows from what they want to see. For the
// stops still without a hotel or hotel cards: the areas suggested and not chosen yet, the one chosen, or, where they said
// what they want to see, how to suggest some. picksOf(place) gives the saved picks. Without dates an area can be chosen,
// but no hotel looked for. Areas saved as [] say there is nothing to choose between there, which ends the question.
export function areaLine(list, { picksOf = () => null, undated = false } = {}) {
  const left = list.filter((s) => !s.chosen && !s.options?.length && s.nights > 1).filter((s, i, all) => all.findIndex((o) => o.place === s.place) === i);
  const picked = undated ? [] : left.filter((s) => s.areas?.pick), asked = left.filter((s) => s.areas?.list.length && !s.areas.pick);
  const none = left.filter((s) => !s.areas && picksOf(s.place)?.some((p) => isSight(p) && p.status === 'keep'));
  return `${picked.length ? `\nArea chosen: ${picked.map((s) => `${s.areas.pick} (${s.place})`).join(', ')}. Look for hotels there, and save the best with save_stay_options, each with its photo and position where the hotel search gives them.` : ''}${
    asked.length ? `\nAreas suggested and not chosen yet: ${asked.map((s) => `${s.areas.list.map((a) => a.name).join(', ')} (${s.place})`).join('; ')}. Ask which one before naming hotels, unless they leave it to you.` : ''}${
    none.length ? `\nThey said what they want to see in ${some(none.map((s) => s.place), 3)}, so the area to stay in comes next: suggest two to four that suit it and them (set_hotel_prefs with place and areas), which the planner shows with photos on the map, and look for hotels in the one they pick. When they already named an area, save it as area; where there is nothing to choose between, such as a small beach or a lodge, save areas [] and go on to hotels.` : ''}`;
}
const AREA = z.object({
  name: z.string().min(1).max(60).describe('Name of the area as Booking.com knows it, such as "Le Marais"'),
  why: z.string().min(1).max(140).describe('Why it suits this traveller, in one short line: what it is like, and what it is close to'),
  lat: z.number().min(-90).max(90).describe('Latitude of its middle'),
  lon: z.number().min(-180).max(180).describe('Longitude of its middle'),
});
// A hotel's photo is shown from where its search result has it; the planner may load pictures from Booking.com's image host only
export const PHOTO_HOST = 'https://*.bstatic.com';
const hotelPhoto = (u) => { try { const x = new URL(u); return x.protocol === 'https:' && /\.bstatic\.com$/i.test(x.hostname); } catch { return false; } };
const PHOTO = z.string().max(400).refine(hotelPhoto, 'The photo address exactly as Booking.com\'s hotel search gave it (on bstatic.com)');

export function registerHotelTools(server, { env, owner, store, mine, noTrip, viewResult }) {
  const commission = linksOn(env) ? ' The link carries Got a Plan\'s Booking.com partner ID, so Got a Plan may earn a commission on a booking; the price is the same either way.' : '';
  const alsoNote = alsoOn(env) ? ' With other hotel partners switched on (Expedia, Hotels.com), each stop also has up to two "also" links, which carry Got a Plan\'s partner ID the same way.' : '';

  server.registerTool('hotel_link', {
    title: 'Hotel link on Booking.com',
    description: `Makes a link to a Booking.com search for hotels at a place and dates, where the traveller can compare and book. Give trip_id to get one link per stop of a saved trip, with each stop's check-in and check-out dates; add stop for one stop only. Or give place, checkin and checkout.${commission}${alsoNote}`,
    inputSchema: {
      trip_id: z.string().max(40).optional().describe('Trip id from create_trip or list_trips; give it for the stops of a saved trip, or leave it out and give place with checkin and checkout'),
      stop: z.number().int().min(0).max(19).optional().describe('Position of the stop, 0 for the first'),
      place: z.string().min(1).max(120).optional().describe('Town or area and country, e.g. "Hoi An, Vietnam"'),
      checkin: DATE.optional().describe('Check-in date, YYYY-MM-DD; needed with place, ignored when trip_id is given'),
      checkout: DATE.optional().describe('Check-out date, YYYY-MM-DD, after the check-in; needed with place, ignored when trip_id is given'),
      adults: z.number().int().min(1).max(30).optional().describe('Number of adult travellers; left out, a saved trip\'s own number is used and a search by place uses 2'),
      children: z.array(z.number().int().min(0).max(17)).max(10).optional().describe('The ages of the children, one each; a trip uses its own'),
      rooms: z.number().int().min(1).max(30).optional().describe('Number of rooms; 1 if left out'),
      price: PRICE.optional().describe('Price level for a search by place; a trip uses its saved hotel preferences'),
      wants: WANTS.optional().describe('What matters for a search by place; a trip uses its saved hotel preferences'),
    },
    annotations: { title: 'Hotel link on Booking.com', readOnlyHint: true, openWorldHint: true },
  }, mine(async ({ trip_id, stop, place, checkin, checkout, adults, children, rooms, price, wants }) => {
    const partner = linksOn(env);
    if (trip_id) {
      const t = store.getTrip(owner, trip_id);
      if (!t) return noTrip(trip_id);
      if (t.undated) return fail('This trip has no dates yet, and a hotel search needs them: ask the traveller when they travel and set the first day with update_trip (start).');
      let list = stays({ ...t, ...(adults && { adults }), ...(children && { children }), ...(rooms && { rooms }) }, env);
      if (stop != null) {
        if (!t.stops[stop]) return fail(`Trip ${trip_id} has ${t.stops.length} stop${t.stops.length === 1 ? "" : "s"}, numbered 0 to ${t.stops.length - 1}.`);
        list = list.filter((s) => s.stop === stop);
        if (!list.length) return fail(`${t.stops[stop].place} has no nights in this trip, so there is no hotel to book there.`);
      }
      if (!list.length) return fail(`"${t.name}" has no nights at any stop yet.`);
      const also = await hotelAlternatives(list.map((s) => ({ ...s, place: placeQuery(t.stops[s.stop] || s) })), { adults: adults || t.adults, children: children || t.children, rooms: rooms || t.rooms }, env);
      list.forEach((s, i) => { s.also = also[i]; });
      const lines = list.map((s) => `${s.place}, ${s.checkin} to ${s.checkout} (${s.nights} night${s.nights === 1 ? '' : 's'})${s.chosen ? `, saved: ${s.chosen.name}${s.chosen.meals ? ` (${MEALS[s.chosen.meals].toLowerCase()})` : ''}` : ''}${s.ownPrefs ? `, here the traveller wants ${prefsAsk(s.prefs) || 'nothing in particular'}` : ''}: ${s.link}${s.also.length ? ` (also ${s.also.map((a) => `${a.site}: ${a.url}`).join(' · ')})` : ''}`);
      const prefs = cleanPrefs(t.hotelPrefs);
      return { content: [text(lines.join('\n') + wantsLine(prefs) + carLine(t, prefs) + seeFirst(list.filter((x) => x.checkout >= new Date().toISOString().slice(0, 10)), (p) => store.getPicks(owner, p)).replace(/^ /, '\n') + askPrefsLine(list) + areaLine(list.filter((x) => x.checkout > new Date().toISOString().slice(0, 10)), { picksOf: (p) => store.getPicks(owner, p) }))], structuredContent: { trip_id, stays: list.map(({ key, stop: i, place: p, checkin: a, checkout: b, nights, link, chosen, prefs: sp, ownPrefs, also }) => ({ key, stop: i, place: p, checkin: a, checkout: b, nights, url: link, also, chosen, ...(ownPrefs && { prefs: sp }) })), prefs, partner } };
    }
    if (!place || !checkin || !checkout) return fail('Give trip_id, or place with checkin and checkout.');
    if (checkout <= checkin) return fail('The check-out date must be after the check-in date.');
    const prefs = cleanPrefs({ price, wants });
    const url = partnerUrl(searchUrl({ place, checkin, checkout, adults: adults || 2, children, rooms: rooms || 1, prefs }), env);
    const [also] = await hotelAlternatives([{ place, checkin, checkout }], { adults: adults || 2, children, rooms: rooms || 1 }, env);
    return { content: [text(url + (also.length ? `\nAlso: ${also.map((a) => `${a.site}: ${a.url}`).join(' · ')}` : '') + wantsLine(prefs))], structuredContent: { url, also, prefs, partner } };
  }));

  server.registerTool('set_hotel_prefs', {
    title: 'Set what matters in a hotel',
    description: `Saves what the traveller wants from the places they stay on a trip, for every stop, or with place for one place only (a jungle lodge or a one-night stop that needs something else): a price level (${Object.entries(PRICE_LEVELS).map(([k, v]) => `${k}: ${v.label}`).join(', ')}) and what matters (${Object.entries(HOTEL_WANTS).map(([k, v]) => `${k}: ${v.label}`).join(', ')}). `
      + 'The stops\' Booking.com searches from hotel_link are filtered by them where Booking.com can, and hotel searches should look for all of them. The planner shows them as chips the traveller taps. Both fields replace what was saved; give price null and wants [] to clear. With place, same_as_trip true removes that place\'s own choices so it follows the trip again. '
      + 'Also with place: areas saves two to four parts of a town or city that suit the traveller, near what they want to see, which the planner shows with photos on the map to pick from; area saves the one they picked, and the hotel search then looks there.',
    inputSchema: {
      trip_id: z.string().max(40).describe('Trip id from create_trip or list_trips'),
      price: PRICE.nullable().optional().describe('Price level to look for; null clears it, and leaving it out keeps what was saved'),
      wants: WANTS.optional().describe('Everything that matters, replacing the saved list; [] clears it, and leaving it out keeps what was saved'),
      place: z.string().min(1).max(80).optional().describe('A stop\'s place, as the trip names it, for choices that apply there only'),
      same_as_trip: z.boolean().optional().describe('With place: drop that place\'s own choices'),
      areas: z.array(AREA).max(4).optional().describe('With place: areas to choose from, best fit first; they replace the ones saved before. [] when there is nothing to choose between there'),
      area: z.string().trim().min(1).max(60).nullable().optional().describe('With place: the area the traveller picked or named; null clears it'),
    },
    annotations: { title: 'Set what matters in a hotel', readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
  }, mine(async ({ trip_id, price, wants, place, same_as_trip, areas, area }) => {
    let t = store.getTrip(owner, trip_id);
    if (!t) return noTrip(trip_id);
    if (!place && (areas || area !== undefined)) return fail('Areas belong to one stop: give place with them.');
    if (place) {
      const [at] = stopsNamed(t.stops, place);
      if (!at) return fail(noStopAt(t, place));
      let said = '';
      if (areas || area !== undefined) {
        const { [at.place]: _was, ...rest } = t.stayAreas || {}, had = ownOf(t.stayAreas, at.place);
        const list = areas || had?.list || [];
        const known = (n) => list.find((a) => a.name.toLowerCase() === String(n || '').toLowerCase())?.name;
        const pick = area ? known(area) || area : area === null ? null : known(had?.pick) || null;
        const stayAreas = list.length || pick || areas ? { ...rest, [at.place]: { list, pick, at: areas ? new Date().toISOString() : had?.at || new Date().toISOString() } } : rest;
        const { stayAreas: _, ...bare } = t;
        t = { ...bare, ...(Object.keys(stayAreas).length && { stayAreas }) };
        said = pick ? `Hotels in ${at.place} will be looked for in ${pick}. ${t.undated ? 'They can be found once the trip has dates.' : 'Find hotels there for the dates and save the best with save_stay_options, each with its photo and position.'}`
          : list.length ? `Saved ${list.length} area${list.length === 1 ? '' : 's'} for ${at.place}: ${list.map((a) => a.name).join(', ')}. The planner shows them with photos on the map; ask which one they like.` : areas ? `Noted: there is no choice of area in ${at.place}.` : `No area is set for ${at.place} any more.`;
        if (price === undefined && wants === undefined && !same_as_trip) return viewResult(store.putTrip(owner, t), said);
      }
      const { [at.place]: old, ...others } = t.placePrefs || {};
      const was = old || t.hotelPrefs || {};
      const own = same_as_trip ? null : cleanPrefs({ price: price === undefined ? was.price : price, wants: wants === undefined ? was.wants : wants }) || { price: null, wants: [] };
      const placePrefs = own ? { ...others, [at.place]: own } : others;
      const { placePrefs: _, ...rest } = t;
      const saved = store.putTrip(owner, Object.keys(placePrefs).length ? { ...rest, placePrefs } : rest);
      return viewResult(saved, own ? `Hotels in ${at.place} will look for ${prefsAsk(own) || 'nothing in particular'}; the other stops keep the trip's choices.${said && ` ${said}`}` : `${at.place} follows the trip's hotel choices again.${said && ` ${said}`}`);
    }
    const was = t.hotelPrefs || {};
    const prefs = cleanPrefs({ price: price === undefined ? was.price : price, wants: wants === undefined ? was.wants : wants });
    const { hotelPrefs: _, ...rest } = t;
    const saved = store.putTrip(owner, prefs ? { ...rest, hotelPrefs: prefs } : rest);
    return viewResult(saved, prefs ? `Hotels for "${t.name}" will look for ${prefsAsk(prefs)}. The Booking.com searches are filtered to match.` : `Cleared the hotel preferences for "${t.name}".`);
  }));

  // A hotel price is the total for the whole stay: said back with its nights and what one night comes to, so a price
  // looked up for fewer nights stands out
  const priceSaid = (price, currency, t, s) => {
    const cur = currency.toUpperCase();
    if (!(price > 0) || s.nights < 2) return `${cur} ${price}${s.nights === 1 ? ' for the 1 night' : ''}`;
    return `${cur} ${price} for all ${s.nights} nights${t.rooms > 1 ? ` and ${t.rooms} rooms` : ''}, ${cur} ${Math.round(price / s.nights)} a night`;
  };

  // Free cancellation ends before the stay does: a later day is a slip, such as the wrong year
  const lateCancel = (t, s, day, name) => (day && !t.undated && day > s.checkin ? `Free cancellation of ${name} can't end on ${day}, after the check-in on ${s.checkin}. Check the day with the rate or the booking.` : null);

  server.registerTool('choose_stay', {
    title: 'Choose a hotel for a stop',
    description: 'Saves the hotel or other place to stay the traveller picked for one stop of a trip, identified by stay_key from the trip\'s stays, with its name, price and booking link, such as a place the traveller found through the stop\'s Booking.com search from hotel_link. Booking itself happens on Booking.com or the hotel\'s own site; set booked when the traveller says it is booked.',
    inputSchema: {
      trip_id: z.string().max(40).describe('Trip id from create_trip or list_trips'),
      stay_key: z.string().max(160).describe('Key of one of the trip\'s stays, from the trip\'s stays, such as "stay|Porto|2027-05-10|2027-05-13"'),
      name: z.string().min(1).max(120).describe('Name of the hotel or other place to stay'),
      price: z.number().nonnegative().max(1e9).optional().describe('Total for all nights and rooms'),
      currency: CURRENCY.optional().describe('The 3-letter currency code the price is in, such as EUR or USD; required when price is given'),
      link: webLink().optional().describe('Web address of the place\'s page where it can be booked'),
      source: z.string().max(40).optional().describe('Where the offer was found, e.g. Booking.com'),
      booked: z.boolean().optional().describe('True once the traveller says it is booked; left out, it is saved as not booked'),
      meals: MEAL.optional().describe(`The meals the rate includes: ${Object.entries(MEALS).map(([k, v]) => `${k}: ${v}`).join(', ')}`),
      note: z.string().max(160).optional().describe('e.g. a booking reference, what the stay includes'),
      free_cancel_until: DATE.nullable().optional().describe('Last day it can be cancelled free of charge, as the rate or the booking says; null takes it off, left out the day saved for this hotel stays'),
      photo: PHOTO.optional().describe('Address of its main photo, exactly as Booking.com\'s hotel search returned it (photo_url); a hotel picked from the saved options keeps theirs'),
      lat: z.number().min(-90).max(90).optional().describe('Its latitude, as the hotel search returned it; the planner then shows it on the map'),
      lon: z.number().min(-180).max(180).optional().describe('Its longitude, as the hotel search returned it'),
    },
    annotations: { title: 'Choose a hotel for a stop', readOnlyHint: false, destructiveHint: true, openWorldHint: false },
  }, mine(async ({ trip_id, stay_key, name, price, currency, link, source, booked, meals, note, free_cancel_until, photo, lat, lon }) => {
    const t = store.getTrip(owner, trip_id);
    if (!t) return noTrip(trip_id);
    const list = stays(t, env);
    const s = list.find((x) => x.key === stay_key);
    if (!s) return fail(`Trip ${trip_id} has no stay ${stay_key}. Its stays are: ${list.map((x) => x.key).join(', ') || 'none'}.`);
    if (price != null && !currency) return fail('Give the currency with the price.');
    const late = lateCancel(t, s, free_cancel_until, name);
    if (late) return fail(late);
    // The hotel saved for the old dates, kept for the new ones: its page opens on the new dates, not the old
    const st = s.stale, redated = !!(st?.link && link && [st.link, tagHotelLink(st.link, env), st.plink].includes(link)) && redateLink(st.link, st, s);
    if (redated) link = redated;
    // The planner sends back the link it was shown; a partner link made earlier stays with the page it was made from
    const before = t.stays?.[stay_key];
    const again = !!before?.plink && link === before.plink && !!programmeOf(before.link, 'hotel', env);
    if (before?.plink && link === before.plink && !again) link = before.link;   // the programme went off since: back to the page itself
    const raw = again ? before.link : keepRaw([before?.link, ...(t.stayOptions?.[stay_key] || []).map((o) => o.link)], link, env);
    // What the card it was picked from showed, and what was saved with it before: its photo, position and part of town
    const card = [...(t.stayOptions?.[stay_key] || []), ...(before ? [before] : [])].find((o) => o.name === name);
    const own = { photo, ...(lat != null && lon != null && { lat, lon }) };
    const seen = Object.fromEntries(['photo', 'lat', 'lon', 'area'].map((k) => [k, own[k] ?? card?.[k]]).filter(([, x]) => x != null));
    // The day free cancellation ends belongs to these dates: kept for the same hotel, never taken from the old ones
    // A card's day goes with its rate: the same hotel at another price can have other terms
    const rates = (t.stayOptions?.[stay_key] || []).filter((o) => o.name === name), rate = price == null ? (rates.length === 1 ? rates[0] : null) : rates.find((o) => o.price === price);
    const until = (t.undated ? null : free_cancel_until !== undefined ? free_cancel_until : (before?.name === name ? before : rate)?.free_cancel_until) || null;
    const [made] = again ? [{ url: before.plink, partner: before.partner }] : await savedPartnerLinks([raw], 'hotel', env);
    // Read the trip again after the wait: what another call saved while the link was made (a flight marked booked,
    // a night added, another stop's hotel) must not be written over with the older copy
    const now = store.getTrip(owner, trip_id);
    if (!now) return noTrip(trip_id);
    const nowList = stays(now, env);
    if (!nowList.some((x) => x.key === stay_key)) return fail(`Trip ${trip_id} no longer has the stay ${stay_key}: its dates changed while this was saved. Its stays are: ${nowList.map((x) => x.key).join(', ') || 'none'}.`);
    // A stay saved for the same place on other dates gives way to this one. Not the one that waits, on its old
    // dates, for another visit to the same place: that is the other visit's hotel, booked or not.
    const others = new Set(nowList.filter((x) => x.key !== stay_key && x.stale).map((x) => stayKey({ place: x.place, arrive: x.stale.checkin, depart: x.stale.checkout })));
    const kept = Object.fromEntries(Object.entries(now.stays || {}).filter(([k]) => k === stay_key || stayPlace(k) !== s.place || others.has(k) || nowList.some((x) => x.key === k)));
    // How many its price is for: those who travelled when it was looked up, before the wait, or, for one kept for new dates or
    // picked from its card, those it was found for
    const total = { price: price ?? null, currency: currency ? currency.toUpperCase() : null }, pick = { ...total, booked: !!booked, note, free_cancel_until: until };
    const heads = before?.name === name ? headsFor(t, pick, before) : headsFor(t, pick, st?.name === name ? st : card, true);
    kept[stay_key] = { name, ...total, ...heads, link: raw, ...(made.partner && made.url !== raw ? { plink: made.url, partner: made.partner } : made.partner === true ? { partner: true } : {}), source: source || null, booked: !!booked, meals: meals || null, note: note || null, ...(until && { free_cancel_until: until }), ...seen, at: new Date().toISOString() };
    const cost = price != null ? ` (${priceSaid(price, currency, t, s)})` : '';
    // The very total saved for a stay of another length, carried over after the nights changed
    const was = st ? nightsOf(st.checkin, st.checkout) : null;
    const carried = price > 0 && st?.name === name && st.price === price && st.currency === currency.toUpperCase() && was !== s.nights
      ? ` That is the price saved for ${was} night${was === 1 ? '' : 's'}, and this stay has ${s.nights} now: look up the total for ${s.nights === 1 ? 'that night' : `all ${s.nights}`} and save it again.` : '';
    return viewResult(store.putTrip(owner, { ...now, stays: kept }), `Saved for ${s.place}, ${s.checkin} to ${s.checkout}: ${name}${cost}${meals ? `, ${MEALS[meals].toLowerCase()}` : ''}${booked ? ', booked' : ''}.${until ? ` It has ${cancelUntil({ free_cancel_until: until })}${booked ? ', also in the trip\'s calendar' : ''}.` : t.undated && free_cancel_until ? ' The last day of free cancellation is not kept: the trip has no dates yet.' : ''}${carried}${booked && price == null && !isOwn(source) ? ` No price is saved with it, so it is missing from the cost: ask what they paid. A place of their own (friends, their flat) has none: save it with source "${OWN_PLACE}".` : ''}${price > 0 && heads.heads && heads.heads !== headsOf(now) ? ` That is still the price for ${heads.heads}: where the hotel confirmed it for ${headsOf(now)}, save it once more just as it is.` : ''}${redated && redated !== st.link ? ' Its link now opens on these dates.' : ''}`);
  }));

  server.registerTool('save_stay_options', {
    title: 'Save hotel options for a stop',
    description: 'Saves one to five hotels or other places to stay for one stop of a trip, identified by stay_key from the trip\'s stays, so the traveller can compare them in the planner as cards and pick one there: each with its name, a Booking.com link to that place, and what is known of its stars, review score, price for the stay and meals. Use it once hotels for the stop\'s dates have been found, listed best fit first. New options replace the ones saved before for that stop. It does not choose one; the traveller does, or choose_stay saves the one they name.'+commission,
    inputSchema: {
      trip_id: z.string().max(40).describe('Trip id from create_trip or list_trips'),
      stay_key: z.string().max(160).describe('Key of one of the trip\'s stays, from the trip\'s stays, such as "stay|Porto|2027-05-10|2027-05-13"'),
      options: z.array(z.object({
        name: z.string().min(1).max(120).describe('Name of the hotel or other place to stay'),
        link: webLink().refine((l) => { try { return /(^|\.)booking\.com$/i.test(new URL(l).hostname); } catch { return false; } }, 'A page on booking.com').optional().describe('The place\'s own page on Booking.com; other sites are not accepted'),
        stars: z.number().int().min(1).max(5).optional().describe('Star rating, 1 to 5'),
        score: z.number().min(0).max(10).optional().describe('Review score out of 10'),
        reviews: z.number().int().min(0).max(1e6).optional().describe('Number of guest reviews behind the score'),
        price: z.number().nonnegative().max(1e9).optional().describe('Total for all nights and rooms'),
        currency: CURRENCY.optional().describe('The 3-letter currency code the price is in, such as EUR or USD; required when price is given'),
        meals: MEAL.optional().describe(`The meals the rate includes: ${Object.entries(MEALS).map(([k, v]) => `${k}: ${v}`).join(', ')}`),
        note: z.string().max(160).optional().describe('Why it fits: area, pool, free cancellation'),
        free_cancel_until: DATE.optional().describe('Last day it can be cancelled free of charge, when the rate found says so; never guessed'),
        area: z.string().max(60).optional().describe('Part of town it is in, such as "Le Marais"'),
        photo: PHOTO.optional().describe('Address of its main photo, exactly as Booking.com\'s hotel search returned it (photo_url); never one made up'),
        lat: z.number().min(-90).max(90).optional().describe('Its latitude, as the hotel search returned it; the planner then shows it on the map'),
        lon: z.number().min(-180).max(180).optional().describe('Its longitude, as the hotel search returned it'),
      })).min(1).max(5).describe('One to five places to stay, best fit first; they replace the options saved before for this stop'),
    },
    annotations: { title: 'Save hotel options for a stop', readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
  }, mine(async ({ trip_id, stay_key, options }) => {
    const t = store.getTrip(owner, trip_id);
    if (!t) return noTrip(trip_id);
    const list = stays(t, env);
    const s = list.find((x) => x.key === stay_key);
    if (!s) return fail(`Trip ${trip_id} has no stay ${stay_key}. Its stays are: ${list.map((x) => x.key).join(', ') || 'none'}.`);
    if (options.some((o) => o.price != null && !o.currency)) return fail('Give the currency with each price.');
    const late = options.map((o) => lateCancel(t, s, o.free_cancel_until, o.name)).find(Boolean);
    if (late) return fail(late);
    const at = new Date().toISOString();
    const clean = options.map(({ currency, ...o }) => ({ ...o, ...(currency && { currency: currency.toUpperCase() }), ...((o.lat == null || o.lon == null) && { lat: undefined, lon: undefined }), ...(t.undated && { free_cancel_until: undefined }), heads: headsOf(t), saved: at }));
    // Options of stops whose dates moved are dropped
    const kept = Object.fromEntries(Object.entries(t.stayOptions || {}).filter(([k]) => list.some((x) => x.key === k)));
    kept[stay_key] = clean;
    const priced = clean.filter((o) => o.price > 0);
    const prices = priced.length ? ` Prices as saved: ${priced.map((o) => `${o.name} ${priceSaid(o.price, o.currency, t, s)}`).join('; ')}.${s.nights > 1 ? ` One that covers fewer than ${s.nights} nights needs its total for the whole stay: save them again with it.` : ''}` : '';
    return viewResult(store.putTrip(owner, { ...t, stayOptions: kept }), `Saved ${clean.length} hotel option${clean.length === 1 ? '' : 's'} for ${s.place}, ${s.checkin} to ${s.checkout}; the planner shows them as cards to pick from.${prices}`);
  }));

  server.registerTool('clear_stay', {
    title: 'Remove a chosen hotel',
    description: 'Removes the hotel saved for one stop of a trip, so the stop shows as not chosen again. It does not cancel any booking.',
    inputSchema: { trip_id: z.string().max(40).describe('Trip id from create_trip or list_trips'), stay_key: z.string().max(160).describe('Key of the stay to remove, from the trip\'s stays, such as "stay|Porto|2027-05-10|2027-05-13"') },
    annotations: { title: 'Remove a chosen hotel', readOnlyHint: false, destructiveHint: true, openWorldHint: false },
  }, mine(async ({ trip_id, stay_key }) => {
    const t = store.getTrip(owner, trip_id);
    if (!t) return noTrip(trip_id);
    const have = t.stays || {};
    if (!have[stay_key]) return fail(`No hotel is saved for ${stay_key}.`);
    const { [stay_key]: _, ...rest } = have;
    return viewResult(store.putTrip(owner, { ...t, stays: rest }), `Removed the hotel saved for ${stayPlace(stay_key)}.`);
  }));
}
