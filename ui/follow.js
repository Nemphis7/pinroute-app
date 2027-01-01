// Reading through the days moves the map along (ui/stage.js): what is at eye level in the list is what the map shows. On
// the trip's own page those are its rides, stops, days and places, one after the other, with the map beside them or, on a
// phone, above them; on a stop's page its days. There, on a phone, the map has scrolled away by the time the days are on
// screen, so it comes back at the top for as long as they are, and leaves with them.
import { dayRead } from './city.js';
import { pointAt, scrollFor } from './scrub.js';
import { reduced } from './motion.js';

// The planner's hooks: { on(): 'trip', 'stop' or null, phone(), at(): what the map shows, shown(): on which day of the trip (0:
// all of it), read(el or null, day when one was chosen), hand(), nth(date): which day of the trip it is, days(): how many
// there are, moved(point, day): where on the line of days the trip's page is, and the day it rests on, if on one }
let C = null;
let frame = 0, timer = 0;
let hold = 0, rest = null;     // a day chosen another way than by reading: until when the list is on the way to it, and where the list rests
let gap = null;                // how far it still is from there, while it goes by itself: a slow phone takes longer than TRAVEL
let halt = false;              // the list was stopped on its way: it rests where it comes to a stop
let next, since = 0;           // what is at eye level that the map doesn't show yet, and since when
let tapped = null;             // the mark of the trip's page that was tapped last
const REST = 90, SLOW = 320;   // ms before the map sets off for it: once the list rests, or while it moves on slowly; a quick scroll past five days is one flight
const TRAVEL = 1200;           // ms the list may take to get to a picked day; no day it passes counts as read
const STOP = 200;              // ms it may take to stop on its way
const MOVED = 24;              // px the list is moved from where it rests before it is read again
const ROOM = 130;              // px of the list that must show under the map on a phone, or the map stays where it is (a phone on its side)
const SCROLLS = /^(Arrow(Up|Down)|Page(Up|Down)|Home|End| )$/;

export function initFollow(ctx) {
  C = ctx;
  // Only the page the days are on counts: the strip of days on the map scrolls too
  const own = (e) => e.target === parts().page;
  document.addEventListener('scroll', (e) => { if (own(e)) frame ||= requestAnimationFrame(() => { frame = 0; look(true); }); }, { capture: true, passive: true });
  // There, or stopped. The jump to the top of a page that has just opened ends too, but is not the way to the day
  document.addEventListener('scrollend', (e) => {
    if (!own(e)) return;
    if (halt) rest = e.target.scrollTop;
    if (rest === null || Math.abs(e.target.scrollTop - rest) < MOVED) { hold = 0; halt = false; gap = null; look(); }
  }, { capture: true, passive: true });
  // The traveller's own hand on the list, not on the map over it
  const hand = (e) => {
    const { stage, page } = parts();
    if (stage?.contains(e.target) || !(page?.contains(e.target) || e.target === document.body) || (e.key && !SCROLLS.test(e.key))) return;
    hold = 0; halt = false; gap = null;
    C.hand();
  };
  for (const ev of ['wheel', 'touchmove', 'keydown']) document.addEventListener(ev, hand, { capture: true, passive: true });
  // A button tapped does not get the focus in every browser, so what was tapped is kept here. A key pressed on it counts too
  document.addEventListener('click', (e) => { tapped = keyOf(e.target.closest?.('#list [data-mark]')); }, { capture: true });
}

const box = (e) => e.getBoundingClientRect();
const parts = () => {
  const on = C.on();
  return { on, plan: on === 'trip' ? document.querySelector('#list .rail') : on ? document.querySelector('#detail .pday')?.closest('.plan') : null,
    stage: document.querySelector('.stage:not(.bm)'), page: document.getElementById(C.phone() ? 'screen' : 'panel') };
};
const marksOf = ({ on, plan }) => [...plan.querySelectorAll(on === 'trip' ? '[data-mark]' : '.pday')];
const keyOf = (el) => el?.dataset.mark || el?.dataset.day || null;
const over = (on, stage) => (C.phone() && (on === 'trip' || stage.classList.contains('docked')) ? stage.offsetHeight : 0);       // px of the page under the map
// Whether the map and the days fit on screen together: beside each other, or on a phone the days under the map
export function fits() {
  const { stage, page } = parts();
  return !C.phone() || (!!stage && !!page && page.clientHeight - stage.offsetHeight >= ROOM);
}

// Called with every scroll, and after a redraw (read: false), when only where things are is in question
export function look(read = false) {
  const p = parts(), { on, plan, stage, page } = p;
  if (!stage) return;
  if (!plan || !page) { stage.classList.remove('docked'); rest = null; return; }
  const v = box(page), was = stage.classList.contains('docked');
  if (on === 'stop') {
    // It takes the room above the days' heading, which has been read by then; a little slack keeps it from flickering at the edge
    const b = box(plan), high = stage.offsetHeight, docked = C.phone() && fits() && b.top <= v.top + high + (was ? 48 : 12) && b.bottom > v.top + high + 96;
    if (was !== docked) stage.classList.toggle('docked', docked);
  } else {
    if (was) stage.classList.remove('docked');
    C.moved(pointAt(page.scrollTop, lines(p)), rest !== null && performance.now() >= hold && Math.abs(page.scrollTop - rest) < MOVED ? C.shown() : null);
  }
  // A chosen day stays the one shown until the list is moved on, also a short one or one of the last, which can't get to the top
  if (!read) return;
  if (gap !== null && rest !== null) {
    const left = Math.abs(page.scrollTop - rest);
    if (left < gap) hold = Math.max(hold, performance.now() + STOP);
    gap = left;
  }
  if (performance.now() < hold) { if (halt) rest = page.scrollTop; return; }
  halt = false;
  if (rest !== null && Math.abs(page.scrollTop - rest) < MOVED) return;
  rest = null;
  const marks = marksOf(p), i = page.scrollTop < 8 ? -1
    : dayRead({ top: v.top + over(on, stage), bottom: v.bottom, left: page.scrollHeight - page.clientHeight - page.scrollTop }, marks.map((d) => box(d).top));
  const key = keyOf(marks[i]), now = performance.now();
  clearTimeout(timer);
  if (key === C.at()) { next = undefined; return; }
  if (key !== next) { next = key; since = now; }
  // Found again when its time comes: the list may have been redrawn since
  timer = setTimeout(() => C.read(key && find(key)), Math.min(REST, Math.max(0, since + SLOW - now)));
}
const find = (key) => { const p = parts(); return p.plan ? marksOf(p).find((el) => keyOf(el) === key) || null : null; };

// The trip's page as a line of days (scrub.js): the first thing on it of each day
function lines(p) {
  const { page, stage, on } = p, top = box(page).top + over(on, stage) - page.scrollTop, days = [];
  for (const el of marksOf(p)) { const n = C.nth(el.dataset.day); if (n && n > (days.at(-1)?.n || 0)) days.push({ n, top: box(el).top - top }); }
  return { max: page.scrollHeight - page.clientHeight, tall: page.clientHeight - over(on, stage), days, count: C.days() };
}
// The bar on the map is dragged: the list goes to that point on the line, and is read there as if scrolled by hand
export function seek(point) {
  const p = parts();
  if (p.on !== 'trip' || !p.plan) return;
  hold = 0; halt = false; rest = gap = null;
  p.page.scrollTo({ top: scrollFor(point, lines(p)), behavior: 'auto' });
}
// Let go on a day: that one is shown, also when the list is too short to get there. 0 is the whole trip. A day that has
// nothing of its own on the page is one at the place they are in by then
export function settle(n) {
  const p = parts();
  if (p.on !== 'trip' || !p.plan) return;
  const marks = n ? marksOf(p) : [], el = marks.find((m) => C.nth(m.dataset.day) === n) || marks.filter((m) => C.nth(m.dataset.day) < n).at(-1) || null;
  clearTimeout(timer); next = undefined;
  hold = 0; gap = null; rest = p.page.scrollTop;
  if (keyOf(el) !== C.at() || n !== C.shown()) C.read(el, n);
}

// The list goes to a day, or to one plan in it, below the map where that sits on top
export function goTo(target, { jump = false } = {}) {
  const { on, stage, page } = parts(), el = typeof target === 'string' ? document.querySelector(`#${on === 'trip' ? 'list' : 'detail'} ${target}`) : target;
  if (!el || !page) return;
  clearTimeout(timer); next = undefined;
  const top = page.scrollTop + box(el).top - box(page).top - (C.phone() && (on === 'trip' || fits()) ? stage.offsetHeight : 0) - 12;
  hold = performance.now() + TRAVEL; halt = false;
  rest = Math.max(0, Math.min(top, page.scrollHeight - page.clientHeight));
  gap = Math.abs(rest - page.scrollTop);
  if (gap < 1) { hold = 0; gap = null; look(); return; }       // there already
  page.scrollTo({ top: rest, behavior: jump || reduced() ? 'auto' : 'smooth' });
}
// A plan opened in the list grows downwards, maybe out of sight, and the one tapped may lie half under the map: it comes
// into view, from its name on
export function reveal(el) {
  const { on, stage, page } = parts(), max = page ? page.scrollHeight - page.clientHeight : 0;
  if (!el || max < 1) return;
  const v = box(page), b = box(el), high = b.top - (v.top + over(on, stage) + 12), low = b.bottom - (v.bottom - 12);
  const to = Math.max(0, Math.min(max, page.scrollTop + (high < 0 ? high : Math.min(high, Math.max(0, low)))));
  if (Math.abs(to - page.scrollTop) < 1) return;
  clearTimeout(timer); next = undefined;
  hold = performance.now() + TRAVEL; halt = false; rest = to; gap = Math.abs(to - page.scrollTop);
  page.scrollTo({ top: to, behavior: reduced() ? 'auto' : 'smooth' });
}
// A redraw may put more on the trip's page above what is on screen, or less: a stop's days come in from the assistant, a
// plan goes to another day. What was tapped, else the first thing on screen, stays where it is; when that is gone, what
// stood above it. Called before the redraw, this gives what to do after it. At the top of the page there is nothing to hold
export function holdPlace() {
  const { stage, page } = parts(), marks = [...document.querySelectorAll('#list [data-mark]')].map((el) => ({ el, key: keyOf(el), top: box(el).top, low: box(el).bottom }));
  if (!page || !marks.length || page.scrollTop < 8 || performance.now() < hold) return () => {};
  const v = box(page), edge = v.top + (C.phone() ? stage?.offsetHeight || 0 : 0), i = marks.findIndex((m) => m.top >= edge), first = i < 0 ? marks.length - 1 : i;
  if (!i) return () => {};
  const hit = marks.find((m) => m.key === tapped && m.low > edge && m.top < v.bottom);
  const order = [hit, ...marks.slice(0, first + 1).reverse(), ...marks.slice(first + 1)].filter(Boolean);
  return () => {
    for (const m of order) {
      const el = document.querySelector(`#list [data-mark="${CSS.escape(m.key)}"]`), was = page.scrollTop;
      if (!el) continue;
      const by = box(el).top - m.top;
      if (Math.abs(by) >= 1) { page.scrollTop = was + by; if (rest !== null) rest += page.scrollTop - was; }
      return;
    }
  };
}
// The map shows something else than what is being read (a plan tapped in the list, all days, a day played) and the list
// stays where it is: that holds until the list is moved on
export function stay() {
  const { page } = parts();
  clearTimeout(timer); next = undefined;
  halt = !!page && performance.now() < hold;
  if (halt) page.scrollTo({ top: page.scrollTop, behavior: 'auto' });      // it was on its way to another day
  hold = halt ? performance.now() + STOP : 0;
  gap = null;
  rest = page ? page.scrollTop : null;
}
