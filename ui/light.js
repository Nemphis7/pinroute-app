// The light on the map. The route lies in the brand's green by night, with the way through it in gold; a city is lit like
// the part of the day being read, from morning to evening. One set of colours per light, put on every layer of the map's
// style, so nothing of the style's own look is left. Pure, so it is tested without a browser.
const by = (c) => ({ town: c.land, lane: c.road, path: c.road, edge: c.land, halo: c.land, ...c });
const DAY = {
  night: by({ tone: 'dark', land: '#10342a', water: '#0a2230', green: '#154034', low: '#1c4a3b', high: '#2c6a55', road: '#24584a', lane: '#1c4a3c', line: '#e3c677', glow: '#ffe9b0', name: '#c9d6c6', sea: '#6f97a6', street: '#9db4a7' }),
  morning: by({ tone: 'light', land: '#f0e4cc', water: '#a9c9cf', green: '#cfd8b0', low: '#efdcb8', high: '#fff3da', road: '#fffaf0', edge: '#e6d6b6', line: '#c08a2e', glow: '#ffe9b0', name: '#4a4a34', sea: '#4c7078', street: '#6b6248' }),
  noon: by({ tone: 'light', land: '#efe6d2', water: '#7fbccb', green: '#bccf9f', low: '#e8d9ba', high: '#fffdf6', road: '#ffffff', edge: '#e0d4b8', line: '#b07a1e', glow: '#ffe9b0', name: '#3c4a3f', sea: '#2f6472', street: '#5f6350' }),
  evening: by({ tone: 'dark', land: '#3b3a4e', water: '#263b56', green: '#3b4a47', low: '#8f6a62', high: '#f0a870', road: '#6b5a66', lane: '#5b4f60', line: '#ffd27a', glow: '#ffe9b0', name: '#f1e2d2', sea: '#93abc4', street: '#e4cfc0' }),
};
// By night (the planner's dark look) the same day, turned down
const DIM = {
  night: DAY.night,
  morning: by({ ...DAY.night, land: '#22323a', water: '#14242f', green: '#23392f', low: '#3a4a52', high: '#d0a983', road: '#3e4f57', lane: '#32424a', line: '#ffd27a', name: '#dcd9cc', sea: '#86a3b2', street: '#bfc4bd' }),
  noon: by({ ...DAY.night, land: '#1b3a30', water: '#0f2d3b', green: '#1f4838', low: '#2d5647', high: '#86ab93', road: '#376657', lane: '#2a5145', name: '#dbe4da', sea: '#7fa5b5', street: '#b3c6ba' }),
  evening: DAY.evening,
};
export const LIGHTS = Object.keys(DAY);
export const lightFor = (name, dark = false) => (dark ? DIM : DAY)[name] || (dark ? DIM : DAY).noon;
// The light of a part of the day; of a whole city, noon
const OF = { morning: 'morning', afternoon: 'noon', evening: 'evening' };
export const lightOf = (slot) => OF[slot] || 'noon';

// What the map doesn't need on a holiday: road numbers, railways, runways, the borders of districts and their names
export const NOT_NEEDED = /shield|railway|aeroway|^airport$|boundary_3|label_state|highway-name-path/;

// The colours of one layer of the style in that light: [[paint property, colour], ...]
const LABEL = { place: 'name', water_name: 'sea', waterway: 'sea', transportation_name: 'street' };
export function paintOf(l, c) {
  const fill = (to) => (to ? [[`${l.type}-color`, to]] : []);
  if (l.type === 'background') return fill(c.land);
  if (l.type === 'symbol') return LABEL[l['source-layer']] && l.paint?.['text-color'] ? [['text-color', c[LABEL[l['source-layer']]]], ['text-halo-color', c.halo]] : [];
  if (/^water(way)?$/.test(l.id)) return fill(c.water);
  if (l.id === 'building') return [['fill-color', c.low], ['fill-outline-color', c.edge]];
  if (l.type === 'fill' && /park|wood/.test(l.id)) return fill(c.green);
  if (l.id === 'landuse_residential') return fill(c.town);
  if (/^boundary/.test(l.id)) return fill(c.name);
  if (l.type === 'fill' && /glacier|ice/.test(l.id)) return fill(c.edge);
  if (/^road_/.test(l.id)) return fill(l.type === 'fill' ? c.land : c.lane);
  if (l.type === 'line' && /^(highway|tunnel)_/.test(l.id)) return fill(/casing/.test(l.id) ? c.edge : /path/.test(l.id) ? c.path : /minor|subtle/.test(l.id) ? c.lane : c.road);
  return [];
}
// The houses as solids: they rise out of the ground as the camera comes down to them, the tall ones catch the light
export const houses = (source) => ({ id: 'houses', type: 'fill-extrusion', source, 'source-layer': 'building', minzoom: 13, filter: ['!=', ['get', 'hide_3d'], true],
  paint: { 'fill-extrusion-height': ['interpolate', ['linear'], ['zoom'], 13.2, 0, 14.4, ['*', ['coalesce', ['get', 'render_height'], 7], 1.25]], 'fill-extrusion-base': ['interpolate', ['linear'], ['zoom'], 13.2, 0, 14.4, ['*', ['coalesce', ['get', 'render_min_height'], 0], 1.25]], 'fill-extrusion-opacity': 0.96, 'fill-extrusion-vertical-gradient': true } });
export const housePaint = (c) => ['interpolate', ['linear'], ['coalesce', ['get', 'render_height'], 6], 3, c.low, 26, c.high];
