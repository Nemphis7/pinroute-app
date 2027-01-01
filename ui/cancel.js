// The last day a place to stay can be cancelled free of charge, as its rate or the booking says (free_cancel_until on the stay).
// It is worked out when something is shown or asked; nothing watches it. Pure, so the server uses it too.
const DM = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' });
const at = (iso) => Date.parse(`${iso}T00:00:00Z`);
// The day saved; anything that is no date (a trip row that was damaged) counts as none
const saved = (x) => { const d = x?.free_cancel_until; return /^\d{4}-\d\d-\d\d$/.test(d || '') && !Number.isNaN(at(d)) ? d : null; };
export const SOON_DAYS = 7;

// { day, left: days to it, ended }, or null where no day is saved
export function cancelDay(x, today) {
  const day = saved(x);
  if (!day) return null;
  const left = Math.round((at(day) - at(today)) / 864e5);
  return { day, left, ended: left < 0, soon: left >= 0 && left <= SOON_DAYS };
}
// "free cancellation until 3 May", on whichever day it is read
export const cancelUntil = (x) => (saved(x) ? `free cancellation until ${DM.format(at(saved(x)))}` : null);
// "Free cancellation until 3 May"; on its last two days "Free cancellation ends tomorrow", then "ended 3 May"
export function cancelText(x, today) {
  const c = cancelDay(x, today);
  if (!c) return null;
  return `Free cancellation ${c.ended ? `ended ${DM.format(at(c.day))}` : c.left === 0 ? 'ends today' : c.left === 1 ? 'ends tomorrow' : `until ${DM.format(at(c.day))}`}`;
}
