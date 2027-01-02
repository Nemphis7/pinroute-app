// The new-trip planner. It starts from the traveller's own words ("I want to go to Japan in April"): Claude fills the
// draft from them and the planner moves on to the first step the words leave open. Set up by hand, two ways in:
//   I know when:  When (days off, length, airports) → Where (countries ranked for those months) → Flights (deals)
//   I know where: Country → Best time and flights (weather and fares by month, the chosen month's flights under them)
// Both end with "Plan <country> with this flight", which creates the trip from the fare. Fares come from Got a Plan's
// own search, behind one Find flights button: recent Aviasales prices and live airline fares.
import { ArrowLeft, ArrowRight, MessageSquare, Plane, SlidersHorizontal, Plug, Plus, ExternalLink, X, Building2, Landmark, Trees, Waves, Mountain, Utensils, Search, MapPin, Pencil, RotateCcw, Check, Sparkles, CalendarDays, Globe, PiggyBank } from 'lucide';
import {
  REGIONS, DESTS, SHORT_TRIP_NIGHTS, INTERESTS, INTEREST_NAME, LENGTHS, MONTHS, MON, destById, windowMonths, seasonFit, fitLabel, rankDests,
  addDays, diffDays, nightsWanted, dealPP, dealPPeur, dealTotal, perPerson, bagWords, withBag, dealRatio, dealLabel, dealScore, fareNotes, catchesWish, dealsFor, dealNights, budgetFit, budgetEur, inBudgetCurrency, draftCurrency, toEur, roughCost, bestMonthsText, knownFor, nextMonths, monthsToCheck,
} from '../src/discover.mjs';
import { readBrief, briefArgs, leftover, placeNames, departureName } from '../src/brief.mjs';
import { cardWords, inClaude, app, ui, call, go, render, showError, tell, ask, waiting, narrow, CHAT_NOTE, isFull, answers, answerKey, loadAnswers } from './core.js';
import { answerBlock } from './answer.js';
import { h, icon, day, dm, longDay, span, money, nightsTxt, plural, today, travellers, checkedAt, isEnter } from './dom.js';
import { wholeBox, pressedAt, afterPress } from './hold.js';
import { readAmount, signFits, typedAmount } from './amount.js';
import { worldArt, faceOf, soon, starters } from './world.js';
import { picture, creditsBox } from './photo.js';
import { openAirMap } from './airmap.js';
import { openConfirm } from './tripmenu.js';
import { scene, kindOfTags } from './scene.js';
import { allowTip } from './allowtip.js';
import { ownLink, ownPanel } from './ownflight.js';
import { climateOf, climateRoom } from './climate.js';
import { priceCalendar, tilePrices } from './pricecal.js';
import { BAG_ASK, sitePicker, siteIssues, connectHelp, siteCompare, sitesMessage, assistantMessage, viaAssistant, shownSites, pickedSites, connectorsPicked, pairsFor, failedSites, bookOn, siteOf, siteMark, setOwnSearch, ownSearch, defaultSites } from './sources.js';
import { siteById } from '../src/sites.mjs';

// A country's picture: the photo of the place it is known by, or where there are no photos a drawn one from what it is known
// for. Each one shown goes on the page's "Photo credits"
let pics = [], credits = null;
function destArt(d, w, hgt, { sky, ...o } = {}) {
  const q = faceOf(d.id), none = () => scene(d.name, kindOfTags(d.tags), { w, h: hgt, sky });
  if (!q) return none();
  pics.push(q);
  return picture(q, { ...o, none, onPhoto: () => credits.soon() });
}
// A country to pick from: its photo with its name on it. In a long list the photo comes once it is about to be seen
const face = (d, ...on) => h('span', { class: 'dthumb' }, destArt(d, 320, 220, { later: true }), h('span', { class: 'hero-shade' }), on, h('span', { class: 'dname' }, h('b', { text: d.name })));
// Pointing at a country in a list lights it on the map beside it
const lights = (d) => ({ onpointerenter: () => N.world?.hot(d.id, true), onpointerleave: () => N.world?.hot(d.id, false) });

const N = { view: null, d: null, homes: [], deals: {}, monthly: {}, flights: {}, seq: 0, all: false, sort: 'deal', stops: null, pick: {}, only: null, site: null, dates: {}, scan: {}, q: '', air: { q: '', list: [] }, regionsOpen: false, wishOpen: false, kept: new Set(), world: null, mx: {} };
const ICON = { city: Building2, culture: Landmark, nature: Trees, beach: Waves, hiking: Mountain, food: Utensils };
const STEPS = { when: [['when', 'When'], ['where', 'Where'], ['flights', 'Flights']], where: [['country', 'Country'], ['flights', 'Best time and flights']] };
// "I know where" has one step for when to go and how to get there: the months on top, the flights for the month chosen
// under them. The draft still says season (no month yet) or flights (a month is set); both are that one step.
const stepOf = (d) => (d.way === 'where' && d.step === 'season' ? 'flights' : d.step);
const toStep = (id) => {
  const d = N.d;
  if (d.way !== 'where' || id !== 'flights') return goStep(id);
  if (!d.country || d.datesSet === false) return goStep('season');
  return save(d.compare.includes(d.country) ? { step: 'flights' } : { step: 'flights', compare: [d.country] });
};
const level = (f) => (f >= 0.85 ? 3 : f >= 0.6 ? 2 : f >= 0.4 ? 1 : 0);

export function takeNew(sc) {
  if (N.d?.made && !sc.draft.made) N.startSince = null;   // a new draft: the last one's answer is not about it
  N.view = sc;
  lay();
  N.deals = sc.deals || {};
  N.monthly = sc.monthly || {};
  N.flights = sc.flights || {};
  setOwnSearch(N.flights.own);
}

// ---------------------------------------------------------------- saving the draft
const ARGS = { from: 'free_from', until: 'free_until', minNights: 'min_nights', maxNights: 'max_nights', adults: 'adults', children: 'children', suitcase: 'suitcase', budget: 'budget', budgetCurrency: 'budget_currency',
  homes: 'home_airports', regions: 'regions', interests: 'interests', compare: 'compare', country: 'country', way: 'way', step: 'step', wishes: 'wishes', focus: 'focus', sites: 'flight_sites' };
const LISTS = ['homes', 'regions', 'interests', 'compare', 'sites'];
// A change shows at once and leaves when the ones before it are answered: sent side by side, the one that arrives last would
// win, not the one made last. The screen is what the server has with the changes not answered yet on top, so one that fails
// goes from it and the others stay. A call that gets no answer fails after a minute, and the line goes on.
const changes = [];                       // { patch, was: the draft it was made on, failed: how many had failed by then }
const line = [];                          // what waits for its turn
let going = false, failed = 0;
// first: before those that have not left yet, as Start over does
function inLine(run, first) {
  const turn = new Promise((ok, no) => { line[first ? 'unshift' : 'push'](() => Promise.resolve().then(run).then(ok, no)); });
  if (!going) nextInLine();
  return turn;
}
async function nextInLine() {
  going = true;
  while (line.length) await line.shift()();
  going = false;
}
// A list counts as what was put in and taken out: one that failed before it does not come back with it
function onTop(d, { patch, was }) {
  const out = { ...patch };
  for (const k of LISTS.filter((x) => patch[x] && was[x] && d[x])) {
    const put = patch[k].filter((x) => !was[k].includes(x)), off = was[k].filter((x) => !patch[k].includes(x));
    if (put.length || off.length) out[k] = [...d[k].filter((x) => !put.includes(x) && !off.includes(x)), ...put];
  }
  return out;
}
function lay() {
  const before = N.d, known = [...(N.view.homes || []), ...N.homes];
  N.d = changes.reduce((d, c) => Object.assign(d, onTop(d, c)), { ...N.view.draft });
  N.homes = N.d.homes.map((code) => known.find((a) => a.code === code)).filter(Boolean);
  if (before && (N.d.from !== before.from || N.d.until !== before.until)) N.dates = {};   // new dates, a fresh calendar
}
// Whether it was saved. What failed says so until something is changed after it: one already on its way leaves the line there
async function save(patch, said) {
  if (patch.step && ranInto()) return false;
  const c = { patch, was: { ...N.d }, failed };
  changes.push(c);
  Object.assign(N.d, patch);
  render();
  N.seq += 1;
  const ok = await inLine(async () => {
    if (!changes.includes(c)) return null;   // started over before it left: it goes with the old draft
    const args = Object.fromEntries(Object.entries(onTop(N.view.draft, c)).filter(([k, v]) => ARGS[k] && v != null).map(([k, v]) => [ARGS[k], v]));
    const r = await call('plan_new_trip', args).catch((e) => { failed += 1; showError(e.message || String(e)); });
    N.seq += 1;
    changes.splice(changes.indexOf(c), 1);
    if (r) takeNew(r.structuredContent); else lay();
    return !!r;
  });
  if (ok === null) return false;
  if (ok && patch.homes) readBudgetAgain();
  if (ok && c.failed === failed) showError('');
  if (ok && said) tell(said);
  render();
  if (!ok) refresh(true);                 // the answer may be all that was lost
  return ok;
}
// A search and a start go by what is saved. They wait for the changes made before them and stop when one of those failed:
// the screen is no longer what was pressed on, and says why. The next press goes on. scans: what the button pressed reads as
// under way (N.scan), so the press shows at once and not only when the line is through
async function saved(...scans) {
  const n = failed, mark = (on) => { for (const k of scans) N.scan[k] = on; };
  mark('loading'); render();
  await inLine(() => {});
  mark(null);
  if (n !== failed) render();
  return n === failed;
}
async function start(run) {
  const n = failed;
  ui.busy = true; render();               // the press shows while it waits
  try { return await inLine(() => (n === failed ? run() : null)); }
  finally { ui.busy = false; render(); }
}
// Redraws only when the draft changed; a save made while it looked wins over what it found. When the draft has become a
// trip since the last look (the assistant made it), that trip opens, as it does on a card that is opened again.
export async function refresh(quiet) {
  try {
    const seq = N.seq, was = JSON.stringify(N.view);
    const sc = (await call('plan_new_trip', {})).structuredContent;
    if (seq !== N.seq || ui.busy || JSON.stringify(sc) === was) return true;
    const made = sc.draft.made, news = made?.trip && !made.edited && made.at !== N.d?.made?.at;
    takeNew(sc);
    if (news && ui.scope === 'new|') { await go('open_planner', { trip_id: made.trip }, { full: isFull() }); return true; }
    render();
    return true;
  } catch (e) { if (!quiet) showError(e.message || String(e)); return false; }
}
const goStep = (step) => save({ step });
const months = () => windowMonths(N.d.from, N.d.until);
const monthNames = () => { const ms = months().map((m) => MONTHS[m]); return ms.length > 2 ? `${ms[0]} to ${ms.at(-1)}` : ms.join(' and '); };
const home = () => N.homes[0] || null;
const nightsRange = () => nightsWanted(N.d.minNights, N.d.maxNights).replace(/ nights?$/, '');

// Someone new whose first fares are in: the moment to ask them to allow Got a Plan for the whole chat (allowtip.js)
const firstFares = () => !!N.view?.firstTrip && Object.values(N.view.deals || {}).some((l) => l?.length);

// ---------------------------------------------------------------- the card in the chat
export function newCard() {
  const d = N.d, target = d.way === 'where' ? destById(d.country) : null;
  const sub = [target && d.step !== 'flights' ? null : d.datesSet === false ? 'No dates yet' : `Free ${span(d.from, d.until)}`, `${nightsRange()} nights`, travellers(d.adults, d.children),
    N.homes.length ? `from ${N.homes.map((a) => a.code).join(', ')}` : null].filter(Boolean).join(' · ');
  // On the map: the country, or those compared, or, while only the months are known, the three best for them; before all that
  // some countries to begin with, as on the card of the start page
  const lit = target ? [target.id] : d.compare.length ? d.compare : d.step === 'where' ? rankDests(d, home()).slice(0, 3).map((r) => r.d.id) : [];
  const start = lit.length ? [] : starters().map((x) => x.id), blank = d.step === 'prompt' && !target && !d.wishes;
  let status;
  if (d.step === 'flights') {
    const best = bestDeal(rowsFor());
    status = best ? `Best deal: ${best.d.name} from ${money(dealPP(best.best), best.best.currency)} ${perPerson(best.best)}` : `Comparing ${d.compare.map((id) => destById(id)?.name).join(', ')}`;
  } else if (target) status = `Best months for ${target.name}: ${bestMonthsText(target)}`;
  else if (d.step === 'where') status = `Best for ${monthNames()}: ${rankDests(d, home()).slice(0, 3).map((r) => r.d.name).join(', ')}`;
  else if (d.step === 'prompt') status = d.wishes ? `“${d.wishes}”` : null;
  else status = d.way === 'where' ? 'Next: choose the country' : 'Next: where is good then';
  return {
    title: target ? `New trip: ${target.name}` : lit.length ? 'New trip' : 'Where to next?', sub: blank ? 'Say it here in the chat, the way you would tell a friend.' : sub, status,
    eyebrow: d.step === 'flights' ? 'Flight deals' : d.step === 'where' ? 'Where is good then' : d.step === 'season' ? 'Best time and flights' : 'New trip',
    art: { key: JSON.stringify([lit, start, N.d.homes]), pics: [...lit, ...start].map(faceOf).filter(Boolean), make: (onPhoto) => worldArt({ from: lit.length && home() && [home().lon, home().lat], to: lit, start: start.map((id) => ({ id })), words: cardWords, onPhoto }) },
    tip: allowTip(firstFares(), { compact: true }),
  };
}

// ---------------------------------------------------------------- the step bar (full screen)
export function newSteps() {
  if (N.d.step === 'prompt') return [];
  const list = STEPS[N.d.way] || STEPS.when;
  return [h('ol', { class: 'steps', 'aria-label': N.d.way === 'where' ? 'I know where' : 'I know when' },
    list.map(([id, label], i) => h('li', {}, h('button', { class: 'step', 'aria-current': stepOf(N.d) === id ? 'step' : null, onclick: () => toStep(id) },
      h('span', { class: 'n', text: String(i + 1) }), h('span', { class: 'lbl', text: label }))))),
  h('button', { class: `ghost${narrow() ? ' icon' : ''}`, 'aria-label': 'Start over', title: 'Start over', onclick: startOver }, icon(RotateCcw), narrow() ? null : 'Start over')];
}
// Newer than every change made before it: it leaves once the one on its way is answered, and with the fresh draft in, those
// still waiting never leave, a search or start among them stops, and a late look (N.seq) does not bring the old draft back.
// When it fails, they go out as they would have
async function startsFresh() {
  N.seq += 1;
  await inLine(async () => {
    const r = await call('plan_new_trip', { reset: true });
    N.seq += 1; failed += 1; changes.length = 0;
    showError('');
    takeNew(r.structuredContent);
  }, true);
}
const STARTS_OVER = 'The dates, countries, airports, wishes and fares saved for it go. Your trips are not touched.';
// A fresh draft: dates, countries, airports, wishes and fares go; the sites picked stay
function startOver() {
  openConfirm({
    title: 'Start this new trip over?',
    text: STARTS_OVER,
    action: 'Start over',
    run: async () => { N.wish = null; N.startSince = null; N.scan = {}; N.mx = {}; N.dates = {}; N.only = null; N.searchOpen = false; N.fromOpen = false; N.site = null; await startsFresh(); render(); tell('the traveller started the new trip over.'); },
  });
}

// ---------------------------------------------------------------- "What do you have in mind?": a quick chat with Claude
// The traveller says it in their own words ("Indonesia, but only Sulawesi"); Claude sets up the draft from it: countries,
// interests, length, and for part of a country a focus with that area's airports, which the fare look-ups then use.
function wishBox() {
  const text = N.wish ?? N.d.wishes ?? '';
  const focus = Object.entries(N.d.focus || {});
  return h('details', { class: 'wish', open: N.wishOpen || !!text.trim() || focus.length > 0 || !!waiting.wish || !!answers[answerKey('wish')], ontoggle: (e) => { N.wishOpen = e.target.open; } },
    h('summary', {}, icon(MessageSquare), 'Or say it in your own words'),
    h('label', { class: 'sr-only', for: 'wish', text: 'What do you have in mind?' }),
    h('textarea', { id: 'wish', rows: 2, maxlength: 500, value: text, placeholder: 'e.g. Indonesia, but only Sulawesi · diving and quiet beaches · no more than two flights inside the country',
      oninput: (e) => { N.wish = e.target.value; const b = document.getElementById('wish-go'); if (b) b.disabled = !e.target.value.trim() || !!waiting.wish; } }),
    focus.length ? h('div', { class: 'chips' }, focus.map(([id, f]) => h('span', { class: 'token' }, h('b', { text: `${destById(id)?.name}: ${f.area}` }), ` ${f.airports.join(', ')}`,
      h('button', { class: 'icon ghost', 'aria-label': `Remove the focus on ${f.area}`, onclick: () => save({ focus: [{ country: id, area: '', airports: [] }] }) }, icon(X))))) : null,
    h('div', { class: 'acts' },
      h('button', { id: 'wish-go', disabled: !text.trim() || !!waiting.wish, onclick: askWishes }, icon(MessageSquare), 'Ask your assistant to set this up'),
      waiting.wish ? h('span', { class: 'small busy', text: 'Your assistant is setting up your trip; the planner follows.' }) : null),
    answerBlock('wish', { poll: refresh }));
}
async function askWishes() {
  const text = (N.wish ?? N.d.wishes ?? '').trim();
  if (!text || waiting.wish) return;
  waiting.wish = true;                    // from the tap on: a second one while the words are saved sends no second message
  N.wish = text;
  if (!await save({ wishes: text })) { waiting.wish = false; render(); return; }   // not saved: the words stay in the box, to be sent again
  if (N.wish === null) { waiting.wish = false; render(); return; }      // Start over was pressed meanwhile: these words were for the old draft
  N.wish = null;
  const since = N.d.updated;
  const where = N.d.way === 'where';
  ask('wish', `Set up my new trip in Got a Plan from these words${where ? ' (I know the country)' : ''}: "${text}"`,
    { poll: refresh, done: () => (N.d.updated || '') > (since || ''), tries: 45, scope: 'new|' });
}

// ---------------------------------------------------------------- From the traveller's words (the usual start)
// The words go to Claude, which fills the draft with save_new_trip_draft; the server then moves the draft on to the
// first step still open, and the planner follows. "I know when" and "I know where" stay here, small, for setting it up by hand.
// The lead of the two pages that start from the traveller's words. some: the map over it has countries to begin with
export const sayIt = (some) => (some ? `Say it the way you would tell a friend, or tap a country that is at its best in ${MONTHS[soon()]}.` : 'Say it the way you would tell a friend. Your assistant fills in the trip, and you pick from there.');
function promptStep() {
  const text = N.wish ?? N.d.wishes ?? '';
  const send = () => { const t = (N.wish ?? N.d.wishes ?? '').trim(); if (t) startFromWords(t); };
  return [
    h('header', { class: 'home-hero' }, theWorld(), h('div', { class: 'home-hero-t' }, h('h2', { text: 'Where do you want to go?' }), h('p', { class: 'meta lead', text: sayIt(!N.d.country && !N.d.compare.length) }))),
    h('section', { class: 'prompt' },
      h('label', { class: 'sr-only', for: 'words', text: 'Describe your trip' }),
      h('textarea', { id: 'words', rows: 3, maxlength: 500, value: text, placeholder: 'I want to go on a trip to Japan in April for two weeks, cities and some hiking…',
        oninput: (e) => { N.wish = e.target.value; const b = document.getElementById('words-go'); if (b) b.disabled = !e.target.value.trim() || !!waiting.start; },
        onkeydown: (e) => { if (isEnter(e) && !e.shiftKey) { e.preventDefault(); send(); } } }),
      h('div', { class: 'prompt-acts' },
        h('button', { id: 'words-go', class: 'primary', disabled: !text.trim() || !!waiting.start, 'aria-disabled': starting ? 'true' : null, 'aria-busy': starting ? 'true' : null, onclick: send }, icon(Sparkles), waiting.start ? 'Your assistant is on it…' : 'Plan it with AI'),
        manualWays())),
    waiting.start ? h('p', { class: 'note busy', role: 'status', text: 'Your assistant is setting up your trip from your words; the planner moves on by itself.' }) : null,
    answerBlock('start', { poll: refresh }),
    ownLine(),
    ownPanel('new', ownTrip),
  ];
}
function manualWays() {
  const way = (id, ic, title, flow) => h('button', { class: 'way ghost', title: flow, onclick: () => save({ way: id, step: id === 'where' ? 'country' : 'when' }) }, icon(ic), h('span', { text: title }));
  return h('span', { class: 'ways' }, h('span', { class: 'small', text: narrow() ? 'Or:' : 'Or set it up yourself:' }),
    way('when', CalendarDays, 'I know when', 'When → Where → Flights'), way('where', Globe, 'I know where', 'Country → Best time and flights'));
}
async function askStart(text) {
  N.wish = null;
  await loadAnswers('new|');              // an answer kept from an earlier trip is not the answer to these words
  N.startSince = answers[answerKey('start')]?.at || '';
  const since = N.d.updated;
  ask('start', `New trip in Got a Plan: "${text}"`,
    { poll: refresh, done: () => (N.d.updated || '') > (since || '') && N.d.step !== 'prompt', tries: 45 });
}
// The answer to the words, on whichever step the planner has moved on to (the prompt step shows it under the words)
function startAnswer() {
  if (N.d.step === 'prompt' || N.startSince == null) return null;
  const here = (answers[answerKey('start')]?.at || '') > N.startSince;
  return [waiting.start && !here ? h('p', { class: 'note busy', role: 'status', text: 'Your assistant is setting up your trip from your words; the planner moves on by itself.' }) : null,
    here ? answerBlock('start', { poll: refresh }) : null];
}
// From the start screen. What the words clearly say (a month, a length, a country, who travels, a budget) is read here and
// saved at once, and the planner moves straight on: nothing waits for Claude. Only words that give nothing to go on
// (no dates, no country) go to Claude, as before.
// They start a fresh draft, so a new trip already filled in is asked about first; fares alone don't count, since those of
// the country of the trip made last stay in a fresh draft for its Change flights. started: called once the words are
// really used (after Keep, or when the server did not answer, they stay in their box).
// One start at a time: the button dims on the press and a second Enter or tap does nothing while the draft is looked up
// and the words are read. Dimmed, not disabled: a disabled button drops the focus, which Keep has to find again.
let starting = false;
export const isStarting = () => starting;
const showStarting = () => { for (const id of ['start-go', 'words-go']) { const b = document.getElementById(id); b?.setAttribute('aria-disabled', 'true'); b?.setAttribute('aria-busy', 'true'); } };
export async function startFromWords(text, started) {
  if (starting) return;
  starting = true; showStarting();
  try {
    const now = await inLine(() => call('plan_new_trip', {})).then((r) => r.structuredContent, () => null);
    const d = now?.draft;
    const run = async () => { const r = await beginFromWords(text); if (r) started?.(); return r; };
    if (!d?.holds) await run();
    else openConfirm({ title: d.country && destById(d.country) ? `Replace your ${destById(d.country).name} plan?` : 'Replace your new trip in progress?', text: STARTS_OVER, action: 'Replace', run });
  } finally { starting = false; render(); }
}
async function beginFromWords(text) {
  N.startSince = null;
  const b = readBrief(text, today());
  if (b.dated || b.placed) {
    const r = await inLine(() => go('plan_new_trip', briefArgs(b, text)));
    // By car, by train or no flights, with a country and dates read: nothing to search, so the trip starts right here
    if (r && b.fields.ground && b.dated && b.fields.country) {
      let t = await go('start_trip_without_flights', { country: b.fields.country, centre: b.open || undefined, self_drive: b.fields.drive || undefined });
      const advice = adviceOf(t);
      // "by train" alone: the way there and back is by train or bus
      if (t && b.fields.there) t = (await go('update_trip', { trip_id: t.structuredContent.trip.id, getting_there: b.fields.there })) || t;
      if (t) {
        N.wish = null;
        tell(`the traveller started the trip "${t.structuredContent.trip.name}" (trip_id "${t.structuredContent.trip.id}") from their words "${text}": the planner read ${b.understood.join(', ')} and, as they need no flight, made the trip at once. Don't ask for an airport. If the words name the town they start from, add it as a 0-night first and last stop with update_trip so the drives or trains to and from home show; set any region or town they named as a stop or focus.${advice}`);
        return t;
      }
    }
    if (r) {
      N.wish = null;
      tell(`the traveller started a new trip from their words "${text}"; the planner read ${b.understood.join(', ')} from them and moved on.`);
      if (leftover(text)) askStart(text);   // a place or name it could not read: Claude sets that, while the planner is already usable
      return r;
    }
  }
  const r = await inLine(() => go('plan_new_trip', { reset: true, way: 'prompt', wishes: text }));
  if (r) askStart(text);
  return r;
}
export const startPrompt = () => go('plan_new_trip', { fresh: true });   // as the New trip tab does: looking at it saves nothing

// ---------------------------------------------------------------- the screen
export const newKey = () => `new|${N.d.step}`;
let drawnStep = null, drawnAt = 0;
export function newScreen() {
  const step = N.d.step;
  if (step !== drawnStep) { drawnStep = step; drawnAt = performance.now(); N.kept = new Set(); for (const id of Object.keys(wrong)) delete wrong[id]; }
  const body = { prompt: promptStep, when: whenStep, where: whereStep, flights: flightsStep, country: countryStep, season: seasonStep }[step] || whenStep;
  pics = [];
  credits = creditsBox(() => pics, false);
  const page = [startAnswer(), body()].flat(Infinity).filter(Boolean), foot = page.findIndex((el) => el.classList?.contains('stepnav')), side = narrow() ? null : beside();
  credits.fill();
  page.splice(foot < 0 ? page.length : foot, 0, credits.box);          // the footer stays last, as it stands over the page's end
  return h('div', { class: `nt${step === 'prompt' ? ' words' : ''}`, style: `--since:${Math.round(performance.now() - drawnAt)}ms` },
    allowTip(firstFares()),
    briefLine(),
    h('div', { class: 'nt-main', id: 'nt-main' }, page),
    side);
}

// ---------------------------------------------------------------- the picture of a step: the world, or the country's photo
// On a phone it stands on top with the step's heading on it, on a computer beside the step. The world is one element for
// all steps, so it goes on from what it showed: gold where the weather is good in the months they are free, the countries
// ticked flying onto it as photos, and their fares under them once there are any
const oneCountry = () => (N.d.way === 'where' && ['season', 'flights'].includes(N.d.step) ? destById(N.d.country) : null);
function theWorld() {
  const d = N.d, one = d.way === 'where', ranks = d.step === 'when' || d.step === 'where', ms = months();
  const to = one ? [d.country].filter(Boolean) : d.step === 'when' ? [] : d.compare, good = (x) => (d.regions.length && !d.regions.includes(x.region) ? 0 : level(seasonFit(x, ms)));
  // Before a country is chosen the map has some to begin with, as on the start page
  const start = (d.step === 'country' || d.step === 'prompt') && !to.length ? starters().map((x) => ({ id: x.id, label: `Plan a trip to ${x.name}`, go: (e) => pickCountry(x.id, e.currentTarget) })) : [];
  // Where they look over the world the whole of it is there; once countries are compared the map comes closer to them
  const o = { to, start, least: 220, whole: ['prompt', 'when', 'country'].includes(d.step), from: home() && [home().lon, home().lat], most: 8, words: () => document.querySelector('.nt-hero-t, .home-hero-t'), over: () => document.querySelector('.home-hero + .prompt'), onPhoto: () => credits.soon(),
    glow: ranks && !one ? (id) => { const x = destById(id); return x ? good(x) : 0; } : null,
    pick: narrow() ? null : d.step === 'country' || d.step === 'prompt' ? pickCountry : d.step === 'where' ? toggleCompare : null,
    title: (x) => `${x.name} · ${ranks && !one ? fitLabel(seasonFit(x, ms))[1] : `best ${bestMonthsText(x)}`}`,
    say: d.step === 'flights' ? (id) => { const x = rowsFor().find((r) => r.d.id === id)?.best; return x ? money(dealPP(x), x.currency) : ''; } : null };
  pics.push(...[...to, ...start.map((x) => x.id)].map(faceOf).filter(Boolean));
  if (N.world) N.world.set(o); else N.world = worldArt(o);
  return N.world;
}
const photoOfCountry = (d) => h('div', { class: 'hero-art' }, destArt(d, 900, 420, { sky: 'golden' }));
function beside() {
  const d = N.d, c = oneCountry();
  if (d.step === 'prompt') return null;
  return h('aside', { class: 'nt-map' },
    c ? h('div', { class: 'nt-face' }, photoOfCountry(c), h('div', { class: 'hero-shade' }), h('b', { text: c.name }), h('span', { text: `Best ${bestMonthsText(c)}` })) : null,
    h('div', { class: `nt-world${c ? ' low' : ''}` }, theWorld()),
    d.step === 'country' ? h('p', { class: 'small', text: `${destById(d.country) ? '' : `At their best in ${MONTHS[soon()]}. `}Tap any country to choose it.` })
      : d.step === 'where' ? h('p', { class: 'small', text: 'Tap a country to compare it.' }) : null);
}
// The step's heading. art: its picture, which carries the heading on a phone; more: a button under the words
function head(title, lead, { art = null, more = null, low = false } = {}) {
  const words = [h('h2', { text: title }), lead ? h('p', { class: 'meta lead', text: lead }) : null, more];
  return art && narrow() ? h('header', { class: `nt-head nt-hero${low ? ' low' : ''}` }, art(), h('div', { class: 'nt-hero-t' }, words)) : h('header', { class: 'nt-head' }, words);
}

// What the planner has so far, as one line of small chips under the steps; a tap goes to where it is changed
function briefLine() {
  const d = N.d, said = readBrief(d.wishes, today());
  const names = placeNames(d.wishes), dep = departureName(d.wishes);
  if (!d.wishes || !(said.found || names.length || dep) || ['prompt', 'when', 'country'].includes(d.step)) return null;   // the steps that set these themselves, and drafts not from words
  const f = said.fields, c = d.country ? destById(d.country) : null;
  const cmp = !c && (d.compare || []).length > 1 ? d.compare.map((id) => destById(id)?.name).filter(Boolean).slice(0, 2).join(', ') + (d.compare.length > 2 ? ` +${d.compare.length - 2}` : '') : null;
  const bits = [c ? c.name : cmp, d.datesSet === false ? null : said.understood.find((x) => /^(New Year|Christmas)/.test(x)) || monthNames(), f.minNights ? `${nightsRange()} nights` : null, f.adults || f.children || d.children?.length || d.adults !== 2 ? travellers(d.adults, d.children) : null,
    d.budget || f.budget ? money(d.budget || f.budget, draftCurrency(d, home()?.country)) : null, N.homes.length ? `from ${N.homes.map((a) => a.code).join(', ')}` : dep ? `from ${dep}` : null,
    ...said.understood.filter((x) => /^(By |No flights|Ferries|Island hopping|Road trip)/.test(x)), ...names].filter(Boolean);
  if (!bits.length) return null;
  return h('button', { class: 'brief', title: 'Change these', 'aria-label': `Your trip so far: ${bits.join(', ')}. Change`, onclick: () => goStep(d.way === 'where' && !d.datesSet ? 'country' : 'when') },
    bits.map((b) => h('span', { class: 'bchip', text: b })), icon(Pencil));
}

const field = (label, control, id) => h('div', { class: 'field' }, h('label', { class: 'field', for: id }, h('span', { text: label }), control), wrongLine(id));
const box = (...kids) => h('section', { class: 'box' }, ...kids);
// done: what this step has set, shown with a check beside the way on, once it is enough to go on
// The step's footer: Back, what is set, and Next. On a last step it holds Back alone, which the step bar above already
// offers, so it ends the page instead of staying over it (it would cover the step's own button at laptop height)
function stepNav(back, next, done) {
  return h('nav', { class: `stepnav${next || done ? '' : ' end'}` },
    back ? h('button', { class: 'ghost', onclick: back[1] }, icon(ArrowLeft), back[0]) : null,
    done ? h('p', { class: 'stepnav-done' }, icon(Check), h('span', { text: done })) : h('span', { class: 'stepnav-done' }),
    next ? h('button', { class: 'primary', disabled: !!next[2], onclick: next[1] }, next[0], icon(ArrowRight)) : null);
}
// What a box can't take is said in a line under it, at once and on every redraw, until something else is typed there. What
// can't be read stays in the box to be put right, and nothing is saved.
const wrong = {};                         // box → { text: what it shows, was: the saved value it stands beside, why, said: read out }
let refused = null;                       // the last one, until a press ran into it: { id, at }
// Read out when it comes, not again each time the screen is drawn
function wrongLine(id) {
  const w = wrong[id], role = w && !w.said ? 'alert' : null;
  if (w) w.said = true;
  return w ? h('p', { class: 'field-err', id: `${id}-err`, role, text: w.why }) : null;
}
function unsay(el) {
  delete wrong[el.id];
  for (const a of ['aria-invalid', 'aria-describedby']) el.removeAttribute(a);
  document.getElementById(`${el.id}-err`)?.remove();
}
const say = (el) => { el.setAttribute('aria-invalid', 'true'); el.setAttribute('aria-describedby', `${el.id}-err`); };
function refuse(el, was, why, text = el.value) {
  unsay(el);
  const w = wrong[el.id] = { text, was, why };
  refused = { id: el.id, at: Date.now() };
  el.value = text; say(el);
  // The press that left the box may be on a button below it, which the line would push away
  afterPress(() => { if (wrong[el.id] === w && !w.said) document.getElementById(el.id)?.closest('div.field')?.append(wrongLine(el.id)); });
}
// Whether the press that is being answered made a box say so. A step or a search stops there once: it would go on without
// what was typed, and the line would never be seen. The next press goes on.
function ranInto() {
  if (!refused || refused.at < pressedAt()) return false;
  document.getElementById(refused.id)?.focus();
  refused = null;
  return true;
}
const unlessRefused = (run) => () => (ranInto() ? null : run());
function typedBox(id, value, attrs, take) {
  if (wrong[id] && wrong[id].was !== value) delete wrong[id];                        // something else is saved by now
  const el = wholeBox({ id, ...attrs, value: wrong[id]?.text ?? value }, take);
  if (wrong[id]) say(el);
  el.addEventListener('input', () => unsay(el));
  return el;
}
// An emptied box gets its day or number back. A day that can't be taken does too, with a line that says why; a number
// outside its range becomes the nearest that fits.
function dateInput(id, value, min, early, onSet) {
  return typedBox(id, value, { type: 'date', min }, (v, el) => {
    const read = /^(2\d\d|00[1-9])\d-/.test(v);                                     // "25" as the year is 2025, "202" is none
    if (read && v >= min) onSet(v);
    else if (v || el.validity.badInput) refuse(el, value, read ? early : 'This date can\'t be read.', value);
    else el.value = value;
  });
}
function numInput(id, value, min, max, onSet) {
  return typedBox(id, String(value), { type: 'number', inputmode: 'numeric', min, max }, (v, el) => {
    const n = parseInt(v, 10), fits = Math.max(min, Math.min(max, n));
    if (!Number.isFinite(n)) { el.value = String(value); return; }
    if (n !== fits) refuse(el, String(fits), `From ${min} to ${max}.`, String(fits));
    onSet(fits);
  });
}
// Ages of the children, typed as "6, 9": each is one child, 0 to 17. A phone's number pad has a point or a comma, not both.
const agesInput = (id, ages, onSet) => {
  const was = (ages || []).join(', ');
  return typedBox(id, was, { type: 'text', inputmode: 'decimal', placeholder: 'e.g. 6, 9' }, (v, el) => {
    const typed = v.split(/[,.\s]+/).filter(Boolean);
    if (typed.every((a) => /^\d{1,2}$/.test(a) && Number(a) <= 17) && typed.length <= 8) onSet(typed.map(Number));
    else refuse(el, was, 'Ages from 0 to 17, up to 8 children, like 6, 9.');
  });
};
// What the trip may cost, read as people type it ("4.000", "£3,500"); empty for no budget
const budgetIn = () => draftCurrency(N.d, home()?.country);
function readBudget(v) {
  const currency = budgetIn(), a = v.trim() ? readAmount(v, currency) : { value: 0 }, vague = a?.sign && !signFits(a.sign, currency);
  return a && !vague && a.value <= 1e9 ? { budget: a.value, budgetCurrency: a.currency || currency }
    : { why: vague ? `Which currency is "${a.sign}"? Put its code with it, such as USD 4000.` : 'This amount can\'t be read. Type it like 4000.' };
}
function budgetInput(id, value) {
  const was = typedAmount(value || '');
  return typedBox(id, was, { type: 'text', inputmode: 'decimal', placeholder: 'e.g. 4000' }, (v, el) => { const b = readBudget(v); if (b.why) refuse(el, was, b.why); else save(b); });
}
// Where they fly from says which currency "$" is: an amount refused before that is read again
function readBudgetAgain() {
  const w = wrong['w-budget'], b = w && readBudget(w.text);
  if (!w || b.why === w.why) return;
  if (b.why) w.why = b.why; else { delete wrong['w-budget']; save(b); }
}
const chip = (label, pressed, onclick, ...kids) => h('button', { class: 'chip', 'aria-pressed': String(!!pressed), onclick }, ...kids, label);

// The usual lengths, and the traveller's own when it is none of them (16–18 nights), shown chosen so it reads as set
function lengthChips() {
  const own = !LENGTHS.some(([a, b]) => N.d.minNights === a && N.d.maxNights === b);
  return h('div', { class: 'chips' }, LENGTHS.map(([a, b, l]) => h('button', { class: 'chip', 'aria-pressed': String(N.d.minNights === a && N.d.maxNights === b),
    onclick: () => save({ minNights: a, maxNights: b }) }, l, h('span', { class: 'num', text: `${a}–${b}` }))),
    own ? h('button', { class: 'chip', 'aria-pressed': 'true', onclick: () => {} }, 'Your own', h('span', { class: 'num', text: nightsRange() })) : null);
}

// ---------------------------------------------------------------- When
function whenStep() {
  const d = N.d, width = diffDays(d.from, d.until), bad = width < d.minNights;
  return [
    head('When are you free?', 'The world turns golden where the weather is good then.', { art: theWorld }),
    wishBox(),
    box(
      h('div', { class: 'grid2' },
        field('Free from', dateInput('w-from', d.from, today(), 'That day is over.', (v) => save({ from: v, until: N.d.until > v ? N.d.until : addDays(v, Math.max(N.d.maxNights, 7)) })), 'w-from'),
        // both days are on the screen: the one not touched goes along, or the server would work it out anew
        field('Free until', dateInput('w-until', d.until, addDays(d.from, 1), `The last day has to come after ${day(d.from)}.`, (v) => save({ until: v, ...(N.d.from >= today() && { from: N.d.from }) })), 'w-until')),
      h('div', { class: 'field' }, h('span', { text: 'Trip length' }), lengthChips()),
      h('div', { class: 'grid2' },
        field('Shortest, nights', numInput('w-min', d.minNights, 1, 60, (v) => save({ minNights: v, ...(N.d.maxNights < v ? { maxNights: v } : {}) })), 'w-min'),
        field('Longest, nights', numInput('w-max', d.maxNights, 1, 60, (v) => save({ maxNights: v, ...(N.d.minNights > v ? { minNights: v } : {}) })), 'w-max')),
      bad ? h('p', { class: 'note warn', text: `The window is ${plural(width, 'day')}, shorter than the ${d.minNights} nights you want. Move the last day or shorten the trip.` })
        : h('p', { class: 'meta', text: `Any ${nightsRange()} nights between ${day(d.from)} and ${day(d.until)} · ${months().map((m) => MONTHS[m]).join(', ')}` })),
    box(
      h('div', { class: 'grid2' },
        field('Adults', numInput('w-adults', d.adults, 1, 9, (v) => save({ adults: v })), 'w-adults'),
        field('Children\'s ages (optional)', agesInput('w-kids', d.children, (v) => save({ children: v })), 'w-kids'),
        field(`Budget for the whole trip, ${budgetIn()} (optional)`, budgetInput('w-budget', d.budget), 'w-budget')),
      fromField('w')),
    stepNav(null, ['Next: where is good then', () => goStep('where'), bad], bad ? null : [`Free ${span(d.from, d.until)}`, `${nightsRange()} nights`, travellers(d.adults, d.children), N.homes.length ? `from ${N.homes.map((a) => a.code).join(', ')}` : null].filter(Boolean).join(' · ')),
  ];
}

// Departure airports: up to six, the first is the main one (flight times, deal ratings and the quick check use it)
// Airports flown from before, and airports near the main one, that are not departure airports yet
function moreHomes() {
  const used = (N.view?.usedHomes || []).filter((a) => !N.d.homes.includes(a.code)).slice(0, 6 - N.homes.length);
  const near = N.homes.length < 6 ? (N.view?.nearbyHomes || []).filter((a) => !N.d.homes.includes(a.code) && !used.some((u) => u.code === a.code)) : [];
  return { used, near };
}
function fromField(p, { inline = false } = {}) {
  const { used, near } = moreHomes();
  // On the Flights step's search card the field stays open after an airport is added, for the next one
  const add = (a) => { if (p === 'f') N.fromOpen = true; addHome(a); };
  const list = h('ul', { class: 'ac', id: `${p}-ac`, role: 'listbox', hidden: true });
  const input = h('input', { id: `${p}-air`, type: 'search', placeholder: N.homes.length ? 'Add another airport' : inline ? 'Where do you fly from?' : 'City or airport code', autocomplete: 'off',
    'aria-controls': `${p}-ac`, value: N.air.q, disabled: N.homes.length >= 6,
    onfocus: () => { if (N.air.q && N.air.found === N.air.q) fillAir(list, add); },      // also when the step was drawn again while a name is typed: what was found stays
    oninput: (e) => findAir(e.target.value, list, add), onkeydown: (e) => { if (isEnter(e) && N.air.found === N.air.q && N.air.list[0]) { e.preventDefault(); add(N.air.list[0]); } if (e.key === 'Escape') { N.air.found = null; list.hidden = true; } } });
  return h('div', { class: `field${inline ? ' inline' : ''}` },
    inline ? null : h('span', { text: 'Flying from' }),
    N.homes.length ? h('div', { class: 'tokens' }, N.homes.map((a, i) => h('span', { class: 'token' }, h('b', { text: a.code }), ` ${a.city}`, i === 0 && N.homes.length > 1 ? h('span', { class: 'small', text: ' · main' }) : null,
      h('button', { class: 'icon ghost', 'aria-label': `Remove ${a.city} (${a.code})`, onclick: () => save({ homes: N.d.homes.filter((c) => c !== a.code) }) }, icon(X))))) : null,
    h('div', { class: 'airrow' }, h('div', { class: 'acwrap' }, icon(Search), input, list),
      h('button', { class: inline ? 'icon' : null, disabled: N.homes.length >= 6, onclick: () => { if (p === 'f') N.fromOpen = true; pickOnMap(); }, 'aria-label': 'Pick on a map', title: 'Pick on a map' }, icon(MapPin), inline ? null : 'Pick on a map')),
    // Airports flown from before are one tap away, never filled in by themselves
    used.length ? h('div', { class: 'chips used' }, h('span', { class: 'small', text: N.homes.length ? 'Also flown from' : 'Flown from before' }),
      used.map((a) => h('button', { class: 'chip', onclick: () => add(a) }, icon(Plus), h('b', { text: a.code }), ` ${a.city}`))) : null,
    // Airports near the main one, often cheaper on a long flight: Find flights tries them too, and a tap adds one
    near.length ? h('div', { class: 'chips used near' }, h('span', { class: 'small', text: 'Nearby, tap to search from here too' }),
      near.map((a) => h('button', { class: 'chip', title: `${a.city}, ${a.km} km from ${N.homes[0].city}: add as a departure airport`, onclick: () => add(a) }, icon(Plus), h('b', { text: a.code }), ` ${a.city}`, h('span', { class: 'num', text: ` ${a.km} km` })))) : null,
    N.homes.length || inline ? null : h('p', { class: 'small', text: 'Add an airport to see flight times and to search fares.' }));
}
function pickOnMap() {
  openAirMap(N.homes, (list) => {
    const add = list.filter((a) => !N.d.homes.includes(a.code)).slice(0, 6 - N.d.homes.length);
    if (!add.length) { render(); return; }
    N.homes = [...N.homes, ...add.map((a) => ({ code: a.code, city: String(a.city).replace(/\s*\(.*\)\s*$/, ''), country: a.country, lat: a.lat, lon: a.lon }))];
    save({ homes: [...N.d.homes, ...add.map((a) => a.code)] }, `the traveller added ${add.map((a) => a.code).join(', ')} as departure airports.`);
  });
}
let airTimer = null;
function fillAir(list, add) {
  list.replaceChildren(...(N.air.list.length ? N.air.list.map((a) => h('li', { role: 'option' }, h('button', { class: 'ghost', onclick: () => add(a) },
    h('b', { class: 'code', text: a.code }), h('span', { text: `${a.city} · ${a.name}, ${a.country}` })))) : [h('li', { class: 'small', text: 'No airport matches.' })]));
  list.hidden = false;
}
function findAir(q, list, add = addHome) {
  N.air.q = q;
  clearTimeout(airTimer);
  if (q.trim().length < 2) { list.hidden = true; return; }
  airTimer = setTimeout(async () => {
    try {
      const r = await call('find_airports', { query: q.trim(), limit: 6 });
      if (N.air.q !== q) return;                                     // typed on since: the later answer counts
      N.air = { q, found: q, list: (r.structuredContent?.airports || []).filter((a) => !N.d.homes.includes(a.code)) };
      fillAir(document.getElementById(list.id) || list, add);        // the step may have been drawn again meanwhile
    } catch (e) { showError(e.message || String(e)); }
  }, 220);
}
function addHome(a) {
  N.air = { q: '', list: [] };
  N.homes = [...N.homes, { code: a.code, city: String(a.city).replace(/\s*\(.*\)\s*$/, ''), country: a.country, lat: a.lat, lon: a.lon }];
  save({ homes: [...N.d.homes, a.code] }, `the traveller added ${a.code} as a departure airport.`);
}

// ---------------------------------------------------------------- Where
function toggleCompare(id) {
  const c = N.d.compare;
  if (c.includes(id)) return save({ compare: c.filter((x) => x !== id) });
  if (c.length >= 8) { showError('Compare up to 8 countries at a time.'); return null; }
  return save({ compare: [...c, id] });
}

function whereStep() {
  const d = N.d, ranked = rankDests(d, home());
  // Twelve to begin with, after those ticked that are not among them; they stay while the step is open, also once unticked
  for (const id of d.compare) N.kept.add(id);
  // One ticked before its region was left out stays in reach
  const out = d.regions.length ? rankDests({ ...d, regions: [] }, home()).filter((r) => d.compare.includes(r.d.id) && !d.regions.includes(r.d.region)) : [];
  const shown = [...out, ...(N.all ? ranked : [...ranked.slice(12).filter((r) => N.kept.has(r.d.id)), ...ranked.slice(0, 12)])], top = ranked.slice(0, 3).map((r) => r.d.id);
  return [
    head('Where is good then?', `Golden is good weather in ${monthNames()}. Tick up to 8 countries to compare their flights.`, { art: theWorld }),
    h('div', { class: 'dtools' },
      // The countries come first; narrowing them down is one tap away and out of the way until wanted
      h('details', { class: 'regions-pick refine', open: N.regionsOpen, ontoggle: (e) => { N.regionsOpen = e.target.open; } },
        h('summary', {}, icon(SlidersHorizontal), h('span', { text: 'Refine' }), h('span', { class: 'meta', text: [d.regions.length ? d.regions.join(', ') : 'Anywhere', ...d.interests.map((t) => INTEREST_NAME[t])].join(' · ') })),
        h('div', { class: 'chips', role: 'group', 'aria-label': 'Regions' },
          chip('Anywhere', !d.regions.length, () => save({ regions: [] })),
          REGIONS.map((r) => chip(r, d.regions.includes(r), () => save({ regions: d.regions.includes(r) ? d.regions.filter((x) => x !== r) : [...d.regions, r] })))),
        h('div', { class: 'chips', role: 'group', 'aria-label': 'You want' },
          INTERESTS.map((t) => chip(INTEREST_NAME[t], d.interests.includes(t), () => save({ interests: d.interests.includes(t) ? d.interests.filter((x) => x !== t) : [...d.interests, t] }), icon(ICON[t]))))),
      d.compare.length ? h('p', { class: 'picked' }, h('span', { class: 'small', text: `${d.compare.length} of 8 ticked` }),
        h('button', { class: 'ghost clear-all', onclick: () => save({ compare: [] }, 'the traveller cleared the countries to compare.') }, 'Clear all')) : null),
    h('ul', { class: 'dests' }, shown.map((r) => destTile(r, top.includes(r.d.id)))),
    ranked.length > 12 ? h('button', { class: 'ghost', onclick: () => { N.all = !N.all; render(); } }, N.all ? 'Show the top 12' : `Show all ${ranked.length}`) : null,
    h('div', { class: 'acts' },
      h('button', { disabled: !!waiting.take, onclick: askTake }, icon(MessageSquare), 'Ask your assistant about these'),
      h('span', { class: 'small', text: waiting.take ? 'Your assistant is answering; it shows here.' : 'Festivals, crowds and weather caveats for your dates.' })),
    answerBlock('take'),
    stepNav(['When', () => goStep('when')], [`Next: compare flights (${d.compare.length})`, () => goStep('flights'), !d.compare.length],
      d.compare.length ? d.compare.map((id) => destById(id)?.name).filter(Boolean).join(', ') : null),
  ];
}

// The whole tile is the box to tick. What counts is on one line: the weather then, and when it is better; the flight there; what it
// has of what they want; and the budget where they have one
function destTile({ d, fit, hours, cost }, top) {
  const on = N.d.compare.includes(d.id), bf = budgetFit(cost, budgetEur(N.d, home()?.country)), lv = level(fit), likes = N.d.interests.filter((t) => d.tags.includes(t));
  return h('li', {}, h('label', { class: `dest${on ? ' on' : ''}`, ...lights(d) },
    h('input', { id: `c-${d.id}`, type: 'checkbox', checked: on, 'aria-label': `Compare ${d.name}`, onchange: () => toggleCompare(d.id) }),
    face(d, top && fit >= 0.6 ? h('span', { class: 'tag', text: 'Top pick' }) : null, h('span', { class: 'see-ok', 'aria-hidden': 'true' }, icon(on ? Check : Plus))),
    h('span', { class: 'why', text: knownFor(d) }),
    h('span', { class: 'meta-row' },
      h('span', { class: 'fit', title: fitLabel(fit)[1] }, h('i', { class: `sw g${lv}` }), h('span', {}, h('b', { text: ['Off season', 'Mixed', 'Good', 'Great'][lv] }), lv < 2 && d.months.includes('G') ? ` · best ${bestMonthsText(d)}` : null)),
      hours ? h('span', { text: `~${hours} h flight` }) : null,
      likes.length ? h('span', { class: 'likes' }, likes.map((t) => h('span', { role: 'img', 'aria-label': INTEREST_NAME[t], title: INTEREST_NAME[t] }, icon(ICON[t])))) : null,
      bf ? h('span', { class: `bud ${bf[0]}`, title: `Flights about ${rough(cost.flights)} and about ${rough(cost.ground)} on the ground for ${cost.nights} nights`, text: `${bf[1]} · about ${rough(cost.total)}` }) : null)));
}
// A rough cost in the currency the budget is in
const rough = (eur) => { const c = inBudgetCurrency(eur, N.d, home()?.country); return money(c.amount, c.currency); };

function askTake() {
  const d = N.d, top = rankDests(d, home()).slice(0, 8).map((r) => `${r.d.name} (${fitLabel(r.fit)[1].toLowerCase()})`).join(', ');
  const wants = d.interests.length ? `, and we like ${d.interests.map((t) => INTEREST_NAME[t].toLowerCase()).join(', ')}` : '';
  ask('take', `I'm free between ${longDay(d.from)} and ${longDay(d.until)} for ${nightsRange()} nights, ${travellers(d.adults, d.children)}${home() ? ` flying from ${home().city}` : ''}${wants}. Got a Plan ranks these countries by the weather then: ${top}. Which 2 or 3 would you pick for exactly these dates, and why? Think of festivals and holidays, crowds, prices and weather caveats. Keep it short.`);
}

// ---------------------------------------------------------------- Flights
// Direct only, at most one change, or any: applies to every fare shown, the searches and the windows strip
const stopsOk = (x) => N.stops == null || (x.stops != null && x.stops <= N.stops);
const stopsArg = () => (N.stops == null ? {} : { max_stops: N.stops });
function rowsFor() {
  return N.d.compare.map(destById).filter(Boolean).map((d) => {
    const off = failedSites(N.d);                  // a site whose search failed is left out until it searches again
    const all = dealsFor(N.deals[d.id], N.d).filter(stopsOk).filter((x) => !off.includes(siteOf(x.source)));
    const picked = all.find((x) => x.id === N.pick[d.id]);
    const list = picked ? [picked, ...all.filter((x) => x !== picked)] : all;
    return { d, list, best: list[0] || null, fit: seasonFit(d, months()) };
  });
}
// The best deal: among the fares that fit the trip length, the ones whose dates catch what the traveller asked for
// (cherry blossom in Japan) when any do, then the best value for the money, counting a missing bag, a long journey and
// a busy holiday against a fare (dealScore)
function bestDeal(rows) {
  const picks = rows.map((r) => {
    const fit = r.list.filter((x) => x.fits), base = fit.length ? fit : r.list;
    const wished = base.filter((x) => catchesWish(r.d, x, N.d.wishes));
    const pool = wished.length ? wished : base;
    const best = pool.slice().sort((a, b) => dealScore(r.d, a) - dealScore(r.d, b) || dealPPeur(a) - dealPPeur(b))[0];
    return best ? { ...r, best, wished: wished.length > 0 } : null;
  }).filter(Boolean);
  return picks.sort((a, b) => (b.wished - a.wished) || dealScore(a.d, a.best) - dealScore(b.d, b.best) || dealPPeur(a.best) - dealPPeur(b.best))[0] || null;
}

// One page for the whole search: a search card (from, to, when, the sites to search and one Find flights), then every
// fare from every site and country in one list, filtered by country and site, with the best deal on top. Nothing is
// assumed about the traveller: without a departure airport the card asks for one and Find flights waits for it.
function flightsStep() {
  const d = N.d, rows = rowsFor();
  const top = bestDeal(rows.slice());
  const scanning = rows.some((x) => N.scan[x.d.id] === 'loading');
  const c = d.way === 'where' ? destById(d.country) : null, ground = groundFirst(c || onlyCountry(rows)?.d), year = !!c && d.compare.length === 1 && d.compare[0] === c.id;
  return [
    // What is searched stands in the search card; its button is on a phone's screen from the start, so the picture is low here
    head(c ? `Best time and flights for ${d.focus?.[c.id]?.area || c.name}` : 'Find a flight deal', year ? 'Tap another month to change your dates.' : null, { art: c ? () => photoOfCountry(c) : theWorld, low: true }),
    year ? monthGrid(c, { chosen: true }) : null,
    // Once fares are in, the best deal is what the traveller came for: it leads, above the search card, so it is in view
    // at laptop height instead of below the fold
    ground,
    top ? bestBanner(top, rows) : null,
    searchCard(rows, scanning),
    flightWays(rows, scanning) || (ground ? null : noFlightLine(rows)),
    rows.length ? results(rows, scanning)
      : h('div', { class: 'empty' }, h('p', { text: 'No countries to compare yet.' }), h('button', { onclick: () => goStep(d.way === 'where' ? 'country' : 'where') }, 'Choose countries')),
    ownLine(),
    ownPanel('new', ownTrip),
    N.flights.recent ? h('p', { class: 'small foot', text: 'Recent prices are what Aviasales travellers found in the last days, so check them before booking.' }) : null,
    N.flights.partnerLinks ? commissionNote() : null,
    stepNav([d.way === 'where' ? 'Country' : 'Where', () => goStep(d.way === 'where' ? 'country' : 'where')], null),
  ];
}

// How far Claude is through the sites picked: each counts as done once it has reported for this search
function siteProgress() {
  const { before, wanted } = N.sitesRun, done = wanted.filter((id) => (N.d.siteStatus?.[id]?.at || '') !== before[id]).length;
  return h('div', { class: 'sprog', role: 'progressbar', 'aria-valuemin': '0', 'aria-valuemax': String(wanted.length), 'aria-valuenow': String(done), 'aria-label': 'Sites searched' },
    h('span', { class: 'small', text: `${done} of ${wanted.length} sites done` }), h('i', { style: `--w:${Math.max(8, Math.round((100 * done) / wanted.length))}%` }));
}

// The search card: a grouped list of From / To / When, the sites, and the one button
function searchCard(rows, scanning) {
  const d = N.d, busy = scanning || !!waiting.sites, noFrom = !N.homes.length;
  const n = pickedSites(d).length;
  // edit: [label, onclick, aria-label, id]; an id lets the redraw give focus back to it
  const row = (label, body, edit, cls = '') => h('div', { class: `fs-row ${cls}` }, h('span', { class: 'fs-label', text: label }), h('div', { class: 'fs-val' }, body),
    edit ? h('button', { class: 'ghost fs-edit', onclick: edit[1], 'aria-label': edit[2] || null, id: edit[3] || null }, edit[0]) : null);
  const to = rows.map(({ d: c }) => (d.focus?.[c.id] ? `${c.name} (${d.focus[c.id].area})` : c.name));
  // On a weekend search, once fares are in, the search is one line (the fares are what the traveller came for); Edit opens the whole card again
  if (d.maxNights <= SHORT_TRIP_NIGHTS && !noFrom && !busy && !N.searchOpen && !N.dates.out && !N.dates.back && rows.length && rows.every((r) => r.list.length)) {
    return h('section', { class: 'fsearch fs-sum', 'aria-label': 'Flight search' },
      h('span', { class: 'fs-text', text: `${N.homes.map((a) => a.code).join(', ')} → ${to.join(', ')} · ${dm(d.from)} – ${dm(d.until)} · ${nightsRange()} nights · ${travellers(d.adults, d.children)}` }),
      h('button', { class: 'ghost fs-edit', onclick: () => { N.searchOpen = true; render(); } }, 'Edit search'));
  }
  return h('section', { class: `fsearch${noFrom ? ' needs-from' : ''}`, 'aria-label': 'Flight search' },
    h('div', { class: 'fs-list' },
      fromRow(row),
      row('To', h('span', { class: 'fs-text', text: to.length ? to.join(', ') : 'No countries yet' }), ['Change', () => goStep(d.way === 'where' ? 'country' : 'where'), 'Change where to']),
      row('When', h('span', { class: 'fs-text', text: `${dm(d.from)} – ${dm(d.until)} · ${nightsRange()} nights · ${travellers(d.adults, d.children)}` }), ['Change', () => goStep(d.way === 'where' ? 'season' : 'when'), 'Change when'])),
    h('button', { class: 'primary fs-go', disabled: busy || noFrom || !rows.length, title: findTitle(), onclick: () => findAll(rows.map((x) => x.d.id)) },
      icon(noFrom ? MapPin : Plane), noFrom ? 'Add where you fly from to search fares' : busy ? 'Searching…' : viaAssistant() ? 'Ask your assistant for fares' : `Find flights on ${n > 1 ? `${n} sites` : siteById(pickedSites(d)[0])?.name || 'one site'}`));
}

// From, once an airport is set, is one line like To and When, so Find flights stays in view at laptop height and on a
// phone; Change opens the whole field (airports to add, the nearby ones, the map) in place. With no airport yet the
// field is open and asks for one. Once an airport is added in it, it stays open for the next; Done (dropping text half
// typed) and Find flights fold it. Its button keeps one id in both states, so the redraw keeps focus on it; Change from
// the keyboard goes on to the field (not on touch, where that would raise the keyboard).
function fromRow(row) {
  if (!N.homes.length || N.fromOpen || N.air.q) return row('From', fromField('f', { inline: true }), N.homes.length ? ['Done', () => { N.fromOpen = false; N.air = { q: '', list: [] }; render(); }, 'Done with departure airports', 'fs-from-edit'] : null, 'fs-from');
  const { near } = moreHomes();
  return row('From', h('span', { class: 'fs-text' }, N.homes.map((a) => `${a.code} ${a.city}`).join(', '),
    near.length ? h('span', { class: 'fs-more', text: ` · ${plural(near.length, 'airport')} nearby` }) : null),
  ['Change', (e) => { N.fromOpen = true; render(); if (e.detail === 0) document.getElementById('f-air')?.focus(); }, 'Change departure airports', 'fs-from-edit']);
}

// Refine opens the site chips, Stops, Sort and the site comparison; it grows from its button on the first draw only
function toggleRefine() {
  N.refine = !N.refine;
  N.refineFresh = N.refine;
  render();
  N.refineFresh = false;
}

// Every fare in one list. Country chips and the cheapest-on-each-site rows narrow it; Stops and Sort apply to all.
function results(rows, scanning) {
  const only = rows.some((r) => r.d.id === N.only) ? N.only : null;
  const inCountry = rows.filter((r) => !only || r.d.id === only);
  const key = (x) => siteOf(x.source) || x.source;
  const pool = inCountry.flatMap((r) => r.list.map((x) => ({ x, r })));
  const sortKey = { deal: ({ x, r }) => dealScore(r.d, x), price: ({ x }) => dealPP(x), weather: ({ r }) => -r.fit };
  // Sorted by deal, fares whose dates catch what the traveller asked for (cherry blossom) come first
  const wish = ({ x, r }) => (N.sort === 'deal' && catchesWish(r.d, x, N.d.wishes) ? 1 : 0);
  // the price calendar: every fare and the day-by-day prices, before the dates picked on it narrow the list
  const calFares = [...pool.map(({ x }) => ({ depart: x.depart, return: x.return, pp: dealPP(x), currency: x.currency })),
    ...inCountry.flatMap((r) => (N.view.windows?.[r.d.id] || []).filter(stopsOk).map((w) => ({ depart: w.depart, return: w.return, pp: w.perAdult, currency: w.currency })))];
  const { out, back } = N.dates;
  const dated = pool.filter(({ x }) => (!out || x.depart === out) && (!back || x.return === back));
  if (N.site && !dated.some(({ x }) => key(x) === N.site)) N.site = null;
  const list = dated.filter(({ x }) => !N.site || key(x) === N.site)
    .sort((a, b) => (b.x.fits ? 1 : 0) - (a.x.fits ? 1 : 0) || wish(b) - wish(a) || sortKey[N.sort](a) - sortKey[N.sort](b) || dealPPeur(a.x) - dealPPeur(b.x));
  const cheapest = list.filter(({ x }) => x.fits).reduce((m, y) => (!m || dealPPeur(y.x) < dealPPeur(m.x) ? y : m), null);
  const sites = new Set(dated.map(({ x }) => key(x)));
  const one = inCountry.length === 1 ? inCountry[0] : null;
  const picked = one && (one.list.find((x) => x.id === N.pick[one.d.id]) || one.list[0]);
  const shown = list.slice(0, 8), rest = list.slice(8);
  const searching = scanning || waiting.sites;
  const empty = rows.filter((r) => !r.list.length).map((r) => r.d.name);
  const best = (r) => r.list.filter((x) => x.fits)[0] || r.list[0];
  const refines = (N.stops != null ? 1 : 0) + (N.d.suitcase ? 1 : 0) + (N.sort !== 'deal' ? 1 : 0) + (N.site ? 1 : 0) + pickedSites(N.d).filter((id) => !defaultSites().includes(id)).length;

  return h('section', { class: 'results', 'aria-label': 'Fares found' },
    h('header', { class: 'res-head' },
      h('h3', { text: list.length ? `${plural(list.length, 'fare')}${sites.size ? ` from ${plural(sites.size, 'site')}` : ''}` : 'Fares' }),
      waiting.sites && N.sitesRun?.wanted.length > 1 ? siteProgress() : null,
      searching ? h('span', { class: 'small busy', text: waiting.sites ? `Your assistant is searching ${connectorsPicked(N.d).map((id) => siteById(id).name).join(', ') || 'for fares'}. ${CHAT_NOTE}` : 'Checking fares' }) : null,
      h('button', { class: 'ghost refine-btn', type: 'button', 'aria-expanded': String(!!N.refine), 'aria-controls': 'refine', onclick: toggleRefine }, icon(SlidersHorizontal), refines ? `Refine · ${refines}` : 'Refine')),
    siteIssues(N.d),
    N.d.suitcase && list.length ? h('p', { class: 'small', text: `Prices count a suitcase${N.d.adults + (N.d.children?.length || 0) > 1 ? ' each' : ''} in, a rough one where the site doesn\'t say.` }) : null,
    N.refine ? h('div', { class: `refine${N.refineFresh ? ' opening' : ''}`, id: 'refine' },
      shownSites().length > 1 ? sitePicker(N.d, { toggle: toggleSite, busy: searching }) : null,
      h('div', { class: 'res-tools' },
        h('div', { class: 'sorter', role: 'group', 'aria-label': 'Changes' }, h('span', { class: 'small', text: 'Stops' }),
          [[null, 'Any'], [1, 'Max 1'], [0, 'Direct']].map(([k, l]) => h('button', { 'aria-pressed': String(N.stops === k), onclick: () => { N.stops = k; N.pick = {}; render(); } }, l))),
        h('div', { class: 'sorter', role: 'group', 'aria-label': 'Suitcase to check in' }, h('span', { class: 'small', text: 'Suitcase' }),
          [[false, 'No'], [true, N.d.adults + (N.d.children?.length || 0) > 1 ? 'One each' : 'Yes']].map(([k, l]) => h('button', { 'aria-pressed': String(N.d.suitcase === k), onclick: () => N.d.suitcase !== k && save({ suitcase: k }) }, l))),
        h('div', { class: 'sorter', role: 'group', 'aria-label': 'Sort' }, h('span', { class: 'small', text: 'Sort' }),
          [['deal', 'Deal'], ['price', 'Price'], ['weather', 'Weather']].map(([k, l]) => h('button', { 'aria-pressed': String(N.sort === k), onclick: () => { N.sort = k; render(); } }, l)))),
      siteCompare(dated.map(({ x, r }) => ({ ...x, place: r.d.name })), { active: N.site, currency: draftCurrency(N.d, home()?.country), pick: (k) => { N.site = N.site === k ? null : k; render(); } })) : null,
    rows.length > 1 ? h('div', { class: 'cfilter', role: 'group', 'aria-label': 'Country' },
      [[null, 'All', null], ...rows.map((r) => [r.d.id, r.d.name, best(r)])].map(([id, name, x]) => h('button', { class: 'chip', 'aria-pressed': String(only === id), onclick: () => { N.only = id; N.site = null; N.laterOpen = false; render(); } },
        name, x ? h('span', { class: 'num', text: ` ${money(dealPP(x), x.currency)}` }) : null))) : null,
    priceCalendar({ where: viaAssistant() ? 'with your assistant' : 'on every site', fares: calFares, currency: draftCurrency(N.d, home()?.country), sel: N.dates, busy: searching || !N.homes.length, win: { from: N.d.from, until: N.d.until, minN: N.d.minNights, maxN: N.d.maxNights },
      onPick: pickDay, onClear: (w) => { N.dates = w === 'out' ? {} : { out: N.dates.out }; render(); }, onSearch: () => findDates(inCountry.map((r) => r.d.id)), onAll: render }),
    shown.length ? h('div', { class: 'fare-cards' }, shown.map(({ x, r }, i) => fareCard(r.d, x, { lead: i === 0, cheapest: cheapest?.x === x, picked: picked?.id === x.id, place: !one })))
      : h('p', { class: `meta${searching ? ' busy' : ''}`, text: searching ? (viaAssistant() ? 'The fares appear here as your assistant saves them.' : 'The fares appear here as each site answers.') : out ? `No fares saved for ${back ? 'these dates' : 'this day'} yet${back ? (viaAssistant() ? ': search them with the button under the calendar' : ': search them on every site above') : ''}.` : N.stops != null && pool.length === 0 && inCountry.some((r) => (N.deals[r.d.id] || []).length) ? `No ${N.stops ? 'fares with at most one change' : 'direct fares'} yet.` : viaAssistant() ? 'No fares yet. Ask your assistant for fares above.' : 'No fares yet. Find flights searches every site you picked at once.' }),
    rest.length ? h('details', { class: 'more-fares' }, h('summary', { text: `${plural(rest.length, 'more fare')}` }),
      h('div', { class: 'fare-cards' }, rest.slice(0, 24).map(({ x, r }) => fareCard(r.d, x, { cheapest: cheapest?.x === x, picked: picked?.id === x.id, place: !one })))) : null,
    !only && empty.length && list.length ? h('p', { class: 'small', text: `No fares yet for ${listOf(empty)}.` }) : null,
    ...inCountry.flatMap((r) => [N.scan[r.d.id]?.error ? h('p', { class: 'note warn', text: `${r.d.name}: ${N.scan[r.d.id].error}` }) : null]),
    one && picked ? compareBlock(one.d, picked) : null);
}
// The day out, then the day back; a tap on an earlier day starts again from it
function pickDay(d) {
  const { out, back } = N.dates;
  N.dates = !out || back || d <= out ? { out: d } : { out, back: d };
  render();
}
// The dates picked on the calendar, searched exactly on every site picked
async function findDates(ids) {
  const { out, back } = N.dates;
  if (!out || !back || !N.homes.length || !await saved(...ids)) return;
  if (connectorsPicked(N.d).length || viaAssistant()) askSites(ids, [[out, back]]);
  if (ownSearch() && pickedSites(N.d).includes('pinroute')) {
    ids.forEach((id) => { N.scan[id] = 'loading'; });
    render();
    for (const id of ids) {
      try { await call('scan_flight_deals', { country: id, origins: N.homes.map((a) => a.code).slice(0, 4), depart: out, return: back, source: 'live', ...stopsArg() }); N.scan[id] = null; }
      catch (e) { N.scan[id] = { error: e.message || String(e) }; }
    }
    await refresh(true);
    render();
  }
}
const listOf = (names) => (names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names.at(-1)}` : names[0]);

// What a fare includes and what its dates catch or miss: bags, a long journey, the season asked for, a busy holiday
function fareFacts(d, x) {
  const notes = fareNotes(d, x, N.d.wishes);
  if (x.bags > 0) notes.unshift(['ok', `${plural(x.bags, 'checked bag')} each`]);
  if (x.hours && !notes.some(([, t]) => / h one way/.test(t))) notes.push(['', `Up to ${Math.round(x.hours)} h one way`]);
  return notes.length ? h('ul', { class: 'fc-notes' }, notes.map(([k, t]) => h('li', { class: `small ${k}`, text: t }))) : null;
}
function bestBanner(x, rows) {
  // The best value for its country can cost more than another country's cheapest: "cheapest" only when it is
  const cheapest = rows.every((r) => r.list.every((y) => !(y.price > 0) || dealPPeur(y) >= dealPPeur(x.best)));
  const dl = dealLabel(dealRatio(x.best));
  const bag = bagWords(x.best), notes = fareNotes(x.d, x.best, N.d.wishes).filter(([k, t]) => k === 'warn' || t === bag);
  const shown = !!oneCountry();           // its photo is the step's picture already
  return h('section', { class: `banner${shown ? '' : ' art'}` },
    shown ? null : [h('div', { class: 'hero-art' }, destArt(x.d, 900, 220, { sky: 'golden' })), h('div', { class: 'hero-shade' })],
    h('p', { class: 'eyebrow', text: cheapest && dl?.[0] === 'dealx' ? 'Cheapest fare found' : dl?.[0] === 'dealx' ? 'Closest to its usual price' : 'Best deal right now' }),
    h('div', { class: 'bhead' }, h('h3', { text: `${x.d.name} from ${money(dealPP(x.best), x.best.currency)} ${perPerson(x.best)}` }), dl ? h('span', { class: `badge ${dl[0]}`, text: dl[1] }) : null),
    h('p', { class: 'meta', text: `${x.wished ? fareNotes(x.d, x.best, N.d.wishes).find(([k]) => k === 'ok')[1] : fitLabel(x.fit)[1]} · ${day(x.best.depart)} → ${day(x.best.return)} · ${x.best.from} → ${x.best.to} · ${x.best.airline} · via ${x.best.source}` }),
    notes.length ? h('p', { class: 'meta bnotes', text: notes.map(([, t]) => t).join(' · ') }) : null,
    h('div', { class: 'acts' }, h('button', { class: 'primary', disabled: ui.busy, onclick: () => startFrom(x.d, x.best) }, `Plan ${x.d.name} with this flight`, icon(ArrowRight))));
}

// ---------------------------------------------------------------- the same dates from other airports, to other airports
// A table of departure airports (rows) and the country's arrival airports (columns), each switchable; a cell holds the
// cheapest fare per person on that route for the fare's dates. Each route switched on is one search.
function compareBlock(d, x) {
  if (!N.homes.length || !ownSearch()) return null;
  const arrivals = N.view.arrivals?.[d.id] || [];
  const tos = arrivals.some((a) => a.code === x.to) ? arrivals : [{ code: x.to, city: x.to }, ...arrivals];
  const key = `${x.depart}|${x.return}`;
  let m = N.mx[d.id];
  if (!m || m.key !== key) m = N.mx[d.id] = { open: !!m?.open, key, homes: N.homes.slice(0, 4).map((a) => a.code), tos: [x.to], pick: null };
  m.homes = m.homes.filter((c) => N.homes.some((a) => a.code === c));
  const fares = (N.deals[d.id] || []).map((y) => withBag(y, N.d.suitcase)).filter((y) => y.depart === x.depart && y.return === x.return);
  const cell = (f, t) => fares.filter((y) => y.from === f && y.to === t).sort((a, b) => dealPPeur(a) - dealPPeur(b))[0] || null;
  const st = N.scan[`c|${d.id}`];
  const searched = (f, t) => (st?.searched || []).find((r) => r.from === f && r.to === t);
  const cheapest = fares.slice().sort((a, b) => dealPPeur(a) - dealPPeur(b))[0] || null;
  const picked = fares.find((y) => y.id === m.pick) || cheapest;
  const routes = m.homes.length * m.tos.length;
  const flip = (list, c) => (list.includes(c) ? list.filter((v) => v !== c) : [...list, c]);
  const head = (a, on, onclick, scope) => h('th', { scope }, h('button', { class: 'mx-h', 'aria-pressed': String(on), title: `${on ? 'Leave out' : 'Include'} ${a.city} (${a.code})`, onclick },
    h('b', { text: a.code }), h('span', { class: 'small', text: a.city })));
  const table = h('div', { class: 'mx-wrap' }, h('table', { class: 'mx' },
    h('thead', {}, h('tr', {}, h('th', { scope: 'col' }, h('span', { class: 'small', text: 'From ↓ to →' })),
      tos.map((a) => head(a, m.tos.includes(a.code), () => { m.tos = flip(m.tos, a.code); render(); }, 'col')))),
    h('tbody', {}, N.homes.map((a) => h('tr', {},
      head(a, m.homes.includes(a.code), () => { m.homes = flip(m.homes, a.code); render(); }, 'row'),
      tos.map((t) => {
        const on = m.homes.includes(a.code) && m.tos.includes(t.code), f = cell(a.code, t.code), r = searched(a.code, t.code);
        const text = f ? money(dealPP(f), f.currency) : on && st === 'loading' ? '…' : r ? (r.error ? '!' : 'none') : '';
        return h('td', { class: [on ? '' : 'off', f && f === cheapest ? 'win' : '', f && f === picked ? 'picked' : ''].filter(Boolean).join(' ') },
          f ? h('button', { class: 'mx-c', 'aria-pressed': String(f === picked), title: `${a.code} → ${t.code}: ${money(dealPP(f), f.currency)} per person, ${f.airline}`, onclick: () => { m.pick = f.id; render(); } }, text)
            : h('span', { class: 'mx-c', title: r?.error || (r ? 'No fares on this route' : on ? 'Not searched yet' : 'Switched off'), text }));
      }))))));
  return h('details', { class: 'compare', open: m.open, ontoggle: (e) => { m.open = e.target.open; } },
    h('summary', { text: 'Same dates, other airports' }),
    h('p', { class: 'small', text: `${day(x.depart)} → ${day(x.return)}, per person. Switch airports on or off; each route is one search.` }),
    table,
    picked && picked.id !== x.id ? fareCard(d, picked, { picked: true }) : null,
    st?.error ? h('p', { class: 'note warn', text: st.error }) : null,
    st?.leftOut?.length ? h('p', { class: 'small', text: `Searched a spread that includes every airport; ${plural(st.leftOut.length, 'route')} left out to save searches. Switch some airports off to compare those.` }) : null,
    h('div', { class: 'acts' },
      h('button', { disabled: !routes || st === 'loading' || N.flights.searchesLeft === 0, onclick: () => compareRoutes(d, x, m) },
        st === 'loading' ? 'Comparing…' : `Compare ${plural(routes, 'route')}`),
      N.flights.searchesLeft != null ? h('span', { class: 'small', text: `${N.flights.searchesLeft} of ${N.flights.searchesPerDay} searches left today` }) : null));
}
async function compareRoutes(d, x, m) {
  if (!await saved(`c|${d.id}`)) return;
  N.scan[`c|${d.id}`] = 'loading';
  render();
  try {
    const r = await call('scan_flight_deals', { country: d.id, origins: m.homes, destinations: m.tos, depart: x.depart, return: x.return });
    N.scan[`c|${d.id}`] = { searched: r.structuredContent?.searched || [], leftOut: r.structuredContent?.left_out || [] };
    m.pick = null;
  } catch (e) { N.scan[`c|${d.id}`] = { error: e.message || String(e) }; }
  await refresh(true);
}
// One fare as a card: the price per person and for everyone, the dates and nights, the flights, and a Book button that
// opens the site it was found on; planning the country with it is the second button.
function fareCard(d, x, { lead = false, cheapest = false, picked = false, place = false } = {}) {
  const dl = dealLabel(dealRatio(x));
  // The budget is for everyone who travels: a fare found for one of four counts four times
  const of = x.adults + (x.children || 0), all = N.d.adults + (N.d.children?.length || 0);
  const cost = N.d.budget ? roughCost(d, { adults: all, nights: dealNights(x), flightTotal: ((toEur(dealTotal(x), x.currency) ?? dealTotal(x)) * all) / of }) : null;
  const priced = toEur(1, x.currency) != null;
  const bf = cost && priced && budgetFit(cost, budgetEur(N.d, home()?.country));
  const site = siteOf(x.source), book = bookOn(x);
  // A fare home from another airport, from a site that gave no link: a return search would show other flights, so each way has its own
  const apart = !book.url && !!x.back_from && x.back_from !== x.to, kids = x.children || 0;
  const oneWay = (from, to, on) => h('button', { class: 'book', onclick: () => openFlightLink({ from, to, depart: on, adults: x.adults, children: kids }) }, icon(ExternalLink), `${from} → ${to} on Trip.com`);
  return h('article', { class: `fare-card${lead ? ' fc-lead' : ''}${cheapest ? ' fc-win' : ''}${picked ? ' fc-picked' : ''}${x.fits ? '' : ' outside'}`, 'data-deal': x.id },
    h('header', { class: 'fc-head' }, siteMark(site, x.source), h('span', { class: 'fc-site', text: x.source }),
      cheapest ? h('span', { class: 'pill done', text: 'Cheapest' }) : dl ? h('span', { class: `badge ${dl[0]}`, text: dl[1] }) : null),
    place ? h('p', { class: 'fc-place', text: N.d.focus?.[d.id] ? `${d.name} · ${N.d.focus[d.id].area}` : d.name }) : null,
    h('div', { class: 'dprice' }, h('b', { class: 'pp', text: money(dealPP(x), x.currency) }),
      h('span', { class: 'meta', text: `${perPerson(x)}${x.adults + (x.children || 0) > 1 ? ` · ${money(dealTotal(x), x.currency)} for ${x.adults + (x.children || 0)}` : ''}` })),
    h('p', { class: 'fc-dates', text: `${day(x.depart)} → ${day(x.return)} · ${nightsTxt(dealNights(x))}${x.fits ? '' : ', outside your trip length'}` }),
    h('p', { class: 'small', text: [`${x.from} → ${x.to}${x.back_from && x.back_from !== x.to ? `, home from ${x.back_from}` : ''}`, x.airline, x.stops == null ? null : x.stops ? plural(x.stops, 'change') : 'Direct'].filter(Boolean).join(' · ') }),
    x.out ? h('p', { class: 'small fc-leg', text: `Out: ${x.out}` }) : null,
    x.back ? h('p', { class: 'small fc-leg', text: `Back: ${x.back}` }) : null,
    fareFacts(d, x),
    bf ? h('p', { class: `small bud ${bf[0]}`, text: `${bf[1]}: about ${rough(cost.total)}, with about ${rough(cost.ground)} on the ground` }) : null,
    h('p', { class: 'small fc-when', text: x.recent ? 'A recent price, check it before booking' : `Checked ${checkedAt(x.at)}` }),
    apart ? h('p', { class: 'small', text: `Home from another airport: look for this fare on ${x.source} as a multi-city trip, or see each way on Trip.com.` }) : null,
    h('div', { class: 'acts' },
      apart ? [oneWay(x.from, x.to, x.depart), oneWay(x.back_from, x.from, x.return)] : h('button', { class: 'primary book', onclick: () => (book.url ? app.openLink({ kind: 'flight', url: book.url }).catch(() => {}) : openFlightLink({ from: x.from, to: x.to, depart: x.depart, return: x.return, adults: x.adults, children: kids })) },
        icon(ExternalLink), book.label),
      h('button', { class: 'ghost', disabled: ui.busy, onclick: () => startFrom(d, x) }, `Plan ${d.name} with it`, icon(ArrowRight))));
}
// One Find flights button, as on a trip's flight legs: Got a Plan's own search, recent Aviasales prices from every home
// airport first (when the server has them), then airline fares from the main one.
const findTitle = () => (viaAssistant() ? 'Your assistant searches for fares and saves them here' : !ownSearch() ? 'Your assistant searches the flight sites you picked'
  : [N.flights.recent ? 'Recent Aviasales prices from each of your airports' : null, N.flights.live ? 'live airline fares' : 'demo fares'].filter(Boolean).join(', then '));
// The note under every group of partner links. It opens with "Affiliate links · Anzeige" because EU and German rules want paid
// links marked as advertising where they appear; the rest says what that means.
export const adNote = (sites) => h('p', { class: 'small foot' }, h('b', { text: 'Affiliate links · Anzeige' }), ` ${sites} links carry Got a Plan's partner ID: Got a Plan may earn a commission on a booking. The price you pay is the same.`);
export const commissionNote = () => adNote('Trip.com');
// A link to compare and book any flight on Trip.com, made on the server (with the partner ID when it has one)
export async function openFlightLink(args) {
  try { const r = await call('flight_link', args); await app.openLink({ kind: 'flight', url: r.structuredContent.url }); }
  catch (e) { showError(e.message || String(e)); }
}

// Find flights: Got a Plan's own search when it is picked (or nothing else is), and Claude for the connector sites picked
async function findAll(ids) {
  N.searchOpen = false;
  N.fromOpen = false;
  if (!await saved(...ids)) return;
  if (connectorsPicked(N.d).length || viaAssistant()) askSites(ids);
  if (ownSearch() && pickedSites(N.d).includes('pinroute')) await findOwn(ids);
}
function toggleSite(id) {
  const cur = pickedSites(N.d);
  const next = cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id];
  const list = next.length ? next : defaultSites();
  save({ sites: list }, `the traveller set the Flights step to search on: ${list.join(', ')}.`);
}
// Claude searches the connector sites picked, across the dates and every departure and arrival airport, and saves the
// fares with save_flight_deals; the planner follows until every site has reported for this search
function askSites(ids, exact = null) {
  const countries = ids.map(destById).filter(Boolean).map((d) => ({
    id: d.id, name: N.d.focus?.[d.id] ? `${d.name} (${N.d.focus[d.id].area})` : d.name,
    airports: (N.view.arrivals?.[d.id] || []).map((a) => a.code).slice(0, N.d.focus?.[d.id] ? 8 : 5),   // a focus: every airport in the area
    pairs: exact || pairsFor(N.d, N.view.windows?.[d.id], N.deals[d.id], Math.max(2, Math.floor(14 / ids.length))).slice(0, Math.max(2, Math.floor(14 / ids.length)) + 2),   // all countries together stay near 14 date pairs per site
    openJaw: N.view.openJaw?.[d.id] || [],
  })).filter((c) => c.airports.length);
  if (!countries.length) { showError('The search did not start. Try again in a moment.'); render(); return; }
  const wanted = connectorsPicked(N.d);
  const before = Object.fromEntries(wanted.map((id) => [id, N.d.siteStatus?.[id]?.at || '']));   // a site is done once its report changes: no clock to compare
  N.sitesRun = { before, wanted };
  const fares = () => ids.map((id) => (N.deals[id] || []).map((x) => `${x.depart}${x.return}${x.price}${x.source}${x.at || ''}`).join()).join('|'), had = fares();
  ask('sites', (viaAssistant() ? assistantMessage : sitesMessage)(N.d, { countries, homes: N.homes.map((a) => a.code).slice(0, 4), nearby: (N.view.nearbyHomes || []).map((a) => `${a.code} (${a.city}${a.country !== N.homes[0]?.country ? `, ${a.country}` : ''}, ${a.km} km)`), stops: N.stops, exact, currency: draftCurrency(N.d, home()?.country) }), {
    own: false, answer: false, poll: refresh, every: 6000, tries: viaAssistant() ? 20 : 150,   // an assistant with no flight search saves nothing: two minutes, then the button is back
    // outside Claude no site reports: the search is done once new fares are in
    done: () => (wanted.length ? wanted.every((id) => (N.d.siteStatus?.[id]?.at || '') !== before[id]) : fares() !== had),
  });
}

async function findOwn(ids) {
  const origins = N.homes.map((a) => a.code).slice(0, 8);
  ids.forEach((id) => { N.scan[id] = 'loading'; });
  render();
  for (const id of ids) {                           // one country at a time: each scan already runs its dates side by side
    const errors = [];
    if (N.flights.recent) {
      try { await call('scan_flight_deals', { country: id, origins, source: 'recent', ...stopsArg() }); } catch (e) { errors.push(e.message || String(e)); }
      await refresh(true);
    }
    try { await call('scan_flight_deals', { country: id, source: 'live', ...stopsArg() }); } catch (e) { errors.push(e.message || String(e)); }
    N.scan[id] = errors.length && !(N.deals[id] || []).length ? { error: errors[0] } : null;
    await refresh(true);
  }
  render();
}

// ---------------------------------------------------------------- flights the traveller already booked
// A quiet line under the search; the panel (ownflight.js) reads a pasted booking with Claude or takes the flights as
// filled in, and the trip starts from them with add_booked_flight: no search, both flights booked, planned around their times.
// The whole step is optional: driving, or a train, or the way there is sorted already. The trip starts without a flight
// or a departure airport; its map and route steps work the same.
// The one country the traveller has chosen: the one picked in the chips, the only one, or the one they came in with
const onlyCountry = (rows) => rows.find((r) => r.d.id === N.only) || (rows.length === 1 ? rows[0] : null) || (N.d.country ? rows.find((r) => r.d.id === N.d.country) : null);
const kidsFor = (ages = [], adults = 1) => { const infants = Math.min(adults, ages.filter((a) => a < 2).length), children = Math.min(Math.max(0, 9 - adults), ages.length - infants); return { ...(children && { children }), ...(infants && { infants }) }; };

// Three ways forward while there are no fares, so nobody is stuck: Trip.com, the trip without flights, or connecting a
// flight site in Claude. Equal weight; it goes once fares are in.
// Which way was tapped is counted, anonymously: only the way's name goes to the server, and a failed count is never seen
const noteWay = (w) => { try { Promise.resolve(app.callServerTool({ name: 'note_link_opened', arguments: { kind: `way_${w}` } })).catch(() => {}); } catch { /* never in the way */ } };
function flightWays(rows, scanning) {
  const status = N.d.siteStatus || {};
  const missing = inClaude() ? pickedSites(N.d).find((id) => status[id]?.status === 'not_connected') : null;
  if (!missing && (ownSearch() || rows.some((r) => r.list.length))) return null;   // with Got a Plan's own search on, only a site that isn't connected brings it
  const site = siteById(missing || defaultSites()[0])?.name || 'Kiwi.com';
  const only = onlyCountry(rows), from = N.homes[0]?.code, to = only ? N.view.arrivals?.[only.d.id]?.[0]?.code : null;
  const depart = N.dates.out || (N.d.from > today() ? N.d.from : today()), back = N.dates.back || addDays(depart, N.d.minNights);
  const trip = !from ? 'Add where you fly from first' : !only ? 'Pick one country first' : !to ? `No airport known for ${only.d.name}` : null;
  const tripSub = trip || `${from} → ${to}, ${dm(depart)} to ${dm(back)}. Change them there.`;
  const way = (ic, label, sub, props) => h('button', { class: 'fway', type: 'button', ...props }, icon(ic), h('b', { text: label }), h('span', { class: 'small', text: sub }));
  return h('section', { class: 'fways', 'aria-label': 'Ways forward' },
    h('p', { class: 'fways-head', text: missing ? `${site} isn't connected in your Claude yet. Three ways forward:` : 'Three ways forward' }),
    h('div', { class: 'fways-grid' },
      way(ExternalLink, 'See flights on Trip.com', tripSub, { disabled: !!trip, onclick: () => (noteWay('tripcom'), openFlightLink({ from, to, depart, return: back, adults: N.d.adults, ...kidsFor(N.d.children, N.d.adults) })) }),
      // Always open: with several countries still in the running, it asks which one, right below
      way(ArrowRight, 'Plan the trip now, add flights later', only ? `Start ${only.d.name}, flights stay on your list` : 'Choose the country next', only
        ? { disabled: ui.busy, onclick: () => (noteWay('later'), startLater(only.d)) }
        : { 'aria-expanded': String(!!N.laterOpen), ...(N.laterOpen && { 'aria-controls': 'later-pick' }), onclick: () => { N.laterOpen = !N.laterOpen; render(); } }),
      !inClaude() ? way(Sparkles, 'Ask your assistant for fares', !N.homes.length ? 'Add where you fly from first' : 'It searches and saves them here', { disabled: scanning || !!waiting.sites || !N.homes.length || !rows.length, onclick: () => findAll(rows.map((x) => x.d.id)) })
      : way(Plug, `Connect ${site}`, 'Search fares inside Claude', { 'aria-expanded': String(!!N.connectOpen), onclick: () => { N.connectOpen = !N.connectOpen; if (N.connectOpen) noteWay('connect'); render(); } })),
    !only && N.laterOpen ? h('div', { class: 'later-pick', id: 'later-pick', role: 'group', 'aria-label': 'Which country, flights later' },
      rows.map((r) => h('button', { class: 'chip', type: 'button', disabled: ui.busy, onclick: () => (noteWay('later'), startLater(r.d)) }, `Start ${r.d.name}`))) : null,
    inClaude() && N.connectOpen ? connectHelp([missing || defaultSites()[0]], { reported: !!missing }) : null);
}
// With fares in, the way without a flight stays within reach as one quiet line
function noFlightLine(rows) {
  const only = onlyCountry(rows);
  return only ? h('p', { class: 'small own-line' }, 'No flight needed? ', h('button', { class: 'link', disabled: ui.busy, onclick: () => startWithout(only.d) }, `Plan ${only.d.name} without flights`)) : null;
}
// The line on official travel advice a new trip comes with (adviceNote in src/app.mjs): the assistant reads it in what the planner tells it
const adviceOf = (r) => (r?.structuredContent?.advice ? ` ${r.structuredContent.advice}` : '');
async function startWithout(c) {
  const said = saidGround();
  let r = await start(() => go('start_trip_without_flights', { country: c.id, ...(said.ground && said.drive && { self_drive: true }) }));
  const advice = adviceOf(r);
  if (r && said.ground && said.there) r = (await go('update_trip', { trip_id: r.structuredContent.trip.id, getting_there: said.there })) || r;
  if (r) tell(`the traveller started the trip "${r.structuredContent.trip.name}" (trip_id "${r.structuredContent.trip.id}") in ${c.name} without any flight: they get there themselves. Its route is one stop so far unless it is a short trip. Don't ask for an airport.${advice}`);
}
// Flights later: they will fly, so the airport they typed goes onto the trip and the flights there and back stay on its
// list, still to choose. Without an airport yet, the trip asks for it first (ui/todo.js)
async function startLater(c) {
  const [from, ...more] = N.homes.map((a) => a.code);
  const made = await start(() => go('start_trip_without_flights', { country: c.id }));
  if (!made) return;
  const { id, name } = made.structuredContent.trip;
  const r = await go('update_trip', { trip_id: id, getting_there: 'fly', ...(from && { home_airport: from }) });
  const on = !!r?.structuredContent.legs.some((l) => l.kind === 'out');
  tell(`the traveller started the trip "${name}" (trip_id "${id}") in ${c.name} and adds the flights later. ${on
    ? `The flights from ${from} and back are on its route, still to choose${more.length ? `; they can also leave from ${more.join(', ')}` : ''}.`
    : `They fly${from ? ` from ${from}` : ', but from where is not known yet: ask when flights come up'} (update_trip with getting_there "fly" and home_airport puts the flights on its route).`} Its route is one stop so far unless it is a short trip. Plan the trip first, and look for fares when they ask.${adviceOf(made)}`);
}
// Their own words said by car, by train or no flights: the trip without a fare comes first, the search stays below it
const saidGround = () => (N.d.wishes ? readBrief(N.d.wishes, today()).fields : {});
function groundFirst(c) {
  return c && saidGround().ground ? h('section', { class: 'banner', 'aria-label': 'Without flights' },
    h('h3', { text: 'You need no flight for this trip' }),
    h('p', { class: 'meta', text: 'The route starts right away, with the way there on it. The fares below are for when you change your mind.' }),
    h('div', { class: 'acts' }, h('button', { class: 'primary', id: 'no-flights', disabled: ui.busy, onclick: () => startWithout(c) }, `Plan ${c.name} without flights`, icon(ArrowRight)))) : null;
}
const ownLine = () => h('p', { class: 'small own-line' }, 'Booked your flights already? ', ownLink('new', 'Start from your flights'));
const ownTrip = {
  mode: 'trip',
  save: async (args) => {
    const r = await start(() => go('add_booked_flight', args));
    if (r) tell(`the traveller started the trip "${r.structuredContent.trip.name}" (trip_id "${r.structuredContent.trip.id}") from flights they booked themselves: ${args.out.from} → ${args.out.to} on ${args.out.date}, home ${args.back.from} → ${args.back.to} on ${args.back.date}. Both are marked booked. Its route is one stop so far.${adviceOf(r)}`);
    return r;
  },
  ask: (words, key) => {
    const since = N.d.booked?.at || '';
    ask(key, `I already booked my flights for a new trip. Here is my booking, or what I know of it: """${words}""". Read the flights from it: airports as IATA codes, the day each flight leaves, departure and arrival times as local times on the ticket, the day it lands when that is later, flight numbers, the airline, the booking reference and what I paid if it says. Save them in Got a Plan with add_booked_flight, without trip_id: out is the flight there, back the flight home${N.d.adults ? `, adults ${N.d.adults} unless the booking says otherwise` : ''}. If there is no flight home, ask me how many nights I stay first. If something can't be read, ask me rather than guess. Don't search for flights. In the chat, one line on what you saved is enough; the planner I'm looking at opens the trip.`,
      { poll: refresh, done: () => (N.d.booked?.at || '') > since, then: () => go('open_planner', { trip_id: N.d.booked.trip }), answer: false, tries: 45 });
  },
};

async function startFrom(d, x) {
  const r = await start(() => go('start_trip_from_flight', { deal_id: x.id }));
  if (r) tell(`the traveller started the trip "${r.structuredContent.trip.name}" (trip_id "${r.structuredContent.trip.id}") from the fare ${x.from} → ${x.to} on ${x.depart}, back ${x.return}, ${money(x.price, x.currency)} for ${x.adults + (x.children || 0)}. Its route is one stop so far.${adviceOf(r)}`);
}

// ---------------------------------------------------------------- Country (I know where)
function countryStep() {
  const d = destById(N.d.country), list = h('div', { class: 'regions', id: 'c-list' }, countryGroups());
  return [
    head('Where do you want to go?', 'Pick a country. Next come its best months and what flights cost.'),
    h('div', { class: 'acwrap' }, icon(Search), h('input', { id: 'c-q', type: 'search', placeholder: 'Vietnam, Japan, Peru…', value: N.q, autocomplete: 'off', 'aria-label': 'Find a country',
      oninput: (e) => { N.q = e.target.value; list.replaceChildren(...countryGroups()); } })),
    wishBox(),
    list,
    // A tap on a country goes on by itself; Next is for the one chosen before
    d ? stepNav(null, [`Next: best time for ${d.name}`, () => toStep('flights')], `${d.name} chosen`) : null,
  ];
}
// By region: on a phone a row each to swipe through, unless a name is looked for
function countryGroups() {
  const q = N.q.trim().toLowerCase();
  const list = DESTS.filter((d) => !q || d.name.toLowerCase().includes(q) || d.region.toLowerCase().includes(q));
  const groups = REGIONS.filter((r) => list.some((d) => d.region === r)).map((r) => h('section', { class: 'region' }, h('h3', { text: r }),
    h('div', { class: `picks-grid${narrow() && !q ? ' see-row' : ''}` }, list.filter((d) => d.region === r).map((d) => h('button', { class: 'dp', 'aria-label': `${d.name}, best ${bestMonthsText(d)}`, 'aria-pressed': String(N.d.country === d.id), onclick: (e) => pickCountry(d.id, e.currentTarget), ...lights(d) },
      face(d), h('span', { class: 'small', text: `Best ${bestMonthsText(d)}` }))))));
  return groups.length ? groups : [h('p', { class: 'meta', text: `No country matches. Got a Plan has weather and prices for ${DESTS.length} countries so far.` })];
}
// The photo on what was tapped grows into the next step's picture (planner.css, nt-face), unless that step does not come
let grows = null;
function growFrom(el) {
  if (grows) grows.style.viewTransitionName = '';
  grows = el?.querySelector('.dthumb > :first-child, .wa-ph') || null;
  if (grows) grows.style.viewTransitionName = 'nt-face';
}
export const growing = () => !!grows?.isConnected;
async function growInto(el, run) { growFrom(el); const ok = await run(); if (!ok) growFrom(null); return ok; }
const pickCountry = (id, from) => growInto(from, () => save({ country: id, step: 'season', way: 'where' }, `the traveller chose ${destById(id)?.name} for a new trip.`));

// ---------------------------------------------------------------- Best time (I know where)
// Place first: with a place and no dates, the days can be planned before the month is chosen. The trip starts without
// dates (Day 1, Day 2 and so on); hotel searches, flights and the calendar wait until the traveller adds them.
function daysFirst(d) {
  const where = N.d.focus?.[d.id]?.area || d.name;
  return h('div', { class: 'acts days-first' },
    h('button', { id: 'days-first', disabled: ui.busy, onclick: () => startUndated(d, where) }, 'Plan the days first', icon(ArrowRight)),
    h('span', { class: 'small', text: 'No dates needed yet.' }));
}
async function startUndated(d, where) {
  const r = await start(async () => {
    // The assistant may have made this trip already, since the planner last looked: then that one opens, not a second
    const made = await call('plan_new_trip', {}).then((x) => x.structuredContent?.draft?.made, () => null);
    if (!made?.trip || made.edited || made.country !== d.id) return go('start_trip_without_flights', { country: d.id });
    await go('open_planner', { trip_id: made.trip });
    return null;
  });
  // They fly from an airport they have named: it goes along, so the flights are on the list once the trip has dates
  const from = N.homes[0]?.code;
  if (r && from && !saidGround().ground) await go('update_trip', { trip_id: r.structuredContent.trip.id, home_airport: from });
  if (r) tell(`the traveller started the trip "${r.structuredContent.trip.name}" (trip_id "${r.structuredContent.trip.id}") in ${where} without dates: its days are numbered, Day 1 to Day ${r.structuredContent.stops.reduce((n, x) => n + x.nights, 0) + 1}. Don't ask for dates or an airport. Save the well-known sights and a few places to eat for ${r.structuredContent.stops[0].place} with save_local_picks, so the days fill.`);
}
const W = { G: [100, 'Good'], o: [55, 'Mixed'], x: [22, 'Poor'] };
// The year ahead for a country: every month's cheapest fare found so far, whatever its weather (the server reads them
// from every fare kept), so what the off season saves shows next to the good months
function monthFares(d) {
  const ms = nextMonths(today());
  const all = N.deals[d.id] || [], monthly = N.monthly[d.id] || {};
  const cheapest = (mo) => monthly[mo.ym] || all.filter((x) => x.depart.startsWith(mo.ym)).sort((a, b) => dealPPeur(a) - dealPPeur(b))[0] || null;
  const priced = ms.filter(cheapest);
  const byPrice = (a, b) => dealPPeur(cheapest(a)) - dealPPeur(cheapest(b));
  const top = priced.filter((mo) => d.months[mo.m] === 'G').sort(byPrice)[0] || priced.filter((mo) => d.months[mo.m] === 'o').sort(byPrice)[0] || null;
  const busy = monthsBusy(d), best = holdBest(d, top, ms, cheapest, busy);
  return { ms, cheapest, priced, best, busy, off: busy ? null : offSeason(d, priced, best, cheapest) };
}
// While months are still being searched (the app's own search or the assistant pricing them), the cheapest good month
// stays the one first shown, so the banner and the marked month don't jump from month to month as fares arrive; once
// the search is done they move, at most once, to the cheapest good month of all
const heldBest = {};
// one flag per country for the whole of Find flights (year look-up and month searches), so the hold neither lets go
// between the two nor shows on another country while this one is searched
const monthsBusy = (d) => N.scan[`f|${d.id}`] === 'loading' || !!waiting[`months|${d.id}`];
function holdBest(d, top, ms, cheapest, busy) {
  if (!busy) { delete heldBest[d.id]; return top; }
  const held = ms.find((mo) => mo.ym === heldBest[d.id] && cheapest(mo));
  if (held) return held;
  if (top) heldBest[d.id] = top.ym;
  return top;
}
// The year ahead, a tile a month to tap: its weather, golden where it is good, and under it the cheapest fare found so far.
// Before a month is chosen the cheapest good one is marked; above the flights (chosen) the months the trip can leave in
// are, and the tiles are small, since the fares are the point there.
function monthGrid(d, { chosen = false } = {}) {
  const { ms, cheapest, best, off } = monthFares(d), sky = climateOf(d, N.d.focus?.[d.id]?.airports?.[0]);
  // the last day a trip of the longest length can still leave on
  const last = addDays(N.d.until, -N.d.maxNights) >= N.d.from ? addDays(N.d.until, -N.d.maxNights) : N.d.until;
  const on = (mo) => (chosen ? mo.from <= last && mo.to >= N.d.from : best === mo);
  const priced = ms.filter(cheapest), short = tilePrices(priced.map((mo) => ({ pp: dealPP(cheapest(mo)), currency: cheapest(mo).currency })));
  const seeks = (mo) => N.scan[`m|${mo.ym}`] === 'loading' || N.scan[`y|${d.id}`] === 'loading', fares = priced.length > 0 || ms.some(seeks);
  const deal = (mo) => { const x = cheapest(mo); return !!x && ['deal3', 'deal2'].includes(dealLabel(dealRatio(x))?.[0]); }, deals = ms.some(deal);
  // Until the numbers are here, and where there are none, a bar: the taller, the better the weather
  const drawn = (mo) => (chosen ? sky?.warm?.(mo.m) : sky ? sky.draws?.(mo.m) : climateRoom(d)) || h('span', { class: `mbar w${d.months[mo.m]}` }, h('span', { style: `height:${W[d.months[mo.m]][0]}%` }));
  return h('section', { class: `months${chosen ? ' chosen' : ''}${sky?.since < 1600 ? ' anim' : ''}`, style: sky?.since < 1600 ? `--since:${Math.round(sky.since)}ms` : null, 'aria-label': 'Weather and fares by month', 'aria-busy': sky ? null : 'true' },
    chosen ? null : h('p', { class: 'meta', text: 'Tap a month to see its flights.' }),
    h('div', { class: 'mgrid' }, ms.map((mo, i) => {
      const c = d.months[mo.m], x = cheapest(mo), says = sky?.says?.(mo.m);
      return h('button', { id: `m-${mo.ym}`, class: `mcell${c === 'G' ? ' good' : ''}${on(mo) ? ' sel' : ''}${off?.mo === mo ? ' save' : ''}`, style: `--i:${i}`, 'aria-pressed': chosen ? String(on(mo)) : null,
        'aria-label': `${MONTHS[mo.m]} ${mo.year}: ${[`${W[c][1].toLowerCase()} weather`, says, x && `from ${money(dealPP(x), x.currency)} ${perPerson(x)}`].filter(Boolean).join(', ')}`, onclick: () => pickMonth(d, mo) },
        drawn(mo),
        h('span', { class: 'mlbl', text: MON[mo.m] }),
        fares ? h('span', { class: 'mprice', text: seeks(mo) ? '…' : x ? short.text[priced.indexOf(mo)] : '' }) : null,
        deals ? h('span', { class: 'mdeal', text: deal(mo) ? 'Deal' : '' }) : null);
    })),
    priced.length ? h('p', { class: 'small', text: `Under each month, the cheapest return per person${N.d.suitcase ? ' with a suitcase' : ''}${short.currency ? ` in ${short.currency}` : ''} found so far, of ${nightsRange()} nights where there is one.` }) : null,
    chosen ? null : h('p', { class: 'small mkey' }, [...(sky?.keys || []), ['k-good', 'Good time to go']].map(([k, l]) => h('span', {}, h('i', { class: k }), l))),
    chosen || sky?.again ? null : h('p', { class: 'small mabout' }, sky ? [h('span', { text: sky.peaks }), ` ${sky.about}`] : 'Looking up the weather of the last ten years…'),
    !chosen && sky?.again ? h('p', { class: 'small mabout' }, 'The weather by month could not be loaded just now. ', h('button', { class: 'link', onclick: sky.again }, 'Try again')) : null,
    off && !chosen ? h('p', { class: 'offseason' }, h('span', { class: 'off-ic' }, icon(PiggyBank)),
      h('span', {}, h('b', { text: `${MONTHS[off.mo.m]} saves ${money(off.save, off.x.currency)} per person` }),
        h('span', { class: 'small', text: ` · from ${money(dealPP(off.x), off.x.currency)}, ${W[d.months[off.mo.m]][1].toLowerCase()} weather, against ${money(dealPP(cheapest(best)), off.x.currency)} in ${MONTHS[best.m]}` })),
      h('button', { class: 'link', onclick: () => pickMonth(d, off.mo) }, `See ${MON[off.mo.m]} flights`)) : null);
}
function seasonStep() {
  const d = destById(N.d.country);
  if (!d) return [head('Best time to go'), h('div', { class: 'empty' }, h('p', { text: 'Pick a country first.' }), h('button', { class: 'primary', onclick: () => goStep('country') }, 'Choose a country'))];
  const check = monthsToCheck(d, today());
  const { ms, cheapest, priced, best, busy } = monthFares(d);
  const scanning = busy || check.some((mo) => N.scan[`m|${mo.ym}`] === 'loading') || N.scan[`y|${d.id}`] === 'loading';
  const unpriced = ms.filter((mo) => !cheapest(mo));
  return [
    head(`When is best for ${N.d.focus?.[d.id] ? `${N.d.focus[d.id].area}, ${d.name}` : d.name}?`, d.why, { art: () => photoOfCountry(d), more: N.d.datesSet === false ? daysFirst(d) : null }),
    groundFirst(d),
    monthGrid(d),
    // What a fare in each month goes by, and the button that looks them up
    box(
      h('h3', { text: 'What does each month cost?' }),
      fromField('s'),
      h('div', { class: 'field' }, h('span', { text: 'Trip length' }), lengthChips()),
      h('div', { class: 'grid2' }, field('Adults', numInput('s-adults', N.d.adults, 1, 9, (v) => save({ adults: v })), 's-adults'), field('Children\'s ages (optional)', agesInput('s-kids', N.d.children, (v) => save({ children: v })), 's-kids')),
      ownSearch() || !unpriced.length || !N.homes.length ? null : h('div', { class: 'acts' },
        h('button', { class: priced.length ? 'ghost' : '', disabled: busy, onclick: unlessRefused(() => askMonths(d, unpriced)) }, icon(Sparkles),
          busy ? 'Your assistant is pricing the months…' : unpriced.length === 1 ? `Ask your assistant to price ${MONTHS[unpriced[0].m]}` : priced.length ? `Ask your assistant to price the other ${unpriced.length} months` : 'Ask your assistant for a fare in every month')),
      !ownSearch() ? null : h('div', { class: 'acts' },
        h('button', { class: best ? '' : 'primary', disabled: scanning || !N.homes.length,
          title: `${N.flights.recent ? 'The cheapest recent Aviasales price for each month ahead, then ' : ''}${N.flights.live ? 'live airline fares' : 'demo fares'} in ${check.map((mo) => MON[mo.m]).join(', ')}`,
          onclick: unlessRefused(() => findMonths(d, check)) }, icon(Plane), scanning ? 'Searching…' : 'Find flights')),
      N.scan[`y|${d.id}`]?.error ? h('p', { class: 'note warn', text: N.scan[`y|${d.id}`].error }) : null,
      check.map((mo) => N.scan[`m|${mo.ym}`]?.error ? h('p', { class: 'note warn', text: `${MONTHS[mo.m]}: ${N.scan[`m|${mo.ym}`].error}` }) : null)),
    best ? h('section', { class: 'banner' },
      h('p', { class: 'eyebrow', text: busy ? 'Cheapest good month so far' : 'Cheapest good month' }),
      h('h3', { text: `${MONTHS[best.m]} ${best.year}: from ${money(dealPP(cheapest(best)), cheapest(best).currency)} ${perPerson(cheapest(best))}` }),
      h('p', { class: 'meta', text: `${W[d.months[best.m]][1]} weather · ${day(cheapest(best).depart)} → ${day(cheapest(best).return)} · ${cheapest(best).airline}` }),
      busy ? h('p', { class: 'meta held', role: 'status', text: 'Still searching other months; this may change.' }) : null,
      h('div', { class: 'acts' }, h('button', { class: 'primary', onclick: () => pickMonth(d, best) }, `See flights in ${MONTHS[best.m]}`, icon(ArrowRight)))) : null,
    stepNav(['Country', () => goStep('country')], null),
  ];
}
// The month that saves the most against the cheapest good one, when it is a mixed or poor one and saves at least a tenth
function offSeason(d, priced, best, cheapest) {
  if (!best) return null;
  const base = dealPP(cheapest(best)), cur = cheapest(best).currency;
  const mo = priced.filter((x) => x !== best && d.months[x.m] !== 'G' && cheapest(x).currency === cur).sort((a, b) => dealPPeur(cheapest(a)) - dealPPeur(cheapest(b)))[0];
  if (!mo) return null;
  const x = cheapest(mo), save = base - dealPP(x);
  return save >= Math.max(20, base * 0.1) ? { mo, x, save } : null;
}
// Once, when the traveller asks: Claude prices the months still without a fare with their own flight-search sites
// (Kiwi.com searches a whole month at a time) and keeps the cheapest of each with save_flight_deals
async function askMonths(d, list) {
  if (!await saved(`f|${d.id}`)) return;
  const names = connectorsPicked(N.d).map((id) => siteById(id)?.name).filter(Boolean);
  const tos = (N.view.arrivals?.[d.id] || []).map((a) => a.code).slice(0, N.d.focus?.[d.id] ? 4 : 3);
  ask(`months|${d.id}`, [
    `For my new trip in Got a Plan: find the cheapest return flight in each of these months to ${d.name} (country "${d.id}"), ${list.map((mo) => `${MONTHS[mo.m]} ${mo.year}`).join(', ')}, with ${inClaude() ? `my flight-search connectors in Claude${names.length ? ` (${names.join(', ')})` : ''}` : 'whatever flight search you have'}.`,
    `From ${N.homes.map((a) => a.code).slice(0, 2).join(' or ')} to ${tos.join(', ')}, ${travellers(N.d.adults, N.d.children)}, ${nightsRange()} nights, prices in EUR where the site lets me choose.${inClaude() ? ' With Kiwi.com, one search per month: departureDate the month\'s first day, departureDateTo its last day, sort price.' : ''}`,
    N.d.suitcase ? BAG_ASK : null,
    `Keep it to one or two searches per month. Save the cheapest fare of each month with save_flight_deals (country "${d.id}"). Then say in one line which month is cheapest. This is one search now, not something to repeat or watch.`,
  ].filter(Boolean).join(' '), { own: false, answer: false, poll: refresh, every: 8000, tries: 30, done: () => list.every((mo) => N.monthly[d.id]?.[mo.ym]) });
}
// Another month is a fresh calendar: days picked in the month before would leave the list empty (save() sets the new
// dates before the server answers, so takeNew cannot see the change)
function pickMonth(d, mo) {
  if (mo.from !== N.d.from) { N.dates = {}; N.searchOpen = false; }
  return save({ from: mo.from, until: addDays(mo.to, N.d.maxNights), compare: [d.id], step: 'flights' });
}

async function quickMonths(d, check) {
  check.forEach((mo) => { N.scan[`m|${mo.ym}`] = 'loading'; });
  render();
  for (const mo of check) {
    // back by the month's last day plus the usual trip length, so every departure tried falls inside the month
    const latest = addDays(mo.to, Math.round((N.d.minNights + N.d.maxNights) / 2));
    try { await call('scan_flight_deals', { country: d.id, earliest: mo.from, latest, dates: 2, source: 'live' }); N.scan[`m|${mo.ym}`] = null; }
    catch (e) { N.scan[`m|${mo.ym}`] = { error: e.message || String(e) }; }
    await refresh(true);
  }
  render();
}
async function findMonths(d, check) {
  if (!await saved(`f|${d.id}`)) return;
  N.scan[`f|${d.id}`] = 'loading';
  try {
    if (N.flights.recent) await quickYear(d);
    await quickMonths(d, check);
  } finally { N.scan[`f|${d.id}`] = null; render(); }
}
// Recent prices: the cheapest fare for every month of the coming year in one look-up
async function quickYear(d) {
  N.scan[`y|${d.id}`] = 'loading';
  render();
  try { await call('scan_flight_deals', { country: d.id, by_month: true }); N.scan[`y|${d.id}`] = null; }
  catch (e) { N.scan[`y|${d.id}`] = { error: e.message || String(e) }; }
  await refresh(true);
}
// Used by the start screen
export const startWay = (way) => inLine(() => go('plan_new_trip', { way, step: way === 'where' ? 'country' : 'when', fresh: true }));
export const startCountry = (country, from) => growInto(from, () => inLine(() => go('plan_new_trip', { way: 'where', country, step: 'season', fresh: true })));
export const continueDraft = () => inLine(() => go('plan_new_trip', {}));
