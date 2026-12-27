// The real map under the route stage: vector tiles from OpenFreeMap drawn by MapLibre, so it zooms into streets and
// names instead of enlarging a picture. It sits over the drawn stage (ui/stage.js), which stays as the first thing
// on screen and as the fallback: if the tiles or WebGL don't come within a few seconds, nothing changes for the traveller.
// The route (legs, pins, the other options) is laid on top as map layers and markers; the camera flies like the drawn one.
import maplibregl from 'maplibre-gl';
import { BedDouble } from 'lucide';
import { icon } from './dom.js';
import { arc } from './arc.js';
import { placeLabels, labelItems, placeSides } from './labels.js';
import { townOf } from './town.js';
import { cityOnMap, inTown, dayPath } from './city.js';

export const TILE_HOST = 'https://tiles.openfreemap.org';
const STYLE = { light: `${TILE_HOST}/styles/positron`, dark: `${TILE_HOST}/styles/dark` };
const reduced = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
const dark = () => document.documentElement.dataset.theme === 'dark';
const TIMEOUT = 9000;
const CLOSE = 10.4;                                        // from this zoom on the map shows a city, not a route
const FAR = 8;                                             // below it the country around: a city's places are one spot there
const WIDE = 9.2;                                          // how close a stop is looked at that is a whole region
const CREDIT = 6000;                                       // how long the map's credit is read out before it folds into its (i)

const OWN = ['ghosts', 'legs', 'way'];                      // the sources drawn on top of the map's own
const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
const TINT = {
  light: { land: '#f4f1e8', water: '#cdddd8', green: '#dce6cd', town: '#f0ebdd', house: '#e9e1cf', wall: '#ddd2ba', road: '#ffffff', lane: '#fffdf8', path: '#e6dcc6', edge: '#e2d8c3', name: '#46534c', sea: '#5a7d80' },
  dark: { land: '#171b19', water: '#22343b', green: '#1f2f26', town: '#1b201d', house: '#262c29', wall: '#323a36', road: '#46504a', lane: '#2f3733', path: '#2a312d', edge: '#262d29', name: '#a9b4ad', sea: '#76929c', street: '#828e87' },
};
const lonlatOk = (p) => Array.isArray(p) && Number.isFinite(p[0]) && Number.isFinite(p[1]);

// host: the element the map fills. cb: { onPick(sel), onHover(i, on), onGhost(id), onPlace(name), onGrab(), onReady(), onFail() }
// start: the points the map should open on (the trip), so it never loads the world first
export function createLive(host, cb, start = []) {
  const L = { map: null, ready: false, dead: false, o: null, markers: [], playing: -1, key: '', loaded: false, base: new Map(), places: [], pending: null, ghostsBound: false, flight: 0, found: new Map(), seek: 0, way: '', still: null, night: dark(), holes: false };
  let timer = 0, credit = 0, ro = null, mo = null, frame = 0, walk = 0;
  const fail = () => { if (L.dead) return; L.dead = true; clearTimeout(timer); clearTimeout(credit); cancelAnimationFrame(frame); cancelAnimationFrame(walk); try { ro?.disconnect(); mo?.disconnect(); } catch { /* not there yet */ } try { L.map?.remove(); } catch { /* gone */ } cb.onFail?.(); };

  let map;
  try {
    const pts = start.filter(lonlatOk), box = pts.length ? pts.reduce((b, q) => b.extend(q), new maplibregl.LngLatBounds(pts[0], pts[0])) : null;
    map = new maplibregl.Map({ container: host, style: STYLE[dark() ? 'dark' : 'light'], attributionControl: false, ...(box ? { bounds: box, fitBoundsOptions: { padding: pad(), maxZoom: 8.5 } } : { center: [10, 30], zoom: 2 }),
      dragRotate: false, pitchWithRotate: false, touchPitch: false, fadeDuration: reduced() ? 0 : 200, maxZoom: 17 });
  } catch { fail(); return null; }
  L.map = map;
  host.__map = map;                                       // for the tests and a look in the console
  ro = new ResizeObserver(() => { if (!L.dead) map.resize(); });
  ro.observe(host);
  map.touchZoomRotate.disableRotation();
  map.addControl(new maplibregl.AttributionControl({ compact: true }), 'bottom-right');
  // The wait doesn't run while the tab is in the background: nothing draws there, which is not a failure
  const wait = () => { timer = setTimeout(() => { if (L.ready || L.dead) return; if (document.hidden) wait(); else fail(); }, TIMEOUT); };
  wait();
  // A style that won't load, before or after the map was shown, ends the real map; a tile that fails is left to the wait
  map.on('error', (e) => { if (e.tile) L.holes = true; if (/style|sprite|glyph/i.test(String(e?.error?.message || e?.error || '')) && !map.isStyleLoaded()) fail(); });
  for (const ev of ['dragstart', 'zoomstart', 'pitchstart']) map.on(ev, (e) => { if (e.originalEvent) { L.seek += 1; cb.onGrab?.(); } });
  // While the map moves or zooms, and after a resize, the stop names make room for each other again (once a frame)
  for (const ev of ['move', 'moveend', 'resize']) map.on(ev, () => soon());
  map.on('zoom', near);
  map.on('webglcontextlost', () => cb.onLost?.());         // the browser took it back for another map
  map.on('load', () => { L.loaded = true; tint(); layers(); if (L.o) draw(); });
  // Ready only when tiles really drew: with no worker or no network the style loads but the map stays empty
  const settle = () => {
    if (L.dead || L.ready) return;
    let drawn = false;
    try { drawn = map.queryRenderedFeatures().some((f) => !OWN.includes(f.source)); } catch { /* not drawn yet */ }
    if (drawn) { L.ready = true; clearTimeout(timer); cb.onReady?.(); } else map.once('idle', () => setTimeout(settle, 400));
  };
  const showCredit = (open) => { const c = host.querySelector('.maplibregl-ctrl-attrib'); c?.toggleAttribute('open', open); c?.classList.toggle('maplibregl-compact-show', open); };
  map.once('idle', settle);
  // The theme changed (not just set again, as with every word from the host): the other style, then the route layers again
  mo = new MutationObserver(() => { if (L.dead || L.night === dark()) return; L.night = dark(); L.loaded = false; map.setStyle(STYLE[dark() ? 'dark' : 'light']); map.once('styledata', () => { if (map.isStyleLoaded()) after(); else map.once('idle', after); }); })
  mo.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
  const after = () => { L.loaded = true; L.base.clear(); L.key = L.way = ''; tint(); layers(); draw(); const go = L.pending; L.pending = null; go?.(); };

  // The sea and land in the planner's own colours, so the map belongs to the page around it; in a city its parks are
  // green, its houses warm and its streets stand out. Its names are quieter than the stops and places on top of it by day,
  // and light enough to read by night
  function tint() {
    const night = dark(), c = night ? TINT.dark : TINT.light;
    for (const l of map.getStyle().layers) {
      const to = l.type === 'background' ? c.land : l.id === 'water' ? c.water : l.id === 'waterway' ? c.water : l.id === 'building' ? c.house
        : /park|wood/.test(l.id) && l.type === 'fill' ? c.green : l.id === 'landuse_residential' ? c.town : /^(highway|tunnel)_/.test(l.id) && l.type === 'line' ? (/casing/.test(l.id) ? c.edge : /path/.test(l.id) ? c.path : /minor/.test(l.id) ? c.lane : /subtle/.test(l.id) ? c.edge : c.road) : null;
      try {
        const text = l.type === 'symbol' && l.paint?.['text-color'] && { place: c.name, water_name: c.sea, waterway: c.sea, transportation_name: c.street }[l['source-layer']];
        if (text) { map.setPaintProperty(l.id, 'text-color', text); if (night) map.setPaintProperty(l.id, 'text-halo-color', c.land); }
        if (!to) continue;
        map.setPaintProperty(l.id, `${l.type}-color`, to);
        if (l.id === 'building') map.setPaintProperty(l.id, 'fill-outline-color', c.wall);
        if (l.type === 'fill' && l.paint?.['fill-pattern']) map.setPaintProperty(l.id, 'fill-pattern', undefined);
      } catch { /* the style is another one by now */ }
    }
  }

  function layers() {
    for (const id of OWN) if (map.getSource(id)) { for (const l of map.getStyle().layers.filter((x) => x.source === id)) map.removeLayer(l.id); map.removeSource(id); }
    const empty = { type: 'FeatureCollection', features: [] };
    map.addSource('ghosts', { type: 'geojson', data: empty });
    map.addSource('legs', { type: 'geojson', data: empty });
    map.addSource('way', { type: 'geojson', data: empty });
    const ink = dark() ? '#e8e6dc' : '#1f4d3a', halo = dark() ? '#1b1d1c' : '#ffffff';
    map.addLayer({ id: 'ghost-line', type: 'line', source: 'ghosts', layout: { 'line-cap': 'round' }, paint: { 'line-color': dark() ? '#9a9a90' : '#6b6a60', 'line-opacity': 0.6, 'line-width': 2, 'line-dasharray': [0.5, 2.5] } });
    map.addLayer({ id: 'ghost-hit', type: 'line', source: 'ghosts', paint: { 'line-color': '#000', 'line-opacity': 0, 'line-width': 20 } });
    map.addLayer({ id: 'leg-halo', type: 'line', source: 'legs', layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': halo, 'line-opacity': 0.85, 'line-width': ['case', ['get', 'sel'], 9, 6] } });
    map.addLayer({ id: 'leg-ground', type: 'line', source: 'legs', filter: ['!', ['get', 'flight']], layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': ink, 'line-width': ['case', ['get', 'sel'], 4.5, 3] } });
    map.addLayer({ id: 'leg-flight', type: 'line', source: 'legs', filter: ['get', 'flight'], layout: { 'line-cap': 'butt', 'line-join': 'round' }, paint: { 'line-color': ink, 'line-width': ['case', ['get', 'sel'], 4, 2.5], 'line-dasharray': [2, 1.6] } });
    // The way through a day in the city: dots from one place to the next
    map.addLayer({ id: 'way-halo', type: 'line', source: 'way', layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': halo, 'line-opacity': 0.8, 'line-width': 7 } });
    map.addLayer({ id: 'way-dots', type: 'line', source: 'way', layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': ink, 'line-width': 3.5, 'line-dasharray': [0, 2] } });
    if (L.ghostsBound) return;                              // the handlers belong to the layer's id and outlive a style change
    L.ghostsBound = true;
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

  function pinEl(x, i, n, num) {
    const b = el('button', 'lm-pin'); b.type = 'button'; b.dataset.stop = i; b.setAttribute('aria-label', `${x.place}, stop ${num}`);
    b.append(el('b', 'lm-n', num), el('span', 'lm-l', x.place), el('span', 'lm-s', x.sub || ''));
    b.addEventListener('click', (e) => { e.stopPropagation(); cb.onPick?.({ kind: 'stop', index: i }); });
    b.addEventListener('mouseenter', () => cb.onHover?.(i, true));
    b.addEventListener('mouseleave', () => cb.onHover?.(i, false));
    return b;
  }

  function draw() {
    const o = L.o;
    if (!o || !L.loaded || L.dead) return;
    const stops = o.V.stops, ll = stops.map((x, i) => spot(i));
    const key = JSON.stringify([o.V.trip.id, ll, stops.map((x) => [x.place, x.nights, x.arrive]), o.V.legs.map((l) => [l.key, l.mode]), (o.ghosts || []).map((g) => g.id)]);
    if (key !== L.key) {
      L.key = key;
      for (const m of L.markers) m.marker.remove();
      L.markers = [];
      const seen = new Map();
      stops.forEach((x, i) => {
        const p = ll[i];
        if (!lonlatOk(p)) return;
        const k = p.join();
        if (seen.has(k)) { const m = seen.get(k); m.nums.push(i + 1); m.node.querySelector('.lm-n').textContent = m.nums.join('·'); return; }
        const node = pinEl({ place: x.place, sub: cb.subOf?.(x) }, i, stops.length, String(i + 1));
        const marker = new maplibregl.Marker({ element: node, anchor: 'center' }).setLngLat(p).addTo(map);
        const m = { marker, node, index: i, nums: [i + 1] };
        seen.set(k, m); L.markers.push(m);
      });
      quiet(stops.filter((x, i) => lonlatOk(ll[i])).map((x) => x.place));
      const gh = [];
      for (const g of o.ghosts || []) {
        const pts = (g.lonlat || []).filter(lonlatOk);
        if (pts.length > 1) gh.push({ type: 'Feature', properties: { id: g.id }, geometry: { type: 'LineString', coordinates: pts } });
      }
      map.getSource('ghosts')?.setData({ type: 'FeatureCollection', features: gh });
    }
    // The kept picks of the picked stop that have a position: small markers, the tapped one picked out
    // Diffed by name and place, so a change to the kept list brings in only what is new
    const places = (o.places || []).filter((q) => lonlatOk(q.lonlat)), wanted = new Map(places.map((q) => [`${q.name}|${q.lonlat}`, q]));
    for (const m of L.places) if (!wanted.has(m.id)) { m.marker.remove(); m.gone = true; }
    L.places = L.places.filter((m) => !m.gone);
    for (const [id, q] of wanted) {
      if (L.places.some((m) => m.id === id)) continue;
      const node = el('button', 'lm-place'); node.type = 'button'; node.tabIndex = -1; node.append(el('i'), el('b', null, q.name));      // the list beside the map has them all for the keyboard
      node.addEventListener('click', (e) => { e.stopPropagation(); cb.onPlace?.(e.pointerType === 'mouse' || !e.detail ? q.name : under(e)); });
      L.places.push({ id, name: q.name, node, dot: node.firstChild, marker: new maplibregl.Marker({ element: node, anchor: 'center' }).setLngLat(q.lonlat).addTo(map) });
    }
    // Wanted ones stand out; in the chat card each carries the number of its photo
    for (const m of L.places) {
      const q = wanted.get(m.id);
      m.n = q.n || 0;
      m.node.classList.toggle('want', !!q.want); m.node.classList.toggle('n', !!q.n);
      for (const k of ['label', 'stay', 'home', 'faint']) m.node.classList.toggle(k, !!q[k]);
      if (q.home) m.dot.replaceChildren(icon(BedDouble)); else m.dot.textContent = q.n ? String(q.n) : '';
      m.node.ariaLabel = q.n ? `${q.n}, ${q.name}` : q.name;
      // A place taking its number for a day drops in again, one after the other, as the way reaches it
      const day = q.n && o.day ? `${o.day}|${q.n}` : '';
      if (m.day !== day) { m.day = day; if (day) { m.dot.style.animation = 'none'; void m.dot.offsetWidth; m.dot.style.animation = ''; m.dot.style.animationDelay = `${Math.min(q.n, 8) * 90}ms`; } }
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
  // Close in on a city its own pin and the route's lines give way to its places and streets; zoomed out they are back
  function near() {
    const z = map.getZoom(), at = z >= CLOSE ? 'city' : z >= FAR ? 'around' : 'far';
    if (host.dataset.near !== at) host.dataset.near = at;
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
    if (o.still && o.city) return { type: 'FeatureCollection', features: out };       // the town alone, no line through it
    for (const l of o.V.legs) {
      const a = ll[l.after], b = ll[l.after + 1];
      if (l.after < 0 || l.after >= o.V.stops.length - 1 || !lonlatOk(a) || !lonlatOk(b) || (a[0] === b[0] && a[1] === b[1])) continue;
      const flight = l.mode === 'flight';
      out.push({ type: 'Feature', properties: { key: l.key, flight, sel: o.sel?.kind === 'leg' && o.sel.key === l.key }, geometry: { type: 'LineString', coordinates: flight ? arc(a, b) : [a, b] } });
    }
    return { type: 'FeatureCollection', features: out };
  }

  // Selection and the pin being played, as classes and a fresh leg source
  function mark() {
    const o = L.o;
    if (!o || !L.loaded) return;
    map.getSource('legs')?.setData(legsData());
    // In a city the lines to the other stops fade as the streets come near, on a day already in the country around it
    const gone = o.day ? FAR : CLOSE + 0.4;
    for (const [id, full] of [['leg-halo', 0.85], ['leg-ground', 1], ['leg-flight', 1]]) if (map.getLayer(id)) map.setPaintProperty(id, 'line-opacity', o.city ? ['interpolate', ['linear'], ['zoom'], gone - 1.4, full, gone, 0] : full);
    for (const m of L.places) m.node.classList.toggle('focus', o.focus?.name === m.name);
    for (const m of L.markers) {
      m.node.classList.toggle('sel', o.sel?.kind === 'stop' && o.sel.index === m.index);
      m.node.classList.toggle('play', L.playing === m.index);
      m.node.style.zIndex = m.node.classList.contains('sel') || m.node.classList.contains('play') ? 3 : 1;
    }
    soon();
  }

  // Stop names that would print over another name or another stop's badge give way (ui/labels.js); the badges all stay.
  // Measured on screen, after the markers have moved; a name not laid out yet (map hidden) keeps what it had.
  function soon() { if (frame) return; frame = requestAnimationFrame(() => { frame = 0; declutter(); }); }
  function declutter() {
    if (L.dead) return;
    const box = (e) => { const r = e?.getBoundingClientRect(); return r && r.width ? { x: r.left, y: r.top, w: r.width, h: r.height } : null; };
    // The badge from the pin's own centre and the badge's laid-out size, not its drawn box: the badge drops in and grows
    // when picked, and a box measured mid-animation is smaller and higher than where it settles
    const badge = (m) => { const c = box(m.node), n = m.node.querySelector('.lm-n'); return c && n ? { x: c.x + c.w / 2 - n.offsetWidth / 2, y: c.y + c.h / 2 - n.offsetHeight / 2, w: n.offsetWidth, h: n.offsetHeight } : null; };
    const items = labelItems(L.markers.map((m) => {
      const picked = m.node.classList.contains('sel') || m.node.classList.contains('play');
      return { badge: badge(m), label: box(m.node.querySelector('.lm-l')), sub: picked ? box(m.node.querySelector('.lm-s')) : null, nums: m.nums, picked };
    }));
    const shown = placeLabels(items);
    L.markers.forEach((m, i) => { if (items[i].label) m.node.classList.toggle('lm-quiet', !shown[i]); });
    // The areas, or their hotel, find room among each other and the stops that show (a town's own map hides its stop). On a
    // day its places do so in their order; one without room keeps its number, which the list explains
    const stage = host.closest('.stage'), oneDay = !!stage?.matches('.one-day'), view = box(host), named = L.places.filter((m) => m.node.classList.contains('label'));
    if (!view || !named.length) return;
    if (oneDay) named.sort((a, b) => (a.n || 99) - (b.n || 99));
    const pins = named.map((m) => box(m.node)), stops = L.markers.length && getComputedStyle(L.markers[0].node).visibility === 'hidden' ? [] : items.flatMap((it, i) => [it.badge, shown[i] ? it.label : null]);
    const taken = [...stops, ...['.maplibregl-ctrl-attrib', '.stage-days', '.stage-ctl'].map((q) => box(stage?.querySelector(q)))].filter(Boolean);       // the map's credit, the days and the buttons stay readable too
    const sides = placeSides(named.map((m, i) => ({ pin: pins[i], w: m.node.lastChild.offsetWidth, h: m.node.lastChild.offsetHeight, now: m.node.dataset.side,
      first: (oneDay ? ['focus'] : ['want', 'home', 'focus']).some((k) => m.node.classList.contains(k)) })), taken, view, oneDay ? L.places.filter((m) => m.node.classList.contains('home')).map((m) => box(m.node)).filter(Boolean) : []);
    named.forEach((m, i) => { if (!pins[i]) return; m.node.classList.toggle('lm-quiet', !sides[i]); if (sides[i]) m.node.dataset.side = sides[i]; });
  }

  // Room for what lies over the map: its buttons at the top (none while it is docked over the days) or, on a low and wide
  // map, beside the places; its credit or the days at the bottom
  function pad() {
    const w = host.clientWidth || 600, low = (host.clientHeight || 600) < 230, stage = host.closest('.stage'), side = low ? 28 : Math.min(56, w * 0.1);
    const beside = low ? (stage?.querySelector('.stage-ctl')?.offsetWidth || 0) + 24 : 0;
    return { top: low ? 20 : stage?.matches('.docked') ? 30 : 64, bottom: stage?.matches('.has-days') ? 76 : low ? 36 : 44, left: side, right: beside < w * 0.45 ? Math.max(side, beside) : side };
  }
  function fly(points, ms, maxZoom = 12) {
    const p = points.filter(lonlatOk);
    if (!p.length || !L.loaded) return Promise.resolve();
    const b = p.reduce((bb, q) => bb.extend(q), new maplibregl.LngLatBounds(p[0], p[0]));
    map.resize();                                         // the map may just have changed size (chat card to full screen)
    const dur = reduced() ? 0 : ms, id = ++L.flight;
    return new Promise((done) => {
      // Done when this flight ends (an earlier one cut short ends too, but isn't ours), or a little after it should have
      const end = () => { map.off('moveend', onEnd); clearTimeout(t); done(); };
      const onEnd = (e) => { if (e.pinroute === id || !dur) end(); };
      const t = setTimeout(end, dur + 400);
      map.on('moveend', onEnd);
      map.fitBounds(b, { padding: pad(), maxZoom, duration: dur, essential: false, curve: 1.3 }, { pinroute: id });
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
    full(ms = 1100) { L.seek += 1; return L.o ? fly(all(), ms, 9) : Promise.resolve(); },
    sel(sel, ms = 1100) {
      const o = L.o;
      if (!o) return Promise.resolve();
      if (!L.loaded) { L.pending = () => L.sel(sel, ms); return Promise.resolve(); }      // the style is changing: fly when it is back
      const ll = o.V.stops.map((x, i) => spot(i));
      L.seek += 1;
      if (!sel) return fly(all(), ms, 9);
      if (sel.kind === 'stop') { const near = [sel.index - 1, sel.index, sel.index + 1].map((j) => ll[j]).filter(lonlatOk); return fly(near.length ? near : [ll[sel.index]], ms, 10); }
      const l = o.V.legs.find((x) => x.key === sel.key);
      return l ? fly([ll[l.after], ll[l.after + 1]], ms, 10) : fly(all(), ms, 9);
    },
    // Into a stop's city: its places close enough to tell streets apart, or the city itself while none are found.
    // c: { place, at, about, island }; list: the places to show ([lon, lat]); all: also the ones far out (a day trip)
    async city(c, list = [], ms = 1100, { all: far = false } = {}) {
      const again = () => L.city(c, list, ms, { all: far });
      if (!L.loaded) { L.pending = again; return; }
      const run = ++L.seek, still = () => { if (run !== L.seek || L.dead) return false; if (!L.loaded) L.pending = again; return L.loaded; };      // the style changing meanwhile starts it over
      let hit = locate(c);
      L.holes = false;
      if (list.length) {                                    // its places say where to look, one or two together with the town they are in
        const town = far ? list : townOf(list), mid = c.about && !hit ? null : hit && c.about ? hit.at : c.at;
        return fly(far || town.length > 2 || !mid || hit?.kind === 'region' ? town : [...town, mid], ms, 14);
      }
      // A stop known only by its airport: a look around it first, until the map names the place
      if (!hit && c.about) { await fly([c.at], Math.min(ms, 600), 8); const there = await settled(1800); if (!still()) return; hit = locate(c, there); }
      const go = (t) => fly([(c.about && hit?.at) || c.at], t, hit?.zoom || (c.about ? WIDE : c.island ? CLOSE : 12));
      await go(ms);
      // Its size is known once the names around it are there: a village is looked at closer than a city
      if (!hit && still()) { const there = await settled(1500); if (!still()) return; hit = locate(c, there && !c.island); if (hit && Math.abs(hit.zoom - map.getZoom()) > 0.5) await go(600); }
    },
    focus(f, ms = 1100) { L.seek += 1; return f?.lonlat ? fly([f.lonlat], ms, 15) : Promise.resolve(); },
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
    destroy() { L.dead = true; clearTimeout(credit); cancelAnimationFrame(frame); cancelAnimationFrame(walk); ro?.disconnect(); mo?.disconnect(); clearTimeout(timer); try { map.remove(); } catch { /* gone */ } },
  });
}
