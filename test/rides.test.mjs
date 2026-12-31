// What a ride is called: by what was found and chosen, the same in the planner, the replies and the calendar.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, connect, START } from './helpers.mjs';
import * as store from '../src/store.mjs';
import { rideWord, wayWord, legWord, legNoun, waysOf, chosenWord } from '../ui/rides.js';

test('a combined ride is a bus and a ferry only where there is a ferry in it', () => {
  assert.equal(rideWord('combined', { mode: 'ferry' }), 'Bus and ferry');
  assert.equal(wayWord({ mode: 'combined', operator: 'Lomprayah', note: 'bus to Donsak, then the ferry' }, { mode: 'road' }), 'Bus and ferry');
  assert.equal(wayWord({ mode: 'combined', operator: 'Colectivo + PeruRail', from_point: 'Cusco' }, { mode: 'road' }), 'Combined ride');
  assert.equal(rideWord('hovercraft'), 'Transfer');
});

test('a leg goes by the ride chosen, else by the only ways found, else by what the map says', () => {
  const train = { mode: 'train' }, bus = { mode: 'bus' }, taxi = { mode: 'taxi' };
  const word = (mode, rides, chosen) => legWord({ mode, rides, chosen });
  assert.equal(word('train'), 'Train');
  assert.equal(word('train', [bus]), 'Bus');
  assert.equal(word('train', [bus, taxi]), 'Bus or private transfer');
  assert.equal(word('train', [bus, train]), 'Train', 'a train was found too');
  assert.equal(word('train', [bus, { mode: 'minivan' }, taxi]), 'Train', 'three ways are not named one by one');
  assert.equal(word('train', [bus], { ride: 'taxi', summary: 'Private transfer, 10:00' }), 'Private transfer');
  assert.equal(word('road'), 'Road');
  assert.equal(legNoun({ mode: 'road' }), 'ride');
  assert.deepEqual(waysOf({ mode: 'ferry', rides: [{ mode: 'ferry' }, bus] }), []);
});

let srv, client;
before(async () => { srv = await startServer(null, { PUBLIC_URL: 'https://pinroute.example' }); client = await connect(srv.url); });
after(async () => { await client?.close(); srv?.server.close(); });
const call = async (name, args = {}) => { const r = await client.callTool({ name, arguments: args }); if (r.isError) throw new Error(r.content[0].text); return r; };

test('a colectivo and a train is not a ferry, in the replies and in the calendar', async () => {
  const stops = [{ place: 'Cusco', airport: 'CUZ', lat: -13.52, lon: -71.97, nights: 3 }, { place: 'Aguas Calientes', airport: 'CUZ', lat: -13.155, lon: -72.525, nights: 2 }];
  const made = (await call('create_trip', { name: 'Machu Picchu', start: START, adults: 2, stops })).structuredContent, leg = made.legs.find((l) => l.toName === 'Aguas Calientes');
  assert.notEqual(leg.mode, 'flight');
  const args = { trip_id: made.trip.id, leg_key: leg.key };
  const saved = await call('save_transport_options', { ...args, options: [{ mode: 'combined', operator: 'Colectivo + PeruRail Expedition', depart: '07:00', arrive: '10:30' }] });
  assert.match(saved.content[0].text, /1\. Combined ride with Colectivo \+ PeruRail Expedition/);
  const chosen = await call('choose_transport', { ...args, option: 0 });
  assert.match(chosen.structuredContent.legs.find((l) => l.key === leg.key).chosen.summary, /^Combined ride, Colectivo \+ PeruRail Expedition, 07:00–10:30/);
  const { links } = (await call('calendar_link', { trip_id: made.trip.id })).structuredContent;
  const ics = (await (await fetch(links.ics.replace('https://pinroute.example', srv.base))).text()).replace(/\r\n /g, '');
  assert.match(ics, /Combined ride Cusco → Aguas Calientes/);
  assert.doesNotMatch(ics + saved.content[0].text + chosen.content[0].text, /ferry with|Bus and ferry/i);
});

test('a combined ride chosen again is still the one that was booked, whatever its first word was when it was saved', async () => {
  const stops = [{ place: 'Cusco', airport: 'CUZ', lat: -13.52, lon: -71.97, nights: 3 }, { place: 'Aguas Calientes', airport: 'CUZ', lat: -13.155, lon: -72.525, nights: 2 }];
  const made = (await call('create_trip', { name: 'Booked ride', start: START, adults: 2, stops })).structuredContent, id = made.trip.id, key = made.legs.find((l) => l.toName === 'Aguas Calientes').key, args = { trip_id: id, leg_key: key };
  const ways = [{ mode: 'combined', operator: 'Colectivo + PeruRail', depart: '07:00', arrive: '10:30', price: 70, currency: 'USD', per_person: true }, { mode: 'combined', operator: 'Inca Express', depart: '08:00', arrive: '12:00' }];
  const leg = (r) => r.structuredContent.legs.find((l) => l.key === key), booking = (l) => [l.booked, l.note, l.paid?.price];
  await call('save_transport_options', { ...args, options: ways });
  await call('choose_transport', { ...args, option: 0 });
  await call('mark_leg', { ...args, booked: true, note: 'Booking reference PR-8831', price: 140, currency: 'USD' });
  // As it was saved until December 2026: every combined ride began with "Bus and ferry", and no word was kept with it
  const t = store.getTrip(store.LOCAL, id), { word, ...old } = t.choices[key];
  assert.equal(word, 'Combined ride');
  store.putTrip(store.LOCAL, { ...t, choices: { ...t.choices, [key]: { ...old, summary: old.summary.replace('Combined ride', 'Bus and ferry') } } });
  assert.equal(chosenWord(leg(await call('open_planner', { trip_id: id }))), 'Combined ride', 'no ferry on the way to Machu Picchu');
  let l = leg(await call('choose_transport', { ...args, option: 0 }));
  assert.deepEqual(booking(l), [true, 'Booking reference PR-8831', 140]);
  // Saved again with a note that speaks of a ferry: another word, the same ride
  await call('save_transport_options', { ...args, options: [{ ...ways[0], note: 'The ticket is good for the ferry too' }, ways[1]] });
  l = leg(await call('choose_transport', { ...args, option: 0 }));
  assert.deepEqual([chosenWord(l), ...booking(l)], ['Bus and ferry', true, 'Booking reference PR-8831', 140]);
  // Another company's is another ride
  l = leg(await call('choose_transport', { ...args, option: 1 }));
  assert.deepEqual([l.booked, l.note ?? null, l.paid ?? null], [false, null, null]);
});
