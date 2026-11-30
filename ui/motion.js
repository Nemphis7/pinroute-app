// Motion for things the traveller touches, after .claude/skills/apple-design: springs that start from where the
// thing is on screen and carry the finger's speed, a flick projected to where it is going, and a quiet
// stand-in when the traveller's system asks for less motion.

export const reduced = () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;

// A spring from `from` to `to`. damping 1 settles without overshoot; below 1 it overshoots (use only after a flick).
// response is roughly how long it takes to get there, in seconds. velocity is in units per second (px/s for px).
// onFrame(value, velocity) runs every frame; onDone(to) once at rest. Returns stop(), which leaves the value where it
// is, so a new gesture or spring can start from the live value.
export function spring({ from, to, velocity = 0, damping = 1, response = 0.35, onFrame, onDone }) {
  if (reduced()) { onFrame?.(to, 0); onDone?.(to); return () => {}; }
  const k = (2 * Math.PI / response) ** 2, c = 4 * Math.PI * damping / response;   // unit mass
  let x = from - to, v = velocity, last = performance.now(), raf = 0, live = true;
  const step = (now) => {
    if (!live) return;
    let dt = Math.min(0.064, (now - last) / 1000); last = now;
    while (dt > 0) {                               // small fixed steps keep a stiff spring stable
      const h = Math.min(dt, 1 / 240);
      v += (-k * x - c * v) * h; x += v * h; dt -= h;
    }
    if (Math.abs(x) < 0.05 && Math.abs(v) < 5) { live = false; onFrame?.(to, 0); onDone?.(to); return; }
    onFrame?.(to + x, v);
    raf = requestAnimationFrame(step);
  };
  raf = requestAnimationFrame(step);
  return () => { live = false; cancelAnimationFrame(raf); };
}

// Where a flick at `velocity` (px/s) comes to rest, as a scroll view decelerates (Apple's projection)
export const project = (velocity, rate = 0.998) => (velocity / 1000) * rate / (1 - rate);

// The pointer's speed over the last ~100 ms, from a short history of { x, y, t }; nothing if it stopped before release
export function tracker() {
  const pts = [];
  return {
    add(e) { pts.push({ x: e.clientX, y: e.clientY, t: e.timeStamp || performance.now() }); while (pts.length > 2 && pts[pts.length - 1].t - pts[0].t > 100) pts.shift(); },
    velocity(now = performance.now()) {
      if (pts.length < 2) return { x: 0, y: 0 };
      const a = pts[0], b = pts[pts.length - 1], dt = (b.t - a.t) / 1000 || 1;
      if (now - b.t > 60) return { x: 0, y: 0 };        // held still before letting go: no throw
      return { x: (b.x - a.x) / dt, y: (b.y - a.y) / dt };
    },
    reset() { pts.length = 0; },
  };
}

// A small tick on the phones that have one, for a choice made by a gesture
export const tick = () => { try { navigator.vibrate?.(8); } catch { /* not allowed in this frame */ } };
