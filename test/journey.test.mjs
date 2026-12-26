// The whole trip as one walk through its days: the ride and the places of each day, in the order they happen.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { journey, chapters } from '../ui/journey.js';

const pick = (name, kind, extra = {}) => ({ name, kind, why: `Why ${name}`, status: 'keep', ...extra });
const trip = (extra = {}) => ({
  trip: { id: 'trp_test' },
  stops: [
    { index: 0, place: 'Lagos', arrive: '2027-05-01', depart: '2027-05-03', nights: 2, lat: 37.1, lon: -8.67 },
    { index: 1, place: 'Lisbon', arrive: '2027-05-03', depart: '2027-05-05', nights: 2, lat: 38.7, lon: -9.14 }],
  legs: [{ key: 'out', after: -1, mode: 'flight' }, { key: 'a', after: 0, mode: 'drive' }, { key: 'home', after: 1, mode: 'flight' }],
  picks: {}, outings: [], ...extra,
});
const line = (d) => d.beats.map((b) => (b.type === 'ride' ? `${b.from} > ${b.to}` : `${b.slot} ${b.name}`));

test('a day for every date, numbered from the first, each in the stop it ends in', () => {
  const days = journey(trip());
  assert.deepEqual(days.map((d) => [d.n, d.date, d.stop, d.moved]), [[1, '2027-05-01', 0, false], [2, '2027-05-02', 0, false], [3, '2027-05-03', 1, true], [4, '2027-05-04', 1, false], [5, '2027-05-05', 1, false]]);
  assert.deepEqual(days[1].beats, [], 'a day without plans shows its stop');
  assert.equal(days[2].beats[0].leg.key, 'a', 'the ride knows its leg');
});

test('on a day that changes places: the morning here, the ride, then the evening there', () => {
  const V = trip({ picks: {
    Lagos: [pick('Lighthouse walk', 'view', { date: '2027-05-03', slot: 'morning', lat: 37.08, lon: -8.66 })],
    Lisbon: [pick('Fado dinner', 'food', { date: '2027-05-03', slot: 'evening' })] } });
  const day = journey(V)[2];
  assert.deepEqual(line(day), ['morning Lighthouse walk', 'Lagos > Lisbon', 'evening Fado dinner']);
  assert.deepEqual([day.beats[0].lat, day.beats[0].lon, day.beats[0].stop, day.beats[0].why], [37.08, -8.66, 0, 'Why Lighthouse walk']);
  assert.ok(!('lat' in day.beats[2]) && day.beats[2].stop === 1, 'a place without a position is still named, at its stop');
});

test('suggestions and booked tickets are in it and say so', () => {
  const V = trip({ picks: { Lisbon: [pick('Alfama', 'activity', { status: undefined })] }, outings: [{ place: 'Lisbon', name: 'Tram tour', date: '2027-05-04', time: '10:00', booked: true }] });
  const beats = journey(V).flatMap((d) => d.beats).filter((b) => b.type === 'spot');
  assert.deepEqual(beats.map((b) => [b.name, b.suggested, b.fixed]).sort(), [['Alfama', true, false], ['Tram tour', false, true]]);
});

test('a stop passed through keeps its two rides but gets no part of the day bar', () => {
  const V = trip();
  V.stops.splice(1, 0, { index: 1, place: 'Evora', arrive: '2027-05-03', depart: '2027-05-03', nights: 0, lat: 38.57, lon: -7.9 });
  V.stops[2].index = 2; V.legs = [{ key: 'a', after: 0 }, { key: 'b', after: 1 }];
  const days = journey(V);
  assert.deepEqual(line(days[2]), ['Lagos > Evora', 'Evora > Lisbon']);
  assert.deepEqual(chapters(V, days), [{ stop: 0, place: 'Lagos', from: 1, to: 2 }, { stop: 2, place: 'Lisbon', from: 3, to: 5 }]);
});

test('a trip with no stops or no dates has no walk', () => {
  assert.deepEqual(journey({ stops: [] }), []);
  assert.deepEqual(journey({ stops: [{ index: 0, place: 'Rome' }] }), []);
});
