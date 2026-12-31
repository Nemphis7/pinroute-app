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
  add_tap: 'Tapped Add to Claude',
  start_tap: 'Tapped Start your first trip',
  planner_first: 'Saw the planner',
  first_fares: 'Saw flight fares',
  first_trip: 'Started a first trip',
  first_link: 'Opened a first booking link',
  came_back: 'Came back in a later week',
  way_tripcom: 'Flights: chose Trip.com',
  way_later: 'Flights: chose plan now, flights later',
  way_connect: 'Flights: chose connect a flight site',
};
// The steps counted once per connection (and the taps that began with them): their first week is where the people block starts
const ONCE = ['add_tap', 'start_tap', 'planner_first', 'first_fares', 'first_trip', 'first_link', 'came_back'];
export const ORIGINAL = ['connected', 'trip_started', 'fares_shown', 'route_chosen', 'hotel_link', 'tour_link', 'flight_link', 'ground_link', 'esim_link'];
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

// Once per connection: the connection remembers which steps it was counted for (store.markFirst). No identity, no count.
export function countOnce(identity, step) {
  if (!identity?.id || !STEPS[step]) return;
  try { if (store.markFirst(identity.id, step)) count(step); } catch (e) { console.error('Counter failed:', e.message); }
}

// A connection used again in a later calendar week than the one it was made in counts once as "came back". The caller
// only asks about connections not seen for an hour, so this reads the database at most once an hour per connection.
export function noteReturn(identity, now = Date.now()) {
  try {
    const made = Date.parse(identity?.created);
    if (Number.isFinite(made) && weekOf(now) > weekOf(made)) countOnce(identity, 'came_back');
  } catch (e) { console.error('Counter failed:', e.message); }
}

// Whether a request to a tap address is a real person's tap and not a link checker, preview or crawler.
// A known bot name (or none) never counts, whatever else it sends. Then a browser must show it: the "user" line (a tap
// or key press), or a page opened by following a link from another page (site is not "none", which is an address typed
// or fetched directly). A visitor that sends no sec-fetch lines is no current browser (crawlers with years-old browser
// names came in this way) and does not count.
const BOT = /bot|crawl|spider|preview|fetch|curl|wget|monitor|uptime|headless|python|http|scrapy|lighthouse|slurp|facebookexternalhit|meta-external|ahrefs|semrush|mj12|bytespider|claude-user|claude-web|perplexity/i;
export function realTap(headers = {}) {
  const ua = String(headers['user-agent'] || '').trim();
  if (!ua || BOT.test(ua)) return false;
  if (/prefetch|prerender/i.test(`${headers['sec-purpose'] || ''} ${headers.purpose || ''}`)) return false;   // a browser loading the link ahead of any tap
  if (headers['sec-fetch-user'] === '?1') return true;
  const site = headers['sec-fetch-site'];
  return headers['sec-fetch-mode'] === 'navigate' && headers['sec-fetch-dest'] === 'document' && !!site && site !== 'none';
}

// Health counters (names outside STEPS, so the weekly table never shows them): same never-throw behaviour as count
export function countHealth(name) {
  try { store.bumpFunnel(weekOf(), name); } catch (e) { console.error('Counter failed:', e.message); }
}

// A partner-link check reported by travelpayouts.mjs: how many links of a step were made and how many stayed plain;
// brands (optional) is { Brand: { ok, missed } } for the same links
export function notePartnerLinks(step, ok, missed, brands) {
  try {
    if (ok > 0) store.bumpFunnel(weekOf(), `x_pl_ok_${step}`, ok);
    if (missed > 0) store.bumpFunnel(weekOf(), `x_pl_miss_${step}`, missed);
    for (const [b, c] of Object.entries(brands || {})) {
      if (c?.ok > 0) store.bumpFunnel(weekOf(), `x_plb_ok_${step}|${b}`, c.ok);
      if (c?.missed > 0) store.bumpFunnel(weekOf(), `x_plb_miss_${step}|${b}`, c.missed);
    }
  } catch (e) { console.error('Counter failed:', e.message); }
}

// A place-photo look-up reported by photos.mjs: result 'found' | 'none' | 'busy', kind 'stop' | 'place' | 'todo' | 'other'
export function notePhoto(result, kind) {
  if (!['found', 'none', 'busy'].includes(result)) return;
  countHealth(`x_ph_${result}_${['stop', 'place', 'todo'].includes(kind) ? kind : 'other'}`);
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
      const word = { saved: 'saved', there: 'already there', skipped: 'skipped (database looked empty or could not be read)', failed: 'failed' }[out];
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
    item('Partner links this week', () => {
      if (!thisWeek) throw new Error('unread');
      const made = [], stayed = []; let missed = 0;
      for (const s of ['flight', 'tour', 'hotel', 'esim', 'ground']) {
        const o = thisWeek[`x_pl_ok_${s}`] || 0, m = thisWeek[`x_pl_miss_${s}`] || 0;
        if (o) made.push(`${s} ${o} made`);
        if (m) {
          missed += m;
          // the brands that missed, from the per-brand counters (older counts have none)
          const miss = Object.keys(thisWeek).filter((k) => k.startsWith(`x_plb_miss_${s}|`)).map((k) => { const b = k.slice(k.indexOf('|') + 1); return `${b} ${thisWeek[k]} of ${thisWeek[k] + (thisWeek[`x_plb_ok_${s}|${b}`] || 0)}`; });
          stayed.push(`${s} ${m} of ${o + m} not converted${miss.length ? ` (${miss.join(', ')})` : ''}`);
        }
      }
      if (!made.length && !stayed.length) return ok('none asked for this week');
      const t = [...stayed, ...made].join('; ');
      return missed ? bad(t) : ok(t);
    }),
    item('Place photos this week', () => {
      if (!thisWeek) throw new Error('unread');
      const n = (r, k) => thisWeek[`x_ph_${r}_${k}`] || 0, kinds = [['stop', 'stops'], ['place', 'map places'], ['todo', 'things to do'], ['other', 'other']];
      const sum = (r) => kinds.reduce((a, [k]) => a + n(r, k), 0);
      const found = sum('found'), none = sum('none'), busy = sum('busy');
      if (!found && !none && !busy) return 'none looked up this week';
      const per = kinds.map(([k, l]) => [l, n('found', k), n('found', k) + n('none', k)]).filter(([, , t]) => t).map(([l, f, t]) => `${l} ${f} of ${t}`);
      const t = `${found} of ${found + none} look-ups found a photo${per.length ? ` (${per.join(', ')})` : ''}; ${busy} answered busy`;
      return busy > found + none && busy >= 5 ? bad(t) : ok(t);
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

// The one sentence naming where most people drop out, from the totals of connected, planner_first, first_trip, first_link
// since the once-per-connection counts began (connections were counted long before; all-time totals would always blame the first step)
const LOSS_PAIRS = [['connected', 'planner_first', 'who connected never saw the planner'], ['planner_first', 'first_trip', 'who saw the planner never started a trip'], ['first_trip', 'first_link', 'who started a trip never opened a booking link']];
export function biggestLoss(t = {}) {
  const none = 'Not enough counted yet to name the weakest step.';
  if (!(t.connected > 0)) return none;
  let best = null;
  for (const [a, b, what] of LOSS_PAIRS) {
    const from = t[a] || 0, drop = from - (t[b] || 0);
    if (drop > 0 && (!best || drop > best.drop)) best = { drop, from, what };
  }
  return best ? `Biggest loss: ${best.drop} of ${best.from} ${best.what}.` : none;
}

// The private page: health, people counted once, then weeks as rows and the calls counted as columns
export function statsPage(weeks = 12, { env = process.env, now = Date.now() } = {}) {
  const rows = store.funnelWeeks(weeks), total = store.funnelTotals(), kept = store.countIdentitiesSince('1970-01-01');
  const week = rows.find((r) => r.week === weekOf(now))?.counts || {};
  const steps = ORIGINAL;
  const head = `<tr><th>Week of</th>${steps.map((k) => `<th>${esc(STEPS[k])}</th>`).join('')}</tr>`;
  const body = rows.map((r) => `<tr><td>${esc(r.week)}</td>${steps.map((k) => `<td>${r.counts[k] || 0}</td>`).join('')}</tr>`).join('');
  const people = ['add_tap', 'connected', 'planner_first', 'first_fares', 'first_trip', 'first_link', 'came_back'];
  const since = store.funnelFirstWeek(ONCE), ppl = since ? store.funnelTotals(since) : {};
  const pct = (k) => (k === 'add_tap' || k === 'connected' || !ppl.connected ? '' : `${Math.round(((ppl[k] || 0) / ppl.connected) * 100)}%`);
  const peopleRows = people.map((k) => `<tr><td>${esc(STEPS[k])}</td><td>${ppl[k] || 0}</td><td>${week[k] || 0}</td><td>${pct(k)}</td></tr>`).join('');
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>Got a Plan counts</title>
<style>:root{color-scheme:light dark}body{font:15px/1.5 system-ui,sans-serif;max-width:60rem;margin:2rem auto;padding:0 1rem}table{border-collapse:collapse;width:100%}th,td{text-align:right;padding:.4rem .6rem;border-bottom:1px solid #8884}th:first-child,td:first-child{text-align:left}dl.h{display:grid;grid-template-columns:max-content 1fr;gap:.2rem 1rem}dl.h dt{font-weight:600}dl.h dd{margin:0}th{font-weight:600;font-size:13px}.m{opacity:.7}</style></head><body>
<h1>Got a Plan counts</h1>
<h2>Health</h2>
<dl class="h">${healthRows(env, now).map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`).join('')}</dl>
<p class="m">Read when this page is opened. It cannot tell you about an outage while nobody is looking.</p>
<h2>People, each counted once</h2>
<p class="m">${since ? `Counted since the week of ${esc(since)}, when these counts began.` : 'These counts begin with the first one.'} A person is a connection: someone who connects from two devices counts twice. Came back: used again in a later calendar week than the one it connected in.</p>
<table><tr><th>Step</th><th>Since then</th><th>This week</th><th>of connected</th></tr>${peopleRows}</table>
<p>${esc(biggestLoss(ppl))}</p>
<p class="m">Tapped Start your first trip: ${total.start_tap || 0}<br>Flights ways chosen: Trip.com ${total.way_tripcom || 0} · plan now, flights later ${total.way_later || 0} · connect a flight site ${total.way_connect || 0}</p>
<h2>Calls</h2>
<p class="m">Counts per week, from the day counting began. No account, trip or place is behind a number.</p>
<p><b>${total.connected || 0}</b> connections counted in all, <b>${kept}</b> still kept (connections never saved to an account are deleted after a while). Goals: ${Object.entries(GOALS).map(([d, n]) => `${n} people by day ${d}`).join(', ')}.</p>
<p class="m">Every call counted (one person can count several times)</p>
<table>${head}${body || `<tr><td colspan="${steps.length + 1}">Nothing counted yet.</td></tr>`}</table>
<p class="m">Totals: ${steps.map((k) => `${esc(STEPS[k])} ${total[k] || 0}`).join(' · ')}</p>
</body></html>`;
}
