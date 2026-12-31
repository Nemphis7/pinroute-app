// Where to stay, as photos to tap: the areas suggested for a place and the hotels found there, in the chat (under the
// card's map) and at the stop in the planner. A tap picks one and shows at once, a second tap takes it back; the
// assistant hears it with the next message. What each is close to is counted from what they said they want to see.
import { Check, Plus, BedDouble } from 'lucide';
import { waiting } from './core.js';
import { h, icon, money, nightsTxt } from './dom.js';
import { picture, creditsFor } from './photo.js';
import { sightsNear } from './town.js';

let C = null;                  // the planner's hooks: { view, render, save, open(stop), find(stay) }
export const initWhere = (ctx) => { C = ctx; };

// Taps show at once and are saved one after the other; only the last one of a quick row is sent, and nothing when it is
// what is saved already. A look at the server that set off before the save can answer after it: the tap stands a moment longer.
const pend = new Map();        // 'area|Paris' or a stay's key → { name: tapped, or null, done: when it was saved }
const STANDS = 3000;
let line = Promise.resolve();
function pick(key, name, saved, send) {
  const mine = { name, done: 0 }, on = () => pend.get(key) === mine;
  pend.set(key, mine);
  C.render();
  line = line.then(() => (!on() || saved() === name ? true : send())).catch(() => null).then((ok) => {
    if (!on()) return;
    if (ok) mine.done = Date.now(); else pend.delete(key);
    C.render();
  });
}
function over(key, saved) {
  const tap = pend.get(key);
  if (tap?.done && Date.now() - tap.done > STANDS) pend.delete(key);
  return pend.has(key) ? tap.name : saved;
}
const stayNow = (st) => C.view().stays?.find((x) => x.key === st.key) || st;

export const areaPicked = (st) => over(`area|${C.view().trip.id}|${st.place}`, st.areas?.pick || null);
export function pickArea(st, name) {
  const next = areaPicked(st) === name ? null : name, { id, undated } = C.view().trip;
  pick(`area|${id}|${st.place}`, next, () => stayNow(st).areas?.pick || null, () => C.save('set_hotel_prefs', { trip_id: id, place: st.place, area: next },
    next ? `the traveller wants to stay in ${next} in ${st.place}${undated ? '; hotels there can be found once the trip has dates' : ': find hotels there for the dates and save the best with save_stay_options, each with its photo and position'}.` : `the traveller took back the area to stay in ${st.place}.`));
}
export const hotelPicked = (st) => over(`${C.view().trip.id}|${st.key}`, st.chosen?.name || null);
// Picked, not booked: the booking happens on the hotel's page
export const optionArgs = (st, o) => ({ stay_key: st.key, name: o.name, ...(o.price != null && { price: o.price, currency: o.currency }), ...(o.link && { link: o.link }), source: 'Booking.com', ...(o.meals && { meals: o.meals }), ...(o.note && { note: o.note }) });
function pickHotel(st, o) {
  const next = hotelPicked(st) === o.name ? null : o.name, id = C.view().trip.id;
  // The only record of a hotel named in the chat is the choice itself: a tap opens it rather than losing it
  if (!next && !st.options?.some((x) => x.name === o.name)) return C.open(st.stop);
  pick(`${id}|${st.key}`, next, () => stayNow(st).chosen?.name || null, () => (next ? C.save('choose_stay', { trip_id: id, ...optionArgs(st, o) }, `the traveller picked ${o.name} in ${st.place} on the photos in the chat. It is not booked yet.`)
    : C.save('clear_stay', { trip_id: id, stay_key: st.key }, `the traveller took back ${o.name} in ${st.place}.`)));
}

// The hotels to show for a stay: the ones found, and the one chosen where it is not among them. On its own it needs a
// photo or a position to be worth a row; beside others it always shows, or the row would hide what they picked
export const hotelsOf = (st) => { const c = st?.chosen, list = st?.options || []; return c && (list.length || c.photo || Number.isFinite(c.lat)) && !list.some((o) => o.name === c.name) ? [c, ...list] : list; };
const at = (q) => (Number.isFinite(q?.lat) && Number.isFinite(q?.lon) ? [q.lon, q.lat] : null);
// "6 of your 9 sights nearby" (about a 20 minute walk), once they said what they want to see and it is on the map
export function nearText(st, q) {
  const n = sightsNear(at(q), C.view().picks?.[st.place]);
  return n && n.near ? `${n.near} of your ${n.of} sight${n.of === 1 ? '' : 's'} nearby` : null;
}
const near = (a, b) => a && b && { name: a.name, lonlat: at(a), ...b };
// On the map: the areas or the hotels, numbered as their photos, over what they want to see
export const areaPins = (st) => (st.areas?.list || []).map((a, i) => near(a, { n: i + 1, want: areaPicked(st) === a.name, label: true }));
export const hotelPins = (st) => hotelsOf(st).map((o, i) => near(o, { n: i + 1, want: hotelPicked(st) === o.name, stay: true })).filter((p) => p.lonlat);

const pic = (st, q, kind) => ({ name: q.name, lat: q.lat, lon: q.lon, hint: st.place, kind: 'place', ...(kind === 'hotel' && { photo: q.photo }) });
// A hotel's photo comes with it; one without a photo is not looked up, as another place could bear its name
const photo = (st, q, kind, onPhoto) => picture(kind === 'hotel' && !q.photo ? { name: '' } : pic(st, q, kind), { onPhoto });

// The step after picking an area, right where the pick was: it asks the assistant for hotels there. Quieter once hotels
// are on screen, whose own button is Choose. Without dates there is nothing to search
export function findHotels(st) {
  const area = areaPicked(st), busy = !!waiting[`stay|${st.key}`];
  if (!area || st.chosen || C.view().trip.undated) return null;
  return h('div', { class: 'acts find-hotels' }, h('button', { class: st.options?.length ? null : 'primary', id: `find-${st.stop}`, disabled: busy, onclick: () => C.find(stayNow(st)) }, icon(BedDouble), busy ? `Looking for hotels in ${area}…` : `Find hotels in ${area}`));
}

// One row, built once per stay and list; after that only which one is picked changes
const rows = {};
export function whereRow(st, kind, where = 'card') {
  const V = C.view(), list = kind === 'area' ? st.areas?.list || [] : hotelsOf(st);
  if (!list.length) return null;
  const key = JSON.stringify([V.trip.id, st.key, kind, list.map((q) => [q.name, q.why, q.price, q.score, q.area, q.photo, q.lat, q.lon, nearText(st, q)])]), id = `${where}|${kind}`;
  if (rows[id]?.key !== key) rows[id] = build(st, list, kind, key);
  rows[id].sync(st);
  return rows[id].el;
}
function build(st, list, kind, key) {
  const title = h('b'), count = h('span', { class: 'small', 'aria-live': 'polite' }), credits = h('div');
  const credit = () => credits.replaceChildren(...[kind === 'area' ? creditsFor(list.map((q) => pic(st, q, kind)), false) : null].filter(Boolean));
  const tiles = list.map((q, i) => {
    const ok = h('span', { class: 'see-ok', 'aria-hidden': 'true' });
    const facts = kind === 'hotel' ? [q.price != null ? `${money(q.price, q.currency)} for ${nightsTxt(st.nights)}` : null, q.score != null ? `rated\u00a0${q.score.toFixed(1)}` : null].filter(Boolean).join(' · ') : q.why;
    const el = h('button', { class: 'see wide', 'aria-label': [kind === 'area' ? `Stay in ${q.name}` : `Pick ${q.name}`, facts, q.area, nearText(st, q)].filter(Boolean).join(', '), title: q.why || q.note || null, onclick: () => (kind === 'area' ? pickArea(stayNow(st), q.name) : pickHotel(stayNow(st), q)) },
      h('span', { class: 'see-pic' }, photo(st, q, kind, () => queueMicrotask(credit)), h('span', { class: 'see-no', 'aria-hidden': 'true', text: String(i + 1) }), ok),
      h('span', { class: 'see-t' }, h('b', { text: q.name }), facts ? h('span', { class: 'small why', text: facts }) : null, kind === 'hotel' && q.area ? h('span', { class: 'small', text: q.area }) : null, nearText(st, q) ? h('span', { class: 'small', text: nearText(st, q) }) : null));
    return { name: q.name, el, ok, on: null };
  });
  const el = h('section', { class: 'see-in', 'aria-label': kind === 'area' ? `Areas to stay in ${st.place}` : `Hotels in ${st.place}` }, h('div', { class: 'see-head' }, title, count), h('div', { class: 'see-row' }, tiles.map((t) => t.el)), credits);
  const sync = (s) => {
    const on = kind === 'area' ? areaPicked(s) : hotelPicked(s);
    title.textContent = kind === 'area' ? (on ? `You're staying in ${on}` : `Which part of ${s.place} do you like?`) : on ? `Your hotel in ${s.place}` : `Which hotel in ${s.place} do you like?`;
    count.textContent = on ? (kind === 'area' ? 'Picked' : 'Picked, not booked yet') : 'Tap one';
    for (const t of tiles) {
      const yes = t.name === on;
      if (t.on === yes) continue;
      t.on = yes;
      t.el.setAttribute('aria-pressed', String(yes));
      t.ok.replaceChildren(icon(yes ? Check : Plus));
    }
  };
  return { key, el, sync };
}
