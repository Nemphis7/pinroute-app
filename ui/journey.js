// The whole trip as one walk through its days: what the map plays and the day bar steps through. Each day holds, in the
// order they happen, the ride that moves the traveller on and the places they see, from the same day plans the stops show
// (ui/days.js). Pure: it reads the trip's view and changes nothing.
import { SLOTS, stopPlan } from './days.js';

const DAY = 864e5;
const at = (iso) => Date.parse(`${iso}T00:00:00Z`);
const located = (p) => Number.isFinite(p?.lat) && Number.isFinite(p?.lon);

// V: the trip's view (stops, legs, outings, picks). Gives [{ n, date, stop, moved, beats }]: n counts from 1, stop is the
// index of the place the day ends in, moved says the day changes places. A beat is a ride ({ type: 'ride', stop, from, to,
// leg }) or a place ({ type: 'spot', stop, slot, name, why, kind, lat, lon, suggested, fixed, wholeDay }). A place without
// a position is still named, and the map stays on its stop. A day without plans has no beats and shows its stop.
export function journey(V) {
  const stops = V?.stops || [];
  if (!stops.length || !stops[0].arrive) return [];
  const first = at(stops[0].arrive), last = at(stops.at(-1).depart || stops.at(-1).arrive);
  const days = Array.from({ length: Math.round((last - first) / DAY) + 1 }, (_, i) => ({ n: i + 1, date: new Date(first + i * DAY).toISOString().slice(0, 10), stop: 0, moved: false, beats: [] }));
  const on = (iso) => days[Math.round((at(iso) - first) / DAY)];
  stops.forEach((x, i) => {
    // Stops come in travel order, so on a day that changes places the morning here, the ride and the evening there follow
    // each other without sorting
    const before = stops[i - 1];
    if (before) {
      const day = on(x.arrive);
      day.moved = true;
      day.beats.push({ type: 'ride', stop: i, from: before.place, to: x.place, leg: (V.legs || []).find((l) => l.after === i - 1) || null });
    }
    for (let d = at(x.arrive); d <= at(x.depart || x.arrive); d += DAY) days[Math.round((d - first) / DAY)].stop = i;
    for (const d of stopPlan(V, x).days || []) for (const slot of SLOTS) for (const p of d.slots[slot]) {
      on(d.date).beats.push({ type: 'spot', stop: i, slot, name: p.name, why: p.why || '', kind: p.kind, suggested: !!p.suggested, fixed: !!p.fixed, wholeDay: !!p.wholeDay, ...(located(p) ? { lat: p.lat, lon: p.lon } : {}) });
    }
  });
  return days;
}

// The days grouped by the stop they end in, for the day bar: [{ stop, place, from, to }], from and to as day numbers.
// A stop passed through on the way to the next has no day of its own and no part of the bar
export function chapters(V, days = journey(V)) {
  const out = [];
  for (const d of days) {
    const c = out.at(-1);
    if (c?.stop === d.stop) c.to = d.n; else out.push({ stop: d.stop, place: V.stops[d.stop].place, from: d.n, to: d.n });
  }
  return out;
}
