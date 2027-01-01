// What the trip costs and what is booked: a row above the route that opens the trip's budget (the flights, ferries and
// drives, hotels and activities picked, added up per currency and per person, against the trip's budget), the
// activities saved on the trip, and the small "booked it" form that keeps a confirmation number and the price paid.
// The server works the totals out (src/budget.mjs); this file only shows them and saves what the traveller types.
import { Wallet, Plane, BedDouble, Ticket, Check, ExternalLink, Plus, ChevronRight, Receipt } from 'lucide';
import { h, icon, day, money, paidMoney, fromPrice, plural, isEnter } from './dom.js';
import { headsNote } from './heads.js';
import { ui, render } from './core.js';
import { readAmount, signFits, typedAmount } from './amount.js';
import { plannedDay } from './todo.js';
import { ticketsOf, typedTime } from './days.js';

const KIND = { flight: ['Flights', Plane], transfer: ['Getting around'], hotel: ['Hotels', BedDouble], activity: ['Activities', Ticket] };
const STATE = { booked: ['Booked', 'done'], chosen: ['Chosen', 'done'], open: ['To pick', 'todo'] };

// What the traveller is typing, per form, kept between renders: { open, ref, price, currency, date, time, name, place },
// and what stood in it when it opened (was).
// Each trip has its own, so a form left open on one never shows on another
const formsOf = new Map();
let forms = {};
// usual: the currency the trip is counted in, which an amount without one is taken for
let usual = 'EUR';
export const formsFor = (tripId, currency) => { if (!formsOf.has(tripId)) formsOf.set(tripId, {}); forms = formsOf.get(tripId); usual = currency || 'EUR'; };
export const openForm = (key, init = {}) => { forms[key] = { ...init, was: init, open: true }; };
const closeForm = (key) => { delete forms[key]; };
const formOpen = (key) => !!forms[key]?.open;
const idOf = (key, name) => `f-${key.replace(/[^a-z0-9]+/gi, '-')}-${name}`;
// Typing in a field that could not be read takes its message away
const field = (key, name) => (e) => {
  const f = forms[key], el = e.currentTarget;
  f[name] = el.type === 'checkbox' ? el.checked : el.value;
  if (f.err?.name === name) { f.err = null; el.removeAttribute('aria-invalid'); document.getElementById(`${el.id}-err`)?.remove(); }
};
const input = (key, name, label, attrs = {}) => {
  const id = idOf(key, name), err = forms[key].err?.name === name ? forms[key].err.text : null;
  const el = h('label', { class: 'field' }, h('span', { text: label }),
    h('input', { type: 'text', id, value: forms[key][name] ?? '', oninput: field(key, name), 'aria-invalid': err ? 'true' : null, 'aria-describedby': err ? `${id}-err` : null, ...attrs }));
  return err ? h('div', { class: 'field' }, el, h('p', { class: 'field-err', id: `${id}-err`, role: 'alert', text: err })) : el;
};
// What was typed can't be read: that is said under its field, with the cursor in it, and nothing is saved (false)
function unread(key, name, text) {
  forms[key].err = { name, text };
  render();
  document.getElementById(idOf(key, name))?.focus();
  return false;
}
const MOST = 1e9;                              // the highest amount the server takes: a stay in Bali costs millions of rupiah
// The price typed in a form, as { price, currency }: the currency typed with it, else the form's. Empty is no price
// (null); one that can't be read, or is more than can be saved, says so under the field, and nothing is saved (false).
function priceOf(key, currency, { code = 'Put its code in Currency, such as USD.' } = {}) {
  const f = forms[key], typed = String(f.price ?? '').trim();
  if (!typed) return { price: null, currency };
  const a = readAmount(typed, currency), vague = a?.sign && !signFits(a.sign, currency), over = a && a.value > MOST;
  if (a && !vague && !over) return { price: a.value, currency: a.currency || currency };
  return unread(key, 'price', vague ? `Which currency is "${a.sign}"? ${code}` : over ? `Amounts up to ${MOST.toLocaleString('en-GB')} can be saved. Type this one in another currency, such as USD or EUR.` : 'This amount can\'t be read. Type it like 1240.50.');
}
// The time typed in a form, as "09:30". Empty is no time (null); one that can't be read says so, and nothing is saved (false)
function timeOf(key) {
  const typed = String(forms[key].time ?? '').trim();
  return !typed ? null : typedTime(typed) || unread(key, 'time', 'This time can\'t be read. Type it like 14:30 or 2:30 PM.');
}
const cur = (v) => (/^[A-Za-z]{3}$/.test(String(v || '').trim()) ? String(v).trim().toUpperCase() : null);

// "€2,340"; prices in several currencies are one approximate sum, "About A$12,400", with any that has no rate beside it,
// "About A$9,100 + CUP 2,950". each: the same for one person
function totalText(b, each = false) {
  const s = b.sum;
  if (!s) return b.totals.map((t) => money(each ? t.perPerson : t.total, t.currency)).join(' + ');
  return [`${s.approx && !each ? 'About ' : ''}${money(each ? s.perPerson : s.total, s.currency)}`, ...(s.uncounted || []).map((u) => money(each ? u.total / b.adults : u.total, u.currency))].join(' + ');
}
// A price found for another number of travellers is no share of what each one pays
const shared = (b) => b.adults > 1 && !b.lines?.some((x) => x.heads);
const eachText = (b) => (shared(b) ? ` · ${totalText(b, true)} each` : '');
// For the card's status line: "€2,340 so far · €1,170 each"
export function costLine(V) {
  const b = V.budget;
  return b?.totals?.length ? `${totalText(b)} so far${eachText(b)}` : '';
}

// A place to stay the traveller already has (friends, their own flat, a hotel booked elsewhere): its name is all it needs
export function ownPlace(stayKey, onSave) {
  const key = `own|${stayKey}`, f = forms[key];
  if (!f?.open) return null;
  const done = async () => { const name = String(f.name || '').trim(); if (name && await onSave(name)) { closeForm(key); render(); } };
  return h('div', { class: 'bform', role: 'group', 'aria-label': 'Your own place to stay' },
    h('div', { class: 'bform-row' }, input(key, 'name', 'Where are you staying?', { maxlength: '120', placeholder: 'Friends, own flat, a hotel you booked', autocomplete: 'off', onkeydown: (e) => { if (isEnter(e)) done(); } })),
    h('div', { class: 'acts' },
      h('button', { class: 'primary', disabled: ui.busy, onclick: done }, icon(Check), 'Save'),
      h('button', { class: 'ghost', onclick: () => { closeForm(key); render(); } }, 'Cancel')));
}
// Opened to type a place, or to change the one there
ownPlace.open = (stayKey, name = '') => { openForm(`own|${stayKey}`, { name }); render(); const el = document.getElementById(idOf(`own|${stayKey}`, 'name')); el?.focus(); if (name) el?.select(); };
ownPlace.isOpen = (stayKey) => formOpen(`own|${stayKey}`);

// The row above the route that opens the budget
export function budgetRow(V, on, onOpen) {
  const b = V.budget;
  const sub = b?.totals?.length ? `${totalText(b)}${eachText(b)}` : 'Nothing priced yet';
  return h('button', { class: `build-entry budget-entry${on ? ' sel' : ''}`, id: 'budget-open', 'aria-current': on ? 'true' : null, onclick: onOpen },
    icon(Wallet), h('span', { class: 'main' }, h('b', { text: 'Budget & bookings' }), h('span', { class: 'small', text: sub })), icon(ChevronRight));
}

// A booked leg, hotel or activity: its confirmation and price paid, or the form to add them.
// item: { ref, price, currency } as saved; onSave({ ref, paid, date, time }) saves what was changed in the form: ref is left
// out when it wasn't and '' when it was cleared, paid is {}, { price: null } for a price cleared, or { price, currency }.
// until: for a hotel, the last day it can be cancelled for nothing ('' while none is saved), no later than lastDay.
// own: a place of their own, which needs neither, so nothing is called missing. when: { date, time, min, max } for a tour,
// whose day and time can be changed too, also before it is booked (planned: only those)
export function bookingInfo(key, item, onSave, own = false, when = null, planned = false) {
  const f = forms[key];
  const open = () => { openForm(key, { ref: item.ref || '', price: typedAmount(item.price, item.currency), currency: item.currency || usual, ...(item.until != null && { until: item.until }), ...(when && { date: when.date || '', time: when.time || '' }) }); render(); };
  if (f?.open) {
    if (item.until != null && f.until === undefined) f.until = f.was.until = item.until;      // opened by "Mark booked"
    if (when && f.date === undefined) Object.assign(f, { date: when.date || '', time: when.time || '' });      // opened by "Mark booked"
    return h('div', { class: 'bform', role: 'group', 'aria-label': planned ? 'Day and time' : 'Booking details' },
      planned ? null : h('p', { class: 'small', text: `Keep the confirmation number and what you paid. ${item.until == null ? 'Both are' : 'All of it is'} optional; the price counts in the trip\'s budget.` }),
      when ? h('div', { class: 'bform-row' },
        input(key, 'date', 'Day', { type: 'date', min: when.min, max: when.max }),
        input(key, 'time', 'Time', { placeholder: '09:00', maxlength: '12' })) : null,
      planned ? null : h('div', { class: 'bform-row' },
        input(key, 'ref', 'Confirmation number', { maxlength: '60', autocomplete: 'off' }),
        input(key, 'price', 'Price paid', { inputmode: 'decimal' }),
        input(key, 'currency', 'Currency', { maxlength: '3', class: 'cur' }),
        item.until == null ? null : input(key, 'until', 'Free cancellation until', { type: 'date', max: item.lastDay })),
      h('div', { class: 'acts' },
        h('button', { class: 'primary', disabled: ui.busy, onclick: async () => {
          const ref = String(f.ref || '').trim(), paid = planned ? { price: null } : priceOf(key, cur(f.currency) || item.currency || usual);
          if (!paid) return;
          const time = when ? timeOf(key) : null;
          if (time === false) return;
          // A saved day or time can be changed, not taken out: emptied, nothing would change without a word
          if (when?.time && !time) return unread(key, 'time', 'The time can be changed, not taken out. Type the new one.');
          if (when?.date && !f.date) return unread(key, 'date', 'The day can be changed, not taken out. Pick the new one.');
          if (f.until && item.lastDay && f.until > item.lastDay) return unread(key, 'until', `This is after your check-in on ${day(item.lastDay)}. Check the day.`);
          const { price, currency } = paid, typed = (x, name) => String(x?.[name] ?? '').trim(), changed = (name) => typed(f, name) !== typed(f.was, name);
          // Saved with nothing changed, the price goes as it stands: it holds for everyone who travels now (headsFor)
          const sum = !planned && (changed('price') || (price != null && (changed('currency') || (!changed('ref') && !changed('until') && !(when && ((f.date && f.date !== when.date) || (time && time !== typedTime(when.time))))))));
          const r = await onSave({ ...(!planned && changed('ref') && { ref }), ...(!planned && item.until != null && changed('until') && { until: f.until || '' }), paid: !sum ? {} : price == null ? { price } : { price, currency },
            ...(when && { ...(f.date && f.date !== when.date && { date: f.date }), ...(time && time !== typedTime(when.time) && { time }) }) });
          if (r) { closeForm(key); render(); }
        } }, icon(Check), planned ? 'Save' : 'Save details'),
        h('button', { class: 'ghost', onclick: () => { closeForm(key); render(); } }, 'Not now')));
  }
  const bits = [item.ref ? `Confirmation ${item.ref}` : null, item.price != null ? `paid ${paidMoney(item.price, item.currency)}` : null].filter(Boolean);
  const edit = (text) => h('button', { class: 'link', onclick: open }, text);
  if (planned) return h('p', { class: 'small booking-info' }, edit(when.date ? 'Change day or time' : 'Set a day'));
  if (own) return h('p', { class: 'small booking-info' }, edit('Add a price or confirmation number'));
  return h('p', { class: 'small booking-info' }, icon(Receipt), h('span', { text: bits.length ? bits.join(' · ') : 'No confirmation number saved.' }), edit(bits.length ? 'Edit' : 'Add it'));
}
// A trip priced in more than one currency: one headline for all of it, and under it what each currency pays for
const PART = { flights: 'flights', transfers: 'getting around', hotels: 'hotels', activities: 'activities' };
function mixedTotals(b) {
  return h('div', { class: 'btotals mixed' },
    h('b', { class: 'bmix', text: totalText(b) }),
    shared(b) ? h('span', { class: 'meta', text: `${totalText(b, true)} per person` }) : null,
    b.totals.map((t) => h('span', { class: 'small', text: [`${money(t.total, t.currency)} for ${Object.keys(PART).filter((k) => t[k]).map((k) => PART[k]).join(', ') || 'the trip'}`,
      t.booked ? `${money(t.booked, t.currency)} booked` : null].filter(Boolean).join(' · ') })));
}

// ---------------------------------------------------------------- the budget screen
// ctx: { save(name, args, told), pick(sel), open(url), confirm({ title, text, action, run }), todo, due: the keys of the
// legs and hotels on it (null while the trip has no dates), legIcon(key): a ferry, train, bus or car }
export function budgetDetail(V, ctx) {
  const b = V.budget || { totals: [], lines: [], open: {}, adults: V.trip.adults };
  const goal = b.target;
  const spent = goal ? goal.amount - goal.left : 0;   // other currencies counted at approximate rates (goal.approx)
  const about = goal?.approx ? 'About ' : '', noRate = (b.sum?.uncounted || goal?.uncounted || []).map((c) => money(c.total, c.currency)).join(' and ');
  const share = goal ? Math.min(1, spent / Math.max(1, goal.amount)) : 0;
  const paidFor = b.lines.filter((x) => x.state === 'booked' && !x.own);
  // What is over needs no pick any more, so only what the trip's list still has counts; without dates nothing is over
  const missing = ['flight', 'transfer', 'hotel'].map((kind) => [b.lines.filter((x) => x.kind === kind && x.state === 'open' && (!ctx.due || ctx.due.has(x.key))).length, kind]).filter(([n]) => n).map(([n, kind]) => plural(n, kind));
  const head = h('div', { class: 'dhead budget-head' },
    h('span', { class: 'eyebrow', text: 'Budget & bookings' }),
    b.totals.length > 1 ? mixedTotals(b) : b.totals.length
      ? h('div', { class: 'btotals' }, b.totals.map((t) => h('div', { class: 'btotal' },
        h('b', { text: money(t.total, t.currency) }),
        h('span', { class: 'small', text: [shared(b) ? `${money(t.perPerson, t.currency)} per person` : null, t.booked ? `${money(t.booked, t.currency)} booked` : (paidFor.length ? `${plural(paidFor.length, 'pick')} booked, no price` : 'nothing booked yet'), t.toPay > 0 && t.booked ? `${money(t.toPay, t.currency)} still to book` : null].filter(Boolean).join(' · ') }))))
      : h('p', { class: 'meta', text: 'Nothing is priced yet. Prices come in as you choose flights, ferries, hotels and activities.' }),
    b.totals.length > 1 || goal?.approx || goal?.uncounted ? h('p', { class: 'small', text: `Prices stay in the currency they were found in.${b.sum?.approx || goal?.approx ? ` For the ${b.sum ? 'sum' : 'budget'}, other currencies count at fixed approximate rates.` : ''}${noRate ? ` ${noRate} can't be converted here.` : ''}` }) : null,
    otherParty(b),
    missing.length || b.unpriced ? h('p', { class: 'small', text: [missing.length ? `Not in the total yet: ${missing.join(', ')} to pick.` : null,
      b.unpriced ? `${b.unpriced} pick${b.unpriced === 1 ? ' has' : 's have'} no price.` : null].filter(Boolean).join(' ') }) : null,
    goal ? h('div', { class: `bbar${goal.over ? ' over' : ''}`, role: 'img', 'aria-label': `${Math.round(share * 100)}% of the budget` }, h('i', { style: `width:${Math.round(share * 100)}%` })) : null,
    goal ? h('p', { class: `small${goal.over ? ' over-text' : ''}`, text: leftText(goal, about, noRate) }) : null,
    targetForm(V, ctx));
  // What is still to book comes first, the most urgent on top; under it, by kind, what is picked and what it costs
  const sections = Object.entries(KIND).map(([kind, [label, ic]]) => {
    const list = b.lines.filter((x) => x.kind === kind && x.state !== 'open');
    if (kind === 'activity') return activitiesBlock(V, ctx, list);
    if (!list.length) return null;
    const sum = b.totals.map((t) => t[{ flight: 'flights', transfer: 'transfers', hotel: 'hotels' }[kind]] ? money(t[{ flight: 'flights', transfer: 'transfers', hotel: 'hotels' }[kind]], t.currency) : null).filter(Boolean).join(' + ');
    return h('section', { class: 'block' },
      h('div', { class: 'block-head' }, h('h3', { text: label }), sum ? h('span', { class: 'small', text: sum }) : null),
      h('ul', { class: 'blines' }, list.map((x) => lineRow(x, ic || ctx.legIcon(x.key), () => ctx.pick(kind === 'hotel' ? { kind: 'stop', index: x.stop } : { kind: 'leg', key: x.key })))));
  });
  return [head, todoBlock(V, ctx.todo), ...sections].filter(Boolean);
}

// What is left of the budget. While a cost has no rate, that isn't known: only what is spent at least
function leftText(goal, about, noRate) {
  const of = `your ${money(goal.amount, goal.currency)} budget`;
  if (goal.over) return `${about}${money(-goal.left, goal.currency)} over ${of}${noRate ? `, and ${noRate} on top` : ''}`;
  return noRate ? `At least ${money(goal.amount - goal.left, goal.currency)} of ${of} is spent, and ${noRate} on top` : `${about}${money(goal.left, goal.currency)} left of ${of}`;
}

// Prices found, and bookings made, before someone joined or dropped out
function otherParty(b) {
  const say = (list, what, then) => {
    const n = list.length, who = list.every((x) => x.heads === list[0].heads) ? plural(list[0]?.heads, 'traveller') : 'another number of travellers';
    return n ? h('p', { class: 'note warn party', text: `${plural(n, what)} ${n === 1 ? 'is' : 'are'} for ${who}; the trip has ${b.adults}. ${then(n === 1 ? 'it' : 'they', n === 1 ? 'it' : 'them')}` }) : null;
  };
  const other = b.lines.filter((x) => x.heads), booked = (x) => x.state === 'booked';
  return [say(other.filter((x) => !booked(x)), 'price', (_, them) => `Check ${them} before you book.`),
    say(other.filter(booked), 'booking', (they) => `Check whether ${they} ${they === 'it' ? 'has' : 'have'} to change.`)];
}

// todo: [{ icon, what, when, go, out, toBook }], the most urgent first (ui/todo.js; out: a tap opens a web page): what is still to settle, and under it what
// is picked and only to book, each with its number, the ones the header gives
function todoBlock(V, todo) {
  if (!todo?.length) return null;
  const rows = (list) => h('ol', { class: 'blines' }, list.map((w) => h('li', {}, h('button', { class: 'bline todo', onclick: w.go },
    h('span', { class: 'leg-ic' }, icon(w.icon)),
    h('span', { class: 'main' }, h('span', { class: 'bline-t', text: w.what }), h('span', { class: 'small state todo', text: w.when })),
    icon(w.out ? ExternalLink : ChevronRight)))));
  const part = (title, list) => (list.length ? [h('div', { class: 'block-head' }, h('h3', { text: title }), h('span', { class: 'small', text: list.length > 1 ? `${list.length}, most urgent first` : '1' })), rows(list)] : []);
  return h('section', { class: 'block', id: 'todo' }, part('Still to settle', todo.filter((w) => !w.toBook)), part('Still to book', todo.filter((w) => w.toBook)));
}

function lineRow(x, ic, onclick) {
  const [base, tone] = STATE[x.state], word = x.moved ? `${base === 'Booked' ? 'Booked' : 'Picked'}, date moved` : base;
  return h('li', {}, h('button', { class: `bline ${tone}`, onclick },
    h('span', { class: 'leg-ic' }, icon(ic)),
    h('span', { class: 'main' }, h('span', { class: 'bline-t', text: x.label }),
      h('span', { class: `small state ${tone}` }, x.state === 'open' ? null : icon(Check), [x.date ? day(x.date) : null, x.own ? 'Settled' : word, x.heads ? `price for ${x.heads}` : null].filter(Boolean).join(' · '))),
    h('span', { class: 'bprice', text: x.inFare ? 'in the return fare' : x.byCar ? 'by car' : x.price != null ? money(x.price, x.currency) : x.state === 'open' || x.own ? '' : 'no price' })));
}

// The trip's budget, in the currency of the trip: set, changed or cleared
function targetForm(V, ctx) {
  const key = 'budget-target';
  const cur = V.budget?.currency || usual;
  const f = forms[key];
  if (!f?.open) return h('div', { class: 'acts' }, h('button', { class: 'link', id: 'budget-set', onclick: () => { openForm(key, { price: typedAmount(V.trip.budget, cur) }); render(); } }, V.trip.budget ? 'Change budget' : 'Set a budget for the trip'));
  return h('div', { class: 'bform-row target' },
    input(key, 'price', `Trip budget in ${cur}, everyone together`, { inputmode: 'decimal' }),
    h('div', { class: 'acts' },
      h('button', { class: 'primary', disabled: ui.busy, onclick: async () => {
        const goal = priceOf(key, cur, { code: 'Type its code, such as USD 3000.' });
        if (!goal) return;
        const n = goal.price ?? 0;
        const r = await ctx.save('update_trip', { trip_id: V.trip.id, budget: n, budget_currency: goal.currency }, n ? `the traveller set the budget for "${V.trip.name}" to ${money(n, goal.currency)}.` : `the traveller cleared the budget for "${V.trip.name}".`);
        if (r) { closeForm(key); render(); }
      } }, 'Save'),
      h('button', { class: 'ghost', onclick: () => { closeForm(key); render(); } }, 'Cancel')));
}

// Tickets and tours kept at a stop that are not on the trip's list yet, each once, with the day the stop's plan has it on.
// One skipped in the day plan is not kept; a day of another trip to the same place is no day here.
function keptTickets(V) {
  const stays = V.stops.filter((x) => x.nights > 0), plans = new Map();
  const on = (x, p) => (V.trip.undated ? null : p.date && x.arrive <= p.date && p.date <= x.depart ? p.date : plannedDay(V, x, p.name, plans));
  return [...new Set(stays.map((x) => x.place))].flatMap((place) => {
    const picks = V.picks[place] || [], have = ticketsOf(picks, (V.outings || []).filter((a) => a.place === place));
    return picks.filter((p) => p.book_url && p.status === 'keep' && !have.has(p.name)).map((p) => ({ place, p }));
  }).map(({ place, p }) => {
    const visits = stays.filter((x) => x.place === place), x = visits.find((v) => on(v, p)) || visits[0];
    return { x, p, date: on(x, p) };
  });
}
// The form for one of them, filled with what is known: its day in the plan, its price for everyone and when it starts (its
// time can be "09:00–12:30")
const startsAt = (time) => typedTime(/^(\d{1,2}[:.]\d{2})\s*[–—-]\s*\d{1,2}[:.]\d{2}$/.exec(String(time || '').trim())?.[1] || time) || '';
const fillKept = (V, { x, p, date }, more = {}) => openForm('act-new', { place: x.place, name: p.name, link: p.book_url, price: p.price_from != null ? Math.round(p.price_from * (V.trip.adults + (V.trip.children?.length || 0))) : '', currency: p.currency || usual, date: date || '', time: startsAt(p.time), booked: false, ...more });
// The same from "Still to book", whose tap opens the ticket's page: the form waits here for the way back
export function openKept(V, a) {
  const k = keptTickets(V).find(({ x, p }) => x.place === a.place && p.name === a.name);
  if (k) fillKept(V, k, { back: true });
  return !!k;
}
openKept.field = () => idOf('act-new', 'name');

// ---- activities: the ones saved on the trip, tours kept at a stop to add, and one booked elsewhere
function activitiesBlock(V, ctx, lines) {
  const acts = V.outings || [];
  const stays = V.stops.filter((x) => x.nights > 0);
  const kept = keptTickets(V);
  const sum = V.budget?.totals.map((t) => (t.activities ? money(t.activities, t.currency) : null)).filter(Boolean).join(' + ');
  return h('section', { class: 'block acts-block' },
    h('div', { class: 'block-head' }, h('h3', { text: 'Activities' }), sum ? h('span', { class: 'small', text: sum }) : null),
    acts.length ? h('ul', { class: 'picks' }, acts.map((a) => activityCard(V, ctx, a))) : h('p', { class: 'meta', text: 'No activities on this trip yet. Add a tour you kept at a stop, or one you booked yourself.' }),
    kept.length ? h('div', { class: 'kept-tours' }, h('p', { class: 'small', text: 'Tickets and tours you kept at your stops' }),
      h('ul', { class: 'blines' }, kept.map((k) => h('li', { 'data-act': `${k.x.place}|${k.p.name}` }, h('div', { class: 'bline' },
        h('span', { class: 'leg-ic' }, icon(Ticket)),
        h('span', { class: 'main' }, h('span', { text: k.p.name }), h('span', { class: 'small', text: [k.x.place, k.date ? day(k.date) : null, fromPrice(k.p.price_from, k.p.currency)].filter(Boolean).join(' · ') })),
        h('button', { class: 'ghost', onclick: () => { fillKept(V, k); render(); document.getElementById(idOf('act-new', 'name'))?.scrollIntoView?.({ block: 'center' }); } }, icon(Plus), 'Add'))))))
      : null,
    forms['act-new']?.open ? newActivityForm(V, ctx) : h('div', { class: 'acts' }, h('button', { id: 'act-add', onclick: () => { openForm('act-new', { place: stays[0]?.place || '', currency: usual, booked: true }); render(); } }, icon(Plus), 'Add an activity')));
}

function activityCard(V, ctx, a) {
  const key = `act|${a.key}`, party = headsNote(a, V.budget.adults, { booked: a.booked, who: 'provider' });
  const stop = V.stops.find((x) => x.place === a.place);
  const at = V.stops.filter((x) => x.place === a.place && x.nights > 0);
  const when = a.moved || !at.length || V.trip.undated ? null : { date: a.date, time: a.time, min: at[0].arrive, max: at.at(-1).depart };
  const drop = () => ctx.save('clear_activity', { trip_id: V.trip.id, place: a.place, name: a.name }, `the traveller removed ${a.name} from ${a.place}.`);
  return h('li', { class: 'pick k-activity', 'data-act': `${a.place}|${a.name}` },
    h('div', { class: 'pick-head' }, h('span', { class: 'kind-ic' }, icon(Ticket)),
      h('span', { class: 'pick-t' }, h('span', { class: 'pname', text: a.name }),
        h('span', { class: 'kind', text: [a.place, a.date ? `${day(a.date)}${a.time ? ` ${a.time}` : ''}` : 'no day yet', a.price === 0 ? 'Included' : a.price != null ? money(a.price, a.currency) : null].filter(Boolean).join(' · ') })),
      a.moved ? h('span', { class: 'pill warn' }, 'Day moved')
        : h('span', { class: `pill ${a.booked ? 'done' : 'todo'}` }, a.booked ? icon(Check) : null, a.booked ? 'Booked' : 'Planned')),
    a.moved ? movedDay(V, ctx, a) : a.shifted ? shiftedDay(V, ctx, a) : null,
    party ? h('p', { class: 'note warn', text: party }) : null,
    a.booked || when ? bookingInfo(key, { ref: a.confirmation, price: a.price, currency: a.currency }, ({ ref, paid, date, time }) =>
      ctx.save('save_activity', { trip_id: V.trip.id, place: a.place, name: a.name, ...(ref != null && { confirmation: ref }), ...paid, ...(date && { date }), ...(time && { time }) },
        date || time ? `the traveller moved ${a.name} in ${a.place} to ${date || a.date || 'its day'}${time || a.time ? ` at ${time || a.time}` : ''}.` : `the traveller saved the booking details of ${a.name} in ${a.place}.`), false, when, !a.booked) : null,
    h('div', { class: 'acts tour-acts' },
      h('button', { 'aria-pressed': String(!!a.booked), disabled: ui.busy, onclick: async () => {
        const r = await ctx.save('save_activity', { trip_id: V.trip.id, place: a.place, name: a.name, booked: !a.booked }, `the traveller marked ${a.name} in ${a.place} as ${a.booked ? 'not booked yet' : 'booked'}.`);
        if (r && !a.booked && !a.confirmation) { openForm(key, { price: typedAmount(a.price, a.currency), currency: a.currency || usual }); render(); }
      } }, icon(Check), a.booked ? 'Booked' : 'Mark booked'),
      a.link ? h('button', { class: 'ghost', onclick: () => ctx.open(a.link) }, icon(ExternalLink), 'Booking page') : null,
      stop ? h('button', { class: 'ghost', onclick: () => ctx.pick({ kind: 'stop', index: stop.index }) }, a.place) : null,
      h('button', { class: 'ghost', disabled: ui.busy, onclick: () => (a.booked ? ctx.confirm({ title: `Remove ${a.name}?`, text: 'It is marked booked. Its confirmation number, its day and the price you paid go too. This does not cancel the booking itself.', action: 'Remove', run: drop }) : drop()) }, 'Remove')));
}

// An activity whose day is no longer during its stay, because the trip's dates or nights moved: pick a day in the new stay
function movedDay(V, ctx, a) {
  const key = `act-day|${a.key}|${a.moved.arrive}`;          // the dates moved once more: the day offered is the new stay's
  if (!forms[key]) forms[key] = { date: a.moved.to || a.moved.arrive };
  const f = forms[key];
  return h('div', { class: 'note warn moved-day' },
    h('span', { text: `Planned for ${day(a.date)}, but you're now in ${a.place} ${day(a.moved.arrive)} to ${day(a.moved.depart)}. ${a.booked ? 'It was marked booked, so change the day with the activity provider too. ' : ''}Pick a new day:` }),
    h('div', { class: 'acts' },
      h('input', { type: 'date', id: idOf(key, 'date'), 'aria-label': `New day for ${a.name}`, value: f.date || '', min: a.moved.arrive, max: a.moved.depart, oninput: field(key, 'date') }),
      h('button', { class: 'primary', disabled: ui.busy, onclick: async () => {
        if (!f.date) return;
        const r = await ctx.save('save_activity', { trip_id: V.trip.id, place: a.place, name: a.name, date: f.date }, `the traveller moved ${a.name} in ${a.place} to ${f.date}, after the trip's dates changed.`);
        if (r) { closeForm(key); render(); }
      } }, icon(Check), 'Move it')));
}

// An activity still during its stay, but on another day of it since the stay starts on another day: move it with the
// stay, or keep the day (saving it again on its day settles it)
function shiftedDay(V, ctx, a) {
  const x = a.shifted, to = (d, why) => ctx.save('save_activity', { trip_id: V.trip.id, place: a.place, name: a.name, date: d }, why);
  return h('div', { class: 'note warn moved-day' },
    h('span', { text: `Planned for day ${x.was} of your stay in ${a.place}. The stay now starts ${day(x.arrive)}, so ${day(a.date)} is day ${x.now}.` }),
    h('div', { class: 'acts' },
      h('button', { class: 'primary', disabled: ui.busy, onclick: () => to(x.to, `the traveller moved ${a.name} in ${a.place} to ${x.to}, so it is on day ${x.was} of the stay again after the dates changed.`) }, icon(Check), `Move to ${day(x.to)}`),
      h('button', { class: 'ghost', disabled: ui.busy, onclick: () => to(a.date, `the traveller keeps ${a.name} in ${a.place} on ${a.date}, now day ${x.now} of the stay.`) }, `Keep ${day(a.date)}`)));
}

function newActivityForm(V, ctx) {
  const key = 'act-new', f = forms[key];
  const stays = V.stops.filter((x) => x.nights > 0);
  const stop = stays.find((x) => x.place === f.place) || stays[0];
  return h('div', { class: 'bform', role: 'group', 'aria-label': 'Add an activity' },
    f.back ? h('p', { class: 'small', text: 'Booked it? Tick "Booked already", add the confirmation number if you like, and save.' }) : null,
    h('div', { class: 'bform-row' },
      input(key, 'name', 'What', { maxlength: '120' }),
      h('label', { class: 'field' }, h('span', { text: 'Where' }),
        h('select', { id: idOf(key, 'place'), onchange: (e) => { f.place = e.currentTarget.value; f.date = ''; render(); } },
          [...new Set(stays.map((x) => x.place))].map((p) => h('option', { value: p, selected: p === stop?.place ? 'selected' : null, text: p }))))),
    h('div', { class: 'bform-row' },
      h('label', { class: 'field' }, h('span', { text: 'Day' }), h('input', { type: 'date', id: idOf(key, 'date'), value: f.date || '', min: stop?.arrive, max: stop?.depart, oninput: field(key, 'date') })),
      input(key, 'time', 'Time', { placeholder: '09:00', maxlength: '12' }),
      input(key, 'price', 'Price, everyone', { inputmode: 'decimal' }),
      input(key, 'currency', 'Currency', { maxlength: '3', class: 'cur' })),
    h('div', { class: 'bform-row' },
      input(key, 'ref', 'Confirmation number', { maxlength: '60', autocomplete: 'off' }),
      h('label', { class: 'check' }, h('input', { type: 'checkbox', id: idOf(key, 'booked'), checked: f.booked ? 'checked' : null, onchange: field(key, 'booked') }), ' Booked already')),
    h('div', { class: 'acts' },
      h('button', { class: 'primary', disabled: ui.busy, onclick: async () => {
        const name = String(f.name || '').trim();
        if (!name) { document.getElementById(idOf(key, 'name'))?.focus(); return; }
        const time = timeOf(key);
        if (time === false) return;
        const cost = priceOf(key, cur(f.currency) || usual);
        if (!cost) return;
        const price = cost.price;
        const r = await ctx.save('save_activity', { trip_id: V.trip.id, place: stop.place, name, ...(f.date ? { date: f.date } : {}), ...(time ? { time } : {}),
          ...(price != null ? { price, currency: cost.currency } : {}), ...(f.link ? { link: f.link } : {}), booked: !!f.booked || !!String(f.ref || '').trim(),
          ...(String(f.ref || '').trim() ? { confirmation: String(f.ref).trim() } : {}) }, `the traveller added ${name} in ${stop.place} to the trip.`);
        if (r) { closeForm(key); render(); }
      } }, icon(Check), 'Save activity'),
      h('button', { class: 'ghost', onclick: () => { closeForm(key); render(); } }, 'Cancel')));
}
