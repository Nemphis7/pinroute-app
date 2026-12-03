// What the traveller wants from a trip, asked once and inline (never a screen of its own): stay in one place or travel
// around, and what they want to do. It arrives filled in when the chat or the new-trip draft already said it. The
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
let hidden = false;        // skipped for now, this visit

const chip = (label, on, onclick, disabled) => h('button', { class: 'chip', 'aria-pressed': String(!!on), disabled: disabled || null, onclick }, label);
const setTrip = (patch, told) => C.save('update_trip', { trip_id: C.view().trip.id, ...patch }, told);

// The words the traveller already gave stay among the chips, even when they are not in the usual list
const all = (base, picked) => [...base, ...(picked || []).filter((w) => !has(base, w))];

// A line that stands for the card once it is filled in
const summary = (t) => [t.style === 'around' ? 'Travelling around' : t.style === 'base' ? 'Staying in one place' : null, ...(t.interests || [])].filter(Boolean).join(' · ');

export function tasteCard(busy) {
  const V = C.view(), t = V.trip;
  const filled = !!(t.style || (t.interests || []).length);
  if (hidden && !filled) return null;
  if (filled && !open) {
    return h('section', { class: 'taste done', 'aria-label': 'What you want from this trip' },
      h('span', { class: 'taste-ic' }, icon(Compass)),
      h('span', { class: 'taste-sum' }, h('b', { text: 'Your wishes' }), h('span', { class: 'small', text: summary(t) })),
      h('button', { class: 'ghost', onclick: () => { open = true; C.render(); } }, 'Change'));
  }
  return h('section', { class: 'taste', 'aria-labelledby': 'taste-t' },
    h('div', { class: 'taste-head' }, h('span', { class: 'taste-ic' }, icon(Compass)),
      h('div', { class: 'taste-t' }, h('b', { id: 'taste-t', text: 'What do you want from this trip?' }),
        h('span', { class: 'small', text: 'Claude looks for things to do from this. Skip it if you would rather decide as you go.' }))),
    h('div', { class: 'chips', role: 'group', 'aria-label': 'Where you will be' },
      chip('Stay in one place', t.style === 'base', () => setTrip({ style: 'base' }), busy),
      chip('Travel around', t.style === 'around', () => setTrip({ style: 'around' }), busy)),
    h('div', { class: 'chips', role: 'group', 'aria-label': 'What you want to do' },
      all(THINGS, t.interests).map((w) => chip(w, has(t.interests, w), () => setTrip({ interests: toggle(t.interests, w) }), busy))),
    h('div', { class: 'acts' },
      filled ? h('button', { class: 'primary', onclick: () => { open = false; C.render(); } }, icon(Check), 'Done') : null,
      !filled ? h('button', { class: 'ghost', onclick: () => { hidden = true; C.render(); } }, 'Skip for now') : null));
}
let open = false;

// ---- places to eat: after the days have things in them, around where the traveller will be
export function eatBlock(x, busy, researching) {
  const t = C.view().trip;
  return h('section', { class: 'block eat' },
    h('div', { class: 'block-head' }, h('h3', { text: `Places to eat in ${x.place}` })),
    h('p', { class: 'meta', text: 'Claude looks for places near what you are doing each day. How do you eat?' }),
    h('div', { class: 'chips', role: 'group', 'aria-label': 'How you eat' },
      all(DIETS, t.diet).map((w) => chip(w, has(t.diet, w), () => setTrip({ diet: toggle(t.diet, w) }), busy))),
    h('div', { class: 'acts' }, h('button', { class: 'primary', disabled: researching || busy || null, onclick: () => C.askEat(x) }, icon(Utensils), 'Find places to eat')));
}
