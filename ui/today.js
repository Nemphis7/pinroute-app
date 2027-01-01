// What a trip says about today: how far off it is, and while it is under way the one line worth opening it for. It goes by
// the day they set off, which on a night flight is the evening before the first night. No screen here: the planner and the
// start screen both read it, and it is tested on its own.
import { day, days } from './dom.js';
import { flightTimes } from './flightline.js';
import { legNoun } from './rides.js';
import { noBooking, tripOver } from './todo.js';

const hhmm = (m) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
const setsOff = (l) => l.leaves || l.date;
// The day they leave home, when the flight or ride out goes before the trip's first day
export const firstDay = (v) => { const out = (v.legs || []).find((l) => l.kind === 'out' || l.end === 'out'), d = out && setsOff(out); return d && d < v.trip.start ? d : v.trip.start; };

// "Starts tomorrow", "Starts in 3 weeks"; the day itself is "Starts today"
export function startsIn(now, first) {
  const n = days(now, first);
  return n <= 0 ? 'Starts today' : n === 1 ? 'Starts tomorrow' : n < 14 ? `Starts in ${n} days` : n < 60 ? `Starts in ${Math.round(n / 7)} weeks` : `Starts in ${Math.round(n / 30)} months`;
}
// short: on the card, where the badge has a map beside it
export function tripWhen(v, now, short = false) {
  if (v.trip.undated) return 'No dates yet';
  if (tripOver(v, now)) return 'Trip done';      // the day they travel home is still the trip
  if (now >= v.trip.start) { const here = v.stops.find((x) => x.arrive <= now && now < x.depart); return here ? `${short ? 'Today' : 'Under way · today'} in ${here.place}` : 'Under way'; }
  const first = firstDay(v);
  return now > first ? 'On the way' : startsIn(now, first);
}

// When a leg goes, where its line says so
function goesAt(l) {
  const c = l.chosen;
  if (!c) return null;
  if (l.mode === 'flight') { const t = flightTimes(c.summary, l); return t ? hhmm(t.dep) : null; }
  return String(c.summary || '').match(/\b(?:[01]?\d|2[0-3]):[0-5]\d\b/)?.[0].padStart(5, '0') || null;
}
function legWords(l) {
  if (l.mode === 'flight') return l.kind === 'home' ? `flight home from ${l.fromName}` : `flight to ${l.toName}`;
  return noBooking(l) ? `drive to ${l.toName}` : `${legNoun(l)} to ${l.toName}`;
}
// Today's flight, ride and booked tours by the clock, then the next thing on another day: "Today 08:30: Sintra day trip ·
// Next: bus to Seville, Sun 14 Mar". Where they are is in the badge (tripWhen).
// Null before the day ahead of the first flight, and once the trip is over
export function todayLine(v, now) {
  if (v.trip.undated || tripOver(v, now)) return null;
  const legs = v.legs || [], first = firstDay(v), tomorrow = days(now, first) === 1;
  const on = (date) => [
    ...legs.filter((l) => setsOff(l) === date).map((l) => ({ at: goesAt(l), what: legWords(l) })),
    ...(v.outings || []).filter((a) => a.booked && a.date === date).map((a) => ({ at: a.time || null, what: a.name })),
  ].sort((a, b) => (a.at || '99').localeCompare(b.at || '99'));
  const said = (list) => list.map((x) => `${x.at ? `${x.at} ` : ''}${x.what}`).join(', ');
  if (tomorrow) { const list = on(first); return list.length ? `Tomorrow: ${said(list)}` : null; }
  if (now < first) return null;
  const list = on(now);
  const next = legs.find((l) => setsOff(l) > now);
  return [list.length ? `Today: ${said(list)}` : null, next ? `Next: ${legWords(next)}, ${day(setsOff(next))}` : null].filter(Boolean).join(' · ') || null;
}
