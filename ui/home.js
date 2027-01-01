// The start screen: the two ways to plan a new trip, the draft to carry on with, and the trips, the one under way
// first. In the chat it is a small card; full screen it is Got a Plan's home.
import { CalendarDays, Globe, ArrowRight, Maximize2, Pencil, Trash2, Sparkles, MessageSquare, MapPin, Route } from 'lucide';
import { cardFoot, go, setMode, nav, canFull, isFull, render, call, show, app, tell } from './core.js';
import { h, icon, span, days, today, plural, nightsTxt, isEnter } from './dom.js';
import { ordered } from './nav.js';
import { startWay, continueDraft, startFromWords, startPrompt, isStarting } from './newtrip.js';
import { openEdit, openDelete, openConfirm } from './tripmenu.js';
import { scene, kindOfTags } from './scene.js';
import { worldArt } from './world.js';
import { saveRow } from './account.js';
import { destById, nightsWanted } from '../src/discover.mjs';

const H = { view: null, words: '' };
export function takeHome(sc) { H.view = { ...sc, trips: ordered(sc.trips) }; }
export const homeState = H;

const when = (t) => {
  if (t.state === 'now') return t.here ? `Under way · today in ${t.here}` : 'Under way';
  if (t.state === 'done') return 'Done';
  if (t.undated) return 'No dates yet';
  const n = days(today(), t.start);
  return n <= 1 ? 'Starts tomorrow' : n < 14 ? `Starts in ${n} days` : n < 60 ? `Starts in ${Math.round(n / 7)} weeks` : `Starts in ${Math.round(n / 30)} months`;
};
const openTrip = (id) => go('open_planner', { trip_id: id });
const reload = async () => show(await call('open_planner', {}));

// The world with the trips on it: each one's places as a line of gold dots, the one under way or next drawn first
const worldOf = (trips, foot = cardFoot) => ({ key: JSON.stringify(trips.map((t) => t.at)), make: () => worldArt({ trips: trips.slice(0, 12).map((t) => (t.at || []).filter(Boolean)).filter((l) => l.length), foot }) });

export function homeCard() {
  const v = H.view, lead = v.trips[0] && v.trips[0].state !== 'done' ? v.trips[0] : null;
  return {
    title: 'Got a Plan',
    sub: v.trips.length ? plural(v.trips.length, 'trip') : 'No trips yet',
    status: lead ? `${lead.name} · ${when(lead)}` : v.draft ? `New trip in progress${v.draft.datesSet === false ? '' : ` · free ${span(v.draft.from, v.draft.until)}`}` : 'Tell your assistant where you want to go, and Got a Plan plans the trip with you.',
    eyebrow: lead ? when(lead) : null,
    art: worldOf(v.trips),
    actions: [
      h('button', { class: 'primary', onclick: () => (canFull() && !isFull() ? setMode('fullscreen') : render()) }, icon(Maximize2), 'Open Got a Plan'),
      h('button', { onclick: startPrompt }, 'Plan a new trip'),
    ],
  };
}

export function homeScreen() {
  const v = H.view, d = v.draft;
  // The other way in, kept small: setting the trip up by hand when the words don't say enough
  const way = (id, ic, title, flow) => h('button', { class: 'way ghost', title: flow, onclick: () => startWay(id) }, icon(ic), h('span', { text: title }));
  const go = () => { const t = H.words.trim(); if (t) startFromWords(t, () => { if (H.words.trim() === t) H.words = ''; }); };
  const first = !v.trips.length && !d;
  const dc = d?.country ? destById(d.country) : null;
  return h('div', { class: 'home' },
    h('header', { class: 'home-hero' },
      h('div', { class: 'hero-art' }, scene('Where to next', 'beach', { sky: 'golden', w: 1200, h: 260 })), h('div', { class: 'hero-shade' }),
      h('div', { class: 'home-hero-t' },
        h('span', { class: 'eyebrow', text: v.trips.length ? `${plural(v.trips.length, 'trip')} planned` : first ? 'Welcome to Got a Plan' : 'Got a Plan' }),
        h('h2', { text: 'Where to next?' }),
        h('p', { class: 'meta lead', text: 'Say it the way you would tell a friend. Your assistant fills in the trip, and you pick from there.' }))),
    h('section', { class: 'prompt' },
      h('label', { class: 'sr-only', for: 'start-words', text: 'Describe your trip' }),
      h('textarea', { id: 'start-words', rows: 2, maxlength: 500, value: H.words,
        placeholder: 'I want to go on a trip to Japan in April for two weeks, cities and some hiking…',
        oninput: (e) => { H.words = e.target.value; const b = document.getElementById('start-go'); if (b) b.disabled = !e.target.value.trim(); },
        onkeydown: (e) => { if (isEnter(e) && !e.shiftKey) { e.preventDefault(); go(); } } }),
      h('div', { class: 'prompt-acts' },
        h('button', { id: 'start-go', class: 'primary', disabled: !H.words.trim(), 'aria-disabled': isStarting() ? 'true' : null, 'aria-busy': isStarting() ? 'true' : null, onclick: go }, icon(Sparkles), 'Plan it with AI'),
        h('span', { class: 'ways' }, h('span', { class: 'small', text: 'Or set it up yourself:' }),
          way('when', CalendarDays, 'I know when', 'When → Where → Flights'),
          way('where', Globe, 'I know where', 'Country → Best time and flights')))),
    saveRow(v.account),
    d ? h('div', { class: 'resume' },
      h('span', { class: 'resume-art' }, scene(dc ? dc.name : 'New trip', dc ? kindOfTags(dc.tags) : 'island', { w: 120, h: 120 })),
      h('div', { class: 'resume-t' }, h('b', { text: d.country ? `New trip: ${d.country}` : 'New trip in progress' }),
        h('p', { class: 'small', text: [d.datesSet === false ? 'no dates yet' : `free ${span(d.from, d.until)}`, nightsWanted(d.minNights, d.maxNights), d.compare.length && !d.country ? `comparing ${d.compare.join(', ')}` : null, d.deals ? plural(d.deals, 'fare') + ' saved' : null].filter(Boolean).join(' · ') })),
      h('button', { class: 'primary', onclick: continueDraft }, 'Continue', icon(ArrowRight))) : null,
    first ? firstUse(!!v.account) : v.trips.length ? h('div', { class: 'sect-head' }, h('h3', { class: 'sect', text: 'Your trips' }), h('span', { class: 'small', text: plural(v.trips.length, 'trip') })) : null,
    v.trips.length ? h('ul', { class: 'trips tiles' }, v.trips.map((t, i) => h('li', { class: `trip-li tile ${t.state}`, style: `animation-delay:${i * 60}ms` },
      h('button', { class: `row trip ${t.state}`, onclick: () => openTrip(t.id) },
        h('span', { class: 'tile-art' }, scene(t.name, t.kind, { w: 480, h: 240 })), h('span', { class: 'hero-shade' }),
        h('span', { class: `state ${t.state === 'now' ? 'done' : 'todo'}`, text: when(t) }),
        h('span', { class: 'main' }, h('span', { class: 'place', text: t.name }),
          h('span', { class: 'sub', text: t.undated ? `${plural(days(t.start, t.end) + 1, 'day')} · ${nightsTxt(days(t.start, t.end))}` : `${span(t.start, t.end)} · ${nightsTxt(days(t.start, t.end))}` }),
          h('span', { class: 'sub places', text: `${t.places.join(', ')}${t.stops > t.places.length ? '…' : ''}` }))),
      h('span', { class: 'row-acts' },
        h('button', { class: 'ghost icon', 'aria-label': `Rename ${t.name}`, title: 'Rename', onclick: () => openEdit({ id: t.id, name: t.name }, reload) }, icon(Pencil)),
        h('button', { class: 'ghost icon', 'aria-label': `Delete ${t.name}`, title: 'Delete', onclick: () => openDelete(t, reload) }, icon(Trash2))))))
      : null,
    legalRow(v.site));
}

// What a first visit gets instead of an empty trip list: the way it works, in three lines
function firstUse(noSignup) {
  const step = (ic, title, line) => h('li', {}, h('span', { class: 'kind-ic' }, icon(ic)), h('div', {}, h('b', { text: title }), h('span', { class: 'small', text: line })));
  return h('section', { class: 'first', 'aria-label': 'How it works' },
    h('h3', { class: 'sect', text: 'How it works' }),
    h('ol', { class: 'first-steps' },
      step(MessageSquare, 'Say what you have in mind', 'Where, when, or just “somewhere warm in March”. Your assistant sets up the trip from your words.'),
      step(MapPin, 'Pick what you want to see', 'Must-see places on a real map. Keep the ones you like.'),
      step(Route, 'Get your route', 'Stops, nights and the way between them, then hotels and your days. You book on the sites yourself.')),
    h('p', { class: 'small', text: `Nothing is booked or paid here${noSignup ? ', and you need no account to start' : ''}.` }));
}

// One quiet place for the pages and for deleting everything saved; the links open in the browser, as the host allows
function legalRow(site) {
  const link = (title, path) => h('button', { class: 'linklike', onclick: () => app.openLink({ url: `${site}${path}` }) }, title);
  return h('nav', { class: 'legal small', 'aria-label': 'Help and data' },
    site ? [link('Help', '/help'), link('Privacy', '/privacy'), link('Terms', '/terms')] : [],
    h('button', { class: 'linklike', id: 'delete-all', onclick: deleteAll }, 'Delete my data'));
}
function deleteAll() {
  openConfirm({
    title: 'Delete all your Got a Plan data?',
    text: 'Every trip, flight chosen, local pick and the new-trip draft go for good, and any other chat saved to your account is signed out. This cannot be undone.',
    action: 'Delete everything',
    run: async () => {
      await call('delete_my_data', { confirm: true });
      nav.back = [];                                                      // Back never leads to a deleted trip
      tell('the traveller deleted all their Got a Plan data.');
      show(await call('open_planner', {}));
    },
  });
}
