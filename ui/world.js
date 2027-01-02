// The world of Got a Plan: the evening map behind the card in the chat, the start page and the steps of a new trip.
// Countries come pre-drawn (src/world.mjs, at build time); one too small for the map is a dot.
import WORLD from 'pinroute:world';
import { DESTS, destById, atBest } from '../src/discover.mjs';
import { h, s, today } from './dom.js';
import { onWorld, hops, worldBox, spread, farApart } from './globe.js';
import { wantPhoto } from './photo.js';
import { reduced } from './motion.js';

// What stands for a country in a picture: the place it is known by, in Got a Plan's own photo of it
export const faceOf = (id) => { const f = WORLD.face[id]; return f ? { name: f[0], lat: f[1], lon: f[2], kind: 'place' } : null; };

// Countries to begin with: some of those at their best two months from now (0 to 11), far enough from each other that a
// pin each finds room on the map
export const soon = () => (Number(today().slice(5, 7)) + 1) % 12;
export const starters = () => farApart(atBest(soon()).filter((d) => WORLD.at[d.id]), (d) => WORLD.at[d.id]);

// The world as a picture: gold for where it goes, and a photo of every place on it.
//   to: countries of Got a Plan's list, lit, with a flight to each from `from` ([lon, lat]); say(id): a word under its name
//   trips: [{ at: its places in order ([lon, lat]), name, pic, go }], each a line of dots with a pin at its first place
//   start: countries to begin with, [{ id, label, go }], a pin each
//   glow(id): 3 to 0, how good a country is, shown by how golden it is; pick(id): a click on a country, which title(d) names
//   whole: the whole world is in the picture, not only the part with the places on it
// go: what a tap on the pin does; without one it is only to look at. words(): the element with the words on the picture,
// under the map on a narrow one and beside it on a wide one; over(): what stands over its lower edge. most: how many
// pins at once. onPhoto: called when a picture has come.
// set(the same, changed) shows something else on the same map: what stays stays, what is new comes in, and the view moves
// from what it shows to what it should, also out of the middle of a move
const PINS = 6, WIDE = 620, MOVE = 700;
let offs = 0;                            // lines off the map so far: each has a colour of its own, by number
// Where an element stands in its page, whatever moves it just now as it comes in
function placeOf(el) { let x = 0, y = 0; for (let e = el; e; e = e.offsetParent) { x += e.offsetLeft; y += e.offsetTop; } return { x0: x, y0: y, x1: x + el.offsetWidth, y1: y + el.offsetHeight }; }
const apart = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]), slow = (t) => (t < 0.5 ? 4 * t ** 3 : 1 - (2 - 2 * t) ** 3 / 2);
export function worldArt(first) {
  const svg = s('svg', { class: 'world-art', 'aria-hidden': 'true', focusable: 'false' }), [land, routes, stems, marks] = ['wa-land', null, null, null].map((c) => s('g', { class: c }));
  const box = h('div', { class: 'world-box' }, svg, h('div', { class: 'wa-shade' })), lands = new Map(), things = new Map(), pins = new Map();
  for (const [id, d] of Object.entries(WORLD.countries)) lands.set(id, s('path', { d }));
  for (const { id } of DESTS) if (!lands.has(id)) lands.set(id, s('circle', { class: 'isle', cx: WORLD.at[id][0], cy: WORLD.at[id][1] }));
  land.append(...lands.values());
  svg.append(land, routes, stems, marks);
  land.addEventListener('click', (e) => { const id = [...lands].find(([, el]) => el === e.target)?.[0]; if (o.pick && destById(id)) o.pick(id); });
  let o = {}, all = [], view = null, frame = 0, setAt = 0, leaving = [];

  // What is on the map: each has a key, its dots, the ways between them and a pin, and how long its dots and pin wait for the lines
  const list = () => {
    const at = (p) => onWorld(WORLD, p), home = o.from && at(o.from), known = (id) => WORLD.at[id] && destById(id);
    return [
      home && { key: `from ${o.from}`, dots: [home], from: true },
      ...(o.to || []).filter(known).map((id) => { const d = destById(id); return { key: `to ${id} ${o.from || ''}`, dots: [WORLD.at[id]], ways: home ? hops(WORLD, o.from, [d.lon, d.lat]) : [], late: home ? [620, 700] : [0, 120], pin: { name: d.name, pic: faceOf(id), say: o.say?.(id) } }; }),
      ...(o.trips || []).filter((t) => t.at.length).map((t) => {
        const p = t.at.map(at);
        return { key: `trip ${JSON.stringify([t.name, t.at])}`, dots: p.filter((q, i) => !p.slice(0, i).some((x) => apart(x, q) < 3)), ways: p.slice(1).flatMap((q, i) => (apart(p[i], q) > 1 ? hops(WORLD, t.at[i], t.at[i + 1]) : [])), late: [0, 300], pin: t, all: p };
      }),
      ...(o.start || []).filter((x) => known(x.id)).map((x) => ({ key: `start ${x.id}`, dots: [], all: [WORLD.at[x.id]], late: [0, 120], pin: { name: destById(x.id).name, pic: faceOf(x.id), ...x } })),
    ].filter(Boolean);
  };
  const wait = (n, ms = 0) => `--wait:${Math.min(n, 8) * 120 + ms}ms`;
  // A line that goes off the map dissolves on its way, so none ends in the open sea
  const line = ({ d, here, off }, n) => {
    const id = off && `wa-off-${++offs}`, els = ['wa-glow', 'wa-line'].map((cls) => s('path', { class: cls, d, pathLength: 1, style: `${wait(n)}${off ? `;stroke:url(#${id})` : ''}` }));
    if (off) {
      const g = s('linearGradient', { id, class: 'wa-off', gradientUnits: 'userSpaceOnUse', x1: here[0], y1: here[1], x2: off[0], y2: off[1] });
      g.append(s('stop', { offset: 0.25 }), s('stop', { offset: 0.9, 'stop-opacity': 0 }));
      els.unshift(g);
    }
    routes.append(...els);
    return els;
  };
  const draw = (t, n) => {
    const dots = t.dots.map((p) => s('circle', { class: `wa-dot${t.from ? ' from' : ''}`, cx: p[0].toFixed(1), cy: p[1].toFixed(1), style: wait(n, t.late?.[0]) }));
    marks.append(...dots);
    return { els: [...(t.ways || []).flatMap((way) => line(way, n)), ...dots], at: performance.now() };
  };
  const pinOf = ({ key, pin: { name, pic, label = name, go = null }, late, all: [p] = [], dots }, n) => {
    const style = wait(n, late[1]), ph = h('span', { class: 'wa-ph' }), said = h('small'), stem = s('path', { class: 'wa-stem', style });
    const el = h(go ? 'button' : 'span', { class: 'wa-pin', style, 'aria-label': go && label, onclick: go }, ph, h('b', {}, h('span', { text: name }), said));
    if (pic) wantPhoto(pic, (x) => { if (x) { ph.append(h('img', { src: x.photo, alt: '', draggable: 'false', referrerpolicy: 'no-referrer' })); o.onPhoto?.(x); } else el.classList.add('bare'); }); else el.classList.add('bare');
    stems.append(stem); box.append(el);
    return { key, els: [el, stem], el, stem, said, p: p || dots[0], at: performance.now() };
  };

  // Dots, lines and pins keep their size on screen whatever part of the world is shown: --k map units a pixel. e: how far
  // the pins are from where they stood beside their places to where they go
  const show = (b, w, e = 1) => {
    const k = b.w / w;
    view = b;
    svg.setAttribute('viewBox', [b.x, b.y, b.w, b.h].map((v) => v.toFixed(2)).join(' '));
    svg.style.setProperty('--k', k.toFixed(4));
    for (const t of pins.values()) {
      if (t.el.hidden || !t.was) { t.stem.removeAttribute('d'); continue; }
      t.now = t.was.map((v, i) => v + (t.off[i] - v) * e);
      const x = (t.p[0] - b.x) / k + t.now[0], y = (t.p[1] - b.y) / k + t.now[1];
      t.el.style.translate = `${x.toFixed(1)}px ${y.toFixed(1)}px`;
      if (Math.hypot(...t.now) > 4) t.stem.setAttribute('d', `M${t.p} L${(b.x + x * k).toFixed(1)},${(b.y + y * k).toFixed(1)}`); else t.stem.removeAttribute('d');
    }
  };
  const lay = (move) => {
    const w = box.clientWidth, hgt = box.clientHeight;
    if (!w || !hgt) return;
    const at = placeOf(box), [said, edge] = [o.words?.(), o.over?.()].map((el) => { const t = el && placeOf(el); return t ? { x0: t.x0 - at.x0, y0: t.y0 - at.y0, x1: t.x1 - at.x0, y1: t.y1 - at.y0 } : null; }), wide = !!said && w >= WIDE;
    box.classList.toggle('wide', wide);
    box.classList.toggle('bare', !said);
    const lit = new Set(o.to);
    for (const [id, el] of lands) { const c = [el.localName === 'circle' ? 'isle' : '', lit.has(id) ? 'on' : o.glow ? `g${o.glow(id)}` : '', o.pick && destById(id) ? 'go' : ''].filter(Boolean).join(' '); if (el.getAttribute('class') !== c) el.setAttribute('class', c); }
    for (const el of leaving) { el.classList.add('gone'); setTimeout(() => el.remove(), 160); }
    leaving = [];
    const foot = Math.max(0, ...[wide ? null : said, edge].filter(Boolean).map((t) => hgt - t.y0)), b = worldBox(o.whole ? [] : all.flatMap((t) => t.all || t.dots), { least: o.least, w, h: hgt, foot, left: wide ? said.x1 + 12 : 0 }), k = b.w / w, list = [...pins.values()];
    for (const t of list) t.el.hidden = false;
    const put = spread(list.map(({ p, el }) => { const name = el.lastChild, r = el.firstChild.offsetWidth / 2; return { x: (p[0] - b.x) / k, y: (p[1] - b.y) / k, r, lw: name.offsetWidth, lh: name.offsetHeight + 3 }; }), { w, h: hgt, taken: [said, edge].filter(Boolean) });
    list.forEach((t, i) => {
      t.el.hidden = !put[i];
      if (!put[i]) { t.now = null; return; }
      // One that had to go up has its name on top, so the photo stays next to its place
      const name = t.el.lastChild.offsetHeight + 3, x = (t.p[0] - b.x) / k, y = (t.p[1] - b.y) / k, up = y - put[i].y > name;
      t.el.classList.toggle('up', up);
      t.off = [put[i].x - x, put[i].y + (up ? name : 0) - y];
      t.was = t.now || t.off;
    });
    cancelAnimationFrame(frame); frame = 0;
    if (!move || !view || reduced()) return show(b, w);
    const tall = view.w * hgt / w, from = { ...view, y: view.y + (view.h - tall) / 2, h: tall }, began = performance.now(), step = (now) => {
      const e = slow(Math.min(1, Math.max(0, now - began) / MOVE));
      frame = e < 1 ? requestAnimationFrame(step) : 0;
      show(Object.fromEntries(Object.entries(b).map(([c, v]) => [c, from[c] + (v - from[c]) * e])), w, e);
    };
    step(began);
  };
  box.set = (next) => {
    o = next; all = list();
    const now = performance.now(), pinned = all.filter((t) => t.pin).slice(0, o.most || PINS), fresh = all.filter((t) => t.pin && !things.has(t.key)).map((t) => t.key), nth = (t) => Math.max(0, fresh.indexOf(t.key));
    for (const [map, want, make] of [[things, all, draw], [pins, pinned, pinOf]]) {
      const keys = new Set(want.map((t) => t.key));
      for (const [key, t] of map) if (!keys.has(key)) { leaving.push(...t.els); map.delete(key); if (t.el) t.el.firstChild.style.viewTransitionName = ''; }
      for (const t of want) if (!map.has(t.key)) map.set(t.key, make(t, nth(t))); else for (const el of map.get(t.key).els) el.style.setProperty('--since', `${Math.round(now - map.get(t.key).at)}ms`);
    }
    for (const t of pinned) pins.get(t.key).said.textContent = t.pin.say || '';
    if (o.title) for (const d of DESTS) { const el = lands.get(d.id), t = el.firstChild || el.appendChild(s('title')), said = o.title(d); if (t.textContent !== said) t.textContent = said; }
    setAt = now;
    if (view) requestAnimationFrame(() => lay(true));       // once what it goes by is on the page
  };
  // The country a pointer or the keyboard is on in a list beside the map
  box.hot = (id, on) => lands.get(id)?.classList.toggle('hot', on);
  new ResizeObserver(() => lay(!!frame || performance.now() - setAt < 200)).observe(box);
  box.set(first);
  return box;
}
