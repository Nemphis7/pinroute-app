// Keeping what was planned: Got a Plan works without an account, and "Save to an account" keeps it. One sheet, three
// steps: the email, the six-digit code from that email, done. The code field fills from the phone's suggestion
// (autocomplete one-time-code) and saves by itself once the six digits are in, so there is no extra tap.
import { CloudUpload, Check, Mail } from 'lucide';
import { call, show, tell, render } from './core.js';
import { h, icon } from './dom.js';
import { openPanel, closeDialog } from './tripmenu.js';

const A = { step: 'email', email: '', code: '', busy: false, err: '', reopen: null, result: null };

// Whether to offer saving: only where the server says the plans are not saved to an account yet
export const unsaved = (account) => !!account && !account.saved;

const keepLine = (account) => `Without an account, plans you don't use for ${account.keepDays} days are deleted.`;

// A quiet row: what happens without an account, and the way to keep it. On the start screen, and at the top of a
// trip's route on a phone, where the trip's header has no room for a button
export function saveRow(account, tripId = null) {
  if (!unsaved(account)) return null;
  const route = !!tripId;
  return h('div', { class: `keep${route ? ' route' : ''}` },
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
  Object.assign(A, { step: 'email', code: '', busy: false, err: '', route, account, reopen, result: null });
  openPanel({ title: route ? 'Save this route' : 'Save to an account', body, actions });
}

const EMAIL = /^[^\s@]{1,64}@[^\s@]+\.[^\s@]{2,}$/;

async function sendCode() {
  const email = A.email.trim().toLowerCase();
  if (!EMAIL.test(email)) { A.err = 'Enter your email address, such as ana@example.com.'; render(); return; }
  A.busy = true; A.err = ''; render();
  try {
    await call('save_to_account', { email });
    A.email = email; A.step = 'code'; A.code = '';
  } catch (e) { A.err = e.message || String(e); }
  A.busy = false; render();
  document.getElementById('acc-code')?.focus();
}

async function checkCode() {
  if (!/^\d{6}$/.test(A.code) || A.busy) return;
  A.busy = true; A.err = ''; render();
  try {
    const r = await call('save_to_account', { email: A.email, code: A.code });
    A.result = r.structuredContent || {};
    A.step = 'done';
    tell(`the traveller saved their Got a Plan plans to their account${A.result.trips != null ? ` (${A.result.trips} trip${A.result.trips === 1 ? '' : 's'} in it now)` : ''}.`);
  } catch (e) { A.err = e.message || String(e); A.code = ''; }
  A.busy = false; render();
}

async function finish() {
  closeDialog();
  try { show(await call(...(A.reopen || ['open_planner', {}]))); } catch { /* the screen refreshes on its own */ }
}

function body() {
  if (A.step === 'done') {
    const n = A.result?.trips;
    return [
      h('div', { class: 'saved-mark', 'aria-hidden': 'true' }, icon(Check)),
      h('p', { class: 'lead-t', text: 'Saved to your account' }),
      h('p', { class: 'meta', text: `${n != null ? `Your account has ${n} trip${n === 1 ? '' : 's'}. ` : ''}It's kept for good, and Got a Plan opens it in any AI app where you use Got a Plan, signed in with ${A.email}.` }),
    ];
  }
  if (A.step === 'code') {
    return [
      h('p', { class: 'meta' }, 'We sent a six-digit code to ', h('b', { text: A.email }), '. It works for 10 minutes.'),
      h('label', { class: 'field', for: 'acc-code' }, h('span', { text: 'Code' }),
        h('input', { id: 'acc-code', class: 'code-in', type: 'text', inputmode: 'numeric', autocomplete: 'one-time-code', maxlength: 6, pattern: '[0-9]*', value: A.code, disabled: A.busy, placeholder: '123456',
          oninput: (e) => { A.code = e.target.value.replace(/\D/g, '').slice(0, 6); e.target.value = A.code; A.err = ''; if (A.code.length === 6) checkCode(); },
          onkeydown: (e) => { if (e.key === 'Enter') { e.preventDefault(); checkCode(); } } })),
      A.err ? h('p', { class: 'note warn', role: 'alert', text: A.err }) : null,
      A.busy ? h('p', { class: 'meta busy', text: 'Saving…' }) : null,
    ];
  }
  return [
    h('p', { class: 'meta', text: A.route
      ? 'Keep this route and everything else you planned. Enter your email and we\'ll send you a code; no password needed.'
      : 'Keep your trips and open them in any AI app where you use Got a Plan. Enter your email and we\'ll send you a code; no password needed.' }),
    h('label', { class: 'field', for: 'acc-email' }, h('span', { text: 'Email' }),
      h('input', { id: 'acc-email', type: 'email', inputmode: 'email', autocomplete: 'email', autocapitalize: 'off', spellcheck: 'false', maxlength: 254, value: A.email, disabled: A.busy, placeholder: 'you@example.com',
        oninput: (e) => { A.email = e.target.value; A.err = ''; },
        onkeydown: (e) => { if (e.key === 'Enter') { e.preventDefault(); sendCode(); } } })),
    A.err ? h('p', { class: 'note warn', role: 'alert', text: A.err }) : null,
    h('p', { class: 'small', text: 'Have an account already? The same email signs you in, and what you planned here joins it. Got a Plan doesn\'t keep your email address.' }),
  ];
}

function actions() {
  if (A.step === 'done') return [h('span', { class: 'grow' }), h('button', { class: 'primary', id: 'acc-done', onclick: finish }, 'Done')];
  if (A.step === 'code') return [
    h('button', { class: 'ghost', disabled: A.busy, onclick: () => { A.step = 'email'; A.err = ''; render(); } }, 'Use another email'),
    h('button', { class: 'ghost', disabled: A.busy, onclick: sendCode }, 'Send a new code'),
    h('span', { class: 'grow' }),
    h('button', { class: 'primary', id: 'acc-check', disabled: A.busy || A.code.length !== 6, onclick: checkCode }, A.busy ? 'Saving…' : 'Save'),
  ];
  return [
    h('button', { class: 'ghost', onclick: closeDialog }, 'Not now'),
    h('span', { class: 'grow' }),
    h('button', { class: 'primary', id: 'acc-send', disabled: A.busy, onclick: sendCode }, icon(Mail), A.busy ? 'Sending…' : 'Send code'),
  ];
}
