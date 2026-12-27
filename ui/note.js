// The note of something booked holds its confirmation number and whatever else was worth keeping: "Confirmation X, free
// cancellation until 6 Mar", "Booking reference X". Pure: no screen.
const REF = /^(?:Booking reference|Confirmation)\s+([^,;·]+)(?:[,;·]\s*(.*))?$/i;
const read = (note) => { const t = String(note || '').trim(), m = REF.exec(t); return m ? { ref: m[1].trim(), rest: (m[2] || '').trim() } : { ref: null, rest: t }; };
export const refOf = (note) => read(note).ref;
export const noteRest = (note) => read(note).rest || null;
// The note with this confirmation number, and what else it says kept. most: how long a note may be. Two rooms can have two
// numbers: they are read back up to the first comma, so they are joined without one
export const withRef = (note, ref, most) => [`Confirmation ${String(ref).split(/\s*[,;·]\s*/).filter(Boolean).join(' + ')}`, noteRest(note)].filter(Boolean).join(', ').slice(0, most);
