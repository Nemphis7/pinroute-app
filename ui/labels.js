// Which stop names the real map shows, so close stops don't print their names over one another. The number badges always
// stay; a name is shown only when it keeps clear of every badge and of the names already placed. Names are placed in
// order of importance: the picked (or playing) stop always keeps its name, then the first and last stop, then the rest in
// route order. Zooming in spreads the stops apart, and the hidden names come back.
//
// items: [{ badge: box, label: box, rank }] with box = { x, y, w, h } in screen pixels; rank 0 always shows, then 1, 2 ...
// Returns one boolean per item: whether its name shows.
export function placeLabels(items, gap = 4) {
  const hit = (a, b) => a.x < b.x + b.w + gap && b.x < a.x + a.w + gap && a.y < b.y + b.h + gap && b.y < a.y + a.h + gap;
  const order = items.map((it, i) => i).sort((a, b) => (items[a].rank - items[b].rank) || a - b);
  const shown = items.map(() => false), placed = [];
  for (const i of order) {
    const { label, rank } = items[i];
    if (!label) continue;
    const clear = rank === 0 || (!placed.some((p) => hit(label, p)) && !items.some((o, j) => j !== i && o.badge && hit(label, o.badge)));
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
