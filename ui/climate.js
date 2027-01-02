// What the weather is like in each month of the year, for the months to tap on the Best time step (monthGrid in
// newtrip.js): the day and night temperature as a capsule coloured from cold blue to hot coral, the sun and the rain as a
// golden and a blue bar under it and, for a coast, the sea temperature. Ten-year averages from Open-Meteo, looked up once
// by the server (country_weather) and kept.
import { call, render } from './core.js';
import { h } from './dom.js';
import { MONTHS } from '../src/discover.mjs';

const C = { data: {}, shown: {} };           // shown: key → when it was first drawn, so a redraw goes on from there

// Temperature to colour: a few fixed stops, blended
const STOPS = [[-10, [94, 129, 214]], [3, [111, 170, 214]], [12, [102, 191, 178]], [20, [236, 196, 84]], [27, [241, 147, 86]], [34, [221, 89, 63]]];
export function tempColor(t) {
  if (t <= STOPS[0][0]) return `rgb(${STOPS[0][1]})`;
  for (let i = 1; i < STOPS.length; i++) {
    const [b, cb] = STOPS[i], [a, ca] = STOPS[i - 1];
    if (t <= b) { const k = (t - a) / (b - a); return `rgb(${ca.map((x, j) => Math.round(x + (cb[j] - x) * k)).join(' ')})`; }
  }
  return `rgb(${STOPS.at(-1)[1].join(' ')})`;
}
const deg = (t) => `${Math.round(t)}°`;

async function load(key, args) {
  C.data[key] = 'loading';
  try { C.data[key] = (await call('country_weather', args)).structuredContent; }
  catch (e) { C.data[key] = { error: e.message || String(e) }; }
  render();
}

// Room for a month's weather while it is looked up, as tall as it will be: the sea is looked up for a country with beaches
export const climateRoom = (d) => [h('span', { class: 'ctrack wait' }), h('span', { class: 'cbars' }), d.tags.includes('beach') ? h('span', { class: 'csea', text: '\u00a0' }) : null];

// d: the country; airport: a focus area's airport, if any. Null while it is looked up; { again } when it could not be; else
// { draws(m), warm(m), says(m) }: a month's weather (0 to 11) to draw, its days' temperature alone, and all of it in words,
// each null for a month without numbers; keys: what the marks mean; peaks: the warmest, driest and sunniest month; about: where
// the numbers are from; since: how long ago, in milliseconds, it was first shown
export function climateOf(d, airport) {
  const key = `${d.id}|${airport || ''}`;
  if (C.data[key] === undefined) queueMicrotask(() => load(key, { country: d.id, ...(airport ? { airport } : {}) }));
  const v = C.data[key];
  if (v === undefined || v === 'loading') return null;
  if (v.error) return { again: () => { delete C.data[key]; render(); } };
  const c = v.climate, all = c.months.filter(Boolean), of = (run) => (m) => (c.months[m] ? run(c.months[m]) : null);
  const tMin = Math.min(...all.map((w) => w.lo)), tMax = Math.max(...all.map((w) => w.hi));
  const span = Math.max(8, tMax - tMin), lo0 = tMin - span * 0.06, range = span * 1.12, up = (t) => ((t - lo0) / range) * 100;
  const rainMax = Math.max(120, ...all.map((w) => w.rain)), hasSea = all.some((w) => w.sea != null), hasSun = all.some((w) => w.sun != null);
  const bar = (cls, part) => h('i', { class: cls, style: `height:${Math.max(4, Math.min(1, part) * 100).toFixed(1)}%` });
  const words = (w) => `${deg(w.lo)} to ${deg(w.hi)}C, ${w.rain} mm of rain on ${w.wet} days${w.sun != null ? `, ${w.sun} hours of sun a day` : ''}${w.sea != null ? `, sea ${deg(w.sea)}C` : ''}`;
  const peak = (what, k, unit, by = 1) => { const [w, m] = c.months.map((x, i) => [x, i]).filter(([x]) => x?.[k] != null).sort(([a], [b]) => by * (b[k] - a[k]))[0]; return `${what} in ${MONTHS[m]} (${unit(w[k])})`; };
  const peaks = [peak('warmest', 'hi', deg), peak('driest', 'rain', (v) => `${v} mm`, -1), hasSun && peak('sunniest', 'sun', (v) => `${v} h a day`), hasSea && peak('the sea warmest', 'sea', deg)].filter(Boolean).join(', ');
  C.shown[key] ??= performance.now();
  // A mouse resting on a month gets it in words; the screen reader has them from the button's name
  return {
    since: performance.now() - C.shown[key],
    draws: of((w) => [
      h('span', { class: 'ctrack', 'aria-hidden': 'true', title: words(w) },
        h('span', { class: 'ccap', style: `bottom:${up(w.lo).toFixed(1)}%;height:${Math.max(6, up(w.hi) - up(w.lo)).toFixed(1)}%;background:linear-gradient(to top, ${tempColor(w.lo)}, ${tempColor(w.hi)})` },
          h('b', { class: 'chi', text: deg(w.hi) }), h('b', { class: 'clo', text: deg(w.lo) }))),
      h('span', { class: 'cbars', 'aria-hidden': 'true', title: words(w) }, hasSun ? bar('csun', (w.sun ?? 0) / 13) : null, bar('crain', w.rain / rainMax)),
      hasSea ? h('span', { class: 'csea', 'aria-hidden': 'true', text: w.sea != null ? deg(w.sea) : '–' }) : null]),
    warm: of((w) => h('span', { class: 'cwarm', 'aria-hidden': 'true', title: words(w), style: `--t:${tempColor(w.hi)}`, text: deg(w.hi) })),
    says: of(words),
    keys: [['k-temp', 'Day and night °C'], hasSun && ['k-sun', 'Sun'], ['k-rain', 'Rain'], hasSea && ['k-sea', 'Sea °C']].filter(Boolean),
    peaks: `${peaks[0].toUpperCase()}${peaks.slice(1)}.`,
    about: `Averages for ${c.years} around ${v.place || v.airport}, from ${c.source.replace(/ \(.*\)$/, '')}.`,
  };
}
