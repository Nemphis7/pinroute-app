// One list of what is still to settle, the most urgent first (ui/todo.js): the card's next step, the bookings screen and
// the assistant's "Still open" line all read it. A trip by car with no hotel is not "all set".
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { todoList } from '../ui/todo.js';
import { stillOpen } from '../src/app.mjs';

const NOW = '2027-01-01';
const stay = (place, stop, checkin, nights, extra = {}) => ({ key: `${place}|${checkin}`, place, stop, checkin, checkout: `2027-03-${String(Number(checkin.slice(8)) + nights).padStart(2, '0')}`, nights, chosen: null, ...extra });
const leg = (mode, after, date, extra = {}) => ({ key: `${mode}|${after}|${date}`, mode, after, date, fromName: `S${after}`, toName: `S${after + 1}`, kind: 'ground', chosen: null, booked: false, ...extra });
const trip = (over = {}) => ({ trip: { start: '2027-03-01', end: '2027-03-09' }, stops: [{ place: 'Porto', nights: 3 }, { place: 'Lisbon', nights: 5 }], picks: {}, outings: [],
  legs: [leg('flight', -1, '2027-03-01', { kind: 'out' }), leg('train', 0, '2027-03-04'), leg('flight', 1, '2027-03-09', { kind: 'home' })],
  stays: [stay('Porto', 0, '2027-03-01', 3), stay('Lisbon', 1, '2027-03-04', 5)], ...over });
const said = (v, now = NOW) => todoList(v, now).map((it) => `${it.picked ? 'book ' : ''}${it.what}:${it.leg?.key.split('|').slice(0, 2).join('') || it.stay?.place || it.activity?.name || ''}`);

test('flights first, then stop by stop what to see and where to stay, the rides between the stops last', () => {
  assert.deepEqual(said(trip()), ['leg:flight-1', 'leg:flight1', 'see:Porto', 'hotel:Porto', 'see:Lisbon', 'hotel:Lisbon', 'leg:train0']);
});

test('what is picked but not marked booked waits until everything is picked', () => {
  const v = trip();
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
  assert.deepEqual(said(v), []);
});

test('what to see is asked before a hotel only while there is no answer', () => {
  const see = (picks, nights = 4) => said({ ...trip(), legs: [], stays: [stay('Porto', 0, '2027-03-01', nights)], picks: { Porto: picks } });
  assert.deepEqual(see([{ name: 'Ribeira', kind: 'view' }]), ['see:Porto', 'hotel:Porto']);
  assert.deepEqual(see([{ name: 'Ribeira', kind: 'view', status: 'keep' }]), ['hotel:Porto']);
  assert.deepEqual(see([{ name: 'Ribeira', kind: 'view', status: 'skip' }]), ['hotel:Porto']);
  assert.deepEqual(see([{ name: 'Tasca', kind: 'food', status: 'keep' }]), ['see:Porto', 'hotel:Porto'], 'food is not a sight');
  assert.deepEqual(see([], 1), ['hotel:Porto'], 'one night on the way needs a bed');
});

test('tickets: tours saved on the trip and kept picks with a booking page, once each, before the rides', () => {
  const v = trip({ stays: [stay('Porto', 0, '2027-03-01', 3, { chosen: { name: 'Casa', booked: true } }), stay('Lisbon', 1, '2027-03-04', 5, { chosen: { name: 'H', booked: true } })],
    outings: [{ name: 'Douro cruise', place: 'Porto', date: '2027-03-02', link: 'https://example.com/d' }, { name: 'Free walk', place: 'Porto', date: '2027-03-02', price: 0 }, { name: 'Port tasting', place: 'Porto', price: 20, booked: true }],
    picks: { Porto: [{ name: 'douro cruise', kind: 'activity', status: 'keep', book_url: 'https://example.com/d' }], Lisbon: [{ name: 'Sintra day', kind: 'activity', status: 'keep', book_url: 'https://example.com/s' }, { name: 'Tram 28', kind: 'activity', status: 'keep' }, { name: 'Surf', kind: 'activity', book_url: 'https://example.com/x' }] } });
  v.legs = [v.legs[1]];
  assert.deepEqual(said(v), ['ticket:Douro cruise', 'ticket:Sintra day', 'leg:train0']);
});

test('from three days before the start the list goes by date, and what is over is gone', () => {
  assert.deepEqual(said(trip(), '2027-02-27').slice(0, 5), ['leg:flight-1', 'see:Porto', 'hotel:Porto', 'see:Lisbon', 'hotel:Lisbon']);
  assert.deepEqual(said(trip(), '2027-03-04'), ['see:Porto', 'hotel:Porto', 'see:Lisbon', 'hotel:Lisbon', 'leg:train0', 'leg:flight1'], 'Porto is left today');
  assert.deepEqual(said(trip(), '2027-03-06'), ['see:Lisbon', 'hotel:Lisbon', 'leg:flight1']);
  assert.deepEqual(said(trip(), '2027-04-01'), []);
});

test('a trip without dates: what to see, then the dates', () => {
  const v = trip();
  v.trip.undated = true;
  assert.deepEqual(said(v), ['see:Porto', 'see:Lisbon', 'dates:']);
});

test('the assistant hears the same order, and what is picked but not marked booked once nothing else is open', () => {
  assert.match(stillOpen(trip(), NOW), /Still open: flight S-1 → S0 on 2027-03-01, flight S1 → S2 on 2027-03-09, hotel in Porto, hotel in Lisbon, train S0 → S1 on 2027-03-04 \(most urgent first\)\./);
  const v = trip();
  for (const l of v.legs) l.chosen = { summary: 'x' };
  v.stays[0].chosen = { name: 'Casa' }; v.stays[1].chosen = { name: 'Hotel', booked: true };
  assert.equal(stillOpen(v, NOW), ' Still open: nothing, every leg and stay has a choice; not marked booked yet: flight S-1 → S0 on 2027-03-01, hotel in Porto, train S0 → S1 on 2027-03-04, flight S1 → S2 on 2027-03-09.');
});
