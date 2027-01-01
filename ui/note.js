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
// The note with this confirmation number, or with none ('' takes it out), and what else it says kept. most: how long a
// note may be. Several numbers are joined without a comma, so they are read back as one
export const withRef = (note, ref, most) => {
  const n = String(ref || '').split(/\s*[,;·]\s*/).filter(Boolean).join(' + ');
  return [n && `Confirmation ${n}`, noteRest(note)].filter(Boolean).join(', ').slice(0, most);
};
