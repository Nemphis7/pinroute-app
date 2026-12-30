// The flights a traveller booked themselves (add_booked_flight): what each costs, and its booking reference. They are told
// one by one or together, with the price at once or later, and sent again to put a time right or to add the reference.
// Two flights of one booking are one return fare: its price stands on the way out (part 'out') and the way home is in it
// (part 'return'). Two tickets have a price each and no part. Pure: nothing is looked up or saved here.
import { refOf, withRef } from '../ui/note.js';
import { headsFor } from '../ui/heads.js';

// The booking references in a note, however they are written: "Booking reference ABC123", "Confirmation abc 123 + DEF456"
const clean = (s) => String(s).toUpperCase().replace(/[^A-Z0-9]/g, '');
const refsOf = (note) => (refOf(note) || '').split(/[+/&]/).map(clean).filter(Boolean);
const holds = (note, ref) => refsOf(note).includes(ref) || String(note || '').split(/[\s,;·]+/).some((w) => clean(w) === ref);
const oneBooking = (a, b) => refsOf(a).some((r) => holds(b, r)) || refsOf(b).some((r) => holds(a, r));

// The same flight sent once more? Its number says so, also with a zero in front, or with a second flight or "operated by"
// added. Without a number on both the line does, when it is said to replace the one saved
const numbers = (line) => (String(line).toUpperCase().match(/\b(?:[A-Z]{2}|[A-Z]\d|\d[A-Z]) ?\d{1,4}\b/g) || []).map((x) => x.replace(' ', '').replace(/^(..)0+(?=\d)/, '$1'));
export function sameFlight(c, line, replace = false) {
  if (!c?.own) return false;
  const a = numbers(c.summary), b = numbers(line), all = (xs, ys) => xs.every((x) => ys.includes(x));
  return a.length && b.length ? all(a, b) || all(b, a) : !replace || c.summary === line;
}

// was: { out, home }, what the trip has for each: { c: the choice ({} when only its mark was filled in), m: its booked mark } or null.
// sent: { out, home }, each { line, same: the flight the trip has for it }, or null when it is not given.
// told: { price, currency } or null; ref: the booking reference told, or null. trip: who travels now.
// Returns { out, home }, each { c, m } to save or null, and `fare`, the price of both when they are one return fare.
export function ownFlights({ trip, was, sent, told = null, ref = null }) {
  const at = new Date().toISOString(), said = ref ? `Booking reference ${ref}` : null, both = !!sent.out && !!sent.home;
  const there = (s) => !!(sent[s] || was[s]?.c.summary);
  // The booking it was: not sent, sent once more, or another flight under the same reference (the airline changed it). What
  // was paid for it stays; for any other flight the price is still to be told
  const kept = (s) => !!was[s] && (!sent[s] || sent[s].same || oneBooking(said, was[s].m?.note));
  const paid = (s) => {
    const { c, m } = was[s] || {};
    return m?.paid ? { heads: c.heads, ...m.paid, typed: s } : c?.price != null && c.part !== 'return' ? { price: c.price, currency: c.currency, heads: c.heads } : null;
  };
  // The two are one return fare, picked in a search or booked. Its price stands on the way out, also when it was told with the
  // way home: under that booking's reference it stays there when the way out is told next
  const pair = was.out?.c.part === 'out' && was.home?.c.part === 'return';
  // What was typed in the planner beside a flight only picked, or none yet, is about the flight told now
  const typed = (s) => !!was[s] && !was[s].c.own, stood = (s) => kept(s) || (!told && typed(s) && !!was[s].m?.paid);
  const cost = { out: stood('out') || (pair && !told && oneBooking(said, was.home.m?.note)) ? paid('out') : null, home: stood('home') ? paid('home') : null };
  const noteNow = (s) => {
    const old = ((kept(s) || typed(s)) && was[s].m?.note) || null;
    return !sent[s] || !said ? old : !old ? said : oneBooking(said, old) ? old : withRef(old, ref, 120);
  };
  const note = { out: noteNow('out'), home: noteNow('home') };

  // One fare or two tickets? With one price told for both, or under one reference, they are one; under two references they
  // are two. With neither, a way home without a price is taken to be in the fare of the way out until it has one of its own
  const fare = pair && !was.home.m?.paid;
  const together = fare && was.home.c.price === 0 && kept('out') && kept('home'), one = oneBooking(note.out, note.home);
  const s = sent.out ? 'out' : 'home', o = s === 'out' ? 'home' : 'out';        // with one sent: it, and the other
  const twice = !!told && [cost[o], pair && paid('out')].some((x) => x && x.price === told.price && x.currency === told.currency);
  const picked = pair && !was[o].c.own;                                         // the other one is still the fare from the search, booked or not
  const joined = !there('out') || !there('home') ? false
    : told && both ? true
    : !one && !together && refsOf(note.out).length && refsOf(note.home).length ? false
    // A price that comes with one flight of a fare is the fare's, and so is the very price it has already: it is told for both
    // ways. A different one is what this flight cost
    : told ? twice || picked || (fare && kept(s) ? s === 'out' || one || together : one && !cost[o])
    : kept('out') && kept('home') ? fare || (one && !(cost.out && cost.home))
    : one || (both ? fare || (!cost.out && !cost.home) : was.out?.c.part === 'out' && (!was.home || was.home.c.part === 'return'));
  if (joined && together && said && !note[o]) note[o] = said;

  // The price told now is for all who travel, or for as many as before when only the reference is new. w: where it stood
  const fresh = (w) => {
    const h = was[w] && paid(w), m = was[w]?.m;
    return { ...told, ...headsFor(trip, { ...told, booked: true, note: said ?? m?.note }, h && { ...h, booked: !!m?.booked, note: m?.note }) };
  };
  const price = joined ? { out: told ? fresh(!cost.out && cost.home ? 'home' : 'out') : cost.out || cost.home } : { out: told && sent.out ? fresh('out') : cost.out, home: told && sent.home ? fresh('home') : cost.home };
  // The way out of a fare becomes another ticket: what the fare cost stays with the flight that is left of it
  if (!joined && fare && sent.out && !cost.out) price.home = paid('out');
  // 0: said to be in the fare; null: only taken to be, until it has a price of its own
  if (joined) price.home = { price: (told && both) || one || (fare && kept('home') && was.home.c.price === 0) ? 0 : null, currency: price.out?.currency, heads: price.out?.heads };

  const saved = (x) => {
    if (!there(x)) return null;
    const w = was[x], f = sent[x], p = price[x], stays = p?.typed === x;           // typed in the planner: it stays on the mark
    const { part: _p, ...c } = f ? { ...(f.same && w.c), summary: f.line, link: null, source: 'Your booking', own: true, at } : w.c;
    Object.assign(c, stays ? { price: w.c.price ?? null, currency: w.c.currency || p.currency, heads: w.c.heads } : { price: p?.price ?? null, currency: p?.currency || w?.c.currency || told?.currency || 'EUR', heads: p?.heads });
    const { paid: typed, ...m } = { ...((!f || f.same || stays) && w.m), ...(f && { booked: true, at }), note: note[x] };
    return { c: { ...c, ...(joined ? { part: x === 'out' ? 'out' : 'return' } : x === 'out' && !there('home') && { part: 'out' }) }, m: f || w.m ? { ...m, ...(stays && { paid: typed }) } : null };
  };
  return { out: saved('out'), home: saved('home'), fare: joined ? price.out : null };
}
