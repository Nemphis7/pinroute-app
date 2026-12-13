// A one-time card for someone new: hosts ask before each Got a Plan step until the traveller allows its tools, and
// Got a Plan cannot change that setting for them. The card says where it is, once; "Got it" puts it away for good on
// this device. In Claude it names the exact place (Customize, Connectors); elsewhere it stays general, because the
// setting differs per app and is not offered to every account.
import { ShieldCheck, ExternalLink } from 'lucide';
import { app, inClaude, render } from './core.js';
import { h, icon } from './dom.js';

const KEY = 'gotaplan:allow-tip';
export const CLAUDE_CONNECTORS = 'https://claude.ai/customize/connectors';
let gone = false, entered = false;   // where the host keeps no storage, "Got it" still holds for as long as the planner is open

function dismissed() {
  if (gone) return true;
  try { return localStorage.getItem(KEY) === 'done'; } catch { return false; }
}
function dismiss(card) {
  gone = true;
  try { localStorage.setItem(KEY, 'done'); } catch { /* the in-memory flag holds it */ }
  // Leaves the way it came, faster than it entered; with reduced motion it simply goes
  const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (still || !card?.animate) return render();
  card.animate([{ opacity: 1, transform: 'none' }, { opacity: 0, transform: 'translateY(-4px)' }], { duration: 140, easing: 'cubic-bezier(0.4, 0, 1, 1)', fill: 'forwards' }).finished.then(render, render);
}

// newcomer: the traveller has no trips yet (the card is for the start, not for every visit)
export function allowTip(newcomer) {
  if (!newcomer || dismissed()) return null;
  const claude = inClaude();
  const card = h('section', { class: `allow-tip${entered ? '' : ' enter'}`, role: 'note', 'aria-label': 'Fewer approval prompts' },
    h('span', { class: 'kind-ic' }, icon(ShieldCheck)),
    h('div', { class: 'allow-t' },
      h('b', { text: claude ? 'Plan without the approval prompts' : 'Does your assistant ask before every step?' }),
      h('p', { class: 'small', text: claude
        ? 'Claude asks before each Got a Plan step until you allow it. Once is enough: open Customize, then Connectors, choose Got a Plan Trip Planner and set its tools to Always allow.'
        : 'Some assistants ask before each Got a Plan step. If yours lets you allow Got a Plan\'s tools for good in its settings, doing it once keeps planning flowing.' }),
      h('div', { class: 'allow-acts' },
        claude ? h('button', { onclick: () => app.openLink({ url: CLAUDE_CONNECTORS }).catch(() => {}) }, 'Open connector settings', icon(ExternalLink)) : null,
        h('button', { class: claude ? 'ghost' : '', onclick: () => dismiss(card) }, 'Got it'))));
  entered = true;   // the planner redraws often: the card slides in once, not on every redraw
  return card;
}
