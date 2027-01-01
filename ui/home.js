// The start screen: the two ways to plan a new trip, the draft to carry on with, and the trips, the one under way
// first. In the chat it is a small card; full screen it is Got a Plan's home.
import { CalendarDays, Globe, ArrowRight, Maximize2, Pencil, Trash2, Sparkles, MessageSquare, MapPin, Route } from 'lucide';
import { cardWords, go, setMode, nav, canFull, isFull, narrow, render, call, show, app, tell } from './core.js';
import { h, icon, span, spanYear, days, today, plural, nightsTxt, isEnter } from './dom.js';
import { ordered } from './nav.js';
import { startWay, startCountry, continueDraft, startFromWords, startPrompt, isStarting } from './newtrip.js';
import { openEdit, openDelete, openConfirm } from './tripmenu.js';
import { scene } from './scene.js';
import { picture, creditsBox } from './photo.js';
import { worldArt, faceOf, someApart } from './world.js';
import { saveRow } from './account.js';
import { findDest, nightsWanted, atBest, MONTHS } from '../src/discover.mjs';
import { startsIn } from './today.js';

const H = { view: null, words: '' };
export function takeHome(sc) { H.view = { ...sc, trips: ordered(sc.trips) }; }
export const homeState = H;

const when = (t) => {
  if (t.state === 'now') return t.here ? `Under way · today in ${t.here}` : 'Under way';
  if (t.state === 'done') return 'Done';
  if (t.undated) return 'No dates yet';
  const now = today();
  return t.leaves && now > t.leaves ? 'On the way' : startsIn(now, t.leaves || t.start);
};
const openTrip = (id) => go('open_planner', { trip_id: id });
const reload = async () => show(await call('open_planner', {}));

// What a trip's picture is of: the first of its places that stands for no trip before it, then its other places, for
// where that one has no photo
function faces(trips) {
  const used = new Set();
  return new Map(trips.map((t) => {
    const all = t.places.map((name, i) => ({ name, kind: 'stop', ...(t.at?.[i] && { lon: t.at[i][0], lat: t.at[i][1] }) })), lead = all.find((q) => !used.has(q.name)) || all[0];
    if (lead) used.add(lead.name);
    return [t.id, lead ? [lead, ...all.filter((q) => q !== lead)] : []];
  }));
}
// What the world shows: the trips, each from its first place on, the one under way or next first; before the first trip the
// countries of the one being set up, or else some to begin with, at their best two months from now
const soon = () => (Number(today().slice(5, 7)) + 1) % 12;
function onMap(v, { go: to = false, ...o } = {}) {
  const pics = faces(v.trips), trips = v.trips.slice(0, 12).map((t) => ({ at: (t.at || []).filter(Boolean), name: t.name, pic: pics.get(t.id)[0], go: to && (() => openTrip(t.id)) })).filter((t) => t.at.length);
  const set = trips.length || !v.draft ? [] : [v.draft.country, ...v.draft.compare].filter(Boolean).slice(0, v.draft.country ? 1 : 8).map((n) => findDest(n)?.id).filter(Boolean);
  const start = trips.length || set.length ? [] : someApart(atBest(soon())).map((d) => ({ id: d.id, label: `Plan a trip to ${d.name}`, go: to && (() => startCountry(d.id)) }));
  return { start: start.length > 0, pics: [...trips.map((t) => t.pic), ...[...set, ...start.map((x) => x.id)].map(faceOf)].filter(Boolean),
    key: JSON.stringify([trips.map((t) => [t.name, t.at]), set, start.map((x) => x.id)]), make: (onPhoto) => worldArt({ trips, to: set, start, onPhoto, ...o }) };
}

export function homeCard() {
  const v = H.view, d = v.draft, lead = v.trips[0] && v.trips[0].state !== 'done' ? v.trips[0] : null;
  return {
    title: v.trips.length ? 'Your trips' : d ? 'New trip in progress' : 'Where to next?',
    sub: v.trips.length ? [plural(v.trips.length, 'trip'), lead && `${lead.name}: ${when(lead).replace(/^./, (c) => c.toLowerCase())}`].filter(Boolean).join(' · ')
      : d ? [d.country, d.datesSet === false ? 'no dates yet' : `free ${span(d.from, d.until)}`].filter(Boolean).join(' · ') : 'Say it here in the chat, the way you would tell a friend.',
    art: onMap(v, { words: cardWords }),
    actions: [
      h('button', { class: 'primary', onclick: () => (canFull() && !isFull() ? setMode('fullscreen') : render()) }, icon(Maximize2), 'Open Got a Plan'),
      h('button', { onclick: startPrompt }, 'Plan a new trip'),
    ],
  };
}

// The world stays the same element while it shows the same, and what comes in does so once: a redraw goes on from there
const hero = { key: null, el: null, at: 0 };
function heroArt(v, fresh) {
  const o = onMap(v, { go: true, words: () => document.querySelector('.home-hero-t'), over: () => document.querySelector('.home .prompt') });
  if (fresh || hero.key !== o.key) Object.assign(hero, { key: o.key, el: o.make(() => credits.soon()), at: performance.now() });
  hero.el.style.setProperty('--since', `${Math.round(performance.now() - hero.at)}ms`);
  return { ...o, el: hero.el };
}
let credits = null;                     // the page's "Photo credits"; the world outlives a redraw, so it looks the box up
export function homeScreen(fresh = true) {
  const v = H.view, d = v.draft;
  // The other way in, kept small: setting the trip up by hand when the words don't say enough
  const way = (id, ic, title, flow) => h('button', { class: 'way ghost', title: flow, onclick: () => startWay(id) }, icon(ic), h('span', { text: title }));
  const go = () => { const t = H.words.trim(); if (t) startFromWords(t, () => { if (H.words.trim() === t) H.words = ''; }); };
  const first = !v.trips.length && !d, dc = findDest(d?.country || d?.compare[0]), pics = faces(v.trips);
  if (fresh) H.at = performance.now();
  const shown = [...pics.values()].flat();
  credits = creditsBox(() => shown, false);
  const onPhoto = () => credits.soon(), world = heroArt(v, fresh);
  shown.push(...world.pics, ...(dc ? [faceOf(dc.id)] : []));
  credits.fill();                       // those that came before: the world stays through a redraw, and says nothing anew
  return h('div', { class: 'home', style: `--since:${Math.round(performance.now() - H.at)}ms` },
    h('header', { class: 'home-hero' }, world.el,
      h('div', { class: 'home-hero-t' },
        h('h2', { text: 'Where to next?' }),
        h('p', { class: 'meta lead', text: world.start ? `Say it the way you would tell a friend, or tap a country that is at its best in ${MONTHS[soon()]}.` : 'Say it the way you would tell a friend. Your assistant fills in the trip, and you pick from there.' }))),
    h('section', { class: 'prompt' },
      h('label', { class: 'sr-only', for: 'start-words', text: 'Describe your trip' }),
      h('textarea', { id: 'start-words', rows: 2, maxlength: 500, value: H.words,
        placeholder: 'I want to go on a trip to Japan in April for two weeks, cities and some hiking…',
        oninput: (e) => { H.words = e.target.value; const b = document.getElementById('start-go'); if (b) b.disabled = !e.target.value.trim(); },
        onkeydown: (e) => { if (isEnter(e) && !e.shiftKey) { e.preventDefault(); go(); } } }),
      h('div', { class: 'prompt-acts' },
        h('button', { id: 'start-go', class: 'primary', disabled: !H.words.trim(), 'aria-disabled': isStarting() ? 'true' : null, 'aria-busy': isStarting() ? 'true' : null, onclick: go }, icon(Sparkles), 'Plan it with AI'),
        h('span', { class: 'ways' }, h('span', { class: 'small', text: narrow() ? 'Or:' : 'Or set it up yourself:' }),
          way('when', CalendarDays, 'I know when', 'When → Where → Flights'),
          way('where', Globe, 'I know where', 'Country → Best time and flights')))),
    saveRow(v.account),
    d ? h('div', { class: 'resume' },
      h('span', { class: 'resume-art' }, dc ? picture(faceOf(dc.id), { small: true, fine: true, onPhoto }) : icon(Globe)),
      h('div', { class: 'resume-t' }, h('b', { text: d.country ? `New trip: ${d.country}` : 'New trip in progress' }),
        h('p', { class: 'small', text: [d.datesSet === false ? 'no dates yet' : `free ${span(d.from, d.until)}`, nightsWanted(d.minNights, d.maxNights), d.compare.length && !d.country ? `comparing ${d.compare.join(', ')}` : null, d.deals ? plural(d.deals, 'fare') + ' saved' : null].filter(Boolean).join(' · ') })),
      h('button', { class: 'primary', onclick: continueDraft }, 'Continue', icon(ArrowRight))) : null,
    first ? firstUse(!!v.account) : v.trips.length ? h('div', { class: 'sect-head' }, h('h3', { class: 'sect', text: 'Your trips' }), h('span', { class: 'small', text: plural(v.trips.length, 'trip') })) : null,
    v.trips.length ? h('ul', { class: 'trips tiles' }, v.trips.map((t, i) => h('li', { class: `trip-li tile ${t.state}`, style: `--i:${i}` },
      h('button', { class: `row trip ${t.state}`, onclick: () => openTrip(t.id) },
        h('span', { class: 'tile-art' }, tileArt(t, pics.get(t.id), onPhoto)), h('span', { class: 'hero-shade' }),
        h('span', { class: `state ${t.state === 'now' ? 'done' : 'todo'}`, text: when(t) }),
        h('span', { class: 'main' }, h('span', { class: 'place', text: t.name }),
          h('span', { class: 'sub', text: t.undated ? `${plural(days(t.start, t.end) + 1, 'day')} · ${nightsTxt(days(t.start, t.end))}` : `${spanYear(t.start, t.end, today())} · ${nightsTxt(days(t.start, t.end))}` }),
          h('span', { class: 'sub places', text: `${t.places.join(', ')}${t.more ? '…' : ''}` }))),
      h('span', { class: 'row-acts' },
        h('button', { class: 'ghost icon', 'aria-label': `Rename ${t.name}`, title: 'Rename', onclick: () => openEdit({ id: t.id, name: t.name }, reload) }, icon(Pencil)),
        h('button', { class: 'ghost icon', 'aria-label': `Delete ${t.name}`, title: 'Delete', onclick: () => openDelete(t, reload) }, icon(Trash2))))))
      : null,
    credits.box, legalRow(v.site));
}
// A trip's picture: a photo of one of its places, drawn only where none of them has one
const tileArt = (t, [q, ...others], onPhoto) => { const none = () => scene(t.name, t.kind, { w: 480, h: 240 }); return q ? picture(q, { others, none, onPhoto }) : none(); };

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
