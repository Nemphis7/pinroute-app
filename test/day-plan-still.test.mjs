// The day plan under many made-up trips: whatever the traveller does with one plan, nothing they kept is lost or there
// twice, and the others stay where they saw them. Then the parts of the day: what is for the evening, lunch and dinner.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { planDays, stopPlan, movedPick, ticketsOf, SLOTS } from '../ui/days.js';
import { startServer, connect, START, addDays } from './helpers.mjs';

let srv, client;
before(async () => { srv = await startServer(); client = await connect(srv.url); });
after(async () => { await client?.close(); srv?.server.close(); });
const call = async (name, args = {}) => { const r = await client.callTool({ name, arguments: args }); assert.ok(!r.isError, r.content[0].text); return r; };

const pick = (name, kind, lat, lon, extra = {}) => ({ name, kind, why: 'Worth it.', source_url: 'https://example.com/a', status: 'keep', ...(lat != null && { lat, lon }), ...extra });
const where = (days) => Object.fromEntries(days.flatMap((d) => SLOTS.flatMap((s) => d.slots[s].map((p) => [p.name, `${d.date} ${s}`]))));
const FIVE = { arrive: '2027-04-17', depart: '2027-04-21', nights: 4 };

// ---- made-up trips, the same ones every time
const NAMES = 'Alfama Bravanto Charlesse Deltoria Echovale Foxtrotti Golfinho Hoteliera Indiana Julietta Kilometra Limarosa Mikelis Novembra'.split(' ');
const random = (seed) => () => { seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
let clock = 0;
const now = () => new Date(Date.UTC(2026, 11, 1) + 1000 * ++clock).toISOString();
function made(seed) {
  const r = random(seed), of = (a) => a[Math.floor(r() * a.length)], int = (a, b) => a + Math.floor(r() * (b - a + 1)), stops = [];
  let day = '2027-03-01';
  const add = (place, nights) => { stops.push({ index: stops.length, place, nights, arrive: day, depart: addDays(day, nights) }); day = addDays(day, nights); };
  add('City', int(1, 6));
  const relaxed = r() < 0.4;
  if (r() < 0.35) { add('Between', int(0, 2)); add('City', int(1, 5)); }
  const far = of([0.005, 0.02, 0.08]), saved = now();
  const picks = Array.from({ length: int(3, 13) }, (_, i) => pick(NAMES[i], of(['food', 'food', 'drink', 'beach', 'view', 'activity', 'activity', 'shop', 'other', 'other']),
    ...(r() < 0.85 ? [41 + (r() - 0.5) * 2 * far, 29 + (r() - 0.5) * 2 * far] : [null, null]),
    { why: of(['Worth it.', 'Best at sunset.', 'Go early.', 'A lunch spot.', 'Good coffee.', 'Closed on Mondays.']), saved, status: r() < 0.6 ? 'keep' : undefined, ...(r() < 0.08 && { day_trip: true }) }));
  const visits = stops.filter((s) => s.place === 'City'), dayIn = () => { const v = of(visits); return addDays(v.arrive, int(0, v.nights)); };
  return { r, of, dayIn, visits, V: { trip: { pace: relaxed ? 'relaxed' : null }, stops, legs: [], outings: [], picks: { City: picks } } };
}
// Every plan with its places in the days, over all visits
const all = (V) => { const at = {}; for (const x of V.stops.filter((s) => s.place === 'City')) for (const d of stopPlan(V, x).days || []) for (const s of SLOTS) for (const p of d.slots[s]) (at[p.name] ||= []).push(`${x.index}: ${d.date} ${s}`); return at; };
// What the store does with a choice
const choose = (V, name, to) => { const at = now(), list = V.picks.City; return { ...V, picks: { City: list.map((p) => { if (p.name !== name) return p; const q = { ...p, status: 'keep', ...to }; if (to.date === null) { delete q.date; delete q.slot; } return movedPick(q, p, at, list); }) } }; };

test('nothing they kept is lost or in the days twice, however often it is moved and booked', () => {
  for (let seed = 1; seed <= 500; seed++) {
    let { V, r, of, dayIn } = made(seed);
    for (let step = 0; step < 5; step++) {
      const p = of(V.picks.City);
      if (r() < 0.7) V = choose(V, p.name, r() < 0.8 ? { date: dayIn(), slot: of([...SLOTS, null]) } : { date: null });
      else V = { ...V, outings: [...V.outings.filter((a) => a.name !== p.name), { place: 'City', name: p.name, date: dayIn(), time: of(['09:30', '14:00', '20:00', null]), at: now() }] };
      const at = all(V);
      for (const q of V.picks.City) if (q.status === 'keep' || V.outings.some((a) => a.name === q.name)) assert.equal((at[q.name] || []).length, 1, `trip ${seed}: ${q.name} ${at[q.name]}`);
    }
  }
});

test('a plan kept, moved or put back moves none of the others', () => {
  let moves = 0;
  for (let seed = 1; seed <= 500; seed++) {
    let { V, r, of, dayIn } = made(seed);
    V.picks.City.forEach((p) => { p.status = 'keep'; });
    for (let step = 0; step < 5; step++) {
      const before = all(V), p = of(V.picks.City);
      V = choose(V, p.name, r() < 0.8 ? { date: dayIn(), slot: of([...SLOTS, null]) } : { date: null });
      const then = all(V);
      for (const [name, at] of Object.entries(before)) if (name !== p.name) assert.deepEqual(then[name], at, `trip ${seed}: ${p.name} moved, and ${name} went`);
      moves++;
    }
  }
  assert.equal(moves, 2500);
  // an idea kept on its card, at either pace
  for (let seed = 1; seed <= 500; seed++) {
    const { V, of, visits } = made(seed), before = all(V), ideas = V.picks.City.filter((p) => !p.status && before[p.name] && !['food', 'drink'].includes(p.kind));
    if (visits.length > 1 || !ideas.length || !V.picks.City.some((p) => p.status === 'keep' && !['food', 'drink'].includes(p.kind))) continue;
    const p = of(ideas), then = all(choose(V, p.name, {}));
    for (const [name, at] of Object.entries(before)) assert.deepEqual(then[name], at, `trip ${seed}: ${p.name} kept, and ${name} went`);
  }
});

test('while a move is being saved the plans stand where they will stand once it is', () => {
  for (let seed = 1; seed <= 200; seed++) {
    const { V, of, dayIn } = made(seed), p = of(V.picks.City), to = { date: dayIn(), slot: 'afternoon' };
    const waiting = { ...V, picks: { City: V.picks.City.map((q) => (q === p ? movedPick({ ...q, status: 'keep', ...to }, q, '9999', V.picks.City) : q)) } };
    assert.deepEqual(all(waiting), all(choose(V, p.name, to)), `trip ${seed}: ${p.name}`);
  }
});

test('what is there after dark goes in the evening whatever its kind, and what closes by then never does', () => {
  const on = (kind, name, why) => where(planDays(FIVE, [pick(name, kind, null, null, { why })]))[name].split(' ')[1];
  for (const [kind, name, why] of [['shop', 'Shilin Night Market', 'Street food and stalls.'], ['shop', 'Jalan Alor', 'A night market with grilled fish.'], ['other', 'Fado show', 'Live fado in Alfama.'], ['other', 'Symphony of Lights', 'A light show over the harbour.'],
    ['activity', 'Ghost walk', 'The old town after dark.'], ['drink', 'Harry’s', 'Jazz and coffee cocktails.'], ['drink', 'Tea Room', 'A cocktail bar.'], ['view', 'Shibuya Sky', 'The city at night.'],
    ['activity', 'Stargazing at Mamalluca', 'The clearest night sky you will ever see, with telescopes and a guide.'], ['other', 'Night market', 'Don’t miss the night market.'], ['activity', 'Catamaran cruise', 'Three hours, back after sunset.'], ['view', 'Miradouro da Graça', 'The whole city below.'], ['food', 'Izakaya', 'Opens at 6 pm.']]) assert.equal(on(kind, name, why), 'evening', `${name}: ${why}`);
  for (const [kind, name, why] of [['other', 'Senso-ji', 'Closed at night.'], ['other', 'Park', 'Beautiful at sunset.'], ['shop', 'Market hall', 'Closes in the evening.'], ['drink', 'Kayaba Coffee', 'Egg sandwiches.'], ['drink', 'Fuglen', 'The best coffee in town.'], ['food', 'Pastéis de Belém', 'Warm custard tarts, a bakery since 1837.'],
    ['view', 'Caminito', 'Painted houses. Only go during the day, it is not safe after dark.'], ['view', 'Reserva Ecológica', 'Birds and river; the gates close at 6 pm.'], ['view', 'La Fortuna Waterfall', 'A pool under a 70 m fall, with a view of the valley.'], ['view', 'Arenal Volcano National Park', 'Old lava trails.'],
    ['activity', 'Sacsayhuamán', 'Inca walls above the town.'], ['view', 'Rice terraces', 'A walk along the terraces.'], ['food', 'Mercado Central', 'Fish stew, closes at 4 pm.']]) assert.notEqual(on(kind, name, why), 'evening', `${name}: ${why}`);
});

test('a place to eat is lunch or dinner: its words about the queue or closing time are no morning', () => {
  const on = (why) => where(planDays(FIVE, [pick('Trattoria', 'food', null, null, { why })])).Trattoria.split(' ')[1];
  for (const why of ['Go early, the queue is long.', 'Open until 2 am.', 'Opens at 6 pm.', 'Great dinner.']) assert.equal(on(why), 'evening', why);
  assert.equal(on('A lunch spot.'), 'afternoon');
  assert.equal(on('Best breakfast in town.'), 'morning');
});

test('eight places to eat are spread over the stay: one lunch and one dinner a day, lunch before the afternoon’s sights', () => {
  const FLORENCE = [pick('Duomo', 'other', 43.7731, 11.256), pick('Uffizi Gallery', 'activity', 43.7678, 11.2553), pick('Accademia', 'activity', 43.7769, 11.2588), pick('Palazzo Pitti', 'activity', 43.7652, 11.25), pick('Piazzale Michelangelo', 'view', 43.7629, 11.2651), pick('Santa Croce', 'other', 43.7687, 11.2624)];
  const EATS = [["All'Antico Vinaio", 43.7684, 11.2573], ['Trattoria Mario', 43.7765, 11.2543], ['Gustapizza', 43.7666, 11.2487], ['Trattoria Cammillo', 43.7685, 11.2494], ['Osteria Vini e Vecchi Sapori', 43.77, 11.2566], ['Da Nerbone', 43.7764, 11.2533]].map(([n, lat, lon]) => pick(n, 'food', lat, lon));
  const days = planDays({ ...FIVE, nights: 4 }, [...FLORENCE, ...EATS]);
  for (const d of days) for (const s of SLOTS) {
    const eats = d.slots[s].filter((p) => p.kind === 'food');
    assert.ok(eats.length <= 1, `${d.date} ${s}: ${eats.map((p) => p.name)}`);
    assert.ok(s !== 'morning' || !eats.length, `${d.date}: ${eats.map((p) => p.name)} for breakfast`);
    if (s === 'afternoon' && eats.length) assert.equal(d.slots[s][0].kind, 'food', 'lunch comes first');
    if (s === 'evening' && eats.length) assert.equal(d.slots[s].at(-1).kind, 'food', 'dinner comes last');
  }
});

test('no whole day is left with nothing while another one has three sights', () => {
  const SEVILLE = [pick('Real Alcázar', 'activity', 37.383, -5.9902), pick('Cathedral', 'other', 37.3859, -5.9931), pick('Torre del Oro', 'other', 37.3824, -5.9963), pick('Casa de Pilatos', 'activity', 37.3897, -5.9871), pick('Plaza de España', 'other', 37.3772, -5.9869), pick('Triana Market', 'shop', 37.3857, -6.0027)];
  for (let turn = 0; turn < SEVILLE.length; turn++) {
    const n = planDays(FIVE, [...SEVILLE.slice(turn), ...SEVILLE.slice(0, turn)]).slice(1, 4).map((d) => SLOTS.reduce((a, s) => a + d.slots[s].length, 0));
    assert.ok(Math.min(...n) > 0, `sights on the whole days: ${n}`);
  }
});

test('in a part of the day everything stands by the clock: a 07:30 ticket first, lunch before the afternoon’s sight, the bar last', () => {
  const day = { date: '2027-04-18' }, days = planDays(FIVE, [pick('Wildlife centre', 'other', null, null, { ...day, slot: 'morning' }), pick('Trattoria', 'food', null, null, { ...day, slot: 'afternoon' }), pick('Beach', 'beach', null, null, { ...day, slot: 'afternoon' }),
    pick('Harry’s Bar', 'drink', null, null, { ...day, slot: 'evening' }), pick('Osteria', 'food', null, null, { ...day, slot: 'evening' }), pick('Miradouro', 'view', null, null, { ...day, slot: 'evening' })],
  { fixed: [{ name: 'Hanging bridges', date: day.date, time: '07:30' }, { name: 'Boat', date: day.date, time: '16:00' }, { name: 'Concert', date: day.date, time: '21:00' }] });
  assert.deepEqual(SLOTS.map((s) => days[1].slots[s].map((p) => p.name)), [['Hanging bridges', 'Wildlife centre'], ['Trattoria', 'Beach', 'Boat'], ['Miradouro', 'Osteria', 'Concert', 'Harry’s Bar']]);
});

test('after a ride that gets in late there is time for dinner and no more', () => {
  const first = (arriveAt) => SLOTS.flatMap((s) => planDays(FIVE, [...NAMES.slice(0, 8).map((n) => pick(n, 'other')), pick('Miradouro', 'view'), pick('Chicha', 'food')], { arriveBy: 'ground', arriveAt })[0].slots[s].map((p) => p.name));
  assert.deepEqual(first('19:35'), ['Chicha']);
  assert.ok(first('13:00').length > 1);
});

test('a ticket is its sight’s whatever else its name says, and another outing is not', () => {
  const own = (name, ticket, place = 'Rome') => ticketsOf([pick(name, 'activity')], [{ name: ticket, place }]).size === 1;
  for (const [name, ticket, place] of [['Machu Picchu', 'Machu Picchu ticket, Circuit 2', 'Aguas Calientes (Machu Picchu)'], ['Alhambra', 'Alhambra General with Nasrid Palaces', 'Granada'], ['Colosseum', 'Rome: Colosseum, Roman Forum, Palatine Hill Ticket w/ Audio App'], ['Roman Forum', 'Colosseum and Roman Forum guided tour'],
    ['Louvre Museum', 'Louvre', 'Paris'], ['Uffizi', 'Uffizi Gallery priority entry', 'Florence'], ['Prado Museum', 'Museo del Prado', 'Madrid'], ['Topkapi Palace', 'Topkapı Palace', 'Istanbul'], ['Halong Bay', 'Halong Bay day tour', 'Hanoi'], ["St. Peter's Basilica", 'St Peter’s Basilica dome'], ['Alhambra', 'Alhambra Granada tickets', 'Granada'], ['Machu Picchu', 'Machu Picchu ticket, Circuit 2', 'Machu Picchu']]) assert.ok(own(name, ticket, place), `${ticket} is for ${name}`);
  for (const [name, ticket, place] of [['Acropolis', 'Acropolis Museum', 'Athens'], ['Rome', 'Rome food tour'], ['Old Town', 'Old Town food tour', 'Tallinn'], ['Westminster Abbey', 'Westminster Cathedral', 'London'], ['Tower Bridge', 'Tower of London', 'London'], ['National Museum', 'National Gallery', 'London'], ['Blue Mosque', 'Mosque tour', 'Istanbul'], ['Lisbon Cathedral', 'Lisbon tram tour', 'Lisbon'], ['Walking tour', 'Food tour']]) assert.ok(!own(name, ticket, place), `${ticket} is not ${name}`);
  // each to the one it fits best
  assert.deepEqual([...ticketsOf(['Acropolis Museum', 'Acropolis'].map((n) => pick(n, 'activity')), [{ name: 'Acropolis ticket', place: 'Athens' }, { name: 'Acropolis Museum entry', place: 'Athens' }])].map(([n, a]) => `${n}: ${a.name}`), ['Acropolis Museum: Acropolis Museum entry', 'Acropolis: Acropolis ticket']);
});

test('one ticket is one sight’s: the kept one before an idea, with the words around its name left out', () => {
  const kept = pick('Colosseum', 'activity'), idea = pick('Vatican Museums', 'activity', null, null, { status: undefined });
  const own = ticketsOf([idea, kept], [{ name: 'Skip the line: Colosseum tickets' }, { name: 'Vatican Museums entry' }, { name: 'Colosseum' }]);
  assert.deepEqual([...own].map(([n, a]) => [n, a.name]), [['Colosseum', 'Skip the line: Colosseum tickets'], ['Vatican Museums', 'Vatican Museums entry']]);
});

test('a ticket saved for an idea keeps it, and another hour on it moves nothing else', async () => {
  const id = (await call('create_trip', { name: 'Rome', start: START, adults: 2, stops: [{ place: 'Rome', nights: 4, lat: 41.9028, lon: 12.4964 }] })).structuredContent.trip.id;
  const ROME = [['Vatican Museums', 41.9065, 12.4536], ['Colosseum', 41.8902, 12.4922], ['Pantheon', 41.8986, 12.4769], ['Galleria Borghese', 41.9142, 12.4922]].map(([n, lat, lon]) => ({ ...pick(n, 'activity', lat, lon), status: undefined }));
  await call('save_local_picks', { place: 'Rome', picks: ROME });
  const view = async () => (await call('open_planner', { trip_id: id })).structuredContent, days = async () => { const v = await view(); return where(stopPlan(v, v.stops[0]).days); };
  const ticket = (extra) => call('save_activity', { trip_id: id, place: 'Rome', name: 'Skip the line: Colosseum tickets', date: addDays(START, 2), booked: true, ...extra });
  await ticket();
  assert.deepEqual((await view()).picks.Rome.filter((p) => p.status === 'keep').map((p) => p.name), ['Colosseum']);
  await call('save_local_picks', { place: 'Rome', picks: [pick('Luzzi', 'food', 41.8895, 12.4965)] });
  const first = await days();
  assert.equal(first.Luzzi.slice(0, 10), addDays(START, 2), 'found beside the ticket');
  await ticket({ time: '14:30' });
  assert.deepEqual(await days(), { ...first, Colosseum: `${addDays(START, 2)} afternoon` });
  // one ticket keeps one idea, the one it fits best
  await call('save_local_picks', { place: 'Rome', picks: [{ ...pick('Sistine Chapel', 'activity', 41.9029, 12.4545), status: undefined }] });
  await call('save_activity', { trip_id: id, place: 'Rome', name: 'Vatican Museums and Sistine Chapel tour', date: addDays(START, 1), booked: true });
  assert.deepEqual((await view()).picks.Rome.filter((p) => p.kind === 'activity' && p.status === 'keep').map((p) => p.name).sort(), ['Colosseum', 'Vatican Museums']);
  // the other way round: an idea saved after its ticket is no question any more
  await call('save_activity', { trip_id: id, place: 'Rome', name: 'Castel Sant’Angelo', date: addDays(START, 3), booked: true });
  await call('save_local_picks', { place: 'Rome', picks: [{ ...pick("Castel Sant'Angelo", 'activity', 41.9031, 12.4663), status: undefined }] });
  assert.equal((await view()).picks.Rome.find((p) => p.name.startsWith('Castel')).status, 'keep');
});

test('a trip that gets its dates, or other ones, keeps its days as they were: that is no move', async () => {
  const made = (await call('create_trip', { name: 'Porto', start: START, adults: 2, stops: [{ place: 'Porto', nights: 3, lat: 41.1579, lon: -8.6291 }] })).structuredContent.trip.id;
  await call('save_local_picks', { place: 'Porto', picks: [pick('Livraria Lello', 'shop', 41.1469, -8.6148, { date: addDays(START, 1), slot: 'morning' }), pick('Ribeira', 'other', 41.1406, -8.613), pick('Foz beach', 'beach', 41.153, -8.678)] });
  const view = async () => (await call('open_planner', { trip_id: made })).structuredContent;
  const first = await view();
  await call('update_trip', { trip_id: made, start: addDays(START, 7) });
  const then = await view(), shift = (w) => Object.fromEntries(Object.entries(w).map(([n, at]) => [n, `${addDays(at.slice(0, 10), 7)} ${at.split(' ')[1]}`]));
  assert.ok(then.picks.Porto.every((p) => !p.was), 'no move is noted');
  assert.deepEqual(where(stopPlan(then, then.stops[0]).days), shift(where(stopPlan(first, first.stops[0]).days)));
});
