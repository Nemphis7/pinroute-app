// What a trip costs: the flights, ferries and buses, hotels and activities picked or booked, added up per currency and,
// in more than one, as one sum in the budget's currency (at fixed approximate rates, so it says "about"), per person,
// what is booked already and what still has no price because nothing is picked yet. Worked out from the trip view, so it
// follows every change.
import { z } from 'zod';
import { webLink } from './links.mjs';
import { DATE, CURRENCY, fail } from './fields.mjs';
import { schedule, stopsNamed, noStopAt, addDays } from './trips.mjs';
import { ownStay } from '../ui/todo.js';   // pure: no screen
import { headsFor, otherHeads } from '../ui/heads.js';   // pure too
import { ticketsOf, movedPick, slotAt } from '../ui/days.js';   // pure too
import RATES from './data/rates.json' with { type: 'json' };

// A sum in another currency, in the budget's, at the fixed approximate rates in data/rates.json (nothing is fetched);
// null when either currency isn't among them
export function convert(amount, from, to) {
  const a = RATES.perEuro[String(from).toUpperCase()], b = RATES.perEuro[String(to).toUpperCase()];
  return a && b ? (amount / a) * b : null;
}

// Every list of a trip has an end, as all of it is sent with each view
const MAX_ACTIVITIES = 100;
// An activity is kept per trip by its place and name, so the same tour on two trips is booked on each
export const activityKey = (place, name) => `${place}|${String(name).trim().toLowerCase()}`;

// The activities saved for the stops on the route now (one for a place no longer on it stays saved, out of sight).
// One dated for a day that is no longer during its stay, because the trip's dates or nights moved, carries `moved`:
// the stay's new dates and `to`, the day to move it to, so the planner and Claude can offer it in one tap (the
// calendar leaves it out until then). A place visited twice: the visit it was saved for, else the one nearest the old day.
const dayNo = (iso) => Math.round(Date.parse(`${iso}T00:00:00Z`) / 864e5);
// Which day of its stay an activity is on, counted from the day of arriving (0), and which visit of the place (0 the
// first); kept with the activity, so both are still known after the dates moved. `at`: the place's stays, in route order
export function dayOfStay(at, date) {
  const visit = at.findIndex((r) => r.arrive <= date && date <= r.depart);
  return visit < 0 ? null : { nth: dayNo(date) - dayNo(at[visit].arrive), visit };
}
// The day to move it to: the same day of the stay as before (the 3rd day stays the 3rd day). Without one saved, or in
// a stay now too short for it: the nearest whole day (not the day of arriving or leaving when the stay has two nights or more)
export function newDay(a, stay) {
  const { arrive, depart } = stay, n = dayNo(depart) - dayNo(arrive);
  if (Number.isInteger(a.nth) && a.nth >= 0 && a.nth <= n) return addDays(arrive, a.nth);
  const lo = n >= 2 ? addDays(arrive, 1) : arrive, hi = n >= 2 ? addDays(depart, -1) : depart;
  return Number.isInteger(a.nth) ? hi : a.date < lo ? lo : a.date > hi ? hi : a.date;
}
export function outings(trip) {
  const rows = schedule(trip);
  const places = new Set(rows.map((s) => s.place));
  const movedFor = (a) => {
    if (!a.date) return null;
    const at = rows.filter((s) => s.place === a.place && s.nights > 0);
    if (!at.length || at.some((s) => s.arrive <= a.date && a.date <= s.depart)) return null;
    const far = (s) => (a.date < s.arrive ? dayNo(s.arrive) - dayNo(a.date) : dayNo(a.date) - dayNo(s.depart));
    const stay = (Number.isInteger(a.visit) && at[a.visit]) || at.reduce((best, s) => (far(s) < far(best) ? s : best));
    return { arrive: stay.arrive, depart: stay.depart, to: newDay(a, stay) };
  };
  // Still during its stay, but the stay now starts on another day (a night added or taken out earlier on the route),
  // so it sits on another day of the stay than it was saved for: `shifted` carries the day that puts it back, for one
  // tap. Not for one marked booked (its day is the provider's), and saving it again on its day settles it.
  const shiftedFor = (a) => {
    if (!a.date || a.booked || !Number.isInteger(a.nth)) return null;
    const stay = rows.find((s) => s.place === a.place && s.nights > 0 && s.arrive <= a.date && a.date <= s.depart);
    const now = stay ? dayNo(a.date) - dayNo(stay.arrive) : null;
    if (now == null || now === a.nth || a.nth > stay.nights) return null;
    // At a place visited twice, a day that slid into the other visit is left alone: the day it was saved for is not in this stay
    const visits = rows.filter((s) => s.place === a.place && s.nights > 0);
    if (Number.isInteger(a.visit) && visits[a.visit] && visits[a.visit] !== stay) return null;
    return { arrive: stay.arrive, depart: stay.depart, was: a.nth + 1, now: now + 1, to: addDays(stay.arrive, a.nth) };
  };
  return Object.entries(trip.activities || {})
    .filter(([, a]) => places.has(a.place))
    .map(([key, a]) => { const moved = movedFor(a); return { key, ...a, moved, shifted: moved ? null : shiftedFor(a) }; })
    .sort((a, b) => String(a.date || '9999').localeCompare(String(b.date || '9999')) || a.name.localeCompare(b.name));
}

const money = (n, c) => `${c} ${Math.round(n).toLocaleString('en-GB')}`;

// view: the trip view's legs, stays and outings; adults; target: the trip's budget and its currency, if one was set;
// usual: the currency they most likely think in, while nothing is priced
export function tripBudget({ legs = [], stays = [], outings: acts = [], adults = 1, target = null, targetCurrency = null, usual = 'EUR' }) {
  const lines = [];
  // A price found for another number of travellers than the trip has now says for how many (`heads`)
  const forOther = (x) => (x?.price > 0 && otherHeads(x, adults) ? { heads: x.heads } : {});
  // A return fare is one price, on the flight out. What was paid typed on the flight home instead, or the same sum on both, is that price.
  // Only for a flight home known to be in the fare (price 0): one booked by itself has no price, and its own cost
  const half = (part) => legs.find((l) => (l.chosen || l.stale)?.part === part), there = half('out'), back = half('return');
  const once = there && back?.paid && (back.chosen || back.stale).price === 0 && (!there.paid || (there.paid.price === back.paid.price && there.paid.currency === back.paid.currency));
  for (const l of legs) {
    const c = l.chosen || l.stale, paid = once && l === there ? back.paid : once && l === back ? null : l.paid, moved = !l.chosen && !!l.stale;
    const inFare = !paid && c?.part === 'return';                 // the flight home of a return fare: priced on the way out
    const byCar = !!l.selfDrive && !c && !paid;                    // they drive: nothing to book or to price
    const price = paid ? paid.price : c ? c.price : null;
    lines.push({
      kind: l.mode === 'flight' ? 'flight' : 'transfer', key: l.key, date: l.leaves || l.date,
      label: l.mode === 'flight' ? `${l.from} → ${l.to}` : `${l.fromName} → ${l.toName}`,
      price: inFare ? null : price ?? null, currency: (paid ? paid.currency : c?.currency) || null, inFare, ...(byCar && { byCar }),
      state: l.booked || (moved && l.stale.booked) ? 'booked' : c || l.selfDrive ? 'chosen' : 'open', ...(moved && { moved: true }), ...(!inFare && forOther(paid || c)),
    });
  }
  for (const s of stays) {
    const c = s.chosen || s.stale, moved = !s.chosen && !!s.stale;
    lines.push({ kind: 'hotel', key: s.key, stop: s.stop, date: s.checkin, label: c ? `${c.name}, ${s.place}` : s.place,
      price: c?.price ?? null, currency: c?.currency || null, inFare: false, state: c?.booked ? 'booked' : c ? 'chosen' : 'open', ...(moved && { moved: true }), ...(ownStay(c) && { own: true }), ...forOther(c) });
  }
  for (const a of acts) {
    lines.push({ kind: 'activity', key: a.key, date: a.date || null, label: `${a.name}, ${a.place}`,
      price: a.price ?? null, currency: a.currency || null, inFare: false, state: a.booked ? 'booked' : 'chosen', ...forOther(a) });
  }
  const by = new Map();
  for (const x of lines) {
    if (x.price == null || !x.currency) continue;
    const t = by.get(x.currency) || { currency: x.currency, total: 0, booked: 0, flights: 0, transfers: 0, hotels: 0, activities: 0 };
    t.total += x.price;
    if (x.state === 'booked') t.booked += x.price;
    t[{ flight: 'flights', transfer: 'transfers', hotel: 'hotels', activity: 'activities' }[x.kind]] += x.price;
    by.set(x.currency, t);
  }
  const n = Math.max(1, adults || 1);
  const priced = (c) => lines.filter((x) => x.currency === c && x.price != null).length;
  // Something free in another currency makes the trip no mixed one
  const paid = [...by.values()].filter((t) => t.total > 0);
  const totals = (paid.length ? paid : [...by.values()].slice(0, 1)).sort((a, b) => (b.currency === 'EUR') - (a.currency === 'EUR') || priced(b.currency) - priced(a.currency))
    .map((t) => ({ ...t, perPerson: Math.round((t.total / n) * 100) / 100, toPay: t.total - t.booked }));
  const count = (kind, pred) => lines.filter((x) => x.kind === kind && pred(x)).length;
  const open = {
    flights: count('flight', (x) => x.state === 'open'),
    transfers: count('transfer', (x) => x.state === 'open'),
    hotels: count('hotel', (x) => x.state === 'open'),
  };
  // Picked but without a price: the total leaves them out, so it says how many
  const unpriced = lines.filter((x) => x.state !== 'open' && x.price == null && !x.inFare && !x.byCar && !x.own).length;
  // The budget is in the currency it was set in; without one, in the currency most of the trip is priced in (euros on a tie)
  const rated = totals.filter((t) => RATES.perEuro[t.currency]);
  const dominant = [...(rated.length ? rated : totals)].sort((a, b) => priced(b.currency) - priced(a.currency) || (b.currency === 'EUR') - (a.currency === 'EUR'))[0]?.currency || usual;
  const currency = (targetCurrency || dominant).toUpperCase();
  // Costs in other currencies count at approximate rates, so "left" is then "about"; one in a currency without a rate is named, not counted
  let spent = 0;
  const converted = [], uncounted = [];
  for (const t of totals) {
    if (t.currency === currency) { spent += t.total; continue; }
    const v = convert(t.total, t.currency, currency);
    if (v == null) uncounted.push({ currency: t.currency, total: t.total });
    else { spent += v; converted.push({ currency: t.currency, total: t.total, value: Math.round(v) }); }
  }
  // What is left goes with the total as it is shown, in whole amounts: the two add up to the budget
  const goal = target ? { amount: target, currency, left: target - Math.round(spent), over: Math.round(spent) > target, ...(converted.length && { approx: true, converted, ratesOf: RATES.asOf }), ...(uncounted.length && { uncounted }) } : null;
  // Prices in several currencies as one sum, the same way: `approx` when some of it is converted, `uncounted` beside it
  const sum = totals.length > 1 && uncounted.length < totals.length ? { currency, total: Math.round(spent), perPerson: Math.round(spent / n), ...(converted.length && { approx: true }), ...(uncounted.length && { uncounted }) } : null;
  return { adults: n, totals, ...(sum && { sum }), lines, open, unpriced, currency, target: goal };
}

// One line for Claude: "Cost so far: EUR 2,340 (EUR 1,170 per person), EUR 1,800 of it booked. No price yet: 2 hotels."
export function budgetLine(b) {
  if (!b) return '';
  const other = b.lines.filter((x) => x.heads).length, shared = b.adults > 1 && !other;      // a price for another number of travellers is no share of what each one pays
  const parts = b.totals.map((t) => `${money(t.total, t.currency)}${shared ? ` (${money(t.perPerson, t.currency)} per person)` : ''}${t.booked ? `, ${money(t.booked, t.currency)} of it booked` : ''}`);
  const open = [b.open.flights && `${b.open.flights} flight${b.open.flights === 1 ? '' : 's'}`, b.open.transfers && `${b.open.transfers} transfer${b.open.transfers === 1 ? '' : 's'}`,
    b.open.hotels && `${b.open.hotels} hotel${b.open.hotels === 1 ? '' : 's'}`].filter(Boolean);
  const g = b.target, about = g?.approx ? 'about ' : '', s = b.sum;
  const inAll = s?.approx ? `, about ${money(s.total, s.currency)} in all${shared ? ` (${money(s.perPerson, s.currency)} per person)` : ''} at fixed approximate rates${s.uncounted ? `, without ${s.uncounted.map((c) => money(c.total, c.currency)).join(' and ')} (no rate)` : ''}` : '';
  // A cost without a rate is missing from it, so what is left isn't known: only what is spent at least
  const left = g && (g.over ? `${about}${money(-g.left, g.currency)} over` : g.uncounted ? `at least ${about}${money(g.amount - g.left, g.currency)} of it spent` : `${about}${money(g.left, g.currency)} left`);
  const goal = g ? ` Budget ${money(g.amount, g.currency)}: ${left}${g.approx ? ` (${g.converted.map((c) => `${money(c.total, c.currency)} counted as about ${money(c.value, g.currency)}`).join(', ')}, at fixed approximate rates)` : ''}${g.uncounted ? `; not counted, no rate for: ${g.uncounted.map((c) => money(c.total, c.currency)).join(', ')}` : ''}.` : '';
  if (!parts.length) return '';                                   // nothing priced yet: nothing worth a line
  return ` Cost so far: ${parts.join(' + ')}${inAll}.${other ? ` ${other} of these prices ${other === 1 ? 'is' : 'are'} for another number of travellers than ${b.adults}.` : ''}${open.length ? ` Not picked yet: ${open.join(', ')}.` : ''}${b.unpriced ? ` ${b.unpriced} pick${b.unpriced === 1 ? ' has' : 's have'} no price.` : ''}${goal}`;
}

// Activities on a trip: a tour or ticket the traveller plans or booked at a stop, with its day, price and confirmation
export function registerActivityTools(server, { owner, store, mine, noTrip, viewResult }) {
  server.registerTool('save_activity', {
    title: 'Save an activity on a trip',
    description: 'Saves a tour, ticket or activity the traveller plans or booked at one stop of a trip, with its day, time, total price and booking link, and whether it is booked with its confirmation number. '
      + 'It counts in the trip\'s cost and shows in the planner\'s budget and bookings; a dated one goes in the trip\'s calendar. The same place and name updates the one saved before. Booking itself happens on the activity\'s own site.',
    inputSchema: {
      trip_id: z.string().max(40).describe('Trip id from create_trip or list_trips'),
      place: z.string().min(1).max(80).describe('The stop\'s place, as the trip names it'),
      name: z.string().min(1).max(120).describe('Name of the tour, ticket or activity; the same place and name updates the one saved before'),
      date: DATE.optional().describe('The day, during the stay at that place'),
      time: z.string().regex(/^\d{1,2}:\d{2}$/, 'a time as HH:MM').optional().describe('Start time as HH:MM, local time'),
      price: z.number().nonnegative().max(1e9).nullable().optional().describe('Total for all travellers; null takes out the price saved before'),
      currency: CURRENCY.optional().describe('The 3-letter currency code the price is in, such as EUR or USD; required when price is given'),
      link: webLink().optional().describe('Web address of the page where it is booked'),
      booked: z.boolean().optional().describe('True once it is booked; left out, it keeps what was saved, or not booked'),
      confirmation: z.string().max(60).optional().describe('The booking or confirmation number; an empty one takes out the one saved before'),
      note: z.string().max(120).optional().describe('A short note, e.g. meeting point or what to bring'),
    },
    annotations: { title: 'Save an activity on a trip', readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
  }, mine(async ({ trip_id, place, name, date, time, price, currency, link, booked, confirmation, note }) => {
    const t = store.getTrip(owner, trip_id);
    if (!t) return noTrip(trip_id);
    const rows = schedule(t), at = stopsNamed(rows, place);   // saved under the stop's own spelling, whichever way it was typed
    if (!at.length) return fail(noStopAt(t, place));
    if (price != null && !currency) return fail('Give the currency with the price.');
    if (date && !at.some((s) => s.arrive <= date && date <= s.depart)) return fail(t.undated ? `This trip has no dates yet, so ${at[0].place} has no day ${date}: leave date out, or set the trip's first day with update_trip (start) first.` : `${date} is not during the stay at ${at[0].place} (${at.map((s) => `${s.arrive} to ${s.depart}`).join(', ')}).`);
    const key = activityKey(at[0].place, name);
    const all = Object.values(t.activities || {}), over = all.length + 1 - MAX_ACTIVITIES;
    if (over > 0 && !t.activities?.[key]) {
      const off = all.filter((x) => !rows.some((s) => s.place === x.place)).map((x) => `${x.name} (${x.place}${x.booked ? ', booked' : ''})`);
      return fail(`"${t.name}" has ${all.length} activities saved, and a trip keeps up to ${MAX_ACTIVITIES}. Remove ${over === 1 ? 'one that is' : `${over} that are`} no longer planned with clear_activity, then save this one.${off.length ? ` Saved for places no longer on the route, so the planner doesn't show them: ${off.slice(0, 8).join(', ')}${off.length > 8 ? ` and ${off.length - 8} more` : ''}.` : ''}`);
    }
    const was = t.activities?.[key] || {};
    const a = {
      place: at[0].place, name: name.trim(), date: date ?? was.date ?? null, time: time ?? was.time ?? null,
      price: price === undefined ? was.price ?? null : price, currency: price === null ? null : currency ? currency.toUpperCase() : was.currency ?? null, link: link ?? was.link ?? null,
      booked: booked ?? was.booked ?? false, confirmation: String(confirmation ?? was.confirmation ?? '').trim() || null, note: note ?? was.note ?? null, at: new Date().toISOString(),
    };
    Object.assign(a, headsFor(t, a, was.at ? was : null, price == null));   // no price given: the one saved before, for as many as then
    // when it was first saved and, once it changed its day, where it was before (movedPick): what was found meanwhile, and what
    // was laid out around it, stays where the traveller saw it (ui/days.js)
    const on = (x) => ({ date: x.date, slot: slotAt(x.time), was: x.was, status: 'keep' }), moved = was.at ? movedPick(on({ ...a, was: was.was }), on(was), a.at, store.getPicks(owner, a.place)) : {};
    Object.assign(a, { found: was.found || was.at || a.at, ...(moved.was && { was: moved.was }) });
    // the day of the stay it is on, counted from its day while that is in a stay (so a tour saved before days of the
    // stay were kept gets one on its next save); once the dates moved it out, what was saved with it
    const nth = (a.date && dayOfStay(at.filter((s) => s.nights > 0), a.date)) || (Number.isInteger(was.nth) ? { nth: was.nth, visit: was.visit } : null);
    if (nth) Object.assign(a, { nth: nth.nth, ...(Number.isInteger(nth.visit) && { visit: nth.visit }) });
    const saved = store.putTrip(owner, { ...t, activities: { ...(t.activities || {}), [key]: a } });
    // An idea on the cards that they have this ticket for is one they want
    const picks = store.getPicks(owner, a.place), own = ticketsOf(picks, [a]), idea = picks.find((p) => !p.status && own.has(p.name));
    if (idea) store.choosePicks(owner, a.place, [{ name: idea.name, status: 'keep' }]);
    return viewResult(saved, `Saved ${a.name} in ${a.place}${a.date ? ` on ${t.undated ? `Day ${dayNo(a.date) - dayNo(t.start) + 1}` : a.date}${a.time ? ` at ${a.time}` : ''}` : ''}${a.price != null ? ` (${a.currency} ${a.price})` : ''}${a.booked ? `, booked${a.confirmation ? `, confirmation ${a.confirmation}` : ''}` : ''}.`);
  }));

  server.registerTool('clear_activity', {
    title: 'Remove an activity from a trip',
    description: 'Removes an activity saved on a trip with save_activity, by its place and name. It does not cancel any booking.',
    inputSchema: { trip_id: z.string().max(40).describe('Trip id from create_trip or list_trips'), place: z.string().min(1).max(80).describe('The stop\'s place the activity was saved under'), name: z.string().min(1).max(120).describe('Name of the activity, as saved with save_activity') },
    annotations: { title: 'Remove an activity from a trip', readOnlyHint: false, destructiveHint: true, openWorldHint: false },
  }, mine(async ({ trip_id, place, name }) => {
    const t = store.getTrip(owner, trip_id);
    if (!t) return noTrip(trip_id);
    // also one saved for a place no longer on the route
    const all = t.activities || {}, there = stopsNamed([...t.stops, ...Object.values(all)], place);
    const key = Object.keys(all).find((k) => there.includes(all[k]) && all[k].name.toLowerCase() === name.trim().toLowerCase());
    if (!key) return fail(`No activity "${name}" is saved for ${place} on this trip.`);
    const { [key]: gone, ...rest } = t.activities;
    return viewResult(store.putTrip(owner, { ...t, activities: rest }), `Removed ${gone.name} from ${gone.place}.${gone.booked ? ' It was marked booked: cancel it with the activity\'s site if needed.' : ''}`);
  }));
}
