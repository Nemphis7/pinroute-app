// The partner list: switched on by one line, invisible when off, at most two extra hotel links, and the eSIM offer
// only outside the traveller's own roaming area.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, connect, THAILAND_TRIP } from './helpers.mjs';
import { fakeTravelpayouts } from './fake-travelpayouts.mjs';
import * as partners from '../src/partners.mjs';

let fake, srv, client, trip, on;
const BASE = (url) => ({ TRAVELPAYOUTS_API_URL: url, TRAVELPAYOUTS_TOKEN: 'tp-test', TRAVELPAYOUTS_MARKER: '123456', TRAVELPAYOUTS_TRS: '987' });
before(async () => {
  fake = await fakeTravelpayouts();
  on = { ...BASE(fake.url), PARTNER_LINKS: 'viator, Agoda,hotels.com,expedia' };
  srv = await startServer(null, on);
  client = await connect(srv.url);
  trip = (await client.callTool({ name: 'create_trip', arguments: THAILAND_TRIP })).structuredContent;
});
after(async () => { await client.close(); srv.server.close(); fake.close(); });
const call = (name, args = {}) => client.callTool({ name, arguments: args });

test('nothing is on without a partner ID; with one, the connected programmes are, and PARTNER_LINKS adds the rest (old switches too)', () => {
  assert.equal(partners.active({ PARTNER_LINKS: 'expedia' }).size, 0);
  const base = partners.active({ TRAVELPAYOUTS_MARKER: '1' });
  assert.deepEqual([...base].sort(), ['airalo', 'getyourguide', 'klook', 'saily', 'tripcom']);
  assert.ok(partners.isOn('expedia', { TRAVELPAYOUTS_MARKER: '1', PARTNER_LINKS: 'Expedia' }));
  assert.ok(!partners.isOn('agoda', { TRAVELPAYOUTS_MARKER: '1', PARTNER_LINKS: 'agoda' }), 'Agoda and Trip.com hotel searches need city ids, so they are not built');
  assert.ok(partners.isOn('hotelscom', { TRAVELPAYOUTS_MARKER: '1', PARTNER_LINKS: 'hotels.com' }));
  assert.ok(partners.isOn('viator', { TRAVELPAYOUTS_MARKER: '1', TOUR_PARTNER_LINKS: 'viator' }));
  assert.ok(partners.isOn('omio', { TRAVELPAYOUTS_MARKER: '1', TRANSPORT_PARTNER_LINKS: 'omio' }));
  assert.ok(!partners.isOn('nonsense', { TRAVELPAYOUTS_MARKER: '1', PARTNER_LINKS: 'nonsense' }));
});

test('hotel_link adds at most two "also" links per stop, as partner links, in list order', async () => {
  const r = await call('hotel_link', { trip_id: trip.trip.id, stop: 1 });
  const [stay] = r.structuredContent.stays;
  const [stayCheckin, stayCheckout] = [stay.checkin, stay.checkout];
  assert.deepEqual(stay.also.map((a) => a.site), ['Expedia', 'Hotels.com']);
  assert.ok(stay.also.every((a) => a.url.startsWith('https://aviasales.tp.st/')));
  const sent = fake.calls.filter((c) => c.path === '/links/v1/create').at(-1).body.links.map((l) => l.url);
  assert.ok(sent.some((u) => u.startsWith('https://www.expedia.com/Hotel-Search?') && u.includes('destination=Khao+Sok%2C+Thailand')));
  assert.ok(sent.some((u) => u.startsWith('https://www.hotels.com/Hotel-Search?') && u.includes(`d1=${stayCheckin}`) && u.includes(`d2=${stayCheckout}`) && u.includes('adults=2')));
});

test('Expedia and Hotels.com get the party room by room, with each child\'s age', async () => {
  assert.deepEqual(partners.roomParty({ adults: 2 }), { rooms: 1, adults: '2' });
  assert.deepEqual(partners.roomParty({ adults: 2, children: [5, 8] }), { rooms: 1, adults: '2', children: '1_5,1_8' });
  assert.deepEqual(partners.roomParty({ adults: 3, children: [0, 12, 17], rooms: 2 }), { rooms: 2, adults: '2,1', children: '1_0,2_12,1_17' }, 'a baby is age 0; children go round the rooms');
  assert.deepEqual(partners.roomParty({ adults: 1, children: [4], rooms: 3 }), { rooms: 1, adults: '1', children: '1_4' }, 'never a room without an adult');
  assert.deepEqual(partners.roomParty({ adults: 2, children: [44, -3] }).children, '1_17,1_0', 'ages stay within 0 to 17');
  const env = { ...BASE(fake.url), PARTNER_LINKS: 'expedia,hotelscom' };
  await partners.hotelAlternatives([{ place: 'Hoi An, Vietnam', checkin: '2027-03-01', checkout: '2027-03-03' }], { adults: 4, children: [5, 8], rooms: 2 }, env);
  const sent = fake.calls.filter((c) => c.path === '/links/v1/create').at(-1).body.links.map((l) => new URL(l.url));
  assert.deepEqual(sent.map((u) => u.hostname), ['www.expedia.com', 'www.hotels.com']);
  for (const u of sent) assert.deepEqual([u.searchParams.get('adults'), u.searchParams.get('children'), u.searchParams.get('rooms')], ['2,2', '1_5,2_8', '2'], u.hostname);
  await partners.hotelAlternatives([{ place: 'Hoi An, Vietnam', checkin: '2027-03-01', checkout: '2027-03-03' }], { adults: 2 }, env);
  const plain = new URL(fake.calls.filter((c) => c.path === '/links/v1/create').at(-1).body.links[0].url);
  assert.equal(plain.searchParams.has('children'), false, 'no children, no parameter');
});

test('with only the built-in programmes, hotel stops get no extra links until one is named; with no partner ID, nothing', async () => {
  const [a] = await partners.hotelAlternatives([{ place: 'Hoi An, Vietnam', checkin: '2027-03-01', checkout: '2027-03-03' }], { adults: 2 }, { ...BASE(fake.url) });
  assert.deepEqual(a, []);
  const [b] = await partners.hotelAlternatives([{ place: 'Hoi An', checkin: '2027-03-01', checkout: '2027-03-03' }], { adults: 2 }, {});
  assert.deepEqual(b, []);
});

test('a link the Links API cannot convert is never shown plain', async () => {
  const [a] = await partners.hotelAlternatives([{ place: 'Hoi An', checkin: '2027-03-01', checkout: '2027-03-03' }], { adults: 2 },
    { ...BASE('http://127.0.0.1:1') }, { log: () => {}, timeoutMs: 500 });
  assert.deepEqual(a, []);
});

test('an eSIM is offered only outside the traveller\'s own roaming area', () => {
  assert.equal(partners.needsEsim('Germany', 'France'), false, 'inside the EU and EEA');
  assert.equal(partners.needsEsim('Germany', 'Norway'), false);
  assert.equal(partners.needsEsim('Germany', 'Thailand'), true);
  assert.equal(partners.needsEsim('Thailand', 'Germany'), true, 'any traveller: Thai SIMs roam badly in Europe');
  assert.equal(partners.needsEsim('Thailand', 'Thailand'), false);
  assert.equal(partners.needsEsim('France', 'Réunion'), false, 'the French overseas departments are in the EU roaming area');
  assert.equal(partners.needsEsim('Germany', 'Guadeloupe'), false);
  assert.equal(partners.needsEsim('United States', 'Puerto Rico'), false, 'US plans work in Puerto Rico as at home');
  assert.equal(partners.needsEsim('Germany', 'Puerto Rico'), true);
  assert.equal(partners.needsEsim('United States', 'Guadeloupe'), true);
  assert.equal(partners.needsEsim('Germany', 'Switzerland'), true, 'Switzerland is not in the EU roaming area');
  assert.equal(partners.needsEsim('United States', 'Mexico'), true);
  assert.equal(partners.needsEsim(null, 'Japan'), false, 'no home known, no assumption');
  assert.equal(partners.needsEsim('germany', 'Germany'), false, 'spelling case does not matter');
  assert.equal(partners.needsEsim('france', 'Spain'), false);
});

test('find_esim: a trip from Frankfurt to Thailand gets Airalo and Saily once; a trip with no home airport asks for one', async () => {
  const r = await call('find_esim', { trip_id: trip.trip.id });
  const { home, offers } = r.structuredContent;
  assert.equal(home, 'Germany');
  assert.deepEqual(offers.map((o) => o.country), ['Thailand']);
  assert.deepEqual(offers[0].links.map((l) => l.site), ['Airalo', 'Saily']);
  assert.equal(offers[0].first_stop, 0);
  const sent = fake.calls.filter((c) => c.path === '/links/v1/create').flatMap((c) => c.body.links.map((l) => l.url));
  assert.ok(sent.includes('https://www.airalo.com/thailand-esim') && sent.includes('https://saily.com/esim-thailand/'));
  const free = await call('find_esim', { country: 'Thailand' });
  assert.match(free.content[0].text, /home country is not known/);
  const given = await call('find_esim', { country: 'South Korea', home_country: 'Germany' });
  assert.equal(given.structuredContent.offers[0].links.length, 2);
  const inside = await call('find_esim', { country: 'Germany', home_country: 'France' });
  assert.deepEqual(inside.structuredContent.offers, []);
});

test('the planner view tells the UI whether to look for extras', async () => {
  assert.equal(trip.hotels.also, true);
  assert.deepEqual([trip.esim.on, trip.esim.home, trip.esim.needed], [true, 'Germany', ['Thailand']]);
});

test('Tripadvisor Experiences joins the tour links only when named; the eSIM tool exists only with a partner set up', async () => {
  const acts = await import('../src/providers/activities.mjs');
  const sitesOf = async (extra) => (await acts.withBookingLinks([], 'Hoi An', { env: { ...BASE(fake.url), ...extra }, log: () => {} })).more.map((l) => l.site);
  assert.deepEqual(await sitesOf({}), ['GetYourGuide', 'Klook']);
  assert.deepEqual(await sitesOf({ PARTNER_LINKS: 'tripadvisor' }), ['GetYourGuide', 'Klook', 'Tripadvisor']);
  assert.ok((await client.listTools()).tools.some((t) => t.name === 'find_esim'));
});
