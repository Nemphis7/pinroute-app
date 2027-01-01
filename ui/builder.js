// Building a trip's route on the map: tap a place to add it as a stop where it fits best, tap a stop to pick it, then
// set its nights, move it or take it out. The legs between the stops draw themselves as the route changes, each as
// what Got a Plan would make it (hopMode in src/hop.mjs: a flight where it saves time, a ferry to or from an island, a
// train on a fast rail network such as Japan's or Europe's, else the road). The pins are Got a Plan's own places where it has them, the cities with flights elsewhere,
// and the places Claude suggested for the trip (save_route_ideas). Every change is saved with update_trip after a
// short pause, so the open planner, the chat and the calendar follow.
import { Plane, Ship, Car, TrainFront, Plus, Minus, X, ArrowUp, ArrowDown, Search, ZoomIn, ZoomOut, Expand, Undo2, Check, Sparkles, Shuffle, MapPinPlus, LoaderCircle } from 'lucide';
import { call, render, tell, ask, waiting, showError, ui } from './core.js';
import { h, s, icon, nightsTxt, plural, span, day, isEnter, listed, whoGoes } from './dom.js';
import { offList, offLine } from './note.js';
import { stopNow } from './late.js';
import { tracker } from './motion.js';
import { fitAspect } from './stage.js';
import { picture, wantPhoto, creditEl, creditText, creditsFor } from './photo.js';
import { hopMode } from '../src/hop.mjs';
import { routeFromMusts, withHome, shortestOrder, travelled, richness, nightsFor, nearPins, mustRoom, reachable, wayBack } from './musts.js';
import { THINGS } from './taste.js';

const B = { musts: new Set(), filter: null, on: false, trip: null, M: null, places: [], countries: [], stops: [], sel: null, total: null, fixedEnds: false, timer: 0,
  saving: false, saved: false, failed: false, n: 0, last: null, left: 0, err: '', q: '', found: [], undo: [], vb: null, svg: null, el: null, drawn: new Set(), dropped: new Set(), hooks: {}, loading: false };
const MODE_IC = { flight: Plane, ferry: Ship, train: TrainFront, road: Car };
const MODE_WORD = { flight: 'flight', ferry: 'ferry', train: 'train', road: 'road' };
const rad = (d) => (d * Math.PI) / 180;
const project = (m, lat, lon) => [m.k * rad(lon) + m.tx, m.ty - m.k * Math.log(Math.tan(Math.PI / 4 + rad(Math.max(-85, Math.min(85, lat))) / 2))];
const has = (p) => Number.isFinite(p?.lat) && Number.isFinite(p?.lon);
export function km(a, b) {
  if (!has(a) || !has(b)) return null;
  const dLat = rad(b.lat - a.lat), dLon = rad(b.lon - a.lon);
  const x = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLon / 2) ** 2;
  return Math.round(2 * 6371 * Math.asin(Math.sqrt(x)));
}
// How a hop is made. Two stops that follow each other on the saved route go the way the server says (B.legs): it knows what is
// booked or set for the hop, and looks at the land between them. A new hop shows at once as what hopMode makes of it, until
// the save brings the server's word. How the roads run at each end and how far the airport is comes along with the stops and
// the places, as `travel` (travelOf in src/roads.mjs)
const hopId = (a, b) => `${a.place}>${b.place}`;
// A hop the route makes twice (Zagreb, Split, Zagreb, Split) has a word for each time, in order: `nth` counts from 0, the last without it
function saidBy(V) {
  const said = new Map();
  for (const l of V.legs) if (l.after >= 0 && l.after < V.stops.length - 1) { const id = hopId(V.stops[l.after], V.stops[l.after + 1]); said.set(id, [...(said.get(id) || []), l.mode]); }
  return said;
}
const modeOf = (a, b, nth = -1) => { const said = B.legs?.get(hopId(a, b)); return said?.at(Math.min(nth, said.length - 1)) || hopMode(a, b, km(a, b)); };
const same = (a, b) => a.place.toLowerCase() === b.name?.toLowerCase() || (has(a) && has(b) && km(a, b) < 12);
const reduced = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
const nightsIn = (list) => list.reduce((n, x) => n + (x.nights || 0), 0);

export const builderOn = () => B.on;
// Open with nothing changed and nothing waiting to save: safe to close when something else needs the screen
export const builderIdle = () => B.on && !B.undo.length && !B.timer && !B.saving && !B.failed;
const spin = () => { const i = icon(LoaderCircle); i.classList.add('spin'); return i; };

// V: the trip as the planner has it. hooks.onSaved(result) takes the saved trip; hooks.onClose() goes back to the route.
export async function openBuilder(V, hooks = {}) {
  const going = B.saving && B.trip?.id === V.trip.id;   // opened again before its last change was saved: that change stays on it
  if (B.trip?.id !== V.trip.id) { B.wish = ''; B.musts = new Set(); B.filter = null; B.said = false; }
  Object.assign(B, { on: true, trip: V.trip, legs: saidBy(V), hooks, sel: null, peek: null, err: '', q: '', found: [], undo: [], saved: false, saving: going, failed: false, season: '', vb: null, drawn: new Set(), dropped: new Set() });
  // had: what was booked when the map opened or was booked since; named: what of it the traveller has read is off the route
  if (!going) { B.stops = V.stops.map(stopOf); B.sent = ''; B.had = V.trip.bookings; B.named = []; }
  B.known = route(V.stops.map(stopOf));
  B.fixedEnds = !!V.trip.ticket && B.stops.length > 1;
  B.homeStop = V.trip.ticket && B.stops.length === 1 ? { ...B.stops[0], nights: 0 } : null;   // a one-stop trip from flights flies home from where it landed
  B.note = '';
  B.total = allowed(V.trip, B.stops);
  B.drawn = new Set(legsOf(B.stops).map((l) => l.id));
  B.dropped = new Set(B.stops.map((x) => x.place));
  if (B.M?.trip !== V.trip.id) { B.M = null; B.svg = null; B.mapKey = ''; }
  render();
  await loadPlaces();
}
// The nights a trip's flights allow: from the day the flight out lands to the day the flight home leaves, however many
// are on the route just now. Without both days the nights on the route count.
function allowed(trip, stops) {
  const t = trip.ticket, from = t?.arrive || t?.depart;
  if (!t) return null;
  return from && t.return ? Math.round((Date.parse(t.return) - Date.parse(from)) / 864e5) : nightsIn(stops);
}
const stopOf = (x) => ({ place: x.place, nights: x.nights, iata: x.iata || null, lat: x.lat ?? null, lon: x.lon ?? null, island: !!x.island, region: x.region || null, travel: x.travel || null });

async function loadPlaces(quiet) {
  if (!quiet) { B.loading = true; render(); }
  try {
    const r = await call('route_map', { trip_id: B.trip.id });
    // A quiet look (while Claude is asked for ideas) that finds the same places leaves the screen as it is
    const seen = JSON.stringify([B.trip.id, r.structuredContent, r._meta?.map]);
    if (quiet && seen === B.seen && !B.err) return B.places.length;
    B.seen = seen;
    B.places = r.structuredContent?.places || [];
    // A place that came without a photo (one Claude suggested, a city from the airport list, a place Got a Plan has
    // no picture of) gets its real one looked up; the pins and an open card take it when it arrives
    const mine = B.places;
    for (const p of mine) if (!p.photo && has(p)) wantPhoto({ name: p.name, lat: p.lat, lon: p.lon, wiki: p.wiki, hint: p.hint, kind: 'place' }, (ph) => { if (!ph || B.places !== mine) return; Object.assign(p, ph); photoSoon(); });
    B.countries = r.structuredContent?.countries || [];
    B.wished = r.structuredContent?.wished || [];
    const m = r._meta?.map;
    // The map stays put once it's up; it changes only when Claude's places reach beyond it
    if (m && (!B.M || !B.places.every((p) => inside(B.M, p)))) { B.M = { ...m, trip: B.trip.id }; B.mapKey = ''; B.vb = null; }
    B.err = '';
  } catch (e) { B.err = e.message || String(e); }
  B.loading = false; render();
  return B.places.length;
}
let photoTimer = null;
function photoSoon() {
  clearTimeout(photoTimer);
  // only the pins are drawn again (the map, its zoom and an open card stay as they are), and the credits below the list
  photoTimer = setTimeout(() => {
    if (!B.gCands?.isConnected) return;
    layers();
    for (const el of document.querySelectorAll('.bl-credits')) el.replaceWith(pinCredits(el.querySelector('details')?.open));
  }, 120);
}
// "Photo credits" for the round photos on the pins and the stops: who took each and under what licence
function pinCredits(open) {
  // open: how the list stood before it was drawn again (a list the traveller closed stays closed); undefined the first time
  return h('div', { class: 'pic-credits-box bl-credits' }, creditsFor([...B.places.filter((p) => p.thumb), ...B.stops.map((x) => ({ name: x.place, lat: x.lat, lon: x.lon, hint: x.region || undefined }))], open));
}
function inside(m, p) { const [x, y] = project(m, p.lat, p.lon); return x >= 0 && y >= 0 && x <= m.w && y <= m.h; }

// The trip changed somewhere else: Claude saved a route, or it got its dates. The stops follow only while nothing here is
// waiting to be saved
const route = (l) => JSON.stringify(l.map(({ travel, ...x }) => x));
export function builderSync(V) {
  if (!B.on || V.trip.id !== B.trip.id) return;
  if (!B.saving && route(V.stops.map(stopOf)) === B.known) B.had = [...offList(B.had, B.trip.bookings), ...(V.trip.bookings || [])];
  B.trip = V.trip;                       // its dates and flights too: the stops' days are counted from its first day
  B.legs = saidBy(V);
  const next = V.stops.map(stopOf);
  B.known = route(next);
  if (B.saving) return;
  // Only the answer to the last save was lost: the server has the change
  if (B.failed && !B.timer && B.known === B.sent) { B.failed = false; B.err = ''; B.saved = true; B.from = B.known; showError(''); }
  if (B.timer || B.failed) {
    if (B.own || B.known === B.from || B.known === B.sent) { B.from = B.known; return; }
    // Changed in the chat since: that is the route now, and the change made on the old one would take it back
    clearTimeout(B.timer); B.timer = 0; B.failed = false; B.undo = [];
    showError(notSaved(B.trip.name, 'the route has changed since.'));
  }
  B.total = allowed(V.trip, next);
  // The same route: what is open on the map stays as it is
  if (route(next) === route(B.stops)) B.stops.forEach((x, i) => { x.travel = next[i].travel; });
  else { B.stops = next; B.had = V.trip.bookings; B.named = []; B.sel = null; if (next.length > 1) B.homeStop = null; B.fixedEnds = !!B.trip.ticket && next.length > 1; }
}

// Closes at once; a change not saved yet is saved on the way out
export function closeBuilder() {
  if (B.timer || (B.failed && !B.saving)) saveNow();
  B.on = false; B.left = Date.now(); B.peek = null; card();
  B.hooks.onClose?.();
  render();
}

// Done: a change that could not be saved is tried once more first, and the map stays, with the change on it, until it is saved
async function done() {
  if (!B.failed || !B.stops.length) return closeBuilder();
  const { id } = B.trip;
  if (!B.saving) saveNow();
  await B.last;
  if (B.on && B.trip.id === id && !B.failed && !B.timer) closeBuilder();
}

// ---------------------------------------------------------------- changing the route
// Where the route can change: a trip started from a flight keeps where it lands first and where it flies home last;
// any trip keeps a last stop with no nights (where it ends) last.
const lo = () => (B.fixedEnds ? 1 : 0);
const hi = () => (B.stops.length > 1 && (B.fixedEnds || B.stops.at(-1).nights === 0) ? B.stops.length - 1 : B.stops.length);
const movable = (i) => i >= lo() && i < hi();

// The flight home leaves from where the trip landed: once a one-stop trip from flights gets a second stop, that place
// closes the route again (no nights), so the flight home stays and the way back shows as a leg
function closeAtHome() {
  const home = B.homeStop, isHome = (x) => same(x, { name: home.place, lat: home.lat, lon: home.lon });
  if (home && B.stops.length > 1) {
    const last = B.stops.at(-1);
    if (B.stops.length === 2 && isHome(B.stops[0]) && isHome(last)) { B.stops[0].nights += last.nights; B.stops.pop(); }   // nothing in between any more: one stop again
    else if (!isHome(last)) B.stops.push({ ...home });
  }
  B.fixedEnds = !!B.trip.ticket && B.stops.length > 1;
}
function change(fn, sel) {
  B.undo = [...B.undo, { stops: B.stops.map((x) => ({ ...x })), sel: B.sel, musts: new Set(B.musts) }].slice(-20);
  B.note = '';
  fn();
  closeAtHome();
  B.sel = sel === undefined ? B.sel : sel;
  B.saved = false;
  queueSave();
  render();
}

export function addPlace(p) {
  // With flights set, every stop needs one of the nights they leave
  if (B.total != null && B.stops.filter((x) => x.nights > 0).length >= B.total) { B.note = 'Your flights leave no night to spare for another place.'; render(); return; }
  const stop = { place: p.name, nights: nightsFor(p), iata: p.iata || null, lat: p.lat, lon: p.lon, island: !!p.island, region: p.region || null, travel: p.travel || null };
  const at = bestSpot(stop);
  change(() => {
    B.stops.splice(at, 0, stop);
    // Said where they came from: the stays that gave them are further up or down the list
    const from = B.total != null ? balance(at) : [];
    if (from.length) B.note = `${nightsTxt(stop.nights)} for ${stop.place}: ${listed(from.map(([place, n]) => `${n} from ${place}`))}.`;
  }, at);
  tellLater();
}
// Where a new stop adds the least travel, between the stops the route lets change.
// A new stop never goes before the first: that's where the trip starts.
function bestSpot(p) {
  const a = Math.max(1, lo()), b = Math.max(a, hi());
  if (!B.stops.length) return 0;
  let best = b, cost = Infinity;
  for (let i = a; i <= b; i++) {
    const prev = B.stops[i - 1], next = B.stops[i];
    const c = (prev ? km(prev, p) ?? 0 : 0) + (next ? km(p, next) ?? 0 : 0) - (prev && next ? km(prev, next) ?? 0 : 0);
    if (c < cost - 1e-6) { cost = c; best = i; }
  }
  return best;
}
// A trip with set flights keeps its nights: the new stop's nights come from the longest stays, and only at last from one
// whose hotel is booked. → what each gave, [[place, nights]]
function balance(at) {
  let over = nightsIn(B.stops) - B.total;
  const gave = new Map(), booked = B.stops.map((x) => !!B.hooks.hotelBooked?.(x.place));
  while (over > 0) {
    const from = B.stops.map((x, i) => [x.nights, i]).filter(([n, i]) => i !== at && n > 1).sort((x, y) => booked[x[1]] - booked[y[1]] || y[0] - x[0])[0];
    if (!from) { const take = Math.min(over, B.stops[at].nights - 1); B.stops[at].nights -= take; over -= take; break; }
    B.stops[from[1]].nights -= 1; over -= 1;
    gave.set(from[1], (gave.get(from[1]) || 0) + 1);
  }
  return [...gave].sort(([a], [b]) => a - b).map(([i, n]) => [B.stops[i].place, n]);
}
// What leaves the route with something booked at it is asked about first (hooks.askFirst). The assistant can change the
// route while the question stands, so the stop is looked for again on a yes; one that is gone or has other nights is left
function askFirst(i, what, go) {
  if (!B.hooks.askFirst) return go(i, []);
  const was = B.stops.map((x) => ({ ...x })), { id } = B.trip, { place } = was[i], nth = was.slice(0, i).filter((x) => x.place === place).length;
  B.hooks.askFirst({ place, nth, what }, (named = []) => {
    const at = B.on && B.trip.id === id ? stopNow(was, i, B.stops) : -1;
    if (at >= 0) return go(at, named);
    showError(`The route has changed since, so ${place} was left as it is.`);
  });
}
function removeStop(i, named = []) {
  const x = B.stops[i];
  B.named = [...B.named, ...named.map((b) => b.name)];
  change(() => {
    B.stops.splice(i, 1);
    // With set flights the nights go to the stop before
    const to = B.total != null && x.nights ? B.stops[Math.max(0, i - 1)] : null;
    if (to) { to.nights += x.nights; B.note = `${nightsTxt(x.nights)} from ${x.place} ${x.nights === 1 ? 'goes' : 'go'} to ${to.place}, which has ${to.nights} now.`; }
  }, null);
  // The button went with its stop: the keyboard goes on at the one that took its place
  if (document.activeElement === document.body) document.getElementById(`bs-name-${Math.min(i, B.stops.length - 1)}`)?.focus({ preventScroll: true });
  tellLater();
}
function move(i, by) {
  const j = i + by;
  if (!movable(i) || !movable(j)) return;
  change(() => { [B.stops[i], B.stops[j]] = [B.stops[j], B.stops[i]]; }, j);
}
function nights(i, by) {
  const put = (k, named = []) => { B.named = [...B.named, ...named.map((b) => b.name)]; change(() => { B.stops[k].nights = Math.max(0, Math.min(60, B.stops[k].nights + by)); }); };
  if (B.stops[i].nights + by === 0) askFirst(i, 'night', put); else put(i);
}
// The stops in between in the order that travels least, counting the way on to a set last stop. The order on the route
// stays when that is no shorter
function tidy() {
  const a = lo() || (B.stops.length ? 1 : 0), b = hi();
  if (b - a < 2) return;
  const put = [...B.stops.slice(0, a), ...shortestOrder(B.stops[a - 1] || null, B.stops.slice(a, b), B.stops[b] || null), ...B.stops.slice(b)];
  if (travelled(put) < travelled(B.stops) - 1e-6) change(() => { B.stops = put; }, null);
}
function undo() {
  const u = B.undo.at(-1);
  if (!u) return;
  B.undo = B.undo.slice(0, -1);
  B.note = ''; B.named = []; B.stops = u.stops; B.fixedEnds = !!B.trip.ticket && B.stops.length > 1; B.sel = u.sel; if (u.musts) B.musts = u.musts; B.saved = false;
  queueSave(); render();
}

const notSaved = (name, why) => `The last change to the route of "${name}" was not saved: ${why}`;
function queueSave() {
  if (!B.timer && !B.saving && !B.failed) B.from = B.known;      // the route as it was when the change was made
  clearTimeout(B.timer);
  B.timer = setTimeout(saveNow, 700);
}
function saveNow() { clearTimeout(B.timer); B.timer = 0; B.last = save(); }
async function save() {
  if (!B.stops.length) return;
  B.saving = true; B.sent = route(B.stops); render();
  const { id, name } = B.trip, n = ++B.n;
  // Every save carries the whole route, so a later one has the say; and what is said on the map is about the trip on it
  const newest = () => n === B.n && B.trip.id === id, here = () => ui.scope === `${id}|`;
  const stops = B.stops.map((x) => ({ place: x.place, nights: x.nights, ...(x.iata && /^[A-Z]{3}$/i.test(x.iata) ? { airport: x.iata } : {}), ...(has(x) ? { lat: x.lat, lon: x.lon } : {}), ...(x.island ? { island: true } : {}) }));
  try {
    const r = await call('update_trip', { trip_id: id, stops });
    // New with this route, in the server's words (seasonNote): a busy holiday the trip now runs into, or a season asked
    // for that it misses. Kept out of the trip view; it goes to the assistant with the route, the last save's only.
    const season = r?.structuredContent?.season || '';
    if (season) delete r.structuredContent.season;
    const last = newest(), names = B.named;
    if (last) { if (B.failed) showError(''); B.err = ''; B.failed = false; B.saved = !B.timer; B.trip = r.structuredContent?.trip || B.trip; }
    if (here()) { B.own = true; B.hooks.onSaved?.(r); B.own = false; B.from = B.known; }      // another trip opened meanwhile stays on the screen
    // A route already sent goes again when this save brings a line, and when the one sent carried a line this save no
    // longer does (the night taken back), so the assistant isn't left with a holiday the trip has moved out of
    if (B.trip.id === id) {
      B.season = season;
      // A move or a night less can take something booked off the route too: it is named, unless a question did that before.
      // With the map closed already it stands above the trip
      const gone = last ? offList(B.had, B.trip.bookings) : [], unsaid = gone.filter((b) => !names.includes(b.name)).map((b) => b.name).join('; ');
      if (!B.timer) B.named = [...names, ...gone.map((b) => b.name)];
      if (unsaid && !B.timer && B.on) B.note = [B.note, `Booked, and off your route now: ${unsaid}. Undo brings it back; if you are not going, cancel it where you booked.`].filter(Boolean).join(' ');
      else if (unsaid && !B.timer && here()) showError(`Booked, and off your route now: ${unsaid}. If you are not going, cancel it where you booked.`);
      if (!told && (season || gone.length || B.said)) tellRoute();
    }
  } catch (e) {
    const why = e.message || String(e);
    // Closed just now: the map opens again with the change on it. The traveller who has gone on is told which route it was
    if (newest() && here() && (B.on || Date.now() - B.left < 1e4)) { B.on = true; B.failed = true; showError(why); }
    else if (n === B.n || B.trip.id !== id) showError(notSaved(name, why));
  }
  if (newest()) B.saving = false;
  render();
}
let told = 0;
// B.said: the last route sent to the assistant carried a season line or something booked that left the route
function tellRoute() {
  told = 0;
  const { season } = B;
  const gone = offList(B.had, B.trip.bookings);
  B.season = ''; B.said = !!season || !!gone.length;
  tell(`the traveller changed the route of "${B.trip.name}" (${B.trip.id}) on the map: ${B.stops.map((x) => `${x.place} (${nightsTxt(x.nights)})`).join(' → ')}.${season ? ` ${season}` : ''}${offLine(gone)}`);
}
function tellLater() {
  clearTimeout(told);
  told = setTimeout(tellRoute, 2500);
}

// ---------------------------------------------------------------- the list beside the map
function legsOf(list) {
  const seen = {};
  return list.slice(1).map((b, i) => { const a = list[i], id = hopId(a, b); seen[id] = (seen[id] ?? -1) + 1; return { id, a, b, i, mode: modeOf(a, b, seen[id]), km: km(a, b) }; });
}

const waitLine = (text) => h('p', { class: 'small skel-line', role: 'status' }, h('span', { class: 'spark' }, icon(Sparkles)), text);
export function builderList() {
  const L = legsOf(B.stops), n = nightsIn(B.stops);
  const count = (m) => L.filter((l) => l.mode === m).length;
  const kinds = [[count('flight'), 'flight'], [count('train'), 'train'], [count('ferry'), 'ferry', 'ferries'], [count('road'), 'drive']].filter(([c]) => c).map(([c, one, many]) => plural(c, one, many));
  const diff = B.total != null ? n - B.total : 0;
  const rows = [];
  B.stops.forEach((x, i) => {
    rows.push(stopRow(x, i));
    if (L[i]) rows.push(legRow(L[i]));
  });
  return [   // never a null among them: replaceChildren would write it as the text "null"
    h('div', { class: 'bl-head' },
      h('h2', { text: 'Build your route' }),
      h('p', { class: 'meta', text: 'Tap a place on the map to add it where it fits best. Tap a stop to change its nights or its place in the route.' })),
    mustBox(),
    wishBox(),
    waiting.ideas ? waitLine('Your assistant is finding places; they appear on the map as pins.') : null,
    searchBox(),
    // The nights the flights leave stay in sight while the stops scroll by: that is where the nights are changed
    h('section', { class: 'bl-route', 'aria-label': 'Your stops' },
      h('div', { class: 'bl-top' }, h('div', { class: 'bl-sum', role: 'status' },
        h('b', { text: `${plural(B.stops.length, 'stop')} · ${nightsTxt(n)}` }), kinds.length ? h('span', { class: 'small', text: kinds.join(', ') }) : null,
        diff ? h('span', { class: 'small warn', text: diff > 0 ? `${nightsTxt(diff)} more than your flights allow` : `${nightsTxt(-diff)} still to place` } ) : null,
        h('span', { class: 'small bl-save', 'aria-live': 'polite' }, B.saving || B.timer ? [spin(), 'Saving'] : B.saved ? [icon(Check), 'Saved'] : null))),
      B.stops.length ? h('ol', { class: 'bl-rail' }, rows) : h('p', { class: 'meta empty', text: 'No stops yet. Tap a place on the map to start.' }),
      B.failed || B.err ? h('p', { class: 'note warn', text: B.failed ? 'Your last change is not saved yet. Done tries again.' : B.err }) : null,
      B.note ? h('p', { class: 'note', role: 'status', text: B.note }) : null,
      backWarning(),
      waiting.plan ? waitLine('Your assistant is planning; the route options appear here once saved.') : null,
      h('div', { class: 'acts bl-acts' },
        h('button', { class: 'primary', id: 'bl-done', onclick: done }, B.failed && B.saving ? [spin(), 'Saving…'] : [icon(Check), 'Done']),
        B.undo.length ? h('button', { class: 'ghost', onclick: undo }, icon(Undo2), 'Undo') : null,
        h('button', { onclick: askIdeas, disabled: !!waiting.ideas }, icon(Sparkles), waiting.ideas ? 'Finding places…' : 'Ask your assistant for places'),
        ...(B.hooks.extra?.() || []),
        hi() - (lo() || 1) >= 2 ? h('button', { class: 'ghost', onclick: tidy, title: 'Put the stops in between in the order that travels least' }, icon(Shuffle), 'Shortest order') : null)),
    pinCredits(),
  ].filter(Boolean);
}

// ---------------------------------------------------------------- must-sees: what to see first, the route after
// The traveller keeps the places they would not want to miss (the ones that fit their wishes come first), and the stops
// and nights follow from that: the kept places in the order that travels least, with more nights where there is more
// to do, inside the nights the flights leave.
function mustPool() {
  return B.places.filter((p) => has(p) && p.why && !B.stops.some((x) => same(x, p)) && reachable(p, B.stops, B.places));
}
// The kind of place picked in the filter (Beaches, Culture, the traveller's own "Waterfalls"), or every place when none is
const lc = (w) => String(w).toLowerCase();
const ofKind = (p) => !B.filter || (p.kinds || []).some((k) => lc(k) === lc(B.filter));
const NEAR_KM = 250;
function mustCandidates(pool = mustPool()) {
  // A trip to one part of a country (Scotland): what is near its stops comes before the rest of the country
  const at = B.trip?.area ? B.stops.filter((x) => x.nights > 0 && has(x)) : [], far = (p) => (at.length && !at.some((x) => km(x, p) <= NEAR_KM) ? 1 : 0);
  return pool.filter(ofKind).sort((a, b) => far(a) - far(b) || richness(b) - richness(a)).slice(0, 12);
}
function toggleMust(p) {
  if (B.musts.has(p.id)) B.musts.delete(p.id); else B.musts.add(p.id);
  render();
}
// The kinds worth a filter chip: two places or more, and not every place (that would narrow nothing); the one picked
// stays, to be put back. The kinds the traveller's wishes stand for come first ("Strände" is Beaches), then the usual
// order, so the row hardly moves as places come and go.
function kindsIn(pool) {
  const n = new Map(), label = new Map();
  for (const p of pool) for (const k of new Set((p.kinds || []).map(lc))) n.set(k, (n.get(k) || 0) + 1);
  for (const p of pool) for (const k of p.kinds || []) if (!label.has(lc(k))) label.set(lc(k), k);
  if (B.filter && !label.has(lc(B.filter))) label.set(lc(B.filter), B.filter);
  const wished = (B.wished || []).map(lc), rank = (k) => { const w = wished.indexOf(k), t = THINGS.findIndex((x) => lc(x) === k); return w >= 0 ? w : 100 + (t >= 0 ? t : 50); };
  return [...label.keys()].filter((k) => (B.filter && k === lc(B.filter)) || (n.get(k) >= 2 && n.get(k) < pool.length))
    .sort((a, b) => rank(a) - rank(b) || a.localeCompare(b)).map((k) => label.get(k));
}
function pickFilter(k) {
  B.filter = k;
  render();
}
const kindId = (k) => `kind-${k ? lc(k).replace(/[^a-z0-9]+/g, '-') : 'all'}`;   // an id, so focus stays on the chip when the list is drawn again
function kindFilter(pool) {
  const kinds = kindsIn(pool);
  if (kinds.length < 2 && !B.filter) return null;
  const was = document.querySelector('.bl-kinds')?.scrollLeft || 0;
  const row = h('div', { class: 'cfilter bl-kinds', role: 'group', 'aria-label': 'Show places for' },
    [[null, 'All'], ...kinds.map((k) => [k, k])].map(([k, label]) => h('button', { class: 'chip', id: kindId(k), 'data-kind': k ? lc(k) : 'all', 'aria-pressed': String(lc(B.filter ?? '') === lc(k ?? '')), onclick: () => pickFilter(k) }, label)));
  // The row is drawn again on every change: on touch, where it scrolls sideways (a computer wraps it), it stays scrolled
  // where it was, and the kind picked stays in view
  queueMicrotask(() => {
    if (!row.isConnected) return;
    row.scrollLeft = was;
    const on = row.querySelector('[aria-pressed="true"]'), r = row.getBoundingClientRect(), c = on?.getBoundingClientRect();
    if (c && (c.left < r.left || c.right > r.right)) row.scrollLeft += c.left < r.left ? c.left - r.left - 8 : c.right - r.right + 8;
  });
  return row;
}
function mustBox() {
  const pool = mustPool();
  // A kind with no place left (they became stops) lets go, so the list never stands empty behind a filter
  if (B.filter && !pool.some(ofKind)) B.filter = null;
  const list = mustCandidates(pool), kept = B.places.filter((p) => B.musts.has(p.id) && !B.stops.some((x) => same(x, p)));
  const shown = [...kept, ...list.filter((p) => !B.musts.has(p.id))];
  if (!shown.length) return null;
  return h('section', { class: 'bl-musts', 'aria-labelledby': 'musts-t' },
    h('b', { id: 'musts-t', text: 'What do you not want to miss?' }),
    h('p', { class: 'small', text: B.trip.interests?.length ? 'Places that fit what you want come first. Keep the ones you want, then build the route from them.' : 'Keep the places you want, then build the route from them.' }),
    kindFilter(pool),
    h('div', { class: 'chips', role: 'group', 'aria-label': 'Must-sees' },
      shown.map((p) => h('button', { class: 'chip', id: `must-${p.id}`, 'aria-pressed': String(B.musts.has(p.id)), title: p.why, onclick: () => toggleMust(p) }, p.name))),
    h('p', { class: 'small', id: 'musts-need', 'aria-live': 'polite', hidden: !kept.length, text: kept.length ? needText(kept) : '' }),
    h('div', { class: 'acts' }, h('button', { class: 'primary', id: 'musts-build', disabled: !kept.length, onclick: () => buildFromMusts(kept) },
      icon(MapPinPlus), !kept.length ? 'Keep a place to build from' : B.stops.length - (B.stops.length > 1 && B.stops.at(-1).nights === 0 ? 1 : 0) > 1 ? `Add ${plural(kept.length, 'place')} to my route` : `Build my route from ${plural(kept.length, 'place')}`)));   // a route that has stops keeps them
}
// How long the kept places take: said before any route, so the length of the trip follows from what is in it
function needText(kept) {
  const need = kept.reduce((n, p) => n + nightsFor(p), 0), have = nightsIn(B.stops), stays = B.stops.filter((x) => x.nights > 0);
  const said = `${plural(kept.length, 'place')} ${kept.length === 1 ? 'needs' : 'need'} about ${nightsTxt(need)} as ${kept.length === 1 ? 'a stop' : 'stops'}`;
  if (B.trip.lengthOpen && B.total == null) return `${said}. With ${stays.length === 1 ? `${nightsTxt(have)} in ${stays[0].place}` : `the ${nightsTxt(have)} on your route`}, that is a trip of about ${have + need + 1} days.`;
  return `${said}. Your trip has ${nightsTxt(have)}, and the stays are fitted into them.`;
}
function buildFromMusts(kept) {
  // The trip keeps its length, with flights or without: every stop needs a night of the nights there are, and the places
  // that fit the wishes best come first. A trip with no nights yet has no length to keep.
  const flights = B.total != null, have = nightsIn(B.stops);
  // A trip started without dates or a length (lengthOpen) has none to keep either: its nights follow from the places kept.
  const hold = flights || (!B.trip.lengthOpen && have >= (B.stops.length ? 1 : 0) + 1);
  const total = flights ? B.total : hold ? have : null;
  const room = total != null ? mustRoom(B.stops, total) : kept.length;
  const use = [...kept].sort((a, b) => richness(b) - richness(a)).slice(0, room);
  const nights = flights ? 'Your flights leave' : 'Your trip has';
  if (!use.length) { B.note = `${nights} no night to spare for another place.`; render(); return; }
  // a one-stop trip from flights flies home from where it landed: the order counts that way back
  change(() => { B.stops = routeFromMusts(withHome(B.stops, B.homeStop), use, total, flights); B.musts = new Set(); }, null);
  if (use.length < kept.length) { B.note = `${nights} nights for ${use.length} of the ${kept.length} places, so the ones that fit your wishes best are in.`; render(); }
  tellLater();
}

// A stop's first and last day, worked from the trip's start and the nights before it
const whenOf = (x, i) => {
  const from = addDay(B.trip.start, B.stops.slice(0, i).reduce((n, y) => n + (y.nights || 0), 0));
  return x.nights ? `${span(from, addDay(from, x.nights))} · ${nightsTxt(x.nights)}` : i === B.stops.length - 1 && i > 0 ? `Where the trip ends · ${day(from)}` : day(from);
};
const addDay = (iso, n) => new Date(Date.parse(`${iso}T00:00:00Z`) + n * 864e5).toISOString().slice(0, 10);
function stopRow(x, i) {
  const on = B.sel === i, fixed = !movable(i);
  const why = B.fixedEnds && (i === 0 || i === B.stops.length - 1) ? (i === 0 ? 'Your flight lands here' : 'Your flight home leaves here') : null;
  return h('li', { class: `bl-stop${on ? ' sel' : ''}`, 'data-bstop': i },
    h('button', { class: 'bl-name', id: `bs-name-${i}`, 'aria-pressed': String(on), onclick: () => { B.sel = on ? null : i; render(); focusStop(i); } },
      h('span', { class: 'badge-n', text: String(i + 1) }),
      h('span', { class: 'main' }, h('span', { class: 'place', text: x.place }), h('span', { class: 'sub', text: [why, B.trip.start ? whenOf(x, i) : x.nights ? nightsTxt(x.nights) : null].filter(Boolean).join(' · ') || 'Where the trip ends' }))),
    h('div', { class: 'stepper sm', role: 'group', 'aria-label': `Nights in ${x.place}` },
      h('button', { class: 'icon', id: `bs-less-${i}`, 'aria-label': `One night fewer in ${x.place}`, disabled: x.nights === 0, onclick: () => nights(i, -1) }, icon(Minus)),
      h('span', { class: 'val', text: String(x.nights) }),
      h('button', { class: 'icon', id: `bs-more-${i}`, 'aria-label': `One night more in ${x.place}`, disabled: x.nights >= 60, onclick: () => nights(i, 1) }, icon(Plus))),
    on ? h('div', { class: 'bl-tools' },
      h('button', { class: 'ghost', id: 'bs-up', disabled: fixed || !movable(i - 1), onclick: () => move(i, -1) }, icon(ArrowUp), 'Earlier'),
      h('button', { class: 'ghost', id: 'bs-down', disabled: fixed || !movable(i + 1), onclick: () => move(i, 1) }, icon(ArrowDown), 'Later'),
      h('button', { class: 'ghost danger', id: 'bs-remove', disabled: fixed || B.stops.length < 2, onclick: () => askFirst(i, 'stop', removeStop) }, icon(X), 'Remove')) : null);
}
// The way back to the airport falls on the morning of the flight home: say so when it is long
function backWarning() {
  const n = B.stops.length, last = B.stops[n - 1], d = B.trip.ticket && n >= 2 ? wayBack(B.stops[n - 2], last, 0) : null, by = d == null ? null : modeOf(B.stops[n - 2], last);
  // by sea at any distance: a ferry runs a few times a day and not in every weather
  if (d == null || by === 'flight' || (by !== 'ferry' && d < 150)) return null;
  return h('p', { class: 'note warn', role: 'status', text: `The way back to ${last.place} is about ${d < 10 ? Math.max(1, Math.round(d)) : Math.round(d / 10) * 10} km${by === 'ferry' ? ' by sea' : ''}, on the morning of your flight home.` });
}
// The kilometres are in a straight line: near enough in the air and at sea, far off on a road or a railway
function legRow(l) {
  return h('li', { class: `bl-leg m-${l.mode}`, 'aria-label': `${MODE_WORD[l.mode]} from ${l.a.place} to ${l.b.place}` },
    icon(MODE_IC[l.mode]), h('span', { text: `${l.mode === 'flight' ? 'Flight' : l.mode === 'ferry' ? 'Ferry' : l.mode === 'train' ? 'Train' : 'Road'}${l.km != null && ['flight', 'ferry'].includes(l.mode) ? ` · ${l.km.toLocaleString('en-GB')} km` : ''}` }));
}

// A place that isn't a pin: typed, found among the pins or the cities with airports
let findT = 0;
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !e.defaultPrevented && B.on && B.card && !B.card.hidden && !document.querySelector('#overlay > :not(.closing) [role="dialog"]')) { e.preventDefault(); B.shut?.(false); } });
// Tell Claude what the traveller has in mind; the places it saves show up as pins next to the ones to tap
function wishBox() {
  const send = (e) => {
    e.preventDefault();
    const v = document.getElementById('bl-wish')?.value || '';
    if (!v.trim() || waiting.ideas) return;
    B.wish = '';
    Promise.resolve(askIdeas(v)).then((ok) => { if (ok === false) { B.wish = v; render(); } });
  };
  return h('form', { class: 'bl-wish', onsubmit: send },
    h('label', { class: 'field-ic' }, icon(Sparkles),
      h('input', { id: 'bl-wish', type: 'text', placeholder: 'Or tell your assistant what you have in mind', autocomplete: 'off', enterkeyhint: 'send', maxlength: 400, value: B.wish || '', 'aria-label': 'Tell your assistant what you have in mind',
        oninput: (e) => { B.wish = e.target.value; } })),
    h('button', { class: 'primary', type: 'submit', disabled: !!waiting.ideas }, 'Ask'));
}

function found() {
  const q = B.q.trim().toLowerCase();
  if (!q) return [];
  const pins = B.places.filter((p) => p.name.toLowerCase().includes(q)).slice(0, 4);
  // Towns in the trip's own countries first: "Chan" on a trip to Greece is Chania, not Changsha
  const here = (a) => B.countries.includes(a.country);
  const more = B.found.filter((a) => !pins.some((p) => p.iata === a.code && p.name === a.city)).sort((a, b) => here(b) - here(a)).slice(0, 5 - pins.length);
  return [...pins.map((p) => ({ label: p.name, sub: p.region || p.why || '', go: () => addPlace(p) })),
    ...more.map((a) => ({ label: a.city, sub: `${a.country} · ${a.code}`, go: () => addPlace({ name: a.city, lat: a.lat, lon: a.lon, iata: a.code, region: a.country, travel: a.travel }) }))];
}
function foundList() {
  const q = B.q.trim(), list = found();
  if (list.length) return h('ul', { class: 'bl-found', role: 'listbox' }, list.map((x) => h('li', {}, h('button', { class: 'row', role: 'option', onclick: () => pickFound(x) },
    icon(MapPinPlus), h('span', { class: 'main' }, h('span', { class: 'place', text: x.label }), h('span', { class: 'sub', text: x.sub }))))));
  // Only the pins and towns with an airport are known here; any other place the assistant can put on the map
  return q && B.looked === q ? h('p', { class: 'small bl-none', role: 'status' }, `No pin or airport town called "${q}". `,
    h('button', { class: 'link', disabled: !!waiting.ideas, onclick: () => askPlace(q) }, waiting.ideas ? 'Your assistant is looking for it' : 'Ask your assistant to put it on the map')) : null;
}
// While a name is typed only what is under the box is drawn: a new box would break off what the keyboard is composing
// (accents, Korean, Japanese)
function showFound() {
  const box = document.querySelector('.bl-search');
  box?.querySelector('.bl-found, .bl-none')?.remove();
  box?.append(...[foundList()].filter(Boolean));
}
function searchBox() {
  return h('div', { class: 'bl-search' },
    h('label', { class: 'field-ic' }, icon(Search),
      h('input', { id: 'bl-q', type: 'search', placeholder: 'Add a place by name', autocomplete: 'off', value: B.q, 'aria-label': 'Add a place by name',
        oninput: (e) => { B.q = e.target.value; clearTimeout(findT); findT = setTimeout(find, 300); showFound(); },
        onkeydown: (e) => { const first = isEnter(e) && found()[0]; if (first) { e.preventDefault(); pickFound(first); } } })),
    foundList());
}
function pickFound(x) { B.q = ''; B.found = []; x.go(); }
async function find() {
  const q = B.q.trim();
  if (q.length < 2) { B.found = []; B.looked = null; showFound(); return; }
  try { const r = await call('find_airports', { query: q, limit: 20 }); if (B.q.trim() === q) { B.found = (r.structuredContent?.airports || []).map((a) => ({ ...a, travel: r._meta?.travel?.[a.code] })); B.looked = q; showFound(); } }
  catch { /* the pins still match */ }
}

// One place by name: it comes back as a pin, and the search box, left as it is, then offers it
function askPlace(name) {
  const before = B.places.length, where = B.countries.length ? ` in ${listed(B.countries)}` : '';
  return ask('ideas', `Put "${name.slice(0, 80)}"${where} on the map of my Got a Plan trip "${B.trip.name}" (trip_id "${B.trip.id}"): save it with save_route_ideas, with its lat and lon, nearest airport, island true for an island and a short why, so it shows as a pin I can tap. Don't change the route itself. If there is no such place there, say so.`,
    { answer: false, poll: () => loadPlaces(true), done: () => B.places.length > before, tries: 40 });
}
function askIdeas(wishText = '') {
  if (typeof wishText !== 'string') wishText = '';   // a handler passed straight to onclick hands over the click event
  const before = B.places.length;
  const where = B.countries.length ? ` in ${listed(B.countries)}` : '';
  const route = B.stops.map((x) => x.place).join(' → ');
  const said = wishText.trim().slice(0, 400);
  const t = B.trip, taste = `${t.style === 'base' ? ' I want to stay in one place, so places for day trips from one base.' : t.style === 'around' ? ' I want to travel around.' : ''}${t.interests?.length ? ` What I want to do: ${t.interests.join(', ')}; suggest places for that.` : ''}`;
  const kind = B.filter ? ` On the map I'm looking at ${lc(B.filter)} right now; suggest places for that.` : '';
  const wish = taste + kind + (said ? ` What I have in mind right now: "${said}".` : '') + (B.trip.wishes ? ` Earlier wishes: "${B.trip.wishes}".` : '');
  return ask('ideas', `Suggest 8 to 12 places worth a stop on my Got a Plan trip "${B.trip.name}" (trip_id "${B.trip.id}")${where}, for ${whoGoes(B.trip)}, beyond the big cities: the route so far is ${route}.${wish} Save them with save_route_ideas, each with its lat and lon, nearest airport, island true for islands and a short why, so they show as pins on the map I'm building the route on. Keep them within reach of the route without a flight where you can, no far-off islands or distant regions. Don't change the route itself; I'll tap the ones I want.`,
    { answer: false, poll: () => loadPlaces(true), done: () => B.places.length > before, tries: 40 });
}

// ---------------------------------------------------------------- the map
export function builderMapEl() {
  if (B.el) return B.el;
  B.wrap = h('div', { class: 'stage-map bm-wrap' });
  const btn = (ic, label, fn) => h('button', { class: 'stage-btn icon', title: label, 'aria-label': label, onclick: fn }, icon(ic));
  B.tip = h('div', { class: 'bm-tip', 'aria-live': 'polite' });
  B.el = h('aside', { class: 'aside-map stage bm', 'aria-label': 'Map to build the route on' }, B.wrap,
    h('div', { class: 'stage-ctl' }, btn(ZoomIn, 'Zoom in', () => zoom(0.7)), btn(ZoomOut, 'Zoom out', () => zoom(1.4)), btn(Expand, 'Whole map', () => fit(true))),
    B.tip, B.card = h('div', { class: 'bm-card', hidden: true, role: 'dialog', 'aria-label': 'About this place' }));
  B.card.addEventListener('click', (e) => e.stopPropagation());
  wireGestures();
  window.addEventListener('resize', () => { if (B.on && B.vb) apply(fitAspect(B.vb, B.el)); });
  return B.el;
}

export function updateBuilderMap() {
  builderMapEl();
  if (!B.M) { B.wrap.replaceChildren(h('div', { class: 'bm-load' }, spin(), B.loading ? 'Loading the map' : '')); B.svg = null; return; }
  if (!B.svg || B.mapKey !== `${B.M.trip}|${B.M.w}|${B.M.k}`) build();
  layers();
  card();
  if (!B.vb || !B.vb.w) fit(false);
  else apply(B.vb);
  tip();
}

function build() {
  const M = B.M;
  B.mapKey = `${M.trip}|${M.w}|${M.k}`;
  const svg = s('svg', { class: 'map stage-svg', viewBox: `0 0 ${M.w} ${M.h}`, preserveAspectRatio: 'xMidYMid slice', role: 'application', 'aria-label': 'Map: tap a place to add it to the route' });
  const defs = s('defs');
  const sea = s('radialGradient', { id: 'bm-sea', cx: '50%', cy: '45%', r: '70%' });
  sea.append(s('stop', { offset: 0, class: 'sea-0' }), s('stop', { offset: 1, class: 'sea-1' }));
  const sh = s('filter', { id: 'bm-sh', x: '-5%', y: '-5%', width: '110%', height: '110%' });
  sh.append(s('feDropShadow', { dx: 0, dy: 2, stdDeviation: 3, 'flood-opacity': 0.2 }));
  defs.append(sea, sh);
  for (const r of [12, 16]) { const cp = s('clipPath', { id: `bm-c${r}` }); cp.append(s('circle', { r })); defs.append(cp); }   // round photos for the pins
  const W = M.w, H = M.h;
  svg.append(defs, s('rect', { class: 'sea', x: -W, y: -H, width: W * 3, height: H * 3, fill: 'url(#bm-sea)' }),
    s('path', { class: 'land', d: M.land, filter: 'url(#bm-sh)' }), s('path', { class: 'borders', d: M.borders || '' }));
  B.gLegs = s('g', { class: 'routes' }); B.gCands = s('g', { class: 'cands' }); B.gStops = s('g', { class: 'pins' });
  svg.append(B.gLegs, B.gCands, B.gStops);
  B.svg = svg;
  B.wrap.replaceChildren(svg);
}

const pt = (p) => project(B.M, p.lat, p.lon);
// Flights as arcs, the way route maps draw them; ferries and roads straight
function ctrl(a, b) {
  const dx = b[0] - a[0], dy = b[1] - a[1], len = Math.hypot(dx, dy) || 1, k = Math.min(60, len * 0.22);
  return [(a[0] + b[0]) / 2 - (dy / len) * k, (a[1] + b[1]) / 2 + (dx / len) * k];
}
function arc(a, b, mode) {
  if (mode !== 'flight') return `M${a[0]},${a[1]} L${b[0]},${b[1]}`;
  const c = ctrl(a, b);
  return `M${a[0]},${a[1]} Q${c[0]},${c[1]} ${b[0]},${b[1]}`;
}
// The middle of a leg, where its plane, boat or car sits
function midOf(a, b, mode) {
  if (mode !== 'flight') return [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
  const c = ctrl(a, b);
  return [(a[0] + 2 * c[0] + b[0]) / 4, (a[1] + 2 * c[1] + b[1]) / 4];
}

function layers() {
  const anim = !reduced();
  // legs: new ones draw in, each with what it is in the middle
  const L = legsOf(B.stops).filter((l) => has(l.a) && has(l.b));
  const legEls = [];
  const fresh = new Set();
  for (const l of L) {
    const a = pt(l.a), b = pt(l.b);
    if (Math.hypot(b[0] - a[0], b[1] - a[1]) < 0.5) continue;
    const d = arc(a, b, l.mode), isNew = anim && !B.drawn.has(l.id);
    fresh.add(l.id);
    const g = s('g', { class: `bleg m-${l.mode}${isNew ? ' new' : ''}${B.sel === l.i || B.sel === l.i + 1 ? ' near' : ''}` });
    g.append(s('path', { class: 'route-halo', d }), s('path', { class: `route ${l.mode === 'flight' ? 'flight' : 'ground'}`, d, pathLength: 100 }));
    const [mx, my] = midOf(a, b, l.mode);
    const badge = s('g', { class: 'leg-badge', transform: `translate(${mx.toFixed(1)},${my.toFixed(1)})` });
    const inner = s('g', { class: 'pz' });
    inner.append(s('circle', { r: 9 }));
    const ic = icon(MODE_IC[l.mode]);
    ic.setAttribute('x', -5.5); ic.setAttribute('y', -5.5); ic.setAttribute('width', 11); ic.setAttribute('height', 11);
    const turn = s('g', l.mode === 'flight' ? { transform: 'rotate(45)' } : {});
    turn.append(ic);
    inner.append(turn, s('title', {}, `${MODE_WORD[l.mode]} · ${l.a.place} → ${l.b.place}`));
    badge.append(inner);
    g.append(badge);
    legEls.push(g);
  }
  B.drawn = fresh;
  B.gLegs.replaceChildren(...legEls);

  // the places to tap: not the ones already on the route
  // sights go under the cities beside them, so a pin on top of another is always the bigger place
  // with a kind picked in the must-sees, the other places fade back and go under the ones of that kind (a kept one stays)
  const off = (p) => !!B.filter && !ofKind(p) && !B.musts.has(p.id) && B.peek?.id !== p.id;
  const cands = B.places.filter((p) => has(p) && !B.stops.some((x) => same(x, p))).sort((a, b) => off(b) - off(a) || (b.kind === 'sight') - (a.kind === 'sight'));
  B.gCands.replaceChildren(...cands.map((p) => {
    const [x, y] = pt(p);
    const g = s('g', { class: `cand from-${p.from || 'airport'}${p.fit?.length ? ' fit' : ''}${B.musts.has(p.id) ? ' must' : ''}${off(p) ? ' off' : ''}`, transform: `translate(${x.toFixed(1)},${y.toFixed(1)})`, tabindex: 0, role: 'button', 'aria-label': p.why ? `${p.name}: about this place` : `Add ${p.name}` });
    const inner = s('g', { class: 'pz' });
    // A place with a photo shows it round on the pin; the others are a dot, smaller for sights
    const r = p.thumb ? (p.kind === 'sight' ? 12 : 16) : p.kind === 'sight' ? 5 : 6.5;
    inner.append(s('circle', { class: 'hit', r: Math.max(12, r + 3) }), s('circle', { class: 'dot', r }));
    const plus = () => s('path', { class: 'plus', d: 'M-3,0 H3 M0,-3 V3' });
    if (p.thumb) {
      const img = s('image', { class: 'ph', href: p.thumb, x: -r, y: -r, width: 2 * r, height: 2 * r, 'clip-path': `url(#bm-c${r})`, preserveAspectRatio: 'xMidYMid slice' }), ring = s('circle', { class: 'ring', r });
      // Where the photo does not load (a host that blocks the address), the pin is the plain dot again
      img.addEventListener('error', () => { img.remove(); ring.replaceWith(plus()); });
      inner.append(img, ring);
    } else inner.append(plus());
    inner.append(s('text', { class: 'label', x: r + 4, y: 4 }, p.name), s('title', {}, `${p.why ? `${p.name}: ${p.why}` : `Add ${p.name}`}${p.thumb && p.credit ? `\n${creditText(p.credit)}` : ''}`));
    g.append(inner);
    const pick = (viaKey) => { if (p.why) { B.peek = p; cardFrom = g; g.classList.remove('off'); card(viaKey); } else addPlace(p); };
    g.addEventListener('click', (e) => { if (dragged) return; e.stopPropagation(); pick(false); });
    g.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); pick(true); } });
    g.addEventListener('mouseenter', () => { B.hover = p; tip(); });
    g.addEventListener('mouseleave', () => { B.hover = null; tip(); });
    return g;
  }));

  // the stops, numbered; one pin for a place the route comes back to
  const seen = new Map(), pins = [];
  B.stops.forEach((x, i) => {
    if (!has(x)) return;
    const [px, py] = pt(x), k = `${px.toFixed(0)},${py.toFixed(0)}`;
    if (seen.has(k)) { seen.get(k).nums.push(i + 1); return; }
    const rec = { x, i, px, py, nums: [i + 1] };
    seen.set(k, rec); pins.push(rec);
  });
  const shown = new Set();
  B.gStops.replaceChildren(...pins.sort((a, b) => (a.i === B.sel) - (b.i === B.sel)).map(({ x, i, px, py, nums }) => {
    const on = nums.includes((B.sel ?? -9) + 1), isNew = anim && !B.dropped.has(x.place);
    shown.add(x.place);
    const g = s('g', { class: `pin bstop${on ? ' sel' : ''}${isNew ? ' new' : ''}`, transform: `translate(${px.toFixed(1)},${py.toFixed(1)})`, tabindex: 0, role: 'button', 'data-bstop': i, 'aria-label': `Stop ${nums.join(' and ')}: ${x.place}` });
    const inner = s('g', { class: 'pz' });
    inner.append(s('circle', { class: 'pulse', r: 12 }), s('circle', { class: 'dot', r: 12 }), s('text', { class: 'num', 'text-anchor': 'middle', dy: '0.35em' }, nums.join('·')),
      s('text', { class: 'label', x: 18, y: -1 }, x.place), s('text', { class: 'label sub', x: 18, y: 13 }, x.nights ? nightsTxt(x.nights) : 'end'));
    g.append(inner);
    const choose = () => { B.sel = B.sel === i ? null : i; render(); document.querySelector(`.bl-stop[data-bstop="${i}"]`)?.scrollIntoView?.({ block: 'nearest', behavior: reduced() ? 'auto' : 'smooth' }); };
    g.addEventListener('click', (e) => { if (dragged) return; e.stopPropagation(); choose(); });
    g.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); choose(); } });
    return g;
  }));
  B.dropped = shown;
  labels();
}

// Names show where there's room for them: a pin's name hides when another pin is close by on screen
function labels() {
  if (!B.svg || !B.vb) return;
  const k = B.vb.w / (B.el.getBoundingClientRect().width || 1);
  const all = [...B.gStops.children, ...B.gCands.children].map((g) => {
    if (!g._xy) { const m = /translate\(([-\d.]+),([-\d.]+)\)/.exec(g.getAttribute('transform')); g._xy = [Number(m[1]), Number(m[2])]; }
    return { g, x: g._xy[0] / k, y: g._xy[1] / k, stop: g.classList.contains('bstop') };
  });
  const placed = [];
  for (const p of all) {
    if (p.g.classList.contains('off')) { p.g.classList.add('nolabel'); continue; }   // a faded pin gives its name's room to the others
    const free = placed.every((q) => Math.abs(q.x - p.x) > 90 || Math.abs(q.y - p.y) > (p.stop || q.stop ? 30 : 18) || p.x < q.x - 12);
    p.g.classList.toggle('nolabel', !free && !p.g.classList.contains('sel'));
    if (free || p.stop) placed.push(p);
  }
}

// A place's card: a picture, why it is worth the trip, what to do there, and the button that puts it on the route.
// The picture is the place's real photo (ui/photo.js); a place with none has a plain tile.
let shownCard = null, cardFrom = null;
function card(focus) {
  if (!B.card) return;
  const p = B.peek && !B.stops.some((x) => same(x, B.peek)) ? B.peek : null;
  if (!p) B.peek = null;
  if (p === shownCard) return;                      // a save or a redraw leaves an open card alone
  shownCard = p;
  clearTimeout(B.cardTimer);
  if (!p) {
    // leaves the way it came, faster
    B.card.classList.add('out');
    B.cardTimer = setTimeout(() => { if (!shownCard) { B.card.hidden = true; B.card.classList.remove('out'); } }, reduced() ? 120 : 200);
    if (focus && cardFrom?.isConnected) cardFrom.focus?.();
    return;
  }
  B.card.classList.remove('out');
  B.card.hidden = false;
  const shut = (back) => { B.peek = null; card(back); };
  const add = () => { B.peek = null; addPlace(p); };
  const addBtn = h('button', { class: 'pc-add', onclick: add }, icon(Plus), `Add ${p.name} to my route`);
  const had = !!p.photo;                            // a photo that arrives while the card is open brings its credit
  B.card.setAttribute('aria-label', p.name);
  B.card.onkeydown = (e) => { if (e.key === 'Escape') { e.stopPropagation(); shut(true); } };
  B.shut = shut;       // Escape closes it from the rest of the planner too
  B.card.replaceChildren(
    h('div', { class: 'pc-art' }, picture({ ...p, kind: 'place' }, { onPhoto: (ph) => { if (!had && ph.credit && B.card.querySelector('.pc-body') && shownCard === p && !B.card.querySelector('.pc-credit')) B.card.querySelector('.pc-body').append(creditEl(ph.credit)); } }),
      h('button', { class: 'pc-x', 'aria-label': 'Close', onclick: () => shut(true) }, icon(X))),
    h('div', { class: 'pc-body' },
      h('div', { class: 'pc-name' }, p.name, p.region ? h('span', {}, p.region) : null),
      p.fit?.length ? h('p', { class: 'pc-fit small', text: `Fits what you want: ${p.fit.join(', ')}` }) : null,
      h('p', { class: 'pc-why' }, p.why),
      p.do?.length ? h('ul', { class: 'pc-do' }, ...p.do.map((d) => h('li', {}, d))) : null,
      addBtn,
      p.photo && p.credit ? creditEl(p.credit) : null));
  if (focus) addBtn.focus({ preventScroll: true });
}

function tip() {
  if (!B.tip) return;
  const p = B.hover;
  const text = p ? (p.why ? `${p.name} · ${p.why}` : `Tap to add ${p.name}`)
    : B.stops.length ? `${plural(B.places.filter((x) => !B.stops.some((y) => same(y, x))).length, 'place')} to add · tap a pin` : 'Tap a place to start your route';
  B.tip.textContent = text;
}

// ---- the camera: fit, zoom, drag
function fullBox(all) {
  const list = [...B.stops.filter(has), ...(all === true ? B.places.filter(has) : all || B.stops.length < 2 ? nearPins(B.places, B.stops) : [])].map(pt);
  if (!list.length) return { x: 0, y: 0, w: B.M.w, h: B.M.h };
  const xs = list.map((p) => p[0]), ys = list.map((p) => p[1]);
  const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
  const w = Math.max(x1 - x0, B.M.w * 0.25) * 1.3, hh = Math.max(y1 - y0, B.M.h * 0.25) * 1.3;
  return { x: (x0 + x1) / 2 - w / 2, y: (y0 + y1) / 2 - hh / 2, w, h: hh };
}
function fit(all) { apply(fitAspect(fullBox(all ?? true), B.el)); }
function apply(v) {
  B.vb = v;
  if (!B.svg) return;
  B.svg.setAttribute('viewBox', `${v.x.toFixed(2)} ${v.y.toFixed(2)} ${v.w.toFixed(2)} ${v.h.toFixed(2)}`);
  const cw = B.el.getBoundingClientRect().width || 1;
  B.svg.style.setProperty('--k', (v.w / cw).toFixed(4));
  labels();
}
function zoom(f, cx, cy) {
  if (!B.vb) return;
  const v = B.vb, maxW = B.M.w * 2.5, minW = B.M.w * 0.04;
  const w = Math.max(minW, Math.min(maxW, v.w * f)), r = w / v.w;
  const ox = cx ?? v.x + v.w / 2, oy = cy ?? v.y + v.h / 2;
  apply({ x: ox - (ox - v.x) * r, y: oy - (oy - v.y) * r, w, h: v.h * r });
}
let dragged = false;
function wireGestures() {
  const P = new Map();
  let start = null, glide = 0;
  const v = tracker();
  const stopGlide = () => { cancelAnimationFrame(glide); glide = 0; };
  // Let go while moving, and the map carries on and slows as a scrolled page does (the same deceleration as project())
  const coast = ({ x: vx, y: vy }) => {
    if (reduced() || Math.hypot(vx, vy) < 120 || !B.vb) return;
    let last = performance.now();
    const step = (now) => {
      const dt = Math.min(64, now - last); last = now;
      const r = B.el.getBoundingClientRect(), k = B.vb.w / (r.width || 1);
      apply({ ...B.vb, x: B.vb.x - (vx * dt / 1000) * k, y: B.vb.y - (vy * dt / 1000) * k });
      const f = 0.998 ** dt; vx *= f; vy *= f;
      glide = Math.hypot(vx, vy) > 12 ? requestAnimationFrame(step) : 0;
    };
    glide = requestAnimationFrame(step);
  };
  const toMap = (e) => { const r = B.el.getBoundingClientRect(); return [B.vb.x + ((e.clientX - r.left) / r.width) * B.vb.w, B.vb.y + ((e.clientY - r.top) / r.height) * B.vb.h]; };
  B.wrap.addEventListener('pointerdown', (e) => {
    if (!B.vb) return;
    const gliding = !!glide;
    stopGlide();                                     // a finger on a moving map stops it there
    v.reset(); v.add(e);
    P.set(e.pointerId, { x: e.clientX, y: e.clientY });
    start = { vb: { ...B.vb }, pts: new Map([...P].map(([k, v]) => [k, { ...v }])) };
    dragged = gliding;                               // caught: it follows the finger from there, and is no tap on what is under it
    if (gliding) B.wrap.setPointerCapture?.(e.pointerId);
  });
  B.wrap.addEventListener('pointermove', (e) => {
    if (!P.has(e.pointerId) || !start) return;
    P.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (P.size === 1) v.add(e);
    const r = B.el.getBoundingClientRect(), k = start.vb.w / (r.width || 1);
    const [a, b] = [...P.values()], [a0, b0] = [...start.pts.values()];
    if (P.size === 1 && a0) {
      const dx = a.x - a0.x, dy = a.y - a0.y;
      if (!dragged && Math.hypot(dx, dy) < 6) return;
      if (!dragged) B.wrap.setPointerCapture?.(e.pointerId);
      dragged = true;
      apply({ ...start.vb, x: start.vb.x - dx * k, y: start.vb.y - dy * k });
    } else if (P.size === 2 && a0 && b0) {
      dragged = true;
      const f = Math.hypot(a0.x - b0.x, a0.y - b0.y) / (Math.hypot(a.x - b.x, a.y - b.y) || 1);
      B.vb = start.vb; zoom(f, ...toMap({ clientX: (a0.x + b0.x) / 2, clientY: (a0.y + b0.y) / 2 }));
    }
  });
  const up = (e) => {
    const was = P.size, moved = dragged;
    P.delete(e.pointerId);
    if (!P.size) { start = null; setTimeout(() => { dragged = false; }, 0); if (was === 1 && moved && e.type === 'pointerup') coast(v.velocity(e.timeStamp)); }
    else { v.reset(); start = { vb: { ...B.vb }, pts: new Map([...P].map(([k, v]) => [k, { ...v }])) }; }
  };
  B.wrap.addEventListener('pointerup', up);
  B.wrap.addEventListener('pointercancel', up);
  B.wrap.addEventListener('wheel', (e) => { if (!B.vb) return; e.preventDefault(); stopGlide(); zoom(e.deltaY > 0 ? 1.15 : 0.87, ...toMap(e)); }, { passive: false });
  B.wrap.addEventListener('click', () => { if (dragged) return; if (B.peek) { B.peek = null; card(false); } if (B.sel != null) { B.sel = null; render(); } });
}
function focusStop(i) {
  const x = B.stops[i];
  if (!x || !has(x) || !B.vb) return;
  const [px, py] = pt(x), v = B.vb;
  if (px < v.x + v.w * 0.1 || px > v.x + v.w * 0.9 || py < v.y + v.h * 0.1 || py > v.y + v.h * 0.9) apply({ ...v, x: px - v.w / 2, y: py - v.h / 2 });
}
