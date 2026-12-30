// One list of what is still to settle, the most urgent first (ui/todo.js): the card's next step, the bookings screen and
// the assistant's "Still open" line all read it. A trip by car with no hotel is not "all set".
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { todoList, tripProgress } from '../ui/todo.js';
import { stopPlan } from '../ui/days.js';
import { stillOpen } from '../src/app.mjs';

const NOW = '2027-01-01';
const stay = (place, stop, checkin, nights, extra = {}) => ({ key: `${place}|${checkin}`, place, stop, checkin, checkout: `2027-03-${String(Number(checkin.slice(8)) + nights).padStart(2, '0')}`, nights, chosen: null, ...extra });
const leg = (mode, after, date, extra = {}) => ({ key: `${mode}|${after}|${date}`, mode, after, date, fromName: `S${after}`, toName: `S${after + 1}`, kind: 'ground', chosen: null, booked: false, ...extra });
const trip = (over = {}) => ({ trip: { start: '2027-03-01', end: '2027-03-09' }, stops: [{ place: 'Porto', nights: 3 }, { place: 'Lisbon', nights: 5 }], picks: {}, outings: [],
  legs: [leg('flight', -1, '2027-03-01', { kind: 'out' }), leg('train', 0, '2027-03-04'), leg('flight', 1, '2027-03-09', { kind: 'home' })],
  stays: [stay('Porto', 0, '2027-03-01', 3), stay('Lisbon', 1, '2027-03-04', 5)], ...over });
const SEEN = { Porto: [{ name: 'Ribeira', kind: 'view', status: 'keep' }], Lisbon: [{ name: 'Tram 28', kind: 'activity', status: 'keep' }], Paris: [{ name: 'Louvre', kind: 'activity', status: 'keep' }] };
const said = (v, now = NOW) => todoList(v, now).map((it) => `${it.picked ? 'book ' : ''}${it.what}:${it.leg?.key.split('|').slice(0, 2).join('') || it.stay?.place || it.activity?.name || ''}`);

test('flights first, then stop by stop what to see and where to stay, the rides between the stops last', () => {
  assert.deepEqual(said(trip()), ['leg:flight-1', 'leg:flight1', 'see:Porto', 'hotel:Porto', 'see:Lisbon', 'hotel:Lisbon', 'leg:train0']);
});

test('what is picked but not marked booked waits until everything is picked', () => {
  const v = trip({ picks: SEEN });
  v.legs[0].chosen = { summary: 'TP 571' }; v.legs[2].booked = true;
  v.stays[0].chosen = { name: 'Casa' }; v.stays[1].chosen = { name: 'Hotel', booked: true };
  assert.deepEqual(said(v), ['leg:train0', 'book leg:flight-1', 'book hotel:Porto']);
  v.legs[1].booked = true; v.legs[0].booked = true; v.stays[0].chosen.booked = true;
  assert.deepEqual(said(v), []);
});

test('a trip by own car: the drives never show, the hotel does', () => {
  const car = { selfDrive: true }, v = { trip: { start: '2027-03-01', end: '2027-03-05' }, stops: [{ nights: 0 }, { nights: 4 }, { nights: 0 }], picks: {}, outings: [],
    legs: [leg('transfer', 0, '2027-03-01', car), leg('transfer', 1, '2027-03-05', car)], stays: [stay('Paris', 1, '2027-03-01', 4)] };
  assert.deepEqual(said(v), ['see:Paris', 'hotel:Paris']);
  // the same trip by train: the ride there and back is as urgent as a flight
  v.legs = [leg('train', 0, '2027-03-01'), leg('train', 1, '2027-03-05')];
  assert.deepEqual(said(v), ['leg:train0', 'leg:train1', 'see:Paris', 'hotel:Paris']);
  // a walk and a drive picked for a leg need no booking either
  v.legs = [leg('transfer', 0, '2027-03-01', { chosen: { ride: 'drive' } }), leg('transfer', 1, '2027-03-05', { chosen: { ride: 'walk' } })];
  v.stays[0].chosen = { name: 'Hotel', booked: true };
  assert.deepEqual(said(v), ['see:Paris'], 'a hotel says nothing about what to see');
  v.picks = SEEN;
  assert.deepEqual(said(v), []);
});

test('they fly there but from where is not known: that comes first, before any place to stay', () => {
  const at = [{ place: 'Porto', nights: 3, iata: 'OPO' }, { place: 'Lisbon', nights: 5, iata: 'LIS' }];
  const v = trip({ stops: at, legs: [leg('train', 0, '2027-03-04')] });
  v.trip.there = 'fly';
  assert.deepEqual(said(v), ['from:', 'see:Porto', 'hotel:Porto', 'see:Lisbon', 'hotel:Lisbon', 'leg:train0']);
  assert.match(stillOpen(v, NOW), /^ Still open: where they fly from \(update_trip home_airport puts the flights there and back on the route\), hotel in Porto/);
  assert.deepEqual(said(v, '2027-03-02')[0], 'see:Porto', 'under way: they are there already');
  assert.doesNotMatch(stillOpen({ ...v, trip: { ...v.trip, undated: true } }, NOW), /fly from/, 'without dates no airport is asked for');
  // known, or not flying: nothing to ask
  assert.ok(!said({ ...v, trip: { ...v.trip, home: 'FRA' } }).includes('from:'));
  for (const there of ['car', null]) assert.ok(!said({ ...v, trip: { ...v.trip, there } }).includes('from:'), String(there));
  assert.ok(!said(trip({ trip: { ...v.trip } })).includes('from:'), 'the flights are on the list themselves');
  // by train the same, until the trains there and back are on the route, from a home town or a home airport's city
  const train = { ...v, trip: { ...v.trip, there: 'train' } };
  assert.equal(said(train)[0], 'from:');
  assert.match(stillOpen(train, NOW), /^ Still open: the town they start from \(update_trip with stops/);
  assert.ok(!said({ ...train, legs: [leg('train', -1, '2027-03-01', { way: 'there' })] }).includes('from:'));
  assert.ok(!said({ ...v, stops: [{ place: 'Munich', nights: 0, iata: 'MUC' }, ...at], legs: [leg('flight', 0, '2027-03-01', { way: 'there' })] }).includes('from:'), 'home is the first stop');
  // a route that ends at a stop with no nights still doesn't say how they get there
  assert.equal(said({ ...v, stops: [at[0], { ...at[1], nights: 0 }], legs: [leg('train', 0, '2027-03-04', { way: 'there' })] })[0], 'from:');
  assert.ok(!said({ ...v, stops: at.map(({ iata, ...x }) => x) }).includes('from:'), 'no airport on the route: it would add no flight');
});

test('what to see is asked before a hotel only while there is no answer', () => {
  const see = (picks, nights = 4) => said({ ...trip(), legs: [], stays: [stay('Porto', 0, '2027-03-01', nights)], picks: { Porto: picks } });
  assert.deepEqual(see([{ name: 'Ribeira', kind: 'view' }]), ['see:Porto', 'hotel:Porto']);
  assert.deepEqual(see([{ name: 'Ribeira', kind: 'view', status: 'keep' }]), ['hotel:Porto']);
  assert.deepEqual(see([{ name: 'Ribeira', kind: 'view', status: 'skip' }]), ['hotel:Porto']);
  assert.deepEqual(see([{ name: 'Tasca', kind: 'food', status: 'keep' }]), ['see:Porto', 'hotel:Porto'], 'food is not a sight');
  assert.deepEqual(see([], 1), ['hotel:Porto'], 'one night on the way needs a bed');
});

test('tickets: tours saved on the trip and kept picks with a booking page, once each, after what is still to choose', () => {
  const v = trip({ stays: [stay('Porto', 0, '2027-03-01', 3, { chosen: { name: 'Casa', booked: true } }), stay('Lisbon', 1, '2027-03-04', 5, { chosen: { name: 'H', booked: true } })],
    outings: [{ name: 'Douro cruise', place: 'Porto', date: '2027-03-02', link: 'https://example.com/d' }, { name: 'Free walk', place: 'Porto', date: '2027-03-02', price: 0 }, { name: 'Port tasting', place: 'Porto', price: 20, booked: true }],
    picks: { Porto: [{ name: 'douro cruise', kind: 'activity', status: 'keep', book_url: 'https://example.com/d' }], Lisbon: [{ name: 'Sintra day', kind: 'activity', status: 'keep', book_url: 'https://example.com/s' }, { name: 'Tram 28', kind: 'activity', status: 'keep' }, { name: 'Surf', kind: 'activity', book_url: 'https://example.com/x' }] } });
  v.legs = [v.legs[1]];
  assert.deepEqual(said(v), ['leg:train0', 'ticket:Douro cruise', 'ticket:Sintra day']);
  // a table to reserve is no ticket, and a tour whose day is past is over
  v.picks.Lisbon = [{ name: 'Tasca', kind: 'food', status: 'keep', book_url: 'https://example.com/t' }, { name: 'Sintra day', kind: 'activity', status: 'keep', book_url: 'https://example.com/s', date: '2027-03-05' }];
  assert.deepEqual(said(v, '2027-03-06'), []);
});

test('at a place visited twice a tour without a day belongs to the visit still ahead', () => {
  const booked = { chosen: { name: 'H', booked: true } };
  const v = trip({ legs: [], stays: [stay('Porto', 0, '2027-03-01', 2, booked), stay('Lisbon', 1, '2027-03-03', 3, booked), stay('Porto', 2, '2027-03-06', 3, booked)], outings: [{ name: 'Cruise', place: 'Porto', price: 20 }], picks: SEEN });
  const at = (now) => todoList(v, now).map((it) => [it.activity.name, it.stop, it.date]);
  assert.deepEqual(at(NOW), [['Cruise', 0, '2027-03-01']]);
  assert.deepEqual(at('2027-03-04'), [['Cruise', 2, '2027-03-06']]);
});

test('a ticket shows the day the plan of its stop has it on, or no day, never just the day they arrive', () => {
  const booked = { chosen: { name: 'H', booked: true } }, at = (place, index, arrive, depart, nights) => ({ place, index, arrive, depart, nights });
  const sky = { name: 'Shibuya Sky', kind: 'other', status: 'keep', book_url: 'https://example.com/sky' };
  const more = ['Senso-ji', 'Meiji Shrine', 'Ueno Park', 'Yanaka'].map((name) => ({ name, kind: 'other', status: 'keep' }));
  const v = trip({ legs: [], stops: [at('Tokyo', 0, '2027-03-01', '2027-03-05', 4)], stays: [stay('Tokyo', 0, '2027-03-01', 4, booked)], picks: { Tokyo: [...more, sky] },
    outings: [{ name: 'Sumo', place: 'Tokyo', price: 40, link: 'https://example.com/sumo' }, { name: 'Tea', place: 'Tokyo', price: 9, date: '2027-03-03' }] });
  v.trip.end = '2027-03-05';
  const plan = stopPlan(v, v.stops[0]).days.find((d) => Object.values(d.slots).flat().some((p) => p.name === 'Shibuya Sky')).date;
  assert.notEqual(plan, '2027-03-01', 'the plan has it on a later day than the arrival');
  const on = (now) => Object.fromEntries(todoList(v, now).map((it) => [it.activity.name, it.on]));
  assert.deepEqual(on(NOW), { Sumo: null, Tea: '2027-03-03', 'Shibuya Sky': plan });
  sky.date = '2027-03-04';
  assert.equal(on(NOW)['Shibuya Sky'], '2027-03-04', 'their own day');
  // Under way: a planned day already past is no day to book for; one they chose is over with its day
  delete sky.date;
  assert.equal(on('2027-03-05')['Shibuya Sky'], undefined, 'on the day they leave the stay is over');
  v.stays[0].checkout = v.stops[0].depart = v.trip.end = '2027-03-07'; v.stops[0].nights = v.stays[0].nights = 6;
  const day = stopPlan(v, v.stops[0]).days.find((d) => Object.values(d.slots).flat().some((p) => p.name === 'Shibuya Sky')).date;
  assert.equal(on('2027-03-06')['Shibuya Sky'], day >= '2027-03-06' ? day : null);
});

test('from three days before the start the list goes by date, and what is over is gone', () => {
  assert.deepEqual(said(trip(), '2027-02-27').slice(0, 5), ['leg:flight-1', 'see:Porto', 'hotel:Porto', 'see:Lisbon', 'hotel:Lisbon']);
  assert.deepEqual(said(trip(), '2027-03-04'), ['see:Lisbon', 'hotel:Lisbon', 'leg:train0', 'leg:flight1'], 'Porto is left today: its hotel is past');
  assert.deepEqual(said(trip(), '2027-03-09'), ['leg:flight1'], 'the last day has only the flight home');
  assert.deepEqual(said(trip(), '2027-03-06'), ['see:Lisbon', 'hotel:Lisbon', 'leg:flight1']);
  assert.deepEqual(said(trip(), '2027-04-01'), []);
});

test('under way, a hotel picked and never marked booked does not stand in front of what is open', () => {
  const v = trip({ picks: { Porto: SEEN.Porto } });
  v.legs[0].chosen = { summary: 'TP 571' }; v.stays[0].chosen = { name: 'Casa' };
  assert.deepEqual(said(v, '2027-02-28'), ['see:Lisbon', 'hotel:Lisbon', 'leg:train0', 'leg:flight1', 'book leg:flight-1', 'book hotel:Porto']);
  assert.deepEqual(said(v, '2027-03-02'), ['see:Lisbon', 'hotel:Lisbon', 'leg:train0', 'leg:flight1'], 'they sleep there already');
});

test('both flights of a return fare are one entry', () => {
  const v = trip({ stays: [] });
  v.legs[0].chosen = { part: 'out' }; v.legs[2].chosen = { part: 'return' }; v.legs[1].booked = true;
  assert.deepEqual(said(v), ['book leg:flight-1']);
  assert.match(stillOpen(v, NOW), /worth one mention: return flights S-1 → S0 on 2027-03-01\.$/);
  v.legs[0].booked = true;
  assert.deepEqual(said(v), ['book leg:flight1'], 'the way home shows on its own when only that is left');
});

test('a hotel lost to moved dates needs another one first; the sights are asked for only where nobody has answered yet', () => {
  const moved = (picks) => trip({ legs: [], picks, stays: [stay('Porto', 0, '2027-03-01', 3, { stale: { name: 'Casa' } }), stay('Lisbon', 1, '2027-03-04', 5, { stale: { name: 'H' } })] });
  assert.deepEqual(said(moved(SEEN)), ['hotel:Porto', 'hotel:Lisbon']);
  const v = moved({}), n = () => { const p = tripProgress(v, NOW); return [p.open, `${p.stays.done}/${p.stays.all}`, `${p.see.done}/${p.see.all}`]; };
  assert.deepEqual(said(v), ['hotel:Porto', 'see:Porto', 'hotel:Lisbon', 'see:Lisbon']);
  assert.deepEqual(n(), [4, '0/2', '0/2']);
  v.stays[0].stale = null; v.stays[0].chosen = { name: 'Casa' };
  assert.deepEqual(n(), [3, '1/2', '0/2'], 'one settled is one less, and no other number falls with it');
});

test('a trip without dates: something to see, then the dates, then the other stops', () => {
  const v = trip();
  v.trip.undated = true;
  assert.deepEqual(said(v), ['see:Porto', 'dates:', 'see:Lisbon']);
  v.picks = { Porto: [{ name: 'Ribeira', kind: 'view', status: 'keep' }] };
  assert.deepEqual(said(v), ['dates:', 'see:Lisbon']);
});

test('the assistant hears the same order, and what is picked but not marked booked once nothing else is open', () => {
  assert.match(stillOpen(trip(), NOW), /Still open: flight S-1 → S0 on 2027-03-01, flight S1 → S2 on 2027-03-09, hotel in Porto, hotel in Lisbon, train S0 → S1 on 2027-03-04 \(most urgent first\)\./);
  const v = trip();
  for (const l of v.legs) l.chosen = { summary: 'x' };
  v.stays[0].chosen = { name: 'Casa' }; v.stays[1].chosen = { name: 'Hotel', booked: true };
  const tail = 'every leg and stay has a choice; picked but not marked booked yet, worth one mention: flight S-1 → S0 on 2027-03-01, hotel in Porto, train S0 → S1 on 2027-03-04, flight S1 → S2 on 2027-03-09.';
  assert.equal(stillOpen(v, NOW), ` Still open: only what to see in Porto and Lisbon, where nothing is picked yet; ${tail}`, 'what the planner still counts, the assistant hears too');
  v.picks = SEEN;
  assert.equal(stillOpen(v, NOW), ` Still open: nothing, ${tail}`);
  // beside a leg that is open, and only for the stops whose hotel is settled: the others' sights come with their hotel
  const w = trip({ stays: [stay('Porto', 0, '2027-03-01', 3, { chosen: { name: 'Casa' } }), stay('Lisbon', 1, '2027-03-04', 5)] });
  assert.match(stillOpen(w, NOW), /hotel in Lisbon, train S0 → S1 on 2027-03-04 \(most urgent first\)\..* Nothing to see is picked yet in Porto\./);
});

test('on a long route each kind is named, so the ferries are not lost behind the hotels', () => {
  const day = (n) => `2027-03-${String(n).padStart(2, '0')}`, isles = ['Naxos', 'Paros', 'Milos', 'Ios', 'Syros'];
  const v = trip({ legs: [leg('flight', -1, day(1), { kind: 'out' }), ...[0, 1, 2, 3].map((i) => leg('ferry', i, day(3 + i * 2))), leg('flight', 4, day(11), { kind: 'home' })], stays: isles.map((p, i) => stay(p, i, day(1 + i * 2), 2)) });
  assert.match(stillOpen(v, NOW), /Still open: flight [^,]+, flight [^,]+, hotels in Naxos, Paros, Milos and 2 more, ferry S0 → S1 on 2027-03-03, ferry [^,]+, ferry [^,]+ and 1 more \(most urgent first\)\./);
});

test('the header counts from the list: chosen is settled for every kind, booked is the tail, and a trip that is over has neither', () => {
  const n = (v, now = NOW) => { const p = tripProgress(v, now), list = todoList(v, now); assert.equal(p.open + p.book, list.length); return [p.open, p.book, Math.round(p.share * 100), ...['flights', 'rides', 'stays', 'see'].map((k) => `${p[k].done}/${p[k].all}`)]; };
  const v = trip();
  assert.deepEqual(n(v), [7, 0, 0, '0/2', '0/1', '0/2', '0/2']);
  v.legs[1].chosen = { ride: 'train', summary: 'CP' };
  assert.deepEqual(n(v), [6, 1, 14, '0/2', '1/1', '0/2', '0/2'], 'a ride counts once chosen, as a flight does');
  for (const l of v.legs) l.chosen = { summary: 'x' };
  for (const st of v.stays) st.chosen = { name: 'H', booked: true };
  assert.deepEqual(said(v), ['see:Porto', 'see:Lisbon', 'book leg:flight-1', 'book leg:train0', 'book leg:flight1'], 'hotels booked first: what to see is still asked');
  assert.deepEqual(n(v), [2, 3, 71, '2/2', '1/1', '2/2', '0/2']);
  v.picks = SEEN;
  assert.deepEqual(n(v), [0, 3, 100, '2/2', '1/1', '2/2', '2/2']);
  assert.deepEqual(said(trip(), '2027-03-10'), [], 'over from the day after its last day');
  // a tour saved there is something to see; without dates only the dates and what to see can be settled
  assert.ok(!said(trip({ outings: [{ name: 'Cruise', place: 'Porto', booked: true }] })).includes('see:Porto'));
  const u = trip(); u.trip.undated = true;
  assert.deepEqual(n(u), [3, 0, 0, '0/0', '0/0', '0/0', '0/2']);
});
