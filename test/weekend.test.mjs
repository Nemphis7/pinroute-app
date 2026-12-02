// A weekend city break as a new traveller plans one: Central European countries exist, a long flight loses to a near
// city for two nights, and a one-place trip needs no route to plan (it is routed from the start, or in one tap).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, connect, addDays, START } from './helpers.mjs';
import { findDest, rankDests } from '../src/discover.mjs';
import { airport } from '../src/geo.mjs';

let srv, client;
before(async () => { srv = await startServer(); client = await connect(srv.url); });
after(async () => { await client.close(); srv.server.close(); });
const call = async (name, args = {}) => client.callTool({ name, arguments: args });

test('the weekend countries Munich travellers book are there, by name or by other name', () => {
  for (const [q, name] of [['Czechia', 'Czechia'], ['Czech Republic', 'Czechia'], ['Austria', 'Austria'], ['Hungary', 'Hungary'], ['Holland', 'Netherlands'],
    ['Germany', 'Germany'], ['Switzerland', 'Switzerland'], ['Poland', 'Poland'], ['Belgium', 'Belgium'], ['Denmark', 'Denmark']]) assert.equal(findDest(q)?.name, name, q);
});

test('for two nights from Munich a near city beats Dubai or Seoul', () => {
  const draft = { from: '2027-03-05', until: '2027-03-14', minNights: 2, maxNights: 3, adults: 2, budget: 0, regions: [], interests: ['city'] };
  const top = rankDests(draft, airport('MUC')).slice(0, 8);
  assert.ok(top.every((r) => r.hours <= 4), top.map((r) => `${r.d.name} ${r.hours} h`).join(', '));
  const week = rankDests({ ...draft, minNights: 6, maxNights: 8 }, airport('MUC')).slice(0, 8);
  assert.ok(week.some((r) => r.hours > 4), 'a week still reaches further');
});

test('an unknown country says how to plan it anyway', async () => {
  const r = await call('plan_new_trip', { country: 'Atlantis' });
  assert.match(r.content[0].text, /create_trip/);
});

const fare = (nights) => ({ from: 'MUC', to: 'LIS', depart: addDays(START, 20), return: addDays(START, 20 + nights), price: 580, currency: 'EUR', adults: 2, airline: 'TAP Portugal', source: 'Kiwi.com', stops: 0 });

test('a trip of two nights from a fare is routed from the start; a week-long one still has a route to plan', async () => {
  await call('plan_new_trip', { reset: true, country: 'Portugal', adults: 2, home_airports: ['MUC'] });
  const saved = await call('save_flight_deals', { country: 'Portugal', deals: [fare(2), fare(7)] });
  const [short, long] = ['2', '7'].map((n) => saved.structuredContent.deals.find((x) => x.nights == n || x.return === addDays(START, 20 + Number(n))));
  const a = await call('start_trip_from_flight', { deal_id: short.id });
  assert.equal(a.structuredContent.trip.routed, true);
  assert.match(a.content[0].text, /short trip/);
  const b = await call('start_trip_from_flight', { deal_id: long.id });
  assert.equal(b.structuredContent.trip.routed, false);
  assert.match(b.content[0].text, /route is still one stop/);
});

test('"just this place" and choosing a route settle the route', async () => {
  const mk = async () => (await call('create_trip', { name: 'Lisbon', start: START, adults: 2, home_airport: 'MUC', stops: [{ place: 'Lisbon', nights: 6, airport: 'LIS', lat: 38.72, lon: -9.14 }] })).structuredContent.trip.id;
  const id = await mk();
  assert.equal((await call('open_planner', { trip_id: id })).structuredContent.trip.routed, false);
  const r = await call('update_trip', { trip_id: id, route_done: true });
  assert.equal(r.structuredContent.trip.routed, true);
  const id2 = await mk();
  await call('suggest_routes', { trip_id: id2, options: [
    { name: 'One base', stops: [{ place: 'Lisbon', nights: 6, airport: 'LIS', lat: 38.72, lon: -9.14 }] },
    { name: 'Two places', stops: [{ place: 'Lisbon', nights: 3, airport: 'LIS', lat: 38.72, lon: -9.14 }, { place: 'Porto', nights: 3, airport: 'OPO', lat: 41.15, lon: -8.61 }] }] });
  const c = await call('choose_route', { trip_id: id2, option: 'A' });
  assert.equal(c.structuredContent.trip.routed, true);
});

test('a trip is short by its nights now, not by how it started; route_done false takes it back', async () => {
  const id = (await call('create_trip', { name: 'Porto', start: START, adults: 2, home_airport: 'MUC', stops: [{ place: 'Porto', nights: 2, airport: 'OPO', lat: 41.15, lon: -8.61 }] })).structuredContent.trip.id;
  assert.equal((await call('open_planner', { trip_id: id })).structuredContent.trip.routed, true, 'two nights is one base');
  const longer = await call('set_nights', { trip_id: id, stop: 0, nights: 8 });
  assert.equal(longer.structuredContent.trip.routed, false, 'eight nights has a route to plan again');
  await call('update_trip', { trip_id: id, route_done: true });
  assert.equal((await call('open_planner', { trip_id: id })).structuredContent.trip.routed, true);
  await call('update_trip', { trip_id: id, route_done: false });
  assert.equal((await call('open_planner', { trip_id: id })).structuredContent.trip.routed, false);
});

test('a trip from home by train: home as a 0-night stop at both ends gives train legs and no flights', async () => {
  const MUC = { place: 'Munich', nights: 0, lat: 48.1351, lon: 11.582 };
  const r = await call('create_trip', { name: 'Vienna weekend', start: START, adults: 2, stops: [MUC, { place: 'Vienna', nights: 2, airport: 'VIE', lat: 48.2082, lon: 16.3738 }, MUC] });
  const legs = r.structuredContent.legs;
  assert.deepEqual(legs.map((l) => `${l.mode} ${l.fromName}>${l.toName}`), ['train Munich>Vienna', 'train Vienna>Munich']);
  assert.equal(r.structuredContent.trip.routed, true, 'two nights: one base');
});

test('for two or three nights in winter from Munich the cities an hour or two away lead, Egypt and Jordan are further down', () => {
  const draft = { from: '2027-02-18', until: '2027-03-10', minNights: 2, maxNights: 3, adults: 2, budget: 0, regions: [], interests: ['city'] };
  const names = rankDests(draft, airport('MUC')).map((r) => r.d.name);
  for (const near of ['Austria', 'Czechia', 'Hungary']) assert.ok(names.indexOf(near) < 18, `${near} is in the first eighteen`);
  for (const far of ['Egypt', 'Jordan']) assert.ok(names.indexOf(far) > 12, `${far} is further down`);
  assert.ok(names.includes('Egypt'), 'still on the list');
});

test('the weekend lean does not hurt a week or a beach trip: Italy and Spain still beat a 17 h flight, a beach 3 h away beats a city 1 h away', () => {
  const rank = (home, d) => rankDests({ adults: 2, budget: 0, regions: [], ...d }, airport(home)).map((r) => r.d.name);
  const week = rank('MUC', { from: '2027-01-10', until: '2027-01-31', minNights: 5, maxNights: 8, interests: ['city'] });
  for (const far of ['Argentina', 'Singapore']) for (const near of ['Italy', 'Spain']) assert.ok(week.indexOf(near) < week.indexOf(far), `${near} before ${far}`);
  const beach = rank('FRA', { from: '2027-07-05', until: '2027-07-25', minNights: 4, maxNights: 5, interests: ['beach'] });
  assert.ok(beach.indexOf('Greece') >= 0 && beach.indexOf('Greece') < beach.indexOf('Austria'), 'Greece before Austria for a beach');
  const ny = rank('JFK', { from: '2027-07-05', until: '2027-07-25', minNights: 5, maxNights: 8, interests: ['beach'] });
  assert.ok(ny.indexOf('Mexico') < ny.indexOf('Malaysia'));
});

test('the country the traveller flies from is not offered as a place to go, unless they picked it to compare', () => {
  const draft = { adults: 2, budget: 0, regions: [], from: '2027-07-05', until: '2027-07-25', minNights: 5, maxNights: 8, interests: ['city'] };
  const names = (d, home) => rankDests({ ...draft, ...d }, airport(home)).map((r) => r.d.name);
  assert.ok(!names({}, 'WAW').includes('Poland'));
  assert.ok(!names({}, 'JFK').includes('United States'));
  assert.ok(names({ compare: ['616'] }, 'WAW').includes('Poland'), 'a country picked to compare stays');
  assert.ok(names({}, 'WAW').includes('Germany'), 'other countries stay');
});

test('hiking and food are interests: a hiker is offered Nepal before the Maldives, a food lover Japan before Fiji', () => {
  const draft = { adults: 2, budget: 0, regions: [], from: '2027-10-05', until: '2027-10-25', minNights: 12, maxNights: 16 };
  const rank = (interests) => rankDests({ ...draft, interests }, airport('FRA')).map((r) => r.d.name);
  const hike = rank(['hiking']), eat = rank(['food']);
  assert.ok(hike.indexOf('Nepal') < hike.indexOf('Maldives'));
  assert.ok(eat.indexOf('Japan') < eat.indexOf('Fiji'));
});
