// What to do at a stop: the local picks Claude researched and the tours found there, one card at a time to keep or
// skip (a swipe, the two round buttons, or the arrow keys), and the ones kept arranged into the days of the stay:
// morning, afternoon and evening, the arrival day from the afternoon, the leaving day a morning. A pick the traveller
// moves to another day or part of the day stays there (plan_local_picks); the rest follow Got a Plan's arrangement.
import { X, Check, Undo2, Sunrise, Sun, Moon, ExternalLink, Ticket, Star, Sparkles, MessageSquare, CalendarDays, Plus, Utensils, Wine, Umbrella, Mountain, Compass, BedDouble, ShoppingBag, Trash2 } from 'lucide';
import { app, ui, textOf, showError, tell, waiting } from './core.js';
import { answerBlock } from './answer.js';
import { adNote } from './newtrip.js';
import { h, icon, day, dayNo, days as between, span, money, fromPrice } from './dom.js';
import { picture } from './photo.js';
import { spring, project, tracker, tick, reduced } from './motion.js';
import { SLOTS, stopPlan, closedText, isClosed, movedPick } from './days.js';
import { dayStops } from './city.js';
import { eatBlock } from './taste.js';
import { leaveBox } from './hold.js';

export const KIND = { food: 'Food', drink: 'Drinks', beach: 'Beach', view: 'View', activity: 'Activity', stay: 'Stay', shop: 'Shopping', other: 'Other', ticket: 'Ticket' };
export const KIND_ICON = { food: Utensils, drink: Wine, beach: Umbrella, view: Mountain, activity: Compass, stay: BedDouble, shop: ShoppingBag, other: Sparkles, ticket: Ticket };

const SLOT = { morning: 'Morning', afternoon: 'Afternoon', evening: 'Evening' };
const SLOT_ICON = { morning: Sunrise, afternoon: Sun, evening: Moon };
const lc = (s) => String(s || '').toLowerCase();

// ---------------------------------------------------------------- the section on a stop
let C = null;                  // the planner's hooks: { view, render, today, refresh, askPicks, findTours, tourState, skeleton }
export const initPicks = (ctx) => { C = ctx; };

const deck = {};               // place → { last: the last choice, to undo: { name, tour } }
let editing = null;            // `${place}|${name}` of the plan opened to move
// Choices the server has not answered yet, place → [{ choices, tour, was, done }] in their order. They are laid over every
// list it sends meanwhile: an answer only knows the choices made before it, and would bring the cards decided since back.
const held = {};
// The cards let go and still on their way, out or back to the middle: `${place}|${name}` → its element, which a redraw takes along
const loose = new Map();

// before: the picks as they were, for a choice that can't be saved. turn: an earlier choice on the same pick is answered
// first (Undo while its card is being saved); all others go out at once, in the order they were made.
function hold(place, choices, before = [], tour = null) {
  const all = held[place] || (held[place] = []), names = choices.map((c) => lc(c.name));
  const was = before.filter((p) => names.includes(lc(p.name))).map((p) => ({ ...p }));
  const mine = { names, choices, was, tour, turn: Promise.all(all.filter((o) => o.names.some((n) => names.includes(n))).map((o) => o.over)) };
  mine.over = new Promise((z) => { mine.answered = () => { mine.done = true; while (all[0]?.done) all.shift(); z(); }; });
  all.push(mine);
  return mine;
}
// The picks of a place with the choices still on their way. A tour kept is a pick at once: it leaves the deck for the plan
function picksAt(place) {
  const V = C.view();
  if (!held[place]?.length) return V.picks[place] || [];
  const list = V.picks[place] || (V.picks[place] = []);
  for (const o of held[place]) {
    if (o.tour && !list.some((p) => lc(p.name) === lc(o.tour.name))) list.push({ ...o.tour });
    lay(list, o.choices);
  }
  return list;
}
// A choice that could not be saved: its own picks are as they were, and no others
function putBack(place, mine) {
  const list = C.view().picks[place] || [], at = mine.tour ? list.findIndex((p) => lc(p.name) === lc(mine.tour.name)) : -1;
  if (at >= 0) list.splice(at, 1);
  for (const p of mine.was) { const i = list.findIndex((q) => lc(q.name) === lc(p.name)); if (i >= 0) list[i] = { ...p }; }
  // A later choice on the same pick was made on top of this one: should it fail too, the pick is as it was before both
  for (const o of held[place]) if (o !== mine) o.was = o.was.map((p) => mine.was.find((q) => lc(q.name) === lc(p.name)) || p);
  mine.choices = []; mine.tour = null;
}

// What is still to decide at a stop: undecided picks first, then tours not kept or skipped
function toDecide(x) {
  const picks = picksAt(x.place);
  const have = new Set(picks.map((p) => lc(p.name)));
  const t = C.tourState(x);
  const tours = (t.list || []).filter((a) => !have.has(lc(a.title)) && !(t.skipped || []).includes(a.title));
  // Things to do first; food and drink come last, because they are planned around the days
  const eat = (p) => p.kind === 'food' || p.kind === 'drink';
  const open = picks.filter((p) => !p.status);
  return [...open.filter((p) => !eat(p)).map((p) => ({ type: 'pick', name: p.name, p })),
    ...tours.map((a) => ({ type: 'tour', name: a.title, a })),
    ...open.filter(eat).map((p) => ({ type: 'pick', name: p.name, p }))];
}

const planOf = (x, queue = toDecide(x)) => stopPlan(C.view(), x, { toursOpen: queue.some((it) => it.type === 'tour') });
// The same days for the city map: each with its places that have a position, in order (ui/city.js)
export const daysOnMap = (x) => { const { days, picks } = planOf(x); return (days || []).map((d) => ({ date: d.date, stops: dayStops(d, picks) })); };
// A plan tapped on the map opens in the list, as if it were tapped there
export const openPlan = (place, name) => { editing = `${place}|${lc(name)}`; };

// In two parts, as one plans: what there is to see and do, then (after where to stay, ui/planner.js) the days and where to eat
export function picksSection(x) {
  const V = C.view();
  const picks = picksAt(x.place);
  const queue = toDecide(x);
  const t = C.tourState(x);
  const { kept, outings, open, left, closedOut, eatReady, days, other } = planOf(x, queue);
  const skipped = picks.filter((p) => p.status === 'skip');
  const researching = waiting[`picks|${x.place}`];
  const deckEl = queue.length ? deckBlock(x, queue, picks.length + (t.list?.length || 0)) : null;
  const plan = days ? daysBlock(x, days, kept, open, left, closedOut, other) : kept.length && !x.nights ? keptList(x, kept) : null;
  const undated = outings.filter((a) => !a.date || !days);
  const see = [
    undated.length ? ticketsBlock(x, undated) : null,
    deckEl,
    !queue.length && picks.length && !researching ? doneBlock(x, kept, skipped) : null,
    !picks.length && !queue.length && !researching && t.state !== 'loading' ? h('section', { class: 'block' },
      h('div', { class: 'block-head' }, h('h3', { text: `Things to do in ${x.place}` })),
      h('div', { class: 'empty-state' }, h('span', { class: 'kind-ic' }, icon(Sparkles)),
        h('p', { class: 'meta', text: `${outings.length ? `Beyond your ${outings.length === 1 ? 'booking' : 'bookings'}, nothing here yet` : 'Nothing here yet'}. Your assistant can look through recent Reddit threads, Instagram posts and travel blogs for the places locals love${V.activities?.search ? ', and Got a Plan can find tours' : ', and Got a Plan links to tour searches'}. You then keep or skip each one, and the ones you keep become a plan for your days here.` })),
      h('div', { class: 'acts' }, askBtn(x, picks, true), V.activities?.on ? toursBtn(x, t) : null, ...(V.activities?.search ? [] : tourBtns(t)))) : null,
    !V.activities?.search && (picks.length || queue.length || researching) ? tourLinks(x, t) : null,   // without the tour search the links are the tours: beside "Ask Claude" while the stop is empty, a row of their own after
    researching ? C.skeleton(`Your assistant is researching picks for ${x.place}`) : null,
    t.state === 'loading' ? C.skeleton(`Finding tours in ${x.place}`, 2) : null,
    t.state === 'error' ? h('p', { class: 'note warn', text: t.error }) : null,
    t.state === 'done' && !t.list.length && V.activities?.search ? h('p', { class: 'meta', text: `No tours found around ${x.place}.` }) : null,
    answerBlock(`picks|${x.place}`, { poll: C.refresh }),
  ];
  const then = [
    plan,
    days ? null : C.credits?.(x),
    eatReady ? eatBlock(x, ui.busy, researching) : null,
    skipped.length ? skippedBlock(x, skipped) : null,
    V.activities?.search ? tourLinks(x, t) : null,
    (t.state === 'done' && V.activities?.partnerLinks) || picks.some((p) => p.partner && p.book_url) ? adNote('Tour booking') : null,
  ];
  return { see, then };
}

// Where to search tours for the stop, one per site: full buttons when they are all the tours there are (the tour search
// is off), a quiet line under a tour list
const tourBtns = (t) => (t.more || []).map((l) => h('button', { class: 'tour-site', onclick: () => app.openLink({ kind: 'tour', url: l.url }) }, icon(Ticket), `Tours on ${l.site}`));
const tourLinks = (x, t) => {
  if (!t.more?.length) return null;
  if (!C.view().activities?.search) return h('div', { class: 'acts tour-links', role: 'group', 'aria-label': `Search tours in ${x.place}` }, tourBtns(t));
  return h('p', { class: 'small' }, `More tours in ${x.place}: `, t.more.flatMap((l, j) => [j ? ' · ' : '', h('button', { class: 'link', text: l.site, onclick: () => app.openLink({ kind: 'tour', url: l.url }) })]));
};

const askBtn = (x, picks, primary) => h('button', { class: primary ? 'primary' : '', onclick: () => C.askPicks(x) }, icon(MessageSquare), picks.length ? 'Ask your assistant for more' : 'Ask your assistant for local picks');
const toursBtn = (x, t) => {
  const search = C.view().activities?.search;
  if (!search || t.state === 'loading') return null;   // without the tour search, the links load by themselves (loadTourLinks)
  return h('button', { class: '', onclick: () => C.findTours(x) }, icon(Ticket), t.list ? 'More tours' : `Find tours in ${x.place}`);
};

// ---- the deck: the next card on top, two peeking behind
function deckBlock(x, queue, total) {
  const d = deck[x.place] || (deck[x.place] = {});
  const done = Math.max(0, total - queue.length);
  // Still in the air, and to decide again (not saved, or undone): it is a card like the others, the one in the air goes
  for (const it of queue) { const k = `${x.place}|${it.name}`; if (loose.get(k)?.classList.contains('fly')) loose.delete(k); }
  const top = queue[0], out = [...loose].filter(([k, el]) => k.startsWith(`${x.place}|`) && el.classList.contains('fly')).map(([, el]) => el);
  return h('section', { class: 'block pickdeck' },
    h('div', { class: 'block-head' }, h('h3', { text: `Pick what you like in ${x.place}` }),
      h('span', { class: 'small', text: `${queue.length} to go` })),
    h('div', { class: 'deck-bar', role: 'progressbar', 'aria-label': 'Decided', 'aria-valuemin': 0, 'aria-valuemax': total, 'aria-valuenow': done },
      h('i', { style: `width:${total ? (done / total) * 100 : 0}%` })),
    h('div', { class: `deck${out.length ? ' dragging' : ''}` }, queue.slice(0, 3).reverse().map((it, j, arr) => (j === arr.length - 1 && loose.get(`${x.place}|${it.name}`)) || card(x, it, arr.length - 1 - j)), out),
    h('div', { class: 'deck-acts' },
      h('button', { class: 'round no', 'aria-label': `Skip ${top.name}`, title: 'Skip (←)', onclick: () => fly(x, top, 'skip') }, icon(X)),
      d.last ? h('button', { class: 'round undo', 'aria-label': `Undo: ${d.last.name}`, title: 'Undo', onclick: () => undo(x) }, icon(Undo2)) : h('span', { class: 'round-gap' }),
      h('button', { class: 'round yes', 'aria-label': `Keep ${top.name}`, title: 'Keep (→)', onclick: () => fly(x, top, 'keep') }, icon(Check))),
    h('p', { class: 'small deck-hint', text: 'Swipe right to keep, left to skip' }),
    C.view().activities?.search && !C.tourState(x).list && C.tourState(x).state !== 'loading' ? h('div', { class: 'acts deck-more' }, toursBtn(x, C.tourState(x))) : null);
}

// What to ask a pick's photo by: its own name and place on the map, near its stop when it has none of its own
export const pickQ = (x, p) => ({ name: p.name, lat: p.lat ?? x.lat, lon: p.lon ?? x.lon, wiki: p.wiki, hint: x.place, kind: 'todo' });
// The picture on a card: a tour's own photo from its supplier, else a real photo of the place or thing (ui/photo.js),
// found by its own position when it has one, else near the stop it is at. With none, a plain tile.
function poster(x, it, front = true) {
  const q = pickQ(x, { ...it.p, name: it.name });
  if (it.type === 'tour' && it.a.image) {
    return h('div', { class: 'poster' }, h('img', { src: it.a.image, alt: '', loading: 'lazy', referrerpolicy: 'no-referrer', draggable: 'false',
      onerror: (e) => e.currentTarget.replaceWith(picture(q, { credit: front })) }));
  }
  // the photographer's line is a button only on the card in front: the ones behind are out of reach
  return h('div', { class: 'poster' }, picture(q, { credit: front }));
}

function card(x, it, depth) {
  const kind = it.type === 'tour' ? 'activity' : KIND[it.p.kind] ? it.p.kind : 'other';
  const a = it.a, p = it.p;
  const facts = a ? [a.priceFrom != null ? `from ${money(a.priceFrom, a.currency)}${a.perPerson ? ' pp' : ''}` : null, a.duration].filter(Boolean).join(' · ') : null;
  const why = a ? a.summary : p.why;
  const el = h('article', { class: `dcard k-${kind}${depth ? ' behind' : ' front'}${seen.has(`${x.place}|${it.name}`) ? ' settled' : ''}`, style: `--d:${depth}`, 'aria-hidden': depth ? 'true' : null, tabindex: depth ? null : '0',
    'aria-label': depth ? null : `${it.name}. Right arrow keeps it, left arrow skips it.`,
    onkeydown: depth ? null : (e) => { const to = { ArrowRight: 'keep', ArrowLeft: 'skip' }[e.key]; if (to) { e.preventDefault(); if (!e.repeat) fly(x, it, to); } } },   // a key held down decides one card, not all of them
    poster(x, it, !depth),
    h('span', { class: 'stamp keep', text: 'Keep' }), h('span', { class: 'stamp skip', text: 'Skip' }),
    h('div', { class: 'dbody' },
      h('div', { class: 'dtags' },
        it.type === 'tour' || kind !== 'other' ? h('span', { class: 'ktag' }, icon(it.type === 'tour' ? Ticket : KIND_ICON[kind]), it.type === 'tour' ? 'Tour' : KIND[kind]) : null,
        p?.area ? h('span', { class: 'small', text: p.area }) : null,
        a?.rating ? h('span', { class: 'small rating' }, icon(Star), ` ${a.rating.toFixed(1)}${a.reviews ? ` (${a.reviews.toLocaleString('en-GB')})` : ''}`) : null),
      h('h4', { class: 'dname', text: it.name }),
      facts ? h('p', { class: 'dfacts', text: facts }) : null,
      why ? h('p', { class: 'why', text: why }) : null,
      depth ? null : h('div', { class: 'acts dlinks' },
        a ? a.links.map((l) => h('button', { class: 'chip', onclick: () => app.openLink({ kind: 'tour', url: l.url }) }, icon(ExternalLink), l.site))
          : p.source_url ? h('button', { class: 'chip', onclick: () => app.openLink({ url: p.source_url }) }, icon(ExternalLink), `Source · ${host(p.source_url)}`) : null)));
  seen.add(`${x.place}|${it.name}`);
  if (!depth) swipe(el, x, it);
  return el;
}
const host = (u) => { try { return new URL(u).hostname.replace(/^www\./, ''); } catch { return 'link'; } };

// Dragging the top card: it stays under the finger from where it was grabbed, tilts away from the grab point, shows
// Keep or Skip, and lifts the next card as it goes. On release the finger's speed decides: a flick commits even when
// short, and the card leaves (or springs home) at the speed it was let go. Grabbing it again mid-flight catches it.
function swipe(el, x, it) {
  let start = null, id = null, pos = 0, tilt = 1, armed = false, stop = () => {};
  const v = tracker();
  const deckEl = () => el.closest('.deck');
  const paint = (px) => {
    pos = px;
    const w = el.offsetWidth || 320;
    el.style.transform = `translateX(${px}px) rotate(${(px / 18) * tilt}deg)`;
    el.style.setProperty('--keep', String(Math.max(0, Math.min(1, px / SWIPE))));
    el.style.setProperty('--skip', String(Math.max(0, Math.min(1, -px / SWIPE))));
    const way = Math.min(1, Math.abs(px) / w);
    if (el.classList.contains('fly')) deckEl()?.style.setProperty('--late', String(1 - way)); else deckEl()?.style.setProperty('--p', String(way));
  };
  el._paint = paint; el._pos = () => pos; el._stop = () => stop();
  el.addEventListener('pointerdown', (e) => {
    if (e.button || e.target.closest('button') || el.classList.contains('fly')) return;
    stop();                                                   // caught mid-spring: carry on from where it is
    const r = el.getBoundingClientRect();
    tilt = e.clientY < r.top + r.height / 2 ? 1 : -1;        // held low, it turns the other way, as a real card would
    start = { x: e.clientX - pos, y: e.clientY, live: pos !== 0 }; id = e.pointerId; armed = Math.abs(pos) > SWIPE;
    v.reset(); v.add(e);
    el.classList.add('drag'); deckEl()?.classList.add('dragging');
    if (start.live) el.setPointerCapture(id);
  });
  el.addEventListener('pointermove', (e) => {
    if (!start || e.pointerId !== id) return;
    if (e.pointerType === 'mouse' && !e.buttons) return end(e);   // let go beside the card, before it began to follow
    v.add(e);
    const mx = e.clientX - start.x, my = e.clientY - start.y;
    if (!el.hasPointerCapture(id)) {
      if (Math.abs(my) > 10 && Math.abs(my) > Math.abs(mx)) { start = null; el.classList.remove('drag'); deckEl()?.classList.remove('dragging'); return; }   // a scroll
      if (Math.abs(mx) < 10) return;
      el.setPointerCapture(id);
      start.x += Math.sign(mx) * 10;                          // no jump once it starts to follow
    }
    paint(e.clientX - start.x);
    const past = Math.abs(pos) > SWIPE;
    if (past && !armed) tick();
    armed = past;
  });
  const end = (e) => {
    if (!start || (e && e.pointerId !== id)) return;
    start = null;
    const vx = v.velocity(e?.timeStamp).x, rest = pos + project(vx, 0.99);
    if (Math.abs(rest) > SWIPE && Math.sign(rest) === Math.sign(pos || rest)) return fly(x, it, rest > 0 ? 'keep' : 'skip', el, vx);
    el.classList.add('settled'); loose.set(`${x.place}|${it.name}`, el);
    stop = spring({ from: pos, to: 0, velocity: vx, damping: Math.abs(vx) > 300 ? 0.8 : 1, response: 0.4, onFrame: paint,
      onDone: () => {
        loose.delete(`${x.place}|${it.name}`);
        el.classList.remove('drag'); deckEl()?.classList.remove('dragging');
        el.style.transform = ''; el.style.removeProperty('--keep'); el.style.removeProperty('--skip'); deckEl()?.style.removeProperty('--p');
      } });
  };
  el.addEventListener('pointerup', end);
  el.addEventListener('pointercancel', end);
  // A finger belongs to what it came down on (the picture, the text) until the card takes it over: that loss ends nothing
  el.addEventListener('lostpointercapture', (e) => { if (e.target === el) end(e); });
}
const SWIPE = 90;           // px: further than this, or flung past it, and the choice is made
const seen = new Set();     // cards already on screen (behind or on top): they rise into place, without an entrance

// The card leaves to its side at the speed it was let go (a button or key gives it a push). Its choice counts at once: the
// next card is in front and can be swiped while this one is still on its way out above it. Under the last one there is
// nothing to swipe, so the deck stays until it is gone.
function fly(x, it, status, el, velocity = 0) {
  const top = el || document.querySelector('.pickdeck .dcard.front');
  if (!top || reduced()) return decide(x, it, status);
  const dir = status === 'keep' ? 1 : -1, w = top.offsetWidth || 320, key = `${x.place}|${it.name}`, last = toDecide(x).length < 2;
  top._stop?.();
  top.classList.remove('front'); top.classList.add('fly', 'drag', status);
  loose.set(key, top);
  if (last) top.closest('.deck')?.classList.add('dragging');
  leaveBox();                                                  // a box still in use would hold the next card back (hold.js)
  decide(x, it, status, !last);
  top.inert = true;
  const paint = top._paint;
  const gone = () => {
    if (loose.get(key) !== top) return;
    loose.delete(key);
    const deckEl = top.closest('.deck');
    top.remove();
    if (last) return redraw();
    if (deckEl?.querySelector('.fly')) return;
    deckEl?.style.removeProperty('--late');
    if (!deckEl?.querySelector('.drag')) deckEl?.classList.remove('dragging');
  };
  spring({ from: top._pos?.() || 0, to: dir * w * 1.5, velocity: dir * Math.max(Math.abs(velocity), 1800), damping: 1, response: 0.45,
    onFrame: (px) => {
      if (loose.get(key) !== top) return;
      paint(px);
      top.style.opacity = String(Math.max(0, Math.min(1, 1 - (Math.abs(px) - w * 0.6) / (w * 0.5))));
      if (Math.abs(px) > w * 1.1) gone();
    },
    onDone: gone });
}

// draw: false while the last card is still on its way out
async function decide(x, it, status, draw = true) {
  const V = C.view();
  const d = deck[x.place] || (deck[x.place] = {});
  if (it.type === 'tour' && status === 'skip') {
    const t = C.tourState(x);
    t.skipped = [...(t.skipped || []), it.name];
    d.last = { name: it.name, tour: true };
    if (draw) redraw();
    return;
  }
  const mine = hold(x.place, [{ name: it.name, status }], V.picks[x.place], it.type === 'tour' ? tourPick(it.a) : null), was = mine.was[0];
  d.last = { name: it.name, tour: it.type === 'tour', date: was?.date ?? null, slot: was?.slot ?? null };
  if (draw) redraw();
  try {
    await mine.turn;
    const r = it.type === 'tour' ? await app.callServerTool({ name: 'save_local_picks', arguments: { place: x.place, picks: [tourPick(it.a)] } })
      : await app.callServerTool({ name: 'plan_local_picks', arguments: { place: x.place, choices: [{ name: it.name, status }] } });
    if (r.isError) throw new Error(textOf(r) || 'Could not save that.');
    C.takePicks(x.place, r);
    showError('');
    if (!toDecide(x).length) tell(`the traveller sorted the picks for ${x.place}: kept ${(C.view().picks[x.place] || []).filter((p) => p.status === 'keep').map((p) => p.name).join(', ') || 'none'}.`);
  } catch (e) {
    putBack(x.place, mine);
    if (d.last?.name === it.name) d.last = null;
    showError(e.message || String(e));
  } finally { mine.answered(); redraw(); }
}

const tourPick = (a) => ({ name: a.title.slice(0, 80), kind: 'activity', why: (a.summary || a.title).slice(0, 300), source_url: a.links[0].url, book_url: a.links[0].url, status: 'keep',
  ...(a.priceFrom != null ? { price_from: a.priceFrom, currency: a.currency } : {}) });

// Draws, and the focus stays on the deck when it was there: on the card in front now, for the next arrow key
function redraw() {
  const here = document.activeElement?.closest?.('.pickdeck');
  C.render();
  if (here && !document.activeElement?.closest?.('.pickdeck')) document.querySelector('.pickdeck .dcard.front')?.focus({ preventScroll: true });
}

async function undo(x) {
  const d = deck[x.place];
  const last = d?.last;
  if (!last) return;
  d.last = null;
  const t = C.tourState(x);
  if (last.tour && (t.skipped || []).includes(last.name)) { t.skipped = t.skipped.filter((n) => n !== last.name); C.render(); return; }
  await choose(x, [{ name: last.name, status: null, date: last.date ?? null, slot: last.slot ?? null }]);
}

// Choices on a place's picks, as they show before the server has answered
export function lay(list = [], choices = []) {
  for (const c of choices) {
    const p = list.find((q) => lc(q.name) === lc(c.name)), was = { ...p };
    if (!p) continue;
    for (const f of ['status', 'date', 'slot']) if (c[f] !== undefined) { if (c[f] === null) delete p[f]; else p[f] = c[f]; }
    if (p.status === 'skip') { delete p.date; delete p.slot; }
    Object.assign(p, movedPick(p, was, '9999', list));       // as the server will save it: what goes with it stays where it is
  }
}
// Saves choices on saved picks, showing them at once and putting them back if the save fails
async function choose(x, choices, line) {
  const V = C.view();
  const list = V.picks[x.place] || [];
  const before = list.map((p) => ({ ...p }));
  const mine = hold(x.place, choices, before);
  lay(list, choices);
  C.render();
  try {
    await mine.turn;
    const r = await app.callServerTool({ name: 'plan_local_picks', arguments: { place: x.place, choices } });
    if (r.isError) throw new Error(textOf(r) || 'Could not save that.');
    C.takePicks(x.place, r);
    showError('');
    if (line) tell(line);
  } catch (e) {
    putBack(x.place, mine);
    showError(e.message || String(e));
  } finally { mine.answered(); }
  C.render();
}

// ---- when every card is decided
function doneBlock(x, kept, skipped) {
  const V = C.view(), t = C.tourState(x);
  return h('section', { class: 'block sorted' },
    h('span', { class: 'sorted-ic' }, icon(Check)),
    h('div', { class: 'sorted-t' }, h('b', { text: kept.length ? `All sorted: ${kept.length} kept in ${x.place}` : `Nothing kept in ${x.place} yet` }),
      h('span', { class: 'small', text: skipped.length ? `${skipped.length} skipped. Want more ideas?` : 'Want more ideas?' })),
    h('div', { class: 'acts' }, askBtn(x, kept, false), V.activities?.on ? toursBtn(x, t) : null));
}

// ---- the plan: one card per day, the parts of the day down it
function daysBlock(x, days, kept, open = [], left = [], closedOut = [], other = []) {
  const items = days.flatMap((d) => SLOTS.flatMap((s) => d.slots[s]));
  const placed = items.filter((p) => !p.suggested).length;
  const shown = C.day?.(x) || null;                         // the day the city map shows
  // At a relaxed pace the days hold one or two ideas each, and the rest stays on the cards; so does one that is closed on
  // the days with room
  const over = left.length - closedOut.length;
  const calm = [!items.length && other.some((d) => SLOTS.some((s) => d.slots[s].length)) ? `Your plans for ${x.place} are in your other days here, ${span(other[0].date, other.at(-1).date)}. Tap one there to move it to these.` : null,
    over ? `One or two things a day, as you take it slow; ${over === 1 ? 'one more is' : `${over} more are`} on the cards.` : null,
    closedOut.length === 1 ? `${closedOut[0].name} is ${closedText(closedOut[0])}, so it waits on the cards.` : closedOut.length ? `${closedOut.length} are closed on the days with room and wait on the cards.` : null].filter(Boolean).join(' ');
  return h('section', { class: 'block plan' },
    h('div', { class: 'block-head' }, h('h3', { text: `Your days in ${x.place}` }),
      h('span', { class: 'small', text: `${days.length} days · ${[placed || !open.length ? `${placed} plan${placed === 1 ? '' : 's'}` : null, open.length ? `${open.length} suggested` : null].filter(Boolean).join(' · ')}${items.length ? ' · tap one to move it' : ''}` })),
    open.length ? h('div', { class: 'acts suggest-acts' },
      h('button', { id: 'keep-all', class: kept.length ? 'ghost' : '', disabled: ui.busy, onclick: () => choose(x, open.map((p) => ({ name: p.name, status: 'keep' })), `the traveller kept all ${open.length} suggestions for ${x.place}: ${open.map((p) => p.name).join(', ')}.`) }, icon(Check), open.length === 1 ? 'Keep the suggestion' : `Keep all ${open.length} suggestions`),
      h('span', { class: calm ? 'small calm' : 'small', text: `${calm || 'A first plan from what was found.'} Keep or skip each one ${calm ? 'there' : 'on the cards'}, or tap one here.` })) : calm ? h('p', { class: 'small calm', text: calm }) : null,
    dayList(x, days, { shown, other }),
    C.credits?.(x));
}

// The day of the trip: the same number on the trip's page, on the stop's and on the buttons that move a plan
const nth = (date) => dayNo(date) || between(C.view().trip.start, date) + 1;
// The days of a stop, one under the other: a heading, then what is planned as photo cards in the order of the day. Shown on
// the stop's page and, with trip, on the page of the whole trip, where each heading and card is also a mark the map
// follows (ui/follow.js), and the days they arrive, leave or are on the way show only with something on them, as the ride
// has its own row
function dayList(x, days, { shown = null, trip = false, other = [] } = {}) {
  const all = C.view().picks[x.place] || [], last = days.length - 1, now = C.today?.();
  const mark = (kind, date, more = {}) => (trip ? { 'data-mark': [kind, x.index, date, more['data-plan']].filter((v) => v != null).join('|'), 'data-kind': kind, 'data-in': x.index, 'data-day': date } : {});
  return h('ol', { class: 'days' }, days.map((d, i) => {
    const slots = SLOTS.filter((s) => d.slots[s].length), nos = new Map(dayStops(d, all).map((p) => [p.name, p.n]));
    if (trip && !slots.length && (!d.parts.length || (last && (i === last || !i)))) return null;
    return h('li', { class: `pday${d.date === shown ? ' on' : ''}${slots.length ? '' : ' free'}`, 'data-day': d.date, 'aria-current': d.date === now ? 'date' : null, style: `--delay:${Math.min(i, 8) * 60}ms` },
      h('div', { class: 'pday-head', ...mark('day', d.date) },
        h(trip ? 'h3' : 'h4', { class: 'pday-date', text: `Day ${nth(d.date)}` }),
        h('span', { class: 'pday-when', text: [dayNo(d.date) ? null : day(d.date), d.tag, slots.length || !d.parts.length ? null : 'nothing planned'].filter(Boolean).join(' · ') }),
        d.date === now ? h('span', { class: 'pday-now', text: 'Today' }) : null,
        !slots.length && trip ? h('button', { class: 'ghost icon pday-add', 'aria-label': `Find something for day ${nth(d.date)} in ${x.place}`, title: `What to do in ${x.place}`, onclick: () => C.openSee?.(x) }, icon(Plus)) : null),
      slots.map((s) => h('div', { class: `slot s-${s}` }, d.slots[s].map((p) => planItem(x, p, days, d.date, nos.get(p.name), trip && mark('spot', d.date, { 'data-plan': p.name }), other)))));
  }));
}

// On the trip's page: the days of a stop, or, with nothing found there yet, the way to fill them. filling: the assistant
// has been asked for every stop at once; asked: the page offers that already
export function stopDays(x, { filling = false, asked = false } = {}) {
  if (!x.nights) return null;
  const { days, picks, outings, other } = planOf(x), past = x.depart <= C.today();
  if ((filling && !past) || waiting[`picks|${x.place}`]) { if (!picks.length) return h('div', { class: 'fill wait' }, C.skeleton(`Your assistant is looking for things to do in ${x.place}`, 2)); }
  if (days) return dayList(x, days, { trip: true, other });
  if (asked || past) return null;                           // a place already left has nothing to fill
  const sorted = picks.length > 0;                          // all skipped: nothing is on the days, and nothing is left to decide
  return h('div', { class: 'fill' },
    h('button', { class: 'fill-go', onclick: () => (sorted ? C.openSee?.(x) : C.askPicks(x)) }, icon(Sparkles), h('span', { class: 'fill-t' }, h('b', { text: sorted ? `Nothing kept in ${x.place}` : `Fill your days in ${x.place}` }),
      h('span', { class: 'small', text: sorted ? 'Look again at what was found' : `Your assistant finds what to see${outings.length ? ' around your bookings' : ''}, you keep what you like` }))),
    sorted ? null : answerBlock(`picks|${x.place}`, { poll: C.refresh }));
}
// The number a plan has on the city map, on its icon; planner.css shows it only while that map is there
const mapNo = (n) => (n ? h('i', { class: 'pi-n', 'aria-hidden': 'true', text: String(n) }) : null);

// A tour or ticket saved for a day: it shows where it happens, and opens Budget & bookings, where it is managed. Only one of
// a place found for the traveller has a photo: what they called a booking of their own is theirs, and no photo is looked up
// for it
function ticketItem(x, p, at, n, mark) {
  const of = (C.view().picks[x.place] || []).find((q) => q.status !== 'skip' && lc(q.name) === lc(p.name));
  return h('div', { class: 'plan-item k-ticket', 'data-plan': p.name, 'data-slot': p.slot || null, ...(mark || {}) },
    h('button', { class: 'pi-main', onclick: () => C.openBudget?.() },
      h('span', { class: 'pi-pic' }, of ? picture(pickQ(x, of), { small: true, fine: true, onPhoto: C.creditsSoon }) : h('span', { class: 'pic' }, h('span', { class: 'pic-none', 'aria-hidden': 'true' }, icon(Ticket))), mapNo(n)),
      h('span', { class: 'pick-t' }, h('span', { class: 'when', text: [at && SLOT[p.slot], p.time].filter(Boolean).join(' · ') || 'Ticket' }), h('span', { class: 'pname', text: p.name }),
        h('span', { class: 'kind', text: [p.booked ? 'Booked' : 'Planned', p.price === 0 ? 'Included' : p.price != null ? money(p.price, p.currency) : null, p.covers?.length ? `your ${p.covers[0]}` : null].filter(Boolean).join(' · ') }),
        p.clash ? h('span', { class: 'kind shut', text: `Your flight ${p.clash.lands ? `lands at ${p.clash.lands}` : `leaves at ${p.clash.leaves}`}${p.clash.date !== p.date ? ` on ${day(p.clash.date)}` : ''}` }) : null),
      p.booked ? h('span', { class: 'tick-dot', title: 'Booked' }, icon(Check)) : null));
}
function ticketsBlock(x, list) {
  return h('section', { class: 'block plan' },
    h('div', { class: 'block-head' }, h('h3', { text: `Booked and planned in ${x.place}` })),
    h('div', { class: 'slot-items' }, list.map((a) => ticketItem(x, a))));
}

// One plan as a card: its photo, the part of the day, the name and why it is worth it. A tap opens what can be done with
// it, right there; a suggestion is kept with one tap on its check
function planItem(x, p, days, at, n, mark, other = []) {
  if (p.fixed) return ticketItem(x, p, at, n, mark);
  const kind = KIND[p.kind] ? p.kind : 'other';
  const key = `${x.place}|${lc(p.name)}`;
  const open = editing === key;
  return h('div', { class: `plan-item k-${kind}${open ? ' open' : ''}${p.suggested ? ' suggested' : ''}`, 'data-plan': p.name, 'data-slot': p.slot || null, ...(mark || {}) },
    h('button', { class: 'pi-main', 'aria-expanded': String(open), onclick: () => { editing = open ? null : key; C.focusPick?.(open ? null : p, x.place, at, x.index); C.render(); if (!open) C.reveal?.(document.querySelector('.plan-item.open')); } },
      h('span', { class: 'pi-pic' }, picture(pickQ(x, p), { small: true, fine: true, onPhoto: C.creditsSoon }), mapNo(n)),
      h('span', { class: 'pick-t' },
        h('span', { class: 'when', text: [at && (p.wholeDay ? 'All day' : SLOT[p.slot]), p.suggested ? 'Suggested' : null].filter(Boolean).join(' · ') }),
        h('span', { class: 'pname', text: p.name }),
        p.why ? h('span', { class: 'why', text: p.why }) : null,
        h('span', { class: 'kind', text: [kind === 'other' ? null : KIND[kind], p.area, fromPrice(p.price_from, p.currency, C.view().budget?.adults > 1)].filter(Boolean).join(' · ') }),
        p.shut ? h('span', { class: 'kind shut', text: `${closedText(p).replace(/^c/, 'C')}` }) : null),
      p.pinned ? h('span', { class: 'pin-dot', title: 'You put it here' }) : null),
    p.suggested && !open ? h('button', { class: 'pi-keep', 'aria-label': `Keep ${p.name}`, title: 'Keep', disabled: ui.busy, onclick: () => choose(x, [{ name: p.name, status: 'keep' }], `the traveller kept ${p.name} in ${x.place}.`) }, icon(Check)) : null,
    open ? h('div', { class: 'pi-edit' },
      at ? h('span', { class: 'small', text: 'Move to' }) : null,
      at ? h('div', { class: 'chips' }, [...days, ...other].map((d) => h('button', { class: `chip${d.date === at ? ' on' : ''}`, 'aria-pressed': String(d.date === at),
        onclick: () => move(x, p, d.date, d.open.includes(p.slot) ? p.slot : d.open[0] || p.slot, p.suggested) }, dayNo(d.date) ? day(d.date) : `Day ${nth(d.date)} · ${day(d.date).split(' ')[0]}${isClosed(p, d.date) ? ' · closed' : ''}`))) : null,
      at ? h('div', { class: 'chips' }, SLOTS.map((s) => h('button', { class: `chip${p.slot === s ? ' on' : ''}`, 'aria-pressed': String(p.slot === s),
        onclick: () => move(x, p, at, s, p.suggested) }, icon(SLOT_ICON[s]), SLOT[s]))) : null,
      h('div', { class: 'acts' },
        p.suggested ? h('button', { onclick: () => { editing = null; choose(x, [{ name: p.name, status: 'keep' }], `the traveller kept ${p.name} in ${x.place}.`); } }, icon(Check), 'Keep') : null,
        p.book_url || p.source_url ? h('button', { class: 'ghost', onclick: () => app.openLink({ kind: 'tour', url: p.book_url || p.source_url }) }, icon(ExternalLink), p.book_url ? 'Book' : 'Source') : null,
        p.pinned ? h('button', { class: 'ghost', onclick: () => { editing = null; choose(x, [{ name: p.name, date: null, slot: null }]); } }, icon(CalendarDays), 'Let Got a Plan place it') : null,
        h('button', { class: 'ghost danger', onclick: () => { editing = null; choose(x, [{ name: p.name, status: 'skip' }], `the traveller took ${p.name} out of their plan for ${x.place}.`); } }, icon(Trash2), 'Remove'))) : null);
}

// Putting a suggestion on a day keeps it
function move(x, p, date, slot, keep = false) {
  editing = null;
  choose(x, [{ name: p.name, ...(keep && { status: 'keep' }), date, slot }], `the traveller planned ${p.name} for ${day(date)}, ${SLOT[slot].toLowerCase()}, in ${x.place}.`);
}

// A stop with no nights: what was kept, as a list
function keptList(x, kept) {
  return h('section', { class: 'block plan' },
    h('div', { class: 'block-head' }, h('h3', { text: `Kept for ${x.place}` })),
    h('div', { class: 'slot-items' }, kept.map((p) => planItem(x, { ...p, slot: p.slot || 'afternoon' }, [], null))));
}

function skippedBlock(x, skipped) {
  return h('details', { class: 'skipped' },
    h('summary', {}, `Skipped (${skipped.length})`),
    h('ul', {}, skipped.map((p) => h('li', {},
      h('span', { class: 'pname', text: p.name }),
      h('button', { class: 'ghost', onclick: () => choose(x, [{ name: p.name, status: 'keep' }], `the traveller kept ${p.name} in ${x.place} after all.`) }, icon(Check), 'Keep')))));
}
