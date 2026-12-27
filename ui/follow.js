// Reading through the days of a stop moves its city map along (ui/stage.js): the day at eye level is the one the map
// shows. On a phone the map has scrolled away by the time the days are on screen, so it comes back at the top for as
// long as they are, and leaves with them.
import { dayRead } from './city.js';
import { reduced } from './motion.js';

let C = null;                  // the planner's hooks: { on(), phone(), day(), read(date or null), hand() }
let frame = 0, timer = 0;
let hold = 0, rest = null;     // a day chosen another way than by reading: until when the list is on the way to it, and where the list rests
let halt = false;              // the list was stopped on its way: it rests where it comes to a stop
let next, since = 0;           // the day at eye level that the map doesn't show yet, and since when
const REST = 90, SLOW = 320;   // ms before the map sets off for it: once the list rests, or while it moves on slowly; a quick scroll past five days is one flight
const TRAVEL = 1200;           // ms the list may take to get to a picked day; no day it passes counts as read
const STOP = 200;              // ms it may take to stop on its way
const MOVED = 24, EDGE = 8;    // px the list is moved from where it rests before it is read again; px above the map on a phone
const ROOM = 180;              // px of the list that must show under the map on a phone, or the map stays where it is (a phone on its side)
const SCROLLS = /^(Arrow(Up|Down)|Page(Up|Down)|Home|End| )$/;

export function initFollow(ctx) {
  C = ctx;
  // Only the page the days are on counts: the strip of days on the map scrolls too
  const own = (e) => e.target === parts().page;
  document.addEventListener('scroll', (e) => { if (own(e)) frame ||= requestAnimationFrame(() => { frame = 0; look(true); }); }, { capture: true, passive: true });
  // There, or stopped. The jump to the top of a stop's page that has just opened ends too, but is not the way to the day
  document.addEventListener('scrollend', (e) => {
    if (!own(e)) return;
    if (halt) rest = e.target.scrollTop;
    if (rest === null || Math.abs(e.target.scrollTop - rest) < MOVED) { hold = 0; halt = false; }
  }, { capture: true, passive: true });
  // The traveller's own hand on the list, not on the map over it
  const hand = (e) => {
    const { stage, page } = parts();
    if (stage?.contains(e.target) || !(page?.contains(e.target) || e.target === document.body) || (e.key && !SCROLLS.test(e.key))) return;
    hold = 0; halt = false;
    C.hand();
  };
  for (const ev of ['wheel', 'touchmove', 'keydown']) document.addEventListener(ev, hand, { capture: true, passive: true });
}

const box = (e) => e.getBoundingClientRect();
const parts = () => {
  const plan = C.on() ? document.querySelector('#detail .pday')?.closest('.plan') : null;
  return { plan, stage: document.querySelector('.stage:not(.bm)'), page: document.getElementById(C.phone() ? 'screen' : 'detail') };
};
const tall = (stage) => EDGE + stage.offsetHeight;
// Whether the map and the days fit on screen together: beside each other, or on a phone the days under the map
export function fits() {
  const { stage, page } = parts();
  return !C.phone() || (!!stage && !!page && page.clientHeight - tall(stage) >= ROOM);
}

// Called with every scroll, and after a redraw (read: false), when only the map's place at the top is in question
export function look(read = false) {
  const { plan, stage, page } = parts();
  if (!stage) return;
  if (!plan || !page) { stage.classList.remove('docked'); rest = null; return; }
  const v = box(page), p = box(plan), high = tall(stage), was = stage.classList.contains('docked');
  // It takes the room above the days' heading, which has been read by then; a little slack keeps it from flickering at the edge
  const docked = C.phone() && fits() && p.top <= v.top + high + (was ? 48 : 12) && p.bottom > v.top + high + 96;
  if (was !== docked) stage.classList.toggle('docked', docked);
  // A chosen day stays the one shown until the list is moved on, also a short one or one of the last, which can't get to the top
  if (!read) return;
  if (performance.now() < hold) { if (halt) rest = page.scrollTop; return; }
  halt = false;
  if (rest !== null && Math.abs(page.scrollTop - rest) < MOVED) return;
  rest = null;
  const days = [...plan.querySelectorAll('.pday')], i = page.scrollTop < 8 ? -1
    : dayRead({ top: v.top + (docked ? high : 0), bottom: v.bottom, left: page.scrollHeight - page.clientHeight - page.scrollTop }, days.map((d) => box(d).top));
  const date = days[i]?.dataset.day || null, now = performance.now();
  clearTimeout(timer);
  if (date === C.day()) { next = undefined; return; }
  if (date !== next) { next = date; since = now; }
  timer = setTimeout(() => C.read(date), Math.min(REST, Math.max(0, since + SLOW - now)));
}

// The list goes to a day, or to one plan in it, below the map where that sits on top
export function goTo(selector) {
  const { stage, page } = parts(), el = document.querySelector(`#detail ${selector}`);
  if (!el || !page) return;
  clearTimeout(timer); next = undefined;
  const top = page.scrollTop + box(el).top - box(page).top - (C.phone() && fits() ? tall(stage) : 0) - 12;
  hold = performance.now() + TRAVEL; halt = false;
  rest = Math.max(0, Math.min(top, page.scrollHeight - page.clientHeight));
  page.scrollTo({ top: rest, behavior: reduced() ? 'auto' : 'smooth' });
}
// The map shows something else than the day being read (a plan tapped in the list, all days, a day played) and the list
// stays where it is: that holds until the list is moved on
export function stay() {
  const { page } = parts();
  clearTimeout(timer); next = undefined;
  halt = !!page && performance.now() < hold;
  if (halt) page.scrollTo({ top: page.scrollTop, behavior: 'auto' });      // it was on its way to another day
  hold = halt ? performance.now() + STOP : 0;
  rest = page ? page.scrollTop : null;
}
