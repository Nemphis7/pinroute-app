// The plan for a stay: kept picks spread over its days, each where its kind suits, and a pick the traveller put on a
// day staying there.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { planDays, stopPlan, thingsOn, movedPick, typedTime, SLOTS } from '../ui/days.js';

const stop = { arrive: '2027-06-19', depart: '2027-06-22', nights: 3 };
const pick = (name, kind, extra = {}) => ({ name, kind, why: 'x', source_url: 'https://example.com', status: 'keep', ...extra });
const where = (days) => Object.fromEntries(days.flatMap((d) => ['morning', 'afternoon', 'evening'].flatMap((s) => d.slots[s].map((p) => [p.name, `${d.date} ${s}`]))));
// Put on another day by the traveller, as the store and the planner keep it
const moved = (p, date, slot) => movedPick({ ...p, date, slot }, p, '2027-01-02');

test('a time of day is read the way people type it; what could be two times, or none, is not guessed', () => {
  for (const [t, want] of [['14:30', '14:30'], ['2:30 PM', '14:30'], ['2:30pm', '14:30'], ['2.30 p.m.', '14:30'], ['2:30 p. m.', '14:30'], ['9am', '09:00'], ['9 AM', '09:00'], ['9:00', '09:00'], ['9.30', '09:30'], ['14.30', '14:30'], ['14h30', '14:30'],
    ['1430', '14:30'], ['930', '09:30'], ['12:30 am', '00:30'], ['12 pm', '12:00'], ['00:15', '00:15'], ['14:30 PM', '14:30'], [' 8:05 ', '08:05']]) assert.equal(typedTime(t), want, t);
  for (const t of ['', null, undefined, '9', '14', '25:99', '24:00', '9:60', '0:30 pm', '14:30 am', 'evening', '9-10', '14:30–16:00', '2:3 PM', '12345']) assert.equal(typedTime(t), null, String(t));
});

test('a day per date of the stay: the arrival from the afternoon, the leaving day a morning', () => {
  const days = planDays(stop, [], { next: 'Favignana' });
  assert.deepEqual(days.map((d) => [d.date, d.open.join(','), d.tag]), [
    ['2027-06-19', 'afternoon,evening', 'Arrive'], ['2027-06-20', 'morning,afternoon,evening', null],
    ['2027-06-21', 'morning,afternoon,evening', null], ['2027-06-22', 'morning', 'Leave for Favignana']]);
  assert.equal(planDays({ ...stop, nights: 0 }, []), null, 'no plan for a stop passed through');
});

test('only kept picks, each where its kind suits, two dinners never on one day', () => {
  const days = planDays(stop, [
    pick('Calvino', 'food'), pick('Salt pans', 'activity'), pick('Cantina', 'food'), pick('San Giuliano', 'beach'),
    pick('Aperitivo', 'drink'), pick('Skipped one', 'food', { status: 'skip' }), pick('Undecided', 'view', { status: undefined }), pick('Hotel', 'stay')]);
  const w = where(days);
  assert.deepEqual(Object.keys(w).sort(), ['Aperitivo', 'Calvino', 'Cantina', 'Salt pans', 'San Giuliano']);
  assert.match(w.Calvino, /evening$/); assert.match(w.Cantina, /evening$/); assert.match(w['Salt pans'], /morning$/);
  assert.match(w['San Giuliano'], /afternoon$/); assert.match(w.Aperitivo, /evening$/);
  assert.notEqual(w.Calvino.slice(0, 10), w.Cantina.slice(0, 10));
  assert.deepEqual(where(planDays(stop, [pick('Calvino', 'food'), pick('Salt pans', 'activity'), pick('Cantina', 'food'), pick('San Giuliano', 'beach'), pick('Aperitivo', 'drink')])), w, 'the same picks land the same way');
});

test('a pick the traveller put on a day stays there; a day outside the stay is ignored', () => {
  const w = where(planDays(stop, [pick('Calvino', 'food', { date: '2027-06-21', slot: 'afternoon' }), pick('Erice', 'view', { date: '2027-06-20' }), pick('Old', 'food', { date: '2026-01-01' })]));
  assert.equal(w.Calvino, '2027-06-21 afternoon');
  assert.equal(w.Erice, '2027-06-20 afternoon', 'its day kept, the part of the day its kind suits');
  assert.ok(w.Old && !w.Old.startsWith('2026'));
});

test('a late landing leaves no afternoon on the arrival day, an early flight out no afternoon on the leaving day', () => {
  const days = planDays(stop, [], { arriveAt: '18:00', leaveAt: '18:55' });
  assert.deepEqual(days[0].open, ['evening']);
  assert.match(days[0].tag, /lands 18:00/);
  assert.deepEqual(days[3].open, ['morning', 'afternoon']);
  assert.match(days[3].tag, /flight 18:55/);
  const early = planDays(stop, [], { leaveAt: '08:30' });
  assert.deepEqual(early[3].open, []);
});

test('a train in and out leaves more of the arrival and leaving days than a flight', () => {
  const days = planDays(stop, [], { arriveAt: '13:00', arriveBy: 'ground', leaveAt: '16:00', leaveBy: 'ground' });
  assert.ok(days[0].open.includes('afternoon'));
  assert.deepEqual(days[3].open, ['morning', 'afternoon']);
});

test('a day trip takes a whole free day, and a booked ticket for the same outing is its one plan', () => {
  const trip = pick('Sintra day trip', 'activity', { day_trip: true, area: 'Sintra' });
  const days = planDays(stop, [trip], {});
  const day = days.find((d) => d.slots.morning.some((p) => p.name === trip.name));
  assert.ok(day.i > 0 && day.i < 3);
  assert.equal(day.slots.morning[0].wholeDay, true);
  assert.equal(day.slots.afternoon.length, 0);
  const booked = [{ name: 'Sintra Palaces Tickets', place: 'Lisbon', date: '2027-06-21', time: '10:00' }];
  const one = planDays(stop, [trip], { fixed: booked });
  const all = one.flatMap((d) => ['morning', 'afternoon', 'evening'].flatMap((s) => d.slots[s]));
  assert.equal(all.length, 1);
  assert.deepEqual(all[0].covers, ['Sintra day trip']);
  // A name with an ø, in the pick, the ticket or both
  for (const [kept, ticket] of [['Røros day trip', 'Røros by train'], ['Røros day trip', 'Roros by train'], ['Roros day trip', 'Røros by train']]) {
    const plan = planDays({ ...stop, place: 'Trondheim' }, [pick(kept, 'activity', { day_trip: true })], { fixed: [{ name: ticket, place: 'Trondheim', date: '2027-06-21', time: '10:00' }] });
    assert.deepEqual(plan.flatMap((d) => ['morning', 'afternoon', 'evening'].flatMap((s) => d.slots[s])).map((p) => p.name), [ticket], `${kept} is ${ticket}`);
  }
});

test('a pick pinned to a day with nothing open still lands somewhere', () => {
  const days = planDays(stop, [pick('Dinner', 'food', { date: '2027-06-19' }), pick('Brunch', 'food', { date: '2027-06-22' })], { arriveAt: '21:30', leaveAt: '08:30' });
  assert.equal(days[0].slots.evening.length + days[3].slots.morning.length, 2);
});

test('a day trip does not swallow a ticket that only shares the stop\'s name, and a pinned one stays a whole day', () => {
  const s = { ...stop, place: 'Lisbon' };
  const trip = pick('Day trip to Sintra from Lisbon', 'activity', { day_trip: true });
  const days = planDays(s, [trip], { fixed: [{ name: 'Lisbon Oceanarium entry', place: 'Lisbon', date: '2027-06-20', time: '10:00' }] });
  assert.ok(Object.values(where(days)).length === 2, 'both the ticket and the day trip are in the plan');
  const pinned = planDays(s, [{ ...trip, date: '2027-06-21', slot: 'morning' }, pick('Dinner', 'food')], {});
  const day = pinned[2];
  assert.equal(day.slots.morning[0].wholeDay, true);
  assert.equal(day.slots.afternoon.length, 0);
});

test('timesOf reads flight pairs and a lone clock time, not durations or prices', async () => {
  const { timesOf } = await import('../ui/days.js');
  assert.deepEqual(timesOf('TAP TP 555, 17:30 MUC → 20:15 LIS'), { dep: '17:30', arr: '20:15' });
  assert.deepEqual(timesOf('Train departs 09:05'), { dep: '09:05', arr: null });
  assert.equal(timesOf('Ferry, about 2:30 h, from EUR 19.50'), null);
});

test('a suggestion is never folded into a booked ticket: only a kept day trip is the ticket\'s outing', () => {
  const stop = { place: 'Lisbon', nights: 3, arrive: '2027-05-01', depart: '2027-05-04' };
  const fixed = [{ name: 'Sintra and Pena Palace tour', place: 'Lisbon', date: '2027-05-02', time: '09:00' }];
  const days = planDays(stop, [{ name: 'Sintra day trip', kind: 'activity', status: 'keep', suggested: true }], { fixed });
  const items = days.flatMap((d) => SLOTS.flatMap((s) => d.slots[s]));
  assert.equal(items.filter((p) => p.suggested).length, 1);
  assert.ok(!items.find((p) => p.fixed).covers);
});

// Lisbon: Belém in the west, the castle in the middle, Parque das Nações in the north-east
const at = (lat, lon) => ({ lat, lon });
const lisbon = () => [
  pick('Jerónimos', 'activity', at(38.6979, -9.2068)), pick('Castle', 'activity', at(38.7139, -9.1335)), pick('Oceanário', 'activity', at(38.7635, -9.0937)),
  pick('Belém Tower', 'activity', at(38.6916, -9.2160)), pick('Miradouro da Graça', 'view', at(38.7166, -9.1316)), pick('Pavilhão', 'activity', at(38.7667, -9.0945))];
const dayOf = (w, name) => w[name].slice(0, 10);

test('in a spread-out city, sights a short walk apart share a day and far ones do not', () => {
  const w = where(planDays({ arrive: '2027-06-19', depart: '2027-06-23', nights: 4 }, lisbon()));
  assert.equal(dayOf(w, 'Belém Tower'), dayOf(w, 'Jerónimos'));
  assert.equal(dayOf(w, 'Pavilhão'), dayOf(w, 'Oceanário'));
  assert.equal(dayOf(w, 'Miradouro da Graça'), dayOf(w, 'Castle'));
  assert.notEqual(dayOf(w, 'Castle'), dayOf(w, 'Jerónimos'));
  assert.notEqual(dayOf(w, 'Oceanário'), dayOf(w, 'Jerónimos'));
});

test('a plan the traveller puts on a day goes there, and the sights near it stay where they were', () => {
  const s4 = { arrive: '2027-06-19', depart: '2027-06-23', nights: 4 }, before = where(planDays(s4, lisbon()));
  const w = where(planDays(s4, lisbon().map((p) => (p.name === 'Oceanário' ? moved(p, '2027-06-20', 'morning') : p))));
  assert.deepEqual(w, { ...before, 'Oceanário': '2027-06-20 morning' });
});

// A place to eat goes with the sight next to it, so only the sights are compared
const sightsOf = (w) => Object.fromEntries(Object.entries(w).filter(([name]) => !['Tasca', 'Sunset bar', 'Far dinner'].includes(name)));
test('in a small town, where every plan is close, the sights spread just as without places', () => {
  const town = [pick('Church', 'activity', at(37.8, -8.79)), pick('Castle walls', 'activity', at(37.801, -8.791)), pick('Beach', 'beach', at(37.803, -8.795)),
    pick('Market', 'shop', at(37.799, -8.788)), pick('Tasca', 'food', at(37.8, -8.792)), pick('Sunset bar', 'drink', at(37.802, -8.796))];
  const bare = town.map(({ lat, lon, ...p }) => p);
  assert.deepEqual(sightsOf(where(planDays(stop, town))), sightsOf(where(planDays(stop, bare))));
});

test('two dinners near each other, with no sight by them, still go on different evenings', () => {
  const w = where(planDays(stop, [pick('Castle', 'activity', at(38.7139, -9.1335)), pick('Belém Tower', 'activity', at(38.6916, -9.2160)),
    pick('Tasca', 'food', at(38.7480, -9.1300)), pick('Taberna', 'food', at(38.7485, -9.1310))]));
  assert.notEqual(dayOf(w, 'Tasca'), dayOf(w, 'Taberna'));
});

test('one far day trip does not make a small town count as spread out', () => {
  const s4 = { arrive: '2027-06-19', depart: '2027-06-23', nights: 4 };
  const town = [pick('Church', 'activity', at(37.8, -8.79)), pick('Walls', 'activity', at(37.801, -8.791)), pick('Viewpoint', 'view', at(37.802, -8.789)),
    pick('Beach', 'beach', at(37.803, -8.795)), pick('Market', 'shop', at(37.799, -8.788)), pick('Park', 'other', at(37.8005, -8.7925)), pick('Tasca', 'food', at(37.8, -8.792))];
  const trip = pick('Sintra day trip', 'activity', { day_trip: true, ...at(38.7876, -9.3906) });
  const bare = (ps) => ps.map(({ lat, lon, ...p }) => p);
  assert.deepEqual(sightsOf(where(planDays(s4, [...town, trip]))), sightsOf(where(planDays(s4, bare([...town, trip])))));
  const pinnedFar = { ...pick('Far dinner', 'food', at(38.0, -8.5)), date: '2027-06-21', slot: 'evening' };
  assert.deepEqual(sightsOf(where(planDays(s4, [...town, pinnedFar]))), sightsOf(where(planDays(s4, bare([...town, pinnedFar])))));
});

test('a nearby sight is not put in a part of the day its kind does not suit', () => {
  // The arrival day has only an afternoon and an evening; the afternoon holds a sight near the Castle
  const w = where(planDays({ arrive: '2027-06-19', depart: '2027-06-23', nights: 4 }, [
    { ...pick('Castle', 'activity', at(38.7139, -9.1335)), date: '2027-06-19', slot: 'afternoon' },
    pick('Jerónimos', 'activity', at(38.6979, -9.2068)), pick('Oceanário', 'activity', at(38.7635, -9.0937)),
    pick('Sé', 'activity', at(38.7098, -9.1334))]));
  assert.doesNotMatch(w['Sé'], /evening$/);
});

test('plans put on late days leave the others on their days', () => {
  const s5 = { arrive: '2027-06-19', depart: '2027-06-24', nights: 5 };
  const picks = [pick('Oceanário', 'activity', at(38.7635, -9.0937)), pick('Jerónimos', 'activity', at(38.6979, -9.2068)), pick('Castle', 'activity', at(38.7139, -9.1335)), pick('Pavilhão', 'activity', at(38.7667, -9.0945))];
  const before = where(planDays(s5, picks)), hand = { 'Oceanário': '2027-06-22', 'Jerónimos': '2027-06-23' };
  const w = where(planDays(s5, picks.map((p) => (hand[p.name] ? moved(p, hand[p.name], 'morning') : p))));
  assert.deepEqual(w, { ...before, 'Oceanário': '2027-06-22 morning', 'Jerónimos': '2027-06-23 morning' });
});

test('a booked ticket with a place is an anchor too, and picks without a place are placed as before', () => {
  const fixed = [{ name: 'Oceanário tickets', place: 'Lisbon', date: '2027-06-21', time: '10:00', ...at(38.7635, -9.0937) }];
  const picks = [pick('Jerónimos', 'activity', at(38.6979, -9.2068)), pick('Castle', 'activity', at(38.7139, -9.1335)),
    pick('Pavilhão', 'activity', at(38.7667, -9.0945)), pick('Fado night', 'drink'), pick('Bakery', 'food')];
  const w = where(planDays({ arrive: '2027-06-19', depart: '2027-06-23', nights: 4 }, picks, { fixed }));
  assert.equal(dayOf(w, 'Pavilhão'), '2027-06-21');
  assert.ok(w['Fado night'] && w.Bakery);
});

test('at a relaxed pace suggestions stop at two things a day, one on the days of arriving and leaving; what they kept is all in', () => {
  const ideas = Array.from({ length: 12 }, (_, i) => pick(`Sight ${i}`, i % 2 ? 'view' : 'activity', { suggested: true }));
  const counts = (days) => days.map(thingsOn);
  assert.ok(Math.max(...counts(planDays(stop, ideas))) > 2, 'without a pace every idea is in');
  assert.deepEqual(counts(planDays(stop, ideas, { relaxed: true })), [1, 2, 2, 1]);
  // a trip without dates has whole first and last days
  assert.deepEqual(counts(planDays(stop, ideas, { relaxed: true, wholeFirst: true, wholeLast: true })), [2, 2, 2, 2]);
  // kept ones come first and are never left out, however many; dinner does not count
  const kept = Array.from({ length: 9 }, (_, i) => pick(`Kept ${i}`, 'activity', { date: '2027-06-20' }));
  const days = planDays(stop, [...ideas, ...kept, pick('Calvino', 'food', { date: '2027-06-21' })], { relaxed: true });
  assert.deepEqual(counts(days), [1, 9, 2, 1]);
  assert.ok(SLOTS.every((s) => days[1].slots[s].every((p) => !p.suggested)));
  assert.ok(where(days).Calvino);
});

test('at a relaxed pace an idea with a day is left out once that day is full, and a day trip fills a day of its own', () => {
  const on = (name, slot) => pick(name, 'activity', { date: '2027-06-20', slot, suggested: true });
  const w = where(planDays(stop, [on('One', 'morning'), on('Two', 'afternoon'), on('Three', 'evening'), pick('Day trip to Erice', 'activity', { suggested: true }), pick('Four', 'activity', { suggested: true })], { relaxed: true }));
  assert.deepEqual([w.One, w.Two, w.Three], ['2027-06-20 morning', '2027-06-20 afternoon', undefined]);
  assert.equal(w['Day trip to Erice'], '2027-06-21 morning');
  assert.match(w.Four, /^2027-06-(19|22)/, 'not next to the day trip');
});

test('the stop says which ideas the relaxed pace left out of the days', () => {
  const x = { index: 0, place: 'Trapani', ...stop }, picks = { Trapani: Array.from({ length: 8 }, (_, i) => ({ ...pick(`Sight ${i}`, 'activity'), status: undefined })) };
  const at = (pace) => stopPlan({ trip: { pace }, stops: [x], picks }, x);
  for (const pace of [null, 'packed']) assert.deepEqual([at(pace).open.length, at(pace).left.length], [8, 0]);
  assert.deepEqual([at('relaxed').open.length, at('relaxed').left.map((p) => p.name)], [6, ['Sight 6', 'Sight 7']]);
  // a stop passed through has no days, so nothing is left out of them
  const pass = { ...x, nights: 0 }, none = stopPlan({ trip: { pace: 'relaxed' }, stops: [pass], picks }, pass);
  assert.deepEqual([none.days, none.open.length, none.left.length], [null, 8, 0]);
});
