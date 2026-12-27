// A redraw puts new buttons and boxes in place of the ones on the screen. In the middle of a press it takes the pressed
// button away, and the browser then sends no click; while a box is typed in, it takes the box away and the next keys go
// nowhere. So render() asks here first, and a redraw that would come in between waits until the hand is off.
import { h } from './dom.js';
import { touch } from './keyboard.js';

const boxes = new WeakSet();              // the boxes made by wholeBox
let typed = null;                         // the one with keys in it that don't count yet
let until = 0, from = null;               // a press under way, or the focus on its way to the next box
let owed = null, timer = null;            // the redraw that waits

// A box typed in stays until it is left. On a phone it also stays while it only has the focus, as a new one would close
// the keyboard; a date has none there, and its calendar opens on what the box shows.
const typing = () => { const el = document.activeElement; return boxes.has(el) && (el === typed || (touch() && el.type !== 'date')); };
export function holdRedraw(run) {
  clearTimeout(timer);
  const busy = typing(), wait = until - Date.now();
  owed = busy || wait > 0 ? run : null;
  if (owed && !busy) timer = setTimeout(run, wait);
  return !!owed;
}
const hold = (ms) => { until = Math.max(until, Date.now() + ms); };
const off = (ms = 0) => { until = ms ? Date.now() + ms : 0; if (owed) { clearTimeout(timer); timer = setTimeout(owed, ms); } };

// A press that never ends (let go outside, a menu of the browser) holds for a second at most. The click follows a mouse at
// once, and a finger that did not move a moment later (Safari).
for (const t of ['pointerdown', 'mousedown']) addEventListener(t, (e) => { if (!e.button) { from = [e.clientX, e.clientY]; hold(1000); } }, true);
addEventListener('pointerup', (e) => off(e.pointerType === 'mouse' || !from || Math.hypot(e.clientX - from[0], e.clientY - from[1]) > 10 ? 0 : 200), true);
for (const t of ['pointercancel', 'mouseup']) addEventListener(t, () => off(), true);
// A phone may leave the focus in the box when a button is tapped: what was typed counts before the button does its work
addEventListener('click', (e) => { const el = document.activeElement; if (boxes.has(el) && !(el.closest('label') || el).contains(e.target)) el.blur(); off(); }, true);
// What has to be drawn now (the frame went full screen, or turned) ends the typing
export const leaveBox = () => { if (boxes.has(document.activeElement)) document.activeElement.blur(); };

// "27" typed as the year is the year 27 to the browser: in every date box it becomes 2027 when the box is left, and the
// form it belongs to hears of it
const wholeYear = (el) => { if (el.type === 'date' && /^00\d\d-/.test(el.value)) { el.value = `20${el.value.slice(2)}`; el.dispatchEvent(new Event('input', { bubbles: true })); } };
addEventListener('blur', (e) => wholeYear(e.target), true);

// A box whose value counts once it is whole. While a date is typed each part of it already reads as a date, so what is
// typed counts when the box is left, or on Enter; a day picked in the calendar and a number stepped with the arrows
// count at once. take(value, el) gets it.
export function wholeBox(attrs, take) {
  let was = null;
  const settle = () => {
    if (typed === el) typed = null;
    wholeYear(el);
    if (el.value === was) return;
    hold(50);
    take(el.value, el);
    was = el.value;
  };
  const el = h('input', { ...attrs,
    onkeydown: (e) => {
      if (e.key === 'Enter') { if (touch()) el.blur(); else settle(); }
      else if (e.key === 'Escape') typed = null;                                            // it closes the dialog the box is in
      else if (!e.altKey && !['Tab', 'Shift', ' '].includes(e.key)) typed = el;             // Space and Alt+Down open the calendar
    },
    oninput: (e) => { if (e.inputType) typed = el; },
    onchange: () => { if (typed !== el) settle(); },
    onblur: () => { hold(50); settle(); if (owed) holdRedraw(owed); } });      // the focus is still on its way to the next box
  was = el.value;
  boxes.add(el);
  return el;
}
