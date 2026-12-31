// Which answer may be shown. Answers come late, and not always in the order their calls set off: a look from before a tap
// would undo the tap on the screen, an answer about the trip left a moment ago would put that trip back. Every call of the
// planner is noted here on its way out (app.callServerTool in core.js), and every plan and every list of picks passes
// mayShow() before it is shown (take() in planner.js), so no screen has to think of it.

// The tools that change something, by their verb: a new button can't forget to say so
const CHANGE = /^(add|choose|clear|delete|mark|plan_local|save|set|update)_/;
let count = 0;                            // numbers the calls, and the moments a change was answered
let shown = 0, changed = 0;               // the call whose answer is on the screen, and when a change was last answered
let mixed = false, again = () => {};      // a change was on its way together with another call; what looks again then
const out = new Set(), calls = new WeakMap();
export const onMixed = (f) => { again = f; };

// Which of two calls on their way together the server took first is not known here, so whatever is shown in between: one
// look sets off as soon as nothing is on its way any more, and the screen ends with what the server has.
export async function track({ name, arguments: args = {} }, send) {
  const change = CHANGE.test(name);
  if (!change && name !== 'open_planner') return send();
  if (change && concerns(args)) await sure();
  const mine = { at: ++count, name, args, change };
  mixed ||= [...out].some((c) => c.change || change);
  out.add(mine);
  try {
    const r = await send();
    calls.set(r, mine);
    return r;
  } finally {
    out.delete(mine);
    if (change) changed = ++count;
    if (mixed && !out.size) { mixed = false; again(); }
  }
}
// The changes of one tool that are still on their way: what they ask for stands on the screen already
export const onTheWay = (name) => [...out].filter((c) => c.name === name).map((c) => c.args);

// on: the trip on the screen, null on another screen. opens: the traveller asked for the trip in this answer.
export function mayShow(r, on = null, opens = false) {
  const c = calls.get(r), id = r.structuredContent?.trip?.id;
  if (id && id !== on) { if (!opens) return false; }                                   // about a trip that was left meanwhile
  else if (c && c.at < shown) return false;                                            // a later call has been answered already
  else if (c && !c.change && (changed > c.at || [...out].some((x) => x.change))) return false;   // a look that may not know of a tap
  if (c) { shown = c.at; if (id) doubt = null; }
  return true;
}

// A plan the host hands over has no call of its own, and its age is unknown: a chat opened again brings the card's first
// answer once more. A look tells, and what it brings is shown when the plan is another one by now. A change made before
// that waits here, and goes out only when the plan it was made on is still the plan there is: it would write the old one back.
let doubt = null;
export const OLD_PLAN = 'This plan has changed since the card was made. Now you see it as it is: tap again if you still want that.';
export function handedOver(plan, look, show) { doubt = { id: plan.trip.id, was: Object.fromEntries(Object.entries(plan).map(([k, v]) => [k, JSON.stringify(v)])), look, show, on: null }; }
const concerns = (args) => doubt && (args.trip_id ? args.trip_id === doubt.id : !!args.place);
export async function sure() {
  const d = doubt;
  if (!d) return;
  d.on ||= d.look().finally(() => { d.on = null; });
  const r = await d.on, now = r.structuredContent || {};
  d.same ??= Object.keys(now).every((k) => JSON.stringify(now[k]) === d.was[k]);
  if (doubt === d) { doubt = null; if (!d.same) d.show(r); }
  if (!d.same) throw new Error(OLD_PLAN);
}
