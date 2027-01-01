// A trip as a calendar (iCalendar, RFC 5545), for Apple Calendar, Google Calendar and any other calendar app:
// - each stop with nights: an all-day event from the day of arrival to the day of leaving, with the hotel saved
//   for it and the local picks there
// - each flight, ferry and drive: at its times when the chosen flight (or the leg's note) has them, else all day
// - each kept tour or activity that has a date
// - the last day a booked hotel can be cancelled free of charge, where it is saved
// A flight between two airports whose time zones are known is set in UTC (tz.mjs); every other time is "floating": 21:10 is 21:10
// wherever the phone is, which is how tickets give them (local at each airport).
// A trip gets a secret link (calendar_link): calendar apps subscribe to it and pick up changes by themselves.
import { createHash, randomBytes } from 'node:crypto';
import { isWebLink } from './links.mjs';
import { schedule, legs, addDays, stayKey } from './trips.mjs';
import { airport, placeKey } from './geo.mjs';
import { landOf } from './land.mjs';
import { chosenWord } from '../ui/rides.js';   // pure: no screen
import { cancelDay } from '../ui/cancel.js';   // pure too
import { ASK_DATES } from '../ui/note.js';   // pure too
import { ownStay } from '../ui/todo.js';   // pure too
import { stays as tripStays } from './hotels.mjs';
import { plainLetters } from './letters.mjs';
import { zoneOf, utcFrom } from './tz.mjs';
import { flightTimes, clock24, daysOnWay } from '../ui/flightline.js';   // pure: no screen and no imports
import { ridesForAll, rideMinutes } from './transport.mjs';

export const newCalendarToken = () => randomBytes(18).toString('base64url');
export const TOKEN = /^[A-Za-z0-9_-]{20,40}$/;

// Where the server can be reached from outside: PUBLIC_URL, or the domain Railway generated
export function publicBase(env = process.env) {
  if (env.PUBLIC_URL) return String(env.PUBLIC_URL).replace(/\/+$/, '');
  if (env.RAILWAY_PUBLIC_DOMAIN) return `https://${env.RAILWAY_PUBLIC_DOMAIN}`;
  return null;
}

// The links for one trip's calendar: the file, the same address for Apple's "subscribe" (webcal:) and Google's
// "add by URL" page, which adds the subscription to the Google account and so to Android phones
export function calendarLinks(token, env = process.env) {
  const base = publicBase(env);
  if (!base || !token) return null;
  const ics = `${base}/calendar/${token}.ics`;
  const webcal = ics.replace(/^https?:/, 'webcal:');
  // The same token opens the trip as a page to share or print (src/sharepage.mjs)
  return { ics, webcal, google: `https://calendar.google.com/calendar/render?cid=${encodeURIComponent(webcal)}`, page: `${base}/trip/${token}` };
}

// ---- iCalendar text
const esc = (s) => String(s ?? '').replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r\n?|\n/g, '\\n');
// Lines longer than 75 octets go on over the next line, which starts with a space; never inside a character. A control
// character pasted into a name or note is left out: a calendar app can take one for the end of the line
function fold(line) {
  const out = [];
  let cur = '', len = 0;
  for (const ch of line.replace(/(?!\t)\p{Cc}/gu, '')) {
    const n = Buffer.byteLength(ch);
    if (len + n > (out.length ? 74 : 75)) { out.push(cur); cur = ''; len = 0; }
    cur += ch; len += n;
  }
  out.push(cur);
  return out.join('\r\n ');
}
const ymd = (iso) => iso.replace(/-/g, '');
const stamp = (when) => new Date(when || Date.now()).toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z');
const uid = (tripId, what) => `${createHash('sha1').update(`${tripId}|${what}`).digest('hex').slice(0, 20)}@pinroute`;

// "21:10 FRA → 13:40 SGN", "dep 09:30 arr 11:05", "09:30–11:05": the first time is when it leaves, a second one when it arrives
// "(+1)" after the arrival time or its airport says it lands the next day
export function timesIn(s) {
  const t = clock24(s);
  const pair = /\b([01]?\d|2[0-3])[:.h]([0-5]\d)\b(?:\s*[A-Z]{3})?\s*(?:→|->|–|—|-|to|arr(?:ives?)?\.?)\s*(?:[A-Z]{3}\s*)?([01]?\d|2[0-3]|24(?=[:.h]00))[:.h]([0-5]\d)\b(?:\s*[A-Z]{3}\b)?(\s*\(?\+\s*(\d)\)?)?/.exec(t);
  if (pair) return { dep: [Number(pair[1]), Number(pair[2])], arr: [Number(pair[3]) % 24, Number(pair[4])], plus: pair[6] ? Number(pair[6]) : null };
  const one = /\b([01]?\d|2[0-3])[:.]([0-5]\d)\b/.exec(t);
  return one ? { dep: [Number(one[1]), Number(one[2])], arr: null, plus: null } : null;
}
const at = (iso, [h, m]) => `${ymd(iso)}T${String(h).padStart(2, '0')}${String(m).padStart(2, '0')}00`;
const hm = ([h, m]) => `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
const inMin = ([h, m]) => h * 60 + m, hAndM = (min) => [Math.floor(min / 60), min % 60];

// How many days after it leaves a flight (or ride) lands, by the clocks at each end. With both time zones known: the first
// time that clock shows after the take-off. Else each airport's clock is taken from how far east it lies (15° an hour), so
// a flight over the date line can land on the day it left, or the day before; Samoa and Tonga keep Asia's date. Without
// airports (a night train), the next day when the clock went round
function daysOn(h, from, to, date) {
  const zs = [zoneOf(from), zoneOf(to)];
  if (zs[0] && zs[1]) {
    const left = utcFrom(at(date, hAndM(h.dep)), zs[0]);
    let n = -1;
    while (n < 2 && utcFrom(at(addDays(date, n), hAndM(h.arr)), zs[1]) <= left) n += 1;
    return n;
  }
  if (!from || !to) return h.arr <= h.dep ? 1 : 0;
  const east = (a) => (a.lon < -171 ? a.lon + 360 : a.lon), hours = (h.arr - h.dep) / 60 - (east(to) - east(from)) / 15;
  let n = -1;
  while (n < 2 && hours + 24 * n <= 0) n += 1;
  return n;
}
// The day a flight that leaves on `date` lands, over all its hops (flightTimes) for a leg of the trip: a take-off earlier than
// the landing before it waited past midnight, and a "(+1)" counts from the day the first one left, unless the flight
// is already that far on
export function landsOn(date, hops, leg = {}) {
  let day = 0;
  hops.forEach((h, i) => {
    if (i && h.dep < hops[i - 1].arr) day += 1;
    const from = airport(i ? h.from || hops[i - 1].to : leg.from), to = airport(i < hops.length - 1 ? h.to || hops[i + 1].from : leg.to);
    day = h.plus > day ? h.plus : day + daysOn(h, from, to, addDays(date, day));
  });
  return addDays(date, day);
}
// The day a ride that leaves on `date` gets there; `minutes` is how long it takes, where that is known (rideMinutes)
export const rideEnds = (date, t, minutes = null) => (t ? addDays(date, t.plus ?? daysOnWay(inMin(t.dep), t.arr && inMin(t.arr), minutes)) : date);
// When something ends that starts on `day`: at the time given, or `hours` later when only its start is known. Past midnight
// ("22:00–01:00", a night market at 23:30) that is the next day
function endOf(day, { dep, arr, plus }, hours) {
  const same = arr && !plus && String(arr) === String(dep);      // "10:00–10:00" says no end
  const [h, m] = arr && !same ? arr : [dep[0] + hours, dep[1]];
  return at(addDays(day, plus || (h > 23 || h * 60 + m <= dep[0] * 60 + dep[1] ? 1 : 0)), [h % 24, m]);
}

function event(lines, { uid: id, dtstamp, start, end, allDay, summary, location, description, url, geo }) {
  lines.push('BEGIN:VEVENT', `UID:${id}`, `DTSTAMP:${dtstamp}`);
  if (allDay) lines.push(`DTSTART;VALUE=DATE:${ymd(start)}`, `DTEND;VALUE=DATE:${ymd(end || addDays(start, 1))}`, 'TRANSP:TRANSPARENT');
  else lines.push(`DTSTART:${start}`, `DTEND:${end}`);
  lines.push(`SUMMARY:${esc(summary)}`);
  if (location) lines.push(`LOCATION:${esc(location)}`);
  if (geo && Number.isFinite(geo.lat) && Number.isFinite(geo.lon)) lines.push(`GEO:${geo.lat.toFixed(5)};${geo.lon.toFixed(5)}`);
  if (description) lines.push(`DESCRIPTION:${esc(description)}`);
  if (isWebLink(url)) lines.push(`URL:${url}`);
  lines.push('END:VEVENT');
}

const placeLine = (s) => { const c = landOf(s); return c && !String(s.place).toLowerCase().includes(c.toLowerCase()) ? `${s.place}, ${c}` : s.place; };
const money = (n, cur) => (n == null ? '' : `${cur || ''} ${n.toLocaleString('en-GB', Number.isInteger(n) ? {} : { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`.trim());
const airportLine = (code) => { const a = airport(code); return a ? `${a.name}${/airport/i.test(a.name) ? '' : ' Airport'} (${a.code}), ${a.city}` : code; };
// A flight's end on the shared page: the town, and where its airport is another town's, that airport and the town
const plain = (x) => plainLetters(String(x).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase());
function flightEnd(town, code, way) {
  const a = airport(code);
  return !a || plain(town).includes(plain(a.city)) || plain(a.city).includes(plain(town)) ? town : `${a.city} airport (${a.code}), ${way} ${town}`;
}
const MODE = { flight: '✈️', ferry: '⛴️', train: '🚄', road: '🚗' };
// The ride picked for a ground leg says how it really goes: a train picked on a leg Got a Plan drew as a road is a train
const RIDE = { ferry: '⛴️', speedboat: '⛴️', train: '🚄', bus: '🚌', minivan: '🚐', taxi: '🚕', combined: '🚌', drive: '🚗', walk: '🚶', flight: '✈️' };

// A note that names a booking reference (as the planner and add_booked_flight write them, or in the traveller's own words, in
// the languages most of them write): the word for it, or a booking word with a number right after it ("Voucher 55123")
export const REF = new RegExp([
  String.raw`\b(?:confirmation|conf|ref(?:erence)?|pnr|(?:record\s*)?locator|localizador)\b`,
  String.raw`\b(?:booking|reservation|order|ticket|voucher)\s*(?:reference|number|no\b|nr\b|code|id\b|#)`,
  String.raw`(?:buchungs|reservierungs|bestätigungs|bestell|auftrags|ticket|gutschein)-?\s?(?:nummer|code|nr\b|referenz)`,
  String.raw`(?:n[uú]m[eé]ro|n[°º]|c[oó]d(?:igo|e|ice)|r[eé]f[eé]rence|referencia)\s+(?:de|di)\s+(?:la\s+)?(?:r[eé]servation|reserva|prenotazione|confirma|conferma|commande)`,
  // Not a day or a price: "Booking 10-12 May", "Ticket 2027-05-10", "Ticket 35000 IDR"
  String.raw`\b(?:voucher|booking|reservation|order|ticket|code|buchung|bestätigung|reservierung|gutschein|reserva|prenotazione)\s*:?\s*(?!\d{1,2}-\d|\d{4}-\d\d)(?=[a-z-]*\d)[a-z\d-]{5,}\b(?!\s*(?:[€$£¥₩₫₹฿]|(?:eur|usd|gbp|chf|jpy|krw|idr|vnd|lak|khr|mmk|thb|php|inr|lkr|huf|isk|clp|cop|ars|crc|pyg|tzs|ugx|rwf|kes)\b))`,
].join('|'), 'i');

// A link to the traveller's own booking ("…/manage?ref=ABC", "/bookings/ABC", "/confirmation.html"), told by a whole part of
// its path or a name in its query. A tour's or hotel's own page is no such link, also with "reservation" among the words of
// its address or the day of arrival in its query (checkin=), and fellow travellers can use it
const OWN = /[/?&#](?:(?:my|your|view|manage|guest)[-_]?)?(?:ref(?:erence)?|pnr|conf(?:irm(?:ation)?)?|(?:record[-_]?)?locator|res[-_]?id|token|reservations?|reservas?|prenotazion[ei]|bookings?|buchung(?:en)?|manage|(?<=my[-_]?)trips?|itinerar(?:y|ies)|orders?|vouchers?|e-?tickets?)(?:[-_]?(?:ref(?:erence)?|confirmation|id|code|number|no|details?))?(?=[/.=?&#]|$)|\/(?:online-)?check-?in(?=[/.?#]|$)/i;
export const ownLink = (url) => OWN.test(String(url).replace(/^https?:\/\/[^/?#]*/i, ''));

// The events of one trip. picks: { place: [pick] } as saved; stays (the hotels chosen) are read from the trip.
// share: for the shared trip page (sharepage.mjs), which people other than the traveller read: booking references stay out.
// They live in confirmation fields and in the free-text notes on booked legs, hotels and activities ("Booking reference X",
// "Confirmation X", or any other wording), so on the page a booked one shows only "Booked", without its
// note, and without a link that opens the booking itself. A flight there reads town to town instead of by airport codes,
// and on the day of arrival it stands above the stay it leads to.
export function tripEvents(trip, picks = {}, { share = false } = {}) {
  const rows = schedule(trip), list = [];
  const stays = trip.stays || {};
  const marks = trip.marks || {};
  const choices = ridesForAll(trip).choices || {};
  const end = rows.length ? rows.at(-1).depart : trip.start;
  const open = (link, booked) => (link && !(share && booked && ownLink(link)) ? link : null);
  // The day between two stays at one place is in both of them; what is planned for it is still one event
  const listed = new Set(), again = (what, s, name) => { const k = `${what}|${placeKey(s.place)}|${name.toLowerCase()}`; return listed.has(k) || !listed.add(k); };

  for (const s of rows) {
    const hotel = stays[stayKey(s)] || null;
    const here = (picks[s.place] || []).filter((p) => p.status !== 'skip');
    const desc = [
      `Stop ${rows.filter((r) => r.nights && r.i <= s.i).length} of ${rows.filter((r) => r.nights).length} on "${trip.name}": ${s.nights} night${s.nights === 1 ? '' : 's'}.`,   // places passed through are no stops to count, as in the planner
      hotel ? `Hotel: ${hotel.name}${hotel.price != null ? `, ${money(hotel.price, hotel.currency)}` : ''}${hotel.booked ? ' (booked)' : ' (not booked yet)'}${hotel.note && !(share && (hotel.booked || REF.test(hotel.note) || hotel.note.includes(ASK_DATES))) ? `. ${hotel.note}` : ''}${open(hotel.link, hotel.booked) ? `\n${hotel.link}` : ''}` : null,
      here.length ? `Local picks:\n${here.slice(0, 12).map((p) => `• ${p.name}${p.area ? ` (${p.area})` : ''}${p.why && !(share && REF.test(p.why)) ? `: ${p.why}` : ''}`).join('\n')}` : null,
    ].filter(Boolean).join('\n\n');
    if (s.nights) list.push({
      uid: uid(trip.id, `stop|${s.i}|${s.place}`), stop: s.i, allDay: true, start: s.arrive, end: s.depart, sort: `${s.arrive}T00b`,
      summary: `📍 ${s.place}${hotel ? ` · ${hotel.name}` : ''}`,
      location: hotel ? `${hotel.name}, ${placeLine(s)}` : placeLine(s), geo: hotel ? null : s, description: desc, url: open(hotel?.link, hotel?.booked),
    });
    // Kept tours and activities with a date during this stay
    for (const p of here) {
      if (!p.date || p.date < s.arrive || p.date > s.depart || again('pick', s, p.name)) continue;
      const t = timesIn(p.time);
      list.push({
        uid: uid(trip.id, `pick|${s.place}|${p.name.toLowerCase()}`), allDay: !t, start: t ? at(p.date, t.dep) : p.date, end: t ? endOf(p.date, t, 2) : null, sort: t ? `${p.date}T${hm(t.dep)}` : `${p.date}T00`,
        summary: `🎟️ ${p.name}`, location: [p.area, placeLine(s)].filter(Boolean).join(', '),
        description: [share && REF.test(p.why || '') ? null : p.why, p.price_from != null ? (p.price_from > 0 ? `From ${money(p.price_from, p.currency)} each` : 'Free') : null, p.book_url ? `Book${p.partner ? ' (affiliate link · Anzeige)' : ''}: ${p.book_url}` : null, p.source_url && p.source_url !== p.book_url ? `Source: ${p.source_url}` : null].filter(Boolean).join('\n'),
        url: p.book_url || p.source_url || null,
      });
    }
    // Activities saved on the trip (save_activity) with a day during this stay, unless a pick already shows it on that day
    for (const a of Object.values(trip.activities || {})) {
      if (a.place !== s.place || !a.date || a.date < s.arrive || a.date > s.depart) continue;
      if (here.some((p) => p.date === a.date && p.name.toLowerCase() === a.name.toLowerCase()) || again('activity', s, a.name)) continue;
      const t = timesIn(a.time);
      list.push({
        uid: uid(trip.id, `activity|${s.place}|${a.name.toLowerCase()}`), allDay: !t, start: t ? at(a.date, t.dep) : a.date,
        end: t ? endOf(a.date, t, 2) : null, sort: t ? `${a.date}T${hm(t.dep)}` : `${a.date}T00`,
        summary: `🎟️ ${a.name}`, location: placeLine(s),
        description: [a.booked ? `Booked${a.confirmation && !share ? `, confirmation ${a.confirmation}` : ''}` : 'Not booked yet.', a.price != null ? money(a.price, a.currency) : null, share && (a.booked || REF.test(a.note || '')) ? null : a.note, open(a.link, a.booked)].filter(Boolean).join('\n'),
        url: open(a.link, a.booked),
      });
    }
  }

  // The last day a booked hotel can be cancelled free of charge, also one left on old dates: its booking still stands. Only for
  // the traveller: whoever reads the shared page can't cancel it
  for (const st of share || trip.undated ? [] : tripStays(trip)) {
    const b = st.chosen ? { ...st.chosen, checkin: st.checkin, checkout: st.checkout } : st.stale, c = b?.booked && !ownStay(b) ? cancelDay(b, trip.start) : null;
    if (!c) continue;
    list.push({
      uid: uid(trip.id, `cancel|${st.place}|${b.checkin}|${b.checkout}`), allDay: true, start: c.day, end: null, sort: `${c.day}T00`,
      summary: `⏳ Last day to cancel free: ${b.name}`, location: null,
      description: `Free cancellation of ${b.name} in ${st.place} (${b.checkin} to ${b.checkout}) ends on this day, as saved with the booking. Check the exact time with the hotel or the site it was booked on.`,
    });
  }

  let before = null;      // the leg before this one, for the order within a day
  for (const l of legs(trip)) {
    const chosen = choices[l.key] || null, mark = marks[l.key] || {};
    // The flight out leaves on the fare's departure day; the trip itself starts the day it lands
    const day = l.kind === 'out' && trip.ticket?.depart ? trip.ticket.depart : l.kind === 'out' && chosen?.leaves && chosen.leaves < l.date ? chosen.leaves : l.date;
    const line = [chosen?.summary, mark.note].find(timesIn), f = l.mode === 'flight' ? flightTimes(line, l) : null;
    const t = f ? { dep: hAndM(f.dep), arr: f.arr == null ? null : hAndM(f.arr) } : timesIn(line);
    let start = day, fin = null;
    if (t) {
      start = at(day, t.dep);
      if (t.arr) {
        const hops = f ? f.hops : [{ dep: inMin(t.dep), arr: inMin(t.arr), plus: t.plus }];
        const lands = l.mode !== 'flight' ? rideEnds(day, t, rideMinutes(trip, l.key)) : hops.at(-1).plus == null && l.kind === 'out' && trip.ticket?.arrive > day ? trip.ticket.arrive : landsOn(day, hops, l);
        fin = at(lands, t.arr);
      } else {
        const mins = l.mode === 'flight' ? null : rideMinutes(trip, l.key), end = mins && inMin(t.dep) + mins;      // how long the ride takes, when that was saved with it
        fin = end ? at(addDays(day, Math.floor(end / 1440)), hAndM(end % 1440)) : endOf(day, t, l.mode === 'flight' ? 2 : 1);
      }
    }
    // A flight with both airports' time zones known is set in UTC, so it shows at the right moments wherever the calendar is read
    const zf = l.mode === 'flight' && t?.arr ? [zoneOf(airport(l.from)), zoneOf(airport(l.to))] : null;
    const utc = zf && zf[0] && zf[1] && start && fin ? [utcFrom(start, zf[0]), utcFrom(fin, zf[1])] : null;
    if (utc && utc[0] && utc[1]) { start = utc[0]; fin = utc[1]; }
    // Without the zones the times stay as written, and Tokyo 17:00 to Los Angeles 10:00 the same day would end before it
    // starts, which a calendar doesn't take: the end goes to the next time that clock shows
    else if (t?.arr) for (let n = 0; fin <= start; n += 1) fin = at(addDays(day, n), t.arr);
    const fromName = l.mode === 'flight' ? l.from : l.fromName, toName = l.mode === 'flight' ? l.to : l.toName;
    const ride = l.mode !== 'flight' && RIDE[chosen?.ride], free = ['drive', 'walk'].includes(chosen?.ride);
    const what = ride ? chosenWord(l, chosen) : l.mode === 'flight' ? 'Flight' : l.mode === 'ferry' ? 'Ferry' : l.mode === 'train' ? 'Train' : l.selfDrive ? 'Drive' : 'By road';
    const towns = share && l.mode === 'flight';
    const route = towns ? `${flightEnd(l.fromName, l.from, 'from')} → ${flightEnd(l.toName, l.to, 'for')}` : `${fromName} → ${toName}`;
    const summary = `${ride || MODE[l.mode]} ${what} ${route}${t ? ` · ${hm(t.dep)}${t.arr ? `–${hm(t.arr)}` : ''}` : ''}`;
    const desc = [
      towns ? null : l.mode === 'flight' ? `${l.fromName} (${l.from}) → ${l.toName} (${l.to})` : `${l.fromName} → ${l.toName}${l.km ? `, about ${l.km} km` : ''}`,
      chosen ? `${chosen.summary}${chosen.price ? ` · ${money(chosen.price, chosen.currency)}` : ''}` : l.mode === 'flight' ? 'No flight chosen yet.' : null,
      mark.booked ? `Booked${mark.note && !share ? `: ${mark.note}` : ''}` : mark.note && !(share && REF.test(mark.note)) ? mark.note : (l.mode === 'flight' && !(share && !chosen)) || (chosen && !free) ? 'Not booked yet.' : null,   // "No flight chosen yet." says it on the shared page
      t ? (utc && utc[0] && !share ? 'Times in the title are local at each end; the calendar shows it in your own time zone.' : 'Times are local at each end.') : null,
      free ? null : open(chosen?.link, mark.booked),
    ].filter(Boolean).join('\n');
    // Without a time it stands first on its day, unless the leg before it is on that day too: the drive on from a flight
    const sort = t ? `${day}T${hm(t.dep)}` : before?.day === day ? `${before.sort}n` : `${day}T00a`;
    before = { day, sort };
    const stay = share && rows.slice(l.after + 1).find((s) => s.nights);
    if (stay && stay.arrive === day) { const card = list.find((e) => e.stop === stay.i); if (card.sort < sort) card.sort = `${sort}z`; }
    list.push({
      uid: uid(trip.id, `${l.kind}|${l.after}|${l.fromName}|${l.toName}`), allDay: !t, start, end: fin, sort,
      summary, location: l.mode === 'flight' ? airportLine(l.from) : l.fromName, description: desc, url: free ? null : open(chosen?.link, mark.booked),
    });
  }
  list.sort((a, b) => a.sort.localeCompare(b.sort));
  return { events: list, start: trip.start, end };
}

export function tripCalendar(trip, picks = {}) {
  const { events } = tripEvents(trip, picks);
  const dtstamp = stamp(trip.updated);
  const lines = [
    'BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Got a Plan//Trip planner//EN', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH',
    `X-WR-CALNAME:${esc(trip.name)}`, `X-WR-CALDESC:${esc(`Your Got a Plan trip "${trip.name}": where to be when.`)}`,
    'REFRESH-INTERVAL;VALUE=DURATION:PT4H', 'X-PUBLISHED-TTL:PT4H',
  ];
  for (const e of events) event(lines, { ...e, dtstamp });
  lines.push('END:VCALENDAR');
  return `${lines.map(fold).join('\r\n')}\r\n`;
}
