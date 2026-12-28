// The note of something booked holds its confirmation number and whatever else was worth keeping: "Confirmation X, free
// cancellation until 6 Mar", "Booking reference X". Pure: no screen.
const REF = /^(?:Booking reference|Confirmation)\s+([^,;·]+)(?:[,;·]\s*(.*))?$/i;
// Two rooms can have two numbers, and a note may list them with a comma: what follows the first and looks like one too (no
// space, a digit in it, not a date) belongs to it
const MORE = /^(?!\d{4}-\d\d-\d\d(?:[,;·]|$))((?=[^,;·\s]*\d)[A-Z0-9][A-Z0-9-]{4,})\s*(?:[,;·]\s*(.*))?$/i;
const read = (note) => {
  const t = String(note || '').trim(), m = REF.exec(t);
  if (!m) return { ref: null, rest: t };
  const refs = [m[1].trim()];
  let rest = (m[2] || '').trim();
  for (let n; (n = MORE.exec(rest)); rest = (n[2] || '').trim()) refs.push(n[1]);
  return { ref: refs.join(' + '), rest };
};
export const refOf = (note) => read(note).ref;
export const noteRest = (note) => read(note).rest || null;
// The note with this confirmation number, and what else it says kept. most: how long a note may be. Several numbers are
// joined without a comma, so they are read back as one
export const withRef = (note, ref, most) => [`Confirmation ${String(ref).split(/\s*[,;·]\s*/).filter(Boolean).join(' + ')}`, noteRest(note)].filter(Boolean).join(', ').slice(0, most);
