// The times in a flight's line, as it is saved: "QR 70, 21:10 FRA → 06:00 DOH, QR 970, 08:30 DOH → 19:15 SGN (+1)". A
// flight with a change is often written flight by flight, so the first arrival in the line can be the stopover's: read for
// a leg of the trip (from FRA to SGN) it leaves at 21:10 and lands at 19:15. Pure, so the server and the planner share it.
const HM = '([01]?\\d|2[0-3]):([0-5]\\d)(?!\\s*[AaPp]\\.?[Mm]\\b)';
// "21:10 FRA → 13:40 SGN (+1)" or "FRA 21:10 → SGN 13:40", with the airports when it names them. The arrival is only looked
// at, so in "21:10 FRA → 06:00 DOH → 19:15 SGN" it is read again as where the next hop starts
const HOP = new RegExp(`(?:\\b([A-Z]{3})\\s+)?\\b${HM}(?:\\s*([A-Z]{3})\\b)?\\s*(?:→|->|–|—|-|to)\\s*(?=(?:([A-Z]{3})\\s+)?${HM}(?:\\s*([A-Z]{3})\\b)?(?:\\s*\\(?\\+\\s*(\\d)\\)?)?)`, 'g');

// { dep, arr, from, to, hops } in minutes of the day, local at each end; arr is null when the line doesn't say when it lands
// at the leg's airport, and the whole is null for a line without a take-off and a landing. hops are the flights on the way
export function flightTimes(line, leg = {}) {
  const all = [...String(line || '').matchAll(HOP)].map((m) => ({ dep: +m[2] * 60 + +m[3], arr: +m[6] * 60 + +m[7], from: m[4] || m[1] || null, to: m[8] || m[5] || null, plus: m[9] != null ? +m[9] : null }));
  if (!all.length) return null;
  const first = Math.max(0, all.findIndex((h) => h.from && h.from === leg.from));
  let last = all.findIndex((h, i) => i >= first && h.to && h.to === leg.to);
  if (last < 0) {
    // Nothing lands at the leg's airport by name: the flight goes as far as one hop starts where the one before landed. It
    // counts as landed when that is the end of the line, and the line doesn't name the leg's airport for a flight still to come
    last = first;
    while (all[last + 1] && all[last].to && all[last + 1].from === all[last].to) last += 1;
    const more = last < all.length - 1 || (all[last].to && String(line).split(/[^A-Z]+/).includes(leg.to));
    if (more) return { dep: all[first].dep, from: all[first].from, arr: null, to: null, hops: [] };
  }
  const hops = all.slice(first, last + 1);
  return { dep: hops[0].dep, from: hops[0].from, arr: hops.at(-1).arr, to: hops.at(-1).to, hops };
}
