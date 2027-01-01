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

// The part of the map to show, { x, y, w, h }: the places with room around them, or the lived-in world while there are none.
// It takes the shape of a picture w by h whose lower part, foot, has words on it, so the places stand above them. Never
// closer than least map units across, so the picture stays a map of the world
const WORLD = { x: 130, y: 62, w: 700, h: 300 };
export function worldBox(points, { w, h, foot = 0, least = 330, pad = 46 }) {
  const free = Math.max(h - foot, h * 0.3), shape = w / free, xs = points.map((p) => p[0]), ys = points.map((p) => p[1]);
  let b = WORLD;
  if (points.length) {
    const x0 = Math.min(...xs) - pad, x1 = Math.max(...xs) + pad, y0 = Math.min(...ys) - pad, y1 = Math.max(...ys) + pad, wide = Math.max(least, x1 - x0);
    b = { x: (x0 + x1 - wide) / 2, y: y0, w: wide, h: y1 - y0 };
  }
  const bw = Math.max(b.w, b.h * shape), bh = bw / shape;
  return { x: b.x - (bw - b.w) / 2, y: b.y - (bh - b.h) / 2, w: bw, h: (bh * h) / free };
}
