// What the traveller wants from a trip, asked once and inline (never a screen of its own): stay in one place or travel
// around, how fast (once they travel around), and what they want to do. It arrives filled in when the chat or the new-trip draft already said it. The
// interests steer which things to do Claude looks for; food comes after, around the days, with how the traveller eats.
import { Compass, Utensils, Check } from 'lucide';
import { h, icon } from './dom.js';

export const THINGS = ['Culture', 'Nature', 'Beaches', 'Hiking', 'Cities', 'Food', 'Nightlife', 'Markets', 'Relaxing'];
export const DIETS = ['Vegetarian', 'Vegan', 'Halal', 'Kosher', 'Gluten-free', 'Dairy-free', 'Pescatarian'];
const lc = (s) => String(s || '').toLowerCase();
const has = (list, w) => (list || []).some((x) => lc(x) === lc(w));
const toggle = (list, w) => (has(list, w) ? (list || []).filter((x) => lc(x) !== lc(w)) : [...(list || []), w]);

let C = null;              // { view, save, render, askEat }
export const initTaste = (ctx) => { C = ctx; };
// Per trip, for this visit: whether the card was opened, was skipped, and what was just tapped (shown at once, before
// the server has answered)
const mem = {};
const of = () => { const id = C.view().trip.id; return mem[id] || (mem[id] = { open: false, skipped: false, over: {} }); };
const cur = (t, m) => ({ ...t, ...m.over });
const slug = (w) => lc(w).replace(/[^a-z0-9]+/g, '-');

const chip = (id, label, on, onclick) => h('button', { id, class: 'chip', 'aria-pressed': String(!!on), onclick }, label);
// A tap shows at once, then saves; the chips stay tappable meanwhile
async function setTrip(patch) {
  const m = of(); m.open = true;
  Object.assign(m.over, patch);
  C.render();
  // null clears: the server's word for that is "none"
  await C.save('update_trip', { trip_id: C.view().trip.id, ...Object.fromEntries(Object.entries(patch).map(([k, v]) => [k, v === null ? 'none' : v])) });
  for (const k of Object.keys(patch)) if (m.over[k] === patch[k]) delete m.over[k];
  C.render();
}

// The words the traveller already gave stay among the chips, even when they are not in the usual list
const all = (base, picked) => [...base, ...(picked || []).filter((w) => !has(base, w))];

// A line that stands for the card once it is filled in
const PACES = [['relaxed', 'Take it slow'], ['packed', 'See a lot']];
const summary = (t) => [t.style === 'around' ? 'Travelling around' : t.style === 'base' ? 'Staying in one place' : null,
  t.style === 'around' && t.pace ? PACES.find(([k]) => k === t.pace)?.[1] : null, ...(t.interests || [])].filter(Boolean).join(' · ');

export function tasteCard() {
  const m = of(), t = cur(C.view().trip, m);
  const filled = !!(t.style || (t.interests || []).length);
  if (m.skipped && !filled) return null;
  // Filled in by the chat or the draft, and the traveller has not opened it: the one line. A card with no style yet
  // still asks stay or around.
  if (filled && !m.open && (t.style || m.skipped)) {
    return h('section', { class: 'taste done', 'aria-label': 'What you want from this trip' },
      h('span', { class: 'taste-ic' }, icon(Compass)),
      h('span', { class: 'taste-sum' }, h('b', { text: 'Your wishes' }), h('span', { class: 'small', text: summary(t) })),
      h('button', { class: 'ghost', onclick: () => { m.open = true; C.render(); } }, 'Change'));
  }
  return h('section', { class: 'taste', 'aria-labelledby': 'taste-t' },
    h('div', { class: 'taste-head' }, h('span', { class: 'taste-ic' }, icon(Compass)),
      h('div', { class: 'taste-t' }, h('b', { id: 'taste-t', text: 'What do you want from this trip?' }),
        h('span', { class: 'small', text: 'Your assistant looks for things to do from this. Skip it if you would rather decide as you go.' }))),
    h('div', { class: 'chips', role: 'group', 'aria-label': 'Where you will be' },
      chip('taste-base', 'Stay in one place', t.style === 'base', () => setTrip({ style: t.style === 'base' ? null : 'base' })),
      chip('taste-around', 'Travel around', t.style === 'around', () => setTrip({ style: t.style === 'around' ? null : 'around' }))),
    // the pace only matters to a trip that moves on: relaxed is fewer moves, packed is one-night stops where they help
    t.style === 'around' ? h('div', { class: 'chips', role: 'group', 'aria-label': 'How fast you travel' },
      PACES.map(([k, label]) => chip(`taste-${k}`, label, t.pace === k, () => setTrip({ pace: t.pace === k ? null : k })))) : null,
    h('div', { class: 'chips', role: 'group', 'aria-label': 'What you want to do' },
      all(THINGS, t.interests).map((w) => chip(`taste-${slug(w)}`, w, has(t.interests, w), () => setTrip({ interests: toggle(t.interests, w) })))),
    h('div', { class: 'acts' },
      filled ? h('button', { class: 'primary', onclick: () => { m.open = false; m.skipped = true; C.render(); } }, icon(Check), 'Done') : null,
      !filled ? h('button', { class: 'ghost', onclick: () => { m.skipped = true; C.render(); } }, 'Skip for now') : null));
}

// ---- places to eat: after the days have things in them, around where the traveller will be
export function eatBlock(x, busy, researching) {
  const t = cur(C.view().trip, of());
  return h('section', { class: 'block eat' },
    h('div', { class: 'block-head' }, h('h3', { text: `Places to eat in ${x.place}` })),
    h('p', { class: 'meta', text: 'Your assistant looks for places near what you are doing each day. How do you eat?' }),
    h('div', { class: 'chips', role: 'group', 'aria-label': 'How you eat' },
      all(DIETS, t.diet).map((w) => chip(`diet-${slug(w)}`, w, has(t.diet, w), () => setTrip({ diet: toggle(t.diet, w) })))),
    h('div', { class: 'acts' }, h('button', { class: 'primary', disabled: researching || busy || null, onclick: () => C.askEat(x) }, icon(Utensils), 'Find places to eat')));
}
