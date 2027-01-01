// The MCP server: Got a Plan's tools and the planner screen. Claude, on each traveller's own plan, does the thinking;
// this server keeps each person's trips and new-trip draft, ranks countries for the dates they are free, finds
// airports, searches airline fares, keeps the flight deals found and stores the local picks Claude found.
import { readFileSync, statSync } from 'node:fs';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { registerAppTool, registerAppResource, RESOURCE_MIME_TYPE } from '@modelcontextprotocol/ext-apps/server';
import { z } from 'zod';
import { airport, findAirports, airportsNear, airportsInReach, reachOf, countryAirports, cityAirports, resolvePlace, km, curatedPhoto, countryOf, curatedPlaces, onMap, countryName } from './geo.mjs';
import { plainLetters } from './letters.mjs';
import * as store from './store.mjs';
import { schedule, stopsNamed, nameOnTrip, noStopAt, legs, legRoute, legDay, hopRoute, endDate, movedKeys, leftOver, ownDrive, withoutLeg, settle, carryHops, TIGHT_KM, HOME_NEAR_KM, thereOf, setTravel, fitNights } from './trips.mjs';
import { hopMode, sameIsland, onBigIsland, islandAndMainland } from './hop.mjs';
import { isleOf } from './isles.mjs';
import { driveMinutes, travelOf } from './roads.mjs';
import { countryAt } from './landway.mjs';
import { landOf, landCode, nationOf } from './land.mjs';
import { flightTimes, clock24 } from '../ui/flightline.js';   // pure, no screen and no imports: when a saved flight leaves and lands
import {
  REGIONS, DESTS, INTERESTS, INTEREST_NAME, MONTHS, findDest, destById, rankDests, fitLabel, windowMonths, addDays, diffDays, monthOf,
  SHORT_TRIP_NIGHTS, COUNTRY_COUNT, cash, dealPP, dealPPeur, dealTotal, withBag, perPerson, cheaperNearby, cheaperFrom, returnOpen, dealHeads, dealRatio, dealLabel, dealsFor, dealFits, mostlyInMonth, budgetFit, budgetEur, draftCurrency, nightsWanted, bestMonthsText, MON, fareNotes, tripCurrency } from './discover.mjs';
import { climateFor, climateText } from './climate.mjs';
import { SITE_IDS, CONNECTOR_IDS, DEFAULT_SITES, siteById, siteOf, searchLink } from './sites.mjs';
import { tripMap, regionMap, pickMap } from './map.mjs';
import { routePlaces, tripCountries } from './places.mjs';
import { richness } from '../ui/musts.js';   // pure: no screen and no imports of its own
import { stopPlan, flightClash, thingsOn, isThing, isClosed, closedText, ticketsOf, CALM, SLOTS, WEEKDAYS } from '../ui/days.js';   // pure too: the planner's own day plan for a stay
import { tripKind } from './kind.mjs';
import { todoList, ownStay } from '../ui/todo.js';  // pure too: what is still to settle, most urgent first; a place of their own
import { cancelDay, cancelUntil } from '../ui/cancel.js';  // pure too: the last day a hotel can be cancelled for nothing
import { headsOf, headsOfFare, headsFor, otherHeads } from '../ui/heads.js';   // pure too: how many a saved price is for
import { ownFlights, sameFlight } from './ownfare.mjs';
import { chosenWord, legNoun, accessWord } from '../ui/rides.js';   // and what a ride is called
import { photosFor } from './photos.mjs';
import { flightProvider, ownSearchOn } from './providers/index.mjs';
import { savedPartnerLinks } from './savedlinks.mjs';
import * as tp from './providers/travelpayouts.mjs';
import * as acts from './providers/activities.mjs';
import { airlineName, withAirlineName, namedFare } from './airlines.mjs';
import * as cal from './calendar.mjs';
import * as hotels from './hotels.mjs';
import * as transport from './transport.mjs';
import * as costs from './budget.mjs';
import { applyFilters, sortFares, dedupe, facets } from './flightfilter.mjs';
import { makeCache } from './cache.mjs';
import { createHash } from 'node:crypto';
import { webLink } from './links.mjs';
import { DATE, CURRENCY, text, fail } from './fields.mjs';
import { saveLink, SAVE_TTL } from './oauth.mjs';
import { publicUrl } from './auth.mjs';
import { registerEsimTool, esimOn, homeCountry } from './esim.mjs';
import { needsEsim } from './partners.mjs';
import { count, countOnce } from './stats.mjs';
import { seasonNote } from './season.mjs';
import { stillBooked, calledOffNote } from './stillbooked.mjs';

// Fare look-ups answered in the last minutes, for everyone on this server: asking again is free
const liveCache = makeCache(2000), recentCache = makeCache(4000);
const LIVE_TTL = 20 * 60_000, RECENT_TTL = 3 * 3600_000;   // live fares move; Aviasales's recent prices are days old anyway
const keyOf = (secret) => createHash('sha256').update(String(secret || '')).digest('hex').slice(0, 12);   // which account, never the key

export const VERSION = '0.8.2';
export const PLANNER_URI = 'ui://pinroute/planner';
// Photo lookups of everyone together are counted under this name, which is nobody's
const PHOTOS_ALL = 'all:photos';

const IATA = z.string().regex(/^[A-Za-z]{3}$/, 'a 3-letter airport or city code');

// The draft's free days, as the traveller said them, or as Got a Plan's placeholder until they say when
const freeText = (dr) => (dr.datesSet === false ? `no dates from the traveller yet (Got a Plan's placeholder window ${dr.from} to ${dr.until}; ask them when they can travel before relying on it)` : `free ${dr.from} to ${dr.until}${dr.until < earliest() ? ' (these days have passed; ask them when they can travel now)' : ''}`);
// The earliest date anyone on Earth can still be on: today in UTC minus one day
const earliest = () => new Date(Date.now() - 864e5).toISOString().slice(0, 10);
// A trip saved with dates that are already over, most often a day and month heard without its year ("from 14 November")
// and filled in with the wrong one: the reply says so and names the same day the next time it comes round. A trip
// that is under way is left alone.
export function pastNote(trip, today = new Date().toISOString().slice(0, 10)) {
  if (trip.undated || !trip.start) return '';
  const end = endDate(trip);
  if (end >= addDays(today, -1)) return '';
  const [y, md] = [Number(trip.start.slice(0, 4)), trip.start.slice(4)];
  // 29 February only comes round in a leap year: the 28th stands in for it
  const on = (year) => { const d = `${year}${md}`; return new Date(`${d}T00:00:00Z`).toISOString().slice(0, 10) === d ? d : `${year}-02-28`; };
  let year = Math.max(y + 1, Number(today.slice(0, 4)));
  if (on(year) < today) year += 1;
  return ` These dates have already passed (the trip would end on ${end}). Ask in one line whether the traveller means ${on(year)}, and set it with update_trip (start "${on(year)}") once they say yes.`;
}

// Children's ages → the seats and the lap infants (under 2) a flight search asks for
const kidsOf = (ages = []) => { const infants = ages.filter((a) => a < 2).length; return { children: ages.length - infants, infants }; };
// The built planner (2.4 MB), read once and again only when the file has changed
let plannerFile = null;
function plannerHtml() {
  try {
    const file = new URL('../dist/planner.html', import.meta.url), at = statSync(file).mtimeMs;
    if (plannerFile?.at !== at) plannerFile = { at, html: readFileSync(file, 'utf8') };
    return plannerFile.html;
  } catch { return '<!doctype html><meta charset="utf-8"><p style="font:14px system-ui">The planner is not built yet: run <code>npm run build</code> on the server.</p>'; }
}

// "2 adults and 2 children (6, 9)": who is travelling, for Claude
export const whoText = (adults, children = []) => `${adults} adult${adults === 1 ? '' : 's'}${children.length ? ` and ${children.length} child${children.length === 1 ? '' : 'ren'} (${children.join(', ')})` : ''}`;
const AGES = z.array(z.number().int().min(0).max(17)).max(8);
// How fast the traveller likes to travel, kept once they say it: "packed" quiets the busy-stretch note, "relaxed" makes
// it speak up sooner, and the route options the planner asks for follow it
const PACE = z.enum(['relaxed', 'packed']);
const PACE_TEXT = 'How fast the traveller likes to travel, set only when they said so: "relaxed" (fewer moves, two nights or more at most stops) or "packed" (one-night stops are fine)';
// A home airport no airport has (a city's code, such as LON) would leave the trip without flights, and nothing would say so
const noAirport = (code) => `No airport with the code ${code.toUpperCase()}. Use an airport's own code, such as LHR for London, not a city's.`;
// How the traveller gets there and around (trip.there, trip.around in trips.mjs), set only when they said so
const THERE = z.enum(['fly', 'car', 'train']);
const THERE_TEXT = 'How the traveller gets there and back, set only when they said so: "fly", "car" (own or rental, drives with nothing to book) or "train" (train or bus). The first and last legs follow it';
const AROUND = z.enum(['car', 'public']);
const AROUND_TEXT = 'How the traveller gets around between the places they stay, set only when they said so: "car" (own or rental: every leg a car can make is a drive) or "public" (trains, buses and ferries, a flight between far places)';
const WISHES_TEXT = 'What the traveller has in mind for this trip, in their own words: the occasion (New Year\'s Eve, a honeymoon, a birthday), must-dos, anything special';
const paceWords = (p) => (p === 'packed' ? 'a packed pace' : p === 'relaxed' ? 'a relaxed pace' : '');
// A trip started from a place before the traveller gave dates: its days are numbered, and what needs a date waits
export const undatedText = (nights) => `no dates yet (Day 1 to Day ${nights + 1}, ${nights} night${nights === 1 ? '' : 's'}; update_trip with start sets the first day once the traveller knows it)`;
const NO_DATES = (what) => `This trip has no dates yet, and ${what} needs them: ask the traveller when they travel and set the first day with update_trip (start).`;
function summary(v) {
  const route = v.stops.map((s) => `${s.place} (${s.nights}n)`).join(' → ');
  return `${v.trip.name}: ${v.trip.undated ? `${undatedText(v.stops.reduce((n, x) => n + x.nights, 0))}` : `${v.trip.start} to ${v.trip.end}`}, ${v.trip.children?.length ? whoText(v.trip.adults, v.trip.children) : `${v.trip.adults} traveller${v.trip.adults === 1 ? '' : 's'}`}${v.trip.pace ? `, ${paceWords(v.trip.pace)}` : ''}. ${route}. Trip id ${v.trip.id}.${costs.budgetLine(v.budget)}${movedNote(v)}`;
}

// The cheapest return fare already saved (save_flight_deals) for a trip's flights out and home: the same airports on
// the trip's own dates, or else on days up to three either side with the same nights. Read only;
// nothing is searched.
export function savedFare(out, home, deals = [], today = new Date().toISOString().slice(0, 10)) {
  const lands = (x) => x.arrive || x.depart, nights = diffDays(out.date, home.date);
  const same = (deals || []).filter((x) => x.id && x.return && x.price > 0 && x.from === out.from && x.to === out.to && (x.back_from || x.to) === home.from && x.depart >= today);
  const exact = same.filter((x) => lands(x) === out.date && x.return === home.date);
  const near = same.filter((x) => diffDays(lands(x), x.return) === nights && Math.abs(diffDays(out.date, lands(x))) <= 3);
  const best = (exact.length ? exact : near).sort((a, b) => dealPPeur(a) - dealPPeur(b))[0];
  return best ? { ...best, exact: exact.length > 0 } : null;
}

// A flight price picked some days ago and not booked yet: fares change, so before the traveller books, the assistant
// offers to check it again. The planner shows the same age on the flight's ticket from the second day, with its own
// "Check the price again" (fareNote in ui/planner.js); the assistant hears of it from the third, when the trip is
// opened. A return fare counts once, on its flight out, and only while the trip keeps the fare's dates (else its
// flights are among the changes to sort). Read only: nothing is searched.
export const OLD_FARE_DAYS = 3;
export function oldFareNote(v, now = Date.now()) {
  if (v.trip.undated) return '';
  const today = new Date(now).toISOString().slice(0, 10), t = v.trip.ticket, list = [];
  for (const l of v.legs) {
    const c = l.chosen;
    if (l.mode !== 'flight' || !c || l.booked || c.own || c.part === 'return' || c.price == null || l.date < today) continue;
    const at = Date.parse(c.found || c.at || ''), n = Number.isFinite(at) ? Math.floor((now - at) / 864e5) : -1;
    if (n < OLD_FARE_DAYS) continue;
    const who = otherHeads(c, headsOf(v.trip)) ? `for ${plural(c.heads, 'traveller')}` : 'for everyone';
    if (c.part !== 'out') {
      list.push({ what: `the flight ${l.fromName} → ${l.toName} on ${l.date} (${c.summary}, ${cash(c.price, c.currency)} ${who}${c.source ? ` on ${c.source}` : ''}), saved ${n} days ago`,
        name: `the flight ${l.fromName} → ${l.toName}`, how: `search that flight again and save today's price with choose_flight (leg_key "${l.key}")` });
    } else if (t && (t.arrive || t.depart) === v.trip.start && t.return === v.trip.end) {
      list.push({ what: `the return flights ${t.from} → ${t.to} on ${t.depart} and home from ${t.back_from || t.to} on ${t.return} (${cash(t.price, t.currency)} ${who}${t.source ? ` on ${t.source}` : ''}), found ${n} days ago`,
        name: 'the return flights', how: 'search the same dates again, save today\'s fare with save_flight_deals and put the trip on it with set_trip_fare' });
    }
  }
  if (!list.length) return '';
  const how = list.length === 1 ? list[0].how : list.map((x) => `for ${x.name}, ${x.how}`).join('; ');
  return ` ${list.length === 1 ? 'Price' : 'Prices'} saved a while ago and not booked: ${list.map((x) => x.what).join('; ')}. Fares change: before the traveller books, offer once in the conversation to check ${list.length === 1 ? 'it' : 'them'} again; if they want that, ${how}.`;
}

// The other airports the traveller can leave from, while the flights there and back are open or not booked: a cheaper
// fare already saved from one of them, or that a fare search can cover them too. Read only, like the notes around it.
export function fromNote(v, today = new Date().toISOString().slice(0, 10)) {
  const also = v.trip.alsoFrom || [], c = v.cheaperFrom, out = v.legs.find((l) => l.kind === 'out');
  if (!also.length || !returnOpen(v.trip, v.legs) || out.date < today) return '';
  if (c) return ` ${c.basis ? 'Cheaper from another airport they can leave from' : 'A fare from another airport they can leave from, the only one saved for these flights'}: ${c.city} (${c.from}) for the trip's own dates, ${cash(c.pp, c.currency)} a person${c.source ? ` on ${siteById(c.source)?.name || c.source}` : ''}${c.saves ? `, ${cash(c.saves, c.currency)} less` : ''} (deal id ${c.id}). Mention it once; set_trip_fare puts the trip on it.`;
  return out.chosen ? '' : ` They can also leave from ${andList(also.map((a) => `${a.city} (${a.code})`))}: search fares from there too, and save the ones found with save_flight_deals. (Only from ${out.from} after all: update_trip with home_airport ${out.from} drops the others.)`;
}

// A booked hotel whose free cancellation ends within a week, when the trip is opened: the last chance to change their mind for
// nothing. One left on old dates counts too, since that booking still stands
export function cancelNote(v, today = new Date().toISOString().slice(0, 10)) {
  const soon = v.trip.undated ? [] : (v.stays || []).flatMap((st) => [st.chosen, st.stale].filter((x) => x?.booked && !ownStay(x) && cancelDay(x, today)?.soon).map((x) => ({ x, ...cancelDay(x, today), place: st.place, old: x === st.stale })));
  if (!soon.length) return '';
  return ` Free cancellation ends soon: ${soon.sort((a, b) => a.left - b.left).map((c) => `${c.x.name} in ${c.place} on ${c.day} (${c.left ? (c.left === 1 ? 'tomorrow' : `in ${c.left} days`) : 'today'})${c.old ? `, booked for the old dates ${c.x.checkin} to ${c.x.checkout}` : ''}`).join('; ')}. Say so once, so they can still change or cancel it with the hotel for nothing; Got a Plan does not do that.`;
}

// What the traveller has not decided yet, worked out when asked: flights and rides not chosen, stays without a hotel,
// a route still to plan. One line for the assistant, so it can greet a returning traveller with the next step. With
// the flights out and home both open, the cheapest return already saved for them goes beside them.
export function stillOpen(v, today = new Date().toISOString().slice(0, 10), deals = []) {
  if (!v.trip.undated && v.trip.end < today) return '';
  const on = (d) => (v.trip.undated ? '' : ` on ${d}`), ahead = (d) => v.trip.undated || d >= today;
  const list = [];
  if (v.trip.ticket && !v.trip.routed && v.stops.filter((x) => x.nights > 0).length <= 1) list.push('the route');
  if (v.trip.undated) list.push('the dates');
  const open = (l) => l && ahead(l.date) && !l.booked && !l.chosen;
  // The same list as the planner's next step and bookings screen (ui/todo.js), in the same order, most urgent first
  const todo = todoList({ ...v, trip: { ...v.trip, undated: false } }, v.trip.undated ? '0000-01-01' : today);
  const out = v.legs.find((l) => l.kind === 'out'), home = v.legs.find((l) => l.kind === 'home');
  const fare = !v.trip.undated && open(out) && open(home) ? savedFare(out, home, deals, today) : null;
  if (fare) {
    // Its age in calendar days to today (the deal's own day, UTC), as "Still open" works with days; oldFareNote counts
    // whole days from the moment, like the planner's ticket, for a fare that is the trip's
    const site = siteById(fare.source)?.name || fare.source, age = fare.at ? diffDays(fare.at.slice(0, 10), today) : 0;
    const price = `${cash(dealPP(fare), fare.currency)} a person${site ? ` on ${site}` : ''}, deal id ${fare.id}${age >= OLD_FARE_DAYS ? `, found ${age} days ago, so check it again before relying on it` : ''}`;
    list.push(`flights ${out.fromName} → ${out.toName} on ${out.date} and home from ${home.fromName} on ${home.date} (${fare.exact
      ? `cheapest return saved for these dates: ${price}; set_trip_fare puts the trip on it`
      : `no fare saved for these dates; the cheapest nearby leaves ${fare.depart}${fare.arrive && fare.arrive !== fare.depart ? ` (lands ${fare.arrive})` : ''} and comes back ${fare.return}: ${price}; set_trip_fare moves the trip to its dates`})`);
  }
  const legSaid = (l) => l.clash ? `another way ${l.fromName} → ${l.toName}${on(l.date)} (the ride chosen arrives at ${l.clash.arrives}, the flight home leaves at ${l.clash.leaves})` : `${l.mode === 'flight' ? (l.chosen?.part === 'out' ? 'return flights' : 'flight') : l.mode === 'ferry' ? 'ferry' : l.mode === 'train' ? 'train' : 'transfer'} ${l.fromName} → ${l.toName}${on(l.date)}`;
  const said = (it) => (it.what === 'from' ? (v.trip.there === 'train' ? 'the town they start from (update_trip with stops: that town as the first and last stop with 0 nights puts the trains there and back on the route)' : 'where they fly from (update_trip home_airport puts the flights there and back on the route)') : it.what === 'leg' ? legSaid(it.leg) : it.what === 'hotel' ? `hotel in ${it.stay.place}` : `ticket for ${it.activity.name} in ${it.activity.place}`);
  // without dates no airport is asked for yet
  const rest = todo.filter((it) => it.what !== 'see' && !(v.trip.undated && it.what === 'from') && !it.picked && !(fare && it.leg && (it.leg === out || it.leg === home)));
  // On a long route each kind is named once, so the ferries and trains are not lost behind a row of hotels
  const long = list.length + rest.length > 6, grouped = new Set();
  for (const it of rest) {
    const same = long && it.what !== 'leg' ? rest.filter((x) => x.what === it.what) : [it];
    if (same.length < 3) { list.push(said(it)); continue; }
    if (grouped.has(it.what)) continue;
    grouped.add(it.what);
    const names = same.map((x) => (it.what === 'hotel' ? x.stay.place : x.activity.name));
    list.push(`${it.what === 'hotel' ? 'hotels in' : 'tickets for'} ${andList(names.length > 4 ? [...names.slice(0, 3), `${names.length - 3} more`] : names)}`);
  }
  const hotelsOpen = todo.filter((it) => it.what === 'hotel' && !it.picked).map((it) => it.stay);
  // Stops with nothing to see picked count in the planner's list too, also where the hotel is settled (seeFirst has the others)
  const unseen = [...new Set(todo.filter((it) => it.what === 'see').map((it) => it.stay.place))].filter((place) => !hotelsOpen.some((st) => st.place === place));
  const sights = andList(unseen.length > 4 ? [...unseen.slice(0, 3), `${unseen.length - 3} more stops`] : unseen);
  if (!list.length) {
    const picked = todo.filter((it) => it.picked).map(said);
    return ` Still open: ${sights ? `only what to see in ${sights}, where nothing is picked yet;` : 'nothing,'} every leg and stay has a choice${picked.length ? `; picked but not marked booked yet, worth one mention: ${picked.slice(0, 6).join(', ')}${picked.length > 6 ? ` and ${picked.length - 6} more` : ''}` : ''}.`;
  }
  // what there is to see, before the hotel; while the route is still open the must-sees on its map come first
  const see = list.includes('the route') ? '' : hotels.seeFirst(hotelsOpen, (p) => v.picks?.[p]);
  // nothing said about what they want from a hotel there: asked when hotels come up, never in place of the next step
  const unsaid = [...new Set(hotelsOpen.filter((st) => !st.prefs && !st.ownPrefs).map((st) => st.place))];
  const wants = unsaid.length ? ` Nothing is saved yet about what they want from a place to stay in ${unsaid.length > 4 ? `${unsaid.slice(0, 4).join(', ')} and the other stops` : andList(unsaid)}: when hotels come up, ask that first unless the chat already answers it or leaves it to you (set_hotel_prefs; with place and wants [] for "nothing in particular" there).` : '';
  return ` Still open: ${list.slice(0, 6).join(', ')}${list.length > 6 ? ` and ${list.length - 6} more` : ''}${list.length > 1 ? ' (most urgent first)' : ''}.${see}${sights && !list.includes('the route') ? ` Nothing to see is picked yet in ${sights}.` : ''}${hotels.areaLine(hotelsOpen.filter((st) => st.areas), { undated: v.trip.undated }).replaceAll('\n', ' ')}${wants}`;
}

// A leg into the last stop on the morning of the flight home, too far to be sure of: Claude should offer to move the
// last night there
export function tightNote(v) {
  const c = v.legs.find((x) => x.clash);
  if (c) {
    const prev = v.stops[c.after], { arrives, leaves, late, nextDay } = c.clash;
    return ` Watch out: the ${legNoun(c)} ${c.fromName} → ${c.toName} on ${transport.dayText(v.trip, c.date)} arrives at ${arrives}${nextDay ? ' the next day' : ''}, and the flight home leaves ${c.toName} at ${leaves}${nextDay ? ` on ${transport.dayText(v.trip, c.date)}` : ' the same day'}: ${late ? 'they would miss it' : 'too little time to change from one to the other'}. Tell the traveller first of all, and offer an earlier ride${prev?.nights > 1 ? ` or the last night in ${c.toName} (one night fewer in ${prev.place}, with update_trip)` : ''}.`;
  }
  const l = v.legs.find((x) => x.tight);
  if (!l) return '';
  const prev = v.stops[l.after];
  return ` Watch out: ${l.fromName} → ${l.toName}${l.km ? ` (about ${l.km} km)` : ''} is on ${transport.dayText(v.trip, l.date)}, the same day the flight home leaves from ${l.toName}. Offer to move the last night to ${l.toName} (one night fewer in ${prev?.place || l.fromName}) with update_trip, so the trip to the airport doesn't take the morning of the flight.`;
}

// The ride chosen into the place the flight home leaves from, by the clock: it arrives less than two hours before the
// flight leaves, or after it. Both times have to be known, from the ride's and the flight's own lines.
export const CLASH_MIN = 120;
export function clashOf(l, home) {
  if (!home || l.mode === 'flight' || l.date !== home.date || l.after !== home.after - 1 || !l.chosen) return null;
  const t = flightClock(l.chosen.summary), f = flightClock(home.chosen?.summary, home) || flightClock(home.note, home);
  if (t?.arr == null || !f || (f.from && f.from !== home.from)) return null;
  const nextDay = t.arr < t.dep, at = t.arr + (nextDay ? 1440 : 0);
  return f.dep - at < CLASH_MIN ? { arrives: clock(t.arr), leaves: clock(f.dep), late: at >= f.dep, ...(nextDay && { nextDay }) } : null;
}

// Legs on the ground that a flight makes in no more time, with the rides to and from the airports: the traveller hears of
// both ways, until they say which. Not where they drive themselves, nor on the way there and back when they said car or train:
// they said how they travel
export function flyNote(v) {
  const said = v.trip.there === 'car' || v.trip.there === 'train';
  const l = v.legs.filter((x) => x.canFly && !x.selfDrive && !x.booked && !x.chosen && !(said && x.way === 'there'));
  if (!l.length) return '';
  return ` Could also be flown: ${l.map((x) => `${x.fromName} → ${x.toName} (about ${x.km} km${x.minutes ? `, ${lasts(x.minutes)} by road` : ''}, on ${transport.dayText(v.trip, x.date)})`).join('; ')}. That takes no longer, the rides to and from both airports counted: mention it once and save the answer on that leg with save_transport_options, overland: false if the traveller would rather fly, true if they stay on the ground.`;
}

// Flights whose stop is far from the airport, reached only by train, or an island across the water: the ride is part of that day
export function accessNote(v, today = new Date().toISOString().slice(0, 10)) {
  const list = v.legs.flatMap((l) => (l.access || []).map((x) => (x.side === 'from'
    ? `${x.place} → ${x.city} airport (${x.code}) by ${accessWord(x)}${x.km ? `, about ${x.km} km` : ''}, before the flight${v.trip.undated ? '' : ` on ${l.date}`}`
    : `${x.city} airport (${x.code}) → ${x.place} by ${accessWord(x)}${x.km ? `, about ${x.km} km` : ''}, after the flight${v.trip.undated ? '' : ` on ${l.date}`}`)));
  const boat = v.legs.some((l) => !l.chosen && !l.booked && l.date >= today && l.access?.some((x) => x.by === 'ferry'));
  return list.length ? ` Not shown as legs of their own: ${list.join('; ')}.${boat && !v.trip.undated ? ' Look up the last and first ferry of the day before a flight there is chosen.' : ''}` : '';
}

// The same rides by the clock: a flight that lands late at night, or leaves early in the morning, from an airport a long
// road ride from its stop. The ride then runs in the night, so the assistant gets the times and one line to offer a
// night by the airport instead. Without clear times nothing is said: the flight's line (or its booking note) must give
// it as "16:05 MAD → 22:50 LIM", or a time after "dep" for the leaving clock alone. With a change on the way the landing at
// the leg's own airport counts (ui/flightline.js), and an airport code that isn't the leg's gives nothing. A stop whose
// hotel is booked for that night (also on old dates) is left alone: the traveller has settled it. A ride of more than
// 400 km is a journey of its own, not a ride from the airport. Clocks are local at each end, as tickets give them.
export const LATE_AT = 23 * 60 + 30, EARLY_AT = 6 * 60;   // at the stop after 23:30, or setting off before 6:00
const OUT_OF_AIRPORT = 45, AT_AIRPORT = 120;              // minutes from landing to the road; at the airport two hours before
const SMALL_HOURS = 4 * 60, EVENING = -3 * 60;            // landing before 4:00 is at night; setting off before 21:00 the day before is an evening ride
const RIDE_KM = 400;
const clock = (m) => { const d = (m % 1440 + 1440) % 1440; return `${String(Math.floor(d / 60)).padStart(2, '0')}:${String(d % 60).padStart(2, '0')}`; };
const about = (m) => Math.round(m / 5) * 5;
const lasts = (m) => (m < 60 ? `${m} min` : `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ''}`);
const DEP = /\b(?:dep(?:arts?|arture)?|leaves?)\.?:?\s*(?:at\s+)?([01]?\d|2[0-3]):([0-5]\d)/i;
export function flightClock(line, l) {
  const t = flightTimes(line, l), d = t ? null : DEP.exec(clock24(line));
  return t || (d ? { dep: +d[1] * 60 + +d[2], from: null, arr: null } : null);
}
// The day a flight lands: a night flight out is already on the trip's first day, else as the calendar works it out
const landingDay = (l, t) => l.lands || (l.kind === 'out' && l.leaves ? l.date : cal.landsOn(l.date, t.hops, l));
// To and from an island the boat decides, not the road: few run in the evening or before the morning's first flights.
const LAST_BOAT = 17 * 60, FIRST_BOAT = 11 * 60;
export function clockNote(v, today = new Date().toISOString().slice(0, 10)) {
  if (v.trip.undated) return '';
  const settled = (i) => (v.stays || []).some((st) => st.stop === i && (st.chosen?.booked || st.stale?.booked));
  const list = [], boats = [];
  for (const l of v.legs) {
    if (l.mode !== 'flight' || !l.access?.length) continue;
    const t = flightClock(l.chosen?.summary, l) || flightClock(l.note, l);
    if (!t) continue;
    for (const a of l.access) {
      if (a.by === 'ferry') {
        const day = a.side === 'to' && t.arr != null ? landingDay(l, t) : l.date;
        if (day < today) continue;
        if (a.side === 'to' && t.arr != null && (!t.to || t.to === l.to) && (t.arr >= LAST_BOAT || t.arr < SMALL_HOURS) && !settled(l.after + 1)) boats.push(`the flight into ${a.city} (${a.code}) lands at ${clock(t.arr)} on ${day}, and ${a.place} is across the water: look up that day's last ferry, and if it is gone by then offer ${l.kind === 'out' ? 'a first night' : 'that night'} in ${a.city}`);
        if (a.side === 'from' && (!t.from || t.from === l.from) && t.dep >= SMALL_HOURS && t.dep < FIRST_BOAT && !settled(l.after)) boats.push(`the flight ${l.kind === 'home' ? 'home' : `to ${l.toName}`} leaves ${a.city} (${a.code}) at ${clock(t.dep)} on ${day}, and ${a.place} is across the water: look up that day's first ferry, and if it comes too late to be at the airport two hours ahead offer the night before in ${a.city}`);
        continue;
      }
      if (a.by !== 'road' || a.km == null || a.km > RIDE_KM) continue;
      const ride = a.minutes ?? driveMinutes(a.km);
      if (a.side === 'to' && t.arr != null && (!t.to || t.to === l.to) && !settled(l.after + 1)) {
        const reach = t.arr + OUT_OF_AIRPORT + ride, day = landingDay(l, t);
        if (day < today || !(t.arr < SMALL_HOURS || reach >= LATE_AT)) continue;
        const night = l.kind === 'out' ? 'a first night' : 'that night';
        list.push(`the flight into ${a.city} (${a.code}) lands at ${clock(t.arr)} on ${day}, and ${a.place} is about ${a.km} km on by road (about ${lasts(ride)}), so ${a.place} is reached around ${clock(about(reach))}${reach >= 1440 && t.arr >= SMALL_HOURS ? ', after midnight' : ''}: offer ${night} in ${a.city}, by the airport (the night comes from ${a.place} or another stay), or a transfer booked ahead`);
      }
      // A flight in the small hours leaves the evening before: no early start, so nothing to say here
      if (a.side === 'from' && (!t.from || t.from === l.from) && t.dep >= SMALL_HOURS && l.date >= today && !settled(l.after)) {
        const start = t.dep - AT_AIRPORT - ride;
        if (start >= EARLY_AT || start < EVENING) continue;
        list.push(`the flight ${l.kind === 'home' ? 'home' : `to ${l.toName}`} leaves ${a.city} (${a.code}) at ${clock(t.dep)} on ${l.date}, and ${a.place} is about ${a.km} km away by road (about ${lasts(ride)}), so setting off around ${clock(about(start))}${start < 0 ? ' the evening before' : ''} to be at the airport two hours ahead: offer the night before the flight in ${a.city}, by the airport (one night less in ${a.place} or another stay)`);
      }
    }
  }
  const said = [list.length ? `Night ride: ${list.join('; ')}.` : '', boats.length ? `Ferry and flight: ${boats.join('; ')}.` : ''].filter(Boolean);
  return said.length ? ` ${said.join(' ')} Say it once in the conversation; update_trip with the stops makes the change.` : '';
}

// Tours and tickets the flights leave no room for: at a stop before the traveller can be in town after landing, or once it
// is time to set off for the airport (flightClash in ui/days.js, which the planner's day plan marks them with). A flight
// chosen, changed or moved to other times shows up here with the next answer, as does a tour saved for such a time.
export function tourNote(v, today = new Date().toISOString().slice(0, 10)) {
  const list = (v.outings || []).filter((a) => !a.moved && a.date >= today).map((a) => ({ a, c: flightClash(a, v) })).filter(({ c }) => c);
  if (!list.length) return '';
  const said = ({ a, c }) => `${a.name} in ${a.place} (${a.date}${a.time ? `, ${a.time}` : ''}${a.booked ? ', booked' : ''}): the ${c.lands ? `flight there lands at ${c.lands}` : `next flight leaves at ${c.leaves}`}${c.date !== a.date ? ` on ${c.date}` : ''}`;
  return ` Tours that don't fit the flights, counting 1 h 30 min from landing into town and 3 h before take-off: ${list.map(said).join('; ')}. Name ${list.length === 1 ? 'it' : 'them'} once in the conversation and offer another day or time (save_activity with the new one)${list.some(({ a }) => a.booked) ? '; a booked one has to be changed with its provider first, Got a Plan does not do that' : ''}.`;
}

// Three or more one-night stays in a row: every day of that stretch starts with packing up and moving on. Route options
// are asked for at a relaxed pace, but a route the traveller typed in can be this busy, so the assistant gets one line to
// raise it. A stop only passed through (0 nights) neither breaks nor adds to a stretch; a stretch with a booked hotel or
// ride (also one left on old dates), or one already travelled, is left alone. A traveller who keeps a packed pace hears
// nothing; for a relaxed one, two one-night stays in a row are already a stretch.
export const BUSY_RUN = 3;
const andList = (a) => (a.length > 1 ? `${a.slice(0, -1).join(', ')} and ${a[a.length - 1]}` : a[0] || '');
export function paceNote(v, today = new Date().toISOString().slice(0, 10)) {
  if (v.trip.pace === 'packed' || (!v.trip.undated && v.trip.end < today)) return '';
  const least = v.trip.pace === 'relaxed' ? 2 : BUSY_RUN;
  const runs = [];
  let run = [];
  for (const s of v.stops) {
    if (!s.nights) continue;
    if (s.nights === 1) { run.push(s); continue; }
    if (run.length >= least) runs.push(run);
    run = [];
  }
  if (run.length >= least) runs.push(run);
  const booked = (r) => (v.stays || []).some((st) => (st.chosen?.booked || st.stale?.booked) && st.stop >= r[0].index && st.stop <= r[r.length - 1].index)
    || v.legs.some((l) => (l.booked || l.stale?.booked) && l.after >= r[0].index && l.after < r[r.length - 1].index);
  const open = runs.filter((r) => !booked(r) && (v.trip.undated || r[r.length - 1].depart >= today));
  if (!open.length) return '';
  const day = (iso) => transport.dayText(v.trip, iso);
  const names = (r) => (r.length > 5 ? `The ${r.length} stops from ${r[0].place} to ${r[r.length - 1].place}` : andList(r.map((s) => s.place)));
  const text = open.map((r) => `${names(r)} have one night each, so ${r.length + 1} days in a row (${day(r[0].arrive)} to ${day(r[r.length - 1].depart)}) start with packing up and moving on`).join('; ');
  const calmer = 'offer a second night at one of them or leaving one out (set_nights, or update_trip with the stops; when the flights are fixed, the trip keeps its length, so the night comes from another stay or a place left out)';
  if (v.trip.pace === 'relaxed') return ` Busy stretch, though the traveller wants a relaxed pace: ${text}. Point it out once in the conversation and ${calmer}.`;
  return ` Busy stretch: ${text}. Say it once in the conversation. If they would like it calmer, ${calmer}; if they like moving on every day, update_trip with pace "packed" keeps that, and this note stops.`;
}

// "By car" or "by train" was said, and a leg of the way there or back is still a flight: why, in one line, so the
// assistant doesn't tell the traveller it is a drive
export function thereNote(t) {
  if (t.there !== 'car' && t.there !== 'train') return '';
  const by = t.there === 'car' ? 'by car' : 'by train or bus';
  if (t.ticket) return ` This trip is made from a return fare, so its flights stay. To go ${by} instead, make a new trip without a flight.`;
  const left = legs(t).filter((l) => l.mode === 'flight' && (l.way === 'there' || l.kind === 'out' || l.kind === 'home'));
  if (!left.length) return '';
  const names = (list) => list.map((l) => `${l.fromName} → ${l.toName}`).join(' and '), stay = (list) => `${names(list)} ${list.length > 1 ? 'stay flights' : 'stays a flight'}`;
  const kept = left.filter((l) => t.choices?.[l.key] || t.marks?.[l.key]?.booked), free = left.filter((l) => !kept.includes(l));
  const set = free.filter((l) => t.modes?.[hopRoute(l)] === 'fly'), far = free.filter((l) => !set.includes(l));
  const own = t.there === 'car', offer = free.some((l) => l.canGround || l.way === 'there');
  return [kept.length ? ` ${stay(kept)}, as one is saved for it: clear it with clear_flight if they go ${by}.` : '',
    set.length ? ` ${stay(set)}: set to fly before.` : '',
    far.length ? ` ${stay(far)}: too far ${by}, or across the sea.` : '',
    offer ? ` If they take a ferry${own ? ' with the car' : ''}, save_transport_options with overland true makes it one, or ${own ? 'a drive' : 'a train or bus'} where there is land all the way.` : ''].join('');
}

// How the traveller pictures the trip, said once when it starts: the parts the trip has no answer for yet. Only the
// assistant has the chat, so the note names what is unsaved and leaves out whatever the traveller already said there;
// what they did say is saved, and the rest is asked in one short message. A trip by car is not asked how it travels;
// a short trip is one place, so it is asked neither stay-or-roam nor the pace, and with flights not how it gets around;
// how full its days should be is saved when they say it ("not too much"), without a question.
// Food comes last in planning, and hotels are asked about place by place once they come up (hotel_link).
// Official travel advice can change by the day, so none is kept here: whenever a country joins the plan, the assistant is told
// to look up today's. `codes`: the countries (ISO), `home`: the one the traveller sets off from, which needs no advice
export function adviceNote(codes, home = null) {
  const names = [...new Set(codes)].filter((cc) => cc && cc !== home).map(countryName).filter(Boolean);
  if (!names.length) return '';
  return ` Travel advice: look up what the government of the traveller's own country (the one they set off from, if you know no better) says today about travelling to ${andList(names)}. If it advises against going to any part of the plan, tell them in one line, with the link, before you go on. If it doesn't, say nothing about it. If you can't look it up but know of a warning, tell them to check it themselves.`;
}
// The same for a trip: the countries of its stops, but for those it was in before
const tripAdvice = (t, was = null) => {
  const codes = (x) => (x?.stops || []).map(landCode), before = codes(was);
  // Without an airport at home, a first stop without a night is where they set off from
  return adviceNote(codes(t).filter((cc) => !before.includes(cc)), countryOf(t.home) || (t.stops[0]?.nights === 0 ? landCode(t.stops[0]) : null));
};
export function pictureNote(t) {
  const short = isShortTrip(t);
  const moving = t.stops.filter((x) => x.nights > 0).length > 1, roams = !short && t.style !== 'base', there = thereOf(t), flies = there === 'fly';
  const open = [];
  if (!there) open.push(['how they get there (fly, own or rental car, or train or bus)', 'update_trip getting_there']);
  if (!t.around && !t.selfDrive && (roams || moving)) open.push([`how they get around between places (own or rental car, or trains, buses and ferries${flies ? ', a flight between far places' : ''})`, 'update_trip getting_around: "car" makes the legs drives']);
  if (!t.style && !short && !moving) open.push(['whether they stay in one place with day trips or travel around', 'update_trip style']);
  if (!t.pace && roams) open.push(['the pace (relaxed: fewer moves, two nights or more at most stops, one or two things a day; or packed: one-night stops and full days are fine)', 'update_trip pace']);
  if (!t.interests?.length) open.push(['what they want to do there (culture, nature, beaches, hiking, food, nightlife, relaxing ...)', 'update_trip interests']);
  if (!t.hotelPrefs?.price && !t.budget) open.push(['their budget level for places to stay (budget, mid-range or luxury)', 'set_hotel_prefs price, for the whole trip']);
  if (!t.wishes) open.push(['anything special about it, such as an occasion (New Year\'s Eve, a birthday) or a must-do', 'update_trip wishes, in their words']);
  if (!open.length) return '';
  return ` How the traveller pictures this trip, not saved yet: ${open.map(([q]) => q).join('; ')}. Save what they already said, in the chat or their wishes (${open.map(([, f]) => f).join('; ')}). Ask about the rest in one short message with this answer, never again what they said, and fit the route and the days to the answers.${t.pace || roams ? '' : ' If they say how full the days should be ("not too much", "as much as we can"), save that too (update_trip pace: "relaxed" is one or two things a day, "packed" is full days).'} What they want to see comes next, before any hotel.`;
}

// Weather look-ups by person today: a limit against a flood, so in memory only and gone with the day or the next start
export const weatherAsked = { day: '', by: new Map() };
// How many days after it leaves a flight out lands, read from its line when that says so ("21:10 FRA → 13:40 SGN (+1)"). With
// a change on the way each flight can carry its own "(+1)", so the days are counted as the calendar does
export function landsLater(c, l) {
  const t = l && flightTimes(c?.summary, l);
  const said = [...String(c?.summary || '').matchAll(/\(\+\s*(\d)\)/g)].map((m) => Number(m[1])), plus = t?.hops.find((h) => h.plus)?.plus;   // "(+1)", or a bare "13:40+1"
  if (!said.length && !plus) return 0;
  return t?.hops.length > 1 ? diffDays(l.date, cal.landsOn(l.date, t.hops, l)) : said[0] ?? plus;
}
// The trip's first day moved to the day the chosen flight out lands: it is still that flight, not one "chosen before
// the dates moved". Its choice and its booked mark follow to the leg's new day, and the choice keeps the day it leaves.
export function carryNightFlight(t, next) {
  const was = legs(t).find((l) => l.kind === 'out'), now = legs(next).find((l) => l.kind === 'out');
  const c = was && t.choices?.[was.key];
  // Not for a flight the traveller added as booked or one from a return fare: their leg is already on the landing day
  if (!c || c.part || c.own || t.ticket || !now || was.key === now.key || legRoute(was.key) !== legRoute(now.key) || next.choices?.[now.key]) return next;
  const leaves = c.leaves || was.date, n = landsLater(c, was);
  // Forward to the day it lands, or back again to the day it leaves (the tap undone)
  const back = !!c.leaves && now.date === c.leaves;
  if (!n || (!back && addDays(leaves, n) !== now.date)) return next;
  const { leaves: _l, ...plain } = c;
  const { [was.key]: _c, ...choices } = next.choices || {}, { [was.key]: mark, ...marks } = next.marks || {};
  return { ...next, choices: { ...choices, [now.key]: back ? plain : { ...c, leaves } }, ...((mark || next.marks) && { marks: { ...marks, ...(mark && { [now.key]: mark }) } }) };
}
// What a trip shows as saved for its legs (m: choices or marks), each with the day it is for: on the leg's own day, or left on another
// by a change of dates
function onLegs(trip, m, list) {
  const left = leftOver(trip, list);
  return list.flatMap((l) => [l.key, left.get(l.key)].filter((k) => k && trip[m]?.[k]).map((k) => ({ l, k, x: trip[m][k], day: legDay(k) })));
}
// The same thing saved, before and after a change: its key can be another one then, but not what it says and when it was saved
const sameSaved = (a, b) => a.at === b.at && a.note === b.note && a.summary === b.summary;
// What a change of route or dates does to what the traveller booked. `moves`: booked flights that stay on the route
// but whose day would change (the airline has to change them first). `dropped`: booked flights, hotels and tours whose
// stop or hop is no longer on the route, so that nothing on the trip shows them: a ride that another leg's stops took the key of
// waits for its own two places (settle in trips.mjs), and is named here
export function bookedFallout(t, next) {
  const before = legs(t), after = legs(next), shown = onLegs(next, 'marks', after).filter(({ x }) => x.booked);
  const moves = [], dropped = [], unseen = [];
  for (const { l, k, x, day } of onLegs(t, 'marks', before)) {
    if (!x.booked || ownDrive(x)) continue;   // a drive of their own is nothing to cancel
    const flies = l.mode === 'flight' && k === l.key;
    if (flies && after.some((n) => n.key === k)) continue;
    const kin = flies && after.find((n) => legRoute(n.key) === legRoute(k)), stays = shown.some((y) => y.day === day && sameSaved(x, y.x));
    const what = `the ${l.mode === 'flight' ? 'flight' : 'ride'} ${l.fromName} → ${l.toName} on ${day}`;
    // A flight that would move is refused: the airline changes the booking first. New flights there and back move it all
    // the same (set_trip_fare): `unseen` when it was only marked booked, so nothing on the trip shows its old day. A ride left on
    // its old day is shown with it (the "dates moved" note), also one only marked booked
    if (kin) { moves.push(`${what}, which would move to ${kin.date}`); if (!stays) unseen.push(what); }
    else if (!stays) dropped.push(what);
  }
  // A booked hotel, also one already left on old dates, is dropped when no stop of the new route takes it, on its dates or left on old ones
  const nowStays = hotels.stays(next);
  for (const st of hotels.stays(t)) {
    const b = st.chosen ? { ...st.chosen, checkin: st.checkin, checkout: st.checkout } : st.stale;
    if (!b?.booked || ownStay(b) || nowStays.some((x) => x.key === hotels.stayKey({ place: st.place, arrive: b.checkin, depart: b.checkout }) || (x.stale && x.stale.name === b.name && x.stale.checkin === b.checkin))) continue;
    dropped.push(`${b.name} in ${st.place} (${b.checkin} to ${b.checkout})`);
  }
  // A tour stays while its place is on the route at all, even as a stop with no nights
  const inRoute = new Set(schedule(next).map((r) => r.place));
  for (const a of costs.outings(t)) if (a.booked && !inRoute.has(a.place)) dropped.push(`${a.name} in ${a.place}${a.date ? ` (${a.date})` : ''}`);
  return { moves, dropped, unseen };
}
// What a new route leaves behind that was picked but not booked: a flight or ride for a hop no longer on the route, a
// hotel for a stay that is gone, a tour at a place the route no longer visits. Booked ones are bookedFallout's; one that
// the changes to sort still show (the same hop or stay on new dates) is not lost, nor a flight that moved with the trip
// to another day of the same hop (a night flight out carried to the day it lands). The reply names them, for the
// assistant to say what to pick again.
export function lostPicks(t, next) {
  const marks = t.marks || {}, was = legs(t), lost = [], shown = onLegs(next, 'choices', legs(next));
  for (const { l, k, x } of onLegs(t, 'choices', was)) {
    if (marks[k]?.booked || shown.some((y) => sameSaved(x, y.x))) continue;
    const word = l.mode === 'flight' ? 'flight' : x.ride ? chosenWord(l, x).toLowerCase() : legNoun(l);
    lost.push(`the ${word} ${l.fromName} → ${l.toName}`);
  }
  const keyOf = (st) => (st.chosen ? st.key : st.stale ? hotels.stayKey({ place: st.place, arrive: st.stale.checkin, depart: st.stale.checkout }) : null);
  const kept = new Set(hotels.stays(next).map(keyOf).filter(Boolean));
  for (const st of hotels.stays(t)) {
    const pick = st.chosen || st.stale;
    if (pick && (!pick.booked || ownStay(pick)) && !kept.has(keyOf(st))) lost.push(`${pick.name} in ${st.place}`);
  }
  const places = new Set(schedule(next).map((r) => r.place));
  for (const a of costs.outings(t)) if (!a.booked && !places.has(a.place)) lost.push(`${a.name} in ${a.place}`);
  return lost;
}
const lostNote = (lost) => (lost.length ? ` Picked for the old route, not booked, and no longer on it: ${lost.join('; ')}. Tell the traveller in one line, so they know what to pick again.` : '');
const droppedNote = (d) => (d.dropped.length ? ` These were booked and are no longer on the route, so they are not shown or counted: ${d.dropped.join('; ')}. Tell the traveller to cancel or change them with the provider; Got a Plan does not do that.` : '');
const movesRefusal = (name, d) => `That would move ${d.moves.join(' and ')}, booked by the traveller. The airline has to change the booking first. Then mark the leg not booked (mark_leg) or save the new flight, and ${name} again.`;

// What a change of dates left behind: flights and hotels saved for the old dates, so Claude can say what to pick again.
// One the traveller had marked booked needs changing with the airline or hotel too, so it says so.
// A hotel's price is the total for its nights, so with more or fewer of them it no longer fits
const otherLength = (s) => {
  const n = hotels.nightsOf(s.stale.checkin, s.stale.checkout);
  return s.stale.price > 0 && n !== s.nights ? `; its ${s.stale.currency} ${s.stale.price} was for ${plural(n, 'night')}, the stay has ${s.nights} now` : '';
};
export function movedNote(v) {
  const was = (dates, booked) => `saved for ${dates}${booked ? ', marked booked' : ''}`;
  const items = [
    ...v.legs.filter((l) => l.stale).map((l) => ({ booked: l.stale.booked, ride: !!l.mode && l.mode !== 'flight',
      text: !l.mode || l.mode === 'flight' ? `the flight ${l.fromName} → ${l.toName} (${was(l.stale.date, l.stale.booked)})`
        : l.stale.alone ? `the ${legNoun(l)} ${l.fromName} → ${l.toName} (${was(l.stale.date, true)}${[l.stale.note, l.stale.price != null && `${l.stale.currency} ${l.stale.price}`].filter(Boolean).map((x) => `, ${x}`).join('')}; once the company has changed it, mark_leg with booked true puts it on ${l.date})`
        : `the ${l.stale.ride ? chosenWord(l, l.stale).toLowerCase() : legNoun(l)} ${l.fromName} → ${l.toName} (${was(l.stale.date, l.stale.booked)}; choose_transport with same_ride keeps it on ${l.date})` })),
    ...(v.stays || []).filter((s) => s.stale).map((s) => {
      const own = ownStay(s.stale), booked = s.stale.booked && !own;
      return { booked, text: `${s.stale.name} in ${s.place} (${was(`${s.stale.checkin} to ${s.stale.checkout}`, booked)}${booked && cancelUntil(s.stale) ? `, ${cancelUntil(s.stale)}` : ''}${otherLength(s)}${own ? '; their own place: if it is free on the new dates, choose_stay with booked true and source "Own place" keeps it' : ''})` };
    }),
    ...(v.outings || []).filter((a) => a.moved).map((a) => ({ booked: a.booked, activity: true,
      text: `${a.name} in ${a.place} (${was(a.date, a.booked)}; the stay is now ${a.moved.arrive} to ${a.moved.depart}, and ${a.moved.to} is ${Number.isInteger(a.nth) && a.moved.to === addDays(a.moved.arrive, a.nth) ? 'the same day of the stay' : 'the nearest day in it'}: save_activity with that date moves it)` })),
  ];
  // Tours still inside their stay, but on another day of it than they were planned for
  const nthWord = (n) => `${n}${n % 10 === 1 && n !== 11 ? 'st' : n % 10 === 2 && n !== 12 ? 'nd' : n % 10 === 3 && n !== 13 ? 'rd' : 'th'}`;
  const off = (v.outings || []).filter((a) => a.shifted).map((a) => `${a.name} in ${a.place} (planned for the ${nthWord(a.shifted.was)} day of the stay; ${a.date} is now the ${nthWord(a.shifted.now)}, and ${a.shifted.to} the ${nthWord(a.shifted.was)})`);
  const shifted = off.length ? ` The stay moved under ${off.length === 1 ? 'this tour' : 'these tours'}: ${off.join('; ')}. Ask whether to move ${off.length === 1 ? 'it' : 'each'} with the stay (save_activity with the new date) or keep the day (save_activity with the same date).` : '';
  if (!items.length) return shifted;
  const with_ = `${['airline', 'hotel', items.some((x) => x.booked && x.ride) ? 'transport company' : null, items.some((x) => x.booked && x.activity) ? 'activity provider' : null].filter(Boolean).join(', ').replace(/, ([^,]*)$/, ' or $1')}`;
  const booked = items.some((x) => x.booked) ? ` Bookings made for the old dates have to be changed or cancelled with the ${with_}; Got a Plan does not do that.` : '';
  return ` The dates moved, so these need a new pick: ${items.map((x) => x.text).join('; ')}.${booked}${shifted}`;
}

// The travellers changed (update_trip with adults or children, from the chat or the planner's details): every price
// saved on a trip is the total for everyone, and a hotel room was chosen for that many, so what was picked or booked
// before the change is named for the assistant to check again, with the number it was saved for (ui/heads.js); one saved
// before that number was kept "may be for another number", and one that fits the travellers of now isn't named. Only a
// change in how many travel counts (a child's age corrected does not); a pick waiting for a new one after its dates
// moved is movedNote's; nothing is searched. v: the trip view after the change; was: { adults, children } before it
export function partyNote(v, was) {
  const now = { adults: v.trip.adults, children: v.trip.children || [] }, old = { adults: was.adults, children: was.children || [] };
  if (now.adults === old.adults && now.children.length === old.children.length) return '';
  // As many as before, but others (a child's place taken by an adult): no number says that a price fits them, so all are named
  const picked = [], booked = [], heads = headsOf(now), others = heads === headsOf(old);
  const put = (x, isBooked, text, who) => { if (others || x?.heads !== heads) (isBooked ? booked : picked).push({ text: `${text}${x?.heads && x.heads !== heads ? ` (for ${x.heads})` : ''}`, with: who }); };
  for (const l of v.legs || []) {
    const c = l.chosen;
    // A drive or walk has no price per traveller, so only one marked booked counts
    if (!l.booked && (!c || transport.NO_BOOKING.has(c.ride))) continue;
    const flight = !l.mode || l.mode === 'flight';
    const word = flight ? 'flight' : legNoun(l);
    put(l.booked && l.paid ? l.paid : c, l.booked, `the ${word} ${l.fromName} → ${l.toName}`, flight ? 'airline' : 'transport company');
  }
  for (const s of v.stays || []) if (s.chosen) put(s.chosen, s.chosen.booked, `${s.chosen.name} in ${s.place}`, 'hotel');
  for (const a of v.outings || []) if (!a.moved) put(a, a.booked, `${a.name} in ${a.place}`, 'activity provider');
  if (!picked.length && !booked.length) return '';
  const after = whoText(now.adults, now.children), list = (xs) => xs.map((x) => x.text).join('; ');
  const withWho = [...new Set(booked.map((x) => x.with))].join(', ').replace(/, ([^,]*)$/, ' or $1');
  return ` The travellers changed from ${whoText(old.adults, old.children)} to ${after}.`
    + (picked.length ? ` Picked before the change, so their prices (totals for everyone)${picked.some((x) => x.with === 'hotel') ? ' and hotel rooms' : ''} may be ${others ? `for ${whoText(old.adults, old.children)}` : 'for another number of travellers'}: ${list(picked)}. The cost so far adds them up as saved. Tell the traveller in one line and offer to check them for everyone; a new pick saved replaces the old one.` : '')
    + (booked.length ? ` Booked before the change: ${list(booked)}. If a booking does not cover ${after}, the traveller has to change it with the ${withWho}; Got a Plan does not do that.` : '');
}

// Fitting a trip to flights moves nights between its stays (and can add the airport's city as a stop): the reply says
// which, so the traveller isn't surprised by a route that changed under them. fitToFare keeps the stops in order and
// only adds one at the front and/or one at the end, so the old stops are lined up by position: the offset whose places
// match, and of those the one that changes the fewest nights (a city on the route can also be the one added).
export function nightsNote(before = [], after = [], left = []) {
  const changes = [...new Set(left)].map((p) => `the airport stop of the old flights (${p}) is gone`);
  const extra = after.length - before.length;
  const heads = extra < 0 || extra > 2 ? [] : [0, 1].filter((h) => h <= extra && before.every((b, i) => after[h + i]?.place === b.place));
  if (heads.length) {
    const cost = (h) => before.filter((b, i) => after[h + i].nights !== b.nights).length;
    const head = heads.sort((p, q) => cost(p) - cost(q))[0];
    const seen = {}, total = {};
    for (const s of after) total[s.place] = (total[s.place] || 0) + 1;
    for (const [k, s] of after.entries()) {
      seen[s.place] = (seen[s.place] || 0) + 1;
      const name = total[s.place] > 1 && s.nights ? `${s.place} (visit ${seen[s.place]})` : s.place;
      const b = k >= head && k < head + before.length ? before[k - head] : null;
      if (!b) changes.push(s.nights ? `${name} joins with ${plural(s.nights, 'night')}` : `${s.place} joins the route as the airport stop, with no nights`);
      else if (b.nights !== s.nights) changes.push(`${name} ${b.nights} → ${plural(s.nights, 'night')}`);
    }
  }
  return changes.length ? ` To fit the flights the route changed: ${changes.join('; ')}. Tell the traveller in one line; set_nights with swap_with_next moves a night to the next stay and keeps the flight dates.` : '';
}

// An amount in its own currency (£147, US$589, €118), never assumed to be euros
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const shortDate = (iso) => new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' }).format(new Date(`${iso}T00:00:00Z`));
const cityOf = (a) => String(a?.city || a?.code || '').replace(/\s*\(.*\)\s*$/, '');      // "Hanoi (Soc Son)" → "Hanoi"
const hhmm = (iso) => String(iso || '').slice(11, 16);
const flightNos = (b) => b.flights.map((x) => x.number).filter((n) => !/^XX/.test(n)).join(', ');
// The day a flight out leaves when that is before the trip's first day, the day it lands: from the trip's fare, else the flight chosen
const outLeaves = (trip, l, chosen) => (l.kind !== 'out' ? null : trip.ticket?.depart && trip.ticket.depart < l.date && (trip.ticket.arrive || l.date) === l.date ? trip.ticket.depart : chosen?.leaves && chosen.leaves < l.date ? chosen.leaves : null);
// "(+1)" after a flight's line when it lands a day or more after it leaves, as on a flight chosen for a leg: the
// planner's fare cards and ticket, the calendar and the night-ride note read it
const laterDay = (departs, arrives) => { const n = diffDays(String(departs).slice(0, 10), String(arrives).slice(0, 10)); return n > 0 ? ` (+${n})` : ''; };
// A fare's line saved without it gets "(+N)" when it gives the times and says nothing yet of landing on a later day;
// not for an arrival day more than 3 days on, which no flight takes (the readers take one digit)
export const withLandingDay = (line, n) => (line && n > 0 && n <= 3 && (clock24(line).match(/\b\d{1,2}:\d{2}\b/g) || []).length >= 2 && !/\+\s*\d|next day/i.test(line) ? `${line} (+${n})` : line);

function fareLine(f) {
  const b = f.bounds[0];
  const hm = (m) => `${Math.floor(m / 60)}h${String(m % 60).padStart(2, '0')}`;
  return `${f.currency} ${Math.round(f.total)} · ${f.airline} · ${b.departs?.slice(11, 16)} ${b.from} → ${b.arrives?.slice(11, 16)} ${b.to}${laterDay(b.departs, b.arrives)} · ${hm(b.minutes)} · ${b.stops ? `${b.stops} stop${b.stops > 1 ? 's' : ''}` : 'direct'}${b.bags ? ' · bag included' : ''}`;
}

// What Got a Plan is for, read by Claude when the connector loads. It says when the tools fit; it never asks Claude
// to prefer them over other tools, which the Claude directory does not allow.
// A trip this short is one base: the planner asks for no route to plan between the flights, whatever the fare's dates
// A place this near the start, by road or train, is a day trip from it, not a stop, and a sight also when the drive takes longer
// (the tunnels of Cu Chi); one across the water or behind the mountains (Hvar from Split, Manuel Antonio from San José) is a
// stop of its own
const DAY_TRIP_KM = 60, DAY_TRIP_MIN = { place: 80, sight: 120 };
function dayTrip(a, b) {
  const d = km(a, b) ?? 1e9, mode = d <= DAY_TRIP_KM && hopMode({ ...a, travel: travelOf(a) }, { ...b, travel: travelOf(b) }, d);
  return mode === 'train' || (mode === 'road' && driveMinutes(d, a, b) <= (DAY_TRIP_MIN[b.kind] || DAY_TRIP_MIN.place));
}
const UNDATED_NIGHTS = 3;   // the first stay of a trip started with neither dates nor a length; such a trip's length is open (lengthOpen): it follows from the places kept. It stays open while places are added on the map (a new place adds its nights and squeezes no stay) and ends when the traveller sets nights (set_nights) or gives dates
// The one place in a country that a one-city request names ("5 days in Florence", "a week at Lake Como", or just
// "Florence, 5 days"): a place to stay on Got a Plan's list for that country (single sights aside), as whole words in
// any case, so "Rome" is not in "Romania" and a region or the country's own name is no place. Kept conservative, since
// a wrong city turns a trip that travels around into one stay: the place counts only right after "in" or "at" ("in the
// city of" too), or when the words are the place and at most a length. Null when the words name no place, when they
// name more than one anywhere, and when they speak of moving on ("from", "into", "then", "road trip", "around"...).
// A name that is also an everyday word or a person's name ("Nice", "Split", "Sunny Beach", "David") is a place only
// with its capital, and not as the first word of a sentence; with its capital it always counts as a second place.
const EVERYDAY = new Set(['are', 'aus', 'bar', 'bath', 'bol', 'bonito', 'ella', 'ho', 'hue', 'manta', 'mol', 'nan', 'natal', 'nice', 'polis', 'side', 'solo', 'spa', 'split', 'sur', 'wa',
  'wilderness', 'sunny beach', 'tequila', 'paradise island', 'coral coast', 'treasure beach', 'long island', 'green island', 'cat island',
  'david', 'victoria', 'lourdes', 'mercedes', 'nelson', 'hamilton', 'levi', 'olympia', 'pilar', 'rosario', 'austin', 'savannah', 'tata', 'hail', 'acre']);
const MOVING = /(?<![\p{L}\p{N}])(?:from|into|via|through|starting|first|then|road\s*trip|island[\s-]+hopping|hopping|around|tour|route|backpacking|multi[\s-]*stop|several|cities)(?![\p{L}\p{N}])/iu;
const LENGTH = /^(?:(?:\d+|an?|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen)\s+(?:days?|nights?|weeks?)|(?:an?\s+)?(?:long\s+)?weekend)$/i;
const unaccent = (t) => plainLetters(String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, ''));
export function namedPlace(cc, country, words) {
  const said = unaccent(words).trim(), mine = unaccent(country).toLowerCase();
  if (!said || MOVING.test(said)) return null;
  const found = [];
  for (const p of curatedPlaces(cc)) {
    if (p.kind === 'sight') continue;
    const name = unaccent(String(p.name).replace(/\s*\(.*\)/, '')).trim(), parts = name.split(/[^\p{L}\p{N}]+/u).filter(Boolean);
    if (!parts.length || parts.join(' ').toLowerCase() === mine) continue;
    const everyday = EVERYDAY.has(parts.join(' ').toLowerCase());
    // every mention counts towards "more than one", an everyday name with its capital even first in a sentence
    const at = new RegExp(`(?<![\\p{L}\\p{N}])${parts.join('[^\\p{L}\\p{N}]+')}(?![\\p{L}\\p{N}])`, everyday ? 'u' : 'iu').exec(said);
    if (at && !found.some((f) => f.p.name === p.name)) found.push({ p, everyday, from: at.index, to: at.index + at[0].length });
  }
  // a name inside a longer one that was matched is that one ("Como" in "Lake Como")
  const own = found.filter((f) => !found.some((g) => g !== f && g.from <= f.from && f.to <= g.to && g.to - g.from > f.to - f.from));
  if (own.length !== 1) return null;
  const [{ p, everyday, from, to }] = own, before = said.slice(0, from), after = said.slice(to);
  if (everyday && /(?:^|[.!?])\s*$/.test(before)) return null;
  const strip = (t) => t.replace(/[\s,.;:!?·()\-–—]+/g, ' ').trim();
  const afterInAt = /(?<![\p{L}\p{N}])(?:in|at)\s+(?:the\s+city\s+of\s+)?$/iu.test(before);
  const rest = strip(`${before} ${after}`);
  return afterInAt || !rest || LENGTH.test(rest) ? p : null;
}
// A country trip whose length is open is not settled by being short: its must-sees come first
const mustsFirst = (t) => !!t.lengthOpen && !t.area && !t.routed;
const isShortTrip = (t) => t.stops.reduce((n, x) => n + x.nights, 0) <= SHORT_TRIP_NIGHTS;
const ROUTED_NOTE = 'A short trip: the one place is the route, and the planner asks for no route options. update_trip with stops only if the traveller wants a second stop.';
const INSTRUCTIONS_TEXT = 'Got a Plan Trip Planner plans holidays and multi-stop trips with the traveller and keeps them in their Got a Plan account. '
  + 'It fits when someone wants to plan a trip, is deciding where to go for the days they are free or when to visit a country, '
  + 'wants to compare flight deals for a trip, wants a day-by-day route with flights, ferries, hotels and local favourites, '
  + 'wants a few days in one city with a plan for each day ("5 days in Rome"), or asks for a country\'s must-see places and how many days to give them. '
  + 'A trip usually starts from the traveller\'s own words ("I want to go to Japan in April"): plan_new_trip takes those words as wishes, with every field they give, '
  + 'and the planner opens at the next step that still needs the traveller; its "I know when" and "I know where" set-up is there for when the words don\'t say enough. '
  // What the planner's short messages ask of Claude lives here, early, because a host may cut a long text: the traveller sees these messages in the chat box before sending
  + 'A message from the planner ends with a bracketed note: [Got a Plan planner · answer key "K"], with no key when the answer belongs in the chat. '
  + 'It means the planner is open and refreshes itself, so do not open another one. With a key, put your full answer in the planner with show_answer under that key, exactly as written inside the quotes, and say one short line in the chat; with no key, answer in the chat and do not call show_answer. '
  + 'A message that starts "New trip in Got a Plan:" carries the traveller\'s own words for a new trip: set the new-trip draft from them with save_new_trip_draft (leave way and step out, so the planner moves on by itself): '
  + 'the country if they named one, or the countries worth comparing; their free dates (free_from, free_until; a month or season counts as its first and last day) and the trip length (min_nights, max_nights) if they said them; '
  + 'travellers, budget and departure airports if they said them (a town is its own or nearest airport, not the country\'s biggest); regions and interests. For a part of a country they named, such as an island or a region, add a focus with its name and every airport in it with scheduled passenger flights '
  + '(IATA codes, busiest first, the small ones too: Sicily is CTA, PMO, TPS and CIY), so fares are looked up to all of them. Leave their wishes as they are. Then say in two or three lines what you set. '
  + 'If their words don\'t say enough to choose a country or dates, set what they do say and ask one short question. '
  + 'A message that starts "Set up my new trip in Got a Plan from these words" asks the same for the draft already open: the country (country) when it says they know it, otherwise the countries worth comparing (compare); save what the words give before asking anything. '
  + 'create_trip fits when they already know their stops. For a trip that travels around, suggest_routes keeps two or three route options the traveller compares on the planner\'s map. '
  + 'open_planner shows trips they saved before. '
  + 'Its own lookups cover OWN_FLIGHTS, a Booking.com search for each stop\'s dates (hotel_link), '
  + 'tours and activities at each stop (find_activities), where to book the ferries, buses and trains between stops (find_transport), and each trip\'s route with its flight, ferry and road legs. Got a Plan never books or pays for anything. '
  + 'A planner showing higher up in the conversation refreshes itself after every change, but it scrolls out of sight as the chat goes on. '
  + 'So when you saved a change to a trip or its new-trip draft with these tools in an answer, finish that answer with one open_planner call for the trip (plan_new_trip while it is still a draft), so the traveller finds the current plan in your newest message: once per answer, after your last change, never one per tool call. '
  + 'Skip it when a tool that shows the planner already ran after your last change, when the message came from inside the planner (it ends with the \"[Got a Plan planner …]\" note), after delete_trip, and when no change was saved. '
  + 'save_new_trip_draft changes the new-trip draft without showing a planner. '
  + 'A message sent from the planner ends with the note described above, and its key is the one the answer goes under.';
// With its own airline search hidden (see ownSearchOn), flights are compared on Trip.com and the traveller's flight-search sites
export const instructions = (env = process.env) => INSTRUCTIONS_TEXT.replace('OWN_FLIGHTS', ownSearchOn(env)
  ? 'live airline fares with a Trip.com search to compare (search_flights, scan_flight_deals)'
  : 'a Trip.com search for any flight (flight_link), fares found with any flight search kept per country to compare (save_flight_deals)');

// The brand icon on the connector, from the server's own address (PNG first: not every client draws SVG)
// Where the planner may load images from: the tour photos' host, this server's own address for the place photos, and
// Booking.com's image host for the photos of hotels a hotel search found
// The planner's real map (vector tiles, style, fonts and symbols) comes from OpenFreeMap; the host's sandbox loads from nowhere else
const MAP_HOSTS = ['https://tiles.openfreemap.org'];
// MAP_TILES=off keeps the planner on its drawn map: no positions for the tile map, no host named for it (the tests run this way)
const tilesOn = (env) => env.MAP_TILES !== 'off';
const imageHosts = (env) => [...(acts.configured(env) ? acts.IMAGE_DOMAINS : []), ...(publicUrl(env).startsWith('https://') ? [publicUrl(env)] : []), hotels.PHOTO_HOST];
const serverIcons = (env) => { const base = publicUrl(env); return [{ src: `${base}/icon.png`, mimeType: 'image/png', sizes: ['512x512'] }, { src: `${base}/icon.svg`, mimeType: 'image/svg+xml', sizes: ['any'] }]; };

// account: with planning before signing up on (src/oauth.mjs), { identity, keepDays, cfg }; identity is null for a
// person signed in with an account token from before
export const keepSpan = (d) => (d % 365 ? `${d} days` : d === 365 ? 'a year' : `${d / 365} years`);   // how long unsaved plans are kept

export function buildServer({ owner = store.LOCAL, env = process.env, account = null } = {}) {
  const server = new McpServer({ name: 'pinroute', title: 'Got a Plan Trip Planner', version: VERSION, icons: serverIcons(env) }, { instructions: instructions(env) });
  // Anonymous weekly counts of the journey's steps (stats.mjs): a tool that worked counts once, and nothing about who or what
  const STEP_OF = { create_trip: 'trip_started', start_trip_from_flight: 'trip_started', start_trip_without_flights: 'trip_started', choose_route: 'route_chosen', search_flights: 'fares_shown', save_flight_deals: 'fares_shown' };
  const register = server.registerTool.bind(server);
  // ChatGPT's scan wants all three hints as explicit booleans on every tool: a read-only tool also says that it destroys nothing
  const hints = (config) => (config.annotations ? { ...config, annotations: { readOnlyHint: false, ...(config.annotations.readOnlyHint ? { destructiveHint: false } : {}), ...config.annotations } } : config);
  server.registerTool = (name, config, handler) => register(name, hints(config), STEP_OF[name] ? async (...a) => { const r = await handler(...a); if (!r?.isError) { count(STEP_OF[name]); if (STEP_OF[name] === 'trip_started') countOnce(account?.identity, 'first_trip'); if (STEP_OF[name] === 'fares_shown') countOnce(account?.identity, 'first_fares'); } return r; } : handler);
  const limits = {
    searchesPerDay: Number(env.SEARCH_LIMIT_PER_DAY) || 150,
    recentPerDay: Number(env.RECENT_LIMIT_PER_DAY) || 200,
    trips: Number(env.TRIP_LIMIT) || 200,
    picksPerPlace: 60,
    photosPerDay: Number(env.PHOTO_LIMIT_PER_DAY) || 600,
    photosAllPerDay: Number(env.PHOTO_LIMIT_ALL_PER_DAY) || 20000,
    activitiesPerDay: Number(env.ACTIVITY_LIMIT_PER_DAY) || 100,
    activitiesAllPerDay: Number(env.ACTIVITY_LIMIT_ALL_PER_DAY) || 1000,
    weatherPerDay: Number(env.WEATHER_LIMIT_PER_DAY) || 60,
  };
  if (owner && owner !== store.LOCAL && env.ADOPT_LOCAL_DATA === 'true') store.adoptLocal(owner);

  // Every tool except find_airports works on one person's data. With sign-in on, the HTTP layer already refuses
  // these calls without a valid token (401, so Claude can show its Connect card); this is the second lock.
  const provider = flightProvider(env);
  // Got a Plan's own airline search: its two tools exist only when it is on, so its prices never reach travellers otherwise
  const ownSearch = ownSearchOn(env);
  const ownTool = (...a) => (ownSearch ? server.registerTool(...a) : null);
  const mine = (fn) => async (args) => (owner ? fn(args) : fail('Sign in to Got a Plan to use this.'));
  const noTrip = (id) => fail(`No trip with id ${id} in your Got a Plan account. list_trips shows the trips you have.`);
  // Whether what the traveller plans is saved to an account yet: the planner offers "Save to an account" until it is
  const accountState = () => (account ? { saved: !account.identity || !!account.identity.account, keepDays: account.keepDays } : null);

  // A trip about to be saved, whose travellers may have changed since it was `was`: what is saved on it goes along
  const forEveryone = (trip, was) => ({ ...transport.ridesForAll(trip), ...hotels.linksForAll(trip, was) });

  // Everything the planner needs for one trip, kept small: this also goes to the model. Each leg carries its state:
  // the flight chosen, whether it's booked (with a note), or a flight chosen before its date moved ("stale").
  // Airlines show by name, also for flights saved with a bare code before names were added.
  function tripView(saved) {
    const trip = transport.ridesForAll(saved);
    const rows = schedule(trip);
    const picks = Object.fromEntries(rows.map((s) => [s.place, store.getPicks(owner, s.place)]));
    const marks = trip.marks || {};
    const choices = Object.fromEntries(Object.entries(trip.choices || {}).map(([k, c]) => [k, { ...transport.shownRide(trip, c), summary: withAirlineName(c.summary) }]));
    const all = legs(trip), moved = leftOver({ choices, marks }, all);
    // Only a booking was noted, with no ride chosen: `alone`, with its note and what was paid
    const noted = (m) => ({ alone: true, summary: null, note: m.note || null, price: m.paid?.price ?? null, currency: m.paid?.currency || null, ...(m.paid?.heads && { heads: m.paid.heads }) });
    const legList = all.map((l) => {
      const chosen = choices[l.key] || null;
      const from = moved.get(l.key), old = from ? [from, choices[from] || noted(marks[from])] : null;
      const rides = l.mode === 'flight' ? null : transport.shownRides(trip, l.key);
      // The flight out leaves the day before it lands on a night flight: the day to be at the airport, beside the trip's first day
      const leaves = outLeaves(trip, l, chosen);   // only while the ticket still lands on this leg's day: a ticket for older dates isn't a night flight
      // A flight out chosen for the trip's first day that lands later: the first night at the first stop is spent in the air
      const late = l.kind === 'out' && chosen && !leaves && !chosen.part && !chosen.own ? landsLater(chosen, l) : 0;
      // A flight between two stops over midnight lands after the day the next stay starts
      const over = l.mode === 'flight' && l.kind !== 'out' && l.kind !== 'home' ? flightTimes(chosen?.summary, l) : null;
      // and so does a night train, bus or ferry
      const lands = late ? addDays(l.date, late) : over?.arr != null ? cal.landsOn(l.date, over.hops, l) : l.mode !== 'flight' && chosen ? cal.rideEnds(l.date, cal.timesIn(chosen.summary), transport.rideMinutes(trip, l.key)) : null;
      return { ...l, ...(leaves && { leaves }), ...(lands > l.date && { lands }), chosen, stale: old ? { ...old[1], date: legDay(old[0]), booked: !!marks[old[0]]?.booked } : null, booked: !!marks[l.key]?.booked, note: marks[l.key]?.note || null, paid: marks[l.key]?.paid || null, ...(rides && { rides }) };
    });
    const flyHome = legList.find((l) => l.kind === 'home');
    for (const l of legList) { const clash = clashOf(l, flyHome); if (clash) l.clash = clash; }
    const d = trip.country ? destById(trip.country) : null;
    // Without dates there is no hotel search to link to: the stays keep their place and nights, the links wait
    const elsewhere = cheaperFrom(trip, legList, allDeals(), earliest());
    const stayList = hotels.stays(trip, env).map((st) => (trip.undated ? { ...st, link: null, options: [] } : st)), outings = costs.outings(trip);
    return {
      screen: 'trip',
      trip: { id: trip.id, name: trip.name, kind: tripKind(trip.stops), start: trip.start, end: endDate(trip), adults: trip.adults, children: trip.children || [], home: trip.home || null, ...(trip.alsoFrom?.length && { alsoFrom: trip.alsoFrom.map((c) => ({ code: c, city: cityOf(airport(c)) })) }), choices, country: d ? d.name : null, countryId: trip.country || null,
        selfDrive: !!trip.selfDrive, there: thereOf(trip), thereSaid: !!trip.there && !trip.ticket, around: trip.around || (trip.selfDrive ? 'car' : null), ticket: trip.ticket ? namedFare(trip.ticket) : null, routed: !!trip.routed || (isShortTrip(trip) && !mustsFirst(trip)), ...(trip.undated && { undated: true }), ...(trip.lengthOpen && { lengthOpen: true }), wishes: trip.wishes || null, area: trip.area || null, budget: trip.budget || null,
        style: trip.style || null, pace: trip.pace || null, interests: trip.interests || [], diet: trip.diet || [], ...bookingsOf(trip) },
      stops: rows.map((s, i) => ({ index: i, place: s.place, nights: s.nights, arrive: s.arrive, depart: s.depart, iata: s.iata, region: s.placeId ? s.region : landOf(s), island: !!s.island, lat: s.lat ?? null, lon: s.lon ?? null, ...(onMap(s).about && { about: true }) })),
      legs: legList,
      stays: stayList,
      outings,
      budget: costs.tripBudget({ legs: legList, stays: stayList, outings, adults: trip.adults + (trip.children?.length || 0), target: trip.budget || null, targetCurrency: trip.budget ? trip.budgetCurrency || 'EUR' : null, usual: tripCurrency(homeCountry(trip), transport.countryOf(rows[0])) }),
      picks,
      // sites: the flight-search connectors the traveller picked on the new-trip planner, for a leg's Find flights to ask Claude
      flights: { own: ownSearch, provider: provider.name, live: provider.name !== 'Demo data', partnerLinks: tp.linksOn(env),
        sites: (store.getDraft(owner)?.sites || []).filter((id) => CONNECTOR_IDS.includes(id)) },
      hotels: { also: hotels.alsoOn(env), partnerLinks: hotels.linksOn(env), prefs: hotels.cleanPrefs(trip.hotelPrefs), filters: hotels.bookingFilters(trip.hotelPrefs).nflt || null },
      transport: { partnerLinks: transport.linksOn(env) },
      esim: { on: esimOn(env), home: homeCountry(trip), needed: esimOn(env) ? [...new Set(rows.map(transport.countryOf).filter((c) => needsEsim(homeCountry(trip), c)))] : [] },
      activities: { on: true, search: acts.configured(env), partnerLinks: tp.linksOn(env) },
      calendar: { links: trip.undated ? null : cal.calendarLinks(trip.calendar?.token, env), hosted: !!cal.publicBase(env) },
      cheaper: trip.country && !trip.undated ? cheaperNearby(trip, endDate(trip), offered(draftOf())[trip.country], earliest()) : null,
      cheaperFrom: elsewhere ? { ...elsewhere, city: cityOf(airport(elsewhere.from)) } : null,
      options: routeOptions(trip),
      account: accountState(),
      // their first trip, made in the last few days: the planner asks once to allow Got a Plan for the whole chat
      firstTrip: Date.now() - Date.parse(trip.created) < 3 * 86400000 && store.countTrips(owner) === 1,
    };
  }
  // Route options Claude suggested for the trip: each with its own dates and legs, and the one the route follows now
  const routeSig = (stops) => stops.map((x) => `${String(x.place).toLowerCase()}:${x.nights}`).join('>');
  function routeOptions(trip) {
    const now = routeSig(trip.stops);
    return (trip.options || []).map((o) => {
      const t = { ...trip, stops: o.stops };
      const rows = schedule(t);
      return { id: o.id, name: o.name, why: o.why || '', scene: o.scene || null, sky: o.sky || null, nights: rows.reduce((n, x) => n + x.nights, 0), current: routeSig(o.stops) === now,
        stops: rows.map((x, i) => ({ index: i, place: x.place, nights: x.nights, arrive: x.arrive, depart: x.depart, iata: x.iata, region: x.placeId ? x.region : landOf(x), island: !!x.island })),
        legs: legs(t).map((l) => ({ ...l, chosen: null, stale: null, booked: false, note: null })) };
    });
  }
  // One map for all the options, so they line up on the same coastline: points per option
  function routesMap(trip) {
    const opts = trip.options || [];
    if (!opts.length) return null;
    const all = opts.flatMap((o) => o.stops);
    const m = tripMap(all);
    if (!m) return null;
    let at = 0;
    const points = {}, lonlat = {};
    for (const o of opts) { points[o.id] = m.points.slice(at, at + o.stops.length); lonlat[o.id] = m.lonlat.slice(at, at + o.stops.length); at += o.stops.length; }
    return { w: m.w, h: m.h, land: m.land, borders: m.borders, names: m.names, points, ...(tilesOn(env) ? { lonlat } : {}) };
  }
  const tileless = (m) => (m && !tilesOn(env) ? { ...m, lonlat: undefined } : m);
  // Said after every change to a trip: the planner in an older message scrolls away, so the last call of an answer shows it again
  const showPlannerNote = (id) => `When this answer's changes are all saved, finish with one open_planner call (trip_id "${id}") so the planner is in your newest message; once per answer, not after each change, and not when the message came from the planner.`;
  // The map goes in _meta: the planner draws it, the model never needs the coastline. So does what the map builder has to know
  // about each stop to tell how a hop is made (travelOf)
  const viewResult = (trip, line, showNote = true, extra = '') => {
    const v = tripView(trip);
    // The options in full while the traveller compares them or when the trip is shown; once one is the route, a name each
    const chosen = v.options.some((o) => o.current);
    const opts = !v.options.length ? '' : line == null || !chosen
      ? `\nRoute options: ${v.options.map((o) => `${o.id} "${o.name}"${o.current ? ' (the route now)' : ''}: ${o.stops.map((x) => `${x.place} (${x.nights}n)`).join(' → ')}`).join('; ')}.`
      : `\nOther route options saved: ${v.options.filter((o) => !o.current).map((o) => `${o.id} "${o.name}"`).join(', ')}.`;
    return { content: [text((line != null ? line + (line.includes(' Cost so far:') ? '' : costs.budgetLine(v.budget)) : summary(v) + accessNote(v)) + tightNote(v) + flyNote(v) + clockNote(v) + tourNote(v) + paceNote(v) + extra + opts + (showNote ? `\n${showPlannerNote(trip.id)}` : ''))], structuredContent: v, _meta: { map: tileless(tripMap(trip.stops)), routes: routesMap(trip), travel: trip.stops.map(travelOf) } };
  };

  // Said when a trip is opened: what is still to decide, and a flight price that has got old
  const openNotes = (trip) => { const v = tripView(trip); return stillOpen(v, undefined, allDeals()) + fromNote(v) + oldFareNote(v) + cancelNote(v); };
  // The season line (seasonNote) goes in the reply for the assistant and, as `season`, to the planner: a reply to the
  // planner's own call is not read by the model, so the planner passes it on with its next word to the assistant
  // A new trip's travel advice goes in the reply and, as `advice`, to the planner, which passes it on when it made the trip
  const withAdvice = (r, trip) => {
    const advice = tripAdvice(trip);
    if (advice) { r.content[0].text += advice; r.structuredContent = { ...r.structuredContent, advice: advice.trim() }; }
    return r;
  };
  const withSeason = (r, season) => (season ? { ...r, structuredContent: { ...r.structuredContent, season: season.trim() } } : r);

  // What is booked and still ahead goes with a trip where the planner can delete it: the question before names it
  // A trip whose saved data is damaged names none, and still opens, lists and deletes like the others
  const booked = (t) => { try { return stillBooked(t); } catch (e) { console.error(`Trip ${t.id}: its bookings cannot be read (${e.message}).`); return []; } };
  const bookingsOf = (t) => { const bookings = booked(t); return bookings.length ? { bookings } : {}; };

  // Where a stop is, for the world map and the photos on the start screen; null when that is not known
  const lonLat = (stop) => { const { lat, lon } = onMap(stop); return Number.isFinite(lat) && Number.isFinite(lon) ? [lon, lat].map((v) => Math.round(v * 100) / 100) : null; };
  const leavesOf = (t) => { try { const l = legs(t).find((x) => x.kind === 'out'), leaves = l && outLeaves(t, l, t.choices?.[l.key]); return leaves ? { leaves } : {}; } catch { return {}; } };

  // The start screen: the trips (the one under way first, then what's ahead, then the rest) and the new-trip draft
  function homeResult() {
    const today = new Date().toISOString().slice(0, 10);
    const trips = store.listTrips(owner).map((t) => {
      const end = endDate(t);
      const rows = schedule(t), stays = t.stops.filter((x) => x.nights > 0);
      // Home, where a trip by car or train begins and ends, is none of the places it goes to
      const names = [...new Set((stays.length ? stays : t.stops).map((x) => x.place))], places = names.slice(0, 5);
      const here = rows.find((x) => x.arrive <= today && today < x.depart), by = (n) => addDays(today, n);
      return { id: t.id, name: t.name, start: t.start, end, adults: t.adults, children: t.children || [], stops: t.stops.length, kind: tripKind(t.stops), places, ...(names.length > 5 && { more: true }), at: places.map((p) => lonLat(t.stops.find((x) => x.place === p))), country: t.country ? destById(t.country)?.name || null : null,
        ...(t.undated ? { undated: true, state: 'ahead', here: null } : { state: t.start <= today && today <= end ? 'now' : t.start > today ? 'ahead' : 'done', here: here ? here.place : null,
          // The start screen goes by the traveller's own day, up to a day off this one: the stops around today, to say where they are
          near: rows.filter((x) => x.arrive <= by(1) && by(-1) < x.depart).map((x) => ({ place: x.place, arrive: x.arrive, depart: x.depart })), ...leavesOf(t) }), ...bookingsOf(t) };
    });
    const order = { now: 0, ahead: 1, done: 2 };
    trips.sort((a, b) => order[a.state] - order[b.state] || (a.state === 'done' ? b.start.localeCompare(a.start) : a.start.localeCompare(b.start)));
    const dr = store.getDraft(owner);
    const draft = draftBegun(dr) ? { way: dr.way, step: dr.step, from: dr.from, until: dr.until, datesSet: dr.datesSet !== false, minNights: dr.minNights, maxNights: dr.maxNights, adults: dr.adults, children: dr.children || [],
      country: dr.country ? destById(dr.country)?.name || null : null, compare: (dr.compare || []).map((id) => destById(id)?.name).filter(Boolean),
      deals: Object.values(offered(dr)).flat().length, updated: dr.updated } : null;
    const lines = [`Got a Plan: ${trips.length} trip${trips.length === 1 ? '' : 's'}.`,
      ...trips.slice(0, 8).map((t) => `${t.name} (${t.undated ? `no dates yet, ${plural(diffDays(t.start, t.end) + 1, 'day')}` : `${t.start} to ${t.end}`}${t.state === 'now' ? `, under way${t.here ? `, today in ${t.here}` : ''}` : t.state === 'done' ? ', done' : ''}): ${t.id}`),
      draft ? `New-trip draft: ${freeText(dr)}, ${nightsWanted(draft.minNights, draft.maxNights)}${draft.country ? `, ${draft.country}` : draft.compare.length ? `, comparing ${draft.compare.join(', ')}` : ''}.` : 'No new-trip draft yet.'];
    // One trip and no new one being set up: the planner goes straight to that trip, so the answer says what is open on it
    const live = trips.filter((t) => t.state !== 'done'), sole = trips.length === 1 && live.length === 1 && !draft ? store.getTrip(owner, live[0].id) : null;
    if (sole) lines.push(`With this one trip and no new trip being set up, the planner shows ${sole.name} directly (the start screen is one tap away under Home).${openNotes(sole)}`);
    const acc = accountState();
    if (acc && !acc.saved) lines.push(`Not saved to an account yet: plans not used for ${keepSpan(acc.keepDays)} are deleted. save_to_account gives the link to the page that keeps them.`);
    return { content: [text(lines.join('\n'))], structuredContent: { screen: 'home', trips, draft, account: acc, site: publicUrl(env), ...(sole && { sole: sole.id }) } };
  }

  // ---- the planner screen
  registerAppTool(server, 'open_planner', {
    title: 'Open my trip plans',
    description: 'Use when the traveller wants to see, continue or change a trip they planned before. Shows the interactive Got a Plan planner. With trip_id it opens that saved trip: the route with dates, the flight or road and ferry leg between stops, flights chosen so far and saved local picks. Without trip_id it opens the start screen: the traveller\'s trips, the one under way first, and the two ways to plan a new trip. The planner shows in the answer this is called in, current as of then: call it once at the end of an answer in which you saved a change to a trip (not after delete_trip, not when the message came from the planner), so the traveller finds the plan in the newest message.',
    inputSchema: { trip_id: z.string().max(40).optional().describe('Trip id from create_trip or list_trips') },
    annotations: { title: 'Open my trip plans', readOnlyHint: true, openWorldHint: false },
    _meta: { ui: { resourceUri: PLANNER_URI } },
  }, mine(async ({ trip_id }) => {
    if (!trip_id) return homeResult();
    const trip = store.getTrip(owner, trip_id);
    if (!trip) return noTrip(trip_id);
    return viewResult(trip, undefined, false, openNotes(trip));
  }));

  registerAppResource(server, 'Got a Plan planner', PLANNER_URI, { description: 'Interactive trip planner: route, flights and local picks' }, async () => ({
    // Tour photos (only when the activity search is on) come from its supplier's image host; the host's sandbox loads only images from domains named here
    // preferredDisplayMode is Claude's own addition: Claude moves the planner into the side panel beside the chat
    // once it starts, where the panel can open, so it stays in sight while the chat goes on instead of scrolling away.
    // Where the panel can't open, the planner stays in the chat as a card. Other hosts ignore it.
    // clipboardWrite: the Copy buttons beside the link to share and the calendar address; without it a host's frame may not write there
    contents: [{ uri: PLANNER_URI, mimeType: RESOURCE_MIME_TYPE, text: plannerHtml(),
      // ChatGPT asks a plugin with UI to name the app's own site (for its link handling and "Open in app"); only ChatGPT reads this key
      _meta: { ...(publicUrl(env).startsWith('https://') ? { 'openai/widgetDomain': publicUrl(env) } : {}), ui: { preferredDisplayMode: 'fullscreen', permissions: { clipboardWrite: {} }, csp: { resourceDomains: [...imageHosts(env), ...(tilesOn(env) ? MAP_HOSTS : [])], ...(tilesOn(env) ? { connectDomains: MAP_HOSTS } : {}) } } } }],
  }));

  // ---- trips
  const stopSchema = z.object({
    place: z.string().min(1).max(80).describe('Place name as the traveller says it, e.g. "Koh Lanta" or "Hoi An"'),
    nights: z.number().int().min(0).max(60).describe('Nights spent at this stop; 0 for a start or end point with no stay'),
    airport: IATA.optional().describe('Nearest airport with scheduled flights, for places outside Got a Plan\'s Thailand list'),
    lat: z.number().min(-90).max(90).optional().describe('The place\'s own latitude, for places outside Got a Plan\'s Thailand list'),
    lon: z.number().min(-180).max(180).optional().describe('The place\'s own longitude, for places outside Got a Plan\'s Thailand list'),
    island: z.boolean().optional().describe('True for an island reached by boat, so the trip there is shown as a ferry. Stops on the same big island (Crete, Sri Lanka, Bali, Iceland) are driven between, so a ferry is never shown between them'),
  });
  // A stop given by name alone is looked for first in the countries the trip is in: the one it was planned for or
  // where its stops are, and those of the stops in this route that came with an airport or a position. With nothing
  // else to go by, the country most of the names are in on their own (Lisbon, Lagos, Porto: Portugal). A name that is
  // already a stop of the trip there, in whatever spelling, keeps that stop's position and airport, and its name as the
  // trip has it (nameOnTrip), so a route sent again changes nothing.
  const hasSpot = (s) => Number.isFinite(s.lat) && Number.isFinite(s.lon), bare = (s) => !s.airport && !hasSpot(s);
  const sameName = (a, b) => String(a).trim().toLowerCase() === String(b).trim().toLowerCase();
  const BESIDE_KM = 600;
  const resolveStops = (stops, trip, { change = false, home = trip?.home } = {}) => {
    // The country a stop given with a position stands in is read off the map: its airport is looked for there first
    const landAt = (s) => (hasSpot(s) ? countryAt(s) : null);
    const sure = stops.filter((s) => !bare(s)).map((s) => landCode({ ...s, iata: s.airport?.toUpperCase() }) || landAt(s) || countryOf(resolvePlace(s.place, s.airport, s).iata));
    let countries = [...new Set([...(trip ? tripCountries(trip) : []), ...sure].filter(Boolean))];
    if (!countries.length) {
      const n = {};
      for (const s of stops) { const cc = countryOf(resolvePlace(s.place).iata); if (cc) n[cc] = (n[cc] || 0) + 1; }
      const [top, next] = Object.entries(n).sort((a, b) => b[1] - a[1]);
      if (top && top[1] > 1 && top[1] > (next?.[1] || 0)) countries = [top[0]];
    }
    // A stop already on the trip stays as it is where it fits the trip: in one of its countries, or beside another stop (Kotor
    // from Dubrovnik on a trip named for Croatia). One read on the other side of the world is read again (Lagos, for Portugal)
    const known = (x) => countries.includes(landCode(x)) || countries.includes(countryOf(x.iata)) || trip.stops.some((y) => y !== x && (km(x, y) ?? 1e9) <= BESIDE_KM);
    const kept = stops.map((s) => bare(s) && trip && stopsNamed(trip.stops, s.place).find((x) => x.iata && known(x)));
    return pinEnds(atHome(stops.map((s, i) => {
      const was = kept[i], end = (i === 0 || i === stops.length - 1) && !s.nights, named = s.airport ? end && home : was?.named;
      const at = was ? { place: String(s.place).trim(), placeId: was.placeId ?? null, region: was.region ?? null, lat: was.lat, lon: was.lon, iata: was.iata, island: s.island ?? !!was.island }
        : resolvePlace(s.place, s.airport, { ...s, countries, land: landAt(s) });
      // Sent again with an airport but no position, a stop keeps the one it has on the trip, if that is no further from the
      // airport than people travel. One the trip has at its airport is put where the lists know the place
      const spot = trip && s.airport && !hasSpot(s) && stopsNamed(trip.stops, s.place).find((x) => hasSpot(x) && (km(x, airport(at.iata)) ?? 1e9) <= BESIDE_KM && !onAirport(x));
      if (spot) Object.assign(at, { region: spot.region, lat: spot.lat, lon: spot.lon, island: s.island ?? !!spot.island });
      return { ...at, ...(trip && { place: nameOnTrip(trip, at, change && !bare(s)) }), nights: s.nights, ...(named && { named }) };
    }), home, trip), trip, change && !trip?.ticket ? (i) => !!stops[i].airport : undefined);
  };
  // The town they start from or come back to, with no nights there, is flown from the home airport they gave: London from Gatwick,
  // not from its biggest. The airport stays where something is picked or booked from it, or where one was named for the stop while
  // the home airport was this one (`named`: that home airport)
  const atHome = (list, home, trip) => {
    const ap = home && airport(home), held = Object.keys({ ...trip?.choices, ...trip?.marks }).flatMap((k) => k.split('|').slice(1, 3));
    const takes = (s, i) => (i === 0 || i === list.length - 1) && !s.nights && s.named !== home && (km(s, ap) ?? 1e9) < HOME_NEAR_KM && !held.includes(s.iata);
    return list.map((s, i) => (ap && takes(s, i) ? { ...s, iata: ap.code } : s));
  };
  // The first and last stop keep the airports of the flights picked for the trip when those serve the same place: a fare
  // into Narita stays the trip's flight when the route says "Tokyo", also when it names Haneda as Tokyo's airport. Also
  // for a stop kept from before, so a trip saved on the other airport is put right when its route is sent again.
  // `set`: the ends whose airport was changed on purpose (update_trip, for a flight picked on its own and not a fare)
  const pinEnds = (stops, trip, set = () => false) => {
    const pins = flightPins(trip);
    return stops.map((s, i) => {
      const pin = !set(i) && [[i === 0, pins.first, trip?.stops[0]], [i === stops.length - 1, pins.last, trip?.stops.at(-1)]]
        .find(([end, c, was]) => end && c && c !== s.iata && (servesPlace(c, s) || sameTown(c, s, was)))?.[1];
      return pin ? { ...s, iata: pin } : s;
    });
  };
  // The airports of the flights picked for a trip: where the flight out lands and where the flight home leaves
  const PIN_KM = 80, SAME_KM = 80;
  function flightPins(trip) {
    if (!trip) return {};
    const ls = legs(trip), out = ls.find((l) => l.kind === 'out'), home = ls.find((l) => l.kind === 'home'), c = trip.choices || {};
    return { first: trip.ticket?.to || (out && c[out.key] ? out.to : null), last: trip.ticket?.back_from || (home && c[home.key] ? home.from : null) };
  }
  // The stop the fare lands at (or leaves from), under the same name: some cities' second airports are further out (Skavsta for Stockholm)
  const sameTown = (code, r, was) => !!was && was.iata === code && sameName(unaccent(was.place), unaccent(r.place)) && (!r.iata || countryOf(r.iata) === countryOf(code));
  const servesPlace = (code, r) => { const a = airport(code); return !!a && Number.isFinite(r.lat) && !!r.iata && countryOf(r.iata) === countryOf(code) && (km(r, a) ?? 1e9) <= PIN_KM; };
  // An airport named for the first or last stop gives way to the one the trip's flights use (pinEnds): said in the reply
  const pinnedNote = (stops, resolved, trip) => {
    const pins = flightPins(trip), last = stops.length - 1;
    const kept = [...new Set([[0, pins.first], [last, pins.last]].filter(([i, c]) => c && stops[i]?.airport && resolved[i]?.iata === c && stops[i].airport.toUpperCase() !== c)
      .map(([i, c]) => `${resolved[i].place} keeps ${c}, the airport of the trip's flights, not ${stops[i].airport.toUpperCase()}`))];
    return kept.length ? ` ${kept.join('; ')}.` : '';
  };
  // A stop sent in another spelling than the trip's keeps its name (nameOnTrip): said, so nobody takes it for renamed
  const spelledNote = (stops, resolved) => {
    const kept = [...new Set(resolved.map((x) => x.place).filter((place, i) => place !== stops[i].place.trim()))];
    return kept.length ? ` Names kept as the trip has them: ${kept.join(', ')}.` : '';
  };
  // Names read in the trip's country where a busier place elsewhere shares them: said in the reply, so it can be checked.
  // The same place by another airport is no namesake (Kotor by Dubrovnik or by Tivat)
  const namesakeNote = (stops, resolved) => {
    const read = [...new Set(stops.map((s, i) => {
      const r = resolved[i], far = bare(s) && r.iata ? resolvePlace(s.place) : null, land = r.placeId ? r.region : nationOf(r);
      return far?.iata && land !== far.region && (km(far, r) ?? 1e9) > SAME_KM ? `${r.place} as the one in ${land} (${r.iata}), not ${far.region}` : null;
    }).filter(Boolean))];
    return read.length ? ` Read by the trip's country: ${read.join('; ')}. If another was meant, give that stop's lat, lon and airport.` : '';
  };

  // A stop that came with its airport but no position, under a name neither Got a Plan's list nor the airport's own town has
  // (Moab with Las Vegas'), sits at that airport until its position is given: said in the reply, since the ways there are off
  const onAirport = (x) => { const a = x.iata && airport(x.iata); return !!a && x.lat === a.lat && x.lon === a.lon; };
  const atAirport = (s, x) => !!s.airport && !hasSpot(s) && !x.placeId && onAirport(x) && !findAirports(s.place, 40, { byCode: false }).some((y) => y.code === x.iata);
  const placedNote = (stops, resolved, options = false) => {
    const off = [...new Set(resolved.filter((x, i) => atAirport(stops[i], x)).map((x) => `${x.place} (${x.iata})`))];
    return off.length ? ` Not known by name and put at the airport given, so the ways there may be off: ${off.join(', ')}. ${options ? 'Save the options again with' : 'Give'} lat and lon for ${off.length === 1 ? 'it' : 'each'}${options ? '' : ' with update_trip'}.` : '';
  };

  const SELF_DRIVE_TEXT = 'True when the traveller drives themselves (own or rental car): every leg a car can make over land becomes a drive, with a drive time and nothing to book, train legs included, and flights up to 1,500 km within one country or one rail network; sea crossings stay ferries or flights, and so does a flight already chosen';
  server.registerTool('create_trip', {
    title: 'Create a trip route',
    description: 'Use when the traveller already knows the places they want to visit, one city or several, and for how many nights. Saves a new trip, with one stop or several, to the traveller\'s Got a Plan account. Stops are in travel order with the nights spent at each; a last stop with 0 nights is where the trip ends. Places in Thailand are recognised by name; elsewhere, give each place\'s coordinates and nearest airport code. Returns the trip with its dates and legs.',
    inputSchema: {
      name: z.string().min(1).max(80).describe('Name for the trip, as the traveller wants to see it'),
      start: DATE.describe('Date of the first night'),
      adults: z.number().int().min(1).max(9).describe('Number of adults travelling; children go in children by age'),
      children: AGES.optional().describe('The ages of the children travelling, one each (they are not counted in adults)'),
      home_airport: IATA.optional().describe('Where the traveller flies from and back to: for a town, its own or nearest airport, not the country\'s biggest. Leave it out when they travel from home by train or car (a weekend in Vienna from Munich), and instead start and end the stops with their home town as a 0-night stop (Munich 0, Vienna 2, Munich 0): the trip then has train or road legs from and to home and no flights, and with self_drive true they are drives. With home_airport set, the flights out and home stay flights, also with self_drive (fly there, then a rental car), unless getting_there is "car" or "train"'),
      stops: z.array(stopSchema).min(1).max(20).describe('The places in travel order, with the nights at each; a last stop with 0 nights is where the trip ends'),
      self_drive: z.boolean().optional().describe(SELF_DRIVE_TEXT),
      budget: z.number().min(0).max(1e9).optional().describe('What the whole trip may cost, all travellers, in budget_currency'),
      budget_currency: CURRENCY.optional().describe('The currency the budget is in, such as USD or GBP; euros when left out'),
      pace: PACE.optional().describe(PACE_TEXT),
      getting_there: THERE.optional().describe(THERE_TEXT),
      getting_around: AROUND.optional().describe(AROUND_TEXT),
      wishes: z.string().min(1).max(500).optional().describe(WISHES_TEXT),
    },
    annotations: { title: 'Create a trip route', readOnlyHint: false, destructiveHint: false, openWorldHint: false },
  }, mine(async ({ name, start, adults, children, home_airport, stops, budget: target, budget_currency, pace, self_drive, getting_there, getting_around, wishes }) => {
    if (store.countTrips(owner) >= limits.trips) return fail(`Your Got a Plan account already has ${limits.trips} trips, the most it keeps. Delete one with delete_trip first.`);
    if (home_airport && !airport(home_airport)) return fail(noAirport(home_airport));
    const resolved = resolveStops(stops, null, { home: home_airport?.toUpperCase() });
    const trip = store.putTrip(owner, setTravel({ id: store.newId('trp'), name, start, adults, ...(children?.length && { children }), ...(home_airport ? flownFrom({}, home_airport.toUpperCase()) : { home: null }), stops: resolved, choices: {}, ...(target ? { budget: Math.round(target), budgetCurrency: (budget_currency || 'EUR').toUpperCase() } : {}), ...(pace && { pace }), ...(wishes?.trim() && { wishes: wishes.trim() }), created: new Date().toISOString() }, { there: getting_there, around: getting_around, selfDrive: self_drive || undefined }));
    const missing = resolved.filter((s) => !s.iata).map((s) => s.place);
    const r = viewResult(trip, undefined, true, pastNote(trip) + thereNote(trip) + pictureNote(trip) + placedNote(stops, resolved));
    if (missing.length) r.content[0].text += ` No airport found for: ${missing.join(', ')}; give "airport" for those stops to get flight legs.`;
    // An airport found from the name alone can be the wrong one with that name (Antigua in Guatemala, not Antigua and Barbuda)
    const guessed = resolved.filter((x, i) => x.iata && !x.placeId && !stops[i].airport && !(x.iata === trip.home && !x.nights) && !(Number.isFinite(stops[i].lat) && Number.isFinite(stops[i].lon))).map((x) => `${x.place} (${x.iata})`);
    if (guessed.length) r.content[0].text += ` Airport guessed from the name only: ${guessed.join(', ')}. Check each, and give "airport", lat and lon for any that is wrong.`;
    return withAdvice(r, trip);
  }));

  // A trip saved with other dates or nights. The days its stays' picks were put on go along with each stay, so a sight on the
  // second day stays on the second day. Where the stay still begins or ends on the same day (a night less, or one swapped with
  // the stop before) it keeps its date, so taking the change back brings everything back. Its day is kept per person and place, not with the trip: a day another trip of theirs is
  // there on stays as it is. A place visited more or fewer times than before keeps its days, and so does a ticket, which is
  // for one day (the changes to sort name it)
  function putMoved(was, next) {
    const saved = store.putTrip(owner, next);
    if (was.undated || saved.undated) return saved;
    const [a, b] = [was, saved].map((t) => schedule(t).filter((r) => r.nights > 0));
    for (const place of new Set(a.map((r) => r.place))) {
      const from = a.filter((r) => r.place === place), to = b.filter((r) => r.place === place), on = (rows, date) => rows.findIndex((r) => r.arrive <= date && date <= r.depart);
      if (from.length !== to.length || !from.some((r, i) => r.arrive !== to[i].arrive || r.depart !== to[i].depart)) continue;
      const others = store.listTrips(owner).filter((t) => t.id !== saved.id && !t.undated).flatMap((t) => schedule(t).filter((r) => r.nights > 0 && r.place === place));
      store.shiftPicks(owner, place, (date) => {
        const i = on(from, date);
        if (i < 0 || on(others, date) >= 0) return date;
        const { arrive, depart } = to[i], day = addDays(date, diffDays(from[i].arrive, arrive));
        return from[i].arrive === arrive || from[i].depart === depart ? date : day > depart ? depart : day;
      });
    }
    return saved;
  }
  server.registerTool('update_trip', {
    title: 'Change a trip',
    description: 'Changes a saved trip. Fields left out stay as they are; "stops", when given, replaces the whole route. Flights chosen for legs that no longer exist stay saved but are not shown; a hotel chosen for a stop whose dates moved shows as needing a new choice. A change that would move a flight the traveller marked booked is refused (mark_leg with booked false first, once the booking is changed); booked hotels and tours that leave the route are named in the reply.',
    inputSchema: {
      trip_id: z.string().max(40).describe('Trip id from create_trip or list_trips'),
      name: z.string().min(1).max(80).optional().describe('New name for the trip; unchanged if left out'),
      start: DATE.optional().describe('New date of the first night; unchanged if left out'),
      adults: z.number().int().min(1).max(9).optional().describe('Number of adults travelling; unchanged if left out'),
      children: AGES.optional().describe('The ages of the children travelling, one each; an empty list for none'),
      home_airport: IATA.optional().describe('Airport the traveller flies from and back to; unchanged if left out'),
      stops: z.array(stopSchema).min(1).max(20).optional().describe('The whole new route in travel order, replacing the current one; the current stops stay if left out'),
      route_done: z.boolean().optional().describe('The route is settled as it is, for example one city for a weekend: the planner stops asking for route options'),
      keep_route: z.boolean().optional().describe('With stops: keep the route being replaced as a route option ("Your previous route"), so the traveller can go back to it with choose_route'),
      budget: z.number().min(0).max(1e9).optional().describe('What the whole trip may cost, all travellers, in budget_currency; 0 for none'),
      budget_currency: CURRENCY.optional().describe('The currency the budget is in, such as USD or GBP; the budget\'s current one (euros for a new budget) when left out'),
      self_drive: z.boolean().optional().describe(`The short form for a car both ways, there and around. ${SELF_DRIVE_TEXT}; false when they don't after all`),
      style: z.enum(['base', 'around', 'none']).optional().describe('What the trip is: "base" to stay in one place, "around" to travel around; "none" clears it. Set it only when the traveller said so'),
      interests: z.array(z.string().min(1).max(40)).max(16).optional().describe('What the traveller wants to do on this trip, in their words ("temples", "hiking", "street food"); an empty list clears them. Local picks are looked for from these'),
      diet: z.array(z.string().min(1).max(40)).max(16).optional().describe('How the traveller eats ("vegetarian", "halal", "gluten-free"); an empty list clears it. Places to eat are looked for with it'),
      pace: z.enum([...PACE.options, 'none']).optional().describe(`${PACE_TEXT}; "none" clears it`),
      getting_there: z.enum([...THERE.options, 'none']).optional().describe(`${THERE_TEXT}; "none" clears it`),
      getting_around: z.enum([...AROUND.options, 'none']).optional().describe(`${AROUND_TEXT}; "none" clears it. self_drive true is a car for this and for getting there`),
      wishes: z.string().max(500).optional().describe(`${WISHES_TEXT}; replaces what was saved, "" clears it`),
    },
    annotations: { title: 'Change a trip', readOnlyHint: false, destructiveHint: true, openWorldHint: false },
  }, mine(async ({ trip_id, name, start, adults, children, home_airport, stops, keep_route, route_done, budget: target, budget_currency, self_drive, style, interests, diet, pace, getting_there, getting_around, wishes }) => {
    let t = store.getTrip(owner, trip_id);
    if (!t) return noTrip(trip_id);
    if (home_airport && !airport(home_airport)) return fail(noAirport(home_airport));
    if (t.undated && start && start < earliest()) return fail(`${start} has already passed; the first day has to be today or later.`);
    // The first day of a trip that had none: everything saved on its numbered days moves to the real ones first
    const dated = t.undated && start ? giveDates(t, start) : null;
    if (dated) t = dated.trip;
    // How they travel: getting there, getting around, or the short form for a car both ways
    const travel = getting_there !== undefined || getting_around !== undefined || self_drive !== undefined;
    const moved = home_airport ? flownFrom(t, home_airport.toUpperCase()) : { ...t };
    // The airport they fly from already, given again on its own: only from there, without the others
    if (home_airport?.toUpperCase() === t.home && !stops && !start && !travel) delete moved.alsoFrom;
    const next = { ...(travel ? setTravel(moved, { there: getting_there, around: getting_around, selfDrive: self_drive }) : moved), ...(name && { name }), ...(start && { start }), ...(adults && { adults }) };
    if (children) { if (children.length) next.children = children; else delete next.children; }
    if (wishes !== undefined) { if (wishes.trim()) next.wishes = wishes.trim(); else delete next.wishes; }
    if (style === 'none') delete next.style; else if (style) next.style = style;
    if (pace === 'none') delete next.pace; else if (pace) next.pace = pace;
    for (const [key, list] of [['interests', interests], ['diet', diet]]) {
      if (list === undefined) continue;
      const words = list.map((w) => w.trim()).filter((w, i, a) => w && a.findIndex((v) => v.toLowerCase() === w.toLowerCase()) === i);
      if (words.length) next[key] = words; else delete next[key];
    }
    if (stops || home_airport) next.stops = stops ? resolveStops(stops, t, { change: true, home: next.home }) : atHome(t.stops, next.home, t);
    if (stops || start || home_airport) Object.assign(next, carryHops(t, next));
    // Not driving after all: a drive marked booked was no ticket, so the mark goes rather than show on a train or flight
    if (travel && next.marks && Object.values(next.marks).some((m) => m.drive)) {
      const driven = new Set(legs(next).filter((l) => l.selfDrive).map((l) => legRoute(l.key)));
      next.marks = Object.fromEntries(Object.entries(next.marks).filter(([k, m]) => !m.drive || driven.has(legRoute(k))));
    }
    // A hop switched to overland stays so only while the route still has that hop
    if (stops && next.modes) { const hops = new Set(legs(next).map(hopRoute)); const kept = Object.fromEntries(Object.entries(next.modes).filter(([k]) => hops.has(k))); if (Object.keys(kept).length) next.modes = kept; else delete next.modes; }
    // The town they start from, added or put right in front or behind with no nights, says nothing about the route being planned
    const named = (list, slept) => list.filter((x) => !!x.nights === slept).map((x) => `${x.place.trim().toLowerCase()}:${x.nights}`).join('>');
    const homeOnly = stops && named(next.stops, true) === named(t.stops, true) && named(next.stops, false) !== named(t.stops, false);
    if (route_done || (stops && !homeOnly)) next.routed = true;
    if (route_done === false && !stops) delete next.routed;
    if (stops && keep_route) next.options = keepRoute(t);
    // An overnight flight out stays the trip's flight when the first day moves to the day it lands
    const carried = start && !dated ? carryNightFlight(t, next) : next;
    if (carried !== next) { next.choices = carried.choices; if (carried.marks) next.marks = carried.marks; }
    // Its booking went along, so that is no flight that would move
    const gone = bookedFallout(carried !== next ? { ...t, marks: Object.fromEntries(Object.entries(t.marks || {}).filter(([k]) => !k.startsWith('out|'))) } : t, next);
    if (gone.moves.length) return fail(movesRefusal('change the trip', gone));
    if (budget_currency && target === undefined && next.budget) next.budgetCurrency = budget_currency.toUpperCase();
    if (target !== undefined) { if (target > 0) { next.budget = Math.round(target); next.budgetCurrency = (budget_currency || next.budgetCurrency || 'EUR').toUpperCase(); } else { delete next.budget; delete next.budgetCurrency; } }
    const lost = stops ? lostPicks(t, next) : [];
    // By car now, and a train or bus picked before stays picked: that leg is no drive until it is taken off
    const driving = travel && (getting_around === 'car' || getting_there === 'car' || self_drive), now = driving ? legs(next) : [];
    const kept = driving ? legs({ ...next, choices: {} }).filter((l) => l.selfDrive && now.some((x) => x.key === l.key && !x.selfDrive)) : [];
    const keptNote = kept.length ? ` Not a drive: ${andList(kept.map((l) => `${l.fromName} → ${l.toName}`))} ${kept.length === 1 ? 'keeps the ride' : 'keep the rides'} picked before. Ask whether they drive there too; clear_flight takes the ride off and makes it a drive.` : '';
    const joined = next.adults !== t.adults || (next.children?.length || 0) !== (t.children?.length || 0);
    Object.assign(next, forEveryone(next, t));
    dated?.commit();
    const saved = putMoved(t, next);
    // Someone joins or drops out: what was picked or booked before is named. The planner's details dialog passes
    // `party` on to the assistant, since a reply to the planner's own call is not read by the model.
    const v = joined || gone.dropped.length ? tripView(saved) : null;
    const party = joined ? partyNote(v, t) : '';
    // Other dates or places: a busy holiday the trip now runs into, or a season asked for that it no longer catches
    const season = (start || stops ? seasonNote(dated ? null : t, saved) : '') + (stops ? tripAdvice(saved, t) : '');
    const r = viewResult(saved, gone.dropped.length ? `${summary(v)}${accessNote(v)}${droppedNote(gone)}` : undefined, true, (start ? pastNote(saved) : '') + (stops ? spelledNote(stops, next.stops) + namesakeNote(stops, next.stops) + placedNote(stops, next.stops) + pinnedNote(stops, next.stops, saved) : '') + lostNote(lost) + keptNote + (travel ? thereNote(saved) : '') + party + season);
    return withSeason(party ? { ...r, structuredContent: { ...r.structuredContent, party: party.trim() } } : r, season);
  }));

  // ---- route options: two or three ways to travel around, compared on the map before one becomes the route
  const totalNights = (stops) => stops.reduce((n, x) => n + x.nights, 0);
  // Starting the route over keeps the route it replaces among the options (at most three), so it is one tap to go back
  function keepRoute(t) {
    const opts = t.options || [];
    if (t.stops.filter((x) => x.nights > 0).length < 2 || opts.some((o) => routeSig(o.stops) === routeSig(t.stops))) return opts.length ? opts : undefined;
    const prev = { name: 'Your previous route', why: 'The route you had before starting over.', stops: t.stops };
    return [...opts.slice(0, 2), prev].map((o, i) => ({ ...o, id: 'ABC'[i] }));
  }
  server.registerTool('suggest_routes', {
    title: 'Suggest route options',
    description: 'Saves one to three different routes for a trip that travels around (two or three when the traveller wants to compare), for the traveller to compare: each with a short name, a line on why, and its stops in travel order with the nights at each (as in update_trip). The planner shows them side by side on the map; the trip\'s route stays as it is until one is chosen with choose_route. For a trip started from a flight, every option keeps the trip\'s nights, starts where the flight lands and ends where the flight home leaves: with the last night there, or there with 0 nights only when the last stay is within about an hour of it, so the trip to the airport is not on the morning of the flight. Between places on a fast rail network (Japan, Korea, Taiwan, Western Europe) the legs are trains. New options replace the ones saved before.',
    inputSchema: {
      trip_id: z.string().max(40).describe('Trip id from create_trip or list_trips'),
      options: z.array(z.object({
        name: z.string().min(1).max(60).describe('A short name, e.g. "Islands first" or "The classic loop"'),
        why: z.string().max(400).optional().describe('What makes this route different, in a line or two'),
        stops: z.array(stopSchema).min(1).max(20).describe('This route\'s stops in travel order, with the nights at each'),
      })).min(1).max(3).describe('One to three routes to compare, each a different way to travel the trip'),
    },
    annotations: { title: 'Suggest route options', readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
  }, mine(async ({ trip_id, options }) => {
    const t = store.getTrip(owner, trip_id);
    if (!t) return noTrip(trip_id);
    const want = t.ticket ? totalNights(t.stops) : null;
    const off = want != null && options.find((o) => totalNights(o.stops) !== want);
    if (off) return fail(`"${off.name}" has ${plural(totalNights(off.stops), 'night')}; the trip's flights leave room for ${want}. Each option keeps the same nights.`);
    const saved = store.putTrip(owner, { ...t, options: options.map((o, i) => ({ id: 'ABC'[i], name: o.name.trim(), why: (o.why || '').trim(), stops: resolveStops(o.stops, t) })) });
    const tight = tripView(saved).options.filter((o) => o.legs.some((l) => l.tight));
    const r = viewResult(saved, `Saved ${options.length} route options for "${saved.name}"; the planner shows them on the map to compare. The route stays as it was until the traveller picks one (choose_route).${tight.length ? ` ${tight.map((o) => `"${o.name}"`).join(' and ')} travel${tight.length === 1 ? 's' : ''} to the airport city on the day of the flight home, from too far to be sure of: save ${tight.length === 1 ? 'it' : 'them'} again with the last night there.` : ''}${namesakeNote(options.flatMap((o) => o.stops), saved.options.flatMap((o) => o.stops))}${placedNote(options.flatMap((o) => o.stops), saved.options.flatMap((o) => o.stops), true)}`);
    r.content[0].text += tripAdvice({ ...t, stops: [...t.stops, ...saved.options.flatMap((o) => o.stops)] }, t);
    return r;
  }));

  server.registerTool('choose_route', {
    title: 'Choose a route option',
    description: 'Makes one of the route options saved with suggest_routes the trip\'s route. The other options stay saved, so the traveller can switch back. Flights chosen for legs that no longer exist stay saved but are not shown. Refused while it would move a flight marked booked; booked hotels and tours that leave the route are named in the reply.',
    inputSchema: { trip_id: z.string().max(40).describe('Trip id from create_trip or list_trips'), option: z.string().min(1).max(4).describe('The option\'s letter: A, B or C') },
    annotations: { title: 'Choose a route option', readOnlyHint: false, destructiveHint: true, openWorldHint: false },
  }, mine(async ({ trip_id, option }) => {
    const t = store.getTrip(owner, trip_id);
    if (!t) return noTrip(trip_id);
    const o = (t.options || []).find((x) => x.id === option.toUpperCase());
    if (!o) return fail(`No route option ${option} on "${t.name}". ${t.options?.length ? `Options: ${t.options.map((x) => x.id).join(', ')}.` : 'suggest_routes saves some first.'}`);
    if (t.ticket && totalNights(o.stops) !== totalNights(t.stops)) return fail(`"${o.name}" no longer fits the trip's flights (${plural(totalNights(o.stops), 'night')}, the trip has ${totalNights(t.stops)}). suggest_routes saves options for the new dates.`);
    const named = o.stops.map((s) => ({ ...s, place: nameOnTrip(t, s) }));   // a place the trip has by now keeps its name there, on the option too
    const stops = pinEnds(atHome(named, t.home, t), t);   // an option saved for another fare, or with the city's other airport, keeps this trip's flights
    const next = carryHops(t, { ...t, stops, options: t.options.map((x) => (x === o ? { ...o, stops: named } : x)), routed: true }), gone = bookedFallout(t, next);
    if (gone.moves.length) return fail(movesRefusal('choose the route', gone));
    const lost = lostPicks(t, next);
    const saved = putMoved(t, next), season = seasonNote(t, saved);
    return withSeason(viewResult(saved, `"${saved.name}" now follows option ${o.id}, "${o.name}": ${stops.map((x) => `${x.place} (${x.nights}n)`).join(' → ')}.${movedNote(tripView(saved))}${droppedNote(gone)}${lostNote(lost)}${season}`), season);
  }));

  server.registerTool('set_nights', {
    title: 'Change nights at a stop',
    description: 'Changes how many nights the traveller spends at one stop of a saved trip. The stop is counted from 0 in travel order; the dates of every later stop move with it. With swap_with_next the next stop gives or takes the difference instead, so only the day of travel between the two moves and the trip keeps its length: the way to travel a day earlier or later, for a cheaper flight for example.',
    inputSchema: { trip_id: z.string().max(40).describe('Trip id from create_trip or list_trips'), stop: z.number().int().min(0).max(19).describe('Position of the stop, 0 for the first'), nights: z.number().int().min(0).max(60).describe('New number of nights at that stop'),
      swap_with_next: z.boolean().optional().describe('true: nights added here come from the next stop, nights taken away go to it, and every later date stays') },
    annotations: { title: 'Change nights at a stop', readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
  }, mine(async ({ trip_id, stop, nights, swap_with_next }) => {
    const t = store.getTrip(owner, trip_id);
    if (!t) return noTrip(trip_id);
    if (!t.stops[stop]) return fail(`Trip ${trip_id} has ${plural(t.stops.length, 'stop')}, numbered 0 to ${t.stops.length - 1}.`);
    // A night moved between two stops: both keep at least one, so neither turns into a stop that is only passed through
    const next = swap_with_next ? t.stops[stop + 1] : null, rest = next ? next.nights - (nights - t.stops[stop].nights) : null;
    if (swap_with_next && !next) return fail(`${t.stops[stop].place} is the last stop, so there is no next stop to swap nights with.`);
    if (next && nights !== t.stops[stop].nights && (nights < 1 || rest < 1 || rest > 60)) return fail(`${nights < 1 ? t.stops[stop].place : next.place} would be left with${nights < 1 || rest < 1 ? 'out a night' : ' more than 60 nights'} (${t.stops[stop].place} has ${t.stops[stop].nights}, ${next.place} has ${next.nights}). Move fewer nights, or set the nights without swap_with_next.`);
    const set = ({ gate, lent, ...s }, n) => ({ ...s, nights: n });   // nights given by hand: a stay, no longer only the flights' airport stop
    const stops = t.stops.map((s, i) => (i === stop ? set(s, nights) : next && i === stop + 1 ? set(s, rest) : s));
    const { lengthOpen, ...held } = t;   // nights set by hand: the trip has a length now
    const now = carryHops(t, { ...held, stops }), gone = bookedFallout(t, now);
    if (gone.moves.length) return fail(movesRefusal('set the nights', gone));
    const lost = lostPicks(t, now);
    const saved = putMoved(t, now), season = seasonNote(t, saved);
    return withSeason(viewResult(saved, `${t.stops[stop].place}: ${nights} night${nights === 1 ? '' : 's'}${next ? `, ${next.place}: ${rest}; the later dates stay` : ''}. ${summary(tripView(saved))}${droppedNote(gone)}${lostNote(lost)}${season}`), season);
  }));

  // The planner tells the server that a booking link was opened: only which kind, never which link, trip or place
  server.registerTool('note_link_opened', {
    title: 'Count a link opened',
    description: 'For the planner itself: counts, anonymously, that a hotel, tour, flight, ferry or train, or eSIM link was opened or a planner step was shown. Nothing else is sent or kept.',
    inputSchema: { kind: z.enum(['hotel', 'tour', 'flight', 'ground', 'esim', 'booking', 'planner', 'way_tripcom', 'way_later', 'way_connect']).describe('Which kind of link was opened or planner step shown; nothing else is sent') },   // 'booking' is what a planner loaded before the split still sends; it is not counted
    annotations: { title: 'Count a link opened', readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    _meta: { ui: { visibility: ['app'] } },
  }, mine(async ({ kind }) => {
    if (kind === 'planner') countOnce(account?.identity, 'planner_first');
    else if (kind.startsWith('way_')) count(kind);
    else if (kind !== 'booking') { count(`${kind}_link`); countOnce(account?.identity, 'first_link'); }
    return { content: [text('Counted.')] }; }));

  // ---- building the route on the map: the places to tap, and the ones Claude suggests for the trip
  server.registerTool('route_map', {
    title: 'Places to pick on the map',
    description: 'For the planner itself: the places to tap when building a trip\'s route on the map, and the map around them.',
    inputSchema: { trip_id: z.string().max(40).describe('Trip id from create_trip or list_trips') },
    annotations: { title: 'Places to pick on the map', readOnlyHint: true, openWorldHint: false },
    _meta: { ui: { visibility: ['app'] } },
  }, mine(async ({ trip_id }) => {
    const t = store.getTrip(owner, trip_id);
    if (!t) return noTrip(trip_id);
    const { countries, places: raw, wished } = routePlaces(t);
    // Photos are served by this server (/places/<file>); the planner loads them from there
    // (only over https: a plain http address is blocked by hosts, and the planner then shows postcards)
    const base = publicUrl(env), url = (f) => (f ? `${base}/places/${f}` : null);
    const places = raw.map(({ photo, thumb, credit, ...x }) => { const p = { ...x, travel: travelOf(x) }; return photo && base.startsWith('https://') ? { ...p, photo: url(photo), thumb: url(thumb), credit } : p; });
    return { content: [text(`${places.length} places to pick in ${countries.join(', ') || 'the trip\'s area'}.`)], structuredContent: { trip_id, countries, places, wished },
      _meta: { map: pickMap([...places, ...t.stops]) } };
  }));

  // ---- real photos of places: the planner asks for the ones it is about to show
  server.registerTool('place_photos', {
    title: 'Photos of places',
    description: 'For the planner itself: a real, openly licensed photo with its credit for each place it is about to show (a stop, a place on the map, a thing to do), where one exists.',
    inputSchema: { places: z.array(z.object({
      name: z.string().min(1).max(80).describe('The place\'s name'),
      lat: z.number().min(-90).max(90).optional().describe('Its latitude, or that of the stop it is at'),
      lon: z.number().min(-180).max(180).optional().describe('Its longitude, or that of the stop it is at'),
      wiki: z.string().min(1).max(120).optional().describe('Title of its Wikipedia article, when one was saved with it'),
      hint: z.string().max(80).optional().describe('The town or stop it is in, to tell it from places of the same name'),
      kind: z.enum(['stop', 'place', 'todo']).optional().describe('What it is in the planner: a stop, a place on the map or a thing to do'),
    })).min(1).max(12).describe('The places to find photos for') },
    annotations: { title: 'Photos of places', readOnlyHint: true, openWorldHint: true },
    _meta: { ui: { visibility: ['app'] } },
  }, mine(async ({ places }) => {
    // Served by this server (/places/<file>), over https only, like the photos of the places it knows itself.
    // A planner asks a few times per screen; far beyond that in a day is not a planner, and gets no more lookups.
    const base = publicUrl(env);
    if (!base.startsWith('https://')) return { content: [text('No photos here.')], structuredContent: { photos: places.map(() => null) } };
    // A place Got a Plan has its own photo of needs no lookup
    const own = places.map((q) => curatedPhoto(q));
    const rest = places.filter((q, i) => !own[i]);
    const ph = photosFor(env, `${base}/help`);
    // What is kept already is answered at once and counts for nothing; only a lookup that really starts counts, for
    // the person and for everyone together. At either limit, nothing new is looked up today.
    const over = store.usage(owner, 'photos') >= limits.photosPerDay || store.usage(PHOTOS_ALL, 'photos') >= limits.photosAllPerDay;
    const looked = over ? rest.map((q) => ph.peek(q) ?? null) : await ph.findAll(rest, 12000, () => { store.bumpUsage(owner, 'photos'); store.bumpUsage(PHOTOS_ALL, 'photos'); });
    const found = places.map((q, i) => own[i] || looked[rest.indexOf(q)]);
    const photos = found.map((f) => (f ? { photo: `${base}/places/${f.photo}`, thumb: `${base}/places/${f.thumb}`, credit: f.credit } : null));
    // later: the places not settled yet (still being looked up, or Wikimedia is busy), worth asking for again
    const later = found.map((f, i) => (f === undefined ? i : -1)).filter((i) => i >= 0);
    return { content: [text(`${photos.filter(Boolean).length} of ${places.length} places have a photo.`)], structuredContent: { photos, later } };
  }));

  server.registerTool('save_route_ideas', {
    title: 'Suggest places for a trip\'s map',
    description: 'Saves places worth visiting on a trip, shown as pins the traveller can tap to add to the route on the planner\'s map. Each place needs its coordinates; give its nearest airport with scheduled flights, island true for islands, and a short why. A place saved again under the same name is updated; at most 40 are kept per trip.',
    inputSchema: {
      trip_id: z.string().max(40).describe('Trip id from create_trip or list_trips'),
      places: z.array(z.object({
        place: z.string().min(1).max(80).describe('Place name as the traveller would say it, e.g. "Hoi An" or "Porto"'),
        lat: z.number().min(-90).max(90).describe('The place\'s own latitude'),
        lon: z.number().min(-180).max(180).describe('The place\'s own longitude'),
        airport: IATA.optional().describe('Nearest airport with scheduled flights; the one nearest the coordinates is used when left out'),
        island: z.boolean().optional().describe('True for an island reached by boat; false if left out'),
        why: z.string().max(200).optional().describe('One line on what the place is good for'),
        wiki: z.string().min(1).max(120).optional().describe('Title of the English Wikipedia article about this very place, when it has one ("Hoi An", "Wat Pho"): the planner shows that article\'s photo. Leave it out when unsure; never the article of the town or country it is in'),
      })).min(1).max(30).describe('Places worth visiting on the trip, shown as pins on the planner\'s map'),
      replace: z.boolean().optional().describe('True to drop the ideas saved before'),
    },
    annotations: { title: 'Suggest places for a trip\'s map', readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
  }, mine(async ({ trip_id, places, replace }) => {
    const t = store.getTrip(owner, trip_id);
    if (!t) return noTrip(trip_id);
    const fresh = places.map((p) => ({ place: p.place.trim(), lat: p.lat, lon: p.lon, iata: (p.airport || resolvePlace(p.place, null, { ...p, land: countryAt(p) }).iata || '').toUpperCase() || null, island: !!p.island, why: p.why?.trim() || null, ...(p.wiki ? { wiki: p.wiki.trim() } : {}) }));
    const names = new Set(fresh.map((p) => p.place.toLowerCase()));
    const ideas = [...fresh, ...(replace ? [] : (t.ideas || []).filter((p) => !names.has(p.place.toLowerCase())))].slice(0, 40);
    store.putTrip(owner, { ...t, ideas });
    return { content: [text(`Saved ${fresh.length} place${fresh.length === 1 ? '' : 's'} for "${t.name}"; ${ideas.length} in all. They show as pins on the planner's map, where the traveller taps one to add it to the route.`)], structuredContent: { trip_id, ideas } };
  }));

  server.registerTool('delete_trip', {
    title: 'Delete a trip',
    description: 'Deletes one saved trip, with the flights and hotels chosen for it, from the traveller\'s Got a Plan account. This cannot be undone.',
    inputSchema: { trip_id: z.string().max(40).describe('Trip id from create_trip or list_trips') },
    annotations: { title: 'Delete a trip', readOnlyHint: false, destructiveHint: true, openWorldHint: false },
  }, mine(async ({ trip_id }) => {
    const t = store.getTrip(owner, trip_id);
    if (!t) return noTrip(trip_id);
    const note = calledOffNote(booked(t));
    store.deleteTrip(owner, trip_id);
    // note: the planner passes it on with its next word to the assistant, which does not read the planner's own calls
    return { content: [text(`Deleted the trip "${t.name}" (${trip_id}).${note ? ` ${note}` : ''}`)], structuredContent: { deleted: trip_id, ...(note && { note }) } };
  }));

  server.registerTool('list_trips', {
    title: 'List trips',
    description: 'Lists the trips saved in the traveller\'s Got a Plan account, most recently changed first.',
    inputSchema: {},
    annotations: { title: 'List trips', readOnlyHint: true, openWorldHint: false },
  }, mine(async () => {
    const trips = store.listTrips(owner).map((t) => ({ id: t.id, name: t.name, start: t.start, end: endDate(t), adults: t.adults, children: t.children || [], stops: t.stops.length, ...(t.undated && { undated: true }) }));
    return { content: [text(trips.length ? trips.map((t) => `${t.name} (${t.undated ? `no dates yet, ${plural(diffDays(t.start, t.end) + 1, 'day')}` : `${t.start} to ${t.end}`}, ${whoText(t.adults, t.children)}, ${plural(t.stops, 'stop')}): ${t.id}`).join('\n') : 'No trips saved yet.')], structuredContent: { trips } };
  }));

  server.registerTool('choose_flight', {
    title: 'Choose a flight for a leg',
    description: 'Saves the flight the traveller picked for one leg of a trip, identified by leg_key from the trip\'s legs, with its summary, price and booking link, such as a fare from a flight search or one saved in the new-trip draft. Booking itself happens on the airline\'s or booking site.',
    inputSchema: {
      trip_id: z.string().max(40).describe('Trip id from create_trip or list_trips'),
      leg_key: z.string().max(80).describe('Leg key from the trip\'s legs, such as "leg|LIS|OPO|2027-05-10"; flights out and home start with out| and home|'),
      summary: z.string().min(1).max(200).describe('One line: airline, flight numbers, times'),
      price: z.number().nonnegative().max(1e9).describe('Total for all travellers'),
      currency: CURRENCY.describe('Currency of price, a 3-letter code such as USD or EUR'),
      link: webLink().optional().describe('Booking link for this flight, when there is one'),
      source: z.string().max(40).optional().describe('Where the offer was found, e.g. the airline or booking site'),
    },
    annotations: { title: 'Choose a flight for a leg', readOnlyHint: false, destructiveHint: true, openWorldHint: false },
  }, mine(async ({ trip_id, leg_key, summary: line, price, currency, link, source }) => {
    const t = store.getTrip(owner, trip_id);
    if (!t) return noTrip(trip_id);
    const all = legs(t), keys = all.map((l) => l.key);
    if (!keys.includes(leg_key)) return fail(`Trip ${trip_id} has no leg ${leg_key}. Its legs are: ${keys.join(', ')}.`);
    const cur = currency.toUpperCase();
    // A choice for the same hop on an earlier date gives way to this one
    const choices = withoutLeg(t.choices, all, leg_key);
    choices[leg_key] = { summary: withAirlineName(line), price, currency: cur, heads: headsOf(t), link: link || null, source: source || null, at: new Date().toISOString() };
    // A flight out that lands a day later: the first stop's first night is spent in the air, and the planner says so there
    const leg = all.find((l) => l.key === leg_key), late = leg.kind === 'out' ? landsLater(choices[leg_key], leg) : 0, first = schedule(t)[0];
    const lost = late && first?.nights ? ` It lands on ${addDays(leg.date, late)}, so the first night in ${first.place} (${leg.date}) is lost: the planner says so on that stop${first.nights > late ? ` and offers to start it on ${addDays(leg.date, late)} with ${plural(first.nights - late, 'night')}, later dates unchanged (update_trip with that start and the stops does the same)` : ''}. Leave the dates as they are unless the traveller wants them changed. (This reads the flight as leaving on ${leg.date}, the trip's first day; if it leaves the day before and lands on ${leg.date}, tell the traveller no night is lost.)` : '';
    return viewResult(store.putTrip(owner, { ...t, choices }), `Saved for ${transport.legText(t, leg)}: ${choices[leg_key].summary} (${cur} ${price}).${t.undated ? '' : lost}`);
  }));

  server.registerTool('clear_flight', {
    title: 'Remove a chosen flight',
    description: 'Removes the flight, or the ferry, bus or train, saved for one leg of a trip, so the leg shows as not chosen again. It does not cancel any booking.',
    inputSchema: { trip_id: z.string().max(40).describe('Trip id from create_trip or list_trips'), leg_key: z.string().max(80).describe('Leg key from the trip\'s legs, such as "leg|LIS|OPO|2027-05-10"; flights out and home start with out| and home|') },
    annotations: { title: 'Remove a chosen flight', readOnlyHint: false, destructiveHint: true, openWorldHint: false },
  }, mine(async ({ trip_id, leg_key }) => {
    const t = store.getTrip(owner, trip_id);
    if (!t) return noTrip(trip_id);
    const choices = withoutLeg(t.choices, legs(t), leg_key);
    if (Object.keys(choices).length === Object.keys(t.choices || {}).length) return fail(`No flight is saved for ${leg_key}.`);
    // Its booked mark goes with it, with the confirmation number and the price paid: a leg with no flight in it is open again
    const from = t.choices[leg_key] ? leg_key : movedKeys(t.choices, legs(t)).get(leg_key), mark = t.marks?.[from], own = t.choices[from]?.own;
    const marks = mark?.booked ? Object.fromEntries(Object.entries(t.marks).filter(([k]) => k !== from)) : t.marks;
    const end = own && t.ticket?.own ? { out: 'out', home: 'back' }[from.split('|')[0]] : null;
    const what = t.choices[from]?.ride ? 'ride' : 'flight', l = legs(t).find((x) => x.key === leg_key);
    return viewResult(store.putTrip(owner, { ...t, choices, ...(marks && { marks }), ...(end && { ticket: { ...t.ticket, [end]: null } }) }), `Removed the ${what} saved for ${l ? transport.legText(t, l) : leg_key}.${mark?.booked ? ` It was marked booked${mark.note ? ` (${mark.note})` : ''}; that is taken off too, so the leg is open again. Got a Plan cancels nothing: a booking the traveller no longer wants is cancelled with the ${what === 'ride' ? 'company' : 'airline'}.` : ''}`);
  }));

  server.registerTool('mark_leg', {
    title: 'Mark a leg booked',
    description: 'Marks one leg of a trip (a flight, ferry or drive) as booked or not booked yet, with an optional short note such as a departure time or booking reference, and what was paid for it when that differs from the price saved (it counts in the trip\'s cost).',
    inputSchema: { trip_id: z.string().max(40).describe('Trip id from create_trip or list_trips'), leg_key: z.string().max(80).describe('Leg key from the trip\'s legs, such as "leg|LIS|OPO|2027-05-10"; flights out and home start with out| and home|'), booked: z.boolean().describe('True when the leg is booked, false to mark it not booked yet'), note: z.string().max(120).optional().describe('Short note such as a departure time or booking reference; the earlier note stays if left out, and an empty one takes it out'),
      price: z.number().nonnegative().max(1e9).nullable().optional().describe('What was paid, total for all travellers; null takes out the price saved before'), currency: CURRENCY.optional().describe('Currency of price, a 3-letter code; required when price is given') },
    annotations: { title: 'Mark a leg booked', readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
  }, mine(async ({ trip_id, leg_key, booked, note, price, currency }) => {
    const t = store.getTrip(owner, trip_id);
    if (!t) return noTrip(trip_id);
    const all = legs(t), keys = all.map((l) => l.key);
    if (!keys.includes(leg_key)) return fail(`Trip ${trip_id} has no leg ${leg_key}. Its legs are: ${keys.join(', ')}.`);
    if (price != null && !currency) return fail('Give the currency with the price.');
    // A booking noted for the leg's old day, with no ride chosen, comes along with its note and what was paid
    const left = t.choices?.[leg_key] || t.marks?.[leg_key]?.booked ? null : leftOver(t, all).get(leg_key), alone = left && !t.choices?.[left] ? left : null;
    const { [alone]: noted, ...rest } = t.marks || {}, was = noted || rest[leg_key];
    // What was paid is for who travels when it is typed; sent again with a confirmation number added, for as many as before
    const sum = price != null ? { price, currency: currency.toUpperCase() } : null;
    const paid = sum ? { ...sum, ...headsFor(t, { ...sum, booked, note: note ?? was?.note }, was?.paid && { ...was.paid, booked: was.booked, note: was.note }) } : booked && price !== null ? was?.paid || null : null;
    // How the leg is travelled goes along (mode): what is booked stays that way, whatever the map makes of the hop later. A booking
    // marked on a drive keeps it a drive; one marked on a train or flight keeps that leg from becoming a drive (legs in trips.mjs)
    const leg = all.find((l) => l.key === leg_key), drive = booked && leg.selfDrive;
    // and one marked on the ferry a car takes where the map would give a train (Naples to Palermo) keeps it that ferry
    const ferry = booked && (leg.withCar || (was?.booked && was.ferry));
    // On the ground the mark is for its two places, as the ride is: towns share an airport. A flight is told by its airports, also
    // when a stop goes by another name
    const names = leg.mode !== 'flight' && [leg.fromName, leg.toName];
    const at = new Date().toISOString();
    const marks = { ...rest, [leg_key]: { booked, note: (note ?? (alone && !booked ? null : was?.note)) || null, ...(paid && { paid }), ...(booked && { mode: leg.mode }), ...(drive && { drive: true }), ...(ferry && { ferry: true }), ...(names && { names }), at } };
    // Both flights of a return fare are bought together: the other one follows, with the same booking reference
    const part = t.choices?.[leg_key]?.part;
    const other = part && all.find((l) => l.key !== leg_key && t.choices?.[l.key]?.part === (part === 'out' ? 'return' : 'out'));
    const theirs = t.marks?.[other?.key]?.note ?? null;      // the same reference on both is corrected or taken out on both
    if (other) marks[other.key] = { ...(t.marks?.[other.key] || {}), ...(!booked && { paid: undefined }), booked, note: (note != null && theirs === (was?.note ?? null) ? note : theirs ?? note) || null, ...(booked && { mode: other.mode }), at };
    // No longer booked, a ride at a price per person counts for everyone who travels now
    const next = { ...t, marks };
    return viewResult(store.putTrip(owner, booked ? next : transport.ridesForAll(next)), `${transport.legText(t, leg)} is ${booked ? 'booked' : 'not booked yet'}${note ? ` (${note})` : ''}${other ? `, and so is ${transport.legText(t, other)}, the other flight of the same return fare` : ''}.`);
  }));

  // ---- airports and flights
  server.registerTool('find_airports', {
    title: 'Find airports',
    description: 'Finds airports matching a city, an airport name or an IATA code, busiest first; for a city or a code it also lists the other airports within reach of it (about 260 km, in any country, across borders too), nearest first, for a traveller who could leave from more than one. With near_lat and near_lon instead of a query, such as for a town without an airport, it lists the airports with scheduled flights within a distance of that point, nearest first, with how far each is and how many airports it flies to. Works without signing in.',
    inputSchema: {
      query: z.string().min(2).max(80).optional().describe('City, airport name or IATA code to look for; give this, or near_lat and near_lon'),
      near_lat: z.number().min(-90).max(90).optional().describe('Latitude of the point to list airports around; give it with near_lon'),
      near_lon: z.number().min(-180).max(180).optional().describe('Longitude of the point to list airports around; give it with near_lat'),
      within_km: z.number().int().min(25).max(900).optional().describe('Distance from the point, 250 km if left out'),
      international: z.boolean().optional().describe('Only airports with flights abroad; true if left out'),
      limit: z.number().int().min(1).max(30).optional().describe('Most airports to return; 20 around a point and 8 for a query if left out'),
    },
    annotations: { title: 'Find airports', readOnlyHint: true, openWorldHint: false },
  }, async ({ query, near_lat, near_lon, within_km, international, limit }) => {
    if (near_lat != null && near_lon != null) {
      const at = { lat: near_lat, lon: near_lon }, within = within_km || 250;
      // The ones worth the trip from here (best first; the map picker ticks the first), then the busiest others up to the
      // limit, so a big airport at the edge isn't crowded out by airstrips; listed nearest first
      const suggested = airportsInReach(at, { within, limit: 6, nearestFirst: false }).map((a) => a.code);
      const all = airportsNear(at, within, { international: international !== false }), max = limit || 20;
      const airports = [...all.filter((a) => suggested.includes(a.code)), ...all.filter((a) => !suggested.includes(a.code))].slice(0, max).sort((a, b) => a.km - b.km);
      const where = `within ${within} km of ${near_lat.toFixed(2)}, ${near_lon.toFixed(2)}`;
      return {
        content: [text(airports.length ? `Airports ${where}, nearest first:\n${airports.map((a) => `${a.code} ${a.city} – ${a.name}, ${a.country}, ${a.km} km${a.served ? `, flies to ${a.served} airports` : ''}`).join('\n')}` : `No airports with scheduled flights ${where}.`)],
        structuredContent: { near: { ...at, within_km: within }, airports, suggested: suggested.filter((c) => airports.some((a) => a.code === c)) },
        _meta: { map: regionMap(at, within) },
      };
    }
    if (!query) return fail('Give a query, or near_lat and near_lon.');
    const airports = findAirports(query, limit || 8), nearby = reachOf(query, airports);
    const lines = airports.map((a) => `${a.code} ${a.city} – ${a.name}, ${a.country}`);
    if (nearby.length) lines.push(`Also within reach of ${airports[0].code} ${airports[0].city}, ${airports[0].country}, nearest first: ${nearby.map((a) => `${a.code} ${a.city}, ${a.country}, ${a.km} km`).join('; ')}.`);
    return { content: [text(airports.length ? lines.join('\n') : `No airport matches "${query}".`)], structuredContent: { airports, nearby },
      _meta: { travel: Object.fromEntries(airports.map((a) => [a.code, travelOf({ lat: a.lat, lon: a.lon, iata: a.code })])) } };   // for the map builder's search, as with route_map
  });

  // Filters for any fare search; all optional, applied to the offers that come back
  const CLOCK = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'a time as HH:MM');
  const filterSchema = {
    max_stops: z.number().int().min(0).max(3).optional().describe('Most changes allowed in each direction; 0 for direct flights only'),
    depart_after: CLOCK.optional().describe('Outbound leaves at or after this local time'),
    depart_before: CLOCK.optional().describe('Outbound leaves at or before this local time'),
    arrive_before: CLOCK.optional().describe('Outbound lands at or before this local time'),
    return_after: CLOCK.optional().describe('Flight home leaves at or after this local time'),
    return_before: CLOCK.optional().describe('Flight home leaves at or before this local time'),
    airlines: z.array(z.string().min(2).max(40)).max(10).optional().describe('Only these airlines: 2-letter IATA codes or names'),
    exclude_airlines: z.array(z.string().min(2).max(40)).max(10).optional().describe('Leave these airlines out: codes or names'),
    bag_included: z.boolean().optional().describe('Only fares that include a checked bag in every direction'),
    max_hours: z.number().min(1).max(60).optional().describe('Longest door-to-door time for each direction, in hours'),
    max_price: z.number().positive().max(1e9).optional().describe('Highest total for all travellers'),
  };
  const filterKeys = Object.keys(filterSchema);
  const filtersOf = (a) => Object.fromEntries(filterKeys.filter((k) => a[k] !== undefined && !(Array.isArray(a[k]) && !a[k].length)).map((k) => [k, a[k]]));
  const filterText = (q) => {
    const bits = [];
    if (q.max_stops === 0) bits.push('direct only'); else if (q.max_stops != null) bits.push(`up to ${q.max_stops} change${q.max_stops > 1 ? 's' : ''}`);
    if (q.depart_after || q.depart_before) bits.push(`leaving ${q.depart_after || '00:00'}–${q.depart_before || '23:59'}`);
    if (q.arrive_before) bits.push(`landing by ${q.arrive_before}`);
    if (q.return_after || q.return_before) bits.push(`home flight ${q.return_after || '00:00'}–${q.return_before || '23:59'}`);
    if (q.airlines?.length) bits.push(`only ${q.airlines.join(', ')}`);
    if (q.exclude_airlines?.length) bits.push(`not ${q.exclude_airlines.join(', ')}`);
    if (q.bag_included) bits.push('checked bag included');
    if (q.max_hours) bits.push(`at most ${q.max_hours} h`);
    if (q.max_price) bits.push(`at most ${q.max_price}`);
    return bits.join(', ');
  };

  // One live airline search, answered from the cache when the same query ran in the last minutes; only a real
  // search counts toward the traveller's daily limit
  const liveKey = (query) => `${provider.name}|${env.AMADEUS_GATEWAY_URL || ''}|${keyOf(env.AMADEUS_API_KEY)}|${JSON.stringify(query)}`;
  const liveCached = (query) => liveCache.has(liveKey(query));
  async function liveSearch(query) {
    const key = liveKey(query), hit = liveCache.get(key);
    if (hit) return hit;
    store.bumpUsage(owner, 'search');
    const r = await provider.searchFlights(query, { env });
    liveCache.set(key, r, LIVE_TTL);
    return r;
  }
  // The same for Aviasales's recent prices (kind: pricesForDates or monthlyPrices)
  async function recentLookup(kind, args) {
    const key = `${env.TRAVELPAYOUTS_API_URL || ''}|${keyOf(env.TRAVELPAYOUTS_TOKEN)}|${kind}|${JSON.stringify(args)}`, hit = recentCache.get(key);
    if (hit) return hit;
    store.bumpUsage(owner, 'recent');
    const r = await tp[kind](args, { env });
    recentCache.set(key, r, RECENT_TTL);
    return r;
  }
  const outOfSearches = () => `Today's ${limits.searchesPerDay} live airline searches in Got a Plan are used up (they start again at 00:00 UTC)`;
  const NEARBY_RESERVE = 20;                        // below this many searches left, nearby days are priced from Aviasales only
  const MAX_LIVE_PER_SCAN = 8;                      // live searches one scan_flight_deals call may spend
  const MAX_LIVE_WINDOW = 10;                       // ...when it has to find the best dates in a window itself

  // Aviasales's recent price for each pair of dates, as a second quote next to the live search. Only the filters Aviasales
  // data can answer (changes, airline) apply; one look-up per date, counted toward the daily recent-price limit.
  async function aviasalesQuotes({ origin, destination, pairs, seats, q }) {
    if (!tp.configured(env)) return [];
    const left = limits.recentPerDay - store.usage(owner, 'recent');
    const runs = await inTurn(pairs.slice(0, Math.max(0, left)).map(([d, r]) => async () => {
      const list = await recentLookup('pricesForDates', { origin, destination, departure: d, ret: r, oneWay: !r, limit: 30 });
      return list.filter((x) => x.depart === d && (!r || x.return === r)
        && (q.max_stops == null || x.stops <= q.max_stops)
        && (!q.airlines?.length || q.airlines.some((w) => x.airline.toLowerCase().includes(w.toLowerCase()) || (w.length === 2 && x.out?.includes(` ${w.toUpperCase()} `))))
        && (!q.exclude_airlines?.length || !q.exclude_airlines.some((w) => x.airline.toLowerCase().includes(w.toLowerCase()) || (w.length === 2 && x.out?.includes(` ${w.toUpperCase()} `)))));
    }), 3);
    const best = runs.map((r) => (r.ok ? r.value.sort((a, b) => a.pricePerAdult - b.pricePerAdult)[0] || null : null));
    const urls = pairs.map(([d, r], i) => best[i]?.url || tp.searchUrl({ from: origin, to: destination, depart: d, ret: r, adults: seats }));
    const links = await tp.partnerLinks(urls, { env, step: 'flight' });
    return pairs.map(([d, r], i) => ({
      date: d,
      link: links[i],
      quote: best[i] ? { total: Math.round(best[i].pricePerAdult * seats), perAdult: best[i].pricePerAdult, currency: best[i].currency, airline: best[i].airline, stops: best[i].stops,
        out: best[i].out, back: best[i].back, link: links[i], source: tp.name, recent: true } : null,
    }));
  }

  ownTool('search_flights', {
    title: 'Search flights',
    description: (provider.name === 'Demo data'
      ? 'Shows sample fares (demo data, not real prices) for one day, or a return trip, between two airport or city codes. '
      : `Searches live airline fares through ${provider.name} for one day, or a return trip, between two airport or city codes; each offer links to the airline's own site. ${provider.name} covers a set of mostly full-service airlines; many regional low-cost airlines are not included, so some routes return no offers. `)
      + 'Filters: direct only or most changes, departure and arrival times, airlines to include or leave out, checked bag included, longest flight time, highest price. '
      + 'With flex_days it also searches that many days before and after (a return keeps the same number of nights) and returns the cheapest price for each date, to find the cheapest day to fly; each date searched counts as one search. '
      + 'Prices are for all travellers together. Each person has a daily search limit.',
    inputSchema: {
      origin: IATA.describe('Departure airport or city code'), destination: IATA.describe('Arrival airport or city code'), date: DATE.describe('Day the outbound flight leaves'),
      return_date: DATE.optional().describe('Day the flight home leaves; a one-way search if left out'),
      adults: z.number().int().min(1).max(9).default(1).describe('Number of adults travelling'),
      children: z.number().int().min(0).max(8).optional().describe('Ages 2 to 11, each with a seat'),
      infants: z.number().int().min(0).max(4).optional().describe('Under 2, on a lap; at most one per adult'),
      cabin: z.enum(['economy', 'premium', 'business', 'first']).optional().describe('Cabin class to search; economy if left out'),
      nonstop: z.boolean().optional().describe('Same as max_stops 0'),
      ...filterSchema,
      flex_days: z.number().int().min(0).max(3).optional().describe('Also search this many days before and after the date, to find the cheapest day'),
      sort: z.enum(['price', 'best', 'duration', 'departure']).optional().describe('price (default): cheapest first; best: price weighed against flight time and changes; duration: shortest; departure: earliest'),
    },
    annotations: { title: 'Search flights', readOnlyHint: true, openWorldHint: true },
  }, mine(async (a) => {
    const { origin, destination, date, return_date, adults, children = 0, infants = 0, cabin, flex_days = 0, sort = 'price' } = a;
    const q = filtersOf(a);
    if (a.nonstop && q.max_stops == null) q.max_stops = 0;
    if (origin.toUpperCase() === destination.toUpperCase()) return fail('Origin and destination are the same airport.');
    if (date < earliest()) return fail(`${date} has already passed; search today or a later date.`);
    if (return_date && return_date < date) return fail('The return date is before the departure date.');
    if (infants > adults) return fail('Each lap infant needs an adult: at most one infant per adult.');
    if (adults + children > 9) return fail('At most 9 seated travellers in one search.');
    // The dates to search: the one asked for, then the nearest days around it; days already past are skipped
    const nights = return_date ? diffDays(date, return_date) : null;
    const shifts = [0, ...Array.from({ length: flex_days }, (_, i) => [-(i + 1), i + 1]).flat()];
    const pairs = shifts.map((s) => [addDays(date, s), return_date ? addDays(date, s + nights) : null]).filter(([d]) => d >= earliest());
    // The date asked for is searched live while any search is left; nearby days only while plenty are left, and the
    // Aviasales quote stands in for the others. A query asked in the last minutes comes from the cache, free.
    const left = limits.searchesPerDay - store.usage(owner, 'search');
    const todo = pairs;
    let budget = Math.max(0, left);
    const plan = todo.map(([d, r], i) => {
      const query = { origin, destination, date: d, returnDate: r || undefined, adults, children, infants, cabin, nonstop: q.max_stops === 0, currency: 'EUR' };
      if (liveCached(query)) return query;
      if (budget > 0 && (i === 0 || left > NEARBY_RESERVE)) { budget--; return query; }
      return null;
    });
    const runs = await inTurn(plan.map((query) => async () => (query ? liveSearch(query) : { fares: [], note: '', skipped: true })), 3);
    const failed = runs.filter((r) => !r.ok);
    const skipped = runs.filter((r) => r.ok && r.value.skipped).length;
    const quotes = await aviasalesQuotes({ origin, destination, pairs: todo, seats: adults + children, q });
    const liveRan = runs.length - skipped;
    if (failed.length && failed.length === liveRan && !quotes.some((x) => x.quote) && !skipped) return fail(failed[0].error || 'The flight search failed. Try again in a minute.');
    if (!quotes.some((x) => x.quote) && runs.every((r) => !r.ok || r.value.skipped)) {
      // nothing live and nothing recent: say so plainly and hand over Trip.com's search, not an error
      const link = await tp.flightLink({ from: origin, to: destination, depart: date, ret: return_date, adults, children, infants }, { env });
      const why = skipped ? outOfSearches() : `The live search failed (${failed[0].error})`;
      return {
        content: [text(`${why}${quotes.length ? `, and Aviasales has no recent price for ${origin.toUpperCase()} → ${destination.toUpperCase()} on ${date}` : ''}. Trip.com's search for it: ${link}`)],
        structuredContent: { provider: provider.name, live: false, limited: true, link, fares: [], compare: { amadeus: null, aviasales: null, aviasales_link: null, tripcom_link: link, cheaper: null, difference: null },
          calendar: null, cheapest: null, facets: facets([]), note: why, searches_left: Math.max(0, limits.searchesPerDay - store.usage(owner, 'search')) },
      };
    }
    const calendar = todo.map(([d, r], i) => {
      const run = runs[i];
      const kept = run.ok ? applyFilters(run.value.fares, q) : [];
      const best = kept.length ? Math.min(...kept.map((f) => f.total)) : null;
      const av = quotes[i]?.quote || null;
      return { date: d, return_date: r, best, currency: kept[0]?.currency || run.value?.fares?.[0]?.currency || 'EUR', offers: kept.length, error: run.ok ? null : run.error,
        aviasales: av ? av.total : null, lowest: [best, av?.total].filter((n) => n != null).sort((x, y) => x - y)[0] ?? null };
    }).sort((x, y) => x.date.localeCompare(y.date));
    // Fares on the date asked for, plus the cheapest from the other dates, so the list shows when a nearby day is cheaper
    const all = runs.flatMap((r, i) => (r.ok ? r.value.fares.map((f) => ({ ...f, id: `${f.id}_${todo[i][0]}`, date: todo[i][0], return_date: todo[i][1] })) : []));
    const before = all.filter((f) => f.date === date).length;
    const kept = dedupe(applyFilters(all, q));
    const facetsAll = facets(dedupe(all.filter((f) => f.date === date)));
    const onDay = sortFares(kept.filter((f) => f.date === date), sort);
    const others = sortFares(kept.filter((f) => f.date !== date), 'price').slice(0, 10);
    const fares = flex_days ? [...onDay.slice(0, 20), ...others] : onDay.slice(0, 20);
    const cheapest = calendar.filter((c) => c.best != null).sort((x, y) => x.best - y.best)[0] || null;
    // The two quotes for the date asked for: Amadeus's cheapest offer now, and the cheapest price Aviasales travellers found
    const am = onDay[0] ? Math.min(...onDay.map((f) => f.total)) : null;
    const av = quotes[todo.findIndex(([d]) => d === date)]?.quote || null;
    const tripcom = await tp.flightLink({ from: origin, to: destination, depart: date, ret: return_date, adults, children, infants }, { env });
    const compare = {
      amadeus: am == null ? null : { total: am, currency: onDay[0].currency, airline: sortFares(onDay, 'price')[0].airline, link: sortFares(onDay, 'price')[0].link },
      aviasales: av,
      aviasales_link: quotes.length ? (av?.link || quotes[todo.findIndex(([d]) => d === date)]?.link || null) : null,
      cheaper: am != null && av ? (Math.abs(am - av.total) < 1 ? 'same' : am < av.total ? 'amadeus' : 'aviasales') : am != null ? 'amadeus' : av ? 'aviasales' : null,
      difference: am != null && av ? Math.round(Math.abs(am - av.total)) : null,
      tripcom_link: tripcom,
    };
    const note = [runs.map((r) => (r.ok ? r.value.note : null)).find(Boolean),
      skipped && runs[0].ok && runs[0].value.skipped ? `${outOfSearches()}; the prices here are Aviasales's recent ones.`
        : skipped ? `${skipped} nearby date${skipped === 1 ? ' was' : 's were'} ${quotes.length ? 'priced from Aviasales only' : 'not searched'}, to save live searches.` : null,
      failed.length ? `${failed.length} of ${liveRan} searches failed: ${failed[0].error}` : null].filter(Boolean).join(' ');
    const fl = filterText(q);
    const head = `${provider.name}: ${onDay.length} of ${before} offers ${origin.toUpperCase()} → ${destination.toUpperCase()} on ${date}${return_date ? `, back ${return_date}` : ''}, ${adults} adult${adults > 1 ? 's' : ''}${children ? `, ${children} child${children > 1 ? 'ren' : ''}` : ''}${infants ? `, ${infants} infant${infants > 1 ? 's' : ''}` : ''}${fl ? ` (${fl})` : ''}.`;
    const cal = flex_days && cheapest
      ? `Cheapest date: ${cheapest.date}${cheapest.return_date ? ` to ${cheapest.return_date}` : ''} at ${cheapest.currency} ${Math.round(cheapest.best)}. By date: ${calendar.map((c) => `${c.date.slice(5)} ${c.best == null ? '–' : Math.round(c.best)}${c.aviasales != null ? ` (Aviasales ${Math.round(c.aviasales)})` : ''}`).join(', ')}.`
      : null;
    const cmp = av
      ? `Aviasales: ${av.currency} ${Math.round(av.total)} · ${av.airline} · ${av.stops ? `${av.stops} change${av.stops > 1 ? 's' : ''}` : 'direct'} (a price travellers found in the last days, check it before booking). ${compare.cheaper === 'same' ? 'Both cost about the same.' : `${compare.cheaper === 'amadeus' ? provider.name : 'Aviasales'} is ${compare.amadeus ? `${av.currency} ${compare.difference} cheaper` : 'the only quote'}.`}`
      : quotes.length ? 'Aviasales has no recent price for this route and date that fits the filters.' : null;
    const more = `Compare on Trip.com: ${tripcom}`;
    return {
      content: [text([head, ...onDay.slice(0, 5).map(fareLine), cmp, cal, note, more].filter(Boolean).join('\n'))],
      structuredContent: {
        provider: provider.name, live: provider.name !== 'Demo data',
        query: { origin, destination, date, return_date: return_date || null, adults, children, infants, cabin: cabin || 'economy', filters: q, flex_days, sort },
        fares, compare, calendar: flex_days ? calendar : null, cheapest: flex_days ? cheapest : null, facets: facetsAll, note,
        searches_left: Math.max(0, limits.searchesPerDay - store.usage(owner, 'search')),
      },
    };
  }));

  // ---- a new trip: from the days off to a country and a flight, or from a country to the best time and a flight.
  // The draft keeps what the traveller said and the fares found for each country, so the planner and Claude share it.
  const MAX_DEALS = 12;
  const MAX_ROUTES = 16;                            // routes one scan looks up; more are trimmed to a spread, never refused
  function freshDraft() {
    const today = new Date().toISOString().slice(0, 10);
    const from = addDays(today, 30);
    // Nothing is taken from the traveller's earlier trips: a new trip asks where they fly from (airports used before
    // are offered to tap, see usedHomes) and starts at two travellers
    return { way: 'prompt', step: 'prompt', datesSet: false, from, until: addDays(from, 20), minNights: 9, maxNights: 12, adults: 2, budget: 0,
      homes: [], regions: [], interests: [], compare: [], country: null, deals: {}, windows: {}, wishes: '', focus: {}, sites: DEFAULT_SITES, siteStatus: {} };
  }
  // The draft's wishes belong to a booked trip only when it is about the same country, or was touched in the last two days
  const draftIsAbout = (dr, d) => (dr.country ? !!d && dr.country === d.id : !!dr.updated && Date.now() - Date.parse(dr.updated) < 48 * 36e5);
  const ALL = '*everyone*';                      // the usage row for limits shared by every traveller
  // A draft saved before a field existed gets that field's start value; only its dates are not called a stand-in, as they may be the traveller's
  const whole = (dr) => ({ ...freshDraft(), datesSet: undefined, ...dr });
  const draftOf = () => { const dr = store.getDraft(owner); return dr ? whole(dr) : { ...freshDraft(), updated: null }; };
  // Whether a new trip holds anything: a country, dates, an airport or anything else settled, or fares found for it (not
  // the ones kept from the trip made before it). It is under way with the traveller's words alone too; one only looked at is not
  const draftHolds = (dr) => !!dr && !dr.made && !!(dr.datesSet === true || dr.nightsSet || dr.country || dr.compare?.length || dr.homes?.length || dr.budget || dr.regions?.length || dr.interests?.length
    || Object.entries(dr.deals || {}).some(([id, l]) => l.length && id !== dr.keptFares));
  const draftBegun = (dr) => draftHolds(dr) || (!!dr && !dr.made && (dr.step !== 'prompt' || !!(dr.wishes || '').trim()));
  // The fares a list, a card or a reply may show, per country: a flight that has left is no fare any more, and one Got a Plan's own search found
  // (those alone carry `minutes`, or `recent`) is out of sight while that search is hidden. Both stay in the draft
  const isOffered = (x) => x.depart >= earliest() && (ownSearch || !('minutes' in x || x.recent));
  const offered = (dr) => Object.fromEntries(Object.entries(dr.deals || {}).map(([id, l]) => [id, l.filter(isOffered)]));
  // Every one of them, whatever country it was saved for: a trip's flights are matched to them by airport
  const allDeals = () => Object.values(offered(draftOf())).flat();
  // A trip flown from this airport, with the others they can leave from (trip.alsoFrom), so a cheaper fare from one of
  // them shows (cheaperFrom). They come from the new-trip draft when the airport is one of the draft's, or a new trip's
  // fare is (`drawn`). Flying from one of the others swaps the two; an airport that is none of them starts over without any
  const flownFrom = (t, code, drawn = false) => {
    const known = [t.home, ...(t.alsoFrom || [])], homes = draftOf().homes || [];
    const also = [...new Set(t.alsoFrom?.length && known.includes(code) ? known : drawn || homes.includes(code) ? homes : [])].filter((c) => c && c !== code);
    const { alsoFrom, ...rest } = t;
    return { ...rest, home: code, ...(also.length && { alsoFrom: also }) };
  };
  // The currency the traveller thinks in, for links that show a price: the new-trip draft's, else their latest trip's, else
  // none (the link then falls back to the departure country's currency, or euros)
  const travellerCurrency = () => {
    const dr = store.getDraft(owner);
    if (dr?.homes?.length || dr?.budgetCurrency) return draftCurrency(dr, airport(dr.homes?.[0])?.country);
    const t = store.listTrips(owner).find((x) => x.home || x.budgetCurrency);
    return t ? draftCurrency({ budgetCurrency: t.budgetCurrency }, airport(t.home)?.country) : undefined;
  };
  const homesOf = (dr) => dr.homes.map((c) => airport(c)).filter(Boolean).map((a) => ({ code: a.code, city: cityOf(a), country: a.country, lat: a.lat, lon: a.lon }));
  // Airports the traveller flew from before (an earlier draft, their trips), offered on the planner as one tap each,
  // never filled in by themselves
  // Other airports within about 260 km of the main departure airport (as the crow flies), in any country, nearest first:
  // the fare from the next airport is often much lower, so the search tries them too
  const nearbyHomes = (dr) => {
    const main = airport(dr.homes[0]);
    if (!main) return [];
    return airportsInReach(main, { skip: dr.homes }).map((a) => ({ code: a.code, city: cityOf(a), country: a.country, km: Math.round(a.km) }));
  };
  // Into one airport and home from another, for a country whose airports are far apart (into Tokyo, home from Osaka):
  // the main airport paired with each other arrival airport 300 km or more away, both ways round
  const openJaws = (list) => {
    const [a, ...rest] = list;
    if (!a) return [];
    return rest.filter((b) => distOf(a.code, b.code) >= 300).slice(0, 2).flatMap((b) => [[a.code, b.code], [b.code, a.code]]);
  };
  const usedHomes = (dr) => [...new Set([...(dr.lastHomes || []), ...store.listTrips(owner).map((t) => t.home)].filter((c) => c && !dr.homes.includes(c)))]
    .slice(0, 3).map((c) => airport(c)).filter(Boolean).map((a) => ({ code: a.code, city: cityOf(a), country: a.country, lat: a.lat, lon: a.lon }));
  const dealLine = (y) => {
    const x = withBag(namedFare(y), draftOf().suitcase), dl = dealLabel(dealRatio(x));
    const notes = fareNotes({ id: x.country }, x, draftOf().wishes).map(([, t]) => t).join('; ');
    return `${cash(dealPP(x), x.currency)} ${perPerson(x).replace('per person', 'pp')}${dealHeads(x) > 1 ? ` (${cash(dealTotal(x), x.currency)} for ${dealHeads(x)})` : ''}, ${x.from} → ${x.to} ${shortDate(x.depart)}, back ${shortDate(x.return)} (${plural(diffDays(x.depart, x.return), 'night')}), ${x.airline}${x.stops != null ? `, ${x.stops ? `${x.stops} change${x.stops > 1 ? 's' : ''}` : 'direct'}` : ''}, via ${x.source}${dl ? `, ${dl[1].toLowerCase()}` : ''}${notes ? ` (${notes})` : ''}; deal id ${x.id}`;
  };

  // Where a trip to a country can land: its main airport first, then its busiest others with flights abroad
  function arrivalsOf(d, focus) {
    if (!d) return [];
    const f = focus?.[d.id];
    if (f?.airports?.length) return f.airports.map((c) => airport(c)).filter(Boolean).map((a) => ({ code: a.code, city: cityOf(a), served: a.served }));
    // The main airport, the other big airports of its city (Tokyo's Haneda beside Narita), then the busiest elsewhere
    const main = airport(d.gw), twins = main ? cityAirports(main.code) : [];
    const list = countryAirports(d.cc, 6).filter((a) => a.code !== d.gw && !twins.some((t) => t.code === a.code));
    return [main, ...twins.slice(0, 2), ...list].filter(Boolean).slice(0, 6).map((a) => ({ code: a.code, city: cityOf(a), served: a.served }));
  }

  // The n cheapest fares, and each source's `per` cheapest besides, so the planner can set the sites side by side
  // (with eachRoute, also the cheapest fare of every route on every pair of dates, so the planner's table comparing
  // departure and arrival airports has a price in each route searched, not only in the cheap ones)
  function eachSource(list, n, per, { eachRoute = false, place = (x) => x.source } = {}) {
    const seen = new Map(), routes = new Set();
    return list.filter((x, i) => {
      const p = place(x), k = (seen.get(p) || 0) + 1; seen.set(p, k);
      const r = `${x.from}>${x.to}|${x.depart}|${x.return}`, first = eachRoute && !routes.has(r);
      routes.add(r);
      return i < n || k <= per || first;
    });
  }
  // What a draft keeps: per country the 60 cheapest fares, in euros, and each site's 15 cheapest besides, so every site stays in the side by side
  // and the price calendar. A source is free text, so all but the known sites share one place: never more than 150. And twelve countries: the draft's own
  // first, then the ones changed last. Fares no longer offered come after the others, so they push none of them out, and the ones being saved now (at
  // most 40 a call) before them: a dear fare the traveller found themselves is kept
  const FARE_COUNTRIES = 12;
  const byPrice = (a, b) => isOffered(b) - isOffered(a) || dealPPeur(a) - dealPPeur(b);
  const bestFares = (list, now) => eachSource(list.slice().sort((a, b) => now.has(b) - now.has(a) || byPrice(a, b)), 60, 15, { place: (x) => siteOf(x.source) || 'other' }).sort(byPrice);
  function trimDeals(deals, dr, now = new Set()) {
    const last = Object.entries(deals).map(([id, l]) => [id, l.reduce((m, x) => (x.at > m ? x.at : m), '')]).sort(([, a], [, b]) => b.localeCompare(a)).map(([id]) => id);
    const keep = new Set([...new Set([dr.country, ...(dr.compare || []), ...last])].filter((id) => deals[id]).slice(0, FARE_COUNTRIES));
    return Object.fromEntries(Object.entries(deals).filter(([id]) => keep.has(id)).map(([id, l]) => [id, bestFares(l, now)]));
  }
  // The cheapest fare saved for each month a flight leaves, per country, from every fare kept (not only the few the
  // planner lists), so the Best time step can price the off-season months too. A fare for the trip length wins over a
  // cheaper one that doesn't fit it, and among those a trip spent mostly in that month wins over one that only leaves
  // on its last days (out on 31 May is a June trip, and May's weather bar would price the wrong month). Nothing is
  // searched for this: it reads the fares already found.
  function monthlyFares(dr, fares) {
    const out = {};
    for (const [id, l] of Object.entries(fares)) {
      const by = {};
      for (const x of l) {
        const ym = String(x.depart || '').slice(0, 7), cur = by[ym], rank = (dealFits(x, dr) ? 2 : 0) + (mostlyInMonth(x) ? 1 : 0);
        if (!ym || (cur && (cur.rank > rank || (cur.rank === rank && dealPPeur(cur.x) <= dealPPeur(x))))) continue;
        by[ym] = { x, rank };
      }
      if (Object.keys(by).length) out[id] = Object.fromEntries(Object.entries(by).map(([ym, v]) => [ym, namedFare(v.x)]));
    }
    return out;
  }
  function draftResult(dr) {
    const homes = homesOf(dr);
    const ranked = rankDests(dr, homes[0]);
    const months = windowMonths(dr.from, dr.until);
    const warnings = [];
    if (diffDays(dr.from, dr.until) < dr.minNights) warnings.push(`The window is ${diffDays(dr.from, dr.until)} days, shorter than the ${dr.minNights} nights wanted.`);
    if (!homes.length) warnings.push('No departure airport yet. Only needed to search flights: ask where they fly from if they want flights, never assume one and don\'t use an airport from earlier trips. If they drive, take the train or need no flight, don\'t ask: start the trip with start_trip_without_flights.');
    if (dr.datesSet === false && dr.country) warnings.push('No dates from the traveller yet. If they asked what to see there or for a day-by-day plan, don\'t ask for dates or an airport first: start_trip_without_flights starts the trip without dates, its days shown as Day 1, Day 2 and so on, and the dates are added later.');
    const fares = Object.fromEntries(Object.entries(offered(dr)).map(([id, l]) => [id, l.map((x) => withBag(x, dr.suitcase))]));
    const deals = Object.fromEntries(Object.entries(trimDeals(fares, dr)).map(([id, l]) => [id, eachSource(l, MAX_DEALS, 2, { eachRoute: true }).map(namedFare)]));
    const view = {
      screen: 'new',
      draft: { way: dr.way, step: dr.step, from: dr.from, until: dr.until, datesSet: dr.datesSet !== false, nightsSet: !!dr.nightsSet, minNights: dr.minNights, maxNights: dr.maxNights, adults: dr.adults, children: dr.children || [], suitcase: dr.suitcase ?? null, budget: dr.budget, budgetCurrency: draftCurrency(dr, airport(dr.homes[0])?.country),
        homes: dr.homes, regions: dr.regions, interests: dr.interests, compare: dr.compare, country: dr.country, wishes: dr.wishes || '', focus: dr.focus || {}, updated: dr.updated, booked: dr.booked || null, made: dr.made || null, holds: draftHolds(dr),
        sites: dr.sites?.length ? dr.sites : DEFAULT_SITES, siteStatus: dr.siteStatus || {} },
      homes,
      usedHomes: usedHomes(dr),
      nearbyHomes: nearbyHomes(dr),
      top: ranked.slice(0, 8).map((r) => ({ id: r.d.id, name: r.d.name, fit: fitLabel(r.fit)[1], hours: r.hours, cost: r.cost.total, budget: budgetFit(r.cost, budgetEur(dr, homes[0]?.country))?.[1] || null })),
      deals,
      monthly: monthlyFares(dr, fares),
      windows: Object.fromEntries(Object.entries(ownSearch && dr.windows || {}).map(([id, l]) => [id, l.filter((w) => w.depart >= dr.from && w.return <= dr.until).map((w) => (dr.suitcase ? { ...w, perAdult: Math.round(dealPP(withBag({ ...w, price: w.perAdult, km: distOf(w.from, w.to) }, true))) } : w))])),
      arrivals: Object.fromEntries([...new Set([...dr.compare, dr.country].filter(Boolean))].map((id) => [id, arrivalsOf(destById(id), dr.focus)])),
      openJaw: Object.fromEntries([...new Set([...dr.compare, dr.country].filter(Boolean))].map((id) => [id, openJaws(arrivalsOf(destById(id), dr.focus))]).filter(([, l]) => l.length)),
      flights: { own: ownSearch, provider: provider.name, live: provider.name !== 'Demo data', searchesLeft: Math.max(0, limits.searchesPerDay - store.usage(owner, 'search')), searchesPerDay: limits.searchesPerDay,
        recent: tp.configured(env), partnerLinks: tp.linksOn(env) },
      firstTrip: store.countTrips(owner) === 0,   // someone new: once their first fares are in, the planner asks once to allow Got a Plan for the whole chat
      warnings,
    };
    const name = (id) => destById(id)?.name;
    const best = Object.entries(deals).map(([id, l]) => [id, dealsFor(l, dr)[0]]).filter(([, x]) => x);
    const target = dr.country ? destById(dr.country) : null;
    const lines = [
      `New-trip draft (${dr.way === 'where' ? 'I know where' : dr.way === 'prompt' ? 'from the traveller\'s words' : 'I know when'}, at ${dr.step}): ${freeText(dr)}, ${nightsWanted(dr.minNights, dr.maxNights)}, ${whoText(dr.adults, dr.children || [])}${dr.suitcase ? ', each with a suitcase to check in' : dr.suitcase === false ? ', with cabin bags only' : ''}${dr.budget ? `, budget ${cash(dr.budget, draftCurrency(dr, airport(dr.homes[0])?.country))}` : ''}, from ${dr.homes.join(', ') || 'no airport yet'}.`,
      target ? `Country: ${target.name}, best ${bestMonthsText(target)}.` : `Best matches for ${months.map((m) => MONTHS[m]).join(' and ')}: ${view.top.slice(0, 6).map((t) => `${t.name} (${t.fit.toLowerCase()}${t.hours ? `, about ${t.hours} h` : ''})`).join(', ')}.`,
      dr.wishes ? `The traveller's wishes: "${dr.wishes}"` : null,
      ...Object.entries(dr.focus || {}).flatMap(([id, f]) => [`Focus for ${name(id)}: ${f.area} (fares to ${f.airports.join(', ')}).`, nearbyLine(f)]),
      dr.compare.length ? `Comparing: ${dr.compare.map(name).join(', ')}.` : null,
      ...best.map(([id, x]) => `Best fare for ${name(id)}: ${dealLine(x)}.`),
      ...warnings,
    ].filter(Boolean);
    return { content: [text(lines.join('\n'))], structuredContent: view };
  }

  // Airports with flights abroad close to a focus's airports but not in it: often the area's smaller airports, where
  // low-cost airlines fly cheapest (Trapani and Comiso next to Palermo and Catania). Claude adds the ones in the area.
  // One on the mainland is not in a big island's area, nor the other way round (Reggio Calabria, 85 km from Catania); the
  // islands of a group stay each other's neighbours (Lefkada for the Ionian Islands, Kos for Rhodes).
  function nearbyLine(f) {
    const cc = (c) => airport(c)?.country;
    const near = new Map();
    for (const c of f.airports) {
      const a = airport(c);
      if (!a) continue;
      for (const b of airportsNear(a, 110)) if (!f.airports.includes(b.code) && b.country === cc(c) && !islandAndMainland(a, b) && (!near.has(b.code) || b.km < near.get(b.code).km)) near.set(b.code, { ...b, by: c });
    }
    if (!near.size) return null;
    const list = [...near.values()].sort((a, b) => b.served - a.served).slice(0, 6);
    return `Not in the ${f.area} focus but close to its airports: ${list.map((b) => `${b.code} (${b.city}, ${Math.round(b.km)} km from ${b.by})`).join(', ')}. If any of them are in ${f.area}, add them to the focus, so every airport there is searched.`;
  }

  // Country names to ids; the first one Got a Plan doesn't know is the error
  function destIds(names) {
    const out = [];
    for (const n of names) {
      const d = findDest(n);
      if (!d) return { error: `Got a Plan has weather and prices for ${DESTS.length} countries and "${n}" isn't one of them yet. Regions: ${REGIONS.join(', ')}. The traveller can still plan it: create_trip saves the stops with their coordinates and airport, and flight_link and hotel_link search any place.` };
      if (!out.includes(d.id)) out.push(d.id);
    }
    return { ids: out };
  }

  const draftSchema = {
    way: z.enum(['prompt', 'when', 'where']).optional().describe('"prompt": from the traveller\'s own words (a new draft starts here); "when": they set up their free dates by hand; "where": they pick the country by hand. Left out, a draft started from words moves on by itself to the next step the words leave open'),
    step: z.enum(['prompt', 'when', 'where', 'flights', 'country', 'season']).optional().describe('Screen to show: prompt; when, where, flights; or country, season for the "where" way'),
    free_from: DATE.optional().describe('First day the traveller could leave'),
    free_until: DATE.optional().describe('Last day they could be back'),
    min_nights: z.number().int().min(1).max(60).optional().describe('Shortest trip the traveller wants, in nights'),
    max_nights: z.number().int().min(1).max(60).optional().describe('Longest trip the traveller wants, in nights'),
    adults: z.number().int().min(1).max(9).optional().describe('Number of adults travelling; children go in children by age'),
    children: AGES.optional().describe('The ages of the children travelling, one each'),
    suitcase: z.boolean().optional().describe('true when each traveller brings a suitcase to check in, so fares are compared with its price counted in; false when they travel with cabin bags only. Left out when they didn\'t say'),
    budget: z.number().min(0).max(1e9).optional().describe('Budget for the whole trip, all travellers, flights included, in budget_currency; 0 for none'),
    budget_currency: CURRENCY.optional().describe('The currency the budget is in, such as USD or GBP; when left out, the currency of the country the traveller flies from (euros where that is not a currency Got a Plan prices)'),
    home_airports: z.array(IATA).max(6).optional().describe('Airports the traveller can fly from, the main one first: only ones they named for this trip. A town they leave from is its own or its nearest airport, never their country\'s biggest instead; the planner offers the others within reach, in any country, by distance (find_airports lists them). Left out when they didn\'t say, the planner asks them'),
    regions: z.array(z.enum(REGIONS)).max(12).optional().describe('Parts of the world the traveller is drawn to, from the fixed list'),
    interests: z.array(z.enum(INTERESTS)).max(6).optional().describe('What the traveller wants from the trip, from the fixed list'),
    compare: z.array(z.string().min(2).max(60)).max(8).optional().describe('Countries to compare flights for'),
    country: z.string().min(2).max(60).optional().describe('The country, when the traveller knows where to go'),
    reset: z.boolean().optional().describe('Start a new draft: nothing of the old one is kept but the flight sites picked; the departure airports and travellers are asked again unless given in the same call'),
    fresh: z.boolean().optional().describe('Start a new draft only when the current one has already become a trip (the planner\'s New trip button); otherwise carry on with it'),
    wishes: z.string().max(500).optional().describe('What the traveller has in mind, in their own words; empty to clear'),
    focus: z.array(z.object({
      country: z.string().min(2).max(60).describe('The country the area is in'),
      area: z.string().max(60).describe('The part of the country, e.g. "Sulawesi"; empty to clear the focus'),
      airports: z.array(IATA).max(8).describe('Every airport in that area with scheduled passenger flights, busiest first, small ones too: low-cost airlines often fly cheapest to them (Sicily: CTA, PMO, TPS, CIY). Fares are searched to all of these'),
    })).max(8).optional().describe('A part of a country to travel in, with all of its airports'),
    flight_sites: z.array(z.enum(SITE_IDS)).max(SITE_IDS.length).optional().describe(`Where the Flights step looks for fares, as the traveller picked them on the planner: "pinroute" is Got a Plan's own airline search; ${CONNECTOR_IDS.join(', ')} are flight-search sites the traveller can pick on the planner. Empty for Got a Plan's own search only`),
  };
  registerAppTool(server, 'plan_new_trip', {
    title: 'Plan a trip (where and when to go)',
    description: `Use when someone wants to plan a trip, is deciding where or when to travel, wants ideas for the days they are free, wants a plan for each day of a city stay, or asks about a country's must-see places and how long to stay. For a new trip described in a message ("I want to go on a trip to …"), reset starts a fresh draft, wishes keeps the traveller's words, and the fields hold what the words say (a month or season as its first and last day); the planner then opens at the next step still open: the country's best months, the countries that suit those dates, or the flight deals once country and dates are known, and the words stay on the first screen with a manual "I know when" / "I know where" set-up when they don't say enough. Shows Got a Plan's new-trip planner and saves what the traveller said to their draft: when they are free, how many nights, how many travel, a budget, the airports they can fly from, regions, interests, countries to compare, their wishes in their own words, and a focus on part of a country with that area's airports. The planner ranks ${COUNTRY_COUNT} countries by the weather in those months, the flight time and the budget, and shows the flight deals saved for each; with a focus, fares are looked up to that area's airports. With country set it shows that country's best months and the fares found in each. Fields left out stay as they were.`,
    inputSchema: draftSchema,
    annotations: { title: 'Plan a trip (where and when to go)', readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
    _meta: { ui: { resourceUri: PLANNER_URI } },
  }, mine((a) => saveDraft(a)));

  // The same changes without showing a planner: for when one is already open in the conversation, which refreshes itself
  server.registerTool('save_new_trip_draft', {
    title: 'Save the new-trip draft',
    description: 'Saves the same fields as plan_new_trip to the traveller\'s new-trip draft without showing the planner, for when a planner is already open in the conversation, which refreshes itself. Fields left out stay as they were. For a message from the planner that starts "New trip in Got a Plan:" or "Set up my new trip in Got a Plan from these words", read the traveller\'s words and set every field they give: the country (or countries to compare), free dates (a month or season counts as its first and last day), nights, travellers, budget, airports, regions, interests; for a named part of a country add a focus with its name and every airport in it with scheduled passenger flights (IATA, busiest first, small ones too: Sicily is CTA, PMO, TPS, CIY). Leave way and step out so the planner moves on by itself, leave their wishes as they are, and say in two or three lines what you set. If the words are thin, save what they say first, then ask one short question.',
    inputSchema: draftSchema,
    annotations: { title: 'Save the new-trip draft', readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
  }, mine(async (a) => {
    const r = await saveDraft(a);
    return r.isError ? r : { content: r.content, structuredContent: r.structuredContent };
  }));

  async function saveDraft(a) {
    const changes = Object.keys(a).filter((k) => a[k] !== undefined && !(k === 'fresh' && !draftOf().made));
    if (!changes.length) return draftResult(draftOf());
    if (a.free_from && a.free_from < earliest()) return fail(`${a.free_from} has already passed; the window has to start today or later.`);
    const homes = a.home_airports?.map((c) => c.toUpperCase());
    const unknown = homes?.find((c) => !airport(c));
    if (unknown) return fail(`No airport with the code ${unknown}. find_airports looks codes up.`);
    const cmp = a.compare ? destIds(a.compare) : { ids: null };
    if (cmp.error) return fail(cmp.error);
    const target = a.country ? findDest(a.country) : null;
    if (a.country && !target) return fail(destIds([a.country]).error);
    const focus = [];
    for (const f of a.focus || []) {
      const fd = findDest(f.country);
      if (!fd) return fail(destIds([f.country]).error);
      const codes = [...new Set(f.airports.map((c) => c.toUpperCase()))];
      const missing = codes.find((c) => !airport(c));
      if (missing) return fail(`No airport with the code ${missing}. find_airports looks codes up.`);
      if (f.area.trim() && !codes.length) return fail(`Give ${f.area}'s airports for the focus, so fares can be looked up to them.`);
      focus.push({ id: fd.id, area: f.area.trim(), airports: codes });
    }
    let bad = null, had = [];
    const dr = store.updateDraft(owner, (cur) => {
      // A draft that became a trip starts over for the next one; the fares of the trip's country stay, so the trip's
      // Change flights can still offer them
      const restart = a.reset || (a.fresh && cur.made);
      had = restart ? [] : [cur.country, ...(cur.compare || [])];
      const kept = cur.made?.country && cur.deals?.[cur.made.country] ? { [cur.made.country]: cur.deals[cur.made.country] } : {};
      let d = restart ? { ...freshDraft(), lastHomes: cur.homes?.length ? cur.homes : cur.lastHomes || [], sites: cur.sites || DEFAULT_SITES, siteStatus: cur.siteStatus || {}, deals: kept, ...(cur.made?.country && { keptFares: cur.made.country }) } : whole(cur);
      // way "prompt" given again with the words' fields is still a draft from words
      const fromWords = d.way === 'prompt' && (!a.way || a.way === 'prompt') && !a.step;
      if (a.min_nights || a.max_nights) d.nightsSet = true;
      if (a.min_nights) { d.minNights = a.min_nights; if (d.maxNights < d.minNights) d.maxNights = d.minNights; }
      if (a.max_nights) { d.maxNights = a.max_nights; if (d.minNights > d.maxNights) d.minNights = d.maxNights; }
      // Only one end of the window said: the other follows from it, by the longest trip wanted, and does so again when that end or the nights change.
      // open: the end nobody gave
      const standIn = restart || cur.datesSet === false, tomorrow = addDays(new Date().toISOString().slice(0, 10), 1);
      if (a.free_from || a.free_until) d.datesSet = true;
      if (a.free_from && !a.free_until && (standIn || d.until <= a.free_from)) d.open = 'until';
      else if (a.free_until && !a.free_from && standIn) d.open = 'from';
      else if ((a.free_from && d.open === 'from') || (a.free_until && d.open === 'until')) delete d.open;
      if (a.free_from) d.from = a.free_from;
      if (a.free_until) d.until = a.free_until;
      if (d.open === 'until') d.until = addDays(d.from, Math.max(d.maxNights, 7));
      if (d.open === 'from') { const from = addDays(d.until, -d.maxNights); d.from = from > tomorrow ? from : tomorrow; }
      if (d.until <= d.from) bad = d.open !== 'from' ? `The last day (${d.until}) has to come after the first (${d.from}).` : `The last day (${d.until}) leaves no time for a trip: it can start on ${tomorrow} at the earliest.`;
      if (a.adults) d.adults = a.adults;
      if (a.children) d.children = a.children;
      if (a.suitcase !== undefined) d.suitcase = a.suitcase;
      if (a.budget !== undefined) d.budget = Math.round(a.budget);
      if (homes) d.homes = [...new Set(homes)];
      if (a.budget_currency) d.budgetCurrency = a.budget_currency.toUpperCase();
      if (a.budget === 0) delete d.budgetCurrency;
      else if (a.budget && !a.budget_currency) d.budgetCurrency = d.budgetCurrency || draftCurrency({}, airport(d.homes?.[0])?.country);
      if (a.regions) d.regions = a.regions;
      if (a.interests) d.interests = a.interests;
      if (cmp.ids) d.compare = cmp.ids;
      if (a.wishes !== undefined) d.wishes = a.wishes.trim();
      if (a.flight_sites) d.sites = a.flight_sites.length ? SITE_IDS.filter((id) => a.flight_sites.includes(id)) : DEFAULT_SITES;
      if (focus.length) {
        d.focus = { ...(d.focus || {}) };
        for (const f of focus) { if (f.area && f.airports.length) d.focus[f.id] = { area: f.area, airports: f.airports }; else delete d.focus[f.id]; }
      }
      // "I know when" after "I know where": the one country stays in, and the best matches for the dates join it again
      // once the countries are shown (they can each be taken out, as always)
      if (a.way === 'when' && cur.way === 'where' && !restart && !target && !cmp.ids && d.country && d.compare.every((id) => id === d.country)) { d.widen = d.country; d.compare = [d.country]; }
      if (cmp.ids || target || (a.way && a.way !== 'when')) delete d.widen;
      // The last thing said wins. named: true for a country named after the ones compared, so it is the one to price once
      // the flights open; false for countries to compare given after it, which are kept until a country is named again.
      // Given together, both stand, and naming that country once more changes nothing
      if (!target && (cmp.ids || a.way === 'when')) d.named = false;
      else if (cmp.ids) delete d.named;
      else if (target && (d.named === false || d.country !== target.id || !d.compare.includes(target.id))) d.named = true;
      if (target) { d.country = target.id; d.way = 'where'; }
      if (a.way) { d.way = a.way; if (!a.step && !target) d.step = { where: 'country', prompt: 'prompt' }[a.way] || 'when'; }
      if (target && !a.step) d.step = 'season';
      if (a.step) { d.step = a.step; if (d.way === 'prompt' && !a.way && a.step !== 'prompt') d.way = a.step === 'country' || a.step === 'season' ? 'where' : 'when'; }
      // A draft started from the traveller's words goes on to the first step they leave open
      if (fromWords) {
        if (target) { d.way = 'where'; d.step = d.datesSet ? 'flights' : 'season'; if (d.datesSet && !cmp.ids) d.compare = [target.id]; }
        else if (cmp.ids?.length) { d.way = 'when'; d.step = d.datesSet ? 'flights' : 'when'; }
        else if (d.datesSet) { d.way = 'when'; d.step = 'where'; }
      }
      if (bad) return cur;
      // A draft that became a trip and is then changed is being used again: a card showing it is no longer a stale one
      if (!restart && d.made && !d.made.edited) d.made = { ...d.made, edited: true };
      // The country the traveller named is the one to price, also when the screen is given in the same call
      if (a.step && !cmp.ids && d.country && (d.step === 'where' || d.step === 'flights') && (d.named || (d.way === 'where' && !d.compare.length))) { d.compare = [d.country]; delete d.named; }
      // Comparing starts with the four best matches, so the flights step always has countries to price
      if (a.step && !cmp.ids && (d.step === 'where' || d.step === 'flights') && (!d.compare.length || (d.widen && d.way === 'when' && d.compare.every((id) => id === d.widen)))) { const top = rankDests(d, homesOf(d)[0]).map((r) => r.d.id); d.compare = (d.widen && destById(d.widen) ? [d.widen, ...top.filter((id) => id !== d.widen)] : top).slice(0, 4); delete d.widen; }
      d.deals = trimDeals(d.deals, d);
      return d;
    }, freshDraft);
    if (bad) return fail(bad);
    const r = draftResult(dr);
    if (a.country || a.compare?.length) r.content[0].text += adviceNote([dr.country, ...dr.compare].filter((id) => !had.includes(id)).map((id) => destById(id)?.cc), countryOf(dr.homes[0]));
    return r;
  }

  // Fares for one window: departures spread over it, each with the trip length in the middle of the range
  function datePairs(from, until, minN, maxN, count) {
    const n = Math.round((minN + maxN) / 2);
    const lastOut = addDays(until, -Math.min(n, Math.max(1, diffDays(from, until))));
    const span = Math.max(0, diffDays(from, lastOut));
    const outs = [...new Set(Array.from({ length: count }, (_, i) => addDays(from, count === 1 ? 0 : Math.round((i * span) / (count - 1)))))];
    return outs.map((d) => [d, addDays(d, Math.max(1, Math.min(n, diffDays(d, until))))]);
  }
  // New fares replace the earlier ones from the same source for the same airports and the same dates, so a search
  // for exact dates keeps the price calendar's fares for the other days
  const fareKey = (x) => `${x.from}>${x.to}>${x.back_from || x.to}|${x.depart}|${x.return}`;
  function keepDeals(dr, id, source, fresh) {
    const cur = dr.deals || {}, seen = new Set(fresh.map(fareKey));
    const today = new Date().toISOString().slice(0, 10);
    const kept = (cur[id] || []).filter((x) => x.depart >= today && !(x.source === source && seen.has(fareKey(x))));
    return trimDeals({ ...cur, [id]: [...fresh, ...kept] }, dr, new Set([...fresh, ...kept.filter((x) => x.at === fresh[0]?.at)]));   // of every source saved in this call
  }
  const distOf = (from, to) => km(airport(from), airport(to));

  const fareOf = (f, d, adults, from, to, out, back, now) => {
    const [o, b] = f.bounds;
    return {
      id: store.newId('dl'), country: d.id, from: o?.from || from, to: o?.to || to, back_from: b?.from || o?.to || to, depart: out,
      arrive: String(o?.arrives || out).slice(0, 10), return: back, price: f.total, currency: f.currency, adults, airline: f.airline,
      out: o ? `${f.airline}${flightNos(o) ? ` ${flightNos(o)}` : ''}, ${hhmm(o.departs)} ${o.from} → ${hhmm(o.arrives)} ${o.to}${laterDay(o.departs, o.arrives)}` : null,
      back: b ? `${f.airline}${flightNos(b) ? ` ${flightNos(b)}` : ''}, ${hhmm(b.departs)} ${b.from} → ${hhmm(b.arrives)} ${b.to}${laterDay(b.departs, b.arrives)}` : null,
      stops: Math.max(...f.bounds.map((x) => x.stops)), minutes: o?.minutes ?? null, link: f.link, source: provider.name, at: now, ...(f.bagsIncluded && { bags: 1 }),
      km: distOf(o?.from || from, o?.to || to),
    };
  };
  // A few searches side by side, not all at once
  async function inTurn(jobs, width = 4) {
    const out = new Array(jobs.length);
    let i = 0;
    await Promise.all(Array.from({ length: Math.min(width, jobs.length) }, async () => {
      while (i < jobs.length) { const n = i++; try { out[n] = { ok: true, value: await jobs[n]() }; } catch (e) { out[n] = { ok: false, error: e?.message || 'search failed' }; } }
    }));
    return out;
  }

  // Every departure airport with every arrival airport, ordered so that the first few routes already include each
  // airport once: a scan that can't take all of them keeps a spread instead of one origin's routes.
  function spreadRoutes(froms, tos) {
    const out = [], F = froms.length, T = tos.length;
    if (F >= T) for (let k = 0; k < T; k++) for (let i = 0; i < F; i++) out.push([froms[i], tos[(i + k) % T]]);
    else for (let k = 0; k < F; k++) for (let j = 0; j < T; j++) out.push([froms[(j + k) % F], tos[j]]);
    return out;
  }
  function leftOut(all, jobs) {
    const done = new Set(jobs.map((j) => `${j.f}>${j.t}`));
    const routes = all.filter(([f, t]) => !done.has(`${f}>${t}`)).map(([from, to]) => ({ from, to }));
    if (!routes.length) return { routes, note: null };
    return { routes, note: `Looked up ${all.length - routes.length} of ${all.length} routes, each airport at least once; left out: ${routes.map((r) => `${r.from}→${r.to}`).join(', ')}. Scan those with origins and destinations if they matter.` };
  }

  // When live airline searches are used up or out of reach: recent Aviasales prices for the same routes and dates, and
  // when there are none, the fares already saved and Trip.com's search. Never an error: the traveller can go on.
  async function scanFallback({ d, dr, froms, tos, routes, allRoutes, natural, depart, ret, lo, hi, why, max_stops }) {
    if (tp.configured(env) && store.usage(owner, 'recent') < limits.recentPerDay) {
      const r = await scanRecent({ d, dr, froms, tos, routes, allRoutes, natural, depart, ret, lo, hi, by_month: false, max_stops });
      if (!r.isError && r.structuredContent.deals.length) {
        r.content[0].text = `${why}, so these are recent Aviasales prices instead.\n${r.content[0].text}`;
        r.structuredContent = { ...r.structuredContent, fallback: 'recent', searches_left: Math.max(0, limits.searchesPerDay - store.usage(owner, 'search')) };
        return r;
      }
    }
    const saved = dealsFor(offered(draftOf())[d.id], { ...draftOf(), from: lo, until: hi });
    const out = depart || addDays(lo, 7), back = ret || addDays(out, Math.round((dr.minNights + dr.maxNights) / 2));
    const link = await tp.flightLink({ from: froms[0], to: tos[0], depart: out, ret: back, adults: dr.adults, ...kidsOf(dr.children), ...(dr.budgetCurrency && { currency: dr.budgetCurrency }) }, { env });
    const lines = [`${why}${tp.configured(env) ? ', and Aviasales has no recent prices for these routes either' : ''}.`,
      saved.length ? `Fares already saved for ${d.name}:` : null, ...saved.slice(0, 3).map(dealLine),
      `Trip.com's search for ${froms[0]} → ${tos[0]}: ${link}`];
    return {
      content: [text(lines.filter(Boolean).join('\n'))],
      structuredContent: { country: d.id, limited: true, fallback: 'none', link, searched: [], left_out: [], deals: saved.slice(0, MAX_DEALS).map(namedFare), failed: [], searches_left: Math.max(0, limits.searchesPerDay - store.usage(owner, 'search')) },
    };
  }

  const monthsIn = (lo, hi) => {
    const months = [];
    for (let m = lo.slice(0, 7); m <= hi.slice(0, 7) && months.length < 12; m = addDays(`${m}-28`, 7).slice(0, 7)) months.push(m);
    return months;
  };
  // Every travel window in [lo, hi] of minNights to maxNights for one route, from Aviasales's day-by-day calendar: the
  // cheapest return found for each departure day. One look-up a month, cached, so the live search can aim at the best.
  async function calendarFor(f, t, lo, hi, dr) {
    if (!tp.configured(env)) return [];
    const runs = await inTurn(monthsIn(lo, hi).map((month) => () => recentLookup('dayPrices', { origin: f, destination: t, month, minDays: dr.minNights, maxDays: dr.maxNights })));
    return runs.filter((r) => r.ok).flatMap((r) => r.value)
      .filter((x) => x.depart >= lo && x.return <= hi && diffDays(x.depart, x.return) >= dr.minNights && diffDays(x.depart, x.return) <= dr.maxNights);
  }
  // The cheapest window for each departure day, over all routes: what the planner draws as "cheapest days to leave"
  function windowsOf(list, adults) {
    const best = new Map();
    for (const x of list) if (!best.has(x.depart) || x.pricePerAdult < best.get(x.depart).pricePerAdult) best.set(x.depart, x);
    return [...best.values()].sort((a, b) => a.depart.localeCompare(b.depart)).map((x) => ({
      depart: x.depart, return: x.return, nights: diffDays(x.depart, x.return), from: x.from, to: x.to, airline: x.airline, stops: x.stops ?? null,
      perAdult: Math.round(x.pricePerAdult), price: Math.round(x.pricePerAdult * adults), currency: x.currency }));
  }
  // Windows from a new search replace those of the same departure day; the others stay
  const mergeWindows = (cur, fresh) => {
    const by = new Map((cur || []).map((w) => [w.depart, w]));
    for (const w of fresh) by.set(w.depart, w);
    return [...by.values()].sort((a, b) => a.depart.localeCompare(b.depart));
  };
  // The distinct date combinations found, cheapest first: the best one and the next few, one fare each
  const bestDates = (fares) => {
    const by = new Map();
    for (const x of fares) {
      const k = `${x.depart}|${x.return}`;
      if (!by.has(k) || x.price < by.get(k).price) by.set(k, x);
    }
    return [...by.values()].sort((a, b) => a.price - b.price).map((x) => ({ depart: x.depart, return: x.return, nights: diffDays(x.depart, x.return),
      from: x.from, to: x.to, airline: x.airline, price: Math.round(x.price), perAdult: Math.round(dealPP(x)), currency: x.currency, id: x.id }));
  };
  const optionLine = (o) => `${shortDate(o.depart)} → ${shortDate(o.return)} (${plural(o.nights, 'night')}), ${o.from} → ${o.to}, ${o.airline}, €${o.perAdult} pp`;
  const windowsLine = (ws) => {
    if (!ws.length) return null;
    const cheap = ws.slice().sort((a, b) => a.perAdult - b.perAdult).slice(0, 5).sort((a, b) => a.depart.localeCompare(b.depart));
    return `Cheapest windows (recent Aviasales prices, per person): ${cheap.map((w) => `${shortDate(w.depart)}–${shortDate(w.return)} ${w.from}→${w.to} €${w.perAdult}`).join(', ')}.`;
  };

  // Recent prices from Aviasales (Travelpayouts Data API): one request per route and month, per route and pair of dates,
  // or per route for a whole year by month. They don't use the airline searches; they have a daily count of their own.
  async function scanRecent({ d, dr, froms, tos, routes: spread, allRoutes, natural, depart, ret, lo, hi, by_month, max_stops }) {
    const stopsOk = (x) => max_stops == null || (x.stops != null && x.stops <= max_stops);
    const months = monthsIn(lo, hi);
    // a window looks up every route in each month, so it keeps fewer routes, still spread over every airport
    const routes = natural(depart || by_month ? spread : spread.slice(0, Math.max(1, Math.floor(MAX_ROUTES / months.length))));
    const jobs = by_month ? routes.slice(0, 4).map(([f, t]) => ({ f, t }))
      : depart ? routes.map(([f, t]) => ({ f, t, departure: depart, ret }))
        : routes.flatMap(([f, t]) => months.map((m) => ({ f, t, departure: m }))).slice(0, MAX_ROUTES);
    const left = limits.recentPerDay - store.usage(owner, 'recent');
    if (left < jobs.length) return fail(`Got a Plan's ${limits.recentPerDay} look-ups of recent prices for today are used up${left > 0 ? ` (${left} left, ${jobs.length} needed)` : ''}. The count starts again at 00:00 UTC.`);
    const windowed = [];                            // every window found, for the day-by-day view
    const runs = await inTurn(jobs.map((j) => async () => {
      const nights = (x) => diffDays(x.depart, x.return);
      if (!by_month && !depart) {
        // a window: the cheapest return from each departure day of the month, for every trip length wanted; when
        // Aviasales has no calendar for the route, the cheapest fares of the month
        const days = (await recentLookup('dayPrices', { origin: j.f, destination: j.t, month: j.departure, minDays: dr.minNights, maxDays: dr.maxNights }))
          .filter((x) => x.depart >= lo && x.return <= hi && nights(x) >= dr.minNights && nights(x) <= dr.maxNights && stopsOk(x));
        windowed.push(...days);
        if (days.length) return days.slice().sort((a, b) => a.pricePerAdult - b.pricePerAdult).slice(0, 4);
      }
      const list = by_month
        ? await recentLookup('monthlyPrices', { origin: j.f, destination: j.t, minDays: dr.minNights, maxDays: dr.maxNights })
        : await recentLookup('pricesForDates', { origin: j.f, destination: j.t, departure: j.departure, ret: j.ret });
      const fit = (by_month ? list : depart ? list.filter((x) => x.depart === depart && x.return === ret)
        : list.filter((x) => x.depart >= lo && x.return <= hi && nights(x) >= dr.minNights && nights(x) <= dr.maxNights)).filter(stopsOk);
      return fit.slice(0, by_month ? 12 : depart ? 2 : 4);
    }));
    const windows = windowsOf(windowed, dr.adults);
    const failed = runs.filter((r) => !r.ok).map((r) => r.error);
    const fares = runs.filter((r) => r.ok).flatMap((r) => r.value);
    if (!fares.length && failed.length === runs.length) return fail(failed[0]);
    const links = await tp.partnerLinks(fares.map((x) => x.url), { env, step: 'flight' });
    const now = new Date().toISOString();
    const found = fares.map((x, i) => ({
      id: store.newId('dl'), country: d.id, from: x.from, to: x.to, back_from: x.to, depart: x.depart, arrive: x.depart, return: x.return,
      price: Math.round(x.pricePerAdult * dr.adults), currency: x.currency, adults: dr.adults, airline: x.airline, out: x.out, back: x.back,
      stops: x.stops, minutes: x.minutes, link: links[i], source: tp.name, recent: true, at: now, km: distOf(x.from, x.to),
    }));
    const next = store.updateDraft(owner, (cur) => ({ ...cur, deals: found.length ? keepDeals(cur, d.id, tp.name, found) : cur.deals || {},
      windows: windows.length ? { ...(cur.windows || {}), [d.id]: windows } : cur.windows || {} }), freshDraft);
    const searched = jobs.map((j, i) => {
      const r = runs[i], best = r.ok && r.value.length ? Math.min(...r.value.map((x) => x.pricePerAdult)) * dr.adults : null;
      return { from: j.f, to: j.t, depart: j.departure || null, return: j.ret || null, fares: r.ok ? r.value.length : 0, best, error: r.ok ? null : r.error };
    });
    const shown = by_month || depart ? found.slice().sort((a, b) => a.price - b.price) : dealsFor(next.deals[d.id], { ...next, from: lo, until: hi }).filter((x) => x.source === tp.name);
    const what = by_month ? `the cheapest each month from ${froms[0]} to ${tos[0]}` : depart ? `${froms.join(', ')} → ${tos.join(', ')}, ${shortDate(depart)} to ${shortDate(ret)}` : `${froms.join(', ')} → ${tos.join(', ')}, ${months.join(', ')}`;
    const head = found.length
      ? `Recent prices on Aviasales (found by travellers in the last days, check before booking): ${found.length} fare${found.length === 1 ? '' : 's'} saved for ${d.name}, ${what}.`
      : `Aviasales has no recent prices for ${d.name}, ${what}. Live airline fares (source "live") may still find some.`;
    const out = by_month ? { routes: [], note: null } : leftOut(allRoutes, jobs);
    return {
      content: [text([head, ...shown.slice(0, by_month ? 12 : 3).map(dealLine), windowsLine(windows), out.note, failed.length ? `${failed.length} of the look-ups failed: ${failed[0]}` : null].filter(Boolean).join('\n'))],
      structuredContent: { country: d.id, source: 'recent', searched, left_out: out.routes, windows, deals: shown.slice(0, by_month ? 12 : MAX_DEALS).map(namedFare), failed, recent_left: limits.recentPerDay - store.usage(owner, 'recent') },
    };
  }

  ownTool('scan_flight_deals', {
    title: 'Scan for flight deals',
    description: `Looks up return fares to a country and saves the cheapest to the new-trip draft. By default it goes from the traveller's main departure airport to the country's main airport across the draft's window; with origins, destinations and exact dates it compares those airports for those dates instead. ${tp.configured(env) ? 'Recent prices come from Aviasales (what travellers found in the last days, low-cost airlines included, to be checked before booking); live fares ' : 'Live fares '}${provider.name === 'Demo data' ? 'are sample data, not real prices' : `come from ${provider.name}, mostly full-service airlines`}, and each route and date searched live counts as one search toward the daily limit.`,
    inputSchema: {
      country: z.string().min(2).max(60).describe('The country to look up fares to, by name'),
      origin: IATA.optional().describe('Departure airport; the draft\'s main one if left out'),
      origins: z.array(IATA).min(1).max(8).optional().describe('Several departure airports to compare, instead of origin'),
      destinations: z.array(IATA).min(1).max(8).optional().describe('Arrival airports to compare; the country\'s main one if left out. Any number of airports works in one call: with more routes than one scan takes, it picks a spread that covers every airport and says which routes it left out'),
      depart: DATE.optional().describe('Exact departure day, with return'),
      return: DATE.optional().describe('Exact day of the flight home, with depart'),
      earliest: DATE.optional().describe('First departure day; the draft\'s window if left out'),
      latest: DATE.optional().describe('Last day to be back'),
      dates: z.number().int().min(1).max(6).optional().describe('How many departure dates to try in the window, 3 if left out; more dates find cheaper days but each is a search'),
      max_stops: z.number().int().min(0).max(3).optional().describe('Most changes in each direction, 0 for direct flights only'),
      source: z.enum(['recent', 'live']).optional().describe('"recent": prices Aviasales travellers found in the last days, low-cost airlines included (only when the server has Aviasales prices on); "live": airline fares now. Recent for a window, live for exact dates, if left out'),
      by_month: z.boolean().optional().describe('With recent prices: the cheapest fare for each month of the coming year, instead of the window'),
    },
    annotations: { title: 'Scan for flight deals', readOnlyHint: false, destructiveHint: true, openWorldHint: true },
  }, mine(async ({ country, origin, origins, destinations, depart, return: ret, earliest: e, latest, dates, source, by_month, max_stops }) => {
    const d = findDest(country);
    if (!d) return fail(destIds([country]).error);
    const dr = draftOf();
    const froms = [...new Set((origins || [origin || dr.homes[0]]).filter(Boolean).map((c) => c.toUpperCase()))];
    if (!froms.length) return fail('The draft has no departure airport; set home_airports with plan_new_trip, or give origin.');
    const fa = dr.focus?.[d.id]?.airports;          // a focus on part of the country: fares to its airports
    const recentScan = tp.configured(env) && (source === 'recent' || by_month || (!source && !depart));
    const tos = [...new Set((destinations || (fa?.length ? fa.slice(0, recentScan && !by_month ? 3 : 1) : [d.gw])).map((c) => c.toUpperCase()))];
    const bad = [...froms, ...tos].find((c) => !airport(c));
    if (bad) return fail(`No airport with the code ${bad}.`);
    if (!depart !== !ret) return fail('Give both depart and return for exact dates, or neither.');
    const tomorrow = addDays(new Date().toISOString().slice(0, 10), 1);
    if (depart && (depart < tomorrow || ret <= depart)) return fail(`Exact dates need a departure from ${tomorrow} on and a return after it.`);
    const lo = [e || dr.from, tomorrow].sort()[1], hi = latest || dr.until;
    if (!depart && hi <= lo) return fail(`Nothing to search between ${lo} and ${hi}.`);
    const allRoutes = spreadRoutes(froms, tos);
    const natural = (list) => list.slice().sort((a, b) => froms.indexOf(a[0]) - froms.indexOf(b[0]) || tos.indexOf(a[1]) - tos.indexOf(b[1]));
    let routes = allRoutes.slice(0, MAX_ROUTES);
    if (source === 'recent' && !tp.configured(env)) return fail('Recent Aviasales prices are off on this server. source "live" searches airline fares.');
    if (by_month && (source === 'live' || !tp.configured(env))) return fail('by_month works with recent Aviasales prices, which are off on this server.');
    if (recentScan) return scanRecent({ d, dr, froms, tos, routes, allRoutes, natural, depart, ret, lo, hi, by_month, max_stops });
    // One scan spends at most a few live searches (each route and date is one): a spread of routes, fewer dates when
    // there are many. When none are left, or the airline search is out of reach, recent prices stand in.
    const left = limits.searchesPerDay - store.usage(owner, 'search');
    const fallback = (why) => scanFallback({ d, dr, froms, tos, routes, allRoutes, natural, depart, ret, lo, hi, why, max_stops });
    if (left <= 0) return fallback(outOfSearches());
    const budget = Math.min(left, depart ? MAX_LIVE_PER_SCAN : MAX_LIVE_WINDOW);
    routes = natural(routes.slice(0, budget));      // each route is at least one search: keep the ones that cover every airport
    const now = new Date().toISOString();
    const runJobs = (js) => inTurn(js.map((j) => async () => {
      const r = await liveSearch({ origin: j.f, destination: j.t, date: j.out, returnDate: j.back, adults: dr.adults, nonstop: max_stops === 0, currency: 'EUR' });
      return applyFilters(r.fares, { max_stops }).slice(0, 2).map((f) => fareOf(f, d, dr.adults, j.f, j.t, j.out, j.back, now));
    }));
    const per = Math.max(1, Math.min(dates || 3, Math.floor(budget / routes.length)));
    const cals = depart ? [] : await Promise.all(routes.map(([f, t]) => calendarFor(f, t, lo, hi, dr).then((l) => l.filter((x) => max_stops == null || (x.stops != null && x.stops <= max_stops))).catch(() => [])));
    let jobs, runs, explored = false;
    if (depart || cals.some((c) => c.length)) {
      // exact dates, or a window Aviasales has a calendar for: each route's searches go to its cheapest windows there
      jobs = routes.flatMap(([f, t], i) => {
        const best = (cals[i] || []).slice().sort((a, b) => a.pricePerAdult - b.pricePerAdult).slice(0, per).sort((a, b) => a.depart.localeCompare(b.depart));
        const pairs = depart ? [[depart, ret]] : best.length ? best.map((x) => [x.depart, x.return]) : datePairs(lo, hi, dr.minNights, dr.maxNights, per);
        return pairs.map(([out, back]) => ({ f, t, out, back }));
      }).slice(0, budget);
      runs = await runJobs(jobs);
    } else {
      // No calendar (Aviasales keeps few prices months ahead): find the best dates live, in two rounds on the main
      // route. First departure days spread over the window, then around the cheapest of them: a day or two either
      // side and the shortest and longest stay wanted. What is left goes to the other routes on the best dates.
      explored = true;
      const [mf, mt] = routes[0];
      const key = (j) => `${j.f}>${j.t}|${j.out}|${j.back}`;
      const probes = datePairs(lo, hi, dr.minNights, dr.maxNights, dates ? Math.min(dates, budget) : Math.max(1, Math.min(5, budget - Math.min(4, Math.floor(budget / 2))))).map(([out, back]) => ({ f: mf, t: mt, out, back }));
      jobs = [...new Map(probes.map((j) => [key(j), j])).values()];
      runs = await runJobs(jobs);
      const cost = (r) => (r.ok && r.value.length ? Math.min(...r.value.map((x) => x.price)) : Infinity);
      const bi = runs.reduce((b, r, i) => (cost(r) < cost(runs[b]) ? i : b), 0);
      const room = budget - jobs.length;
      if (!dates && room > 0 && Number.isFinite(cost(runs[bi]))) {   // dates given: exactly that many, spread
        const b = jobs[bi], n = diffDays(b.out, b.back), seen = new Set(jobs.map(key));
        const near = [[-2, 0], [2, 0], [0, dr.minNights - n], [0, dr.maxNights - n], [-1, 0], [1, 0], [-3, 0], [3, 0]]
          .map(([s, dn]) => { const out = addDays(b.out, s); return { f: mf, t: mt, out, back: addDays(out, n + dn) }; })
          .filter((j) => j.out >= lo && j.out >= tomorrow && j.back <= hi && diffDays(j.out, j.back) >= dr.minNights && diffDays(j.out, j.back) <= dr.maxNights && !seen.has(key(j)) && seen.add(key(j)));
        const others = routes.slice(1).map(([f, t]) => ({ f, t, out: b.out, back: b.back }));
        const more = [...near.slice(0, Math.max(0, room - Math.min(others.length, Math.floor(room / 2)))), ...others].slice(0, room);
        jobs = [...jobs, ...more];
        runs = [...runs, ...(await runJobs(more))];
      }
    }
    const found = runs.filter((r) => r.ok).flatMap((r) => r.value);
    const failed = runs.filter((r) => !r.ok).map((r) => r.error);
    if (!found.length && failed.length === runs.length) return fallback(`The live airline search failed (${failed[0]})`);
    // the windows strip: Aviasales's calendar, and every window searched live at its live price
    const liveWins = found.map((x) => ({ depart: x.depart, return: x.return, from: x.from, to: x.to, airline: x.airline, stops: x.stops, currency: x.currency, pricePerAdult: x.price / x.adults }));
    const windows = depart ? [] : windowsOf([...cals.flat(), ...liveWins], dr.adults);
    const next = store.updateDraft(owner, (cur) => ({ ...cur, deals: found.length ? keepDeals(cur, d.id, provider.name, found) : cur.deals || {},
      windows: windows.length ? { ...(cur.windows || {}), [d.id]: mergeWindows(cur.windows?.[d.id], windows) } : cur.windows || {} }), freshDraft);
    const searched = jobs.map((j, i) => {
      const r = runs[i], best = r.ok && r.value.length ? Math.min(...r.value.map((x) => x.price)) : null;
      return { from: j.f, to: j.t, depart: j.out, return: j.back, fares: r.ok ? r.value.length : 0, best, error: r.ok ? null : r.error };
    });
    const shown = depart ? found.slice().sort((a, b) => a.price - b.price) : dealsFor(next.deals[d.id], { ...next, from: lo, until: hi });
    const what = depart ? `${froms.join(', ')} → ${tos.join(', ')}, ${shortDate(depart)} to ${shortDate(ret)}`
      : explored ? `${jobs.length} date combinations between ${shortDate(lo)} and ${shortDate(hi)}`
        : `the cheapest windows ${[...new Set(jobs.map((j) => `${shortDate(j.out)}–${shortDate(j.back)}`))].join(', ')}`;
    const head = found.length ? `${provider.name}: ${found.length} fare${found.length === 1 ? '' : 's'} saved for ${d.name}, ${what}.` : `${provider.name} had no return fares for ${d.name}, ${what}.`;
    const out = leftOut(allRoutes, jobs);
    const options = bestDates(found);
    const bestText = !depart && options.length ? [`Best dates: ${optionLine(options[0])}.`, options.length > 1 ? `Next best: ${options.slice(1, 4).map(optionLine).join('; ')}.` : null] : [];
    return {
      content: [text([head, ...bestText, ...shown.slice(0, 3).map(dealLine), out.note, failed.length ? `${failed.length} of the searches failed: ${failed[0]}` : null].filter(Boolean).join('\n'))],
      structuredContent: { country: d.id, searched, left_out: out.routes, windows, best_dates: options.slice(0, 4), deals: shown.slice(0, MAX_DEALS).map(namedFare), failed, searches_left: Math.max(0, limits.searchesPerDay - store.usage(owner, 'search')) },
    };
  }));

  const dealIn = z.object({
    from: IATA.describe('Airport the outbound flight leaves from'), to: IATA.describe('Airport the outbound flight lands at'),
    back_from: IATA.optional().describe('Where the flight home leaves from, when that isn\'t the arrival airport'),
    depart: DATE.describe('Day the outbound flight leaves'), return: DATE.describe('Day the flight home leaves'),
    arrive: DATE.optional().describe('Day the outbound flight lands, when that is a day or more after departure'),
    price: z.number().positive().max(1e9).describe('Total for all travellers, both ways'),
    currency: CURRENCY.describe('Currency of price, a 3-letter code such as USD or EUR'),
    adults: z.number().int().min(1).max(9).optional().describe('Adults the price covers; the draft\'s number of adults if left out'),
    children: z.number().int().min(0).max(8).optional().describe('Children the price covers, besides the adults'),
    airline: z.string().min(1).max(80).describe('The airline\'s name; a 2-letter IATA code is turned into the name'),
    out: z.string().max(160).optional().describe('Outbound flight: numbers and times, with "(+1)" when it lands the next day, e.g. "QR 70, 21:10 FRA → 13:40 SGN (+1)"'),
    back: z.string().max(160).optional().describe('Flight home: numbers and times, with "(+1)" when it lands the next day'),
    stops: z.number().int().min(0).max(6).optional().describe('Most changes in either direction'),
    link: webLink().optional().describe('The booking link the site gave; left out, the Book button opens the same search on the site'),
    source: z.string().min(1).max(40).describe('Where the fare was found, e.g. the airline or Trip.com'),
    bags: z.number().int().min(0).max(4).optional().describe('Checked bags included per traveller (0 when only a cabin bag is included)'),
    bag_price: z.number().min(0).max(1e9).optional().describe('What adding one checked bag costs per traveller, both ways together, in currency, for a fare without one: as the site or the airline states it, never a guess'),
    hours: z.number().positive().max(80).optional().describe('Longest journey time in either direction, door to door at the airports, in hours'),
  });

  const siteIn = z.object({
    site: z.enum(CONNECTOR_IDS).describe('The flight-search site: ' + CONNECTOR_IDS.map((id) => `${id} (${siteById(id).name})`).join(', ')),
    status: z.enum(['searched', 'no_fares', 'not_connected', 'failed']).describe('searched: fares found and saved; no_fares: searched, nothing found; not_connected: the traveller has not connected that site; failed: the search went wrong'),
    note: z.string().max(200).optional().describe('One short line, e.g. what failed or how many searches ran'),
  });

  // Why a flight can't go between two airports: a code no airport has, or the same one twice. `city`: a city's own code will do too, where no airport
  // has it (London's airports together, or Phnom Penh, whose new airport is KTI)
  const CITY_CODES = new Set('LON PAR ROM MIL STO MOW NYC WAS CHI DTT ORL YTO YMQ YEA TYO OSA SPK SEL BJS BUE RIO SAO BHZ JKT BUH REK TCI ANK IZM EAP MLH MMA KIV PNH REP DKR CAS BAK SIA ULN TSE FRU'.split(' '));
  function badRoute(codes, { city = false } = {}) {
    const [a, b] = codes.map((c) => c.toUpperCase()), unknown = [a, b].find((c) => !airport(c) && !(city && CITY_CODES.has(c)));
    return unknown ? `Unknown airport code ${unknown} in ${a} → ${b}. find_airports looks codes up.` : a === b ? `A flight from ${a} to ${b} goes nowhere.` : null;
  }
  // The country an airport is plainly in instead of this one: another that Got a Plan plans, with this one's airports far off, and the airport is none of
  // the new trip's area (focus) here. Hong Kong and Réunion are on no list, and Basel is the way to Switzerland
  function plainlyIn(d, code, dr) {
    const other = DESTS.find((y) => y.cc === countryOf(code));
    if (!other || other.id === d.id || dr.focus?.[d.id]?.airports?.includes(code)) return null;
    return airportsNear(airport(code), 500, { international: false }).some((y) => countryOf(y.code) === d.cc) ? null : other;
  }
  // A fare saved for a country it does not land in would start that country's trip somewhere else. Refused only when it is plain, it does not fly home
  // from this one, and no trip there lands at that airport
  function landsElsewhere(d, x, dr) {
    const to = x.to.toUpperCase(), a = airport(to), other = countryOf(x.back_from) === d.cc ? null : plainlyIn(d, to, dr);
    if (!other) return null;
    if (store.listTrips(owner).some((t) => t.country === d.id && t.ticket?.to === to)) return null;
    return `A fare lands at ${cityOf(a)} (${to}), in ${other.name}, not in ${d.name}. Save it for ${other.name}, or one that lands in ${d.name}. If the traveller goes on to ${d.name} from there, first give the draft a focus for ${d.name} with ${to} among its airports (save_new_trip_draft).`;
  }

  server.registerTool('save_flight_deals', {
    title: 'Save flight deals',
    description: 'Saves return fares, such as ones the traveller found or picked, or ones found with the flight-search sites the traveller picked on the planner, to the traveller\'s new-trip draft, for one country. The planner shows them as cards, cheapest first, each with a Book button for its site, and starts a trip from one, so they need no list in the chat. A fare from the same source for the same airports and the same dates replaces the earlier one; fares for other dates stay. Give bags and hours whenever the site shows them, and bag_price when the draft says the travellers bring a suitcase, so the planner can weigh a fare with no checked bag or a long journey against a dearer one. Nights are counted by the calendar, from the day the flight leaves to the day the flight home leaves (14 to 30 June is 16 nights), whatever time the flights leave or land. sites records how each picked site\'s search went, including a site the traveller has not connected, so the planner can say so; a site that failed is left out of the results.',
    inputSchema: { country: z.string().min(2).max(60).describe('The country the fares fly to, by name'), deals: z.array(dealIn).max(40).optional().describe('Return fares to save to the draft'), sites: z.array(siteIn).max(CONNECTOR_IDS.length).optional().describe('How the search on each flight site the traveller picked went') },
    annotations: { title: 'Save flight deals', readOnlyHint: false, destructiveHint: true, openWorldHint: false },
  }, mine(async ({ country, deals = [], sites = [] }) => {
    const d = findDest(country);
    if (!d) return fail(destIds([country]).error);
    if (!deals.length && !sites.length) return fail('Give the fares to save, or how the search on each site went (sites).');
    const dr = draftOf();
    for (const x of deals) {
      if (x.return <= x.depart) return fail(`A fare comes back on ${x.return}, not after it leaves on ${x.depart}.`);
      if (x.depart < earliest()) return fail(`A fare leaves on ${x.depart}, which has passed.`);
      const wrong = badRoute([x.from, x.to]) || (x.back_from && badRoute([x.back_from, x.from])) || landsElsewhere(d, x, dr);
      if (wrong) return fail(wrong);
    }
    const now = new Date().toISOString();
    const bySource = new Map();
    for (const x of deals) {
      const from = x.from.toUpperCase(), to = x.to.toUpperCase(), back_from = (x.back_from || x.to).toUpperCase(), adults = x.adults || dr.adults;
      const link = x.link || searchLink(siteOf(x.source), { from, to, back_from, depart: x.depart, return: x.return, adults, children: x.children || 0 });
      // The landing day, from the "(+1)" in the line when it is not given on its own
      const lands = x.arrive || addDays(x.depart, landsLater({ summary: x.out }, { from, to, date: x.depart })), arrive = lands >= x.depart ? lands : x.depart, named = namedFare(x);
      const item = { ...named, id: store.newId('dl'), country: d.id, from, to, back_from, link: link || null,
        arrive, ...(named.out && { out: withLandingDay(named.out, diffDays(x.depart, arrive)) }), currency: x.currency.toUpperCase(), adults, ...(x.children && { children: x.children }), at: now, km: distOf(x.from, x.to) };
      bySource.set(item.source, [...(bySource.get(item.source) || []), item]);
    }
    const next = store.updateDraft(owner, (cur) => {
      let all = cur.deals || {};
      // The same flights saved again stay the same fare, at a new price too: a card or a chat that still has the id goes on working
      const same = (x) => [x.source, fareKey(x), x.airline, x.out || '', x.back || ''].join('|'), was = (all[d.id] || []).slice();
      for (const x of [...bySource.values()].flat()) { const i = was.findIndex((y) => same(y) === same(x)); if (i >= 0) x.id = was.splice(i, 1)[0].id; }
      for (const [src, list] of bySource) all = keepDeals({ ...cur, deals: all }, d.id, src, list);
      const siteStatus = { ...(cur.siteStatus || {}) };
      for (const x of sites) siteStatus[x.site] = { status: x.status, note: x.note || null, country: d.id, at: now };
      return { ...cur, deals: all, siteStatus };
    }, freshDraft);
    const saved = (next.deals[d.id] || []).filter((x) => x.at === now);
    const siteLines = sites.map((x) => `${siteById(x.site).name}: ${{ searched: 'searched', no_fares: 'no fares found', not_connected: 'not connected, the planner says so', failed: 'the search failed, so the planner leaves it out of the results and says so in one line' }[x.status]}${x.note ? ` (${x.note})` : ''}.`);
    const outside = saved.filter((x) => !dealFits(x, next));
    const lines = [saved.length ? `Saved ${saved.length} fare${saved.length === 1 ? '' : 's'} for ${d.name} to the Got a Plan draft.` : `No fares saved for ${d.name}.`,
      ...saved.slice(0, 5).map(dealLine),
      outside.length ? `${outside.length} of them ${outside.length === 1 ? 'is' : 'are'} outside the ${nightsWanted(next.minNights, next.maxNights)} wanted, counted by the calendar from the day out to the day back; the planner lists them after the ones that fit.` : null,
      ...siteLines,
      saved.length ? 'The planner shows these fares as cards, cheapest first, each with a Book button. Don\'t list them in the chat: one short line on the best fare is enough.' : null];
    return { content: [text(lines.filter(Boolean).join('\n'))],
      structuredContent: { country: d.id, deals: saved, sites: next.siteStatus || {} } };
  }));

  // A trip started from a fare keeps the price the site asks; what a suitcase adds is paid when booking, so it is said once
  const bagNote = (fare, dr) => {
    const x = withBag(fare, dr.suitcase);
    return x.bagSays === 'exact' || x.bagSays === 'about' ? ` It has no checked bag: a suitcase adds ${x.bagSays === 'about' ? 'about ' : ''}${cash(x.bag, x.currency)} a person, not counted in the trip's cost, to add when booking.`
      : x.bagSays === 'open' ? ` Its bags are not stated: check before booking whether a suitcase is included or adds about ${cash(x.bag, x.currency)} a person, which is not in the trip's cost.` : '';
  };
  // The trip's travellers are the traveller's own; a fare priced for another headcount says so
  const fareWho = (x, trip) => (headsOfFare(trip, x) === headsOf(trip) ? ''
    : ` The fare is priced for ${plural(dealHeads(x), 'traveller')}; the trip has ${whoText(trip.adults, trip.children || [])}, so check the price covers everyone.`);

  // An airport is a stop's own when it serves the place and lies on the same land, or is another airport of the same city. One
  // on another island, or across the water, is not, however near (Phuket's for Ao Nang or Koh Phi Phi, Lanzarote's for Corralejo)
  const sameLand = (st, x) => { const isle = isleOf(st), its = isleOf(x); return isle != null || its != null ? isle === its : sameIsland(st, x) || !(st.island || onBigIsland(st) || onBigIsland(x)); };
  const sameCity = (st, x) => (servesPlace(x.code, st) && sameLand(st, x)) || (!!st.iata && countryOf(st.iata) === countryOf(x.code) && sameName(unaccent(st.place), unaccent(cityOf(x))));
  // The stop an airport of another town adds in front of or behind the route: only there for the flights (`gate`), with no nights
  const gateAt = (ap) => ({ ...resolvePlace(cityOf(ap), ap.code), nights: 0, gate: true });
  // The first or last stop takes the fare's airport as its own, unless a flight picked for the hop beside it leaves from (or
  // lands at) the stop's airport, also on a hop most people make by train (London to Edinburgh): that flight stays between its two
  function takesAirport(trip, at, ap) {
    const st = trip.stops.at(at);
    if (st.iata === ap.code || !sameCity(st, ap)) return st.iata === ap.code;
    const l = trip.stops.length > 1 ? legs(trip).find((y) => y.after === (at ? trip.stops.length - 2 : 0)) : null;
    return !l || !((l.kind === 'flight' && !!trip.marks?.[l.key]?.booked) || Object.entries(trip.choices || {}).some(([k, c]) => !c.ride && legRoute(k) === legRoute(l.key)));
  }
  const between = (list) => Object.fromEntries(Object.entries(list || {}).filter(([k]) => !/^(?:out|home)\|/.test(k)));
  // Before new flights are fitted, the airport stops of the old ones are put back as if those had never been: else each change
  // of flights adds a stop, and the nights the old ones moved stay moved. Nights in front were days before the stay that
  // follows, so the trip begins that much later; a last night taken from the stay before (`lent`) goes back there. A stop
  // the new flights don't use goes, unless a ride or a tour booked there would go with it. A booked hotel for a night the
  // new flights still leave makes it a stay like any other. On trips saved without the mark, a stop with no nights at the
  // old flights' airport counts. from: the stops left, as they were; left: the places gone
  function withoutGates(trip, a, b, start, end) {
    const from = [...(trip.stops || [])], left = [], old = trip.ticket;
    let t = { ...trip, stops: [...from], marks: between(trip.marks) };
    const same = (p, q) => sameName(unaccent(p.place), unaccent(q.place));
    for (const [at, ap, flew] of [[0, a, old?.to], [-1, b, old?.back_from || old?.to]]) {
      while (ap && t.stops.length > 1) {
        const rows = schedule(t), row = rows.at(at), near = rows.at(at ? -2 : 1), st = t.stops.at(at), by = t.stops.at(at ? -2 : 1);
        const booked = (r) => !!t.stays?.[hotels.stayKey(r)]?.booked;
        if (!(st.gate || (!st.nights && st.iata === flew)) || (st.nights && booked(row) && row.arrive >= start && row.depart <= end)) break;
        const { lent, ...bare } = { ...st, nights: 0 };
        const back = lent && !booked(near) && !legs(t).some((l) => l.after === rows.length - 2 && t.marks[l.key]?.booked);
        const rest = at ? [...t.stops.slice(0, -2), back ? { ...by, nights: by.nights + 1 } : by] : t.stops.slice(1);
        t = { ...t, start: at ? t.start : addDays(t.start, st.nights), stops: at ? [...rest, bare] : [bare, ...rest] };
        const next = settle({ ...t, stops: rest });
        if (!(st.gate ? takesAirport(next, at, ap) || !same(st, gateAt(ap)) : st.iata !== ap.code && (!sameCity(st, ap) || (by.iata === ap.code && same(st, by))))) break;
        const gone = bookedFallout(t, next);
        if (gone.dropped.length || gone.moves.length) break;
        t = next;
        left.push(st.place);
        if (at) from.pop(); else from.shift();
      }
    }
    return { trip: { ...trip, start: t.start, stops: t.stops }, from, left };
  }
  // Fits a trip to a return fare: it starts the day the flight lands and ends the day the flight home leaves. Nights
  // are added or taken where nothing is booked, at the longest stay first (fitNights in trips.mjs). When the fare lands
  // or leaves at another airport than the route's first or last stop, that city joins the route with no nights, so
  // the legs still join up; another airport of the same city (Haneda for Narita) only takes that stop's place as its airport. The fare goes on both flights; flights chosen for the legs in between stay.
  function fitToFare(trip, x) {
    const start = x.arrive || x.depart, total = diffDays(start, x.return);
    if (total < 1) return { error: 'This fare leaves no night at the destination.' };
    const a = airport(x.to), b = airport(x.back_from || x.to);
    const asWas = trip, { trip: base, from, left } = withoutGates(trip, a, b, start, x.return);
    trip = base;
    let stops = (trip.stops || []).map((s) => ({ ...s }));
    if (!stops.length) stops = [{ ...resolvePlace(cityOf(a), a.code), nights: 0 }];
    const own = trip.stops?.length ? trip : { ...trip, stops };
    // An airport of another town joins the route, so the way on from there is a leg to plan
    const joins = !takesAirport(own, 0, a);
    if (!joins) stops[0].iata = a.code;
    // One stop with two airports keeps the one they land at: the flight home leaves from the fare's own (homeFrom in trips.mjs)
    if (b && !takesAirport(own, -1, b)) stops.push(gateAt(b)); else if (b && (stops.length > 1 || joins)) stops.at(-1).iata = b.code;
    if (joins) stops.unshift(gateAt(a));
    // What is booked keeps its days where it can (fitNights); a stop the flights add in front moves the others up by one
    const rows = trip.stops?.length ? schedule(trip) : [], up = rows.length && joins ? 1 : 0;
    const bookedStays = new Set(rows.filter((r) => trip.stays?.[hotels.stayKey(r)]?.booked).map((r) => r.i + up));
    const bookedHops = new Set((rows.length ? legs(trip) : []).filter((l) => l.after >= 0 && l.after < rows.length - 1 && trip.marks?.[l.key]?.booked && !l.selfDrive).map((l) => l.after + up));
    const nights = fitNights(stops.map((st) => st.nights), { total, shift: rows.length ? diffDays(trip.start, start) : 0, stays: bookedStays, hops: bookedHops });
    if (!nights) return { error: `This fare gives ${total} night${total === 1 ? '' : 's'}; the route needs at least ${stops.filter((st) => st.nights > 0).length}, one for each stay. Remove a stop first.` };
    nights.forEach((n, i) => { stops[i].nights = n; });
    // The flight home leaves from a city that is far from the last stay: spend the last night there, so the trip to
    // the airport isn't on the morning of the flight. Not out of a booked stay, or ahead of a booked ride: the reply then
    // points out the tight day (tightNote)
    const end = stops.at(-1), before = stops.at(-2), held = stops.length - 2;
    if (stops.length > 1 && !end.nights && before.nights > 1 && !bookedStays.has(held) && !bookedHops.has(held)) {
      // To the airport, for a stop that is there only for the flights: Narita is further off than Tokyo
      const dist = km(before, end) == null ? null : Math.max(km(before, end), end.gate ? km(before, b) ?? 0 : 0);
      if (dist != null && dist >= TIGHT_KM && hopMode({ ...before, travel: travelOf(before) }, { ...end, travel: travelOf(end) }, dist) !== 'flight') { before.nights -= 1; end.nights = 1; if (end.gate) end.lent = true; }
    }
    const next = {
      ...flownFrom(trip, x.from, !!x.id && !trip.home), start, stops, adults: trip.adults || x.adults,
      ticket: { from: x.from, to: x.to, back_from: x.back_from || x.to, depart: x.depart, arrive: start, return: x.return, price: x.price, currency: x.currency, airline: x.airline, out: x.out || null, back: x.back || null, link: x.link || null, source: x.source, ...(x.adults && { adults: x.adults }), ...(x.children && { children: x.children }) },
      choices: Object.fromEntries(Object.entries(trip.choices || {}).filter(([k, c]) => !c.part && !(c.own && /^(?:out|home)\|/.test(k)))),
    };
    Object.assign(next, carryHops(trip, next));   // a stop that took the fare's airport keeps the rides beside it
    const ls = legs(next);
    const out = ls.find((l) => l.kind === 'out'), home = ls.find((l) => l.kind === 'home');
    // `found`: when the fare itself was found, which can be days before it became the trip's flights (the planner says how old the price is)
    const fare = { currency: x.currency, heads: headsOfFare(next, x), link: x.link || null, source: x.source, at: new Date().toISOString(), ...(x.at && { found: x.at }) };
    if (out) next.choices[out.key] = { ...fare, summary: x.out || `${x.airline}, ${x.from} → ${x.to}`, price: x.price, part: 'out' };
    if (home) next.choices[home.key] = { ...fare, summary: x.back || `${x.airline}, ${x.back_from || x.to} → ${x.from}`, price: 0, part: 'return' };
    // What was picked or booked on the route and is no longer on it; the flights there and back are replaced on purpose
    const was = asWas.stops?.length ? { ...asWas, choices: between(asWas.choices), marks: between(asWas.marks) } : null, gone = was ? bookedFallout(was, next) : null;
    return { trip: next, total, from, left, gone: { dropped: gone ? [...gone.unseen, ...gone.dropped] : [] }, lost: was ? lostPicks(was, next) : [] };
  }
  // What the flights changed about the route, for the reply
  const fitNote = (fit, saved) => `${nightsNote(fit.from, saved.stops, fit.left)}${droppedNote(fit.gone)}${lostNote(fit.lost)}`;
  const fareById = (dr, id) => namedFare(Object.values(dr.deals || {}).flat().find((y) => y.id === id));
  // Why a trip can't take a fare, or null: nothing by that id, or its day out has passed
  const noFare = (x, id) => (!x ? `No fare with id ${id} in the draft. plan_new_trip lists the fares saved for each country.`
    : x.depart < earliest() ? `That fare leaves on ${x.depart}, which has passed. Take one for a later day (plan_new_trip lists them) or save a new one with save_flight_deals.`
    : !isOffered(x) ? 'That fare is no longer offered. Save a new one with save_flight_deals.' : null);

  // The same start asked for again within two minutes: the answer to the first got lost on its way (a phone between networks),
  // or the assistant called twice. The trip made then is shown, and no second one is made. What was asked counts, not only the
  // fare: another name, a new price saved for it, or other dates, nights or travellers in the draft since, are a new wish
  const AGAIN_MS = 2 * 60e3;
  const askedFor = (dr, ...said) => createHash('sha256').update(JSON.stringify([...said, draftSig(dr)])).digest('hex').slice(0, 16);
  const madeJustNow = (dr, asked) => (dr.made?.asked === asked && Date.now() - Date.parse(dr.made.at) < AGAIN_MS ? store.getTrip(owner, dr.made.trip) : null);
  registerAppTool(server, 'start_trip_from_flight', {
    title: 'Start a trip from a flight',
    description: 'Creates a trip from a return fare saved in the new-trip draft: it starts the day the flight lands at its airport and ends the day the flight home leaves, and keeps the fare as the trip\'s outbound and home flights. The traveller\'s wishes and focus area from the draft go with it. The route between can be planned with update_trip; the planner\'s map shows the country\'s must-see places for the traveller to tap. Shows the trip in the planner.',
    inputSchema: { deal_id: z.string().max(40).describe('Deal id from the draft'), name: z.string().min(1).max(80).optional().describe('Name for the trip; made from the area or country and the month if left out') },
    annotations: { title: 'Start a trip from a flight', readOnlyHint: false, destructiveHint: false, openWorldHint: false },
    _meta: { ui: { resourceUri: PLANNER_URI } },
  }, mine(async ({ deal_id, name }) => {
    const dr = draftOf(), x = fareById(dr, deal_id), no = noFare(x, deal_id);
    const asked = askedFor(dr, deal_id, x?.price, x?.currency, name || null), again = madeJustNow(dr, asked);
    if (again) return viewResult(again, `"${again.name}" (${again.id}) was made from this fare just now, so this is that trip, as it is now, and no second one. ${summary(tripView(again))} For another trip from the same fare, give it a name of its own.`, false);
    if (store.countTrips(owner) >= limits.trips) return fail(`Your Got a Plan account already has ${limits.trips} trips, the most it keeps. Delete one with delete_trip first.`);
    if (no) return fail(no);
    const d = destById(x.country);
    const start = x.arrive || x.depart, focus = dr.focus?.[x.country];
    const fit = fitToFare({ stops: [], choices: {}, adults: dr.adults, ...(dr.children?.length && { children: dr.children }) }, x);
    if (fit.error) return fail(fit.error);
    const trip = { ...fit.trip, id: store.newId('trp'), name: name || `${focus?.area || d?.name || cityOf(airport(x.to))} · ${MONTHS[monthOf(start)]} ${start.slice(0, 4)}`,
      country: d?.id || null, wishes: dr.wishes || null, ...(dr.interests?.length && { interests: dr.interests.map((t) => INTEREST_NAME[t] || t) }), area: focus?.area || null, ...(dr.budget ? { budget: dr.budget, budgetCurrency: draftCurrency(dr, airport(dr.homes[0])?.country) } : {}), created: new Date().toISOString() };
    const saved = store.putTrip(owner, trip);
    store.updateDraft(owner, (cur) => ({ ...cur, made: { trip: saved.id, country: x.country || null, at: new Date().toISOString(), asked } }), freshDraft);
    return withAdvice(viewResult(saved, `Created "${saved.name}" (${saved.id}): ${x.depart} to ${x.return}, ${plural(diffDays(start, x.return), 'night')}${start > x.depart ? ' after landing' : ''}, landing at ${x.to}${start > x.depart ? ` on ${start}` : ''} and flying home from ${x.back_from || x.to}. The return fare is saved on both flights.${fareWho(x, trip)}${bagNote(x, dr)}${trip.wishes ? ` The traveller's wishes: "${trip.wishes}".` : ''} ${isShortTrip(saved) ? ROUTED_NOTE : 'The route is still one stop; update_trip with the stops in travel order plans it.'}${pictureNote(saved)}`, false), saved);
  }));

  // A trip without dates gets its first day. What was saved on its numbered days (a pick put on Day 3, a tour, a ride or
  // hotel chosen for a stay) moves by the same number of days, so nothing reads as "saved before the dates moved" and
  // Day 3 stays the third day. Pure until commit(), which writes the picks (kept per person and place, not per trip).
  const ISO = /^\d{4}-\d{2}-\d{2}$/;
  function giveDates(t, start) {
    const by = diffDays(t.start, start);
    const shiftKey = (k) => String(k).split('|').map((seg) => (ISO.test(seg) ? addDays(seg, by) : seg)).join('|');
    const rekey = (m) => (m ? Object.fromEntries(Object.entries(m).map(([k, v]) => [shiftKey(k), v])) : m);
    const { undated, lengthOpen, ...rest } = t;   // with dates the length is the traveller's own
    const trip = { ...rest, start };
    for (const k of ['choices', 'rides', 'marks', 'stays', 'stayOptions']) if (trip[k]) trip[k] = rekey(trip[k]);
    if (trip.activities) trip.activities = Object.fromEntries(Object.entries(trip.activities).map(([k, a]) => [k, { ...a, ...(a.date && { date: addDays(a.date, by) }), ...(a.was && { was: a.was.map((w) => (w.date ? { ...w, date: addDays(w.date, by) } : w)) }) }]));
    // each place once, against the stays as they were: a place visited twice never moves a pick twice
    const rows = schedule(t), at = (place) => rows.filter((r) => r.place === place);
    const commit = () => { for (const place of by ? new Set(rows.map((r) => r.place)) : []) store.shiftPicks(owner, place, (date) => (at(place).some((r) => r.arrive <= date && date <= r.depart) ? addDays(date, by) : date)); };
    return { trip, commit };
  }
  // A country started without dates: its must-see places from Got a Plan's own list, with the nights each is worth, so
  // the first answer can name them and say how long they take together. The planner shows the same places to keep.
  function mustSeesNote(trip, country) {
    const start = trip.stops[0], fold = (n) => String(n).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
    const far = (p) => km(start, p) ?? 1e9;
    // towns to stay in, and the sights with none of them near that people go to all the same (Ha Long Bay, the Serengeti, the
    // Grand Canyon); not the start itself or a place beside it; the day trips from the start apart
    const all = [];
    for (const p of routePlaces(trip).places) {
      if (!p.why || fold(p.name) === fold(start.place) || far(p) < 12) continue;
      if (p.kind !== 'sight' || p.town || !all.some((q) => (km(p, q) ?? 1e9) <= DAY_TRIP_KM)) all.push(p);
    }
    const stops = all.filter((p) => !dayTrip(start, p)), near = all.filter((p) => dayTrip(start, p)).slice(0, 3);
    if (!stops.length) return ' The route is still one stop; update_trip with the stops in travel order plans it.';
    // the first eight, as the list starts with the places a first visit is about, or the ones that fit the wishes best
    const ranked = stops.some((p) => richness(p)) ? [...stops].sort((a, b) => richness(b) - richness(a)).slice(0, 8) : stops.slice(0, 8);
    const names = `Must-see places in ${country} from Got a Plan's own list, to name in your answer: ${ranked.map((p) => `${p.name} (${p.why})`).join('; ')}.${near.length ? ` Day trips from ${start.place}, which need no night of their own: ${near.map((p) => p.name).join(', ')}.` : ''}`;
    if (!trip.lengthOpen) return ` ${names} The trip has ${plural(trip.stops.reduce((n, x) => n + x.nights, 0), 'night')}, as the traveller said: ask which places they want, and the route is fitted into those nights (update_trip with the stops in travel order, or the planner's map).`;
    return ` ${names} As a rule of thumb each place kept as a stop is worth about two nights, on top of the ${plural(start.nights, 'night')} in ${start.place}: say so when they ask how long they need, and ask which places they want. The planner opens on these places to keep and builds the route and its nights from the ones kept; or save the route yourself with update_trip (stops in travel order, with nights).`;
  }
  // Flights fitted to a trip without dates give it its dates: fitted once to learn the first day, then again on the dated trip
  const fitDated = (t, fit) => {
    const a = fit(t);
    if (!t.undated || a.error) return { ...a, commit: () => {} };
    const d = giveDates(t, a.trip.start);
    return { ...fit(d.trip), commit: d.commit };
  };

  // What of the draft a trip without flights is made from: the screen it is on and the fares found don't matter
  const draftSig = (dr) => createHash('sha256').update(JSON.stringify([dr.country, dr.compare, dr.from, dr.until, dr.datesSet, dr.minNights, dr.maxNights, dr.nightsSet, dr.adults, dr.children, dr.budget, dr.budgetCurrency, dr.wishes, dr.interests, dr.focus].map((x) => x ?? null))).digest('hex').slice(0, 16);
  registerAppTool(server, 'start_trip_without_flights', {
    title: 'Start a trip without a flight',
    description: 'Creates a trip from the new-trip draft for a traveller who needs no flight (they drive or take the train from home, or arrange the way there themselves): no departure airport and no fare are needed. It starts on the draft\'s first free day with one stop in the country\'s main city (the focus area\'s when the draft has one), for the draft\'s trip length, with the traveller\'s wishes and budget. The route is then planned with update_trip or on the planner\'s map. When the traveller starts from home, add their home town as a 0-night first and last stop with update_trip so the drives to and from home show. Shows the trip in the planner.',
    inputSchema: { country: z.string().min(2).max(60).optional().describe('The country; the draft\'s chosen country when left out'), name: z.string().min(1).max(80).optional().describe('Name for the trip; made from the area or country and the month if left out'), centre: z.boolean().optional().describe('The free window is a whole month or season, not days the traveller named: the trip starts in the middle of it, not on its first day'),
      self_drive: z.boolean().optional().describe(SELF_DRIVE_TEXT) },
    annotations: { title: 'Start a trip without a flight', readOnlyHint: false, destructiveHint: false, openWorldHint: false },
    _meta: { ui: { resourceUri: PLANNER_URI } },
  }, mine(async ({ country, name, centre, self_drive }) => {
    const dr = { ...draftOf() }, of = draftSig(dr);
    // The assistant and the traveller can both start it: a draft unchanged since it made a trip that still exists gives that trip
    const made = dr.made?.of === of ? store.getTrip(owner, dr.made.trip) : null;
    if (made && (!country || findDest(country)?.id === made.country) && (!name || name === made.name) && (!self_drive || made.selfDrive)) return viewResult(made, `"${made.name}" (${made.id}) was already made from this draft, so this is that trip, as it is now, and no second one. ${summary(tripView(made))} For another trip, start a new draft with plan_new_trip (reset).`, false);
    if (store.countTrips(owner) >= limits.trips) return fail(`Your Got a Plan account already has ${limits.trips} trips, the most it keeps. Delete one with delete_trip first.`);
    if (country && !findDest(country)) return fail(destIds([country]).error);
    const d = country ? findDest(country) : destById(dr.country || (dr.compare?.length === 1 ? dr.compare[0] : null));
    if (!d) return fail('No country chosen yet: choose one with plan_new_trip (country), or give country.');
    // No dates from the traveller: the trip starts without them (days numbered, see undatedText). Its stored first day is
    // a stand-in a month ahead, so stays and legs keep their keys; nothing dated is shown or linked until update_trip sets a start
    const undated = dr.datesSet === false;
    const focus = dr.focus?.[d.id];
    // The range is for comparing fares ("a week" is 6 to 9 nights): the trip takes the middle of it, rounded down
    const middle = Math.floor(((dr.minNights || 14) + (dr.maxNights || 14)) / 2);
    if (undated) { dr.from = addDays(new Date().toISOString().slice(0, 10), 30); dr.until = addDays(dr.from, dr.nightsSet ? middle : UNDATED_NIGHTS); }
    if (dr.from < earliest()) return fail(`The draft's dates start ${dr.from}, which has passed; set new ones with plan_new_trip (free_from, free_until).`);
    // Free days no longer than the longest trip wanted are the trip itself
    const free = diffDays(dr.from, dr.until), nights = Math.max(1, undated || free <= (dr.maxNights || 14) ? free : middle);
    if (!undated && centre && diffDays(dr.from, dr.until) > nights) dr.from = addDays(dr.from, Math.floor((diffDays(dr.from, dr.until) - nights) / 2));   // a whole month stays open: mid-month, not the 1st
    // Without a focus, a short one-city request ("5 days in Florence") starts in the one place the traveller's words name
    const named = focus || nights > SHORT_TRIP_NIGHTS ? null : namedPlace(d.cc, d.name, dr.wishes), area = focus?.area || named?.name || null;
    const main = arrivalsOf(d, dr.focus)[0], a = main ? airport(main.code) : null;
    const place = named ? resolvePlace(named.name, null, { countries: [d.cc] }) : resolvePlace(a ? cityOf(a) : d.name, a?.code, a ? {} : { lat: d.lat, lon: d.lon, land: d.cc });
    const trip = setTravel({ id: store.newId('trp'), name: name || (undated ? (dr.nightsSet ? `${area || d.name} · ${plural(nights + 1, 'day')}` : area || d.name) : `${area || d.name} · ${MONTHS[monthOf(dr.from)]} ${dr.from.slice(0, 4)}`), start: dr.from, ...(undated && { undated: true, ...(area && { routed: true }), ...(!dr.nightsSet && { lengthOpen: true }) }), adults: dr.adults, ...(dr.children?.length && { children: dr.children }),
      home: null, stops: [{ ...place, nights }], choices: {}, country: d.id, wishes: dr.wishes || null, ...(dr.interests?.length && { interests: dr.interests.map((t) => INTEREST_NAME[t] || t) }), area,
      ...(dr.budget ? { budget: dr.budget, budgetCurrency: draftCurrency(dr, d.cc) } : {}), created: new Date().toISOString() }, { selfDrive: self_drive || undefined });
    const saved = store.putTrip(owner, trip);
    // With no place in the words that the list knows, the stop is a guess: a town they did name takes its place
    const guess = !area && trip.wishes ? ` ${place.place} is only ${d.name}'s main city: if their wishes name another place, put the trip there first (update_trip with that stop).` : '';
    store.updateDraft(owner, (cur) => ({ ...cur, made: { trip: saved.id, country: d.id, at: new Date().toISOString(), of } }), freshDraft);
    if (undated) return withAdvice(viewResult(saved, `Created "${saved.name}" (${saved.id}) with no dates yet: ${plural(nights, 'night')} in ${place.place}, shown as Day 1 to Day ${nights + 1}${dr.nightsSet ? '' : ' (a first guess at the length, since the traveller gave none; set_nights changes it)'}.${trip.wishes ? ` The traveller's wishes: "${trip.wishes}".` : ''} Don't ask for dates or an airport now. Next, the things to see and do: save the well-known sights and a few places to eat for ${place.place} with save_local_picks, and the planner lays them out over the days at once. Hotel, flight and calendar links wait until the traveller gives dates; update_trip with start then sets the first day.${area ? '' : mustSeesNote(saved, d.name)}${pictureNote(saved)}`, false), saved);
    return withAdvice(viewResult(saved, `Created "${saved.name}" (${saved.id}) without flights: ${plural(nights, 'night')} from ${dr.from}, one stop so far in ${place.place}.${nights < dr.minNights ? ` The dates leave only ${plural(nights, 'night')}, fewer than the ${dr.minNights} wanted.` : ''}${trip.wishes ? ` The traveller's wishes: "${trip.wishes}".` : ''}${guess} ${isShortTrip(saved) ? (guess ? 'A short trip: one place is the route, and the planner asks for no route options.' : ROUTED_NOTE) : 'The route is still one stop; update_trip with the stops in travel order plans it.'} Don't ask for an airport.${pictureNote(saved)}`, false), saved);
  }));

  server.registerTool('set_trip_fare', {
    title: 'Change a trip\'s flights',
    description: 'Moves a trip to another return fare saved in the new-trip draft: the trip then starts the day that flight lands and ends the day the flight home leaves. Nights are added to the longest stay, or taken from the longest stays; an arrival or departure airport that isn\'t on the route joins it as a stop with no nights. The fare replaces the trip\'s outbound and home flights.',
    inputSchema: { trip_id: z.string().max(40).describe('Trip id from create_trip or list_trips'), deal_id: z.string().max(40).describe('Deal id from the draft') },
    annotations: { title: 'Change a trip\'s flights', readOnlyHint: false, destructiveHint: true, openWorldHint: false },
  }, mine(async ({ trip_id, deal_id }) => {
    const t = store.getTrip(owner, trip_id);
    if (!t) return noTrip(trip_id);
    const x = fareById(draftOf(), deal_id), no = noFare(x, deal_id);
    if (no) return fail(no);
    // A flight there or back that is booked stays: another fare over it would carry its booked mark and reference
    const held = legs(t).filter((l) => l.mode === 'flight' && (l.kind === 'out' || l.kind === 'home') && t.marks?.[l.key]?.booked)
      .map((l) => `the flight ${l.from} → ${l.to} on ${l.date}${t.marks[l.key].note ? ` (${t.marks[l.key].note})` : ''}`);
    if (held.length) return fail(`Nothing changed: the traveller has booked ${held.join(' and ')}. If that booking was cancelled or changed, mark the flight not booked (mark_leg) and choose the fare again. Flights booked instead go in with add_booked_flight.`);
    const fit = fitDated(t, (y) => fitToFare(y, x));
    if (fit.error) return fail(fit.error);
    fit.commit();
    // A mark or a reference left on these days by an earlier booking is not this fare's
    const flown = new Set(legs(fit.trip).filter((l) => l.kind === 'out' || l.kind === 'home').map((l) => l.key));
    fit.trip.marks = Object.fromEntries(Object.entries(fit.trip.marks || {}).filter(([k]) => !flown.has(k)));
    // Starting routes saved before they were retired are fitted to the old flights, so they go
    const kept = t.options?.filter((o) => !o.starter);
    const saved = putMoved(t, { ...fit.trip, country: t.country || x.country, ...(t.options ? { options: kept?.length ? kept : undefined } : {}) });
    const moved = saved.start !== t.start || endDate(saved) !== endDate(t), season = seasonNote(t, saved);
    return withSeason(viewResult(saved, `"${saved.name}" now flies ${x.from} → ${x.to} on ${x.depart} and home from ${x.back_from || x.to} on ${x.return} (${x.airline}, ${x.currency} ${Math.round(x.price)} for ${x.adults ? dealHeads(x) : headsOf(saved)}).${fareWho(x, saved)}${moved ? ` The trip now runs ${saved.start} to ${endDate(saved)}, ${plural(fit.total, 'night')}.` : ''}${fitNote(fit, saved)}${movedNote(tripView(saved))}${season}`), season);
  }));

  // ---- flights the traveller already booked themselves: no search, the leg is booked, the trip fits their times
  const HHMM = z.string().regex(/^([01]?\d|2[0-3]):[0-5]\d$/, 'a time as HH:MM, local at the airport');
  const ownIn = z.object({
    from: IATA.describe('Airport the flight leaves from'), to: IATA.describe('Airport the flight lands at'),
    date: DATE.describe('Day the flight leaves, local'),
    departs: HHMM.optional().describe('Departure time, local at the departure airport'),
    arrives: HHMM.optional().describe('Arrival time, local at the arrival airport'),
    arrive_date: DATE.optional().describe('Day it lands, when that is after the day it leaves'),
    number: z.string().max(40).optional().describe('Flight number or numbers, e.g. "LH 772" or "QR 70, QR 970"'),
    airline: z.string().max(80).optional().describe('The airline\'s name or 2-letter IATA code'),
  });
  const pad = (t) => (t ? t.padStart(5, '0') : t);
  // "Lufthansa LH 772, 21:10 FRA → 13:40 SGN (+1)": the line the planner's ticket and the calendar read times from
  function ownLine(f) {
    const lands = f.arrive_date && f.arrive_date > f.date ? diffDays(f.date, f.arrive_date) : 0;
    const who = [f.airline ? airlineName(f.airline) : null, f.number].filter(Boolean).join(' ');
    const times = f.departs && f.arrives ? `${pad(f.departs)} ${f.from.toUpperCase()} → ${pad(f.arrives)} ${f.to.toUpperCase()}${lands ? ` (+${lands})` : ''}`
      : f.departs ? `${pad(f.departs)} ${f.from.toUpperCase()} → ${f.to.toUpperCase()}` : `${f.from.toUpperCase()} → ${f.to.toUpperCase()}`;
    return withAirlineName(who ? `${who}, ${times}` : times);
  }
  const ownPrice = (price, currency) => (price == null ? null : { price, currency: (currency || 'EUR').toUpperCase() });
  function checkOwn(f) {
    if (!f) return null;
    if (!airport(f.from) || !airport(f.to)) return `Unknown airport code in ${f.from} → ${f.to}.`;
    if (f.from.toUpperCase() === f.to.toUpperCase()) return `A flight from ${f.from} to itself.`;
    if (f.arrive_date && f.arrive_date < f.date) return `A flight can't land (${f.arrive_date}) before it leaves (${f.date}).`;
    return null;
  }
  // What a leg has before a booked flight is told for it: its choice and its mark, which can hold a price or a note typed for a flight not saved yet
  const hadFor = (t, key) => { const c = t.choices?.[key], m = t.marks?.[key]; return c || m?.paid || m?.note ? { c: c || {}, m } : null; };
  // Fits a trip to booked flights: out sets the first day (the day it lands), back the last; a side not given keeps the
  // trip's own day, or `nights` after landing. Booked legs get the flight and a booked mark with the booking reference.
  function fitOwn(trip, { out, back, nights, booking_ref, price, currency, replace }) {
    const stops = trip.stops || [];
    const t = trip.ticket || {};
    const same = (f, from, to, date) => String(f.from).toUpperCase() === from && String(f.to).toUpperCase() === to && f.date === date;
    // One trip follows one traveller's flights: a different flight booked on a side that already has one is not
    // saved over it without a word (a second traveller's flight belongs in a trip of its own)
    if (t.own && !replace) {
      const side = (f, was, where) => `This trip already has a booked flight ${where}: ${was}. ${ownLine(f)} on ${f.date} is a different one. If the traveller changed that booking and this replaces it, save it again with replace true; if it is another traveller's flight, make a trip of its own for it.`;
      if (out && t.out && !same(out, t.from, t.to, t.depart)) return { error: side(out, `${t.out} on ${t.depart}`, 'out') };
      if (back && t.back && !same(back, t.back_from, t.from, t.return)) return { error: side(back, `${t.back} on ${t.return}`, 'home') };
    }
    const firstIata = stops[0]?.iata, lastIata = stops.at(-1)?.iata;
    const land = out ? (out.arrive_date && out.arrive_date > out.date ? out.arrive_date : out.date) : trip.start;
    const ret = back ? back.date : nights ? addDays(land, nights) : stops.length ? endDate(trip) : null;
    if (!ret) return { error: 'Give the flight home, or how many nights the trip is.' };
    const homeCode = (out?.from || back?.to || trip.home || '').toUpperCase();
    if (!homeCode) return { error: 'Give the flight out, so Got a Plan knows where home is.' };
    const x = {
      from: homeCode, to: (out?.to || firstIata || back?.from || '').toUpperCase(), back_from: (back?.from || lastIata || out?.to || '').toUpperCase(),
      depart: out ? out.date : t.depart || trip.start, arrive: land, return: ret,
      price: price ?? null, currency: (currency || t.currency || 'EUR').toUpperCase(), airline: out?.airline || out?.number || back?.airline || back?.number || t.airline || 'Your booking',
      out: out ? ownLine(out) : t.out || null, back: back ? ownLine(back) : t.back || null, link: null, source: 'Your booking',
    };
    if (!airport(x.to) || !airport(x.back_from)) return { error: 'Got a Plan needs the airports the trip lands at and flies home from.' };
    const fit = fitToFare(trip, x);
    if (fit.error) return fit;
    const next = fit.trip;
    const before = stops.length ? legs(trip) : [], ls = legs(next);
    const outLeg = ls.find((l) => l.kind === 'out'), homeLeg = ls.find((l) => l.kind === 'home');
    const had = (kind) => { const l = before.find((y) => y.kind === kind); return l ? hadFor(trip, l.key) : null; };
    const was = { out: had('out'), home: had('home') };
    const give = (f, w, there) => f && { line: ownLine(f), same: !!t.own && there && sameFlight(w?.c, ownLine(f), replace) };
    const own = ownFlights({ trip, was, told: ownPrice(price, currency), ref: booking_ref,
      sent: { out: give(out, was.out, out && same(out, t.from, t.to, t.depart)), home: give(back, was.home, back && same(back, t.back_from, t.from, t.return)) } });
    const choices = Object.fromEntries(Object.entries(next.choices).filter(([k]) => k !== outLeg?.key && k !== homeLeg?.key));
    const marks = { ...(next.marks || {}) };
    for (const [leg, f, x] of [[outLeg, out, own.out], [homeLeg, back, own.home]]) {
      if (!leg || !x || (!f && !trip.choices?.[leg.key])) continue;      // a side not given keeps the flight it had, when the leg is still the same
      choices[leg.key] = x.c;
      if (x.m) marks[leg.key] = x.m;
    }
    next.ticket = { ...next.ticket, own: true, price: own.fare?.price ?? null, currency: own.fare?.currency || next.ticket.currency };
    return { ...fit, trip: { ...next, choices, marks }, outLeg, homeLeg };
  }
  const ownSaid = (out, back) => [out ? `out ${ownLine(out)} on ${out.date}` : null, back ? `home ${ownLine(back)} on ${back.date}` : null].filter(Boolean).join(', ');

  registerAppTool(server, 'add_booked_flight', {
    title: 'Add a flight already booked',
    description: 'Saves flights the traveller booked themselves, such as ones read from a booking confirmation, so no flight search is needed and the legs show as booked. '
      + 'Without trip_id it starts a new trip from them, like start_trip_from_flight: from the day the flight out lands to the day the flight home leaves (or nights after landing when there is no flight home yet), with the new-trip draft\'s wishes and focus. '
      + 'With trip_id it fits that trip to them: the flight out sets the first day, the flight home the last, nights move as with set_trip_fare. '
      + 'With trip_id and leg_key it saves one flight for that leg of the route, booked; for a leg between stops the flight has to leave on the leg\'s day. '
      + 'Times are local at each airport and go in the trip\'s calendar. Shows the trip in the planner.',
    inputSchema: {
      trip_id: z.string().max(40).optional().describe('Trip id from create_trip or list_trips; left out, a new trip is started from these flights'),
      leg_key: z.string().max(80).optional().describe('With trip_id: the leg this one flight is for (give it as out)'),
      out: ownIn.optional().describe('The flight out, or with leg_key the flight for that leg'),
      back: ownIn.optional().describe('The flight home'),
      nights: z.number().int().min(1).max(120).optional().describe('For a new trip with no flight home yet: nights after landing'),
      booking_ref: z.string().max(40).optional().describe('Booking reference (PNR), kept as the legs\' note'),
      price: z.number().nonnegative().max(1e9).optional().describe('What the traveller paid, all travellers, both ways'),
      currency: CURRENCY.optional().describe('Currency of price, a 3-letter code; give it whenever price is given (EUR is assumed if left out)'),
      adults: z.number().int().min(1).max(9).optional().describe('Number of adults travelling; the trip\'s or the draft\'s if left out'),
      country: z.string().min(2).max(60).optional().describe('For a new trip: the country it is in, when not the arrival airport\'s'),
      name: z.string().min(1).max(80).optional().describe('Name for a new trip; made from the area or country and the month if left out'),
      replace: z.boolean().optional().describe('True when a flight already booked on this trip was changed and this one replaces it; without it a different flight on the same side is refused'),
    },
    annotations: { title: 'Add a flight already booked', readOnlyHint: false, destructiveHint: true, openWorldHint: false },
    _meta: { ui: { resourceUri: PLANNER_URI } },
  }, mine(async ({ trip_id, leg_key, out, back, nights, booking_ref, price, currency, adults, country, name, replace }) => {
    if (!out && !back) return fail('Give the flight out (out), the flight home (back), or both.');
    const bad = checkOwn(out) || checkOwn(back);
    if (bad) return fail(bad);
    if (out && back && back.date < (out.arrive_date || out.date)) return fail(`The flight home (${back.date}) leaves before the flight out lands.`);
    const money = { booking_ref, price, currency, replace };

    if (trip_id && leg_key) {
      const t = store.getTrip(owner, trip_id);
      if (!t) return noTrip(trip_id);
      const f = out || back;
      const l = legs(t).find((y) => y.key === leg_key);
      if (!l) return fail(`Trip ${trip_id} has no leg ${leg_key}. Its legs are: ${legs(t).map((y) => y.key).join(', ')}.`);
      // From or to the home airport, also where the trip had a drive or a train there until now
      const end = l.kind === 'out' || l.after === -1 ? 'out' : l.kind === 'home' || l.after === t.stops.length - 1 ? 'home' : null;
      if (end) {
        const fit = fitDated(t, (y) => fitOwn(y, { ...money, ...(end === 'out' ? { out: f } : { back: f }) }));
        if (fit.error) return fail(fit.error);
        fit.commit();
        const saved = putMoved(t, fit.trip), season = seasonNote(t, saved);
        return withSeason(viewResult(saved, `Saved your booked flight ${end === 'out' ? 'out' : 'home'}: ${ownLine(f)} on ${f.date}, marked booked. "${saved.name}" runs ${saved.start} to ${endDate(saved)}.${fitNote(fit, saved)}${movedNote(tripView(saved))}${season}`, false), season);
      }
      if (t.undated) return fail(`This trip has no dates yet, so the leg ${l.fromName} → ${l.toName} has no day: set the trip's first day with update_trip (start) so the leg falls on ${f.date}, then save the flight.`);
      if (f.date !== l.date) return fail(`The leg ${l.fromName} → ${l.toName} is on ${l.date}, the flight leaves on ${f.date}. Change the nights before it with set_nights first, so the leg falls on that day.`);
      if (!replace && t.marks?.[leg_key]?.booked && t.choices?.[leg_key]?.own && t.choices[leg_key].summary !== ownLine(f)) return fail(`${l.fromName} → ${l.toName} already has a booked flight: ${t.choices[leg_key].summary}. If the traveller changed that booking and this replaces it, save it again with replace true; if it is another traveller's flight, make a trip of its own for it.`);
      const c = t.choices?.[leg_key], line = ownLine(f), { home: own } = ownFlights({ trip: t, was: { home: hadFor(t, leg_key) }, sent: { home: { line, same: sameFlight(c, line, replace) } }, told: ownPrice(price, currency), ref: booking_ref });
      const choices = { ...withoutLeg(t.choices, legs(t), leg_key), [leg_key]: own.c }, marks = { ...(t.marks || {}), [leg_key]: own.m };
      return viewResult(store.putTrip(owner, { ...t, choices, marks }), `Saved your booked flight for ${l.fromName} → ${l.toName}: ${ownLine(f)} on ${f.date}, marked booked.`, false);
    }

    if (trip_id) {
      const t = store.getTrip(owner, trip_id);
      if (!t) return noTrip(trip_id);
      const fit = fitDated(t, (y) => fitOwn({ ...y, adults: adults || y.adults }, { out, back, ...money }));
      if (fit.error) return fail(fit.error);
      fit.commit();
      const saved = putMoved(t, forEveryone(fit.trip, t)), season = seasonNote(t, saved);
      return withSeason(viewResult(saved, `Saved your booked flights (${ownSaid(out, back)}), marked booked. "${saved.name}" now runs ${saved.start} to ${endDate(saved)}, ${plural(fit.total, 'night')}.${fitNote(fit, saved)}${movedNote(tripView(saved))}${season}`, false), season);
    }

    if (!out) return fail('A new trip needs the flight out; give the flight home as back.');
    if (!back && !nights) return fail('Give the flight home (back), or how many nights the trip is (nights).');
    if (store.countTrips(owner) >= limits.trips) return fail(`Your Got a Plan account already has ${limits.trips} trips, the most it keeps. Delete one with delete_trip first.`);
    const dr = draftOf();
    const arr = airport(out.to);
    const d = (country && findDest(country)) || findDest(arr?.country || '') || (dr.focus?.[dr.country]?.airports?.includes(arr?.code) ? destById(dr.country) : null);   // to a place on no list: the draft's country only when its area has that airport
    // The draft's children, budget and wishes are for the trip it is about, not for every flight booked beside it
    const about = draftIsAbout(dr, d);
    const fit = fitOwn({ stops: [], choices: {}, adults: adults || dr.adults || 2, ...(about && dr.children?.length && { children: dr.children }) }, { out, back, nights, ...money });
    if (fit.error) return fail(fit.error);
    const focus = d ? dr.focus?.[d.id] : null;
    const start = fit.trip.start;
    const trip = { ...fit.trip, id: store.newId('trp'), adults: adults || dr.adults || 2,
      name: name || `${focus?.area || d?.name || cityOf(arr)} · ${MONTHS[monthOf(start)]} ${start.slice(0, 4)}`,
      country: d?.id || null, wishes: about ? dr.wishes || null : null, ...(about && dr.interests?.length && { interests: dr.interests.map((t) => INTEREST_NAME[t] || t) }), area: focus?.area || null, ...(about && dr.budget ? { budget: dr.budget, budgetCurrency: draftCurrency(dr, airport(dr.homes[0])?.country) } : {}), created: new Date().toISOString() };
    const saved = store.putTrip(owner, trip);
    if (store.getDraft(owner)) store.updateDraft(owner, (cur) => { const at = new Date().toISOString(); return { ...cur, booked: { trip: saved.id, at }, made: { trip: saved.id, country: saved.country || null, at } }; }, freshDraft);
    return withAdvice(viewResult(saved, `Created "${saved.name}" (${saved.id}) from your booked flights (${ownSaid(out, back)}): ${saved.start} to ${endDate(saved)}, ${plural(fit.total, 'night')}, landing at ${out.to}${back ? ` and flying home from ${back.from}` : '; the flight home is still to choose'}. The booked flights are marked booked.${trip.wishes ? ` The traveller's wishes: "${trip.wishes}".` : ''} ${isShortTrip(saved) ? ROUTED_NOTE : 'The route is still one stop; update_trip with the stops in travel order plans it, keeping the first and last stop.'}${pictureNote(saved)}`, false), saved);
  }));

  server.registerTool('flight_link', {
    title: 'Flight link on Trip.com',
    description: `Makes a link to a Trip.com search for a route and dates, where the traveller can compare live prices from airlines and agencies and book.${tp.linksOn(env) ? ' The link carries Got a Plan\'s Travelpayouts partner ID, so Got a Plan may earn a commission on a booking; the price is the same either way.' : ''}`,
    inputSchema: { from: IATA.describe('Departure airport or city code'), to: IATA.describe('Arrival airport or city code'), depart: DATE.describe('Day the outbound flight leaves'), return: DATE.optional().describe('Day the flight home leaves; a one-way search if left out'), adults: z.number().int().min(1).max(9).optional().describe('Number of adults travelling; 1 if left out'),
      children: z.number().int().min(0).max(8).optional().describe('Children aged 2 to 17 travelling besides the adults'), infants: z.number().int().min(0).max(8).optional().describe('Children under 2, flying on a lap') },
    annotations: { title: 'Flight link on Trip.com', readOnlyHint: true, openWorldHint: true },
  }, mine(async ({ from, to, depart, return: back, adults, children, infants }) => {
    const wrong = badRoute([from, to], { city: true });
    if (wrong) return fail(wrong);
    if (depart < earliest()) return fail(`The flight leaves on ${depart}, which has passed.`);
    if (back && back < depart) return fail('The return date is before the departure date.');
    const url = await tp.flightLink({ from, to, depart, ret: back, adults: adults || 1, children, infants, ...(travellerCurrency() && { currency: travellerCurrency() }) }, { env });
    // A search takes nine seats: a baby on a lap needs none, one without a free lap does
    const grown = adults || 1, seats = grown + (children || 0) + Math.max(0, (infants || 0) - grown), over = seats - 9;
    return { content: [text(url + (over > 0 ? `\nA search takes 9 seats at most, so ${plural(over, 'child', 'children')} of this group ${over === 1 ? 'is' : 'are'} not in it: the price is for 9. Say so, and make a second link for the rest, with an adult in it.` : ''))], structuredContent: { url, partner: tp.linksOn(env) } };
  }));

  // ---- hotels per stop: a Booking.com search for each stop's dates, and the stay the traveller picked
  hotels.registerHotelTools(server, { env, owner, store, mine, noTrip, viewResult });
  if (esimOn(env)) registerEsimTool(server, { env, owner, store, mine, noTrip });
  transport.registerTransportTools(server, { env, owner, store, mine, noTrip, viewResult });
  costs.registerActivityTools(server, { owner, store, mine, noTrip, viewResult });
  // ---- tours and activities: search links to GetYourGuide and Klook for a place (partner links when set up).
  // The in-app tour search (acts.configured) is switched off; its code stays for later.
  {
    const search = acts.configured(env);
    const money = (n, c) => (n == null ? null : `${c === 'EUR' ? '€' : `${c} `}${Math.round(n).toLocaleString('en-GB')}`);
    const actLine = (a, i) => [`${i + 1}. ${a.title}`, a.priceFrom != null ? `from ${money(a.priceFrom, a.currency)}${a.perPerson ? ' pp' : ''}` : null,
      a.rating ? `${a.rating}★ (${a.reviews} reviews)` : null, a.duration || null].filter(Boolean).join(', ')
      + `\n   ${a.links.map((l) => `${l.site}: ${l.url}`).join(' · ')}`;
    server.registerTool('find_activities', {
      title: 'Find tours and activities',
      description: (search ? 'Finds tours, activities and attraction tickets at a place: the most popular ones, or ones matching interests, a budget, the kind of traveller or the travel date. '
        : 'Gives links to search tours, activities and attraction tickets at a place on GetYourGuide and Klook (it does not list tours itself; for what is worth doing there, use get_local_picks and plan_local_picks). ')
        + 'Give a stop of a saved trip (trip_id and stop, its number from 0, or its name as place) or a place: an English city name, or coordinates for a small town. '
        + (search ? `Each result has a price from, rating, duration and links to find and book it on GetYourGuide and Klook (and Viator when it is set up)${tp.linksOn(env) ? ', which carry Got a Plan\'s Travelpayouts partner ID, so Got a Plan may earn a commission on a booking; the price is the same either way' : ''}. `
          + 'Prices are a guide; the booking site shows the live price and availability. To keep one for a stop, save it with save_local_picks (kind "activity", with its booking link as book_url and source_url). Each person has a daily search limit.'
          : `The links open each site's own search${tp.linksOn(env) ? ', and carry Got a Plan\'s Travelpayouts partner ID, so Got a Plan may earn a commission on a booking; the price is the same either way' : ''}.`),
      inputSchema: {
        trip_id: z.string().max(40).optional().describe('Trip id from create_trip or list_trips; with stop or place, the search is for that stop of the trip'),
        stop: z.number().int().min(0).max(19).optional().describe('The stop\'s number in the trip, from 0'),
        place: z.string().min(1).max(80).optional().describe('English city or area name, e.g. "Chiang Mai"; with trip_id, the name of one of its stops, not needed when stop is given'),
        lat: z.number().min(-90).max(90).optional().describe('Latitude of the place, for a small town; give it with lon'),
        lon: z.number().min(-180).max(180).optional().describe('Longitude of the place, for a small town; give it with lat'),
        radius_km: z.number().min(1).max(100).optional().describe('How far around the place to look; default 15 km around coordinates'),
        interests: z.array(z.string().min(1).max(60)).max(6).optional().describe('In the traveller\'s words, e.g. "street food", "snorkelling", "temples"'),
        max_price: z.number().positive().max(10000).optional().describe('Highest price per person, in EUR'),
        traveller_type: z.enum(['solo', 'couple', 'family', 'group']).optional().describe('The kind of group travelling; with a trip stop, solo for one adult and couple for two if left out'),
        date: DATE.optional().describe('The day of the activity, which changes the ranking; with a trip stop, its arrival day is used'),
        limit: z.number().int().min(1).max(20).default(8).describe('Most results to return; 8 if left out'),
      },
      annotations: { title: 'Find tours and activities', readOnlyHint: true, openWorldHint: true },
    }, mine(async ({ trip_id, stop, place, lat, lon, radius_km, interests = [], max_price, traveller_type, date, limit }) => {
      let at, label = place, day = date;
      if (trip_id) {
        const trip = store.getTrip(owner, trip_id);
        if (!trip) return noTrip(trip_id);
        const rows = schedule(trip), named = stop == null && place ? stopsNamed(rows, place) : [];
        if (stop == null && place && !named.length) return fail(`${noStopAt(trip, place)} For the tours of any other place, leave trip_id out.`);
        // A place is the stop of that name: the visit the day is in, or the first
        const s = named.find((r) => day && r.arrive <= day && day <= r.depart) || named[0] || rows[stop ?? 0];
        if (!s) return fail(`"${trip.name}" has ${rows.length} stop${rows.length === 1 ? '' : 's'}, numbered 0 to ${rows.length - 1}.`);
        label = s.place; stop = rows.indexOf(s);
        if (s.lat != null && s.lon != null) at = { lat: s.lat, lon: s.lon };
        if (!day && !trip.undated && s.arrive >= earliest()) day = s.arrive;
        if (!traveller_type) traveller_type = trip.adults === 1 ? 'solo' : trip.adults === 2 ? 'couple' : undefined;
      }
      if (!at && lat != null && lon != null) at = { lat, lon };
      if (!at && label) at = { city: label };
      if (!at) return fail('Give a place, coordinates, or a trip_id and stop.');
      if (day && day < earliest()) return fail(`${day} has already passed.`);
      if (!search) {
        if (!label) return fail('Give a place name, or a trip_id and stop.');
        // A stop of the traveller's own trip is not counted against the day: the planner asks for it each time a stop opens,
        // no supplier is searched and the places are bounded by the trip. A free place name still is.
        if (!trip_id) {
          if (store.usage(owner, 'activities') >= limits.activitiesPerDay) return fail(`You have used today's ${limits.activitiesPerDay} tour look-ups in Got a Plan. The count starts again at 00:00 UTC.`);
          store.bumpUsage(owner, 'activities');
        }
        const { more, partner } = await acts.withBookingLinks([], label, { env });
        return {
          content: [text(`Search tours and activities in ${label}: ${more.map((l) => `${l.site}: ${l.url}`).join(' · ')}`)],
          structuredContent: { provider: null, place: label, trip_id: trip_id || null, stop: trip_id ? stop ?? 0 : null, date: day || null, activities: [], more, partnerLinks: partner },
        };
      }
      if (store.usage(owner, 'activities') >= limits.activitiesPerDay) return fail(`You have used today's ${limits.activitiesPerDay} activity searches in Got a Plan. The count starts again at 00:00 UTC.`);
      // Everyone together: the activity supplier's volumes are controlled
      if (store.usage(ALL, 'activities') >= limits.activitiesAllPerDay) return fail('Got a Plan has used up its tour and activity searches for today, for everyone. They start again at 00:00 UTC. The traveller can still search GetYourGuide or Klook for the place.');
      store.bumpUsage(owner, 'activities');
      store.bumpUsage(ALL, 'activities');
      const query = { at, radiusKm: radius_km || (at.lat != null ? 15 : undefined), interests, maxPrice: max_price, travellerType: traveller_type, date: day, limit };
      let list;
      try {
        list = await acts.searchActivities(query, { env });
        // A town with few listings by its name: look around its coordinates instead, or a wider circle
        if (!list.length && at.lat != null && !radius_km) list = await acts.searchActivities({ ...query, radiusKm: 40 }, { env });
      } catch (e) {
        if (e.code === 'no_place') return fail(`There are no tours or activities for ${label || 'that point'}. Try the nearest larger town, or coordinates with a wider radius_km.`);
        return fail(e.message || 'The activity search failed. Try again in a minute.');
      }
      const { activities, more, partner } = await acts.withBookingLinks(list, label, { env });
      const where = label || `${at.lat.toFixed(3)}, ${at.lon.toFixed(3)}`;
      const head = activities.length
        ? `${acts.name}: ${activities.length} tour${activities.length === 1 ? '' : 's'} and activities in ${where}${interests.length ? ` for ${interests.join(', ')}` : ''}${max_price ? `, up to ${money(max_price, 'EUR')}` : ''}.`
        : `${acts.name} found no tours or activities in ${where}${interests.length || max_price ? ' with those filters' : ''}.`;
      return {
        content: [text([head, ...activities.map(actLine), more.length ? `More in ${where}: ${more.map((l) => `${l.site}: ${l.url}`).join(' · ')}` : null].filter(Boolean).join('\n'))],
        structuredContent: { provider: acts.name, place: where, trip_id: trip_id || null, stop: trip_id ? stop ?? 0 : null, date: day || null, activities, more, partnerLinks: partner },
      };
    }));
  }

  // ---- the trip in the traveller's own calendar app
  const calText = (trip, links, fresh) => {
    const n = cal.tripEvents(trip, {}).events.length;
    return [`${fresh ? 'A new calendar link' : 'The calendar link'} for "${trip.name}" (${trip.start} to ${endDate(trip)}): an event for each stop, flight, ferry and drive, with the hotels and the dated tours and activities saved for it.`,
      `Apple Calendar (iPhone, iPad, Mac): ${links.webcal}`,
      `Google Calendar, which also shows it on Android: ${links.google}`,
      `The calendar file itself, for any other app: ${links.ics}`,
      `The same trip as a page to share with the people travelling along, or to print or save as a PDF: ${links.page}`,
      'Subscribed this way, the calendar follows changes to the trip (calendar apps check every few hours). Anyone with either link can see the trip; a new link stops the old ones.',
      n ? '' : 'The trip has no events yet.'].filter(Boolean).join('\n');
  };
  server.registerTool('calendar_link', {
    title: 'Add a trip to my calendar',
    description: 'Gives a link that adds a saved trip to the traveller\'s own calendar app (Apple Calendar, Google Calendar on Android or the web, Outlook and others): an all-day event for each stop with its hotel and local picks, an event for each flight, ferry and drive at its times when known, and each saved tour or activity that has a date. '
      + 'The calendar is a subscription, so later changes to the trip show up by themselves. action "new" makes a new link and stops the old one; "stop" switches the link off.',
    inputSchema: { trip_id: z.string().max(40).describe('Trip id from create_trip or list_trips'), action: z.enum(['get', 'new', 'stop']).optional().describe('"get" (default) gives the link, making one the first time') },
    annotations: { title: 'Add a trip to my calendar', readOnlyHint: false, destructiveHint: true, openWorldHint: false },
  }, mine(async ({ trip_id, action = 'get' }) => {
    const t = store.getTrip(owner, trip_id);
    if (!t) return noTrip(trip_id);
    if (t.undated && action !== 'stop') return fail(NO_DATES('a calendar'));
    if (action === 'stop') {
      if (!t.calendar) return { content: [text(`"${t.name}" has no calendar link.`)], structuredContent: { trip_id, links: null } };
      const { calendar, ...rest } = t;
      store.putTrip(owner, rest);
      return { content: [text(`The calendar link for "${t.name}" is off. Calendars subscribed to it stop updating and lose its events.`)], structuredContent: { trip_id, links: null } };
    }
    if (!cal.publicBase(env)) {
      // Running on the traveller's own computer: no address a calendar app could reach, so the file itself
      const ics = cal.tripCalendar(t, Object.fromEntries(schedule(t).map((s) => [s.place, store.getPicks(owner, s.place)])));
      return { content: [text(`This Got a Plan server has no public address (PUBLIC_URL is not set), so it can't give a calendar link. The trip as an .ics calendar file:\n\n${ics}`)], structuredContent: { trip_id, links: null, ics } };
    }
    let trip = t, fresh = false;
    if (!t.calendar?.token || action === 'new') {
      trip = store.putTrip(owner, { ...t, calendar: { token: cal.newCalendarToken(), created: new Date().toISOString() } });
      fresh = action === 'new';
    }
    const links = cal.calendarLinks(trip.calendar.token, env);
    return { content: [text(calText(trip, links, fresh))], structuredContent: { trip_id, name: trip.name, links } };
  }));

  // ---- local picks: Claude researches on the traveller's own plan, this server keeps the result
  const pick = z.object({
    name: z.string().min(1).max(80).describe('Name of the place or experience'),
    kind: z.enum(['food', 'drink', 'beach', 'view', 'activity', 'stay', 'shop', 'other']).describe('What kind of pick it is'),
    why: z.string().min(1).max(300).describe('What locals or recent visitors say, in one or two sentences'),
    area: z.string().max(80).optional().describe('The neighbourhood or area of the place it is in'),
    source_url: webLink().describe('The post, thread or article the pick comes from'),
    book_url: webLink().optional().describe('For a tour or ticket: where to book it, e.g. its GetYourGuide or Klook link from find_activities'),
    price_from: z.number().nonnegative().max(1e9).optional().describe('Lowest price to expect, in currency'),
    currency: CURRENCY.optional().describe('Currency of price_from, a 3-letter code'),
    date: DATE.optional().describe('For a tour or ticket the traveller plans on a set day: that day, so it shows in their calendar'),
    time: z.string().max(20).optional().describe('Its start time as HH:MM local, or "HH:MM–HH:MM"'),
    lat: z.number().min(-90).max(90).optional().describe('Where it is, when known, so the planner can show it on the map and fly there when the traveller taps it in their day plan'),
    lon: z.number().min(-180).max(180).optional().describe('Give both lat and lon, or neither'),
    wiki: z.string().min(1).max(120).optional().describe('Title of the English Wikipedia article about this very place, when it has one ("Hoi An", "Wat Pho"): the planner shows that article\'s photo. Leave it out when unsure; never the article of the town or country it is in'),
    day_trip: z.boolean().optional().describe('True when it is a whole-day outing away from the stop (Sintra, a boat trip), so the day plan gives it a whole day'),
    closed: z.array(z.enum(WEEKDAYS)).max(6).optional().describe('The weekdays it is closed, such as ["tue"] for the Louvre, when its own page or the source says so: the day plan puts it on another day. Leave it out when you don\'t know; [] when a day saved before was wrong and it opens every day'),
    status: z.enum(['keep', 'skip']).optional().describe('Only when the traveller already said: "keep" for one they want to do, "skip" for one they don\'t'),
  }).refine((p) => (p.lat == null) === (p.lon == null), { message: 'Give both lat and lon, or neither' });
  const SLOT = z.enum(['morning', 'afternoon', 'evening']);

  // Their trips with a stay at the place that is not over: only there a card can show what is found for it
  const tripsAhead = (place) => { const key = store.placeKey(place), now = new Date().toISOString().slice(0, 10); return store.listTrips(owner).filter((t) => schedule(t).some((r) => r.nights > 0 && store.placeKey(r.place) === key && (t.undated || r.depart >= now))); };
  // The planner's own day plan for a place that is a stay with nights on one of the traveller's trips (the one changed
  // last), said back so Claude can write the days out, laid out as the planner lays them (stopPlan in ui/days.js); the
  // planner may still hold places to eat back while tours for the place are being looked up, so it is said loosely.
  // A trip without dates says its days as "Day N", never the stand-in date. Empty when the place is no such stay.
  const DAYS_SAID = 10;
  // Days with more to do than one or two things: too many for a traveller who takes it slow, and worth a word where
  // nothing is said about the pace yet. Someone who likes full days hears nothing.
  function fullText(t, days, open) {
    const full = days.filter((d) => thingsOn(d) > CALM);
    if (!full.length || t.pace === 'packed') return '';
    const said = full.slice(0, 3).map((d) => `${transport.dayText(t, d.date)} is full (${plural(SLOTS.flatMap((s) => d.slots[s]).filter(isThing).length, 'thing')} to do)`).join(', ');
    if (t.pace === 'relaxed') return ` ${said}, more than the traveller's relaxed pace: offer to move or drop one.`;
    return open.length ? ` ${said}. If the traveller wants calmer days ("not too much"), update_trip (trip_id "${t.id}") with pace "relaxed" keeps the suggestions to one or two a day; "packed" when they like full days.` : '';
  }
  // A place the trip comes back to is said as one plan, with the days of each stay: every pick is planned once
  function stayPlan(place) {
    const key = store.placeKey(place);
    for (const t of store.listTrips(owner)) {
      const all = schedule(t).filter((r) => r.nights > 0 && store.placeKey(r.place) === key);
      if (!all.length) continue;
      const v = tripView(t), plans = all.map((x) => stopPlan(v, v.stops[x.i])), days = plans.flatMap((p) => p.days || []);
      return { t, v, stop: v.stops[all[0].i], ...plans[0], open: plans.flatMap((p) => p.open), days: days.length ? days : null };
    }
    return null;
  }
  // An idea given a day at a relaxed pace stays off a day that has its one or two things, unless the traveller keeps it
  function leftOutText(place, choices) {
    const plan = choices.some((c) => c.date) && stayPlan(place);
    const out = plan ? plan.left.filter((p) => choices.some((c) => c.date && c.name.toLowerCase() === p.name.toLowerCase())).map((p) => p.name) : [];
    return out.length ? ` Not in the days: ${out.join(', ')}. The traveller takes it slow, and that day already has enough. If they asked for it there, keep it as well (status "keep").` : '';
  }
  // Sights that ended up on a day they are closed: the traveller put them there, or the stay has no open day for them.
  // only: names to speak of, else all of them. Said once each, with what would help
  function shutText(plan, only = null) {
    const shut = (plan?.days || []).flatMap((d) => SLOTS.flatMap((s) => d.slots[s]).filter((p) => p.shut && (!only || only.has(p.name.toLowerCase()))).map((p) => ({ p, d })));
    const otherDay = (p) => plan.days.some((d) => d.open.length && !isClosed(p, d.date));
    return shut.map(({ p, d }) => ` ${p.name} is ${closedText(p)}, and ${p.pinned && otherDay(p) ? `it is planned for ${transport.dayText(plan.v.trip, d.date)}: offer another day (plan_local_picks with a date, or date null to let the planner place it).`
      : 'this stay has no other day for it: tell the traveller, and offer something else or another day for the stay.'}`).join('');
  }
  function dayPlanText(place) {
    const plan = stayPlan(place);
    if (plan?.days) {
      const { t, v, stop, picks, open, days, closedOut } = plan, left = plan.left.filter((p) => !closedOut.includes(p));   // left out for the pace alone
      const label = (d) => `${transport.dayText(v.trip, d.date)}${d.tag ? ` (${d.tag.replace(' · ', ', ')})` : ''}`;
      const item = (p) => `${p.name}${p.fixed && p.time ? ` at ${p.time}` : ''}${p.shut ? ' (closed that day)' : ''}`;
      const busy = days.filter((d) => SLOTS.some((s) => d.slots[s].length)), free = days.filter((d) => !busy.includes(d));
      const lines = busy.slice(0, DAYS_SAID).map((d) => `${label(d)}: ${SLOTS.filter((s) => d.slots[s].length).map((s) => `${d.slots[s].some((p) => p.wholeDay) ? 'all day' : s} ${d.slots[s].map(item).join(', ')}`).join('; ')}`);
      const later = picks.filter((p) => !p.status && (p.kind === 'food' || p.kind === 'drink') && !open.includes(p));
      return `\nSuggested days for ${stop.place}, much as the planner lays them out (until the traveller changes them): ${lines.join(' / ') || 'nothing in them yet'}${busy.length > DAYS_SAID ? ` / and ${plural(busy.length - DAYS_SAID, 'more day')}` : ''}.`
        + (free.length ? ` Still free: ${free.slice(0, DAYS_SAID).map((d) => transport.dayText(v.trip, d.date)).join(', ')}.` : '')
        + (open.length ? ' Picks not kept or skipped yet are in as suggestions.' : '')
        + (left.length ? ` The traveller takes it slow, so one or two things a day are suggested; ${left.slice(0, 5).map((p) => p.name).join(', ')}${left.length > 5 ? ` and ${left.length - 5} more` : ''} ${left.length === 1 ? 'is' : 'are'} on the cards, not in the days, until kept (plan_local_picks, status "keep").` : '')
        + (closedOut.length ? ` ${closedOut.slice(0, 5).map((p) => `${p.name} is ${closedText(p)}`).join(', ')}: the only days with room are closed ones, so ${closedOut.length === 1 ? 'it waits' : 'they wait'} on the cards, not in the days.` : '')
        + shutText(plan)
        + fullText(t, days, open)
        + (later.length ? ` Places to eat (${later.map((p) => p.name).join(', ')}) join the days once the things to do are kept or skipped.` : '')
        + `\nYou may write this out for the traveller as a day-by-day plan; plan_local_picks keeps or skips picks, or moves one to another day and part of the day.`;
    }
    return '';
  }

  server.registerTool('save_local_picks', {
    title: 'Save local picks',
    description: 'Saves local favourites for a place (sights, viewpoints, beaches, activities, and places to eat and drink once the days are known) to the traveller\'s Got a Plan account, each with a short note and the link to the post, thread or article it comes from. Adds to the saved list; a pick with the same name is updated.',
    inputSchema: { place: z.string().min(1).max(80).describe('The place the picks are for, such as a city or town name'), picks: z.array(pick).min(1).max(15).describe('The picks to save for this place') },
    annotations: { title: 'Save local picks', readOnlyHint: false, destructiveHint: true, openWorldHint: false },
  }, mine(async ({ place, picks }) => {
    const at = store.picksPlace(owner, place), have = store.getPicks(owner, at);
    const names = new Set([...have, ...picks].map((p) => p.name.toLowerCase()));
    if (names.size > limits.picksPerPlace) return fail(`${place} would have ${names.size} saved picks; Got a Plan keeps up to ${limits.picksPerPlace} per place.`);
    // A tour's booking page on a partner site that is switched on becomes a partner link, shown with the affiliate note;
    // the page as it was saved is kept beside it (book_raw), so it can be put back
    const made = await savedPartnerLinks(picks.map((p) => p.book_url || null), 'tour', env);
    // One they have a ticket for already, on a trip that is not over, is no question any more
    const was = (p) => have.find((q) => q.name.toLowerCase() === p.name.toLowerCase()), ahead = tripsAhead(place);
    const tickets = picks.some((p) => !p.status && !was(p)?.status) ? ahead.flatMap((t) => Object.values(t.activities || {})).filter((a) => store.placeKey(a.place) === store.placeKey(place)) : [];
    const own = ticketsOf([...have.filter((q) => !picks.some((p) => was(p) === q)), ...picks.map((p) => ({ ...was(p), ...p }))], tickets), booked = (p) => !p.status && !was(p)?.status && own.has(p.name);
    const saved = store.mergePicks(owner, at, picks.map((p, i) => ({ ...p, ...(p.book_url && { book_url: made[i].url, book_raw: made[i].url !== p.book_url ? p.book_url : null, partner: made[i].partner }), ...(booked(p) && { status: 'keep' }) })));
    const sights = ahead.length && picks.some((p) => !['food', 'drink', 'stay'].includes(p.kind)) ? ` The planner in the chat shows the things to see as photos on the map of ${place}, for the traveller to tap the ones they want; plan_local_picks keeps the ones they name in the chat.` : '';
    return { content: [text(`${saved.length} local picks saved for ${place}.${sights}${dayPlanText(place)}`)], structuredContent: { place, picks: saved } };
  }));

  server.registerTool('plan_local_picks', {
    title: 'Keep, skip or schedule local picks',
    description: 'Records the traveller\'s choices on local picks already saved for a place, by name: keep or skip each one, and for a kept one the day and part of the day (morning, afternoon or evening) it is planned for. '
      + 'The planner arranges kept picks into a day-by-day plan for the stay by itself; a day and part of the day set here pin a pick there. null puts a choice back: undecided, or back to the planner\'s own arrangement.',
    inputSchema: {
      place: z.string().min(1).max(80).describe('The place the picks were saved for'),
      choices: z.array(z.object({
        name: z.string().min(1).max(80).describe('The pick\'s name as saved'),
        status: z.enum(['keep', 'skip']).nullable().optional().describe('keep or skip; null puts it back to undecided'),
        date: DATE.nullable().optional().describe('The day it is planned for, during the stay'),
        slot: SLOT.nullable().optional().describe('The part of that day it is planned for; null puts it back to the planner\'s own arrangement'),
      })).min(1).max(60).describe('The picks to keep, skip or schedule, each by its saved name'),
    },
    annotations: { title: 'Keep, skip or schedule local picks', readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
  }, mine(async ({ place, choices }) => {
    const { picks, missing } = store.choosePicks(owner, store.picksPlace(owner, place), choices);
    if (missing.length === choices.length) return fail(`No saved pick${missing.length === 1 ? '' : 's'} named ${missing.map((n) => `"${n}"`).join(', ')} for ${place}. ${picks.length ? `Saved: ${picks.map((p) => p.name).join(', ')}.` : 'save_local_picks saves some first.'}`);
    const kept = picks.filter((p) => p.status === 'keep').length, skipped = picks.filter((p) => p.status === 'skip').length;
    return { content: [text(`${place}: ${kept} kept, ${skipped} skipped, ${picks.length - kept - skipped} still to decide.${missing.length ? ` Not found: ${missing.join(', ')}.` : ''}${leftOutText(place, choices)}${shutText(stayPlan(place), new Set(choices.map((c) => c.name.toLowerCase())))}`)], structuredContent: { place, picks } };
  }));

  server.registerTool('get_local_picks', {
    title: 'Get local picks',
    description: 'Returns the local picks saved in the traveller\'s Got a Plan account for a place.',
    inputSchema: { place: z.string().min(1).max(80).describe('The place to read the saved picks of') },
    annotations: { title: 'Get local picks', readOnlyHint: true, openWorldHint: false },
  }, mine(async ({ place }) => {
    const picks = store.getPicks(owner, store.picksPlace(owner, place));
    // A pick pinned to a day of a trip without dates is said as that trip's "Day N": the stored date is only a stand-in
    // the traveller never gave. A trip with real dates that covers the same day wins, and the date is said as it is.
    // Picks are kept per place, not per trip: of two trips without dates on the same day, the one changed last counts.
    // A pinned day that no stay covers any more (nights were cut) is left out while a trip without dates stops there.
    const key = store.placeKey(place), stays = (t) => schedule(t).filter((r) => store.placeKey(r.place) === key);
    const covers = (t, date) => stays(t).some((r) => r.arrive <= date && date <= r.depart);
    const trips = picks.some((p) => p.date) ? store.listTrips(owner) : [];
    const open = trips.filter((t) => t.undated && stays(t).length);
    let numbered = false;
    const when = (p) => {
      if (trips.some((t) => !t.undated && covers(t, p.date))) return `, ${p.date}${p.slot ? ` ${p.slot}` : ''}`;
      const t = open.find((x) => covers(x, p.date));
      if (!t && open.length) return '';
      if (t) numbered = true;
      return `, ${t ? transport.dayText(t, p.date) : p.date}${p.slot ? ` ${p.slot}` : ''}`;
    };
    const lines = picks.map((p) => `${p.name} (${p.kind}${p.status ? `, ${p.status === 'keep' ? 'kept' : 'skipped'}` : ''}${p.date ? when(p) : ''}${p.closed?.length ? `, ${closedText(p)}` : ''}): ${p.why}`);
    return { content: [text(picks.length ? lines.join('\n') + (numbered ? '\nDays said as "Day N" belong to a trip with no dates yet and are counted from its first day; don\'t name a calendar date for them.' : '') + dayPlanText(place) : `No local picks saved for ${place} yet.`)], structuredContent: { place, picks } };
  }));

  // ---- a country's weather by month, for the Best time step and for Claude
  server.registerTool('country_weather', {
    title: 'Weather by month',
    description: 'A country\'s weather in each month of the year: average day and night temperatures, rain (mm and rainy days), hours of sunshine a day and, for countries with beaches, the sea temperature. Ten-year averages from Open-Meteo, near the country\'s main airport or near the airport given. Use it to say when a country is warm, dry or sunny; the planner\'s Best time step shows it as a chart.',
    inputSchema: {
      country: z.string().min(2).max(60).describe('The country, by name, e.g. "Portugal"'),
      airport: IATA.optional().describe('A part of the country, by its airport (Sapporo is CTS); the main airport if left out'),
    },
    annotations: { title: 'Weather by month', readOnlyHint: true, openWorldHint: true },
  }, mine(async ({ country, airport: code }) => {
    const d = findDest(country);
    if (!d) return fail(destIds([country]).error);
    const ap = code ? airport(code) : null;
    if (code && !ap) return fail(`No airport with the code ${code.toUpperCase()}.`);
    if (ap && plainlyIn(d, ap.code, draftOf())) return fail(`${ap.city} (${ap.code}) is in ${ap.country}, not in ${d.name}. Give an airport in ${d.name}, or leave it out.`);
    const at = ap ? { lat: ap.lat, lon: ap.lon } : { lat: d.lat, lon: d.lon };
    // Ten years of daily weather a time: only what the server doesn't have yet is looked up, and counts toward the daily limit
    const spend = () => {
      const today = new Date().toISOString().slice(0, 10), n = weatherAsked.day === today ? weatherAsked.by.get(owner) || 0 : 0;
      if (n >= limits.weatherPerDay) throw Object.assign(new Error(`Got a Plan's ${limits.weatherPerDay} weather look-ups for today are used up; places looked up before still answer. The count starts again at 00:00 UTC.`), { used: true });
      if (weatherAsked.day !== today) Object.assign(weatherAsked, { day: today, by: new Map() });
      weatherAsked.by.set(owner, n + 1);
    };
    let climate;
    try { climate = await climateFor(d.id, { ...at, sea: d.tags.includes('beach') }, { env, spend }); }
    catch (e) { return fail(e.used ? e.message : `The weather by month for ${d.name} could not be loaded just now (${e.message}). Try again in a minute.`); }
    const where = ap ? `${ap.city} (${ap.code})` : `${d.name} near ${d.gw}`;
    return { content: [text(`Weather by month, ${where}. ${climateText(climate, MON)}`)],
      structuredContent: { country: d.id, name: d.name, place: ap ? ap.city : null, airport: ap ? ap.code : d.gw, climate } };
  }));

  // ---- answers shown in the planner: a question asked there names a key, and Claude's answer is kept under it,
  // so the open planner shows it where it was asked. The planner reads them with planner_answers, which only it sees.
  // A key holds what the planner put in it, place names included (Córdoba, Xi'an, Ao Nang & Railay, 京都, a Persian name
  // with its joiners): any text on one line without a double quote, which is what closes the key in the planner's note.
  // Checked here and not published as a pattern: what clients make of one differs, and the key is passed on as given.
  const ANSWER_KEY = z.string().min(3).max(160).refine((k) => !/["\u0000-\u001f\u007f-\u009f\u2028\u2029]/.test(k), 'The key as the planner gave it');
  server.registerTool('show_answer', {
    title: 'Show an answer in the planner',
    description: 'Shows your answer inside the Got a Plan planner, next to the question the traveller asked there. A message sent from the planner names the key to use in its closing note, [Got a Plan planner · answer key "K"]: pass K exactly as written inside the quotes, not when the note has no key; do not open another planner, and say one short line in the chat. The answer is plain text: a blank line starts a paragraph, a line starting with "- " is a list item, **bold** works. Links go in links. A newer answer under the same key replaces the older one.',
    inputSchema: {
      key: ANSWER_KEY.describe('The key in quotes in the planner\'s closing note, exactly as written'),
      answer: z.string().min(1).max(6000).describe('The answer as plain text, for the traveller to read in the planner'),
      links: z.array(z.object({ title: z.string().min(1).max(120).describe('Link text the traveller sees'), url: webLink(500).describe('Address of the page') })).max(12).optional()
        .describe('Booking pages, timetables or sources the answer mentions'),
    },
    annotations: { title: 'Show an answer in the planner', readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
  }, mine(async ({ key, answer, links }) => {
    const saved = store.putAnswer(owner, key, { answer: answer.trim(), links: links || [] });
    return { content: [text('Shown in the Got a Plan planner, where the traveller asked. The open planner picks it up by itself, so a one-line reply in the chat that points there is enough.')], structuredContent: { answer: saved } };
  }));
  server.registerTool('planner_answers', {
    title: 'Read answers for the planner',
    description: 'For the planner itself: the answers saved with show_answer whose key starts with the prefix.',
    inputSchema: { prefix: z.string().min(1).max(160).describe('Start of the answer keys to read') },
    annotations: { title: 'Read answers for the planner', readOnlyHint: true, openWorldHint: false },
    _meta: { ui: { visibility: ['app'] } },
  }, mine(async ({ prefix }) => {
    const answers = store.getAnswers(owner, prefix);
    return { content: [text(`${answers.length} answer${answers.length === 1 ? '' : 's'}.`)], structuredContent: { answers } };
  }));

  // ---- the traveller's own data
  // ---- saving to an account: planning needs no sign-up; keeping it does. The tool takes no email and no code: it
  // gives a link to Got a Plan's own sign-in page, where both are entered in the traveller's browser (src/oauth.mjs)
  if (account) server.registerTool('save_to_account', {
    title: 'Save my trips to an account',
    description: `Gives the link to Got a Plan's own sign-in page, where the traveller saves what they planned in Got a Plan (trips, the new-trip draft, local picks) to an account, so it is kept and opens in Got a Plan from any AI app it is connected to; the same page signs in to an account they already have. It takes no input: the traveller opens the link in their browser and signs in there with their email (or Google, where the page offers it), never in the chat, so do not ask for an email address or a sign-in code. Everything planned so far joins the account of that address, which is made if it is new. An account that already has trips keeps them and gains these. Until saved, plans not used for ${keepSpan(account.keepDays)} are deleted. Got a Plan does not keep the email address.`,
    inputSchema: {},
    annotations: { title: 'Save my trips to an account', readOnlyHint: false, destructiveHint: true, openWorldHint: true },
  }, mine(async () => {
    const who = account.identity;
    if (!who || who.account) return { content: [text('Your trips are already saved to your Got a Plan account.')], structuredContent: { saved: true, already: true, ...(who && { trips: store.countTrips(who.account) }) } };
    if (store.bumpUsage(`id:${who.id}`, 'save-link') > 30) return fail('That is the most sign-in links for today. Use the page that is already open, or try again tomorrow.');
    const url = saveLink(account.cfg, who.id);
    return { content: [text(`The traveller saves their trips on Got a Plan's sign-in page: ${url}\nGive them this link as it is. It works for ${SAVE_TTL / 60} minutes, until the trips are saved, for whoever opens it, so give it only to the traveller; they sign in there with their email (or Google, where the page offers it), in the browser, not in the chat. Once they have, their trips are kept and the planner shows it.`)], structuredContent: { saved: false, url, minutes: SAVE_TTL / 60 } };
  }));

  server.registerTool('delete_my_data', {
    title: 'Delete my Got a Plan data',
    description: 'Deletes everything the traveller has saved in Got a Plan: all trips, chosen flights, the new-trip draft with its fares, local picks, answers shown in the planner and search counts. This cannot be undone. Requires confirm set to true.',
    inputSchema: { confirm: z.literal(true).describe('Must be true') },
    annotations: { title: 'Delete my Got a Plan data', readOnlyHint: false, destructiveHint: true, openWorldHint: false },
  }, mine(async () => {
    const n = store.deleteOwner(owner);
    // A saved account: every other chat connected to it is signed out, so a chat the traveller doesn't know about
    // (one that made a save link someone else opened) loses it too; this chat stays connected, unsaved and empty.
    const who = account?.identity, saved = account && owner !== store.LOCAL && (!who || who.account === owner);
    const out = saved ? store.signOutAccount(owner, who?.id || null) : 0;
    if (saved && who) who.account = null;
    const what = `Deleted ${n.trips} trip${n.trips === 1 ? '' : 's'}${n.drafts ? ', the new-trip draft' : ''} and the local picks for ${n.picks} place${n.picks === 1 ? '' : 's'}.`;
    const rest = saved
      ? ` ${out ? `Signed out ${out} other chat${out === 1 ? '' : 's'} saved to your account; ${out === 1 ? 'it starts' : 'they start'} afresh if connected again.` : 'No other chat was saved to your account.'} This chat stays connected, with nothing saved. Nothing else of yours stays in Got a Plan's data; its backup copies drop it within the days the privacy page names. Your sign-in account at WorkOS (your email address${account.cfg?.google ? ', or your Google name and picture' : ''}) is not deleted by this: to remove it too, write to the address on ${account.cfg?.base || ''}/privacy.`
      : who ? ' Got a Plan keeps nothing else for this chat but its random connection id, with no name or email; its backup copies drop the rest within the days the privacy page names.' : '';
    return { content: [text(what + rest)], structuredContent: { deleted: { ...n, signedOut: out } } };
  }));

  return server;
}
