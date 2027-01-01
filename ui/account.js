// Keeping what was planned: Got a Plan works without an account, and "Save to an account" keeps it. Signing in never
// happens in here: the sheet opens Got a Plan's own sign-in page in the browser (the link comes from save_to_account),
// where the email and its code are entered, and shows "Saved" once the traveller is back.
import { CloudUpload, Check, ExternalLink } from 'lucide';
import { app, call, show, tell, render } from './core.js';
import { h, icon } from './dom.js';
import { openPanel, closeDialog } from './tripmenu.js';

const A = { step: 'start', url: '', busy: false, err: '', reopen: null, trips: null, watch: null };

// Whether to offer saving: only where the server says the plans are not saved to an account yet
export const unsaved = (account) => !!account && !account.saved;

const span = (d) => (d % 365 ? `${d} days` : d === 365 ? 'a year' : `${d / 365} years`);   // how long unsaved plans are kept
const keepLine = (account) => `Without an account, plans you don't use for ${span(account.keepDays)} are deleted.`;

// A quiet row: what happens without an account, and the way to keep it. On the start screen, and at the top of a
// trip's route on a phone, where the trip's header has no room for a button
export function saveRow(account, tripId = null) {
  if (!unsaved(account)) return null;
  const route = !!tripId;
  return h('div', { class: `keep-trips${route ? ' route' : ''}` },
    h('span', { class: 'keep-ic' }, icon(CloudUpload)),
    h('div', { class: 'keep-t' }, h('b', { text: route ? 'Keep this route' : 'Keep your trips' }), h('p', { class: 'small', text: `${keepLine(account)} Save ${route ? 'it' : 'them'} with just your email.` })),
    h('button', { id: route ? 'save-route' : 'save-account', class: route ? 'primary' : null, onclick: () => openSave(account, route ? { route, reopen: ['open_planner', { trip_id: tripId }] } : {}) }, route ? 'Save this route' : 'Save to an account'));
}

// The button in a trip's header, on a computer
export const saveButton = (account, tripId) => (unsaved(account)
  ? h('button', { class: 'primary', id: 'save-route', title: 'Keep this route with an account, with just your email', onclick: () => openSave(account, { route: true, reopen: ['open_planner', { trip_id: tripId }] }) }, icon(CloudUpload), 'Save this route')
  : null);

// reopen: the tool call that shows the screen again once saved, so it drops the Save offer
export function openSave(account, { route = false, reopen } = {}) {
  stopWatch();
  Object.assign(A, { step: 'start', url: '', busy: false, err: '', route, account, reopen, trips: null });
  openPanel({ title: route ? 'Save this route' : 'Save to an account', body, actions });
}

const site = (url) => { try { return new URL(url).host; } catch { return 'Got a Plan'; } };
const open = () => app.openLink({ url: A.url, own: true }).then((r) => { if (r?.isError) throw new Error('refused'); }).catch(() => { A.err = 'The page did not open. Ask your assistant to save your Got a Plan trips: it gives you the link.'; render(); });
const saved = (n) => { stopWatch(); A.trips = n ?? null; A.step = 'done'; A.err = ''; A.busy = false; tell(`the traveller saved their Got a Plan plans to their account${n != null ? ` (${n} trip${n === 1 ? '' : 's'} in it now)` : ''}.`); };

// Asks for the link and opens the sign-in page. The page opens straight from the tap where the host allows it
async function start() {
  if (A.busy) return;
  A.busy = true; A.err = ''; render();
  try {
    const r = (await call('save_to_account', {})).structuredContent || {};
    if (r.saved) saved(r.trips);
    else if (document.getElementById('acc-go')) { A.url = r.url; A.step = 'wait'; open(); watch(); }   // not when the sheet was closed meanwhile
  } catch (e) { A.err = e.message || String(e); }
  A.busy = false; render();
}

// Whether the sign-in page finished: the server says so with every screen. quiet: a look while waiting, with no words
async function check(quiet = false) {
  if (A.step !== 'wait' || A.busy) return;
  if (!quiet) { A.busy = true; A.err = ''; render(); }
  try {
    const v = (await call('open_planner', {})).structuredContent || {};
    if (A.step !== 'wait') return;
    if (v.account?.saved) saved(Array.isArray(v.trips) ? v.trips.length : null);
    else if (!quiet) A.err = `Not saved yet. Finish on the ${site(A.url)} page first, then come back.`;
    else return;
  } catch (e) { if (quiet) return; A.err = e.message || String(e); }
  if (!quiet) A.busy = false;
  render();
}

// While the sheet waits it looks when the traveller comes back to the chat, and every few seconds for as long as the
// link works; it stops with the sheet
const back = () => { if (document.visibilityState !== 'hidden') check(true); };
function watch() {
  stopWatch();
  let left = 180;
  const timer = setInterval(() => { if (!document.getElementById('acc-wait') || --left < 0) stopWatch(); else back(); }, 5000);
  window.addEventListener('focus', back); document.addEventListener('visibilitychange', back);
  A.watch = () => { clearInterval(timer); window.removeEventListener('focus', back); document.removeEventListener('visibilitychange', back); };
}
function stopWatch() { A.watch?.(); A.watch = null; }

async function finish() {
  stopWatch();
  closeDialog();
  try { show(await call(...(A.reopen || ['open_planner', {}]))); } catch { /* the screen refreshes on its own */ }
}

function body() {
  if (A.step === 'done') {
    const n = A.trips;
    return [
      h('div', { class: 'saved-mark', 'aria-hidden': 'true' }, icon(Check)),
      h('p', { class: 'lead-t', text: 'Saved to your account' }),
      h('p', { class: 'meta', text: `${n != null ? `Your account has ${n} trip${n === 1 ? '' : 's'}. ` : ''}It's kept for good, and Got a Plan opens it in any AI app where you use Got a Plan, signed in with the same email.` }),
    ];
  }
  if (A.step === 'wait') {
    return [
      h('p', { class: 'meta', id: 'acc-wait' }, 'Finish on the ', h('b', { text: site(A.url) }), ' page that opened in your browser: enter your email there and the code it gets. Then come back here.'),
      A.err ? h('p', { class: 'note warn', role: 'alert', text: A.err }) : null,
      A.busy ? h('p', { class: 'meta busy', text: 'Checking…' }) : null,
    ];
  }
  return [
    h('p', { class: 'meta', text: A.route
      ? 'Keep this route and everything else you planned. You sign in on Got a Plan\'s own page in your browser, with just your email; no password needed.'
      : 'Keep your trips and open them in any AI app where you use Got a Plan. You sign in on Got a Plan\'s own page in your browser, with just your email; no password needed.' }),
    A.err ? h('p', { class: 'note warn', role: 'alert', text: A.err }) : null,
    h('p', { class: 'small', text: 'Have an account already? The same email signs you in, and what you planned here joins it. Got a Plan doesn\'t keep your email address.' }),
  ];
}

function actions() {
  if (A.step === 'done') return [h('span', { class: 'grow' }), h('button', { class: 'primary', id: 'acc-done', onclick: finish }, 'Done')];
  if (A.step === 'wait') return [
    h('button', { class: 'ghost', disabled: A.busy, onclick: open }, icon(ExternalLink), 'Open the page again'),
    h('span', { class: 'grow' }),
    h('button', { class: 'primary', id: 'acc-check', disabled: A.busy, onclick: () => check() }, A.busy ? 'Checking…' : 'I\'ve saved it'),
  ];
  return [
    h('button', { class: 'ghost', onclick: closeDialog }, 'Not now'),
    h('span', { class: 'grow' }),
    h('button', { class: 'primary', id: 'acc-go', disabled: A.busy, onclick: start }, icon(ExternalLink), A.busy ? 'Opening…' : 'Continue in your browser'),
  ];
}
