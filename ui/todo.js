// What is still to settle on a trip, the most urgent first: one list for every next step (the card, the toast, the
// line beside the ring, the box on a stop), the ring and the header's counts, the bookings screen and the assistant's
// "Still open" line, so all of them say the same. Pure, shared with the server (src/app.mjs).
// A thing is settled once it is chosen: a flight, a ride (or a drive), a place to stay, something to see on a stay of two
// nights or more. What is settled and not booked yet is the tail of the list, tickets for what is planned among it.
// The order: the way there and back and every flight (they fix the dates, and prices move), then stop by stop what to
// see and where to stay, the rides between the stops, and last what is only to book. A trip that is about to start or
// under way goes by date instead: what comes next is what matters then, and what is only to book still comes after it.
// A ride that arrives too late for the flight home (clash, from the server) comes before everything, booked or not.
// A drive in one's own car, a walk, and anything that is over never show.
import { SLOTS, stopPlan, ticketsOf } from './days.js';
import { refOf } from './note.js';

const NOTHING_TO_BOOK = ['drive', 'walk'];
export const noBooking = (l) => (l.chosen ? NOTHING_TO_BOOK.includes(l.chosen.ride) : !!l.selfDrive);
// A place to stay of their own (friends, their flat), saved with this word where a hotel names its site: settled as it is,
// nothing to book and no price missing. A hotel booked by name alone isn't one, its price is still to come; and with a
// price or a confirmation number of its own it is a booking like any other
export const OWN_PLACE = 'Own place';
export const isOwn = (source) => String(source || '').trim().toLowerCase() === OWN_PLACE.toLowerCase();
export const ownStay = (c) => !!c?.booked && c.price == null && isOwn(c.source) && !refOf(c.note);
export const isSight = (p) => !['food', 'drink', 'stay'].includes(p.kind);
// Whether the way there is on the trip: flights, trains or drives from and to a home airport's city, or a first leg from
// home (a first stop with no nights). A last stop with no nights says nothing about it: the trip may just end there
export const wayThere = (v) => (v.legs || []).some((l) => l.kind === 'out' || l.kind === 'home' || (l.way === 'there' && (l.after === -1 || l.after === v.stops.length - 1 || v.stops[0]?.nights === 0)));
const SOON = 3;                                // days before the start from which the list goes by date

// v: the trip as the planner sees it. now: today (YYYY-MM-DD); a trip without dates is always ahead.
// Each: { what: 'from' | 'leg' | 'see' | 'hotel' | 'ticket' | 'dates', date, picked, settled, and leg | stay, stop | activity }
// picked: chosen, only the booking is open; settled: the same, and a ticket for something planned: it is only to book.
// date is for the order; a ticket's day to show is on: the one saved, or the one the stop's day plan has it on, or null
export const tripOver = (v, now) => !v.trip.undated && v.trip.end < now;
export function todoList(v, now) {
  if (v.trip.undated) now = '0000-01-01';
  if (tripOver(v, now)) return [];
  const out = [], start = v.trip.start, days = Math.round((Date.parse(start) - Date.parse(now)) / 864e5);
  const add = (rank, it) => { const settled = !!it.picked || it.what === 'ticket'; out.push({ ...it, settled, rank: settled ? 9 : rank }); };
  // Without a flight out, the ride from a first stop with no nights (home) is the way there, and so back at the end
  const stops = v.stops || [], last = stops.length - 1, flies = (v.legs || []).some((l) => l.kind === 'out');
  const over = (st) => !!st?.checkout && st.checkout <= now;     // the day a stay is left, its place is settled one way or another
  // The flight home of a return fare is bought with the way out: one entry for both
  const pair = (v.legs || []).some((l) => l.chosen?.part === 'out' && !l.booked && l.date >= now);
  const ends = (l) => !flies && ((l.after === 0 && stops[0]?.nights === 0) || (l.after === last - 1 && stops[last]?.nights === 0));
  // They fly or take the train there, but from where is not known yet: no flight or train can be on the list, so where they
  // start from comes first (not where neither end of the route has an airport: knowing it would add nothing)
  if (['fly', 'train'].includes(v.trip.there) && !v.trip.home && start >= now && (stops[0]?.iata || stops[last]?.iata) && !wayThere(v)) add(1, { what: 'from', date: start, picked: false });
  for (const leg of v.legs || []) {
    if (leg.clash && leg.date >= now) { add(0, { what: 'leg', leg, date: leg.date, picked: false }); continue; }
    if (leg.booked || leg.date < now || (leg.mode !== 'flight' && noBooking(leg)) || (pair && leg.chosen?.part === 'return')) continue;
    add(leg.mode === 'flight' || leg.way === 'there' || ends(leg) ? 1 : 5, { what: 'leg', leg, date: leg.date, picked: !!leg.chosen });
  }
  const asked = new Set();
  for (const stay of v.stays || []) {
    if (over(stay)) continue;
    const date = stay.checkin || start, stop = stay.stop;
    // A night on the way needs a bed, not a list of sights. A tour or ticket saved there is something to see too. What to
    // see comes before the hotel, but not where the hotel is only to move with the dates
    const picks = (v.picks?.[stay.place] || []).filter(isSight);
    const bare = stay.nights > 1 && !asked.has(stay.place) && picks.every((p) => !p.status) && !(v.outings || []).some((a) => a.place === stay.place);
    const see = () => { asked.add(stay.place); add(2, { what: 'see', stay, stop, date, picked: false, found: picks.length }); };
    if (bare && !stay.stale) see();
    if (stay.chosen?.booked) continue;
    // Picked and already slept in: whether it was marked booked no longer matters
    if (stay.chosen) { if (date >= now) add(2, { what: 'hotel', stay, stop, date, picked: true }); continue; }
    add(2, { what: 'hotel', stay, stop, date, picked: false });
    if (bare && stay.stale) see();
  }
  for (const a of v.outings || []) {
    // At a place visited twice, a tour without a day belongs to the visit still ahead
    const at = (v.stays || []).filter((x) => x.place === a.place), st = (a.date && at.find((x) => a.date >= x.checkin && a.date <= x.checkout)) || at.find((x) => !over(x)) || at[0], date = a.date || st?.checkin || start;
    if (!a.booked && !a.moved && (a.link || a.price > 0) && (a.date ? a.date >= now : !over(st))) add(9, { what: 'ticket', activity: a, stop: st?.stop, date, on: a.date || null, picked: false });
  }
  // A sight with a ticket saved for it is on the list as that ticket, whatever it is called ("Skip the line: Louvre tickets")
  const have = new Set((v.stays || []).flatMap((st) => [...ticketsOf(v.picks?.[st.place] || [], (v.outings || []).filter((a) => a.place === st.place)).keys()].map((name) => `${st.place}|${name.toLowerCase()}`)));
  const plans = new Map(), planAt = (st) => { if (!plans.has(st)) plans.set(st, planOf(v, stops[st.stop])); return plans.get(st); };
  for (const st of v.stays || []) {
    if (over(st)) continue;
    for (const p of v.picks?.[st.place] || []) {
      const own = p.date && p.date >= st.checkin && p.date <= st.checkout ? p.date : null;
      if (p.status !== 'keep' || !p.book_url || !isSight(p) || (own && own < now) || have.has(`${st.place}|${p.name.toLowerCase()}`)) continue;
      have.add(`${st.place}|${p.name.toLowerCase()}`);
      // The day its stop's page plans it on, at the first visit still ahead; a day already past is no day to book for
      const days = own ? [[own, st]] : (v.stays || []).filter((x) => x.place === st.place && !over(x)).map((x) => [dayIn(planAt(x), p.name), x]);
      const [on = null, at = st] = days.find(([d]) => d && d >= now) || [];
      add(9, { what: 'ticket', activity: { name: p.name, place: st.place, link: p.book_url }, stop: at.stop, date: on || at.checkin || start, on, kept: true, picked: false });
    }
  }
  // Without dates nothing can be booked or priced: something to see first, then the dates, then the other stops' sights
  if (v.trip.undated) {
    const see = out.filter((it) => it.what === 'see').map(({ rank, ...it }) => it), dates = { what: 'dates', date: start, picked: false, settled: false };
    const some = (v.stays || []).some((st) => (v.picks?.[st.place] || []).some((p) => isSight(p) && p.status === 'keep'));
    return some ? [dates, ...see] : [...see.slice(0, 1), dates, ...see.slice(1)];
  }
  const byDate = days <= SOON;
  return out.map((it, i) => ({ ...it, i })).sort((a, b) => (b.rank === 0) - (a.rank === 0) || (byDate ? a.settled - b.settled || a.date.localeCompare(b.date) || a.rank - b.rank : a.rank - b.rank || a.date.localeCompare(b.date)) || a.i - b.i)
    .map(({ i, rank, ...it }) => it);
}

// The days of a stop as its own page shows them (ui/days.js), and the day something is on there, or null
const planOf = (v, x) => (x?.arrive && x.nights ? stopPlan(v, x).days : null);
const dayIn = (days, name) => days?.find((d) => SLOTS.some((s) => d.slots[s].some((p) => p.name === name)))?.date || null;
export const plannedDay = (v, x, name, plans = new Map()) => { if (!plans.has(x)) plans.set(x, planOf(v, x)); return dayIn(plans.get(x), name); };   // plans: the stays laid out already, for more than one name

// How much is settled, counted from the list, so a number in the header is the rows the traveller finds under it:
// { open: still to settle, book: only to book, share: 0 to 1, and { done, all } for flights, rides, stays and see }
export function tripProgress(v, now) {
  const list = todoList(v, now), todo = list.filter((it) => !it.settled), legs = v.legs || [], stays = v.stays || [];
  const of = (all, open) => ({ all, done: all - open }), legOpen = (f) => todo.filter((it) => it.what === 'leg' && f(it.leg)).length;
  const flight = (l) => l.mode === 'flight', ride = (l) => !flight(l) && !noBooking(l), one = (what) => todo.filter((it) => it.what === what).length;
  const see = of(new Set(stays.filter((x) => x.nights > 1).map((x) => x.place)).size, one('see'));
  // Without dates no flight, ride or place to stay can be settled yet: the dates and what to see are all there is
  const none = of(0, 0), und = v.trip.undated;
  const flights = und ? none : of(legs.filter(flight).length, legOpen(flight)), rides = und ? none : of(legs.filter(ride).length, legOpen(ride)), beds = und ? none : of(stays.length, one('hotel'));
  const drives = und ? 0 : legs.length - flights.all - rides.all, all = flights.all + rides.all + drives + beds.all + see.all + one('from') + one('dates');
  return { open: todo.length, book: list.length - todo.length, all, share: all ? (all - todo.length) / all : 1, flights, rides, stays: beds, see };
}
