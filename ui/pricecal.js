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

// fares: [{ depart, return, pp, currency }]; sel: { out, back }; win: { from, until, minN, maxN }; currency: the traveller's
export function priceCalendar({ fares: given, sel, win, onPick, onClear, onSearch, busy, where = 'on every site', currency = 'EUR' }) {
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
  for (let m = `${start.slice(0, 7)}-01`; m <= end; m = addDays(`${m.slice(0, 7)}-28`, 4).slice(0, 7) + '-01') months.push(m);

  const cell = (d) => {
    const p = d === out ? leave.get(d) : price.get(d);
    const past = d < first || (out && !back && d <= out);
    const cls = ['pc-day', p != null && cheap(p) ? 'low' : '', !inWin(d) && !fits(d) ? 'dim' : '', fits(d) ? 'fit' : '',
      d === out ? 'sel out' : '', d === back ? 'sel back' : '', out && back && d > out && d < back ? 'between' : ''].filter(Boolean).join(' ');
    return h('button', { class: cls, disabled: past, 'data-day': d, 'aria-pressed': String(d === out || d === back),
      'aria-label': `${day(d)}${p != null ? `, from ${(d === out ? aboutLeave : about).has(d) ? 'about ' : ''}${money(p, cur)} per person` : ', no price yet'}`, onclick: () => onPick(d) },
    h('b', { text: String(Number(d.slice(8))) }), h('span', { text: p != null ? short(p) : '–' }));
  };
  const month = (m) => {
    const y = Number(m.slice(0, 4)), mo = Number(m.slice(5, 7));
    const n = new Date(Date.UTC(y, mo, 0)).getUTCDate();
    // only the weeks from the first day that matters to the last
    const list = Array.from({ length: n }, (_, i) => `${m.slice(0, 8)}${String(i + 1).padStart(2, '0')}`).filter((d) => d >= weekFrom && d <= weekTo);
    if (!list.length) return null;
    const lead = (new Date(`${list[0]}T00:00:00Z`).getUTCDay() + 6) % 7;
    return h('div', { class: 'pc-month' },
      h('p', { class: 'pc-mname', text: MONTH.format(new Date(Date.UTC(y, mo - 1, 1))) }),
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
    top ? h('button', { class: 'pc-cheap ghost', onclick: () => onPick(top[0]) }, `${out ? 'Cheapest day back' : 'Cheapest day to leave'}: ${day(top[0])}`, h('b', { text: ` ${about.has(top[0]) ? 'about ' : ''}${money(top[1], cur)}` })) : h('div', { class: 'pc-cheap-gap', 'aria-hidden': 'true' }),
    h('div', { class: 'pc-week', 'aria-hidden': 'true' }, WEEK.map((w) => h('span', { text: w }))),
    h('div', { class: 'pc-months' }, months.map(month)),
    out && back ? h('button', { class: 'pc-go', disabled: busy, onclick: onSearch }, icon(Search), `Search ${day(out)} – ${day(back)} ${where}`) : null);
}
