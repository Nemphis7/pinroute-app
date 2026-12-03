// The bend of a flight on the map: a curve over the straight line, so a flight and a drive between the same two places
// don't lie on top of each other. Pure, so it is tested without a browser.
// Bent sideways by a fifth of its length (in lon/lat, enough at trip scale)
export function arc(a, b, n = 28) {
  const dx = b[0] - a[0], dy = b[1] - a[1], len = Math.hypot(dx, dy) || 1, k = Math.min(len * 0.2, 6);
  const c = [(a[0] + b[0]) / 2 - (dy / len) * k, (a[1] + b[1]) / 2 + (dx / len) * k];
  const out = [];
  for (let i = 0; i <= n; i++) { const t = i / n, u = 1 - t; out.push([u * u * a[0] + 2 * u * t * c[0] + t * t * b[0], u * u * a[1] + 2 * u * t * c[1] + t * t * b[1]]); }
  return out;
}
