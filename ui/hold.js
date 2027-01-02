// A redraw puts new buttons and boxes in place of the ones on the screen. In the middle of a press it takes the pressed
// button away, and the browser then sends no click; while a box is typed in, it takes the box away and the next keys go
// nowhere. So render() asks here first, and a redraw that would come in between waits until the hand is off.
import { h } from './dom.js';
import { touch } from './keyboard.js';

const boxes = new WeakSet();              // the boxes made by wholeBox
let typed = null;                         // the box, or any date, with keys in it that don't count yet
let inside = null;                        // the date gone into: one of its parts has the focus, or its calendar is open
let until = 0, from = null;               // a press under way, or the focus on its way to the next box
let down = 0, last = 0;                   // when the last press or key began, and the last one in a box
let owed = null, timer = null;            // the redraw that waits
const caught = new Set();                 // the pointers something dragged has captured: for as long as the finger stays on it

const isDate = (el) => el?.type === 'date';
const watched = (el) => boxes.has(el) || isDate(el);
// A box typed in, and a date gone into, stay until they are left. On a phone a box also stays while it only has the focus,
// as a new one would close the keyboard. A box whose window lost the focus (to the chat) is left; a date is not, since a
// phone's date picker is a window of its own.
const inUse = () => { const el = document.activeElement; return watched(el) && (el === inside || (document.hasFocus() && (el === typed || (touch() && !isDate(el))))); };
// Not for ever, though: a phone's keyboard put away leaves the focus in the box. After a while without a key it is left.
const rest = () => last + (isDate(document.activeElement) ? 60000 : 20000) - Date.now();
export function holdRedraw(run) {
  clearTimeout(timer);
  const wait = inUse() ? Math.max(1, rest()) : Math.max(caught.size ? 1000 : 0, until - Date.now());
  owed = wait > 0 ? run : null;
  if (owed) timer = setTimeout(() => { if (inUse() && rest() <= 0) leaveBox(); run(); }, wait);
  return !!owed;
}
const due = (ms = 0) => { if (owed) { clearTimeout(timer); timer = setTimeout(owed, ms); } };
const hold = (ms) => { until = Math.max(until, Date.now() + ms); };
const off = (ms = 0) => { until = ms ? Date.now() + ms : 0; due(ms); };
// What has to be drawn now (the frame went full screen, or turned) ends the typing. On a computer the box has the focus
// again at once, and the redraw carries it over.
export const leaveBox = () => { const el = document.activeElement; if (watched(el)) { el.blur(); if (!touch()) el.focus({ preventScroll: true }); } };
// A step on its way in is drawn again once it has arrived: what its picture grows into would be gone before. Two seconds at most
export function holdUntil(arrived) {
  const way = {}, there = () => { if (caught.delete(way)) due(); };
  caught.add(way);
  arrived.finally(there); setTimeout(there, 2000);
}
// When the press or key began that is being answered now
export const pressedAt = () => down;
// Runs it once no press is down any more: what is pressed must not move away under the hand. A redraw that is due goes first.
export function afterPress(run) {
  const ms = until - Date.now();
  if (ms > 0 || (owed && !inUse())) setTimeout(afterPress, Math.max(1, Math.min(ms, 50)), run); else run();
}

// A press that never ends (let go outside, a menu of the browser) holds for a second at most. The click follows a mouse at
// once, and a finger that did not move a moment later (Safari).
for (const t of ['pointerdown', 'mousedown']) addEventListener(t, (e) => {
  if (e.button) return;
  down = Date.now(); from = [e.clientX, e.clientY];
  hold(1000);
  if (watched(e.target)) last = down;
  if (isDate(e.target)) inside = e.target;
}, true);
addEventListener('pointerup', (e) => off(e.pointerType === 'mouse' || !from || Math.hypot(e.clientX - from[0], e.clientY - from[1]) > 10 ? 0 : 200), true);
for (const t of ['pointercancel', 'mouseup']) addEventListener(t, () => off(), true);
addEventListener('gotpointercapture', (e) => { caught.add(e.pointerId); }, true);
addEventListener('lostpointercapture', (e) => { caught.delete(e.pointerId); if (!caught.size) due(Math.max(0, until - Date.now())); }, true);
// A phone may leave the focus in the box when a button is tapped: what was typed counts before the button does its work
addEventListener('click', (e) => { const el = document.activeElement; if (watched(el) && !(el.closest('label') || el).contains(e.target)) el.blur(); off(); }, true);
addEventListener('keydown', (e) => {
  const el = e.target;
  if (e.repeat && !watched(el)) return;
  down = Date.now();
  if (!watched(el)) { if (e.key === ' ') hold(1000); return; }                      // a button pressed with Space acts when the key comes up
  last = down;
  if (e.key === 'Enter' || e.key === 'Escape') { typed = inside = null; return; }  // done with it: it is counted, or its dialog closes
  if (isDate(el)) inside = el;                                                     // also Space and Alt+Down, which open the calendar
  if (!e.altKey && !['Tab', 'Shift', ' '].includes(e.key)) typed = el;
}, true);
addEventListener('keyup', (e) => { if (e.key === ' ') off(); }, true);
addEventListener('focus', (e) => { if (watched(e.target)) last = Date.now(); }, true);
addEventListener('change', (e) => { const el = e.target; if (el === inside && el !== typed) { inside = null; due(); } }, true);      // a day picked in the calendar
addEventListener('blur', (e) => {
  const el = e.target;
  if (!watched(el) && el !== window) return;
  wholeYear(el);
  if (el === typed) typed = null;
  if (el === inside && document.activeElement !== el) inside = null;
  hold(50); due(50);                                                               // the focus is still on its way to the next box
}, true);

// "27" typed as the year is the year 27 to the browser: in every date box it becomes 2027 when the box is left, and the
// form it belongs to hears of it. A year that is over, or only half typed ("2", "20"), stays as it is.
function wholeYear(el) {
  const yy = isDate(el) && /^00(\d\d)-/.exec(el.value)?.[1];
  if (!yy || 2000 + Number(yy) < new Date().getFullYear()) return;
  el.value = `20${el.value.slice(2)}`;
  el.dispatchEvent(new Event('input', { bubbles: true }));
}

// A box whose value counts once it is whole. While a date is typed each part of it already reads as a date, so what is
// typed counts when the box is left, or on Enter; a day picked in the calendar and a number stepped with the arrows
// count at once. take(value, el) gets it.
export function wholeBox(attrs, take) {
  let was = null;
  const settle = () => {
    if (typed === el) typed = null;
    wholeYear(el);
    if (el.value === was) { due(); return; }
    hold(50);
    take(el.value, el);
    was = el.value;
  };
  const el = h('input', { ...attrs,
    onkeydown: (e) => { if (e.key === 'Enter') { if (touch()) el.blur(); else settle(); } },
    oninput: (e) => { if (e.inputType) { typed = el; last = Date.now(); } },
    onchange: () => { if (typed !== el) settle(); },
    onblur: settle });
  was = el.value;
  boxes.add(el);
  return el;
}
