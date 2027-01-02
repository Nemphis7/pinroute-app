// Where a place is on the planner's world map, and the part of that map to show. Pure, so it is tested without a browser.
// The map is drawn at build time (src/world.mjs) in the Natural Earth projection; this is that projection's own formula,
// with the scale (k) and the middle (t) the map was drawn with, so a place found out later lands on its country.
const rad = (d) => (d * Math.PI) / 180;
export function onWorld({ k, t }, [lon, lat]) {
  const a = rad(lon), b = rad(lat), b2 = b * b, b4 = b2 * b2;
  return [t[0] + k * a * (0.8707 - 0.131979 * b2 + b4 * (-0.013791 + b4 * (0.003971 * b2 - 0.001529 * b4))),
    t[1] - k * b * (1.007226 + b2 * (0.015085 + b4 * (-0.044475 + 0.028874 * b2 - 0.005916 * b4)))];
}

// A flight over the world bends up towards the pole, as it does on a globe: the further, the higher
export function hop(a, b) {
  const len = Math.hypot(b[0] - a[0], b[1] - a[1]), up = Math.min(90, len * 0.26);
  return `M${a.map(r1)} Q${r1((a[0] + b[0]) / 2)},${r1((a[1] + b[1]) / 2 - up)} ${b.map(r1)}`;
}
const r1 = (n) => Math.round(n * 10) / 10;
// The ways over the map from one place to another ([lon, lat]), each { d }: one that is shorter over the Pacific leaves the
// map on its one side and comes back in on the other, two lines that go from a place on it (here) off the map (off)
export function hops(map, a, b) {
  const far = b[0] - a[0], turn = Math.abs(far) > 180 ? Math.sign(far) * 360 : 0, at = ([lon, lat], by = 0) => onWorld(map, [lon + by, lat]);
  const p = at(a), q = at(b), past = at(b, -turn), before = at(a, turn);
  return turn ? [{ d: hop(p, past), here: p, off: past }, { d: hop(before, q), here: q, off: before }] : [{ d: hop(p, q) }];
}

// The part of the map to show, { x, y, w, h }: the places with room around them, or the lived-in world while there are none.
// It takes the shape of a picture w by h with words on it, over its lower part (foot pixels) or its left one (left), so the
// places stand clear of them. Never closer than least map units across, so the picture stays a map of the world
const WORLD = { x: 166, y: 58, w: 794, h: 344 };
export function worldBox(points, { w, h, foot = 0, left = 0, least = 330, pad = 46 }) {
  const fw = Math.max(w - left, w * 0.3), fh = Math.max(h - foot, h * 0.3), shape = fw / fh, xs = points.map((p) => p[0]), ys = points.map((p) => p[1]);
  let b = WORLD;
  if (points.length) {
    const x0 = Math.min(...xs) - pad, x1 = Math.max(...xs) + pad, y0 = Math.min(...ys) - pad, y1 = Math.max(...ys) + pad, wide = Math.max(least, x1 - x0);
    b = { x: (x0 + x1 - wide) / 2, y: y0, w: wide, h: y1 - y0 };
  }
  const bw = Math.max(b.w, b.h * shape), bh = bw / shape, k = bw / fw;
  return { x: b.x - (bw - b.w) / 2 - (w - fw) * k, y: b.y - (bh - b.h) / 2, w: w * k, h: h * k };
}

// The first of a list that lie well apart on the map, each at least so many map units from those before it
export const farApart = (list, at, { most = 6, least = 110 } = {}) => list.reduce((l, x) => (l.length < most && l.every((o) => Math.hypot(at(o)[0] - at(x)[0], at(o)[1] - at(x)[1]) >= least) ? [...l, x] : l), []);

// The pins on it, each a round photo (r its radius) in the middle at x, y with a name of lw by lh pixels under it. Those that
// would cover one another, or reach past the picture's edge or over its words (taken: boxes { x0, y0, x1, y1 }), move apart
// as little as they can; one that still finds no room is left out, the last ones first. Returns where each one's middle
// goes, or null
export function spread(pins, { w, h, taken = [], edge = 8, gap = 6 }) {
  const size = (p) => ({ half: Math.max(p.r, p.lw / 2), up: p.r, down: p.r + p.lh });
  const box = (p, q) => { const s = size(p); return { x0: q.x - s.half, x1: q.x + s.half, y0: q.y - s.up, y1: q.y + s.down }; };
  const over = (a, b) => [Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0) + gap, Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0) + gap];
  const inside = (p, q) => { const s = size(p); return { x: Math.max(edge + s.half, Math.min(w - edge - s.half, q.x)), y: Math.max(edge + s.up, Math.min(h - edge - s.down, q.y)) }; };
  const keep = pins.map((_, i) => i);
  while (keep.length) {
    const at = keep.map((i) => inside(pins[i], pins[i]));
    let bad = -1;
    for (let n = 0; n < 240; n++) {
      bad = -1;
      for (let a = 0; a < keep.length; a++) {
        for (const t of taken) {
          const [dx, dy] = over(box(pins[keep[a]], at[a]), t);
          if (dx < 0.5 || dy < 0.5) continue;
          bad = a;
          if (dx < dy) at[a].x += at[a].x < (t.x0 + t.x1) / 2 ? -dx : dx; else at[a].y += at[a].y < (t.y0 + t.y1) / 2 ? -dy : dy;
        }
        for (let b = a + 1; b < keep.length; b++) {
          const [dx, dy] = over(box(pins[keep[a]], at[a]), box(pins[keep[b]], at[b]));
          if (dx < 0.5 || dy < 0.5) continue;
          bad = Math.max(bad, b);
          if (dx < dy) { const s = at[a].x <= at[b].x ? dx / 2 : -dx / 2; at[a].x -= s; at[b].x += s; }
          else { const s = at[a].y <= at[b].y ? dy / 2 : -dy / 2; at[a].y -= s; at[b].y += s; }
        }
      }
      keep.forEach((i, a) => { at[a] = inside(pins[i], at[a]); });
      if (bad < 0) return pins.map((_, i) => at[keep.indexOf(i)] || null);
    }
    keep.splice(bad, 1);
  }
  return pins.map(() => null);
}
