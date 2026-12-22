// The points the map shows for the places found at a stop ([lon, lat]): those within about 15 km of their middle, so a
// day trip far out doesn't shrink the town to a dot. All of them when they lie too far apart to have a town.
export function townOf(points, reach = 0.15) {
  const p = points.filter((q) => Array.isArray(q) && Number.isFinite(q[0]) && Number.isFinite(q[1]));
  const mid = (i) => p.map((q) => q[i]).sort((a, b) => a - b)[p.length >> 1], c = [mid(0), mid(1)];
  const near = p.filter((q) => Math.hypot((q[0] - c[0]) * Math.cos((c[1] * Math.PI) / 180), q[1] - c[1]) < reach);
  return near.length > 1 ? near : p;
}
