// The times in a flight's line, as it is saved: "QR 70, 21:10 FRA → 06:00 DOH, QR 970, 08:30 DOH → 19:15 SGN (+1)". A
// flight with a change is often written flight by flight, so the first arrival in the line can be the stopover's: read for
// a leg of the trip (from FRA to SGN) it leaves at 21:10 and lands at 19:15. Pure, so the server and the planner share it.
const HM = '([01]?\\d|2[0-3]):([0-5]\\d)', LANDS = '([01]?\\d|2[0-3]|24(?=:00)):([0-5]\\d)', PLUS = '(?:\\s*\\(?\\+\\s*(\\d)(?![\\d:])\\)?)?', CODE = '(?:\\s*([A-Z]{3})\\b)?';
const TO = '\\s*(?:→|->|–|—|-|to|,?\\s*arr(?:ives?)?\\.?)\\s*';
// "21:10 FRA → 13:40 SGN (+1)", "FRA 21:10 → SGN 13:40" or "FRA–SGN 21:10–13:40", with the airports when it names them. The
// arrival is only looked at, so in "21:10 FRA → 06:00 DOH → 19:15 SGN" it is read again as where the next flight starts
const HOP = new RegExp(`(?:\\b(?:([A-Z]{3})\\s*(?:→|->|–|-)\\s*)?([A-Z]{3})\\s+)?\\b${HM}${PLUS}${CODE}${PLUS}${TO}(?=(?:([A-Z]{3})\\s+)?${LANDS}${PLUS}${CODE}${PLUS}(\\s*(?:h|hrs?|hours?)\\b)?)`, 'g');
// Three letters beside a time that are a time zone or an airline: an airport only when the leg says so
const NOT_AIRPORT = new Set('CET EET WET GMT UTC BST EST EDT CST CDT MST MDT PST PDT ICT JST KST SGT MSK GST WIB AST KLM SAS TAP LOT ANA JAL ITA'.split(' '));

// "5:30 PM" as 17:30, "12:10 am" as 00:10 and "9am" as 09:00, so everything that reads a time reads one clock. "5:30 – 8:15 PM"
// gives both times the PM, "11:30 – 1:15 PM" leaves in the morning. In "12:30 am Hafen" and "12:30 am 3. Juni" the am is
// German for "at the" or "on the": left as it is, unless an English day or month comes after it. "5–8 PM" is left out whole
const DAY = '(?:(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun|Jan|Feb|Mar|Apr|May|June?|July?|Aug|Sept?|Oct|Nov|Dec)\\b|(?:Mon|Tues|Wednes|Thurs|Fri|Satur|Sun)day|(?:Janu|Febru)ary|March|April|August|(?:Septem|Octo|Novem|Decem)ber)';
const HALF = `(?!\\s+am\\s+(?!${DAY})(?:\\p{Lu}\\p{Ll}|\\d{1,2}\\.))\\s*([AaPp])\\.?\\s?[Mm](?![\\p{L}\\d])\\.?`, TWELVE = '(0?[1-9]|1[0-2])[:.]([0-5]\\d)';
const WHOLE = new RegExp(`(?<![:.\\d]|(?<![:.\\d])\\d{1,2}\\s?(?:[–—-]|to)\\s?)\\b(1[0-2]|[1-9])(?=${HALF})`, 'gu');
const BOTH = new RegExp(`\\b${TWELVE}(\\s*(?:→|->|–|—|-|to)\\s*)${TWELVE}${HALF}`, 'gu'), ONE = new RegExp(`\\b([01]?\\d|2[0-3])[:.]([0-5]\\d)${HALF}`, 'gu');
const hourOf = (h, half) => (h > 12 || +h === 0 ? +h : (h % 12) + (/p/i.test(half) ? 12 : 0));
const clockOf = (h, m, half) => `${String(hourOf(h, half)).padStart(2, '0')}:${m}`;
export const clock24 = (line) => String(line || '')
  .replace(WHOLE, '$1:00')
  .replace(BOTH, (_, h1, m1, to, h2, m2, half) => {
    const end = clockOf(h2, m2, half), start = clockOf(h1, m1, half);
    return `${start <= end ? start : clockOf(h1, m1, /p/i.test(half) ? 'a' : 'p')}${to}${end}`;
  })
  .replace(ONE, (_, h, m, half) => clockOf(h, m, half));

function hopsIn(line, leg) {
  // The airport of a time with letters before and after it: the leg's own, else the one after ("KLM 18:00 FRA")
  const code = (codes, own) => (own && codes.includes(own) ? own : codes.find((c) => c && !NOT_AIRPORT.has(c)) || null);
  const list = [];
  let end = -1;
  for (const m of line.matchAll(HOP)) {
    const [, r1, r2, h1, m1, , c1, , c2, h2, m2, p1, c3, p2, length] = m, plus = p1 ?? p2;
    const again = m.index === end;   // starts at the landing before it: "→ 06:00 DOH → 19:15 SGN"
    end = m.index + m[0].length;
    if (again && length) continue;   // "→ 08:55 HND – 12:10 h": how long it takes
    if (/\bvia\s+(?:\p{L}+\s+)?\(?$/iu.test(line.slice(0, m.index))) continue;   // "via DOH 06:00–08:30": the wait there
    const hop = { dep: +h1 * 60 + +m1, arr: (+h2 % 24) * 60 + +m2, from: code([c1, r1 || r2], leg.from), to: code([c3, c2, r1 && r2], leg.to), plus: plus != null ? +plus : null };
    if (hop.from && hop.from === hop.to) continue;   // "06:00 DOH – 08:30 DOH": the wait there
    list.push(hop);
  }
  return list;
}

// { dep, arr, from, to, hops } in minutes of the day, local at each end; arr is null when the line doesn't say when it lands
// at the leg's airport, and the whole is null for a line without a take-off and a landing. hops are the flights on the way
export function flightTimes(summary, leg = {}) {
  const line = clock24(summary), all = hopsIn(line, leg);
  if (!all.length) return null;
  const first = Math.max(0, all.findIndex((h) => h.from && h.from === leg.from));
  let last = all.findIndex((h, i) => i >= first && h.to && h.to === leg.to);
  if (last < 0) {
    // Nothing lands at the leg's airport by name: the flight goes as far as one hop starts where the one before landed. It
    // counts as landed when that is the end of the line, and the line doesn't name the leg's airport for a flight still to come
    last = first;
    while (all[last + 1] && all[last].to && all[last + 1].from === all[last].to) last += 1;
    const more = last < all.length - 1 || (all[last].to && line.split(/[^A-Z]+/).includes(leg.to));
    if (more) return { dep: all[first].dep, from: all[first].from, arr: null, to: null, hops: [] };
  }
  const hops = all.slice(first, last + 1);
  return { dep: hops[0].dep, from: hops[0].from, arr: hops.at(-1).arr, to: hops.at(-1).to, hops };
}
// The changes on the way worth a word when fares are compared: { place, wait, dep, arr, night } for one of under an hour, or
// one that keeps the traveller at the airport for most of a night (four hours or more between 23:00 and 6:00). Only a line
// written flight by flight tells; place is null when it names no airport there
const SHORT = 60, NIGHT = 4 * 60;
export function hardChanges(summary, leg) {
  const hops = flightTimes(summary, leg)?.hops || [];
  return hops.slice(1).flatMap(({ dep, from }, i) => {
    const { arr, to } = hops[i], wait = (dep - arr + 1440) % 1440;
    const dark = [-60, 23 * 60].reduce((n, t) => n + Math.max(0, Math.min(arr + wait, t + 7 * 60) - Math.max(arr, t)), 0);
    if (!wait || (wait >= SHORT && dark < NIGHT)) return [];
    return [{ place: to && from && to !== from ? `${to} and ${from}` : to || from, wait, arr, dep, night: wait >= SHORT }];
  });
}
// How many days after it leaves a ride gets there, from its times in minutes of the day: by how long it takes where that is
// known (a night train the next morning, a jeep tour of 50 hours two days on), else the next day when the clock went round
export function daysOnWay(dep, arr, minutes = null) {
  if (dep == null) return 0;
  if (!minutes) return arr != null && arr <= dep ? 1 : 0;
  return Math.max(0, arr != null ? Math.round((dep + minutes - arr) / 1440) : Math.floor((dep + minutes) / 1440));
}
// A time in minutes of the day as a clock: 555 → "09:15"
export const hhmmOf = (m) => (m == null ? null : `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`);
