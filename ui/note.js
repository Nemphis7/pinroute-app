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
// In the note of a booking kept for new dates, after the days it was made for: on the shared page it stays out
export const ASK_DATES = 'ask them for the new dates';
export const refOf = (note) => read(note).ref;
export const noteRest = (note) => read(note).rest || null;
// The note with this confirmation number, or with none ('' takes it out), and what else it says kept. most: how long a
// note may be. Several numbers are joined without a comma, so they are read back as one
export const withRef = (note, ref, most) => {
  const n = String(ref || '').split(/\s*[,;·]\s*/).filter(Boolean).join(' + ');
  return [n && `Confirmation ${n}`, noteRest(note)].filter(Boolean).join(', ').slice(0, most);
};

// The trip's list of what is marked booked (trip.bookings, src/stillbooked.mjs). What of it belongs to stop i of the route:
// a hotel or tour there ("Casa Amora, Lisbon"), a ride or flight to or from it ("Train Lisbon → Porto"). A place visited
// twice has its bookings told apart by their days, and a tour without a day stays with the other visit
export function bookedAt(bookings, stops, i) {
  const { place, arrive, depart } = stops[i], twice = stops.filter((x) => x.place === place).length > 1;
  const longer = stops.map((x) => x.place).filter((p) => p.endsWith(` ${place}`));      // "Train New York → Boston" is not from York
  return (bookings || []).filter((b) => {
    const [from, to] = b.name.split(' → '), leaves = to != null && from.endsWith(` ${place}`) && !longer.some((p) => from.endsWith(` ${p}`));
    if (to != null ? !leaves && to !== place : !b.name.endsWith(`, ${place}`)) return false;
    if (!twice) return true;
    if (!b.date) return to != null;
    return to == null ? b.date >= arrive && b.date <= depart : b.date === (leaves ? depart : arrive);
  });
}
// What was on that list before a change of the route and is not after it: taking a stop out cancels nothing, so the
// traveller reads what is left to call off, and the assistant hears it. The same hotel booked for two visits counts twice;
// the one still there on its own days is the one that stayed
export function offList(was, now) {
  const left = [...(now || [])], same = (a, b) => a.name === b.name && a.note === b.note;
  const gone = (fits) => (b) => { const k = left.findIndex((n) => same(n, b) && fits(n, b)); if (k >= 0) left.splice(k, 1); return k < 0; };
  return (was || []).filter(gone((n, b) => n.date === b.date)).filter(gone(() => true));
}
export const offLine = (gone) => (gone.length ? ` Marked booked and no longer on the route: ${gone.map((b) => `${b.name}${b.date ? `, ${b.date}${b.until ? ` to ${b.until}` : ''}` : ''}${b.note ? ` [${b.note}]` : ''}`).join('; ')}. Got a Plan cancels nothing, so remind the traveller to change or cancel ${gone.length === 1 ? 'it' : 'them'}.` : '');
