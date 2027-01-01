// The route map as a stage, full screen: it stays on screen while the traveller moves along the route, and its camera
// flies to whatever they pick (a stop and its neighbours, or both ends of a leg). On opening, the route draws itself
// leg by leg and the stops drop in; waves move on the sea and cloud shadows drift over the land. "Play your trip"
// flies from stop to stop in travel order with a postcard caption, the way you'd daydream over a map.
// A stop that is picked is shown as the city it is, on its own streets, and the days planned there sit along the bottom:
// a tap on one shows its places in order and the way between them (the real map only, ui/live.js).
// The map is built once per trip and state; renders only change classes and move the camera, so nothing restarts.
import { Plane, Ship, Car, Footprints, Bus, TrainFront, CarTaxiFront, Play, Pause, Expand, Maximize2, Minimize2, EyeOff, Map as MapIcon } from 'lucide';
import { lay, render } from './core.js';
import { h, s, icon, span, nightsTxt, day } from './dom.js';
import { chosenWord, legNoun } from './rides.js';
import { picture, creditEl } from './photo.js';
import { spring, project, tracker } from './motion.js';
import { createLive } from './live.js';
import { tripBar, setBar } from './tripbar.js';
import { seek, settle, look } from './follow.js';
import { flightTimes, hhmmOf, clock24 } from './flightline.js';

const S = { el: null, wrap: null, svg: null, key: '', vb: null, raf: 0, M: null, V: null, o: null, playing: 0, cap: null, mover: null, live: null, liveOn: false, liveDead: false, away: false, flown: new Set(), runs: 0, byDay: false };
// A ferry or road leg moves as the ride chosen for it: a bus, a train, a boat
const RIDE = { ferry: Ship, speedboat: Ship, bus: Bus, minivan: Bus, combined: Bus, train: TrainFront, taxi: CarTaxiFront, drive: Car, walk: Footprints, flight: Plane };
const rideOf = (l) => (l.mode !== 'flight' && l.chosen?.ride) || l.mode;
const reduced = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
const HOLD = 2500;                                          // ms the drawn map waits for the real one before it draws the route itself, so it is drawn only once (--hold in planner.css)
const ease = (t) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2);

// The persistent element: the map, the caption and the two buttons
export function stageEl() {
  if (S.el) return S.el;
  S.cap = h('div', { class: 'stage-cap', hidden: true, 'aria-live': 'polite' });
  S.play = h('button', { class: 'stage-btn', title: 'Play your trip', 'aria-label': 'Play your trip', onclick: () => (S.playing ? stopPlay() : inDays() ? playDays() : playTrip()) }, icon(Play), h('span', { text: 'Play your trip' }));
  S.fit = h('button', { class: 'stage-btn icon', title: 'Whole route', 'aria-label': 'Show the whole route', onclick: () => { stopPlay(); if (S.o?.day) S.o.onDay?.(null, { played: true }); camFull(); } }, icon(Expand));
  // The map's size: larger (the page gives way to it) and back, hide it and bring it back, at what is being read by then
  S.big = h('button', { class: 'stage-btn icon', onclick: () => { lay.map = lay.map === 'large' ? 'normal' : 'large'; render(); } });
  S.hide = h('button', { class: 'stage-btn icon stage-hide', title: 'Hide the map', 'aria-label': 'Hide the map', onclick: () => { stopPlay(); lay.map = 'hidden'; render(); S.show.focus(); } }, icon(EyeOff));
  S.show = h('button', { class: 'stage-btn stage-show', onclick: () => { lay.map = 'normal'; render(); S.hide.focus(); look(true); } }, icon(MapIcon), h('span', { text: 'Show map' }));
  S.wrap = h('div', { class: 'stage-map' });
  S.liveEl = h('div', { class: 'stage-live' });
  S.days = h('div', { class: 'stage-days', role: 'group', 'aria-label': 'Days on the map', hidden: true });
  S.rose = h('div', { class: 'stage-rose', 'aria-hidden': 'true' }, rose());
  S.bar = tripBar({ seek: (point) => { stopPlay(); seek(point); }, settle: (day) => { stopPlay(); settle(day); } });
  S.el = h('aside', { class: 'aside-map stage' }, S.wrap, S.liveEl, h('div', { class: 'stage-ctl' }, S.rose, S.play, S.fit, S.big, S.hide, S.show), S.days, S.bar, S.cap);
  gestures(S.wrap);
  window.addEventListener('resize', () => { if (S.svg && S.target && !G.touched) flyTo(S.target, 0); });
  return S.el;
}

// o: { V, M, sel, settled(l), onPick(sel), onHover(stop, on, leg), ghosts?: [{ id, name, points }], onGhost?(id) }
// ghosts are the other route options, drawn faint under the route; a tap on one shows it instead
// still: the map in the chat card, for looking only: no buttons, no gestures, and the camera on the picked stop's places;
// foot(): how much of it the card's name and stops cover, from below
// days: the picked stop's days to choose from, [{ date, top, text, name }]; day: the one shown; way: its places in order,
// [lon, lat]; onDay(date or null); onPlace(name): a place on the map was tapped
// bar: the stops as parts of the bar along the bottom (tripbar.js), on the page of the whole trip; there the map goes with
// (film: where there is no bar, a button plays the trip instead)
// what is read: slot, the part of the day, gives the light; now, the plan being read, whose pin grows, and spot, where it
// is, up close; nth: which day of the trip that is
// picOf(stop): its photo; onPhoto(): one came on the map, whose photographer is to be named
export function updateStage(o) {
  stageEl();
  const still = !!o.still;
  o.city = o.M ? cityOf(o) : null;
  // From the planner to the chat card or back: the camera starts afresh, wherever the traveller left it, and a trip being
  // played stops; so do the days of a city when the map goes to another
  if (still !== S.el.classList.contains('still')) { if (S.o) stopPlay(); S.target = null; S.liveSel = ''; }
  else if (S.playing && (o.V.trip.id !== S.V.trip.id || (!S.byDay && !o.film) || (S.byDay && o.city?.place !== S.o.city?.place))) stopPlay();
  S.el.classList.toggle('still', still);
  S.el.classList.toggle('town', !!o.city && !!o.places?.length);
  S.el.classList.toggle('one-day', !!o.city && !!o.day);
  S.el.inert = still;
  if (still) S.el.classList.remove('docked'); else S.away = false;
  const large = lay.map === 'large';
  S.big.replaceChildren(icon(large ? Minimize2 : Maximize2));
  S.big.title = S.big.ariaLabel = large ? 'Smaller map' : 'Larger map';
  S.o = o; S.V = o.V; S.M = o.M;
  setBar(still ? null : o.bar || null);
  S.el.classList.toggle('has-bar', !still && !!o.bar);
  dayStrip(o);
  playName();
  if (!o.M) {                                                                  // nothing to show, or to fly over
    if (S.live) dropLive();
    S.wrap.replaceChildren(); S.svg = null; S.key = ''; S.vb = S.target = null;
    return;
  }
  const key = JSON.stringify([o.V.trip.id, o.M.w, o.M.h, o.M.points, o.V.stops.map((x) => x.nights), o.V.legs.map((l) => [l.key, o.settled(l)]), (o.ghosts || []).map((g) => g.id)]);
  const fresh = key !== S.key;
  if (fresh) { S.key = key; build(); }
  mark();
  ensureLive();
  S.live?.update(o);
  S.live?.credit(still);
  if (!S.playing || S.byDay) {
    // The camera goes where the traveller pointed, not back to it whenever something on the route changes: the real map
    // flies when the selection, the trip or its places change, the drawn one when the box it shows does
    const k = aimKey(o);
    if (S.liveOn && (o.still || lay.map !== 'hidden')) { if (k !== S.liveSel) { S.liveSel = k; arrived(); aim(o, Math.max(arriveAt(o), fresh ? 1600 : 1100)); } }
    else {
      const t = boxFor(o.sel);
      if (fresh && !S.vb) { S.vb = fitAspect(fullBox(1.6)); apply(S.vb); }
      if (!S.target || JSON.stringify(t) !== JSON.stringify(S.target)) flyTo(t, fresh ? 1600 : 1100);
    }
  }
}

// The stop to show as its own city: the one picked, or the only place of a trip that has just one. Null shows the route.
// One without a position stands in the middle of its places
function cityOf(o) {
  const ll = o.M.lonlat || [], one = !o.ghosts?.length && new Set(o.V.stops.map((x) => x.place)).size === 1;
  const i = o.sel?.kind === 'stop' ? o.sel.index : !o.sel && one ? ll.findIndex(Boolean) : -1, x = o.V.stops[i], at = x && (ll[i] || middle(o.places || []));
  return at ? { index: i, place: x.place, at, about: !!x.about, island: !!x.island, one } : null;
}
const middle = (l) => (l.length ? [0, 1].map((k) => l.reduce((t, p) => t + p.lonlat[k], 0) / l.length) : null);
// Where the real map's camera belongs for what is shown, and the flight there. In a city: on the day's places, else on all
// of them; a place found, kept or skipped there later doesn't send the camera away again
const aimKey = (o) => JSON.stringify([o.V.trip.id, o.sel && { ...o.sel, auto: undefined }, o.M.lonlat, o.focus?.lonlat, o.spot, lay.map, !!o.city, o.day || null, o.still ? (o.places || []).map((p) => p.lonlat) : [!!o.places?.length, (o.places || []).filter((p) => p.n || p.home).map((p) => p.lonlat)]]);
const aim = (o, ms) => (o.focus ? S.live.focus(o.focus, ms) : o.spot ? S.live.spot(o.spot, ms, o.nth) : o.city ? S.live.city(o.city, o.way?.length ? o.way : (o.places || []).map((p) => p.lonlat), ms, { all: !!o.way?.length, day: o.nth || 0 }) : S.live.sel(o.sel, ms));
// The first look at a city flies in from the country around it; after that the map opens where it was
function arriveAt(o) {
  const k = o.city && `${o.V.trip.id}|${o.city.place}`, first = !!k && !S.flown.has(k);
  if (k) S.flown.add(k);
  return first ? 1800 : 0;
}

// The card in the chat is made anew for every answer, and goes on from the last one: a route it has drawn already is there at
// once, a town it was in is where it opens, and only what is new is a way to go. Kept on this device, as a number for the
// route and one for the town; without storage every card begins at the beginning
const SEEN = 'gotaplan:card';
const mark32 = (t) => [...t].reduce((n, c) => (Math.imul(n, 31) + c.codePointAt(0)) | 0, 7);
function seenCards() { try { return JSON.parse(localStorage.getItem(SEEN)) || []; } catch { return []; } }
function cardSeen(o) {
  const way = mark32(JSON.stringify([o.V.trip.id, o.V.stops.map((x) => x.place)])), town = mark32(`${o.V.trip.id}|${o.city?.place || ''}`), all = seenCards(), was = all.find((c) => c.way === way);
  return { drawn: !!was, there: !!o.city && was?.town === town, keep: () => { try { localStorage.setItem(SEEN, JSON.stringify([{ way, town }, ...all.filter((c) => c.way !== way)].slice(0, 20))); } catch { /* the next card begins at the beginning */ } } };
}

// A chat can hold many cards, and a browser only so many live maps: the card's own is there while the card is on screen
// and let go when it scrolls away (the drawn map stays in its place)
let watch = null;
export function watchStage(el) {
  watch?.disconnect();
  if (typeof IntersectionObserver !== 'function') return;
  watch = new IntersectionObserver((seen) => {
    if (!S.o?.still) return;
    S.away = !seen[seen.length - 1].isIntersecting;
    if (S.away) dropLive(); else ensureLive();
  }, { rootMargin: '200px' });
  watch.observe(el);
}
function dropLive() {
  arrived();
  S.live?.destroy();
  S.live = null; S.liveOn = false; S.liveSel = ''; S.rose.style.rotate = '';
  S.el.classList.remove('live', 'docked'); S.liveEl.replaceChildren(); S.target = null;
  playName();
  if (S.o?.M) flyTo(boxFor(S.o.sel), 0);
}

// The real map (ui/live.js) draws over the stage once its tiles are there; until then, and for good if they never come
// (no network, no WebGL, a host that blocks the tile server), the drawn stage is what the traveller sees and uses
function ensureLive() {
  if (S.live || S.liveDead || S.away || !S.M?.lonlat?.some(Boolean) || !S.el.isConnected || !S.el.getBoundingClientRect().width) return;
  const card = S.o.still ? cardSeen(S.o) : null, { city, places = [] } = S.o;
  S.live = createLive(S.liveEl, {
    subOf: (x) => (x.nights ? nightsTxt(x.nights) : day(x.arrive)),
    picOf: (x) => S.o.picOf?.(x),
    onPhoto: () => S.o.onPhoto?.(),
    foot: () => (S.o?.still && S.o.foot?.()) || 0,
    onPick: (sel) => { stopPlay(); S.o.onPick(sel); },
    onHover: (i, on) => S.o.onHover(i, on),
    onGhost: (id) => { stopPlay(); S.o.onGhost?.(id); },
    onPlace: (name) => { stopPlay(); S.o.onPlace?.(name); },
    onGrab: () => { stopPlay(); },
    onTurn: (deg) => { S.rose.style.rotate = `${-deg}deg`; },
    fresh: () => performance.now() - S.since < HOLD && !card?.drawn,
    onLost: () => dropLive(),
    onReady: () => { S.liveOn = true; S.el.classList.add('live'); playName(); S.live.update(S.o); S.live.credit(!!S.o.still); S.liveSel = aimKey(S.o); card?.keep(); enter(card); },
    onFail: () => { S.liveOn = false; S.liveDead = true; S.live = null; S.rose.style.rotate = ''; S.el.classList.remove('live', 'docked', 'held'); playName(); S.liveEl.replaceChildren(); S.target = null; if (S.o) flyTo(boxFor(S.o.sel), 0); },
  }, S.M.lonlat, card?.there ? { city, list: places.map((p) => p.lonlat) } : null);
  if (!S.live) S.liveDead = true;
}
const arrived = () => { clearTimeout(S.then); S.el.classList.remove('arriving'); };
// Into the town a card is about, once its route is drawn; the card before this one may have been there already
function enter(card) {
  const ms = card?.there ? 0 : arriveAt(S.o), wait = card && S.o.city && !card.there ? (S.live.drawing() || 300) + 300 : 0;
  if (!wait || reduced()) { aim(S.o, ms); return; }
  S.el.classList.add('arriving');
  S.then = setTimeout(() => { arrived(); if (!S.live) return; S.live.land(ms * 0.6); aim(S.o, ms); }, wait);
}
// One camera for both maps
const camFull = () => (!S.liveOn ? flyTo(fullBox()) : S.o.city?.one ? S.live.city(S.o.city, (S.o.places || []).map((p) => p.lonlat), 1100) : S.live.full(1100));
const camSel = (sel, ms) => (S.liveOn ? S.live.sel(sel, ms) : flyTo(boxFor(sel), ms));

// ---------------------------------------------------------------- the days along the bottom of a city's map
const inDays = () => S.liveOn && !S.o?.still && !!S.o?.city && !!S.o.days?.length;
export const cityLive = () => S.liveOn;                     // the real map is there: it alone has streets and places
export const playing = () => (!S.playing ? null : S.byDay ? 'days' : 'trip');
function dayStrip(o) {
  const list = !o.still && o.city && o.days?.length ? [{ date: '', text: 'All', name: 'All days' }, ...o.days] : [], key = JSON.stringify(list);
  S.days.hidden = !list.length;
  S.el.classList.toggle('has-days', !!list.length);
  if (S.daysKey !== key) {
    S.daysKey = key;
    S.days.replaceChildren(...list.map((d) => h('button', { class: 'stage-day', 'data-day': d.date, 'aria-label': d.name, onclick: () => { stopPlay(); S.liveSel = ''; S.o.onDay?.(d.date || null); } }, d.top ? h('span', { text: d.top }) : null, h('b', { text: d.text }))));
  }
  for (const b of S.days.children) {
    const on = b.dataset.day === (o.day || '');
    if (b.getAttribute('aria-pressed') === String(on)) continue;
    b.setAttribute('aria-pressed', String(on));
    if (on) S.days.scrollTo({ left: b.offsetLeft - (S.days.clientWidth - b.offsetWidth) / 2, behavior: reduced() ? 'auto' : 'smooth' });      // the strip alone scrolls, not the page
  }
}
// In a city with days the button plays those, day by day. The route is played, stop by stop, only where no bar goes to any
// day of it (o.film). On the trip's page the bar does that, and goes back to the whole route too
function playName() {
  const one = S.o?.city?.one && S.o.city.place;
  S.fit.title = one ? `All of ${one}` : 'Whole route';
  S.fit.ariaLabel = one ? `Show all of ${one}` : 'Show the whole route';
  S.fit.hidden = !S.o?.M || !!S.o.bar;
  S.play.hidden = S.fit.hidden || !!S.o.ghosts || (!inDays() && (!S.o.film || !!one));       // routes compared are for looking at; one place and no days yet: nowhere to fly to
  if (S.playing) return;
  S.play.title = S.play.ariaLabel = S.play.lastChild.textContent = inDays() ? 'Play your days' : 'Play your trip';
}

function rose() {
  const svg = s('svg', { viewBox: '-20 -20 40 40' });
  svg.append(s('circle', { r: 17, class: 'r0' }), s('path', { d: 'M0,-15 L4,0 L0,15 L-4,0 Z', class: 'r1' }), s('path', { d: 'M0,-15 L4,0 L-4,0 Z', class: 'r2' }), s('text', { y: -6.5, 'text-anchor': 'middle', class: 'r3' }, 'N'));
  return svg;
}

// ---------------------------------------------------------------- drawing
function legPath(l) {
  const M = S.M, a = M.points[l.after], b = M.points[l.after + 1];
  if (l.after < 0 || l.after >= S.V.stops.length - 1 || !a || !b || (a[0] === b[0] && a[1] === b[1])) return null;
  if (l.mode !== 'flight') return `M${a[0]},${a[1]} L${b[0]},${b[1]}`;
  const dx = b[0] - a[0], dy = b[1] - a[1], len = Math.hypot(dx, dy), k = Math.min(48, len * 0.2);
  return `M${a[0]},${a[1]} Q${(a[0] + b[0]) / 2 - (dy / len) * k},${(a[1] + b[1]) / 2 + (dx / len) * k} ${b[0]},${b[1]}`;
}

function build() {
  const { M, V, o } = S;
  const svg = s('svg', { class: 'map stage-svg', viewBox: `0 0 ${M.w} ${M.h}`, preserveAspectRatio: 'xMidYMid slice', role: 'img', 'aria-label': `Map of the route: ${V.stops.map((x) => x.place).join(', ')}` });
  const defs = s('defs');
  const sea = s('radialGradient', { id: 'st-sea', cx: '50%', cy: '45%', r: '70%' });
  sea.append(s('stop', { offset: 0, class: 'sea-0' }), s('stop', { offset: 1, class: 'sea-1' }));
  const sh = s('filter', { id: 'st-sh', x: '-5%', y: '-5%', width: '110%', height: '110%' });
  sh.append(s('feDropShadow', { dx: 0, dy: 2, stdDeviation: 3, 'flood-opacity': 0.2 }));
  const blur = s('filter', { id: 'st-blur', x: '-50%', y: '-50%', width: '200%', height: '200%' });
  blur.append(s('feGaussianBlur', { stdDeviation: 14 }));
  const grid = s('pattern', { id: 'st-grid', width: 48, height: 48, patternUnits: 'userSpaceOnUse' });
  grid.append(s('path', { d: 'M48 0 L0 0 0 48', class: 'grid' }));
  defs.append(sea, sh, blur, grid);
  const W = M.w, H = M.h;
  svg.append(defs, s('rect', { class: 'sea', x: -W, y: -H, width: W * 3, height: H * 3, fill: 'url(#st-sea)' }), s('rect', { x: -W * 3, y: -H, width: W * 7, height: H * 3, fill: 'url(#st-grid)' }));
  // waves: short strokes that bob on the sea
  const waves = s('g', { class: 'waves' });
  let seed = 7;
  const rnd = () => { seed = (seed * 9301 + 49297) % 233280; return seed / 233280; };
  for (let i = 0; i < 46; i++) {
    const x = rnd() * W, y = rnd() * H, l = 8 + rnd() * 10;
    waves.append(s('path', { d: `M${x},${y} q${l / 4},-2.5 ${l / 2},0 t${l / 2},0`, style: `animation-delay:${(-rnd() * 6).toFixed(2)}s` }));
  }
  svg.append(waves, s('path', { class: 'land', d: M.land, filter: 'url(#st-sh)' }));
  if (M.borders) svg.append(s('path', { class: 'borders', d: M.borders }));
  if (M.names?.length) {
    const names = s('g', { class: 'cnames' });
    for (const [n, x, y] of M.names) names.append(s('text', { x, y, 'text-anchor': 'middle', class: 'cname' }, n.toUpperCase()));
    svg.append(names);
  }
  // The land is known only so far to either side (src/map.mjs): on a wide card it fades out there, not at a line
  {
    const big = Math.max(W, H), soft = big * 0.45, out = big * 1.2;
    for (const [id, x, clear, gone] of [['st-west', -out - 8, 1, 0.1], ['st-east', W + out - soft, 0, 0.9]]) {
      const g = s('linearGradient', { id }), stops = [s('stop', { offset: clear, class: 'sea-1', 'stop-opacity': 0 }), s('stop', { offset: gone, class: 'sea-1' })];
      g.append(...(clear < gone ? stops : stops.reverse()));
      defs.append(g);
      svg.append(s('rect', { class: 'st-side', x, y: -H, width: soft + 8, height: H * 3, fill: `url(#${id})` }));
    }
  }
  // cloud shadows drifting across
  const clouds = s('g', { class: 'clouds', filter: 'url(#st-blur)' });
  for (let i = 0; i < 4; i++) clouds.append(s('ellipse', { cx: rnd() * W, cy: rnd() * H, rx: 40 + rnd() * 50, ry: 20 + rnd() * 20, style: `animation-delay:${(-rnd() * 40).toFixed(1)}s` }));
  svg.append(clouds);
  // the other route options, faint, each with its letter: a tap shows that one
  if (o.ghosts?.length) {
    const ghosts = s('g', { class: 'ghosts' });
    for (const gh of o.ghosts) {
      const p = (gh.points || []).filter(Boolean);
      if (p.length < 2) continue;
      const d = `M${p.map((q) => q.join(',')).join(' L')}`;
      const g = s('g', { class: 'ghost', 'data-opt': gh.id, role: 'button', 'aria-label': `Show route ${gh.id}: ${gh.name}` });
      g.append(s('path', { class: 'ghost-hit', d }), s('path', { class: 'ghost-route', d }), s('title', {}, `Route ${gh.id}: ${gh.name}`));
      const m = p[Math.floor((p.length - 1) / 2)], n = p[Math.floor((p.length - 1) / 2) + 1] || m;
      const tag = s('g', { transform: `translate(${(m[0] + n[0]) / 2},${(m[1] + n[1]) / 2})` });
      const inner = s('g', { class: 'pin-s' });
      inner.append(s('circle', { class: 'ghost-dot', r: 10 }), s('text', { class: 'ghost-tag', 'text-anchor': 'middle', dy: '0.35em' }, gh.id));
      tag.append(inner);
      g.append(tag);
      g.addEventListener('click', () => { stopPlay(); S.o.onGhost?.(gh.id); });
      ghosts.append(g);
    }
    svg.append(ghosts);
  }
  // the route, leg by leg in travel order
  const routes = s('g', { class: 'routes' });
  let n = 0;
  for (const l of V.legs) {
    const d = legPath(l);
    if (!d) continue;
    const delay = `--d:${(0.25 + n * 0.32).toFixed(2)}s`;
    routes.append(s('path', { class: 'route-halo', d, style: delay }));
    routes.append(s('path', { class: `route ${l.mode === 'flight' ? 'flight' : 'ground'}${o.settled(l) ? ' ok' : ''}`, d, 'data-leg': l.key, ...(l.mode === 'flight' ? { pathLength: 100 } : {}), style: delay }));
    n += 1;
  }
  svg.append(routes);
  S.moverG = s('g', { class: 'mover-layer' });
  svg.append(S.moverG);
  // the stops: one pin per place, numbered, named
  const seen = new Set();
  const pins = s('g', { class: 'pins' });
  V.stops.forEach((x, i) => {
    const p = M.points[i];
    if (!p || seen.has(p.join())) return;
    seen.add(p.join());
    const g = s('g', { class: 'pin go', transform: `translate(${p[0]},${p[1]})`, 'data-stop': i });
    const inner = s('g', { class: 'pin-s', style: `--d:${(0.2 + i * 0.32).toFixed(2)}s` });
    inner.append(s('circle', { class: 'pulse', r: 11 }), s('circle', { class: 'dot', r: 11 }), s('text', { class: 'num', 'text-anchor': 'middle', dy: '0.35em' }, String(i + 1)),
      s('text', { class: 'label', x: 17, y: -1 }, x.place), s('text', { class: 'label sub', x: 17, y: 13 }, x.nights ? nightsTxt(x.nights) : day(x.arrive)), s('title', {}, x.place));
    g.append(inner);
    g.addEventListener('click', () => { stopPlay(); S.o.onPick({ kind: 'stop', index: i }); });
    g.addEventListener('mouseenter', () => S.o.onHover(i, true));
    g.addEventListener('mouseleave', () => S.o.onHover(i, false));
    pins.append(g);
  });
  svg.append(pins);
  S.svg = svg;
  S.wrap.replaceChildren(svg);
  S.since = performance.now();
  S.el.classList.toggle('held', !S.liveDead && !S.liveOn && !!M.lonlat?.some(Boolean));
  S.el.classList.remove('intro'); void S.el.offsetWidth; S.el.classList.toggle('intro', !(S.o.still && cardSeen(S.o).drawn));
  if (S.vb) apply(S.vb);
}

// Selection classes, and the plane or boat on the selected leg
function mark() {
  const { svg, o } = S;
  if (!svg) return;
  const sel = o.sel;
  for (const g of svg.querySelectorAll('.pin')) g.classList.toggle('sel', sel?.kind === 'stop' && Number(g.dataset.stop) === sel.index);
  for (const p of svg.querySelectorAll('.route')) p.classList.toggle('sel', sel?.kind === 'leg' && p.dataset.leg === sel.key);
  const top = svg.querySelector('.pin.sel');
  if (top && top !== top.parentNode.lastElementChild) {     // the selected pin above its neighbours; one already there doesn't drop in again for it
    const pin = top.querySelector('.pin-s');
    if (pin.getAnimations().every((a) => a.playState === 'finished')) pin.style.animation = 'none';
    top.parentNode.append(top);
  }
  const l = sel?.kind === 'leg' ? o.V.legs.find((x) => x.key === sel.key) : null;
  const d = l && legPath(l);
  const k = d ? `${l.key}|${d}|${rideOf(l)}` : '';
  if (S.moverKey !== k) { S.moverKey = k; S.moverG.replaceChildren(...(d && !reduced() ? [mover(d, rideOf(l), true)] : [])); }
}

function mover(d, mode, loop) {
  const g = s('g', { class: 'mover' });
  const inner = s('g', { class: 'pin-s' });
  inner.append(s('circle', { r: 10 }));
  const ic = icon(mode === 'flight' ? Plane : RIDE[mode] || Car);
  ic.setAttribute('x', -6.5); ic.setAttribute('y', -6.5); ic.setAttribute('width', 13); ic.setAttribute('height', 13);
  if (mode === 'flight') ic.setAttribute('transform', 'rotate(45)');
  inner.append(ic);
  g.append(inner, s('animateMotion', { dur: loop ? '3.4s' : '1.3s', repeatCount: loop ? 'indefinite' : '1', fill: 'freeze', path: d, calcMode: 'spline', keyPoints: '0;1', keyTimes: '0;1', keySplines: '0.45 0 0.55 1' }));
  return g;
}

// ---------------------------------------------------------------- the camera
const pts = () => S.M.points.filter(Boolean);
function bbox(list, pad = 0.3, min = 0.22) {
  const xs = list.map((p) => p[0]), ys = list.map((p) => p[1]);
  let x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
  const w = Math.max(x1 - x0, S.M.w * min), hh = Math.max(y1 - y0, S.M.h * min);
  const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
  return { x: cx - (w * (1 + pad)) / 2, y: cy - (hh * (1 + pad)) / 2, w: w * (1 + pad), h: hh * (1 + pad) };
}
function fullBox(zoomOut = 1) {
  const p = [...pts(), ...(S.o?.ghosts || []).flatMap((g) => (g.points || []).filter(Boolean))];   // the other options too, so none runs off the edge
  if (!p.length) return { x: 0, y: 0, w: S.M.w, h: S.M.h };
  const b = bbox(p, 0.45, 0.4);
  // The buttons in the top-right corner sit over the map: leave room above the route, so no pin ends up under them
  const top = b.h * 0.22;
  return { x: b.x - (b.w * (zoomOut - 1)) / 2, y: b.y - top - ((b.h + top) * (zoomOut - 1)) / 2, w: b.w * zoomOut, h: (b.h + top) * zoomOut };
}
function boxFor(sel) {
  const { M, V } = S;
  if (!sel) return fullBox();
  if (sel.kind === 'stop') {
    const i = sel.index, near = [i - 1, i, i + 1].map((j) => M.points[j]).filter(Boolean);
    const p = M.points[i];
    if (!p) return fullBox();
    const b = bbox(near.length ? near : [p], 0.35, 0.28);
    // keep the stop itself near the middle
    const cx = (b.x + b.w / 2 + p[0]) / 2, cy = (b.y + b.h / 2 + p[1]) / 2;
    return { x: cx - b.w / 2, y: cy - b.h / 2, w: b.w, h: b.h };
  }
  const l = V.legs.find((x) => x.key === sel.key);
  if (!l || !legPath(l)) return fullBox();
  return bbox([M.points[l.after], M.points[l.after + 1]], 0.5, 0.2);
}
// The box grown to the stage's (or the map builder's) shape, so nothing asked for is cut off
export function fitAspect(b, el = S.el) {
  const r = el.getBoundingClientRect(), foot = (el === S.el && S.o?.still && S.o.foot?.()) || 0, free = Math.max(r.height - foot, r.height * 0.3);      // the card's name and stops stand over the lower part
  const A = r.width && free ? r.width / free : 1;
  let { x, y, w, h: hh } = b;
  if (w / hh < A) { const nw = hh * A; x -= (nw - w) / 2; w = nw; } else { const nh = w / A; y -= (nh - hh) / 2; hh = nh; }
  return { x, y, w, h: free ? (hh * r.height) / free : hh };
}
function apply(v) {
  if (!S.svg) return;
  S.svg.setAttribute('viewBox', `${v.x.toFixed(2)} ${v.y.toFixed(2)} ${v.w.toFixed(2)} ${v.h.toFixed(2)}`);
  const cw = S.el.getBoundingClientRect().width || 1;
  S.svg.style.setProperty('--k', (v.w / cw).toFixed(4));   // map units per screen pixel: pins and lines keep their size
}
function flyTo(b, ms = 1100) {
  S.target = b; G.touched = false; stopRest();
  if (!S.svg) return Promise.resolve();
  const to = fitAspect(b), from = S.vb || to;
  cancelAnimationFrame(S.raf);
  if (reduced() || !ms || !S.el.isConnected) { S.vb = to; apply(to); return Promise.resolve(); }
  return new Promise((done) => {
    const t0 = performance.now();
    const step = (now) => {
      const t = Math.min(1, (now - t0) / ms), e = ease(t);
      // zoom out a little on the way, as a camera does over a long hop
      const lift = Math.sin(Math.PI * t) * 0.12 * Math.min(1, Math.hypot(to.x - from.x, to.y - from.y) / (from.w || 1));
      const w = (from.w + (to.w - from.w) * e) * (1 + lift), hh = (from.h + (to.h - from.h) * e) * (1 + lift);
      const cx = from.x + from.w / 2 + (to.x + to.w / 2 - from.x - from.w / 2) * e, cy = from.y + from.h / 2 + (to.y + to.h / 2 - from.y - from.h / 2) * e;
      S.vb = { x: cx - w / 2, y: cy - hh / 2, w, h: hh };
      apply(S.vb);
      if (t < 1) S.raf = requestAnimationFrame(step); else { S.vb = to; apply(to); done(); }
    };
    S.raf = requestAnimationFrame(step);
  });
}

// ---------------------------------------------------------------- the hand: drag, pinch, wheel
// The map follows the fingers 1:1, a flick carries on and settles on a spring, a pinch or the wheel zooms around the
// point under it; a tap still reaches the pin under it. Any of them stops a camera flight or "Play your trip" at once.
const G = { ptr: new Map(), moved: false, tr: null, from: null, rest: [], touched: false };
const stopRest = () => { for (const f of G.rest) f(); G.rest = []; };
const width = (v, w) => Math.min(S.M.w * 3, S.M.h * 3 * (v.w / v.h), Math.max(S.M.w * 0.04, w));   // neither tiny nor wider than the sea drawn
const keep = (v) => {                                      // the view, kept inside the sea and land that are drawn (-W..2W by -H..2H)
  const M = S.M, w = width(v, v.w), hh = v.h * (w / v.w);
  return { x: Math.min(2 * M.w - w, Math.max(-M.w, v.x)), y: Math.min(2 * M.h - hh, Math.max(-M.h, v.y)), w, h: hh };
};
function move(dx, dy, scale = 1, cx = 0, cy = 0) {         // dx, dy in screen pixels; scale > 1 zooms in about (cx, cy)
  const r = S.el.getBoundingClientRect(), v = S.vb;
  if (!v || !r.width || !r.height) return;
  const fx = (cx - r.left) / r.width, fy = (cy - r.top) / r.height;
  scale = v.w / width(v, v.w / scale);                     // at the zoom limit a zoom does nothing, it never slides the map
  const w = v.w / scale, hh = v.h / scale;
  S.vb = keep({ x: v.x + fx * v.w - fx * w - dx * (w / r.width), y: v.y + fy * v.h - fy * hh - dy * (hh / r.height), w, h: hh });
  apply(S.vb);
}
function grab() { G.touched = true; stopPlay(); stopRest(); cancelAnimationFrame(S.raf); }
function gestures(el) {
  const pair = () => { const [a, b] = [...G.ptr.values()]; return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, d: Math.hypot(a.x - b.x, a.y - b.y) || 1 }; };
  el.addEventListener('pointerdown', (e) => {
    if (e.button > 0 || !S.svg) return;
    grab();
    G.ptr.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (G.ptr.size === 1) { G.moved = false; G.from = { x: e.clientX, y: e.clientY }; G.tr = tracker(); G.tr.add(e); }
    else { G.moved = true; G.pair = pair(); G.tr = null; }
  });
  el.addEventListener('pointermove', (e) => {
    const p = G.ptr.get(e.pointerId);
    if (!p || !S.vb) return;
    if (e.pointerType === 'mouse' && !e.buttons) { up(e); return; }        // the button went up where we could not see it
    const was = { ...p };
    p.x = e.clientX; p.y = e.clientY;
    if (G.ptr.size >= 2) {
      const n = pair(), o = G.pair;
      move(n.x - o.x, n.y - o.y, n.d / o.d, n.x, n.y);
      G.pair = n;
    } else {
      if (!G.moved) {
        if (Math.hypot(e.clientX - G.from.x, e.clientY - G.from.y) < (e.pointerType === 'touch' ? 9 : 5)) return;       // still a tap
        G.moved = true;
        try { el.setPointerCapture(e.pointerId); } catch { /* gone */ }
        el.classList.add('drag');
      }
      move(e.clientX - was.x, e.clientY - was.y);
      G.tr?.add(e);
    }
  });
  function up(e) {
    if (!G.ptr.delete(e.pointerId)) return;
    if (G.ptr.size === 1) { const q = [...G.ptr.values()][0]; G.tr = tracker(); G.tr.add({ clientX: q.x, clientY: q.y, timeStamp: performance.now() }); return; }
    if (G.ptr.size) return;
    el.classList.remove('drag');
    const v = G.moved && G.tr && e.type === 'pointerup' ? G.tr.velocity() : null;
    G.tr = null;
    if (!v || Math.hypot(v.x, v.y) < 200 || !S.vb || reduced()) return;
    const r = S.el.getBoundingClientRect(), k = S.vb.w / r.width, from = S.vb;
    for (const [a, to, vel] of [['x', from.x - project(v.x, 0.99) * k, -v.x * k], ['y', from.y - project(v.y, 0.99) * k, -v.y * k]]) {
      G.rest.push(spring({ from: from[a], to, velocity: vel, response: 0.6, onFrame: (val) => { S.vb = keep({ ...S.vb, [a]: val }); apply(S.vb); } }));
    }
  }
  el.addEventListener('pointerup', up);
  el.addEventListener('pointercancel', up);
  el.addEventListener('lostpointercapture', up);
  // After a drag or a pinch the finger lifting must not also pick the pin under it
  el.addEventListener('click', (e) => { if (G.moved) { e.stopPropagation(); e.preventDefault(); G.moved = false; } }, true);
  el.addEventListener('wheel', (e) => {
    if (!S.svg || !S.vb) return;
    e.preventDefault();
    grab();
    const d = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY;
    move(0, 0, Math.exp(-d * (e.ctrlKey ? 0.01 : 0.0018)), e.clientX, e.clientY);
  }, { passive: false });
}

// ---------------------------------------------------------------- play the trip
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
// The days of the city on the map, one after the other: the camera goes to each day's places and the way draws itself
// through them. It ends where it began, on the whole city
async function playDays() {
  const run = S.playing = ++S.runs, days = S.o.days.filter((d) => d.stops);
  S.byDay = true;
  S.el.classList.add('playing', 'by-day');
  pauseName();
  for (const d of days) {
    S.o.onDay?.(d.date, { played: true });
    await wait(2000 + Math.min(d.stops, 5) * 450);
    if (S.playing !== run) return;
    if (!S.el.isConnected) { stopPlay(); return; }         // another screen is open
  }
  stopPlay();
  S.o.onDay?.(null, { played: true });
}
const pauseName = () => { S.play.replaceChildren(icon(Pause), h('span', { text: 'Pause' })); S.play.title = S.play.ariaLabel = 'Pause'; };
async function playTrip() {
  const { V } = S;
  const run = S.playing = ++S.runs;
  S.el.classList.add('playing');
  pauseName();
  const stops = V.stops.filter((x, i) => S.M.points[i]);
  await (S.liveOn ? S.live.full(900) : flyTo(fullBox(), 900));
  for (let n = 0; n < stops.length; n++) {
    if (S.playing !== run) return;
    const x = stops[n], i = x.index;
    const leg = n ? V.legs.find((l) => l.after === stops[n - 1].index) : null;
    const d = leg && legPath(leg);
    if (d && !reduced()) S.moverG.replaceChildren(mover(d, rideOf(leg), false));
    caption(x, leg);
    for (const g of S.svg.querySelectorAll('.pin')) g.classList.toggle('play', Number(g.dataset.stop) === i);
    S.o.onHover(i, true);
    S.live?.play(i);
    await camSel({ kind: 'stop', index: i }, 1300);
    await wait(1500);
    S.o.onHover(i, false);
  }
  if (S.playing === run) stopPlay();
}
export function stopPlay() {
  if (!S.playing) return;
  const days = S.byDay;
  S.playing = 0; S.byDay = false;
  S.el.classList.remove('playing', 'by-day');
  S.play.replaceChildren(icon(Play), h('span'));
  playName();
  if (days) return;                                        // the day it was at stays on the map
  S.cap.hidden = true;
  for (const g of S.svg?.querySelectorAll('.pin.play') || []) g.classList.remove('play');
  S.moverKey = null;
  mark();
  S.live?.play(-1);
  if (S.liveOn) aim(S.o, 1000); else camSel(S.o.sel, 1000);
}
// How the traveller got here: "By ferry · 09:00–10:30" when a ride is chosen for the leg in
function arrival(leg) {
  if (!leg || !leg.chosen) return null;
  if (leg.mode === 'flight') {
    const lands = hhmmOf(flightTimes(leg.chosen.summary, leg)?.arr);
    return lands || leg.booked ? `By air${lands ? ` · lands ${lands}` : ''}${leg.booked ? ' · booked' : ''}` : null;
  }
  const t = /(\d{1,2}:\d{2})\s*[–-]\s*(\d{1,2}:\d{2})/.exec(clock24(leg.chosen.summary));
  const by = { drive: 'By car', walk: 'On foot', combined: chosenWord(leg) }[leg.chosen.ride] || `By ${legNoun(leg)}`;
  return `${by}${t ? ` · ${t[1]}–${t[2]}` : ''}${leg.booked ? ' · booked' : ''}`;
}
function caption(x, leg) {
  const n = S.V.stops.length, ride = arrival(leg);
  S.cap.hidden = false;
  // The caption's picture is credited on the caption itself: the route's "Photo credits" list may be out of sight while it plays
  const by = h('span', { class: 'cap-credit' });
  S.cap.replaceChildren(h('span', { class: 'cap-art' }, picture({ name: x.place, lat: x.lat, lon: x.lon, hint: x.region || undefined, kind: 'stop' }, { small: true, onPhoto: (ph) => { if (ph.credit) by.replaceChildren(creditEl(ph.credit)); } })),
    h('span', { class: 'cap-t' }, h('span', { class: 'small', text: `Stop ${x.index + 1} of ${n}` }), h('b', { text: x.place }),
      h('span', { class: 'small', text: x.nights ? `${span(x.arrive, x.depart)} · ${nightsTxt(x.nights)}` : day(x.arrive) }),
      ride ? h('span', { class: 'small cap-by', text: ride }) : null, by));
  S.cap.classList.remove('in'); void S.cap.offsetWidth; S.cap.classList.add('in');
}
