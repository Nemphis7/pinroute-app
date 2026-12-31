// Getting around Got a Plan when it is open full screen, the way an app does: Back to the screen before, three places
// that are always one tap away (Home, Planner, New trip) and the way back to the chat. On a computer they sit in a bar
// along the top; on a phone the bar on top keeps Back, the title and the way out, and the three places move to tabs
// at the bottom, in thumb reach. Planner opens the plan of a trip: the only one at once, otherwise from a list, the one
// under way first.
import { House, Plus, Signpost, ChevronLeft, ChevronDown, Minimize2, Pin } from 'lucide';
import { nav, go, goBack, setMode, canPip, call, render } from './core.js';
import { menuKeys } from './keyboard.js';
import { h, icon, dateSpan, today, days, plural } from './dom.js';

const M = { open: false, trips: null, error: '' };

const stateOf = (t, now = today()) => (t.undated ? 'ahead' : t.start <= now && now <= t.end ? 'now' : t.start > now ? 'ahead' : 'done');
const ORDER = { now: 0, ahead: 1, done: 2 };
const STATE = { now: 'Under way', ahead: 'Coming up', done: 'Done' };
// By the day it is on the traveller's device
export function ordered(trips) {
  return trips.map((t) => ({ ...t, state: stateOf(t), here: t.near?.find((x) => x.arrive <= today() && today() < x.depart)?.place || null }))
    .sort((a, b) => ORDER[a.state] - ORDER[b.state] || (a.state === 'done' ? b.start.localeCompare(a.start) : a.start.localeCompare(b.start)));
}

// A tap on Planner. With one trip, and not on it, there is nothing to choose: its plan opens, with no list shown first.
// The list opens at once only when the trips known so far say there is a choice; otherwise the tab waits (busy) for the
// trips, then opens the one or lists them. A tap that the traveller has moved on from (Back, another place) does nothing.
const sole = (onTrip) => (M.trips?.length === 1 && M.trips[0].id !== onTrip ? M.trips[0] : null);
async function toggleTrips(onTrip) {
  if (M.open) { M.open = false; render(); return; }
  if (M.loading) return;
  const at = () => JSON.stringify(nav.here), from = at(), shown = M.trips != null && !sole(onTrip);
  if (shown) openList(); else { M.loading = true; render(); }
  try { M.trips = ordered((await call('list_trips')).structuredContent?.trips || []); M.error = ''; }
  catch (e) { M.error = e.message || String(e); }
  M.loading = false;
  if (at() !== from || (shown && !M.open)) { render(); return; }   // gone elsewhere, or the list was closed meanwhile
  if (!shown && !M.error && sole(onTrip)) return goPlace('open_planner', { trip_id: sole(onTrip).id });
  if (shown) render(); else openList();
  document.querySelector('#trips-menu [role="menuitem"]')?.focus();
}
function openList() {
  M.open = true;
  M.fresh = true;
  render();
  M.fresh = false;
}
function closeTrips(focus) {
  if (!M.open) return;
  M.open = false;
  render();
  if (focus) document.getElementById('trips-tab')?.focus();
}
const goPlace = (name, args) => { M.open = false; return go(name, args); };

function tripsMenu(tripId) {
  const items = M.trips == null
    ? [M.error ? null : h('p', { class: 'meta busy', text: 'Loading your trips…' })]
    : M.trips.length
      ? M.trips.map((t) => h('button', { role: 'menuitem', class: 'mi', 'aria-current': t.id === tripId ? 'true' : null, onclick: () => goPlace('open_planner', { trip_id: t.id }) },
        h('span', { class: 'mi-t', text: t.name }),
        h('span', { class: 'small', text: t.undated ? `${plural(days(t.start, t.end) + 1, 'day')} · No dates yet` : `${dateSpan(t.start, t.end)} · ${STATE[t.state]}` })))
      : [h('p', { class: 'meta', text: 'No trips yet. Plan one from New trip.' })];
  return h('div', { class: `menu${M.fresh ? ' opening' : ''}`, id: 'trips-menu', role: 'menu', 'aria-label': 'Your trips',
    onkeydown: (e) => menuKeys(e, () => closeTrips(true)) },
  M.error ? h('p', { class: 'note warn', text: M.error }) : null, ...items);
}

// The three places. `where` is 'home', 'new' or 'trip'; on a trip the Planner tab carries the trip's name.
function places(where, tripName, tripId, phone) {
  const tab = (id, ic, label, onclick, extra = {}) => h('button', { class: `tab${phone ? ' bottom' : ''}`, 'aria-label': label, title: label, 'aria-current': where === id ? 'page' : null, onclick, ...Object.fromEntries(Object.entries(extra).filter(([k]) => k !== 'sub')) },
    icon(ic), h('span', { class: 'tab-l', text: label }), extra.sub ? h('span', { class: 'tab-sub', text: extra.sub }) : null, extra['aria-haspopup'] && !phone ? icon(ChevronDown) : null);
  const onTrip = where === 'trip' ? tripId : null, named = where === 'trip' && tripName && !phone;
  return [
    tab('home', House, 'Home', () => goPlace('open_planner', {})),
    // Planner: the way to a trip's plan from anywhere. One trip opens at once; with several, the list to choose from.
    // On a trip, on a computer, the tab says which one.
    h('div', { class: 'trips-wrap' },
      tab('trip', Signpost, 'Planner', () => toggleTrips(onTrip),
        { id: 'trips-tab', title: where === 'trip' ? tripName : 'The plans of your trips', 'aria-busy': M.loading ? 'true' : null,
          ...(named ? { sub: tripName, 'aria-label': `Planner · ${tripName}` } : {}),
          // a list to open, unless the one trip there is opens straight away
          ...(sole(onTrip) ? {} : { 'aria-haspopup': 'menu', 'aria-expanded': String(M.open), 'aria-controls': 'trips-menu' }) }),
      M.open ? tripsMenu(tripId) : null),
    // A draft that already became a trip starts over (fresh), so New trip never reopens the last trip's fares
    tab('new', Plus, 'New trip', () => goPlace('plan_new_trip', { fresh: true })),
  ];
}

// layout: 'app' (full screen) or 'stacked' (a host without full screen); phone: narrow full screen
export function navBar({ layout, phone, where, title, tripName, tripId, steps, onBack }) {
  const back = h('button', { class: `ghost back${phone ? ' icon' : ''}`, 'aria-label': 'Back', title: 'Back (Alt+←)', disabled: !onBack && !nav.back.length, onclick: () => (onBack ? onBack() : goBack()) },
    icon(ChevronLeft), phone ? null : 'Back');
  const out = layout === 'app'
    ? h('button', { class: phone ? 'ghost icon' : 'ghost', 'aria-label': 'Back to chat', title: 'Back to chat', onclick: () => setMode('inline') }, icon(Minimize2), phone ? null : 'Back to chat')
    : null;
  // Where the host offers picture-in-picture: shrink the planner to a small window that stays on screen over the chat
  const pin = layout === 'app' && canPip()
    ? h('button', { class: phone ? 'ghost icon' : 'ghost', 'aria-label': 'Pin', title: 'Keep a small planner on screen while you chat', onclick: () => setMode('pip') }, icon(Pin), phone ? null : 'Pin')
    : null;
  const row = phone
    ? h('div', { class: 'bar-row' }, back, h('span', { class: 'bar-title', text: title }), pin, out)
    : h('div', { class: 'bar-row' }, back, h('span', { class: 'sep', 'aria-hidden': 'true' }), h('nav', { class: 'places', 'aria-label': 'Got a Plan' }, places(where, tripName, tripId, false)), h('span', { class: 'grow' }), pin, out);
  return [row, steps ? h('div', { class: 'bar-row sub' }, steps) : null].filter(Boolean);
}

// The tabs along the bottom of a phone
export const navTabs = ({ where, tripName, tripId }) => places(where, tripName, tripId, true);

// Closing the trips list: Escape, or a tap anywhere else. Alt+← goes back, as in a browser. The tap closes the list
// on click, after the tapped button has had it: closing on pointerdown redraws the bar under the pointer, and the
// button the traveller pressed is gone before the click lands (Home did nothing while the list was open).
document.addEventListener('click', (e) => { if (M.open && !e.target.closest('.trips-wrap')) closeTrips(false); });
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && M.open) { e.preventDefault(); closeTrips(true); }
  const back = e.altKey && e.key === 'ArrowLeft' && !document.getElementById('bar')?.inert && !/^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName) && document.querySelector('#bar .back:not(:disabled)');
  if (back) { e.preventDefault(); back.click(); }                       // what the button does, wherever it leads from here
});
