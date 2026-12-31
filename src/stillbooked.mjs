// What the traveller booked for a trip and still has ahead of them: flights, rides, hotels and tours marked booked, each
// with its day and what was noted with it (mostly the booking number). Deleting a trip takes all of it off Got a Plan
// and cancels none of it, so the planner lists it in the question before, and the reply to delete_trip carries it on.
import { schedule, legs, legDay, movedKeys, addDays } from './trips.mjs';
import { stays } from './hotels.mjs';
import { outings } from './budget.mjs';
import { NO_BOOKING } from './transport.mjs';
import { chosenWord } from '../ui/rides.js';   // pure: no screen
import { ownStay } from '../ui/todo.js';        // pure too

const any = (saved) => Object.values(saved || {}).some((x) => x?.booked);
const isoDay = (d) => (/^\d{4}-\d\d-\d\d$/.test(d || '') ? d : null);
// The ride or flight chosen, else the way the leg went when it was marked booked (mark.mode). The way it goes now (now: the
// mark is on the leg's own day) says nothing about one left on an old day: a train booked, then a flight picked for the new one
const WORD = { flight: 'Flight', ferry: 'Ferry', train: 'Train' };
const rideWord = (l, c, mark, now) => ((now && l.mode === 'flight') || (c && !c.ride) ? 'Flight' : c ? chosenWord(l, c) : WORD[mark.mode || l.mode] || 'Ride');

// By day: [{ name, date, until, note }], until only for a hotel, date null on a trip without dates and for a tour without
// a day. today: the earliest day anyone on Earth is still on, so a flight this evening is not over yet
export function stillBooked(trip, today = addDays(new Date().toISOString().slice(0, 10), -1)) {
  if (!any(trip.marks) && !any(trip.stays) && !any(trip.activities)) return [];
  const marks = trip.marks || {}, choices = trip.choices || {}, route = legs(trip), out = [], said = new Set();
  // What was booked for a leg's old day, also when only the mark stayed there: no ride was saved with it, or it moved on alone
  const old = movedKeys(Object.fromEntries(Object.entries(marks).filter(([, m]) => m?.booked).map(([k, m]) => [k, { names: choices[k]?.names || m.names }])), route);
  const add = (name, date, notes, until = null, last = until || date) => {
    if (!trip.undated && last < today) return;
    out.push({ name, date: trip.undated ? null : isoDay(date), ...(isoDay(until) && !trip.undated && { until }), note: notes.filter(Boolean).join('; ') || null });
  };
  for (const l of route) {
    const key = marks[l.key]?.booked ? l.key : old.get(l.key), mark = marks[key], c = choices[key];
    // A drive in one's own car has nothing to cancel; one with a note or a price paid is a rental car
    if (!mark?.booked || said.has(key) || ((mark.drive || NO_BOOKING.has(c?.ride)) && !mark.note && !mark.paid)) continue;
    said.add(key);                               // two hops that share their airports and day share one booking
    // A night flight out leaves the day before the trip's first day
    const t = trip.ticket, day = legDay(key);
    const night = l.kind === 'out' && key === l.key && t?.depart < day && (t.arrive || day) === day;
    add(`${rideWord(l, c, mark, key === l.key)} ${l.fromName} → ${l.toName}`, c?.leaves || (night ? t.depart : day), [mark.note]);
  }
  for (const s of stays(trip)) {
    const b = s.chosen?.booked ? { ...s.chosen, checkin: s.checkin, checkout: s.checkout } : s.stale;
    // Friends or their own flat: nothing was booked there
    if (b?.booked && !ownStay(b)) add(`${b.name}, ${s.place}`, b.checkin, [b.note], b.checkout);
  }
  const end = schedule(trip).at(-1)?.depart;
  for (const a of outings(trip)) if (a.booked) add(`${a.name}, ${a.place}`, a.date, [a.confirmation && `confirmation ${a.confirmation}`, a.note], null, a.date || end);
  return out.sort((a, b) => (a.date || '9999').localeCompare(b.date || '9999'));
}

// For the assistant, once the trip is deleted: the numbers are in this reply and nowhere else in Got a Plan
export function calledOffNote(list) {
  if (!list.length) return '';
  const said = (b) => `${b.name}${b.date ? (b.until ? ` (${b.date} to ${b.until})` : ` on ${b.date}`) : ''}${b.note ? ` [${b.note}]` : ''}`;
  return `Deleting it cancelled none of its bookings. Marked booked and still ahead: ${list.map(said).join('; ')}. Give the traveller this list, since Got a Plan no longer keeps it. If they are not going, each one is cancelled or changed with the airline, hotel or company it was booked with.`;
}
