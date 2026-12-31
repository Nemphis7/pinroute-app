// What to see, in the chat: the sights and things to do found for a place, as a row of photos under the card's map. One
// tap on a photo says "I want that" (a second tap takes it back), and the assistant hears it with the next message, so
// the traveller can talk and point at the same time. The same picks are sorted, planned into days and booked in the
// planner (picks.js); this row only says yes.
import { Check, Plus } from 'lucide';
import { app, textOf, showError, tell } from './core.js';
import { h, icon, today } from './dom.js';
import { picture, creditsFor } from './photo.js';
import { KIND } from './picks.js';
import { hotelsOf } from './where.js';

let C = null;                  // the planner's hooks: { view, render, today }
export const initSee = (ctx) => { C = ctx; };

const MOST = 15;               // photos in the row, and numbered pins for them; the planner has them all
// Food comes later, around the days; what was skipped is not offered again
export const sights = (V, place) => (V.picks?.[place] || []).filter((p) => p.status !== 'skip' && !['food', 'drink', 'stay'].includes(p.kind));
export const shown = (V, place) => sights(V, place).slice(0, MOST);

// What the card is about: where something was found last, while that stay is still ahead or under way, and what it was:
// { x: the stop, kind: 'see' | 'area' | 'hotel', st: its stay }. Talking about Lisbon's sights shows Lisbon, also on a trip
// that starts in Porto; the areas to stay in, and then the hotels, take their place once they are what is talked about.
// While the trip is under way the sights are those of the stop the traveller is in today, not of one further on, unless these
// were found today: "what shall we see tomorrow?" is about the next town.
export function cardFocus(V) {
  const now = C.today(), last = (list) => list.reduce((m, p) => (String(p.saved || '') > m ? String(p.saved) : m), '');
  const here = V.stops.find((x) => x.arrive <= now && now < x.depart) || V.stops.findLast((x) => x.nights > 0 && now === x.depart);
  const mine = (x) => !here || here.index === x.index || today(last(sights(V, x.place))) >= now;
  const found = V.stops.filter((x) => x.depart >= now).flatMap((x) => {
    const st = V.stays?.find((s) => s.stop === x.index), open = st && !st.chosen?.booked, hotels = open ? hotelsOf(st) : [];
    return [sights(V, x.place).length && mine(x) ? { x, st, kind: 'see', at: last(sights(V, x.place)) } : null,
      open && !st.chosen && st.areas?.list.length ? { x, st, kind: 'area', at: st.areas.at || '' } : null,
      hotels.length ? { x, st, kind: 'hotel', at: [last(hotels), st.chosen?.at || ''].sort().at(-1) } : null].filter(Boolean);
  });
  return found.sort((a, b) => b.at.localeCompare(a.at) || b.x.nights - a.x.nights || a.x.index - b.x.index)[0] || null;
}

// Taps show at once and are saved together a moment later; an answer from the server never undoes a tap made meanwhile.
// Picks belong to a place, not to one trip (src/store.mjs), so nothing here asks which trip is on screen
const open = {}, sent = {};    // place → Map(name → 'keep' or null): the taps not saved yet, and those whose save is not answered
const timers = {};
const put = (V, place, taps) => { for (const p of V.picks?.[place] || []) if (taps?.has(p.name)) { const s = taps.get(p.name); if (s) p.status = s; else delete p.status; } };
// After every answer from the server: what was tapped since it set off still stands
export function keepTaps(V) {
  for (const place of Object.keys(sent)) for (const taps of sent[place]) put(V, place, taps);
  for (const place of Object.keys(open)) put(V, place, open[place]);
}
function want(x, p) {
  const on = p.status === 'keep' ? null : 'keep';
  (open[x.place] ||= new Map()).set(p.name, on);
  put(C.view(), x.place, open[x.place]);
  C.render();
  clearTimeout(timers[x.place]);
  timers[x.place] = setTimeout(() => save(x.place), 350);
}
async function save(place) {
  const taps = open[place];
  if (!taps?.size) return;
  (sent[place] ||= new Set()).add(taps);
  delete open[place];
  let err = null, picks = null;
  try {
    const r = await app.callServerTool({ name: 'plan_local_picks', arguments: { place, choices: [...taps].map(([name, status]) => ({ name, status })) } });
    if (r.isError) err = textOf(r) || 'Could not save that.'; else picks = r.structuredContent?.picks;
  } catch (e) { err = e.message || String(e); }
  sent[place].delete(taps);
  showError(err || '');
  const now = C.view();
  if (!now?.picks?.[place]) return;                           // a trip without this place is on screen by now
  if (err) put(now, place, new Map([...taps].map(([name, s]) => [name, s ? null : 'keep'])));
  else if (picks) now.picks[place] = picks;
  keepTaps(now);
  if (!err) {
    const list = sights(now, place), yes = list.filter((p) => p.status === 'keep').map((p) => p.name), rest = list.filter((p) => !p.status).map((p) => p.name);
    tell(`the traveller tapped what they want to see in ${place}, on the photos in the chat: ${yes.join(', ') || 'nothing for now'}.${rest.length ? ` Not chosen (yet): ${rest.join(', ')}.` : ''}`);
  }
  C.render();
}

// The row is built once per place and set of things found, then only its answers change: a tap never makes the photos
// blink or the row jump back to its start
let row = { key: '', el: null, tiles: [], sync() {} };
export function seeRow(x) {
  const V = C.view(), all = sights(V, x.place), list = shown(V, x.place), key = JSON.stringify([V.trip.id, x.place, list.map((p) => [p.name, p.area, p.why])]);
  if (row.key !== key) row = build(x, list, key);
  row.sync(all);
  return row.el;
}
function build(x, list, key) {
  const q = (p) => ({ name: p.name, lat: p.lat ?? x.lat, lon: p.lon ?? x.lon, wiki: p.wiki, hint: x.place, kind: 'todo' });
  const now = (name) => sights(C.view(), x.place).find((p) => p.name === name);
  const title = h('b'), count = h('span', { class: 'small', 'aria-live': 'polite' }), credits = h('div');
  const credit = () => credits.replaceChildren(...[creditsFor(list.map(q), false)].filter(Boolean));
  const tiles = list.map((p, i) => {
    const ok = h('span', { class: 'see-ok', 'aria-hidden': 'true' });
    const el = h('button', { class: 'see', 'aria-label': `I want to see ${p.name}`, title: p.why || null, onclick: () => { const cur = now(p.name); if (cur) want(x, cur); } },
      h('span', { class: 'see-pic' }, picture(q(p), { onPhoto: () => queueMicrotask(credit) }), h('span', { class: 'see-no', 'aria-hidden': 'true', text: String(i + 1) }), ok),
      h('span', { class: 'see-t' }, h('b', { text: p.name }), h('span', { class: 'small', text: p.area || (p.kind !== 'other' && KIND[p.kind]) || '' })));
    return { name: p.name, el, ok, on: null };
  });
  const el = h('section', { class: 'see-in', 'aria-label': `What to see in ${x.place}` }, h('div', { class: 'see-head' }, title, count), h('div', { class: 'see-row' }, tiles.map((t) => t.el)), credits);
  const sync = (all) => {
    const yes = new Set(all.filter((p) => p.status === 'keep').map((p) => p.name));
    title.textContent = yes.size === all.length ? `What you want to see in ${x.place}` : `What do you want to see in ${x.place}?`;
    count.textContent = yes.size ? `${yes.size} wanted` : 'Tap what you like';
    for (const t of tiles) {
      const on = yes.has(t.name);
      if (t.on === on) continue;
      t.on = on;
      t.el.setAttribute('aria-pressed', String(on));
      t.ok.replaceChildren(icon(on ? Check : Plus));
    }
  };
  return { key, el, tiles, sync };
}
