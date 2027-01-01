// The Got a Plan planner, shown inside Claude. Three screens share one view:
//   the start screen (home.js): a new trip from the traveller's words (or set up by hand) and the traveller's trips;
//   the new-trip planner (newtrip.js): When → Where → Flights, or Country → Best time and flights;
//   a trip (this file): in the chat a compact card with the nights strip, a small map and the next step; full screen the
//   whole trip day by day beside the map (below it on phones), and from there a stop's or a leg's own page.
// It talks to the Got a Plan server through the host (callServerTool), asks Claude, on the traveller's own plan, for the
// work that needs a model (sendMessage), and tells Claude what changed (updateModelContext).
import { applyDocumentTheme, applyHostStyleVariables, applyHostFonts } from '@modelcontextprotocol/ext-apps';
import { CalendarPlus, Plane, Ship, Car, Footprints, MapPin, Check, Plus, Minus, ExternalLink, ChevronLeft, ChevronRight, Maximize2, MessageSquare, Route, BedDouble, Sparkles, PartyPopper, Ticket, ArrowRight, CircleCheck, Bus, TrainFront, CarTaxiFront, MapPinPlus, Shuffle, Pin, PinOff, RotateCcw, Coffee, Star, Waves, Baby, Moon, ShieldCheck, SprayCan, CalendarClock, UtensilsCrossed, House, CircleParking, Accessibility } from 'lucide';
import { searchWith } from './sources.js';
import { allowTip } from './allowtip.js';
import { app, ui, inClaude, $, onRender, onShow, canFull, isFull, canPip, isPip, layout, narrow, lay, plain, textOf, showError, stillSaid, call, setMode, setHere, tell, ask, lookNow, waiting, answers, answerKey, loadAnswers } from './core.js';
import { answerBlock } from './answer.js';
import { h, s, icon, pageTitle, day, dayNo, longDay, span, spanYear, days, plusDays, nightsTxt, nightsPrice, money, paidMoney, clock, today as realToday, plural, travellers, whoGoes, listed, setDayOne } from './dom.js';
import { takeHome, homeCard, homeScreen } from './home.js';
import { saveButton, saveRow } from './account.js';
import { takeNew, newCard, newSteps, newScreen, newKey, commissionNote, adNote, openFlightLink, refresh as refreshNew } from './newtrip.js';
import { navBar, navTabs } from './nav.js';
import { airMapDialog, airMapOpen, closeAirMap } from './airmap.js';
import { tripMenu, tripDialog, openPanel, closeDialog, openConfirm, bookedRows, openEdit, openHome } from './tripmenu.js';
import { applyInsets, markOf, findMark, holdKeys } from './keyboard.js';
import { holdRedraw, leaveBox } from './hold.js';
import { mayShow, onMixed, onTheWay, stopNow } from './late.js';
// The children for a flight search: under 2 fly on a lap as infants, the rest have a seat
const whoTravels = () => whoGoes(V.trip);
const kidsArgs = (ages = [], adults = 1) => { const infants = Math.min(adults, ages.filter((a) => a < 2).length), children = Math.min(Math.max(0, 9 - adults), ages.length - infants); return { ...(children && { children }), ...(infants && { infants }) }; };
import { scene } from './scene.js';
import { picture, creditsFor, creditEl } from './photo.js';
import { stageEl, updateStage, watchStage, stopPlay, playing, cityLive } from './stage.js';
import { moveBar } from './tripbar.js';
import { initFollow, look, goTo, stay, fits, holdPlace, reveal } from './follow.js';
import { builderOn, builderIdle, openBuilder, closeBuilder, builderList, builderMapEl, updateBuilderMap, builderSync } from './builder.js';
import { filtered, filterBar, quotes, dateStrip, searching, fareCard, standouts, clearFilters } from './fares.js';
import { flightTimes, hhmmOf, clock24, daysOnWay } from './flightline.js';
import { ownLink, ownPanel } from './ownflight.js';
import { initPicks, picksSection, stopDays, daysOnMap, openPlan, pickQ } from './picks.js';
import { driveTime, rideTime } from './days.js';
import { goesAt, todayLine, tripWhen } from './today.js';
import { initTaste, tasteCard, likeChips } from './taste.js';
import { todoList, tripProgress, tripOver, noBooking, ownStay, isOwn, OWN_PLACE, wayThere } from './todo.js';
import { initSee, cardFocus, seeRow, shown, keepTaps } from './see.js';
import { initWhere, whereRow, findHotels, areaPicked, areaPins, hotelPins, nearText, optionArgs } from './where.js';
import { typedAmount } from './amount.js';
import { budgetRow, budgetDetail, bookingInfo, costLine, formsFor, openForm, openKept, ownPlace } from './costs.js';
import { ASK_DATES, noteRest, refOf, withRef, bookedAt, offList, offLine } from './note.js';
import { headsOf, forHeads, otherHeads, headsNote } from './heads.js';
import { cancelDay, cancelText, cancelUntil } from './cancel.js';
import { wayWord, chosenWord, waysOf, legWord, legNoun, accessWord, farPort } from './rides.js';
import { siteById } from '../src/sites.mjs';
import { SHORT_TRIP_NIGHTS, returnOpen } from '../src/discover.mjs';

// iOS shows :active on a press only once the page listens for touches: presses answer the moment a finger lands
document.addEventListener('touchstart', () => {}, { passive: true });

let screen = null;         // 'home', 'new' or 'trip'
let V = null;              // the trip as the server sent it
let MAP = null;            // its map (coastline and stop positions), from the result's _meta, shaped like the trip
let MINI = null;           // the same, small and wide, for the card in the chat
let ROUTES = null;         // the route options' map: one coastline, points per option
let comparing = false;     // a planned trip showing its route options again
let previewId = null;      // the option shown on the map
let sel = null;            // { kind: 'stop', index } or { kind: 'leg', key }
let pane = 'list';         // the trip's page ('list') or the page of the stop or leg picked ('detail')
const tours = {};          // trip id|stop|place → { state, list, more, error, kept }
const fares = {};          // leg key → { state, fares, note, live, error, filter, sort, facets, calendar, compare }
const alsoHotels = {};     // stay key + dates → [{ site, url }]: the other hotel programmes that are on, from hotel_link
const esim = {};           // trip id → { state, offers }: eSIM links for countries outside the traveller's roaming area, from find_esim
const rides = {};          // ground leg key → { state, who, sites, error }: where to book it for `who` travellers, from find_transport

const MODE = { flight: Plane, ferry: Ship, train: TrainFront, road: Car };
// A ferry or road leg by the ride saved for it: a bus, a train, a speedboat...
const RIDE = { ferry: Ship, speedboat: Ship, bus: Bus, minivan: Bus, train: TrainFront, taxi: CarTaxiFront, combined: Bus, drive: Car, walk: Footprints, flight: Plane };
const legIcon = (l) => (l.selfDrive ? MODE.road : l.mode !== 'flight' && RIDE[waysOf(l)[0]]) || MODE[l.mode] || Plane;
const legByKey = (k) => V.legs.find((l) => l.key === k);
const route = (k) => String(k).split('|').slice(0, 3).join('|');          // a leg without its date
const isSel = (kind, id) => sel && sel.kind === kind && (kind === 'stop' ? sel.index === id : sel.key === id);

// ---------------------------------------------------------------- the whole view
// Each screen and layout has its own frame, built once; renders fill it, so scroll positions and focus stay put.
function frame(kind, build) {
  const el = $('screen');
  if (el.dataset.kind !== kind) { el.dataset.kind = kind; delete el.dataset.shows; el.replaceChildren(...build()); arrivals.clear(); }
  return el;
}
// Arrivals play once. What an element shows is rebuilt on every redraw, so its new children go on from --since, the time
// that has passed since it first came: one still under way carries on, one that is over stays put. True when it is new.
const arrivals = new Map();
function arrive(el, name, what = '') {
  const key = `${V.trip.id}|${what}`, was = arrivals.get(name), now = performance.now(), fresh = was?.key !== key;
  if (fresh) arrivals.set(name, { key, at: now });
  const since = fresh ? 0 : now - was.at;
  el.classList.toggle('enter', since < 2000);
  el.style.setProperty('--since', `${Math.round(since)}ms`);
  return fresh;
}
// A postcard on top: the picture, the name over it, a small map or the trip's menu on the right
const cardFrame = () => [
  h('header', { class: 'top hero', id: 'hero' }, h('div', { class: 'hero-art', id: 'hero-art' }), h('div', { class: 'hero-shade' }),
    h('div', { class: 'titles' }, h('p', { id: 'eyebrow', class: 'eyebrow', hidden: true }), h('h1', { id: 'name' }), h('p', { id: 'sub', class: 'meta' })),
    h('div', { id: 'side', class: 'side' })),
  h('div', { id: 'progress', class: 'progress', hidden: true }), h('p', { id: 'status', class: 'meta', hidden: true }),
  h('div', { id: 'strip' }),
  // The card's two actions sit together at the bottom: the next step and Open planner
  h('div', { class: 'card-foot' }, h('div', { id: 'next', class: 'next-wrap', hidden: true }), h('div', { id: 'open-row', class: 'open-row', hidden: true })),
];
// The planner itself: one page beside the map, or on a phone below it. It is the trip, day by day, or the stop or leg
// opened from it; the name and what is next stand on top of the trip's own page only
const tripFrame = () => [h('main', { id: 'panes', class: 'panes' },
  h('div', { id: 'panel', class: 'panel' },
    h('header', { class: 'trip-head', id: 'hero' }, h('div', { class: 'titles' }, h('p', { id: 'eyebrow', class: 'eyebrow' }), h('h1', { id: 'name' }), h('p', { id: 'sub', class: 'meta' })), h('div', { id: 'side', class: 'side' })),
    h('div', { id: 'progress', class: 'progress' }), h('div', { id: 'strip' }),
    h('section', { id: 'list', class: 'list', 'aria-label': 'Your trip, day by day' }), h('p', { id: 'status', class: 'meta', hidden: true }),
    h('section', { id: 'detail', class: 'detail' })),
  stageEl(), builderMapEl())];
const pageEl = () => $(narrow() ? 'screen' : 'panel');       // what scrolls
// A plan item the traveller tapped, shown on the map: the kept picks of the picked stop that have a position are small
// markers, the tapped one is picked out and the camera flies to it. Tapping it again, or another stop, lets go.
let focused = null;                      // { name, place, lonlat }
function focusPick(p, place, date, index) {
  stopPlay();
  // On the trip's page a card tapped is a card read: the map goes to it, and the list stays there
  if (onTrip()) { if (p) setAt(markEl(['spot', index, date, p.name].join('|'))); focused = null; stay(); return; }
  focused = p && Number.isFinite(p.lat) && Number.isFinite(p.lon) ? { name: p.name, place, lonlat: [p.lon, p.lat] } : null;
  if (focused && date) dayOn = { place, date };
  if (focused && sel?.auto) sel = { kind: 'stop', index: sel.index };        // a stop shown only because it comes first is picked by a tap on one of its plans
  stay();
}
const placesAt = (x) => (V.picks?.[x.place] || []).filter((p) => p.status !== 'skip' && p.kind !== 'stay' && Number.isFinite(p.lat) && Number.isFinite(p.lon)).map((p) => ({ name: p.name, kind: p.kind, want: p.status === 'keep', lonlat: [p.lon, p.lat], pic: pickQ(x, p) }));
// Where they could stay, or will: the hotel chosen; else the hotels found, numbered as their cards; else the areas suggested
function stayPins(st) {
  if (!st) return [];
  if (st.chosen) return hotelPins(st).filter((p) => p.want).map((p) => ({ ...p, n: null, home: true, label: true }));
  return st.options?.length ? hotelPins(st) : areaPins(st);
}
// What the map is about. On the trip's page that is what is being read there: a ride, a stop, one of its days or a place
// planned on it, each a mark of the page (ui/follow.js); at its top, and for the ways from and to home, the whole route.
// On the page of a stop or a leg it is that one
let at = null;                           // { key, kind, stop, date, name, slot, leg, nth: the day of the trip chosen, where that has no mark of its own }
const onTrip = () => pane === 'list' && !builderOn() && !choosing();
const between = (key) => { const l = legByKey(key); return !!l && l.after >= 0 && l.after < V.stops.length - 1; };
function mapSel() {
  if (!onTrip()) return sel?.kind === 'budget' || sel?.auto ? null : sel;
  return !at ? null : at.kind === 'leg' ? (between(at.leg) ? { kind: 'leg', key: at.leg } : null) : V.stops[at.stop] ? { kind: 'stop', index: at.stop } : null;
}
const markEl = (key) => $('list')?.querySelector(`[data-mark="${CSS.escape(key)}"]`) || null;
function setAt(el, nth = null) {
  const d = el?.dataset;
  at = d ? { key: d.mark, kind: d.kind, stop: Number(d.in), date: d.day, name: d.plan, slot: d.slot, leg: d.leg, nth } : null;
  dayOn = at && (at.kind === 'day' || at.kind === 'spot') ? { place: V.stops[at.stop]?.place, date: at.date } : null;
}
function readAt(el, nth) {
  setAt(el, nth);
  focused = null;
  nowRead();
  paintStage();
}
// After a redraw: a plan that went to another day, or off it, leaves the map on its day, or at its stop
function keepAt() {
  if (!at) return;
  const el = markEl(at.key);
  setAt(el || markEl(`day|${at.stop}|${at.date}`) || markEl(`stop|${at.stop}`), el && at.nth);
}
// What the map shows stands out in the list
function nowRead() { for (const el of $('list')?.querySelectorAll('[data-mark]') || []) el.classList.toggle('now', el.dataset.mark === at?.key); }
// The stops as parts of the bar on the map, each as long as its days; the day they move on belongs to where they sleep
const tripDay = (date) => days(V.trip.start, date) + 1;
const barParts = () => {
  const stays = V.stops.filter((x) => x.nights > 0);
  return stays.map((x, i) => ({ stop: x.index, place: x.place, from: i ? tripDay(x.arrive) : 1, to: i < stays.length - 1 ? tripDay(stays[i + 1].arrive) - 1 : tripDay(V.trip.end) }));
};
const onlyPlace = () => (new Set(V.stops.map((x) => x.place)).size === 1 ? V.stops.find((x) => x.nights > 0) || V.stops[0] : null);
// The stop whose city the map shows: the one picked, or the only place of a trip that has just one
const cityStop = () => { const at = mapSel(); return at ? (at.kind === 'stop' ? V.stops[at.index] : null) : onlyPlace(); };
// The day of that stop the map shows, picked on the map or read in the list: { place, date }; null for all of them
let dayOn = null;
const dayChip = (d) => { const n = dayNo(d.date), [wd, num] = day(d.date).split(' '), at = d.stops.length; return { date: d.date, top: n ? 'Day' : wd, text: n ? String(n) : num, name: `${longDay(d.date)}, ${at ? `${plural(at, 'place')} on the map` : 'nothing on the map'}`, stops: at }; };
function stagePlaces() {
  const x = cityStop();
  if (!x) { focused = null; return {}; }
  const st = stayOf(x), all = placesAt(x), plan = all.length ? daysOnMap(x) : [], days = plan.some((d) => d.stops.length) ? plan : [];
  if (dayOn && (dayOn.place !== x.place || !days.some((d) => d.date === dayOn.date))) dayOn = null;
  // On a day its places carry their number and name, the hotel stays as a pin, and the rest of the city steps back
  const now = dayOn && days.find((d) => d.date === dayOn.date), nth = new Map(now?.stops.map((p) => [p.on, p.n]));
  const places = now ? [...all.map((p) => (nth.has(p.name) ? { ...p, n: nth.get(p.name), label: true } : { ...p, faint: true })), ...stayPins(st).filter((p) => p.home).map((p) => ({ ...p, label: false }))] : [...all, ...stayPins(st)];
  if (focused && (focused.place !== x.place || !places.some((p) => p.name === focused.name))) focused = null;       // another stop, or the pick was skipped or lost its position
  // A place read on the trip's page: the camera goes up to it, in the light of its part of the day; a day begins in the morning
  const card = onTrip() && at?.kind === 'spot' ? now?.stops.find((p) => p.name === at.name) : null;
  return { places, focus: focused, days: onTrip() ? [] : days.map(dayChip), day: now?.date || null, nth: now ? tripDay(now.date) : 0, way: now ? now.stops.map((p) => p.lonlat) : null, now: card?.on, spot: card?.lonlat, slot: onTrip() && at ? (at.kind === 'day' ? 'morning' : at.slot) : null, onDay: showDay, onPlace: placeTapped };
}
// The bar needs a page of its own to move. A host without full screen shows the planner in one tall frame: there the trip is played instead
const paintStage = () => updateStage({ V, M: MAP, sel: mapSel(), settled, onPick: pinTapped, bar: MAP && onTrip() && layout() === 'app' ? barParts() : null, film: layout() === 'stacked', onHover: (i, on, k) => link(i, on, k), picOf: stopQ, ...stagePlaces() });
// On the trip's page a stop or a ride tapped on the map is where the list goes, and the map with it; elsewhere it opens
function pinTapped(to) {
  const el = onTrip() && document.getElementById(to.kind === 'leg' ? `row-leg-${to.key}` : `row-stop-${to.index}`);
  if (!el) { pick(to); return; }
  readAt(el);
  goTo(el);
}
// A day picked on the map, played there, or read in the list: the map goes to its places. Picked, the list goes there too,
// the stop's page opening for it; played, it does so beside the map only, as on a phone the map would leave the screen
function showDay(date, { read = false, played = false } = {}) {
  const x = cityStop() || (sel?.kind === 'stop' ? V.stops[sel.index] : null);
  if (!x) return;
  dayOn = date ? { place: x.place, date } : null;
  focused = null;
  const here = sel?.kind === 'stop' && sel.index === x.index;
  const along = !read && !!date && !(narrow() && (played || lay.map === 'large' || !fits())), open = along && !(here && pane === 'detail');
  if (open || (here && sel.auto && date)) {                // a stop shown only because it comes first is picked by reading its days
    sel = { kind: 'stop', index: x.index };
    if (open) pane = 'detail';
    render();
  } else paintStage();
  for (const li of document.querySelectorAll('#detail .pday')) li.classList.toggle('on', li.dataset.day === dayOn?.date);
  if (along) goTo(`.pday[data-day="${date}"]`); else if (!read) stay();
}
// A place tapped on the map: the map goes to it, and the list opens the plan it is part of. Tapped again, it lets go
function placeTapped(name) {
  const x = cityStop(), pin = x && stagePlaces().places.find((q) => q.name === name);
  if (!pin) return;
  // On the trip's page its card comes up in the list; tapped again, the day it is on
  if (onTrip()) {
    const day = daysOnMap(x).find((d) => d.date === at?.date && d.stops.some((q) => q.on === name)) || daysOnMap(x).find((d) => d.stops.some((q) => q.on === name)), plan = day?.stops.find((q) => q.on === name);
    const again = at?.kind === 'spot' && at.name === plan?.name && at.date === day?.date, key = plan && [again ? 'day' : 'spot', x.index, day.date, ...(again ? [] : [plan.name])].join('|');
    const el = key && $('list').querySelector(`[data-mark="${CSS.escape(key)}"]`);
    if (el) { readAt(el); goTo(el); return; }
  }
  if (focused?.name === name) { focused = null; paintStage(); stay(); return; }
  focused = { name, place: x.place, lonlat: pin.lonlat };
  // The plan it is on the day shown, else on the first day that goes there; none for their hotel, or a place not planned
  const plans = daysOnMap(x).flatMap((d) => d.stops.filter((q) => q.on === name).map((q) => ({ date: d.date, name: q.name })));
  const plan = plans.find((q) => q.date === dayOn?.date) || plans[0];
  if (!plan) { paintStage(); stay(); return; }
  dayOn = { place: x.place, date: plan.date };
  sel = { kind: 'stop', index: x.index };
  pane = 'detail';
  openPlan(x.place, plan.name);
  render();
  if (narrow() && (lay.map === 'large' || !fits())) stay(); else goTo(`.plan-item[data-plan="${CSS.escape(plan.name)}"]`);
}
// The traveller's own hand on the list ends "Play your days", as one on the map does
const endDays = () => { if (playing() === 'days') stopPlay(); };
let handAt = -Infinity, pressed = false;      // when the traveller last did something here, and whether a finger or the mouse is down
for (const type of ['pointerdown', 'pointermove', 'pointerup', 'pointercancel', 'keydown']) window.addEventListener(type, (e) => {
  if (type !== 'keydown') pressed = type === 'pointerdown' || (type === 'pointermove' && e.buttons > 0);
  if (type !== 'pointermove' || pressed) handAt = performance.now();
}, { capture: true, passive: true });
// The assistant fills a stop's days: the list and the map go there, so the trip is seen to grow stop by stop, unless the
// traveller is busy on the page: a plan, a menu or a dialog is open, a box is being typed in
const busyHere = () => pressed || performance.now() - handAt < 6000 || !!document.querySelector('#list .plan-item.open, .menu, #overlay > :not(.closing)') || !!document.activeElement?.matches('input:not([type="checkbox"]), textarea, select');
function seeFilled(empty) {
  const x = V.stops.find((s) => empty.includes(s.place) && V.picks[s.place]?.length), el = x && onTrip() && document.getElementById(`row-stop-${x.index}`);
  if (el && !busyHere()) { readAt(el); goTo(el); }
}
initFollow({ phone: () => narrow(), hand: () => { handAt = performance.now(); endDays(); }, moved: moveBar, nth: tripDay, days: () => tripDay(V.trip.end),
  at: () => (onTrip() ? at?.key : dayOn?.date) || null, shown: () => (at ? at.nth ?? tripDay(at.date) : 0),
  read: (el, nth) => { endDays(); if (onTrip()) readAt(el, nth); else showDay(el?.dataset.day || null, { read: true }); },
  on: () => (screen !== 'trip' || !V || layout() !== 'app' || builderOn() || choosing() || playing() === 'trip' || lay.map === 'hidden' ? null
    : pane === 'list' ? 'trip' : cityLive() && sel?.kind === 'stop' && !(narrow() && lay.map === 'large') ? 'stop' : null) });
// The postcard's picture changes only with what it shows, so it isn't drawn again on every render
function art(key, make) {
  const el = $('hero-art');
  if (el && el.dataset.key !== key) { el.dataset.key = key; el.replaceChildren(make()); }
}

// A trip without dates is never under way or done: for it, today is before every day
const today = () => (V?.trip?.undated ? '0000-01-01' : realToday());
let opener = null;      // the control that had focus when the dialog opened
let drawnOn = '';       // the day the screen was drawn for
// Whether any of it shows, in the window and in every part around it that scrolls
function visible(el) {
  const r = el.getBoundingClientRect();
  for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) {
    if (!/auto|scroll/.test(getComputedStyle(p).overflowY)) continue;
    const q = p.getBoundingClientRect();
    if (r.bottom <= q.top || r.top >= q.bottom) return false;
  }
  return r.bottom > 0 && r.top < window.innerHeight;
}
let heldMark = null;                     // the control that had the focus when a save turned it off
function render() {
  if (!screen || holdRedraw(render)) return;
  drawnOn = realToday();
  if (screen === 'trip' && V?.trip.undated) setDayOne(V.trip.start, V.trip.end); else setDayOne(null);
  // A press turns its button off while it saves, which takes the focus away: it is back once the button is on again
  const at = document.activeElement, mark = markOf(at) || (at === document.body ? heldMark : null), from = mark && at !== document.body ? at.getBoundingClientRect().top : 0, caret = at?.selectionStart, end = at?.selectionEnd;
  const inView = mark && at !== document.body ? visible(at) : false;
  const L = layout();
  const root = $('app'), turned = screen === 'trip' && root.dataset.pane !== pane;
  root.dataset.layout = L;
  root.dataset.screen = screen;
  root.dataset.narrow = String(L !== 'card' && narrow());
  root.dataset.pane = pane;
  root.dataset.map = screen === 'trip' && L !== 'card' && !builderOn() && !(choosing() ? ROUTES : MAP) ? 'none' : lay.map;      // none of its places is on a map: the page has the room
  root.dataset.build = String(screen === 'trip' && L !== 'card' && builderOn());
  root.dataset.choose = String(screen === 'trip' && L !== 'card' && !builderOn() && !!V && choosing());
  // While a leg shows fares, the map beside it makes room for them
  const fs = screen === 'trip' && sel?.kind === 'leg' ? fares[sel.key]?.state : null;
  root.dataset.fares = String(fs === 'loading' || fs === 'done');
  bar(L);
  // A toast belongs to its trip: its Next goes nowhere on another screen or trip
  const said = document.querySelector('.toast');
  if (said && (screen !== 'trip' || said.dataset.trip !== V?.trip.id)) said.remove();
  if (screen === 'trip') {
    drawn = V && todoList(V, today());
    try { renderTrip(L); } finally { drawn = null; }
  }
  else if (L === 'card') fillCard(screen === 'home' ? homeCard() : newCard());
  else {
    frame(`${screen}|${L}`, () => [h('div', { id: 'body', class: 'body' })]);
    const body = $('body'), key = screen === 'home' ? 'home' : newKey();
    // A new step cross-fades into place, the step's body only (the bars and the map stay); a redraw of the same step swaps at once, so typing is never held up
    const changed = body.dataset.key !== key, first = !body.dataset.key;
    const swap = () => {
      body.replaceChildren(screen === 'home' ? homeScreen() : newScreen());
      if (!changed) return;
      body.scrollTop = 0; if (L === 'stacked') $('app').scrollIntoView?.({ block: 'start' });
      // What was pressed is gone with the old step: the keyboard goes on from the heading of the new one
      const head = !first && mark && document.activeElement === document.body && body.querySelector('h1, h2');
      if (head) { head.setAttribute('tabindex', '-1'); head.focus({ preventScroll: true }); }
    };
    if (changed) body.dataset.key = key;
    if (changed && !first && document.startViewTransition && !reduced() && screen === 'new') {
      body.style.viewTransitionName = 'nt-body';
      document.startViewTransition(swap).finished.finally(() => { body.style.viewTransitionName = ''; });
    } else swap();
  }
  const dialog = airMapDialog() || tripDialog(), overlay = $('overlay'), shown = overlay.querySelector(':scope > :not(.closing)');
  if (dialog) {
    if (!shown) dialog.classList.add('opening');   // arrives once, not on every redraw
    overlay.replaceChildren(dialog);                // a dialog reopened while the last one leaves takes its place
  } else if (shown) {
    // leaves the way it came, faster than it arrived; with less motion asked for, at once
    if (reduced()) shown.remove();
    else { shown.classList.replace('opening', 'closing') || shown.classList.add('closing'); shown.inert = true; setTimeout(() => shown.remove(), 160); }
  }
  for (const id of ['bar', 'screen', 'tabs']) $(id).inert = !!dialog;      // nothing behind an open dialog can be reached
  // An open dialog has the focus, on the control that had it before the redraw. Once closed, focus is back on what opened it.
  if (dialog && !shown) {
    opener = mark;
    // A host without full screen shows the whole planner in one tall frame: the dialog opens beside what was pressed, not in the frame's middle
    overlay.style.setProperty('--dlg-at', `${Math.round(Math.max(16, Math.min(from - 80, window.innerHeight - 640)))}px`);
  }
  let f = findMark(mark);
  if (dialog && !dialog.contains(f)) f = dialog.querySelector('[data-focus]') || dialog.querySelector('input:not([type="checkbox"]), #dlg-keep') || dialog.querySelector('#am-close, #dlg-close');
  else if (!dialog && shown) { f = findMark(opener); opener = null; }
  else if (turned && mark && (!f || f.disabled)) f = pageStart();
  // A button just pressed can be off now (the first stop can't go earlier): the focus stays beside it
  heldMark = f?.disabled && ui.busy ? mark : null;
  if (heldMark) f = null;
  if (f?.disabled) f = f.parentElement?.querySelector('button:not(:disabled)') || null;
  // (a card of the deck moves on by itself, picks.js: only buttons, links and a step's heading are found by their name)
  const heading = ['h1', 'h2'].includes(mark?.tag);
  if (f && heading) f.setAttribute('tabindex', '-1');
  if (f && f !== document.activeElement && (mark?.id || dialog || shown || turned || heading || ['button', 'a', 'summary'].includes(mark?.tag))) {
    // What had the focus comes back into view with it, unless it had been scrolled away from: then the page stays put
    f.focus({ preventScroll: ui.away || turned || !inView || (!dialog && !!shown) });
    // What was selected stays selected: Tab selects what is in a box, and the next key replaces it. A number box can't tell
    // what it had selected, so all of it is.
    if (f.id && f.id === mark?.id) try { if (caret != null) f.setSelectionRange(caret, end); else if (f.type === 'number') f.select(); } catch { /* not a text field */ }
  }
}
onRender(render);
holdKeys(() => (airMapOpen() ? closeAirMap() : closeDialog()));

const toDays = () => { showError(''); pane = 'list'; render(); };      // what did not work was about the page they leave
// Where the focus goes when what had it is gone with its page: the title of the stop or leg that opened, or, back on the
// trip's page, the row it was opened from
const pageStart = () => (pane !== 'list' ? $('page-t') : sel && $(sel.kind === 'leg' ? `row-leg-${sel.key}` : sel.kind === 'stop' ? `row-stop-${sel.index}` : 'budget-open'));
// Full screen and in hosts without it: Back, Home, Planner, New trip and the way back to the chat (nav.js). On a phone
// full screen, Home, Planner and New trip are tabs along the bottom.
function bar(L) {
  const el = $('bar'), tabs = $('tabs');
  el.hidden = L === 'card';
  const phone = L === 'app' && window.innerWidth < 720;
  tabs.hidden = !phone;
  if (el.hidden) { tabs.replaceChildren(); return; }
  const trip = screen === 'trip' && V ? V.trip : null;
  const where = { where: screen, tripName: trip?.name, tripId: trip?.id };
  const title = screen === 'trip' ? trip?.name : screen === 'new' ? 'New trip' : 'Got a Plan';
  // One pane at a time: Back on top goes from a stop or leg to the route first (from one of the routes compared to all of
  // them), and from the map a route is built on, or from the routes compared, to the route they were opened from
  const toList = screen !== 'trip' ? null : builderOn() ? (unplanned() || mustsFirst() ? null : closeBuilder)
    : pane === 'detail' && (narrow() || !choosing()) ? toDays
      : comparing && !unplanned() ? () => { comparing = false; pane = 'list'; render(); } : null;
  el.replaceChildren(...navBar({ layout: L, phone, title, steps: screen === 'new' ? newSteps() : null, onBack: toList, ...where }));
  tabs.replaceChildren(...(phone ? navTabs(where) : []));
}

// The start screen and the new-trip planner in the chat: a title, a line or two, a small map and one main action
function fillCard(c) {
  frame(`${screen}|card`, cardFrame);
  art(`${screen}|${c.title}`, () => scene(c.art?.seed || c.title, c.art?.kind || 'island', { sky: c.art?.sky || 'golden', w: 760, h: 112 }));
  $('eyebrow').hidden = !c.eyebrow;
  $('eyebrow').textContent = c.eyebrow || '';
  $('name').textContent = c.title;
  $('sub').textContent = c.sub;
  $('progress').hidden = true;
  $('next').hidden = true;
  $('status').textContent = c.status || '';
  $('status').hidden = !c.status;
  $('side').replaceChildren(...[c.side].filter(Boolean));
  $('strip').replaceChildren(...[c.tip].filter(Boolean));
  $('open-row').hidden = false;
  $('open-row').replaceChildren(h('div', { class: 'acts' }, ...(c.actions || [h('button', { class: 'primary', onclick: () => (canFull() ? setMode('fullscreen') : render()) }, icon(Maximize2), 'Open planner')]), pinButton()));
}

// Keeping the card in sight while the chat goes on: where the host offers picture-in-picture, Pin floats the card in a
// small window that stays on screen, and Unpin puts it back in the chat. Hosts without pip show no button.
export function pinButton() {
  if (isPip()) return h('button', { class: 'ghost icon pin', 'aria-label': 'Unpin', title: 'Put the planner back in the chat', onclick: () => setMode('inline') }, icon(PinOff));
  return canPip() ? h('button', { class: 'ghost icon pin', 'aria-label': 'Pin', title: 'Keep the planner on screen while you chat', onclick: () => setMode('pip') }, icon(Pin)) : null;
}

// The trip in the chat: the map of the place being talked about with what was found there, and those things as photos to
// tap (see.js). The map is for looking: a tap opens it large, and a finger on it still scrolls the chat.
const cardMap = () => !!MAP?.lonlat?.some(Boolean);
function tripCardFrame() {
  const f = cardFrame(), at = f.findIndex((e) => e.id === 'strip') + 1;
  const map = h('div', { id: 'card-map', class: 'card-map', hidden: true }, stageEl(), h('button', { id: 'card-map-open', class: 'card-map-open', 'aria-label': 'Open the map' }));
  f.splice(at, 0, map, h('div', { id: 'see', class: 'see-wrap', hidden: true }));
  watchStage(map);
  return f;
}
function fillTripCard() {
  const f = cardFocus(V), x = f?.x || null, wrap = $('card-map'), only = x ? null : onlyPlace();       // a trip to one place shows that city from the start
  wrap.hidden = !cardMap();
  // Numbered as the photos under it, so a place on the map and its photo are found from each other
  const nth = x ? shown(V, x.place).map((p) => p.name) : [];
  if (!wrap.hidden) {
    $('card-map-open').onclick = () => openAt(x ? { kind: 'stop', index: x.index } : null);
    updateStage({ V, M: MAP, sel: x || only ? { kind: 'stop', index: (x || only).index } : null, settled, onPick: () => {}, onHover: () => {}, still: true, places: only ? [...placesAt(only).filter((p) => p.want), ...stayPins(stayOf(only)).filter((p) => p.home)] : !x ? [] : f.kind === 'see' ? placesAt(x).filter((p) => nth.includes(p.name)).map((p) => ({ ...p, n: nth.indexOf(p.name) + 1 })) : [...placesAt(x).filter((p) => p.want).map((p) => ({ ...p, faint: true })), ...(f.kind === 'area' ? areaPins(f.st) : hotelPins(f.st))], focus: null });
  }
  $('see').hidden = !x;
  const row = x && (f.kind === 'see' ? seeRow(x) : whereRow(f.st, f.kind));
  if (row !== $('see').firstChild) $('see').replaceChildren(...[row].filter(Boolean));
  else while (row?.nextSibling) row.nextSibling.remove();             // the row itself stays put, so it keeps where it was scrolled to
  if (row && f.kind === 'area') $('see').append(findHotels(f.st) || '');
}

// Where the days were scrolled to, for the way back from a stop or leg
let listAt = 0;
document.addEventListener('scroll', (e) => { if (screen === 'trip' && V && onTrip() && e.target === pageEl() && e.target.dataset.shows === `${V.trip.id}|list`) listAt = e.target.scrollTop; }, { capture: true, passive: true });
// A trip under way opens on today
function toToday() {
  const marks = over() ? [] : [...$('list').querySelectorAll('[data-mark]')], now = today(), el = marks.find((m) => m.dataset.day === now) || marks.filter((m) => m.dataset.day < now).at(-1);
  if (el) { readAt(el); goTo(el, { jump: true }); }
}
const autoBuilt = new Set();
function renderTrip(L) {
  // A trip still to be routed opens on the map: the places and what to do there are the way in, once per trip
  if (L !== 'card' && !builderOn() && V && !over() && (unplanned() || mustsFirst()) && !V.options?.length && !autoBuilt.has(V.trip.id)) { autoBuilt.add(V.trip.id); startBuilder(); return; }
  // Route options saved while the map was open untouched: the comparison is what to look at now
  if (L !== 'card' && builderIdle() && V?.options?.length && (unplanned() || mustsFirst())) { closeBuilder(); return; }
  // A leg whose date moved keeps its selection; anything else that's gone falls back to the starting point
  if (sel?.kind === 'leg' && !legByKey(sel.key)) { const same = V.legs.find((l) => route(l.key) === route(sel.key)); sel = same ? { kind: 'leg', key: same.key } : null; }
  if (!sel || (sel.kind === 'stop' && !V.stops[sel.index])) sel = startingPoint();
  const card = L === 'card';
  frame(`trip|${L}`, card ? tripCardFrame : tripFrame);
  if (card) art(`trip|${V.trip.id}|${V.trip.name}|${V.trip.kind}|${L}`, () => scene(V.trip.name, V.trip.kind || 'island', { sky: 'golden', w: 760, h: 112 }));
  $('name').textContent = V.trip.name;
  const total = days(V.trip.start, V.trip.end);
  $('eyebrow').hidden = false;
  $('eyebrow').textContent = tripWhen(V, today(), L === 'card');
  $('sub').replaceChildren(...[V.trip.undated ? plural(total + 1, 'day') : spanYear(V.trip.start, V.trip.end, realToday()), travellers(V.trip.adults, V.trip.children), nightsTxt(total)].flatMap((x, i, all) => [i ? ' ' : '', h('span', { class: 'nw', text: i < all.length - 1 ? `${x} ·` : x })]));   // each part stays on one line, and a line never starts with the dot
  const st = $('status');
  // The card keeps to a few facts: the name, the dates, where the traveller is today, the next step and the nights
  st.textContent = (card ? [todayLine(V, today())] : [tally()]).filter(Boolean).join('\n');
  st.hidden = !st.textContent;
  st.classList.toggle('now-line', card);
  const ring = card ? [] : progress();
  $('progress').hidden = !ring.length;
  $('progress').replaceChildren(...ring);
  arrive($('progress'), 'ring', ring[0]?.textContent);   // fills when the trip opens and when its percentage changes
  $('side').replaceChildren(...(card ? [cardMap() ? null : h('div', { class: 'mini-map' }, mapSvg({ mini: true }))] : [narrow() ? null : saveButton(V.account, V.trip.id), tripMenu(V.trip, tripMore(), detailsSaved)]).filter(Boolean));
  // The nights: a strip on the card in the chat, the bar on the map in the planner. One place has no route to show: the card keeps its room for the place itself
  $('strip').replaceChildren(...[card && V.stops.filter((x) => x.nights > 0).length > 1 ? strip() : null].filter(Boolean), ...[card ? allowTip(!!V.firstTrip, { compact: true }) : routesNote()].filter(Boolean));   // their first trip: allow Got a Plan for the whole chat
  todayOnStrip();
  arrive($('strip'), 'strip');
  if (card) {
    const nx = nextCard();
    $('next').hidden = !nx;
    $('next').replaceChildren(...[nx].filter(Boolean));
    $('open-row').hidden = false;
    // Two actions on the card: the next step (above) and Open planner. Redo route and All trips are in the planner.
    $('open-row').replaceChildren(h('div', { class: 'acts' }, h('button', { onclick: () => openAt(null) }, icon(Maximize2), 'Open planner'), pinButton()));
  }
  if (L === 'card') { fillTripCard(); return; }
  const page = L === 'app' ? pageEl() : null, held = page && page.dataset.shows === pageKey() && onTrip() ? holdPlace() : null;
  if (builderOn()) {
    $('list').replaceChildren(...builderList());
    updateBuilderMap();
  } else if (choosing()) {
    const o = shownOption(), others = V.options.filter((x) => x.id !== o.id);
    $('list').replaceChildren(...routesList(o));
    arrive($('detail'), 'detail', `route|${o.id}`);
    $('detail').replaceChildren(...routeDetail(o));
    updateStage({ V: { ...V, stops: o.stops, legs: o.legs }, M: ROUTES ? { w: ROUTES.w, h: ROUTES.h, land: ROUTES.land, borders: ROUTES.borders, names: ROUTES.names, points: ROUTES.points[o.id] || [], lonlat: ROUTES.lonlat?.[o.id] || [] } : null, sel: null,
      settled: () => false, onPick: () => {}, onHover: () => {}, ghosts: ROUTES ? others.map((x) => ({ id: x.id, name: x.name, points: ROUTES.points[x.id], lonlat: ROUTES.lonlat?.[x.id] || [] })) : [], onGhost: previewRoute });
  } else {
    const det = $('detail');
    if (pane === 'list') {
      $('list').replaceChildren(...[narrow() ? saveRow(V.account, V.trip.id) : null, ...listView()].filter(Boolean));
      det.replaceChildren();                       // one page at a time: what isn't on screen is not drawn, nor asks for its photos
      arrivals.delete('detail');
      keepAt();
      nowRead();
    } else {
      $('list').replaceChildren();
      const fresh = arrive(det, 'detail', JSON.stringify(sel && { ...sel, auto: undefined }));
      if (fresh) arrivals.delete('guide');           // comes in with its stop or leg
      det.replaceChildren(...detailView());
      if (fresh && page) page.scrollTop = 0;
      // Shown in place, in a frame that scrolls as a whole: a stop opens on its name, not where the list had been read to
      else if (fresh && det.getBoundingClientRect().top < 0) det.scrollIntoView({ block: 'start' });
    }
    paintStage();
  }
  held?.();
  if (page) turnPage(page);
  if (!builderOn() && !choosing()) { holdPart(); look(); }
}
// Another page opens at its top (a stop, a leg, the map a route is built on, a route to compare). Back from it, the days are
// where they were. On a page built anew (opened again from the chat or Home, the phone turned) they come back to what the
// map is on, and once a day a trip under way opens on today
const pageKey = () => `${V.trip.id}|${builderOn() ? 'build' : choosing() ? `routes${narrow() && pane === 'detail' ? shownOption().id : ''}` : pane}`;
let openedOn = '';                       // the trip and the day its days were last opened on
function turnPage(page) {
  const was = page.dataset.shows, shows = pageKey();
  delete $(narrow() ? 'panel' : 'screen').dataset.shows;              // the one that scrolls when the phone is turned
  if (was === shows) return;
  page.dataset.shows = shows;
  const now = `${V.trip.id}|${realToday()}`, again = openedOn === now, back = onTrip() && again && was?.startsWith(`${V.trip.id}|`);
  page.scrollTop = back ? listAt : 0;
  if (!onTrip() || back) return;
  openedOn = now;
  const el = again && at && markEl(at.key);
  if (el) { goTo(el, { jump: true }); return; }
  if (at) readAt(null);
  if (!again) toToday();
}

// A trip started from a flight is one stop (or two) until its route is planned; a short trip, or one the traveller
// settled as "just this place", is routed from the start
const unplanned = () => !!V.trip.ticket && !V.trip.routed && V.stops.filter((x) => x.nights > 0).length <= 1;

// A country started without dates and not routed yet: its must-see places come first, on the map. With a length the
// traveller gave the map opens too and the builder keeps that length; the server calls a short one of those settled.
const mustsFirst = () => !!V.trip.undated && !V.trip.area && !V.trip.routed && V.stops.filter((x) => x.nights > 0).length <= 1;

// Where the planner opens: the stop the traveller is at today, else the first stop
function startingPoint() {
  const t = today();
  const here = V.stops.find((x) => x.arrive <= t && t < x.depart) || (t === V.trip.end ? V.stops.at(-1) : null);   // the last day: the stop they leave from
  // A trip that starts from home by train or car opens on its first place to stay, not on home
  const first = V.stops.find((x) => x.nights > 0);
  // `auto`: nobody picked this stop, so the map shows the whole route instead of zooming in on stop 1
  return { kind: 'stop', index: here ? here.index : first && V.stops.length > 1 ? first.index : 0, auto: !here && V.stops.length > 1 };
}

// What the ground legs are, in words: "trains", "ferries and buses", "train", "rides" where it is only known that they go
// by road. A ride picked for a leg says what it really is (the train to Machu Picchu on a leg Got a Plan drew as a road)
const legKind = (l) => { const [m = l.mode, or] = waysOf(l); return or ? 'ride' : m === 'speedboat' ? 'ferry' : m === 'minivan' ? 'bus' : ['ferry', 'train', 'bus'].includes(m) ? m : 'ride'; };
const groundNoun = (tr) => {
  const word = { train: ['train', 'trains'], ferry: ['ferry', 'ferries'], bus: ['bus', 'buses'], ride: ['ride', 'rides'] };
  const kinds = Object.keys(word).filter((k) => tr.some((l) => legKind(l) === k));
  if (tr.length === 1) return word[kinds[0]][0];
  return listed(kinds.map((k) => word[k][1]));
};
function tally() {
  const tr = V.legs.filter((l) => l.mode !== 'flight' && !noBooking(l)), car = V.legs.filter((l) => l.selfDrive || l.chosen?.ride === 'drive');
  const parts = [];
  if (over()) return costLine(V);
  const { flights, rides } = tripProgress(V, today());      // the same numbers as on the chips
  if (flights.all) parts.push(`${flights.done} of ${plural(flights.all, 'flight')} chosen`);
  if (rides.all) parts.push(`${rides.done} of ${rides.all} ${groundNoun(tr)} chosen`);
  if (car.length) parts.push(`${car.length} drive${car.length === 1 ? '' : 's'} by car`);
  const cost = costLine(V);
  return [parts.join(' · '), cost].filter(Boolean).join('\n');
}

// Settled is chosen, for a flight and a ride alike (todo.js); a drive has nothing to choose, and a ride that arrives too
// late for the flight home is to change
const settled = (l) => !l.clash && !!(l.chosen || l.booked || (l.mode !== 'flight' && noBooking(l)));
const over = () => tripOver(V, today());
// What is settled: a ring for the share, the number still open with the next step beside it, and a chip each for flights,
// rides, places to stay and what to see, all counted from the one list (todo.js). A route still to plan between the
// flights counts as one more thing to settle, so it never reads as all settled. A trip that is over shows none of it.
function progress() {
  if (over()) return [];
  const n = tripProgress(V, today()), list = todo(), route = unplanned() ? 1 : 0, f = route ? (n.all - n.open) / (n.all + 1) : n.share;
  const R = 15, C = 2 * Math.PI * R;
  const ring = s('svg', { class: 'ring', viewBox: '0 0 36 36', 'aria-hidden': 'true' });
  ring.append(s('circle', { cx: 18, cy: 18, r: R, class: 'ring-bg' }), s('circle', { cx: 18, cy: 18, r: R, class: 'ring-fg', 'stroke-dasharray': `${C * f} ${C}`, transform: 'rotate(-90 18 18)' }));
  // While the route builder or the route comparison shows, there is no stop or leg to open: the line and the chips stay still
  const live = !builderOn() && !choosing();
  // A chip with something still open is a shortcut to the first such item; a complete one stays still
  const chip = (ic, { done, all }, label, is) => {
    if (!all) return null;
    const kids = [icon(ic), h('b', { text: String(done) }), h('span', { text: `/${all}` })], to = live && list.find((it) => !it.settled && is(it));
    return to
      ? h('button', { class: 'pchip', title: `${label}: open the first one still to do`, 'aria-label': `${label}: ${done} of ${all}. Open the first one still to do`, onclick: todoWords(to).go }, ...kids)
      : h('span', { class: `pchip${done === all ? ' all' : ''}`, title: label, 'aria-label': `${label}: ${done} of ${all}` }, ...kids);
  };
  const tr = V.legs.filter((l) => l.mode !== 'flight' && !noBooking(l));
  const label = h('b', { text: route ? 'Route to plan' : n.open ? `${n.open} to settle` : n.book ? `All picked · ${n.book} to book` : 'All settled' });
  const next = live && !route && list[0] ? todoWords(list[0]) : null;
  return [h('span', { class: 'pring', title: `${n.all - n.open} of ${n.all + route} settled` }, ring, h('span', { class: `pct${f === 1 ? ' full' : ''}`, text: `${Math.round(f * 100)}%` })),
    next ? h('button', { class: 'plabel', id: 'next-line', onclick: next.go }, h('span', { class: 'pl-t' }, label, h('span', { class: 'small', text: `Next: ${next.what}` })), goIcon(next)) : h('span', { class: 'plabel' }, label),
    h('span', { class: 'pchips' },
      chip(Plane, n.flights, 'Flights chosen', (it) => it.leg?.mode === 'flight'),
      tr.length ? chip(new Set(tr.map(legIcon)).size === 1 ? legIcon(tr[0]) : Route, n.rides, `${groundNoun(tr)[0].toUpperCase()}${groundNoun(tr).slice(1)} chosen`, (it) => it.leg && it.leg.mode !== 'flight') : null,
      chip(BedDouble, n.stays, 'Hotels chosen', (it) => it.what === 'hotel'),
      chip(MapPin, n.see, 'Stops with something to see', (it) => it.what === 'see'))];
}
// What is still to settle, the most urgent first (todo.js): every next step is its first, the bookings screen shows all of
// them. Every leg's row asks for it, so a draw of the screen works it out once
let drawn = null;
const todo = () => drawn || todoList(V, today());
// Nothing left to settle, in words: the way there only where the trip knows it (its flights or rides, or a car of their own)
const allSet = () => (V.trip.there === 'car' || wayThere(V) ? 'Your way there and every place to stay are settled' : 'Every place to stay is settled');
const doWhat = (l) => (l.clash ? `Change your ${legNoun(l)}` : l.mode === 'flight' ? (l.stale ? 'Choose a new flight' : l.chosen ? (l.chosen.part === 'out' ? 'Book your return flights' : 'Book your flight') : 'Choose flight')
  : l.chosen ? `Book ${legNoun(l)}` : l.stale ? `Move your ${staleNoun(l)}` : l.rides?.length ? `Choose a ${legNoun(l)}` : l.mode === 'ferry' ? 'Find a ferry' : l.mode === 'train' ? 'Find a train' : l.way === 'there' && V.trip.there === 'train' ? 'Find a train or bus' : 'Find a bus or transfer');
function nextCard() {
  if (over()) return h('div', { class: 'next done' }, h('span', { class: 'next-ic' }, icon(PartyPopper)), h('span', { class: 'next-t' }, h('span', { class: 'small', text: 'Trip done' }), h('b', { text: 'Nothing left to settle' })));
  const ch = changes();
  if (ch.length) return h('button', { class: 'next warn', onclick: () => openAt(null) }, h('span', { class: 'next-ic' }, icon(CalendarClock)),
    h('span', { class: 'next-t' }, h('span', { class: 'small', text: 'Next up · your dates moved' }), h('b', { text: `Sort ${ch.length} change${ch.length === 1 ? '' : 's'}: ${ch.map((c) => c.title.split(',')[0]).slice(0, 2).join(', ')}${ch.length > 2 ? '…' : ''}` })), icon(ChevronRight));
  if (unplanned() && V.options?.length) return h('button', { class: 'next', onclick: () => openAt(null) }, h('span', { class: 'next-ic' }, icon(Shuffle)),
    h('span', { class: 'next-t' }, h('span', { class: 'small', text: 'Next up' }), h('b', { text: V.options.length === 1 ? 'Look at the route' : `Pick one of ${V.options.length} routes` })), icon(ChevronRight));
  if (unplanned()) return h('button', { class: 'next', onclick: () => openAt(null) }, h('span', { class: 'next-ic' }, icon(Route)),
    h('span', { class: 'next-t' }, h('span', { class: 'small', text: 'Next up' }), h('b', { text: 'Plan the route between your flights' })), icon(ChevronRight));
  const it = todo()[0];
  if (!it) return h('div', { class: 'next done' }, h('span', { class: 'next-ic' }, icon(PartyPopper)), h('span', { class: 'next-t' }, h('span', { class: 'small', text: 'All set' }), h('b', { text: V.stays?.length ? allSet() : 'Everything is settled' })));
  const w = todoWords(it);
  return h('button', { class: 'next', onclick: w.go },
    h('span', { class: 'next-ic' }, icon(w.icon)),
    h('span', { class: 'next-t' }, h('span', { class: 'small', text: `Next up · ${w.when}` }), h('b', {}, w.what, w.codes ? h('span', { class: 'codes', text: ` ${w.codes}` }) : null)),
    goIcon(w));
}
// A ticket: its page opens, and the bookings screen waits behind it at that activity, ready to mark it booked, or to add
// it with its day and price filled in when it is one kept in the day plan
async function showTicket({ activity: a, kept }) {
  if (a.link) app.openLink({ kind: 'tour', url: a.link }).catch(() => {});
  const form = kept && openKept(V, a);
  await openAt({ kind: 'budget' });
  requestAnimationFrame(() => {
    const row = form ? document.getElementById(openKept.field())?.closest('.bform') : [...document.querySelectorAll('[data-act]')].find((el) => el.dataset.act === `${a.place}|${a.name}`);
    row?.scrollIntoView({ block: 'center', behavior: reduced() ? 'auto' : 'smooth' });
    row?.querySelector(form ? 'input[type="checkbox"]' : 'button')?.focus({ preventScroll: true });
  });
}
// One thing to settle in words: what to do, when it is for, and where a tap leads
function todoWords(it) {
  const when = it.picked ? 'picked, not marked booked' : day(it.date), to = (s, part) => () => openAt(s, part), stop = (part) => to(it.stop != null ? { kind: 'stop', index: it.stop } : null, part);
  if (it.what === 'dates') return { icon: CalendarPlus, what: 'Add your dates', when: 'fares and hotels need them', go: async () => { await openAt(null); openEdit(V.trip, detailsSaved); } };
  if (it.what === 'from') {
    const train = V.trip.there === 'train';
    return { icon: train ? TrainFront : Plane, what: train ? 'Add where you start from' : 'Add where you fly from', when: waiting[`home|${V.trip.id}`] ? 'your assistant is adding it' : train ? 'your train there needs it' : 'your flights need it',
      go: async () => { await openAt(null); openHome(V.trip, askHome); } };
  }
  if (it.what === 'leg') {
    const l = it.leg;
    // Places by name, as on every other leg; a flight adds its airport codes, small, after them
    return { icon: legIcon(l), what: `${doWhat(l)}: ${l.fromName || l.from} → ${l.toName || l.to}`, codes: l.mode === 'flight' && l.fromName && l.toName ? `${l.from} → ${l.to}` : null, when: l.clash ? clashText(l).toLowerCase() : when, go: to({ kind: 'leg', key: l.key }, 'ride') };
  }
  if (it.what === 'see') return { icon: Sparkles, what: it.found ? `Pick what you want to see in ${it.stay.place}` : `Find what to see in ${it.stay.place}`, when: it.stay.chosen ? span(it.stay.checkin, it.stay.checkout) : 'before the hotel', go: stop('see') };
  if (it.what === 'hotel') return { icon: BedDouble, what: it.picked ? `Book your place to stay in ${it.stay.place}` : it.stay.areas?.list.length && !it.stay.areas.pick && !it.stay.options?.length ? `Pick an area to stay in ${it.stay.place}` : `Choose ${it.stay.stale ? 'a new place' : 'where'} to stay in ${it.stay.place}`, when: it.picked ? when : span(it.stay.checkin, it.stay.checkout), go: stop('stay') };
  return { icon: Ticket, what: `Book ${it.activity.name}`, when: [it.activity.place, it.on && day(it.on)].filter(Boolean).join(' · '), out: !!it.activity.link, go: () => showTicket(it) };
}
// The mark at the end of a next step: an arrow into the planner, or the sign of a page that opens on the web
const goIcon = (w) => icon(w.out ? ExternalLink : ChevronRight);

// A town the planner's own search doesn't have (one without an airport): the assistant knows where it is
function askHome(town) {
  const trip = `my Got a Plan trip "${V.trip.name}" (trip_id "${V.trip.id}")`;
  return ask(`home|${V.trip.id}`, V.trip.there === 'train'
    ? `I go to ${trip} by train or bus from "${town}". Add that town to its route with update_trip (stops): as the first and the last stop with 0 nights, with its lat, lon and nearest airport, and every other stop as it is, so the way there and back is on my list. If several places have that name, ask me which one first.`
    : `I fly to ${trip} from "${town}" or near it. Set the airport nearest to it with update_trip (home_airport), and tell me in one line which it is and whether another one within reach is worth a look. If several places have that name, ask me which one first.`,
    { answer: false, poll: refresh, done: () => !!V.trip.home || wayThere(V), tries: 45 });
}

// ---------------------------------------------------------------- nights strip: one segment per stay
let lastCap = null;                      // the strip's caption last shown, so a new one fades in and a redraw doesn't
function strip() {
  const stays = V.stops.filter((x) => x.nights > 0);
  const total = stays.reduce((n, x) => n + x.nights, 0) || 1;
  // The stop whose places are shown under it, else the one picked
  const focus = [cardFocus(V)?.x].find((x) => x?.nights > 0), on = (x) => (focus ? focus.index === x.index : isSel('stop', x.index));
  const segs = stays.map((x) => h('button', {
    class: 'seg', style: `flex-grow:${x.nights}`, 'aria-pressed': String(on(x)),
    title: `${x.place} · ${nightsTxt(x.nights)} · ${span(x.arrive, x.depart)}`, 'aria-label': `${x.place}, ${nightsTxt(x.nights)}, ${span(x.arrive, x.depart)}`,
    onclick: () => openAt({ kind: 'stop', index: x.index }),
  }, h('span', { class: 'no', text: String(x.index + 1) }), h('span', { class: 'nm', text: x.place })));
  // Every stop keeps a part wide enough for its number, and all of them stay inside the row however many there are
  const gap = stays.length > 12 ? 2 : 4, least = `min(20px, (100% - ${(stays.length - 1) * gap}px) / ${stays.length})`;
  const t = today();
  const at = t >= V.trip.start && t < V.trip.end ? ((days(V.trip.start, t) + 0.5) / total) * 100 : null;
  // On a phone the segments are too short for names: one line under them names the picked stop (or the first)
  const cs = !focus && sel?.kind === 'leg' ? null : stays.find(on) || stays[0];   // a leg picked: no stop to name
  const capText = cs ? `${cs.index + 1} · ${cs.place} · ${nightsTxt(cs.nights)}` : '';
  // Only where some segment is too short for its name (about 68 px, as the stylesheet's container rule)
  const room = Math.max(0, (window.innerWidth || 0) - 32);
  const short = stays.some((x) => (room * x.nights) / total - 4 < 68);
  const cap = cs && short ? h('span', { class: `strip-cap${capText !== lastCap && lastCap != null ? ' swap' : ''}`, 'aria-hidden': 'true', text: capText }) : null;
  lastCap = capText;
  return h('div', { class: 'strip' },
    h('div', { class: 'segs', style: `gap:${gap}px;--least:${least}` }, segs, at != null ? h('span', { class: 'today', style: `left:${at}%` }) : null),
    h('div', { class: 'ends' }, h('span', { text: day(V.trip.start) }), cap, h('span', { text: V.trip.undated ? `Day ${total + 1}` : day(V.trip.end) }),
      at != null && at > 12 && at < 88 ? h('span', { class: 'today-label', style: `left:${at}%`, text: 'Today' }) : null));
}
// Short stays are drawn wider than their nights, so the line for today is put on its own stop once the parts have their size
function todayOnStrip() {
  const line = document.querySelector('#strip .today'), t = today();
  const stays = V.stops.filter((x) => x.nights > 0), i = stays.findIndex((x) => x.arrive <= t && t < x.depart), seg = document.querySelectorAll('#strip .seg')[i];
  if (!line || !seg?.offsetWidth) return;
  const left = `${Math.round(seg.offsetLeft + (seg.offsetWidth * (days(stays[i].arrive, t) + 0.5)) / stays[i].nights)}px`;
  line.style.left = left;
  const label = document.querySelector('#strip .today-label');
  if (label) label.style.left = left;
}

// ---------------------------------------------------------------- the map
let mapN = 0;
const reduced = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
function mapSvg({ mini = false } = {}) {
  const M = mini ? MINI : MAP;
  if (!M) return null;
  const id = `m${++mapN}`;
  const svg = s('svg', { class: `map${mini ? ' mini' : ''}`, viewBox: `0 0 ${M.w} ${M.h}`, role: 'img', 'aria-label': `Map of the route: ${V.stops.map((x) => x.place).join(', ')}` });
  // The sea darker toward the edges, the land lifted off it with a soft shadow
  const defs = s('defs');
  const sea = s('radialGradient', { id: `${id}sea`, cx: '50%', cy: '40%', r: '75%' });
  sea.append(s('stop', { offset: 0, class: 'sea-0' }), s('stop', { offset: 1, class: 'sea-1' }));
  const sh = s('filter', { id: `${id}sh`, x: '-5%', y: '-5%', width: '110%', height: '110%' });
  sh.append(s('feDropShadow', { dx: 0, dy: mini ? 0.5 : 1.5, stdDeviation: mini ? 0.8 : 2, 'flood-opacity': 0.18 }));
  const grid = s('pattern', { id: `${id}grid`, width: 40, height: 40, patternUnits: 'userSpaceOnUse' });
  grid.append(s('path', { d: 'M40 0 L0 0 0 40', class: 'grid' }));
  defs.append(sea, sh, grid);
  svg.append(defs, s('rect', { class: 'sea', width: M.w, height: M.h, fill: `url(#${id}sea)` }));
  if (!mini) svg.append(s('rect', { width: M.w, height: M.h, fill: `url(#${id}grid)` }));
  svg.append(s('path', { class: 'land', d: M.land, filter: `url(#${id}sh)` }));
  if (M.borders && !mini) svg.append(s('path', { class: 'borders', d: M.borders }));
  const routes = s('g', { class: 'routes' });
  let selPath = null;
  for (const l of V.legs) {
    if (l.after < 0 || l.after >= V.stops.length - 1) continue;           // flights from and to home are off this map
    const a = M.points[l.after], b = M.points[l.after + 1];
    if (!a || !b || (a[0] === b[0] && a[1] === b[1])) continue;
    const on = isSel('leg', l.key);
    const cls = `route ${l.mode === 'flight' ? 'flight' : 'ground'}${on ? ' sel' : ''}${settled(l) ? ' ok' : ''}`;
    let d;
    if (l.mode === 'flight') {                                                // flights as arcs, the way they are drawn on route maps
      const dx = b[0] - a[0], dy = b[1] - a[1], len = Math.hypot(dx, dy), k = Math.min(48, len * 0.2);
      d = `M${a[0]},${a[1]} Q${(a[0] + b[0]) / 2 - (dy / len) * k},${(a[1] + b[1]) / 2 + (dx / len) * k} ${b[0]},${b[1]}`;
    } else d = `M${a[0]},${a[1]} L${b[0]},${b[1]}`;
    if (!mini) routes.append(s('path', { class: 'route-halo', d }));
    routes.append(s('path', { class: cls, d, 'data-leg': l.key, ...(l.mode === 'flight' ? { pathLength: 100 } : {}) }));
    if (on && !mini) selPath = { d, mode: l.mode };
  }
  svg.append(routes);
  // On the card, a small traveller goes round the whole route
  if (mini && !reduced()) {
    const d = V.legs.filter((l) => l.after >= 0 && l.after < V.stops.length - 1).map((l) => { const a = M.points[l.after], b = M.points[l.after + 1]; return a && b ? `M${a[0]},${a[1]} L${b[0]},${b[1]}` : ''; }).join(' ');
    if (d) { const g = s('g', { class: 'mover mini-mover' }); g.append(s('circle', { r: 4 }), s('animateMotion', { dur: `${Math.max(6, V.stops.length * 1.4)}s`, repeatCount: 'indefinite', path: d })); svg.append(g); }
  }
  // On the selected leg, a plane or a boat travels along it
  if (selPath && !reduced()) {
    const g = s('g', { class: 'mover' });
    g.append(s('circle', { r: 9 }));
    const ic = icon(selPath.mode === 'flight' ? Plane : selPath.mode === 'ferry' ? Ship : Car);
    ic.setAttribute('x', -6); ic.setAttribute('y', -6); ic.setAttribute('width', 12); ic.setAttribute('height', 12);
    if (selPath.mode === 'flight') ic.setAttribute('transform', 'rotate(45)');
    g.append(ic, s('animateMotion', { dur: '3.2s', repeatCount: 'indefinite', path: selPath.d, keyPoints: '0;1', keyTimes: '0;1', calcMode: 'linear' }));
    svg.append(g);
  }
  // Pins: a trip that ends where it began gets one; the selected pin and its name go on top of the others
  const seen = new Set(), pins = [];
  V.stops.forEach((x, i) => {
    const p = M.points[i];
    if (!p || seen.has(p.join())) return;
    seen.add(p.join());
    pins.push({ x, i, p, on: isSel('stop', i) });
  });
  pins.sort((a, b) => a.on - b.on);
  for (const { x, i, p, on } of pins) {
    const g = s('g', { class: `pin${on ? ' sel' : ''}${mini ? '' : ' go'}`, transform: `translate(${p[0]},${p[1]})`, 'data-stop': i });
    if (on && !mini) g.append(s('circle', { class: 'pulse', r: 11 }));
    g.append(s('circle', { class: 'dot', r: mini ? 5 : 11 }));
    if (!mini) {
      g.append(s('text', { 'text-anchor': 'middle', dy: '0.35em' }, String(i + 1)));
      g.append(s('text', { class: 'label', x: 16, y: 4 }, x.place));
      g.append(s('title', {}, x.place));
      g.addEventListener('click', () => pick({ kind: 'stop', index: i }));
      g.addEventListener('mouseenter', () => link(i, true));
      g.addEventListener('mouseleave', () => link(i, false));
    }
    svg.append(g);
  }
  return svg;
}

// Hovering a row lights its pin and its line on the map, and hovering a pin lights its row
function link(stop, on, leg) {
  for (const el of document.querySelectorAll(stop != null ? `.map [data-stop="${stop}"], .list [data-stop="${stop}"]` : `.map [data-leg="${CSS.escape(leg)}"], .list [data-leg="${CSS.escape(leg)}"]`)) el.classList.toggle('hl', on);
}

// ---------------------------------------------------------------- route list
// The trip's page: the whole holiday from the way there to the way home, each stop with its days and what is planned on
// them. What needs an answer stands on top; how the trip is set up waits at the end, once there is something to look at
function listView() {
  const rows = [], out = V.legs.find((l) => l.after === -1), past = over();
  if (out) rows.push(legRow(out));
  for (const x of V.stops) {
    rows.push(stopRow(x));
    for (const l of V.legs.filter((m) => m.after === x.index)) rows.push(legRow(l));
  }
  return [changesBlock(), cheaperBlock(), !past && unplanned() ? planCallout() : null, past || unplanned() ? null : fillAll(), allowTip(!!V.firstTrip, { compact: true }),
    h('ol', { class: 'rail', onkeydown: moveWithKeys }, rows),
    h('section', { class: 'trip-more', 'aria-label': 'More for this trip' }, h('h2', { text: 'More for this trip' }), past ? null : tasteCard({ folded: true }), budgetRow(V, () => pick({ kind: 'budget' })),
      unplanned() ? null : h('button', { class: 'build-entry', id: 'build-open', onclick: startBuilder }, icon(MapPinPlus), h('span', { class: 'main' }, h('b', { text: 'Change the route on the map' }), h('span', { class: 'small', text: 'Tap places to add, move or take out stops' }))),
      past || unplanned() || settledShort() ? null : redoEntry(),
      creditsBox('trip'))].filter(Boolean);
}
// The same from the menu, for whoever is at the top of a long trip
const tripMore = () => (unplanned() || over() ? [] : [{ icon: MapPinPlus, label: 'Change the route on the map…', run: startBuilder }, { icon: RotateCcw, label: 'Redo route planning…', run: openRedo }]);

// Stops with nothing found yet: one tap, and the assistant fills the days of all of them, stop after stop. What the
// traveller likes is asked right there; the rest of their wishes waits at the end of the page
const toFill = () => V.stops.filter((x) => x.nights > 0 && x.depart > today() && !V.picks[x.place]?.length).filter((x, i, all) => all.findIndex((y) => y.place === x.place) === i);
const untouched = () => !V.stops.some((x) => V.picks[x.place]?.length);
let asked = null;                        // { trip, places }: the stops it was last asked to fill
function fillAll() {
  const list = toFill();
  if (waiting.fill && asked?.trip === V.trip.id) {
    const n = asked.places.length, open = asked.places.filter((p) => !V.picks[p]?.length), done = n - open.length, last = open.length > 3 ? [...open.slice(0, 2), `${open.length - 2} more`] : open;
    return h('section', { class: 'fill-all busy', role: 'status' }, h('div', { class: 'fill-t' }, h('b', { text: 'Filling your days' }), h('span', { class: 'small', text: done ? `${done} of ${plural(n, 'stop')} ${done === 1 ? 'is' : 'are'} on your map.${last.length ? ` Still to come: ${listed(last)}.` : ''}` : 'Your assistant reads up on what travellers recommend. Each stop appears here and on the map as soon as it is found.' })),
      h('div', { class: 'fill-bar', 'aria-hidden': 'true' }, h('i', { style: `width:${Math.round((100 * Math.max(done, 0.12)) / n)}%` })));
  }
  if (!list.length || (list.length < 2 && !untouched())) return null;
  const names = list.map((x) => x.place), where = names.length > 3 ? `your ${names.length} stops` : names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names.at(-1)}` : names[0];
  return h('section', { class: 'fill-all' }, h('div', { class: 'fill-t' }, h('b', { text: 'Fill your days' }), h('span', { class: 'small', text: `Your assistant finds what to see in ${where} and puts it on your days. You keep, move or remove each one.` })),
    h('div', { class: 'chips', role: 'group', 'aria-label': 'What you like' }, likeChips()),
    h('button', { class: 'primary', id: 'fill-all', onclick: () => askAllPicks(list) }, icon(Sparkles), 'Fill my days'));
}

// ---------------------------------------------------------------- changes to sort
// What new dates left behind, in one place at the top of the trip: flights, rides and hotels saved for the old dates
// and tours planned for a day that is no longer in their stay. Each has the one tap that settles it, and a tap on
// the row opens it. One booked for the old dates also needs changing with the company, so the row says so.
function changes() {
  const out = [];
  if (over()) return out;
  const was = (what, booked) => `${booked ? 'Booked' : 'Saved'} for ${what}`;
  for (const l of V.legs) {
    if (!l.stale || l.chosen) continue;
    const o = l.stale;
    if (l.mode === 'flight') {
      out.push({ id: `leg|${l.key}`, date: l.date, ic: Plane, booked: o.booked, title: `Flight ${l.from} → ${l.to}`,
        sub: `${was(day(o.date), o.booked)} · now ${day(l.date)}`, fix: 'Find flights', open: { kind: 'leg', key: l.key },
        run: async () => { await openAt({ kind: 'leg', key: l.key }); findLeg(l); } });
    } else {
      out.push({ id: `leg|${l.key}`, date: l.date, ic: RIDE[o.ride] || MODE[l.mode] || Car, booked: o.booked, title: `${sentence(staleNoun(l))} ${l.fromName} → ${l.toName}`,
        sub: `${was(day(o.date), o.booked)} · now ${day(l.date)}`, open: { kind: 'leg', key: l.key },
        ...(o.alone ? { fix: `Mark booked for ${day(l.date)}`, run: () => rebook(l, true) } : { fix: `Keep it on ${day(l.date)}`, keep: true, run: () => keepRide(l) }) });
    }
  }
  for (const st of V.stays || []) {
    if (!st.stale || st.chosen) continue;
    const own = ownStay(st.stale), booked = st.stale.booked && !own;      // friends or their flat: nothing was booked there
    out.push({ id: `stay|${st.key}`, date: st.checkin, ic: own ? House : BedDouble, booked, title: `${st.stale.name}, ${st.place}`,
      sub: `${was(span(st.stale.checkin, st.stale.checkout), booked)}${booked && cancelDay(st.stale, today())?.left >= 0 ? `, ${cancelUntil(st.stale)}` : ''} · now ${span(st.checkin, st.checkout)}`, fix: `Keep it for ${span(st.checkin, st.checkout)}`, keep: true,
      open: { kind: 'stop', index: st.stop }, run: () => keepStay(st) });
  }
  for (const a of V.outings || []) {
    if (!a.moved) continue;
    const to = newDayFor(a);
    out.push({ id: `act|${a.key}`, date: to, ic: Ticket, booked: a.booked, title: `${a.name}, ${a.place}`,
      sub: `${was(day(a.date), a.booked)} · stay now ${span(a.moved.arrive, a.moved.depart)}`, fix: a.booked ? `I rebooked it for ${day(to)}` : `Move to ${day(to)}`, keep: !a.booked, open: { kind: 'budget' },
      run: () => save('save_activity', { trip_id: V.trip.id, place: a.place, name: a.name, date: to }, `the traveller moved ${a.name} in ${a.place} to ${to}, after the trip's dates changed.`) });
  }
  // A tour still in its stay, but on another day of it since the stay starts on another day: one tap puts it back
  for (const a of V.outings || []) {
    if (!a.shifted) continue;
    const to = a.shifted.to;
    out.push({ id: `act|${a.key}`, date: to, ic: Ticket, booked: false, title: `${a.name}, ${a.place}`,
      sub: `Was day ${a.shifted.was} of the stay · now day ${a.shifted.now}`, fix: `Move to ${day(to)}`, shifted: true, open: { kind: 'budget' },
      run: () => save('save_activity', { trip_id: V.trip.id, place: a.place, name: a.name, date: to }, `the traveller moved ${a.name} in ${a.place} to ${to}, so it is on day ${a.shifted.was} of the stay again after the dates changed.`) });
  }
  return out.sort((a, b) => a.date.localeCompare(b.date));
}
// A tour's new day comes with it (`moved.to`): the same day of its stay as before, else the nearest whole day there
const newDayFor = (a) => a.moved.to;
// The same hotel on the new dates: not booked, with the meals its rate includes. A stay as long as before keeps its
// price, so the trip's total does not lose the hotel; with more or fewer nights the old total no longer fits and goes.
const OLD_PRICE = 'Price from the earlier dates, check it';
const keepStay = (st) => {
  const o = st.stale, was = days(o.checkin, o.checkout), own = ownStay(o);
  const same = o.price != null && !!o.currency && was === st.nights;
  // The traveller reads on the hotel that a kept price is the one saved for the earlier dates
  // A booking stays with its number and what was paid, under the days it was made for, until the hotel has changed it
  const ref = o.booked && !own ? refOf(o.note) : null, rest = o.booked && !own ? noteRest(o.note) : o.note;
  const old = [ref ? `Confirmation ${ref}` : null, o.booked && !own ? `booked for ${span(o.checkin, o.checkout)}${!same && o.price > 0 ? `, paid ${paidMoney(o.price, o.currency)}` : ''}${cancelUntil(o) ? `, ${cancelUntil(o)}` : ''}: ${ASK_DATES}` : null, rest].filter(Boolean).join(', ').replace(/^b/, 'B').slice(0, 160);
  // A price for another number of nights goes, and the hotel says so
  const was1 = !same && !o.booked && !own && o.price > 0 && o.currency ? `${paidMoney(o.price, o.currency)} was for ${nightsTxt(was)}, check the new price` : null;
  const note = same && !old.includes(OLD_PRICE) ? [old, OLD_PRICE].filter(Boolean).join(' · ').slice(0, 160) : [was1 ? old.replace(PRICE_SAID, '').replace(/^ · /, '') : old, was1].filter(Boolean).join(' · ').slice(0, 160);
  const priced = same ? ` Its price is kept as it was saved, ${o.currency} ${o.price} for ${nightsTxt(st.nights)}; it is not checked for the new dates.`
    : o.price != null && was !== st.nights ? ` Its price was for ${nightsTxt(was)} and the stay is ${nightsTxt(st.nights)} now, so it has no price until one is found for the new dates.` : '';
  return save('choose_stay', { trip_id: V.trip.id, stay_key: st.key, name: o.name, ...(same ? { price: o.price, currency: o.currency } : {}), ...(o.link ? { link: o.link } : {}), ...(o.source ? { source: o.source } : {}), ...(o.meals ? { meals: o.meals } : {}), ...(note ? { note } : {}), ...(own && { booked: true }) },
    `the traveller kept ${o.name} in ${st.place} for the new dates, ${st.checkin} to ${st.checkout} (${own ? 'their own place, ' : ''}it was saved for ${o.checkin} to ${o.checkout}${o.booked && !own ? ' and marked booked: they need to change the booking with the hotel; its number is kept in the note' : ''}).${priced}`);
};
// One tap for everything that only needs to stay as it was on the new dates (rides, hotels, tours not marked booked);
// flights need a new search and a booked tour needs the provider, so those stay in the list
let batch = null;
async function keepAll() {
  batch = [];
  try { for (const c of changes().filter((x) => x.keep)) if (!(await c.run())) break; }
  finally { const told = batch; batch = null; if (told.length) tell(told.join(' ')); }   // one note to Claude for all of them
  if (!changes().length) celebrate('Every change is sorted');
}
async function fixChange(c) {
  const r = await c.run();
  if (r && !changes().length) celebrate('Every change is sorted');
}
// A fare already found that is cheaper: after the dates moved, one a few days either side (same airports and nights);
// else one for the trip's own dates from another airport the traveller can leave from. Nothing is searched; the fares are
// the ones saved before. One tap moves the trip onto it.
function cheaperBlock() {
  const c = V.cheaper || V.cheaperFrom;
  if (!c) return null;
  const from = c === V.cheaperFrom, n = Math.abs(c.shift), less = c.saves ? `${money(c.saves, c.currency)} less than` : '';
  const old = from && c.at ? days(c.at.slice(0, 10), today()) : 0, found = `From fares already found${old >= FARE_AGE_DAYS ? ` ${old} days ago` : ''}${c.source ? ` on ${siteById(c.source)?.name || c.source}` : ''}, not searched again.`;
  const title = !from ? `Going ${n} day${n === 1 ? '' : 's'} ${c.shift < 0 ? 'earlier' : 'later'} is cheaper` : c.basis ? `Flying from ${c.city} is cheaper` : `A fare from ${c.city} fits your dates`;
  const than = !from ? (c.basis === 'dates' ? 'your dates' : 'the flights you saved') : c.basis === 'trip' ? 'your flights' : `from ${V.legs.find((l) => l.kind === 'out').fromName}`;
  return h('section', { class: 'changes cheaper', 'aria-label': from ? 'A cheaper airport' : 'A cheaper date' },
    h('div', { class: 'ch-head' }, h('span', { class: 'ch-ic' }, icon(from ? Plane : CalendarClock)),
      h('div', { class: 'ch-t' }, h('b', { text: title }),
        h('span', { class: 'small', text: `${from ? 'Same dates' : span(c.arrive, c.return)}: ${money(c.pp, c.currency)} per person${less ? `, ${less} ${than}` : ''}. ${found}` }))),
    h('button', { class: 'ch-fix', disabled: ui.busy, onclick: () => save('set_trip_fare', { trip_id: V.trip.id, deal_id: c.id }, `the traveller moved "${V.trip.name}" to the cheaper fare ${c.id}, ${from ? `from ${c.city} (${c.from}) on the same dates` : `${c.arrive} to ${c.return}`}.`) }, from ? `Fly from ${c.city}` : `Use ${span(c.arrive, c.return)}`));
}
function changesBlock() {
  const list = changes();
  if (!list.length) return null;
  return h('section', { class: 'changes', 'aria-labelledby': 'changes-t' },
    h('div', { class: 'ch-head' }, h('span', { class: 'ch-ic' }, icon(CalendarClock)),
      h('div', { class: 'ch-t' }, h('b', { id: 'changes-t', tabindex: '-1', text: `${list.length} change${list.length === 1 ? '' : 's'} to sort` }),
        h('span', { class: 'small', text: `${list.every((c) => c.shifted) ? `Your dates moved, so ${list.length === 1 ? 'this is' : 'these are'} on another day of the stay.` : `Your dates moved, so ${list.length === 1 ? 'this was' : 'these were'} saved for the old ones.`}${list.some((c) => c.booked) ? ' A booking also needs changing with the company.' : ''}` }))),
    list.filter((c) => c.keep).length >= 2 ? h('button', { class: 'ch-fix ch-all', disabled: ui.busy, onclick: keepAll }, `Keep ${list.filter((c) => c.keep).length === 2 ? 'both' : `all ${list.filter((c) => c.keep).length}`} on the new dates`) : null,
    h('ul', { class: 'ch-list' }, list.map((c) => h('li', { class: `ch-row${c.booked ? ' booked' : ''}`, 'data-change': c.id },
      h('button', { class: 'ch-open', onclick: () => pick(c.open) }, h('span', { class: 'ch-kind' }, icon(c.ic)),
        h('span', { class: 'ch-main' }, h('span', { class: 'ch-name', text: c.title }), h('span', { class: 'small', text: c.sub }))),
      h('button', { class: 'ch-fix', disabled: ui.busy, onclick: () => fixChange(c) }, c.fix)))));
}

// While a stop is open that list is a page away (phone) or may be scrolled out of its column (computer), and the nights
// are changed right there. A booking left on its old day costs money when nobody notices, so the stop's header says so
// where its number stands, with the way to the list. Things only saved wait in the list, and a stop nobody picked
// (`auto`) has the list beside it.
function leftBooked() {
  const n = sel?.auto ? 0 : changes().filter((c) => c.booked).length;
  return n ? h('div', { class: 'sh-late' }, h('button', { onclick: showChanges }, icon(CalendarClock), `${plural(n, 'booking')} on old dates`)) : null;
}
function showChanges() {
  pane = 'list';
  render();
  const title = document.getElementById('changes-t');
  if (!title) return;
  title.focus({ preventScroll: true });
  goTo(title.closest('section'), { jump: true });
}

function planCallout() {
  const t = V.trip.ticket;
  return h('div', { class: 'callout' },
    h('p', { class: 'meta', text: `You land in ${V.stops[0].place} and fly home from ${V.stops.at(-1).place}. Your assistant suggests two or three routes in between, and you pick one on the map.` }),
    waiting.plan ? skeleton('Your assistant is planning; the route options appear here once saved.', 2) : null,
    answerBlock('plan', { poll: refresh }),
    h('div', { class: 'acts' }, h('button', { class: 'primary', disabled: !t, onclick: () => askPlan() }, icon(Route), 'Ask your assistant for route options'),
      h('button', { id: 'build-open', onclick: startBuilder }, icon(MapPinPlus), 'Pick stops on the map'),
      V.stops.filter((x) => x.nights > 0).length === 1 ? h('button', { id: 'stay-put', onclick: stayHere }, icon(Check), `Just ${V.stops.find((x) => x.nights > 0).place}`) : null));
}
// One place is the whole trip: the route is settled, and the hotel, picks and days come next
async function stayHere() {
  const x = V.stops.find((m) => m.nights > 0);
  const r = await save('update_trip', { trip_id: V.trip.id, route_done: true }, `the traveller keeps ${x.place} as the whole trip: no more stops.`);
  if (!r) return;
  comparing = false; previewId = null; sel = { kind: 'stop', index: x.index }; pane = 'list';
  render();
}
// Building the route on the map (builder.js): the route list and the map make way for it until Done
function startBuilder() {
  pane = 'list';
  openBuilder(V, { extra: () => (mustsFirst() ? [h('button', { id: 'stay-put', onclick: () => { closeBuilder(); stayHere(); } }, icon(Check), `Just ${V.stops.find((x) => x.nights > 0).place}`)] : unplanned() ? [
      h('button', { id: 'ask-routes', onclick: () => askPlan() }, icon(Route), 'Ask your assistant for route options'),
      V.stops.filter((x) => x.nights > 0).length === 1 ? h('button', { id: 'stay-put', onclick: () => { closeBuilder(); stayHere(); } }, icon(Check), `Just ${V.stops.find((x) => x.nights > 0).place}`) : null] : []),
    // Its hotel, tours and the rides there and on: their numbers leave the screen with the stop
    // what: 'stop' for the whole stop, 'night' for its last one, which takes only the hotel
    askFirst: ({ place, nth, what }, go) => {
      const i = V.stops.map((x, k) => (x.place === place ? k : -1)).filter((k) => k >= 0)[nth] ?? -1;
      const gone = i < 0 ? [] : bookedAt(V.trip.bookings, V.stops, i).filter((b) => what === 'stop' || b.until);
      if (!gone.length) return go();
      openConfirm({ title: what === 'stop' ? `Take ${place} off the route?` : `No night in ${place}?`, text: what === 'stop' ? 'What is booked there leaves your route with it. Undo brings it back.' : `${gone[0].name.slice(0, -place.length - 2)} leaves your route with the last night. Undo brings it back.`,
        more: () => bookedRows(gone, gone.length === 1 ? 'This does not cancel it. If you are not going, cancel it where you booked.' : 'This cancels none of these. If you are not going, cancel them where you booked.'), action: what === 'stop' ? 'Remove stop' : 'Take the night out', run: async () => go(gone) });
    },
    hotelBooked: (place) => (V.stays || []).some((x) => x.place === place && x.chosen?.booked && !ownStay(x.chosen)),
    onSaved: (r) => { take(r); render(); }, onClose: () => { sel = startingPoint(); at = null; listAt = 0; const l = pageEl(); if (l) l.scrollTop = 0; } });
}

const tasteText = () => { const t = V.trip; return `${t.around === 'car' ? ' We get around by car (own or rental).' : t.around === 'public' ? ' We get around by public transport.' : ''}${t.style === 'base' ? ' I want to stay in one place, so one base with day trips instead of moving on.' : t.style === 'around' ? ' I want to travel around.' : ''}${t.interests?.length ? ` What I want to do: ${t.interests.join(', ')}; build the route around the places for that.` : ''}`; };
function askPlan() {
  const t = V.trip.ticket, first = V.stops[0].place, last = V.stops.at(-1).place;
  const before = V.stops.map((x) => `${x.place}:${x.nights}`).join();
  const area = V.trip.area ? ` Keep the route in ${V.trip.area}.` : '', wish = V.trip.wishes ? ` What I have in mind: "${V.trip.wishes}".` : '';
  const booked = t.own ? ` My flights are booked: ${[t.out, t.back ? `home ${t.back}` : null].filter(Boolean).join('; ')} (local times). Plan the first and last day around them: how long the first day really is after landing, and leaving the last stop in time for the flight home.` : '';
  return ask('plan', `Plan the route for my Got a Plan trip "${V.trip.name}" (trip_id "${V.trip.id}")${V.trip.country ? ` in ${V.trip.country}` : ''}: I land in ${first} (${t.to}) on ${longDay(V.trip.start)} and fly home from ${last} (${t.back_from || t.to}) on ${longDay(V.trip.end)}, ${nightsTxt(days(V.trip.start, V.trip.end))}, ${whoTravels()}.${booked}${area}${wish}${tasteText()} Suggest 2 or 3 routes that are really different (for example another order, another region, or fewer stops and longer stays), each ${V.trip.pace === 'packed' ? 'at the brisk pace I like (one-night stops are fine where they help)' : V.trip.pace === 'relaxed' ? `at the relaxed pace I like${days(V.trip.start, V.trip.end) > SHORT_TRIP_NIGHTS ? ' (two nights or more at most stops)' : ''}` : 'at a relaxed pace'} with the stops in travel order and the nights at each, and save them with suggest_routes so I can compare them on the map: a short name and a line on why for each, every option keeps ${first} first and ends in ${last}, uses all ${nightsTxt(days(V.trip.start, V.trip.end))}, and gives every stop its lat and lon, island true for islands, and the stops in between their nearest airport code (the first and last keep the airports of my flights). The flight home leaves from ${last}: end with a stay of a night or more in ${last}, or with ${last} at 0 nights only when the last stay is within about an hour of it, so getting to the airport never takes the morning of the flight. Between places on the same rail network (Japan, Europe) plan the train, not a flight. If the trip really suits one place only, save that one with update_trip instead.${days(V.trip.start, V.trip.end) <= SHORT_TRIP_NIGHTS ? ' This is a short trip: make the first option one base with day trips from it, and any other option at most two places, with a night each at least.' : ''}`,
    { poll: refresh, done: () => !!V.options?.length || V.stops.map((x) => `${x.place}:${x.nights}`).join() !== before, tries: 60 });
}

// ---------------------------------------------------------------- route options: compare two or three ways around
// Claude saves them with suggest_routes; the map shows one, the others faint beside it, and one becomes the route.
const choosing = () => !!V.options?.length && (unplanned() || comparing);
const shownOption = () => V.options.find((o) => o.id === previewId) || V.options.find((o) => o.current) || V.options[0];
const chain = (o) => o.stops.filter((x, i) => x.nights > 0 || i === o.stops.length - 1).map((x) => x.place).join(' → ');
const legCount = (o) => {
  const n = (m) => o.legs.filter((l) => l.kind !== 'out' && l.kind !== 'home' && l.mode === m).length;
  return [[n('flight'), 'flight', 'flights'], [n('train'), 'train', 'trains'], [n('ferry'), 'ferry', 'ferries'], [n('road'), 'drive', 'drives']].filter(([k]) => k).map(([k, one, many]) => `${k} ${k === 1 ? one : many}`).join(' · ');
};
function previewRoute(id) {
  previewId = id;
  pane = 'detail';
  render();
}
// A short trip to one place has no route to plan again: the big entry stays away (the trip menu keeps "Redo route
// planning…", and "Change the route on the map" adds a stop)
const settledShort = () => !V.options?.length && !waiting.routes && V.stops.filter((x) => x.nights > 0).length === 1 && days(V.trip.start, V.trip.end) <= SHORT_TRIP_NIGHTS;
// The way back into planning on a planned trip: route options, fresh ideas from Claude, or a fresh start on the map
function redoEntry() {
  const n = V.options?.length || 0;
  return h('div', { class: 'redo-wrap' },
    h('button', { class: 'build-entry redo-entry', id: 'redo-open', onclick: openRedo }, icon(RotateCcw), h('span', { class: 'main' },
      h('b', { text: 'Redo route planning' }),
      h('span', { class: 'small', text: waiting.routes ? 'Your assistant is suggesting routes; they appear here once saved.' : n ? `Pick another of your ${n} routes, ask your assistant for new ones, or start over` : 'Ask your assistant for new routes, or start over on the map' }))),
    routesAsked?.trip === V.trip.id ? null : answerBlock('routes', { poll: refresh }));
}
// The comparison takes the screen: a map being built makes way for it, with what was changed there saved
function compareRoutes() {
  if (builderOn()) closeBuilder();
  comparing = true; previewId = null; pane = 'list';
  render();
}
// The routes as the assistant saved them, to tell new ones by: their days, and which one is the route now, change with the trip
const routesSaved = () => JSON.stringify((V.options || []).map((o) => [o.name, o.why, o.stops.map((x) => [x.place, x.nights])]));
// Where these routes are asked for stands at the end of a long page, or behind the map a route is built on: that they are
// on their way, and an answer in words, is said on top
let routesAsked = null;            // { trip, at }: the trip, and the answer it had before this was asked
function routesNote() {
  if (!(builderOn() || onTrip()) || routesAsked?.trip !== V.trip.id) return null;
  if (waiting.routes) return h('p', { class: 'small skel-line', role: 'status' }, h('span', { class: 'spark' }, icon(Sparkles)), 'Your assistant is suggesting routes; they appear here once saved.');
  return (answers[answerKey('routes')]?.at || '') > routesAsked.at ? answerBlock('routes', { poll: refresh }) : null;
}
function askRoutes(note = '') {
  if (typeof note !== 'string') note = '';   // a handler given straight to onclick would hand over the click
  const id = V.trip.id, had = routesSaved();
  routesAsked = { trip: id, at: answers[answerKey('routes')]?.at || '' };
  const first = V.stops[0].place, last = V.stops.at(-1).place, now = V.stops.map((x) => `${x.place} (${x.nights})`).join(' → ');
  const fixed = V.trip.ticket ? ` Keep ${first} first and ${last} last, and all ${nightsTxt(days(V.trip.start, V.trip.end))}, since the flights are set; spend the last night in ${last} unless the stay before is within about an hour of it.` : '';
  return ask('routes', `Suggest 2 or 3 other routes for my Got a Plan trip "${V.trip.name}" (trip_id "${V.trip.id}"), for ${whoTravels()}, really different from the one I have now: ${now}.${fixed}${V.trip.wishes ? ` What I have in mind: "${V.trip.wishes}".` : ''}${tasteText()}${V.trip.style === 'base' ? '' : V.trip.pace === 'packed' ? ' I like a brisk pace: one-night stops are fine where they help.' : V.trip.pace === 'relaxed' ? ' I like a relaxed pace: two nights or more at most stops.' : ''}${note ? ` This time: "${note}".` : ''} Save them with suggest_routes, one of them may be my current route, so I can compare them on the map: a short name and a line on why for each, and every stop with ${V.trip.ticket ? 'its lat and lon, island true for islands, and the stops in between with their nearest airport code (the first and last keep the airports of my flights)' : 'its nearest airport code, its lat and lon, and island true for islands'}.`,
    { poll: refresh, done: () => V.trip.id === id && !!V.options?.length && routesSaved() !== had, then: compareRoutes, tries: 60 });
}
function routesList(shown) {
  return [
    h('div', { class: 'routes-head' }, h('h3', { text: unplanned() ? 'Pick your route' : 'Compare routes' }),
      h('p', { class: 'small', text: `${V.options.length} ways to spend ${nightsTxt(days(V.trip.start, V.trip.end))}. Tap one to see it on the map.` })),
    h('ol', { class: 'route-opts' }, V.options.map((o) => h('li', {},
      h('button', { class: 'route-opt', 'aria-pressed': String(o.id === shown.id), onclick: () => previewRoute(o.id) },
        h('span', { class: 'opt-id', text: o.id }),
        o.scene ? h('span', { class: 'opt-art' }, scene(o.name, o.scene, { sky: o.sky || undefined, w: 120, h: 120 })) : null,
        h('span', { class: 'opt-t' }, h('b', { text: o.name }), o.current ? h('span', { class: 'tag', text: 'Your route now' }) : null,
          h('span', { class: 'small chain', text: chain(o) }),
          h('span', { class: 'small', text: [plural(o.stops.filter((x) => x.nights > 0).length, 'stop'), legCount(o)].filter(Boolean).join(' · ') })))))),
    waiting.routes || waiting.plan ? skeleton('Your assistant is suggesting routes; they appear here once saved.', 1) : null,
    h('div', { class: 'acts' },
      h('button', { class: 'ghost', disabled: !!waiting.routes, onclick: askRoutes }, icon(Shuffle), 'Other ideas'),
      unplanned() ? null : h('button', { class: 'ghost', onclick: () => { comparing = false; pane = 'list'; render(); } }, 'Back to my route')),
    answerBlock('routes', { poll: refresh }),
  ].filter(Boolean);
}
function routeDetail(o) {
  // By its letter: the options are new objects after every refresh
  const next = V.options[(V.options.findIndex((x) => x.id === o.id) + 1) % V.options.length];
  const body = [
    h('div', { class: 'dhead' }, h('span', { class: 'small', text: `Route ${o.id} of ${V.options.length}` }), pageTitle(o.name),
      o.why ? h('p', { class: 'meta', text: o.why }) : null),
    h('ol', { class: 'opt-stops' }, o.stops.map((x, i) => {
      const l = o.legs.find((m) => m.after === i - 1 && m.kind !== 'out');
      return h('li', {},
        l ? h('span', { class: 'opt-leg small' }, icon(MODE[l.mode] || Car), l.mode === 'flight' ? `Fly ${l.from} → ${l.to}` : l.mode === 'ferry' ? 'Ferry' : l.mode === 'train' ? 'Train' : 'Drive') : null,
        h('span', { class: 'opt-stop' }, h('span', { class: 'no', text: String(i + 1) }), h('b', { text: x.place }),
          h('span', { class: 'small', text: x.nights ? `${span(x.arrive, x.depart)} · ${nightsTxt(x.nights)}` : `${day(x.arrive)}${i === o.stops.length - 1 && o.legs.some((m) => m.kind === 'home') ? ' · fly home' : ''}` })));
    })),
    h('div', { class: 'acts' },
      o.current ? (unplanned() ? h('button', { class: 'primary', onclick: () => switchRoute(o) }, icon(Check), 'Keep this route') : h('p', { class: 'small', text: 'This is your route now.' }))
        : h('button', { class: 'primary', onclick: () => useRoute(o) }, icon(Check), 'Use this route'),
      V.options.length > 1 ? h('button', { class: 'ghost', onclick: () => previewRoute(next.id) }, `See route ${next.id}`, icon(ArrowRight)) : null),
  ];
  if (narrow()) return [h('button', { class: 'ghost back', onclick: () => { pane = 'list'; render(); } }, icon(ChevronLeft), 'Routes'), ...body.filter(Boolean)];
  return [h('div', { class: 'content' }, body)];
}
function useRoute(o) {
  const gone = offRoute(o.stops, o.legs);
  if (!gone.length) return switchRoute(o);
  openConfirm({ title: `Switch to "${o.name}"?`, text: keptText(gone), action: 'Switch route', run: () => switchRoute(o) });
}
async function switchRoute(o) {
  const r = await save('choose_route', { trip_id: V.trip.id, option: o.id }, `the traveller picked route ${o.id}, "${o.name}": ${chain(o)}.`);
  if (!r) return;
  comparing = false; previewId = null; sel = null; pane = 'list'; at = null; listAt = 0;       // a new route, from its start
  render();
  celebrate(`Route set: ${o.name}`);
}

// ---------------------------------------------------------------- redo route planning
// Flights, dates and travellers stay; only the stops in between change. Anything chosen on the route now that a new
// route leaves out is named first: Got a Plan keeps it, and it shows again if the route comes back.
const stayKeyOf = (x) => `stay|${x.place}|${x.arrive}|${x.depart}`;
function offRoute(stops, legs) {
  const stays = new Set(stops.filter((x) => x.nights > 0).map(stayKeyOf)), places = new Set(stops.map((x) => x.place));
  // Towns share an airport, so a ride is told by its day and its two places, a flight by its key
  const joins = (l) => `${l.date}|${l.fromName}|${l.toName}`, on = new Set(legs.flatMap((l) => [l.key, joins(l)]));
  const ride = (l) => (l.mode === 'flight' ? 'flight' : legNoun(l));
  return [
    ...(V.stays || []).filter((x) => x.chosen && !stays.has(x.key)).map((x) => `your stay${x.chosen.name ? ` at ${x.chosen.name}` : ''} in ${x.place}${x.chosen.booked ? ' (marked booked)' : ''}`),
    ...V.legs.filter((l) => (l.chosen || l.booked) && !on.has(l.mode === 'flight' ? l.key : joins(l))).map((l) => `the ${ride(l)} ${l.fromName} → ${l.toName}${l.booked ? ' (marked booked)' : ''}`),
    ...(V.outings || []).filter((a) => !places.has(a.place)).map((a) => `${a.name} in ${a.place}${a.booked ? ' (marked booked)' : ''}`),
    ...[...new Set(V.stops.map((x) => x.place))].filter((p) => !places.has(p) && (V.picks[p] || []).length).map((p) => `${V.picks[p].length} local pick${V.picks[p].length === 1 ? '' : 's'} for ${p}`),
  ];
}
const keptText = (gone) => `This takes ${listed(gone)} off your route. Got a Plan keeps ${gone.length === 1 ? 'it' : 'them'} saved, so ${gone.length === 1 ? 'it shows' : 'they show'} again if you switch back.${gone.some((x) => x.includes('marked booked')) ? ' Anything you booked still needs changing or cancelling with the hotel or company.' : ''}`;

const redo = { note: '' };
// The top of the trip's page, where it says that the routes are on their way
const toTop = () => { if (!onTrip()) return; if (layout() === 'app') pageEl().scrollTo({ top: 0, behavior: reduced() ? 'auto' : 'smooth' }); else $('app').scrollIntoView?.({ block: 'start' }); };
function openRedo() {
  redo.note = '';
  const opt = (id, ic, title, sub, run) => h('button', { class: 'cal-opt', id, onclick: run },
    h('span', { class: 'kind-ic' }, icon(ic)), h('span', { class: 'pick-t' }, h('span', { class: 'pname', text: title }), h('span', { class: 'kind', text: sub })));
  openPanel({
    title: 'Redo route planning',
    body: () => {
      const n = V.options?.length || 0, current = V.options?.find((o) => o.current);
      return [
        h('p', { class: 'meta', text: `Your ${V.trip.ticket ? 'flights, ' : ''}dates (${span(V.trip.start, V.trip.end)}) and ${travellers(V.trip.adults, V.trip.children)} stay as they are. Only the stops change.` }),
        h('div', { class: 'cal-opts' },
          n ? opt('redo-options', Shuffle, `Pick from your ${n} route options`, current ? `Route ${current.id} is your route now. Compare them on the map.` : 'Compare them side by side on the map.', () => { closeDialog(); compareRoutes(); }) : null,
          opt('redo-ask', MessageSquare, 'Ask your assistant for new routes', 'Two or three fresh ideas to compare. Add a wish below if you like.', () => { const note = redo.note.trim(); closeDialog(); askRoutes(note); toTop(); }),
          opt('redo-map', MapPinPlus, 'Start over on the map', 'Clear the stops in between and tap places to build it again.', startOver)),
        h('label', { class: 'field', for: 'redo-note' }, h('span', { text: 'Anything different this time? (optional, for your assistant)' }),
          h('textarea', { id: 'redo-note', rows: 2, maxlength: 300, placeholder: 'e.g. more beach days, fewer drives, an island or two', value: redo.note, oninput: (e) => { redo.note = e.target.value; } })),
      ];
    },
    actions: () => [h('span', { class: 'grow' }), h('button', { class: 'ghost', onclick: closeDialog }, 'Cancel')],
  });
}
// Back to the first stop with every night, and the last stop where the flight home leaves; the route now stays an option
function startOver() {
  const first = V.stops[0], last = V.stops.at(-1), total = V.stops.reduce((k, x) => k + x.nights, 0);
  const ends = V.stops.length > 1 && last.nights === 0;
  const stop = (x, nights) => ({ place: x.place, nights, ...(x.iata && /^[A-Z]{3}$/i.test(x.iata) ? { airport: x.iata } : {}), ...(x.lat != null && x.lon != null ? { lat: x.lat, lon: x.lon } : {}), ...(x.island ? { island: true } : {}) });
  const stops = ends ? [stop(first, total), stop(last, 0)] : [stop(first, total)];
  const kept = V.legs.filter((l) => l.kind === 'out' || l.kind === 'home');
  const gone = offRoute([{ place: first.place, nights: total, arrive: first.arrive, depart: ends ? last.arrive : V.trip.end }, ...(ends ? [{ place: last.place, nights: 0 }] : [])], kept);
  const was = V.stops.filter((x, i) => x.nights > 0 || i === V.stops.length - 1).map((x) => x.place).join(' → ');
  const both = ends && last.place !== first.place;
  openConfirm({
    title: 'Start the route over?',
    text: `${first.place}${both ? ` and ${last.place}` : ''} stay${both ? '' : 's'}, with all ${nightsTxt(total)}. The stops in between go, and you tap places on the map to build it again. Your route now (${was}) is kept as a route option, so you can switch back.${gone.length ? ` ${keptText(gone)}` : ''}`,
    action: 'Start over',
    run: async () => {
      const r = await save('update_trip', { trip_id: V.trip.id, stops, keep_route: true }, `the traveller started the route of "${V.trip.name}" (${V.trip.id}) over: it was ${was}, and it is now ${stops.map((x) => `${x.place} (${nightsTxt(x.nights)})`).join(' → ')} while they build it again on the map. The old route is kept as a route option.`);
      if (!r) throw new Error('The route could not be saved. Try again.');
      comparing = false; previewId = null; sel = null;
      startBuilder();
    },
  });
}

// Each stop's picture: a real photo of the place, small (ui/photo.js). A photo that arrives later adds its credit below.
const stopQ = (x) => ({ name: x.place, lat: x.lat, lon: x.lon, hint: x.region || undefined, kind: 'stop' });
const stopArt = (x, fine = false) => picture(stopQ(x), { small: true, fine, onPhoto: creditsSoon });
// "Photo credits" at the end of a page: who took the photos on it and under what licence. On the trip's page those of the
// stops (and of a leg's end that is no stop, such as the city the trip flies home to) and of the places on its days; under
// a stop's days, of its places; on a leg's page, of its two ends
const planned = (x) => (V.picks[x.place] || []).filter((p) => p.status !== 'skip').map((p) => pickQ(x, p));
const legEnds = (l) => (l ? [[V.stops[l.after], l.fromName], [V.stops[l.after + 1], l.toName]].map(([x, name]) => (x ? stopQ(x) : { name, kind: 'stop' })) : []);
const creditsOf = (what) => (String(what).startsWith('leg|') ? legEnds(legByKey(what.slice(4))) : what === 'trip' ? [...V.stops.map(stopQ), ...V.legs.flatMap((l) => [l.fromName, l.toName]).filter((n) => n && !V.stops.some((x) => x.place === n)).map((name) => ({ name, kind: 'stop' })), ...V.stops.flatMap(planned)] : planned(V.stops[what] || { place: '' }));
const creditsBox = (what) => h('div', { class: 'pic-credits-box', 'data-of': what }, creditsFor(creditsOf(what)));
let creditsTimer = null;
function creditsSoon() {
  clearTimeout(creditsTimer);
  creditsTimer = setTimeout(() => { for (const el of document.querySelectorAll('.pic-credits-box[data-of]')) el.replaceWith(creditsBox(el.dataset.of)); }, 80);
}

// A stop on the trip's page: its photo with the name over it, which opens the stop, and its days under it
function stopRow(x) {
  const st = stayOf(x), where = x.nights && st?.chosen?.name;
  const when = x.nights ? `${span(x.arrive, x.depart)} · ${nightsTxt(x.nights)}` : x.index === V.stops.length - 1 && V.legs.some((l) => l.kind === 'home') ? `${day(x.arrive)} · departure` : day(x.arrive);
  return h('li', { class: `rl rl-stop${x.nights ? '' : ' pass'}` }, h('h2', { class: 'rl-h' }, h('button', { class: 'row stop', 'data-stop': x.index, id: `row-stop-${x.index}`, 'data-mark': `stop|${x.index}`, 'data-kind': 'stop', 'data-in': x.index, 'data-day': x.arrive, onclick: () => pick({ kind: 'stop', index: x.index }),
    onmouseenter: () => link(x.index, true), onmouseleave: () => link(x.index, false) },
    h('span', { class: 'row-pic' }, stopArt(x, true)),
    h('span', { class: 'badge-n', text: String(x.index + 1) }),
    h('span', { class: 'main' }, h('span', { class: 'place', text: x.place }), h('span', { class: 'sub', text: when }), where ? h('span', { class: 'sub stay-at' }, icon(BedDouble), where) : null),
    icon(ChevronRight))), stopDays(x, { filling: !!waiting.fill, asked: untouched() && toFill().length === 1 && !unplanned() }));
}

// The ride into the town the flight home leaves from arrives after it, or with too little time to change
const clashText = (l) => `Arrives ${l.clash.arrives}${l.clash.nextDay ? ' the next day' : ''}, your flight leaves ${l.clash.leaves}`;
function legState(l) {
  if (l.clash) return { text: l.clash.late ? 'Too late' : 'Too tight', tone: 'warn' };
  if (l.booked) return { text: 'Booked', tone: 'done' };
  if ((over() || (l.leaves || l.date) < today()) && !l.chosen && !(l.mode !== 'flight' && l.selfDrive)) return { text: '', tone: '' };      // nothing is to do for a day that is over
  if (l.mode !== 'flight') return l.chosen ? { text: 'Chosen', tone: 'done' } : l.stale ? { text: 'Date moved', tone: 'warn' } : l.selfDrive ? { text: 'By car', tone: 'done' } : { text: 'To choose', tone: 'todo' };
  if (l.chosen) return { text: 'Chosen', tone: 'done' };
  if (l.stale) return { text: 'Date moved', tone: 'warn' };
  return { text: 'To choose', tone: 'todo' };
}
// A ride on the trip's page: where it goes, then when and how
const legName = (l) => { const w = l.mode === 'flight' ? 'Flight' : legWord(l), how = w === 'Road' ? 'Ride' : w; return l.kind === 'home' ? `${how} home` : `${how} to ${l.toName}`; };
// A line too long for the list breaks before the day or the drive's time, not inside them
const legWhen = (l) => [h('span', { class: 'nw', text: [day((l.mode === 'flight' && l.leaves) || l.date), goesAt(l)].filter(Boolean).join(', ') }), l.mode === 'flight' ? `${l.from} → ${l.to}` : null, l.selfDrive && l.minutes ? h('span', { class: 'nw', text: driveTime(l.minutes) }) : null,
  ...(l.access || []).map((x) => (x.side === 'from' ? `${accessWord(x)} to ${x.code} first` : `then ${accessWord(x)} to ${x.place}`))].filter(Boolean).flatMap((w, i) => (i ? [' · ', w] : [w]));

function legRow(l) {
  const st = legState(l), up = todo()[0]?.leg?.key === l.key;
  return h('li', { class: `rl rl-leg ${st.tone}${l.mode === 'flight' ? ' fly' : ''}${up ? ' up' : ''}` }, h('button', { class: 'row leg', 'data-leg': l.key, id: `row-leg-${l.key}`, 'data-mark': `leg|${l.key}`, 'data-kind': 'leg', 'data-in': Math.min(l.after + 1, V.stops.length - 1), 'data-day': l.date, onclick: () => pick({ kind: 'leg', key: l.key }),
    onmouseenter: () => link(null, true, l.key), onmouseleave: () => link(null, false, l.key) },
    h('span', { class: 'leg-ic' }, icon(legIcon(l))),
    h('span', { class: 'main' }, h('span', { text: legName(l) }), h('span', { class: 'sub' }, ...legWhen(l)),
      l.clash ? h('span', { class: 'sub warn', text: clashText(l) }) : null),
    up ? h('span', { class: 'up-badge', 'aria-hidden': 'true', text: 'Next' }) : !V.trip.undated && (l.leaves || l.date) === today() ? h('span', { class: 'pday-now', text: 'Today' }) : null,
    st.text ? h('span', { class: `state ${st.tone}` }, st.tone === 'done' ? icon(Check) : null, st.text) : null));
}

// Up and down arrows move along the route, from ride to stop to ride, as in a list of messages: the map goes along
function moveWithKeys(e) {
  if ((e.key !== 'ArrowDown' && e.key !== 'ArrowUp') || !e.target.closest('.row')) return;
  const rows = [...$('list').querySelectorAll('.row')], to = rows[rows.indexOf(e.target.closest('.row')) + (e.key === 'ArrowDown' ? 1 : -1)];
  if (!to) return;
  e.preventDefault();
  readAt(to);
  goTo(to);
  to.focus({ preventScroll: true });
}

// ---------------------------------------------------------------- detail
// The stop or leg opened from the trip's page, with the way back to it on top
function detailView() {
  const body = sel.kind === 'budget' ? budgetDetail(V, { save, pick, legIcon: (key) => legIcon(legByKey(key)), todo: todo().map((it) => ({ ...todoWords(it), toBook: it.settled })), due: V.trip.undated ? null : new Set(todo().filter((it) => it.what === 'leg' || it.what === 'hotel').map((it) => (it.leg || it.stay).key)), open: (url) => app.openLink({ url }), confirm: openConfirm }) : sel.kind === 'stop' ? stopDetail(V.stops[sel.index]) : legDetail(legByKey(sel.key));
  // On a phone the way back is the bar's, right above
  return narrow() ? [...body, guide()].filter(Boolean) : [h('div', { class: 'content' }, h('button', { class: 'ghost back', onclick: toDays }, icon(ChevronLeft), 'All days'), body, guide())];
}

function stopDetail(x) {
  // The nearest airport only matters where they fly from or to: a stop between two drives or ferries doesn't need it, and
  // the first and the last one do while the home airport of a trip they fly to isn't known
  const flies = V.legs.some((l) => l.mode === 'flight' && (l.after === x.index || l.after === x.index - 1))
    || (V.trip.there === 'fly' && !V.legs.some((l) => l.kind === 'out') && (x.index === 0 || x.index === V.stops.length - 1));
  const where = [x.region, flies && x.iata && `nearest airport ${x.iata}`].filter(Boolean).join(' · ');
  const nights = x.nights || 0, first = x.index === 0, last = x.index === V.stops.length - 1;
  // A stop with no nights is a place you pass through (the arrival city, the day of the flight home), not a stay: only stays are counted
  const places = V.stops.filter((s) => s.nights > 0).length || V.stops.length, number = V.stops.filter((s) => s.nights > 0 && s.index <= x.index).length;
  const eyebrow = nights || V.stops.length < 2 ? `Stop ${nights ? number : x.index + 1} of ${places}${first ? ' · start' : last ? ' · end' : ''}` : first ? 'Arrival' : last ? 'Day you leave' : 'Passing through';
  // The photographer's line under the picture: filled when this stop's photo is here
  const heroCredit = h('div', { class: 'sh-credit' });
  loadTourLinks(x);
  const todo = picksSection(x), see = todo.see.flat().filter(Boolean), title = see[0]?.querySelector('h3');
  if (see[0]) see[0].dataset.part = 'see';
  if (title) { title.id = 'part-see'; title.tabIndex = -1; }
  return [
    h('div', { class: 'dhead stop-hero' },
      h('div', { class: 'sh-art' }, picture(stopQ(x), { onPhoto: (ph) => { creditsSoon(); if (ph.credit) heroCredit.replaceChildren(creditEl(ph.credit)); } })), h('div', { class: 'hero-shade' }),
      h('div', { class: 'sh-text' },
        leftBooked() || h('span', { class: 'eyebrow', text: eyebrow }),
        pageTitle(x.place),
        h('p', { class: 'meta', text: x.nights ? `${day(x.arrive)} to ${day(x.depart)}` : `Arrive ${day(x.arrive)}` })),
      h('div', { class: 'stepper', role: 'group', 'aria-label': `Nights in ${x.place}` },
        h('button', { class: 'icon', 'aria-label': 'One night fewer', disabled: ui.busy || x.nights === 0, onclick: () => setNights(x, x.nights - 1) }, icon(Minus)),
        h('span', { class: 'val', text: nightsTxt(x.nights) }),
        h('button', { class: 'icon', 'aria-label': 'One night more', disabled: ui.busy || x.nights >= 60, onclick: () => setNights(x, x.nights + 1) }, icon(Plus)))),
    heroCredit,
    nights ? h('div', { class: 'moons', 'aria-hidden': 'true' }, Array.from({ length: Math.min(nights, 21) }, (_, i) => h('i', { style: `--delay:${i * 40}ms` }))) : null,
    where ? h('p', { class: 'small where', text: where }) : null,
    lostNight(x),
    // What to see first: where to stay follows from it, and the days from both
    ...see,
    hotelBlock(x),
    esimBlock(x),
    ...todo.then,
  ];
}

// The way into a stop gets there a day after its first: a flight that lands the next day, a night train or bus. That night
// is spent on it, which one short line says. For the flight out one tap starts the first stop on the landing day with that
// night fewer, so every later date stays. Only the line when the stop would be left without a night, the hotel there is marked booked, or the trip's
// days come from a return fare. Anything else (keep the nights, move the whole trip) is said in the chat or set with the stepper.
function lostNight(x) {
  const out = V.legs.find((l) => l.after === x.index - 1);
  if (!out?.lands || !x.nights || out.lands <= x.arrive || out.lands < today()) return null;      // not once it has landed
  const n = days(x.arrive, out.lands), left = x.nights - n, flies = out.mode === 'flight';
  if (x.index || !flies) return h('p', { class: 'note lost-night', text: `Your ${flies ? 'flight lands' : `${legNoun(out)} arrives`} on ${day(out.lands)}, so ${n === 1 ? `the night of ${day(x.arrive)} is` : `the first ${n} nights are`} spent on the way.` });
  const can = left >= 1 && !V.trip.ticket && !V.trip.undated && !stayOf(x)?.chosen?.booked;
  const go = () => save('update_trip', { trip_id: V.trip.id, start: out.lands, stops: V.stops.map((st) => ({ place: st.place, nights: st.index === 0 ? left : st.nights, ...(st.iata && { airport: st.iata }), ...(st.lat != null && st.lon != null && { lat: st.lat, lon: st.lon }), ...(st.island && { island: true }) })) },
    `the traveller's flight out lands on ${longDay(out.lands)}, so they moved the start of ${x.place} to that day (${nightsTxt(left)} there now); every later date stayed.`);
  return h('p', { class: 'note lost-night' }, h('span', { text: `Your flight lands on ${day(out.lands)}, so the night of ${day(x.arrive)} is lost.` }),
    can ? h('button', { class: 'link', disabled: ui.busy, onclick: go }, `Start on ${day(out.lands)}`) : null);
}

// ---- tours and activities at a stop: search links (the in-app tour search is switched off), booked on GetYourGuide or Klook
const tourKey = (x) => `${V.trip.id}|${x.index}|${x.place}`;
initTaste({ view: () => V, save, render: () => render(), askEat, setPrice: (price) => setHotelPrefs({ ...asPrefs(V.hotels?.prefs), price }) });
initSee({ view: () => V, render: () => render(), today, takePicks });
initWhere({ view: () => V, render: () => render(), save: (...a) => save(...a), open: (index) => openAt({ kind: 'stop', index }), find: (st) => askStay(V.stops[st.stop], st) });
initPicks({ view: () => V, render: () => render(), reveal, takePicks, focusPick, today, day: (x) => (dayOn?.place === x.place ? dayOn.date : null), openSee: (x) => openAt({ kind: 'stop', index: x.index }, 'see'), creditsSoon, credits: (x) => creditsBox(x.index), refresh, askPicks, findTours, skeleton, openBudget: () => pick({ kind: 'budget' }), tourState: (x) => tours[tourKey(x)] || (tours[tourKey(x)] = {}) });

// With the tour search off, the search links are all there is: they load by themselves when a stop opens, once per
// stop, so the first tour link is on screen as soon as a route is chosen. A failed look-up shows nothing.
function loadTourLinks(x) {
  const k = tourKey(x);
  if (!V.activities?.on || V.activities.search || tours[k]?.state) return;
  tours[k] = { ...(tours[k] || {}), state: 'links' };
  const none = () => { tours[k] = { ...tours[k], state: 'none' }; };
  try {                                                         // this runs while a stop is drawn: it must never stop the drawing
    Promise.resolve(app.callServerTool({ name: 'find_activities', arguments: { trip_id: V.trip.id, stop: x.index, limit: 1 } })).then((r) => {
      if (r.isError) return none();
      tours[k] = { ...tours[k], state: 'done', list: [], more: r.structuredContent?.more || [] };
      if (tours[k].more.length) render();
    }).catch(none);
  } catch { none(); }
}

async function findTours(x) {
  const k = tourKey(x);
  tours[k] = { ...(tours[k] || {}), state: 'loading' };
  render();
  try {
    const r = await app.callServerTool({ name: 'find_activities', arguments: { trip_id: V.trip.id, stop: x.index, limit: 8 } });
    if (r.isError) throw new Error(textOf(r) || 'The search failed.');
    const seen = new Set((tours[k].list || []).map((a) => a.title));
    tours[k] = { state: 'done', list: [...(tours[k].list || []), ...(r.structuredContent?.activities || []).filter((a) => !seen.has(a.title))], more: r.structuredContent?.more || [], skipped: tours[k].skipped || [] };
  } catch (e) {
    tours[k] = { ...tours[k], state: 'error', error: e.message || String(e) };
  }
  render();
}

// ---------------------------------------------------------------- the guide: what to do after this, one or two steps
// The route in travel order: the flight out, then each stop and the leg after it
function order() {
  const out = [];
  const first = V.legs.find((l) => l.after === -1);
  if (first) out.push({ kind: 'leg', key: first.key });
  for (const x of V.stops) { out.push({ kind: 'stop', index: x.index }); for (const l of V.legs.filter((m) => m.after === x.index)) out.push({ kind: 'leg', key: l.key }); }
  return out;
}
const sameSel = (a, b) => a && b && a.kind === b.kind && (a.kind === 'stop' ? a.index === b.index : a.key === b.key);
// The next leg still to settle after this point on the route, else the first one left anywhere
function nextAfter(cur) {
  const all = order(), at = all.findIndex((o) => sameSel(o, cur));
  const legs = [...all.slice(at + 1), ...all.slice(0, Math.max(0, at))].filter((o) => o.kind === 'leg').map((o) => legByKey(o.key));
  return legs.find((l) => l && !settled(l)) || null;
}
const legTitle = (l) => `${doWhat(l)}: ${l.mode === 'flight' ? `${l.from} → ${l.to}` : `${l.fromName} → ${l.toName}`}`;
function nextStopAfter(cur) {
  const all = order(), at = all.findIndex((o) => sameSel(o, cur));
  const o = all.slice(at + 1).find((x) => x.kind === 'stop' && V.stops[x.index].nights > 0);
  return o ? V.stops[o.index] : null;
}
function guide() {
  const el = guideRow();
  if (el) arrive(el, 'guide', el.textContent); else arrivals.delete('guide');   // comes in when it has something new to say
  return el;
}
function guideRow() {
  if (!sel || unplanned() || over() || sel.kind === 'budget') return null;
  const cur = sel.kind === 'leg' ? legByKey(sel.key) : null;
  if (cur && !settled(cur)) {                                  // the step on screen comes first; offer only to skip it
    const nx = nextAfter(sel);
    return nx ? h('div', { class: 'guide quiet' }, h('span', { class: 'small', text: 'Not now?' }),
      h('button', { class: 'ghost', onclick: () => pick({ kind: 'leg', key: nx.key }) }, `Skip to: ${legTitle(nx)}`, icon(ArrowRight))) : null;
  }
  const nx = todo()[0], ns = nextStopAfter(sel);
  if (nx && cur && nx.leg?.key === cur.key) return null;       // only its booking is left, and that is on screen
  if (!nx) {
    return h('div', { class: 'guide done' }, h('span', { class: 'guide-ic' }, icon(PartyPopper)),
      h('div', { class: 'guide-t' }, h('b', { text: 'Your whole route is settled' }), h('span', { class: 'small', text: `${allSet()}. Look at it day by day, or keep adding local picks.` })),
      h('div', { class: 'acts' }, h('button', { class: 'primary', onclick: toDays }, icon(Route), 'See your whole trip'),
        ns ? h('button', { onclick: () => pick({ kind: 'stop', index: ns.index }) }, `Next stop: ${ns.place}`) : null));
  }
  const w = todoWords(nx);
  return h('div', { class: 'guide' },
    h('span', { class: 'guide-ic' }, icon(cur ? CircleCheck : w.icon)),
    h('div', { class: 'guide-t' }, h('span', { class: 'small', text: `${cur ? 'Settled. ' : ''}Next up · ${w.when}` }), h('b', { text: w.what })),
    h('div', { class: 'acts' },
      h('button', { class: 'primary', onclick: w.go }, w.out ? 'Open the ticket page' : 'Go to it', icon(w.out ? ExternalLink : ArrowRight)),
      ns && sel.kind === 'stop' ? h('button', { class: 'ghost', onclick: () => pick({ kind: 'stop', index: ns.index }) }, `Next stop: ${ns.place}`) : null));
}

// A moment when something is settled: a check, what it was, and the one next step
function celebrate(what) {
  const nx = todo()[0], w = nx && todoWords(nx);
  toast(what, w ? { text: `Next: ${w.what}`, label: 'Next', icon: w.out ? ExternalLink : ArrowRight, go: w.go } : todo().length ? {} : { text: 'Everything is settled' });
}
// The details saved. Someone joined or dropped out: prices found for another number of travellers are named once, with
// the way to the list of them
function detailsSaved(r) {
  const was = headsOf(V.trip);
  showResult(r);
  const now = headsOf(V.trip), old = now === was ? [] : V.budget.lines.filter((x) => x.heads);
  if (old.length) toast(`Now ${plural(now, 'traveller')}`, { text: `${plural(old.length, 'price')} ${old.length === 1 ? 'is' : 'are'} for ${old.every((x) => x.heads === old[0].heads) ? plural(old[0].heads, 'traveller') : 'another number of travellers'}`, label: 'See', icon: ArrowRight, go: () => openAt({ kind: 'budget' }) });
}
// What a press changed, for a screen reader: one line that stays on the page, since a whole part read out again says too much
const saidEl = h('p', { class: 'sr-only', role: 'status', id: 'said' });
function say(text) {
  if (!saidEl.isConnected) document.body.append(saidEl);
  saidEl.textContent = '';
  setTimeout(() => { saidEl.textContent = text; }, 60);      // the same words twice are read twice
}
let toastTimer = 0;
function toast(what, next = {}) {
  if (screen !== 'trip') return;                    // a save that lands after the traveller left the trip
  const el = h('div', { class: 'toast', role: 'status', 'data-trip': V.trip.id },
    h('span', { class: 'toast-ic' }, icon(Check)),
    h('span', { class: 'toast-t' }, h('b', { text: what }), next.text ? h('span', { class: 'small', text: next.text }) : null),
    next.go ? h('button', { class: 'primary', onclick: () => { el.remove(); next.go(); } }, next.label, icon(next.icon)) : null);
  document.querySelector('.toast')?.remove();
  $('app').append(el);
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.classList.add('out'); setTimeout(() => el.remove(), 150); }, 6500);
}
// It lies over the lower part of the page: once the traveller starts to type there, it makes way. A dialog covers it as it is
document.addEventListener('focusin', (e) => {
  const el = document.querySelector('.toast:not(.out)');
  if (el && e.target.matches?.('input, textarea, select') && !e.target.closest('.am-wrap')) { el.classList.add('out'); setTimeout(() => el.remove(), 150); }
});

// Where to sleep: the stop's nights as a Booking.com search, the hotel picked (from any hotel search) and whether it's booked
// A mobile data plan for a country outside the traveller's roaming area: on the first stop there, once the trip is known to leave it
function esimBlock(x) {
  if (!V.esim?.on || !V.esim.home || !V.esim.needed?.length) return null;
  const ek = `${V.trip.id}|${V.stops.map((y) => y.place).join('>')}|${V.esim.home}`, e = esim[ek];
  if (!e) {
    esim[ek] = { offers: [] };
    app.callServerTool({ name: 'find_esim', arguments: { trip_id: V.trip.id } }).then((r) => { if (r.isError) { delete esim[ek]; return; } esim[ek] = { offers: r.structuredContent?.offers || [] }; if (esim[ek].offers.length) render(); }).catch(() => { delete esim[ek]; });
    return null;
  }
  const o = e.offers.find((y) => y.first_stop === x.index);
  if (!o) return null;
  return h('section', { class: 'block esim' },
    h('div', { class: 'block-head' }, h('h3', { text: `Mobile data in ${o.country}` }), h('span', { class: 'small', text: 'An eSIM works on arrival, without roaming fees' })),
    h('div', { class: 'acts' }, o.links.map((l) => h('button', { class: 'ghost', onclick: () => app.openLink({ kind: 'esim', url: l.url }) }, icon(ExternalLink), `${l.site} eSIM`))),
    adNote(o.links.map((l) => l.site).join(' and ')));
}
const stayOf = (x) => (V.stays || []).find((st) => st.stop === x.index) || null;
function stayState(st) {
  if (st.chosen?.booked) return { text: ownStay(st.chosen) ? 'Settled' : 'Booked', tone: 'done' };
  if (st.chosen) return { text: 'Chosen', tone: 'done' };
  if (over() || st.checkout <= today()) return { text: '', tone: '' };
  if (st.stale) return { text: 'Dates moved', tone: 'warn' };
  return { text: 'To choose', tone: 'todo' };
}
// Besides Booking.com, the other hotel programmes that are on: asked once per stay and its dates, shown as small links
function loadAlso(st) {
  const k = `${st.key}|${V.trip.id}|${V.trip.adults}|${(V.trip.children || []).join(',')}|${V.trip.rooms || 1}`;
  if (!V.hotels?.also || st.chosen || alsoHotels[k]) return st.chosen ? [] : alsoHotels[k]?.list || [];
  alsoHotels[k] = { list: [] };
  app.callServerTool({ name: 'hotel_link', arguments: { trip_id: V.trip.id, stop: st.stop } }).then((r) => {
    if (r.isError) { delete alsoHotels[k]; return; }
    alsoHotels[k] = { list: r.structuredContent?.stays?.find((y) => y.key === st.key)?.also || [] };
    if (alsoHotels[k].list.length) render();
  }).catch(() => { delete alsoHotels[k]; });
  return [];
}
function hotelBlock(x) {
  const st = stayOf(x);
  if (!st) return null;
  // No dates yet: there is nothing to search a hotel for, so the block says what opens it
  if (V.trip.undated) return h('section', { class: 'block stay' },
    h('div', { class: 'block-head' }, h('h3', { text: 'Where to stay' }), h('span', { class: 'small', text: nightsTxt(st.nights) })),
    areasBlock(st),
    h('p', { class: 'meta', text: `Hotels are searched for exact nights. Add your dates when you know them, and ${x.place} gets its hotel search.` }),
    h('div', { class: 'acts' }, h('button', { onclick: () => openEdit(V.trip, detailsSaved) }, icon(CalendarPlus), 'Add dates')));
  // Left already, and no hotel was saved for it: nothing to ask any more
  if (st.checkout <= today() && !st.chosen && !st.stale) return null;
  const also = loadAlso(st);
  const state = stayState(st), c = st.chosen, key = `stay|${st.key}`, own = ownStay(c);
  const more = noteRest(c?.note), renaming = own && ownPlace.isOpen(key);
  const ownForm = () => ownPlace(key, (name) => save('choose_stay', { trip_id: V.trip.id, stay_key: st.key, name, booked: true, source: OWN_PLACE, ...(own && c.note ? { note: c.note } : {}) }, `the traveller has their own place to stay in ${st.place}: ${name}. No hotel is needed there.`));
  return h('section', { class: 'block stay', 'data-part': 'stay' },
    h('div', { class: 'block-head' }, h('h3', { id: 'part-stay', tabindex: '-1', text: 'Where to stay' }),
      state.text ? h('span', { class: `pill ${state.tone}` }, state.tone === 'done' ? icon(Check) : null, state.text) : null,
      h('span', { class: 'small', text: `${day(st.checkin)} to ${day(st.checkout)} · ${nightsTxt(st.nights)}` })),
    st.stale ? h('div', { class: 'note warn' }, `${st.stale.name} was saved for ${day(st.stale.checkin)} to ${day(st.stale.checkout)}, before the dates moved. ${st.stale.booked && !ownStay(st.stale) ? `It was marked booked, so change or cancel it with the hotel${cancelDay(st.stale, today())?.left >= 0 ? ` (${cancelUntil(st.stale)})` : ''}. ` : ''}Choose a place for the new dates. `,
      h('button', { class: 'link', disabled: ui.busy, onclick: () => clearStay(st, st.stale) }, 'Remove it')) : null,
    // Chosen: the hotel, what can be done with it and its booking stay together; how to look for one is done with
    c ? h('div', { class: 'ticket stay-ticket' },
      c.photo ? h('span', { class: 'see-pic so-pic' }, picture({ name: c.name, photo: c.photo })) : null,
      h('div', { class: 'tmain' },
        h('p', { class: 'tsum' }, h('span', { class: 'kind-ic' }, icon(own ? House : BedDouble)), c.name),
        c.meals ? h('p', { class: 'meals' }, h('span', { class: 'pill done' }, icon(UtensilsCrossed), MEAL_WORDS[c.meals])) : null,
        own || over() ? null : cancelPill(c),
        own ? (c.note ? h('p', { class: 'small', text: c.note }) : null)
          : h('p', { class: 'small', text: [c.area, nearText(st, c), c.booked ? more : c.note, c.source && !isOwn(c.source) ? `via ${c.source}` : null].filter(Boolean).join(' · ') || ' ' })),
      own ? null : h('div', { class: 'tside' }, c.price != null ? h('span', { class: 'price', text: money(c.price, c.currency) }) : null,
        h('span', { class: 'small', text: nightsPrice(st.nights, c.price, c.currency) }))) : null,
    c && !own ? partyNote(c, c.booked, 'hotel') : null,
    renaming ? ownForm() : own ? h('div', { class: 'acts' },
      h('button', { id: `own-${st.stop}`, onclick: () => ownPlace.open(key, c.name) }, 'Change'),
      h('button', { class: 'ghost', disabled: ui.busy, onclick: () => clearStay(st, c) }, 'Find a hotel instead')) : c ? h('div', { class: 'acts' },
      c.booked && !c.link ? null : h('button', { class: c.link && !c.booked ? 'primary' : '', onclick: () => app.openLink({ kind: 'hotel', url: c.link || st.link }) }, icon(ExternalLink), c.link ? 'Booking page' : 'Find hotels on Booking.com'),
      h('button', { 'aria-pressed': String(!!c.booked), disabled: ui.busy, onclick: () => setStayBooked(st, !c.booked) }, icon(Check), c.booked ? 'Booked' : 'Mark booked'),
      h('button', { class: 'ghost', disabled: ui.busy, onclick: () => clearStay(st, c) }, 'Choose another hotel')) : null,
    c?.booked && !renaming ? bookingInfo(key, { ref: refOf(c.note), price: c.price, currency: c.currency, ...(!own && { until: c.free_cancel_until || '', lastDay: st.checkin }) }, (d) => saveStay(st, { ...(d.ref != null && { note: withRef(c.note, d.ref, 160) }), ...d.paid, ...(d.until != null && { free_cancel_until: d.until || null }) },
      `the traveller saved the booking details of ${c.name} in ${st.place}.`), own) : null,
    ...(c ? [] : [areasBlock(st), hotelPrefsEl(st), st.options?.length ? stayOptions(st) : null, ownForm()]),
    waiting[key] ? skeleton(`Your assistant is suggesting where to stay in ${x.place}`, 2) : null,
    answerBlock(key, { poll: refresh }),
    c ? null : h('div', { class: 'acts' },
      h('button', { class: st.options?.length || areaPicked(st) ? '' : 'primary', onclick: () => app.openLink({ kind: 'hotel', url: st.link }) }, icon(ExternalLink), 'Find hotels on Booking.com'),
      areaPicked(st) ? null : h('button', { class: 'ghost', onclick: () => askStay(x, st) }, icon(MessageSquare), 'Ask your assistant where to stay'),       // an area picked has its own button, under it
      h('button', { class: 'ghost', id: `own-${st.stop}`, onclick: () => ownPlace.open(key) }, icon(House), 'I have a place')),
    !c && also.length ? h('p', { class: 'small' }, 'Also on ', also.flatMap((l, j) => [j ? ' · ' : '', h('button', { class: 'link', text: l.site, onclick: () => app.openLink({ kind: 'hotel', url: l.url }) })])) : null,
    !own && (V.hotels?.partnerLinks || c?.partner || (!c && also.length)) ? adNote([V.hotels?.partnerLinks ? 'Booking.com' : null, ...(c ? [typeof c.partner === 'string' ? c.partner : null] : also.map((l) => l.site))].filter(Boolean).filter((x, i, a) => a.indexOf(x) === i).join(', ') || 'Hotel') : null);
}
// The part of town comes before the hotel: the areas suggested, as photos to pick from, and what the picked one changes
function areasBlock(st) {
  const row = whereRow(st, 'area', 'stop'), named = areaPicked(st);
  // An area they named themselves is on no photo: it says so, with a way back
  const line = named && !st.areas?.list.some((a) => a.name === named) ? h('p', { class: 'small area-named' }, icon(MapPin), ` Looking in ${named}. `, h('button', { class: 'link', disabled: ui.busy, onclick: () => save('set_hotel_prefs', { trip_id: V.trip.id, place: st.place, area: null }, `the traveller no longer wants to stay in ${named} in ${st.place}.`) }, 'Look everywhere')) : null;
  return row || line ? h('div', { class: 'see-wrap areas' }, row, line, findHotels(st)) : null;
}
// Until when it can be cancelled for nothing: in its last week, once booked, as a warning; once over, only a booked one says so
function cancelPill(x) {
  const c = cancelDay(x, today());
  if (!c || (c.ended && !x.booked)) return null;
  const text = cancelText(x, today());
  return c.ended ? h('p', { class: 'small', text }) : h('p', { class: 'meals' }, h('span', { class: `pill ${x.booked && c.soon ? 'warn' : 'done'}` }, icon(x.booked && c.soon ? CalendarClock : ShieldCheck), text));
}
// The places Claude saved for a stop, side by side: swipe through them, open one on Booking.com or choose it
const optScroll = {};      // where each stop's cards were scrolled to, so a re-render keeps them there
function stayOptions(st) {
  const choose = (o) => save('choose_stay', { trip_id: V.trip.id, ...optionArgs(st, o) }, `the traveller chose ${o.name} in ${st.place}.`);
  const pics = st.options.some((o) => o.photo);           // a photo for one and none for another still line up
  const n = st.options.length;
  // The lowest price among the cards, when at least two have one in the same currency and one is cheapest outright
  const priced = st.options.filter((o) => o.price > 0);
  const low = priced.length > 1 && priced.every((o) => o.currency === priced[0].currency) ? priced.reduce((a, b) => (b.price < a.price ? b : a)) : null;
  const lowest = low && priced.filter((o) => o.price === low.price).length === 1 ? low : null;
  const row = h('div', { class: 'stay-opts', role: 'list', tabindex: '0', 'aria-label': `Places to stay in ${st.place}` },
    st.options.map((o, i) => h('div', { class: 'stay-opt', role: 'listitem' },
      pics ? h('span', { class: 'see-pic so-pic' }, picture(o.photo ? { name: o.name, photo: o.photo } : { name: '' }), Number.isFinite(o.lat) ? h('span', { class: 'see-no', 'aria-hidden': 'true', text: String(i + 1) }) : null) : null,
      h('p', { class: 'so-name', text: o.name }),
      h('p', { class: 'small so-meta' }, o.stars ? h('span', { class: 'so-stars', 'aria-label': `${o.stars} stars` }, icon(Star), String(o.stars)) : null,
        o.score != null ? `${o.score.toFixed(1)}${o.reviews ? ` · ${Number(o.reviews).toLocaleString('en-GB')} reviews` : ''}` : null),
      o.meals ? h('p', { class: 'meals' }, h('span', { class: 'pill done' }, icon(UtensilsCrossed), MEAL_WORDS[o.meals])) : null,
      cancelPill(o),
      o.area || nearText(st, o) ? h('p', { class: 'small', text: [o.area, nearText(st, o)].filter(Boolean).join(' · ') }) : null,
      o.note ? h('p', { class: 'small so-note', text: o.note }) : null,
      h('div', { class: 'so-foot' },
        o.price != null ? h('span', { class: 'so-price' }, h('span', { class: 'price', text: money(o.price, o.currency) }),
          o === lowest ? h('span', { class: 'pill done so-low', text: 'Lowest price' }) : null) : null,
        h('span', { class: 'small', text: nightsPrice(st.nights, o.price, o.currency) })),
      h('div', { class: 'acts' },
        h('button', { class: 'primary', 'aria-label': `Choose ${o.name}`, disabled: ui.busy, onclick: () => choose(o) }, icon(Check), 'Choose'),
        o.link ? h('button', { class: 'ghost', 'aria-label': `${o.name} on Booking.com`, onclick: () => app.openLink({ kind: 'hotel', url: o.link }) }, icon(ExternalLink), 'Booking.com') : null))));
  const step = (dir) => row.scrollBy({ left: dir * (row.firstElementChild?.getBoundingClientRect().width + 8 || 240), behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
  const count = h('span', { class: 'small', text: `${n} place${n === 1 ? '' : 's'} to choose from` });
  const at = () => { const w = row.firstElementChild?.getBoundingClientRect().width + 8 || 1; return Math.min(n, Math.round(row.scrollLeft / w) + 1); };
  row.addEventListener('scroll', () => { optScroll[st.key] = row.scrollLeft; if (n > 1) count.textContent = `${at()} of ${n}`; }, { passive: true });
  requestAnimationFrame(() => { row.scrollLeft = optScroll[st.key] || 0; });
  const other = st.options.find((o) => o.price > 0 && otherHeads(o, headsOf(V.trip)));      // looked up before someone joined or dropped out
  return h('div', { class: 'stay-opts-wrap' },
    other ? h('p', { class: 'small', text: `Prices for ${plural(other.heads, 'traveller')}; the trip has ${headsOf(V.trip)}.` }) : null,
    h('div', { class: 'so-head' }, count, n > 1 ? h('span', { class: 'so-nav' },
      h('button', { class: 'ghost icon-btn', 'aria-label': 'Previous place', onclick: () => step(-1) }, icon(ChevronLeft)),
      h('button', { class: 'ghost icon-btn', 'aria-label': 'Next place', onclick: () => step(1) }, icon(ChevronRight))) : null),
    row);
}
// What matters in a hotel: one price level and any number of wishes, for the whole trip or for one place only (a
// jungle lodge or a one-night stop seldom wants what the resort weeks do). A tap shows at once and is saved a moment
// later (several quick taps make one save); the server then filters the stops' Booking.com searches.
const PRICE_CHIPS = [['budget', 'Budget', 1], ['mid', 'Mid-range', 2], ['luxury', 'Luxury', 3]];
// "€€" in the currency the trip is counted in; one written with letters (CHF, kr) is no sign to repeat
const priceSign = (n) => { const s = new Intl.NumberFormat('en-GB', { style: 'currency', currency: V.budget?.currency || 'EUR', currencyDisplay: 'narrowSymbol' }).formatToParts(0).find((x) => x.type === 'currency')?.value || ''; return /\p{L}/u.test(s) ? '' : s.repeat(n); };
const WANT_CHIPS = [['clean', 'Very clean', SprayCan], ['location', 'Great location', MapPin], ['breakfast', 'Breakfast', Coffee], ['allinc', 'All-inclusive', UtensilsCrossed],
  ['pool', 'Pool', Waves], ['family', 'Family-friendly', Baby], ['quiet', 'Quiet', Moon], ['parking', 'Parking', CircleParking], ['stepfree', 'Step-free', Accessibility], ['cancel', 'Free cancellation', ShieldCheck]];
const NO_FILTER = new Set(['location', 'quiet', 'parking', 'stepfree']);
const MEAL_WORDS = { room: 'Room only', breakfast: 'Breakfast included', half: 'Half board', full: 'Full board', all: 'All-inclusive' };
let prefsTimer = 0, prefsSeq = 0;
let prefsOpen = null;                    // the newest tap while its save is not answered: a look at the server that set off before it doesn't undo it
const asPrefs = (x) => ({ price: x?.price || null, wants: [...(x?.wants || [])] });
// The choices that apply to a stay: its place's own, else the trip's
const hotelPrefs = (st) => asPrefs(st?.ownPrefs ? st.prefs : V.hotels?.prefs);
// place: the choices are for that place only; sameAsTrip: that place follows the trip's choices again
function showPrefs({ next, place, sameAsTrip }) {
  if (place) {
    V.stays = (V.stays || []).map((x) => (x.place === place ? { ...x, ownPrefs: !sameAsTrip, prefs: sameAsTrip ? V.hotels?.prefs || null : next } : x));
  } else V.hotels = { ...V.hotels, prefs: next.price || next.wants.length ? next : null };
}
function setHotelPrefs(next, { place = null, sameAsTrip = false } = {}) {
  const trip_id = V.trip.id, seq = ++prefsSeq;
  prefsOpen = { trip_id, next, place, sameAsTrip };
  showPrefs(prefsOpen);
  render();
  clearTimeout(prefsTimer);
  const args = sameAsTrip ? { trip_id, place, same_as_trip: true } : { trip_id, price: next.price, wants: next.wants, ...(place && { place }) };
  prefsTimer = setTimeout(async () => {
    try {
      const r = await call('set_hotel_prefs', args);
      if (seq === prefsSeq) { prefsOpen = null; take(r); }              // a newer tap since keeps what it shows; its own save follows
      showError('');
    } catch (e) { if (seq === prefsSeq) prefsOpen = null; showError(e.message || String(e)); }
    render();
  }, 450);
}
function hotelPrefsEl(st) {
  const own = !!st?.ownPrefs, p = hotelPrefs(st), stays = V.stops.filter((x) => x.nights > 0).length;
  const n = (p.price ? 1 : 0) + p.wants.length;
  const askOnly = p.wants.filter((k) => NO_FILTER.has(k)).map((k) => WANT_CHIPS.find((c) => c[0] === k)[1].toLowerCase());
  const filters = !!p.price || p.wants.some((k) => !NO_FILTER.has(k)), asks = askOnly.length > 1 ? `${askOnly.slice(0, -1).join(', ')} and ${askOnly.at(-1)}` : askOnly[0];
  const filtered = !asks ? 'Booking.com opens filtered to match.' : filters ? `Booking.com opens filtered to match; your assistant also looks for ${asks}.` : `Your assistant looks for ${asks}; Booking.com is not filtered for it.`;
  const hint = !n ? (own ? `Nothing set for ${st.place}: its Booking.com search is unfiltered.` : `Tap what matters${stays > 1 ? `, for every stop or only ${st.place}` : ''}. Booking.com opens filtered to match, and your assistant looks for it too.`)
    : own ? `${filtered} Only for ${st.place}.` : `${filtered}${V.stops.filter((x) => x.nights > 0).length > 1 ? ' Same for every stop.' : ''}`;
  const change = (next) => setHotelPrefs(next, { place: own ? st.place : null });
  return h('div', { class: 'hprefs' },
    h('div', { class: 'hp-head' }, h('span', { class: 'hp-title', text: n ? 'What matters to you' : `What do you want from a place to stay${own || stays < 2 ? ` in ${st.place}` : ''}?` }),
      n ? h('button', { class: 'link', onclick: () => change({ price: null, wants: [] }) }, 'Clear') : null),
    st && V.stops.filter((x) => x.nights > 0).length > 1 ? h('div', { class: 'hp-scope', role: 'group', 'aria-label': 'Where these choices apply' },
      h('button', { 'aria-pressed': String(!own), onclick: () => own && setHotelPrefs(null, { place: st.place, sameAsTrip: true }) }, 'Every stop'),
      h('button', { 'aria-pressed': String(own), onclick: () => !own && setHotelPrefs(p, { place: st.place }) }, h('span', { class: 'hp-label', text: `Only ${st.place}` }))) : null,
    h('div', { class: 'hp-price', role: 'group', 'aria-label': 'Price level' },
      PRICE_CHIPS.map(([k, label, sign]) => h('button', { 'aria-pressed': String(p.price === k), onclick: () => change({ ...p, price: p.price === k ? null : k }) },
        priceSign(sign) ? h('span', { class: 'hp-sign', text: priceSign(sign) }) : null, h('span', { class: 'hp-label', text: label })))),
    h('div', { class: 'hp-wants', role: 'group', 'aria-label': 'What matters in a hotel' },
      WANT_CHIPS.map(([k, label, ic]) => {
        const on = p.wants.includes(k);
        return h('button', { class: 'hp-chip', 'aria-pressed': String(on), onclick: () => change({ ...p, wants: on ? p.wants.filter((w) => w !== k) : [...p.wants, k] }) },
          icon(on ? Check : ic), label);
      })),
    h('p', { class: 'small hp-hint', text: hint }));
}
// The wishes in words for Claude: "a mid-range price; breakfast included; a pool"
const PRICE_WORDS = { budget: 'a low price and good value for money', mid: 'a mid-range price (3 to 4 stars)', luxury: 'a luxury place (4 or 5 stars)' };
const WANT_WORDS = { clean: 'spotless rooms with high cleanliness scores in reviews', location: 'a central location close to things on foot', breakfast: 'breakfast included',
  allinc: 'all-inclusive or full board, meals included and drinks where possible', pool: 'a swimming pool',
  family: 'family rooms, good for children', quiet: 'a quiet place away from nightlife and road noise',
  parking: 'parking at the place or close by, with what it costs', stepfree: 'step-free access from the street to the room', cancel: 'free cancellation' };
function prefsWords(st) {
  const p = hotelPrefs(st);
  return [p.price && PRICE_WORDS[p.price], ...p.wants.map((k) => WANT_WORDS[k])].filter(Boolean);
}

// A hotel marked booked is asked about first: its confirmation number goes too
const clearStay = (st, c) => (c.booked && !ownStay(c) ? openConfirm({ title: `Take ${c.name} off the trip?`, text: 'It is marked booked. Its confirmation number and the price you paid go too. This does not cancel the booking itself.', action: 'Take it off', run: () => dropStay(st, c) }) : dropStay(st, c));
const dropStay = (st, c) => save('clear_stay', { trip_id: V.trip.id, stay_key: c === st.stale ? `stay|${st.place}|${st.stale.checkin}|${st.stale.checkout}` : st.key }, `the traveller removed ${c.name} from ${st.place}.`);
// A new price answers what the note said about the old one; its confirmation number stays
const PRICE_SAID = /(?:^| · )(?:Price from the earlier dates, check it|[^·]+ was for \d+ nights?, check the new price)/g;
const withoutOldPrice = (note) => withRef((noteRest(note) || '').replace(PRICE_SAID, '').replace(/^ · /, ''), refOf(note), 160);
const saveStay = (st, change, told) => save('choose_stay', { trip_id: V.trip.id, stay_key: st.key, ...Object.fromEntries(Object.entries({ ...st.chosen, ...change, ...(change.price > 0 && (change.note ?? st.chosen.note) && { note: withoutOldPrice(change.note ?? st.chosen.note) }) }).filter(([k, v]) => v != null && ['name', 'price', 'currency', 'link', 'source', 'meals', 'note', 'booked'].includes(k))), ...(change.free_cancel_until !== undefined && { free_cancel_until: change.free_cancel_until }) }, told);
const setStayBooked = async (st, booked) => {
  // Booked for the new dates now: what the note said to ask for is done
  const note = booked && st.chosen.note?.includes(ASK_DATES) ? st.chosen.note.replace(new RegExp(`(?:^|, )booked for [^:]+: ${ASK_DATES}`, 'i'), '').replace(/^(?:, | · )/, '') : null;
  const r = await saveStay(st, { booked, ...(note != null && { note }) }, `the traveller marked ${st.chosen.name} in ${st.place} as ${booked ? 'booked' : 'not booked yet'}.`);
  if (r && booked && !refOf(st.chosen.note)) { openForm(`stay|${st.key}`, { price: typedAmount(st.chosen.price, st.chosen.currency), currency: st.chosen.currency || V.budget.currency }); render(); }
  return r;
};
function askStay(x, st) {
  const mark = () => { const s = stayOf(x); return JSON.stringify([s?.chosen, s?.options, s?.areas]); }, before = mark();
  const town = x.region ? `${x.place} (${x.region})` : x.place, area = areaPicked(st), where = area ? `${area}, ${town}` : town;
  const p = hotelPrefs(st), wish = prefsWords(st);
  // The part of town first: where nothing is said about it yet, this answer brings areas to pick from and the next one
  // hotels. A place too small to have areas goes straight on to hotels
  const first = !area && !st.areas && st.nights > 1 ? ` If ${x.place} has different parts to stay in, only the area for now: save the two to four that suit us best, close to what we want to see, with Got a Plan's set_hotel_prefs (trip_id "${V.trip.id}", place "${x.place}", areas: each with its name, why it suits us and its middle), and stop there, so I can pick one on the map before you look for hotels. If there is nothing to choose between, save areas [] and go on:` : '';
  const car = V.trip.there === 'car' || V.trip.around === 'car' || V.trip.selfDrive ? ' We come by car, so tell me about parking and what it costs.' : '';
  // Reviews say most about cleanliness and quiet: point Claude at them only when the traveller asked for them
  const byReviews = ['clean', 'quiet'].filter((k) => p.wants.includes(k)).map((k) => (k === 'clean' ? 'cleanliness' : 'quiet'));
  const wants = wish.length ? ` What matters to me: ${wish.join('; ')}. Pick the area and the kind of place that fits all of that, and tell me what to check on Booking.com for it: Got a Plan's link is already filtered for what Booking.com can filter${byReviews.length ? `, and for ${byReviews.join(' and ')} the reviews count most` : ''}.` : '';
  const trip = V.trip.wishes ? ` What I have in mind for the whole trip, in my words: "${V.trip.wishes}".` : '';
  // Nothing picked although the planner asked right above the button: the assistant goes by the trip rather than
  // asking again first, and says what it assumed, so the traveller can put it right (set_hotel_prefs)
  const open = !wish.length && !st.ownPrefs ? ` I haven't picked what matters to me in a hotel in ${x.place} and leave it to you: unless the chat already says what I want, go by this trip without asking me first, and say in one line what kind of place you looked for; if I then tell you what I want there, save it with set_hotel_prefs (trip_id "${V.trip.id}"; place "${x.place}" when it is for this place only).` : '';
  // Hotels are the one lookup where the traveller's own hotel-search connectors help: they have the places and the prices
  return ask(`stay|${st.key}`,
    `Where should I stay in ${where} from ${longDay(st.checkin)} to ${longDay(st.checkout)} (${nightsTxt(st.nights)}), ${whoTravels()}?${wants}${trip}${open}${car}${first} ${area || first || !st.areas?.list.length ? 'Tell me' : 'I haven\'t picked an area, so take the one that suits us best and tell me which, and'} what kind of place to look for. ${inClaude() ? 'If I have a hotel-search connector in Claude (Booking.com, Expedia or another), search it for these dates' : 'If you have a hotel search, use it for these dates'} and pick the five places that fit best, with their price for the stay and what meals it includes; otherwise answer from what you know. Save them with Got a Plan's save_stay_options (trip_id "${V.trip.id}", stay_key "${st.key}"), best fit first, each with its Booking.com page link, stars, review score, price for the stay, meals and, where the rate says it, the last day of free cancellation, and its photo and position from the hotel search, so I can compare them as cards in the planner and choose there. Give me Got a Plan's Booking.com search for these dates with hotel_link (trip_id "${V.trip.id}", stop ${st.stop}). If I name the place I picked in the chat instead, save it to Got a Plan with choose_stay (trip_id "${V.trip.id}", stay_key "${st.key}"), with meals when the rate includes any. For flights, tours and getting between places, use only Got a Plan's own tools and what you know.`,
    { poll: refresh, done: () => mark() !== before, own: false });
}

// While Claude works: a line saying so, and grey rows where the answer will appear; Refresh only after a while
function skeleton(line, rows = 3) {
  return h('div', { class: 'skel', role: 'status' },
    h('p', { class: 'small skel-line' }, h('span', { class: 'spark' }, icon(Sparkles)), line),
    Array.from({ length: rows }, () => h('div', { class: 'skel-row' }, h('i', { class: 'a' }), h('i', { class: 'b' }), h('i', { class: 'c' }), h('i', { class: 'd' }))),
    h('button', { class: 'link skel-refresh', text: 'Refresh', onclick: () => refresh() }));
}

function legDetail(l) {
  // The next step opens here: the ticket or where to find one, or the note on a ride that comes too late
  const parts = legParts(l), ride = parts.find((x) => (l.clash ? x.matches('.tight') : !x.matches('.leg-hero, .tight, .access')));
  if (ride) ride.dataset.part = 'ride';
  return parts;
}
function legParts(l) {
  const what = l.mode === 'flight' ? `Flight · ${l.leaves ? `leaves ${longDay(l.leaves)}, lands ${longDay(l.date)}` : longDay(l.date)} · ${l.from} → ${l.to}` : `${legWord(l).replace(/^(Road|Drive)$/, l.chosen ? '$1' : 'By road')} · ${longDay(l.date)}${l.selfDrive && l.minutes ? ` · ${driveTime(l.minutes)}` : l.chosen && rideTime(l) ? ` · ${driveTime(rideTime(l))}` : l.km ? ` · ${l.km} km in a straight line` : ''}`;
  const a = l.after >= 0 ? V.stops[l.after] : null, b = V.stops[l.after + 1] || null;
  const st = legState(l);
  return [h('div', { class: `dhead leg-hero m-${l.mode}` },
    h('div', { class: 'lh-ends' },
      h('span', { class: 'lh-end' }, h('span', { class: 'lh-art' }, a ? stopArt(a) : picture({ name: l.fromName, kind: 'stop' }, { small: true, onPhoto: creditsSoon })), h('b', { text: l.mode === 'flight' ? l.from : '' }), h('span', { class: 'small', text: l.fromName })),
      h('span', { class: 'lh-path' }, h('i'), h('span', { class: 'lh-ic' }, icon(legIcon(l))), h('i')),
      h('span', { class: 'lh-end' }, h('span', { class: 'lh-art' }, b ? stopArt(b) : picture({ name: l.toName, kind: 'stop' }, { small: true, onPhoto: creditsSoon })), h('b', { text: l.mode === 'flight' ? l.to : '' }), h('span', { class: 'small', text: l.toName }))),
    h('div', { class: 'lh-text' },
      st.text ? h('span', { class: `pill ${st.tone}` }, st.tone === 'done' ? icon(Check) : null, st.text) : null,
      pageTitle(`${l.fromName} → ${l.toName}`), h('p', { class: 'meta', text: what }))),
  l.tight || l.clash ? tightNote(l) : null,
  l.access ? accessNote(l) : null,
  // No dates yet: a flight, ferry or train is searched for a day, so the leg says what opens the search
  ...(V.trip.undated ? [h('section', { class: 'block' },
    h('p', { class: 'meta', text: `${l.mode === 'flight' ? 'Flights' : 'Ferries, buses and trains'} are searched for a day. Add your dates when you know them, and this leg gets its search.` }),
    h('div', { class: 'acts' }, h('button', { onclick: () => openEdit(V.trip, detailsSaved) }, icon(CalendarPlus), 'Add dates')))]
    : l.mode === 'flight' ? [...flightBlock(l), overlandButton(l)] : [...transferBlock(l)]),
  l.overland || l.canFly ? h('div', { class: 'acts' }, h('button', { class: 'link', disabled: ui.busy, onclick: () => save('save_transport_options', { trip_id: V.trip.id, leg_key: l.key, overland: false }, `the traveller will fly ${l.fromName} → ${l.toName}.`) }, icon(Plane), 'Fly this one instead')) : null,
  creditsBox(`leg|${l.key}`)].filter(Boolean);
}
// A flight from or to a stop far from its airport, one no road reaches, or an island: the ride to the airport is part of the day.
// A tour planned at that stop on the same day is named, since both rarely fit.
const hours = (x) => { const hr = x.minutes ? x.minutes / 60 : (x.km || 60) / (x.by === 'train' ? 35 : 65); return hr < 1 ? 'about an hour' : `about ${Math.round(hr * 2) / 2} h`; };
const accessText = (x) => (x.by === 'ferry' ? `${x.place} is across the water from ${x.city} (${x.code}): ${x.side === 'from'
  ? `${farPort(x) ? 'the ferry and a ride' : 'the ferry'}, ${x.km} km, before the flight. Look up the first one of the day: an early flight can be out of reach.`
  : `${farPort(x) ? 'a ride and the ferry' : 'the ferry'}, ${x.km} km, after the flight. Look up the last one of the day: a late landing can miss it.`}`
  : x.side === 'from'
  ? `${x.place} has ${x.by === 'train' ? 'no road: the train to' : 'no airport of its own: the ride to'} ${x.city} (${x.code})${x.km ? `, ${x.km} km,` : ''} comes first, ${hours(x)}.`
  : `From ${x.city} (${x.code}) it is ${x.by === 'train' ? 'the train' : 'the road'} on to ${x.place}${x.km ? `, ${x.km} km` : ''}, ${hours(x)}.`);
function accessNote(l) {
  const from = l.access.find((x) => x.side === 'from');
  const clash = from ? (V.outings || []).filter((a) => a.place === from.place && a.date === l.date) : [];
  return h('div', { class: 'note warn access' },
    l.access.map(accessText).join(' '),
    clash.length ? ` ${listed(clash.map((a) => `${a.name}${a.time ? ` at ${a.time}` : ''}`))} ${clash.length === 1 ? 'is' : 'are'} planned in ${from.place} the same day: leave time for both, or take a later flight.` : '');
}
// The leg into the city the flight home leaves from is on the morning of that flight: offer to spend the last night
// there instead, one night fewer at the stop before
function tightNote(l) {
  const a = V.stops[l.after], b = V.stops[l.after + 1];
  const can = a && b && a.nights > 1;
  return h('div', { class: 'note warn tight' },
    l.clash ? `This ${legNoun(l)} arrives at ${l.clash.arrives}${l.clash.nextDay ? ' the next day' : ''}, and your flight home leaves ${l.toName} at ${l.clash.leaves} on ${day(l.date)}. ${l.clash.late ? 'You would miss it' : 'That leaves too little time to change'}: choose an earlier ride${can ? `, or spend the last night in ${b.place}` : ''}. ` : `This ${l.mode === 'flight' ? 'flight' : l.mode === 'train' ? 'train' : 'trip'} is on ${day(l.date)}, the day your flight home leaves from ${l.toName}${l.km ? `, about ${l.km} km away` : ''}. ${can ? `Spend the last night in ${b.place} so you aren't racing to the airport that morning.` : 'Leave early, or take a flight home that leaves later in the day.'} `,
    can ? h('button', { class: 'link', disabled: ui.busy, onclick: () => lastNightAt(a, b) }, `Move a night to ${b.place}`) : null);
}
function lastNightAt(a, b) {
  const stops = V.stops.map((x) => ({ place: x.place, nights: x.index === a.index ? x.nights - 1 : x.index === b.index ? x.nights + 1 : x.nights,
    ...(x.iata && /^[A-Z]{3}$/i.test(x.iata) ? { airport: x.iata } : {}), ...(x.lat != null && x.lon != null ? { lat: x.lat, lon: x.lon } : {}), ...(x.island ? { island: true } : {}) }));
  return save('update_trip', { trip_id: V.trip.id, stops }, `the traveller moved a night from ${a.place} to ${b.place}, so the last night is in ${b.place} where the flight home leaves.`);
}

const bookedButton = (l) => h('button', { 'aria-pressed': String(l.booked), disabled: ui.busy, onclick: () => setBooked(l, !l.booked) }, icon(Check), l.booked ? 'Booked' : 'Mark booked');
// A booked leg's confirmation number and what was paid, or the form to add them
const legBooking = (l) => (l.booked ? bookingInfo(`leg|${l.key}`, { ref: refOf(l.note), price: l.paid?.price ?? null, currency: l.paid?.currency || l.chosen?.currency || null },
  (d) => save('mark_leg', { trip_id: V.trip.id, leg_key: l.key, booked: true, ...(d.ref != null && { note: withRef(l.note, d.ref, 120) }), ...d.paid },
    `the traveller saved the booking details of ${l.fromName} → ${l.toName} on ${l.date}.`)) : null);


// A flight between two stops can be made overland instead: the leg becomes a train, bus, boat or drive to book. So can one
// from or to home on a trip they said they don't fly to, with no fare saved
const overlandButton = (l) => (l.kind === 'flight' || (l.canGround && ['car', 'train'].includes(V.trip.there) && !l.chosen && !l.booked) ? h('div', { class: 'acts' }, h('button', { class: 'link', disabled: ui.busy, onclick: () => save('save_transport_options', { trip_id: V.trip.id, leg_key: l.key, overland: true }, `the traveller would rather not fly ${l.fromName} → ${l.toName} and will go overland (train, bus, boat or drive) instead.`) }, icon(Route), 'Go overland instead')) : null);
function flightBlock(l) {
  if (l.chosen) {
    return [ticket(l.chosen, l),
      fareNote(l),
      noteRest(l.note) ? h('p', { class: 'meta', text: noteRest(l.note) }) : null,
      legBooking(l),
      h('div', { class: 'acts' },
        bookedButton(l),
        l.chosen.link ? h('button', { onclick: () => app.openLink({ kind: 'flight', url: l.chosen.link }) }, icon(ExternalLink), 'Booking page') : null,
        l.chosen.part === 'return' || l.chosen.own ? null : findButton(l, ''),
        h('button', { class: 'ghost', disabled: ui.busy, onclick: () => clearFlight(l) }, 'Remove')),
      ...results(l)].filter(Boolean);
  }
  return [
    narrow() && l.kind === 'out' && !V.cheaper ? cheaperBlock() : null,      // on a phone the list with it is another page
    l.stale ? h('div', { class: 'note warn' }, `A flight was chosen for ${day(l.stale.date)}, before the dates moved: ${l.stale.summary}${oldFare(l.stale)}. ${l.stale.booked ? 'It was marked booked, so change or cancel it with the airline. ' : ''}Choose one for ${day(l.date)}. `,
      h('button', { class: 'link', disabled: ui.busy, onclick: () => clearFlight(l) }, 'Remove it')) : null,
    h('div', { class: 'acts' }, findButton(l, fares[l.key]?.state === 'done' ? '' : 'primary')),
    h('p', { class: 'small own-line' }, 'Booked it already? ', ownLink(`leg|${l.key}`, 'I already have this flight')),
    ownPanel(`leg|${l.key}`, ownLeg(l)),
    ...results(l),
  ].filter(Boolean);
}

// One button finds flights on every site: Got a Plan's own search (Amadeus airline fares and a Trip.com search, the days
// around too) runs here, and Claude searches the leg with the traveller's flight-search connectors at the same time.
// With Got a Plan's search off on the server (flights.own), Claude's search is the only one and Trip.com is a tap away.
const findButton = (l, cls) => {
  const own = V.flights.own !== false, asking = !!waiting[`fly|${l.key}`], loading = fares[l.key]?.state === 'loading';
  return [h('button', { class: cls || null, disabled: asking || loading, onclick: () => findLeg(l) }, icon(Plane),
    loading ? 'Searching…' : asking && !own ? 'Your assistant is searching…' : 'Find flights'),
  own ? null : h('button', { class: 'ghost', onclick: () => openFlightLink({ from: l.from, to: l.to, depart: l.date, adults: V.trip.adults, ...kidsArgs(V.trip.children, V.trip.adults) }) }, icon(ExternalLink), 'Compare on Trip.com'),
  own && asking ? h('p', { class: 'meta busy leg-sites', text: `Your assistant is also searching ${inClaude() ? legSites('your flight sites') : 'for flights'} for this leg. Pick one in the chat and it is saved here.` }) : null];
};
function findLeg(l) {
  if (V.flights.own !== false) findFlights(l);
  askLegFlights(l);
}
// The connectors the traveller picked on the new-trip planner, else whichever of them they have in Claude
const legSites = (none = 'Kiwi.com, Expedia, eDreams or lastminute.com, whichever are connected') => {
  const names = (V.flights.sites || []).map((id) => siteById(id)?.name).filter(Boolean);
  return names.length ? names.join(', ') : none;
};
// The other airports they can leave from, for a search of the flights there and back: a fare found from one of them is
// saved as a return, and shows in the planner when it is cheaper (cheaperBlock)
const alsoFrom = (l) => (V.trip.alsoFrom?.length && (l.kind === 'out' || l.kind === 'home') && returnOpen(V.trip, V.legs)
  ? ` I can also leave from ${V.trip.alsoFrom.map((a) => `${a.city} (${a.code})`).join(' or ')}: look there too, for a return flight on my dates (landing ${longDay(V.trip.start)}, back ${longDay(V.trip.end)}), save the ones cheaper than from ${V.trip.home} with save_flight_deals and tell me in one line; if I take one, set_trip_fare puts the trip on it.` : '');
// Claude searches the flight-search sites the traveller has in Claude for this leg, and saves the one they pick
function askLegFlights(l, note = '') {
  const before = JSON.stringify(legByKey(l.key)?.chosen || null), own = V.flights.own !== false;
  return ask(`fly|${l.key}`,
    `${note}Find flights from ${l.fromName} (${l.from}) to ${l.toName} (${l.to}) on ${longDay(l.date)} for ${whoTravels()}, for my Got a Plan trip "${V.trip.name}". Search with ${searchWith(legSites())}${own ? '; Got a Plan\'s own airline search already runs in the planner, so don\'t run it again' : ', and Got a Plan\'s flight_link for a Trip.com search'}. Show me the three to five best, cheapest first, each with airline, times, changes, the price for everyone and its booking link${V.trip.children?.length ? ' (search with the children on each site)' : ''}. When I pick one, save it with choose_flight (trip_id "${V.trip.id}", leg_key "${l.key}", with its summary, price, currency, source and link).${alsoFrom(l)} ${inClaude() ? 'If I have none of these connectors' : 'If you have no flight search'}, say so${own ? '' : ' and give me the Trip.com link'}.`,
    { own: false, poll: refresh, done: () => JSON.stringify(legByKey(l.key)?.chosen || null) !== before, tries: 60 });
}
// A flight picked but not booked keeps the price of the day it was found. From the second day on its ticket says how
// old that price is, with one button that asks Claude to check it. Nothing is checked in the background. So does one found
// for another number of travellers than the trip has now.
const FARE_AGE_DAYS = 2;
const fareAge = (c) => { const t = Date.parse(c.found || c.at || ''); return Number.isFinite(t) ? Math.floor((Date.now() - t) / 864e5) : null; };
const partyNote = (x, booked, who) => { const text = headsNote(x, headsOf(V.trip), { booked, who }); return text ? h('p', { class: 'note warn party', text }) : null; };
function fareNote(l) {
  const c = l.chosen, n = fareAge(c), party = headsNote(c, headsOf(V.trip));
  if (l.booked || c.own) return partyNote(l.paid || c, l.booked, 'airline');
  if (c.part === 'return' || c.price == null || (!party && (n == null || n < FARE_AGE_DAYS))) return null;
  // A return fare is checked as a whole, on its own dates. Once the trip's dates left them, the flight home is in the
  // changes to sort, and a check on the old dates would only pull the trip back to them: no note
  const t = V.trip.ticket;
  if (c.part === 'out' && !(t && (t.arrive || t.depart) === V.trip.start && t.return === V.trip.end)) return partyNote(c, false);
  const asking = !!waiting[`fly|${l.key}`];
  return h('div', { class: 'note fare-age' },
    h('span', { text: party || `This price is from ${n} days ago${c.source ? `, on ${c.source}` : ''}. Fares change, so check it before you book.` }),
    h('button', { class: 'link', disabled: asking, onclick: () => checkFare(l, n) }, icon(RotateCcw), asking ? 'Your assistant is checking…' : 'Check the price again'));
}
function checkFare(l, n) {
  const c = l.chosen, t = V.trip.ticket, ago = n > 0 ? ` ${plural(n, 'day')} ago` : '';
  const who = otherHeads(c, headsOf(V.trip)) ? ` for ${plural(c.heads, 'traveller')}` : '';      // it was found for another number than travels now
  if (c.part !== 'out' || !t) return askLegFlights(l, `I saved this flight${ago}: ${c.summary}, ${money(c.price, c.currency)}${who}${c.source ? ` on ${c.source}` : ''}. ${who ? `Now we are ${whoTravels()}: tell me first what it costs today for everyone` : 'Check whether that price still holds, and tell me first what it costs today'}. `);
  const before = JSON.stringify(c);
  return ask(`fly|${l.key}`,
    `Check the price of the return flights of my Got a Plan trip "${V.trip.name}" (trip_id "${V.trip.id}") again: ${t.from} → ${t.to} on ${longDay(t.depart)}, home from ${t.back_from || t.to} on ${longDay(t.return)}, ${t.airline}, for ${whoTravels()}. I saved it${ago} at ${money(t.price, t.currency)}${who || ' for everyone'}${t.source ? ` on ${t.source}` : ''}. Search the same dates with ${searchWith(legSites())}${V.trip.children?.length ? ', with the children on each site' : ''}. Tell me first what the same flights cost today, then whether another flight on these dates is cheaper${V.trip.alsoFrom?.length ? `, also from ${V.trip.alsoFrom.map((a) => a.code).join(' or ')}, where I can leave from too` : ''}. Keep the trip's dates as they are. Save today's fare for the flights I keep or pick with save_flight_deals (${V.trip.country ? `country "${V.trip.country}", ` : ''}adults ${V.trip.adults}${V.trip.children?.length ? `, children ${V.trip.children.length}` : ''}), then set_trip_fare with its id, so the planner shows today's price. ${inClaude() ? 'If I have none of these connectors' : 'If you have no flight search'}, say so and give me Got a Plan's flight_link for a Trip.com search.`,
    { own: false, poll: refresh, done: () => JSON.stringify(legByKey(l.key)?.chosen || null) !== before, tries: 60 });
}
function results(l) {
  const st = fares[l.key] || {};
  return [
    st.state === 'loading' ? searching(l.from, l.to, l.date) : null,
    st.state === 'error' ? h('p', { class: 'note warn', text: st.error }) : null,
    st.state === 'done' ? faresBlock(l, st) : null,
    st.state === 'done' && V.flights.partnerLinks ? commissionNote() : null,
  ];
}

// A chosen flight as a stub: codes and times when the summary carries them ("11:40 KBV → 12:55 DMK"), "+1" when it lands the
// next day ("21:10 FRA → 13:40 SGN (+1)"), and how often it changes when the summary goes flight by flight
function ticket(c, l) {
  const t = flightTimes(c.summary, l), m = t?.arr != null ? t : null, changes = m ? m.hops.length - 1 : 0;
  const plus = m ? Math.max(0, ...m.hops.map((x) => x.plus || 0)) : 0;
  const later = laterDay(plus, 'Lands');
  const airline = (c.summary || '').split(',')[0].trim().replace(/\b([A-Z0-9]{2}) (\d)/g, '$1\u00a0$2');   // "Thai AirAsia FD 3104": the flight number never breaks
  return h('div', { class: `ticket${c.own ? ' own-ticket' : ''}` },
    h('div', { class: 'tmain' },
      m ? h('div', { class: 'troute' },
        h('span', { class: 'code' }, h('b', { text: m.from || l.from }), h('span', { class: 'time', text: hhmmOf(m.dep) })),
        h('span', { class: 'line' }, icon(Plane)),
        h('span', { class: 'code' }, h('b', { text: m.to || l.to }), h('span', { class: 'time' }, hhmmOf(m.arr), later))) : h('p', { class: 'tsum', text: c.summary }),
      h('p', { class: 'small', text: [m ? airline : null, changes ? plural(changes, 'change') : null, c.source && !c.own ? `via ${c.source}` : null].filter(Boolean).join(' · ') || ' ' })),
    c.own
      ? h('div', { class: 'tside' }, h('span', { class: 'small', text: 'Your booking' }), c.price ? h('span', { class: 'price', text: money(c.price, c.currency) }) : null)
      : c.part === 'return'
      ? h('div', { class: 'tside' }, h('span', { class: 'small', text: 'In the return fare' }))
      : h('div', { class: 'tside' }, h('span', { class: 'price', text: money(c.price, c.currency) }), h('span', { class: 'small', text: `${forHeads(c)}${c.part === 'out' ? ', return' : ''}` })));
}

// ---- ferries, buses and trains: where to book the leg (12Go, Omio, Rome2Rio), the ways Claude worked out, the one picked
// Driving from a leg: the whole trip by car, or only its part of the trip (the way there and back, or getting around) when
// the traveller said the other part goes another way
const partOnly = (l) => (l.way === 'there' ? V.trip.around === 'public' : V.trip.there === 'train');
// A train or bus picked for another leg stays picked, and the assistant hears it
const stillRides = (l) => { const kept = V.legs.filter((x) => x.key !== l.key && x.mode !== 'flight' && ((x.chosen && !noBooking(x)) || (x.stale?.ride && !['drive', 'walk'].includes(x.stale.ride)))); return kept.length ? ` Not ${listed(kept.map((x) => `${x.fromName} to ${x.toName}`))}: the ride picked there stays until it is removed.` : ''; };
const driveMyself = (l) => (partOnly(l)
  ? save('update_trip', { trip_id: V.trip.id, ...(l.way === 'there' ? { getting_there: 'car' } : { getting_around: 'car' }) }, l.way === 'there' ? `the traveller drives there and back themselves: those legs are now drives, with nothing to book.${stillRides(l)}` : `the traveller gets around by car (own or rental) once there: every leg between the places they stay that a car can make is now a drive, with nothing to book.${stillRides(l)}`)
  : save('update_trip', { trip_id: V.trip.id, self_drive: true }, `the traveller drives themselves on this trip (own or rental car): every leg a car can make is now a drive, with nothing to book.${stillRides(l)}`));
const notDriving = (l) => (l.way === 'there' && V.trip.around !== 'car'
  ? save('update_trip', { trip_id: V.trip.id, getting_there: 'none' }, 'the traveller is not driving there and back after all, so those legs are trains, buses or flights to book again.')
  : save('update_trip', { trip_id: V.trip.id, self_drive: false }, 'the traveller is not driving themselves on this trip after all, so its legs are trains, buses or flights to book again.'));
// Driving yourself (own or rental car): the drive and its time, nothing to book
function selfDriveBlock(l) {
  // The kilometres known are in a straight line, so the time is what is said
  // Giving up the car is about the whole trip, or the way there and back, and the button says so; one stretch can go by train or
  // bus while the car stays (a way picked for it takes the drive's place, legs in trips.mjs)
  const drives = V.legs.filter((x) => x.selfDrive && !x.chosen).length, key = `route|${l.key}`, list = l.rides || [];
  return [h('div', { class: 'note drive-self' }, `You drive this one${l.minutes ? `: ${driveTime(l.minutes)} on the road, more with stops` : ''}. Nothing to book.`),
    list.length ? waysBlock(l, list) : null,
    waiting[key] ? skeleton(`Your assistant is looking for trains and buses from ${l.fromName} to ${l.toName}`, 2) : null,
    answerBlock(key, { poll: refresh }),
    h('div', { class: 'acts' },
      drives > 1 && !waiting[key] && !list.length ? h('button', { class: 'ghost', onclick: () => askRides(l) }, icon(Sparkles), 'Train or bus for this one') : null,
      h('button', { class: 'ghost', disabled: ui.busy, onclick: () => notDriving(l) }, drives > 1 ? (l.way === 'there' && V.trip.around !== 'car' ? 'Not driving there and back' : 'Not driving on this trip') : 'Not driving myself'))].filter(Boolean);
}
// The ways the assistant found for a leg, to pick from
const waysBlock = (l, list) => h('section', { class: 'block rides' },
  h('div', { class: 'block-head' }, h('h3', { text: `Ways to get there (${list.length})` }), h('span', { class: 'small', text: `Usual times and prices; ${list.some((o) => o.book) ? `check them on ${list.find((o) => o.book).book.site} for ${day(l.date)}` : 'nothing to book'}` })),
  h('ul', { class: 'picks' }, list.map((o, i) => rideCard(l, o, i))));
// A site's button promises what its link does: the search on that day, the route, or only the site itself
const siteLabel = (x, l) => (!x.sells ? `Routes on ${x.site}` : x.opens === 'day' ? `Search ${x.site} for ${day(l.date)}` : x.opens === 'route' ? `This route on ${x.site}` : `Open ${x.site}`);
function transferBlock(l) {
  if (l.selfDrive && !l.chosen) return selfDriveBlock(l);
  const r = rides[l.key]?.who === headsOf(V.trip) ? rides[l.key] : null;   // found for as many as travel now: the search is opened for them
  if (!r && V.transport) findRides(l);
  const c = l.chosen, list = l.rides || [], key = `route|${l.key}`;
  const shop = r?.sites?.find((x) => x.sells) || null;
  return [
    !c && l.stale ? staleRide(l) : null,
    c ? rideTicket(l, c) : null,
    c && noBooking(l) ? h('div', { class: 'acts' }, h('button', { class: 'ghost', disabled: ui.busy, onclick: () => clearFlight(l, 'ride') }, 'Remove')) : null,
    l.booked && noteRest(l.note) ? h('p', { class: 'meta', text: noteRest(l.note) }) : null,
    noBooking(l) ? null : partyNote(l.booked && l.paid ? l.paid : c, l.booked, 'company'),
    noBooking(l) ? null : legBooking(l),
    c && !noBooking(l) ? h('div', { class: 'acts' },
      c.link ? h('button', { class: l.booked ? '' : 'primary', onclick: () => app.openLink({ kind: 'ground', url: c.link }) }, icon(ExternalLink), `Book on ${c.source || 'the booking site'}`) : null,
      bookedButton(l),
      h('button', { class: 'ghost', disabled: ui.busy, onclick: () => clearFlight(l, 'ride') }, 'Remove')) : null,
    list.length ? waysBlock(l, list) : null,
    waiting[key] ? skeleton(`Your assistant is working out the ferries, buses and trains from ${l.fromName} to ${l.toName}`, 2) : null,
    answerBlock(key, { poll: refresh }),
    r?.state === 'error' ? h('p', { class: 'note warn', text: r.error }) : null,
    r?.sites?.length ? h('div', { class: 'acts sites' },
      r.sites.map((x, i) => h('button', { class: i || c || list.length ? 'ghost' : '', title: x.what, onclick: () => app.openLink({ kind: 'ground', url: x.url }) }, icon(x.sells ? Ticket : Route), siteLabel(x, l)))) : null,
    // Any leg a car can make, a train leg too: the server marks it drivable
    c || waiting[key] || !l.drivable ? null : h('div', { class: 'acts' },
      h('button', { class: 'ghost', disabled: ui.busy, onclick: () => driveMyself(l) }, icon(Car), 'I\'ll drive myself')),
    // Mark booked stays while the assistant looks: a traveller who has already booked this leg can say so at any time
    c ? null : h('div', { class: 'acts' },
      waiting[key] ? null : h('button', { class: list.length ? 'ghost' : 'primary', onclick: () => askRides(l) }, icon(Sparkles), list.length ? 'Ask your assistant again' : l.mode === 'ferry' ? 'Find ferries and buses' : l.mode === 'train' ? 'Find trains' : 'Find buses, trains and transfers'),
      bookedButton(l)),
    shop?.partner ? adNote(shop.site) : null,
  ].filter(Boolean);
}

// A ride chosen for this hop before the trip's dates moved: keep it on the new day in one tap, or choose another
const staleNoun = (l) => (l.stale?.ride ? chosenWord(l, l.stale).toLowerCase() : legNoun(l));
const sentence = (s) => s[0].toUpperCase() + s.slice(1);
function staleRide(l) {
  const o = l.stale;
  // Booked with no ride chosen: its note says what it is, and only the company can put it on another day
  if (o.alone) return h('div', { class: 'note warn stale-ride' },
    h('span', { text: `${sentence(staleNoun(l))} booked for ${day(o.date)}, before the dates moved${[o.note, o.price != null && money(o.price, o.currency)].filter(Boolean).map((x, i) => `${i ? ', ' : ': '}${x}`).join('')}. This leg is now on ${day(l.date)}, so change the day with the company, then mark it booked again.` }),
    h('div', { class: 'acts' },
      h('button', { class: 'primary', disabled: ui.busy, onclick: () => rebook(l, true) }, icon(Check), `Mark booked for ${day(l.date)}`),
      h('button', { class: 'link', disabled: ui.busy, onclick: () => rebook(l, false) }, 'Not booked any more')));
  return h('div', { class: 'note warn stale-ride' },
    h('span', { text: `${sentence(staleNoun(l))} chosen for ${day(o.date)}, before the dates moved: ${o.summary}. ${o.booked ? 'It was marked booked, so change the day with the company too. ' : ''}This leg is now on ${day(l.date)}.` }),
    h('div', { class: 'acts' },
      h('button', { class: 'primary', disabled: ui.busy, onclick: () => keepRide(l) }, icon(Check), `Keep it on ${day(l.date)}`),
      h('button', { class: 'link', disabled: ui.busy, onclick: () => clearFlight(l, 'ride') }, 'Remove it')));
}
const rebook = (l, booked) => save('mark_leg', { trip_id: V.trip.id, leg_key: l.key, booked },
  `the traveller says the ${staleNoun(l)} ${l.fromName} → ${l.toName}, booked for ${l.stale.date} before the dates moved, is ${booked ? `booked for ${l.date} now` : 'not booked any more'}.`);
const keepRide = (l) => save('choose_transport', { trip_id: V.trip.id, leg_key: l.key, same_ride: true },
  `the traveller kept the ${staleNoun(l)} ${l.fromName} → ${l.toName} (${l.stale.summary}) on its new day, ${l.date}; it was chosen for ${l.stale.date} before the dates moved.`);

const mins = (m) => (m == null ? null : m < 60 ? `${m} min` : `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ''}`);
function rideCard(l, o, i) {
  const price = o.price != null ? (o.mode === 'drive' ? `about ${money(o.price, o.currency)} fuel and tolls` : `${money(o.price, o.currency)}${o.per_person === false ? '' : ' each'}`) : null;
  const facts = [mins(o.minutes), price].filter(Boolean).join(' · ');
  const picked = l.chosen && l.chosen.summary && o.operator && l.chosen.summary.includes(o.operator) && (!o.depart || l.chosen.summary.includes(o.depart));
  return h('li', { class: `pick ride${picked ? ' on' : ''}`, style: `animation-delay:${i * 50}ms` },
    h('div', { class: 'pick-head' }, h('span', { class: 'kind-ic' }, icon(RIDE[o.mode] || Car)),
      h('span', { class: 'pick-t' }, h('span', { class: 'pname', text: [wayWord(o, l), o.operator].filter(Boolean).join(' · ') }),
        h('span', { class: 'kind' }, ...(o.depart ? [`${o.depart}${o.arrive ? ` → ${o.arrive}` : ''}`, laterDay(o.arrive ? daysOnWay(clockMin(o.depart), clockMin(o.arrive), o.minutes) : 0), facts && ' · '] : []), facts || (o.depart ? null : ' ')))),
    o.from_point || o.to_point || o.note ? h('p', { class: 'why', text: [o.from_point || o.to_point ? `${o.from_point || l.fromName} → ${o.to_point || l.toName}` : null, o.note].filter(Boolean).join(' · ') }) : null,
    h('div', { class: 'acts tour-acts' },
      picked ? h('span', { class: 'small kept' }, icon(Check), ' Chosen') : h('button', { disabled: ui.busy, onclick: () => chooseRide(l, o, i) }, 'Choose'),
      o.book?.url ? h('button', { class: 'ghost', onclick: () => app.openLink({ kind: 'ground', url: o.book.url }) }, icon(ExternalLink), `Check on ${o.book.site}`) : null));
}

// "+1" beside the time a flight or ride gets there, when that is the next day
const laterDay = (n, gets = 'Arrives') => (n > 0 ? h('sup', { class: 'plus', title: n === 1 ? `${gets} the next day` : `${gets} ${n} days later`, 'aria-label': n === 1 ? ', the next day' : `, ${n} days later`, text: `+${n}` }) : null);
const clockMin = (t) => { const [a, b] = String(t || '').split(':').map(Number); return Number.isFinite(a + b) ? a * 60 + b : null; };
// The chosen ride as a stub: its times when the summary has them ("Ferry, Opal Marine, 08:00–10:30, A → B"), what and where
function rideTicket(l, c) {
  const m = /(\d{1,2}:\d{2})\s*[–-]\s*(\d{1,2}:\d{2})/.exec(clock24(c.summary));
  const parts = String(c.summary || '').split(', ').filter((p) => !/\d{1,2}:\d{2}/.test(p));
  return h('div', { class: 'ticket ride-ticket' },
    h('div', { class: 'tmain' },
      h('p', { class: 'tsum' }, h('span', { class: 'kind-ic' }, icon(legIcon(l))), ...(m ? [`${m[1]} → ${m[2]}`, laterDay(l.lands ? days(l.date, l.lands) : 0)] : [parts[0] || c.summary])),
      h('p', { class: 'small', text: [...(m ? parts : parts.slice(1)), c.source && !noBooking(l) ? `book on ${c.source}` : null].filter(Boolean).join(' · ') || ' ' })),
    c.price != null ? h('div', { class: 'tside' }, h('span', { class: 'price', text: money(c.price, c.currency) }), h('span', { class: 'small', text: c.ride === 'drive' ? 'about, fuel and tolls' : noBooking(l) ? 'about' : `usual, ${forHeads(c)}` })) : null);
}

// Where to book, from Got a Plan's own search: straight away, without Claude
async function findRides(l) {
  const who = headsOf(V.trip);
  rides[l.key] = { state: 'loading', who };
  try {
    const r = await app.callServerTool({ name: 'find_transport', arguments: { trip_id: V.trip.id, leg_key: l.key } });
    if (r.isError) throw new Error(textOf(r) || 'The search failed.');
    rides[l.key] = { state: 'done', who, sites: r.structuredContent?.sites || [] };
  } catch (e) {
    rides[l.key] = { state: 'error', who, error: e.message || String(e) };
  }
  render();
}

// The ways to make the leg: Claude works them out and saves them with Got a Plan, and the planner shows them as they land
function askRides(l) {
  const saved = (x) => JSON.stringify(x?.rides?.map(({ book, ...o }) => o) || null), before = saved(l);   // their links change with the travellers, too
  return ask(`route|${l.key}`,
    `Find the ferries, buses, minivans or trains from ${l.fromName} to ${l.toName} on ${longDay(l.date)} for ${whoTravels()}.${l.withCar ? ' We travel by car, so look for ferries that take it, with the price including the car, and say how long the drives to and from the ports are.' : ''} Got a Plan's find_transport (trip_id "${V.trip.id}", leg_key "${l.key}") gives the booking searches for that day. From what you know, save the realistic ways to make this trip with save_transport_options (trip_id "${V.trip.id}", leg_key "${l.key}"): each with its mode (ferry, bus, train and so on), operator, usual departure and arrival times, journey length, usual price with currency and whether it is per person, where it leaves from and arrives, and a short note such as hotel pick-up or season. In the chat, one short line is enough; the planner I'm looking at shows them.`,
    { answer: false, poll: refresh, done: () => saved(legByKey(l.key)) !== before });
}

function faresBlock(l, st) {
  const open = (url) => app.openLink({ kind: 'flight', url });
  const top = [quotes(st, open, open), dateStrip(st, l.date, (to) => nightMove(l, to), canMoveFirst(l) ? { go: (to, saves, cur) => firstMove(l, to, saves, cur) } : null)].filter(Boolean);
  if (!st.fares.length) {
    return h('div', { class: 'block fresults' }, ...top,
      h('p', { class: 'note', text: `No offers from ${st.live ? 'the airlines Amadeus covers' : 'this source'} on this day. Check the days around it above, or Trip.com.` }));
  }
  const list = filtered(st), tags = standouts(st.fares);
  const line = (f) => {
    const b = f.bounds[0], nos = b.flights.map((x) => x.number).filter((n) => !/^XX/.test(n)).join(', ');
    // "(+1)" when it lands the next day, as on a flight the traveller adds: the ticket and the calendar read it
    const plus = days(String(b.departs).slice(0, 10), String(b.arrives).slice(0, 10));
    return `${f.airline}${nos ? ` ${nos}` : ''}, ${clock(b.departs)} ${b.from} → ${clock(b.arrives)} ${b.to}${plus > 0 ? ` (+${plus})` : ''}`;
  };
  return h('div', { class: 'block fresults' },
    ...top,
    filterBar(st, render, V.flights.provider),
    st.note ? h('p', { class: 'small', text: st.note }) : null,
    h('div', { class: 'fares' }, list.slice(0, 8).map((f, i) => fareCard(f, { adults: V.trip.adults, tags: tags.get(f) || [], i, busy: ui.busy, onChoose: () => choose(l, f, line(f)), onLink: open }))),
    !list.length ? h('div', { class: 'empty' }, h('p', { text: 'No flights match these filters.' }), clearFilters(st, render)) : null);
}

// ---------------------------------------------------------------- actions
// A look-up that failed (the tour sites of a stop, the booking sites of a ride) is made again when the traveller opens the
// stop or leg again. Not at every redraw: that would ask a server that is down over and over.
function lookAgain(at) {
  const tour = at?.kind === 'stop' && V.stops[at.index] && tours[tourKey(V.stops[at.index])];
  if (tour?.state === 'none') tour.state = '';
  if (at?.kind === 'leg' && rides[at.key]?.state === 'error') delete rides[at.key];
}
function pick(next) {
  lookAgain(next);
  stopPlay();
  showError('');                      // what did not work was about the screen before
  if (lay.map === 'large' && !narrow()) lay.map = 'normal';       // a larger map hides the plan: picking something brings it back
  if (onTrip()) dayOn = null;                                    // a stop opens on all of its city
  sel = next;
  pane = 'detail';
  render();
}

// From the card: open full screen at what was tapped. Hosts without full screen show the planner in place.
// On a phone, Open planner starts on the route; a tap on a stop, a leg or the next step opens that. part: the section of
// a stop the step is about ('see' or 'stay'), which is then on screen and has the focus.
let aim = null;                          // the section just opened: held in place while the rest of the stop is still coming in
async function openAt(next, part = null) {
  showError('');
  if (next) sel = next;
  lookAgain(sel);
  pane = next ? 'detail' : 'list';
  aim = null;
  if (canFull() && !isFull()) await setMode('fullscreen');
  else render();
  aim = part && { part, until: Date.now() + 3000 };
  if (part) requestAnimationFrame(() => holdPart(true));
}
// The host gives the planner its new width a moment later, and what loads above the section (tour links) pushes it down:
// it stays at the top until then, or until the traveller moves the page themselves
function holdPart(first = false) {
  const el = aim && Date.now() < aim.until ? document.querySelector(`#detail [data-part="${aim.part}"]`) : null;
  if (!el) return;
  if (first) { const { top } = el.getBoundingClientRect(); aim.move = top < 0 || top > window.innerHeight * 0.4; el.querySelector('h3')?.focus({ preventScroll: true }); }
  if (aim.move) el.scrollIntoView({ block: 'start' });
}
for (const type of ['pointerdown', 'wheel', 'touchmove', 'keydown']) window.addEventListener(type, () => { aim = null; }, { passive: true, capture: true });

const ROUTE_CALLS = new Set(['update_trip', 'choose_route', 'set_nights', 'set_trip_fare']);   // what can take a stop, and with it a booking, off the route
// other(reason): another way to the same thing when the change is refused, as { label, run }
async function save(name, args, told, other = null) {
  ui.busy = true; render();
  try {
    const was = V.trip.bookings, r = await call(name, args);
    // New with these dates, in the server's words (seasonNote): a busy holiday the trip now runs into, or a season asked
    // for that it misses. Kept out of the trip view; it goes to the assistant with what the traveller did. Like every
    // tell() it is the planner's latest word only: another tap before the traveller writes replaces it, and the server
    // says it once, so a tap after the one that reached the holiday goes out without it. Kept so rather than carried
    // along, since a line carried past a tap that moved the trip out again would no longer be true.
    const season = r?.structuredContent?.season;
    if (season) delete r.structuredContent.season;
    take(r);
    showError('');
    if (told) { const line = `${told}${season ? ` ${season}` : ''}${ROUTE_CALLS.has(name) ? offLine(offList(was, r.structuredContent?.trip?.bookings || was)) : ''}`; if (batch) batch.push(line); else tell(line); }      // not waited for: a host slow to take it would keep every button off
    return r;
  } catch (e) { const why = e.message || String(e); showError(why, other?.(why)); return null; }
  finally { ui.busy = false; render(); }
}

// The last night out of a stop takes its hotel off the route: asked first when that is booked
function setNights(x, n) {
  const c = n === 0 ? stayOf(x)?.chosen : null, { id } = V.trip, was = V.stops, gone = bookedAt(V.trip.bookings, was, x.index).filter((b) => b.until);
  const go = async () => {
    const at = V.trip.id === id ? stopNow(was, x.index, V.stops) : -1;      // the assistant can change the route while the question stands
    if (at < 0) { showError(`The route has changed since, so ${x.place} was left as it is.`); return null; }
    const r = await save('set_nights', { trip_id: id, stop: at, nights: n }, `the traveller changed ${x.place} to ${nightsTxt(n)}; the later dates moved with it.`, (why) => (V.trip.id === id && V.stops[at] ? swapNight(V.stops[at], n, why) : null));
    const y = r && V.trip.id === id ? V.stops[at] : null;
    if (y?.place === x.place) say(`${y.place}: ${nightsTxt(y.nights)}${y.nights ? `, ${span(y.arrive, y.depart)}` : ''}. The trip ends ${day(V.trip.end)}.`);
    return r;
  };
  if (!c?.booked || ownStay(c)) return go();
  openConfirm({ title: `No night in ${x.place}?`, text: `${c.name} leaves your route with the last night. Add the night again and it is back.`,
    more: () => bookedRows(gone, 'This does not cancel it. If you are not going, cancel it where you booked.'), action: 'Take the night out', run: go });
}
// A night more or fewer that would move a booked flight can be swapped with the stop next to it: the days after stay. Not
// with one whose hotel is booked, nor across a booked flight between the two.
function swapNight(x, n, why) {
  if (!/^This would move your booked flight/.test(why)) return null;
  const more = n - x.nights, next = V.stops[x.index + 1], before = V.stops[x.index - 1];
  const can = (y, first) => y?.nights > 0 && y.nights - more >= 1 && n >= 1 && !stayOf(y)?.chosen?.booked && !V.legs.some((l) => l.after === first.index && l.mode === 'flight' && l.booked);
  const y = can(next, x) ? next : can(before, before) ? before : null;
  if (!y) return null;
  const args = y === next ? { stop: x.index, nights: n } : { stop: y.index, nights: y.nights - more }, k = nightsTxt(Math.abs(more));
  const { id } = V.trip, was = JSON.stringify(V.stops.map((s) => [s.place, s.nights]));
  return { holds: () => V.trip.id === id && JSON.stringify(V.stops.map((s) => [s.place, s.nights])) === was,
    label: more > 0 ? `Take ${k} from ${y.place} instead` : `Give ${k} to ${y.place} instead`,
    run: () => save('set_nights', { trip_id: V.trip.id, ...args, swap_with_next: true }, `the traveller moved ${k} from ${more > 0 ? y.place : x.place} to ${more > 0 ? x.place : y.place}; every later date stayed.`) };
}
// A flight between two stops that is cheaper a day or two away: one tap moves the nights between its two stops, so the
// flight falls on that day and every later date stays. Not offered when a stop would be left without a night, for the
// flights out and home (their day is the trip's), while the leg is booked (the server refuses that too), or while a
// hotel at either stop is marked booked.
function nightMove(l, to) {
  if (l.kind === 'home') return lastNight(l, to);
  const a = l.after >= 0 ? V.stops[l.after] : null, b = a ? V.stops[l.after + 1] : null, shift = days(l.date, to);
  if (!a || !b || !shift || l.booked || a.nights + shift < 1 || b.nights - shift < 1) return null;
  if (stayOf(a)?.chosen?.booked || stayOf(b)?.chosen?.booked) return null;      // a booked hotel at either stop would be left on the old dates
  const [from, into] = shift < 0 ? [a, b] : [b, a], n = Math.abs(shift);
  return { nights: n, from: from.place, to: into.place, busy: ui.busy, go: async () => {
    const r = await save('set_nights', { trip_id: V.trip.id, stop: a.index, nights: a.nights + shift, swap_with_next: true },
      `the traveller moved ${nightsTxt(n)} from ${from.place} to ${into.place}, so ${l.fromName} → ${l.toName} is on ${longDay(to)}, where the flight was cheaper; every later date stayed.`);
    const now = r && V.legs.find((x) => x.after === l.after && x.mode === 'flight' && x.date === to);
    if (now && V.flights.own !== false) findFlights(now);      // the fares for the new day, so one can be chosen
  } };
}
// The flight out is cheaper on another day: the trip's details open with the first night moved by as many days, for the
// traveller to check and save; once saved, the fares for the new day are looked up, so one can be chosen
// Not offered when anything booked would be left on the old dates (a flight or a hotel), on a ticket or undated trip, or
// while an overnight flight out is chosen: a move of one day would read to the server as the first day moving to where it lands
function canMoveFirst(l) {
  if (l.kind !== 'out' || V.trip.ticket || V.trip.undated) return false;
  if (V.legs.some((x) => x.booked) || V.stops.some((x) => stayOf(x)?.chosen?.booked)) return false;
  return !/\(\+\d\)/.test(l.chosen?.summary || '');
}
function firstMove(l, to, saves, cur) {
  const shift = days(l.date, to), n = Math.abs(shift);
  const note = `Flying ${day(to)} costs ${money(saves, cur)} less. Saving moves the whole trip ${plural(n, 'day')} ${shift < 0 ? 'earlier' : 'later'}: every stop and the flight home. Hotels and flights you already chose keep their old dates until you choose them again.`;
  openEdit(V.trip, (r) => {
    showResult(r);
    const now = V.legs.find((x) => x.kind === 'out' && x.date === to);
    if (now && V.flights.own !== false) findFlights(now);
  }, { start: plusDays(V.trip.start, shift), note });
}
// The flight home a day or two away: the last stop with nights stays that much longer or shorter, and nothing earlier moves.
// Not when a leg from that stop on (the flight home included) or that stop's hotel is booked, or on a ticket or undated trip.
function lastNight(l, to) {
  const shift = days(l.date, to), x = V.stops.slice(0, l.after + 1).findLast((y) => y.nights > 0);
  if (!x || !shift || V.legs.some((y) => y.after >= x.index && y.booked) || V.trip.ticket || V.trip.undated || x.nights + shift < 1 || stayOf(x)?.chosen?.booked) return null;
  const n = Math.abs(shift);
  return { busy: ui.busy, label: shift > 0 ? `Stay ${nightsTxt(n)} longer in ${x.place}` : `Leave ${x.place} ${n === 1 ? 'a day' : `${n} days`} earlier`, go: async () => {
    const r = await save('set_nights', { trip_id: V.trip.id, stop: x.index, nights: x.nights + shift },
      `the traveller ${shift > 0 ? 'added' : 'took away'} ${nightsTxt(n)} at ${x.place}, so the flight home ${l.fromName} → ${l.toName} is on ${longDay(to)}, where it was cheaper; every earlier date stayed.`);
    const now = r && V.legs.find((y) => y.kind === 'home' && y.date === to);
    if (now && V.flights.own !== false) findFlights(now);      // the fares for the new day, so one can be chosen
  } };
}
const setBooked = async (l, booked) => {
  const r = await save('mark_leg', { trip_id: V.trip.id, leg_key: l.key, booked }, `the traveller marked ${l.fromName} → ${l.toName} on ${l.date} as ${booked ? 'booked' : 'not booked yet'}.`);
  if (r && booked && !refOf(l.note)) { openForm(`leg|${l.key}`, { price: '', currency: l.chosen?.currency || V.budget.currency }); render(); }
  if (r && booked) celebrate(`${l.mode === 'flight' ? 'Flight' : sentence(legNoun(l))} booked: ${l.fromName} → ${l.toName}`);
  return r;
};
// The server removes the flight saved for this hop whatever its date, so a choice left on an old date goes too
// One that is booked is asked about first: its confirmation number goes too
// What a flight chosen for the old dates cost, after its times: the flight home of a return fare has no price of its own
// (the fare is on the flight out), and nothing is said when no price is known
function oldFare(o) {
  if (o.part !== 'return') return o.price > 0 ? `, ${money(o.price, o.currency)}` : '';
  const out = V.legs.find((x) => x.kind === 'out'), fare = [out?.chosen, out?.stale].find((c) => c?.part === 'out' && c.price > 0);
  return `, in the return fare${fare ? ` (${money(fare.price, fare.currency)} for both ways)` : ''}`;
}
const clearFlight = (l, what = 'flight') => (l.booked || l.stale?.booked ? openConfirm({ title: `Remove this ${what}?`, text: `It is marked booked. Its confirmation number and the price you paid go too. This does not cancel the booking itself.`, action: 'Remove', run: () => dropFlight(l, what) }) : dropFlight(l, what));
const dropFlight = (l, what) => save('clear_flight', { trip_id: V.trip.id, leg_key: l.key }, `the traveller removed the ${what} saved for ${l.fromName} → ${l.toName}.`);
// Another ride on a booked leg is asked about first: the booking belongs to the one it replaces
const chooseRide = (l, o, i) => (l.booked && l.chosen && !noBooking(l) ? openConfirm({ title: `Change your booked ${legNoun(l)}?`, text: 'It is marked booked. With another ride, the booked mark, the confirmation number and the price you paid go. This does not cancel the booking itself.', action: 'Change it', run: () => takeRide(l, o, i) }) : takeRide(l, o, i));
const takeRide = (l, o, i) => save('choose_transport', { trip_id: V.trip.id, leg_key: l.key, option: i },
  `the traveller chose the ${wayWord(o, l).toLowerCase()}${o.operator ? ` with ${o.operator}` : ''}${o.depart ? ` at ${o.depart}` : ''} for ${l.fromName} → ${l.toName} on ${l.date}.`)
  .then((r) => { if (r) celebrate(`${wayWord(o, l)} chosen: ${l.fromName} → ${l.toName}`); return r; });
const choose = (l, f, line) => save('choose_flight', { trip_id: V.trip.id, leg_key: l.key, summary: line, price: f.total, currency: f.currency, source: f.demo ? 'Demo data' : V.flights.provider, ...(f.link ? { link: f.link } : {}) },
  `the traveller chose ${line} for ${l.fromName} → ${l.toName} on ${l.date}, ${money(f.total, f.currency)} for ${headsOf(V.trip)}.`)
  .then((r) => { if (r) celebrate(`Flight chosen: ${l.from} → ${l.to}, ${money(f.total, f.currency)}`); return r; });

// A flight the traveller booked themselves, for one leg: read from a pasted booking by Claude, or filled in
function ownLeg(l) {
  const ends = l.kind === 'out' || l.kind === 'home';
  const mine = () => V.legs.find((x) => x.kind === l.kind && (ends || x.key === l.key))?.chosen?.own;
  return {
    mode: 'leg', leg: l,
    intro: `Paste your booking confirmation, or just the flight number and times. Got a Plan skips the search, marks it booked and puts it in your calendar at its times.${ends ? ' A flight on another day moves the trip to it.' : ''}`,
    save: (args) => save('add_booked_flight', { trip_id: V.trip.id, leg_key: l.key, replace: true, ...args },
      `the traveller added the flight they booked themselves for ${l.from} → ${l.to}: ${args.out.number || ''} ${args.out.date}${args.out.departs ? ` ${args.out.departs}` : ''}, marked booked.`)
      .then((r) => { if (r) celebrate(`Flight booked: ${l.from} → ${l.to}`); return r; }),
    ask: (words, key) => ask(key, `I already booked the flight ${l.fromName} (${l.from}) → ${l.toName} (${l.to}) for my Got a Plan trip "${V.trip.name}" (trip_id "${V.trip.id}"), the leg on ${longDay(l.date)} (leg_key "${l.key}"). Here is my booking, or what I know of it: """${words}""". Read the flight from it: airports as IATA codes, the day it leaves, departure and arrival times as local times on the ticket, the day it lands when that is later, the flight number, the airline, the booking reference and what I paid if it says. Save it with add_booked_flight (trip_id "${V.trip.id}", leg_key "${l.key}", the flight as out${ends ? '; a flight on another day moves the trip to it' : `; it has to leave on ${l.date}, so if it leaves on another day, tell me rather than save it`}). If something can't be read, ask me rather than guess. Don't search for flights. If it changes a flight already booked on this trip, pass replace true. In the chat, one line is enough; the planner I'm looking at shows it.`,
      { poll: refresh, done: () => !!mine(), answer: false, tries: 45 }),
  };
}

async function findFlights(l) {
  fares[l.key] = { ...(fares[l.key] || {}), state: 'loading' };
  render();
  try {
    // Two days either side too, so the strip can show when a nearby day is cheaper; only the leg's own day can be chosen
    const r = await app.callServerTool({ name: 'search_flights', arguments: { origin: l.from, destination: l.to, date: l.date, adults: V.trip.adults, ...kidsArgs(V.trip.children, V.trip.adults), flex_days: 2 } });
    if (r.isError) throw new Error(textOf(r) || 'The search failed.');
    const sc = r.structuredContent || {};
    fares[l.key] = { ...fares[l.key], state: 'done', fares: (sc.fares || []).filter((f) => !f.date || f.date === l.date), note: sc.note || '', live: !!sc.live,
      facets: sc.facets || null, calendar: sc.calendar || null, compare: sc.compare || null };
  } catch (e) {
    fares[l.key] = { ...fares[l.key], state: 'error', error: e.message || String(e) };
  }
  render();
  // The results start below the leg's postcard: bring them up when they would open out of sight
  const res = document.querySelector('.fresults');
  if (res && res.getBoundingClientRect().top > window.innerHeight * 0.6) res.scrollIntoView({ behavior: reduced() ? 'auto' : 'smooth', block: 'start' });
}


// Every stop at once: the assistant saves them stop by stop, and each stop's days fill as its places come in
function askAllPicks(list) {
  asked = { trip: V.trip.id, places: list.map((x) => x.place) };
  const left = () => list.filter((x) => !V.picks[x.place]?.length);
  return ask('fill', `Fill the days of my Got a Plan trip "${V.trip.name}" (trip_id "${V.trip.id}"): find things to do for each of these stops, one after the other: ${list.map((x) => `${x.region ? `${x.place} (${x.region})` : x.place}, ${nightsTxt(x.nights)}`).join('; ')}. Sights, viewpoints, beaches, activities, markets and experiences that recent Reddit threads, TikTok and Instagram posts and travel blogs recommend.${likes()} Search the web for those posts and blogs. Leave out restaurants, cafes and bars: places to eat are planned later, around the days. For each stop choose about 2 or 3 for every full day there, up to 10, each with its source link, its latitude and longitude and the weekdays it is closed, if any, and save them with save_local_picks (place: the stop's name) as soon as you have them, before you go on to the next stop, so I can watch my days fill.`,
    { answer: false, poll: refresh, done: () => !left().length, tries: 90 });
}
const likes = () => (V.trip.interests?.length ? ` The traveller wants: ${V.trip.interests.join(', ')}.` : '') + (V.trip.pace === 'relaxed' ? ' The traveller takes it slow: one or two things a day is enough.' : V.trip.pace === 'packed' ? ' The traveller likes full days.' : '');
function askPicks(x) {
  const before = (V.picks[x.place] || []).length;
  const where = x.region ? `${x.place} (${x.region})` : x.place;
  return ask(`picks|${x.place}`,
    `Find things to do in ${where} for my trip, for ${whoTravels()}: sights, viewpoints, beaches, activities, markets and experiences that recent Reddit threads, TikTok and Instagram posts and travel blogs recommend.${V.trip.children?.length ? ' Most of them should suit the children too.' : ''}${likes()} Search the web for those posts and blogs. Leave out restaurants, cafes and bars: places to eat are planned later, around the days. Choose up to 10, each with its source link, its latitude and longitude and the weekdays it is closed, if any, then save them with save_local_picks (place: "${x.place}").`,
    { poll: refresh, done: () => (V.picks[x.place] || []).length > before });
}
// Food comes once the days have things in them: near what the traveller keeps for the stop, and how they eat
function askEat(x) {
  const picks = V.picks[x.place] || [], food = (p) => p.kind === 'food' || p.kind === 'drink';
  const before = picks.filter(food).length;
  const kept = picks.filter((p) => p.status === 'keep' && !food(p)).map((p) => p.name);
  const diet = V.trip.diet?.length ? ` How they eat: ${V.trip.diet.join(', ')}. Only suggest places that suit that.` : '';
  return ask(`picks|${x.place}`,
    `Find places to eat and drink in ${x.region ? `${x.place} (${x.region})` : x.place} for my trip, for ${whoTravels()}.${kept.length ? ` On this stop I will be at: ${kept.join('; ')}. Pick places close to those.` : ''}${diet} Use what recent Reddit threads, Instagram posts and food blogs recommend. Choose up to 8, each with its source link and its latitude and longitude, kind "food" or "drink", then save them with save_local_picks (place: "${x.place}").`,
    { poll: refresh, done: () => (V.picks[x.place] || []).filter(food).length > before });
}

// Redraws only when something changed, so a refresh in the background leaves the screen as it is
async function refresh(quiet) {
  try {
    const id = V.trip.id, r = await call('open_planner', { trip_id: id }), was = JSON.stringify(V);
    const empty = V?.trip.id === id ? V.stops.filter((x) => x.nights && !V.picks[x.place]?.length).map((x) => x.place) : [];
    if (take(r) && JSON.stringify(V) !== was) { render(); seeFilled(empty); }
    return true;
  } catch (e) { if (!quiet) showError(e.message || String(e)); return false; }
}
onMixed(() => { if (screen === 'trip') refresh(true); });

// Every plan passes here, and late.js says whether it may be shown. opens: the traveller asked for the trip in it
function take(r, opens = false) {
  if (r.structuredContent?.trip && !mayShow(r, screen === 'trip' ? V?.trip.id : null, opens)) return false;
  if (r.structuredContent?.trip) { V = r.structuredContent; r._meta?.travel?.forEach((t, i) => { if (V.stops[i]) V.stops[i].travel = t; }); formsFor(V.trip.id, V.budget?.currency); if (prefsOpen?.trip_id === V.trip.id) showPrefs(prefsOpen); keepTaps(V); for (const c of onTheWay('plan_local_picks')) lay(V.picks?.[c.place], c.choices); builderSync(V); stillSaid(); }
  if (r._meta?.map) MAP = r._meta.map;
  if (r._meta?.map === null) MAP = MINI = null; else if (r._meta?.mini) MINI = r._meta.mini;      // null: this trip's places are on no map, and the last trip's is not theirs
  if (r.structuredContent?.trip) ROUTES = r._meta?.routes || null;
  return true;
}
// The answer to a choice carries the picks of its place, which belong to the place and not to one trip
function takePicks(place, r) { const list = r.structuredContent?.picks; if (list && V.picks?.[place] && mayShow(r)) V.picks[place] = list; }

// A tool result picks the screen: the start screen, the new-trip planner, or a trip
function showResult(r) {
  const sc = r.structuredContent || {};
  misses = skip = 0;                      // the server answers
  if (sc.screen && sc.screen !== 'trip' && builderOn()) closeBuilder();
  if (sc.screen === 'home') { takeHome(sc); screen = 'home'; ui.scope = ''; setHere({ name: 'open_planner', args: {} }); }
  else if (sc.screen === 'new') { takeNew(sc); screen = 'new'; ui.scope = 'new|'; setHere({ name: 'plan_new_trip', args: {} }); }
  else if (sc.trip) {
    if (V?.trip.id !== sc.trip.id) { sel = null; at = null; listAt = 0; pane = 'list'; comparing = false; previewId = null; if (builderOn()) closeBuilder(); }
    take(r, true); screen = 'trip'; ui.scope = `${sc.trip.id}|`; setHere({ name: 'open_planner', args: { trip_id: sc.trip.id } });
  }
  render();
  loadAnswers().then((fresh) => { if (fresh) render(); });
}

// The open planner follows what Claude saves from the chat: while it is on screen it looks again every LIVE_MS, and
// redraws only when the trip, the draft or an answer changed. So Claude doesn't need to show another planner card.
// Older cards stay in the chat, far up and out of sight: they ask nothing, and look at once when they are back. A server
// that doesn't answer is asked again after 30 s, 1 and then every 2 minutes, so that everyone's planner doesn't keep it down.
const LIVE_MS = 15000;
let live = false, misses = 0, skip = 0;
async function follow() {
  if (screen && drawnOn !== realToday()) render();         // left open overnight: "today", what is next and what is late are another day's
  if (live || ui.away || document.visibilityState === 'hidden' || ui.busy || !screen || screen === 'home') return;
  if (skip > 0) { skip -= 1; return; }
  live = true;
  try {
    const [ok, fresh] = await Promise.all([screen === 'trip' ? refresh(true) : refreshNew(true), loadAnswers()]);
    misses = ok ? 0 : Math.min(misses + 1, 3);
    skip = 2 ** misses - 1;
    if (fresh) render();
  } finally { live = false; }
}
const back = () => { skip = 0; follow(); lookNow(); };
setInterval(follow, LIVE_MS);
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') back(); });
if (typeof IntersectionObserver === 'function') new IntersectionObserver((seen) => {
  const was = ui.away;
  ui.away = !seen.at(-1).isIntersecting;
  if (was && !ui.away) back();
}).observe($('app'));
onShow(showResult);

// ---------------------------------------------------------------- host context: theme, fonts, display mode
// Claude sends its own neutrals and the planner wears them. Another host may send none, or only a few: then a page
// in the host's black with the planner's green panels on it is neither look. So the host's colours are used only when
// the whole set of neutrals is there; otherwise every colour is the planner's own, paper included.
const NEUTRALS = ['background-primary', 'background-secondary', 'background-tertiary', 'text-primary', 'text-secondary', 'text-tertiary'].map((k) => `--color-${k}`);
// A context change may carry only the variables that changed: they are laid over the ones already known
let hostVars = {};
function applyColours(sent = {}) {
  const vars = hostVars = { ...hostVars, ...sent };
  const root = document.documentElement, whole = NEUTRALS.every((k) => vars[k]);
  applyHostStyleVariables(whole ? vars : Object.fromEntries(Object.entries(vars).filter(([k]) => !k.startsWith('--color-'))));
  if (!whole) [...root.style].filter((k) => k.startsWith('--color-')).forEach((k) => root.style.removeProperty(k));
  root.toggleAttribute('data-own-colours', !whole);
}
function applyContext(next) {
  if (!next) return;
  // What a draw reads. A new size or safe area (the keyboard coming up) is only CSS, and drawing then would rebuild
  // the open sheet under the traveller's finger and close the keyboard.
  const drawn = (c) => JSON.stringify([c.theme, c.displayMode, c.availableDisplayModes, c.platform, c.deviceCapabilities]);
  const before = drawn(ui.ctx);
  ui.ctx = { ...ui.ctx, ...next };
  applyDocumentTheme(ui.ctx.theme || (window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'));
  applyColours(ui.ctx.styles?.variables);
  if (ui.ctx.styles?.css?.fonts) applyHostFonts(ui.ctx.styles.css.fonts);
  applyInsets(ui.ctx.safeAreaInsets);
  if (drawn(ui.ctx) !== before) { leaveBox(); render(); }
}

// ---------------------------------------------------------------- start
app.ontoolinput = () => {};
// A new-trip card that comes back (the chat reopened, a planner copy loaded again) after its draft already became a trip
// shows the flights step with nothing chosen, as if the flight were lost. When the draft has not been changed since the
// trip was made, the trip it made is what the traveller wants to see.
async function tripMadeFrom(r) {
  if (r.structuredContent?.screen !== 'new') return r;
  try {
    // The card's own result may be from before the trip was made (a chat reopened replays it): ask for the draft as it is now
    const d = (await call('plan_new_trip', {})).structuredContent?.draft;
    if (!d?.made?.trip || d.made.edited) return r;
    const t = await call('open_planner', { trip_id: d.made.trip });
    return t.structuredContent?.trip ? t : r;
  } catch { return r; }
}
// "Open my trip" with one trip and no new one being set up: the server names it (sole), and the planner opens on that
// trip instead of a start screen listing it alone. Only for the screen the assistant opened: Home in the top row still
// shows the start screen.
async function soleTripFrom(r) {
  const sc = r.structuredContent || {};
  if (sc.screen !== 'home' || !sc.sole) return r;
  try {
    // A chat opened again replays the card's old answer: only a trip that is still the one and only is opened
    const now = await call('open_planner', {});
    if (now.structuredContent?.sole !== sc.sole) return now.structuredContent?.screen === 'home' ? now : r;
    const t = await call('open_planner', { trip_id: sc.sole });
    return t.structuredContent?.trip ? t : r;
  } catch { return r; }
}
// The first screen shown is counted, anonymously and once per connection (the server keeps to once): only the word
// "planner" goes there, and a failed count is never seen
let shownNoted = false;
function noteShown() {
  if (shownNoted) return;
  shownNoted = true;
  try { Promise.resolve(app.callServerTool({ name: 'note_link_opened', arguments: { kind: 'planner' } })).catch(() => {}); } catch { /* never in the way */ }
}
app.ontoolresult = async (r) => {
  noteShown();
  if (r.isError) { $('screen').replaceChildren(); showError(plain(textOf(r))); return; }
  const now = await soleTripFrom(await tripMadeFrom(r));
  showError(''); showResult(now);
  // The plan of a chat opened again is from when the card was made: the look at how it is now sets off at once
  if (now === r && r.structuredContent?.trip && !ui.away) refresh(true);
};
app.onhostcontextchanged = (next) => applyContext(next);
// A host that names no theme follows the device: light by day, dark at dusk
window.matchMedia?.('(prefers-color-scheme: dark)').addEventListener?.('change', () => { if (!ui.ctx.theme) applyContext({}); });
// A phone's keyboard changes the frame's height, never its width. Drawing again then rebuilds the open sheet, which
// takes the field being typed in away and puts it back, and iOS closes the keyboard on that: it slides out, the frame
// grows, this fires again, and the keyboard cannot stay. Only a new width needs a new layout.
let lastWidth = window.innerWidth;
window.addEventListener('resize', () => {
  if (window.innerWidth === lastWidth) return;
  lastWidth = window.innerWidth;
  leaveBox();
  render();
});

app.connect()
  .then(() => { app.setupSizeChangedNotifications(); applyContext(app.getHostContext()); })
  .catch(() => showError('Got a Plan could not connect to the chat. Close it and open it again.'));

// For tests: let a harness look at the state
window.__pinroute = { get screen() { return screen; }, get view() { return V; }, get map() { return MAP; }, get selection() { return sel; }, fares, rides };
