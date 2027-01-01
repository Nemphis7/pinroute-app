// Small DOM and formatting helpers shared by the planner's screens. Text always goes through textContent, never HTML.
const SVG = 'http://www.w3.org/2000/svg';

export function h(tag, props = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'text') el.textContent = v;
    else if (k === 'value') el.value = v;
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const c of kids.flat(Infinity)) if (c != null && c !== false) el.append(c.nodeType ? c : document.createTextNode(String(c)));
  return el;
}
// The title of a page opened over the trip: the focus lands on it, so a keyboard or a screen reader starts where it does
export const pageTitle = (text, more) => h('h2', { id: 'page-t', tabindex: '-1', text, ...more });
export function s(tag, attrs = {}, text) {
  const el = document.createElementNS(SVG, tag);
  for (const [k, v] of Object.entries(attrs)) if (v != null) el.setAttribute(k, v);
  if (text != null) el.textContent = text;
  return el;
}
// Lucide line icons, one size and one stroke
export function icon(node) {
  const svg = s('svg', { class: 'i', viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', 'stroke-width': '1.75', 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true' });
  for (const [tag, attrs] of node) svg.append(s(tag, attrs));
  return svg;
}

const UTC = { timeZone: 'UTC' };
const DAY = new Intl.DateTimeFormat('en-GB', { weekday: 'short', day: 'numeric', month: 'short', ...UTC });
const DM = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', ...UTC });
const DMY = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric', ...UTC });
const LONG = new Intl.DateTimeFormat('en-GB', { weekday: 'long', day: 'numeric', month: 'long', ...UTC });
export const date = (iso) => new Date(`${iso}T00:00:00Z`);
// A trip without dates yet (trip.undated) counts its days: while its first day is set here, every day of it reads
// "Day 3" wherever a date would be printed, on the screen and in what is asked of Claude. Null for every other screen.
// Only the trip's own days are numbered (first to last): any other date on the screen stays a date.
let dayOne = null, dayLast = null;
export const setDayOne = (first, last) => { dayOne = first || null; dayLast = last || null; };
export const dayNo = (iso) => (dayOne && iso >= dayOne && iso <= dayLast ? Math.round((date(iso) - date(dayOne)) / 864e5) + 1 : null);
const numbered = (iso) => { const n = dayNo(iso); return n ? `Day ${n}` : null; };
export const day = (iso) => numbered(iso) || DAY.format(date(iso));
export const dm = (iso) => numbered(iso) || DM.format(date(iso));
export const dmy = (iso) => numbered(iso) || DMY.format(date(iso));
export const longDay = (iso) => numbered(iso) || LONG.format(date(iso));
export const span = (a, b) => (dayNo(a) && dayNo(b) ? (a === b ? `Day ${dayNo(a)}` : `Day ${dayNo(a)}–${dayNo(b)}`) : dateSpan(a, b));
// With the year, where it says something: a trip in another year than `now`, or one over New Year
export const spanYear = (a, b, now) => {
  if (dayNo(a) || (a.slice(0, 4) === now.slice(0, 4) && a.slice(0, 4) === b.slice(0, 4))) return span(a, b);
  return a.slice(0, 4) === b.slice(0, 4) ? `${dateSpan(a, b)} ${a.slice(0, 4)}` : `${DMY.format(date(a))} – ${DMY.format(date(b))}`;
};
// The dates themselves, also on the screen of a trip that numbers its days (the list of the traveller's other trips)
export const dateSpan = (a, b) => {
  const A = date(a), B = date(b);
  if (a === b) return DM.format(A);
  return A.getUTCMonth() === B.getUTCMonth() && A.getUTCFullYear() === B.getUTCFullYear() ? `${A.getUTCDate()}–${DM.format(B)}` : `${DM.format(A)} – ${DM.format(B)}`;
};
export const days = (a, b) => Math.round((date(b) - date(a)) / 864e5);
export const plusDays = (iso, n) => new Date(date(iso).getTime() + n * 864e5).toISOString().slice(0, 10);
export const nightsTxt = (n) => `${n} night${n === 1 ? '' : 's'}`;
export const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
// "2 adults and 2 children", or "3 travellers" with none
export const travellers = (adults, kids = []) => (kids.length ? `${plural(adults, 'adult')} and ${plural(kids.length, 'child', 'children')}` : plural(adults, 'traveller'));
// The children's ages in brackets after them: "age 7", "ages 4, 7"
export const agesOf = (kids) => `${kids.length === 1 ? 'age' : 'ages'} ${kids.join(', ')}`;
// A trip's travellers for the assistant, with what a hotel, a fare or an outing needs to know: "2 adults and 1 child (age 7)"
export const whoGoes = ({ adults, children = [] }) => `${plural(adults, 'adult')}${children?.length ? ` and ${plural(children.length, 'child', 'children')} (${agesOf(children)})` : ''}`;
export const money = (n, c) => new Intl.NumberFormat('en-GB', { style: 'currency', currency: c || 'EUR', maximumFractionDigits: 0 }).format(n);
// What was paid, to the cent: "€134.50"; without any, "€134"
export const paidMoney = (n, c) => (Number.isInteger(n) ? money(n, c) : new Intl.NumberFormat('en-GB', { style: 'currency', currency: c || 'EUR' }).format(n));
// A ticket's price for one person: "from €14 each", and something that costs nothing is free
export const fromPrice = (n, c, each = true) => (n == null ? null : n > 0 ? `from ${money(n, c)}${each ? ' each' : ''}` : 'Free');
// "Peru, Bolivia and Chile"
export const listed = (xs) => (xs.length > 1 ? `${xs.slice(0, -1).join(', ')} and ${xs.at(-1)}` : xs[0] || '');
// A stay's nights with what one night costs: "3 nights · €84 a night"; a single night or no price gives the nights only.
// Hotel sites and budgets think per night, a stay total alone hides that a longer stop costs less each night.
export const nightsPrice = (n, price, c) => (price > 0 && n > 1 ? `${nightsTxt(n)} · ${money(price / n, c)} a night` : nightsTxt(n));
export const hm = (m) => (m == null ? '' : m < 60 ? `${m} min` : `${Math.floor(m / 60)} h${m % 60 ? ` ${String(m % 60).padStart(2, '0')}` : ''}`);
export const clock = (iso) => String(iso || '').slice(11, 16);            // times are local at each airport, shown as given
// When a fare was looked up, in the device's time: the time alone on that day, the day with it after that (a fare stays
// in a new trip until its day out, so a card can be days old)
export const checkedAt = (iso, now = new Date()) => {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const t = d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
  return d.toDateString() === now.toDateString() ? t : `${d.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' })}, ${t}`;
};
// Enter, but not the one that picks a word while the keyboard still composes it (Japanese, Chinese, Korean): Safari ends
// the composing before that key arrives and tells it by the code 229
export const isEnter = (e) => e.key === 'Enter' && !e.isComposing && e.keyCode !== 229;
export const today = (at) => { const d = at ? new Date(at) : new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
