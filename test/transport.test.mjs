// Ferries, buses and trains between stops: booking searches for a ground leg's day (12Go in Asia, Omio in Europe,
// Rome2Rio everywhere) as partner links, the options saved for a leg and the one the traveller picks.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, connect, THAILAND_TRIP, START, addDays } from './helpers.mjs';
import { fakeTravelpayouts } from './fake-travelpayouts.mjs';
import * as transport from '../src/transport.mjs';
import * as cal from '../src/calendar.mjs';
import { getTrip, putTrip, LOCAL } from '../src/store.mjs';

let fake, srv, client, trip, ferry;
before(async () => {
  fake = await fakeTravelpayouts();
  srv = await startServer(null, { TRAVELPAYOUTS_API_URL: fake.url, TRAVELPAYOUTS_TOKEN: 'tp-test', TRAVELPAYOUTS_MARKER: '123456', TRAVELPAYOUTS_TRS: '987' });
  client = await connect(srv.url);
  const r = await client.callTool({ name: 'create_trip', arguments: THAILAND_TRIP });
  trip = r.structuredContent.trip;
  ferry = r.structuredContent.legs.find((l) => l.fromName === 'Koh Phi Phi' && l.toName === 'Koh Lanta');
});
after(async () => { await client.close(); srv.server.close(); fake.close(); });
const call = async (name, args = {}) => client.callTool({ name, arguments: args });

test('booking searches follow the part of the world: 12Go in Asia, Omio in Europe, Rome2Rio everywhere', () => {
  assert.equal(transport.slug('Koh Phi Phi (Tonsai)'), 'koh-phi-phi');
  assert.equal(transport.slug('Hội An, Vietnam'), 'hoi-an');
  const asia = transport.searchSites({ from: 'Krabi', to: 'Koh Lanta', date: '2027-01-10', adults: 2, country: 'Thailand' });
  assert.deepEqual(asia.map((x) => x.site), ['12Go', 'Rome2Rio']);
  assert.equal(asia[0].url, 'https://12go.asia/en/travel/krabi/koh-lanta?date=2027-01-10&people=2');
  assert.equal(asia[1].url, 'https://www.rome2rio.com/map/Krabi/Koh-Lanta');
  const europe = transport.searchSites({ from: 'Florence', to: 'Rome', date: '2027-05-02', adults: 1, country: 'Italy' });
  assert.deepEqual(europe.map((x) => x.site), ['Omio', 'Rome2Rio']);
  assert.equal(europe[0].url, 'https://www.omio.com/trains/florence/rome');
  assert.deepEqual([asia[0].opens, europe[0].opens], ['day', 'route'], 'the 12Go link has the day in it, the Omio one only the route');
  assert.deepEqual(transport.searchSites({ from: 'Cusco', to: 'Puno', date: '2027-05-02', country: 'Peru' }).map((x) => x.site), ['PeruRail', 'Busbud', 'Rome2Rio']);
});

test('finds where to book a ferry leg of a trip, for its day, as plain links until a program accepts Got a Plan', async () => {
  assert.ok(ferry && ferry.mode === 'ferry', 'the Thailand trip has a ferry from Koh Phi Phi to Koh Lanta');
  const r = await call('find_transport', { trip_id: trip.id, leg_key: ferry.key });
  assert.equal(r.isError, undefined, r.content[0].text);
  const s = r.structuredContent;
  assert.deepEqual([s.leg.from, s.leg.to, s.leg.date, s.leg.country, s.leg.adults], ['Koh Phi Phi', 'Koh Lanta', ferry.date, 'Thailand', 2]);
  assert.deepEqual(s.sites.map((x) => x.site), ['12Go', 'Rome2Rio']);
  assert.equal(s.sites[0].url, `https://12go.asia/en/travel/koh-phi-phi/koh-lanta?date=${ferry.date}&people=2`, 'a plain 12Go link: Got a Plan is not in the program yet');
  assert.equal(s.sites[0].partner, false);
  assert.equal(s.sites[1].url, 'https://www.rome2rio.com/map/Koh-Phi-Phi/Koh-Lanta');
  assert.equal(s.partner, false);
  assert.doesNotMatch(r.content[0].text, /commission/);
  assert.ok(!fake.calls.some((c) => c.body?.links?.some((l) => l.url.includes('12go.asia'))), 'no Links API call for a program Got a Plan is not in');
  const tool = (await client.listTools()).tools.find((t) => t.name === 'find_transport');
  assert.doesNotMatch(tool.description, /commission/);
  assert.deepEqual(s.options, []);
  assert.match(r.content[0].text, /No ride options saved/);
});

test('any two places and a day work without a trip; a flight leg is refused for saving rides unless the traveller goes overland', async () => {
  const r = await call('find_transport', { from: 'Hanoi', to: 'Ninh Binh', date: START, country: 'Vietnam', adults: 2 });
  assert.deepEqual(r.structuredContent.sites.map((x) => x.site), ['12Go', 'Rome2Rio']);
  assert.equal((await call('find_transport', { from: 'Hanoi' })).isError, true);
  const fl = (await call('open_planner', { trip_id: trip.id })).structuredContent.legs.find((l) => l.mode === 'flight');
  assert.equal((await call('find_transport', { trip_id: trip.id, leg_key: fl.key })).isError, undefined, 'booking sites show for a flight leg too');
  const no = await call('save_transport_options', { trip_id: trip.id, leg_key: fl.key, options: [{ mode: 'bus' }] });
  assert.equal(no.isError, true);
  assert.match(no.content[0].text, /is a flight; flight_link.*overland true/);
});

test('saves the options for a leg, shows them with the trip, and the one picked goes in the calendar with its times', async () => {
  const options = [
    { mode: 'ferry', operator: 'Ao Nang Princess', depart: '09:00', arrive: '10:30', minutes: 90, price: 450, currency: 'thb', per_person: true, from_point: 'Tonsai pier', to_point: 'Saladan pier' },
    { mode: 'speedboat', operator: 'Satun Pakbara', depart: '11:30', arrive: '12:15', minutes: 45, price: 900, currency: 'THB', per_person: true, note: 'Nov to Apr' },
  ];
  assert.equal((await call('save_transport_options', { trip_id: trip.id, leg_key: ferry.key, options: [{ mode: 'bus', price: 3 }] })).isError, true, 'a price needs its currency');
  let r = await call('save_transport_options', { trip_id: trip.id, leg_key: ferry.key, options });
  assert.equal(r.isError, undefined, r.content[0].text);
  let leg = r.structuredContent.legs.find((l) => l.key === ferry.key);
  assert.equal(leg.rides.length, 2);
  assert.equal(leg.rides[0].currency, 'THB');
  assert.equal(leg.rides[0].book.site, '12Go');
  assert.ok(leg.rides[0].book.url.startsWith('https://12go.asia/en/travel/koh-phi-phi/koh-lanta?date='));
  assert.match(r.content[0].text, /1\. Ferry with Ao Nang Princess, 09:00–10:30, 1 h 30 min, THB 450 each, from Tonsai pier/);
  assert.equal(r.structuredContent.transport.partnerLinks, false);

  assert.equal((await call('choose_transport', { trip_id: trip.id, leg_key: ferry.key, option: 5 })).isError, true);
  r = await call('choose_transport', { trip_id: trip.id, leg_key: ferry.key, option: 0 });
  leg = r.structuredContent.legs.find((l) => l.key === ferry.key);
  assert.equal(leg.chosen.summary, 'Ferry, Ao Nang Princess, 09:00–10:30, Tonsai pier → Saladan pier');
  assert.deepEqual([leg.chosen.price, leg.chosen.currency, leg.chosen.source, leg.chosen.ride], [900, 'THB', '12Go', 'ferry'], 'the price per person times the travellers');
  assert.deepEqual(cal.timesIn(leg.chosen.summary), { dep: [9, 0], arr: [10, 30], plus: null });

  const found = await call('find_transport', { trip_id: trip.id, leg_key: ferry.key });
  assert.equal(found.structuredContent.options.length, 2);

  // clear_flight takes the ride away again
  r = await call('clear_flight', { trip_id: trip.id, leg_key: ferry.key });
  assert.equal(r.structuredContent.legs.find((l) => l.key === ferry.key).chosen, null);
});

test('TRANSPORT_PARTNER_LINKS turns on partner links for the programs named, and only those', async () => {
  const env = { TRAVELPAYOUTS_API_URL: fake.url, TRAVELPAYOUTS_TOKEN: 'tp-test', TRAVELPAYOUTS_MARKER: '123456', TRAVELPAYOUTS_TRS: '987', TRANSPORT_PARTNER_LINKS: '12go' };
  assert.deepEqual([...transport.trackedSites(env)], ['12go']);
  assert.equal(transport.linksOn({ ...env, TRAVELPAYOUTS_MARKER: '' }), false, 'needs the partner ID too');
  const sites = await transport.withPartnerLinks([
    ...transport.searchSites({ from: 'Krabi', to: 'Koh Lanta', date: '2027-01-10', adults: 2, country: 'Thailand' }),
    ...transport.searchSites({ from: 'Florence', to: 'Rome', date: '2027-05-02', country: 'Italy' }).slice(0, 1)], { env });
  assert.deepEqual(sites.map((x) => [x.site, x.partner]), [['12Go', true], ['Rome2Rio', false], ['Omio', false]]);
  assert.ok(sites[0].url.startsWith('https://aviasales.tp.st/'));
  assert.equal(sites[2].url, 'https://www.omio.com/trains/florence/rome', 'Omio is not named, so it stays plain');
  const s2 = await startServer(null, env);
  const c2 = await connect(s2.url);
  try {
    const tool = (await c2.listTools()).tools.find((t) => t.name === 'find_transport');
    assert.match(tool.description, /12Go links carry Got a Plan's Travelpayouts partner ID/);
    const r = await c2.callTool({ name: 'find_transport', arguments: { from: 'Krabi', to: 'Koh Lanta', date: START, country: 'Thailand' } });
    assert.equal(r.structuredContent.partner, true);
    assert.equal(r.structuredContent.sites[0].partner, true);
  } finally { await c2.close(); s2.server.close(); }
});

test('a saved ride opens for everyone who travels now, also one saved with an older link, and a partner link only while it fits', async () => {
  const made = (await call('create_trip', THAILAND_TRIP)).structuredContent, leg = made.legs.find((l) => l.key === ferry.key), ids = { trip_id: made.trip.id, leg_key: leg.key };
  const book = (n) => `https://12go.asia/en/travel/koh-phi-phi/koh-lanta?date=${leg.date}&people=${n}`;
  const shown = (r) => { const l = r.structuredContent.legs.find((x) => x.key === leg.key); return [l.rides[0].book.url, l.rides[0].book.partner, l.chosen?.link]; };
  await call('save_transport_options', { ...ids, options: [{ mode: 'ferry', operator: 'Ao Nang Princess' }] });
  assert.deepEqual(shown(await call('choose_transport', { ...ids, option: 0 })), [book(2), false, book(2)]);
  // As it was saved before: with the address of another day
  const t = getTrip(LOCAL, made.trip.id), old = book(2).replace(leg.date, addDays(leg.date, -120));
  t.choices[leg.key].link = t.rides[leg.key].options[0].book.url = old;
  putTrip(LOCAL, t);
  assert.deepEqual(shown(await call('update_trip', { trip_id: made.trip.id, adults: 3, children: [6] })), [book(4), false, book(4)]);
  const found = (await call('find_transport', ids)).structuredContent;
  assert.deepEqual([found.sites[0].url, found.options[0].book.url, found.leg.adults], [book(4), book(4), 3], 'the search beside it is for as many');
  // What the assistant saved as a flight keeps the address it came with
  const own = 'https://12go.asia/en/checkout/123';
  assert.equal((await call('choose_flight', { ...ids, summary: 'Boat and bus', price: 10, currency: 'EUR', link: own, source: '12Go' })).structuredContent.legs.find((l) => l.key === leg.key).chosen.link, own);

  const s2 = await startServer(null, { TRAVELPAYOUTS_API_URL: fake.url, TRAVELPAYOUTS_TOKEN: 'tp-test', TRAVELPAYOUTS_MARKER: '123456', TRAVELPAYOUTS_TRS: '987', TRANSPORT_PARTNER_LINKS: '12go' });
  const c2 = await connect(s2.url), ask = (name, args) => c2.callTool({ name, arguments: args });
  try {
    await ask('save_transport_options', { ...ids, options: [{ mode: 'ferry', operator: 'Ao Nang Princess' }] });
    const chosen = await ask('choose_transport', { ...ids, option: 0 }), [url, partner, link] = shown(chosen);
    assert.match(url, /^https:\/\/aviasales\.tp\.st\//);
    assert.deepEqual([partner, link], [true, url]);
    assert.ok(fake.calls.some((c) => c.body?.links?.some((x) => x.url === book(4))), 'made for the day and everyone who travels');
    assert.ok(!JSON.stringify(chosen.structuredContent).includes('"plain"'), 'what it was made from is not sent along');
    assert.deepEqual(shown(await ask('update_trip', { trip_id: made.trip.id, children: [] })), [book(3), false, book(3)], 'made for four, it can\'t be used for three');
    const moved = (await ask('update_trip', { trip_id: made.trip.id, start: addDays(START, 1) })).structuredContent.legs.find((l) => l.fromName === leg.fromName);
    const kept = (await ask('choose_transport', { ...ids, leg_key: moved.key, same_ride: true })).structuredContent.legs.find((l) => l.key === moved.key);
    assert.match(kept.chosen.link, /^https:\/\/aviasales\.tp\.st\//, 'kept on its new day, it is made for that');
    assert.deepEqual(kept.rides[0].book, { site: '12Go', url: kept.chosen.link, partner: true });
  } finally { await c2.close(); s2.server.close(); }
});

test('a small plane can be a ride on a ground leg, such as a safari fly-in', async () => {
  const r = await call('save_transport_options', { trip_id: trip.id, leg_key: ferry.key, options: [{ mode: 'flight', operator: 'Coastal Aviation', minutes: 70, price: 280, currency: 'USD', per_person: true, note: 'bush plane to the airstrip' }] });
  assert.equal(r.isError, undefined, r.content[0].text);
  assert.match(r.content[0].text, /Small plane/);
});

test('driving your own car or walking has nothing to book: no booking site, link or source comes with it', async () => {
  const r0 = await call('create_trip', THAILAND_TRIP);
  const t = r0.structuredContent.trip, leg = r0.structuredContent.legs.find((l) => l.mode === 'ferry');
  const r = await call('save_transport_options', { trip_id: t.id, leg_key: leg.key, options: [
    { mode: 'drive', operator: 'Own car', depart: '08:00', arrive: '13:30', price: 75, currency: 'eur', per_person: false },
    { mode: 'walk' }, { mode: 'ferry', operator: 'Opal Marine', price: 20, currency: 'THB' }] });
  assert.equal(r.isError, undefined, r.content[0].text);
  const opts = r.structuredContent.legs.find((l) => l.key === leg.key).rides;
  assert.equal(opts[0].book, undefined);
  assert.equal(opts[1].book, undefined);
  assert.ok(opts[2].book?.url, 'a ferry still has its booking search');
  const c = await call('choose_transport', { trip_id: t.id, leg_key: leg.key, option: 0 });
  const chosen = c.structuredContent.legs.find((l) => l.key === leg.key).chosen;
  assert.equal(chosen.ride, 'drive');
  assert.equal(chosen.link, null);
  assert.equal(chosen.source, null);
  assert.doesNotMatch(c.content[0].text, /book on/i);
});

test('a drive is priced per vehicle, clears an earlier booked mark, and a kept drive gets no booking site', async () => {
  const r0 = await call('create_trip', THAILAND_TRIP);
  const t = r0.structuredContent.trip, leg = r0.structuredContent.legs.find((l) => l.mode === 'ferry');
  await call('mark_leg', { trip_id: t.id, leg_key: leg.key, booked: true });
  await call('save_transport_options', { trip_id: t.id, leg_key: leg.key, options: [{ mode: 'drive', operator: 'Own car', price: 75, currency: 'EUR' }] });
  const c = await call('choose_transport', { trip_id: t.id, leg_key: leg.key, option: 0 });
  const l = c.structuredContent.legs.find((x) => x.key === leg.key);
  assert.equal(l.chosen.price, 75, 'fuel is for the car, not each traveller');
  assert.equal(l.booked, false);
});
