// The small islands without a bridge, and which one a stop is on: the way there is a boat, also when nobody said it is an island
// (Capri is no train ride, Con Dao no drive), and a hop across one (Hvar and Stari Grad) is a road. isles.json has some 540 as
// [country, name, south, west, north, east, …], one box or more each, drawn by scripts/build-isles.mjs from Natural Earth's 1:10m
// coast (public domain): a point is on the island where no other land is nearer (Orebić, across from Korčula, is not). By hand
// where the map has no such island, or a port lies right opposite. The big ones are in hop.mjs; one with a bridge is none.
import { readFileSync } from 'node:fs';

const ISLES = JSON.parse(readFileSync(new URL('./data/isles.json', import.meta.url), 'utf8')).map(([, , ...n]) => {
  const boxes = Array.from({ length: n.length / 4 }, (_, i) => n.slice(4 * i, 4 * i + 4));
  return { boxes, size: boxes.reduce((t, [s, w, no, e]) => t + (no - s) * (e - w), 0) };
});
const inBox = (p, [s, w, n, e]) => p.lat >= s && p.lat <= n && p.lon >= w && p.lon <= e;
// Each of the Maldives' islands is one of its own, but for Male and Hulhumale, which a bridge joins (hop.mjs has them as one).
// The longer ones, and those a causeway joins: Addu City from Gan to Hithadhoo, Fuvahmulah, Laamu's Gan to Fonadhoo, Hanimaadhoo
const MALDIVES = [-0.75, 72.5, 7.2, 73.9], MALE = [4.15, 73.45, 4.3, 73.6];
const LONG = [[-0.72, 73.07, -0.585, 73.18], [-0.34, 73.4, -0.26, 73.46], [1.8, 73.48, 1.96, 73.57], [6.71, 73.14, 6.8, 73.2]];

// The number of the island, the smallest where the boxes of two overlap; null on the mainland, on a big island and on any not in here
export function isleOf(p) {
  if (!Number.isFinite(p?.lat) || !Number.isFinite(p?.lon)) return null;
  if (inBox(p, MALDIVES)) { const l = LONG.findIndex((b) => inBox(p, b)); return inBox(p, MALE) ? null : l >= 0 ? `mv${l}` : `mv${Math.round(p.lat * 25)},${Math.round(p.lon * 25)}`; }
  let found = null;
  ISLES.forEach((x, i) => { if ((found == null || x.size < ISLES[found].size) && x.boxes.some((b) => inBox(p, b))) found = i; });
  return found;
}
