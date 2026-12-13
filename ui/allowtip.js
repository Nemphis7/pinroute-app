// A one-time ask for someone new: hosts ask before each Got a Plan step until the traveller allows its tools, and no
// host lets a connector ask for all of its tools at once or change that setting itself. So once the traveller has seen
// the first steps work (the first fares saved, or their first trip), the planner asks them to allow Got a Plan for the
// whole chat, in one place. "Got it" puts it away for good on this device. In Claude it names the exact place
// (Customize, Connectors); elsewhere it stays general, because the setting differs per app and is not offered to every
// account. On the new-trip planner full screen it is a card above the step; elsewhere it is one line.
// Where a host's sandbox keeps no storage, "Got it" holds for the open planner only, and a later planner can show it
// again while the moment lasts: the first fares in a new trip's draft, or a first trip made in the last three days.
import { ShieldCheck, ExternalLink } from 'lucide';
import { app, inClaude, render } from './core.js';
import { CONNECT_URL } from './sources.js';
import { h, icon } from './dom.js';

const KEY = 'gotaplan:allow-tip', IN_MS = 300, OUT_MS = 140;
let gone = false, born = 0;   // gone: "Got it" for this planner, whatever the storage; born: when the card first showed

function dismissed() {
  if (gone) return true;
  try { return localStorage.getItem(KEY) === 'done'; } catch { return false; }
}
const still = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
function dismiss(card) {
  gone = true;
  try { localStorage.setItem(KEY, 'done'); } catch { /* the in-memory flag holds it */ }
  // Focus goes on to where planning starts, not to the page
  const after = () => { render(); document.querySelector('#nt-main button:not([disabled]), #strip button, #open-row button, #list button')?.focus?.({ preventScroll: true }); };
  // Leaves the way it came, faster than it arrived and eased in; with reduced motion it simply goes
  if (still()) return after();
  card.classList.remove('enter'); card.classList.add('closing'); card.inert = true;
  setTimeout(after, OUT_MS);
}

// due: the traveller is new and has just seen the first steps work (see the callers); compact: one line
export function allowTip(due, { compact = false } = {}) {
  if (!due || dismissed()) return null;
  const claude = inClaude();
  // The planner redraws often: the card slides in once, and a redraw mid-way carries on where the slide was
  const now = performance.now(), age = born ? now - born : 0;
  if (!born) born = now;
  const enter = age < IN_MS && !still();
  const props = { class: `allow-tip${compact ? ' compact' : ''}${enter ? ' enter' : ''}`, role: 'note', 'aria-label': 'Allow Got a Plan for the whole chat', ...(enter && age && { style: `animation-delay:-${Math.round(age)}ms` }) };
  const open = claude ? h('button', { class: compact ? 'linklike' : 'primary', onclick: () => app.openLink({ url: CONNECT_URL }).catch(() => {}) }, 'Allow in settings', icon(ExternalLink)) : null;
  const card = compact
    ? h('div', props, icon(ShieldCheck),
      h('span', { class: 'small', text: claude ? 'Allow Got a Plan for the whole chat: in Customize, Connectors, set Got a Plan\'s tools to Always allow.' : 'Asked before every step? Allow Got a Plan\'s tools once in your assistant\'s settings, if it offers that.' }),
      h('span', { class: 'allow-btns' }, open, h('button', { class: 'linklike', onclick: () => dismiss(card) }, 'Got it')))
    : h('section', props,
      h('span', { class: 'kind-ic' }, icon(ShieldCheck)),
      h('div', { class: 'allow-t' },
        h('b', { text: claude ? 'Allow Got a Plan for the whole chat' : 'Allow Got a Plan once?' }),
        h('p', { class: 'small', text: claude
          ? 'Claude asks before each Got a Plan step until you allow it, so let it through once for everything: open Customize, then Connectors, choose Got a Plan Trip Planner and set its tools to Always allow.'
          : 'Some assistants ask before each Got a Plan step. If yours lets you allow Got a Plan\'s tools for good in its settings, doing it once keeps planning flowing.' }),
        h('div', { class: 'allow-acts' }, open, h('button', { class: claude ? 'ghost' : '', onclick: () => dismiss(card) }, 'Got it'))));
  return card;
}
