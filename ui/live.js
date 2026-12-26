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

export const TILE_HOST = 'https://tiles.openfreemap.org';
const STYLE = { light: `${TILE_HOST}/styles/positron`, dark: `${TILE_HOST}/styles/dark` };
const reduced = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
const dark = () => document.documentElement.dataset.theme === 'dark';
const TIMEOUT = 9000;

const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
const lonlatOk = (p) => Array.isArray(p) && Number.isFinite(p[0]) && Number.isFinite(p[1]);

// host: the element the map fills. cb: { onPick(sel), onHover(i, on), onGhost(id), onGrab(), onReady(), onFail() }
// start: the points the map should open on (the trip), so it never loads the world first
export function createLive(host, cb, start = []) {
  const L = { map: null, ready: false, dead: false, o: null, markers: [], playing: -1, key: '', loaded: false, base: new Map(), places: [], pending: null, ghostsBound: false, flight: 0 };
  let timer = 0, ro = null, mo = null, frame = 0;
  const fail = () => { if (L.dead) return; L.dead = true; clearTimeout(timer); cancelAnimationFrame(frame); try { ro?.disconnect(); mo?.disconnect(); } catch { /* not there yet */ } try { L.map?.remove(); } catch { /* gone */ } cb.onFail?.(); };

  let map;
  try {
    const pts = start.filter(lonlatOk), box = pts.length ? pts.reduce((b, q) => b.extend(q), new maplibregl.LngLatBounds(pts[0], pts[0])) : null;
    map = new maplibregl.Map({ container: host, style: STYLE[dark() ? 'dark' : 'light'], attributionControl: false, ...(box ? { bounds: box, fitBoundsOptions: { padding: pad(), maxZoom: 9 } } : { center: [10, 30], zoom: 2 }),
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
  map.on('error', (e) => { if (/style|sprite|glyph/i.test(String(e?.error?.message || e?.error || '')) && !map.isStyleLoaded()) fail(); });
  for (const ev of ['dragstart', 'zoomstart', 'pitchstart']) map.on(ev, (e) => { if (e.originalEvent) cb.onGrab?.(); });
  // While the map moves or zooms, and after a resize, the stop names make room for each other again (once a frame)
  for (const ev of ['move', 'moveend', 'resize']) map.on(ev, () => soon());
  map.on('webglcontextlost', () => cb.onLost?.());         // the browser took it back for another map
  map.on('load', () => { L.loaded = true; tint(); layers(); if (L.o) draw(); });
  // Ready only when tiles really drew: with no worker or no network the style loads but the map stays empty
  const settle = () => {
    if (L.dead || L.ready) return;
    let drawn = false;
    try { drawn = map.queryRenderedFeatures().some((f) => f.source !== 'legs' && f.source !== 'ghosts'); } catch { /* not drawn yet */ }
    if (drawn) { L.ready = true; clearTimeout(timer); cb.onReady?.(); } else map.once('idle', () => setTimeout(settle, 400));
  };
  map.once('idle', settle);
  // The theme changed: the other style, then the route layers again
  mo = new MutationObserver(() => { if (L.dead) return; L.loaded = false; map.setStyle(STYLE[dark() ? 'dark' : 'light']); map.once('styledata', () => { if (map.isStyleLoaded()) after(); else map.once('idle', after); }); })
  mo.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
  const after = () => { L.loaded = true; L.base.clear(); L.key = ''; tint(); layers(); draw(); const go = L.pending; L.pending = null; go?.(); };

  // The sea and land in the planner's own colours, so the map belongs to the page around it
  function tint() {
    if (dark()) return;
    const set = (id, prop, v) => { try { if (map.getLayer(id)) map.setPaintProperty(id, prop, v); } catch { /* style differs */ } };
    set('background', 'background-color', '#f4f1e8');
    set('water', 'fill-color', '#cdddd8');
  }

  function layers() {
    for (const id of ['ghosts', 'legs']) if (map.getSource(id)) { for (const l of map.getStyle().layers.filter((x) => x.source === id)) map.removeLayer(l.id); map.removeSource(id); }
    const empty = { type: 'FeatureCollection', features: [] };
    map.addSource('ghosts', { type: 'geojson', data: empty });
    map.addSource('legs', { type: 'geojson', data: empty });
    const ink = dark() ? '#e8e6dc' : '#1f4d3a', halo = dark() ? '#1b1d1c' : '#ffffff';
    map.addLayer({ id: 'ghost-line', type: 'line', source: 'ghosts', layout: { 'line-cap': 'round' }, paint: { 'line-color': dark() ? '#9a9a90' : '#6b6a60', 'line-opacity': 0.6, 'line-width': 2, 'line-dasharray': [0.5, 2.5] } });
    map.addLayer({ id: 'ghost-hit', type: 'line', source: 'ghosts', paint: { 'line-color': '#000', 'line-opacity': 0, 'line-width': 20 } });
    map.addLayer({ id: 'leg-halo', type: 'line', source: 'legs', layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': halo, 'line-opacity': 0.85, 'line-width': ['case', ['get', 'sel'], 9, 6] } });
    map.addLayer({ id: 'leg-ground', type: 'line', source: 'legs', filter: ['!', ['get', 'flight']], layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': ink, 'line-width': ['case', ['get', 'sel'], 4.5, 3] } });
    map.addLayer({ id: 'leg-flight', type: 'line', source: 'legs', filter: ['get', 'flight'], layout: { 'line-cap': 'butt', 'line-join': 'round' }, paint: { 'line-color': ink, 'line-width': ['case', ['get', 'sel'], 4, 2.5], 'line-dasharray': [2, 1.6] } });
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
    const ll = o.M.lonlat || [], stops = o.V.stops;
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
      const node = el('div', 'lm-place'); node.append(el('i'), el('b', null, q.name));
      L.places.push({ id, name: q.name, node, dot: node.firstChild, marker: new maplibregl.Marker({ element: node, anchor: 'center' }).setLngLat(q.lonlat).addTo(map) });
    }
    // Wanted ones stand out; in the chat card each carries the number of its photo
    for (const m of L.places) {
      const q = wanted.get(m.id);
      m.node.classList.toggle('want', !!q.want); m.node.classList.toggle('n', !!q.n);
      for (const k of ['label', 'stay', 'home', 'faint']) m.node.classList.toggle(k, !!q[k]);
      if (q.home) m.dot.replaceChildren(icon(BedDouble)); else m.dot.textContent = q.n ? String(q.n) : '';
    }
    mark();
  }

  function legsData() {
    const o = L.o, ll = o.M.lonlat || [], out = [];
    if (o.still && o.places?.length) return { type: 'FeatureCollection', features: out };       // the town alone, no line through it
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
    // The areas, or their hotel, find room among each other and the stops that show (a town's own map hides its stop)
    const named = L.places.filter((m) => m.node.classList.contains('label')), pins = named.map((m) => box(m.node)), view = box(host);
    if (!view || !named.length) return;
    const stops = host.closest('.stage.town') ? [] : items.flatMap((it, i) => [it.badge, shown[i] ? it.label : null]);
    const taken = [...stops, box(host.querySelector('.maplibregl-ctrl-attrib'))].filter(Boolean);       // the map's credit stays readable too
    const sides = placeSides(named.map((m, i) => ({ pin: pins[i], w: m.node.lastChild.offsetWidth, h: m.node.lastChild.offsetHeight, now: m.node.dataset.side,
      first: ['want', 'home', 'focus'].some((k) => m.node.classList.contains(k)) })), taken, view);
    named.forEach((m, i) => { if (!pins[i]) return; m.node.classList.toggle('lm-quiet', !sides[i]); if (sides[i]) m.node.dataset.side = sides[i]; });
  }

  function pad() { const w = host.clientWidth || 600; if ((host.clientHeight || 600) < 230) return { top: 20, bottom: 36, left: 28, right: 28 }; return { top: 64, bottom: 44, left: Math.min(56, w * 0.1), right: Math.min(56, w * 0.1) }; }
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
  const all = () => { const o = L.o; return [...(o.M.lonlat || []), ...(o.ghosts || []).flatMap((g) => g.lonlat || [])]; };

  return Object.assign(L, {
    update(o) { L.o = o; draw(); },
    full(ms = 1100) { return L.o ? fly(all(), ms, 9) : Promise.resolve(); },
    sel(sel, ms = 1100) {
      const o = L.o;
      if (!o) return Promise.resolve();
      if (!L.loaded) { L.pending = () => L.sel(sel, ms); return Promise.resolve(); }      // the style is changing: fly when it is back
      const ll = o.M.lonlat || [];
      if (!sel) return fly(all(), ms, 9);
      if (sel.kind === 'stop') { const near = [sel.index - 1, sel.index, sel.index + 1].map((j) => ll[j]).filter(lonlatOk); return fly(near.length ? near : [ll[sel.index]], ms, 10); }
      const l = o.V.legs.find((x) => x.key === sel.key);
      return l ? fly([ll[l.after], ll[l.after + 1]], ms, 10) : fly(all(), ms, 9);
    },
    // The places found at a stop, close enough to tell streets apart
    town(list, ms = 1100) {
      if (!L.loaded) { L.pending = () => L.town(list, ms); return Promise.resolve(); }
      return fly(townOf(list.map((q) => q.lonlat)), ms, 14);
    },
    focus(f, ms = 1100) { return f?.lonlat ? fly([f.lonlat], ms, 15) : Promise.resolve(); },
    play(i) { L.playing = i; mark(); },
    mark,
    declutter,
    destroy() { L.dead = true; cancelAnimationFrame(frame); ro?.disconnect(); mo?.disconnect(); clearTimeout(timer); try { map.remove(); } catch { /* gone */ } },
  });
}
