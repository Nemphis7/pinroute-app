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

// How important a stop's name is: the picked or playing one first, then the two ends of the route, then the rest
export const labelRank = (index, count, picked) => (picked ? 0 : index === 0 || index === count - 1 ? 1 : 2);
