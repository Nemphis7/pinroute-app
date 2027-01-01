// The traveller's trip in a few taps, asked once and inline (never a screen of its own): how they get there and around,
// stay in one place or travel around, how fast (once they travel around), what they want to do and the price level of
// the places to stay. It arrives filled in when the chat or the new-trip draft already said it. The
// interests steer which things to do Claude looks for; food comes after, around the days, with how the traveller eats.
import { Compass, Utensils, Check } from 'lucide';
import { h, icon } from './dom.js';

export const THINGS = ['Culture', 'Nature', 'Beaches', 'Hiking', 'Cities', 'Food', 'Nightlife', 'Markets', 'Relaxing'];
export const DIETS = ['Vegetarian', 'Vegan', 'Halal', 'Kosher', 'Gluten-free', 'Dairy-free', 'Pescatarian'];
const lc = (s) => String(s || '').toLowerCase();
const has = (list, w) => (list || []).some((x) => lc(x) === lc(w));
const toggle = (list, w) => (has(list, w) ? (list || []).filter((x) => lc(x) !== lc(w)) : [...(list || []), w]);

let C = null;              // { view, save, render, askEat, setPrice }
export const initTaste = (ctx) => { C = ctx; };
// Per trip, for this visit: whether the card was opened, was skipped, and what was just tapped (shown at once, before
// the server has answered)
const mem = {};
const of = () => { const id = C.view().trip.id; return mem[id] || (mem[id] = { open: false, skipped: false, over: {} }); };
const cur = (t, m) => ({ ...t, ...m.over });
const slug = (w) => lc(w).replace(/[^a-z0-9]+/g, '-');

const chip = (id, label, on, onclick) => h('button', { id, class: 'chip', 'aria-pressed': String(!!on), onclick }, label);
// A tap shows at once, then saves; the chips stay tappable meanwhile
async function setTrip(patch, open = true) {
  const m = of(); if (open) m.open = true;
  Object.assign(m.over, patch);
  C.render();
  // null clears: the server's word for that is "none"
  const arg = { there: 'getting_there', around: 'getting_around' };
  await C.save('update_trip', { trip_id: C.view().trip.id, ...Object.fromEntries(Object.entries(patch).map(([k, v]) => [arg[k] || k, v === null ? 'none' : v])) });
  for (const k of Object.keys(patch)) if (m.over[k] === patch[k]) delete m.over[k];
  C.render();
}

// The words the traveller already gave stay among the chips, even when they are not in the usual list
const all = (base, picked) => [...base, ...(picked || []).filter((w) => !has(base, w))];

// How they travel: getting there (the first and last legs) and getting around (the legs between the places they stay).
// The server turns every leg that way at once; a leg can still be changed on its own.
const THERE = [['fly', 'Fly'], ['car', 'Car'], ['train', 'Train or bus']];
const AROUND = [['car', 'Car'], ['public', 'Public transport']];
const PRICES = [['budget', 'Budget'], ['mid', 'Mid-range'], ['luxury', 'Luxury']];
const PACES = [['relaxed', 'Take it slow'], ['packed', 'See a lot']];
const BY = { fly: 'Flying there', car: 'By car', train: 'By train or bus' };
// A line that stands for the card once it is filled in
const summary = (t, price) => [BY[t.there] || null, t.around === 'car' && t.there !== 'car' ? 'Car to get around' : t.around === 'public' && t.there !== 'train' ? 'Public transport to get around' : null,
  t.style === 'around' ? 'Travelling around' : t.style === 'base' ? 'Staying in one place' : null,
  t.pace ? PACES.find(([k]) => k === t.pace)?.[1] : null, ...(t.interests || []),
  price ? PRICES.find(([k]) => k === price)?.[1] : null].filter(Boolean).join(' · ');
// One row of the card: what it asks, and its chips
const row = (label, ...kids) => { const id = `taste-l-${slug(label)}`; return h('div', { class: 'taste-row', role: 'group', 'aria-labelledby': id }, h('span', { id, class: 'taste-l small', text: label }), h('div', { class: 'chips' }, ...kids)); };

// What they want to do, on its own: beside the button that has the days filled
export const likeChips = () => { const t = cur(C.view().trip, of()); return all(THINGS, t.interests).map((w) => chip(`like-${slug(w)}`, w, has(t.interests, w), () => setTrip({ interests: toggle(t.interests, w) }, false))); };

// folded: at the end of the page it is one line too while nothing is said yet
export function tasteCard({ folded = false } = {}) {
  const m = of(), v = C.view(), t = cur(v.trip, m);
  const price = v.hotels?.prefs?.price || null;
  const stays = v.stops.filter((x) => x.nights > 0).length, nights = v.stops.reduce((n, x) => n + (x.nights || 0), 0);
  const short = nights <= 4 && stays <= 1;
  // Said by the traveller or the chat; flying there may only be read from the trip's flights
  const wants = !!(t.style || (t.interests || []).length);
  const filled = !!(wants || t.around || t.pace || price || (t.there && (v.trip.thereSaid || m.over.there || t.there !== 'fly')));
  if (m.skipped && !filled && !folded) return null;
  // Filled in by the chat or the draft, and the traveller has not opened it: the one line. A card that still misses
  // how they get there, what they want, or (on a longer trip) stay or travel around, keeps asking.
  const settled = !!t.there && wants && (t.style || short || stays > 1);
  if (!m.open && (folded || (filled && (settled || m.skipped)))) {
    return h('section', { class: 'taste done', 'aria-label': 'Your trip' },
      h('span', { class: 'taste-ic' }, icon(Compass)),
      h('span', { class: 'taste-sum' }, h('b', { text: 'Your trip' }), h('span', { class: 'small', text: filled ? summary(t, price) : 'How you travel and what you like to do' })),
      h('button', { class: 'ghost', onclick: () => { m.open = true; C.render(); } }, filled ? 'Change' : 'Tell us'));
  }
  const fromFare = !!v.trip.ticket;
  return h('section', { class: 'taste', 'aria-labelledby': 'taste-t' },
    h('div', { class: 'taste-head' }, h('span', { class: 'taste-ic' }, icon(Compass)),
      h('div', { class: 'taste-t' }, h('b', { id: 'taste-t', text: 'Your trip' }),
        h('span', { class: 'small', text: 'Tap what fits. Your assistant plans around it, and asks in the chat about anything left open.' }))),
    v.trip.wishes ? h('p', { class: 'taste-words small', text: `“${v.trip.wishes}”` }) : null,
    // A trip from a fare flies there: only how they get around is asked. A way there read from the trip (a home airport
    // flies) is shown pressed; a tap on it says so, and only what was said can be taken back
    fromFare ? null : row('Getting there', THERE.map(([k, label]) => chip(`taste-there-${k}`, label, t.there === k, () => setTrip({ there: t.there === k && (v.trip.thereSaid || m.over.there) ? null : k })))),
    stays > 1 || t.style === 'around' || t.around ? row('Getting around', AROUND.map(([k, label]) => chip(`taste-around-${k}`, label, t.around === k, () => setTrip({ around: t.around === k ? null : k })))) : null,
    (short || stays > 1) && !t.style ? null : row('Where you will be',
      chip('taste-base', 'Stay in one place', t.style === 'base', () => setTrip({ style: t.style === 'base' ? null : 'base' })),
      chip('taste-around', 'Travel around', t.style === 'around', () => setTrip({ style: t.style === 'around' ? null : 'around' }))),
    // the pace: how full the days are, and on a trip that moves on also how often it moves. Asked once it is known which
    t.style || short || stays > 1 ? row(t.style === 'around' || (stays > 1 && t.style !== 'base') ? 'How fast you travel' : 'How full your days are', PACES.map(([k, label]) => chip(`taste-${k}`, label, t.pace === k, () => setTrip({ pace: t.pace === k ? null : k })))) : null,
    row('What you want to do', all(THINGS, t.interests).map((w) => chip(`taste-${slug(w)}`, w, has(t.interests, w), () => setTrip({ interests: toggle(t.interests, w) })))),
    // The price level of the places to stay, for the whole trip: the same choice as on each stay's hotel chips
    row('Places to stay', PRICES.map(([k, label]) => chip(`taste-price-${k}`, label, price === k, () => setPrice(price === k ? null : k)))),
    h('div', { class: 'acts' },
      filled ? h('button', { class: 'primary', onclick: () => { m.open = false; m.skipped = true; C.render(); } }, icon(Check), 'Done') : null,
      !filled ? h('button', { class: 'ghost', onclick: () => { m.open = false; m.skipped = true; C.render(); } }, folded ? 'Close' : 'Skip for now') : null));
}
function setPrice(price) {
  of().open = true;
  C.setPrice(price);            // shown at once: the planner keeps the new choice while it saves
}

// ---- places to eat: after the days have things in them, around where the traveller will be
export function eatBlock(x, busy, researching) {
  const t = cur(C.view().trip, of());
  return h('section', { class: 'block eat' },
    h('div', { class: 'block-head' }, h('h3', { text: `Places to eat in ${x.place}` })),
    h('p', { class: 'meta', text: 'Your assistant looks for places near what you are doing each day. How do you eat? An allergy, or anything else, you can tell your assistant in the chat.' }),
    h('div', { class: 'chips', role: 'group', 'aria-label': 'How you eat' },
      all(DIETS, t.diet).map((w) => chip(`diet-${slug(w)}`, w, has(t.diet, w), () => setTrip({ diet: toggle(t.diet, w) })))),
    h('div', { class: 'acts' }, h('button', { class: 'primary', disabled: researching || busy || null, onclick: () => C.askEat(x) }, icon(Utensils), 'Find places to eat')));
}
