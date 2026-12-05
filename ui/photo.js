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
const clean = (q) => ({ name: String(q.name).slice(0, 80), ...(Number.isFinite(q.lat) && Number.isFinite(q.lon) ? { lat: q.lat, lon: q.lon } : {}), ...(q.wiki ? { wiki: String(q.wiki).slice(0, 120) } : {}), ...(q.hint ? { hint: String(q.hint).slice(0, 80) } : {}) });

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

export const creditText = (c) => `Photo: ${c.by} · ${c.lic} · Wikimedia Commons`;
// Who took the photo and under what licence; the line opens the photo's page on Commons
export function creditEl(c, cls = 'pc-credit') {
  return /^https:\/\/commons\.wikimedia\.org\//.test(c.src || '')
    ? h('button', { class: `${cls} link`, title: 'Open the photo\'s page', onclick: (e) => { e.stopPropagation(); app.openLink({ url: c.src }); } }, creditText(c))
    : h('span', { class: cls }, creditText(c));
}

const loaded = new Set();               // pictures seen already: they fade in only the first time
const none = () => h('span', { class: 'pic-none', 'aria-hidden': 'true' }, icon(MapPin));
// A place's picture, filling its box: the photo, or the plain tile while it is looked for and where there is none.
// q: { name, lat, lon, wiki, hint } and, for a place that came with its photo, { photo, thumb, credit }.
// small: the pin-sized copy. credit: the photographer's line over the picture (a small picture names them on hover,
// and the route's photo credits list them).
export function picture(q, { small = false, credit = false, onPhoto = null } = {}) {
  const box = h('span', { class: `pic${small ? ' pic-s' : ''}` }, none());
  const show = (ph) => {
    if (!ph) return;
    const img = h('img', { src: small ? ph.thumb || ph.photo : ph.photo, alt: '', decoding: 'async', loading: 'lazy', draggable: 'false', title: ph.credit ? creditText(ph.credit) : null });
    img.addEventListener('error', () => box.replaceChildren(none()), { once: true });
    if (loaded.has(img.src)) box.classList.add('in');
    else img.addEventListener('load', () => { loaded.add(img.src); box.classList.add('in'); }, { once: true });
    box.replaceChildren(...[img, credit && ph.credit ? creditEl(ph.credit, 'pic-credit') : null].filter(Boolean));
    onPhoto?.(ph);
  };
  const have = photoOf(q);
  if (have !== undefined) show(have); else wantPhoto(q, show);
  return box;
}

// "Photo credits" for the small pictures of a list of places: who took each and under what licence
export function creditsFor(list) {
  const rows = list.map((q) => [q, photoOf(q)]).filter(([, ph], i, a) => ph?.credit && a.findIndex(([, o]) => o?.photo === ph.photo) === i);
  if (!rows.length) return null;
  return h('details', { class: 'pic-credits small' }, h('summary', {}, 'Photo credits'),
    h('ul', {}, rows.map(([q, ph]) => h('li', {}, `${q.name}: `, creditEl(ph.credit, 'pic-by')))));
}
