// A one-time card for someone new: hosts ask before each Got a Plan step until the traveller allows its tools, and
// Got a Plan cannot change that setting for them. The card says where it is, once; "Got it" puts it away for good on
// this device. In Claude it names the exact place (Customize, Connectors); elsewhere it stays general, because the
// setting differs per app and is not offered to every account. Full screen it is a card above the screen; in the
// small card in the chat it is one line under the actions.
// Where a host's sandbox keeps no storage, "Got it" holds for the open planner only, and a later planner shows the
// card again until the traveller's first trip is saved: one more tap, never more than that per planner.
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
  const after = () => { render(); (document.getElementById('start-words') || document.getElementById('app'))?.focus?.({ preventScroll: true }); };
  // Leaves the way it came, faster than it arrived and eased in; with reduced motion it simply goes
  if (still()) return after();
  card.classList.remove('enter'); card.classList.add('closing'); card.inert = true;
  setTimeout(after, OUT_MS);
}

// newcomer: the traveller has no trips yet (the card is for the start, not for every visit); compact: the chat card
export function allowTip(newcomer, { compact = false } = {}) {
  if (!newcomer || dismissed()) return null;
  const claude = inClaude();
  // The planner redraws often: the card slides in once, and a redraw mid-way carries on where the slide was
  const now = performance.now(), age = born ? now - born : 0;
  if (!born) born = now;
  const enter = age < IN_MS && !still();
  const props = { class: `allow-tip${compact ? ' compact' : ''}${enter ? ' enter' : ''}`, role: 'note', 'aria-label': 'Fewer approval prompts', ...(enter && age && { style: `animation-delay:-${Math.round(age)}ms` }) };
  const open = claude ? h('button', { class: compact ? 'linklike' : '', onclick: () => app.openLink({ url: CONNECT_URL }).catch(() => {}) }, compact ? 'Open settings' : 'Open connector settings', icon(ExternalLink)) : null;
  const card = compact
    ? h('div', props, icon(ShieldCheck),
      h('span', { class: 'small', text: claude ? 'Skip the approval prompts: in Customize, Connectors, set Got a Plan\'s tools to Always allow.' : 'If your assistant asks before each step, allowing Got a Plan\'s tools once in its settings skips that.' }),
      open, h('button', { class: 'linklike', onclick: () => dismiss(card) }, 'Got it'))
    : h('section', props,
      h('span', { class: 'kind-ic' }, icon(ShieldCheck)),
      h('div', { class: 'allow-t' },
        h('b', { text: claude ? 'Plan without the approval prompts' : 'Does your assistant ask before every step?' }),
        h('p', { class: 'small', text: claude
          ? 'Claude asks before each Got a Plan step until you allow it. Once is enough: open Customize, then Connectors, choose Got a Plan Trip Planner and set its tools to Always allow.'
          : 'Some assistants ask before each Got a Plan step. If yours lets you allow Got a Plan\'s tools for good in its settings, doing it once keeps planning flowing.' }),
        h('div', { class: 'allow-acts' }, open, h('button', { class: claude ? 'ghost' : '', onclick: () => dismiss(card) }, 'Got it'))));
  return card;
}
