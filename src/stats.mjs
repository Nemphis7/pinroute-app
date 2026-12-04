// Anonymous usage counters: how often each step of the journey happens per week, so the plan's day-30, 60 and 90 goals
// can be read. A count has a week and a name and nothing else: no account id, no trip, no place, no date of travel, no
// address. They can't be tied to a person and aren't shared with anyone. They are kept in the server's own database,
// no outside tracker is involved, and nothing on the traveller's screen changes.
import * as store from './store.mjs';

export const STEPS = {
  connected: 'Connected Got a Plan in Claude',
  trip_started: 'Started a trip',
  fares_shown: 'Looked at flight fares',
  route_chosen: 'Chose a route',
  hotel_link: 'Opened a hotel link',
  tour_link: 'Opened a tour link',
  booking_link: 'Opened a flight, ferry, train or eSIM link',
};
export const GOALS = { 30: 50, 60: 250, 90: 600 };   // people connected by day 30, 60 and 90 (business plan)

// The Monday of the week a moment falls in, as YYYY-MM-DD
export function weekOf(ms = Date.now()) {
  const d = new Date(ms), day = (d.getUTCDay() + 6) % 7;
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - day)).toISOString().slice(0, 10);
}

// Counting must never break what the traveller asked for
export function count(step) {
  if (!STEPS[step]) return;
  try { store.bumpFunnel(weekOf(), step); } catch (e) { console.error('Counter failed:', e.message); }
}

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

// The private page: weeks as rows, steps as columns, and where the goals stand
export function statsPage(weeks = 12) {
  const rows = store.funnelWeeks(weeks), total = store.funnelTotals(), kept = store.countIdentitiesSince('1970-01-01');
  const steps = Object.keys(STEPS);
  const head = `<tr><th>Week of</th>${steps.map((k) => `<th>${esc(STEPS[k])}</th>`).join('')}</tr>`;
  const body = rows.map((r) => `<tr><td>${esc(r.week)}</td>${steps.map((k) => `<td>${r.counts[k] || 0}</td>`).join('')}</tr>`).join('');
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>Got a Plan counts</title>
<style>:root{color-scheme:light dark}body{font:15px/1.5 system-ui,sans-serif;max-width:60rem;margin:2rem auto;padding:0 1rem}table{border-collapse:collapse;width:100%}th,td{text-align:right;padding:.4rem .6rem;border-bottom:1px solid #8884}th:first-child,td:first-child{text-align:left}th{font-weight:600;font-size:13px}.m{opacity:.7}</style></head><body>
<h1>Got a Plan counts</h1>
<p class="m">Counts per week, from the day counting began. No account, trip or place is behind a number.</p>
<p><b>${total.connected || 0}</b> connections counted in all, <b>${kept}</b> still kept (connections never saved to an account are deleted after a while). Goals: ${Object.entries(GOALS).map(([d, n]) => `${n} people by day ${d}`).join(', ')}.</p>
<table>${head}${body || `<tr><td colspan="${steps.length + 1}">Nothing counted yet.</td></tr>`}</table>
<p class="m">Totals: ${steps.map((k) => `${esc(STEPS[k])} ${total[k] || 0}`).join(' · ')}</p>
</body></html>`;
}
