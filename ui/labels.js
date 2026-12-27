// Whether two boxes on screen touch, or come closer than the gap
const hit = (a, b, gap) => a.x < b.x + b.w + gap && b.x < a.x + a.w + gap && a.y < b.y + b.h + gap && b.y < a.y + a.h + gap;

// Which stop names the real map shows, so close stops don't print their names over one another. The number badges always
// stay; a name is shown only when it keeps clear of every badge and of the names already placed. Names are placed in
// order of importance: the picked (or playing) stop always keeps its name, then the first and last stop, then the rest in
// route order. Zooming in spreads the stops apart, and the hidden names come back.
//
// items: [{ badge: box, label: box, rank }] with box = { x, y, w, h } in screen pixels; rank 0 always shows, then 1, 2 ...
// Returns one boolean per item: whether its name shows.
export function placeLabels(items, gap = 4) {
  const order = items.map((it, i) => i).sort((a, b) => (items[a].rank - items[b].rank) || a - b);
  const shown = items.map(() => false), placed = [];
  for (const i of order) {
    const { label, rank } = items[i];
    if (!label) continue;
    const clear = rank === 0 || (!placed.some((p) => hit(label, p, gap)) && !items.some((o, j) => j !== i && o.badge && hit(label, o.badge, gap)));
    if (!clear) continue;
    shown[i] = true;
    placed.push(label);
  }
  return shown;
}


// The items for placeLabels from what is measured on screen: each pin's badge and name boxes, its nights line (shown only
// on the picked stop, which then counts as part of its name), the stop numbers it holds (several when stops share a
// place) and whether it is picked or playing. The route's last stop is the highest number on the map, so a last stop
// without a position doesn't take the end-of-route rank away from the one drawn last.
export function labelItems(pins) {
  const last = Math.max(0, ...pins.flatMap((p) => p.nums));
  const join = (a, b) => (b ? { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), w: Math.max(a.x + a.w, b.x + b.w) - Math.min(a.x, b.x), h: Math.max(a.y + a.h, b.y + b.h) - Math.min(a.y, b.y) } : a);
  return pins.map((p) => ({ badge: p.badge, label: p.label && p.picked ? join(p.label, p.sub) : p.label,
    rank: p.picked ? 0 : p.nums.includes(1) || p.nums.includes(last) ? 1 : 2 }));
}

// The names of the areas to stay in, or of their hotel. There are only a few and each is something to choose, so a name
// first looks for room around its own pin (right, left, above, below) before it gives way; its number stays, and the
// photo with that number bears the name. The picked one is placed first and always shows. A name stays on the side it
// has while that side is clear, so it doesn't hop around as the map moves.
//
// items: [{ pin: box or null, w, h (the name's size), now (the side it has), first }]; taken: the boxes of other things
// to keep clear of; view: the map's box; soft: what a name covers only when there is no other room for it (the hotel,
// under a day's places). Returns 'right', 'left', 'above', 'below' or null per item.
export const SIDE_GAP = 5;       // pixels between a pin and its name, as in planner.css
export function placeSides(items, taken, view, soft = [], edge = 4, gap = 2) {
  const at = {
    right: ({ pin: p, w, h }) => ({ x: p.x + p.w + SIDE_GAP, y: p.y + (p.h - h) / 2, w, h }),
    left: ({ pin: p, w, h }) => ({ x: p.x - SIDE_GAP - w, y: p.y + (p.h - h) / 2, w, h }),
    above: ({ pin: p, w, h }) => ({ x: p.x + (p.w - w) / 2, y: p.y - SIDE_GAP - h, w, h }),
    below: ({ pin: p, w, h }) => ({ x: p.x + (p.w - w) / 2, y: p.y + p.h + SIDE_GAP, w, h }),
  };
  const across = (b) => b.x >= view.x + edge && b.x + b.w <= view.x + view.w - edge;
  const inside = (b) => across(b) && b.y >= view.y + edge && b.y + b.h <= view.y + view.h - edge;
  const out = items.map(() => null), placed = [...taken];
  for (const i of items.map((_, k) => k).sort((a, b) => !!items[b].first - !!items[a].first || a - b)) {
    const it = items[i];
    if (!it.pin || !it.w) continue;
    const sides = [...new Set([it.now, 'right', 'left', 'above', 'below'])].filter((s) => at[s]);
    const clear = (s) => { const b = at[s](it); return inside(b) && !placed.some((p) => hit(b, p, gap)) && !items.some((o, j) => j !== i && o.pin && hit(b, o.pin, gap)); };
    const side = sides.find((s) => clear(s) && !soft.some((p) => hit(at[s](it), p, gap))) || sides.find(clear) || (it.first ? ['right', 'left'].find((s) => across(at[s](it))) || 'right' : null);
    if (!side) continue;
    out[i] = side;
    placed.push(at[side](it));
  }
  return out;
}
