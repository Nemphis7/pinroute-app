// The planner's link to Claude and the state every screen shares: which screen is up, the host's display mode,
// calling Got a Plan's tools through the host, asking Claude for work that needs a model, and telling Claude what changed.
import { App } from '@modelcontextprotocol/ext-apps';
import { linkKind } from './linkkind.js';
import { h, day } from './dom.js';
import { track } from './late.js';

// Size reports start once the host has answered (see the start in planner.js), so none is sent into a closed channel
// The planner works in all three modes; the host lists which of them it offers (Claude: inline and full screen, where
// full screen is the side panel beside the chat when the panel can open; pip is a small window that stays on screen)
export const app = new App({ name: 'Got a Plan planner', version: '0.8.2' }, { availableDisplayModes: ['inline', 'fullscreen', 'pip'] }, { autoResize: false });
// A tool's error is written for the assistant, and a failed call carries the protocol's own words ("MCP error -32602"). The
// traveller reads only the plain sentences of it: the ones that name a tool, an id or a field are left out.
const RAW = /MCP|-32\d{3}|[a-z]_[a-z]|\w\|\w|undefined|not a function|JSON|Failed to fetch/;
// A change refused because it would move a booked flight (movesRefusal in src/app.mjs), as the traveller sees it
const MOVES = /^That would move (.+), booked by the traveller\./, MOVED = /the flight (.+?) on (\d{4}-\d\d-\d\d), which would move to (\d{4}-\d\d-\d\d)/g;
export function plain(text) {
  const t = String(text || ''), moves = MOVES.exec(t);
  if (moves) return `This would move your booked flight ${[...moves[1].matchAll(MOVED)].map((m) => `${m[1]} from ${day(m[2])} to ${day(m[3])}`).join(' and ')}. Change it with the airline first, then tap Booked on that flight here to take the mark off, and try again.`;
  if (/-32602|validation error/i.test(t)) return 'Something you entered does not fit there. Check it and try again.';
  if (/^No trip with id/.test(t)) return 'This trip is no longer there. Home shows the trips you have.';
  return t.split(/(?<=[.!?])\s+/).filter((x) => x && !RAW.test(x)).join(' ') || 'That did not work. Try again in a moment.';
}
const callTool = app.callServerTool.bind(app);
app.callServerTool = (params) => track(params, async () => {
  const r = await callTool(params).catch((e) => { throw new Error(plain(e?.message || e)); });
  return r?.isError ? { ...r, content: [{ type: 'text', text: plain(textOf(r)) }] } : r;
});
// Links saved before the server checked them could be anything: only web addresses (and webcal: for calendar
// subscriptions) are ever opened
const openWeb = app.openLink.bind(app);
// A hotel, tour or booking link opened is counted, anonymously: only its kind goes to the server, after the link has
// opened and without waiting for it. A failed count is never seen.
// A host that opens nothing is answered for here, for every button at once; own: the caller has its own place to say so.
const NOT_OPENED = 'The page did not open. Try again.';
app.openLink = ({ kind: given, own, ...params } = {}) => {
  if (!/^(https?|webcal):\/\/[^\s\x00-\x1f\x7f]+$/i.test(String(params?.url || ''))) return Promise.reject(new Error('Got a Plan only opens web links.'));
  // The button knows what it opens; the address is only a fallback (a shortened partner link says nothing)
  const kind = ['hotel', 'tour', 'flight', 'ground', 'esim'].includes(given) ? given : linkKind(params.url);
  // A host that opens the page but never answers is no refusal (the SDK gives up after a minute: RequestTimeout)
  const opened = openWeb(params).catch((e) => { if (e?.code === -32001) return {}; throw e; });
  if (kind) Promise.resolve(opened).then((r) => (r?.isError ? null : app.callServerTool({ name: 'note_link_opened', arguments: { kind } }))).catch(() => {});
  if (!own) Promise.resolve(opened).then((r) => !r?.isError, () => false).then((ok) => { if (!ok) showError(NOT_OPENED); else if ($('error')?.textContent === NOT_OPENED) showError(''); });
  return opened;
};
export const $ = (id) => document.getElementById(id);
// How much of the picture on a card in the chat its words take, from below
export const cardFoot = () => { const el = $('hero-foot'); return el ? el.parentElement.clientHeight - el.offsetTop : 0; };
export const cardWords = () => document.querySelector('#hero-foot .titles');
// scope: what the screen shows, as the start of the keys its answers are kept under ("<trip id>|", "new|")
export const ui = { ctx: {}, busy: false, scope: '', away: false };   // away: the card is out of sight, far up the chat

let paint = () => {}, open = () => {};
export const onRender = (f) => { paint = f; };
export const render = () => paint();
// Showing a tool result switches to its screen: the start screen, the new-trip planner or a trip
export const onShow = (f) => { open = f; };
export const show = (r) => open(r);

export const inClaude = () => /claude|anthropic/i.test(`${app.getHostVersion()?.name || ''} ${ui.ctx?.userAgent || ''}`);
export const canFull = () => (ui.ctx.availableDisplayModes || []).includes('fullscreen');
export const isFull = () => ui.ctx.displayMode === 'fullscreen';
export const canPip = () => (ui.ctx.availableDisplayModes || []).includes('pip');
export const isPip = () => ui.ctx.displayMode === 'pip';
export const layout = () => (isFull() ? 'app' : canFull() ? 'card' : 'stacked');
// How the traveller has sized the map: 'normal', 'large' (the plan makes room) or 'hidden'. Kept for the session.
export const lay = { map: 'normal' };
export const narrow = () => layout() === 'stacked' || window.innerWidth < 720;

export const textOf = (r) => (r?.content || []).filter((c) => c.type === 'text').map((c) => c.text).join('\n');

// way: { label, run, holds }, another way to get there, offered with the reason it did not work. holds: whether both still fit
// the trip, asked when a plan comes in (stillSaid): once the route is another one, they leave the screen
let offered = null;
export const stillSaid = () => { if (offered && !offered.holds()) showError(''); };
export function showError(msg, way = null) {
  offered = msg ? way : null;
  const el = $('error');
  if (!el) return;
  el.textContent = msg; el.hidden = !msg;
  if (msg && way) el.append(' ', h('button', { class: 'link', onclick: way.run }, way.label));
}

export async function call(name, args = {}) {
  const r = await app.callServerTool({ name, arguments: args });
  if (r.isError) throw new Error(textOf(r));
  return r;
}

// Where the traveller is and has been: each place is the tool call that shows it again, so Back reopens it fresh.
// The screen sets `here` from what it shows (see where() in planner.js); go() remembers the place it leaves.
export const nav = { here: null, back: [] };
const same = (a, b) => a && b && a.name === b.name && JSON.stringify(a.args) === JSON.stringify(b.args);

// Opens a screen from a tool call, full screen when the host offers it
export async function go(name, args, { full = true, remember = true } = {}) {
  const from = nav.here;
  ui.busy = true; render();
  try {
    const r = await call(name, args);
    showError('');
    show(r);
    if (remember && from && !same(from, nav.here)) nav.back = [...nav.back, from].slice(-20);
    if (full && canFull() && !isFull()) await setMode('fullscreen');
    return r;
  } catch (e) { showError(e.message || String(e)); return null; }
  finally { ui.busy = false; render(); }
}
export function goBack() {
  const to = nav.back.at(-1);
  if (!to) return null;
  nav.back = nav.back.slice(0, -1);
  return go(to.name, to.args, { remember: false });
}
export const setHere = (place) => { nav.here = place; };

export async function setMode(mode) {
  try {
    const r = await app.requestDisplayMode({ mode });
    ui.ctx = { ...ui.ctx, displayMode: r?.mode || mode };
  } catch (e) { showError(plain(e.message || e)); }
  render();
}

export const tell = (line) => app.updateModelContext({ content: [{ type: 'text', text: `In the Got a Plan planner (open in this conversation; it refreshes itself after changes), ${line}` }] }).catch(() => {});

// Asking Claude: a message in the conversation, then the screen watches the server for what Claude saves, and for
// Claude's answer, which Claude puts in the planner with show_answer under the key the message names. The key is the
// screen's scope (the trip, or the new-trip draft) and what was asked, so each answer shows where it was asked.
// poll() fetches the latest state; done() says whether what was asked for has arrived. The grey "Claude is working" rows
// go once the answer or what was asked for is in; polling goes on for done() so then() can follow. A follow-up asked under
// the same key waits for its own answer: the question before it, still looked after, no longer ends that wait.
// A wait belongs to the screen it began on: while another one is open (done() and then() would read and change that trip) or
// the planner is out of sight it asks nothing, and it goes on when the traveller is back. One look is on its way at a time.
const waits = {};
export const waiting = new Proxy(waits, { get: (w, key) => w[answerKey(String(key))], set: (w, key, on) => { w[answerKey(key)] = on; return true; } });
const looks = new Set();                  // the looks of the waits under way
export const lookNow = () => { for (const look of looks) look(); };
export const CHAT_NOTE = 'The chat may open over the planner while your assistant works; close the chat to come back.';
export const answers = {};
export const answerKey = (key) => `${ui.scope || ''}${key}`;
export async function loadAnswers(prefix = ui.scope) {
  if (!prefix) return false;
  try {
    const r = await app.callServerTool({ name: 'planner_answers', arguments: { prefix } });
    let fresh = false;
    for (const a of r.structuredContent?.answers || []) if (answers[a.key]?.at !== a.at) { answers[a.key] = a; fresh = true; }
    return fresh;
  } catch { return false; }
}
// Every message the planner sends ends with one short bracketed note; what Claude does with the note is in the server's
// instructions (src/app.mjs), so the traveller, who sees the message in the chat box before sending it, reads their own words
// and a short line, not a page of instructions. The traveller's own request to keep to Got a Plan's tools stays in the message
// (it is theirs to ask for, not the server's to steer with); own: false leaves it out, for a message that names the tools to use.
export const OWN_TOOLS = ' Use only Got a Plan\'s own tools for flights, hotels, tours and getting between places.';
export const noteFor = (key, { own = true, answer = true } = {}) => `${own ? OWN_TOOLS : ''} [Got a Plan planner${answer ? ` · answer key "${key}"` : ''}]`;
// own: false leaves out the line that keeps Claude to Got a Plan's own tools, for a message that names the tools to use
// scope: the screen it was asked on, when something was saved in between
export async function ask(key, message, { poll, done, then, every = 8000, tries = 30, answer = true, own = true, scope = ui.scope || '' } = {}) {
  const ak = scope + key, since = answers[ak]?.at || '', mine = {};
  waits[ak] = mine;
  render();
  // A message Claude never received leaves nothing to wait for: the button comes back so the traveller can try again
  // (a host that declines answers with isError rather than failing the call)
  let sent = true;
  const res = await app.sendMessage({ role: 'user', content: [{ type: 'text', text: message + noteFor(ak, { own, answer }) }] }).catch(() => ({ isError: true }));
  if (res?.isError) { sent = false; showError('Your assistant did not get that message. Try again.'); }
  if (!sent) { delete waits[ak]; render(); return false; }
  if (!(poll && done) && !answer) { delete waits[ak]; render(); return true; }
  let n = 0, looking = false;
  const here = () => (ui.scope || '') === scope;
  const end = () => { clearInterval(timer); looks.delete(look); };
  const look = async () => {
    if (looking || (n < tries && (ui.away || !here()))) return;
    looking = true;
    const [, fresh] = await Promise.all([poll && here() ? poll(true) : null, answer ? loadAnswers(scope) : null]);
    looking = false;
    const got = (answers[ak]?.at || '') > since, finished = here() && !!done?.();
    const was = !!waits[ak];
    // After the last check the wait ends either way, so a Claude that never answers doesn't leave a spinner and a dead button
    if (finished || (waits[ak] === mine && (got || n >= tries))) delete waits[ak];
    if (finished || (got && !done) || n >= tries) { end(); if (finished) then?.(); }
    // A look that found nothing new leaves the screen as it is (poll() redraws what it changed itself): a redraw on every
    // look would swap the buttons under a press under way, and start the waiting rows' late Refresh over each time
    if (fresh || was !== !!waits[ak]) render();
  };
  const timer = setInterval(() => { n += 1; look(); }, every);
  looks.add(look);
}
