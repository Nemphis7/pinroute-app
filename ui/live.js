// The real map under the route stage: vector tiles from OpenFreeMap drawn by MapLibre, so it zooms into streets and
// names instead of enlarging a picture. It sits over the drawn stage (ui/stage.js), which stays as the first thing
// on screen and as the fallback: if the tiles or WebGL don't come within a few seconds, nothing changes for the traveller.
// The route (legs, pins, the other options) is laid on top as map layers and markers; the camera flies like the drawn one.
// The route lies in the evening green with its way in gold; a city is seen at an angle, its houses standing up from the
// streets, in the light of the part of the day being read (ui/light.js).
import maplibregl from 'maplibre-gl';
import { BedDouble } from 'lucide';
import { icon } from './dom.js';
import { arc } from './arc.js';
import { placeLabels, labelItems, placeSides } from './labels.js';
import { townOf } from './town.js';
import { cityOnMap, inTown, dayPath } from './city.js';
import { fitCam } from './camera.js';
import { lightFor, lightOf, paintOf, houses, housePaint, NOT_NEEDED } from './light.js';
import { wantPhoto, creditText } from './photo.js';

export const TILE_HOST = 'https://tiles.openfreemap.org';
const STYLE = `${TILE_HOST}/styles/positron`;
const reduced = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
const dark = () => document.documentElement.dataset.theme === 'dark';
const TIMEOUT = 9000;
const CLOSE = 10.4;                                        // from this zoom on the map shows a city, not a route
const FAR = 8;                                             // below it the country around: a city's places are one spot there
const WIDE = 9.2;                                          // how close a stop is looked at that is a whole region
const CREDIT = 6000;                                       // how long the map's credit is read out before it folds into its (i)
const TILT = { route: 24, city: 54, spot: 58 };            // how far the camera leans: on the route, in a city, at one place in it
const TURNS = [-18, 14, -10, 20];                          // which way it looks there: a little to the side, another way each day

const OWN = ['ghosts', 'legs', 'way'];                      // the sources drawn on top of the map's own
const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
const lonlatOk = (p) => Array.isArray(p) && Number.isFinite(p[0]) && Number.isFinite(p[1]);

// A city to open in: its places, one or two together with the town they are in, or the town itself. One known only by its
// airport has no such place until the map has named it
const inCity = (c, list = []) => { const town = townOf(list.filter(lonlatOk)); return c.about ? null : { points: town.length > 2 ? town : [...town, c.at], max: town.length ? 15.2 : c.island ? CLOSE : 12 }; };

const SHARP = 2;                                           // dots drawn per pixel at most: a third is not seen on a map and costs a phone half its frames
const part = (points, f) => {                              // the first part of a line, f of 1
  const at = f * (points.length - 1), i = Math.floor(at), a = points[i], b = points[i + 1];
  return b ? [...points.slice(0, i + 1), [a[0] + (b[0] - a[0]) * (at - i), a[1] + (b[1] - a[1]) * (at - i)]] : points;
};

// host: the element the map fills. cb: { onPick(sel), onHover(i, on), onGhost(id), onPlace(name), onGrab(), onTurn(degrees), onReady(), onFail() }
// start: the points the map should open on (the trip), so it never loads the world first; town: { city, list }, the city and
// its places to open in instead
export function createLive(host, cb, start = [], town = null) {
  const L = { map: null, ready: false, dead: false, o: null, markers: [], playing: -1, key: '', trip: '', drawn: 1, loaded: false, worn: [], base: new Map(), places: [], ghostsBound: false, flight: 0, found: new Map(), seek: 0, way: '', still: null, light: '', last: null, holes: false };
  let timer = 0, refit = 0, credit = 0, ro = null, mo = null, frame = 0, later = 0, walk = 0, pen = 0;
  const halt = () => { clearTimeout(timer); clearTimeout(refit); clearTimeout(credit); clearTimeout(later); for (const id of [frame, walk, pen]) cancelAnimationFrame(id); try { ro?.disconnect(); mo?.disconnect(); } catch { /* not there yet */ } };
  const fail = () => { if (L.dead) return; L.dead = true; halt(); try { L.map?.remove(); } catch { /* gone */ } cb.onFail?.(); };

  let map;
  try {
    const into = town && inCity(town.city, town.list), pts = (into?.points || start).filter(lonlatOk), how = into ? { max: into.max, tilt: TILT.city, turn: TURNS[0] } : { max: 8.5, tilt: TILT.route };
    map = new maplibregl.Map({ container: host, attributionControl: false, ...(pts.length ? { ...see(pts, how), pitch: how.tilt, bearing: how.turn || 0 } : { center: [10, 30], zoom: 2 }), pixelRatio: Math.min(window.devicePixelRatio || 1, SHARP),
      dragRotate: false, pitchWithRotate: false, touchPitch: false, fadeDuration: reduced() ? 0 : 200, maxZoom: 17 });
    map.setStyle(STYLE, { transformStyle: (_, next) => dress(next) });
  } catch { fail(); return null; }
  L.map = map;
  host.__map = map;                                       // for the tests and a look in the console
  // The map made larger or smaller shows the same places again, once it rests; a view the traveller chose stays as it is
  ro = new ResizeObserver(() => {
    if (L.dead) return;
    map.resize();
    clearTimeout(refit);
    refit = setTimeout(() => { if (!L.dead && L.last) fly(L.last.points, 320, L.last.how); }, 120);
  });
  ro.observe(host);
  map.touchZoomRotate.disableRotation();
  map.addControl(new maplibregl.AttributionControl({ compact: true }), 'bottom-right');
  // The wait doesn't run while the tab is in the background: nothing draws there, which is not a failure
  const wait = () => { timer = setTimeout(() => { if (L.ready || L.dead) return; if (document.hidden) wait(); else fail(); }, TIMEOUT); };
  wait();
  // A style that won't load, before or after the map was shown, ends the real map; a tile that fails is left to the wait
  map.on('error', (e) => { if (e.tile) L.holes = true; if (/style|sprite|glyph/i.test(String(e?.error?.message || e?.error || '')) && !map.isStyleLoaded()) fail(); });
  for (const ev of ['dragstart', 'zoomstart', 'pitchstart']) map.on(ev, (e) => { if (e.originalEvent) { L.seek += 1; L.last = null; cb.onGrab?.(); } });
  // While the map moves or zooms, and after a resize, the stop names make room for each other again (once a frame)
  for (const ev of ['move', 'moveend', 'resize']) map.on(ev, () => soon());
  map.on('zoom', near);
  map.on('rotate', () => cb.onTurn?.(map.getBearing()));
  map.on('webglcontextlost', () => cb.onLost?.());         // the browser took it back for another map
  map.on('load', () => { L.loaded = true; layers(); if (L.o) draw(); else shine(); });
  // Ready only when tiles really drew: with no worker or no network the style loads but the map stays empty
  const settle = () => {
    if (L.dead || L.ready) return;
    let drawn = false;
    try { drawn = map.queryRenderedFeatures().some((f) => !OWN.includes(f.source)); } catch { /* not drawn yet */ }
    if (drawn) { L.ready = true; clearTimeout(timer); trace(); cb.onReady?.(); } else map.once('idle', () => setTimeout(settle, 400));
  };
  const showCredit = (open) => { const c = host.querySelector('.maplibregl-ctrl-attrib'); c?.toggleAttribute('open', open); c?.classList.toggle('maplibregl-compact-show', open); };
  map.once('idle', settle);
  // Dark or light look: the same map, turned down
  mo = new MutationObserver(() => { if (!L.dead && L.loaded) shine(); });
  mo.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });

  // The map's own style in the planner's colours before any of it shows, without what a holiday doesn't need, and with its
  // houses standing up
  function dress(style) {
    const c = lightFor('night', dark()), town = style.layers.find((l) => l['source-layer'] === 'building');
    L.worn = style.layers.filter((l) => !NOT_NEEDED.test(l.id)).map((l) => { const { 'fill-pattern': _, ...paint } = l.paint || {}; return { ...l, paint: { ...paint, ...Object.fromEntries(paintOf(l, c)) } }; });
    const names = L.worn.findIndex((l) => l.type === 'symbol'), at = names < 0 ? L.worn.length : names;
    return { ...style, transition: { duration: reduced() ? 0 : 900, delay: 0 }, layers: [...L.worn.slice(0, at), ...(town ? [houses(town.source)] : []), ...L.worn.slice(at)] };
  }
  // The light on the map: the evening green over the route, daylight once the camera is down in a city, as the part of the
  // day being read has it. It changes while the camera is on its way
  function shine() {
    const name = map.getZoom() >= (L.o?.city ? FAR : CLOSE) ? lightOf(L.o?.slot) : 'night', key = `${name}|${dark()}`;
    if (key === L.light || !L.loaded) return;
    L.light = key;
    const c = lightFor(name, dark()), put = (id, prop, value) => { if (map.getLayer(id)) map.setPaintProperty(id, prop, value, { validate: false }); };
    host.dataset.tone = c.tone;
    for (const l of L.worn) for (const [prop, value] of paintOf(l, c)) put(l.id, prop, value);
    put('houses', 'fill-extrusion-color', housePaint(c));
    for (const id of ['leg-ground', 'leg-flight', 'way-line']) put(id, 'line-color', c.line);
    for (const id of ['leg-glow', 'way-glow']) put(id, 'line-color', c.glow);
    put('ghost-line', 'line-color', c.name);
    map.setLight({ anchor: 'map', position: [1.4, { morning: 100, evening: 260 }[name] || 200, name === 'noon' ? 40 : 55], color: '#ffffff', intensity: 0.45 });       // from the east in the morning, from the west in the evening
  }

  function layers() {
    const c = lightFor('night', dark());
    for (const id of OWN) map.addSource(id, { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
    const line = (id, source, paint, { filter, cap = 'round' } = {}) => map.addLayer({ id, type: 'line', source, ...(filter && { filter }), layout: { 'line-cap': cap, 'line-join': 'round' }, paint });
    line('ghost-line', 'ghosts', { 'line-color': c.name, 'line-opacity': 0.6, 'line-width': 2, 'line-dasharray': [0.5, 2.5] });
    line('ghost-hit', 'ghosts', { 'line-color': '#000', 'line-opacity': 0, 'line-width': 20 });
    line('leg-glow', 'legs', { 'line-color': c.glow, 'line-opacity': 0.5, 'line-width': ['case', ['get', 'sel'], 17, 11], 'line-blur': 9 });
    line('leg-ground', 'legs', { 'line-color': c.line, 'line-width': ['case', ['get', 'sel'], 5, 3.4] }, { filter: ['!', ['get', 'flight']] });
    line('leg-flight', 'legs', { 'line-color': c.line, 'line-width': ['case', ['get', 'sel'], 4.4, 3], 'line-dasharray': [2, 1.4] }, { filter: ['get', 'flight'], cap: 'butt' });
    // The way through a day in the city, from one place to the next
    line('way-glow', 'way', { 'line-color': c.glow, 'line-opacity': 0.75, 'line-width': 16, 'line-blur': 12 });
    line('way-line', 'way', { 'line-color': c.line, 'line-width': 4.5 });
    map.on('click', 'ghost-hit', (e) => { const id = e.features?.[0]?.properties?.id; if (id) cb.onGhost?.(id); });
    map.on('mouseenter', 'ghost-hit', () => { map.getCanvas().style.cursor = 'pointer'; });
    map.on('mouseleave', 'ghost-hit', () => { map.getCanvas().style.cursor = ''; });
  }

  // The names of the stops, so the map's own label for the same town doesn't double the pin's
  function quiet(names) {
    const lower = names.map((n) => String(n).toLowerCase());
    const nameIn = (field) => ['in', ['downcase', ['coalesce', ['get', field], '']], ['literal', lower]];
    const named = ['any', nameIn('name'), nameIn('name:latin'), nameIn('name_en'), nameIn('name:en')];
    for (const l of map.getStyle().layers) {
      if (l.type !== 'symbol' || l['source-layer'] !== 'place') continue;
      if (!L.base.has(l.id)) L.base.set(l.id, l.filter ? structuredClone(l.filter) : null);
      const root = L.base.get(l.id), hide = ['!', named];
      try { map.setFilter(l.id, !lower.length ? root : root ? ['all', root, hide] : hide); } catch { /* a layer without the field */ }
    }
  }

  // A pin's photo, round, once it is there: a place without one keeps its number
  function photo(node, q) {
    wantPhoto(q, (p) => {
      if (!p || L.dead) return;
      const img = new Image(), box = el('span', 'lm-ph');
      img.alt = ''; img.draggable = false; img.referrerPolicy = 'no-referrer';
      if (p.credit) img.title = creditText(p.credit);
      box.append(img);
      img.addEventListener('load', () => { box.style.setProperty('--wait', `${Math.max(0, (Number(node.dataset.lands) || 0) - performance.now())}ms`); node.append(box); node.classList.add('photo'); soon(); cb.onPhoto?.(); }, { once: true });
      img.src = p.thumb || p.photo;
    });
  }
  function pin(x, id, at) {
    const node = el('button', 'lm-pin'), m = { id, node, num: el('b', 'lm-n'), sub: el('span', 'lm-s'), index: 0, nums: [] };
    node.type = 'button';
    node.append(m.num, el('span', 'lm-l', x.place), m.sub);
    node.addEventListener('click', (e) => { e.stopPropagation(); cb.onPick?.({ kind: 'stop', index: m.index }); });
    node.addEventListener('mouseenter', () => cb.onHover?.(m.index, true));
    node.addEventListener('mouseleave', () => cb.onHover?.(m.index, false));
    m.marker = new maplibregl.Marker({ element: node, anchor: 'center' }).setLngLat(at).addTo(map);
    return m;
  }

  function draw() {
    const o = L.o;
    if (!o || !L.loaded || L.dead) return;
    const stops = o.V.stops, ll = stops.map((x, i) => spot(i));
    const key = JSON.stringify([o.V.trip.id, ll, stops.map((x) => [x.place, x.nights, x.arrive]), o.V.legs.map((l) => [l.key, l.mode]), (o.ghosts || []).map((g) => g.id), !!o.still]);
    if (key !== L.key) {
      L.key = key;
      // One pin per place, with the numbers of all its stops; those that were there stay
      const was = new Map(L.markers.map((m) => [m.id, m])), here = new Map();
      stops.forEach((x, i) => {
        if (!lonlatOk(ll[i])) return;
        const at = ll[i].join(), id = `${x.place}|${at}`;
        if (here.has(at)) { here.get(at).nums.push(i + 1); return; }
        const m = was.get(id) || pin(x, id, ll[i]);
        was.delete(id);
        Object.assign(m, { index: i, nums: [i + 1] });
        m.sub.textContent = cb.subOf?.(x) || '';
        const pic = cb.picOf?.(x);
        if (pic && !m.asked) { m.asked = true; photo(m.node, pic); }
        here.set(at, m);
      });
      for (const m of was.values()) m.marker.remove();
      L.markers = [...here.values()];
      for (const m of L.markers) { m.num.textContent = m.nums.join('·'); m.node.dataset.stop = m.index; m.node.setAttribute('aria-label', `${stops[m.index].place}, stop ${m.nums[0]}`); }
      quiet(stops.filter((x, i) => lonlatOk(ll[i])).map((x) => x.place));
      const gh = [];
      for (const g of o.ghosts || []) {
        const pts = (g.lonlat || []).filter(lonlatOk);
        if (pts.length > 1) gh.push({ type: 'Feature', properties: { id: g.id }, geometry: { type: 'LineString', coordinates: pts } });
      }
      map.getSource('ghosts')?.setData({ type: 'FeatureCollection', features: gh });
      trace();
    }
  // The kept picks of the picked stop that have a position: small markers, the tapped one picked out
    // Diffed by name and place, so a change to the kept list brings in only what is new
    const places = (o.places || []).filter((q) => lonlatOk(q.lonlat)), wanted = new Map(places.map((q) => [`${q.name}|${q.lonlat}`, q]));
    for (const m of L.places) if (!wanted.has(m.id)) { m.marker.remove(); m.gone = true; }
    L.places = L.places.filter((m) => !m.gone);
    for (const [id, q] of wanted) {
      if (L.places.some((m) => m.id === id)) continue;
      const node = el('button', 'lm-place'); node.type = 'button'; node.tabIndex = -1; node.append(el('i'), el('b', null, q.name));      // the list beside the map has them all for the keyboard
      node.addEventListener('click', (e) => { e.stopPropagation(); cb.onPlace?.(e.pointerType === 'mouse' || !e.detail || e.target.closest('.lm-ph') ? q.name : under(e)); });
      L.places.push({ id, name: q.name, node, dot: node.firstChild, tag: node.lastChild, marker: new maplibregl.Marker({ element: node, anchor: 'center' }).setLngLat(q.lonlat).addTo(map) });
    }
    // Wanted ones stand out; in the chat card each carries the number of its photo
    for (const m of L.places) {
      const q = wanted.get(m.id);
      m.n = q.n || 0;
      m.node.classList.toggle('want', !!q.want); m.node.classList.toggle('n', !!q.n);
      for (const k of ['label', 'stay', 'home', 'faint']) m.node.classList.toggle(k, !!q[k]);
      if (q.pic && !m.asked) { m.asked = true; photo(m.node, q.pic); }      // in the chat those they want: the others have their number only, which leads to the photo under the map
      if (q.home) m.dot.replaceChildren(icon(BedDouble)); else m.dot.textContent = q.n ? String(q.n) : '';
      m.node.ariaLabel = q.n ? `${q.n}, ${q.name}` : q.name;
      // A place taking its number for a day drops in again, one after the other, as the way reaches it
      const day = q.n && o.day ? `${o.day}|${q.n}` : '';
      if (m.day !== day) { m.day = day; if (day) drop(m.node, Math.min(q.n, 8) * 110); }
    }
    way();
    near();
    mark();
  }
  // A finger's targets are larger than the pins and lie over each other in an old town: it means the pin nearest to it, one
  // of the day's own before one that steps back
  function under(e) {
    let best = null, least = Infinity;
    for (const m of L.places) {
      const b = m.node.getBoundingClientRect(), far = Math.hypot(b.left + b.width / 2 - e.clientX, b.top + b.height / 2 - e.clientY) + (m.node.classList.contains('faint') ? 8 : 0);
      if (far < least) { least = far; best = m.name; }
    }
    return best;
  }
  // Where a stop is on the map: a place that only had its airport's position stands where the map found it
  const known = (place, at) => `${place}|${at}`;
  const spot = (i) => { const at = (L.o.M.lonlat || [])[i], x = L.o.V.stops[i]; return (x?.about && L.found.get(known(x.place, at))?.at) || at; };
  // A pin comes down on its place, after a while when the way has to get there first
  function drop(node, wait = 0) {
    node.classList.remove('drop');
    void node.offsetWidth;
    node.style.setProperty('--wait', `${Math.round(wait)}ms`);
    node.dataset.lands = Math.round(performance.now() + wait);
    node.classList.add('drop');
    const ph = node.querySelector('.lm-ph');
    if (ph) { ph.style.setProperty('--wait', `${Math.round(wait)}ms`); ph.style.animation = 'none'; void ph.offsetWidth; ph.style.animation = ''; }
  }
  // A trip that comes on the map is drawn on it, once: the way goes from stop to stop, and each comes down as it is reached
  function trace() {
    const id = L.o?.V.trip.id;
    if (!L.ready || !id || L.trip === id) return;
    L.trip = id;
    cancelAnimationFrame(pen);
    L.drawn = 1;
    const legs = legsData().features.length;
    if (reduced() || !cb.fresh?.()) return;
    const ms = Math.min(L.o.still && L.o.city ? 1100 : 2400, 500 + legs * 420), t0 = performance.now() + 200;      // a card about a town goes on into it
    L.until = t0 + ms;
    for (const m of L.markers) drop(m.node, 100 + (ms * Math.min(m.index, legs)) / Math.max(1, legs));
    if (!legs) return;
    const step = (now) => {
      if (L.dead) return;
      const t = Math.min(1, Math.max(0, (now - t0) / ms));
      L.drawn = t;
      map.getSource('legs')?.setData(legsData());
      if (t < 1) pen = requestAnimationFrame(step);
    };
    L.drawn = 0;
    pen = requestAnimationFrame(step);
  }
  // Close in on a city its own pin and the route's lines give way to its places and streets; zoomed out they are back
  function near() {
    const z = map.getZoom(), at = z >= CLOSE ? 'city' : z >= FAR ? 'around' : 'far';
    if (host.dataset.near !== at) host.dataset.near = at;
    shine();
  }
  // The day's way draws itself once from place to place, then stays
  function way() {
    const o = L.o, line = !o.still && o.way?.length > 1 ? dayPath(o.way) : [], key = JSON.stringify(line);
    if (key === L.way) return;
    L.way = key;
    cancelAnimationFrame(walk);
    const put = (n) => map.getSource('way')?.setData({ type: 'FeatureCollection', features: n > 1 ? [{ type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: line.slice(0, n) } }] : [] });
    if (reduced() || !line.length) { put(line.length); return; }
    const t0 = performance.now() + 250, ms = Math.min(1400, 400 + o.way.length * 160);
    let was = -1;
    const step = (now) => {
      if (L.dead) return;
      const t = Math.min(1, Math.max(0, (now - t0) / ms)), n = Math.round(line.length * t);
      if (n !== was) { was = n; put(n); }
      if (t < 1) walk = requestAnimationFrame(step);
    };
    put(0);
    walk = requestAnimationFrame(step);
  }

  function legsData() {
    const o = L.o, ll = o.V.stops.map((x, i) => spot(i)), out = [];
    for (const l of o.V.legs) {
      const a = ll[l.after], b = ll[l.after + 1];
      if (l.after < 0 || l.after >= o.V.stops.length - 1 || !lonlatOk(a) || !lonlatOk(b) || (a[0] === b[0] && a[1] === b[1])) continue;
      const flight = l.mode === 'flight';
      out.push({ type: 'Feature', properties: { key: l.key, flight, sel: o.sel?.kind === 'leg' && o.sel.key === l.key }, geometry: { type: 'LineString', coordinates: flight ? arc(a, b) : [a, b] } });
    }
    if (L.drawn === 1) return { type: 'FeatureCollection', features: out };
    const far = L.drawn * out.length;                      // still being drawn: as far as it has got, leg after leg
    return { type: 'FeatureCollection', features: out.slice(0, Math.ceil(far)).map((f, i) => ({ ...f, geometry: { ...f.geometry, coordinates: part(f.geometry.coordinates, Math.min(1, far - i)) } })) };
  }

  // Selection and the pin being played, as classes and a fresh leg source
  function mark() {
    const o = L.o;
    if (!o || !L.loaded) return;
    map.getSource('legs')?.setData(legsData());
    // In a city the lines to the other stops fade as the streets come near, on a day already in the country around it
    const gone = o.day ? FAR : CLOSE + 0.4;
    for (const [id, full] of [['leg-glow', 0.5], ['leg-ground', 1], ['leg-flight', 1]]) if (map.getLayer(id)) map.setPaintProperty(id, 'line-opacity', o.city ? ['interpolate', ['linear'], ['zoom'], gone - 1.4, full, gone, 0] : full);
    for (const m of L.places) { m.node.classList.toggle('focus', o.focus?.name === m.name); m.node.classList.toggle('now', !o.focus && o.now === m.name); }
    for (const m of L.markers) {
      m.node.classList.toggle('sel', o.sel?.kind === 'stop' && o.sel.index === m.index);
      m.node.classList.toggle('play', L.playing === m.index);
      m.node.style.zIndex = m.node.classList.contains('sel') || m.node.classList.contains('play') ? 3 : 1;
    }
    soon();
  }

  // Stop names that would print over another name or another stop's badge give way (ui/labels.js); the badges all stay.
  // Measured on screen, after the markers have moved; a name not laid out yet (map hidden) keeps what it had.
  // (a few times a second while the camera flies: measuring them all costs more than drawing the map)
  function soon() {
    if (frame || later) return;
    if (map.isMoving() && !map.dragPan.isActive()) { later = setTimeout(() => { later = 0; declutter(); }, 120); return; }
    frame = requestAnimationFrame(() => { frame = 0; declutter(); });
  }
  function declutter() {
    if (L.dead) return;
    const box = (e) => { const r = e?.getBoundingClientRect(); return r && r.width ? { x: r.left, y: r.top, w: r.width, h: r.height } : null; };
    // The badge from the pin's own centre and the badge's laid-out size, not its drawn box: the badge drops in and grows
    // when picked, and a box measured mid-animation is smaller and higher than where it settles
    const badge = (m) => { const c = box(m.node), n = m.node.querySelector('.lm-n'); return c && n ? { x: c.x + c.w / 2 - n.offsetWidth / 2, y: c.y + c.h / 2 - n.offsetHeight / 2, w: n.offsetWidth, h: n.offsetHeight } : null; };
    const seen = photos();
    const items = labelItems(L.markers.map((m) => {
      const picked = m.node.classList.contains('sel') || m.node.classList.contains('play');
      return { badge: seen.get(m) || badge(m), label: box(m.node.querySelector('.lm-l')), sub: picked ? box(m.node.querySelector('.lm-s')) : null, nums: m.nums, picked };
    }));
    const shown = placeLabels(items);
    L.markers.forEach((m, i) => { if (items[i].label) m.node.classList.toggle('lm-quiet', !shown[i]); });
    // The areas, or their hotel, find room among each other and the stops that show (a town's own map hides its stop). On a
    // day its places do so in their order; one without room keeps its number, which the list explains
    const stage = host.closest('.stage'), oneDay = !!stage?.matches('.one-day'), view = box(host), named = L.places.filter((m) => ['label', 'focus', 'now'].some((k) => m.node.classList.contains(k)));
    if (!view || !named.length) return;
    if (oneDay) named.sort((a, b) => (a.n || 99) - (b.n || 99));
    const pins = named.map((m) => box(m.node)), stops = L.markers.length && getComputedStyle(L.markers[0].node).visibility === 'hidden' ? [] : items.flatMap((it, i) => [it.badge, shown[i] ? it.label : null]);
    const taken = [...stops, ...L.places.map((m) => seen.get(m)), ...['.maplibregl-ctrl-attrib', '.stage-days', '.trip-bar', '.stage-ctl'].map((q) => box(stage?.querySelector(q)))].filter(Boolean);       // the map's credit, the days and the buttons stay readable too
    const sides = placeSides(named.map((m, i) => ({ pin: pins[i], w: m.tag.offsetWidth, h: m.tag.offsetHeight, now: m.node.dataset.side,
      first: (oneDay ? ['focus', 'now'] : ['want', 'home', 'focus', 'now']).some((k) => m.node.classList.contains(k)) })), taken, view, oneDay ? L.places.filter((m) => m.node.classList.contains('home')).map((m) => box(m.node)).filter(Boolean) : []);
    named.forEach((m, i) => { if (!pins[i]) return; m.node.classList.toggle('lm-quiet', !sides[i]); if (sides[i]) m.node.dataset.side = sides[i]; });
  }

  // Photos that would lie on each other give way to their number: the one being read or picked is first, then the day's in
  // their order. Gives the room each one takes, laid out and not as drawn while it comes down. In the chat a place has its
  // photo on the map only while they want it
  function photos() {
    const out = new Map(), kept = [], has = (m, ...names) => names.some((k) => m.node.classList.contains(k));
    const loose = (m) => !!L.o?.still && !!m.n && !has(m, 'want');
    for (const m of L.places) if (loose(m)) m.node.classList.toggle('bare', has(m, 'photo'));
    const rank = (m) => (has(m, 'now', 'focus', 'sel', 'play') ? -1 : m.n || m.nums?.[0] || 50);
    for (const m of [...L.places, ...L.markers].filter((q) => has(q, 'photo') && !has(q, 'faint') && !loose(q)).sort((a, b) => rank(a) - rank(b))) {
      const r = m.node.getBoundingClientRect(), css = getComputedStyle(m.node), w = parseFloat(css.getPropertyValue('--ph')) || 0;
      if (!r.width || !w || css.visibility === 'hidden') continue;
      const b = { x: r.left + (r.width - w) / 2, y: r.top + r.height / 2 - (m.nums ? w / 2 : w + parseFloat(css.getPropertyValue('--stalk'))), w, h: w };      // a stop's lies on it, a place's stands over it
      const lies = kept.some((k) => { const x = Math.min(k.x + k.w, b.x + w) - Math.max(k.x, b.x), y = Math.min(k.y + k.h, b.y + w) - Math.max(k.y, b.y); return x > 0 && y > 0 && x * y > w * w * 0.24; });
      m.node.classList.toggle('bare', lies);
      if (!lies) { kept.push(b); out.set(m, b); }
    }
    return out;
  }
  // Room for what lies over the map: its buttons at the top or, on a low one, beside the places; at the bottom the days or
  // the bar of the trip, or the map's credit, over the edge of the page that covers a phone's map. tall: the photos that
  // stand over their places, half of which needs room beside the buttons too; round: half the photo that lies on a stop
  function pad(tall = 0, round = 0) {
    const foot0 = cb.foot?.();                             // the card in the chat: its name and stops stand over the lower part, and nothing else
    if (foot0) return { top: 24 + round + (tall && L.places.some((m) => m.n && m.node.classList.contains('want')) ? 44 : 6), bottom: foot0 + 12 + round, left: 34, right: 34 };
    const w = host.clientWidth || 600, h = host.clientHeight || 600, low = h < 340, half = h < 230 ? round / 2 : round, stage = host.closest('.stage'), side = low ? 28 : Math.min(56, w * 0.1);
    const beside = low ? (stage?.querySelector('.stage-ctl')?.offsetWidth || 0) + 24 + (tall && 22) : 0, lip = stage ? parseFloat(getComputedStyle(stage).getPropertyValue('--lip')) || 0 : 0;
    const foot = ['.trip-bar', '.stage-days'].map((q) => stage?.querySelector(q)).find((e) => e?.offsetHeight);
    const over = tall > 60 || h >= 230 ? tall : Math.min(tall, 30);      // a very low map: its places come first
    return { top: (low ? 20 : 64) + over + half, bottom: (foot ? h - foot.offsetTop + 12 : (low ? 36 : 44) + lip) + half, left: side, right: beside < w * 0.45 ? Math.max(side, beside) : side };
  }
  // The camera with some places in view, not closer than max, leaning and turned that much. In a city it leaves room for
  // the photos over its places, and more for the one of the place that is read about
  function see(points, { max = 12, tilt = 0, turn = 0 } = {}) { return fitCam(points, { w: host.clientWidth || 600, h: host.clientHeight || 400, pad: pad({ [TILT.city]: 56, [TILT.spot]: 104 }[tilt], tilt === TILT.route ? 24 : 0), pitch: tilt, bearing: turn, maxZoom: max }); }
  function fly(points, ms, how = {}) {
    const p = points.filter(lonlatOk);
    if (!p.length || !L.loaded) return Promise.resolve();
    map.resize();                                         // the map may just have changed size (chat card to full screen)
    L.last = { points: p, how };
    const dur = reduced() ? 0 : ms, id = ++L.flight, view = { tilt: TILT.route, turn: 0, ...how };
    return new Promise((done) => {
      // Done when this flight ends (an earlier one cut short ends too, but isn't ours), or a little after it should have
      const end = () => { map.off('moveend', onEnd); clearTimeout(t); done(); };
      const onEnd = (e) => { if (e.pinroute === id || !dur) end(); };
      const t = setTimeout(end, dur + 400);
      map.on('moveend', onEnd);
      map.flyTo({ ...see(p, view), pitch: view.tilt, bearing: view.turn, duration: dur, essential: false, curve: 1.3 }, { pinroute: id });
    });
  }
  const all = () => { const o = L.o; return [...o.V.stops.map((x, i) => spot(i)), ...(o.ghosts || []).flatMap((g) => g.lonlat || [])]; };
  // The place names on the map as far as it has loaded
  function names() {
    try {
      const source = map.getStyle().layers.find((l) => l['source-layer'] === 'place')?.source;
      return map.querySourceFeatures(source, { sourceLayer: 'place' }).filter((f) => f.geometry.type === 'Point').map((f) => ({ properties: f.properties, lonlat: f.geometry.coordinates }));
    } catch { return []; /* another style without them */ }
  }
  // The city by its name on the map; kept once found. last: every name around it is there, so a stop none of them has, and
  // no town stands at, is a region ("Tuscany") and looked at from further away
  function locate(c, last = false) {
    const key = known(c.place, c.at);
    if (L.found.has(key)) return L.found.get(key);
    const labels = names(), hit = cityOnMap(labels, c.place, c.at, c.about) || (last && (c.about || !inTown(labels, c.at)) ? { at: c.at, kind: 'region', zoom: WIDE } : null);
    if (hit) { L.found.set(key, hit); if (c.about) draw(); }
    return hit;
  }
  // The tiles in view are all here (true), or one failed or they have had their time. Asked after the next frame: a view
  // just jumped to has not even asked for its tiles yet, and would pass for complete
  const settled = (ms) => new Promise((done) => {
    const end = (e) => { clearTimeout(t); map.off('idle', end); done(!!e && !L.holes); }, t = setTimeout(end, ms);
    map.on('idle', end);
    map.triggerRepaint();
  });

  return Object.assign(L, {
    update(o) { L.o = o; draw(); },
    full(ms = 1100) { L.seek += 1; return L.o ? fly(all(), ms, { max: 9 }) : Promise.resolve(); },
    sel(sel, ms = 1100) {
      const o = L.o;
      if (!o) return Promise.resolve();
      const ll = o.V.stops.map((x, i) => spot(i));
      L.seek += 1;
      if (!sel) return fly(all(), ms, { max: 9 });
      if (sel.kind === 'stop') { const near = [sel.index - 1, sel.index, sel.index + 1].map((j) => ll[j]).filter(lonlatOk); return fly(near.length ? near : [ll[sel.index]], ms, { max: 10 }); }
      const l = o.V.legs.find((x) => x.key === sel.key);
      return l ? fly([ll[l.after], ll[l.after + 1]], ms, { max: 10 }) : fly(all(), ms, { max: 9 });
    },
    // Into a stop's city: its places close enough to tell streets apart, or the city itself while none are found.
    // c: { place, at, about, island }; list: the places to show ([lon, lat]); all: also the ones far out (a day trip);
    // day: which day of the trip, as each looks at the city another way
    async city(c, list = [], ms = 1100, { all: far = false, day = 0 } = {}) {
      const run = ++L.seek, still = () => run === L.seek && !L.dead, from = { tilt: TILT.city, turn: TURNS[day % TURNS.length] }, over = { tilt: TILT.route };
      let hit = locate(c);
      L.holes = false;
      if (list.length) {                                    // its places say where to look, one or two together with the town they are in
        const town = far ? list : townOf(list), mid = c.about && !hit ? null : hit && c.about ? hit.at : c.at;
        return fly(far || town.length > 2 || !mid || hit?.kind === 'region' ? town : [...town, mid], ms, { max: 15.2, ...from });
      }
      // A stop known only by its airport: a look around it first, until the map names the place
      if (!hit && c.about) { await fly([c.at], Math.min(ms, 600), { max: 8 }); const there = await settled(1800); if (!still()) return; hit = locate(c, there); }
      const go = (t) => { const max = hit?.zoom || (c.about ? WIDE : c.island ? CLOSE : 12); return fly([(c.about && hit?.at) || c.at], t, { max, ...(max > 11.5 ? from : over) }); };
      await go(ms);
      // Its size is known once the names around it are there: a village is looked at closer than a city
      if (!hit && still()) { const there = await settled(1500); if (!still()) return; hit = locate(c, there && !c.island); if (hit && Math.abs(hit.zoom - map.getZoom()) > 0.5) await go(600); }
    },
    // Up to a place that is read about, down among the houses; each day comes at it from another side
    spot(at, ms = 1100, day = 0) { L.seek += 1; return fly([at], ms, { max: 15, tilt: TILT.spot, turn: TURNS[day % TURNS.length] }); },
    focus(f, ms = 1100) { L.seek += 1; return f?.lonlat ? fly([f.lonlat], ms, { max: 15.6, tilt: TILT.city, turn: map.getBearing() }) : Promise.resolve(); },
    land(wait) { if (!reduced()) L.places.forEach((m, i) => drop(m.node, wait + Math.min(m.n || i, 8) * 110)); },       // the places of a town come down one after the other
    drawing: () => Math.max(0, (L.until || 0) - performance.now()),       // ms until the way is drawn
    play(i) { L.playing = i; mark(); },
    // OpenStreetMap's credit is read out for a few seconds, then folds into the (i) in the corner that opens it again. On the
    // card in the chat, which can't be pressed, it stays open
    credit(still) {
      if (!L.ready || L.still === still) return;
      L.still = still;
      clearTimeout(credit);
      showCredit(true);
      if (!still) credit = setTimeout(() => showCredit(false), CREDIT);
    },
    mark,
    declutter,
    destroy() { L.dead = true; halt(); try { map.remove(); } catch { /* gone */ } },
  });
}
