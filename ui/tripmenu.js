// Looking after a trip: rename it and change its details, move it to other flights, or delete it; and a question
// before anything that can't be undone. Each opens as a dialog over the planner. The trip menu sits in the trip's
// header full screen; the start screen's trip rows have Rename and Delete.
import { MoreHorizontal, Pencil, Trash2, Plane, X, MessageSquare, ArrowRight, CalendarPlus, Copy, Download, Smartphone, Share2, ExternalLink, TrainFront } from 'lucide';
import { app, inClaude, call, render, show, tell, ask, waiting, nav, CHAT_NOTE } from './core.js';
import { menuKeys } from './keyboard.js';
import { searchWith } from './sources.js';
import { h, icon, day, dmy, money, nightsTxt, days, plural, whoGoes, today, isEnter } from './dom.js';
import { offList, offLine } from './note.js';
import { dealPP, dealPPeur, withBag } from '../src/discover.mjs';

const D = { kind: null };                       // the open dialog: 'edit', 'home', 'confirm', 'fares', 'calendar' or 'share'
const M = { open: false, lift: 0 };             // the trip menu, and how far it is moved up to show whole
const close = () => { D.kind = null; render(); };
// Opens a page in the browser; a host that refuses says so in its own words, which are not for the traveller
const openPage = (url) => app.openLink({ url, own: true }).catch(() => ({ isError: true })).then((r) => { if (r?.isError) throw new Error('The page did not open. Try again.'); });
const busy = (on) => { D.busy = on; render(); };
// Where the browser or the host allows no copying, the address is marked for the traveller's own copy. It gets the focus too,
// and nothing is drawn: a redraw keeps what is marked only in the box that has the focus
async function copyFrom(id, text) {
  try { await navigator.clipboard.writeText(text); D.copied = true; render(); }
  catch { const el = document.getElementById(id); el?.focus(); el?.select(); }
}

// ---------------------------------------------------------------- the trip menu, in the trip's header
// It works like the list of trips in the top row (nav.js): opening it goes to its first item, the arrows move through it,
// Escape and Tab close it, and the focus is back on its button, also when a dialog it opened is closed
const menuButton = () => document.getElementById('trip-menu');
const closeMenu = () => { M.open = false; render(); menuButton()?.focus(); };
function toggleMenu() {
  if (M.open) { closeMenu(); return; }
  M.open = M.fresh = true; M.lift = 0; render(); M.fresh = false;
  liftMenu();
  document.querySelector('.trip-menu [role="menuitem"]')?.focus({ preventScroll: true });
}
// The trip's header stands below the map on a phone, so its menu can run into the tabs at the bottom: it then opens over
// its button, only as far up as it must
function liftMenu() {
  const menu = document.querySelector('.trip-menu .menu'), page = menu?.closest('#screen, #panel');
  if (!page) return;
  const tabs = document.querySelector('.tabs'), top = menuButton().getBoundingClientRect().bottom + 4, view = page.getBoundingClientRect();
  const end = Math.min(view.bottom, innerHeight, tabs?.offsetHeight ? tabs.getBoundingClientRect().top : Infinity) - 8;
  M.lift = Math.round(Math.max(0, Math.min(top + menu.offsetHeight - end, top - view.top - 8)));
  menu.style.setProperty('--lift', `${M.lift}px`);
}
// more: extra items from the planner, [{ icon, label, run }], listed first; edited(result): once its details are saved
export function tripMenu(trip, more = [], edited) {
  const item = (ic, label, fn) => h('button', { role: 'menuitem', class: 'mi row-mi', onclick: () => { M.open = false; menuButton()?.focus(); fn(); } }, icon(ic), label);
  return h('div', { class: 'trips-wrap trip-menu' },
    trip.undated ? h('button', { class: 'ghost', id: 'trip-dates', title: 'Give the trip its dates: hotels and your calendar need them', onclick: () => openEdit(trip, edited) }, icon(CalendarPlus), 'Add dates')
      : h('button', { class: 'ghost', id: 'trip-cal', 'aria-label': 'Add to calendar', title: 'Add this trip to Apple, Google or another calendar app', onclick: () => openCalendar(trip) }, icon(CalendarPlus), 'Add to calendar'),
    h('button', { class: 'ghost', id: 'trip-menu', 'aria-haspopup': 'menu', 'aria-expanded': String(M.open), onclick: toggleMenu }, icon(MoreHorizontal), 'Trip'),
    M.open ? h('div', { class: `menu right${M.fresh ? ' opening' : ''}`, style: `--lift:${M.lift}px`, role: 'menu', 'aria-label': 'Trip', onkeydown: (e) => menuKeys(e, closeMenu) },
      ...more.map((x) => item(x.icon, x.label, x.run)),
      item(Pencil, 'Rename and details…', () => openEdit(trip, edited)),
      trip.undated ? item(CalendarPlus, 'Add dates…', () => openEdit(trip, edited)) : item(CalendarPlus, 'Add to calendar…', () => openCalendar(trip)),
      trip.undated ? null : item(Share2, 'Share or print…', () => openShare(trip)),
      trip.ticket && !trip.ticket.own && trip.countryId ? item(Plane, 'Change flights…', () => openFares(trip)) : null,
      item(Trash2, 'Delete trip…', () => openDelete(trip))) : null);
}
// A tap anywhere else closes the menu, on click so the button tapped still gets it (see nav.js)
document.addEventListener('click', (e) => { if (M.open && !e.target.closest('.trip-menu')) { M.open = false; render(); } });
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && M.open) { e.preventDefault(); closeMenu(); } });

// ---------------------------------------------------------------- rename and details
// trip: { id, name, start, adults, home, ticket? }; onDone(result) when saved
// fill: { start, note } opens it with another first night filled in (not saved until Save) and a line on what it does;
// then Save takes the focus, so a phone's keyboard doesn't rise and push the line out of sight
export function openEdit(trip, onDone, fill = {}) {
  Object.assign(D, { kind: 'edit', trip, onDone: onDone || show, busy: false, err: '', bad: null, past: null, note: fill.note || '', f: { name: trip.name, start: fill.start || (trip.undated ? '' : trip.start), adults: trip.adults, kids: (trip.children || []).join(', '), home: trip.home || '' }, list: null, listFor: '', picked: null });
  render();
}
// The home airport in the details: a town or a code, picked from the airports found for it, so nobody saves the first
// letters of a town that happen to be some airport's code. One exact match counts as picked; a code only when no busier
// city that starts so comes before it ("Mun" lists Munich ahead of MUN, Maturín).
const cityOf = (a) => String(a.city).replace(/\s*\(.*\)\s*$/, '');
async function editAirports(q) {
  const list = (await call('find_airports', { query: q, limit: 5 })).structuredContent?.airports || [];
  if (D.kind === 'edit' && D.f.home.trim() === q) { D.list = list; D.listFor = q; }
  return list;
}
const pickHome = (a) => { D.f.home = `${cityOf(a)} (${a.code})`; D.picked = a.code; D.list = null; D.err = ''; render(); };
async function homeCode() {
  if (D.picked) return D.picked;
  const q = D.f.home.trim(), hits = (q.length < 2 ? [] : D.listFor === q ? D.list || [] : await editAirports(q)).filter((a, i) => (a.code === q.toUpperCase() && !i) || cityOf(a).toLowerCase() === q.toLowerCase());
  return hits.length === 1 ? hits[0].code : null;
}
let editTimer = null;
function typeHome(e) {
  D.f.home = e.target.value; D.picked = null; D.err = '';
  clearTimeout(editTimer);
  const q = D.f.home.trim();
  if (q.length < 2 || q.toUpperCase() === D.trip.home) { D.list = null; render(); return; }
  editTimer = setTimeout(async () => {
    if (D.kind !== 'edit' || D.f.home.trim() !== q || D.picked) return;
    try { await editAirports(q); } catch { return; }              // Save asks again and says what is wrong
    render();
  }, 220);
}
function editDialog() {
  const t = D.trip, f = D.f, detail = t.start != null;
  const set = (k) => (e) => { f[k] = e.target.value; };
  // What has to change is said under its field, which gets the focus
  const wrong = (id, text) => { D.err = ''; D.bad = { id, text }; render(); document.getElementById(id)?.focus(); };
  const save = async () => {
    const args = { trip_id: t.id };
    if (f.name.trim() && f.name.trim() !== t.name) args.name = f.name.trim();
    if (detail && f.start && (t.undated || f.start !== t.start)) {
      if (t.undated && f.start < today()) { wrong('ed-start', 'The first day has to be today or later.'); return; }
      // Often a slip in the year: a day in the past is asked about once, and saved when Save is pressed again
      if (f.start < today() && D.past !== f.start) {
        D.past = f.start;
        const real = (d) => { const t = Date.parse(`${d}T00:00:00Z`); return Number.isFinite(t) && new Date(t).toISOString().slice(0, 10) === d; };   // 29 February is not in every year
        const next = [0, 1].map((n) => `${Number(today().slice(0, 4)) + n}${f.start.slice(4)}`).find((d) => d >= today() && real(d));
        wrong('ed-start', `${dmy(f.start)} is in the past.${next ? ` Did you mean ${next.slice(0, 4)}?` : ''} To keep ${f.start.slice(0, 4)}, press Save again.`);
        return;
      }
      args.start = f.start;
    }
    if (detail && !/^[1-9]$/.test(String(f.adults).trim())) { wrong('ed-adults', 'Adults is a number from 1 to 9.'); return; }
    if (detail && Number(f.adults) !== t.adults) args.adults = Number(f.adults);
    if (detail) {
      const typed = String(f.kids).split(/[,.\s]+/).filter(Boolean);
      if (!typed.every((a) => /^\d{1,2}$/.test(a) && Number(a) <= 17) || typed.length > 8) { wrong('ed-kids', 'Children\'s ages are numbers from 0 to 17, up to 8, like 6, 9.'); return; }
      if (typed.map(Number).join(',') !== (t.children || []).join(',')) args.children = typed.map(Number);
    }
    if (detail && f.home.trim().toUpperCase() !== (t.home || '')) {
      if (!f.home.trim()) { wrong('ed-home', 'The home airport can be changed here, not removed.'); return; }
      let code = null;
      busy(true);
      try { code = await homeCode(); } catch (e) { busy(false); wrong('ed-home', 'The airport could not be looked up. Try again in a moment.'); return; }
      busy(false);
      if (!code) { wrong('ed-home', D.list?.length ? 'Pick your home airport from the list.' : 'No airport found with that name. Try the nearest bigger town.'); return; }
      if (code !== t.home) args.home_airport = code;
    }
    if (Object.keys(args).length === 1) { close(); return; }
    D.err = ''; D.bad = null;
    busy(true);
    try {
      const r = await call('update_trip', args);
      // Someone joined or dropped out: the server's word on what was picked or booked before goes along to the
      // assistant (kept out of the trip view). Like every tell(), it is the planner's latest word only: a later change
      // in the planner before the traveller writes replaces it, an accepted limit of the host's model context.
      // New dates: a busy holiday the trip now runs into, or a season asked for that it misses (`season`), the same way
      const said = ['party', 'season'].map((k) => { const s = r?.structuredContent?.[k]; if (s) delete r.structuredContent[k]; return s; }).filter(Boolean);
      D.kind = null;
      await D.onDone(r);
      tell(`the traveller changed the trip "${t.name}" (${t.id}): ${Object.keys(args).filter((k) => k !== 'trip_id').map((k) => `${k} ${args[k]}`).join(', ')}.${said.map((s) => ` ${s}`).join('')}`);
    } catch (e) { D.err = e.message || String(e); }
    busy(false);
  };
  return box('Rename and details', [
    D.note ? h('p', { class: 'small', id: 'ed-note', text: D.note }) : null,
    field('Name', h('input', { id: 'ed-name', type: 'text', maxlength: 80, value: f.name, oninput: set('name') }), 'ed-name'),
    detail ? h('div', { class: 'grid2' },
      field(t.undated ? 'First day (no dates yet)' : 'First night', h('input', { id: 'ed-start', type: 'date', value: f.start, ...(t.undated && { min: today() }), oninput: set('start') }), 'ed-start'),
      field('Adults', h('input', { id: 'ed-adults', type: 'number', min: 1, max: 9, value: String(f.adults), oninput: set('adults') }), 'ed-adults')) : null,
    detail ? field('Children\'s ages (optional)', h('input', { id: 'ed-kids', type: 'text', inputmode: 'decimal', placeholder: 'e.g. 6, 9', value: f.kids, oninput: set('kids') }), 'ed-kids') : null,
    detail ? field('Home airport', h('input', { id: 'ed-home', type: 'text', maxlength: 60, value: f.home, placeholder: 'e.g. Munich or MUC', autocomplete: 'off', autocorrect: 'off', oninput: typeHome }), 'ed-home') : null,
    detail && D.list?.length ? h('ul', { class: 'bl-found home-found', 'aria-label': 'Airports' }, D.list.map((a) => h('li', {}, h('button', { class: 'row', id: `ed-home-${a.code}`, disabled: D.busy, onclick: () => pickHome(a) }, icon(Plane),
      h('span', { class: 'main' }, h('span', { class: 'place', text: `${cityOf(a)} (${a.code})` }), h('span', { class: 'sub', text: `${a.name}, ${a.country}` })))))) : null,
    t.undated ? h('p', { class: 'small', text: 'With a first day, Day 1 and the days after become real dates, and hotel searches and your calendar open up. Leave it empty to keep planning without dates.' }) : null,
    detail && t.ticket ? h('p', { class: 'small', text: `Your flights are for ${day(t.ticket.depart)} to ${day(t.ticket.return)}. Moving the first night moves the route but not the flights; to move to other flights, use Change flights.` }) : null,
  ], [h('button', { class: 'ghost', onclick: close }, 'Cancel'), h('button', { class: 'primary', disabled: D.busy, onclick: save, ...(D.note && { 'data-focus': '' }) }, D.busy ? 'Saving…' : 'Save')]);
}

// ---------------------------------------------------------------- where they start from: one field, the airport or the town
// Asked when the trip says how they get there but not from where. Typing a town lists its airports (by train, the towns);
// a tap puts the way there and back on the route. onAsk(town) hands a town the list doesn't have to the assistant.
let homeTimer = null;
export function openHome(trip, onAsk) {
  Object.assign(D, { kind: 'home', trip, onAsk, busy: false, err: '', q: '', list: null, listFor: '' });
  render();
}
function homeDialog() {
  const t = D.trip, train = t.there === 'train', city = (a) => String(a.city).replace(/\s*\(.*\)\s*$/, ''), town = D.q.trim();
  const find = (e) => {
    D.q = e.target.value; D.err = '';
    clearTimeout(homeTimer);
    const q = D.q.trim();
    if (q.length < 2) { D.list = null; render(); return; }
    const stale = () => D.kind !== 'home' || D.q.trim() !== q;
    homeTimer = setTimeout(async () => {
      try {
        const r = await call('find_airports', { query: q, limit: 8 });
        if (stale()) return;
        const all = r.structuredContent?.airports || [];
        // By train it is the town that counts: each once, and none found only by its airport's name ("Municipal" for "Muni")
        const by = (x) => x.toLowerCase().includes(q.toLowerCase());
        D.list = train ? all.filter((a, i) => (by(city(a)) || !by(a.name)) && all.findIndex((x) => city(x) === city(a) && x.country === a.country) === i) : all;
        D.listFor = q;
      } catch (x) { if (stale()) return; D.err = x.message || String(x); }
      render();
    }, 220);
  };
  const use = async (a) => {
    busy(true);
    try {
      const r = await call('update_trip', { trip_id: t.id, home_airport: a.code });
      D.kind = null;
      show(r);
      const first = r.structuredContent.legs.find((l) => l.kind === 'out' || l.after === -1);
      tell(`the traveller starts the trip "${t.name}" (${t.id}) from ${city(a)} (${a.code})${first ? `; the way there on its route is a ${first.mode === 'road' ? 'drive or bus' : first.mode}` : ''}.${train && first?.mode === 'flight' ? ' They wanted to go by train or bus, which is too far or across the sea from there: say so in one line.' : ''}`);
    } catch (e) { D.err = e.message || String(e); }
    busy(false);
  };
  const ask = () => { D.kind = null; D.onAsk(town); };
  const list = (D.list || []).slice(0, 5), exact = (q) => list.filter((a) => city(a).toLowerCase() === q.toLowerCase() || (!train && a.code === q.toUpperCase())), named = exact(town).length > 0;
  // Enter takes the one place that is exactly what is typed now: not a list from a shorter word, nor one of two namesakes
  const enter = (e) => {
    if (!isEnter(e)) return;
    e.preventDefault();
    const q = e.target.value.trim(), hits = D.listFor === q ? exact(q) : [];
    if (hits.length === 1 && !D.busy) use(hits[0]);
  };
  const row = (id, ic, title, sub, run) => h('li', {}, h('button', { class: 'row', id, disabled: D.busy, onclick: run }, icon(ic), h('span', { class: 'main' }, h('span', { class: 'place', text: title }), h('span', { class: 'sub', text: sub }))));
  return box(train ? 'Where do you start from?' : 'Where do you fly from?', [
    field(train ? 'Your town' : 'Town or airport', h('input', { id: 'home-q', type: 'search', maxlength: 60, value: D.q, placeholder: train ? 'e.g. Munich' : 'e.g. Munich or MUC', autocomplete: 'off', autocorrect: 'off', 'aria-describedby': 'home-note', oninput: find, onkeydown: enter }), 'home-q'),
    D.list ? h('ul', { class: 'bl-found home-found', 'aria-label': train ? 'Towns' : 'Airports' },
      list.map((a) => row(`home-${a.code}`, train ? TrainFront : Plane, train ? city(a) : `${city(a)} (${a.code})`, train ? a.country : `${a.name}, ${a.country}`, () => use(a))),
      named ? null : row('home-ask', MessageSquare, `Start from “${town}”`, train ? 'Your assistant finds it and adds it' : 'Your assistant finds the nearest airport', ask)) : null,
    h('p', { class: 'small', id: 'home-note', text: train ? 'The train or bus there and back then joins your list.' : 'The flights there and back then join your list.' }),
  ], [h('button', { class: 'ghost', onclick: close }, 'Cancel')]);
}

// ---------------------------------------------------------------- a question before something that can't be undone
// more: anything to show under the text
export function openConfirm({ title, text, action, run, more = null }) {
  Object.assign(D, { kind: 'confirm', title, text, more, action, run, busy: false, err: '' });
  render();
}
function confirmDialog() {
  const go = async () => {
    busy(true);
    try { await D.run(); D.kind = null; } catch (e) { D.err = e.message || String(e); }
    busy(false);
  };
  return box(D.title, [h('p', { class: 'meta', text: D.text }), D.more?.()],
    [h('button', { class: 'ghost', id: 'dlg-keep', onclick: close }, 'Keep'), h('button', { class: 'danger', disabled: D.busy, onclick: go }, D.busy ? 'Working…' : D.action)]);
}
// What is marked booked and still ahead, each with its day and number, under what this does to it
export const bookedRows = (booked, line) => h('section', { class: 'still-booked', 'aria-labelledby': 'still-booked' },
  h('h3', { id: 'still-booked', text: 'Still booked' }),
  h('p', { class: 'meta', text: line }),
  h('ul', {}, booked.map((b) => h('li', {}, h('b', { text: b.name }), h('span', { class: 'small', text: [b.date && `${day(b.date)}${b.until ? ` to ${day(b.until)}` : ''}`, b.note].filter(Boolean).join(' · ') })))));
// trip.bookings: what is marked booked on it and still ahead (src/stillbooked.mjs), named before the numbers are gone
export function openDelete(trip, after) {
  const booked = trip.bookings || [];
  openConfirm({
    title: `Delete "${trip.name}"?`,
    text: 'Its route, the flights chosen for it and the bookings marked go for good. Local picks for its places stay.',
    more: () => (booked.length ? bookedRows(booked, 'Deleting the trip cancels none of these. If you are not going, cancel them where you booked.') : null),
    action: 'Delete trip',
    run: async () => {
      const r = await call('delete_trip', { trip_id: trip.id }), note = r?.structuredContent?.note;
      nav.back = nav.back.filter((p) => p.args?.trip_id !== trip.id);      // Back never leads to a deleted trip
      tell(`the traveller deleted the trip "${trip.name}" (${trip.id}).${note ? ` ${note}` : ''}`);
      if (after) await after(); else show(await call('open_planner', {}));
    },
  });
}

// ---------------------------------------------------------------- change flights: another fare for the trip
export async function openFares(trip) {
  Object.assign(D, { kind: 'fares', trip, busy: false, err: '', fares: null, scanning: false, flights: {} });
  render();
  await loadFares();
}
async function loadFares(quiet) {
  try {
    const sc = (await call('plan_new_trip', {})).structuredContent;
    D.fares = (sc.deals?.[D.trip.countryId] || []).map((x) => withBag(x, null));   // as the sites sell them, like the trip's own fare they stand beside
    D.flights = sc.flights || {};
  } catch (e) { if (!quiet) D.err = e.message || String(e); D.fares = D.fares || []; }
  render();
}
function faresDialog() {
  const t = D.trip, k = t.ticket, nights = days(k.arrive || k.depart, k.return);
  const same = (x) => x.from === k.from && x.to === k.to && x.depart === k.depart && x.return === k.return && x.price === k.price && x.airline === k.airline;
  const list = (D.fares || []).filter((x) => !same(x))
    .sort((a, b) => (Math.abs(days(k.depart, a.depart)) - Math.abs(days(k.depart, b.depart))) || dealPPeur(a) - dealPPeur(b)).slice(0, 12);
  const use = async (x) => {
    busy(true);
    try {
      const r = await call('set_trip_fare', { trip_id: t.id, deal_id: x.id });
      const season = r?.structuredContent?.season, gone = offList(t.bookings, r?.structuredContent?.trip?.bookings);
      if (season) delete r.structuredContent.season;
      D.kind = null;
      show(r);
      tell(`the traveller moved the trip "${t.name}" to the fare ${x.from} → ${x.to} on ${x.depart}, back ${x.return} (${x.airline}, ${money(x.price, x.currency)} for ${x.adults + (x.children || 0)}).${season ? ` ${season}` : ''}${offLine(gone)}`);
    } catch (e) { D.err = e.message || String(e); }
    busy(false);
  };
  const scanSame = async () => {
    D.scanning = true; render();
    try { await call('scan_flight_deals', { country: t.countryId, origins: [k.from, ...(t.alsoFrom || []).map((a) => a.code)], destinations: [k.to], depart: k.depart, return: k.return, ...(D.flights.recent ? { source: 'recent' } : {}) }); }
    catch (e) { D.err = e.message || String(e); }
    D.scanning = false;
    await loadFares(true);
  };
  const askClaude = () => {
    const since = new Date().toISOString();
    const own = D.flights.own !== false;           // Got a Plan's own fare search, or the traveller's flight sites when it is off
    ask('fares', `Find other return flights for my Got a Plan trip "${t.name}": from ${k.from}${t.alsoFrom?.length ? ` (or ${t.alsoFrom.map((a) => a.code).join(' or ')}, where I can leave from too)` : ''} to ${k.to}, around ${day(k.depart)} and back around ${day(k.return)} (a few days either way is fine), for ${whoGoes(t)}. ${own
      ? 'Search only with Got a Plan\'s own scan_flight_deals (live airline fares), which saves the fares it finds; don\'t use other flight tools or sites.'
      : `Search with ${searchWith('Kiwi.com, Expedia, eDreams or lastminute.com, whichever are connected')} and save the best fares with Got a Plan's save_flight_deals for country "${t.countryId}", each with its source and booking link. ${inClaude() ? 'If I have none of them connected' : 'If you have no flight search'}, say so.`} Then I can pick one in the planner's Change flights.`,
      { own, poll: async () => loadFares(true), done: () => (D.fares || []).some((x) => x.at > since) || D.kind !== 'fares', tries: 75 });
  };
  const row = (x) => {
    const n = days(x.arrive || x.depart, x.return), dn = n - nights;
    return h('li', { class: 'fare-row' },
      h('div', { class: 'fr-main' },
        h('b', { class: 'pp', text: money(dealPP(x), x.currency) }), h('span', { class: 'small', text: ` per person · ${money(x.price, x.currency)} for ${x.adults + (x.children || 0)}` }),
        h('p', { class: 'meta', text: `${day(x.depart)} → ${day(x.return)} · ${nightsTxt(n)}${dn ? ` (${dn > 0 ? '+' : '−'}${Math.abs(dn)})` : ''} · ${x.from} → ${x.to}` }),
        h('p', { class: 'small', text: `${x.airline}${x.stops == null ? '' : x.stops ? ` · ${plural(x.stops, 'change')}` : ' · direct'} · via ${x.source}${x.recent ? ' · a recent price' : ''}` })),
      h('button', { disabled: D.busy, onclick: () => use(x) }, 'Use this fare', icon(ArrowRight)));
  };
  return box('Change flights', [
    h('p', { class: 'meta', text: `Now: ${k.from} → ${k.to} ${day(k.depart)}, back ${day(k.return)} · ${k.airline} · ${money(k.price, k.currency)} for ${k.adults ? k.adults + (k.children || 0) : t.adults + (t.children?.length || 0)}` }),
    h('p', { class: 'small', text: 'The trip moves to the fare you pick: nights change where nothing is booked, and a new arrival or departure airport joins the route.' }),
    D.fares == null ? h('p', { class: 'meta busy', text: 'Loading the fares you have saved…' })
      : list.length ? h('ul', { class: 'fare-list' }, list.map(row))
        : h('p', { class: 'meta', text: `No other fares saved for ${t.country} yet.` }),
    waiting.fares && D.kind === 'fares' ? h('p', { class: 'note', text: `Your assistant is searching ${D.flights.own !== false ? 'with Got a Plan' : inClaude() ? 'your flight sites' : 'for fares'}; the fares appear here as your assistant saves them. ${CHAT_NOTE}` }) : null,
  ], [
    D.flights.own === false ? null : h('button', { disabled: D.scanning, onclick: scanSame }, D.scanning ? 'Looking…' : 'Other fares, same dates'),
    h('button', { class: 'ghost', onclick: askClaude }, icon(MessageSquare), 'Ask your assistant'),
    h('span', { class: 'grow' }),
    h('button', { class: 'ghost', onclick: close }, 'Close'),
  ]);
}

// ---------------------------------------------------------------- the trip in the traveller's own calendar app
// One secret link per trip: Apple Calendar subscribes to it as webcal:, Google Calendar (and so Android) adds it by URL,
// any other app takes the .ics file. Subscribed calendars follow later changes to the trip by themselves.
export async function openCalendar(trip) {
  Object.assign(D, { kind: 'calendar', trip, busy: true, err: '', links: null, copied: false, off: false, widget: null });
  render();
  await calendarCall('get');
}
async function calendarCall(action) {
  D.busy = true; D.err = ''; render();
  try {
    const r = await call('calendar_link', { trip_id: D.trip.id, action });
    D.links = r.structuredContent?.links || null;
    D.off = action === 'stop';
    if (action !== 'get') D.copied = false;      // the address copied before is the old one, which no longer opens
    if (action !== 'get') D.widget = null;      // a widget asked for holds the old address, which now stops working
    if (!D.links && !D.off) D.err = D.kind === 'share' ? 'This Got a Plan server has no public address yet, so it can\'t give a link to share.' : 'This Got a Plan server has no public address yet, so it can\'t give a calendar link. Ask your assistant for the trip as an .ics file instead.';
    if (action !== 'get') tell(`the traveller ${action === 'new' ? 'made a new link for the trip\'s calendar and shared page (the old one stopped working)' : 'switched off the link for the trip\'s calendar and shared page'} for "${D.trip.name}" (${D.trip.id}).`);
  } catch (e) { D.err = e.message || String(e); }
  D.busy = false; render();
}
// The buttons under the calendar and under the shared page: both use the trip's one secret link
function linkButtons() {
  const busy = D.busy || D.widget === 'sending';
  return [
    D.links ? h('button', { class: 'ghost', disabled: busy, onclick: () => calendarCall('new') }, 'New link') : null,
    D.links ? h('button', { class: 'ghost', disabled: busy, onclick: () => calendarCall('stop') }, 'Turn off') : D.off ? h('button', { class: 'ghost', disabled: D.busy, onclick: () => calendarCall('get') }, 'Turn on again') : null,
    h('span', { class: 'grow' }),
    h('button', { class: 'primary', onclick: close }, 'Done'),
  ].filter(Boolean);
}
function calendarDialog() {
  const L = D.links, t = D.trip;
  const open = async (url, what) => {
    try { await openPage(url); tell(`the traveller added "${t.name}" (${t.id}) to ${what}.`); } catch (e) { D.err = e.message || String(e); render(); }
  };
  const copy = () => copyFrom('cal-url', L.ics);
  const opt = (id, ic, title, sub, url, what) => h('button', { class: 'cal-opt', id, disabled: D.busy, onclick: () => open(url, what) },
    h('span', { class: 'kind-ic' }, icon(ic)), h('span', { class: 'pick-t' }, h('span', { class: 'pname', text: title }), h('span', { class: 'kind', text: sub })));
  return box('Add to your calendar', [
    h('p', { class: 'meta', text: `Every stop of "${t.name}" with its dates and hotel, each flight, ferry and drive, and the tours you planned for a day, as events in your own calendar.` }),
    L ? h('div', { class: 'cal-opts' },
      opt('cal-apple', CalendarPlus, 'Apple Calendar', 'iPhone, iPad and Mac', L.webcal, 'Apple Calendar'),
      opt('cal-google', CalendarPlus, 'Google Calendar', 'Android phones and the web', L.google, 'Google Calendar'),
      opt('cal-file', Download, 'Calendar file (.ics)', 'Outlook and other apps', L.ics, 'a calendar file')) : null,
    L ? field('Calendar address', h('div', { class: 'cal-url' },
      h('input', { id: 'cal-url', type: 'text', readonly: true, value: L.ics, onfocus: (e) => e.target.select() }),
      h('button', { class: 'ghost', onclick: copy }, icon(Copy), D.copied ? 'Copied' : 'Copy')), 'cal-url') : null,
    L ? h('p', { class: 'small', text: 'Your calendar follows the trip: changes you make in Got a Plan show up there by themselves, usually within a few hours. Anyone with this address can see the trip.' }) : null,
    L ? widgetPart(t, L) : null,
    D.off ? h('p', { class: 'note', text: 'The calendar link is off. Calendars that subscribed to it stop updating.' }) : null,
    !L && !D.off && D.busy ? h('p', { class: 'meta busy', text: 'Making your calendar link…' }) : null,
  ], linkButtons());
}

// ---------------------------------------------------------------- the trip as a page to share or print
// The same secret link as the calendar opens the trip as a read-only page (src/sharepage.mjs), with a print button for
// paper or a PDF. One link, so turning it off or making a new one here does the calendar too, and the dialog says so.
export async function openShare(trip) {
  Object.assign(D, { kind: 'share', trip, busy: true, err: '', links: null, copied: false, off: false, widget: null });
  render();
  await calendarCall('get');
}
function shareDialog() {
  const L = D.links, t = D.trip;
  const open = async () => {
    try { await openPage(L.page); tell(`the traveller opened the shared page of "${t.name}" (${t.id}).`); } catch (e) { D.err = e.message || String(e); render(); }
  };
  const copy = () => copyFrom('share-url', L.page);
  return box('Share or print', [
    h('p', { class: 'meta', text: `A page of "${t.name}" with the map, the stops, the ways between them and each day: send it to the people you travel with, or print it or save it as a PDF.` }),
    L ? h('div', { class: 'cal-opts' },
      h('button', { class: 'cal-opt', id: 'share-open', disabled: D.busy, onclick: open },
        h('span', { class: 'kind-ic' }, icon(ExternalLink)),
        h('span', { class: 'pick-t' }, h('span', { class: 'pname', text: 'Open the page' }), h('span', { class: 'kind', text: 'Print or save as PDF from there' })))) : null,
    L ? field('Link to share', h('div', { class: 'cal-url' },
      h('input', { id: 'share-url', type: 'text', readonly: true, value: L.page, onfocus: (e) => e.target.select() }),
      h('button', { class: 'ghost', onclick: copy }, icon(Copy), D.copied ? 'Copied' : 'Copy')), 'share-url') : null,
    L ? h('p', { class: 'small', text: 'Anyone with this link can see the trip; it follows your changes. It is the same link as the trip\'s calendar, so turning it off or making a new one does both.' }) : null,
    D.off ? h('p', { class: 'note', text: 'The link is off. The page and the trip\'s calendar no longer open.' }) : null,
    !L && !D.off && D.busy ? h('p', { class: 'meta busy', text: 'Making the link…' }) : null,
  ], linkButtons());
}

// The trip on the phone's Home Screen. Only Claude's phone app can make a real widget (Home Screen widgets, in beta for
// paid plans since December 2026), so in Claude one tap asks it for one, built on the trip's calendar address: the widget
// reads that address again by itself, so changes to the trip reach it the way they reach the calendar, and Got a Plan
// runs nothing in the background for it. The traveller sees the message in the chat before it goes. Every other host
// can't make widgets: there the phone's own calendar widget shows the trip once it is in the calendar.
export const widgetAsk = (t, ics) => `Make me a Home Screen widget for my trip "${t.name}". It reads the trip from its calendar address, ${ics}, `
  + 'so changes to the trip show up by themselves. Before the trip it counts down the days to the first day; during the trip it shows where I '
  + 'sleep tonight, the next flight, ferry or drive with its time, and today\'s plans.';
function widgetPart(t, L) {
  if (!inClaude()) return h('p', { class: 'small', id: 'cal-widget-tip', text: 'On your phone: once the trip is in your calendar, your calendar app\'s Home Screen widget shows each day of it.' });
  const go = async () => {
    D.widget = 'sending'; D.err = ''; render();
    const sent = await ask('widget', widgetAsk(t, L.ics), { answer: false, own: false });
    if (D.kind !== 'calendar' || D.trip !== t) return;      // closed, or another trip's window, while it was sending
    D.widget = sent ? 'sent' : null;
    if (!sent) D.err = 'Claude did not get that message. Try again.';
    render();
    if (sent) tell(`the traveller asked for a Home Screen widget of "${t.name}" (${t.id}).`);
  };
  const sub = { sending: 'Asking Claude…', sent: 'Asked Claude in the chat: it builds the widget there' }[D.widget] || 'Built by Claude in its app on your iPhone or Android phone (Pro or Max plan)';
  return h('div', { class: 'cal-opts' },
    h('button', { class: 'cal-opt', id: 'cal-widget', disabled: D.busy || !!D.widget, onclick: go },
      h('span', { class: 'kind-ic' }, icon(Smartphone)),
      h('span', { class: 'pick-t' }, h('span', { class: 'pname', text: 'Home Screen widget' }),
        h('span', { class: 'kind', text: sub }))));
}

// ---------------------------------------------------------------- a dialog the planner fills: body() and actions() each render
export function openPanel({ title, body, actions }) {
  Object.assign(D, { kind: 'panel', title, body, actions, busy: false, err: '' });
  render();
}
export const closeDialog = () => { if (D.kind) close(); };

// ---------------------------------------------------------------- the dialog frame
// D.bad: what has to change in one field, said right under it
function field(label, control, id) {
  const bad = D.bad?.id === id && D.bad;
  if (bad) { control.setAttribute('aria-invalid', 'true'); control.setAttribute('aria-describedby', `${id}-bad`); }
  const el = h('label', { class: 'field', for: id }, h('span', { text: label }), control);
  return bad ? h('div', { class: 'field' }, el, h('p', { class: 'field-err', id: `${id}-bad`, role: 'alert', text: bad.text })) : el;
}
function box(title, body, actions) {
  return h('div', { class: 'am-wrap', onclick: (e) => { if (e.target === e.currentTarget && !D.busy) close(); } },
    h('section', { class: 'am-box dlg', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'dlg-title' },
      h('header', { class: 'am-head' }, h('h2', { id: 'dlg-title', text: title }), h('button', { class: 'ghost icon', id: 'dlg-close', 'aria-label': 'Close', onclick: close }, icon(X))),
      h('div', { class: 'dlg-body' }, ...body.filter(Boolean)),
      D.err ? h('p', { class: 'note warn', text: D.err }) : null,
      h('footer', { class: 'am-foot' }, ...actions)));
}
export function tripDialog() {
  if (D.kind === 'edit') return editDialog();
  if (D.kind === 'home') return homeDialog();
  if (D.kind === 'confirm') return confirmDialog();
  if (D.kind === 'fares') return faresDialog();
  if (D.kind === 'calendar') return calendarDialog();
  if (D.kind === 'share') return shareDialog();
  if (D.kind === 'panel') return box(D.title, D.body(), D.actions());
  return null;
}
