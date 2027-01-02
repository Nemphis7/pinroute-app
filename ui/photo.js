// Real photos of the places the planner shows. A place Got a Plan knows comes with its photo; for any other (a stop, a
// place Claude suggested, a thing to do) the planner asks the server once (place_photos), a few at a time, and the photo
// takes its place when it arrives. A place with no photo shows a plain tile: never a drawing that looks like the place.
import { MapPin } from 'lucide';
import { app } from './core.js';
import { h, icon } from './dom.js';

const known = new Map();                // key → { photo, thumb, credit }, or null when there is none
const waiting = new Map();              // key → the pictures to fill when the answer is here
let queue = [], timer = null;
const num = (n) => (Number.isFinite(n) ? n.toFixed(1) : '');
const keyOf = (q) => `${String(q.name).toLowerCase()}|${num(q.lat)}|${num(q.lon)}|${q.wiki || ''}`;
const KINDS = ['stop', 'place', 'todo'];   // what kind of place it is, for the server's count (not part of the key)
const clean = (q) => ({ name: String(q.name).slice(0, 80), ...(Number.isFinite(q.lat) && Number.isFinite(q.lon) ? { lat: q.lat, lon: q.lon } : {}), ...(q.wiki ? { wiki: String(q.wiki).slice(0, 120) } : {}), ...(q.hint ? { hint: String(q.hint).slice(0, 80) } : {}), ...(KINDS.includes(q.kind) ? { kind: q.kind } : {}) });

const tries = new Map();               // key → how often it was asked without a settled answer
const AGAIN = [5000, 15000];           // a place still being looked up is asked for again, twice, further apart
async function flush() {
  timer = null;
  const batch = queue.splice(0, 8);
  if (queue.length) timer = setTimeout(flush, 0);
  let photos = [], later = batch.map((q, i) => i);       // a call that failed settles nothing
  try {
    const r = (await app.callServerTool({ name: 'place_photos', arguments: { places: batch.map(clean) } }))?.structuredContent;
    if (r?.photos) { photos = r.photos; later = r.later || []; }
  } catch { /* asked again below */ }
  batch.forEach((q, i) => {
    const k = keyOf(q), n = tries.get(k) || 0;
    if (later.includes(i) && n < AGAIN.length) {
      tries.set(k, n + 1);
      setTimeout(() => { queue.push(q); timer ??= setTimeout(flush, 30); }, AGAIN[n]);
      return;
    }
    const ph = photos[i] || null;
    known.set(k, ph);
    for (const fill of waiting.get(k) || []) fill(ph);
    waiting.delete(k);
  });
}

// The photo for a place, when it is known already (null: it has none; undefined: not asked yet)
export const photoOf = (q) => (q.photo ? { photo: q.photo, thumb: q.thumb || q.photo, credit: q.credit || null } : known.get(keyOf(q)));
// Asks for it; then is called with the photo, or null
export function wantPhoto(q, then) {
  if (!String(q.name || '').trim()) return then(null);
  const k = keyOf(q);
  if (known.has(k)) return then(known.get(k));
  if (!waiting.has(k)) { waiting.set(k, []); queue.push(q); timer ??= setTimeout(flush, 30); }
  waiting.get(k).push(then);
}

// Calls then once el is on the screen, or close to it in what scrolls
const unseen = new Map();
let watch = null;
function whenSeen(el, then) {
  const root = document.querySelector('#app[data-layout="app"] #body');   // null: the page itself scrolls
  if (!watch || watch.root !== root) {
    watch?.disconnect(); unseen.clear();
    watch = new IntersectionObserver((l) => {
      for (const { target: x, isIntersecting: on } of l) if (on) { watch.unobserve(x); const run = unseen.get(x); unseen.delete(x); run?.(); }
      for (const x of unseen.keys()) if (!x.isConnected) { watch.unobserve(x); unseen.delete(x); }   // gone with a redraw
    }, { root, rootMargin: '300px', scrollMargin: '300px' });
  }
  unseen.set(el, then); watch.observe(el);
}

// The Creative Commons page for a licence's short name ('CC BY-SA 3.0', 'CC BY 2.0 at'); null for any other licence
export function licenceUrl(lic) {
  const t = String(lic || '').trim();
  if (/^CC[ -]?0(\s|$)/i.test(t)) return 'https://creativecommons.org/publicdomain/zero/1.0/';
  const m = /^CC BY((?:-(?:SA|NC|ND))*) (\d\.\d)(?: ([a-z]{2,5}))?$/i.exec(t);
  return m ? `https://creativecommons.org/licenses/by${m[1].toLowerCase()}/${m[2]}/${m[3] ? `${m[3].toLowerCase()}/` : ''}` : null;
}
export const creditText = (c) => `Photo: ${c.by} · ${c.lic} · Wikimedia Commons`;
// Who took the photo and under what licence. One line: the photographer and "Wikimedia Commons" open the photo's page
// on Commons, the licence name opens the licence (a button may not hold a button, so the line is a span of buttons)
export function creditEl(c, cls = 'pc-credit') {
  const go = (url) => (e) => { e.stopPropagation(); app.openLink({ url }); };
  const part = (text, url, title) => (url ? h('button', { class: 'link', title, onclick: go(url) }, text) : text);
  const src = /^https:\/\/commons\.wikimedia\.org\//.test(c.src || '') ? c.src : null, lic = licenceUrl(c.lic);
  // A tap anywhere on the line (and the finger-sized edge around the one on a picture) opens the photo's page; only the licence name goes elsewhere
  return h('span', { class: `${cls}${src ? ' tap' : ''}`, onclick: src ? go(src) : null }, part(`Photo: ${c.by}`, src, 'Open the photo\'s page'), ' · ', part(c.lic, lic, 'Read the licence'), ' · ', part('Wikimedia Commons', src, 'Open the photo\'s page'));
}

const loaded = new Set();               // pictures seen already: they fade in only the first time
const none = () => h('span', { class: 'pic-none', 'aria-hidden': 'true' }, icon(MapPin));
// A place's picture, filling its box: the photo, or the plain tile while it is looked for and where there is none.
// q: { name, lat, lon, wiki, hint } and, for a place that came with its photo, { photo, thumb, credit }.
// small: the pin-sized copy; fine: a small picture that is still too large for that copy, so it stays sharp. credit: the
// photographer's line over the picture (a small picture names them on hover, and the trip's photo credits list them).
// others: places to show instead, in this order, where the first has no photo; none: what to show when no one has
// later: asked for once it is about to be seen, for the pictures of a long list
export function picture(q, { small = false, fine = false, credit = false, onPhoto = null, others = [], none: last = null, later = false } = {}) {
  const box = h('span', { class: `pic${small ? ' pic-s' : ''}` }, none());
  const look = (p) => { const have = photoOf(p), ask = () => wantPhoto(p, show); if (have !== undefined) show(have); else if (later) whenSeen(box, ask); else ask(); };
  const show = (ph) => {
    if (!ph) { if (others.length) { [q, ...others] = others; look(q); } else if (last) { box.classList.add('in'); box.replaceChildren(last()); } return; }
    const img = h('img', { src: small && !fine ? ph.thumb || ph.photo : ph.photo, alt: '', decoding: 'async', loading: 'lazy', draggable: 'false', referrerpolicy: 'no-referrer', title: ph.credit ? creditText(ph.credit) : null });
    img.addEventListener('error', () => box.replaceChildren((last || none)()), { once: true });
    if (loaded.has(img.src)) box.classList.add('in');
    else img.addEventListener('load', () => { loaded.add(img.src); box.classList.add('in'); }, { once: true });
    box.replaceChildren(...[img, credit && ph.credit ? creditEl(ph.credit, 'pic-credit') : null].filter(Boolean));
    onPhoto?.(ph);
  };
  look(q);
  return box;
}

// "Photo credits" for the small pictures of a list of places: who took each and under what licence
// open: whether it starts open; undefined = where there is no hover (a phone) it does, as nobody can hover to see a credit,
// unless it is long: a map's forty pins would push everything after them off the screen
let chosen;                             // the traveller opened or closed a credits list: that wins from then on
export function creditsFor(list, open) {
  const rows = list.map((q) => [q, photoOf(q)]).filter(([, ph], i, a) => ph?.credit && a.findIndex(([, o]) => o?.photo === ph.photo) === i);
  if (!rows.length) return null;
  return h('details', { class: 'pic-credits small', open: chosen ?? open ?? (rows.length <= 6 && typeof matchMedia === 'function' && matchMedia('(hover: none)').matches) },
    h('summary', { onclick: (e) => { chosen = !e.currentTarget.parentElement.open; } }, 'Photo credits'),   // the click comes before the list opens or closes
    h('ul', {}, rows.map(([q, ph]) => h('li', {}, `${q.name}: `, creditEl(ph.credit, 'pic-by')))));
}
// The same as a box that fills itself: soon() once a picture has come; list() is read anew then
export function creditsBox(list, open) {
  const fill = () => box.replaceChildren(...[creditsFor(list(), open)].filter(Boolean)), box = h('div', { class: 'pic-credits-box' });
  let timer = null;
  fill();
  return { box, fill, soon: () => { clearTimeout(timer); timer = setTimeout(fill, 80); } };
}
