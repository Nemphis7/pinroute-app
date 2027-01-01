// How many travellers a saved price is for. A price on a trip is the total for everyone, so what is picked or booked
// keeps the number who travelled when it was saved (`heads`). When someone joins or drops out later, the planner and the
// assistant name that number instead of calling it the price for the new one. A pick saved before the number was kept
// has none: its price is a total, with no number named. Pure, so the server uses it too.
const people = (n) => `${n} traveller${n === 1 ? '' : 's'}`;
export const headsOf = (trip) => Math.max(1, trip?.adults || 1) + (trip?.children?.length || 0);
// The same for a fare, which counts seats: a child under 2 flies on a lap, and the planner's own requests for fares leave
// them out of the fare's children (ui/sources.js). So a fare with as many seats as this trip needs is for everyone on it.
export function headsOfFare(trip, { adults, children }) {
  const seats = adults + (children || 0), laps = (trip?.children || []).filter((age) => age < 2).length;
  return !adults || seats === headsOf(trip) - laps ? headsOf(trip) : seats;
}

// The number to keep with a pick saved now, { heads }. `was`: the same pick as it stood before. At the same price it keeps
// its number when only its booked mark or its notes changed (a confirmation number or the last day to cancel typed later); saved again just as it
// was (looked up again, or booked anew for everyone) it is for the travellers of now, as at another price. `kept`: it moved
// here as it was (another date, a card picked), so it was not looked up again. A booking whose price is taken out is still for
// those it was made for.
const NOTES = ['note', 'confirmation', 'free_cancel_until'];
export function headsFor(trip, x, was, kept = false) {
  const same = !!was && (was.price ?? null) === (x.price ?? null) && (x.price == null || was.currency === x.currency);
  const marked = same && (!!was.booked !== !!x.booked || NOTES.some((k) => (was[k] || '') !== (x[k] || '')));
  const out = !!was?.booked && !!x.booked && was.price != null && x.price == null;
  const heads = out || (same && (kept || marked)) ? was.heads : headsOf(trip);
  return heads ? { heads } : {};
}

// Beside a price: "for 2", or a plain total when the number isn't known
export const forHeads = (x) => (x?.heads ? `for ${x.heads}` : 'in total');
export const otherHeads = (x, now) => !!x?.heads && x.heads !== now;

// The line under a pick saved for another number than the trip has now; null when it fits, or the number isn't known
export function headsNote(x, now, { booked = false, who = 'company' } = {}) {
  if (!otherHeads(x, now) || (!booked && !(x.price > 0))) return null;
  return booked ? `Saved for ${people(x.heads)}; the trip has ${now}. Check with the ${who} whether the booking has to change.`
    : `This price is for ${people(x.heads)}; the trip has ${now}. Check it before you book.`;
}
