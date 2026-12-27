// The city on the map while its days are planned (live.js, stage.js): where the city itself lies, how close to look, and
// the places each day visits, in order. Pure, so it is tested without a browser.
import { SLOTS } from './days.js';
import { arc } from './arc.js';

const seat = (p) => (Number.isFinite(p?.lat) && Number.isFinite(p?.lon) ? [p.lon, p.lat] : null);
const apart = (a, b) => Math.hypot((a[0] - b[0]) * Math.cos((a[1] * Math.PI) / 180), a[1] - b[1]) * 111.2;       // km, near enough within a region

// ---- the city's own place, from the names on the map
// A name as it is compared: "São Tomé" and "sao tome", "Đà Nẵng" and "Da Nang", "Tromsø" and "Tromso" are the same
const LETTER = { ø: 'o', ł: 'l', đ: 'd', ð: 'd', þ: 'th', ß: 'ss', æ: 'ae', œ: 'oe', ı: 'i', ħ: 'h' };
const plain = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[øłđðþßæœıħ]/g, (c) => LETTER[c]).replace(/[^\p{L}\p{N}\p{M}]+/gu, ' ').trim();
// What a stop may be called on the map: as it is typed, then its parts ("Bali (Ubud)", "Porto, Portugal")
const called = (place) => [...new Set([place, ...String(place || '').split(/[(),/&]/)].map(plain).filter((n) => n.length > 1))];
// The kinds of places the map names, the likeliest stop first: how far from its airport one may lie (km), and how close
// the map looks at it
const KINDS = { city: [90, 12.2], town: [60, 13], village: [50, 13.6], island: [150, 10.4], hamlet: [20, 14], suburb: [20, 13.4], quarter: [20, 14], neighbourhood: [20, 14] };
const ORDER = Object.keys(KINDS), HERE = 6;                 // around a stop with a place of its own (km), the name is its own whatever its kind
const look = (kind, rank) => (kind !== 'city' ? KINDS[kind][1] : rank && rank <= 3 ? 11.7 : rank > 9 ? 12.8 : KINDS.city[1]);      // Paris takes more room than Coimbra

// labels: the map's place names, [{ properties, lonlat }]; at: the stop's position; about: it is only its airport's, so the
// place is somewhere around it. Gives { at, kind, zoom }, or null when no name on the map is the stop's.
export function cityOnMap(labels, place, at, about = false) {
  const names = called(place), sizes = names.map((n) => n.length), least = Math.min(...sizes) - 2, most = Math.max(...sizes) + 4;
  let best = null;
  for (const { properties: p, lonlat } of labels) {
    const kind = KINDS[p.class], km = apart(at, lonlat);
    if (!kind || km > (about ? kind[0] : HERE)) continue;
    let nth = -1;
    for (const k in p) {
      if (!k.startsWith('name') || typeof p[k] !== 'string' || p[k].length < least || p[k].length > most) continue;
      const i = names.indexOf(plain(p[k]));
      if (i >= 0 && (nth < 0 || i < nth)) nth = i;
    }
    if (nth < 0) continue;
    const score = (about ? 1000 * ORDER.indexOf(p.class) : 0) + nth * 200 + km;
    if (!best || score < best.score) best = { score, at: lonlat, kind: p.class, zoom: look(p.class, p.rank) };
  }
  return best && { at: best.at, kind: best.kind, zoom: best.zoom };
}

// Whether a town is where a stop stands: its own name, or a part of one, is close by. In the middle of a region there are
// only villages, or nothing
const TOWN = new Set(['city', 'town', 'suburb', 'quarter', 'neighbourhood']), BLOCKS = 4;       // km
export const inTown = (labels, at) => labels.some(({ properties: p, lonlat }) => TOWN.has(p.class) && apart(at, lonlat) < BLOCKS);

// ---- the days on the map
// The places a day visits, in the order of the day and numbered so, on the map and in the list: [{ name, on, n, lonlat }].
// on is the pick it is on the map: a ticket for a kept pick ("Louvre, 10:00") stands where that pick is. What has no
// position is left out and takes no number.
export function dayStops(d, picks = []) {
  const out = [];
  for (const p of SLOTS.flatMap((s) => d.slots[s])) {
    const q = seat(p) ? p : picks.find((x) => p.covers?.includes(x.name) && seat(x));
    if (q) out.push({ name: p.name, on: q.name, n: out.length + 1, lonlat: seat(q) });
  }
  return out;
}
// The way from one place of the day to the next, softly bent so it reads as a stroll and not as a street
const STEPS = 16;
export const dayPath = (points) => points.slice(1).flatMap((b, i) => arc(points[i], b, STEPS, 0.14).slice(i ? 1 : 0));

// Which day of the list is being read: the last one whose top is above eye level, a little down what shows of the list (a
// free day is no taller than that); -1 before the first. Near the end of the page the last days can't get up there, so eye
// level sinks with what is left to scroll to where the last one comes to rest, and every day has its turn.
// view: { top, bottom, left (px still to scroll) }; tops: each day's top edge.
export function dayRead(view, tops) {
  const tall = view.bottom - view.top, end = Math.max(0, 1 - view.left / (tall * 0.7)), high = Math.min(tall * 0.28, 110);
  const low = Math.min(tall * 0.88, tops.at(-1) - view.left - view.top + 2);
  const eye = view.top + high + Math.max(0, low - high) * end;
  return tops.reduce((on, y, i) => (y <= eye ? i : on), -1);
}
