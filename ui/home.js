// The start screen: the two ways to plan a new trip, the draft to carry on with, and the trips, the one under way
// first. In the chat it is a small card; full screen it is Got a Plan's home.
import { CalendarDays, Globe, ArrowRight, Maximize2, Pencil, Trash2 } from 'lucide';
import { go, setMode, canFull, isFull, render, call, show } from './core.js';
import { h, icon, span, days, today, plural, nightsTxt } from './dom.js';
import { startWay, continueDraft } from './newtrip.js';
import { openEdit, openDelete } from './tripmenu.js';

const H = { view: null };
export function takeHome(sc) { H.view = sc; }
export const homeState = H;

const when = (t) => {
  if (t.state === 'now') return t.here ? `Under way · today in ${t.here}` : 'Under way';
  if (t.state === 'done') return 'Done';
  const n = days(today(), t.start);
  return n <= 1 ? 'Starts tomorrow' : n < 14 ? `Starts in ${n} days` : n < 60 ? `Starts in ${Math.round(n / 7)} weeks` : `Starts in ${Math.round(n / 30)} months`;
};
const openTrip = (id) => go('open_planner', { trip_id: id });
const reload = async () => show(await call('open_planner', {}));

export function homeCard() {
  const v = H.view, lead = v.trips[0] && v.trips[0].state !== 'done' ? v.trips[0] : null;
  return {
    title: 'Got a Plan',
    sub: v.trips.length ? plural(v.trips.length, 'trip') : 'No trips yet',
    status: lead ? `${lead.name} · ${when(lead)}` : v.draft ? `New trip in progress · free ${span(v.draft.from, v.draft.until)}` : 'Plan a trip from the days you are free, or from where you want to go.',
    side: null,
    actions: [
      h('button', { class: 'primary', onclick: () => (canFull() && !isFull() ? setMode('fullscreen') : render()) }, icon(Maximize2), 'Open Got a Plan'),
      h('button', { onclick: () => startWay('when') }, 'Plan a new trip'),
    ],
  };
}

export function homeScreen() {
  const v = H.view, d = v.draft;
  const way = (id, ic, title, text, flow) => h('button', { class: 'way', onclick: () => startWay(id) },
    h('span', { class: 'way-ic' }, icon(ic)), h('span', { class: 'way-t', text: title }), h('span', { class: 'meta', text }), h('span', { class: 'small flow', text: flow }));
  return h('div', { class: 'home' },
    h('header', { class: 'nt-head' }, h('h2', { text: 'Where to next?' }), h('p', { class: 'meta lead', text: 'Start a new trip from the days you are free or from the country you want to see, or open one you are planning.' })),
    h('div', { class: 'ways' },
      way('when', CalendarDays, 'I know when', 'Start from your days off: see where the weather is good then, compare flight deals, pick one.', 'When → Where → Flights'),
      way('where', Globe, 'I know where', 'Start from a country: see the best months to go and what flights cost in each.', 'Country → Best time → Flights')),
    d ? h('div', { class: 'resume' },
      h('div', {}, h('b', { text: d.country ? `New trip: ${d.country}` : 'New trip in progress' }),
        h('p', { class: 'small', text: [`free ${span(d.from, d.until)}`, `${d.minNights}–${d.maxNights} nights`, d.compare.length && !d.country ? `comparing ${d.compare.join(', ')}` : null, d.deals ? plural(d.deals, 'fare') + ' saved' : null].filter(Boolean).join(' · ') })),
      h('button', { onclick: continueDraft }, 'Continue', icon(ArrowRight))) : null,
    h('h3', { class: 'sect', text: 'Your trips' }),
    v.trips.length ? h('ul', { class: 'trips' }, v.trips.map((t) => h('li', { class: 'trip-li' }, h('button', { class: `row trip ${t.state}`, onclick: () => openTrip(t.id) },
      h('span', { class: 'main' }, h('span', { class: 'place', text: t.name }),
        h('span', { class: 'sub', text: `${span(t.start, t.end)} · ${nightsTxt(days(t.start, t.end))} · ${t.places.join(', ')}${t.stops > t.places.length ? '…' : ''}` })),
      h('span', { class: `state ${t.state === 'now' ? 'done' : 'todo'}`, text: when(t) })),
      h('span', { class: 'row-acts' },
        h('button', { class: 'ghost icon', 'aria-label': `Rename ${t.name}`, title: 'Rename', onclick: () => openEdit({ id: t.id, name: t.name }, reload) }, icon(Pencil)),
        h('button', { class: 'ghost icon', 'aria-label': `Delete ${t.name}`, title: 'Delete', onclick: () => openDelete(t, reload) }, icon(Trash2))))))
      : h('p', { class: 'empty', text: 'No trips yet. Both ways above end with a trip you can plan here.' }));
}
