// How many travellers a saved price is for. A price on a trip is the total for everyone, so what is picked or booked
// keeps the number who travelled when it was saved (`heads`). When someone joins or drops out later, the planner and the
// assistant name that number instead of calling it the price for the new one. A pick saved before the number was kept
// has none: its price is a total, with no number named. Pure, so the server uses it too.
const people = (n) => `${n} traveller${n === 1 ? '' : 's'}`;
export const headsOf = (trip) => Math.max(1, trip?.adults || 1) + (trip?.children?.length || 0);

// The number to keep with a pick saved now, { heads }. `was`: the same pick as it stood before. At the same price it keeps
// its number when only its booked mark changed; saved again otherwise (looked up again, or what was paid) it is for
// the travellers of now. `kept`: it moved here as it was (another date, a card picked), so it was not looked up again.
export function headsFor(trip, x, was, kept = false) {
  const same = !!was && (was.price ?? null) === (x.price ?? null) && (x.price == null || was.currency === x.currency);
  const heads = same && (kept || !!was.booked !== !!x.booked) ? was.heads : headsOf(trip);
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
