// What is still to settle on a trip, the most urgent first: one list for the card's next step, the bookings screen and
// the assistant's "Still open" line, so all three say the same. Pure, shared with the server (src/app.mjs).
// The order: the way there and back and every flight (they fix the dates, and prices move), then stop by stop what to
// see and where to stay, tickets for what is planned, the rides between the stops, and last what is picked but not marked
// booked. A trip that is about to start or under way goes by date instead: what comes next is what matters then, and what
// is picked but not marked booked still comes after it.
// A ride that arrives too late for the flight home (clash, from the server) comes before everything, booked or not.
// A drive in one's own car, a walk, and anything that is over never show.
const NOTHING_TO_BOOK = ['drive', 'walk'];
export const noBooking = (l) => (l.chosen ? NOTHING_TO_BOOK.includes(l.chosen.ride) : !!l.selfDrive);
export const isSight = (p) => !['food', 'drink', 'stay'].includes(p.kind);
// Whether the way there is on the trip: flights, trains or drives from and to a home airport's city, or a first leg from
// home (a first stop with no nights). A last stop with no nights says nothing about it: the trip may just end there
export const wayThere = (v) => (v.legs || []).some((l) => l.kind === 'out' || l.kind === 'home' || (l.way === 'there' && (l.after === -1 || l.after === v.stops.length - 1 || v.stops[0]?.nights === 0)));
const SOON = 3;                                // days before the start from which the list goes by date

// v: the trip as the planner sees it. now: today (YYYY-MM-DD); a trip without dates is always ahead.
// Each: { what: 'from' | 'leg' | 'see' | 'hotel' | 'ticket' | 'dates', date, picked, and leg | stay, stop | activity }; picked: chosen, only the booking is open
export function todoList(v, now) {
  if (v.trip.undated) now = '0000-01-01';
  const out = [], start = v.trip.start, days = Math.round((Date.parse(start) - Date.parse(now)) / 864e5);
  const add = (rank, it) => out.push({ ...it, rank: it.picked ? 9 : rank });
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
    if (over(stay) || stay.chosen?.booked) continue;
    const date = stay.checkin || start, stop = stay.stop;
    // Picked and already slept in: whether it was marked booked no longer matters
    if (stay.chosen) { if (date >= now) add(2, { what: 'hotel', stay, stop, date, picked: true }); continue; }
    // A night on the way needs a bed, not a list of sights; a hotel lost to moved dates only needs another one
    const picks = (v.picks?.[stay.place] || []).filter(isSight);
    if (stay.nights > 1 && !stay.stale && !asked.has(stay.place) && picks.every((p) => !p.status)) { asked.add(stay.place); add(2, { what: 'see', stay, stop, date, picked: false, found: picks.length }); }
    add(2, { what: 'hotel', stay, stop, date, picked: false });
  }
  const have = new Set((v.outings || []).map((a) => `${a.place}|${a.name.toLowerCase()}`));
  for (const a of v.outings || []) {
    // At a place visited twice, a tour without a day belongs to the visit still ahead
    const at = (v.stays || []).filter((x) => x.place === a.place), st = (a.date && at.find((x) => a.date >= x.checkin && a.date <= x.checkout)) || at.find((x) => !over(x)) || at[0], date = a.date || st?.checkin || start;
    if (!a.booked && !a.moved && (a.link || a.price > 0) && (a.date ? a.date >= now : !over(st))) add(4, { what: 'ticket', activity: a, stop: st?.stop, date, picked: false });
  }
  for (const st of v.stays || []) {
    if (over(st)) continue;
    for (const p of v.picks?.[st.place] || []) {
      const on = p.date && p.date >= st.checkin && p.date <= st.checkout ? p.date : null;
      if (p.status !== 'keep' || !p.book_url || !isSight(p) || (on && on < now) || have.has(`${st.place}|${p.name.toLowerCase()}`)) continue;
      have.add(`${st.place}|${p.name.toLowerCase()}`);
      add(4, { what: 'ticket', activity: { name: p.name, place: st.place }, stop: st.stop, date: on || st.checkin || start, kept: true, picked: false });
    }
  }
  // Without dates nothing can be booked or priced: something to see first, then the dates, then the other stops' sights
  if (v.trip.undated) {
    const see = out.filter((it) => it.what === 'see').map(({ rank, ...it }) => it), dates = { what: 'dates', date: start, picked: false };
    const some = (v.stays || []).some((st) => (v.picks?.[st.place] || []).some((p) => isSight(p) && p.status === 'keep'));
    return some ? [dates, ...see] : [...see.slice(0, 1), dates, ...see.slice(1)];
  }
  const byDate = days <= SOON;
  return out.map((it, i) => ({ ...it, i })).sort((a, b) => (b.rank === 0) - (a.rank === 0) || (byDate ? a.picked - b.picked || a.date.localeCompare(b.date) || a.rank - b.rank : a.rank - b.rank || a.date.localeCompare(b.date)) || a.i - b.i)
    .map(({ i, rank, ...it }) => it);
}
