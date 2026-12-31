// A trip whose dates or places change can slide into a busy national holiday (Golden Week, Songkran), or out of the
// season the traveller asked for (the cherry blossom). The fare cards say both while a trip is being chosen (fareNotes
// in discover.mjs); once it is a trip, moving it by a week said nothing. This is the line for the assistant, read from
// the same list of times. It weighs the trip against what it was before the change, so each is said when it becomes
// true and not again; nothing is looked up.
import { schedule } from './trips.mjs';
import { countryOf } from './geo.mjs';
import { landOf } from './land.mjs';
import { EVENTS, findDest, destByName, tripEvents, wishedEvents, MON } from './discover.mjs';

const andList = (a) => (a.length > 1 ? `${a.slice(0, -1).join(', ')} and ${a[a.length - 1]}` : a[0] || '');
const dayMonth = (md) => `${+md.slice(3)} ${MON[+md.slice(0, 2) - 1]}`;
const span = (e) => (e.from === e.to ? dayMonth(e.from) : `${dayMonth(e.from)} – ${dayMonth(e.to)}`);
// The country a stop is in (Berchtesgaden is in Germany, though its airport is Salzburg), else its airport's, else the one saved
// with it; only countries the list knows
const destOf = (s) => {
  const d = s.placeId ? findDest('TH') : destByName(landOf(s)) || (s.iata && countryOf(s.iata) && findDest(countryOf(s.iata))) || destByName(s.region);
  return d && EVENTS[+d.id] ? d : null;
};
// The stays of a trip in each such country, in travel order. A stop only passed through (0 nights) is no stay, and a
// trip without dates has none.
function stays(trip) {
  const by = new Map();
  if (!trip?.start || trip.undated) return by;
  for (const s of schedule(trip)) {
    const d = s.nights > 0 ? destOf(s) : null;
    if (d) by.set(d, [...(by.get(d) || []), s]);
  }
  return by;
}
// Each time of the year the stays in a country spend at least a day in, with the stays that do
const timesIn = (d, list) => new Map(EVENTS[+d.id].map((e) => [e, list.filter((s) => tripEvents(d, s.arrive, s.depart).includes(e))]).filter(([, at]) => at.length));
const places = (list) => { const p = [...new Set(list.map((s) => s.place))]; return p.length > 4 ? `${p[0]} to ${p[p.length - 1]}` : andList(p); };

// was: the trip before the change (null, or one without dates, when these are its first dates: then every busy time is
// new, and a season asked for that the dates miss is said too). now: the trip as saved.
// A busy time counts country by country. A season asked for counts by its name, whichever country on the route shows
// it: the cherry blossom in Seoul is the cherry blossom they asked for.
export function seasonNote(was, now, today = new Date().toISOString().slice(0, 10)) {
  const cur = stays(now);
  if (!cur.size || schedule(now).at(-1).depart < today) return '';
  const first = !was?.start || !!was.undated;
  const timed = (by) => [...by].map(([d, list]) => ({ d, list, on: timesIn(d, list) }));
  const nowIn = timed(cur), wasIn = timed(stays(was));
  const caught = (all, name) => all.some((c) => [...c.on.keys()].some((e) => e.name === name));
  const wishes = [now.wishes, ...(now.interests || [])].filter(Boolean).join(' ');
  const busy = [], missed = [], asked = new Set();
  for (const { d, list, on } of nowIn) {
    const before = wasIn.find((c) => c.d === d)?.on;
    for (const [e, at] of on) {
      // only where its days are still ahead: on a trip under way, a holiday that is over is nothing to book early for
      const ahead = at.filter((s) => s.depart >= today && tripEvents(d, s.arrive > today ? s.arrive : today, s.depart).includes(e));
      if (e.busy && ahead.length && !before?.has(e)) busy.push(`${e.name}, ${span(e)}, during the stay in ${places(ahead)} (${e.busy})`);
    }
    for (const e of wishedEvents(d, wishes)) {
      if (asked.has(e.name)) continue;
      asked.add(e.name);
      if (caught(nowIn, e.name) || !(first || caught(wasIn, e.name))) continue;
      missed.push(`${e.as || `the ${e.name.toLowerCase()}`} (${e.from === e.to ? '' : 'about '}${span(e)}; the stay in ${places(list)} is ${list[0].arrive} to ${list[list.length - 1].depart})`);
    }
  }
  return (busy.length ? ` The trip now runs into a busy time: ${busy.join('; ')}. Say it once, so the traveller can book early or move the dates.` : '')
    + (missed.length ? ` ${first ? 'These dates miss' : 'The trip no longer catches'} what the traveller asked for: ${missed.join('; ')}. Say so before anything is booked for these dates.` : '');
}
