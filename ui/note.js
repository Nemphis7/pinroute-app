// The note of something booked holds its confirmation number and whatever else was worth keeping: "Confirmation X, free
// cancellation until 6 Mar", "Booking reference X". Pure: no screen.
const REF = /^(?:(?:booking|reservation) (?:reference|number|code)|confirmation(?: (?:number|code))?|PNR)(?:\s*[:#]\s*|\s+)([^,;·]+)(?:[,;·]\s*(.*))?$/i;
// Two rooms can have two numbers, and a note may list them with a comma: what follows the first belongs to it when it is
// written the same way (as long, in capitals or not, with the same signs), has a digit in it and is no date
const NEXT = /^([^,;·\s]+)\s*(?:[,;·]\s*(.*))?$/, DATE = /^20\d\d-?(0\d|1[0-2])-?[0-3]\d$/;
const written = (s) => [s.length, /[a-z]/.test(s), /[A-Z]/.test(s), s.replace(/[a-z\d]/gi, '')].join();
const another = (x, first) => /\d/.test(x) && !DATE.test(x) && written(x) === written(first.split(/\s*\+\s*/).at(-1));
const read = (note) => {
  const t = String(note || '').trim(), m = REF.exec(t);
  if (!m) return { ref: null, rest: t };
  const refs = [m[1].trim()];
  let rest = (m[2] || '').trim();
  for (let n; (n = NEXT.exec(rest)) && another(n[1], refs.at(-1)); rest = (n[2] || '').trim()) refs.push(n[1]);
  return { ref: refs.join(' + '), rest };
};
export const refOf = (note) => read(note).ref;
export const noteRest = (note) => read(note).rest || null;
// The note with this confirmation number, and what else it says kept. most: how long a note may be. Several numbers are
// joined without a comma, so they are read back as one
export const withRef = (note, ref, most) => [`Confirmation ${String(ref).split(/\s*[,;·]\s*/).filter(Boolean).join(' + ')}`, noteRest(note)].filter(Boolean).join(', ').slice(0, most);

// The trip's list of what is marked booked (trip.bookings, src/stillbooked.mjs). What of it belongs to a place: a hotel or
// tour there ("Casa Amora, Lisbon"), a ride or flight to or from it ("Train Lisbon → Porto")
export const bookedAt = (bookings, place) => (bookings || []).filter((b) => {
  const [from, to] = b.name.split(' → ');
  return to != null ? to === place || from.endsWith(` ${place}`) : b.name.endsWith(`, ${place}`);
});
// What was on that list before a change of the route and is not after it: taking a stop out cancels nothing, so the
// traveller reads what is left to call off, and the assistant hears it
export const offList = (was, now) => (was || []).filter((b) => !(now || []).some((n) => n.name === b.name && n.note === b.note));
export const offLine = (gone) => (gone.length ? ` Marked booked and no longer on the route: ${gone.map((b) => `${b.name}${b.date ? `, ${b.date}${b.until ? ` to ${b.until}` : ''}` : ''}${b.note ? ` [${b.note}]` : ''}`).join('; ')}. Got a Plan cancels nothing, so remind the traveller to change or cancel ${gone.length === 1 ? 'it' : 'them'}.` : '');
