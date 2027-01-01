// The days of a stay with the kept picks in them: morning, afternoon and evening, the arrival day from the afternoon,
// the leaving day a morning. Each kind goes where it suits (dinner in the evening, a beach in the afternoon), spread
// over the days; a pick the traveller put on a day goes there and moves nothing else. Pure, so the same picks always land
// the same way.
import { km } from './musts.js';
import { flightTimes, hhmmOf, clock24 } from './flightline.js';
import { plainLetters } from '../src/letters.mjs';

export const SLOTS = ['morning', 'afternoon', 'evening'];
const ROOM = { morning: 1, afternoon: 1, evening: 2 };              // things to do; places to eat have seats of their own
// The parts of the day each kind suits, best first
const SUITS = { food: ['evening', 'afternoon'], drink: ['evening'], beach: ['afternoon', 'morning'], view: ['evening', 'morning'],
  activity: ['morning', 'afternoon'], shop: ['afternoon', 'morning'], other: ['afternoon', 'morning'] };
const plain = (...t) => plainLetters(t.map((x) => x || '').join(' ').normalize('NFD').replace(/\p{M}/gu, '')).toLowerCase();
export const isThing = (p) => !['food', 'drink'].includes(p.of || p.kind);   // of: what a booked ticket is for
// Words for what is there after dark, whatever its kind: a night market, fado, fireworks, stars. A sunset or a dinner alone is
// not enough: a temple is closed by then, and "closes in the evening" says the opposite. A weekday's evenings ("open late on
// Friday evenings") say when a museum is open, not when to go
const EVENINGS = '(?<!\\b(?:(?:mon|tues?|wed(?:nes)?|thu(?:rs)?|fri|sat(?:ur)?|sun|week)(?:days?)?|weekends?),? )evenings?';
const DARK = `(?:at|by) night|after dark|${EVENINGS}|nightlife|night (?:markets?|bazaars?|safaris?|tours?|walks?|hikes?|shows?|cruises?|sky)|fireworks?|light shows?|star ?gazing|under the stars|milky way|northern lights|aurora|live fado|(?:fado|flamenco) (?:shows?|houses?|nights?)`;
const AFTER_DARK = new RegExp(`\\b(?:${DARK})\\b`), EVENING = new RegExp(`\\b(?:sunsets?|dinners?|cocktails?|${DARK})\\b`);
// Words that keep a place out of the evening: "by day", "not safe after dark", "the gates close at 6 pm"
const EARLY_PM = '(?:[2-6](?:[:.][0-5]\\d)? ?pm|1[4-8][:.][0-5]\\d)';
const NOT_THEN = new RegExp(`\\b(?:clos(?:es?|ed|ing)|shuts?|(?:until|till)(?! late)|before|back|returns?|avoid|unsafe|never|don.?t(?! miss)|not (?:open|safe|lit|at|after|in the))\\b[^.;,]{0,16}\\b(?:night|dark|${EVENINGS})\\b|\\b(?:clos(?:es?|ing)|shuts?|until|till|last (?:entry|admission))\\b[^.;,]{0,12}\\b${EARLY_PM}`);
const BY_DAY = /\b(?:by day|(?:during|in) the day|in daylight|daytime|daylight)\b/, BY_NIGHT = /\bby night\b/;
// A view over a town (a rooftop, a tower, a miradouro) is for the evening too. Anything else saved as a view (a waterfall, a
// canyon, ruins, a street of painted houses) is for daylight, unless its own words say sunset
const OVER_TOWN = /\b(?:roof ?tops?|sky ?(?:lines?|decks?|walks?)?|observation|observatory|towers?|mirador(?:es)?|miradouros?|belvederes?|look ?outs?|view ?points?|views? (?:of|over|across)|panoram\w*|terrace|city lights|illuminated|lit up|from above|(?:over|above|across) the (?:whole |old |entire )?(?:city|town|bay|harbou?r|river|roofs))\b/;
const WILD = /\b(?:(?:water)?falls?|cascadas?|cataratas?|national park|nature|reserves?|reservas?|wildlife|bird ?(?:life|watching|ing)|volcano(?:es)?|volcan|canyons?|gorges?|glaciers?|lagoons?|lagunas?|salt|caves?|swim\w*|snorkel\w*|hik(?:e|es|ing)|trek\w*|trails?|ruins?)\b/;
// A coffee, a bakery or an ice cream is no dinner and no evening drink, unless its words speak of wine or the night
const COFFEE = /(?<![a-z])(?:coffees?|caff?es?|espressos?|teas?|teahouse|tearoom|breakfasts?|brunch)(?![a-z])/, BAKES = /(?<![a-z])(?:baker(?:y|ies)|boulangeries?|patisseries?|pastr(?:y|ies)|croissants?|pasteis|gelat[oi]|gelaterias?|ice cream|breakfasts?|brunch)(?![a-z])/;
const DRINKS = /(?<![a-z])(?:cocktails?|martinis?|wines?|beers?|brewer(?:y|ies)|taproom|pubs?|gin|whiske?ys?|absinthe|aperitivos?|jazz|nightcaps?|rooftop|speakeasy|dinners?|(?:open|until|till) late)(?![a-z])/;
const OPENS_LATE = /\b(?:(?:opens?(?: at| from)?|from) (?:[5-9](?:[:.][0-5]\d)? ?pm|1[7-9][:.][0-5]\d)|(?:dinner|evenings?) only)\b/;
const wordsOf = (p) => plain(p.why, p.name);
const isSnack = (p) => { const t = plain(p.name, p.why); return !isThing(p) && ((p.of || p.kind) === 'drink' ? COFFEE : BAKES).test(t) && !DRINKS.test(t) && !AFTER_DARK.test(t); };
// What a place to eat or drink is there for: a 'meal', a 'snack' or a 'bar'; null for a thing to do
const eatsAs = (p) => (isThing(p) ? null : isSnack(p) ? 'snack' : (p.of || p.kind) === 'drink' ? 'bar' : 'meal');
const byDay = (t) => NOT_THEN.test(t) || (BY_DAY.test(t) && !BY_NIGHT.test(t));
const afterDark = (p) => { const t = wordsOf(p); return !isDayTrip(p) && !isSnack(p) && !byDay(t) && ((AFTER_DARK.test(t) && timeSaid(t, !isThing(p)) === 'evening') || OPENS_LATE.test(t)); };
// What closes or goes dark by evening is never put there by Got a Plan, and that is every sight and activity unless its own
// words say otherwise; a bar, and what is there after dark, is put nowhere else
const daytimeOnly = (p) => {
  const t = wordsOf(p), as = eatsAs(p);
  if (as) return as === 'snack' || (as === 'meal' && byDay(t));
  if (isDayTrip(p) || byDay(t)) return true;
  if (afterDark(p)) return false;
  return p.kind === 'view' ? timeSaid(t) !== 'evening' && (!OVER_TOWN.test(t) || WILD.test(t)) : p.kind !== 'activity' || timeSaid(t) !== 'evening';
};
const nightOnly = (p) => eatsAs(p) === 'bar' || afterDark(p);
// The part of the day a pick's own words ask for, unless they ask for an evening it must not have
const saidFor = (p) => { const said = timeSaid(wordsOf(p), !isThing(p)); return said === 'evening' && daytimeOnly(p) ? null : said; };
// The parts of the day it suits, best first: the one its words ask for, then its kind's
const wants = (p) => {
  const said = saidFor(p), kind = isSnack(p) ? ['morning', 'afternoon'] : p.kind === 'view' && daytimeOnly(p) ? SUITS.other : SUITS[p.kind] || SUITS.other;
  return said ? [said, ...kind.filter((s) => s !== said)] : kind;
};

const daysApart = (a, b) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 864e5);
const addDays = (iso, n) => { const d = new Date(`${iso}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };

// The part of the day a start time falls in: before noon the morning, before five the afternoon
export const slotAt = (time) => { const hr = Number(String(time || '').split(':')[0]); return !String(time || '').includes(':') ? null : hr < 12 ? 'morning' : hr < 17 ? 'afternoon' : 'evening'; };

// The part of the day a pick's own words ask for: "go before noon", "best at sunset", "a lunch spot". eats: at a place to
// eat "go early" means before the queue, not in the morning
export function timeSaid(words, eats = false) {
  const w = plain(words);
  if (/\b(before noon|mornings?|sunrise|breakfasts?|brunch)\b/.test(w)) return 'morning';
  if (!eats && /\b(early(?! (?:evening|dinner|bird|lunch))|opens? at [5-9](?!(?::?[0-5]\d)? ?pm)|(?<!(?:until|till|to|[–-]) ?)(?:[5-9]|1[01]) ?am)\b/.test(w)) return 'morning';
  if (EVENING.test(w)) return 'evening';
  if (/\b(lunch|midday|afternoons?)\b/.test(w)) return 'afternoon';
  return null;
}

// The weekdays a pick is closed: as saved with it (closed: ["tue"]; [] says it opens every day), else what its own words
// say ("closed on Mondays", "closed Sundays and Mondays"). Only a plain list of days is read: "closed Monday to Wednesday",
// "closed Sunday evenings", "closed on Mondays in winter" or "the Louvre, which is closed on Tuesdays" say something else
export const WEEKDAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
const DAY_NAMES = ['Sundays', 'Mondays', 'Tuesdays', 'Wednesdays', 'Thursdays', 'Fridays', 'Saturdays'];
const DAY_WORD = '(?:sun|mon|tues|wednes|thurs|fri|satur)days?';
const SAID_CLOSED = new RegExp(`(?<!\\b(?:not|never|no longer|which is|which are|that is|that are|that's|that’s) |n['’]t )\\bclosed (?:on |every |each )*(${DAY_WORD}(?:(?:, and |, | and | & )${DAY_WORD})*)(?=\\s*(?:$|[.;:!()]|(?:,| [–—-] )(?!\\s*(?:and )?${DAY_WORD})))`, 'i');
export function closedDays(p) {
  if (Array.isArray(p?.closed)) return [...new Set(p.closed.map((d) => WEEKDAYS.indexOf(d)))].filter((i) => i >= 0);
  const said = SAID_CLOSED.exec(String(p?.why || ''));
  return said ? [...new Set(said[1].toLowerCase().match(new RegExp(DAY_WORD, 'g')).map((w) => WEEKDAYS.indexOf(w.slice(0, 3))))] : [];
}
export const isClosed = (p, date) => closedDays(p).includes(new Date(`${date}T00:00:00Z`).getUTCDay());
// "closed on Mondays and Tuesdays"
export const closedText = (p) => { const l = closedDays(p).sort((a, b) => ((a + 6) % 7) - ((b + 6) % 7)).map((i) => DAY_NAMES[i]); return l.length ? `closed on ${l.length > 1 ? `${l.slice(0, -1).join(', ')} and ${l.at(-1)}` : l[0]}` : ''; };

// The minutes in "HH:MM" (a time said in words works too: "20:15 LIS"), or null
const mins = (t) => { const m = /([01]?\d|2[0-3])[:.]([0-5]\d)/.exec(String(t || '')); return m ? Number(m[1]) * 60 + Number(m[2]) : null; };
const hhmm = (t) => { const m = mins(t); return m == null ? null : `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`; };
// A time of day the way people type it into a box, as "HH:MM": "2:30 PM", "9am", "9.30", "14h30", "1430". null when it can't be
// read; "9" alone could be either half of the day
export function typedTime(text) {
  const m = /^(\d{1,2})[:.h ]?([0-5]\d)$/i.exec(clock24(String(text ?? '').trim()));
  return m && m[1] < 24 ? `${m[1].padStart(2, '0')}:${m[2]}` : null;
}
// The latest a part of the day can still start after landing (ready = landing + the way to the hotel), and the earliest
// the leaving day's parts can end before the way to the airport or station begins
const START_BY = { morning: 600, afternoon: 930, evening: 1290 }, END_AT = { morning: 630, afternoon: 900, evening: 1200 };
const FLIGHT_IN = 90, FLIGHT_OUT = 180, GROUND_IN = 30, GROUND_OUT = 60;
// After a landing or a ride in later than this, or a ride this long, the day of arriving has room for a place to eat and
// nothing else
const LATE_LANDING = 900, LATE_RIDE = 1080, LONG_RIDE = 360;
// The times in a flight or ride summary: "TAP Air Portugal TP 555, 17:30 MUC → 20:15 LIS" leaves at 17:30 and lands at 20:15
export function timesOf(summary) {
  const t = clock24(summary);
  const pair = /\b([01]?\d|2[0-3])[:.]([0-5]\d)\b(?:\s*[A-Z]{3})?\s*(?:→|->|–|—|-|to)\s*(?:[A-Z]{3}\s*)?([01]?\d|2[0-3])[:.]([0-5]\d)\b/.exec(t);
  if (pair) return { dep: `${pair[1]}:${pair[2]}`, arr: `${pair[3]}:${pair[4]}` };
  const one = /\b([01]?\d|2[0-3]):([0-5]\d)\b(?!\s*(?:h\b|hrs?\b|min|EUR|USD|GBP|€|\$|£))/.exec(t);
  return one ? { dep: `${one[1]}:${one[2]}`, arr: null } : null;
}
// The same for a leg of the trip: a flight with a change leaves with its first flight and lands with its last
const legTimes = (l) => { const f = l?.mode === 'flight' ? flightTimes(l.chosen?.summary, l) : null; return f ? { dep: hhmmOf(f.dep), arr: hhmmOf(f.arr) } : timesOf(l?.chosen?.summary); };
// The flight that leaves no room for a tour or ticket: the one into its stop when it starts before the traveller can be in
// town ({ lands, date }), the one out when it starts once it is time to set off ({ leaves, date }); null when it fits.
// Without a time it only counts when nothing that day would do. A place visited twice in a day has room when either visit has
export function flightClash(a, V) {
  if (!a.date || V.trip?.undated) return null;
  const at = (V.stops || []).filter((x) => x.place === a.place && x.arrive <= a.date && a.date <= x.depart).map((x) => clashAt(a, x, V));
  return at.length && at.every(Boolean) ? at[0] : null;
}
function clashAt(a, x, V) {
  // The flight into the stop (step -1) or out of it (1); an airport city passed through without a night is looked past
  const flight = (after, step) => {
    const l = (V.legs || []).find((y) => y.after === after);
    return !l || l.mode === 'flight' ? l : V.stops[step < 0 ? after : after + 1]?.nights === 0 ? flight(after + step, step) : null;
  };
  const on = (date, t) => Date.parse(`${date}T00:00:00Z`) / 60000 + t, starts = mins(a.time);
  const into = flight(x.index - 1, -1), lands = legTimes(into)?.arr, leaves = legTimes(flight(x.index, 1))?.dep, first = into?.lands || x.arrive;
  if (lands && on(a.date, starts ?? 1439) < on(first, mins(lands) + FLIGHT_IN)) return { lands, date: first };
  if (leaves && on(a.date, starts ?? 0) >= on(x.depart, mins(leaves) - FLIGHT_OUT)) return { leaves, date: x.depart };
  return null;
}
// How long a leg on the ground takes, in minutes: the ride picked for it when its length is known, else the leg's own time
const rideTime = (l) => (!l || l.mode === 'flight' ? null : l.rides?.find((o) => o.mode === l.chosen?.ride && (!o.depart || String(l.chosen.summary).includes(o.depart)))?.minutes ?? l.minutes ?? null);
export const driveTime = (m) => (m == null ? '' : m < 60 ? `about ${m} min` : `about ${Math.floor(m / 60)} h${m % 60 ? ` ${String(m % 60).padStart(2, '0')}` : ''}`);
// "about 3 h 30 drive" for a leg they drive, else null
const driveOf = (l) => (l?.mode === 'road' && (l.selfDrive || l.chosen?.ride === 'drive') && rideTime(l) ? `${driveTime(rideTime(l))} drive` : null);
// Sights close together share a day, so the traveller isn't crossing town and back. Neighbours are first gathered in groups,
// the closest first: two next door to each other (NEXT_KM), and, while enough is left to give every whole day of the stay
// something, a third one next door or two a short walk apart (CLOSE_KM). A group looks for a day with room for it and stays
// together, two in one part of the day if need be. Beyond that a day whose plans are a short walk from the pick draws it into
// a part of the day its kind suits, even over a quieter day, and the farther a day's plans are, the less it suits (up to
// FAR_KM). Where everything is within a short walk (a small town), the days just spread.
const CLOSE_KM = 1.5, NEXT_KM = 0.8, FAR_KM = 8, NEAR_BONUS = 12, GROUP_BONUS = 40;
const located = (p) => Number.isFinite(p?.lat) && Number.isFinite(p?.lon);
const within = (p, q, far) => { const k = km(p, q); return k != null && k <= far; };
const isWide = (picks, fixed) => { const all = [...picks, ...fixed].filter((p) => located(p) && isThing(p) && !isDayTrip(p)); return all.some((p, i) => all.some((q, j) => j > i && km(p, q) > CLOSE_KM)); };
// Each pick's group, most in one. room: how many can join another before a whole day is left with nothing
function groupsOf(picks, most, room) {
  const list = picks.filter((p) => located(p) && !isDayTrip(p)), group = new Map(list.map((p) => [p, [p]]));
  const pairs = list.flatMap((p, i) => list.slice(i + 1).map((q) => ({ p, q, k: km(p, q) }))).filter((x) => x.k <= CLOSE_KM).sort((a, b) => a.k - b.k);
  // Two next door to each other first; a third one, and two farther apart, only with the room that is left then
  for (const { p, q, k, two } of [...pairs.filter((x) => x.k <= NEXT_KM).map((x) => ({ ...x, two: true })), ...pairs]) {
    const a = group.get(p), b = group.get(q), size = a.length + b.length;
    if (a === b || size > Math.min(most, k <= NEXT_KM && !two ? 3 : 2) || (room < 1 && (size > 2 || k > NEXT_KM))) continue;
    const one = list.filter((x) => a.includes(x) || b.includes(x));
    one.forEach((x) => group.set(x, one));
    room--;
  }
  return group;
}
// For each day: how near the pick its closest located plan is (km, or null)
const nearness = (p, days) => days.map((d) => SLOTS.flatMap((s) => d.slots[s]).reduce((best, q) => { const k = km(p, q); return k == null || (best != null && best <= k) ? best : k; }, null));
// What a day's nearness adds to a pick's score in one part of that day (suits: whether its kind suits that part)
function closeness(p, near, suits) {
  if (near == null) return 0;
  if (near <= CLOSE_KM) return isThing(p) && suits ? -NEAR_BONUS : 0;
  return Math.min(near, FAR_KM) * 0.75;
}
// Where a pick has been: the day and part of the day it was given, each with when that ended (`was`, by movedPick), the first
// one first; what is saved now comes after them. A place to eat found meanwhile stays where the traveller saw it, and the
// others keep the days they had around the first one. Where it was only matters to something found while it was there, so
// moves in between leave nothing behind. idea: it was not kept yet, so it held no room of its own (relaxed, planDays). until:
// now, or later than any save while the save is still on its way
const WAS = 8;
export function movedPick(p, was, until, all = []) {
  const same = (p.date || null) === (was.date || null) && (p.slot || null) === (was.slot || null), old = was.was || [];
  if (same || (old.length && !all.some((q) => foundAt(q) > old.at(-1).until))) return p;
  const list = [...old, { until, date: was.date || null, slot: was.slot || null, ...(was.status !== 'keep' && { idea: true }) }];
  return { ...p, was: list.length > WAS ? [list[0], ...list.slice(1 - WAS)] : list };
}
const foundAt = (p) => p.found || p.saved || '';                    // found: when it was first saved, once it was saved again
const firstAt = (p) => (p.was || [])[0] || p;
const placeAt = (p, found) => (found && (p.was || []).find((w) => w.until > found)) || p;
// The same for a ticket (save_activity keeps found and was too): the day it was for at that time, null before they had it. One
// that doesn't say when it was saved is taken as the later one
const ticketAt = (a, then) => (!(a?.found || a?.at) || (a.found || a.at) > then ? null : (then && (a.was || []).find((w) => w.until > then)) || { date: a.date, slot: slotAt(a.time) });
// Where the traveller first saw a pick: on the day of the ticket they had before it was found, else on the day it came with
const startOf = (p, a) => ticketAt(a, foundAt(p)) || firstAt(p);
// How full a day is: the things to do in it, a whole day out as two. Places to eat and drink don't count
export const CALM = 2;
export const thingsOn = (d) => SLOTS.reduce((a, s) => a + d.slots[s].filter(isThing).reduce((m, q) => m + (q.wholeDay ? 2 : 1), 0), 0);
// A day trip is one outing that takes a whole day (the pick says so, or its name does)
export const isDayTrip = (p) => p.day_trip === true || /\bday[- ]?trips?\b|\bexcursion\b/i.test(p.name || '');
const GENERIC = new Set(['ticket', 'tickets', 'entry', 'guide', 'guided', 'tours', 'visit', 'museum', 'palace', 'castle', 'tower', 'island', 'islands', 'market', 'church', 'with', 'from', 'trip']);
const words = (t) => plainLetters(String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()).split(/[^a-z0-9]+/).filter((w) => w.length >= 4 && !GENERIC.has(w));
// A booked ticket that is the same outing as a kept pick: they share the place it is at or a distinctive word
const sameOuting = (p, a, home = '') => { const skip = new Set(words(`${home} ${a.place || ''}`)), w = new Set(words(`${a.name}`).filter((x) => !skip.has(x))); return words(`${p.area || ''} ${p.name}`).filter((x) => !skip.has(x)).some((x) => w.has(x)); };
// Words a ticket's name has beside the name of what it is for
const TICKET_WORDS = new Set(`ticket tickets entry entrance admission access timed priority reserved reservation booking voucher skip line lines fast track the a an to for of in on at from by
  general standard basic full adult adults child children student senior family small group private shared guided guide guides tour tours visit visits walking walk audio audioguide app official online
  day half hour hours hr hrs h min mins minute minutes am pm morning afternoon evening night sunrise sunset circuit route slot summit top dome rooftop climb floor level express direct hosted pass combo package experience`.split(/\s+/));
const JOINS = new Set(['and', 'with', 'w', 'plus', 'incl', 'including', 'includes', '&']);
// What is one more word of a sight's name: "Louvre" and "Louvre Museum" are one, where nothing else has that very name
const SORT = /^(?:museums?|museo|musee|galler(?:y|ies)|palaces?|palazzo|castle|cathedral|basilica|church|mosque|temple|monastery|abbey|towers?|fort|fortress|citadel|stadium|park|gardens?|zoo|aquarium)$/;
// ... but beside these ruins stands a museum of the same name
const SITES = new Set('acropolis ephesus delphi olympia troy knossos mycenae corinth akrotiri paestum'.split(' ')), SMALL = new Set('de del della di da do du des der la el le il las los les'.split(' '));
const VAGUE = new Set('national old new royal grand great city central modern state natural history art arts maritime war science main'.split(' '));
const NUMBER = /^\d+(?:st|nd|rd|th|h|am|pm|min)?$/;
// The words of a name in turn, with a join (a comma, "and", a dash, a bracket) as "&"
const nameWords = (t) => plain(t).replace(/['’`]/g, '').replace(/\bw\/|[,&+|:;()/–—]| - /g, ' & ').split(/[^\p{L}\p{N}&]+/u).filter(Boolean).map((w) => (JOINS.has(w) ? '&' : w));
const extra = (w) => TICKET_WORDS.has(w) || NUMBER.test(w);
// The part of the day a name speaks of. A sunset cruise is no day cruise and Petra by Night not the day in Petra: two plans.
// "Angkor Wat sunrise tour" is for Angkor Wat all the same
const PART = { morning: 'am', sunrise: 'am', afternoon: 'pm', sunset: 'evening', evening: 'evening', night: 'night', nights: 'night' };
const partIn = (l) => [...new Set(l.map((w) => PART[w]).filter(Boolean))].sort().join();
// How surely a ticket is for a pick: 4 its very name, 3 the name with words of a ticket around it ("Skip the line: Colosseum
// tickets"), 2 the name and then more of the ticket or a join ("Machu Picchu ticket, Circuit 2", "Alhambra General with Nasrid
// Palaces"), 1 the name after a join, or its short name ("Louvre" for "Louvre Museum"); 0 another outing ("Acropolis Museum"
// is not the Acropolis)
function ticketFits(p, a, read = nameWords) {
  const town = new Set(read(a.place || '')), core = (l) => l.filter((w) => w !== '&' && !extra(w));
  const mine = read(p.name).filter((w) => !['the', 'a', 'of'].includes(w)), its = read(a.name).filter((w) => !['the', 'a', 'of'].includes(w));
  const own = core(mine), all = core(its), [when, then] = [partIn(mine), partIn(its)];
  if (mine.length && mine.join(' ') === its.join(' ')) return 4;
  if (when !== then && (when || (mine.includes('day') && /evening|night/.test(then)) || (then.includes('night') && daytimeOnly(p)))) return 0;
  if (!own.length || !all.length) return 0;                                       // "Walking tour" says nothing about another ticket
  if (own.join(' ') === all.join(' ')) return 3;
  if (own.every((w) => town.has(w)) && [...town].every((w) => w === '&' || own.includes(w))) return 0;   // nor does the town's own name
  for (let i = its.indexOf(mine[0]); i >= 0; i = its.indexOf(mine[0], i + 1)) {
    if (!mine.every((w, j) => its[i + j] === w)) continue;
    const before = its.slice(0, i), after = its.slice(i + mine.length), next = after.find((w) => !extra(w) && !town.has(w)), last = before.filter((w) => !extra(w) && !town.has(w)).at(-1);
    if (next && next !== '&') continue;
    if (!last || (last === '&' && before.every((w) => w === '&' || extra(w) || town.has(w)))) return 2;
    if (last === '&') return 1;
  }
  const bare = (l) => l.filter((w) => !SMALL.has(w)), short = (l) => { const c = bare(l).filter((w) => !town.has(w)); while (c.length > 1 && SORT.test(c.at(-1))) c.pop(); while (c.length > 1 && SORT.test(c[0])) c.shift(); return c.join(' '); };
  const name = short(own), sort = (l) => [...new Set(l.filter((w) => SORT.test(w)).map((w) => w.slice(0, 3)))].join(), [one, two] = [sort(own), sort(all)];
  return name && name === short(all) && !name.split(' ').every((w) => VAGUE.has(w)) && (one === two || (!(one && two) && !SITES.has(name))) ? 1 : 0;
}
// Which picks have a ticket: Map of a pick's name to its ticket. One ticket is one pick's: the one it fits best, a kept one's
// before an idea's
export function ticketsOf(picks, tickets) {
  const own = new Map(), used = new Set(), kept = (p) => p.status === 'keep' && !p.suggested;
  const seen = new Map(), read = (t) => { if (!seen.has(t)) seen.set(t, nameWords(t)); return seen.get(t); };   // each name is read once
  const pairs = picks.filter((p) => p.status !== 'skip' && p.kind !== 'stay').flatMap((p) => tickets.map((a) => ({ p, a, fit: ticketFits(p, a, read) }))).filter((x) => x.fit);
  for (const { p, a } of pairs.sort((x, y) => y.fit - x.fit || kept(y.p) - kept(x.p))) if (!own.has(p.name) && !used.has(a)) { own.set(p.name, a); used.add(a); }
  return own;
}
// In a part of the day everything stands by the clock: what has an hour at that hour, the rest where it usually is (in
// minutes): breakfast or lunch, then what there is to do, a coffee after it, dinner, what is there after dark, and the bar.
// On a whole day out the place to eat is lunch on the way, unless its words say morning
const USUAL = { morning: { meal: 510, thing: 630, snack: 690 }, afternoon: { meal: 765, thing: 900, snack: 990, bar: 1000 }, evening: { thing: 1095, meal: 1185, snack: 1230, dark: 1245, bar: 1290 } };
const hourOf = (p, s, out) => mins(p.time) ?? (s === 'morning' && eatsAs(p) && (out || saidFor(p) === 'morning') ? USUAL[saidFor(p) === 'morning' ? s : 'afternoon'].meal : USUAL[s][s === 'evening' && isThing(p) && !p.fixed && afterDark(p) ? 'dark' : eatsAs(p) || 'thing'] ?? USUAL[s].thing);
const inTurn = (list, s) => list.map((p) => ({ p, at: hourOf(p, s, list.some((q) => q.wholeDay)) })).sort((a, b) => a.at - b.at).map((x) => x.p);

// stop: { arrive, depart, nights }; picks as saved; next: where the trip goes after, for the leaving day.
// fixed: tours and tickets saved for a day (save_activity), placed first at their time and never moved by Got a Plan.
// onWay: how many days after the stay begins the way in gets there (a night train the next morning), and `departs` when it leaves.
// arriveAt / leaveAt: when the way in lands and the way out leaves ("20:15"), with arriveBy / leaveBy 'flight' or
// 'ground': the arrival day and the leaving day have as much of them as is left (a 20:15 landing has no afternoon).
// rideMinutes: how long the ride in takes, when it isn't a flight.
// driveIn / driveOut: the drive there and on, in words, for a day whose hour isn't known.
// wholeFirst / wholeLast: a trip without dates has no way in or out yet, so its first and last day are whole days.
// relaxed: the traveller takes it slow. What they kept is all in, as ever; suggestions are added after it and stop at two
// things a day (one on the day of arriving or leaving, a day trip counts as two), and the ones over that are left out.
// Places to eat don't count.
// The days are first laid out with every pick on the day it was found with, if any, as if nothing had been moved since, and
// whether it is kept or still an idea makes no difference to where it goes. Then what was moved goes to its day, and a ticket
// saved for a pick puts it on the ticket's: what the traveller did not touch stays where they saw it, and two things may share
// a part of a day. relaxed: the ideas that are in are chosen first, in their order, by the room that what they kept leaves.
// A pick closed on some weekdays goes on a day it is open; where the stay has none, or the traveller put it on a closed
// day, it is marked shut. weekdays: false for a trip without dates, whose days have no weekday yet. shutOut: an array that
// collects the suggestions a relaxed pace leaves out because the days with room are the ones they are closed on.
// spare: for a stay with a later one at the same place, an array that takes what has no room here, for that one. There a pick
// may be marked away (it was moved to a day of the other stay: laid out here, then taken out, so nothing else moves) or
// guest (laid out in the other stay, moved to a day of this one). own: the tickets of the picks (ticketsOf), over all stays.
// A pick marked later (a place to eat, while the things to do are still being decided) holds its seat and is not in the days.
export function planDays(stop, picks = [], { next = null, fixed = [], own = null, arriveAt = null, leaveAt = null, onWay = 0, departs = null, arriveBy = 'flight', leaveBy = 'flight', rideMinutes = null, driveIn = null, driveOut = null, wholeFirst = false, wholeLast = false, relaxed = false, weekdays = true, shutOut = null, spare = null } = {}) {
  if (!stop?.nights || !stop.arrive) return null;
  const n = stop.nights, first = Math.min(onWay, n), dates = Array.from({ length: n + 1 }, (_, i) => addDays(stop.arrive, i));
  const kept = picks.filter((p) => p.status === 'keep' && p.kind !== 'stay');
  // A ticket with the name of a pick is that pick, booked: one plan, on the ticket's day and at its time. The others are
  // plans of their own, and a kept day trip that is the same outing is covered by one
  const tickets = own || ticketsOf(kept, fixed.filter((a) => dates.includes(a.date))), ticketOf = (p) => tickets.get(p.name) || null, ticketFor = (p) => (p.away ? null : ticketOf(p));
  const loose = fixed.filter((a) => dates.includes(a.date) && ![...tickets.values()].includes(a)), covered = new Set();
  const covers = new Map(loose.map((a) => {
    const same = kept.filter((p) => !p.away && !p.date && !p.suggested && !ticketFor(p) && !covered.has(p.name) && isDayTrip(p) && sameOuting(p, a, stop.place)).map((p) => p.name);
    same.forEach((name) => covered.add(name));
    return [a, same];
  }));
  // The days with nothing in them but those tickets
  const start = () => dates.map((date, i) => {
    const whole = (i === 0 && wholeFirst) || (i === n && wholeLast);
    let open = whole ? SLOTS : i < first ? [] : i === first ? ['afternoon', 'evening'] : i === n ? ['morning'] : SLOTS;
    const lands = i === first ? mins(arriveAt) : null, leaves = i === n ? mins(leaveAt) : null;
    if (lands != null) { const ready = lands + (arriveBy === 'flight' ? FLIGHT_IN : GROUND_IN); open = SLOTS.filter((s) => ready <= START_BY[s]); }
    if (leaves != null) { const by = leaves - (leaveBy === 'flight' ? FLIGHT_OUT : GROUND_OUT); open = (lands != null ? open : SLOTS).filter((s) => by >= END_AT[s]); }
    // One night that is spent on the way: they arrive and leave on the same day, and its heading says both
    const at = i === first ? hhmm(arriveAt) : null, off = i === n ? hhmm(leaveAt) : null, last = i === n && (i !== first || off);
    const comes = at ? `Arrive · ${arriveBy === 'flight' ? 'lands' : 'arrives'} ${at}` : `Arrive${driveIn ? ` · ${driveIn}` : ''}`;
    const goes = `${next ? `Leave for ${next}` : 'Leave'}${off ? ` · ${leaveBy === 'flight' ? 'flight' : 'departs'} ${off}` : driveOut ? ` · ${driveOut}` : ''}`;
    const tag = whole && !at && !off && !(i === first ? driveIn : i === n ? driveOut : null) ? null : i < first ? `On the way${departs && !i ? ` · leaves ${departs}` : ''}`
      : [i === first && comes, last && goes].filter(Boolean).join(' · ') || null;
    const eatOnly = i === first && (arriveBy === 'flight' ? lands > LATE_LANDING : lands > LATE_RIDE || (!first && rideMinutes >= LONG_RIDE));
    const d = { date, i, open, tag, eatOnly, slots: { morning: [], afternoon: [], evening: [] } };
    for (const a of loose.filter((x) => x.date === date)) {
      const said = timeSaid(a.name), slot = slotAt(a.time) || (d.open.includes(said) ? said : null) || d.open.find((s) => s !== 'evening') || d.open[0] || 'morning', same = covers.get(a);
      d.slots[slot].push({ ...a, kind: 'ticket', fixed: true, pinned: true, slot, ...(same.length ? { covers: same } : {}) });
      if (same.length) d.open = d.open.filter((s) => s === slot || s === 'evening');
    }
    d.parts = d.open;                                // as it was before a day trip took the afternoon
    return d;
  });
  let days = start();
  const dayOn = (date) => (date && days.find((d) => d.date === date)) || null;
  const names = () => new Set(days.flatMap((d) => SLOTS.flatMap((s) => d.slots[s].map((q) => q.name))));
  const load = (d) => SLOTS.reduce((a, s) => a + d.slots[s].length, 0);
  const whole = (d) => !d.eatOnly && d.open.includes('morning') && d.open.includes('afternoon');
  const most = dates.map((_, i) => (!relaxed ? Infinity : (i === first && !wholeFirst) || (i === n && !wholeLast) ? 1 : CALM));
  const weight = (p) => (isDayTrip(p) ? 2 : 1);                      // a day trip needs a day to itself
  // An idea takes only the room there is at a relaxed pace; one kept by putting it on a day was an idea until then. With a
  // later stay to come everything takes only the room there is, kept or not: the rest goes on to that one
  const asIdea = (p) => p.suggested || (!!firstAt(p).idea && (p.away || !!ticketFor(p) || !!dayOn(p.date))), isIdea = (p) => !!spare || asIdea(p);
  const fits = (d, p) => !isThing(p) || thingsOn(d) + weight(p) <= most[d.i];
  const shut = (d, p) => weekdays && isClosed(p, d.date);
  const mark = (d, p) => (shut(d, p) ? { shut: true } : {});
  const clash = (p) => days.some((d) => shut(d, p));   // closed on a day of this stay; any other pick lands as if it never closed
  // The parts of a day Got a Plan may put a pick in; where the whole stay has none, any part that is open
  const allowed = (d, p) => (d.eatOnly && (eatsAs(p) !== 'meal' || SLOTS.some((s) => d.slots[s].some((q) => !isThing(q)))) ? [] : d.open.filter((s) => (s === 'evening' ? !daytimeOnly(p) : !nightOnly(p))));
  const partsFor = (p) => (spare || days.some((d) => allowed(d, p).length) ? (d) => allowed(d, p) : (d) => d.open);
  const suited = (d, p) => partsFor(p)(d).some((s) => wants(p).includes(s));
  // The days to choose from for a pick: for one closed on a day of the stay, those it is open and has a part it suits (a
  // museum closed on the one full day is not for the evening of landing). With none, an idea at a relaxed pace waits on the
  // cards; anything else takes a day all the same, marked shut
  const daysFor = (p) => { const open = clash(p) ? days.filter((d) => !shut(d, p) && suited(d, p)) : days; return open.length || spare || (relaxed && isIdea(p)) ? open : days; };
  const put = (p, d, slot, more = {}) => { d.slots[slot].push({ ...p, pinned: false, slot, ...more, ...mark(d, p) }); if (more.wholeDay) d.open = d.open.filter((s) => s !== 'afternoon'); };
  // Puts a pick on the day it was given, by hand or by the assistant
  const partOn = (p, d, at = p) => (SLOTS.includes(at.slot) ? at.slot : slotAt(p.time) || wants(p).find((s) => d.parts.includes(s)) || d.parts[0] || (d.i === 0 ? 'evening' : 'morning'));
  const pin = (p, d, at = p) => {
    const slot = partOn(p, d, at);
    put(p, d, slot, { pinned: true, ...(isDayTrip(p) && slot === 'morning' && d.open.includes('afternoon') && !d.slots.afternoon.length && { wholeDay: true }) });
  };
  // Takes a pick out of the days again, and says where it was; the afternoon a day trip took is open again
  const lift = (p) => {
    for (const d of days) for (const s of SLOTS) {
      const at = d.slots[s].findIndex((q) => !q.fixed && q.name === p.name);
      if (at < 0) continue;
      const [q] = d.slots[s].splice(at, 1);
      if (q.wholeDay) d.open = SLOTS.filter((z) => z === 'afternoon' || d.open.includes(z));
      return { d, slot: s };
    }
    return null;
  };

  // ---- things to do. True when one they kept went over what a relaxed day holds
  const layThings = (list) => {
    let over = false;
    const done = new Set();
    // A day trip takes the morning and the afternoon of one free day, never the day of arrival or leaving when another is free
    for (const p of list.filter(isDayTrip).sort((a, b) => clash(b) - clash(a))) {
      const free = days.filter((d) => whole(d) && !d.slots.morning.length && !d.slots.afternoon.length && (!isIdea(p) || fits(d, p)));
      const opened = free.filter((d) => !shut(d, p)), from = opened.length || (relaxed && isIdea(p)) ? opened : free;
      const d = from.find((x) => x.i > 0 && x.i < n) || from[0];
      if (d) put(p, d, 'morning', { wholeDay: true }); else if (spare) spare.push(p); else continue;
      done.add(p);
    }
    const things = list.filter((p) => !done.has(p)), bare = () => days.filter((d) => whole(d) && !thingsOn(d)).length;
    const groups = isWide(base, loose) ? groupsOf(things, relaxed ? CALM : 3, things.length - bare()) : null, groupOf = (p) => groups?.get(p) || [p];
    // The ones closed on a day of the stay choose first, while their open days still have room, then the groups
    things.sort((a, b) => groupOf(b).some(clash) - groupOf(a).some(clash) || (groupOf(b).length > 1) - (groupOf(a).length > 1) || clash(b) - clash(a));
    const order = [...new Set(things.flatMap(groupOf))];
    let units = order.filter((p) => groupOf(p)[0] === p).length;
    for (const p of order) {
      const suits = wants(p), said = saidFor(p), parts = partsFor(p), near = groups && nearness(p, days), mates = groupOf(p).map((q) => q.name);
      // No more groups than whole days with nothing on them: this one goes to such a day, however near another day's plans are
      const last = groupOf(p)[0] === p && units-- <= bare();
      let best = null;
      for (const d of daysFor(p)) for (const s of parts(d)) {
        const calm = fits(d, p), here = d.slots[s].filter(isThing), rank = suits.indexOf(s);
        // With its group already on the day it joins it; the first of a group looks for a day with room for the others
        const there = mates.length > 1 && SLOTS.some((z) => d.slots[z].some((q) => mates.includes(q.name)));
        const tight = mates.length > 1 && !there && parts(d).filter((z) => z !== 'evening' && !d.slots[z].length).length < 2;
        const full = here.length < ROOM[s] ? 0 : there && here.length < 2 && here.every((q) => within(p, q, NEXT_KM)) ? 5
          : 100 + 30 * (here.length - ROOM[s]) + (here.some((q) => q.wholeDay) ? 60 : 0) + (d.i === n ? 10 : 0);   // when all is full, not on top of a day trip, and rather not before leaving
        if ((!calm && isIdea(p)) || (spare && (full >= 100 || rank < 0 || !calm))) continue;   // no room for it here
        const same = SLOTS.reduce((a, z) => a + d.slots[z].filter((q) => q.kind === p.kind).length, 0);
        const score = (rank < 0 ? 6 : rank * (said ? 4 : 2)) + load(d) * 3 + same * 5 + (d.i === n ? 2 : 0) + closeness(p, near?.[d.i] ?? null, rank >= 0)
          - (there ? GROUP_BONUS : 0) + (tight ? 20 : 0) + full + (calm ? 0 : 200) + (last && !(whole(d) && !thingsOn(d)) ? 60 : 0) + d.i * 0.01;
        if (!best || score < best.score) best = { d, s, score, calm };
      }
      if (!best && spare) { spare.push(p); continue; }
      if (!best && relaxed && isIdea(p)) continue;
      if (!best) { const d = days.find((x) => x.open.length) || days[0]; best = { d, s: d.open[0] || 'morning', calm: true }; }   // a day with nothing open still keeps the pick
      if (!best.calm) over = true;
      put(p, best.d, best.s);
    }
    return over;
  };

  // ---- places to eat and drink, once the things to do are in: each on the day of the sight it is nearest to, while that day
  // has a seat for it. One lunch and one dinner a day, one bar an evening, and a coffee in the sight's own part of the day
  const laid = (q) => { for (const d of days) for (const s of SLOTS) if (d.slots[s].some((x) => x.name === q.name)) return { d, s }; return {}; };
  // Where a sight was at that time: on the day it had been moved to or booked for by then, else where it is laid
  const stood = (q, then) => { const w = ticketAt(ticketFor(q), then) || placeAt(q, then), d = dayOn(w.date); return d ? { d, s: w.slot || wants(q).find((z) => d.parts.includes(z)) || 'morning' } : laid(q); };
  // The sights a place to eat is near, the nearest first, each where it was when the place was found (now: where it is laid)
  const sightsBy = (p, now) => (!located(p) ? [] : todo.filter((q) => isThing(q) && within(p, q, CLOSE_KM)).map((q) => ({ q, k: km(p, q), ...(now ? laid(q) : stood(q, foundAt(p))) })).filter((x) => x.d).sort((a, b) => a.k - b.k));
  // The part of the day with a seat by a sight (q, in part s), or null: dinner where the day ends, else lunch
  const seat = (p, d, q, s) => {
    const as = eatsAs(p), said = saidFor(p), taken = (z) => d.slots[z].some((x) => eatsAs(x) === as);
    if (shut(d, p)) return null;
    if (isDayTrip(q) && s === 'morning' && d.parts.includes(s) && as !== 'bar' && !taken(s)) return s;   // at the far end of a day trip, during it
    const end = SLOTS.flatMap((z) => [...d.slots[z].filter((x) => x.name !== q.name), ...(z === s ? [q] : [])]).filter((x) => located(x) && isThing(x)).at(-1);
    const parts = said ? [said] : as === 'bar' ? ['evening'] : as === 'snack' ? (s === 'morning' ? ['morning', 'afternoon'] : ['afternoon', 'morning']) : within(p, end, CLOSE_KM) ? ['evening', 'afternoon'] : ['afternoon', 'evening'];
    return parts.find((z) => allowed(d, p).includes(z) && !taken(z)) || null;
  };
  // With a later stay to come: the sight a place to eat is nearest to had no room here, so both go on to that one
  const goesOn = (p) => { const near = located(p) ? spare.filter((q) => isThing(q) && within(p, q, CLOSE_KM)).sort((a, b) => km(p, a) - km(p, b))[0] : null, here = sightsBy(p)[0]; return !!near && (!here || km(p, near) < here.k); };
  const layEats = (list, now = false) => {
    const rest = [];
    for (const p of list) {
      if (spare && goesOn(p)) { spare.push(p); continue; }
      const at = sightsBy(p, now).map((x) => ({ ...x, z: seat(p, x.d, x.q, x.s) })).find((x) => x.z);
      if (at) put(p, at.d, at.z); else rest.push(p);
    }
    // The others are spread over the days, the way they suit
    for (const p of rest) {
      const as = eatsAs(p), suits = wants(p), said = saidFor(p), parts = partsFor(p), near = isWide(base, loose) && nearness(p, days);
      let best = null;
      for (const d of daysFor(p)) for (const s of parts(d)) {
        const taken = (z) => d.slots[z].filter((q) => eatsAs(q) === as).length, rank = suits.indexOf(s), full = taken(s) ? 70 + 30 * taken(s) : 0;
        if (spare && (full || rank < 0)) continue;
        const score = (rank < 0 ? 6 : rank * (said ? 4 : 2)) + load(d) * 3 + SLOTS.reduce((a, z) => a + taken(z), 0) * 5 + (d.i === n ? 2 : 0) + closeness(p, near?.[d.i] ?? null, false) + full + d.i * 0.01;
        if (!best || score < best.score) best = { d, s, score };
      }
      if (!best && spare) { spare.push(p); continue; }
      if (!best && relaxed && isIdea(p)) continue;                    // closed on all of them: it waits on the cards
      if (!best) { const d = days.find((x) => x.open.length) || days[0]; best = { d, s: d.open[0] || 'morning' }; }
      put(p, best.d, best.s);
    }
  };

  // ---- 1. as if nothing had been moved
  const todo = kept.filter((p) => !covered.has(p.name)), base = todo.filter((p) => !p.guest);
  const held = (p) => { const f = startOf(p, ticketOf(p)); return dayOn(f.date) && (p.away || ticketFor(p) || dayOn(p.date)) ? f : null; };   // on a day from the start
  const things = base.filter((p) => isThing(p) && !held(p));
  const hold = () => { days = start(); if (spare) spare.length = 0; for (const p of base) { const at = held(p); if (at && (!asIdea(p) || fits(dayOn(at.date), p))) pin(p, dayOn(at.date), at); } };
  hold();
  const spaceLeft = days.reduce((a, d) => a + (things.some((p) => partsFor(p)(d).length) ? Math.max(0, most[d.i] - thingsOn(d)) : 0), 0) - things.filter((p) => !isIdea(p)).reduce((a, p) => a + weight(p), 0);
  for (let pool = things.filter(isIdea), few = pool.length; ;) {
    let left = spaceLeft;
    const ideas = !relaxed ? pool : pool.filter((p) => weight(p) <= left && (left -= weight(p), true)).slice(0, few);
    hold();
    // One that finds no day leaves its room to the next, and where a kept one goes over there is one fewer
    if (layThings(things.filter((p) => !isIdea(p) || ideas.includes(p))) && ideas.length) { few = ideas.length - 1; continue; }
    const there = names(), none = ideas.filter((p) => !there.has(p.name));
    if (!relaxed || !none.length) break;
    pool = pool.filter((p) => !none.includes(p));
  }
  if (spare) spare.push(...things.filter((p) => isIdea(p) && !names().has(p.name) && !spare.includes(p)));
  // ---- 2. places to eat, one saving after the other: what is found later takes a seat that is left
  const eats = base.filter((p) => !isThing(p) && !held(p));
  for (const at of [...new Set(eats.map(foundAt))]) layEats(eats.filter((p) => foundAt(p) === at));
  // ---- 3. what was moved, to its day; an idea at a relaxed pace only while the day has room
  const same = (a, b) => a?.date === b.date && (a.slot || null) === (b.slot || null);
  // A whole-day outing shares its morning and afternoon with nothing. So a day it comes to changes places with the day it left:
  // what Got a Plan had put there goes to that one. The same when something booked comes to the day of an outing that is not.
  // The places to eat at an outing's far end go wherever it goes, in the same part of the day (once it starts later: lunch or
  // dinner beside it), and change places with the ones in town. What is booked, or was put there by hand, stays
  const free = (x) => !x.pinned && !x.fixed, DAYTIME = ['morning', 'afternoon'];
  const take = (d, which, parts = DAYTIME) => parts.flatMap((s) => d.slots[s].filter((x) => free(x) && which(x)).map((x) => { const p = todo.find((q) => q.name === x.name); lift(p); return { p, s }; }));
  const near = (x, trips) => (isThing(x) ? null : trips.find((q) => isDayTrip(q) && within(x, q, CLOSE_KM))), closedFor = (d, p) => shut(d, p) && days.some((x) => !shut(x, p));
  const land = (p, d, s, from, putIt) => {
    const stays = from?.d === d, mine = isDayTrip(p) && s === 'morning';
    if (stays && (mine || !isDayTrip(p))) return putIt();
    const along = (from ? take(from.d, (x) => near(x, [p]), SLOTS) : []).map((x, _, l) => ({ ...x, s: mine || x.s === 'evening' ? x.s : s === 'evening' && l.length > 1 ? 'afternoon' : s }));
    const trip = stays || mine || !DAYTIME.includes(s) ? null : d.slots.morning.find((x) => free(x) && x.wholeDay);
    const back = !stays && from && whole(from.d) ? from.d : null, clear = back && !DAYTIME.some((z) => back.slots[z].some((x) => !free(x) && isThing(x)));
    // what leaves the day, and what comes to it from the other one
    const out = stays ? [] : take(d, (x) => (mine ? isThing(x) : x === trip)), gone = [p, ...out.map((x) => x.p)], theirs = take(d, (x) => near(x, gone.slice(1)), SLOTS), come = trip && clear ? take(back, () => true) : [];
    const inTown = (x) => !isThing(x) && !near(x, [p]), meals = new Set([...(mine ? DAYTIME : []), ...along.map((x) => x.s)]);
    if (!stays) out.push(...take(d, inTown, SLOTS.filter((z) => meals.has(z))));
    if (clear && theirs.some((x) => x.s === 'evening')) come.push(...take(back, inTown, ['evening']));
    const homeless = [], give = (list, to, at = (z) => z) => { for (const { p: q, s: z } of list) {
      if (!to?.parts.includes(at(z)) || closedFor(to, q) || (isDayTrip(q) && !clear)) homeless.push(q);
      else put(q, to, at(z), isDayTrip(q) && at(z) === 'morning' && !to.slots.afternoon.length ? { wholeDay: true } : {});
    } };
    give(out, back);
    putIt();
    give(come, d, (z) => (z === s && DAYTIME.includes(from.slot) ? from.slot : z));
    if (homeless.length) { layThings(homeless.filter(isThing)); layEats(homeless.filter((q) => !isThing(q))); }
    for (const { p: q, s: z } of [...along, ...theirs]) { const to = laid(near(q, gone)).d; if (to?.parts.includes(z) && !closedFor(to, q)) put(q, to, z); else layEats([q], true); }
  };
  base.filter((p) => p.later).forEach(lift);
  const moved = todo.filter((p) => p.away || (!ticketFor(p) && dayOn(p.date) && !same(held(p), p))), left = new Map(moved.map((p) => [p, lift(p)]));
  for (const p of moved.filter((x) => !x.away).sort((a, b) => !!a.suggested - !!b.suggested)) {
    const d = dayOn(p.date);
    if (p.suggested && !fits(d, p)) continue;
    if (isDayTrip(p)) land(p, d, partOn(p, d), left.get(p), () => pin(p, d)); else pin(p, d);
  }
  // ---- 4. what is booked, to the day of its ticket
  for (const p of [...todo].sort((a, b) => isDayTrip(b) - isDayTrip(a))) {
    const a = ticketFor(p), d = a && dayOn(a.date);
    if (!d) continue;
    const had = lift(p), was = had?.d === d ? had.slot : p.date === a.date && SLOTS.includes(p.slot) ? p.slot : null;
    const slot = slotAt(a.time) || was || wants(p).find((s) => d.parts.includes(s)) || d.parts[0] || 'morning';
    land(p, d, slot, had, () => {
      const wholeDay = isDayTrip(p) && slot === 'morning' && d.open.includes('afternoon') && !d.slots.afternoon.length;
      d.slots[slot].push({ ...a, name: p.name, area: p.area, lat: p.lat, lon: p.lon, kind: 'ticket', of: p.kind, fixed: true, pinned: true, slot, ...(wholeDay && { wholeDay }) });
      if (wholeDay) d.open = d.open.filter((s) => s !== 'afternoon');
    });
  }
  // What they kept is in the days, whatever else happens
  const there = names();
  for (const p of todo) if (!p.suggested && !p.away && !there.has(p.name) && !spare?.some((q) => q.name === p.name)) { const d = days.find((x) => partsFor(p)(x).length) || days[0]; put(p, d, partsFor(p)(d)[0] || 'morning'); }
  if (relaxed && shutOut && !spare) shutOut.push(...[...things, ...eats].filter((p) => p.suggested && !p.away && !p.later && !there.has(p.name) && days.some((d) => shut(d, p) && suited(d, p) && fits(d, p))));
  for (const d of days) for (const s of SLOTS) d.slots[s] = inTurn(d.slots[s], s);
  return days;
}

// The days of one stop of a trip as the planner shows them, and as Claude reads them back (save_local_picks), from the
// trip's view (stops, legs, outings, picks). What is not decided yet sits in the days as a suggestion, so a stop has a
// plan from the first answer; keeping or skipping settles it. Places to eat join once the things to do are decided (or
// kept), so the food still fits the days. toursOpen: tours found for the stop that are not kept or skipped yet.
export function stopPlan(V, x, { toursOpen = false } = {}) {
  const picks = V.picks?.[x.place] || [];
  const kept = picks.filter((p) => p.status === 'keep');
  // Tours and tickets saved for this stop (save_activity): with their day they sit in the plan, the rest are listed
  const saved = (V.outings || []).filter((a) => !a.moved).map((a) => ({ ...a, clash: flightClash(a, V) }));
  const outingsOf = (v) => saved.filter((a) => a.place === v.place && (!a.date || (v.arrive <= a.date && a.date <= v.depart)));
  const outings = outingsOf(x), fixed = outings.filter((a) => a.date);
  const visits = V.stops.filter((v) => v.nights > 0 && sameName(v.place, x.place)), again = x.nights > 0 && visits.length > 1;
  // When the way in lands and the way out leaves, from the flight or ride chosen for those legs: a 20:15 landing has no
  // afternoon, and a flight home at 18:55 leaves the leaving day its morning and the early afternoon
  const legs = V.legs || [], und = !!V.trip?.undated, shutOut = [];
  const lay = (v, list, more = {}) => {
    const inLeg = legs.find((l) => l.after === v.index - 1), outLeg = legs.find((l) => l.after === v.index);
    return planDays(v, list, { next: V.stops[v.index + 1]?.place || null, fixed: outingsOf(v).filter((a) => a.date), arriveAt: legTimes(inLeg)?.arr || null, leaveAt: legTimes(outLeg)?.dep || null,
      ...(inLeg?.lands > v.arrive && { onWay: daysApart(v.arrive, inLeg.lands), departs: inLeg.kind === 'out' ? null : legTimes(inLeg)?.dep }),
      wholeFirst: und && v.index === 0, wholeLast: und && v.index === V.stops.length - 1, weekdays: !und, shutOut, relaxed: V.trip?.pace === 'relaxed',
      rideMinutes: rideTime(inLeg), driveIn: driveOf(inLeg) && `${driveOf(inLeg)} from ${inLeg.fromName}`, driveOut: driveOf(outLeg), arriveBy: inLeg?.mode === 'flight' ? 'flight' : 'ground', leaveBy: outLeg?.mode === 'flight' ? 'flight' : 'ground', ...more });
  };
  const eatReady = !!picks.length && (kept.some(isThing) || (!toursOpen && !picks.some((p) => !p.status && isThing(p))));
  const undecided = picks.filter((p) => !p.status && p.kind !== 'stay' && (isThing(p) || eatReady));
  const list = picks.map((p) => (p.status || p.kind === 'stay' ? p : { ...p, status: 'keep', suggested: true, ...(!undecided.includes(p) && { later: true }) }));
  const plans = kept.length || (again ? visits.some((v) => outingsOf(v).some((a) => a.date)) : fixed.length) || undecided.length ? again ? layVisits(visits, list, outingsOf, lay) : new Map([[x, lay(x, list)]]) : null;
  const days = plans?.get(x) || null;
  // At a relaxed pace some suggestions stay out of the days (left; closedOut the ones of them closed on the days with
  // room); the cards still offer them. A stop without days leaves none out. open: the ones in the days of this stay
  const items = (list) => (list || []).flatMap((d) => SLOTS.flatMap((s) => d.slots[s])), inDays = new Set(items([...(plans?.values() || [])].filter(Boolean).flat()).map((p) => p.name)), here = new Set(items(days).filter((p) => p.suggested).map((p) => p.name));
  const left = days ? undecided.filter((p) => !inDays.has(p.name)) : [], open = days ? undecided.filter((p) => here.has(p.name)) : undecided;
  const closedOut = left.filter((p) => shutOut.some((q) => q.name === p.name));
  // other: the days of the other stays at a place they come back to
  return { picks, kept, outings, fixed, open, left, closedOut, eatReady, days, other: again ? [...(plans || [])].flatMap(([v, l]) => (v.index === x.index ? [] : l || [])) : [] };
}
const sameName = (a, b) => String(a).trim().toLowerCase() === String(b).trim().toLowerCase();
// A place with more than one stay on the trip: each pick is planned once, in the first stay with room for it, one with a day
// of its own (by hand, or its ticket's) in the stay that holds the day. What no stay has room for goes in the longest
function layVisits(visits, list, outingsOf, lay) {
  // A day two stays share (a stop without a night between them): the morning is the first one's, the rest the next one's
  const holding = (date, slot) => { const on = date ? visits.filter((v) => v.arrive <= date && date <= v.depart) : []; return (slot && slot !== 'morning' ? on.at(-1) : on[0]) || null; };
  const tickets = [...new Set(visits.flatMap((v) => outingsOf(v).filter((a) => a.date)))], own = ticketsOf(list, tickets), loose = tickets.filter((a) => ![...own.values()].includes(a));
  const ticketFor = (p) => own.get(p.name) || (!p.date && !p.suggested && isDayTrip(p) && loose.find((a) => sameOuting(p, a, a.place))) || null;
  const home = (p) => { const a = ticketFor(p); return a ? holding(a.date, slotAt(a.time)) : holding(p.date, p.slot); };
  const from = (p) => { const f = startOf(p, own.get(p.name)); return home(p) ? holding(f.date, f.slot) : null; };      // the stay it was first seen on a day of
  const fits = list.filter((p) => p.status === 'keep' && p.kind !== 'stay');
  const layIn = (v, mine, spare) => lay(v, [...mine.map((p) => (home(p) && home(p) !== v ? { ...p, away: true } : p)), ...fits.filter((p) => home(p) === v && !mine.includes(p)).map((p) => ({ ...p, guest: true }))],
    { own, spare, fixed: tickets.filter((a) => holding(a.date, slotAt(a.time)) === v) });
  let rest = fits;
  const plans = new Map(), took = new Map();
  for (const v of visits) {
    const mine = rest.filter((p) => !from(p) || from(p) === v), spare = [];
    plans.set(v, layIn(v, mine, spare));
    const on = new Set(spare.map((p) => p.name));
    took.set(v, mine.filter((p) => !on.has(p.name)));
    rest = rest.filter((p) => !mine.includes(p) || on.has(p.name));
  }
  if (rest.length) { const v = visits.reduce((a, b) => (b.nights > a.nights ? b : a)); plans.set(v, layIn(v, [...took.get(v), ...rest], null)); }
  return plans;
}
