// Typing on a phone. Claude's composer and the phone's keyboard sit over the bottom of the planner, so a field the
// traveller taps could end up behind them. While a text field has focus the planner:
//   - marks the app as typing: the bottom tabs step aside and the scrolling pane gets room below its content;
//   - scrolls the field to the top of its pane (and, in the chat, of the conversation), where nothing covers it;
//   - follows the keyboard where the frame can see it (visualViewport), so full screen and dialogs end above it.
// Areas the host keeps clear (safeAreaInsets) are padded in the CSS through --safe-top/right/bottom/left.
import { ui } from './core.js';

const TEXT = 'input:not([type="checkbox"]):not([type="radio"]):not([type="range"]):not([type="button"]):not([type="submit"]), textarea, select';
const isText = (el) => !!el?.matches?.(TEXT);
export const touch = () => ui.ctx.platform === 'mobile' || !!ui.ctx.deviceCapabilities?.touch || !!window.matchMedia?.('(pointer: coarse)').matches;

const root = () => document.getElementById('app');

// The part of the frame the keyboard covers, as --kb; 0 where the frame cannot tell
function keyboard() {
  const vv = window.visualViewport;
  const kb = vv ? Math.max(0, Math.round(window.innerHeight - vv.height - vv.offsetTop)) : 0;
  document.documentElement.style.setProperty('--kb', `${kb}px`);
}

function reveal() {
  const el = document.activeElement;
  if (!isText(el) || !touch()) return;
  el.scrollIntoView({ block: 'start', inline: 'nearest' });
}

let timers = [];
const later = () => { timers.forEach(clearTimeout); timers = [80, 360].map((ms) => setTimeout(reveal, ms)); };   // once now-ish, once the keyboard is up

// A render puts the same field back (same id) right after taking it out: that is not a new tap, so no new scroll
let left = { id: null, at: 0 };
document.addEventListener('focusout', (e) => {
  if (!isText(e.target)) return;
  left = { id: e.target.id || null, at: performance.now() };
  setTimeout(() => { if (!isText(document.activeElement)) delete root()?.dataset.typing; }, 0);
});
document.addEventListener('focusin', (e) => {
  if (!isText(e.target)) return;
  const r = root();
  if (r && touch()) r.dataset.typing = 'true';
  if (e.target.id && e.target.id === left.id && performance.now() - left.at < 100) return;
  later();
});

window.visualViewport?.addEventListener('resize', () => { keyboard(); if (isText(document.activeElement)) later(); });
window.visualViewport?.addEventListener('scroll', keyboard);
keyboard();

// The host's safe areas: in full screen on a phone, where its own controls and the system bars are
export function applyInsets(inset = {}) {
  for (const side of ['top', 'right', 'bottom', 'left']) document.documentElement.style.setProperty(`--safe-${side}`, `${Math.max(0, Math.round(inset[side] || 0))}px`);
}

// ---- the keyboard in dialogs
// Every redraw builds the screen anew. A mark finds the same control again afterwards: by its id, else by its name among
// the controls of its part (nth, when several share a name).
const nameOf = (el) => el.getAttribute('aria-label') || el.textContent.trim();
const alike = (part, tag, name) => [...document.querySelectorAll(`${part} ${tag}`)].filter((x) => !x.closest('.closing') && nameOf(x) === name);
export function markOf(el) {
  if (!el || el === document.body || !root()?.contains(el)) return null;
  if (el.id) return { id: el.id };
  const part = el.closest('#overlay') ? '#overlay' : '#app', tag = el.localName, name = nameOf(el);
  return { part, tag, name, nth: Math.max(0, alike(part, tag, name).indexOf(el)) };
}
export function findMark(m) {
  if (!m) return null;
  const el = m.id ? document.getElementById(m.id) : alike(m.part, m.tag, m.name)[m.nth];
  return el && !el.closest('.closing') ? el : null;
}
// While a dialog is open Tab goes round inside it and Escape closes it, wherever the focus is (a press on its text leaves
// the focus on nothing). close() closes the dialog that is up.
const FOCUS = 'button, input, select, textarea, a[href], summary, [tabindex]:not([tabindex="-1"])';
export function holdKeys(close) {
  document.addEventListener('keydown', (e) => {
    const box = document.querySelector('#overlay > :not(.closing) [role="dialog"]');
    if (!box) return;
    if (e.key === 'Escape') { e.preventDefault(); close(); return; }
    if (e.key !== 'Tab') return;
    const all = [...box.querySelectorAll(FOCUS)].filter((x) => !x.disabled && x.getClientRects().length), at = document.activeElement;
    const edge = e.shiftKey ? all[0] : all.at(-1);
    if (all.length && (at === edge || !box.contains(at))) { e.preventDefault(); (e.shiftKey ? all.at(-1) : all[0]).focus(); }
  });
}
// The keys of an open menu: up and down go round its items, Home and End to its ends. Tab leaves it: close() puts the focus
// on the menu's button first, so the browser's own Tab goes on from there.
export function menuKeys(e, close) {
  const all = [...e.currentTarget.querySelectorAll('[role="menuitem"]')], i = all.indexOf(document.activeElement);
  const to = { ArrowDown: (i + 1) % all.length, ArrowUp: (i <= 0 ? all.length : i) - 1, Home: 0, End: all.length - 1 }[e.key];
  if (to != null) { e.preventDefault(); all[to]?.focus(); }
  else if (e.key === 'Tab') close();
}
