// The days of a stay with the kept picks in them: morning, afternoon and evening, the arrival day from the afternoon,
// the leaving day a morning. Each kind goes where it suits (dinner in the evening, a beach in the afternoon), spread
// over the days; a pick the traveller put on a day goes there and moves nothing else. Pure, so the same picks always land
// the same way.
import { km } from './musts.js';

export const SLOTS = ['morning', 'afternoon', 'evening'];
const ROOM = { morning: 1, afternoon: 1, evening: 2 };              // dinner and a drink after
// The parts of the day each kind suits, best first
const SUITS = { food: ['evening', 'afternoon'], drink: ['evening'], beach: ['afternoon', 'morning'], view: ['evening', 'morning'],
  activity: ['morning', 'afternoon'], shop: ['afternoon', 'morning'], other: ['afternoon', 'morning'] };
// What closes or goes dark by evening (a temple, garden or museum is saved as "other"): Got a Plan never puts it there
const daytimeOnly = (p) => ['other', 'beach', 'shop'].includes(p.kind) || !SUITS[p.kind] || isDayTrip(p) || isCafe(p);
// A café saved as "drink" is no evening drink
const isCafe = (p) => p.kind === 'drink' && /(^|[^a-z])(coffees?|cafes?|teas?|teahouse|tearoom|breakfasts?)(?![a-z])/.test(`${p.name || ''} ${p.why || ''}`.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase());
const suitsOf = (p) => (isCafe(p) ? ['morning', 'afternoon'] : SUITS[p.kind] || SUITS.other);
// The part of the day a pick's own words ask for, unless they ask for an evening it must not have
const saidFor = (p) => { const said = timeSaid(`${p.why || ''} ${p.name || ''}`); return said === 'evening' && daytimeOnly(p) ? null : said; };

const addDays = (iso, n) => { const d = new Date(`${iso}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };

// The part of the day a start time falls in: before noon the morning, before five the afternoon
export const slotAt = (time) => { const hr = Number(String(time || '').split(':')[0]); return !String(time || '').includes(':') ? null : hr < 12 ? 'morning' : hr < 17 ? 'afternoon' : 'evening'; };

// The part of the day a pick's own words ask for: "go before noon", "best at sunset", "a lunch spot"
export function timeSaid(words) {
  const w = String(words || '').toLowerCase();
  if (/\b(before noon|in the morning|mornings?\b|early|sunrise|breakfast|opens? at [5-9]|\d{1,2} ?am\b)/.test(w)) return 'morning';
  if (/\b(sunset|evening|at night|after dark|dinner|nightlife|cocktails?)\b/.test(w)) return 'evening';
  if (/\b(lunch|midday|afternoon)\b/.test(w)) return 'afternoon';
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
// The latest a part of the day can still start after landing (ready = landing + the way to the hotel), and the earliest
// the leaving day's parts can end before the way to the airport or station begins
const START_BY = { morning: 600, afternoon: 930, evening: 1290 }, END_AT = { morning: 630, afternoon: 900, evening: 1200 };
const FLIGHT_IN = 90, FLIGHT_OUT = 180, GROUND_IN = 30, GROUND_OUT = 60;
// After a landing later than this, or a ride this long, the day of arriving has room for a place to eat and nothing else
const LATE_LANDING = 900, LONG_RIDE = 360;
// The times in a flight or ride summary: "TAP Air Portugal TP 555, 17:30 MUC → 20:15 LIS" leaves at 17:30 and lands at 20:15
export function timesOf(summary) {
  const t = String(summary || '');
  const pair = /\b([01]?\d|2[0-3])[:.]([0-5]\d)\b(?:\s*[A-Z]{3})?\s*(?:→|->|–|—|-|to)\s*(?:[A-Z]{3}\s*)?([01]?\d|2[0-3])[:.]([0-5]\d)\b/.exec(t);
  if (pair) return { dep: `${pair[1]}:${pair[2]}`, arr: `${pair[3]}:${pair[4]}` };
  const one = /\b([01]?\d|2[0-3]):([0-5]\d)\b(?!\s*(?:h\b|hrs?\b|min|EUR|USD|GBP|€|\$|£))/.exec(t);
  return one ? { dep: `${one[1]}:${one[2]}`, arr: null } : null;
}
const legTimes = (l) => timesOf(l?.chosen?.summary);
// How long a leg on the ground takes, in minutes: the ride picked for it when its length is known, else the leg's own time
const rideTime = (l) => (!l || l.mode === 'flight' ? null : l.rides?.find((o) => o.mode === l.chosen?.ride && (!o.depart || String(l.chosen.summary).includes(o.depart)))?.minutes ?? l.minutes ?? null);
export const driveTime = (m) => (m == null ? '' : m < 60 ? `about ${m} min` : `about ${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60}` : ''}`);
// "about 3 h 30 drive" for a leg they drive, else null
const driveOf = (l) => (l?.mode === 'road' && (l.selfDrive || l.chosen?.ride === 'drive') && rideTime(l) ? `${driveTime(rideTime(l))} drive` : null);
// Sights close together share a day, so the traveller isn't crossing town and back. Neighbours are first gathered in groups,
// the closest first: up to three things next door to each other (NEXT_KM), or two a short walk apart (CLOSE_KM). A group looks
// for a day with room for it and stays together, two in one part of the day if need be. Beyond that a day whose plans are a
// short walk from the pick draws it into a part of the day its kind suits, even over a quieter day, and the farther a day's
// plans are, the less it suits (up to FAR_KM). Where everything is within a short walk (a small town), the days just spread.
const CLOSE_KM = 1.5, NEXT_KM = 0.8, FAR_KM = 8, NEAR_BONUS = 12, GROUP_BONUS = 40;
const located = (p) => Number.isFinite(p?.lat) && Number.isFinite(p?.lon);
const nextDoor = (p, q) => { const k = km(p, q); return k != null && k <= NEXT_KM; };
// Each pick's group, most in one; null where the whole place is a short walk. fixed: tickets, which count for how far it stretches
function groupsOf(picks, fixed, most) {
  const list = picks.filter((p) => located(p) && isThing(p) && !isDayTrip(p)), all = [...list, ...fixed.filter((a) => located(a) && !isDayTrip(a))];
  if (!all.some((p, i) => all.some((q, j) => j > i && km(p, q) > CLOSE_KM))) return null;
  const group = new Map(list.map((p) => [p, [p]]));
  const pairs = list.flatMap((p, i) => list.slice(i + 1).map((q) => ({ p, q, k: km(p, q) }))).filter((x) => x.k <= CLOSE_KM).sort((a, b) => a.k - b.k);
  for (const { p, q, k } of pairs) {
    const a = group.get(p), b = group.get(q);
    if (a === b || a.length + b.length > Math.min(most, k <= NEXT_KM ? 3 : 2)) continue;
    const one = list.filter((x) => a.includes(x) || b.includes(x));
    one.forEach((x) => group.set(x, one));
  }
  return group;
}
// For each day: how near the pick its closest located plan is (km, or null)
const nearness = (p, days) => days.map((d) => SLOTS.flatMap((s) => d.slots[s]).reduce((best, q) => { const k = km(p, q); return k == null || (best != null && best <= k) ? best : k; }, null));
// What a day's nearness adds to a pick's score in one part of that day (suits: whether its kind suits that part)
function closeness(p, near, suits) {
  if (near == null) return 0;
  const eats = p.kind === 'food' || p.kind === 'drink';
  if (near <= CLOSE_KM) return !eats && suits ? -NEAR_BONUS : 0;
  return Math.min(near, FAR_KM) * 0.75;
}
// The day and part of the day a pick was given by hand, as it was at a moment (saved): its earlier ones are kept with it, each
// with when it ended (`was`, kept by moved() in src/store.mjs)
const placeAt = (p, saved) => (saved && (p.was || []).find((w) => w.until > saved)) || p;
// How full a day is: the things to do in it, a whole day out as two. Places to eat and drink don't count
export const CALM = 2;
export const isThing = (p) => p.kind !== 'food' && p.kind !== 'drink';
export const thingsOn = (d) => SLOTS.reduce((a, s) => a + d.slots[s].filter(isThing).reduce((m, q) => m + (q.wholeDay ? 2 : 1), 0), 0);
// A day trip is one outing that takes a whole day (the pick says so, or its name does)
export const isDayTrip = (p) => p.day_trip === true || /\bday[- ]?trips?\b|\bexcursion\b/i.test(p.name || '');
const GENERIC = new Set(['ticket', 'tickets', 'entry', 'guide', 'guided', 'tours', 'visit', 'museum', 'palace', 'castle', 'tower', 'island', 'islands', 'market', 'church', 'with', 'from', 'trip']);
const words = (t) => String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length >= 4 && !GENERIC.has(w));
// A booked ticket that is the same outing as a kept pick: they share the place it is at or a distinctive word
const sameOuting = (p, a, home = '') => { const skip = new Set(words(`${home} ${a.place || ''}`)), w = new Set(words(`${a.name}`).filter((x) => !skip.has(x))); return words(`${p.area || ''} ${p.name}`).filter((x) => !skip.has(x)).some((x) => w.has(x)); };
// A ticket with the very name of a kept pick ("Louvre Museum", "Skip the line: Louvre Museum ticket") is that pick, booked
const TICKET_WORDS = new Set(['ticket', 'tickets', 'entry', 'entrance', 'admission', 'timed', 'priority', 'the', 'a', 'to', 'for', 'of']);
const plainName = (t) => String(t || '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/skip[- ]the[- ]lines?|fast[- ]track/g, ' ').split(/[^\p{L}\p{N}]+/u).filter((w) => w && !TICKET_WORDS.has(w)).join(' ');
const isTicketOf = (a, p) => !p.suggested && p.status === 'keep' && p.kind !== 'stay' && !!plainName(p.name) && plainName(p.name) === plainName(a.name);

// stop: { arrive, depart, nights }; picks as saved; next: where the trip goes after, for the leaving day.
// fixed: tours and tickets saved for a day (save_activity), placed first at their time and never moved by Got a Plan.
// arriveAt / leaveAt: when the way in lands and the way out leaves ("20:15"), with arriveBy / leaveBy 'flight' or
// 'ground': the arrival day and the leaving day have as much of them as is left (a 20:15 landing has no afternoon).
// rideMinutes: how long the ride in takes, when it isn't a flight.
// driveIn / driveOut: the drive there and on, in words, for a day whose hour isn't known.
// wholeFirst / wholeLast: a trip without dates has no way in or out yet, so its first and last day are whole days.
// relaxed: the traveller takes it slow. What they kept is all in, as ever; suggestions are added after it and stop at two
// things a day (one on the day of arriving or leaving, a day trip counts as two), and the ones over that are left out.
// Places to eat don't count.
// The days are first laid out as if nothing were put anywhere by hand, then each pick with a day of its own goes there: what
// the traveller did not touch stays where they saw it, and two things may share a part of a day. Only at a relaxed pace an
// idea the assistant gave a day (not kept yet) holds its room from the start, as it counts toward the two a day.
// A pick closed on some weekdays goes on a day it is open; where the stay has none, or the traveller put it on a closed
// day, it is marked shut. weekdays: false for a trip without dates, whose days have no weekday yet. shutOut: an array that
// collects the suggestions a relaxed pace leaves out because the days with room are the ones they are closed on.
// spare: for a stay with a later one at the same place, an array that takes what has no room here, for that one. There a pick
// may be marked away (by hand it is on a day of the other stay: laid out here, then taken out, so nothing else moves) or
// guest (laid out in the other stay, on a day of this one by hand).
export function planDays(stop, picks = [], { next = null, fixed = [], arriveAt = null, leaveAt = null, arriveBy = 'flight', leaveBy = 'flight', rideMinutes = null, driveIn = null, driveOut = null, wholeFirst = false, wholeLast = false, relaxed = false, weekdays = true, shutOut = null, spare = null } = {}) {
  if (!stop?.nights || !stop.arrive) return null;
  const n = stop.nights;
  const days = Array.from({ length: n + 1 }, (_, i) => {
    const date = addDays(stop.arrive, i);
    const whole = (i === 0 && wholeFirst) || (i === n && wholeLast);
    let open = whole ? SLOTS : i === 0 ? ['afternoon', 'evening'] : i === n ? ['morning'] : SLOTS;
    const lands = i === 0 ? mins(arriveAt) : null, leaves = i === n ? mins(leaveAt) : null;
    if (lands != null) { const ready = lands + (arriveBy === 'flight' ? FLIGHT_IN : GROUND_IN); open = SLOTS.filter((s) => ready <= START_BY[s]); }
    if (leaves != null) { const by = leaves - (leaveBy === 'flight' ? FLIGHT_OUT : GROUND_OUT); open = SLOTS.filter((s) => by >= END_AT[s]); }
    const at = i === 0 ? hhmm(arriveAt) : i === n ? hhmm(leaveAt) : null;
    const drive = i === 0 ? driveIn : i === n ? driveOut : null;
    const tag = whole && !at && !drive ? null : i === 0 ? (at ? `Arrive · ${arriveBy === 'flight' ? 'lands' : 'arrives'} ${at}` : `Arrive${drive ? ` · ${drive}` : ''}`)
      : i === n ? `${next ? `Leave for ${next}` : 'Leave'}${at ? ` · ${leaveBy === 'flight' ? 'flight' : 'departs'} ${at}` : drive ? ` · ${drive}` : ''}` : null;
    const eatOnly = i === 0 && (arriveBy === 'flight' ? lands > LATE_LANDING : rideMinutes >= LONG_RIDE);
    return { date, i, open, tag, eatOnly, slots: { morning: [], afternoon: [], evening: [] } };
  });
  const kept = picks.filter((p) => p.status === 'keep' && p.kind !== 'stay');
  const load = (d) => SLOTS.reduce((a, s) => a + d.slots[s].length, 0);
  const covered = new Set(), tickets = new Map();   // pick → its ticket, on a day of this stay: one plan, on the ticket's day and at its time
  for (const a of fixed) { const p = days.some((x) => x.date === a.date) && kept.find((q) => !tickets.has(q) && isTicketOf(a, q)); if (p) tickets.set(p, a); }
  const loose = fixed.filter((a) => ![...tickets.values()].includes(a));
  for (const a of loose) {
    const d = a.date && days.find((x) => x.date === a.date);
    if (!d) continue;
    const slot = slotAt(a.time) || d.open.find((s) => s !== 'evening') || d.open[0] || 'morning';
    // A kept day trip that is this booked outing is one plan, the ticket's: the day is its day
    const same = kept.filter((p) => !p.date && !p.suggested && isDayTrip(p) && sameOuting(p, a, stop.place));
    same.forEach((p) => covered.add(p.name));
    d.slots[slot].push({ ...a, kind: 'ticket', fixed: true, pinned: true, slot, ...(same.length ? { covers: same.map((p) => p.name) } : {}) });
    if (same.length) d.open = d.open.filter((s) => s === slot || (s === 'evening'));
  }
  const most = days.map((d) => (!relaxed ? Infinity : (d.i === 0 && !wholeFirst) || (d.i === n && !wholeLast) ? 1 : CALM));
  const fits = (d, p) => !p.suggested || !isThing(p) || thingsOn(d) + (isDayTrip(p) ? 2 : 1) <= most[d.i];   // a day trip needs a day to itself, wherever it lands
  const shut = (d, p) => weekdays && isClosed(p, d.date);
  const mark = (d, p) => (shut(d, p) ? { shut: true } : {});
  const clash = (p) => days.some((d) => shut(d, p));   // closed on a day of this stay; any other pick lands as if it never closed
  const todo = kept.filter((q) => !covered.has(q.name));
  // The parts of a day Got a Plan may put a pick in; where the whole stay has none, any part that is open
  const allowed = (d, p) => (d.eatOnly && (p.kind !== 'food' || SLOTS.some((s) => d.slots[s].some((q) => q.kind === 'food'))) ? [] : d.open.filter((s) => s !== 'evening' || !daytimeOnly(p)));
  const partsFor = (p) => (spare || days.some((d) => allowed(d, p).length) ? (d) => allowed(d, p) : (d) => d.open);
  const dayFor = (p) => (p.date && days.find((x) => x.date === p.date)) || null;
  const holds = (p) => relaxed && p.suggested && dayFor(p);
  // Puts a pick on the day it was given, by hand or by the assistant
  const pin = (p, d) => {
    const slot = SLOTS.includes(p.slot) ? p.slot : suitsOf(p).find((s) => d.open.includes(s)) || d.open[0] || (d.i === 0 ? 'evening' : 'morning');
    const whole = isDayTrip(p) && slot === 'morning' && d.open.includes('afternoon') && !d.slots.afternoon.length;
    if (whole) d.open = d.open.filter((s) => s !== 'afternoon');
    d.slots[slot].push({ ...p, pinned: true, slot, ...(whole ? { wholeDay: true } : {}), ...mark(d, p) });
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
  // A place to eat or drink goes with the sight it is nearest to: on its day, and in its part of the day unless its own words
  // name another ("lunch", "breakfast"); a bar waits for the evening of that day. beside: which sight each one went with
  const beside = new Map();
  const nextTo = (p) => (isThing(p) || !located(p) ? null : days.filter((d) => !shut(d, p)).flatMap((d) => SLOTS.flatMap((s) => d.slots[s])
    .filter((q) => !q.fixed && isThing(q)).map((q) => ({ d, q, k: km(p, q) }))).filter((x) => x.k != null && x.k <= CLOSE_KM)
    .sort((a, b) => !!a.q.suggested - !!b.q.suggested || a.k - b.k)[0] || null);
  // With a later stay to come: the sight a place to eat is nearest to had no room here, so both go on to that one
  const goesOn = (p) => { const near = located(p) ? spare.filter((q) => isThing(q) && km(p, q) != null && km(p, q) <= CLOSE_KM).sort((a, b) => km(p, a) - km(p, b))[0] : null, here = nextTo(p); return !!near && (!here || km(p, near) < here.k); };
  const sit = (p, d, slot) => {
    const want = saidFor(p) || (p.kind === 'drink' && !isCafe(p) ? 'evening' : null), s = d.open.includes(want) ? want : slot;
    d.slots[s].push({ ...p, pinned: false, slot: s, ...mark(d, p) });
  };
  const place = (list) => {
    const rest = [];
    for (const p of list) {
      if (!holds(p)) rest.push(p); else if (fits(dayFor(p), p)) pin(p, dayFor(p));
    }
    // A day trip takes the morning and the afternoon of one free day, never the day of arrival or leaving when another is free
    const placedTrips = new Set();
    // The ones closed on a day of the stay choose first, while their open days still have room; ideas at a relaxed pace
    // keep their order, as going first would push another one out of the days
    const groups = groupsOf(rest, loose, relaxed ? CALM : 3), groupOf = (p) => groups?.get(p) || [p];
    if (!(relaxed && rest.every((p) => p.suggested))) rest.sort((a, b) => groupOf(b).some(clash) - groupOf(a).some(clash) || (groupOf(b).length > 1) - (groupOf(a).length > 1) || clash(b) - clash(a));
    const order = [...new Set(rest.flatMap(groupOf))].sort((a, b) => isThing(b) - isThing(a));   // a group is placed one after the other, places to eat after the sights they may be next to
    for (const p of rest.filter(isDayTrip)) {
      const free = days.filter((d) => !d.eatOnly && d.open.includes('morning') && d.open.includes('afternoon') && !d.slots.morning.length && !d.slots.afternoon.length && fits(d, p));
      const opened = free.filter((x) => !shut(x, p)), from = opened.length || (relaxed && p.suggested) ? opened : free;
      const d = from.find((x) => x.i > 0 && x.i < n) || from[0];
      if (!d && spare) { spare.push(p); placedTrips.add(p); }
      if (!d) continue;
      d.slots.morning.push({ ...p, pinned: false, slot: 'morning', wholeDay: true, ...mark(d, p) });
      d.open = d.open.filter((s) => s !== 'afternoon');
      placedTrips.add(p);
    }
    for (const p of order) {
      if (placedTrips.has(p)) continue;
      if (spare && !isThing(p) && goesOn(p)) { spare.push(p); continue; }
      const next = nextTo(p);
      if (next) { sit(p, next.d, next.q.slot); beside.set(p.name, next.q.name); continue; }
      const kindSuits = suitsOf(p), parts = partsFor(p), said = saidFor(p);
      const suits = said ? [said, ...kindSuits.filter((s) => s !== said)] : kindSuits;
      let best = null;
      const near = groups && nearness(p, days), mates = groupOf(p).map((q) => q.name);
      // For one closed on a day of the stay: the days it is open and has a part it suits (a museum closed on the one full
      // day is not for the evening of landing). With none, a suggestion at a relaxed pace waits on the cards; anything
      // else takes a day all the same, marked shut
      const suited = (d) => parts(d).some((s) => suits.includes(s));
      const openDays = clash(p) ? days.filter((d) => !shut(d, p) && suited(d)) : days;
      for (const d of openDays.length || spare || (relaxed && p.suggested) ? openDays : days) for (const s of SLOTS) {
        if (!parts(d).includes(s) || !fits(d, p)) continue;
        const rank = suits.indexOf(s);
        // With its group already on the day it joins it; the first of a group looks for a day with room for the others
        const there = mates.length > 1 && SLOTS.some((z) => d.slots[z].some((q) => mates.includes(q.name)));
        const tight = mates.length > 1 && !there && parts(d).filter((z) => z !== 'evening' && !d.slots[z].length).length < 2;
        const full = d.slots[s].length < ROOM[s] ? 0 : there && d.slots[s].length < 2 && d.slots[s].every((q) => nextDoor(p, q)) ? 5
          : 100 + 30 * (d.slots[s].length - ROOM[s]) + (d.slots[s].some((q) => q.wholeDay) ? 60 : 0) + (d.i === n ? 10 : 0);   // when all is full, not on top of a day trip, and rather not before leaving
        if (spare && (full >= 100 || rank < 0)) continue;   // no room for it here
        const same = SLOTS.reduce((a, z) => a + d.slots[z].filter((q) => q.kind === p.kind && !beside.has(q.name)).length, 0);   // two dinners a day is one too many
        const score = (rank < 0 ? 6 : rank * (said ? 4 : 2)) + load(d) * 3 + same * 5 + (d.i === n ? 2 : 0) + closeness(p, near?.[d.i] ?? null, rank >= 0) - (there ? GROUP_BONUS : 0) + (tight ? 20 : 0) + full + d.i * 0.01;
        if (!best || score < best.score) best = { d, s, score };
      }
      if (!best && spare) { spare.push(p); continue; }
      if (!best && relaxed && p.suggested) { if (days.some((d) => shut(d, p) && suited(d) && fits(d, p))) shutOut?.push(p); continue; }
      if (!best) { const d = days.find((x) => x.open.length) || days[0]; best = { d, s: d.open[0] || 'morning' }; }   // a day with nothing open still keeps the pick
      best.d.slots[best.s].push({ ...p, pinned: false, slot: best.s, ...mark(best.d, p) });
    }
  };
  const own = todo.filter((p) => !p.guest || holds(p));
  for (const group of relaxed ? [own.filter((p) => !p.suggested), own.filter((p) => p.suggested)] : [own]) place(group);
  own.filter((p) => p.away).forEach(lift);
  // One found after its sight was moved goes where the sight was at that time; one that was there before stays where it was
  for (const p of todo) {
    const q = !dayFor(p) && beside.has(p.name) && todo.find((x) => x.name === beside.get(p.name)), a = q && tickets.get(q);
    const at = a && !((a.since || a.at) > p.saved) ? { date: a.date, slot: slotAt(a.time) } : q && !holds(q) ? placeAt(q, p.saved) : null, d = at && dayFor(at);
    if (d && !shut(d, p)) { lift(p); sit(p, d, at.slot || suitsOf(q).find((s) => d.open.includes(s)) || 'morning'); }
  }
  for (const p of todo) if (dayFor(p) && !holds(p) && !tickets.has(p)) { lift(p); pin(p, dayFor(p)); }
  for (const [p, a] of tickets) {
    const d = dayFor(a), had = lift(p), was = had?.d === d ? had.slot : p.date === a.date && SLOTS.includes(p.slot) ? p.slot : null;
    const slot = slotAt(a.time) || was || d.open.find((s) => s !== 'evening') || d.open[0] || 'morning';
    const whole = isDayTrip(p) && slot === 'morning' && d.open.includes('afternoon') && !d.slots.afternoon.length;
    if (whole) d.open = d.open.filter((s) => s !== 'afternoon');
    d.slots[slot].push({ ...a, name: p.name, area: p.area, lat: p.lat, lon: p.lon, kind: 'ticket', fixed: true, pinned: true, slot, ...(whole ? { wholeDay: true } : {}) });
  }
  // At a relaxed pace the room that came free takes an idea that was waiting
  if (relaxed && !spare) { const now = new Set(days.flatMap((d) => SLOTS.flatMap((s) => d.slots[s].map((q) => q.name)))); shutOut?.splice(0); place(own.filter((p) => p.suggested && !p.away && !holds(p) && !now.has(p.name))); }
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
  const outingsOf = (v) => (V.outings || []).filter((a) => a.place === v.place && !a.moved && (!a.date || (v.arrive <= a.date && a.date <= v.depart)));
  const outings = outingsOf(x), fixed = outings.filter((a) => a.date);
  const visits = V.stops.filter((v) => v.nights > 0 && sameName(v.place, x.place)), again = x.nights > 0 && visits.length > 1;
  // When the way in lands and the way out leaves, from the flight or ride chosen for those legs: a 20:15 landing has no
  // afternoon, and a flight home at 18:55 leaves the leaving day its morning and the early afternoon
  const legs = V.legs || [], und = !!V.trip?.undated, shutOut = [];
  const lay = (v, list, spare = null) => {
    const inLeg = legs.find((l) => l.after === v.index - 1), outLeg = legs.find((l) => l.after === v.index);
    return planDays(v, list, { next: V.stops[v.index + 1]?.place || null, fixed: outingsOf(v).filter((a) => a.date), arriveAt: legTimes(inLeg)?.arr || null, leaveAt: legTimes(outLeg)?.dep || null,
      wholeFirst: und && v.index === 0, wholeLast: und && v.index === V.stops.length - 1, weekdays: !und, shutOut, spare, relaxed: V.trip?.pace === 'relaxed',
      rideMinutes: rideTime(inLeg), driveIn: driveOf(inLeg) && `${driveOf(inLeg)} from ${inLeg.fromName}`, driveOut: driveOf(outLeg), arriveBy: inLeg?.mode === 'flight' ? 'flight' : 'ground', leaveBy: outLeg?.mode === 'flight' ? 'flight' : 'ground' });
  };
  const eatReady = !!picks.length && (kept.some(isThing) || (!toursOpen && !picks.some((p) => !p.status && isThing(p))));
  const undecided = picks.filter((p) => !p.status && p.kind !== 'stay' && (isThing(p) || eatReady));
  const list = picks.map((p) => (undecided.includes(p) ? { ...p, status: 'keep', suggested: true } : p));
  const plans = kept.length || (again ? visits.some((v) => outingsOf(v).some((a) => a.date)) : fixed.length) || undecided.length ? again ? layVisits(visits, list, outingsOf, lay) : new Map([[x, lay(x, list)]]) : null;
  const days = plans?.get(x) || null;
  // At a relaxed pace some suggestions stay out of the days (left; closedOut the ones of them closed on the days with
  // room); the cards still offer them. A stop without days leaves none out. open: the ones in the days of this stay
  const ideas = (list) => new Set((list || []).flatMap((d) => SLOTS.flatMap((s) => d.slots[s].filter((p) => p.suggested).map((p) => p.name))));
  const inDays = ideas([...(plans?.values() || [])].filter(Boolean).flat()), here = ideas(days);
  const left = days ? undecided.filter((p) => !inDays.has(p.name)) : [], open = days ? undecided.filter((p) => here.has(p.name)) : undecided;
  const closedOut = left.filter((p) => shutOut.some((q) => q.name === p.name));
  return { picks, kept, outings, fixed, open, left, closedOut, eatReady, days };
}
const sameName = (a, b) => String(a).trim().toLowerCase() === String(b).trim().toLowerCase();
// A place with more than one stay on the trip: each pick is planned once, in the first stay with room for it, one with a day
// of its own (by hand, or its ticket's) in the stay that holds the day. What no stay has room for goes in the longest
function layVisits(visits, list, outingsOf, lay) {
  const holding = (date) => (date && visits.find((v) => v.arrive <= date && date <= v.depart)) || null;
  const tickets = visits.flatMap((v) => outingsOf(v).filter((a) => a.date));
  const home = (p) => holding(tickets.find((a) => isTicketOf(a, p) || (!p.date && !p.suggested && p.status === 'keep' && isDayTrip(p) && sameOuting(p, a, a.place)))?.date || p.date);
  const cast = (v, own) => [...own.map((p) => (home(p) && home(p) !== v ? { ...p, away: true } : p)), ...list.filter((p) => home(p) === v && !own.includes(p)).map((p) => ({ ...p, guest: true }))];
  let rest = list.filter((p) => p.status === 'keep' && p.kind !== 'stay');
  const plans = new Map(), took = new Map();
  for (const v of visits) {
    const spare = [], days = lay(v, cast(v, rest), spare), on = new Set(spare.map((p) => p.name));
    plans.set(v, days);
    took.set(v, rest.filter((p) => !on.has(p.name)));
    rest = rest.filter((p) => on.has(p.name));
  }
  if (rest.length) { const v = visits.reduce((a, b) => (b.nights > a.nights ? b : a)); plans.set(v, lay(v, cast(v, [...took.get(v), ...rest]))); }
  return plans;
}
