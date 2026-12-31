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
    V.picks.City.forEach((p) => { p.status = 'keep'; delete p.day_trip; });   // an outing changes places with a day: the test below
    for (let step = 0; step < 5; step++) {
      const before = all(V), p = of(V.picks.City);
      V = choose(V, p.name, r() < 0.8 ? { date: dayIn(), slot: of([...SLOTS, null]) } : { date: null });
      const then = all(V);
      for (const [name, at] of Object.entries(before)) if (name !== p.name) assert.deepEqual(then[name], at, `trip ${seed}: ${p.name} moved, and ${name} went`);
      moves++;
    }
  }
  assert.equal(moves, 2500);
  // an idea kept on its card, at either pace, also in a place they come back to
  for (let seed = 1; seed <= 500; seed++) {
    const { V, of } = made(seed), before = all(V), ideas = V.picks.City.filter((p) => !p.status && before[p.name] && !['food', 'drink'].includes(p.kind));
    if (!ideas.length || !V.picks.City.some((p) => p.status === 'keep' && !['food', 'drink'].includes(p.kind))) continue;
    const p = of(ideas), then = all(choose(V, p.name, {}));
    for (const [name, at] of Object.entries(before)) assert.deepEqual(then[name], at, `trip ${seed}: ${p.name} kept, and ${name} went`);
  }
});

const trip = (name, lat, lon, extra = {}) => pick(name, 'activity', lat, lon, { day_trip: true, ...extra });
const daily = (days) => days.map((d) => SLOTS.flatMap((s) => d.slots[s].map((p) => p.name)));
test('a whole-day outing that is moved or booked changes places with the day it comes to, and nothing else moves', () => {
  const ICELAND = [trip('Golden Circle', 64.31, -20.3), trip('South Coast', 63.42, -19), pick('Hallgrímskirkja', 'other', 64.142, -21.9266), pick('Perlan', 'activity', 64.1292, -21.9197), pick('Harpa', 'other', 64.1503, -21.9327)];
  const EATS = [pick('Friðheimar', 'food', 64.3105, -20.301), pick('Messinn', 'food', 64.1478, -21.9373), pick('Snaps', 'food', 64.1424, -21.9268)];
  const first = daily(planDays(FIVE, [...ICELAND, ...EATS]));
  const at = (list, name) => list.findIndex((l) => l.includes(name)), circle = at(first, 'Golden Circle');
  assert.ok(first[circle].includes('Friðheimar'), 'lunch at its far end is with it');
  for (const to of [1, 2, 3].filter((i) => i !== circle)) {
    const date = FIVE.arrive.slice(0, 8) + (17 + to), gone = first[to].filter((n) => ICELAND.some((p) => p.name === n));
    // booked, with a time and without one, or put there by hand: the two days change places, but for what is there in the evening
    for (const [how, days] of [['booked', planDays(FIVE, [...ICELAND, ...EATS], { fixed: [{ name: 'Golden Circle', date, time: '08:00', at: '9' }] })], ['booked, no time', planDays(FIVE, [...ICELAND, ...EATS], { fixed: [{ name: 'Golden Circle', date, at: '9' }] })],
      ['by hand', planDays(FIVE, [...ICELAND, ...EATS].map((p) => (p.name === 'Golden Circle' ? movedPick({ ...p, date }, p, now()) : p)))]]) {
      const then = daily(days), said = `${how} on ${date}`;
      assert.equal(at(then, 'Golden Circle'), to, said);
      assert.equal(at(then, 'Friðheimar'), to, `${said}: the lunch at its far end goes along`);
      for (const n of gone) assert.equal(at(then, n), circle, `${said}: ${n} has the day the outing left`);
      for (const p of [...ICELAND, ...EATS.slice(1)]) if (![to, circle].includes(at(first, p.name))) assert.equal(at(then, p.name), at(first, p.name), `${said}: ${p.name} moved`);
      assert.ok(then.slice(1, 4).every((l) => l.length), `${said}: an empty day ${JSON.stringify(then)}`);
    }
  }
  // something booked comes to the day of an outing that is not: the outing goes
  const date = FIVE.arrive.slice(0, 8) + (17 + circle), booked = daily(planDays(FIVE, [...ICELAND, ...EATS], { fixed: [{ name: 'Perlan', date, time: '10:00', at: '9' }] }));
  assert.ok(booked[circle].includes('Perlan') && !booked[circle].includes('Golden Circle'), JSON.stringify(booked));
  assert.equal(at(booked, 'Golden Circle'), at(first, 'Perlan'));
  // booked for later in the day it is no whole day any more: lunch at its far end is beside it then, on that day or another
  for (const [date, time, slot] of [['2027-04-18', '14:00', 'afternoon'], ['2027-04-20', '14:00', 'afternoon'], ['2027-04-20', '18:00', 'evening']]) {
    const w = where(planDays(FIVE, [...ICELAND, ...EATS], { fixed: [{ name: 'Golden Circle', date, time, at: '9' }] }));
    assert.equal(w['Friðheimar'], `${date} ${slot}`, `${date} ${time}`);
    assert.equal(w['Friðheimar'], w['Golden Circle']);
  }
  // two at the far end: the dinner there comes along too, for the one in town
  const two = (opts) => where(planDays(FIVE, [...ICELAND, ...EATS.map((p) => ({ ...p, saved: '1' })), pick('Efstidalur', 'food', 64.3103, -20.303, { saved: '1' })], opts)), was = two({}), is = two({ fixed: [{ name: 'Golden Circle', date: '2027-04-20', time: '08:00', at: '9' }] });
  assert.deepEqual(['Friðheimar', 'Efstidalur'].map((n) => was[n].slice(11)), ['morning', 'evening']);
  assert.deepEqual(['Friðheimar', 'Efstidalur'].map((n) => is[n]), ['2027-04-20 morning', '2027-04-20 evening']);
  assert.equal(Object.values(is).filter((on) => on === '2027-04-20 evening').length, 1, JSON.stringify(is));
  // a museum closed on the day the outing left goes to one it is open
  const shut = [trip('Auschwitz', 50.0266, 19.2035), pick('Wawel Castle', 'other', 50.054, 19.9354), pick('Schindler Factory', 'activity', 50.0474, 19.9617, { closed: ['sun'] })];   // 18 April is a Sunday
  const krakow = planDays({ arrive: '2027-04-17', depart: '2027-04-20', nights: 3 }, shut, { fixed: [{ name: 'Auschwitz', date: '2027-04-19', at: '9' }] });
  assert.ok(krakow.every((d) => SLOTS.every((s) => d.slots[s].every((p) => !p.shut))), JSON.stringify(daily(krakow)));
});

test('tickets they had before the sights were found: the days are laid out around them, and a ticket for another day moves no other plan', () => {
  const FLORENCE = [pick('Uffizi Gallery', 'activity', 43.7678, 11.2553), pick('Accademia', 'activity', 43.7769, 11.2588), pick('Duomo', 'other', 43.7731, 11.256), pick('Santa Croce', 'other', 43.7687, 11.2624), pick('Palazzo Pitti', 'activity', 43.7652, 11.25), pick('San Lorenzo Market', 'shop', 43.7765, 11.2535)].map((p) => ({ ...p, saved: '5' }));
  const stay = { arrive: '2027-04-17', depart: '2027-04-20', nights: 3 }, tickets = [{ name: 'Uffizi Gallery', date: '2027-04-18', time: '08:15', at: '1' }, { name: 'Accademia', date: '2027-04-18', time: '15:00', at: '1' }];
  const days = planDays(stay, FLORENCE, { fixed: tickets });
  assert.deepEqual(daily(days)[1], ['Uffizi Gallery', 'Accademia'], 'two tickets are a full day');
  assert.ok(daily(days)[2].length >= 2, JSON.stringify(daily(days)));
  // the Uffizi is changed to the 19th: the others stay where they were
  const later = planDays(stay, FLORENCE, { fixed: [{ ...tickets[0], date: '2027-04-19', at: '9', found: '1', was: [{ until: '9', date: '2027-04-18', slot: 'morning' }] }, tickets[1]] });
  assert.deepEqual({ ...where(later), 'Uffizi Gallery': '' }, { ...where(days), 'Uffizi Gallery': '' });
  assert.equal(where(later)['Uffizi Gallery'], '2027-04-19 morning');
});

test('at a relaxed pace a restaurant idea closed on every day of the stay waits on the cards', () => {
  const picks = [pick('Duomo', 'other', 43.7731, 11.256), pick('Trattoria Mario', 'food', 43.7765, 11.2543, { why: 'Closed on Sundays and Mondays.', suggested: true })], stay = { arrive: '2027-04-18', depart: '2027-04-19', nights: 1 }, out = [];   // Sunday to Monday
  assert.ok(!daily(planDays(stay, picks, { relaxed: true, shutOut: out })).flat().includes('Trattoria Mario'));
  assert.deepEqual(out.map((p) => p.name), ['Trattoria Mario'], 'and is said to be closed');
  assert.ok(daily(planDays(stay, picks.map((p) => ({ ...p, suggested: false })), { relaxed: true })).flat().includes('Trattoria Mario'), 'kept, it is in');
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
    ['activity', 'Sacsayhuamán', 'Inca walls above the town.'], ['view', 'Rice terraces', 'A walk along the terraces.'], ['food', 'Mercado Central', 'Fish stew, closes at 4 pm.'],
    ['activity', 'The Met', 'Open late on Friday and Saturday evenings.'], ['activity', 'British Museum', 'Free. Open until 8.30 pm on Friday evenings.'], ['other', 'Musée d’Orsay', 'Late opening on Thursday evenings.']]) assert.notEqual(on(kind, name, why), 'evening', `${name}: ${why}`);
});

test('a place to eat is lunch or dinner: its words about the queue or closing time are no morning', () => {
  const on = (why) => where(planDays(FIVE, [pick('Trattoria', 'food', null, null, { why })])).Trattoria.split(' ')[1];
  for (const why of ['Go early, the queue is long.', 'Open until 2 am.', 'Opens at 6 pm.', 'Great dinner.']) assert.equal(on(why), 'evening', why);
  assert.equal(on('Closed Sunday evenings and Mondays.'), 'evening', 'the other evenings it is open');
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
  // on a whole day out the place to eat at its far end is lunch, not breakfast before they leave
  const out = (why) => planDays(FIVE, [trip('Golden Circle', 64.31, -20.3), pick('Hallgrímskirkja', 'other', 64.142, -21.9266), pick('Friðheimar', 'food', 64.3105, -20.301, { why })]).find((d) => d.slots.morning.some((p) => p.wholeDay)).slots.morning.map((p) => p.name);
  assert.deepEqual(out('Tomato soup in a greenhouse.'), ['Golden Circle', 'Friðheimar']);
  assert.deepEqual(out('Breakfast from 7 am.'), ['Friðheimar', 'Golden Circle']);
});

test('after a ride that gets in late there is time for dinner and no more', () => {
  const first = (arriveAt) => SLOTS.flatMap((s) => planDays(FIVE, [...NAMES.slice(0, 8).map((n) => pick(n, 'other')), pick('Miradouro', 'view'), pick('Chicha', 'food')], { arriveBy: 'ground', arriveAt })[0].slots[s].map((p) => p.name));
  assert.deepEqual(first('19:35'), ['Chicha']);
  assert.ok(first('13:00').length > 1);
});

test('a ticket is its sight’s whatever else its name says, and another outing is not', () => {
  const own = (name, ticket, place = 'Rome') => ticketsOf([pick(name, 'activity')], [{ name: ticket, place }]).size === 1;
  for (const [name, ticket, place] of [['Machu Picchu', 'Machu Picchu ticket, Circuit 2', 'Aguas Calientes (Machu Picchu)'], ['Alhambra', 'Alhambra General with Nasrid Palaces', 'Granada'], ['Colosseum', 'Rome: Colosseum, Roman Forum, Palatine Hill Ticket w/ Audio App'], ['Roman Forum', 'Colosseum and Roman Forum guided tour'],
    ['Louvre Museum', 'Louvre', 'Paris'], ['Uffizi', 'Uffizi Gallery priority entry', 'Florence'], ['Prado Museum', 'Museo del Prado', 'Madrid'], ['Topkapi Palace', 'Topkapı Palace', 'Istanbul'], ['Halong Bay', 'Halong Bay day tour', 'Hanoi'], ["St. Peter's Basilica", 'St Peter’s Basilica dome'], ['Alhambra', 'Alhambra Granada tickets', 'Granada'], ['Machu Picchu', 'Machu Picchu ticket, Circuit 2', 'Machu Picchu'], ['Angkor Wat', 'Angkor Wat sunrise tour', 'Siem Reap'], ['Sunset at Uluru', 'Uluru sunset tour', 'Yulara'], ['Sunrise balloon ride', 'Morning balloon ride', 'Göreme']]) assert.ok(own(name, ticket, place), `${ticket} is for ${name}`);
  for (const [name, ticket, place] of [['Acropolis', 'Acropolis Museum', 'Athens'], ['Rome', 'Rome food tour'], ['Old Town', 'Old Town food tour', 'Tallinn'], ['Westminster Abbey', 'Westminster Cathedral', 'London'], ['Tower Bridge', 'Tower of London', 'London'], ['National Museum', 'National Gallery', 'London'], ['Blue Mosque', 'Mosque tour', 'Istanbul'], ['Lisbon Cathedral', 'Lisbon tram tour', 'Lisbon'], ['Walking tour', 'Food tour'],
    ['Petra', 'Petra by Night', 'Wadi Musa'], ['Colosseum', 'Colosseum by night'], ['Night market', 'Morning market tour'], ['Sunset cruise', 'Day cruise'], ['Halong Bay day cruise', 'Halong Bay sunset cruise', 'Hanoi'], ['Sunset game drive', 'Morning game drive']]) assert.ok(!own(name, ticket, place), `${ticket} is not ${name}`);
  // each to the one it fits best, its very name first
  assert.deepEqual([...ticketsOf(['Petra', 'Petra by Night'].map((n) => pick(n, 'activity')), [{ name: 'Petra by Night', place: 'Wadi Musa' }, { name: 'Petra 2-day pass', place: 'Wadi Musa' }])].map(([n, a]) => `${n}: ${a.name}`), ['Petra by Night: Petra by Night', 'Petra: Petra 2-day pass']);
  assert.deepEqual([...ticketsOf(['Acropolis Museum', 'Acropolis'].map((n) => pick(n, 'activity')), [{ name: 'Acropolis ticket', place: 'Athens' }, { name: 'Acropolis Museum entry', place: 'Athens' }])].map(([n, a]) => `${n}: ${a.name}`), ['Acropolis Museum: Acropolis Museum entry', 'Acropolis: Acropolis ticket']);
});

test('one ticket is one sight’s: the kept one before an idea, with the words around its name left out', () => {
  const kept = pick('Colosseum', 'activity'), idea = pick('Vatican Museums', 'activity', null, null, { status: undefined });
  const own = ticketsOf([idea, kept], [{ name: 'Skip the line: Colosseum tickets' }, { name: 'Vatican Museums entry' }, { name: 'Colosseum guided tour' }]);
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
  // a ticket of a trip that is over says nothing about this one: the library seen in 2023 is an idea again
  const coimbra = (start) => call('create_trip', { name: 'Coimbra', start, adults: 2, stops: [{ place: 'Coimbra', nights: 3, lat: 40.2056, lon: -8.4195 }] });
  await call('save_activity', { trip_id: (await coimbra('2023-05-02')).structuredContent.trip.id, place: 'Coimbra', name: 'Biblioteca Joanina ticket', date: '2023-05-03', booked: true });
  await coimbra(START);
  assert.ok(!(await call('save_local_picks', { place: 'Coimbra', picks: [{ ...pick('Biblioteca Joanina', 'other', 40.2073, -8.4263), status: undefined }] })).structuredContent.picks[0].status);
  // one ticket keeps one idea, the one it fits best
  await call('save_local_picks', { place: 'Rome', picks: [{ ...pick('Sistine Chapel', 'activity', 41.9029, 12.4545), status: undefined }] });
  await call('save_activity', { trip_id: id, place: 'Rome', name: 'Vatican Museums and Sistine Chapel tour', date: addDays(START, 1), booked: true });
  assert.deepEqual((await view()).picks.Rome.filter((p) => p.kind === 'activity' && p.status === 'keep').map((p) => p.name).sort(), ['Colosseum', 'Vatican Museums']);
  // the other way round: an idea saved after its ticket is no question any more
  await call('save_activity', { trip_id: id, place: 'Rome', name: 'Castel Sant’Angelo', date: addDays(START, 3), booked: true });
  await call('save_local_picks', { place: 'Rome', picks: [{ ...pick("Castel Sant'Angelo", 'activity', 41.9031, 12.4663), status: undefined }] });
  assert.equal((await view()).picks.Rome.find((p) => p.name.startsWith('Castel')).status, 'keep');
});

test('the reply says "all day" for a whole-day outing, also with a breakfast there before it', async () => {
  await call('create_trip', { name: 'Lisbon', start: START, adults: 2, stops: [{ place: 'Lisbon', nights: 3, lat: 38.7223, lon: -9.1393 }] });
  const said = (await call('save_local_picks', { place: 'Lisbon', picks: [trip('Sintra day trip', 38.7876, -9.3906), pick('Castle', 'other', 38.7139, -9.1335), pick('Cafe Saudade', 'food', 38.7877, -9.3905, { why: 'Breakfast before the palaces.' })] })).content[0].text;
  assert.match(said, /all day Cafe Saudade, Sintra day trip/);
});

test('a ticket they had first holds its day, and once it is changed to another one the sights found meanwhile stay', async () => {
  const id = (await call('create_trip', { name: 'Florence', start: START, adults: 2, stops: [{ place: 'Florence', nights: 4, lat: 43.7696, lon: 11.2558 }] })).structuredContent.trip.id;
  const ticket = (n, extra) => call('save_activity', { trip_id: id, place: 'Florence', name: 'Uffizi Gallery', date: addDays(START, n), booked: true, ...extra });
  await ticket(2, { time: '08:15' });
  await call('save_local_picks', { place: 'Florence', picks: [['Uffizi Gallery', 43.7678, 11.2553], ['Duomo', 43.7731, 11.256], ['Santa Croce', 43.7687, 11.2624], ['Palazzo Pitti', 43.7652, 11.25], ['Accademia', 43.7769, 11.2588]].map(([n, lat, lon]) => pick(n, 'activity', lat, lon)) });
  const days = async () => { const v = (await call('open_planner', { trip_id: id })).structuredContent; return { at: where(stopPlan(v, v.stops[0]).days), ticket: v.outings[0] }; };
  const first = await days();
  assert.equal(first.at['Uffizi Gallery'], `${addDays(START, 2)} morning`);
  await ticket(3);
  const then = await days();
  assert.deepEqual(then.at, { ...first.at, 'Uffizi Gallery': `${addDays(START, 3)} morning` });
  assert.deepEqual(then.ticket.was.map(({ date, slot }) => [date, slot]), [[addDays(START, 2), 'morning']]);
  assert.equal(then.ticket.found, first.ticket.found);
  // saved again with a price it is on the same day, and nothing more is noted
  await ticket(3, { price: 25, currency: 'EUR' });
  assert.equal((await days()).ticket.was.length, 1);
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
