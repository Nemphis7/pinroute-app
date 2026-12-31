// A trip as a page anyone with its link can read: for sharing with the people you travel with, and for printing or
// saving as a PDF. It is the same secret link as the trip's calendar (calendar_link), so making a new link or switching
// it off in the planner does both. The page holds what the calendar holds, minus booking confirmation numbers, and is
// kept out of search engines (src/server.mjs sends noindex, and robots.txt lets crawlers in to read it).
import { createHash } from 'node:crypto';
import { page } from './pages.mjs';
import { tripEvents } from './calendar.mjs';
import { tripMap } from './map.mjs';
import { schedule } from './trips.mjs';
import { isWebLink } from './links.mjs';
import { publicUrl } from './auth.mjs';

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const day = (iso) => new Date(`${iso.slice(0, 10)}T12:00:00Z`).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
const short = (iso) => new Date(`${iso.slice(0, 10)}T12:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' });

// The only script on the page: the print button. The page's Content-Security-Policy allows exactly this text (its hash).
export const PRINT_JS = "document.getElementById('print').addEventListener('click',()=>print())";
export const PRINT_JS_HASH = `sha256-${createHash('sha256').update(PRINT_JS).digest('base64')}`;

const CSS = `<style>
:root{--sea:#fbf8f0;--land:#ebe3cf}@media (prefers-color-scheme:dark){:root{--sea:#0f3125;--land:#1b4a39}}
.trip-meta{margin:-.8rem 0 1.2rem}.trip-map{display:block;width:100%;height:auto;max-height:32rem;border:1px solid var(--line);border-radius:14px;background:var(--sea);margin:0 0 1.2rem}
.trip-map .land{fill:var(--land)}.trip-map .borders{fill:none;stroke:var(--line);stroke-width:1}.trip-map .route{fill:none;stroke:var(--accent);stroke-width:2.5;stroke-linejoin:round;stroke-linecap:round}
.trip-map .dot{fill:var(--accent)}.trip-map .num{fill:var(--bg);font:600 11px Inter,system-ui,sans-serif;text-anchor:middle;dominant-baseline:central}
.stops{padding-left:1.4rem}.stops li{margin:.15rem 0}
.day{break-inside:avoid;margin:1.4rem 0 0}.day h3{margin:0 0 .3rem;font-size:.85rem;text-transform:uppercase;letter-spacing:.04em;color:var(--muted)}
.ev{background:var(--card);border:1px solid var(--line);border-radius:10px;padding:.6rem .85rem;margin:.4rem 0;break-inside:avoid}
.ev b{font-weight:600}.ev .t{font-variant-numeric:tabular-nums;color:var(--muted);margin-right:.4rem}.ev p{margin:.2rem 0 0;font-size:.92rem;white-space:pre-line;overflow-wrap:anywhere}
.print{font:inherit;font-weight:600;cursor:pointer;border:0;background:var(--accent);color:var(--bg);padding:.7rem 1.3rem;border-radius:999px;min-height:44px}.print:active{opacity:.85}.print:focus-visible{outline:3px solid var(--gold);outline-offset:3px}
@media print{:root{--bg:#fff;--card:#fff;--fg:#000;--muted:#444;--line:#bbb;--accent:#14392c;--sea:#fff;--land:#eee;color-scheme:light}.trip-map{max-height:11cm}.noprint,footer{display:none}main{padding:0;max-width:none}a{color:inherit;text-decoration:none}}
</style>`;

// The stops with nights, numbered as in the list under the map
function mapSvg(stops) {
  const m = tripMap(stops, { long: 640, short: 380 });
  if (!m) return '';
  const pts = m.points.filter(Boolean);
  const route = pts.length > 1 ? `<polyline class="route" points="${pts.map((p) => p.join(',')).join(' ')}"/>` : '';
  const dots = m.points.map((p, i) => (p ? `<circle class="dot" cx="${p[0]}" cy="${p[1]}" r="9"/><text class="num" x="${p[0]}" y="${p[1]}">${i + 1}</text>` : '')).join('');
  return `<svg class="trip-map" viewBox="0 0 ${m.w} ${m.h}" role="img" aria-label="Map of the stops"><path class="land" d="${esc(m.land)}"/><path class="borders" d="${esc(m.borders)}"/>${route}${dots}</svg>`;
}

// A description's text, with each web address shown as a link named by its site instead of the long address
const host = (u) => { try { return new URL(u).hostname.replace(/^www\./, ''); } catch { return null; } };
const lines = (text) => String(text).split(/(https?:\/\/\S*[^\s.,;:!?)\]])/).map((part, i) => (i % 2 && isWebLink(part) && host(part) ? `<a href="${esc(part)}" rel="noopener nofollow">${esc(host(part))}</a>` : esc(part))).join('');

export function tripPage(trip, picks = {}, env = process.env) {
  const rows = schedule(trip), staying = rows.filter((s) => s.nights > 0);
  const { events } = tripEvents(trip, picks, { share: true });
  const end = rows.length ? rows.at(-1).depart : trip.start;
  const nights = staying.reduce((n, s) => n + s.nights, 0);
  const byDay = new Map();
  for (const e of events) {
    const d = e.sort.slice(0, 10);        // every event's sort key starts with its day as YYYY-MM-DD
    if (!byDay.has(d)) byDay.set(d, []);
    byDay.get(d).push(e);
  }
  // A timed event starts as 20270225T090000 (local) or …Z (a flight set in UTC, whose local times are in its title)
  const time = (e) => (!e.allDay && /^\d{8}T\d{6}$/.test(e.start) ? `<span class="t">${e.start.slice(9, 11)}:${e.start.slice(11, 13)}</span>` : '');
  const stopOf = (e) => (e.summary.startsWith('📍') ? staying.find((x) => e.start === x.arrive && e.summary.slice(2).trim().startsWith(x.place)) : null);
  const stopNote = (s) => (s ? ` <span class="muted">· ${s.nights} night${s.nights === 1 ? '' : 's'}, until ${short(s.depart)}</span>` : '');
  // A stop's first line ("Stop 2 of 5 on …") says what the heading already does
  const desc = (e, s) => (s ? e.description.split('\n\n').slice(1).join('\n\n') : e.description);
  const body = `<p class="trip-meta muted">${esc(day(trip.start))} to ${esc(day(end))} · ${nights} night${nights === 1 ? '' : 's'} · ${staying.length} stop${staying.length === 1 ? '' : 's'}</p>
${mapSvg(staying)}
<ol class="stops">${staying.map((s) => `<li><b>${esc(s.place)}</b> <span class="muted">${esc(short(s.arrive))} to ${esc(short(s.depart))}</span></li>`).join('')}</ol>
<div class="actions noprint"><button class="print" id="print" type="button">Print or save as PDF</button></div>
<h2>Day by day</h2>
${[...byDay].map(([d, list]) => `<section class="day"><h3>${esc(day(d))}</h3>${list.map((e) => { const s = stopOf(e), d = desc(e, s); return `<div class="ev">${time(e)}<b>${esc(e.summary)}</b>${stopNote(s)}${d ? `<p>${lines(d)}</p>` : ''}</div>`; }).join('')}</section>`).join('\n')}
<p class="muted noprint" style="margin-top:2rem">Planned with Got a Plan, the AI trip planner inside your chat. <a href="${esc(publicUrl(env))}/">Plan your own trip</a>.</p>
<script>${PRINT_JS}</script>`;
  // What a messenger shows when the link is pasted: the trip's name, dates and stops. No address of the page in it
  const tab = `${trip.name} · Got a Plan`;
  const places = staying.map((s) => s.place);
  const description = [`${day(trip.start)} to ${day(end)}`, places.length > 1 ? `${places.slice(0, -1).join(', ')} and ${places.at(-1)}` : places[0]].filter(Boolean).join(' · ');
  const preview = `<meta property="og:type" content="website"><meta property="og:site_name" content="Got a Plan"><meta property="og:title" content="${esc(tab)}"><meta property="og:description" content="${esc(description)}">`;
  return page(trip.name, body, env, { tab, description, head: `${CSS}${preview}<meta name="robots" content="noindex,nofollow">` });
}
