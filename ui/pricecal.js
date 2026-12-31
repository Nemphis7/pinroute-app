// A price calendar, as the flight sites have it: a month grid with the cheapest fare per person under each day, the
// cheap days in green. First the traveller taps the day they leave (each day shows the cheapest return leaving then),
// then the day they come back (each day shows the cheapest return for that pair); the nights that fit the trip length
// are tinted. The prices come from every fare saved from every site and, where the server has them, the day-by-day
// recent prices; a day nobody has priced yet shows a dash. Fares in other currencies are put into the traveller's
// currency at a rough rate first, so a fare in dollars never looks cheaper than one in euros just by its number.
import { X, Search } from 'lucide';
import { h, icon, money, day, today } from './dom.js';
import { addDays, diffDays, inOneCurrency } from '../src/discover.mjs';

const WEEK = ['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su'];
const MONTH = new Intl.DateTimeFormat('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' });
const short = (n) => (n >= 10000 ? `${Math.round(n / 1000)}k` : String(Math.round(n)));

// Prices for tiles as narrow as a month's: with their sign while that fits, as bare numbers when it doesn't ("1,205", the
// line below says the currency), shortened when even that is too wide or when they are in several currencies ("CA$1.2K").
// list: [{ pp, currency }] → { text: [...], currency: the one to name below, or null }
export function tilePrices(list) {
  const fits = (t) => t.every((x) => x.length <= 7), full = list.map((x) => money(x.pp, x.currency));
  if (fits(full)) return { text: full, currency: null };
  const several = new Set(list.map((x) => x.currency)).size > 1;
  const as = (o) => list.map((x) => new Intl.NumberFormat('en-GB', { maximumFractionDigits: 0, ...o, ...(several && { style: 'currency', currency: x.currency }) }).format(x.pp));
  const bare = several ? null : as({});
  return { text: bare && fits(bare) ? bare : as({ notation: 'compact', maximumFractionDigits: 1 }), currency: several ? null : list[0].currency };
}

// The months on show. A window of up to three months is all there. A longer one shows two, from the first with a price,
// and the rest on a tap, so the fares below stay near. Kept while days are tapped: the day under the finger stays put. When
// neither of them has a price any more and others do (another country's fares, direct flights only), they are found anew.
let on = {};                       // { key, from, to, all, priced }: the window it is for, and the first and last month shown
function monthsOn(months, key, { out, far, priced }) {
  const of = (d) => `${d.slice(0, 7)}-01`, end = months.at(-1), had = on.key === key ? on : { key };
  const last = (m) => (m > end ? end : m), has = (m) => priced.has(m.slice(0, 7)), bare = months.some(has) && !months.some((m) => has(m) && m >= had.from && m <= had.to);
  if (had.all || (!out && months.length <= 3)) on = { ...had, from: months[0], to: end };
  else if (out) {
    const at = of(out), from = had.from && at >= had.from && at <= had.to ? had.from : at;   // further on when it was picked for them
    on = { ...had, from, to: [last(had.to || at), last(of(far)), at].sort().at(-1), priced: false };
  } else if (!had.priced || bare) {
    const i = Math.min(Math.max(0, months.findIndex(has)), months.length - 2);
    on = { ...had, from: months[i], to: months[i + 1], priced: priced.size > 0 };
  }
  return months.filter((m) => m >= on.from && m <= on.to);
}

// fares: [{ depart, return, pp, currency }]; sel: { out, back }; win: { from, until, minN, maxN }; currency: the traveller's
export function priceCalendar({ fares: given, sel, win, onPick, onClear, onSearch, onAll, busy, where = 'on every site', currency = 'EUR' }) {
  const out = sel.out || null, back = sel.back || null;
  const { fares, currency: cur, rough } = inOneCurrency(given, currency);
  // the price under each day: leaving that day, or, with the day out picked, coming back that day
  const price = new Map(), about = new Set();      // about: the days whose price is a fare from another currency
  for (const f of fares) {
    const k = out ? (f.depart === out ? f.return : null) : f.depart;
    // on an equal price the fare already in the traveller's currency wins, so the day is not marked "about" needlessly
    if (k && (!price.has(k) || f.pp < price.get(k) || (f.pp === price.get(k) && !f.was))) { price.set(k, f.pp); if (f.was) about.add(k); else about.delete(k); }
  }
  const leave = new Map(), aboutLeave = new Set();  // the day out keeps its own price once the day back is shown
  for (const f of fares) {
    if (!leave.has(f.depart) || f.pp < leave.get(f.depart) || (f.pp === leave.get(f.depart) && !f.was)) { leave.set(f.depart, f.pp); if (f.was) aboutLeave.add(f.depart); else aboutLeave.delete(f.depart); }
  }
  const vals = [...price.values()];
  const lo = Math.min(...vals), hi = Math.max(...vals);
  const cheap = (p) => vals.length > 1 && p <= lo + (hi - lo) * 0.25;
  const first = today();
  const last = out ? addDays(out, Math.max(win.maxN + 7, 21)) : addDays(win.until, 0);
  const start = win.from < first ? first : win.from;
  const end = [last, ...price.keys()].sort().at(-1);
  const inWin = (d) => d >= win.from && d <= win.until;
  const fits = (d) => out && !back && diffDays(out, d) >= win.minN && diffDays(out, d) <= win.maxN;

  const wd = (d) => (new Date(`${d}T00:00:00Z`).getUTCDay() + 6) % 7;
  // the cheapest day still open to pick, as a shortcut: a day to leave inside the window, or with that picked, a day back that fits the nights
  const open = back ? [] : [...price].filter(([d]) => d >= first && (out ? fits(d) : inWin(d))).sort((x, y) => x[1] - y[1] || (x[0] < y[0] ? -1 : 1));
  const top = open.length > (out ? 0 : 1) ? open[0] : null;
  const weekFrom = addDays(start, -wd(start)), weekTo = addDays(end, 6 - wd(end));
  const months = [];
  const after = (m) => `${addDays(`${m.slice(0, 7)}-28`, 4).slice(0, 7)}-01`;
  for (let m = `${start.slice(0, 7)}-01`; m <= end; m = after(m)) months.push(m);
  const key = `${win.from}|${win.until}`, shown = monthsOn(months, key, { out, far: out ? addDays(out, win.maxN) : null, priced: new Set([...price.keys()].map((d) => d.slice(0, 7))) });

  const week = () => h('div', { class: 'pc-week', 'aria-hidden': 'true' }, WEEK.map((w) => h('span', { text: w })));
  const cell = (d) => {
    const p = d === out ? leave.get(d) : price.get(d);
    const over = d < first, sooner = out && !back && d < out;      // sooner than the day out: a tap leaves then instead
    const cls = ['pc-day', p != null && cheap(p) ? 'low' : '', sooner || (!inWin(d) && !fits(d)) ? 'dim' : '', fits(d) ? 'fit' : '',
      d === out ? 'sel out' : '', d === back ? 'sel back' : '', out && back && d > out && d < back ? 'between' : ''].filter(Boolean).join(' ');
    return h('button', { class: cls, disabled: over, 'data-day': d, 'aria-pressed': String(d === out || d === back),
      'aria-label': `${day(d)}${p != null ? `, from ${(d === out ? aboutLeave : about).has(d) ? 'about ' : ''}${money(p, cur)} per person` : sooner ? ', leave then instead' : ', no price yet'}`, onclick: () => onPick(d) },
    h('b', { text: String(Number(d.slice(8))) }), h('span', { text: p != null ? short(p) : '–' }));
  };
  // whole: with every week of it, for the month beside a single one where there is room for two
  const month = (m, whole = false) => {
    const y = Number(m.slice(0, 4)), mo = Number(m.slice(5, 7));
    const n = new Date(Date.UTC(y, mo, 0)).getUTCDate();
    // only the weeks from the first day that matters to the last
    const list = Array.from({ length: n }, (_, i) => `${m.slice(0, 8)}${String(i + 1).padStart(2, '0')}`).filter((d) => d >= weekFrom && (whole || d <= weekTo));
    if (!list.length) return null;
    const lead = (new Date(`${list[0]}T00:00:00Z`).getUTCDay() + 6) % 7;
    return h('div', { class: `pc-month${whole ? ' beside' : ''}` },
      h('p', { class: 'pc-mname', text: MONTH.format(new Date(Date.UTC(y, mo - 1, 1))) }), week(),
      h('div', { class: 'pc-grid' }, Array.from({ length: lead }, () => h('span')), list.map(cell)));
  };
  const field = (label, d, which) => h('div', { class: `pc-field${(which === 'out' && !out) || (which === 'back' && out && !back) ? ' now' : ''}` },
    h('span', { class: 'fs-label', text: label }), h('b', { text: d ? day(d) : which === 'out' ? 'Tap a day' : out ? 'Tap a day' : '–' }),
    d ? h('button', { class: 'icon ghost', 'aria-label': `Clear ${label.toLowerCase()}`, onclick: () => onClear(which) }, icon(X)) : null);

  return h('section', { class: 'pcal', 'aria-label': 'Price calendar' },
    h('div', { class: 'pc-fields' }, field('Out', out, 'out'), field('Back', back, 'back')),
    h('p', { class: 'small pc-hint', text: !out ? `Cheapest return per person by the day you leave${vals.length ? `, in ${cur}${rough ? ' (other currencies at a rough rate)' : ''}` : ''}. Green is cheap.`
      : !back ? `Now the day you come back. ${win.minN === win.maxN ? `${win.minN} nights` : `${win.minN}–${win.maxN} nights`} are tinted.`
        : `${diffDays(out, back)} nights. The fares below are for these dates.` }),
    top ? h('button', { class: 'pc-cheap ghost', onclick: () => onPick(top[0]) }, h('span', {}, `${out ? 'Cheapest day back' : 'Cheapest day to leave'}: `, h('span', { class: 'pc-top' }, day(top[0]), h('b', { text: ` ${about.has(top[0]) ? 'about ' : ''}${money(top[1], cur)}` })))) : h('div', { class: 'pc-cheap-gap', 'aria-hidden': 'true' }),
    week(),
    h('div', { class: 'pc-months' }, shown.map((m) => month(m)), shown.length === 1 ? month(after(shown[0]), true) : null),
    !out && shown.length < months.length ? h('button', { class: 'ghost pc-all', onclick: () => {
      on = { key, all: true }; onAll?.();
      // Reading goes on where it stopped: at the first day of the month after the last one shown, else of the first of all
      const m = months.find((x) => x > shown.at(-1)) || months[0], next = [...document.querySelectorAll('.pcal .pc-day:not(:disabled)')].find((el) => el.dataset.day >= m);
      next?.focus({ preventScroll: true }); next?.scrollIntoView({ block: 'center' });
    } }, `Show all ${months.length} months`) : null,
    out && back ? h('button', { class: 'pc-go', disabled: busy, onclick: onSearch }, icon(Search), `Search ${day(out)} – ${day(back)} ${where}`) : null);
}
