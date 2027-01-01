// The list of days as a line from the trip's first day to its last: where on it the list is being read, and how far to
// scroll for a point on it. The bar on the map (ui/tripbar.js) and the list (ui/follow.js) move each other through it.
// Pure, so it is tested without a browser.

// How far down the visible part of a list the reading is: a little below its top, and lower as the list runs out, so the
// last ones, which can't get up there, have their turn.
// view: { top, bottom, left (px still to scroll) }; last: the top edge of the last one
export function eyeLevel({ top, bottom, left }, last) {
  const tall = bottom - top, end = Math.max(0, 1 - left / (tall * 0.7)), high = Math.min(tall * 0.28, 110);
  return top + high + Math.max(0, Math.min(tall * 0.88, last - left - top + 2) - high) * end;
}

const LAST = 100;                      // px before the end of the page over which the line runs out to its own end
// list: { max (px it can scroll), tall (px of it that show), days: [{ n, top }], each day's first line and its top edge with
// the list unscrolled, count: days of the trip }. Gives the point for a scroll position: 0 at the start of the trip, n - 1
// where day n begins, count at the end
export function pointAt(scroll, { max, tall, days, count }) {
  if (!days.length || scroll < 8) return 0;
  const left = max - scroll, eye = scroll + eyeLevel({ top: 0, bottom: tall, left }, days.at(-1).top - scroll);
  let i = -1;
  while (i + 1 < days.length && days[i + 1].top <= eye) i += 1;
  if (i < 0) return 0;
  const a = days[i], b = days[i + 1], along = b ? a.n - 1 + ((eye - a.top) / Math.max(1, b.top - a.top)) * (b.n - a.n) : a.n - 1;
  return Math.min(count, along + Math.max(0, 1 - left / LAST));
}
// The other way round: the scroll position for a point. The first one that gets there
export function scrollFor(point, list) {
  let low = 0, high = list.max;
  if (point <= 0 || pointAt(high, list) <= point) return point <= 0 ? 0 : high;
  for (let i = 0; i < 24 && high - low > 0.5; i++) { const mid = (low + high) / 2; if (pointAt(mid, list) < point) low = mid; else high = mid; }
  return Math.round(high);
}
