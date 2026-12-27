// Reading through the days of a stop moves its city map along (ui/stage.js): the day at eye level is the one the map
// shows. On a phone the map has scrolled away by the time the days are on screen, so it comes back at the top for as
// long as they are, and leaves with them.
import { dayRead } from './city.js';
import { reduced } from './motion.js';

let C = null;                  // the planner's hooks: { on(), phone(), day(), read(date or null) }
let frame = 0, timer = 0;
let hold = 0, rest = null;     // a day picked on the map: until when its list is on the way there, and where it comes to rest
const REST = 90;               // ms a day stays at eye level before the map sets off, so a quick scroll past five days is one flight
const TRAVEL = 1200;           // ms the list may take to get to a picked day; no day it passes counts as read
const MOVED = 24, EDGE = 8;    // px the list is moved from a picked day before it is read again; px above the map on a phone

export function initFollow(ctx) {
  C = ctx;
  document.addEventListener('scroll', () => { frame ||= requestAnimationFrame(() => { frame = 0; look(true); }); }, { capture: true, passive: true });
  document.addEventListener('scrollend', () => { hold = 0; }, { capture: true, passive: true });      // there
  for (const ev of ['wheel', 'touchmove', 'keydown']) document.addEventListener(ev, () => { hold = 0; }, { capture: true, passive: true });      // the traveller's own hand on the list
}

const box = (e) => e.getBoundingClientRect();
const parts = () => {
  const plan = C.on() ? document.querySelector('#detail .pday')?.closest('.plan') : null;
  return { plan, stage: document.querySelector('.stage:not(.bm)'), page: document.getElementById(C.phone() ? 'screen' : 'detail') };
};

// Called with every scroll, and after a redraw (read: false), when only the map's place at the top is in question
export function look(read = false) {
  const { plan, stage, page } = parts();
  if (!stage) return;
  if (!plan || !page) { stage.classList.remove('docked'); rest = null; return; }
  const v = box(page), p = box(plan), tall = EDGE + stage.offsetHeight, was = stage.classList.contains('docked');
  // It takes the room above the days' heading, which has been read by then; a little slack keeps it from flickering at the edge
  const docked = C.phone() && p.top <= v.top + tall + (was ? 48 : 12) && p.bottom > v.top + tall + 96;
  if (was !== docked) stage.classList.toggle('docked', docked);
  // A picked day stays the one shown until the list is moved on, also a short one or one of the last, which can't get to the top
  if (!read || performance.now() < hold || (rest !== null && Math.abs(page.scrollTop - rest) < MOVED)) return;
  rest = null;
  const days = [...plan.querySelectorAll('.pday')], i = page.scrollTop < 8 ? -1
    : dayRead({ top: v.top + (docked ? tall : 0), bottom: v.bottom, left: page.scrollHeight - page.clientHeight - page.scrollTop }, days.map((d) => box(d).top));
  const date = days[i]?.dataset.day || null;
  clearTimeout(timer);
  if (date !== C.day()) timer = setTimeout(() => C.read(date), REST);
}

// The list goes to a day, or to one plan in it, below the map where that sits on top
export function goTo(selector) {
  const { stage, page } = parts(), el = document.querySelector(`#detail ${selector}`);
  if (!el || !page) return;
  clearTimeout(timer);
  const top = page.scrollTop + box(el).top - box(page).top - (C.phone() ? EDGE + stage.offsetHeight : 0) - 12;
  hold = performance.now() + TRAVEL;
  rest = Math.max(0, Math.min(top, page.scrollHeight - page.clientHeight));
  page.scrollTo({ top: rest, behavior: reduced() ? 'auto' : 'smooth' });
}
