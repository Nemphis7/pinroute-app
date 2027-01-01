// Where the map's camera has to stand so that some places are all in view on a tilted map. MapLibre's own fitBounds works
// that out as if looking straight down, and tilted the near places fall off the bottom. Pure, so it is tested without a
// browser. Points are [lon, lat]; pixels are the map's own, from its top left corner.
const TILE = 512, LENS = 0.6435011087932844;               // MapLibre's tiles and its angle of view
const merc = ([lon, lat]) => [(lon + 180) / 360, (1 - Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360)) / Math.PI) / 2];
const lonlat = ([x, y]) => [x * 360 - 180, (Math.atan(Math.sinh(Math.PI * (1 - 2 * y))) * 180) / Math.PI];
const rad = (d) => (d * Math.PI) / 180;

// A view: { at (the point in its middle, in map units), zoom, pitch, bearing, w, h }
function onScreen(v, m) {
  const size = TILE * 2 ** v.zoom, dx = (m[0] - v.at[0]) * size, dy = (m[1] - v.at[1]) * size, b = rad(v.bearing), p = rad(v.pitch);
  const x = dx * Math.cos(b) + dy * Math.sin(b), y = dy * Math.cos(b) - dx * Math.sin(b), far = v.h / 2 / Math.tan(LENS / 2), k = far / Math.max(far * 0.05, far - y * Math.sin(p));
  return [v.w / 2 + x * k, v.h / 2 + y * Math.cos(p) * k];
}
// How far apart two points of the screen are on the ground, in map units
function ground(v, [sx, sy]) {
  const b = rad(v.bearing), p = rad(v.pitch), far = v.h / 2 / Math.tan(LENS / 2), t = sy - v.h / 2;
  const y = (t * far) / (far * Math.cos(p) + t * Math.sin(p)), x = ((sx - v.w / 2) * (far - y * Math.sin(p))) / far, size = TILE * 2 ** v.zoom;
  return [(x * Math.cos(b) - y * Math.sin(b)) / size, (x * Math.sin(b) + y * Math.cos(b)) / size];
}
export const project = (point, { center, ...v }) => onScreen({ ...v, at: merc(center) }, merc(point));

// { center, zoom } for points to fill the room that pad leaves of a w by h map, never closer than maxZoom
export function fitCam(points, { w, h, pad, pitch = 0, bearing = 0, maxZoom = 14 }) {
  const m = points.map(merc), room = { x: pad.left, y: pad.top, w: Math.max(40, w - pad.left - pad.right), h: Math.max(40, h - pad.top - pad.bottom) };
  const mid = (i) => (Math.min(...m.map((q) => q[i])) + Math.max(...m.map((q) => q[i]))) / 2;
  const v = { at: [mid(0), mid(1)], zoom: maxZoom, pitch, bearing, w, h };
  // From above first, which is near; then a few corrections with what the tilt does to it
  const wide = Math.max(...[0, 1].map((i) => Math.max(...m.map((q) => q[i])) - Math.min(...m.map((q) => q[i]))));
  if (wide) v.zoom = Math.min(maxZoom, Math.log2(Math.min(room.w, room.h) / (wide * TILE)));
  for (let n = 0; n < 16; n++) {
    const s = m.map((q) => onScreen(v, q)), xs = s.map((q) => q[0]), ys = s.map((q) => q[1]);
    const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
    const from = ground(v, [(x0 + x1) / 2, (y0 + y1) / 2]), to = ground(v, [room.x + room.w / 2, room.y + room.h / 2]);
    v.at = [v.at[0] + from[0] - to[0], v.at[1] + from[1] - to[1]];
    if (wide) v.zoom = Math.min(maxZoom, v.zoom + Math.log2(Math.min(room.w / Math.max(1, x1 - x0), room.h / Math.max(1, y1 - y0))) * 0.8);
  }
  return { center: lonlat(v.at), zoom: Math.max(0, v.zoom) };
}
