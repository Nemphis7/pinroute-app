// What is still to settle on a trip, the most urgent first: one list for the card's next step, the bookings screen and
// the assistant's "Still open" line, so all three say the same. Pure, shared with the server (src/app.mjs).
// The order: the way there and back and every flight (they fix the dates, and prices move), then stop by stop what to
// see and where to stay, tickets for what is planned, the rides between the stops, and last what is picked but not marked
// booked. A trip that is about to start or under way goes by date instead: what comes next is what matters then.
// A drive in one's own car, a walk, and anything that is over never show.
const NOTHING_TO_BOOK = ['drive', 'walk'];
export const noBooking = (l) => (l.chosen ? NOTHING_TO_BOOK.includes(l.chosen.ride) : !!l.selfDrive);
export const isSight = (p) => !['food', 'drink', 'stay'].includes(p.kind);
const SOON = 3;                                // days before the start from which the list goes by date

// v: the trip as the planner sees it. now: today (YYYY-MM-DD); a trip without dates is always ahead.
// Each: { what: 'leg' | 'see' | 'hotel' | 'ticket' | 'dates', date, picked, and leg | stay, stop | activity }; picked: chosen, only the booking is open
export function todoList(v, now) {
  if (v.trip.undated) now = '0000-01-01';
  const out = [], start = v.trip.start, days = Math.round((Date.parse(start) - Date.parse(now)) / 864e5);
  const add = (rank, it) => out.push({ ...it, rank: it.picked ? 9 : rank });
  // Without a flight out, the ride from a first stop with no nights (home) is the way there, and so back at the end
  const stops = v.stops || [], last = stops.length - 1, flies = (v.legs || []).some((l) => l.kind === 'out');
  const ends = (l) => !flies && ((l.after === 0 && stops[0]?.nights === 0) || (l.after === last - 1 && stops[last]?.nights === 0));
  for (const leg of v.legs || []) {
    if (leg.booked || leg.date < now || (leg.mode !== 'flight' && noBooking(leg))) continue;
    add(leg.mode === 'flight' || leg.way === 'there' || ends(leg) ? 1 : 5, { what: 'leg', leg, date: leg.date, picked: !!leg.chosen });
  }
  const asked = new Set();
  for (const stay of v.stays || []) {
    if ((stay.checkout || stay.checkin || now) < now || stay.chosen?.booked) continue;
    const date = stay.checkin || start, stop = stay.stop;
    if (stay.chosen) { add(2, { what: 'hotel', stay, stop, date, picked: true }); continue; }
    // A night on the way needs a bed, not a list of sights
    const picks = (v.picks?.[stay.place] || []).filter(isSight);
    if (stay.nights > 1 && !asked.has(stay.place) && picks.every((p) => !p.status)) { asked.add(stay.place); add(2, { what: 'see', stay, stop, date, picked: false, found: picks.length }); }
    add(2, { what: 'hotel', stay, stop, date, picked: false });
  }
  const have = new Set((v.outings || []).map((a) => `${a.place}|${a.name.toLowerCase()}`));
  for (const a of v.outings || []) {
    const st = (v.stays || []).find((x) => x.place === a.place), date = a.date || st?.checkin || start;
    if (!a.booked && !a.moved && (a.link || a.price > 0) && (a.date || st?.checkout || now) >= now) add(4, { what: 'ticket', activity: a, stop: st?.stop, date, picked: false });
  }
  for (const st of v.stays || []) {
    if ((st.checkout || now) < now) continue;
    for (const p of v.picks?.[st.place] || []) {
      if (p.status !== 'keep' || !p.book_url || have.has(`${st.place}|${p.name.toLowerCase()}`)) continue;
      have.add(`${st.place}|${p.name.toLowerCase()}`);
      add(4, { what: 'ticket', activity: { name: p.name, place: st.place }, stop: st.stop, date: p.date && p.date >= st.checkin && p.date <= st.checkout ? p.date : st.checkin || start, picked: false });
    }
  }
  // Without dates nothing can be booked or priced: what to see, and then the dates
  if (v.trip.undated) return [...out.filter((it) => it.what === 'see').map(({ rank, ...it }) => it), { what: 'dates', date: start, picked: false }];
  const byDate = days <= SOON;
  return out.map((it, i) => ({ ...it, i })).sort((a, b) => (byDate ? a.date.localeCompare(b.date) || a.rank - b.rank : a.rank - b.rank || a.date.localeCompare(b.date)) || a.i - b.i)
    .map(({ i, rank, ...it }) => it);
}
