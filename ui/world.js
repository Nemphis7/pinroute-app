// The world map of the new-trip screens. Countries come pre-drawn (src/world.mjs, at build time); Got a Plan's 60 are
// shaded on one green scale by how good the weather is in the traveller's months, darker is better, and the ones being
// compared are outlined and named. Islands too small for the map are dots. Every country has a hover title.
import WORLD from 'pinroute:world';
import { DESTS, destById, seasonFit, fitLabel, bestMonthsText } from '../src/discover.mjs';
import { h, s } from './dom.js';
import { onWorld, hops, worldBox, spread, farApart } from './globe.js';
import { wantPhoto } from './photo.js';

// What stands for a country in a picture: the place it is known by, in Got a Plan's own photo of it
export const faceOf = (id) => { const f = WORLD.face[id]; return f ? { name: f[0], lat: f[1], lon: f[2], kind: 'place' } : null; };

// Some of a list of countries, far enough from each other that a pin each finds room on the map
export const someApart = (dests) => farApart(dests.filter((d) => WORLD.at[d.id]), (d) => WORLD.at[d.id]);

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

// The world as a picture, behind the name on a card in the chat and on the start page: the evening map the route is drawn
// on, with gold for where it goes and a photo of every place on it.
//   to: countries of Got a Plan's list, lit, with a flight to each from `from` ([lon, lat])
//   trips: [{ at: its places in order ([lon, lat]), name, pic, go }], each a line of dots with a pin at its first place
//   start: countries to begin with, [{ id, label, go }], a pin each
// go: what a tap on the pin does; without one it is only to look at. words(): the element with the words on the picture,
// under the map on a narrow one and beside it on a wide one; over(): what stands over its lower edge. onPhoto: called when
// a picture has come
const PINS = 6, WIDE = 620;
let offs = 0;                            // lines off the map so far: each has a colour of its own, by number
// Where an element stands in its page, whatever moves it just now as it comes in
function placeOf(el) { let x = 0, y = 0; for (let e = el; e; e = e.offsetParent) { x += e.offsetLeft; y += e.offsetTop; } return { x0: x, y0: y, x1: x + el.offsetWidth, y1: y + el.offsetHeight }; }
export function worldArt({ from = null, to = [], trips = [], start = [], words = () => null, over = () => null, onPhoto = null } = {}) {
  const at = (p) => onWorld(WORLD, p), lit = to.map(destById).filter((d) => d && WORLD.at[d.id]), home = from && at(from), ways = trips.map((t) => t.at.map(at));
  const svg = s('svg', { class: 'world-art', 'aria-hidden': 'true', focusable: 'false' }), land = s('g', { class: 'wa-land' }), routes = s('g'), stems = s('g'), marks = s('g');
  for (const [id, d] of Object.entries(WORLD.countries)) land.append(s('path', { d, class: lit.some((x) => x.id === id) ? 'on' : null }));
  const wait = (n, ms = 0) => `--wait:${Math.min(n, 8) * 120 + ms}ms`;
  // A line that goes off the map dissolves on its way, so none ends in the open sea
  const line = ({ d, here, off }, n) => {
    const id = off && `wa-off-${++offs}`;
    if (off) {
      const g = s('linearGradient', { id, class: 'wa-off', gradientUnits: 'userSpaceOnUse', x1: here[0], y1: here[1], x2: off[0], y2: off[1] });
      g.append(s('stop', { offset: 0.25 }), s('stop', { offset: 0.9, 'stop-opacity': 0 }));
      routes.append(g);
    }
    for (const cls of ['wa-glow', 'wa-line']) routes.append(s('path', { class: cls, d, pathLength: 1, style: `${wait(n)}${off ? `;stroke:url(#${id})` : ''}` }));
  };
  const dot = (p, n, cls = '') => marks.append(s('circle', { class: `wa-dot ${cls}`, cx: p[0].toFixed(1), cy: p[1].toFixed(1), style: wait(n, home && !cls ? 620 : 0) }));
  const pins = [];
  const pin = (p, { name, pic, label = name, go = null }, n) => {
    if (pins.length >= PINS) return;
    const ph = h('span', { class: 'wa-ph' }), el = h(go ? 'button' : 'span', { class: 'wa-pin', style: wait(n, home ? 700 : ways.length ? 300 : 120), 'aria-label': go && label, onclick: go }, ph, h('b', { text: name }));
    if (pic) wantPhoto(pic, (x) => { if (x) { ph.append(h('img', { src: x.photo, alt: '', draggable: 'false', referrerpolicy: 'no-referrer' })); onPhoto?.(x); } else el.classList.add('bare'); }); else el.classList.add('bare');
    pins.push({ p, el });
  };
  if (home) dot(home, 0, 'from');
  lit.forEach((d, n) => {
    const p = WORLD.at[d.id];
    if (home) for (const way of hops(WORLD, from, [d.lon, d.lat])) line(way, n);
    dot(p, n);
    pin(p, { name: d.name, pic: faceOf(d.id) }, n);
  });
  ways.forEach((w, n) => {
    for (let i = 1; i < w.length; i++) if (Math.hypot(w[i][0] - w[i - 1][0], w[i][1] - w[i - 1][1]) > 1) for (const way of hops(WORLD, trips[n].at[i - 1], trips[n].at[i])) line(way, n);
    w.forEach((p, i) => { if (!w.slice(0, i).some((q) => Math.hypot(q[0] - p[0], q[1] - p[1]) < 3)) dot(p, n); });
    if (w.length) pin(w[0], trips[n], n);
  });
  start.forEach((x, n) => { const d = destById(x.id); if (d) pin(WORLD.at[d.id], { name: d.name, pic: faceOf(d.id), ...x }, n); });
  svg.append(land, routes, stems, marks);
  // Dots, lines and pins keep their size on screen whatever part of the world is shown: --k map units a pixel
  const points = [home, ...lit.map((d) => WORLD.at[d.id]), ...ways.flat(), ...start.map((x) => WORLD.at[x.id])].filter(Boolean), box = h('div', { class: 'world-box' }, svg, h('div', { class: 'wa-shade' }), pins.map((x) => x.el));
  new ResizeObserver(([e]) => {
    const { width: w, height: hgt } = e.contentRect;
    if (!w || !hgt) return;
    const o = placeOf(box), wide = w >= WIDE, [said, edge] = [words(), over()].map((el) => { const t = el && placeOf(el); return t ? { x0: t.x0 - o.x0, y0: t.y0 - o.y0, x1: t.x1 - o.x0, y1: t.y1 - o.y0 } : null; });
    box.classList.toggle('wide', wide);
    const foot = Math.max(0, ...[wide ? null : said, edge].filter(Boolean).map((t) => hgt - t.y0)), b = worldBox(points, { w, h: hgt, foot, left: wide && said ? said.x1 + 12 : 0 }), k = b.w / w;
    svg.setAttribute('viewBox', [b.x, b.y, b.w, b.h].map((v) => v.toFixed(1)).join(' '));
    svg.style.setProperty('--k', k.toFixed(4));
    for (const { el } of pins) el.hidden = false;
    const put = spread(pins.map(({ p, el }) => { const name = el.lastChild, r = el.firstChild.offsetWidth / 2; return { x: (p[0] - b.x) / k, y: (p[1] - b.y) / k, r, lw: name.offsetWidth, lh: name.offsetHeight + 3 }; }), { w, h: hgt, taken: [said, edge].filter(Boolean) });
    stems.replaceChildren();
    pins.forEach(({ p, el }, i) => {
      el.hidden = !put[i];
      if (!put[i]) return;
      // One that had to go up has its name on top, so the photo stays next to its place
      const name = el.lastChild.offsetHeight + 3, up = (p[1] - b.y) / k - put[i].y > name, top = put[i].y + (up ? name : 0), x = b.x + put[i].x * k, y = b.y + top * k;
      el.classList.toggle('up', up);
      el.style.translate = `${put[i].x.toFixed(1)}px ${top.toFixed(1)}px`;
      if (Math.hypot(x - p[0], y - p[1]) > 4 * k) stems.append(s('path', { class: 'wa-stem', d: `M${p[0]},${p[1]} L${x.toFixed(1)},${y.toFixed(1)}`, style: `--wait:${el.style.getPropertyValue('--wait')}` }));
    });
  }).observe(box);
  return box;
}
