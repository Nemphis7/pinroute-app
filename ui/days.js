// The days of a stay with the kept picks in them: morning, afternoon and evening, the arrival day from the afternoon,
// the leaving day a morning. Each kind goes where it suits (dinner in the evening, a beach in the afternoon), spread
// over the days; a pick the traveller put on a day stays there. Pure, so the same picks always land the same way.
import { km } from './musts.js';
import { flightTimes, hhmmOf, clock24 } from './flightline.js';
import { plainLetters } from '../src/letters.mjs';

export const SLOTS = ['morning', 'afternoon', 'evening'];
const ROOM = { morning: 1, afternoon: 1, evening: 2 };              // dinner and a drink after
// The parts of the day each kind suits, best first
const SUITS = { food: ['evening', 'afternoon'], drink: ['evening'], beach: ['afternoon', 'morning'], view: ['evening', 'morning'],
  activity: ['morning', 'afternoon'], shop: ['afternoon', 'morning'], other: ['afternoon', 'morning', 'evening'] };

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
// Where the plans are spread across a city, sights close together share a day, so the traveller isn't crossing town
// and back: a day whose plans are a short walk from the pick (CLOSE_KM) draws it into a part of the day its kind suits,
// even over a quieter day, and the farther a day's plans are, the less it suits (up to FAR_KM). Places to eat and drink
// are only kept off far days, so two dinners never pair up. A city counts as spread out when at least two plans in it
// (day trips aside) are more than SPREAD_KM from the pick; in a small town the days spread as before.
const CLOSE_KM = 1.5, SPREAD_KM = 4, FAR_KM = 8, NEAR_BONUS = 12;
const located = (p) => Number.isFinite(p?.lat) && Number.isFinite(p?.lon);
// For each day: how near the pick its closest located plan is (km, or null), and whether the city is spread out
function nearness(p, days) {
  if (!located(p)) return null;
  let far = 0;
  const near = days.map((d) => {
    let best = null;
    for (const s of SLOTS) for (const q of d.slots[s]) {
      const k = km(p, q);
      if (k == null) continue;
      if (k > SPREAD_KM && !q.wholeDay && !isDayTrip(q)) far += 1;
      if (best == null || k < best) best = k;
    }
    return best;
  });
  return far >= 2 ? near : null;
}
// What a day's nearness adds to a pick's score in one part of that day (suits: whether its kind suits that part)
function closeness(p, near, suits) {
  if (near == null) return 0;
  const eats = p.kind === 'food' || p.kind === 'drink';
  if (near <= CLOSE_KM) return !eats && suits ? -NEAR_BONUS : 0;
  return Math.min(near, FAR_KM) * 0.75;
}
// How full a day is: the things to do in it, a whole day out as two. Places to eat and drink don't count
export const CALM = 2;
export const isThing = (p) => p.kind !== 'food' && p.kind !== 'drink';
export const thingsOn = (d) => SLOTS.reduce((a, s) => a + d.slots[s].filter(isThing).reduce((m, q) => m + (q.wholeDay ? 2 : 1), 0), 0);
// A day trip is one outing that takes a whole day (the pick says so, or its name does)
export const isDayTrip = (p) => p.day_trip === true || /\bday[- ]?trips?\b|\bexcursion\b/i.test(p.name || '');
const GENERIC = new Set(['ticket', 'tickets', 'entry', 'guide', 'guided', 'tours', 'visit', 'museum', 'palace', 'castle', 'tower', 'island', 'islands', 'market', 'church', 'with', 'from', 'trip']);
const words = (t) => plainLetters(String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()).split(/[^a-z0-9]+/).filter((w) => w.length >= 4 && !GENERIC.has(w));
// A booked ticket that is the same outing as a kept pick: they share the place it is at or a distinctive word
const sameOuting = (p, a, home = '') => { const skip = new Set(words(`${home} ${a.place || ''}`)), w = new Set(words(`${a.name}`).filter((x) => !skip.has(x))); return words(`${p.area || ''} ${p.name}`).filter((x) => !skip.has(x)).some((x) => w.has(x)); };

// stop: { arrive, depart, nights }; picks as saved; next: where the trip goes after, for the leaving day.
// fixed: tours and tickets saved for a day (save_activity), placed first at their time and never moved by Got a Plan.
// arriveAt / leaveAt: when the way in lands and the way out leaves ("20:15"), with arriveBy / leaveBy 'flight' or
// 'ground': the arrival day and the leaving day have as much of them as is left (a 20:15 landing has no afternoon).
// wholeFirst / wholeLast: a trip without dates has no way in or out yet, so its first and last day are whole days.
// relaxed: the traveller takes it slow. What they kept is all in, as ever; suggestions are added after it and stop at two
// things a day (one on the day of arriving or leaving, a day trip counts as two), and the ones over that are left out.
// Places to eat don't count.
// A pick closed on some weekdays goes on a day it is open; where the stay has none, or the traveller put it on a closed
// day, it is marked shut. weekdays: false for a trip without dates, whose days have no weekday yet. shutOut: an array that
// collects the suggestions a relaxed pace leaves out because the days with room are the ones they are closed on.
export function planDays(stop, picks = [], { next = null, fixed = [], arriveAt = null, leaveAt = null, arriveBy = 'flight', leaveBy = 'flight', wholeFirst = false, wholeLast = false, relaxed = false, weekdays = true, shutOut = null } = {}) {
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
    const tag = whole && !at ? null : i === 0 ? (at ? `Arrive · ${arriveBy === 'flight' ? 'lands' : 'arrives'} ${at}` : 'Arrive')
      : i === n ? `${next ? `Leave for ${next}` : 'Leave'}${at ? ` · ${leaveBy === 'flight' ? 'flight' : 'departs'} ${at}` : ''}` : null;
    return { date, i, open, tag, slots: { morning: [], afternoon: [], evening: [] } };
  });
  const kept = picks.filter((p) => p.status === 'keep' && p.kind !== 'stay');
  const load = (d) => SLOTS.reduce((a, s) => a + d.slots[s].length, 0);
  const covered = new Set();
  for (const a of fixed) {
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
  const place = (list) => {
    const rest = [];
    for (const p of list) {
      const d = p.date && days.find((x) => x.date === p.date);
      if (!d) { rest.push(p); continue; }
      if (!fits(d, p)) continue;
      const slot = SLOTS.includes(p.slot) ? p.slot : (SUITS[p.kind] || SUITS.other).find((s) => d.open.includes(s)) || d.open[0] || (d.i === 0 ? 'evening' : 'morning');
      const whole = isDayTrip(p) && slot === 'morning' && d.open.includes('afternoon') && !d.slots.afternoon.length;
      if (whole) d.open = d.open.filter((s) => s !== 'afternoon');
      d.slots[slot].push({ ...p, pinned: true, slot, ...(whole ? { wholeDay: true } : {}), ...mark(d, p) });
    }
    // A day trip takes the morning and the afternoon of one free day, never the day of arrival or leaving when another is free
    const placedTrips = new Set();
    // The ones closed on a day of the stay choose first, while their open days still have room; ideas at a relaxed pace
    // keep their order, as going first would push another one out of the days
    if (!(relaxed && rest.every((p) => p.suggested))) rest.sort((a, b) => clash(b) - clash(a));
    for (const p of rest.filter(isDayTrip)) {
      const free = days.filter((d) => d.open.includes('morning') && d.open.includes('afternoon') && !d.slots.morning.length && !d.slots.afternoon.length && fits(d, p));
      const opened = free.filter((x) => !shut(x, p)), from = opened.length || (relaxed && p.suggested) ? opened : free;
      const d = from.find((x) => x.i > 0 && x.i < n) || from[0];
      if (!d) continue;
      d.slots.morning.push({ ...p, pinned: false, slot: 'morning', wholeDay: true, ...mark(d, p) });
      d.open = d.open.filter((s) => s !== 'afternoon');
      placedTrips.add(p);
    }
    for (const p of rest) {
      if (placedTrips.has(p)) continue;
      const said = timeSaid(`${p.why || ''} ${p.name || ''}`);
      const kindSuits = SUITS[p.kind] || SUITS.other;
      const suits = said ? [said, ...kindSuits.filter((s) => s !== said)] : kindSuits;
      let best = null;
      const near = nearness(p, days);
      // For one closed on a day of the stay: the days it is open and has a part it suits (a museum closed on the one full
      // day is not for the evening of landing). With none, a suggestion at a relaxed pace waits on the cards; anything
      // else takes a day all the same, marked shut
      const suited = (d) => d.open.some((s) => suits.includes(s));
      const openDays = clash(p) ? days.filter((d) => !shut(d, p) && suited(d)) : days;
      for (const d of openDays.length || (relaxed && p.suggested) ? openDays : days) for (const s of SLOTS) {
        if (!d.open.includes(s) || !fits(d, p)) continue;
        const rank = suits.indexOf(s);
        const same = SLOTS.reduce((a, z) => a + d.slots[z].filter((q) => q.kind === p.kind).length, 0);   // two dinners a day is one too many
        const score = (rank < 0 ? 6 : rank * (said ? 4 : 2)) + load(d) * 3 + same * 5 + (d.i === n ? 2 : 0) + closeness(p, near?.[d.i] ?? null, rank >= 0) + (d.slots[s].length >= ROOM[s] ? 100 : 0) + d.i * 0.01;
        if (!best || score < best.score) best = { d, s, score };
      }
      if (!best && relaxed && p.suggested) { if (days.some((d) => shut(d, p) && suited(d) && fits(d, p))) shutOut?.push(p); continue; }
      if (!best) { const d = days.find((x) => x.open.length) || days[0]; best = { d, s: d.open[0] || 'morning' }; }   // a day with nothing open still keeps the pick
      best.d.slots[best.s].push({ ...p, pinned: false, slot: best.s, ...mark(best.d, p) });
    }
  };
  for (const group of relaxed ? [todo.filter((p) => !p.suggested), todo.filter((p) => p.suggested)] : [todo]) place(group);
  return days;
}

// The days of one stop of a trip as the planner shows them, and as Claude reads them back (save_local_picks), from the
// trip's view (stops, legs, outings, picks). What is not decided yet sits in the days as a suggestion, so a stop has a
// plan from the first answer; keeping or skipping settles it. Places to eat join once the things to do are decided (or
// kept), so the food still fits the days. toursOpen: tours found for the stop that are not kept or skipped yet.
export function stopPlan(V, x, { toursOpen = false } = {}) {
  const picks = V.picks?.[x.place] || [];
  const kept = picks.filter((p) => p.status === 'keep');
  const nextStop = V.stops[x.index + 1]?.place || null;
  // Tours and tickets saved for this stop (save_activity): with their day they sit in the plan, the rest are listed
  const outings = (V.outings || []).filter((a) => a.place === x.place && !a.moved && (!a.date || (x.arrive <= a.date && a.date <= x.depart))).map((a) => ({ ...a, clash: flightClash(a, V) }));
  const fixed = outings.filter((a) => a.date);
  // When the way in lands and the way out leaves, from the flight or ride chosen for those legs: a 20:15 landing has no
  // afternoon, and a flight home at 18:55 leaves the leaving day its morning and the early afternoon
  const legs = V.legs || [];
  const inLeg = legs.find((l) => l.after === x.index - 1), outLeg = legs.find((l) => l.after === x.index);
  const lands = legTimes(inLeg)?.arr || null, leaves = legTimes(outLeg)?.dep || null;
  const und = !!V.trip?.undated;
  const eatReady = !!picks.length && (kept.some(isThing) || (!toursOpen && !picks.some((p) => !p.status && isThing(p))));
  const undecided = picks.filter((p) => !p.status && p.kind !== 'stay' && (isThing(p) || eatReady));
  const shutOut = [];
  const days = kept.length || fixed.length || undecided.length ? planDays(x, picks.map((p) => (undecided.includes(p) ? { ...p, status: 'keep', suggested: true } : p)), { next: nextStop, fixed, arriveAt: lands, leaveAt: leaves, wholeFirst: und && x.index === 0, wholeLast: und && x.index === V.stops.length - 1, weekdays: !und, shutOut, relaxed: V.trip?.pace === 'relaxed',
    arriveBy: inLeg?.mode === 'flight' ? 'flight' : 'ground', leaveBy: outLeg?.mode === 'flight' ? 'flight' : 'ground' }) : null;
  // At a relaxed pace some suggestions stay out of the days (left; closedOut the ones of them closed on the days with
  // room); the cards still offer them. A stop without days leaves none out
  const inDays = new Set((days || []).flatMap((d) => SLOTS.flatMap((s) => d.slots[s].filter((p) => p.suggested).map((p) => p.name))));
  const left = days ? undecided.filter((p) => !inDays.has(p.name)) : [], open = undecided.filter((p) => !left.includes(p));
  const closedOut = left.filter((p) => shutOut.some((q) => q.name === p.name));
  return { picks, kept, outings, fixed, open, left, closedOut, eatReady, days };
}
