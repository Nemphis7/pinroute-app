// The points the map shows for the places found at a stop ([lon, lat]): those within about 15 km of their middle, so a
// day trip far out doesn't shrink the town to a dot. All of them when fewer than half lie there: then it is a region.
export function townOf(points, reach = 0.15) {
  const p = points.filter((q) => Array.isArray(q) && Number.isFinite(q[0]) && Number.isFinite(q[1]));
  const mid = (i) => p.map((q) => q[i]).sort((a, b) => a - b)[p.length >> 1], c = [mid(0), mid(1)];
  const near = p.filter((q) => Math.hypot((q[0] - c[0]) * Math.cos((c[1] * Math.PI) / 180), q[1] - c[1]) < reach);
  return near.length > 1 && near.length * 2 >= p.length ? near : p;
}
// What they want to see that is about a 20 minute walk away from a point ([lon, lat]), out of everything wanted there
// that has a place on the map: { near, of }, or null while nothing is wanted
export function sightsNear(point, picks, km = 1.5) {
  if (!point) return null;
  const want = (picks || []).filter((p) => p.status === 'keep' && !['food', 'drink', 'stay'].includes(p.kind) && Number.isFinite(p.lat) && Number.isFinite(p.lon));
  if (!want.length) return null;
  const far = (p) => Math.hypot((p.lon - point[0]) * Math.cos((point[1] * Math.PI) / 180), p.lat - point[1]) * 111.2;
  return { near: want.filter((p) => far(p) <= km).length, of: want.length };
}
