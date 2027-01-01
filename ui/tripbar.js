// The trip as a bar on the map's lower edge: a part for each stop, as long as its days, and a knob where the list below is
// being read. The knob goes with the list as it is scrolled, and the list goes with the knob as it is dragged: to any day
// of the trip, forwards or back. Let go, it settles on the day it was heading for.
import { h } from './dom.js';
import { spring, project, tracker, reduced } from './motion.js';

const B = { el: null, count: 0, parts: [], point: 0, key: '', drag: null, rest: null, goal: 0, ctx: null };
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

// ctx: { seek(point), settle(day or 0) }: the list goes to a point on the line, or to a day for good (0: the whole trip)
export function tripBar(ctx) {
  B.ctx = ctx;
  B.track = h('div', { class: 'tb-track' });
  B.tip = h('div', { class: 'tb-tip', 'aria-hidden': 'true' });
  B.knob = h('div', { class: 'tb-knob', 'aria-hidden': 'true' }, B.tip);
  B.el = h('div', { class: 'trip-bar', role: 'slider', tabindex: 0, 'aria-label': 'Day of the trip', 'aria-valuemin': 0, hidden: true, onkeydown: keys }, B.track, B.knob);
  B.el.addEventListener('pointerdown', down);
  B.el.addEventListener('pointermove', move);
  for (const ev of ['pointerup', 'pointercancel', 'lostpointercapture']) B.el.addEventListener(ev, up);
  return B.el;
}

// parts: [{ stop, place, from, to }], days counted from 1; null hides the bar
export function setBar(parts) {
  const key = JSON.stringify(parts);
  if (key === B.key) return;
  B.key = key; B.parts = parts || []; B.count = parts?.at(-1)?.to || 0;
  B.el.hidden = B.count < 2;
  B.el.setAttribute('aria-valuemax', B.count);
  B.track.replaceChildren(...B.parts.map((c) => h('span', { class: 'tb-part', style: `flex-grow:${c.to - c.from + 1}` }, h('i'), h('b', { text: c.place }))));
  show(Math.min(B.point, B.count));
}

const dayAt = (point) => (point <= 0 ? 0 : clamp(Math.floor(point + 0.02) + 1, 1, B.count));
// Where a day begins. The first one stands a hair after the start of the line, which is the whole trip
const startOf = (day) => (day ? Math.max(0.03, day - 1) : 0);
// Where the list is, said by the list itself while nobody holds the bar. day: the one it rests on, which the list may be
// too short to scroll to
export function moveBar(point, day = null) { if (!B.drag && !B.rest) show(day === null || dayAt(point) === day ? point : startOf(day)); }
function show(point) {
  B.point = point;
  const day = dayAt(point), at = clamp(point / (B.count || 1), 0, 1);
  B.el.style.setProperty('--at', at.toFixed(4));
  B.parts.forEach((c, i) => {
    const el = B.track.children[i];
    el.style.setProperty('--in', clamp((point - c.from + 1) / (c.to - c.from + 1), 0, 1).toFixed(3));
    el.classList.toggle('on', day >= c.from && day <= c.to);
  });
  if (B.day === day && B.said === B.key) return;
  B.day = day; B.said = B.key;
  const words = day ? `Day ${day} · ${B.parts.find((c) => day <= c.to)?.place}` : 'Whole trip';
  B.tip.textContent = words;
  B.el.setAttribute('aria-valuenow', day);
  B.el.setAttribute('aria-valuetext', words);
}

// ---- the hand: the knob stays under the finger 1:1, and the list goes along
const pointOf = (x) => { const r = B.track.getBoundingClientRect(); return ((x - r.left) / (r.width || 1)) * B.count; };
const stop = () => { B.rest?.(); B.rest = null; };
function down(e) {
  if (e.button > 0 || B.drag) return;
  stop();
  const k = B.knob.getBoundingClientRect(), on = Math.abs(e.clientX - (k.left + k.right) / 2) <= 24;
  B.drag = { id: e.pointerId, off: on ? B.point - pointOf(e.clientX) : 0, from: e.clientX, moved: false, on, tr: tracker() };
  B.drag.tr.add(e);
  try { B.el.setPointerCapture(e.pointerId); } catch { /* gone */ }
  B.el.classList.add('held');
  B.el.focus({ preventScroll: true });
}
function move(e) {
  const d = B.drag;
  if (!d || e.pointerId !== d.id) return;
  if (!d.moved && Math.abs(e.clientX - d.from) < 4) return;
  d.moved = true;
  d.tr.add(e);
  to(clamp(pointOf(e.clientX) + d.off, 0, B.count));
}
function to(point) { show(point); B.ctx.seek(point); }
function up(e) {
  const d = B.drag;
  if (!d || e.pointerId !== d.id) return;
  B.drag = null;
  B.el.classList.remove('held');
  if (e.type !== 'pointerup') { land(dayAt(B.point)); return; }
  if (!d.moved) { land(d.on ? dayAt(B.point) : dayAt(Math.max(0.01, pointOf(e.clientX)))); return; }       // a tap: the day under the finger
  const v = (d.tr.velocity().x / (B.track.offsetWidth || 1)) * B.count, flick = Math.abs(v) > 1.5;
  const going = clamp(B.point + (flick ? project(v, 0.99) : 0), 0, B.count);
  land(going < 0.25 ? 0 : clamp(Math.round(going) + 1, 1, B.count), v);
}
// The knob settles on a day (0: the whole trip), at the speed the finger had, and the list with it
function land(day, velocity = 0) {
  stop();
  const goal = startOf(B.goal = day);
  if (reduced() || Math.abs(goal - B.point) < 0.01) { to(goal); B.ctx.settle(day); return; }
  B.rest = spring({ from: B.point * 100, to: goal * 100, velocity: velocity * 100, response: 0.38, onFrame: (v) => to(clamp(v / 100, 0, B.count)), onDone: () => { B.rest = null; B.ctx.settle(day); } });
}
// Each press counts from the day the knob is on its way to, so three quick ones are three days
function keys(e) {
  const day = B.rest ? B.goal : dayAt(B.point), part = B.parts.findIndex((c) => day >= c.from && day <= c.to), start = B.parts[part]?.from;
  const next = { ArrowRight: day + 1, ArrowUp: day + 1, ArrowLeft: day - 1, ArrowDown: day - 1, Home: 0, End: B.count,
    PageUp: B.parts[part + 1]?.from ?? B.count, PageDown: day > start ? start : B.parts[part - 1]?.from ?? 0 }[e.key];
  if (next === undefined) return;
  e.preventDefault();
  land(clamp(next, 0, B.count));
}
