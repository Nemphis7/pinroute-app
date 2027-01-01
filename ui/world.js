// The world map of the new-trip screens. Countries come pre-drawn (src/world.mjs, at build time); Got a Plan's 60 are
// shaded on one green scale by how good the weather is in the traveller's months, darker is better, and the ones being
// compared are outlined and named. Islands too small for the map are dots. Every country has a hover title.
import WORLD from 'pinroute:world';
import { DESTS, destById, seasonFit, fitLabel, bestMonthsText } from '../src/discover.mjs';
import { h, s } from './dom.js';
import { onWorld, hop, worldBox } from './globe.js';

const level = (f) => (f >= 0.85 ? 3 : f >= 0.6 ? 2 : f >= 0.4 ? 1 : 0);
export const SCALE = [[3, 'Great'], [2, 'Good'], [1, 'Mixed'], [0, 'Off season']];

// mode 'season': shaded by the months; 'pick': every country of Got a Plan's list is a target to tap
export function worldSvg({ months = [], compare = [], target = null, regions = [], onPick = null, mode = 'season' } = {}) {
  const svg = s('svg', { class: 'world', viewBox: `0 0 ${WORLD.w} ${WORLD.h}`, role: 'img',
    'aria-label': mode === 'pick' ? 'World map: tap a country to choose it' : 'World map shaded by the weather in your months' });
  const classOf = (d) => {
    const parts = ['c', 'dest'];
    if (regions.length && !regions.includes(d.region)) parts.push('dim');
    else parts.push(mode === 'pick' ? 'pick' : `f${level(seasonFit(d, months))}`);
    if (compare.includes(d.id)) parts.push('cmp');
    if (target === d.id) parts.push('target');
    return parts.join(' ');
  };
  const titleOf = (d) => (mode === 'pick' ? `${d.name} · best ${bestMonthsText(d)}` : `${d.name} · ${fitLabel(seasonFit(d, months))[1]}${compare.includes(d.id) ? ' · comparing' : ''}`);
  const hook = (el, d) => {
    el.append(s('title', {}, titleOf(d)));
    if (onPick) { el.classList.add('go'); el.addEventListener('click', () => onPick(d.id)); }
  };
  const top = [];
  for (const [id, path] of Object.entries(WORLD.countries)) {
    const d = destById(id);
    const el = s('path', { d: path, class: d ? classOf(d) : 'c' });
    if (d) { hook(el, d); if (compare.includes(id) || target === id) { top.push(el); continue; } }
    svg.append(el);
  }
  svg.append(...top);                                   // outlines drawn last, so no neighbour covers them
  for (const d of DESTS) {
    if (WORLD.countries[d.id]) continue;
    const [x, y] = WORLD.at[d.id];
    const dot = s('circle', { cx: x, cy: y, r: 6, class: `${classOf(d)} dot` });
    hook(dot, d);
    svg.append(dot);
  }
  // Names above their country, or below, or further out, wherever they clear the names already placed
  const placed = [];
  for (const id of [...compare, target].filter(Boolean)) {
    const d = destById(id), p = WORLD.at[id];
    if (!d || !p) continue;
    const w = d.name.length * 12.5, hgt = 24;
    const spot = [-14, 34, -40, 60, -66].map((dy) => ({ x: p[0] - w / 2, y: p[1] + dy - hgt + 6, w, h: hgt, dy }))
      .find((b) => !placed.some((o) => b.x < o.x + o.w && o.x < b.x + b.w && b.y < o.y + o.h && o.y < b.y + b.h)) || { dy: -14 };
    if (spot.w) placed.push(spot);
    svg.append(s('text', { class: 'name', x: p[0], y: p[1] + spot.dy, 'text-anchor': 'middle' }, d.name));
  }
  return svg;
}

export function legend() {
  return h('div', { class: 'legend', 'aria-label': 'Weather in your months' },
    SCALE.map(([n, label]) => h('span', {}, h('i', { class: `sw f${n}` }), label)),
    h('span', {}, h('i', { class: 'sw cmp' }), 'Comparing'));
}

// The world behind the name on a card in the chat and on the start page: the evening map the route is drawn on, with gold
// for where it goes. to: countries of Got a Plan's list, lit and named, with a flight to each from `from` ([lon, lat]);
// trips: the places of each trip in order ([lon, lat]), as a line of dots. foot(): how much of it has words on it, from below
export function worldArt({ from = null, to = [], trips = [], foot = () => 0 } = {}) {
  const at = (p) => onWorld(WORLD, p), lit = to.map(destById).filter((d) => d && WORLD.at[d.id]), start = from && at(from), ways = trips.map((l) => l.map(at));
  const svg = s('svg', { class: 'world-art', 'aria-hidden': 'true', focusable: 'false' }), land = s('g', { class: 'wa-land' }), routes = s('g'), marks = s('g');
  for (const [id, d] of Object.entries(WORLD.countries)) land.append(s('path', { d, class: lit.some((x) => x.id === id) ? 'on' : null }));
  let n = 0;
  const wait = (ms = 0) => `--wait:${Math.min(n, 8) * 140 + ms}ms`;
  const line = (d) => { for (const cls of ['wa-glow', 'wa-line']) routes.append(s('path', { class: cls, d, pathLength: 1, style: wait() })); };
  const dot = (p, cls = '') => marks.append(s('circle', { class: `wa-dot ${cls}`, cx: p[0].toFixed(1), cy: p[1].toFixed(1), style: wait(start ? 620 : 0) }));
  if (start) dot(start, 'from');
  for (const d of lit) {
    const p = WORLD.at[d.id];
    if (start) line(hop(start, p));
    dot(p);
    marks.append(s('text', { class: 'wa-name', x: p[0], y: p[1], 'text-anchor': 'middle', style: wait(start ? 700 : 0) }, d.name));
    n += 1;
  }
  for (const w of ways) {
    for (let i = 1; i < w.length; i++) if (Math.hypot(w[i][0] - w[i - 1][0], w[i][1] - w[i - 1][1]) > 1) line(hop(w[i - 1], w[i]));
    w.forEach((p, i) => { if (!w.slice(0, i).some((q) => Math.hypot(q[0] - p[0], q[1] - p[1]) < 3)) dot(p); });
    n += 1;
  }
  svg.append(land, routes, marks);
  // Dots, lines and names keep their size on screen whatever part of the world is shown: --k map units a pixel
  const points = [start, ...lit.map((d) => WORLD.at[d.id]), ...ways.flat()].filter(Boolean), box = h('div', { class: 'world-box' }, svg);
  new ResizeObserver(([e]) => {
    const { width: w, height: hgt } = e.contentRect;
    if (!w || !hgt) return;
    const b = worldBox(points, { w, h: hgt, foot: foot() });
    svg.setAttribute('viewBox', [b.x, b.y, b.w, b.h].map((v) => v.toFixed(1)).join(' '));
    svg.style.setProperty('--k', (b.w / w).toFixed(4));
  }).observe(box);
  return box;
}
