// Anonymous usage counters: how often each step of the journey happens per week, so the plan's day-30, 60 and 90 goals
// can be read. A count has a week and a name and nothing else: no account id, no trip, no place, no date of travel, no
// address. They can't be tied to a person and aren't shared with anyone. They are kept in the server's own database,
// no outside tracker is involved, and nothing on the traveller's screen changes.
import { statfsSync } from 'node:fs';
import * as store from './store.mjs';
import { lastBackup, keepDays, offsiteOn } from './backup.mjs';

export const STEPS = {
  connected: 'Connected Got a Plan in Claude',
  trip_started: 'Started a trip',
  fares_shown: 'Looked at flight fares',
  route_chosen: 'Chose a route',
  hotel_link: 'Opened a hotel link',
  tour_link: 'Opened a tour link',
  flight_link: 'Opened a flight link',
  ground_link: 'Opened a ferry, bus or train link',
  esim_link: 'Opened an eSIM link',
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

// Health counters (names outside STEPS, so the weekly table never shows them): same never-throw behaviour as count
export function countHealth(name) {
  try { store.bumpFunnel(weekOf(), name); } catch (e) { console.error('Counter failed:', e.message); }
}

const STARTED = Date.now();
const NOT_KNOWN = 'not known';
const kb = (n) => (n >= 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${(n / 1024).toFixed(1)} kB`);
const ago = (ms) => { const h = Math.floor(ms / 3600e3); return h < 48 ? `${Math.max(h, 0)} hour${h === 1 ? '' : 's'} ago` : `${Math.floor(h / 24)} days ago`; };
const WARN = '\u26A0 look at this: ';
const dayMs = (d) => Date.parse(`${d}T00:00:00Z`);

// Each reading is tried on its own; one that fails shows "not known" and never stops the page
export function healthRows(env = process.env, now = Date.now()) {
  const today = new Date(now).toISOString().slice(0, 10), yesterday = new Date(now - 864e5).toISOString().slice(0, 10);
  const week = weekOf(now);
  let thisWeek = null; try { thisWeek = store.funnelWeeks(8).find((r) => r.week === week)?.counts || {}; } catch { /* not known */ }
  const item = (label, fn) => { try { return [label, fn()]; } catch { return [label, `${WARN}${NOT_KNOWN}`]; } };
  const ok = (t) => `OK: ${t}`, bad = (t) => `${WARN}${t}`;
  return [
    item('Last backup', () => {
      if (!keepDays(env)) return bad('Backups are off');
      const b = lastBackup();
      if (!b) return bad('no backup yet');
      return `${b.day < yesterday ? WARN : 'OK: '}${b.day}, ${kb(b.bytes)}${b.day < yesterday ? ' (older than yesterday)' : ''}`;
    }),
    item('Second copy (bucket)', () => {
      if (!offsiteOn(env)) return 'Switched off';
      const m = store.getMeta('offsite'), [day, out] = m ? m.split('|') : [];
      const word = { saved: 'saved', there: 'already there', skipped: 'skipped (database looked empty)', failed: 'failed' }[out];
      if (!word) return bad('switched on, no upload yet');
      const late = out === 'failed' || out === 'skipped' || day < yesterday;
      return `${late ? WARN : 'OK: '}switched on; last attempt ${day}: ${word}`;
    }),
    item('Disk', () => {
      const db = store.dbBytes(), f = statfsSync(store.dataDir()), total = f.blocks * f.bsize, used = total - f.bavail * f.bsize;
      const pct = total ? Math.round((used / total) * 100) : 0;
      return `${pct > 80 ? WARN : 'OK: '}database ${kb(db)}; volume ${kb(used)} of ${kb(total)} used (${pct}%)`;
    }),
    item('Server errors this week', () => {
      if (!thisWeek) throw new Error('unread');
      const n = thisWeek.x_error || 0;
      return n ? bad(`${n} this week; look at the Railway log`) : 'OK: none this week';
    }),
    item('New connections today', () => {
      if (!thisWeek) throw new Error('unread');
      const cap = Number(env.ANONYMOUS_PER_DAY) || 2000, n = store.countIdentitiesSince(new Date(dayMs(today)).toISOString());
      const away = thisWeek.x_turned_away || 0;
      return `${n > cap * 0.8 || away ? WARN : 'OK: '}${n} of ${cap} a day; ${away} turned away this week`;
    }),
    item('Running', () => {
      const sha = env.RAILWAY_GIT_COMMIT_SHA ? `; build ${String(env.RAILWAY_GIT_COMMIT_SHA).slice(0, 7)}` : '';
      return `since ${new Date(STARTED).toISOString().slice(0, 16).replace('T', ' ')} UTC (${ago(now - STARTED)})${sha}`;
    }),
  ];
}

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

// The private page: weeks as rows, steps as columns, and where the goals stand
export function statsPage(weeks = 12, { env = process.env, now = Date.now() } = {}) {
  const rows = store.funnelWeeks(weeks), total = store.funnelTotals(), kept = store.countIdentitiesSince('1970-01-01');
  const steps = Object.keys(STEPS);
  const head = `<tr><th>Week of</th>${steps.map((k) => `<th>${esc(STEPS[k])}</th>`).join('')}</tr>`;
  const body = rows.map((r) => `<tr><td>${esc(r.week)}</td>${steps.map((k) => `<td>${r.counts[k] || 0}</td>`).join('')}</tr>`).join('');
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>Got a Plan counts</title>
<style>:root{color-scheme:light dark}body{font:15px/1.5 system-ui,sans-serif;max-width:60rem;margin:2rem auto;padding:0 1rem}table{border-collapse:collapse;width:100%}th,td{text-align:right;padding:.4rem .6rem;border-bottom:1px solid #8884}th:first-child,td:first-child{text-align:left}dl.h{display:grid;grid-template-columns:max-content 1fr;gap:.2rem 1rem}dl.h dt{font-weight:600}dl.h dd{margin:0}th{font-weight:600;font-size:13px}.m{opacity:.7}</style></head><body>
<h1>Got a Plan counts</h1>
<h2>Health</h2>
<dl class="h">${healthRows(env, now).map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`).join('')}</dl>
<p class="m">Read when this page is opened. It cannot tell you about an outage while nobody is looking.</p>
<p class="m">Counts per week, from the day counting began. No account, trip or place is behind a number.</p>
<p><b>${total.connected || 0}</b> connections counted in all, <b>${kept}</b> still kept (connections never saved to an account are deleted after a while). Goals: ${Object.entries(GOALS).map(([d, n]) => `${n} people by day ${d}`).join(', ')}.</p>
<table>${head}${body || `<tr><td colspan="${steps.length + 1}">Nothing counted yet.</td></tr>`}</table>
<p class="m">Totals: ${steps.map((k) => `${esc(STEPS[k])} ${total[k] || 0}`).join(' · ')}</p>
</body></html>`;
}
